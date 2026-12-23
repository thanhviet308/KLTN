import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseAndroidRelease } from '../../../packages/contracts/src/android-release.ts';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const previous = process.argv[2] ? read(process.argv[2]) : null;
const {
  VERSION_CODE,
  VERSION_NAME,
  CERT_SHA256,
  REQUIRED_UPDATE,
  UPDATE_NOTES,
} = process.env;
const versionCode = Number(VERSION_CODE);
const output = read(
  'apps/android/android/app/build/outputs/apk/release/output-metadata.json',
);
const [apk] = output.elements;
if (
  output.applicationId !== 'com.pingpong.android' ||
  output.elements.length !== 1 ||
  apk.versionCode !== versionCode ||
  apk.versionName !== VERSION_NAME ||
  !/^[a-f0-9]{64}$/.test(CERT_SHA256 ?? '')
) {
  throw new Error('Unexpected APK metadata or signer');
}
if (
  process.argv[2] &&
  (!parseAndroidRelease(previous) ||
    previous.certificate !== CERT_SHA256 ||
    previous.versionCode >= versionCode)
) {
  throw new Error(
    'Invalid previous release, changed signing key or stale build number',
  );
}
const bytes = readFileSync(`PingPong-${versionCode}.apk`);
const release = parseAndroidRelease({
  versionCode,
  versionName: apk.versionName,
  minVersionCode:
    REQUIRED_UPDATE === 'true' ? versionCode : (previous?.minVersionCode ?? 1),
  notes:
    UPDATE_NOTES?.trim() || 'Đã có bản cập nhật mới cho PingPong trên Android.',
  size: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
});
if (!release)
  throw new Error(
    'Invalid release metadata or notes longer than 1500 characters',
  );
writeFileSync(
  'android.json',
  JSON.stringify({ ...release, certificate: CERT_SHA256 }, null, 2),
);
// The tag is reused, so keep a short public description on each APK asset.
const summary = Array.from(UPDATE_NOTES?.trim().replace(/\s+/g, ' ') ?? '');
const label =
  summary.length > 180
    ? summary.slice(0, 179).join('') + '…'
    : summary.join('');
writeFileSync(
  'apk-label.txt',
  `v${release.versionName}${label ? ' · ' + label : ''}`,
);
