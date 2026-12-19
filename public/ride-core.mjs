// The ride-day score (0-100) and the type of day, as pure maths: no imports, so the same file runs on the server (lib/ride.mjs
// re-exports it) and in the browser (public/index.html loads it), and there is one copy of the numbers.
// Keep it free of imports and of anything that needs Node or the DOM: test/ridecore.test.mjs checks that.
//
// Ported from the old dashboard's "rideplan" calc (see README "Ride-day score"). Each source is scored on its own numbers:
// there is no master forecast.
//
// Version 2 (7 Dec 2026): the score is continuous. In version 1 a small change in the weather could move the score by
// 15 points (sun 59% against 61%, wind 24 against 25 km/h, gusts 39 against 40 km/h), which made sources disagree
// far more than their forecasts did. Now every term ramps gradually, wind and heavy snow take off more the stronger
// they are, and a windy or stormy day can never be rated 60 or more (a cap that also eases in, so it is no cliff).
//
// Version 3 (8 Dec 2026): wind depends on the sun. Light wind costs nothing; moderate wind is forgiven in part on a
// sunny day (half the penalty, and the "never good" cap moves up from 25 to about 38 km/h) but not on a grey one; high
// wind (about 40 km/h and above, gusts 55 and above) is bad whatever the sun, with a harder penalty and a low cap.
//
// Version 4 (8 Dec 2026): the whole day is judged on the riding hours only, 08:00 to 16:00: sun, wind, gusts, the high and the
// snow falling are those of those hours (a mild night or a late-evening warm-up no longer counts), and the snow already down is
// what fell in the 24 h and the 24 h before that up to 08:00 (not 12:00, which counted a snowy morning twice).
// Version 5 (9 Dec 2026): a bluebird day needs 80% sun, not 60% (blue skies, no clouds): the "Bluebird" and "Bluebird powder" types
// start at 80%, and the bluebird powder bonus eases in between 60% and 80% sun instead of 40% and 60%. The inputs are unchanged, so
// saved rows are re-rated (RIDE_INPUTS stays 4).
// Version 6 (9 Dec 2026): a cloudy day is never better than 65, however much snow there is: the score is capped at 65 up to 40% sun,
// and the cap eases up to 100 at 60% sun (no cliff). Inputs are unchanged, so saved rows are re-rated.
export const RIDE_VERSION = 6;

// The verdict limits: 60 or more is a good day, 40 to 59 mixed, under 40 poor. public/combine-core.mjs holds a copy (it may not import this
// file); test/combine-core.test.mjs checks they agree.
export const GOOD = 60, MIXED = 40;
export const band = (score) => (score >= GOOD ? 'good' : score >= MIXED ? 'mixed' : 'poor');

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
// ---- Settings: what a good day means to someone ------------------------------------------------------------------------------
// Five settings, each with a few choices; "standard" is the site's own view and reproduces the numbers above exactly (the test keeps
// that true), so a RIDE_VERSION change is not needed for them. Unknown settings or choices are ignored (they may come from a link).
export const SETTING_CHOICES = {
  powder: ['standard', 'love', 'dontcare'], // snow already down
  sunshine: ['standard', 'love', 'nosun'], // sun, and how a grey day is held down
  wind: ['standard', 'hate', 'dontcare'], // how much wind counts
  cold: ['standard', 'feel', 'layers'], // a penalty for a very cold feels-like temperature
  falling: ['standard', 'love', 'dry'], // snow falling while you ride
};
export const STANDARD = Object.freeze({ powder: 'standard', sunshine: 'standard', wind: 'standard', cold: 'standard', falling: 'standard' });
const DURING_LOVE = [[0, 0], [1, 10], [4, 10], [10, -6], [20, -15]]; // light snow +10, heavy snow costs half
const DURING_DRY = [[0, 0], [1, 0], [4, 0], [10, -18], [20, -45]]; // no bonus for light snow, heavy snow costs 1.5 times
const COLD_FEEL = { from: -12, rate: 1.5 }; // points off per degree of feels-like below -12 C
const CHOICE_PARAMS = {
  powder: { standard: { snow: 1 }, love: { snow: 1.5 }, dontcare: { snow: 0 } },
  // grey = the most a day can score under 40% sun (the limit lifts to 100 between 40% and 60% sun): a grey day tops out at 65 however much snow fell
  sunshine: { standard: { sun: 1, grey: 65 }, love: { sun: 1.6, grey: 55 }, nosun: { sun: 0, grey: 100 } },
  wind: { standard: { wind: 1 }, hate: { wind: 0.8 }, dontcare: { wind: 1.5 } }, // wind and gusts are divided by this before anything else
  cold: { standard: { cold: null }, feel: { cold: COLD_FEEL }, layers: { cold: null } },
  falling: { standard: { during: DURING_PTS }, love: { during: DURING_LOVE }, dry: { during: DURING_DRY } },
};

