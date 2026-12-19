// Back-fill the past into local files under out/backfill/ (git-ignored). Never touches Redis or anything live; safe to stop and restart.
//   npm run backtest:backfill -- [--only fc|slf|obs|rescued] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--max <requests>] [--parallel 1-8, default 4]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backfillForecasts, summarizeForecasts, backfillSlf, backfillObs, copyRescued, FIRST_DAY } from '../lib/backfill.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = path.join(root, 'out', 'backfill');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const only = opt('only');
const from = opt('from') ?? FIRST_DAY;
const to = opt('to');
const max = opt('max') == null ? Infinity : Number(opt('max'));
for (const [k, v] of [['from', from], ['to', to]]) if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) { console.error(`--${k} must be YYYY-MM-DD`); process.exit(2); }
if (only && !['fc', 'slf', 'obs', 'rescued'].includes(only)) { console.error('--only must be fc, slf, obs or rescued'); process.exit(2); }
if (!(max > 0)) { console.error('--max must be a positive number'); process.exit(2); }
const parallel = Number(opt('parallel') ?? 4);
if (!Number.isInteger(parallel) || parallel < 1 || parallel > 8) { console.error('--parallel must be 1 to 8'); process.exit(2); }
const want = (x) => !only || only === x;
const log = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;

if (want('rescued')) {
  const r = await copyRescued({ dir, file: path.join(root, 'out', 'rescued-meteoswiss.json') });
  console.log(`rescued MeteoSwiss forecasts: ${r.copied} copied, ${r.existing} already there`);
}
if (want('slf')) {
  const r = await backfillSlf({ dir, from, to, log });
  for (const x of r) console.log(x.error ? `SLF ${x.station}: FAILED ${x.error}` : `SLF ${x.station}: ${x.readings} readings, ${x.first} to ${x.last}, ${mb(x.bytes)}`);
}
if (want('obs')) {
  const r = await backfillObs({ dir, from, to, log });
  for (const x of r) console.log(x.error ? `obs ${x.station}: FAILED ${x.error}` : `obs ${x.station}: ${x.hours} hours, ${x.first} to ${x.last}, ${mb(x.bytes)}`);
}
let code = 0;
if (want('fc')) {
  const r = await backfillForecasts({ dir, from, to, max, log, parallel });
  const msg = {
    done: 'finished: every day in the range is saved or marked missing',
    max: `stopped after --max ${max} requests; run again to continue`,
    daycap: 'stopped at the free service\'s daily cap (8500 a UTC day); run again after 00:00 UTC to continue',
    ratelimit: 'stopped: the service kept answering 429; run again later',
  }[r.stopped] ?? `stopped: ${r.stopped}`;
  console.log(`forecasts, ${r.requests} requests this run, ${msg}`);
  if (r.stopped.startsWith('error')) code = 1;
  const s = await summarizeForecasts({ dir, from, to });
  for (const [model, o] of Object.entries(s)) console.log(`  ${model}: ${o.saved} days saved, ${o.missing} missing, ${o.first ?? '-'} to ${o.last ?? '-'}, ${mb(o.bytes)}`);
}
process.exit(code);
