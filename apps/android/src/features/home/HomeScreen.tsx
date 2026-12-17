import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import * as api from '../../api';
import { Avatar, Brand } from '../../components/Common';
import { NavIcon, UiGlyph } from '../../components/Icons';
import { type Peer, type Presence } from '../../presence';
import { acquireChatSocket } from '../../realtime';
import { styles } from '../../styles';
import { AccountScreen } from './AccountScreen';
import { AutoReplyModal } from './AutoReplyModal';
import { ConversationList } from './ConversationList';
import { PeopleScreen } from './PeopleScreen';
import { SearchPeopleScreen } from './SearchPeopleScreen';

type MainTab = 'chats' | 'people' | 'search' | 'account';
type PeopleSection = 'friends' | 'incoming' | 'outgoing';
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export interface NoticePayload {
  title?: string;
  body?: string;
  actorId?: string;
  actorName?: string;
  actorAvatarUrl?: string | null;
  requesterId?: string;
  userId?: string;
  requestId?: string;
  callerId?: string;
  senderId?: string;
  conversationId?: string;
  callId?: string;
  messageId?: string;
  reportId?: string;
  kind?: string;
}

export interface NoticeItem {
  id: string;
  userId?: string;
  type: string;
  payload?: NoticePayload | null;
  deduplicationKey?: string | null;
  readAt?: string | null;
  createdAt: string;
  actor?: Peer | null;
  // Legacy top-level fallbacks.
  title?: string;
  body?: string;
  data?: {
    actorId?: string;
    actorName?: string;
    actorAvatarUrl?: string | null;
    conversationId?: string;
    senderId?: string;
    messageId?: string;
  } | null;
}

export interface ResolvedNoticeView {
  actorId: string;
  actorName: string;
  actorAvatarUrl?: string | null;
  text: string;
  conversationId?: string;
  messageId?: string;
}

export function resolveNoticeView(item: NoticeItem): ResolvedNoticeView {
  const payload = item.payload ?? undefined;
  const legacyData = item.data ?? undefined;
  const actorId =
    item.actor?.id ||
    payload?.actorId ||
    payload?.requesterId ||
    payload?.userId ||
    payload?.callerId ||
    payload?.senderId ||
    legacyData?.actorId ||
    legacyData?.senderId ||
    item.id;
  const actorName =
    item.actor?.displayName?.trim() ||
    payload?.actorName?.trim() ||
    legacyData?.actorName?.trim() ||
    '';
  const actorAvatarUrl =
    item.actor?.avatarUrl ??
    payload?.actorAvatarUrl ??
    legacyData?.actorAvatarUrl;
  const conversationId = payload?.conversationId ?? legacyData?.conversationId;
  const messageId = payload?.messageId ?? legacyData?.messageId;
  const rawTitle = (
    payload?.body ??
    payload?.title ??
    item.body ??
    item.title ??
    ''
  ).trim();
  const explicitBody = (payload?.body ?? item.body ?? '').trim();

  const stripLeadingActor = (value: string) => {
    for (const candidate of [
      actorName,
      payload?.actorName?.trim(),
      legacyData?.actorName?.trim(),
    ]) {
      if (candidate && value.startsWith(`${candidate} `)) {
        return value.slice(candidate.length + 1);
      }
    }
    return value;
  };

  let text: string;
  switch (item.type) {
    case 'friend_request':
      text = actorName
        ? 'đã gửi cho bạn lời mời kết bạn'
        : rawTitle || 'Bạn có lời mời kết bạn mới';
      break;
    case 'friend_accepted':
      text = actorName
        ? 'đã chấp nhận lời mời kết bạn của bạn'
        : rawTitle || 'Lời mời kết bạn đã được chấp nhận';
      break;
    case 'call':
      text = actorName
        ? rawTitle.toLowerCase().includes('video')
          ? 'đã gọi video nhỡ cho bạn'
          : 'đã gọi thoại nhỡ cho bạn'
        : rawTitle || 'Bạn có cuộc gọi nhỡ';
      break;
    case 'message':
      text = explicitBody
        ? stripLeadingActor(explicitBody)
        : actorName
          ? 'đã nhắc đến bạn trong một cuộc trò chuyện'
          : rawTitle || 'Bạn được nhắc đến trong một nhóm';
      break;
    case 'ai_completed':
    case 'ai_failed':
      text = stripLeadingActor(rawTitle) || 'Trợ lý AI đã cập nhật tiến trình.';
      break;
    default:
      text = stripLeadingActor(rawTitle) || 'Thông báo mới';
      break;
  }

  return {
    actorId,
    actorName,
    actorAvatarUrl,
    text,
    conversationId,
    messageId,
  };
}

