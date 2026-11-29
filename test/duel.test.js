const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { WebSocket } = require('ws');
const { createServer } = require('../server');
const { countSolutions, generatePuzzle } = require('../sudoku');

test('all three difficulties produce a valid puzzle with exactly one solution', () => {
  for (const [level, maxClues] of [['easy', 42], ['medium', 34], ['hard', 28]]) {
    const { puzzle, solution } = generatePuzzle(level);
    assert.equal(puzzle.length, 81);
    assert.equal(countSolutions(puzzle), 1);
    assert.equal(countSolutions(solution), 1);
    assert.ok(solution.every((value) => value >= 1 && value <= 9));
    assert.ok(puzzle.every((value, i) => value === 0 || value === solution[i]));
    assert.ok(puzzle.filter(Boolean).length <= maxClues);
  }
});

test('two players share a real-time room, race, reconnect, and rematch', { timeout: 15000 }, async (t) => {
  let round;
  const server = createServer({ makePuzzle: (difficulty) => (round = generatePuzzle(difficulty)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
  });
  const host = '127.0.0.1:' + server.address().port;
  const prefix = '/preview/sudoku/';
  const response = await fetch('http://' + host + prefix + '?room=1234');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /href="\.\/style\.css"/);

  async function client() {
    const socket = new WebSocket('ws://' + host + prefix + 'socket', { origin: 'http://' + host });
    const inbox = [];
    let changed = () => {};
    sockets.push(socket);
    socket.on('message', (raw) => {
      inbox.push(JSON.parse(raw));
      changed();
    });
    await once(socket, 'open');
    return {
      socket,
      send: (type, data) => socket.send(JSON.stringify({ type, ...data })),
      async wait(type, predicate = () => true) {
        const timeout = setTimeout(() => changed(new Error('Timed out waiting for ' + type)), 4500);
        try {
          let index;
          while ((index = inbox.findIndex((message) => message.type === type && predicate(message))) < 0) {
            await new Promise((resolve, reject) => {
              changed = (error) => error ? reject(error) : resolve();
            });
          }
          return inbox.splice(0, index + 1).at(-1);
        } finally { clearTimeout(timeout); }
      },
      state(phase, predicate = () => true) {
        return this.wait('state', (state) => state.phase === phase && predicate(state));
      },
    };
  }

  const [a, b, visitor] = await Promise.all([client(), client(), client()]);
  a.send('create', { name: '小林', difficulty: 'hard' });
  const session = await a.wait('session');
  assert.match(session.code, /^\d{4}$/);
  b.send('join', { name: '小夏', code: session.code });
  const bSession = await b.wait('session');
  await a.state('lobby', (state) => state.opponent?.name === bSession.name);
  visitor.send('join', { name: '第三人', code: session.code });
  assert.match((await visitor.wait('error')).error, /已有两位玩家/);
  visitor.send('resume', { name: bSession.name, code: session.code, token: 'unknown' });
  assert.equal((await visitor.wait('error')).resumeRejected, true);
  a.send('ready');
  await b.state('lobby', (state) => state.opponent.ready);
  b.send('ready');
  const countdown = await a.state('countdown');
  assert.ok(countdown.countdownMs > 2900);
  assert.equal(countdown.puzzle, null);
  assert.equal(countdown.self.board, null);
  const [first, second] = await Promise.all([a.state('playing'), b.state('playing')]);
  assert.deepEqual(first.puzzle, second.puzzle);
  assert.equal(first.difficulty, 'hard');
  assert.equal(first.solution, undefined);
  assert.equal(first.opponent.board, undefined);
  const empty = round.puzzle.flatMap((digit, i) => digit ? [] : [i]);
  const [index] = empty;
  a.send('move', { index, value: round.solution[index] });
  const progress = await b.state('playing', (state) => state.opponent.correct === 1);
  assert.equal(progress.opponent.filled[index], true);
  a.socket.close();
  await b.state('playing', (state) => !state.opponent.connected);
  const a2 = await client();
  a2.send('resume', { code: session.code, name: session.name, token: session.token });
  const restored = await a2.state('playing');
  assert.equal(restored.self.correct, 1);
  for (const index of empty.slice(1)) a2.send('move', { index, value: round.solution[index] });
  const [win, loss] = await Promise.all([a2.state('result'), b.state('result')]);
  assert.equal(win.reason, 'solved');
  assert.equal(win.winner, win.self.id);
  assert.notEqual(loss.winner, loss.self.id);
  assert.ok(win.elapsedMs >= 0);
  assert.deepEqual(win.series, [{ name: '小林', wins: 1 }, { name: '小夏', wins: 0 }]);
  a2.send('rematch');
  await b.state('result', (state) => state.opponent.rematch);
  b.send('rematch');
  const again = await a2.state('countdown');
  assert.equal(again.round, 2);
  await b.state('playing');
  const wrongAt = round.puzzle.indexOf(0);
  const wrongValues = [1, 2, 3, 4].filter((value) => value !== round.solution[wrongAt]);
  b.send('move', { index: wrongAt, value: wrongValues[0] });
  const wrong = await b.state('playing', (state) => state.self.mistakes === 1);
  assert.equal(wrong.self.board[wrongAt], wrongValues[0]);
  assert.equal(wrong.self.filled[wrongAt], false);
  b.send('move', { index: wrongAt, value: wrongValues[1] });
  b.send('move', { index: wrongAt, value: wrongValues[2] });
  const secondWin = await a2.state('result');
  assert.equal(secondWin.reason, 'mistakes');
  assert.equal(secondWin.winner, secondWin.self.id);
  assert.equal(secondWin.opponent.mistakes, 3);
});
