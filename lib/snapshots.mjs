// Forecast snapshots, for back-testing: at every refresh, what each source forecast for every hour and day ahead, saved before the
// next refresh replaces it (see suggestions.md, section 1, and README, Forecast snapshots). Nothing here is scored or shown yet.
//
// One record per refresh, kept for good. In Redis each Zurich day is one hash, `snapshots:YYYY-MM-DD`, with one field per refresh
// (its fetch time, ISO) holding the record as Brotli-compressed JSON in base64 (about 27 KB for all 11 sources on 18 Dec 2026;
// gzip made it twice that). A set, `snapshot_days`, lists the days, so a backup can read
// one day at a time without scanning keys. Saving costs two commands a refresh.
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { RIDE_VERSION, RIDE_INPUTS, DAY_WINDOW } from './ride.mjs';

export const SNAPSHOT_SCHEMA = 1;
export const DAYS_SET = 'snapshot_days';
export const dayKey = (day) => `snapshots:${day}`;
export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * The record of one refresh. `fresh` holds the sources fetched in this run, each with its `hourly` series and the `days` built from it
 * (summaries, ride inputs and scores, with their `hours`, `partial` and `ride.partial` marks). Stale sources (old data reused after a
 * failed fetch) are never passed in; the groups that failed, wholly or partly (the error says which), are listed in `missing`.
 * `model_run` is the model's own run time where the source gives one (MeteoSwiss, Met.no). Open-Meteo gives none: its `run` is our
 * fetch time, so `model_run` is null and repeats there can only be found by comparing the values.
 */
export function buildSnapshot({ fresh, missing = [], fetchedAt, localDate }) {
  return {
    schema: SNAPSHOT_SCHEMA,
    fetched_at: fetchedAt,
    local_date: localDate,
    ride: { version: RIDE_VERSION, inputs: RIDE_INPUTS, day_window: DAY_WINDOW },
    sources: fresh.map(({ credit, hourly, days, ...meta }) => ({
      ...meta,
      model_run: meta.group === 'openmeteo' ? null : meta.run ?? null,
      hourly,
      days,
    })),
    missing,
  };
}

export const encodeSnapshot = (rec) => {
  const raw = Buffer.from(JSON.stringify(rec));
  return brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }).toString('base64');
};
export const decodeSnapshot = (b64) => JSON.parse(brotliDecompressSync(Buffer.from(b64, 'base64')).toString('utf8'));

/** Save one record under its day and fetch time; returns its stored size in bytes. Throws on failure. */
export async function saveSnapshot(store, rec) {
  const b64 = encodeSnapshot(rec);
  await store.hset(dayKey(rec.local_date), rec.fetched_at, b64);
  await store.sadd(DAYS_SET, rec.local_date);
  return b64.length;
}

/**
 * The refresh's way in: save, and never let a failure stop the refresh. Returns what the refresh keeps in latest.json
 * (`{ saved, fetched_at, sources, kb }` or `{ saved: false, error }`), which is not shown on the page.
 */
export async function saveSnapshotSafely(store, rec, log = () => {}) {
  try {
    const kb = Math.round((await saveSnapshot(store, rec)) / 1024);
    log(`snapshot: ${rec.sources.length} sources, ${kb} KB saved`);
    return { saved: true, fetched_at: rec.fetched_at, sources: rec.sources.length, kb };
  } catch (e) {
    const error = String(e?.message || e);
    console.error('snapshot save failed', e);
    log(`snapshot FAILED (the refresh goes on): ${error}`);
    return { saved: false, fetched_at: rec.fetched_at, error };
  }
}

/** Every day that has snapshots, sorted. */
export async function snapshotDays(store) {
  return ((await store.smembers(DAYS_SET)) || []).filter(isDay).sort();
}

/** One day's records as stored: `{ fetched_at: base64 }`, or {} when there are none. */
export async function readSnapshotDay(store, day) {
  return (await store.hgetall(dayKey(day))) || {};
}

/** Put a day's records back without overwriting any that are there. Returns how many were added. Safe to run twice. */
export async function restoreSnapshotDay(store, day, records) {
  let added = 0;
  for (const [fetchedAt, b64] of Object.entries(records)) {
    const rec = decodeSnapshot(b64); // refuses anything that is not a readable record
    if (rec.local_date !== day || rec.fetched_at !== fetchedAt) throw new Error(`record ${fetchedAt} does not belong to ${day}`);
    if (await store.hsetnx(dayKey(day), fetchedAt, b64)) added++;
  }
  if (Object.keys(records).length) await store.sadd(DAYS_SET, day);
  return added;
}
