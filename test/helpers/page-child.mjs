// Runs ONE page scenario (page-scenarios.mjs) in this process and prints its snapshots as JSON after a marker line.
// Started by test/page.test.mjs, once per scenario, so the page and its globals are fresh every time. Does nothing without a name
// (node --test also loads every file under test/).
import assert from 'node:assert/strict';
import { openPage } from './page-harness.mjs';
import { scenarios } from './page-scenarios.mjs';

export const MARK = '@@PAGE-RESULT@@';
const name = process.argv[2];
if (name) {
  try {
    const sc = scenarios[name];
    if (!sc) throw new Error('no scenario ' + name);
    const page = await openPage(sc.open());
    const snapshots = (await sc.run(page, assert)) || {};
    await page.finish();
    // exit only once the (pipe) output has been written out: process.exit would cut it at 64 KB
    process.stdout.write('\n' + MARK + JSON.stringify({ snapshots }) + '\n', () => process.exit(0));
  } catch (e) {
    process.stderr.write(String(e && e.stack || e) + '\n');
    process.exit(1);
  }
}
