import test from 'node:test';
import { HOLFUY_ON } from '../backtest/lib/sites.mjs';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fsStore } from '../lib/store.mjs';
import { encodeSnapshot } from '../lib/snapshots.mjs';
import { CK } from '../backtest/lib/collect.mjs';
import { K } from '../backtest/lib/backtest.mjs';
import { backtestBackupResponse, restoreBacktestDay } from '../backtest/lib/backup.mjs';

const NOW = Date.parse('2026-12-21T10:00:00Z');
const tmp = async () => fsStore(await fs.mkdtemp(path.join(os.tmpdir(), 'btbackup-')));
const call = (store, qs, auth = 'Bearer s3cret', token = 's3cret') =>
  backtestBackupResponse(new Request('https://x.test/api/backup' + qs, { headers: auth ? { authorization: auth } : {} }), store, token, NOW);
const fc = (day, field) => encodeSnapshot({ schema: 1, field, fetched_at: `${day}T05:00:00.000Z`, local_date: day, sources: [{ id: 'a' }] });

async function seed(store) {
  const d = '2026-12-19';
  await store.sadd(CK.fcDays, d);
  await store.hset(CK.fc(d), 'meteoswiss', fc(d, 'meteoswiss'));
  await store.hset(CK.fc(d), 'metno:davos', fc(d, 'metno:davos'));
  await store.hset(CK.slf('2026-12-18'), '5WJ', encodeSnapshot([{ at: '2026-12-18T08', hs: 40 }]));
  await store.hset(CK.slf(d), '5WJ', encodeSnapshot([{ at: '2026-12-19T08', hs: 41 }]));
  await store.hset(CK.holfuy(d), '1|2026-12-19T09:00', JSON.stringify({ wind: 5 }));
  await store.writeJson(K.obs, { stations: { x: 1 } });
  await store.writeJson(K.hs, { days: { y: 2 } });
}

test('no token, or a wrong one: 404', async () => {
  const s = await tmp();
  assert.equal((await call(s, '?data=days', 'Bearer s3cret', null)).status, 404);
  assert.equal((await call(s, '?data=days', null)).status, 404);
  assert.equal((await call(s, '?data=days', 'Bearer nope')).status, 404);
});

