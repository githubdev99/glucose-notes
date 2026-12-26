import * as L from './logic.js';
import * as store from './store.js';
import { drawChart, drawGrowth, longDate, shortDate, fullDate, number } from './chart.js';
import * as G from './growth.js';
import { fullscreen } from './zoom.js';
import * as S from './sync.js';
import { icon, fillIcons } from './icons.js';
import { advice, guideHtml } from './guide.js';
import { t, translate, lang, setLang, LANGS, emergencyNumber, setEmergency } from './i18n.js';

const $ = (s) => document.querySelector(s);
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clock = (at) => at.slice(11).replace(':', '.');
const status = (s) => `<span class="status tone-${s.tone}">${s.icon} ${s.label}</span>`;

let doc;
let editing = null;
let days = 30;
let reportDays = 30;

const live = () => L.active(doc.entries);

async function commit(next, fromSync = false) {
  // Set at once, so a save that starts while this one is being written builds on it.
  const before = doc;
  doc = next;
  try {
    await store.save(next);
  } catch (e) {
    doc = before;
    throw e;
  }
  render();
  if (!fromSync) syncSoon();
}

// ---------- motion ----------
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Figures marked data-count run up to their value when a page opens.
function countUp(root) {
  if (calm.matches) return;
  for (const node of root.querySelectorAll('[data-count]')) {
    const to = Number(node.dataset.count);
    const start = performance.now();
    const tick = (now) => {
      // The exact value is written last, whatever happens to the frames in between.
      const t = Math.min(1, Math.max(0, (now - start) / 600));
      node.textContent = Math.round(to * (1 - (1 - t) ** 3));
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(() => { node.textContent = to; }, 800);
  }
}

function dismiss(dialog) {
  if (calm.matches) return dialog.close();
  dialog.classList.add('closing');
  setTimeout(() => {
    dialog.classList.remove('closing');
    dialog.close();
  }, 200);
}

// ---------- input sheet ----------
const form = $('#entry');
const sheet = $('#add');

function setValue(v) {
  form.elements.value.value = v;
  $('#shown').textContent = v || '—';
  const shown = $('#shown');
  shown.classList.toggle('blank', !v);
  shown.classList.remove('bump');
  if (v) {
    void shown.offsetWidth; // restart the little bounce for each digit
    shown.classList.add('bump');
  }
  $('#form-error').textContent = '';
}

function openSheet(id = null) {
  const e = id && doc.entries.find((x) => x.id === id);
  editing = e ? id : null;
  form.reset();
  const at = e ? e.at : L.localStamp(new Date());
  form.date.value = at.slice(0, 10);
  form.time.value = at.slice(11);
  form.context.value = e?.context ?? '';
  form.sinceFeed.value = e?.sinceFeed ?? '';
  form.note.value = e?.note ?? '';
  $('#more').open = Boolean(e && (e.note || e.sinceFeed != null));
  setValue(e ? String(e.value) : '');
  $('#form-title').textContent = e ? t('edit') : t('add');
  $('#delete').hidden = !e;
  $('#delete').textContent = t('delete');
  sheet.showModal();
}

function press(key) {
  const v = form.elements.value.value;
  setValue(key === 'back' ? v.slice(0, -1) : (v + key).replace(/^0+/, '').slice(0, 3));
}
$('#keys').addEventListener('click', (event) => {
  const b = event.target.closest('button');
  if (b && b.id !== 'delete') press(b.dataset.key ?? b.textContent.trim());
});
// A hardware keyboard works too, unless a text field has the focus.
sheet.addEventListener('keydown', (event) => {
  if (event.target.matches('input:not([type=radio])')) return;
  if (/^\d$/.test(event.key)) press(event.key);
  else if (event.key === 'Backspace') press('back');
  else if (event.key === 'Enter' && !event.target.matches('button, summary')) form.requestSubmit();
  else return;
  event.preventDefault();
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const at = `${form.date.value}T${form.time.value.slice(0, 5)}`;
  const value = Number(form.elements.value.value);
  const since = form.sinceFeed.value.trim();
  const error = !L.isValidValue(value) ? t('errValue')
    : !L.isValidStamp(at) ? t('errStamp')
    : at > L.localStamp(new Date(Date.now() + 300000)) ? t('errFuture')
    : doc.profile.dob && at.slice(0, 10) < doc.profile.dob ? t('errBeforeBirth')
    : since && !/^\d{1,4}$/.test(since) ? t('errMinutes')
    : '';
  $('#form-error').textContent = error;
  if (error) return;
  const entry = {
    id: editing ?? (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`),
    at, value, context: form.context.value, sinceFeed: since ? Number(since) : null,
    note: form.note.value.trim(), updatedAt: Date.now(),
  };
  try {
    await commit({ ...doc, entries: L.merge(doc.entries.filter((e) => e.id !== entry.id), [entry]) });
  } catch (e) {
    $('#form-error').textContent = t('errSave', { e: e.message ?? e });
    return;
  }
  dismiss(sheet);
  animate($(`#${document.body.dataset.page}`));
  const s = L.classify(value, doc.settings);
  $('#result').innerHTML = `<div class="badge tone-${s.tone}">${s.icon}</div>
    <p class="value"><output>${value}</output><span>mg/dL</span></p>
    ${status(s)}${advice(s.key)}
    <button class="primary" data-close>${advice(s.key) ? t('gotIt') : t('done')}</button>`;
  $('#done').showModal();
});

// Second tap confirms: window.confirm() is not available inside every webview.
$('#delete').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (button.textContent !== t('sure')) {
    button.textContent = t('sure');
    return;
  }
  const entries = doc.entries.map((e) => (e.id === editing ? { ...e, deleted: true, updatedAt: Date.now() } : e));
  await commit({ ...doc, entries });
  dismiss(sheet);
  toast(t('deleted'));
});

// ---------- latest reading ----------
// The target ruler: where one value sits against the target range.
function ruler(value) {
  const { veryLow, low, high, veryHigh } = doc.settings;
  const from = veryLow - 20;
  const to = veryHigh + 20;
  const at = (v) => Math.min(100, Math.max(0, ((v - from) / (to - from)) * 100));
  // SVG attributes, not style="": the installed app's security policy drops inline styles.
  return `<svg class="ruler" aria-hidden="true"><rect class="track" width="100%" height="100%" rx="3"/>
    <rect class="zone" x="${at(low)}%" width="${at(high) - at(low)}%" height="100%" rx="3"/>
    <circle class="dot tone-${L.classify(value, doc.settings).tone}" cx="${at(value)}%" cy="50%"/></svg>`;
}

const detail = (e) => [
  e.context && L.CONTEXTS[e.context],
  e.sinceFeed != null && t('sinceFeed', { n: e.sinceFeed }),
  e.note,
].filter(Boolean).join(' · ');

function row(e) {
  const s = L.classify(e.value, doc.settings);
  const sub = [clock(e.at), e.context && L.CONTEXTS[e.context], e.note].filter(Boolean).join(' · ');
  return `<button class="item" data-edit="${esc(e.id)}"><i class="dotmark tone-${s.tone}">${s.icon}</i>
    <span><b>${e.value}</b><small>${esc(sub)}</small></span>${ruler(e.value)}</button>`;
}

function renderHome() {
  const entries = live();
  const last = entries.at(-1);
  const week = L.stats(L.withinDays(entries, 7), doc.settings);
  $('#now').innerHTML = last ? `<div class="top"><div><small>${shortDate(last.at)} · ${clock(last.at)}</small>
      <p class="value"><output data-count="${last.value}">${last.value}</output><span>mg/dL</span></p></div>
      ${status(L.classify(last.value, doc.settings))}</div>
    ${ruler(last.value)}
    <dl><div><dt>${t('days', { n: 7 })}</dt><dd>${week.count}×</dd></div><div><dt>${t('average')}</dt><dd>${week.mean ?? '—'}</dd></div>
    <div><dt>${t('minMax')}</dt><dd>${week.count ? `${week.min}–${week.max}` : '—'}</dd></div></dl>`
    : `<p class="empty">${t('noEntries')}</p>`;
  drawChart($('#mini'), L.withinDays(entries, 14), doc.settings);
  renderBodyNow();
  $('#recent').innerHTML = entries.slice(-4).reverse().map((e) => row(e)).join('') || `<p class="empty">${t('none')}</p>`;
}

function renderHistory() {
  const groups = new Map();
  for (const e of live().reverse()) {
    const day = e.at.slice(0, 10);
    groups.set(day, [...(groups.get(day) ?? []), e]);
  }
  $('#list').innerHTML = [...groups].map(([day, list]) =>
    `<div class="card"><h2>${longDate(day)}<span>${L.ageText(doc.profile.dob, day)}</span></h2>${list.map(row).join('')}</div>`,
  ).join('') || `<p class="empty">${t('noEntries')}</p>`;
}

document.querySelector('main').addEventListener('click', (event) => {
  const item = event.target.closest('[data-edit]');
  if (item) openSheet(item.dataset.edit);
  const body = event.target.closest('[data-body]');
  if (body) openMeasure(body.dataset.body);
});

// ---------- growth ----------
const measures = () => L.activeMeasures(doc.measures);
const sizes = (m) => [m.weight && `${number(m.weight, 2)} kg`, m.length && `${number(m.length)} cm`].filter(Boolean).join(' · ');
const signed = (v, digits) => `${v >= 0 ? '+' : '−'}${number(Math.abs(v), digits)}`;

const ago = (date) => {
  const days = G.ageDays(date, today());
  return days <= 0 ? t('today') : days === 1 ? t('yesterday') : t('daysAgo', { n: days });
};
const lastMeasured = (m) => t('lastMeasured', { date: fullDate(m.date), ago: ago(m.date) });

function changes(list) {
  const w = G.change(list, 'weight');
  const l = G.change(list, 'length');
  // The KMS minimum gain and the Buku KIA reading are Indonesian tools, shown only in Indonesian.
  const kbm = lang === 'id' && G.weightCheck(list, doc.profile.dob, doc.profile.sex);
  return [kbm && t('kbm', { month: kbm.month, grams: kbm.grams, min: kbm.minimum, verdict: t(kbm.ok ? 'kbmOk' : 'kbmLow') }),
    w && t('changeWeight', { d: signed(Math.round(w.amount * 1000), 0), n: w.days, per: signed(Math.round((w.amount * 1000) / Math.max(1, w.days)), 0) }),
    l && t('changeLength', { d: signed(l.amount, 1), n: l.days })].filter(Boolean);
}

// Where a z-score sits between −4 and +4, with the normal range shaded.
function zRuler(result) {
  const at = (z) => Math.min(100, Math.max(0, ((z + 4) / 8) * 100));
  const [from, to] = G.INDICATORS[result.key].normal;
  return `<svg class="ruler" aria-hidden="true"><rect class="track" width="100%" height="100%" rx="4"/>
    <rect class="zone" x="${at(from)}%" width="${at(to) - at(from)}%" height="100%" rx="4"/>
    <circle class="dot tone-${result.tone}" cx="${at(result.z)}%" cy="50%"/></svg>`;
}

const indicator = (r, book) => `<div class="indicator">
  <p><b>${r.title}</b>${status(r)}</p>
  ${zRuler(r)}
  <p><small>${t(r.key === 'bbpb' ? 'normalLength' : 'normalHere', { z: number(r.z, 2), min: number(r.min), max: number(r.max), unit: r.unit })}</small></p>
  ${lang === 'id' && book && book.label !== r.label ? `<p class="book"><small>${t('byBook', { m: book.months, z: number(book.z, 2), label: book.label })}</small></p>` : ''}</div>`;

// What to do when a result falls outside the normal range.
function growthAdvice(results) {
  if (!results.some((r) => r.tone !== 'good')) return '';
  const short = results.some((r) => r.key === 'pbu' && r.z < -2);
  return `<div class="advice">${icon('alert')}<div><b>${t('takeToDoctor')}</b>
    <p>${t(short ? 'adviceShort' : 'adviceOnce')}</p></div></div>`;
}

function renderBodyNow() {
  const last = measures().at(-1);
  const results = last ? G.assess(last, doc.profile) : [];
  $('#body-now').innerHTML = last
    ? `<button class="bodyline" data-tab="growth"><span><b>${sizes(last)}</b><small>${lastMeasured(last)}</small></span></button>
      <div class="chips">${results.map((r) => `<span class="chip tone-${r.tone}">${r.icon} ${r.label}</span>`).join('')}</div>`
    : `<button class="primary" data-measure>${t('measureAdd')}</button>`;
}

function renderGrowth() {
  const list = measures();
  const last = list.at(-1);
  const results = last ? G.assess(last, doc.profile) : [];
  const corrected = doc.profile.gestation && doc.profile.gestation < 37;
  $('#assess').innerHTML = last ? `<div class="card">
      <h2>${sizes(last)}</h2>
      <p class="sub updated">${lastMeasured(last)}</p>
      <p class="sub">${t('ageAt', { age: L.ageText(doc.profile.dob, last.date) || '—' })}${corrected ? t('corrected') : ''}</p>
      ${results.map((r) => indicator(r, G.byBook(r, last, doc.profile))).join('') || `<p class="empty">${t('needProfile')}</p>`}
      ${changes(list).map((c) => `<p class="sub">${c}</p>`).join('')}
    </div>${growthAdvice(results)}` : '';
  drawGrowth($('#grow-weight'), list, doc.profile, 'bbu');
  drawGrowth($('#grow-length'), list, doc.profile, 'pbu');
  $('#measures').innerHTML = [...list].reverse().map((m) => `<button class="item" data-body="${esc(m.id)}">
      <span><b>${sizes(m)}</b><small>${fullDate(m.date)}${m.note ? ` · ${esc(m.note)}` : ''}</small></span></button>`).join('')
    || `<p class="empty">${t('notYet')}</p>`;
}

function growthReport() {
  const list = measures();
  if (!list.length) return '';
  const rows = list.map((m) => {
    const by = Object.fromEntries(G.assess(m, doc.profile).map((r) => [r.key, r]));
    const cell = (r) => (r ? `${number(r.z, 2)}<small>${r.label}</small>` : '—');
    return `<tr><td>${fullDate(m.date)}<small>${L.ageText(doc.profile.dob, m.date)}</small></td>
      <td>${sizes(m)}</td><td>${cell(by.bbu)}</td><td>${cell(by.pbu)}</td><td>${cell(by.bbpb)}</td></tr>`;
  }).join('');
  return `<h2>${t('growthTitle')}</h2><table><tr><th>${t('date')}</th><th>${t('size')}</th><th>${t('wfaShort')}</th><th>${t('lfaShort')}</th><th>${t('wflShort')}</th></tr>${rows}</table>
    <p><small>${t('growthNote')}${changes(list).length ? ` ${changes(list).join('. ')}.` : ''}</small></p>`;
}

const bodyForm = $('#body-entry');
const bodySheet = $('#measure');
let editingBody = null;

function openMeasure(id = null) {
  const m = id && doc.measures.find((x) => x.id === id);
  editingBody = m ? id : null;
  bodyForm.reset();
  bodyForm.date.value = m ? m.date : today();
  bodyForm.weight.value = m?.weight ? String(m.weight).replace('.', ',') : '';
  bodyForm.length.value = m?.length ? String(m.length).replace('.', ',') : '';
  bodyForm.note.value = m?.note ?? '';
  $('#body-title').textContent = m ? t('editMeasure') : t('measure');
  $('#body-error').textContent = '';
  $('#body-delete').hidden = !m;
  $('#body-delete').textContent = t('delete');
  bodySheet.showModal();
}

bodyForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const date = bodyForm.date.value;
  const rawWeight = bodyForm.weight.value.trim();
  const rawLength = bodyForm.length.value.trim();
  const weight = rawWeight ? G.parseWeight(rawWeight) : null;
  const length = rawLength ? G.parseLength(rawLength) : null;
  const error = !L.isValidStamp(`${date}T00:00`) ? t('errDate')
    : date > today() ? t('errFutureDate')
    : doc.profile.dob && date < doc.profile.dob ? t('errBeforeBirth')
    : !rawWeight && !rawLength ? t('errNeedSize')
    : rawWeight && weight === null ? t('errWeight')
    : rawLength && length === null ? t('errLength')
    : '';
  $('#body-error').textContent = error;
  if (error) return;
  const measure = { id: editingBody ?? `m-${Date.now()}`, date, weight, length, note: bodyForm.note.value.trim(), updatedAt: Date.now() };
  try {
    await commit({ ...doc, measures: L.merge(doc.measures.filter((m) => m.id !== measure.id), [measure]) });
  } catch (e) {
    $('#body-error').textContent = t('errSave', { e: e.message ?? e });
    return;
  }
  dismiss(bodySheet);
  animate($(`#${document.body.dataset.page}`));
  toast(t('saved'));
});

