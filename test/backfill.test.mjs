import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { decodeSnapshot, encodeSnapshot } from '../lib/snapshots.mjs';
import { dailyRows } from '../lib/series.mjs';
import { HOURLY } from '../lib/openmeteo.mjs';
import { localParts } from '../lib/time.mjs';
import { SITES } from '../backtest/lib/sites.mjs';
import {
  FC_MODELS, runsForDay, weightOf, checkBudget, toZurichLabels, backfillForecasts, summarizeForecasts,
  parseSlf, parseObsCsv, copyRescued, LIMITS,
} from '../backtest/lib/backfill.mjs';

const tmp = () => mkdtemp(path.join(tmpdir(), 'backfill-'));
const spec = (m) => FC_MODELS.find((x) => x.model === m);
const NOW = Date.parse('2026-12-18T10:00:00Z');
const readJ = async (f) => JSON.parse(await readFile(f, 'utf8'));

/** A one-model answer for the eight sites, as the single-runs API gives it: UTC labels, no model suffix. */
function answer(run, hours = 60) {
  const t0 = Date.parse(run + ':00Z');
  const time = Array.from({ length: hours }, (_, i) => new Date(t0 + i * 3600000).toISOString().slice(0, 16));
  const h = { time };
  for (const v of HOURLY) h[v] = time.map((_, i) => (v === 'temperature_2m' ? -4 + i / 4 : v === 'sunshine_duration' ? 1800 : 1));
  return SITES.map(() => ({ hourly: { ...h } }));
}
const runOf = (url) => new URL(url).searchParams.get('run');
const modelOf = (url) => new URL(url).searchParams.get('models');
/** A fake request: `rule(url, n)` returns a status (number), or undefined for a good answer. */
function fake(rule = () => undefined) {
  const urls = [];
  const request = async (url) => {
    urls.push(url);
    const s = rule(url, urls.length);
    if (s === 400) return { status: 400, json: { error: true, reason: 'The requested model run is not available. Model: x' } };
    if (s) return { status: s, json: {} };
    return { status: 200, json: answer(runOf(url)) };
  };
  return { urls, request };
}
const opts = async (over = {}) => ({ dir: await tmp(), from: '2026-12-16', to: '2026-12-17', now: () => NOW, sleep: async () => {}, log: () => {}, ...over });

test('run choice: D-1 18:00 UTC for ICON, D-1 12:00 for ECMWF, fallbacks in the model cycle, up to 12 h', () => {
  assert.deepEqual(runsForDay(spec('meteoswiss_icon_ch2'), '2026-12-18'), ['2026-12-17T18:00', '2026-12-17T12:00', '2026-12-17T06:00']);
  assert.deepEqual(runsForDay(spec('icon_seamless'), '2026-12-18'), ['2026-12-17T18:00', '2026-12-17T12:00', '2026-12-17T06:00']);
  assert.deepEqual(runsForDay(spec('meteoswiss_icon_ch1'), '2026-12-18'), ['2026-12-17T18:00', '2026-12-17T15:00', '2026-12-17T12:00', '2026-12-17T09:00', '2026-12-17T06:00']);
  assert.deepEqual(runsForDay(spec('ecmwf_ifs'), '2026-12-18'), ['2026-12-17T12:00', '2026-12-17T06:00', '2026-12-17T00:00']);
  assert.equal(runsForDay(spec('ecmwf_ifs'), '2026-03-01')[0], '2026-02-28T12:00'); // month and year borders
  assert.equal(runsForDay(spec('ecmwf_ifs'), '2026-01-01')[0], '2025-12-31T12:00');
});

test('run choice never uses a run after 00:37 Zurich of the day, summer and winter time, and on the clock-change days', () => {
  for (const day of ['2026-01-15', '2026-03-29', '2026-07-15', '2026-10-25', '2026-12-18']) {
    for (const s of FC_MODELS) {
      for (const run of runsForDay(s, day)) {
        const ms = Date.parse(run + ':00Z');
        const z = localParts(ms);
        assert.ok(z.date < day, `${s.model} ${run} (Zurich ${z.date}) is not before ${day}`);
        // the live job runs at 00:37 Zurich = 22:37 or 23:37 UTC the evening before
        assert.ok(ms <= Date.parse(`${run.slice(0, 10)}T22:37:00Z`));
      }
    }
  }
});

