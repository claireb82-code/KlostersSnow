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
