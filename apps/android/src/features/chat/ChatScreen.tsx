import { CloudAvatar, CloudLibrary, CloudMeter } from './CloudLibrary';
import { saveToCloud } from '@chat/contracts/cloud';
import { useCloudUsage } from '@chat/contracts/use-cloud';
import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import {
  errorCodes as documentErrorCodes,
  isErrorWithCode as isDocumentError,
  keepLocalCopy,
  pick as pickDocument,
} from '@react-native-documents/picker';
import Geolocation from '@react-native-community/geolocation';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { launchImageLibrary } from 'react-native-image-picker';
import Sound from 'react-native-nitro-sound';
import * as api from '../../api';
import { acquireChatSocket } from '../../realtime';
import { Avatar, Centered, InlineNotice } from '../../components/Common';
import { UiGlyph } from '../../components/Icons';
import {
  allPages,
  presenceLabel,
  type Peer,
  type Presence,
} from '../../presence';
import {
  clientMessageId,
  conversationName,
  dividerTime,
  extractMessageReply,
  GAME_CATALOG,
  mergeMessages,
  parseGameInviteBody,
} from '../../utils';
import { styles } from '../../styles';
import {
  maxFileMbForTier,
  quickReplyLimitForTier,
} from '@chat/contracts/business-rules';
import { AiHelperModal, type AiHelperMode } from './AiHelperModal';
import { ConversationInfo } from './ConversationInfo';
import { MessageMedia } from './MessageMedia';
import { QuickRepliesModal, useQuickReplies } from './QuickRepliesModal';
import { ReportModal, type ReportTarget } from './ReportModal';
import {
  SwipeableMessageBubble,
  triggerTouchHaptic,
} from './SwipeableMessageBubble';
import {
  VoiceTranscriptCard,
  type VoiceTranscriptEntry,
} from './VoiceTranscriptCard';
import { ChatComposer, type ChatComposerHandle } from './ChatComposer';
import { useCalls } from '../calls/CallProvider';
import { GameModal } from '../games/GameModal';
import { GAME_INFO, type CaroSession } from '../games/game-rules';
import { ChatHistoryCache, isFreshHistory } from './chat-history-cache';
import { useReadReceipts } from './use-read-receipts';
import { useBubbleOption, useVisibleBubble } from './bubbles';

async function requestMicrophonePermission() {
  if (Platform.OS !== 'android') return true;
  return (
    (await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      {
        title: 'Cho phép ghi âm',
        message: 'PingPong cần micro để gửi tin nhắn thoại.',
        buttonPositive: 'Cho phép',
        buttonNegative: 'Không cho phép',
      },
    )) === PermissionsAndroid.RESULTS.GRANTED
  );
}

async function requestLocationPermission(): Promise<{
  granted: boolean;
  precise: boolean;
}> {
  if (Platform.OS !== 'android') return { granted: true, precise: true };
  const fine = PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
  const coarse = PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION;
  if (typeof PermissionsAndroid.requestMultiple === 'function') {
    try {
      const results = await PermissionsAndroid.requestMultiple([fine, coarse]);
      if (results && typeof results === 'object') {
        const hasEntry = fine in results || coarse in results;
        if (hasEntry) {
          const precise = results[fine] === PermissionsAndroid.RESULTS.GRANTED;
          const coarseGranted =
            results[coarse] === PermissionsAndroid.RESULTS.GRANTED;
          return { granted: precise || coarseGranted, precise };
        }
      }
    } catch {
      /* Fall back to single-permission request when requestMultiple is unavailable. */
    }
  }
  const rationale = {
    title: 'Cho phép dùng vị trí',
    message: 'PingPong cần vị trí hiện tại để chia sẻ trong cuộc trò chuyện.',
    buttonPositive: 'Cho phép',
    buttonNegative: 'Không cho phép',
  };
  const fineResult = await PermissionsAndroid.request(fine, rationale);
  if (fineResult === PermissionsAndroid.RESULTS.GRANTED) {
    return { granted: true, precise: true };
  }
  const coarseResult = await PermissionsAndroid.request(coarse, rationale);
  return {
    granted: coarseResult === PermissionsAndroid.RESULTS.GRANTED,
    precise: false,
  };
}

function currentPosition(highAccuracy = true) {
  return new Promise<{ latitude: number; longitude: number }>(
    (resolve, reject) =>
      Geolocation.getCurrentPosition(
        position =>
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          }),
        reject,
        { enableHighAccuracy: highAccuracy, timeout: 15000, maximumAge: 30000 },
      ),
  );
}

const ANDROID_EXTENSION_MIME_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  apk: 'application/vnd.android.package-archive',
};

