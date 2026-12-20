import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fsStore } from '../lib/store.mjs';
import { buildSnapshot, saveSnapshot, snapshotDays } from '../lib/snapshots.mjs';
import { seriesFromMap, dailyRows } from '../lib/series.mjs';
import { addRide, RIDE_VERSION } from '../lib/ride.mjs';
import { addDays, at } from '../lib/time.mjs';
import { rowsFromSnapshot, runBacktest, runIfDue, importLegacy, K, DASHBOARD_LOG } from '../backtest/lib/backtest.mjs';

const NOW = Date.parse('2026-12-22T04:00:00Z'); // 05:00 in Zurich

/** An hourly series over some days; `temp` shifts every temperature (to tell two forecasts apart). */
function hourly(days, { temp = 0, precip = 0 } = {}) {
  const map = new Map();
  for (const d of days) for (let h = 0; h < 24; h++) map.set(at(d, h), { temp: -4 + temp + (h > 8 && h < 17 ? 4 : 0), precip, snow: precip, sun: h > 8 && h < 17 ? 0.7 : 0, wind: 8, gust: 20, freeze: 1500 });
  return seriesFromMap(map);
}
const source = (id, group, elevation, s) => ({ id, label: id, provider: group, group, elevation_m: elevation, run: 'r', basis: { snow: 'model snowfall' }, hourly: s, days: addRide(s, dailyRows(s)) });

/** Station measurements for whole days (both stations), as lib/obs.mjs returns them. */
function stationObs(days) {
  const one = () => { const time = [], v = () => time.map(() => null); for (const d of days) for (let h = 0; h < 24; h++) time.push(at(d, h)); return { time, temp: time.map((t) => (+t.slice(11, 13) > 8 && +t.slice(11, 13) < 17 ? 0 : -5)), precip: time.map(() => 0), sun: time.map((t) => (+t.slice(11, 13) > 8 && +t.slice(11, 13) < 17 ? 0.6 : 0)), wind: time.map(() => 10), gust: time.map(() => 25), hs: v() }; };
  return { WFJ: one(), DAV: one() };
}

/** Snapshots for the days before NOW: each day a first and a later record, the later one 5 °C warmer (it must not count). */
async function seed(store) {
  for (const issued of ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']) {
    const span = Array.from({ length: 8 }, (_, i) => addDays(issued, i - 2)); // two days back, so the ride rating has its snow history
    for (const [hhmm, shift] of [['T07:07:00.000Z', 0], ['T11:07:00.000Z', 5]]) {
      const fresh = [source('ms_village', 'meteoswiss', 1200, hourly(span, { temp: shift })), source('mn_2286', 'metno', 2286, hourly(span, { temp: shift + 1 })), source('om_ecmwf_2286', 'openmeteo', 2286, hourly(span, { temp: shift + 2 }))];
      await saveSnapshot(store, buildSnapshot({ fresh, fetchedAt: issued + hhmm, localDate: issued }));
    }
  }
}

const dashboardLog = () => ({
  schema: 2, updated_at: '2026-12-21T19:00:00.000Z', backfill: { openmeteo: '2026-12-08T10:00:00Z', ride_inputs: 4 },
  obs: {}, hs_daily: { KLO2: { '2026-12-19': 80 } },
  rows: [
    { id: '2026-12-18-ms_village-L1', target_date: '2026-12-18', source_id: 'ms_village', source: 'ms_village', elevation_m: 1200, lead_days: 1, forecast_issued: '2026-12-17', station: 'DAV', status: 'scored', fc: { tmax_c: 1, ride_score: 50 }, obs: { tmax_c: 0, ride_score: 40 } },
    { id: '2026-12-19-ms_village-L1', target_date: '2026-12-19', source_id: 'ms_village', source: 'ms_village', elevation_m: 1200, lead_days: 1, forecast_issued: '2026-12-18', station: 'DAV', status: 'scored', fc: { tmax_c: 9, ride_score: 90 }, obs: { tmax_c: 0, ride_score: 40 } },
    { id: '2026-12-01-om_ecmwf_2286-L1-bf', target_date: '2026-12-01', source_id: 'om_ecmwf_2286', source: 'om', elevation_m: 2286, lead_days: 1, forecast_issued: '2026-11-30', station: 'WFJ', backfill: true, status: 'scored', fc: { tmax_c: 2, ride_score: 30 }, obs: { tmax_c: 1, ride_score: 35 } },
  ],
  summary: { last_day: '2026-12-21', combined: { 1: { n: 1, mae: 9 }, 3: null }, sources: [] },
});

const day0RideScored = (h) => JSON.parse(h['2026-12-19']).rows.every((r) => r.fc.ride_score != null && r.obs.ride_score != null);

async function tmpStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bt-'));
  return { store: fsStore(dir), dir };
}
const obsDays = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'];
const fakes = { fetchObs: async () => stationObs(obsDays), fetchSlf: async () => ({ KLO2: { end_of_day_hs: { '2026-12-20': 85 } }, KLO3: { end_of_day_hs: {} } }) };

