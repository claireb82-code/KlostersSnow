// Collect forecasts, SLF readings and one Holfuy reading locally into ./out: npm run backtest:collect
// Prints the result and what each field takes up, so the monthly Redis size can be worked out.
import { fsStore } from '../../lib/store.mjs';
import { CK, FC_FIELDS, collect, saveHolfuy } from '../lib/collect.mjs';
import { HOLFUY_ON } from '../lib/sites.mjs';
const store = fsStore('out');
const t0 = Date.now();
const result = await collect({ store, log: (l) => console.log(l) });
let holfuy = 'off';
if (HOLFUY_ON) try { holfuy = await saveHolfuy({ store }); } catch (e) { holfuy = { error: String(e?.message || e) }; }
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(JSON.stringify({ ...result, holfuy }, null, 1));
const size = (h) => Object.values(h).reduce((n, v) => n + String(v).length, 0);
const fc = await store.hgetall(CK.fc(result.day));
let total = 0;
for (const f of FC_FIELDS) if (fc[f]) { total += fc[f].length; console.log(`${f.padEnd(34)} ${(fc[f].length / 1024).toFixed(1)} KB`); }
const slf = size(await store.hgetall(CK.slf(result.day))), hol = size(await store.hgetall(CK.holfuy(result.day)));
console.log(`forecasts ${(total / 1024).toFixed(1)} KB, SLF ${(slf / 1024).toFixed(1)} KB, Holfuy ${(hol / 1024).toFixed(1)} KB; the day in all ${((total + slf + hol) / 1024).toFixed(1)} KB`);
