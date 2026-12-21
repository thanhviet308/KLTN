import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  BellOff,
  FileText,
  Flag,
  Image as ImageIcon,
  Pin,
  Search,
  Sparkles,
} from 'lucide-react';
import { UiIcon } from '../../components/UiIcon';

export interface HeaderOverflowSheetProps {
  open: boolean;
  anchorRef?: RefObject<HTMLButtonElement | null>;
  title: string;
  isGroup: boolean;
  isCloud?: boolean;
  aiChatOpen: boolean;
  canToggleAi: boolean;
  workspacePanel?: 'search' | 'group';
  showInfo: boolean;
  muted?: boolean;
  canReportPeer?: boolean;
  reportPeerLabel?: string;
  onClose: () => void;
  onToggleAi: () => void;
  onToggleSearch: () => void;
  onTogglePins: () => void;
  onToggleMute?: () => void;
  onOpenSharedMedia?: (type: 'image' | 'file') => void;
  onReportPeer?: () => void;
  onToggleInfo: () => void;
}

interface OverflowActionItem {
  id: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  badge?: string;
  danger?: boolean;
  onSelect: () => void;
}

export function HeaderOverflowSheet({
  open,
  anchorRef,
  title,
  isGroup,
  isCloud,
  aiChatOpen,
  canToggleAi,
  workspacePanel,
  showInfo,
  muted = false,
  canReportPeer = false,
  reportPeerLabel,
  onClose,
  onToggleAi,
  onToggleSearch,
  onTogglePins,
  onToggleMute,
  onOpenSharedMedia,
  onReportPeer,
  onToggleInfo,
}: HeaderOverflowSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const sheet = sheetRef.current;
      const anchor = anchorRef?.current;
      if (!sheet || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      const top = Math.max(12, Math.round(rect.bottom + 8));
      const right = Math.max(12, Math.round(window.innerWidth - rect.right));
      sheet.style.setProperty('--anchor-top', `${top}px`);
      sheet.style.setProperty('--anchor-right', `${right}px`);
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, anchorRef]);

  if (!open || typeof document === 'undefined') return null;

  const actions: OverflowActionItem[] = [
    ...(canToggleAi
      ? [
          {
            id: 'ai',
            label: 'Trợ lý PingPong AI',
            icon: <Sparkles size={18} aria-hidden="true" />,
            active: aiChatOpen,
            onSelect: onToggleAi,
          },
        ]
      : []),
    {
      id: 'search',
      label: 'Tìm trong cuộc trò chuyện',
      icon: <Search size={18} aria-hidden="true" />,
      active: workspacePanel === 'search',
      onSelect: onToggleSearch,
    },
    {
      id: 'pins',
      label: isGroup ? 'Ghim & bình chọn' : 'Tin nhắn đã ghim',
      icon: <Pin size={18} aria-hidden="true" />,
      active: workspacePanel === 'group',
      onSelect: onTogglePins,
    },
    ...(onOpenSharedMedia
      ? [
          {
            id: 'shared-images',
            label: 'Ảnh đã chia sẻ',
            icon: <ImageIcon size={18} aria-hidden="true" />,
            active: false,
            onSelect: () => onOpenSharedMedia('image'),
          },
          {
            id: 'shared-files',
            label: 'Tệp đã chia sẻ',
            icon: <FileText size={18} aria-hidden="true" />,
            active: false,
            onSelect: () => onOpenSharedMedia('file'),
          },
        ]
      : []),
    ...(onToggleMute
      ? [
          {
            id: 'mute',
            label: muted ? 'Bật thông báo' : 'Tắt thông báo',
            icon: muted ? (
              <Bell size={18} aria-hidden="true" />
            ) : (
              <BellOff size={18} aria-hidden="true" />
            ),
            active: muted,
            badge: muted ? 'Đang tắt' : undefined,
            onSelect: onToggleMute,
          },
        ]
      : []),
    {
      id: 'info',
      label: isCloud
        ? 'Kho tài liệu'
        : showInfo
          ? 'Quay lại đoạn chat'
          : 'Thông tin cuộc trò chuyện',
      icon: <UiIcon name="info" size={18} />,
      active: showInfo,
      onSelect: onToggleInfo,
    },
    ...(canReportPeer && onReportPeer
      ? [
          {
            id: 'report',
            label: reportPeerLabel ?? 'Báo cáo người dùng',
            icon: <Flag size={18} aria-hidden="true" />,
            active: false,
            danger: true,
            onSelect: onReportPeer,
          },
        ]
      : []),
  ];

  return createPortal(
    <div
      className="message-sheet-backdrop is-header-menu"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        className="message-bottom-sheet is-header-menu"
        role="dialog"
        aria-modal="true"
        aria-label="Tiện ích cuộc trò chuyện"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="message-sheet-handle" aria-hidden="true" />
        <div className="message-sheet-preview">
          <strong>{title}</strong>
          <span>
            {isGroup ? 'Tiện ích trò chuyện nhóm' : 'Tiện ích cuộc trò chuyện'}
          </span>
        </div>
        <div className="message-sheet-actions">
          {actions.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`message-sheet-item${item.active ? ' is-active' : ''}${item.danger ? ' is-danger' : ''}`}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              <span className="message-sheet-icon" aria-hidden="true">
                {item.icon}
              </span>
              <span>{item.label}</span>
              {(item.badge || item.active) && (
                <span className="message-sheet-badge">
                  {item.badge ?? 'Đang mở'}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
