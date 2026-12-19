// The ride-day numbers and texts: the combined day (consensus), the tooltip text, the takeaway, today, the picks, the glance cards and the day table.
import { $, h, b, clear, sentence, lastPtr } from './dom.mjs';
import { dayName, r0, cm1 } from './format.mjs';
import { state, srcs, dates, rideDates, todayClosed, snowTotal, dayOf, isEst, shortName, Combine, RideCore } from './state.mjs';

export function mean(a) { return Combine.mean(a); }
export function fcKey(s) { return Combine.fcKey(s); }
export function fcCount() { var k = {}; srcs().forEach(function (s) { k[fcKey(s)] = 1; }); return Object.keys(k).length; }
export function typeFromInputs(i) { return RideCore ? RideCore.rate(i, state.prefs).type : null; }
export function partReasons(c) {
  var a = {}, p = {};
  ['sun', 'wind', 'gust', 'during'].forEach(function (k) { a[k] = mean(c.fcs.map(function (f) { return f.amIn[k]; }));
      p[k] = mean(c.fcs.map(function (f) { return f.pmIn[k]; })); });
  var good = c.better === 'am' ? a : p, bad = c.better === 'am' ? p : a, out = [];
  if (good.sun != null && bad.sun != null && good.sun - bad.sun >= 25) out.push('more sun (' + r0(good.sun) + '% against ' + r0(bad.sun) + '%)');
  if ((good.wind != null && bad.wind != null && bad.wind - good.wind >= 8)
    || (good.gust != null && bad.gust != null && bad.gust - good.gust >= 15)) out.push('less wind (gusts '
    + r0(good.gust == null ? good.wind : good.gust) + ' against ' + r0(bad.gust == null ? bad.wind : bad.gust) + ' km/h)');
  if (good.during != null && bad.during != null && bad.during - good.during >= 1.5) out.push('less snow falling');
  return out;
}
var PART_NAME = { am: 'the morning (08:00 to 12:00)', pm: 'the afternoon (12:00 to 16:00)' };
// today's morning is no use as advice once it is over (Zurich time)
export function partGone(c) {
  if (!state.latest || c.date !== state.latest.local_date) return false;
  var hr = +new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Zurich' }).format(new Date());
  return c.better === 'am' ? hr >= 12 : hr >= 16;
}
function partLine(c) {
  if (c.am == null || c.pm == null || partGone(c)) return null;
  if (!c.better) return null; // only said when one part is clearly better
  var why = partReasons(c);
  return 'Better in ' + PART_NAME[c.better] + ': about ' + r0(c.better === 'am' ? c.am : c.pm) + ' against ' + r0(c.better === 'am' ? c.pm : c.am)
  + (why.length ? ', with ' + why.join(' and ') : '') + '.';
}
function partShort(c) { return c.better && !partGone(c) ? 'Better in the ' + (c.better === 'am' ? 'morning' : 'afternoon') + ' (about '
  + r0(c.better === 'am' ? c.am : c.pm) + ' against ' + r0(c.better === 'am' ? c.pm : c.am) + ').' : ''; }
// the combined result for one day: the mean of the forecasts' ratings (one vote each), with the spread shown (public/combine-core.mjs)
export function consensus(d) { return Combine.consensus(srcs(), d, typeFromInputs); }
var TYPE_DESC = { 'Bluebird powder': 'sunshine after fresh snow, your ideal', 'Powder day (cloudy)': 'fresh snow but limited sun',
  'Bluebird': 'no new snow, 80% sun or more', 'Snowy day': 'snowing while you ride, not heavily', 'Storm day': 'heavy snow falling while you ride',
  'Mild and soft': 'warm, so softer snow', 'Grey day': 'mostly cloudy, nothing special', 'Windy day': 'wind that would stop lifts or spoil it',
  'Mixed light': 'a bit of everything, nothing standing out' };