test('a snapshot gives one row per source for every day ahead; part days and the day itself are left out', async () => {
  const span = ['2026-12-20', '2026-12-21', '2026-12-22'];
  const s = hourly(span); s.time = s.time.slice(0, -10); for (const f of ['temp', 'precip', 'snow', 'sun', 'wind', 'gust', 'freeze']) s[f] = s[f].slice(0, -10); // the last day is only 14 hours
  const rec = buildSnapshot({ fresh: [source('mn_2286', 'metno', 2286, s)], fetchedAt: '2026-12-20T07:07:00.000Z', localDate: '2026-12-20' });
  assert.equal(rowsFromSnapshot(rec, '2026-12-20').length, 0);
  const r = rowsFromSnapshot(rec, '2026-12-21');
  assert.equal(r.length, 1);
  assert.equal(r[0].lead_days, 1);
  assert.equal(r[0].station, 'WFJ');
  assert.equal(r[0].fc.ride_v, RIDE_VERSION);
  assert.equal(r[0].fetched_at, '2026-12-20T07:07:00.000Z');
  assert.equal(rowsFromSnapshot(rec, '2026-12-22').length, 0); // part day
});

/** Met.no as it really comes: its data starts at the hour of the fetch, so the snow look-back for tomorrow is never complete. */
function metnoRecord(issued) {
  const s = hourly(Array.from({ length: 4 }, (_, i) => addDays(issued, i)));
  return buildSnapshot({ fresh: [source('mn_2286', 'metno', 2286, s)], fetchedAt: issued + 'T00:12:00.000Z', localDate: issued });
}

test('a rating whose snow look-back starts before the data is kept and marked, as the dashboard keeps it', () => {
  const rec = metnoRecord('2026-12-20');
  const ride = rec.sources[0].days.find((d) => d.date === '2026-12-21').ride;
  assert.equal(ride.partial, true);
  const [r] = rowsFromSnapshot(rec, '2026-12-21');
  assert.equal(r.fc.ride_score, ride.score);
  assert.equal(r.fc.ride_type, ride.type);
  assert.deepEqual(r.fc.ride_in, ride.in);
  assert.equal(r.fc.ride_partial, true);
  assert.equal(rowsFromSnapshot(rec, '2026-12-22')[0].fc.ride_partial, undefined); // a full look-back
});

test('a day scored while such ratings were dropped is scored again, once', async () => {
  const { store, dir } = await tmpStore();
  await saveSnapshot(store, metnoRecord('2026-12-20'));
  await runBacktest({ store, now: NOW, ...fakes });
  const key = K.scores('2026-12');
  const e = JSON.parse((await store.hgetall(key))['2026-12-21']);
  const want = e.rows[0].fc.ride_score;
  Object.assign(e.rows[0].fc, { ride_score: null, ride_type: null, ride_in: null, ride_partial: true }); // as it was stored before 20 Dec
  await store.hset(key, '2026-12-21', JSON.stringify(e));
  assert.deepEqual((await runBacktest({ store, now: NOW, ...fakes })).scored_dates, ['2026-12-21']);
  assert.equal(JSON.parse((await store.hgetall(key))['2026-12-21']).rows[0].fc.ride_score, want);
  assert.ok(want != null);
  assert.deepEqual((await runBacktest({ store, now: NOW, ...fakes })).scored_dates, []);
  await fs.rm(dir, { recursive: true });
});

test('a rating from an older formula is re-rated from its inputs, or set aside without them', () => {
  const span = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'];
  const rec = buildSnapshot({ fresh: [source('ms_village', 'meteoswiss', 1200, hourly(span))], fetchedAt: 'x', localDate: '2026-12-20' });
  rec.ride.version = RIDE_VERSION - 1;
  const day = rec.sources[0].days.find((d) => d.date === '2026-12-21');
  const want = day.ride.score; day.ride.score = 1;
  assert.equal(rowsFromSnapshot(rec, '2026-12-21')[0].fc.ride_score, want);
  day.ride.in = null;
  const r = rowsFromSnapshot(rec, '2026-12-21')[0];
  assert.equal(r.fc.ride_score, null);
  assert.equal(r.fc.ride_legacy.score, 1);
});