test('day list starts the day before the first forecast day and ends today (Zurich)', async () => {
  const s = await tmp();
  assert.deepEqual(await (await call(s, '?data=days')).json(), { days: [], first_forecast_day: null });
  await seed(s);
  const res = await call(s, '?data=days');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const j = await res.json();
  assert.equal(j.first_forecast_day, '2026-12-19');
  assert.deepEqual(j.days, ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']);
});

test('a day: forecasts and SLF as stored, holfuy only with the flag', async () => {
  const s = await tmp(); await seed(s);
  const body = await (await call(s, '?data=2026-12-19')).text();
  const j = JSON.parse(body);
  assert.deepEqual(Object.keys(j.forecasts).sort(), ['meteoswiss', 'metno:davos']);
  assert.deepEqual(Object.keys(j.slf), ['5WJ']);
  assert.equal(j.holfuy_count, 1);
  assert.equal(j.holfuy, undefined);
  assert.ok(!body.includes('wind'), 'holfuy readings must not appear without the flag');
  const w = await (await call(s, '?data=2026-12-19&holfuy=1')).json();
  assert.deepEqual(w.holfuy, { '1|2026-12-19T09:00': '{"wind":5}' });
  const empty = await (await call(s, '?data=2026-12-20')).json();
  assert.deepEqual(empty, { day: '2026-12-20', forecasts: {}, slf: {}, holfuy_count: 0, holfuy_on: HOLFUY_ON });
});

test('obs and hs_daily: stored JSON, 404 when absent', async () => {
  const s = await tmp();
  assert.equal((await call(s, '?data=obs')).status, 404);
  await seed(s);
  assert.deepEqual(await (await call(s, '?data=obs')).json(), { stations: { x: 1 } });
  assert.deepEqual(await (await call(s, '?data=hs_daily')).json(), { days: { y: 2 } });
});

test('bad parameter 400, storage failure 503', async () => {
  const s = await tmp();
  assert.equal((await call(s, '')).status, 400);
  assert.equal((await call(s, '?data=nonsense')).status, 400);
  assert.equal((await call(s, '?data=2026-13')).status, 400);
  const broken = { smembers: async () => { throw new Error('down'); }, hgetall: async () => { throw new Error('down'); }, readJson: async () => { throw new Error('down'); } };
  for (const q of ['?data=days', '?data=2026-12-19', '?data=obs']) assert.equal((await call(broken, q)).status, 503);
});

test('round trip: back up, restore into an empty store, same contents; a second restore adds nothing', async () => {
  const a = await tmp(), b = await tmp(); await seed(a);
  for (const day of ['2026-12-18', '2026-12-19']) {
    const d = await (await call(a, `?data=${day}&holfuy=1`)).json();
    const r = await restoreBacktestDay(b, d);
    assert.ok(r.added > 0 || day === '2026-12-18');
    assert.deepEqual(await restoreBacktestDay(b, d), { added: 0, total: r.total });
  }
  for (const k of [CK.fc('2026-12-19'), CK.slf('2026-12-18'), CK.slf('2026-12-19'), CK.holfuy('2026-12-19')]) assert.deepEqual(await b.hgetall(k), await a.hgetall(k));
  assert.deepEqual(await b.smembers(CK.fcDays), ['2026-12-19']);
  assert.deepEqual(await b.hgetall(CK.fc('2026-12-18')), {});
});

test('restore never overwrites an existing different value', async () => {
  const a = await tmp(), b = await tmp(); await seed(a);
  await b.hset(CK.fc('2026-12-19'), 'meteoswiss', 'OLD');
  const d = await (await call(a, '?data=2026-12-19')).json();
  const r = await restoreBacktestDay(b, d);
  assert.equal((await b.hgetall(CK.fc('2026-12-19'))).meteoswiss, 'OLD');
  assert.equal(r.added, 2); // metno and the SLF station; meteoswiss was there
});

test('a corrupt or foreign record refuses the whole day and writes nothing', async () => {
  const a = await tmp(); await seed(a);
  const good = await (await call(a, '?data=2026-12-19')).json();
  const bad = [
    { ...good, forecasts: { ...good.forecasts, 'metno:davos': 'not-base64-brotli' } },
    { ...good, forecasts: { ...good.forecasts, meteoswiss: fc('2026-12-18', 'meteoswiss') } },
    { ...good, forecasts: { ...good.forecasts, meteoswiss: fc('2026-12-19', 'metno:davos') } },
    { ...good, slf: { '5WJ': encodeSnapshot({ not: 'an array' }) } },
    { ...good, day: 'tomorrow' },
  ];
  for (const d of bad) {
    const b = await tmp();
    await assert.rejects(() => restoreBacktestDay(b, d));
    assert.deepEqual(await b.smembers(CK.fcDays), []);
    assert.deepEqual(await b.hgetall(CK.fc('2026-12-19')), {});
    assert.deepEqual(await b.hgetall(CK.slf('2026-12-19')), {});
  }
});

test('a day with no forecasts is not added to the forecast-day list', async () => {
  const a = await tmp(), b = await tmp(); await seed(a);
  const d = await (await call(a, '?data=2026-12-18')).json();
  await restoreBacktestDay(b, d);
  assert.deepEqual(await b.smembers(CK.fcDays), []);
});

test('backup.yml: holfuy=1 appears only in the google job, which never uploads an artifact', async () => {
  const y = await fs.readFile(new URL('../.github/workflows/backup.yml', import.meta.url), 'utf8');
  const at = y.indexOf('\n  google:');
  assert.ok(at > 0, 'google job exists');
  assert.ok(!y.slice(0, at).includes('holfuy=1'));
  const google = y.slice(at);
  assert.ok(google.includes('holfuy=1'));
  assert.ok(!google.includes('upload-artifact'));
  assert.ok(google.includes("vars.GCS_BACKUP == 'on'"));
  assert.ok(google.includes('ifGenerationMatch=0'), 'only ever creates files');
});
