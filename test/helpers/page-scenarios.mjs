// The page scenarios (run by test/page.test.mjs, one child process each). Each is { open(), run(page, assert) }: open() gives the options
// of openPage() (time, data, storage ...), run() drives the page and returns { label: snapshot text } (compared with
// test/fixtures/page/<name>.txt) or nothing when it only asserts. Data: test/fixtures/latest.json and accuracy.json (real public data,
// see make-fixtures.mjs); a case the real data lacks is derived from it here, in code.
import { readFileSync } from 'node:fs';

const fixture = (f) => JSON.parse(readFileSync(new URL('../fixtures/' + f, import.meta.url), 'utf8'));
const MORNING = '2026-12-18T08:00:00Z'; // 09:00 in Zurich, on the data's own day
const AFTERNOON = '2026-12-18T12:30:00Z'; // 13:30 in Zurich: today is closed
const GENERATED = '2026-12-18T07:05:00.000Z'; // the morning refresh (the real file was written at 13:05, after "now")
const ok = (body, headers) => ({ status: 200, body, headers: { 'X-Refresh': 'fresh', ...headers } });

/** The saved forecasts, as of the morning refresh; edit(l) changes the copy. */
function latest(edit) { const l = fixture('latest.json'); l.generated_at = GENERATED; if (edit) edit(l); return l; }
/** The accuracy data as the site sends it (no day has been scored yet in the real file). */
const accuracy = (edit) => { const a = fixture('accuracy.json'); if (edit) edit(a); return a; };
/** A scored log: the summary of the rebuilt history stands in for the scoreboard, and some saved rows are marked as checked. */
function scored(a) {
  const H = a.summary.history;
  const singles = H.sources.map((s) => ({ id: s.id, label: s.label, ...s.by_lead.all.ride })).sort((x, y) => x.mae - y.mae);
  a.summary = {
    ...a.summary, scored_rows: H.scored_rows, pending_rows: 10, scored_days: H.scored_days, first_day: H.first_day, last_day: H.last_day,
    sources: H.sources.map((s) => ({ ...s, pending: 0, snow_all: null })), combined: H.combined, best_single: singles[0],
  };
  a.rows.slice(0, 12).forEach((r) => {
    const f = r.fc;
    r.status = 'scored';
    r.obs = { tmax_c: f.tmax_c + 1, tmin_c: f.tmin_c - 1, precip_mm: 0.4, sun_pct: f.sun_pct + 10, wind_kmh: f.wind_kmh + 2, gust_kmh: f.gust_kmh + 3, ride_score: f.ride_score + 5 };
  });
}

/** The lift status as /api/lifts sends it (made up, read at 08:55 Zurich time on the data's own day); edit(l) changes the copy. */
const lifts = (edit) => { const l = fixture('lifts.json'); if (edit) edit(l); return l; };
const base = (o = {}) => ({ now: MORNING, latest: ok(latest()), accuracy: ok(accuracy()), lifts: ok(lifts()), ...o });
const labelled = (page, text) => page.$$('button').find((b) => b.textContent === text);
const press = (page, text) => { const b = labelled(page, text); if (!b) throw new Error('no button "' + text + '"'); page.click(b); };
const MATRIX = ['#table-section'];
const TOP = ['header', '#banners', '#prefs', '#today', '#picks', '#picknote'];

export const scenarios = {};
const add = (name, open, run) => { scenarios[name] = { open, run }; };

/* ---------- snapshots ---------- */
add('default-morning', () => base(), async (page) => {
  await page.ready();
  const s = { 'the page as loaded': page.snapshot(['main.kd']) };
  page.click(page.$('#ridetoggle')); page.click(page.$('#matrixtoggle'));
  s['day table and matrix opened'] = page.snapshot(['#ridedetail', '#table-section']);
  return s;
});

for (const [id, label] of [['ride', 'Ride score'], ['snow', 'Snow (cm)'], ['temp', 'High / low (°C)'], ['freeze', 'Freezing level (m)'], ['sun', 'Sun (%)'], ['wind', 'Wind / gusts (km/h)']]) {
  add('matrix-' + id, () => base(), async (page) => {
    await page.ready(); page.click(page.$('#matrixtoggle')); press(page, label);
    return { ['matrix: ' + label]: page.snapshot(MATRIX) };
  });
}

add('days-16', () => base(), async (page) => {
  await page.ready(); page.click(page.$('#more'));
  return { '16 days': page.snapshot(['#more', '#picks', '#glance', '#ridechart', '#snowchart', '#temps-section', MATRIX[0]]) };
});

