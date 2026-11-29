(() => {
  const brokers = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081/mqtt',
  ];
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codePattern = /^[A-HJ-NP-Z2-9]{6}$/;
  const storage = (code) => 'sudoku-duel-host:' + location.pathname + ':' + code;
  const slotPattern = /^[0-9a-f-]{36}$/;
  const namespace = (code) => 'sudoku-duel-ayden/v1/' + code;
  const lease = 20_000;
  const qos = { qos: 1 };

  function newCode() {
    return Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) =>
      alphabet[byte % alphabet.length]).join('');
  }

  function connect(index, topics) {
    const client = mqtt.connect(brokers[index], {
      clean: true, reconnectPeriod: 0, connectTimeout: 4000, keepalive: 15, queueQoSZero: false,
    });
    return new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => fail(), 5000);
      function fail() {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        client.end(true);
        reject(new Error('传输服务暂时无法连接。'));
      }
      client.on('error', fail);
      client.once('close', fail);
      client.on('message', (topic, payload, packet) => {
        if (packet.retain && topic === topics[1]) client.roomSnapshot = parse(payload);
      });
      client.once('connect', async () => {
        try {
          const grants = await client.subscribeAsync(topics, qos);
          if (settled || grants.some((grant) => grant.qos > 2)) return fail();
          settled = true;
          clearTimeout(timeout);
          client.options.reconnectPeriod = 1500;
          resolve(client);
        } catch { fail(); }
      });
    });
  }

  function publish(client, topic, message, retain = false, callback) {
    if (client.connected) client.publish(topic, JSON.stringify(message), { ...qos, retain }, callback);
  }

  function parse(payload) {
    if (payload.length > 12_000) return null;
    try { return JSON.parse(payload.toString()); } catch { return null; }
  }

  function request(client, base, enter) {
    const closed = (snapshot) => snapshot?.code === enter.code && snapshot.closed === true;
    const closedReply = { error: '这个房间已关闭，请重新创建或加入房间。' };
    if (closed(client.roomSnapshot)) return Promise.resolve(closedReply);
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(null), 2400);
      const topic = base + '/seat/' + enter.token;
      function done(result) {
        clearTimeout(timer);
        client.off('message', receive);
        resolve(result);
      }
      function receive(channel, payload, packet) {
        const snapshot = channel === base + '/snapshot' && packet?.retain;
        if (topic !== channel && !snapshot) return;
        const message = parse(payload);
        if (snapshot && closed(message)) done(closedReply);
        else if (channel === topic && message?.request === enter.id) done(message);
      }
      client.on('message', receive);
      publish(client, base + '/input', enter);
    });
  }

  class MqttRoomSocket extends EventTarget {
    constructor() {
      super();
      this.readyState = WebSocket.CONNECTING;
      this.seen = new Set();
      queueMicrotask(() => {
        this.readyState = WebSocket.OPEN;
        this.dispatchEvent(new Event('open'));
      });
    }

    emit(message) {
      const data = JSON.stringify(message);
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data })));
    }

    send(raw) {
      const message = JSON.parse(raw);
      if (!this.token) {
        if (!this.joining) void this.enter(message);
        return;
      }
      if (this.room) {
        const now = Date.now();
        if (this.room.action(this.token, message, now)) {
          this.flush(now);
          if (message.type === 'leave') this.closeRoom();
        }
      } else if (message.type === 'leave') {
        const client = this.client;
        publish(client, this.base + '/input', { ...message, token: this.token, id: crypto.randomUUID() },
          false, () => client.end());
        if (!client.connected) client.end(true);
        this.closeRoom(true);
      } else {
        publish(this.client, this.base + '/input', { ...message, token: this.token, id: crypto.randomUUID() });
      }
    }

    async enter(input) {
      this.joining = true;
      try {
        if (!input.name || input.name.length > 16) throw new Error('请输入 1–16 个字符的昵称。');
        if (input.type === 'create') {
          const code = newCode();
          const token = crypto.randomUUID();
          const room = StaticRoom.create(code, input.name, token, input.difficulty, Date.now(), generatePuzzle);
          await this.host(room, token);
        } else {
          if (!codePattern.test(input.code)) throw new Error('请输入有效的 6 位房间号。');
          const saved = input.type === 'resume' ? JSON.parse(localStorage.getItem(storage(input.code)) || 'null') : null;
          if (saved?.room?.players[0]?.token === input.token && saved) {
            await this.host(new StaticRoom(saved.room, generatePuzzle), input.token, saved.broker);
          } else await this.guest(input);
        }
      } catch (error) {
        this.emit({ type: 'error', error: error.message, resumeRejected: error.resumeRejected === true });
      } finally { this.joining = false; }
    }

    async reserve(code) {
      if (!navigator.locks) return true;
      return new Promise((resolve) => {
        navigator.locks.request(storage(code), { ifAvailable: true }, (lock) => {
          if (!lock) return resolve(false);
          resolve(true);
          return new Promise((release) => { this.release = release; });
        }).catch(() => resolve(false));
      });
    }

    async host(room, token, savedBroker) {
      const { code, players } = room.data;
      if (!await this.reserve(code)) throw new Error('房主已在另一个页面打开。');
      const base = namespace(code);
      const indices = savedBroker === undefined ? brokers.keys() : [savedBroker];
      try {
        for (const index of indices) {
          try {
            this.client = await connect(index, [base + '/input']);
            this.broker = index;
            break;
          } catch {}
        }
        if (!this.client) throw new Error('无法连接实时服务，请稍后重试。');
        localStorage.setItem(storage(code), JSON.stringify({ room: room.data, broker: this.broker }));
      } catch (error) {
        this.client?.end(true);
        this.client = null;
        this.release?.();
        throw error;
      }
      Object.assign(this, { room, base, token });
      this.client.on('message', (topic, payload) => {
        if (topic === base + '/input') this.receiveGuest(parse(payload));
      });
      this.client.on('connect', () => this.flush(Date.now()));
      this.timer = setInterval(() => {
        const now = Date.now();
        if (room.tick(now) || now - this.lastFlush >= 4000) this.flush(now);
      }, 200);
      this.emit({ type: 'session', code, name: players[0].name, token });
      this.flush(Date.now());
    }

    receiveGuest(message) {
      if (!this.room) return;
      if (!slotPattern.test(message?.token || '') || !slotPattern.test(message.id || '') || message.token === this.token) return;
      if (this.seen.has(message.id)) return;
      this.seen.add(message.id);
      if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value);
      const now = Date.now();
      const topic = this.base + '/seat/' + message.token;
      if (this.room.tick(now)) this.flush(now);
      if (message.type !== 'join' && !this.room.data.players.some((player) => player.token === message.token)) {
        publish(this.client, topic, { request: message.id, rejected: true, ...this.room.rejectGuest(message.token, now) });
      } else if (message.type === 'join' || message.type === 'resume') {
        if (typeof message.name !== 'string' || !message.name.trim() || message.name.length > 16) return;
        const error = this.room.enter(message.type, message.name, message.token, now);
        publish(this.client, topic, { request: message.id, error, state: error ? undefined : this.room.view(message.token, now) });
        if (!error) this.flush(now);
      } else if (this.room.action(message.token, message, now)) {
        this.flush(now);
      }
    }

    flush(now) {
      const { room, token, client, base } = this;
      if (!room) return;
      this.lastFlush = now;
      const host = room.data.players.find((p) => p.token === token);
      if (host) host.seen = now;
      const closed = room.data.closed;
      if (closed) localStorage.removeItem(storage(room.data.code));
      else localStorage.setItem(storage(room.data.code), JSON.stringify({ room: room.data, broker: this.broker }));
      if (!closed) this.emit(room.view(token, now));
      const snapshot = room.view(null, now);
      publish(client, base + '/snapshot', snapshot, true);
      const guest = room.data.players.find((p) => p.token !== token);
      if (guest) publish(client, base + '/seat/' + guest.token, { state: room.view(guest.token, now) },
        false, closed ? () => client.end() : undefined);
      else if (closed) client.end();
    }

    async guest(input) {
      const base = namespace(input.code);
      const token = input.token || crypto.randomUUID();
      const topic = base + '/seat/' + token;
      let first = null;
      let index = -1;
      for (const candidate of brokers.keys()) {
        let client;
        try {
          client = await connect(candidate, [topic, base + '/snapshot']);
          first = await request(client, base, { ...input, token, id: crypto.randomUUID() });
          if (first?.error) {
            client.end();
            break;
          }
          if (first?.state) {
            this.client = client;
            index = candidate;
            break;
          }
          client.end(true);
        } catch { client?.end(true); }
      }
      if (!first?.state) {
        const error = new Error(first?.error || '找不到这个房间。请确认房号以及房主仍在线。');
        error.resumeRejected = input.type === 'resume' && Boolean(first?.error);
        throw error;
      }
      if (first.rejected) {
        this.emit({ type: 'error', error: first.error, resumeRejected: true, result: first.state });
        return;
      }
      Object.assign(this, { base, token, broker: index });
      const { name, code } = input;
      const client = this.client;
      this.lastHost = Date.now();
      const update = (state) => {
        this.lastHost = Date.now();
        this.lastState = state;
        this.reconnecting = false;
        this.emit(state);
        if (state.closed) {
          clearInterval(this.timer);
          client.end();
        }
      };
      client.on('message', (channel, payload) => {
        if (channel !== topic || this.client !== client) return;
        const incoming = parse(payload);
        if (incoming?.rejected) {
          clearInterval(this.timer);
          this.client = this.token = null;
          client.end();
          this.emit({ type: 'error', error: incoming.error, resumeRejected: true, result: incoming.state });
        } else if (incoming?.state?.code === code) update(incoming.state);
      });
      const ping = () => publish(client, base + '/input',
        { type: 'ping', token, id: crypto.randomUUID() });
      const disconnected = () => {
        if (this.client === client && !this.reconnecting && !this.lastState.closed) {
          this.reconnecting = true;
          this.emit({ ...this.lastState, reconnecting: true });
        }
      };
      client.on('connect', ping);
      this.emit({ type: 'session', code, name, token });
      const retained = client.roomSnapshot;
      update(retained?.code === code && retained.round === first.state.round && retained.now > first.state.now ?
        { ...first.state, puzzle: retained.puzzle, phase: retained.phase, startAt: retained.startAt } : first.state);
      if (first.state.closed) return;
      client.on('offline', disconnected);
      this.timer = setInterval(() => {
        if (!client.connected || Date.now() - this.lastHost > lease) disconnected();
        ping();
      }, 4000);
    }

    closeRoom(clientAlreadyClosing = false) {
      clearInterval(this.timer);
      if (!clientAlreadyClosing && !this.client.connected) this.client.end(true);
      this.release?.();
      this.room = this.client = this.token = null;
      this.emit({ type: 'left' });
    }
  }
  globalThis.MqttRoomSocket = MqttRoomSocket;
})();