$('#body-delete').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (button.textContent !== t('sure')) {
    button.textContent = t('sure');
    return;
  }
  await commit({ ...doc, measures: doc.measures.map((m) => (m.id === editingBody ? { ...m, deleted: true, updatedAt: Date.now() } : m)) });
  dismiss(bodySheet);
  toast(t('deleted'));
});

// ---------- full screen ----------
const CHARTS = {
  mini: [t('bloodSugar14'), (host, options) => drawChart(host, L.withinDays(live(), 14), doc.settings, options)],
  trend: [t('bloodSugar'), (host, options) => drawChart(host, L.withinDays(live(), days), doc.settings, options)],
  'grow-weight': [t('weightForAge'), (host, options) => drawGrowth(host, measures(), doc.profile, 'bbu', options)],
  'grow-length': [t('lengthForAge'), (host, options) => drawGrowth(host, measures(), doc.profile, 'pbu', options)],
};
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-full]');
  if (button) fullscreen($('#full'), ...CHARTS[button.dataset.full]);
});

// ---------- charts ----------
const tile = (label, value, tone = '') => `<div class="tile ${tone}"><b ${typeof value === 'number' ? `data-count="${value}"` : ''}>${value}</b><span>${label}</span></div>`;

// Short lines for the doctor's report.
function findings(entries) {
  if (!entries.length) return `<p>${t('noData')}</p>`;
  const s = doc.settings;
  const st = L.stats(entries, s);
  const empty = L.byPeriod(entries, s).filter((p) => !p.stats.count).map((p) => `${p.name} (${p.hours})`);
  const out = [t('findingsCount', { n: st.count, from: shortDate(entries[0].at), to: shortDate(entries.at(-1).at) }),
    t('findingsTarget', { low: s.low, high: s.high, in: st.inRange, below: st.below, above: st.above }),
    t('findingsStats', { mean: st.mean, median: st.median, min: st.min, max: st.max, sd: st.sd })];
  if (empty.length) out.push(t('notChecked', { list: empty.join(', ') }));
  return `<ul>${out.map((x) => `<li>${x}</li>`).join('')}</ul>`;
}