test('relabel: UTC hour labels become Zurich local labels, summer and winter', () => {
  assert.deepEqual(toZurichLabels(['2026-07-14T06:00', '2026-07-14T07:00']), ['2026-07-14T08:00', '2026-07-14T09:00']);
  assert.deepEqual(toZurichLabels(['2026-12-17T23:00', '2026-12-18T00:00']), ['2026-12-18T00:00', '2026-12-18T01:00']);
});

test('weights: 8 sites times max(1, days/14); limits', () => {
  assert.equal(weightOf(3), 8);
  assert.equal(weightOf(7), 8);
  assert.equal(weightOf(9), 8);
  assert.ok(Math.abs(weightOf(16) - 8 * 16 / 14) < 1e-9);
  assert.deepEqual([LIMITS.minute, LIMITS.hour, LIMITS.day], [300, 4000, 8500]);
});

test('budget: waits when the minute or the hour is full, stops when the UTC day is full', () => {
  const now = Date.parse('2026-12-18T10:00:00Z');
  assert.deepEqual(checkBudget([], 8, now), { action: 'go' });
  const minuteFull = [[now - 10000, 296]];
  const w = checkBudget(minuteFull, 8, now);
  assert.equal(w.action, 'wait');
  assert.ok(w.ms > 49000 && w.ms <= 51000, `waits until the call is 60 s old (${w.ms})`);
  const hourFull = [[now - 600000, 3996]];
  const h = checkBudget(hourFull, 8, now);
  assert.equal(h.action, 'wait');
  assert.ok(h.ms > 3000000 && h.ms <= 3001000);
  const dayFull = [[Date.parse('2026-12-18T00:30:00Z'), 8496]];
  assert.deepEqual(checkBudget(dayFull, 8, now), { action: 'stop', reason: 'day' });
  // the same calls count for nothing on the next UTC day
  assert.equal(checkBudget(dayFull, 8, Date.parse('2026-12-19T00:30:01Z')).action, 'go');
});

test('forecasts: saved per day and model with the collection layout; dailyRows works on them', async () => {
  const o = await opts({ from: '2026-12-17', to: '2026-12-17' });
  const f = fake();
  const r = await backfillForecasts({ ...o, request: f.request });
  assert.equal(r.stopped, 'done');
  assert.equal(f.urls.length, 4);
  const file = await readJ(path.join(o.dir, 'fc', '2026-12-17.json'));
  assert.deepEqual(Object.keys(file).sort(), ['openmeteo:ecmwf_ifs', 'openmeteo:icon_seamless', 'openmeteo:meteoswiss_icon_ch1', 'openmeteo:meteoswiss_icon_ch2']);
  const rec = decodeSnapshot(file['openmeteo:meteoswiss_icon_ch1']);
  assert.equal(rec.schema, 1);
  assert.equal(rec.field, 'openmeteo:meteoswiss_icon_ch1');
  assert.equal(rec.local_date, '2026-12-17');
  assert.equal(rec.backfilled, true);
  assert.ok(Date.parse(rec.fetched_at) > 0);
  assert.equal(rec.sources.length, SITES.length);
  const s = rec.sources[0];
  assert.equal(s.id, 'om_meteoswiss_icon_ch1_gotschna');
  assert.equal(s.site, 'gotschna');
  assert.equal(s.model, 'meteoswiss_icon_ch1');
  assert.equal(s.model_run, '2026-12-16 18:00 UTC');
  assert.equal(s.elevation_m, 2280);
  assert.ok(s.basis.sun);
  assert.match(s.hourly.time[0], /^2026-12-16T19$/); // run 18:00 UTC = 19:00 Zurich in winter
  const ecmwf = decodeSnapshot(file['openmeteo:ecmwf_ifs']);
  assert.equal(ecmwf.sources[0].model_run, '2026-12-16 12:00 UTC');
  const rows = dailyRows(s.hourly);
  assert.ok(rows.length >= 2 && rows.every((x) => x.date));
});

