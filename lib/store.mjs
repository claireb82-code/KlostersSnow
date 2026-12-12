// Storage: Vercel Blob in production, a folder on disk for local testing.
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

export const fsStore = (dir) => ({
  async readJson(name, _opts) {
    try { return JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')); } catch { return null; }
  },
  async writeJson(name, obj) {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), JSON.stringify(obj));
  },
});
