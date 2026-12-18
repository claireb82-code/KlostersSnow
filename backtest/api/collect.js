// The twice-daily collection (backtest/lib/collect.mjs), called by Vercel Schedules (vercel.json in this folder) and open to anyone:
// a call while a collection is running does nothing, and a forecast already saved is never fetched or written again.
import { appStore } from '../../lib/store.mjs';
import { collectIfDue } from '../lib/collect.mjs';

export const config = { maxDuration: 300 };

export async function GET() {
  const lines = [];
  try {
    const out = await collectIfDue({ store: appStore, log: (l) => lines.push(l) });
    const ok = !out.missing?.length && !out.slf?.error; // still status 200: the schedule must not retry-storm
    return Response.json({ ok, ...out, log: lines }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('collection failed', e);
    return Response.json({ ok: false, error: String(e?.message || e), log: lines }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
