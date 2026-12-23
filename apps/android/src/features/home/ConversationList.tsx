import { CloudAvatar } from '../chat/CloudLibrary';
import { GROUP_MEMBER_LIMIT } from '@chat/contracts';
import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import Sound from 'react-native-nitro-sound';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import * as api from '../../api';
import { acquireChatSocket } from '../../realtime';
import { Avatar, Centered, InlineNotice } from '../../components/Common';
import { NavIcon, UiGlyph } from '../../components/Icons';
import {
  allPages,
  presenceBadge,
  presenceLabel,
  type PersonRow,
  type Peer,
  type Presence,
} from '../../presence';
import {
  clientMessageId,
  conversationName,
  shortTime,
  threadPreviewText,
  unwrapReplyPreviewBody,
} from '../../utils';
import { styles } from '../../styles';

type MessageRequestRow = {
  id: string;
  user: Peer;
  body?: string;
  createdAt?: string;
  direction?: 'incoming' | 'outgoing';
  risk?: api.ScamRiskInfo | null;
};

type SearchMessageHit = Pick<
  api.Message,
  'id' | 'conversationId' | 'senderId' | 'body' | 'createdAt' | 'sequence'
>;

export interface FriendNote {
  user: Peer;
  body: string;
  musicTitle: string | null;
  musicArtist: string | null;
  musicUrl: string | null;
  musicPreviewUrl: string | null;
  updatedAt: string;
  expiresAt: string;
}

interface MusicCatalogTrack {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  previewUrl: string | null;
  trackUrl: string | null;
}

const FALLBACK_TRACKS: MusicCatalogTrack[] = [
  {
    id: '1723659102',
    title: 'Ahhhhhh',
    artist: 'The Milkers',
    artworkUrl: null,
    previewUrl: null,
    trackUrl: null,
  },
  {
    id: '1860957407',
    title: 'Anh Vẫn Ở Đây',
    artist: 'Quang Đăng Trần, Viam',
    artworkUrl: null,
    previewUrl: null,
    trackUrl: null,
  },
  {
    id: '1638255334',
    title: 'Waiting For You',
    artist: 'MONO, Onionn',
    artworkUrl: null,
    previewUrl: null,
    trackUrl: null,
  },
  {
    id: '1728886495',
    title: 'Không Thể Say',
    artist: 'HIEUTHUHAI',
    artworkUrl: null,
    previewUrl: null,
    trackUrl: null,
  },
  {
    id: '1712281414',
    title: 'Từng Quen',
    artist: 'Wren Evans, itsnk',
    artworkUrl: null,
    previewUrl: null,
    trackUrl: null,
  },
  {
    id: '1819021990',
    title: 'nếu lúc đó',
    artist: 'tlinh, 2pillz',
    artworkUrl: null,
    previewUrl: null,
    trackUrl: null,
  },
  {
    id: '1637038497',
    title: 'Có Em',
    artist: 'Madihu, Low G.',
    artworkUrl: null,
    previewUrl: null,
    trackUrl: null,
  },
  {
    id: '1492254775',
    title: 'Lạ Lùng',
    artist: 'Vũ.',
    artworkUrl: null,
    previewUrl: null,
    trackUrl: null,
  },
];

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

function TrackArtwork({ uri }: { uri: string | null }) {
  const [failedUri, setFailedUri] = useState<string>();
  return uri && uri !== failedUri ? (
    <Image
      source={{ uri }}
      style={styles.noteTrackArt}
      onError={() => setFailedUri(uri)}
    />
  ) : (
    <View style={styles.noteTrackArt}>
      <UiGlyph name="music" color="#a44b35" size={18} />
    </View>
  );
}

function NoteTrackRow({
  track,
  preview,
  onSelect,
  onPreview,
}: {
  track: MusicCatalogTrack;
  preview?: 'loading' | 'playing';
  onSelect: () => void;
  onPreview: () => void;
}) {
  return (
    <View style={styles.noteTrackRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Chọn ${track.title}, ${track.artist}`}
        onPress={onSelect}
        style={styles.noteTrackChoice}
      >
        <TrackArtwork uri={track.artworkUrl} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={styles.conversationName}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={styles.personPresence}>
            {track.artist}
          </Text>
        </View>
      </Pressable>
      {!!track.previewUrl?.trim() && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${preview ? 'Dừng nghe thử' : 'Nghe thử'} ${track.title}`}
          onPress={onPreview}
          style={styles.noteTrackPreview}
        >
          {preview === 'loading' ? (
            <ActivityIndicator color="#a44b35" size="small" />
          ) : (
            <Text style={styles.noteTrackPreviewIcon}>
              {preview ? '■' : '▶'}
            </Text>
          )}
        </Pressable>
      )}
    </View>
  );
}

function sameId(a?: string | null, b?: string | null): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

export function computeTotalUnreadCount(items: api.Conversation[]): number {
  return items
    .filter(
      item =>
        !(
          item.messageRequest?.direction === 'incoming' &&
          item.messageRequest.status === 'pending'
        ),
    )
    .reduce((sum, item) => sum + (item.unreadCount || 0), 0);
}

function lookupNickname(
  nicknames: Record<string, string> | undefined,
  senderId: string,
): string | undefined {
  if (!nicknames) return undefined;
  if (nicknames[senderId]) return nicknames[senderId];
  const lower = senderId.toLowerCase();
  for (const [key, value] of Object.entries(nicknames)) {
    if (key.toLowerCase() === lower && value) return value;
  }
  return undefined;
}

export function resolveLiveSenderName(
  target: api.Conversation,
  message: api.Message,
  friends: Peer[],
  currentUser: Pick<api.User, 'id' | 'displayName'>,
): string | undefined {
  if (message.senderName?.trim()) return message.senderName.trim();
  if (sameId(message.senderId, currentUser.id)) return currentUser.displayName;
  const nickname = lookupNickname(target.nicknames, message.senderId);
  if (nickname) return nickname;
  if (target.participants?.length) {
    const participant = target.participants.find(
      p =>
        sameId(p.user?.id, message.senderId) || sameId(p.id, message.senderId),
    );
    const participantName =
      participant?.user?.displayName?.trim() ||
      participant?.displayName?.trim();
    if (participantName) return participantName;
  }
  const friendMatch = friends.find(f => sameId(f.id, message.senderId));
  if (friendMatch?.displayName) return friendMatch.displayName;
  if (target.peer && sameId(target.peer.id, message.senderId)) {
    return target.peer.displayName;
  }
  if (
    target.lastMessage &&
    sameId(target.lastMessage.senderId, message.senderId) &&
    target.lastMessage.senderName
  ) {
    return target.lastMessage.senderName;
  }
  return undefined;
}

export function applyIncomingMessageToConversations(
  prev: api.Conversation[],
  message: api.Message,
  options: {
    currentUser: Pick<api.User, 'id' | 'displayName'>;
    activeConversationId?: string | null;
    friends?: Peer[];
  },
): {
  items: api.Conversation[];
  found: boolean;
  missingGroupSenderName: boolean;
} {
  const idx = prev.findIndex(item => sameId(item.id, message.conversationId));
  if (idx < 0) {
    return { items: prev, found: false, missingGroupSenderName: false };
  }
  const target = prev[idx]!;
  const isIncoming = !sameId(message.senderId, options.currentUser.id);
  const isViewingThisConversation = sameId(
    message.conversationId,
    options.activeConversationId,
  );
  const currentSeq = BigInt(target.lastMessageSequence || '0');
  const incomingSeq = BigInt(message.sequence || '0');
  const isDuplicate =
    Boolean(target.lastMessage && sameId(target.lastMessage.id, message.id)) ||
    (incomingSeq > 0n && incomingSeq <= currentSeq);
  const senderName = resolveLiveSenderName(
    target,
    message,
    options.friends ?? [],
    options.currentUser,
  );
  const shouldReplaceLast = incomingSeq === 0n || incomingSeq >= currentSeq;
  const updated: api.Conversation = {
    ...target,
    lastMessageSequence: shouldReplaceLast
      ? message.sequence
      : target.lastMessageSequence,
    updatedAt: shouldReplaceLast ? message.createdAt : target.updatedAt,
    unreadCount:
      isIncoming && !isViewingThisConversation && !isDuplicate
        ? (target.unreadCount || 0) + 1
        : target.unreadCount,
    lastMessage: shouldReplaceLast
      ? {
          id: message.id,
          senderId: message.senderId,
          ...(senderName ? { senderName } : {}),
          sequence: message.sequence,
          type: message.type,
          body: message.body,
          content: message.content,
          createdAt: message.createdAt,
          deletedAt: message.deletedAt,
        }
      : target.lastMessage,
  };
  const next = [updated, ...prev.filter((_, i) => i !== idx)];
  return {
    items: next,
    found: true,
    missingGroupSenderName:
      target.type === 'group' && isIncoming && !senderName,
  };
}

