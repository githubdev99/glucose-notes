// Hand-drawn SVG charts on real coordinates: a titled Y axis, a titled X axis, gridlines on both.
// Readings are joined by straight segments, because nothing was measured in between.
import { classify, toDate, CONTEXTS } from './logic.js';
import * as G from './growth.js';
import { t, locale } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
};
const div = (className, text = '') => Object.assign(document.createElement('div'), { className, textContent: text });
export const shortDate = (s) => toDate(s).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
export const longDate = (s) =>
  toDate(s).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
export const fullDate = (s) => toDate(s).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
export const number = (v, digits = 1) => v.toLocaleString(locale, { maximumFractionDigits: digits });
const clock = (s) => s.slice(11).replace(':', '.');
const DAY = 86400000;

const path = (points) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join('');

// The frame shared by every chart: gridlines, ticks, the two axes and their titles.
function frame(host, { yTitle, xTitle, yTicks, xTicks, yRange, xRange, right = 12, height = 290, view = [0, 1] }) {
  const W = Math.max(280, host.clientWidth || 680);
  const H = height;
  const m = { t: 30, r: right, b: 44, l: 40 };
  const span = xRange[1] - xRange[0];
  const [a, b] = [xRange[0] + span * view[0], xRange[0] + span * view[1]];
  const X = (v) => m.l + ((v - a) / (b - a)) * (W - m.l - m.r);
  const Y = (v) => m.t + (1 - (v - yRange[0]) / (yRange[1] - yRange[0])) * (H - m.t - m.b);
  const box = { left: m.l, right: W - m.r, top: m.t, bottom: H - m.b };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': t('chartLabel', { y: yTitle, x: xTitle }) });
  for (const v of yTicks) {
    svg.append(el('line', { x1: box.left, x2: box.right, y1: Y(v), y2: Y(v), class: 'grid' }),
      el('text', { x: box.left - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'axis' }, number(v)));
  }
  // Everything that lives on the X axis is clipped to the plot when zoomed in.
  const clip = `clip-${++serial}`;
  const clipPath = el('clipPath', { id: clip });
  clipPath.append(el('rect', { x: box.left - 7, y: 0, width: box.right - box.left + 14, height: box.bottom }));
  svg.append(clipPath);
  for (const { at, label } of xTicks(a, b, box.right - box.left)) {
    svg.append(el('line', { x1: X(at), x2: X(at), y1: box.top, y2: box.bottom, class: 'grid' }),
      el('line', { x1: X(at), x2: X(at), y1: box.bottom, y2: box.bottom + 5, class: 'spine' }),
      el('text', { x: Math.min(Math.max(X(at), box.left + 4), W - 24), y: box.bottom + 18, 'text-anchor': 'middle', class: 'axis' }, label));
  }
  svg.append(el('path', { d: `M${box.left} ${box.top - 6}V${box.bottom}H${box.right}`, class: 'spine' }),
    el('text', { x: 0, y: 12, class: 'axis-title' }, `↑ ${yTitle}`),
    el('text', { x: box.right, y: H - 6, 'text-anchor': 'end', class: 'axis-title' }, `${xTitle} →`));
  const inside = (p) => p.x >= box.left - 1 && p.x <= box.right + 1;
  return { svg, X, Y, W, H, box, clip: `url(#${clip})`, inside };
}

let serial = 0;

