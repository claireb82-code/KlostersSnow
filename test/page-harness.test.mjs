// The page harness also renders a page whose script is <script type="module" src>: the shape the page will have once it is split into
// modules. A tiny page stands in; one module's import is blocked to prove a failing module import can be simulated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('a module page renders with the frozen clock, and a blocked module import fails', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'page-harness-'));
  try {
    mkdirSync(path.join(dir, 'app'));
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body><p id="out">loading</p><p id="day"></p><script type="module" src="./app/main.mjs"></script></body></html>');
    writeFileSync(path.join(dir, 'gone.mjs'), 'export const x = 1;');
    writeFileSync(path.join(dir, 'app', 'main.mjs'), [
      "import { greet } from './greet.mjs';",
      "const gone = await import('../gone.mjs').then(() => 'loaded', () => 'blocked');",
      "document.getElementById('out').textContent = greet() + ', gone: ' + gone;",
      "document.getElementById('day').textContent = new Date().toISOString();",
    ].join('\n'));
    writeFileSync(path.join(dir, 'app', 'greet.mjs'), "export const greet = () => 'hello';");
    const child = fileURLToPath(new URL('./helpers/module-page-check.mjs', import.meta.url));
    const res = JSON.parse(execFileSync(process.execPath, [child, dir], { encoding: 'utf8' }));
    assert.deepEqual(res, { out: 'hello, gone: blocked', day: '2026-12-18T08:00:00.000Z' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
