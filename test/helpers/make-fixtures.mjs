// Regenerates test/fixtures/latest.json and accuracy.json for the page tests from a local out/ folder (npm run refresh:local, or a
// copy of the live data): node test/helpers/make-fixtures.mjs write <out-folder>. Does nothing without "write" (node --test also loads
// every file under test/). The accuracy file is what /api/data?part=accuracy sends: the log passed through publicView().
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { publicView } from '../../lib/accuracy.mjs';

const FIXTURES = new URL('../fixtures/', import.meta.url);
const MAX_ROWS = 60;

if (process.argv[2] === 'write') {
  const out = process.argv[3];
  if (!out) throw new Error('usage: node test/helpers/make-fixtures.mjs write <out-folder>');
  const latest = JSON.parse(readFileSync(join(out, 'latest.json'), 'utf8'));
  const view = publicView(JSON.parse(readFileSync(join(out, 'accuracy_log.json'), 'utf8')));
  view.rows = view.rows.slice(0, MAX_ROWS);
  writeFileSync(new URL('latest.json', FIXTURES), JSON.stringify(latest));
  writeFileSync(new URL('accuracy.json', FIXTURES), JSON.stringify(view));
  console.log(`latest.json: ${latest.sources.length} sources, ${latest.local_date}; accuracy.json: ${view.rows.length} rows`);
}
