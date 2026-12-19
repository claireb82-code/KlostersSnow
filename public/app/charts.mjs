// The charts: the ride chart (one bar per day), grouped snow bars and the temperature lines. `pick(date)` opens a day in the day table.
import { h, sv, clear, tip, placeTip, wireTip, lastPtr, $ } from './dom.mjs';
import { dt, dayName, isWeekend, WD } from './format.mjs';
import { state, srcs, dates, dayOf, isEst, shortName, COLOR, GROUPS, Combine } from './state.mjs';
import { consensus, describeDay } from './ride.mjs';

/* ---------- strip charts: one dot per source per day ---------- */
function niceTicks(lo, hi, n) {
  var span = hi - lo || 1, step = Math.pow(10, Math.floor(Math.log10(span / n)));
  [1, 2, 2.5, 5, 10].some(function (m) { if (span / (step * m) <= n) { step *= m; return true; } });
  var out = [], t = Math.ceil(lo / step) * step;
  for (; t <= hi + 1e-9; t += step) out.push(Math.round(t * 1000) / 1000);
  return out;
}

// The ride chart: one bar per day (the combined rating) with the day's tooltip. opts: label, height, domain [lo,hi], pick(date),
// bars(date) -> the day's combined score or null, bands, value(source, date) -> a source's score or null (only to tell when there is nothing to draw)
function rideChart(el, o) {
  var ds = dates(), list = srcs();
  var W = Math.max(260, el.clientWidth - 12), H = o.height || 250, m = { t: 14, r: 8, b: 46, l: 38 };
  var any = false;
  ds.forEach(function (d) { list.forEach(function (s) { if (o.value(s, d) != null) any = true; }); });
  el.classList.remove('kd-empty'); clear(el);
  if (!any) { el.appendChild(h('p', { class: 'kd-note', text: 'Nothing to draw yet.', style: 'margin:8px' })); return; }
  var lo = o.domain[0], hi = o.domain[1], ticks = niceTicks(lo, hi, 5);
  var step = (W - m.l - m.r) / ds.length, narrow = step < 30;
  var X = function (i) { return m.l + step * i + step / 2; }, Y = function (v) { return H - m.b - (v - lo) / (hi - lo) * (H - m.b - m.t); };
  var svg = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.label });
  (o.bands || []).forEach(function (bd) {
    svg.appendChild(sv('rect', { x: m.l, width: W - m.l - m.r, y: Y(bd.to), height: Math.max(0, Y(bd.from) - Y(bd.to)), fill: bd.color,
        opacity: 0.07 })); });
  ticks.forEach(function (t) {
    svg.appendChild(sv('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), stroke: 'var(--chart-grid)' }));
    svg.appendChild(sv('text', { x: m.l - 6, y: Y(t) + 4, 'text-anchor': 'end', fill: 'var(--text-secondary)', 'font-size': 12 }, String(t)));
  });
  var overlay = [];
  ds.forEach(function (d, i) {
    var cx = X(i);
    if (state.day === d && o.pick) svg.appendChild(sv('rect',
        { x: cx - step / 2 + 1, width: step - 2, y: m.t, height: H - m.b - m.t, fill: 'var(--color-ok)', opacity: 0.1, rx: 4 }));
    var bv = o.bars(d);
    if (bv != null) {
      var bw = Math.min(34, step * 0.62);
      svg.appendChild(sv('rect',
          { x: cx - bw / 2, y: Y(bv), width: bw, height: Math.max(1, Y(0) - Y(bv)), rx: 3,
            fill: Combine.band(bv) === 'good' ? 'var(--color-ok)' : Combine.band(bv) === 'mixed' ? 'var(--chart-muted)' : 'var(--color-bad)',
            opacity: 0.85 }));
      if (!narrow) svg.appendChild(sv('text',
          { x: cx, y: Y(bv) - 5, 'text-anchor': 'middle', fill: 'var(--color-fg)', 'font-size': 12, 'font-weight': 600 }, String(bv)));
    }
    // x labels: weekday, day number, month on the first column and the 1st
    var wk = isWeekend(d), t = sv('text', { 'text-anchor': 'middle', fill: 'var(--text-secondary)', 'font-size': 12, 'font-weight': wk ? 700 : 400 });
    var w = WD.format(dt(d)); t.appendChild(sv('tspan', { x: cx, y: H - m.b + 15 }, narrow ? w.slice(0, 1) : w.slice(0, 2)));
    if (!narrow || i % 2 === 0) t.appendChild(sv('tspan', { x: cx, y: H - m.b + 29 }, String(dt(d).getUTCDate())));
    if (i === 0 || dt(d).getUTCDate() === 1) t.appendChild(sv('tspan', { x: cx, y: H - m.b + 43, 'font-weight': 400 },
        new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(dt(d))));
    svg.appendChild(t);
    overlay.push({ d: d, cx: cx });
  });
  var t = tip(el);
  overlay.forEach(function (c) {
    var r = sv('rect', { x: c.cx - step / 2, width: step, y: m.t, height: H - m.b - m.t, fill: 'transparent' });
    if (o.pick) r.style.cursor = 'pointer';
    wireTip(r, t, function (ev) {
      var box = el.getBoundingClientRect(); clear(t); t.classList.remove('wide', 'below'); t.dataset.day = c.d;
      t.appendChild(h('b', { text: dayName(c.d) }));
      describeDay(t, c.d, !!o.pick);
      // a finger would hide the bars and the text is taller than the chart: on touch it sits under the chart
      if (ev.pointerType === 'touch' || lastPtr === 'touch') { t.classList.add('below'); t.hidden = false; t.style.left = ''; t.style.top = '';
        } else { t.classList.remove('below'); placeTip(el, t, ev.clientX - box.left + el.scrollLeft, ev.clientY - box.top); }
    }, { pick: o.pick ? function () { o.pick(c.d); } : null,
      again: o.pick ? function () { if (t.dataset.day !== c.d) return false; o.pick(c.d); return true; } : null });
    svg.appendChild(r);
  });
  el.insertBefore(svg, t);
}

function legend(id, extra, bare) {
  var k = $(id); clear(k); if (bare) return;
  GROUPS.forEach(function (g) { k.appendChild(h('span', { class: 'pill' }, [h('i', { class: 'kd-sw', style: 'background:' + COLOR[g[0]] }), g[1]])); });
  (extra || []).forEach(function (x) { k.appendChild(typeof x === 'string' ? h('span', { text: x }) : x); });
}


/* ---------- artifact-style charts: grouped snow bars and multi-line temperatures ---------- */
function ordered() {
  var gi = {}; GROUPS.forEach(function (g, i) { gi[g[0]] = i; });
  return srcs().slice().sort(function (a, b) { return gi[a.group] - gi[b.group] || a.elevation_m - b.elevation_m; });
}
function shade(s, list) {
  var same = list.filter(function (q) { return q.group === s.group; }), i = same.indexOf(s);
  return same.length < 2 ? 1 : 0.5 + 0.5 * i / (same.length - 1);
}
function dashFor(s) { return s.elevation_m < 1800 ? '1.5 3' : s.elevation_m > 2500 ? '5 3' : null; }
function dayAxis(svg, ds, cx, H, m, i, narrow) {
  var dtt = dt(ds[i]);
  if (!narrow || i % 2 === 0) svg.appendChild(sv('text',
      { x: cx, y: H - m.b + 14, 'text-anchor': 'middle', fill: 'var(--text-secondary)', 'font-size': 12 }, String(dtt.getUTCDate())));
  if (i === 0 || dtt.getUTCDate() === 1) svg.appendChild(sv('text',
      { x: cx, y: H - m.b + 28, 'text-anchor': 'middle', fill: 'var(--text-secondary)', 'font-size': 12 },
      new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(dtt)));
}
function gridY(svg, ticks, Y, m, W) {
  ticks.forEach(function (t) {
    svg.appendChild(sv('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), stroke: 'var(--chart-grid)' }));
    svg.appendChild(sv('text', { x: m.l - 6, y: Y(t) + 4, 'text-anchor': 'end', fill: 'var(--text-secondary)', 'font-size': 12 }, String(t)));
  });
}
function tipRows(t, head, pts, fmt) {
  clear(t); t.appendChild(h('b', { text: head }));
  pts.slice().sort(function (a, z) { return z.v - a.v; }).forEach(function (p) {
    var row = h('div'); row.appendChild(h('span',
        { style: 'display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;background:' + COLOR[p.s.group] + ';opacity:'
          + p.op }));
    row.appendChild(h('b', { text: shortName(p.s) + ' ' })); row.appendChild(document.createTextNode(fmt(p.v, p.s))); t.appendChild(row);
  });
  if (!pts.length) t.appendChild(h('div', { text: 'no forecast' }));
}

// one group of bars per day, one bar per source (colour = provider, lighter to darker = lower to higher site)
function groupedBars(el, o) {
  var ds = dates(), list = ordered().filter(function (s) { return ds.some(function (d) { return o.value(s, d) != null; }); });
  clear(el);
  if (!list.length) { el.appendChild(h('p', { class: 'kd-note', text: 'Nothing to draw yet.', style: 'margin:8px' })); return; }
  var N = list.length, m = { t: 18, r: 8, b: 40, l: 34 }, H = 250, avail = Math.max(280, el.clientWidth - 12);
  var W = Math.max(avail, m.l + m.r + ds.length * (N * 5 + 12));
  var vals = []; ds.forEach(function (d) { list.forEach(function (s) { var v = o.value(s, d); if (v != null) vals.push(v); }); });
  var top = Math.max(4, Math.max.apply(null, vals)), ticks = niceTicks(0, top, 4), tstep = ticks[1] - ticks[0];
  while (ticks[ticks.length - 1] < top) ticks.push(Math.round((ticks[ticks.length - 1] + tstep) * 1000) / 1000);
  var hi = ticks[ticks.length - 1];
  var band = (W - m.l - m.r) / ds.length, gw = band * 0.8, bw = gw / N, narrow = band < 30;
  var Y = function (v) { return H - m.b - v / hi * (H - m.b - m.t); };
  var svg = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.label });
  if (W > avail) svg.style.width = W + 'px';
  gridY(svg, ticks, Y, m, W);
  var t = tip(el);
  ds.forEach(function (d, i) {
    var cx = m.l + band * i + band / 2, pts = [];
    list.forEach(function (s, k) {
      var v = o.value(s, d); if (v == null) return;
      var bx = cx - gw / 2 + k * bw, op = shade(s, list);
      pts.push({ s: s, v: v, op: op });
      svg.appendChild(sv('rect',
          { x: bx + 0.5, width: Math.max(1, bw - 1), y: v > 0 ? Y(v) : Y(0) - 2, height: v > 0 ? Math.max(1, Y(0) - Y(v)) : 2,
            rx: Math.min(3, bw / 2), fill: v > 0 ? COLOR[s.group] : 'var(--chart-muted)', opacity: v > 0 ? op : 1 }));
    });
    dayAxis(svg, ds, cx, H, m, i, narrow);
    var r = sv('rect', { x: m.l + band * i, width: band, y: m.t, height: H - m.b - m.t, fill: 'transparent' });
    wireTip(r, t, function (ev) {
      var box = el.getBoundingClientRect(); tipRows(t, dayName(d), pts, o.fmt);
      placeTip(el, t, ev.clientX - box.left + el.scrollLeft, ev.clientY - box.top);
    });
    svg.appendChild(r);
  });
  el.insertBefore(svg, t);
}

// one line per source (colour = provider, dash = height), shaded band = spread across the sources
function lineChart(el, o) {
  var ds = dates(), list = ordered().filter(function (s) { return ds.some(function (d) { return o.value(s, d) != null; }); });
  clear(el);
  if (!list.length) { el.appendChild(h('p', { class: 'kd-note', text: 'Nothing to draw yet.', style: 'margin:8px' })); return; }
  var m = { t: 12, r: 14, b: 28, l: 38 }, H = o.height || 230, W = Math.max(260, el.clientWidth - 12), n = ds.length;
  var all = []; ds.forEach(function (d) { list.forEach(function (s) { var v = o.value(s, d); if (v != null) all.push(v); }); });
  var lo = Math.min.apply(null, all.concat(o.zero ? [0] : [])), hi = Math.max.apply(null, all.concat(o.zero ? [0] : []));
  var ticks = niceTicks(lo - 1, hi + 1, 5); lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
  var X = function (i) { return m.l + (n < 2 ? 0 : (W - m.l - m.r) * i / (n - 1)); },
  Y = function (v) { return H - m.b - (v - lo) / (hi - lo) * (H - m.b - m.t); };
  var svg = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.label });
  gridY(svg, ticks, Y, m, W);
  if (o.zero && lo < 0 && hi > 0) svg.appendChild(sv('line', { x1: m.l, x2: W - m.r, y1: Y(0), y2: Y(0), stroke: 'var(--chart-ref)' }));
  var nt = Math.max(2, Math.floor((W - m.l - m.r) / 62)), every = Math.max(1, Math.ceil(n / nt));
  ds.forEach(function (d, i) {
    if (i % every) return; var dtt = dt(d);
    svg.appendChild(sv('line', { x1: X(i), x2: X(i), y1: H - m.b, y2: H - m.b + 4, stroke: 'var(--chart-axis)' }));
    svg.appendChild(sv('text',
        { x: X(i), y: H - m.b + 17, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle', fill: 'var(--text-secondary)',
          'font-size': 12 }, dtt.getUTCDate() + ' ' + new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(dtt)));
  });
  svg.appendChild(sv('line', { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: 'var(--chart-axis)' }));
  // band between the lowest and highest source each day
  var up = [], dn = [];
  ds.forEach(function (d, i) { var v = list.map(function (s) { return o.value(s, d); }).filter(function (q) { return q != null; });
      if (v.length > 1) { up.push(X(i) + ',' + Y(Math.max.apply(null, v))); dn.unshift(X(i) + ',' + Y(Math.min.apply(null, v))); } });
  if (up.length > 1) svg.appendChild(sv('polygon', { points: up.concat(dn).join(' '), fill: 'var(--color-fg-muted)', opacity: 0.12 }));
  list.forEach(function (s) {
    var segs = [], cur = [];
    ds.forEach(function (d, i) { var v = o.value(s, d); if (v == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push([X(i), Y(v)]); });
    if (cur.length) segs.push(cur);
    segs.forEach(function (sg) {
      if (sg.length > 1) { var p = sv('polyline',
          { points: sg.map(function (q) { return q.join(','); }).join(' '), fill: 'none', stroke: COLOR[s.group], 'stroke-width': 1.8,
            'stroke-linejoin': 'round', opacity: 0.5 + 0.5 * shade(s, list) }); var dd = dashFor(s); if (dd) p.setAttribute('stroke-dasharray', dd);
        svg.appendChild(p); }
      if (n <= 12) sg.forEach(function (q) {
        svg.appendChild(sv('circle', { cx: q[0], cy: q[1], r: 2, fill: COLOR[s.group], opacity: 0.5 + 0.5 * shade(s, list) })); });
    });
  });
  var t = tip(el), focus = sv('line', { class: 'kd-focus', y1: m.t, y2: H - m.b, stroke: 'var(--chart-axis)' }); focus.style.display = 'none';
  svg.appendChild(focus);
  var hit = sv('rect', { x: m.l, width: W - m.l - m.r, y: m.t, height: H - m.b - m.t, fill: 'transparent' });
  wireTip(hit, t, function (ev) {
    var box = el.getBoundingClientRect(), sb = svg.getBoundingClientRect(), px = (ev.clientX - sb.left) * (W / sb.width);
    var i = Math.max(0, Math.min(n - 1, Math.round((px - m.l) / ((W - m.l - m.r) / Math.max(1, n - 1)))));
    focus.setAttribute('x1', X(i)); focus.setAttribute('x2', X(i)); focus.style.display = '';
    var pts = []; list.forEach(function (s) { var v = o.value(s, ds[i]); if (v != null) pts.push({ s: s, v: v, op: shade(s, list) }); });
    tipRows(t, dayName(ds[i]), pts, o.fmt);
    placeTip(el, t, X(i) * (sb.width / W) + 4, ev.clientY - box.top);
  }, { hide: function () { focus.style.display = 'none'; } });
  svg.appendChild(hit); el.insertBefore(svg, t);
}

