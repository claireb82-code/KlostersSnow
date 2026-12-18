import test from 'node:test';
import assert from 'node:assert/strict';
import { dangerKey } from '../lib/slf.mjs';

const r = (level, elevation = null, period = 'all_day') => ({ level, period, elevation });

test('the same danger ratings give the same key, in any order', () => {
  assert.equal(dangerKey([r('considerable')]), dangerKey([r('considerable')]));
  assert.equal(dangerKey([r('moderate', { upperBound: '2200' }), r('considerable', { lowerBound: '2200' })]),
    dangerKey([r('considerable', { lowerBound: '2200' }), r('moderate', { upperBound: '2200' })]));
});

test('a different level, height band or time of day gives a different key', () => {
  assert.notEqual(dangerKey([r('considerable')]), dangerKey([r('moderate')]));
  assert.notEqual(dangerKey([r('considerable')]), dangerKey([r('considerable', { lowerBound: '2200' })]));
  assert.notEqual(dangerKey([r('considerable')]), dangerKey([r('considerable', null, 'later')]));
  assert.equal(dangerKey(undefined), '');
});

/* fetchStations: the live feed (24 hours) and the old station files (stopped 14 Dec 2026), merged. */
import { fetchStations } from '../lib/slf.mjs';

const CSV_HEAD = 'station_code,measure_date,hyear,TA,VW,VWX,DW,RH,DWSD,HS\n';
const csv = (code, rows) => CSV_HEAD + rows.map(([t, hs]) => `${code},${t}+00:00,2027,0,0,0,0,0,0,${hs}`).join('\n') + '\n';
async function withFetch(handler, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => handler(String(url));
  try { return await fn(); } finally { globalThis.fetch = real; }
}
const fileRows = [['2026-12-13 22:30:00', 79.4], ['2026-12-14 03:30:00', 79.6]];
const liveRows = [{ measure_date: '2026-12-17T22:30:00Z', HS: 67.44 }, { measure_date: '2026-12-18T13:30:00Z', HS: 73 }];

test('the live feed gives the latest depth, and both give end-of-day depths', async () => {
  const r = await withFetch((url) => url.includes('measurement-api')
    ? new Response(JSON.stringify(liveRows), { status: 200, headers: { 'content-type': 'application/json' } })
    : new Response(csv(url.match(/(KLO\d)\.csv/)[1], fileRows), { status: 200 }), fetchStations);
  assert.deepEqual(r.KLO2.latest, { at: '2026-12-18T13:30:00.000Z', hs_cm: 73, source: 'live' });
  assert.deepEqual(r.KLO2.end_of_day_hs, { '2026-12-13': 79.4, '2026-12-17': 67.4 });
});

test('when the live feed fails the old file still gives a reading, marked as from the file', async () => {
  const r = await withFetch((url) => url.includes('measurement-api')
    ? new Response('down', { status: 503 })
    : new Response(csv(url.match(/(KLO\d)\.csv/)[1], fileRows), { status: 200 }), fetchStations);
  assert.deepEqual(r.KLO3.latest, { at: '2026-12-14T03:30:00.000Z', hs_cm: 79.6, source: 'file' });
});

test('when both fail for a station the refresh is told (it keeps its last data)', async () => {
  await assert.rejects(withFetch(() => new Response('down', { status: 503 }), fetchStations));
});
