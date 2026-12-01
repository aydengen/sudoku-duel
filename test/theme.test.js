const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(require.resolve('../public/theme'), 'utf8');
const key = 'sudoku-duel:theme';

function load(storage = new Map(), blocked = false, tinytraffic) {
  const events = {};
  const picker = { addEventListener(type, callback) { events[type] = callback; } };
  const root = { dataset: {} };
  const meta = {};
  const document = {
    documentElement: root,
    readyState: 'loading',
    querySelector: () => meta,
    getElementById: () => picker,
    addEventListener(type, callback) { events[type] = callback; },
  };
  const localStorage = {
    getItem(name) { if (blocked) throw new Error('storage blocked'); return storage.get(name); },
    setItem(name, value) { if (blocked) throw new Error('quota exceeded'); storage.set(name, value); },
  };
  const win = { addEventListener(type, callback) { events[type] = callback; } };
  if (tinytraffic) win.tinytraffic = tinytraffic;
  runInNewContext(source, { document, localStorage, window: win });
  const initial = root.dataset.theme;
  events.DOMContentLoaded();
  return { root, meta, picker, initial, events, window: win, choose(value) { picker.value = value; events.change(); } };
}

test('first visit and invalid preferences use Cartoon before the UI is ready', () => {
  for (const value of [undefined, '', 'forest', '__proto__', '<script>']) {
    const app = load(new Map([[key, value]]));
    assert.equal(app.initial, 'cartoon');
    assert.equal(app.picker.value, 'cartoon');
    assert.equal(app.meta.content, '#fff7e4');
  }
});

test('each theme is applied immediately and restored on a subsequent page load', () => {
  const storage = new Map();
  const app = load(storage);
  for (const [theme, color] of [['arena', '#10121f'], ['pixel', '#e4f2e5'], ['paper', '#faf9f6'], ['cartoon', '#fff7e4']]) {
    app.choose(theme);
    assert.equal(app.root.dataset.theme, theme);
    assert.equal(app.meta.content, color);
    assert.equal(storage.get(key), theme);
    const next = load(storage);
    assert.equal(next.initial, theme);
    assert.equal(next.picker.value, theme);
  }
});

test('blocked storage does not prevent switching in the current page', () => {
  const app = load(new Map(), true);
  assert.equal(app.initial, 'cartoon');
  assert.doesNotThrow(() => app.choose('arena'));
  assert.equal(app.root.dataset.theme, 'arena');
  assert.equal(app.picker.value, 'arena');
});

test('other tabs update the picker, and clearing preferences resets to Cartoon', () => {
  const app = load();
  app.events.storage({ key, newValue: 'pixel' });
  assert.equal(app.root.dataset.theme, 'pixel');
  assert.equal(app.picker.value, 'pixel');
  app.events.storage({ key: 'unrelated', newValue: 'arena' });
  assert.equal(app.root.dataset.theme, 'pixel');
  app.events.storage({ key: null });
  assert.equal(app.root.dataset.theme, 'cartoon');
});

test('switching themes tracks Theme Switch and queues before TinyTraffic loads', () => {
  const queued = load();
  assert.equal(queued.window.tinytraffic, undefined);
  queued.events.storage({ key, newValue: 'pixel' });
  assert.equal(queued.window.tinytraffic, undefined);
  queued.choose('arena');
  assert.deepEqual(JSON.parse(JSON.stringify(queued.window.tinytraffic.q)), [['Theme Switch', { props: { theme: 'arena' } }]]);

  const tracked = [];
  const loaded = load(new Map([[key, 'paper']]), false, (name, opts) => tracked.push([name, opts]));
  assert.deepEqual(tracked, []);
  loaded.events.storage({ key, newValue: 'cartoon' });
  assert.deepEqual(tracked, []);
  loaded.choose('pixel');
  assert.deepEqual(JSON.parse(JSON.stringify(tracked)), [['Theme Switch', { props: { theme: 'pixel' } }]]);
});