add('after-13', () => base({ now: AFTERNOON }), async (page) => {
  await page.ready();
  return { 'today closed': page.snapshot([...TOP, '#ridechart']) };
});

for (const [name, search] of [
  ['prefs-powder-wind', '?prefs=powder:love,wind:hate'],
  ['prefs-sun-cold-dry', '?prefs=sunshine:nosun,cold:feel,falling:dry'],
  ['prefs-dontcare-love', '?prefs=powder:dontcare,wind:dontcare,falling:love,sunshine:love'],
  ['prefs-unknown-value', '?prefs=wind:bogus,powder:love'],
]) {
  add(name, () => base({ search }), async (page, assert) => {
    await page.ready();
    assert.ok(page.window.localStorage.getItem('kd-prefs') != null, 'a link opened with settings saves them');
    press(page, 'Your idea of a good day');
    return { [search]: page.snapshot([...TOP, '#prefs', '#ridechart', '#glance']) };
  });
}

add('accuracy-live', () => base(), async (page) => {
  await page.ready(); page.click(page.$('#accuracytoggle')); await page.accuracyDone();
  return { 'opened, nothing scored yet': page.snapshot(['#accuracy-section']) };
});
for (const [name, tab] of [['accuracy-scored-all', null], ['accuracy-scored-lead1', '1 day ahead'], ['accuracy-scored-lead3', '3 days ahead']]) {
  add(name, () => base({ accuracy: ok(accuracy(scored)) }), async (page) => {
    await page.ready(); page.click(page.$('#accuracytoggle')); await page.accuracyDone();
    if (tab) press(page, tab);
    return { [tab || 'both ranges']: page.snapshot(['#score-section']) };
  });
}
add('accuracy-empty', () => base({ accuracy: { status: 404, body: { empty: true } } }), async (page) => {
  await page.ready(); page.click(page.$('#accuracytoggle')); await page.accuracyDone();
  return { 'empty log': page.snapshot(['#accuracy-section']) };
});
add('accuracy-failure-retry', () => base({ accuracy: [{ status: 500 }, ok(accuracy(scored))] }), async (page, assert) => {
  await page.ready(); page.click(page.$('#accuracytoggle')); await page.accuracyDone();
  const s = { 'failed': page.snapshot(['#accuracy-section']) };
  press(page, 'Try again');
  await page.waitFor(() => /Over \d+ days/.test(page.text('#verdict')), 'the retry to show the scoreboard');
  assert.equal(page.requests.filter((r) => r.includes('part=accuracy')).length, 2);
  s['after Try again'] = page.snapshot(['#accuracy-section']);
  return s;
});

add('stale-source-and-errors', () => base({
  latest: ok(latest((l) => { l.sources[10].stale = true; l.errors = [{ group: 'metno', id: 'mn_2286', message: 'timed out' }, { group: 'bulletin', message: 'HTTP 503' }]; })),
}), async (page) => {
  await page.ready(); page.click(page.$('#matrixtoggle'));
  return { 'banner and old-data row': page.snapshot(['#banners', ...MATRIX]) };
});
add('old-data-banner', () => base({ latest: ok(latest((l) => { l.generated_at = '2026-12-16T08:00:00.000Z'; })) }), async (page) => {
  await page.ready();
  return { 'two days old': page.snapshot(['header', '#banners']) };
});
add('missing-bulletin', () => base({ latest: ok(latest((l) => { l.slf.bulletin = null; })) }), async (page) => {
  await page.ready();
  return { 'no bulletin': page.snapshot(['#official-section']) };
});
add('davos-danger-differs', () => base({
  latest: ok(latest((l) => { const al = l.slf.bulletin.also; al.differs = true; al.danger = [{ level: 'high', period: 'all_day', elevation: null }]; })),
}), async (page) => {
  await page.ready();
  return { 'Davos rated differently': page.snapshot(['#official-section']) };
});
add('snow-depth-old', () => base(), async (page) => { // the real readings are from 14 Dec
  await page.ready();
  return { 'old readings': page.snapshot(['#official-section']) };
});
add('snow-depth-fresh', () => base({
  latest: ok(latest((l) => { for (const k of Object.keys(l.slf.stations)) l.slf.stations[k].latest.at = '2026-12-18T05:30:00.000Z'; })),
}), async (page) => {
  await page.ready();
  return { 'fresh readings': page.snapshot(['#official-section']) };
});
add('no-data', () => base({ latest: { status: 404, body: { empty: true } } }), async (page) => {
  await page.ready();
  return { 'no data': page.snapshot(['header', '#banners', '#prefs', '#today', '#picks', '#ridechart', '#glance', '#slf']) };
});

