const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { execFileSync } = require('node:child_process');

test('Worker assets precache theme startup, styles, and every local font dependency', () => {
  const root = join(__dirname, '..');
  execFileSync(process.execPath, [join(root, 'build-assets.js')]);
  const html = readFileSync(join(root, 'public/index.html'), 'utf8');
  const worker = readFileSync(join(root, 'public/sw.js'), 'utf8');
  const shell = JSON.parse(worker.match(/const shell = (.*);/)[1]);
  assert.ok(html.indexOf('src="./theme.js"') < html.indexOf('href="./style.css"'));
  assert.ok(html.includes('<script defer data-domain="sudoku.aydengen.com" src="https://tinytraffic.runio.cc.cd/js/script.js"></script>'));
  for (const name of ['theme.js', 'themes.css']) {
    assert.ok(shell.includes(name), name + ' must be available offline');
    assert.ok(readFileSync(join(root, 'public', name)).length > 0);
  }
  const css = readFileSync(join(root, 'public/themes.css'), 'utf8');
  const fonts = [...css.matchAll(/url\('\.\/([^']+\.woff2)'\)/g)].map(match => match[1]);
  assert.ok(fonts.length > 0);
  for (const name of fonts) {
    assert.ok(shell.includes(name), name + ' must be available offline');
    assert.equal(readFileSync(join(root, 'public', name)).subarray(0, 4).toString(), 'wOF2');
  }
});

test('Service worker precaches and serves only the scoped shell, and retires old versions', async () => {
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
  // An index.html request redirects; never cache that response for Safari.
  assert.deepEqual([...entries.keys()], [scope, scope + 'app.js']);
  handlers.activate({ waitUntil: (promise) => { work = promise; } });
  await work;
  assert.deepEqual(deleted, [old]);
  assert.equal(claimed, true);

  function request(url, mode, method = 'GET') {
    let response;
    handlers.fetch({ request: { url, method, mode }, respondWith: (promise) => { response = promise; } });
    return response;
  }
  assert.equal(await request(scope + '?room=ABC123', 'navigate'), scope);
  assert.equal(await request(scope + 'index.html?room=ABC123', 'navigate'), scope);
  assert.equal(await request(scope + 'app.js', 'cors'), scope + 'app.js');
  assert.equal(request(scope + 'socket', 'websocket'), undefined);
  assert.equal(request('wss://broker.example.com/mqtt', 'websocket'), undefined);
  assert.equal(request(scope + 'api/match', 'cors'), undefined);
  assert.equal(request(scope + 'app.js', 'cors', 'POST'), undefined);
  assert.equal(request('https://example.com/elsewhere/', 'navigate'), undefined);
  assert.equal(request('https://tinytraffic.runio.cc.cd/js/script.js', 'no-cors'), undefined);
  assert.equal(request('https://tinytraffic.runio.cc.cd/api/event', 'cors', 'POST'), undefined);
});
