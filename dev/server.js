/**
 * Server uji coba lokal: menyajikan folder docs/ + API tiruan (mock Apps Script).
 * Jalankan: node dev/server.js  → buka http://localhost:8080
 * Login: admin / admin123   (data hanya di memori, hilang saat server dimatikan)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createGas } = require('./mock-gas');

const PORT = Number(process.env.PORT || 8080);
const DOCS = path.join(__dirname, '..', 'docs');
const g = createGas();
g.run('setup');

const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const out = g.ctx.doPost({ postData: { contents: body } }).content;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(out);
    });
    return;
  }
  if (req.method === 'POST' && req.url.startsWith('/__geser_hari')) { // khusus uji: geser waktu server
    g.shiftDays(Number(new URL(req.url, 'http://x').searchParams.get('n') || 0));
    res.end('ok');
    return;
  }
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  if (p === '/js/config.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    res.end("window.CONFIG = { API_URL: '/api' };");
    return;
  }
  const file = path.join(DOCS, path.normalize(p));
  if (!file.startsWith(DOCS) || !fs.existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log('Server uji: http://localhost:' + PORT + '  (login admin / admin123)'));
