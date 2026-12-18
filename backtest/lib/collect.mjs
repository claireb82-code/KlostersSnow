// Stage 1 of the back-testing plan (Backtesting_Plan.md): collect what cannot be recovered later. Forecasts for the eight sites,
// SLF readings and Holfuy readings, all under keys that start with `backtest:` (nothing else is ever written here).
//
// Forecasts: one hash per Zurich day, 13 fields (MeteoSwiss, four Open-Meteo models, Met.no per site), each saved on its own with
// hsetnx the moment it is ready, so one failing or slow source loses only itself and a saved forecast is never overwritten. A second
// run in the same day fetches only the fields still missing. Hourly values only: daily rows and ride scores can be worked out again
// (dailyRows, addRide).
import { getJson } from '../../lib/http.mjs';
import { encodeSnapshot, decodeSnapshot } from '../../lib/snapshots.mjs';
import { todayLocal } from '../../lib/time.mjs';
import { fetchMeteoSwiss } from '../../lib/meteoswiss.mjs';
import { fetchMetNo } from '../../lib/metno.mjs';
import { HOURLY, openMeteoSeries } from '../../lib/openmeteo.mjs';
import { SITES, MS_POINTS } from './sites.mjs';
import { fetchHolfuy, fetchSlf } from './stations.mjs';

export const CK = {
  fc: (day) => `backtest:fc:${day}`, fcDays: 'backtest:fc_days', holfuy: (day) => `backtest:holfuy:${day}`, slf: (day) => `backtest:slf:${day}`,
  collectLock: 'backtest:collect_lock', holfuyLock: 'backtest:holfuy_lock',
};
export const OM_MODELS = ['meteoswiss_icon_ch1', 'meteoswiss_icon_ch2', 'icon_seamless', 'ecmwf_ifs'];
export const FC_FIELDS = ['meteoswiss', ...OM_MODELS.map((m) => `openmeteo:${m}`), ...SITES.map((s) => `metno:${s.id}`)];
const TIMEOUT_MS = 200000;

const r = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

/** Drop the hours in which every field is null and round (sun to 3 decimals, the rest to 2). All fields stay, so dailyRows and addRide still work. */
export function compactHourly(hourly) {
  const fields = Object.keys(hourly).filter((k) => k !== 'time');
  const keep = hourly.time.map((_, i) => i).filter((i) => fields.some((f) => hourly[f]?.[i] != null));
  const out = { time: keep.map((i) => hourly.time[i]) };
  for (const f of fields) out[f] = keep.map((i) => r(hourly[f]?.[i] ?? null, f === 'sun' ? 3 : 2));
  return out;
}

/**
 * One request for all eight sites and the given models; returns the eight `hourly` objects in SITES order, columns always named
 * `<variable>_<model>`. With a single model Open-Meteo leaves the suffix off, so it is put back here.
 */
export async function fetchOpenMeteoSites(models) {
  const url = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: SITES.map((s) => s.lat).join(','), longitude: SITES.map((s) => s.lon).join(','), elevation: SITES.map((s) => s.elevation_m).join(','),
    models: models.join(','), hourly: HOURLY.join(','), timezone: 'Europe/Zurich', forecast_days: 16, past_days: 2, wind_speed_unit: 'kmh',
  });
  const d = await getJson(url, { retries: 2, retryMs: 6000 });
  if (!Array.isArray(d) || d.length !== SITES.length) throw new Error(`Open-Meteo: expected ${SITES.length} places, got ${Array.isArray(d) ? d.length : typeof d}`);
  return d.map(({ hourly }) => {
    if (models.length !== 1 || !hourly) return hourly;
    const h = { time: hourly.time };
    for (const v of HOURLY) h[`${v}_${models[0]}`] = hourly[v];
    return h;
  });
}

const DEFAULT_FETCHERS = {
  meteoswiss: (points) => fetchMeteoSwiss(points),
  openmeteo: fetchOpenMeteoSites,
  metno: (site) => fetchMetNo({ lat: site.lat, lon: site.lon, altitude: site.elevation_m }),
  slf: fetchSlf,
};