// plain-English explanation of one day's combined rating, for the ride chart tooltip
export function describeDay(t, d, pickable) {
  var c = consensus(d); clear(t); t.classList.add('wide');
  var cmR = function (v) { return v >= 10 ? String(Math.round(v)) : cm1(v); };
  if (!c) { t.appendChild(h('b', { text: dayName(d) })); t.appendChild(h('div', { text: 'No source has a rating for this day yet.' })); return; }
  var v = verdict(c.score);
  t.appendChild(h('b', { text: dayName(d) + ' · ' + c.score + ' · ' + v[0] }));
  t.appendChild(h('div', { class: 'tl', text: c.type }));
  if (c.better && c.am != null && c.pm != null && !partGone(c)) {
    var why = partReasons(c).map(function (x) {
      return x.replace(/^more sun \((.*)\)$/, 'sun $1').replace(/^less wind \((.*)\)$/, '$1').replace(/ against /g, ' vs '); }).join(', ');
    t.appendChild(h('div', { class: 'tl', style: 'font-weight:600',
          text: (c.better === 'am' ? 'Morning' : 'Afternoon') + ' better: ' + r0(c.better === 'am' ? c.am : c.pm) + ' vs '
          + r0(c.better === 'am' ? c.pm : c.am) + (why ? ' (' + why + ')' : '') }));
  }
  var facts = [];
  if (c.fresh != null) facts.push(c.fresh >= 1 ? 'New snow ' + cmR(c.fresh) + ' cm'
    + (c.older != null && c.older >= 1 ? ' (+' + cmR(c.older) + ' cm before)' : '') : 'No new snow'
    + (c.older != null && c.older >= 1 ? ' (' + cmR(c.older) + ' cm before)' : ''));
  if (c.during != null && c.during >= 1) facts.push('Snowing while riding ' + cmR(c.during) + ' cm');
  if (c.sun != null) facts.push('Sun ' + r0(c.sun) + '%');
  if (c.tmax != null) facts.push('High ' + r0(c.tmax) + ' °C' + (c.feels != null ? ' (feels ' + r0(c.feels) + ')' : ''));
  if (c.wind != null) facts.push('Wind ' + r0(c.wind) + (c.gust != null ? ', gusts ' + r0(c.gust) : '') + ' km/h');
  if (facts.length) t.appendChild(h('div', { class: 'tl', text: facts.join(' · ') }));
  var lines = [];
  if (c.windy) lines.push('Windy: ' + c.windy + ' of ' + c.n + ' forecasts.');
  if (c.capped) lines.push('Held below 60 by wind or heavy snow (' + c.capped + ' of ' + c.n + ' forecasts).');
  if (c.tmax != null && c.tmax >= 3) lines.push('Mild: softer snow.');
  lines.forEach(function (x) { t.appendChild(h('div', { class: 'tl', text: x })); });
  if (pickable) t.appendChild(h('div',
      { class: 'tl', style: 'color:var(--color-fg-muted)',
        text: (lastPtr === 'touch' ? 'Tap the bar again' : 'Click the bar') + ' for each source\'s numbers' }));
}
export function votes(ds) {
  var list = ds.map(consensus).filter(Boolean);
  list.sort(function (x, y) { return y.score - x.score || y.good - x.good; });
  return list;
}
export function verdict(score) { var b = Combine.band(score);
  return b === 'good' ? ['Good day to ride', 'var(--color-ok)'] : b === 'mixed' ? ['Mixed day', 'var(--chart-muted)']
  : ['Poor day to ride', 'var(--color-bad)']; }
export function withRide(ds) { return srcs().filter(function (s) { return ds.some(function (d) { var x = dayOf(s, d); return x && x.ride; }); }).length; }

