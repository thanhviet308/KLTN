import {
  androidApkUrl,
  androidTagUrl,
  publishedApk,
} from '@chat/contracts/android-release';

const repository = 'thanhviet308/KLTN';
export const releasesPage = `https://github.com/${repository}/releases`;
export const portableUrl = `${releasesPage}/download/desktop-latest/PingPong-Portable.exe`;
const macFile = 'PingPong-macOS.dmg';
export const macUrl = `${releasesPage}/download/desktop-latest/${macFile}`;
const api = `https://api.github.com/repos/${repository}`;

export function detectPlatform(userAgent: string, touchPoints = 0) {
  if (/android/i.test(userAgent)) return 'android';
  if (
    /iPhone|iPad|iPod/i.test(userAgent) ||
    (/Macintosh/.test(userAgent) && touchPoints > 1)
  )
    return 'ios';
  if (/Windows NT/i.test(userAgent)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'macos';
  return 'web';
}

interface Asset {
  name: string;
  label?: string | null;
  state: string;
  size: number;
  updated_at: string;
}

interface Release {
  body?: string;
  version?: string;
  assets: Asset[];
}

export interface Build {
  platform: 'Android' | 'Windows' | 'macOS';
  version: string;
  notes?: string;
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
      // Only legacy APKs derive their display version from the build number.
      const label = /^v(\d+\.\d+\.\d+)(?: · (.+))?$/.exec(asset.label ?? '');
      return [
        {
          code,
          platform: 'Android' as const,
          version: label?.[1] ?? `1.0.${code - 1}`,
          notes: label?.[2],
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

export function desktopBuilds(release: Release, version = '') {
  const find = (name: string) =>
    release.assets.find(
      (asset) =>
        asset.name === name &&
        asset.state === 'uploaded' &&
        Number.isSafeInteger(asset.size) &&
        asset.size > 0 &&
        Number.isFinite(Date.parse(asset.updated_at)),
    );
  const setup = find('PingPong-Setup.exe');
  const portable = find('PingPong-Portable.exe');
  const dmg = find(macFile);
  const notes = release.body
    ?.split(/^## Thay đổi[ \t]*\r?$/m)[1]
    ?.split(/^## /m)[0]
    .trim();
  const windows =
    setup && portable
      ? {
          platform: 'Windows' as const,
          size: setup.size,
          date: setup.updated_at,
          portableSize: portable.size,
          version,
          notes,
        }
      : null;
  const macos = dmg
    ? {
        platform: 'macOS' as const,
        size: dmg.size,
        date: dmg.updated_at,
        version,
        notes,
      }
    : null;
  if (!windows && !macos) throw new Error('Missing desktop release');
  return { windows, macos };
}

async function readJson<T>(
  url: string,
  signal: AbortSignal,
  raw = false,
): Promise<T> {
  const response = await fetch(url, {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: raw ? { Accept: 'application/vnd.github.raw+json' } : {},
  });
  if (!response.ok) throw new Error('Cannot load release');
  return response.json();
}

async function readRelease(
  platform: 'android' | 'desktop',
  signal: AbortSignal,
) {
  try {
    const release = await readJson<Release>(
      `/api/v1/releases/${platform}`,
      AbortSignal.any([signal, AbortSignal.timeout(5500)]),
    );
    if (!Array.isArray(release.assets)) throw new Error('Invalid release');
    return release;
  } catch (error) {
    if (signal.aborted) throw error;
    // Also works while the web and API deployments are on different revisions.
    return readJson<Release>(
      platform === 'android'
        ? androidTagUrl
        : `${api}/releases/tags/desktop-latest`,
      signal,
    );
  }
}

export async function loadAndroid(signal: AbortSignal) {
  return androidBuilds(await readRelease('android', signal));
}

export async function loadDesktop(signal: AbortSignal) {
  const release = await readRelease('desktop', signal);
  if (typeof release.version === 'string')
    return desktopBuilds(release, release.version);
  // Both installers use the same package version at the build commit.
  const commit = /commit `([a-f0-9]{7,40})`/i.exec(release.body ?? '')?.[1];
  let version = '';
  if (commit) {
    const pkg = await readJson<{ version?: string }>(
      `${api}/contents/apps/desktop/package.json?ref=${commit}`,
      signal,
      true,
    ).catch(() => null);
    if (pkg?.version && /^\d+\.\d+\.\d+$/.test(pkg.version))
      version = pkg.version;
  }
  return desktopBuilds(release, version);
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
