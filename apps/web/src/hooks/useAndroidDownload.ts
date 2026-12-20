import { useEffect, useState } from 'react';
import { androidTagUrl, publishedApk } from '@chat/contracts/android-release';
import { isDesktopApp } from '../lib/api';

let pending: Promise<string | null> | undefined;
let expires = 0;

function lookup() {
  if (!pending || Date.now() >= expires) {
    expires = Date.now() + 300000;
    pending = fetch(androidTagUrl, { referrerPolicy: 'no-referrer' })
      .then(async (response) =>
        response.ok ? publishedApk(await response.json()) : null,
      )
      .catch(() => null);
  }
  return pending;
}

export function useAndroidDownload() {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (isDesktopApp()) return;
    let active = true;
    void lookup().then((result) => {
      if (active) setUrl(result);
    });
    return () => {
      active = false;
    };
  }, []);
  return {
    url,
    preferAndroid:
      typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent),
  };
}