const ticks = (from, to, step) => {
  const out = [];
  for (let v = Math.ceil(from / step) * step; v <= to + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
};

function marker(x, y, tone) {
  return el('circle', { cx: x, cy: y, r: 5, class: `mark tone-${tone}` });
}

// Numbers beside the points, skipping any that would sit on another. The latest is placed first.
function labels(group, points, text, box) {
  const taken = [];
  const free = (r) => taken.every((o) => r.x > o.x + o.w || r.x + r.w < o.x || r.y > o.y + o.h || r.y + r.h < o.y);
  [...points].reverse().forEach((p, i) => {
    const value = text(p);
    const w = value.length * 8 + (i ? 2 : 14);
    const h = i ? 14 : 20;
    const x = Math.min(Math.max(p.x - w / 2, box.left + 1), box.right - w);
    for (const y of [p.y - h - 8, p.y + 9]) {
      const r = { x, y, w, h };
      if (!free(r) || y + h > box.bottom) continue;
      taken.push(r);
      if (!i) group.append(el('rect', { x, y, width: w, height: h, rx: 10, class: `bubble tone-${p.tone}` }));
      group.append(el('text', { x: x + w / 2, y: y + h - (i ? 2 : 6), 'text-anchor': 'middle', class: i ? 'value-label' : 'value-label latest' }, value));
      break;
    }
  });
}

// Tap or hover: a guide line and a card about the nearest point.
function inspect(host, chart, points, describe) {
  const { svg, W, H, box } = chart;
  const guide = el('line', { y1: box.top, y2: box.bottom, class: 'guide', visibility: 'hidden' });
  svg.insertBefore(guide, svg.querySelector('.dots'));
  const tip = div('tip');
  tip.hidden = true;
  host.append(tip);
  const hide = () => {
    tip.hidden = true;
    guide.setAttribute('visibility', 'hidden');
  };
  const show = (event) => {
    const px = event.clientX - svg.getBoundingClientRect().left;
    const visible = points.filter(chart.inside);
    if (!visible.length || host.dataset.dragged) return hide();
    const p = visible.reduce((a, b) => (Math.abs(b.x - px) < Math.abs(a.x - px) ? b : a));
    guide.setAttribute('x1', p.x);
    guide.setAttribute('x2', p.x);
    guide.setAttribute('visibility', 'visible');
    const [head, ...lines] = describe(p);
    const strong = document.createElement('strong');
    strong.textContent = head;
    tip.replaceChildren(strong, ...lines.flatMap((line) => [document.createElement('br'), line]));
    tip.hidden = false;
    tip.style.left = `${Math.min(Math.max(p.x - tip.offsetWidth / 2, 0), W - tip.offsetWidth)}px`;
    tip.style.top = `${p.y > H / 2 ? p.y - tip.offsetHeight - 30 : p.y + 16}px`;
  };
  svg.addEventListener('click', show);
  svg.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && show(e));
  svg.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && hide());
}

function series(chart, points) {
  if (points.length > 1) chart.svg.append(el('path', { d: path(points), pathLength: 1, class: 'line', 'clip-path': chart.clip }));
  const dots = el('g', { class: 'dots', 'clip-path': chart.clip });
  for (const p of points) dots.append(marker(p.x, p.y, p.tone));
  const names = el('g', { class: 'dots' });
  chart.svg.append(dots, names);
  return names;
}

export function drawChart(host, entries, settings, options = {}) {
  host.replaceChildren();
  if (!entries.length) {
    host.textContent = t('noData');
    return;
  }
  const values = entries.map((e) => e.value);
  const lo = Math.floor(Math.min(settings.low - 30, ...values.map((v) => v - 15)) / 20) * 20;
  const hi = Math.ceil(Math.max(settings.high + 25, ...values.map((v) => v + 25)) / 20) * 20;
  // The X axis is calendar time, from the first day to the last, so gaps between checks show as gaps.
  const day = (s) => toDate(s.slice(0, 10)).getTime();
  const first = day(entries[0].at);
  const last = Math.max(day(entries.at(-1).at), first + DAY) + DAY;
  const days = Math.round((last - first) / DAY);
  const iso = (at) => new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const xTicks = (a, b, width) => {
    const shown = Math.max(1, Math.round((b - a) / DAY));
    const every = Math.max(1, Math.ceil(shown / Math.max(2, Math.floor(width / 58))));
    const out = [];
    for (let i = Math.max(0, Math.ceil((a - first) / DAY)); first + i * DAY <= b; i++)
      if (i % every === 0) out.push({ at: first + i * DAY, label: shortDate(iso(first + i * DAY)) });
    return out;
  };
  const chart = frame(host, { ...options, yTitle: t('chartSugar'), xTitle: t('date'), xTicks,
    yTicks: ticks(Math.max(0, lo), hi, hi - lo > 220 ? 40 : 20), yRange: [Math.max(0, lo), hi], xRange: [first, last] });
  const { svg, X, Y, box } = chart;
  svg.insertBefore(el('rect', { x: box.left, width: box.right - box.left, y: Y(settings.high), height: Y(settings.low) - Y(settings.high), class: 'band' }), svg.firstChild);
  for (const [v, text, dy] of [[settings.high, t('limitMax', { n: settings.high }), -6], [settings.low, t('limitMin', { n: settings.low }), 15]])
    svg.append(el('line', { x1: box.left, x2: box.right, y1: Y(v), y2: Y(v), class: 'limit' }),
      el('text', { x: box.left + 6, y: Y(v) + dy, class: 'limit-name' }, text));
  const points = entries.map((e) => {
    const s = classify(e.value, settings);
    return { e, s, tone: s.tone, x: X(toDate(e.at).getTime()), y: Y(e.value) };
  });
  const dots = series(chart, points);
  labels(dots, points.filter(chart.inside), (p) => String(p.e.value), box);
  host.append(svg);
  inspect(host, chart, points, (p) => [`${p.e.value} mg/dL`, `${longDate(p.e.at)}, ${clock(p.e.at)}`,
    `${p.s.icon} ${p.s.label}${p.e.context ? ` · ${CONTEXTS[p.e.context]}` : ''}`]);
}

