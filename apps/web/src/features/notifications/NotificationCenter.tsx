import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  Bell,
  MessageCircle,
  PhoneMissed,
  Sparkles,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from '../../components/Avatar';
import * as api from '../../lib/api';
import {
  formatNoticeContent,
  formatRelativeNoticeTime,
  resolveNoticeActor,
  resolveNoticeDestination,
  type Notice,
  type NotificationDestination,
} from './notification-model';
import './notifications.css';

interface NoticeVisual {
  Icon: typeof Bell;
  tone: string;
}

const NOTICE_VISUALS: Record<string, NoticeVisual> = {
  friend_request: { Icon: UserPlus, tone: 'friend-request' },
  friend_accepted: { Icon: UserCheck, tone: 'friend-accepted' },
  call: { Icon: PhoneMissed, tone: 'call' },
  message: { Icon: MessageCircle, tone: 'message' },
};

function noticeVisual(type: string): NoticeVisual {
  if (type.startsWith('ai_')) return { Icon: Sparkles, tone: 'ai' };
  return NOTICE_VISUALS[type] ?? { Icon: Bell, tone: 'default' };
}

export function computeNotificationPanelTop(
  triggerBottom: number | null | undefined,
  minTop = 56,
  gap = 8,
): number | null {
  if (typeof triggerBottom !== 'number' || !Number.isFinite(triggerBottom)) {
    return null;
  }
  return Math.max(minTop, Math.round(triggerBottom + gap));
}

interface NoticePage {
  items: Notice[];
  nextCursor: string | null;
  unreadCount: number;
}

