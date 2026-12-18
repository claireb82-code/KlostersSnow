import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSiteObs, cleanReadings, depthAt, fetchMsHours } from '../backtest/lib/site-obs.mjs';
import { SITES } from '../backtest/lib/sites.mjs';

// Winter: Zurich = UTC+1. Summer: Zurich = UTC+2. All readings below are invented.
const hz = (at, f = {}) => ({ at, wind: 10, gust: (f.wind ?? 10) + 5, temp: 2, ...f });
const sl = (at, f = {}) => ({ at, hs: null, temp: 2, rswr: 0, wind: 10, gust: (f.wind ?? 10) + 5, ...f });
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();
const T0 = Date.parse('2026-12-10T00:00:00Z');
const series = (n, stepMs, f) => Array.from({ length: n }, (_, i) => ({ at: iso(T0 + i * stepMs), ...f(i) }));

function deepFreeze(o) { if (o && typeof o === 'object') { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; }

// depth readings at exact local winter moments: { 'YYYY-MM-DDTHH': hs } (Zurich winter = UTC+1)
const depths = (m, shift = 1) => Object.entries(m).map(([l, hs]) => ({ at: `${l.slice(0, 10)}T${String(+l.slice(11) - shift).padStart(2, '0')}:00:00.000Z`, hs }));

// a MeteoSwiss hourly series over whole days; f(label) -> fields
function msSeries(dates, f) {
  const time = [];
  for (const d of dates) for (let h = 0; h < 24; h++) time.push(`${d}T${String(h).padStart(2, '0')}`);
  const s = { time };
  for (const k of ['temp', 'precip', 'sun', 'wind', 'gust']) s[k] = time.map((t) => (f(t)[k] ?? null));
  return s;
}

test('hour assignment: a reading describes the time before its stamp (09:30 and 10:00 UTC are Zurich hour 10)', () => {
  const holfuy = { 376: [
    hz('2026-12-10T09:15:00Z', { wind: 10, gust: 15 }), hz('2026-12-10T09:30:00Z', { wind: 12, gust: 18 }),
    hz('2026-12-10T09:45:00Z', { wind: 14, gust: 17 }), hz('2026-12-10T10:00:00Z', { wind: 16, gust: 20 }),
    hz('2026-12-10T10:15:00Z', { wind: 20, gust: 25 }), hz('2026-12-10T10:30:00Z', { wind: 22, gust: 30 }),
  ] };
  const g = buildSiteObs({ holfuy }).gotschna;
  assert.equal(g.wind.get('2026-12-10T10'), 13); // (10+12+14+16)/4
  assert.equal(g.gust.get('2026-12-10T10'), 20);
  assert.equal(g.temp.get('2026-12-10T10'), 2);
  assert.equal(g.wind.get('2026-12-10T11'), 21); // (20+22)/2
  assert.equal(g.gust.get('2026-12-10T11'), 30);
  assert.equal(g.wind.size, 2);
});

test('time zones: the same UTC time lands in a different local hour in summer and winter', () => {
  const rows = (d) => [hz(`${d}T08:30:00Z`, { wind: 10 }), hz(`${d}T09:00:00Z`, { wind: 20 })]; // both describe hour 08 UTC
  const o = buildSiteObs({ holfuy: { 376: [...rows('2026-07-10'), ...rows('2026-01-10')] } }).gotschna;
  assert.equal(o.wind.get('2026-07-10T10'), 15); // 08 UTC = 10 CEST
  assert.equal(o.wind.get('2026-01-10T09'), 15); // 08 UTC = 09 CET
  assert.equal(o.wind.has('2026-07-10T09'), false);
});

test('Holfuy: one reading in an hour is not enough, two are; leftOut.hours counts the short hour', () => {
  const one = buildSiteObs({ holfuy: { 376: [hz('2026-12-10T09:45:00Z')] } }).gotschna;
  assert.equal(one.wind.size, 0);
  assert.equal(one.leftOut.hours, 1);
  const two = buildSiteObs({ holfuy: { 376: [hz('2026-12-10T09:30:00Z', { wind: 8 }), hz('2026-12-10T09:45:00Z', { wind: 12 })] } }).gotschna;
  assert.equal(two.wind.get('2026-12-10T10'), 10);
  assert.equal(two.leftOut.hours, 0);
});

test('SLF needs both half-hours (Pischa from KLO3, Rinerhorn from DAV2)', () => {
  // hour 10 UTC = readings stamped 10:30 and 11:00
  const slf = { KLO3: [sl('2026-12-10T10:30:00Z', { wind: 10 }), sl('2026-12-10T11:00:00Z', { wind: 20 }), sl('2026-12-10T11:30:00Z', { wind: 30 })], DAV2: [sl('2026-12-10T10:30:00Z')] };
  const o = buildSiteObs({ slf });
  assert.equal(o.pischa.wind.get('2026-12-10T11'), 15);
  assert.equal(o.pischa.wind.size, 1); // the lone 11:30 stamp (hour 11 UTC, one reading) is left out
  assert.equal(o.pischa.leftOut.hours, 1);
  assert.equal(o.rinerhorn.wind.size, 0);
});

test('a variable is judged on its own: temperature may be missing while wind is there', () => {
  const holfuy = { 376: [hz('2026-12-10T09:30:00Z', { temp: null }), hz('2026-12-10T09:45:00Z', { temp: 4 })] };
  const g = buildSiteObs({ holfuy }).gotschna;
  assert.equal(g.wind.get('2026-12-10T10'), 10);
  assert.equal(g.temp.size, 0);
  assert.equal(g.leftOut.hours, 1);
});

test('frozen wind sensor: 6 hours or more of 0/0 is nulled (nulls inside do not break the run), 5.5 hours is kept', () => {
  const zero = (n, extra = () => ({})) => series(n, H / 2, (i) => ({ wind: 0, gust: 0, temp: 5 + i * 0.1, ...extra(i) }));
  const r13 = cleanReadings(zero(13), 'slf'); // 00:00 .. 06:00 = exactly 6 h
  assert.ok(r13.list.every((r) => r.wind === null && r.gust === null));
  assert.equal(r13.leftOut.wind, 13);
  assert.equal(r13.leftOut.temp, 0);
  const r12 = cleanReadings(zero(12), 'slf'); // 00:00 .. 05:30
  assert.ok(r12.list.every((r) => r.wind === 0));
  assert.equal(r12.leftOut.wind, 0);
  const withNull = cleanReadings(zero(13, (i) => (i === 5 ? { wind: null, gust: null } : {})), 'slf');
  assert.ok(withNull.list.every((r) => r.wind === null));
  assert.equal(withNull.leftOut.wind, 12); // the reading that was already null is not counted
  const broken = cleanReadings(zero(13, (i) => (i === 6 ? { wind: 1, gust: 2 } : {})), 'slf');
  assert.equal(broken.list[0].wind, 0); // runs of 3 h each: kept
  assert.equal(broken.list[6].wind, 1);
});

test('impossible readings: gust above 250, wind above 200, negative, or gust more than 0.5 under the wind', () => {
  const list = [
    { at: iso(T0), wind: 10, gust: 251 }, { at: iso(T0 + H), wind: 10, gust: 250 },
    { at: iso(T0 + 2 * H), wind: 201, gust: 210 }, { at: iso(T0 + 3 * H), wind: 200, gust: 210 },
    { at: iso(T0 + 4 * H), wind: -1, gust: 5 }, { at: iso(T0 + 5 * H), wind: 10, gust: 9.4 },
    { at: iso(T0 + 6 * H), wind: 10, gust: 9.5 }, { at: iso(T0 + 7 * H), wind: 5, gust: -2 },
  ];
  const { list: out, leftOut } = cleanReadings(list, 'holfuy');
  const gone = out.map((r) => r.wind === null && r.gust === null);
  assert.deepEqual(gone, [true, false, true, false, true, true, false, true]);
  assert.equal(leftOut.wind, 5);
});

test('stuck temperature: the same value for 12 hours or more is nulled, 11 hours is kept', () => {
  const run = (n) => series(n, H, () => ({ wind: 5, gust: 8, temp: 3 }));
  const a = cleanReadings(run(13), 'holfuy'); // 00:00 .. 12:00
  assert.ok(a.list.every((r) => r.temp === null));
  assert.equal(a.leftOut.temp, 13);
  assert.equal(a.leftOut.wind, 0);
  const b = cleanReadings(run(12), 'holfuy'); // 00:00 .. 11:00
  assert.ok(b.list.every((r) => r.temp === 3));
  assert.equal(b.leftOut.temp, 0);
});

test('temperature jump: a reading more than 8 degrees from both neighbours in the same direction is nulled', () => {
  const mk = (a, b, c, gapMs = H) => [{ at: iso(T0), temp: a }, { at: iso(T0 + gapMs), temp: b }, { at: iso(T0 + 2 * gapMs), temp: c }];
  assert.equal(cleanReadings(mk(1, 9.5, 1), 'holfuy').list[1].temp, null); // 8.5 up, 8.5 down
  assert.equal(cleanReadings(mk(1, 9.0, 1), 'holfuy').list[1].temp, 9); // exactly 8: kept
  assert.equal(cleanReadings(mk(1, 8.9, 1), 'holfuy').list[1].temp, 8.9); // just under
  assert.equal(cleanReadings(mk(1, -7.5, 1), 'holfuy').list[1].temp, null); // a dip counts too
  assert.equal(cleanReadings(mk(0, 10, 20), 'holfuy').list[1].temp, 10); // a steep climb, not a spike
  assert.equal(cleanReadings(mk(1, 12, 1, 2 * H), 'holfuy').list[1].temp, 12); // neighbours 2 h away
  assert.equal(cleanReadings(mk(1, 9.5, 1), 'holfuy').leftOut.temp, 1);
});

test('sun-heated sensor (SLF only): rswr above 300 with wind under 7 nulls the temperature', () => {
  const row = (rswr, wind) => [{ at: iso(T0), temp: 4, rswr, wind, gust: wind + 1 }];
  const t = (rswr, wind, kind = 'slf') => cleanReadings(row(rswr, wind), kind).list[0].temp;
  assert.equal(t(301, 6.9), null);
  assert.equal(t(300, 6.9), 4);
  assert.equal(t(301, 7), 4);
  assert.equal(t(301, 6.9, 'holfuy'), 4);
  assert.equal(cleanReadings(row(301, 6.9), 'slf').leftOut.temp, 1);
  assert.equal(cleanReadings(row(301, 6.9), 'slf').list[0].wind, 6.9); // the wind stays
});

test('cleanReadings never changes its input', () => {
  const list = deepFreeze(series(13, H / 2, () => ({ wind: 0, gust: 0, temp: 3, rswr: 400 })));
  const out = cleanReadings(list, 'slf');
  assert.equal(list[0].wind, 0);
  assert.notEqual(out.list, list);
  assert.equal(out.list[0].wind, null);
});

test('snow, measured: 5DF0 hn of the next morning (hour 5..10 local) belongs to the day before; null and summer days give nothing', () => {
  const slf = { '5DF0': [
    { at: '2026-12-11T06:00:00Z', hs: 40, hn: 12.3, hnw: 1 }, // 07:00 local on the 11th: new snow of the 10th
    { at: '2026-12-12T06:00:00Z', hs: 40, hn: null, hnw: null },
    { at: '2026-12-13T06:00:00Z', hs: 40, hn: 0, hnw: 0 },
    { at: '2026-12-14T12:00:00Z', hs: 40, hn: 9, hnw: 0 }, // 13:00 local: not a morning reading
    { at: '2026-07-11T06:00:00Z', hs: 0, hn: 5, hnw: 0 }, // summer day (08:00 CEST)
  ] };
  const d = buildSiteObs({ slf }).davos;
  assert.equal(d.snowBasis, 'measured');
  assert.equal(d.snow.get('2026-12-10'), 12.3);
  assert.equal(d.snow.has('2026-12-11'), false);
  assert.equal(d.snow.get('2026-12-12'), 0);
  assert.equal(d.snow.has('2026-12-13'), false);
  assert.equal(d.snow.has('2026-07-10'), false);
  assert.equal(d.snow.size, 2);
});

test('snow, measured sites: weissfluhjoch uses 5WJ0 and klosters 5KK0', () => {
  const slf = { '5WJ0': [{ at: '2027-02-02T06:00:00Z', hn: 7 }], '5KK0': [{ at: '2027-02-02T06:00:00Z', hn: 3 }] };
  const o = buildSiteObs({ slf });
  assert.equal(o.weissfluhjoch.snow.get('2027-02-01'), 7);
  assert.equal(o.klosters.snow.get('2027-02-01'), 3);
  assert.equal(o.klosters.snowBasis, 'measured');
});

test('depthAt: median of the readings within 60 minutes either side, nulls ignored, none gives null', () => {
  const rd = (h, m, hs) => ({ at: `2026-12-10T${h}:${m}:00Z`, hs });
  const list = [rd('04', '30', 999), rd('05', '00', 30), rd('05', '30', 32), rd('06', '00', 34), rd('06', '30', 100), rd('07', '00', 36), rd('07', '30', 999)];
  assert.equal(depthAt(list, '2026-12-10T07'), 34); // 07:00 local = 06:00Z; window 05:00..07:00Z: 30 32 34 100 36
  assert.equal(depthAt([rd('06', '00', 10), rd('06', '30', 11), rd('06', '45', null)], '2026-12-10T07'), 10.5);
  assert.equal(depthAt([rd('06', '00', 10)], '2026-12-10T10'), null);
  assert.equal(depthAt([rd('05', '00', 10)], '2026-12-10T07'), 10); // exactly 60 min away still counts
  assert.equal(depthAt([rd('04', '59', 10)], '2026-12-10T07'), null);
  assert.equal(depthAt([], '2026-12-10T07'), null);
});

test('snow from depth: new snow = depth(T+1 07:00) - depth(T 07:00), never negative; only November to April', () => {
  const hs = depths({ '2026-12-10T07': 34, '2026-12-11T07': 52, '2026-12-12T07': 50, '2026-10-10T07': 0, '2026-10-11T07': 8 });
  const o = buildSiteObs({ slf: { PAR2: hs } });
  assert.equal(o.gotschna.snowBasis, 'depth');
  assert.equal(o.gotschna.snow.get('2026-12-10'), 18);
  assert.equal(o.gotschna.snow.get('2026-12-11'), 0); // the pack settled by 2 cm
  assert.equal(o.gotschna.snow.has('2026-10-10'), false); // October
  assert.equal(o.gotschna.snow.size, 2);
  const one = buildSiteObs({ slf: { PAR2: depths({ '2026-12-10T07': 34.0, '2026-12-11T07': 52.4 }) } });
  assert.equal(one.gotschna.snow.get('2026-12-10'), 18.4);
  // first and last months of the season
  const edge = buildSiteObs({ slf: { PAR2: depths({ '2027-04-30T07': 100, '2027-05-01T07': 110, '2026-10-31T07': 5, '2026-11-01T07': 9 }) } });
  assert.equal(edge.gotschna.snow.get('2027-04-30'), 10);
  assert.equal(edge.gotschna.snow.has('2026-10-31'), false);
  assert.equal(buildSiteObs({ slf: { KLO3: hs } }).pischa.snow.get('2026-12-10'), 18);
});

test('snow from depth: missing depth on either morning gives no entry', () => {
  const o = buildSiteObs({ slf: { PAR2: depths({ '2026-12-10T07': 34, '2026-12-12T07': 52 }) } });
  assert.equal(o.gotschna.snow.size, 0);
});

test('rideSnow: fresh, older and during from the automatic depth at 08:00 (winter)', () => {
  const hs = depths({ '2026-12-08T08': 10, '2026-12-09T08': 25, '2026-12-10T08': 31, '2026-12-10T16': 37 });
  const o = buildSiteObs({ slf: { WFJ2: hs } }).weissfluhjoch;
  assert.deepEqual(o.rideSnow.get('2026-12-10'), { fresh: 6, older: 15, during: 6 });
  assert.equal(o.rideSnow.size, 1);
  const settle = depths({ '2026-12-08T08': 30, '2026-12-09T08': 25, '2026-12-10T08': 25, '2026-12-10T16': 24 });
  assert.deepEqual(buildSiteObs({ slf: { WFJ2: settle } }).weissfluhjoch.rideSnow.get('2026-12-10'), { fresh: 0, older: 0, during: 0 });
});

test('rideSnow: summer day (UTC+2) and all months; davos uses SLF2; klosters has none; a missing depth gives no entry', () => {
  const hs = depths({ '2026-07-08T08': 0, '2026-07-09T08': 2, '2026-07-10T08': 3.5, '2026-07-10T16': 3.5 }, 2);
  const o = buildSiteObs({ slf: { SLF2: hs, '5KK0': [{ at: '2026-07-10T06:00:00Z', hs: 1, hn: 0 }] } });
  assert.deepEqual(o.davos.rideSnow.get('2026-07-10'), { fresh: 1.5, older: 2, during: 0 });
  assert.equal(o.klosters.rideSnow.size, 0);
  const miss = buildSiteObs({ slf: { PAR2: depths({ '2026-12-09T08': 25, '2026-12-10T08': 31, '2026-12-10T16': 31 }) } });
  assert.equal(miss.gotschna.rideSnow.size, 0);
});

test('sun: weissfluhjoch and davos use their own station, the five areas the mean of WFJ, DAV and ARO, with the spread', () => {
  const d = '2026-12-10';
  const sunOf = (v) => msSeries([d], (t) => ({ sun: +t.slice(11) >= 8 && +t.slice(11) <= 15 ? v : 0 }));
  const ms = { WFJ: sunOf(0.5), DAV: sunOf(0.7), ARO: sunOf(0.3) };
  const o = buildSiteObs({ ms });
  assert.equal(o.weissfluhjoch.sun.get(d), 50);
  assert.equal(o.davos.sun.get(d), 70);
  for (const id of ['gotschna', 'madrisa', 'jakobshorn', 'pischa', 'rinerhorn']) {
    assert.equal(o[id].sun.get(d), 50, id); // (50+70+30)/3
    assert.equal(o[id].sunSpread.get(d), 40, id);
  }
  assert.equal(o.klosters.sun.size, 0);
  assert.equal(o.weissfluhjoch.sunSpread.size, 0);
  assert.equal(o.davos.sunSpread.size, 0);
});

test('sun: one station missing leaves the averaged sites empty but not weissfluhjoch or davos; 7 of 8 hours is not enough', () => {
  const d = '2026-12-10';
  const sunOf = (v, skip = -1) => msSeries([d], (t) => ({ sun: +t.slice(11) >= 8 && +t.slice(11) <= 15 && +t.slice(11) !== skip ? v : (+t.slice(11) === skip ? null : 0) }));
  const o = buildSiteObs({ ms: { WFJ: sunOf(0.5), DAV: sunOf(0.7) } });
  assert.equal(o.gotschna.sun.size, 0);
  assert.equal(o.gotschna.sunSpread.size, 0);
  assert.equal(o.weissfluhjoch.sun.get(d), 50);
  assert.equal(o.davos.sun.get(d), 70);
  const gap = buildSiteObs({ ms: { WFJ: sunOf(0.5, 12), DAV: sunOf(0.7), ARO: sunOf(0.3) } });
  assert.equal(gap.weissfluhjoch.sun.size, 0);
  assert.equal(gap.gotschna.sun.size, 0);
  assert.equal(gap.davos.sun.get(d), 70);
});

test('sun: rounds to one decimal', () => {
  const ms = { WFJ: msSeries(['2026-12-10'], (t) => ({ sun: +t.slice(11) >= 8 && +t.slice(11) <= 15 ? 0.55 : 0 })) };
  assert.equal(buildSiteObs({ ms }).weissfluhjoch.sun.get('2026-12-10'), 55);
  const odd = { WFJ: msSeries(['2026-12-10'], (t) => ({ sun: +t.slice(11) === 8 ? 1 / 3 : (+t.slice(11) > 8 && +t.slice(11) <= 15 ? 0 : 0) })) };
  assert.equal(buildSiteObs({ ms: odd }).weissfluhjoch.sun.get('2026-12-10'), 4.2); // 1/3/8*100 = 4.1666
});

test('precip: snow day total (T 07:00 to T+1 06:00), all 24 hours needed; davos, klosters and weissfluhjoch only', () => {
  const dates = ['2026-12-10', '2026-12-11'];
  const mk = (f) => msSeries(dates, (t) => ({ precip: f(t) }));
  // 0.1 mm in each of the 24 hours of the snow day of the 10th, and a big value outside it
  const inDay = (t) => t >= '2026-12-10T07' && t <= '2026-12-11T06';
  const full = mk((t) => (inDay(t) ? 0.1 : 5));
  const o = buildSiteObs({ ms: { DAV: full, KLA: full, WFJ: full } });
  for (const id of ['davos', 'klosters', 'weissfluhjoch']) assert.equal(o[id].precip.get('2026-12-10'), 2.4, id);
  assert.equal(o.gotschna.precip.size, 0);
  assert.equal(o.pischa.precip.size, 0);
  const hole = mk((t) => (t === '2026-12-11T03' ? null : inDay(t) ? 0.1 : 5));
  assert.equal(buildSiteObs({ ms: { DAV: hole } }).davos.precip.has('2026-12-10'), false);
  // the 11th has no complete snow day in the data
  assert.equal(o.davos.precip.has('2026-12-11'), false);
});

test('MeteoSwiss wind stations: hours as they are, impossible values left out and counted; temperature and gust kept', () => {
  const ms = { WFJ: msSeries(['2026-12-10'], (t) => ({ temp: -3, wind: t === '2026-12-10T05' ? 10 : 12, gust: t === '2026-12-10T05' ? 300 : 20 })) };
  const w = buildSiteObs({ ms }).weissfluhjoch;
  assert.equal(w.wind.get('2026-12-10T04'), 12);
  assert.equal(w.gust.get('2026-12-10T04'), 20);
  assert.equal(w.temp.get('2026-12-10T05'), -3);
  assert.equal(w.wind.has('2026-12-10T05'), false);
  assert.equal(w.gust.has('2026-12-10T05'), false);
  assert.equal(w.leftOut.wind, 1);
  assert.equal(w.wind.size, 23);
});

test('no inputs, or empty ones: every site, empty maps, no throw, nothing is 0', () => {
  for (const o of [buildSiteObs(), buildSiteObs({}), buildSiteObs({ holfuy: null, slf: null, ms: null }), buildSiteObs({ holfuy: {}, slf: { KLO3: [] }, ms: { WFJ: { time: [] } } })]) {
    assert.deepEqual(Object.keys(o).sort(), SITES.map((s) => s.id).sort());
    for (const s of Object.values(o)) {
      for (const k of ['wind', 'gust', 'temp', 'precip', 'sun', 'sunSpread', 'snow', 'rideSnow']) {
        assert.ok(s[k] instanceof Map, k);
        assert.equal(s[k].size, 0, k);
      }
      assert.equal(s.snowBasis, null);
      assert.deepEqual(s.leftOut, { wind: 0, temp: 0, hours: 0 });
    }
  }
});

test('klosters has no wind or temperature station: empty maps even when readings exist', () => {
  const o = buildSiteObs({ holfuy: { 376: [hz('2026-12-10T09:30:00Z'), hz('2026-12-10T09:45:00Z')] } });
  assert.equal(o.klosters.wind.size, 0);
  assert.equal(o.klosters.temp.size, 0);
  assert.equal(o.gotschna.wind.size, 1);
});

test('buildSiteObs never changes its inputs', () => {
  const holfuy = deepFreeze({ 376: series(8, H / 4, () => ({ wind: 0, gust: 0, temp: 3 })) });
  const slf = deepFreeze({ KLO3: series(8, H / 2, () => ({ hs: 10, temp: 3, rswr: 500, wind: 1, gust: 2 })), '5DF0': [{ at: '2026-12-11T06:00:00Z', hs: 1, hn: 2 }] });
  const ms = deepFreeze({ WFJ: msSeries(['2026-12-10'], () => ({ sun: 0.5, precip: 0.1, wind: 5, gust: 9, temp: 1 })) });
  assert.doesNotThrow(() => buildSiteObs({ holfuy, slf, ms }));
});

test('a year of readings builds fast', () => {
  const n = 20000;
  const slf = { KLO3: series(n, H / 2, (i) => ({ hs: 40 + (i % 50), temp: Math.sin(i / 100) * 5, rswr: i % 700, wind: 5 + (i % 30), gust: 12 + (i % 30) })) };
  const holfuy = { 376: series(n, H / 4, (i) => ({ wind: 5 + (i % 30), gust: 12 + (i % 30), temp: Math.sin(i / 200) * 5 })) };
  const t = Date.now();
  const o = buildSiteObs({ slf, holfuy });
  assert.ok(Date.now() - t < 5000, `took ${Date.now() - t} ms`);
  assert.ok(o.pischa.wind.size > 100);
});

// ---------- fetchMsHours ----------
const HEAD = 'station/location;reference_timestamp;tre200h0;rre150h0;sre000h0;fu3010h0;fu3010h1;htoauths';
const PHEAD = 'station/location;reference_timestamp;rre150h0';

function fakeFetch(files, calls = []) {
  return async (url, opts = {}) => {
    calls.push({ url, opts });
    const hit = Object.entries(files).find(([k]) => url.endsWith(k));
    if (!hit) throw new Error(`unexpected url ${url}`);
    return hit[1];
  };
}
function allFiles(over = {}) {
  const smn = (c, slug) => ({
    [`/${slug}/ogd-smn_${slug}_h_now.csv`]: { status: 200, text: `${HEAD}\n${c};18.12.2026 10:00;-5.0;0.2;30;12.0;20.0;\n${c};18.12.2026 11:00;-4.0;0.0;60;14.0;22.0;\n` },
    // the recent file is a tail: its first line is cut off (it still looks like a row so the test can see it is dropped)
    [`/${slug}/ogd-smn_${slug}_h_recent.csv`]: { status: 206, text: `${c};18.12.2026 08:00;-99.0;9;60;99.0;99.0;\n${c};18.12.2026 09:00;-6.0;0.0;0;10.0;15.0;\n${c};18.12.2026 10:00;-9.0;7.0;0;1.0;2.0;\n` },
  });
  return {
    ...smn('WFJ', 'wfj'), ...smn('DAV', 'dav'), ...smn('ARO', 'aro'),
    '/kla/ogd-smn-precip_kla_h_now.csv': { status: 200, text: `${PHEAD}\nKLA;18.12.2026 10:00;1.5\n` },
    '/kla/ogd-smn-precip_kla_h_recent.csv': { status: 206, text: 'KLA;18.12.2026 07:00;77\nKLA;18.12.2026 09:00;0.4\nKLA;18.12.2026 10:00;8.8\n' },
    ...over,
  };
}

test('fetchMsHours: shape and values', async () => {
  const calls = [];
  const r = await fetchMsHours({ fetchText: fakeFetch(allFiles(), calls) });
  const w = r.WFJ;
  // 09:00Z end-of-hour -> hour 08 UTC -> 09 local; 10:00Z -> 10 local (now: -5.0, wins over -9.0); 11:00Z -> 11 local
  assert.deepEqual(w.time, ['2026-12-18T09', '2026-12-18T10', '2026-12-18T11']);
  assert.deepEqual(w.temp, [-6, -5, -4]);
  assert.deepEqual(w.precip, [0, 0.2, 0]);
  assert.deepEqual(w.sun, [0, 0.5, 1]);
  assert.deepEqual(w.wind, [10, 12, 14]);
  assert.deepEqual(w.gust, [15, 20, 22]);
  assert.ok(!w.time.includes('2026-12-18T08')); // the cut first line of the tail is gone
  assert.deepEqual(r.ARO.time, w.time);
  assert.deepEqual(r.DAV.temp, [-6, -5, -4]);
  const k = r.KLA;
  assert.deepEqual(k.time, ['2026-12-18T09', '2026-12-18T10']);
  assert.deepEqual(k.precip, [0.4, 1.5]);
  assert.deepEqual(k.temp, [null, null]);
});

test('fetchMsHours: asks for the last 150000 bytes of the recent file, the precip collection for KLA, and nothing else', async () => {
  const calls = [];
  await fetchMsHours({ fetchText: fakeFetch(allFiles(), calls) });
  assert.equal(calls.length, 8);
  const rec = calls.filter((c) => c.url.endsWith('_h_recent.csv'));
  assert.equal(rec.length, 4);
  for (const c of rec) assert.equal(c.opts.headers.Range, 'bytes=-150000');
  assert.ok(calls.some((c) => c.url === 'https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn-precip/kla/ogd-smn-precip_kla_h_now.csv'));
  assert.ok(calls.some((c) => c.url === 'https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/aro/ogd-smn_aro_h_recent.csv'));
});

test('fetchMsHours: a full (200) recent file is used as it is', async () => {
  const files = allFiles({ '/wfj/ogd-smn_wfj_h_recent.csv': { status: 200, text: `${HEAD}\nWFJ;18.12.2026 08:00;-7.0;0.0;0;3.0;4.0;\n` } });
  const r = await fetchMsHours({ fetchText: fakeFetch(files) });
  assert.ok(r.WFJ.time.includes('2026-12-18T08')); // nothing dropped
});

test('fetchMsHours: the KLA now file failing, or any one station, throws', async () => {
  await assert.rejects(fetchMsHours({ fetchText: fakeFetch(allFiles({ '/kla/ogd-smn-precip_kla_h_now.csv': { status: 404, text: '' } })) }));
  await assert.rejects(fetchMsHours({ fetchText: fakeFetch(allFiles({ '/aro/ogd-smn_aro_h_recent.csv': { status: 500, text: '' } })) }));
  await assert.rejects(fetchMsHours({ fetchText: fakeFetch(allFiles({ '/dav/ogd-smn_dav_h_now.csv': { status: 503, text: '' } })) }));
});

test('a night without readings (Holfuy) is not a frozen or stuck sensor', () => {
  const at = (d, h, m) => `2026-12-${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
  const calm = [at(19, 15, 30), at(19, 15, 45), at(20, 6, 0), at(20, 6, 15)].map((x) => ({ at: x, wind: 0, gust: 0, temp: -5 }));
  const r = cleanReadings(calm, 'holfuy');
  assert.deepEqual(r.leftOut, { wind: 0, temp: 0 });
  assert.deepEqual(r.list, calm);
});
