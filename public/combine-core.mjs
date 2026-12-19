// The combined rating of a day, the headline number of the site. Pure: no imports, no Node or page APIs, no global state.
// The page (public/index.html) loads this file with import() and passes in everything it needs: the sources, the date and
// a function that types the day from its average conditions (the page gives RideCore.rate(inputs, settings).type).
// The page lists 11 sources but only four independent forecasts stand behind them: MeteoSwiss (four points), Met.no,
// ECMWF IFS and DWD ICON (each at three heights, with the same sun at every height). The combined result gives each
// forecast one vote: its sources are averaged first, then the forecasts are averaged.
// The same source-to-forecast mapping as lib/forecast.mjs (which the server uses); test/combine-core.test.mjs checks they agree.

export const FC_NAME = { meteoswiss: 'MeteoSwiss', metno: 'Met.no', ecmwf: 'ECMWF IFS', icon: 'DWD ICON' };
// The verdict limits (the same as GOOD, MIXED and band in ride-core.mjs, which this file may not import: the page works without it;
// test/combine-core.test.mjs checks they agree).
export const GOOD = 60, MIXED = 40;
export const band = (score) => (score >= GOOD ? 'good' : score >= MIXED ? 'mixed' : 'poor');
export const RIDE_IN = ['fresh', 'older', 'during', 'sun', 'hi', 'wind', 'gust'];

export function mean(a) { a = a.filter(function (q) { return q != null && !isNaN(q); }); return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; }

export function fcKey(s) {
  var id = String(s.id || '');
  return id.indexOf('ms_') === 0 ? 'meteoswiss' : id.indexOf('mn_') === 0 ? 'metno' : id.indexOf('om_ecmwf') === 0 ? 'ecmwf' : id.indexOf('om_icon') === 0 ? 'icon' : id;
}

export function commonType(items, closeTo) {
  var counts = {};
  items.forEach(function (i) { counts[i.type] = counts[i.type] || { n: 0, gap: 1e9 }; counts[i.type].n++; counts[i.type].gap = Math.min(counts[i.type].gap, Math.abs(i.score - closeTo)); });
  var t = Object.keys(counts).sort(function (x, y) { return counts[y].n - counts[x].n || counts[x].gap - counts[y].gap; })[0];
  return { type: t, n: counts[t].n };
}

/* Morning (08:00-12:00) and afternoon (12:00-16:00) scored separately, so the page can say which part of the day is better. */
export function partMean(xs, k, f) { return mean(xs.map(function (x) { var q = x.ride.parts && x.ride.parts[k]; return q ? f(q) : null; })); }
export function partIn(xs, k) { return { sun: partMean(xs, k, function (q) { return q.sun_pct; }), wind: partMean(xs, k, function (q) { return q.wind_kmh; }), gust: partMean(xs, k, function (q) { return q.gust_kmh; }), during: partMean(xs, k, function (q) { return q.during_cm; }) }; }

// a part is called better when the average is clearly higher (8 points) and at least two thirds of the forecasts that have both parts lean the same way
export function betterPart(fcs, am, pm) {
  if (am == null || pm == null || Math.abs(am - pm) < 8) return null;
  var both = fcs.filter(function (f) { return f.am != null && f.pm != null; }), sign = am > pm ? 1 : -1;
  var agree = both.filter(function (f) { return (f.am - f.pm) * sign >= 3; }).length;
  return both.length >= 2 && agree * 3 >= both.length * 2 ? (am > pm ? 'am' : 'pm') : null;
}

/* A number the rating itself was worked out from (the riding hours, 08:00 to 16:00); older data only has the day's own. */
export function rin(x, f) { return x.ride && x.ride[f] != null ? x.ride[f] : x[f]; }

function r0(v) { return Math.round(v); }
function dayOf(s, date) { return s.days.find(function (x) { return x.date === date; }); }

