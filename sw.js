const scope = self.registration.scope;
const index = new URL('index.html', scope).href;
// Static Assets redirects index.html to its directory. Safari cannot use a cached
// redirected Response for navigation, so cache the canonical document instead.
const assets = new Set(shell.map((name) => new URL(name === 'index.html' ? './' : name, scope).href));
const prefix = 'sudoku-duel:' + scope + ':';
const cacheName = prefix + version;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.addAll([...assets].map((url) => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys())
      .filter((key) => key.startsWith(prefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let key = request.url;
  if (request.mode === 'navigate') {
    const url = new URL(key);
    url.search = '';
    if (url.href !== scope && url.href !== index) return;
    key = scope;
  } else if (!assets.has(key)) return;
  event.respondWith(caches.open(cacheName).then(async (cache) =>
    await cache.match(key) || fetch(request)));
});