test('a run scores every day ahead from the first snapshot of each day, imports the old log, and never writes the dashboard\'s keys', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  await store.writeJson(DASHBOARD_LOG, dashboardLog());
  const before = JSON.stringify(await store.readJson(DASHBOARD_LOG)) + JSON.stringify(await store.hgetall('snapshots:2026-12-19'));
  const out = await runBacktest({ store, now: NOW, ...fakes });
  assert.deepEqual(out.scored_dates, ['2026-12-19', '2026-12-20', '2026-12-21']); // today is not over
  const s = out.summary;
  assert.deepEqual(s.leads, [1, 2, 3]);
  assert.equal(s.scored_days, 4); // 19 to 21 Dec from the snapshots, 18 Dec from the old log
  assert.ok(day0RideScored(await store.hgetall(K.scores('2026-12'))));
  // 2026-12-21: forecast 1, 2 and 3 days before, three sources each
  const day = JSON.parse((await store.hgetall(K.scores('2026-12')))['2026-12-21']);
  assert.equal(day.rows.length, 9);
  assert.ok(day.rows.every((r) => r.status === 'scored' && r.obs.tmax_c != null));
  // the first record of the day counts: the later one was 5 °C warmer
  const ms = day.rows.find((r) => r.source_id === 'ms_village' && r.lead_days === 1);
  assert.equal(ms.fetched_at, '2026-12-20T07:07:00.000Z');
  assert.equal(ms.fc.tmax_c, 0);
  // legacy: only rows issued before the first snapshot (18 Dec), backfill kept apart
  assert.equal(s.legacy_rows, 2);
  const legacy = await store.readJson(K.legacy);
  assert.deepEqual(legacy.rows.map((r) => r.id).sort(), ['2026-12-01-om_ecmwf_2286-L1-bf', '2026-12-18-ms_village-L1']);
  assert.ok(legacy.rows.every((r) => r.legacy));
  assert.equal(s.history.scored_rows, 1);
  assert.ok(s.sources.find((x) => x.id === 'ms_village').by_lead[1].n >= 3); // 19 to 21 Dec from snapshots, 18 Dec from the old log
  // the side-by-side check against the dashboard's scoreboard
  assert.equal(s.check.through, '2026-12-21');
  assert.deepEqual(s.check.combined[1].dashboard, { n: 1, mae: 9 });
  // measurements and snow depths kept, the dashboard's and the fresh ones together
  assert.equal((await store.readJson(K.hs)).KLO2['2026-12-19'], 80);
  assert.equal((await store.readJson(K.hs)).KLO2['2026-12-20'], 85);
  // nothing of the dashboard's was touched
  assert.equal(JSON.stringify(await store.readJson(DASHBOARD_LOG)) + JSON.stringify(await store.hgetall('snapshots:2026-12-19')), before);
  assert.deepEqual(await snapshotDays(store), ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']);
  await fs.rm(dir, { recursive: true });
});

test('a second run scores nothing twice; a day not yet measured waits', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  const partObs = { fetchObs: async () => stationObs(['2026-12-18', '2026-12-19', '2026-12-20']), fetchSlf: fakes.fetchSlf };
  const a = await runBacktest({ store, now: NOW, ...partObs });
  assert.deepEqual(a.scored_dates, ['2026-12-19', '2026-12-20']);
  const b = await runBacktest({ store, now: NOW, ...fakes });
  assert.deepEqual(b.scored_dates, ['2026-12-21']);
  const c = await runBacktest({ store, now: NOW, ...fakes });
  assert.deepEqual(c.scored_dates, []);
  await fs.rm(dir, { recursive: true });
});

test('once the dashboard\'s log is gone, what was imported stays', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  await store.writeJson(DASHBOARD_LOG, dashboardLog());
  await runBacktest({ store, now: NOW, ...fakes });
  await fs.rm(path.join(dir, 'accuracy_log.json'));
  const out = await runBacktest({ store, now: NOW + 7200e3, ...fakes });
  assert.equal(out.legacy_rows, 2);
  await fs.rm(dir, { recursive: true });
});

test('a failed read stops the run before anything is written', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  const broken = { ...store, readJson: async (name) => { if (name === DASHBOARD_LOG) throw new Error('Redis GET failed: HTTP 503'); return store.readJson(name); } };
  await assert.rejects(() => runBacktest({ store: broken, now: NOW, ...fakes }), /503/);
  assert.equal(await store.readJson(K.summary), null);
  assert.equal(await store.readJson(K.obs), null);
  await fs.rm(dir, { recursive: true });
});

test('failed measurements: the run goes on and scores nothing new', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  const lines = [];
  const out = await runBacktest({ store, now: NOW, fetchObs: async () => { throw new Error('down'); }, fetchSlf: fakes.fetchSlf, log: (l) => lines.push(l) });
  assert.deepEqual(out.scored_dates, []);
  assert.match(lines.join('\n'), /measurements FAILED/);
  await fs.rm(dir, { recursive: true });
});

test('runIfDue: nothing within an hour of the last run unless forced', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  assert.equal((await runIfDue({ store, now: NOW, ...fakes })).state, 'done');
  assert.equal((await runIfDue({ store, now: NOW + 30 * 60e3, ...fakes })).state, 'fresh');
  assert.equal((await runIfDue({ store, now: NOW + 30 * 60e3, force: true, ...fakes })).state, 'done');
  assert.equal((await runIfDue({ store, now: NOW + 2 * 3600e3, ...fakes })).state, 'done');
  await fs.rm(dir, { recursive: true });
});

test('importLegacy keeps every flag and takes everything when there are no snapshots yet', () => {
  const log = dashboardLog();
  log.rows.push({ id: 'x-snow', target_date: '2026-12-05', forecast_issued: '2026-12-04', status: 'snow_only', fc: { snow_cm: 3 } });
  const all = importLegacy(log, null);
  assert.equal(all.rows.length, 4);
  assert.equal(all.rows.find((r) => r.id === 'x-snow').status, 'snow_only');
  assert.equal(all.backfill.openmeteo, '2026-12-08T10:00:00Z');
});
