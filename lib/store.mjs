// Storage: Upstash Redis in production, a folder on disk for local testing.
//
// Redis: the Upstash database is connected through two environment variables, KV_REST_API_URL and KV_REST_API_TOKEN (the names
// Upstash's Vercel integration uses; UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN also work). Commands are sent over HTTPS as a
// JSON array, so there is no connection to open and nothing to cold-start. Each file is one string key.
// (Vercel Blob was used until 12 Dec 2026, when its free plan suspended the store.)
import { promises as fs } from 'node:fs';
import path from 'node:path';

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

/** What the app gets when the Redis variables are missing: every use fails with a message that says what to set. */
const notConfigured = () => {
  const fail = async () => { throw new Error('Redis is not configured: set KV_REST_API_URL and KV_REST_API_TOKEN'); };
  return { readJson: fail, writeJson: fail, tryLock: fail };
};

/** The store the app uses: Redis when both variables are set, otherwise a store that fails loudly (never a silent empty one). */
export function chooseStore(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? makeRedisStore({ url, token }) : notConfigured();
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
