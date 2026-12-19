import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const APP = new URL('../public/app/', import.meta.url);
const files = readdirSync(APP).filter((f) => f.endsWith('.mjs'));
const sources = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(f, APP), 'utf8')]));

test('the page does not request the accuracy data at load', () => {
  const main = sources['main.mjs'];
  const load = main.slice(main.indexOf('function load(attempt)'));
  assert.ok(!load.includes('part=accuracy'));
  const where = files.filter((f) => sources[f].includes('part=accuracy'));
  assert.deepEqual(where, ['accuracy.mjs'], 'one file, and only that one, fetches it');
  assert.equal(sources['accuracy.mjs'].split('part=accuracy').length - 1, 1, 'one place fetches it');
});

// Run the page's own fetchAccuracy (public/app/accuracy.mjs) on the real markup with a fake fetch.
const dom = new JSDOM(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'));
globalThis.document = dom.window.document;
const { ax, fetchAccuracy } = await import('../public/app/accuracy.mjs');
function setup(replies) {
  const calls = [];
  Object.assign(ax, { acc: null, accState: 'idle', accStale: true, accBusy: false, accAgain: false });
  document.getElementById('accuracybody').hidden = false; // the section is open
  globalThis.fetch = (url) => { calls.push(url); return replies.shift()(); };
  return { ctx: { fetchAccuracy, state: ax }, calls };
}
const ok = (j) => () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(j) });
const nf = () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({ empty: true }) });
const bad = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.reject(new Error('x')) });
const tick = () => new Promise((r) => setTimeout(r, 0));

test('loading, then ready; a second call while busy makes no second request at once', async () => {
  const { ctx, calls } = setup([ok({ rows: [1] }), ok({ rows: [2] })]);
  ctx.fetchAccuracy(); ctx.fetchAccuracy();
  assert.equal(calls.length, 1); assert.equal(ctx.state.accState, 'loading'); assert.match(document.getElementById('verdict').textContent, /^Loading the accuracy/);
  await tick(); await tick();
  assert.equal(calls.length, 2, 'the repeat ran after the first finished, as the section is open');
  assert.equal(ctx.state.accState, 'ready'); assert.deepEqual(ctx.state.acc, { rows: [2] });
});

test('404 with empty is an empty log, a failure is a failure and retries', async () => {
  const a = setup([nf]); a.ctx.fetchAccuracy(); await tick(); await tick();
  assert.equal(a.ctx.state.accState, 'empty'); assert.equal(a.ctx.state.acc, null);
  const b = setup([bad, ok({ rows: [] })]); b.ctx.fetchAccuracy(); await tick(); await tick();
  assert.equal(b.ctx.state.accState, 'failed'); assert.equal(b.ctx.state.accStale, true);
  b.ctx.fetchAccuracy(); await tick(); await tick();
  assert.equal(b.ctx.state.accState, 'ready');
});

test('a failed re-fetch keeps the old data', async () => {
  const { ctx } = setup([ok({ rows: [1] }), bad]);
  ctx.fetchAccuracy(); await tick(); await tick();
  ctx.fetchAccuracy(); await tick(); await tick();
  assert.equal(ctx.state.accState, 'ready'); assert.deepEqual(ctx.state.acc, { rows: [1] }); assert.equal(ctx.state.accStale, true);
});
