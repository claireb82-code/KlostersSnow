import test from 'node:test';
import assert from 'node:assert/strict';
import { rate, lerp, RIDE_VERSION, RIDE_INPUTS } from '../lib/ride.mjs';
import { updateAccuracy, emptyLog, wantsHistory } from '../lib/accuracy.mjs';

const base = { fresh: 0, older: 0, during: 0, sun: 0.9, hi: -3, wind: 5, gust: 12 };
const score = (o) => rate({ ...base, ...o }).score;

/** Largest change in score between neighbouring steps of one input, over a spread of other conditions. */
function maxStep(field, from, to, step, others) {
  let worst = 0;
  for (const o of others) {
    let prev = null;
    for (let x = from; x <= to + 1e-9; x += step) {
      const s = score({ ...o, [field]: x });
      if (prev != null) worst = Math.max(worst, Math.abs(s - prev));
      prev = s;
    }
  }
  return worst;
}
const weather = [
  base,
  { ...base, fresh: 8, older: 2 },
  { ...base, fresh: 20, older: 8, sun: 0.8, hi: -6 },
  { ...base, sun: 0.3, fresh: 3, during: 2 },
  { ...base, hi: 5, sun: 0.7 },
];

test('lerp runs through its points and holds flat beyond them', () => {
  const pts = [[0, 0], [10, 100]];
  assert.equal(lerp(-5, pts), 0); assert.equal(lerp(5, pts), 50); assert.equal(lerp(99, pts), 100);
});

test('the score is continuous: small changes in the weather never move it by much', () => {
  // version 1 jumped by 15 points at 60% sun, 25 km/h wind and 40 km/h gusts; sun now also eases the wind rules in smoothly
  assert.ok(maxStep('sun', 0, 1, 0.01, weather) <= 2.5, 'sun');
  assert.ok(maxStep('wind', 0, 50, 0.1, weather.map((w) => ({ ...w, gust: 12 }))) <= 1.5, 'wind');
  assert.ok(maxStep('gust', 0, 80, 0.1, weather) <= 1.5, 'gust');
  assert.ok(maxStep('during', 0, 20, 0.1, weather) <= 2.5, 'snow falling while riding');
  assert.ok(maxStep('fresh', 0, 25, 0.1, weather) <= 1.5, 'fresh snow');
  assert.ok(maxStep('hi', -10, 12, 0.1, weather) <= 1, 'temperature');
});

test('the old cliffs are gone', () => {
  const powder = { fresh: 8, older: 0, hi: -4, wind: 8, gust: 20 };
  assert.ok(Math.abs(score({ ...powder, sun: 0.61 }) - score({ ...powder, sun: 0.59 })) <= 2);
  const great = { fresh: 20, older: 5, sun: 0.8, hi: -6, gust: 35 };
  assert.ok(Math.abs(score({ ...great, wind: 25 }) - score({ ...great, wind: 24.9 })) <= 1);
  assert.ok(Math.abs(score({ gust: 40 }) - score({ gust: 39 })) <= 2);
});

test('windy, storm and high-wind days are never rated 60 or more', () => {
  let n = 0;
  for (const fresh of [0, 5, 15, 30]) for (const hi of [-8, 0]) {
    // on a grey day (sun 40% or less) moderate wind is not excused: 25 km/h, 40 km/h gusts
    for (const sun of [0.2, 0.4]) {
      for (const wind of [25, 30, 50]) { assert.ok(score({ fresh, older: 10, sun, hi, wind }) <= 59, `grey, wind ${wind}`); n++; }
      for (const gust of [40, 55, 80]) { assert.ok(score({ fresh, older: 10, sun, hi, gust }) <= 59, `grey, gust ${gust}`); n++; }
    }
    // whatever the sun, high wind and storms are held down
    for (const sun of [0.2, 0.6, 1]) {
      for (const wind of [38, 45, 60]) { assert.ok(score({ fresh, older: 10, sun, hi, wind }) <= 59, `wind ${wind}`); n++; }
      for (const gust of [54, 65, 90]) { assert.ok(score({ fresh, older: 10, sun, hi, gust }) <= 59, `gust ${gust}`); n++; }
      for (const during of [10, 14, 25]) { assert.ok(score({ fresh, older: 10, sun, hi, during }) <= 59, `during ${during}`); n++; }
    }
  }
  assert.ok(n > 150);
  assert.ok(score({ fresh: 20, older: 5, sun: 1, hi: -6, wind: 55, gust: 85 }) <= 30); // a gale is poor even in full sun
  assert.equal(rate({ ...base, sun: 0.3, fresh: 20, older: 5, wind: 30, gust: 45 }).type, 'Windy day');
});

