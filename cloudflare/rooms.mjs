import { RoomHub } from '../room-hub.js';

export class SudokuRoom {
  constructor(ctx) {
    this.ctx = ctx;
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get('room');
      this.hub = new RoomHub(saved?.code, saved);
      for (const ws of ctx.getWebSockets()) {
        const token = ws.deserializeAttachment()?.token;
        if (token) this.hub.sockets.set(ws, token);
      }
    });
  }

  async fetch(request) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Not found', { status: 404 });
    if (this.ctx.getWebSockets().length >= 16) return new Response('Room busy', { status: 429 });
    const code = new URL(request.url).searchParams.get('room');
    this.hub.code ||= code;
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    this.hub.receive(ws, message);
    await this.save();
  }

  async webSocketClose(ws) {
    this.hub.close(ws);
    await this.save();
  }

  async webSocketError(ws) {
    ws.close(1011, 'Connection error');
    this.hub.close(ws);
    await this.save();
  }

  async alarm() {
    if (this.hub.tick()) this.hub.broadcast();
    await this.save();
  }

  async save() {
    const data = this.hub.room?.data;
    if (data?.players.length) await this.ctx.storage.put('room', data);
    else await this.ctx.storage.delete('room');
    const next = this.hub.deadline();
    if (next != null) await this.ctx.storage.setAlarm(Math.max(Date.now() + 1, next));
    else await this.ctx.storage.deleteAlarm();
  }
}

// The namespace is reached only through the Pages Function binding.
export default { fetch: () => new Response('Not found', { status: 404 }) };
