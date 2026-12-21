import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

test('Web Push shows one alert per call, dismisses and routes notification taps', async () => {
  const handlers = {},
    shown = [],
    opened = [];
  const data = {
    kind: 'call',
    id: randomUUID(),
    recipient: randomUUID(),
    conversationId: randomUUID(),
    title: 'An',
    body: 'Incoming',
    expiresAt: new Date(Date.now() + 30000).toISOString(),
  };
  const self = {
    addEventListener: (name, handler) => {
      handlers[name] = handler;
    },
    registration: {
      getNotifications: async ({ tag }) =>
        shown.filter((n) => n.tag === tag && !n.closed),
      showNotification: async (title, opt) =>
        shown.push({
          title,
          ...opt,
          close() {
            this.closed = true;
          },
        }),
    },
    clients: {
      matchAll: async () => [],
      openWindow: async (url) => opened.push(url),
    },
  };
  runInNewContext(
    await readFile(new URL('../public/sw.js', import.meta.url), 'utf8'),
    { self, URL },
  );
  async function dispatch(type, args) {
    let promise;
    handlers[type]({
      ...args,
      waitUntil: (work) => {
        promise = work;
      },
    });
    await promise;
  }
  const push = (updates) =>
    dispatch('push', { data: { json: () => ({ ...data, ...updates }) } });
  await push();
  await push();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].requireInteraction, true);
  await push({ kind: 'dismiss' });
  assert.equal(shown[0].closed, true);
  await push({ expiresAt: new Date(0).toISOString() });
  assert.equal(shown.length, 1);
  await push({ kind: 'message' });
  await dispatch('notificationclick', { notification: shown[1] });
  assert.deepEqual(opened, [
    '/#push=' + data.recipient + '/' + data.conversationId,
  ]);
  const sent = [];
  self.clients.matchAll = async () => [
    {
      url: 'https://example.org/',
      focus: async () => {},
      postMessage: (m) => sent.push(m),
    },
  ];
  await dispatch('notificationclick', { notification: shown[1] });
  assert.equal(sent[0].conversationId, data.conversationId);
  assert.equal(sent[0].recipient, data.recipient);
});
