// The wall displays (wall_a.html, score first, and wall_b.html, weather first): a fixed 800 x 480 picture of the combined rating for an e-paper panel. It is drawn once per load, the
// panel's own service loads it again. The numbers are the dashboard's (same data, same modules, the site's own view without settings).
import { consensus, band } from './combine-core.mjs';
import { rate } from './ride-core.mjs';
import { $, h, clear } from './app/dom.mjs';
import { WD, dt, r0, cm1 } from './app/format.mjs';
import { state, srcs, dates, zurichNow, LAST_START_HOUR } from './app/state.mjs';
import { ICONS } from './wall-icons.mjs';

const WORD = { good: 'Good', mixed: 'Mixed', poor: 'Poor', none: 'No rating' };
const OLD_MS = 36 * 3600e3; // the dashboard's own limit for its "old data" banner
const val = (v, f, unit) => (v == null ? '–' : f(v) + unit);

const el = (cls, kids) => h('div', { class: cls }, kids);
const p = (cls, text) => h('p', { class: cls, text });
/** The symbol of a day type (wall-icons.mjs, fixed drawings); empty when there is no rating. */
function icon(c) { const n = h('div', { class: 'icon', 'aria-hidden': 'true' }); n.innerHTML = (c && ICONS[c.type]) || ''; return n; }
const bandOf = (c) => (c ? band(c.score) : 'none');
const score = (c) => p('score', c ? String(c.score) : '–');
const word = (c) => p('word', WORD[bandOf(c)]);
const fact = (name, text) => h('p', { class: 'fact' }, [h('span', { text: name }), h('span', { text })]);
const type = (c) => p('type', c ? c.type : 'No rating yet');
const range = (c) => c.lo + '–' + c.hi;

// the two designs: each draws the large day and one day of the strip. The page picks one with the class of its <body>.
const DESIGNS = {
  'score-first': {
    hero: (when, c) => [
      el('card ' + bandOf(c), [el('bar'), p('when', when), score(c), word(c), c && p('range', 'Range ' + range(c))]),
      el('facts', [el('title', [icon(c), type(c)]), ...(c ? [
        fact('Fresh snow', val(c.fresh, cm1, ' cm')),
        fact('Wind', val(c.wind, r0, ' km/h') + (c.gust == null ? '' : ' (gusts ' + r0(c.gust) + ')')),
        fact('Sun', val(c.sun, r0, '%')),
      ] : [])]),
    ],
    day: (when, c) => el('card ' + bandOf(c), [el('bar'), p('when', when), el('pair', [icon(c), score(c)]), word(c)]),
  },
  'weather-first': {
    hero: (when, c) => [
      icon(c),
      el('card ' + bandOf(c), [p('when', when), score(c), el('bar'), word(c)]),
      el('facts', [type(c), ...(c ? [
        fact('Snow', val(c.fresh, cm1, ' cm') + (c.fresh == null ? '' : ' fresh')),
        fact('Wind', val(c.wind, r0, ' km/h')), fact('Gusts', val(c.gust, r0, ' km/h')), fact('Sun', val(c.sun, r0, '%')), fact('Range', range(c)),
      ] : [])]),
    ],
    day: (when, c) => el('card ' + bandOf(c), [p('when', when), icon(c), score(c), el('bar'), word(c)]),
  },
};

function message(text) { const m = $('main'); clear(m); m.appendChild(h('p', { class: 'msg', text })); }

export function render(latest) {
  state.latest = latest;
  const now = zurichNow(), made = new Date(latest.generated_at);
  $('stamp').textContent = (Date.now() - made.getTime() > OLD_MS ? 'OLD DATA: ' : 'Forecast from ') + made.toLocaleString('en-GB',
    { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // never a past day, even when the saved data is old; today only while the dashboard still offers it
  const days = dates(99).filter((d) => d > now.date || (d === now.date && now.hour < LAST_START_HOUR)).slice(0, 7);
  if (!days.length) { message('No forecast for the coming days'); return; }
  const rated = (d) => consensus(srcs(), d, (i) => rate(i).type);
  const first = days[0], short = (d) => WD.format(dt(d)) + ' ' + dt(d).getUTCDate();
  const tomorrow = new Date(dt(now.date).getTime() + 864e5).toISOString().slice(0, 10);
  const label = first === now.date ? 'TODAY · ' : first === tomorrow ? 'TOMORROW · ' : '';
  const design = DESIGNS[document.body.className];
  const m = $('main'); clear(m);
  m.appendChild(h('section', { class: 'hero' }, design.hero(label + short(first), rated(first))));
  m.appendChild(h('section', { class: 'strip' }, days.slice(1).map((d) => design.day(short(d), rated(d)))));
}

export async function load() {
  try {
    const r = await fetch('/api/data');
    const latest = r.ok ? await r.json() : null;
    if (!latest?.sources) throw new Error('no data: ' + r.status);
    render(latest);
  } catch (e) {
    console.error(e);
    $('stamp').textContent = '';
    message('No data: the forecasts could not be loaded');
  }
}
await load();
