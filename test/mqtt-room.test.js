const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { StaticRoom } = require('../static-room');
const { generatePuzzle } = require('../sudoku');

function makeSocket(mqtt) {
  const context = {
    EventTarget, Event, MessageEvent, WebSocket: { CONNECTING: 0, OPEN: 1 },
    crypto, queueMicrotask, setTimeout, clearTimeout, location: { pathname: '/sudoku-duel/' },
    localStorage: { getItem: () => null, setItem: () => {} }, mqtt,
  };
  runInNewContext(readFileSync(require.resolve('../mqtt-room'), 'utf8'), context);
  return new context.MqttRoomSocket();
}

test('a closed retained room explicitly rejects a guest resuming their saved seat', async () => {
  const code = 'K7ZTQA';
  const client = new EventEmitter();
  client.options = {};
  client.connected = true;
  client.end = () => { client.connected = false; };
  client.subscribeAsync = async (topics) => {
    setImmediate(() => client.emit('message', topics[1],
      Buffer.from(JSON.stringify({ code, closed: true })), { retain: true }));
    return [{ qos: 1 }];
  };
  client.publish = () => {};
  const socket = makeSocket({ connect: () => {
    queueMicrotask(() => client.emit('connect'));
    return client;
  } });
  const reply = await new Promise((resolve) => {
    socket.addEventListener('message', (event) => resolve(JSON.parse(event.data)), { once: true });
    socket.send(JSON.stringify({ type: 'resume', code, name: '搭档', token: crypto.randomUUID() }));
  });
  assert.equal(reply.resumeRejected, true);
  assert.match(reply.error, /房间已关闭/);
  assert.equal(client.connected, false);
});

test('host rejects expired guest pings with its final result and unknown actions without a result', () => {
  const socket = makeSocket();
  const host = crypto.randomUUID();
  const guest = crypto.randomUUID();
  const unknown = crypto.randomUUID();
  const start = Date.now() - 61_000;
  const room = StaticRoom.create('K7ZTQA', '房主', host, 'easy', start, generatePuzzle);
  room.enter('join', '搭档', guest, start);
  room.action(host, { type: 'ready' }, start);
  room.action(guest, { type: 'ready' }, start);
  room.tick(start + 3000);
  const replies = new Map();
  const base = 'sudoku-duel-ayden/v1/K7ZTQA';
  Object.assign(socket, { room, token: host, base, client: {
    connected: true,
    publish: (topic, payload) => replies.set(topic, JSON.parse(payload)),
  } });
  socket.receiveGuest({ type: 'ping', token: guest, id: crypto.randomUUID() });
  const terminal = replies.get(base + '/seat/' + guest);
  assert.equal(terminal.rejected, true);
  assert.equal(terminal.state.closed, true);
  assert.equal(terminal.state.phase, 'result');
  assert.equal(terminal.state.reason, 'left');
  assert.equal(terminal.state.winner, room.view(host, Date.now()).self.id);
  assert.notEqual(terminal.state.winner, terminal.state.self.id);
  assert.equal(room.data.players.length, 1);

  socket.receiveGuest({ type: 'move', token: unknown, id: crypto.randomUUID() });
  const rejection = replies.get(base + '/seat/' + unknown);
  assert.equal(rejection.rejected, true);
  assert.equal(rejection.state, undefined);
});
