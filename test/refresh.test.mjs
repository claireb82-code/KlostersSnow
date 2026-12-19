// Characterization of refresh() (lib/refresh.mjs) with faked fetchers and a memory store: what it writes (the JSON strings, so key
// order counts), in which order, what it logs and returns. The expected values are in test/helpers/refresh-golden.json, written once
// from the code as it was before the tidy-up (UPDATE_GOLDEN=1 rewrites it: do that only when behaviour is meant to change).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

register('./helpers/refresh-hooks.mjs', import.meta.url);
const { refresh } = await import('../lib/refresh.mjs');
const { emptyLog } = await import('../lib/accuracy.mjs');
const { RIDE_INPUTS } = await import('../lib/ride.mjs');
const { decodeSnapshot } = await import('../lib/snapshots.mjs');

const GOLDEN = new URL('./helpers/refresh-golden.json', import.meta.url);
const golden = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {};
const update = process.env.UPDATE_GOLDEN === '1';
const NOW = Date.UTC(2026, 11, 19, 10, 0, 0); // 19 Dec 2026, 11:00 in Zurich
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

// ---------- fake data ----------
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `2026-12-${pad(d)}`;
/** Hourly series from day `from` to day `to` (December 2026), a little different for each `k`. */
function series(from, to, k) {
  const time = [], s = { temp: [], precip: [], snow: [], sun: [], wind: [], gust: [], freeze: [] };
  for (let d = from; d <= to; d++) for (let h = 0; h < 24; h++) {
    time.push(`${dayOf(d)}T${pad(h)}`);
    s.temp.push(-6 + k + ((h + d) % 9) * 0.5); s.precip.push(h % 5 === 0 ? 0.4 + k * 0.1 : 0); s.snow.push(h % 5 === 0 ? 0.5 + k * 0.1 : 0);
    s.sun.push(h > 7 && h < 17 ? 0.6 : 0); s.wind.push(10 + k + (h % 6)); s.gust.push(20 + k + (h % 7)); s.freeze.push(1500 + 10 * h);
  }
  return { time, ...s };
}
const source = (id, group, el, k, extra = {}) => ({
  id, group, label: `${id} label`, provider: group, elevation_m: el, credit: `credit ${id}`, run: `run ${id}`,
  basis: { snow: k % 2 ? 'estimated from precipitation and temperature' : 'model snowfall', sun: 'sun' }, hourly: series(18, 24, k), ...extra,
});
const meteoswiss = () => [source('ms_2286', 'meteoswiss', 2286, 1), source('ms_1594', 'meteoswiss', 1594, 2)];
const openmeteo = () => [source('om_ecmwf_2286', 'openmeteo', 2286, 3), source('om_icon_2286', 'openmeteo', 2286, 4), source('om_ecmwf_1743', 'openmeteo', 1743, 5)];
const metno = () => [source('mn_2286', 'metno', 2286, 6)];
const bulletin = () => ({ issued: '2026-12-19T06:00', danger: [{ rating: 'moderate' }], text: 'fake bulletin' });
const stations = () => ({
  MAD: { code: 'MAD', name: 'Madrisa', elevation_m: 2200, latest: { hs: 80 }, end_of_day_hs: { '2026-12-17': 70, '2026-12-18': 75 }, extra: 'dropped' },
  GAT: { code: 'GAT', name: 'Gatschiefer', elevation_m: 2300, latest: { hs: 90 }, end_of_day_hs: { '2026-12-17': 85, '2026-12-18': 88 } },
});
function observations() {
  const out = {};
  [['WFJ', 0], ['DAV', 3]].forEach(([code, k]) => {
    const s = series(10, 19, k); const n = s.time.length - 14; // up to 19 Dec, 09:00
    const o = { time: s.time.slice(0, n), temp: s.temp.slice(0, n), precip: s.precip.slice(0, n), sun: s.sun.slice(0, n).map((v) => v * 60), wind: s.wind.slice(0, n), gust: s.gust.slice(0, n), hs: s.snow.slice(0, n).map((_, i) => 50 + i * 0.1) };
    out[code] = o;
  });
  return out;
}
const history = () => ['om_ecmwf_2286', 'om_icon_2286', 'om_ecmwf_1743'].map((id, i) => ({
  id, label: `${id} hist`, elevation_m: i === 2 ? 1743 : 2286, series: { 1: series(11, 18, i), 3: series(11, 18, i + 1) }, snow_estimated: i === 1, credit: 'c',
}));
const ok = (v) => () => Promise.resolve(typeof v === 'function' ? v() : v);
const bad = (e) => () => Promise.reject(e);
const allFine = () => ({ meteoswiss: ok(meteoswiss), openmeteo: ok(openmeteo), metno: ok(metno), bulletin: ok(bulletin), stations: ok(stations), observations: ok(observations), history: ok(history) });