test('forecasts: one request per model, all eight sites, UTC run, units and days as asked', async () => {
  const o = await opts({ from: '2026-12-17', to: '2026-12-17' });
  const f = fake();
  await backfillForecasts({ ...o, request: f.request });
  const days = Object.fromEntries(f.urls.map((u) => [modelOf(u), new URL(u).searchParams]));
  assert.ok(f.urls.every((u) => u.startsWith('https://single-runs-api.open-meteo.com/v1/forecast?')));
  assert.equal(days.ecmwf_ifs.get('forecast_days'), '16');
  assert.equal(days.meteoswiss_icon_ch1.get('forecast_days'), '3');
  assert.equal(days.meteoswiss_icon_ch2.get('forecast_days'), '7');
  assert.equal(days.icon_seamless.get('forecast_days'), '9');
  const p = days.ecmwf_ifs;
  assert.equal(p.get('latitude').split(',').length, 8);
  assert.equal(p.get('longitude').split(',').length, 8);
  assert.equal(p.get('elevation').split(',').length, 8);
  assert.equal(p.get('wind_speed_unit'), 'kmh');
  assert.equal(p.get('hourly'), HOURLY.join(','));
  assert.equal(p.get('run'), '2026-12-16T12:00');
});

test('forecasts: newest day first', async () => {
  const o = await opts({ from: '2026-12-10', to: '2026-12-17' });
  const f = fake();
  await backfillForecasts({ ...o, request: f.request, max: 100 });
  const dayOfRun = f.urls.map((u) => runOf(u).slice(0, 10));
  const sorted = [...dayOfRun].sort().reverse();
  assert.deepEqual(dayOfRun, sorted);
  assert.equal(dayOfRun[0], '2026-12-16');
  assert.equal(dayOfRun.at(-1), '2026-12-09');
});

test('forecasts: days before a model exists are not asked for', async () => {
  const o = await opts({ from: '2026-04-01', to: '2026-04-03' });
  const f = fake();
  await backfillForecasts({ ...o, request: f.request });
  const asked = f.urls.map((u) => `${modelOf(u)}@${runOf(u)}`);
  assert.ok(asked.every((a) => !a.startsWith('icon_seamless') || a > 'icon_seamless@2026-04-02'));
  assert.ok(asked.some((a) => a.startsWith('ecmwf_ifs@2026-04-02')));
  assert.ok(!asked.some((a) => a.startsWith('meteoswiss_icon_ch1@2026-03') || a.startsWith('meteoswiss_icon_ch1@2026-04-01')));
});

test('forecasts: an existing field is never fetched or overwritten', async () => {
  const o = await opts({ from: '2026-12-17', to: '2026-12-17' });
  await mkdir(path.join(o.dir, 'fc'), { recursive: true });
  const keep = encodeSnapshot({ keep: 'me' });
  await writeFile(path.join(o.dir, 'fc', '2026-12-17.json'), JSON.stringify({ 'openmeteo:ecmwf_ifs': keep }));
  const f = fake();
  await backfillForecasts({ ...o, request: f.request });
  assert.equal(f.urls.length, 3);
  assert.ok(!f.urls.some((u) => modelOf(u) === 'ecmwf_ifs'));
  const file = await readJ(path.join(o.dir, 'fc', '2026-12-17.json'));
  assert.equal(file['openmeteo:ecmwf_ifs'], keep);
  assert.equal(Object.keys(file).length, 4);
  // a second run asks for nothing
  const g = fake();
  await backfillForecasts({ ...o, request: g.request });
  assert.equal(g.urls.length, 0);
});

test('forecasts: an unavailable run falls back to an earlier one, the real run is recorded', async () => {
  const o = await opts({ from: '2026-12-17', to: '2026-12-17' });
  const f = fake((url) => (modelOf(url) === 'meteoswiss_icon_ch2' && runOf(url) !== '2026-12-16T06:00' ? 400 : undefined));
  await backfillForecasts({ ...o, request: f.request });
  const ch2 = f.urls.filter((u) => modelOf(u) === 'meteoswiss_icon_ch2').map(runOf);
  assert.deepEqual(ch2, ['2026-12-16T18:00', '2026-12-16T12:00', '2026-12-16T06:00']);
  const file = await readJ(path.join(o.dir, 'fc', '2026-12-17.json'));
  assert.equal(decodeSnapshot(file['openmeteo:meteoswiss_icon_ch2']).sources[0].model_run, '2026-12-16 06:00 UTC');
});

