// Back-filling the past (Backtesting_Plan.md, "Back-filling the past"): rebuilds old forecasts and readings into local files under
// out/backfill/. Nothing here touches Redis or anything live. Resumable: what is saved is never fetched or overwritten again.
//
//   fc/<day>.json     { "<field>": encodeSnapshot(record) }, same fields and records as backtest/lib/collect.mjs, plus `backfilled: true`
//   slf/<code>.json   SLF station readings (same conversion as stations.mjs)
//   obs/<code>.json   MeteoSwiss hourly station series
//   state.json        the request log (time, weight) that keeps the free service's limits across restarts
//   missing.json      { model: { run: true } } runs the service does not have: never asked for again
import { mkdir, readFile, writeFile, rename, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { UA } from '../../lib/http.mjs';
import { encodeSnapshot } from '../../lib/snapshots.mjs';
import { addDays, localHour, localParts } from '../../lib/time.mjs';
import { HOURLY, openMeteoSeries } from '../../lib/openmeteo.mjs';
import { parseSmn } from '../../lib/obs.mjs';
import { compactHourly } from './collect.mjs';
import { SITES, SLF_IMIS, SLF_MANUAL } from './sites.mjs';

export const FIRST_DAY = '2025-11-01';
export const API = 'https://single-runs-api.open-meteo.com/v1/forecast';
// Free service limits, counted by weight (Open-Meteo: locations x days/14 x variables/10, at least 1 each).
export const LIMITS = { minute: 300, hour: 4000, day: 8500 };
export const WAIT_429_MS = 65000;
export const WAIT_5XX_MS = 15000;
const RETRIES = 3;

/**
 * Models, the run the live job would have seen at 00:37 Zurich, the model's own cycle (hours between runs), the forecast days that
 * are enough for it and the first day with runs (probed 18 Dec 2026: ICON-CH1/CH2 and icon_seamless from 2 April 2026, so the first
 * Zurich day that has the D-1 18:00 run is 3 April; ecmwf_ifs from before November 2025).
 * Single runs do not offer DWD ICON before April 2026 under any of icon_seamless, icon_d2, icon_eu or icon_global.
 */
export const FC_MODELS = [
  { model: 'ecmwf_ifs', runHour: 12, cycleH: 6, days: 16, earliest: FIRST_DAY },
  { model: 'meteoswiss_icon_ch1', runHour: 18, cycleH: 3, days: 3, earliest: '2026-04-03' },
  { model: 'meteoswiss_icon_ch2', runHour: 18, cycleH: 6, days: 7, earliest: '2026-04-03' },
  { model: 'icon_seamless', runHour: 18, cycleH: 6, days: 9, earliest: '2026-04-03' },
];
export const fieldOf = (model) => `openmeteo:${model}`;
const pad = (n) => String(n).padStart(2, '0');

/**
 * The runs to try for Zurich day D, best first: the run of the evening before (UTC, 18:00 or 12:00), then up to 12 hours earlier in
 * the model's cycle. Never a later run (the live job at 00:37 Zurich is at 22:37 or 23:37 UTC on D-1, summer or winter time).
 */
export function runsForDay(spec, day) {
  const d1 = addDays(day, -1);
  const out = [];
  for (let back = 0; back <= 12; back += spec.cycleH) {
    const h = spec.runHour - back;
    out.push(`${d1}T${pad(h)}:00`);
  }
  return out;
}

export const weightOf = (days) => 8 * Math.max(1, days / 14);

/** UTC "YYYY-MM-DDTHH:MM" labels -> Zurich local labels (the API's own Zurich timezone uses a fixed offset in summer, see README). */
export const toZurichLabels = (times) => times.map((t) => `${localHour(Date.parse(`${t}:00Z`))}:00`);

/**
 * May a request of `weight` go now? `calls` is the log [[ms, weight]]. Returns { action: 'go' }, { action: 'wait', ms } (minute or
 * hour full: wait until old calls fall out of the window) or { action: 'stop', reason: 'day' } (the UTC day is full).
 */
export function checkBudget(calls, weight, now) {
  const utcDay = new Date(now).toISOString().slice(0, 10);
  const day = calls.filter(([t]) => new Date(t).toISOString().slice(0, 10) === utcDay).reduce((a, [, w]) => a + w, 0);
  if (day + weight > LIMITS.day) return { action: 'stop', reason: 'day' };
  let ms = 0;
  for (const [window, limit] of [[60000, LIMITS.minute], [3600000, LIMITS.hour]]) {
    const inside = calls.filter(([t]) => t > now - window).sort((a, b) => a[0] - b[0]);
    let sum = inside.reduce((a, [, w]) => a + w, 0);
    for (const [t, w] of inside) {
      if (sum + weight <= limit) break;
      sum -= w;
      ms = Math.max(ms, t + window - now + 1);
    }
  }
  return ms > 0 ? { action: 'wait', ms } : { action: 'go' };
}

// ---------- files ----------
export async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
export async function writeJson(file, obj) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  await writeFile(tmp, JSON.stringify(obj));
  await rename(tmp, file);
}

