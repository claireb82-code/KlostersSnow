// What was measured at each of the eight sites, in one hourly layout (Backtesting_Plan.md, "Stage 2").
// Holfuy and SLF readings and MeteoSwiss hours go in; per site come maps of Zurich hour labels ("YYYY-MM-DDTHH", start of the hour)
// and of days. Doubtful readings are left out and counted, never corrected. Pure except fetchMsHours.
import { getText } from '../../lib/http.mjs';
import { addDays, at, localHour, localParts } from '../../lib/time.mjs';
import { parseObsCsv } from './backfill.mjs';
import { SITES } from './sites.mjs';

const H = 3600000;
const MAX_GAP = 1.5 * H; // a longer silence (Holfuy's nights) ends a run of equal readings
const MIN_PER_HOUR = 2; // readings with a value needed in an hour (Holfuy 2 of 4, SLF both half-hours)
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

// ---------- doubtful readings ----------
const impossible = (w, g) => (isNum(g) && (g > 250 || g < 0)) || (isNum(w) && (w > 200 || w < 0)) || (isNum(w) && isNum(g) && g < w - 0.5);

/** Runs of equal, unbroken readings that last `minMs` or more: calls hit(i) for every index in such a run. `kind(r)`: 'in' (extends the run), 'skip' (null, ignored) or 'break'. A gap in the readings ends a run. */
function longRuns(rs, t, kind, minMs, hit) {
  let start = -1, last = -1, members = [];
  const flush = () => { if (start >= 0 && t[last] - t[start] >= minMs) members.forEach(hit); start = -1; last = -1; members = []; };
  for (let i = 0; i < rs.length; i++) {
    if (i && t[i] - t[i - 1] > MAX_GAP) flush();
    const k = kind(rs[i], start >= 0 ? rs[start] : null);
    if (k === 'skip') { if (start >= 0) members.push(i); continue; }
    if (k === 'break') { flush(); continue; }
    if (start < 0) start = i;
    last = i;
    members.push(i);
  }
  flush();
}

/** Copy of a reading list (any order in, time order out) with doubtful values set to null, and how many readings were left out. kind: 'holfuy' | 'slf'. */
export function cleanReadings(list, kind) {
  const rs = (list || []).map((r) => ({ ...r, _t: Date.parse(r.at) })).filter((r) => Number.isFinite(r._t)).sort((a, b) => a._t - b._t);
  const t = rs.map((r) => r._t);
  const wind0 = rs.map((r) => (isNum(r.wind) ? r.wind : null)); // the original wind: the sun rule judges by it
  const hadWind = rs.map((r) => isNum(r.wind) || isNum(r.gust));
  const hadTemp = rs.map((r) => isNum(r.temp));
  // frozen wind sensor: 0 and 0 for 6 hours or more (readings with neither value neither extend nor break the run)
  longRuns(rs, t, (r) => (r.wind === 0 && r.gust === 0 ? 'in' : !isNum(r.wind) && !isNum(r.gust) ? 'skip' : 'break'), 6 * H, (i) => { rs[i].wind = null; rs[i].gust = null; });
  for (const r of rs) if (impossible(r.wind, r.gust)) { r.wind = null; r.gust = null; }
  // stuck temperature: exactly the same value for 12 hours or more
  longRuns(rs, t, (r, first) => (!isNum(r.temp) ? 'skip' : first && r.temp !== first.temp ? 'break' : 'in'), 12 * H, (i) => { rs[i].temp = null; });
  if (kind === 'slf') rs.forEach((r, i) => { if (isNum(r.rswr) && r.rswr > 300 && wind0[i] !== null && wind0[i] < 7) r.temp = null; }); // sensor heated by the sun
  // jump: more than 8 degrees from both neighbours (within 1 hour), in the same direction
  const tv = rs.map((r) => (isNum(r.temp) ? r.temp : null));
  const idx = tv.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
  for (let k = 1; k < idx.length - 1; k++) {
    const [p, i, n] = [idx[k - 1], idx[k], idx[k + 1]];
    if (t[i] - t[p] > H || t[n] - t[i] > H) continue;
    const [a, b] = [tv[i] - tv[p], tv[i] - tv[n]];
    if ((a > 8 && b > 8) || (a < -8 && b < -8)) rs[i].temp = null;
  }
  const leftOut = { wind: 0, temp: 0 };
  rs.forEach((r, i) => {
    if (hadWind[i] && !isNum(r.wind) && !isNum(r.gust)) leftOut.wind++;
    if (hadTemp[i] && !isNum(r.temp)) leftOut.temp++;
    delete r._t;
  });
  return { list: rs, leftOut };
}

