const assert = require('node:assert/strict');
const { test } = require('node:test');
const { StaticRoom } = require('../static-room');
const { generatePuzzle } = require('../sudoku');

for (const via of ['resume', 'ping']) {
  test(`ready votes trigger countdown when the guest reconnects via ${via}`, () => {
    const start = 100_000;
    const room = StaticRoom.create('K7ZTQA', '房主', 'host', 'easy', start, generatePuzzle);
    assert.equal(room.enter('join', '搭档', 'guest', start), '');
    room.action('guest', { type: 'ready' }, start);
    const reconnectAt = start + 25_000;
    room.action('host', { type: 'ready' }, reconnectAt);
    const waiting = room.view('host', reconnectAt);
    assert.equal(waiting.phase, 'lobby');
    assert.equal(waiting.self.ready, true);
    assert.equal(waiting.opponent.ready, true);
    assert.equal(waiting.opponent.connected, false);

    if (via === 'resume') assert.equal(room.enter('resume', '搭档', 'guest', reconnectAt), '');
    else assert.equal(room.action('guest', { type: 'ping' }, reconnectAt), true);
    assert.equal(room.view('guest', reconnectAt).phase, 'countdown');
    assert.equal(room.tick(reconnectAt + 3000), true);
    assert.equal(room.view('host', reconnectAt + 3000).phase, 'playing');
  });
}

test('static host enforces room size, preserves state through reload, and decides matches', () => {
  const start = 100_000;
  let room = StaticRoom.create('K7ZTQA', '房主', 'host', 'easy', start, generatePuzzle);
  assert.equal(room.enter('join', '搭档', 'guest', start), '');
  assert.match(room.enter('join', '第三位', 'another', start), /两位/);
  assert.equal(room.action('another', { type: 'ready' }, start), false);
  room.action('host', { type: 'ready' }, start);
  room.action('guest', { type: 'ready' }, start);
  assert.equal(room.view('host', start).phase, 'countdown');
  assert.equal(room.tick(start + 2999), false);
  assert.equal(room.tick(start + 3000), true);

  room = new StaticRoom(JSON.parse(JSON.stringify(room.data)), generatePuzzle);
  assert.equal(room.enter('resume', '搭档', 'guest', start + 3000), '');
  const { solution, puzzle } = room.data;
  const empty = puzzle.flatMap((digit, i) => digit ? [] : [i]);
  for (const index of empty) {
    assert.equal(room.action('guest', { type: 'move', index, value: solution[index] }, start + 3100), true);
  }
  const host = room.view('host', start + 3200);
  const guest = room.view('guest', start + 3200);
  assert.equal(guest.winner, guest.self.id);
  assert.equal(host.reason, 'solved');
  assert.equal(host.opponent.board, undefined);
  assert.equal(host.solution, undefined);
  assert.equal(room.view(null, start + 3200).players[1].board, undefined);
  assert.equal(host.opponent.filled.filter(Boolean).length, empty.length);

  room.action('host', { type: 'rematch' }, start + 3300);
  assert.equal(room.view('host', start + 3300).phase, 'result');
  room.action('guest', { type: 'rematch' }, start + 3300);
  assert.equal(room.view('host', start + 3300).round, 2);
  room.tick(start + 6300);
  const index = room.data.puzzle.indexOf(0);
  const wrong = [1, 2, 3, 4].filter((value) => value !== room.data.solution[index]);
  for (const value of wrong.slice(0, 3)) room.action('guest', { type: 'move', index, value }, start + 6400);
  const second = room.view('host', start + 6400);
  assert.equal(second.winner, second.self.id);
  assert.equal(second.opponent.mistakes, 3);
});