test('moderate wind is tolerated on a sunny day, not on a grey one, and still costs something', () => {
  const powder = { fresh: 8, older: 3, hi: -4 };
  const calm = score({ ...powder, sun: 0.9, wind: 6, gust: 12 });
  const sunnyBreezy = score({ ...powder, sun: 0.9, wind: 25, gust: 43 });
  const greyBreezy = score({ ...powder, sun: 0.1, wind: 25, gust: 43 });
  assert.ok(sunnyBreezy >= 75, `sunny 25 km/h scored ${sunnyBreezy}`);          // still a good day
  assert.ok(sunnyBreezy <= calm - 5, 'a breeze on a sunny day costs something'); // but not as good as calm
  assert.ok(greyBreezy <= 59 && sunnyBreezy - greyBreezy >= 30, 'grey 25 km/h is held down and far below the sunny day');
  assert.ok(score({ ...powder, sun: 0.9, wind: 30, gust: 51 }) >= 60); // 30 km/h in the sun is still tolerable
  assert.equal(score({ ...powder, sun: 0.9, wind: 15, gust: 26 }), score({ ...powder, sun: 0.9, wind: 5, gust: 12 })); // light wind is free
});

test('sun stops excusing wind as it gets strong', () => {
  const powder = { fresh: 8, older: 3, hi: -4 };
  for (const [wind, gust] of [[40, 68], [45, 77]]) {
    assert.ok(score({ ...powder, sun: 1, wind, gust }) <= 40, `${wind} km/h in full sun`);
  }
  // at 40 km/h the penalty is the same on a sunny and a grey day, so the gap is just the sun term (but the grey day is also capped lower)
  assert.ok(score({ ...powder, sun: 1, wind: 40, gust: 68 }) > score({ ...powder, sun: 0.1, wind: 40, gust: 68 }));
});

test('"Windy day" needs more wind when the sun is out', () => {
  const t = (o) => rate({ ...base, ...o }).type;
  assert.equal(t({ sun: 0.2, wind: 26, gust: 35 }), 'Windy day');
  assert.notEqual(t({ sun: 0.9, wind: 26, gust: 35 }), 'Windy day');
  assert.equal(t({ sun: 0.9, wind: 39, gust: 50 }), 'Windy day');
  assert.equal(t({ sun: 0.9, wind: 20, gust: 56 }), 'Windy day');
});

test('more wind, stronger gusts or heavier snow while riding never raise the score', () => {
  for (const w of weather) {
    let prev = Infinity;
    for (let wind = 0; wind <= 60; wind += 0.5) { const s = score({ ...w, wind }); assert.ok(s <= prev, `wind ${wind}`); prev = s; }
    prev = Infinity;
    for (let gust = 0; gust <= 90; gust += 0.5) { const s = score({ ...w, gust }); assert.ok(s <= prev, `gust ${gust}`); prev = s; }
    prev = Infinity;
    for (let during = 4; during <= 30; during += 0.5) { const s = score({ ...w, during }); assert.ok(s <= prev, `during ${during}`); prev = s; }
  }
});

