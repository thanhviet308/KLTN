import { saveToCloud } from '@chat/contracts/cloud';
import { useTransientNotice } from '../../hooks/useTransientNotice';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  CloudUpload,
  Copy,
  Flag,
  Forward,
  Languages,
  Pencil,
  Pin,
  PinOff,
  Reply,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import * as api from '../../lib/api';
import type { Message } from '../../lib/chat-model';
import { ReportDialog, type ReportTarget } from '../reports/ReportDialog';
import {
  MESSAGE_REACTION_EMOJIS,
  type MessageReactionController,
} from './MessageReactions';
import {
  copyPlainText,
  summarizeMessageForSheet,
} from './touch-message-gestures';
import './message-actions.css';

export function MessageActions({
  message,
  isCloud,
  pinned,
  mine,
  senderName,
  gameTitle,
  mobileSheetOpen = false,
  onCloseMobileSheet,
  reactions,
  onUpdate,
  onReply,
  onReact,
  onAi,
  onTranscribeVoice,
}: {
  message: Message;
  pinned?: boolean;
  mine: boolean;
  isCloud?: boolean;
  isGroup?: boolean;
  senderName?: string;
  gameTitle?: string;
  mobileSheetOpen?: boolean;
  onCloseMobileSheet?: () => void;
  reactions?: MessageReactionController;
  onUpdate: (message: Message) => void;
  onReply: (message: Message) => void;
  onReact: () => void;
  onAi?: (kind: 'replies' | 'translate') => void;
  onTranscribeVoice?: () => void;
}) {
  const isText = !message.type || message.type === 'text';
  const [toastNotice, setToastNotice] = useTransientNotice('', 2800);
  const [report, setReport] = useState<ReportTarget>();
  const [mode, setMode] = useState<'forward' | 'edit' | 'recall'>();
  const [menu, setMenu] = useState<{ left: number; top: number }>();
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  const sheetElement = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    menuElement.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const dismiss = (event: PointerEvent) => {
      if (
        !menuElement.current?.contains(event.target as Node) &&
        !menuButton.current?.contains(event.target as Node)
      )
        setMenu(undefined);
    };
    const reposition = () => setMenu(undefined);
    document.addEventListener('pointerdown', dismiss);
    window.addEventListener('resize', reposition);
    document.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('resize', reposition);
      document.removeEventListener('scroll', reposition, true);
    };
  }, [menu]);
  useEffect(() => {
    if (!mobileSheetOpen) return;
    sheetElement.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [mobileSheetOpen]);
  function toggleMenu() {
    if (menu) {
      setMenu(undefined);
      return;
    }
    const bounds = menuButton.current!.getBoundingClientRect();
    const height =
      (mine && isText && !gameTitle ? 136 : mine ? 92 : 56) +
      (isText && onAi ? 88 : 0) +
      (message.type === 'voice' && onTranscribeVoice ? 44 : 0) +
      (!mine ? (message.type === 'image' ? 132 : 88) : 0) +
      44 +
      (!isCloud && message.type !== 'call' ? 44 : 0);
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    setMenu({
      left: Math.max(8, Math.min(bounds.right - 204, vw - 212)),
      top: Math.max(
        8,
        bounds.top > height + 18
          ? bounds.top - height - 8
          : Math.min(bounds.bottom + 8, vh - height - 8),
      ),
    });
  }
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [version, setVersion] = useState<string | null>(null);
  const [targets, setTargets] = useState<{ id: string; title: string }[]>([]);
  const [target, setTarget] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const keys = useRef(new Map<string, string>());
  const closeButton = useRef<HTMLButtonElement>(null);
  async function loadTargets(next?: string) {
    const page = await api.authenticated<{
      items: { id: string; title: string | null; type: string }[];
      nextCursor: string | null;
    }>(`/conversations?limit=50${next ? `&cursor=${next}` : ''}`);
    const rows = await Promise.all(
      page.items
        .filter((item) => item.id !== message.conversationId)
        .map(async (item) => {
          if (item.title) return { id: item.id, title: item.title };
          const members = await api.authenticated<{
            items: { user: { displayName: string } }[];
          }>(`/conversations/${item.id}/members?limit=2`);
          return {
            id: item.id,
            title: members.items
              .map((member) => member.user.displayName)
              .join(' & '),
          };
        }),
    );
    setTargets((previous) => (next ? [...previous, ...rows] : rows));
    setCursor(page.nextCursor);
  }
  async function open(action: 'forward' | 'edit' | 'recall') {
    setMenu(undefined);
    setMode(action);
    setReady(false);
    setError('');
    setBusy(true);
    setTarget('');
    keys.current.clear();
    setTimeout(() => closeButton.current?.focus(), 0);
    try {
      const result = await api.authenticated<{ message: Message }>(
        `/conversations/${message.conversationId}/messages/${message.id}`,
      );
      onUpdate(result.message);
      if (result.message.deletedAt)
        throw new Error('Tin nhắn đã được thu hồi.');
      setText(result.message.body ?? '');
      setVersion(result.message.editedAt ?? null);
      if (action === 'forward') {
        setTargets([]);
        await loadTargets();
      }
      setReady(true);
    } catch (e) {
      setError(
        e instanceof api.ApiError
          ? api.errorMessage(e)
          : 'Tin nhắn không còn khả dụng.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (busy || !ready) return;
    if (mode === 'forward' && !target) {
      setError('Chọn cuộc trò chuyện muốn chuyển tiếp.');
      return;
    }
    if (mode === 'edit' && (!text.trim() || text.length > 10000)) {
      setError('Tin nhắn cần từ 1 đến 10.000 ký tự.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (mode === 'forward') {
        const key = keys.current.get(target) ?? crypto.randomUUID();
        keys.current.set(target, key);
        await api.authenticated(
          `/conversations/${message.conversationId}/messages/${message.id}/forward`,
          { conversationId: target, clientMessageId: key },
        );
      } else {
        const result = await api.authenticated<{ message: Message }>(
          `/conversations/${message.conversationId}/messages/${message.id}`,
          mode === 'edit'
            ? { body: text, expectedEditedAt: version }
            : undefined,
          mode === 'edit' ? 'PATCH' : 'DELETE',
        );
        onUpdate(result.message);
      }
      setMode(undefined);
    } catch (e) {
      if (e instanceof api.ApiError && e.code === 'MESSAGE_EDIT_CONFLICT') {
        setError(
          'Tin đã được sửa ở nơi khác. Đóng và mở lại để xem phiên bản mới.',
        );
      } else setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (message.deletedAt) return null;

  const closeOverlays = () => {
    setMenu(undefined);
    onCloseMobileSheet?.();
  };

  async function saveCloudItem() {
    closeOverlays();
    if (busy) return;
    setBusy(true);
    try {
      const key = keys.current.get('cloud') ?? crypto.randomUUID();
      keys.current.set('cloud', key);
      await saveToCloud(api.authenticated, message, key);
      keys.current.delete('cloud');
      setToastNotice('Đã lưu vào PingPong Cloud.');
    } catch (e) {
      setToastNotice(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function togglePin() {
    closeOverlays();
    try {
      await api.authenticated(
        `/conversations/${message.conversationId}/pins/${message.id}`,
        undefined,
        pinned ? 'DELETE' : 'PUT',
      );
      setError('');
      setToastNotice(
        pinned ? '📌 Đã bỏ ghim tin nhắn.' : '📌 Đã ghim tin nhắn.',
      );
      window.dispatchEvent(
        new CustomEvent('chat:pins', {
          detail: message.conversationId,
        }),
      );
    } catch (e) {
      setToastNotice(api.errorMessage(e));
    }
  }

  interface ActionEntry {
    key: string;
    label: string;
    icon: ReactNode;
    danger?: boolean;
    mobileOnly?: boolean;
    onSelect: () => void;
  }

  const actions: ActionEntry[] = [
    {
      key: 'reply',
      label: 'Trả lời',
      icon: <Reply size={18} aria-hidden="true" />,
      mobileOnly: true,
      onSelect: () => {
        closeOverlays();
        onReply(message);
      },
    },
    ...(isText && message.body?.trim()
      ? [
          {
            key: 'copy',
            label: 'Sao chép',
            icon: <Copy size={18} aria-hidden="true" />,
            mobileOnly: true,
            onSelect: () => {
              closeOverlays();
              void copyPlainText(message.body ?? '').then((ok) =>
                setToastNotice(
                  ok
                    ? '📋 Đã sao chép tin nhắn.'
                    : 'Không thể sao chép tự động trên trình duyệt này.',
                ),
              );
            },
          },
        ]
      : []),
    {
      key: 'pin',
      label: pinned ? 'Bỏ ghim tin nhắn' : 'Ghim tin nhắn',
      icon: pinned ? (
        <PinOff size={18} aria-hidden="true" />
      ) : (
        <Pin size={18} aria-hidden="true" />
      ),
      onSelect: () => void togglePin(),
    },
    ...(!isCloud && message.type !== 'call'
      ? [
          {
            key: 'cloud',
            label: 'Lưu vào Cloud',
            icon: <CloudUpload size={18} aria-hidden="true" />,
            onSelect: () => void saveCloudItem(),
          },
        ]
      : []),
    ...(message.type !== 'call'
      ? [
          {
            key: 'forward',
            label: 'Chuyển tiếp',
            icon: <Forward size={18} aria-hidden="true" />,
            onSelect: () => {
              closeOverlays();
              void open('forward');
            },
          },
        ]
      : []),
    ...(message.type === 'voice' && onTranscribeVoice
      ? [
          {
            key: 'ai-transcribe',
            label: 'Chép lời với AI',
            icon: <Sparkles size={18} aria-hidden="true" />,
            onSelect: () => {
              closeOverlays();
              onTranscribeVoice();
            },
          },
        ]
      : []),
    ...(isText && onAi
      ? [
          {
            key: 'ai-replies',
            label: 'Gợi ý trả lời với AI',
            icon: <Sparkles size={18} aria-hidden="true" />,
            onSelect: () => {
              closeOverlays();
              onAi('replies');
            },
          },
          {
            key: 'ai-translate',
            label: 'Dịch tin nhắn',
            icon: <Languages size={18} aria-hidden="true" />,
            onSelect: () => {
              closeOverlays();
              onAi('translate');
            },
          },
        ]
      : []),
    ...(mine && isText && !gameTitle
      ? [
          {
            key: 'edit',
            label: 'Sửa tin nhắn',
            icon: <Pencil size={18} aria-hidden="true" />,
            onSelect: () => {
              closeOverlays();
              void open('edit');
            },
          },
        ]
      : []),
    ...(mine
      ? [
          {
            key: 'recall',
            label: isCloud ? 'Xóa khỏi Cloud' : 'Thu hồi',
            icon: <Trash2 size={18} aria-hidden="true" />,
            danger: true,
            onSelect: () => {
              closeOverlays();
              void open('recall');
            },
          },
        ]
      : [
          {
            key: 'report-message',
            label: 'Báo cáo tin nhắn',
            icon: <Flag size={18} aria-hidden="true" />,
            onSelect: () => {
              closeOverlays();
              setReport({
                targetType: 'message',
                targetId: message.id,
                label: 'Báo cáo tin nhắn',
              });
            },
          },
          ...(message.type === 'image' && message.content?.attachmentId
            ? [
                {
                  key: 'report-image',
                  label: 'Báo cáo ảnh',
                  icon: <Flag size={18} aria-hidden="true" />,
                  onSelect: () => {
                    closeOverlays();
                    setReport({
                      targetType: 'attachment',
                      targetId: message.content!.attachmentId!,
                      label: 'Báo cáo ảnh',
                    });
                  },
                },
              ]
            : []),
          {
            key: 'report-sender',
            label: 'Báo cáo người gửi',
            icon: <Flag size={18} aria-hidden="true" />,
            onSelect: () => {
              closeOverlays();
              setReport({
                targetType: 'user',
                targetId: message.senderId,
                label: 'Báo cáo người gửi',
              });
            },
          },
        ]),
  ];

  const desktopActions = actions.filter((entry) => !entry.mobileOnly);

  return (
    <>
      <div className={`message-tools${menu ? ' menu-open' : ''}`}>
        <button
          type="button"
          data-tooltip="Bày tỏ cảm xúc"
          aria-label="Bày tỏ cảm xúc"
          onClick={onReact}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M8 14c2 3 6 3 8 0" />
            <path d="M8 9h1m6 0h1" />
          </svg>
        </button>
        <button
          type="button"
          data-tooltip="Trả lời tin nhắn"
          aria-label="Trả lời tin nhắn"
          onClick={() => onReply(message)}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="m9 4-6 6 6 6M3 10h9c6 0 9 4 9 10" />
          </svg>
        </button>
        <button
          type="button"
          ref={menuButton}
          aria-label="Thêm thao tác"
          aria-haspopup="menu"
          aria-expanded={!!menu}
          onClick={toggleMenu}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <circle cx="12" cy="5" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="12" cy="19" r="2" />
          </svg>
        </button>
      </div>
      {menu &&
        createPortal(
          <div
            ref={menuElement}
            className="message-action-menu is-sand-menu"
            role="menu"
            aria-label="Thao tác tin nhắn"
            style={menu}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setMenu(undefined);
                menuButton.current?.focus();
              }
              if (event.key === 'Tab') setMenu(undefined);
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const buttons = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>(
                    'button',
                  ),
                );
                const index = buttons.indexOf(
                  document.activeElement as HTMLButtonElement,
                );
                buttons[
                  (index +
                    (event.key === 'ArrowDown' ? 1 : -1) +
                    buttons.length) %
                    buttons.length
                ]?.focus();
              }
            }}
          >
            {desktopActions.map((entry) => (
              <button
                key={entry.key}
                type="button"
                role="menuitem"
                className={entry.danger ? 'is-danger' : undefined}
                onClick={entry.onSelect}
              >
                {entry.icon}
                <span>{entry.label}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
      {mobileSheetOpen &&
        createPortal(
          <div
            className="message-sheet-backdrop"
            onClick={(event) => {
              if (
                event.target === event.currentTarget &&
                !(reactions?.busy ?? false)
              )
                onCloseMobileSheet?.();
            }}
          >
            <section
              ref={sheetElement}
              className="message-bottom-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="Thao tác tin nhắn"
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !(reactions?.busy ?? false)) {
                  onCloseMobileSheet?.();
                }
                if (event.key === 'Tab') {
                  const buttons = Array.from(
                    event.currentTarget.querySelectorAll<HTMLButtonElement>(
                      'button:not(:disabled)',
                    ),
                  );
                  const first = buttons[0];
                  const last = buttons.at(-1);
                  if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last?.focus();
                  } else if (
                    !event.shiftKey &&
                    document.activeElement === last
                  ) {
                    event.preventDefault();
                    first?.focus();
                  }
                }
              }}
            >
              <div className="message-sheet-handle" aria-hidden="true" />
              {reactions && (
                <div
                  className="message-sheet-reactions"
                  role="group"
                  aria-label="Bày tỏ cảm xúc"
                >
                  {MESSAGE_REACTION_EMOJIS.map(({ emoji, name }) => {
                    const reacted = reactions.items.some(
                      (item) => item.emoji === emoji && item.reacted,
                    );
                    return (
                      <button
                        key={emoji}
                        type="button"
                        className={reacted ? 'is-reacted' : undefined}
                        aria-label={name}
                        aria-pressed={reacted}
                        disabled={reactions.busy}
                        onClick={() => void reactions.react(emoji)}
                      >
                        {emoji}
                      </button>
                    );
                  })}
                </div>
              )}
              {reactions?.error && (
                <p className="message error" role="alert">
                  {reactions.error}
                </p>
              )}
              <div className="message-sheet-preview">
                {senderName && <strong>{mine ? 'Bạn' : senderName}</strong>}
                <span>{summarizeMessageForSheet(message, gameTitle)}</span>
              </div>
              <div className="message-sheet-actions">
                {actions.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    className={`message-sheet-item${entry.danger ? ' is-danger' : ''}`}
                    onClick={entry.onSelect}
                  >
                    <span className="message-sheet-icon">{entry.icon}</span>
                    <span>{entry.label}</span>
                  </button>
                ))}
              </div>
            </section>
          </div>,
          document.body,
        )}
      {toastNotice &&
        createPortal(
          <div role="status" className="pin-feedback-toast">
            <span>{toastNotice}</span>
            <button type="button" onClick={() => setToastNotice('')}>
              Đóng
            </button>
          </div>,
          document.body,
        )}
      {report && (
        <ReportDialog
          target={report}
          onClose={() => {
            setReport(undefined);
            menuButton.current?.focus();
          }}
        />
      )}
      {mode &&
        createPortal(
          <div
            className="message-modal-backdrop is-sand-modal"
            onClick={(e) => {
              if (e.target === e.currentTarget && !busy) setMode(undefined);
            }}
          >
            <section
              className={`message-action-dialog is-sand-dialog${
                mode === 'recall' ? ' is-recall' : ''
              }`}
              role="dialog"
              aria-modal="true"
              aria-labelledby="message-action-dialog-title"
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !busy) setMode(undefined);
                if (e.key === 'Tab') {
                  const elements = [
                    ...e.currentTarget.querySelectorAll<HTMLElement>(
                      'button:not(:disabled), textarea:not(:disabled), select:not(:disabled)',
                    ),
                  ];
                  const first = elements[0],
                    last = elements.at(-1);
                  if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last?.focus();
                  } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first?.focus();
                  }
                }
              }}
            >
              <div className="message-dialog-head">
                <span
                  className={`message-dialog-badge${
                    mode === 'recall' ? ' is-danger' : ''
                  }`}
                  aria-hidden="true"
                >
                  {mode === 'forward' ? (
                    <Forward size={20} />
                  ) : mode === 'edit' ? (
                    <Pencil size={20} />
                  ) : (
                    <Trash2 size={20} />
                  )}
                </span>
                <button
                  type="button"
                  className="message-dialog-close"
                  aria-label="Đóng hộp thoại"
                  disabled={busy}
                  onClick={() => setMode(undefined)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <h2 id="message-action-dialog-title">
                {mode === 'forward'
                  ? 'Chuyển tiếp tin nhắn'
                  : mode === 'edit'
                    ? 'Chỉnh sửa tin nhắn'
                    : isCloud
                      ? 'Xóa khỏi Cloud?'
                      : 'Thu hồi tin nhắn?'}
              </h2>
              {mode === 'recall' ? (
                <>
                  <p className="message-dialog-desc">
                    {isCloud ? (
                      'Mục này sẽ bị xóa khỏi Cloud trên mọi thiết bị của bạn.'
                    ) : (
                      <>
                        Tin nhắn này sẽ được thay bằng{' '}
                        <strong>“Tin nhắn đã thu hồi”</strong> đối với tất cả
                        mọi người trong cuộc trò chuyện.
                      </>
                    )}
                  </p>
                  <div className="message-dialog-preview">
                    {senderName && (
                      <span className="message-dialog-preview-sender">
                        {mine ? 'Tin nhắn của bạn' : senderName}
                      </span>
                    )}
                    <span className="message-dialog-preview-body">
                      {summarizeMessageForSheet(message, gameTitle)}
                    </span>
                  </div>
                </>
              ) : mode === 'edit' ? (
                <>
                  <p className="message-dialog-desc">
                    Cập nhật lại nội dung tin nhắn đã gửi của bạn.
                  </p>
                  <div className="message-dialog-field">
                    <div className="message-dialog-label-row">
                      <label htmlFor="message-edit-textarea">
                        Nội dung tin nhắn
                      </label>
                      <span className="message-dialog-counter">
                        {text.length.toLocaleString('vi-VN')} / 10.000
                      </span>
                    </div>
                    <textarea
                      id="message-edit-textarea"
                      value={text}
                      maxLength={10000}
                      disabled={busy}
                      placeholder="Nhập nội dung chỉnh sửa…"
                      onChange={(e) => setText(e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <>
                  <p className="message-dialog-desc">
                    Chọn cuộc trò chuyện để gửi tiếp nội dung này dưới tên của
                    bạn.
                  </p>
                  <div className="message-dialog-preview">
                    <span className="message-dialog-preview-sender">
                      Nội dung chuyển tiếp
                    </span>
                    <span className="message-dialog-preview-body">
                      {text.trim() ||
                        summarizeMessageForSheet(message, gameTitle)}
                    </span>
                  </div>
                  <div className="message-dialog-field">
                    <div className="message-dialog-label-row">
                      <label htmlFor="message-forward-select">
                        Cuộc trò chuyện nhận
                      </label>
                    </div>
                    <select
                      id="message-forward-select"
                      disabled={busy}
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                    >
                      <option value="">Chọn nơi gửi…</option>
                      {targets.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title}
                        </option>
                      ))}
                    </select>
                    {cursor && (
                      <button
                        type="button"
                        className="message-dialog-more-btn"
                        disabled={busy}
                        onClick={() => {
                          setBusy(true);
                          void loadTargets(cursor)
                            .catch((e) => setError(api.errorMessage(e)))
                            .finally(() => setBusy(false));
                        }}
                      >
                        Tải thêm cuộc trò chuyện
                      </button>
                    )}
                  </div>
                </>
              )}
              {error && (
                <p className="message-dialog-error" role="alert">
                  {error}
                </p>
              )}
              <div className="message-dialog-actions">
                <button
                  ref={closeButton}
                  type="button"
                  className="message-dialog-btn"
                  disabled={busy}
                  onClick={() => setMode(undefined)}
                >
                  Hủy
                </button>
                <button
                  type="button"
                  className={`message-dialog-btn ${
                    mode === 'recall' ? 'is-danger' : 'is-primary'
                  }`}
                  disabled={
                    busy ||
                    !ready ||
                    (mode === 'forward' && !target) ||
                    (mode === 'edit' && !text.trim())
                  }
                  onClick={() => void submit()}
                >
                  {busy
                    ? ready
                      ? mode === 'recall'
                        ? isCloud
                          ? 'Đang xóa…'
                          : 'Đang thu hồi…'
                        : 'Đang xử lý…'
                      : 'Đang tải…'
                    : mode === 'forward'
                      ? 'Chuyển tiếp'
                      : mode === 'edit'
                        ? 'Lưu thay đổi'
                        : isCloud
                          ? 'Xóa'
                          : 'Thu hồi'}
                </button>
              </div>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}
