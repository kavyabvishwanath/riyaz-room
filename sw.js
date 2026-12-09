// Keeps the app itself available offline. Recordings and photos are cached by the app in IndexedDB.
const CACHE = 'riyaz-v10';
const SHARE = 'riyaz-share'; // files shared into the app from Android's Share menu, picked up by the page
const SHELL = ['./', './index.html', './config.js', './drive.js', './manifest.webmanifest',
  './vendor/jszip.min.js', './vendor/ogg-opus-decoder.min.js', './icon-192.png', './apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== SHARE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Android Share menu → Riyaz Room: keep the shared files, then open the app to import them.
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/share')) {
    e.respondWith((async () => {
      try {
        const form = await e.request.formData();
        const files = form.getAll('files').filter(f => f && typeof f !== 'string');
        const c = await caches.open(SHARE);
        for (const k of await c.keys()) await c.delete(k);
        let i = 0;
        for (const f of files) {
          await c.put(new Request(new URL(`./shared/${i++}`, e.request.url).href), new Response(f, { headers: {
            'Content-Type': f.type || 'application/octet-stream', 'X-Name': encodeURIComponent(f.name || `shared-${i}`) } }));
        }
      } catch (err) {}
      return Response.redirect(new URL('./?shared=1', e.request.url).href, 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Google sign-in and Drive go straight to the network
  // Network first so updates show up, cached copy when offline.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html'))));
});