export function NotificationCenter({
  onExpired,
  onNavigate,
}: {
  onExpired: () => void;
  onNavigate?: (destination: NotificationDestination, notice: Notice) => void;
}) {
  const [open, setOpen] = useState(false);
  const [panelTop, setPanelTop] = useState<number | null>(null);
  const [items, setItems] = useState<Notice[]>([]);
  const [count, setCount] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const area = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  const pending = useRef(false);
  const latest = useRef(0);
  const expired = useRef(onExpired);
  expired.current = onExpired;
  const load = useCallback(async (next?: string, readPath?: string) => {
    if (pending.current && !readPath) return;
    const version = ++latest.current;
    const current = () => alive.current && latest.current === version;
    pending.current = true;
    setLoading(true);
    try {
      if (readPath) {
        await api.authenticated(readPath, undefined, 'PATCH');
        if (!current()) return;
        if (readPath === '/notifications/read-all') {
          setCount(0);
          const readAt = new Date().toISOString();
          setItems((previous) =>
            previous.map((item) => (item.readAt ? item : { ...item, readAt })),
          );
        }
      }
      const page = await api.authenticated<NoticePage>(
        `/notifications?limit=20${next ? `&cursor=${next}` : ''}`,
      );
      if (!current()) return;
      setItems((previous) =>
        next
          ? [
              ...previous,
              ...page.items.filter(
                (item) => !previous.some((old) => old.id === item.id),
              ),
            ]
          : page.items,
      );
      setCount(page.unreadCount);
      setCursor(page.nextCursor);
      setError('');
    } catch (cause) {
      if (!current()) return;
      if (cause instanceof api.ApiError && cause.status === 401)
        expired.current();
      setError('Không thể tải thông báo. Vui lòng thử lại.');
    } finally {
      if (current()) {
        pending.current = false;
        setLoading(false);
      }
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    const timer = window.setTimeout(() => {
      if (alive.current) void load();
    }, 300);
    return () => {
      alive.current = false;
      window.clearTimeout(timer);
    };
  }, [load]);
  useEffect(() => {
    // Keep the badge fresh without resetting a list the user is reading.
    const refresh = () => {
      if (!open && document.visibilityState === 'visible') void load();
    };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [load, open]);
  const syncPanelTop = useCallback(() => {
    const rect = trigger.current?.getBoundingClientRect();
    setPanelTop(computeNotificationPanelTop(rect?.bottom));
  }, []);

  useEffect(() => {
    if (!open) return;
    close.current?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (!area.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    syncPanelTop();
    const viewport = window.visualViewport;
    window.addEventListener('resize', syncPanelTop);
    window.addEventListener('orientationchange', syncPanelTop);
    viewport?.addEventListener('resize', syncPanelTop);
    viewport?.addEventListener('scroll', syncPanelTop);
    return () => {
      window.removeEventListener('resize', syncPanelTop);
      window.removeEventListener('orientationchange', syncPanelTop);
      viewport?.removeEventListener('resize', syncPanelTop);
      viewport?.removeEventListener('scroll', syncPanelTop);
    };
  }, [open, syncPanelTop]);

  function handleSelectNotice(
    item: Notice,
    destination: NotificationDestination | null,
  ) {
    if (!item.readAt && !pending.current)
      void load(undefined, `/notifications/${item.id}/read`);
    if (!destination) return;
    setOpen(false);
    onNavigate?.(destination, item);
  }

  return (
    <div
      className="notification-center"
      ref={area}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (
          event.relatedTarget !== null &&
          !event.currentTarget.contains(event.relatedTarget as Node)
        )
          setOpen(false);
      }}
    >
      <button
        className="notification-bell"
        ref={trigger}
        aria-label={`Thông báo, ${count} chưa đọc`}
        aria-expanded={open}
        aria-controls="notification-panel"
        onClick={() => {
          const nextOpen = !open;
          if (nextOpen) {
            syncPanelTop();
          }
          setOpen(nextOpen);
          if (nextOpen) {
            void load(
              undefined,
              count > 0 ? '/notifications/read-all' : undefined,
            );
          }
        }}
      >
        <Bell size={22} aria-hidden="true" />
        {count > 0 && (
          <span className="notification-badge">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
      {open && (
        <section
          id="notification-panel"
          className="notification-panel"
          aria-label="Trung tâm thông báo"
          style={
            panelTop !== null
              ? ({
                  '--notification-panel-top': `${panelTop}px`,
                } as CSSProperties)
              : undefined
          }
        >
          <div className="notification-heading">
            <div>
              <h2>Thông báo</h2>
              {count > 0 && <p>{count} thông báo chưa đọc</p>}
            </div>
            <button
              ref={close}
              aria-label="Đóng thông báo"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X size={20} />
            </button>
          </div>
          {error && (
            <div className="notification-error" role="alert">
              {error}{' '}
              <button
                disabled={loading}
                onClick={() => void load(undefined, '/notifications/read-all')}
              >
                Thử lại
              </button>
            </div>
          )}
          <div className="notification-list" aria-busy={loading}>
            {!loading && !error && !items.length && (
              <div className="notification-empty">
                <Bell size={30} aria-hidden="true" />
                <strong>Chưa có thông báo</strong>
                <p>
                  Lời mời kết bạn, cuộc gọi nhỡ và kết quả AI sẽ xuất hiện ở
                  đây.
                </p>
              </div>
            )}
            {items.map((item) => {
              const { Icon, tone } = noticeVisual(item.type);
              const actor = resolveNoticeActor(item);
              const formatted = formatNoticeContent(item);
              const destination = resolveNoticeDestination(item);
              return (
                <article
                  key={item.id}
                  className={`notification-item${item.readAt ? '' : ' is-unread'}${destination ? ' is-clickable' : ''}`}
                >
                  <button
                    type="button"
                    className="notification-main"
                    onClick={() => handleSelectNotice(item, destination)}
                  >
                    <span className="notification-visual">
                      {actor ? (
                        <span className="notification-avatar">
                          <Avatar peer={actor} />
                        </span>
                      ) : (
                        <span className={`notification-type is-${tone}`}>
                          <Icon size={20} aria-hidden="true" />
                        </span>
                      )}
                      {actor && (
                        <span
                          className={`notification-kind-badge is-${tone}`}
                          aria-hidden="true"
                        >
                          <Icon size={12} strokeWidth={2.4} />
                        </span>
                      )}
                    </span>
                    <span className="notification-content">
                      <span className="notification-message">
                        {formatted.actorName ? (
                          <>
                            <strong className="notification-actor">
                              {formatted.actorName}
                            </strong>{' '}
                            <span>{formatted.body}</span>
                          </>
                        ) : (
                          <strong>{formatted.body}</strong>
                        )}
                      </span>
                      {formatted.hint && (
                        <span className="notification-hint">
                          {formatted.hint}
                        </span>
                      )}
                      <time
                        dateTime={item.createdAt}
                        title={new Date(item.createdAt).toLocaleString('vi-VN')}
                      >
                        {formatRelativeNoticeTime(item.createdAt)}
                      </time>
                    </span>
                    {!item.readAt && (
                      <span
                        className="notification-dot"
                        aria-label="Chưa đọc"
                      />
                    )}
                  </button>
                </article>
              );
            })}
            {loading && (
              <p className="notification-status" role="status">
                Đang tải thông báo…
              </p>
            )}
            {cursor && (
              <button
                className="notification-more"
                disabled={loading}
                onClick={() => void load(cursor)}
              >
                Xem thông báo cũ hơn
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
