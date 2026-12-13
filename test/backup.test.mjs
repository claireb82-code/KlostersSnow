import test from 'node:test';
import assert from 'node:assert/strict';
import { backupResponse } from '../lib/backup.mjs';

const req = (auth) => new Request('https://example.test/api/backup', { headers: auth ? { authorization: auth } : {} });
const store = (v) => ({ readJson: async () => v });

test('no token configured: the endpoint does not exist', async () => {
  assert.equal((await backupResponse(req('Bearer x'), store({ rows: [] }), undefined)).status, 404);
  assert.equal((await backupResponse(req('Bearer '), store({ rows: [] }), '')).status, 404);
});

test('wrong or missing token looks the same as no endpoint', async () => {
  assert.equal((await backupResponse(req(), store({ rows: [1] }), 's3cret')).status, 404);
  assert.equal((await backupResponse(req('Bearer nope'), store({ rows: [1] }), 's3cret')).status, 404);
  assert.equal((await backupResponse(req('s3cret'), store({ rows: [1] }), 's3cret')).status, 404);
});

test('the right token gets the whole file, not cached', async () => {
  const log = { schema: 2, rows: [{ a: 1 }], obs: {}, backfill: { openmeteo: 'x' } };
  const res = await backupResponse(req('Bearer s3cret'), store(log), 's3cret');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), log);
});

test('a storage failure is a 503, and a missing log a 404 (never an empty file that would look like a backup)', async () => {
  const broken = { readJson: async () => { throw new Error('suspended'); } };
  assert.equal((await backupResponse(req('Bearer s3cret'), broken, 's3cret')).status, 503);
  assert.equal((await backupResponse(req('Bearer s3cret'), store(null), 's3cret')).status, 404);
});
