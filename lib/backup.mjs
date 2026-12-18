// The daily backup of what cannot be rebuilt: the accuracy log (see README, Accuracy log) and the forecast snapshots (lib/snapshots.mjs).
// GET /api/backup returns the whole raw accuracy log; /api/backup?snapshots=days lists the days that have snapshots, and
// /api/backup?snapshots=YYYY-MM-DD returns one day's records as stored (one day per call keeps each answer far below Vercel's 4.5 MB).
// Every form answers only a caller that sends the secret in BACKUP_TOKEN as
// "Authorization: Bearer <token>". With no token set the endpoint does not exist (404), and a wrong or missing token
// looks the same, so nobody can tell it is there. The daily GitHub Action (.github/workflows/backup.yml) is the caller.
import { timingSafeEqual } from 'node:crypto';
import { snapshotDays, readSnapshotDay, isDay } from './snapshots.mjs';

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const noStore = { 'Cache-Control': 'no-store' };
export const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
/** True only when a token is configured and the request carries it (shared with the back-testing app's backup). */
export const tokenOk = (request, token) => !!token && same(request.headers.get('authorization') || '', `Bearer ${token}`);

/** `store` has readJson; `token` is the configured secret (or undefined). */
export async function backupResponse(request, store, token) {
  if (!tokenOk(request, token)) return notFound();
  const snap = new URL(request.url).searchParams.get('snapshots');
  if (snap != null) return snapshotsResponse(store, snap);
  let log;
  try { log = await store.readJson('accuracy_log.json', { fresh: true }); } catch (e) {
    console.error('backup read failed', e);
    return Response.json({ error: 'storage unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!log) return Response.json({ error: 'no accuracy log saved' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return Response.json(log, { headers: { 'Cache-Control': 'no-store' } });
}

async function snapshotsResponse(store, snap) {
  if (snap !== 'days' && !isDay(snap)) return Response.json({ error: 'snapshots must be "days" or a date YYYY-MM-DD' }, { status: 400, headers: noStore });
  try {
    if (snap === 'days') return Response.json({ days: await snapshotDays(store) }, { headers: noStore });
    return Response.json({ day: snap, records: await readSnapshotDay(store, snap) }, { headers: noStore });
  } catch (e) {
    console.error('snapshot backup read failed', e);
    return Response.json({ error: 'storage unavailable' }, { status: 503, headers: noStore });
  }
}
