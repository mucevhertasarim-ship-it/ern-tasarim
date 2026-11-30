const CACHE_NAME = 'ern-tasarim-3d-pwa-v5';
const ASSETS = [
  '/uygulamalar/ern-3d/',
  '/uygulamalar/ern-3d/index.html',
  '/uygulamalar/ern-3d/manifest.json',
  '/uygulamalar/ern-3d/logo.png',
  '/uygulamalar/ern-3d/three.min.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then((res) => res || fetch(e.request))
  );
});
