// Module hooks for test/refresh.test.mjs: lib/refresh.mjs gets the stub fetchers; every other module (accuracy, ...) keeps the real ones.
const STUB = new URL('./refresh-stubs.mjs', import.meta.url).href;
const FETCHERS = new Set(['./meteoswiss.mjs', './openmeteo.mjs', './metno.mjs', './slf.mjs', './obs.mjs', './history.mjs']);
export async function resolve(specifier, context, next) {
  if (context.parentURL?.endsWith('/lib/refresh.mjs') && FETCHERS.has(specifier)) return { url: STUB, shortCircuit: true };
  return next(specifier, context);
}
