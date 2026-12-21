import { normalizeNameSearch } from '../../lib/normalize-name-search';
import { PinnedMessages } from './PinnedMessages';
import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  FileText,
  Plus,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { type Socket } from 'socket.io-client';
import * as api from '../../lib/api';
import { acquireChatSocket } from '../../lib/realtime';
import { UiIcon } from '../../components/UiIcon';
import { Avatar } from '../../components/Avatar';
import { MediaTools, type MediaDraft } from './ChatMedia';
import {
  classifyChatUpload,
  extractPastedFiles,
  MAX_CHAT_FILE_BYTES,
  prepareChatUploadFile,
} from './image-upload';
import { MessageBubble, type Translation } from './MessageBubble';
import { shortScamRiskLabel } from './SpamWarning';
import { EmojiPicker } from './EmojiPicker';
import { QuickRepliesManager, useQuickReplies } from './QuickReplies';
import {
  maxFileMbForTier,
  quickReplyLimitForTier,
} from '@chat/contracts/business-rules';
import { PendingMessage } from './PendingMessage';
import { ReceiptPanel } from './ReceiptPanel';
import { ReplyPreview } from './ReplyPreview';
import { TimeDivider, UnreadDivider } from './MessageDividers';
import { TypingNote } from './TypingNote';
import {
  useAutoResizeTextarea,
  useConnectionDelayed,
  useDismissOnOutside,
} from './useComposerHelpers';
import { useTimelineScroll } from './useTimelineScroll';
import { AiAssistant } from '../ai/AiAssistant';
import {
  buildVoiceTranscribePayload,
  reduceVoiceTranscriptSuccess,
  sourceVersion,
  unreadTextMessages,
  UNREAD_SUMMARY_THRESHOLD,
  type AiKind,
  type AiTranscriptResult,
  type VoiceTranscribeOptions,
  type VoiceTranscriptState,
} from '../ai/ai-model';
import {
  cachedHistory,
  clearConversationHistoryCache,
  loadRecentHistory,
  rememberHistory,
} from '../../lib/chat-history-cache';
import {
  buildReplyDraftSummary,
  mergeMessages,
  mergeReceipt,
  type History,
  type Message,
  type Receipt,
  type ReplySummary,
} from '../../lib/chat-model';
import type { Peer } from '../../lib/types';
import type { ConversationMessageRequest } from '../conversations/types';
import { ReportButton } from '../reports/ReportDialog';
import { GAME_INFO, type CaroSession } from '../games/game-rules';

const CaroGame = lazy(() =>
  import('../games/CaroGame').then((m) => ({ default: m.CaroGame })),
);

interface Draft {
  clientMessageId: string;
  body: string;
  mentions?: string[];
  replyToMessageId?: string;
  replyPreview?: {
    replyTo: ReplySummary;
    label: string;
  };
  media?: MediaDraft;
  status: 'sending' | 'failed';
  error?: string;
}
const drafts = new Map<string, { body: string; pending: Draft[] }>();
const pinsCache = new Map<string, { items: Message[]; loadedAt: number }>();
const gamesCache = new Map<
  string,
  { game: CaroSession | null; loadedAt: number }
>();
api.onSessionClear(() => {
  pinsCache.clear();
  gamesCache.clear();
});
interface MentionTrigger {
  start: number;
  end: number;
  query: string;
}

function findMentionTrigger(
  text: string,
  caret: number,
): MentionTrigger | null {
  const before = text.slice(0, caret);
  const match = before.match(/(?:^|\s)@([^\s@\n]{0,40})$/);
  if (!match) return null;
  const query = match[1] ?? '';
  const start = caret - query.length - 1;
  return { start, end: caret, query };
}

interface StagedAttachment {
  id: string;
  file: File;
  type: 'image' | 'file';
  previewUrl: string | null;
}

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

function formatFileSizeShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function Chat({
  isCloud,
  cloudMaxMb,
  conversationId,
  isGroup,
  canManageGroup = false,
  user,
  peers,
  background = 'default',
  onExpired,
  onLatestMessage,
  active = true,
  onReadSequence,
  onMessagesChange,
  onTimelineReady,
  initialLastReadSequence,
  initialUnreadCount = 0,
  jumpTarget,
  messageRequest,
  onAcceptMessageRequest,
  onRejectMessageRequest,
  requestActionBusy = false,
}: {
  conversationId: string;
  isCloud?: boolean;
  cloudMaxMb?: number;
  isGroup?: boolean;
  canManageGroup?: boolean;
  user: api.User;
  peers: Peer[];
  background?: string;
  onExpired: () => void;
  onLatestMessage?: (message: Message) => void;
  active?: boolean;
  onReadSequence?: (sequence: string, loaded: readonly Message[]) => void;
  onTimelineReady?: (conversationId: string) => void;
  onMessagesChange?: (messages: Message[]) => void;
  initialLastReadSequence?: string | null;
  initialUnreadCount?: number;
  jumpTarget?: { conversationId: string; messageId: string; token: number };
  messageRequest?: ConversationMessageRequest | null;
  onAcceptMessageRequest?: () => void;
  onRejectMessageRequest?: () => void;
  requestActionBusy?: boolean;
}) {
  const [mentions, setMentions] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<MentionTrigger | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const mentionListRef = useRef<HTMLDivElement>(null);
  const slashListRef = useRef<HTMLDivElement>(null);
  const selectingSuggestionRef = useRef(false);
  const blurDismissTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const suggestionResetTimerRef = useRef<
    ReturnType<typeof setTimeout> | undefined
  >(undefined);
  const [mobileToolsExpanded, setMobileToolsExpanded] = useState(false);
  const draftKey = `${normalizeId(user.id)}:${normalizeId(conversationId)}`;
  const [cached] = useState(() => cachedHistory(draftKey));
  const [messages, setMessages] = useState<Message[]>(cached?.messages ?? []);
  const [loading, setLoading] = useState(!cached);
  useEffect(() => {
    if (!loading) onTimelineReady?.(conversationId);
  }, [loading, conversationId, onTimelineReady]);
  const [pins, setPins] = useState<Message[]>(
    () => pinsCache.get(draftKey)?.items ?? [],
  );
  const pinRefresh = useRef<() => void>(() => {});
  useEffect(() => {
    setPins(pinsCache.get(draftKey)?.items ?? []);
  }, [draftKey]);
  useEffect(() => {
    if (loading) return;
    let disposed = false;
    let inFlight = false;
    let revision = 0;
    async function refresh(force = false) {
      if (inFlight && !force) return;
      const existing = pinsCache.get(draftKey);
      if (!force && existing && Date.now() - existing.loadedAt < 30_000) {
        setPins(existing.items);
        return;
      }
      inFlight = true;
      const current = ++revision;
      try {
        const result = await api.authenticated<{ items: Message[] }>(
          `/conversations/${conversationId}/pins`,
        );
        if (!disposed && current === revision) {
          pinsCache.set(draftKey, {
            items: result.items,
            loadedAt: Date.now(),
          });
          setPins(result.items);
        }
      } catch {
        /* Reconnect/focus retries without interrupting chat. */
      } finally {
        if (current === revision) inFlight = false;
      }
    }
    pinRefresh.current = () => {
      void refresh(true);
    };
    const changed = (e: Event) => {
      if (sameId((e as CustomEvent).detail, conversationId)) void refresh(true);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void refresh(true);
    };
    void refresh(false);
    window.addEventListener('chat:pins', changed);
    window.addEventListener('focus', pinRefresh.current);
    window.addEventListener('pageshow', onPageShow);
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15000);
    const focus = pinRefresh.current;
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener('chat:pins', changed);
      window.removeEventListener('focus', focus);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [conversationId, draftKey, loading]);
  async function unpin(message: Message) {
    try {
      await api.authenticated(
        `/conversations/${conversationId}/pins/${message.id}`,
        undefined,
        'DELETE',
      );
      pinRefresh.current();
    } catch (e) {
      fail(e);
    }
  }
  const [ai, setAi] = useState<{
    kind: AiKind;
    targetId?: string;
    selectedIds?: string[];
    quickStart?: boolean;
  }>();
  const unreadBoundary = useRef(initialLastReadSequence ?? '0');
  const unreadCount = useRef(initialUnreadCount);
  const [translations, setTranslations] = useState<Record<string, Translation>>(
    {},
  );
  const [voiceTranscripts, setVoiceTranscripts] = useState<
    Record<string, VoiceTranscriptState>
  >({});
  const [riskDetailsOpen, setRiskDetailsOpen] = useState(false);
  const voiceConversation = useRef(conversationId);
  voiceConversation.current = conversationId;
  const voicePending = useRef(new Set<string>());
  useEffect(() => {
    setAi(undefined);
    setTranslations({});
    setVoiceTranscripts({});
    setRiskDetailsOpen(false);
    voicePending.current.clear();
  }, [conversationId]);
  async function transcribeVoice(
    target: Message,
    options?: VoiceTranscribeOptions,
  ) {
    if (target.type !== 'voice' || target.deletedAt) return;
    const targetIdKey = normalizeId(target.id);
    if (voicePending.current.has(targetIdKey)) return;
    voicePending.current.add(targetIdKey);
    const activeConversation = conversationId;
    setVoiceTranscripts((previous) => ({
      ...previous,
      [targetIdKey]: {
        ...previous[targetIdKey],
        loading: true,
        error: undefined,
      },
    }));
    try {
      const response = await api.authenticated<{
        messageId: string;
        result: AiTranscriptResult;
      }>(
        `/conversations/${activeConversation}/messages/${target.id}/transcribe`,
        buildVoiceTranscribePayload(options),
        'POST',
        45_000,
      );
      if (
        !alive.current ||
        !sameId(voiceConversation.current, activeConversation)
      ) {
        return;
      }
      setVoiceTranscripts((previous) => ({
        ...previous,
        [targetIdKey]: reduceVoiceTranscriptSuccess(
          previous[targetIdKey],
          response.result,
          options,
        ),
      }));
    } catch (e) {
      if (
        !alive.current ||
        !sameId(voiceConversation.current, activeConversation)
      ) {
        return;
      }
      if (e instanceof api.ApiError && e.status === 401) {
        onExpired();
        return;
      }
      setVoiceTranscripts((previous) => ({
        ...previous,
        [targetIdKey]: {
          ...previous[targetIdKey],
          loading: false,
          error: api.errorMessage(e),
        },
      }));
    } finally {
      voicePending.current.delete(targetIdKey);
    }
  }
  useEffect(() => {
    onMessagesChange?.(messages);
  }, [messages, onMessagesChange]);
  const [pending, setPending] = useState<Draft[]>(() =>
    (drafts.get(draftKey)?.pending ?? []).map((item) => ({
      ...item,
      status: 'failed',
      error: 'Chưa xác nhận gửi. Bạn có thể gửi lại.',
    })),
  );
  const [body, setBody] = useState(() => drafts.get(draftKey)?.body ?? '');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const effectiveTier = user.businessTier ?? (user.isBusiness ? 'pro' : null);
  const maxFileMb = isCloud
    ? (cloudMaxMb ?? 20)
    : maxFileMbForTier(effectiveTier);
  const originalImages = isCloud && maxFileMb > 20;
  const quickReplies = useQuickReplies(
    user.id,
    quickReplyLimitForTier(effectiveTier),
  );
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null);
  const [gameOpen, setGameOpen] = useState(false);
  const acceptingGameRef = useRef(false);
  const [currentGame, setCurrentGame] = useState<CaroSession | null>(
    () => gamesCache.get(draftKey)?.game ?? null,
  );
  useEffect(() => {
    setCurrentGame(gamesCache.get(draftKey)?.game ?? null);
  }, [draftKey]);
  useEffect(() => {
    if (loading || isCloud) return;
    const cachedGame = gamesCache.get(draftKey);
    if (cachedGame && Date.now() - cachedGame.loadedAt < 30_000) {
      setCurrentGame(cachedGame.game);
      return;
    }
    let activeFetch = true;
    void api
      .authenticated<{ game: CaroSession | null }>(
        `/conversations/${conversationId}/games/current`,
      )
      .then((res) => {
        if (activeFetch) {
          gamesCache.set(draftKey, { game: res.game, loadedAt: Date.now() });
          setCurrentGame(res.game);
        }
      })
      .catch(() => {});
    return () => {
      activeFetch = false;
    };
  }, [conversationId, draftKey, loading]);
  useDismissOnOutside(
    emojiOpen,
    () => setEmojiOpen(false),
    '.composer-emoji, .composer-emoji-picker',
  );
  const [replyTo, setReplyTo] = useState<Message>();
  const [reactionTarget, setReactionTarget] = useState<string>();
  const [reactionVersions, setReactionVersions] = useState<
    Record<string, number>
  >({});
  const composer = useAutoResizeTextarea(body);
  useEffect(() => {
    drafts.set(draftKey, { body, pending });
  }, [body, pending, draftKey]);
  const [older, setOlder] = useState<string | null>(cached?.older ?? null);
  const olderRef = useRef<string | null>(cached?.older ?? null);
  const updateOlder = (next: string | null) => {
    olderRef.current = next;
    setOlder(next);
  };
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [connectionCode, setConnectionCode] = useState('');
  const connectionDelayed = useConnectionDelayed(connected);
  const [unavailable, setUnavailable] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<StagedAttachment[]>([]);
  const stagedFilesRef = useRef<StagedAttachment[]>([]);
  stagedFilesRef.current = stagedFiles;
  const hasDraft = Boolean(body.trim() || stagedFiles.length > 0);
  useEffect(() => {
    if (!hasDraft) setMobileToolsExpanded(false);
  }, [hasDraft]);
  useEffect(() => {
    setMobileToolsExpanded(false);
  }, [conversationId]);
  const maxUploadBytes = Math.max(MAX_CHAT_FILE_BYTES, maxFileMb * 1024 * 1024);
  const uploadSizeHint = `Chọn tệp có dung lượng từ 1 byte đến ${maxFileMb} MB${!isCloud && maxFileMb < 50 ? ' (nâng cấp Business để gửi tới 50 MB)' : ''}.`;
  function revokeStagedList(items: readonly StagedAttachment[]) {
    for (const item of items) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
  }
  function clearStagedFiles() {
    if (stagedFilesRef.current.length === 0) return;
    revokeStagedList(stagedFilesRef.current);
    stagedFilesRef.current = [];
    setStagedFiles([]);
  }
  function removeStagedFile(id: string) {
    setStagedFiles((previous) => {
      const removed = previous.find((item) => item.id === id);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return previous.filter((item) => item.id !== id);
    });
  }
  function stageAttachments(files: File[]) {
    if (unavailable || !active || files.length === 0) return;
    const accepted: StagedAttachment[] = [];
    let rejectedError = '';
    for (const file of files) {
      if (stagedFilesRef.current.length + accepted.length >= 8) {
        rejectedError = 'Tối đa 8 tệp đính kèm mỗi lần gửi.';
        break;
      }
      const uploadType = classifyChatUpload(file);
      if (
        file.size === 0 ||
        (uploadType !== 'image' && file.size > maxUploadBytes)
      ) {
        rejectedError = uploadSizeHint;
        continue;
      }
      const previewUrl =
        uploadType === 'image' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : null;
      accepted.push({
        id: crypto.randomUUID(),
        file,
        type: uploadType,
        previewUrl,
      });
    }
    if (accepted.length > 0) {
      setStagedFiles((previous) => [...previous, ...accepted]);
      composer.current?.focus();
    }
    setError(rejectedError);
  }
  const stageAttachmentsRef = useRef(stageAttachments);
  stageAttachmentsRef.current = stageAttachments;
  useEffect(() => {
    clearStagedFiles();
  }, [conversationId]);
  useEffect(() => {
    return () => {
      revokeStagedList(stagedFilesRef.current);
      clearTimeout(blurDismissTimerRef.current);
      clearTimeout(suggestionResetTimerRef.current);
    };
  }, []);
  useEffect(() => {
    if (!active || unavailable) return;
    const onWindowPaste = (event: ClipboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        target !== composer.current &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const files = extractPastedFiles(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      stageAttachmentsRef.current(files);
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [active, unavailable]);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const [receipts, setReceipts] = useState<
    Record<string, Record<string, Receipt>>
  >(cached?.receipts ?? {});
  const [receiptMessage, setReceiptMessage] = useState<string>();
  const [receiptLoading, setReceiptLoading] = useState(false);
  const socket = useRef<Socket | undefined>(undefined);
  const latest = useRef(cached?.messages.at(-1)?.sequence ?? '0');
  const messageCache = useRef<Message[]>(cached?.messages ?? []);
  // Revalidate recent history on reopen to pick up edits/deletions while closed.
  const freshCache =
    !!cached?.verifiedAt && Date.now() - cached.verifiedAt < 30000;
  const started = useRef(freshCache);
  useEffect(() => {
    if (!loading) rememberHistory(draftKey, { messages, older, receipts });
  }, [messages, older, receipts, loading, draftKey]);
  const alive = useRef(true);
  const acked = useRef(new Set<string>());
  const ackPending = useRef(new Set<string>());
  // After a 429, pause receipts instead of retrying on every render.
  const ackBlockedUntil = useRef(0);
  const sending = useRef(new Set<string>());
  const typingAt = useRef(0);
  const latestCallback = useRef(onLatestMessage);
  latestCallback.current = onLatestMessage;
  const readCallback = useRef(onReadSequence);
  readCallback.current = onReadSequence;
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  function fail(e: unknown) {
    if (!alive.current) return;
    if (e instanceof api.ApiError && e.code === 'SESSION_CHANGED') return;
    if (e instanceof api.ApiError && e.status === 401) onExpired();
    else {
      setError(api.errorMessage(e));
      if (
        e instanceof api.ApiError &&
        e.status === 404 &&
        e.code !== 'MESSAGE_NOT_FOUND'
      )
        setUnavailable(true);
    }
  }
  function accept(incoming: Message[], advanceCursor = false) {
    const cached = drafts.get(draftKey);
    if (cached)
      drafts.set(draftKey, {
        ...cached,
        pending: cached.pending.filter(
          (draft) =>
            !incoming.some(
              (message) =>
                sameId(message.senderId, user.id) &&
                sameId(message.clientMessageId, draft.clientMessageId),
            ),
        ),
      });
    if (!alive.current) return;
    if (advanceCursor)
      for (const message of incoming)
        if (BigInt(message.sequence) > BigInt(latest.current))
          latest.current = message.sequence;
    messageCache.current = mergeMessages(messageCache.current, incoming);
    setMessages(messageCache.current);
    const newest = messageCache.current.at(-1);
    if (newest) latestCallback.current?.(newest);
    setPending((previous) =>
      previous.filter(
        (draft) =>
          !incoming.some(
            (message) =>
              sameId(message.senderId, user.id) &&
              sameId(message.clientMessageId, draft.clientMessageId),
          ),
      ),
    );
  }
  function receipt(next: Receipt) {
    const messageKey = normalizeId(next.messageId);
    const userKey = normalizeId(next.userId);
    if (alive.current && messageKey && userKey)
      setReceipts((previous) => ({
        ...previous,
        [messageKey]: {
          ...previous[messageKey],
          [userKey]: mergeReceipt(previous[messageKey]?.[userKey], next),
        },
      }));
  }
  async function acknowledge(message: Message, read: boolean) {
    if (BigInt(message.sequence) <= BigInt(initialLastReadSequence ?? '0'))
      return;
    const messageKey = normalizeId(message.id);
    const key = `${messageKey}:${read ? 'read' : 'delivered'}`;
    if (
      Date.now() < ackBlockedUntil.current ||
      acked.current.has(key) ||
      ackPending.current.has(key) ||
      !!message.deletedAt ||
      sameId(message.senderId, user.id)
    )
      return;
    ackPending.current.add(key);
    try {
      const result = await api.authenticated<{ receipt: Receipt }>(
        `/conversations/${conversationId}/messages/${read ? 'read' : 'delivered'}`,
        { messageId: message.id },
      );
      acked.current.add(key);
      if (read) acked.current.add(`${messageKey}:delivered`);
      receipt(result.receipt);
      if (read && alive.current)
        readCallback.current?.(message.sequence, messageCache.current);
    } catch (e) {
      if (e instanceof api.ApiError && e.code === 'MESSAGE_NOT_FOUND') return;
      if (e instanceof api.ApiError && e.status === 429) {
        ackBlockedUntil.current = Date.now() + 15000;
        return;
      }
      if (e instanceof api.ApiError && (e.status === 401 || e.status === 404))
        fail(e);
    } finally {
      ackPending.current.delete(key);
    }
  }
  useEffect(() => {
    alive.current = true;
    let syncing = false;
    let stopped = false;
    let subscribeRetry: ReturnType<typeof setTimeout> | undefined;
    let syncRetry: ReturnType<typeof setTimeout> | undefined;
    let transientSyncError = false;
    let lastSyncAt = 0;
    const hub = acquireChatSocket(user.id);
    const client = hub.socket;
    socket.current = client;
    setConnected(false);
    setConnectionCode(client.connected ? '' : hub.getLastErrorCode());
    const onAccountVisibility = ({
      userId,
      status,
    }: {
      userId: string;
      status: string;
    }) => {
      if (stopped) return;
      if (status === 'blocked') {
        messageCache.current = messageCache.current.filter(
          (m) => !sameId(m.senderId, userId),
        );
        setMessages((old) => old.filter((m) => !sameId(m.senderId, userId)));
        setReplyTo((old) => (sameId(old?.senderId, userId) ? undefined : old));
      }
    };
    async function sync() {
      if (syncing || Date.now() - lastSyncAt < 2000) {
        return;
      }
      syncing = true;
      if (syncRetry) {
        clearTimeout(syncRetry);
        syncRetry = undefined;
      }
      const initial = !started.current;
      try {
        if (!started.current) {
          const page = await loadRecentHistory(draftKey, () =>
            api.authenticated<History>(
              `/conversations/${conversationId}/messages?direction=backward&limit=50`,
            ),
          );
          if (stopped) return;
          messageCache.current = [];
          accept(page.items, true);
          updateOlder(page.nextCursor);
          started.current = true;
        }
        if (!stopped) setLoading(false);
        if (!initial) {
          let cursor: string | null = latest.current;
          do {
            const page: History = await api.authenticated(
              `/conversations/${conversationId}/messages?direction=forward&limit=50&cursor=${cursor}`,
            );
            if (stopped) return;
            accept(page.items, true);
            cursor = page.nextCursor;
          } while (cursor);
        }
        for (const message of messageCache.current
          .filter((item) => sameId(item.senderId, user.id) && !item.deletedAt)
          .slice(-1)) {
          try {
            const page = await api.authenticated<{ items: Receipt[] }>(
              `/conversations/${conversationId}/messages/${message.id}/receipts?limit=50`,
            );
            if (stopped) return;
            page.items.forEach(receipt);
          } catch (e) {
            if (e instanceof api.ApiError && e.status === 401) throw e;
          }
        }
        lastSyncAt = Date.now();
        if (!stopped) {
          transientSyncError = false;
          setLoading(false);
          setError('');
        }
      } catch (e) {
        if (!stopped) {
          setLoading(false);
          const isTransient =
            e instanceof api.ApiError && (e.status === 0 || e.status >= 500);
          if (!initial && messageCache.current.length > 0 && isTransient) {
            // Messages are already visible; retry silently instead of pinning
            // a sticky outage banner on brief wake/keep-alive hiccups.
            transientSyncError = true;
            syncRetry = setTimeout(() => {
              syncRetry = undefined;
              if (!stopped) void sync();
            }, 3000);
          } else {
            if (isTransient) transientSyncError = true;
            fail(e);
          }
        }
      } finally {
        syncing = false;
      }
    }
    function scheduleSubscribeRetry() {
      if (stopped || subscribeRetry) return;
      subscribeRetry = setTimeout(() => {
        subscribeRetry = undefined;
        if (!stopped && client.connected) subscribeConversation();
      }, 3000);
    }
    function subscribeConversation() {
      if (stopped || !client.connected) return;
      client
        .timeout(10000)
        .emit(
          'conversation:subscribe',
          { conversationId },
          (err: Error | null, ack: { ok: boolean; code?: string }) => {
            if (stopped) return;
            if (err || !ack?.ok) {
              setConnected(false);
              if (ack?.code === 'CONVERSATION_NOT_FOUND') {
                setUnavailable(true);
                setError('Bạn không còn quyền truy cập cuộc trò chuyện này.');
              } else scheduleSubscribeRetry();
              return;
            }
            if (subscribeRetry) {
              clearTimeout(subscribeRetry);
              subscribeRetry = undefined;
            }
            setConnected(true);
            setConnectionCode('');
            void sync();
          },
        );
    }
    const onConnect = () => {
      subscribeConversation();
    };
    const onMessageCreated = (message: Message) => {
      if (sameId(message.conversationId, conversationId)) {
        accept([message]);
        pinRefresh.current();
      }
    };
    const onMessageReactions = (event: {
      conversationId: string;
      messageId: string;
    }) => {
      if (sameId(event.conversationId, conversationId) && alive.current) {
        const messageKey = normalizeId(event.messageId);
        setReactionVersions((previous) => ({
          ...previous,
          [messageKey]: (previous[messageKey] ?? 0) + 1,
        }));
      }
    };
    const onConversationPins = (event: { conversationId: string }) => {
      if (sameId(event.conversationId, conversationId)) pinRefresh.current();
    };
    const onMessageMutated = (message: Message) => {
      if (sameId(message.conversationId, conversationId)) {
        accept([message]);
        pinRefresh.current();
      }
    };
    const onMessageReceipt = (event: {
      conversationId: string;
      receipt: Receipt;
    }) => {
      if (sameId(event.conversationId, conversationId)) receipt(event.receipt);
    };
    const onTypingUpdate = (event: {
      conversationId: string;
      userId: string;
      typing: boolean;
      expiresAt: string;
    }) => {
      if (
        !sameId(event.conversationId, conversationId) ||
        sameId(event.userId, user.id) ||
        !alive.current
      )
        return;
      setTyping((previous) => {
        const existingKey = Object.keys(previous).find((key) =>
          sameId(key, event.userId),
        );
        if (!event.typing) {
          if (!existingKey) return previous;
          const next = { ...previous };
          delete next[existingKey];
          return next;
        }
        const key = existingKey ?? event.userId;
        return {
          ...previous,
          [key]: Date.parse(event.expiresAt),
        };
      });
    };
    const onGameUpdated = (result: { game: CaroSession }) => {
      if (sameId(result.game.conversationId, conversationId) && alive.current) {
        gamesCache.set(draftKey, { game: result.game, loadedAt: Date.now() });
        setCurrentGame(result.game);
        if (
          result.game.status === 'invited' &&
          sameId(result.game.oUserId, user.id)
        )
          setGameOpen(true);
      }
    };
    const onSyncRequired = () => {
      void sync();
    };
    const applyClearedHistory = (clearedAfterSequence: string) => {
      if (stopped || !alive.current) return;
      const cutoff = BigInt(clearedAfterSequence || '0');
      if (cutoff > BigInt(latest.current))
        latest.current = clearedAfterSequence;
      started.current = true;
      messageCache.current = messageCache.current.filter(
        (item) => BigInt(item.sequence) > cutoff,
      );
      setMessages(messageCache.current);
      updateOlder(null);
      setPins([]);
      pinsCache.delete(draftKey);
      gamesCache.delete(draftKey);
      setReplyTo(undefined);
      setTranslations({});
      setVoiceTranscripts({});
      setReceipts({});
      unreadCount.current = 0;
      clearConversationHistoryCache(draftKey);
      pinRefresh.current();
    };
    const onHistoryCleared = (event: {
      conversationId: string;
      clearedAfterSequence: string;
    }) => {
      if (sameId(event.conversationId, conversationId))
        applyClearedHistory(event.clearedAfterSequence);
    };
    const onLocalHistoryCleared = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          conversationId?: string;
          clearedAfterSequence?: string;
        }>
      ).detail;
      if (sameId(detail?.conversationId, conversationId))
        applyClearedHistory(detail.clearedAfterSequence ?? '0');
    };
    const onDisconnect = () => {
      if (!stopped) setConnected(false);
    };
    client.on('account:visibility', onAccountVisibility);
    client.on('connect', onConnect);
    client.on('message:created', onMessageCreated);
    client.on('message:reactions', onMessageReactions);
    client.on('conversation:pins', onConversationPins);
    client.on('conversation:history-cleared', onHistoryCleared);
    client.on('message:updated', onMessageMutated);
    client.on('message:deleted', onMessageMutated);
    client.on('message:receipt', onMessageReceipt);
    client.on('typing:update', onTypingUpdate);
    client.on('game:updated', onGameUpdated);
    client.on('sync:required', onSyncRequired);
    client.on('disconnect', onDisconnect);
    window.addEventListener('chat:history-cleared', onLocalHistoryCleared);
    const unsubscribeError = hub.subscribeError((code) => {
      if (stopped) return;
      setConnected(false);
      setConnectionCode(code);
    });
    void sync();
    if (client.connected) onConnect();
    const typingExpiry = setInterval(() => {
      const now = Date.now();
      setTyping((previous) =>
        Object.values(previous).some((expiry) => expiry <= now)
          ? Object.fromEntries(
              Object.entries(previous).filter(([, expiry]) => expiry > now),
            )
          : previous,
      );
    }, 1000);
    const interval = setInterval(() => {
      if (!client.connected || transientSyncError) void sync();
    }, 15000);
    let hiddenAt: number | null =
      document.visibilityState === 'hidden' ? Date.now() : null;
    const onPageHide = () => {
      if (hiddenAt === null) hiddenAt = Date.now();
    };
    const onResume = () => {
      if (document.visibilityState === 'hidden') {
        if (hiddenAt === null) hiddenAt = Date.now();
        return;
      }
      if (document.visibilityState !== 'visible') return;
      const wasHidden = hiddenAt !== null;
      hiddenAt = null;
      if (!client.connected) {
        hub.reconnectNow();
        void sync();
      } else if (wasHidden || transientSyncError) {
        void sync();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      hiddenAt = null;
      hub.reconnectNow(false, true);
      void sync();
    };
    const onOnline = () => {
      if (!client.connected) {
        hub.reconnectNow();
        void sync();
      } else {
        void sync();
      }
    };
    window.addEventListener('focus', onResume);
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      stopped = true;
      alive.current = false;
      clearInterval(interval);
      clearInterval(typingExpiry);
      if (subscribeRetry) clearTimeout(subscribeRetry);
      if (syncRetry) clearTimeout(syncRetry);
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (client.connected)
        client.emit('typing:update', { conversationId, typing: false });
      client.off('account:visibility', onAccountVisibility);
      client.off('connect', onConnect);
      client.off('message:created', onMessageCreated);
      client.off('message:reactions', onMessageReactions);
      client.off('conversation:pins', onConversationPins);
      client.off('conversation:history-cleared', onHistoryCleared);
      client.off('message:updated', onMessageMutated);
      client.off('message:deleted', onMessageMutated);
      client.off('message:receipt', onMessageReceipt);
      client.off('typing:update', onTypingUpdate);
      client.off('game:updated', onGameUpdated);
      client.off('sync:required', onSyncRequired);
      client.off('disconnect', onDisconnect);
      window.removeEventListener('chat:history-cleared', onLocalHistoryCleared);
      unsubscribeError();
      if (socket.current === client) socket.current = undefined;
      hub.release();
      window.removeEventListener('focus', onResume);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [conversationId, user.id]);
  const renderNow = Date.now();
  const activeTypingIds = Object.entries(typing)
    .filter(([, expiry]) => expiry > renderNow)
    .map(([id]) => id)
    .sort();
  const typingDependency = activeTypingIds.join(',');
  const singleTyperId =
    activeTypingIds.length === 1 ? activeTypingIds[0] : undefined;
  const {
    list,
    nearBottom,
    cancelAutoFollow,
    handlers: timelineHandlers,
  } = useTimelineScroll({
    active,
    conversationId,
    loading,
    dependencies: [messages, pending, typingDependency],
  });
  const handledJumpToken = useRef(0);
  async function jumpToMessage(
    messageId: string,
    notFoundMessage = 'Không tìm thấy tin nhắn gốc.',
  ) {
    try {
      setError('');
      cancelAutoFollow();
      let cursor = olderRef.current;
      while (
        !messageCache.current.some((m) => sameId(m.id, messageId)) &&
        cursor
      ) {
        const page = await api.authenticated<History>(
          `/conversations/${conversationId}/messages?direction=backward&limit=50&cursor=${cursor}`,
        );
        if (!alive.current) return;
        accept(page.items);
        updateOlder(page.nextCursor);
        if (page.nextCursor === cursor) break;
        cursor = page.nextCursor;
      }
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      if (!alive.current) return;
      cancelAutoFollow();
      const targetMessageId =
        messageCache.current.find((m) => sameId(m.id, messageId))?.id ??
        messageId;
      const selectorId =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(targetMessageId)
          : targetMessageId;
      const element = list.current?.querySelector<HTMLElement>(
        `[data-message-id="${selectorId}"]`,
      );
      if (!element) {
        setError(notFoundMessage);
        return;
      }
      element.scrollIntoView({ block: 'center', behavior: 'smooth' });
      element.classList.remove('pin-highlight');
      void element.offsetWidth;
      element.classList.add('pin-highlight');
      window.setTimeout(() => element.classList.remove('pin-highlight'), 2500);
    } catch (e) {
      fail(e);
    }
  }
  useEffect(() => {
    if (
      !jumpTarget ||
      !sameId(jumpTarget.conversationId, conversationId) ||
      loading ||
      handledJumpToken.current === jumpTarget.token
    )
      return;
    handledJumpToken.current = jumpTarget.token;
    cancelAutoFollow();
    void jumpToMessage(jumpTarget.messageId);
    // jumpToMessage reads refs for live timeline state once loading settles.
  }, [jumpTarget, loading, conversationId]);
  function jumpToPin(target: Message) {
    return jumpToMessage(target.id, 'Không tìm thấy tin nhắn đã ghim.');
  }
  const incomingRequestPending =
    !isGroup &&
    messageRequest?.direction === 'incoming' &&
    messageRequest.status === 'pending';
  const outgoingRequestPending =
    !isGroup &&
    messageRequest?.direction === 'outgoing' &&
    messageRequest.status === 'pending';
  const directPeer = peers.find((peer) => !sameId(peer.id, user.id));
  const directPeerName = directPeer?.displayName ?? 'người dùng này';
  const incomingStrangerRisk = (() => {
    if (!incomingRequestPending) return null;
    const msgRisks = messages
      .filter(
        (m) =>
          !sameId(m.senderId, user.id) && !m.deletedAt && m.spam?.suspicious,
      )
      .map((m) => m.spam!)
      .sort((a, b) => b.score - a.score);
    if (msgRisks.length > 0 && messageRequest?.risk?.suspicious) {
      return msgRisks[0]!.score >= messageRequest.risk.score
        ? msgRisks[0]!
        : messageRequest.risk;
    }
    return (
      msgRisks[0] ??
      (messageRequest?.risk?.suspicious ? messageRequest.risk : null)
    );
  })();

  useEffect(() => {
    const container = list.current;
    if (!container || incomingRequestPending) return;
    function markVisible() {
      if (
        !active ||
        document.visibilityState !== 'visible' ||
        !document.hasFocus()
      )
        return;
      const bounds = container!.getBoundingClientRect();
      const visible: Message[] = [];
      for (const element of container!.querySelectorAll<HTMLElement>(
        '[data-message-id]',
      )) {
        const rect = element.getBoundingClientRect();
        if (rect.bottom > bounds.top && rect.top < bounds.bottom) {
          const message = messages.find((item) =>
            sameId(item.id, element.dataset.messageId),
          );
          if (message) visible.push(message);
        }
      }
      for (const message of visible) void acknowledge(message, true);
    }
    markVisible();
    // A read receipt already includes delivery; do not queue both on open.
    // Each receipt is per message on the server, so pace rather than drop them.
    function markDelivered() {
      for (const message of messages)
        if (!ackPending.current.has(`${normalizeId(message.id)}:read`))
          void acknowledge(message, false);
    }
    markDelivered();
    const retry = setInterval(() => {
      markVisible();
      markDelivered();
    }, 15000);
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) markVisible();
    };
    container.addEventListener('scroll', markVisible);
    window.addEventListener('focus', markVisible);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', markVisible);
    return () => {
      clearInterval(retry);
      container.removeEventListener('scroll', markVisible);
      window.removeEventListener('focus', markVisible);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', markVisible);
    };
  }, [messages, active, incomingRequestPending]);
  async function loadOlder() {
    if (!older || loadingOlder) return;
    setLoadingOlder(true);
    setError('');
    const container = list.current;
    const height = container?.scrollHeight ?? 0;
    const top = container?.scrollTop ?? 0;
    cancelAutoFollow();
    try {
      const page = await api.authenticated<History>(
        `/conversations/${conversationId}/messages?direction=backward&limit=50&cursor=${older}`,
      );
      accept(page.items);
      if (alive.current) updateOlder(page.nextCursor);
      requestAnimationFrame(() => {
        if (container && alive.current)
          container.scrollTop = top + container.scrollHeight - height;
      });
    } catch (e) {
      fail(e);
    } finally {
      if (alive.current) setLoadingOlder(false);
    }
  }
  async function send(draft: Draft) {
    if (sending.current.has(draft.clientMessageId)) return;
    sending.current.add(draft.clientMessageId);
    setPending((previous) => [
      ...previous.filter(
        (item) => item.clientMessageId !== draft.clientMessageId,
      ),
      { ...draft, status: 'sending' },
    ]);
    nearBottom.current = true;
    try {
      const result = draft.media?.file
        ? await api.uploadChatFile<{ message: Message }>(
            conversationId,
            draft.clientMessageId,
            draft.media.file,
            draft.media.type as 'image' | 'file' | 'voice',
            draft.media.durationSeconds,
          )
        : await api.authenticated<{ message: Message }>(
            `/conversations/${conversationId}/messages`,
            draft.media?.type === 'location'
              ? {
                  clientMessageId: draft.clientMessageId,
                  type: 'location',
                  location: draft.media.location,
                }
              : {
                  clientMessageId: draft.clientMessageId,
                  body: draft.body,
                  mentions: draft.mentions,
                  ...(draft.replyToMessageId
                    ? { replyToMessageId: draft.replyToMessageId }
                    : {}),
                },
          );
      accept([result.message]);
    } catch (e) {
      if (alive.current)
        setPending((previous) =>
          previous.map((item) =>
            item.clientMessageId === draft.clientMessageId
              ? { ...item, status: 'failed', error: api.errorMessage(e) }
              : item,
          ),
        );
      if (e instanceof api.ApiError && (e.status === 401 || e.status === 404))
        fail(e);
    } finally {
      sending.current.delete(draft.clientMessageId);
    }
  }
  async function sendStagedAttachments(items: StagedAttachment[]) {
    for (const item of items) {
      try {
        let uploadFile = item.file;
        let uploadType: 'image' | 'file' = item.type;
        if (item.type === 'image') {
          const prepared = originalImages
            ? { file: item.file, type: item.type }
            : await prepareChatUploadFile(item.file);
          if (prepared.file.size === 0 || prepared.file.size > maxUploadBytes) {
            if (alive.current) setError(uploadSizeHint);
            continue;
          }
          uploadFile = prepared.file;
          uploadType = prepared.type;
        }
        await send({
          clientMessageId: crypto.randomUUID(),
          body: uploadFile.name || 'Tệp',
          media: { file: uploadFile, type: uploadType },
          status: 'sending',
        });
      } catch (e) {
        if (alive.current) setError(api.errorMessage(e));
      }
    }
  }
  function submit() {
    const queuedFiles = stagedFilesRef.current;
    const hasText = Boolean(body.trim());
    if (!hasText && queuedFiles.length === 0) {
      setError('Vui lòng nhập nội dung tin nhắn.');
      return;
    }
    if (body.length > 10000) {
      setError('Tin nhắn tối đa 10.000 ký tự.');
      return;
    }
    const original = replyTo
      ? (messageCache.current.find((message) =>
          sameId(message.id, replyTo.id),
        ) ?? replyTo)
      : undefined;
    const replyPreview = original
      ? {
          replyTo: buildReplyDraftSummary(original),
          label: sameId(original.senderId, user.id)
            ? 'Bạn đã trả lời chính mình'
            : `Bạn đã trả lời ${names(original.senderId)}`,
        }
      : undefined;
    if (queuedFiles.length > 0) {
      clearStagedFiles();
      void sendStagedAttachments(queuedFiles);
    }
    setError('');
    if (!hasText) {
      if (replyTo) setReplyTo(undefined);
      return;
    }
    const draft: Draft = {
      clientMessageId: crypto.randomUUID(),
      body,
      mentions: mentions.filter((id) => body.includes(`@${names(id)}`)),
      replyToMessageId: original?.id,
      replyPreview,
      status: 'sending',
    };
    setBody('');
    setMentions([]);
    setMentionQuery(null);
    setReplyTo(undefined);
    updateTyping(false);
    void send(draft);
  }
  const mentionCandidates =
    isGroup && mentionQuery && !unavailable
      ? peers
          .filter((peer) => !sameId(peer.id, user.id))
          .filter((peer) => {
            if (!mentionQuery.query) return true;
            const needle = normalizeNameSearch(mentionQuery.query);
            return (
              normalizeNameSearch(names(peer.id)).includes(needle) ||
              normalizeNameSearch(peer.displayName).includes(needle)
            );
          })
          .slice(0, 8)
      : [];
  const slashMatch =
    !unavailable && slashDismissed !== body
      ? /^\/([a-z0-9_-]{0,24})$/i.exec(body)
      : null;
  const slashQuery = slashMatch ? slashMatch[1].toLowerCase() : null;
  const slashCandidates =
    slashQuery !== null
      ? quickReplies.templates
          .filter((item) => item.shortcut.startsWith(slashQuery))
          .sort(
            (a, b) =>
              Number(b.shortcut === slashQuery) -
              Number(a.shortcut === slashQuery),
          )
      : [];
  const activeSlashIndex =
    slashCandidates.length > 0 && slashIndex < slashCandidates.length
      ? slashIndex
      : 0;
  function syncMentionQuery(nextBody: string, caret: number) {
    if (!isGroup || unavailable) {
      setMentionQuery(null);
      return;
    }
    const trigger = findMentionTrigger(nextBody, caret);
    setMentionQuery(trigger);
    setMentionIndex(0);
  }
  function beginSuggestionPick() {
    selectingSuggestionRef.current = true;
    clearTimeout(blurDismissTimerRef.current);
    clearTimeout(suggestionResetTimerRef.current);
  }
  function scheduleSuggestionFlagReset() {
    clearTimeout(suggestionResetTimerRef.current);
    suggestionResetTimerRef.current = setTimeout(() => {
      selectingSuggestionRef.current = false;
    }, 260);
  }
  function pickMention(peer: Peer) {
    clearTimeout(blurDismissTimerRef.current);
    clearTimeout(suggestionResetTimerRef.current);
    selectingSuggestionRef.current = false;
    if (!mentionQuery) return;
    const label = names(peer.id);
    const insertion = `@${label} `;
    const nextBody =
      body.slice(0, mentionQuery.start) +
      insertion +
      body.slice(mentionQuery.end);
    const nextCaret = mentionQuery.start + insertion.length;
    setMentions((old) =>
      (old.some((id) => sameId(id, peer.id)) ? old : [...old, peer.id]).slice(
        0,
        20,
      ),
    );
    setBody(nextBody);
    setMentionQuery(null);
    setMentionIndex(0);
    updateTyping(!!nextBody.trim());
    composer.current?.focus();
    requestAnimationFrame(() => {
      const el = composer.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
    });
  }
  function pickSlashTemplate(templateBody: string) {
    clearTimeout(blurDismissTimerRef.current);
    clearTimeout(suggestionResetTimerRef.current);
    selectingSuggestionRef.current = false;
    setSlashDismissed(null);
    setSlashIndex(0);
    setBody(templateBody);
    updateTyping(Boolean(templateBody.trim()));
    composer.current?.focus();
    requestAnimationFrame(() => {
      const el = composer.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(templateBody.length, templateBody.length);
    });
  }
  function updateTyping(value: boolean) {
    if (incomingRequestPending && value) return;
    if (typingTimer.current) clearTimeout(typingTimer.current);
    if (
      socket.current?.connected &&
      (!value || Date.now() - typingAt.current > 3000)
    ) {
      socket.current.emit(
        'typing:update',
        { conversationId, typing: value },
        () => {},
      );
      typingAt.current = Date.now();
    }
    if (value)
      typingTimer.current = setTimeout(() => updateTyping(false), 3500);
  }
  async function viewReceipts(messageId: string) {
    setReceiptMessage(messageId);
    setReceiptLoading(true);
    try {
      let cursor: string | null = null;
      do {
        const page: { items: Receipt[]; nextCursor: string | null } =
          await api.authenticated(
            `/conversations/${conversationId}/messages/${messageId}/receipts?limit=50${cursor ? `&cursor=${cursor}` : ''}`,
          );
        page.items.forEach(receipt);
        cursor = page.nextCursor;
      } while (cursor && alive.current);
    } catch (e) {
      fail(e);
    } finally {
      if (alive.current) setReceiptLoading(false);
    }
  }
  const names = (id: string) =>
    peers.find((peer) => sameId(peer.id, id))?.displayName ?? 'Thành viên';
  const deletedMessageIds = new Set(
    messages
      .filter((item) => !!item.deletedAt)
      .map((item) => normalizeId(item.id)),
  );
  const lastSentId = pending.length
    ? undefined
    : [...messages]
        .reverse()
        .find((message) => sameId(message.senderId, user.id))?.id;
  const unreadTexts = unreadTextMessages(
    messages,
    user.id,
    unreadBoundary.current,
  );
  const firstUnreadId = messages.find(
    (message) =>
      !sameId(message.senderId, user.id) &&
      BigInt(message.sequence) > BigInt(unreadBoundary.current),
  )?.id;
  const canSummarizeUnread = unreadTexts.length >= UNREAD_SUMMARY_THRESHOLD;
  return (
    <div
      className="chat-panel"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        const files = extractPastedFiles(e.dataTransfer);
        if (files.length > 0) {
          e.preventDefault();
          stageAttachments(files);
        }
      }}
    >
      {gameOpen && active && (
        <Suspense fallback={null}>
          <CaroGame
            conversationId={conversationId}
            userId={user.id}
            names={names}
            socket={socket.current}
            isGroup={
              isGroup ??
              peers.filter((peer) => !sameId(peer.id, user.id)).length > 1
            }
            canManageGroup={canManageGroup}
            externalGame={currentGame}
            onGameChange={(nextGame) => {
              gamesCache.set(draftKey, {
                game: nextGame,
                loadedAt: Date.now(),
              });
              setCurrentGame(nextGame);
            }}
            onExpired={onExpired}
            onClose={() => setGameOpen(false)}
          />
        </Suspense>
      )}
      {!gameOpen &&
        currentGame &&
        (currentGame.status === 'invited' ||
          currentGame.status === 'active') && (
          <div className="game-live-banner" role="status">
            <div className="game-live-banner-info">
              <span className="game-live-dot" aria-hidden="true" />
              <div>
                <strong>
                  {GAME_INFO[currentGame.gameType]?.name ?? 'Trò chơi'}
                </strong>
                <span>
                  {currentGame.status === 'invited'
                    ? GAME_INFO[currentGame.gameType]?.groupOnly
                      ? sameId(currentGame.xUserId, user.id)
                        ? 'Đang chờ các thành viên trong nhóm tham gia…'
                        : `${names(currentGame.xUserId)} vừa mở phòng chơi nhóm!`
                      : sameId(currentGame.oUserId, user.id)
                        ? `${names(currentGame.xUserId)} đang mời bạn vào bàn`
                        : `Đang chờ ${names(currentGame.oUserId)} tham gia…`
                    : (sameId(currentGame.xUserId, user.id) ? 'X' : 'O') ===
                        currentGame.turn
                      ? 'Đến lượt của bạn đi!'
                      : `Lượt của ${names(
                          sameId(currentGame.xUserId, user.id)
                            ? currentGame.oUserId
                            : currentGame.xUserId,
                        )}`}
                </span>
              </div>
            </div>
            <button
              type="button"
              className="game-live-banner-btn"
              onClick={() => setGameOpen(true)}
            >
              {currentGame.status === 'invited' &&
              !sameId(currentGame.xUserId, user.id)
                ? 'Tham gia ngay'
                : 'Mở bàn chơi'}
            </button>
          </div>
        )}
      {ai && active && (
        <AiAssistant
          key={`${conversationId}:${ai.kind}:${ai.targetId ?? ''}`}
          conversationId={conversationId}
          messages={messages}
          kind={ai.kind}
          targetId={ai.targetId}
          initialSelectedIds={ai.selectedIds}
          quickStart={ai.quickStart}
          names={names}
          onClose={() => setAi(undefined)}
          onExpired={onExpired}
          loadingOlder={loadingOlder}
          onLoadOlder={
            older
              ? () => {
                  void loadOlder();
                }
              : undefined
          }
          onTranslation={(message, text, language) =>
            setTranslations((previous) => ({
              ...previous,
              [normalizeId(message.id)]: {
                text,
                language,
                version: sourceVersion(message),
              },
            }))
          }
          onDraft={(text) => {
            setBody((previous) =>
              previous.trim() ? `${previous}\n${text}` : text,
            );
            const target = messages.find((item) =>
              sameId(item.id, ai.targetId),
            );
            if (target) setReplyTo(target);
            setAi(undefined);
            setTimeout(() => composer.current?.focus(), 0);
          }}
        />
      )}
      {!connected && connectionDelayed && !unavailable && (
        <p className="connection-note" role="status">
          {connectionCode === 'ORIGIN_FORBIDDEN'
            ? 'Kết nối realtime bị từ chối. Kiểm tra WEB_ORIGIN của backend khớp địa chỉ đang mở.'
            : connectionCode === 'CONNECTION_LIMIT'
              ? 'Bạn đang mở quá nhiều phiên chat cùng lúc. Đóng bớt tab cũ để bật lại realtime; tin mới vẫn tự cập nhật định kỳ.'
              : 'Chưa kết nối realtime. Bạn vẫn có thể gửi tin; tin mới đang được cập nhật định kỳ.'}
        </p>
      )}
      {error && (
        <div className="message error chat-inline-error" role="alert">
          <span>{error}</span>
          {!unavailable && (
            <button
              type="button"
              className="retry chat-error-close"
              aria-label="Đóng thông báo lỗi"
              onClick={() => setError('')}
            >
              ×
            </button>
          )}
        </div>
      )}
      <PinnedMessages
        pins={pins}
        names={names}
        onJump={jumpToPin}
        onUnpin={unpin}
      />
      <div
        className="message-timeline"
        data-chat-background={background}
        ref={list}
        {...timelineHandlers}
        aria-label="Tin nhắn"
      >
        {older && (
          <button
            className="retry"
            disabled={loadingOlder}
            onClick={() => void loadOlder()}
          >
            {loadingOlder ? 'Đang tải…' : 'Xem tin nhắn cũ'}
          </button>
        )}
        {outgoingRequestPending && (
          <div className="chat-request-context-note" role="note">
            {messageRequest?.id ? (
              <>
                Hai bạn chưa kết bạn trên PingPong · Bạn có thể gửi nhiều tin
                nhắn; cuộc trò chuyện đang nằm trong mục{' '}
                <strong>Tin nhắn chờ</strong> của {directPeerName} cho đến khi
                họ chấp nhận hoặc trả lời.
              </>
            ) : (
              <>
                Hai bạn hiện chưa kết bạn trên PingPong · Tin nhắn mới bạn gửi
                sẽ được chuyển vào mục <strong>Tin nhắn chờ</strong> của{' '}
                {directPeerName} cho đến khi họ chấp nhận hoặc trả lời.
              </>
            )}
          </div>
        )}
        {loading && (
          <p className="list-status" role="status">
            Đang tải tin nhắn…
          </p>
        )}
        {!loading && !messages.length && (
          <div className="empty-state">
            <h2>
              {isCloud ? 'Kho riêng của bạn' : 'Bắt đầu bằng một lời chào'}
            </h2>
            <p>
              {isCloud
                ? 'Gửi ghi chú, ảnh hoặc tệp vào đây để mở trên các thiết bị của bạn.'
                : peers.filter((peer) => !sameId(peer.id, user.id)).length === 1
                  ? `Hãy gửi lời chào đến ${peers.find((peer) => !sameId(peer.id, user.id))?.displayName} 👋`
                  : 'Gửi tin nhắn đầu tiên trong cuộc trò chuyện này.'}
            </p>
          </div>
        )}
        {messages.map((message, index) => {
          const previous = messages[index - 1];
          const next = messages[index + 1];
          const messageKey = normalizeId(message.id);
          const continuesWithTyping =
            !next &&
            pending.length === 0 &&
            message.type !== 'call' &&
            !!singleTyperId &&
            sameId(singleTyperId, message.senderId) &&
            renderNow - Date.parse(message.createdAt) < 5 * 60 * 1000;
          const continuesGroup =
            continuesWithTyping ||
            (!!next &&
              sameId(next.senderId, message.senderId) &&
              Date.parse(next.createdAt) - Date.parse(message.createdAt) <
                5 * 60 * 1000);
          const showTime =
            !previous ||
            Date.parse(message.createdAt) - Date.parse(previous.createdAt) >=
              5 * 60 * 1000;
          const mine = sameId(message.senderId, user.id);
          const showSenderName =
            !!isGroup &&
            !mine &&
            message.type !== 'call' &&
            (!previous ||
              !sameId(previous.senderId, message.senderId) ||
              previous.type === 'call' ||
              showTime);
          const lastSent = mine && sameId(message.id, lastSentId);
          const values = Object.values(
            receipts[messageKey] ?? receipts[message.id] ?? {},
          ).filter((item) => !sameId(item.userId, user.id));
          const readers = values.filter((item) => item.readAt);
          const delivered = values.filter((item) => item.deliveredAt).length;
          const isFirstUnread = sameId(message.id, firstUnreadId);
          return (
            <Fragment key={message.id}>
              {showTime && !isFirstUnread && (
                <TimeDivider createdAt={message.createdAt} />
              )}
              {isFirstUnread &&
                initialUnreadCount > 0 &&
                unreadCount.current > 0 && (
                  <UnreadDivider
                    count={unreadCount.current}
                    onSummarize={
                      canSummarizeUnread
                        ? () =>
                            setAi({
                              kind: 'summary',
                              selectedIds: unreadTexts.map((item) => item.id),
                              quickStart: true,
                            })
                        : undefined
                    }
                  />
                )}
              <MessageBubble
                isCloud={isCloud}
                message={message}
                mine={mine}
                currentUserId={user.id}
                isGroup={isGroup}
                showSenderName={showSenderName}
                pinned={pins.some((pin) => sameId(pin.id, message.id))}
                continuesGroup={continuesGroup}
                replyTargetDeleted={
                  !!message.content?.replyTo?.messageId &&
                  deletedMessageIds.has(
                    normalizeId(message.content.replyTo.messageId),
                  )
                }
                onJumpToMessage={(messageId) => void jumpToMessage(messageId)}
                peers={peers}
                names={names}
                active={active}
                realtimeConnected={connected}
                reactionRevision={reactionVersions[messageKey] ?? 0}
                reactionOpen={sameId(reactionTarget, message.id)}
                translation={translations[messageKey]}
                showStatus={
                  lastSent || (!!isGroup && mine && readers.length > 0)
                }
                readers={readers}
                delivered={delivered}
                onUpdate={(updated) => accept([updated])}
                onReply={(target) => {
                  setReplyTo(target);
                  composer.current?.focus();
                }}
                onReact={() => setReactionTarget(message.id)}
                onCloseReactions={() => setReactionTarget(undefined)}
                onAi={(kind) => setAi({ kind, targetId: message.id })}
                onHideTranslation={() =>
                  setTranslations((previous) => {
                    const rest = { ...previous };
                    delete rest[messageKey];
                    return rest;
                  })
                }
                voiceTranscript={voiceTranscripts[messageKey]}
                onTranscribeVoice={(options) =>
                  void transcribeVoice(message, options)
                }
                onHideVoiceTranscript={() =>
                  setVoiceTranscripts((previous) => {
                    const rest = { ...previous };
                    delete rest[messageKey];
                    return rest;
                  })
                }
                onUseVoiceReply={(reply) => {
                  setReplyTo(message);
                  setBody(reply);
                  composer.current?.focus();
                }}
                onOpenReceipts={() => void viewReceipts(message.id)}
                currentGame={currentGame}
                onOpenGame={() => setGameOpen(true)}
                onAcceptGame={(gameId) => {
                  if (acceptingGameRef.current) return;
                  acceptingGameRef.current = true;
                  void api
                    .authenticated<{ game: CaroSession }>(
                      `/games/${gameId}/accept`,
                      undefined,
                      'POST',
                    )
                    .then((res) => {
                      if (!alive.current) return;
                      gamesCache.set(draftKey, {
                        game: res.game,
                        loadedAt: Date.now(),
                      });
                      setCurrentGame(res.game);
                      setGameOpen(true);
                    })
                    .catch((e) => fail(e))
                    .finally(() => {
                      acceptingGameRef.current = false;
                    });
                }}
              />
            </Fragment>
          );
        })}
        {pending.map((draft) => (
          <PendingMessage
            key={draft.clientMessageId}
            body={draft.body}
            replyTo={draft.replyPreview?.replyTo}
            replyLabel={draft.replyPreview?.label}
            status={draft.status}
            error={draft.error}
            retryDisabled={unavailable}
            onRetry={() => void send(draft)}
          />
        ))}
        <TypingNote
          typing={typing}
          names={names}
          peers={peers}
          isGroup={isGroup}
        />
      </div>
      {receiptMessage && (
        <ReceiptPanel
          receipts={
            receipts[normalizeId(receiptMessage)] ?? receipts[receiptMessage]
          }
          loading={receiptLoading}
          currentUserId={user.id}
          names={names}
          onClose={() => setReceiptMessage(undefined)}
        />
      )}
      {incomingRequestPending && (
        <div
          className={`chat-request-banner${incomingStrangerRisk ? ' is-risky' : ''}`}
          role="region"
          aria-label="Tùy chọn tin nhắn chờ"
        >
          <div className="chat-request-banner-top">
            <div className="chat-request-banner-copy">
              <div className="chat-request-head">
                <strong>{directPeerName} muốn gửi tin nhắn cho bạn</strong>
                {incomingStrangerRisk ? (
                  <button
                    type="button"
                    className="chat-request-ai-pill is-risky"
                    aria-expanded={riskDetailsOpen}
                    onClick={() => setRiskDetailsOpen((prev) => !prev)}
                  >
                    <ShieldAlert size={13} aria-hidden="true" />
                    <span>
                      Cảnh báo AI · {shortScamRiskLabel(incomingStrangerRisk)}
                    </span>
                    <span className="chat-request-ai-pill-more">
                      {riskDetailsOpen ? 'Ẩn' : 'Xem thêm'}
                      <ChevronDown
                        size={12}
                        className={`chat-request-ai-chevron${riskDetailsOpen ? ' is-open' : ''}`}
                        aria-hidden="true"
                      />
                    </span>
                  </button>
                ) : (
                  <span
                    className="chat-request-ai-pill"
                    role="status"
                    title="Lá chắn AI: Chưa phát hiện liên kết giả mạo hay mẫu lừa đảo phổ biến. Vẫn lưu ý xác minh trước khi giao dịch tài chính với người lạ."
                  >
                    <ShieldCheck size={13} aria-hidden="true" />
                    <span>Lá chắn AI · An toàn</span>
                  </span>
                )}
              </div>
              <p>
                Chưa kết bạn · Chấp nhận hoặc trả lời để chuyển về{' '}
                <strong>Tất cả</strong> (họ chưa biết bạn đã xem).
              </p>
            </div>
            <div className="chat-request-banner-actions">
              {onAcceptMessageRequest && (
                <button
                  type="button"
                  className="secondary accept"
                  disabled={requestActionBusy}
                  onClick={onAcceptMessageRequest}
                >
                  Chấp nhận
                </button>
              )}
              {onRejectMessageRequest && (
                <button
                  type="button"
                  className="secondary"
                  disabled={requestActionBusy}
                  onClick={onRejectMessageRequest}
                  title="Xóa tin nhắn chờ này"
                >
                  Xóa
                </button>
              )}
              {directPeer && (
                <ReportButton
                  compact
                  target={{
                    targetType: 'user',
                    targetId: directPeer.id,
                    label: `Báo cáo tài khoản ${directPeerName}`,
                  }}
                />
              )}
            </div>
          </div>
          {incomingStrangerRisk && riskDetailsOpen && (
            <div
              className="chat-request-ai-shield is-risky"
              role="region"
              aria-label="Chi tiết cảnh báo AI"
            >
              <ShieldAlert size={16} aria-hidden="true" />
              <div>
                <strong>
                  Lá chắn AI:{' '}
                  {incomingStrangerRisk.categoryLabel ??
                    'Tin nhắn từ người lạ có dấu hiệu rủi ro'}{' '}
                  <span>
                    ({Math.round(incomingStrangerRisk.score * 100)}% rủi ro)
                  </span>
                </strong>
                {incomingStrangerRisk.reasons &&
                  incomingStrangerRisk.reasons.length > 0 && (
                    <ul>
                      {incomingStrangerRisk.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  )}
                <small>
                  {incomingStrangerRisk.safetyTip ??
                    'Không cung cấp mã OTP, mật khẩu hoặc chuyển khoản khi chưa xác minh trực tiếp.'}
                </small>
              </div>
            </div>
          )}
        </div>
      )}
      {replyTo && (
        <ReplyPreview
          message={replyTo}
          senderName={names(replyTo.senderId)}
          onCancel={() => setReplyTo(undefined)}
        />
      )}
      {stagedFiles.length > 0 && (
        <div
          className="pasted-attachments-bar"
          role="region"
          aria-label="Tệp đính kèm chuẩn bị gửi"
        >
          {stagedFiles.map((item) => (
            <div
              key={item.id}
              className={`pasted-attachment-item${item.type === 'image' ? ' is-image' : ' is-file'}`}
              title={`${item.file.name} (${formatFileSizeShort(item.file.size)})`}
            >
              {item.previewUrl ? (
                <img
                  src={item.previewUrl}
                  alt={item.file.name}
                  onError={() => {
                    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
                    setStagedFiles((previous) =>
                      previous.map((entry) =>
                        entry.id === item.id
                          ? { ...entry, previewUrl: null }
                          : entry,
                      ),
                    );
                  }}
                />
              ) : (
                <div className="pasted-attachment-file">
                  <FileText size={16} aria-hidden="true" />
                  <div>
                    <strong>{item.file.name}</strong>
                    <small>{formatFileSizeShort(item.file.size)}</small>
                  </div>
                </div>
              )}
              <button
                type="button"
                className="pasted-attachment-remove"
                aria-label={`Gỡ ${item.file.name}`}
                onClick={() => removeStagedFile(item.id)}
              >
                <X size={12} strokeWidth={2.6} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
      <div
        className={`chat-composer-bar${hasDraft ? ' has-draft' : ''}${mobileToolsExpanded ? ' tools-expanded' : ''}`}
      >
        {hasDraft && (
          <button
            type="button"
            className="composer-expand-tools-btn"
            disabled={unavailable || !active}
            aria-label={
              mobileToolsExpanded
                ? 'Thu gọn công cụ đính kèm'
                : 'Mở thêm ảnh, tệp, vị trí, ghi âm'
            }
            title={
              mobileToolsExpanded
                ? 'Thu gọn công cụ đính kèm'
                : 'Mở thêm ảnh, tệp, vị trí, ghi âm'
            }
            aria-expanded={mobileToolsExpanded}
            onClick={() => setMobileToolsExpanded((prev) => !prev)}
          >
            {mobileToolsExpanded ? (
              <ChevronLeft size={18} aria-hidden="true" />
            ) : (
              <Plus size={18} aria-hidden="true" />
            )}
          </button>
        )}
        <MediaTools
          isCloud={isCloud}
          disabled={unavailable || !active}
          maxFileMb={maxFileMb}
          hasOpenGame={
            !!currentGame &&
            (currentGame.status === 'invited' ||
              currentGame.status === 'active')
          }
          onOpenGame={isCloud ? undefined : () => setGameOpen(true)}
          onError={setError}
          onSend={async (media) => {
            setError('');
            await send({
              clientMessageId: crypto.randomUUID(),
              body:
                media.type === 'location'
                  ? '📍 Vị trí'
                  : media.type === 'voice'
                    ? 'Tin nhắn thoại'
                    : (media.file?.name ?? 'Tệp'),
              media,
              status: 'sending',
            });
          }}
        />
        {mentionCandidates.length > 0 && (
          <div
            ref={mentionListRef}
            className="mention-suggestions"
            role="listbox"
            aria-label="Gợi ý nhắc đến thành viên"
          >
            <div className="mention-suggestions-header">
              Nhắc đến thành viên
            </div>
            {mentionCandidates.map((peer, index) => {
              const display = names(peer.id);
              const activeOption = index === mentionIndex;
              return (
                <button
                  key={peer.id}
                  type="button"
                  role="option"
                  aria-selected={activeOption}
                  className={`mention-suggestion-item${activeOption ? ' is-active' : ''}`}
                  onTouchStart={beginSuggestionPick}
                  onPointerDown={(event) => {
                    beginSuggestionPick();
                    event.preventDefault();
                  }}
                  onPointerUp={scheduleSuggestionFlagReset}
                  onPointerCancel={scheduleSuggestionFlagReset}
                  onMouseDown={(event) => {
                    beginSuggestionPick();
                    event.preventDefault();
                  }}
                  onMouseEnter={() => setMentionIndex(index)}
                  onClick={() => pickMention(peer)}
                >
                  <span className="mention-suggestion-avatar">
                    <Avatar peer={peer} />
                  </span>
                  <span className="mention-suggestion-text">
                    <strong>{display}</strong>
                    {display !== peer.displayName && (
                      <small>{peer.displayName}</small>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {mentionCandidates.length === 0 && slashCandidates.length > 0 && (
          <div
            ref={slashListRef}
            className="mention-suggestions"
            role="listbox"
            aria-label="Gợi ý tin nhắn nhanh"
          >
            <div className="mention-suggestions-header">Tin nhắn nhanh</div>
            {slashCandidates.map((item, index) => {
              const activeOption = index === activeSlashIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={activeOption}
                  className={`mention-suggestion-item${activeOption ? ' is-active' : ''}`}
                  onTouchStart={beginSuggestionPick}
                  onPointerDown={(event) => {
                    beginSuggestionPick();
                    event.preventDefault();
                  }}
                  onPointerUp={scheduleSuggestionFlagReset}
                  onPointerCancel={scheduleSuggestionFlagReset}
                  onMouseDown={(event) => {
                    beginSuggestionPick();
                    event.preventDefault();
                  }}
                  onMouseEnter={() => setSlashIndex(index)}
                  onClick={() => pickSlashTemplate(item.body)}
                >
                  <span className="mention-suggestion-text">
                    <strong>/{item.shortcut}</strong>
                    <small>{item.body}</small>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <form
          className="message-composer"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea
            ref={composer}
            aria-label="Nội dung tin nhắn"
            placeholder={
              stagedFiles.length > 0
                ? 'Thêm lời nhắn đính kèm…'
                : 'Nhập tin nhắn…'
            }
            value={body}
            disabled={unavailable}
            maxLength={10000}
            rows={1}
            onPaste={(e) => {
              const files = extractPastedFiles(e.clipboardData);
              if (files.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                stageAttachments(files);
              }
            }}
            onChange={(e) => {
              const nextValue = e.target.value;
              setBody(nextValue);
              setSlashIndex(0);
              if (slashDismissed && slashDismissed !== nextValue) {
                setSlashDismissed(null);
              }
              updateTyping(!!nextValue.trim());
              syncMentionQuery(
                nextValue,
                e.target.selectionStart ?? nextValue.length,
              );
            }}
            onClick={(e) =>
              syncMentionQuery(
                e.currentTarget.value,
                e.currentTarget.selectionStart ?? e.currentTarget.value.length,
              )
            }
            onKeyUp={(e) => {
              if (
                e.key === 'ArrowLeft' ||
                e.key === 'ArrowRight' ||
                e.key === 'Home' ||
                e.key === 'End'
              ) {
                syncMentionQuery(
                  e.currentTarget.value,
                  e.currentTarget.selectionStart ??
                    e.currentTarget.value.length,
                );
              }
            }}
            onBlur={(event) => {
              updateTyping(false);
              const nextFocused = event.relatedTarget as Node | null;
              if (
                selectingSuggestionRef.current ||
                (nextFocused &&
                  (mentionListRef.current?.contains(nextFocused) ||
                    slashListRef.current?.contains(nextFocused)))
              ) {
                return;
              }
              clearTimeout(blurDismissTimerRef.current);
              blurDismissTimerRef.current = setTimeout(() => {
                if (!selectingSuggestionRef.current) {
                  setMentionQuery(null);
                }
              }, 180);
            }}
            onKeyDown={(e) => {
              if (mentionCandidates.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setMentionIndex((i) => (i + 1) % mentionCandidates.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setMentionIndex(
                    (i) =>
                      (i - 1 + mentionCandidates.length) %
                      mentionCandidates.length,
                  );
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setMentionQuery(null);
                  return;
                }
                if (
                  (e.key === 'Enter' || e.key === 'Tab') &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  pickMention(
                    mentionCandidates[mentionIndex] ?? mentionCandidates[0],
                  );
                  return;
                }
              }
              if (slashCandidates.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSlashIndex((idx) => (idx + 1) % slashCandidates.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSlashIndex(
                    (idx) =>
                      (idx - 1 + slashCandidates.length) %
                      slashCandidates.length,
                  );
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setSlashDismissed(body);
                  return;
                }
                if (
                  ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  const chosen =
                    slashCandidates[activeSlashIndex] ?? slashCandidates[0];
                  pickSlashTemplate(chosen.body);
                  return;
                }
              }
              if (
                e.key === 'Escape' &&
                !body &&
                stagedFilesRef.current.length > 0
              ) {
                e.preventDefault();
                clearStagedFiles();
                return;
              }
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                if (!unavailable) submit();
              }
            }}
          />
          <QuickRepliesManager
            templates={quickReplies.templates}
            limit={quickReplies.limit}
            disabled={unavailable}
            onPick={(templateBody) => {
              setBody((previous) => {
                if (!previous.trim() || previous.startsWith('/')) {
                  return templateBody;
                }
                const next = `${previous} ${templateBody}`;
                return next.length <= 10000 ? next : previous;
              });
              updateTyping(true);
              composer.current?.focus();
            }}
            onAdd={quickReplies.addTemplate}
            onRemove={quickReplies.removeTemplate}
          />
          <button
            className="composer-emoji"
            type="button"
            disabled={unavailable}
            title="Chọn biểu tượng cảm xúc"
            aria-label="Chọn biểu tượng cảm xúc"
            aria-expanded={emojiOpen}
            onClick={() => setEmojiOpen(!emojiOpen)}
          >
            <UiIcon name="smile" />
          </button>
          <button
            className="secondary accept"
            disabled={unavailable}
            type={body.trim() || stagedFiles.length > 0 ? 'submit' : 'button'}
            onClick={() => {
              if (!body.trim() && stagedFiles.length === 0)
                void send({
                  clientMessageId: crypto.randomUUID(),
                  body: '👍',
                  status: 'sending',
                });
            }}
            aria-label={
              body.trim() || stagedFiles.length > 0
                ? 'Gửi tin nhắn'
                : 'Gửi lượt thích'
            }
            title={
              body.trim() || stagedFiles.length > 0
                ? 'Gửi tin nhắn'
                : 'Gửi lượt thích'
            }
          >
            <UiIcon
              name={body.trim() || stagedFiles.length > 0 ? 'send' : 'like'}
              size={24}
            />
          </button>
        </form>
        {emojiOpen && (
          <EmojiPicker
            onPick={(emoji) => {
              setBody((previous) =>
                previous.length + emoji.length <= 10000
                  ? previous + emoji
                  : previous,
              );
              setEmojiOpen(false);
              composer.current?.focus();
            }}
          />
        )}
      </div>
    </div>
  );
}
