// The accuracy section: scoreboard, measurements, log and the Open-Meteo history. Fetched the first time the section is opened.
// All the accuracy code of the page is here; only main.mjs uses it (so it can be removed in one piece).
import { $, h, b, clear, sentence } from './dom.mjs';
import { dayName } from './format.mjs';

/* ---------- accuracy ---------- */
/* The accuracy part of the page's state (nothing else reads it). */
export var ax = { acc: null, accState: 'idle', accStale: true, accBusy: false, accAgain: false, lead: 'all' };
function ts(v) { return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v); }
function missCell(m, unit) { return m ? m.mae + (unit || '') + ' (' + ts(m.bias) + ')' : '–'; }
/* Open-Meteo's own archive of what its models said 1 and 3 days ahead, scored against the same stations. Shown apart from
   the scoreboard: MeteoSwiss and Met.no cannot be rebuilt, so this says nothing about which source is best overall. */
function renderHistory(A) {
  var sec = $('history-section'), t = $('historytable'), H = A && A.summary && A.summary.history;
  clear(t.querySelector('thead')); clear(t.querySelector('tbody'));
  if (!H || !H.scored_days || !H.sources || !H.sources.length) { sec.hidden = true; return; }
  sec.hidden = false;
  var comb = H.combined && H.combined.all;
  var tail = comb ? [b(comb.mae + ' points'), ' on average and gave the same verdict (good, mixed or poor) on ', b(comb.band_hit + '%'),
    ' of days.'] : ['too little to say.'];
  sentence($('historyline'), ['Over ', b(H.scored_days + ' days'), ' (', dayName(H.first_day), ' to ', dayName(H.last_day), '), the ',
      b('Open-Meteo'), ' models\' ride rating, combined as an average, missed the one worked out from measurements by ']
    .concat(tail, [' This is a first look, not a ranking of sources.']));
  t.querySelector('thead').appendChild(h('tr', {},
      ['Source', 'Height (m)', 'Days', 'Highs (°C)', 'Lows (°C)', 'Wet or dry right', 'Rain or snow (mm)', 'Sun (% pts)', 'Wind (km/h)',
        'Gusts (km/h)', 'Ride rating (points)', 'Same verdict'].map(function (c) { return h('th', { text: c }); })));
  H.sources.forEach(function (x) {
    var m = x.by_lead.all;
    t.querySelector('tbody').appendChild(h('tr', {},
        [h('td', { text: x.label }), h('td', { text: String(x.elevation_m) }), h('td', { text: String(m ? m.n : 0) }),
      h('td', { text: missCell(m && m.tmax) }), h('td', { text: missCell(m && m.tmin) }),
      h('td', { text: m && m.precip ? m.precip.wet_hit + '%' : '–' }), h('td', { text: missCell(m && m.precip) }),
      h('td', { text: missCell(m && m.sun) }), h('td', { text: missCell(m && m.wind) }), h('td', { text: missCell(m && m.gust) }),
      h('td', { text: missCell(m && m.ride) }), h('td', { text: m && m.ride ? m.ride.band_hit + '%' : '–' })]));
  });
  $('historynote').textContent = 'Rebuilt in one go from Open-Meteo\'s archive of earlier model runs (what each model said 1 and 3 days before), not saved at the time, and counted separately from the scoreboard above. Only Open-Meteo keeps such an archive, so MeteoSwiss and Met.no are missing and the sources cannot be ranked against each other from this. ECMWF IFS has no snowfall or gust figures in that archive, so its snow is estimated from precipitation and temperature (the same way as for MeteoSwiss and Met.no) and it has no gust row; the archived runs may also differ a little from the live ones. The ride rating uses the current formula throughout. Same units and measurements as the scoreboard. Weather data by Open-Meteo.com (CC BY 4.0).';
}

