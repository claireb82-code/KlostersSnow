// The day-by-day table: one row per source, one column per day.
import { $, h, clear } from './dom.mjs';
import { dayName, r0, runTitle } from './format.mjs';
import { state, srcs, dates, dayOf, isEst, rowName, GROUPS, BAND_CLS, Combine } from './state.mjs';
import { consensus } from './ride.mjs';

/* ---------- day by day matrix ---------- */
export var METRICS = [
  { id: 'ride', label: 'Ride score', note: 'Rating out of 100 for each source. Green 60 or more, grey 40 to 59, red under 40.' },
  { id: 'snow', label: 'Snow (cm)', note: 'Snow during the calendar day. ~ means estimated from precipitation and temperature.' },
  { id: 'temp', label: 'High / low (°C)', note: 'Warmest and coldest hour of the day at each source\'s own height.' },
  { id: 'freeze', label: 'Freezing level (m)', note: 'Average 0 °C level over riding hours. ECMWF does not give it.' },
  { id: 'sun', label: 'Sun (%)', note: 'Share of 09:00 to 15:00 with sun (sunshine minutes, or one minus cloud cover where a source has none).' },
  { id: 'wind', label: 'Wind / gusts (km/h)', note: 'Average wind and strongest gust, 09:00 to 15:00, 10 m above ground.' }
];
function cell(metric, s, d) {
  var td = h('td', { class: 'na', text: '–' }); if (!d) return { td: td, v: null };
  var v = null, text = null, cls = '', title = null;
  if (metric === 'ride') { if (d.ride) { v = d.ride.score; text = String(v); cls = BAND_CLS[Combine.band(v)];
      title = d.ride.type + '. Snow in the last 24 h ' + d.ride.fresh_cm + ' cm, the 24 h before ' + d.ride.older_cm + ' cm, while riding '
      + d.ride.during_cm + ' cm.'; } }
  else if (metric === 'snow') {
  if (d.snow_cm != null) { v = d.snow_cm; text = (isEst(s) && v > 0 ? '~' : '') + v; cls = v >= 10 ? 's3' : v >= 3 ? 's2' : v > 0 ? 's1' : 'na';
      title = (isEst(s) ? 'Estimated from ' : 'Model snowfall, ') + d.precip_mm + ' mm precipitation'; } }
  else if (metric === 'temp') { if (d.tmax_c != null) { v = d.tmax_c; text = r0(d.tmax_c) + ' / ' + r0(d.tmin_c); } }
  else if (metric === 'freeze') { if (d.freeze_m != null) { v = d.freeze_m; text = String(d.freeze_m); } }
  else if (metric === 'sun') { if (d.sun_pct != null) { v = d.sun_pct; text = d.sun_pct + '%'; } }
  else if (metric === 'wind') { if (d.wind_kmh != null) { v = d.wind_kmh; text = r0(d.wind_kmh) + (d.gust_kmh != null ? ' / ' + r0(d.gust_kmh) : ''); } }
  if (text == null) return { td: td, v: null };
  td = h('td', { class: cls, text: text }); if (title) td.title = title;
  if (metric === 'ride' && d.ride && d.ride.partial) td.style.textDecoration = 'underline dotted';
  return { td: td, v: v };
}
export function renderMatrix(pickDay) {
  var ds = dates(), m = METRICS.filter(function (x) { return x.id === state.metric; })[0];
  $('tabnote').textContent = m.note;
  var thead = $('matrix').querySelector('thead'), tbody = $('matrix').querySelector('tbody'); clear(thead); clear(tbody);
  var hr = h('tr', {}, [h('th', { text: 'Source and height' })]);
  ds.forEach(function (d) {
    var th = h('th', { class: 'click' + (d === state.day && state.open ? ' sel' : ''), tabindex: '0', text: dayName(d),
        title: 'Open the detail for this day' });
    th.addEventListener('click', function () { pickDay(d); });
    th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickDay(d); } });
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  var vals = {};
  if (state.metric === 'ride') {
    var cr = h('tr', { style: 'font-weight:600' }, [h('td', {}, ['All forecasts', h('small', { text: 'average of the forecasts' })])]);
    ds.forEach(function (d) { var c = consensus(d);
        cr.appendChild(c ? h('td', { class: BAND_CLS[Combine.band(c.score)], text: String(c.score),
          title: c.type + '. ' + c.good + ' of ' + c.n + ' forecasts rate it 60 or more.' }) : h('td', { class: 'na', text: '–' })); });
    tbody.appendChild(cr);
  }
  GROUPS.forEach(function (g) {
    var list = srcs().filter(function (s) { return s.group === g[0]; }); if (!list.length) return;
    tbody.appendChild(h('tr', { class: 'grp' }, [h('td', { colspan: String(ds.length + 1), text: g[1] })]));
    list.forEach(function (s) {
      var nm = rowName(s), rh = h('td', { title: runTitle(s) }, [nm]);
      if (!/ m$/.test(nm)) rh.appendChild(h('small', { text: s.elevation_m + ' m' }));
      if (s.stale) rh.appendChild(h('small', { class: 'stale-row', text: 'old data' }));
      var tr = h('tr', {}, [rh]);
      ds.forEach(function (d) { var c = cell(state.metric, s, dayOf(s, d)); if (c.v != null) (vals[d] = vals[d] || []).push(c.v); tr.appendChild(c.td); });
      tbody.appendChild(tr);
    });
  });
  var sp = h('tr', { class: 'spread' }, [h('td', { text: 'Spread across sources' })]);
  ds.forEach(function (d) { var v = vals[d];
      sp.appendChild(h('td', { text: v && v.length > 1 ? r0(Math.min.apply(null, v)) + ' to ' + r0(Math.max.apply(null, v)) : '–' })); });
  tbody.appendChild(sp);
}
