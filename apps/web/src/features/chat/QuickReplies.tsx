import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, X, Zap } from 'lucide-react';
import './quick-replies.css';

export interface QuickReplyTemplate {
  id: string;
  shortcut: string;
  body: string;
}

const DEFAULT_TEMPLATES: QuickReplyTemplate[] = [
  {
    id: 'seed-hello',
    shortcut: 'chao',
    body: 'Xin chào! Mình có thể hỗ trợ gì cho bạn hôm nay?',
  },
  {
    id: 'seed-busy',
    shortcut: 'hen',
    body: 'Mình đã nhận được tin nhắn, lát nữa xong việc mình phản hồi ngay nhé!',
  },
];

function storageKey(userId: string) {
  return `pp:quick-replies:${userId}`;
}

function loadTemplates(userId: string): QuickReplyTemplate[] {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return DEFAULT_TEMPLATES;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_TEMPLATES;
    return parsed
      .filter((item): item is QuickReplyTemplate =>
        Boolean(
          item &&
          typeof item === 'object' &&
          typeof (item as QuickReplyTemplate).id === 'string' &&
          typeof (item as QuickReplyTemplate).shortcut === 'string' &&
          typeof (item as QuickReplyTemplate).body === 'string',
        ),
      )
      .slice(0, 50);
  } catch {
    return DEFAULT_TEMPLATES;
  }
}

