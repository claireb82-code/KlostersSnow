// Stage 2 scoring (backtest/lib/score-sites.mjs): hand-worked numbers on hand-built measurements and forecasts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../lib/time.mjs';
import { rate } from '../lib/ride.mjs';
import {
  forecastsOf, scoreDay, summarizeSites, MAX_LEAD, STRONG_GUST, MIN_DAYS, SCORE_V, BLOCKS, HOURLY_VARS, DAILY_VARS,
} from '../backtest/lib/score-sites.mjs';

const T = '2026-01-15';
const SITE = 'weissfluhjoch'; // MeteoSwiss point on the same place: all forecasts are exact
const labels = (date) => Array.from({ length: 24 }, (_, h) => `${date}T${String(h).padStart(2, '0')}`);
const series = (dates, f) => new Map(dates.flatMap((d) => labels(d).map((l, h) => [l, f(d, h)])));
const siteObs = (o = {}) => ({ wind: new Map(), gust: new Map(), temp: new Map(), precip: new Map(), sun: new Map(), sunSpread: new Map(), snow: new Map(), snowBasis: null, rideSnow: new Map(), leftOut: { wind: 0, temp: 0, hours: 0 }, ...o });
const hourly = (dates, fields) => {
  const time = dates.flatMap(labels);
  const out = { time };
  for (const [k, f] of Object.entries(fields)) out[k] = time.map((l) => f(l.slice(0, 10), +l.slice(11)));
  return out;
};
const rec = (D, h, { fetched_at = `${D}T02:00:00Z`, model = 'ecmwf_ifs', site = SITE, backfilled } = {}) => ({
  field: `openmeteo:${model}`, fetched_at, local_date: D, ...(backfilled ? { backfilled } : {}),
  sources: [{ id: `om_${model}_${site}`, site, model, hourly: h }],
});
const byDay = (...pairs) => new Map(pairs.map(([D, records]) => [D, forecastsOf(records)]));
const DATES = Array.from({ length: 6 }, (_, i) => addDays('2026-01-10', i));

test('constants', () => {
  assert.equal(MAX_LEAD, 14); assert.equal(STRONG_GUST, 50); assert.equal(MIN_DAYS, 20); assert.equal(SCORE_V, 2);
  assert.deepEqual(BLOCKS.map((b) => b.length), [3, 3, 2, 16]);
  assert.deepEqual(HOURLY_VARS, ['wind', 'gust', 'temp']);
  assert.deepEqual(DAILY_VARS, ['snow', 'precip', 'sun', 'gustmax', 'ride']);
});

test('a forecast 5 km/h too high everywhere: sums per block are 5 x hours', () => {
  const obs = { [SITE]: siteObs({ wind: series([T], () => 20) }) };
  const fb = byDay([addDays(T, -1), [rec(addDays(T, -1), hourly([T], { wind: () => 25 }))]]);
  const s = scoreDay({ target: T, forecastsByDay: fb, obs });
  assert.deepEqual(s.sites[SITE].n.wind, [3, 3, 2, 16]);
  assert.deepEqual(s.sites[SITE].fc.ecmwf_ifs[1].w, [[15, 15], [15, 15], [10, 10], [80, 80]]);
  assert.equal(s.sites[SITE].fc.ecmwf_ifs[1].g, null);
  assert.equal(s.v, SCORE_V); assert.equal(s.date, T);
  // through the summary: mae 5 and bias 5 (20 days needed only for a verdict)
  const sum = summarizeSites({ days: [s], kind: 'live', nowIso: 'x' });
  const row = sum.sites[SITE].weather.wind.by_lead[1].rows.ecmwf_ifs;
  assert.equal(row.mae, 5); assert.equal(row.bias, 5); assert.equal(row.n, 8);
});

