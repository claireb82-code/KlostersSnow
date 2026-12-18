// Put a back-testing backup (the "backtest-data-<date>" artifact, unpacked) back into the Redis store, without overwriting anything:
//   KV_REST_API_URL=... KV_REST_API_TOKEN=... node scripts/restore-backtest.mjs backtest-data-2026-12-20/
// Takes the folder (one YYYY-MM-DD.json per day, each as /api/backup?data=<day> returns it, plus obs.json and hs_daily.json), or single
// files. Every day is checked in full before any of it is written; fields already in the store are left as they are, and obs.json and
// hs_daily.json are written only when the store has none, so it is safe to run twice. (vercel env pull .env.local gives the two values.)
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { makeRedisStore } from '../lib/store.mjs';
import { isDay } from '../lib/snapshots.mjs';
import { restoreBacktestDay } from '../backtest/lib/backup.mjs';
import { K } from '../backtest/lib/backtest.mjs';

const args = process.argv.slice(2);
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
if (!args.length || !url || !token) { console.error('usage: KV_REST_API_URL=... KV_REST_API_TOKEN=... node scripts/restore-backtest.mjs <folder or files>'); process.exit(2); }

const files = [];
for (const a of args) {
  if ((await fs.stat(a)).isDirectory()) for (const f of (await fs.readdir(a)).sort()) { if (f.endsWith('.json')) files.push(path.join(a, f)); }
  else files.push(a);
}
const store = makeRedisStore({ url, token });
const long = { 'obs.json': K.obs, 'hs_daily.json': K.hs };
let total = 0, added = 0;
for (const f of files) {
  const d = JSON.parse(await fs.readFile(f, 'utf8')), base = path.basename(f);
  if (long[base]) {
    if (await store.readJson(long[base])) console.log(`${base}: the store already has it, left alone`);
    else { await store.writeJson(long[base], d); console.log(`${base}: restored`); }
  } else if (isDay(d.day)) {
    try {
      const r = await restoreBacktestDay(store, d);
      total += r.total; added += r.added;
      console.log(`${d.day}: ${r.added} of ${r.total} fields added`);
    } catch (e) { console.error(`${f}: NOT fully restored (${e.message})`); process.exitCode = 1; } // go on with the other days, but end as failed
  } else console.error(`${f}: not a back-testing file, skipped`);
}
console.log(`done: ${added} added, ${total - added} already there`);