// ---------- forecasts ----------
class Stop extends Error { constructor(reason) { super(reason); this.reason = reason; } }

async function defaultRequest(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  let json = null;
  try { json = await res.json(); } catch { /* not JSON (a 502 page) */ }
  return { status: res.status, json };
}
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

const forecastUrl = (spec, run) => `${API}?` + new URLSearchParams({
  latitude: SITES.map((s) => s.lat).join(','), longitude: SITES.map((s) => s.lon).join(','), elevation: SITES.map((s) => s.elevation_m).join(','),
  models: spec.model, hourly: HOURLY.join(','), // UTC, not Europe/Zurich: the single-runs API puts the offset of today on every hour
  timezone: 'UTC', forecast_days: spec.days, wind_speed_unit: 'kmh', run,
});

/** One model's answer (one `hourly` per site, columns with or without the `_<model>` suffix) -> the eight sources, or null when no data. */
function sourcesFrom(answer, spec, run) {
  if (!Array.isArray(answer) || answer.length !== SITES.length) throw new Error(`Open-Meteo: expected ${SITES.length} places`);
  const model = spec.model;
  const modelRun = `${run.slice(0, 10)} ${run.slice(11, 13)}:00 UTC`;
  const out = [];
  for (const [i, site] of SITES.entries()) {
    const raw = answer[i]?.hourly;
    if (!raw?.time) return null;
    const h = { time: toZurichLabels(raw.time) };
    for (const v of HOURLY) h[`${v}_${model}`] = raw[`${v}_${model}`] ?? raw[v];
    const s = openMeteoSeries(h, model);
    if (!s) return null;
    out.push({ id: `om_${model}_${site.id}`, site: site.id, model, label: `Open-Meteo ${model}, ${site.name}`, elevation_m: site.elevation_m, model_run: modelRun,
      basis: { snow: 'model snowfall', sun: s.hasSun ? 'sunshine duration' : 'cloud cover (1 - cloud)' }, hourly: compactHourly(s.hourly) });
  }
  return out;
}

/**
 * Fill out/backfill/fc from `to` (default: yesterday) back to `from`, newest day first, one request per model and run (all eight sites).
 * Returns { requests, stopped } with stopped one of 'done', 'max', 'daycap', 'ratelimit', 'error: ...'. Never throws for the service's
 * own refusals; `request(url) -> { status, json }`, `sleep(ms)` and `now()` are injectable for tests.
 * `parallel` days are worked on at once (each day by one worker, so no two touch the same file). They share one request log, so the
 * limits hold for all together; a 429 pauses them all. Never run two copies of the script instead: each would keep its own count.
 */