export function renderTake() {
  var ds7 = rideDates(7), tot = srcs().map(function (s) { return { s: s, v: snowTotal(s, ds7) }; }).filter(function (x) { return x.v != null; });
  var t = $('takeaway');
  var v = votes(ds7), parts = [];
  if (tot.length) {
    tot.sort(function (a, c) { return a.v - c.v; });
    parts.push('Over the next 7 days the sources expect between ', b(tot[0].v + ' cm'), ' and ', b(tot[tot.length - 1].v + ' cm'), ' of snow in total. ');
  }
  if (v.length) parts.push('Looking at all the forecasts, ', b(dayName(v[0].date)), ' is the best day to ride: an average score of ',
    b(v[0].score), ', with ', b(v[0].good + ' of ' + v[0].n), ' forecasts rating it 60 or more (mostly ', b(v[0].type),
    ').' + (partShort(v[0]) ? ' ' + partShort(v[0]) : ''));
  if (!parts.length) parts.push('No source has enough data for a rating yet.');
  sentence(t, parts);
}

export function renderToday() {
  var box = $('today'); clear(box);
  var d = state.latest.local_date, c = consensus(d);
  if (!c) { return; }
  if (todayClosed()) {
    box.appendChild(h('div', { class: 'kd-card kd-today' }, [
      h('p', { class: 'kd-cap', style: 'margin: 0; color: var(--color-fg)' },
        [b('Today, ' + dayName(d) + ':'), ' too late to ride. The picks below start tomorrow.'])
    ]));
    return;
  }
  var v = verdict(c.score), n = srcs().length;
  var card = h('div', { class: 'kd-card kd-today' });
  card.style.setProperty('--accent', v[1]);
  card.appendChild(h('p', { class: 'kd-lab', text: 'Ride today, ' + dayName(d) + ': when I look at all ' + c.n + ' forecasts, this is the result' }));
  card.appendChild(h('div', { class: 'kd-todayrow' }, [
    h('p', { class: 'kd-num kd-bigscore' }, [String(c.score), h('small', { text: ' / 100' })]),
    h('div', {}, [
      h('p', { class: 'kd-num', style: 'font-size: var(--fs-heading)', text: v[0] + ': ' + c.type }),
      h('p', { class: 'kd-cap',
          text: c.good + ' of ' + c.n + ' forecasts rate it 60 or more. Individual scores run from ' + c.lo + ' to ' + c.hi + '.'
          + (c.n < n ? ' ' + (n - c.n) + (n - c.n === 1 ? ' source has' : ' sources have') + ' no rating for today.' : '') })
    ])
  ]));
  var bits = [];
  if (c.fresh != null) bits.push('fresh snow in the last 24 h: ' + (Math.round(c.fresh * 10) / 10) + ' cm');
  if (c.sun != null) bits.push('sun: ' + r0(c.sun) + '%');
  if (c.tmax != null) bits.push('high: ' + r0(c.tmax) + ' °C'
    + (c.feels != null ? ' (feels like ' + r0(c.feels) + ' °C'
      + (c.feelsMin != null && r0(c.feelsMin) < r0(c.feels) ? ', coldest hour ' + r0(c.feelsMin) : '') + ')' : ''));
  if (c.wind != null) bits.push('wind: ' + r0(c.wind) + ' km/h' + (c.gust != null ? ' (gusts ' + r0(c.gust) + ' km/h)' : ''));
  card.appendChild(h('p', { class: 'kd-cap', text: 'Average across the forecasts: ' + bits.join(', ') + '.' }));
  box.appendChild(card);
}

