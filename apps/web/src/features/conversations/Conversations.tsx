import { CloudLibrary, CloudMeter } from './CloudLibrary';
import { CloudAvatar } from './CloudAvatar';
import { clearCloudPreview } from './useSharedPreview';
import { CloudCheckout } from './CloudCheckout';
import { CloudPin, useCloudScreen } from './CloudPin';
import { useCloudUsage } from '@chat/contracts/use-cloud';
import { CloudSummaryPanel, useCloudPanelLayout } from './CloudSummaryPanel';
import type { CloudTab } from '@chat/contracts/cloud';
import { GROUP_MEMBER_LIMIT } from '../../../../../packages/contracts/src/group-size';
import { GroupInfoMenu } from './GroupInfoMenu';
import { GroupQrCard } from './GroupQrCard';
import { InviteFriendPicker } from './InviteFriendPicker';
import { useTransientNotice } from '../../hooks/useTransientNotice';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './conversation-actions.css';
import { acquireChatSocket } from '../../lib/realtime';
import * as api from '../../lib/api';
import { Chat } from '../chat/Chat';
import { Avatar } from '../../components/Avatar';
import { UiIcon } from '../../components/UiIcon';
import { presenceLabel, type Presence } from '../../hooks/usePresence';
import {
  applyCachedMessage,
  cachedHistory,
  clearConversationHistoryCache,
  loadRecentHistory,
} from '../../lib/chat-history-cache';
import {
  messageSummary,
  type History,
  type Message,
} from '../../lib/chat-model';
import { CallExperience, type StartCall } from '../calls/CallExperience';
import { playMessageSound } from '../../lib/notification-sounds';
import { refreshPush, wantsPush } from '../../lib/push';
import { SharedMediaDialog } from './SharedMediaDialog';
import {
  ArrowLeft,
  Clock,
  PanelRight,
  FolderOpen,
  Crown,
  MoreHorizontal,
  Sparkles,
} from 'lucide-react';
import { GroupTools, MessageSearch } from '../workspace/WorkspacePanels';
import type { Peer, Page } from '../../lib/types';
import {
  conversationTitle,
  isIncomingMessageRequest,
  roles,
  visibleConversations,
  type Conversation,
  type ConversationCategory,
  type Member,
} from './types';
import { ActiveFriends, type FriendNote } from './ActiveFriends';
import { ConversationSummaryPanel } from './ConversationSummaryPanel';
import { ComposeForm } from './ComposeForm';
import { HeaderOverflowSheet } from './HeaderOverflowSheet';
import { ThreadListItem } from './ThreadListItem';
import { ConversationCustomization } from './ConversationCustomization';
import { ReportDialog, type ReportTarget } from '../reports/ReportDialog';

