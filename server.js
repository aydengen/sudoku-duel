const http = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { randomInt } = require('node:crypto');
const { WebSocketServer } = require('ws');
const { RoomHub } = require('./room-hub');

const assets = {
  'index.html': 'text/html; charset=utf-8',
  'style.css': 'text/css; charset=utf-8', 'themes.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8', 'theme.js': 'text/javascript; charset=utf-8',
  'nunito.woff2': 'font/woff2', 'inter.woff2': 'font/woff2',
  'silkscreen.woff2': 'font/woff2', 'noto-sans-sc.woff2': 'font/woff2',
  'fonts-LICENSE.txt': 'text/plain; charset=utf-8', 'icon.svg': 'image/svg+xml',
  'favicon.png': 'image/png', 'apple-touch-icon.png': 'image/png',
  'icon-192.png': 'image/png', 'icon-512.png': 'image/png', 'icon-maskable-512.png': 'image/png',
  'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
};

function createServer({ makePuzzle } = {}) {
  const rooms = new Map();
  const server = http.createServer(async (req, res) => {
    const pathname = req.url.split('?')[0];
    const file = pathname.endsWith('/') ? 'index.html' : path.posix.basename(pathname);
    if (!['GET', 'HEAD'].includes(req.method) || !Object.hasOwn(assets, file)) return res.writeHead(404).end();
    try {
      const body = await readFile(path.join(__dirname, file === 'index.html' ? '' : 'public', file));
      res.writeHead(200, { 'Content-Type': assets[file], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch { res.writeHead(500).end(); }
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  server.on('upgrade', (req, socket, head) => {
    let allowed = !req.headers.origin;
    try { allowed ||= new URL(req.headers.origin).host === req.headers.host; } catch {}
    if (!req.url.split('?')[0].endsWith('/socket') || !allowed) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  });

  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => ws.hub?.close(ws));
    ws.on('message', (raw, binary) => {
      if (binary) return;
      const text = raw.toString();
      if (!ws.hub?.sockets.has(ws)) {
        let message;
        try { message = JSON.parse(text); } catch { return; }
        if (!message || !['create', 'join', 'resume'].includes(message.type)) return;
        let code = message.code;
        if (message.type === 'create') {
          if (rooms.size >= 10_000) return ws.send(JSON.stringify({ type: 'error', error: '房间已满，请稍后再试。' }));
          do { code = String(randomInt(10_000)).padStart(4, '0'); } while (rooms.has(code));
          rooms.set(code, new RoomHub(code, null, makePuzzle));
        }
        const hub = rooms.get(code);
        if (!hub) return ws.send(JSON.stringify({ type: 'error', error: '找不到这个房间，可能已经关闭。', resumeRejected: message.type === 'resume' }));
        ws.hub = hub;
      }
      ws.hub.receive(ws, text);
    });
  });

  const ticker = setInterval(() => {
    for (const [code, hub] of rooms) {
      if (hub.tick()) hub.broadcast();
      if (!hub.room?.data.players.length) rooms.delete(code);
    }
  }, 200);
  ticker.unref();
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else { ws.alive = false; ws.ping(); }
    }
  }, 15_000);
  heartbeat.unref();
  server.on('close', () => { clearInterval(heartbeat); clearInterval(ticker); });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, '0.0.0.0', () => console.log(`Sudoku Duel listening on port ${port}`));
}
module.exports = { createServer };
