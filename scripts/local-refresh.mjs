// Run the whole refresh locally into ./out (no Redis needed): node scripts/local-refresh.mjs
import { refresh } from '../lib/refresh.mjs';
import { fsStore } from '../lib/store.mjs';
const t0 = Date.now();
const { latest, accuracy } = await refresh({ store: fsStore('out'), log: (l) => console.log(l) });
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s; sources ${latest.sources.length}; errors ${JSON.stringify(latest.errors)}; log rows ${accuracy.rows.length}`);
