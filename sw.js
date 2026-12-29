// Choppie service worker.
// Online: always shows the newest files. Offline: shows the last saved copy.
const CACHE_VERSION = 'v12';
const CACHE_PREFIX = 'choppie-';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;

const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './brain.js',
  './account.js',
  './menu.js',
  './study.js',
  './tools.js',
  './config.js',
  './lessons.json',
  './manifest.json'
];
// Saved if present: a missing image or font must never block an update.
const IMAGES = ['./icon.png', './icon-maskable.png', './logo.png', './poppins-medium.woff', './poppins-bold.woff'];

self.addEventListener('install', (event) => {
  const fresh = (url) => new Request(url, { cache: 'reload' });
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(ASSETS.map(fresh));
        await Promise.allSettled(IMAGES.map((url) => cache.add(fresh(url))));
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  // Only delete Choppie's old caches: other apps on the same github.io address keep theirs.
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names
        .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
        .map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  // Network first, saved copy when offline.
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      try {
        const response = await fetch(request.url, { cache: 'no-cache' });
        if (response.ok) await cache.put(request, response.clone()).catch(() => {});
        return response;
      } catch (error) {
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === 'navigate') return cache.match('./index.html');
        throw error;
      }
    })
  );
});
