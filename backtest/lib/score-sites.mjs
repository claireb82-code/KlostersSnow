// Stage 2 of the back-testing plan (Backtesting_Plan.md, "Stage 2"): score the saved forecasts of the eight sites against what was
// measured, one target day at a time (scoreDay), and sum the days into the figures the page shows (summarizeSites).
// Pure: no fetch, no store, no clock. Inputs are never changed.
//
// A DayScore keeps only sums per block, so any period is a sum of days and nothing has to be worked out again:
//   fc[fid][lead] = { w, g, t, d }: wind, gust, temperature as 4 blocks [sum of (forecast - measured), sum of |forecast - measured|] or null,
//   d = the forecast daily values in DAILY_VARS order. `yard` is the yardstick "like the last day measured before the forecast was saved".
import { rate } from '../../lib/ride.mjs';
import { band } from '../../lib/accuracy.mjs';
import { addDays, at, localParts } from '../../lib/time.mjs';
import { SITES } from './sites.mjs';

export const MAX_LEAD = 14;
export const STRONG_GUST = 50; // km/h
export const MIN_DAYS = 20;
// 1: first version. 2: the strongest forecast gust of the day is null when the forecast lacks a gust for any measured riding hour (before, a hole in an early block was skipped).
export const SCORE_V = 2;
/** Snow stations in sheltered spots (4 to 5 km/h on average): they say little about wind on the ski area, and the forecast with the least wind would always win. */
const SHELTERED = new Set(['pischa', 'rinerhorn']);
const WINDY_VARS = new Set(['wind', 'gust', 'strong', 'ride']);
const REST = [0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23];
/** Hours of the blocks: am, mid, pm (the riding day, 08:00 to 16:00) and the rest. */
export const BLOCKS = [[8, 9, 10], [11, 12, 13], [14, 15], REST];
const BLOCK_MIN = [2, 2, 2, 12]; // measured hours a block needs to count
const BLOCK_NAMES = ['am', 'mid', 'pm'];
export const HOURLY_VARS = ['wind', 'gust', 'temp'];
export const DAILY_VARS = ['snow', 'precip', 'sun', 'gustmax', 'ride'];
const FIELD = { wind: 'w', gust: 'g', temp: 't' };
const DAY_H = [8, 9, 10, 11, 12, 13, 14, 15];
const r1 = (v) => Math.round(v * 10) / 10;

const labelCache = new Map();
/** The 24 hour labels of a date. */
function dayLabels(date) {
  let l = labelCache.get(date);
  if (!l) {
    if (labelCache.size > 5000) labelCache.clear();
    l = Array.from({ length: 24 }, (_, h) => at(date, h));
    labelCache.set(date, l);
  }
  return l;
}
/** The snow day of T: 07:00 to 07:00. */
const snowDay = (T) => [...dayLabels(T).slice(7), ...dayLabels(addDays(T, 1)).slice(0, 7)];

// ---- Forecasts ------------------------------------------------------------------------------------------------------------------
const beforeSix = (rec) => {
  if (!rec.fetched_at || !rec.local_date) return false;
  const p = localParts(Date.parse(rec.fetched_at));
  return p.date < rec.local_date || (p.date === rec.local_date && p.hour < 6);
};

/**
 * The records saved on one day -> { [siteId]: { [fid]: { exact, zero, hourly } } }. `zero`: may count at lead 0 (saved before 06:00 or rebuilt).
 * MeteoSwiss summit points are `nearby` (exact false): shown, never ranked.
 */
export function forecastsOf(records) {
  const out = {};
  for (const rec of records || []) {
    const zero = !!rec.backfilled || beforeSix(rec);
    for (const s of rec.sources || []) {
      if (!s?.hourly?.time) continue;
      const put = (siteId, fid, exact) => { const m = (out[siteId] ||= {}); if (!m[fid]) m[fid] = { exact, zero, hourly: s.hourly }; };
      if (s.site && s.model) put(s.site, s.model, true);
      else if (s.site && String(s.id).startsWith('mn_')) put(s.site, 'metno', true);
      else if (!s.site) for (const site of SITES) if (site.ms_point?.id === s.id) put(site.id, 'meteoswiss', site.ms_point.match === 'same place');
    }
  }
  return out;
}

