// The page is plain browser modules (public/app/*.mjs, no build step): the files named in index.html match the files that exist,
// the modules have no import cycles, the accuracy code is used only by main.mjs, and the local server gives them the right type.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const files = readdirSync(new URL('../public/app/', import.meta.url)).filter((f) => f.endsWith('.mjs')).sort();
const html = read('../public/index.html');

test('index.html preloads every module the page always loads, and only those', () => {
  const links = [...html.matchAll(/<link rel="modulepreload" href="\.\/([^"]+)">/g)].map((m) => m[1]).sort();
  assert.deepEqual(links, [...files.map((f) => 'app/' + f), 'combine-core.mjs', 'ride-core.mjs'].sort());
  assert.ok(html.includes('<script type="module" src="./app/main.mjs"></script>'));
  assert.ok(!/<script>\s*\(function/.test(html), 'no page script inline');
});

test('the modules import each other without a cycle, and only main.mjs imports accuracy.mjs', () => {
  const deps = Object.fromEntries(files.map((f) => [f, [...read('../public/app/' + f).matchAll(/^import .* from '\.\/([\w.]+)';/gm)].map((m) => m[1])]));
  for (const [f, list] of Object.entries(deps)) for (const d of list) assert.ok(files.includes(d), f + ' imports ' + d + ', which does not exist');
  const state = {};
  const visit = (f, path) => {
    if (state[f] === 2) return;
    assert.notEqual(state[f], 1, 'import cycle: ' + [...path, f].join(' -> '));
    state[f] = 1; for (const d of deps[f]) visit(d, [...path, f]); state[f] = 2;
  };
  files.forEach((f) => visit(f, []));
  assert.deepEqual(files.filter((f) => deps[f].includes('accuracy.mjs')), ['main.mjs']);
});

test('the shared scoring files are loaded with import(), not imported statically', () => {
  for (const f of files) assert.ok(!/^import .*(ride-core|combine-core)/m.test(read('../public/app/' + f)), f);
});

test('the local server serves the page files with the right types', () => {
  const src = read('../scripts/serve-local.mjs');
  assert.match(src, /'\.mjs': 'text\/javascript'/);
  assert.match(src, /'\.css': 'text\/css'/);
});
