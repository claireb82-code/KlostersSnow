// MeteoSwiss open data: local forecasting (ogd-local-forecasting). Source: MeteoSwiss.
// One CSV per parameter and run, Latin-1, ';' separated, UTC times, up to ~33 MB.
import { getJson, UA } from './http.mjs';
import { parseCompactUtc, localHour } from './time.mjs';
import { seriesFromMap, estimateSnowCm } from './series.mjs';

const COLLECTION = 'https://data.geo.admin.ch/api/stac/v1/collections/ch.meteoschweiz.ogd-local-forecasting';
const PARAMS = { temp: 'tre200h0', precip: 'rre150h0', freeze: 'zprfr0hs', sun: 'sre000h0', wind: 'fu3010h0', gust: 'fu3010h1' };

// point_id is NOT unique on its own (694 is both Rempen station and Weissfluh POI): key on id + type.
export const POINTS = [
  { id: 'ms_village', key: '725000;2', label: 'MeteoSwiss, Klosters village (7250)', elevation_m: 1197 },
  { id: 'ms_wfj', key: '73;1', label: 'MeteoSwiss, Weissfluhjoch station', elevation_m: 2691 },
  { id: 'ms_weissfluh', key: '694;3', label: 'MeteoSwiss, Weissfluh summit point', elevation_m: 2844 },
  { id: 'ms_madrisahorn', key: '707;3', label: 'MeteoSwiss, Madrisahorn summit point', elevation_m: 2826 },
];

/** Find the newest run that has every parameter we need. */
export async function latestRun() {
  const fc = await getJson(`${COLLECTION}/items?limit=100`);
  const items = fc.features.filter((f) => Object.keys(f.assets).length).sort((a, b) => (a.id < b.id ? -1 : 1));
  const need = Object.values(PARAMS);
  for (const item of items.reverse()) {
    const runs = new Map();
    for (const [name, a] of Object.entries(item.assets)) {
      const m = name.match(/\.(\d{12})\.([a-z0-9]+)\.csv$/);
      if (m) { if (!runs.has(m[1])) runs.set(m[1], {}); runs.get(m[1])[m[2]] = a.href; }
    }
    for (const run of [...runs.keys()].sort().reverse()) {
      const r = runs.get(run);
      if (need.every((p) => r[p])) return { run, urls: r };
    }
  }
  throw new Error('no MeteoSwiss run with all parameters found');
}

const STREAM_TIMEOUT_MS = 150000; // one whole file, up to about 33 MB

/** Stream a big CSV and keep only the rows of the wanted points. */
async function streamPoints(url, keys) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(STREAM_TIMEOUT_MS) });
  if (!res.ok || !res.body) throw new Error(`MeteoSwiss ${res.status} for ${url.split('/').pop()}`);
  const out = new Map(keys.map((k) => [k, []]));
  const dec = new TextDecoder('latin1');
  let rest = '';
  const take = (line) => {
    const c = line.indexOf(';', line.indexOf(';') + 1);
    const key = line.slice(0, c);
    const bucket = out.get(key);
    if (!bucket) return;
    const f = line.split(';');
    if (f[3] !== '' && f[3] !== undefined) bucket.push([f[2], parseFloat(f[3])]);
  };
  for await (const chunk of res.body) {
    rest += dec.decode(chunk, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop();
    for (const l of lines) take(l);
  }
  if (rest) take(rest);
  return out;
}

/** Forecasts for the given points (default: the four Klosters ones). */
export async function fetchMeteoSwiss(points = POINTS) {
  const { run, urls } = await latestRun();
  const keys = points.map((p) => p.key);
  const files = await Promise.all(Object.entries(PARAMS).map(async ([field, code]) => [field, await streamPoints(urls[code], keys)]));
  return points.map((p) => {
    const map = new Map();
    for (const [field, byKey] of files) {
      for (const [t, v] of byKey.get(p.key)) {
        // MeteoSwiss stamps mark the END of the hour (sunshine and rain of 08:00-09:00 are stamped 09:00 UTC-style),
        // like the station files; our hourly labels are the START of the hour, so step back one hour.
        const h = localHour(parseCompactUtc(t) - 3600000);
        if (!map.has(h)) map.set(h, {});
        const rec = map.get(h);
        // Units: temp C, precip mm/h, zero-degree level m, sunshine minutes per hour, wind and gusts km/h.
        rec[field] = field === 'sun' ? Math.min(1, v / 60) : v;
      }
    }
    for (const rec of map.values()) rec.snow = estimateSnowCm(rec.precip, rec.temp);
    return {
      id: p.id, label: p.label, provider: 'MeteoSwiss', group: 'meteoswiss', elevation_m: p.elevation_m,
      credit: 'Source: MeteoSwiss', run: `${run.slice(0, 4)}-${run.slice(4, 6)}-${run.slice(6, 8)} ${run.slice(8, 10)}:00 UTC`,
      basis: { snow: 'estimated from precipitation and temperature', sun: 'sunshine minutes' },
      hourly: seriesFromMap(map),
    };
  });
}
