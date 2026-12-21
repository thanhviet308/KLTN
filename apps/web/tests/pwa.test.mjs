import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { badgeEnabled, isStandalone, syncBadge } from '../src/lib/pwa.ts';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('the home screen starts in PingPong and has a matching Apple icon', async () => {
  const manifest = JSON.parse(await read('../public/manifest.webmanifest'));
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.scope, '/');
  const html = await read('../index.html');
  assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
  const tokens = await read('../src/styles/tokens.css');
  const surface = tokens.match(/--pp-bg-surface:\s*(#[\da-f]{6});/i)?.[1];
  assert.ok(surface);
  assert.equal(manifest.theme_color, surface);
  assert.ok(html.includes(`name="theme-color" content="${surface}"`));
  const icon = manifest.icons.find((icon) => icon.type === 'image/png');
  assert.ok(html.includes('href="' + icon.src + '"'));
  const data = await readFile(new URL('../public' + icon.src, import.meta.url));
  assert.equal(icon.sizes, data.readUInt32BE(16) + 'x' + data.readUInt32BE(20));
});

test('offline fallback handles navigation only, without caching sessions, chats or files', async () => {
  const listeners = {};
  const origin = 'https://example.org';
  const stored = [];
  const caches = {
    open: async () => ({ addAll: async (paths) => stored.push(...paths) }),
    match: async (key) => key,
  };
  let online = true;
  runInNewContext(await read('../public/sw.js'), {
    URL,
    self: {
      location: { origin },
      addEventListener: (name, fn) => (listeners[name] = fn),
      skipWaiting: async () => {},
    },
    caches,
    fetch: async () => {
      if (!online) throw new Error('Offline');
      return 'new release';
    },
  });
  let installed;
  listeners.install({ waitUntil: (work) => (installed = work) });
  await installed;
  assert.deepEqual(stored.sort(), ['/apple-touch-icon.png', '/offline.html']);
  function navigate(path, options = {}) {
    let response;
    listeners.fetch({
      request: {
        url: new URL(path, origin).href,
        mode: 'navigate',
        method: 'GET',
        ...options,
      },
      respondWith: (work) => (response = work),
    });
    return response;
  }
  assert.equal(await navigate('/'), 'new release');
  online = false;
  assert.equal(await navigate('/'), '/offline.html');
  assert.equal(await navigate('/download#ios'), '/offline.html');
  assert.equal(navigate('/api/v1/auth/refresh', { method: 'POST' }), undefined);
  assert.equal(navigate('/api/v1/conversations'), undefined);
  assert.equal(navigate('/files/private'), undefined);
  assert.equal(navigate('https://elsewhere.example/'), undefined);
  assert.equal(navigate('/', { mode: 'cors' }), undefined);
});

test('only the opted-in account has a badge, which clears at zero', async (t) => {
  const calls = [];
  const properties = ['window', 'Notification', 'localStorage', 'navigator'];
  for (const key of properties) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    });
  }
  Object.defineProperties(globalThis, {
    window: {
      configurable: true,
      value: { matchMedia: () => ({ matches: false }) },
    },
    navigator: {
      configurable: true,
      value: {
        standalone: false,
        setAppBadge: async (n) => calls.push(n),
        clearAppBadge: async () => calls.push(0),
      },
    },
    Notification: {
      configurable: true,
      value: {
        permission: 'default',
        requestPermission: async () => assert.fail(),
      },
    },
    localStorage: {
      configurable: true,
      value: { getItem: (key) => (key === 'pingpong-badge:a' ? 'on' : null) },
    },
  });
  assert.equal(isStandalone(), false);
  navigator.standalone = true;
  assert.equal(isStandalone(), true);
  assert.equal(badgeEnabled('a'), false);
  Notification.permission = 'granted';
  assert.equal(badgeEnabled('a'), true);
  assert.equal(badgeEnabled('b'), false);
  await syncBadge(4);
  await syncBadge(0);
  assert.deepEqual(calls, [4, 0]);
});
