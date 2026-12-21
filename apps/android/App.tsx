import React, { useCallback, useEffect, useState } from 'react';
import { BackHandler, Pressable, StatusBar, Text, View } from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import * as api from './src/api';
import { Centered } from './src/components/Common';
import { Login } from './src/features/auth/LoginScreen';
import { Chat } from './src/features/chat/ChatScreen';
import {
  ChatHistoryCache,
  isFreshHistory,
} from './src/features/chat/chat-history-cache';
import { Home } from './src/features/home/HomeScreen';
import { usePresence } from './src/presence';
import { styles } from './src/styles';
import { CallProvider } from './src/features/calls/CallProvider';
import { UpdatePrompt } from './src/features/updates/UpdatePrompt';

function App() {
  return (
    <SafeAreaProvider>
      <Root />
      <UpdatePrompt />
    </SafeAreaProvider>
  );
}

function Root() {
  const insets = useSafeAreaInsets();
  const [booting, setBooting] = useState(true);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [user, setUser] = useState<api.User>();
  const userId = user?.id;
  const history = React.useMemo(
    () => (userId ? new ChatHistoryCache() : undefined),
    [userId],
  );
  const preloadHistory = useCallback(
    (next: api.Conversation) => {
      if (!history || isFreshHistory(history.get(next.id), next)) return;
      const cutoff = BigInt(next.membership.clearedAfterSequence ?? '0');
      void history.loadRecent(next.id, cutoff).catch(() => {});
    },
    [history],
  );
  const [conversation, setConversation] = useState<api.Conversation>();
  const [jumpTarget, setJumpTarget] = useState<{
    conversationId: string;
    messageId: string;
    token: number;
  }>();
  const jumpTokenRef = React.useRef(0);
  const expire = useCallback(() => {
    setConversation(undefined);
    setJumpTarget(undefined);
    setUser(undefined);
  }, []);
  const openConversation = useCallback(
    (next: api.Conversation, messageId?: string) => {
      setConversation(next);
      if (messageId) {
        jumpTokenRef.current += 1;
        setJumpTarget({
          conversationId: next.id,
          messageId,
          token: jumpTokenRef.current,
        });
      } else {
        setJumpTarget(undefined);
      }
    },
    [],
  );
  const acceptUser = useCallback((next: api.User) => {
    api.rememberUser(next);
    setUser(next);
  }, []);

  useEffect(() => {
    if (!conversation) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setConversation(undefined);
      setJumpTarget(undefined);
      return true;
    });
    return () => sub.remove();
  }, [conversation]);

  const restoreSeqRef = React.useRef(0);
  const runRestore = useCallback(() => {
    const seq = ++restoreSeqRef.current;
    setBooting(true);
    setRestoreError(null);
    void api
      .restore()
      .then(session => {
        if (restoreSeqRef.current !== seq) return;
        setUser(session?.user);
        setRestoreError(null);
      })
      .catch(error => {
        if (restoreSeqRef.current !== seq) return;
        if (
          error instanceof api.ApiError &&
          (error.status === 401 || error.code === 'SESSION_EXPIRED')
        ) {
          setUser(undefined);
          setRestoreError(null);
          return;
        }
        setRestoreError(
          'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.',
        );
      })
      .finally(() => {
        if (restoreSeqRef.current === seq) setBooting(false);
      });
  }, []);

  const logoutFromRestoreError = useCallback(async () => {
    restoreSeqRef.current += 1;
    setBooting(true);
    try {
      await api.logout();
    } catch {
      /* Local token is cleared in api.logout() finally block. */
    } finally {
      setRestoreError(null);
      setConversation(undefined);
      setJumpTarget(undefined);
      setUser(undefined);
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    runRestore();
    return () => {
      restoreSeqRef.current += 1;
    };
  }, [runRestore]);

  return (
    <View
      style={[
        styles.app,
        !booting && !user && !restoreError && styles.appLogin,
        { paddingTop: insets.top, paddingBottom: insets.bottom },
      ]}
    >
      <StatusBar barStyle="dark-content" />
      {booting ? (
        <Centered label="Đang khôi phục phiên…" />
      ) : !user && restoreError ? (
        <View style={[styles.centered, { paddingHorizontal: 24 }]}>
          <View
            style={[
              styles.emptyCard,
              { width: '100%', maxWidth: 360, marginTop: 0, gap: 10 },
            ]}
          >
            <View style={styles.emptySymbol}>
              <Text style={styles.emptySymbolText}>!</Text>
            </View>
            <Text style={styles.emptyTitle}>Mất kết nối máy chủ</Text>
            <Text style={styles.empty}>{restoreError}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={runRestore}
              style={({ pressed }) => [
                styles.primaryButton,
                { width: '100%', marginTop: 8 },
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.primaryButtonText}>Thử lại</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void logoutFromRestoreError()}
              style={({ pressed }) => [
                styles.smallSecondary,
                { width: '100%', minHeight: 42, alignItems: 'center' },
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.smallSecondaryText}>Đăng xuất</Text>
            </Pressable>
          </View>
        </View>
      ) : !user ? (
        <Login onLogin={setUser} />
      ) : (
        <SignedInShell
          key={user.id}
          conversation={conversation}
          history={history}
          jumpTarget={jumpTarget}
          user={user}
          onBack={() => {
            setConversation(undefined);
            setJumpTarget(undefined);
          }}
          onExpired={expire}
          onOpen={openConversation}
          onPreload={preloadHistory}
          onUser={acceptUser}
        />
      )}
    </View>
  );
}

function SignedInShell({
  conversation,
  history,
  jumpTarget,
  user,
  onBack,
  onExpired,
  onOpen,
  onPreload,
  onUser,
}: {
  conversation?: api.Conversation;
  history?: ChatHistoryCache;
  jumpTarget?: { conversationId: string; messageId: string; token: number };
  user: api.User;
  onBack: () => void;
  onExpired: () => void;
  onOpen: (conversation: api.Conversation, messageId?: string) => void;
  onPreload: (conversation: api.Conversation) => void;
  onUser: (user: api.User) => void;
}) {
  const presence = usePresence(user.id, onExpired);
  const [openBusinessToken, setOpenBusinessToken] = useState(0);
  return (
    <CallProvider user={user} onExpired={onExpired} onOpen={onOpen}>
      <View
        style={[
          styles.page,
          conversation && history ? { display: 'none' } : undefined,
        ]}
      >
        <Home
          active={!conversation}
          activeConversationId={conversation?.id ?? null}
          presence={presence}
          user={user}
          openBusinessToken={openBusinessToken}
          onUser={onUser}
          onOpen={onOpen}
          onPreload={onPreload}
          onExpired={onExpired}
        />
      </View>
      {conversation && history && (
        <Chat
          key={conversation.id}
          conversation={conversation}
          history={history}
          jumpTarget={jumpTarget}
          presence={presence}
          user={user}
          onBack={onBack}
          onOpenBusiness={() => {
            onBack();
            setOpenBusinessToken(v => v + 1);
          }}
          onExpired={onExpired}
        />
      )}
    </CallProvider>
  );
}

export default App;