function periodTable(entries) {
  return `<table><tr><th>${t('periodHead')}</th><th>${t('checks')}</th><th>${t('average')}</th><th>${t('min')}</th><th>${t('max')}</th></tr>${
    L.byPeriod(entries, doc.settings).map(({ name, hours, stats: s }) =>
      `<tr><td>${name}<small>${hours}</small></td><td>${s.count}</td><td>${s.mean ?? '—'}</td><td>${s.min ?? '—'}</td><td>${s.max ?? '—'}</td></tr>`).join('')
  }</table>`;
}

function renderCharts() {
  const entries = L.withinDays(live(), days);
  const st = L.stats(entries, doc.settings);
  $('#tiles').innerHTML = st.count
    ? tile(t('average'), st.mean) + tile(t('lowest'), st.min) + tile(t('highest'), st.max) +
      tile(t('inTarget'), `${st.inRange}/${st.count}`, 'good') + tile(t('low'), st.below, st.below ? 'bad' : '') +
      tile(t('high'), st.above, st.above ? 'bad' : '')
    : '';
  drawChart($('#trend'), entries, doc.settings);
  renderPeriods(entries);
}

// One row per part of the day: the spread of readings on the target ruler, with the numbers written out.
function renderPeriods(entries) {
  const { low, high } = doc.settings;
  const from = Math.min(low - 30, ...entries.map((e) => e.value));
  const to = Math.max(high + 30, ...entries.map((e) => e.value));
  const at = (v) => ((v - from) / (to - from)) * 100;
  const symbols = ['moon', 'sunrise', 'sun', 'moon'];
  $('#periods').innerHTML = L.byPeriod(entries, doc.settings).map(({ name, hours, stats: st }, i) => {
    const symbol = symbols[i];
    const spread = st.count
      ? `<line class="spread" x1="${at(st.min)}%" x2="${at(st.max)}%" y1="50%" y2="50%"/>
         <circle class="dot tone-${L.classify(st.mean, doc.settings).tone}" cx="${at(st.mean)}%" cy="50%"/>` : '';
    return `<div class="period${st.count ? '' : ' none'}"><i>${icon(symbol)}</i>
      <div><p><b>${name}</b><small>${hours}</small></p>
        <svg class="ruler" aria-hidden="true"><rect class="track" width="100%" height="100%" rx="4"/>
          <rect class="zone" x="${at(low)}%" width="${at(high) - at(low)}%" height="100%" rx="4"/>${spread}</svg>
        <p><small>${st.count ? t('periodLine', { n: st.count, min: st.min, max: st.max }) : t('never')}</small></p></div>
      <strong ${st.count ? `data-count="${st.mean}"` : ''}>${st.mean ?? '—'}</strong></div>`;
  }).join('');
}

