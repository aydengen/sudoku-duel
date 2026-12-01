const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { generatePuzzle } = require('../sudoku');

const seat = { code: 'K7ZTQA', name: 'Player', token: 'seat-token' };
const storageKey = 'sudoku-duel:/sudoku-duel/';

class Element extends EventTarget {
  dataset = {};
  children = [];
  classList = { toggle() {} };
  lastElementChild = { textContent: '' };

  append(...children) { this.children.push(...children); }
  appendChild(child) { return child; }
  replaceChildren() {}
  setAttribute() {}
  focus() { this.focused = true; }
  animate() {}

  click() {
    if (!this.disabled) this.dispatchEvent(new Event('click'));
  }
}

function loadApp(online, nickname = '', { withSeat = true, tinytraffic } = {}) {
  const location = new URL(withSeat ? 'https://example.com/sudoku-duel/?room=K7ZTQA' : 'https://example.com/sudoku-duel/');
  const storage = new Map(withSeat ? [[storageKey, JSON.stringify(seat)]] : []);
  const local = new Map(nickname ? [['sudoku-duel:nickname', nickname]] : []);
  const sent = [];
  const retries = [];
  const listeners = {};
  let socket;
  class RoomSocket extends EventTarget {
    constructor() {
      super();
      socket = this;
    }

    send(raw) { sent.push(JSON.parse(raw)); }
    emit(message) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) })); }
  }
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const win = new EventTarget();
  if (tinytraffic) win.tinytraffic = tinytraffic;
  const context = {
    URL, location, performance, generatePuzzle,
    WebSocket: { OPEN: 1 },
    MqttRoomSocket: RoomSocket,
    navigator: { onLine: online },
    window: win,
    document: {
      getElementById: element,
      createElement: () => new Element(),
      querySelectorAll: () => [],
      addEventListener(type, callback) { listeners[type] = callback; },
    },
    matchMedia: () => new EventTarget(),
    sessionStorage: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    localStorage: {
      getItem: (key) => local.get(key),
      setItem: (key, value) => local.set(key, value),
      removeItem: (key) => local.delete(key),
    },
    history: { replaceState() {} },
    setInterval() {},
    setTimeout: (callback) => retries.push(callback),
  };
  runInNewContext(readFileSync(require.resolve('../public/app'), 'utf8'), context);
  socket.readyState = 1;
  socket.dispatchEvent(new Event('open'));
  function setOnline(value) {
    context.navigator.onLine = value;
    context.window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  }
  function keydown(key, target = { tagName: 'BODY' }) {
    const event = { key, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    listeners.keydown(event);
    return event;
  }
  return { element, sent, storage, local, socket, retries, setOnline, keydown, window: win };
}

test('nickname is restored and editing or clearing it updates local storage independently of the seat', () => {
  const { element, local, storage } = loadApp(false, '上次的昵称');
  assert.equal(element('name').value, '上次的昵称');
  element('name').value = ' 新昵称 ';
  element('name').dispatchEvent(new Event('input'));
  assert.equal(local.get('sudoku-duel:nickname'), '新昵称');
  assert.deepEqual(JSON.parse(storage.get(storageKey)), seat);
  element('name').value = '';
  element('name').dispatchEvent(new Event('input'));
  assert.equal(local.has('sudoku-duel:nickname'), false);
});

test('active board shortcuts leave the focused theme picker and text fields alone', () => {
  const { element, keydown } = loadApp(false);
  element('practice').click();
  const cells = element('board').children;
  const selected = cells.findIndex(cell => cell.textContent === '');
  cells[selected].click();
  const before = cells.map(cell => cell.textContent);
  for (const target of [{ tagName: 'SELECT' }, { tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { isContentEditable: true }]) {
    for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', '1', 'Backspace', 'n']) {
      assert.equal(keydown(key, target).defaultPrevented, false);
      assert.equal(cells[selected].tabIndex, 0);
      assert.ok(cells.every(cell => !cell.focused));
      assert.deepEqual(cells.map(cell => cell.textContent), before);
      assert.equal(element('board-help').textContent, '先选格子，再输入数字。');
    }
  }
  assert.equal(keydown('ArrowRight').defaultPrevented, true);
  assert.equal(cells[selected + 1].tabIndex, 0);
  assert.equal(cells[selected + 1].focused, true);
});

test('offline reload with a saved seat allows practice and resumes the seat after exiting online', () => {
  const { element, sent, storage, setOnline } = loadApp(false);
  assert.deepEqual(sent, []);
  assert.equal(element('practice').disabled, false);
  element('practice').click();
  assert.equal(element('room-title').textContent, '单人练习');
  assert.equal(element('share').hidden, true);
  setOnline(true);
  assert.deepEqual(sent, []);
  element('leave').click();
  assert.equal(element('lobby').hidden, false);
  assert.deepEqual(sent, [{ ...seat, type: 'resume' }]);
  assert.deepEqual(JSON.parse(storage.get(storageKey)), seat);
});

test('an in-flight seat resume cannot interrupt offline practice', () => {
  const { element, sent, socket, setOnline } = loadApp(true);
  assert.deepEqual(sent, [{ ...seat, type: 'resume' }]);
  setOnline(false);
  assert.equal(element('practice').disabled, false);
  element('practice').click();
  socket.emit({ ...seat, type: 'session' });
  socket.emit({ type: 'state', phase: 'lobby', code: seat.code, difficulty: 'medium',
    self: { name: seat.name, connected: true } });
  assert.equal(element('room-title').textContent, '单人练习');
  element('leave').click();
  assert.equal(element('room-title').textContent, '对局房间');
  assert.equal(sent.length, 1);
});

