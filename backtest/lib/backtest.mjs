// The back-testing app: scores every forecast the dashboard saved (its snapshots, lib/snapshots.mjs) against what the MeteoSwiss
// stations measured, for every day ahead, not only 1 and 3. It shares this repo's code with the dashboard (decided 18 Dec 2026, see
// suggestions.md, section 2): it reads the dashboard's snapshots and accuracy log from the same Redis database, never writes them, and
// keeps everything of its own under keys that start with `backtest:`.
//
// One run (daily, from Vercel Schedules, see backtest/vercel.json):
//  1. read what it has, plus the dashboard's accuracy log (read-only). A failed read stops the run: an outage must never look like an
//     empty store, or the next writes would wipe what is kept;
//  2. fetch the station measurements (MeteoSwiss Weissfluhjoch and Davos, hourly) and the SLF snow depths, and add them to its own
//     record, which it keeps for good (the dashboard keeps only 60 days);
//  3. import the dashboard's accuracy log rows issued before the first snapshot (the "legacy" rows, flags kept: `backfill`, `snow_only`,
//     `ride_legacy`), again at every run until the dashboard stops keeping that log;
//  4. score each day that is over and fully measured: for every day it was forecast on (up to MAX_LEAD days before), the FIRST snapshot
//     of that day counts (the same rule as the accuracy log), each source's forecast for the day against the measurements at its height;
//  5. write the scored days (one hash per month, one field per day) and the summary the page reads.
import { addDays, todayLocal, localParts } from '../../lib/time.mjs';
import { stationFor, OBS_STATIONS, fetchObservations } from '../../lib/obs.mjs';
import { fetchStations } from '../../lib/slf.mjs';
import { observedDays, obsFrom, snowCheck, metrics, combinedRide, rerateForecasts, mergeObs, summarizeHistory } from '../../lib/accuracy.mjs';
import { decodeSnapshot, snapshotDays, dayKey } from '../../lib/snapshots.mjs';
import { RIDE_VERSION } from '../../lib/ride.mjs';
import { CK } from './collect.mjs';

export const MAX_LEAD = 14; // the longest range of any source (ECMWF IFS)
const EXPIRE_DAYS = 45; // a day still not fully measured after this is scored with what there is
const MAX_DATES_PER_RUN = 10; // keeps a run well inside the function's time limit; the rest follow at the next run
const SNOW_FILL_DAYS = 45; // empty snow checks are filled again for entries this young (the readings arrive after the day is scored)
const SLF_DAYS = 7; // the collected SLF readings of this many days before today are read at every run
const STORAGE_LIMIT_MB = 250; // Upstash free plan: 256 MB, kept a little under
const STORAGE_WARN_PCT = 60;
const MIN_GAP_MS = 60 * 60e3; // a run within an hour of the last one does nothing (anyone can call /api/refresh)
export const DASHBOARD_LOG = 'accuracy_log.json';
export const K = {
  obs: 'backtest:obs.json', hs: 'backtest:hs_daily.json', legacy: 'backtest:legacy.json', summary: 'backtest:summary.json',
  months: 'backtest:months', scores: (month) => `backtest:scores:${month}`, lock: 'backtest:lock',
};

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);
const keyOf = (r) => `${r.target_date}|${r.source_id}|${r.lead_days}`;