// ---------- doctor report ----------
// The same markup is the page, the PDF and its preview.
function reportHtml(entries) {
  const { name, dob, sex } = doc.profile;
  const s = doc.settings;
  const now = L.localStamp(new Date());
  const who = sex === G.BOY ? t('boy') : sex === G.GIRL ? t('girl') : '';
  return `<h2>${t('reportTitle')}</h2>
    <p><b>${esc(name) || '—'}</b>${who ? ` · ${who}` : ''}<br>
    ${t('born', { date: dob ? longDate(dob) : '—', age: L.ageText(dob, now) || '—' })}<br>
    ${t('made', { date: longDate(now), low: s.low, high: s.high })}</p>
    ${findings(entries)}
    ${entries.length ? `<div class="chart report-chart"></div>
    ${periodTable(entries)}
    <table class="log">
    <tr><th>${t('periodHead')}</th><th class="num">${t('glucose')}</th><th>${t('details')}</th></tr>${
      entries.map((e) => `<tr><td>${shortDate(e.at)}, ${clock(e.at)}<small>${L.ageText(dob, e.at)}</small></td>
        <td class="num"><b>${e.value}</b></td><td>${status(L.classify(e.value, s))}<small>${esc(detail(e))}</small></td></tr>`).join('')
    }</table>` : ''}
    ${growthReport()}`;
}

