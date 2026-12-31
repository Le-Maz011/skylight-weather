const CACHE = 'skylight-v19';
const APP_SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/weather.css',
  '/i18n.js',
  '/core.js',
  '/app.js',
  '/manifest.json',
  '/icon.svg',
  '/fonts/Modam-Regular.ttf',
  '/fonts/Modam-Medium.ttf',
  '/fonts/Modam-SemiBold.ttf',
  '/fonts/Modam-Bold.ttf'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // API calls: network-first, fall back to cache
  if (url.hostname.includes('open-meteo') || url.hostname.includes('usno.navy') || url.hostname.includes('bigdatacloud') || url.hostname.includes('overpass') || url.hostname.includes('rainviewer') || url.hostname.includes('komoot')) {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }
  if (url.origin !== self.location.origin) return;
  // App shell: serve from cache at once, then refresh the cache in the background
  event.respondWith(
    caches.match(req).then((cached) => {
      const fresh = fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => cached || caches.match('/index.html'));
      return cached || fresh;
    })
  );
});
