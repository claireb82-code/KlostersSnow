import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const src = html.slice(html.indexOf('function fetchAccuracy()'), html.indexOf('function renderAccuracy()'));

test('the page does not request the accuracy data at load', () => {
  const load = html.slice(html.indexOf('function load(attempt)'));
  assert.ok(!load.includes('part=accuracy'));
  assert.equal(html.split('part=accuracy').length - 1, 1, 'one place fetches it');
});

// Run the page's own fetchAccuracy with a fake fetch and a recording renderAccuracy.
function setup(replies) {
  const calls = []; const renders = [];
  const ctx = {
    state: { acc: null, accState: 'idle', accStale: true, accBusy: false, accAgain: false },
    $: () => ({ hidden: false }),
    renderAccuracy: () => renders.push(ctx.state.accState),
    fetch: (url) => { calls.push(url); return replies.shift()(); },
    Promise
  };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  return { ctx, calls, renders };
}
const ok = (j) => () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(j) });
const nf = () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({ empty: true }) });
const bad = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.reject(new Error('x')) });
const tick = () => new Promise((r) => setTimeout(r, 0));

test('loading, then ready; a second call while busy makes no second request at once', async () => {
  const { ctx, calls, renders } = setup([ok({ rows: [1] }), ok({ rows: [2] })]);
  ctx.fetchAccuracy(); ctx.fetchAccuracy();
  assert.equal(calls.length, 1); assert.equal(renders[0], 'loading');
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
