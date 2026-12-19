// The ski-area summary for the page (written by each scoring run). Read-only, cached for 5 minutes at the CDN.
import { appStore } from '../../lib/store.mjs';
import { cache } from '../../lib/cached.mjs';
import { SK } from '../lib/score-sites-run.mjs';

export const config = { maxDuration: 10 };

// per instance, so odd query strings do not each read the store (this is not a rate limit)
export async function GET() {
  let data;
  try { data = await cache.get('sites.js', 5 * 60e3, () => appStore.readJson(SK.summary)); } catch (e) {
    console.error('storage read failed', e);
    return Response.json({ error: 'storage unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!data) return Response.json({ empty: true }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return Response.json(data, { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } });
}
