// Local preview of the back-testing page: serves backtest/public and answers /api/data from ./out (run npm run backtest:local first).
//   npm run backtest:serve   (http://localhost:3001)
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const port = process.env.PORT || 3001;
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/data') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(await fs.readFile('out/backtest_summary.json')); return; }
    const file = path.join('backtest/public', u.pathname === '/' ? 'index.html' : path.normalize(u.pathname).replace(/^(\.\.[/\\])+/, ''));
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); res.end(await fs.readFile(file));
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(port, () => console.log('http://localhost:' + port));
