// Parent-facing medical text, kept short. The doctor's plan always wins.
import { icon } from './icons.js';
import { t, emergencyNumber } from './i18n.js';

const step = (name, key) => `<li>${icon(name)}<span>${t(key)}</span></li>`;
const steps = (...items) => `<ul class="steps">${items.join('')}</ul>`;
const danger = () => `<div class="danger"><b>${t('dangerTitle')}</b><span>${t('dangerText')}</span>
  <a class="call" href="tel:${emergencyNumber()}">${icon('phone')}${t('call', { n: emergencyNumber() })}</a></div>`;

const low = (contact) => steps(step('milk', 'adviceFeed'), step('redo', 'adviceRecheck'), step('phone', contact)) + danger();

export const advice = (key) => ({
  veryLow: () => steps(step('milk', 'adviceFeed'), step('phone', 'adviceCallNow'), step('redo', 'adviceRecheckNoDelay')) + danger(),
  low: () => low('adviceCallToday'),
  high: () => steps(step('drop', 'adviceCleanHeel'), step('redo', 'adviceRecheck'), step('phone', 'adviceStillHigh')),
  veryHigh: () => steps(step('drop', 'adviceCleanRecheck'), step('phone', 'adviceCallToday'), step('alert', 'adviceGoIf')),
})[key]?.() ?? '';

const card = (title, ...items) => `<div class="card"><h2>${t(title)}</h2>${steps(...items)}</div>`;
export const guideHtml = () => `<div class="card">${danger()}</div>
${card('lowSugar', step('pulse', 'signShaky'), step('moon', 'signWeak'), step('alert', 'signCry'))}
${card('highSugar', step('drop', 'signWet'), step('moon', 'signSleepy'), step('pulse', 'signBreath'))}
${card('howToCheck', step('child', 'howSide'), step('drop', 'howAlcohol'), step('redo', 'howFirstDrop'))}
<details class="card"><summary>${t('sources')}</summary><p>Pediatric Endocrine Society · Thornton et al. 2015 · WHO capillary sampling · FDA glucose meter guidance · Nationwide Children’s · UC Davis. ${t('sourcesNote')}</p></details>`;
