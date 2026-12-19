// Which independent forecast a source belongs to. The page shows 11 source rows, but only four forecasts stand behind
// them: the MeteoSwiss local forecast (four points), Met.no, ECMWF IFS and DWD ICON (each at three heights, with the
// same sun and nearly the same weather at every height). A combined rating that counted every row would let Open-Meteo
// outvote the rest six to five, so the combined result gives each forecast one vote: sources of the same forecast are
// averaged first, then the forecasts are averaged. public/combine-core.mjs (the page's copy, since files under public/ do not reach the
// functions) repeats this mapping; test/combine-core.test.mjs checks that the two agree.
export const FORECAST_NAMES = { meteoswiss: 'MeteoSwiss', metno: 'Met.no', ecmwf: 'ECMWF IFS', icon: 'DWD ICON' };

export function forecastKey(sourceId) {
  const id = String(sourceId || '');
  if (id.startsWith('ms_')) return 'meteoswiss';
  if (id.startsWith('mn_')) return 'metno';
  if (id.startsWith('om_ecmwf')) return 'ecmwf';
  if (id.startsWith('om_icon')) return 'icon';
  return id; // anything unknown counts as a forecast of its own
}
