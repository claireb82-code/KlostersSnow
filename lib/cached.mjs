// A small in-memory cache for one function instance (Fluid Compute serves many requests from one instance).
// It only limits the reads of the store per instance (a random query string cannot skip it); it is not a rate limit,
// and every instance has its own copy. Rules: concurrent callers share one load; a failed load is never kept and
// throws to every caller waiting for it; null or undefined (key missing) is never kept.

export function createCache({ now = () => Date.now() } = {}) {
  const kept = new Map(); // key -> { value, at }
  const loading = new Map(); // key -> promise of the load in progress

  /** The kept value when it is younger than `ttlMs`, else undefined. Starts no load. */
  function peek(key, ttlMs) {
    const e = kept.get(key);
    return e && now() - e.at < ttlMs ? e.value : undefined;
  }

  /**
   * The kept value while young, else the result of `loader()` (kept unless null/undefined).
   * `accept(value)` may refuse a young kept value (for example one that may be out of date): the loader then runs.
   */
  function get(key, ttlMs, loader, { accept } = {}) {
    const v = peek(key, ttlMs);
    if (v !== undefined && (!accept || accept(v))) return Promise.resolve(v);
    if (loading.has(key)) return loading.get(key);
    const p = (async () => {
      try {
        const value = await loader();
        if (value != null) kept.set(key, { value, at: now() });
        return value;
      } finally { loading.delete(key); }
    })();
    loading.set(key, p);
    return p;
  }

  function put(key, value) { if (value != null) kept.set(key, { value, at: now() }); }
  function reset() { kept.clear(); loading.clear(); }
  return { get, peek, put, reset };
}

// the cache the endpoints share inside one instance; tests clear it with resetCache()
export const cache = createCache();
export const resetCache = () => cache.reset();
