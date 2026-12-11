// Ride-day score (0-100) and type of day. Ported from the old dashboard's "rideplan"
// calc (see README "Ride-day score"). The inputs are the same ideas, but each source is scored
// on its own numbers: there is no master forecast.
//
// Version 2 (7 Dec 2026): the score is continuous. In version 1 a small change in the weather could move the score by
// 15 points (sun 59% against 61%, wind 24 against 25 km/h, gusts 39 against 40 km/h), which made sources disagree
// far more than their forecasts did. Now every term ramps gradually, wind and heavy snow take off more the stronger
// they are, and a windy or stormy day can never be rated 60 or more (a cap that also eases in, so it is no cliff).
//
// Version 3 (8 Dec 2026): wind depends on the sun. Light wind costs nothing; moderate wind is forgiven in part on a
// sunny day (half the penalty, and the "never good" cap moves up from 25 to about 38 km/h) but not on a grey one; high
// wind (about 40 km/h and above, gusts 55 and above) is bad whatever the sun, with a harder penalty and a low cap.
import { windowSum } from './series.mjs';
import { addDays, at } from './time.mjs';
import { feelsOver } from './feels.mjs';

// Version 4 (8 Dec 2026): the whole day is judged on the riding hours only, 08:00 to 16:00: sun, wind, gusts, the high and the
// snow falling are those of those hours (a mild night or a late-evening warm-up no longer counts), and the snow already down is
// what fell in the 24 h and the 24 h before that up to 08:00 (not 12:00, which counted a snowy morning twice).
// Version 5 (9 Dec 2026): a bluebird day needs 80% sun, not 60% (blue skies, no clouds): the "Bluebird" and "Bluebird powder" types
// start at 80%, and the bluebird powder bonus eases in between 60% and 80% sun instead of 40% and 60%. The inputs are unchanged, so
// saved rows are re-rated (RIDE_INPUTS stays 4).
// Version 6 (9 Dec 2026): a cloudy day is never better than 65, however much snow there is: the score is capped at 65 up to 40% sun,
// and the cap eases up to 100 at 60% sun (no cliff). Inputs are unchanged, so saved rows are re-rated.
export const RIDE_VERSION = 6;
/** The day's own riding window, and the version of the numbers saved as `ride_in` (a change of window makes saved inputs unusable). */
export const DAY_WINDOW = [8, 16];
export const RIDE_INPUTS = 4;

const r1 = (v) => Math.round(v * 10) / 10;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
/** 0 at or below a, 1 at or above b, a straight line between. */
const ramp = (x, a, b) => clamp((x - a) / (b - a), 0, 1);
/** Piecewise-linear lookup through [x, y] points, held flat beyond the first and last point. */
export function lerp(x, pts) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0); }
  }
  return pts[pts.length - 1][1];
}

// Points taken off for wind (km/h average, and gusts), before any forgiveness for sun: nothing up to 20 (gusts 32), 18 at 25
// (gusts 40), 38 at 40 (gusts 55), 60 at 55 (gusts 75).
const WIND_OFF = [[20, 0], [25, 18], [40, 38], [55, 60]];
const GUST_OFF = [[32, 0], [40, 18], [55, 38], [75, 60]];
// Sun forgives up to half of the moderate-wind penalty (full at 80% sun, none at 40% and below). The forgiveness fades out
// between 30 and 40 km/h of wind (gusts 45 to 58), so high wind is never excused.
const SUN_FORGIVES = 0.5;
// Snow falling while you ride (cm, as a 9-hour riding day): a little is welcome (+6), heavy snow costs visibility (-12 at 10 cm, as before, more beyond).
const DURING_PTS = [[0, 0], [1, 6], [4, 6], [10, -12], [20, -30]];
// The highest score a day can have. Wind: 100 in moderate conditions, easing to 59 (never "good") at the wind that the type
// of day calls "Windy day", then to 30 at gale force. The "windy" and "full 100" points move up with the sun (s = 0 grey, 1 sunny):
// average wind 20 + 10 s to 25 + 13 s km/h, gusts 32 + 12 s to 40 + 14 s km/h. Heavy snow while riding is capped the same way.
const windCap = (wind, s) => lerp(wind, [[20 + 10 * s, 100], [25 + 13 * s, 59], [50, 30]]);
const gustCap = (gust, s) => lerp(gust, [[32 + 12 * s, 100], [40 + 14 * s, 59], [75, 30]]);
const STORM_CAP = [[6, 100], [10, 59]];
// Sun (0-1) against the highest score: a grey day tops out at 65 however much snow fell; the cap lifts between 40% and 60% sun.
const CLOUD_CAP = [[0.4, 65], [0.6, 100]];

export function rate({ fresh, older, during, sun, hi, wind, gust }) {
  const recent = fresh + older;
  const sunny = ramp(sun, 0.4, 0.8); // how much sun excuses moderate wind
  const windy = (wind != null && wind >= 25 + 13 * sunny) || (gust != null && gust >= 40 + 14 * sunny);
  const calm = wind != null && wind <= 5 && (gust == null || gust <= 10);
  let type;
  if (windy) type = 'Windy day';
  else if (during >= 10) type = 'Storm day';
  else if (recent >= 5 && sun >= 0.8 && during < 1) type = 'Bluebird powder';
  else if (fresh >= 5) type = 'Powder day (cloudy)';
  else if (during >= 1) type = 'Snowy day';
  else if (sun >= 0.8 && hi <= 2) type = 'Bluebird';
  else if (hi >= 3) type = 'Mild and soft';
  else if (sun < 0.4) type = 'Grey day';
  else type = 'Mixed light';

  // Bluebird powder bonus: full (14) at 80% sun, 5 cm of recent snow and next to no snow falling; fading out below that.
  const bluebird = 14 * ramp(sun, 0.6, 0.8) * ramp(recent, 2.5, 5) * (1 - ramp(during, 0.5, 2));
  const windOff = Math.max(
    wind == null ? 0 : lerp(wind, WIND_OFF) * (1 - SUN_FORGIVES * sunny * (1 - ramp(wind, 30, 40))),
    gust == null ? 0 : lerp(gust, GUST_OFF) * (1 - SUN_FORGIVES * sunny * (1 - ramp(gust, 45, 58))),
  );
  let score = 50
    + Math.min(fresh, 15) * 2
    + Math.min(older, 10)
    + (sun - 0.5) * 36
    + lerp(during, DURING_PTS)
    + bluebird
    - windOff
    - (hi > 3 ? (hi - 3) * 2 : 0);
  const cap = Math.min(wind == null ? 100 : windCap(wind, sunny), gust == null ? 100 : gustCap(gust, sunny), lerp(during, STORM_CAP));
  const capped = cap < 100 && score > cap; // held down by wind or heavy snow (not just reaching the ordinary 100 ceiling)
  if (capped) score = cap;
  score = Math.min(score, lerp(sun, CLOUD_CAP)); // cloudy days: not part of `capped`, which the page words as wind or heavy snow
  score = clamp(Math.round(score), 0, 100);
  return { score, type, windy, capped, wind_label: windy ? 'Windy' : calm ? 'Calm' : 'Light' };
}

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
