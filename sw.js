// IR Call v52 service-worker KILL SWITCH.
// Old versions trapped some phones on a stale cached page (blank screen,
// login never appeared). This worker deletes every cache, unregisters
// itself and reloads open pages fresh from the network. The app no
// longer registers a service worker.
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    } catch (err) {}
    try { await self.registration.unregister(); } catch (err) {}
    try {
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const c of clients) {
        try {
          const u = new URL(c.url);
          if (!u.searchParams.has('fresh')) {
            u.searchParams.set('fresh', '52');
            await c.navigate(u.href);
          }
        } catch (err) {}
      }
    } catch (err) {}
  })());
});
// Network only: never serve anything from cache again.
self.addEventListener('fetch', () => {});
