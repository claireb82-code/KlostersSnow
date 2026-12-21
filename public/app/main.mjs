// The dashboard page: loads the data and the two shared modules, then draws every part. The parts are in the other files of this folder
// (state, dom, format, ride, charts, matrix, slf, prefs, accuracy, lifts); the scoring maths is in ../ride-core.mjs and ../combine-core.mjs.
import { $, h, clear, wireScrollCue } from './dom.mjs';
import { state, dates, RideCore, setRideCore, setCombine, Combine, GROUP_NAME } from './state.mjs';
import { renderTake, renderToday, renderPicks, renderGlance, renderDetail } from './ride.mjs';
import { renderCharts } from './charts.mjs';
import { METRICS, renderMatrix } from './matrix.mjs';
import { renderSlf } from './slf.mjs';
import { loadPrefs, applyPrefs, renderPrefs } from './prefs.mjs';
import { renderAccuracy, wireAccuracy, accuracyAfterReload } from './accuracy.mjs';
import { loadLifts } from './lifts.mjs';

/* ---------- the day table behind the ride chart ---------- */
function pickDay(d) {
  if (state.day === d && state.open) { state.open = false; } else { state.day = d; state.open = true; }
  renderDetail(); renderCharts(pickDay); renderMatrix(pickDay);
  // when the table opens below the fold, bring it up to the middle of the screen so a click on a bar visibly does something
  // (and the chart stays partly in view to pick another day)
  if (state.open) { var r = $('ridedetail').getBoundingClientRect();
    if (r.top > window.innerHeight * 0.6) window.scrollBy({ top: r.top - window.innerHeight * 0.4, behavior: 'smooth' }); }
}
function renderAll() { renderPrefs(renderAll); renderTake(); renderToday(); renderPicks(); renderGlance(); renderCharts(pickDay); renderDetail();
  renderSlf(); renderMatrix(pickDay); renderAccuracy(); }

function init() {
  Array.prototype.forEach.call(document.querySelectorAll('.kd-scroll, .kd-chart'), wireScrollCue);
  var tabs = $('tabs');
  METRICS.forEach(function (m) {
    var btn = h('button', { type: 'button', class: 'kd-btn', 'aria-pressed': m.id === state.metric ? 'true' : 'false', text: m.label });
    btn.addEventListener('click',
      function () { state.metric = m.id;
        Array.prototype.forEach.call(tabs.children, function (x) { x.setAttribute('aria-pressed', x === btn ? 'true' : 'false'); }); renderMatrix();
        });
    tabs.appendChild(btn);
  });
  $('matrixtoggle').addEventListener('click', function () {
    var open = $('matrixbody').hidden;
    $('matrixbody').hidden = !open;
    this.setAttribute('aria-expanded', String(open));
    this.textContent = open ? "Hide each source's numbers" : "Show each source's numbers";
  });
  wireAccuracy();
  $('more').addEventListener('click', function () {
    state.days = state.days === 10 ? 16 : 10;
    this.textContent = state.days === 10 ? 'Show all 16 days' : 'Show 10 days'; this.setAttribute('aria-pressed', state.days === 16 ? 'true' : 'false');
    renderCharts(pickDay); renderMatrix(pickDay);
  });
  $('ridetoggle').addEventListener('click',
    function () { state.open = !state.open; if (state.open && !state.day) state.day = dates(1)[0]; renderDetail(); renderCharts(pickDay);
      renderMatrix(pickDay); });
  $('credits').textContent = 'Sources: MeteoSwiss (open data, "Source: MeteoSwiss"), Open-Meteo.com weather data (CC BY 4.0), MET Norway (CC BY 4.0), SLF avalanche bulletin and IMIS stations, lift status from Davos Klosters Mountains. No logins and no tracking. If you choose your own settings, they are saved in this browser only. Forecasts are models, not promises: check the SLF bulletin and local conditions before you ride.';
  document.addEventListener('pointerdown', function (ev) {
    Array.prototype.forEach.call(document.querySelectorAll('.kd-tip'),
      function (t) { if (!t.hidden && !t.parentNode.contains(ev.target)) { t.hidden = true;
          Array.prototype.forEach.call(t.parentNode.querySelectorAll('.kd-focus'), function (f) { f.style.display = 'none'; }); } });
  });
  var timer; window.addEventListener('resize',
    function () { clearTimeout(timer); timer = setTimeout(function () { if (state.latest) renderCharts(pickDay); }, 150); });
  function load(attempt) {
    var busy = false;
    function get(url) {
      return fetch(url).then(function (r) { var x = r.headers.get('X-Refresh'); if (x === 'started' || x === 'busy') busy = true;
          return r.ok ? r.json() : null; }).catch(function () { return null; });
    }
    var core = import('../ride-core.mjs').then(function (m) { setRideCore(m); }).catch(function () { setRideCore(null); });
    var comb = import('../combine-core.mjs').then(function (m) { setCombine(m); }).catch(function () { setCombine(null); });
    Promise.all([get('/api/data'), core, comb]).then(function (res) {
      if (!Combine) {
        $('updated').textContent = 'The page could not load part of its own code, so there is no rating to show. Please reload the page; if it stays like this, try again later.';
        $('takeaway').textContent = ''; return;
      }
      var up = $('updated');
      if (!res[0] || !res[0].sources) {
        up.textContent = 'No data yet. The first refresh starts at the next scheduled time (08:05 Zurich time, then every 4 hours).';
        $('takeaway').textContent = ''; if (busy && attempt < 4) setTimeout(function () { load(attempt + 1); }, 45000); return; }
      state.latest = res[0];
      if (RideCore) { loadPrefs(); applyPrefs(); }
      var t = new Date(state.latest.generated_at);
      up.textContent = 'Multiple Forecasts side by side, plus the SLF avalanche bulletin. Updated '
      + t.toLocaleString('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      + ' Zurich time, every 4 hours.'
      + (busy ? ' Refreshing now: this page updates itself in a minute.' : '');
      var ban = $('banners'); clear(ban);
      if (Date.now() - t.getTime() > 36 * 3600e3) ban.appendChild(h('div',
          { class: 'kd-banner', text: 'This data is more than a day and a half old: the scheduled refresh may have failed.' }));
      var failed = []; (state.latest.errors || []).forEach(function (e) { var g = GROUP_NAME[e.group] || e.group; if (failed.indexOf(g) < 0) failed.push(g); });
      if (failed.length) ban.appendChild(h('div',
          { class: 'kd-banner', text: 'Could not update ' + failed.join(' and ')
            + ' on the last refresh, so the last good data is shown instead. Rows from a source that did not update are marked "old data".' }));
      renderAll();
      if (attempt) accuracyAfterReload();
      if (busy && attempt < 4) setTimeout(function () { load(attempt + 1); }, 45000);
    });
  }
  load(0);
  loadLifts(); // on its own: the forecasts never wait for it
}
init();
