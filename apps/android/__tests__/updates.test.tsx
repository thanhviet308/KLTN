import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Modal } from 'react-native';
import BlobUtil from 'react-native-blob-util';
import {
  androidApkUrl,
  parseAndroidRelease,
  publishedApk,
} from '@chat/contracts/android-release';
import {
  downloadUpdate,
  updater,
} from '../src/features/updates/android-update';
import { UpdatePrompt } from '../src/features/updates/UpdatePrompt';

jest.mock('react-native-blob-util', () => ({
  fs: {
    dirs: { CacheDir: '/cache', DocumentDir: '/docs' },
    exists: jest.fn(),
    hash: jest.fn(),
    readFile: jest.fn(),
    writeFile: jest.fn().mockResolvedValue(null),
    unlink: jest.fn().mockResolvedValue(null),
  },
  config: jest.fn(),
}));
jest.mock('../src/features/updates/android-update', () => ({
  ...jest.requireActual('../src/features/updates/android-update'),
  updater: { versionName: '1.0.1', versionCode: 2, install: jest.fn() },
}));

const release = {
  versionCode: 4,
  minVersionCode: 1,
  versionName: '1.0.3',
  notes: 'Sửa lỗi cuộc gọi',
  sha256: 'a'.repeat(64),
  size: 42000000,
};
const originalFetch = globalThis.fetch;
let tree: Renderer.ReactTestRenderer | undefined;
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(BlobUtil.fs.readFile).mockRejectedValue(new Error('No cache'));
  globalThis.fetch = jest
    .fn()
    .mockResolvedValue({ ok: true, json: async () => release });
});
afterEach(async () => {
  globalThis.fetch = originalFetch;
  await act(async () => tree?.unmount());
  tree = undefined;
});

async function renderPrompt() {
  await act(async () => {
    tree = Renderer.create(<UpdatePrompt />);
  });
  return tree!.root;
}

test('ignores invalid releases and builds links only for uploaded APKs', () => {
  expect(parseAndroidRelease(release)).toEqual(release);
  for (const invalid of [
    { versionCode: 1.5 },
    { minVersionCode: 5 },
    { sha256: 'bad' },
    { size: 0 },
  ]) {
    expect(parseAndroidRelease({ ...release, ...invalid })).toBeNull();
  }
  const asset = { name: 'PingPong-9.apk', size: 1, state: 'uploaded' };
  expect(publishedApk({ assets: [] })).toBeNull();
  expect(
    publishedApk({
      assets: [
        asset,
        { ...asset, name: 'PingPong-10.apk' },
        { ...asset, name: 'PingPong-11.apk', state: 'open' },
      ],
    }),
  ).toBe(androidApkUrl(10));
});

test('the current version does not prompt', async () => {
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ ...release, versionCode: 2 }),
  });
  expect((await renderPrompt()).findAllByType(Modal)).toHaveLength(0);
});

function buttons(root: Renderer.ReactTestInstance) {
  return root.findAll(
    node =>
      node.props.accessibilityRole === 'button' &&
      typeof node.props.onPress === 'function',
    { deep: false },
  );
}

test('optional updates allow dismissal', async () => {
  const root = await renderPrompt();
  expect(buttons(root)).toHaveLength(2);
  await act(async () => {
    buttons(root)[1].props.onPress();
  });
  expect(root.findAllByType(Modal)).toHaveLength(0);
});

test('required updates block Back and persist for offline launches', async () => {
  const required = { ...release, minVersionCode: 3 };
  globalThis.fetch = jest
    .fn()
    .mockResolvedValue({ ok: true, json: async () => required });
  const root = await renderPrompt();
  expect(BlobUtil.fs.writeFile).toHaveBeenCalledWith(
    '/docs/required-update.json',
    JSON.stringify(parseAndroidRelease(required)),
    'utf8',
  );
  await act(async () => {
    root.findByType(Modal).props.onRequestClose();
  });
  expect(buttons(root)).toHaveLength(1);
  await act(async () => tree?.unmount());
  jest.mocked(BlobUtil.fs.readFile).mockResolvedValue(JSON.stringify(required));
  globalThis.fetch = jest.fn().mockRejectedValue(new Error('Offline'));
  expect(buttons(await renderPrompt())).toHaveLength(1);
});

test('reuses a verified APK after permission is granted', async () => {
  jest.mocked(BlobUtil.fs.exists).mockResolvedValue(true);
  jest.mocked(BlobUtil.fs.hash).mockResolvedValue(release.sha256);
  jest
    .mocked(updater!.install)
    .mockResolvedValueOnce('permission')
    .mockResolvedValueOnce('installer');
  const root = await renderPrompt();
  for (let i = 0; i < 2; i++) {
    await act(async () => {
      await buttons(root)[0].props.onPress();
    });
  }
  expect(BlobUtil.config).not.toHaveBeenCalled();
  expect(updater!.install).toHaveBeenCalledTimes(2);
  expect(updater!.install).toHaveBeenCalledWith(4);
});

test('deletes a damaged download before it reaches the installer', async () => {
  jest.mocked(BlobUtil.fs.exists).mockResolvedValue(false);
  jest.mocked(BlobUtil.fs.hash).mockResolvedValue('b'.repeat(64));
  const fetchApk = jest.fn(() => ({
    progress: async () => ({ info: () => ({ status: 200 }) }),
  }));
  (BlobUtil.config as jest.Mock).mockReturnValue({ fetch: fetchApk });
  await expect(downloadUpdate(release, jest.fn())).rejects.toThrow(
    'Invalid APK',
  );
  expect(fetchApk).toHaveBeenCalledWith('GET', androidApkUrl(4));
  expect(BlobUtil.fs.unlink).toHaveBeenCalledWith('/cache/pingpong-update.apk');
  expect(updater!.install).not.toHaveBeenCalled();
});
