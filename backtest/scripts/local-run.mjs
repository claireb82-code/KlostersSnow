// Run the back-testing locally on ./out (the folder the dashboard's npm run refresh:local fills): npm run backtest:local
// Pass --force to run even within an hour of the last run.
import { fsStore } from '../../lib/store.mjs';
import { runIfDue } from '../lib/backtest.mjs';
const t0 = Date.now();
const out = await runIfDue({ store: fsStore('out'), force: process.argv.includes('--force'), log: (l) => console.log(l) });
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${JSON.stringify(out)}`);
