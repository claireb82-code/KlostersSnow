// The refresh: fetch every public source, build per-source daily rows and ride-day scores, save a snapshot of every fresh
// forecast (hourly, for back-testing: lib/snapshots.mjs), update the accuracy log, and save both files. A source that fails keeps its previous data
// (marked stale) so one bad morning does not blank the page.
import { fetchMeteoSwiss } from './meteoswiss.mjs';
import { fetchOpenMeteo } from './openmeteo.mjs';
import { fetchOpenMeteoHistory } from './history.mjs';
import { fetchMetNo } from './metno.mjs';
import { fetchBulletin, fetchStations } from './slf.mjs';
import { fetchObservations } from './obs.mjs';
import { dailyRows } from './series.mjs';
import { addRide } from './ride.mjs';
import { updateAccuracy, emptyLog, wantsHistory } from './accuracy.mjs';
import { todayLocal } from './time.mjs';
import { within } from './http.mjs';
import { buildSnapshot, saveSnapshotSafely } from './snapshots.mjs';

const GROUPS = {
  meteoswiss: fetchMeteoSwiss,
  openmeteo: fetchOpenMeteo,
  metno: fetchMetNo,
};

// A source (with its retries) that takes longer counts as failed, so the others are still saved inside the function's 300 s.
const SOURCE_TIMEOUT_MS = 200000;

export async function refresh({ store, now = Date.now(), log = () => {}, sourceTimeoutMs = SOURCE_TIMEOUT_MS }) {
  const prev = await store.readJson('latest.json', { fresh: true });
  const acc0 = (await store.readJson('accuracy_log.json', { fresh: true })) || emptyLog();
  const today = todayLocal(now);
  const errors = [];

  // the one-off history backfill runs in this same pass until it has succeeded once
  const wantHistory = wantsHistory(acc0);
  const names = [...Object.keys(GROUPS), 'bulletin', 'stations', 'observations', ...(wantHistory ? ['history'] : [])];
  const jobs = [...Object.values(GROUPS), fetchBulletin, fetchStations, fetchObservations, ...(wantHistory ? [fetchOpenMeteoHistory] : [])];
  const results = await Promise.allSettled(jobs.map((j, i) => within(j(), sourceTimeoutMs, names[i])));
  const got = Object.fromEntries(names.map((n, i) => [n, results[i]]));

  const sources = [];
  const fresh = []; // this run's own forecasts, with their hourly series, for the snapshot
  const fetchedAt = new Date(now).toISOString();
  for (const g of Object.keys(GROUPS)) {
    const r = got[g];
    if (r.status === 'fulfilled') {
      for (const s of r.value) {
        const days = addRide(s.hourly, dailyRows(s.hourly));
        const { hourly, ...meta } = s;
        sources.push({ ...meta, fetched_at: fetchedAt, days });
        fresh.push({ ...meta, hourly, days });
        log(`${s.id}: ${days.length} days`);
      }
      // a group that only partly worked (Open-Meteo: one height failed): what came back is fresh; what was there before and did not
      // come back stays as stale, with the error, exactly as for a failed group. Stale sources never enter the snapshot (`fresh` above).
      if (r.value.failed?.length) {
        const msg = 'partly failed: ' + r.value.failed.map((f) => `${f.elevation} m: ${f.error}`).join('; ');
        errors.push({ group: g, error: msg });
        log(`${g} ${msg}`);
        const have = new Set(r.value.map((s) => s.id));
        for (const old of (prev?.sources || []).filter((x) => x.group === g && !have.has(x.id))) sources.push({ ...old, stale: true, error: msg });
      }
    } else {
      const msg = String(r.reason?.message || r.reason);
      errors.push({ group: g, error: msg });
      log(`${g} FAILED: ${msg}`);
      for (const old of (prev?.sources || []).filter((x) => x.group === g)) {
        sources.push({ ...old, stale: true, error: msg });
      }
    }
  }

  const slf = {
    bulletin: got.bulletin.status === 'fulfilled' ? got.bulletin.value : { ...(prev?.slf?.bulletin || {}), stale: true, error: String(got.bulletin.reason?.message || got.bulletin.reason) },
    stations: got.stations.status === 'fulfilled' ? Object.fromEntries(Object.entries(got.stations.value).map(([k, v]) => [k, { code: v.code, name: v.name, elevation_m: v.elevation_m, latest: v.latest }])) : { ...(prev?.slf?.stations || {}), stale: true },
  };
  if (got.bulletin.status === 'rejected') errors.push({ group: 'bulletin', error: String(got.bulletin.reason?.message || got.bulletin.reason) });
  if (got.stations.status === 'rejected') errors.push({ group: 'stations', error: String(got.stations.reason?.message || got.stations.reason) });

  if (got.observations.status === 'rejected') errors.push({ group: 'observations', error: String(got.observations.reason?.message || got.observations.reason) });

  const latest = { schema: 1, generated_at: fetchedAt, local_date: today, sources, slf, errors };
  const stationData = got.stations.status === 'fulfilled' ? got.stations.value : {};
  const observations = got.observations.status === 'fulfilled' ? got.observations.value : {};
  let history = null;
  if (wantHistory) {
    if (got.history.status === 'fulfilled') { history = got.history.value; log(`history: ${history.length} series`); }
    else log(`history FAILED (tries again next refresh): ${got.history.reason?.message || got.history.reason}`); // not an error shown on the page
  }
  // every refresh keeps its forecasts for good; stale sources are left out (they are an earlier run's data), and a failed save is
  // logged but never stops the refresh. Its outcome is kept in latest.json, not shown on the page.
  latest.snapshot = await saveSnapshotSafely(store, buildSnapshot({
    fresh, fetchedAt, localDate: today, missing: errors.filter((e) => Object.hasOwn(GROUPS, e.group)),
  }), log);

  const acc = updateAccuracy(acc0, { sources, stations: stationData, observations, history, today, nowIso: latest.generated_at });

  await store.writeJson('accuracy_log.json', acc);
  await store.writeJson('latest.json', latest); // written last: its generated_at marks a finished run
  return { latest, accuracy: acc };
}
