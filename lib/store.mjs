// Storage: Upstash Redis in production, a folder on disk for local testing.
//
// Redis: the Upstash database is connected through two environment variables, KV_REST_API_URL and KV_REST_API_TOKEN (the names
// Upstash's Vercel integration uses; UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN also work). Commands are sent over HTTPS as a
// JSON array, so there is no connection to open and nothing to cold-start. Each file is one string key.
// (Vercel Blob was used until 12 Dec 2026, when its free plan suspended the store.)
import { promises as fs } from 'node:fs';
import path from 'node:path';

const TIMEOUT_MS = 30000; // one command; a stalled database must fail, not use up the refresh's time

/** Upstash Redis over its REST API. `fetchFn` is injectable for tests. */
export function makeRedisStore({ url, token, fetchFn = (...a) => fetch(...a), prefix = 'klosters:', timeoutMs = TIMEOUT_MS }) {
  const cmd = async (...args) => {
    const res = await fetchFn(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(timeoutMs) });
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
    // hashes and sets, for the forecast snapshots (lib/snapshots.mjs): one hash per day, one field per refresh
    async hset(name, field, value) { await cmd('HSET', prefix + name, field, value); },
    /** Set a field only if it is not there: true if it was added. Used by restores, so they never overwrite. */
    async hsetnx(name, field, value) { return (await cmd('HSETNX', prefix + name, field, value)) === 1; },
    /** The whole hash as an object ({} when the key is not there). Upstash returns a flat [field, value, ...] list. */
    async hkeys(name) { return (await cmd('HKEYS', prefix + name)) || []; },
    async hget(name, field) { return cmd('HGET', prefix + name, field); },
    async hgetall(name) {
      const flat = (await cmd('HGETALL', prefix + name)) || [];
      const out = {};
      for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
      return out;
    },
    async sadd(name, member) { await cmd('SADD', prefix + name, member); },
    async smembers(name) { return (await cmd('SMEMBERS', prefix + name)) || []; },
  };
}

/** What the app gets when the Redis variables are missing: every use fails with a message that says what to set. */
const notConfigured = () => {
  const fail = async () => { throw new Error('Redis is not configured: set KV_REST_API_URL and KV_REST_API_TOKEN'); };
  return { readJson: fail, writeJson: fail, tryLock: fail, hset: fail, hsetnx: fail, hkeys: fail, hget: fail, hgetall: fail, sadd: fail, smembers: fail };
};

/** The store the app uses: Redis when both variables are set, otherwise a store that fails loudly (never a silent empty one). */
export function chooseStore(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? makeRedisStore({ url, token }) : notConfigured();
}
export const appStore = chooseStore();

/** A folder on disk, for local runs and tests. A hash or a set is one JSON file (name with ':' replaced by '_'). */
export const fsStore = (dir) => {
  const file = (name) => path.join(dir, name.replace(/:/g, '_') + (name.endsWith('.json') ? '' : '.json'));
  const read = async (name) => { try { return JSON.parse(await fs.readFile(file(name), 'utf8')); } catch { return null; } };
  const write = async (name, obj) => { await fs.mkdir(dir, { recursive: true }); await fs.writeFile(file(name), JSON.stringify(obj)); };
  return {
    readJson: (name, _opts) => read(name),
    writeJson: write,
    async hset(name, field, value) { const h = (await read(name)) || {}; h[field] = value; await write(name, h); },
    async hsetnx(name, field, value) { const h = (await read(name)) || {}; if (field in h) return false; h[field] = value; await write(name, h); return true; },
    async hkeys(name) { return Object.keys((await read(name)) || {}); },
    async hget(name, field) { return ((await read(name)) || {})[field] ?? null; },
    async hgetall(name) { return (await read(name)) || {}; },
    async sadd(name, member) { const s = new Set((await read(name)) || []); s.add(member); await write(name, [...s].sort()); },
    async smembers(name) { return (await read(name)) || []; },
  };
};
