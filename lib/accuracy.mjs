// Accuracy log. Each source's forecast for a day is saved when issued, 1 and 3 days ahead (first one issued wins),
// then compared with what MeteoSwiss's stations measured: Weissfluhjoch (2691 m) for the mountain sources, Davos
// (1594 m) for the valley and mid-mountain ones. Measurements are brought to the source's height with a standard
// lapse rate (0.65 °C per 100 m) before comparing.
//
// What is checked: daily high and low, precipitation (mm, and wet or dry), sunshine, wind, gusts, and the ride-day
// rating itself (the same rating worked out on the measurements). Snowfall is a secondary check against the rise in
// snow depth (SLF stations Madrisa and Gatschiefer for the mountain sources, Davos for the others).
import { addDays } from './time.mjs';
import { STATIONS } from './slf.mjs';
import { stationFor, OBS_STATIONS } from './obs.mjs';
import { seriesFromMap, dailyRows, estimateSnowCm } from './series.mjs';
import { HISTORY_LEADS } from './history.mjs';
import { forecastKey } from './forecast.mjs';
import { addRide, rate, RIDE_VERSION, RIDE_INPUTS, band } from './ride.mjs';

export const LEADS = [1, 3];
export const LAPSE = 0.0065; // °C per metre
const KEEP_DAYS = 60; // hours of measurements kept
const EXPIRE_DAYS = 45; // a pending row older than this can no longer be scored
export const emptyLog = () => ({ schema: 2, rows: [], obs: {}, hs_daily: {}, summary: null, updated_at: null });

const round1 = (v) => Math.round(v * 10) / 10;
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
export { band };

/** Bring a log saved by the first version (snowfall only) up to the current layout. */
function migrate(log) {
  if (log && log.schema === 2 && Array.isArray(log.rows)) {
    log.obs ||= {}; log.hs_daily ||= {};
    // Snow-only rows carried over from the first version must not block a full forecast for the same day, source and range.
    for (const r of log.rows) if (r.status === 'snow_only' && !r.id.endsWith('-snow')) r.id += '-snow';
    rerateForecasts(log.rows);
    return log;
  }
  const acc = emptyLog();
  acc.hs_daily = log?.hs_daily || {};
  for (const r of log?.rows || []) {
    const lead = r.lead_days;
    acc.rows.push({
      id: `${r.target_date}-${r.source_id}-L${lead}-snow`, target_date: r.target_date, source_id: r.source_id, source: r.source,
      elevation_m: r.elevation_m, lead_days: lead, forecast_issued: r.forecast_issued, station: stationFor(r.elevation_m).code,
      fc: { snow_cm: r.forecast }, snow_estimated: !!r.estimated, status: 'snow_only', obs: null,
      snow_check: r.status === 'scored' && r.observed_mean != null ? { observed_cm: r.observed_mean, by: 'SLF stations' } : null,
    });
  }
  return acc;
}

/**
 * The ride rating saved with a forecast was worked out with the formula of the day (fc.ride_v). If the formula has
 * changed since, work it out again from the saved inputs (fc.ride_in). Forecasts saved before the inputs were kept, or with inputs
 * taken from other hours than today's window, cannot be re-rated: their old rating is set aside (fc.ride_legacy) so it is never compared with a rating from
 * the new formula. The other forecast numbers (highs, lows, precipitation, sun, wind) are not affected.
 */
export function rerateForecasts(rows) {
  for (const r of rows) {
    const fc = r.fc;
    if (!fc || fc.ride_score == null || fc.ride_v === RIDE_VERSION) continue;
    // saved inputs can be re-rated only if they were taken from the same hours as today (a change of window makes them unusable)
    if (fc.ride_in && fc.ride_in.w === RIDE_INPUTS) {
      const out = rate(fc.ride_in);
      fc.ride_score = out.score; fc.ride_type = out.type;
    } else {
      fc.ride_legacy = { score: fc.ride_score, type: fc.ride_type, v: fc.ride_v || 1 };
      fc.ride_score = null; fc.ride_type = null;
    }
    fc.ride_v = RIDE_VERSION;
  }
}

