export const UA = 'klosters-ride-dashboard/1.0';
/** How long one try may take, answer and body together. Node's own fetch would wait 5 minutes, longer than a whole refresh may last. */
export const TIMEOUT_MS = 30000;

const where = (url) => `${new URL(url).host}${new URL(url).pathname}`;
const explain = (e, url, ms) => (e?.name === 'TimeoutError' ? new Error(`no full answer within ${ms / 1000} s from ${where(url)}`) : e);

/** GET JSON. A rate limit (429), a 5xx, a dropped connection or a timeout is worth `retries` more tries; any other answer is not. */
export async function getJson(url, { retries = 1, retryMs = 8000, headers = {}, timeoutMs = TIMEOUT_MS } = {}) {
  for (let i = 0; ; i++) {
    let last, again = true;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return await res.json();
      last = new Error(`${res.status} ${res.statusText} for ${where(url)}`);
      again = res.status === 429 || res.status >= 500;
    } catch (e) { last = explain(e, url, timeoutMs); }
    if (!again || i >= retries) throw last;
    await new Promise((r) => setTimeout(r, retryMs));
  }
}

/** GET a text file with up to two retries on network errors and timeouts. Returns { status, text }. */
export async function getText(url, { headers = {}, retries = 2, retryMs = 1500, timeoutMs = TIMEOUT_MS } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(timeoutMs) });
      return { status: res.status, text: res.ok ? await res.text() : '' };
    } catch (e) {
      if (attempt >= retries) throw explain(e, url, timeoutMs);
      await new Promise((r) => setTimeout(r, retryMs));
    }
  }
}

/** The promise, or an error once `ms` has passed. The work itself is not stopped, only no longer waited for. */
export async function within(promise, ms, name) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${name} timed out after ${ms / 1000} s`)), ms); });
  try { return await Promise.race([promise, limit]); } finally { clearTimeout(timer); }
}
