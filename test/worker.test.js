const assert = require('node:assert/strict');
const { test } = require('node:test');

const origin = 'https://sudoku.example';
const upgrade = { Upgrade: 'websocket', Origin: origin };

test('the Worker serves assets and forwards only valid same-origin room upgrades', async () => {
  const { default: worker } = await import('../cloudflare/rooms.mjs');
  const assets = new Response('assets');
  const room = new Response('room');
  const assetRequest = new Request(origin + '/?room=ABC234');
  const socketRequest = new Request(origin + '/socket?room=ABC234', { headers: upgrade });
  const calls = [];
  const env = {
    ASSETS: { fetch: (request) => { calls.push(request); return assets; } },
    ROOMS: {
      idFromName: (code) => { calls.push(code); return 'room-id'; },
      get: (id) => {
        calls.push(id);
        return { fetch: (request) => { calls.push(request); return room; } };
      },
    },
  };

  assert.equal(await worker.fetch(assetRequest, env), assets);
  assert.equal((await worker.fetch(new Request(socketRequest.url), env)).status, 426);
  assert.equal((await worker.fetch(new Request(socketRequest.url, {
    headers: { ...upgrade, Origin: 'https://other.example' },
  }), env)).status, 403);
  assert.equal((await worker.fetch(new Request(origin + '/socket?room=ABC2345', { headers: upgrade }), env)).status, 400);
  assert.equal(await worker.fetch(socketRequest, env), room);
  assert.deepEqual(calls, [assetRequest, 'ABC234', 'room-id', socketRequest]);
});
