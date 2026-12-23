import assert from 'node:assert/strict';
import test from 'node:test';
import {
  androidBuilds,
  desktopBuilds,
  detectPlatform,
  formatDate,
  formatSize,
  loadAndroid,
  loadDesktop,
  macUrl,
} from '../src/features/download/releases.ts';

const asset = (name, size = 1048576) => ({
  name,
  size,
  updated_at: '2026-12-16T19:20:00Z',
  state: 'uploaded',
});

test('uses PingPong release metadata without requiring browser GitHub quota', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(options.credentials, 'omit');
    if (url === '/api/v1/releases/android')
      return Response.json({
        assets: [{ ...asset('PingPong-12.apk'), label: 'v2.0.0' }],
      });
    return Response.json({
      version: '1.2.3',
      body: 'commit `1742b77`',
      assets: [
        asset('PingPong-Setup.exe'),
        asset('PingPong-Portable.exe'),
        asset('PingPong-macOS.dmg'),
      ],
    });
  });
  const { signal } = new AbortController();
  assert.equal((await loadAndroid(signal)).builds[0].version, '2.0.0');
  const desktop = await loadDesktop(signal);
  assert.equal(desktop.windows.version, '1.2.3');
  assert.equal(desktop.macos.version, '1.2.3');
  assert.deepEqual(calls, [
    '/api/v1/releases/android',
    '/api/v1/releases/desktop',
  ]);
});

test('falls back to the public GitHub release when the API has no cached version', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === '/api/v1/releases/android')
      return new Response(null, { status: 503 });
    assert.equal(
      url,
      'https://api.github.com/repos/thanhviet308/KLTN/releases/tags/android-latest',
    );
    return Response.json({ assets: [asset('PingPong-11.apk')] });
  });
  const release = await loadAndroid(new AbortController().signal);
  assert.match(release.url, /PingPong-11\.apk$/);
});

test('selects mobile platforms and keeps unsupported devices on the web', () => {
  assert.equal(detectPlatform('Mozilla (Linux; Android 14)'), 'android');
  assert.equal(detectPlatform('Mozilla (iPhone; CPU iPhone OS 17)'), 'ios');
  assert.equal(detectPlatform('Mozilla (Macintosh; Intel Mac OS X)', 5), 'ios');
  assert.equal(detectPlatform('Mozilla (Macintosh; Intel Mac OS X)'), 'macos');
  assert.equal(
    detectPlatform('Mozilla (iPhone; CPU iPhone OS 17 like Mac OS X)'),
    'ios',
  );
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

test('keeps the APK download code separate from v2 names and release notes', () => {
  const { url, builds } = androidBuilds({
    assets: [
      { ...asset('PingPong-11.apk'), label: null },
      {
        ...asset('PingPong-12.apk'),
        label: 'v2.0.0 · Nghe thử nhạc trước khi chọn',
      },
      { ...asset('PingPong-13.apk'), label: 'v2.0.1' },
    ],
  });
  assert.match(url, /\/PingPong-13\.apk$/);
  assert.deepEqual(
    builds.map((build) => build.version),
    ['2.0.1', '2.0.0', '1.0.10'],
  );
  assert.equal(builds[1].notes, 'Nghe thử nhạc trước khi chọn');
  assert.equal(builds[0].notes, undefined);
});

test('only offers a Mac download for the published universal DMG', () => {
  const windows = [asset('PingPong-Setup.exe'), asset('PingPong-Portable.exe')];
  const dmg = asset('PingPong-macOS.dmg');
  for (const assets of [
    windows,
    [...windows, asset('other.dmg')],
    [...windows, { ...dmg, state: 'open' }],
    [...windows, { ...dmg, size: 0 }],
    [...windows, { ...dmg, updated_at: 'invalid' }],
  ]) {
    const builds = desktopBuilds({ assets });
    assert.equal(builds.macos, null);
    assert.equal(builds.windows.platform, 'Windows');
  }
  assert.equal(desktopBuilds({ assets: [dmg] }).macos.platform, 'macOS');
  assert.throws(() => desktopBuilds({ assets: [windows[0]] }));
  assert.equal(
    macUrl,
    'https://github.com/thanhviet308/KLTN/releases/download/desktop-latest/PingPong-macOS.dmg',
  );
});

test('uses one desktop package version at the build commit and separate file sizes', async (t) => {
  const release = {
    body: 'commit `1c2eead`.\n\n## Thay đổi\nSửa lỗi cuộc gọi.\nNhanh hơn.\n\n## Cài đặt\nHướng dẫn',
    assets: [
      asset('PingPong-Setup.exe', 2097152),
      asset('PingPong-Portable.exe'),
      {
        ...asset('PingPong-macOS.dmg', 3145728),
        updated_at: '2026-12-22T01:00:00Z',
      },
    ],
  };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url);
    return Response.json(calls.length === 1 ? release : { version: '1.2.0' });
  });
  const { windows: result, macos } = await loadDesktop(
    new AbortController().signal,
  );
  assert.equal(calls.length, 2);
  assert.match(calls[1], /package\.json\?ref=1c2eead$/);
  assert.equal(result.version, '1.2.0');
  assert.equal(result.notes, 'Sửa lỗi cuộc gọi.\nNhanh hơn.');
  assert.equal(formatSize(result.size), '2 MB');
  assert.equal(formatSize(result.portableSize), '1 MB');
  assert.equal(formatDate(result.date), '17/12/2026');
  assert.equal(macos.version, result.version);
  assert.equal(macos.notes, result.notes);
  assert.equal(formatSize(macos.size), '3 MB');
  assert.equal(formatDate(macos.date), '22/12/2026');
});