test('lead 0: only forecasts saved before 06:00 or backfilled, never the rest block; a 13:35 record counts from lead 1', () => {
  const obs = { [SITE]: siteObs({ wind: series([T, addDays(T, 1)], () => 20) }) };
  const h = hourly([T, addDays(T, 1)], { wind: () => 22 });
  const late = rec(T, h, { fetched_at: '2026-01-15T12:35:00Z' }); // 13:35 Zurich
  const none = scoreDay({ target: T, forecastsByDay: byDay([T, [late]]), obs });
  assert.equal(none.sites[SITE].fc.ecmwf_ifs, undefined);
  const next = scoreDay({ target: addDays(T, 1), forecastsByDay: byDay([T, [late]]), obs });
  assert.deepEqual(next.sites[SITE].fc.ecmwf_ifs[1].w[3], [32, 32]); // rest counts at lead 1
  const edge = rec(T, h, { fetched_at: '2026-01-15T05:30:00Z' }); // 06:30 Zurich: too late
  assert.equal(scoreDay({ target: T, forecastsByDay: byDay([T, [edge]]), obs }).sites[SITE].fc.ecmwf_ifs, undefined);
  const early = rec(T, h, { fetched_at: '2026-01-15T04:30:00Z' }); // 05:30 Zurich
  const s = scoreDay({ target: T, forecastsByDay: byDay([T, [early]]), obs });
  assert.deepEqual(s.sites[SITE].fc.ecmwf_ifs[0].w, [[6, 6], [6, 6], [4, 4], null]);
  const back = rec(T, h, { fetched_at: '2026-01-15T12:35:00Z', backfilled: true });
  assert.deepEqual(scoreDay({ target: T, forecastsByDay: byDay([T, [back]]), obs }).sites[SITE].fc.ecmwf_ifs[0].w, [[6, 6], [6, 6], [4, 4], null]);
});

test('a forecast shifted by one hour scores worse', () => {
  const obs = { [SITE]: siteObs({ wind: series([T], (d, h) => 2 * h) }) };
  const day = (shift) => scoreDay({ target: T, forecastsByDay: byDay([addDays(T, -1), [rec(addDays(T, -1), hourly([T], { wind: (d, h) => 2 * (h + shift) }))]]), obs }).sites[SITE].fc.ecmwf_ifs[1].w;
  assert.deepEqual(day(0).slice(0, 3), [[0, 0], [0, 0], [0, 0]]);
  assert.deepEqual(day(1).slice(0, 3), [[6, 6], [6, 6], [4, 4]]); // 2 km/h too high at every hour
});

test('a missing station gives no score, not 0', () => {
  const fb = byDay([addDays(T, -1), [rec(addDays(T, -1), hourly([T], { wind: () => 25 }))]]);
  assert.deepEqual(scoreDay({ target: T, forecastsByDay: fb, obs: {} }).sites, {});
  assert.deepEqual(scoreDay({ target: T, forecastsByDay: fb, obs: { [SITE]: siteObs() } }).sites, {});
  assert.deepEqual(scoreDay({ target: T, forecastsByDay: fb, obs: undefined }).sites, {});
});

test('a block counts only with enough measured hours', () => {
  const m = series([T], (d, h) => (h === 8 || (h >= 11 && h <= 12) || h < 10 ? 20 : null)); // am: 8,9 (2); mid 11,12 (2); pm: none; rest 0..7 (8)
  const wind = new Map([...m].filter(([, v]) => v != null));
  const s = scoreDay({ target: T, forecastsByDay: new Map(), obs: { [SITE]: siteObs({ wind }) } });
  assert.deepEqual(s.sites[SITE].n.wind, [2, 2, 0, 0]);
});

test('a forecast lacking one measured hour of a block loses that block only', () => {
  const obs = { [SITE]: siteObs({ wind: series([T], () => 20) }) };
  const h = hourly([T], { wind: () => 21 });
  const i = h.time.indexOf(`${T}T09`);
  h.wind[i] = null;
  const w = scoreDay({ target: T, forecastsByDay: byDay([addDays(T, -1), [rec(addDays(T, -1), h)]]), obs }).sites[SITE].fc.ecmwf_ifs[1].w;
  assert.equal(w[0], null);
  assert.deepEqual(w[1], [3, 3]); assert.deepEqual(w[2], [2, 2]); assert.deepEqual(w[3], [16, 16]);
});