export async function backfillForecasts({ dir, from = FIRST_DAY, to, max = Infinity, now = Date.now, request = defaultRequest, sleep = defaultSleep, log = () => {}, models = FC_MODELS, parallel = 1 }) {
  const last = to ?? addDays(localParts(now()).date, -1);
  const statePath = path.join(dir, 'state.json');
  const missingPath = path.join(dir, 'missing.json');
  const state = await readJson(statePath, { calls: [] });
  const missing = await readJson(missingPath, {});
  let requests = 0, halted = false, hold = null;
  let writes = Promise.resolve(); // the two shared files are written one after the other
  const save = (file, obj) => (writes = writes.then(() => writeJson(file, obj)));

  const markMissing = async (model, run) => { (missing[model] ||= {})[run] = true; await save(missingPath, missing); };

  /** One request with the service's rules. Returns { json } or { unavailable }; throws Stop. */
  async function ask(spec, run) {
    const weight = weightOf(spec.days);
    const url = forecastUrl(spec, run);
    let waits429 = 0, waitsOther = 0;
    for (;;) {
      for (;;) {
        while (hold) await hold;
        if (halted) throw new Stop('halted');
        const c = checkBudget(state.calls, weight, now());
        if (c.action === 'stop') throw new Stop('daycap');
        if (c.action === 'go') break;
        log(`waiting ${Math.round(c.ms / 1000)} s for the rate limit`);
        await sleep(c.ms);
      }
      if (requests >= max) throw new Stop('max');
      const t = now();
      state.calls = state.calls.filter(([x]) => x > t - 86400000);
      state.calls.push([t, weight]);
      requests++; // no await between the check and here, so two workers cannot take the same room
      await save(statePath, state); // counted before it is sent, so a crash cannot hide a call
      if (requests % 25 === 0) log(`${requests} requests so far (${spec.model} ${run})`);
      let res;
      try { res = await request(url); } catch (e) { res = { status: 0, json: { reason: String(e?.message || e) } }; }
      if (res.status === 200) return { json: res.json };
      const reason = String(res.json?.reason || '');
      if (res.status === 400 && /not available/i.test(reason)) return { unavailable: true };
      if (res.status === 429) {
        if (++waits429 > RETRIES) throw new Stop('ratelimit');
        log(`429, waiting ${WAIT_429_MS / 1000} s (${waits429}/${RETRIES})`);
        hold ??= sleep(WAIT_429_MS).then(() => { hold = null; });
        await hold;
        continue;
      }
      if (res.status === 0 || res.status >= 500) {
        if (++waitsOther > RETRIES) throw new Stop(`error: ${res.status || 'network'} ${reason}`.trim());
        log(`${res.status || 'network error'}, waiting ${WAIT_5XX_MS / 1000} s (${waitsOther}/${RETRIES})`);
        await sleep(WAIT_5XX_MS);
        continue;
      }
      throw new Stop(`error: HTTP ${res.status} ${reason}`.trim());
    }
  }

  let stopped = 'done', failure = null, next = last;
  async function worker() {
    while (next >= from && !halted) {
      const day = next;
      next = addDays(next, -1);
      const file = path.join(dir, 'fc', `${day}.json`);
      let fc = null;
      for (const spec of models) {
        if (day < spec.earliest) continue;
        fc ??= await readJson(file, {});
        const field = fieldOf(spec.model);
        if (fc[field]) continue; // never fetched or overwritten again
        for (const run of runsForDay(spec, day)) {
          if (missing[spec.model]?.[run]) continue;
          const r = await ask(spec, run);
          let sources = null;
          if (!r.unavailable) sources = sourcesFrom(r.json, spec, run);
          if (!sources) { await markMissing(spec.model, run); continue; }
          const rec = { schema: 1, field, fetched_at: new Date(now()).toISOString(), local_date: day, backfilled: true, sources };
          fc = { ...(await readJson(file, {})), [field]: encodeSnapshot(rec) }; // reread: never lose a field another run added
          await writeJson(file, fc);
          break;
        }
      }
    }
  }
  // the first reason to stop counts; the others finish the request they are in, so nothing already fetched is lost
  await Promise.all(Array.from({ length: parallel }, () => worker().catch((e) => {
    if (halted) return;
    halted = true;
    if (e instanceof Stop) stopped = e.reason; else failure = e;
  })));
  if (failure) throw failure;
  return { requests, stopped };
}

/** Per model: days saved, days missing (every run tried is unavailable), first and last saved day, bytes saved. */
export async function summarizeForecasts({ dir, from = FIRST_DAY, to, models = FC_MODELS }) {
  const last = to ?? addDays(localParts(Date.now()).date, -1);
  const missingRuns = await readJson(path.join(dir, 'missing.json'), {});
  const out = Object.fromEntries(models.map((m) => [m.model, { saved: 0, missing: 0, first: null, last: null, bytes: 0 }]));
  const savedDays = Object.fromEntries(models.map((m) => [m.model, new Set()]));
  const files = (await readdir(path.join(dir, 'fc')).catch(() => [])).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  for (const f of files) {
    const day = f.slice(0, 10);
    if (day < from || day > last) continue;
    const fc = await readJson(path.join(dir, 'fc', f), {});
    for (const m of models) {
      const v = fc[fieldOf(m.model)];
      if (!v) continue;
      const o = out[m.model];
      savedDays[m.model].add(day);
      o.saved++; o.bytes += v.length;
      o.first = !o.first || day < o.first ? day : o.first;
      o.last = !o.last || day > o.last ? day : o.last;
    }
  }
  for (const m of models) {
    for (let day = last; day >= (from > m.earliest ? from : m.earliest); day = addDays(day, -1)) {
      if (!savedDays[m.model].has(day) && runsForDay(m, day).every((r) => missingRuns[m.model]?.[r])) out[m.model].missing++;
    }
  }
  return out;
}