/* ---------- direct assertions ---------- */
const hits = (page, chart) => page.$$(`${chart} svg rect[fill="transparent"]`);

add('tooltips-ride-mouse', () => base(), async (page, assert) => {
  await page.ready();
  const tip = page.$('#ridechart .kd-tip');
  assert.ok(tip.hidden, 'hidden until the pointer is over a day');
  page.pointer(hits(page, '#ridechart')[1], 'pointermove', { clientX: 140, clientY: 120 });
  assert.ok(!tip.hidden); assert.equal(tip.dataset.day, '2026-12-19');
  assert.match(tip.textContent, /^Sat 19 Dec/); assert.match(tip.textContent, /Sat 19 Dec · \d+ · (Good|Mixed|Poor) day/);
  assert.match(tip.textContent, /Click the bar for each source's numbers/);
  assert.ok(!tip.classList.contains('below'), 'a mouse tip floats over the chart');
  page.pointer(hits(page, '#ridechart')[1], 'pointerleave');
  assert.ok(tip.hidden, 'the pointer left');
  assert.ok(page.$('#ridedetail').hidden);
  page.click(hits(page, '#ridechart')[1]); // a click on a bar opens the day table for that day
  assert.ok(!page.$('#ridedetail').hidden); assert.equal(page.text('#detail-h'), 'Sat 19 Dec in detail'); assert.equal(page.text('#ridetoggle'), 'Hide the day table');
  assert.ok(page.$$('#detail tbody tr').length > 5, 'a row per source and the combined row');
  page.click(hits(page, '#ridechart')[1]); // the same bar again closes it
  assert.ok(page.$('#ridedetail').hidden);
});

add('tooltips-ride-touch', () => base(), async (page, assert) => {
  await page.ready();
  const tip = () => page.$('#ridechart .kd-tip');
  page.tap(hits(page, '#ridechart')[2]);
  assert.ok(!tip().hidden, 'a tap shows the tip and keeps it'); assert.equal(tip().dataset.day, '2026-12-20');
  assert.ok(tip().classList.contains('below'), 'on touch the tip sits under the chart');
  assert.match(tip().textContent, /Tap the bar again for each source's numbers/);
  assert.ok(page.$('#ridedetail').hidden, 'the first tap does not open the table');
  page.pointer(hits(page, '#ridechart')[2], 'pointerleave', { pointerType: 'touch' });
  assert.ok(!tip().hidden, 'a finger lift does not hide it');
  page.tap(hits(page, '#ridechart')[3]); // another day: shows that day, still no table
  assert.equal(tip().dataset.day, '2026-12-21'); assert.ok(page.$('#ridedetail').hidden);
  page.tap(hits(page, '#ridechart')[3]); // the same day again: opens the table
  assert.ok(!page.$('#ridedetail').hidden); assert.equal(page.text('#detail-h'), 'Mon 21 Dec in detail');
  page.tap(hits(page, '#ridechart')[4]);
  assert.ok(!tip().hidden);
  page.pointer(page.document.body, 'pointerdown', { pointerType: 'touch' }); // a touch elsewhere hides it
  assert.ok(tip().hidden);
});

add('tooltips-snow', () => base(), async (page, assert) => {
  await page.ready();
  const tip = page.$('#snowchart .kd-tip');
  assert.ok(tip.hidden);
  page.pointer(hits(page, '#snowchart')[0], 'pointermove', { clientX: 90, clientY: 100 });
  assert.ok(!tip.hidden); assert.match(tip.textContent, /^Fri 18 Dec/); assert.match(tip.textContent, /cm at \d+ m/);
  const want = latest().sources.filter((x) => (x.days.find((d) => d.date === '2026-12-18') || {}).snow_cm != null).length;
  assert.equal(tip.querySelectorAll('div').length, want, 'a line per source that has a figure for the day');
  page.pointer(hits(page, '#snowchart')[0], 'pointerleave'); assert.ok(tip.hidden);
  page.tap(hits(page, '#snowchart')[4]);
  assert.ok(!tip.hidden, 'a tap shows it and keeps it'); assert.match(tip.textContent, /^Tue 22 Dec/);
  page.pointer(hits(page, '#snowchart')[4], 'pointerleave', { pointerType: 'touch' }); assert.ok(!tip.hidden);
  page.pointer(page.document.body, 'pointerdown', { pointerType: 'touch' }); assert.ok(tip.hidden);
});

add('tooltips-temperatures', () => base(), async (page, assert) => {
  await page.ready();
  for (const id of ['#highchart', '#lowchart', '#freezechart']) {
    const tip = page.$(`${id} .kd-tip`), focus = page.$(`${id} .kd-focus`), hit = hits(page, id)[0];
    assert.ok(tip.hidden); assert.equal(focus.style.display, 'none');
    page.pointer(hit, 'pointermove', { clientX: 400, clientY: 100 });
    assert.ok(!tip.hidden); assert.match(tip.textContent, /^\w{3} \d+ Dec/); assert.equal(focus.style.display, '');
    assert.match(tip.textContent, id === '#freezechart' ? /\d+ m/ : /-?\d+(\.\d+)? °C at \d+ m/);
    page.pointer(hit, 'pointerleave'); assert.ok(tip.hidden); assert.equal(focus.style.display, 'none');
    page.tap(hit, { clientX: 200, clientY: 100 }); assert.ok(!tip.hidden, 'a tap shows it and keeps it');
    page.pointer(page.document.body, 'pointerdown', { pointerType: 'touch' }); assert.ok(tip.hidden); assert.equal(focus.style.display, 'none');
  }
});

add('day-table-from-matrix-header', () => base(), async (page, assert) => {
  await page.ready(); page.click(page.$('#matrixtoggle'));
  const ths = () => page.$$('#matrix thead th.click');
  assert.equal(ths().length, 10); assert.ok(page.$('#ridedetail').hidden);
  page.click(ths()[2]);
  assert.ok(!page.$('#ridedetail').hidden); assert.equal(page.text('#detail-h'), 'Sun 20 Dec in detail');
  assert.ok(ths()[2].classList.contains('sel'), 'the chosen day is marked');
  ths()[3].dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.equal(page.text('#detail-h'), 'Mon 21 Dec in detail'); assert.ok(ths()[3].classList.contains('sel'));
  page.click(ths()[3]); // the same day again closes the table
  assert.ok(page.$('#ridedetail').hidden);
  page.click(page.$('#ridetoggle')); assert.ok(!page.$('#ridedetail').hidden); assert.equal(page.text('#ridetoggle'), 'Hide the day table');
});

add('settings-toggle-save-rescore', () => base(), async (page, assert) => {
  await page.ready();
  const store = () => page.window.localStorage.getItem('kd-prefs');
  const chart = () => page.snapshot(['#ridechart', '#today', '#picks']);
  const site = chart();
  assert.equal(store(), null); assert.equal(page.$$('.kd-prefs-chip').length, 0); assert.ok(!page.$('#prefspanel'));
  press(page, 'Your idea of a good day');
  assert.ok(page.$('#prefspanel')); assert.equal(labelled(page, 'Your idea of a good day').getAttribute('aria-expanded'), 'true');
  press(page, 'Don\u2019t care'); // the first of the buttons with this label: Powder
  assert.equal(store(), 'powder:dontcare'); assert.equal(page.$$('.kd-prefs-chip').length, 1);
  const pressed = () => page.$$('.kd-prefs-choices button[aria-pressed="true"]').map((b) => b.textContent);
  assert.deepEqual(pressed(), ['Don\u2019t care']);
  press(page, 'Hate it');
  assert.equal(store(), 'powder:dontcare,wind:hate');
  assert.notEqual(chart(), site, 'the days are scored again with the new settings');
  assert.match(page.text('#ridekey'), /These are your settings, not the site/);
  press(page, 'Feel the cold'); press(page, 'Prefer dry'); press(page, 'Love it'); // Love it: the first one, Powder
  assert.equal(store(), 'powder:love,wind:hate,cold:feel,falling:dry');
  press(page, 'Love it'); // a pressed button clears its setting
  assert.equal(store(), 'wind:hate,cold:feel,falling:dry');
  press(page, 'Clear my choices');
  assert.equal(store(), ''); assert.equal(page.$$('.kd-prefs-chip').length, 0); assert.deepEqual(pressed(), []);
  assert.equal(chart(), site, 'nothing chosen is the site\u2019s own view again');
  press(page, 'Copy my settings link');
  await page.waitFor(() => /Copy this link: https:\/\/klosters\.test\/$/.test(page.text('.kd-prefs-actions .kd-note')), 'the link text');
});

add('accuracy-requested-only-on-opening', () => base(), async (page, assert) => {
  await page.ready();
  const acc = () => page.requests.filter((r) => r.includes('part=accuracy')).length;
  assert.deepEqual(page.requests.filter((r) => !r.includes('/api/lifts')).length, 1); assert.equal(acc(), 0); assert.ok(page.$('#accuracybody').hidden);
  page.click(page.$('#accuracytoggle'));
  assert.equal(acc(), 1); await page.accuracyDone();
  page.click(page.$('#accuracytoggle')); page.click(page.$('#accuracytoggle')); // closed, opened again: no second request
  assert.equal(acc(), 1); assert.equal(page.text('#accuracytoggle'), 'Hide the accuracy check');
  page.click(page.$('#accuracyclose')); assert.ok(page.$('#accuracybody').hidden); assert.equal(page.text('#accuracytoggle'), 'Show the accuracy check');
});

add('ride-core-fails', () => base({ blocked: ['ride-core.mjs'] }), async (page, assert) => {
  await page.ready();
  assert.match(page.text('#takeaway'), /Best day to ride:/);
  assert.ok(page.$('#ridechart svg'), 'the chart still draws');
  assert.equal(page.$('#prefs').children.length, 0, 'no settings button without the shared scoring code');
  assert.equal(page.window.localStorage.getItem('kd-prefs'), null);
});

add('combine-core-fails', () => base({ blocked: ['combine-core.mjs'] }), async (page, assert) => {
  await page.ready();
  assert.match(page.text('#updated'), /Please reload the page/);
  assert.equal(page.text('#takeaway'), ''); assert.equal(page.$('#ridechart svg'), null);
});

// one of the page's own modules cannot load: the script's error event shows the reload message instead of "Loading..." for ever
add('app-module-fails', () => base({ blocked: ['charts.mjs'] }), async (page, assert) => {
  await page.ready();
  assert.match(page.text('#updated'), /Please reload the page/);
  assert.equal(page.text('#takeaway'), '');
  assert.equal(page.$('#ridechart svg'), null);
  assert.equal(page.requests.length, 0, 'nothing was started');
});

/* ---------- lift status (/api/lifts) ---------- */
add('lifts-open', () => base(), async (page, assert) => {
  await page.ready();
  assert.equal(page.$('#lifts').getAttribute('data-state'), 'ready');
  const dd = page.$$('#lifts dd').map((d) => d.textContent);
  assert.deepEqual(dd, ['2 of 3 lifts open, last ascent 16:00', '1 of 2 lifts open, last ascent 16:00', 'No lifts open today (1 listed)']);
  assert.match(page.text('#lifts details'), /Seetäli ski lift: in preparation \(08:45 to 15:45\)/);
  assert.match(page.text('#lifts details'), /Totalp chairlift: closed$/);
  assert.match(page.text('#lifts .kd-note'), /read at 08:55 Zurich time/);
  assert.equal(page.$('#lifts .kd-note a').getAttribute('href'), 'https://www.davosklostersmountains.ch/en/mountains/winter/live-info/current-operating-infos');
});

add('lifts-before-and-after', () => base({ now: '2026-12-18T06:30:00Z' }), async (page, assert) => {
  await page.ready(); // 07:30 Zurich, read at 08:55 the same day (only possible in a test): the first ascent is still to come
  assert.equal(page.$$('#lifts dd')[0].textContent, '2 of 3 lifts due to open today, first at 08:15');
});

add('lifts-after-last-ascent', () => base({ now: '2026-12-18T15:30:00Z' }), async (page, assert) => {
  await page.ready(); // 16:30 Zurich
  assert.equal(page.$$('#lifts dd')[0].textContent, 'Closed for today (last ascent 16:00)');
});

add('lifts-unavailable', () => base({ lifts: { status: 503, body: { error: 'lift status unavailable' } } }), async (page, assert) => {
  await page.ready();
  assert.equal(page.$('#lifts').getAttribute('data-state'), 'unavailable');
  assert.match(page.text('#lifts'), /^The lift status is unavailable right now\./);
  assert.match(page.text('#takeaway'), /Best day to ride:/, 'the forecasts are not affected');
  assert.ok(page.$('#mountainlinks a'), 'the links stay');
});

add('lifts-network-error', () => base({ lifts: { fail: true } }), async (page, assert) => {
  await page.ready();
  assert.equal(page.$('#lifts').getAttribute('data-state'), 'unavailable');
});

add('lifts-not-today', () => base({ lifts: ok(lifts((l) => { l.fetched_at = '2026-12-17T15:00:00.000Z'; })) }), async (page, assert) => {
  await page.ready();
  assert.match(page.text('#lifts'), /^The lift status we have is not from today\./);
});

add('lifts-names-are-text', () => base({ lifts: ok(lifts((l) => { l.areas[0].lifts[0].name = '<img src=x onerror=alert(1)>'; })) }), async (page, assert) => {
  await page.ready();
  assert.equal(page.$('#lifts img'), null, 'their text is never read as HTML');
  assert.match(page.text('#lifts details'), /<img src=x onerror=alert\(1\)>: open/);
});
