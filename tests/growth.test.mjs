import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/growth.js';
import * as WHO from '../src/who.js';

const round = (x) => Math.round(x * 10) / 10;
const curve = (kind, days, length) => [-3, -2, 0, 2, 3].map((z) => round(G.valueAt(G.reference(kind, days, length), z)));

test('curves reproduce the values printed in the WHO tables', () => {
  assert.deepEqual(curve('bbu', 0), [2.1, 2.5, 3.3, 4.4, 5.0]);
  assert.deepEqual(curve('bbu', 84), [4.3, 4.9, 6.2, 7.8, 8.8]); // week 12
  assert.deepEqual(curve('bbu', 30.4375 * 6), [5.7, 6.4, 7.9, 9.8, 10.9]);
  assert.equal(round(G.valueAt(G.reference('bbu', 730), 0)), 12.1); // one half day short of 24 months
  assert.deepEqual(curve('pbu', 84), [54.7, 56.7, 60.8, 64.8, 66.9]);
  assert.deepEqual(curve('pbu', 30.4375 * 12), [68.6, 71.0, 75.7, 80.5, 82.9]);
  assert.deepEqual(curve('bbpb', 0, 55), [3.6, 3.8, 4.5, 5.4, 6.0]);
  assert.deepEqual(curve('bbpb', 0, 110), [14.2, 15.4, 18.3, 21.9, 24.1]);
});

test('tables are complete and rising', () => {
  assert.equal(WHO.WEIGHT_FOR_LENGTH.length, 131);
  assert.equal(WHO.WEIGHT_MONTHS.length, 25);
  assert.equal(WHO.LENGTH_MONTHS.length, 25);
  for (const [t, i] of [[WHO.WEIGHT_WEEKS, 1], [WHO.WEIGHT_MONTHS, 1], [WHO.LENGTH_WEEKS, 0], [WHO.LENGTH_MONTHS, 0], [WHO.WEIGHT_FOR_LENGTH, 0]])
    assert.ok(t.every((r, n) => n === 0 || r[i] > t[n - 1][i]));
});

test('the median scores zero and each curve scores its own z', () => {
  const lms = G.reference('bbu', 84);
  assert.equal(Math.round(G.zScore(lms, lms[1]) * 100), 0);
  assert.equal(Math.round(G.zScore(lms, G.valueAt(lms, -2)) * 100), -200);
});

test('categories follow the Permenkes boundaries', () => {
  const at = (key, z) => G.INDICATORS[key].classify(z).label;
  assert.deepEqual([-3.01, -3, -2.01, -2, 1, 1.01].map((z) => at('bbu', z)),
    ['Severely underweight', 'Underweight', 'Underweight', 'Normal weight', 'Normal weight', 'Risk of overweight']);
  assert.deepEqual([-3.01, -2.5, -2, 3, 3.01].map((z) => at('pbu', z)),
    ['Severely stunted', 'Stunted', 'Normal length', 'Normal length', 'Tall']);
  assert.deepEqual([-3.5, -2.5, 0, 1.5, 2.5, 3.5].map((z) => at('bbpb', z)),
    ['Severely wasted', 'Wasted', 'Well nourished', 'Possible risk of overweight', 'Overweight', 'Obese']);
});

test('reads weight in kg or grams and length in cm', () => {
  assert.deepEqual(['6.250', '6,25', '6250'].map(G.parseWeight), [6.25, 6.25, 6.25]);
  assert.equal(G.parseWeight('abc'), null);
  assert.equal(G.parseLength('55,5'), 55.5);
  assert.equal(G.parseLength('5'), null);
});

test('assesses one measurement, leaving out what is missing', () => {
  const profile = { dob: '2026-01-01', sex: 'Laki-laki' };
  const all = G.assess({ date: '2026-03-26', weight: 6.2, length: 60.8 }, profile);
  assert.deepEqual(all.map((a) => a.key), ['bbu', 'pbu', 'bbpb']);
  assert.deepEqual(G.assess({ date: '2026-03-26', weight: 6.2 }, profile).map((a) => a.key), ['bbu']);
  assert.deepEqual(G.assess({ date: '2028-06-01', weight: 12 }, profile), []);
});

test('corrects the age of a baby born early', () => {
  assert.equal(G.correctedDays(84, 34), 42);
  assert.equal(G.correctedDays(84, 38), 84);
  assert.equal(G.correctedDays(84, undefined), 84);
});

test('the book reading uses completed months and can differ from the exact age', () => {
  const profile = { dob: '2026-01-01', sex: 'Laki-laki' };
  const measure = { date: '2026-03-18', weight: 5.6, length: 55.1 };
  const exact = G.assess(measure, profile).find((a) => a.key === 'pbu');
  const book = G.byBook(exact, measure, profile);
  assert.equal(exact.label, 'Stunted');
  assert.equal(book.months, 2);
  assert.equal(book.label, 'Normal length');
});

test('monthly weight gain is compared with the KMS minimum', () => {
  const list = [{ date: '2026-03-01', weight: 5 }, { date: '2026-04-01', weight: 5.7 }];
  assert.deepEqual(G.weightCheck(list, '2026-01-01'), { grams: 700, minimum: 800, month: 3, ok: false });
  assert.equal(G.weightCheck([list[0], { date: '2026-03-08', weight: 5.2 }], '2026-01-01'), null);
});

test('girls are judged against the girls tables, and nothing is judged without a sex', () => {
  const girl = (kind, days, length) => [-2, 0, 2].map((z) => round(G.valueAt(G.reference(kind, days, length, 'Perempuan'), z)));
  assert.deepEqual(girl('bbu', 0), [2.4, 3.2, 4.2]);
  assert.deepEqual(girl('pbu', 0), [45.4, 49.1, 52.9]);
  assert.equal(G.reference('bbpb', 0, 55, 'Perempuan')[0], -0.3833);
  assert.deepEqual(G.assess({ date: '2026-03-26', weight: 6 }, { dob: '2026-01-01' }), []);
  assert.equal(G.weightCheck([{ date: '2026-03-01', weight: 5 }, { date: '2026-04-01', weight: 5.7 }], '2026-01-01', 'Perempuan'), null);
});
