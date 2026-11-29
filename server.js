const http = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { randomInt, randomUUID } = require('node:crypto');
const { WebSocket, WebSocketServer } = require('ws');
const { generatePuzzle } = require('./sudoku');

const assets = {
  'index.html': 'text/html; charset=utf-8',
  'style.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'icon.svg': 'image/svg+xml',
};
const difficulties = ['easy', 'medium', 'hard'];
const reconnectMs = 60_000;

function createServer({ makePuzzle = generatePuzzle } = {}) {
  const rooms = new Map();
  const server = http.createServer(async (req, res) => {
    const pathname = req.url.split('?')[0];
    const file = pathname.endsWith('/') ? 'index.html' : path.posix.basename(pathname);
    if (!['GET', 'HEAD'].includes(req.method) || !Object.hasOwn(assets, file)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(path.join(__dirname, 'public', file));
      res.writeHead(200, { 'Content-Type': assets[file], 'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(500).end();
    }
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  server.on('upgrade', (req, socket, head) => {
    if (!req.url.split('?')[0].endsWith('/socket') ||
        (req.headers.origin && !sameOrigin(req))) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  });

  function sameOrigin(req) {
    try {
      const { host } = new URL(req.headers.origin);
      return host === req.headers.host || host === req.headers['x-forwarded-host'];
    } catch {
      return false;
    }
  }

  function send(ws, message) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  function broadcast(room) {
    for (const self of room.players) {
      send(self.ws, {
        type: 'state', code: room.code, difficulty: room.difficulty, phase: room.phase,
        now: Date.now(), startAt: room.startAt, endAt: room.endAt,
        round: room.round, puzzle: room.phase === 'lobby' ? null : room.puzzle,
        winner: room.winner, reason: room.reason, peerLeft: room.peerLeft,
        self: { id: self.id, board: self.board, filled: filled(self, room), ...stats(self) },
        opponent: (() => {
          const peer = room.players.find((player) => player !== self);
          return peer ? { ...stats(peer), filled: filled(peer, room) } : null;
        })(),
      });
    }
  }

  function filled(player, room) {
    return player.board.map((value, i) => Boolean(value && value === room.solution?.[i]));
  }

  function stats(player) {
    return { name: player.name, ready: player.ready, connected: Boolean(player.ws),
      mistakes: player.mistakes, correct: player.correct, rematch: player.rematch };
  }

  function clearCountdown(room) {
    clearTimeout(room.timer);
    room.phase = 'lobby';
    room.startAt = null;
    room.players.forEach((player) => { player.ready = false; });
  }

  function finish(room, winner, reason) {
    room.phase = 'result';
    room.endAt = Date.now();
    room.winner = winner.id;
    room.reason = reason;
    room.players.forEach((player) => { player.rematch = false; });
  }

  function remove(room, player) {
    clearTimeout(player.expiry);
    const peer = room.players.find((other) => other !== player);
    if (room.phase === 'playing' && peer) finish(room, peer, 'left');
    if (room.phase === 'countdown') clearCountdown(room);
    room.players = room.players.filter((other) => other !== player);
    if (!peer) rooms.delete(room.code);
    else {
      peer.ready = false;
      peer.rematch = false;
      room.peerLeft = true;
      broadcast(room);
    }
  }

  function startCountdown(room) {
    Object.assign(room, makePuzzle(room.difficulty), {
      phase: 'countdown', startAt: Date.now() + 3000, endAt: null,
      winner: null, reason: null, round: room.round + 1,
    });
    for (const player of room.players) {
      Object.assign(player, { board: Array(81).fill(0), mistakes: 0, correct: 0, rematch: false });
    }
    room.timer = setTimeout(() => {
      room.phase = 'playing';
      broadcast(room);
    }, 3000);
    room.timer.unref();
  }

  function attach(ws, room, player) {
    clearTimeout(player.expiry);
    player.ws = ws;
    ws.room = room;
    ws.player = player;
    room.peerLeft = false;
    send(ws, { type: 'session', code: room.code, name: player.name, token: player.token });
    broadcast(room);
  }

  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      const { room, player } = ws;
      if (!player || player.ws !== ws) return;
      player.ws = null;
      if (room.phase === 'countdown') clearCountdown(room);
      player.expiry = setTimeout(() => remove(room, player), reconnectMs);
      player.expiry.unref();
      broadcast(room);
    });

    ws.on('message', (raw, binary) => {
      let message;
      if (binary) return;
      try { message = JSON.parse(raw); } catch { return; }
      if (!message || typeof message !== 'object') return;
      const fail = (error, resumeRejected) => send(ws, { type: 'error', error, resumeRejected });
      const { type, index, value } = message;
      const { room, player } = ws;
      if (!player) {
        const name = typeof message.name === 'string' ? message.name.trim() : '';
        if (!['create', 'join', 'resume'].includes(type)) return;
        if (!name || name.length > 16) return fail('请输入 1–16 个字符的昵称。');
        let target;
        if (type === 'create') {
          if (rooms.size >= 10_000) return fail('房间已满，请稍后再试。');
          let code;
          do { code = String(randomInt(10_000)).padStart(4, '0'); } while (rooms.has(code));
          target = { code, players: [], phase: 'lobby', round: 0,
            difficulty: difficulties.includes(message.difficulty) ? message.difficulty : 'medium' };
          rooms.set(code, target);
        } else {
          target = rooms.get(message.code);
          if (!target) return fail('找不到这个房间，可能已经关闭。', type === 'resume');
          if (type === 'resume') {
            const existing = target.players.find((other) =>
              other.token === message.token && other.name === name);
            if (!existing) return fail('无法恢复这个座位，请重新加入。', true);
            const previous = existing.ws;
            attach(ws, target, existing);
            previous?.close(4001, 'Session replaced');
            return;
          }
          if (target.players.length >= 2) return fail('这个房间已有两位玩家。');
          if (target.phase === 'playing') return fail('这局还在进行中。');
          if (target.players.some((other) => other.name === name)) return fail('此昵称已在房间中。');
          if (target.phase === 'result') clearCountdown(target);
        }
        const next = { id: randomUUID(), token: randomUUID(), name, ready: false,
          board: Array(81).fill(0), mistakes: 0, correct: 0, rematch: false };
        target.players.push(next);
        attach(ws, target, next);
        return;
      }

      if (player.ws !== ws) return;
      const all = (key) => room.players.length === 2 &&
        room.players.every((other) => other.ws && other[key]);
      if (type === 'leave') {
        ws.room = ws.player = null;
        player.ws = null;
        remove(room, player);
        send(ws, { type: 'left' });
      } else if (type === 'ready' && room.phase === 'lobby') {
        player.ready = true;
        if (all('ready')) startCountdown(room);
        broadcast(room);
      } else if (type === 'rematch' && room.phase === 'result') {
        player.rematch = true;
        if (all('rematch')) startCountdown(room);
        broadcast(room);
      } else if (type === 'move' && room.phase === 'playing' &&
          Number.isInteger(index) && index >= 0 && index < 81 &&
          Number.isInteger(value) && value >= 0 && value <= 9 &&
          !room.puzzle[index] && player.board[index] !== room.solution[index] &&
          player.board[index] !== value) {
        player.board[index] = value;
        if (value === room.solution[index]) {
          player.correct++;
          if (player.correct === room.puzzle.filter((digit) => !digit).length) finish(room, player, 'solved');
        } else if (value && ++player.mistakes >= 3) {
          finish(room, room.players.find((other) => other !== player), 'mistakes');
        }
        broadcast(room);
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 15_000);
  heartbeat.unref();
  server.on('close', () => clearInterval(heartbeat));
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, '0.0.0.0', () => console.log(`Sudoku Duel listening on port ${port}`));
}

module.exports = { createServer };