test('a gale scores low and good conditions are unchanged where the old rule had no cliff', () => {
  assert.ok(score({ wind: 50, gust: 75 }) < 40);
  assert.ok(score({ sun: 1, wind: 50, gust: 75 }) <= 30);
  assert.equal(score({ sun: 1, hi: -5, wind: 4, gust: 12 }), 68); // same as version 1
  assert.equal(score({ sun: 1, hi: 6, wind: 4, gust: 12 }), 62);
  assert.equal(score({ sun: 0.2, hi: -4, wind: 5, gust: 10 }), 39);
  assert.equal(rate({ ...base, fresh: 20, older: 5, wind: 30, gust: 45 }).capped, true); // a great powder day, held down by the wind
  assert.equal(rate({ ...base, wind: 30, gust: 45 }).capped, false); // a plain day was already below the cap
  assert.equal(rate({ ...base, fresh: 10, older: 3, wind: 6, gust: 15 }).capped, false); // reaching 100 is not a cap
});

const day = (over = {}) => ({ date: '2026-12-08', tmax_c: -4, tmin_c: -9, precip_mm: 2, snow_cm: 3, sun_pct: 60, wind_kmh: 8, gust_kmh: 20,
  ride: { score: 70, type: 'Bluebird powder', fresh_cm: 6, older_cm: 1, during_cm: 0, in: { fresh: 6, older: 1, during: 0, sun: 0.6, hi: -4, wind: 8, gust: 20, w: RIDE_INPUTS } }, ...over });
const src = (days) => ({ id: 'a', label: 'a', elevation_m: 2286, basis: { snow: 'model snowfall' }, days });

test('saved forecasts carry the formula version and what the rating came from', () => {
  const acc = updateAccuracy(emptyLog(), { sources: [src([day()])], stations: {}, observations: {}, today: '2026-12-07', nowIso: 'n' });
  const fc = acc.rows[0].fc;
  assert.equal(fc.ride_v, RIDE_VERSION);
  assert.deepEqual(fc.ride_in, { fresh: 6, older: 1, during: 0, sun: 0.6, hi: -4, wind: 8, gust: 20, w: RIDE_INPUTS });
});

test('after a formula change, saved forecasts are re-rated from their inputs; ones without inputs are set aside', () => {
  const acc = updateAccuracy(emptyLog(), { sources: [src([day({ date: '2026-12-08' }), day({ date: '2026-12-10' })])], stations: {}, observations: {}, today: '2026-12-07', nowIso: 'n' });
  const [a, b] = acc.rows;
  // pretend both were saved by version 1: one with inputs kept, one without (like the first rows saved on 7 Dec)
  a.fc.ride_v = 1; a.fc.ride_score = 12;
  b.fc.ride_v = undefined; delete b.fc.ride_in; b.fc.ride_score = 66; b.fc.ride_type = 'Bluebird';
  const again = updateAccuracy(acc, { sources: [], stations: {}, observations: {}, today: '2026-12-07', nowIso: 'n2' });
  const ra = again.rows.find((r) => r.id === a.id), rb = again.rows.find((r) => r.id === b.id);
  assert.equal(ra.fc.ride_v, RIDE_VERSION);
  assert.equal(ra.fc.ride_score, rate(ra.fc.ride_in).score); // re-rated, not the stale 12
  assert.equal(rb.fc.ride_score, null); assert.equal(rb.fc.ride_type, null);
  assert.deepEqual(rb.fc.ride_legacy, { score: 66, type: 'Bluebird', v: 1 });
  assert.equal(rb.fc.tmax_c, -4); // the other forecast numbers are untouched
});

// ---------- morning and afternoon ----------
import { ratePart, addRide, PARTS } from '../lib/ride.mjs';
import { seriesFromMap, dailyRows } from '../lib/series.mjs';

/** Three local days of hourly data (9-11 Dec); `f(date, hour)` gives the hour's values. */
function hourly(f) {
  const m = new Map();
  for (const date of ['2026-12-09', '2026-12-10', '2026-12-11']) for (let h = 0; h < 24; h++) m.set(`${date}T${String(h).padStart(2, '0')}`, f(date, h));
  return seriesFromMap(m);
}
const calmSunny = { temp: -5, precip: 0, snow: 0, sun: 1, wind: 5, gust: 12 };