test('gust, temperature and the strong-gust maximum', () => {
  const dates = [T];
  const obs = { [SITE]: siteObs({ wind: series(dates, () => 10), gust: series(dates, (d, h) => (h === 12 ? 60 : 30)), temp: series(dates, () => -5) }) };
  const fb = byDay([addDays(T, -1), [rec(addDays(T, -1), hourly(dates, { wind: () => 10, gust: (d, h) => (h === 13 ? 55 : 30), temp: () => -3 }))]]);
  const e = scoreDay({ target: T, forecastsByDay: fb, obs }).sites[SITE];
  assert.equal(e.o.gustmax, 60);
  assert.deepEqual(e.fc.ecmwf_ifs[1].t, [[6, 6], [6, 6], [4, 4], [32, 32]]);
  // gust: mid block hour 12 is 30 against 60 (-30), hour 13 is 55 against 30 (+25): sum -5, abs 55
  assert.deepEqual(e.fc.ecmwf_ifs[1].g[1], [-5, 55]);
  assert.equal(e.fc.ecmwf_ifs[1].d[3], 55);
});

test('the yardstick uses D-1 for hours and D-2 for snow days', () => {
  const dates = Array.from({ length: 5 }, (_, i) => addDays('2026-01-11', i)); // 11..15
  const dom = (d) => +d.slice(8);
  const obs = {
    [SITE]: siteObs({
      wind: series(dates, (d) => dom(d)),
      snow: new Map([['2026-01-12', 3], ['2026-01-13', 6], ['2026-01-14', 7], [T, 10]]),
      precip: new Map([['2026-01-12', 1], ['2026-01-13', 2], ['2026-01-14', 3], [T, 4]]),
      sun: new Map([['2026-01-13', 40], ['2026-01-14', 50], [T, 90]]),
    }),
  };
  const s = scoreDay({ target: T, forecastsByDay: new Map(), obs }).sites[SITE];
  // lead 1: D = 14, D-1 = 13: wind 13 against 15 = -2 per hour
  assert.deepEqual(s.fc.yard[1].w, [[-6, 6], [-6, 6], [-4, 4], [-32, 32]]);
  assert.deepEqual(s.fc.yard[1].d.slice(0, 3), [3, 1, 40]); // snow and rain of D-2 = 12, sun of D-1 = 13
  // lead 0: D = 15, D-1 = 14: -1 per hour, but the rest block is not allowed at lead 0; snow day of D-2 = 13
  assert.deepEqual(s.fc.yard[0].w, [[-3, 3], [-3, 3], [-2, 2], null]);
  assert.deepEqual(s.fc.yard[0].d.slice(0, 3), [6, 2, 50]);
  // lead 4: D-1 = 10, no wind measured there: the blocks are null
  assert.equal(s.fc.yard[4]?.w ?? null, null);
});

test('snow day window: T 07:00 to T+1 07:00', () => {
  const next = addDays(T, 1);
  const obs = { [SITE]: siteObs({ snow: new Map([[T, 20]]), precip: new Map([[T, 20]]) }) };
  const mk = (extra) => hourly([T, next], { snow: (d, h) => ((d === T && h >= 7) || (d === next && h < 7) ? 1 : 100), precip: (d, h) => ((d === T && h >= 7) || (d === next && h < 7) ? 2 : 100), ...extra });
  const d = (h) => scoreDay({ target: T, forecastsByDay: byDay([addDays(T, -1), [rec(addDays(T, -1), h)]]), obs }).sites[SITE].fc.ecmwf_ifs[1].d;
  assert.deepEqual([d(mk())[0], d(mk())[1]], [24, 48]);
  const gap = mk();
  gap.snow[gap.time.indexOf(`${next}T03`)] = null;
  assert.equal(d(gap)[0], null);
  assert.equal(d(gap)[1], 48);
});

test('daily forecast values are kept only where something was measured', () => {
  const obs = { [SITE]: siteObs({ snow: new Map([[T, 5]]) }) };
  const next = addDays(T, 1);
  const h = hourly([T, next], { snow: () => 0.5, precip: () => 0.5, sun: () => 1 });
  const d = scoreDay({ target: T, forecastsByDay: byDay([addDays(T, -1), [rec(addDays(T, -1), h)]]), obs }).sites[SITE].fc.ecmwf_ifs[1].d;
  assert.deepEqual(d, [12, null, null, null, null]);
});

