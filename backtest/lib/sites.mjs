// The eight back-testing sites (Backtesting_Plan.md, "The eight sites"). Pure data; everything else reads from here.
// Forecasts are requested at the station's position and height, not the middle of the ski area.
// Coordinates have at most 4 decimals because Met.no asks for that.

/** MeteoSwiss forecast points for fetchMeteoSwiss. Same id/label as POINTS in lib/meteoswiss.mjs where shared (a test compares). */
export const MS_POINTS = [
  { id: 'ms_village', key: '725000;2', label: 'MeteoSwiss, Klosters village (7250)', elevation_m: 1197 },
  { id: 'ms_wfj', key: '73;1', label: 'MeteoSwiss, Weissfluhjoch station', elevation_m: 2691 },
  { id: 'ms_davos', key: '26;1', label: 'MeteoSwiss, Davos station', elevation_m: 1594 },
  { id: 'ms_weissfluh', key: '694;3', label: 'MeteoSwiss, Weissfluh summit point', elevation_m: 2844 },
  { id: 'ms_madrisahorn', key: '707;3', label: 'MeteoSwiss, Madrisahorn summit point', elevation_m: 2826 },
  { id: 'ms_pischahorn', key: '671;3', label: 'MeteoSwiss, Pischahorn summit point', elevation_m: 2981 },
];

// Off until Holfuy agrees (asked or to be asked, 18 Dec 2026): their terms forbid collecting data by script without agreement, and do not
// say whether readings from the free API may be stored. Set to true to start: the schedule, endpoint and backup check all follow it.
export const HOLFUY_ON = false;
export const HOLFUY = [
  { id: 376, name: 'Gotschnagrat', elevation_m: 2280, url: 'https://holfuy.com/en/data/376' },
  { id: 1668, name: 'Madrisa Schaffürggli', elevation_m: 2372, url: 'https://holfuy.com/en/data/1668' },
  { id: 1572, name: 'Brämabüel', elevation_m: 2491, url: 'https://holfuy.com/en/data/1572' },
];

export const SLF_IMIS = ['PAR2', 'WFJ2', 'KLO1', 'KLO2', 'KLO3', 'DAV1', 'DAV2', 'DAV6', 'SLF2'];
export const SLF_MANUAL = ['5KK0', '5DF0', '5WJ0', '5MA0'];

// match: how well the wind/temperature station fits the site (null: no such station).
// on_area: is the station on the ski area (null for the two valley reference sites).
export const SITES = [
  { id: 'gotschna', name: 'Gotschna (Parsenn)', lat: 46.8587, lon: 9.8457, elevation_m: 2280, wind: { kind: 'holfuy', code: 376 }, snow: ['PAR2'], ms_point: { id: 'ms_weissfluh', match: 'nearby' }, match: 'same place', on_area: true },
  { id: 'weissfluhjoch', name: 'Weissfluhjoch (Parsenn)', lat: 46.8333, lon: 9.8064, elevation_m: 2691, wind: { kind: 'meteoswiss', code: 'WFJ' }, snow: ['WFJ2'], ms_point: { id: 'ms_wfj', match: 'same place' }, match: 'same place', on_area: true },
  { id: 'madrisa', name: 'Madrisa', lat: 46.9177, lon: 9.8701, elevation_m: 2372, wind: { kind: 'holfuy', code: 1668 }, snow: ['KLO2'], ms_point: { id: 'ms_madrisahorn', match: 'nearby' }, match: 'same place', on_area: true },
  { id: 'jakobshorn', name: 'Jakobshorn', lat: 46.7806, lon: 9.8493, elevation_m: 2491, wind: { kind: 'holfuy', code: 1572 }, snow: ['DAV6'], ms_point: null, match: 'same place', on_area: true },
  { id: 'pischa', name: 'Pischa', lat: 46.8413, lon: 9.9317, elevation_m: 2299, wind: { kind: 'slf', code: 'KLO3' }, snow: ['KLO3'], ms_point: { id: 'ms_pischahorn', match: 'nearby' }, match: 'stand-in', on_area: false },
  { id: 'rinerhorn', name: 'Rinerhorn', lat: 46.6989, lon: 9.8194, elevation_m: 2558, wind: { kind: 'slf', code: 'DAV2' }, snow: ['DAV2'], ms_point: null, match: 'stand-in', on_area: false },
  { id: 'davos', name: 'Davos (valley)', lat: 46.813, lon: 9.8436, elevation_m: 1594, wind: { kind: 'meteoswiss', code: 'DAV' }, snow: ['SLF2', '5DF0'], ms_point: { id: 'ms_davos', match: 'same place' }, match: 'same place', on_area: null },
  { id: 'klosters', name: 'Klosters (valley)', lat: 46.8652, lon: 9.8897, elevation_m: 1186, wind: null, snow: ['5KK0'], ms_point: { id: 'ms_village', match: 'same place' }, match: null, on_area: null },
];