/** Add new hourly readings to the kept ones and drop anything older than `keepDays` (null keeps everything: the back-testing app). */
export function mergeObs(kept, fresh, today, keepDays = KEEP_DAYS) {
  const cutoff = keepDays == null ? '' : `${addDays(today, -keepDays)}T00`;
  const out = {};
  for (const code of new Set([...Object.keys(kept || {}), ...Object.keys(fresh || {})])) {
    const map = new Map();
    for (const src of [kept?.[code], fresh?.[code]]) {
      if (!src) continue;
      src.time.forEach((t, i) => {
        if (t >= cutoff) map.set(t, { temp: src.temp[i], precip: src.precip[i], sun: src.sun[i], wind: src.wind[i], gust: src.gust[i], hs: src.hs[i] });
      });
    }
    const time = [...map.keys()].sort();
    const s = { time };
    for (const f of ['temp', 'precip', 'sun', 'wind', 'gust', 'hs']) s[f] = time.map((t) => map.get(t)[f] ?? null);
    out[code] = s;
  }
  return out;
}

/**
 * The station's hourly record turned into daily rows (with the ride rating) as it would read at a given height.
 * Temperature is shifted by the lapse rate; snow is estimated from precipitation and that temperature, the same
 * way it is for MeteoSwiss and Met.no forecasts.
 */
export function observedDays(o, stationElevationM, heightM) {
  if (!o || !o.time.length) return new Map();
  const dT = (stationElevationM - heightM) * LAPSE;
  const map = new Map();
  o.time.forEach((t, i) => {
    const temp = o.temp[i] == null ? null : o.temp[i] + dT;
    map.set(t, { temp, precip: o.precip[i], snow: estimateSnowCm(o.precip[i], temp), sun: o.sun[i], wind: o.wind[i], gust: o.gust[i] });
  });
  const s = seriesFromMap(map);
  const rows = addRide(s, dailyRows(s));
  return new Map(rows.map((r) => [r.date, r]));
}

export const obsFrom = (d) => ({
  tmax_c: d.tmax_c, tmin_c: d.tmin_c, precip_mm: d.precip_mm, sun_pct: d.sun_pct, wind_kmh: d.wind_kmh, gust_kmh: d.gust_kmh,
  ride_score: d.ride ? d.ride.score : null, ride_type: d.ride ? d.ride.type : null, ride_v: RIDE_VERSION,
});

/** What the rating was worked out from, kept so a later change of formula can re-rate a saved forecast. */
function rideInputs(day) {
  return day.ride?.in || null;
}

/** Rise in snow depth over the local day, in cm, from end-of-day readings; null if not known. */
const rise = (a, b) => (a != null && b != null ? Math.max(0, round1(b - a)) : null);

/**
 * True while the history from Open-Meteo's archive still has to be (re)built: never done, or built with ride inputs taken from other
 * hours than today's (a change of the day's window), in which case those rows cannot be re-rated and are rebuilt.
 */
export function wantsHistory(log) {
  return !log?.backfill?.openmeteo || log.backfill.ride_inputs !== RIDE_INPUTS;
}

/**
 * A forecast waiting for its measurements: the row the live log and the archive rebuild both add. `backfill` marks a rebuilt one
 * (its key sits between `station` and `fc`; live rows do not have it at all). The key order is part of the stored log: keep it.
 */
function pendingRow({ id, date, sourceId, label, elevation_m, lead, issued, day, snowEstimated, backfill = false }) {
  const fc = {
    tmax_c: day.tmax_c, tmin_c: day.tmin_c, precip_mm: day.precip_mm, snow_cm: day.snow_cm, sun_pct: day.sun_pct,
    wind_kmh: day.wind_kmh, gust_kmh: day.gust_kmh, ride_score: day.ride ? day.ride.score : null, ride_type: day.ride ? day.ride.type : null,
    ride_v: RIDE_VERSION, ride_in: rideInputs(day),
  };
  const head = { id, target_date: date, source_id: sourceId, source: label, elevation_m, lead_days: lead, forecast_issued: issued, station: stationFor(elevation_m).code };
  return { ...head, ...(backfill ? { backfill: true } : {}), fc, snow_estimated: snowEstimated, status: 'pending', obs: null, snow_check: null };
}