export function renderCharts(pickDay) {
  legend('ridekey', [], true); var rk = $('ridekey');
  [['ok', 'Score 60 or more'], ['mid', '40 to 59'], ['low', 'Under 40']].forEach(function (q) {
    rk.appendChild(h('span', { class: 'pill' }, [h('i', { class: 'kd-sw ' + q[0] }), q[1]])); });
  rk.appendChild(h('span', { text: 'combined rating out of 100; bold days are weekends'
        + (state.view ? '. These are your settings, not the site\u2019s view.' : '') }));
  rideChart($('ridechart'), {
    label: 'Ride-day rating per source and day', height: 290, domain: [0, 100], pick: pickDay,
    bars: function (d) { var c = consensus(d); return c ? c.score : null; },
    bands: [{ from: Combine.GOOD, to: 100, color: 'var(--color-ok)' }, { from: 0, to: Combine.MIXED, color: 'var(--color-bad)' }],
    value: function (s, d) { var x = dayOf(s, d); return x && x.ride ? x.ride.score : null; },
  });
  legend('snowkey', ['centimetres per day, one bar per source in the order shown in the table below; lighter to darker means lower to higher site; hover a day for the figures, ~ marks snow estimated from precipitation']);
  groupedBars($('snowchart'), {
    label: 'Snow per day by source',
    value: function (s, d) { var x = dayOf(s, d); return x ? x.snow_cm : null; },
    fmt: function (v, s) { return (isEst(s) && v > 0 ? '~' : '') + v + ' cm at ' + s.elevation_m + ' m'; }
  });
  var dashKey = function (d, txt) {
  return h('span', {}, [h('i', { style: 'display:inline-block;width:22px;height:0;border-top:2px ' + d + ' var(--chart-ref)' }), txt]); };
  legend('tempkey', [dashKey('solid', 'about 2300 m'), dashKey('dashed', 'summit sites, above 2500 m'),
      dashKey('dotted', 'low sites, below 1800 m'), 'degrees Celsius; the shaded band is the spread across all sources']);
  lineChart($('highchart'), { label: 'Daytime high by source', zero: true,
      value: function (s, d) { var x = dayOf(s, d); return x ? x.tmax_c : null; },
      fmt: function (v, s) { return v + ' °C at ' + s.elevation_m + ' m'; } });
  lineChart($('lowchart'), { label: 'Overnight low by source', zero: true,
      value: function (s, d) { var x = dayOf(s, d); return x ? x.tmin_c : null; },
      fmt: function (v, s) { return v + ' °C at ' + s.elevation_m + ' m'; } });
  lineChart($('freezechart'), { label: 'Freezing level by source', value: function (s, d) { var x = dayOf(s, d); return x ? x.freeze_m : null; },
      fmt: function (v) { return v + ' m'; } });
}
