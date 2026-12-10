// SLF (WSL Institute for Snow and Avalanche Research): public avalanche bulletin and IMIS station data.
import { getJson, UA } from './http.mjs';
import { localParts } from './time.mjs';

const REGION = 'CH-5111'; // Northern Prättigau
const OTHER_REGION = 'CH-5123'; // Davos: the Parsenn side. Only shown when its danger rating differs from the main region's.
export const STATIONS = [
  { code: 'KLO2', name: 'Madrisa', elevation_m: 2147 },
  { code: 'KLO3', name: 'Gatschiefer', elevation_m: 2299 },
];

const strip = (s) => (s ? String(s).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : null);

/** A region's danger ratings as one comparable string (level, height and time of day), e.g. "considerable@all_day". */
export function dangerKey(danger) {
  return (danger || []).map((r) => `${r.level}:${r.period}:${r.elevation?.lowerBound ?? ''}-${r.elevation?.upperBound ?? ''}`).sort().join('|');
}

const parse = (d, id) => {
  const b = d.bulletins.find((x) => x.regions?.some((r) => r.regionID === id));
  if (!b) return null;
  return {
    region: id, region_name: b.regions.find((r) => r.regionID === id).name,
    published: b.publicationTime, valid_from: b.validTime?.startTime, valid_until: b.validTime?.endTime, next_update: b.nextUpdate,
    danger: b.dangerRatings.map((r) => ({ level: r.mainValue, period: r.validTimePeriod, elevation: r.elevation ?? null })),
    problems: (b.avalancheProblems || []).map((p) => ({ type: p.problemType, elevation: p.elevation ?? null, aspects: p.aspects ?? [], comment: strip(p.comment) })),
    tendency: strip(b.tendency?.[0]?.comment), snowpack: strip(b.snowpackStructure?.comment),
    link: 'https://www.slf.ch/en/avalanche-bulletin-and-snow-situation/',
  };
};

/**
 * The main region's bulletin, plus `also`: how the Davos region compares. `differs` is true when its danger ratings (level,
 * height band or time of day) are not the same; the page only shows Davos as a card of its own then. A missing Davos
 * bulletin never stops the main one (`also` is left out).
 */
export async function fetchBulletin() {
  const d = await getJson('https://aws.slf.ch/api/bulletin/caaml/en/json', { retries: 1 });
  const main = parse(d, REGION);
  if (!main) throw new Error(`no SLF bulletin for ${REGION}`);
  const other = parse(d, OTHER_REGION);
  if (other) main.also = { ...other, differs: dangerKey(other.danger) !== dangerKey(main.danger) };
  return main;
}

/** Last ~80 KB of a station CSV (about 16 days of 30-minute rows) via an HTTP Range request. */
async function stationTail(code) {
  let res;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(`https://measurement-data.slf.ch/imis/data/by_station/${code}.csv`, { headers: { Range: 'bytes=-80000', 'User-Agent': UA } });
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  if (res.status !== 206 && res.status !== 200) throw new Error(`SLF station ${code}: ${res.status}`);
  const lines = (await res.text()).split('\n').filter(Boolean);
  if (res.status === 206) lines.shift(); // first line is cut off
  return lines.map((l) => l.split(',')).filter((f) => f[0] === code && f[1] && f[9] !== '' && f[9] !== undefined);
}

/**
 * Snow depth (HS, column 10, cm) at the end of each complete local day, plus the latest reading.
 * A day is complete when there is a reading in its last local hour.
 */
export async function fetchStations() {
  const out = {};
  for (const s of STATIONS) {
    const rows = await stationTail(s.code);
    const eod = {};
    let last = null;
    for (const f of rows) {
      const ms = Date.parse(f[1].replace(' ', 'T').replace('+00:00', 'Z'));
      const p = localParts(ms);
      const hs = parseFloat(f[9]);
      if (Number.isNaN(hs)) continue;
      last = { at: new Date(ms).toISOString(), hs_cm: hs };
      if (p.hour === 23) eod[p.date] = hs; // the latest reading in the last local hour wins
    }
    out[s.code] = { ...s, latest: last, end_of_day_hs: eod };
  }
  return out;
}