// ---------- rescued MeteoSwiss forecasts ----------
/** Copy { day: encoded meteoswiss field } into fc/<day>.json as field `meteoswiss` where it is not there yet. The source file stays. */
export async function copyRescued({ dir, file }) {
  const src = await readJson(file, null);
  if (!src) throw new Error(`no rescued file at ${file}`);
  let copied = 0, existing = 0;
  for (const day of Object.keys(src).sort().reverse()) {
    const f = path.join(dir, 'fc', `${day}.json`);
    const fc = await readJson(f, {});
    if (fc.meteoswiss) { existing++; continue; }
    await writeJson(f, { ...fc, meteoswiss: src[day] });
    copied++;
  }
  return { copied, existing };
}

// ---------- SLF ----------
const num = (v, d = 1) => (v !== '' && v != null && Number.isFinite(Number(v)) ? Math.round(Number(v) * 10 ** d) / 10 ** d : null);
const kmh = (v) => (v !== '' && v != null && Number.isFinite(Number(v)) ? num(Number(v) * 3.6) : null);

/**
 * Lines of an SLF station file (sync or async iterable, header first, read by column name, times UTC) -> readings from Zurich day
 * `from` on, as stations.mjs has them without `day`. kind: 'imis' (automatic station) or 'manual' (snow site).
 */