const asSource = (s, extra) => ({
  id: s.id, site: null, ...extra, label: s.label, elevation_m: s.elevation_m, model_run: s.run ?? null, basis: s.basis ?? null, hourly: compactHourly(s.hourly),
});

/**
 * Save what the day still lacks. `fetchers` (meteoswiss(points), openmeteo(models), metno(site), slf()) are injectable for tests.
 * Returns { day, saved, already, missing: [{ field, error }], slf: { stations, days, failed } | { error } }.
 * A failed read of the day throws before anything is fetched or written (an outage must never look like an empty day).
 */
export async function collect({ store, now = Date.now(), fetchers = {}, timeoutMs = TIMEOUT_MS, log = () => {} }) {
  const f = { ...DEFAULT_FETCHERS, ...fetchers };
  const day = todayLocal(now);
  const have = new Set(await store.hkeys(CK.fc(day)));
  const saved = [], already = FC_FIELDS.filter((x) => have.has(x)), missing = [];
  const todo = FC_FIELDS.filter((x) => !have.has(x));
  // fsStore reads and writes a whole file per call, so writes go one after the other (cheap on Redis too)
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  let dayListed = false;

  async function saveField(ctl, field, sources, fetchedAt) {
    if (ctl.dead) return;
    const value = encodeSnapshot({ schema: 1, field, fetched_at: fetchedAt, local_date: day, sources });
    // the day is listed before its first field: a day with data that is not listed would be missed by the backup for good
    const added = await serial(async () => {
      if (!dayListed) { await store.sadd(CK.fcDays, day); dayListed = true; }
      return store.hsetnx(CK.fc(day), field, value);
    });
    (added ? saved : already).push(field);
    log(`${field}: ${added ? 'saved' : 'was already there'}, ${Math.round(value.length / 1024)} KB`);
  }
  const fail = (field, e) => { missing.push({ field, error: String(e?.message || e) }); log(`${field}: MISSING (${String(e?.message || e)})`); };
  const done = (field) => saved.includes(field) || already.includes(field) || missing.some((m) => m.field === field);

  /** Run one group with its own time limit; whatever it has not settled by then, or by a throw, is missing. */
  async function group(fields, fn) {
    if (!fields.length) return;
    const ctl = { dead: false };
    let timer;
    const limit = new Promise((_, rej) => { timer = setTimeout(() => { ctl.dead = true; rej(new Error(`timed out after ${timeoutMs} ms`)); }, timeoutMs); });
    try { await Promise.race([fn(ctl), limit]); } catch (e) { for (const x of fields) if (!done(x)) fail(x, e); } finally { clearTimeout(timer); }
    for (const x of fields) if (!done(x)) fail(x, 'not saved');
  }

  const meteoswiss = () => group(todo.filter((x) => x === 'meteoswiss'), async (ctl) => {
    const src = await f.meteoswiss(MS_POINTS);
    const at = new Date().toISOString();
    if (src.length !== MS_POINTS.length || src.some((s) => !s.hourly?.time?.length)) throw new Error('MeteoSwiss: a point has no hours');
    await saveField(ctl, 'meteoswiss', src.map((s) => asSource(s, {})), at);
  });

  const openmeteo = () => {
    const models = OM_MODELS.filter((m) => todo.includes(`openmeteo:${m}`));
    return group(models.map((m) => `openmeteo:${m}`), async (ctl) => {
      const answer = await f.openmeteo(models);
      const at = new Date().toISOString();
      if (!Array.isArray(answer) || answer.length !== SITES.length) throw new Error(`Open-Meteo: expected ${SITES.length} places`);
      for (const model of models) {
        const field = `openmeteo:${model}`;
        try {
          const sources = SITES.map((site, i) => {
            const s = openMeteoSeries(answer[i], model);
            if (!s) throw new Error(`${model} has no data at ${site.id}`);
            return { id: `om_${model}_${site.id}`, site: site.id, model, label: `Open-Meteo ${model}, ${site.name}`, elevation_m: site.elevation_m, model_run: null,
              basis: { snow: 'model snowfall', sun: s.hasSun ? 'sunshine duration' : 'cloud cover (1 - cloud)' }, hourly: compactHourly(s.hourly) };
          });
          await saveField(ctl, field, sources, at);
        } catch (e) { fail(field, e); }
      }
    });
  };

  const metno = () => group(SITES.filter((s) => todo.includes(`metno:${s.id}`)).map((s) => `metno:${s.id}`), async (ctl) => {
    for (const site of SITES) {
      const field = `metno:${site.id}`;
      if (!todo.includes(field) || ctl.dead) continue;
      try { // one site failing must not stop the next
        const [s] = await f.metno(site);
        const at = new Date().toISOString();
        if (!s?.hourly?.time?.length) throw new Error('no hours');
        await saveField(ctl, field, [asSource(s, { site: site.id })], at);
      } catch (e) { fail(field, e); }
    }
  });

  const slf = async () => {
    let timer;
    const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`SLF timed out after ${timeoutMs} ms`)), timeoutMs); });
    try { return await Promise.race([saveSlf({ store, fetch: f.slf }), limit]); } catch (e) { return { error: String(e?.message || e) }; } finally { clearTimeout(timer); }
  };

  const [, , , slfResult] = await Promise.all([meteoswiss(), openmeteo(), metno(), slf()]);
  if (slfResult.error) log(`SLF FAILED: ${slfResult.error}`);
  return { day, saved, already, missing, slf: slfResult };
}

