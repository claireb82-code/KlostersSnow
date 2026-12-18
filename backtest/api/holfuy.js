// The Holfuy readings (backtest/lib/collect.mjs), called every 15 minutes by Vercel Schedules and open to anyone: at most one call to
// Holfuy every 2 minutes. Answers with counts only, never the readings.
import { appStore } from '../../lib/store.mjs';
import { holfuyIfDue } from '../lib/collect.mjs';
import { HOLFUY_ON } from '../lib/sites.mjs';

export const config = { maxDuration: 30 };

export async function GET() {
  if (!HOLFUY_ON) return Response.json({ ok: true, state: 'off' }, { headers: { 'Cache-Control': 'no-store' } }); // nothing is asked of Holfuy
  try {
    const out = await holfuyIfDue({ store: appStore });
    return Response.json({ ok: true, ...out }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('holfuy collection failed', e);
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
