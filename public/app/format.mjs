// Dates and numbers as shown on the page.

export var WD = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
export function dt(d) { return new Date(d + 'T12:00:00Z'); }
export function dayName(d) { return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(dt(d)); }
export function isWeekend(d) { var x = dt(d).getUTCDay(); return x === 0 || x === 6; }
export function r0(v) { return Math.round(v); }
export function runTitle(s) { var m = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(s.run || ''); if (!m) return ''; var d = new Date(m[1] + ':00Z');
  return isNaN(d) ? '' : 'Source data from '
  + d.toLocaleString('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  + ' (Zurich time)'; }
export function cm1(v) { return String(Math.round(v * 10) / 10); }