export function useQuickReplies(userId: string, limit: number) {
  const [templates, setTemplates] = useState<QuickReplyTemplate[]>(() =>
    loadTemplates(userId),
  );

  useEffect(() => {
    setTemplates(loadTemplates(userId));
  }, [userId]);

  function persist(next: QuickReplyTemplate[]) {
    setTemplates(next);
    try {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
    } catch {
      // Ignore storage quota issues.
    }
  }

  const activeTemplates = templates.slice(0, limit);

  function addTemplate(rawShortcut: string, rawBody: string): string | null {
    if (activeTemplates.length >= limit) {
      return `Gói hiện tại lưu tối đa ${limit} mẫu. Nâng cấp PingPong Business để mở tới 50 mẫu tin nhắn nhanh.`;
    }
    const shortcut = rawShortcut
      .trim()
      .replace(/^\/+/, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const body = rawBody.trim();
    if (!shortcut || shortcut.length > 24) {
      return 'Phím tắt gồm 1–24 ký tự chữ không dấu hoặc số (ví dụ: stk, diachi).';
    }
    if (!body || body.length > 1000) {
      return 'Nội dung tin nhắn nhanh cần từ 1 đến 1.000 ký tự.';
    }
    if (activeTemplates.some((item) => item.shortcut === shortcut)) {
      return `Phím tắt /${shortcut} đã tồn tại.`;
    }
    persist([
      ...activeTemplates,
      { id: crypto.randomUUID(), shortcut, body },
      ...templates.slice(limit),
    ]);
    return null;
  }

  function removeTemplate(id: string) {
    persist(templates.filter((item) => item.id !== id));
  }

  return { templates: activeTemplates, limit, addTemplate, removeTemplate };
}

export function QuickRepliesManager({
  templates,
  limit,
  disabled,
  onPick,
  onAdd,
  onRemove,
}: {
  templates: QuickReplyTemplate[];
  limit: number;
  disabled?: boolean;
  onPick: (body: string) => void;
  onAdd: (shortcut: string, body: string) => string | null;
  onRemove: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [shortcut, setShortcut] = useState('');
  const [content, setContent] = useState('');
  const [formError, setFormError] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{
    bottom: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({
    bottom: 72,
    left: 12,
    width: 340,
    maxHeight: 360,
  });

  const syncPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const offsetTop = window.visualViewport?.offsetTop ?? 0;
    const offsetLeft = window.visualViewport?.offsetLeft ?? 0;
    const width = Math.max(200, Math.min(340, Math.floor(viewportWidth - 24)));
    const minLeft = Math.round(offsetLeft + 12);
    const maxLeft = Math.max(
      minLeft,
      Math.round(offsetLeft + viewportWidth - width - 12),
    );
    const left = Math.max(
      minLeft,
      Math.min(Math.round(rect.right - width), maxLeft),
    );
    const bottom = Math.max(12, Math.round(window.innerHeight - rect.top + 10));
    const maxHeight = Math.max(
      160,
      Math.round(Math.min(viewportHeight - 24, rect.top - offsetTop - 22)),
    );
    setCoords({ bottom, left, width, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    syncPosition();
  }, [open, syncPosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const visualViewport = window.visualViewport;
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', syncPosition);
    window.addEventListener('scroll', syncPosition, true);
    visualViewport?.addEventListener('resize', syncPosition);
    visualViewport?.addEventListener('scroll', syncPosition);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', syncPosition);
      window.removeEventListener('scroll', syncPosition, true);
      visualViewport?.removeEventListener('resize', syncPosition);
      visualViewport?.removeEventListener('scroll', syncPosition);
    };
  }, [open, syncPosition]);

  const atCapacity = templates.length >= limit;

  return (
    <div className="quick-replies-wrap">
      <button
        ref={triggerRef}
        type="button"
        className={`composer-emoji quick-replies-trigger${open ? ' is-open' : ''}`}
        disabled={disabled}
        title="Tin nhắn nhanh"
        aria-label="Tin nhắn nhanh"
        aria-expanded={open}
        onClick={() => {
          setOpen((prev) => !prev);
          setFormError('');
        }}
      >
        <Zap size={18} aria-hidden="true" />
      </button>

      {open &&
        !disabled &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            className="quick-replies-popover"
            style={{
              bottom: `${coords.bottom}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              maxHeight: `${coords.maxHeight}px`,
            }}
            role="dialog"
            aria-label="Quản lý tin nhắn nhanh"
          >
            <div className="quick-replies-head">
              <div>
                <strong>Tin nhắn nhanh</strong>
                <span className="quick-replies-quota">
                  {templates.length}/{limit} mẫu
                </span>
              </div>
              <div className="quick-replies-head-actions">
                <button
                  type="button"
                  className="quick-replies-add-toggle"
                  onClick={() => {
                    setAdding((prev) => !prev);
                    setFormError('');
                  }}
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>{adding ? 'Đóng' : 'Thêm mẫu'}</span>
                </button>
                <button
                  type="button"
                  className="quick-replies-icon-btn"
                  aria-label="Đóng tin nhắn nhanh"
                  onClick={() => setOpen(false)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            {adding && (
              <div className="quick-replies-form">
                <div className="quick-replies-shortcut-field">
                  <span>/</span>
                  <input
                    value={shortcut}
                    maxLength={24}
                    placeholder="Từ khóa gợi nhớ (vd: stk, noiquy)"
                    aria-label="Phím tắt tin nhắn nhanh"
                    onChange={(e) => setShortcut(e.target.value)}
                  />
                </div>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={content}
                  placeholder="Nội dung mẫu câu sẽ chèn vào khung chat…"
                  aria-label="Nội dung tin nhắn nhanh"
                  onChange={(e) => setContent(e.target.value)}
                />
                {formError && (
                  <p className="quick-replies-error" role="alert">
                    {formError}
                  </p>
                )}
                <button
                  type="button"
                  className="quick-replies-save-btn"
                  onClick={() => {
                    const err = onAdd(shortcut, content);
                    if (err) {
                      setFormError(err);
                      return;
                    }
                    setShortcut('');
                    setContent('');
                    setFormError('');
                    setAdding(false);
                  }}
                >
                  Lưu mẫu tin nhắn
                </button>
              </div>
            )}

            {atCapacity && !adding && limit < 50 && (
              <p className="quick-replies-upsell">
                Đã dùng tối đa {limit} mẫu của gói hiện tại. Nâng cấp{' '}
                <strong>PingPong Business</strong> để lưu tới 50 mẫu câu.
              </p>
            )}

            {!templates.length ? (
              <p className="quick-replies-empty">
                Chưa có mẫu tin nhắn nhanh nào. Bấm <strong>Thêm mẫu</strong> để
                lưu sẵn các câu trả lời thường dùng.
              </p>
            ) : (
              <ul className="quick-replies-list">
                {templates.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="quick-replies-item"
                      onClick={() => {
                        onPick(item.body);
                        setOpen(false);
                      }}
                    >
                      <code>/{item.shortcut}</code>
                      <span>{item.body}</span>
                    </button>
                    <button
                      type="button"
                      className="quick-replies-delete"
                      aria-label={`Xóa mẫu /${item.shortcut}`}
                      title="Xóa mẫu"
                      onClick={() => onRemove(item.id)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <p className="quick-replies-tip">
              Mẹo: gõ <code>/</code> ở đầu ô nhập tin nhắn để gọi nhanh mẫu câu.
            </p>
          </div>,
          document.body,
        )}
    </div>
  );
}
