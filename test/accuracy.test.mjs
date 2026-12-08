import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSmn } from '../lib/obs.mjs';
import { updateAccuracy, emptyLog, observedDays, summarize, band } from '../lib/accuracy.mjs';

const HEADER = 'station_abbr;reference_timestamp;tre200h0;rre150h0;sre000h0;fu3010h0;fu3010h1;htoauths'.split(';');

test('station stamps mark the end of the hour (UTC); labels are the local start of the hour', () => {
  // 09:00 UTC stamp = 08:00-09:00 UTC = 09:00-10:00 Zurich in winter -> local label hour 09
  const m = parseSmn(['WFJ;05.12.2026 09:00;1.5;0;30;10;20;'], HEADER, 'WFJ');
  assert.deepEqual([...m.keys()], ['2026-12-05T09']);
  const r = m.get('2026-12-05T09');
  assert.equal(r.temp, 1.5); assert.equal(r.sun, 0.5); assert.equal(r.hs, null);
  // summer: UTC+2
  assert.deepEqual([...parseSmn(['WFJ;05.07.2026 09:00;1;0;0;0;0;'], HEADER, 'WFJ').keys()], ['2026-07-05T10']);
});

// A full local day of hourly station data.
function day(date, f) {
  const o = { time: [], temp: [], precip: [], sun: [], wind: [], gust: [], hs: [] };
  for (let h = 0; h < 24; h++) {
    o.time.push(`${date}T${String(h).padStart(2, '0')}`);
    const v = f(h);
    o.temp.push(v.temp); o.precip.push(v.precip ?? 0); o.sun.push(v.sun ?? 0); o.wind.push(v.wind ?? 3); o.gust.push(v.gust ?? 6); o.hs.push(v.hs ?? null);
  }
  return o;
}
const cat = (...os) => Object.fromEntries(['time', 'temp', 'precip', 'sun', 'wind', 'gust', 'hs'].map((k) => [k, os.flatMap((o) => o[k])]));

test('measurements are shifted to the source height with the lapse rate', () => {
  const o = day('2026-12-04', () => ({ temp: -5 }));
  const days = observedDays(o, 2691, 2291); // 400 m lower: 2.6 C warmer
  assert.equal(days.get('2026-12-04').tmax_c, -2.4);
});

const source = (id, elev, date, over = {}) => ({
  id, label: id, elevation_m: elev, basis: { snow: 'model snowfall' },
  days: [{ date, tmax_c: 0, tmin_c: -8, precip_mm: 0, snow_cm: 0, sun_pct: 90, wind_kmh: 5, gust_kmh: 12, ride: { score: 70, type: 'Bluebird' }, ...over }],
});

test('first issued forecast wins, then it is scored once the day is complete', () => {
  let acc = updateAccuracy(emptyLog(), { sources: [source('a', 2286, '2026-12-05'), source('b', 2844, '2026-12-05', { ride: { score: 50, type: 'x' } })], stations: {}, observations: {}, today: '2026-12-04', nowIso: 'n1' });
  assert.equal(acc.rows.length, 2);
  acc = updateAccuracy(acc, { sources: [source('a', 2286, '2026-12-05', { tmax_c: 9 })], stations: {}, observations: {}, today: '2026-12-04', nowIso: 'n2' });
  assert.equal(acc.rows.length, 2); assert.equal(acc.rows[0].fc.tmax_c, 0);
  assert.equal(acc.rows[0].status, 'pending');

  // the day has passed but the station data is missing: still pending
  acc = updateAccuracy(acc, { sources: [], stations: {}, observations: {}, today: '2026-12-06', nowIso: 'n3' });
  assert.ok(acc.rows.every((r) => r.status === 'pending'));

  // station data arrives (a sunny, -2 C day at Weissfluhjoch, 2691 m)
  const obs = { WFJ: cat(day('2026-12-04', () => ({ temp: -3 })), day('2026-12-05', (h) => ({ temp: h === 13 ? 1 : -4, sun: h >= 9 && h <= 15 ? 1 : 0 }))) };
  acc = updateAccuracy(acc, { sources: [], stations: {}, observations: obs, today: '2026-12-06', nowIso: 'n4' });
  const a = acc.rows.find((r) => r.source_id === 'a');
  assert.equal(a.status, 'scored');
  assert.equal(a.obs.sun_pct, 100);
  assert.equal(a.obs.tmax_c, 3.6); // 1 C at 2691 m is 2.6 C warmer at 2286 m
});

