import test from 'node:test';
import assert from 'node:assert/strict';
import { windChill, feelsOver } from '../lib/feels.mjs';
import { rateWindow } from '../lib/ride.mjs';

test('wind chill follows the standard table', () => {
  assert.ok(Math.abs(windChill(-10, 20) - -17.9) < 0.1); // the published chart gives -18; 0 °C at 30 km/h -7 and -20 °C at 40 km/h -34
  assert.ok(Math.abs(windChill(0, 30) - -6.5) < 0.1);
  assert.ok(Math.abs(windChill(-20, 40) - -34.1) < 0.1);
});

test('no wind chill when it is mild or the air is still', () => {
  assert.equal(windChill(12, 30), 12);
  assert.equal(windChill(-8, 4), -8);
  assert.equal(windChill(-8, 4.8), -8);
  assert.equal(windChill(null, 20), null);
  assert.equal(windChill(-8, null), -8);
});

test('wind makes it feel colder, never warmer', () => {
  for (let t = -25; t <= 10; t += 5) for (let v = 5; v <= 80; v += 5) assert.ok(windChill(t, v) <= t + 1e-9);
  assert.ok(windChill(-10, 40) < windChill(-10, 10));
});

test('feels-like over some hours: average and coldest', () => {
  const r = feelsOver([-10, -10, 0], [20, 40, 3], 3);
  assert.ok(r.min < r.avg && r.avg < 0);
  assert.equal(feelsOver([-10, null], [20, 20], 2), null); // an hour needs both temperature and wind
  assert.ok(feelsOver([-10, null], [20, 20], 1));
});

test('the ride result carries feels-like for the riding hours, and is null without wind', () => {
  const mk = (wind) => {
    const time = [], temp = [], w = [], sun = [], snow = [];
    for (const d of ['2026-12-11', '2026-12-12']) for (let h = 0; h < 24; h++) { time.push(`${d}T${String(h).padStart(2, '0')}`); temp.push(-8); w.push(wind); sun.push(0.5); snow.push(0); }
    return { time, temp, wind: w, gust: w.map(() => 20), sun, snow, precip: snow, freeze: snow };
  };
  const r = rateWindow(mk(25), '2026-12-12', [8, 16]);
  assert.ok(r.feels_c < -8 && r.feels_min_c <= r.feels_c);
  assert.equal(r.tmax_c, -8);
  const calm = rateWindow(mk(2), '2026-12-12', [8, 16]);
  assert.equal(calm.feels_c, -8);
  const none = rateWindow(mk(null), '2026-12-12', [8, 16]);
  assert.equal(none.feels_c, null);
});
