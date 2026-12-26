import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/logic.js';

const now = new Date(2026, 11, 26, 12, 0);

test('parses the hand-written note format as hour, day-month, value', () => {
  const { entries, failed } = L.parseNotes('6:15, 2-12: 101\n\n16.45, 3-12: 88', now);
  assert.deepEqual(failed, []);
  assert.deepEqual(entries.map((e) => [e.at, e.value]), [['2026-12-02T06:15', 101], ['2026-12-03T16:45', 88]]);
});

test('a day-month later than today belongs to last year', () => {
  assert.equal(L.parseNotes('8:00, 30-12: 90', now).entries[0].at, '2025-12-30T08:00');
});

test('reports lines it cannot read, including impossible dates and times', () => {
  const { entries, failed } = L.parseNotes('halo\n25:00, 1-12: 90\n7:00, 31-11: 90\n7:00, 1-12: 9000', now);
  assert.equal(entries.length, 0);
  assert.equal(failed.length, 4);
});

test('age is counted in months and days from birth', () => {
  assert.equal(L.ageText('2026-03-10', '2026-03-10T09:00'), '0 days');
  assert.equal(L.ageText('2026-03-10', '2026-05-13T07:30'), '2 mo 3 d');
  assert.equal(L.ageText('2026-03-10', '2026-03-29T07:30'), '19 days');
});

test('classifies against the target range, boundaries inclusive', () => {
  const s = { veryLow: 50, low: 70, high: 180, veryHigh: 250 };
  const got = [49, 50, 69, 70, 180, 181, 250, 251].map((v) => L.classify(v, s).key);
  assert.deepEqual(got, ['veryLow', 'low', 'low', 'ok', 'ok', 'high', 'high', 'veryHigh']);
});

test('statistics', () => {
  const s = L.stats([{ value: 90 }, { value: 100 }, { value: 110 }, { value: 60 }], { veryLow: 50, low: 70, high: 180, veryHigh: 250 });
  assert.equal(s.count, 4);
  assert.equal(s.mean, 90);
  assert.equal(s.median, 95);
  assert.equal(s.min, 60);
  assert.equal(s.max, 110);
  assert.equal(s.below, 1);
  assert.equal(s.inRange, 3);
  assert.equal(s.above, 0);
  assert.equal(L.stats([], {}).count, 0);
});

test('merge keeps the newest version of an entry and honours deletions', () => {
  const a = [{ id: '1', value: 90, updatedAt: 1 }, { id: '2', value: 80, updatedAt: 5 }];
  const b = [{ id: '1', value: 91, updatedAt: 2 }, { id: '2', value: 80, updatedAt: 3, deleted: true }, { id: '3', value: 70, updatedAt: 1 }];
  const m = Object.fromEntries(L.merge(a, b).map((e) => [e.id, e]));
  assert.equal(m['1'].value, 91);
  assert.equal(m['2'].deleted, undefined);
  assert.ok(m['3']);
});

test('rejects a backup file that is not ours', () => {
  assert.throws(() => L.readBackup('{"hello":1}'));
  assert.throws(() => L.readBackup('not json'));
  assert.throws(() => L.readBackup('{"version":1,"entries":[{"id":"a","at":"x","value":5}]}'));
});

test('csv escapes commas, quotes and formula starts', () => {
  const csv = L.toCsv([{ at: '2026-05-04T08:00', value: 100, note: '=1+1, "x"' }], { dob: '2026-03-10' }, L.DEFAULT_SETTINGS);
  assert.match(csv.split('\n')[1], /"'=1\+1, ""x"""/);
});
