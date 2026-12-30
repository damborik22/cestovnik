/* Service worker: lets the app open without a signal.
 * Network first for the app's own files (so updates arrive at once and old
 * and new modules are never mixed), cached copy when offline.
 * Map tiles are NOT cached: Mapy.com terms (4.6.2) forbid storing tiles.
 */
const VERSION = 'v31';
const SHELL_CACHE = `shell-${VERSION}`;

const SHELL = [
  './',
  'index.html',
  'guide.html',
  'css/app.css',
  'js/app.js',
  'js/i18n.js',
  'js/guide.js',
  'js/map.js',
  'js/settings.js',
  'js/store.js',
  'js/files.js',
  'js/shared.js',
  'js/photos.js',
  'js/geo.js',
  'js/diary.js',
  'js/zip.js',
  'js/backup.js',
  'js/stats.js',
  'js/trips.js',
  'js/visits.js',
  'js/merge.js',
  'js/categories.js',
  'js/catsettings.js',
  'js/bulk.js',
  'js/unplaced.js',
  'js/album.js',
  'js/offline.js',
  'js/native.js',
  'js/debuglog.js',
  'vendor/leaflet.js',
  'vendor/leaflet.css',
  'vendor/pmtiles.js',
  'vendor/protomaps-leaflet.js',
  'manifest.webmanifest',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL_CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k !== SHELL_CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // the offline map pieces go straight to IndexedDB, never into this cache
  if (url.pathname.includes('/offline/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try {
      const res = await fetch(e.request, { cache: 'no-cache' });
      if (res.ok) e.waitUntil(cache.put(e.request, res.clone()));
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
