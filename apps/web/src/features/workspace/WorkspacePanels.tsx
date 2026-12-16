import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Laptop,
  LogOut,
  Monitor,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
  X,
} from 'lucide-react';
import { useTransientNotice } from '../../hooks/useTransientNotice';
import * as api from '../../lib/api';
import { messageSummary, type Message } from '../../lib/chat-model';
import './workspace.css';

export function WorkspaceDialog({
  title,
  subtitle,
  icon,
  headerAction,
  className,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  headerAction?: ReactNode;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const closeCallback = useRef(onClose);
  closeCallback.current = onClose;
  function closeDialog() {
    if (closing.current) return;
    closing.current = true;
    // Release the native modal/backdrop as well as the React panel state.
    ref.current?.close();
    closeCallback.current();
  }
  useEffect(() => {
    const focus = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    closing.current = false;
    dialog?.showModal();
    return () => {
      closing.current = true;
      dialog?.close();
      // Restore focus after the modal has left the top layer and React has
      // removed its contents, rather than during the unmount itself.
      queueMicrotask(() => {
        if (focus?.isConnected) focus.focus({ preventScroll: true });
      });
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className={`workspace-dialog${className ? ` ${className}` : ''}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        closeDialog();
      }}
      onClose={closeDialog}
    >
      <header className="workspace-dialog-header">
        <div className="workspace-dialog-title-group">
          {icon && <span className="workspace-dialog-icon">{icon}</span>}
          <div>
            <h2>{title}</h2>
            {subtitle && (
              <p className="workspace-dialog-subtitle">{subtitle}</p>
            )}
          </div>
        </div>
        <div className="workspace-dialog-header-actions">
          {headerAction}
          <button
            type="button"
            className="workspace-dialog-close"
            onClick={closeDialog}
            aria-label="Đóng hộp thoại"
            title="Đóng"
          >
            <X size={18} />
          </button>
        </div>
      </header>
      <div className="workspace-dialog-body">{children}</div>
    </dialog>,
    document.body,
  );
}

interface SessionItem {
  id: string;
  deviceName: string | null;
  current: boolean;
  createdAt: string;
  lastUsedAt?: string;
  expiresAt: string;
}

function formatSessionPresentation(rawName: string | null) {
  const cleaned = (rawName ?? '').trim();
  const normalized =
    cleaned === 'Trình duyệt · iOS'
      ? 'Trình duyệt di động · iPhone (iOS)'
      : cleaned === 'Trình duyệt · Android'
        ? 'Trình duyệt di động · Android'
        : cleaned || 'Thiết bị không xác định';

  const lower = normalized.toLowerCase();
  const kind: 'mobile' | 'tablet' | 'laptop' | 'desktop' = /ipad|tablet/.test(
    lower,
  )
    ? 'tablet'
    : /iphone|ios|android|zalo|messenger/.test(lower)
      ? 'mobile'
      : /mac|macintosh/.test(lower)
        ? 'laptop'
        : 'desktop';

  const platformTag = /pingpong android/i.test(normalized)
    ? 'Ứng dụng Android'
    : /pingpong desktop/i.test(normalized)
      ? 'Ứng dụng Máy tính'
      : /iphone|ipad|ios/i.test(normalized)
        ? 'Thiết bị Apple'
        : /android/i.test(normalized)
          ? 'Thiết bị Android'
          : 'Trình duyệt máy tính';

  return { label: normalized, kind, platformTag };
}

function SessionDeviceGlyph({
  kind,
}: {
  kind: 'mobile' | 'tablet' | 'laptop' | 'desktop';
}) {
  if (kind === 'mobile') return <Smartphone size={20} aria-hidden="true" />;
  if (kind === 'tablet') return <Tablet size={20} aria-hidden="true" />;
  if (kind === 'laptop') return <Laptop size={20} aria-hidden="true" />;
  return <Monitor size={20} aria-hidden="true" />;
}

function formatRelativeActivity(iso?: string): string {
  if (!iso) return 'Hoạt động gần đây';
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return 'Hoạt động gần đây';
  const diffSec = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (diffSec < 90) return 'Vừa hoạt động';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Hoạt động ${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `Hoạt động ${diffHour} giờ trước`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `Hoạt động ${diffDay} ngày trước`;
  return `Hoạt động ${new Date(time).toLocaleDateString('vi-VN')}`;
}

function formatLoginTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${hh}:${mm} · ${dd}/${mo}/${yyyy}`;
}

export function SessionsPanel({
  onClose,
  onExpired,
}: {
  onClose: () => void;
  onExpired?: () => void;
}) {
  const [items, setItems] = useState<SessionItem[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useTransientNotice();
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setError('');
    try {
      const res = await api.authenticated<{ items: SessionItem[] }>(
        '/auth/sessions',
      );
      setItems(res.items);
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401) {
        onExpiredRef.current?.();
        return;
      }
      setError(api.errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  async function revokeSingle(session: SessionItem) {
    if (session.current || revokingId || revokingAll) return;
    setRevokingId(session.id);
    setError('');
    try {
      await api.authenticated(
        `/auth/sessions/${session.id}`,
        undefined,
        'DELETE',
      );
      setItems((prev) => prev.filter((item) => item.id !== session.id));
      const { label } = formatSessionPresentation(session.deviceName);
      setNotice(`Đã đăng xuất từ xa khỏi ${label}.`);
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401) {
        onExpiredRef.current?.();
        return;
      }
      setError(api.errorMessage(e));
    } finally {
      setRevokingId(null);
    }
  }

  async function revokeAllOthers() {
    if (revokingAll || revokingId) return;
    setRevokingAll(true);
    setError('');
    try {
      const res = await api.authenticated<{
        success: boolean;
        revokedCount: number;
      }>('/auth/sessions', undefined, 'DELETE');
      setConfirmRevokeAll(false);
      setItems((prev) => prev.filter((item) => item.current));
      setNotice(
        res.revokedCount > 0
          ? `Đã đăng xuất khỏi tất cả ${res.revokedCount} thiết bị khác.`
          : 'Không có thiết bị nào khác cần đăng xuất.',
      );
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401) {
        onExpiredRef.current?.();
        return;
      }
      setError(api.errorMessage(e));
    } finally {
      setRevokingAll(false);
    }
  }

  const currentSession = items.find((s) => s.current) ?? null;
  const otherSessions = items.filter((s) => !s.current);

  return (
    <WorkspaceDialog
      className="sessions-dialog"
      title="Thiết bị đang đăng nhập"
      subtitle="Kiểm soát các thiết bị đang có quyền truy cập vào tài khoản PingPong của bạn."
      icon={<ShieldCheck size={20} />}
      headerAction={
        <button
          type="button"
          className="workspace-dialog-icon-btn"
          disabled={loading || revokingAll || Boolean(revokingId)}
          onClick={() => void load(true)}
          aria-label="Làm mới danh sách thiết bị"
          title="Làm mới"
        >
          <RotateCw size={16} className={loading ? 'is-spinning' : ''} />
        </button>
      }
      onClose={onClose}
    >
      {error && (
        <div className="sessions-banner is-error" role="alert">
          <ShieldAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="sessions-banner is-success" role="status">
          <CheckCircle2 size={16} />
          <span>{notice}</span>
        </div>
      )}

      {loading && !items.length ? (
        <div className="sessions-loading" role="status">
          <RotateCw size={20} className="is-spinning" />
          <span>Đang kiểm tra các phiên đăng nhập hoạt động…</span>
        </div>
      ) : (
        <div className="sessions-stack">
          {currentSession && (
            <section
              className="sessions-section"
              aria-label="Thiết bị hiện tại"
            >
              <h3 className="sessions-section-label">Thiết bị này</h3>
              {(() => {
                const info = formatSessionPresentation(
                  currentSession.deviceName,
                );
                return (
                  <article className="session-card is-current">
                    <span className="session-device-icon is-current">
                      <SessionDeviceGlyph kind={info.kind} />
                    </span>
                    <div className="session-card-info">
                      <div className="session-title-row">
                        <strong>{info.label}</strong>
                        <span className="session-live-pill">
                          <i aria-hidden="true" />
                          Đang sử dụng
                        </span>
                      </div>
                      <p className="session-meta-line">
                        <span>{info.platformTag}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Đăng nhập{' '}
                          {formatLoginTimestamp(currentSession.createdAt)}
                        </span>
                      </p>
                    </div>
                  </article>
                );
              })()}
            </section>
          )}

          <section
            className="sessions-section"
            aria-label="Các phiên đăng nhập khác"
          >
            <div className="sessions-section-head">
              <h3 className="sessions-section-label">
                Thiết bị đã đăng nhập khác ({otherSessions.length})
              </h3>
              {otherSessions.length > 0 && !confirmRevokeAll && (
                <button
                  type="button"
                  className="sessions-revoke-all-trigger"
                  disabled={revokingAll || Boolean(revokingId)}
                  onClick={() => setConfirmRevokeAll(true)}
                >
                  <LogOut size={14} />
                  Đăng xuất tất cả thiết bị khác
                </button>
              )}
            </div>

            {confirmRevokeAll && otherSessions.length > 0 && (
              <div
                className="sessions-confirm-box"
                role="region"
                aria-label="Xác nhận đăng xuất hàng loạt"
              >
                <div className="sessions-confirm-text">
                  <ShieldAlert size={17} />
                  <div>
                    <strong>
                      Đăng xuất khỏi tất cả {otherSessions.length} thiết bị
                      khác?
                    </strong>
                    <p>
                      Mọi trình duyệt và điện thoại khác sẽ bị ngắt kết nối ngay
                      lập tức. Thiết bị bạn đang dùng không bị ảnh hưởng.
                    </p>
                  </div>
                </div>
                <div className="sessions-confirm-actions">
                  <button
                    type="button"
                    className="session-btn-danger"
                    disabled={revokingAll}
                    onClick={() => void revokeAllOthers()}
                  >
                    <LogOut size={14} />
                    {revokingAll
                      ? 'Đang thu hồi…'
                      : 'Xác nhận đăng xuất tất cả'}
                  </button>
                  <button
                    type="button"
                    className="session-btn-ghost"
                    disabled={revokingAll}
                    onClick={() => setConfirmRevokeAll(false)}
                  >
                    Hủy
                  </button>
                </div>
              </div>
            )}

            {otherSessions.length === 0 ? (
              <div className="sessions-safe-empty">
                <span className="sessions-safe-icon">
                  <ShieldCheck size={20} />
                </span>
                <div>
                  <strong>Chỉ có thiết bị này đang đăng nhập</strong>
                  <p>
                    Tài khoản của bạn hiện không mở trên bất kỳ trình duyệt hay
                    điện thoại nào khác.
                  </p>
                </div>
              </div>
            ) : (
              <div className="sessions-other-list">
                {otherSessions.map((session) => {
                  const info = formatSessionPresentation(session.deviceName);
                  const isRevoking = revokingId === session.id;
                  return (
                    <article className="session-card" key={session.id}>
                      <span className="session-device-icon">
                        <SessionDeviceGlyph kind={info.kind} />
                      </span>
                      <div className="session-card-info">
                        <div className="session-title-row">
                          <strong>{info.label}</strong>
                          <span className="session-platform-tag">
                            {info.platformTag}
                          </span>
                        </div>
                        <p className="session-meta-line">
                          <span className="session-activity">
                            {formatRelativeActivity(
                              session.lastUsedAt ?? session.createdAt,
                            )}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Đăng nhập {formatLoginTimestamp(session.createdAt)}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        className="session-revoke-btn"
                        disabled={isRevoking || revokingAll}
                        onClick={() => void revokeSingle(session)}
                      >
                        <LogOut size={14} />
                        <span>{isRevoking ? 'Đang gỡ…' : 'Đăng xuất'}</span>
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </WorkspaceDialog>
  );
}
type SearchHit = Pick<
  Message,
  'id' | 'conversationId' | 'senderId' | 'body' | 'createdAt' | 'sequence'
>;
export function MessageSearch({
  conversationId,
  onClose,
  onJumpToMessage,
}: {
  conversationId: string;
  onClose: () => void;
  onJumpToMessage: (messageId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<SearchHit[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState('');
  async function search(next?: string) {
    if (busy || !query.trim()) return;
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({
        query: next ? searched : query.trim(),
        limit: '20',
        conversationId,
        ...(next ? { cursor: next } : {}),
      });
      const result = await api.authenticated<{
        items: SearchHit[];
        nextCursor: string | null;
      }>(`/messages/search?${params}`);
      setItems((old) => (next ? [...old, ...result.items] : result.items));
      setCursor(result.nextCursor);
      if (!next) setSearched(query.trim());
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <WorkspaceDialog title="Tìm trong cuộc trò chuyện" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <label>
          Từ khóa trong cuộc trò chuyện này
          <input
            autoFocus
            value={query}
            maxLength={200}
            placeholder="Nhập từ khóa tin nhắn…"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button disabled={busy || !query.trim()}>Tìm kiếm</button>
      </form>
      <p>
        Chỉ tìm các tin nhắn trong cuộc trò chuyện này (không phân biệt dấu).
      </p>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Đang tìm…</p>}
      {!busy && searched && !items.length && (
        <p>Không tìm thấy tin nhắn phù hợp trong cuộc trò chuyện này.</p>
      )}
      {items.map((m) => (
        <article className="workspace-card" key={m.id}>
          <p className="workspace-message">{m.body}</p>
          <time>{new Date(m.createdAt).toLocaleString('vi-VN')}</time>
          <div>
            <button
              type="button"
              disabled={busy}
              onClick={() => onJumpToMessage(m.id)}
            >
              Đi tới tin nhắn
            </button>
          </div>
        </article>
      ))}
      {cursor && (
        <button disabled={busy} onClick={() => void search(cursor)}>
          Xem thêm kết quả
        </button>
      )}
    </WorkspaceDialog>
  );
}
interface Poll {
  id: string;
  creatorId: string;
  question: string;
  options: { text: string; count: number }[];
  multiple: boolean;
  closedAt: string | null;
  selected: number[];
  voters: number;
}
function PollCard({
  poll,
  userId,
  canManage = false,
  onRefresh,
  base,
}: {
  poll: Poll;
  userId: string;
  canManage?: boolean;
  onRefresh: () => Promise<void>;
  base: string;
}) {
  const [selected, setSelected] = useState(poll.selected);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setSelected(poll.selected), [poll.selected]);
  async function act(close = false) {
    setBusy(true);
    setError('');
    try {
      await api.authenticated(
        `${base}/polls/${poll.id}/${close ? 'close' : 'vote'}`,
        close ? undefined : { options: selected },
        close ? 'POST' : 'PUT',
      );
      await onRefresh();
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="workspace-card">
      <h3>{poll.question}</h3>
      <p>
        {poll.multiple ? 'Chọn nhiều phương án' : 'Chọn một phương án'} ·{' '}
        {poll.voters} người bình chọn {poll.closedAt && '· Đã đóng'}
      </p>
      <fieldset disabled={busy || !!poll.closedAt}>
        <legend>Phương án bình chọn</legend>
        {poll.options.map((o, i) => (
          <label className="workspace-choice" key={i}>
            <input
              type="checkbox"
              checked={selected.includes(i)}
              onChange={() =>
                setSelected((old) =>
                  old.includes(i)
                    ? old.filter((v) => v !== i)
                    : poll.multiple
                      ? [...old, i]
                      : [i],
                )
              }
            />
            {o.text}
            <span>{o.count} phiếu</span>
          </label>
        ))}
      </fieldset>
      {!poll.closedAt && (
        <button disabled={busy} onClick={() => void act()}>
          {selected.length ? 'Lưu bình chọn' : 'Rút bình chọn'}
        </button>
      )}
      {!poll.closedAt && (poll.creatorId === userId || canManage) && (
        <button disabled={busy} onClick={() => void act(true)}>
          Đóng bình chọn
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}
export function GroupTools({
  conversationId,
  isGroup = true,
  canManage = false,
  userId,
  onClose,
  onJumpToMessage,
}: {
  conversationId: string;
  isGroup?: boolean;
  canManage?: boolean;
  userId: string;
  onClose: () => void;
  onJumpToMessage?: (messageId: string) => void;
}) {
  const base = `/conversations/${conversationId}`;
  const [pins, setPins] = useState<Message[]>([]);
  const [polls, setPolls] = useState<Poll[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState('');
  const [multiple, setMultiple] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const key = useRef(crypto.randomUUID());
  async function load(next?: string) {
    try {
      const [p, result] = await Promise.all([
        api.authenticated<{ items: Message[] }>(`${base}/pins`),
        isGroup
          ? api.authenticated<{ items: Poll[]; nextCursor: string | null }>(
              `${base}/polls?limit=20${next ? `&cursor=${next}` : ''}`,
            )
          : Promise.resolve({ items: [] as Poll[], nextCursor: null }),
      ]);
      setPins(p.items);
      setPolls((old) => (next ? [...old, ...result.items] : result.items));
      setCursor(result.nextCursor);
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [conversationId, isGroup]);
  async function create() {
    setBusy(true);
    setError('');
    try {
      await api.authenticated(`${base}/polls`, {
        clientRequestId: key.current,
        question: question.trim(),
        options: options
          .split('\n')
          .map((o) => o.trim())
          .filter(Boolean),
        multiple,
      });
      key.current = crypto.randomUUID();
      setQuestion('');
      setOptions('');
      await load();
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <WorkspaceDialog
      title={isGroup ? 'Ghim & bình chọn' : 'Tin nhắn đã ghim'}
      onClose={onClose}
    >
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Đang tải…</p>}
      <h3>Tin nhắn đã ghim</h3>
      <p>
        {isGroup
          ? 'Mọi thành viên trong nhóm đều có thể ghim hoặc bỏ ghim tin nhắn.'
          : 'Cả hai người đều có thể ghim hoặc bỏ ghim tin nhắn.'}
      </p>
      {!loading && !pins.length && <p>Chưa có tin được ghim.</p>}
      <div className="pinned-dialog-list">
        {pins.map((m, idx) => (
          <article className="pinned-card" key={m.id}>
            <div className="pinned-card-header">
              <div className="pinned-card-author">
                <strong>Tin nhắn đã ghim</strong>
                <time dateTime={m.createdAt}>
                  {new Date(m.createdAt).toLocaleString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                  })}
                </time>
              </div>
              <span className="pinned-card-index">#{idx + 1}</span>
            </div>
            <div className="pinned-card-body" style={{ cursor: 'default' }}>
              <p>
                {m.content?.fileName
                  ? `${messageSummary(m)} · ${m.content.fileName}`
                  : messageSummary(m)}
              </p>
            </div>
            <div className="pinned-card-footer">
              <button
                type="button"
                className="pinned-action-btn is-jump"
                disabled={busy}
                onClick={() => {
                  if (onJumpToMessage) {
                    onJumpToMessage(m.id);
                    return;
                  }
                  const el = document.querySelector<HTMLElement>(
                    `[data-message-id="${m.id}"]`,
                  );
                  if (el) {
                    onClose();
                    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    el.classList.add('pin-highlight');
                    window.setTimeout(
                      () => el.classList.remove('pin-highlight'),
                      2500,
                    );
                  }
                }}
              >
                <span>Đi tới tin nhắn</span>
              </button>
              <button
                type="button"
                className="pinned-action-btn is-unpin"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api.authenticated(
                      `${base}/pins/${m.id}`,
                      undefined,
                      'DELETE',
                    );
                    window.dispatchEvent(
                      new CustomEvent('chat:pins', {
                        detail: conversationId,
                      }),
                    );
                    await load();
                  } catch (e) {
                    setError(api.errorMessage(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <span>Bỏ ghim</span>
              </button>
            </div>
          </article>
        ))}
      </div>
      {isGroup && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <h3>Tạo bình chọn</h3>
            <label>
              Câu hỏi
              <input
                required
                maxLength={300}
                value={question}
                onChange={(e) => {
                  key.current = crypto.randomUUID();
                  setQuestion(e.target.value);
                }}
              />
            </label>
            <label>
              Phương án (2–10 dòng, mỗi dòng một phương án)
              <textarea
                required
                value={options}
                maxLength={1510}
                onChange={(e) => {
                  key.current = crypto.randomUUID();
                  setOptions(e.target.value);
                }}
              />
            </label>
            <label className="workspace-choice">
              <input
                type="checkbox"
                checked={multiple}
                onChange={(e) => {
                  key.current = crypto.randomUUID();
                  setMultiple(e.target.checked);
                }}
              />
              Cho phép chọn nhiều
            </label>
            <button disabled={busy}>Tạo bình chọn</button>
          </form>
          <button disabled={busy} onClick={() => void load()}>
            Cập nhật kết quả
          </button>
          {polls.map((p) => (
            <PollCard
              key={p.id}
              poll={p}
              userId={userId}
              canManage={canManage}
              base={base}
              onRefresh={() => load()}
            />
          ))}
          {cursor && (
            <button disabled={busy} onClick={() => void load(cursor)}>
              Xem thêm bình chọn
            </button>
          )}
        </>
      )}
    </WorkspaceDialog>
  );
}
