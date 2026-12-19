// Node module hook used by the page harness (module pages only): importing any file whose name ends with one of the blocked names fails,
// so a test can show what the page does when ride-core.mjs or combine-core.mjs cannot load. The inline-script page does the same through
// its own import() replacement (see page-harness.mjs).
let blocked = [];
export function initialize(data) { blocked = (data && data.blocked) || []; }
export async function resolve(specifier, context, next) {
  const bare = specifier.split('?')[0];
  if (blocked.some((b) => bare.endsWith(b))) throw new Error('blocked by the test: ' + specifier);
  return next(specifier, context);
}
