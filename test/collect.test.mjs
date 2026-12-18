import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fsStore } from '../lib/store.mjs';
import { decodeSnapshot } from '../lib/snapshots.mjs';
import { dailyRows } from '../lib/series.mjs';
import { HOURLY } from '../lib/openmeteo.mjs';
import { SITES, MS_POINTS, HOLFUY_ON } from '../backtest/lib/sites.mjs';
import { CK, FC_FIELDS, compactHourly, collect, collectIfDue, saveSlf, saveHolfuy, holfuyIfDue, fetchOpenMeteoSites } from '../backtest/lib/collect.mjs';

const NOW = Date.parse('2026-12-18T10:00:00Z'); // 11:00 in Zurich
const DAY = '2026-12-18';
const tmp = async () => fsStore(await mkdtemp(path.join(tmpdir(), 'collect-')));
const hours = Array.from({ length: 30 }, (_, i) => `2026-12-${i < 24 ? 18 : 19}T${String(i % 24).padStart(2, '0')}`);
const series = (n = 30) => {
  const time = hours.slice(0, n);
  const col = (f) => time.map((_, i) => f(i));
  return { time, temp: col((i) => -5 + i / 3), precip: col(() => 0.123456), snow: col(() => 0.2), sun: col(() => 0.55555), wind: col(() => 12.3456), gust: col(() => 30), freeze: col(() => 1800.456) };
};
const msSource = (p) => ({ id: p.id, label: p.label, elevation_m: p.elevation_m, run: '2026-12-18 09:00 UTC', basis: { snow: 'model', sun: 'sunshine' }, hourly: series() });
const fakes = (over = {}) => ({
  meteoswiss: async (points) => points.map(msSource),
  openmeteo: async (models) => SITES.map(() => rawHourly(models, false)),
  metno: async (site) => [{ id: `mn_${site.elevation_m}`, label: `Met.no ${site.id}`, elevation_m: site.elevation_m, run: '2026-12-18 09:30 UTC', basis: { snow: 'est', sun: 'cloud' }, hourly: series() }],
  slf: async () => ({ readings: { PAR2: [reading('2026-12-18T09:00:00.000Z', { hs: 50, temp: -3 })], WFJ2: [] }, failed: [] }),
  ...over,
});
const reading = (at, v) => ({ at, day: at.slice(0, 10), hs: null, temp: null, wind: null, ...v });

/** An Open-Meteo `hourly` object for one location. `single`: the column names the API uses when one model is asked for. */
function rawHourly(models, single, ids = {}) {
  const time = hours.map((h) => h + ':00');
  const h = { time };
  for (const m of models) for (const v of HOURLY) h[single ? v : `${v}_${m}`] = time.map((_, i) => (v === 'sunshine_duration' ? 1800 : v === 'temperature_2m' ? -4 + i / 4 : 1)); // eslint-disable-line
  return h;
}
const omAnswer = (models, single) => SITES.map(() => ({ hourly: rawHourly(models, single) }));
const jsonRes = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
async function withFetch(handler, fn) {
  const real = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return handler(String(url)); };
  try { return { result: await fn(), urls }; } finally { globalThis.fetch = real; }
}
/** A store that records every write and the calls that were counted. */
function spy(store) {
  const log = { writes: [], reads: 0 };
  const w = (op) => async (name, ...a) => { log.writes.push({ op, name }); return store[op](name, ...a); };
  return { log, store: { ...store, hset: w('hset'), hsetnx: w('hsetnx'), sadd: w('sadd'), writeJson: w('writeJson') } };
}

test('FC_FIELDS lists the 13 fields', () => {
  assert.equal(FC_FIELDS.length, 13);
  assert.equal(FC_FIELDS[0], 'meteoswiss');
  assert.ok(FC_FIELDS.includes('openmeteo:meteoswiss_icon_ch1') && FC_FIELDS.includes('openmeteo:ecmwf_ifs'));
  assert.equal(FC_FIELDS.filter((f) => f.startsWith('metno:')).length, 8);
});

