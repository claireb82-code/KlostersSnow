// The past results (backtest/lib/score-past.mjs): a small hand-built out/backfill folder in a temporary directory, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { encodeSnapshot } from '../lib/snapshots.mjs';
import { addDays } from '../lib/time.mjs';
import { RIDE_VERSION } from '../lib/ride.mjs';
import { scorePast, tableOf, LAST_PAST_DAY, PERIODS } from '../backtest/lib/score-past.mjs';
import { SCORE_V } from '../backtest/lib/score-sites.mjs';

const labels = (d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, '0')}`);
const span = (from, to) => { const o = []; for (let d = from; d <= to; d = addDays(d, 1)) o.push(d); return o; };
const hourly = (dates, wind) => { const time = dates.flatMap(labels); return { time, wind: time.map(() => wind), gust: time.map(() => 30) }; };
const record = (field, D, wind, site = 'weissfluhjoch') => encodeSnapshot({
  schema: 1, field, fetched_at: `${D}T13:00:00.000Z`, local_date: D, backfilled: true,
  sources: [{ id: `x_${site}`, site, model: field.slice(field.indexOf(':') + 1), hourly: hourly([D, addDays(D, 1), addDays(D, 2)], wind) }],
});
const obsFile = (code, dates) => {
  const time = dates.flatMap(labels);
  return { station: code, source: 'MeteoSwiss', time, temp: time.map(() => -3), precip: time.map(() => 0.1), sun: time.map((l) => (+l.slice(11) >= 8 && +l.slice(11) <= 15 ? 0.5 : 0)), wind: time.map(() => 20), gust: time.map(() => 30), hs: time.map(() => null) };
};
async function folder() {
  const dir = path.join(await mkdtemp(path.join(tmpdir(), 'past-')), 'backfill');
  const put = async (rel, obj) => { await mkdir(path.dirname(path.join(dir, rel)), { recursive: true }); await writeFile(path.join(dir, rel), JSON.stringify(obj)); };
  const dates = span('2025-12-25', '2026-12-19'); // the stations also have 18 and 19 Dec: the live days
  for (const c of ['WFJ', 'DAV', 'ARO', 'KLA']) await put(`obs/${c}.json`, obsFile(c, dates));
  // last winter: ECMWF only; the days around 10 April and 10 May; the last past day and two live days
  for (const D of ['2026-01-14', '2026-01-15', '2026-04-09', '2026-04-10', '2026-05-09', '2026-05-10', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']) {
    const f = { 'openmeteo:ecmwf_ifs': record('openmeteo:ecmwf_ifs', D, 25), meteoswiss: record('meteoswiss', D, 99), 'metno:weissfluhjoch': record('metno:weissfluhjoch', D, 99) };
    if (D >= '2026-04-09') f['openmeteo:icon_seamless'] = record('openmeteo:icon_seamless', D, 22);
    await put(`fc/${D}.json`, f);
  }
  await put('slf/PAR2.json', { station: 'PAR2', kind: 'imis', readings: [{ at: '2026-12-14T03:30:00.000Z', hs: 87, temp: -6 }] });
  await put('state.json', { calls: [] });
  return dir;
}
const listing = async (dir) => {
  const out = {};
  for (const sub of await readdir(dir)) {
    const p = path.join(dir, sub);
    if ((await stat(p)).isDirectory()) for (const f of await readdir(p)) out[`${sub}/${f}`] = (await readFile(path.join(p, f))).toString();
    else out[sub] = (await readFile(p)).toString();
  }
  return out;
};
const NOW = '2026-12-18T20:00:00.000Z';

test('periods: which days go where; live days never; only the Open-Meteo models', async () => {
  const dir = await folder();
  const r = await scorePast({ dir, nowIso: NOW });
  assert.equal(r.schema, 1); assert.equal(r.kind, 'rebuilt'); assert.equal(r.made_at, NOW);
  assert.equal(r.ride_version, RIDE_VERSION); assert.equal(r.score_v, SCORE_V);
  assert.deepEqual(Object.keys(r.periods), ['season', 'year', 'ecmwf_winter']);
  assert.equal(LAST_PAST_DAY, '2026-12-17');
  const p = r.periods;
  for (const x of Object.values(p)) { assert.equal(x.kind, 'rebuilt'); assert.equal(x.updated_at, NOW); }
  assert.equal(p.year.last_day, '2026-12-17'); // 18 and 19 December have stations and forecasts but are live days
  assert.equal(p.year.first_day, '2026-04-03');
  assert.equal(p.season.first_day, '2026-04-03'); // April is a season month
  assert.ok(p.season.days > 0 && p.season.days < p.year.days); // May to October days are only in the year
  assert.equal(p.ecmwf_winter.first_day, '2025-12-25'); assert.equal(p.ecmwf_winter.last_day, '2026-04-02');
  assert.equal(p.season.days, 28 + 30 + 17); // 3 to 30 April, November, 1 to 17 December
  assert.equal(p.year.days, 28 + 31 + 30 + 31 + 31 + 30 + 31 + 30 + 17); // 3 April to 17 December
  assert.equal(p.ecmwf_winter.days, 7 + 31 + 28 + 31 + 2); // 25 December to 2 April
});

test('only the Open-Meteo fields count: no MeteoSwiss, no Met.no, and the forecasts list says so', async () => {
  const dir = await folder();
  const r = await scorePast({ dir, nowIso: NOW });
  assert.deepEqual(Object.keys(r.forecasts).sort(), ['ecmwf_ifs', 'icon_seamless']);
  assert.deepEqual(r.forecasts.ecmwf_ifs, { days: 8, first: '2026-01-14', last: '2026-12-17' }); // the two live days are not counted
  assert.deepEqual(r.forecasts.icon_seamless, { days: 6, first: '2026-04-09', last: '2026-12-17' });
  const wfj = r.periods.year.sites.weissfluhjoch;
  const fids = new Set(Object.values(wfj.weather).flatMap((w) => Object.values(w.by_lead).flatMap((c) => Object.keys(c.rows))));
  assert.deepEqual([...fids].sort(), ['ecmwf_ifs', 'icon_seamless']);
});

test('the numbers: 25 km/h forecast against 20 measured is 5 off, ICON at 22 is 2 off', async () => {
  const r = await scorePast({ dir: await folder(), nowIso: NOW });
  const c = r.periods.year.sites.weissfluhjoch.weather.wind.by_lead[1];
  assert.equal(c.rows.ecmwf_ifs.mae, 5); assert.equal(c.rows.ecmwf_ifs.bias, 5);
  assert.equal(c.rows.icon_seamless.mae, 2); assert.equal(c.rows.icon_seamless.bias, 2);
  assert.equal(c.verdict, 'few'); // a handful of days
  const w = r.periods.ecmwf_winter.sites.weissfluhjoch.weather.wind.by_lead[1];
  assert.deepEqual(Object.keys(w.rows), ['ecmwf_ifs']); // last winter: ECMWF only
});

test('no Holfuy in the past results: the three Holfuy sites have no wind', async () => {
  const r = await scorePast({ dir: await folder(), nowIso: NOW });
  for (const id of ['gotschna', 'madrisa', 'jakobshorn']) for (const p of Object.values(r.periods)) assert.equal(p.sites[id]?.weather?.wind, undefined, id);
  assert.ok(r.periods.year.sites.weissfluhjoch.weather.wind);
});

test('readings_to: the last day of the SLF and MeteoSwiss files', async () => {
  const r = await scorePast({ dir: await folder(), nowIso: NOW });
  assert.deepEqual(r.readings_to, { slf: '2026-12-14', meteoswiss: '2026-12-19' });
});

test('the folder is only read, never changed', async () => {
  const dir = await folder();
  const before = await listing(dir);
  await scorePast({ dir, nowIso: NOW });
  assert.deepEqual(await listing(dir), before);
});

test('a half-finished download: a missing folder or missing files is just less data', async () => {
  const empty = await scorePast({ dir: path.join(await mkdtemp(path.join(tmpdir(), 'past-')), 'none'), nowIso: NOW });
  assert.deepEqual(empty.forecasts, {}); assert.deepEqual(empty.readings_to, { slf: null, meteoswiss: null });
  for (const p of Object.values(empty.periods)) { assert.equal(p.days, 0); assert.deepEqual(p.sites, {}); }
  const dir = await folder();
  // forecasts without any station file, then station files without forecasts
  const bare = path.join(await mkdtemp(path.join(tmpdir(), 'past-')), 'backfill');
  await mkdir(path.join(bare, 'fc'), { recursive: true });
  await writeFile(path.join(bare, 'fc', '2026-04-10.json'), await readFile(path.join(dir, 'fc', '2026-04-10.json')));
  const noObs = await scorePast({ dir: bare, nowIso: NOW });
  assert.equal(noObs.periods.year.days, 0); assert.equal(noObs.forecasts.ecmwf_ifs.days, 1);
});

test('the table lists days and the verdict at one day ahead', async () => {
  const r = await scorePast({ dir: await folder(), nowIso: NOW });
  const lines = tableOf(r);
  assert.match(lines[0], /^site\tperiod\tdays\twind\ttemp\tsnow\tsun$/);
  const row = lines.find((l) => l.startsWith('weissfluhjoch\tyear\t'));
  assert.ok(row); assert.equal(row.split('\t')[2], String(r.periods.year.sites.weissfluhjoch.days)); assert.equal(row.split('\t')[3], 'few');
  assert.ok(PERIODS.season.only('2026-04-10') && !PERIODS.season.only('2026-05-10'));
});
