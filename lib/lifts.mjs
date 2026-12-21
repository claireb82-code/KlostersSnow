// Which lifts are open, from the lift company's own public page (Davos Klosters Mountains, "Current operating information").
// Non-commercial use, credited and linked (CLAUDE.md). No Redis: /api/lifts reads the page at most every 15 minutes per CDN region.
// The parser is pure and separate from the fetch, so it can be tested on small made-up samples (do not commit a copy of their page).
import { getText } from './http.mjs';

export const LIFTS_URL = 'https://www.davosklostersmountains.ch/en/mountains/winter/live-info/current-operating-infos';
/** The areas we show, in this order: `src` is the name on their page, `name` the one on ours. */
export const AREAS = [
  { src: 'Madrisa', name: 'Madrisa' },
  { src: 'Parsenn Klosters', name: 'Gotschna (Parsenn Klosters)' },
  { src: 'Parsenn Davos', name: 'Parsenn (Davos side)' },
];

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return ENT[e.toLowerCase()] ?? m;
  }).replace(/\s+/g, ' ').trim();
}
function state(label) {
  const l = label.toLowerCase();
  return l === 'open' ? 'open' : l === 'closed' ? 'closed' : /prepar/.test(l) ? 'preparation' : 'unknown';
}
const time = (s) => (/^\d{2}:\d{2}$/.test(s || '') ? s : null);

/**
 * Every area on their page: [{ name, open, total, lifts: [{ name, state, first, last }] }], in page order.
 * An area is a heading ("accordion-title") with their count ("8 from 9"); its lifts are the rows up to the next heading.
 * state is open, closed, preparation or unknown (never guessed); first and last are "HH:MM" or null.
 */
export function parseLifts(html) {
  const heads = [...html.matchAll(/class="accordion-title[^"]*">\s*([^<]+?)\s*<\/span>/g)];
  const areas = [];
  heads.forEach((m, i) => {
    const block = html.slice(m.index, i + 1 < heads.length ? heads[i + 1].index : html.length);
    const count = /<span\s+class="lead">\s*(\d+)\s*<\/span>\s*from\s+(\d+)/.exec(block);
    if (!count) return;
    const lifts = [];
    for (const r of block.matchAll(/state-circle__state[^"]*"[^>]*aria-label="([^"]*)"[\s\S]*?<p class="font-bold">([^<]*)<\/p>[\s\S]*?First \/ Final ascent<\/p>\s*<p>([^<]*)<\/p>/g)) {
      const t = /(\d{2}:\d{2})?\s*h?\s*-\s*(\d{2}:\d{2})?/.exec(r[3]) || [];
      lifts.push({ name: decode(r[2]), state: state(decode(r[1])), first: time(t[1]), last: time(t[2]) });
    }
    areas.push({ name: decode(m[1]), open: +count[1], total: +count[2], lifts });
  });
  return areas;
}

/**
 * The areas we show, checked: each is on their page, has rows, as many rows as their total and as many open rows as their count.
 * Anything else throws, so the page says "status unavailable" rather than showing a wrong number.
 */
export function liftView(areas, wanted = AREAS) {
  return wanted.map((w) => {
    const a = areas.find((x) => x.name === w.src);
    if (!a) throw new Error(`lift status: no area "${w.src}" on their page`);
    if (!a.lifts.length || a.lifts.length !== a.total) throw new Error(`lift status: ${w.src} lists ${a.lifts.length} lifts, their total is ${a.total}`);
    const open = a.lifts.filter((l) => l.state === 'open').length;
    if (open !== a.open) throw new Error(`lift status: ${w.src} has ${open} open rows, their count is ${a.open}`);
    return { name: w.name, open: a.open, total: a.total, lifts: a.lifts };
  });
}

/** Read their page once (no retry, 10 s) and return { areas, fetched_at, source }. Throws on any failure. */
export async function fetchLifts({ now = () => new Date() } = {}) {
  const r = await getText(LIFTS_URL, { retries: 0, timeoutMs: 10000 });
  if (r.status !== 200) throw new Error(`lift status: ${r.status} from their page`);
  return { areas: liftView(parseLifts(r.text)), fetched_at: now().toISOString(), source: LIFTS_URL };
}
