import { BusinessPanel } from './BusinessPanel';
import { AutoReplyDialog } from './AutoReplySection';
import { useTransientNotice } from '../../hooks/useTransientNotice';
import '../../styles/workspace.css';
import '../../styles/workspace-sand.css';
import '../ai/ai.css';
import '../games/games.css';
import { UnfriendDialog } from './UnfriendDialog';
import { SessionsPanel } from '../workspace/WorkspacePanels';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Crown,
  Download,
  IdCard,
  KeyRound,
  LogOut,
  Mail,
  Monitor,
  MonitorSmartphone,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserCog,
  UserPen,
} from 'lucide-react';
import * as api from '../../lib/api';
import { Conversations } from '../conversations/Conversations';
import {
  MAX_AVATAR_SOURCE_BYTES,
  prepareAvatarDataUrl,
} from '../chat/image-upload';
import { AiChatbox } from '../ai/AiChatbox';
import { NotificationCenter } from '../notifications/NotificationCenter';
import type { NotificationDestination } from '../notifications/notification-model';
import { Avatar } from '../../components/Avatar';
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
  const isProBusiness = user.businessTier === 'pro' || Boolean(user.isBusiness);
  const [tab, setTab] = useState<Tab>('conversations');
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [incomingCount, setIncomingCount] = useState(0);
  const runningInDesktop = api.isDesktopApp();
  useEffect(() => {
    api.getDesktopBridge()?.setUnreadCount?.(unreadCount);
  }, [unreadCount]);
  const presence = usePresence(user.id);
  const [accountOpen, setAccountOpen] = useState(false);
  const [profileSection, setProfileSection] = useState<
    'avatar' | 'name' | 'password' | 'details' | 'business' | null
  >(null);
  function selectProfileSection(section: typeof profileSection) {
    setProfileSection(section);
    setError('');
    setNotice('');
    setName(user.displayName);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
  }
  const accountArea = useRef<HTMLDivElement>(null);
  const accountButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!accountOpen) return;
    accountArea.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
      ?.focus();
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
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useTransientNotice();
  const [name, setName] = useState(user.displayName);
  const [confirm, setConfirm] = useState<Row>();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [copiedAccountId, setCopiedAccountId] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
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
  useEffect(() => {
    setName(user.displayName);
  }, [user.displayName]);
  useEffect(() => installAudioUnlock(), []);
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
      setChatRecipient({ id: destination.recipientId, key: Date.now() });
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
          <span className="brand-icon">P</span> PingPong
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
              !event.currentTarget.contains(event.relatedTarget as Node | null)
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
              {!runningInDesktop && (
                <a
                  className="account-menu-link account-desktop-item"
                  role="menuitem"
                  href={api.DESKTOP_DOWNLOAD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setAccountOpen(false)}
                >
                  <Download size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span>Tải cho Windows</span>
                  <span className="account-menu-pill is-warm">.exe</span>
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
              onUnreadCount={setUnreadCount}
              aiChatOpen={aiChatOpen}
              onToggleAiChat={() => setAiChatOpen((prev) => !prev)}
              onOpenAutoReply={
                isProBusiness ? () => setAutoReplyOpen(true) : undefined
              }
              autoReplyEnabled={autoReplyEnabled}
            />
          </div>
          {tab === 'conversations' ? null : tab === 'profile' ? (
            <section className="profile-panel account-hub">
              {profileSection === null ? (
                <div className="account-hub-stack">
                  <div className="account-hero-card">
                    <div className="account-hero-main">
                      <div className="account-hero-avatar-wrap">
                        <span className="peer-avatar account-hero-avatar">
                          <Avatar peer={user} />
                        </span>
                        <button
                          type="button"
                          className="account-avatar-edit-badge"
                          disabled={busy}
                          onClick={() => selectProfileSection('avatar')}
                          aria-label="Thay đổi ảnh đại diện"
                          title="Đổi ảnh đại diện"
                        >
                          <Camera size={14} aria-hidden="true" />
                        </button>
                      </div>
                      <div className="account-hero-copy">
                        <div className="account-hero-name-row">
                          <h2>{user.displayName}</h2>
                        </div>
                        <p className="account-hero-email">{user.email}</p>
                        <div className="account-hero-pills">
                          {isProBusiness ? (
                            <span className="account-pill is-pro">
                              <Crown size={13} aria-hidden="true" />
                              Business Pro
                            </span>
                          ) : user.businessTier === 'lite' ? (
                            <span className="account-pill is-lite">
                              <Sparkles size={13} aria-hidden="true" />
                              Business Lite
                            </span>
                          ) : (
                            <span className="account-pill">
                              Thành viên tiêu chuẩn
                            </span>
                          )}
                          {user.role === 'admin' && (
                            <span className="account-pill is-admin">
                              <ShieldCheck size={13} aria-hidden="true" />
                              Quản trị viên
                            </span>
                          )}
                          <span className="account-pill is-muted">
                            <Calendar size={13} aria-hidden="true" />
                            Tham gia{' '}
                            {new Intl.DateTimeFormat('vi-VN').format(
                              new Date(user.createdAt),
                            )}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="account-hero-actions">
                      <button
                        type="button"
                        className="account-hero-btn"
                        disabled={busy}
                        onClick={() => selectProfileSection('name')}
                      >
                        <UserPen size={15} aria-hidden="true" />
                        Sửa tên
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="account-business-spotlight"
                    disabled={busy}
                    onClick={() => selectProfileSection('business')}
                  >
                    <span className="account-spotlight-icon">
                      <Crown size={22} aria-hidden="true" />
                    </span>
                    <span className="account-spotlight-copy">
                      <strong>
                        PingPong Business
                        {isProBusiness ? (
                          <span className="account-spotlight-tag">
                            Đang dùng Pro
                          </span>
                        ) : user.businessTier === 'lite' ? (
                          <span className="account-spotlight-tag">
                            Đang dùng Lite
                          </span>
                        ) : (
                          <span className="account-spotlight-tag">
                            Lite &amp; Pro
                          </span>
                        )}
                      </strong>
                      <small>
                        {isProBusiness
                          ? 'Đang kích hoạt đặc quyền cộng đồng 1.000 người, tệp 50 MB và phản hồi tự động ngoài giờ.'
                          : 'Mở khóa cộng đồng tới 1.000 thành viên, gửi tệp lớn 50 MB, tin nhắn nhanh & tự động trả lời.'}
                      </small>
                    </span>
                    <span
                      className="account-spotlight-arrow"
                      aria-hidden="true"
                    >
                      <ChevronRight size={20} />
                    </span>
                  </button>

                  <div className="account-group">
                    <h3 className="account-group-title">Hồ sơ cá nhân</h3>
                    <div className="account-grid">
                      <button
                        type="button"
                        className="account-card-tile"
                        disabled={busy}
                        onClick={() => selectProfileSection('avatar')}
                      >
                        <span className="account-tile-icon tone-peach">
                          <Camera size={19} aria-hidden="true" />
                        </span>
                        <span className="account-tile-copy">
                          <strong>Ảnh đại diện</strong>
                          <small>
                            {user.avatarUrl
                              ? 'Đang dùng ảnh cá nhân · Nhấn để đổi hoặc gỡ'
                              : 'Đang dùng chữ cái mặc định · Tải ảnh lên'}
                          </small>
                        </span>
                        <ChevronRight
                          size={18}
                          className="account-tile-chevron"
                          aria-hidden="true"
                        />
                      </button>

                      <button
                        type="button"
                        className="account-card-tile"
                        disabled={busy}
                        onClick={() => selectProfileSection('name')}
                      >
                        <span className="account-tile-icon tone-sand">
                          <UserPen size={19} aria-hidden="true" />
                        </span>
                        <span className="account-tile-copy">
                          <strong>Tên hiển thị</strong>
                          <small>Hiện tại: {user.displayName}</small>
                        </span>
                        <ChevronRight
                          size={18}
                          className="account-tile-chevron"
                          aria-hidden="true"
                        />
                      </button>

                      <button
                        type="button"
                        className="account-card-tile"
                        disabled={busy}
                        onClick={() => selectProfileSection('details')}
                      >
                        <span className="account-tile-icon tone-sage">
                          <IdCard size={19} aria-hidden="true" />
                        </span>
                        <span className="account-tile-copy">
                          <strong>Thông tin tài khoản</strong>
                          <small>
                            {user.email} · Mã định danh &amp; ngày tạo
                          </small>
                        </span>
                        <ChevronRight
                          size={18}
                          className="account-tile-chevron"
                          aria-hidden="true"
                        />
                      </button>

                      {isProBusiness && (
                        <button
                          type="button"
                          className="account-card-tile"
                          disabled={busy}
                          onClick={() => setAutoReplyOpen(true)}
                        >
                          <span className="account-tile-icon tone-gold">
                            <Clock size={19} aria-hidden="true" />
                          </span>
                          <span className="account-tile-copy">
                            <strong>
                              Phản hồi tự động &amp; Lễ tân AI
                              <span
                                className={`account-inline-status ${autoReplyEnabled ? 'is-on' : ''}`}
                              >
                                {autoReplyEnabled ? 'Đang bật' : 'Đang tắt'}
                              </span>
                            </strong>
                            <small>
                              Lịch trực 24/7 và tư vấn tự động theo tri thức cửa
                              hàng
                            </small>
                          </span>
                          <ChevronRight
                            size={18}
                            className="account-tile-chevron"
                            aria-hidden="true"
                          />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="account-group">
                    <h3 className="account-group-title">
                      Bảo mật &amp; Phiên đăng nhập
                    </h3>
                    <div className="account-grid">
                      <button
                        type="button"
                        className="account-card-tile"
                        disabled={busy}
                        onClick={() => selectProfileSection('password')}
                      >
                        <span className="account-tile-icon tone-terracotta">
                          <KeyRound size={19} aria-hidden="true" />
                        </span>
                        <span className="account-tile-copy">
                          <strong>Đổi mật khẩu</strong>
                          <small>
                            Cập nhật mật khẩu và đăng xuất khỏi các thiết bị cũ
                          </small>
                        </span>
                        <ChevronRight
                          size={18}
                          className="account-tile-chevron"
                          aria-hidden="true"
                        />
                      </button>

                      <button
                        type="button"
                        className="account-card-tile"
                        disabled={busy}
                        onClick={() => setSessionsOpen(true)}
                      >
                        <span className="account-tile-icon tone-sage">
                          <MonitorSmartphone size={19} aria-hidden="true" />
                        </span>
                        <span className="account-tile-copy">
                          <strong>Thiết bị đang đăng nhập</strong>
                          <small>
                            Kiểm tra lịch sử truy cập và đăng xuất từ xa
                          </small>
                        </span>
                        <ChevronRight
                          size={18}
                          className="account-tile-chevron"
                          aria-hidden="true"
                        />
                      </button>
                    </div>

                    {runningInDesktop ? (
                      <div
                        className="account-desktop-banner is-active"
                        role="status"
                      >
                        <span className="account-tile-icon tone-sage">
                          <Monitor size={19} aria-hidden="true" />
                        </span>
                        <span className="account-tile-copy">
                          <strong>
                            Đang chạy trên PingPong Desktop
                            <span className="account-inline-status is-on">
                              Ứng dụng Máy tính
                            </span>
                          </strong>
                          <small>
                            Hỗ trợ thu nhỏ xuống khay hệ thống Windows, huy hiệu
                            tin nhắn chưa đọc và gọi thoại/video tối ưu.
                          </small>
                        </span>
                      </div>
                    ) : (
                      <a
                        className="account-desktop-banner"
                        href={api.DESKTOP_DOWNLOAD_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span className="account-tile-icon tone-peach">
                          <Monitor size={19} aria-hidden="true" />
                        </span>
                        <span className="account-tile-copy">
                          <strong>
                            Tải PingPong cho Windows
                            <span className="account-inline-status">
                              Bản cài đặt .exe
                            </span>
                          </strong>
                          <small>
                            Chạy nền khay hệ thống, đồng bộ tin nhắn tức thì và
                            gọi video ổn định như ứng dụng máy tính độc lập.
                          </small>
                        </span>
                        <span className="account-desktop-cta">
                          <Download size={15} aria-hidden="true" />
                          <span>Tải về</span>
                        </span>
                      </a>
                    )}

                    <button
                      type="button"
                      className="account-logout-bar"
                      disabled={busy}
                      onClick={() => void action(onLogout, '', false)}
                    >
                      <LogOut size={16} aria-hidden="true" />
                      <span>Đăng xuất khỏi thiết bị này</span>
                    </button>
                  </div>
                </div>
              ) : profileSection !== 'business' ? (
                <button
                  type="button"
                  className="account-back-btn"
                  disabled={busy}
                  onClick={() => selectProfileSection(null)}
                >
                  <ArrowLeft size={16} aria-hidden="true" />
                  <span>Quay lại Tài khoản</span>
                </button>
              ) : null}

              {profileSection === 'business' && (
                <BusinessPanel
                  user={user}
                  onBack={() => selectProfileSection(null)}
                  onOpenAutoReply={() => setAutoReplyOpen(true)}
                  onPaid={(tier) => {
                    const nextPro = tier === 'pro';
                    if (
                      user.isBusiness !== nextPro ||
                      user.businessTier !== (tier ?? undefined)
                    ) {
                      onUser({
                        ...user,
                        isBusiness: nextPro,
                        businessTier: tier ?? undefined,
                      });
                    }
                  }}
                />
              )}

              {profileSection === 'avatar' && (
                <div className="account-detail-card">
                  <div className="account-detail-head">
                    <span className="account-tile-icon tone-peach">
                      <Camera size={20} aria-hidden="true" />
                    </span>
                    <div>
                      <h2>Ảnh đại diện</h2>
                      <p>
                        Ảnh hiển thị trên hồ sơ cá nhân, danh bạ và mọi cuộc trò
                        chuyện của bạn.
                      </p>
                    </div>
                  </div>

                  <div className="account-avatar-stage">
                    <span className="peer-avatar profile-photo account-stage-photo">
                      <Avatar peer={user} />
                    </span>
                    <div className="account-avatar-stage-info">
                      <strong>{user.displayName}</strong>
                      <small>
                        Hỗ trợ PNG, JPEG, WebP hoặc BMP (tối đa 15 MB) · Tự động
                        căn vuông &amp; tối ưu độ nét.
                      </small>
                      <input
                        ref={avatarInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/bmp"
                        hidden
                        disabled={busy}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          if (!file) return;
                          if (file.size > MAX_AVATAR_SOURCE_BYTES) {
                            setError('Ảnh quá lớn (hỗ trợ tối đa 15 MB).');
                            return;
                          }
                          void action(
                            async () => {
                              let image: string;
                              try {
                                image = await prepareAvatarDataUrl(file);
                              } catch (err) {
                                const code =
                                  err instanceof Error ? err.message : '';
                                if (code === 'AVATAR_SOURCE_TOO_LARGE') {
                                  throw new Error(
                                    'Ảnh quá lớn (hỗ trợ tối đa 15 MB).',
                                    { cause: err },
                                  );
                                }
                                if (code === 'AVATAR_UNSUPPORTED_FORMAT') {
                                  throw new Error(
                                    'Vui lòng chọn tệp ảnh hợp lệ (PNG, JPEG, WebP hoặc BMP).',
                                    { cause: err },
                                  );
                                }
                                throw new Error(
                                  'Không thể xử lý ảnh này. Hãy thử một ảnh PNG, JPEG hoặc WebP khác.',
                                  { cause: err },
                                );
                              }
                              const result = await api.authenticated<{
                                user: api.User;
                              }>('/users/me/avatar', { image }, 'PATCH');
                              onUser(result.user);
                            },
                            'Đã đổi ảnh đại diện.',
                            false,
                          );
                        }}
                      />
                      <div className="account-avatar-buttons">
                        <button
                          type="button"
                          className="primary"
                          disabled={busy}
                          onClick={() => avatarInputRef.current?.click()}
                        >
                          <Upload size={16} aria-hidden="true" />
                          {busy ? 'Đang tải lên…' : 'Chọn ảnh mới'}
                        </button>
                        {user.avatarUrl && (
                          <button
                            type="button"
                            className="secondary account-danger-soft"
                            disabled={busy}
                            onClick={() =>
                              void action(
                                async () => {
                                  const result = await api.authenticated<{
                                    user: api.User;
                                  }>('/users/me/avatar', undefined, 'DELETE');
                                  onUser(result.user);
                                },
                                'Đã gỡ ảnh đại diện.',
                                false,
                              )
                            }
                          >
                            <Trash2 size={15} aria-hidden="true" />
                            Gỡ ảnh hiện tại
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {profileSection === 'name' && (
                <div className="account-detail-card">
                  <div className="account-detail-head">
                    <span className="account-tile-icon tone-sand">
                      <UserPen size={20} aria-hidden="true" />
                    </span>
                    <div>
                      <h2>Tên hiển thị</h2>
                      <p>
                        Tên hiển thị giúp bạn bè và đồng nghiệp dễ dàng tìm thấy
                        bạn trên PingPong.
                      </p>
                    </div>
                  </div>
                  <form
                    className="account-clean-form"
                    noValidate
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!name.trim() || name.trim().length > 100) {
                        setError('Tên hiển thị cần từ 1 đến 100 ký tự.');
                        return;
                      }
                      void action(
                        async () => {
                          const result = await api.authenticated<{
                            user: api.User;
                          }>(
                            '/users/me',
                            { displayName: name.trim() },
                            'PATCH',
                          );
                          onUser(result.user);
                        },
                        'Đã lưu tên hiển thị.',
                        false,
                      );
                    }}
                  >
                    <label>
                      <span>
                        Tên hiển thị của bạn
                        <small>{name.trim().length}/100 ký tự</small>
                      </span>
                      <input
                        value={name}
                        maxLength={100}
                        disabled={busy}
                        placeholder="Nhập tên hiển thị…"
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                    <div className="account-form-actions">
                      <button
                        className="primary"
                        disabled={busy || name.trim() === user.displayName}
                      >
                        {busy ? 'Đang lưu…' : 'Lưu thay đổi'}
                      </button>
                      {name !== user.displayName && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => setName(user.displayName)}
                        >
                          Khôi phục
                        </button>
                      )}
                    </div>
                  </form>
                </div>
              )}

              {profileSection === 'password' && (
                <div className="account-detail-card">
                  <div className="account-detail-head">
                    <span className="account-tile-icon tone-terracotta">
                      <KeyRound size={20} aria-hidden="true" />
                    </span>
                    <div>
                      <h2>Đổi mật khẩu</h2>
                      <p>
                        Sử dụng mật khẩu tối thiểu 8 ký tự để bảo vệ tài khoản
                        an toàn.
                      </p>
                    </div>
                  </div>
                  <div className="account-security-note">
                    <ShieldCheck size={17} aria-hidden="true" />
                    <span>
                      Sau khi đổi mật khẩu thành công, hệ thống sẽ tự động đăng
                      xuất trên toàn bộ thiết bị đang đăng nhập.
                    </span>
                  </div>
                  <form
                    className="account-clean-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (newPassword !== confirmPassword) {
                        setError('Mật khẩu xác nhận chưa khớp.');
                        return;
                      }
                      void action(
                        async () => {
                          await api.authenticated('/auth/change-password', {
                            currentPassword,
                            newPassword,
                            confirmPassword,
                          });
                          setCurrentPassword('');
                          setNewPassword('');
                          setConfirmPassword('');
                          api.clearSession();
                          await onLogout();
                        },
                        '',
                        false,
                      );
                    }}
                  >
                    <label>
                      <span>Mật khẩu hiện tại</span>
                      <input
                        type="password"
                        autoComplete="current-password"
                        required
                        maxLength={128}
                        disabled={busy}
                        placeholder="Nhập mật khẩu đang dùng…"
                        value={currentPassword}
                        onChange={(event) =>
                          setCurrentPassword(event.target.value)
                        }
                      />
                    </label>
                    <label>
                      <span>Mật khẩu mới</span>
                      <input
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={8}
                        maxLength={128}
                        disabled={busy}
                        placeholder="Tối thiểu 8 ký tự…"
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                      />
                    </label>
                    <label>
                      <span>Xác nhận mật khẩu mới</span>
                      <input
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={8}
                        maxLength={128}
                        disabled={busy}
                        placeholder="Nhập lại mật khẩu mới…"
                        value={confirmPassword}
                        onChange={(event) =>
                          setConfirmPassword(event.target.value)
                        }
                      />
                    </label>
                    <div className="account-form-actions">
                      <button className="primary" disabled={busy}>
                        {busy ? 'Đang cập nhật…' : 'Cập nhật mật khẩu'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {profileSection === 'details' && (
                <div className="account-detail-card">
                  <div className="account-detail-head">
                    <span className="account-tile-icon tone-sage">
                      <IdCard size={20} aria-hidden="true" />
                    </span>
                    <div>
                      <h2>Thông tin tài khoản</h2>
                      <p>
                        Chi tiết định danh và trạng thái gói dịch vụ của tài
                        khoản PingPong.
                      </p>
                    </div>
                  </div>

                  <div className="account-info-grid">
                    <div className="account-info-item">
                      <span className="account-info-label">
                        <UserCog size={14} aria-hidden="true" />
                        Tên hiển thị
                      </span>
                      <strong>{user.displayName}</strong>
                    </div>
                    <div className="account-info-item">
                      <span className="account-info-label">
                        <Mail size={14} aria-hidden="true" />
                        Địa chỉ Email
                      </span>
                      <strong>{user.email}</strong>
                    </div>
                    <div className="account-info-item">
                      <span className="account-info-label">
                        <Crown size={14} aria-hidden="true" />
                        Gói tài khoản
                      </span>
                      <strong>
                        {isProBusiness
                          ? 'PingPong Business Pro'
                          : user.businessTier === 'lite'
                            ? 'PingPong Business Lite'
                            : 'Tiêu chuẩn (Miễn phí)'}
                      </strong>
                    </div>
                    <div className="account-info-item">
                      <span className="account-info-label">
                        <Calendar size={14} aria-hidden="true" />
                        Ngày tham gia
                      </span>
                      <strong>
                        {new Intl.DateTimeFormat('vi-VN', {
                          dateStyle: 'long',
                        }).format(new Date(user.createdAt))}
                      </strong>
                    </div>
                    <div className="account-info-item is-full">
                      <span className="account-info-label">
                        <ShieldCheck size={14} aria-hidden="true" />
                        Mã định danh tài khoản (UUID)
                      </span>
                      <div className="account-uuid-row">
                        <code>{user.id}</code>
                        <button
                          type="button"
                          className="secondary account-copy-btn"
                          onClick={() => {
                            void navigator.clipboard
                              ?.writeText(user.id)
                              .then(() => {
                                setCopiedAccountId(true);
                                window.setTimeout(
                                  () => setCopiedAccountId(false),
                                  2000,
                                );
                              })
                              .catch(() => {});
                          }}
                        >
                          {copiedAccountId ? (
                            <>
                              <Check size={14} aria-hidden="true" />
                              Đã sao chép
                            </>
                          ) : (
                            <>
                              <Copy size={14} aria-hidden="true" />
                              Sao chép
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </section>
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