// ---------- hours ----------
const maps = () => ({ wind: new Map(), gust: new Map(), temp: new Map() });

/** Readings -> hourly maps. A reading belongs to the hour before its stamp. */
function hoursFromReadings(list, kind) {
  const { list: rs, leftOut } = cleanReadings(list, kind);
  const by = new Map(); // UTC hour -> sums (Zurich is always a whole hour from UTC, so one UTC hour is one local hour)
  for (const r of rs) {
    const k = Math.floor((Date.parse(r.at) - 1) / H);
    let b = by.get(k);
    if (!b) by.set(k, (b = { w: [0, 0], g: [-Infinity, 0], t: [0, 0] }));
    if (isNum(r.wind)) { b.w[0] += r.wind; b.w[1]++; }
    if (isNum(r.gust)) { b.g[0] = Math.max(b.g[0], r.gust); b.g[1]++; }
    if (isNum(r.temp)) { b.t[0] += r.temp; b.t[1]++; }
  }
  const out = maps();
  let hours = 0;
  for (const k of [...by.keys()].sort((a, b) => a - b)) {
    const b = by.get(k);
    const label = localHour(k * H);
    if (b.w[1] >= MIN_PER_HOUR) out.wind.set(label, round(b.w[0] / b.w[1], 2));
    if (b.g[1] >= MIN_PER_HOUR) out.gust.set(label, round(b.g[0], 2));
    if (b.t[1] >= MIN_PER_HOUR) out.temp.set(label, round(b.t[0] / b.t[1], 2));
    if (b.w[1] === 1 || b.g[1] === 1 || b.t[1] === 1) hours++;
  }
  return { ...out, leftOut: { ...leftOut, hours } };
}

/** A MeteoSwiss hourly series: used as it is, only impossible wind values are left out. */
function hoursFromMs(s) {
  const out = maps();
  let wind = 0;
  const n = s?.time?.length ?? 0;
  for (let i = 0; i < n; i++) {
    let [w, g] = [s.wind?.[i], s.gust?.[i]];
    if (impossible(w, g)) { w = null; g = null; wind++; }
    if (isNum(w)) out.wind.set(s.time[i], w);
    if (isNum(g)) out.gust.set(s.time[i], g);
    if (isNum(s.temp?.[i])) out.temp.set(s.time[i], s.temp[i]);
  }
  return { ...out, leftOut: { wind, temp: 0, hours: 0 } };
}

// ---------- snow depth ----------
const labelCache = new Map();
/** Zurich hour label -> UTC milliseconds (the first moment if the hour happens twice). */
function labelMs(label) {
  let v = labelCache.get(label);
  if (v === undefined) {
    const base = Date.UTC(+label.slice(0, 4), +label.slice(5, 7) - 1, +label.slice(8, 10), +label.slice(11, 13));
    v = [1, 2].map((o) => base - o * H).find((c) => localHour(c) === label) ?? base - H;
    labelCache.set(label, v);
  }
  return v;
}

const depthIndexes = new WeakMap();
function depthIndex(readings) {
  let ix = depthIndexes.get(readings);
  if (!ix) {
    const rows = readings.flatMap((r) => (isNum(r?.hs) ? [[Date.parse(r.at), r.hs]] : [])).filter((x) => Number.isFinite(x[0])).sort((a, b) => a[0] - b[0]);
    ix = { t: rows.map((x) => x[0]), v: rows.map((x) => x[1]) };
    depthIndexes.set(readings, ix);
  }
  return ix;
}

/** Snow depth (cm) at a Zurich hour label: the median of the readings within 60 minutes either side, or null. */
export function depthAt(readings, label) {
  if (!Array.isArray(readings)) return null;
  const { t, v } = depthIndex(readings);
  const c = labelMs(label);
  let lo = 0, hi = t.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (t[m] < c - H) lo = m + 1; else hi = m; }
  const near = [];
  for (let i = lo; i < t.length && t[i] <= c + H; i++) near.push(v[i]);
  if (!near.length) return null;
  near.sort((a, b) => a - b);
  const m = near.length >> 1;
  return near.length % 2 ? near[m] : (near[m - 1] + near[m]) / 2;
}

