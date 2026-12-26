// Growth from birth to 2 years: WHO z-scores for boys and girls, read with the categories of
// Permenkes RI No. 2 Tahun 2020. Pure logic, tested by tests/growth.test.mjs.
import { toDate } from './logic.js';
import * as WHO from './who.js';
import { t } from './i18n.js';

export const MAX_DAYS = 730;
const MONTH = 30.4375;
const WFL_L = -0.3521;
// Sex as stored in the data file.
export const BOY = 'Laki-laki';
export const GIRL = 'Perempuan';
const tables = (sex) => (sex === GIRL ? WHO.GIRLS : WHO);

export const ageDays = (dob, date) => Math.round((toDate(date.slice(0, 10)) - toDate(dob)) / 86400000);

// Born before 37 weeks: age is counted from the due date (40 weeks) until 2 years.
export function correctedDays(days, gestationWeeks) {
  if (!gestationWeeks || gestationWeeks >= 37) return days;
  return days - (40 - gestationWeeks) * 7;
}

// Parses what a parent types: "6,2", "6.200" (kg) or "6200" (grams).
export function parseWeight(text) {
  const n = Number(String(text).trim().replace(',', '.'));
  const kg = n > 100 ? n / 1000 : n;
  return kg >= 0.5 && kg <= 30 ? Math.round(kg * 1000) / 1000 : null;
}
export function parseLength(text) {
  const n = Number(String(text).trim().replace(',', '.'));
  return n >= 30 && n <= 120 ? Math.round(n * 10) / 10 : null;
}

const between = (table, at) => {
  const i = Math.min(Math.floor(at), table.length - 2);
  const t = at - i;
  return table[i].map((v, k) => v + (table[i + 1][k] - v) * t);
};

// [L, M, S] for an age, weekly steps up to 13 weeks and monthly steps after.
function byAge(weeks, months, days) {
  const row = days <= 91 ? between(weeks, days / 7) : between(months, days / MONTH);
  return row.length === 2 ? [1, ...row] : row;
}

export function reference(kind, days, length, sex) {
  const table = tables(sex);
  if (kind === 'lengthForLength' || kind === 'bbpb') {
    if (!(length >= 45 && length <= 110)) return null;
    return [table.wflL ?? WFL_L, ...between(table.WEIGHT_FOR_LENGTH ?? table.weightForLength, (length - 45) * 2)];
  }
  if (!(days >= 0 && days <= MAX_DAYS)) return null;
  return kind === 'bbu'
    ? byAge(table.WEIGHT_WEEKS ?? table.weightWeeks, table.WEIGHT_MONTHS ?? table.weightMonths, days)
    : byAge(table.LENGTH_WEEKS ?? table.lengthWeeks, table.LENGTH_MONTHS ?? table.lengthMonths, days);
}

export const valueAt = ([L, M, S], z) => (L ? M * (1 + L * S * z) ** (1 / L) : M * Math.exp(S * z));

export function zScore(lms, y, skewed = true) {
  const [L, M, S] = lms;
  const z = L ? ((y / M) ** L - 1) / (L * S) : Math.log(y / M) / S;
  // WHO's rule for weight measures beyond 3 SD: continue in equal steps.
  if (skewed && z > 3) return 3 + (y - valueAt(lms, 3)) / (valueAt(lms, 3) - valueAt(lms, 2));
  if (skewed && z < -3) return -3 + (y - valueAt(lms, -3)) / (valueAt(lms, -2) - valueAt(lms, -3));
  return z;
}

