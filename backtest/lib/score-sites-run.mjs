// The daily scoring of the ski areas (stage 2, Backtesting_Plan.md): reads the forecasts and readings that backtest/lib/collect.mjs
// saved, scores each finished day (score-sites.mjs) and writes one DayScore per day plus the summary the page shows. Only keys that
// start with `backtest:` are ever written; forecasts and readings are only read, never changed.
//
//   backtest:site_months           set of 'YYYY-MM'
//   backtest:site_scores:<month>   hash date -> encodeSnapshot(DayScore)
//   backtest:sites_summary.json    summarizeSites over every saved day (kind 'live')
import { encodeSnapshot, decodeSnapshot, isDay } from '../../lib/snapshots.mjs';
import { addDays, todayLocal } from '../../lib/time.mjs';
import { CK } from './collect.mjs';
import { buildSiteObs, fetchMsHours } from './site-obs.mjs';
import { forecastsOf, scoreDay, summarizeSites, SCORE_V, MAX_LEAD } from './score-sites.mjs';

export const SK = {
  months: 'backtest:site_months', scores: (m) => `backtest:site_scores:${m}`, summary: 'backtest:sites_summary.json', lock: 'backtest:site_scores_lock',
};
const PER_RUN = 5; // days scored in one run
const RESCORE_DAYS = 40; // an older SCORE_V is scored again only this long: the MeteoSwiss files read here reach back about 48 days
const READ_BACK = MAX_LEAD + 3; // readings needed before a day: the yardstick at 14 days ahead is day T-15, whose ride rating looks at the snow of the two mornings before it
const WAIT_UNTIL = 14; // a day waits for MeteoSwiss at most this many days
const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const range = (from, to) => { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; };

/** Has MeteoSwiss delivered everything the day needs (sun at Weissfluhjoch, Davos and Gotschna, rain at Weissfluhjoch, Davos and Klosters)? */
function msComplete(ms, T) {
  const o = buildSiteObs({ ms });
  return o.weissfluhjoch.sun.has(T) && o.davos.sun.has(T) && o.gotschna.sun.has(T) && o.weissfluhjoch.precip.has(T) && o.davos.precip.has(T) && o.klosters.precip.has(T);
}

/**
 * Score the days that are ready: up to 5 a run, oldest first, from the first forecast day to two days ago. A day waits (and is listed)
 * while MeteoSwiss is not complete for it, unless it is more than 14 days old. A failed read or fetch throws and nothing is written.
 * Returns { state: 'done', scored: [dates], waiting: [dates], days: total saved days }.
 */
export async function runSiteScores({ store, now = Date.now(), fetchMs = fetchMsHours, log = () => {} }) {
  // 1. everything that is read comes before anything is written
  const fcDays = (await store.smembers(CK.fcDays)).filter(isDay).sort();
  const months = (await store.smembers(SK.months)) || [];
  const saved = new Map(); // date -> DayScore
  for (const m of months) for (const [date, b64] of Object.entries((await store.hgetall(SK.scores(m))) || {})) saved.set(date, decodeSnapshot(b64));
  const oldSummary = await store.readJson(SK.summary);
  const today = todayLocal(now);
  const last = addDays(today, -2);
  const candidates = fcDays.length ? range(fcDays[0], last).filter((d) => {
    const s = saved.get(d);
    return !s || (s.v < SCORE_V && dayDiff(d, today) <= RESCORE_DAYS);
  }) : [];
  const chosen = [], waiting = [];
  if (candidates.length) {
    // 2. MeteoSwiss: a failure throws, the next day's run catches up
    const ms = await fetchMs();
    for (const d of candidates) {
      if (msComplete(ms, d) || dayDiff(d, today) > WAIT_UNTIL) { if (chosen.length < PER_RUN) chosen.push(d); } else waiting.push(d);
    }
    if (chosen.length) {
      // 4. the forecasts and readings of the days chosen, each day of storage once
      const have = new Set(fcDays);
      const forecasts = new Map();
      for (const T of chosen) {
        for (let D = addDays(T, -MAX_LEAD); D <= T; D = addDays(D, 1)) {
          if (!have.has(D) || forecasts.has(D)) continue;
          const records = Object.values((await store.hgetall(CK.fc(D))) || {}).map(decodeSnapshot);
          forecasts.set(D, forecastsOf(records));
        }
      }
      const slfDays = new Set(), slf = {}, holfuy = {};
      for (const T of chosen) for (let d = addDays(T, -READ_BACK); d <= addDays(T, 1); d = addDays(d, 1)) slfDays.add(d);
      for (const day of [...slfDays].sort()) {
        for (const [station, b64] of Object.entries((await store.hgetall(CK.slf(day))) || {})) (slf[station] ||= []).push(...decodeSnapshot(b64));
        for (const [field, json] of Object.entries((await store.hgetall(CK.holfuy(day))) || {})) {
          const station = field.slice(0, field.indexOf('|')), at = field.slice(field.indexOf('|') + 1);
          (holfuy[station] ||= []).push({ ...JSON.parse(json), station, at });
        }
      }
      // 5. score and write
      const obs = buildSiteObs({ holfuy, slf, ms });
      for (const T of chosen) {
        const day = scoreDay({ target: T, forecastsByDay: forecasts, obs });
        saved.set(T, day);
        const month = T.slice(0, 7);
        await store.hset(SK.scores(month), T, encodeSnapshot(day));
        await store.sadd(SK.months, month);
        log(`${T}: ${Object.keys(day.sites).length} sites scored`);
      }
    }
  }
  const total = saved.size;
  if (total && (chosen.length || !oldSummary || oldSummary.days !== total)) {
    await store.writeJson(SK.summary, summarizeSites({ days: [...saved.values()], kind: 'live', nowIso: new Date(now).toISOString() }));
  }
  return { state: 'done', scored: chosen, waiting, days: total };
}

/** The run as the endpoint starts it: one at a time (a lock that expires by itself). */
export async function siteScoresIfDue({ store, ...rest }) {
  if (store.tryLock && !(await store.tryLock(SK.lock, 600))) return { state: 'busy' };
  return runSiteScores({ store, ...rest });
}
