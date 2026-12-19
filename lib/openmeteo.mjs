// Open-Meteo forecast API (free for non-commercial use, no key). Weather data by Open-Meteo.com (CC BY 4.0).
import { getJson } from './http.mjs';
import { seriesFromMap } from './series.mjs';

export const LAT = 46.8683, LON = 9.8808; // Klosters
export const ELEVATIONS = [1743, 2286, 2844]; // mid-mountain, top station, Parsenn summit
export const MODELS = { ecmwf_ifs025: 'ECMWF IFS', icon_seamless: 'DWD ICON' };
export const HOURLY = ['temperature_2m', 'precipitation', 'snowfall', 'sunshine_duration', 'cloud_cover', 'wind_speed_10m', 'wind_gusts_10m', 'freezing_level_height'];

/**
 * One model's hourly series out of one location's `hourly` object (columns named `<variable>_<model>`).
 * null when the model has no temperature at all. Shared by the dashboard and the back-testing app.
 */
export function openMeteoSeries(hourly, model) {
  const col = (v) => hourly[`${v}_${model}`];
  const time = hourly.time;
  if (!col('temperature_2m') || col('temperature_2m').every((v) => v == null)) return null;
  const hasSun = col('sunshine_duration') && col('sunshine_duration').some((v) => v != null);
  const map = new Map();
  // Open-Meteo labels sums and maxima (precipitation, snowfall, sunshine, gusts) with the END of the hour
  // ("preceding hour"); temperature, wind and cloud are instantaneous. Our labels are the START of the hour,
  // so the sums are taken from the next entry.
  const next = (v, i) => (v == null ? null : v[i + 1] ?? null);
  time.forEach((t, i) => {
    const h = t.slice(0, 13); // already Europe/Zurich local
    const sunNext = hasSun ? next(col('sunshine_duration'), i) : null;
    const sun = hasSun ? (sunNext == null ? null : sunNext / 3600)
      : (col('cloud_cover')?.[i] == null ? null : 1 - col('cloud_cover')[i] / 100);
    map.set(h, {
      temp: col('temperature_2m')[i], precip: next(col('precipitation'), i), snow: next(col('snowfall'), i),
      sun, wind: col('wind_speed_10m')?.[i] ?? null, gust: next(col('wind_gusts_10m'), i),
      freeze: col('freezing_level_height')?.[i] ?? null,
    });
  });
  return { hourly: seriesFromMap(map), hasSun };
}

/**
 * The three heights, one after the other (not at the same time: Open-Meteo rate-limits shared addresses with 429, and three calls at
 * once make that more likely; the order of the returned sources stays the same too). A height that fails is skipped, not fatal: the
 * others are kept and the array gets a `failed` property, [{ elevation, error }] (only when something failed). Only when every height
 * fails does it throw. The refresh gives the whole group 200 s, and one height may take up to about 100 s with its retries, so no new
 * height is started once `startBudgetMs` has passed (90 s: the last one then still ends inside the 200 s); a skipped height is a failed one.
 */
export async function fetchOpenMeteo({ startBudgetMs = 90000, retryMs = 6000, now = Date.now } = {}) {
  const out = [], failed = [], t0 = now();
  for (const elevation of ELEVATIONS) {
    if (now() - t0 > startBudgetMs) { failed.push({ elevation, error: `not tried: no time left after ${startBudgetMs / 1000} s` }); continue; }
    const url = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
      latitude: LAT, longitude: LON, elevation, models: Object.keys(MODELS).join(','),
      hourly: HOURLY.join(','), timezone: 'Europe/Zurich', forecast_days: 16, past_days: 2, wind_speed_unit: 'kmh',
    });
    let d;
    try { d = await getJson(url, { retries: 2, retryMs }); }
    catch (e) { failed.push({ elevation, error: String(e?.message || e) }); continue; }
    for (const [model, name] of Object.entries(MODELS)) {
      const r = openMeteoSeries(d.hourly, model);
      if (!r) continue;
      const { hasSun } = r;
      out.push({
        id: `om_${model.split('_')[0]}_${elevation}`, label: `Open-Meteo ${name}, ${elevation} m`, provider: 'Open-Meteo', group: 'openmeteo',
        elevation_m: elevation, credit: 'Weather data by Open-Meteo.com (CC BY 4.0)', run: `fetched ${new Date().toISOString().slice(0, 16)}Z`,
        basis: { snow: 'model snowfall', sun: hasSun ? 'sunshine duration' : 'cloud cover (1 - cloud)' },
        hourly: r.hourly,
      });
    }
  }
  if (failed.length === ELEVATIONS.length) throw new Error(failed.map((f) => `${f.elevation} m: ${f.error}`).join('; '));
  if (failed.length) out.failed = failed;
  return out;
}
