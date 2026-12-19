import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as core from '../public/ride-core.mjs';
import * as lib from '../lib/ride.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('the server and the page score with the same code', () => {
  assert.equal(lib.rate, core.rate);
  assert.equal(lib.lerp, core.lerp);
  assert.equal(lib.RIDE_VERSION, core.RIDE_VERSION);
  const main = read('../public/app/main.mjs');
  assert.ok(main.includes("import('../ride-core.mjs')"), 'the page loads the shared module');
  for (const f of readdirSync(new URL('../public/app/', import.meta.url))) assert.ok(!read('../public/app/' + f).includes("return 'Windy day'"), f + ' has no copy of the type rules of its own');
  assert.ok(!read('../public/index.html').includes("return 'Windy day'"));
});

test('the shared file is pure: no imports and nothing that needs Node or the page', () => {
  const src = read('../public/ride-core.mjs');
  assert.ok(!/^\s*import\s/m.test(src), 'no import lines');
  for (const bad of ['require(', 'process.', 'document.', 'window.', 'node:']) assert.ok(!src.includes(bad), bad);
});

test('Thursday-like day: no snow, half sun, light wind is Mixed light, not Bluebird', () => {
  const r = core.rate({ fresh: 0, older: 0, during: 0, sun: 0.53, hi: -1.1, wind: 11, gust: 37 });
  assert.equal(r.type, 'Mixed light');
});
