import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHistory } from '../lib/history.mjs';
import { updateAccuracy, emptyLog, summarize, summarizeHistory, publicView } from '../lib/accuracy.mjs';
import { addDays } from '../lib/time.mjs';

const pad = (n) => String(n).padStart(2, '0');
// Hourly API-style answer from 2026-11-20 for `days` days; sums are labelled with the END of the hour.
function api(days, { ifsNoSnow = true } = {}) {
  const time = [];
  for (let d = 0; d < days; d++) for (let h = 0; h < 24; h++) time.push(`${addDays('2026-11-20', d)}T${pad(h)}:00`);
  const n = time.length;
  const hourly = { time };
  for (const lead of [1, 3]) {
    for (const model of ['ecmwf_ifs025', 'icon_seamless']) {
      const ifs = model === 'ecmwf_ifs025';
      const set = (v, f) => { hourly[`${v}_previous_day${lead}_${model}`] = time.map((t, i) => f(i, +t.slice(11, 13))); };
      set('temperature_2m', () => -4);
      set('precipitation', (i) => (i === 31 ? 2 : 0)); // 2 mm stamped 07:00 on 21 Nov (the hour that ended then)
      set('snowfall', () => (ifs && ifsNoSnow ? null : 0));
      set('sunshine_duration', (i, h) => (h >= 9 && h <= 16 ? 3600 : 0));
      set('wind_speed_10m', () => 8);
      set('wind_gusts_10m', () => (ifs ? null : 20));
    }
  }
  return { hourly };
}

test('history series: sums move from end-of-hour to start-of-hour labels; IFS snow is estimated, gusts missing', () => {
  const out = parseHistory(api(3), 2286);
  assert.deepEqual(out.map((s) => s.id), ['om_ecmwf_2286', 'om_icon_2286']);
  const ifs = out[0], icon = out[1];
  assert.equal(ifs.snow_estimated, true); assert.equal(icon.snow_estimated, false);
  // precipitation 2 mm is stamped at index 31 (= 21 Nov 07:00, end of the hour), so it belongs to the hour starting 06:00
  const s = ifs.series[1], i = s.time.indexOf('2026-11-21T06');
  assert.equal(s.precip[i], 2);
  assert.equal(s.snow[i], 2.4); // estimated: at -4 C, 1.2 cm of snow per mm of water
  assert.ok(s.gust.every((v) => v == null));
  assert.ok(icon.series[3].gust.some((v) => v === 20));
  assert.ok(ifs.series[3]); // lead 3 is there too
});

function station(dates) {
  const o = { time: [], temp: [], precip: [], sun: [], wind: [], gust: [], hs: [] };
  for (const date of dates) for (let h = 0; h < 24; h++) {
    o.time.push(`${date}T${pad(h)}`); o.temp.push(-6); o.precip.push(0); o.sun.push(h >= 9 && h <= 15 ? 1 : 0); o.wind.push(8); o.gust.push(20); o.hs.push(null);
  }
  return o;
}
const run = (acc, extra) => updateAccuracy(acc, { sources: [], stations: {}, observations: {}, today: '2026-11-27', nowIso: 'n', ...extra });

test('backfill adds scored, flagged rows only for days the stations cover, once', () => {
  const history = parseHistory(api(8), 2286); // 20-27 Nov
  const obs = { WFJ: station(['2026-11-23', '2026-11-24', '2026-11-25']) };
  let acc = run(emptyLog(), { observations: obs, history });
  const bf = acc.rows.filter((r) => r.backfill);
  assert.ok(bf.length > 0);
  assert.ok(bf.every((r) => r.status === 'scored' && ['2026-11-23', '2026-11-24', '2026-11-25'].includes(r.target_date)));
  assert.ok(bf.every((r) => r.id.endsWith('-bf')));
  assert.equal(bf.length, 2 * 2 * 3); // 2 sources x 2 leads x 3 days
  assert.ok(acc.backfill.openmeteo);
  // not done twice
  const again = run(acc, { observations: obs, history });
  assert.equal(again.rows.length, acc.rows.length);
});

test('backfilled rows stay out of the live scoreboard and the page rows, and show in the history block', () => {
  const history = parseHistory(api(8), 2286);
  const acc = run(emptyLog(), { observations: { WFJ: station(['2026-11-23', '2026-11-24']) }, history });
  const live = summarize(acc, '2026-11-27');
  assert.equal(live.scored_rows, 0); assert.equal(live.scored_days, 0); assert.equal(live.sources.length, 0);
  assert.equal(live.combined.all, null); assert.equal(live.best_single, null);
  assert.equal(publicView(acc).rows.length, 0);
  const h = live.history;
  assert.equal(h.scored_days, 2); assert.equal(h.sources.length, 2); assert.equal(h.scored_rows, 8);
  const ifs = h.sources.find((s) => s.id === 'om_ecmwf_2286');
  assert.equal(ifs.by_lead[1].tmax.n, 2);
  assert.ok(ifs.by_lead[1].ride.n === 2); // snow was estimated, so IFS still gets a ride rating
  assert.equal(h.combined[1].n, 2); // median of the two Open-Meteo sources per day
});

test('nothing is marked done when no day could be scored (no station record yet)', () => {
  const acc = run(emptyLog(), { observations: {}, history: parseHistory(api(8), 2286) });
  assert.equal(acc.rows.length, 0); assert.ok(!acc.backfill?.openmeteo);
});

test('where a live forecast exists for the same day, source and lead, history counts that one', () => {
  const history = parseHistory(api(8), 2286);
  const acc = run(emptyLog(), { observations: { WFJ: station(['2026-11-24']) }, history });
  const bfRow = acc.rows.find((r) => r.source_id === 'om_icon_2286' && r.lead_days === 1);
  const live = JSON.parse(JSON.stringify(bfRow)); live.id = live.id.replace(/-bf$/, ''); delete live.backfill; live.fc.tmax_c = 99;
  acc.rows.push(live);
  const h = summarizeHistory(acc);
  assert.equal(h.scored_rows, 4); // not 5
  const icon = h.sources.find((s) => s.id === 'om_icon_2286').by_lead[1];
  assert.equal(icon.tmax.n, 1); assert.ok(icon.tmax.bias > 90);
});