const datesOf = (readings) => {
  const ix = readings.length ? depthIndex(readings) : { t: [] };
  if (!ix.t.length) return [];
  const out = [];
  for (let d = localParts(ix.t[0]).date, last = localParts(ix.t.at(-1)).date; d <= last; d = addDays(d, 1)) out.push(d);
  return out;
};

const AUTOMATIC = new Set(['PAR2', 'WFJ2', 'KLO2', 'DAV6', 'KLO3', 'DAV2', 'SLF2']);
const MANUAL = { weissfluhjoch: '5WJ0', davos: '5DF0', klosters: '5KK0' };
const RIDE_STATION = { weissfluhjoch: 'WFJ2', davos: 'SLF2' };
const PRECIP = { davos: 'DAV', klosters: 'KLA', weissfluhjoch: 'WFJ' };
const inSeason = (date) => { const m = +date.slice(5, 7); return m >= 11 || m <= 4; };

function snowOf(site, slf) {
  const out = { snow: new Map(), snowBasis: null };
  const manual = MANUAL[site.id];
  const rs = slf[manual ?? site.snow?.[0]];
  if (!Array.isArray(rs) || !rs.length) return out;
  if (manual) {
    out.snowBasis = 'measured';
    for (const r of rs) {
      if (!isNum(r?.hn)) continue;
      const ms = Date.parse(r.at);
      if (!Number.isFinite(ms)) continue;
      const p = localParts(ms);
      const day = addDays(p.date, -1); // the morning reading closes the day before
      if (p.hour >= 5 && p.hour <= 10 && inSeason(day) && !out.snow.has(day)) out.snow.set(day, round(r.hn));
    }
  } else if (AUTOMATIC.has(site.snow[0])) {
    out.snowBasis = 'depth';
    for (const d of datesOf(rs)) {
      if (!inSeason(d)) continue;
      const [a, b] = [depthAt(rs, at(d, 7)), depthAt(rs, at(addDays(d, 1), 7))];
      if (a !== null && b !== null) out.snow.set(d, round(Math.max(0, b - a)));
    }
  }
  return out;
}

function rideSnowOf(site, slf) {
  const out = new Map();
  const rs = slf[RIDE_STATION[site.id] ?? (site.id === 'klosters' ? null : site.snow?.[0])];
  if (!Array.isArray(rs)) return out;
  for (const d of datesOf(rs)) {
    const [d0, d1, d2, end] = [depthAt(rs, at(d, 8)), depthAt(rs, at(addDays(d, -1), 8)), depthAt(rs, at(addDays(d, -2), 8)), depthAt(rs, at(d, 16))];
    if ([d0, d1, d2, end].some((x) => x === null)) continue;
    out.set(d, { fresh: round(Math.max(0, d0 - d1)), older: round(Math.max(0, d1 - d2)), during: round(Math.max(0, end - d0)) });
  }
  return out;
}

// ---------- MeteoSwiss days ----------
const msDates = (s) => [...new Set((s?.time ?? []).map((t) => t.slice(0, 10)))];

/** Mean sun share of hours 8..15 as 0..100, per day, all 8 hours needed. */
function sunDays(s) {
  const out = new Map();
  if (!s?.time) return out;
  const by = new Map(s.time.map((t, i) => [t, s.sun?.[i]]));
  for (const d of msDates(s)) {
    const v = [];
    for (let h = 8; h <= 15; h++) { const x = by.get(at(d, h)); if (isNum(x)) v.push(x); }
    if (v.length === 8) out.set(d, mean(v) * 100);
  }
  return out;
}

/** Snow-day precipitation (T 07:00 to T+1 06:00), all 24 hours needed. */
function precipDays(s) {
  const out = new Map();
  if (!s?.time) return out;
  const by = new Map(s.time.map((t, i) => [t, s.precip?.[i]]));
  for (const d of msDates(s)) {
    let sum = 0, n = 0;
    for (let h = 7; h < 31; h++) { const x = by.get(h < 24 ? at(d, h) : at(addDays(d, 1), h - 24)); if (isNum(x)) { sum += x; n++; } }
    if (n === 24) out.set(d, round(sum));
  }
  return out;
}

