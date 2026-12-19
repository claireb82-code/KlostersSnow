import test from 'node:test';
import assert from 'node:assert/strict';
import { createCache } from '../lib/cached.mjs';

const clock = () => { let t = 0; return { now: () => t, tick: (ms) => { t += ms; } }; };

test('cached: keeps a value while young, loads again when old', async () => {
  const c = clock(), cache = createCache({ now: c.now }); let n = 0;
  const load = async () => ++n;
  assert.equal(await cache.get('k', 1000, load), 1);
  c.tick(999); assert.equal(await cache.get('k', 1000, load), 1);
  c.tick(1); assert.equal(await cache.get('k', 1000, load), 2);
});

test('cached: concurrent callers share one load', async () => {
  const cache = createCache(); let n = 0;
  const load = async () => { n++; await new Promise((r) => setTimeout(r, 10)); return 'v'; };
  const all = await Promise.all([1, 2, 3, 4].map(() => cache.get('k', 1000, load)));
  assert.deepEqual(all, ['v', 'v', 'v', 'v']); assert.equal(n, 1);
});

test('cached: a failed load is not kept and throws; the next call tries again', async () => {
  const cache = createCache(); let n = 0;
  await assert.rejects(cache.get('k', 1000, async () => { n++; throw new Error('down'); }), /down/);
  assert.equal(await cache.get('k', 1000, async () => { n++; return 'ok'; }), 'ok');
  assert.equal(n, 2);
});

test('cached: null and undefined (missing) are never kept', async () => {
  const cache = createCache(); let n = 0;
  assert.equal(await cache.get('k', 1000, async () => { n++; return null; }), null);
  assert.equal(await cache.get('k', 1000, async () => { n++; return undefined; }), undefined);
  assert.equal(n, 2); assert.equal(cache.peek('k', 1000), undefined);
});

test('cached: accept can refuse a young copy, and reset clears everything', async () => {
  const cache = createCache(); let n = 0;
  await cache.get('k', 1000, async () => ++n);
  assert.equal(await cache.get('k', 1000, async () => ++n, { accept: () => false }), 2);
  assert.equal(await cache.get('k', 1000, async () => ++n, { accept: () => true }), 2);
  cache.reset(); assert.equal(cache.peek('k', 1000), undefined);
});