test('ride inputs at leads 0, 1 and 2', () => {
  const dates = [-2, -1, 0].map((n) => addDays(T, n));
  const obs = {
    [SITE]: siteObs({
      wind: series([T], () => 10), gust: series([T], () => 20), temp: series([T], () => 0), sun: new Map([[T, 50]]),
      rideSnow: new Map([[T, { fresh: 0, older: 0, during: 0 }]]),
    }),
  };
  const f = hourly([...dates, addDays(T, 1)], { wind: () => 10, gust: () => 20, temp: () => 0, sun: () => 0.5, snow: () => 0.5 });
  const fb = byDay(...[0, 1, 2].map((n) => [addDays(T, -n), [rec(addDays(T, -n), f, { backfilled: true })]]));
  const s = scoreDay({ target: T, forecastsByDay: fb, obs }).sites[SITE];
  const base = { sun: 0.5, hi: 0, wind: 10, gust: 20 };
  const expect = (fresh, older, during) => rate({ ...base, fresh, older, during: during * 9 / 8 }).score;
  assert.equal(s.o.ride, expect(0, 0, 0));
  assert.equal(s.fc.ecmwf_ifs[0].d[4], expect(0, 0, 4)); // measured fresh and older, forecast during (8 h x 0.5)
  assert.equal(s.fc.ecmwf_ifs[1].d[4], expect(12, 0, 4)); // forecast fresh (24 x 0.5), measured older
  assert.equal(s.fc.ecmwf_ifs[2].d[4], expect(12, 12, 4)); // both forecast
  assert.equal(s.fc.ecmwf_ifs[1].d[2], 50); // forecast sun 0.5 over 8 hours
});

test('strong gust at the maximum counts: gustmax is the largest measured gust of 08:00 to 16:00', () => {
  const obs = { [SITE]: siteObs({ gust: series([T], (d, h) => (h === 15 ? 70 : h === 20 ? 99 : 10)) }) };
  assert.equal(scoreDay({ target: T, forecastsByDay: new Map(), obs }).sites[SITE].o.gustmax, 70);
});

test('forecastsOf: matching, exact flags and the saving time', () => {
  const h = { time: [`${T}T08`], wind: [1] };
  const records = [
    { field: 'meteoswiss', fetched_at: '2026-01-15T02:00:00Z', local_date: T, sources: [{ id: 'ms_wfj', site: null, hourly: h }, { id: 'ms_weissfluh', site: null, hourly: h }, { id: 'ms_unknown', site: null, hourly: h }] },
    { field: 'metno:gotschna', fetched_at: '2026-01-15T12:35:00Z', local_date: T, sources: [{ id: 'mn_2280', site: 'gotschna', model: null, hourly: h }] },
  ];
  const f = forecastsOf(records);
  assert.deepEqual(f[SITE].meteoswiss, { exact: true, zero: true, hourly: h });
  assert.equal(f.gotschna.meteoswiss.exact, false);
  assert.equal(f.gotschna.metno.exact, true);
  assert.equal(f.gotschna.metno.zero, false);
  assert.equal(f.jakobshorn, undefined);
  assert.deepEqual(forecastsOf([]), {});
});

// ---- Summary on hand-built DayScores ---------------------------------------------------------------------------------------------
const NB = [3, 3, 2, 16];
const blocks = (e) => NB.map((n) => [n * e, n * Math.abs(e)]);
const dateOf = (i) => addDays('2026-01-01', i);
/** A DayScore of one site. errs: { fid: error per hour } at lead 1. */
const wDay = (i, errs, site = SITE, extra = {}) => ({
  v: 1, date: dateOf(i),
  sites: { [site]: { n: { wind: NB, gust: [0, 0, 0, 0], temp: [0, 0, 0, 0] }, o: { snow: null, precip: null, sun: null, gustmax: null, ride: null }, fc: Object.fromEntries(Object.entries(errs).filter(([, e]) => e != null).map(([f, e]) => [f, { 1: { w: blocks(e), g: null, t: null, d: null } }])), ...extra } },
});
const cell = (sum, w = 'wind', lead = 1, site = SITE) => sum.sites[site]?.weather[w]?.by_lead[lead];
const run = (days, o = {}) => summarizeSites({ days, kind: 'live', nowIso: '2026-12-18T00:00:00Z', ...o });

