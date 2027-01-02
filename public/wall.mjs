// The wall display (wall.html): one fixed 800 x 480 picture of the combined rating for an e-paper panel. It is drawn once per load, the
// panel's own service loads it again. The numbers are the dashboard's (same data, same modules, the site's own view without settings).
import { consensus, band } from './combine-core.mjs';
import { rate } from './ride-core.mjs';
import { $, h, clear } from './app/dom.mjs';
import { WD, dt, dayName, r0, cm1 } from './app/format.mjs';
import { state, srcs, dates, zurichNow, LAST_START_HOUR } from './app/state.mjs';

const WORD = { good: 'Good', mixed: 'Mixed', poor: 'Poor', none: 'No rating' };
const OLD_MS = 36 * 3600e3; // the dashboard's own limit for its "old data" banner
const val = (v, f, unit) => (v == null ? '–' : f(v) + unit);

function card(when, c, range) {
  const b = c ? band(c.score) : 'none';
  return h('div', { class: 'card ' + b }, [h('div', { class: 'bar' }), h('p', { class: 'when', text: when }),
    h('p', { class: 'score', text: c ? String(c.score) : '–' }), h('p', { class: 'word', text: WORD[b] }),
    range && c ? h('p', { class: 'range', text: 'Range ' + c.lo + '–' + c.hi }) : null]);
}
const fact = (name, text) => h('p', { class: 'fact' }, [h('span', { text: name }), h('span', { text })]);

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
  const first = days[0], c = rated(first);
  const tomorrow = new Date(dt(now.date).getTime() + 864e5).toISOString().slice(0, 10);
  const label = first === now.date ? 'TODAY · ' : first === tomorrow ? 'TOMORROW · ' : '';
  const m = $('main'); clear(m);
  m.appendChild(h('section', { class: 'hero' }, [card(label + dayName(first), c, true), h('div', { class: 'facts' }, c ? [
    h('p', { class: 'type', text: c.type }),
    fact('Fresh snow', val(c.fresh, cm1, ' cm')),
    fact('Wind', val(c.wind, r0, ' km/h') + (c.gust == null ? '' : ' (gusts ' + r0(c.gust) + ')')),
    fact('Sun', val(c.sun, r0, '%')),
  ] : [h('p', { class: 'type', text: 'No rating for this day yet' })])]));
  m.appendChild(h('section', { class: 'strip' }, days.slice(1).map((d) => card(WD.format(dt(d)) + ' ' + dt(d).getUTCDate(), rated(d)))));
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
