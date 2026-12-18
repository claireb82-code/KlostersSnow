import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMetNo } from '../lib/metno.mjs';
import { fetchOpenMeteo, openMeteoSeries, HOURLY, ELEVATIONS, MODELS } from '../lib/openmeteo.mjs';
import { fetchMeteoSwiss, POINTS } from '../lib/meteoswiss.mjs';

/** Run fn with globalThis.fetch replaced by handler(url) -> Response; returns the urls asked for. */
async function withFetch(handler, fn) {
  const real = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return handler(String(url)); };
  try { return { result: await fn(), urls }; } finally { globalThis.fetch = real; }
}
const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });

const metnoAnswer = {
  properties: {
    meta: { updated_at: '2026-12-18T10:05:00Z' },
    timeseries: [
      { time: '2026-12-18T10:00:00Z', data: { instant: { details: { air_temperature: -3, wind_speed: 2, cloud_area_fraction: 25 } }, next_1_hours: { details: { precipitation_amount: 0.4 } } } },
      { time: '2026-12-18T11:00:00Z', data: { instant: { details: { air_temperature: -2, wind_speed: 3, cloud_area_fraction: 50 } }, next_1_hours: { details: { precipitation_amount: 0 } } } },
    ],
  },
};

test('Met.no: defaults keep the exact URL, id and label', async () => {
  const { result, urls } = await withFetch(() => json(metnoAnswer), () => fetchMetNo());
  assert.deepEqual(urls, ['https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=46.8683&lon=9.8808&altitude=2286']);
  const [s] = result;
  assert.equal(s.id, 'mn_2286');
  assert.equal(s.label, 'Met.no Locationforecast, 2286 m');
  assert.equal(s.elevation_m, 2286);
  assert.equal(s.group, 'metno');
  assert.equal(s.run, '2026-12-18 10:05 UTC');
  assert.equal(s.hourly.time[0], '2026-12-18T11');
  assert.equal(s.hourly.wind[0], 2 * 3.6);
});

test('Met.no: another place and altitude change the URL, id and label', async () => {
  const { result, urls } = await withFetch(() => json(metnoAnswer), () => fetchMetNo({ lat: 46.5, lon: 9.1, altitude: 1500 }));
  assert.deepEqual(urls, ['https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=46.5&lon=9.1&altitude=1500']);
  assert.equal(result[0].id, 'mn_1500');
  assert.equal(result[0].label, 'Met.no Locationforecast, 1500 m');
  assert.equal(result[0].elevation_m, 1500);
});

// Open-Meteo: hours 08, 09, 10 (local). Sums and gusts of the hour starting at 08 sit on the 09 entry.
const T = ['2026-12-18T08:00', '2026-12-18T09:00', '2026-12-18T10:00'];
const hourly = (model) => ({
  time: T,
  [`temperature_2m_${model}`]: [-5, -4, -3],
  [`precipitation_${model}`]: [9, 1, 2],
  [`snowfall_${model}`]: [9, 0.5, 0.7],
  [`sunshine_duration_${model}`]: [0, 1800, 3600],
  [`cloud_cover_${model}`]: [10, 20, 30],
  [`wind_speed_10m_${model}`]: [10, 11, 12],
  [`wind_gusts_10m_${model}`]: [20, 25, 30],
  [`freezing_level_height_${model}`]: [1000, 1100, 1200],
});

test('Open-Meteo: three default requests with the same parameters and ids', async () => {
  const { result, urls } = await withFetch(() => json({ hourly: { ...hourly('ecmwf_ifs025'), ...hourly('icon_seamless') } }), () => fetchOpenMeteo());
  assert.equal(urls.length, 3);
  assert.deepEqual(ELEVATIONS, [1743, 2286, 2844]);
  assert.deepEqual(Object.keys(MODELS), ['ecmwf_ifs025', 'icon_seamless']);
  ELEVATIONS.forEach((el, i) => {
    const u = new URL(urls[i]);
    assert.equal(u.origin + u.pathname, 'https://api.open-meteo.com/v1/forecast');
    const q = Object.fromEntries(u.searchParams);
    assert.deepEqual(q, {
      latitude: '46.8683', longitude: '9.8808', elevation: String(el), models: 'ecmwf_ifs025,icon_seamless',
      hourly: 'temperature_2m,precipitation,snowfall,sunshine_duration,cloud_cover,wind_speed_10m,wind_gusts_10m,freezing_level_height',
      timezone: 'Europe/Zurich', forecast_days: '16', past_days: '2', wind_speed_unit: 'kmh',
    });
  });
  assert.deepEqual(result.map((s) => s.id), ['om_ecmwf_1743', 'om_icon_1743', 'om_ecmwf_2286', 'om_icon_2286', 'om_ecmwf_2844', 'om_icon_2844']);
  assert.equal(result[0].label, 'Open-Meteo ECMWF IFS, 1743 m');
  assert.equal(result[0].basis.sun, 'sunshine duration');
  assert.equal(result[0].hourly.precip[0], 1);
});

