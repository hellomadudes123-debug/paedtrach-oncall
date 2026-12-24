// PaedTraches Offline-First Shift Cache Service Worker
// Designed for reliable loading on Eduroam, NHS Wi-Fi, ambulances & zero-signal offline shifts.
const CACHE_NAME = 'paedtraches-shell-v3';
const MEDIA_CACHE_NAME = 'paedtraches-media-v1';
const APP_SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const keepCaches = new Set([CACHE_NAME, MEDIA_CACHE_NAME]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !keepCaches.has(k)).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Cache-first for all images (including cross-origin Firebase Storage / Tube ID photos)
  if (request.destination === 'image') {
    event.respondWith(
      caches.open(MEDIA_CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          const networkFetch = fetch(request)
            .then((res) => {
              if (res && (res.ok || res.type === 'opaque')) {
                cache.put(request, res.clone());
              }
              return res;
            })
            .catch(() => cached);
          return cached || networkFetch;
        })
      )
    );
    return;
  }

  // Never intercept non-image cross-origin requests (Firebase Auth/Firestore, YouTube, NHS links)
  if (url.origin !== self.location.origin) return;

  // Navigation requests: Network-first with fast offline fallback to cached app shell
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('/index.html').then((cached) => cached || caches.match('/')))
    );
    return;
  }

  // Same-origin static assets (/assets/*.js, *.css, *.svg): Cache-first with network update
  // Guard: never cache an HTML fallback response (text/html) as a JS/CSS asset
  event.respondWith(
    caches.match(request).then((cached) => {
      const isScriptOrStyle =
        request.destination === 'script' ||
        request.destination === 'style' ||
        /\.(js|mjs|css)(\?.*)?$/i.test(url.pathname);

      const isValidAssetResponse = (res) => {
        if (!res || !res.ok || res.type !== 'basic') return false;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (isScriptOrStyle && ct.includes('text/html')) return false;
        return true;
      };

      const validCached = cached && isValidAssetResponse(cached) ? cached : null;

      const networkFetch = fetch(request)
        .then((res) => {
          if (isValidAssetResponse(res)) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => validCached);

      return validCached || networkFetch;
    })
  );
});