test('collect saves all 13 fields, decodable, and lists the day', async () => {
  const store = await tmp();
  const r = await collect({ store, now: NOW, fetchers: fakes() });
  assert.equal(r.day, DAY);
  assert.deepEqual([...r.saved].sort(), [...FC_FIELDS].sort());
  assert.deepEqual(r.already, []);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.slf, { stations: 1, days: 1, failed: [] });
  assert.deepEqual((await store.hkeys(CK.fc(DAY))).sort(), [...FC_FIELDS].sort());
  assert.deepEqual(await store.smembers(CK.fcDays), [DAY]);
  const ms = decodeSnapshot(await store.hget(CK.fc(DAY), 'meteoswiss'));
  assert.equal(ms.schema, 1); assert.equal(ms.field, 'meteoswiss'); assert.equal(ms.local_date, DAY);
  assert.match(ms.fetched_at, /^\d{4}-\d\d-\d\dT/);
  assert.equal(ms.sources.length, MS_POINTS.length);
  assert.equal(ms.sources[0].site, null); assert.equal(ms.sources[0].model_run, '2026-12-18 09:00 UTC');
  const om = decodeSnapshot(await store.hget(CK.fc(DAY), 'openmeteo:icon_seamless'));
  assert.equal(om.sources.length, 8);
  assert.equal(om.sources[0].model, 'icon_seamless'); assert.equal(om.sources[0].site, SITES[0].id); assert.equal(om.sources[0].model_run, null);
  const mn = decodeSnapshot(await store.hget(CK.fc(DAY), 'metno:davos'));
  assert.equal(mn.sources[0].site, 'davos'); assert.equal(mn.sources[0].model_run, '2026-12-18 09:30 UTC');
});

test('a second run fetches and changes nothing', async () => {
  const store = await tmp();
  await collect({ store, now: NOW, fetchers: fakes() });
  const before = await store.hgetall(CK.fc(DAY));
  let calls = 0;
  const count = (f) => async (...a) => { calls++; return f(...a); };
  const f = fakes(); const fc = { ...f, meteoswiss: count(f.meteoswiss), openmeteo: count(f.openmeteo), metno: count(f.metno) };
  const r = await collect({ store, now: NOW, fetchers: fc });
  assert.equal(calls, 0);
  assert.deepEqual(r.saved, []);
  assert.equal(r.already.length, 13);
  assert.deepEqual(await store.hgetall(CK.fc(DAY)), before);
});

test('only the missing field is fetched again, and Open-Meteo only for missing models', async () => {
  const store = await tmp();
  const f = fakes({ metno: async (site) => { if (site.id === 'pischa') throw new Error('boom'); return fakes().metno(site); },
    openmeteo: async (models) => SITES.map((_, i) => { const h = rawHourly(models, false); if (i === 0) h.temperature_2m_ecmwf_ifs = h.temperature_2m_ecmwf_ifs.map(() => null); return h; }) });
  const r1 = await collect({ store, now: NOW, fetchers: f });
  assert.deepEqual(r1.missing.map((m) => m.field).sort(), ['metno:pischa', 'openmeteo:ecmwf_ifs'].sort());
  assert.match(r1.missing.find((m) => m.field === 'metno:pischa').error, /boom/);
  assert.match(r1.missing.find((m) => m.field === 'openmeteo:ecmwf_ifs').error, /no data/);
  assert.equal(r1.saved.length, 11);
  const asked = { om: [], mn: [], ms: 0 };
  const f2 = fakes({ meteoswiss: async (p) => { asked.ms++; return fakes().meteoswiss(p); }, metno: async (s) => { asked.mn.push(s.id); return fakes().metno(s); }, openmeteo: async (m) => { asked.om.push(m); return fakes().openmeteo(m); } });
  const r2 = await collect({ store, now: NOW, fetchers: f2 });
  assert.deepEqual(asked, { om: [['ecmwf_ifs']], mn: ['pischa'], ms: 0 });
  assert.deepEqual(r2.saved.sort(), ['metno:pischa', 'openmeteo:ecmwf_ifs']);
  assert.equal(r2.already.length, 11); assert.deepEqual(r2.missing, []);
});

test('a hanging source is reported missing and the rest stay saved', async () => {
  const store = await tmp();
  const never = () => new Promise(() => {});
  const r = await collect({ store, now: NOW, timeoutMs: 1000, fetchers: fakes({ openmeteo: never }) });
  assert.equal(r.saved.length, 9);
  assert.equal(r.missing.length, 4);
  assert.ok(r.missing.every((m) => m.field.startsWith('openmeteo:') && /timed out/.test(m.error)));
  // Met.no hangs on the last site: those before it stay
  const store2 = await tmp();
  const last = SITES[SITES.length - 1].id;
  const r2 = await collect({ store: store2, now: NOW, timeoutMs: 1000, fetchers: fakes({ metno: (s) => (s.id === last ? never() : fakes().metno(s)) }) });
  assert.deepEqual(r2.missing.map((m) => m.field), [`metno:${last}`]);
  assert.equal(r2.saved.length, 12);
});

