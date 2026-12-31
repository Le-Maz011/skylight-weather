const CACHE = 'skylight-v30';
const INDEX_URL = './index.html';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './weather.css',
  './i18n.js',
  './core.js',
  './app.js',
  './manifest.json',
  './icon.svg',
  './fonts/Modam-Regular.ttf',
  './fonts/Modam-Medium.ttf',
  './fonts/Modam-SemiBold.ttf',
  './fonts/Modam-Bold.ttf'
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
  // Navigations prefer the network so an offline reload can use the latest
  // cached app shell instead of a stale page.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        const copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(INDEX_URL, copy).catch(function () {}); }).catch(function () {});
        return res;
      }).catch(function () {
        return caches.match(INDEX_URL).then(function (cached) { return cached || caches.match('./'); });
      })
    );
    return;
  }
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