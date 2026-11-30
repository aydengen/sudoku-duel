(() => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  class CloudRoomSocket extends EventTarget {
    constructor() {
      super();
      this.readyState = WebSocket.CONNECTING;
      queueMicrotask(() => {
        this.readyState = WebSocket.OPEN;
        this.dispatchEvent(new Event('open'));
      });
    }

    send(raw) {
      const message = JSON.parse(raw);
      if (['create', 'join', 'resume'].includes(message.type)) {
        const code = message.type === 'create' ? Array.from(crypto.getRandomValues(new Uint8Array(6)),
          (byte) => alphabet[byte % alphabet.length]).join('') : message.code;
        const url = new URL('./socket', location.href);
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        url.searchParams.set('room', code);
        const previous = this.ws;
        const ws = this.ws = new WebSocket(url);
        previous?.close();
        const timeout = setTimeout(() => ws.close(), 12_000);
        ws.addEventListener('open', () => { clearTimeout(timeout); ws.send(raw); });
        ws.addEventListener('message', (event) => {
          if (this.ws === ws) this.dispatchEvent(new MessageEvent('message', { data: event.data }));
        });
        ws.addEventListener('close', (event) => {
          clearTimeout(timeout);
          if (this.ws !== ws) return;
          this.readyState = WebSocket.CLOSED;
          this.dispatchEvent(new CloseEvent('close', { code: event.code, reason: event.reason }));
        });
      } else if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(raw);
    }
  }
  globalThis.CloudRoomSocket = CloudRoomSocket;
})();
