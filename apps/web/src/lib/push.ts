import * as api from './api';
import { isStandalone } from './pwa';

export const needsHomeScreen = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) && !isStandalone();
export const supportsPush = () =>
  !api.isDesktopApp() &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;
const key = (user: string) => 'pingpong-push:' + user.toLowerCase();
export function wantsPush(user: string) {
  try {
    return (
      supportsPush() &&
      Notification.permission === 'granted' &&
      localStorage.getItem(key(user)) === 'on'
    );
  } catch {
    return false;
  }
}
async function manager() {
  const ready = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Service worker unavailable')), 10000),
    ),
  ]);
  return ready.pushManager;
}
async function register(user: string, allowSubscribe: boolean) {
  const push = await manager();
  let current = await push.getSubscription();
  if (!current) {
    if (!allowSubscribe) return;
    const { publicKey } = await api.authenticated<{ publicKey: string | null }>(
      '/push/key',
    );
    if (!publicKey) throw Error('Push unavailable');
    const bytes = Uint8Array.from(
      atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')),
      (c) => c.charCodeAt(0),
    );
    current = await push.subscribe({
      userVisibleOnly: true,
      applicationServerKey: bytes,
    });
  }
  const muted = Object.entries(
    JSON.parse(localStorage.getItem(`chat-muted:${user}`) ?? '{}'),
  )
    .filter(([, value]) => value)
    .map(([id]) => id);
  if (!allowSubscribe && !wantsPush(user)) return;
  await api.authenticated('/push/register', {
    platform: 'web',
    destination: JSON.stringify(current),
    muted,
  });
}
export function refreshPush(user: string) {
  if (wantsPush(user)) void register(user, false).catch(() => {});
}
export async function togglePush(user: string, enabled: boolean) {
  if (enabled) {
    // iOS requires the permission request to run directly in a tap handler.
    if (
      Notification.permission !== 'granted' &&
      (await Notification.requestPermission()) !== 'granted'
    )
      return false;
    await register(user, true);
    localStorage.setItem(key(user), 'on');
  } else {
    await api.authenticated('/push/remove', {});
    localStorage.removeItem(key(user));
    const push = await manager();
    await (await push.getSubscription())?.unsubscribe();
  }
  return true;
}

export function listenForNotifications(
  user: string,
  open: (id: string) => void,
) {
  const navigate = (recipient: string, id: string) => {
    if (
      recipient?.toLowerCase() === user.toLowerCase() &&
      /^[0-9a-f-]{36}$/i.test(id)
    )
      open(id);
  };
  const handle = (event: MessageEvent) => {
    if (event.data?.kind === 'push-open')
      navigate(event.data.recipient, event.data.conversationId);
  };
  const hash = location.hash.match(/^#push=([a-f0-9-]{36})\/([a-f0-9-]{36})$/i);
  if (hash) {
    history.replaceState(null, '', location.pathname + location.search);
    navigate(hash[1]!, hash[2]!);
  }
  navigator.serviceWorker?.addEventListener('message', handle);
  const stop = api.getDesktopBridge()?.onNotificationClick?.(navigate);
  refreshPush(user);
  return () => {
    navigator.serviceWorker?.removeEventListener('message', handle);
    stop?.();
  };
}