const colCache = new WeakMap();
/** Map hour label -> value of one variable of a saved hourly series (built once). */
function column(hourly, v) {
  let c = colCache.get(hourly);
  if (!c) { c = {}; colCache.set(hourly, c); }
  if (!c[v]) {
    const m = new Map(), col = hourly[v];
    if (col) hourly.time.forEach((t, i) => { if (col[i] != null) m.set(t, col[i]); });
    c[v] = m;
  }
  return c[v];
}

// ---- Measured day ---------------------------------------------------------------------------------------------------------------
/** Measured blocks, daily values and ride score of one site on day T. vals[v][b] = [[hour, value]] of a block that counts. */
function measuredDay(so, T) {
  const lab = dayLabels(T);
  const n = {}, vals = {};
  for (const v of HOURLY_VARS) {
    n[v] = [0, 0, 0, 0]; vals[v] = [[], [], [], []];
    const map = so[v];
    if (!map?.size) continue;
    BLOCKS.forEach((hrs, b) => {
      const arr = [];
      for (const h of hrs) { const x = map.get(lab[h]); if (x != null) arr.push([h, x]); }
      if (arr.length >= BLOCK_MIN[b]) { n[v][b] = arr.length; vals[v][b] = arr; }
    });
  }
  const dayOk = (v) => n[v][0] > 0 && n[v][1] > 0 && n[v][2] > 0;
  const flat = (v) => [0, 1, 2].flatMap((b) => vals[v][b].map(([, x]) => x));
  const o = { snow: so.snow?.get(T) ?? null, precip: so.precip?.get(T) ?? null, sun: so.sun?.get(T) ?? null, gustmax: null, ride: null };
  if (o.snow != null) o.snow = r1(o.snow);
  if (o.precip != null) o.precip = r1(o.precip);
  if (o.sun != null) o.sun = r1(o.sun);
  if (dayOk('gust')) o.gustmax = r1(Math.max(...flat('gust')));
  const rs = so.rideSnow?.get(T);
  if (so.sun?.get(T) != null && rs && dayOk('wind') && dayOk('gust') && dayOk('temp')) {
    const w = flat('wind');
    o.ride = rate({ fresh: rs.fresh, older: rs.older, during: rs.during * 9 / 8, sun: so.sun.get(T) / 100, hi: Math.max(...flat('temp')), wind: w.reduce((a, b) => a + b, 0) / w.length, gust: Math.max(...flat('gust')) }).score;
  }
  return { n, vals, o };
}
const hasAny = (m) => HOURLY_VARS.some((v) => m.n[v].some((x) => x > 0)) || Object.values(m.o).some((x) => x != null);

// ---- One forecast (or the yardstick) against the measured day -------------------------------------------------------------------
/** The 4 blocks of one variable: [sum, sum of abs] where every measured hour of the block has a forecast value, else null. */
function blocksOf(m, v, valAt, lead) {
  const out = [null, null, null, null];
  let any = false;
  for (let b = 0; b < 4; b++) {
    if (!m.n[v][b] || (lead === 0 && b === 3)) continue;
    let s = 0, a = 0, ok = true;
    for (const [h, x] of m.vals[v][b]) {
      const f = valAt(v, h);
      if (f == null) { ok = false; break; }
      s += f - x; a += Math.abs(f - x);
    }
    if (ok) { out[b] = [r1(s), r1(a)]; any = true; }
  }
  return any ? out : null;
}

const sumOver = (get, v, labels) => { let s = 0; for (const l of labels) { const x = get(v, l); if (x == null) return null; s += x; } return s; };