export function renderPicks() {
  var box = $('picks'); clear(box);
  var ds7 = rideDates(7), all = rideDates(16), total = withRide(ds7), v = votes(ds7);
  function card(lab, main, cap, extra) {
    var c = h('div', { class: 'kd-card kd-pick' },
      [h('p', { class: 'kd-lab', text: lab }), h('p', { class: 'kd-num', text: main }), h('p', { class: 'kd-cap', text: cap })]);
    if (extra) c.appendChild(h('p', { class: 'kd-cap', text: extra }));
    box.appendChild(c);
  }
  function why(x) { return 'Average score ' + x.score + ' across ' + x.n + ' forecasts, from ' + x.lo + ' to ' + x.hi + '.'
    + (partShort(x) ? ' ' + partShort(x) : ''); }
  if (v[0]) card('Best day in the next 7 days', dayName(v[0].date), v[0].type + ', across all forecasts', why(v[0]));
  else card('Best day in the next 7 days', '—', '');
  if (v[1]) card('Runner-up this week', dayName(v[1].date), v[1].type + ', across all forecasts', why(v[1]));
  else card('Runner-up this week', '—', 'No other day with a rating yet.');
  var dream = [];
  all.filter(function (d) { return d !== state.latest.local_date; }).forEach(function (d) { var c = consensus(d);
      if (c && c.type === 'Bluebird powder') dream.push(dayName(d) + ' (' + c.typeN + ' of ' + c.n + ')'); });
  var dc = h('div', { class: 'kd-card kd-pick' },
    [h('p', { class: 'kd-lab', text: 'Your dream day: sunshine after fresh snow' }),
      h('p', { class: 'kd-num', style: 'font-size: var(--fs-heading)', text: dream.length ? dream.join(', ') : 'None in the next 16 days' }),
      h('p', { class: 'kd-cap', text: 'Days the forecasts call bluebird powder. In brackets: how many of the forecasts that reach that day agree.' })]);
  box.appendChild(dc);
  var far = votes(all.slice(7));
  if (far[0]) {
    card('Best day beyond a week', dayName(far[0].date), far[0].type + ', across all forecasts',
      'Average score ' + far[0].score + ', but only ' + far[0].n + ' of ' + fcCount()
      + ' forecasts cover this day, so it is a lean, not a forecast.');
  } else card('Best day beyond a week', '—', 'Fewer than a week of data so far.');
  $('picknote').textContent = 'A day more than about a week out is a lean, not a forecast: the picks beyond '
  + dayName(ds7[ds7.length - 1] || state.latest.local_date) + ' firm up or fall away as the models update.';
}

export function renderGlance() {
  var box = $('glance'); clear(box);
  var ds7 = dates(7), tot = srcs().map(function (s) { return { s: s, v: snowTotal(s, ds7) }; }).filter(function (x) { return x.v != null;
      }).sort(function (a, c) { return a.v - c.v; });
  function card(lab, num, unit, cap, accent) {
    var c = h('div', { class: 'kd-card' }, [h('p', { class: 'kd-lab', text: lab }), h('p', { class: 'kd-num' }, [num, ' ', h('small', { text: unit })])]);
    if (cap) c.appendChild(h('p', { class: 'kd-cap', text: cap }));
    c.style.setProperty('--accent', accent);
    box.appendChild(c);
  }
  if (tot.length) {
    card('Snow in 7 days, lowest source', String(tot[0].v), 'cm', shortName(tot[0].s), 'var(--c1)');
    card('Snow in 7 days, highest source', String(tot[tot.length - 1].v), 'cm', shortName(tot[tot.length - 1].s), 'var(--c0)');
  }
  var best = null;
  dates(16).forEach(function (d) {
    var vals = srcs().map(function (s) { var x = dayOf(s, d); return x && x.snow_cm != null ? { s: s, v: x.snow_cm } : null; }).filter(Boolean);
    if (vals.length < 2) return;
    vals.sort(function (a, c) { return a.v - c.v; });
    var gap = vals[vals.length - 1].v - vals[0].v;
    if (!best || gap > best.gap) best = { gap: gap, d: d, lo: vals[0], hi: vals[vals.length - 1] };
  });
  if (best) card('Where the forecasts disagree most', String(Math.round(best.gap * 10) / 10), 'cm apart',
    dayName(best.d) + ': ' + shortName(best.hi.s) + ' ' + best.hi.v + ' cm, ' + shortName(best.lo.s) + ' ' + best.lo.v + ' cm', 'var(--color-warn)');
  var today = state.latest.local_date;
  var fz = srcs().map(function (s) { var x = dayOf(s, today); return x && x.freeze_m; }).filter(function (v) { return v != null; });
  if (fz.length) card('Freezing level today', Math.min.apply(null, fz) + ' to ' + Math.max.apply(null, fz), 'm',
    fz.length + ' sources that give it', 'var(--c2)');
  var hi = srcs().map(function (s) { var x = dayOf(s, today); return x && x.tmax_c; }).filter(function (v) { return v != null; });
  if (hi.length) card('Highs today, across the sources', r0(Math.min.apply(null, hi)) + ' to ' + r0(Math.max.apply(null, hi)), '°C',
    'each at its own height', 'var(--color-border-line)');
}

