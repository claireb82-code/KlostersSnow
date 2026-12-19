// Read-only data for the page: GET /api/data (latest forecasts) or /api/data?part=accuracy (accuracy log).
// Also the in-code scheduler: if the saved data is older than the current 4-hour slot (08:05 Zurich, then
// every 4 hours), the first request starts a refresh in the background and still answers with the saved data.
import { waitUntil } from '@vercel/functions';
import { appStore } from '../lib/store.mjs';
import { refresh } from '../lib/refresh.mjs';
import { refreshIfDue } from '../lib/ondemand.mjs';
import { publicView } from '../lib/accuracy.mjs';
import { isDue } from '../lib/schedule.mjs';
import { cache } from '../lib/cached.mjs';

// per instance, so a random query string cannot make every request read the store (this is not a rate limit)
const LATEST_MS = 60e3, ACCURACY_MS = 5 * 60e3;

export const config = { maxDuration: 300 };

export async function GET(request) {
  const part = new URL(request.url).searchParams.get('part');
  let data;
  try {
    if (part === 'accuracy') {
      // keep the finished view, not the raw log; null (missing) is not kept
      data = await cache.get('accuracy', ACCURACY_MS, async () => {
        const raw = await appStore.readJson('accuracy_log.json');
        return raw && raw.schema === 2 ? publicView(raw) : raw;
      });
    } else {
      // a kept copy may only say "fresh" (generated_at only grows): when it says a refresh is due, or there is none, read the store again
      data = await cache.get('latest', LATEST_MS, () => appStore.readJson('latest.json'), { accept: (v) => !isDue(v) });
    }
  } catch (e) {
    console.error('storage read failed', e); // not the same as "no data yet": say so, and do not cache it
    return Response.json({ error: 'storage unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  // only the main data decides when a refresh is due (the page asks for both files together), and it reuses what it just read
  let state = 'fresh';
  if (!part) { try { state = await refreshIfDue({ store: appStore, waitUntil, run: () => refresh({ store: appStore }), latest: data }); } catch (e) { console.error('schedule check failed', e); } }
  // the data only changes every 4 hours: a longer CDN cache means fewer reads of the store. The accuracy log is the big read (about 1 MB)
  // and never starts a refresh, so it keeps an hour; the main data keeps 5 minutes, because its requests notice when a refresh is due
  const maxAge = part === 'accuracy' ? 3600 : 300;
  const headers = { 'Cache-Control': state === 'started' ? 'no-store' : `public, s-maxage=${maxAge}, stale-while-revalidate=600`, 'X-Refresh': state };
  if (!data) return Response.json({ empty: true }, { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Refresh': state } });
  return Response.json(data, { headers });
}
