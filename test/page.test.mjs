// Page tests: the real public/index.html rendered in jsdom with fixed data (test/fixtures/latest.json, accuracy.json), a frozen clock and
// fixed layout, one child process per scenario (test/helpers/page-child.mjs, scenarios in test/helpers/page-scenarios.mjs). Scenarios
// with snapshots compare the page's DOM with the readable text under test/fixtures/page/; the others assert directly. A snapshot is
// rewritten only with UPDATE_SNAPSHOTS=1 (npm run test:update-page); a missing one fails otherwise.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { scenarios } from './helpers/page-scenarios.mjs';

const CHILD = fileURLToPath(new URL('./helpers/page-child.mjs', import.meta.url));
const DIR = new URL('./fixtures/page/', import.meta.url);
const UPDATE = process.env.UPDATE_SNAPSHOTS === '1';
const MARK = '@@PAGE-RESULT@@';

function runChild(name) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [CHILD, name], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`scenario ${name} failed:\n${err || out}`));
      const i = out.lastIndexOf(MARK);
      if (i < 0) return reject(new Error(`scenario ${name} printed no result:\n${out}\n${err}`));
      resolve(JSON.parse(out.slice(i + MARK.length)).snapshots);
    });
  });
}

const text = (snaps) => Object.entries(snaps).map(([label, t]) => `===== ${label} =====\n${t}`).join('\n');

describe('page', { concurrency: 4 }, () => {
  for (const name of Object.keys(scenarios)) {
    test(name, async () => {
      const snaps = await runChild(name);
      if (!Object.keys(snaps).length) return; // direct assertions only: the child threw if one failed
      const file = new URL(`${name}.txt`, DIR), got = text(snaps);
      if (UPDATE) { mkdirSync(DIR, { recursive: true }); writeFileSync(file, got); return; }
      assert.ok(existsSync(file), `no snapshot for ${name}: review the page, then run UPDATE_SNAPSHOTS=1 npm test to write it`);
      const want = readFileSync(file, 'utf8');
      if (want !== got) {
        const a = want.split('\n'), b = got.split('\n'); let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        assert.fail(`snapshot ${name}.txt differs from line ${i + 1}:\n  expected: ${a[i]}\n  actual:   ${b[i]}\n(UPDATE_SNAPSHOTS=1 npm test rewrites it, if the change is meant)`);
      }
    });
  }
});
