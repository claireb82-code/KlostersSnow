// Live readings: Holfuy (wind, temperature) and SLF (snow, temperature, wind). Times are saved as UTC ISO plus the Zurich day.
import { getJson } from '../../lib/http.mjs';
import { localParts } from '../../lib/time.mjs';
import { HOLFUY, SLF_IMIS, SLF_MANUAL } from './sites.mjs';

const num = (v, d = 1) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const when = (s) => {
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? { at: new Date(ms).toISOString(), day: localParts(ms).date } : null;
};

/** Latest reading of each Holfuy station (km/h, deg C). One call only: Holfuy allows one a minute, so never retry. */
export async function fetchHolfuy() {
  const ids = HOLFUY.map((h) => h.id);
  const d = await getJson(`https://api.holfuy.com/?s=${ids.join(',')}&info`, { retries: 0, timeoutMs: 20000 }); // the function has 30 s
  if (!Array.isArray(d?.data)) throw new Error('Holfuy: no data list in the answer');
  const out = [];
  for (const x of d.data) {
    const t = when(x.dateTime);
    if (!ids.includes(Number(x.stationId)) || !t) continue;
    const w = x.wind || {};
    const r = { station: String(x.stationId), ...t, wind: num(w.speed), gust: num(w.gust), wind_min: num(w.speedMin), dir: num(w.direction), temp: num(x.temperature) };
    if (r.wind == null && r.temp == null) continue;
    out.push(r);
  }
  return out;
}

const kmh = (v) => num(typeof v === 'number' ? v * 3.6 : null);
const SLF = 'https://measurement-api.slf.ch/public/api';

/** Up to 24 h of readings for every SLF station. One failing station goes into `failed`; throws only if all fail. */
export async function fetchSlf() {
  const jobs = [
    ...SLF_IMIS.map((code) => ({ code, url: `${SLF}/imis/station/${code}/measurements`, map: (m) => ({ hs: num(m.HS), temp: num(m.TA_30MIN_MEAN), rh: num(m.RH_30MIN_MEAN), rswr: num(m.RSWR_30MIN_MEAN), wind: kmh(m.VW_30MIN_MEAN), gust: kmh(m.VW_30MIN_MAX), dir: num(m.DW_30MIN_MEAN) }) })),
    ...SLF_MANUAL.map((code) => ({ code, url: `${SLF}/study-plot/station/${code}/measurements`, map: (m) => ({ hs: num(m.HS), hn: num(m.HN_1D), hnw: num(m.HNW_1D) }) })),
  ];
  const readings = {};
  const failed = [];
  await Promise.all(jobs.map(async (j) => {
    try {
      const d = await getJson(j.url);
      if (!Array.isArray(d)) throw new Error('not a list');
      readings[j.code] = d.flatMap((m) => { const t = when(m.measure_date); return t ? [{ ...t, ...j.map(m) }] : []; });
    } catch (e) { failed.push({ station: j.code, error: String(e.message || e) }); }
  }));
  if (failed.length === jobs.length) throw new Error(`SLF: every station failed (${failed[0].error})`);
  return { readings, failed };
}