export function updateAccuracy(log, { sources, stations, observations, history, today, nowIso }) {
  const acc = migrate(log);
  if (acc.backfill?.openmeteo && acc.backfill.ride_inputs !== RIDE_INPUTS) {
    acc.rows = acc.rows.filter((r) => !r.backfill); // rebuilt below from the archive with the current window
    acc.backfill = { ...acc.backfill, openmeteo: null };
  }
  acc.obs = mergeObs(acc.obs, observations, today);

  // 1. remember complete days of snow depth from the SLF station files
  for (const [code, st] of Object.entries(stations || {})) {
    acc.hs_daily[code] ||= {};
    Object.assign(acc.hs_daily[code], st.end_of_day_hs);
  }

  // 2. save today's forecasts for target days 1 and 3 days ahead (first one issued wins)
  const have = new Set(acc.rows.map((r) => r.id));
  for (const s of sources) {
    if (s.stale) continue;
    for (const lead of LEADS) {
      const date = addDays(today, lead);
      const day = s.days.find((d) => d.date === date);
      if (!day || day.tmax_c == null) continue;
      const id = `${date}-${s.id}-L${lead}`;
      if (have.has(id)) continue;
      have.add(id);
      acc.rows.push(pendingRow({
        id, date, sourceId: s.id, label: s.label, elevation_m: s.elevation_m, lead, issued: today, day,
        snowEstimated: /estimated/.test(s.basis?.snow || ''),
      }));
    }
  }

  const cache = new Map();
  const daysAt = (code, heightM) => {
    const k = `${code}@${heightM}`;
    if (!cache.has(k)) cache.set(k, observedDays(acc.obs[code], OBS_STATIONS.find((x) => x.code === code).elevation_m, heightM));
    return cache.get(k);
  };

  // 2b. one-off: forecasts rebuilt from Open-Meteo's archive, for the days the stations already cover
  if (history?.length && !acc.backfill?.openmeteo) {
    const added = backfillRows(acc, history, today, daysAt);
    // marked done only when it added something: with no station record yet (a failed measurement fetch) it tries again
    if (added > 0) acc.backfill = { ...acc.backfill, openmeteo: nowIso, rows: added, ride_inputs: RIDE_INPUTS };
  }

  // 3. score what the stations can now tell us
  for (const row of acc.rows) {
    if (row.target_date >= today) continue;
    if (row.status === 'scored' && row.obs && row.obs.ride_v !== RIDE_VERSION) {
      // the measured rating was worked out with an older formula: work it out again from the kept station data
      const d = daysAt(row.station, row.elevation_m).get(row.target_date);
      row.obs = d && !d.partial && d.tmax_c != null ? obsFrom(d) : { ...row.obs, ride_score: null, ride_type: null, ride_v: RIDE_VERSION };
    }
    if (row.status === 'pending') {
      const d = daysAt(row.station, row.elevation_m).get(row.target_date);
      if (d && !d.partial && d.tmax_c != null) {
        row.obs = obsFrom(d);
        row.status = 'scored';
      } else if (row.target_date < addDays(today, -EXPIRE_DAYS)) {
        row.status = 'expired';
      }
    }
    if (!row.snow_check && row.fc.snow_cm != null) row.snow_check = snowCheck(acc, row);
  }

  acc.summary = summarize(acc, today);
  acc.updated_at = nowIso;
  return acc;
}

/**
 * Forecasts rebuilt from the Open-Meteo archive (what the model said 1 and 3 days before each day), added only for
 * days the stations have a complete record of, so they are scored in the same refresh. They are flagged `backfill`
 * and kept out of the live scoreboard (see summarize): they were not saved at the time, and only one provider can
 * be rebuilt, so they must not tip the comparison between sources.
 */
function backfillRows(acc, history, today, daysAt) {
  const have = new Set(acc.rows.map((r) => r.id));
  let added = 0;
  for (const h of history) {
    const station = stationFor(h.elevation_m).code;
    for (const lead of HISTORY_LEADS) {
      const series = h.series[lead];
      if (!series) continue;
      const days = addRide(series, dailyRows(series));
      for (const day of days) {
        if (day.date >= today || day.partial || day.tmax_c == null || day.ride?.partial) continue;
        const obs = daysAt(station, h.elevation_m).get(day.date);
        if (!obs || obs.partial || obs.tmax_c == null) continue;
        const id = `${day.date}-${h.id}-L${lead}-bf`;
        if (have.has(id)) continue;
        have.add(id);
        acc.rows.push(pendingRow({
          id, date: day.date, sourceId: h.id, label: h.label, elevation_m: h.elevation_m, lead, issued: addDays(day.date, -lead), day,
          snowEstimated: !!h.snow_estimated, backfill: true,
        }));
        added++;
      }
    }
  }
  return added;
}

