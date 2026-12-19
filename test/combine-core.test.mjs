import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as cc from '../public/combine-core.mjs';
import * as rc from '../public/ride-core.mjs';
import { forecastKey, FORECAST_NAMES } from '../lib/forecast.mjs';
import { POINTS } from '../lib/meteoswiss.mjs';
import { MODELS, ELEVATIONS } from '../lib/openmeteo.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const D = '2026-12-19';
const types = (inp) => rc.rate(inp).type;

// one source with one day; `ride` fields override the defaults
function src(id, score, ride = {}) {
  return { id, days: [{ date: D, ride: { score, type: 'Grey day', fresh_cm: 0, older_cm: 0, during_cm: 0, sun_pct: 20, wind_kmh: 10, gust_kmh: 20, tmax_c: 0, ...ride } }] };
}
const eleven = (scoreOf) => ['ms_village', 'ms_wfj', 'ms_weissfluh', 'ms_madrisahorn', 'om_ecmwf_1743', 'om_icon_1743', 'om_ecmwf_2286', 'om_icon_2286', 'om_ecmwf_2844', 'om_icon_2844', 'mn_2286'].map((id) => src(id, scoreOf(id)));

test('the page and the server map every source to the same forecast', () => {
  const ids = [
    ...POINTS.map((p) => p.id),
    ...ELEVATIONS.map((a) => `mn_${a}`),
    ...Object.keys(MODELS).flatMap((m) => ELEVATIONS.map((e) => `om_${m.split('_')[0]}_${e}`)),
    'something_new', 'om_other_1', '', 'xms_1',
  ];
  for (const id of ids) assert.equal(cc.fcKey({ id }), forecastKey(id), id);
  assert.equal(cc.fcKey({}), forecastKey(undefined));
  assert.deepEqual(cc.FC_NAME, FORECAST_NAMES);
  assert.equal(cc.fcKey({ id: 'something_new' }), 'something_new');
});

test('one vote per forecast: six Open-Meteo rows do not outvote the rest', () => {
  const c = cc.consensus(eleven((id) => (id.startsWith('om_') ? 100 : 0)), D, types);
  // four forecasts: ms 0, metno 0, ecmwf 100, icon 100 -> 50 (a row-wise mean would give 6/11 = 55)
  assert.equal(c.n, 4);
  assert.equal(c.sources, 11);
  assert.equal(c.score, 50);
  assert.deepEqual(c.fcs.map((f) => f.key).sort(), ['ecmwf', 'icon', 'meteoswiss', 'metno']);
  assert.equal(c.fcs.find((f) => f.key === 'meteoswiss').n, 4);
});

test('range, count of good forecasts and rounding', () => {
  const c = cc.consensus([src('ms_a', 80), src('ms_b', 60), src('mn_1', 59.6), src('om_ecmwf_1', 20), src('om_icon_1', 61)], D, types);
  assert.equal(c.n, 4);
  assert.equal(c.lo, 20);
  assert.equal(c.hi, 70);
  assert.equal(c.good, 2); // 70 and 61 reach 60; 59.6 and 20 do not
});

test('the day is typed from the average inputs, with a fallback to the most common type', () => {
  const inp = { fresh: 20, older: 0, during: 0, sun: 0.9, hi: -5, wind: 5, gust: 10 };
  const withIn = (id, type) => src(id, 80, { type, in: inp });
  const c = cc.consensus([withIn('ms_a', 'Grey day'), withIn('mn_1', 'Grey day'), withIn('om_ecmwf_1', 'Bluebird powder')], D, types);
  assert.equal(c.type, types(inp));
  assert.equal(c.typeN, c.fcs.filter((f) => f.type === c.type).length);
  // a type function is given the average inputs and decides; null means "cannot"
  let seen;
  cc.consensus([withIn('ms_a', 'Grey day')], D, (i) => { seen = i; return null; });
  assert.equal(seen.fresh, 20);
  assert.ok('feels' in seen);
  // no inputs on the saved data: the most common type among the forecasts, the type function is not asked
  const old = (id, type) => src(id, 50, { type });
  let asked = false;
  const f = cc.consensus([old('ms_a', 'Windy day'), old('mn_1', 'Windy day'), old('om_ecmwf_1', 'Bluebird')], D, () => { asked = true; return 'X'; });
  assert.equal(asked, false);
  assert.equal(f.type, 'Windy day');
  assert.equal(f.typeN, 2);
  // the type function gives nothing: also the fallback
  const g = cc.consensus([withIn('ms_a', 'Snowy day'), withIn('mn_1', 'Snowy day')], D, () => null);
  assert.equal(g.type, 'Snowy day');
});

