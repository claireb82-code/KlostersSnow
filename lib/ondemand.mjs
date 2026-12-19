// The refresh timing: whoever asks for the data (Vercel Schedules via /api/refresh, a visit, or the GitHub back-up poke)
// starts a refresh when the saved data is older than the current 4-hour slot. A short lock stops
// several visitors starting several refreshes, and a failed run is retried at most every LOCK_MS.
import { isDue } from './schedule.mjs';

const LOCK_MS = 10 * 60e3;

/**
 * Returns 'started' | 'fresh' | 'busy' | 'failed'. `run` does the refresh and is handed to `waitUntil`; without `waitUntil` it is waited
 * for, and 'failed' means it threw (in the background that can only be logged).
 * A caller that has just read latest.json passes it as `latest`, so it is not read twice.
 */
export async function refreshIfDue({ store, run, waitUntil, now = Date.now(), latest: known }) {
  const latest = known !== undefined ? known : await store.readJson('latest.json', { fresh: true }).catch(() => null);
  if (!isDue(latest, now)) return 'fresh';
  if (store.tryLock) {
    // a store with an atomic lock (Redis): one caller gets it, and it expires by itself
    if (!(await store.tryLock('refresh_lock.json', LOCK_MS / 1000))) return 'busy';
  } else {
    const lock = await store.readJson('refresh_lock.json', { fresh: true }).catch(() => null);
    if (lock && now - Date.parse(lock.started_at) < LOCK_MS) return 'busy';
    await store.writeJson('refresh_lock.json', { started_at: new Date(now).toISOString() });
  }
  const job = Promise.resolve().then(run).then(() => 'started', (e) => { console.error('refresh failed', e); return 'failed'; });
  if (!waitUntil) return job;
  waitUntil(job);
  return 'started';
}
