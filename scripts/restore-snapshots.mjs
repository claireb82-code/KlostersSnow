// Put forecast snapshots from a backup back into the Redis store, without overwriting anything that is there:
//   KV_REST_API_URL=... KV_REST_API_TOKEN=... node scripts/restore-snapshots.mjs snapshots-2026-12-20/
// Takes the folder unpacked from a "forecast-snapshots-<date>" backup artifact (one YYYY-MM-DD.json per day, each as /api/backup
// returns it), or single day files. Every record is decoded and checked first; records already in the store are left as they are,
// so it is safe to run twice. (vercel env pull .env.local gives the two values.)
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { makeRedisStore } from '../lib/store.mjs';
import { restoreSnapshotDay, isDay } from '../lib/snapshots.mjs';

const args = process.argv.slice(2);
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
if (!args.length || !url || !token) { console.error('usage: KV_REST_API_URL=... KV_REST_API_TOKEN=... node scripts/restore-snapshots.mjs <folder or day files>'); process.exit(2); }

const files = [];
for (const a of args) {
  if ((await fs.stat(a)).isDirectory()) for (const f of (await fs.readdir(a)).sort()) { if (f.endsWith('.json')) files.push(path.join(a, f)); }
  else files.push(a);
}
const store = makeRedisStore({ url, token });
let total = 0, added = 0;
for (const f of files) {
  const d = JSON.parse(await fs.readFile(f, 'utf8'));
  if (!isDay(d.day) || !d.records || typeof d.records !== 'object') { console.error(`${f}: not a snapshot day file, skipped`); continue; }
  const n = await restoreSnapshotDay(store, d.day, d.records);
  total += Object.keys(d.records).length; added += n;
  console.log(`${d.day}: ${n} of ${Object.keys(d.records).length} records added`);
}
console.log(`done: ${added} added, ${total - added} already there`);
