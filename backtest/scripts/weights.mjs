// Would another way of combining the four forecasts give a better ride rating? Reads a saved accuracy log (never Redis, writes nothing):
//   npm run backtest:weights -- <accuracy_log.json or .json.gz>      (the file is in the daily backup, see README, Back-testing)
// Every version is judged against the same measured score (the one the dashboard's scoreboard uses), so a weighting cannot change what it
// is judged by. Only days on which all four forecasts have a rating count.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { forecastKey, FORECAST_NAMES } from '../../lib/forecast.mjs';
import { rate, band } from '../../lib/ride.mjs';

const KEYS = Object.keys(FORECAST_NAMES);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const weigh = (w) => (day) => KEYS.reduce((n, k) => n + (w[k] ?? 0) * day.score[k], 0) / KEYS.reduce((n, k) => n + (w[k] ?? 0), 0);

export const VERSIONS = {
  'equal votes (the site)': weigh({ meteoswiss: 1, metno: 1, ecmwf: 1, icon: 1 }),
  'without Met.no': weigh({ meteoswiss: 1, ecmwf: 1, icon: 1 }),
  'without ECMWF': weigh({ meteoswiss: 1, metno: 1, icon: 1 }),
  'MeteoSwiss double': weigh({ meteoswiss: 2, metno: 1, ecmwf: 1, icon: 1 }),
  'MeteoSwiss + ICON': weigh({ meteoswiss: 1, icon: 1 }),
  'MeteoSwiss only': weigh({ meteoswiss: 1 }),
  'Met.no only': weigh({ metno: 1 }),
  'ECMWF only': weigh({ ecmwf: 1 }),
  'ICON only': weigh({ icon: 1 }),
  'equal, MeteoSwiss wind for all': (day) => day.sameWind,
};

/** The live days (not the rebuilt ones) scored at this many days ahead: each forecast's rating, and the measured one. */
export function daysOf(rows, lead) {
  const byDate = Map.groupBy(rows.filter((r) => !r.backfill && r.lead_days === lead && r.status === 'scored' && r.fc.ride_score != null && r.obs?.ride_score != null), (r) => r.target_date);
  const out = [];
  for (const [date, rs] of [...byDate].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const by = Map.groupBy(rs, (r) => forecastKey(r.source_id));
    if (!KEYS.every((k) => by.has(k))) continue;
    const per = (f) => Object.fromEntries(KEYS.map((k) => [k, mean(by.get(k).map(f))]));
    const w = rs.find((r) => r.source_id === 'ms_wfj')?.fc.ride_in; // MeteoSwiss's forecast for the Weissfluhjoch station
    const windy = (r) => (forecastKey(r.source_id) === 'meteoswiss' ? r.fc.ride_score : r.fc.ride_in ? rate({ ...r.fc.ride_in, wind: w.wind, gust: w.gust }).score : NaN);
    out.push({ date, score: per((r) => r.fc.ride_score), measured: Math.round(mean(Object.values(per((r) => r.obs.ride_score)))), sameWind: w ? mean(Object.values(per(windy))) : NaN });
  }
  return out;
}

/** Typical miss, usual error (above 0: too high) and how often the verdict was right (%), over the days this version has a rating for. */
export function judge(days, version) {
  const pairs = days.map((d) => [Math.round(version(d)), d.measured]).filter(([f]) => !Number.isNaN(f));
  if (!pairs.length) return null;
  return { n: pairs.length, mae: mean(pairs.map(([f, m]) => Math.abs(f - m))), bias: mean(pairs.map(([f, m]) => f - m)), verdict: 100 * mean(pairs.map(([f, m]) => Number(band(f) === band(m)))) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) { console.error('usage: npm run backtest:weights -- <accuracy_log.json or .json.gz>'); process.exit(1); }
  const raw = readFileSync(file);
  const { rows } = JSON.parse(file.endsWith('.gz') ? gunzipSync(raw) : raw);
  for (const lead of [1, 3]) {
    const days = daysOf(rows, lead);
    console.log(`\n${lead} day${lead > 1 ? 's' : ''} ahead: ${days.length} days${days.length ? `, ${days[0].date} to ${days.at(-1).date}, ${days.filter((d) => d.measured < 40).length} of them measured poor` : ''}`);
    for (const [name, version] of Object.entries(VERSIONS)) {
      const j = judge(days, version);
      if (j) console.log(`  ${name.padEnd(31)} miss ${j.mae.toFixed(1).padStart(5)}   too high by ${j.bias.toFixed(1).padStart(5)}   right verdict ${j.verdict.toFixed(0).padStart(3)}%   ${j.n} days`);
    }
  }
}