function normalizeId(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function sameId(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const a = normalizeId(left);
  const b = normalizeId(right);
  return a.length > 0 && a === b;
}

function getNickname(
  nicknames: Record<string, string> | null | undefined,
  id: string | null | undefined,
): string | undefined {
  if (!nicknames || !id) return undefined;
  if (nicknames[id] !== undefined) return nicknames[id];
  const target = normalizeId(id);
  const found = Object.entries(nicknames).find(
    ([key]) => normalizeId(key) === target,
  );
  return found?.[1];
}

export function Conversations({
  user,
  onExpired,
  active = true,
  recipient,
  openConversationId,
  onCloudChange,
  presence = {},
  onUnreadCount,
  onActivateConversations,
  aiChatOpen = false,
  onToggleAiChat,
  onOpenBusiness,
  onOpenAutoReply,
  autoReplyEnabled = false,
}: {
  user: api.User;
  onExpired: () => void;
  active?: boolean;
  recipient?: { id: string; key: number };
  openConversationId?: { id: string; key: number };
  onCloudChange?: (cloud?: { id: string; selected: boolean }) => void;
  presence?: Record<string, Presence>;
  onUnreadCount?: (count: number) => void;
  onActivateConversations?: () => void;
  aiChatOpen?: boolean;
  onToggleAiChat?: () => void;
  onOpenBusiness?: () => void;
  onOpenAutoReply?: () => void;
  autoReplyEnabled?: boolean;
}) {
  const [items, setItems] = useState<Conversation[]>([]);
  const [workspacePanel, setWorkspacePanel] = useState<'search' | 'group'>();
  const [jumpTarget, setJumpTarget] = useState<{
    conversationId: string;
    messageId: string;
    token: number;
  }>();
  const jumpToken = useRef(0);
  const [directNames, setDirectNames] = useState<Record<string, string>>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Conversation>();
  const [members, setMembers] = useState<Member[]>([]);
  const [readyTimeline, setReadyTimeline] = useState<string | null>(null);
  const [sharedMessages, setSharedMessages] = useState<Message[]>([]);
  const [incomingNotice, setIncomingNotice] = useState<Message>();
  useEffect(() => {
    if (!incomingNotice) return;
    const timer = window.setTimeout(() => setIncomingNotice(undefined), 5000);
    return () => window.clearTimeout(timer);
  }, [incomingNotice]);
  const [cloudTab, setCloudTab] = useState<CloudTab>();
  const [cloudCollapsed, setCloudCollapsed] = useState(false);
  const wideCloudLayout = useCloudPanelLayout();
  const [mediaView, setMediaView] = useState<{
    id: string;
    type: 'image' | 'file';
  }>();
  const [reportTarget, setReportTarget] = useState<ReportTarget>();
  const [muted, setMuted] = useState<Record<string, boolean>>(() => {
    try {
      const stored = JSON.parse(
        localStorage.getItem(`chat-muted:${user.id}`) ?? '{}',
      );
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
        return Object.fromEntries(
          Object.entries(stored as Record<string, unknown>).map(
            ([key, value]) => [normalizeId(key), Boolean(value)],
          ),
        );
      }
      return {};
    } catch {
      return {};
    }
  });
  const mutedRef = useRef(muted);
  function toggleMute(id: string) {
    const key = normalizeId(id);
    const next = { ...mutedRef.current, [key]: !mutedRef.current[key] };
    mutedRef.current = next;
    setMuted(next);
    try {
      localStorage.setItem(`chat-muted:${user.id}`, JSON.stringify(next));
      refreshPush(user.id);
    } catch {
      /* Keep working in memory when storage is unavailable. */
    }
  }
  const [friends, setFriends] = useState<Peer[]>([]);
  const [notes, setNotes] = useState<FriendNote[]>([]);
  const [messageRequests, setMessageRequests] = useState<
    {
      id: string;
      user: Peer;
      body?: string;
      createdAt?: string;
      direction?: 'incoming' | 'outgoing';
    }[]
  >([]);
  const [friendsLoading, setFriendsLoading] = useState(true);
  const [friendsUnavailable, setFriendsUnavailable] = useState(false);
  const presenceByNormalizedId = new Map<string, Presence>();
  for (const [key, value] of Object.entries(presence)) {
    presenceByNormalizedId.set(normalizeId(key), value);
  }
  const getPresence = (id: string | null | undefined) =>
    id
      ? (presence[id] ?? presenceByNormalizedId.get(normalizeId(id)))
      : undefined;
  const businessPeerIds = new Set(
    items
      .filter((item) => item.peer?.isBusiness)
      .map((item) => normalizeId(item.peer!.id)),
  );
  const hydratedFriends = friends.map((peer) =>
    !peer.isBusiness && businessPeerIds.has(normalizeId(peer.id))
      ? { ...peer, isBusiness: true }
      : peer,
  );
  const onlineFriends = hydratedFriends
    .filter((peer) => getPresence(peer.id)?.online)
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi'));
  const [creating, setCreating] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [confirmCommunityUpgrade, setConfirmCommunityUpgrade] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const headerMenuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setHeaderMenuOpen(false);
    setConfirmCommunityUpgrade(false);
  }, [selected?.id, showInfo]);
  function toggleWorkspacePanel(panel: 'search' | 'group') {
    if (showInfo) {
      setShowInfo(false);
      setWorkspacePanel(panel);
      return;
    }
    setWorkspacePanel((previous) => (previous === panel ? undefined : panel));
  }
  function toggleConversationInfo() {
    if (!selected) return;
    if (selected.type === 'self') {
      setCloudTab('file');
      return;
    }
    const next = !showInfo;
    setShowInfo(next);
    if (next) void detail(selected.id).catch(fail);
  }
  function requestJumpToMessage(
    targetConversationId: string,
    messageId: string,
  ) {
    jumpToken.current += 1;
    setWorkspacePanel(undefined);
    setCreating(false);
    setShowInfo(false);
    setConfirmation(undefined);
    setJumpTarget({
      conversationId: targetConversationId,
      messageId,
      token: jumpToken.current,
    });
    if (!sameId(selected?.id, targetConversationId)) {
      const existing = items.find((item) =>
        sameId(item.id, targetConversationId),
      );
      if (existing) {
        setSelected(existing);
        setMembers(
          existing.peer
            ? [
                { id: user.id, user, role: 'member' },
                { id: existing.peer.id, user: existing.peer, role: 'member' },
              ]
            : [],
        );
        if (existing.type === 'group')
          void detail(targetConversationId).catch(fail);
      } else {
        void run(() => detail(targetConversationId));
      }
    }
  }
  const [filter, setFilter] = useState('');
  const [searchedMessages, setSearchedMessages] = useState<
    Pick<
      Message,
      'id' | 'conversationId' | 'senderId' | 'body' | 'createdAt' | 'sequence'
    >[]
  >([]);
  const [searchedUsers, setSearchedUsers] = useState<Peer[]>([]);
  const [searchingMessages, setSearchingMessages] = useState(false);
  useEffect(() => {
    const term = filter.trim();
    if (!term) {
      setSearchedMessages([]);
      setSearchedUsers([]);
      setSearchingMessages(false);
      return;
    }
    let cancelled = false;
    setSearchingMessages(true);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ query: term, limit: '10' });
      const msgSearch = api
        .authenticated<{
          items: Pick<
            Message,
            | 'id'
            | 'conversationId'
            | 'senderId'
            | 'body'
            | 'createdAt'
            | 'sequence'
          >[];
        }>(`/messages/search?${params}`)
        .then((res) => {
          if (!cancelled) setSearchedMessages(res.items);
        })
        .catch(() => {
          if (!cancelled) setSearchedMessages([]);
        });
      const peopleSearch =
        term.length >= 2
          ? api
              .authenticated<{ items: ({ user: Peer } | Peer)[] }>(
                `/users?query=${encodeURIComponent(term)}&limit=8`,
              )
              .then((res) => {
                if (!cancelled) {
                  setSearchedUsers(
                    res.items.map((item) =>
                      'user' in item ? item.user : item,
                    ),
                  );
                }
              })
              .catch(() => {
                if (!cancelled) setSearchedUsers([]);
              })
          : Promise.resolve().then(() => {
              if (!cancelled) setSearchedUsers([]);
            });
      void Promise.all([msgSearch, peopleSearch]).finally(() => {
        if (!cancelled) setSearchingMessages(false);
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filter]);
  const [category, setCategory] = useState<ConversationCategory>('all');
  const [friendFilter, setFriendFilter] = useState('');
  const matchingFriends = friends.filter((peer) =>
    peer.displayName
      .toLocaleLowerCase('vi')
      .includes(friendFilter.toLocaleLowerCase('vi').trim()),
  );
  const [listLoading, setListLoading] = useState(true);
  const [type, setType] = useState<'direct' | 'group'>('direct');
  const [title, setTitle] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [joinToken, setJoinToken] = useState(() =>
    new URLSearchParams(location.hash.slice(1)).get('join'),
  );
  useEffect(() => {
    const sync = () =>
      setJoinToken(new URLSearchParams(location.hash.slice(1)).get('join'));
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const [rename, setRename] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useTransientNotice();
  function applyCustomization(conversation: Conversation) {
    const merge = (previous: Conversation): Conversation => {
      if (
        !sameId(previous.id, conversation.id) ||
        Date.parse(previous.updatedAt ?? previous.createdAt) >
          Date.parse(conversation.updatedAt ?? conversation.createdAt)
      )
        return previous;
      return {
        ...previous,
        memberLimit: conversation.memberLimit,
        background: conversation.background,
        nicknames: conversation.nicknames,
        messageRequest: conversation.messageRequest,
        updatedAt: conversation.updatedAt,
      };
    };
    setSelected((previous) => (previous ? merge(previous) : previous));
    setItems((previous) => previous.map(merge));
  }
  useEffect(() => {
    if (!active || !selected?.id || busy) return;
    const id = selected.id;
    let cancelled = false;
    let loading = false;
    const refresh = async () => {
      if (loading || document.visibilityState !== 'visible') return;
      loading = true;
      try {
        const result = await api.authenticated<{ conversation: Conversation }>(
          `/conversations/${id}`,
        );
        if (!cancelled) applyCustomization(result.conversation);
      } catch {
        // Existing conversation/message flows handle session and access errors.
      } finally {
        loading = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void refresh();
    };
    const timer = window.setInterval(() => void refresh(), 15000);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [active, selected?.id, busy]);
  const [expandedMember, setExpandedMember] = useState<string>();
  const confirmTrigger = useRef<HTMLButtonElement | null>(null);
  const [confirmation, setConfirmation] = useState<{
    slot: string;
    conversationId: string;
    label: string;
    text: string;
    path: string;
    body?: unknown;
    method: string;
    leave?: boolean;
    dissolve?: boolean;
    dissolveCommunity?: boolean;
    clearHistory?: boolean;
  }>();
  function cancelConfirmation() {
    setConfirmation(undefined);
    confirmTrigger.current?.focus({ preventScroll: true });
  }

  const requestKey = useRef<{ fingerprint: string; id: string } | undefined>(
    undefined,
  );
  const live = useRef(true);
  const readVersion = useRef(0);
  const listVersion = useRef(0);
  const listRequests = useRef(0);
  const transientListError = useRef(false);
  const handledRecipient = useRef<number | undefined>(undefined);
  const handledOpenConversation = useRef<number | undefined>(undefined);
  const callStart = useRef<StartCall | undefined>(undefined);
  const itemsRef = useRef<Conversation[]>(items);
  const membersRef = useRef<Member[]>(members);
  const friendsRef = useRef<Peer[]>(friends);
  const conversationIds = useRef<string[]>([]);
  const selectedId = useRef<string | undefined>(undefined);
  const viewActive = useRef(active);
  itemsRef.current = items;
  membersRef.current = members;
  friendsRef.current = friends;
  conversationIds.current = items
    .slice(0, 50)
    .map((item) => normalizeId(item.id));
  selectedId.current = selected?.id;
  viewActive.current = active;
  const totalUnread = items
    .filter((item) => !isIncomingMessageRequest(item))
    .reduce((total, item) => total + (item.unreadCount ?? 0), 0);
  useEffect(() => {
    onUnreadCount?.(totalUnread);
  }, [onUnreadCount, totalUnread]);
  const registerCallStart = useCallback((start: StartCall | undefined) => {
    callStart.current = start;
  }, []);
  function preload(id: string) {
    const key = `${normalizeId(user.id)}:${normalizeId(id)}`;
    if (cachedHistory(key)) return;
    void loadRecentHistory(key, () =>
      api.authenticated<History>(
        `/conversations/${id}/messages?direction=backward&limit=50`,
      ),
    ).catch(() => {});
  }
  function fail(e: unknown) {
    if (e instanceof api.ApiError && e.code === 'SESSION_CHANGED') return;
    if (e instanceof api.ApiError && e.status === 401) onExpired();
    else setError(api.errorMessage(e));
  }
  async function all<T>(path: string): Promise<T[]> {
    const result: T[] = [];
    let next: string | null = null;
    do {
      const page: Page<T> = await api.authenticated(
        `${path}?limit=50${next ? `&cursor=${encodeURIComponent(next)}` : ''}`,
      );
      result.push(...page.items);
      next = page.nextCursor;
    } while (next);
    return result;
  }
  async function list(next?: string, background = false) {
    if (background && listRequests.current) return;
    listRequests.current++;
    try {
      const version = ++listVersion.current;
      const prefetched =
        !next && !background
          ? api.consumeInitialConversations<Page<Conversation>>()
          : undefined;
      const page = await (prefetched ??
        api.authenticated<Page<Conversation>>(
          `/conversations?limit=20${next ? `&cursor=${next}` : ''}`,
        ));
      const names = page.items
        .filter((item) => item.type === 'direct')
        .map((item) => {
          return [
            item.id,
            item.peer?.displayName ?? 'Trò chuyện riêng',
          ] as const;
        });
      if (!live.current || version !== listVersion.current) return;
      setDirectNames((previous) => ({
        ...previous,
        ...Object.fromEntries(names),
      }));
      setItems((previous) => {
        if (!next && (!background || !page.nextCursor)) return page.items;
        return [
          ...previous.map(
            (old) => page.items.find((item) => sameId(item.id, old.id)) ?? old,
          ),
          ...page.items.filter(
            (item) => !previous.some((old) => sameId(old.id, item.id)),
          ),
        ];
      });
      setSelected((previous) => {
        if (!previous) return previous;
        const fresh = page.items.find((item) => sameId(item.id, previous.id));
        return fresh
          ? {
              ...previous,
              messageRequest: fresh.messageRequest,
              nicknames: fresh.nicknames ?? previous.nicknames,
              background: fresh.background ?? previous.background,
            }
          : previous;
      });
      if (!background) setCursor(page.nextCursor);
      setListLoading(false);
      if (transientListError.current) {
        transientListError.current = false;
        setError('');
      }
      if (!background && !next) {
        window.setTimeout(() => {
          if (live.current) {
            page.items.slice(0, 4).forEach((item) => preload(item.id));
          }
        }, 650);
      }
    } finally {
      listRequests.current--;
    }
  }
  async function detail(id: string) {
    const version = ++readVersion.current;
    const [result, people] = await Promise.all([
      api.authenticated<{ conversation: Conversation }>(`/conversations/${id}`),
      all<Member>(`/conversations/${id}/members`),
    ]);
    if (!live.current || version !== readVersion.current) return;
    setSelected({
      ...result.conversation,
      peer:
        result.conversation.type === 'direct'
          ? (people.find((member) => !sameId(member.user.id, user.id))?.user ??
            null)
          : null,
    });
    setMembers(people);
    setRename(result.conversation.title ?? '');
  }
  async function run(work: () => Promise<void>, success = '') {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
      if (live.current) setNotice(success);
    } catch (e) {
      if (!live.current) return;
      fail(e);
      if (
        e instanceof api.ApiError &&
        e.status === 404 &&
        e.code === 'CONVERSATION_NOT_FOUND'
      ) {
        setSelected(undefined);
        setMembers([]);
        void list().catch(fail);
      }
    } finally {
      if (live.current) setBusy(false);
    }
  }
  function applyClearedHistoryState(
    conversationId: string,
    clearedAfterSequence: string,
  ) {
    const cutoff = BigInt(clearedAfterSequence || '0');
    clearConversationHistoryCache(
      `${normalizeId(user.id)}:${normalizeId(conversationId)}`,
    );
    setItems((previous) =>
      previous.map((item) => {
        if (!sameId(item.id, conversationId)) return item;
        const clearsPreview =
          item.lastMessage && BigInt(item.lastMessage.sequence) <= cutoff;
        return {
          ...item,
          membership: {
            ...item.membership,
            clearedAfterSequence,
          },
          lastMessage: clearsPreview ? null : item.lastMessage,
          unreadCount: 0,
        };
      }),
    );
    setSelected((previous) =>
      previous && sameId(previous.id, conversationId)
        ? {
            ...previous,
            membership: {
              ...previous.membership,
              clearedAfterSequence,
            },
          }
        : previous,
    );
    setSearchedMessages((previous) =>
      previous.filter(
        (hit) =>
          !sameId(hit.conversationId, conversationId) ||
          BigInt(hit.sequence) > cutoff,
      ),
    );
    if (sameId(selectedId.current, conversationId)) {
      setSharedMessages((previous) =>
        previous.filter((message) => BigInt(message.sequence) > cutoff),
      );
    }
    setIncomingNotice((previous) =>
      sameId(previous?.conversationId, conversationId) &&
      BigInt(previous!.sequence) <= cutoff
        ? undefined
        : previous,
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('chat:history-cleared', {
          detail: { conversationId, clearedAfterSequence },
        }),
      );
    }
  }
  async function clearConversationHistory(conversationId: string) {
    await run(async () => {
      const result = await api.authenticated<{
        conversation: Conversation;
        clearedAfterSequence: string;
      }>(`/conversations/${conversationId}/history`, undefined, 'DELETE');
      applyClearedHistoryState(conversationId, result.clearedAfterSequence);
      setWorkspacePanel(undefined);
    }, 'Đã xóa lịch sử trò chuyện phía bạn.');
  }
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      readVersion.current++;
      listVersion.current++;
    };
  }, []);
  useEffect(() => {
    let stopped = false;
    const hub = acquireChatSocket(user.id);
    const client = hub.socket;
    const onAccountVisibility = ({
      userId,
      status,
    }: {
      userId: string;
      status: string;
    }) => {
      if (stopped) return;
      if (status === 'blocked')
        setSelected((old) =>
          old?.type === 'direct' && sameId(old.peer?.id, userId)
            ? undefined
            : old,
        );
      void list(undefined, true).catch(() => {});
    };
    const onMessageCreated = (message: Message) => {
      if (stopped) return;
      const normalizedConversationId = normalizeId(message.conversationId);
      applyCachedMessage(
        `${normalizeId(user.id)}:${normalizedConversationId}`,
        message,
      );
      const mine = sameId(message.senderId, user.id);
      const visibleConversation =
        viewActive.current &&
        sameId(selectedId.current, message.conversationId) &&
        document.visibilityState === 'visible' &&
        document.hasFocus();
      const existingTarget = itemsRef.current.find((item) =>
        sameId(item.id, message.conversationId),
      );
      const isIncomingRequest =
        !mine && existingTarget?.messageRequest?.direction === 'incoming';
      const resolveGroupSenderName = (
        item: Conversation,
      ): string | undefined => {
        if (mine) return user.displayName;
        const fromPayload = (message as Message & { senderName?: string })
          .senderName;
        if (fromPayload) return fromPayload;
        if (sameId(selectedId.current, item.id)) {
          const matchedMember = membersRef.current.find((member) =>
            sameId(member.user.id, message.senderId),
          );
          if (matchedMember) return matchedMember.user.displayName;
        }
        const matchedFriend = friendsRef.current.find((peer) =>
          sameId(peer.id, message.senderId),
        );
        if (matchedFriend) return matchedFriend.displayName;
        const matchedDirectPeer = itemsRef.current.find((thread) =>
          sameId(thread.peer?.id, message.senderId),
        )?.peer;
        if (matchedDirectPeer) return matchedDirectPeer.displayName;
        if (sameId(item.lastMessage?.senderId, message.senderId)) {
          return item.lastMessage?.senderName;
        }
        return undefined;
      };
      setItems((previous) => {
        const target = previous.find((item) =>
          sameId(item.id, message.conversationId),
        );
        if (!target) return previous;
        return previous
          .map((item) =>
            sameId(item.id, message.conversationId)
              ? {
                  ...item,
                  messageRequest:
                    mine &&
                    !message.content?.autoReply &&
                    item.messageRequest?.direction === 'incoming'
                      ? null
                      : item.messageRequest,
                  updatedAt: message.createdAt,
                  lastMessage: {
                    ...message,
                    body: message.body?.slice(0, 200) ?? null,
                    senderName:
                      item.type === 'direct'
                        ? item.peer?.displayName
                        : resolveGroupSenderName(item),
                  },
                  unreadCount:
                    mine || visibleConversation
                      ? item.unreadCount
                      : (item.unreadCount ?? 0) + 1,
                }
              : item,
          )
          .sort(
            (left, right) =>
              Date.parse(right.updatedAt ?? right.createdAt) -
              Date.parse(left.updatedAt ?? left.createdAt),
          );
      });
      if (
        !mine &&
        !isIncomingRequest &&
        !visibleConversation &&
        !mutedRef.current[normalizedConversationId]
      ) {
        const background = document.hidden || !document.hasFocus();
        if (!background || !wantsPush(user.id)) void playMessageSound();
        if (background && message.type !== 'call')
          api
            .getDesktopBridge()
            ?.notifyMessage?.(
              user.id,
              message.conversationId,
              existingTarget?.peer?.displayName ||
                existingTarget?.title ||
                'PingPong',
            );
        setIncomingNotice(message);
      }
      if (!conversationIds.current.includes(normalizedConversationId))
        void list(undefined, true).catch(() => {});
      if (!mine)
        void api
          .authenticated(
            `/conversations/${message.conversationId}/messages/delivered`,
            { messageId: message.id },
          )
          .catch(() => {});
    };
    const onHistoryCleared = (event: {
      conversationId: string;
      clearedAfterSequence: string;
    }) => {
      if (stopped) return;
      applyClearedHistoryState(
        event.conversationId,
        event.clearedAfterSequence,
      );
    };
    const onConversationDissolved = (event: { conversationId: string }) => {
      if (stopped) return;
      setItems((previous) =>
        previous.filter((item) => !sameId(item.id, event.conversationId)),
      );
      if (sameId(selectedId.current, event.conversationId)) {
        setSelected(undefined);
        setMembers([]);
        setShowInfo(false);
        setWorkspacePanel(undefined);
        setConfirmation(undefined);
        setNotice('Nhóm trò chuyện đã được chủ nhóm giải tán.');
      }
    };
    const onFriendsUpdated = () => {
      if (stopped) return;
      void loadFriends().catch(() => {});
      void list(undefined, true).catch(() => {});
    };
    client.on('account:visibility', onAccountVisibility);
    client.on('message:created', onMessageCreated);
    client.on('conversation:history-cleared', onHistoryCleared);
    client.on('conversation:dissolved', onConversationDissolved);
    client.on('friends:updated', onFriendsUpdated);
    return () => {
      stopped = true;
      client.off('account:visibility', onAccountVisibility);
      client.off('message:created', onMessageCreated);
      client.off('conversation:history-cleared', onHistoryCleared);
      client.off('conversation:dissolved', onConversationDissolved);
      client.off('friends:updated', onFriendsUpdated);
      hub.release();
    };
  }, [user.id]);
  useEffect(() => {
    if (!active) return;
    const refreshFriends = () => {
      void loadFriends().catch(() => {
        if (live.current) {
          setFriendsUnavailable(true);
          setFriendsLoading(false);
        }
      });
    };
    refreshFriends();
    const handleBackgroundListFailure = (failure: unknown) => {
      const isTransient =
        failure instanceof api.ApiError &&
        (failure.status === 0 || failure.status >= 500);
      if (isTransient && conversationIds.current.length > 0) return;
      if (isTransient) transientListError.current = true;
      fail(failure);
    };
    void list().catch((failure) => {
      setListLoading(false);
      handleBackgroundListFailure(failure);
    });
    let lastResumeRefreshAt = Date.now();
    const refresh = (force = false) => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (!force && now - lastResumeRefreshAt < 2500) return;
      lastResumeRefreshAt = now;
      void list(undefined, true).catch(handleBackgroundListFailure);
      refreshFriends();
    };
    const onFocus = () => refresh(false);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refresh(false);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) refresh(true);
    };
    const onOnline = () => refresh(true);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        lastResumeRefreshAt = Date.now();
        void list(undefined, true).catch(handleBackgroundListFailure);
        refreshFriends();
      }
    }, 30000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearInterval(interval);
    };
  }, [active]);
  function openConversationById(conversationId: string) {
    setCreating(false);
    setShowInfo(false);
    setWorkspacePanel(undefined);
    setConfirmation(undefined);
    setError('');
    setNotice('');
    const existing = itemsRef.current.find((item) =>
      sameId(item.id, conversationId),
    );
    if (existing) {
      readVersion.current++;
      if (existing.type === 'self') {
        setFilter('');
        setCategory('all');
        setCloudCollapsed(false);
      }
      if (isIncomingMessageRequest(existing)) setCategory('requests');
      else if (category === 'requests') setCategory('all');
      setSelected(existing);
      setMembers(
        existing.peer
          ? [
              { id: user.id, user, role: 'member' },
              { id: existing.peer.id, user: existing.peer, role: 'member' },
            ]
          : [],
      );
      if (existing.type === 'group') {
        void detail(existing.id).catch(fail);
      }
      return;
    }
    void run(() => detail(conversationId));
  }
  useEffect(() => {
    if (!recipient || busy || handledRecipient.current === recipient.key)
      return;
    handledRecipient.current = recipient.key;
    void startDirect(recipient.id);
  }, [recipient?.key, busy]);
  useEffect(() => {
    if (
      !openConversationId ||
      busy ||
      handledOpenConversation.current === openConversationId.key
    )
      return;
    handledOpenConversation.current = openConversationId.key;
    openConversationById(openConversationId.id);
  }, [openConversationId?.key, busy]);
  const visibleThreads = visibleConversations(
    items,
    category,
    filter,
    directNames,
  );
  const matchingSidebarFriends = filter.trim()
    ? friends.filter(
        (peer) =>
          peer.displayName
            .toLocaleLowerCase('vi')
            .includes(filter.toLocaleLowerCase('vi').trim()) &&
          !visibleThreads.some(
            (thread) =>
              thread.type === 'direct' && sameId(thread.peer?.id, peer.id),
          ),
      )
    : [];
  const matchingNonFriends = filter.trim()
    ? searchedUsers.filter(
        (peer) =>
          !sameId(peer.id, user.id) &&
          !friends.some((f) => sameId(f.id, peer.id)) &&
          !visibleThreads.some(
            (thread) =>
              thread.type === 'direct' && sameId(thread.peer?.id, peer.id),
          ),
      )
    : [];
  const incomingThreadsCount = items.filter(isIncomingMessageRequest).length;
  const incomingRequestsApiCount = messageRequests.filter(
    (req) => req.direction !== 'outgoing',
  ).length;
  const incomingMessageRequestsCount = Math.max(
    incomingThreadsCount,
    incomingRequestsApiCount,
  );
  const fallbackIncomingRequests = messageRequests.filter(
    (req) =>
      req.direction !== 'outgoing' &&
      !items.some(
        (item) => item.type === 'direct' && sameId(item.peer?.id, req.user.id),
      ) &&
      req.user.displayName
        .toLocaleLowerCase('vi')
        .includes(filter.toLocaleLowerCase('vi').trim()),
  );
  const isCloud = selected?.type === 'self';
  const [checkout, setCheckout] = useState(false);
  const [revision, setRevision] = useState(0);
  const [restoreKey, setRestoreKey] = useState(0);
  const screen = useCloudScreen(user.id, isCloud && active);
  const locked = isCloud && screen.locked;
  const usage = useCloudUsage(
    api.authenticated,
    sharedMessages,
    isCloud && active && !locked,
    revision,
  );
  useEffect(() => {
    if (!isCloud || !active || locked) {
      setCloudTab(undefined);
      setCheckout(false);
    }
  }, [isCloud, active, locked]);
  const cloudId = items.find((item) => item.type === 'self')?.id;
  useEffect(() => {
    onCloudChange?.(cloudId ? { id: cloudId, selected: isCloud } : undefined);
  }, [cloudId, isCloud, onCloudChange]);
  const showCloudPanel =
    isCloud &&
    !locked &&
    wideCloudLayout &&
    !cloudCollapsed &&
    !creating &&
    !showInfo;
  const isGroup = selected?.type === 'group';
  const owner = isGroup && selected.membership.role === 'owner';
  const manager = isGroup && selected.membership.role !== 'member';
  const selectedPeer =
    selected?.type === 'direct'
      ? (items.find((item) => sameId(item.id, selected.id))?.peer ??
        selected.peer ??
        members.find((member) => !sameId(member.user.id, user.id))?.user)
      : undefined;
  const selectedLiveItem = selected
    ? items.find((item) => sameId(item.id, selected.id))
    : undefined;
  const selectedMessageRequest = selected
    ? selectedLiveItem && selectedLiveItem.messageRequest !== undefined
      ? selectedLiveItem.messageRequest
      : (selected.messageRequest ?? null)
    : null;
  const heading = selected
    ? selected.type !== 'direct'
      ? selected.title
      : (getNickname(selected.nicknames, selectedPeer?.id) ??
        selectedPeer?.displayName ??
        'Trò chuyện riêng')
    : 'Hội thoại';
  async function loadFriends() {
    const [rows, notePage, reqPage] = await Promise.all([
      all<{ user: Peer }>('/friends'),
      api.authenticated<{ items: FriendNote[] }>('/notes'),
      api
        .authenticated<{
          items: {
            id: string;
            user: Peer;
            body?: string;
            createdAt?: string;
            direction?: 'incoming' | 'outgoing';
          }[];
        }>('/message-requests?direction=all&limit=20')
        .catch(() => ({ items: [] })),
    ]);
    if (live.current) {
      setFriends(rows.map((row) => row.user));
      setNotes(notePage.items);
      setMessageRequests(reqPage.items);
      setFriendsLoading(false);
      setFriendsUnavailable(false);
    }
  }
  async function create() {
    if (type === 'group' && title.trim().length > 200) {
      setError('Tên nhóm tối đa 200 ký tự.');
      return;
    }
    if (
      !chosen.length ||
      (type === 'group' && chosen.length >= GROUP_MEMBER_LIMIT)
    ) {
      setError(
        type === 'direct'
          ? 'Chọn một người nhận để bắt đầu trò chuyện.'
          : `Chọn từ 1 đến ${GROUP_MEMBER_LIMIT - 1} người bạn để tạo nhóm.`,
      );
      return;
    }
    const chosenNames = chosen
      .map((id) => friends.find((f) => sameId(f.id, id))?.displayName)
      .filter((n): n is string => !!n);
    const resolvedTitle =
      title.trim() ||
      [user.displayName, ...chosenNames]
        .filter(Boolean)
        .join(', ')
        .slice(0, 140) ||
      'Nhóm trò chuyện';

    await run(async () => {
      const fingerprint = JSON.stringify({
        title: resolvedTitle,
        memberIds: [...chosen].sort(),
      });
      if (!requestKey.current || requestKey.current.fingerprint !== fingerprint)
        requestKey.current = { fingerprint, id: crypto.randomUUID() };
      const body =
        type === 'direct'
          ? { type, recipientId: chosen[0] }
          : {
              type,
              title: resolvedTitle,
              memberIds: chosen,
              clientRequestId: requestKey.current.id,
            };
      const result = await api.authenticated<{ conversation: Conversation }>(
        '/conversations',
        body,
      );
      setCreating(false);
      await Promise.all([list(), detail(result.conversation.id)]);
      requestKey.current = undefined;
    });
  }
  async function startDirect(recipientId: string) {
    const existing = items.find(
      (item) => item.type === 'direct' && sameId(item.peer?.id, recipientId),
    );
    if (existing) {
      setCreating(false);
      setShowInfo(false);
      setConfirmation(undefined);
      setError('');
      setNotice('');
      setSelected(existing);
      setMembers(
        existing.peer
          ? [
              { id: user.id, user, role: 'member' },
              { id: existing.peer.id, user: existing.peer, role: 'member' },
            ]
          : [],
      );
      return;
    }
    const knownPeer =
      hydratedFriends.find((peer) => sameId(peer.id, recipientId)) ??
      searchedUsers.find((peer) => sameId(peer.id, recipientId)) ??
      messageRequests.find((req) => sameId(req.user.id, recipientId))?.user;
    await run(async () => {
      const result = await api.authenticated<{ conversation: Conversation }>(
        '/conversations',
        { type: 'direct', recipientId },
      );
      const resolvedPeer = knownPeer ?? result.conversation.peer ?? null;
      const nextConversation: Conversation = {
        ...result.conversation,
        peer: resolvedPeer,
      };
      setCreating(false);
      setShowInfo(false);
      setConfirmation(undefined);
      setSelected(nextConversation);
      setMembers(
        resolvedPeer
          ? [
              { id: user.id, user, role: 'member' },
              { id: resolvedPeer.id, user: resolvedPeer, role: 'member' },
            ]
          : [],
      );
      if (!resolvedPeer) await detail(result.conversation.id);
      void list(undefined, true).catch(() => {});
    });
  }
  function applyComposeMode(kind: 'direct' | 'group') {
    setType(kind);
    setChosen([]);
    setTitle('');
    setError('');
    setNotice('');
    requestKey.current = undefined;
  }
  function compose(kind: 'direct' | 'group') {
    applyComposeMode(kind);
    setCreating(true);
    setSelected(undefined);
    setShowInfo(false);
    setFriendFilter('');
    setConfirmation(undefined);
    void loadFriends().catch(() => {});
  }

  async function acceptSelectedMessageRequest() {
    if (!selected) return;
    const reqId =
      selected.messageRequest?.id ??
      messageRequests.find((req) => sameId(req.user.id, selectedPeer?.id))?.id;
    await run(async () => {
      if (reqId) {
        await api.authenticated(
          `/message-requests/${reqId}`,
          { action: 'accept' },
          'PATCH',
        );
      }
      setSelected((prev) => (prev ? { ...prev, messageRequest: null } : prev));
      setItems((prev) =>
        prev.map((item) =>
          sameId(item.id, selected.id)
            ? { ...item, messageRequest: null }
            : item,
        ),
      );
      setCategory('all');
      await Promise.all([loadFriends(), list(undefined, true)]);
    }, 'Đã chấp nhận tin nhắn chờ.');
  }

  async function rejectSelectedMessageRequest() {
    if (!selected) return;
    const targetConvId = selected.id;
    const reqId =
      selected.messageRequest?.id ??
      messageRequests.find((req) => sameId(req.user.id, selectedPeer?.id))?.id;
    await run(async () => {
      if (reqId) {
        await api.authenticated(
          `/message-requests/${reqId}`,
          { action: 'reject' },
          'PATCH',
        );
      } else {
        await api.authenticated(
          `/conversations/${targetConvId}/history`,
          undefined,
          'DELETE',
        );
      }
      setSelected(undefined);
      setItems((prev) => prev.filter((item) => !sameId(item.id, targetConvId)));
      await Promise.all([loadFriends(), list(undefined, true)]);
    }, 'Đã xóa tin nhắn chờ.');
  }

  function confirmationAt(slot: string) {
    if (
      !selected ||
      !sameId(confirmation?.conversationId, selected.id) ||
      confirmation?.slot !== slot
    )
      return null;
    return (
      <section
        key={confirmation.path + confirmation.method}
        className="group-inline-confirm"
        role="group"
        aria-labelledby="group-action-title"
        aria-describedby="group-action-description"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) {
            event.stopPropagation();
            cancelConfirmation();
          }
        }}
      >
        <strong id="group-action-title">{confirmation.label}?</strong>
        <p id="group-action-description">{confirmation.text}</p>
        {error && (
          <p className="message error" role="alert">
            {error}
          </p>
        )}
        <div className="group-dialog-actions">
          <button
            type="button"
            className="secondary"
            autoFocus
            disabled={busy}
            onClick={cancelConfirmation}
          >
            Hủy
          </button>
          <button
            className="danger"
            disabled={busy}
            onClick={() =>
              void run(
                async () => {
                  let clearedResult:
                    | {
                        conversation: Conversation;
                        clearedAfterSequence: string;
                      }
                    | undefined;
                  try {
                    const res = await api.authenticated(
                      confirmation.path,
                      confirmation.body,
                      confirmation.method,
                    );
                    if (confirmation.clearHistory)
                      clearedResult = res as {
                        conversation: Conversation;
                        clearedAfterSequence: string;
                      };
                  } catch (e) {
                    if (
                      confirmation.leave &&
                      e instanceof api.ApiError &&
                      e.status === 404
                    ) {
                      /* Already left. */
                    } else {
                      if (!confirmation.leave)
                        await detail(selected.id).catch(() => {});
                      throw e;
                    }
                  }
                  const wasClearHistory = !!confirmation.clearHistory;
                  const wasLeave = !!confirmation.leave;
                  const targetId = selected.id;
                  cancelConfirmation();
                  if (wasLeave) {
                    setItems((previous) =>
                      previous.filter((item) => !sameId(item.id, targetId)),
                    );
                    setSelected(undefined);
                    setMembers([]);
                    setShowInfo(false);
                    setWorkspacePanel(undefined);
                  } else if (wasClearHistory && clearedResult) {
                    applyClearedHistoryState(
                      selected.id,
                      clearedResult.clearedAfterSequence,
                    );
                    setWorkspacePanel(undefined);
                    setShowInfo(false);
                  } else {
                    await detail(selected.id);
                  }
                  await list();
                },
                confirmation.clearHistory
                  ? 'Đã xóa lịch sử trò chuyện phía bạn.'
                  : confirmation.dissolve
                    ? confirmation.dissolveCommunity
                      ? 'Đã giải tán cộng đồng và khôi phục hạn mức Business.'
                      : 'Đã giải tán nhóm.'
                    : 'Đã cập nhật hội thoại.',
              )
            }
          >
            {confirmation.label}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      className={`conversations messenger-layout${selected || creating ? ' has-thread' : ''}${selected && !isCloud && !creating && !showInfo ? ' has-summary' : ''}${showCloudPanel ? ' has-cloud-panel' : ''}`}
      aria-busy={busy}
    >
      <aside className="thread-sidebar" aria-label="Danh sách trò chuyện">
        {joinToken && (
          <div
            className="invite-panel"
            role="region"
            aria-label="Lời mời vào nhóm"
          >
            <strong>Bạn có lời mời vào nhóm</strong>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const { id } = await api.authenticated<{ id: string }>(
                    '/conversations/invites/join',
                    { token: joinToken },
                  );
                  await Promise.all([list(), detail(id)]);
                  history.replaceState(
                    history.state,
                    '',
                    location.pathname + location.search,
                  );
                  setJoinToken(null);
                })
              }
            >
              Tham gia nhóm
            </button>
          </div>
        )}
        <div className="thread-sidebar-heading">
          <h2>Đoạn chat</h2>
          {onToggleAiChat && (
            <button
              type="button"
              className={`thread-ai-btn${aiChatOpen ? ' is-on' : ''}`}
              aria-label="Trợ lý PingPong AI"
              title="Trợ lý PingPong AI"
              aria-pressed={aiChatOpen}
              onClick={onToggleAiChat}
            >
              <Sparkles size={18} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
          {onOpenAutoReply && (
            <button
              type="button"
              className={`thread-autoreply-btn ${autoReplyEnabled ? 'is-on' : ''}`}
              aria-label={
                autoReplyEnabled
                  ? 'Phản hồi tự động đang bật — Nhấn để cài đặt'
                  : 'Cài đặt phản hồi tự động'
              }
              title={
                autoReplyEnabled
                  ? 'Phản hồi tự động: Đang bật'
                  : 'Phản hồi tự động: Đang tắt'
              }
              disabled={busy}
              onClick={onOpenAutoReply}
            >
              <Clock size={18} strokeWidth={2} aria-hidden="true" />
              {autoReplyEnabled && (
                <span className="thread-autoreply-dot" aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="button"
            className="secondary accept"
            aria-label="Tin nhắn mới hoặc tạo nhóm"
            title="Tin nhắn mới hoặc tạo nhóm"
            disabled={busy}
            onClick={() => compose(category === 'group' ? 'group' : 'direct')}
          >
            <UiIcon name="compose" />
          </button>
        </div>
        <div className="thread-search">
          <UiIcon name="search" size={18} />
          <input
            aria-label="Tìm cuộc trò chuyện, bạn bè và tin nhắn"
            placeholder="Tìm bạn bè, nhóm và tin nhắn…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <ActiveFriends
          loading={friendsLoading}
          unavailable={friendsUnavailable}
          online={onlineFriends}
          friends={hydratedFriends}
          presence={presence}
          notes={notes}
          currentUser={user}
          hasFriends={friends.length > 0}
          presenceLoaded={Object.keys(presence).length > 0}
          busy={busy}
          onRetry={() => void run(loadFriends)}
          onPreload={(peerId) => {
            const existing = items.find(
              (item) => item.type === 'direct' && sameId(item.peer?.id, peerId),
            );
            if (existing) preload(existing.id);
          }}
          onOpen={(peerId) => void startDirect(peerId)}
          onNoteChange={(note) =>
            setNotes((previous) => [
              ...(note ? [note] : []),
              ...previous.filter((item) => !sameId(item.user.id, user.id)),
            ])
          }
        />
        <div className="thread-filters" aria-label="Lọc đoạn chat">
          {(
            [
              ['all', 'Tất cả'],
              ['unread', 'Chưa đọc'],
              ['group', 'Nhóm'],
              ['requests', 'Tin nhắn chờ'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              title={label}
              aria-label={
                key === 'requests'
                  ? `Tin nhắn chờ${incomingMessageRequestsCount > 0 ? `, ${incomingMessageRequestsCount} lời mời` : ''}`
                  : label
              }
              aria-pressed={category === key}
              onClick={() => setCategory(key)}
            >
              {key === 'requests' ? 'Chờ' : label}
              {key === 'requests' && incomingMessageRequestsCount > 0 && (
                <span className="thread-filter-badge">
                  {incomingMessageRequestsCount > 99
                    ? '99+'
                    : incomingMessageRequestsCount}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="thread-tools">
          <button
            className="retry"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await Promise.all([list(), loadFriends()]);
              })
            }
          >
            Tải lại
          </button>
        </div>
        {category === 'requests' ? (
          <>
            <ul className="thread-list">
              {visibleThreads.map((item) => (
                <ThreadListItem
                  key={item.id}
                  hideCloudPreview={screen.enabled}
                  item={item}
                  currentUserId={user.id}
                  selected={sameId(selected?.id, item.id)}
                  busy={busy}
                  directNames={directNames}
                  presence={presence}
                  onPreload={() => preload(item.id)}
                  onSelect={() => {
                    setSelected(item);
                    setMembers(
                      item.peer
                        ? [
                            { id: user.id, user, role: 'member' },
                            {
                              id: item.peer.id,
                              user: item.peer,
                              role: 'member',
                            },
                          ]
                        : [],
                    );
                    setCreating(false);
                    setShowInfo(false);
                    setConfirmation(undefined);
                  }}
                />
              ))}
              {fallbackIncomingRequests.map((req) => (
                <li key={req.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void startDirect(req.user.id)}
                  >
                    <span className="peer-avatar" aria-hidden="true">
                      <Avatar peer={req.user} />
                    </span>
                    <span className="thread-summary">
                      <strong>{req.user.displayName}</strong>
                      <div className="thread-preview-row">
                        <small>{req.body ?? 'Tin nhắn chờ mới'}</small>
                      </div>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {visibleThreads.length === 0 &&
              fallbackIncomingRequests.length === 0 && (
                <p className="list-status">
                  {filter
                    ? 'Không tìm thấy tin nhắn chờ phù hợp.'
                    : 'Chưa có tin nhắn chờ nào từ người lạ.'}
                </p>
              )}
          </>
        ) : (
          <>
            <ul className="thread-list">
              {visibleThreads.map((item) => (
                <ThreadListItem
                  key={item.id}
                  hideCloudPreview={screen.enabled}
                  item={item}
                  currentUserId={user.id}
                  selected={sameId(selected?.id, item.id)}
                  busy={busy}
                  directNames={directNames}
                  presence={presence}
                  onPreload={() => preload(item.id)}
                  onSelect={() => {
                    if (item.type === 'self') {
                      openConversationById(item.id);
                      return;
                    }
                    setSelected(item);
                    setMembers(
                      item.peer
                        ? [
                            { id: user.id, user, role: 'member' },
                            {
                              id: item.peer.id,
                              user: item.peer,
                              role: 'member',
                            },
                          ]
                        : [],
                    );
                    setCreating(false);
                    setShowInfo(false);
                    setConfirmation(undefined);
                    // Direct rows already contain the peer and membership.
                    if (item.type === 'group') void detail(item.id).catch(fail);
                  }}
                />
              ))}
            </ul>
            {matchingSidebarFriends.length > 0 && (
              <>
                <p className="workspace-search-heading">Bạn bè</p>
                <ul className="thread-list">
                  {matchingSidebarFriends.map((peer) => (
                    <li key={peer.id}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void startDirect(peer.id)}
                      >
                        <span className="peer-avatar presence-avatar">
                          {getPresence(peer.id)?.online && (
                            <span
                              className="presence-dot"
                              aria-label="Đang hoạt động"
                            />
                          )}
                          <Avatar peer={peer} />
                        </span>
                        <span className="thread-summary">
                          <strong>{peer.displayName}</strong>
                          <div className="thread-preview-row">
                            <small>
                              {presenceLabel(getPresence(peer.id)) ||
                                'Nhấn để bắt đầu trò chuyện'}
                            </small>
                          </div>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {matchingNonFriends.length > 0 && (
              <>
                <p className="workspace-search-heading">
                  Mọi người trên PingPong
                </p>
                <ul className="thread-list">
                  {matchingNonFriends.map((peer) => (
                    <li key={peer.id}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setFilter('');
                          void startDirect(peer.id);
                        }}
                      >
                        <span className="peer-avatar">
                          <Avatar peer={peer} />
                        </span>
                        <span className="thread-summary">
                          <strong>{peer.displayName}</strong>
                          <div className="thread-preview-row">
                            <small>Chưa kết bạn · Nhấn để nhắn tin</small>
                          </div>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {filter.trim() &&
              (searchingMessages || searchedMessages.length > 0) && (
                <>
                  <p className="workspace-search-heading">Tin nhắn phù hợp</p>
                  {searchingMessages && !searchedMessages.length && (
                    <p className="list-status" role="status">
                      Đang tìm tin nhắn…
                    </p>
                  )}
                  <ul className="thread-list">
                    {searchedMessages.map((hit) => {
                      const thread = items.find((item) =>
                        sameId(item.id, hit.conversationId),
                      );
                      if (thread?.type === 'self' && screen.enabled)
                        return null;
                      const title = thread
                        ? conversationTitle(thread, directNames)
                        : (friends.find((f) => sameId(f.id, hit.senderId))
                            ?.displayName ?? 'Cuộc trò chuyện');
                      return (
                        <li key={hit.id}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              requestJumpToMessage(hit.conversationId, hit.id)
                            }
                          >
                            <span className="peer-avatar">
                              <Avatar
                                peer={
                                  thread?.peer ?? {
                                    displayName: title,
                                  }
                                }
                              />
                            </span>
                            <span className="thread-summary">
                              <strong>{title}</strong>
                              <div className="thread-preview-row">
                                <small>{hit.body}</small>
                              </div>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            {!listLoading &&
              items.length > 0 &&
              visibleThreads.length === 0 &&
              matchingSidebarFriends.length === 0 &&
              matchingNonFriends.length === 0 &&
              !searchingMessages &&
              searchedMessages.length === 0 && (
                <p className="list-status">
                  {filter
                    ? 'Không tìm thấy cuộc trò chuyện, bạn bè hay tin nhắn phù hợp.'
                    : category === 'unread'
                      ? 'Bạn đã đọc hết tin nhắn.'
                      : 'Chưa có cuộc trò chuyện nhóm.'}
                </p>
              )}
            {listLoading && !items.length && (
              <p className="list-status" role="status">
                Đang tải đoạn chat…
              </p>
            )}
            {!listLoading && !busy && !error && !items.length && (
              <p className="list-status">
                Chưa có đoạn chat. Chọn “Nhắn mới” để bắt đầu.
              </p>
            )}
            {cursor && (
              <button
                className="secondary load-more"
                disabled={busy}
                onClick={() => void run(() => list(cursor))}
              >
                Xem thêm
              </button>
            )}
          </>
        )}
      </aside>
      <div className="thread-content">
        <div className="conversation-toolbar">
          {(selected || creating) && (
            <button
              className="chat-back"
              type="button"
              aria-label="Trở về danh sách trò chuyện"
              onClick={() => {
                readVersion.current++;
                setSelected(undefined);
                setCreating(false);
                setShowInfo(false);
                setConfirmation(undefined);
                setError('');
                setNotice('');
              }}
            >
              ←
            </button>
          )}
          <h2>
            {selected ? (
              <button
                className="chat-heading"
                type="button"
                disabled={busy || locked}
                aria-label={
                  isCloud ? 'Mở kho tài liệu' : 'Xem thông tin cuộc trò chuyện'
                }
                aria-expanded={isCloud ? !!cloudTab : showInfo}
                onClick={toggleConversationInfo}
              >
                <span className="chat-header-avatar">
                  {isCloud ? (
                    <CloudAvatar tier={usage?.tier} />
                  ) : (
                    <Avatar
                      peer={selected.peer ?? { displayName: heading ?? 'Nhóm' }}
                    />
                  )}
                </span>
                <span
                  className="chat-header-title"
                  title={heading ?? undefined}
                >
                  <span className="chat-header-name-row">
                    <span className="chat-header-name">{heading}</span>
                  </span>
                  <small>
                    {isCloud ? (
                      locked ? (
                        'Đã khóa trên thiết bị này'
                      ) : showCloudPanel ? (
                        'Lưu và đồng bộ trên các thiết bị của bạn'
                      ) : (
                        <CloudMeter usage={usage} />
                      )
                    ) : selected.type === 'group' ? (
                      'Trò chuyện nhóm'
                    ) : selectedPeer && getPresence(selectedPeer.id) ? (
                      <span
                        className={`presence-status${getPresence(selectedPeer.id)?.online ? ' is-online' : ''}`}
                      >
                        <span aria-hidden="true" />
                        {presenceLabel(getPresence(selectedPeer.id))}
                      </span>
                    ) : null}
                  </small>
                </span>
              </button>
            ) : creating ? (
              type === 'direct' ? (
                'Tin nhắn mới'
              ) : (
                'Tạo nhóm'
              )
            ) : (
              'PingPong'
            )}
          </h2>
          {!locked && (selected || onToggleAiChat) && (
            <div className="chat-call-actions">
              {!selected && onToggleAiChat && (
                <button
                  type="button"
                  className="chat-info-button ai-toolbar-toggle"
                  title="Trợ lý PingPong AI"
                  aria-label="Trợ lý PingPong AI"
                  aria-pressed={aiChatOpen}
                  onClick={onToggleAiChat}
                >
                  <Sparkles size={19} aria-hidden="true" />
                </button>
              )}
              {selected && (
                <>
                  {isCloud && wideCloudLayout ? (
                    <button
                      type="button"
                      className="chat-info-button cloud-panel-toggle"
                      aria-label="Thông tin PingPong Cloud"
                      title={
                        showCloudPanel
                          ? 'Ẩn thông tin Cloud'
                          : 'Hiện thông tin Cloud'
                      }
                      aria-expanded={showCloudPanel}
                      onClick={() =>
                        setCloudCollapsed((collapsed) => !collapsed)
                      }
                    >
                      <PanelRight size={21} aria-hidden="true" />
                    </button>
                  ) : isCloud ? (
                    <button
                      type="button"
                      className="chat-info-button"
                      aria-label="Tệp, ảnh, video và liên kết"
                      title="Kho tài liệu"
                      onClick={toggleConversationInfo}
                    >
                      <FolderOpen size={20} />
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="chat-info-button"
                        disabled={selectedMessageRequest?.status === 'pending'}
                        title={
                          selectedMessageRequest?.status === 'pending'
                            ? 'Kết bạn hoặc chấp nhận tin nhắn chờ để gọi thoại'
                            : 'Gọi thoại'
                        }
                        aria-label="Gọi thoại"
                        onClick={() =>
                          void callStart.current?.(selected.id, 'audio')
                        }
                      >
                        <UiIcon name="phone" />
                      </button>
                      <button
                        type="button"
                        className="chat-info-button"
                        disabled={selectedMessageRequest?.status === 'pending'}
                        title={
                          selectedMessageRequest?.status === 'pending'
                            ? 'Kết bạn hoặc chấp nhận tin nhắn chờ để gọi video'
                            : 'Gọi video'
                        }
                        aria-label="Gọi video"
                        onClick={() =>
                          void callStart.current?.(selected.id, 'video')
                        }
                      >
                        <UiIcon name="video" />
                      </button>
                    </>
                  )}
                  <button
                    ref={headerMenuButton}
                    type="button"
                    className={`chat-info-button header-more-button${aiChatOpen || workspacePanel || showInfo ? ' has-active' : ''}`}
                    title="Thêm tiện ích"
                    aria-label="Thêm tiện ích cuộc trò chuyện"
                    aria-expanded={headerMenuOpen}
                    aria-haspopup="dialog"
                    onClick={() => setHeaderMenuOpen((open) => !open)}
                  >
                    <MoreHorizontal size={19} aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {selected && !locked && (
          <HeaderOverflowSheet
            isCloud={isCloud}
            open={headerMenuOpen}
            anchorRef={headerMenuButton}
            title={heading ?? 'Cuộc trò chuyện'}
            isGroup={selected.type === 'group'}
            aiChatOpen={aiChatOpen}
            canToggleAi={!!onToggleAiChat}
            workspacePanel={workspacePanel}
            showInfo={showInfo}
            muted={!!muted[normalizeId(selected.id)]}
            canReportPeer={!isGroup && !!selectedPeer}
            reportPeerLabel="Báo cáo người dùng"
            onClose={() => setHeaderMenuOpen(false)}
            onToggleAi={() => onToggleAiChat?.()}
            onToggleSearch={() => toggleWorkspacePanel('search')}
            onTogglePins={() => toggleWorkspacePanel('group')}
            onToggleMute={isCloud ? undefined : () => toggleMute(selected.id)}
            onOpenSharedMedia={
              isCloud
                ? undefined
                : (mediaType) =>
                    setMediaView({ id: selected.id, type: mediaType })
            }
            onReportPeer={
              !isGroup && selectedPeer
                ? () =>
                    setReportTarget({
                      targetType: 'user',
                      targetId: selectedPeer.id,
                      label: `Báo cáo ${selectedPeer.displayName}`,
                    })
                : undefined
            }
            onToggleInfo={toggleConversationInfo}
          />
        )}
        {!locked && workspacePanel === 'search' && selected && (
          <MessageSearch
            conversationId={selected.id}
            onClose={() => setWorkspacePanel(undefined)}
            onJumpToMessage={(messageId) =>
              requestJumpToMessage(selected.id, messageId)
            }
          />
        )}
        {!locked && workspacePanel === 'group' && selected && (
          <GroupTools
            key={selected.id}
            isGroup={selected.type === 'group'}
            canManage={
              selected.type === 'group' &&
              (selected.membership.role === 'owner' ||
                selected.membership.role === 'admin')
            }
            conversationId={selected.id}
            userId={user.id}
            onClose={() => setWorkspacePanel(undefined)}
            onJumpToMessage={(messageId) =>
              requestJumpToMessage(selected.id, messageId)
            }
          />
        )}
        {error && (
          <div className="message error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="message success" role="status">
            {notice}
          </div>
        )}
        {busy && (
          <p className="list-status" role="status">
            Đang cập nhật…
          </p>
        )}
        {creating && !selected && (
          <ComposeForm
            type={type}
            onTypeChange={applyComposeMode}
            currentUserName={user.displayName}
            currentUserId={user.id}
            busy={busy}
            title={title}
            onTitle={setTitle}
            friends={friends}
            matchingFriends={matchingFriends}
            friendFilter={friendFilter}
            onFriendFilter={setFriendFilter}
            chosen={chosen}
            onToggleChosen={(peerId) =>
              setChosen((previous) =>
                previous.some((id) => sameId(id, peerId))
                  ? previous.filter((id) => !sameId(id, peerId))
                  : [...previous, peerId],
              )
            }
            onStartDirect={(peerId) => void startDirect(peerId)}
            onSubmit={() => void create()}
            onCancel={() => setCreating(false)}
          />
        )}
        {!selected && !creating && (
          <div className="chat-placeholder">
            <span className="chat-symbol">✉</span>
            <h2>Những cuộc trò chuyện của bạn</h2>
            <p>Chọn một đoạn chat hoặc nhắn mới cho một người bạn.</p>
            <button
              className="secondary accept"
              disabled={busy}
              onClick={() => compose('direct')}
            >
              Nhắn mới
            </button>
          </div>
        )}
        {locked && <CloudPin screen={screen} mode="unlock" />}
        {selected && !showInfo && !locked && (
          <Chat
            isCloud={isCloud}
            cloudMaxMb={usage?.maxFileMb}
            key={isCloud ? selected.id + restoreKey : selected.id}
            conversationId={selected.id}
            isGroup={selected.type === 'group'}
            canManageGroup={manager}
            onMessagesChange={setSharedMessages}
            onTimelineReady={setReadyTimeline}
            user={user}
            peers={members.map((member) => ({
              ...member.user,
              displayName:
                getNickname(selected.nicknames, member.user.id) ??
                getNickname(selected.nicknames, member.id) ??
                member.user.displayName,
            }))}
            background={selected.background}
            active={active}
            initialLastReadSequence={selected.membership.lastReadSequence}
            initialUnreadCount={
              selectedLiveItem?.unreadCount ?? selected.unreadCount ?? 0
            }
            jumpTarget={jumpTarget}
            messageRequest={selectedMessageRequest}
            requestActionBusy={busy}
            onAcceptMessageRequest={() => void acceptSelectedMessageRequest()}
            onRejectMessageRequest={() => void rejectSelectedMessageRequest()}
            onReadSequence={(sequence, loaded) =>
              setItems((previous) =>
                previous.map((item) =>
                  sameId(item.id, selected.id) &&
                  BigInt(sequence) >
                    BigInt(item.membership.lastReadSequence ?? '0')
                    ? {
                        ...item,
                        membership: {
                          ...item.membership,
                          lastReadSequence: sequence,
                        },
                        unreadCount:
                          item.lastMessage &&
                          BigInt(sequence) >= BigInt(item.lastMessage.sequence)
                            ? 0
                            : Math.max(
                                0,
                                (item.unreadCount ?? 0) -
                                  loaded.filter(
                                    (message) =>
                                      !message.deletedAt &&
                                      !sameId(message.senderId, user.id) &&
                                      BigInt(message.sequence) >
                                        BigInt(
                                          item.membership.lastReadSequence ??
                                            '0',
                                        ) &&
                                      BigInt(message.sequence) <=
                                        BigInt(sequence),
                                  ).length,
                              ),
                      }
                    : item,
                ),
              )
            }
            onLatestMessage={(message) => {
              const mine = sameId(message.senderId, user.id);
              const autoAccepted =
                mine &&
                (selected.messageRequest?.direction === 'incoming' ||
                  items.find((i) => sameId(i.id, message.conversationId))
                    ?.messageRequest?.direction === 'incoming');
              if (autoAccepted) {
                setSelected((prev) =>
                  prev && sameId(prev.id, message.conversationId)
                    ? { ...prev, messageRequest: null }
                    : prev,
                );
                setCategory('all');
                void loadFriends().catch(() => {});
              }
              setItems((previous) => {
                const preview = {
                  ...message,
                  body: message.body?.slice(0, 200) ?? null,
                  senderName: members.find((member) =>
                    sameId(member.user.id, message.senderId),
                  )?.user.displayName,
                };
                if (
                  !previous.some((item) =>
                    sameId(item.id, message.conversationId),
                  )
                ) {
                  if (!sameId(selected?.id, message.conversationId))
                    return previous;
                  void list(undefined, true).catch(() => {});
                  void loadFriends().catch(() => {});
                  return [
                    {
                      ...selected,
                      peer: selectedPeer ?? selected.peer,
                      messageRequest: autoAccepted
                        ? null
                        : selected.messageRequest,
                      updatedAt: message.createdAt,
                      lastMessage: preview,
                      unreadCount: 0,
                    },
                    ...previous,
                  ];
                }
                return previous.map((item) =>
                  sameId(item.id, message.conversationId) &&
                  (!item.lastMessage ||
                    BigInt(message.sequence) >=
                      BigInt(item.lastMessage.sequence))
                    ? {
                        ...item,
                        messageRequest: autoAccepted
                          ? null
                          : item.messageRequest,
                        updatedAt:
                          Date.parse(message.createdAt) >
                          Date.parse(item.updatedAt ?? item.createdAt)
                            ? message.createdAt
                            : item.updatedAt,
                        lastMessage: preview,
                      }
                    : item,
                );
              });
            }}
            onExpired={onExpired}
          />
        )}
        {selected && showInfo && (
          <section
            key={selected.id}
            className="conversation-details"
            aria-label="Thông tin cuộc trò chuyện"
          >
            <div className="conversation-details-topbar">
              <button
                type="button"
                className="secondary details-back"
                onClick={() => setShowInfo(false)}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Quay lại trò chuyện</span>
              </button>
            </div>

            <div className="conversation-details-hero">
              <span className="conversation-details-avatar">
                <Avatar
                  peer={
                    selected.peer ?? {
                      id: selected.id,
                      displayName: heading ?? 'Nhóm',
                    }
                  }
                />
              </span>
              <div className="conversation-details-identity">
                <h2 className="conversation-info-name">
                  {isGroup
                    ? heading
                    : (selected.peer?.displayName ??
                      'Thông tin cuộc trò chuyện')}
                </h2>
                <div className="conversation-details-badges">
                  {isGroup ? (
                    <>
                      <span className="details-meta-pill">
                        {members.length}/
                        {selected.memberLimit ?? GROUP_MEMBER_LIMIT} thành viên
                      </span>
                      <span className="details-meta-pill is-role">
                        {roles[selected.membership.role]}
                      </span>
                      {(selected.memberLimit ?? GROUP_MEMBER_LIMIT) >
                        GROUP_MEMBER_LIMIT && (
                        <span className="details-meta-pill is-community">
                          <Crown size={12} aria-hidden="true" />
                          <span>Cộng đồng Business</span>
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="details-meta-pill">Trò chuyện riêng</span>
                  )}
                </div>
              </div>
            </div>

            {owner &&
              (selected.memberLimit ?? GROUP_MEMBER_LIMIT) ===
                GROUP_MEMBER_LIMIT &&
              (() => {
                const hasBusiness = Boolean(
                  user.isBusiness || user.businessTier,
                );
                return (
                  <div className="community-upgrade-card">
                    <div className="community-upgrade-main">
                      <span
                        className="community-upgrade-icon"
                        aria-hidden="true"
                      >
                        <Crown size={18} />
                      </span>
                      <div className="community-upgrade-copy">
                        <div className="community-upgrade-title-row">
                          <strong>Nâng cấp lên Cộng đồng</strong>
                          {!hasBusiness && (
                            <span className="community-upgrade-badge">
                              Business
                            </span>
                          )}
                        </div>
                        <p>
                          {hasBusiness
                            ? 'Mở rộng giới hạn nhóm lên tới 1.000 thành viên với đặc quyền PingPong Business.'
                            : 'Đăng ký PingPong Business để mở rộng giới hạn nhóm từ 100 lên tới 1.000 thành viên.'}
                        </p>
                      </div>
                      {!confirmCommunityUpgrade && (
                        <button
                          type="button"
                          disabled={busy}
                          className="community-upgrade-cta"
                          onClick={() => {
                            if (hasBusiness) {
                              setConfirmCommunityUpgrade(true);
                            } else {
                              setShowInfo(false);
                              onOpenBusiness?.();
                            }
                          }}
                        >
                          {hasBusiness ? 'Nâng cấp' : 'Xem gói Business'}
                        </button>
                      )}
                    </div>
                    {hasBusiness && confirmCommunityUpgrade && (
                      <div
                        className="community-upgrade-confirm"
                        role="region"
                        aria-label="Xác nhận nâng cấp cộng đồng"
                      >
                        <span>
                          Kích hoạt chế độ Cộng đồng (tối đa 1.000 thành viên)
                          cho nhóm này theo hạn mức gói Business của bạn?
                        </span>
                        <div className="community-upgrade-confirm-actions">
                          <button
                            type="button"
                            className="community-upgrade-cta"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                const result = await api.authenticated<{
                                  conversation: Conversation;
                                }>(
                                  `/conversations/${selected.id}/community`,
                                  {},
                                );
                                applyCustomization(result.conversation);
                                setConfirmCommunityUpgrade(false);
                                await detail(selected.id);
                              }, 'Đã nâng cấp lên cộng đồng.')
                            }
                          >
                            {busy ? 'Đang nâng cấp…' : 'Xác nhận nâng cấp'}
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => setConfirmCommunityUpgrade(false)}
                          >
                            Hủy
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            <GroupInfoMenu
              key={selected.id}
              group={isGroup}
              onChange={() => {
                setConfirmation(undefined);
                setExpandedMember(undefined);
              }}
              sections={{
                members: () => (
                  <>
                    <h3>
                      Thành viên{' '}
                      <span className="member-count">{members.length}</span>
                    </h3>
                    <ul className="people-list group-member-list">
                      {members.map((member) => (
                        <li key={member.id}>
                          <span className="peer-avatar">
                            <Avatar peer={member.user} />
                          </span>
                          <div>
                            <strong>
                              {getNickname(
                                selected.nicknames,
                                member.user.id,
                              ) ?? member.user.displayName}
                              {sameId(member.user.id, user.id) ? ' (bạn)' : ''}
                            </strong>
                            <p className="hint">
                              {isGroup ? roles[member.role] : 'Thành viên'}
                              {!sameId(member.user.id, user.id) &&
                                getPresence(member.user.id) !== undefined &&
                                ` · ${presenceLabel(getPresence(member.user.id))}`}
                            </p>
                          </div>
                          {manager &&
                            !sameId(member.user.id, user.id) &&
                            (owner || member.role === 'member') && (
                              <button
                                type="button"
                                className="secondary group-member-toggle"
                                aria-label={`Quản lý ${member.user.displayName}`}
                                aria-expanded={sameId(
                                  expandedMember,
                                  member.id,
                                )}
                                disabled={busy}
                                onClick={() => {
                                  setConfirmation(undefined);
                                  setExpandedMember(
                                    sameId(expandedMember, member.id)
                                      ? undefined
                                      : member.id,
                                  );
                                }}
                              >
                                Quản lý
                              </button>
                            )}
                          {sameId(expandedMember, member.id) && (
                            <div className="peer-actions group-member-actions">
                              {owner && !sameId(member.user.id, user.id) && (
                                <>
                                  <button
                                    className="secondary"
                                    disabled={busy}
                                    onClick={(event) => {
                                      confirmTrigger.current =
                                        event.currentTarget;
                                      setError('');
                                      setConfirmation({
                                        slot: member.id,
                                        conversationId: selected.id,
                                        label:
                                          member.role === 'admin'
                                            ? 'Gỡ quyền quản trị'
                                            : 'Cấp quyền quản trị',
                                        text: `${member.role === 'admin' ? 'Gỡ quyền quản trị của' : 'Cấp quyền quản trị cho'} ${member.user.displayName}?`,
                                        path: `/conversations/${selected.id}/members/${member.user.id}`,
                                        method: 'PATCH',
                                        body: {
                                          role:
                                            member.role === 'admin'
                                              ? 'member'
                                              : 'admin',
                                        },
                                      });
                                    }}
                                  >
                                    {member.role === 'admin'
                                      ? 'Gỡ quản trị'
                                      : 'Cấp quản trị'}
                                  </button>
                                  <button
                                    className="secondary"
                                    disabled={busy}
                                    onClick={(event) => {
                                      confirmTrigger.current =
                                        event.currentTarget;
                                      setError('');
                                      setConfirmation({
                                        slot: member.id,
                                        conversationId: selected.id,
                                        label: 'Chuyển chủ nhóm',
                                        text: `Chuyển quyền chủ nhóm cho ${member.user.displayName}? Bạn sẽ trở thành quản trị viên.`,
                                        path: `/conversations/${selected.id}/transfer-ownership`,
                                        method: 'POST',
                                        body: { userId: member.user.id },
                                      });
                                    }}
                                  >
                                    Chuyển chủ nhóm
                                  </button>
                                </>
                              )}
                              {manager &&
                                !sameId(member.user.id, user.id) &&
                                (owner
                                  ? member.role !== 'owner'
                                  : member.role === 'member') && (
                                  <button
                                    className="danger"
                                    disabled={busy}
                                    onClick={(event) => {
                                      confirmTrigger.current =
                                        event.currentTarget;
                                      setError('');
                                      setConfirmation({
                                        slot: member.id,
                                        conversationId: selected.id,
                                        label: 'Xóa khỏi nhóm',
                                        text: `Xóa ${member.user.displayName} khỏi nhóm?`,
                                        path: `/conversations/${selected.id}/members/${member.user.id}`,
                                        method: 'DELETE',
                                      });
                                    }}
                                  >
                                    Xóa khỏi nhóm
                                  </button>
                                )}
                              {confirmationAt(member.id)}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                ),
                invite: () => (
                  <>
                    {isGroup && (
                      <GroupQrCard
                        conversationId={selected.id}
                        groupName={conversationTitle(selected, directNames)}
                        memberCount={members.length}
                        canReset={manager}
                        onNotice={setNotice}
                        onError={fail}
                      />
                    )}
                    {manager && (
                      <div className="invite-panel">
                        {friendsLoading ? (
                          <p role="status">Đang tải bạn bè…</p>
                        ) : friendsUnavailable ? (
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() => void run(loadFriends)}
                          >
                            Tải lại danh sách bạn bè
                          </button>
                        ) : (
                          !friends.length && (
                            <p className="hint">Danh sách bạn bè đang trống.</p>
                          )
                        )}
                        {friends.length > 0 && (
                          <InviteFriendPicker
                            capacity={
                              selected.memberLimit ?? GROUP_MEMBER_LIMIT
                            }
                            key={selected.id}
                            friends={friends}
                            members={members}
                            busy={busy}
                            onAdd={(peer) =>
                              run(async () => {
                                await api.authenticated(
                                  `/conversations/${selected.id}/members`,
                                  { userId: peer.id },
                                );
                                await Promise.all([
                                  detail(selected.id),
                                  list(undefined, true),
                                ]);
                              }, `Đã thêm ${peer.displayName} vào nhóm.`)
                            }
                          />
                        )}
                      </div>
                    )}
                  </>
                ),
                settings: () => (
                  <>
                    {manager && (
                      <form
                        noValidate
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!rename.trim() || rename.trim().length > 200) {
                            setError('Tên nhóm cần từ 1 đến 200 ký tự.');
                            return;
                          }
                          void run(async () => {
                            await api.authenticated(
                              `/conversations/${selected.id}`,
                              { title: rename.trim() },
                              'PATCH',
                            );
                            await detail(selected.id);
                            await list();
                          }, 'Đã đổi tên nhóm.');
                        }}
                      >
                        <label>
                          Tên nhóm
                          <input
                            value={rename}
                            maxLength={200}
                            disabled={busy}
                            onChange={(e) => setRename(e.target.value)}
                          />
                        </label>
                        <button
                          className="secondary"
                          disabled={busy || rename.trim() === selected.title}
                        >
                          Lưu tên nhóm
                        </button>
                      </form>
                    )}
                    <ConversationCustomization
                      key={selected.id}
                      conversation={selected}
                      members={members}
                      busy={busy}
                      isBusiness={Boolean(
                        user.isBusiness || user.businessTier === 'pro',
                      )}
                      onOpenBusiness={
                        onOpenBusiness
                          ? () => {
                              setShowInfo(false);
                              onOpenBusiness();
                            }
                          : undefined
                      }
                      onSave={(path, body) =>
                        run(async () => {
                          let result: { conversation: Conversation };
                          try {
                            result = await api.authenticated<{
                              conversation: Conversation;
                            }>(
                              `/conversations/${selected.id}/${path}`,
                              body,
                              'PATCH',
                            );
                          } catch (e) {
                            if (
                              e instanceof api.ApiError &&
                              e.code === 'HTTP_404'
                            ) {
                              throw new api.ApiError(
                                404,
                                'CUSTOMIZATION_UNAVAILABLE',
                              );
                            }
                            throw e;
                          }
                          applyCustomization(result.conversation);
                        }, 'Đã cập nhật tùy chỉnh đoạn chat.')
                      }
                    />
                  </>
                ),
                privacy: () => (
                  <>
                    <h3>Lịch sử và quyền riêng tư</h3>
                    <div className="conversation-danger-zone">
                      <button
                        type="button"
                        className="danger"
                        disabled={busy}
                        onClick={(event) => {
                          confirmTrigger.current = event.currentTarget;
                          setError('');
                          setConfirmation({
                            slot: 'history',
                            conversationId: selected.id,
                            label: 'Xóa lịch sử trò chuyện',
                            text: 'Tin nhắn đến thời điểm này sẽ được ẩn khỏi tài khoản của bạn. Các thành viên khác vẫn xem được lịch sử của họ.',
                            path: `/conversations/${selected.id}/history`,
                            method: 'DELETE',
                            clearHistory: true,
                          });
                        }}
                      >
                        Xóa lịch sử trò chuyện
                      </button>
                      {confirmationAt('history')}
                      {isGroup &&
                        (owner ? (
                          <>
                            <p className="hint">
                              Chuyển quyền chủ nhóm cho một thành viên trước khi
                              rời nhóm, hoặc giải tán hoàn toàn nhóm.
                            </p>
                            <button
                              type="button"
                              className="danger"
                              disabled={busy}
                              onClick={(event) => {
                                const isCommunity =
                                  (selected.memberLimit ?? GROUP_MEMBER_LIMIT) >
                                  GROUP_MEMBER_LIMIT;
                                confirmTrigger.current = event.currentTarget;
                                setError('');
                                setConfirmation({
                                  slot: 'dissolve',
                                  conversationId: selected.id,
                                  label: isCommunity
                                    ? 'Giải tán cộng đồng'
                                    : 'Giải tán nhóm',
                                  text: isCommunity
                                    ? 'Giải tán cộng đồng này? Mọi thành viên sẽ không còn truy cập được, liên kết mời sẽ bị hủy và hạn mức cộng đồng Business sẽ được khôi phục cho tài khoản của bạn.'
                                    : 'Giải tán nhóm này? Mọi thành viên sẽ không còn truy cập được và liên kết mời cũ sẽ bị hủy.',
                                  path: `/conversations/${selected.id}`,
                                  method: 'DELETE',
                                  leave: true,
                                  dissolve: true,
                                  dissolveCommunity: isCommunity,
                                });
                              }}
                            >
                              {(selected.memberLimit ?? GROUP_MEMBER_LIMIT) >
                              GROUP_MEMBER_LIMIT
                                ? 'Giải tán cộng đồng'
                                : 'Giải tán nhóm'}
                            </button>
                          </>
                        ) : (
                          <button
                            className="danger"
                            disabled={busy}
                            onClick={(event) => {
                              confirmTrigger.current = event.currentTarget;
                              setError('');
                              setConfirmation({
                                slot: 'leave',
                                conversationId: selected.id,
                                label: 'Rời nhóm',
                                text: 'Rời nhóm này? Bạn sẽ không còn truy cập được hội thoại.',
                                path: `/conversations/${selected.id}/members/${user.id}`,
                                method: 'DELETE',
                                leave: true,
                              });
                            }}
                          >
                            Rời nhóm
                          </button>
                        ))}
                      {confirmationAt('dissolve')}
                      {confirmationAt('leave')}
                    </div>
                  </>
                ),
              }}
            />
          </section>
        )}
      </div>
      {showCloudPanel && (
        <CloudSummaryPanel
          key={selected.id + restoreKey}
          usage={usage}
          onUpgrade={() => setCheckout(true)}
          conversationId={selected.id}
          sharedMessages={sharedMessages}
          timelineReady={sameId(readyTimeline, selected.id)}
          onOpen={setCloudTab}
        />
      )}
      {isCloud && !locked && checkout && (
        <CloudCheckout
          onClose={() => setCheckout(false)}
          onPaid={() => setRevision((n) => n + 1)}
        />
      )}
      {isCloud && !locked && cloudTab && (
        <CloudLibrary
          usage={usage}
          screen={screen}
          onUpgrade={() => {
            setCloudTab(undefined);
            setCheckout(true);
          }}
          onRestored={() => {
            clearCloudPreview(selected.id);
            clearConversationHistoryCache(
              `${normalizeId(user.id)}:${normalizeId(selected.id)}`,
            );
            setRestoreKey((n) => n + 1);
            setRevision((n) => n + 1);
            setCloudTab(undefined);
          }}
          conversationId={selected.id}
          initialTab={cloudTab}
          onClose={() => setCloudTab(undefined)}
        />
      )}
      {selected && !isCloud && !creating && !showInfo && (
        <ConversationSummaryPanel
          key={`${selected.id}:${selected.membership.clearedAfterSequence}`}
          previewKey={`${selected.id}:${selected.membership.clearedAfterSequence}`}
          conversationId={selected.id}
          heading={heading}
          peer={selectedPeer ?? undefined}
          memberCount={members.length}
          presence={presence}
          muted={!!muted[normalizeId(selected.id)]}
          clearingHistory={busy}
          searchActive={workspacePanel === 'search'}
          pinsActive={workspacePanel === 'group'}
          sharedMessages={sharedMessages}
          timelineReady={sameId(readyTimeline, selected.id)}
          onToggleSearch={() => toggleWorkspacePanel('search')}
          onTogglePins={() => toggleWorkspacePanel('group')}
          onToggleMute={() => toggleMute(selected.id)}
          onOpenInfo={() => {
            setShowInfo(true);
            void run(() => detail(selected.id));
          }}
          onClearHistory={() => clearConversationHistory(selected.id)}
          onViewAll={(type) => setMediaView({ id: selected.id, type })}
        />
      )}
      {mediaView && (
        <SharedMediaDialog
          key={`${mediaView.id}:${mediaView.type}`}
          conversationId={mediaView.id}
          type={mediaView.type}
          onClose={() => setMediaView(undefined)}
        />
      )}
      {reportTarget && (
        <ReportDialog
          target={reportTarget}
          onClose={() => setReportTarget(undefined)}
        />
      )}
      {incomingNotice &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="incoming-message-toast" role="status">
            <button
              type="button"
              onClick={() => {
                const targetId = incomingNotice.conversationId;
                setIncomingNotice(undefined);
                onActivateConversations?.();
                openConversationById(targetId);
              }}
            >
              <strong>Tin nhắn mới</strong>
              <span>{messageSummary(incomingNotice)}</span>
            </button>
            <button
              type="button"
              aria-label="Đóng thông báo"
              onClick={() => setIncomingNotice(undefined)}
            >
              ×
            </button>
          </div>,
          document.body,
        )}
      <CallExperience
        user={user}
        onExpired={onExpired}
        registerStart={registerCallStart}
        conversationMeta={Object.fromEntries([
          ...items.map((item) => [
            item.id,
            {
              title: conversationTitle(item, directNames),
              peer: item.peer ?? null,
            },
          ]),
          ...(selected
            ? [
                [
                  selected.id,
                  {
                    title: heading ?? conversationTitle(selected, directNames),
                    peer: selectedPeer ?? selected.peer ?? null,
                  },
                ] as const,
              ]
            : []),
        ])}
      />
    </section>
  );
}
