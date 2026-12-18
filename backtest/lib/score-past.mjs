// The past results (stage 2, Backtesting_Plan.md): scores the forecasts and readings rebuilt into out/backfill/ (backtest/lib/backfill.mjs)
// the same way the daily run scores the saved ones, and sums them into three periods. Reads only; nothing in the folder is changed.
// Only the Open-Meteo models are used (the MeteoSwiss and Met.no forecasts cannot be rebuilt), only days up to LAST_PAST_DAY (the live
// days start on 18 Dec 2026 and the two never mix), and no Holfuy readings exist for the past.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { decodeSnapshot } from '../../lib/snapshots.mjs';
import { RIDE_VERSION } from '../../lib/ride.mjs';
import { addDays, localParts } from '../../lib/time.mjs';
import { buildSiteObs } from './site-obs.mjs';
import { forecastsOf, scoreDay, summarizeSites, SCORE_V, MAX_LEAD } from './score-sites.mjs';

export const LAST_PAST_DAY = '2026-12-17';
const inWinter = (T) => { const m = +T.slice(5, 7); return m >= 11 || m <= 4; };
/** The periods: which target days (T) go into which summary. */
export const PERIODS = {
  season: { from: '2026-04-03', to: LAST_PAST_DAY, only: inWinter }, // the ski season days since the models' archive starts
  year: { from: '2026-04-03', to: LAST_PAST_DAY },
  ecmwf_winter: { from: '2025-11-01', to: '2026-04-02' }, // last winter: only ECMWF reaches back that far
};
const OM = 'openmeteo:';
const readJson = async (file) => { try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const names = async (dir, ext) => (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(ext)).map((f) => f.slice(0, -ext.length)).sort();

/** Score the rebuilt past in `dir` -> the object for rebuilt.json. Works on a half-finished download: what is missing is just not there. */
export async function scorePast({ dir, nowIso, log = () => {} }) {
  const fcDays = new Set((await names(path.join(dir, 'fc'), '.json')).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= LAST_PAST_DAY));
  const slf = {}, ms = {};
  let slfTo = null, msTo = null;
  for (const code of await names(path.join(dir, 'slf'), '.json')) {
    const f = await readJson(path.join(dir, 'slf', `${code}.json`));
    if (!Array.isArray(f?.readings) || !f.readings.length) continue;
    slf[code] = f.readings;
    const d = localParts(Date.parse(f.readings.at(-1).at)).date;
    if (!slfTo || d > slfTo) slfTo = d;
  }
  for (const code of await names(path.join(dir, 'obs'), '.json')) {
    const f = await readJson(path.join(dir, 'obs', `${code}.json`));
    if (!f?.time?.length) continue;
    ms[code] = f;
    const d = f.time.at(-1).slice(0, 10);
    if (!msTo || d > msTo) msTo = d;
  }
  log(`${fcDays.size} forecast days, ${Object.keys(slf).length} SLF stations, ${Object.keys(ms).length} MeteoSwiss stations`);
  const obs = buildSiteObs({ slf, ms }); // no Holfuy readings exist for the past

  const forecasts = {}; // fid -> { days, first, last }
  const decoded = new Map(); // D -> forecastsOf(...), at most the last 15 days
  const load = async (D) => {
    if (!fcDays.has(D)) return;
    const file = (await readJson(path.join(dir, 'fc', `${D}.json`))) || {};
    const records = [];
    for (const [field, b64] of Object.entries(file)) {
      if (!field.startsWith(OM)) continue;
      records.push(decodeSnapshot(b64));
      const f = (forecasts[field.slice(OM.length)] ||= { days: 0, first: D, last: D });
      f.days++; if (D < f.first) f.first = D; if (D > f.last) f.last = D;
    }
    decoded.set(D, forecastsOf(records));
  };

  const first = Object.values(PERIODS).map((p) => p.from).sort()[0];
  const lists = Object.fromEntries(Object.keys(PERIODS).map((k) => [k, []]));
  let loadedTo = addDays(first, -MAX_LEAD - 1);
  for (let T = first; T <= LAST_PAST_DAY; T = addDays(T, 1)) {
    for (let D = addDays(loadedTo, 1); D <= T; D = addDays(D, 1)) await load(D); // each day once, oldest first
    loadedTo = T;
    for (const D of decoded.keys()) if (D < addDays(T, -MAX_LEAD)) decoded.delete(D);
    const day = scoreDay({ target: T, forecastsByDay: decoded, obs });
    if (!Object.keys(day.sites).length) continue; // neither forecasts nor measurements that count
    for (const [k, p] of Object.entries(PERIODS)) if (T >= p.from && T <= p.to && (!p.only || p.only(T))) lists[k].push(day);
  }
  const periods = {};
  for (const [k, days] of Object.entries(lists)) {
    periods[k] = summarizeSites({ days, kind: 'rebuilt', label: k, nowIso });
    log(`${k}: ${days.length} days`);
  }
  return { schema: 1, kind: 'rebuilt', made_at: nowIso, ride_version: RIDE_VERSION, score_v: SCORE_V, forecasts, readings_to: { slf: slfTo, meteoswiss: msTo }, periods };
}

const SHOW = [['wind', 'wind'], ['temp', 'temp'], ['snow', 'snow'], ['sun', 'sun']];
/** A short table: per site and period, the days and the verdict at one day ahead for wind, temperature, snow and sunshine. */
export function tableOf(rebuilt) {
  const cell = (c) => (!c ? '-' : `${c.verdict}${c.best ? ':' + c.best : c.verdict === 'close' ? ':' + c.top.join('+') : ''}`);
  const lines = [];
  const sites = [...new Set(Object.values(rebuilt.periods).flatMap((p) => Object.keys(p.sites)))];
  lines.push(['site', 'period', 'days', ...SHOW.map(([, n]) => n)].join('\t'));
  for (const id of sites) {
    for (const [name, p] of Object.entries(rebuilt.periods)) {
      const s = p.sites[id];
      if (!s) continue;
      lines.push([id, name, s.days, ...SHOW.map(([w]) => cell(s.weather[w]?.by_lead?.[1]))].join('\t'));
    }
  }
  return lines;
}