/** The forecast values of v at every measured riding hour (blocks am, mid, pm), or null if the forecast lacks any one of them. */
function ridingHours(m, v, get, lab) {
  const x = [];
  for (const b of [0, 1, 2]) for (const [h] of m.vals[v][b]) { const f = get(v, lab[h]); if (f == null) return null; x.push(f); }
  return x;
}

/** Daily values of a forecast, in DAILY_VARS order (null where not measured or not covered). */
function dailyOf(m, get, T, lead, so) {
  const d = [null, null, null, null, null];
  const lab = dayLabels(T);
  if (m.o.snow != null) { const s = sumOver(get, 'snow', snowDay(T)); if (s != null) d[0] = r1(s); }
  if (m.o.precip != null) { const s = sumOver(get, 'precip', snowDay(T)); if (s != null) d[1] = r1(s); }
  const sunSum = m.o.sun != null || m.o.ride != null ? sumOver(get, 'sun', DAY_H.map((h) => lab[h])) : null;
  if (m.o.sun != null && sunSum != null) d[2] = r1((sunSum / 8) * 100);
  if (m.o.gustmax != null) {
    const g = ridingHours(m, 'gust', get, lab);
    if (g?.length) d[3] = r1(Math.max(...g));
  }
  if (m.o.ride != null && sunSum != null) {
    const rs = so.rideSnow.get(T);
    const fresh = lead === 0 ? rs.fresh : sumOver(get, 'snow', [...dayLabels(addDays(T, -1)).slice(8), ...lab.slice(0, 8)]);
    const older = lead <= 1 ? rs.older : sumOver(get, 'snow', [...dayLabels(addDays(T, -2)).slice(8), ...dayLabels(addDays(T, -1)).slice(0, 8)]);
    const during = sumOver(get, 'snow', DAY_H.map((h) => lab[h]));
    const w = ridingHours(m, 'wind', get, lab), g = ridingHours(m, 'gust', get, lab), t = ridingHours(m, 'temp', get, lab);
    if (fresh != null && older != null && during != null && w && g && t) {
      d[4] = rate({ fresh, older, during: during * 9 / 8, sun: sunSum / 8, hi: Math.max(...t), wind: w.reduce((a, b) => a + b, 0) / w.length, gust: Math.max(...g) }).score;
    }
  }
  return d;
}

const entryOf = (w, g, t, d) => (w || g || t || d.some((x) => x != null) ? { w, g, t, d: d.some((x) => x != null) ? d : null } : null);

/**
 * Score target day `target`. forecastsByDay: Map(D -> forecastsOf(records of D)); obs: buildSiteObs() result.
 * Sites without any measurement that day are left out.
 */
export function scoreDay({ target, forecastsByDay, obs }) {
  const sites = {};
  for (const site of SITES) {
    const so = obs?.[site.id];
    if (!so) continue;
    const m = measuredDay(so, target);
    if (!hasAny(m)) continue;
    const n = {};
    for (const v of HOURLY_VARS) n[v] = m.n[v];
    const fc = {};
    const put = (fid, lead, e) => { if (e) (fc[fid] ||= {})[lead] = e; };
    for (let lead = 0; lead <= MAX_LEAD; lead++) {
      const fs = forecastsByDay?.get?.(addDays(target, -lead))?.[site.id];
      if (fs) {
        for (const [fid, f] of Object.entries(fs)) {
          if (lead === 0 && !f.zero) continue;
          const lab = dayLabels(target);
          const get = (v, label) => column(f.hourly, v).get(label) ?? null;
          const valAt = (v, h) => get(v, lab[h]);
          put(fid, lead, entryOf(blocksOf(m, 'wind', valAt, lead), blocksOf(m, 'gust', valAt, lead), blocksOf(m, 'temp', valAt, lead), dailyOf(m, get, target, lead, so)));
        }
      }
      // Yardstick: the values measured on the last full day before saving (D-1), the same hour of the day; snow and rain from D-2.
      const prev = addDays(target, -(lead + 1));
      const shifted = dayLabels(prev);
      const valAt = (v, h) => so[v]?.get(shifted[h]) ?? null;
      const mp = measuredDay(so, prev);
      const d = [null, null, null, null, null];
      if (m.o.snow != null) d[0] = so.snow?.get(addDays(prev, -1)) != null ? r1(so.snow.get(addDays(prev, -1))) : null;
      if (m.o.precip != null) d[1] = so.precip?.get(addDays(prev, -1)) != null ? r1(so.precip.get(addDays(prev, -1))) : null;
      if (m.o.sun != null) d[2] = mp.o.sun;
      if (m.o.gustmax != null) d[3] = mp.o.gustmax;
      if (m.o.ride != null) d[4] = mp.o.ride;
      put('yard', lead, entryOf(blocksOf(m, 'wind', valAt, lead), blocksOf(m, 'gust', valAt, lead), blocksOf(m, 'temp', valAt, lead), d));
    }
    sites[site.id] = { n, o: m.o, fc };
  }
  return { v: SCORE_V, date: target, sites };
}

