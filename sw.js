/* Service worker: offline app shell + map tiles you have already viewed.
 * Bump VERSION whenever any shell file changes.
 */
const VERSION = 'v2';
const SHELL_CACHE = `shell-${VERSION}`;
const TILE_CACHE = 'tiles';
const TILE_LIMIT = 8000;

const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/i18n.js',
  'js/map.js',
  'js/settings.js',
  'js/store.js',
  'js/photos.js',
  'js/geo.js',
  'js/diary.js',
  'vendor/leaflet.js',
  'vendor/leaflet.css',
  'manifest.webmanifest',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' = straight from the network, never Safari's HTTP cache
  e.waitUntil(caches.open(SHELL_CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k.startsWith('shell-') && k !== SHELL_CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

let putsSinceTrim = 0;
async function trimTiles() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length > TILE_LIMIT) {
    for (const k of keys.slice(0, Math.ceil(TILE_LIMIT / 10))) await cache.delete(k);
  }
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // map tiles: cache-first so places you have seen work offline
  if ((url.hostname === 'api.mapy.com' && url.pathname.startsWith('/v1/maptiles/'))
      || url.hostname === 'tile.openstreetmap.org') {
    e.respondWith((async () => {
      const cache = await caches.open(TILE_CACHE);
      const hit = await cache.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) {
        cache.put(e.request, res.clone());
        if (++putsSinceTrim >= 200) { putsSinceTrim = 0; trimTiles(); }
      }
      return res;
    })());
    return;
  }

  // app shell: serve from cache, refresh in the background
  if (url.origin === location.origin) {
    e.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const hit = await cache.match(e.request, { ignoreSearch: true });
      const refresh = fetch(e.request, { cache: 'no-cache' }).then((res) => {
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      }).catch(() => hit);
      return hit || refresh;
    })());
  }
});
