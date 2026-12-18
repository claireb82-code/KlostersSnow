import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fsStore } from '../lib/store.mjs';
import { buildSnapshot, saveSnapshot, encodeSnapshot } from '../lib/snapshots.mjs';
import { seriesFromMap, dailyRows } from '../lib/series.mjs';
import { addRide, RIDE_VERSION } from '../lib/ride.mjs';
import { addDays, at } from '../lib/time.mjs';
import { runBacktest, estimateStorage, K } from '../backtest/lib/backtest.mjs';
import { CK } from '../backtest/lib/collect.mjs';

const NOW = Date.parse('2026-12-22T04:00:00Z'); // 05:00 in Zurich, 22 Dec

function hourly(days) {
  const map = new Map();
  for (const d of days) for (let h = 0; h < 24; h++) map.set(at(d, h), { temp: -4 + (h > 8 && h < 17 ? 4 : 0), precip: 0, snow: 0, sun: h > 8 && h < 17 ? 0.7 : 0, wind: 8, gust: 20, freeze: 1500 });
  return seriesFromMap(map);
}
const source = (id, group, elevation, s) => ({ id, label: id, provider: group, group, elevation_m: elevation, run: 'r', basis: { snow: 'model snowfall' }, hourly: s, days: addRide(s, dailyRows(s)) });
function stationObs(days) {
  const one = () => { const time = [], v = () => time.map(() => null); for (const d of days) for (let h = 0; h < 24; h++) time.push(at(d, h)); return { time, temp: time.map((t) => (+t.slice(11, 13) > 8 && +t.slice(11, 13) < 17 ? 0 : -5)), precip: time.map(() => 0), sun: time.map((t) => (+t.slice(11, 13) > 8 && +t.slice(11, 13) < 17 ? 0.6 : 0)), wind: time.map(() => 10), gust: time.map(() => 25), hs: v() }; };
  return { WFJ: one(), DAV: one() };
}
async function seed(store) {
  for (const issued of ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']) {
    const span = Array.from({ length: 8 }, (_, i) => addDays(issued, i - 2));
    const fresh = [source('ms_village', 'meteoswiss', 1200, hourly(span)), source('mn_2286', 'metno', 2286, hourly(span)), source('om_ecmwf_2286', 'openmeteo', 2286, hourly(span))];
    await saveSnapshot(store, buildSnapshot({ fresh, fetchedAt: issued + 'T07:07:00.000Z', localDate: issued }));
  }
}
const obsDays = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'];
const noSlf = { fetchObs: async () => stationObs(obsDays), fetchSlf: async () => ({ KLO2: { end_of_day_hs: {} }, KLO3: { end_of_day_hs: {} } }) };
async function tmpStore() { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bts-')); return { store: fsStore(dir), dir }; }
/** Collected SLF readings for one Zurich day, as collect.mjs saves them. */
const putSlf = (store, day, station, arr) => store.hset(CK.slf(day), station, encodeSnapshot(arr));
const rd = (at, hs) => ({ at, hs });
const entry = async (store, d) => JSON.parse((await store.hgetall(K.scores(d.slice(0, 7))))[d]);
const wfjRows = (e) => e.rows.filter((r) => r.station === 'WFJ');

async function collectedDepths(store) {
  await putSlf(store, '2026-12-20', 'KLO2', [rd('2026-12-20T22:30:00.000Z', 100)]);
  await putSlf(store, '2026-12-20', 'KLO3', [rd('2026-12-20T22:30:00.000Z', 110)]);
  await putSlf(store, '2026-12-21', 'KLO2', [rd('2026-12-21T22:30:00.000Z', 105)]);
  await putSlf(store, '2026-12-21', 'KLO3', [rd('2026-12-21T22:30:00.000Z', 118)]);
}

test('an empty snow check is filled later from the collected readings, and nothing else in the entry changes', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  await runBacktest({ store, now: NOW, ...noSlf });
  const before = await entry(store, '2026-12-21');
  assert.ok(wfjRows(before).length > 0 && wfjRows(before).every((r) => r.snow_check === null && r.fc.snow_cm != null));
  await collectedDepths(store);
  const lines = [];
  const out = await runBacktest({ store, now: NOW + 2 * 3600e3, ...noSlf, log: (l) => lines.push(l) });
  assert.equal(out.snow_filled, wfjRows(before).length);
  assert.ok(lines.some((l) => /snow/i.test(l) && l.includes(String(out.snow_filled))));
  const after = await entry(store, '2026-12-21');
  assert.deepEqual(wfjRows(after).map((r) => r.snow_check), wfjRows(after).map(() => ({ observed_cm: 6.5, by: 'SLF Madrisa and Gatschiefer' })));
  // everything but those snow checks is identical
  for (const e of [before, after]) for (const r of wfjRows(e)) r.snow_check = null;
  assert.deepEqual(after, before);
  // the summary of the same run already counts them (rows are shared with it)
  const sum = await store.readJson(K.summary);
  assert.ok(sum.sources.find((s) => s.id === 'mn_2286').by_lead.all.snow);
  await fs.rm(dir, { recursive: true });
});

