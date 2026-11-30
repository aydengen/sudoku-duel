const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { generatePuzzle } = require('../sudoku');

const seat = { code: 'K7ZTQA', name: 'Player', token: 'seat-token' };
const storageKey = 'sudoku-duel:/sudoku-duel/';

class Element extends EventTarget {
  dataset = {};
  classList = { toggle() {} };
  lastElementChild = { textContent: '' };

  append() {}
  appendChild(child) { return child; }
  replaceChildren() {}
  setAttribute() {}

  click() {
    if (!this.disabled) this.dispatchEvent(new Event('click'));
  }
}

function loadApp(online) {
  const location = new URL('https://example.com/sudoku-duel/?room=K7ZTQA');
  const storage = new Map([[storageKey, JSON.stringify(seat)]]);
  const sent = [];
  const retries = [];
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
  const context = {
    URL, location, performance, generatePuzzle,
    WebSocket: { OPEN: 1 },
    MqttRoomSocket: RoomSocket,
    navigator: { onLine: online },
    window: new EventTarget(),
    document: {
      getElementById: element,
      createElement: () => new Element(),
      querySelectorAll: () => [],
      addEventListener() {},
    },
    matchMedia: () => new EventTarget(),
    sessionStorage: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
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
  return { element, sent, storage, socket, retries, setOnline };
}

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
