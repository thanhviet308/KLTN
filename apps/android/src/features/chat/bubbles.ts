import { useEffect, useState } from 'react';
import { Alert, DeviceEventEmitter, Linking, Platform } from 'react-native';
import * as api from '../../api';
import { nativePush } from '../../push';

// The main window and bubble share AppState. Only the visible chat can send read receipts.
export function useVisibleBubble() {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    if (!nativePush?.visibleBubble) return;
    let fresh = true;
    const subscription = DeviceEventEmitter.addListener(
      'PingPongVisibleBubble',
      id => {
        fresh = false;
        setCurrent(id ?? null);
      },
    );
    void nativePush
      .visibleBubble()
      .then(id => {
        if (fresh) setCurrent(id);
      })
      .catch(() => {});
    return () => {
      fresh = false;
      subscription.remove();
    };
  }, []);
  return current;
}

export function useBubbleOption(
  userId: string,
  conversation: api.Conversation,
  open: boolean,
) {
  const user = userId.toLowerCase();
  const id = conversation.id.toLowerCase();
  const available =
    Platform.OS === 'android' &&
    Number(Platform.Version) >= 30 &&
    conversation.type !== 'self' &&
    !!nativePush?.bubbleEnabled;
  const [enabled, setEnabled] = useState<boolean>();
  useEffect(() => {
    if (!available || !open) return;
    let live = true;
    void nativePush!
      .bubbleEnabled(user, id)
      .then(value => {
        if (live) setEnabled(value);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [available, id, open, user]);

  if (!available || enabled === undefined) return [];
  async function toggle() {
    const group =
      conversation.type === 'group'
        ? conversation.title || 'Nhóm PingPong'
        : '';
    try {
      const allowed = await nativePush!.setBubble(user, id, group, !enabled);
      setEnabled(!enabled);
      if (!enabled) {
        Alert.alert(
          'Bong bóng chat',
          allowed
            ? 'Trong cài đặt Android, cho phép tất cả cuộc trò chuyện tạo bong bóng. PingPong chỉ tạo bong bóng cho những cuộc trò chuyện bạn đã bật khi có tin nhắn mới.'
            : 'Hãy cho phép PingPong gửi thông báo và hiển thị bong bóng trong cài đặt Android.',
          [
            { text: 'Đóng' },
            {
              text: 'Mở cài đặt',
              onPress: () => {
                void nativePush!
                  .openBubbleSettings()
                  .then(ok => {
                    if (!ok) return Linking.openSettings();
                  })
                  .catch(() =>
                    Alert.alert(
                      'Hãy mở Cài đặt → Ứng dụng → PingPong → Thông báo.',
                    ),
                  );
              },
            },
          ],
        );
      }
    } catch {
      Alert.alert(
        'Chưa thể thay đổi bong bóng chat',
        'Kiểm tra phiên đăng nhập và thử lại.',
      );
    }
  }
  return [
    {
      icon: '◉',
      label: enabled ? 'Tắt bong bóng chat' : 'Bật bong bóng chat',
      active: false,
      act: () => void toggle(),
    },
  ];
}

export async function loadBubble(recipient: string, conversationId: string) {
  const matches = (user?: api.User) => user?.id.toLowerCase() === recipient;
  if (
    !recipient ||
    !conversationId ||
    !(await nativePush?.bubbleEnabled(recipient, conversationId))
  )
    return;
  const user = api.user() ?? (await api.restore())?.user;
  if (!user || !matches(user)) return;
  const { conversation } = await api.authenticated<{
    conversation: api.Conversation;
  }>('/conversations/' + conversationId);
  if (
    conversation.id.toLowerCase() !== conversationId ||
    conversation.type === 'self' ||
    !matches(api.user()) ||
    !(await nativePush?.bubbleEnabled(recipient, conversationId))
  )
    return;
  return { user, conversation };
}
