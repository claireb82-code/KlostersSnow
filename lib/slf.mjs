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

/** Last ~80 KB of a station CSV (about 16 days of 30-minute rows) via an HTTP Range request, as [ms, hs_cm] pairs.
 * SLF stopped updating these files on 14 Dec 2026 (every station); they stay as a fallback and for older days. */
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
  return lines.map((l) => l.split(',')).filter((f) => f[0] === code && f[1] && f[9] !== '' && f[9] !== undefined)
    .map((f) => [Date.parse(f[1].replace(' ', 'T').replace('+00:00', 'Z')), parseFloat(f[9])]);
}

/** The last 24 hours of 30-minute readings from SLF's live feed (CC BY 4.0), as [ms, hs_cm] pairs. */
async function liveTail(code) {
  const d = await getJson(`https://measurement-api.slf.ch/public/api/imis/station/${code}/measurements`, { retries: 0 }); // one try: the old file is the fallback, and a retry would wait 8 s
  if (!Array.isArray(d)) throw new Error(`SLF live feed ${code}: not a list`);
  return d.map((m) => [Date.parse(m.measure_date), typeof m.HS === 'number' ? Math.round(m.HS * 10) / 10 : NaN]);
}

/**
 * Snow depth (HS, cm) at the end of each complete local day, plus the latest reading (`source`: 'live' or 'file').
 * A day is complete when there is a reading in its last local hour. Reads both the live feed (24 hours) and the old
 * station file (about 16 days, stopped on 14 Dec 2026); the live feed wins where both have a reading. Throws only when
 * both fail for a station.
 */
export async function fetchStations() {
  const out = {};
  for (const s of STATIONS) {
    const [file, live] = await Promise.allSettled([stationTail(s.code), liveTail(s.code)]);
    if (file.status === 'rejected' && live.status === 'rejected') throw live.reason;
    const rows = [
      ...(file.status === 'fulfilled' ? file.value.map((r) => [...r, 'file']) : []),
      ...(live.status === 'fulfilled' ? live.value.map((r) => [...r, 'live']) : []),
    ].filter(([ms, hs]) => Number.isFinite(ms) && Number.isFinite(hs)).sort((x, y) => x[0] - y[0]); // stable: live after file
    const eod = {};
    let last = null;
    for (const [ms, hs, source] of rows) {
      const p = localParts(ms);
      last = { at: new Date(ms).toISOString(), hs_cm: hs, source };
      if (p.hour === 23) eod[p.date] = hs; // the latest reading in the last local hour wins
    }
    out[s.code] = { ...s, latest: last, end_of_day_hs: eod };
  }
  return out;
}
