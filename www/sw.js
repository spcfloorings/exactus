// Exactus service worker template (classic script, no module imports).
// The publish build copies www/ to _site/, fills the two placeholders below
// and rewrites _site/sw.js. The copy kept in www/ still works with an empty
// precache list: static files are cached on first runtime fetch.
const PRECACHE = [/*__PRECACHE__*/];
const VERSION = '__VERSION__';

const CACHE_PREFIX = 'exactus-';
const CACHE_NAME = CACHE_PREFIX + VERSION;
const INDEX_URL = './index.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      if (PRECACHE.length === 0) return undefined;
      // `cache: 'reload'` bypasses the HTTP cache so a new version never
      // precaches stale copies still fresh under GitHub Pages' max-age=600.
      const requests = PRECACHE.map((url) => new Request(url, { cache: 'reload' }));
      return cache.addAll(requests);
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

function isCacheableResponse(response) {
  if (!response || response.ok !== true) return false;
  if (response.type === 'opaque' || response.type === 'opaque-redirect') return false;
  if (response.status === 206) return false;
  return true;
}

function storeInCache(request, response) {
  if (!isCacheableResponse(response)) return;
  const copy = response.clone();
  caches.open(CACHE_NAME)
    .then((cache) => cache.put(request, copy))
    .catch(() => {
      // Quota or private-mode failures must never break the response.
    });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!request || request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }
  // Same-origin static assets only: never intercept the Google Sheet API,
  // blob: downloads or data: URIs.
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (request.mode === 'navigate') {
    // Hash routing means every screen is the single index.html document.
    event.respondWith(
      caches.match(INDEX_URL).then((cached) => {
        if (cached) return cached;
        return fetch(request).catch(() => caches.match('./'));
      }),
    );
    return;
  }

  event.respondWith(
    caches.match(request)
      .catch(() => undefined)
      .then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          storeInCache(request, response);
          return response;
        });
      }),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
