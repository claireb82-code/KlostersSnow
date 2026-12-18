import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSnapshot, encodeSnapshot, decodeSnapshot, saveSnapshotSafely, snapshotDays, readSnapshotDay, restoreSnapshotDay, dayKey } from '../lib/snapshots.mjs';
import { backupResponse } from '../lib/backup.mjs';
import { fsStore, makeRedisStore } from '../lib/store.mjs';
import { RIDE_VERSION } from '../lib/ride.mjs';

const hourly = { time: ['2026-12-19T08', '2026-12-19T09'], temp: [-3, -2], precip: [0, 0.4], snow: [0, 0.5], sun: [1, 0.5], wind: [5, 6], gust: [9, 12], freeze: [900, 950] };
const days = [{ date: '2026-12-19', hours: 2, partial: true, tmax_c: -2, ride: { score: 50, partial: true } }];
const src = (id, group, run) => ({ id, group, label: id, provider: group, elevation_m: 1200, credit: 'c', run, basis: {}, hourly, days });
const fresh = [src('ms_a', 'meteoswiss', '2026-12-19 03:00 UTC'), src('om_ecmwf_1200', 'openmeteo', 'fetched 2026-12-19T07:07Z'), src('mn_1200', 'metno', '2026-12-19 06:50 UTC')];
const rec = (at = '2026-12-19T07:07:00.000Z') => buildSnapshot({ fresh, fetchedAt: at, localDate: '2026-12-19', missing: [{ group: 'x', error: 'boom' }] });

/** A fake Upstash endpoint with the hash and set commands the snapshots use. */
function fakeRedis({ fail } = {}) {
  const h = new Map(), s = new Map(); const calls = [];
  const ok = (result) => ({ ok: true, status: 200, json: async () => ({ result }) });
  const fetchFn = async (_url, init) => {
    const [cmd, key, a, b] = JSON.parse(init.body); calls.push(cmd);
    if (fail?.includes(cmd)) return { ok: false, status: 500, json: async () => ({ error: 'down' }) };
    if (!h.has(key)) h.set(key, new Map()); if (!s.has(key)) s.set(key, new Set());
    if (cmd === 'HSET') { h.get(key).set(a, b); return ok(1); }
    if (cmd === 'HSETNX') { if (h.get(key).has(a)) return ok(0); h.get(key).set(a, b); return ok(1); }
    if (cmd === 'HGETALL') return ok([...h.get(key)].flat());
    if (cmd === 'SADD') { s.get(key).add(a); return ok(1); }
    if (cmd === 'SMEMBERS') return ok([...s.get(key)]);
    return { ok: false, status: 400, json: async () => ({ error: 'unsupported' }) };
  };
  return { store: makeRedisStore({ url: 'https://r.example', token: 't', fetchFn }), calls, h };
}

test('a snapshot keeps every hour and day, the ride version, and the model run where the source gives one', () => {
  const r = rec();
  assert.equal(r.sources.length, 3);
  assert.deepEqual(r.sources[0].hourly, hourly);
  assert.deepEqual(r.sources[0].days, days); // with the part-day marks (hours, partial, ride.partial)
  assert.equal(r.sources[0].model_run, '2026-12-19 03:00 UTC');
  assert.equal(r.sources[1].model_run, null); // Open-Meteo's run is only our fetch time
  assert.equal(r.sources[2].model_run, '2026-12-19 06:50 UTC');
  assert.equal(r.sources[0].credit, undefined);
  assert.equal(r.ride.version, RIDE_VERSION);
  assert.deepEqual(r.missing, [{ group: 'x', error: 'boom' }]);
  assert.deepEqual(decodeSnapshot(encodeSnapshot(r)), r);
});