test('an entry is not rewritten when nothing changed', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  await collectedDepths(store);
  await runBacktest({ store, now: NOW, ...noSlf });
  const writes = [];
  const spy = { ...store, hset: async (n, f, v) => { writes.push(n); return store.hset(n, f, v); } };
  const out = await runBacktest({ store: spy, now: NOW + 2 * 3600e3, ...noSlf });
  assert.equal(out.snow_filled, 0);
  assert.deepEqual(writes.filter((n) => n.startsWith('backtest:scores:')), []);
  await fs.rm(dir, { recursive: true });
});

test('a saved snow depth is not replaced by a collected one; collected ones fill gaps', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  await store.writeJson(K.hs, { KLO2: { '2026-12-20': 85 } });
  await collectedDepths(store);
  await runBacktest({ store, now: NOW, ...noSlf });
  const hs = await store.readJson(K.hs);
  assert.equal(hs.KLO2['2026-12-20'], 85);
  assert.equal(hs.KLO2['2026-12-21'], 105);
  assert.equal(hs.KLO3['2026-12-20'], 110);
  await fs.rm(dir, { recursive: true });
});

test('end of day is the last non-null reading of Zurich hour 23, not one from 00:00 the next day', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  await putSlf(store, '2026-12-20', 'KLO2', [rd('2026-12-20T21:50:00.000Z', 90), rd('2026-12-20T22:00:00.000Z', 100), rd('2026-12-20T22:50:00.000Z', 104), rd('2026-12-20T22:55:00.000Z', null), rd('2026-12-20T23:00:00.000Z', 999)]);
  await runBacktest({ store, now: NOW, ...noSlf });
  assert.equal((await store.readJson(K.hs)).KLO2['2026-12-20'], 104);
  await fs.rm(dir, { recursive: true });
});

test('a day with no reading in hour 23 gives no value', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  await putSlf(store, '2026-12-20', 'KLO2', [rd('2026-12-20T12:00:00.000Z', 90), rd('2026-12-20T23:00:00.000Z', 999)]);
  await runBacktest({ store, now: NOW, ...noSlf });
  assert.equal((await store.readJson(K.hs)).KLO2?.['2026-12-20'], undefined);
  await fs.rm(dir, { recursive: true });
});

