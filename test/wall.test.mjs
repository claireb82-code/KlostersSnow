// The wall display (public/wall.html, public/wall.mjs) in jsdom: the numbers are the dashboard's combined ratings, the day on the large
// card follows the clock, and problems are said on the picture. Styling is not covered: look at it at 800 x 480.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openPage } from './helpers/page-harness.mjs';
import { consensus, band } from '../public/combine-core.mjs';
import { rate } from '../public/ride-core.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/latest.json', import.meta.url), 'utf8')); // made 18 Dec 2026, 13:05 Zurich
const MORNING = '2026-12-18T08:00:00Z', AFTERNOON = '2026-12-18T12:30:00Z'; // 09:00 and 13:30 in Zurich
const expected = (data, d) => consensus(data.sources, d, (i) => rate(i).type);

async function wall(now, reply) {
  const page = await openPage({ file: 'wall.html', now, latest: reply });
  await (await import('../public/wall.mjs')).load(); // the module runs by itself only once per process
  page.assertNoErrors();
  return page;
}
const scores = (page) => page.$$('.card .score').map((x) => x.textContent);

test('the large card is today and the strip the next six days, with the combined ratings', async () => {
  const data = fixture(), page = await wall(MORNING, { body: data });
  const days = [18, 19, 20, 21, 22, 23, 24].map((n) => expected(data, '2026-12-' + n));
  assert.deepEqual(scores(page), days.map((c) => String(c.score)));
  assert.deepEqual(page.$$('.card').map((x) => x.classList[1]), days.map((c) => band(c.score)));
  assert.match(page.text('.hero .when'), /^TODAY · Fri,? 18 Dec$/);
  assert.equal(page.text('.type'), days[0].type);
  assert.equal(page.text('.range'), 'Range ' + days[0].lo + '–' + days[0].hi);
  assert.match(page.text('#stamp'), /^Forecast from .*13:05$/);
});

test('from 13:00 the large card is tomorrow', async () => {
  const data = fixture(), page = await wall(AFTERNOON, { body: data });
  assert.match(page.text('.hero .when'), /^TOMORROW · Sat,? 19 Dec$/);
  assert.equal(scores(page)[0], String(expected(data, '2026-12-19').score));
  assert.equal(page.$$('.strip .card').length, 6);
});

test('old data is marked, and a past day is never shown', async () => {
  const page = await wall('2026-12-20T08:00:00Z', { body: fixture() });
  assert.match(page.text('#stamp'), /^OLD DATA: /);
  assert.match(page.text('.hero .when'), /^TODAY · Sun,? 20 Dec$/);
  assert.match((await wall('2027-02-20T08:00:00Z', { body: fixture() })).text('.msg'), /^No forecast/);
});

test('a failed load says so', async () => {
  for (const r of [{ fail: true }, { status: 503, body: { error: 'x' } }, { status: 404 }]) assert.match((await wall(MORNING, r)).text('.msg'), /^No data/);
});

test('missing numbers and unrated days show a dash, not NaN', async () => {
  const data = fixture();
  for (const s of data.sources) for (const d of s.days) {
    if (d.date === '2026-12-18') { d.gust_kmh = d.wind_kmh = d.sun_pct = null; d.ride.gust_kmh = d.ride.wind_kmh = d.ride.sun_pct = null; }
    if (d.date === '2026-12-19') d.ride = null;
  }
  const page = await wall(MORNING, { body: data });
  assert.match(page.text('.facts'), /Wind–Sun–$/);
  assert.equal(scores(page)[1], '–');
  assert.ok(page.$('.strip .card').classList.contains('none'));
  assert.doesNotMatch(page.text('#main'), /NaN|null|undefined/);
});
