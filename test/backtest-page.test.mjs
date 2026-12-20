// The back-testing page (backtest/public/index.html) in jsdom with faked fetches: the real HTML and both inline scripts, no network.
// Not covered: styling (look at the page in a browser after a change to the CSS).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const HTML = readFileSync(new URL('../backtest/public/index.html', import.meta.url), 'utf8');
const REBUILT = JSON.parse(readFileSync(new URL('../backtest/public/rebuilt.json', import.meta.url), 'utf8'));

const cellOf = (rows, verdict, extra = {}) => ({ days: 25, rows, verdict, top: [], best: null, yard: { mae: 6 }, yard_beaten: {}, ...extra });
const LIVE = { // made-up live results, a few days short of min_days at gotschna
  min_days: 20, strong_gust: 50, first_day: '2026-12-18', last_day: '2026-12-19', days: 2,
  sites: { gotschna: { days: 2, weather: { wind: { by_lead: { 1: cellOf({ ecmwf_ifs: { mae: 4, bias: 1 } }, 'few', { days: 2 }) } } } } },
};
const DATA = { // made-up /api/data: nothing scored yet, with a storage warning
  updated_at: '2026-12-20T05:00:00Z', ride_version: 6, scored_days: 0, scored_rows: 0, legacy_rows: 0, leads: [], sources: [], combined: {},
  snapshots: { days: 3, first_day: '2026-12-18' }, storage: { pct: 71, warn: true, used_mb: 178, limit_mb: 250 },
};
const reply = (status, body) => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body) });

async function load(hash, routes = {}) {
  const errors = [], calls = [];
  const table = { '/api/sites': [200, LIVE], '/api/data': [200, DATA], '/rebuilt.json': [200, REBUILT], ...routes };
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(e));
  const dom = new JSDOM(HTML, {
    url: 'http://localhost/' + hash, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole,
    beforeParse(window) {
      window.fetch = (url) => { const r = table[url]; return r ? reply(...r) : reply(404, null); };
      window.Element.prototype.scrollIntoView = function () { calls.push(this.id); };
      window.addEventListener('error', (e) => errors.push(e.error || e.message));
    },
  });
  await new Promise((r) => setTimeout(r, 50));
  const { document } = dom.window;
  const q = (sel) => document.querySelector(sel), all = (sel) => [...document.querySelectorAll(sel)];
  const row = (name) => all('#sa-lines .row').find((r) => r.querySelector('.w').textContent === name);
  return { dom, document, errors, calls, q, all, row, window: dom.window };
}

test('weissfluhjoch tomorrow from the season: the winner and its figure', async () => {
  const p = await load('#area=weissfluhjoch&day=1&from=season');
  const c = REBUILT.periods.season.sites.weissfluhjoch.weather.wind.by_lead[1];
  assert.equal(c.verdict, 'winner');
  const wind = p.row('Wind');
  assert.equal(wind.querySelector('b').textContent, 'MeteoSwiss ICON-CH2');
  assert.equal(wind.querySelector('.off span').textContent, c.rows[c.best].mae.toFixed(c.rows[c.best].mae < 3 ? 1 : 0));
  assert.equal(wind.querySelectorAll('.dot.on').length, 1);
  assert.ok(wind.querySelector('.scale').getAttribute('aria-label').includes('MeteoSwiss ICON-CH2'));
  assert.equal(p.q('#sa-h1').textContent, 'Parsenn: Weissfluhjoch');
  assert.equal(p.q('#sa-days [aria-pressed="true"]').textContent, 'Tomorrow');
  assert.ok(p.q('#sa-chart svg polyline'), 'the chart is drawn');
  assert.ok(p.q('#sa-chart svg .lb'), 'with direct labels');
  assert.deepEqual(p.errors, []);
});

