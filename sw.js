const CACHE = 'docturn-shell-v10';
const CORE_FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(CORE_FILES.map(async path => {
      try {
        const request = new Request(path, { cache: 'reload' });
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response);
      } catch (error) {
        console.warn('Docturn cache preload skipped:', path, error);
      }
    }));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(key => key.startsWith('docturn-shell-') && key !== CACHE)
        .map(key => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (all.length) return all[0].focus();
    return clients.openWindow('./');
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'DOCTURN_SKIP_WAITING') self.skipWaiting();
});

// Safe cache write: never throws, only stores full 200 responses.
// The clone is made synchronously, before the response is handed to the page.
function putInCache(request, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') {
    return Promise.resolve();
  }
  const copy = response.clone();
  return caches.open(CACHE)
    .then(cache => cache.put(request, copy))
    .catch(error => console.warn('Docturn cache put failed:', error));
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (request.headers.has('range')) return; // audio/video/PDF partial requests

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isDocument = request.mode === 'navigate' || url.pathname.endsWith('/index.html');

  if (isDocument) {
    // Network-first for HTML, cache as offline fallback
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request, { cache: 'no-store' });
        event.waitUntil(putInCache(request, fresh));
        return fresh;
      } catch (error) {
        return (
          (await caches.match(request, { ignoreSearch: true })) ||
          (await caches.match('./index.html')) ||
          Response.error()
        );
      }
    })());
    return;
  }

  // Stale-while-revalidate for static assets: fast, but updates in the background
  event.respondWith((async () => {
    const cached = await caches.match(request);
    const network = fetch(request)
      .then(response => {
        event.waitUntil(putInCache(request, response));
        return response;
      })
      .catch(() => null);

    if (cached) {
      event.waitUntil(network);
      return cached;
    }
    return (await network) || Response.error();
  })());
});
