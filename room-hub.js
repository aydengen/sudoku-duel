const { StaticRoom } = require('./static-room');
const { generatePuzzle } = require('./sudoku');

// Shared by the local WebSocket server and each Cloudflare Durable Object.
// Only the authority retains solutions, resume tokens, and private boards.
class RoomHub {
  constructor(code, data = null, makePuzzle = generatePuzzle) {
    this.code = code;
    this.makePuzzle = makePuzzle;
    this.room = data ? new StaticRoom(data, makePuzzle) : null;
    this.sockets = new Map();
  }

  send(ws, message) {
    try { ws.send(JSON.stringify(message)); } catch {}
  }

  attach(ws, player) {
    for (const [previous, token] of this.sockets) {
      if (token !== player.token || previous === ws) continue;
      this.sockets.delete(previous);
      previous.close(4001, 'Session replaced');
    }
    this.sockets.set(ws, player.token);
    this.room.data.peerLeft = false;
    delete player.disconnectedAt;
    player.seen = Date.now();
    ws.serializeAttachment?.({ token: player.token });
  }

  receive(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 2048) return;
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (!message || typeof message !== 'object') return;
    const now = Date.now();
    if (this.tick(now)) this.broadcast(now);
    const fail = (error, resumeRejected = false) => {
      this.send(ws, { type: 'error', error, resumeRejected });
      ws.close(1000, 'Room entry rejected');
    };
    const token = this.sockets.get(ws);
    if (token) {
      if (message.type === 'leave') {
        this.room.action(token, message, now);
        this.sockets.delete(ws);
        ws.serializeAttachment?.(null);
        this.send(ws, { type: 'left' });
        ws.close(1000, 'Left room');
      } else this.room.action(token, message, now);
      this.broadcast(now);
      return;
    }
    const { type } = message;
    if (!['create', 'join', 'resume'].includes(type)) return;
    const name = typeof message.name === 'string' ? message.name.trim() : '';
    if (!name || name.length > 16) return fail('请输入 1–16 个字符的昵称。');
    if (type === 'create') {
      if (this.room?.data.players.length) return fail('房间号冲突，请重新创建房间。');
      this.room = StaticRoom.create(this.code, name, crypto.randomUUID(), message.difficulty, now, this.makePuzzle);
      this.room.data.serverOwned = true;
    } else {
      if (!this.room || !this.room.data.players.length) return fail('找不到这个房间，可能已经关闭。', type === 'resume');
      const nextToken = type === 'resume' ? message.token : crypto.randomUUID();
      const error = this.room.enter(type, name, nextToken, now);
      if (error) return fail(error, type === 'resume');
      message.token = nextToken;
    }
    const player = type === 'create' ? this.room.data.players[0] :
      this.room.data.players.find((p) => p.token === message.token);
    this.attach(ws, player);
    this.room.startIfReady(now);
    this.send(ws, { type: 'session', code: this.code, name: player.name, token: player.token });
    this.broadcast(now);
  }

  close(ws) {
    const token = this.sockets.get(ws);
    this.sockets.delete(ws);
    const player = this.room?.data.players.find((p) => p.token === token);
    if (!player) return;
    player.disconnectedAt = Date.now();
    if (this.room.data.phase === 'countdown') this.room.resetCountdown();
    this.broadcast();
  }

  tick(now = Date.now()) {
    if (!this.room) return false;
    for (const token of this.sockets.values()) {
      const player = this.room.data.players.find((p) => p.token === token);
      if (player) player.seen = now;
    }
    let changed = this.room.tick(now);
    // More than one disconnected seat can expire at the same deadline.
    while (this.room.data.players.some((p) => now - (p.disconnectedAt ?? p.seen) >= 60_000)) {
      changed = this.room.tick(now) || changed;
    }
    return changed;
  }

  broadcast(now = Date.now()) {
    if (!this.room) return;
    for (const [ws, token] of this.sockets) {
      if (this.room.data.players.some((p) => p.token === token)) this.send(ws, this.room.view(token, now));
    }
  }

  deadline() {
    if (!this.room) return null;
    const data = this.room.data;
    const deadlines = data.players.filter((p) => p.disconnectedAt != null).map((p) => p.disconnectedAt + 60_000);
    if (data.phase === 'countdown') deadlines.push(data.countdownAt);
    return deadlines.length ? Math.min(...deadlines) : null;
  }
}

module.exports = { RoomHub };