test('only entries from the last 45 days are filled', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  const row = (d) => ({ id: `${d}-x`, target_date: d, source_id: 'mn_2286', source: 'mn_2286', elevation_m: 2286, lead_days: 1, station: 'WFJ', status: 'scored', fc: { snow_cm: 3, ride_score: null }, obs: { tmax_c: 0 }, snow_check: null });
  const put = async (d) => { const e = { date: d, ride_v: RIDE_VERSION, scored_at: 'then', rows: [row(d)] }; await store.hset(K.scores(d.slice(0, 7)), d, JSON.stringify(e)); await store.sadd(K.months, d.slice(0, 7)); return e; };
  const old = await put('2026-10-01'), recent = await put('2026-12-10');
  const hs = {};
  for (const st of ['KLO2', 'KLO3']) hs[st] = { '2026-09-30': 10, '2026-10-01': 20, '2026-12-09': 10, '2026-12-10': 20 };
  await store.writeJson(K.hs, hs);
  const out = await runBacktest({ store, now: NOW, ...noSlf });
  assert.equal(out.snow_filled, 1);
  assert.deepEqual(await entry(store, '2026-10-01'), old);
  const r = (await entry(store, '2026-12-10')).rows[0];
  assert.equal(r.snow_check.observed_cm, 10);
  assert.equal((await entry(store, '2026-12-10')).scored_at, recent.scored_at);
  await fs.rm(dir, { recursive: true });
});

test('a failed read of the collected readings stops the run before anything is written', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  const broken = { ...store, hget: async (n, f) => { if (n.startsWith('backtest:slf:')) throw new Error('Redis HGET failed: HTTP 503'); return store.hget(n, f); } };
  await assert.rejects(() => runBacktest({ store: broken, now: NOW, ...noSlf }), /503/);
  assert.equal(await store.readJson(K.summary), null);
  assert.equal(await store.readJson(K.hs), null);
  assert.deepEqual(await store.hgetall(K.scores('2026-12')), {});
  await fs.rm(dir, { recursive: true });
});

test('estimateStorage: the arithmetic, and the warning at exactly 60%', () => {
  const MB = 1024 * 1024;
  const per = (n) => ({ snapshots: { bytes: n * MB, days: 1 }, fc: { bytes: 0, days: 0 }, slf: { bytes: 0, days: 0 }, holfuy: { bytes: 0, days: 0 } });
  const a = estimateStorage({ perDay: { ...per(100), fc: { bytes: MB / 2, days: 20 } }, memoryBytes: 40 * MB });
  assert.deepEqual(a, { used_mb: 150, limit_mb: 250, pct: 60, warn: true });
  const b = estimateStorage({ perDay: per(100), memoryBytes: 49 * MB });
  assert.deepEqual(b, { used_mb: 149, limit_mb: 250, pct: 60, warn: true }); // 59.6% rounds to 60
  const c = estimateStorage({ perDay: per(100), memoryBytes: 40 * MB });
  assert.equal(c.used_mb, 140); assert.equal(c.pct, 56); assert.equal(c.warn, false);
  assert.equal(estimateStorage({ perDay: per(0), memoryBytes: 1.26 * MB }).used_mb, 1.3);
});

test('the run reports a storage estimate; a failed estimate read never stops the run', async () => {
  const { store, dir } = await tmpStore();
  await seed(store);
  await store.hset(CK.fc('2026-12-21'), 'a|b', 'x'.repeat(1000));
  await store.sadd(CK.fcDays, '2026-12-21');
  const out = await runBacktest({ store, now: NOW, ...noSlf });
  const s = out.summary.storage;
  assert.equal(s.limit_mb, 250);
  assert.ok(typeof s.used_mb === 'number' && s.used_mb >= 0 && s.pct >= 0 && s.warn === false);
  const lines = [];
  const broken = { ...store, hgetall: async (n) => { if (n.startsWith('backtest:fc:')) throw new Error('boom'); return store.hgetall(n); } };
  const out2 = await runBacktest({ store: broken, now: NOW + 2 * 3600e3, ...noSlf, log: (l) => lines.push(l) });
  assert.equal(out2.summary.storage, null);
  assert.match(lines.join('\n'), /storage/i);
  assert.ok(await store.readJson(K.summary));
  await fs.rm(dir, { recursive: true });
});
