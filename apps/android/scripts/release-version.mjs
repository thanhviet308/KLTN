import { readFileSync } from 'node:fs';
import { parseAndroidRelease } from '../../../packages/contracts/src/android-release.ts';

// GitHub run numbers keep increasing independently of the display version.
export function nextVersion(previousName, change = 'patch') {
  const index = ['major', 'minor', 'patch'].indexOf(change);
  if (index < 0) throw new Error('Unknown version change');
  if (!previousName) return '1.0.0';
  const parts = previousName.split('.').map(Number);
  parts[index] += 1;
  parts.fill(0, index + 1);
  if (!parts.every(Number.isSafeInteger)) throw new Error('Invalid version');
  return parts.join('.');
}

if (import.meta.main) {
  const previous = process.argv[2]
    ? parseAndroidRelease(JSON.parse(readFileSync(process.argv[2], 'utf8')))
    : null;
  if (process.argv[2] && !previous) throw new Error('Invalid previous release');
  console.log(
    nextVersion(previous?.versionName, process.env.VERSION_CHANGE || 'patch'),
  );
}
