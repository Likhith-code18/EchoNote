// Cache the app shell. Audio, questions, model files and API responses bypass this worker.
const prefix = 'echonote-shell-';
const cacheName = prefix + '3';
const supportFiles = ['/signal.svg', '/manifest.webmanifest', '/echo-192.png', '/echo-512.png'];
const shellAsset = /^\/assets\/[^/?#]+\.(css|js)$/;

async function saveShell(cache, response) {
  const html = await response.clone().text();
  const files = [...new Set([...html.matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)]
    .map(match => match[1]).filter(path => shellAsset.test(path)))];
  if (!files.some(path => path.endsWith('.js'))) throw Error('The EchoNote bundle is missing.');
  const missing = [];
  for (const path of files) {
    if (!(await cache.match(path))) missing.push(path);
  }
  // Keep the previous offline HTML until every dependency of the new page is cached.
  if (missing.length) await cache.addAll(missing);
  await cache.put('/', response);
}

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  const response = await fetch('/', {cache:'no-store'});
  if (!response.ok) throw Error('Could not download the EchoNote shell.');
  await cache.addAll(supportFiles);
  await saveShell(cache, response);
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
  await self.clients.claim();
})()));

let shellUpdates = Promise.resolve();
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  if (url.pathname === '/' && event.request.mode === 'navigate') {
    const cache = caches.open(cacheName).catch(() => undefined);
    const online = fetch(event.request, {cache:'no-store'}).catch(() => undefined);
    const snapshot = online.then(response => response?.ok ? response.clone() : undefined);
    // Serve the live page without waiting for offline cache writes.
    shellUpdates = shellUpdates.then(async () => {
      const [store, response] = await Promise.all([cache, snapshot]);
      if (store && response) await saveShell(store, response);
    }).catch(() => {});
    event.waitUntil(shellUpdates);
    event.respondWith((async () => {
      const response = await online;
      if (response && response.status < 500) return response;
      return await (await cache)?.match('/').catch(() => undefined) ?? response ?? Response.error();
    })());
  } else if (shellAsset.test(url.pathname) || supportFiles.includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName).catch(() => undefined);
      const saved = await cache?.match(event.request).catch(() => undefined);
      if (saved) return saved;
      const response = await fetch(event.request);
      if (cache && response.ok) await cache.put(event.request, response.clone()).catch(() => {});
      return response;
    })());
  }
});
