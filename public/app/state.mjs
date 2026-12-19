// The page's shared state and the helpers every part uses: which sources and days are shown, and the two shared modules once loaded.
export var state = { latest: null, metric: 'ride', days: 10, day: null, open: false, prefs: null, view: null, prefsOpen: false };

export function isEst(s) { return /estimated/.test((s.basis && s.basis.snow) || ''); }
export function dayOf(s, date) { return s.days.find(function (x) { return x.date === date; }); }
export var COLOR = { meteoswiss: 'var(--c0)', openmeteo: 'var(--c1)', metno: 'var(--c2)' };
export var GROUPS = [['meteoswiss', 'MeteoSwiss'], ['openmeteo', 'Open-Meteo'], ['metno', 'Met.no']];
export function rowName(s) { return s.label.replace(/^(MeteoSwiss|Open-Meteo|Met\.no)[ ,]*/, '') || s.label; }
/* Name that makes sense without a group heading next to it (cards, tooltips). */
export function shortName(s) { return s.group === 'metno' ? 'Met.no, ' + s.elevation_m + ' m' : rowName(s); }
export var GROUP_NAME = { meteoswiss: 'MeteoSwiss', openmeteo: 'Open-Meteo', metno: 'Met.no', bulletin: 'the SLF avalanche bulletin',
  stations: 'the SLF station readings', observations: 'the MeteoSwiss station measurements' };
export var BAND_CLS = { good: 'ok', mixed: 'mid', poor: 'low' }; // the cell classes of the three bands
// the sources as shown: the saved ones, or (when someone has chosen their own idea of a good day) the same days re-scored in the browser
export function srcs() { return state.view ? state.view.sources : state.latest.sources; }

export function dates(n) {
  var set = {};
  srcs().forEach(function (s) { s.days.forEach(function (d) { if (d.date >= state.latest.local_date) set[d.date] = 1; }); });
  return Object.keys(set).sort().slice(0, n == null ? state.days : n);
}

/* After 13:00 Zurich time the same day is no longer offered as a day to ride. */
export var LAST_START_HOUR = 13;
export function zurichNow() {
  var parts = new Intl.DateTimeFormat('en-GB',
    { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Zurich' }).formatToParts(new Date()),
  o = {};
  parts.forEach(function (p) { o[p.type] = p.value; });
  return { date: o.year + '-' + o.month + '-' + o.day, hour: +o.hour };
}
export function todayClosed() {
  var z = zurichNow();
  return !!state.latest && state.latest.local_date === z.date && z.hour >= LAST_START_HOUR;
}
/* The days offered as a day to ride: dates(), without today once it is too late. */
export function rideDates(n) {
  var closed = todayClosed(), want = n == null ? state.days : n;
  var ds = dates(want + (closed ? 1 : 0));
  if (closed) ds = ds.filter(function (d) { return d !== state.latest.local_date; });
  return ds.slice(0, want);
}

/* ---------- numbers behind the takeaway and cards ---------- */
export function snowTotal(s, ds) {
  var tot = 0;
  for (var i = 0; i < ds.length; i++) { var d = dayOf(s, ds[i]); if (!d || d.snow_cm == null) return null; tot += d.snow_cm; }
  return Math.round(tot * 10) / 10;
}

/* The combined rating of a day lives in public/combine-core.mjs (pure, tested), loaded with the data (see load()). */
export var Combine = null;
export function setCombine(m) { Combine = m; }
/* The scoring maths is shared with the server: public/ride-core.mjs (the same file lib/ride.mjs uses), loaded once together with
   the data (see load()). The combined day is typed from the average conditions of the four forecasts, so the label agrees with the
   score. Until the module has loaded (or if it cannot load) this returns null and the most common type among the forecasts is used. */
export var RideCore = null;
export function setRideCore(m) { RideCore = m; }
