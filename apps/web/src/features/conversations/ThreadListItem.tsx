import { CloudAvatar } from './CloudAvatar';
import { Avatar } from '../../components/Avatar';
import { messageSummary } from '../../lib/chat-model';
import {
  presenceBadge,
  presenceLabel,
  type Presence,
} from '../../hooks/usePresence';
import { conversationTitle, type Conversation } from './types';

export function ThreadListItem({
  item,
  currentUserId,
  hideCloudPreview,
  selected,
  busy,
  directNames,
  presence,
  onPreload,
  onSelect,
}: {
  item: Conversation;
  currentUserId: string;
  hideCloudPreview: boolean;
  selected: boolean;
  busy: boolean;
  directNames: Record<string, string>;
  presence: Record<string, Presence>;
  onPreload: () => void;
  onSelect: () => void;
}) {
  const peerPresence = item.peer ? presence[item.peer.id] : undefined;
  const title = conversationTitle(item, directNames);
  return (
    <li>
      <button
        className={`${selected ? 'selected' : ''}${item.unreadCount ? ' unread' : ''}`}
        disabled={busy}
        aria-current={selected ? 'true' : undefined}
        onMouseEnter={onPreload}
        onPointerDown={onPreload}
        onFocus={onPreload}
        onClick={onSelect}
      >
        <span className="peer-avatar presence-avatar">
          {peerPresence?.online && (
            <span className="presence-dot" aria-label="Đang hoạt động" />
          )}
          {item.type === 'self' ? (
            <CloudAvatar />
          ) : (
            <Avatar
              peer={
                item.peer ?? {
                  displayName: item.title ?? directNames[item.id] ?? 'H',
                }
              }
            />
          )}
          {item.peer && presenceBadge(peerPresence) && (
            <span
              className="presence-last-active"
              title={presenceLabel(peerPresence)}
              aria-label={presenceLabel(peerPresence)}
            >
              {presenceBadge(peerPresence)}
            </span>
          )}
        </span>
        <span className="thread-summary">
          <strong title={title} className="thread-title-row">
            <span className="thread-title-text">{title}</span>
            {item.messageRequest?.direction === 'incoming' &&
              item.messageRequest.risk?.suspicious && (
                <span
                  className="thread-risk-pill"
                  title={
                    item.messageRequest.risk.categoryLabel ??
                    'Tin nhắn chờ có dấu hiệu rủi ro'
                  }
                >
                  Cảnh báo AI
                </span>
              )}
          </strong>
          <div className="thread-preview-row">
            <small>
              {item.type === 'self' && (hideCloudPreview || !item.lastMessage)
                ? 'Kho riêng tư của bạn'
                : item.lastMessage
                  ? `${item.lastMessage.senderId === currentUserId ? 'Bạn: ' : item.type === 'group' ? `${item.nicknames?.[item.lastMessage.senderId] ?? item.lastMessage.senderName ?? 'Thành viên'}: ` : ''}${messageSummary(item.lastMessage)}`
                  : 'Hãy gửi lời chào 👋'}
            </small>
          </div>
        </span>
        {!!item.unreadCount && (
          <span
            className="unread-badge"
            aria-label={`${item.unreadCount} tin nhắn chưa đọc`}
          >
            {item.unreadCount > 99 ? '99+' : item.unreadCount}
          </span>
        )}
      </button>
    </li>
  );
}
