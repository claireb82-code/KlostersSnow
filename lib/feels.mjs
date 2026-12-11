// Feels-like temperature: the standard wind chill (Environment Canada / US NWS), worked out the same way for every source so they
// stay comparable. It only uses air temperature and the forecast wind (10 m above ground), so it is "standing in the wind":
// real riding is colder (you move faster than the wind), and it ignores sun, which feels warmer. It is defined for 10 °C or colder
// and wind above 4.8 km/h; outside that the feels-like is the air temperature.

/** Wind chill in °C for air temperature `t` (°C) and wind `v` (km/h). */
export function windChill(t, v) {
  if (t == null || v == null || t > 10 || v <= 4.8) return t;
  const p = Math.pow(v, 0.16);
  return 13.12 + 0.6215 * t - 11.37 * p + 0.3965 * t * p;
}

/**
 * Feels-like over some hours: the average and the coldest hour. `temps` and `winds` are hourly arrays of the same length; an hour
 * counts only when it has both. Returns null when fewer than `need` hours have both.
 */
export function feelsOver(temps, winds, need) {
  const f = [];
  temps.forEach((t, i) => { if (t != null && winds[i] != null && !Number.isNaN(t) && !Number.isNaN(winds[i])) f.push(windChill(t, winds[i])); });
  if (f.length < need) return null;
  return { avg: f.reduce((a, b) => a + b, 0) / f.length, min: Math.min(...f) };
}