test('MeteoSwiss is saved only when every point has hours', async () => {
  const store = await tmp();
  const r = await collect({ store, now: NOW, fetchers: fakes({ meteoswiss: async (p) => p.map((x, i) => ({ ...msSource(x), hourly: series(i === 2 ? 0 : 30) })) }) });
  assert.ok(r.missing.some((m) => m.field === 'meteoswiss'));
  assert.ok(!(await store.hkeys(CK.fc(DAY))).includes('meteoswiss'));
});

test('a failed read of the day writes nothing and fetches nothing', async () => {
  const { store, log } = spy(await tmp());
  let fetched = 0;
  const f = fakes(); const fc = { meteoswiss: (...a) => { fetched++; return f.meteoswiss(...a); }, openmeteo: f.openmeteo, metno: f.metno, slf: f.slf };
  await assert.rejects(collect({ store: { ...store, hkeys: async () => { throw new Error('redis down'); } }, now: NOW, fetchers: fc }), /redis down/);
  assert.equal(fetched, 0);
  assert.deepEqual(log.writes, []);
});

test('a failed SLF read writes nothing; forecasts still save, and the reverse', async () => {
  const base = await tmp();
  const { store, log } = spy(base);
  await assert.rejects(saveSlf({ store: { ...store, hgetall: async () => { throw new Error('read failed'); } }, fetch: fakes().slf }), /read failed/);
  assert.deepEqual(log.writes, []);
  const r = await collect({ store: { ...store, hgetall: async (n) => { if (n.startsWith('backtest:slf:')) throw new Error('read failed'); return store.hgetall(n); } }, now: NOW, fetchers: fakes() });
  assert.match(r.slf.error, /read failed/);
  assert.equal(r.saved.length, 13);
  const r2 = await collect({ store: await tmp(), now: NOW, fetchers: fakes({ slf: async () => { throw new Error('slf down'); } }) });
  assert.match(r2.slf.error, /slf down/); assert.equal(r2.saved.length, 13);
});

test('a day is never left with forecasts but not listed', async () => {
  const base = await tmp();
  let n = 0;
  const flaky = { ...base, sadd: async (...a) => { if (n++ === 0) throw new Error('redis down'); return base.sadd(...a); } };
  const r = await collect({ store: flaky, now: NOW, fetchers: fakes() });
  assert.equal(r.missing.length, 1); // only the field whose listing failed; the next run fetches it again
  assert.ok(!(await base.hkeys(CK.fc(DAY))).includes(r.missing[0].field));
  assert.deepEqual(await base.smembers(CK.fcDays), [DAY]);
});

test('only backtest: keys are written',async () => {
  const { store, log } = spy(await tmp());
  await collect({ store, now: NOW, fetchers: fakes() });
  await saveHolfuy({ store, fetch: async () => [{ station: '376', at: '2026-12-18T09:00:00.000Z', day: DAY, wind: 5, temp: -2 }] });
  assert.ok(log.writes.length > 13);
  assert.ok(log.writes.every((w) => w.name.startsWith('backtest:')), JSON.stringify(log.writes.filter((w) => !w.name.startsWith('backtest:'))));
});

test('Open-Meteo: one request for 8 sites; one-model answers have unsuffixed columns', async () => {
  const models = ['meteoswiss_icon_ch1', 'icon_seamless'];
  const { result, urls } = await withFetch(() => jsonRes(omAnswer(models, false)), () => fetchOpenMeteoSites(models));
  assert.equal(urls.length, 1);
  const q = new URL(urls[0]).searchParams;
  assert.equal(new URL(urls[0]).host, 'api.open-meteo.com');
  assert.equal(q.get('latitude'), SITES.map((s) => s.lat).join(','));
  assert.equal(q.get('longitude'), SITES.map((s) => s.lon).join(','));
  assert.equal(q.get('elevation'), SITES.map((s) => s.elevation_m).join(','));
  assert.equal(q.get('models'), models.join(','));
  assert.equal(q.get('hourly'), HOURLY.join(','));
  assert.equal(q.get('timezone'), 'Europe/Zurich'); assert.equal(q.get('forecast_days'), '16'); assert.equal(q.get('past_days'), '2'); assert.equal(q.get('wind_speed_unit'), 'kmh');
  assert.equal(result.length, 8);
  assert.ok(result[0]['temperature_2m_icon_seamless']);
  // one model: columns without the suffix come back suffixed
  const one = await withFetch(() => jsonRes(omAnswer(['ecmwf_ifs'], true)), () => fetchOpenMeteoSites(['ecmwf_ifs']));
  assert.ok(one.result[3]['temperature_2m_ecmwf_ifs']); assert.ok(one.result[3]['wind_gusts_10m_ecmwf_ifs']);
  assert.equal(one.result[3].time.length, hours.length);
  // wrong number of answers throws
  await assert.rejects(withFetch(() => jsonRes(omAnswer(models, false).slice(0, 7)), () => fetchOpenMeteoSites(models)), /8/);
});