test('19 shared days give few; 20 can give a winner', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => wDay(i, { ecmwf_ifs: 1, metno: 4 }));
  const c19 = cell(run(mk(19)));
  assert.equal(c19.verdict, 'few'); assert.equal(c19.best, null); assert.deepEqual(c19.top, []); assert.equal(c19.days, 19);
  const c20 = cell(run(mk(20)));
  assert.equal(c20.verdict, 'winner'); assert.equal(c20.best, 'ecmwf_ifs'); assert.deepEqual(c20.top, ['ecmwf_ifs']);
  assert.equal(c20.days, 20); assert.equal(c20.hours, 160);
  assert.deepEqual(c20.rows.ecmwf_ifs, { mae: 1, bias: 1, n: 160, blocks: { am: 1, mid: 1, pm: 1, rest: { mae: 1, bias: 1, n: 320 } } });
  assert.equal(c20.rows.metno.mae, 4);
});

test('two equal forecasts give close, with both on top', () => {
  const c = cell(run(Array.from({ length: 25 }, (_, i) => wDay(i, { ecmwf_ifs: 2, metno: 2 }))));
  assert.equal(c.verdict, 'close'); assert.equal(c.best, null); assert.deepEqual([...c.top].sort(), ['ecmwf_ifs', 'metno']);
});

test('a lead that is not clear in the resamples stays close', () => {
  // A is better on 13 of 25 days only by a hair, worse on the rest
  const days = Array.from({ length: 25 }, (_, i) => wDay(i, { ecmwf_ifs: i % 2 ? 3 : 1, metno: i % 2 ? 1 : 3 }));
  assert.equal(cell(run(days)).verdict, 'close');
});

test('one ranked forecast only: verdict only; nearby forecasts are never ranked and never reduce the shared days', () => {
  const days = Array.from({ length: 22 }, (_, i) => wDay(i, { ecmwf_ifs: 1, ...(i < 10 ? { meteoswiss: 0 } : {}) }, 'gotschna'));
  const c = cell(run(days), 'wind', 1, 'gotschna');
  assert.equal(c.verdict, 'only'); assert.deepEqual(c.top, ['ecmwf_ifs']); assert.equal(c.best, null);
  assert.equal(c.days, 22);
  assert.deepEqual(Object.keys(c.rows), ['ecmwf_ifs']);
  assert.deepEqual(c.nearby.meteoswiss, { mae: 0, bias: 0, n: 80 }); // on its 10 shared days only
});

test('a forecast with under 60% of the days is not ranked and does not shorten the shared days', () => {
  // 20 days for A and B, C only on 11 of them (55%): 60% of 20 = 12 needed
  const days = Array.from({ length: 20 }, (_, i) => wDay(i, { ecmwf_ifs: 1, metno: 2, icon_seamless: i < 11 ? 0 : null }));
  const c = cell(run(days));
  assert.deepEqual(Object.keys(c.rows).sort(), ['ecmwf_ifs', 'metno']);
  assert.equal(c.days, 20);
  // with 12 days it is ranked and the shared days drop to 12
  const days12 = Array.from({ length: 20 }, (_, i) => wDay(i, { ecmwf_ifs: 1, metno: 2, icon_seamless: i < 12 ? 0 : null }));
  const c12 = cell(run(days12));
  assert.equal(c12.days, 12); assert.equal(c12.verdict, 'few');
});

test('the yardstick: beaten or not, and it never changes the shared days', () => {
  const days = Array.from({ length: 21 }, (_, i) => wDay(i, { ecmwf_ifs: 1, metno: 3, yard: i < 5 ? 2 : null }));
  const c = cell(run(days));
  assert.equal(c.days, 21);
  assert.deepEqual(c.yard, { mae: 2, n: 40 });
  assert.deepEqual(c.yard_beaten, { ecmwf_ifs: true, metno: false });
  assert.equal(c.rows.yard, undefined);
});

