import { NativeModules } from 'react-native';
import BlobUtil from 'react-native-blob-util';
import {
  androidApkUrl,
  androidManifestUrl,
  parseAndroidRelease,
  type AndroidRelease,
} from '@chat/contracts/android-release';

export const updater = (__DEV__ ? undefined : NativeModules.AppUpdate) as
  | {
      versionCode: number;
      versionName: string;
      install(versionCode: number): Promise<'permission' | 'installer'>;
    }
  | undefined;

export async function checkRelease() {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10000);
  try {
    const response = await fetch(androidManifestUrl, {
      headers: { 'Cache-Control': 'no-cache' },
      signal: abort.signal,
    });
    if (!response.ok) return null;
    return parseAndroidRelease(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadUpdate(
  release: AndroidRelease,
  progress: (percent: number) => void,
) {
  const { fs } = BlobUtil;
  const path = `${fs.dirs.CacheDir}/pingpong-update.apk`;
  // Reuse a verified download after returning from Android's permission screen.
  if (await fs.exists(path)) {
    if ((await fs.hash(path, 'sha256')) === release.sha256) return;
    await fs.unlink(path);
  }
  try {
    const response = await BlobUtil.config({
      path,
      overwrite: true,
      timeout: 120000,
    })
      .fetch('GET', androidApkUrl(release.versionCode))
      .progress({ interval: 250 }, received => {
        progress(Math.min(99, Math.floor((received / release.size) * 100)));
      });
    if (
      response.info().status !== 200 ||
      (await fs.hash(path, 'sha256')) !== release.sha256
    ) {
      throw new Error('Invalid APK');
    }
  } catch (error) {
    await fs.unlink(path).catch(() => {});
    throw error;
  }
}
