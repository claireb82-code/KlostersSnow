// Put a backup of the accuracy log (accuracy_log.json, or the .gz the daily backup keeps) into the Redis store:
//   KV_REST_API_URL=... KV_REST_API_TOKEN=... node scripts/restore-backup.mjs accuracy_log-2026-12-13.json.gz
// (vercel env pull .env.local gives the two values). Refuses to overwrite an existing log unless you pass --force.
import { promises as fs } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { makeRedisStore } from '../lib/store.mjs';

const [file, flag] = process.argv.slice(2);
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
if (!file || !url || !token) { console.error('usage: KV_REST_API_URL=... KV_REST_API_TOKEN=... node scripts/restore-backup.mjs <file[.gz]> [--force]'); process.exit(2); }
let raw = await fs.readFile(file);
if (file.endsWith('.gz')) raw = gunzipSync(raw);
const log = JSON.parse(raw.toString('utf8'));
if (!Array.isArray(log.rows) || !log.rows.length) { console.error('not an accuracy log (no rows)'); process.exit(1); }
const store = makeRedisStore({ url, token });
const existing = await store.readJson('accuracy_log.json');
if (existing && flag !== '--force') { console.error(`the store already has an accuracy log (${existing.rows.length} rows, updated ${existing.updated_at}); pass --force to replace it`); process.exit(1); }
await store.writeJson('accuracy_log.json', log);
console.log(`restored ${log.rows.length} rows (updated ${log.updated_at})`);
