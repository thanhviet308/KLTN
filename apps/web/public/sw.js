// Only the public offline screen and its icon belong in Cache Storage.
const cacheName = 'pingpong-offline-v1';
const offlinePage = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.addAll([offlinePage, '/apple-touch-icon.png']))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key.startsWith('pingpong-offline-') && key !== cacheName,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname === '/apple-touch-icon.png' &&
    request.destination === 'image'
  ) {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match('/apple-touch-icon.png', { cacheName }),
      ),
    );
    return;
  }
  if (request.mode !== 'navigate' || !/^\/(download\/?)?$/.test(url.pathname))
    return;
  event.respondWith(
    fetch(request).catch(() => caches.match(offlinePage, { cacheName })),
  );
});