const cat = (key, tone, icon) => ({ label: t(key), tone, icon });
const indicator = (title, short, unit, normal, classify) => ({ title: t(title), short: t(short), unit, normal, classify });
export const INDICATORS = {
  bbu: indicator('weightForAge', 'wfaShort', 'kg', [-2, 1],
    (z) => z < -3 ? cat('wfaSevere', 'critical', '▼▼') : z < -2 ? cat('wfaLow', 'serious', '▼')
      : z <= 1 ? cat('wfaGood', 'good', '●') : cat('wfaHigh', 'serious', '▲')),
  pbu: indicator('lengthForAge', 'lfaShort', 'cm', [-2, 3],
    (z) => z < -3 ? cat('lfaSevere', 'critical', '▼▼') : z < -2 ? cat('lfaLow', 'serious', '▼')
      : z <= 3 ? cat('lfaGood', 'good', '●') : cat('lfaHigh', 'serious', '▲')),
  bbpb: indicator('weightForLength', 'wflShort', 'kg', [-2, 1],
    (z) => z < -3 ? cat('wflSevere', 'critical', '▼▼') : z < -2 ? cat('wflLow', 'serious', '▼')
      : z <= 1 ? cat('wflGood', 'good', '●') : z <= 2 ? cat('wflRisk', 'serious', '▲')
      : z <= 3 ? cat('wflOver', 'serious', '▲') : cat('wflObese', 'critical', '▲▲')),
};

// The three indicators for one measurement. A value missing from it leaves that indicator out.
export function assess(measure, profile) {
  // The standards differ by sex, so nothing is judged until it is known.
  if (!profile.dob || (profile.sex !== BOY && profile.sex !== GIRL)) return [];
  const chrono = ageDays(profile.dob, measure.date);
  const days = Math.max(0, correctedDays(chrono, profile.gestation));
  const { weight, length } = measure;
  return [['bbu', weight, reference('bbu', days, 0, profile.sex)], ['pbu', length, reference('pbu', days, 0, profile.sex)],
    ['bbpb', weight && length ? weight : null, length ? reference('bbpb', days, length, profile.sex) : null]]
    .filter(([, y, lms]) => y && lms)
    .map(([key, y, lms]) => {
      const info = INDICATORS[key];
      const z = Math.round(zScore(lms, y, key !== 'pbu') * 100) / 100;
      return { key, z, value: y, ...info.classify(z), title: info.title, short: info.short, unit: info.unit,
        min: valueAt(lms, info.normal[0]), median: lms[1], max: valueAt(lms, info.normal[1]) };
    });
}

// Change since the previous measurement that has the same figure.
export function change(measures, field) {
  const have = measures.filter((m) => m[field]);
  if (have.length < 2) return null;
  const [a, b] = have.slice(-2);
  const days = ageDays(a.date, b.date);
  return { amount: b[field] - a[field], days, from: a.date };
}

// Buku KIA and Permenkes count age in completed months, so their reading can differ from the
// exact-age one. Returned only for the age-based indicators.
export function completedMonths(dob, date) {
  const a = toDate(dob);
  const b = toDate(date);
  return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
}
export function byBook(result, measure, profile) {
  if (result.key === 'bbpb' || (profile.gestation && profile.gestation < 37)) return null;
  const months = completedMonths(profile.dob, measure.date);
  const lms = reference(result.key, months * MONTH, 0, profile.sex);
  if (!lms) return null;
  const z = Math.round(zScore(lms, result.value, result.key !== 'pbu') * 100) / 100;
  return { months, z, ...INDICATORS[result.key].classify(z) };
}

// Minimum weight gain per month of age for boys (grams), as printed on the KMS chart.
const KBM = [800, 900, 800, 600, 500, 400, 400, 300, 300, 300, 300, 200];
// Only for two weighings about a month apart.
export function weightCheck(measures, dob, sex) {
  const c = change(measures, 'weight');
  if (sex === GIRL || !dob || !c || c.days < 25 || c.days > 35) return null;
  const month = completedMonths(dob, measures.filter((m) => m.weight).at(-1).date);
  const minimum = KBM[month - 1];
  if (!minimum) return null;
  const grams = Math.round(c.amount * 1000);
  return { grams, minimum, month, ok: grams >= minimum };
}
