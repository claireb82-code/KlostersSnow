// Hourly series -> daily summaries. An hourly series is
// { time: ["YYYY-MM-DDTHH", ...], temp, precip, snow, sun, wind, gust, freeze }
// with one entry per hour (null where a source gives nothing). sun is 0..1.

const FIELDS = ['temp', 'precip', 'snow', 'sun', 'wind', 'gust', 'freeze'];

/** Build an hourly series from a Map of "YYYY-MM-DDTHH" -> partial record. */
export function seriesFromMap(map) {
  const time = [...map.keys()].sort();
  const s = { time };
  for (const f of FIELDS) s[f] = time.map((t) => map.get(t)[f] ?? null);
  return s;
}

/**
 * Snow is not forecast by every source. Where a source gives only precipitation
 * and temperature, snow is estimated: centimetres of snow per mm of water,
 * stepped by air temperature at the source's own height.
 */
export function snowPerMm(tempC) {
  if (tempC == null) return null;
  if (tempC <= -8) return 1.5;
  if (tempC <= -4) return 1.2;
  if (tempC <= -1) return 1.0;
  if (tempC <= 1) return 0.6;
  return 0;
}
export function estimateSnowCm(precipMm, tempC) {
  const k = snowPerMm(tempC);
  return precipMm == null || k == null ? null : precipMm * k;
}

const sum = (a) => a.reduce((x, y) => x + y, 0);
const nums = (a) => a.filter((v) => v != null && !Number.isNaN(v));
const round = (v, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

/** Sum of a field for hours in [from, to) (local labels). partial = window runs past the data. */
export function windowSum(s, field, from, to) {
  let total = 0, n = 0;
  for (let i = 0; i < s.time.length; i++) {
    if (s.time[i] >= from && s.time[i] < to && s[field][i] != null) { total += s[field][i]; n++; }
  }
  const partial = s.time.length === 0 || from < s.time[0] || to > s.time[s.time.length - 1];
  return { total, n, partial };
}

/** Daily rows for every local date that has at least 6 hours of data. */
export function dailyRows(s) {
  const byDay = new Map();
  s.time.forEach((t, i) => {
    const d = t.slice(0, 10);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(i);
  });
  const rows = [];
  for (const [date, idx] of [...byDay.entries()].sort()) {
    if (idx.length < 6) continue;
    if (!idx.some((i) => s.temp[i] != null)) continue; // beyond this source's forecast horizon
    const pick = (f, filter = () => true) => nums(idx.filter((i) => filter(+s.time[i].slice(11, 13))).map((i) => s[f][i]));
    const ride = (h) => h >= 9 && h <= 15; // riding hours, the same window the old dashboard used
    const temp = pick('temp');
    const sun = pick('sun', ride), wind = pick('wind', ride), gust = pick('gust', ride), freeze = pick('freeze', ride);
    const precip = pick('precip'), snow = pick('snow');
    rows.push({
      date,
      hours: idx.length,
      partial: idx.length < 22,
      tmax_c: temp.length ? round(Math.max(...temp)) : null,
      tmin_c: temp.length ? round(Math.min(...temp)) : null,
      precip_mm: precip.length ? round(sum(precip)) : null,
      snow_cm: snow.length ? round(sum(snow)) : null,
      sun_pct: sun.length >= 4 ? Math.round((sum(sun) / sun.length) * 100) : null,
      wind_kmh: wind.length >= 4 ? round(sum(wind) / wind.length) : null,
      gust_kmh: gust.length >= 4 ? round(Math.max(...gust)) : null,
      freeze_m: freeze.length >= 4 ? Math.round(sum(freeze) / freeze.length) : null,
    });
  }
  return rows;
}
