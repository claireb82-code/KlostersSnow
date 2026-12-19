// Ride-day score for a source's day: the riding-hours window, the inputs and the morning/afternoon parts. The scoring maths itself
// (rate(), lerp(), RIDE_VERSION and the history of the formula) is in public/ride-core.mjs, shared with the browser.
import { rate, lerp, RIDE_VERSION, GOOD, MIXED, band } from '../public/ride-core.mjs';
import { windowSum } from './series.mjs';
import { addDays, at } from './time.mjs';
import { feelsOver } from './feels.mjs';

export { rate, lerp, RIDE_VERSION, GOOD, MIXED, band };

/** The day's own riding window, and the version of the numbers saved as `ride_in` (a change of window makes saved inputs unusable). */
export const DAY_WINDOW = [8, 16];
export const RIDE_INPUTS = 4;
const r1 = (v) => Math.round(v * 10) / 10;

// Morning and afternoon, scored separately so the page can say which part of the day looks better (Zurich local hours).
export const PARTS = { am: [8, 12], pm: [12, 16] };
const PART_HOURS = 9; // the formula's snow-while-riding scale is for a 9-hour riding day; snow falling in a shorter window is scaled to that

const num = (a) => a.filter((v) => v != null && !Number.isNaN(v));
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/**
 * The score worked out on the hours h0 to h1 of a day. Snow on the ground is what had fallen in the 24 h and the 24 h before
 * that up to h0; snow falling during the window is scaled up to a full 9-hour riding day (the formula was set for that), so
 * 4 hours of heavy snow is judged like a day of it. Sun, wind, gusts and the high are those of the window's own hours.
 * `need` is how many of the window's hours must have readings (default: all but one). Returns null when the source does not cover it.
 */
export function rateWindow(s, date, [h0, h1], need = h1 - h0 - 1) {
  const idx = [];
  s.time.forEach((t, i) => { if (t.slice(0, 10) === date && +t.slice(11, 13) >= h0 && +t.slice(11, 13) < h1) idx.push(i); });
  const pick = (f) => num(idx.map((i) => s[f][i]));
  const sun = pick('sun'), wind = pick('wind'), gust = pick('gust'), temp = pick('temp');
  if (sun.length < need || temp.length < need) return null;
  const prev = addDays(date, -1), prev2 = addDays(date, -2);
  const fresh = windowSum(s, 'snow', at(prev, h0), at(date, h0));
  const older = windowSum(s, 'snow', at(prev2, h0), at(prev, h0));
  const during = windowSum(s, 'snow', at(date, h0), at(date, h1));
  if (fresh.n === 0 && during.n === 0) return null;
  const sunF = avg(sun), hi = Math.max(...temp);
  const w = wind.length >= need ? avg(wind) : null, g = gust.length >= need ? Math.max(...gust) : null;
  const inputs = { fresh: fresh.total, older: older.total, during: during.total * (PART_HOURS / (h1 - h0)), sun: sunF, hi, wind: w, gust: g };
  const out = rate(inputs);
  const fl = feelsOver(idx.map((i) => s.temp[i]), idx.map((i) => s.wind[i]), need); // feels-like: not part of the score
  return {
    ...out, feels_c: fl ? r1(fl.avg) : null, feels_min_c: fl ? r1(fl.min) : null, sun_pct: Math.round(sunF * 100), wind_kmh: w == null ? null : r1(w), gust_kmh: g == null ? null : r1(g), tmax_c: r1(hi),
    fresh_cm: r1(fresh.total), older_cm: r1(older.total), during_cm: r1(during.total),
    // the look-back windows start the day before and may run past the first hours we hold
    partial: fresh.partial || older.partial,
    in: { ...inputs, w: RIDE_INPUTS },
  };
}

/** The morning or afternoon on its own (the score and what it was worked out from). */
export function ratePart(s, date, hours) {
  const r = rateWindow(s, date, hours);
  if (!r) return null;
  const { score, type, windy, capped, sun_pct, wind_kmh, gust_kmh, tmax_c, during_cm, partial } = r;
  return { score, type, windy, capped, sun_pct, wind_kmh, gust_kmh, tmax_c, during_cm, partial };
}

/** Add a `ride` object to each daily row of a source: the day judged on 08:00 to 16:00 (at least 4 of those hours must have readings). */
export function addRide(s, rows) {
  for (const row of rows) {
    const r = rateWindow(s, row.date, DAY_WINDOW, 4);
    if (!r) { row.ride = null; continue; }
    row.ride = { ...r, parts: { am: ratePart(s, row.date, PARTS.am), pm: ratePart(s, row.date, PARTS.pm) } };
  }
  return rows;
}