/* The accuracy data is fetched the first time the section is opened, and again when it is outdated. Never two requests at once. */
export function fetchAccuracy() {
  if (ax.accBusy) { ax.accAgain = true; return; }
  ax.accBusy = true; ax.accStale = false; ax.accAgain = false;
  if (!ax.acc) ax.accState = 'loading';
  renderAccuracy();
  fetch('/api/data?part=accuracy').then(function (r) {
    if (r.ok) return r.json().then(function (j) { return { data: j }; });
    if (r.status === 404) return r.json().then(function (j) { return { empty: !!(j && j.empty) }; });
    return {};
  }).catch(function () { return {}; }).then(function (res) {
    ax.accBusy = false;
    if (res.data) { ax.acc = res.data; ax.accState = 'ready'; }
    else if (res.empty) { ax.acc = null; ax.accState = 'empty'; }
    else { ax.accStale = true; if (!ax.acc) ax.accState = 'failed'; }
    renderAccuracy();
    if (res.data && ax.accAgain && !$('accuracybody').hidden) fetchAccuracy();
    ax.accAgain = false;
  });
}

/* Until a day has been scored the scoreboard would be a wall of dashes: show only the one-line status. */
function showScoreboard(on) {
  var sc = $('scoretable');
  [$('leadtabs'), $('scorenote'), sc.closest('.kd-sw-wrap') || sc.closest('.kd-scroll')].forEach(function (n) { if (n) n.hidden = !on; });
}

function renderVerdict(v, S, comb) {
  var parts = [];
  if (!S.scored_days) {
    parts = [b(S.pending_rows),
      ' forecasts are saved and waiting for their day to pass. Each is checked against what the MeteoSwiss stations at Weissfluhjoch and Davos measure, so the first results appear after the first full day.'];
  } else {
    var span = S.scored_days + (S.scored_days === 1 ? ' day' : ' days');
    if (comb) {
      parts = ['Over ', b(span), ' checked so far, the combined ride rating missed the rating worked out from measurements by ',
        b(comb.mae + ' points'), ' on average, and gave the same verdict (good, mixed or poor) on ', b(comb.band_hit + '%'), ' of days.'];
      var best = S.best_single;
      if (best && best.mae != null) parts.push(comb.mae < best.mae ? ' That beats every single source (the best, ' + best.label
        + ', missed by ' + best.mae + ').' : comb.mae === best.mae ? ' That equals the best single source (' + best.label + ').'
        : ' The best single source, ' + best.label + ', did better with a miss of ' + best.mae + ', so the average is not winning yet.');
    } else parts = ['Over ', b(span), ' checked so far; the combined rating needs at least two sources on the same day to be compared.'];
    var worst = null;
    S.sources.forEach(function (x) {
      ['tmax', 'tmin'].forEach(function (f) { var m = x.by_lead.all[f];
          if (m && m.n >= 3 && Math.abs(m.bias) >= 2.5
          && (!worst || Math.abs(m.bias) > Math.abs(worst.bias))) worst = { label: x.label, bias: m.bias, f: f }; }); });
    if (worst) parts.push(' Biggest steady error: ' + worst.label + ' runs ' + Math.abs(worst.bias) + ' °C too '
      + (worst.bias > 0 ? 'warm' : 'cold') + ' on ' + (worst.f === 'tmax' ? 'daytime highs' : 'overnight lows') + '.');
    if (S.scored_days < 28) parts.push(' Only ' + S.scored_days
      + ' of the roughly 28 days needed before differences between sources mean much: read this as an early hint.');
  }
  sentence(v, parts);
}

function renderLeadTabs() {
  var lt = $('leadtabs');
  if (!lt.children.length) {
    [['all', 'Both ranges'], [1, '1 day ahead'], [3, '3 days ahead']].forEach(function (o) {
      var btn = h('button', { type: 'button', class: 'kd-btn', 'aria-pressed': String(o[0]) === String(ax.lead) ? 'true' : 'false', text: o[1] });
      btn.addEventListener('click',
        function () { ax.lead = o[0]; Array.prototype.forEach.call(lt.children,
            function (x) { x.setAttribute('aria-pressed', x === btn ? 'true' : 'false'); }); renderAccuracy(); });
      lt.appendChild(btn);
    });
  }
}