export async function parseSlf(lines, kind, from = FIRST_DAY) {
  let idx = null;
  const out = [];
  for await (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const f = line.split(',');
    if (!idx) { idx = Object.fromEntries(f.map((c, i) => [c.trim(), i])); if (idx.measure_date == null) throw new Error('SLF file: no measure_date column'); continue; }
    const ms = Date.parse(f[idx.measure_date]);
    if (!Number.isFinite(ms) || localParts(ms).date < from) continue;
    const g = (c) => (idx[c] == null ? '' : f[idx[c]]);
    out.push(kind === 'imis'
      ? { at: new Date(ms).toISOString(), hs: num(g('HS')), temp: num(g('TA_30MIN_MEAN')), rh: num(g('RH_30MIN_MEAN')), rswr: num(g('RSWR_30MIN_MEAN')), wind: kmh(g('VW_30MIN_MEAN')), gust: kmh(g('VW_30MIN_MAX')), dir: num(g('DW_30MIN_MEAN')) }
      : { at: new Date(ms).toISOString(), hs: num(g('HS')), hn: num(g('HN_1D')), hnw: num(g('HNW_1D')) });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** A fetch response body as lines, without holding the whole file. */
export async function* responseLines(res) {
  const dec = new TextDecoder();
  let rest = '';
  for await (const chunk of res.body) {
    rest += dec.decode(chunk, { stream: true });
    let i;
    let start = 0;
    while ((i = rest.indexOf('\n', start)) >= 0) { yield rest.slice(start, i); start = i + 1; }
    rest = rest.slice(start);
  }
  rest += dec.decode();
  if (rest) yield rest;
}

export const SLF_URL = { imis: (c) => `https://measurement-data.slf.ch/imis/data/by_station/${c}.csv`, manual: (c) => `https://measurement-data.slf.ch/study-plot/data/by_station/${c}.csv` };

/** Download every SLF station file (one at a time, streamed) into slf/<code>.json. Returns [{ station, readings, bytes }]. */
export async function backfillSlf({ dir, from = FIRST_DAY, to, fetchFn = fetch, log = () => {} }) {
  const out = [];
  const jobs = [...SLF_IMIS.map((code) => ({ code, kind: 'imis' })), ...SLF_MANUAL.map((code) => ({ code, kind: 'manual' }))];
  for (const { code, kind } of jobs) {
    try {
      const res = await fetchFn(SLF_URL[kind](code), { headers: { 'User-Agent': UA } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let readings = await parseSlf(responseLines(res), kind, from);
      if (to) readings = readings.filter((x) => localParts(Date.parse(x.at)).date <= to);
      const file = path.join(dir, 'slf', `${code}.json`);
      await writeJson(file, { station: code, kind, source: SLF_URL[kind](code), from, readings });
      out.push({ station: code, readings: readings.length, first: readings[0]?.at ?? null, last: readings.at(-1)?.at ?? null, bytes: (await stat(file)).size });
      log(`SLF ${code}: ${readings.length} readings`);
    } catch (e) { out.push({ station: code, error: String(e?.message || e) }); log(`SLF ${code} FAILED: ${e?.message || e}`); }
  }
  return out;
}

// ---------- MeteoSwiss stations ----------
const GEO = 'https://data.geo.admin.ch';
export const OBS_BACKFILL = [
  { code: 'WFJ', slug: 'wfj', kind: 'smn' }, { code: 'DAV', slug: 'dav', kind: 'smn' }, { code: 'ARO', slug: 'aro', kind: 'smn' },
  { code: 'KLA', slug: 'kla', kind: 'precip' }, // a rain gauge: its own collection, one column
];
/** File names (after the station folder) for years `fromYear` to this year: the decades in `historical`, then `recent`, then `now`. */
export function obsUrls(st, fromYear, thisYear) {
  const coll = st.kind === 'precip' ? 'ogd-smn-precip' : 'ogd-smn';
  const base = `${GEO}/ch.meteoschweiz.${coll}/${st.slug}/${coll}_${st.slug}_h`;
  const decades = [];
  for (let d = Math.floor(fromYear / 10) * 10; d <= Math.floor((thisYear - 1) / 10) * 10; d += 10) decades.push(`${base}_historical_${d}-${d + 9}.csv`);
  return [...decades.map((url) => ({ url })), { url: `${base}_recent.csv` }, { url: `${base}_now.csv`, optional: true }];
}

/** Text of one station CSV (';' separated) -> Map of local hour label -> record, from Zurich day `from` on. parseSmn for full files; the rain gauge has its own path. */
export function parseObsCsv(text, code, from = FIRST_DAY) {
  const lines = text.split('\n').filter((l) => l.trim());
  const header = lines.shift().trim().split(';');
  const keep = (k) => k.slice(0, 10) >= from;
  const out = new Map();
  if (header.includes('tre200h0') && header.includes('sre000h0')) {
    for (const [k, v] of parseSmn(lines, header, code)) if (keep(k)) out.set(k, v);
    return out;
  }
  const p = header.indexOf('rre150h0');
  if (p < 0) throw new Error(`unexpected columns in the ${code} station file`);
  for (const line of lines) {
    const f = line.trim().split(';');
    if (f[0] !== code) continue;
    const m = f[1]?.match(/^(\d\d)\.(\d\d)\.(\d{4}) (\d\d):(\d\d)$/);
    if (!m) continue;
    const k = localHour(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) - 3600000); // end of the hour -> start
    if (!keep(k)) continue;
    const v = f[p] !== '' && f[p] !== undefined && !Number.isNaN(parseFloat(f[p])) ? parseFloat(f[p]) : null;
    out.set(k, { temp: null, precip: v, sun: null, wind: null, gust: null, hs: null });
  }
  return out;
}

/** Download the station files (one at a time) into obs/<code>.json: { station, time, temp, precip, sun, wind, gust, hs }. */
export async function backfillObs({ dir, from = FIRST_DAY, to, now = Date.now, fetchFn = fetch, log = () => {} }) {
  const out = [];
  const thisYear = new Date(now()).getUTCFullYear();
  for (const st of OBS_BACKFILL) {
    try {
      const map = new Map();
      for (const { url, optional } of obsUrls(st, +from.slice(0, 4), thisYear)) {
        const res = await fetchFn(url, { headers: { 'User-Agent': UA } });
        if (!res.ok) { if (optional) continue; throw new Error(`HTTP ${res.status} for ${url}`); }
        for (const [k, v] of parseObsCsv(await res.text(), st.code, from)) map.set(k, v); // the newer file wins
      }
      const time = [...map.keys()].filter((k) => !to || k.slice(0, 10) <= to).sort();
      const s = { station: st.code, source: 'MeteoSwiss', time };
      for (const f of ['temp', 'precip', 'sun', 'wind', 'gust', 'hs']) s[f] = time.map((t) => map.get(t)[f]);
      const file = path.join(dir, 'obs', `${st.code}.json`);
      await writeJson(file, s);
      out.push({ station: st.code, hours: time.length, first: time[0] ?? null, last: time.at(-1) ?? null, bytes: (await stat(file)).size });
      log(`obs ${st.code}: ${time.length} hours`);
    } catch (e) { out.push({ station: st.code, error: String(e?.message || e) }); log(`obs ${st.code} FAILED: ${e?.message || e}`); }
  }
  return out;
}
