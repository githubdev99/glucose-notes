// Automatic family sync. Everything is encrypted on the device with a key made from the family code.
import { merge } from './logic.js';

// Every family runs its own server (see server/), so no address is built in.
// A server address is https, or http on this computer for development. Returns '' otherwise.
export function readServer(text) {
  const found = String(text).match(/https?:\/\/[a-z0-9.-]+(:\d+)?/i)?.[0];
  if (!found || !URL.canParse(found)) return '';
  const url = new URL(found.replace(/\.+$/, ''));
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  return url.protocol === 'https:' || local ? url.origin : '';
}

// Crockford base32: no I, L, O or U, so a code survives being read out loud.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 24; // 120 bits

export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(LENGTH));
  return format([...bytes].map((b) => ALPHABET[b & 31]).join(''));
}
const format = (raw) => raw.match(/.{4}/g).join('-');

// Accepts what a parent types or pastes; returns '' when it is not a family code.
export function readCode(text) {
  // A whole shared message may be pasted: take the address and the label words out first.
  const source = String(text).replace(/https?:\/\/\S+/g, ' ');
  const inMessage = source.toUpperCase().match(/(?:[0-9A-Z]{4}-){5}[0-9A-Z]{4}/)?.[0];
  const raw = (inMessage ?? source).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
  return raw.length === LENGTH && [...raw].every((c) => ALPHABET.includes(c)) ? format(raw) : '';
}

const bytesOf = (text) => new TextEncoder().encode(text);
const toBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

// Two unrelated values from one code: where the box is, and the key that opens it.
export async function keys(code) {
  const base = await crypto.subtle.importKey('raw', bytesOf(code.replaceAll('-', '')), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const hkdf = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: bytesOf('glucose-notes'), info: bytesOf(info) });
  const id = [...new Uint8Array(await crypto.subtle.deriveBits(hkdf('box'), base, 256))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const key = await crypto.subtle.deriveKey(hkdf('seal'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { id, key };
}

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const packed = await pipe(bytesOf(JSON.stringify(value)), new CompressionStream('gzip'));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, packed));
  return toBase64(new Uint8Array([...iv, ...sealed]));
}

export async function open(key, data) {
  const bytes = fromBase64(data);
  const packed = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)));
  return JSON.parse(new TextDecoder().decode(await pipe(packed, new DecompressionStream('gzip'))));
}

// Filled-in details beat empty ones, then the later save; a tie is settled the same way on every
// device, so two phones never take turns overwriting each other.
const rank = (doc) => `${doc.profile.name || doc.profile.dob ? 1 : 0}|${String(doc.profileAt ?? 0).padStart(15, '0')}|${stable([doc.profile, doc.settings])}`;
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable)}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`)}}` : JSON.stringify(v ?? null));

// Records merge one by one. The child's details and targets travel together.
export function combine(mine, theirs) {
  const newer = rank(theirs) > rank(mine);
  const byId = (a, b) => merge(a, b).sort((x, y) => x.id.localeCompare(y.id));
  return {
    ...mine,
    profile: newer ? theirs.profile : mine.profile,
    settings: newer ? theirs.settings : mine.settings,
    profileAt: newer ? theirs.profileAt ?? 0 : mine.profileAt ?? 0,
    entries: byId(mine.entries, theirs.entries),
    measures: byId(mine.measures ?? [], theirs.measures ?? []),
  };
}

// The same content gives the same string, whatever order things were added in.
export const fingerprint = (doc) => stable(combine(doc, doc));

// Joining must not quietly start an empty box from a mistyped code.
export async function exists({ url, code, fetcher = fetch }) {
  const res = await fetcher(`${url}/v1/${(await keys(code)).id}`, { cache: 'no-store' });
  if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
  return res.ok;
}

// One round: read the box, merge it into this device, write back if the box is missing something.
// `local` is read again after the network wait, so a reading added meanwhile is not lost.
export async function syncOnce({ url, code, local, apply, fetcher = fetch }) {
  const { id, key } = await keys(code);
  const address = `${url}/v1/${id}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const found = await fetcher(address, { cache: 'no-store' });
    if (!found.ok && found.status !== 404) throw new Error(`HTTP ${found.status}`);
    const box = found.ok ? await found.json() : { rev: 0 };
    const remote = box.rev ? await open(key, box.data) : null;
    const mine = local();
    const next = remote ? combine(mine, remote) : mine;
    if (fingerprint(next) !== fingerprint(mine)) await apply(next);
    if (remote && fingerprint(next) === fingerprint(remote)) return 'same';
    const sent = await fetcher(address, { method: 'PUT', body: JSON.stringify({ base: box.rev, data: await seal(key, next) }) });
    if (sent.ok) return 'sent';
    if (sent.status !== 409) throw new Error(`HTTP ${sent.status}`);
  }
  throw new Error('busy');
}

export async function erase({ url, code, fetcher = fetch }) {
  const res = await fetcher(`${url}/v1/${(await keys(code)).id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
