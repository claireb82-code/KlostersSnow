// Run by test/page-harness.test.mjs in its own process: renders a tiny module page (<script type="module" src>) through the page harness.
// Does nothing without a folder argument (node --test also loads every file under test/).
import { openPage } from './page-harness.mjs';

const dir = process.argv[2];
if (dir) {
  const page = await openPage({ publicDir: dir, now: '2026-12-18T08:00:00Z', blocked: ['gone.mjs'], latest: {}, accuracy: {} });
  await page.waitFor(() => page.text('#out') !== 'loading', 'the module page');
  const out = { out: page.text('#out'), day: page.text('#day') };
  process.stdout.write(JSON.stringify(out), () => process.exit(0));
}
