// Renders the real dashboard page (public/index.html) in jsdom with fixed data, a frozen clock and fixed layout, for the page tests.
// Used inside ONE CHILD PROCESS per scenario (page-child.mjs), because the page keeps its state in module/closure variables and the
// globals set here are process-wide. jsdom does not run the page's scripts: this file runs them in Node, so the page's own
// import('./ride-core.mjs') resolves to the real files. Two page shapes are understood:
//   - an inline <script> (the page now has only a small one that reports a module that fails to load) (its import('./x.mjs') calls are replaced by a function that loads public/x.mjs, or fails on request);
//   - since the page was split: <script type="module" src="./app/main.mjs"> (imported natively; blocked files fail through a Node module hook,
//     and a module that cannot be imported fires the script's error event, as a browser does).
import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { snapshotText } from './dom-snapshot.mjs';

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
export const VIEW = { width: 900, height: 800 }; // layout is not computed in jsdom: every element is this wide

/** A reply of the fake fetch: { status, body, headers } or { fail: true } (a network error). */
const reply = (r) => r;

/**
 * opts: now (ISO time the clock is frozen at), search ('?prefs=...'), storage ({key: value} put in localStorage first),
 * latest / accuracy / lifts (a reply, or an array of replies used one after the other, the last one repeating; lifts answers 503 when not given), blocked (file names whose
 * import fails, e.g. ['ride-core.mjs']), publicDir and file (to render another page than public/index.html).
 */
