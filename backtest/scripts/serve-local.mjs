// Local preview of the back-testing page: serves backtest/public and answers /api/data from ./out (run npm run backtest:local first), /api/sites from ./out/sites_summary.json (404 if none)
// and /rebuilt.json from backtest/public (run npm run backtest:score-past first; a missing file is a 404).
//   npm run backtest:serve   (http://localhost:3001)
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const port = process.env.PORT || 3001;
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/data') { const data = await fs.readFile('out/backtest_summary.json'); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(data); return; }
    if (u.pathname === '/api/sites') { // the live ski-area summary: out/sites_summary.json if you saved one there, else none yet
      const data = await fs.readFile('out/sites_summary.json').catch(() => null);
      res.writeHead(data ? 200 : 404, { 'Content-Type': 'application/json' }); res.end(data ?? '{"empty":true}'); return;
    }
    const file = path.join('backtest/public', u.pathname === '/' ? 'index.html' : path.normalize(u.pathname).replace(/^(\.\.[/\\])+/, ''));
    const body = await fs.readFile(file); // read first: a missing file must still be able to answer 404
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(port, () => console.log('http://localhost:' + port));