test('a sunny calm morning and a grey windy afternoon: the morning scores higher', () => {
  const s = hourly((d, h) => (d === '2026-12-10' && h >= 12 ? { ...calmSunny, sun: 0.1, wind: 32, gust: 58 } : calmSunny));
  const am = ratePart(s, '2026-12-10', PARTS.am), pm = ratePart(s, '2026-12-10', PARTS.pm);
  assert.ok(am.score >= pm.score + 30, `am ${am.score} pm ${pm.score}`);
  assert.equal(am.sun_pct, 100); assert.equal(pm.sun_pct, 10); assert.equal(pm.windy, true);
});

test('an unchanging day scores the same in both parts', () => {
  const s = hourly(() => calmSunny);
  assert.equal(ratePart(s, '2026-12-10', PARTS.am).score, ratePart(s, '2026-12-10', PARTS.pm).score);
});

test('snow falling in a part is judged like a day of it, and snow already down counts for both parts', () => {
  // 3 cm falls 12:00-16:00 only: scaled to a full day that is 6.75 cm of snow while riding
  const s = hourly((d, h) => (d === '2026-12-10' && h >= 12 && h < 16 ? { ...calmSunny, snow: 0.75, sun: 0.2 } : calmSunny));
  const am = ratePart(s, '2026-12-10', PARTS.am), pm = ratePart(s, '2026-12-10', PARTS.pm);
  assert.equal(pm.during_cm, 3); assert.equal(am.during_cm, 0);
  assert.ok(pm.score < am.score);
});

test('a source that does not cover a part gets no score for it, and the day row carries both parts', () => {
  const m = new Map();
  for (const date of ['2026-12-09', '2026-12-10']) for (let h = 0; h < 24; h++) if (!(date === '2026-12-10' && h >= 13)) m.set(`${date}T${String(h).padStart(2, '0')}`, calmSunny);
  const s = seriesFromMap(m);
  assert.equal(ratePart(s, '2026-12-10', PARTS.pm), null);
  assert.ok(ratePart(s, '2026-12-10', PARTS.am));
  const rows = addRide(s, dailyRows(s));
  const d = rows.find((r) => r.date === '2026-12-10');
  assert.ok(d.ride.parts.am && d.ride.parts.pm === null);
});

// ---------- the day is judged on 08:00 to 16:00 ----------
test('the day ignores a mild night and a warm evening: the high is that of 08:00 to 16:00', () => {
  const cold = hourly(() => calmSunny);
  const warmNights = hourly((d, h) => (h < 8 || h >= 16 ? { ...calmSunny, temp: 12 } : calmSunny));
  const a = addRide(cold, dailyRows(cold)).find((r) => r.date === '2026-12-10'), b = addRide(warmNights, dailyRows(warmNights)).find((r) => r.date === '2026-12-10');
  assert.equal(b.tmax_c, 12); // the plain daily high still shows the warm hours
  assert.equal(b.ride.tmax_c, -5); // the rating's own high does not
  assert.equal(b.ride.score, a.ride.score);
});

test('sun and wind outside 08:00 to 16:00 do not count towards the day', () => {
  const s = hourly((d, h) => (h < 8 || h >= 16 ? { ...calmSunny, sun: 0, wind: 45, gust: 70 } : calmSunny));
  const r = addRide(s, dailyRows(s)).find((x) => x.date === '2026-12-10').ride;
  assert.equal(r.sun_pct, 100); assert.equal(r.wind_kmh, 5); assert.equal(r.windy, false);
});

test('snow that falls before 08:00 is snow already down, snow from 08:00 to 16:00 is falling while you ride, and nothing is counted twice', () => {
  const s = hourly((d, h) => (d === '2026-12-10' && h >= 4 && h < 12 ? { ...calmSunny, snow: 1 } : calmSunny)); // 4 cm before 08:00, 4 cm from 08:00 to 12:00
  const r = addRide(s, dailyRows(s)).find((x) => x.date === '2026-12-10').ride;
  assert.equal(r.fresh_cm, 4); assert.equal(r.during_cm, 4); assert.equal(r.in.during, 4.5); // 8 hours scaled to a 9-hour riding day
  assert.equal(r.in.w, RIDE_INPUTS);
});