test('better morning or afternoon needs a clear gap and two thirds of the forecasts', () => {
  const parts = (am, pm) => ({ parts: { am: { score: am }, pm: { score: pm } } });
  const clear = cc.consensus([src('ms_a', 50, parts(80, 40)), src('mn_1', 50, parts(70, 50)), src('om_ecmwf_1', 50, parts(75, 45))], D, types);
  assert.equal(clear.better, 'am');
  assert.equal(clear.am, 75);
  assert.equal(clear.pm, 45);
  const later = cc.consensus([src('ms_a', 50, parts(40, 80)), src('mn_1', 50, parts(50, 70))], D, types);
  assert.equal(later.better, 'pm');
  // gap under 8 points
  assert.equal(cc.consensus([src('ms_a', 50, parts(50, 55)), src('mn_1', 50, parts(50, 55))], D, types).better, null);
  // forecasts disagree
  assert.equal(cc.consensus([src('ms_a', 50, parts(100, 40)), src('mn_1', 50, parts(40, 60)), src('om_ecmwf_1', 50, parts(45, 55))], D, types).better, null);
  // only one forecast has both parts
  assert.equal(cc.consensus([src('ms_a', 50, parts(90, 40)), src('mn_1', 50)], D, types).better, null);
  // no parts at all
  const none = cc.consensus([src('ms_a', 50)], D, types);
  assert.equal(none.better, null);
  assert.equal(none.am, null);
  assert.equal(cc.betterPart([{ am: 80, pm: 40 }], 80, 40), null);
});

test('partial days, wind and cap flags count per forecast', () => {
  const c = cc.consensus([src('ms_a', 50, { partial: true }), src('mn_1', 50, { windy: true, capped: true }), src('om_ecmwf_1', 50)], D, types);
  assert.equal(c.partial, 1);
  assert.equal(c.windy, 1);
  assert.equal(c.capped, 1);
  // a forecast is windy when at least half of its sources are
  const w = cc.consensus([src('ms_a', 50, { windy: true }), src('ms_b', 50)], D, types);
  assert.equal(w.windy, 1);
});

test('only one forecast, and missing or null fields', () => {
  const one = cc.consensus([src('mn_1', 63.4), src('mn_2', 64.6)], D, types);
  assert.equal(one.n, 1);
  assert.equal(one.sources, 2);
  assert.equal(one.score, 64);
  assert.equal(one.lo, 64);
  assert.equal(one.hi, 64);
  const gaps = cc.consensus([src('ms_a', 50, { fresh_cm: null, sun_pct: null, tmax_c: null, feels_c: null })], D, types);
  assert.equal(gaps.fresh, null);
  assert.equal(gaps.feels, null);
  assert.equal(gaps.score, 50);
  // the day's own number is used when the riding-hours number is missing
  const s = src('ms_a', 50, { sun_pct: null });
  s.days[0].sun_pct = 33;
  assert.equal(cc.consensus([s], D, types).sun, 33);
});

test('null when nothing covers the day', () => {
  assert.equal(cc.consensus([], D, types), null);
  assert.equal(cc.consensus([src('ms_a', 50)], '2030-01-01', types), null);
  const noRide = { id: 'ms_a', days: [{ date: D, tmax_c: 1 }] };
  assert.equal(cc.consensus([noRide], D, types), null);
  const noDays = { id: 'ms_b', days: [] };
  assert.equal(cc.consensus([noDays, src('mn_1', 40)], D, types).n, 1);
});

test("a visitor's own settings reach the type through the function given", () => {
  const inp = { fresh: 0, older: 0, during: 0, sun: 0.9, hi: 0, wind: 5, gust: 10 };
  const mk = () => [src('ms_a', 70, { type: 'Mixed light', in: inp }), src('mn_1', 70, { type: 'Mixed light', in: inp })];
  assert.equal(cc.consensus(mk(), D, (i) => rc.rate(i).type).type, rc.rate(inp).type);
  assert.equal(cc.consensus(mk(), D, () => 'Custom type').type, 'Custom type');
});

test('the shared file is pure: no imports and nothing that needs Node or the page', () => {
  const src = read('../public/combine-core.mjs');
  assert.ok(!/^\s*import\s/m.test(src), 'no import lines');
  for (const bad of ['require(', 'process.', 'document.', 'window.', 'node:', 'fetch(', 'Date.now', 'Math.random']) assert.ok(!src.includes(bad), bad);
  assert.ok(!/^(let|var)\s/m.test(src), 'no global state');
});

test('the page loads the shared module and has no copy of it', () => {
  assert.ok(read('../public/app/main.mjs').includes("import('../combine-core.mjs')"), 'the page loads the module');
  const page = ['../public/index.html', ...readdirSync(new URL('../public/app/', import.meta.url)).map((f) => '../public/app/' + f)].map(read).join('\n');
  for (const gone of ['function commonType', 'function betterPart', 'function partMean', 'var RIDE_IN', 'var FC_NAME']) assert.ok(!page.includes(gone), gone);
});

test('the local server serves .mjs as JavaScript', () => {
  assert.match(read('../scripts/serve-local.mjs'), /'\.mjs': 'text\/javascript'/);
});

test('the page and the server draw the verdict limits in the same places', () => {
  assert.equal(cc.GOOD, rc.GOOD);
  assert.equal(cc.MIXED, rc.MIXED);
  assert.equal(cc.GOOD, 60);
  assert.equal(cc.MIXED, 40);
  for (let n = 0; n <= 100; n++) assert.equal(cc.band(n), rc.band(n), 'score ' + n);
});