interface NoticePage {
  items: NoticeItem[];
  nextCursor: string | null;
  unreadCount: number;
}

interface SessionDevice {
  id: string;
  deviceName?: string | null;
  userAgent?: string | null;
  ipAddress?: string | null;
  createdAt: string;
  lastUsedAt?: string | null;
  current?: boolean;
}

function relativeNoticeTime(createdAt: string) {
  const ms = Date.now() - Date.parse(createdAt);
  if (!Number.isFinite(ms) || ms < 60000) return 'Vừa xong';
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return `${Math.floor(hours / 24)} ngày trước`;
}

function formatSessionName(raw?: string | null) {
  const cleaned = (raw ?? '').trim();
  if (/PingPongDesktop\//i.test(cleaned)) {
    return 'PingPong Desktop · Windows';
  }
  if (cleaned === 'Trình duyệt · iOS') {
    return 'Trình duyệt di động · iPhone (iOS)';
  }
  if (cleaned === 'Trình duyệt · Android') {
    return 'Trình duyệt di động · Android';
  }
  return cleaned || 'Thiết bị PingPong';
}

function formatSessionLoginDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} · ${dd}/${mo}/${d.getFullYear()}`;
}

export function Home({
  active = true,
  activeConversationId = null,
  presence,
  user,
  openBusinessToken,
  onUser,
  onOpen,
  onPreload,
  onExpired,
}: {
  active?: boolean;
  activeConversationId?: string | null;
  presence: Record<string, Presence>;
  user: api.User;
  openBusinessToken?: number;
  onUser: (user: api.User) => void;
  onOpen: (conversation: api.Conversation, messageId?: string) => void;
  onPreload: (conversation: api.Conversation) => void;
  onExpired: () => void;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const sheetBottomPadding = Math.max(insets.bottom, 16) + 12;
  const [tab, setTab] = useState<MainTab>('chats');
  const [peopleNav, setPeopleNav] = useState<{
    section: PeopleSection;
    seq: number;
  }>({ section: 'friends', seq: 0 });
  const openPeopleSection = useCallback((section: PeopleSection) => {
    setPeopleNav(prev => ({ section, seq: prev.seq + 1 }));
    setTab('people');
  }, []);
  const [unreadCount, setUnreadCount] = useState(0);
  const [incomingCount, setIncomingCount] = useState(0);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [autoReplyOpen, setAutoReplyOpen] = useState(false);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [businessSignal, setBusinessSignal] = useState<{
    seq: number;
    orderCode?: string;
  }>({ seq: 0 });
  const isProBusiness = Boolean(user.isBusiness || user.businessTier === 'pro');
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [sessions, setSessions] = useState<SessionDevice[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(
    null,
  );
  const [revokingAllSessions, setRevokingAllSessions] = useState(false);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [notices, setNotices] = useState<NoticeItem[]>([]);
  const [noticeCount, setNoticeCount] = useState(0);
  const [noticeFilterUnread, setNoticeFilterUnread] = useState(false);
  const [noticesLoading, setNoticesLoading] = useState(false);

  const userRef = useRef(user);
  userRef.current = user;
  const onUserRef = useRef(onUser);
  onUserRef.current = onUser;
  const mountedRef = useRef(true);
  const accountSubpageRef = useRef(false);
  const handleAccountSubpageChange = useCallback((inSubpage: boolean) => {
    accountSubpageRef.current = inSubpage;
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const refreshProfile = () => {
      void api
        .me()
        .then(fresh => {
          if (alive) onUserRef.current(fresh);
        })
        .catch(next => {
          if (alive && next instanceof api.ApiError && next.status === 401)
            onExpired();
        });
    };
    const timer = setTimeout(refreshProfile, 500);
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') refreshProfile();
    }, 60000);
    const appStateSub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshProfile();
        setBusinessSignal(prev => ({ seq: prev.seq + 1 }));
      }
    });
    const socket = acquireChatSocket(onExpired);
    const offBusiness = socket.on(
      'account:business-updated',
      (event?: {
        userId?: string;
        tier?: 'lite' | 'pro' | null;
        isBusiness?: boolean;
        orderCode?: string;
      }) => {
        if (!alive || !event) return;
        if (
          typeof event.userId === 'string' &&
          event.userId.toLowerCase() !== userRef.current.id.toLowerCase()
        ) {
          return;
        }
        if (event.tier !== undefined) {
          const nextTier = event.tier ?? undefined;
          const nextPro = event.tier === 'pro';
          const cur = userRef.current;
          if (cur.isBusiness !== nextPro || cur.businessTier !== nextTier) {
            onUserRef.current({
              ...cur,
              isBusiness: nextPro,
              businessTier: nextTier,
            });
          }
        }
        setBusinessSignal(prev => ({
          seq: prev.seq + 1,
          orderCode: event.orderCode,
        }));
        refreshProfile();
      },
    );
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(interval);
      appStateSub.remove();
      offBusiness();
      socket.release();
    };
  }, [onExpired, user.id]);

  useEffect(() => {
    if (!openBusinessToken) return;
    setTab('account');
  }, [openBusinessToken]);

  useEffect(() => {
    if (!isProBusiness) {
      setAutoReplyEnabled(false);
      setAutoReplyOpen(false);
      return;
    }
    let alive = true;
    const delayTimer = setTimeout(() => {
      void api
        .authenticated<{ autoReply: { enabled: boolean } }>(
          '/business/auto-reply',
        )
        .then(res => {
          if (alive) setAutoReplyEnabled(Boolean(res.autoReply?.enabled));
        })
        .catch(next => {
          if (alive && next instanceof api.ApiError && next.status === 401) {
            onExpired();
          }
        });
    }, 400);
    return () => {
      alive = false;
      clearTimeout(delayTimer);
    };
  }, [user.id, isProBusiness, onExpired]);

  const loadCountsAndNotices = useCallback(async () => {
    try {
      const [incomingPage, noticePage] = await Promise.all([
        api
          .authenticated<api.Page<{ id: string }>>(
            '/friend-requests?direction=incoming&limit=20',
          )
          .catch(() => ({ items: [], nextCursor: null })),
        api
          .authenticated<NoticePage>('/notifications?limit=20')
          .catch(() => ({ items: [], nextCursor: null, unreadCount: 0 })),
      ]);
      setIncomingCount(incomingPage.items.length);
      setNotices(noticePage.items);
      setNoticeCount(noticePage.unreadCount ?? 0);
    } catch {
      /* Background polling ignores transient errors. */
    }
  }, []);

  useEffect(() => {
    if (!active || tab === 'chats') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tab === 'account' && accountSubpageRef.current) {
        return false;
      }
      setTab('chats');
      return true;
    });
    return () => sub.remove();
  }, [active, tab]);

  useEffect(() => {
    if (!active) return;
    const initialTimer = setTimeout(() => void loadCountsAndNotices(), 350);
    const timer = setInterval(() => void loadCountsAndNotices(), 20000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(timer);
    };
  }, [active, loadCountsAndNotices, user.id]);

  async function openNotifications() {
    setNoticesOpen(true);
    setNoticesLoading(true);
    try {
      const page = await api.authenticated<NoticePage>(
        '/notifications?limit=20',
      );
      setNotices(page.items);
      setNoticeCount(page.unreadCount ?? 0);
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
    } finally {
      setNoticesLoading(false);
    }
  }

  async function markNoticeRead(id?: string) {
    const nowIso = new Date().toISOString();
    setNotices(prev =>
      prev.map(item =>
        !id || item.id === id
          ? { ...item, readAt: item.readAt ?? nowIso }
          : item,
      ),
    );
    setNoticeCount(prev => (id ? Math.max(0, prev - 1) : 0));
    try {
      await api.authenticated(
        `/notifications/${id ? `${id}/read` : 'read-all'}`,
        undefined,
        'PATCH',
      );
    } catch {
      void loadCountsAndNotices();
    }
  }

  async function openSessions() {
    setAccountMenuOpen(false);
    setConfirmRevokeAll(false);
    setSessionsOpen(true);
    setSessionsLoading(true);
    try {
      const res = await api.authenticated<{ items: SessionDevice[] }>(
        '/auth/sessions',
      );
      setSessions(res.items ?? []);
    } catch {
      setSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }

  async function revokeSession(sessionId: string) {
    if (revokingSessionId || revokingAllSessions) return;
    setRevokingSessionId(sessionId);
    try {
      await api.authenticated(
        `/auth/sessions/${sessionId}`,
        undefined,
        'DELETE',
      );
      setSessions(prev => prev.filter(s => s.id !== sessionId));
    } catch {
      /* Ignore */
    } finally {
      setRevokingSessionId(null);
    }
  }

  async function revokeOtherSessions() {
    if (revokingAllSessions || revokingSessionId) return;
    setRevokingAllSessions(true);
    try {
      await api.authenticated('/auth/sessions', undefined, 'DELETE');
      setConfirmRevokeAll(false);
      setSessions(prev => prev.filter(s => s.current));
    } catch {
      /* Ignore */
    } finally {
      setRevokingAllSessions(false);
    }
  }

  async function logout() {
    setAccountMenuOpen(false);
    try {
      await api.logout();
    } catch {
      // The local secure token is cleared even if revocation cannot reach API.
    } finally {
      onExpired();
    }
  }

  const isFriendsTab = tab === 'people' || tab === 'search';
  const visibleNotices = noticeFilterUnread
    ? notices.filter(n => !n.readAt)
    : notices;

  return (
    <View style={styles.home}>
      <View style={styles.webHeader}>
        <View style={styles.webHeaderTopRow}>
          <Brand />
          <View style={styles.webHeaderActions}>
            <Pressable
              accessibilityLabel={`Thông báo, ${noticeCount} chưa đọc`}
              accessibilityRole="button"
              onPress={() => void openNotifications()}
              style={({ pressed }) => [
                styles.notificationBellBtn,
                pressed && styles.pressed,
              ]}
            >
              <UiGlyph name="bell" color="#533a28" size={19} />
              {noticeCount > 0 && (
                <View style={styles.notificationBadge}>
                  <Text style={styles.notificationBadgeText}>
                    {noticeCount > 99 ? '99+' : noticeCount}
                  </Text>
                </View>
              )}
            </Pressable>
            <Pressable
              accessibilityLabel={`Tài khoản của ${user.displayName}`}
              accessibilityRole="button"
              onPress={() => setAccountMenuOpen(true)}
              style={({ pressed }) => [
                styles.accountToggleBtn,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.accountAvatarRing}>
                <Avatar peer={user} size={36} />
              </View>
              <View style={styles.accountChevronBadge}>
                <UiGlyph name="chevronDown" color="#5d4736" size={11} />
              </View>
            </Pressable>
          </View>
        </View>
        <View style={styles.webHeaderNavRow}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'chats' }}
            onPress={() => setTab('chats')}
            style={[
              styles.webHeaderNavBtn,
              tab === 'chats' && styles.webHeaderNavBtnActive,
            ]}
          >
            <NavIcon
              name="chats"
              color={tab === 'chats' ? '#a64d25' : '#81664e'}
              size={17}
            />
            <Text
              style={[
                styles.webHeaderNavText,
                tab === 'chats' && styles.webHeaderNavTextActive,
              ]}
            >
              Đoạn chat
            </Text>
            {unreadCount > 0 && (
              <View style={styles.webHeaderNavBadge}>
                <Text style={styles.webHeaderNavBadgeText}>
                  {unreadCount > 99 ? '99+' : unreadCount}
                </Text>
              </View>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: isFriendsTab }}
            onPress={() => setTab('people')}
            style={[
              styles.webHeaderNavBtn,
              isFriendsTab && styles.webHeaderNavBtnActive,
            ]}
          >
            <NavIcon
              name="people"
              color={isFriendsTab ? '#a64d25' : '#81664e'}
              size={17}
            />
            <Text
              style={[
                styles.webHeaderNavText,
                isFriendsTab && styles.webHeaderNavTextActive,
              ]}
            >
              Bạn bè
            </Text>
            {incomingCount > 0 && (
              <View style={styles.webHeaderNavBadge}>
                <Text style={styles.webHeaderNavBadgeText}>
                  {incomingCount > 99 ? '99+' : incomingCount}
                </Text>
              </View>
            )}
          </Pressable>
        </View>
      </View>

      <View style={styles.webHomeLayout}>
        <View style={styles.webHomeMainCard}>
          <View
            style={{
              flex: 1,
              display: tab === 'chats' ? 'flex' : 'none',
            }}
          >
            <ConversationList
              active={active && tab === 'chats'}
              activeConversationId={activeConversationId}
              user={user}
              onOpen={onOpen}
              onPreload={onPreload}
              onExpired={onExpired}
              onUnreadCount={setUnreadCount}
              presence={presence}
              onOpenAutoReply={
                isProBusiness ? () => setAutoReplyOpen(true) : undefined
              }
              autoReplyEnabled={autoReplyEnabled}
            />
          </View>
          {tab === 'people' && (
            <PeopleScreen
              incomingCount={incomingCount}
              onIncomingCount={setIncomingCount}
              onExpired={onExpired}
              onOpen={onOpen}
              onSearch={() => setTab('search')}
              presence={presence}
              requestedSection={peopleNav.section}
              requestedSectionSeq={peopleNav.seq}
            />
          )}
          {tab === 'search' && (
            <SearchPeopleScreen
              incomingCount={incomingCount}
              onExpired={onExpired}
              onOpen={onOpen}
              onSwitchSection={section => {
                if (section !== 'search') openPeopleSection(section);
              }}
              onGoRequests={() => openPeopleSection('incoming')}
            />
          )}
          {tab === 'account' && (
            <AccountScreen
              active={active}
              user={user}
              onExpired={onExpired}
              onLogout={logout}
              onUser={onUser}
              onOpenSessions={() => void openSessions()}
              onSubpageChange={handleAccountSubpageChange}
              autoReplyEnabled={autoReplyEnabled}
              businessSignal={businessSignal}
              openBusinessToken={openBusinessToken}
              onOpenAutoReply={
                isProBusiness ? () => setAutoReplyOpen(true) : undefined
              }
            />
          )}
        </View>
      </View>

      <Modal
        animationType="fade"
        transparent
        visible={accountMenuOpen}
        onRequestClose={() => setAccountMenuOpen(false)}
      >
        <Pressable
          style={[
            styles.accountMenuBackdrop,
            { paddingTop: Math.max(insets.top, 12) + 46 },
          ]}
          onPress={() => setAccountMenuOpen(false)}
        >
          <Pressable style={styles.accountDropdownMenu} onPress={() => {}}>
            <Text numberOfLines={1} style={styles.accountDropdownName}>
              {user.displayName}
            </Text>
            {isProBusiness && (
              <Pressable
                onPress={() => {
                  setAccountMenuOpen(false);
                  setAutoReplyOpen(true);
                }}
                style={({ pressed }) => [
                  styles.accountDropdownItem,
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  },
                  pressed && styles.accountDropdownItemPressed,
                ]}
              >
                <Text style={styles.accountDropdownItemText}>
                  Phản hồi tự động
                </Text>
                {autoReplyEnabled && (
                  <View
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 1,
                      borderRadius: 999,
                      backgroundColor: '#e6f5ec',
                      borderWidth: 1,
                      borderColor: '#a8dcbe',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: '#16653b',
                      }}
                    >
                      Bật
                    </Text>
                  </View>
                )}
              </Pressable>
            )}
            <Pressable
              onPress={() => void openSessions()}
              style={({ pressed }) => [
                styles.accountDropdownItem,
                pressed && styles.accountDropdownItemPressed,
              ]}
            >
              <Text style={styles.accountDropdownItemText}>
                Thiết bị đăng nhập
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setAccountMenuOpen(false);
                setTab('account');
              }}
              style={({ pressed }) => [
                styles.accountDropdownItem,
                pressed && styles.accountDropdownItemPressed,
              ]}
            >
              <Text style={styles.accountDropdownItemText}>
                Tài khoản của tôi
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void logout()}
              style={({ pressed }) => [
                styles.accountDropdownItem,
                pressed && styles.accountDropdownItemPressed,
              ]}
            >
              <Text
                style={[
                  styles.accountDropdownItemText,
                  { color: '#a13d34', fontWeight: '700' },
                ]}
              >
                Đăng xuất
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        animationType="fade"
        transparent
        visible={noticesOpen}
        onRequestClose={() => setNoticesOpen(false)}
      >
        <Pressable
          style={styles.sheetBackdrop}
          onPress={() => setNoticesOpen(false)}
        >
          <Pressable
            style={[
              styles.notificationModalCard,
              { paddingBottom: sheetBottomPadding },
            ]}
            onPress={() => {}}
          >
            <View style={styles.notificationHeader}>
              <View>
                <Text style={styles.notificationTitle}>Thông báo</Text>
                <Text style={styles.notificationSubtitle}>
                  {noticeCount} thông báo chưa đọc
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Đóng thông báo"
                onPress={() => setNoticesOpen(false)}
                style={styles.noteCloseBtn}
              >
                <UiGlyph name="close" color="#5d493f" size={16} />
              </Pressable>
            </View>
            <View style={styles.notificationToolbar}>
              <Pressable
                onPress={() => setNoticeFilterUnread(false)}
                style={[
                  styles.notificationFilterBtn,
                  !noticeFilterUnread && styles.notificationFilterBtnActive,
                ]}
              >
                <Text
                  style={[
                    styles.notificationFilterText,
                    !noticeFilterUnread && styles.notificationFilterTextActive,
                  ]}
                >
                  Tất cả
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setNoticeFilterUnread(true)}
                style={[
                  styles.notificationFilterBtn,
                  noticeFilterUnread && styles.notificationFilterBtnActive,
                ]}
              >
                <Text
                  style={[
                    styles.notificationFilterText,
                    noticeFilterUnread && styles.notificationFilterTextActive,
                  ]}
                >
                  Chưa đọc
                </Text>
              </Pressable>
              <Pressable
                disabled={!noticeCount}
                onPress={() => void markNoticeRead()}
                style={[
                  styles.notificationReadAllBtn,
                  !noticeCount && styles.disabled,
                ]}
              >
                <Text style={styles.notificationReadAllText}>Đọc tất cả</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.notificationList}>
              {noticesLoading && !visibleNotices.length ? (
                <ActivityIndicator
                  color="#b75020"
                  style={{ marginVertical: 24 }}
                />
              ) : !visibleNotices.length ? (
                <View style={styles.emptyInline}>
                  <Text style={styles.emptyTitle}>
                    {noticeFilterUnread
                      ? 'Bạn đã đọc hết thông báo'
                      : 'Chưa có thông báo'}
                  </Text>
                  <Text style={styles.empty}>
                    Lời mời kết bạn, cuộc gọi nhỡ và kết quả AI sẽ xuất hiện ở
                    đây.
                  </Text>
                </View>
              ) : (
                visibleNotices.map(item => {
                  const view = resolveNoticeView(item);
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => {
                        if (!item.readAt) void markNoticeRead(item.id);
                        setNoticesOpen(false);
                        if (item.type === 'friend_request') {
                          openPeopleSection('incoming');
                        } else if (item.type === 'friend_accepted') {
                          openPeopleSection('friends');
                        } else if (view.conversationId) {
                          setTab('chats');
                          void api
                            .authenticated<{ conversation: api.Conversation }>(
                              `/conversations/${view.conversationId}`,
                            )
                            .then(res => {
                              if (mountedRef.current && res.conversation) {
                                onOpen(res.conversation, view.messageId);
                              }
                            })
                            .catch(next => {
                              if (
                                mountedRef.current &&
                                next instanceof api.ApiError &&
                                next.status === 401
                              ) {
                                onExpired();
                              }
                            });
                        } else {
                          setTab('chats');
                        }
                      }}
                      style={[
                        styles.notificationItem,
                        !item.readAt && styles.notificationItemUnread,
                      ]}
                    >
                      <Avatar
                        peer={{
                          id: view.actorId,
                          displayName: view.actorName || 'PingPong',
                          avatarUrl: view.actorAvatarUrl,
                        }}
                        size={40}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.notificationBodyText}>
                          {view.actorName ? (
                            <Text style={{ fontWeight: '700' }}>
                              {view.actorName}{' '}
                            </Text>
                          ) : null}
                          {view.text}
                        </Text>
                        <Text style={styles.notificationTimeText}>
                          {relativeNoticeTime(item.createdAt)}
                        </Text>
                      </View>
                      {!item.readAt && <View style={styles.notificationDot} />}
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        animationType="fade"
        transparent
        visible={sessionsOpen}
        onRequestClose={() => setSessionsOpen(false)}
      >
        <Pressable
          style={styles.sheetBackdrop}
          onPress={() => setSessionsOpen(false)}
        >
          <Pressable
            style={[
              styles.notificationModalCard,
              { paddingBottom: sheetBottomPadding },
            ]}
            onPress={() => {}}
          >
            <View style={styles.notificationHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.notificationTitle}>
                  Thiết bị đang đăng nhập
                </Text>
                <Text style={styles.notificationSubtitle}>
                  Kiểm soát các thiết bị đang truy cập tài khoản của bạn
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Đóng thiết bị đăng nhập"
                onPress={() => setSessionsOpen(false)}
                style={styles.noteCloseBtn}
              >
                <UiGlyph name="close" color="#5d493f" size={16} />
              </Pressable>
            </View>
            <ScrollView
              style={styles.notificationList}
              contentContainerStyle={sessionModalStyles.body}
            >
              {sessionsLoading ? (
                <ActivityIndicator
                  color="#b75020"
                  style={{ marginVertical: 28 }}
                />
              ) : (
                (() => {
                  const currentItem = sessions.find(s => s.current) ?? {
                    id: 'current-fallback',
                    deviceName: 'PingPong Android',
                    createdAt: new Date().toISOString(),
                    current: true,
                  };
                  const otherItems = sessions.filter(s => !s.current);
                  return (
                    <>
                      <View style={sessionModalStyles.section}>
                        <Text style={sessionModalStyles.sectionLabel}>
                          THIẾT BỊ NÀY
                        </Text>
                        <View
                          style={[
                            sessionModalStyles.card,
                            sessionModalStyles.cardCurrent,
                          ]}
                        >
                          <View
                            style={[
                              sessionModalStyles.iconBox,
                              sessionModalStyles.iconBoxCurrent,
                            ]}
                          >
                            <Text style={sessionModalStyles.iconGlyphCurrent}>
                              📱
                            </Text>
                          </View>
                          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                            <View style={sessionModalStyles.titleRow}>
                              <Text style={sessionModalStyles.deviceTitle}>
                                {formatSessionName(
                                  currentItem.deviceName ||
                                    currentItem.userAgent,
                                )}
                              </Text>
                              <View style={sessionModalStyles.livePill}>
                                <View style={sessionModalStyles.liveDot} />
                                <Text style={sessionModalStyles.livePillText}>
                                  Đang sử dụng
                                </Text>
                              </View>
                            </View>
                            <Text style={sessionModalStyles.metaText}>
                              Đăng nhập{' '}
                              {formatSessionLoginDate(currentItem.createdAt)}
                            </Text>
                          </View>
                        </View>
                      </View>

                      <View style={sessionModalStyles.section}>
                        <View style={sessionModalStyles.sectionHeadRow}>
                          <Text style={sessionModalStyles.sectionLabel}>
                            THIẾT BỊ ĐÃ ĐĂNG NHẬP KHÁC ({otherItems.length})
                          </Text>
                          {otherItems.length > 0 && !confirmRevokeAll && (
                            <Pressable
                              disabled={
                                revokingAllSessions ||
                                Boolean(revokingSessionId)
                              }
                              onPress={() => setConfirmRevokeAll(true)}
                              style={sessionModalStyles.revokeAllPill}
                            >
                              <Text
                                style={sessionModalStyles.revokeAllPillText}
                              >
                                Đăng xuất tất cả
                              </Text>
                            </Pressable>
                          )}
                        </View>

                        {confirmRevokeAll && otherItems.length > 0 && (
                          <View style={sessionModalStyles.confirmBox}>
                            <Text style={sessionModalStyles.confirmTitle}>
                              Đăng xuất khỏi tất cả {otherItems.length} thiết bị
                              khác?
                            </Text>
                            <Text style={sessionModalStyles.confirmDesc}>
                              Mọi trình duyệt và điện thoại khác sẽ bị ngắt kết
                              nối ngay lập tức. Điện thoại hiện tại của bạn vẫn
                              giữ nguyên đăng nhập.
                            </Text>
                            <View style={sessionModalStyles.confirmActions}>
                              <Pressable
                                disabled={revokingAllSessions}
                                onPress={() => void revokeOtherSessions()}
                                style={sessionModalStyles.confirmDangerBtn}
                              >
                                <Text
                                  style={sessionModalStyles.confirmDangerText}
                                >
                                  {revokingAllSessions
                                    ? 'Đang thu hồi…'
                                    : 'Xác nhận đăng xuất tất cả'}
                                </Text>
                              </Pressable>
                              <Pressable
                                disabled={revokingAllSessions}
                                onPress={() => setConfirmRevokeAll(false)}
                                style={sessionModalStyles.confirmCancelBtn}
                              >
                                <Text
                                  style={sessionModalStyles.confirmCancelText}
                                >
                                  Hủy
                                </Text>
                              </Pressable>
                            </View>
                          </View>
                        )}

                        {otherItems.length === 0 ? (
                          <View style={sessionModalStyles.safeEmptyCard}>
                            <Text style={sessionModalStyles.safeEmptyTitle}>
                              ✓ Chỉ có thiết bị này đang đăng nhập
                            </Text>
                            <Text style={sessionModalStyles.safeEmptyDesc}>
                              Tài khoản của bạn hiện không mở trên bất kỳ trình
                              duyệt hay điện thoại nào khác.
                            </Text>
                          </View>
                        ) : (
                          otherItems.map(s => {
                            const label = formatSessionName(
                              s.deviceName || s.userAgent,
                            );
                            const isMobile = /iphone|ipad|ios|android/i.test(
                              label,
                            );
                            const isRevoking = revokingSessionId === s.id;
                            return (
                              <View key={s.id} style={sessionModalStyles.card}>
                                <View style={sessionModalStyles.iconBox}>
                                  <Text style={sessionModalStyles.iconGlyph}>
                                    {isMobile ? '📱' : '💻'}
                                  </Text>
                                </View>
                                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                                  <Text style={sessionModalStyles.deviceTitle}>
                                    {label}
                                  </Text>
                                  <Text style={sessionModalStyles.metaText}>
                                    Hoạt động{' '}
                                    {relativeNoticeTime(
                                      s.lastUsedAt ?? s.createdAt,
                                    )}{' '}
                                    · {formatSessionLoginDate(s.createdAt)}
                                  </Text>
                                </View>
                                <Pressable
                                  disabled={isRevoking || revokingAllSessions}
                                  onPress={() => void revokeSession(s.id)}
                                  style={sessionModalStyles.revokeBtn}
                                >
                                  <Text
                                    style={sessionModalStyles.revokeBtnText}
                                  >
                                    {isRevoking ? 'Đang gỡ…' : 'Đăng xuất'}
                                  </Text>
                                </Pressable>
                              </View>
                            );
                          })
                        )}
                      </View>
                    </>
                  );
                })()
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      <AutoReplyModal
        visible={autoReplyOpen && isProBusiness}
        onClose={() => setAutoReplyOpen(false)}
        onExpired={onExpired}
        onStatusChange={setAutoReplyEnabled}
      />
    </View>
  );
}

const sessionModalStyles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 20,
    gap: 16,
  },
  section: {
    gap: 8,
  },
  sectionHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
    color: '#856f5d',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#e6d9c9',
    backgroundColor: '#ffffff',
  },
  cardCurrent: {
    backgroundColor: '#eff8f3',
    borderColor: '#bfe0cd',
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e6d6c3',
    backgroundColor: '#f7efe5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxCurrent: {
    backgroundColor: '#dff2e7',
    borderColor: '#b7dcc6',
  },
  iconGlyph: {
    fontSize: 17,
  },
  iconGlyphCurrent: {
    fontSize: 17,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  deviceTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#2c2018',
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: '#dff2e7',
    borderWidth: 1,
    borderColor: '#b5dbc4',
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#1f8a55',
  },
  livePillText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#196841',
  },
  metaText: {
    fontSize: 12,
    color: '#7b6857',
  },
  revokeAllPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e7bdb4',
    backgroundColor: '#fff5f3',
  },
  revokeAllPillText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#b23124',
  },
  confirmBox: {
    padding: 13,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e7bdb4',
    backgroundColor: '#fff7f5',
    gap: 8,
  },
  confirmTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#2c2018',
  },
  confirmDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: '#6e5b4c',
  },
  confirmActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  confirmDangerBtn: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#b73527',
  },
  confirmDangerText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#ffffff',
  },
  confirmCancelBtn: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#ddd0c0',
    backgroundColor: '#ffffff',
  },
  confirmCancelText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#4d3d30',
  },
  revokeBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2cfc0',
    backgroundColor: '#fbf6ef',
  },
  revokeBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#8f3223',
  },
  safeEmptyCard: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#d8cab8',
    backgroundColor: '#faf5ee',
    gap: 4,
  },
  safeEmptyTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1f7a4d',
  },
  safeEmptyDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: '#786555',
  },
});
