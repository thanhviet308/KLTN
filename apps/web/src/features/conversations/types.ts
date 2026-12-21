import type { Message, ScamRiskInfo } from '../../lib/chat-model';
import type { Peer } from '../../lib/types';

export type Role = 'owner' | 'admin' | 'member';

export interface Member {
  id: string;
  user: Peer;
  role: Role;
}

export interface ConversationMessageRequest {
  id: string | null;
  direction: 'incoming' | 'outgoing';
  status: 'pending';
  risk?: ScamRiskInfo | null;
}

export interface Conversation {
  memberLimit?: number;
  background?: string;
  nicknames?: Record<string, string>;
  unreadCount?: number;
  messageRequest?: ConversationMessageRequest | null;
  lastMessage?: {
    id: string;
    senderId: string;
    senderName?: string;
    sequence: string;
    type?: Message['type'];
    body: string | null;
    content?: Message['content'];
    createdAt: string;
    deletedAt?: string | null;
  } | null;
  peer?: Peer | null;
  id: string;
  type: 'direct' | 'group' | 'self';
  title: string | null;
  membership: {
    role: Role;
    lastReadSequence: string;
    clearedAfterSequence?: string;
  };
  lastMessageSequence: string;
  createdAt: string;
  updatedAt?: string;
}

export type ConversationCategory = 'all' | 'unread' | 'group' | 'requests';

export const roles: Record<Role, string> = {
  owner: 'Chủ nhóm',
  admin: 'Quản trị viên',
  member: 'Thành viên',
};

const FALLBACK_TITLE = 'Trò chuyện riêng';

export function conversationTitle(
  item: Conversation,
  directNames: Record<string, string>,
) {
  return (
    item.title ??
    (item.peer && item.nicknames?.[item.peer.id]) ??
    item.peer?.displayName ??
    directNames[item.id] ??
    FALLBACK_TITLE
  );
}

export function isIncomingMessageRequest(item: Conversation) {
  return (
    item.messageRequest?.direction === 'incoming' &&
    item.messageRequest.status === 'pending'
  );
}

/** Applies the category and text filters, newest conversation first. */
export function visibleConversations(
  items: Conversation[],
  category: ConversationCategory,
  filter: string,
  directNames: Record<string, string>,
) {
  const time = (item: Conversation) =>
    Date.parse(item.updatedAt ?? item.lastMessage?.createdAt ?? item.createdAt);
  const needle = filter.toLocaleLowerCase('vi');
  return items
    .filter((item) => {
      const incomingReq = isIncomingMessageRequest(item);
      if (category === 'requests') return incomingReq;
      if (incomingReq) return false;
      if (category === 'all') return true;
      return category === 'unread' ? !!item.unreadCount : item.type === 'group';
    })
    .sort(
      (a, b) =>
        Number(b.type === 'self') - Number(a.type === 'self') ||
        time(b) - time(a) ||
        b.id.localeCompare(a.id),
    )
    .filter((item) =>
      conversationTitle(item, directNames)
        .toLocaleLowerCase('vi')
        .includes(needle),
    );
}