test('collect through the real Open-Meteo fetcher with a one-model request', async () => {
  const store = await tmp();
  const f = fakes(); delete f.openmeteo;
  for (const m of FC_FIELDS.filter((x) => x.startsWith('openmeteo:') && x !== 'openmeteo:ecmwf_ifs')) await store.hsetnx(CK.fc(DAY), m, 'x');
  const { result } = await withFetch(() => jsonRes(omAnswer(['ecmwf_ifs'], true)), () => collect({ store, now: NOW, fetchers: f }));
  assert.ok(result.saved.includes('openmeteo:ecmwf_ifs'), JSON.stringify(result.missing));
});

test('a model missing at one site is not saved', async () => {
  const store = await tmp();
  const r = await collect({ store, now: NOW, fetchers: fakes({ openmeteo: async (models) => SITES.map((s, i) => { const h = rawHourly(models, false); if (i === 4) for (const k of Object.keys(h)) if (k.endsWith('_ecmwf_ifs')) h[k] = h[k].map(() => null); return h; }) }) });
  assert.deepEqual(r.missing.map((m) => m.field), ['openmeteo:ecmwf_ifs']);
  assert.ok(!(await store.hkeys(CK.fc(DAY))).includes('openmeteo:ecmwf_ifs'));
  assert.equal(r.saved.length, 12);
});

test('compactHourly drops all-null hours and rounds', () => {
  const h = { time: ['a', 'b', 'c'], temp: [1.23456, null, 2], precip: [0.12345, null, null], snow: [null, null, null], sun: [0.55555, null, 1], wind: [1.999, null, null], gust: [null, null, 3.14159], freeze: [1500.5678, null, null] };
  const c = compactHourly(h);
  assert.deepEqual(c.time, ['a', 'c']);
  assert.deepEqual(c.temp, [1.23, 2]); assert.deepEqual(c.precip, [0.12, null]); assert.deepEqual(c.sun, [0.556, 1]);
  assert.deepEqual(c.snow, [null, null]); // all-null fields are kept
  assert.deepEqual(c.gust, [null, 3.14]); assert.deepEqual(c.freeze, [1500.57, null]);
});

test('dailyRows works on a decoded record', async () => {
  const store = await tmp();
  await collect({ store, now: NOW, fetchers: fakes() });
  const rec = decodeSnapshot(await store.hget(CK.fc(DAY), 'metno:gotschna'));
  const rows = dailyRows(rec.sources[0].hourly);
  assert.equal(rows[0].date, DAY); assert.equal(rows[0].hours, 24);
  assert.ok(rows[0].tmax_c != null);
});

test('SLF: new readings are added, nulls never overwrite, two Zurich days are split', async () => {
  const store = await tmp();
  const slf1 = async () => ({ readings: { PAR2: [reading('2026-12-18T09:00:00.000Z', { hs: 50, temp: -3 })], KLO1: [] }, failed: [] });
  assert.deepEqual(await saveSlf({ store, fetch: slf1 }), { stations: 1, days: 1, failed: [] });
  const slf2 = async () => ({ readings: { PAR2: [
    reading('2026-12-18T09:00:00.000Z', { hs: null, temp: -4, wind: 7 }), // null hs keeps 50; temp updated; wind added
    reading('2026-12-18T09:30:00.000Z', { hs: 51 }),
    reading('2026-12-18T23:30:00.000Z', { hs: 52, day: '2026-12-19' }), // 00:30 on the 19th in Zurich
  ] }, failed: [{ station: 'X', error: 'e' }] });
  const r = await saveSlf({ store, fetch: slf2 });
  assert.deepEqual(r, { stations: 1, days: 2, failed: [{ station: 'X', error: 'e' }] });
  const d18 = decodeSnapshot((await store.hgetall(CK.slf('2026-12-18'))).PAR2);
  assert.deepEqual(d18.map((x) => x.at), ['2026-12-18T09:00:00.000Z', '2026-12-18T09:30:00.000Z']);
  assert.equal(d18[0].hs, 50); assert.equal(d18[0].temp, -4); assert.equal(d18[0].wind, 7); assert.ok(!('day' in d18[0]));
  const d19 = decodeSnapshot((await store.hgetall(CK.slf('2026-12-19'))).PAR2);
  assert.equal(d19.length, 1); assert.equal(d19[0].hs, 52);
  // nothing changed: nothing written
  const { store: s2, log } = spy(store);
  await saveSlf({ store: s2, fetch: slf2 });
  assert.deepEqual(log.writes, []);
});

