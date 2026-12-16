// A frozen copy of rate() as it was at version 6, before the settings object was added (17 Dec 2026). The test uses it to prove that
// the Standard settings give exactly the same score and type as before. Do not edit it: if the formula itself changes on purpose
// (a new RIDE_VERSION), update it together with that change.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
/** 0 at or below a, 1 at or above b, a straight line between. */
const ramp = (x, a, b) => clamp((x - a) / (b - a), 0, 1);
/** Piecewise-linear lookup through [x, y] points, held flat beyond the first and last point. */
function lerp(x, pts) {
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

export function rateV6({ fresh, older, during, sun, hi, wind, gust }) {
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