export function renderDetail() {
  $('ridedetail').hidden = !state.open;
  $('ridetoggle').textContent = state.open ? 'Hide the day table' : 'Show the day table';
  if (!state.open) return;
  if (!state.day) state.day = dates(1)[0];
  $('detail-h').textContent = dayName(state.day) + ' in detail';
  var thead = $('detail').querySelector('thead'), tbody = $('detail').querySelector('tbody'); clear(thead); clear(tbody);
  thead.appendChild(h('tr', {},
      ['Source', 'Type of day', 'Score', 'Snow (cm)', 'Snow, last 24 h', 'High / low (°C)', 'Feels like, avg / coldest (°C)', 'Freezing level (m)',
        'Sun (%)', 'Wind / gusts (km/h)', 'Morning / afternoon score'].map(function (c) { return h('th', { text: c }); })));
  var cs = consensus(state.day);
  if (cs) tbody.appendChild(h('tr', { style: 'font-weight:600' },
      [h('td', { text: 'All forecasts (average of ' + cs.n + ')' }), h('td', { text: cs.type }), h('td', { text: String(cs.score) }),
        h('td', { text: '–' }), h('td', { text: cs.fresh == null ? '–' : String(Math.round(cs.fresh * 10) / 10) }),
        h('td', { text: cs.tmax == null ? '–' : r0(cs.tmax) + ' high' }),
        h('td', { text: cs.feels == null ? '–' : r0(cs.feels) + (cs.feelsMin != null ? ' / ' + r0(cs.feelsMin) : '') }), h('td', { text: '–' }),
        h('td', { text: cs.sun == null ? '–' : r0(cs.sun) + '%' }),
        h('td', { text: cs.wind == null ? '–' : r0(cs.wind) + (cs.gust != null ? ' / ' + r0(cs.gust) : '') }),
        h('td', { text: cs.am == null || cs.pm == null ? '–' : r0(cs.am) + ' / ' + r0(cs.pm) })]));
  srcs().forEach(function (s) {
    var d = dayOf(s, state.day); if (!d) return; var r = d.ride;
    var sc = h('td', { text: r ? String(r.score) : '–' }); if (r && r.partial) sc.style.textDecoration = 'underline dotted';
    tbody.appendChild(h('tr', {}, [
      h('td', {}, [s.label]), h('td', { text: r ? r.type : '–' }), sc,
      h('td', { text: d.snow_cm == null ? '–' : (isEst(s) && d.snow_cm > 0 ? '~' : '') + d.snow_cm }),
      h('td', { text: r ? String(r.fresh_cm) : '–' }),
      h('td', { text: d.tmax_c == null ? '–' : r0(d.tmax_c) + ' / ' + r0(d.tmin_c) }),
      h('td', { text: r && r.feels_c != null ? r0(r.feels_c) + (r.feels_min_c != null ? ' / ' + r0(r.feels_min_c) : '') : '–' }),
      h('td', { text: d.freeze_m == null ? '–' : String(d.freeze_m) }),
      h('td', { text: d.sun_pct == null ? '–' : d.sun_pct + '%' }),
      h('td', { text: d.wind_kmh == null ? '–' : r0(d.wind_kmh) + (d.gust_kmh != null ? ' / ' + r0(d.gust_kmh) : '') }),
      h('td', { text: r && r.parts && r.parts.am && r.parts.pm ? r.parts.am.score + ' / ' + r.parts.pm.score : '–' })
    ]));
  });
}