test('Holfuy: readings saved once, duplicates ignored, counts returned', async () => {
  const store = await tmp();
  const rs = [{ station: '376', at: '2026-12-18T09:00:00.000Z', day: DAY, wind: 5, gust: 9, wind_min: 2, dir: 270, temp: -2 }, { station: '1572', at: '2026-12-18T09:00:00.000Z', day: DAY, wind: 8, temp: -4 }];
  assert.deepEqual(await saveHolfuy({ store, fetch: async () => rs }), { readings: 2, added: 2 });
  assert.deepEqual(await saveHolfuy({ store, fetch: async () => [...rs, { ...rs[0], at: '2026-12-18T09:15:00.000Z', wind: 6 }] }), { readings: 3, added: 1 });
  const h = await store.hgetall(CK.holfuy(DAY));
  assert.deepEqual(Object.keys(h).sort(), ['1572|2026-12-18T09:00:00.000Z', '376|2026-12-18T09:00:00.000Z', '376|2026-12-18T09:15:00.000Z']);
  assert.deepEqual(JSON.parse(h['376|2026-12-18T09:00:00.000Z']), { wind: 5, gust: 9, wind_min: 2, dir: 270, temp: -2 });
});

test('locks give busy', async () => {
  const store = await tmp();
  const locked = { ...store, tryLock: async () => false };
  assert.deepEqual(await collectIfDue({ store: locked, now: NOW, fetchers: fakes() }), { state: 'busy' });
  assert.deepEqual(await holfuyIfDue({ store: locked, fetch: async () => [] }), { state: 'busy' });
  const seen = [];
  const free = { ...store, tryLock: async (n, s) => { seen.push([n, s]); return true; } };
  const c = await collectIfDue({ store: free, now: NOW, fetchers: fakes() });
  assert.equal(c.state, 'done'); assert.equal(c.saved.length, 13);
  const h = await holfuyIfDue({ store: free, fetch: async () => [] });
  assert.deepEqual(h, { state: 'done', readings: 0, added: 0 });
  assert.deepEqual(seen, [['backtest:collect_lock', 600], ['backtest:holfuy_lock', 120]]);
});

test('vercel.json functions match each file\'s maxDuration, and the schedules point at the routes', async () => {
  const cfg = JSON.parse(readFileSync(new URL('../backtest/vercel.json', import.meta.url), 'utf8'));
  for (const f of ['refresh', 'collect', 'holfuy']) {
    const mod = await import(`../backtest/api/${f}.js`);
    assert.equal(cfg.functions[`api/${f}.js`].maxDuration, mod.config.maxDuration, f);
  }
  assert.equal(cfg.functions['api/collect.js'].maxDuration, 300);
  assert.equal(cfg.functions['api/holfuy.js'].maxDuration, 30);
  assert.equal(cfg.functions['api/refresh.js'].maxDuration, 300);
  assert.equal(cfg.schedules.collect.schedule, '37 0,12 * * *'); assert.equal(cfg.schedules.collect.path, '/api/collect');
  assert.equal(cfg.schedules.holfuy.schedule, '*/15 7-16 * * *'); assert.equal(cfg.schedules.holfuy.path, '/api/holfuy');
  for (const s of Object.values(cfg.schedules)) { assert.equal(s.timezone, 'Europe/Zurich'); assert.equal(s.requestMethod, 'GET'); }
});

test('while Holfuy is switched off, its endpoint asks them nothing', async () => {
  if (HOLFUY_ON) return;
  const { GET } = await import('../backtest/api/holfuy.js');
  const { result, urls } = await withFetch(() => { throw new Error('must not be called'); }, GET);
  assert.deepEqual(await result.json(), { ok: true, state: 'off' });
  assert.deepEqual(urls, []);
});