// ---------- memory store ----------
const doneLog = () => ({ ...emptyLog(), backfill: { openmeteo: '2026-12-18T00:00:00.000Z', rows: 1, ride_inputs: RIDE_INPUTS } }); // history not wanted
const oldSource = (id, group, el) => ({ id, group, label: id, elevation_m: el, fetched_at: '2026-12-18T00:00:00.000Z', days: [{ date: '2026-12-19', tmax_c: 1 }] });
const prevLatest = () => ({
  schema: 1, generated_at: '2026-12-18T22:00:00.000Z', local_date: '2026-12-18',
  sources: [oldSource('ms_2286', 'meteoswiss', 2286), oldSource('ms_1594', 'meteoswiss', 1594), oldSource('om_ecmwf_2286', 'openmeteo', 2286), oldSource('om_icon_2286', 'openmeteo', 2286),
    oldSource('om_ecmwf_1743', 'openmeteo', 1743), oldSource('om_icon_1743', 'openmeteo', 1743), oldSource('mn_2286', 'metno', 2286)],
  slf: { bulletin: { issued: 'old', text: 'old bulletin' }, stations: { MAD: { code: 'MAD', name: 'Madrisa', elevation_m: 2200, latest: { hs: 60 } } } }, errors: [],
});
function memoryStore(files, { failHset = false } = {}) {
  const ops = [];
  const text = (v) => JSON.stringify(v);
  return {
    ops,
    async readJson(name) { ops.push(`read ${name}`); return files[name] == null ? null : JSON.parse(text(files[name])); },
    async writeJson(name, obj) { ops.push({ op: `write ${name}`, sha: sha(text(obj)), json: text(obj) }); files[name] = JSON.parse(text(obj)); },
    async hset(key, field, value) { ops.push({ op: `hset ${key} ${field}`, sha: sha(text(decodeSnapshot(value))) }); if (failHset) throw new Error('Redis HSET failed: HTTP 500'); },
    async sadd(key, member) { ops.push(`sadd ${key} ${member}`); },
  };
}

async function run(name, fakes, { files = {}, failHset = false } = {}) {
  globalThis.__fakes = fakes;
  const store = memoryStore(structuredClone(files), { failHset });
  const lines = [];
  const realError = console.error; console.error = () => {};
  let result;
  try { result = await refresh({ store, now: NOW, log: (l) => lines.push(l), sourceTimeoutMs: 5000 }); } finally { console.error = realError; }
  const writes = store.ops.filter((o) => typeof o === 'object' && o.op.startsWith('write'));
  const got = {
    ops: store.ops.map((o) => (typeof o === 'string' ? o : `${o.op} ${o.sha}`)),
    lines,
    returned: sha(JSON.stringify(result)),
    keys: Object.keys(result),
    latestKeys: Object.keys(result.latest),
  };
  if (update) golden[name] = got; else assert.deepEqual(got, golden[name], name);
  // what was written is what was returned, and latest.json is last
  assert.equal(writes.at(-1).op, 'write latest.json');
  assert.equal(writes.at(-1).json, JSON.stringify(result.latest));
  assert.equal(writes.at(-2).json, JSON.stringify(result.accuracy));
  return { result, store, lines };
}

const withPrev = () => ({ 'latest.json': prevLatest(), 'accuracy_log.json': doneLog() });

test('refresh: everything works (history not wanted)', async () => {
  const { result, lines } = await run('all-ok', allFine(), { files: withPrev() });
  assert.deepEqual(result.latest.errors, []);
  assert.equal(result.latest.sources.length, 6);
  assert.equal(result.latest.snapshot.saved, true);
  assert.ok(lines.includes('ms_2286: 7 days'));
  assert.equal(result.latest.slf.stations.MAD.extra, undefined);
});

test('refresh: first run, nothing stored, history wanted and it works', async () => {
  const { result, lines } = await run('first-run-history', allFine());
  assert.ok(lines.includes('history: 3 series'));
  assert.ok(result.accuracy.backfill.openmeteo);
  assert.ok(result.accuracy.rows.some((r) => r.backfill));
});

