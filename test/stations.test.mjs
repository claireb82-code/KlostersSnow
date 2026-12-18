import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchHolfuy, fetchSlf } from '../backtest/lib/stations.mjs';
import { SITES, MS_POINTS, HOLFUY, SLF_IMIS, SLF_MANUAL } from '../backtest/lib/sites.mjs';
import { POINTS } from '../lib/meteoswiss.mjs';

/** Replace fetch with a stub (url -> { status, body }); returns the list of requested urls. Restored by the caller. */
function stub(handler) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const { status = 200, body } = handler(String(url));
    return { ok: status < 400, status, statusText: 'x', json: async () => body };
  };
  return calls;
}
const real = globalThis.fetch;
const restore = () => { globalThis.fetch = real; };

test('Holfuy: parses readings, skips odd entries, one request only', async () => {
  const calls = stub(() => ({ body: { data: [
    { stationId: 376, altitude: 2280, dateTime: '2026-12-18T12:00:00+00:00', wind: { speed: 29, gust: 44, speedMin: 10, direction: 198 }, temperature: 1.4 },
    { stationId: 1668, dateTime: '2026-12-18T23:30:00+00:00', temperature: -3 },
    { stationId: 999, dateTime: '2026-12-18T12:00:00+00:00', temperature: 1 },
    { stationId: 1572, dateTime: 'nonsense', temperature: 1 },
    { stationId: 1572, dateTime: '2026-12-18T12:00:00+00:00' },
  ] } }));
  try {
    const r = await fetchHolfuy();
    assert.equal(calls.length, 1);
    assert.match(calls[0], /api\.holfuy\.com\/\?s=376,1668,1572&info/);
    assert.deepEqual(r[0], { station: '376', at: '2026-12-18T12:00:00.000Z', day: '2026-12-18', wind: 29, gust: 44, wind_min: 10, dir: 198, temp: 1.4 });
    assert.equal(r.length, 2);
    assert.deepEqual(r[1], { station: '1668', at: '2026-12-18T23:30:00.000Z', day: '2026-12-19', wind: null, gust: null, wind_min: null, dir: null, temp: -3 });
  } finally { restore(); }
});

test('Holfuy: never retries, and bad answers throw', async () => {
  let calls = stub(() => ({ status: 500, body: {} }));
  try {
    await assert.rejects(fetchHolfuy());
    assert.equal(calls.length, 1);
    calls = stub(() => ({ body: { data: 'no' } }));
    await assert.rejects(fetchHolfuy(), /data/);
  } finally { restore(); }
});

const imis = (code, at, extra = {}) => ({ station_code: code, measure_date: at, HS: 67.78, TA_30MIN_MEAN: 1.44, RH_30MIN_MEAN: 53.19, RSWR_30MIN_MEAN: 353.7, VW_30MIN_MEAN: 3.227, VW_30MIN_MAX: 5.749, DW_30MIN_MEAN: 220.7, ...extra });

test('SLF: converts wind to km/h, rounds, picks the Zurich day, parses manual sites', async () => {
  const calls = stub((url) => {
    if (url.includes('/study-plot/')) return { body: [{ station_code: '5KK0', measure_date: '2026-12-18T06:00:00Z', HS: 36.0, HN_1D: 0.0, HNW_1D: null }] };
    if (url.includes('/KLO2/')) return { body: [
      imis('KLO2', '2026-12-17T12:30:00Z'),
      imis('KLO2', '2026-12-17T23:30:00Z', { HS: null, VW_30MIN_MEAN: null }), // 00:30 Zurich winter = next day
      imis('KLO2', '2026-06-30T22:30:00Z'), // 00:30 Zurich summer = next day
      imis('KLO2', '2026-06-30T21:30:00Z'), // 23:30 Zurich summer = same day
    ] };
    return { body: [] };
  });
  try {
    const { readings, failed } = await fetchSlf();
    assert.equal(calls.length, SLF_IMIS.length + SLF_MANUAL.length);
    assert.ok(calls.includes('https://measurement-api.slf.ch/public/api/imis/station/KLO2/measurements'));
    assert.ok(calls.includes('https://measurement-api.slf.ch/public/api/study-plot/station/5KK0/measurements'));
    assert.deepEqual(failed, []);
    const k = readings.KLO2;
    assert.deepEqual(k[0], { at: '2026-12-17T12:30:00.000Z', day: '2026-12-17', hs: 67.8, temp: 1.4, rh: 53.2, rswr: 353.7, wind: 11.6, gust: 20.7, dir: 220.7 });
    assert.equal(k[1].day, '2026-12-18');
    assert.equal(k[1].hs, null);
    assert.equal(k[1].wind, null);
    assert.equal(k[2].day, '2026-07-01');
    assert.equal(k[3].day, '2026-06-30');
    assert.deepEqual(readings['5KK0'], [{ at: '2026-12-18T06:00:00.000Z', day: '2026-12-18', hs: 36, hn: 0, hnw: null }]);
  } finally { restore(); }
});

test('SLF: one failing station is reported, all failing throws', async () => {
  stub((url) => (url.includes('/DAV1/') ? { status: 404, body: {} } : { body: [] }));
  try {
    const { readings, failed } = await fetchSlf();
    assert.equal(failed.length, 1);
    assert.equal(failed[0].station, 'DAV1');
    assert.ok(failed[0].error);
    assert.ok(!('DAV1' in readings));
    assert.ok('KLO2' in readings);
    stub(() => ({ status: 404, body: {} }));
    await assert.rejects(fetchSlf());
  } finally { restore(); }
});

test('sites are consistent', () => {
  assert.equal(SITES.length, 8);
  assert.deepEqual(SITES.map((s) => s.id), ['gotschna', 'weissfluhjoch', 'madrisa', 'jakobshorn', 'pischa', 'rinerhorn', 'davos', 'klosters']);
  assert.equal(new Set(SITES.map((s) => s.id)).size, 8);
  const msIds = new Set(MS_POINTS.map((p) => p.id));
  const holfuy = new Set(HOLFUY.map((h) => h.id));
  const slf = new Set([...SLF_IMIS, ...SLF_MANUAL]);
  for (const s of SITES) {
    if (s.ms_point) assert.ok(msIds.has(s.ms_point.id), s.id);
    if (s.wind?.kind === 'holfuy') assert.ok(holfuy.has(s.wind.code), s.id);
    if (s.wind?.kind === 'slf') assert.ok(slf.has(s.wind.code), s.id);
    for (const c of s.snow) assert.ok(slf.has(c), `${s.id} ${c}`);
    for (const v of [s.lat, s.lon]) assert.ok(String(v).split('.')[1].length <= 4, `${s.id} ${v}`);
  }
  for (const p of MS_POINTS) {
    const q = POINTS.find((x) => x.id === p.id);
    if (q) assert.deepEqual(p, q);
  }
  assert.equal(MS_POINTS.length, 6);
  for (const h of HOLFUY) assert.equal(h.url, `https://holfuy.com/en/weather/${h.id}`);
});