test('saving: one hash per Zurich day, one field per refresh, two commands; nothing is overwritten by the next refresh', async () => {
  const f = fakeRedis();
  const a = await saveSnapshotSafely(f.store, rec('2026-12-19T07:07:00.000Z'));
  const b = await saveSnapshotSafely(f.store, rec('2026-12-19T11:07:00.000Z'));
  assert.equal(a.saved, true); assert.equal(b.saved, true);
  assert.deepEqual(f.calls, ['HSET', 'SADD', 'HSET', 'SADD']);
  assert.deepEqual(await snapshotDays(f.store), ['2026-12-19']);
  const day = await readSnapshotDay(f.store, '2026-12-19');
  assert.deepEqual(Object.keys(day).sort(), ['2026-12-19T07:07:00.000Z', '2026-12-19T11:07:00.000Z']);
  assert.equal(decodeSnapshot(day['2026-12-19T11:07:00.000Z']).fetched_at, '2026-12-19T11:07:00.000Z');
});

test('a snapshot that fails to save is reported, never thrown (the refresh goes on)', async () => {
  const f = fakeRedis({ fail: ['HSET'] });
  const lines = [];
  const out = await saveSnapshotSafely(f.store, rec(), (l) => lines.push(l));
  assert.equal(out.saved, false);
  assert.match(out.error, /HSET failed/);
  assert.match(lines[0], /snapshot FAILED/);
});

test('restore adds what is missing, never overwrites, and refuses records of another day', async () => {
  const f = fakeRedis();
  const r1 = rec('2026-12-19T07:07:00.000Z'), r2 = rec('2026-12-19T11:07:00.000Z');
  await saveSnapshotSafely(f.store, r1);
  const kept = await readSnapshotDay(f.store, '2026-12-19');
  const backup = { [r1.fetched_at]: encodeSnapshot({ ...r1, sources: [] }), [r2.fetched_at]: encodeSnapshot(r2) };
  assert.equal(await restoreSnapshotDay(f.store, '2026-12-19', backup), 1);
  assert.equal(await restoreSnapshotDay(f.store, '2026-12-19', backup), 0); // safe to run twice
  const now = await readSnapshotDay(f.store, '2026-12-19');
  assert.equal(now[r1.fetched_at], kept[r1.fetched_at]); // the stored one stays
  await assert.rejects(() => restoreSnapshotDay(f.store, '2026-12-20', backup), /does not belong/);
});

test('the local folder store keeps snapshots the same way', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'snap-'));
  const store = fsStore(dir);
  await saveSnapshotSafely(store, rec());
  assert.deepEqual(await snapshotDays(store), ['2026-12-19']);
  assert.equal(Object.keys(await store.hgetall(dayKey('2026-12-19'))).length, 1);
  assert.equal(await store.hsetnx(dayKey('2026-12-19'), '2026-12-19T07:07:00.000Z', 'x'), false);
  await fs.rm(dir, { recursive: true });
});

test('backup: the snapshot days and one day at a time, only with the token', async () => {
  const f = fakeRedis();
  await saveSnapshotSafely(f.store, rec());
  const req = (q, auth = 'Bearer s3cret') => new Request(`https://example.test/api/backup${q}`, { headers: { authorization: auth } });
  const days = await backupResponse(req('?snapshots=days'), f.store, 's3cret');
  assert.deepEqual(await days.json(), { days: ['2026-12-19'] });
  const day = await (await backupResponse(req('?snapshots=2026-12-19'), f.store, 's3cret')).json();
  assert.equal(day.day, '2026-12-19');
  assert.equal(decodeSnapshot(day.records['2026-12-19T07:07:00.000Z']).sources.length, 3);
  assert.equal((await backupResponse(req('?snapshots=../x'), f.store, 's3cret')).status, 400);
  assert.equal((await backupResponse(req('?snapshots=days', 'Bearer no'), f.store, 's3cret')).status, 404);
  assert.equal((await backupResponse(req('?snapshots=days'), fakeRedis({ fail: ['SMEMBERS'] }).store, 's3cret')).status, 503);
});
