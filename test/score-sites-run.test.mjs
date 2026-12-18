// The daily scoring run (backtest/lib/score-sites-run.mjs): hand-built readings and forecasts in a temporary store, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fsStore } from '../lib/store.mjs';
import { encodeSnapshot, decodeSnapshot } from '../lib/snapshots.mjs';
import { addDays, localParts } from '../lib/time.mjs';
import { CK } from '../backtest/lib/collect.mjs';
import { SK, runSiteScores, siteScoresIfDue } from '../backtest/lib/score-sites-run.mjs';
import { SCORE_V } from '../backtest/lib/score-sites.mjs';

const NOW = Date.parse('2026-01-20T10:00:00Z'); // today 2026-01-20, so the last day to score is 2026-01-18
const labels = (d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, '0')}`);
const dir = async () => path.join(await mkdtemp(path.join(tmpdir(), 'sites-run-')), 'store');
const mk = async () => fsStore(await dir());

/** MeteoSwiss hours for the four stations over `dates`; `gap(code, date)` true leaves the sun and rain of that day out. */
const msFor = (dates, gap = () => false) => {
  const time = dates.flatMap(labels);
  const one = (code) => ({
    time, temp: time.map(() => -3), wind: time.map(() => 20), gust: time.map(() => 30),
    precip: time.map((l) => (gap(code, l.slice(0, 10)) ? null : 0.1)),
    sun: time.map((l) => (gap(code, l.slice(0, 10)) ? null : +l.slice(11) >= 8 && +l.slice(11) <= 15 ? 0.5 : 0)),
  });
  return { WFJ: one('WFJ'), DAV: one('DAV'), ARO: one('ARO'), KLA: one('KLA') };
};
const ALL = Array.from({ length: 40 }, (_, i) => addDays('2026-01-01', i));
const fetchOk = async () => msFor(ALL);

/** A saved Open-Meteo forecast of Weissfluhjoch: wind 25 everywhere over the day D and the two after it. */
const forecast = (D, { fetched = `${D}T02:00:00.000Z`, wind = 25 } = {}) => {
  const time = [D, addDays(D, 1), addDays(D, 2)].flatMap(labels);
  const rec = { schema: 1, field: 'openmeteo:ecmwf_ifs', fetched_at: fetched, local_date: D, sources: [{ id: 'om_ecmwf_ifs_weissfluhjoch', site: 'weissfluhjoch', model: 'ecmwf_ifs', hourly: { time, wind: time.map(() => wind) } }] };
  return encodeSnapshot(rec);
};
async function seed(store, days) {
  for (const D of days) { await store.sadd(CK.fcDays, D); await store.hset(CK.fc(D), 'openmeteo:ecmwf_ifs', forecast(D)); }
}
/** The store with a record of every read and write (names only). */
function spy(store, { failOn } = {}) {
  const log = { writes: [], reads: [] };
  const w = (op) => async (name, ...a) => { log.writes.push(name); return store[op](name, ...a); };
  const r = (op) => async (name, ...a) => { log.reads.push(`${op} ${name}`); if (failOn && failOn(op, name)) throw new Error(`${op} failed`); return store[op](name, ...a); };
  return { log, store: { ...store, hset: w('hset'), hsetnx: w('hsetnx'), sadd: w('sadd'), writeJson: w('writeJson'), readJson: r('readJson'), hgetall: r('hgetall'), smembers: r('smembers') } };
}
const dayOf = async (store, T) => decodeSnapshot((await store.hgetall(SK.scores(T.slice(0, 7))))[T]);

test('a run scores the finished days, oldest first, up to two days ago, and writes the summary', async () => {
  const store = await mk();
  await seed(store, ['2026-01-14', '2026-01-15', '2026-01-16', '2026-01-19', '2026-01-20']);
  const out = await runSiteScores({ store, now: NOW, fetchMs: fetchOk });
  assert.deepEqual(out, { state: 'done', scored: ['2026-01-14', '2026-01-15', '2026-01-16', '2026-01-17', '2026-01-18'], waiting: [], days: 5 });
  assert.deepEqual(await store.smembers(SK.months), ['2026-01']);
  const d15 = await dayOf(store, '2026-01-15');
  assert.equal(d15.v, SCORE_V); assert.equal(d15.date, '2026-01-15');
  const wfj = d15.sites.weissfluhjoch;
  assert.deepEqual(wfj.n.wind, [3, 3, 2, 16]);
  assert.deepEqual(wfj.fc.ecmwf_ifs[1].w, [[15, 15], [15, 15], [10, 10], [80, 80]]); // saved the day before: 25 against 20 km/h
  assert.deepEqual(wfj.fc.ecmwf_ifs[0].w, [[15, 15], [15, 15], [10, 10], null]); // saved at 03:00 on the day itself: no rest block
  assert.equal(wfj.o.precip, 2.4); assert.equal(wfj.o.sun, 50);
  assert.equal((await dayOf(store, '2026-01-19').catch(() => null)), null); // yesterday is not scored yet
  const sum = await store.readJson(SK.summary);
  assert.equal(sum.kind, 'live'); assert.equal(sum.days, 5); assert.equal(sum.first_day, '2026-01-14'); assert.equal(sum.last_day, '2026-01-18');
  assert.equal(sum.updated_at, '2026-01-20T10:00:00.000Z');
  assert.equal(sum.sites.weissfluhjoch.weather.wind.by_lead[1].rows.ecmwf_ifs.mae, 5);
});

test('at most 5 days a run: the sixth comes in the next run', async () => {
  const store = await mk();
  await seed(store, ['2026-01-13', '2026-01-14']);
  const a = await runSiteScores({ store, now: NOW, fetchMs: fetchOk });
  assert.deepEqual(a.scored, ['2026-01-13', '2026-01-14', '2026-01-15', '2026-01-16', '2026-01-17']);
  const b = await runSiteScores({ store, now: NOW, fetchMs: fetchOk });
  assert.deepEqual(b.scored, ['2026-01-18']); assert.equal(b.days, 6);
  assert.equal((await store.readJson(SK.summary)).days, 6);
});

test('a second run scores nothing and writes nothing', async () => {
  const store = await mk();
  await seed(store, ['2026-01-16']);
  await runSiteScores({ store, now: NOW, fetchMs: fetchOk });
  const { store: s, log } = spy(store);
  const out = await runSiteScores({ store: s, now: NOW, fetchMs: fetchOk });
  assert.deepEqual(out, { state: 'done', scored: [], waiting: [], days: 3 });
  assert.deepEqual(log.writes, []);
  assert.deepEqual(log.reads.filter((r) => r.includes(':fc:') || r.includes(':slf:') || r.includes(':holfuy:')), []); // no day chosen: no forecast or reading is read
});

test('a failed read writes nothing; a failed MeteoSwiss fetch writes nothing', async () => {
  const store = await mk();
  await seed(store, ['2026-01-16', '2026-01-17']);
  for (const failOn of [(op, n) => op === 'hgetall' && n === CK.fc('2026-01-16'), (op, n) => op === 'smembers' && n === CK.fcDays, (op, n) => op === 'hgetall' && n.startsWith('backtest:slf:'), (op, n) => op === 'readJson']) {
    const { store: s, log } = spy(store, { failOn });
    await assert.rejects(runSiteScores({ store: s, now: NOW, fetchMs: fetchOk }), /failed/);
    assert.deepEqual(log.writes, []);
  }
  const { store: s, log } = spy(store);
  await assert.rejects(runSiteScores({ store: s, now: NOW, fetchMs: async () => { throw new Error('MeteoSwiss station WFJ (now): 503'); } }), /503/);
  assert.deepEqual(log.writes, []);
  assert.equal(await store.readJson(SK.summary), null);
});

test('a failed read of the saved scores writes nothing', async () => {
  const store = await mk();
  await seed(store, ['2026-01-16']);
  await runSiteScores({ store, now: NOW, fetchMs: fetchOk });
  const { store: s, log } = spy(store, { failOn: (op, n) => op === 'hgetall' && n === SK.scores('2026-01') });
  await assert.rejects(runSiteScores({ store: s, now: NOW + 86400000, fetchMs: fetchOk }), /failed/);
  assert.deepEqual(log.writes, []);
});

test('a day waits while MeteoSwiss is incomplete, unless it is more than 14 days old', async () => {
  const store = await mk();
  await seed(store, ['2026-01-16', '2026-01-17']);
  const gap = (code, d) => code === 'DAV' && d === '2026-01-16'; // Davos has no sun or rain for the 16th yet
  const out = await runSiteScores({ store, now: NOW, fetchMs: async () => msFor(ALL, gap) });
  assert.deepEqual(out.scored, ['2026-01-17', '2026-01-18']); assert.deepEqual(out.waiting, ['2026-01-16']); assert.equal(out.days, 2);
  assert.equal((await store.hgetall(SK.scores('2026-01')))['2026-01-16'], undefined);
  // 14 days later the day is scored with what there is
  const later = Date.parse('2026-01-31T10:00:00Z'); // 15 days after the 16th
  const out2 = await runSiteScores({ store, now: later, fetchMs: async () => msFor(ALL, gap) });
  assert.ok(out2.scored.includes('2026-01-16')); assert.ok(!out2.waiting.includes('2026-01-16'));
  // exactly 14 days old still waits
  const store2 = await mk();
  await seed(store2, ['2026-01-16']);
  const out3 = await runSiteScores({ store: store2, now: Date.parse('2026-01-30T10:00:00Z'), fetchMs: async () => msFor(ALL, gap) });
  assert.ok(out3.waiting.includes('2026-01-16'));
});

test('a day with no measurement at all is still saved, so it is not tried for ever', async () => {
  const store = await mk();
  await seed(store, ['2026-01-16']);
  const out = await runSiteScores({ store, now: Date.parse('2026-03-20T10:00:00Z'), fetchMs: async () => msFor(['2026-01-01']) }); // the files no longer reach back
  assert.ok(out.scored.includes('2026-01-16'));
  assert.deepEqual((await dayOf(store, '2026-01-16')).sites, {});
  const again = await runSiteScores({ store, now: Date.parse('2026-03-20T10:00:00Z'), fetchMs: async () => msFor(['2026-01-01']) });
  assert.ok(!again.scored.includes('2026-01-16'));
});

test('an older SCORE_V is scored again for 40 days, then the entry is kept', async () => {
  const store = await mk();
  await seed(store, ['2026-01-14', '2026-01-15']);
  const old = (T) => encodeSnapshot({ v: SCORE_V - 1, date: T, sites: { old: true } });
  await store.hset(SK.scores('2026-01'), '2026-01-14', old('2026-01-14'));
  await store.hset(SK.scores('2026-01'), '2026-01-15', old('2026-01-15'));
  await store.sadd(SK.months, '2026-01');
  // 5 days old: scored again
  const out = await runSiteScores({ store, now: NOW, fetchMs: fetchOk });
  assert.ok(out.scored.includes('2026-01-14') && out.scored.includes('2026-01-15'));
  assert.equal((await dayOf(store, '2026-01-14')).v, SCORE_V);
  // 41 days old: kept
  const store2 = await mk();
  await seed(store2, ['2026-01-14', '2026-01-15']);
  await store2.hset(SK.scores('2026-01'), '2026-01-14', old('2026-01-14'));
  await store2.sadd(SK.months, '2026-01');
  const out2 = await runSiteScores({ store: store2, now: Date.parse('2026-02-24T10:00:00Z'), fetchMs: async () => msFor(ALL) }); // 41 days after the 14th, 40 after the 15th
  assert.ok(!out2.scored.includes('2026-01-14'));
  assert.ok(out2.scored.includes('2026-01-15'));
  assert.equal((await dayOf(store2, '2026-01-14')).v, SCORE_V - 1);
});

/** Local time (winter, UTC+1) -> ISO. */
const iso = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00+01:00`)).toISOString();

