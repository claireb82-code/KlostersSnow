// The scheduled refresh. Vercel Schedules (vercel.json, "schedules") calls this every 4 hours, two minutes after each slot starts
// (00:07, 04:07, 08:07, 12:07, 16:07, 20:07 Zurich time; Vercel may run it up to 15 minutes late on the free plan). The schedule
// itself lives in lib/schedule.mjs: a refresh only starts when the saved data is older than the current slot, so a call that comes
// late, twice, or from anyone else is cheap and cannot hammer the data providers or save the same slot twice.
// Visits (/api/data) and the GitHub workflow (.github/workflows/refresh.yml) start refreshes the same way, as a back-up.
import { refresh } from '../lib/refresh.mjs';
import { appStore } from '../lib/store.mjs';
import { refreshIfDue } from '../lib/ondemand.mjs';
import { isDue } from '../lib/schedule.mjs';
import { cache } from '../lib/cached.mjs';

export const config = { maxDuration: 300 };

const noStore = { 'Cache-Control': 'no-store' };

export async function GET() {
  const lines = [];
  let error, done;
  // no waitUntil: the refresh runs inside this call, so the schedule's run shows whether it worked (500 when it did not)
  const run = async () => {
    try { done = await refresh({ store: appStore, log: (l) => lines.push(l) }); } catch (e) { error = String(e?.message || e); throw e; }
  };
  // a kept copy may only say "fresh" (generated_at only grows); when it says due, or there is none, read the store again
  let latest = cache.peek('latest', 60e3);
  if (!latest || isDue(latest)) {
    latest = await appStore.readJson('latest.json', { fresh: true }).catch(() => null);
    cache.put('latest', latest);
  }
  let state;
  try { state = await refreshIfDue({ store: appStore, run, latest }); } catch (e) { // the lock could not be taken: the store is down
    console.error('refresh could not start', e);
    state = 'failed'; error = String(e?.message || e);
  }
  if (state === 'failed') return Response.json({ ok: false, state, error, log: lines }, { status: 500, headers: noStore });
  const seen = done?.latest ?? latest; // what the refresh made, or what was read above (no second read)
  // a refresh whose forecast snapshot was not saved did not fully work: those forecasts cannot be fetched again
  const ok = !done || done.latest.snapshot.saved;
  return Response.json({ ok, state, generated_at: seen?.generated_at, snapshot: seen?.snapshot, log: lines }, { headers: noStore });
}