test('forecasts: no run available means missing, written to a file and never asked for again', async () => {
  const o = await opts({ from: '2026-12-17', to: '2026-12-17' });
  const f = fake((url) => (modelOf(url) === 'icon_seamless' ? 400 : undefined));
  const r = await backfillForecasts({ ...o, request: f.request });
  assert.equal(f.urls.filter((u) => modelOf(u) === 'icon_seamless').length, 3);
  const file = await readJ(path.join(o.dir, 'fc', '2026-12-17.json'));
  assert.ok(!('openmeteo:icon_seamless' in file));
  const missing = await readJ(path.join(o.dir, 'missing.json'));
  assert.ok(missing.icon_seamless['2026-12-16T18:00']);
  const g = fake((url) => (modelOf(url) === 'icon_seamless' ? 400 : undefined));
  await backfillForecasts({ ...o, request: g.request });
  assert.equal(g.urls.length, 0);
  const s = await summarizeForecasts({ dir: o.dir, from: '2026-12-17', to: '2026-12-17' });
  assert.equal(s.icon_seamless.saved, 0);
  assert.equal(s.icon_seamless.missing, 1);
  assert.equal(s.ecmwf_ifs.saved, 1);
  assert.equal(s.ecmwf_ifs.first, '2026-12-17');
  assert.ok(s.ecmwf_ifs.bytes > 0);
  assert.ok(r.requests >= 6);
});

test('forecasts: other 400 errors are not treated as a missing run', async () => {
  const o = await opts({ from: '2026-12-17', to: '2026-12-17' });
  const request = async () => ({ status: 400, json: { error: true, reason: 'Parameter x is invalid' } });
  const r = await backfillForecasts({ ...o, request });
  assert.match(r.stopped, /^error/);
  await assert.rejects(readFile(path.join(o.dir, 'missing.json')));
});

test('429: waits 65 s and tries again, at most 3 times, then stops cleanly', async () => {
  const o = await opts({ from: '2026-12-17', to: '2026-12-17' });
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };
  let n = 0;
  const f = fake((url) => (++n <= 2 ? 429 : undefined));
  const r = await backfillForecasts({ ...o, sleep, request: f.request });
  assert.equal(r.stopped, 'done');
  assert.deepEqual(sleeps.slice(0, 2), [65000, 65000]);
  assert.equal(f.urls.length, 6); // two 429 retries plus the four models
  // always 429: three waits, then a clean stop with nothing saved
  const o2 = await opts({ from: '2026-12-17', to: '2026-12-17' });
  const sl2 = [];
  const g = fake(() => 429);
  const r2 = await backfillForecasts({ ...o2, sleep: async (ms) => { sl2.push(ms); }, request: g.request });
  assert.equal(r2.stopped, 'ratelimit');
  assert.equal(g.urls.length, 4);
  assert.deepEqual(sl2, [65000, 65000, 65000]);
  assert.deepEqual(await readdir(path.join(o2.dir, 'fc')).catch(() => []), []);
});

test('budget survives a restart: the count is kept in a state file and the daily cap stops cleanly', async () => {
  const o = await opts({ from: '2026-12-17', to: '2026-12-17' });
  // a first run uses the weight, the state file keeps it
  const f = fake();
  await backfillForecasts({ ...o, request: f.request, max: 2 });
  const st = await readJ(path.join(o.dir, 'state.json'));
  assert.equal(st.calls.length, 2);
  assert.equal(st.calls[0][1], weightOf(16));
  // a restart (new call, same dir) with the day nearly used up
  st.calls.push([NOW - 120000, 8500 - 8 * 2 - weightOf(16) + 1]); // leaves less than one request of room
  await writeFile(path.join(o.dir, 'state.json'), JSON.stringify(st));
  const g = fake();
  const r = await backfillForecasts({ ...o, request: g.request, sleep: async () => {} });
  assert.equal(r.stopped, 'daycap');
  assert.equal(g.urls.length, 0);
});

test('--max stops after that many requests, and a later run carries on', async () => {
  const o = await opts({ from: '2026-12-16', to: '2026-12-17' });
  const f = fake();
  const r = await backfillForecasts({ ...o, request: f.request, max: 5 });
  assert.equal(r.stopped, 'max');
  assert.equal(f.urls.length, 5);
  const g = fake();
  const r2 = await backfillForecasts({ ...o, request: g.request });
  assert.equal(r2.stopped, 'done');
  assert.equal(g.urls.length, 3);
});