test('the day score is the morning and afternoon windows put together', () => {
  const s = hourly(() => calmSunny);
  const r = addRide(s, dailyRows(s)).find((x) => x.date === '2026-12-10').ride;
  assert.equal(r.score, r.parts.am.score); assert.equal(r.score, r.parts.pm.score);
});

test('saved inputs taken from other hours (before version 4) are set aside, not re-rated', () => {
  const acc = updateAccuracy(emptyLog(), { sources: [src([day()])], stations: {}, observations: {}, today: '2026-12-07', nowIso: 'n' });
  const row = acc.rows[0];
  delete row.fc.ride_in.w; row.fc.ride_v = 3; row.fc.ride_score = 55; row.fc.ride_type = 'Bluebird';
  const again = updateAccuracy(acc, { sources: [], stations: {}, observations: {}, today: '2026-12-07', nowIso: 'n2' });
  const r = again.rows.find((x) => x.id === row.id);
  assert.equal(r.fc.ride_score, null); assert.deepEqual(r.fc.ride_legacy, { score: 55, type: 'Bluebird', v: 3 }); assert.equal(r.fc.ride_v, RIDE_VERSION);
});

test('a history rebuilt with other hours is dropped and fetched again', () => {
  const log = emptyLog();
  log.backfill = { openmeteo: '2026-12-07T20:33:09Z', rows: 1 }; // no ride_inputs: built with the old window
  log.rows.push({ id: 'x-bf', backfill: true, target_date: '2026-12-01', status: 'scored', fc: { ride_score: 50 }, obs: null });
  assert.equal(wantsHistory(log), true);
  const acc = updateAccuracy(log, { sources: [], stations: {}, observations: {}, history: null, today: '2026-12-08', nowIso: 'n' });
  assert.equal(acc.rows.filter((r) => r.backfill).length, 0);
  assert.equal(wantsHistory(acc), true);
  assert.equal(wantsHistory({ backfill: { openmeteo: 'x', ride_inputs: RIDE_INPUTS } }), false);
});

test('a bluebird day needs 80% sun', () => {
  const base = { fresh: 8, older: 4, during: 0, hi: -5, wind: 5, gust: 12 };
  assert.equal(rate({ ...base, sun: 0.7 }).type, 'Powder day (cloudy)');
  assert.equal(rate({ ...base, sun: 0.8 }).type, 'Bluebird powder');
  assert.equal(rate({ fresh: 0, older: 0, during: 0, hi: -5, wind: 5, gust: 12, sun: 0.7 }).type, 'Mixed light');
  assert.equal(rate({ fresh: 0, older: 0, during: 0, hi: -5, wind: 5, gust: 12, sun: 0.8 }).type, 'Bluebird');
  // the bonus eases in between 60% and 80% sun
  const s = (sun) => rate({ ...base, sun }).score;
  assert.ok(s(0.6) < s(0.7) && s(0.7) < s(0.8));
});

test('a cloudy day is capped at 65, and the cap lifts between 40% and 60% sun', () => {
  const deep = { fresh: 19, older: 32, during: 0, hi: -8, wind: 5, gust: 12 };
  assert.equal(rate({ ...deep, sun: 0 }).score, 65);
  assert.equal(rate({ ...deep, sun: 0.4 }).score, 65);
  assert.ok(rate({ ...deep, sun: 0.5 }).score > 65 && rate({ ...deep, sun: 0.5 }).score < 100);
  assert.equal(rate({ ...deep, sun: 0.9 }).score, 100);
  assert.equal(rate({ ...deep, sun: 0 }).capped, false); // `capped` stays for wind and heavy snow
  assert.equal(rate({ fresh: 2, older: 0, during: 0, hi: -8, wind: 5, gust: 12, sun: 0 }).score < 65, true); // a poor grey day is unaffected
});
