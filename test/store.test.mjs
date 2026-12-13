import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBlobStore } from '../lib/store.mjs';
import { refreshIfDue } from '../lib/ondemand.mjs';

const ORIGIN = 'https://abc123.public.blob.vercel-storage.com';

/** A fake Blob API that counts the paid operations (list, put) and serves files from a map. */
function fake(files = {}) {
  const calls = { list: 0, put: 0, fetch: 0, urls: [] };
  const api = {
    async list() { calls.list++; return { blobs: Object.keys(files).slice(0, 1).map((n) => ({ pathname: n, url: `${ORIGIN}/${n}` })) }; },
    async put(name, body) { calls.put++; files[name] = body; return { url: `${ORIGIN}/${name}` }; },
    async fetch(url) {
      calls.fetch++; calls.urls.push(url);
      const name = new URL(url).pathname.slice(1);
      return name in files ? { ok: true, status: 200, json: async () => JSON.parse(files[name]) } : { ok: false, status: 404 };
    },
  };
  return { api, calls, files };
}

test('reads cost one list for the whole store, not one per file or per read', async () => {
  const { api, calls } = fake({ 'latest.json': '{"a":1}', 'accuracy_log.json': '{"b":2}' });
  const store = makeBlobStore(api);
  assert.deepEqual(await store.readJson('latest.json'), { a: 1 });
  assert.deepEqual(await store.readJson('accuracy_log.json'), { b: 2 });
  assert.deepEqual(await store.readJson('latest.json'), { a: 1 });
  assert.equal(calls.list, 1);
});

test('a file that is not there reads as null, without another list', async () => {
  const { api, calls } = fake({ 'latest.json': '{}' });
  const store = makeBlobStore(api);
  await store.readJson('latest.json');
  assert.equal(await store.readJson('refresh_lock.json'), null);
  assert.equal(calls.list, 1);
});

test('an empty store reads as null, and the first write teaches it the address (no list after that)', async () => {
  const { api, calls } = fake({});
  const store = makeBlobStore(api);
  assert.equal(await store.readJson('latest.json'), null);
  assert.equal(calls.list, 1);
  await store.writeJson('latest.json', { ok: true });
  assert.deepEqual(await store.readJson('latest.json'), { ok: true });
  assert.equal(calls.list, 1);
  assert.equal(calls.put, 1);
});

test('after a write there is no list at all', async () => {
  const { api, calls } = fake({});
  const store = makeBlobStore(api);
  await store.writeJson('refresh_lock.json', { x: 1 });
  assert.deepEqual(await store.readJson('refresh_lock.json'), { x: 1 });
  assert.equal(calls.list, 0);
});

test('refreshIfDue does not read latest.json again when the caller already has it', async () => {
  const reads = [];
  const store = { readJson: async (n) => { reads.push(n); return null; }, writeJson: async () => {} };
  const fresh = { generated_at: new Date().toISOString() };
  assert.equal(await refreshIfDue({ store, run: async () => {}, latest: fresh }), 'fresh');
  assert.deepEqual(reads, []);
  // not passed: it reads it itself, as before
  await refreshIfDue({ store, run: async () => {} });
  assert.equal(reads[0], 'latest.json');
  // passed as null (nothing saved yet): a refresh is due
  const store2 = { readJson: async () => null, writeJson: async () => {} };
  let ran = false;
  assert.equal(await refreshIfDue({ store: store2, run: async () => { ran = true; }, latest: null }), 'started');
  assert.equal(ran, true);
});

test('page reads use the blob cache; the refresh and the lock ask for fresh copies', async () => {
  const { api, calls } = fake({ 'latest.json': '{}' });
  const store = makeBlobStore(api);
  await store.readJson('latest.json');
  await store.readJson('latest.json', { fresh: true });
  assert.ok(!calls.urls[0].includes('?'), 'a page read is a plain URL, so the blob cache can answer it');
  assert.ok(calls.urls[1].includes('?t='), 'a fresh read skips the cache');
});

test('a failed read throws, so a refresh cannot mistake it for an empty log and overwrite the real one', async () => {
  const { api } = fake({ 'latest.json': '{}' });
  const broken = { ...api, fetch: async () => ({ ok: false, status: 403 }) };
  const store = makeBlobStore(broken);
  await assert.rejects(() => store.readJson('latest.json'), /HTTP 403/);
  assert.equal(await makeBlobStore(api).readJson('missing.json'), null); // a genuinely missing file is still null
});

// ---- Redis (Upstash REST) ----
import { makeRedisStore, withMigration, chooseStore } from '../lib/store.mjs';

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

test('migration: a missing data file is copied from the old store once, then the old store is not read again', async () => {
  const f = fakeRedis();
  const primary = makeRedisStore({ url: 'https://r.example', token: 't', fetchFn: f.fetchFn });
  let legacyReads = 0;
  const legacy = { readJson: async (n) => { legacyReads++; return n === 'accuracy_log.json' ? { rows: [1, 2, 3] } : null; } };
  const store = withMigration(primary, legacy);
  assert.deepEqual(await store.readJson('accuracy_log.json'), { rows: [1, 2, 3] });
  assert.deepEqual(await primary.readJson('accuracy_log.json'), { rows: [1, 2, 3] }); // it was saved
  assert.deepEqual(await store.readJson('accuracy_log.json'), { rows: [1, 2, 3] });
  assert.equal(legacyReads, 1);
  assert.equal(await store.readJson('refresh_lock.json'), null); // other files never come from the old store
  assert.equal(legacyReads, 1);
});

test('migration: if the old store cannot be read, the read fails (no empty log is created)', async () => {
  const primary = makeRedisStore({ url: 'https://r.example', token: 't', fetchFn: fakeRedis().fetchFn });
  const legacy = { readJson: async () => { throw new Error('suspended'); } };
  await assert.rejects(() => withMigration(primary, legacy).readJson('accuracy_log.json'), /suspended/);
});

test('which store: Redis only when both variables are set; STORAGE=blob rolls back; Blob read-through only with a Blob token', () => {
  const kind = (env) => { const s = chooseStore(env); return s.tryLock ? (s.readJson.toString().includes('legacy') ? 'redis+migration' : 'redis') : 'blob'; };
  assert.equal(kind({}), 'blob');
  assert.equal(kind({ KV_REST_API_URL: 'https://r' }), 'blob');
  assert.equal(kind({ KV_REST_API_URL: 'https://r', KV_REST_API_TOKEN: 't' }), 'redis');
  assert.equal(kind({ UPSTASH_REDIS_REST_URL: 'https://r', UPSTASH_REDIS_REST_TOKEN: 't' }), 'redis');
  assert.equal(kind({ KV_REST_API_URL: 'https://r', KV_REST_API_TOKEN: 't', BLOB_READ_WRITE_TOKEN: 'b' }), 'redis+migration');
  assert.equal(kind({ KV_REST_API_URL: 'https://r', KV_REST_API_TOKEN: 't', STORAGE: 'blob' }), 'blob');
});