test('SLF automatic stations: read by header name, UTC, km/h, from the start date on', async () => {
  const csv = [
    'station_code,measure_date,hyear,TA_30MIN_MEAN,VW_30MIN_MEAN,VW_30MIN_MAX,DW_30MIN_MEAN,RH_30MIN_MEAN,DW_30MIN_SD,HS,TS0_30MIN_MEAN,RSWR_30MIN_MEAN,TSS_30MIN_MEAN',
    'WFJ2,2025-10-31 22:40:00+00:00,2026,1,1,1,1,1,1,1,1,1,1',
    'WFJ2,2025-11-01 00:10:00+00:00,2026,-3.26,5,10,200.4,80.55,5,112.4,0,30,-4',
    'WFJ2,2026-12-18 12:40:00+00:00,2027,,,,,,,,,,',
  ];
  const out = await parseSlf((async function* () { yield* csv; })(), 'imis', '2025-11-01');
  assert.equal(out.length, 2); // 22:40 UTC is 23:40 on 31 Oct in Zurich: dropped
  assert.deepEqual(out[1], { at: '2026-12-18T12:40:00.000Z', hs: null, temp: null, rh: null, rswr: null, wind: null, gust: null, dir: null });
  assert.deepEqual(out[0], { at: '2025-11-01T00:10:00.000Z', hs: 112.4, temp: -3.3, rh: 80.6, rswr: 30, wind: 18, gust: 36, dir: 200.4 });
});

test('SLF manual snow sites: hs, hn, hnw', async () => {
  const csv = ['station_code,measure_date,hyear,HS,HN_1D,HNW_1D', '5KK0,2025-10-31 06:00:00+00:00,2026,0.0,,', '5KK0,2025-11-02 06:00:00+00:00,2026,12.0,5.0,4.5', '5KK0,2025-11-03 06:00:00+00:00,2026,10.0,,'];
  const out = await parseSlf(csv, 'manual', '2025-11-01');
  assert.deepEqual(out, [
    { at: '2025-11-02T06:00:00.000Z', hs: 12, hn: 5, hnw: 4.5 },
    { at: '2025-11-03T06:00:00.000Z', hs: 10, hn: null, hnw: null },
  ]);
});

test('MeteoSwiss station file: end-of-hour stamps shift to the start of the hour', () => {
  const text = ['station_abbr;reference_timestamp;tre200h0;rre150h0;sre000h0;fu3010h0;fu3010h1;htoauths',
    'WFJ;31.10.2025 23:00;5;0;0;1;2;3', 'WFJ;01.11.2025 01:00;-2.5;0.4;30;4;8;55', 'WFJ;01.11.2025 02:00;-3;0;60;5;9;'].join('\n');
  const m = parseObsCsv(text, 'WFJ', '2025-11-01');
  assert.deepEqual([...m.keys()], ['2025-11-01T01', '2025-11-01T02']);
  assert.deepEqual(m.get('2025-11-01T01'), { temp: -2.5, precip: 0.4, sun: 0.5, wind: 4, gust: 8, hs: 55 });
});

test('MeteoSwiss rain gauge KLA (precipitation only) has its own path and parseSmn is untouched', () => {
  const text = ['station_abbr;reference_timestamp;rre150h0', 'KLA;31.10.2025 23:00;1.0', 'KLA;01.11.2025 06:00;0.3', 'KLA;01.11.2025 07:00;'].join('\n');
  const m = parseObsCsv(text, 'KLA', '2025-11-01');
  assert.deepEqual(m.get('2025-11-01T06'), { temp: null, precip: 0.3, sun: null, wind: null, gust: null, hs: null });
  assert.equal(m.get('2025-11-01T07').precip, null);
  assert.equal(m.size, 2);
});

test('rescued MeteoSwiss forecasts are copied in, the original is kept, an existing field stays', async () => {
  const dir = await tmp();
  const src = path.join(dir, 'rescued.json');
  await writeFile(src, JSON.stringify({ '2026-12-16': 'AAA', '2026-12-17': 'BBB' }));
  await mkdir(path.join(dir, 'fc'), { recursive: true });
  await writeFile(path.join(dir, 'fc', '2026-12-17.json'), JSON.stringify({ meteoswiss: 'OLD', other: 'x' }));
  const r = await copyRescued({ dir, file: src });
  assert.deepEqual(r, { copied: 1, existing: 1 });
  assert.equal((await readJ(path.join(dir, 'fc', '2026-12-16.json'))).meteoswiss, 'AAA');
  const d17 = await readJ(path.join(dir, 'fc', '2026-12-17.json'));
  assert.equal(d17.meteoswiss, 'OLD');
  assert.equal(d17.other, 'x');
  assert.equal((await readJ(src))['2026-12-16'], 'AAA');
});

