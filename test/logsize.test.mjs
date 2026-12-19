import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { publicView, PAGE_TABLE_ROWS } from '../lib/accuracy.mjs';
import { backupResponse, acceptsGzip } from '../lib/backup.mjs';

const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const SOURCES = ['MeteoSwiss', 'Met.no', 'ECMWF IFS', 'DWD ICON', 'OM best', 'OM seamless'];

/** A made-up log: `days` target days, each with 6 sources x 3 leads (live), some snow_only rows and some backfilled rows. */
function makeLog(days, start = '2023-12-01') {
  const rows = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    SOURCES.forEach((source, si) => [1, 3, 7].forEach((lead) => {
      const base = { target_date: date, source_id: 's' + si, source, elevation_m: 2000, lead_days: lead, forecast_issued: addDays(date, -lead), station: 'WFJ' };
      rows.push({ ...base, id: `${date}-s${si}-L${lead}`, fc: { tmax_c: 1.5, tmin_c: -6.2, precip_mm: 2.4, snow_cm: 5, sun_pct: 40, wind_kmh: 20, gust_kmh: 45, ride_score: 62, ride_type: 'ski', ride_v: 6, ride_in: { a: 1, b: 2, c: 3, d: [1, 2, 3, 4] } }, snow_estimated: false, status: 'scored', obs: { tmax_c: 1.1, tmin_c: -7, snow_cm: 4, ride_score: 58 }, snow_check: null });
      rows.push({ ...base, id: `${date}-s${si}-L${lead}-snow`, fc: { snow_cm: 5 }, status: 'snow_only', obs: null, snow_check: null });
    }));
    rows.push({ id: `${date}-bf`, target_date: date, source_id: 'bf', source: 'OM best', lead_days: 1, backfill: true, status: 'scored', fc: {}, obs: {} });
  }
  return { schema: 2, updated_at: 'x', rows, hs_daily: { WFJ: {} }, summary: { scored_rows: rows.length } };
}
// what public/app/accuracy.mjs draws: the newest 150 rows that are not snow_only, newest day first, then source
const table = (rows) => rows.filter((r) => r.status !== 'snow_only').slice().sort((a, c) => a.target_date < c.target_date ? 1 : a.target_date > c.target_date ? -1 : (a.source < c.source ? -1 : 1)).slice(0, PAGE_TABLE_ROWS).map((r) => r.id);

test('publicView keeps the visible table exactly, for a short and a long log', () => {
  for (const days of [1, 3, 8, 40, 400]) {
    const log = makeLog(days), live = log.rows.filter((r) => !r.backfill);
    const v = publicView(log);
    assert.deepEqual(table(v.rows), table(live), `${days} days`);
    assert.ok(v.rows.every((r) => !r.backfill));
    assert.deepEqual(v.summary, log.summary);
  }
  assert.equal(PAGE_TABLE_ROWS, 150);
});

test('publicView of a long log sends a bounded number of rows and does not change the log', () => {
  const log = makeLog(400), before = JSON.stringify(log);
  const v = publicView(log);
  assert.ok(v.rows.length < 400, 'trimmed');
  assert.ok(v.rows.length <= 36 * 12, 'a handful of days only');
  assert.equal(JSON.stringify(log), before);
});

test('publicView of a short log sends every live row; an empty or backfill-only log has no rows', () => {
  const log = makeLog(2);
  assert.equal(publicView(log).rows.length, log.rows.filter((r) => !r.backfill).length);
  assert.equal(publicView({ schema: 2, rows: [{ id: 'b', target_date: '2026-01-01', backfill: true }], summary: {} }).rows.length, 0);
});

test('publicView keeps a whole day when the cut falls inside it, and works when snow_only rows are the newest', () => {
  const log = makeLog(30);
  for (let i = 0; i < 40; i++) log.rows.push({ id: 'n' + i, target_date: addDays('2024-06-01', i), source: 'Z', status: 'snow_only', fc: {} });
  const v = publicView(log);
  assert.deepEqual(table(v.rows), table(log.rows.filter((r) => !r.backfill)));
});

test('acceptsGzip parses Accept-Encoding', () => {
  assert.equal(acceptsGzip('gzip'), true);
  assert.equal(acceptsGzip('br, gzip;q=0.5'), true);
  assert.equal(acceptsGzip('GZIP'), true);
  assert.equal(acceptsGzip('gzip;q=0'), false);
  assert.equal(acceptsGzip('gzip; q=0.0, *'), false);
  assert.equal(acceptsGzip('*'), true);
  assert.equal(acceptsGzip('*;q=0'), false);
  assert.equal(acceptsGzip('identity'), false);
  assert.equal(acceptsGzip('br, deflate'), false);
  assert.equal(acceptsGzip(''), false);
  assert.equal(acceptsGzip(null), false);
});

test('backup with and without gzip gives the same log; gzip;q=0 stays plain; token rules are unchanged', async () => {
  const log = makeLog(20), store = { readJson: async () => log };
  const req = (enc, auth = 'Bearer t') => new Request('https://example.test/api/backup', { headers: { ...(auth ? { authorization: auth } : {}), ...(enc != null ? { 'accept-encoding': enc } : {}) } });
  const plain = await backupResponse(req(null), store, 't');
  assert.equal(plain.headers.get('content-encoding'), null);
  assert.equal(plain.headers.get('cache-control'), 'no-store');
  const plainLog = await plain.json();
  const gz = await backupResponse(req('gzip, deflate, br'), store, 't');
  assert.equal(gz.status, 200);
  assert.equal(gz.headers.get('content-encoding'), 'gzip');
  assert.equal(gz.headers.get('content-type'), 'application/json');
  assert.equal(gz.headers.get('vary'), 'Accept-Encoding');
  assert.equal(gz.headers.get('cache-control'), 'no-store');
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(await gz.arrayBuffer())).toString()), plainLog);
  assert.deepEqual(plainLog, log);
  const q0 = await backupResponse(req('gzip;q=0'), store, 't');
  assert.equal(q0.headers.get('content-encoding'), null);
  assert.deepEqual(await q0.json(), log);
  assert.equal((await backupResponse(req('gzip', 'Bearer wrong'), store, 't')).status, 404);
  assert.equal((await backupResponse(req('gzip', null), store, 't')).status, 404);
  assert.equal((await backupResponse(req('gzip'), { readJson: async () => null }, 't')).status, 404);
});
