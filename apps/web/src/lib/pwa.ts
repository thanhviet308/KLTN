export function isStandalone() {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches
  );
}

export function supportsBadge() {
  return (
    isStandalone() &&
    typeof navigator.setAppBadge === 'function' &&
    typeof navigator.clearAppBadge === 'function' &&
    typeof Notification !== 'undefined' &&
    typeof Notification.requestPermission === 'function'
  );
}

export function badgeEnabled(userId: string) {
  if (!supportsBadge() || Notification.permission !== 'granted') return false;
  try {
    return localStorage.getItem(`pingpong-badge:${userId}`) === 'on';
  } catch {
    return false;
  }
}

export async function syncBadge(count: number) {
  if (!supportsBadge()) return;
  try {
    if (count > 0) await navigator.setAppBadge(count);
    else await navigator.clearAppBadge();
  } catch {
    // The system can revoke badge access while the app is running.
  }
}
