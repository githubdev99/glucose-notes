// Pure data logic: no DOM, no storage. Tested by tests/logic.test.mjs.
import { t } from './i18n.js';

export const DEFAULT_SETTINGS = { veryLow: 50, low: 70, high: 150, veryHigh: 200 };

// The keys are what is stored in the data file; only the words shown are translated.
export const CONTEXTS = {
  '': t('ctxNone'),
  sebelum: t('ctxBefore'),
  sesudah: t('ctxAfter'),
  tidur: t('ctxSleep'),
  gejala: t('ctxSick'),
};

const pad = (n) => String(n).padStart(2, '0');
export const localStamp = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const toDate = (stamp) => new Date(stamp.length === 10 ? `${stamp}T00:00` : stamp);

export const isValidStamp = (s) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) && localStamp(toDate(s)) === s;
export const isValidValue = (v) => Number.isInteger(v) && v >= 10 && v <= 800;

export function parseNotes(text, now = new Date()) {
  const entries = [];
  const failed = [];
  const re = /^\s*(\d{1,2})[:.](\d{2})\s*,\s*(\d{1,2})\s*[-/]\s*(\d{1,2})(?:\s*[-/]\s*(\d{4}))?\s*:\s*(\d{1,4})\s*$/;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const m = line.match(re);
    if (!m) {
      failed.push(line.trim());
      continue;
    }
    const [, h, min, day, month, year, value] = m;
    const make = (y) => `${y}-${pad(month)}-${pad(day)}T${pad(h)}:${min}`;
    let at = make(year || now.getFullYear());
    if (!year && at > localStamp(now)) at = make(now.getFullYear() - 1);
    if (!isValidStamp(at) || !isValidValue(Number(value))) failed.push(line.trim());
    else entries.push({ id: `${at}|${value}`, at, value: Number(value), context: '', updatedAt: now.getTime() });
  }
  return { entries, failed };
}

export function ageText(dob, stamp) {
  if (!dob) return '';
  const from = toDate(dob);
  const to = toDate(stamp.slice(0, 10));
  if (to < from) return '';
  let months = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth();
  const anchor = (n) => {
    const last = new Date(from.getFullYear(), from.getMonth() + n + 1, 0).getDate();
    return new Date(from.getFullYear(), from.getMonth() + n, Math.min(from.getDate(), last));
  };
  if (anchor(months) > to) months -= 1;
  const days = Math.round((to - anchor(months)) / 86400000);
  return months === 0 ? t('ageDays', { d: days }) : t('ageMonthsDays', { m: months, d: days });
}

const level = (key, icon, tone) => ({ key, label: t(key), icon, tone });
export const STATUS = {
  veryLow: level('veryLow', '▼▼', 'critical'),
  low: level('low', '▼', 'serious'),
  ok: level('ok', '●', 'good'),
  high: level('high', '▲', 'serious'),
  veryHigh: level('veryHigh', '▲▲', 'critical'),
};

export function classify(value, s) {
  if (value < s.veryLow) return STATUS.veryLow;
  if (value < s.low) return STATUS.low;
  if (value > s.veryHigh) return STATUS.veryHigh;
  if (value > s.high) return STATUS.high;
  return STATUS.ok;
}

export function stats(entries, settings) {
  const v = entries.map((e) => e.value).sort((a, b) => a - b);
  const count = v.length;
  if (!count) return { count: 0 };
  const mean = v.reduce((a, b) => a + b, 0) / count;
  const mid = Math.floor(count / 2);
  return {
    count,
    mean: Math.round(mean),
    median: Math.round(count % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2),
    min: v[0],
    max: v[count - 1],
    sd: count > 1 ? Math.round(Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (count - 1))) : 0,
    below: v.filter((x) => x < settings.low).length,
    above: v.filter((x) => x > settings.high).length,
    inRange: v.filter((x) => x >= settings.low && x <= settings.high).length,
  };
}

const period = (key, from, to) => ({ key, name: t(key), hours: `${String(from).padStart(2, '0')}–${String(to).padStart(2, '0')}`, from, to });
export const PERIODS = [period('night', 0, 6), period('morning', 6, 12), period('afternoon', 12, 18), period('evening', 18, 24)];

export const byPeriod = (entries, settings) =>
  PERIODS.map((p) => ({
    ...p,
    stats: stats(entries.filter((e) => {
      const h = Number(e.at.slice(11, 13));
      return h >= p.from && h < p.to;
    }), settings),
  }));

export const active = (entries) => entries.filter((e) => !e.deleted).sort((a, b) => a.at.localeCompare(b.at));
export const activeMeasures = (measures = []) => measures.filter((m) => !m.deleted).sort((a, b) => a.date.localeCompare(b.date));

export function withinDays(entries, days, now = new Date()) {
  if (!days) return entries;
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  return entries.filter((e) => e.at >= localStamp(from));
}

// Union by id; the newest updatedAt wins, so edits and deletions carry across devices.
export function merge(mine, theirs) {
  const map = new Map(mine.map((e) => [e.id, e]));
  for (const e of theirs) {
    const have = map.get(e.id);
    if (!have || (e.updatedAt || 0) > (have.updatedAt || 0)) map.set(e.id, e);
  }
  return [...map.values()];
}

export function readBackup(text) {
  const doc = JSON.parse(text);
  const ok =
    doc && doc.version === 1 && Array.isArray(doc.entries) &&
    doc.entries.every((e) => e && typeof e.id === 'string' && isValidStamp(e.at) && isValidValue(e.value)) &&
    (doc.measures === undefined || (Array.isArray(doc.measures) &&
      doc.measures.every((m) => m && typeof m.id === 'string' && isValidStamp(`${m.date}T00:00`))));
  if (!ok) throw new Error(t('notBackup'));
  return doc;
}

// The same rows feed the spreadsheet file and its preview.
export function csvRows(entries, profile, settings) {
  const head = [t('date'), t('time'), t('csvAge'), `${t('glucose')} (mg/dL)`, t('csvStatus'), t('context'), t('minutesSince'), t('note')];
  return [head, ...entries.map((e) => [
    e.at.slice(0, 10), e.at.slice(11), ageText(profile.dob, e.at), e.value,
    classify(e.value, settings).label, e.context ? CONTEXTS[e.context] : '', e.sinceFeed ?? '', e.note ?? '',
  ])];
}

export function toCsv(entries, profile, settings) {
  const cell = (x) => {
    let s = String(x ?? '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return csvRows(entries, profile, settings).map((r) => r.map(cell).join(',')).join('\n');
}