// the combined result for one day: the mean of the forecasts' ratings (one vote each), with the spread shown.
// sources: the page's source list (each with id and days); d: the date; typeFromInputs(avgInputs) returns the day's type
// (or null when it cannot), used when all the average inputs are there; otherwise the most common type among the forecasts.
export function consensus(sources, d, typeFromInputs) {
  var by = {}, order = [], nSources = 0;
  sources.forEach(function (s) {
    var x = dayOf(s, d); if (!(x && x.ride)) return;
    var k = fcKey(s); if (!by[k]) { by[k] = []; order.push(k); }
    by[k].push(x); nSources++;
  });
  if (!order.length) return null;
  var fcs = order.map(function (k) {
    var xs = by[k];
    function m(f) { return mean(xs.map(f)); }
    var score = m(function (x) { return x.ride.score; });
    return { key: k, name: FC_NAME[k] || k, n: xs.length, score: score, type: commonType(xs.map(function (x) { return { type: x.ride.type, score: x.ride.score }; }), score).type,
      sun: m(function (x) { return rin(x, 'sun_pct'); }), fresh: m(function (x) { return x.ride.fresh_cm; }), older: m(function (x) { return x.ride.older_cm; }), during: m(function (x) { return x.ride.during_cm; }),
      wind: m(function (x) { return rin(x, 'wind_kmh'); }), gust: m(function (x) { return rin(x, 'gust_kmh'); }), tmax: m(function (x) { return rin(x, 'tmax_c'); }), feels: m(function (x) { return x.ride.feels_c; }), feelsMin: m(function (x) { return x.ride.feels_min_c; }),
      am: partMean(xs, 'am', function (q) { return q.score; }), pm: partMean(xs, 'pm', function (q) { return q.score; }),
      amIn: partIn(xs, 'am'), pmIn: partIn(xs, 'pm'),
      inp: RIDE_IN.reduce(function (o, k) { o[k] = m(function (x) { return x.ride.in ? x.ride.in[k] : null; }); return o; }, {}),
      windy: xs.filter(function (x) { return x.ride.windy; }).length * 2 >= xs.length, capped: xs.filter(function (x) { return x.ride.capped; }).length * 2 >= xs.length,
      partial: xs.some(function (x) { return x.ride.partial; }) };
  });
  function agg(f) { return mean(fcs.map(f)); }
  var sc = fcs.map(function (f) { return f.score; }), score = mean(sc);
  // the day's type comes from the average conditions (one vote per forecast), so it agrees with the score; if the inputs are
  // missing (old saved data) it falls back to the most common type among the forecasts
  var ai = RIDE_IN.reduce(function (o, k) { o[k] = agg(function (f) { return f.inp[k]; }); return o; }, {});
  var ty = commonType(fcs, score);
  ai.feels = agg(function (f) { return f.feels; });
  var avgType = ['fresh', 'older', 'during', 'sun', 'hi'].every(function (k) { return ai[k] != null; }) ? typeFromInputs(ai) : null;
  if (avgType) ty = { type: avgType, n: fcs.filter(function (f) { return f.type === avgType; }).length };
  return { date: d, n: fcs.length, sources: nSources, score: r0(score), lo: r0(Math.min.apply(null, sc)), hi: r0(Math.max.apply(null, sc)), good: sc.filter(function (v) { return v >= GOOD; }).length,
    type: ty.type, typeN: ty.n, fresh: agg(function (f) { return f.fresh; }), sun: agg(function (f) { return f.sun; }),
    wind: agg(function (f) { return f.wind; }), gust: agg(function (f) { return f.gust; }), tmax: agg(function (f) { return f.tmax; }), feels: agg(function (f) { return f.feels; }), feelsMin: agg(function (f) { return f.feelsMin; }),
    older: agg(function (f) { return f.older; }), during: agg(function (f) { return f.during; }),
    am: agg(function (f) { return f.am; }), pm: agg(function (f) { return f.pm; }), better: betterPart(fcs, agg(function (f) { return f.am; }), agg(function (f) { return f.pm; })),
    windy: fcs.filter(function (f) { return f.windy; }).length, capped: fcs.filter(function (f) { return f.capped; }).length, partial: fcs.filter(function (f) { return f.partial; }).length, fcs: fcs };
}
