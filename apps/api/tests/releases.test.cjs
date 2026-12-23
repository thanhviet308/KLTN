const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const {
  ReleasesController,
} = require('../dist/modules/releases/releases.controller');

function asset(name) {
  return {
    name,
    state: 'uploaded',
    size: 100,
    updated_at: '2026-12-22T01:00:00Z',
  };
}

test('concurrent Android requests share a fetch and survive a GitHub rate limit for at most one day', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const controller = new ReleasesController();
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    assert.match(url, /releases\/tags\/android-latest$/);
    return Response.json({ assets: [asset('PingPong-11.apk')] });
  });
  const [first, second] = await Promise.all([
    controller.android(),
    controller.android(),
  ]);
  assert.equal(first.assets[0].name, 'PingPong-11.apk');
  assert.deepEqual(second, first);
  await controller.android();
  assert.equal(fetch.mock.callCount(), 1);

  fetch.mock.mockImplementation(
    async () => new Response(null, { status: 403 }),
  );
  now += 300_001;
  assert.deepEqual(await controller.android(), first);
  assert.deepEqual(await controller.android(), first);
  assert.equal(fetch.mock.callCount(), 2);
  await assert.rejects(controller.desktop(), { status: 503 });
  await assert.rejects(controller.desktop(), { status: 503 });
  assert.equal(fetch.mock.callCount(), 3);
  now += 24 * 3600_000;
  await assert.rejects(controller.android(), { status: 503 });
});

test('desktop metadata resolves the exact package version once and ignores unfinished uploads', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const controller = new ReleasesController();
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/releases/tags/desktop-latest'))
      return Response.json({
        body: 'commit `1742b77`',
        assets: [
          asset('PingPong-Setup.exe'),
          asset('PingPong-Portable.exe'),
          { ...asset('PingPong-macOS.dmg'), state: 'open' },
        ],
      });
    assert.match(url, /contents\/apps\/desktop\/package.json\?ref=1742b77$/);
    assert.equal(options.headers.Accept, 'application/vnd.github.raw+json');
    return Response.json({ version: '1.2.3' });
  });
  const release = await controller.desktop();
  assert.equal(release.version, '1.2.3');
  assert.equal(release.assets.length, 2);
  assert.deepEqual(await controller.desktop(), release);
  assert.equal(fetch.mock.callCount(), 2);
  now += 300_001;
  assert.deepEqual(await controller.desktop(), release);
  assert.equal(fetch.mock.callCount(), 3);
});
