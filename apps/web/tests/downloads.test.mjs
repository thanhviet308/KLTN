import assert from 'node:assert/strict';
import test from 'node:test';
import {
  androidBuilds,
  detectPlatform,
  formatDate,
  formatSize,
  loadWindows,
  windowsBuild,
} from '../src/features/download/releases.ts';

const asset = (name, size = 1048576) => ({
  name,
  size,
  updated_at: '2026-12-16T19:20:00Z',
  state: 'uploaded',
});

test('selects mobile platforms and keeps unsupported devices on the web', () => {
  assert.equal(detectPlatform('Mozilla (Linux; Android 14)'), 'android');
  assert.equal(detectPlatform('Mozilla (iPhone; CPU iPhone OS 17)'), 'ios');
  assert.equal(detectPlatform('Mozilla (Macintosh; Intel Mac OS X)', 5), 'ios');
  assert.equal(detectPlatform('Mozilla (Macintosh; Intel Mac OS X)'), 'web');
  assert.equal(
    detectPlatform('Mozilla (Windows NT 10.0; Win64; x64)'),
    'windows',
  );
  assert.equal(detectPlatform('Linux'), 'web');
});

test('sorts published APKs numerically and never follows an arbitrary asset URL', () => {
  const result = androidBuilds({
    assets: [
      asset('PingPong-9.apk'),
      { ...asset('PingPong-11.apk'), state: 'open' },
      asset('PingPong-99.apk', 0),
      asset('other-20.apk'),
      asset('android.json'),
      {
        ...asset('PingPong-10.apk'),
        browser_download_url: 'https://example.com/invalid.apk',
      },
    ],
  });
  assert.equal(
    result.url,
    'https://github.com/thanhviet308/KLTN/releases/download/android-latest/PingPong-10.apk',
  );
  assert.deepEqual(
    result.builds.map((build) => build.version),
    ['1.0.9', '1.0.8'],
  );
  assert.throws(() => androidBuilds({ assets: [asset('android.json')] }));
});

test('uses Windows package version at the build commit and separate file sizes', async (t) => {
  const release = {
    body: 'commit `1c2eead`.',
    assets: [
      asset('PingPong-Setup.exe', 2097152),
      asset('PingPong-Portable.exe'),
    ],
  };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url);
    return Response.json(calls.length === 1 ? release : { version: '1.2.0' });
  });
  const result = await loadWindows(new AbortController().signal);
  assert.match(calls[1], /package\.json\?ref=1c2eead$/);
  assert.equal(result.version, '1.2.0');
  assert.equal(formatSize(result.size), '2 MB');
  assert.equal(formatSize(result.portableSize), '1 MB');
  assert.equal(formatDate(result.date), '17/12/2026');
  assert.throws(() => windowsBuild({ assets: [release.assets[0]] }));
});