test('days in any order give the same summary, and the input is not changed', () => {
  const days = Array.from({ length: 30 }, (_, i) => wDay(i, { ecmwf_ifs: (i * 7) % 5, metno: (i * 3) % 4, icon_seamless: (i * 5) % 3 }));
  const before = JSON.stringify(days);
  const a = JSON.stringify(run(days));
  assert.equal(JSON.stringify(days), before);
  const shuffled = [...days].reverse().sort((x, y) => ((+x.date.slice(8) * 7) % 11) - ((+y.date.slice(8) * 7) % 11));
  assert.equal(JSON.stringify(run(shuffled)), a);
  assert.equal(JSON.stringify(run(days, { seed: 1 })), a);
  const sum = run(days);
  assert.equal(sum.first_day, '2026-01-01'); assert.equal(sum.last_day, '2026-01-30'); assert.equal(sum.days, 30);
  assert.equal(sum.sites[SITE].days, 30); assert.equal(sum.schema, 1); assert.equal(sum.kind, 'live'); assert.equal(sum.strong_gust, 50); assert.equal(sum.min_days, 20);
});

/** A DayScore with daily values: forecasts { fid: value }, measured o. */
const dDay = (i, idx, o, fcs, extra = {}) => {
  const oo = { snow: null, precip: null, sun: null, gustmax: null, ride: null, ...extra };
  oo[DAILY_VARS[idx]] = o;
  return { v: 1, date: dateOf(i), sites: { [SITE]: { n: { wind: [0, 0, 0, 0], gust: [0, 0, 0, 0], temp: [0, 0, 0, 0] }, o: oo, fc: Object.fromEntries(Object.entries(fcs).map(([f, v]) => { const d = [null, null, null, null, null]; d[idx] = v; return [f, { 1: { w: null, g: null, t: null, d } }]; })) } } };
};

test('snow: dry days are left out and counted', () => {
  const days = [
    ...Array.from({ length: 20 }, (_, i) => dDay(i, 0, 5, { ecmwf_ifs: 7, metno: 4 })),
    ...Array.from({ length: 6 }, (_, i) => dDay(20 + i, 0, 0, { ecmwf_ifs: 0.4, metno: 0 })), // dry: all below 1
    dDay(26, 0, 0, { ecmwf_ifs: 1.5, metno: 0 }), // one forecast at 1 or more: counts
  ];
  const c = cell(run(days), 'snow');
  assert.equal(c.dry_days, 6); assert.equal(c.days, 21);
  // 20 days with +2 / -1, one day with +1.5 / 0
  assert.equal(c.rows.ecmwf_ifs.mae, Math.round(((20 * 2 + 1.5) / 21) * 10) / 10);
  assert.equal(c.rows.ecmwf_ifs.bias, Math.round(((20 * 2 + 1.5) / 21) * 10) / 10);
  assert.equal(c.rows.metno.mae, Math.round(((20 * 1 + 0) / 21) * 10) / 10);
});

test('daily weather: sun with rounding, and ride with the share of days in the right band', () => {
  const sun = Array.from({ length: 20 }, (_, i) => dDay(i, 2, 50, { ecmwf_ifs: 60, metno: 45 }));
  const cs = cell(run(sun), 'sun');
  assert.deepEqual(cs.rows.ecmwf_ifs, { mae: 10, bias: 10, n: 20 }); assert.equal(cs.rows.metno.mae, 5); assert.equal(cs.verdict, 'winner'); assert.equal(cs.best, 'metno');
  assert.equal(cs.hours, undefined);
  // ride: measured 65 (good). A says 70 (good) on 15 days and 50 (mixed) on 5; B says 30 (poor) every day
  const ride = Array.from({ length: 20 }, (_, i) => dDay(i, 4, 65, { ecmwf_ifs: i < 15 ? 70 : 50, metno: 30 }));
  const cr = cell(run(ride), 'ride');
  assert.equal(cr.rows.ecmwf_ifs.band, 75); assert.equal(cr.rows.metno.band, 0);
  assert.equal(cr.rows.ecmwf_ifs.mae, (15 * 5 + 5 * 15) / 20);
});

