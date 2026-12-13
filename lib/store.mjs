// Storage: Upstash Redis (Vercel Marketplace) in production once its environment variables exist, Vercel Blob until then
// (and as the source to copy from during the move), a folder on disk for local testing.
//
// Redis: the integration sets KV_REST_API_URL and KV_REST_API_TOKEN (Upstash's docs, "Vercel integration"); commands are sent
// over HTTPS as a JSON array, so there is no connection to open and nothing to cold-start. Each file is one string key.
//
// Vercel Blob counts `list` and `put` as "advanced operations", which a free plan only gets a limited number of per month.
// The files here have fixed names (no random suffix), so their URLs never change: the store's address is learned once
// (from the first `list`, or from any `put`) and every later read is a plain fetch of `<address>/<name>`, with no `list`.
// A read may be up to a minute old (Blob's own cache, `cacheControlMaxAge` below) unless it asks for `{ fresh: true }`: the refresh
// and its lock do, because they decide whether to write. Page reads do not, so visitors do not each pull the files from the origin.
import { put, list } from '@vercel/blob';
import { promises as fs } from 'node:fs';
import path from 'node:path';

/** `api` is injectable for tests: { list, put, fetch }. */
export function makeBlobStore(api = { list, put, fetch: (...a) => fetch(...a) }) {
  let origin = null; // e.g. https://<storeid>.public.blob.vercel-storage.com, the same for every file in the store
  const learn = (url) => { try { origin = new URL(url).origin; } catch { /* keep what we had */ } };
  return {
    async readJson(name, { fresh = false } = {}) {
      if (!origin) {
        const { blobs } = await api.list({ limit: 1 });
        if (!blobs.length) return null; // an empty store: nothing to read yet (the first put tells us the address)
        learn(blobs[0].url);
      }
      const res = await api.fetch(`${origin}/${name}${fresh ? `?t=${Date.now()}` : ''}`);
      if (res.status === 404) return null; // the file is not there (yet)
      // Any other failure must not look like "nothing saved": the refresh would start the accuracy log again from empty and overwrite it.
      if (!res.ok) throw new Error(`Blob read of ${name} failed: HTTP ${res.status}`);
      return res.json();
    },
    async writeJson(name, obj) {
      const r = await api.put(name, JSON.stringify(obj), {
        access: 'public', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60,
      });
      if (r?.url) learn(r.url);
    },
  };
}

export const blobStore = makeBlobStore();

/** Upstash Redis over its REST API. `fetchFn` is injectable for tests. */
export function makeRedisStore({ url, token, fetchFn = (...a) => fetch(...a), prefix = 'klosters:' }) {
  const cmd = async (...args) => {
    const res = await fetchFn(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    if (!res.ok) throw new Error(`Redis ${args[0]} failed: HTTP ${res.status}`);
    const j = await res.json();
    if (j.error) throw new Error(`Redis ${args[0]} failed: ${j.error}`);
    return j.result;
  };
  return {
    // null only when the key is not there; any failure throws, so a refresh can never mistake an outage for an empty log
    async readJson(name) { const v = await cmd('GET', prefix + name); return v == null ? null : JSON.parse(v); },
    async writeJson(name, obj) { await cmd('SET', prefix + name, JSON.stringify(obj)); },
    /** Take a lock that expires by itself: true if this caller got it, false if someone else holds it (SET ... NX EX, atomic). */
    async tryLock(name, seconds) { return (await cmd('SET', prefix + name, new Date().toISOString(), 'NX', 'EX', seconds)) === 'OK'; },
  };
}

/**
 * Move from `legacy` to `primary` without a manual copy: a read of one of the real data files that `primary` does not have yet
 * is answered from `legacy` and saved to `primary`. Once the files are in `primary` the legacy store is never read again.
 */
export function withMigration(primary, legacy, names = ['latest.json', 'accuracy_log.json']) {
  return {
    ...primary,
    async readJson(name, opts) {
      const v = await primary.readJson(name, opts);
      if (v != null || !names.includes(name)) return v;
      const old = await legacy.readJson(name, { fresh: true });
      if (old != null) await primary.writeJson(name, old);
      return old;
    },
  };
}

/** The store the app uses: Redis when its variables are set (STORAGE=blob forces Blob back, for a rollback), otherwise Blob. */
export function chooseStore(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (env.STORAGE === 'blob' || !url || !token) return blobStore;
  const redis = makeRedisStore({ url, token });
  return env.BLOB_READ_WRITE_TOKEN ? withMigration(redis, blobStore) : redis;
}
export const appStore = chooseStore();

export const fsStore = (dir) => ({
  async readJson(name, _opts) {
    try { return JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')); } catch { return null; }
  },
  async writeJson(name, obj) {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), JSON.stringify(obj));
  },
});