// ---- Summary --------------------------------------------------------------------------------------------------------------------
function mulberry32(a) {
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const WEATHERS = ['wind', 'gust', 'temp', 'sun', 'snow', 'precip', 'ride', 'strong'];
const DAILY_IDX = { snow: 0, precip: 1, sun: 2, strong: 3, ride: 4 };
const OBS_KEY = { snow: 'snow', precip: 'precip', sun: 'sun', strong: 'gustmax', ride: 'ride' };
const DEC = { wind: 1, gust: 1, temp: 2, sun: 1, snow: 1, precip: 1, ride: 1 };
const rd = (x, w) => { const k = 10 ** (DEC[w] ?? 1); return Math.round(x * k) / k; };

/** Sums of fid over the units of `days` (only units where `need`, if given, also has a value). */
function agg(days, fid, need, pick = () => true) {
  let h = 0, s = 0, a = 0;
  for (const day of days) for (const u of day.units) {
    if (!u.rec[fid] || (need && !u.rec[need]) || !pick(u)) continue;
    h += u.h; s += u.rec[fid][0]; a += u.rec[fid][1];
  }
  return { h, s, a };
}
const stat = (g, w) => (g.h ? { mae: rd(g.a / g.h, w), bias: rd(g.s / g.h, w), n: g.h } : { mae: null, bias: null, n: 0 });

/** Who is clearly worse than the leader when the shared days are resampled in runs of 5 (circular). */
function decide(ranked, days, seed, resamples) {
  const N = days.length;
  const mae = {};
  for (const f of ranked) { const g = agg(days, f); mae[f] = g.a / g.h; }
  const order = [...ranked].sort((x, y) => mae[x] - mae[y] || (x < y ? -1 : 1));
  const leader = order[0];
  const ph = new Float64Array(2 * N + 1);
  const pa = {};
  for (const f of ranked) pa[f] = new Float64Array(2 * N + 1);
  const dayH = days.map((day) => day.units.reduce((t, u) => t + u.h, 0));
  const dayA = {};
  for (const f of ranked) dayA[f] = days.map((day) => day.units.reduce((t, u) => t + u.rec[f][1], 0));
  for (let i = 0; i < 2 * N; i++) {
    ph[i + 1] = ph[i] + dayH[i % N];
    for (const f of ranked) pa[f][i + 1] = pa[f][i] + dayA[f][i % N];
  }
  const rnd = mulberry32(seed);
  const k = Math.ceil(N / 5);
  const wins = {};
  for (const f of order) wins[f] = 0;
  const tot = {};
  for (let r = 0; r < resamples; r++) {
    let H = 0;
    for (const f of ranked) tot[f] = 0;
    for (let i = 0; i < k; i++) {
      const s = Math.floor(rnd() * N), len = Math.min(5, N - 5 * i);
      H += ph[s + len] - ph[s];
      for (const f of ranked) tot[f] += pa[f][s + len] - pa[f][s];
    }
    for (const f of order) if (f !== leader && tot[leader] / H < tot[f] / H) wins[f]++;
  }
  const top = [leader, ...order.slice(1).filter((f) => wins[f] / resamples < 0.9)];
  return { leader, top };
}

function cellOf(site, w, fids, seed, resamples) {
  const daily = w in DAILY_IDX;
  const hv = daily ? null : w;
  // fid -> Map(date -> { sd, e, blocks | f, o }) for the days that have a value
  const present = {};
  for (const [fid, list] of Object.entries(fids)) {
    const m = new Map();
    for (const { date, sd, e } of list) {
      if (daily) {
        const f = e.d?.[DAILY_IDX[w]], o = sd.o[OBS_KEY[w]];
        if (f != null && o != null) m.set(date, { sd, f, o });
      } else {
        const b = e[FIELD[hv]];
        if (b && b.some((x) => x)) m.set(date, { sd, b, rest: b[3] });
      }
    }
    if (m.size) present[fid] = m;
  }
  const exact = (f) => f !== 'yard' && (f !== 'meteoswiss' || site.ms_point?.match === 'same place');
  const exacts = Object.keys(present).filter(exact).sort();
  if (!exacts.length) return null;
  const most = Math.max(...exacts.map((f) => present[f].size));
  const ranked = exacts.filter((f) => present[f].size >= 0.6 * most);
  const others = Object.keys(present).filter((f) => !ranked.includes(f) && (f === 'yard' || !exact(f))).sort();
  const first = present[ranked[0]];
  const days = [];
  let dry = 0;
  for (const date of first.keys()) {
    if (!ranked.every((f) => present[f].has(date))) continue;
    const sd = first.get(date).sd;
    const units = [];
    if (daily) {
      const o = first.get(date).o;
      if ((w === 'snow' || w === 'precip') && o < 1 && ranked.every((f) => present[f].get(date).f < 1)) { dry++; continue; }
      const rec = {}, fo = {};
      for (const f of [...ranked, ...others]) { const x = present[f].get(date); if (x) { rec[f] = [x.f - o, Math.abs(x.f - o)]; fo[f] = [x.f, o]; } }
      units.push({ b: 0, h: 1, rec, fo });
    } else {
      for (let b = 0; b < 3; b++) {
        if (!ranked.every((f) => present[f].get(date).b[b])) continue;
        const rec = {};
        for (const f of [...ranked, ...others]) { const x = present[f].get(date)?.b[b]; if (x) rec[f] = x; }
        units.push({ b, h: sd.n[hv][b], rec });
      }
      if (units.reduce((t, u) => t + u.h, 0) < 4) continue;
    }
    days.push({ date, units });
  }
  if (!days.length && !dry) return null;
  const cell = { days: days.length };
  if (!daily) cell.hours = days.reduce((t, d) => t + d.units.reduce((x, u) => x + u.h, 0), 0);
  if (dry) cell.dry_days = dry;
  const stats = (f, need) => stat(agg(days, f, need), w);
  cell.rows = {};
  for (const f of ranked) cell.rows[f] = stats(f);
  if (!daily) {
    for (const f of ranked) {
      const blocks = {};
      BLOCK_NAMES.forEach((name, b) => { const g = agg(days, f, null, (u) => u.b === b); if (g.h) blocks[name] = rd(g.s / g.h, w); });
      const restDays = [];
      for (const date of first.keys()) {
        if (!ranked.every((x) => present[x].get(date)?.rest)) continue;
        const h = first.get(date).sd.n[hv][3];
        restDays.push({ units: [{ h, rec: Object.fromEntries(ranked.map((x) => [x, present[x].get(date).rest])) }] });
      }
      if (restDays.length) blocks.rest = stat(agg(restDays, f), w);
      cell.rows[f].blocks = blocks;
    }
  }
  if (w === 'ride') {
    for (const f of ranked) {
      const hit = days.filter((d) => band(d.units[0].fo[f][0]) === band(d.units[0].fo[f][1])).length;
      cell.rows[f].band = days.length ? Math.round((hit / days.length) * 100) : null;
    }
  }
  if (w === 'strong') {
    const counts = (f) => {
      let n = 0, strong = 0, caught = 0, fa = 0, missed = 0;
      for (const d of days) {
        const x = d.units[0].fo[f];
        if (!x) continue;
        n++;
        const fs = x[0] >= STRONG_GUST, os = x[1] >= STRONG_GUST;
        if (os) strong++;
        if (fs && os) caught++; else if (fs) fa++; else if (os) missed++;
      }
      return { n, strong_days: strong, caught, false_alarms: fa, missed };
    };
    for (const f of ranked) cell.rows[f] = counts(f);
    cell.nearby = {};
    for (const f of others) if (f !== 'yard' && days.some((d) => d.units[0].fo[f])) cell.nearby[f] = counts(f);
    cell.yard = null;
    cell.yard_beaten = {};
    const strongN = cell.rows[ranked[0]].strong_days;
    cell.verdict = days.length >= MIN_DAYS && strongN >= 5 ? 'shown' : 'few';
    cell.best = null;
    cell.top = [];
    return cell;
  }
  cell.nearby = {};
  for (const f of others) if (f !== 'yard') { const s = stats(f, null); if (s.n) cell.nearby[f] = s; }
  cell.yard = null;
  cell.yard_beaten = {};
  if (others.includes('yard')) {
    const y = stats('yard');
    if (y.n) {
      cell.yard = { mae: y.mae, n: y.n };
      const ya = agg(days, 'yard');
      for (const f of ranked) { const g = agg(days, f, 'yard'); cell.yard_beaten[f] = g.a / g.h < ya.a / ya.h; }
    }
  }
  if (days.length < MIN_DAYS) { cell.verdict = 'few'; cell.best = null; cell.top = []; return cell; }
  if (ranked.length === 1) { cell.verdict = 'only'; cell.best = null; cell.top = [ranked[0]]; return cell; }
  const { leader, top } = decide(ranked, days, seed, resamples);
  cell.top = top;
  cell.verdict = top.length === 1 ? 'winner' : 'close';
  cell.best = top.length === 1 ? leader : null;
  return cell;
}

/** DayScores (any order) -> the figures of the page: per site, weather and lead, the ranked forecasts, yardstick and verdict. */
export function summarizeSites({ days, kind, label = null, nowIso, seed = 1, resamples = 500 }) {
  const list = [...(days || [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const bySite = {};
  for (const ds of list) {
    for (const [sid, sd] of Object.entries(ds.sites || {})) {
      const S = (bySite[sid] ||= { days: 0, leads: {} });
      S.days++;
      for (const [fid, byLead] of Object.entries(sd.fc || {})) {
        for (const [lead, e] of Object.entries(byLead)) ((S.leads[lead] ||= {})[fid] ||= []).push({ date: ds.date, sd, e });
      }
    }
  }
  const sites = {};
  for (const site of SITES) {
    const S = bySite[site.id];
    if (!S) continue;
    const weather = {};
    for (const w of WEATHERS) {
      const by_lead = {};
      for (const lead of Object.keys(S.leads).map(Number).sort((a, b) => a - b)) {
        const c = cellOf(site, w, S.leads[lead], seed, resamples);
        if (c && c.verdict !== 'few' && SHELTERED.has(site.id) && WINDY_VARS.has(w)) Object.assign(c, { verdict: 'sheltered', best: null, top: [] });
        if (c) by_lead[lead] = c;
      }
      if (Object.keys(by_lead).length) weather[w] = { by_lead };
    }
    sites[site.id] = { days: S.days, weather };
  }
  return {
    schema: 1, kind, label, updated_at: nowIso, strong_gust: STRONG_GUST, min_days: MIN_DAYS,
    first_day: list.length ? list[0].date : null, last_day: list.length ? list[list.length - 1].date : null, days: list.length, sites,
  };
}