test('picking an area updates the hash and the heading; focus stays on the button', async () => {
  const p = await load('#area=weissfluhjoch&day=1&from=season');
  const btn = p.q('#area-nav [data-area="pischa"]');
  btn.focus(); btn.click();
  assert.match(p.window.location.hash, /area=pischa/);
  assert.equal(p.q('#sa-h1').textContent, 'Pischa');
  assert.equal(p.q('#area-nav [aria-current]').textContent, 'Pischa');
  assert.equal(p.document.activeElement, btn);
  p.q('#area-select').value = 'madrisa'; p.q('#area-select').dispatchEvent(new p.window.Event('change'));
  assert.equal(p.q('#sa-h1').textContent, 'Madrisa');
  assert.match(p.window.location.hash, /area=madrisa/);
  assert.deepEqual(p.errors, []);
});

test('a section link scrolls and moves focus but leaves the hash alone; links follow their sections', async () => {
  const hash = '#area=klosters&day=2&from=year';
  const p = await load(hash);
  assert.ok(p.q('aside button[data-target="combined-section"]').hidden, 'no combined results yet: its link is hidden');
  assert.ok(!p.q('aside button[data-target="how-section"]').hidden);
  p.q('aside button[data-target="how-section"]').click();
  assert.equal(p.window.location.hash, hash);
  assert.deepEqual(p.calls, ['how-section']);
  assert.equal(p.document.activeElement.textContent, 'How this works');
  assert.deepEqual(p.errors, []);
});

test('the hash is honoured at load', async () => {
  const p = await load('#area=madrisa&day=2&from=year');
  assert.equal(p.q('#sa-h1').textContent, 'Madrisa');
  assert.equal(p.q('#from-select').value, 'year');
  assert.equal(p.q('#sa-days [aria-pressed="true"]').textContent, '2 days');
  assert.equal(p.q('#area-select').value, 'madrisa');
  assert.deepEqual(p.errors, []);
});

test('live results too few: the rebuilt season is shown with a note, and the live period is still offered', async () => {
  const p = await load('#area=gotschna');
  assert.equal(p.q('#from-select').value, 'season');
  assert.match(p.q('#sa-msg').textContent, /live results have 2 of the 20 days/);
  assert.ok(!p.q('#from-select option[value="live"]').disabled);
  assert.equal(p.q('#storage-warn').hidden, false);
  assert.match(p.q('#storage-warn').textContent, /71% full/);
  assert.equal(p.all('#cards > div').length, 5);
  assert.deepEqual(p.errors, []);
});

test('Pischa wind is sheltered: a range, and no orange tick', async () => {
  const p = await load('#area=pischa&day=1&from=season');
  const wind = p.row('Wind');
  assert.match(wind.textContent, /No recommendation/);
  assert.match(wind.querySelector('.off span').textContent, /^\d+(\.\d)? to \d+(\.\d)?$/);
  assert.ok(wind.querySelectorAll('.dot').length > 0);
  assert.equal(wind.querySelectorAll('.dot.on').length, 0);
  assert.equal(p.q('#sa-chart svg .lb.on'), null, 'no orange label in the chart for wind');
  assert.equal(p.q('#sa-legend .on'), null);
  assert.deepEqual(p.errors, []);
});

test('both live endpoints failing still shows the rebuilt results and says what failed', async () => {
  const p = await load('#area=weissfluhjoch&from=season', { '/api/sites': [500, null], '/api/data': [500, null] });
  assert.ok(p.row('Wind').querySelector('b'));
  assert.match(p.q('#sa-msg').textContent, /live results could not be loaded/);
  assert.match(p.q('#take').textContent, /could not be loaded just now/);
  assert.ok(p.q('#from-select option[value="live"]').disabled);
  assert.deepEqual(p.errors, []);
});

test('no rebuilt.json and nothing live: the no-results messages, no errors', async () => {
  const p = await load('', { '/api/sites': [404, null], '/rebuilt.json': [404, null], '/api/data': [404, null] });
  assert.match(p.q('#sa-msg').textContent, /No results for the ski areas yet/);
  assert.equal(p.q('#sa-body').hidden, true);
  assert.match(p.q('#take').textContent, /No results yet/);
  assert.equal(p.q('#sa-h1').textContent, 'Parsenn: Gotschna');
  assert.ok([...p.document.querySelectorAll('#from-select option')].every((o) => o.disabled));
  assert.deepEqual(p.errors, []);
});