function fillReport(host) {
  const entries = L.withinDays(live(), reportDays);
  host.innerHTML = reportHtml(entries);
  if (entries.length) drawChart(host.querySelector('.report-chart'), entries, doc.settings);
}
const renderReport = () => fillReport($('#sheet'));

function summaryText() {
  const entries = L.withinDays(live(), reportDays);
  const st = L.stats(entries, doc.settings);
  const head = t('summaryHead', { name: doc.profile.name, age: L.ageText(doc.profile.dob, L.localStamp(new Date())) });
  if (!st.count) return `${head}: ${t('noData')}`;
  const body = measures().at(-1);
  const judged = body ? G.assess(body, doc.profile).map((r) => `${r.short} ${number(r.z, 2)} ${r.label}`).join(', ') : '';
  return [head,
    ...(body ? [t('summaryBody', { date: fullDate(body.date), sizes: sizes(body), list: judged })] : []),
    t('summaryStats', { n: st.count, mean: st.mean, min: st.min, max: st.max, below: st.below, above: st.above }),
    ...entries.map((e) => `${shortDate(e.at)} ${clock(e.at)}: ${e.value}${detail(e) ? ` (${detail(e)})` : ''}`),
  ].join('\n');
}

// Every export is shown first; nothing leaves the app until the button in the preview is pressed.
let confirmPreview;
function preview(title, action, fill, run) {
  const dialog = $('#preview');
  $('#preview-title').textContent = title;
  $('#preview-action').textContent = action;
  confirmPreview = run;
  dialog.showModal();
  const body = $('#preview-body');
  body.replaceChildren();
  fill(body);
  body.scrollTop = 0;
}
$('#preview-action').addEventListener('click', () => {
  $('#preview').close();
  attempt(confirmPreview);
});

