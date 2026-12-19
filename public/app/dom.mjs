// Tiny DOM helpers (all text goes in as text), the chart tooltip and the sideways-scroll cue.

var NS = 'http://www.w3.org/2000/svg';
export var $ = function (id) { return document.getElementById(id); };

/* ---------- tiny DOM helpers (all text goes in as text) ---------- */
export function h(tag, attrs, kids) {
  var n = document.createElement(tag);
  Object.keys(attrs || {}).forEach(function (k) {
    if (k === 'text') n.textContent = attrs[k]; else if (k === 'class') n.className = attrs[k]; else n.setAttribute(k, attrs[k]);
  });
  (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
  return n;
}
export function sv(tag, attrs, text) {
  var n = document.createElementNS(NS, tag);
  Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
  if (text != null) n.textContent = text;
  return n;
}
export function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
export function b(text) { return h('b', { text: String(text) }); }
export function sentence(node, parts) { clear(node);
  parts.forEach(function (p) { node.appendChild(typeof p === 'string' ? document.createTextNode(p) : p); }); }

export function tip(el) { var t = h('div', { class: 'kd-tip' }); t.hidden = true; el.appendChild(t); return t; }
export function placeTip(el, t, x, y) {
  t.hidden = false;
  var w = t.offsetWidth, hh = t.offsetHeight, W = el.scrollWidth;
  t.style.left = Math.min(Math.max(0, x + 12), Math.max(0, W - w)) + 'px';
  t.style.top = Math.max(0, y - hh - 8) + 'px';
}
// Mouse: show on move, hide on leave, click does the action. Touch: a tap shows the tip and keeps it (a finger lift
// fires pointerleave, and a tap fires no pointermove); a second tap on the same spot runs `again`; tapping elsewhere hides it.
export var lastPtr = 'mouse';
export function wireTip(node, t, show, o) {
  o = o || {};
  node.addEventListener('pointerdown', function (ev) { lastPtr = ev.pointerType; });
  node.addEventListener('pointermove', function (ev) { if (ev.pointerType !== 'touch') show(ev); });
  node.addEventListener('pointerleave', function (ev) { if (ev.pointerType !== 'touch') { t.hidden = true; if (o.hide) o.hide(); } });
  node.addEventListener('click', function (ev) {
    if (lastPtr === 'touch') { if (o.again && !t.hidden && o.again()) return; show(ev); }
    else if (o.pick) o.pick();
  });
}

/* Wrap each sideways-scrolling table or chart so a fade and arrow show when there is more to the right. */
export function wireScrollCue(sc) {
  var w = h('div', { class: 'kd-sw-wrap' });
  sc.parentNode.insertBefore(w, sc); w.appendChild(sc);
  function upd() { var max = sc.scrollWidth - sc.clientWidth; w.classList.toggle('more-r', max > 4 && sc.scrollLeft < max - 4); }
  sc.addEventListener('scroll', upd, { passive: true });
  window.addEventListener('resize', upd);
  if (window.ResizeObserver) new ResizeObserver(upd).observe(sc);
  if (window.MutationObserver) new MutationObserver(function () { requestAnimationFrame(upd); }).observe(sc, { childList: true, subtree: true });
  upd();
}
