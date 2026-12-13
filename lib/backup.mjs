// The daily backup of the accuracy log: the one file that cannot be rebuilt (see README, Accuracy log).
// GET /api/backup returns the whole raw file, but only to a caller that sends the secret in BACKUP_TOKEN as
// "Authorization: Bearer <token>". With no token set the endpoint does not exist (404), and a wrong or missing token
// looks the same, so nobody can tell it is there. The daily GitHub Action (.github/workflows/backup.yml) is the caller.
import { timingSafeEqual } from 'node:crypto';

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

/** `store` has readJson; `token` is the configured secret (or undefined). */
export async function backupResponse(request, store, token) {
  if (!token) return notFound();
  const got = request.headers.get('authorization') || '';
  if (!same(got, `Bearer ${token}`)) return notFound();
  let log;
  try { log = await store.readJson('accuracy_log.json', { fresh: true }); } catch (e) {
    console.error('backup read failed', e);
    return Response.json({ error: 'storage unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!log) return Response.json({ error: 'no accuracy log saved' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return Response.json(log, { headers: { 'Cache-Control': 'no-store' } });
}
