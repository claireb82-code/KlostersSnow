// The daily scoring of the ski areas (backtest/lib/score-sites-run.mjs), called by Vercel Schedules (vercel.json in this folder) and open to
// anyone: a call while a run is going does nothing. Answers with counts and dates only.
import { appStore } from '../../lib/store.mjs';
import { siteScoresIfDue } from '../lib/score-sites-run.mjs';

export const config = { maxDuration: 300 };

export async function GET() {
  const lines = [];
  try {
    const out = await siteScoresIfDue({ store: appStore, log: (l) => lines.push(l) });
    return Response.json({ ok: true, ...out, log: lines }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('site scoring failed', e);
    return Response.json({ ok: false, error: String(e?.message || e), log: lines }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
