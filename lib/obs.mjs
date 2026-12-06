// What was actually measured: MeteoSwiss automatic stations (open data, no login). Source: MeteoSwiss.
// There is no MeteoSwiss station in Klosters, so two stand in: Weissfluhjoch (2691 m, Parsenn side, for the
// mountain sources) and Davos (1594 m, for the valley and mid-mountain sources).
// Files: hourly CSV per station, ';' separated, timestamps "dd.mm.yyyy HH:MM" in UTC that mark the END of the hour
// (checked against sunshine and radiation: no sun before dawn, 45 min of sun in the last lit hour).
import { getText } from './http.mjs';
import { localHour } from './time.mjs';

export const OBS_STATIONS = [
  { code: 'WFJ', slug: 'wfj', name: 'Weissfluhjoch', elevation_m: 2691 },
  { code: 'DAV', slug: 'dav', name: 'Davos', elevation_m: 1594 },
];
const COLS = { temp: 'tre200h0', precip: 'rre150h0', sun: 'sre000h0', wind: 'fu3010h0', gust: 'fu3010h1', hs: 'htoauths' };
const BASE = 'https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn';
const TAIL_BYTES = 150000; // about 48 days of hourly rows

/** Nearest station by height: mountain sources use Weissfluhjoch, valley and mid-mountain ones Davos. */
export const stationFor = (elevationM) => (elevationM >= 2140 ? OBS_STATIONS[0] : OBS_STATIONS[1]);

/** Rows of a station CSV -> Map of local hour label ("YYYY-MM-DDTHH", start of the hour) -> record. */
export function parseSmn(lines, header, code) {
  const idx = Object.fromEntries(Object.entries(COLS).map(([k, c]) => [k, header.indexOf(c)]));
  if (idx.temp < 0 || idx.precip < 0 || idx.sun < 0) throw new Error(`unexpected columns in the ${code} station file`);
  const out = new Map();
  for (const line of lines) {
    const f = line.trim().split(';');
    if (f[0] !== code) continue;
    const m = f[1]?.match(/^(\d\d)\.(\d\d)\.(\d{4}) (\d\d):(\d\d)$/);
    if (!m) continue;
    const endMs = Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]);
    const num = (k) => (idx[k] >= 0 && f[idx[k]] !== '' && f[idx[k]] !== undefined && !Number.isNaN(parseFloat(f[idx[k]])) ? parseFloat(f[idx[k]]) : null);
    const sun = num('sun');
    out.set(localHour(endMs - 3600000), { temp: num('temp'), precip: num('precip'), sun: sun == null ? null : Math.min(1, sun / 60), wind: num('wind'), gust: num('gust'), hs: num('hs') });
  }
  return out;
}

/** Hourly series per station: { WFJ: { time, temp, precip, sun, wind, gust, hs }, DAV: {...} }. */
export async function fetchObservations() {
  const out = {};
  for (const st of OBS_STATIONS) {
    const base = `${BASE}/${st.slug}/ogd-smn_${st.slug}`;
    const [now, recent] = await Promise.all([
      getText(`${base}_h_now.csv`),
      getText(`${base}_h_recent.csv`, { headers: { Range: `bytes=-${TAIL_BYTES}` } }),
    ]);
    if (now.status !== 200) throw new Error(`MeteoSwiss station ${st.code} (now): ${now.status}`);
    if (recent.status !== 200 && recent.status !== 206) throw new Error(`MeteoSwiss station ${st.code} (recent): ${recent.status}`);
    const nowLines = now.text.split('\n').filter(Boolean);
    const header = nowLines[0].trim().split(';');
    const recentLines = recent.text.split('\n').filter(Boolean);
    if (recent.status === 206) recentLines.shift(); // first line is cut off
    const map = parseSmn(recentLines, header, st.code);
    for (const [k, v] of parseSmn(nowLines.slice(1), header, st.code)) map.set(k, v); // the newer file wins
    const time = [...map.keys()].sort();
    const s = { time };
    for (const f of ['temp', 'precip', 'sun', 'wind', 'gust', 'hs']) s[f] = time.map((t) => map.get(t)[f]);
    out[st.code] = s;
  }
  return out;
}
