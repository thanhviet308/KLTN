import { AutoReplyDialog } from './AutoReplySection';
import {
  ProfileSettingsPanel,
  UserFacingError,
  type ProfileSection,
} from './ProfileSettingsPanel';
import { useTransientNotice } from '../../hooks/useTransientNotice';
import '../../styles/workspace.css';
import '../../styles/workspace-sand.css';
import '../ai/ai.css';
import '../games/games.css';
import { UnfriendDialog } from './UnfriendDialog';
import { SessionsPanel } from '../workspace/WorkspacePanels';
import { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Download,
  LogOut,
  MonitorSmartphone,
  ShieldCheck,
  UserCog,
} from 'lucide-react';
import * as api from '../../lib/api';
import { badgeEnabled, isStandalone, syncBadge } from '../../lib/pwa';
import { acquireChatSocket } from '../../lib/realtime';
import { Conversations } from '../conversations/Conversations';
import { CloudAvatar } from '../conversations/CloudAvatar';
import { AiChatbox } from '../ai/AiChatbox';
import { NotificationCenter } from '../notifications/NotificationCenter';
import { listenForNotifications } from '../../lib/push';
import type { NotificationDestination } from '../notifications/notification-model';
import { Avatar } from '../../components/Avatar';
import { PingPongLogo } from '../../components/PingPongLogo';
import { UiIcon } from '../../components/UiIcon';
import { presenceLabel, usePresence } from '../../hooks/usePresence';
import { installAudioUnlock } from '../../lib/notification-sounds';
import type { Peer, Page } from '../../lib/types';

type Tab =
  | 'conversations'
  | 'messageRequests'
  | 'friends'
  | 'incoming'
  | 'outgoing'
  | 'search'
  | 'profile';
interface Row {
  id: string;
  user: Peer;
  body?: string;
  createdAt?: string;
  direction?: 'incoming' | 'outgoing';
}
const primaryTabs: [Tab, string][] = [
  ['conversations', 'Đoạn chat'],
  ['friends', 'Bạn bè'],
];

const friendSubTabs: [
  Extract<Tab, 'friends' | 'incoming' | 'outgoing' | 'search'>,
  string,
  string,
][] = [
  ['friends', 'Tất cả bạn bè', 'Danh sách bạn bè đã kết nối'],
  ['incoming', 'Lời mời nhận', 'Lời mời kết bạn gửi đến bạn'],
  ['outgoing', 'Lời mời đã gửi', 'Lời mời bạn đã gửi đi'],
  ['search', 'Tìm bạn', 'Tìm kiếm và kết bạn mới'],
];

const isFriendsHubTab = (
  value: Tab,
): value is 'friends' | 'incoming' | 'outgoing' | 'search' =>
  value === 'friends' ||
  value === 'incoming' ||
  value === 'outgoing' ||
  value === 'search';

const tabs: [Tab, string][] = [
  ['conversations', 'Đoạn chat'],
  ['messageRequests', 'Tin nhắn chờ'],
  ['friends', 'Bạn bè'],
  ['incoming', 'Lời mời kết bạn'],
  ['outgoing', 'Lời mời đã gửi'],
  ['search', 'Tìm bạn'],
  ['profile', 'Tài khoản'],
];

