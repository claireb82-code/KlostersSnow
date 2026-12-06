export const UA = 'klosters-ride-dashboard/1.0';

export async function getJson(url, { retries = 1, retryMs = 8000, headers = {} } = {}) {
  let last;
  for (let i = 0; i <= retries; i++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers } });
    if (res.ok) return res.json();
    last = new Error(`${res.status} ${res.statusText} for ${new URL(url).host}${new URL(url).pathname}`);
    // 429 (rate limit) and 5xx are worth one more try; anything else is not.
    if (res.status !== 429 && res.status < 500) break;
    if (i < retries) await new Promise((r) => setTimeout(r, retryMs));
  }
  throw last;
}

/** GET a text file with up to two retries on network errors. Returns { status, text }. */
export async function getText(url, { headers = {}, retries = 2, retryMs = 1500 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers } });
      return { status: res.status, text: res.ok ? await res.text() : '' };
    } catch (e) {
      if (attempt >= retries) throw e;
      await new Promise((r) => setTimeout(r, retryMs));
    }
  }
}
