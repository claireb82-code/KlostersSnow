// Turns a part of the page into stable, readable text for the page snapshots: one element per line, indented by depth, attributes in
// alphabetical order, long decimals rounded. Scripts and styles are left out, so moving the page's script or CSS into files does not
// change a snapshot; anything a visitor can see or hit (text, attributes, hidden state, SVG shapes) does.
const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE']);
const round = (s) => s.replace(/-?\d+\.\d{3,}/g, (m) => String(Number(Number(m).toFixed(2))));
const quote = (s) => JSON.stringify(round(s));

function lineOf(el) {
  const attrs = [...el.attributes].sort((a, b) => (a.name < b.name ? -1 : 1)).map((a) => (a.value === '' ? a.name : `${a.name}=${quote(a.value)}`));
  return `<${el.localName}${attrs.length ? ' ' + attrs.join(' ') : ''}>`;
}

function walk(node, depth, out) {
  const pad = '  '.repeat(depth);
  for (const c of node.childNodes) {
    if (c.nodeType === 3) { const t = c.textContent.replace(/\s+/g, ' ').trim(); if (t) out.push(`${pad}${quote(t)}`); continue; }
    if (c.nodeType !== 1 || SKIP.has(c.tagName.toUpperCase())) continue;
    const kids = [...c.childNodes].filter((k) => k.nodeType === 1 ? !SKIP.has(k.tagName.toUpperCase()) : k.nodeType === 3 && k.textContent.trim());
    if (kids.length === 1 && kids[0].nodeType === 3) { out.push(`${pad}${lineOf(c)} ${quote(kids[0].textContent.replace(/\s+/g, ' ').trim())}`); continue; }
    out.push(pad + lineOf(c));
    walk(c, depth + 1, out);
  }
}

/** Text for every element matching each selector, in the order given (a selector that matches nothing prints "(none)"). */
export function snapshotText(document, selectors) {
  const out = [];
  for (const sel of selectors) {
    const els = [...document.querySelectorAll(sel)];
    out.push(`## ${sel}`);
    if (!els.length) out.push('(none)');
    for (const el of els) { out.push(lineOf(el)); walk(el, 1, out); }
  }
  return out.join('\n') + '\n';
}
