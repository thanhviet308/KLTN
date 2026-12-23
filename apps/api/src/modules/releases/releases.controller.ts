import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '../auth/auth.decorators';

const repository = 'https://api.github.com/repos/thanhviet308/KLTN';
const refreshMs = 5 * 60_000;
const staleMs = 24 * 60 * 60_000;
type Platform = 'desktop' | 'android';
type Asset = {
  name: string;
  label?: string | null;
  size: number;
  updated_at: string;
  state: string;
};
type Release = { assets: Asset[]; body?: string; version?: string };
type Cache = {
  value?: Release;
  fetchedAt: number;
  retryAt: number;
  pending?: Promise<void>;
};

async function fetchRelease(
  platform: Platform,
  previous?: Release,
): Promise<Release> {
  const signal = AbortSignal.timeout(4500);
  const response = await fetch(
    `${repository}/releases/tags/${platform}-latest`,
    {
      signal,
    },
  );
  if (!response.ok) throw new Error('Release unavailable');
  const release = (await response.json()) as Release;
  const assets = release.assets
    .filter(
      (a) =>
        a.state === 'uploaded' &&
        Number.isSafeInteger(a.size) &&
        a.size > 0 &&
        Number.isFinite(Date.parse(a.updated_at)),
    )
    .map(({ name, label, state, size, updated_at }) => ({
      name,
      label,
      state,
      size,
      updated_at,
    }));
  const has = (name: string) => assets.some((a) => a.name === name);
  if (platform === 'android') {
    if (!assets.some((a) => /^PingPong-[1-9]\d{0,9}\.apk$/.test(a.name)))
      throw new Error('Missing APK');
    return { assets };
  }
  if (
    !(has('PingPong-Setup.exe') && has('PingPong-Portable.exe')) &&
    !has('PingPong-macOS.dmg')
  )
    throw new Error('Missing desktop installer');
  const body = release.body ?? '';
  const commit = /commit `([a-f0-9]{7,40})`/i.exec(body)?.[1];
  // The package version is immutable at a given commit. Reuse it when the
  // release tag is refreshed without a new build.
  let version = previous?.body === body ? (previous.version ?? '') : '';
  if (commit && !version) {
    // An unavailable package version must not hide a published installer.
    const pkg = await fetch(
      `${repository}/contents/apps/desktop/package.json?ref=${commit}`,
      {
        headers: { Accept: 'application/vnd.github.raw+json' },
        signal,
      },
    )
      .then(async (res) =>
        res.ok ? ((await res.json()) as { version?: string }) : null,
      )
      .catch(() => null);
    if (pkg?.version && /^\d+\.\d+\.\d+$/.test(pkg.version))
      version = pkg.version;
  }
  return { assets, body, version };
}

@Public()
@Controller('releases')
export class ReleasesController {
  private readonly cache: Record<Platform, Cache> = {
    android: { fetchedAt: 0, retryAt: 0 },
    desktop: { fetchedAt: 0, retryAt: 0 },
  };

  @Get('android')
  android() {
    return this.read('android');
  }

  @Get('desktop')
  desktop() {
    return this.read('desktop');
  }

  private async read(platform: Platform) {
    const entry = this.cache[platform];
    if (Date.now() >= entry.retryAt) {
      // Concurrent page loads share the same request, including on cold start.
      entry.pending ??= fetchRelease(platform, entry.value)
        .then((value) => {
          entry.value = value;
          entry.fetchedAt = Date.now();
        })
        .finally(() => {
          entry.retryAt = Date.now() + refreshMs;
          entry.pending = undefined;
        });
      try {
        await entry.pending;
      } catch {
        // Keep the last successful response during upstream outages.
      }
    }
    if (entry.value && Date.now() - entry.fetchedAt < staleMs)
      return entry.value;
    throw new ServiceUnavailableException();
  }
}
