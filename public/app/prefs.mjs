// "Your idea of a good day": the visitor settings, saved in this browser and re-scored with public/ride-core.mjs.
import { $, h, clear } from './dom.mjs';
import { state, RideCore } from './state.mjs';

/* ---------- Your idea of a good day: settings ---------- */
/* Five settings change how a day is scored for the person who chose them; every day is re-scored in the browser with the shared
   scoring code (public/ride-core.mjs). Nothing chosen is the site's own view. The choice is saved in this browser and can be shared as a
   link (?prefs=powder:love,wind:hate). The accuracy log and the morning/afternoon comparison always use the site's view. */
export var PREF_UI = [
  { key: 'powder', label: 'Powder',
    hint: ['Fresh snow on the ground. ', ['Love it'], ' gives powder days a big boost. ', ['Don\u2019t care'], ' ignores it.'],
    choices: [['love', 'Love it'], ['dontcare', 'Don\u2019t care']] },
  { key: 'sunshine', label: 'Sunshine',
    hint: ['How much blue sky counts. ', ['Love it'], ' rewards sun more and caps grey days lower. ', ['Doesn\u2019t impact my day'],
      ' ignores the sun and lets grey days score fully.'], choices: [['love', 'Love it'], ['nosun', 'Doesn\u2019t impact my day']] },
  { key: 'wind', label: 'Wind',
    hint: ['How much wind and gusts spoil a day. ', ['Hate it'], ' counts them more. ', ['Don\u2019t care'],
      ' counts them less, but lift-closing storms still count.'], choices: [['hate', 'Hate it'], ['dontcare', 'Don\u2019t care']] },
  { key: 'cold', label: 'Cold',
    hint: ['Takes points off when it feels very cold. ', ['Feel the cold'], ' adds the penalty. Leave it off if you just add layers.'],
    choices: [['feel', 'Feel the cold']] },
  { key: 'falling', label: 'Snow falling',
    hint: ['Snow coming down while you ride. ', ['Love it'], ' rewards light snow and forgives heavy snow more. ', ['Prefer dry'],
      ' gives no bonus and punishes heavy snow harder.'], choices: [['love', 'Love it'], ['dry', 'Prefer dry']] }
];
export function prefsChanged(p) { return Object.keys(p).some(function (k) { return p[k] !== 'standard' && !(k === 'cold' && p[k] === 'layers'); }); }
export function prefsToText(p) {
  return Object.keys(p).filter(function (k) { return p[k] !== 'standard'; }).map(function (k) { return k + ':' + p[k]; }).join(','); }
export function prefsFromText(t) { var o = {};
  String(t || '').split(',').forEach(function (kv) { var a = kv.split(':'); if (a.length === 2) o[a[0]] = a[1]; }); return o; }
export function loadPrefs() {
  var fromUrl = null;
  try { fromUrl = new URLSearchParams(location.search).get('prefs'); } catch (e) { /* old browser */ }
  var raw = fromUrl;
  if (raw == null) { try { raw = localStorage.getItem('kd-prefs'); } catch (e) { raw = null; } }
  state.prefs = RideCore.normalizeSettings(prefsFromText(raw));
  if (fromUrl != null) savePrefs(); // a link opened on a new device keeps its settings there
}
export function savePrefs() { try { localStorage.setItem('kd-prefs', prefsToText(state.prefs));
    } catch (e) { /* private mode: it just will not be remembered */ } }
export function applyPrefs() {
  state.view = null;
  if (!RideCore || !state.latest || !prefsChanged(state.prefs)) return;
  function copy(o) { var c = {}; for (var k in o) c[k] = o[k]; return c; }
  state.view = { sources: state.latest.sources.map(function (s) {
    var c = copy(s);
    c.days = s.days.map(function (d) {
      if (!d.ride || !d.ride.in) return d;
      var inp = copy(d.ride.in); inp.feels = d.ride.feels_c;
      var q = RideCore.rate(inp, state.prefs), r = copy(d.ride), e = copy(d);
      r.score = q.score; r.type = q.type; r.windy = q.windy; r.capped = q.capped; r.wind_label = q.wind_label;
      r.parts = null; // the morning and afternoon scores are only worked out for the site's view
      e.ride = r; return e;
    });
    return c;
  }) };
}
export function changePrefs(next, renderAll) { state.prefs = RideCore.normalizeSettings(next); savePrefs(); applyPrefs(); renderAll(); }
export function renderPrefs(renderAll) {
  var box = $('prefs'); if (!box) return; clear(box);
  if (!RideCore || !state.latest) return; // without the shared module there is no settings button
  var on = prefsChanged(state.prefs);
  var btn = h('button', { type: 'button', class: 'kd-btn', 'aria-expanded': state.prefsOpen ? 'true' : 'false', 'aria-controls': 'prefspanel',
      text: 'Your idea of a good day' });
  btn.addEventListener('click', function () { state.prefsOpen = !state.prefsOpen; renderPrefs(renderAll); });
  var bar = h('div', { class: 'kd-prefs-bar' }, [btn]);
  if (on) bar.appendChild(h('span', { class: 'kd-prefs-chip', text: 'Showing your settings: scores and picks differ from the site\u2019s view' }));
  box.appendChild(bar);
  if (!state.prefsOpen) return;
  var panel = h('div', { class: 'kd-prefs-panel', id: 'prefspanel' });
  panel.appendChild(h('p', { class: 'kd-note', style: 'margin-top: 0',
        text: 'Change what a good day means to you. Every day is re-scored here in your browser, and the chart, picks and tables follow. Nothing chosen means the site\u2019s view.' }));
  PREF_UI.forEach(function (s) {
    var fs = h('fieldset', {},
      [h('legend', { text: s.label }),
        h('p', { class: 'kd-hint' }, s.hint.map(function (t) { return typeof t === 'string' ? t : h('strong', { text: t[0] }); }))]);
    var row = h('div', { class: 'kd-prefs-choices' });
    s.choices.forEach(function (c) {
      var pressed = state.prefs[s.key] === c[0];
      var bt = h('button', { type: 'button', class: 'kd-btn', 'aria-pressed': pressed ? 'true' : 'false', text: c[1] });
      // pressing a pressed button clears it (back to the site's view); pressing the other one swaps
      bt.addEventListener('click',
        function () { var n = {}; for (var k in state.prefs) n[k] = state.prefs[k]; n[s.key] = pressed ? 'standard' : c[0];
          changePrefs(n, renderAll); });
      row.appendChild(bt);
    });
    fs.appendChild(row); panel.appendChild(fs);
  });
  var status = h('span', { class: 'kd-note', 'aria-live': 'polite', text: '' });
  var reset = h('button', { type: 'button', class: 'kd-btn', text: 'Clear my choices' });
  reset.addEventListener('click', function () { changePrefs({}, renderAll); });
  var share = h('button', { type: 'button', class: 'kd-btn', text: 'Copy my settings link' });
  share.addEventListener('click', function () {
    var url = location.origin + location.pathname + (prefsToText(state.prefs) ? '?prefs=' + prefsToText(state.prefs) : '');
    var done = function (ok) { status.textContent = ok ? 'Link copied. Open it on another device to use the same settings there.' : 'Copy this link: ' + url; };
    try { navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
  });
  panel.appendChild(h('div', { class: 'kd-prefs-actions' }, [reset, share, status]));
  panel.appendChild(h('p', { class: 'kd-note',
        text: 'Saved in this browser only. The accuracy section and the morning and afternoon comparison always use the site\u2019s view.' }));
  box.appendChild(panel);
}