// ---------- several days at once ----------
const clock = (start = NOW) => { // a made-up clock: the time moves only by sleeping
  let t = start; const timers = [];
  const sleep = (ms) => new Promise((r) => { timers.push([t + ms, r]); });
  const run = async (p) => {
    let over = false; p.then(() => { over = true; }, () => { over = true; });
    while (!over) { await new Promise((r) => setTimeout(r, 4)); if (over || !timers.length) continue; timers.sort((a, b) => a[0] - b[0]); const [at, r] = timers.shift(); t = Math.max(t, at); r(); }
    return p;
  };
  return { now: () => t, sleep, run };
};

test('parallel: the same files as one at a time, each request sent once', async () => {
  const one = await opts({ from: '2026-12-10' }), four = await opts({ from: '2026-12-10' });
  const a = fake(), b = fake();
  let open = 0, most = 0;
  // The first requests wait until four are open at once (no timing guess); a generous limit makes a real regression fail with a clear message.
  let release; const full = new Promise((r) => { release = r; });
  const slow = async (url) => {
    most = Math.max(most, ++open);
    if (open >= 4) release();
    let timer; const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('fewer than 4 requests were ever open at once')), 10000); });
    try { await Promise.race([full, limit]); } finally { clearTimeout(timer); }
    await new Promise((r) => setTimeout(r, 1));
    open--; return b.request(url);
  };
  const r1 = await backfillForecasts({ ...one, now: () => NOW, request: a.request });
  const r4 = await backfillForecasts({ ...four, now: () => NOW, request: slow, parallel: 4 });
  assert.equal(most, 4);
  assert.deepEqual(r4, r1);
  const days = (await readdir(path.join(one.dir, 'fc'))).sort();
  assert.deepEqual((await readdir(path.join(four.dir, 'fc'))).sort(), days);
  for (const d of days) assert.deepEqual(await readJ(path.join(four.dir, 'fc', d)), await readJ(path.join(one.dir, 'fc', d)));
  assert.equal((await readJ(path.join(four.dir, 'state.json'))).calls.length, r4.requests);
});

test('parallel: all workers together stay within the minute limit', async () => {
  const c = clock(); const sent = []; const f = fake();
  const o = await opts({ from: '2026-11-20' });
  const r = await c.run(backfillForecasts({ ...o, now: c.now, sleep: c.sleep, parallel: 4, request: async (url) => { sent.push(c.now()); return f.request(url); } }));
  assert.equal(r.stopped, 'done');
  const { calls } = await readJ(path.join(o.dir, 'state.json'));
  assert.equal(calls.length, sent.length);
  for (const [t] of calls) assert.ok(calls.filter(([x]) => x > t - 60000 && x <= t).reduce((s, [, w]) => s + w, 0) <= 300);
  assert.ok(c.now() > NOW, 'the limit was reached, so the test means something');
});

test('parallel: one 429 pauses every worker', async () => {
  const c = clock(); const f = fake(); const sent = []; let refused = false;
  const o = await opts({ from: '2026-12-10' });
  const r = await c.run(backfillForecasts({ ...o, now: c.now, sleep: c.sleep, parallel: 4, request: async (url) => {
    sent.push(c.now());
    if (!refused) { refused = true; return { status: 429, json: {} }; }
    return f.request(url);
  } }));
  assert.equal(r.stopped, 'done');
  assert.ok(sent.filter((t) => t === NOW).length <= 4 + 3, `${sent.filter((t) => t === NOW).length} sent before the pause`);
  assert.ok(sent.filter((t) => t > NOW).every((t) => t >= NOW + 65000));
});

test('parallel: --max holds for all workers, and an unexpected error is thrown', async () => {
  const f = fake();
  const r = await backfillForecasts({ ...(await opts({ from: '2026-12-01' })), now: () => NOW, parallel: 4, request: f.request, max: 6 });
  assert.deepEqual(r, { requests: 6, stopped: 'max' });
  await assert.rejects(backfillForecasts({ ...(await opts()), now: () => NOW, parallel: 2, request: async () => ({ status: 200, json: [] }) }), /expected 8 places/);
});
