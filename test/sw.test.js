const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

test('Pages worker precaches and serves only the scoped shell, and retires old versions', async () => {
  const scope = 'https://example.com/sudoku-duel/';
  const name = 'sudoku-duel:' + scope + ':test';
  const old = 'sudoku-duel:' + scope + ':old';
  const handlers = {};
  const entries = new Map();
  const deleted = [];
  let claimed = false;
  runInNewContext(readFileSync(join(__dirname, '../sw.js'), 'utf8'), {
    URL, Request, version: 'test', shell: ['index.html', 'app.js'],
    self: {
      registration: { scope },
      addEventListener: (type, handler) => { handlers[type] = handler; },
      clients: { claim: async () => { claimed = true; } },
    },
    caches: {
      open: async (key) => {
        assert.equal(key, name);
        return {
          addAll: async (requests) => {
            for (const request of requests) {
              assert.equal(request.cache, 'reload');
              entries.set(request.url, request.url);
            }
          },
          match: async (key) => entries.get(key),
        };
      },
      keys: async () => [name, old, 'sudoku-duel:https://example.com/another-app/:old'],
      delete: async (key) => { deleted.push(key); },
    },
    fetch: () => { throw new Error('unexpected network request'); },
  });

  let work;
  handlers.install({ waitUntil: (promise) => { work = promise; } });
  await work;
  assert.deepEqual([...entries.keys()], [scope + 'index.html', scope + 'app.js']);
  handlers.activate({ waitUntil: (promise) => { work = promise; } });
  await work;
  assert.deepEqual(deleted, [old]);
  assert.equal(claimed, true);

  function request(url, mode, method = 'GET') {
    let response;
    handlers.fetch({ request: { url, method, mode }, respondWith: (promise) => { response = promise; } });
    return response;
  }
  assert.equal(await request(scope + '?room=ABC123', 'navigate'), scope + 'index.html');
  assert.equal(await request(scope + 'index.html?room=ABC123', 'navigate'), scope + 'index.html');
  assert.equal(await request(scope + 'app.js', 'cors'), scope + 'app.js');
  assert.equal(request(scope + 'socket', 'websocket'), undefined);
  assert.equal(request('wss://broker.example.com/mqtt', 'websocket'), undefined);
  assert.equal(request(scope + 'api/match', 'cors'), undefined);
  assert.equal(request(scope + 'app.js', 'cors', 'POST'), undefined);
  assert.equal(request('https://example.com/elsewhere/', 'navigate'), undefined);
});
