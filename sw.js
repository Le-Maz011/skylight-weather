const CACHE = 'skylight-v26';
const BASE = new URL('./', self.location);
const asset = function (path) { return new URL(path, BASE).href; };
const INDEX_URL = asset('index.html');
const APP_SHELL = [
  asset(''),
  INDEX_URL,
  asset('styles.css'),
  asset('weather.css'),
  asset('i18n.js'),
  asset('core.js'),
  asset('app.js'),
  asset('manifest.json'),
  asset('icon.svg'),
  asset('fonts/Modam-Regular.ttf'),
  asset('fonts/Modam-Medium.ttf'),
  asset('fonts/Modam-SemiBold.ttf'),
  asset('fonts/Modam-Bold.ttf')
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
  // Weather, map and route data always come fresh from the network.
  // They are not cached, so the page never shows old rain or old travel times.
  if (url.origin !== self.location.origin) return;
  // App shell: serve from cache at once, then refresh the cache in the background
  event.respondWith(
    caches.match(req).then((cached) => {
      const fresh = fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => cached || caches.match(INDEX_URL));
      return cached || fresh;
    })
  );
});
EOF