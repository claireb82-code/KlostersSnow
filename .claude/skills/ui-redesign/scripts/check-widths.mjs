// Opens a page in headless Chrome as a phone, tablet and desktop, reports what does not fit, and saves screenshots to look at.
//   node check-widths.mjs <url> [--widths 320,375,393,430,768,1024,1440] [--shots <dir>] [--dark] [--allow <css selector>]
// --allow: elements that are meant to scroll sideways, such as a row of tabs. Folded <details> are opened while measuring.
// Needs Node 22+ and Chrome (CHROME=<path> if it is not in the usual place). No packages. Exit code 1 when there are problems.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf('--' + name); return i < 0 ? fallback : args[i + 1]; };
const url = args[0];
if (!/^(https?|file):/.test(url || '')) { console.error('usage: node check-widths.mjs <http(s):// or file:// url> [--widths 320,393,1440] [--shots dir] [--dark] [--allow ".tabs"]'); process.exit(2); }
const widths = opt('widths', '320,375,393,430,768,1024,1440').split(',').map(Number);
const shots = opt('shots', null), allow = opt('allow', '');
const chrome = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p));
if (!chrome) { console.error('Chrome not found: set CHROME=<path>'); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* runs inside the page */
function inspect(phone, allow) {
  const folded = [...document.querySelectorAll('details:not([open])')]; folded.forEach((d) => { d.open = true; });
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : e.classList.length ? '.' + [...e.classList].join('.') : '') + ' "' + (e.getAttribute('aria-label') || e.textContent).trim().replace(/\s+/g, ' ').slice(0, 30) + '"';
  const seen = [...document.body.querySelectorAll('*')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 1);
  const out = [], add = (kind, list) => { if (list.length) out.push(kind + ': ' + list.slice(0, 6).join('; ') + (list.length > 6 ? ' and ' + (list.length - 6) + ' more' : '')); };
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth + 1) out.push('PAGE SCROLLS SIDEWAYS: ' + root.scrollWidth + ' > ' + root.clientWidth);
  // the one that is easy to miss: the page is fine, but a wrapper hides part of its content
  add('CUT OFF', seen.filter((e) => e.scrollWidth > e.clientWidth + 1 && /auto|scroll|hidden|clip/.test(getComputedStyle(e).overflowX) && e !== document.body && e.tagName !== 'SELECT' && !(allow && e.matches(allow)) && e.clientWidth > 1)
    .map((e) => name(e) + ' ' + e.scrollWidth + ' in ' + e.clientWidth));
  add('CHART SHRUNK', seen.filter((e) => e.tagName === 'svg' && e.querySelector('text') && e.viewBox.baseVal && e.viewBox.baseVal.width)
    .filter((e) => Math.abs(e.getBoundingClientRect().width / e.viewBox.baseVal.width - 1) > 0.1).map((e) => 'drawn for ' + Math.round(e.viewBox.baseVal.width) + ', shown at ' + Math.round(e.getBoundingClientRect().width)));
  add('TINY TEXT (<11px)', seen.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).map(name));
  if (phone) {
    if (!document.querySelector('meta[name=viewport]')) out.push('NO VIEWPORT META');
    add('SMALL TO TAP (<44px)', seen.filter((e) => e.matches('button,select,summary,[role=button],input:not([type=hidden],[type=checkbox],[type=radio])') && e.getBoundingClientRect().height < 43.5).map(name));
    add('IPHONE ZOOMS ON TAP (font <16px)', seen.filter((e) => e.matches('select,textarea,input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit])') && parseFloat(getComputedStyle(e).fontSize) < 16).map(name));
  }
  folded.forEach((d) => { d.open = false; });
  return out;
}

const profile = mkdtempSync(path.join(tmpdir(), 'widths-'));
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
let problems = 0;
try {
  const port = await new Promise((ok, no) => { let log = ''; const t = setTimeout(() => no(new Error('Chrome did not start: ' + log)), 20000); proc.stderr.on('data', (d) => { log += d; const m = log.match(/127\.0\.0\.1:(\d+)/); if (m) { clearTimeout(t); ok(m[1]); } }); });
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data), w = waiting.get(d.id); if (w) { waiting.delete(d.id); if (d.error) w[1](new Error(d.error.message)); else w[0](d.result); } };
  const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const size = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w <= 900 });
  const settle = async () => { for (let last = -1, same = 0, n = 0; same < 4 && n < 60; n++) { await sleep(150); const now = await run("document.readyState === 'complete' ? document.body.innerHTML.length : -1"); same = now > 0 && now === last ? same + 1 : 0; last = now; } };
  const report = (label, list) => { problems += list.length; console.log(`${label}: ${list.length ? '' : 'ok'}`); list.forEach((x) => console.log('   ' + x)); };
  if (args.includes('--dark')) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  if (shots) mkdirSync(shots, { recursive: true });
  for (const w of widths) {
    const phone = w <= 500;
    await size(w, phone ? 852 : 900);
    await send('Page.navigate', { url: 'about:blank' }); await sleep(100); // so an address that differs only in its #hash loads again
    const nav = await send('Page.navigate', { url }); if (nav.errorText) throw new Error(nav.errorText + ' ' + url);
    await settle();
    report(w + ' px', await run(`(${inspect})(${phone}, ${JSON.stringify(allow)})`));
    if (shots) {
      const tall = await run('document.documentElement.scrollHeight'), slice = phone ? 1700 : 1800;
      for (let y = 0, n = 1; y < tall && n <= 12; y += slice, n++) {
        const s = await send('Page.captureScreenshot', { captureBeyondViewport: true, clip: { x: 0, y, width: w, height: Math.min(slice, tall - y), scale: 1 } });
        writeFileSync(path.join(shots, `${w}-${n}.png`), Buffer.from(s.data, 'base64'));
      }
    }
    if (w === 393) { await size(852, 393); await sleep(600); report('393 px turned to 852 without a reload', await run(`(${inspect})(false, ${JSON.stringify(allow)})`)); }
  }
  ws.close();
} catch (e) { console.error(e.message); problems = -1; } finally { const gone = new Promise((r) => proc.once('exit', r)); proc.kill(); await gone; rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); }
if (problems < 0) process.exit(2);
console.log(problems ? problems + ' problem(s)' : 'Everything fits'); if (shots) console.log('Screenshots to look at: ' + path.resolve(shots));
process.exit(problems ? 1 : 0);