export async function openPage(opts) {
  const publicDir = opts.publicDir || PUBLIC;
  const html = readFileSync(path.join(publicDir, opts.file || 'index.html'), 'utf8');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.detail || e));
  const dom = new JSDOM(html, { url: 'https://klosters.test/' + (opts.search || ''), pretendToBeVisual: true, virtualConsole: vc });
  const win = dom.window;
  win.addEventListener('error', (ev) => errors.push(ev.error || new Error(ev.message)));
  for (const [k, v] of Object.entries(opts.storage || {})) win.localStorage.setItem(k, v);

  // layout: nothing is measured in jsdom, so give every element the same fixed size
  const proto = win.Element.prototype;
  for (const [k, v] of Object.entries({ clientWidth: VIEW.width, clientHeight: 300, offsetWidth: 160, offsetHeight: 60, scrollWidth: VIEW.width, scrollHeight: 300 })) {
    Object.defineProperty(win.HTMLElement.prototype, k, { configurable: true, get: () => v });
    Object.defineProperty(proto, k, { configurable: true, get: () => v });
  }
  proto.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: VIEW.width, bottom: 300, width: VIEW.width, height: 300 });
  proto.scrollIntoView = () => {};
  win.scrollBy = () => {};
  Object.defineProperty(win, 'innerWidth', { configurable: true, value: VIEW.width });
  Object.defineProperty(win, 'innerHeight', { configurable: true, value: VIEW.height });

  // the clock: frozen at opts.now, for new Date() and Date.now()
  const fixed = Date.parse(opts.now);
  if (Number.isNaN(fixed)) throw new Error('openPage: now must be an ISO time');
  const RealDate = Date;
  globalThis.Date = class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(fixed); else super(...a); }
    static now() { return fixed; }
  };

  // fake fetch: /api/data, /api/data?part=accuracy and /api/lifts
  const requests = [];
  const queues = { latest: [].concat(opts.latest || []), accuracy: [].concat(opts.accuracy || []), lifts: [].concat(opts.lifts || { status: 503, body: { error: 'lift status unavailable' } }) };
  const used = { latest: 0, accuracy: 0, lifts: 0 };
  globalThis.fetch = async (url) => {
    const u = String(url); requests.push(u);
    const kind = u.includes('part=accuracy') ? 'accuracy' : u.includes('/api/data') ? 'latest' : u.includes('/api/lifts') ? 'lifts' : null;
    if (!kind) throw new Error('unexpected request: ' + u);
    const q = queues[kind];
    if (!q.length) throw new Error('no reply set for ' + u);
    const r = reply(q[Math.min(used[kind]++, q.length - 1)]);
    if (r.fail) throw new TypeError('network error');
    const status = r.status || 200;
    return new Response(r.rawBody != null ? r.rawBody : JSON.stringify(r.body === undefined ? (status === 404 ? { empty: true } : {}) : r.body), { status, headers: { 'Content-Type': 'application/json', ...(r.headers || {}) } });
  };

  for (const k of ['window', 'document', 'location', 'localStorage', 'MutationObserver']) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: k === 'window' ? win : win[k === 'document' ? 'document' : k] });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: win.navigator });
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(fixed), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => errors.push(e));

  const blocked = opts.blocked || [];
  globalThis.__pageImport = (spec) => {
    if (blocked.some((b) => spec.endsWith(b))) return Promise.reject(new Error('blocked by the test: ' + spec));
    return import(pathToFileURL(path.resolve(publicDir, spec)).href);
  };
  if (blocked.length) register('./block-loader.mjs', import.meta.url, { data: { blocked } });

  const page = makePage({ win, errors, requests });
  for (const s of [...win.document.querySelectorAll('script')]) {
    const type = s.getAttribute('type');
    if (type === 'module' && s.getAttribute('src')) {
      try { await import(pathToFileURL(path.resolve(publicDir, s.getAttribute('src'))).href); }
      catch (e) {
        // a file of the module graph that cannot be fetched fires the script element's error event in a browser; other errors are real
        if (e && (e.code === 'ERR_MODULE_NOT_FOUND' || /^blocked by the test/.test(e.message))) s.dispatchEvent(new win.Event('error'));
        else throw e;
      }
    }
    else if (!s.getAttribute('src')) (0, eval)(s.textContent.replace(/\bimport\((['"])(\.\/[^'"]+)\1\)/g, '__pageImport($1$2$1)'));
  }
  return page;
}

function makePage({ win, errors, requests }) {
  const document = win.document;
  const page = {
    window: win, document, errors, requests,
    $: (sel) => document.querySelector(sel),
    $$: (sel) => [...document.querySelectorAll(sel)],
    text: (sel) => { const el = document.querySelector(sel); if (!el) throw new Error('no element ' + sel); return el.textContent; },
    /** Wait until cond() is truthy (polled every few milliseconds, never a fixed sleep); fails after 5 s. */
    async waitFor(cond, what, ms = 5000) {
      const t0 = process.hrtime.bigint();
      for (;;) {
        page.assertNoErrors();
        const v = cond(); if (v) return v;
        if (Number(process.hrtime.bigint() - t0) / 1e6 > ms) throw new Error('timed out waiting for ' + what);
        await new Promise((r) => setTimeout(r, 3));
      }
    },
    /** The first render is done: the "Loading..." line is replaced (by the forecasts, a message, or the no-data text), and the lift status has left its loading state. */
    ready: () => page.waitFor(() => !/^Loading the latest/.test(page.text('#updated'))
      && (!document.getElementById('lifts') || document.getElementById('lifts').getAttribute('data-state') !== 'loading'), 'the page to render'),
    /** The accuracy section has left its loading state. */
    accuracyDone: () => page.waitFor(() => !/^Loading the accuracy/.test(page.text('#verdict')), 'the accuracy data'),
    click(el) { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true })); },
    /** A pointer event of the given type; pointerType is 'mouse' or 'touch'. */
    pointer(el, type, { pointerType = 'mouse', clientX = 100, clientY = 100 } = {}) {
      const ev = new win.MouseEvent(type, { bubbles: type !== 'pointerleave', cancelable: true, clientX, clientY });
      Object.defineProperty(ev, 'pointerType', { value: pointerType });
      el.dispatchEvent(ev);
    },
    /** A finger tap: down, up, then the click the browser sends. */
    tap(el, o = {}) { page.pointer(el, 'pointerdown', { ...o, pointerType: 'touch' }); page.pointer(el, 'pointerup', { ...o, pointerType: 'touch' }); page.click(el); },
    snapshot: (selectors) => snapshotText(document, selectors),
    assertNoErrors() { if (errors.length) { const e = errors[0]; throw new Error('uncaught error in the page: ' + (e && e.stack || e)); } },
    /** Let promises already settled run, then fail on any uncaught error. */
    async finish() { await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); page.assertNoErrors(); },
  };
  return page;
}
