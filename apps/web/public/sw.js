// Only the public offline screen and its icon belong in Cache Storage.
const cacheName = 'pingpong-offline-v1';
const offlinePage = '/offline.html';

const uuid = /^[a-f0-9-]{36}$/i;
self.addEventListener('push', (event) => {
  if (!event.data) return;
  const data = event.data.json();
  const { recipient, conversationId, id, kind, expiresAt } = data;
  if (
    ![recipient, conversationId, id].every((value) => uuid.test(value)) ||
    !['message', 'call', 'dismiss'].includes(kind)
  )
    return;
  const tag = kind === 'message' ? 'message:' + conversationId : 'call:' + id;
  event.waitUntil(
    (async () => {
      const notices = await self.registration.getNotifications({ tag });
      if (kind === 'dismiss' || Date.parse(expiresAt) <= Date.now()) {
        for (const notice of notices) notice.close();
        // WebKit requires a user-visible notification for each push, including changes.
        if (
          kind === 'dismiss' &&
          /AppleWebKit/.test(self.navigator?.userAgent || '') &&
          !/Chrome|Chromium/.test(self.navigator?.userAgent || '')
        ) {
          await self.registration.showNotification(data.title, {
            body: 'Cuộc gọi không còn đổ chuông',
            silent: true,
            tag,
            data: { recipient, conversationId, id },
          });
        }
        return;
      }
      if (notices.some((item) => item.data?.id === id)) return;
      await self.registration.showNotification(data.title, {
        body: data.body,
        icon: '/apple-touch-icon.png',
        tag,
        data: { recipient, conversationId, id },
        requireInteraction: kind === 'call',
      });
    })(),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { recipient, conversationId } = event.notification.data || {};
  if (!uuid.test(recipient) || !uuid.test(conversationId)) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const app = windows.find(
        (client) => new URL(client.url).pathname === '/',
      );
      if (app) {
        await app.focus();
        app.postMessage({ kind: 'push-open', recipient, conversationId });
      } else {
        await self.clients.openWindow(
          '/#push=' + recipient + '/' + conversationId,
        );
      }
    })(),
  );
});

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
