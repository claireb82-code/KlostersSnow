// Ride-day score (0-100) and type of day. Ported from the old dashboard's "rideplan"
// calc (see README "Ride-day score"). The inputs are the same ideas, but each source is scored
// on its own numbers: there is no master forecast.
//
// Version 2 (7 Dec 2026): the score is continuous. In version 1 a small change in the weather could move the score by
// 15 points (sun 59% against 61%, wind 24 against 25 km/h, gusts 39 against 40 km/h), which made sources disagree
// far more than their forecasts did. Now every term ramps gradually, wind and heavy snow take off more the stronger
// they are, and a windy or stormy day can never be rated 60 or more (a cap that also eases in, so it is no cliff).
import { snowWindows } from './series.mjs';

export const RIDE_VERSION = 2;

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

// Points taken off for wind: 0 up to 20 km/h average, 15 at 25 (the old flat penalty), 35 at 45 and beyond. Gusts likewise.
const WIND_OFF = [[20, 0], [25, 15], [45, 35]];
const GUST_OFF = [[32, 0], [40, 15], [60, 35]];
// Snow falling while you ride (cm, 08:00-17:00): a little is welcome (+6), heavy snow costs visibility (-12 at 10 cm, as before, more beyond).
const DURING_PTS = [[0, 0], [1, 6], [4, 6], [10, -12], [20, -30]];
// The highest score a day can have: 100 in moderate conditions, easing to 59 (never "good") at the wind and snowfall
// that the type of day calls "Windy day" and "Storm day".
const WIND_CAP = [[20, 100], [25, 59]];
const GUST_CAP = [[32, 100], [40, 59]];
const STORM_CAP = [[6, 100], [10, 59]];

export function rate({ fresh, older, during, sun, hi, wind, gust }) {
  const recent = fresh + older;
  const windy = (wind != null && wind >= 25) || (gust != null && gust >= 40);
  const calm = wind != null && wind <= 5 && (gust == null || gust <= 10);
  let type;
  if (windy) type = 'Windy day';
  else if (during >= 10) type = 'Storm day';
  else if (recent >= 5 && sun >= 0.6 && during < 1) type = 'Bluebird powder';
  else if (fresh >= 5) type = 'Powder day (cloudy)';
  else if (during >= 1) type = 'Snowy day';
  else if (sun >= 0.6 && hi <= 2) type = 'Bluebird';
  else if (hi >= 3) type = 'Mild and soft';
  else if (sun < 0.4) type = 'Grey day';
  else type = 'Mixed light';

  // Bluebird powder bonus: full (14) at 60% sun, 5 cm of recent snow and next to no snow falling; fading out below that.
  const bluebird = 14 * ramp(sun, 0.4, 0.6) * ramp(recent, 2.5, 5) * (1 - ramp(during, 0.5, 2));
  const windOff = Math.max(wind == null ? 0 : lerp(wind, WIND_OFF), gust == null ? 0 : lerp(gust, GUST_OFF));
  let score = 50
    + Math.min(fresh, 15) * 2
    + Math.min(older, 10)
    + (sun - 0.5) * 36
    + lerp(during, DURING_PTS)
    + bluebird
    - windOff
    - (hi > 3 ? (hi - 3) * 2 : 0);
  const cap = Math.min(wind == null ? 100 : lerp(wind, WIND_CAP), gust == null ? 100 : lerp(gust, GUST_CAP), lerp(during, STORM_CAP));
  const capped = cap < 100 && score > cap; // held down by wind or heavy snow (not just reaching the ordinary 100 ceiling)
  if (capped) score = cap;
  score = clamp(Math.round(score), 0, 100);
  return { score, type, windy, capped, wind_label: windy ? 'Windy' : calm ? 'Calm' : 'Light' };
}

/** Add a `ride` object to each daily row of a source. Needs snow, sun and a high. */
export function addRide(s, rows) {
  for (const row of rows) {
    if (row.sun_pct == null || row.tmax_c == null) { row.ride = null; continue; }
    const w = snowWindows(s, row.date);
    if (w.fresh.n === 0 && w.during.n === 0) { row.ride = null; continue; }
    const fresh = w.fresh.total, older = w.older.total, during = w.during.total;
    const out = rate({ fresh, older, during, sun: row.sun_pct / 100, hi: row.tmax_c, wind: row.wind_kmh, gust: row.gust_kmh });
    row.ride = {
      ...out,
      fresh_cm: r1(fresh), older_cm: r1(older), during_cm: r1(during),
      // The look-back windows start the evening before and may run past the first hours we hold.
      partial: w.fresh.partial || w.older.partial,
    };
  }
  return rows;
}
