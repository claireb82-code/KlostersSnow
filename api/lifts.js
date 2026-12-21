// How many lifts are open at Madrisa and Parsenn: GET /api/lifts. Read from Davos Klosters Mountains' own page (lib/lifts.mjs),
// apart from the refresh, the accuracy log and the snapshots, and never stored. Their page is read at most once per 15 minutes per
// instance and per CDN region, and only while someone is looking; a failure is answered (503) and remembered for 5 minutes, so a
// broken page of theirs is not asked again and again.
import { fetchLifts } from '../lib/lifts.mjs';
import { cache } from '../lib/cached.mjs';

export const OK_S = 900, FAIL_S = 300;
let failedAt = -Infinity;

export const config = { maxDuration: 30 };

export async function GET(_request, { load = fetchLifts, now = () => Date.now() } = {}) {
  if (now() - failedAt < FAIL_S * 1000 && !cache.peek('lifts', OK_S * 1000)) return unavailable();
  try {
    const data = await cache.get('lifts', OK_S * 1000, () => load());
    return Response.json(data, { headers: { 'Cache-Control': `public, s-maxage=${OK_S}, stale-while-revalidate=60` } });
  } catch (e) {
    console.error('lift status failed', e);
    failedAt = now();
    return unavailable();
  }
}

function unavailable() {
  return Response.json({ error: 'lift status unavailable' }, { status: 503, headers: { 'Cache-Control': `public, s-maxage=${FAIL_S}` } });
}

/** For the tests: forget a remembered failure. */
export function resetLifts() { failedAt = -Infinity; }