test('strong gusts: caught, false alarms and missed; shown only with 20 days and 5 strong days', () => {
  // measured strong on days 0..5; forecast strong on 0..3 (caught 4, missed 2) and on 10, 11 (false alarms)
  const mk = (n) => Array.from({ length: n }, (_, i) => dDay(i, 3, i < 6 ? 60 : 20, { ecmwf_ifs: i < 4 || i === 10 || i === 11 ? 55 : 30, metno: 30 }));
  const c = cell(run(mk(20)), 'strong');
  assert.deepEqual(c.rows.ecmwf_ifs, { n: 20, strong_days: 6, caught: 4, false_alarms: 2, missed: 2 });
  assert.deepEqual(c.rows.metno, { n: 20, strong_days: 6, caught: 0, false_alarms: 0, missed: 6 });
  assert.equal(c.verdict, 'shown'); assert.equal(c.best, null);
  assert.equal(cell(run(mk(19)), 'strong').verdict, 'few');
  const calm = Array.from({ length: 30 }, (_, i) => dDay(i, 3, i < 4 ? 60 : 20, { ecmwf_ifs: 30, metno: 30 }));
  assert.equal(cell(run(calm), 'strong').verdict, 'few');
});

test('an empty list and sites without days give an empty summary', () => {
  const s = run([]);
  assert.deepEqual(s.sites, {}); assert.equal(s.first_day, null); assert.equal(s.days, 0);
});

test('sheltered stations (Pischa, Rinerhorn): wind, gusts and ride rating are shown without a recommendation, the rest is ranked', () => {
  const run = (site) => {
    const days = Array.from({ length: 25 }, (_, i) => addDays('2026-01-01', i));
    const obs = { [site]: siteObs({ wind: series(days, () => 5), gust: series(days, () => 10), temp: series(days, () => -5) }) };
    const list = days.slice(1).map((T) => {
      const D = addDays(T, -1);
      const h = (k) => hourly([T], { wind: () => 5 + k, gust: () => 10 + k, temp: () => -5 + k });
      return scoreDay({ target: T, forecastsByDay: byDay([D, [rec(D, h(1), { site }), rec(D, h(4), { site, model: 'icon_seamless' })]]), obs });
    });
    return summarizeSites({ days: list, kind: 'live', nowIso: 'x' }).sites[site].weather;
  };
  for (const site of ['pischa', 'rinerhorn']) {
    const w = run(site);
    for (const k of ['wind', 'gust']) {
      const c = w[k].by_lead[1];
      assert.equal(c.verdict, 'sheltered'); assert.equal(c.best, null); assert.deepEqual(c.top, []);
      assert.equal(c.rows.ecmwf_ifs.mae, 1); // the numbers stay
    }
    assert.equal(w.strong.by_lead[1].verdict, 'few'); // no strong gusts here
    assert.equal(w.temp.by_lead[1].best, 'ecmwf_ifs');
  }
  assert.equal(run('weissfluhjoch').wind.by_lead[1].best, 'ecmwf_ifs');
});

test('the strongest forecast gust of the day is null when any measured riding hour has no forecast gust', () => {
  const obs = { [SITE]: siteObs({ gust: series([T], () => 40) }) };
  const gustmax = (hole) => {
    const h = hourly([T], { gust: (d, hr) => (hr === 9 ? 80 : 30) });
    if (hole != null) h.gust[h.time.indexOf(`${T}T${String(hole).padStart(2, '0')}`)] = null;
    const s = scoreDay({ target: T, forecastsByDay: byDay([addDays(T, -1), [rec(addDays(T, -1), h)]]), obs });
    return s.sites[SITE].fc.ecmwf_ifs?.[1]?.d?.[3] ?? null;
  };
  assert.equal(gustmax(null), 80); // complete forecast
  assert.equal(gustmax(9), null); // hole in the first block (the 80 itself is missing: must not give 30)
  assert.equal(gustmax(8), null); // hole in the first block
  assert.equal(gustmax(12), null); // hole in the middle block
  assert.equal(gustmax(15), null); // hole in the last block
  assert.equal(gustmax(3), 80); // a hole outside the riding hours does not matter
});
