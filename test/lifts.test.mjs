// The lift status: the parser of Davos Klosters Mountains' page (lib/lifts.mjs), its checks, /api/lifts and the page's wording.
// The samples are small and made up in the shape of their page; this repo is public, so no copy of their page is committed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLifts, liftView, fetchLifts, AREAS, LIFTS_URL } from '../lib/lifts.mjs';
import { GET, resetLifts, OK_S, FAIL_S } from '../api/lifts.js';
import { resetCache } from '../lib/cached.mjs';
import { JSDOM } from 'jsdom';
import { areaLine } from '../public/app/lifts.mjs';

const row = (name, label, times = '08:30 h - 16:00 h') => `
<div class="data-row data-row--live-infos data-row--facilities">
  <div class="data-row__main"><div class="state-circle is-${label} ">
    <span class="state-circle__icon icon icon-chairlift-4" role="img" aria-label="chairlift-4"></span>
    <span class="state-information__item-state state-circle__state icon icon-check is-${label}" role="img" aria-label="${label}"></span>
  </div><p class="font-bold">${name}</p></div>
  <div class="text-md-end"><p class="description text-muted">First / Final ascent</p>
    <p>${times}</p></div>
</div>`;
const area = (name, open, total, rows) => `
<h2 class="accordion-header"><button class="accordion-button"><span class="accordion-button-content">
  <span class="accordion-title lead">
      ${name}
  </span>
  <span class="accordion-description"><p class="text-success regular d-inline-block">
      <span
          class="lead">${open} </span>from ${total}
  </p></span></span></button></h2>
<div class="accordion-body">${rows.join('')}</div>`;
const page = (extra = '') => `<html><body><span class="accordion-title">Menu</span>
${area('Jakobshorn', 1, 1, [row('Jatz | ski lift', 'open')])}
${area('Parsenn Davos', 1, 2, [row('Totalp | 4-seater chairlift', 'open'), row('Hauptertäli | ski lift', 'closed')])}
${area('Parsenn Klosters', 1, 2, [row('Klosters – Gotschnaboden I 1st section gondola', 'open', '08:15 h - 16:00 h'), row('Seetäli &amp; more', 'in preparation', '08:45 h - ')])}
${area('Madrisa', 2, 3, [row('Schaffürggli', 'open'), row('Madrisa-Land', 'open'), row('T-bar Lift Madrisa', 'closed')])}
${extra}</body></html>`;

test('the parser reads every area with its count and its lifts, and decodes their text', () => {
  const a = parseLifts(page());
  assert.deepEqual(a.map((x) => [x.name, x.open, x.total, x.lifts.length]),
    [['Jakobshorn', 1, 1, 1], ['Parsenn Davos', 1, 2, 2], ['Parsenn Klosters', 1, 2, 2], ['Madrisa', 2, 3, 3]]);
  assert.deepEqual(a[2].lifts, [
    { name: 'Klosters – Gotschnaboden I 1st section gondola', state: 'open', first: '08:15', last: '16:00' },
    { name: 'Seetäli & more', state: 'preparation', first: '08:45', last: null }]);
});

test('the view keeps our three areas in our order and names, with their count as published', () => {
  const v = liftView(parseLifts(page()));
  assert.deepEqual(v.map((x) => [x.name, x.open, x.total]), [['Madrisa', 2, 3], ['Gotschna (Parsenn Klosters)', 1, 2], ['Parsenn (Davos side)', 1, 2]]);
  assert.equal(v[0].lifts[1].name, 'Madrisa-Land', 'a row that is not a lift is listed as it is');
  assert.deepEqual(AREAS.map((x) => x.src), ['Madrisa', 'Parsenn Klosters', 'Parsenn Davos']);
});

test('an unknown state is never guessed', () => {
  const a = parseLifts(area('Madrisa', 0, 1, [row('X', 'on hold')]));
  assert.equal(a[0].lifts[0].state, 'unknown');
});

