import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { getJson, getText, within } from '../lib/http.mjs';
import { makeRedisStore } from '../lib/store.mjs';
import { refreshIfDue } from '../lib/ondemand.mjs';
import { refresh } from '../lib/refresh.mjs';

/** A real local server; `handler(req, res, n)` gets the number of the request. */
async function serve(handler, fn) {
  let n = 0;
  const srv = http.createServer((req, res) => handler(req, res, ++n));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try { await fn(`http://127.0.0.1:${srv.address().port}/x`, () => n); } finally { srv.closeAllConnections(); srv.close(); }
}
const silent = () => {};
const halfAnswer = (req, res) => { res.writeHead(200); res.write('{"a":'); };

test('a server that never answers, or stops halfway, is given up on', async () => {
  for (const handler of [silent, halfAnswer]) {
    await serve(handler, async (url, n) => {
      await assert.rejects(getJson(url, { retries: 1, retryMs: 1, timeoutMs: 100 }), /no full answer within 0.1 s from 127\.0\.0\.1/);
      assert.equal(n(), 2);
      await assert.rejects(getText(url, { retries: 0, timeoutMs: 100 }), /no full answer/);
    });
  }
});

test('getJson tries again after a dropped connection or a 5xx, not after a 404, and never with retries: 0', async () => {
  const good = (res) => res.end('{"ok":1}');
  await serve((req, res, n) => (n === 1 ? req.socket.destroy() : good(res)), async (url) => assert.deepEqual(await getJson(url, { retryMs: 1 }), { ok: 1 }));
  await serve((req, res, n) => { if (n === 1) { res.writeHead(503); res.end(); } else good(res); }, async (url) => assert.deepEqual(await getJson(url, { retryMs: 1 }), { ok: 1 }));
  await serve((req, res) => { res.writeHead(404); res.end(); }, async (url, n) => { await assert.rejects(getJson(url, { retries: 3, retryMs: 1 }), /^Error: 404/); assert.equal(n(), 1); });
  await serve((req) => req.socket.destroy(), async (url, n) => { await assert.rejects(getJson(url, { retries: 0 })); assert.equal(n(), 1); });
});

test('within: the result, the error, or a timeout', async () => {
  assert.equal(await within(Promise.resolve(5), 1000, 'x'), 5);
  await assert.rejects(within(Promise.reject(new Error('own')), 1000, 'x'), /own/);
  await assert.rejects(within(new Promise(silent), 10, 'slow'), /slow timed out after 0.01 s/);
});

test('redis store: a stalled database fails instead of hanging', async () => {
  await serve(silent, async (url) => { await assert.rejects(makeRedisStore({ url, token: 't', timeoutMs: 100 }).readJson('latest.json')); });
});

test('refreshIfDue: a refresh that throws is "failed" when waited for; in the background the visitor still gets "started"', async (t) => {
  t.mock.method(console, 'error', silent);
  const args = { store: { tryLock: async () => true }, latest: null, run: async () => { throw new Error('boom'); } };
  assert.equal(await refreshIfDue(args), 'failed');
  let job;
  assert.equal(await refreshIfDue({ ...args, waitUntil: (p) => { job = p; } }), 'started');
  await job; // never an unhandled rejection
});

test('refresh: sources that hang count as failed, keep their old data and do not stop the run', async (t) => {
  t.mock.method(globalThis, 'fetch', () => new Promise(silent));
  const files = { 'latest.json': { sources: [{ id: 'mn_2286', group: 'metno', label: 'Met.no', elevation_m: 2286, days: [] }] } };
  const store = { readJson: async (n) => files[n] ?? null, writeJson: async (n, v) => { files[n] = v; }, hset: async () => {}, sadd: async () => {} };
  await refresh({ store, sourceTimeoutMs: 20 });
  const { errors, sources } = files['latest.json'];
  assert.deepEqual(errors.map((e) => e.group).sort(), ['bulletin', 'meteoswiss', 'metno', 'observations', 'openmeteo', 'stations']);
  assert.match(errors[0].error, /timed out/);
  assert.equal(sources[0].stale, true);
});