function mimeFromFileName(nameOrPath?: string | null): string | undefined {
  if (!nameOrPath) return undefined;
  const cleaned = nameOrPath.split(/[?#]/)[0] ?? '';
  const base = cleaned.slice(
    Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\')) + 1,
  );
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot >= base.length - 1) return undefined;
  const ext = base.slice(dot + 1).toLowerCase();
  return ANDROID_EXTENSION_MIME_TYPES[ext];
}

export function resolveAndroidMimeType(
  mimeType?: string | null,
  fileName?: string | null,
  filePath?: string | null,
): string {
  const normalized =
    (mimeType ?? '').trim().toLowerCase().split(';')[0]?.trim() ?? '';
  if (
    normalized &&
    normalized !== 'application/octet-stream' &&
    normalized !== '*/*' &&
    normalized.includes('/')
  ) {
    return normalized;
  }
  return mimeFromFileName(fileName) ?? mimeFromFileName(filePath) ?? '*/*';
}

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
const REACTION_FETCH_CONCURRENCY = 4;

function localFileUri(path: string) {
  return path.startsWith('file://') ? path : `file://${path}`;
}

function unlinkLocalFile(filePath?: string | null) {
  if (!filePath || typeof ReactNativeBlobUtil.fs?.unlink !== 'function') {
    return Promise.resolve();
  }
  let cleaned = filePath.replace(/^file:\/\//, '');
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {
    /* Keep raw path if not percent-encoded. */
  }
  if (!cleaned) return Promise.resolve();
  return ReactNativeBlobUtil.fs.unlink(cleaned).catch(() => undefined);
}

async function sniffLocalImageMime(
  uri: string,
): Promise<'image/jpeg' | 'image/png' | 'image/webp' | null> {
  if (
    typeof ReactNativeBlobUtil.fs?.slice !== 'function' ||
    typeof ReactNativeBlobUtil.fs?.readFile !== 'function' ||
    !ReactNativeBlobUtil.fs?.dirs?.CacheDir
  ) {
    return null;
  }
  let srcPath = uri;
  if (srcPath.startsWith('file://')) {
    srcPath = srcPath.slice('file://'.length);
    try {
      srcPath = decodeURIComponent(srcPath);
    } catch {
      /* Keep raw path if not percent-encoded. */
    }
  }
  const tmpPath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/sniff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.bin`;
  try {
    await ReactNativeBlobUtil.fs.slice(srcPath, tmpPath, 0, 16);
    const headerBase64 = await ReactNativeBlobUtil.fs.readFile(
      tmpPath,
      'base64',
    );
    return api.detectImageMimeFromBase64(headerBase64);
  } catch {
    return null;
  } finally {
    await ReactNativeBlobUtil.fs.unlink(tmpPath).catch(() => undefined);
  }
}

function ChatImageAttachment({
  message,
  localPath,
  loading,
  mine,
  darkTheme = false,
  onLoad,
  onOpen,
  onError,
}: {
  message: api.Message;
  localPath?: string;
  loading: boolean;
  mine: boolean;
  darkTheme?: boolean;
  onLoad: () => void;
  onOpen: () => void;
  onError: () => void;
}) {
  const attempted = useRef(Boolean(localPath));
  useEffect(() => {
    if (localPath) {
      attempted.current = true;
      return;
    }
    if (!loading && !attempted.current) {
      attempted.current = true;
      onLoad();
    }
  }, [loading, localPath, onLoad]);

  return localPath ? (
    <Pressable onPress={onOpen}>
      <Image
        accessibilityLabel={message.content?.fileName ?? 'Ảnh được gửi'}
        onError={onError}
        source={{ uri: localFileUri(localPath) }}
        style={styles.chatImage}
      />
    </Pressable>
  ) : (
    <Pressable
      disabled={loading}
      onPress={onLoad}
      style={[styles.chatImagePlaceholder, styles.mediaLoading]}
    >
      {loading ? (
        <ActivityIndicator
          color={mine ? 'white' : darkTheme ? '#fdba74' : '#b75020'}
        />
      ) : null}
      <Text
        style={[
          styles.mediaTitle,
          !mine && darkTheme && styles.darkPrimaryText,
          mine && styles.messageTextMine,
        ]}
      >
        {loading ? 'Đang tải ảnh…' : 'Chạm để tải ảnh'}
      </Text>
    </Pressable>
  );
}

export function Chat({
  bubble = false,
  conversation,
  history,
  jumpTarget,
  presence,
  user,
  onBack,
  onOpenBusiness,
  onExpired,
}: {
  bubble?: boolean;
  conversation: api.Conversation;
  history: ChatHistoryCache;
  jumpTarget?: { conversationId: string; messageId: string; token: number };
  presence?: Record<string, Presence>;
  user: api.User;
  onBack: () => void;
  onOpenBusiness?: () => void;
  onExpired: () => void;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const sheetBottomPadding = Math.max(insets.bottom, 16) + 12;
  const calls = useCalls();
  const isCloud = conversation.type === 'self';
  const [cloudOpen, setCloudOpen] = useState(false);
  const savingCloudItem = useRef(false);
  function openDetails() {
    if (isCloud) setCloudOpen(true);
    else setInfoOpen(true);
  }
  const [initial] = useState(() => {
    const cached = history.get(conversation.id);
    const cutoff = BigInt(conversation.membership.clearedAfterSequence ?? '0');
    const fresh = isFreshHistory(cached, conversation);
    return {
      fresh,
      messages: cached?.messages.filter(
        message => BigInt(message.sequence) > cutoff,
      ),
      older: fresh ? (cached?.older ?? null) : null,
      verified:
        fresh && cached
          ? {
              verifiedAt: cached.verifiedAt,
              highWatermark: cached.highWatermark,
            }
          : undefined,
      cutoff,
    };
  });
  const [messages, setMessages] = useState<api.Message[]>(
    initial.messages ?? [],
  );
  const [older, setOlder] = useState(initial.older);
  const olderRef = useRef(initial.older);
  const updateOlder = useCallback((next: string | null) => {
    olderRef.current = next;
    setOlder(next);
  }, []);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loading, setLoading] = useState(!initial.messages);
  const [sending, setSending] = useState(false);
  const [mediaPaths, setMediaPaths] = useState<Record<string, string>>(() => {
    const cached: Record<string, string> = {};
    for (const msg of initial.messages ?? []) {
      const path = history.getMediaPath(msg.id);
      if (path) cached[msg.id] = path;
    }
    return cached;
  });
  const [mediaLoading, setMediaLoading] = useState<Record<string, boolean>>({});
  const [recording, setRecording] = useState(false);
  const [recordingMs, setRecordingMs] = useState(0);
  const recordingMsRef = useRef(0);
  const recordingStartRef = useRef(0);
  const recordingPathRef = useRef<string | undefined>(undefined);
  const [playingMessage, setPlayingMessage] = useState<string>();
  useEffect(() => {
    if (!calls.busy) return;
    setRecording(false);
    setRecordingMs(0);
    recordingMsRef.current = 0;
    recordingStartRef.current = 0;
    const pendingPath = recordingPathRef.current;
    recordingPathRef.current = undefined;
    setPlayingMessage(undefined);
    Sound.removeRecordBackListener();
    Sound.removePlayBackListener();
    Sound.removePlaybackEndListener();
    void Sound.stopRecorder()
      .then(stoppedPath => {
        void unlinkLocalFile(stoppedPath);
        if (pendingPath && pendingPath !== stoppedPath) {
          void unlinkLocalFile(pendingPath);
        }
      })
      .catch(() => {
        void unlinkLocalFile(pendingPath);
      });
    void Sound.stopPlayer().catch(() => undefined);
  }, [calls.busy]);
  const [connected, setConnected] = useState(false);
  const [realtimeUnavailable, setRealtimeUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [replyTo, setReplyTo] = useState<api.Message>();
  const [editing, setEditing] = useState<api.Message>();
  const [actionTarget, setActionTarget] = useState<api.Message>();
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [mediaSheetOpen, setMediaSheetOpen] = useState(false);
  const [gameOpen, setGameOpen] = useState(false);
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTarget>();
  const [aiModal, setAiModal] = useState<{
    mode: AiHelperMode;
    target?: api.Message;
  }>();
  const userTier = user.businessTier ?? (user.isBusiness ? 'pro' : null);
  const [cloudVersion, setCloudVersion] = useState(0);
  const cloudUsage = useCloudUsage(
    api.authenticated,
    messages,
    isCloud,
    cloudVersion,
  );
  const maxFileMb = isCloud
    ? (cloudUsage?.maxFileMb ?? 20)
    : maxFileMbForTier();
  const quickReplies = useQuickReplies(
    user.id,
    quickReplyLimitForTier(userTier),
  );
  const [currentGame, setCurrentGame] = useState<CaroSession | null>(null);
  const receivedGameUpdate = useRef(false);
  const [reactions, setReactions] = useState<
    Record<string, { emoji: string; count: number; reacted: boolean }[]>
  >({});
  const [voiceTranscripts, setVoiceTranscripts] = useState<
    Record<string, VoiceTranscriptEntry>
  >({});
  const [typing, setTyping] = useState<Record<string, number>>({});
  const [members, setMembers] = useState<
    { id: string; user: Peer; role: 'owner' | 'admin' | 'member' }[]
  >([]);
  const [infoOpen, setInfoOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchedHits, setSearchedHits] = useState<api.Message[]>([]);
  const [searchingServer, setSearchingServer] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string>();
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const handledJumpTokenRef = useRef(0);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [title, setTitle] = useState(conversationName(conversation));
  const [background, setBackground] = useState(
    conversation.background ?? 'default',
  );
  const [nicknames, setNicknames] = useState<Record<string, string>>(
    conversation.nicknames ?? {},
  );
  const [pins, setPins] = useState<api.Message[]>([]);
  const [pendingRequest, setPendingRequest] = useState(
    conversation.messageRequest ?? null,
  );
  const bubbleOptions = useBubbleOption(user.id, conversation, headerMenuOpen);
  const expandedBubble = useVisibleBubble();
  const visibleChat = bubble
    ? expandedBubble === conversation.id.toLowerCase()
    : !expandedBubble;
  const [requestBusy, setRequestBusy] = useState(false);
  const messagesRef = useRef<api.Message[]>(initial.messages ?? []);
  const verifiedHistory = useRef(initial.verified);
  const skipInitialSync = useRef(initial.fresh);
  const clearedAfter = useRef(initial.cutoff);
  const messageList = useRef<FlatList<api.Message>>(null);
  const composerRef = useRef<ChatComposerHandle>(null);
  const searchInputRef = useRef<TextInputInstance>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const socketRef = useRef<ReturnType<typeof acquireChatSocket> | undefined>(
    undefined,
  );
  const retryRealtimeRef = useRef<(() => void) | undefined>(undefined);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const typingAt = useRef(0);
  const mediaPathsRef = useRef<Record<string, string>>(mediaPaths);
  const inFlightDownloadsRef = useRef(
    new Map<string, Promise<string | undefined>>(),
  );
  const mediaRecoveryAttemptedRef = useRef(new Set<string>());
  const reactionsLoadedRef = useRef(new Set<string>());
  const reactionQueueRef = useRef<string[]>([]);
  const reactionInFlightRef = useRef(0);
  const mountedRef = useRef(true);
  const voiceConversationRef = useRef(conversation.id);
  voiceConversationRef.current = conversation.id;
  const voicePendingRef = useRef(new Set<string>());

  useEffect(() => {
    history.protectConversation(conversation.id);
    return () => {
      if (history.getProtectedConversation() === conversation.id) {
        history.protectConversation(null);
      }
    };
  }, [conversation.id, history]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (verifiedHistory.current) {
        history.remember(conversation.id, {
          ...verifiedHistory.current,
          messages: messagesRef.current,
          older: olderRef.current,
          clearedAfter: clearedAfter.current,
        });
      }
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, [conversation.id, history]);

  const [expandedSpamIds, setExpandedSpamIds] = useState<
    Record<string, boolean>
  >({});
  const [requestRiskExpanded, setRequestRiskExpanded] = useState(false);

  useEffect(() => {
    setVoiceTranscripts({});
    setReactions({});
    setExpandedSpamIds({});
    setRequestRiskExpanded(false);
    voicePendingRef.current.clear();
    mediaRecoveryAttemptedRef.current.clear();
    inFlightDownloadsRef.current.clear();
    reactionsLoadedRef.current.clear();
    reactionQueueRef.current = [];
  }, [conversation.id]);

  useEffect(() => {
    if (isCloud || loading || receivedGameUpdate.current) return;
    let activeFetch = true;
    void api
      .authenticated<{ game: CaroSession | null }>(
        `/conversations/${conversation.id}/games/current`,
      )
      .then(res => {
        if (activeFetch && !receivedGameUpdate.current)
          setCurrentGame(res.game);
      })
      .catch(() => {});
    return () => {
      activeFetch = false;
    };
  }, [conversation.id, loading]);

  const accept = useCallback((incoming: api.Message[]) => {
    if (!mountedRef.current) return;
    messagesRef.current = mergeMessages(
      messagesRef.current,
      incoming.filter(
        message => BigInt(message.sequence) > clearedAfter.current,
      ),
    );
    setMessages(messagesRef.current);
  }, []);
  const applyClearedHistory = useCallback(
    (clearedAfterSequence: string) => {
      const cutoff = BigInt(clearedAfterSequence || '0');
      if (cutoff > clearedAfter.current) clearedAfter.current = cutoff;
      history.invalidate(conversation.id);
      for (const [id] of Object.entries(mediaPathsRef.current)) {
        const msg = messagesRef.current.find(item => item.id === id);
        if (!msg || BigInt(msg.sequence) <= cutoff) {
          history.deleteMediaPath(id);
          delete mediaPathsRef.current[id];
        }
      }
      setMediaPaths({ ...mediaPathsRef.current });
      setPlayingMessage(undefined);
      Sound.removePlayBackListener();
      Sound.removePlaybackEndListener();
      void Sound.stopPlayer().catch(() => undefined);
      messagesRef.current = messagesRef.current.filter(
        item => BigInt(item.sequence) > cutoff,
      );
      setMessages(messagesRef.current);
      updateOlder(null);
      setReplyTo(undefined);
      setEditing(undefined);
      setActionTarget(undefined);
      setSearchedHits([]);
      setVoiceTranscripts({});
      setReactions({});
      reactionsLoadedRef.current.clear();
      reactionQueueRef.current = [];
    },
    [conversation.id, history, updateOlder],
  );
  const fail = useCallback(
    (next: unknown) => {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setError(api.errorMessage(next));
    },
    [onExpired],
  );
  const sync = useCallback(async () => {
    try {
      if (skipInitialSync.current) {
        skipInitialSync.current = false;
        return;
      }
      const latest = messagesRef.current.at(-1)?.sequence;
      if (!verifiedHistory.current || !latest) {
        const before = new Map(
          messagesRef.current.map(message => [message.id, message]),
        );
        const page = await history.loadRecent(
          conversation.id,
          clearedAfter.current,
        );
        if (!mountedRef.current) return;
        // Replace the provisional history, retaining live updates during the request.
        const returned = new Set(page.items.map(message => message.id));
        const watermark = BigInt(page.highWatermark);
        const live = messagesRef.current.filter(
          message =>
            before.get(message.id) !== message &&
            (returned.has(message.id) || BigInt(message.sequence) > watermark),
        );
        messagesRef.current = [];
        accept(mergeMessages(page.items, live));
        verifiedHistory.current = {
          verifiedAt: Date.now(),
          highWatermark: page.highWatermark,
        };
        updateOlder(
          page.nextCursor && BigInt(page.nextCursor) > clearedAfter.current
            ? page.nextCursor
            : null,
        );
      } else {
        let cursor: string | null = latest;
        do {
          const page: api.Page<api.Message> = await api.authenticated(
            `/conversations/${conversation.id}/messages?direction=forward&limit=50&cursor=${cursor}`,
          );
          if (!mountedRef.current) return;
          accept(page.items);
          cursor = page.nextCursor;
        } while (cursor);
      }
      setError('');
    } catch (next) {
      if (!mountedRef.current) return;
      if (
        next instanceof api.ApiError &&
        [401, 403, 404].includes(next.status)
      ) {
        verifiedHistory.current = undefined;
        history.invalidate(conversation.id);
        messagesRef.current = [];
        setMessages([]);
        updateOlder(null);
      }
      fail(next);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [accept, conversation.id, fail, history, updateOlder]);

  useEffect(() => {
    if (loading) return;
    let active = true;
    async function loadDetails() {
      try {
        const [loadedMembers, pinsRes, convRes] = await Promise.all([
          allPages<{
            id: string;
            user: Peer;
            role: 'owner' | 'admin' | 'member';
          }>(`/conversations/${conversation.id}/members`),
          api
            .authenticated<{ items: api.Message[] }>(
              `/conversations/${conversation.id}/pins`,
            )
            .catch(() => ({ items: [] as api.Message[] })),
          api
            .authenticated<{ conversation: api.Conversation }>(
              `/conversations/${conversation.id}`,
            )
            .catch(() => undefined),
        ]);
        if (!active) return;
        setMembers(loadedMembers);
        setPins(pinsRes.items ?? []);
        if (convRes?.conversation) {
          if (convRes.conversation.background) {
            setBackground(convRes.conversation.background);
          }
          if (convRes.conversation.nicknames) {
            setNicknames(convRes.conversation.nicknames);
          }
          setPendingRequest(convRes.conversation.messageRequest ?? null);
        }
      } catch (next) {
        if (active) fail(next);
      }
    }
    void loadDetails();
    return () => {
      active = false;
    };
  }, [conversation.id, fail, loading]);

  async function togglePinMessage(target: api.Message) {
    const isPinned = pins.some(p => p.id === target.id);
    try {
      if (isPinned) {
        await api.authenticated(
          `/conversations/${conversation.id}/pins/${target.id}`,
          undefined,
          'DELETE',
        );
        setPins(prev => prev.filter(p => p.id !== target.id));
      } else {
        await api.authenticated(
          `/conversations/${conversation.id}/pins/${target.id}`,
          undefined,
          'PUT',
        );
        setPins(prev => [target, ...prev.filter(p => p.id !== target.id)]);
      }
    } catch (next) {
      fail(next);
    }
  }

  async function handleMessageRequestDecision(action: 'accept' | 'reject') {
    if (requestBusy) return;
    setRequestBusy(true);
    try {
      if (pendingRequest?.id) {
        await api.authenticated(
          `/message-requests/${pendingRequest.id}`,
          { action },
          'PATCH',
        );
      } else if (action === 'reject') {
        await api.authenticated(
          `/conversations/${conversation.id}/history`,
          undefined,
          'DELETE',
        );
      }
      setPendingRequest(null);
      if (action === 'reject') onBack();
    } catch (next) {
      fail(next);
    } finally {
      setRequestBusy(false);
    }
  }

  async function loadOlderMessages() {
    if (!older || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await api.authenticated<api.Page<api.Message>>(
        `/conversations/${conversation.id}/messages?direction=backward&limit=50&cursor=${older}`,
      );
      accept(page.items);
      updateOlder(page.nextCursor);
    } catch (next) {
      fail(next);
    } finally {
      setLoadingOlder(false);
    }
  }

  const loadReactions = useCallback(
    async (messageId: string) => {
      const activeConversation = conversation.id;
      try {
        const result = await api.authenticated<{
          messageId: string;
          items?: { emoji: string; count: number; reacted: boolean }[];
        }>(
          `/conversations/${activeConversation}/messages/${messageId}/reactions`,
        );
        if (
          !mountedRef.current ||
          voiceConversationRef.current !== activeConversation
        ) {
          return;
        }
        const items = Array.isArray(result?.items) ? result.items : [];
        setReactions(previous => {
          if (items.length === 0 && !previous[messageId]?.length) {
            return previous;
          }
          return {
            ...previous,
            [messageId]: items,
          };
        });
      } catch (next) {
        if (
          !mountedRef.current ||
          voiceConversationRef.current !== activeConversation
        ) {
          return;
        }
        fail(next);
      }
    },
    [conversation.id, fail],
  );

  const drainReactionQueue = useCallback(() => {
    const activeConversation = voiceConversationRef.current;
    while (
      reactionInFlightRef.current < REACTION_FETCH_CONCURRENCY &&
      reactionQueueRef.current.length > 0
    ) {
      const messageId = reactionQueueRef.current.shift();
      if (!messageId) continue;
      reactionInFlightRef.current += 1;
      void api
        .authenticated<{
          messageId: string;
          items?: { emoji: string; count: number; reacted: boolean }[];
        }>(
          `/conversations/${activeConversation}/messages/${messageId}/reactions`,
        )
        .then(result => {
          if (
            !mountedRef.current ||
            voiceConversationRef.current !== activeConversation
          ) {
            return;
          }
          const items = Array.isArray(result?.items) ? result.items : [];
          setReactions(previous => {
            if (items.length === 0 && !previous[messageId]?.length) {
              return previous;
            }
            return {
              ...previous,
              [messageId]: items,
            };
          });
        })
        .catch(next => {
          if (
            !mountedRef.current ||
            voiceConversationRef.current !== activeConversation
          ) {
            return;
          }
          if (next instanceof api.ApiError && next.status === 401) {
            onExpired();
          }
        })
        .finally(() => {
          reactionInFlightRef.current = Math.max(
            0,
            reactionInFlightRef.current - 1,
          );
          if (
            mountedRef.current &&
            voiceConversationRef.current === activeConversation
          ) {
            drainReactionQueue();
          }
        });
    }
  }, [onExpired]);

  const enqueueReactionLoads = useCallback(
    (candidates: api.Message[]) => {
      let added = false;
      const activeConversation = voiceConversationRef.current;
      for (const msg of candidates) {
        if (
          msg.conversationId !== activeConversation ||
          msg.deletedAt ||
          msg.type === 'call' ||
          reactionsLoadedRef.current.has(msg.id)
        ) {
          continue;
        }
        reactionsLoadedRef.current.add(msg.id);
        reactionQueueRef.current.push(msg.id);
        added = true;
      }
      if (added) drainReactionQueue();
    },
    [drainReactionQueue],
  );

  useEffect(() => {
    if (loading || messages.length === 0) return;
    enqueueReactionLoads(messages.slice(-16));
  }, [enqueueReactionLoads, loading, messages]);

  function updateTyping(value: boolean) {
    if (typingTimer.current) clearTimeout(typingTimer.current);
    if (
      socketRef.current?.isConnected() &&
      (!value || Date.now() - typingAt.current > 3000)
    ) {
      socketRef.current.emit(
        'typing:update',
        { conversationId: conversation.id, typing: value },
        () => undefined,
      );
      typingAt.current = Date.now();
    }
    if (value)
      typingTimer.current = setTimeout(() => updateTyping(false), 3500);
  }

  useEffect(() => {
    let stopped = false;
    let subscribed = false;
    let syncingThroughApi = false;
    let catchUpAfterSync = false;
    const socket = acquireChatSocket(onExpired);
    socketRef.current = socket;
    async function syncThroughApi() {
      if (stopped || syncingThroughApi) return;
      syncingThroughApi = true;
      try {
        await sync();
      } finally {
        syncingThroughApi = false;
        if (catchUpAfterSync) {
          catchUpAfterSync = false;
          void syncThroughApi();
        }
      }
    }
    function subscribe() {
      if (stopped || !socket.isConnected()) return;
      socket.emitWithTimeout(
        10000,
        'conversation:subscribe',
        { conversationId: conversation.id },
        (problem: Error | null, result?: { ok: boolean }) => {
          if (stopped || !socket.isConnected()) return;
          if (problem || !result?.ok) {
            setConnected(false);
            setRealtimeUnavailable(true);
            return;
          }
          subscribed = true;
          setConnected(true);
          setRealtimeUnavailable(false);
          if (syncingThroughApi) catchUpAfterSync = true;
          else void syncThroughApi();
        },
      );
    }
    function recover() {
      void syncThroughApi();
      if (socket.isConnected()) subscribe();
      else void socket.connect();
    }
    retryRealtimeRef.current = recover;
    setConnected(false);
    setRealtimeUnavailable(false);
    const offConnect = socket.on('connect', () => {
      subscribe();
    });
    const offDisconnect = socket.on('disconnect', () => {
      subscribed = false;
      setConnected(false);
      setRealtimeUnavailable(true);
    });
    const offConnectError = socket.on('connect_error', () => {
      subscribed = false;
      setConnected(false);
      setRealtimeUnavailable(true);
    });
    const offCreated = socket.on('message:created', (message: api.Message) => {
      if (message.conversationId === conversation.id) accept([message]);
    });
    const offUpdated = socket.on('message:updated', (message: api.Message) => {
      if (message.conversationId === conversation.id) accept([message]);
    });
    const offDeleted = socket.on('message:deleted', (message: api.Message) => {
      if (message.conversationId === conversation.id) accept([message]);
    });
    const offReactions = socket.on(
      'message:reactions',
      (event: { conversationId: string; messageId: string }) => {
        if (event.conversationId === conversation.id) {
          reactionsLoadedRef.current.add(event.messageId);
          void loadReactions(event.messageId);
        }
      },
    );
    const offCleared = socket.on(
      'conversation:history-cleared',
      (event: { conversationId: string; clearedAfterSequence: string }) => {
        if (event.conversationId === conversation.id)
          applyClearedHistory(event.clearedAfterSequence);
      },
    );
    const offDissolved = socket.on(
      'conversation:dissolved',
      (event: { conversationId: string }) => {
        if (event.conversationId === conversation.id) onBack();
      },
    );
    const offGame = socket.on(
      'game:updated',
      (result?: { game?: CaroSession }) => {
        if (!result?.game || result.game.conversationId !== conversation.id)
          return;
        receivedGameUpdate.current = true;
        setCurrentGame(result.game);
        if (
          result.game.status === 'invited' &&
          result.game.oUserId === user.id
        ) {
          setGameOpen(true);
        }
      },
    );
    const offTyping = socket.on(
      'typing:update',
      (event: {
        conversationId: string;
        userId: string;
        typing: boolean;
        expiresAt: string;
      }) => {
        if (
          event.conversationId === conversation.id &&
          event.userId !== user.id
        )
          setTyping(previous => {
            if (!event.typing) {
              if (!(event.userId in previous)) return previous;
              const next = { ...previous };
              delete next[event.userId];
              return next;
            }
            return {
              ...previous,
              [event.userId]: Date.parse(event.expiresAt),
            };
          });
      },
    );
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') recover();
    });
    const fallback = setInterval(() => {
      if (!subscribed && AppState.currentState === 'active') recover();
    }, 5000);
    void syncThroughApi();
    if (socket.isConnected()) subscribe();
    return () => {
      stopped = true;
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (socket.isConnected()) {
        socket.emit(
          'typing:update',
          { conversationId: conversation.id, typing: false },
          () => undefined,
        );
        socket.emit(
          'conversation:unsubscribe',
          { conversationId: conversation.id },
          () => undefined,
        );
      }
      clearInterval(fallback);
      retryRealtimeRef.current = undefined;
      subscription.remove();
      offConnect();
      offDisconnect();
      offConnectError();
      offCreated();
      offUpdated();
      offDeleted();
      offReactions();
      offCleared();
      offDissolved();
      offGame();
      offTyping();
      socket.release();
      socketRef.current = undefined;
    };
  }, [
    accept,
    applyClearedHistory,
    conversation.id,
    loadReactions,
    onBack,
    onExpired,
    sync,
    user.id,
  ]);

  const hasTyping = Object.keys(typing).length > 0;
  useEffect(() => {
    if (!hasTyping) return;
    const typingExpiry = setInterval(() => {
      const now = Date.now();
      setTyping(previous =>
        Object.values(previous).some(expiry => expiry > 0 && expiry <= now)
          ? Object.fromEntries(
              Object.entries(previous).filter(([, expiry]) => expiry > now),
            )
          : previous,
      );
    }, 1000);
    return () => clearInterval(typingExpiry);
  }, [hasTyping]);

  useEffect(
    () => () => {
      const pendingPath = recordingPathRef.current;
      recordingPathRef.current = undefined;
      void Sound.stopRecorder()
        .then(stoppedPath => {
          void unlinkLocalFile(stoppedPath);
          if (pendingPath && pendingPath !== stoppedPath) {
            void unlinkLocalFile(pendingPath);
          }
        })
        .catch(() => {
          void unlinkLocalFile(pendingPath);
        });
      Sound.stopPlayer().catch(() => undefined);
      Sound.removeRecordBackListener();
      Sound.removePlayBackListener();
      Sound.removePlaybackEndListener();
    },
    [],
  );

  const trackVisibleMessages = useReadReceipts(
    conversation.id,
    user.id,
    visibleChat &&
      !!verifiedHistory.current &&
      !infoOpen &&
      !gameOpen &&
      !calls.busy,
    fail,
  );
  const trackVisibleMessagesRef = useRef(trackVisibleMessages);
  trackVisibleMessagesRef.current = trackVisibleMessages;
  const enqueueReactionLoadsRef = useRef(enqueueReactionLoads);
  enqueueReactionLoadsRef.current = enqueueReactionLoads;
  const handleViewableItemsChanged = useCallback(
    (info: { viewableItems: { item: api.Message; isViewable: boolean }[] }) => {
      trackVisibleMessagesRef.current(info);
      const viewable = info.viewableItems
        .filter(token => token.isViewable && token.item)
        .map(token => token.item);
      if (viewable.length > 0) {
        enqueueReactionLoadsRef.current(viewable);
      }
    },
    [],
  );

  async function send(rawText: string) {
    const text = rawText.trim();
    if (sending || !text) return false;
    setSending(true);
    setError('');
    try {
      if (editing) {
        const result = await api.authenticated<{ message: api.Message }>(
          `/conversations/${conversation.id}/messages/${editing.id}`,
          { body: text, expectedEditedAt: editing.editedAt ?? null },
          'PATCH',
        );
        accept([result.message]);
        setEditing(undefined);
        updateTyping(false);
        return true;
      }
      const original = replyTo
        ? (messagesRef.current.find(item => item.id === replyTo.id) ?? replyTo)
        : undefined;
      if (text.length > 10000) {
        setError('Tin nhắn tối đa 10.000 ký tự.');
        return false;
      }
      const result = await api.authenticated<{ message: api.Message }>(
        `/conversations/${conversation.id}/messages`,
        {
          clientMessageId: clientMessageId(),
          type: 'text',
          body: text,
          ...(original ? { replyToMessageId: original.id } : {}),
        },
      );
      accept([result.message]);
      setReplyTo(undefined);
      if (pendingRequest?.direction === 'incoming') setPendingRequest(null);
      updateTyping(false);
      return true;
    } catch (next) {
      fail(next);
      return false;
    } finally {
      setSending(false);
    }
  }

  async function sendFile(
    file: api.LocalUpload,
    type: 'image' | 'file' | 'voice',
    durationSeconds?: number,
  ) {
    if (sending) return;
    setSending(true);
    setError('');
    try {
      const result = await api.uploadChatFile(
        conversation.id,
        clientMessageId(),
        file,
        type,
        durationSeconds,
      );
      accept([result.message]);
    } catch (next) {
      fail(next);
    } finally {
      setSending(false);
    }
  }

  async function chooseImage() {
    const result = await launchImageLibrary({
      mediaType: 'photo',
      selectionLimit: 1,
      ...(isCloud && maxFileMb > 20
        ? {}
        : { maxWidth: 2048, maxHeight: 2048, quality: 0.8 as const }),
      assetRepresentationMode: 'compatible',
    });
    if (result.didCancel) return;
    if (result.errorCode) throw new Error(result.errorMessage);
    const image = result.assets?.[0];
    if (!image?.uri) throw new Error('Không thể đọc ảnh đã chọn.');
    if (image.fileSize === 0) {
      setError('Không thể gửi tệp rỗng.');
      return;
    }
    if (image.fileSize && image.fileSize > maxFileMb * 1024 * 1024) {
      setError(`Ảnh vượt quá giới hạn ${maxFileMb} MB.`);
      return;
    }
    let name = image.fileName ?? `image-${Date.now()}.jpg`;
    let mimeType = api.normalizeUploadMimeType(image.type ?? 'image/jpeg');
    const isHeic =
      mimeType === 'image/heic' ||
      mimeType === 'image/heif' ||
      /\.(heic|heif)$/i.test(name);
    if (isHeic || mimeType === 'application/octet-stream') {
      const sniffed = await sniffLocalImageMime(image.uri);
      if (sniffed) {
        mimeType = sniffed;
        if (/\.(heic|heif)$/i.test(name)) {
          const ext =
            sniffed === 'image/png'
              ? '.png'
              : sniffed === 'image/webp'
                ? '.webp'
                : '.jpg';
          name = name.replace(/\.(heic|heif)$/i, ext);
        }
      } else if (isHeic) {
        setError(
          'Ảnh định dạng HEIC/HEIF chưa thể chuyển đổi sang JPEG trên thiết bị này. Hãy thử ảnh PNG, JPEG hoặc WebP.',
        );
        return;
      }
    }
    const serverImageSupported =
      /^image\/(png|jpe?g|webp)$/.test(mimeType) ||
      (mimeType === 'application/octet-stream' &&
        /\.(png|jpe?g|jfif|webp)$/i.test(name));
    await sendFile(
      {
        uri: image.uri,
        name,
        mimeType,
      },
      serverImageSupported ? 'image' : 'file',
    );
  }

  async function chooseFile() {
    let tempCopyPath: string | undefined;
    try {
      const [file] = await pickDocument({ mode: 'import' });
      if (file.size === 0) {
        setError('Không thể gửi tệp rỗng.');
        return;
      }
      if (file.size !== null && file.size > maxFileMb * 1024 * 1024) {
        setError(`Tệp vượt quá giới hạn ${maxFileMb} MB.`);
        return;
      }
      const displayName = file.name ?? `file-${Date.now()}`;
      let uploadUri = file.uri;
      if (file.uri.startsWith('content://')) {
        const ext = /(\.[a-z0-9]{1,16})$/i.exec(displayName)?.[1] ?? '';
        const copyName = `upload-${Date.now()}${ext}`;
        const [copied] = await keepLocalCopy({
          files: [{ uri: file.uri, fileName: copyName }],
          destination: 'cachesDirectory',
        }).catch(() => []);
        if (copied?.status === 'success' && copied.localUri) {
          uploadUri = copied.localUri;
          tempCopyPath = copied.localUri.replace(/^file:\/\//, '');
        }
      }
      await sendFile(
        {
          uri: uploadUri,
          name: displayName,
          mimeType: file.type ?? 'application/octet-stream',
        },
        'file',
      );
    } catch (next) {
      if (
        isDocumentError(next) &&
        next.code === documentErrorCodes.OPERATION_CANCELED
      )
        return;
      throw next;
    } finally {
      if (tempCopyPath) {
        let decodedPath = tempCopyPath;
        try {
          decodedPath = decodeURIComponent(tempCopyPath);
        } catch {
          /* Keep original path if not percent-encoded. */
        }
        await ReactNativeBlobUtil.fs.unlink(decodedPath).catch(() => undefined);
      }
    }
  }

  async function shareLocation() {
    const permission = await requestLocationPermission();
    if (!permission.granted) {
      setError('Bạn cần cho phép truy cập vị trí để chia sẻ vị trí hiện tại.');
      return;
    }
    setSending(true);
    setError('');
    try {
      const location = await currentPosition(permission.precise);
      Alert.alert(
        'Chia sẻ vị trí hiện tại?',
        `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`,
        [
          { text: 'Hủy', style: 'cancel' },
          {
            text: 'Chia sẻ',
            onPress: () =>
              void api
                .authenticated<{ message: api.Message }>(
                  `/conversations/${conversation.id}/messages`,
                  {
                    clientMessageId: clientMessageId(),
                    type: 'location',
                    location: {
                      latitude: location.latitude,
                      longitude: location.longitude,
                    },
                  },
                )
                .then(result => accept([result.message]))
                .catch(fail),
          },
        ],
      );
    } catch {
      setError('Không thể lấy vị trí hiện tại. Hãy bật định vị và thử lại.');
    } finally {
      setSending(false);
    }
  }

  async function startRecording() {
    if (!(await requestMicrophonePermission())) {
      setError('Bạn cần cho phép dùng micro để gửi tin nhắn thoại.');
      return;
    }
    await Sound.stopPlayer().catch(() => undefined);
    Sound.removePlayBackListener();
    Sound.removePlaybackEndListener();
    setPlayingMessage(undefined);
    recordingMsRef.current = 0;
    recordingStartRef.current = 0;
    const cacheDir = ReactNativeBlobUtil.fs?.dirs?.CacheDir;
    const targetPath = cacheDir
      ? `${cacheDir}/voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.m4a`
      : undefined;
    recordingPathRef.current = targetPath;
    Sound.addRecordBackListener(event => {
      recordingMsRef.current = event.currentPosition;
      setRecordingMs(event.currentPosition);
    });
    try {
      const startedPath = await Sound.startRecorder(targetPath);
      if (startedPath) {
        recordingPathRef.current = startedPath;
      }
      recordingStartRef.current = Date.now();
      setRecordingMs(0);
      setRecording(true);
    } catch (next) {
      Sound.removeRecordBackListener();
      await Sound.stopRecorder().catch(() => undefined);
      const failedPath = recordingPathRef.current;
      recordingPathRef.current = undefined;
      recordingMsRef.current = 0;
      recordingStartRef.current = 0;
      setRecordingMs(0);
      setRecording(false);
      void unlinkLocalFile(failedPath);
      throw next;
    }
  }

  async function finishRecording(sendRecording: boolean) {
    if (!recording) return;
    setRecording(false);
    Sound.removeRecordBackListener();
    const elapsedMs = Math.max(
      recordingMsRef.current,
      recordingStartRef.current ? Date.now() - recordingStartRef.current : 0,
    );
    const trackedPath = recordingPathRef.current;
    recordingPathRef.current = undefined;
    let stoppedPath: string | undefined;
    try {
      stoppedPath = await Sound.stopRecorder();
      const uploadPath = stoppedPath || trackedPath;
      if (!sendRecording || !uploadPath) {
        return;
      }
      if (elapsedMs < 500) {
        setError('Tin nhắn thoại quá ngắn. Hãy ghi âm lâu hơn một chút.');
        return;
      }
      await sendFile(
        {
          uri: uploadPath,
          name: `voice-${Date.now()}.m4a`,
          mimeType: 'audio/mp4',
        },
        'voice',
        Math.max(1, Math.round(elapsedMs / 1000)),
      );
    } catch (next) {
      fail(next);
    } finally {
      recordingMsRef.current = 0;
      recordingStartRef.current = 0;
      setRecordingMs(0);
      if (stoppedPath) {
        await unlinkLocalFile(stoppedPath);
      }
      if (trackedPath && trackedPath !== stoppedPath) {
        await unlinkLocalFile(trackedPath);
      }
    }
  }

  useEffect(() => {
    const term = searchQuery.trim();
    if (!term) {
      setSearchedHits([]);
      setSearchingServer(false);
      return;
    }
    let cancelled = false;
    setSearchingServer(true);
    const timer = setTimeout(() => {
      void api
        .authenticated<{
          items: Pick<
            api.Message,
            | 'id'
            | 'conversationId'
            | 'senderId'
            | 'body'
            | 'createdAt'
            | 'sequence'
          >[];
        }>(
          `/messages/search?conversationId=${encodeURIComponent(conversation.id)}&query=${encodeURIComponent(term)}&limit=30`,
        )
        .then(res => {
          if (cancelled) return;
          setSearchedHits(
            res.items.map(hit => ({
              id: hit.id,
              conversationId: hit.conversationId,
              senderId: hit.senderId,
              clientMessageId: hit.id,
              sequence: hit.sequence,
              type: 'text',
              body: hit.body,
              createdAt: hit.createdAt,
              editedAt: null,
              deletedAt: null,
            })),
          );
        })
        .catch(() => {
          if (!cancelled) setSearchedHits([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingServer(false);
        });
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [conversation.id, searchQuery]);

  function showMediaMenu() {
    if (sending || recording) return;
    setMediaSheetOpen(true);
  }

  async function downloadMedia(
    message: api.Message,
    force = false,
  ): Promise<string | undefined> {
    const activeConversation = conversation.id;
    if (!force) {
      const cached =
        mediaPathsRef.current[message.id] ?? history.getMediaPath(message.id);
      if (cached) {
        if (
          !mediaPathsRef.current[message.id] &&
          mountedRef.current &&
          voiceConversationRef.current === activeConversation
        ) {
          mediaPathsRef.current = {
            ...mediaPathsRef.current,
            [message.id]: cached,
          };
          setMediaPaths(mediaPathsRef.current);
        }
        return cached;
      }
    }
    const existing = inFlightDownloadsRef.current.get(message.id);
    if (existing) {
      return existing;
    }
    if (
      mountedRef.current &&
      voiceConversationRef.current === activeConversation
    ) {
      setMediaLoading(previous => ({ ...previous, [message.id]: true }));
    }
    const task = (async () => {
      try {
        const path = await api.downloadChatFile(
          activeConversation,
          message.id,
          message.content?.fileName,
        );
        history.setMediaPath(message.id, path, activeConversation);
        if (
          mountedRef.current &&
          voiceConversationRef.current === activeConversation
        ) {
          mediaPathsRef.current = {
            ...mediaPathsRef.current,
            [message.id]: path,
          };
          setMediaPaths(mediaPathsRef.current);
        }
        return path;
      } catch (next) {
        if (
          mountedRef.current &&
          voiceConversationRef.current === activeConversation
        ) {
          fail(next);
        } else if (next instanceof api.ApiError && next.status === 401) {
          onExpired();
        }
        return undefined;
      } finally {
        inFlightDownloadsRef.current.delete(message.id);
        if (
          mountedRef.current &&
          voiceConversationRef.current === activeConversation
        ) {
          setMediaLoading(previous => ({ ...previous, [message.id]: false }));
        }
      }
    })();
    inFlightDownloadsRef.current.set(message.id, task);
    return task;
  }

  async function recoverStaleMedia(
    message: api.Message,
  ): Promise<string | undefined> {
    history.deleteMediaPath(message.id);
    if (mediaPathsRef.current[message.id]) {
      const next = { ...mediaPathsRef.current };
      delete next[message.id];
      mediaPathsRef.current = next;
      if (mountedRef.current) {
        setMediaPaths(next);
      }
    }
    if (mediaRecoveryAttemptedRef.current.has(message.id)) {
      return undefined;
    }
    mediaRecoveryAttemptedRef.current.add(message.id);
    return downloadMedia(message, true);
  }

  async function openMedia(message: api.Message) {
    const activeConversation = conversation.id;
    let path: string | undefined = mediaPathsRef.current[message.id];
    if (!path) {
      path = await downloadMedia(message);
    } else if (typeof ReactNativeBlobUtil.fs?.exists === 'function') {
      const exists = await ReactNativeBlobUtil.fs
        .exists(path.replace(/^file:\/\//, ''))
        .catch(() => true);
      if (!exists) {
        path = await recoverStaleMedia(message);
      }
    }
    if (
      !path ||
      !mountedRef.current ||
      voiceConversationRef.current !== activeConversation
    ) {
      return;
    }
    try {
      if (Platform.OS === 'android')
        await ReactNativeBlobUtil.android.actionViewIntent(
          path,
          resolveAndroidMimeType(
            message.content?.mimeType,
            message.content?.fileName,
            path,
          ),
        );
      else await ReactNativeBlobUtil.ios.openDocument(path);
    } catch {
      if (mountedRef.current) {
        setError('Thiết bị chưa có ứng dụng phù hợp để mở tệp này.');
      }
    }
  }

  async function playVoice(message: api.Message) {
    const activeConversation = conversation.id;
    if (playingMessage === message.id) {
      await Sound.stopPlayer();
      Sound.removePlayBackListener();
      Sound.removePlaybackEndListener();
      if (mountedRef.current) setPlayingMessage(undefined);
      return;
    }
    let path: string | undefined = mediaPathsRef.current[message.id];
    if (!path) {
      path = await downloadMedia(message);
    } else if (typeof ReactNativeBlobUtil.fs?.exists === 'function') {
      const exists = await ReactNativeBlobUtil.fs
        .exists(path.replace(/^file:\/\//, ''))
        .catch(() => true);
      if (!exists) {
        path = await recoverStaleMedia(message);
      }
    }
    if (
      !path ||
      !mountedRef.current ||
      voiceConversationRef.current !== activeConversation
    ) {
      return;
    }
    await Sound.stopPlayer().catch(() => undefined);
    Sound.removePlayBackListener();
    Sound.removePlaybackEndListener();
    Sound.addPlaybackEndListener(() => {
      Sound.removePlayBackListener();
      Sound.removePlaybackEndListener();
      if (mountedRef.current) setPlayingMessage(undefined);
    });
    await Sound.startPlayer(path);
    if (mountedRef.current) setPlayingMessage(message.id);
  }

  const memberMap = useMemo(() => {
    const map = new Map<
      string,
      { id: string; user: Peer; role: 'owner' | 'admin' | 'member' }
    >();
    for (const member of members) {
      map.set(member.user.id, member);
    }
    return map;
  }, [members]);

  const pinIdSet = useMemo(() => new Set(pins.map(p => p.id)), [pins]);

  const messageMap = useMemo(() => {
    const map = new Map<string, api.Message>();
    for (const msg of messages) {
      map.set(msg.id, msg);
    }
    return map;
  }, [messages]);

  function memberName(id: string) {
    if (id === user.id) return 'Bạn';
    const found = memberMap.get(id);
    if (found && (nicknames[found.id] || nicknames[id])) {
      return nicknames[found.id] ?? nicknames[id]!;
    }
    if (nicknames[id]) return nicknames[id]!;
    return (
      found?.user.displayName ?? conversation.peer?.displayName ?? 'Thành viên'
    );
  }

  function messageLabel(message: api.Message) {
    if (message.deletedAt) return 'Tin nhắn đã được thu hồi';
    const extracted = extractMessageReply(message).body;
    if (extracted) return extracted;
    if (message.type === 'location') return '📍 Vị trí được chia sẻ';
    if (message.type === 'voice') return '🎤 Tin nhắn thoại';
    if (message.type === 'image') return '🖼 Ảnh';
    return `📎 ${message.content?.fileName ?? 'Tệp đính kèm'}`;
  }

  const jumpToMessage = useCallback(
    async (
      messageId: string,
      notFoundText = 'Không tìm thấy tin nhắn gốc.',
    ) => {
      setError('');
      setSearchOpen(false);
      setSearchQuery('');
      try {
        let cursor = olderRef.current;
        while (
          !messagesRef.current.some(item => item.id === messageId) &&
          cursor
        ) {
          const page = await api.authenticated<api.Page<api.Message>>(
            `/conversations/${conversation.id}/messages?direction=backward&limit=50&cursor=${cursor}`,
          );
          if (!mountedRef.current) return;
          accept(page.items);
          updateOlder(page.nextCursor);
          if (page.nextCursor === cursor) break;
          cursor = page.nextCursor;
        }
        if (!mountedRef.current) return;
        const index = messagesRef.current.findIndex(
          item => item.id === messageId,
        );
        if (index < 0) {
          setError(notFoundText);
          return;
        }
        const invertedIndex = messagesRef.current.length - 1 - index;
        setHighlightedMessageId(messageId);
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = setTimeout(() => {
          setHighlightedMessageId(current =>
            current === messageId ? undefined : current,
          );
        }, 2500);
        setTimeout(() => {
          if (!mountedRef.current) return;
          try {
            messageList.current?.scrollToIndex({
              index: invertedIndex,
              animated: true,
              viewPosition: 0.5,
            });
          } catch {
            /* Fallback handled by onScrollToIndexFailed. */
          }
        }, 60);
      } catch (next) {
        fail(next);
      }
    },
    [accept, conversation.id, fail, updateOlder],
  );

  useEffect(() => {
    if (
      !jumpTarget ||
      jumpTarget.conversationId !== conversation.id ||
      loading ||
      handledJumpTokenRef.current === jumpTarget.token
    )
      return;
    handledJumpTokenRef.current = jumpTarget.token;
    void jumpToMessage(jumpTarget.messageId);
  }, [conversation.id, jumpTarget, jumpToMessage, loading]);

  const scheduleFocus = useCallback(
    (targetRef: React.RefObject<TextInputInstance | null>) => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
      focusTimer.current = setTimeout(() => {
        targetRef.current?.focus();
      }, 60);
    },
    [],
  );

  const focusComposer = useCallback(() => {
    composerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!visibleChat) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (reportTarget) {
        setReportTarget(undefined);
        return true;
      }
      if (aiModal) {
        setAiModal(undefined);
        return true;
      }
      if (quickRepliesOpen) {
        setQuickRepliesOpen(false);
        return true;
      }
      if (actionTarget) {
        setActionTarget(undefined);
        return true;
      }
      if (mediaSheetOpen) {
        setMediaSheetOpen(false);
        return true;
      }
      if (headerMenuOpen) {
        setHeaderMenuOpen(false);
        return true;
      }
      if (gameOpen) {
        setGameOpen(false);
        return true;
      }
      if (infoOpen) {
        setInfoOpen(false);
        return true;
      }
      if (searchOpen) {
        setSearchOpen(false);
        setSearchQuery('');
        return true;
      }
      if (composerRef.current?.closeEmoji() || emojiOpen) {
        setEmojiOpen(false);
        return true;
      }
      if (bubble) {
        onBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [
    actionTarget,
    aiModal,
    bubble,
    onBack,
    visibleChat,
    emojiOpen,
    gameOpen,
    headerMenuOpen,
    infoOpen,
    mediaSheetOpen,
    quickRepliesOpen,
    reportTarget,
    searchOpen,
  ]);

  useEffect(() => {
    return () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    };
  }, []);

  const startReply = useCallback(
    (message: api.Message) => {
      if (message.deletedAt || message.type === 'call') return;
      setReplyTo(message);
      setEditing(undefined);
      setActionTarget(undefined);
      focusComposer();
    },
    [focusComposer],
  );

  async function saveCloudItem(message: api.Message) {
    if (savingCloudItem.current) return;
    savingCloudItem.current = true;
    setActionTarget(undefined);
    try {
      await saveToCloud(api.authenticated, message, clientMessageId());
      if (mountedRef.current)
        Alert.alert('PingPong Cloud', 'Đã lưu vào kho riêng của bạn.');
    } catch (e) {
      fail(e);
    } finally {
      savingCloudItem.current = false;
    }
  }

  function showActions(message: api.Message) {
    if (message.deletedAt || message.type === 'call') return;
    triggerTouchHaptic(10);
    setActionTarget(message);
    void loadReactions(message.id);
  }

  async function react(messageId: string, emoji: string) {
    try {
      const existing = reactions[messageId]?.find(item => item.reacted);
      const result = await api.authenticated<{
        messageId: string;
        items: { emoji: string; count: number; reacted: boolean }[];
      }>(
        `/conversations/${conversation.id}/messages/${messageId}/reaction`,
        existing?.emoji === emoji ? undefined : { emoji },
        existing?.emoji === emoji ? 'DELETE' : 'PUT',
      );
      setReactions(previous => ({ ...previous, [messageId]: result.items }));
      setActionTarget(undefined);
    } catch (next) {
      fail(next);
    }
  }

  async function transcribeVoice(
    target: api.Message,
    options?: api.AiTranscribeOptions,
  ) {
    if (target.type !== 'voice' || target.deletedAt) return;
    if (voicePendingRef.current.has(target.id)) return;
    voicePendingRef.current.add(target.id);
    const activeConversation = conversation.id;
    setVoiceTranscripts(previous => ({
      ...previous,
      [target.id]: {
        ...previous[target.id],
        loading: true,
        error: undefined,
      },
    }));
    try {
      const response = await api.transcribeVoiceMessage(
        activeConversation,
        target.id,
        options,
      );
      if (
        !mountedRef.current ||
        voiceConversationRef.current !== activeConversation
      ) {
        return;
      }
      const nextResult = response.result;
      setVoiceTranscripts(previous => {
        const prior = previous[target.id];
        return {
          ...previous,
          [target.id]: {
            loading: false,
            transcript: nextResult.transcript,
            language: nextResult.language,
            translation: nextResult.translation || prior?.translation,
            translatedLanguage: nextResult.translation
              ? options?.translateTo === 'en'
                ? 'en'
                : 'vi'
              : prior?.translatedLanguage,
            replies: nextResult.replies.length
              ? nextResult.replies
              : prior?.replies,
            error: undefined,
          },
        };
      });
    } catch (next) {
      if (
        !mountedRef.current ||
        voiceConversationRef.current !== activeConversation
      ) {
        return;
      }
      if (next instanceof api.ApiError && next.status === 401) {
        onExpired();
        return;
      }
      setVoiceTranscripts(previous => ({
        ...previous,
        [target.id]: {
          ...previous[target.id],
          loading: false,
          error: api.errorMessage(next),
        },
      }));
    } finally {
      voicePendingRef.current.delete(target.id);
    }
  }

  const normalizedSearch = searchQuery.trim().toLocaleLowerCase('vi');
  const displayedMessages = useMemo(
    () =>
      normalizedSearch
        ? mergeMessages(
            messages.filter(item =>
              (item.body ?? '')
                .toLocaleLowerCase('vi')
                .includes(normalizedSearch),
            ),
            searchedHits,
          )
        : messages,
    [messages, normalizedSearch, searchedHits],
  );
  const invertedMessages = useMemo(
    () => [...displayedMessages].reverse(),
    [displayedMessages],
  );

  const THEME_BG: Record<string, string> = {
    default: '#faf7f0',
    ocean: '#edf6fa',
    mint: '#eef7f2',
    sunset: '#fdf2e9',
    rose: '#fcf0f4',
    sand: '#f5ede0',
    amber: '#f6e4c6',
    jade: '#dcefe7',
    midnight: '#1f2b40',
  };
  const timelineBg = THEME_BG[background] ?? '#faf7f0';
  const isDarkTheme = background === 'midnight';
  const headerIconColor = isDarkTheme ? '#fdba74' : '#b75020';
  const lastOwnMessageId = [...messages]
    .reverse()
    .find(m => m.senderId === user.id && m.type !== 'call' && !m.deletedAt)?.id;
  const peerPresence =
    conversation.type === 'direct' && conversation.peer?.id
      ? presence?.[conversation.peer.id]
      : undefined;
  const peerOnline = Boolean(peerPresence?.online);
  const showPresenceDot =
    !realtimeUnavailable && conversation.type === 'direct' && !!peerPresence;
  const headerStatusText = realtimeUnavailable
    ? 'Đang đồng bộ qua API'
    : conversation.type === 'group'
      ? members.length > 0
        ? `${members.length} thành viên`
        : 'Nhóm trò chuyện'
      : peerPresence
        ? presenceLabel(peerPresence)
        : !connected
          ? 'Đang kết nối…'
          : 'Nhấn để xem thông tin';

  return (
    <View style={[styles.page, isDarkTheme && styles.darkPage]}>
      {/* App offsets this page by the top inset. Keyboard coordinates are screen-relative. */}
      <KeyboardAvoidingView
        accessibilityElementsHidden={infoOpen}
        behavior="padding"
        keyboardVerticalOffset={insets.top}
        enabled={!infoOpen}
        importantForAccessibility={infoOpen ? 'no-hide-descendants' : 'auto'}
        style={[
          styles.page,
          isDarkTheme && styles.darkPage,
          infoOpen && styles.chatHidden,
        ]}
      >
        <View style={[styles.chatHeader, isDarkTheme && styles.darkHeader]}>
          <Pressable
            accessibilityLabel={
              bubble ? 'Đóng bong bóng chat' : 'Quay lại danh sách tin nhắn'
            }
            accessibilityRole="button"
            hitSlop={8}
            onPress={onBack}
            style={({ pressed }) => [
              styles.backButton,
              pressed &&
                (isDarkTheme
                  ? styles.darkButtonActive
                  : styles.infoButtonActive),
            ]}
          >
            <UiGlyph
              name={bubble ? 'close' : 'back'}
              color={headerIconColor}
              size={18}
            />
          </Pressable>
          {isCloud ? (
            <CloudAvatar size={34} />
          ) : (
            <Avatar
              peer={{
                id: conversation.peer?.id ?? conversation.id,
                displayName: title,
                avatarUrl: conversation.peer?.avatarUrl,
              }}
              size={34}
            />
          )}
          <Pressable
            accessibilityRole="button"
            onPress={openDetails}
            style={styles.chatTitleBox}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.headerTitle,
                isDarkTheme && styles.darkPrimaryText,
              ]}
            >
              {title}
            </Text>
            <View style={styles.connectionRow}>
              {showPresenceDot && (
                <View
                  style={[
                    styles.statusDot,
                    peerOnline && styles.statusDotOnline,
                  ]}
                />
              )}
              <Text
                numberOfLines={1}
                style={[
                  styles.connection,
                  isDarkTheme && styles.darkMutedText,
                  showPresenceDot &&
                    peerOnline &&
                    (isDarkTheme
                      ? styles.darkOnlineText
                      : styles.connectionOnline),
                ]}
              >
                {isCloud ? <CloudMeter usage={cloudUsage} /> : headerStatusText}
              </Text>
            </View>
          </Pressable>
          <View style={styles.chatActionGroup}>
            {!isCloud &&
              !bubble &&
              (['audio', 'video'] as const).map(type => (
                <Pressable
                  key={type}
                  accessibilityRole="button"
                  accessibilityLabel={
                    type === 'audio' ? 'Gọi thoại' : 'Gọi video'
                  }
                  disabled={calls.busy || recording}
                  onPress={() => calls.start(conversation, type)}
                  style={({ pressed }) => [
                    styles.infoButton,
                    pressed &&
                      (isDarkTheme
                        ? styles.darkButtonActive
                        : styles.infoButtonActive),
                    (calls.busy || recording) && styles.disabled,
                  ]}
                >
                  <UiGlyph
                    name={type === 'audio' ? 'phone' : 'video'}
                    color={headerIconColor}
                    size={18}
                  />
                </Pressable>
              ))}
            <Pressable
              accessibilityLabel="Thêm tiện ích cuộc trò chuyện"
              accessibilityRole="button"
              accessibilityState={{ expanded: headerMenuOpen }}
              onPress={() => setHeaderMenuOpen(true)}
              style={({ pressed }) => [
                styles.infoButton,
                (searchOpen || pressed) &&
                  (isDarkTheme
                    ? styles.darkButtonActive
                    : styles.infoButtonActive),
              ]}
            >
              <UiGlyph name="more" color={headerIconColor} size={18} />
            </Pressable>
          </View>
        </View>
        {searchOpen && (
          <View
            style={[styles.chatSearchBar, isDarkTheme && styles.darkSearchBar]}
          >
            <Text
              style={[styles.searchIcon, isDarkTheme && styles.darkMutedText]}
            >
              ⌕
            </Text>
            <TextInput
              ref={searchInputRef}
              accessibilityLabel="Tìm tin nhắn trong cuộc trò chuyện"
              autoFocus
              onChangeText={setSearchQuery}
              placeholder="Tìm tin nhắn trong cuộc trò chuyện…"
              placeholderTextColor={isDarkTheme ? '#94a3b8' : '#8c7662'}
              style={[
                styles.searchInput,
                isDarkTheme && styles.darkPrimaryText,
              ]}
              value={searchQuery}
            />
            {searchingServer && (
              <ActivityIndicator color={headerIconColor} size="small" />
            )}
            <Pressable
              accessibilityLabel="Đóng tìm kiếm"
              onPress={() => {
                setSearchOpen(false);
                setSearchQuery('');
              }}
              style={styles.contextClose}
            >
              <Text
                style={[
                  styles.contextCloseText,
                  isDarkTheme && styles.darkSecondaryText,
                ]}
              >
                ×
              </Text>
            </Pressable>
          </View>
        )}
        {!!error && (
          <View
            style={[styles.chatNotice, isDarkTheme && styles.darkTypingNote]}
          >
            <InlineNotice message={error} onRetry={() => void sync()} />
          </View>
        )}
        {!error && realtimeUnavailable && (
          <View
            style={[styles.chatNotice, isDarkTheme && styles.darkTypingNote]}
          >
            <InlineNotice
              message="Không thể kết nối realtime; ứng dụng đang đồng bộ qua API."
              onRetry={() => retryRealtimeRef.current?.()}
            />
          </View>
        )}
        {!normalizedSearch && pins.length > 0 && (
          <Pressable
            onPress={() => void jumpToMessage(pins[0]!.id)}
            style={[styles.pinnedBanner, isDarkTheme && styles.darkBannerCard]}
          >
            <UiGlyph name="pin" color={headerIconColor} size={16} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                style={[
                  styles.pinnedBannerKicker,
                  isDarkTheme && styles.darkAccentText,
                ]}
              >
                📌 Tin nhắn đã ghim ({pins.length})
              </Text>
              <Text
                numberOfLines={1}
                style={[
                  styles.pinnedBannerBody,
                  isDarkTheme && styles.darkPrimaryText,
                ]}
              >
                {messageLabel(pins[0]!)}
              </Text>
            </View>
            <Pressable
              hitSlop={8}
              onPress={() => void togglePinMessage(pins[0]!)}
              style={{ paddingHorizontal: 6, paddingVertical: 4 }}
            >
              <Text
                style={{
                  color: isDarkTheme ? '#cbd5e1' : '#8d7866',
                  fontSize: 12,
                  fontWeight: '700',
                }}
              >
                Bỏ ghim
              </Text>
            </Pressable>
          </Pressable>
        )}
        {!gameOpen &&
          currentGame &&
          (currentGame.status === 'invited' ||
            currentGame.status === 'active') && (
            <View
              style={[
                styles.gameLiveBanner,
                isDarkTheme && styles.darkBannerCard,
              ]}
            >
              <View style={styles.gameLiveDot} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.gameLiveTitle,
                    isDarkTheme && styles.darkPrimaryText,
                  ]}
                >
                  {GAME_INFO[currentGame.gameType]?.name ?? 'Trò chơi'}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.gameLiveSubtitle,
                    isDarkTheme && styles.darkSecondaryText,
                  ]}
                >
                  {currentGame.status === 'invited'
                    ? GAME_INFO[currentGame.gameType]?.groupOnly
                      ? currentGame.xUserId === user.id
                        ? 'Đang chờ thành viên nhóm tham gia…'
                        : `${memberName(currentGame.xUserId)} vừa mở phòng chơi nhóm!`
                      : currentGame.oUserId === user.id
                        ? `${memberName(currentGame.xUserId)} đang mời bạn vào bàn`
                        : `Đang chờ ${memberName(currentGame.oUserId)} tham gia…`
                    : (currentGame.xUserId === user.id ? 'X' : 'O') ===
                        currentGame.turn
                      ? 'Đến lượt của bạn đi!'
                      : `Lượt của ${memberName(
                          currentGame.xUserId === user.id
                            ? currentGame.oUserId
                            : currentGame.xUserId,
                        )}`}
                </Text>
              </View>
              <Pressable
                onPress={() => setGameOpen(true)}
                style={styles.gameLiveBtn}
              >
                <Text style={styles.gameLiveBtnText}>
                  {currentGame.status === 'invited' &&
                  currentGame.xUserId !== user.id
                    ? 'Tham gia'
                    : 'Mở bàn'}
                </Text>
              </Pressable>
            </View>
          )}
        {loading ? (
          <Centered label="Đang tải tin nhắn…" />
        ) : displayedMessages.length === 0 ? (
          <View style={{ flex: 1, backgroundColor: timelineBg }}>
            <View style={styles.emptyChat}>
              <View
                style={[
                  styles.emptySymbol,
                  isDarkTheme && styles.darkEmptySymbol,
                ]}
              >
                <Text
                  style={[
                    styles.emptySymbolText,
                    isDarkTheme && styles.darkAccentText,
                  ]}
                >
                  {normalizedSearch ? '⌕' : 'P'}
                </Text>
              </View>
              <Text
                style={[
                  styles.emptyTitle,
                  isDarkTheme && styles.darkPrimaryText,
                ]}
              >
                {normalizedSearch
                  ? 'Không tìm thấy tin nhắn'
                  : 'Bắt đầu trò chuyện'}
              </Text>
              <Text
                style={[styles.empty, isDarkTheme && styles.darkSecondaryText]}
              >
                {normalizedSearch
                  ? 'Thử nhập từ khóa khác để tìm trong cuộc trò chuyện.'
                  : 'Gửi một lời chào để bắt đầu kết nối.'}
              </Text>
            </View>
          </View>
        ) : (
          <View style={{ flex: 1, backgroundColor: timelineBg }}>
            <FlatList
              ref={messageList}
              inverted
              contentContainerStyle={styles.messageListInverted}
              data={invertedMessages}
              onViewableItemsChanged={handleViewableItemsChanged}
              initialNumToRender={16}
              maxToRenderPerBatch={12}
              windowSize={9}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              keyExtractor={item => item.id}
              ListFooterComponent={
                older && !normalizedSearch ? (
                  <Pressable
                    disabled={loadingOlder}
                    onPress={() => void loadOlderMessages()}
                    style={[
                      styles.loadOlder,
                      isDarkTheme && styles.darkLoadOlder,
                    ]}
                  >
                    {loadingOlder ? (
                      <ActivityIndicator
                        color={isDarkTheme ? '#f1f5f9' : '#b75020'}
                        size="small"
                      />
                    ) : (
                      <Text
                        style={[
                          styles.loadOlderText,
                          isDarkTheme && styles.darkPrimaryText,
                        ]}
                      >
                        Xem tin nhắn cũ
                      </Text>
                    )}
                  </Pressable>
                ) : undefined
              }
              onScrollToIndexFailed={info => {
                messageList.current?.scrollToOffset({
                  offset: info.averageItemLength * info.index,
                  animated: false,
                });
                setTimeout(() => {
                  if (!mountedRef.current) return;
                  try {
                    messageList.current?.scrollToIndex({
                      index: info.index,
                      animated: true,
                      viewPosition: 0.5,
                    });
                  } catch {
                    /* Ignore if unmounted or list changed. */
                  }
                }, 80);
              }}
              onScroll={event => {
                const isNear = event.nativeEvent.contentOffset.y < 120;
                if (showScrollDown === isNear) setShowScrollDown(!isNear);
              }}
              scrollEventThrottle={32}
              showsVerticalScrollIndicator={false}
              renderItem={({ item, index }) => {
                const mine = item.senderId === user.id;
                const chronoIndex = displayedMessages.length - 1 - index;
                const prev =
                  chronoIndex > 0
                    ? displayedMessages[chronoIndex - 1]
                    : undefined;
                const next =
                  chronoIndex < displayedMessages.length - 1
                    ? displayedMessages[chronoIndex + 1]
                    : undefined;
                const showTimeDivider =
                  !prev ||
                  Date.parse(item.createdAt) - Date.parse(prev.createdAt) >=
                    5 * 60 * 1000;
                const nextTimeGap =
                  !!next &&
                  Date.parse(next.createdAt) - Date.parse(item.createdAt) >=
                    5 * 60 * 1000;
                const prevSame =
                  !!prev &&
                  !showTimeDivider &&
                  prev.senderId === item.senderId &&
                  prev.type !== 'call' &&
                  item.type !== 'call';
                const nextSame =
                  !!next &&
                  !nextTimeGap &&
                  next.senderId === item.senderId &&
                  next.type !== 'call' &&
                  item.type !== 'call';
                const isPinned = pinIdSet.has(item.id);
                const extractedBody = extractMessageReply(item).body;
                const gameInvite =
                  !item.deletedAt && (!item.type || item.type === 'text')
                    ? parseGameInviteBody(extractedBody)
                    : null;
                const gameMeta = gameInvite
                  ? GAME_CATALOG[gameInvite.gameType]
                  : undefined;
                const senderPeer =
                  memberMap.get(item.senderId)?.user ??
                  (conversation.peer?.id === item.senderId
                    ? conversation.peer
                    : {
                        id: item.senderId,
                        displayName: memberName(item.senderId),
                      });
                const { reply } = extractMessageReply(item);
                const quotedTarget = reply?.messageId
                  ? messageMap.get(reply.messageId)
                  : undefined;
                const quotedDeleted =
                  reply?.type === 'deleted' || !!quotedTarget?.deletedAt;
                const senderLabel = memberName(item.senderId);
                const targetLabel = reply?.senderId
                  ? reply.senderId === user.id
                    ? undefined
                    : memberName(reply.senderId)
                  : reply?.legacySenderName;
                const replyContext = reply
                  ? mine
                    ? reply.senderId === user.id
                      ? 'Bạn đã trả lời chính mình'
                      : `Bạn đã trả lời ${targetLabel ?? 'thành viên'}`
                    : reply.senderId === user.id
                      ? `${senderLabel} đã trả lời bạn`
                      : reply.senderId === item.senderId
                        ? `${senderLabel} đã trả lời chính mình`
                        : `${senderLabel} đã trả lời ${targetLabel ?? 'thành viên'}`
                  : '';
                const replyExcerpt = quotedDeleted
                  ? 'Tin nhắn đã thu hồi'
                  : (reply?.excerpt ?? '');
                const usesLightMediaCard =
                  !mine &&
                  isDarkTheme &&
                  !item.deletedAt &&
                  item.type !== 'text' &&
                  item.type !== 'image';
                const bubbleNode = (
                  <>
                    {!mine && conversation.type === 'group' && !prevSame && (
                      <Text
                        style={[
                          styles.messageSender,
                          isDarkTheme && styles.darkSecondaryText,
                        ]}
                      >
                        {memberName(item.senderId)}
                      </Text>
                    )}
                    {!!reply && !item.deletedAt && (
                      <View
                        style={[
                          styles.replyStack,
                          mine && styles.replyStackMine,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.replyContextText,
                            isDarkTheme && styles.darkSecondaryText,
                          ]}
                        >
                          ↩ {replyContext}
                        </Text>
                        <Pressable
                          disabled={!reply.messageId}
                          onPress={() => {
                            if (reply.messageId) {
                              void jumpToMessage(reply.messageId);
                            }
                          }}
                          style={({ pressed }) => [
                            styles.replyQuoteBox,
                            isDarkTheme && styles.darkReplyQuoteBox,
                            mine && styles.replyQuoteBoxMine,
                            pressed &&
                              !!reply.messageId &&
                              styles.bubblePressed,
                          ]}
                        >
                          <Text
                            numberOfLines={2}
                            style={[
                              styles.replyQuoteText,
                              isDarkTheme && styles.darkReplyQuoteText,
                            ]}
                          >
                            {replyExcerpt}
                          </Text>
                        </Pressable>
                      </View>
                    )}
                    <SwipeableMessageBubble
                      disabled={!!item.deletedAt || item.type === 'call'}
                      message={item}
                      mine={mine}
                      onReply={startReply}
                    >
                      <Pressable
                        accessibilityHint={
                          item.deletedAt || item.type === 'call'
                            ? undefined
                            : 'Vuốt ngang để trả lời hoặc nhấn giữ để bày tỏ cảm xúc'
                        }
                        accessibilityRole="button"
                        delayLongPress={280}
                        onLongPress={() => showActions(item)}
                        onPress={
                          normalizedSearch
                            ? () => void jumpToMessage(item.id)
                            : undefined
                        }
                        style={({ pressed }) => [
                          styles.bubble,
                          mine
                            ? styles.bubbleMine
                            : isDarkTheme
                              ? usesLightMediaCard
                                ? styles.darkBubblePeerMediaLight
                                : styles.darkBubblePeer
                              : styles.bubblePeer,
                          mine && nextSame && styles.bubbleMineContinuesBottom,
                          mine && prevSame && styles.bubbleMineContinuesTop,
                          !mine && nextSame && styles.bubblePeerContinuesBottom,
                          !mine && prevSame && styles.bubblePeerContinuesTop,
                          highlightedMessageId === item.id &&
                            (mine
                              ? styles.bubbleMineHighlighted
                              : isDarkTheme && !usesLightMediaCard
                                ? styles.darkBubbleHighlighted
                                : styles.bubbleHighlighted),
                          pressed &&
                            !item.deletedAt &&
                            item.type !== 'call' &&
                            styles.bubblePressed,
                        ]}
                      >
                        {item.type === 'image' && !item.deletedAt ? (
                          <ChatImageAttachment
                            darkTheme={isDarkTheme}
                            loading={!!mediaLoading[item.id]}
                            localPath={mediaPaths[item.id]}
                            message={item}
                            mine={mine}
                            onError={() => void recoverStaleMedia(item)}
                            onLoad={() => void downloadMedia(item)}
                            onOpen={() => void openMedia(item)}
                          />
                        ) : (
                          <MessageMedia
                            loading={!!mediaLoading[item.id]}
                            localPath={mediaPaths[item.id]}
                            message={item}
                            mine={mine}
                            onLoad={() => {
                              if (item.type === 'voice') {
                                void playVoice(item).catch(fail);
                              } else if (item.type === 'file') {
                                void openMedia(item);
                              } else {
                                void downloadMedia(item);
                              }
                            }}
                            onOpen={() => void openMedia(item)}
                            onPlay={() => void playVoice(item).catch(fail)}
                            onTranscribe={
                              item.type === 'voice'
                                ? () => void transcribeVoice(item)
                                : undefined
                            }
                            playing={playingMessage === item.id}
                            transcribed={
                              !!voiceTranscripts[item.id]?.transcript
                            }
                            transcribing={!!voiceTranscripts[item.id]?.loading}
                          />
                        )}
                        {(item.type === 'text' || !!item.deletedAt) && (
                          <>
                            {!item.deletedAt && item.content?.autoReply && (
                              <Text
                                style={[
                                  styles.pinTagText,
                                  {
                                    color: mine
                                      ? '#fde8d7'
                                      : isDarkTheme
                                        ? '#fdba74'
                                        : '#a44116',
                                  },
                                ]}
                              >
                                {item.content.aiGenerated
                                  ? '✨ Lễ tân AI · Phản hồi tự động'
                                  : '⏱ Phản hồi tự động · Business'}
                              </Text>
                            )}
                            {!item.deletedAt && isPinned && (
                              <Text
                                style={[
                                  styles.pinTagText,
                                  !mine && isDarkTheme && styles.darkAccentText,
                                  mine && styles.pinTagTextMine,
                                ]}
                              >
                                📌 Đã ghim
                              </Text>
                            )}
                            {gameInvite && !item.deletedAt ? (
                              <View
                                style={[
                                  styles.gameInviteCard,
                                  !mine &&
                                    isDarkTheme &&
                                    styles.darkGameInviteCard,
                                  mine && styles.gameInviteCardMine,
                                ]}
                              >
                                <View style={styles.gameInviteHeader}>
                                  <Text
                                    style={[
                                      styles.gameInviteKicker,
                                      !mine &&
                                        isDarkTheme &&
                                        styles.darkAccentText,
                                      mine && styles.gameInviteKickerMine,
                                    ]}
                                  >
                                    🎮{' '}
                                    {gameMeta?.groupOnly
                                      ? 'TRÒ CHƠI NHÓM'
                                      : 'MỜI CHƠI'}
                                  </Text>
                                  {gameMeta && (
                                    <View
                                      style={[
                                        styles.gameInviteBadge,
                                        !mine &&
                                          isDarkTheme &&
                                          styles.darkGameInviteBadge,
                                      ]}
                                    >
                                      <Text
                                        style={[
                                          styles.gameInviteBadgeText,
                                          !mine &&
                                            isDarkTheme &&
                                            styles.darkAccentText,
                                        ]}
                                      >
                                        {gameMeta.badge}
                                      </Text>
                                    </View>
                                  )}
                                </View>
                                <Text
                                  style={[
                                    styles.gameInviteTitle,
                                    !mine &&
                                      isDarkTheme &&
                                      styles.darkPrimaryText,
                                    mine && styles.gameInviteTitleMine,
                                  ]}
                                >
                                  {gameMeta?.name ?? 'Trò chơi trực tuyến'}
                                </Text>
                                <Text
                                  style={[
                                    styles.gameInviteDesc,
                                    !mine &&
                                      isDarkTheme &&
                                      styles.darkSecondaryText,
                                    mine && styles.gameInviteDescMine,
                                  ]}
                                >
                                  {gameMeta?.subtitle ?? gameInvite.text}
                                </Text>
                                <Pressable
                                  onPress={() => {
                                    const isThisGame =
                                      !!currentGame &&
                                      (!gameInvite.gameId ||
                                        currentGame.id === gameInvite.gameId);
                                    if (
                                      isThisGame &&
                                      currentGame.status === 'invited' &&
                                      !mine
                                    ) {
                                      setGameOpen(true);
                                      void api
                                        .authenticated<{ game: CaroSession }>(
                                          `/games/${currentGame.id}/accept`,
                                          undefined,
                                          'POST',
                                        )
                                        .then(res => setCurrentGame(res.game))
                                        .catch(fail);
                                    } else {
                                      setGameOpen(true);
                                    }
                                  }}
                                  style={[
                                    styles.gameInviteActionBtn,
                                    mine && styles.gameInviteActionBtnMine,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.gameInviteActionText,
                                      mine && styles.gameInviteActionTextMine,
                                    ]}
                                  >
                                    {!!currentGame &&
                                    (!gameInvite.gameId ||
                                      currentGame.id === gameInvite.gameId) &&
                                    currentGame.status === 'invited' &&
                                    !mine
                                      ? '⚡ Chấp nhận & chơi'
                                      : !!currentGame &&
                                          (!gameInvite.gameId ||
                                            currentGame.id ===
                                              gameInvite.gameId) &&
                                          currentGame.status === 'invited'
                                        ? '⏳ Phòng chờ'
                                        : !!currentGame &&
                                            (!gameInvite.gameId ||
                                              currentGame.id ===
                                                gameInvite.gameId) &&
                                            currentGame.status === 'active'
                                          ? '▶ Vào bàn chơi'
                                          : '▶ Mở bàn chơi'}
                                  </Text>
                                </Pressable>
                              </View>
                            ) : (
                              <Text
                                style={[
                                  styles.messageText,
                                  !mine &&
                                    isDarkTheme &&
                                    styles.darkPrimaryText,
                                  mine && styles.messageTextMine,
                                  !!item.deletedAt && styles.deletedMessage,
                                  !!item.deletedAt &&
                                    !mine &&
                                    isDarkTheme &&
                                    styles.darkSecondaryText,
                                ]}
                              >
                                {messageLabel(item)}
                              </Text>
                            )}
                          </>
                        )}
                        {!!item.editedAt && !item.deletedAt && (
                          <View style={styles.messageTimeRow}>
                            <Text
                              style={[
                                styles.editedLabel,
                                !mine &&
                                  isDarkTheme &&
                                  !usesLightMediaCard &&
                                  styles.darkMutedText,
                                mine && styles.bubbleTimeMine,
                              ]}
                            >
                              đã sửa
                            </Text>
                          </View>
                        )}
                      </Pressable>
                    </SwipeableMessageBubble>
                    {!!normalizedSearch && (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => void jumpToMessage(item.id)}
                        style={({ pressed }) => [
                          styles.searchJumpChip,
                          isDarkTheme && styles.darkSearchJumpChip,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.searchJumpChipText,
                            isDarkTheme && styles.darkAccentText,
                          ]}
                        >
                          Đi tới tin nhắn gốc ↗
                        </Text>
                      </Pressable>
                    )}
                    {!mine &&
                      !item.deletedAt &&
                      item.type !== 'call' &&
                      item.spam?.suspicious &&
                      (() => {
                        const spamExpanded = !!expandedSpamIds[item.id];
                        const shortLabel =
                          (item.spam.category &&
                            {
                              otp_credential: 'Nguy cơ chiếm đoạt / Mã OTP',
                              financial_scam: 'Dấu hiệu lừa đảo chuyển khoản',
                              job_scam: 'Tuyển dụng / Hoa hồng đáng ngờ',
                              phishing_link: 'Liên kết lạ / Giả mạo',
                              spam_promo: 'Tin nhắn rác / Quảng cáo',
                            }[item.spam.category]) ||
                          item.spam.categoryLabel ||
                          'Tin nhắn đáng ngờ';
                        return (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ expanded: spamExpanded }}
                            onPress={() =>
                              setExpandedSpamIds(prev => ({
                                ...prev,
                                [item.id]: !prev[item.id],
                              }))
                            }
                            style={{
                              alignSelf: 'flex-start',
                              marginTop: 4,
                              marginBottom: 3,
                              maxWidth: '92%',
                              paddingHorizontal: 10,
                              paddingVertical: spamExpanded ? 8 : 4,
                              borderRadius: spamExpanded ? 12 : 999,
                              backgroundColor: '#fff2ef',
                              borderWidth: 1,
                              borderColor: '#ebb6aa',
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 11.5,
                                fontWeight: '700',
                                color: '#8f1d14',
                              }}
                            >
                              🛡 Cảnh báo · {shortLabel}{' '}
                              <Text
                                style={{ fontWeight: '600', color: '#8c281e' }}
                              >
                                · {spamExpanded ? 'Ẩn ▲' : 'Xem thêm ▼'}
                              </Text>
                            </Text>
                            {spamExpanded && (
                              <View style={{ marginTop: 5 }}>
                                <Text
                                  style={{
                                    fontSize: 11,
                                    fontWeight: '700',
                                    color: '#713015',
                                  }}
                                >
                                  Lá chắn AI đánh giá mức rủi ro{' '}
                                  {Math.round(item.spam.score * 100)}%
                                </Text>
                                {(item.spam.reasons ?? []).map(reason => (
                                  <Text
                                    key={reason}
                                    style={{
                                      fontSize: 11.5,
                                      fontWeight: '600',
                                      color: '#6e1f18',
                                      marginTop: 2,
                                    }}
                                  >
                                    • {reason}
                                  </Text>
                                ))}
                                <Text
                                  style={{
                                    fontSize: 11,
                                    color: '#7d362e',
                                    marginTop: 3,
                                  }}
                                >
                                  {item.spam.safetyTip ??
                                    'Không cung cấp mã OTP, mật khẩu hoặc chuyển khoản khi chưa xác minh.'}
                                </Text>
                              </View>
                            )}
                          </Pressable>
                        );
                      })()}
                    {!item.deletedAt &&
                      item.type === 'voice' &&
                      !!voiceTranscripts[item.id] && (
                        <VoiceTranscriptCard
                          mine={mine}
                          onHide={() =>
                            setVoiceTranscripts(previous => {
                              const rest = { ...previous };
                              delete rest[item.id];
                              return rest;
                            })
                          }
                          onRetry={() => void transcribeVoice(item)}
                          onSuggestReplies={() =>
                            void transcribeVoice(item, { includeReplies: true })
                          }
                          onTranslate={lang =>
                            void transcribeVoice(item, { translateTo: lang })
                          }
                          onUseReply={reply => {
                            setReplyTo(item);
                            setEditing(undefined);
                            composerRef.current?.setDraft(reply);
                            focusComposer();
                          }}
                          state={voiceTranscripts[item.id]}
                        />
                      )}
                    {!!reactions[item.id]?.length && (
                      <View
                        style={[
                          styles.reactionSummary,
                          mine && styles.reactionSummaryMine,
                        ]}
                      >
                        {reactions[item.id].map(reaction => (
                          <Pressable
                            key={reaction.emoji}
                            onPress={() => void react(item.id, reaction.emoji)}
                            style={[
                              styles.reactionChip,
                              isDarkTheme && styles.darkReactionChip,
                              reaction.reacted &&
                                (isDarkTheme
                                  ? styles.darkReactionChipActive
                                  : styles.reactionChipActive),
                            ]}
                          >
                            <Text
                              style={[
                                styles.reactionChipText,
                                isDarkTheme && styles.darkPrimaryText,
                              ]}
                            >
                              {reaction.emoji} {reaction.count}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                    {mine && item.id === lastOwnMessageId && (
                      <Text
                        style={[
                          styles.sentStatusText,
                          isDarkTheme && styles.darkSecondaryText,
                        ]}
                      >
                        Đã gửi
                      </Text>
                    )}
                  </>
                );
                return (
                  <View>
                    {showTimeDivider && !normalizedSearch && (
                      <View style={styles.timeDividerRow}>
                        <View
                          style={[
                            styles.timeDividerLine,
                            isDarkTheme && styles.darkTimeDividerLine,
                          ]}
                        />
                        <Text
                          style={[
                            styles.timeDividerText,
                            isDarkTheme && styles.darkSecondaryText,
                          ]}
                        >
                          {dividerTime(item.createdAt)}
                        </Text>
                        <View
                          style={[
                            styles.timeDividerLine,
                            isDarkTheme && styles.darkTimeDividerLine,
                          ]}
                        />
                      </View>
                    )}
                    <View
                      style={[
                        styles.messageRow,
                        nextSame && styles.messageRowContinues,
                        mine && styles.messageRowMine,
                      ]}
                    >
                      {mine ? (
                        bubbleNode
                      ) : (
                        <View style={styles.peerMessageLine}>
                          <View style={styles.peerAvatarSlot}>
                            {!nextSame && (
                              <Avatar peer={senderPeer} size={28} />
                            )}
                          </View>
                          <View style={styles.peerMessageColumn}>
                            {bubbleNode}
                          </View>
                        </View>
                      )}
                    </View>
                  </View>
                );
              }}
            />
            {showScrollDown && !normalizedSearch && (
              <Pressable
                accessibilityLabel="Cuộn xuống tin nhắn mới nhất"
                accessibilityRole="button"
                onPress={() => {
                  setShowScrollDown(false);
                  messageList.current?.scrollToOffset({
                    offset: 0,
                    animated: true,
                  });
                }}
                style={[
                  styles.scrollDownFab,
                  isDarkTheme && styles.darkScrollDownFab,
                ]}
              >
                <Text style={styles.scrollDownFabText}>↓ Tin mới</Text>
              </Pressable>
            )}
          </View>
        )}
        {Object.values(typing).some(expiry => expiry > Date.now()) && (
          <View
            style={[styles.typingNote, isDarkTheme && styles.darkTypingNote]}
          >
            <View
              style={[
                styles.typingBubble,
                isDarkTheme && styles.darkTypingBubble,
              ]}
            >
              <View
                style={[styles.typingDot, isDarkTheme && styles.darkTypingDot]}
              />
              <View style={[styles.typingDot, styles.typingDotAccent]} />
              <View
                style={[styles.typingDot, isDarkTheme && styles.darkTypingDot]}
              />
            </View>
            <Text
              numberOfLines={1}
              style={[
                styles.typingCaption,
                isDarkTheme && styles.darkSecondaryText,
              ]}
            >
              {Object.entries(typing)
                .filter(([, expiry]) => expiry > Date.now())
                .map(([id]) => memberName(id))
                .join(', ')}{' '}
              đang nhập…
            </Text>
          </View>
        )}
        {pendingRequest?.direction === 'incoming' &&
          pendingRequest.status === 'pending' &&
          (() => {
            const msgRisk = messages
              .filter(
                m =>
                  m.senderId !== user.id && !m.deletedAt && m.spam?.suspicious,
              )
              .map(m => m.spam!)
              .sort((a, b) => b.score - a.score)[0];
            const activeRisk =
              msgRisk && pendingRequest.risk?.suspicious
                ? msgRisk.score >= pendingRequest.risk.score
                  ? msgRisk
                  : pendingRequest.risk
                : (msgRisk ??
                  (pendingRequest.risk?.suspicious
                    ? pendingRequest.risk
                    : null));
            return (
              <View
                style={[
                  styles.chatRequestBanner,
                  isDarkTheme && styles.darkBannerCard,
                ]}
              >
                <Text
                  style={[
                    styles.chatRequestBannerTitle,
                    isDarkTheme && styles.darkPrimaryText,
                  ]}
                >
                  {title} muốn gửi tin nhắn cho bạn
                </Text>
                <Text
                  style={[
                    styles.chatRequestBannerCopy,
                    isDarkTheme && styles.darkSecondaryText,
                  ]}
                >
                  Hai bạn chưa kết bạn trên PingPong. Chấp nhận hoặc trả lời
                  trực tiếp bên dưới để chuyển đoạn chat về mục Tất cả.
                </Text>
                {activeRisk ? (
                  <View style={{ marginTop: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: requestRiskExpanded }}
                      onPress={() => setRequestRiskExpanded(prev => !prev)}
                      style={{
                        alignSelf: 'flex-start',
                        paddingHorizontal: 10,
                        paddingVertical: 4,
                        borderRadius: 999,
                        backgroundColor: '#fff1ee',
                        borderWidth: 1,
                        borderColor: '#ebb6aa',
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 11.5,
                          fontWeight: '700',
                          color: '#9e2318',
                        }}
                      >
                        🛡 Cảnh báo AI ·{' '}
                        {(activeRisk.category &&
                          {
                            otp_credential: 'Nguy cơ chiếm đoạt / Mã OTP',
                            financial_scam: 'Dấu hiệu lừa đảo chuyển khoản',
                            job_scam: 'Tuyển dụng / Hoa hồng đáng ngờ',
                            phishing_link: 'Liên kết lạ / Giả mạo',
                            spam_promo: 'Tin nhắn rác / Quảng cáo',
                          }[activeRisk.category]) ||
                          activeRisk.categoryLabel ||
                          'Dấu hiệu rủi ro'}{' '}
                        <Text style={{ fontWeight: '600', color: '#7d2219' }}>
                          · {requestRiskExpanded ? 'Ẩn ▲' : 'Xem thêm ▼'}
                        </Text>
                      </Text>
                    </Pressable>
                    {requestRiskExpanded && (
                      <View
                        style={{
                          marginTop: 6,
                          paddingHorizontal: 11,
                          paddingVertical: 8,
                          borderRadius: 11,
                          backgroundColor: '#fff2ef',
                          borderWidth: 1,
                          borderColor: '#ecc0b6',
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: '800',
                            color: '#8f1d14',
                          }}
                        >
                          Lá chắn AI:{' '}
                          {activeRisk.categoryLabel ??
                            'Tin nhắn từ người lạ có dấu hiệu rủi ro'}{' '}
                          ({Math.round(activeRisk.score * 100)}% rủi ro)
                        </Text>
                        {(activeRisk.reasons ?? []).map(reason => (
                          <Text
                            key={reason}
                            style={{
                              fontSize: 11.5,
                              color: '#6e1f18',
                              marginTop: 2,
                            }}
                          >
                            • {reason}
                          </Text>
                        ))}
                        <Text
                          style={{
                            fontSize: 11,
                            color: '#7d362e',
                            marginTop: 3,
                          }}
                        >
                          {activeRisk.safetyTip ??
                            'Không cung cấp mã OTP, mật khẩu hoặc chuyển khoản khi chưa xác minh.'}
                        </Text>
                      </View>
                    )}
                  </View>
                ) : (
                  <View
                    style={{
                      alignSelf: 'flex-start',
                      marginTop: 6,
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor: '#eaf6ef',
                      borderWidth: 1,
                      borderColor: '#c3e2cf',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: '#1c6b43',
                      }}
                    >
                      🛡 Lá chắn AI · An toàn
                    </Text>
                  </View>
                )}
                <View style={styles.chatRequestBannerActions}>
                  <Pressable
                    disabled={requestBusy}
                    onPress={() => void handleMessageRequestDecision('accept')}
                    style={styles.smallPrimary}
                  >
                    <Text style={styles.smallPrimaryText}>Chấp nhận</Text>
                  </Pressable>
                  <Pressable
                    disabled={requestBusy}
                    onPress={() => void handleMessageRequestDecision('reject')}
                    style={styles.smallSecondary}
                  >
                    <Text style={styles.smallSecondaryText}>
                      Xóa tin nhắn chờ
                    </Text>
                  </Pressable>
                </View>
              </View>
            );
          })()}
        <ChatComposer
          ref={composerRef}
          darkTheme={isDarkTheme}
          sending={sending}
          recording={recording}
          recordingMs={recordingMs}
          replyTo={replyTo}
          editing={editing}
          replyContextTitle={
            editing
              ? 'Chỉnh sửa tin nhắn'
              : replyTo
                ? `Trả lời ${memberName(replyTo.senderId)}`
                : undefined
          }
          contextPreview={
            editing || replyTo ? messageLabel(editing ?? replyTo!) : undefined
          }
          onCancelContext={() => {
            setReplyTo(undefined);
            setEditing(undefined);
          }}
          onSend={send}
          onTypingChange={updateTyping}
          onClearError={() => setError('')}
          onOpenMediaMenu={showMediaMenu}
          onStartRecording={() => void startRecording().catch(fail)}
          onFinishRecording={sendRec => void finishRecording(sendRec)}
          onEmojiOpenChange={setEmojiOpen}
          quickReplies={quickReplies.templates}
          onOpenQuickReplies={() => setQuickRepliesOpen(true)}
          onBeforeSendScroll={() => {
            setShowScrollDown(false);
            messageList.current?.scrollToOffset({ offset: 0, animated: true });
          }}
        />

        <Modal
          animationType="fade"
          transparent
          visible={!!actionTarget}
          onRequestClose={() => setActionTarget(undefined)}
        >
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => setActionTarget(undefined)}
          >
            <Pressable
              style={[styles.sheetCard, { paddingBottom: sheetBottomPadding }]}
              onPress={() => {}}
            >
              <View style={styles.sheetHandle} />
              {actionTarget && (
                <>
                  <View style={styles.reactionPicker}>
                    {['👍', '❤️', '😂', '😮', '😢', '😡'].map(emoji => {
                      const active = !!reactions[actionTarget.id]?.some(
                        item => item.emoji === emoji && item.reacted,
                      );
                      return (
                        <Pressable
                          key={emoji}
                          accessibilityHint={
                            active
                              ? 'Nhấn để gỡ cảm xúc này'
                              : 'Nhấn để bày tỏ cảm xúc'
                          }
                          accessibilityLabel={`Bày tỏ ${emoji}`}
                          accessibilityState={{ selected: active }}
                          onPress={() => void react(actionTarget.id, emoji)}
                          style={({ pressed }) => [
                            styles.reactionOption,
                            active && styles.reactionOptionActive,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.reactionEmoji}>{emoji}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text numberOfLines={2} style={styles.sheetSubtitle}>
                    {messageLabel(actionTarget)}
                  </Text>
                  {!isCloud && (
                    <Pressable
                      onPress={() => void saveCloudItem(actionTarget)}
                      style={styles.sheetOption}
                    >
                      <View style={styles.sheetOptionIcon}>
                        <Text style={styles.sheetOptionIconText}>☁</Text>
                      </View>
                      <Text style={styles.sheetOptionText}>Lưu vào Cloud</Text>
                    </Pressable>
                  )}
                  <Pressable
                    onPress={() => startReply(actionTarget)}
                    style={styles.sheetOption}
                  >
                    <View style={styles.sheetOptionIcon}>
                      <Text style={styles.sheetOptionIconText}>↩</Text>
                    </View>
                    <Text style={styles.sheetOptionText}>Trả lời tin nhắn</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      const target = actionTarget;
                      setActionTarget(undefined);
                      void togglePinMessage(target);
                    }}
                    style={styles.sheetOption}
                  >
                    <View style={styles.sheetOptionIcon}>
                      <UiGlyph name="pin" color="#b75020" size={16} />
                    </View>
                    <Text style={styles.sheetOptionText}>
                      {pins.some(p => p.id === actionTarget.id)
                        ? 'Bỏ ghim tin nhắn'
                        : 'Ghim tin nhắn'}
                    </Text>
                  </Pressable>
                  {actionTarget.type === 'text' && !actionTarget.deletedAt && (
                    <Pressable
                      onPress={() => {
                        const target = actionTarget;
                        setActionTarget(undefined);
                        setAiModal({ mode: 'translate', target });
                      }}
                      style={styles.sheetOption}
                    >
                      <View style={styles.sheetOptionIcon}>
                        <Text style={styles.sheetOptionIconText}>✦</Text>
                      </View>
                      <Text style={styles.sheetOptionText}>
                        Dịch hoặc gợi ý trả lời với AI
                      </Text>
                    </Pressable>
                  )}
                  {actionTarget.type === 'voice' && (
                    <Pressable
                      onPress={() => {
                        const target = actionTarget;
                        setActionTarget(undefined);
                        void transcribeVoice(target);
                      }}
                      style={styles.sheetOption}
                    >
                      <View style={styles.sheetOptionIcon}>
                        <Text style={styles.sheetOptionIconText}>✦</Text>
                      </View>
                      <Text style={styles.sheetOptionText}>
                        Chép lời tin nhắn thoại với AI
                      </Text>
                    </Pressable>
                  )}
                  {actionTarget.senderId === user.id &&
                    actionTarget.type === 'text' && (
                      <Pressable
                        onPress={() => {
                          setEditing(actionTarget);
                          setReplyTo(undefined);
                          composerRef.current?.setDraft(
                            actionTarget.body ?? '',
                          );
                          setActionTarget(undefined);
                          focusComposer();
                        }}
                        style={styles.sheetOption}
                      >
                        <View style={styles.sheetOptionIcon}>
                          <Text style={styles.sheetOptionIconText}>✎</Text>
                        </View>
                        <Text style={styles.sheetOptionText}>
                          Chỉnh sửa tin nhắn
                        </Text>
                      </Pressable>
                    )}
                  {actionTarget.senderId === user.id && (
                    <Pressable
                      onPress={() => {
                        const target = actionTarget;
                        setActionTarget(undefined);
                        Alert.alert(
                          isCloud ? 'Xóa khỏi Cloud?' : 'Thu hồi tin nhắn?',
                          isCloud
                            ? 'Mục này sẽ bị xóa khỏi Cloud trên mọi thiết bị của bạn.'
                            : 'Nội dung sẽ không còn hiển thị với các thành viên.',
                          [
                            { text: 'Hủy', style: 'cancel' },
                            {
                              text: isCloud ? 'Xóa' : 'Thu hồi',
                              style: 'destructive',
                              onPress: () =>
                                void api
                                  .authenticated<{ message: api.Message }>(
                                    `/conversations/${conversation.id}/messages/${target.id}`,
                                    undefined,
                                    'DELETE',
                                  )
                                  .then(result => accept([result.message]))
                                  .catch(fail),
                            },
                          ],
                        );
                      }}
                      style={styles.sheetOption}
                    >
                      <View
                        style={[
                          styles.sheetOptionIcon,
                          styles.sheetOptionIconDanger,
                        ]}
                      >
                        <Text
                          style={[
                            styles.sheetOptionIconText,
                            styles.sheetOptionIconTextDanger,
                          ]}
                        >
                          ×
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.sheetOptionText,
                          styles.sheetOptionTextDanger,
                        ]}
                      >
                        {isCloud ? 'Xóa khỏi Cloud' : 'Thu hồi tin nhắn'}
                      </Text>
                    </Pressable>
                  )}
                  {actionTarget.senderId !== user.id && (
                    <Pressable
                      onPress={() => {
                        const target = actionTarget;
                        setActionTarget(undefined);
                        setReportTarget({
                          targetType: 'message',
                          targetId: target.id,
                          label: messageLabel(target).slice(0, 60),
                        });
                      }}
                      style={styles.sheetOption}
                    >
                      <View
                        style={[
                          styles.sheetOptionIcon,
                          styles.sheetOptionIconDanger,
                        ]}
                      >
                        <Text
                          style={[
                            styles.sheetOptionIconText,
                            styles.sheetOptionIconTextDanger,
                          ]}
                        >
                          ⚑
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.sheetOptionText,
                          styles.sheetOptionTextDanger,
                        ]}
                      >
                        Báo cáo tin nhắn
                      </Text>
                    </Pressable>
                  )}
                </>
              )}
            </Pressable>
          </Pressable>
        </Modal>

        <Modal
          animationType="fade"
          transparent
          visible={mediaSheetOpen}
          onRequestClose={() => setMediaSheetOpen(false)}
        >
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => setMediaSheetOpen(false)}
          >
            <Pressable
              style={[styles.sheetCard, { paddingBottom: sheetBottomPadding }]}
              onPress={() => {}}
            >
              <View style={styles.sheetHandle} />
              <Text style={styles.sheetTitle}>Đính kèm & chia sẻ</Text>
              <Text style={styles.sheetSubtitle}>
                Chọn nội dung bạn muốn gửi vào cuộc trò chuyện
              </Text>
              {[
                {
                  icon: '🖼',
                  label: 'Ảnh từ thư viện',
                  act: () => void chooseImage().catch(fail),
                },
                {
                  icon: '📎',
                  label: `Tệp đính kèm (tối đa ${maxFileMb} MB)`,
                  act: () => void chooseFile().catch(fail),
                },
                ...(isCloud
                  ? []
                  : [
                      {
                        icon: '🎮',
                        label:
                          currentGame &&
                          (currentGame.status === 'invited' ||
                            currentGame.status === 'active')
                            ? 'Trò chơi trong chat (Đang chơi)'
                            : 'Trò chơi trong chat',
                        act: () => setGameOpen(true),
                      },
                    ]),
                {
                  icon: '📍',
                  label: 'Chia sẻ vị trí hiện tại',
                  act: () => void shareLocation(),
                },
                {
                  icon: '🎤',
                  label: 'Ghi âm tin nhắn thoại',
                  act: () => void startRecording().catch(fail),
                },
              ].map(option => (
                <Pressable
                  key={option.label}
                  onPress={() => {
                    setMediaSheetOpen(false);
                    option.act();
                  }}
                  style={styles.sheetOption}
                >
                  <View style={styles.sheetOptionIcon}>
                    <Text style={styles.sheetOptionIconText}>
                      {option.icon}
                    </Text>
                  </View>
                  <Text style={styles.sheetOptionText}>{option.label}</Text>
                </Pressable>
              ))}
            </Pressable>
          </Pressable>
        </Modal>
        <Modal
          animationType="fade"
          transparent
          visible={headerMenuOpen}
          onRequestClose={() => setHeaderMenuOpen(false)}
        >
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => setHeaderMenuOpen(false)}
          >
            <Pressable
              style={[styles.sheetCard, { paddingBottom: sheetBottomPadding }]}
              onPress={() => {}}
            >
              <View style={styles.sheetHandle} />
              <Text numberOfLines={1} style={styles.sheetTitle}>
                {title}
              </Text>
              <Text style={styles.sheetSubtitle}>Tiện ích cuộc trò chuyện</Text>
              {[
                {
                  icon: '⌕',
                  label: 'Tìm trong cuộc trò chuyện',
                  active: searchOpen,
                  act: () => {
                    const next = !searchOpen;
                    setSearchOpen(next);
                    if (next) scheduleFocus(searchInputRef);
                    else setSearchQuery('');
                  },
                },
                ...(!pendingRequest ? bubbleOptions : []),
                {
                  icon: '✦',
                  label: 'Tóm tắt đoạn chat bằng AI',
                  active: false,
                  act: () => setAiModal({ mode: 'summary' }),
                },
                {
                  icon: '💬',
                  label: 'Hỏi Trợ lý AI PingPong',
                  active: false,
                  act: () => setAiModal({ mode: 'chat' }),
                },
                {
                  icon: 'i',
                  label: isCloud ? 'Kho tài liệu' : 'Thông tin cuộc trò chuyện',
                  active: false,
                  act: openDetails,
                },
              ].map(option => (
                <Pressable
                  key={option.label}
                  onPress={() => {
                    setHeaderMenuOpen(false);
                    option.act();
                  }}
                  style={[
                    styles.sheetOption,
                    option.active && styles.sheetOptionActive,
                  ]}
                >
                  <View style={styles.sheetOptionIcon}>
                    <Text style={styles.sheetOptionIconText}>
                      {option.icon}
                    </Text>
                  </View>
                  <Text style={styles.sheetOptionText}>{option.label}</Text>
                  {option.active && (
                    <Text style={styles.sheetOptionBadge}>Đang mở</Text>
                  )}
                </Pressable>
              ))}
            </Pressable>
          </Pressable>
        </Modal>
        <GameModal
          conversationId={conversation.id}
          isGroup={conversation.type === 'group'}
          memberRole={
            memberMap.get(user.id)?.role ?? conversation.membership.role
          }
          names={memberName}
          onClose={() => setGameOpen(false)}
          onExpired={onExpired}
          onGameChange={setCurrentGame}
          userId={user.id}
          visible={gameOpen}
        />
        <QuickRepliesModal
          visible={quickRepliesOpen}
          templates={quickReplies.templates}
          limit={quickReplies.limit}
          onClose={() => setQuickRepliesOpen(false)}
          onPick={text => {
            composerRef.current?.setDraft(text);
            focusComposer();
          }}
          onAdd={quickReplies.addTemplate}
          onRemove={quickReplies.removeTemplate}
        />
        <ReportModal
          target={reportTarget}
          onClose={() => setReportTarget(undefined)}
          onExpired={onExpired}
        />
        <AiHelperModal
          visible={!!aiModal}
          initialMode={aiModal?.mode ?? 'summary'}
          conversationId={conversation.id}
          messages={messages}
          targetMessage={aiModal?.target}
          onClose={() => setAiModal(undefined)}
          onExpired={onExpired}
          onUseReply={text => {
            if (aiModal?.target) setReplyTo(aiModal.target);
            setEditing(undefined);
            composerRef.current?.setDraft(text);
            focusComposer();
          }}
        />
      </KeyboardAvoidingView>
      {cloudOpen && isCloud && (
        <CloudLibrary
          onRestored={() => {
            history.invalidate(conversation.id);
            verifiedHistory.current = undefined;
            skipInitialSync.current = false;
            setCloudVersion(v => v + 1);
            setCloudOpen(false);
            void sync();
          }}
          onPaid={() => setCloudVersion(v => v + 1)}
          usage={cloudUsage}
          conversationId={conversation.id}
          onClose={() => setCloudOpen(false)}
          onOpen={item => {
            setCloudOpen(false);
            void openMedia(item).catch(fail);
          }}
        />
      )}
      {infoOpen && (
        <ConversationInfo
          conversation={conversation}
          currentBackground={background}
          currentTitle={title}
          members={members}
          nicknames={nicknames}
          onBackgroundChange={setBackground}
          onClearHistory={clearedAfterSequence => {
            applyClearedHistory(clearedAfterSequence);
            setInfoOpen(false);
          }}
          onClose={() => setInfoOpen(false)}
          onOpenBusiness={onOpenBusiness}
          onExpired={onExpired}
          onLeave={onBack}
          onMembers={setMembers}
          onNicknamesChange={nextNicknames => {
            setNicknames(nextNicknames);
            if (conversation.type === 'direct' && conversation.peer) {
              const peerMember = members.find(
                m => m.user.id === conversation.peer?.id,
              );
              const custom =
                (peerMember && nextNicknames[peerMember.id]) ||
                nextNicknames[conversation.peer.id];
              setTitle(custom || conversation.peer.displayName);
            }
          }}
          onTitle={setTitle}
          user={user}
        />
      )}
    </View>
  );
}