test('anything that does not add up makes the whole answer unavailable', () => {
  assert.throws(() => liftView(parseLifts(page().replace('Madrisa</', 'Madrisa Nord</').replace(/\n\s*Madrisa\n/, '\nMadrisa Nord\n'))), /no area "Madrisa"/);
  assert.throws(() => liftView(parseLifts(page().replace('class="lead">2 </span>from 3', 'class="lead">3 </span>from 3'))), /3 open rows|2 open rows/);
  assert.throws(() => liftView(parseLifts(page().replace('class="lead">2 </span>from 3', 'class="lead">2 </span>from 4'))), /lists 3 lifts, their total is 4/);
  // a changed layout: the rows are no longer found
  assert.throws(() => liftView(parseLifts(page().replaceAll('First / Final ascent', 'Operating hours'))), /lists 0 lifts/);
  assert.throws(() => liftView(parseLifts('<html>maintenance</html>')), /no area/);
});

test('fetchLifts reads their page once, with a time limit, and stamps the time', async () => {
  const real = globalThis.fetch; const seen = [];
  try {
    globalThis.fetch = async (url, init) => { seen.push([url, !!init.signal]); return new Response(page(), { status: 200 }); };
    const r = await fetchLifts({ now: () => new Date('2026-12-21T12:00:00Z') });
    assert.deepEqual(seen, [[LIFTS_URL, true]]);
    assert.equal(r.fetched_at, '2026-12-21T12:00:00.000Z'); assert.equal(r.areas.length, 3);
    globalThis.fetch = async () => new Response('busy', { status: 503 });
    await assert.rejects(fetchLifts(), /503/);
    assert.equal(seen.length, 1, 'no retry');
  } finally { globalThis.fetch = real; }
});

test('/api/lifts: cached 15 minutes; a failure answers 503, is cached 5 minutes and is not asked again meanwhile', async () => {
  resetCache(); resetLifts();
  let calls = 0, t = 0;
  const now = () => t;
  const good = async () => { calls++; return { areas: [{ name: 'Madrisa', open: 1, total: 1, lifts: [] }], fetched_at: 'x', source: LIFTS_URL }; };
  const bad = async () => { calls++; throw new Error('layout changed'); };
  const req = new Request('https://site.test/api/lifts?x=1');
  const r1 = await GET(req, { load: good, now });
  assert.equal(r1.status, 200); assert.equal(r1.headers.get('Cache-Control'), `public, s-maxage=${OK_S}, stale-while-revalidate=60`);
  await GET(req, { load: good, now }); assert.equal(calls, 1, 'kept in memory: a made-up query does not read their page again');
  resetCache();
  const err = console.error; console.error = () => {};
  try {
    const r2 = await GET(req, { load: bad, now });
    assert.equal(r2.status, 503); assert.equal(r2.headers.get('Cache-Control'), `public, s-maxage=${FAIL_S}`);
    t = (FAIL_S - 1) * 1000; await GET(req, { load: bad, now }); assert.equal(calls, 2, 'not asked again within 5 minutes');
    t = FAIL_S * 1000; const r3 = await GET(req, { load: good, now }); assert.equal(r3.status, 200); assert.equal(calls, 3);
  } finally { console.error = err; resetLifts(); resetCache(); }
});

test('the page wording follows the lift hours, since their page marks lifts open all day', () => {
  const a = { open: 2, total: 3, lifts: [{ state: 'open', first: '08:30', last: '16:00' }, { state: 'open', first: '08:15', last: '15:45' }, { state: 'closed', first: '07:00', last: '17:00' }] };
  globalThis.document = new JSDOM('').window.document; // areaLine builds <b> elements
  const text = (x, now) => areaLine(x, now).map((p) => (typeof p === 'string' ? p : p.textContent)).join('');
  assert.equal(text(a, '07:59'), '2 of 3 lifts due to open today, first at 08:15');
  assert.equal(text(a, '08:15'), '2 of 3 lifts open, last ascent 16:00');
  assert.equal(text(a, '15:59'), '2 of 3 lifts open, last ascent 16:00');
  assert.equal(text(a, '16:00'), 'Closed for today (last ascent 16:00)');
  assert.equal(text({ open: 0, total: 1, lifts: [{ state: 'closed', first: null, last: null }] }, '10:00'), 'No lifts open today (1 listed)');
  assert.equal(text({ open: 1, total: 1, lifts: [{ state: 'open', first: null, last: null }] }, '23:00'), '1 of 1 lifts open', 'no hours given: no guess');
});
