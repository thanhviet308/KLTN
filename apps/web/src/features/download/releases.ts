import {
  androidApkUrl,
  androidTagUrl,
  publishedApk,
} from '@chat/contracts/android-release';

const repository = 'thanhviet308/KLTN';
export const releasesPage = `https://github.com/${repository}/releases`;
export const portableUrl = `${releasesPage}/download/desktop-latest/PingPong-Portable.exe`;
const api = `https://api.github.com/repos/${repository}`;

export function detectPlatform(userAgent: string, touchPoints = 0) {
  if (/android/i.test(userAgent)) return 'android';
  if (
    /iPhone|iPad|iPod/i.test(userAgent) ||
    (/Macintosh/.test(userAgent) && touchPoints > 1)
  )
    return 'ios';
  if (/Windows NT/i.test(userAgent)) return 'windows';
  return 'web';
}

interface Asset {
  name: string;
  state: string;
  size: number;
  updated_at: string;
}

interface Release {
  body?: string;
  assets: Asset[];
}

export interface Build {
  platform: 'Android' | 'Windows';
  version: string;
  date: string;
  size: number;
}

export function androidBuilds(release: Release) {
  const url = publishedApk(release);
  if (!url) throw new Error('Missing Android release');
  const builds = release.assets
    .flatMap((asset) => {
      const code = Number(
        /^PingPong-([1-9]\d{0,9})\.apk$/.exec(asset.name)?.[1],
      );
      if (
        asset.state !== 'uploaded' ||
        !(asset.size > 0) ||
        !code ||
        code > 2100000000 ||
        !Number.isFinite(Date.parse(asset.updated_at))
      )
        return [];
      // The Android Gradle build uses versionName 1.0.(versionCode - 1).
      return [
        {
          code,
          platform: 'Android' as const,
          version: `1.0.${code - 1}`,
          date: asset.updated_at,
          size: asset.size,
        },
      ];
    })
    .sort((a, b) => b.code - a.code);
  if (!builds.length || androidApkUrl(builds[0].code) !== url)
    throw new Error('Invalid Android release');
  return { url, builds };
}

export function windowsBuild(release: Release) {
  const find = (name: string) =>
    release.assets.find(
      (asset) =>
        asset.name === name &&
        asset.state === 'uploaded' &&
        asset.size > 0 &&
        Number.isFinite(Date.parse(asset.updated_at)),
    );
  const setup = find('PingPong-Setup.exe');
  const portable = find('PingPong-Portable.exe');
  if (!setup || !portable) throw new Error('Missing Windows release');
  return {
    platform: 'Windows' as const,
    size: setup.size,
    date: setup.updated_at,
    portableSize: portable.size,
    version: '',
    commit: /commit `([a-f0-9]{7,40})`/i.exec(release.body ?? '')?.[1],
  };
}

async function readGitHub<T>(
  url: string,
  signal: AbortSignal,
  raw = false,
): Promise<T> {
  const response = await fetch(url, {
    signal,
    referrerPolicy: 'no-referrer',
    headers: raw ? { Accept: 'application/vnd.github.raw+json' } : {},
  });
  if (!response.ok) throw new Error('Cannot load release');
  return response.json();
}

export async function loadAndroid(signal: AbortSignal) {
  return androidBuilds(await readGitHub<Release>(androidTagUrl, signal));
}

export async function loadWindows(signal: AbortSignal) {
  const build = windowsBuild(
    await readGitHub<Release>(`${api}/releases/tags/desktop-latest`, signal),
  );
  // This tag is reused. Read the package at the build commit, not at HEAD.
  if (build.commit) {
    const pkg = await readGitHub<{ version?: string }>(
      `${api}/contents/apps/desktop/package.json?ref=${build.commit}`,
      signal,
      true,
    ).catch(() => null);
    if (pkg?.version && /^\d+\.\d+\.\d+$/.test(pkg.version))
      build.version = pkg.version;
  }
  return build;
}

export function formatSize(bytes: number) {
  return `${Number((bytes / 1048576).toFixed(1)).toLocaleString('vi-VN')} MB`;
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
}