let hideToast;
function toast(text) {
  $('#toast').textContent = text;
  $('#toast').hidden = false;
  clearTimeout(hideToast);
  hideToast = setTimeout(() => { $('#toast').hidden = true; }, 3500);
}
const attempt = async (work) => {
  try {
    const message = await work();
    if (message) toast(message);
  } catch (e) {
    toast(t('failed', { e: e.message ?? e }));
  }
};
const today = () => L.localStamp(new Date()).slice(0, 10);

$('#print').addEventListener('click', () => preview(t('previewPdf'), t('savePdf'), (body) => {
  body.innerHTML = '<div class="paper"></div>';
  fillReport(body.firstChild);
}, () => store.printPage()));

$('#copy').addEventListener('click', () => {
  const text = summaryText();
  preview(t('previewText'), t('copyText'), (body) => {
    body.append(Object.assign(document.createElement('pre'), { textContent: text }));
  }, async () => {
    await navigator.clipboard.writeText(text);
    return t('copied');
  });
});

$('#csv').addEventListener('click', () => {
  const entries = L.withinDays(live(), reportDays);
  preview(t('previewCsv'), t('saveCsv'), (body) => {
    const [head, ...rows] = L.csvRows(entries, doc.profile, doc.settings);
    const line = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('')}</tr>`;
    body.innerHTML = `<div class="wide"><table class="grid-table">${line(head, 'th')}${rows.map((r) => line(r, 'td')).join('')}</table></div>`;
  }, () => store.exportFile(`glucose-${today()}.csv`, L.toCsv(entries, doc.profile, doc.settings), 'text/csv'));
});
$('#backup').addEventListener('click', () => attempt(() =>
  store.exportFile(`glucose-notes-backup-${today()}.json`, JSON.stringify(doc, null, 1), 'application/json')));

$('#restore').addEventListener('change', (event) => attempt(async () => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const other = L.readBackup(await file.text());
  const before = live().length;
  const fresh = !doc.profile.name && !doc.profile.dob;
  await commit({
    ...doc,
    profile: fresh ? { ...doc.profile, ...other.profile } : doc.profile,
    settings: fresh ? { ...doc.settings, ...other.settings } : doc.settings,
    entries: L.merge(doc.entries, other.entries),
    measures: L.merge(doc.measures, other.measures ?? []),
  });
  return t('imported', { n: live().length - before, total: live().length });
}));

$('#import-notes').addEventListener('click', () => attempt(async () => {
  const { entries, failed } = L.parseNotes($('#notes').value);
  const have = new Set(live().map((e) => `${e.at}|${e.value}`));
  const added = entries.filter((e) => !have.has(e.id));
  // Stamped now, so a line pasted again after being deleted comes back.
  if (added.length) await commit({ ...doc, entries: L.merge(doc.entries, added) });
  $('#notes').value = failed.join('\n');
  return t('notesAdded', { added: added.length, had: entries.length - added.length, failed: failed.length });
}));

// ---------- settings ----------
const profile = $('#profile');
function fillProfile() {
  for (const k of ['name', 'dob', 'sex', 'gestation']) profile[k].value = doc.profile[k] ?? '';
  for (const k of Object.keys(L.DEFAULT_SETTINGS)) profile[k].value = doc.settings[k];
}
profile.addEventListener('submit', (event) => {
  event.preventDefault();
  const settings = Object.fromEntries(Object.keys(L.DEFAULT_SETTINGS).map((k) => [k, Number(profile[k].value)]));
  const { veryLow, low, high, veryHigh } = settings;
  if (!(veryLow > 0 && veryLow <= low && low < high && high <= veryHigh))
    return toast(t('errTargets'));
  attempt(async () => {
    await commit({ ...doc, settings, profileAt: Date.now(), profile: { name: profile.name.value.trim(), dob: profile.dob.value, sex: profile.sex.value, gestation: Number(profile.gestation.value) || null } });
    return t('saved');
  });
});

// ---------- family sync ----------
const syncUrl = () => localStorage.getItem('gn-sync-url') || '';
const familyCode = () => localStorage.getItem('gn-family') || '';
let syncing = false;
let again = false;
let syncTimer;
let syncState = '';

function syncSoon() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 1200);
}

function showSync(state = syncState) {
  syncState = state;
  const on = Boolean(familyCode());
  $('#sync-off').hidden = on;
  $('#sync-on').hidden = !on;
  $('#family-code').textContent = familyCode();
  if (document.activeElement !== $('#sync-server')) $('#sync-server').value = syncUrl();
  $('#sync-state').textContent = on ? state : '';
}

async function syncNow() {
  const code = familyCode();
  // A file that could not be read leaves no document, and nothing may be written then.
  if (!syncUrl() || !code || !doc) return;
  if (syncing) {
    again = true;
    return;
  }
  syncing = true;
  try {
    await S.syncOnce({ url: syncUrl(), code, local: () => doc, apply: async (next) => {
      await commit(next, true);
      if (document.body.dataset.page === 'settings' && !profile.contains(document.activeElement)) fillProfile();
    } });
    showSync(t('syncedAt', { time: clock(L.localStamp(new Date())) }));
  } catch (e) {
    showSync(e instanceof TypeError ? t('syncOffline') : t('syncFailed', { e: e.message ?? e }));
  }
  syncing = false;
  if (again) {
    again = false;
    syncSoon();
  }
}

function setFamily(code) {
  if (code) localStorage.setItem('gn-family', code);
  else localStorage.removeItem('gn-family');
  showSync('');
}
// Takes the address from the field, or from the pasted family message.
function useServer(...texts) {
  const url = texts.map(S.readServer).find(Boolean);
  if (url) localStorage.setItem('gn-sync-url', url);
  showSync();
  return Boolean(url);
}
$('#sync-server').addEventListener('change', (event) => {
  const text = event.target.value.trim();
  if (!text) localStorage.removeItem('gn-sync-url');
  else if (!useServer(text)) return toast(t('serverInvalid'));
  event.target.blur();
  showSync('');
  syncNow();
});
$('#sync-start').addEventListener('click', () => {
  if (!useServer($('#sync-server').value)) return toast(t('serverNeeded'));
  setFamily(S.newCode());
  syncNow();
});
$('#sync-join').addEventListener('click', () => attempt(async () => {
  const code = S.readCode($('#join-code').value);
  if (!code) return t('codeInvalid');
  if (!useServer($('#join-code').value, $('#sync-server').value)) return t('serverNeeded');
  if (!(await S.exists({ url: syncUrl(), code }))) return t('codeUnknown');
  setFamily(code);
  $('#join-code').value = '';
  await syncNow();
  fillProfile();
  return t('codeJoined');
}));
$('#sync-share').addEventListener('click', () => attempt(async () => {
  const text = t('shareText', { code: familyCode(), url: syncUrl() });
  if (matchMedia('(pointer: coarse)').matches && navigator.share) {
    await navigator.share({ text }).catch((e) => { if (e.name !== 'AbortError') throw e; });
    return '';
  }
  await navigator.clipboard.writeText(text);
  return t('copied');
}));
const confirmFirst = (selector, run) => $(selector).addEventListener('click', (event) => {
  const button = event.currentTarget;
  if (button.textContent !== t('sure')) {
    button.textContent = t('sure');
    return;
  }
  button.textContent = t(button.dataset.i18n);
  attempt(run);
});
confirmFirst('#sync-stop', async () => {
  setFamily('');
  return t('saved');
});
confirmFirst('#sync-erase', async () => {
  await S.erase({ url: syncUrl(), code: familyCode() });
  setFamily('');
  return t('deleted');
});
addEventListener('online', syncNow);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
setInterval(() => { if (!document.hidden) syncNow(); }, 60_000);

// ---------- shell ----------
function render() {
  const { name, dob } = doc.profile;
  $('#who').textContent = TITLES[document.body.dataset.page] ?? (name || 'Glucose Notes');
  $('#avatar').textContent = (name || 'A')[0].toUpperCase();
  $('#age').textContent = dob ? L.ageText(dob, L.localStamp(new Date())) : t('setChild');
  for (const [id, value] of [['#range', days], ['#report-range', reportDays]])
    for (const b of $(id).children) b.setAttribute('aria-pressed', Number(b.dataset.days) === value);
  if (!$('#home').hidden) renderHome();
  if (!$('#history').hidden) renderHistory();
  if (!$('#charts').hidden) renderCharts();
  if (!$('#growth').hidden) renderGrowth();
  if (!$('#report').hidden) renderReport();
}

const TITLES = { growth: t('growth'), history: t('history'), charts: t('charts'), report: t('report'), guide: t('emergency'), settings: t('settings') };

function show(tab) {
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== tab;
  for (const b of document.querySelectorAll('nav [data-tab], header [data-tab]')) b.setAttribute('aria-current', b.dataset.tab === tab);
  document.body.dataset.page = tab;
  if (tab === 'settings') fillProfile();
  render();
  animate($(`#${tab}`));
  scrollTo(0, 0);
}

let entering;
function animate(section) {
  for (const s of document.querySelectorAll('main > section')) s.classList.remove('enter');
  section.classList.add('enter');
  countUp(section);
  clearTimeout(entering);
  entering = setTimeout(() => section.classList.remove('enter'), 1600);
}

document.addEventListener('click', (event) => {
  const tab = event.target.closest('button[data-tab]');
  if (tab) return show(tab.dataset.tab);
  if (event.target.closest('[data-add]')) return openSheet();
  if (event.target.closest('[data-measure]')) return openMeasure();
  if (event.target.closest('[data-close]')) dismiss(event.target.closest('dialog'));
});
$('#range').addEventListener('click', (e) => { if (e.target.dataset.days) { days = Number(e.target.dataset.days); render(); animate($('#charts')); } });
$('#report-range').addEventListener('click', (e) => { if (e.target.dataset.days) { reportDays = Number(e.target.dataset.days); render(); animate($('#report')); } });
let resize;
let width = innerWidth;
addEventListener('resize', () => {
  if (innerWidth === width) return;
  width = innerWidth;
  clearTimeout(resize);
  resize = setTimeout(() => show(document.body.dataset.page), 150);
});
addEventListener('beforeprint', () => {
  $('#report').classList.remove('enter'); if (!$('#report').hidden) renderReport(); });

$('#guide').innerHTML = guideHtml();
translate();
for (const b of document.querySelectorAll('[data-days-label]')) b.textContent = t('days', { n: b.dataset.days });
fillIcons();

// Language and emergency number belong to this device, not to the child's data.
$('#language').innerHTML = LANGS.map(([code, name]) => `<option value="${code}">${name}</option>`).join('');
$('#language').value = lang;
$('#language').addEventListener('change', (e) => {
  setLang(e.target.value);
  location.reload();
});
$('#emergency-number').value = emergencyNumber();
$('#emergency-number').addEventListener('change', (e) => {
  setEmergency(e.target.value);
  e.target.value = emergencyNumber();
  $('#guide').innerHTML = guideHtml();
  toast(t('saved'));
});
try {
  doc = await store.load();
  show('home');
  showSync();
  syncNow();
} catch (e) {
  // Stay read-only: saving now could overwrite a file we failed to read.
  $('#fatal').hidden = false;
  $('#fatal').textContent = t('unreadable', { e: e.message ?? e });
  for (const s of document.querySelectorAll('main > section, nav, header button')) s.hidden = true;
}

// Offline is normal for this app, so a failed check stays silent.
store.checkUpdate().then((version) => {
  if (!version) return;
  $('#update span').textContent = t('updateReady', { v: version });
  $('#update').hidden = false;
}).catch(() => {});
$('#update button').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = t('updating');
  try {
    await store.installUpdate();
  } catch (e) {
    button.disabled = false;
    button.textContent = t('updateNow');
    toast(t('failed', { e: e.message ?? e }));
  }
});

if (!store.tauri && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
navigator.storage?.persist?.();