// Weight or length against age, over the WHO curves. X = age in months, Y = kg or cm.
export function drawGrowth(host, measures, profile, key, options = {}) {
  host.replaceChildren();
  const field = key === 'bbu' ? 'weight' : 'length';
  const info = G.INDICATORS[key];
  const age = (date) => Math.max(0, G.correctedDays(G.ageDays(profile.dob, date), profile.gestation));
  const ready = profile.dob && (profile.sex === G.BOY || profile.sex === G.GIRL);
  const have = ready ? measures.filter((m) => m[field] && age(m.date) <= G.MAX_DAYS) : [];
  if (!have.length) {
    host.textContent = ready ? t('noData') : t('needProfile');
    return;
  }
  const months = Math.min(24, Math.max(6, Math.ceil(age(have.at(-1).date) / 30.4375) + 2));
  const curve = (z) => Array.from({ length: months * 4 + 1 }, (_, i) => ({ m: i / 4, v: G.valueAt(G.reference(key, (i / 4) * 30.4375, 0, profile.sex), z) }));
  const [minZ, maxZ] = info.normal;
  const curves = [[-3, 'far', '−3 SD'], [minZ, 'edge', t('curveMin')], [0, 'mid', t('curveMid')], [maxZ, 'edge', t('curveMax')]]
    .map(([z, kind, name]) => ({ kind, name, points: curve(z) }));
  const all = [...curves.flatMap((c) => c.points.map((p) => p.v)), ...have.map((m) => m[field])];
  const step = key === 'bbu' ? (months > 12 ? 2 : 1) : (months > 12 ? 10 : 5);
  const lo = Math.floor(Math.min(...all) / step) * step;
  const hi = Math.ceil(Math.max(...all) / step) * step;
  const xTicks = (a, b) => ticks(Math.ceil(a), b, b - a > 12 ? 3 : 1).map((at) => ({ at, label: String(at) }));
  const chart = frame(host, { height: 300, ...options, yTitle: key === 'bbu' ? t('weightKg') : t('lengthCm'), xTitle: t('ageMonths'), right: 46,
    yTicks: ticks(lo, hi, step), yRange: [lo, hi], xRange: [0, months], xTicks });
  const { svg, X, Y, box } = chart;
  const at = (c) => c.points.map((p) => ({ x: X(p.m), y: Y(p.v) }));
  const [, low, , high] = curves;
  svg.append(el('path', { d: `${path([...at(high), ...at(low).reverse()])}Z`, class: 'band', 'clip-path': chart.clip }));
  for (const c of curves) {
    const points = at(c);
    // Name each curve where it leaves the plot.
    const edge = [...points].reverse().find((p) => p.x <= box.right + 0.5) ?? points.at(-1);
    svg.append(el('path', { d: path(points), class: `curve ${c.kind}`, 'clip-path': chart.clip }),
      el('text', { x: box.right + 4, y: edge.y + 4, class: `curve-name ${c.kind}` }, c.name));
  }
  const points = have.map((m) => {
    const result = G.assess(m, profile).find((a) => a.key === key);
    return { m, result, tone: result.tone, x: X(age(m.date) / 30.4375), y: Y(m[field]) };
  });
  const dots = series(chart, points);
  labels(dots, points.filter(chart.inside), (p) => number(p.m[field], 2), box);
  host.append(svg);
  inspect(host, chart, points, (p) => [`${number(p.m[field], 2)} ${info.unit}`, fullDate(p.m.date),
    `${p.result.icon} ${p.result.label} (${number(p.result.z, 2)} SD)`]);
}