export function Home({
  user,
  onUser,
  onLogout,
  onExpired,
  onAdmin,
}: {
  user: api.User;
  onUser: (user: api.User) => void;
  onLogout: () => Promise<void>;
  onExpired: () => void;
  onAdmin?: () => void;
}) {
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [autoReplyOpen, setAutoReplyOpen] = useState(false);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [businessSignal, setBusinessSignal] = useState<{
    seq: number;
    orderCode?: string;
  }>({ seq: 0 });
  const isProBusiness = user.businessTier === 'pro' || Boolean(user.isBusiness);
  const [tab, setTab] = useState<Tab>('conversations');
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [incomingCount, setIncomingCount] = useState(0);
  const runningInDesktop = api.isDesktopApp();
  const [showBadge, setShowBadge] = useState(() => badgeEnabled(user.id));
  useEffect(() => {
    api.getDesktopBridge()?.setUnreadCount?.(unreadCount);
    void syncBadge(showBadge ? unreadCount : 0);
  }, [unreadCount, showBadge]);
  const presence = usePresence(user.id);
  const [accountOpen, setAccountOpen] = useState(false);
  const [profileSection, setProfileSection] = useState<ProfileSection>(null);
  function selectProfileSection(section: ProfileSection) {
    setProfileSection(section);
    setError('');
    setNotice('');
  }
  const accountArea = useRef<HTMLDivElement>(null);
  const accountButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!accountOpen) return;
    accountArea.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
      ?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (!accountArea.current?.contains(event.target as Node))
        setAccountOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [accountOpen]);
  const [chatRecipient, setChatRecipient] = useState<{
    id: string;
    key: number;
  }>();
  const [cloud, setCloud] = useState<{ id: string; selected: boolean }>();
  const [openConversationId, setOpenConversationId] = useState<{
    id: string;
    key: number;
  }>();
  const navSeq = useRef(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useTransientNotice();
  const [confirm, setConfirm] = useState<Row>();
  const generation = useRef(0);
  const tabCache = useRef(
    new Map<Tab, { rows: Row[]; cursor: string | null; loadedAt: number }>(),
  );
  const pendingLists = useRef(new Map<string, Promise<Page<Row | Peer>>>());
  const cacheRevision = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  useEffect(() => installAudioUnlock(), []);
  useEffect(
    () =>
      listenForNotifications(user.id, (id) => {
        setAccountOpen(false);
        setAiChatOpen(false);
        setOpenConversationId({ id, key: ++navSeq.current });
        setTab('conversations');
      }),
    [user.id],
  );
  const userRef = useRef(user);
  userRef.current = user;
  const onUserRef = useRef(onUser);
  onUserRef.current = onUser;
  const inBusinessSectionRef = useRef(false);
  inBusinessSectionRef.current =
    tab === 'profile' && profileSection === 'business';
  useEffect(() => {
    let stopped = false;
    const hub = acquireChatSocket(user.id);
    const client = hub.socket;
    const onBusinessUpdated = (event?: {
      userId?: string;
      tier?: 'lite' | 'pro' | null;
      isBusiness?: boolean;
      orderCode?: string;
    }) => {
      if (stopped || !event) return;
      if (
        typeof event.userId === 'string' &&
        event.userId.toLowerCase() !== user.id.toLowerCase()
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
      setBusinessSignal((prev) => ({
        seq: prev.seq + 1,
        orderCode: event.orderCode,
      }));
      if (!inBusinessSectionRef.current) {
        setNotice(
          'Thanh toán thành công — Đã kích hoạt gói PingPong Business!',
        );
      }
      void api
        .me()
        .then((fresh) => {
          if (!stopped) onUserRef.current(fresh);
        })
        .catch(() => {});
    };
    const visibility = () => {
      if (client.connected)
        client.emit(
          'push:visible',
          document.visibilityState === 'visible' && document.hasFocus(),
        );
    };
    client.on('connect', visibility);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('focus', visibility);
    window.addEventListener('blur', visibility);
    visibility();
    client.on('account:business-updated', onBusinessUpdated);
    return () => {
      stopped = true;
      client.off('account:business-updated', onBusinessUpdated);
      client.off('connect', visibility);
      if (client.connected) client.emit('push:visible', false);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('focus', visibility);
      window.removeEventListener('blur', visibility);
      hub.release();
    };
  }, [user.id, setNotice]);
  useEffect(() => {
    if (!isProBusiness) {
      setAutoReplyEnabled(false);
      setAutoReplyOpen(false);
      return;
    }
    let active = true;
    const delayTimer = window.setTimeout(() => {
      void api
        .authenticated<{ autoReply: { enabled: boolean } }>(
          '/business/auto-reply',
        )
        .then((res) => {
          if (active) setAutoReplyEnabled(Boolean(res.autoReply?.enabled));
        })
        .catch(() => {});
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(delayTimer);
    };
  }, [user.id, isProBusiness]);
  useEffect(() => {
    let active = true;
    const fetchIncomingCount = () => {
      void api
        .authenticated<Page<Row>>(
          '/friend-requests?direction=incoming&limit=20',
        )
        .then((page) => {
          if (active) setIncomingCount(page.items.length);
        })
        .catch(() => {});
    };
    const initialTimer = window.setTimeout(fetchIncomingCount, 350);
    const timer = window.setInterval(fetchIncomingCount, 30000);
    return () => {
      active = false;
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [user.id]);

  function fail(e: unknown) {
    if (e instanceof api.ApiError && e.status === 401) onExpired();
    else if (e instanceof UserFacingError) setError(e.message);
    else setError(api.errorMessage(e));
  }
  async function load(next?: string, search = submittedQuery) {
    const current = ++generation.current;
    const revision = cacheRevision.current;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '20' });
      if (next) params.set('cursor', next);
      let path = '/friends';
      if (tab === 'messageRequests') {
        path = '/message-requests';
        params.set('direction', 'all');
      }
      if (tab === 'incoming' || tab === 'outgoing') {
        path = '/friend-requests';
        params.set('direction', tab);
      }
      if (tab === 'search') {
        path = '/users';
        params.set('query', search);
      }
      const requestPath = `${path}?${params}`;
      let request = pendingLists.current.get(requestPath);
      if (!request) {
        request = api.authenticated<Page<Row | Peer>>(requestPath);
        pendingLists.current.set(requestPath, request);
        const pending = request;
        void request
          .finally(() => {
            if (pendingLists.current.get(requestPath) === pending)
              pendingLists.current.delete(requestPath);
          })
          .catch(() => {});
      }
      const page = await request;
      if (!mounted.current || revision !== cacheRevision.current) return;
      const items: Row[] = page.items.map((item) =>
        'user' in item ? item : { id: item.id, user: item },
      );
      const previous = tabCache.current.get(tab)?.rows ?? [];
      const updated = next
        ? [
            ...previous,
            ...items.filter(
              (item) => !previous.some((old) => old.id === item.id),
            ),
          ]
        : items;
      tabCache.current.set(tab, {
        rows: updated,
        cursor: page.nextCursor,
        loadedAt: Date.now(),
      });
      if (current !== generation.current) return;
      setRows(updated);
      setCursor(page.nextCursor);
      if (tab === 'incoming') {
        setIncomingCount(updated.length);
      }
    } catch (e) {
      if (current === generation.current) fail(e);
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }
  function prefetchTab(targetTab: Tab) {
    if (
      targetTab === 'conversations' ||
      targetTab === 'profile' ||
      targetTab === 'search'
    )
      return;
    const cached = tabCache.current.get(targetTab);
    if (cached && Date.now() - cached.loadedAt < 30000) return;
    const params = new URLSearchParams({ limit: '20' });
    let path = '/friends';
    if (targetTab === 'messageRequests') {
      path = '/message-requests';
      params.set('direction', 'all');
    } else if (targetTab === 'incoming' || targetTab === 'outgoing') {
      path = '/friend-requests';
      params.set('direction', targetTab);
    }
    const requestPath = `${path}?${params}`;
    if (pendingLists.current.has(requestPath)) return;
    const revision = cacheRevision.current;
    const req = api.authenticated<Page<Row | Peer>>(requestPath);
    pendingLists.current.set(requestPath, req);
    void req
      .then((page) => {
        if (!mounted.current || revision !== cacheRevision.current) return;
        const items: Row[] = page.items.map((item) =>
          'user' in item ? item : { id: item.id, user: item },
        );
        tabCache.current.set(targetTab, {
          rows: items,
          cursor: page.nextCursor,
          loadedAt: Date.now(),
        });
        if (targetTab === 'incoming') setIncomingCount(items.length);
      })
      .catch(() => {})
      .finally(() => {
        if (pendingLists.current.get(requestPath) === req)
          pendingLists.current.delete(requestPath);
      });
  }
  useEffect(() => {
    const warmTimer = window.setTimeout(() => {
      prefetchTab('friends');
    }, 700);
    return () => window.clearTimeout(warmTimer);
  }, [user.id]);
  useEffect(() => {
    generation.current++;
    const cached = tabCache.current.get(tab);
    setRows(cached?.rows ?? []);
    setCursor(cached?.cursor ?? null);
    setError('');
    setNotice('');
    setConfirm(undefined);
    setSubmittedQuery('');
    if (
      tab !== 'search' &&
      tab !== 'profile' &&
      tab !== 'conversations' &&
      (!cached || Date.now() - cached.loadedAt >= 30000)
    )
      void load();
    else setLoading(false);
  }, [tab]);

  function openTabFresh(nextTab: Tab) {
    cacheRevision.current++;
    tabCache.current.delete(nextTab);
    pendingLists.current.clear();
    if (tab === nextTab) {
      void load();
      return;
    }
    setTab(nextTab);
  }

  function handleNotificationNavigate(destination: NotificationDestination) {
    setAccountOpen(false);
    if (destination.tab === 'incoming') {
      openTabFresh('incoming');
      return;
    }
    if (destination.tab === 'friends') {
      openTabFresh('friends');
      return;
    }
    tabCache.current.delete('friends');
    tabCache.current.delete('incoming');
    tabCache.current.delete('outgoing');
    if (destination.recipientId) {
      setChatRecipient({
        id: destination.recipientId,
        key: ++navSeq.current,
      });
    } else if (destination.conversationId) {
      setOpenConversationId({
        id: destination.conversationId,
        key: ++navSeq.current,
      });
    }
    setTab('conversations');
  }

  async function action(
    work: () => Promise<unknown>,
    message: string,
    reload = true,
  ) {
    if (busy) return false;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
      if (!mounted.current) return;
      cacheRevision.current++;
      pendingLists.current.clear();
      tabCache.current.clear();
      setNotice(message);
      setConfirm(undefined);
      if (reload) await load();
      return true;
    } catch (e) {
      if (mounted.current) fail(e);
      return false;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <div className="home-shell">
      {sessionsOpen && (
        <SessionsPanel
          onClose={() => setSessionsOpen(false)}
          onExpired={onExpired}
        />
      )}
      {autoReplyOpen && isProBusiness && (
        <AutoReplyDialog
          onClose={() => setAutoReplyOpen(false)}
          onStatusChange={setAutoReplyEnabled}
        />
      )}
      <header className="home-header">
        <a href="/" className="brand">
          <span className="brand-icon brand-icon-graphic" aria-hidden="true">
            <PingPongLogo size={40} />
          </span>{' '}
          PingPong
          <span className="brand-dot">.</span>
        </a>
        <nav className="home-nav" aria-label="Điều hướng PingPong">
          {primaryTabs.map(([key, label]) => {
            const isActive =
              key === 'friends' ? isFriendsHubTab(tab) : tab === key;
            const badgeCount =
              key === 'conversations'
                ? unreadCount
                : key === 'friends'
                  ? incomingCount
                  : 0;
            return (
              <button
                key={key}
                title={label}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                disabled={busy}
                onMouseEnter={() => {
                  if (key === 'friends') prefetchTab('friends');
                }}
                onFocus={() => {
                  if (key === 'friends') prefetchTab('friends');
                }}
                onClick={() => setTab(key)}
              >
                <UiIcon name={key} />
                <span className="nav-label">{label}</span>
                {badgeCount > 0 && (
                  <span
                    className="nav-unread-badge"
                    aria-label={
                      key === 'conversations'
                        ? `${badgeCount} tin nhắn chưa đọc`
                        : `${badgeCount} lời mời kết bạn`
                    }
                  >
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <button
          type="button"
          className="cloud-shortcut"
          title="PingPong Cloud"
          aria-label="Mở PingPong Cloud"
          aria-current={
            tab === 'conversations' && cloud?.selected ? 'page' : undefined
          }
          disabled={busy || !cloud}
          onClick={() => {
            if (!cloud) return;
            setOpenConversationId({ id: cloud.id, key: ++navSeq.current });
            setTab('conversations');
          }}
        >
          <CloudAvatar />
        </button>
        <NotificationCenter
          key={user.id}
          onExpired={onExpired}
          onNavigate={handleNotificationNavigate}
        />
        <div
          className="account-control"
          ref={accountArea}
          onBlur={(event) => {
            if (
              event.relatedTarget !== null &&
              !event.currentTarget.contains(event.relatedTarget as Node)
            )
              setAccountOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setAccountOpen(false);
              accountButton.current?.focus();
            }
            if (
              accountOpen &&
              (event.key === 'ArrowDown' || event.key === 'ArrowUp')
            ) {
              event.preventDefault();
              const options = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  '[role="menuitem"]',
                ),
              );
              const index = options.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              options[
                (index +
                  (event.key === 'ArrowDown' ? 1 : -1) +
                  options.length) %
                  options.length
              ]?.focus();
            }
          }}
        >
          <button
            ref={accountButton}
            type="button"
            className="account-toggle"
            aria-label={`Tài khoản của ${user.displayName}`}
            aria-haspopup="menu"
            aria-expanded={accountOpen}
            onClick={() => setAccountOpen(!accountOpen)}
          >
            <span className="account-avatar">
              <Avatar peer={user} />
            </span>
            <span className="account-chevron" aria-hidden="true">
              ⌄
            </span>
          </button>
          {accountOpen && (
            <div className="account-menu" role="menu" aria-label="Tài khoản">
              <div className="account-menu-name">
                <span>{user.displayName}</span>
              </div>
              {isProBusiness && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountOpen(false);
                    setAutoReplyOpen(true);
                  }}
                >
                  <Clock size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span>Phản hồi tự động</span>
                  {autoReplyEnabled && (
                    <span className="account-menu-pill">Bật</span>
                  )}
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAccountOpen(false);
                  setSessionsOpen(true);
                }}
              >
                <MonitorSmartphone
                  size={18}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                Thiết bị đăng nhập
              </button>
              {onAdmin && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountOpen(false);
                    onAdmin();
                  }}
                >
                  <ShieldCheck size={18} strokeWidth={1.8} aria-hidden="true" />
                  Quản lý admin
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => {
                  setTab('profile');
                  selectProfileSection(null);
                  setAccountOpen(false);
                }}
              >
                <UserCog size={18} strokeWidth={1.8} aria-hidden="true" />
                Tài khoản của tôi
              </button>
              {!runningInDesktop && !isStandalone() && (
                <a
                  className="account-menu-link"
                  role="menuitem"
                  href="/download"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setAccountOpen(false)}
                >
                  <Download size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span>Tải ứng dụng</span>
                </a>
              )}
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => {
                  setAccountOpen(false);
                  void action(onLogout, '', false);
                }}
              >
                <LogOut size={18} strokeWidth={1.8} aria-hidden="true" />
                Đăng xuất
              </button>
            </div>
          )}
        </div>
      </header>
      <div className="home-layout">
        <main
          className={`home-main${tab === 'conversations' ? ' chat-home' : ''}`}
        >
          {tab !== 'conversations' &&
            !(tab === 'profile' && profileSection !== null) && (
              <div className="home-title">
                <div>
                  <span className="eyebrow dark">
                    {isFriendsHubTab(tab)
                      ? 'DANH BẠ & KẾT NỐI'
                      : 'KHÔNG GIAN CỦA BẠN'}
                  </span>
                  <h1>
                    {isFriendsHubTab(tab)
                      ? 'Bạn bè'
                      : tabs.find(([key]) => key === tab)?.[1]}
                  </h1>
                </div>
                {tab !== 'profile' && (tab !== 'search' || submittedQuery) && (
                  <button
                    className="secondary"
                    disabled={loading || busy}
                    onClick={() => void load()}
                  >
                    Tải lại
                  </button>
                )}
              </div>
            )}
          {isFriendsHubTab(tab) && (
            <div
              className="friends-hub-nav"
              role="tablist"
              aria-label="Danh mục bạn bè"
            >
              {friendSubTabs.map(([subKey, subLabel, subHint]) => {
                const selected = tab === subKey;
                return (
                  <button
                    key={subKey}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`friends-hub-tab${selected ? ' is-active' : ''}`}
                    disabled={busy}
                    onMouseEnter={() => prefetchTab(subKey)}
                    onFocus={() => prefetchTab(subKey)}
                    onClick={() => setTab(subKey)}
                  >
                    <span className="friends-hub-tab-icon">
                      <UiIcon name={subKey} size={18} />
                    </span>
                    <span className="friends-hub-tab-copy">
                      <strong>
                        {subLabel}
                        {subKey === 'incoming' && incomingCount > 0 && (
                          <span className="friends-hub-badge">
                            {incomingCount > 99 ? '99+' : incomingCount}
                          </span>
                        )}
                      </strong>
                      <small>{subHint}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {notice && (
            <div className="message success" role="status">
              {notice}
            </div>
          )}
          {error && (
            <div className="message error" role="alert">
              {error}
            </div>
          )}
          <div className="conversation-view" hidden={tab !== 'conversations'}>
            <Conversations
              presence={presence}
              user={user}
              onExpired={onExpired}
              active={tab === 'conversations'}
              recipient={chatRecipient}
              openConversationId={openConversationId}
              onCloudChange={setCloud}
              onUnreadCount={setUnreadCount}
              onActivateConversations={() => setTab('conversations')}
              aiChatOpen={aiChatOpen}
              onToggleAiChat={() => setAiChatOpen((prev) => !prev)}
              onOpenBusiness={() => {
                setTab('profile');
                selectProfileSection('business');
              }}
              onOpenAutoReply={
                isProBusiness ? () => setAutoReplyOpen(true) : undefined
              }
              autoReplyEnabled={autoReplyEnabled}
            />
          </div>
          {tab === 'conversations' ? null : tab === 'profile' ? (
            <ProfileSettingsPanel
              user={user}
              busy={busy}
              isProBusiness={isProBusiness}
              autoReplyEnabled={autoReplyEnabled}
              runningInDesktop={runningInDesktop}
              showBadge={showBadge}
              onShowBadge={setShowBadge}
              businessSignal={businessSignal}
              section={profileSection}
              onSelectSection={selectProfileSection}
              onOpenAutoReply={() => setAutoReplyOpen(true)}
              onOpenSessions={() => setSessionsOpen(true)}
              onUser={onUser}
              onLogout={onLogout}
              onError={setError}
              onAction={action}
            />
          ) : (
            <>
              {tab === 'search' && (
                <form
                  className="search-form"
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = query.trim();
                    if (value.length < 2 || value.length > 100) {
                      setError('Nhập tên hiển thị từ 2 đến 100 ký tự.');
                      return;
                    }
                    setSubmittedQuery(value);
                    setRows([]);
                    setNotice('');
                    void load(undefined, value);
                  }}
                >
                  <label htmlFor="find-user">Tìm theo tên hiển thị</label>
                  <div>
                    <input
                      id="find-user"
                      placeholder="Nhập tên hiển thị của bạn bè"
                      value={query}
                      maxLength={100}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <button className="primary" disabled={loading || busy}>
                      Tìm kiếm
                    </button>
                  </div>
                </form>
              )}
              {confirm && (
                <UnfriendDialog
                  peer={confirm.user}
                  busy={busy}
                  error={error}
                  onCancel={() => setConfirm(undefined)}
                  onConfirm={() =>
                    void action(
                      () =>
                        api.authenticated(
                          `/friends/${confirm.user.id}`,
                          undefined,
                          'DELETE',
                        ),
                      'Đã hủy kết bạn.',
                    )
                  }
                />
              )}
              {loading && rows.length === 0 && (
                <p role="status" className="list-status">
                  Đang tải danh sách…
                </p>
              )}
              {!loading && !error && rows.length === 0 && (
                <div className="empty-state">
                  <span>✦</span>
                  <h2>
                    {tab === 'friends'
                      ? 'Bắt đầu một kết nối mới'
                      : tab === 'incoming'
                        ? 'Chưa có lời mời mới'
                        : tab === 'outgoing'
                          ? 'Chưa có lời mời đang chờ'
                          : tab === 'messageRequests'
                            ? 'Chưa có tin nhắn chờ'
                            : submittedQuery
                              ? 'Không tìm thấy người dùng'
                              : 'Tìm người bạn muốn kết nối'}
                  </h2>
                  <p>
                    {tab === 'friends'
                      ? 'Tìm bạn bè và gửi lời mời để kết nối trên PingPong.'
                      : tab === 'search'
                        ? 'Thử tìm bằng tên hiển thị đầy đủ.'
                        : tab === 'messageRequests'
                          ? 'Tin nhắn từ người chưa kết bạn sẽ xuất hiện tại đây.'
                          : 'Các lời mời đang chờ sẽ xuất hiện tại đây.'}
                  </p>
                  {tab === 'friends' && (
                    <button
                      className="secondary"
                      onClick={() => setTab('search')}
                    >
                      Tìm bạn
                    </button>
                  )}
                </div>
              )}
              <ul className="people-list">
                {rows.map((row) => (
                  <li key={row.id}>
                    <span
                      className="peer-avatar presence-avatar"
                      aria-hidden="true"
                    >
                      <Avatar peer={row.user} />
                      {tab === 'friends' && presence[row.user.id]?.online && (
                        <span className="presence-dot" />
                      )}
                    </span>
                    <div>
                      <strong className="peer-name-row">
                        <span>{row.user.displayName}</span>
                      </strong>
                      {tab === 'messageRequests' && row.body && (
                        <>
                          <p className="hint">
                            {row.direction === 'outgoing'
                              ? 'Bạn đã gửi'
                              : 'Đã gửi cho bạn'}
                          </p>
                          <p className="message-request-preview">{row.body}</p>
                        </>
                      )}
                      {tab === 'friends' && (
                        <p className="hint">
                          {presenceLabel(presence[row.user.id])}
                        </p>
                      )}
                    </div>
                    <div className="peer-actions">
                      {tab === 'search' ? (
                        <>
                          <button
                            className="secondary accept"
                            disabled={busy}
                            onClick={() => {
                              setChatRecipient({
                                id: row.user.id,
                                key: Date.now(),
                              });
                              setTab('conversations');
                            }}
                          >
                            Nhắn tin
                          </button>
                          <button
                            className="secondary"
                            disabled={
                              busy ||
                              row.user.friendshipStatus === 'friends' ||
                              row.user.friendshipStatus === 'outgoing'
                            }
                            onClick={() =>
                              row.user.friendshipStatus === 'incoming'
                                ? setTab('incoming')
                                : void action(
                                    async () => {
                                      await api.authenticated(
                                        '/friend-requests',
                                        {
                                          recipientId: row.user.id,
                                        },
                                      );
                                      setRows((previous) =>
                                        previous.map((item) =>
                                          item.user.id === row.user.id
                                            ? {
                                                ...item,
                                                user: {
                                                  ...item.user,
                                                  friendshipStatus: 'outgoing',
                                                },
                                              }
                                            : item,
                                        ),
                                      );
                                    },
                                    'Đã gửi lời mời kết bạn.',
                                    false,
                                  )
                            }
                          >
                            {row.user.friendshipStatus === 'friends'
                              ? 'Đã là bạn bè'
                              : row.user.friendshipStatus === 'incoming'
                                ? 'Xem lời mời'
                                : row.user.friendshipStatus === 'outgoing'
                                  ? 'Đã gửi lời mời'
                                  : 'Kết bạn'}
                          </button>
                        </>
                      ) : tab === 'friends' ? (
                        <>
                          <button
                            className="secondary accept"
                            disabled={busy}
                            onClick={() => {
                              setChatRecipient({
                                id: row.user.id,
                                key: Date.now(),
                              });
                              setTab('conversations');
                            }}
                          >
                            Nhắn tin
                          </button>
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() => {
                              setError('');
                              setConfirm(row);
                            }}
                          >
                            Hủy kết bạn
                          </button>
                        </>
                      ) : tab === 'messageRequests' ? (
                        <>
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() => {
                              setChatRecipient({
                                id: row.user.id,
                                key: Date.now(),
                              });
                              setTab('conversations');
                            }}
                          >
                            Mở đoạn chat
                          </button>
                          {row.direction !== 'outgoing' && (
                            <button
                              className="secondary accept"
                              disabled={busy}
                              onClick={() =>
                                void action(
                                  async () => {
                                    await api.authenticated(
                                      `/message-requests/${row.id}`,
                                      { action: 'accept' },
                                      'PATCH',
                                    );
                                    setChatRecipient({
                                      id: row.user.id,
                                      key: Date.now(),
                                    });
                                  },
                                  'Đã chấp nhận tin nhắn chờ.',
                                  false,
                                ).then((succeeded) => {
                                  if (mounted.current && succeeded)
                                    setTab('conversations');
                                })
                              }
                            >
                              Chấp nhận
                            </button>
                          )}
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() =>
                              void action(
                                () =>
                                  api.authenticated(
                                    `/message-requests/${row.id}`,
                                    {
                                      action:
                                        row.direction === 'outgoing'
                                          ? 'cancel'
                                          : 'reject',
                                    },
                                    'PATCH',
                                  ),
                                row.direction === 'outgoing'
                                  ? 'Đã thu hồi tin nhắn chờ.'
                                  : 'Đã từ chối tin nhắn chờ.',
                              )
                            }
                          >
                            {row.direction === 'outgoing'
                              ? 'Thu hồi'
                              : 'Từ chối'}
                          </button>
                        </>
                      ) : (
                        <>
                          {tab === 'incoming' && (
                            <button
                              className="secondary accept"
                              disabled={busy}
                              onClick={() =>
                                void action(
                                  () =>
                                    api.authenticated(
                                      `/friend-requests/${row.id}`,
                                      { action: 'accept' },
                                      'PATCH',
                                    ),
                                  'Đã chấp nhận lời mời kết bạn.',
                                )
                              }
                            >
                              Chấp nhận
                            </button>
                          )}
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() =>
                              void action(
                                () =>
                                  api.authenticated(
                                    `/friend-requests/${row.id}`,
                                    {
                                      action:
                                        tab === 'incoming'
                                          ? 'reject'
                                          : 'cancel',
                                    },
                                    'PATCH',
                                  ),
                                tab === 'incoming'
                                  ? 'Đã từ chối lời mời.'
                                  : 'Đã thu hồi lời mời.',
                              )
                            }
                          >
                            {tab === 'incoming' ? 'Từ chối' : 'Thu hồi'}
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {cursor && (
                <button
                  className="secondary load-more"
                  disabled={loading || busy}
                  onClick={() => void load(cursor)}
                >
                  Xem thêm
                </button>
              )}
            </>
          )}
        </main>
      </div>
      <AiChatbox
        open={aiChatOpen}
        onClose={() => setAiChatOpen(false)}
        userName={user.displayName}
        onExpired={onExpired}
      />
    </div>
  );
}