export function applyMessageUpdatedToConversations(
  prev: api.Conversation[],
  message: api.Message,
): api.Conversation[] {
  let changed = false;
  const next = prev.map(item => {
    if (
      !sameId(item.id, message.conversationId) ||
      !item.lastMessage ||
      !sameId(item.lastMessage.id, message.id)
    ) {
      return item;
    }
    changed = true;
    return {
      ...item,
      lastMessage: {
        ...item.lastMessage,
        body: message.body,
        content: message.content,
        deletedAt: message.deletedAt,
      },
    };
  });
  return changed ? next : prev;
}

export function applyMessageDeletedToConversations(
  prev: api.Conversation[],
  message: api.Message,
  currentUserId: string,
): { items: api.Conversation[]; needsUnreadSync: boolean } {
  let changed = false;
  let needsUnreadSync = false;
  const isIncoming = !sameId(message.senderId, currentUserId);
  const next = prev.map(item => {
    if (!sameId(item.id, message.conversationId)) return item;
    const isLatest = Boolean(
      item.lastMessage && sameId(item.lastMessage.id, message.id),
    );
    const hasUnread = isIncoming && (item.unreadCount || 0) > 0;
    if (!isLatest && !hasUnread) return item;
    changed = true;
    if (hasUnread) needsUnreadSync = true;
    return {
      ...item,
      unreadCount: hasUnread
        ? Math.max(0, (item.unreadCount || 0) - 1)
        : item.unreadCount,
      lastMessage:
        isLatest && item.lastMessage
          ? {
              ...item.lastMessage,
              body: null,
              content: null,
              deletedAt: message.deletedAt ?? new Date().toISOString(),
            }
          : item.lastMessage,
    };
  });
  return { items: changed ? next : prev, needsUnreadSync };
}

