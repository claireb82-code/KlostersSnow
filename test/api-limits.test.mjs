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
const refresh = await import('../api/refresh.js');
const get = (q = '') => data.GET(new Request(`https://site.test/api/data${q}`));

test('the accuracy log is cached for an hour, the main data for 5 minutes', async () => {
  const main = await get(); const acc = await get('?part=accuracy');
  assert.equal(main.status, 200); assert.equal(acc.status, 200);
  assert.match(main.headers.get('Cache-Control'), /s-maxage=300,/);
  assert.match(acc.headers.get('Cache-Control'), /s-maxage=3600,/);
  assert.ok(calls.every((c) => c === 'GET'), 'fresh data starts no refresh');
});

test('a failed read or missing data is never cached, for either part', async () => {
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
