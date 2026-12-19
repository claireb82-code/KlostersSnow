// Stand-ins for the fetcher modules, used by test/refresh.test.mjs (see refresh-hooks.mjs). Each calls whatever the test put in globalThis.__fakes.
const f = (name) => (...a) => globalThis.__fakes[name](...a);
export const fetchMeteoSwiss = f('meteoswiss');
export const fetchOpenMeteo = f('openmeteo');
export const fetchMetNo = f('metno');
export const fetchBulletin = f('bulletin');
export const fetchStations = f('stations');
export const fetchObservations = f('observations');
export const fetchOpenMeteoHistory = f('history');