test('Holfuy fields and SLF arrays are decoded and measured', async () => {
  const store = await mk();
  const T = '2026-01-16';
  await seed(store, [T]);
  // Holfuy at Gotschnagrat: a reading every 15 minutes, saved the way saveHolfuy does (field `<station>|<at>`, value without station and at)
  for (let m = 15; m < 24 * 60; m += 15) {
    const hhmm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const at = iso(T, hhmm);
    await store.hsetnx(CK.holfuy(T), `376|${at}`, JSON.stringify({ wind: 10, gust: 18, temp: -2 + (m % 60) / 60 }));
  }
  // SLF Klosters Pischa (KLO3): every half hour as saveSlf stores it
  const slfRows = [];
  for (let m = 0; m < 24 * 60; m += 30) slfRows.push({ at: iso(T, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`), hs: 80, temp: -4 + (m % 60) / 60, rswr: 0, wind: 12, gust: 20 });
  await store.hset(CK.slf(T), 'KLO3', encodeSnapshot(slfRows));
  const out = await runSiteScores({ store, now: NOW, fetchMs: fetchOk });
  assert.ok(out.scored.includes(T));
  const day = await dayOf(store, T);
  assert.deepEqual(day.sites.gotschna.n.wind, [3, 3, 2, 16]);
  assert.deepEqual(day.sites.gotschna.n.temp, [3, 3, 2, 16]);
  assert.deepEqual(day.sites.pischa.n.wind, [3, 3, 2, 15]); // the last half hour of the day has only one reading
  assert.equal(day.sites.gotschna.o.gustmax, 18);
  assert.equal(day.sites.pischa.o.gustmax, 20);
  assert.deepEqual(day.sites.madrisa.n.wind, [0, 0, 0, 0]); // no Holfuy reading there: never 0, just not measured
});

test('only backtest: keys are written; saved forecasts and readings stay exactly as they were', async () => {
  const d = await dir();
  const store = fsStore(d);
  await seed(store, ['2026-01-15', '2026-01-16']);
  await store.hset(CK.slf('2026-01-16'), 'PAR2', encodeSnapshot([{ at: iso('2026-01-16', '10:00'), hs: 50 }]));
  await store.hsetnx(CK.holfuy('2026-01-16'), `376|${iso('2026-01-16', '10:00')}`, JSON.stringify({ wind: 5, gust: 9, temp: 0 }));
  const snap = async () => Object.fromEntries(await Promise.all((await readdir(d)).filter((f) => /fc|slf|holfuy/.test(f)).map(async (f) => [f, await readFile(path.join(d, f), 'utf8')])));
  const before = await snap();
  const { store: s, log } = spy(store);
  await runSiteScores({ store: s, now: NOW, fetchMs: fetchOk });
  assert.ok(log.writes.length > 0);
  for (const n of log.writes) assert.ok(n.startsWith('backtest:site'), n);
  assert.deepEqual(await snap(), before);
  const files = await readdir(d);
  assert.ok(files.includes('backtest_sites_summary.json'));
});

test('siteScoresIfDue: busy when the lock is taken; a store without locks just runs; the lock name and time', async () => {
  const store = await mk();
  await seed(store, ['2026-01-17']);
  const seen = [];
  assert.deepEqual(await siteScoresIfDue({ store: { ...store, tryLock: async () => false }, now: NOW, fetchMs: fetchOk }), { state: 'busy' });
  const out = await siteScoresIfDue({ store: { ...store, tryLock: async (n, s) => { seen.push([n, s]); return true; } }, now: NOW, fetchMs: fetchOk });
  assert.equal(out.state, 'done'); assert.deepEqual(seen, [['backtest:site_scores_lock', 600]]);
  assert.equal((await siteScoresIfDue({ store, now: NOW, fetchMs: fetchOk })).state, 'done');
});

test('vercel.json and the endpoints', async () => {
  const cfg = JSON.parse(readFileSync(new URL('../backtest/vercel.json', import.meta.url), 'utf8'));
  for (const f of ['score-sites', 'sites']) {
    const mod = await import(`../backtest/api/${f}.js`);
    assert.equal(cfg.functions[`api/${f}.js`].maxDuration, mod.config.maxDuration, f);
  }
  assert.equal(cfg.functions['api/score-sites.js'].maxDuration, 300);
  assert.equal(cfg.functions['api/sites.js'].maxDuration, 10);
  assert.deepEqual(cfg.schedules['score-sites'], { schedule: '37 4 * * *', timezone: 'Europe/Zurich', path: '/api/score-sites', requestMethod: 'GET' });
  assert.equal(Object.values(cfg.schedules).filter((s) => s.path === '/api/score-sites').length, 1);
  assert.equal(SK.summary, 'backtest:sites_summary.json');
  if (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL) return; // never touch a real database from a test
  const sites = await (await import('../backtest/api/sites.js')).GET();
  assert.equal(sites.status, 503);
  const run = await (await import('../backtest/api/score-sites.js')).GET();
  assert.equal(run.status, 500); assert.equal((await run.json()).ok, false);
});

test('readings are read from 17 days before to the day after (the yardstick at 14 days ahead needs them)', async () => {
  const store = await mk();
  await seed(store, ['2026-01-18']);
  const { log, store: s } = spy(store);
  await runSiteScores({ store: s, now: NOW, fetchMs: fetchOk });
  const days = log.reads.filter((r) => r.startsWith('hgetall backtest:slf:')).map((r) => r.slice(-10)).sort();
  assert.equal(days[0], '2026-01-01'); assert.equal(days.at(-1), '2026-01-19'); assert.equal(days.length, 19);
});
