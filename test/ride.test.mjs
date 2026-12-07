import test from 'node:test';
import assert from 'node:assert/strict';
import { rate, lerp, RIDE_VERSION } from '../lib/ride.mjs';
import { updateAccuracy, emptyLog } from '../lib/accuracy.mjs';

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
  // version 1 jumped by 15 points at 60% sun, 25 km/h wind and 40 km/h gusts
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

test('a windy day or a storm day is never rated 60 or more', () => {
  let n = 0;
  for (const fresh of [0, 5, 15, 30]) for (const sun of [0.2, 0.6, 1]) for (const hi of [-8, 0]) {
    for (const wind of [25, 30, 50]) { assert.ok(score({ fresh, older: 10, sun, hi, wind }) <= 59, `wind ${wind}`); n++; }
    for (const gust of [40, 55, 80]) { assert.ok(score({ fresh, older: 10, sun, hi, gust }) <= 59, `gust ${gust}`); n++; }
    for (const during of [10, 14, 25]) { assert.ok(score({ fresh, older: 10, sun, hi, during }) <= 59, `during ${during}`); n++; }
  }
  assert.ok(n > 100);
  assert.equal(rate({ ...base, fresh: 20, older: 5, wind: 30, gust: 45 }).type, 'Windy day');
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
  assert.equal(score({ sun: 1, hi: -5, wind: 4, gust: 12 }), 68); // same as version 1
  assert.equal(score({ sun: 1, hi: 6, wind: 4, gust: 12 }), 62);
  assert.equal(score({ sun: 0.2, hi: -4, wind: 5, gust: 10 }), 39);
  assert.equal(rate({ ...base, fresh: 20, older: 5, wind: 30, gust: 45 }).capped, true); // a great powder day, held down by the wind
  assert.equal(rate({ ...base, wind: 30, gust: 45 }).capped, false); // a plain day was already below the cap
  assert.equal(rate({ ...base, fresh: 10, older: 3, wind: 6, gust: 15 }).capped, false); // reaching 100 is not a cap
});

const day = (over = {}) => ({ date: '2026-12-08', tmax_c: -4, tmin_c: -9, precip_mm: 2, snow_cm: 3, sun_pct: 60, wind_kmh: 8, gust_kmh: 20,
  ride: { score: 70, type: 'Bluebird powder', fresh_cm: 6, older_cm: 1, during_cm: 0 }, ...over });
const src = (days) => ({ id: 'a', label: 'a', elevation_m: 2286, basis: { snow: 'model snowfall' }, days });

test('saved forecasts carry the formula version and what the rating came from', () => {
  const acc = updateAccuracy(emptyLog(), { sources: [src([day()])], stations: {}, observations: {}, today: '2026-12-07', nowIso: 'n' });
  const fc = acc.rows[0].fc;
  assert.equal(fc.ride_v, RIDE_VERSION);
  assert.deepEqual(fc.ride_in, { fresh: 6, older: 1, during: 0, sun: 0.6, hi: -4, wind: 8, gust: 20 });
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