/** Snowfall check: the rise in snow depth over the target day, at the stations that suit the source's height. */
export function snowCheck(acc, row) {
  const prev = addDays(row.target_date, -1);
  if (row.station === 'WFJ') {
    const rises = STATIONS.map((st) => rise(acc.hs_daily[st.code]?.[prev], acc.hs_daily[st.code]?.[row.target_date])).filter((v) => v != null);
    if (!rises.length) return null;
    return { observed_cm: round1(mean(rises)), by: rises.length === 2 ? 'SLF Madrisa and Gatschiefer' : 'one SLF station' };
  }
  const hs = (date) => { const o = acc.obs.DAV; if (!o) return null; const i = o.time.indexOf(`${date}T23`); return i < 0 ? null : o.hs[i]; };
  const r = rise(hs(prev), hs(row.target_date));
  return r == null ? null : { observed_cm: r, by: 'Davos snow depth' };
}

// ---------- the scoreboard ----------

function errStats(pairs) {
  if (!pairs.length) return null;
  const e = pairs.map(([f, o]) => f - o);
  return { n: e.length, bias: round1(mean(e)), mae: round1(mean(e.map(Math.abs))) };
}

/** Everything we score, for a set of scored rows. */
export function metrics(rows) {
  const pairs = (f) => rows.filter((r) => r.obs && r.fc[f] != null && r.obs[f] != null).map((r) => [r.fc[f], r.obs[f]]);
  const wet = pairs('precip_mm');
  const ride = pairs('ride_score');
  const snow = rows.filter((r) => r.snow_check && r.fc.snow_cm != null).map((r) => [r.fc.snow_cm, r.snow_check.observed_cm]);
  return {
    n: rows.length,
    tmax: errStats(pairs('tmax_c')), tmin: errStats(pairs('tmin_c')),
    precip: wet.length ? { ...errStats(wet), wet_hit: Math.round((wet.filter(([f, o]) => (f >= 1) === (o >= 1)).length / wet.length) * 100) } : null,
    sun: errStats(pairs('sun_pct')), wind: errStats(pairs('wind_kmh')), gust: errStats(pairs('gust_kmh')),
    ride: ride.length ? { ...errStats(ride), band_hit: Math.round((ride.filter(([f, o]) => band(f) === band(o)).length / ride.length) * 100) } : null,
    snow: errStats(snow),
  };
}

/**
 * The combined ride rating against what was measured, the way the page works it out: each independent forecast
 * (see forecast.mjs) gets one vote, the average of its own sources, and the day's rating is the mean of those votes.
 * What was measured is averaged the same way, at each source's height. Needs at least two forecasts on the day.
 */