function renderScoreboard(sc, S, comb, key) {
  var shown = S.sources;
  var heads = ['Source', 'Height (m)', 'Checked against', 'Days', 'Highs (°C)', 'Lows (°C)', 'Wet or dry right', 'Rain or snow (mm)',
    'Sun (% pts)', 'Wind (km/h)', 'Gusts (km/h)', 'Ride rating (points)', 'Same verdict', 'Snow (cm)'];
  sc.querySelector('thead').appendChild(h('tr', {}, heads.map(function (c) { return h('th', { text: c }); })));
  var tb = sc.querySelector('tbody');
  var dash = function () { return h('td', { class: 'na', text: '–' }); };
  tb.appendChild(h('tr', { class: 'grp' },
      [h('td', { text: 'All forecasts, combined (average)' })].concat([1, 2, 3, 4, 5, 6, 7, 8, 9].map(function () { return dash(); })).concat([
    h('td', { text: comb ? comb.mae + ' (' + ts(comb.bias) + ')' : '–' }), h('td', { text: comb ? comb.band_hit + '%' : '–' }), dash()])));
  shown.forEach(function (x) {
    var m = x.by_lead[key], n = m ? m.n : 0;
    tb.appendChild(h('tr', {}, [
      h('td', { text: x.label }), h('td', { text: String(x.elevation_m) }), h('td', { text: x.station === 'WFJ' ? 'Weissfluhjoch' : 'Davos' }),
      h('td', { text: String(n) }),
      h('td', { text: missCell(m && m.tmax) }), h('td', { text: missCell(m && m.tmin) }),
      h('td', { text: m && m.precip ? m.precip.wet_hit + '%' : '–' }), h('td', { text: missCell(m && m.precip) }),
      h('td', { text: missCell(m && m.sun) }), h('td', { text: missCell(m && m.wind) }), h('td', { text: missCell(m && m.gust) }),
      h('td', { text: missCell(m && m.ride) }), h('td', { text: m && m.ride ? m.ride.band_hit + '%' : '–' }),
      h('td', { text: m && m.snow ? m.snow.mae + ' (' + ts(m.snow.bias) + ')' : '–' })
    ]));
  });
  $('scorenote').textContent = 'Each cell is the average miss, with the average direction in brackets: + means the forecast ran too high (warm, wet, sunny, windy, or rated too well), − too low. Days is how many forecasts were checked. "Wet or dry right" counts days where the forecast and the measurement agreed on at least 1 mm of precipitation. The ride rating is the same score the page uses, worked out on the measurements at each source\'s height; "same verdict" means good (60+), mixed (40–59) or poor (under 40) matched. Snowfall is a secondary check against the rise in snow depth (SLF Madrisa and Gatschiefer for mountain sources, Davos for the others), which understates fresh snow as it settles. Measurements come from Weissfluhjoch (2691 m) and Davos (1594 m), the nearest MeteoSwiss stations, not Klosters itself.';
}

function fmtCell(x) { return x == null ? '–' : String(x); }

function renderMeasured(ms, S) {
  ms.querySelector('thead').appendChild(h('tr', {},
      ['Day', 'Station', 'High (°C)', 'Low (°C)', 'Precip (mm)', 'Sun 09–15 (%)', 'Wind (km/h)', 'Gust (km/h)',
        'Snow depth (cm)'].map(function (c) { return h('th', { text: c }); })));
  var rows = [];
  Object.keys(S.measured || {}).forEach(function (k) { S.measured[k].days.forEach(function (d) { rows.push({ d: d, st: S.measured[k] }); }); });
  rows.sort(function (a, c) { return a.d.date < c.d.date ? 1 : a.d.date > c.d.date ? -1 : (a.st.elevation_m < c.st.elevation_m ? 1 : -1); });
  var f = fmtCell;
  rows.forEach(function (r) { ms.querySelector('tbody').appendChild(h('tr', {},
        [h('td', { text: dayName(r.d.date) }), h('td', { text: r.st.name + ' ' + r.st.elevation_m + ' m' }), h('td', { text: f(r.d.tmax_c) }),
        h('td', { text: f(r.d.tmin_c) }), h('td', { text: f(r.d.precip_mm) }), h('td', { text: f(r.d.sun_pct) }), h('td', { text: f(r.d.wind_kmh) }),
        h('td', { text: f(r.d.gust_kmh) }), h('td', { text: f(r.d.hs_cm) })])); });
  if (!rows.length) ms.querySelector('tbody').appendChild(h('tr', {}, [h('td', { text: 'No measurements yet.' })]));
  $('measurednote').textContent = 'The last complete days at the two MeteoSwiss stations used as the truth. Wind and sun are averages over 09:00 to 15:00, gusts the highest in that window. Weissfluhjoch has no snow depth reading. Source: MeteoSwiss.';
}

