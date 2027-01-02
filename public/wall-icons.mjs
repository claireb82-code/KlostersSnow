// The symbols of the nine day types (ride-core.mjs) for the wall displays, as SVG text: fixed drawings, in the panel's own colours only
// (no shading, so nothing comes out speckled; that is why they are not emoji).
const PEN = 'stroke="#000" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"';
const line = (x1, y1, x2, y2, pen) => `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}" ${pen}/>`;
const polar = (x, y, r, deg) => [x + r * Math.cos(deg * Math.PI / 180), y + r * Math.sin(deg * Math.PI / 180)];

const sun = (x, y, r) => [0, 45, 90, 135, 180, 225, 270, 315].map((a) => line(...polar(x, y, r + 5, a), ...polar(x, y, r + 11, a), PEN)).join('')
  + `<circle cx="${x}" cy="${y}" r="${r}" fill="#ff0" ${PEN}/>`;
const cloud = (x, y, fill = '#fff') => `<path transform="translate(${x} ${y})" d="M18 42a10 10 0 0 1 0-20a15 15 0 0 1 28-4a12 12 0 0 1 2 24z" fill="${fill}" ${PEN}/>`;
const flakes = (r, ...at) => at.map(([x, y]) => [0, 60, 120].map((a) => line(...polar(x, y, r, a), ...polar(x, y, r, a + 180),
  'stroke="#00f" stroke-width="2.6" stroke-linecap="round"')).join('')).join('');

const DRAWINGS = {
  Bluebird: sun(32, 32, 14),
  'Bluebird powder': sun(32, 22, 11) + flakes(6, [12, 54], [32, 54], [52, 54]),
  'Powder day (cloudy)': cloud(0, -6) + flakes(5, [14, 46], [32, 46], [50, 46], [23, 57], [41, 57]),
  'Snowy day': cloud(0, -2) + flakes(6, [20, 52], [42, 52]),
  'Storm day': cloud(0, -6, '#000') + flakes(5, [14, 46], [32, 46], [50, 46], [23, 57], [41, 57]), // heavy snow, not thunder: no lightning
  'Windy day': '<path d="M6 24H38a7 7 0 1 0-7-7M6 34H50a7 7 0 1 1-7 7M6 44H28a6 6 0 1 1-6 6" fill="none" stroke="#000" stroke-width="4" stroke-linecap="round"/>',
  'Grey day': cloud(0, 4),
  'Mixed light': sun(42, 20, 8) + cloud(-4, 12),
  'Mild and soft': sun(26, 24, 11) + `<path d="M48 36c6 9 8 12 8 15a8 8 0 0 1-16 0c0-3 2-6 8-15z" fill="#00f" ${PEN}/>`,
};
export const ICONS = Object.fromEntries(Object.entries(DRAWINGS).map(([type, d]) => [type, `<svg viewBox="0 0 64 64">${d}</svg>`]));
