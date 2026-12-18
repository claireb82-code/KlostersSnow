// Met.no (MET Norway) Locationforecast 2.0, compact. Data from MET Norway (CC BY 4.0).
// Needs an identifying User-Agent. No snow field: snow is estimated from precipitation and temperature.
import { getJson } from './http.mjs';
import { localHour } from './time.mjs';
import { seriesFromMap, estimateSnowCm } from './series.mjs';

// Defaults are the Klosters top station; other places can be asked for (the back-testing app does).
export async function fetchMetNo({ lat = 46.8683, lon = 9.8808, altitude = 2286 } = {}) {
  const d = await getJson(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}&altitude=${altitude}`, { retries: 1 });
  const ts = d.properties.timeseries;
  const map = new Map();
  const set = (ms, patch) => {
    const h = localHour(ms);
    map.set(h, { ...(map.get(h) || {}), ...patch });
  };
  ts.forEach((e, i) => {
    const t = Date.parse(e.time);
    const next = ts[i + 1] ? Date.parse(ts[i + 1].time) : t + 3600e3;
    const inst = e.data.instant.details;
    const span = Math.max(1, Math.round((next - t) / 3600e3)); // later steps are 3 or 6 hours
    const p1 = e.data.next_1_hours?.details?.precipitation_amount;
    const p6 = e.data.next_6_hours?.details?.precipitation_amount;
    for (let k = 0; k < span; k++) {
      const ms = t + k * 3600e3;
      const precip = span === 1 ? (p1 ?? null) : (p6 != null ? p6 / 6 : null);
      set(ms, {
        temp: inst.air_temperature, wind: inst.wind_speed != null ? inst.wind_speed * 3.6 : null,
        sun: inst.cloud_area_fraction != null ? 1 - inst.cloud_area_fraction / 100 : null, precip,
      });
    }
  });
  for (const rec of map.values()) rec.snow = estimateSnowCm(rec.precip, rec.temp);
  return [{
    id: `mn_${altitude}`, label: `Met.no Locationforecast, ${altitude} m`, provider: 'Met.no', group: 'metno', elevation_m: altitude,
    credit: 'Data from MET Norway (CC BY 4.0)', run: d.properties.meta.updated_at.replace('T', ' ').slice(0, 16) + ' UTC',
    basis: { snow: 'estimated from precipitation and temperature', sun: 'cloud cover (1 - cloud)' },
    hourly: seriesFromMap(map),
  }];
}
