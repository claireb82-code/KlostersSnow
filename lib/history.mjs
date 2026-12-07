// One-off backfill of the accuracy log from Open-Meteo's "previous runs" archive (previous-runs-api.open-meteo.com):
// for every past hour it keeps what the model said 1 and 3 days earlier, so those forecasts can be scored against the
// MeteoSwiss measurements straight away instead of waiting weeks. Only Open-Meteo has such an archive. MeteoSwiss and
// Met.no cannot be rebuilt, and the live stats never include these rows (see accuracy.mjs).
//
// Known limits of the archive: for ECMWF IFS it holds no snowfall and no gusts, so IFS snow is estimated from
// precipitation and temperature (as for MeteoSwiss and Met.no) and IFS gusts are missing; ICON has everything.
import { getJson } from './http.mjs';
import { LAT, LON, MODELS, ELEVATIONS } from './openmeteo.mjs';
import { seriesFromMap, estimateSnowCm } from './series.mjs';

export const HISTORY_LEADS = [1, 3];
export const HISTORY_DAYS = 50; // a little more than the station record we keep (60 h of days, ~48 d of fresh readings)
const VARS = ['temperature_2m', 'precipitation', 'snowfall', 'sunshine_duration', 'wind_speed_10m', 'wind_gusts_10m'];

/** The same ids and labels as the live Open-Meteo sources, so history lines up with them. */
export const sourceMeta = (model, elevation) => ({
  id: `om_${model.split('_')[0]}_${elevation}`, label: `Open-Meteo ${MODELS[model]}, ${elevation} m`, elevation_m: elevation,
});

/**
 * Turn one API answer (several models, previous_day1 and previous_day3 columns) into one hourly series per model and lead.
 * Sums (precipitation, snowfall, sunshine, gusts) are labelled with the END of the hour by Open-Meteo, so they are
 * taken from the next entry, exactly as in the live fetcher.
 */
export function parseHistory(d, elevation) {
  const out = [];
  const time = d.hourly.time;
  for (const model of Object.keys(MODELS)) {
    const series = {};
    let snowEstimated = false;
    for (const lead of HISTORY_LEADS) {
      const col = (v) => d.hourly[`${v}_previous_day${lead}_${model}`] || d.hourly[`${v}_previous_day${lead}`];
      const has = (v) => col(v) && col(v).some((x) => x != null);
      if (!has('temperature_2m')) continue;
      const next = (v, i) => (v == null ? null : v[i + 1] ?? null);
      const hasSnow = has('snowfall'), hasSun = has('sunshine_duration'), hasGust = has('wind_gusts_10m');
      if (!hasSnow) snowEstimated = true;
      const map = new Map();
      time.forEach((t, i) => {
        const temp = col('temperature_2m')[i];
        const precip = next(col('precipitation'), i);
        const sunNext = hasSun ? next(col('sunshine_duration'), i) : null;
        map.set(t.slice(0, 13), {
          temp, precip,
          snow: hasSnow ? next(col('snowfall'), i) : estimateSnowCm(precip, temp),
          sun: sunNext == null ? null : sunNext / 3600,
          wind: col('wind_speed_10m')?.[i] ?? null,
          gust: hasGust ? next(col('wind_gusts_10m'), i) : null,
        });
      });
      series[lead] = seriesFromMap(map);
    }
    if (!Object.keys(series).length) continue;
    out.push({ ...sourceMeta(model, elevation), series, snow_estimated: snowEstimated, credit: 'Weather data by Open-Meteo.com (CC BY 4.0)' });
  }
  return out;
}

/** getJson retries on HTTP 429 and 5xx; a dropped or timed-out connection is retried here too. */
async function withRetry(fn, tries = 3, waitMs = 2000) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= tries || /^\d{3} /.test(e.message)) throw e; // out of tries, or an answer from the server (already retried)
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

/** Fetch the archive for every elevation we show. Throws if nothing came back (the caller tries again at the next refresh). */
export async function fetchOpenMeteoHistory() {
  const hourly = [];
  for (const lead of HISTORY_LEADS) for (const v of VARS) hourly.push(`${v}_previous_day${lead}`);
  const out = [];
  let failure = null;
  for (const elevation of ELEVATIONS) {
    try {
      const d = await withRetry(() => getJson('https://previous-runs-api.open-meteo.com/v1/forecast?' + new URLSearchParams({
        latitude: LAT, longitude: LON, elevation, models: Object.keys(MODELS).join(','), hourly: hourly.join(','),
        timezone: 'Europe/Zurich', past_days: HISTORY_DAYS, forecast_days: 1, wind_speed_unit: 'kmh',
      }), { retries: 2, retryMs: 4000 }));
      out.push(...parseHistory(d, elevation));
    } catch (e) { failure = e; }
  }
  if (failure && out.length < ELEVATIONS.length) throw failure; // all-or-mostly: a part-filled backfill would be marked done wrongly
  return out;
}
