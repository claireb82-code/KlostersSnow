// The SLF avalanche bulletin and snow depth cards.
import { $, h, clear } from './dom.mjs';
import { state } from './state.mjs';

/* ---------- SLF ---------- */
var LVL_COLOR = { low: '#ccff66', moderate: '#ffff00', considerable: '#ff9900', high: '#ff0000', very_high: '#1b1b1b' };
export function renderSlf() {
  var box = $('slf'), facts = $('slffacts'); clear(box); clear(facts);
  var bl = state.latest.slf && state.latest.slf.bulletin;
  if (!bl || !bl.region) { box.appendChild(h('div', { class: 'kd-card' },
        [h('p', { class: 'kd-cap', text: 'The SLF bulletin could not be read on the last refresh.' })])); return; }
  var lvl = (bl.danger[0] && bl.danger[0].level) || 'unknown';
  var until = bl.valid_until ? new Date(bl.valid_until).toLocaleString('en-GB',
    { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '?';
  var LVL_NUM = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };
  var c = h('div', { class: 'kd-card' },
    [h('p', { class: 'kd-lab', text: 'Danger level, ' + bl.region_name }),
      h('p', { class: 'kd-num', style: 'font-size: var(--fs-heading)' }, [h('span', { class: 'lvl lvl-' + lvl, text: lvl.replace('_', ' ') })]),
      h('p', { class: 'kd-cap', text: (LVL_NUM[lvl] ? 'Level ' + LVL_NUM[lvl] + ' of 5. ' : '') + 'Valid to ' + until
        + (bl.stale ? ' (old data: the bulletin failed to update)' : '') })]);
  c.style.setProperty('--accent', LVL_COLOR[lvl] || 'var(--color-warn)'); box.appendChild(c);
  /* The Davos region (the Parsenn side) is checked too, and shown only when its danger rating is different. */
  var al = bl.also;
  if (al && al.differs) {
    var alvl = (al.danger[0] && al.danger[0].level) || 'unknown';
    var ac = h('div', { class: 'kd-card' },
      [h('p', { class: 'kd-lab', text: 'Danger level, ' + al.region_name + ' (Parsenn side)' }),
        h('p', { class: 'kd-num', style: 'font-size: var(--fs-heading)' }, [h('span', { class: 'lvl lvl-' + alvl, text: alvl.replace('_', ' ') })]),
        h('p', { class: 'kd-cap', text: (LVL_NUM[alvl] ? 'Level ' + LVL_NUM[alvl] + ' of 5. ' : '') + 'This region is rated differently from '
          + bl.region_name + '. Its bulletin is on the SLF site.' })]);
    ac.style.setProperty('--accent', LVL_COLOR[alvl] || 'var(--color-warn)'); box.appendChild(ac);
  } else if (al) {
    c.lastChild.textContent += '. The ' + al.region_name + ' region (Parsenn side) has the same rating.';
  }
  var st = state.latest.slf.stations || {};
  /* When the depth was measured, in Zurich time; a reading more than a day old is marked, because SLF can stop sending
     (its station files stopped on 14 Dec 2026). */
  function depthCap(l) {
    var t = new Date(l.at), when = t.toLocaleString('en-GB',
      { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    if (Date.now() - t.getTime() > 24 * 3600e3) return h('p',
      { class: 'kd-cap', style: 'color: var(--color-warn)', text: 'Old reading, from ' + when + ' (Zurich time): SLF has sent nothing newer.' });
    return h('p', { class: 'kd-cap', text: 'Measured ' + when + ' (Zurich time).' });
  }
  Object.keys(st).filter(function (k) { return st[k] && st[k].latest; }).forEach(function (k) {
    var sc = h('div', { class: 'kd-card' },
      [h('p', { class: 'kd-lab', text: 'Snow depth, ' + st[k].name + ' (' + st[k].elevation_m + ' m)' }),
        h('p', { class: 'kd-num' }, [String(st[k].latest.hs_cm), ' ', h('small', { text: 'cm' })]), depthCap(st[k].latest)]);
    sc.style.setProperty('--accent', 'var(--c1)'); box.appendChild(sc);
  });
  var more = h('dd', {}, [h('a', { href: bl.link, rel: 'noopener', text: 'Full bulletin on the SLF site' })]);
  facts.appendChild(h('dt', { text: 'Source' })); facts.appendChild(more);
}
