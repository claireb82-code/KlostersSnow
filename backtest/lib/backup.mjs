// The back-testing app's backup (what cannot be rebuilt: the saved forecasts, SLF and Holfuy readings, and the app's own station
// record), the counterpart of lib/backup.mjs. GET /api/backup?data=days lists the days; ?data=YYYY-MM-DD returns one day as stored
// (one day per call keeps each answer far below Vercel's 4.5 MB); ?data=obs and ?data=hs_daily return the two long records.
// Same rules as the dashboard's: only a caller with BACKUP_TOKEN (Bearer) gets anything, everything else is a 404.
// Holfuy's readings are returned only with &holfuy=1: its data may not be republished, and this repo's GitHub artifacts are public.
import { tokenOk, notFound } from '../../lib/backup.mjs';
import { decodeSnapshot, isDay } from '../../lib/snapshots.mjs';
import { addDays, todayLocal } from '../../lib/time.mjs';
import { CK } from './collect.mjs';
import { HOLFUY_ON } from './sites.mjs';
import { K } from './backtest.mjs';

const noStore = { 'Cache-Control': 'no-store' };
const json = (body, status = 200) => Response.json(body, { status, headers: noStore });
const KEYS = { obs: K.obs, hs_daily: K.hs };

export async function backtestBackupResponse(request, store, token, now = Date.now()) {
  if (!tokenOk(request, token)) return notFound();
  const u = new URL(request.url);
  const data = u.searchParams.get('data');
  if (data !== 'days' && !Object.hasOwn(KEYS, String(data)) && !isDay(data)) return json({ error: 'data must be "days", "obs", "hs_daily" or a date YYYY-MM-DD' }, 400);
  try {
    if (data === 'days') {
      const first = ((await store.smembers(CK.fcDays)) || []).filter(isDay).sort()[0] ?? null;
      const days = [];
      // the first SLF readings reach back a day before the first forecast
      if (first) for (let d = addDays(first, -1); d <= todayLocal(now); d = addDays(d, 1)) days.push(d);
      return json({ days, first_forecast_day: first });
    }
    if (KEYS[data]) {
      const v = await store.readJson(KEYS[data], { fresh: true });
      return v == null ? json({ error: `no ${data} saved` }, 404) : json(v);
    }
    const [forecasts, slf, holfuy] = await Promise.all([store.hgetall(CK.fc(data)), store.hgetall(CK.slf(data)), store.hgetall(CK.holfuy(data))]);
    const out = { day: data, forecasts: forecasts || {}, slf: slf || {}, holfuy_count: Object.keys(holfuy || {}).length, holfuy_on: HOLFUY_ON };
    if (u.searchParams.get('holfuy') === '1') out.holfuy = holfuy || {};
    return json(out);
  } catch (e) {
    console.error('backtest backup read failed', e);
    return json({ error: 'storage unavailable' }, 503);
  }
}

/**
 * Put one day of a backup back, never overwriting. The whole day is checked before any of it is written: every forecast must decode
 * to a record of this day and field, every SLF value to an array. The day is listed in fc_days only if it has forecasts.
 * Returns { added, total } (fields written, fields in the file).
 */
export async function restoreBacktestDay(store, d) {
  if (!d || !isDay(d.day)) throw new Error('not a back-testing day file');
  const { day } = d, forecasts = d.forecasts || {}, slf = d.slf || {}, holfuy = d.holfuy || {};
  for (const [field, b64] of Object.entries(forecasts)) {
    const rec = decodeSnapshot(b64);
    if (rec.local_date !== day || rec.field !== field || !Array.isArray(rec.sources)) throw new Error(`forecast ${field} does not belong to ${day}`);
  }
  for (const [station, b64] of Object.entries(slf)) if (!Array.isArray(decodeSnapshot(b64))) throw new Error(`SLF ${station} is not a list of readings`);
  for (const v of Object.values(holfuy)) JSON.parse(v);
  let added = 0, total = 0;
  const put = async (key, fields) => { for (const [f, v] of Object.entries(fields)) { total++; if (await store.hsetnx(key, f, v)) added++; } };
  if (Object.keys(forecasts).length) await store.sadd(CK.fcDays, day); // listed first, as the collection does
  await put(CK.fc(day), forecasts);
  await put(CK.slf(day), slf);
  await put(CK.holfuy(day), holfuy);
  return { added, total };
}
