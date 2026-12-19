/* =========================================================================
 * Service Worker — Navidad en EEUU (Boston & NYC) PWA
 * Enables offline access to the app shell, libraries, and recently viewed
 * map tiles while keeping real-time cloud sync requests network-direct.
 * ========================================================================= */

const SHELL_CACHE = 'viaje-eeuu-shell-v2';
const CDN_CACHE = 'viaje-eeuu-cdn-v1';
const TILE_CACHE = 'viaje-eeuu-tiles-v1';
const MAX_CACHED_TILES = 300;

const APP_SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './sync-config.js',
  './sync.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/icon.svg'
];

const CDN_ASSETS = [
  'https://cdn.tailwindcss.com',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL_CACHE);
      await shell.addAll(APP_SHELL_FILES);

      // Best-effort pre-cache of Tailwind & Leaflet so offline mode works after first visit
      const cdn = await caches.open(CDN_CACHE);
      await Promise.allSettled(
        CDN_ASSETS.map(async (url) => {
          try {
            const resp = await fetch(url, { mode: 'cors' });
            if (resp && resp.ok) {
              await cdn.put(url, resp);
            }
          } catch (_) {
            try {
              const opaqueResp = await fetch(url, { mode: 'no-cors' });
              if (opaqueResp) await cdn.put(url, opaqueResp);
            } catch (__) {
              // Ignore if offline during install
            }
          }
        })
      );

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  const validCaches = new Set([SHELL_CACHE, CDN_CACHE, TILE_CACHE]);
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => (!validCaches.has(key) ? caches.delete(key) : Promise.resolve()))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isRealtimeDatabaseUrl(url) {
  return (
    url.hostname.endsWith('.firebaseio.com') ||
    url.hostname.endsWith('.firebasedatabase.app') ||
    url.hostname.endsWith('.supabase.co')
  );
}

function isMapTileUrl(url) {
  return (
    /^mt[0-3]\.google\.com$/i.test(url.hostname) ||
    url.hostname.endsWith('.tile.openstreetmap.org')
  );
}

function isCdnAssetUrl(url) {
  return url.hostname === 'cdn.tailwindcss.com' || url.hostname === 'unpkg.com';
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxEntries) {
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess; i++) {
      await cache.delete(keys[i]);
    }
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never intercept live cloud sync / SSE connections
  if (isRealtimeDatabaseUrl(url)) return;

  // Map tiles: Cache-first (fast + works offline for visited map areas)
  if (isMapTileUrl(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(TILE_CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const resp = await fetch(req);
          if (resp && (resp.ok || resp.type === 'opaque')) {
            cache.put(req, resp.clone());
            trimCache(TILE_CACHE, MAX_CACHED_TILES);
          }
          return resp;
        } catch (_) {
          return new Response('', { status: 504, statusText: 'Offline tile' });
        }
      })()
    );
    return;
  }

  // External CDN libs (Tailwind, Leaflet): Stale-While-Revalidate
  if (isCdnAssetUrl(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CDN_CACHE);
        const cached = await cache.match(req);
        const fetchPromise = fetch(req)
          .then((resp) => {
            if (resp && (resp.ok || resp.type === 'opaque')) {
              cache.put(req, resp.clone());
            }
            return resp;
          })
          .catch(() => null);

        return cached || (await fetchPromise) || new Response('', { status: 504 });
      })()
    );
    return;
  }

  // Same-origin requests
  if (url.origin === self.location.origin) {
    // Icons: Cache-first
    if (url.pathname.includes('/icons/')) {
      event.respondWith(
        caches.match(req).then((cached) => cached || fetch(req))
      );
      return;
    }

    // HTML / JS / Manifest: Network-first so itinerary updates appear immediately when online,
    // with automatic offline fallback to cached app shell (ignoring query string params like ?trip=...)
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        try {
          const resp = await fetch(req);
          if (resp && resp.ok) {
            // Store navigation requests under ./index.html as well so query-param links work offline
            if (req.mode === 'navigate') {
              cache.put('./index.html', resp.clone());
            } else {
              cache.put(req, resp.clone());
            }
          }
          return resp;
        } catch (_) {
          if (req.mode === 'navigate') {
            return (await cache.match('./index.html')) || (await cache.match('./'));
          }
          return (await cache.match(req)) || (await cache.match(url.pathname));
        }
      })()
    );
  }
});
