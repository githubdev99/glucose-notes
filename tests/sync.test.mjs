import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/sync.js';
import worker from '../server/worker.js';

// Just enough of D1 for the four statements the server uses.
function fakeDb() {
  const rows = new Map();
  return {
    rows,
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => rows.get(args[0]) ?? null,
        run: async () => {
          let changes = 0;
          if (sql.startsWith('DELETE')) changes = rows.delete(args[0]) ? 1 : 0;
          else if (sql.startsWith('INSERT') && !rows.has(args[0])) changes = rows.set(args[0], { rev: 1, data: args[1] }) && 1;
          else if (sql.startsWith('UPDATE') && rows.get(args[1])?.rev === args[2]) changes = rows.set(args[1], { rev: args[2] + 1, data: args[0] }) && 1;
          return { meta: { changes } };
        },
      }),
    }),
  };
}

function setup() {
  const DB = fakeDb();
  const fetcher = (url, init) => worker.fetch(new Request(url, init), { DB });
  const device = (doc) => {
    const d = { doc };
    d.sync = (code) => S.syncOnce({ url: 'https://sync.test', code, fetcher, local: () => d.doc, apply: (next) => { d.doc = next; } });
    return d;
  };
  return { DB, fetcher, device };
}
const doc = (entries = [], name = '') => ({ version: 1, profile: { name, dob: '' }, settings: { low: 70 }, entries, measures: [] });
const entry = (id, value, updatedAt = 1) => ({ id, at: '2026-05-04T08:00', value, updatedAt });

test('codes are long, random and forgiving to type', () => {
  const code = S.newCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.notEqual(code, S.newCode());
  assert.equal(S.readCode(` ${code.toLowerCase().replaceAll('-', ' ')} `), code);
  assert.equal(S.readCode('nope'), '');
});

test('the server only ever holds sealed data', async () => {
  const { DB, device } = setup();
  await device(doc([entry('a', 101)], 'Alex')).sync(S.newCode());
  const [row] = DB.rows.values();
  assert.ok(!row.data.includes('Alex'));
  assert.ok(!atob(row.data).includes('Alex'));
});

test('two devices end up with the same records, and a wiped one gets everything back', async () => {
  const { device } = setup();
  const code = S.newCode();
  const a = device({ ...doc([entry('a', 101)], 'Alex'), profileAt: 5 });
  const b = device(doc([entry('b', 88)]));
  await a.sync(code);
  await b.sync(code);
  await a.sync(code);
  assert.deepEqual(a.doc.entries.map((e) => e.id), ['a', 'b']);
  assert.equal(b.doc.profile.name, 'Alex');
  assert.equal(S.fingerprint(a.doc), S.fingerprint(b.doc));
  assert.equal(await a.sync(code), 'same');
  const wiped = device(doc());
  await wiped.sync(code);
  assert.equal(S.fingerprint(wiped.doc), S.fingerprint(a.doc));
});

test('a deletion and a later edit win over the older copy', async () => {
  const { device } = setup();
  const code = S.newCode();
  const a = device(doc([entry('a', 101)]));
  const b = device(doc());
  await a.sync(code);
  await b.sync(code);
  b.doc = { ...b.doc, entries: [{ ...entry('a', 101, 2), deleted: true }] };
  await b.sync(code);
  await a.sync(code);
  assert.equal(a.doc.entries[0].deleted, true);
});

test('a write on an old revision is refused and retried', async () => {
  const { device, fetcher } = setup();
  const code = S.newCode();
  const a = device(doc([entry('a', 1)]));
  await a.sync(code);
  const { id } = await S.keys(code);
  const stale = await fetcher(`https://sync.test/v1/${id}`, { method: 'PUT', body: JSON.stringify({ base: 0, data: 'x' }) });
  assert.equal(stale.status, 409);
});

test('another code cannot read the box, and erasing removes it', async () => {
  const { DB, device, fetcher } = setup();
  const code = S.newCode();
  await device(doc([entry('a', 1)])).sync(code);
  const other = await S.keys(S.newCode());
  await assert.rejects(S.open(other.key, [...DB.rows.values()][0].data));
  await S.erase({ url: 'https://sync.test', code, fetcher });
  assert.equal(DB.rows.size, 0);
});

test('two devices with different unstamped details settle on one and stop writing', async () => {
  const { DB, device } = setup();
  const code = S.newCode();
  const a = device(doc([entry('a', 1)], 'Alex'));
  const b = device(doc([entry('b', 2)], 'Sam'));
  for (const d of [a, b, a, b]) await d.sync(code);
  const rev = [...DB.rows.values()][0].rev;
  assert.equal(await a.sync(code), 'same');
  assert.equal(await b.sync(code), 'same');
  assert.equal([...DB.rows.values()][0].rev, rev);
  assert.equal(a.doc.profile.name, b.doc.profile.name);
});

test('a whole shared message can be pasted', () => {
  const code = S.newCode();
  const message = `Glucose Notes family sync. Paste this whole message.\nServer: https://x.me.workers.dev\nCode: ${code}`;
  assert.equal(S.readCode(message), code);
  assert.equal(S.readServer(message), 'https://x.me.workers.dev');
  assert.equal(S.readServer('http://example.com'), '');
  assert.equal(S.readServer('http://localhost:8787/'), 'http://localhost:8787');
});
