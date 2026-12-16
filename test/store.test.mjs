import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRedisStore, chooseStore } from '../lib/store.mjs';
import { refreshIfDue } from '../lib/ondemand.mjs';

/** A fake Upstash REST endpoint: the body is a JSON array [COMMAND, ...args]; GET, SET (with NX/EX) are enough. */
function fakeRedis({ failWith } = {}) {
  const data = new Map(); const calls = [];
  const fetchFn = async (url, init) => {
    const [cmd, key, val, ...opts] = JSON.parse(init.body);
    calls.push({ url, auth: init.headers.Authorization, cmd, key, opts });
    if (failWith) return { ok: false, status: failWith, json: async () => ({ error: 'nope' }) };
    if (cmd === 'GET') return { ok: true, status: 200, json: async () => ({ result: data.has(key) ? data.get(key) : null }) };
    if (cmd === 'SET') {
      if (opts.includes('NX') && data.has(key)) return { ok: true, status: 200, json: async () => ({ result: null }) };
      data.set(key, val); return { ok: true, status: 200, json: async () => ({ result: 'OK' }) };
    }
    return { ok: false, status: 400, json: async () => ({ error: 'unsupported' }) };
  };
  return { fetchFn, data, calls };
}

test('redis store: writes and reads a JSON file as one string key, missing is null', async () => {
  const f = fakeRedis();
  const store = makeRedisStore({ url: 'https://r.example', token: 'tok', fetchFn: f.fetchFn });
  assert.equal(await store.readJson('latest.json'), null);
  await store.writeJson('latest.json', { a: [1, 2], b: 'x' });
  assert.deepEqual(await store.readJson('latest.json'), { a: [1, 2], b: 'x' });
  assert.equal(f.calls[0].auth, 'Bearer tok');
  assert.equal(f.calls[0].key, 'klosters:latest.json');
});

test('redis store: a failed command throws (it is never read as "empty")', async () => {
  const store = makeRedisStore({ url: 'https://r.example', token: 't', fetchFn: fakeRedis({ failWith: 503 }).fetchFn });
  await assert.rejects(() => store.readJson('accuracy_log.json'), /HTTP 503/);
  await assert.rejects(() => store.writeJson('accuracy_log.json', {}), /HTTP 503/);
});

test('redis store: the lock is atomic and expires by itself', async () => {
  const f = fakeRedis();
  const store = makeRedisStore({ url: 'https://r.example', token: 't', fetchFn: f.fetchFn });
  assert.equal(await store.tryLock('refresh_lock.json', 600), true);
  assert.equal(await store.tryLock('refresh_lock.json', 600), false);
  assert.deepEqual(f.calls[0].opts.slice(-3), ['NX', 'EX', 600]);
});

test('refreshIfDue uses the atomic lock when the store has one, and says busy when someone holds it', async () => {
  const f = fakeRedis();
  const store = makeRedisStore({ url: 'https://r.example', token: 't', fetchFn: f.fetchFn });
  let runs = 0;
  const go = () => refreshIfDue({ store, latest: null, run: async () => { runs++; } });
  assert.equal(await go(), 'started');
  assert.equal(await go(), 'busy');
  assert.equal(runs, 1);
});

test('which store: Redis when both variables are set, otherwise one that fails loudly (never an empty one)', async () => {
  assert.ok(chooseStore({ KV_REST_API_URL: 'https://r', KV_REST_API_TOKEN: 't' }).tryLock);
  assert.ok(chooseStore({ UPSTASH_REDIS_REST_URL: 'https://r', UPSTASH_REDIS_REST_TOKEN: 't' }).tryLock);
  for (const env of [{}, { KV_REST_API_URL: 'https://r' }, { KV_REST_API_TOKEN: 't' }]) {
    const s = chooseStore(env);
    await assert.rejects(() => s.readJson('latest.json'), /KV_REST_API_URL/);
    await assert.rejects(() => s.writeJson('latest.json', {}), /not configured/);
  }
});
