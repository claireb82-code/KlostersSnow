// Read-only data for the page: GET /api/data (latest forecasts) or /api/data?part=accuracy (accuracy log).
// Also the in-code scheduler: if the saved data is older than the current 4-hour slot (08:05 Zurich, then
// every 4 hours), the first request starts a refresh in the background and still answers with the saved data.
import { waitUntil } from '@vercel/functions';
import { blobStore } from '../lib/store.mjs';
import { refresh } from '../lib/refresh.mjs';
import { refreshIfDue } from '../lib/ondemand.mjs';
import { publicView } from '../lib/accuracy.mjs';

export const config = { maxDuration: 60 };

export async function GET(request) {
  const part = new URL(request.url).searchParams.get('part');
  const name = part === 'accuracy' ? 'accuracy_log.json' : 'latest.json';
  let data;
  try { data = await blobStore.readJson(name); } catch (e) {
    console.error('storage read failed', e); // not the same as "no data yet": say so, and do not cache it
    return Response.json({ error: 'storage unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  // only the main data decides when a refresh is due (the page asks for both files together), and it reuses what it just read
  let state = 'fresh';
  if (!part) { try { state = await refreshIfDue({ store: blobStore, waitUntil, run: () => refresh({ store: blobStore }), latest: data }); } catch (e) { console.error('schedule check failed', e); } }
  // the data only changes every 4 hours: a longer CDN cache means fewer reads of the store
  const headers = { 'Cache-Control': state === 'started' ? 'no-store' : 'public, s-maxage=300, stale-while-revalidate=600', 'X-Refresh': state };
  if (!data) return Response.json({ empty: true }, { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Refresh': state } });
  return Response.json(part === 'accuracy' && data.schema === 2 ? publicView(data) : data, { headers });
}
