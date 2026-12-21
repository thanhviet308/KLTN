import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { nativePush } from '../../push';
import { Centered } from '../../components/Common';
import { styles } from '../../styles';
import { Chat } from './ChatScreen';
import { ChatHistoryCache } from './chat-history-cache';
import { loadBubble } from './bubbles';

export function BubbleChat({
  recipient,
  conversationId,
}: {
  recipient: string;
  conversationId: string;
}) {
  const [history] = useState(() => new ChatHistoryCache());
  const [data, setData] = useState<Awaited<ReturnType<typeof loadBubble>>>();
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const close = useCallback(() => {
    setData(undefined);
    nativePush?.closeBubble(conversationId);
  }, [conversationId]);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    void loadBubble(recipient, conversationId)
      .then(result => {
        if (cancelled) return;
        if (result) setData(result);
        else close();
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [recipient, conversationId, retry, close]);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.app}>
        {data ? (
          <Chat
            bubble
            conversation={data.conversation}
            user={data.user}
            history={history}
            onBack={close}
            onExpired={close}
          />
        ) : failed ? (
          <View style={styles.centered}>
            <Text style={styles.empty}>Không thể mở cuộc trò chuyện.</Text>
            <Pressable
              accessibilityRole="button"
              style={styles.smallSecondary}
              onPress={() => setRetry(n => n + 1)}
            >
              <Text style={styles.smallSecondaryText}>Thử lại</Text>
            </Pressable>
          </View>
        ) : (
          <Centered label="Đang mở cuộc trò chuyện…" />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
