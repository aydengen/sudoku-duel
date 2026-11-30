const assert = require('node:assert/strict');
const { test } = require('node:test');
const { RoomHub } = require('../room-hub');

function socket() {
  return { messages: [], send(raw) { this.messages.push(JSON.parse(raw)); }, close(code) { this.closed = code; } };
}
function send(hub, ws, message) { hub.receive(ws, JSON.stringify(message)); }

test('authority restores a private seat after persistence and replaces the old connection', () => {
  const hub = new RoomHub('ABC234');
  const a = socket(), b = socket(), c = socket();
  send(hub, a, { type: 'create', name: '甲' });
  send(hub, b, { type: 'join', name: '乙' });
  send(hub, c, { type: 'join', name: '丙' });
  assert.equal(a.messages.at(-1).players.length, 3);
  const session = b.messages.find((m) => m.type === 'session');
  hub.close(b);
  const restored = new RoomHub('ABC234', structuredClone(hub.room.data));
  const next = socket();
  send(restored, next, { ...session, type: 'resume' });
  assert.equal(next.messages.at(-1).self.name, '乙');
  assert.equal(next.messages.at(-1).self.connected, true);
  const replacement = socket();
  send(restored, replacement, { ...session, type: 'resume' });
  assert.equal(next.closed, 4001);
  restored.close(next);
  assert.equal(replacement.messages.at(-1).self.connected, true);
});

test('all disconnected seats expire; remaining players keep playing after one departure', () => {
  const hub = new RoomHub('ABC234');
  const sockets = [socket(), socket(), socket()];
  sockets.forEach((ws, i) => send(hub, ws, { type: i ? 'join' : 'create', name: `玩家${i}` }));
  sockets.forEach((ws) => send(hub, ws, { type: 'ready' }));
  hub.tick(Date.now() + 3001);
  assert.equal(hub.room.data.phase, 'playing');
  send(hub, sockets[0], { type: 'leave' });
  assert.equal(hub.room.data.phase, 'playing');
  assert.equal(hub.room.data.players.length, 2);
  hub.close(sockets[1]);
  hub.tick(Date.now() + 60_001);
  assert.equal(hub.room.data.phase, 'result');
  assert.equal(sockets[2].messages.at(-1).self.name, '玩家2');
});

test('a rejected late join still broadcasts an elapsed countdown to seated players', () => {
  const hub = new RoomHub('ABC234');
  const a = socket(), b = socket(), late = socket();
  send(hub, a, { type: 'create', name: '甲' });
  send(hub, b, { type: 'join', name: '乙' });
  send(hub, a, { type: 'ready' });
  send(hub, b, { type: 'ready' });
  assert.equal(a.messages.at(-1).phase, 'countdown');
  hub.room.data.countdownAt = Date.now() - 1;
  send(hub, late, { type: 'join', name: '丙' });
  assert.equal(late.messages.at(-1).type, 'error');
  for (const ws of [a, b]) {
    assert.equal(ws.messages.at(-1).phase, 'playing');
    assert.equal(ws.messages.at(-1).puzzle.length, 81);
  }
});
