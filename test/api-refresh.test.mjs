import test from 'node:test';
import assert from 'node:assert/strict';

// the endpoint picks its store when it loads, so the fake database must be in place before the import
process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'tok';
let broken = []; // commands that fail
let latest = null;
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://redis.test')) return new Response('', { status: 404 }); // every source is down, without retries
  const [cmd, key] = JSON.parse(init.body);
  if (broken.includes(cmd)) return new Response('{}', { status: 500 });
  if (cmd === 'GET') return Response.json({ result: key === 'klosters:latest.json' && latest ? JSON.stringify(latest) : null });
  return Response.json({ result: cmd === 'SET' ? 'OK' : 1 });
};
const { GET } = await import('../api/refresh.js');
const { resetCache, cache } = await import('../lib/cached.mjs');
const call = async (fail, saved = null) => { resetCache(); broken = fail; latest = saved; const r = await GET(); assert.equal(r.headers.get('Cache-Control'), 'no-store'); return { status: r.status, body: await r.json() }; };

test('/api/refresh: a refresh that failed, or could not start, is a 500 with the reason', async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const cmd of ['GET', 'SET']) { // GET: the refresh throws; SET: the lock cannot be taken
    const { status, body } = await call([cmd]);
    assert.equal(status, 500, cmd); assert.equal(body.ok, false); assert.equal(body.state, 'failed');
    assert.match(body.error, new RegExp(`Redis ${cmd} failed: HTTP 500`));
  }
});

test('/api/refresh: a snapshot that was not saved is not ok, a finished refresh and fresh data are', async (t) => {
  t.mock.method(console, 'error', () => {});
  const lost = await call(['HSET']);
  assert.equal(lost.status, 200); assert.equal(lost.body.ok, false); assert.equal(lost.body.snapshot.saved, false);
  const good = await call([]);
  assert.equal(good.body.ok, true); assert.equal(good.body.state, 'started');
  const fresh = await call([], { generated_at: new Date(Date.now() + 60000).toISOString() });
  assert.equal(fresh.body.ok, true); assert.equal(fresh.body.state, 'fresh');
});

test('/api/refresh: fresh data is read once; a kept fresh copy needs no read; an old kept copy is read again', async () => {
  resetCache(); broken = [];
  let reads = 0; const orig = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (JSON.parse(i.body)[0] === 'GET') reads++; return orig(u, i); };
  try {
    latest = { generated_at: new Date(Date.now() + 60000).toISOString() };
    const a = await (await GET()).json(); assert.equal(a.state, 'fresh'); assert.equal(reads, 1, 'one read, not two');
    await GET(); assert.equal(reads, 1, 'the kept fresh copy answers without a read');
    cache.put('latest', { generated_at: '2020-01-01T00:00:00.000Z' }); // old kept copy, newer one in the store
    const b = await (await GET()).json(); assert.equal(b.state, 'fresh'); assert.equal(reads, 2);
  } finally { globalThis.fetch = orig; }
});