/** Only known settings with known choices; everything else is "standard". */
export function normalizeSettings(settings) {
  const out = { ...STANDARD };
  if (settings && typeof settings === 'object') {
    for (const key of Object.keys(SETTING_CHOICES)) {
      const v = settings[key];
      if (typeof v === 'string' && SETTING_CHOICES[key].includes(v)) out[key] = v;
    }
  }
  return out;
}
const paramsFor = (settings) => {
  const s = normalizeSettings(settings);
  return Object.assign({}, ...Object.keys(CHOICE_PARAMS).map((k) => CHOICE_PARAMS[k][s[k]]));
};

/**
 * Score and type of one day from its conditions: { fresh, older, during, sun, hi, wind, gust } and, for the cold setting only,
 * `feels` (the feels-like temperature, C). `settings` is optional and defaults to the Standard view.
 */
export function rate(inputs, settings) {
  const p = paramsFor(settings);
  let { fresh, older, during, sun, hi, wind, gust } = inputs;
  const feels = inputs.feels;
  if (p.wind !== 1) { // wind that counts more or less: everything below (type, penalty, caps) sees the scaled wind
    if (wind != null) wind /= p.wind;
    if (gust != null) gust /= p.wind;
  }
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
  const bluebird = 14 * p.sun * ramp(sun, 0.6, 0.8) * ramp(recent, 2.5, 5) * (1 - ramp(during, 0.5, 2));
  const windOff = Math.max(
    wind == null ? 0 : lerp(wind, WIND_OFF) * (1 - SUN_FORGIVES * sunny * (1 - ramp(wind, 30, 40))),
    gust == null ? 0 : lerp(gust, GUST_OFF) * (1 - SUN_FORGIVES * sunny * (1 - ramp(gust, 45, 58))),
  );
  const coldOff = p.cold && feels != null ? p.cold.rate * Math.max(0, p.cold.from - feels) : 0;
  let score = 50
    + Math.min(fresh, 15) * 2 * p.snow
    + Math.min(older, 10) * p.snow
    + (sun - 0.5) * 36 * p.sun
    + lerp(during, p.during)
    + bluebird
    - windOff
    - coldOff
    - (hi > 3 ? (hi - 3) * 2 : 0);
  const cap = Math.min(wind == null ? 100 : windCap(wind, sunny), gust == null ? 100 : gustCap(gust, sunny), lerp(during, STORM_CAP));
  const capped = cap < 100 && score > cap; // held down by wind or heavy snow (not just reaching the ordinary 100 ceiling)
  if (capped) score = cap;
  score = Math.min(score, lerp(sun, [[0.4, p.grey], [0.6, 100]])); // cloudy days: not part of `capped`, which the page words as wind or heavy snow
  score = clamp(Math.round(score), 0, 100);
  return { score, type, windy, capped, wind_label: windy ? 'Windy' : calm ? 'Calm' : 'Light' };
}
