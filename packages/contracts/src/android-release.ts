const repository = 'thanhviet308/KLTN';
export const androidTagUrl = `https://api.github.com/repos/${repository}/releases/tags/android-latest`;
const downloadRoot = `https://github.com/${repository}/releases/download/android-latest`;
export const androidManifestUrl = `${downloadRoot}/android.json`;

export function androidApkUrl(versionCode: number) {
  return `${downloadRoot}/PingPong-${versionCode}.apk`;
}

// Only link to a completed upload in the expected repository.
export function publishedApk(release: {
  assets?: { name: string; state: string; size: number }[];
}) {
  let newest = 0;
  for (const asset of release.assets ?? []) {
    if (asset.state !== 'uploaded' || asset.size <= 0) continue;
    const match = /^PingPong-([1-9]\d{0,9})\.apk$/.exec(asset.name);
    if (match && Number(match[1]) <= 2100000000)
      newest = Math.max(newest, Number(match[1]));
  }
  return newest ? androidApkUrl(newest) : null;
}

export interface AndroidRelease {
  versionCode: number;
  versionName: string;
  minVersionCode: number;
  notes: string;
  sha256: string;
  size: number;
}

export function parseAndroidRelease(value: unknown): AndroidRelease | null {
  if (!value || typeof value !== 'object') return null;
  const release = value as AndroidRelease;
  const { versionCode, versionName, minVersionCode, notes, sha256, size } =
    release;
  if (
    !Number.isSafeInteger(versionCode) ||
    versionCode < 1 ||
    versionCode > 2100000000 ||
    !Number.isSafeInteger(minVersionCode) ||
    minVersionCode < 1 ||
    minVersionCode > versionCode ||
    typeof versionName !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(versionName) ||
    typeof notes !== 'string' ||
    notes.length > 1500 ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    !Number.isSafeInteger(size) ||
    size < 1
  )
    return null;
  return { versionCode, versionName, minVersionCode, notes, sha256, size };
}