function renderLog(lg, A) {
  var f = fmtCell;
  lg.querySelector('thead').appendChild(h('tr', {},
      ['Day forecast', 'Source', 'Days ahead', 'Rating', 'High (°C)', 'Low (°C)', 'Precip (mm)', 'Sun (%)', 'Wind (km/h)',
        'Status'].map(function (c) { return h('th', { text: c }); })));
  var pair = function (a, o) { return f(a) + (o == null ? '' : ' → ' + o); };
  A.rows.filter(function (r) { return r.status !== 'snow_only'; }).slice().sort(function (a, c) {
    return a.target_date < c.target_date ? 1 : a.target_date > c.target_date ? -1 : (a.source < c.source ? -1 : 1);
      }).slice(0, 150).forEach(function (r) {
    var o = r.obs || {};
    lg.querySelector('tbody').appendChild(h('tr', {},
        [h('td', { text: dayName(r.target_date) }), h('td', { text: r.source }), h('td', { text: String(r.lead_days) }),
      h('td', { text: pair(r.fc.ride_score, o.ride_score) }), h('td', { text: pair(r.fc.tmax_c, o.tmax_c) }), h('td', { text: pair(r.fc.tmin_c, o.tmin_c) }),
      h('td', { text: pair(r.fc.precip_mm, o.precip_mm) }), h('td', { text: pair(r.fc.sun_pct, o.sun_pct) }),
      h('td', { text: pair(r.fc.wind_kmh, o.wind_kmh) }), h('td', { class: 'kd-st-' + r.status, text: r.status })]));
  });
}

export function renderAccuracy() {
  var A = ax.acc, v = $('verdict'), sc = $('scoretable'), lg = $('logtable'), ms = $('measuredtable');
  [sc, lg, ms].forEach(function (t) { clear(t.querySelector('thead')); clear(t.querySelector('tbody')); });
  renderHistory(A);
  /* Nothing loaded yet: say what is going on, never an empty scoreboard. A log that does not exist yet ('empty') falls through to the sentence below. */
  if (!A && ax.accState !== 'empty') {
    showScoreboard(false);
    if (ax.accState === 'loading') v.textContent = 'Loading the accuracy check...';
    else if (ax.accState === 'failed') {
      var retry = h('button', { type: 'button', class: 'kd-btn', text: 'Try again' });
      retry.addEventListener('click', function () { fetchAccuracy(); });
      sentence(v, ['The accuracy check could not be loaded. ', retry]);
    } else v.textContent = '';
    return;
  }
  if (!A || !A.rows || !A.rows.length || !A.summary) { v.textContent = 'The accuracy log starts with the first refresh.'; showScoreboard(false); return; }
  var S = A.summary, lead = ax.lead, key = lead === 'all' ? 'all' : String(lead);
  showScoreboard(!!S.scored_days);
  var comb = S.combined && S.combined[key];
  renderVerdict(v, S, comb);
  renderLeadTabs();
  renderScoreboard(sc, S, comb, key);
  renderMeasured(ms, S);
  renderLog(lg, A);
}

/* The open and close buttons of the section; the data is fetched when it is opened and out of date. */
export function wireAccuracy() {
  function setAccuracy(open) {
    $('accuracybody').hidden = !open;
    $('accuracytoggle').setAttribute('aria-expanded', String(open));
    $('accuracytoggle').textContent = open ? 'Hide the accuracy check' : 'Show the accuracy check';
    if (open && ax.accStale) fetchAccuracy();
  }
  $('accuracytoggle').addEventListener('click', function () { setAccuracy($('accuracybody').hidden); });
  $('accuracyclose').addEventListener('click', function () { setAccuracy(false); $('accuracy').scrollIntoView({ block: 'start' }); });
}

/* After the data was loaded again (a refresh was running): fetch the accuracy data anew if it is open, else when it is next opened. */
export function accuracyAfterReload() {
  if ($('accuracybody').hidden) ax.accStale = true; else fetchAccuracy();
}
