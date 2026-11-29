const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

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
  const context = {
    EventTarget, Event, MessageEvent, WebSocket, crypto, queueMicrotask, setTimeout, clearTimeout,
    location: { pathname: '/sudoku-duel/' }, localStorage: { getItem: () => null },
    mqtt: { connect: () => {
      queueMicrotask(() => client.emit('connect'));
      return client;
    } },
  };
  runInNewContext(readFileSync(require.resolve('../mqtt-room'), 'utf8'), context);
  const socket = new context.MqttRoomSocket();
  const reply = await new Promise((resolve) => {
    socket.addEventListener('message', (event) => resolve(JSON.parse(event.data)), { once: true });
    socket.send(JSON.stringify({ type: 'resume', code, name: '搭档', token: crypto.randomUUID() }));
  });
  assert.equal(reply.resumeRejected, true);
  assert.match(reply.error, /房间已关闭/);
  assert.equal(client.connected, false);
});
