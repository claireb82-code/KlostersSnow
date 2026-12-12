// Safety net and manual trigger. The Vercel cron in vercel.json calls this once a day so the data is refreshed
// even if nobody visits; the 4-hourly schedule itself lives in lib/schedule.mjs and is started from /api/data.
// Other callers only start a refresh when one is due, so a stray visit cannot hammer the data providers.
import { refresh } from '../lib/refresh.mjs';
import { blobStore } from '../lib/store.mjs';
import { refreshIfDue } from '../lib/ondemand.mjs';

export const config = { maxDuration: 60 };

const MIN_GAP_CRON_MS = 10 * 60e3;

export async function GET(request) {
  const isCron = (request.headers.get('user-agent') || '').includes('vercel-cron');
  const prev = await blobStore.readJson('latest.json', { fresh: true }).catch(() => null);
  const age = prev ? Date.now() - Date.parse(prev.generated_at) : Infinity;
  if (isCron && age >= MIN_GAP_CRON_MS) {
    const lines = [];
    const { latest } = await refresh({ store: blobStore, log: (l) => lines.push(l) });
    return Response.json({ ok: true, generated_at: latest.generated_at, sources: latest.sources.length, errors: latest.errors, log: lines });
  }
  const state = await refreshIfDue({ store: blobStore, run: () => refresh({ store: blobStore }) });
  const latest = await blobStore.readJson('latest.json', { fresh: true }).catch(() => null);
  return Response.json({ ok: true, state, generated_at: latest?.generated_at });
}
