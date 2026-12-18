// The daily back-testing run (backtest/lib/backtest.mjs), called by Vercel Schedules (vercel.json in this folder) and open to anyone:
// a call within an hour of the last run, or while one is running, does nothing.
import { appStore } from '../../lib/store.mjs';
import { runIfDue } from '../lib/backtest.mjs';

export const config = { maxDuration: 300 };

export async function GET() {
  const lines = [];
  try {
    const out = await runIfDue({ store: appStore, log: (l) => lines.push(l) });
    return Response.json({ ok: true, ...out, log: lines }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('back-testing run failed', e);
    return Response.json({ ok: false, error: String(e?.message || e), log: lines }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