test('a scheduled recovery retry does not send while offline', () => {
  const { element, sent, socket, retries, setOnline } = loadApp(true);
  socket.emit({ type: 'error', error: 'temporary error' });
  assert.equal(retries.length, 1);
  setOnline(false);
  retries[0]();
  assert.equal(sent.length, 1);
  assert.equal(element('practice').disabled, false);
  setOnline(true);
  assert.deepEqual(sent, [{ ...seat, type: 'resume' }, { ...seat, type: 'resume' }]);
});

test('returning online resumes a saved seat even while its old room is displayed', () => {
  const { element, sent, socket, setOnline } = loadApp(true);
  socket.emit({ ...seat, type: 'session' });
  socket.emit({ type: 'state', phase: 'lobby', code: seat.code, difficulty: 'medium',
    self: { name: seat.name, connected: true } });
  assert.equal(element('room').hidden, false);
  setOnline(false);
  setOnline(true);
  assert.deepEqual(sent, [{ ...seat, type: 'resume' }, { ...seat, type: 'resume' }]);
});

test('room creation, match start, and match finish emit TinyTraffic custom events without duplicates', () => {
  const tracked = [];
  const { element, socket } = loadApp(true, 'Ayden', {
    withSeat: false,
    tinytraffic: (name, opts) => tracked.push([name, opts]),
  });

  element('code').value = '';
  element('entry').dispatchEvent(new Event('submit'));
  assert.deepEqual(tracked, []);
  socket.emit({ type: 'session', code: 'ABCDEF', name: 'Ayden', token: 't1' });
  assert.deepEqual(JSON.parse(JSON.stringify(tracked)), [['Room Created', { props: { difficulty: 'medium' } }]]);

  const puzzle = Array(81).fill(0);
  puzzle[0] = 5;
  const self = { id: 'p1', name: 'Ayden', connected: true, board: [...puzzle], filled: puzzle.map(Boolean), correct: 0, mistakes: 0 };
  const opp = { id: 'p2', name: 'Bo', connected: true, filled: puzzle.map(Boolean), correct: 0, mistakes: 0 };

  socket.emit({ type: 'state', phase: 'lobby', code: 'ABCDEF', difficulty: 'medium', round: 0, self, players: [self, opp] });
  socket.emit({ type: 'state', phase: 'countdown', code: 'ABCDEF', difficulty: 'medium', round: 1, countdownMs: 3000, self, players: [self, opp] });
  socket.emit({ type: 'state', phase: 'playing', code: 'ABCDEF', difficulty: 'medium', round: 1, puzzle, self, players: [self, opp] });
  socket.emit({ type: 'state', phase: 'playing', code: 'ABCDEF', difficulty: 'medium', round: 1, puzzle, self: { ...self, correct: 1 }, players: [{ ...self, correct: 1 }, opp] });
  socket.emit({ type: 'state', phase: 'result', code: 'ABCDEF', difficulty: 'medium', round: 1, puzzle, winner: 'p1', reason: 'solved', elapsedMs: 12000, self, players: [self, opp] });

  assert.deepEqual(JSON.parse(JSON.stringify(tracked)), [
    ['Room Created', { props: { difficulty: 'medium' } }],
    ['Match Start', { props: { mode: 'duel', difficulty: 'medium', players: 2 } }],
    ['Match Finish', { props: { mode: 'duel', difficulty: 'medium', outcome: 'win', reason: 'solved' } }],
  ]);

  // Joining a room or resuming an existing seat does not emit Room Created or stale Match Finish.
  const tracked2 = [];
  const resumed = loadApp(true, 'Ayden', { tinytraffic: (name, opts) => tracked2.push([name, opts]) });
  resumed.socket.emit({ type: 'session', ...seat });
  resumed.socket.emit({ type: 'state', phase: 'result', code: seat.code, difficulty: 'medium', round: 1, puzzle, winner: 'p1', reason: 'solved', self, players: [self, opp] });
  assert.deepEqual(tracked2, []);
});

test('practice mode emits Match Start and Match Finish events', () => {
  const tracked = [];
  const { element } = loadApp(false, 'Ayden', {
    withSeat: false,
    tinytraffic: (name, opts) => tracked.push([name, opts]),
  });

  element('practice').click();
  assert.deepEqual(JSON.parse(JSON.stringify(tracked)), [
    ['Match Start', { props: { mode: 'practice', difficulty: 'medium', players: 1 } }],
  ]);

  const cells = element('board').children;
  const emptyIndex = cells.findIndex((cell) => cell.textContent === '');
  cells[emptyIndex].click();
  // Trigger 3 mistakes on the same empty cell using wrong digits (1..9 has at least 8 wrong digits).
  const padButtons = element('pad').children.slice(0, 9);
  for (let d = 0; d < 9 && tracked.length < 2; d++) {
    padButtons[d].click();
    if (cells[emptyIndex].textContent !== '' && tracked.length < 2) {
      // If we accidentally hit the right digit, pick another empty cell.
      const nextEmpty = cells.findIndex((cell) => cell.textContent === '');
      if (nextEmpty >= 0) cells[nextEmpty].click();
    }
  }
  assert.equal(tracked.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(tracked[1])), [
    'Match Finish',
    { props: { mode: 'practice', difficulty: 'medium', outcome: 'loss', reason: 'mistakes' } },
  ]);
});
