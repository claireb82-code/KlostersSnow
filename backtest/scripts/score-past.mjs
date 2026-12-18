// Score the rebuilt past (out/backfill/, read only) and write the file the page reads. Never touches Redis.
//   npm run backtest:score-past -- [--dir out/backfill] [--out backtest/public/rebuilt.json]
import { mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scorePast, tableOf } from '../lib/score-past.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? path.resolve(args[i + 1]) : fallback; };
const dir = opt('dir', path.join(root, 'out', 'backfill'));
const out = opt('out', path.join(root, 'backtest', 'public', 'rebuilt.json'));
const log = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);

const result = await scorePast({ dir, nowIso: new Date().toISOString(), log });
await mkdir(path.dirname(out), { recursive: true });
const tmp = `${out}.tmp-${process.pid}`;
await writeFile(tmp, JSON.stringify(result));
await rename(tmp, out);
console.log(`written ${out}`);
for (const [fid, f] of Object.entries(result.forecasts)) console.log(`  ${fid}: ${f.days} days, ${f.first} to ${f.last}`);
console.log(`readings to: SLF ${result.readings_to.slf}, MeteoSwiss ${result.readings_to.meteoswiss}`);
console.log(tableOf(result).join('\n'));