export function ConversationList({
  active = true,
  activeConversationId = null,
  user,
  onOpen,
  onPreload,
  onExpired,
  onUnreadCount,
  presence,
  onOpenAutoReply,
  autoReplyEnabled = false,
}: {
  active?: boolean;
  activeConversationId?: string | null;
  user?: api.User;
  onOpen: (conversation: api.Conversation, messageId?: string) => void;
  onPreload: (conversation: api.Conversation) => void;
  onExpired: () => void;
  onUnreadCount?: (count: number) => void;
  presence: Record<string, Presence>;
  onOpenAutoReply?: () => void;
  autoReplyEnabled?: boolean;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const sheetBottomPadding = Math.max(insets.bottom, 16) + 12;
  const currentUser = user ??
    api.user() ?? {
      id: 'me',
      email: '',
      displayName: 'Bạn',
    };
  const [items, setItems] = useState<api.Conversation[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [friends, setFriends] = useState<Peer[]>([]);
  const [notes, setNotes] = useState<FriendNote[]>([]);
  const [requests, setRequests] = useState<MessageRequestRow[]>([]);
  const [requestBusyId, setRequestBusyId] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [searchedMessages, setSearchedMessages] = useState<SearchMessageHit[]>(
    [],
  );
  const [searchedUsers, setSearchedUsers] = useState<Peer[]>([]);
  const [searchingMessages, setSearchingMessages] = useState(false);
  const [category, setCategory] = useState<
    'all' | 'unread' | 'group' | 'requests'
  >('all');
  const [composing, setComposing] = useState(false);
  const [conversationType, setConversationType] = useState<'direct' | 'group'>(
    'direct',
  );
  const [friendFilter, setFriendFilter] = useState('');
  const [composeOtherUsers, setComposeOtherUsers] = useState<Peer[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [createBusy, setCreateBusy] = useState(false);

  // 24h Note Composer state
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [noteBody, setNoteBody] = useState('');
  const [noteMusicTitle, setNoteMusicTitle] = useState('');
  const [noteMusicArtist, setNoteMusicArtist] = useState('');
  const [noteMusicUrl, setNoteMusicUrl] = useState('');
  const [noteMusicPreviewUrl, setNoteMusicPreviewUrl] = useState('');
  const [noteArtwork, setNoteArtwork] = useState<string | null>(null);
  const [notePickingMusic, setNotePickingMusic] = useState(false);
  const [noteMusicQuery, setNoteMusicQuery] = useState('');
  const trendingTracks = useRef<MusicCatalogTrack[] | null>(null);
  const [noteTracks, setNoteTracks] = useState<MusicCatalogTrack[] | null>(
    null,
  );
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState('');

  // 24h Note Viewer & Music Preview Player state
  const [viewingNote, setViewingNote] = useState<FriendNote | null>(null);
  const [noteAudio, setNoteAudio] = useState<{
    trackId: string | null;
    status: 'loading' | 'playing';
  } | null>(null);
  const playingNoteAudio = noteAudio?.status === 'playing';
  const loadingNoteAudio = noteAudio?.status === 'loading';
  const [noteAudioError, setNoteAudioError] = useState('');
  const noteAudioSeqRef = useRef(0);

  const stopNoteAudio = useCallback(() => {
    noteAudioSeqRef.current += 1;
    setNoteAudio(null);
    setNoteAudioError('');
    Sound.removePlaybackEndListener();
    void Sound.stopPlayer().catch(() => undefined);
  }, []);

  const closeViewingNote = useCallback(() => {
    stopNoteAudio();
    setViewingNote(null);
  }, [stopNoteAudio]);

  const startNoteAudio = useCallback(
    async (source: FriendNote | MusicCatalogTrack) => {
      const trackId = 'id' in source ? source.id : null;
      const seq = ++noteAudioSeqRef.current;
      setNoteAudioError('');
      setNoteAudio({ trackId, status: 'loading' });
      Sound.removePlaybackEndListener();
      await Sound.stopPlayer().catch(() => undefined);
      try {
        let preview = (
          'previewUrl' in source ? source.previewUrl : source.musicPreviewUrl
        )?.trim();
        if (!preview && 'musicTitle' in source) {
          const queryText = [source.musicTitle, source.musicArtist]
            .filter(Boolean)
            .join(' ')
            .trim();
          if (queryText) {
            const res = await api
              .authenticated<{ items: MusicCatalogTrack[] }>(
                `/notes/music/search?q=${encodeURIComponent(queryText)}`,
              )
              .catch(() => ({ items: [] as MusicCatalogTrack[] }));
            preview =
              res.items.find(track => track.previewUrl)?.previewUrl?.trim() ||
              '';
          }
        }
        if (noteAudioSeqRef.current !== seq) return;
        if (!preview) {
          setNoteAudio(null);
          setNoteAudioError('Bài hát này chưa có đoạn nghe thử.');
          return;
        }
        Sound.addPlaybackEndListener(() => {
          if (noteAudioSeqRef.current === seq) {
            setNoteAudio(null);
          }
        });
        await Sound.startPlayer(preview);
        // A newer preview may already own the shared player.
        if (noteAudioSeqRef.current !== seq) return;
        setNoteAudio({ trackId, status: 'playing' });
      } catch {
        if (noteAudioSeqRef.current !== seq) return;
        setNoteAudio(null);
        setNoteAudioError('Không thể phát đoạn nhạc nghe thử.');
      }
    },
    [],
  );

  const openViewingNote = useCallback(
    (note: FriendNote) => {
      setNoteAudioError('');
      setViewingNote(note);
      if (note.musicTitle) {
        void startNoteAudio(note);
      } else {
        stopNoteAudio();
      }
    },
    [startNoteAudio, stopNoteAudio],
  );

  useEffect(() => {
    if (!active) stopNoteAudio();
  }, [active, stopNoteAudio]);

  useEffect(() => () => stopNoteAudio(), [stopNoteAudio]);

  const load = useCallback(
    async (mode: boolean | 'silent' = false) => {
      if (mode === true) setRefreshing(true);
      else if (mode === false) setLoading(true);
      try {
        const secondaryPromise = Promise.all([
          allPages<PersonRow>('/friends').catch(() => [] as PersonRow[]),
          api
            .authenticated<api.Page<MessageRequestRow>>(
              '/message-requests?direction=all&limit=30',
            )
            .catch(
              () =>
                ({
                  items: [],
                  nextCursor: null,
                }) as api.Page<MessageRequestRow>,
            ),
          api
            .authenticated<{ items: FriendNote[] }>('/notes')
            .catch(() => ({ items: [] as FriendNote[] })),
        ]);
        const page = await api.authenticated<api.Page<api.Conversation>>(
          '/conversations?limit=30',
        );
        const sorted = [...page.items].sort((a, b) => {
          const ta = Date.parse(
            a.updatedAt ?? a.lastMessage?.createdAt ?? a.createdAt ?? '',
          );
          const tb = Date.parse(
            b.updatedAt ?? b.lastMessage?.createdAt ?? b.createdAt ?? '',
          );
          return (
            (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0)
          );
        });
        setItems(sorted);
        setNextCursor(page.nextCursor);
        setError('');
        setLoading(false);
        const [friendRows, reqPage, notesRes] = await secondaryPromise;
        setFriends(friendRows.map(row => row.user));
        setRequests(reqPage.items);
        setNotes(notesRes.items ?? []);
      } catch (next) {
        if (next instanceof api.ApiError && next.status === 401) onExpired();
        else setError(api.errorMessage(next));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onExpired],
  );

  useEffect(() => {
    onUnreadCount?.(computeTotalUnreadCount(items));
  }, [items, onUnreadCount]);

  const hasLoadedRef = React.useRef(false);
  const prevActiveRef = React.useRef(active);
  const prevActiveConversationIdRef = React.useRef<string | null>(
    activeConversationId,
  );
  useEffect(() => {
    const previousConvId = prevActiveConversationIdRef.current;
    prevActiveConversationIdRef.current = activeConversationId;
    if (previousConvId && !sameId(previousConvId, activeConversationId)) {
      setItems(prev => {
        let changed = false;
        const next = prev.map(item => {
          if (sameId(item.id, previousConvId) && (item.unreadCount || 0) > 0) {
            changed = true;
            return { ...item, unreadCount: 0 };
          }
          return item;
        });
        return changed ? next : prev;
      });
    }
  }, [activeConversationId]);

  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = active;
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      void load(false);
      return;
    }
    if (active && !wasActive) {
      void load('silent');
    }
  }, [active, load]);

  const closeComposer = useCallback(() => {
    setComposing(false);
    setFriendFilter('');
    setComposeOtherUsers([]);
    setSelected([]);
    setGroupTitle('');
    setError('');
  }, []);

  const clearSearch = useCallback(() => {
    setQuery('');
    setSearchedMessages([]);
    setSearchedUsers([]);
    setSearchingMessages(false);
  }, []);

  const closeMusicPicker = useCallback(() => {
    stopNoteAudio();
    setNotePickingMusic(false);
    setNoteMusicQuery('');
    setNoteTracks(trendingTracks.current);
  }, [stopNoteAudio]);

  function changeMusicQuery(queryText: string) {
    if (noteAudio || noteAudioError) stopNoteAudio();
    setNoteMusicQuery(queryText);
  }

  const closeNoteModal = useCallback(() => {
    setNoteModalOpen(false);
    closeMusicPicker();
    setNoteError('');
  }, [closeMusicPicker]);

  useEffect(() => {
    if (!active || !composing) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeComposer();
      return true;
    });
    return () => sub.remove();
  }, [active, closeComposer, composing]);

  const activeConversationIdRef = React.useRef<string | null>(
    activeConversationId,
  );
  activeConversationIdRef.current = activeConversationId;
  const friendsRef = React.useRef<Peer[]>(friends);
  friendsRef.current = friends;
  const currentUserRef = React.useRef(currentUser);
  currentUserRef.current = currentUser;

  useEffect(() => {
    const socket = acquireChatSocket(onExpired);
    const offCreated = socket.on('message:created', (message: api.Message) => {
      let found = false;
      let missingGroupSenderName = false;
      setItems(prev => {
        const result = applyIncomingMessageToConversations(prev, message, {
          currentUser: currentUserRef.current,
          activeConversationId: activeConversationIdRef.current,
          friends: friendsRef.current,
        });
        found = result.found;
        missingGroupSenderName = result.missingGroupSenderName;
        return result.items;
      });
      if (!found || missingGroupSenderName) {
        void load('silent');
      }
    });
    const offUpdated = socket.on('message:updated', (message: api.Message) => {
      setItems(prev => applyMessageUpdatedToConversations(prev, message));
    });
    const offDeleted = socket.on('message:deleted', (message: api.Message) => {
      let needsUnreadSync = false;
      setItems(prev => {
        const result = applyMessageDeletedToConversations(
          prev,
          message,
          currentUserRef.current.id,
        );
        needsUnreadSync = result.needsUnreadSync;
        return result.items;
      });
      if (needsUnreadSync) {
        void load('silent');
      }
    });
    const offCleared = socket.on('conversation:history-cleared', () => {
      void load('silent');
    });
    const offDissolved = socket.on(
      'conversation:dissolved',
      (event: { conversationId: string }) => {
        setItems(prev => prev.filter(item => item.id !== event.conversationId));
        void load('silent');
      },
    );
    const offFriends = socket.on('friends:updated', () => {
      void load('silent');
    });
    return () => {
      offCreated();
      offUpdated();
      offDeleted();
      offCleared();
      offDissolved();
      offFriends();
      socket.release();
    };
  }, [currentUser.id, load, onExpired]);

  useEffect(() => {
    if (!active || !items.length) return;
    for (const item of items.slice(0, 3)) onPreload(item);
    const nextBatch = items.slice(3, 6);
    if (!nextBatch.length) return;
    const timer = setTimeout(() => {
      for (const item of nextBatch) onPreload(item);
    }, 300);
    return () => clearTimeout(timer);
  }, [active, items, onPreload]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.authenticated<api.Page<api.Conversation>>(
        `/conversations?limit=30&cursor=${encodeURIComponent(nextCursor)}`,
      );
      setItems(prev => [
        ...prev,
        ...page.items.filter(item => !prev.some(old => old.id === item.id)),
      ]);
      setNextCursor(page.nextCursor);
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setError(api.errorMessage(next));
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    const term = query.trim();
    if (!term) {
      setSearchedMessages([]);
      setSearchedUsers([]);
      setSearchingMessages(false);
      return;
    }
    if (term.length < 2) {
      setSearchedUsers([]);
    }
    let cancelled = false;
    setSearchingMessages(true);
    const timer = setTimeout(() => {
      const msgPromise = api
        .authenticated<{ items: SearchMessageHit[] }>(
          `/messages/search?query=${encodeURIComponent(term)}&limit=10`,
        )
        .then(res => {
          if (!cancelled) setSearchedMessages(res.items);
        })
        .catch(() => {
          if (!cancelled) setSearchedMessages([]);
        });
      const userPromise =
        term.length >= 2
          ? api
              .authenticated<{ items: (PersonRow | Peer)[] }>(
                `/users?query=${encodeURIComponent(term)}&limit=8`,
              )
              .then(res => {
                if (!cancelled) {
                  setSearchedUsers(
                    res.items.map(item => ('user' in item ? item.user : item)),
                  );
                }
              })
              .catch(() => {
                if (!cancelled) setSearchedUsers([]);
              })
          : Promise.resolve();
      void Promise.all([msgPromise, userPromise]).finally(() => {
        if (!cancelled) setSearchingMessages(false);
      });
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    const term = friendFilter.trim();
    if (!composing || conversationType !== 'direct' || term.length < 2) {
      setComposeOtherUsers([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void api
        .authenticated<{ items: (PersonRow | Peer)[] }>(
          `/users?query=${encodeURIComponent(term)}&limit=8`,
        )
        .then(res => {
          if (cancelled) return;
          const mapped = res.items
            .map(item => ('user' in item ? item.user : item))
            .filter(
              u => u.id !== currentUser.id && !friends.some(f => f.id === u.id),
            );
          setComposeOtherUsers(mapped);
        })
        .catch(() => {
          if (!cancelled) setComposeOtherUsers([]);
        });
    }, 240);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [composing, conversationType, friendFilter, friends, currentUser.id]);

  useEffect(() => {
    if (!notePickingMusic) return;
    const q = noteMusicQuery.trim();
    setNoteTracks(q ? null : trendingTracks.current);
    let cancelled = false;
    const filterLocalTracks = () => {
      const lower = q.toLowerCase();
      return (trendingTracks.current ?? FALLBACK_TRACKS).filter(
        t =>
          t.title.toLowerCase().includes(lower) ||
          t.artist.toLowerCase().includes(lower),
      );
    };
    const loadTracks = () => {
      void api
        .authenticated<{ items: MusicCatalogTrack[] }>(
          q
            ? `/notes/music/search?q=${encodeURIComponent(q)}`
            : '/notes/music/search',
        )
        .then(res => {
          if (cancelled) return;
          if (!q && res.items.length) trendingTracks.current = res.items;
          setNoteTracks(res.items.length > 0 ? res.items : filterLocalTracks());
        })
        .catch(next => {
          if (cancelled) return;
          if (next instanceof api.ApiError && next.status === 401) {
            onExpired();
            return;
          }
          setNoteTracks(filterLocalTracks());
        });
    };
    const timer = q ? setTimeout(loadTracks, 250) : undefined;
    if (!q) loadTracks();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [notePickingMusic, noteMusicQuery, onExpired]);

  const normalizedQuery = query.trim().toLocaleLowerCase('vi');

  const visibleItems = items
    .filter(item => {
      const isIncomingPending =
        item.messageRequest?.direction === 'incoming' &&
        item.messageRequest.status === 'pending';
      if (category === 'requests') return isIncomingPending;
      if (isIncomingPending) return false;
      const matchesQuery =
        !normalizedQuery ||
        conversationName(item)
          .toLocaleLowerCase('vi')
          .includes(normalizedQuery) ||
        (unwrapReplyPreviewBody(item.lastMessage?.body) ?? '')
          .toLocaleLowerCase('vi')
          .includes(normalizedQuery);
      const matchesCategory =
        category === 'all' ||
        (category === 'unread' && item.unreadCount > 0) ||
        (category === 'group' && item.type === 'group');
      return matchesQuery && matchesCategory;
    })
    .sort((a, b) => Number(b.type === 'self') - Number(a.type === 'self'));

  const matchingFriends = normalizedQuery
    ? friends.filter(
        friend =>
          friend.displayName
            .toLocaleLowerCase('vi')
            .includes(normalizedQuery) &&
          !visibleItems.some(
            conv => conv.type === 'direct' && conv.peer?.id === friend.id,
          ),
      )
    : [];

  const matchingNonFriends = normalizedQuery
    ? searchedUsers.filter(
        u =>
          u.id !== currentUser.id &&
          !friends.some(f => f.id === u.id) &&
          !visibleItems.some(
            conv => conv.type === 'direct' && conv.peer?.id === u.id,
          ),
      )
    : [];

  const visibleRequests = requests.filter(
    req =>
      req.direction !== 'outgoing' &&
      (!normalizedQuery ||
        req.user.displayName
          .toLocaleLowerCase('vi')
          .includes(normalizedQuery) ||
        (req.body ?? '').toLocaleLowerCase('vi').includes(normalizedQuery)),
  );

  const incomingRequestsCount =
    items.filter(
      item =>
        item.messageRequest?.direction === 'incoming' &&
        item.messageRequest.status === 'pending',
    ).length || requests.filter(req => req.direction !== 'outgoing').length;

  // Sort active friends strip: friends with notes first, then online, then most recent lastActiveAt
  const myNote = notes.find(n => n.user.id === currentUser.id);
  const friendNotes = notes.filter(n => n.user.id !== currentUser.id);
  const remainingFriends = friends
    .filter(peer => !friendNotes.some(n => n.user.id === peer.id))
    .sort((a, b) => {
      const aOnline = presence[a.id]?.online ? 1 : 0;
      const bOnline = presence[b.id]?.online ? 1 : 0;
      if (aOnline !== bOnline) return bOnline - aOnline;
      const aLast = presence[a.id]?.lastActiveAt
        ? Date.parse(presence[a.id].lastActiveAt ?? '')
        : 0;
      const bLast = presence[b.id]?.lastActiveAt
        ? Date.parse(presence[b.id].lastActiveAt ?? '')
        : 0;
      if (aLast !== bLast) return bLast - aLast;
      return a.displayName.localeCompare(b.displayName, 'vi');
    });

  const stripPeers: { peer: Peer; note?: FriendNote }[] = [
    ...friendNotes.map(n => ({ peer: n.user, note: n })),
    ...remainingFriends.map(peer => ({ peer, note: undefined })),
  ];

  function openNoteModal() {
    closeViewingNote();
    setNoteBody(myNote?.body ?? '');
    setNoteMusicTitle(myNote?.musicTitle ?? '');
    setNoteMusicArtist(myNote?.musicArtist ?? '');
    setNoteMusicUrl(myNote?.musicUrl ?? '');
    setNoteMusicPreviewUrl(myNote?.musicPreviewUrl ?? '');
    setNoteArtwork(
      trendingTracks.current?.find(
        track =>
          track.previewUrl && track.previewUrl === myNote?.musicPreviewUrl,
      )?.artworkUrl ?? null,
    );
    setNoteError('');
    setNoteModalOpen(true);
  }

  async function saveMyNote() {
    if (!noteBody.trim()) {
      setNoteError('Hãy viết một ghi chú ngắn.');
      return;
    }
    setNoteSaving(true);
    setNoteError('');
    try {
      const res = await api.authenticated<{ note: FriendNote }>(
        '/notes/me',
        {
          body: noteBody.trim(),
          ...(noteMusicTitle.trim()
            ? {
                musicTitle: noteMusicTitle.trim(),
                musicArtist: noteMusicArtist.trim() || undefined,
                musicUrl: noteMusicUrl.trim() || undefined,
                musicPreviewUrl: noteMusicPreviewUrl.trim() || undefined,
              }
            : {}),
        },
        'PUT',
      );
      setNotes(prev => [
        res.note,
        ...prev.filter(item => item.user.id !== currentUser.id),
      ]);
      closeNoteModal();
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setNoteError(api.errorMessage(next));
    } finally {
      setNoteSaving(false);
    }
  }

  async function deleteMyNote() {
    setNoteSaving(true);
    setNoteError('');
    try {
      await api.authenticated('/notes/me', undefined, 'DELETE');
      setNotes(prev => prev.filter(item => item.user.id !== currentUser.id));
      closeNoteModal();
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setNoteError(api.errorMessage(next));
    } finally {
      setNoteSaving(false);
    }
  }

  async function openDirectWithPeer(peerId: string) {
    const existing = items.find(
      item => item.type === 'direct' && item.peer?.id === peerId,
    );
    if (existing) {
      closeComposer();
      onOpen(existing);
      return;
    }
    try {
      const result = await api.authenticated<{
        conversation: api.Conversation;
      }>('/conversations', { type: 'direct', recipientId: peerId });
      closeComposer();
      onOpen(result.conversation);
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setError(api.errorMessage(next));
    }
  }

  async function openConversationById(
    conversationId: string,
    messageId?: string,
  ) {
    const existing = items.find(item => item.id === conversationId);
    if (existing) {
      onOpen(existing, messageId);
      return;
    }
    try {
      const result = await api.authenticated<{
        conversation: api.Conversation;
      }>(`/conversations/${conversationId}`);
      onOpen(result.conversation, messageId);
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setError(api.errorMessage(next));
    }
  }

  async function handleRequestAction(
    req: MessageRequestRow,
    action: 'accept' | 'reject' | 'cancel',
  ) {
    if (requestBusyId) return;
    setRequestBusyId(req.id);
    setError('');
    try {
      await api.authenticated(
        `/message-requests/${req.id}`,
        { action },
        'PATCH',
      );
      await load(true);
      if (action === 'accept') {
        setCategory('all');
        await openDirectWithPeer(req.user.id);
      }
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setError(api.errorMessage(next));
    } finally {
      setRequestBusyId('');
    }
  }

  async function openComposer() {
    setConversationType(category === 'group' ? 'group' : 'direct');
    setFriendFilter('');
    setComposeOtherUsers([]);
    setSelected([]);
    setGroupTitle('');
    setComposing(true);
    setError('');
    if (!friends.length) {
      setCreateBusy(true);
      try {
        const rows = await allPages<PersonRow>('/friends');
        setFriends(rows.map(row => row.user));
      } catch (next) {
        if (next instanceof api.ApiError && next.status === 401) onExpired();
        else setError(api.errorMessage(next));
      } finally {
        setCreateBusy(false);
      }
    }
  }

  const chosenPeers = selected
    .map(id => friends.find(peer => peer.id === id))
    .filter((peer): peer is Peer => !!peer);

  const autoGroupName = chosenPeers.length
    ? [currentUser.displayName, ...chosenPeers.map(p => p.displayName)]
        .filter(Boolean)
        .join(', ')
        .slice(0, 90)
    : '';

  async function createGroupConversation() {
    if (!selected.length) {
      setError('Chọn ít nhất một người bạn.');
      return;
    }
    const finalTitle = groupTitle.trim() || autoGroupName || 'Nhóm mới';
    setCreateBusy(true);
    setError('');
    try {
      const result = await api.authenticated<{
        conversation: api.Conversation;
      }>('/conversations', {
        type: 'group',
        title: finalTitle,
        memberIds: selected,
        clientRequestId: clientMessageId(),
      });
      closeComposer();
      await load();
      onOpen(result.conversation);
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setError(api.errorMessage(next));
    } finally {
      setCreateBusy(false);
    }
  }

  const filteredComposeFriends = friends.filter(peer =>
    peer.displayName
      .toLocaleLowerCase('vi')
      .includes(friendFilter.trim().toLocaleLowerCase('vi')),
  );

  if (composing)
    return (
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={insets.top + 112}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={[
            styles.composeConversation,
            { paddingBottom: Math.max(insets.bottom, 16) + 20 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.composeModeTabs}>
            {(
              [
                ['direct', 'Nhắn tin riêng', 'chats'],
                ['group', 'Tạo nhóm mới', 'people'],
              ] as const
            ).map(([key, label, icon]) => {
              const active = conversationType === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => {
                    setConversationType(key);
                    setSelected([]);
                  }}
                  style={[
                    styles.composeModeTab,
                    active && styles.composeModeTabActive,
                  ]}
                >
                  <NavIcon
                    name={icon}
                    color={active ? '#b75020' : '#7c6958'}
                    size={16}
                  />
                  <Text
                    style={[
                      styles.composeModeTabText,
                      active && styles.composeModeTabTextActive,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.composeIntroBlock}>
            <View style={styles.composeIconBox}>
              {conversationType === 'direct' ? (
                <UiGlyph name="compose" color="#b75020" size={20} />
              ) : (
                <NavIcon name="people" color="#b75020" size={20} />
              )}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.composeIntroTitle}>
                {conversationType === 'direct'
                  ? 'Bắt đầu cuộc trò chuyện'
                  : 'Tạo nhóm trò chuyện'}
              </Text>
              <Text style={styles.composeIntroDesc}>
                {conversationType === 'direct'
                  ? 'Chọn bạn bè hoặc tìm người dùng trên PingPong để nhắn tin ngay.'
                  : 'Chọn thành viên để tạo nhóm ngay — tên nhóm có thể đặt riêng hoặc tự động theo tên thành viên.'}
              </Text>
            </View>
          </View>

          {conversationType === 'group' && (
            <View style={{ marginBottom: 12 }}>
              <View style={styles.pickerHeading}>
                <Text style={styles.fieldLabel}>
                  Tên nhóm{' '}
                  <Text style={{ fontWeight: '400', color: '#846f5d' }}>
                    (không bắt buộc)
                  </Text>
                </Text>
                <Text style={styles.pickerCount}>
                  {groupTitle.trim().length}/200
                </Text>
              </View>
              <TextInput
                maxLength={200}
                onChangeText={setGroupTitle}
                placeholder={
                  autoGroupName
                    ? `Mặc định: ${autoGroupName}`
                    : 'Ví dụ: Nhóm đồ án, Hội bạn thân…'
                }
                placeholderTextColor="#846f5d"
                style={styles.input}
                value={groupTitle}
              />
            </View>
          )}

          <View style={[styles.searchBarCompact, { marginBottom: 12 }]}>
            <View style={{ marginRight: 8 }}>
              <UiGlyph name="search" color="#846f5d" size={16} />
            </View>
            <TextInput
              accessibilityLabel="Tìm người nhận"
              onChangeText={setFriendFilter}
              placeholder={
                conversationType === 'direct'
                  ? 'Tìm bạn bè hoặc người dùng trên PingPong…'
                  : 'Tìm bạn bè để thêm vào nhóm…'
              }
              placeholderTextColor="#846f5d"
              style={styles.searchInput}
              value={friendFilter}
            />
          </View>

          {conversationType === 'group' && chosenPeers.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.composeChosenStrip}
            >
              {chosenPeers.map(peer => (
                <Pressable
                  key={peer.id}
                  onPress={() =>
                    setSelected(prev => prev.filter(id => id !== peer.id))
                  }
                  style={styles.composeChosenChip}
                >
                  <Avatar peer={peer} size={22} />
                  <Text numberOfLines={1} style={styles.composeChosenChipText}>
                    {peer.displayName}
                  </Text>
                  <Text style={{ color: '#846f5d', fontSize: 13 }}>×</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          <View style={[styles.pickerHeading, { marginBottom: 6 }]}>
            <Text style={styles.composeListLabel}>
              {conversationType === 'direct'
                ? `Bạn bè (${filteredComposeFriends.length})`
                : 'Danh sách bạn bè'}
            </Text>
            {conversationType === 'group' && (
              <Text style={styles.pickerCount}>
                Đã chọn {selected.length}/{GROUP_MEMBER_LIMIT - 1}
              </Text>
            )}
          </View>

          {createBusy && !friends.length ? (
            <ActivityIndicator color="#b75020" style={styles.inlineLoader} />
          ) : (
            <View style={styles.composePickerBox}>
              {filteredComposeFriends.map(friend => {
                const checked = selected.includes(friend.id);
                return conversationType === 'direct' ? (
                  <Pressable
                    key={friend.id}
                    onPress={() => void openDirectWithPeer(friend.id)}
                    style={styles.friendPickerRow}
                  >
                    <Avatar peer={friend} size={40} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.personName}>
                        {friend.displayName}
                      </Text>
                      <Text style={styles.personPresence}>
                        Bạn bè · Nhấn để nhắn tin
                      </Text>
                    </View>
                    <Text style={styles.composePeerArrow}>Nhắn tin →</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    key={friend.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    onPress={() =>
                      setSelected(previous => {
                        if (checked)
                          return previous.filter(value => value !== friend.id);
                        return [...previous, friend.id].slice(
                          0,
                          GROUP_MEMBER_LIMIT - 1,
                        );
                      })
                    }
                    style={[
                      styles.friendPickerRow,
                      checked && styles.friendPickerRowSelected,
                    ]}
                  >
                    <Avatar peer={friend} size={40} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.personName}>
                        {friend.displayName}
                      </Text>
                      <Text style={styles.personPresence}>
                        {checked ? 'Đã chọn vào nhóm' : 'Nhấn để thêm vào nhóm'}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.checkbox,
                        checked && styles.checkboxChecked,
                      ]}
                    >
                      <Text style={styles.checkboxText}>
                        {checked ? '✓' : ''}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
              {conversationType === 'direct' &&
                composeOtherUsers.length > 0 && (
                  <>
                    <Text style={styles.searchSectionTitle}>
                      MỌI NGƯỜI TRÊN PINGPONG
                    </Text>
                    {composeOtherUsers.map(peer => (
                      <Pressable
                        key={peer.id}
                        onPress={() => void openDirectWithPeer(peer.id)}
                        style={styles.friendPickerRow}
                      >
                        <Avatar peer={peer} size={40} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.personName}>
                            {peer.displayName}
                          </Text>
                          <Text style={styles.personPresence}>
                            Chưa kết bạn · Nhấn để nhắn tin
                          </Text>
                        </View>
                        <Text style={styles.composePeerArrow}>Nhắn tin →</Text>
                      </Pressable>
                    ))}
                  </>
                )}
              {!filteredComposeFriends.length && !composeOtherUsers.length && (
                <View style={styles.emptyInline}>
                  <Text style={styles.empty}>
                    {friends.length
                      ? 'Không tìm thấy người phù hợp. Hãy thử từ khóa khác.'
                      : 'Nhập ít nhất 2 ký tự ở ô tìm kiếm để tìm người dùng và nhắn tin.'}
                  </Text>
                </View>
              )}
            </View>
          )}

          {!!error && (
            <View style={{ marginTop: 10 }}>
              <InlineNotice message={error} />
            </View>
          )}

          <View style={styles.composeFooterRow}>
            <Pressable onPress={closeComposer} style={styles.smallSecondary}>
              <Text style={styles.smallSecondaryText}>Hủy</Text>
            </Pressable>
            {conversationType === 'group' && (
              <Pressable
                disabled={createBusy || !selected.length}
                onPress={() => void createGroupConversation()}
                style={[
                  styles.smallPrimary,
                  (createBusy || !selected.length) && styles.disabled,
                ]}
              >
                {createBusy ? (
                  <ActivityIndicator color="white" size="small" />
                ) : (
                  <Text style={styles.smallPrimaryText}>
                    {selected.length > 0
                      ? `Tạo nhóm (${selected.length})`
                      : 'Tạo nhóm'}
                  </Text>
                )}
              </Pressable>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );

  return (
    <View style={styles.threadCardInner}>
      <View style={[styles.sectionHeadingRow, styles.threadHeadingRow]}>
        <Text style={[styles.sectionTitle, { flex: 1 }]}>Đoạn chat</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {onOpenAutoReply && (
            <Pressable
              accessibilityLabel={
                autoReplyEnabled
                  ? 'Phản hồi tự động đang bật — Nhấn để cài đặt'
                  : 'Cài đặt phản hồi tự động'
              }
              accessibilityRole="button"
              onPress={onOpenAutoReply}
              style={({ pressed }) => [
                {
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: autoReplyEnabled ? '#e7f6ed' : '#faf3ea',
                  borderWidth: 1,
                  borderColor: autoReplyEnabled ? '#a8dcbe' : '#e6d8c7',
                },
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={{
                  fontSize: 16,
                  color: autoReplyEnabled ? '#16653b' : '#7a5c44',
                }}
              >
                ⏱
              </Text>
              {autoReplyEnabled && (
                <View
                  style={{
                    position: 'absolute',
                    top: 5,
                    right: 5,
                    width: 7,
                    height: 7,
                    borderRadius: 4,
                    backgroundColor: '#189855',
                  }}
                />
              )}
            </Pressable>
          )}
          <Pressable
            accessibilityLabel="Tin nhắn mới hoặc tạo nhóm"
            accessibilityRole="button"
            onPress={() => void openComposer()}
            style={({ pressed }) => [styles.newChat, pressed && styles.pressed]}
          >
            <UiGlyph name="compose" color="#ffffff" size={18} />
          </Pressable>
        </View>
      </View>

      <View style={styles.conversationTools}>
        <View style={styles.searchBarCompact}>
          <View style={{ marginRight: 8 }}>
            <UiGlyph name="search" color="#897e73" size={16} />
          </View>
          <TextInput
            accessibilityLabel="Tìm cuộc trò chuyện, bạn bè và tin nhắn"
            onChangeText={setQuery}
            placeholder="Tìm bạn bè, nhóm và tin nhắn…"
            placeholderTextColor="#897e73"
            style={styles.searchInput}
            value={query}
          />
          {!!query && (
            <Pressable
              accessibilityLabel="Xóa từ khóa tìm kiếm"
              onPress={clearSearch}
              style={{ paddingHorizontal: 6, paddingVertical: 4 }}
            >
              <Text style={{ color: '#8c7662', fontSize: 18 }}>×</Text>
            </Pressable>
          )}
        </View>

        {!normalizedQuery && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.notesList}
          >
            <Pressable
              accessibilityLabel={
                myNote ? `Sửa ghi chú: ${myNote.body}` : 'Tạo ghi chú mới'
              }
              accessibilityRole="button"
              onPress={() => {
                if (myNote?.musicTitle) openViewingNote(myNote);
                else openNoteModal();
              }}
              style={[styles.notePerson, styles.notePersonMine]}
            >
              <View style={styles.noteBubbleWrap}>
                <View
                  style={[
                    styles.noteBubble,
                    !myNote && styles.noteBubblePlaceholder,
                  ]}
                >
                  <Text
                    numberOfLines={myNote ? 2 : 1}
                    style={styles.noteBubbleText}
                  >
                    {myNote?.body ?? 'Ghi chú…'}
                  </Text>
                  {!!myNote?.musicTitle && (
                    <Text numberOfLines={1} style={styles.noteBubbleMusic}>
                      ♫ {myNote.musicTitle}
                    </Text>
                  )}
                </View>
                <View style={styles.noteBubblePointer} />
              </View>
              <View style={styles.presenceAvatar}>
                <Avatar peer={currentUser} size={38} circular />
                <View style={styles.noteAddBadge}>
                  <UiGlyph name="plus" color="#ffffff" size={10} />
                </View>
              </View>
              <Text numberOfLines={1} style={styles.activeFriendName}>
                Tin của bạn
              </Text>
            </Pressable>

            {stripPeers.slice(0, 15).map(({ peer: friend, note }) => {
              const badge = presenceBadge(presence[friend.id]);
              const isOnline = !!presence[friend.id]?.online;
              return (
                <Pressable
                  key={friend.id}
                  accessibilityLabel={`Nhắn tin với ${friend.displayName}`}
                  accessibilityRole="button"
                  onPressIn={() => {
                    const existing = items.find(
                      item =>
                        item.type === 'direct' && item.peer?.id === friend.id,
                    );
                    if (existing) onPreload(existing);
                  }}
                  onPress={() => {
                    if (note) openViewingNote(note);
                    else void openDirectWithPeer(friend.id);
                  }}
                  style={styles.notePerson}
                >
                  {note ? (
                    <View style={styles.noteBubbleWrap}>
                      <View style={styles.noteBubble}>
                        <Text numberOfLines={2} style={styles.noteBubbleText}>
                          {note.body}
                        </Text>
                        {!!note.musicTitle && (
                          <Text
                            numberOfLines={1}
                            style={styles.noteBubbleMusic}
                          >
                            ♫ {note.musicTitle}
                          </Text>
                        )}
                      </View>
                      <View style={styles.noteBubblePointer} />
                    </View>
                  ) : (
                    <View style={styles.noteBubbleSpacer} />
                  )}
                  <View style={styles.presenceAvatar}>
                    <Avatar peer={friend} size={38} circular />
                    {isOnline ? (
                      <View style={styles.presenceDot} />
                    ) : badge ? (
                      <View style={styles.presenceLastActivePill}>
                        <Text
                          numberOfLines={1}
                          style={styles.presenceLastActiveText}
                        >
                          {badge}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text numberOfLines={1} style={styles.activeFriendName}>
                    {friend.displayName}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        <View style={styles.chipRow}>
          {(
            [
              ['all', 'Tất cả'],
              ['unread', 'Chưa đọc'],
              ['group', 'Nhóm'],
              ['requests', 'Chờ'],
            ] as const
          ).map(([key, label]) => (
            <Pressable
              key={key}
              onPress={() => setCategory(key)}
              style={[styles.chip, category === key && styles.chipActive]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.chipText,
                  category === key && styles.chipTextActive,
                ]}
              >
                {label}
              </Text>
              {key === 'requests' && incomingRequestsCount > 0 && (
                <View style={styles.chipBadge}>
                  <Text style={styles.chipBadgeText}>
                    {incomingRequestsCount > 99 ? '99+' : incomingRequestsCount}
                  </Text>
                </View>
              )}
            </Pressable>
          ))}
        </View>
      </View>

      {!!error && (
        <View style={styles.listNotice}>
          <InlineNotice message={error} onRetry={() => void load()} />
        </View>
      )}

      {loading ? (
        <Centered label="Đang tải đoạn chat…" />
      ) : category === 'requests' &&
        !visibleItems.length &&
        visibleRequests.length > 0 ? (
        <FlatList
          data={visibleRequests}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.conversationList}
          refreshControl={
            <RefreshControl
              colors={['#b75020']}
              refreshing={refreshing}
              onRefresh={() => void load(true)}
              tintColor="#b75020"
            />
          }
          renderItem={({ item }) => (
            <View style={styles.requestCard}>
              <View style={styles.requestHeader}>
                <Avatar peer={item.user} size={44} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={styles.conversationName}>
                    {item.user.displayName}
                  </Text>
                  <Text style={styles.personPresence}>
                    {item.direction === 'outgoing'
                      ? 'Bạn đã gửi tin nhắn chờ'
                      : 'Đã gửi tin nhắn chờ cho bạn'}
                  </Text>
                </View>
              </View>
              {!!item.body && (
                <Text style={styles.requestPreview}>{item.body}</Text>
              )}
              {item.direction !== 'outgoing' && item.risk?.suspicious && (
                <View
                  style={{
                    alignSelf: 'flex-start',
                    marginTop: 6,
                    marginBottom: 4,
                    paddingHorizontal: 9,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: '#fff1ee',
                    borderWidth: 1,
                    borderColor: '#ebb9ae',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: '700',
                      color: '#9c2216',
                    }}
                  >
                    ⚠ Cảnh báo AI ·{' '}
                    {item.risk.categoryLabel ?? 'Có dấu hiệu đáng ngờ'}
                  </Text>
                </View>
              )}
              <View style={styles.requestActions}>
                <Pressable
                  disabled={!!requestBusyId}
                  onPress={() => void openDirectWithPeer(item.user.id)}
                  style={styles.smallSecondary}
                >
                  <Text style={styles.smallSecondaryText}>Mở đoạn chat</Text>
                </Pressable>
                {item.direction !== 'outgoing' && (
                  <Pressable
                    disabled={!!requestBusyId}
                    onPress={() => void handleRequestAction(item, 'accept')}
                    style={styles.smallPrimary}
                  >
                    <Text style={styles.smallPrimaryText}>Chấp nhận</Text>
                  </Pressable>
                )}
                <Pressable
                  disabled={!!requestBusyId}
                  onPress={() =>
                    void handleRequestAction(
                      item,
                      item.direction === 'outgoing' ? 'cancel' : 'reject',
                    )
                  }
                  style={styles.smallSecondary}
                >
                  <Text style={styles.smallSecondaryText}>
                    {item.direction === 'outgoing' ? 'Thu hồi' : 'Từ chối'}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        />
      ) : (
        <FlatList
          data={visibleItems}
          keyExtractor={item => item.id}
          refreshControl={
            <RefreshControl
              colors={['#b75020']}
              refreshing={refreshing}
              onRefresh={() => void load(true)}
              tintColor="#b75020"
            />
          }
          ListFooterComponent={
            <>
              {normalizedQuery && matchingFriends.length > 0 && (
                <View style={{ marginTop: 8 }}>
                  <Text style={styles.searchSectionTitle}>BẠN BÈ</Text>
                  {matchingFriends.slice(0, 6).map(friend => (
                    <Pressable
                      key={friend.id}
                      onPress={() => void openDirectWithPeer(friend.id)}
                      style={styles.conversation}
                    >
                      <View style={styles.presenceAvatar}>
                        <Avatar peer={friend} size={46} circular />
                        {presence[friend.id]?.online && (
                          <View style={styles.presenceDot} />
                        )}
                      </View>
                      <View style={styles.conversationBody}>
                        <Text numberOfLines={1} style={styles.conversationName}>
                          {friend.displayName}
                        </Text>
                        <Text style={styles.preview}>
                          {presenceLabel(presence[friend.id]) ||
                            'Nhấn để bắt đầu trò chuyện'}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}
              {normalizedQuery && matchingNonFriends.length > 0 && (
                <View style={{ marginTop: 8 }}>
                  <Text style={styles.searchSectionTitle}>
                    MỌI NGƯỜI TRÊN PINGPONG
                  </Text>
                  {matchingNonFriends.slice(0, 6).map(peer => (
                    <Pressable
                      key={peer.id}
                      onPress={() => {
                        clearSearch();
                        void openDirectWithPeer(peer.id);
                      }}
                      style={styles.conversation}
                    >
                      <Avatar peer={peer} size={46} circular />
                      <View style={styles.conversationBody}>
                        <Text numberOfLines={1} style={styles.conversationName}>
                          {peer.displayName}
                        </Text>
                        <Text style={styles.preview}>
                          Chưa kết bạn · Nhấn để nhắn tin
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}
              {normalizedQuery &&
                (searchingMessages || searchedMessages.length > 0) && (
                  <View style={{ marginTop: 8 }}>
                    <Text style={styles.searchSectionTitle}>
                      TIN NHẮN PHÙ HỢP
                    </Text>
                    {searchingMessages && !searchedMessages.length && (
                      <ActivityIndicator
                        color="#b75020"
                        style={{ marginVertical: 10 }}
                      />
                    )}
                    {searchedMessages.map(hit => {
                      const conv = items.find(c => c.id === hit.conversationId);
                      const convTitle = conv
                        ? conversationName(conv)
                        : 'Cuộc trò chuyện';
                      return (
                        <Pressable
                          key={hit.id}
                          onPress={() =>
                            void openConversationById(
                              hit.conversationId,
                              hit.id,
                            )
                          }
                          style={styles.conversation}
                        >
                          <Avatar
                            peer={{
                              id: conv?.peer?.id ?? hit.conversationId,
                              displayName: convTitle,
                              avatarUrl: conv?.peer?.avatarUrl,
                            }}
                            size={44}
                            circular={!!conv?.peer?.avatarUrl}
                          />
                          <View style={styles.conversationBody}>
                            <View style={styles.rowBetween}>
                              <Text
                                numberOfLines={1}
                                style={styles.conversationName}
                              >
                                {convTitle}
                              </Text>
                              <Text style={styles.messageTime}>
                                {shortTime(hit.createdAt)}
                              </Text>
                            </View>
                            <Text numberOfLines={2} style={styles.preview}>
                              {hit.body}
                            </Text>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              {nextCursor && !normalizedQuery && (
                <Pressable
                  disabled={loadingMore}
                  onPress={() => void loadMore()}
                  style={[styles.loadOlder, { marginTop: 12 }]}
                >
                  {loadingMore ? (
                    <ActivityIndicator color="#b75020" size="small" />
                  ) : (
                    <Text style={styles.loadOlderText}>Xem thêm</Text>
                  )}
                </Pressable>
              )}
            </>
          }
          ListEmptyComponent={
            matchingFriends.length > 0 ||
            matchingNonFriends.length > 0 ||
            searchedMessages.length > 0 ||
            searchingMessages ? undefined : (
              <View style={styles.emptyInline}>
                <Text style={styles.empty}>
                  {category === 'requests'
                    ? normalizedQuery
                      ? 'Không tìm thấy tin nhắn chờ phù hợp.'
                      : 'Chưa có tin nhắn chờ nào từ người lạ.'
                    : normalizedQuery
                      ? 'Không tìm thấy cuộc trò chuyện, bạn bè hay tin nhắn phù hợp.'
                      : category === 'unread'
                        ? 'Bạn đã đọc hết tin nhắn.'
                        : category === 'group'
                          ? 'Chưa có cuộc trò chuyện nhóm.'
                          : 'Chưa có đoạn chat. Chọn nút soạn tin để bắt đầu.'}
                </Text>
              </View>
            )
          }
          contentContainerStyle={styles.conversationList}
          renderItem={({ item }) => {
            const title = conversationName(item);
            const peerPresence = item.peer ? presence[item.peer.id] : undefined;
            const badge = item.peer ? presenceBadge(peerPresence) : '';
            return (
              <Pressable
                accessibilityHint="Mở cuộc trò chuyện"
                accessibilityLabel={`${title}${
                  item.unreadCount
                    ? `, ${item.unreadCount} tin nhắn chưa đọc`
                    : ''
                }`}
                accessibilityRole="button"
                onPressIn={() => onPreload(item)}
                onPress={() => onOpen(item)}
                style={({ pressed }) => [
                  styles.conversation,
                  styles.threadRow,
                  pressed && styles.conversationPressed,
                ]}
              >
                <View style={styles.presenceAvatar}>
                  {item.type === 'self' ? (
                    <CloudAvatar size={42} />
                  ) : (
                    <Avatar
                      peer={{
                        id: item.peer?.id ?? item.id,
                        displayName: title,
                        avatarUrl: item.peer?.avatarUrl,
                      }}
                      size={42}
                    />
                  )}
                  {peerPresence?.online ? (
                    <View style={styles.presenceDot} />
                  ) : badge ? (
                    <View style={styles.presenceLastActivePill}>
                      <Text
                        numberOfLines={1}
                        style={styles.presenceLastActiveText}
                      >
                        {badge}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <View style={[styles.conversationBody, styles.threadRowBody]}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.conversationName,
                        !!item.unreadCount && styles.threadNameUnread,
                        { flexShrink: 1 },
                      ]}
                    >
                      {title}
                    </Text>
                    {item.messageRequest?.direction === 'incoming' &&
                      item.messageRequest.risk?.suspicious && (
                        <View
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 1.5,
                            borderRadius: 999,
                            backgroundColor: '#fdebe7',
                            borderWidth: 1,
                            borderColor: '#ebb8ae',
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 10,
                              fontWeight: '800',
                              color: '#a8281c',
                            }}
                          >
                            Cảnh báo AI
                          </Text>
                        </View>
                      )}
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.preview,
                      !!item.unreadCount && styles.previewUnread,
                    ]}
                  >
                    {threadPreviewText(item, currentUser.id)}
                  </Text>
                </View>
                {!!item.unreadCount && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>
                      {item.unreadCount > 99 ? '99+' : item.unreadCount}
                    </Text>
                  </View>
                )}
              </Pressable>
            );
          }}
        />
      )}

      <Modal
        animationType="fade"
        transparent
        visible={noteModalOpen}
        onRequestClose={() => {
          if (notePickingMusic) closeMusicPicker();
          else closeNoteModal();
        }}
      >
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <Pressable style={styles.sheetBackdrop} onPress={closeNoteModal}>
            <Pressable
              style={[
                styles.noteComposerModal,
                { paddingBottom: sheetBottomPadding },
              ]}
              onPress={() => {}}
            >
              {notePickingMusic ? (
                <View style={{ padding: 16 }}>
                  <View style={styles.noteMusicSearchRow}>
                    <View style={[styles.searchBarCompact, { flex: 1 }]}>
                      <View style={{ marginRight: 8 }}>
                        <UiGlyph name="search" color="#7c828d" size={16} />
                      </View>
                      <TextInput
                        accessibilityLabel="Tìm kiếm nhạc"
                        autoFocus
                        onChangeText={changeMusicQuery}
                        placeholder="Tìm kiếm nhạc"
                        placeholderTextColor="#888e99"
                        style={styles.searchInput}
                        value={noteMusicQuery}
                      />
                      {!!noteMusicQuery && (
                        <Pressable
                          accessibilityLabel="Xóa tìm kiếm nhạc"
                          onPress={() => changeMusicQuery('')}
                          style={{ paddingHorizontal: 6, paddingVertical: 4 }}
                        >
                          <Text style={{ color: '#8c7662', fontSize: 18 }}>
                            ×
                          </Text>
                        </Pressable>
                      )}
                    </View>
                    <Pressable
                      onPress={closeMusicPicker}
                      style={{ paddingHorizontal: 10, paddingVertical: 6 }}
                    >
                      <Text
                        style={{
                          color: '#b75020',
                          fontSize: 15,
                          fontWeight: '700',
                        }}
                      >
                        Hủy
                      </Text>
                    </Pressable>
                  </View>
                  {!!noteAudioError && (
                    <Text style={styles.fieldError}>{noteAudioError}</Text>
                  )}
                  <ScrollView
                    keyboardShouldPersistTaps="handled"
                    style={{ maxHeight: 320, marginTop: 10 }}
                  >
                    {noteTracks === null ? (
                      <ActivityIndicator
                        color="#a44b35"
                        style={styles.emptyInline}
                      />
                    ) : noteTracks.length === 0 ? (
                      <View style={styles.emptyInline}>
                        <Text style={styles.empty}>
                          Không tìm thấy bài hát phù hợp.
                        </Text>
                      </View>
                    ) : (
                      noteTracks.map(track => (
                        <NoteTrackRow
                          key={track.id}
                          track={track}
                          preview={
                            noteAudio?.trackId === track.id
                              ? noteAudio.status
                              : undefined
                          }
                          onPreview={() => {
                            if (noteAudio?.trackId === track.id)
                              stopNoteAudio();
                            else void startNoteAudio(track);
                          }}
                          onSelect={() => {
                            setNoteMusicTitle(track.title);
                            setNoteMusicArtist(track.artist);
                            setNoteMusicUrl(track.trackUrl ?? '');
                            setNoteMusicPreviewUrl(track.previewUrl ?? '');
                            setNoteArtwork(track.artworkUrl);
                            closeMusicPicker();
                          }}
                        />
                      ))
                    )}
                  </ScrollView>
                </View>
              ) : (
                <ScrollView
                  bounces={false}
                  contentContainerStyle={{ padding: 20 }}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={styles.rowBetween}>
                    <View>
                      <Text style={styles.noteKicker}>GHI CHÚ 24 GIỜ</Text>
                      <Text style={styles.noteComposerTitle}>
                        Bạn đang nghĩ gì?
                      </Text>
                    </View>
                    <Pressable
                      onPress={closeNoteModal}
                      style={styles.noteCloseBtn}
                    >
                      <UiGlyph name="close" color="#5d493f" size={16} />
                    </Pressable>
                  </View>

                  <Text style={styles.fieldLabel}>Nội dung</Text>
                  <View style={{ position: 'relative' }}>
                    <TextInput
                      maxLength={80}
                      multiline
                      onChangeText={setNoteBody}
                      placeholder="Chia sẻ một điều ngắn gọn…"
                      placeholderTextColor="#8c7662"
                      style={styles.noteTextarea}
                      value={noteBody}
                    />
                    <Text style={styles.noteCharCounter}>
                      {noteBody.length}/80
                    </Text>
                  </View>

                  {noteMusicTitle ? (
                    <View style={styles.noteSelectedSongCard}>
                      <TrackArtwork uri={noteArtwork} />
                      <View style={{ flex: 1 }}>
                        <Text numberOfLines={1} style={styles.conversationName}>
                          {noteMusicTitle}
                        </Text>
                        <Text numberOfLines={1} style={styles.personPresence}>
                          {noteMusicArtist || 'Bài hát đính kèm'}
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => setNotePickingMusic(true)}
                        style={styles.smallSecondary}
                      >
                        <Text style={styles.smallSecondaryText}>Đổi bài</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setNoteMusicTitle('');
                          setNoteMusicArtist('');
                          setNoteMusicUrl('');
                          setNoteMusicPreviewUrl('');
                          setNoteArtwork(null);
                        }}
                        style={styles.noteCloseBtn}
                      >
                        <UiGlyph name="close" color="#7c3b29" size={14} />
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => setNotePickingMusic(true)}
                      style={styles.noteMusicToggleBtn}
                    >
                      <UiGlyph name="music" color="#a44b35" size={18} />
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{
                            color: '#533f35',
                            fontSize: 13.5,
                            fontWeight: '700',
                          }}
                        >
                          Thêm bài hát
                        </Text>
                        <Text style={{ color: '#75645b', fontSize: 11.5 }}>
                          Tìm kiếm và đính kèm bài hát yêu thích
                        </Text>
                      </View>
                    </Pressable>
                  )}

                  {!!noteError && (
                    <Text style={styles.fieldError}>{noteError}</Text>
                  )}

                  <View style={styles.noteFooterActions}>
                    {myNote && (
                      <Pressable
                        disabled={noteSaving}
                        onPress={() => void deleteMyNote()}
                        style={styles.noteDeleteBtn}
                      >
                        <UiGlyph name="trash" color="#a2342f" size={15} />
                        <Text style={styles.noteDeleteBtnText}>Xóa</Text>
                      </Pressable>
                    )}
                    <Pressable
                      disabled={noteSaving || !noteBody.trim()}
                      onPress={() => void saveMyNote()}
                      style={[
                        styles.noteSaveBtn,
                        (noteSaving || !noteBody.trim()) && styles.disabled,
                      ]}
                    >
                      <Text style={styles.noteSaveBtnText}>
                        {noteSaving ? 'Đang lưu…' : 'Chia sẻ ghi chú'}
                      </Text>
                    </Pressable>
                  </View>
                </ScrollView>
              )}
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        animationType="fade"
        onRequestClose={closeViewingNote}
        transparent
        visible={!!viewingNote}
      >
        <Pressable onPress={closeViewingNote} style={styles.sheetBackdrop}>
          <Pressable
            onPress={() => undefined}
            style={[styles.noteComposerModal, { padding: 20 }]}
          >
            {viewingNote && (
              <>
                <View style={styles.rowBetween}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      flex: 1,
                    }}
                  >
                    <Avatar peer={viewingNote.user} size={40} circular />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={styles.noteComposerTitle}>
                        {viewingNote.user.id === currentUser.id
                          ? 'Ghi chú của bạn'
                          : viewingNote.user.displayName}
                      </Text>
                      <Text style={styles.personPresence}>Ghi chú 24 giờ</Text>
                    </View>
                  </View>
                  <Pressable
                    accessibilityLabel="Đóng ghi chú"
                    onPress={closeViewingNote}
                    style={styles.noteCloseBtn}
                  >
                    <UiGlyph name="close" color="#5d493f" size={16} />
                  </Pressable>
                </View>

                <Text
                  style={{
                    marginTop: 14,
                    fontSize: 16,
                    lineHeight: 23,
                    color: '#2c1e14',
                    fontWeight: '500',
                  }}
                >
                  {viewingNote.body}
                </Text>

                {!!viewingNote.musicTitle && (
                  <View
                    style={[styles.noteSelectedSongCard, { marginTop: 14 }]}
                  >
                    <View style={styles.noteTrackArt}>
                      <UiGlyph name="music" color="#a44b35" size={18} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={styles.conversationName}>
                        {viewingNote.musicTitle}
                      </Text>
                      <Text numberOfLines={1} style={styles.personPresence}>
                        {viewingNote.musicArtist || 'Bài hát đính kèm'}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityLabel={
                        playingNoteAudio ? 'Dừng nghe nhạc' : 'Nghe thử bài hát'
                      }
                      disabled={loadingNoteAudio}
                      onPress={() => {
                        if (playingNoteAudio) stopNoteAudio();
                        else void startNoteAudio(viewingNote);
                      }}
                      style={styles.smallSecondary}
                    >
                      {loadingNoteAudio ? (
                        <ActivityIndicator color="#a44b35" size="small" />
                      ) : (
                        <Text style={styles.smallSecondaryText}>
                          {playingNoteAudio ? 'Dừng' : 'Nghe thử'}
                        </Text>
                      )}
                    </Pressable>
                  </View>
                )}

                {!!noteAudioError && (
                  <Text
                    style={{
                      marginTop: 8,
                      fontSize: 12.5,
                      color: '#a2342f',
                    }}
                  >
                    {noteAudioError}
                  </Text>
                )}

                <View style={[styles.noteFooterActions, { marginTop: 16 }]}>
                  {!!viewingNote.musicUrl && (
                    <Pressable
                      onPress={() => {
                        const url = viewingNote.musicUrl;
                        if (url) void Linking.openURL(url).catch(() => {});
                      }}
                      style={styles.smallSecondary}
                    >
                      <Text style={styles.smallSecondaryText}>Mở bài hát</Text>
                    </Pressable>
                  )}
                  {viewingNote.user.id === currentUser.id ? (
                    <Pressable
                      onPress={openNoteModal}
                      style={styles.noteSaveBtn}
                    >
                      <Text style={styles.noteSaveBtnText}>Sửa ghi chú</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() => {
                        const peerId = viewingNote.user.id;
                        closeViewingNote();
                        void openDirectWithPeer(peerId);
                      }}
                      style={styles.noteSaveBtn}
                    >
                      <Text style={styles.noteSaveBtnText}>Nhắn tin</Text>
                    </Pressable>
                  )}
                </View>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
