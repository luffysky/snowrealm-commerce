/*
 * Kill-switch service worker.
 * SnowRealm Commerce does not use a service worker. A worker left behind on this origin by another
 * project (e.g. one previously served on localhost:3100) can keep serving stale files.
 * Browsers re-fetch /sw.js to check for updates; this version takes over, clears this origin's caches,
 * unregisters itself and reloads open tabs so they load fresh from the network.
 */
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.registration.unregister();
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const c of clients) c.navigate(c.url);
  })());
});