test('a log from the first version is carried over as snow-only rows', () => {
  const old = { schema: 1, rows: [{ id: '2026-12-05-snow-a-L1', target_date: '2026-12-05', source_id: 'a', source: 'a', elevation_m: 2286, lead_days: 1, forecast: 2, estimated: true, forecast_issued: '2026-12-04', status: 'pending' }], hs_daily: { KLO2: { '2026-12-04': 10 } } };
  const acc = updateAccuracy(old, { sources: [], stations: {}, observations: {}, today: '2026-12-04', nowIso: 'n' });
  assert.equal(acc.schema, 2); assert.equal(acc.rows[0].status, 'snow_only'); assert.equal(acc.rows[0].fc.snow_cm, 2);
  assert.equal(acc.hs_daily.KLO2['2026-12-04'], 10);
});

test('combined rating is the mean of the forecasts, compared with the mean of what was measured', () => {
  const obs = { WFJ: day('2026-12-05', (h) => ({ temp: -4, sun: h >= 9 && h <= 15 ? 1 : 0 })) };
  const srcs = [['a', 2286, 50], ['b', 2844, 70], ['c', 2691, 90]].map(([id, el, score]) => source(id, el, '2026-12-05', { ride: { score, type: 'x' } }));
  let acc = updateAccuracy(emptyLog(), { sources: srcs, stations: {}, observations: {}, today: '2026-12-04', nowIso: 'n' });
  acc = updateAccuracy(acc, { sources: [], stations: {}, observations: obs, today: '2026-12-06', nowIso: 'n' });
  const c = summarize(acc, '2026-12-06').combined[1];
  assert.equal(c.n, 1);
  const measured = Math.round(acc.rows.map((r) => r.obs.ride_score).reduce((x, y) => x + y, 0) / 3);
  assert.equal(c.bias, 70 - measured); // the combined forecast is the mean, 70
  assert.equal(band(70), 'good'); assert.equal(band(45), 'mixed'); assert.equal(band(20), 'poor');
});

test('sources of one forecast count as one vote in the combined rating', () => {
  const obs = { WFJ: day('2026-12-05', (h) => ({ temp: -4, sun: h >= 9 && h <= 15 ? 1 : 0 })) };
  // three ICON heights (rated 90) and one ECMWF (rated 30): one vote each, so the combined rating is 60, not 75
  const srcs = [['om_icon_1743', 2286, 90], ['om_icon_2286', 2286, 90], ['om_icon_2844', 2286, 90], ['om_ecmwf_2286', 2286, 30]]
    .map(([id, el, score]) => source(id, el, '2026-12-05', { ride: { score, type: 'x' } }));
  let acc = updateAccuracy(emptyLog(), { sources: srcs, stations: {}, observations: {}, today: '2026-12-04', nowIso: 'n' });
  acc = updateAccuracy(acc, { sources: [], stations: {}, observations: obs, today: '2026-12-06', nowIso: 'n' });
  const c = summarize(acc, '2026-12-06').combined[1];
  assert.equal(c.n, 1);
  const measured = acc.rows[0].obs.ride_score; // identical measurement for every row here
  assert.equal(c.bias, 60 - measured);
  // a single forecast at several heights is not a comparison
  const one = updateAccuracy(emptyLog(), { sources: srcs.slice(0, 3), stations: {}, observations: {}, today: '2026-12-04', nowIso: 'n' });
  const solo = updateAccuracy(one, { sources: [], stations: {}, observations: obs, today: '2026-12-06', nowIso: 'n' });
  assert.equal(summarize(solo, '2026-12-06').combined[1], null);
});

test('a carried-over snow-only row does not block the full forecast for the same day', () => {
  const old = { schema: 1, rows: [{ id: '2026-12-05-snow-a-L1', target_date: '2026-12-05', source_id: 'a', source: 'a', elevation_m: 2286, lead_days: 1, forecast: 2, estimated: true, forecast_issued: '2026-12-04', status: 'pending' }], hs_daily: {} };
  let acc = updateAccuracy(old, { sources: [source('a', 2286, '2026-12-05')], stations: {}, observations: {}, today: '2026-12-04', nowIso: 'n' });
  assert.equal(acc.rows.length, 2);
  assert.ok(acc.rows.some((r) => r.status === 'pending' && r.fc.tmax_c === 0));
  // a log already saved in the second layout with the old ids is repaired on the next run, and stays stable
  const saved = JSON.parse(JSON.stringify(acc)); saved.rows[0].id = '2026-12-05-a-L1';
  acc = updateAccuracy(saved, { sources: [], stations: {}, observations: {}, today: '2026-12-04', nowIso: 'n' });
  assert.deepEqual(acc.rows.map((r) => r.id).sort(), ['2026-12-05-a-L1', '2026-12-05-a-L1-snow']);
});
