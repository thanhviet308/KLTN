import { useEffect, useRef } from 'react';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
} from 'react-native';
import * as api from './api';

interface PushAction {
  id: string;
  conversationId: string;
  recipient: string;
  action: 'message' | 'answer' | 'reject' | 'open';
}
interface PushBridge {
  bubbleEnabled(user: string, chat: string): Promise<boolean>;
  setBubble(
    user: string,
    chat: string,
    group: string,
    enabled: boolean,
  ): Promise<boolean>;
  openBubbleSettings(): Promise<boolean>;
  closeBubble(chat: string): void;
  visibleBubble(): Promise<string | null>;
  bind(user: string): Promise<string | null>;
  cancel(id: string): void;
  takeAction(): Promise<PushAction | null>;
  canShowFullScreen(): Promise<boolean>;
  openFullScreenSettings(): Promise<boolean>;
}
export const nativePush = NativeModules.PingPongPush as PushBridge | undefined;

export function useAndroidPush(
  user: string,
  handle: (action: PushAction) => Promise<void>,
) {
  const handler = useRef(handle);
  handler.current = handle;
  useEffect(() => {
    const bridge = nativePush;
    if (!bridge || Platform.OS !== 'android') return;
    const recipient = user.toLowerCase();
    let stopped = false,
      registering = false,
      registered = '',
      retry: ReturnType<typeof setTimeout> | undefined;
    async function open() {
      const action = await bridge!.takeAction();
      if (!stopped && action?.recipient === recipient)
        await handler.current(action);
    }
    async function register(ask: boolean) {
      if (stopped || registering) return;
      registering = true;
      try {
        const token = await bridge!.bind(recipient);
        if (!token || stopped) return;
        if (Number(Platform.Version) >= 33) {
          const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
          const allowed = await PermissionsAndroid.check(permission);
          if (
            !allowed &&
            (!ask ||
              (await PermissionsAndroid.request(permission)) !==
                PermissionsAndroid.RESULTS.GRANTED)
          ) {
            if (registered) {
              await api.authenticated('/push/remove', {});
              registered = '';
            }
            return;
          }
        }
        if (stopped || registered === token) return;
        await api.authenticated('/push/register', {
          platform: 'android',
          destination: token,
        });
        registered = token;
      } catch {
        if (!stopped && !retry)
          retry = setTimeout(() => {
            retry = undefined;
            if (AppState.currentState === 'active') void register(false);
          }, 60000);
      } finally {
        registering = false;
      }
    }
    const resume = () => {
      void open().catch(() => {});
      void register(false);
    };
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') resume();
    });
    const refresh = DeviceEventEmitter.addListener(
      'PingPongTokenChanged',
      () => void register(false),
    );
    void open().catch(() => {});
    void register(true);
    return () => {
      stopped = true;
      clearTimeout(retry);
      sub.remove();
      refresh.remove();
    };
  }, [user]);
}