test('refresh: history wanted and failing is logged, not an error on the page', async () => {
  const { result, lines } = await run('history-fails', { ...allFine(), history: bad(new Error('archive down')) });
  assert.ok(lines.includes('history FAILED (tries again next refresh): archive down'));
  assert.deepEqual(result.latest.errors, []);
});

test('refresh: a failed group with previous data keeps it, stale, with the error', async () => {
  const { result, lines } = await run('metno-fails-prev', { ...allFine(), metno: bad(new Error('Met.no 503')) }, { files: withPrev() });
  assert.deepEqual(result.latest.errors, [{ group: 'metno', error: 'Met.no 503' }]);
  const mn = result.latest.sources.find((s) => s.id === 'mn_2286');
  assert.equal(mn.stale, true); assert.equal(mn.error, 'Met.no 503');
  assert.ok(lines.includes('metno FAILED: Met.no 503'));
});

test('refresh: a failed group without previous data leaves no source; a rejection that is not an Error is used as text', async () => {
  const { result } = await run('meteoswiss-fails-noprev', { ...allFine(), meteoswiss: bad('plain text') });
  assert.deepEqual(result.latest.errors, [{ group: 'meteoswiss', error: 'plain text' }]);
  assert.equal(result.latest.sources.some((s) => s.group === 'meteoswiss'), false);
  assert.equal(result.latest.snapshot.sources, 4);
});

test('refresh: Open-Meteo partly failed, with and without previous data', async () => {
  const partly = () => { const r = openmeteo().slice(0, 2); r.failed = [{ elevation: 1743, error: 'HTTP 429' }, { elevation: 2844, error: 'not tried' }]; return r; };
  const a = await run('openmeteo-partly-prev', { ...allFine(), openmeteo: ok(partly) }, { files: withPrev() });
  assert.deepEqual(a.result.latest.errors, [{ group: 'openmeteo', error: 'partly failed: 1743 m: HTTP 429; 2844 m: not tried' }]);
  assert.deepEqual(a.result.latest.sources.filter((s) => s.stale).map((s) => s.id), ['om_ecmwf_1743', 'om_icon_1743']);
  assert.ok(a.lines.includes('openmeteo partly failed: 1743 m: HTTP 429; 2844 m: not tried'));
  await run('openmeteo-partly-noprev', { ...allFine(), openmeteo: ok(partly) });
});

test('refresh: bulletin, stations and observations failing', async () => {
  const withOld = await run('slf-obs-fail-prev', { ...allFine(), bulletin: bad(new Error('b down')), stations: bad(new Error('s down')), observations: bad(new Error('o down')) }, { files: withPrev() });
  assert.deepEqual(withOld.result.latest.errors, [{ group: 'bulletin', error: 'b down' }, { group: 'stations', error: 's down' }, { group: 'observations', error: 'o down' }]);
  assert.equal(withOld.result.latest.slf.bulletin.stale, true);
  assert.equal(withOld.result.latest.slf.stations.stale, true);
  const none = await run('slf-obs-fail-noprev', { ...allFine(), bulletin: bad('b'), stations: bad(new Error('')), observations: bad('o') });
  assert.deepEqual(none.result.latest.slf, { bulletin: { stale: true, error: 'b' }, stations: { stale: true } });
});

test('refresh: everything failing at once', async () => {
  const boom = bad(new Error('boom'));
  await run('all-fail-prev', { meteoswiss: boom, openmeteo: boom, metno: boom, bulletin: boom, stations: boom, observations: boom, history: boom }, { files: withPrev() });
});

test('refresh: a snapshot that fails to save is reported and the refresh still writes both files, latest.json last', async () => {
  const { result, store } = await run('snapshot-fails', allFine(), { files: withPrev(), failHset: true });
  assert.equal(result.latest.snapshot.saved, false);
  assert.match(result.latest.snapshot.error, /HSET failed/);
  assert.equal(store.ops.some((o) => typeof o === 'string' && o.startsWith('sadd')), false);
});

test('refresh: the order is: reads, snapshot, accuracy_log.json, latest.json', async () => {
  const { store } = await run('all-ok-again', allFine(), { files: withPrev() });
  const names = store.ops.map((o) => (typeof o === 'string' ? o : o.op).split(' ').slice(0, 2).join(' '));
  assert.deepEqual(names, ['read latest.json', 'read accuracy_log.json', 'hset snapshots:2026-12-19', 'sadd snapshot_days', 'write accuracy_log.json', 'write latest.json']);
});

test.after(() => { if (update) writeFileSync(GOLDEN, JSON.stringify(golden, null, 1) + '\n'); });
