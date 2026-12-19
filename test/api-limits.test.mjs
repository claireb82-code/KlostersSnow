import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// the endpoints pick their store when they load, so the fake database must be in place before the import
process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'tok';
const files = { 'klosters:latest.json': { generated_at: new Date().toISOString() }, 'klosters:accuracy_log.json': { rows: [] } };
let broken = false;
const calls = [];
globalThis.fetch = async (url, init) => {
  assert.ok(String(url).startsWith('https://redis.test'), `no real network: ${url}`);
  const [cmd, key] = JSON.parse(init.body); calls.push(cmd);
  if (broken) return { ok: false, status: 500, json: async () => ({ error: 'down' }) };
  return { ok: true, status: 200, json: async () => ({ result: files[key] ? JSON.stringify(files[key]) : null }) };
};
const data = await import('../api/data.js');
const { resetCache } = await import('../lib/cached.mjs');
const refresh = await import('../api/refresh.js');
const get = (q = '') => data.GET(new Request(`https://site.test/api/data${q}`));

test('the accuracy log is cached for an hour, the main data for 5 minutes', async () => {
  resetCache();
  const main = await get(); const acc = await get('?part=accuracy');
  assert.equal(main.status, 200); assert.equal(acc.status, 200);
  assert.match(main.headers.get('Cache-Control'), /s-maxage=300,/);
  assert.match(acc.headers.get('Cache-Control'), /s-maxage=3600,/);
  assert.ok(calls.every((c) => c === 'GET'), 'fresh data starts no refresh');
});

test('a failed read or missing data is never cached, for either part', async () => {
  resetCache(); // the instance cache would otherwise answer from the first test
  broken = true;
  for (const q of ['', '?part=accuracy']) { const r = await get(q); assert.equal(r.status, 503); assert.equal(r.headers.get('Cache-Control'), 'no-store'); }
  broken = false;
  const saved = files['klosters:accuracy_log.json']; delete files['klosters:accuracy_log.json'];
  const r = await get('?part=accuracy'); assert.equal(r.status, 404); assert.equal(r.headers.get('Cache-Control'), 'no-store');
  files['klosters:accuracy_log.json'] = saved;
});

test('both endpoints that can refresh have 300 seconds, in the file and in vercel.json', () => {
  const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(refresh.config.maxDuration, 300); assert.equal(data.config.maxDuration, 300);
  for (const f of ['refresh', 'data']) assert.equal(cfg.functions[`api/${f}.js`].maxDuration, 300, f);
});

test('many requests with different queries read each file once; failures and missing data are not kept', async () => {
  resetCache(); calls.length = 0;
  for (let i = 0; i < 20; i++) { assert.equal((await get(`?x=${i}`)).status, 200); assert.equal((await get(`?part=accuracy&x=${i}`)).status, 200); }
  assert.equal(calls.length, 2, 'one read of latest.json, one of the accuracy log');
  resetCache(); calls.length = 0; broken = true;
  assert.equal((await get('?a=1')).status, 503); assert.equal((await get('?a=2')).status, 503);
  assert.equal(calls.length, 2, 'a failed read is tried again, not kept');
  broken = false;
  assert.equal((await get('?a=3')).status, 200);
});

test('an old kept copy is read again from the store before a refresh is decided', async () => {
  resetCache(); calls.length = 0;
  const old = { generated_at: '2020-01-01T00:00:00.000Z' };
  const saved = files['klosters:latest.json'];
  files['klosters:latest.json'] = old; // the first request on this instance sees old data and starts a refresh (which fails here: no network)
  await get('?q=1');
  files['klosters:latest.json'] = saved; // another instance finished the refresh
  calls.length = 0;
  const r = await get('?q=2');
  assert.equal(r.headers.get('X-Refresh'), 'fresh');
  assert.equal(calls.filter((c) => c === 'SET').length, 0, 'no lock, so no second refresh');
  assert.equal((await r.json()).generated_at, saved.generated_at, 'answers with the newer copy');
  // a due kept copy and a failing store: 503 as before
  resetCache(); files['klosters:latest.json'] = old; await get('?q=3'); broken = true;
  assert.equal((await get('?q=4')).status, 503); broken = false;
  files['klosters:latest.json'] = saved; resetCache();
});