// ---------- everything ----------
/** All eight sites' measured hours and days. Any input may be missing: the maps are then empty (never 0). */
export function buildSiteObs({ holfuy, slf, ms } = {}) {
  holfuy = holfuy || {}; slf = slf || {}; ms = ms || {};
  const sun = {};
  for (const c of ['WFJ', 'DAV', 'ARO']) sun[c] = sunDays(ms[c]);
  const precip = {};
  for (const c of new Set(Object.values(PRECIP))) precip[c] = precipDays(ms[c]);
  const hourCache = new Map();
  const hours = (w) => {
    const key = `${w.kind}:${w.code}`;
    if (!hourCache.has(key)) {
      const src = w.kind === 'holfuy' ? holfuy[String(w.code)] : w.kind === 'slf' ? slf[w.code] : null;
      hourCache.set(key, w.kind === 'meteoswiss' ? (ms[w.code] ? hoursFromMs(ms[w.code]) : null) : Array.isArray(src) ? hoursFromReadings(src, w.kind) : null);
    }
    return hourCache.get(key);
  };
  const out = {};
  for (const site of SITES) {
    const h = (site.wind && hours(site.wind)) || { ...maps(), leftOut: { wind: 0, temp: 0, hours: 0 } };
    const own = sun[{ weissfluhjoch: 'WFJ', davos: 'DAV' }[site.id]];
    const sunMap = new Map(), spread = new Map();
    if (own) for (const [d, v] of own) sunMap.set(d, round(v));
    else if (site.id !== 'klosters') { // the five areas, Pischa and Rinerhorn included
      for (const [d, v] of sun.WFJ) {
        const trio = [v, sun.DAV.get(d), sun.ARO.get(d)];
        if (trio.some((x) => x === undefined)) continue;
        sunMap.set(d, round(mean(trio)));
        spread.set(d, round(Math.max(...trio) - Math.min(...trio)));
      }
    }
    out[site.id] = {
      wind: h.wind, gust: h.gust, temp: h.temp,
      precip: PRECIP[site.id] ? precip[PRECIP[site.id]] : new Map(),
      sun: sunMap, sunSpread: spread,
      ...snowOf(site, slf),
      rideSnow: rideSnowOf(site, slf),
      leftOut: h.leftOut,
    };
  }
  return out;
}

// ---------- MeteoSwiss, recent hours ----------
const GEO = 'https://data.geo.admin.ch';
const TAIL_BYTES = 150000;
const MS_STATIONS = [
  { code: 'WFJ', slug: 'wfj', coll: 'ogd-smn' }, { code: 'DAV', slug: 'dav', coll: 'ogd-smn' }, { code: 'ARO', slug: 'aro', coll: 'ogd-smn' },
  { code: 'KLA', slug: 'kla', coll: 'ogd-smn-precip' }, // a rain gauge
];

/** Hourly series { WFJ, DAV, ARO, KLA } = { time, temp, precip, sun, wind, gust }, as lib/obs.mjs fetchObservations does. Any file failing throws: the run stops and tries again the next day. */
export async function fetchMsHours({ fetchText = getText } = {}) {
  const out = {};
  await Promise.all(MS_STATIONS.map(async (st) => {
    const base = `${GEO}/ch.meteoschweiz.${st.coll}/${st.slug}/${st.coll}_${st.slug}_h`;
    const [now, recent] = await Promise.all([
      fetchText(`${base}_now.csv`),
      fetchText(`${base}_recent.csv`, { headers: { Range: `bytes=-${TAIL_BYTES}` } }),
    ]);
    if (now.status !== 200) throw new Error(`MeteoSwiss station ${st.code} (now): ${now.status}`);
    if (recent.status !== 200 && recent.status !== 206) throw new Error(`MeteoSwiss station ${st.code} (recent): ${recent.status}`);
    const header = now.text.split('\n')[0];
    const tail = recent.text.split('\n').filter(Boolean);
    if (recent.status === 206) tail.shift(); // the first line is cut off
    const map = parseObsCsv(`${header}\n${tail.join('\n')}`, st.code, '0000-01-01');
    for (const [k, v] of parseObsCsv(now.text, st.code, '0000-01-01')) map.set(k, v); // the newer file wins
    const time = [...map.keys()].sort();
    const s = { time };
    for (const f of ['temp', 'precip', 'sun', 'wind', 'gust']) s[f] = time.map((t) => map.get(t)[f]);
    out[st.code] = s;
  }));
  return { WFJ: out.WFJ, DAV: out.DAV, ARO: out.ARO, KLA: out.KLA };
}
