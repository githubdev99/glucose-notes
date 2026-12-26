// Offline cache for the installable web version. Network first, so updates arrive.
const CACHE = 'gn-v6';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'logic.js', 'chart.js', 'growth.js', 'who.js', 'zoom.js', 'store.js', 'guide.js', 'icons.js', 'i18n.js', 'sync.js',
  'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  // "reload" skips the browser's own cache, so one version is never mixed with another.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()),
));

self.addEventListener('fetch', (e) => {
  // Only the app's own files are cached; the sync server is always asked directly.
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    try {
      // GitHub Pages lets the browser keep a file for 10 minutes; ask the server every time instead.
      const res = await fetch(e.request, { cache: 'no-cache' });
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch (error) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw error;
    }
  }));
});