/** Every date from a to b, both included. */
function dateRange(a, b) {
  const out = [];
  for (let d = a; d <= b; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * The rows one snapshot gives for one target day: each source's daily forecast, in the accuracy log's row layout plus the fetch time
 * and model run. Part days (`partial`, e.g. Met.no's last day) are left out. `ride.partial` only means that the snow look-back (the 48 h
 * before the riding day) starts before the source's data, which is always so for Met.no one day ahead: that rating is what visitors saw
 * and what the accuracy log scores, so it counts, marked `ride_partial` (older snow may be too low). Ratings from an older formula are re-rated from their saved inputs (rerateForecasts).
 */
export function rowsFromSnapshot(rec, target) {
  const lead = daysBetween(rec.local_date, target);
  if (lead < 1) return [];
  const rows = [];
  for (const s of rec.sources) {
    const day = s.days?.find((d) => d.date === target);
    if (!day || day.tmax_c == null || day.partial) continue;
    rows.push({
      id: `${target}-${s.id}-L${lead}`, target_date: target, source_id: s.id, source: s.label, elevation_m: s.elevation_m, lead_days: lead,
      forecast_issued: rec.local_date, fetched_at: rec.fetched_at, model_run: s.model_run ?? null, station: stationFor(s.elevation_m).code,
      fc: {
        tmax_c: day.tmax_c, tmin_c: day.tmin_c, precip_mm: day.precip_mm, snow_cm: day.snow_cm, sun_pct: day.sun_pct,
        wind_kmh: day.wind_kmh, gust_kmh: day.gust_kmh,
        ride_score: day.ride?.score ?? null, ride_type: day.ride?.type ?? null,
        ride_v: rec.ride?.version ?? null, ride_in: day.ride?.in || null, ...(day.ride?.partial ? { ride_partial: true } : {}),
      },
      snow_estimated: /estimated/.test(s.basis?.snow || ''), status: 'pending', obs: null, snow_check: null,
    });
  }
  rerateForecasts(rows);
  return rows;
}

/** The first snapshot saved on a day (the one that counts), read once per run. */
function firstSnapshotReader(store) {
  const cache = new Map();
  return (day) => {
    if (!cache.has(day)) {
      cache.set(day, (async () => {
        const keys = (await store.hkeys(dayKey(day))).sort();
        if (!keys.length) return null;
        const b64 = await store.hget(dayKey(day), keys[0]);
        return b64 ? decodeSnapshot(b64) : null;
      })());
    }
    return cache.get(day);
  };
}

/** Station days as they read at a height, worked out once per run. */
function observedReader(obs) {
  const cache = new Map();
  return (code, heightM) => {
    const k = `${code}@${heightM}`;
    if (!cache.has(k)) cache.set(k, observedDays(obs[code], OBS_STATIONS.find((x) => x.code === code).elevation_m, heightM));
    return cache.get(k);
  };
}

/** True when both stations have a complete record of the day. */
const fullyMeasured = (daysAt, date) => OBS_STATIONS.every((st) => { const d = daysAt(st.code, st.elevation_m).get(date); return d && !d.partial && d.tmax_c != null; });

/** Score one target day from the first snapshot of each day before it. */
export async function scoreDate({ target, snapDays, readFirst, daysAt, hsDaily, obs, nowIso }) {
  const rows = [];
  for (let lead = 1; lead <= MAX_LEAD; lead++) {
    const issued = addDays(target, -lead);
    if (!snapDays.has(issued)) continue;
    const rec = await readFirst(issued);
    if (rec) rows.push(...rowsFromSnapshot(rec, target));
  }
  for (const r of rows) {
    const d = daysAt(r.station, r.elevation_m).get(target);
    if (d && !d.partial && d.tmax_c != null) { r.obs = obsFrom(d); r.status = 'scored'; }
    else r.status = 'expired';
    if (r.fc.snow_cm != null) r.snow_check = snowCheck({ hs_daily: hsDaily, obs }, r);
  }
  return { date: target, ride_v: RIDE_VERSION, scored_at: nowIso, rows };
}

/** The dashboard's accuracy log rows from before the snapshots began, marked `legacy`; all their own flags are kept as they are. */
export function importLegacy(log, firstSnapshotDay) {
  const rows = (log?.rows || []).filter((r) => !firstSnapshotDay || r.forecast_issued < firstSnapshotDay).map((r) => ({ ...r, legacy: true }));
  return { imported_at: null, from_updated_at: log?.updated_at ?? null, first_snapshot_day: firstSnapshotDay, backfill: log?.backfill ?? null, rows };
}

/** Add the SLF end-of-day snow depths (newer readings win); never removes a day. */
function mergeHs(...sources) {
  const out = {};
  for (const src of sources) for (const [code, days] of Object.entries(src || {})) out[code] = { ...(out[code] || {}), ...days };
  return out;
}

/** End-of-day snow depth from one station's collected readings (a saved array): the last non-null `hs` in Zurich hour 23 of that day. */
function endOfDayHs(raw, day) {
  if (!raw) return null;
  const hit = decodeSnapshot(raw).filter((x) => x.hs != null && (({ date, hour }) => date === day && hour === 23)(localParts(Date.parse(x.at)))).sort((a, b) => (a.at < b.at ? -1 : 1));
  return hit.length ? hit[hit.length - 1].hs : null;
}

/**
 * The storage estimate (the Redis free plan has 256 MB; collection stops being saved when it is full). `perDay[kind]` is the stored
 * size of one recent day of that kind and how many days there are; `memoryBytes` is what the run holds of its own records.
 */
export function estimateStorage({ perDay, memoryBytes, limitMb = STORAGE_LIMIT_MB }) {
  const bytes = Object.values(perDay).reduce((sum, k) => sum + k.bytes * k.days, memoryBytes);
  const mb = bytes / 1048576, pct = Math.round((mb / limitMb) * 100);
  return { used_mb: Math.round(mb * 10) / 10, limit_mb: limitMb, pct, warn: pct >= STORAGE_WARN_PCT };
}

/** Stored bytes of the most recent day (yesterday first, up to 3 days back) that has data: field names plus values. */
async function recentDayBytes(store, keyOf, today) {
  for (let i = 1; i <= 3; i++) {
    const h = await store.hgetall(keyOf(addDays(today, -i)));
    const fields = Object.entries(h || {});
    if (fields.length) return fields.reduce((n, [f, v]) => n + Buffer.byteLength(f) + Buffer.byteLength(String(v)), 0);
  }
  return 0;
}

const bySource = (rows, leads) => {
  const ids = [...new Set(rows.map((r) => r.source_id))];
  return ids.map((id) => {
    const mine = rows.filter((r) => r.source_id === id);
    const by_lead = { all: metrics(mine) };
    for (const l of leads) by_lead[l] = metrics(mine.filter((r) => r.lead_days === l));
    return { id, label: mine[0].source, elevation_m: mine[0].elevation_m, station: mine[0].station, scored: mine.length, by_lead };
  }).sort((a, b) => a.elevation_m - b.elevation_m || (a.label < b.label ? -1 : 1));
};

/**
 * What the page shows. The live record is every scored snapshot row plus the legacy rows that were saved live (not rebuilt), the
 * snapshot row winning where both exist. `check` puts the 1- and 3-day results next to the dashboard's own scoreboard, worked out over
 * the same days, for running both side by side until they agree (suggestions.md, order of work, step 3).
 */
export function summarizeBacktest({ entries, legacy, dash, snapDays, today, nowIso }) {
  const snapRows = entries.flatMap((e) => e.rows);
  const have = new Set(snapRows.map(keyOf));
  const live = [...snapRows, ...(legacy?.rows || []).filter((r) => !r.backfill && !have.has(keyOf(r)))];
  const scored = live.filter((r) => r.status === 'scored');
  const leads = [...new Set(scored.map((r) => r.lead_days))].sort((a, b) => a - b);
  const combined = { all: combinedRide(scored, 0) };
  for (const l of leads) combined[l] = combinedRide(scored, l);
  const dates = [...new Set(scored.map((r) => r.target_date))].sort();

  let check = null;
  const old = dash?.summary;
  if (old?.last_day) {
    const same = scored.filter((r) => r.target_date <= old.last_day && (r.lead_days === 1 || r.lead_days === 3));
    const oldBy = new Map((old.sources || []).map((s) => [s.id, s]));
    const newBy = bySource(same, [1, 3]);
    check = {
      through: old.last_day, dashboard_updated_at: dash.updated_at ?? null,
      combined: Object.fromEntries([1, 3].map((l) => [l, { dashboard: old.combined?.[l] ?? null, backtest: combinedRide(same, l) }])),
      sources: newBy.map((s) => ({
        id: s.id, label: s.label,
        ...Object.fromEntries([1, 3].map((l) => [l, { dashboard: oldBy.get(s.id)?.by_lead?.[l]?.ride ?? null, backtest: s.by_lead[l]?.ride ?? null }])),
      })),
    };
  }

  const days = [...snapDays].sort();
  return {
    schema: 1, updated_at: nowIso, generated_for: today, ride_version: RIDE_VERSION, max_lead: MAX_LEAD,
    snapshots: { days: days.length, first_day: days[0] || null, last_day: days[days.length - 1] || null },
    scored_rows: scored.length, scored_days: dates.length, first_day: dates[0] || null, last_day: dates[dates.length - 1] || null,
    legacy_rows: (legacy?.rows || []).length, leads,
    sources: bySource(scored, leads), combined, check,
    history: legacy?.backfill?.openmeteo ? summarizeHistory({ backfill: legacy.backfill, rows: legacy.rows }) : null,
  };
}

/** One run (see the top of this file). Returns the summary and what it did. */
export async function runBacktest({ store, now = Date.now(), fetchObs = fetchObservations, fetchSlf = fetchStations, log = () => {} }) {
  const today = todayLocal(now), nowIso = new Date(now).toISOString();
  // 1. reads: any failure throws and nothing is written
  const slfDates = Array.from({ length: SLF_DAYS }, (_, i) => addDays(today, -(i + 1)));
  const slfReads = Promise.all(['KLO2', 'KLO3'].map(async (code) => [code, Object.fromEntries(await Promise.all(slfDates.map(async (d) => [d, endOfDayHs(await store.hget(CK.slf(d), code), d)])))]));
  const [obs0, hs0, legacy0, dash, slfRead] = await Promise.all([store.readJson(K.obs), store.readJson(K.hs), store.readJson(K.legacy), store.readJson(DASHBOARD_LOG), slfReads]);
  // what the collection saved (SLF readings), only to fill gaps: the lowest priority below
  const collectedHs = Object.fromEntries(slfRead.map(([code, byDay]) => [code, Object.fromEntries(Object.entries(byDay).filter(([, v]) => v != null))]));
  const days = await snapshotDays(store);
  const snapDays = new Set(days);
  const months = ((await store.smembers(K.months)) || []).sort();
  const entries = new Map();
  for (const m of months) for (const v of Object.values(await store.hgetall(K.scores(m)))) { const e = JSON.parse(v); entries.set(e.date, e); }

  // 2. measurements: kept for good, the dashboard's 60 days added in, then the fresh ones
  const [o, st] = await Promise.allSettled([fetchObs(), fetchSlf()]);
  let obs = mergeObs(obs0 || {}, dash?.obs || {}, today, null);
  if (o.status === 'fulfilled') obs = mergeObs(obs, o.value, today, null);
  else log(`measurements FAILED (scoring waits for the next run): ${o.reason?.message || o.reason}`);
  const slfDays = st.status === 'fulfilled' ? Object.fromEntries(Object.entries(st.value).map(([k, v]) => [k, v.end_of_day_hs])) : {};
  if (st.status === 'rejected') log(`SLF stations FAILED: ${st.reason?.message || st.reason}`);
  const hsDaily = mergeHs(collectedHs, hs0, dash?.hs_daily, slfDays);

  // 3. the dashboard's log, until it is gone (then what was imported stays)
  let legacy = legacy0;
  if (dash) legacy = { ...importLegacy(dash, days[0] || null), imported_at: nowIso };

  // 4. score the days that are over and measured (or too old to wait for), oldest first
  const daysAt = observedReader(obs);
  const readFirst = firstSnapshotReader(store);
  const todo = days.length ? dateRange(addDays(days[0], 1), addDays(today, -1)).filter((d) => {
    const e = entries.get(d);
    const dropped = e?.rows.some((r) => r.fc?.ride_partial && !r.fc.ride_in); // scored before 20 Dec 2026, when these ratings were left out
    if (e && e.ride_v === RIDE_VERSION && !dropped) return false;
    return fullyMeasured(daysAt, d) || d < addDays(today, -EXPIRE_DAYS);
  }).slice(0, MAX_DATES_PER_RUN) : [];
  for (const d of todo) {
    const e = await scoreDate({ target: d, snapDays, readFirst, daysAt, hsDaily, obs, nowIso });
    await store.hset(K.scores(d.slice(0, 7)), d, JSON.stringify(e));
    await store.sadd(K.months, d.slice(0, 7));
    entries.set(d, e);
    log(`${d}: ${e.rows.filter((r) => r.status === 'scored').length} forecasts scored`);
  }

  // 4b. snow checks that were empty when the day was scored (the SLF readings were not there yet); only entries scored in earlier runs,
  // only those that change are written, and only the check itself is set
  const justScored = new Set(todo);
  let snowFilled = 0;
  for (const e of entries.values()) {
    if (justScored.has(e.date) || e.date < addDays(today, -SNOW_FILL_DAYS)) continue;
    let changed = false;
    for (const r of e.rows) {
      if (r.snow_check != null || r.fc?.snow_cm == null) continue;
      const c = snowCheck({ hs_daily: hsDaily, obs }, r);
      if (c) { r.snow_check = c; changed = true; snowFilled++; }
    }
    if (changed) await store.hset(K.scores(e.date.slice(0, 7)), e.date, JSON.stringify(e));
  }
  if (snowFilled) log(`${snowFilled} empty snow checks filled`);

  // 4c. storage estimate (a failed read only loses the estimate)
  let storage = null;
  try {
    const kinds = { snapshots: [dayKey, days.length], fc: [CK.fc, null], slf: [CK.slf, null], holfuy: [CK.holfuy, null] };
    const fcDays = ((await store.smembers(CK.fcDays)) || []).length;
    const perDay = {};
    for (const [k, [keyOf, n]] of Object.entries(kinds)) perDay[k] = { bytes: await recentDayBytes(store, keyOf, today), days: n ?? fcDays };
    const memoryBytes = [obs, hsDaily, legacy, dash, ...entries.values()].reduce((n, v) => n + (v ? JSON.stringify(v).length : 0), 0);
    storage = estimateStorage({ perDay, memoryBytes });
  } catch (err) { log(`storage estimate FAILED: ${err?.message || err}`); }

  // 5. writes
  const summary = { ...summarizeBacktest({ entries: [...entries.values()], legacy, dash, snapDays, today, nowIso }), storage };
  await store.writeJson(K.obs, obs);
  await store.writeJson(K.hs, hsDaily);
  if (legacy) await store.writeJson(K.legacy, legacy);
  await store.writeJson(K.summary, summary);
  return { summary, scored_dates: todo, legacy_rows: legacy?.rows?.length ?? 0, snow_filled: snowFilled };
}

/**
 * The run as /api/refresh starts it: not within an hour of the last one, and only one at a time (a lock that expires by itself).
 * Returns 'fresh', 'busy' or the run's result.
 */
export async function runIfDue({ store, now = Date.now(), force = false, ...rest }) {
  if (!force) {
    const last = await store.readJson(K.summary);
    if (last?.updated_at && now - Date.parse(last.updated_at) < MIN_GAP_MS) return { state: 'fresh', updated_at: last.updated_at };
  }
  if (store.tryLock && !(await store.tryLock(K.lock, 600))) return { state: 'busy' };
  const out = await runBacktest({ store, now, ...rest });
  return { state: 'done', updated_at: out.summary.updated_at, scored_dates: out.scored_dates, legacy_rows: out.legacy_rows };
}