export function combinedRide(scored, lead) {
  const groups = new Map();
  for (const r of scored) {
    if (lead && r.lead_days !== lead) continue;
    if (r.fc.ride_score == null || r.obs?.ride_score == null) continue;
    const k = `${r.target_date}|${r.lead_days}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const pairs = [];
  for (const g of groups.values()) {
    const byForecast = new Map();
    for (const r of g) {
      const k = forecastKey(r.source_id);
      if (!byForecast.has(k)) byForecast.set(k, []);
      byForecast.get(k).push(r);
    }
    if (byForecast.size < 2) continue; // one forecast on its own is just that forecast
    const votes = [...byForecast.values()];
    const fc = mean(votes.map((rs) => mean(rs.map((r) => r.fc.ride_score))));
    const ob = mean(votes.map((rs) => mean(rs.map((r) => r.obs.ride_score))));
    pairs.push([Math.round(fc), Math.round(ob)]); // whole points, as the page shows them
  }
  if (!pairs.length) return null;
  return { ...errStats(pairs), band_hit: Math.round((pairs.filter(([f, o]) => band(f) === band(o)).length / pairs.length) * 100) };
}

/** The last complete days as measured at the stations themselves (no height shift). */
function measuredDays(acc, today, count = 7) {
  const out = {};
  for (const st of OBS_STATIONS) {
    const o = acc.obs[st.code];
    if (!o) continue;
    const days = [...observedDays(o, st.elevation_m, st.elevation_m).values()].filter((d) => !d.partial && d.date < today).slice(-count);
    const hs = (date) => { const i = o.time.indexOf(`${date}T23`); return i < 0 ? null : o.hs[i]; };
    out[st.code] = {
      name: st.name, elevation_m: st.elevation_m,
      days: days.map((d) => ({ date: d.date, tmax_c: d.tmax_c, tmin_c: d.tmin_c, precip_mm: d.precip_mm, sun_pct: d.sun_pct, wind_kmh: d.wind_kmh, gust_kmh: d.gust_kmh, hs_cm: hs(d.date) })),
    };
  }
  return out;
}

export function summarize(acc, today) {
  const rows = acc.rows.filter((r) => !r.backfill); // the live scoreboard only counts forecasts saved at the time
  const scored = rows.filter((r) => r.status === 'scored');
  const ids = [...new Set(rows.map((r) => r.source_id))];
  const sources = ids.map((id) => {
    const mine = rows.filter((r) => r.source_id === id);
    const sc = mine.filter((r) => r.status === 'scored');
    return {
      id, label: mine[0].source, elevation_m: mine[0].elevation_m, station: mine[0].station,
      scored: sc.length, pending: mine.filter((r) => r.status === 'pending').length,
      by_lead: { all: metrics(sc), 1: metrics(sc.filter((r) => r.lead_days === 1)), 3: metrics(sc.filter((r) => r.lead_days === 3)) },
      snow_all: metrics(mine.filter((r) => r.snow_check)).snow,
    };
  }).sort((a, b) => a.elevation_m - b.elevation_m || (a.label < b.label ? -1 : 1));
  const dates = [...new Set(scored.map((r) => r.target_date))].sort();
  const singles = sources.map((s) => ({ id: s.id, label: s.label, ...s.by_lead.all.ride })).filter((s) => s.n >= 3 && s.mae != null);
  singles.sort((a, b) => a.mae - b.mae);
  return {
    generated_for: today,
    scored_rows: scored.length, pending_rows: rows.filter((r) => r.status === 'pending').length,
    scored_days: dates.length, first_day: dates[0] || null, last_day: dates[dates.length - 1] || null,
    sources,
    combined: { all: combinedRide(scored, 0), 1: combinedRide(scored, 1), 3: combinedRide(scored, 3) },
    best_single: singles[0] || null,
    measured: measuredDays(acc, today),
    history: summarizeHistory(acc),
  };
}

/**
 * Open-Meteo forecasts only, for every scored day: the rebuilt archive plus the forecasts saved live (where both exist
 * for the same day, source and lead, the live one counts). Says nothing about MeteoSwiss or Met.no.
 */
export function summarizeHistory(acc) {
  if (!acc.backfill?.openmeteo) return null;
  const pick = new Map();
  for (const r of acc.rows) {
    if (r.status !== 'scored' || !r.source_id.startsWith('om_')) continue;
    const k = `${r.target_date}|${r.source_id}|${r.lead_days}`;
    const cur = pick.get(k);
    if (!cur || (cur.backfill && !r.backfill)) pick.set(k, r);
  }
  const rows = [...pick.values()];
  if (!rows.length) return null;
  const ids = [...new Set(rows.map((r) => r.source_id))];
  const sources = ids.map((id) => {
    const sc = rows.filter((r) => r.source_id === id);
    return {
      id, label: sc[0].source, elevation_m: sc[0].elevation_m, station: sc[0].station, scored: sc.length,
      by_lead: { all: metrics(sc), 1: metrics(sc.filter((r) => r.lead_days === 1)), 3: metrics(sc.filter((r) => r.lead_days === 3)) },
    };
  }).sort((a, b) => a.elevation_m - b.elevation_m || (a.label < b.label ? -1 : 1));
  const dates = [...new Set(rows.map((r) => r.target_date))].sort();
  return {
    scored_rows: rows.length, scored_days: dates.length, first_day: dates[0], last_day: dates[dates.length - 1],
    backfilled_at: acc.backfill.openmeteo, sources,
    combined: { all: combinedRide(rows, 0), 1: combinedRide(rows, 1), 3: combinedRide(rows, 3) },
  };
}

/** How many log rows the page's table shows (public/app/accuracy.mjs, renderAccuracy: slice(0, 150)). Keep the two in step. */
export const PAGE_TABLE_ROWS = 150;

/**
 * What the page needs: the live rows the log table can show and the scoreboard (the whole summary), without the kept hourly
 * measurements or the rebuilt (backfilled) rows. The table shows the newest PAGE_TABLE_ROWS live rows that are not snow_only
 * (newest target_date first), so every live row from the target_date of the last of those on is sent (the whole day, ties
 * included): the table comes out exactly as from the full log, and the answer stays a few hundred rows however long the log grows.
 * The stored log is not touched. No clock is used: the cut is taken from the rows themselves.
 */
export function publicView(acc) {
  const live = acc.rows.filter((r) => !r.backfill);
  const shown = live.filter((r) => r.status !== 'snow_only').map((r) => r.target_date).sort().reverse();
  const cut = shown.length >= PAGE_TABLE_ROWS ? shown[PAGE_TABLE_ROWS - 1] : null;
  return { schema: acc.schema, updated_at: acc.updated_at, rows: cut == null ? live : live.filter((r) => r.target_date >= cut), summary: acc.summary };
}
