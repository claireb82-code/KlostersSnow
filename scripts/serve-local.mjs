// Local preview: serves ./public and answers /api/data from ./out (run local-refresh first).
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { publicView } from '../lib/accuracy.mjs';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/data') {
      const f = u.searchParams.get('part') === 'accuracy' ? 'out/accuracy_log.json' : 'out/latest.json';
      const body = JSON.parse(await fs.readFile(f, 'utf8'));
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(f.includes('accuracy') && body.schema === 2 ? publicView(body) : body)); return;
    }
    const file = path.join('public', u.pathname === '/' ? 'index.html' : u.pathname);
    const body = await fs.readFile(file); // read first: a missing file must still be able to answer 404
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