test('openMeteoSeries: sums and gusts come from the next entry, the rest from the same one', () => {
  const { hourly: h, hasSun } = openMeteoSeries(hourly('m'), 'm');
  assert.equal(hasSun, true);
  assert.deepEqual(h.time, ['2026-12-18T08', '2026-12-18T09', '2026-12-18T10']);
  assert.deepEqual(h.temp, [-5, -4, -3]);
  assert.deepEqual(h.wind, [10, 11, 12]);
  assert.deepEqual(h.freeze, [1000, 1100, 1200]);
  assert.deepEqual(h.precip, [1, 2, null]);
  assert.deepEqual(h.snow, [0.5, 0.7, null]);
  assert.deepEqual(h.sun, [0.5, 1, null]);
  assert.deepEqual(h.gust, [25, 30, null]);
});

test('openMeteoSeries: no temperature at all gives null', () => {
  assert.equal(openMeteoSeries({ time: T }, 'm'), null);
  assert.equal(openMeteoSeries({ time: T, temperature_2m_m: [null, null, null] }, 'm'), null);
});

test('openMeteoSeries: without sunshine the sun comes from cloud cover, same hour', () => {
  const hh = hourly('m');
  hh.sunshine_duration_m = [null, null, null];
  const { hourly: h, hasSun } = openMeteoSeries(hh, 'm');
  assert.equal(hasSun, false);
  assert.deepEqual(h.sun, [0.9, 0.8, 0.7]);
  assert.ok(HOURLY.includes('sunshine_duration') && HOURLY.length === 8);
});

// MeteoSwiss: a tiny STAC answer and CSV streams.
const stac = {
  features: [{ id: '2026-12-18T03', assets: Object.fromEntries(
    ['tre200h0', 'rre150h0', 'zprfr0hs', 'sre000h0', 'fu3010h0', 'fu3010h1'].map((p) => [`vnxh01.202612180300.${p}.csv`, { href: `https://files.test/${p}.csv` }])) }],
};
// Stamps mark the END of the hour: a 09:00 UTC stamp is the hour starting 08:00 UTC, which is 09 in Zurich.
const csv = (rows) => new Response('point_id;point_type_id;Date;value\n' + rows.map((r) => r.join(';')).join('\n') + '\n');
const value = { tre200h0: -2, rre150h0: 0.5, zprfr0hs: 1800, sre000h0: 30, fu3010h0: 10, fu3010h1: 20 };
function msHandler(url) {
  if (url.includes('/items?')) return json(stac);
  const p = url.split('/').pop().replace('.csv', '');
  return csv([['73', '1', '202612180900', value[p]], ['694', '3', '202612180900', value[p] + 1], ['999', '9', '202612180900', 99]]);
}

test('fetchMeteoSwiss: default points, end-of-hour stamps move to start of hour', async () => {
  const { result } = await withFetch(msHandler, () => fetchMeteoSwiss());
  assert.deepEqual(result.map((s) => s.id), POINTS.map((p) => p.id));
  const wfj = result.find((s) => s.id === 'ms_wfj');
  assert.deepEqual(wfj.hourly.time, ['2026-12-18T09']); // 09:00 UTC stamp -> 08:00 UTC -> 09 Zurich
  assert.equal(wfj.hourly.temp[0], -2);
  assert.equal(wfj.hourly.sun[0], 0.5);
  assert.equal(wfj.hourly.gust[0], 20);
  assert.equal(wfj.run, '2026-12-18 03:00 UTC');
  assert.equal(result.find((s) => s.id === 'ms_village').hourly.time.length, 0); // no rows for that point
});

test('fetchMeteoSwiss: custom points are used instead of the defaults', async () => {
  const pts = [{ id: 'ms_x', key: '694;3', label: 'MeteoSwiss, X', elevation_m: 1234 }];
  const { result } = await withFetch(msHandler, () => fetchMeteoSwiss(pts));
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'ms_x');
  assert.equal(result[0].label, 'MeteoSwiss, X');
  assert.equal(result[0].elevation_m, 1234);
  assert.equal(result[0].hourly.temp[0], -1);
});
