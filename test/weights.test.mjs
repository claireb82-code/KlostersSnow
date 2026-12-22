// The weighting test (backtest/scripts/weights.mjs): its "equal votes" must be the scoreboard's own combined rating, and weights must do what they say.
import test from 'node:test';
import assert from 'node:assert/strict';
import { combinedRide } from '../lib/accuracy.mjs';
import { rate } from '../lib/ride.mjs';
import { daysOf, judge, VERSIONS } from '../backtest/scripts/weights.mjs';

const calm = { fresh: 0, older: 0, during: 0, sun: 0.9, hi: -3, wind: 5, gust: 12 };
const row = (date, source_id, fc, obs, more = {}) => ({ target_date: date, source_id, lead_days: 1, status: 'scored', fc: { ride_score: fc, ride_in: calm }, obs: { ride_score: obs }, ...more });
const day = (date, ms, mn, ec, ic, obs) => [row(date, 'ms_wfj', ms, obs), row(date, 'ms_village', ms + 10, obs + 6), row(date, 'mn_2286', mn, obs), row(date, 'om_ecmwf_2286', ec, obs), row(date, 'om_icon_2286', ic, obs)];
const rows = [...day('2026-12-10', 20, 60, 80, 50, 10), ...day('2026-12-11', 70, 65, 90, 61, 75)];

test('equal votes give the same result as the scoreboard', () => {
  const j = judge(daysOf(rows, 1), VERSIONS['equal votes (the site)']), c = combinedRide(rows, 1);
  assert.deepEqual([j.n, Math.round(j.mae * 10) / 10, Math.round(j.bias * 10) / 10, Math.round(j.verdict)], [c.n, c.mae, c.bias, c.band_hit]);
});

test('weights, and MeteoSwiss wind for all', () => {
  const [d] = daysOf(rows, 1);
  assert.equal(VERSIONS['MeteoSwiss + ICON'](d), (25 + 50) / 2);
  assert.equal(VERSIONS['MeteoSwiss double'](d), (2 * 25 + 60 + 80 + 50) / 5);
  const stormy = rows.map((r) => (r.source_id === 'ms_wfj' ? { ...r, fc: { ...r.fc, ride_in: { ...calm, wind: 60, gust: 90 } } } : r));
  assert.equal(VERSIONS['equal, MeteoSwiss wind for all'](daysOf(stormy, 1)[0]), (25 + 3 * rate({ ...calm, wind: 60, gust: 90 }).score) / 4);
});

test('rebuilt days, unscored rows and days without all four forecasts are left out', () => {
  const extra = [...day('2026-11-01', 1, 1, 1, 1, 1).map((r) => ({ ...r, backfill: true })), ...day('2026-12-12', 1, 1, 1, 1, 1).slice(0, 4), ...day('2026-12-13', 1, 1, 1, 1, 1).map((r) => ({ ...r, status: 'pending', obs: null }))];
  assert.deepEqual(daysOf([...rows, ...extra], 1).map((d) => d.date), ['2026-12-10', '2026-12-11']);
  assert.equal(judge([], VERSIONS['ICON only']), null);
});