/**
 * Save the SLF readings, merged by reading time with what is saved for each Zurich day. All reads come before any write, so a failed
 * read throws and writes nothing. A new value wins, a new null never replaces a saved value. Stored per station: the day's readings,
 * sorted by time, without `day`.
 */
export async function saveSlf({ store, fetch = fetchSlf }) {
  const { readings, failed = [] } = await fetch();
  const byDay = new Map(); // day -> station -> readings
  for (const [station, list] of Object.entries(readings)) {
    for (const x of list) {
      if (!byDay.has(x.day)) byDay.set(x.day, new Map());
      const st = byDay.get(x.day);
      if (!st.has(station)) st.set(station, []);
      st.get(station).push(x);
    }
  }
  const saved = new Map();
  for (const day of byDay.keys()) saved.set(day, await store.hgetall(CK.slf(day)) || {});
  const writes = [];
  for (const [day, st] of byDay) {
    for (const [station, list] of st) {
      const old = saved.get(day)[station] ? decodeSnapshot(saved.get(day)[station]) : [];
      const m = new Map(old.map((x) => [x.at, x]));
      for (const { day: _d, ...x } of list) {
        const prev = m.get(x.at);
        if (!prev) { m.set(x.at, x); continue; }
        const merged = { ...prev };
        for (const [k, v] of Object.entries(x)) if (v != null) merged[k] = v;
        m.set(x.at, merged);
      }
      const arr = [...m.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
      if (JSON.stringify(arr) !== JSON.stringify(old)) writes.push([day, station, arr]);
    }
  }
  for (const [day, station, arr] of writes) await store.hset(CK.slf(day), station, encodeSnapshot(arr));
  return { stations: new Set([...byDay.values()].flatMap((st) => [...st.keys()])).size, days: byDay.size, failed };
}

/** Save the latest Holfuy readings, one field per station and reading time; a reading already saved is left alone. */
export async function saveHolfuy({ store, fetch = fetchHolfuy }) {
  const list = await fetch();
  let added = 0;
  for (const { station, at, day, ...rest } of list) if (await store.hsetnx(CK.holfuy(day), `${station}|${at}`, JSON.stringify(rest))) added++;
  return { readings: list.length, added };
}

/** The run as the endpoint starts it: one collection at a time (a lock that expires by itself). */
export async function collectIfDue({ store, ...rest }) {
  if (store.tryLock && !(await store.tryLock(CK.collectLock, 600))) return { state: 'busy' };
  return { state: 'done', ...(await collect({ store, ...rest })) };
}
export async function holfuyIfDue({ store, ...rest }) {
  if (store.tryLock && !(await store.tryLock(CK.holfuyLock, 120))) return { state: 'busy' };
  return { state: 'done', ...(await saveHolfuy({ store, ...rest })) };
}
