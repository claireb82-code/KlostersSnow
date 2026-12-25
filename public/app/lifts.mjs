// "On the mountain now": how many lifts are open at Madrisa and Parsenn, from /api/lifts (Davos Klosters Mountains' own page).
// Loaded on its own after the page starts, so it never holds up the forecasts; any failure says "unavailable" and keeps the links.
// Their page marks lifts open for the whole day, also after the last ascent, so the time of day decides the wording here.
import { $, h, b, clear } from './dom.mjs';

var SOURCE = 'https://www.davosklostersmountains.ch/en/mountains/winter/live-info/current-operating-infos';
var STATE = { open: 'open', closed: 'closed', preparation: 'in preparation', unknown: 'state not given' };

function zurich(d, o) { return new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: 'Europe/Zurich' }, o)).format(d); }
function hhmm(d) { return zurich(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
function day(d) { return zurich(d, { year: 'numeric', month: '2-digit', day: '2-digit' }); }

/** The line for one area at time `now` ("HH:MM", Zurich): before, during or after the open lifts' hours. */
export function areaLine(a, now) {
  var times = a.lifts.filter(function (l) { return l.state === 'open'; }), first = null, last = null;
  times.forEach(function (l) { if (l.first && (!first || l.first < first)) first = l.first; if (l.last && (!last || l.last > last)) last = l.last; });
  var count = a.open + ' of ' + a.total;
  if (!a.open) return [b('No lifts open'), ' today (' + a.total + ' listed)'];
  if (last && now >= last) return [b('Closed for today'), ' (last ascent ' + last + ')'];
  if (first && now < first) return [b(count), ' lifts due to open today, first at ' + first];
  return [b(count), ' lifts open' + (last ? ', last ascent ' + last : '')];
}

function unavailable(box, why) {
  clear(box); box.setAttribute('data-state', 'unavailable');
  box.appendChild(h('p', { class: 'kd-note', text: why + ' See the link below for their own page.' }));
}

export function renderLifts(data, nowDate) {
  var box = $('lifts'); if (!box) return;
  var t = data && new Date(data.fetched_at);
  if (!data || !Array.isArray(data.areas) || !data.areas.length || !t || isNaN(t)) return unavailable(box, 'The lift status is unavailable right now.');
  if (day(t) !== day(nowDate)) return unavailable(box, 'The lift status we have is not from today.');
  clear(box); box.setAttribute('data-state', 'ready');
  var now = hhmm(nowDate), dl = h('dl', { class: 'kd-facts' });
  data.areas.forEach(function (a) { dl.appendChild(h('dt', { text: a.name })); dl.appendChild(h('dd', {}, areaLine(a, now))); });
  box.appendChild(dl);
  var list = h('details', { class: 'kd-lifts' }, [h('summary', { text: 'Show each lift' })]);
  data.areas.forEach(function (a) {
    list.appendChild(h('p', { class: 'kd-cap' }, [b(a.name + ': ' + a.open + ' of ' + a.total)]));
    list.appendChild(h('ul', {}, a.lifts.map(function (l) {
      // the state word carries the colour (green open, red closed, amber in preparation); the word itself stays, so colour is never the only cue
      var known = STATE[l.state] ? l.state : 'unknown';
      return h('li', {}, [l.name + ': ', h('span', { class: 'kd-ls kd-ls-' + known, text: STATE[known] }),
        (l.first || l.last ? ' (' + (l.first || '?') + ' to ' + (l.last || '?') + ')' : '')]);
    })));
  });
  box.appendChild(list);
  box.appendChild(h('p', { class: 'kd-note' }, ['Source: ', h('a', { href: SOURCE, target: '_blank', rel: 'noopener', text: 'Davos Klosters Mountains' }),
    ', read at ' + hhmm(t) + ' Zurich time. Their count includes everything they list, so it matches their page.']));
}

export function loadLifts() {
  return fetch('/api/lifts').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
    .then(function (d) { renderLifts(d, new Date()); })
    .catch(function () { var box = $('lifts'); if (box) unavailable(box, 'The lift status is unavailable right now.'); });
}
