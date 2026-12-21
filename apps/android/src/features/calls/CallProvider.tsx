import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AppState,
  PermissionsAndroid,
  Platform,
  Vibration,
  type Permission,
} from 'react-native';
import Sound from 'react-native-nitro-sound';
import * as api from '../../api';
import { acquireChatSocket } from '../../realtime';
import { clientMessageId } from '../../utils';
import { AudioRoute } from './audio-route';
import { nativePush, useAndroidPush } from '../../push';
import {
  applyCall,
  canJoin,
  findParticipant,
  isInvited,
  isOpen,
  normalizeId,
  resolveHangupAction,
  sameId,
  type Call,
  type CallType,
} from './call-model';
import { CallScreen } from './CallScreen';
import {
  WebRtcRoom,
  type CallConnectionState,
  type MediaCredentials,
} from './webrtc-room';

interface CallResponse {
  call: Call;
  media?: MediaCredentials;
}
type StartCall = (conversation: api.Conversation, type: CallType) => void;
const CallContext = createContext<{ start: StartCall; busy: boolean }>({
  start: () => {},
  busy: false,
});
export const useCalls = () => useContext(CallContext);

async function permissions(type: CallType) {
  if (Platform.OS !== 'android') return;
  const required: Permission[] = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
  if (type === 'video') required.push(PermissionsAndroid.PERMISSIONS.CAMERA);
  const result = await PermissionsAndroid.requestMultiple(required);
  if (
    required.some(
      permission => result[permission] !== PermissionsAndroid.RESULTS.GRANTED,
    )
  ) {
    throw new Error(
      'Hãy cấp quyền micro' +
        (type === 'video' ? ' và camera' : '') +
        ' trong cài đặt để tham gia cuộc gọi.',
    );
  }
}

function failureMessage(error: unknown) {
  if (error instanceof api.ApiError) {
    if (error.code === 'CALL_ALREADY_OPEN')
      return 'Cuộc trò chuyện đang có cuộc gọi. Hãy thử lại sau.';
    if (error.code === 'USER_BUSY')
      return 'Người nhận hoặc bạn hiện đang bận trong một cuộc gọi khác.';
    if (error.code === 'REQUEST_TIMEOUT')
      return 'Yêu cầu xử lý quá lâu. Vui lòng thử lại sau.';
    if (error.status === 0) return 'Mất kết nối mạng. Vui lòng thử lại.';
    if (error.status === 409)
      return 'Trạng thái cuộc gọi đã thay đổi. Hãy thử lại.';
    return 'Không thể xử lý cuộc gọi. Vui lòng thử lại.';
  }
  return error instanceof Error ? error.message : 'Không thể kết nối cuộc gọi.';
}

export function CallProvider({
  user,
  onExpired,
  onOpen,
  children,
}: {
  user: api.User;
  onExpired: () => void;
  onOpen?: (conversation: api.Conversation, messageId?: string) => void;
  children: React.ReactNode;
}) {
  const [call, setCall] = useState<Call>();
  const [room, setRoom] = useState<WebRtcRoom>();
  const [connection, setConnection] =
    useState<CallConnectionState>('disconnected');
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('Cuộc gọi');
  const current = useRef<Call | undefined>(undefined);
  const media = useRef<WebRtcRoom | undefined>(undefined);
  const mediaSocketRelease = useRef<(() => void) | undefined>(undefined);
  const operation = useRef<symbol | undefined>(undefined);
  const endingRef = useRef(false);
  const hangupRequestedForCallId = useRef<string | null>(null);
  const cancelPendingStart = useRef(false);
  const alive = useRef(true);
  const generation = useRef(0);
  const closed = useRef(new Set<string>());
  const cleanup = useRef(Promise.resolve());
  const titleConversationRef = useRef<string | undefined>(undefined);
  const titleRef = useRef(title);
  titleRef.current = title;

  const markClosed = useCallback((callId: string) => {
    const key = normalizeId(callId);
    closed.current.add(key);
    if (closed.current.size > 100) {
      const oldest = closed.current.values().next().value;
      if (oldest) closed.current.delete(oldest);
    }
  }, []);

  const prepareAudio = useCallback(async () => {
    await Promise.allSettled([Sound.stopRecorder(), Sound.stopPlayer()]);
  }, []);

  const closeMedia = useCallback(async (forceStopAudio = true) => {
    generation.current++;
    const old = media.current;
    media.current = undefined;
    const releaseSocket = mediaSocketRelease.current;
    mediaSocketRelease.current = undefined;
    if (alive.current) {
      setRoom(undefined);
      setConnection('disconnected');
    }
    if (!old && !forceStopAudio) {
      releaseSocket?.();
      await cleanup.current;
      return;
    }
    // Serialize cleanup so a late disconnect cannot stop the next call's audio.
    cleanup.current = cleanup.current
      .then(async () => {
        try {
          await old?.disconnect();
        } finally {
          releaseSocket?.();
          await AudioRoute.stopCallService?.().catch(() => {});
          await AudioRoute.stop();
        }
      })
      .catch(() => {});
    await cleanup.current;
  }, []);

  const receive = useCallback(
    (next: Call) => {
      if (!alive.current) return;
      const nextIdKey = normalizeId(next.id);
      if (
        (closed.current.has(nextIdKey) ||
          hangupRequestedForCallId.current === nextIdKey) &&
        isOpen(next)
      ) {
        return;
      }
      const previous = current.current;
      const myStatus = findParticipant(next, user.id)?.status;
      if (
        next.status !== 'ringing' ||
        myStatus !== 'invited' ||
        AppState.currentState === 'active'
      )
        nativePush?.cancel(nextIdKey);
      const leftCall =
        myStatus === 'left' ||
        myStatus === 'rejected' ||
        myStatus === 'cancelled' ||
        myStatus === 'missed';
      if (!isOpen(next) || leftCall) {
        if (
          sameId(previous?.id, next.id) &&
          applyCall(previous, next) === previous &&
          previous !== next
        )
          return;
        markClosed(next.id);
        if (!sameId(previous?.id, next.id)) return;
        if (leftCall && isOpen(next)) {
          current.current = undefined;
          setCall(undefined);
          void closeMedia();
          return;
        }
      }
      const accepted = applyCall(previous, next);
      if (accepted === previous) return;
      // An unrelated terminal event should not produce a call dialog.
      if (!previous && !isOpen(accepted)) return;
      current.current = accepted;
      setCall(accepted);
      if (
        !isOpen(accepted) ||
        (!isInvited(accepted, user.id) && !canJoin(accepted, user.id))
      ) {
        void closeMedia();
      }
    },
    [closeMedia, markClosed, user.id],
  );

  const connectMedia = useCallback(
    async (
      next: Call,
      initialMedia?: MediaCredentials,
      audioPreparation?: Promise<void>,
    ) => {
      await closeMedia(false);
      const attempt = generation.current;
      const nextIdKey = normalizeId(next.id);
      const valid = () =>
        alive.current &&
        generation.current === attempt &&
        !closed.current.has(nextIdKey) &&
        hangupRequestedForCallId.current !== nextIdKey &&
        sameId(current.current?.id, next.id) &&
        !!current.current &&
        canJoin(current.current, user.id);
      if (!valid()) return;
      // Prepare audio while fetching ICE config (or reuse bundled config).
      const [credentials, audio] = await Promise.allSettled([
        initialMedia
          ? Promise.resolve(initialMedia)
          : api.authenticated<MediaCredentials>(`/calls/${next.id}/token`, {}),
        audioPreparation ?? prepareAudio(),
      ]);
      if (!valid()) return;
      if (credentials.status === 'rejected') throw credentials.reason;
      if (audio.status === 'rejected') throw audio.reason;
      const signalingSocket = acquireChatSocket(onExpired);
      mediaSocketRelease.current = signalingSocket.release;
      const activeRoom = new WebRtcRoom(
        signalingSocket,
        next.id,
        user.id,
        credentials.value.iceServers ?? [],
      );
      media.current = activeRoom;
      activeRoom.onConnectionStateChange(state => {
        if (valid()) setConnection(state);
      });
      activeRoom.onDisconnected(() => {
        if (valid()) {
          setRoom(undefined);
          setError(
            'Đã ngắt kết nối âm thanh/video. Bạn có thể kết nối lại hoặc kết thúc cuộc gọi.',
          );
          void AudioRoute.stopCallService?.().catch(() => {});
          void AudioRoute.stop();
        }
      });
      try {
        await AudioRoute.start(next.type === 'video' ? 'speaker' : 'earpiece');
        if (!valid()) {
          await AudioRoute.stop();
          return;
        }
        // Join with both tracks ready so the first offer/answer includes video.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            (async () => {
              await activeRoom.setMicrophoneEnabled(true);
              if (next.type === 'video' && valid()) {
                await activeRoom.setCameraEnabled(true);
              }
            })(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                reject(
                  new Error(
                    'Không thể bật micro hoặc camera kịp thời. Hãy thử kết nối lại.',
                  ),
                );
              }, 15000);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
        if (!valid()) {
          await activeRoom.disconnect();
          return;
        }
        await activeRoom.connect();
        if (!valid()) {
          await activeRoom.disconnect();
          return;
        }
        if (activeRoom.state !== 'connected')
          throw new Error(
            'Kết nối âm thanh/video đã bị ngắt. Hãy thử kết nối lại.',
          );
        await AudioRoute.startCallService?.(
          titleRef.current || 'Cuộc gọi',
          next.type === 'video',
        )?.catch(() => {});
        if (!valid()) {
          await activeRoom.disconnect();
          await AudioRoute.stopCallService?.().catch(() => {});
          return;
        }
        setRoom(activeRoom);
        setConnection(activeRoom.state);
      } catch (failure) {
        if (generation.current === attempt) void closeMedia();
        throw failure;
      }
    },
    [closeMedia, onExpired, prepareAudio, user.id],
  );

  const run = useCallback(
    async (work: () => Promise<void>, interrupt = false) => {
      if (operation.current && !interrupt) return;
      const id = Symbol();
      operation.current = id;
      setBusy(true);
      setError('');
      try {
        await work();
      } catch (failure) {
        if (alive.current && operation.current === id) {
          setError(failureMessage(failure));
          if (failure instanceof api.ApiError && failure.status === 401)
            onExpired();
        }
      } finally {
        if (operation.current === id) {
          operation.current = undefined;
          if (alive.current) setBusy(false);
        }
      }
    },
    [onExpired],
  );

  const start: StartCall = useCallback(
    (conversation, type) => {
      if (current.current && isOpen(current.current)) return;
      const knownTitle =
        conversation.peer?.displayName ?? conversation.title ?? 'Cuộc gọi';
      titleConversationRef.current = conversation.id;
      setTitle(knownTitle);
      void run(async () => {
        cancelPendingStart.current = false;
        await permissions(type);
        if (
          !alive.current ||
          cancelPendingStart.current ||
          (current.current && isOpen(current.current))
        )
          return;
        const audioPrep = prepareAudio();
        const result = await api.authenticated<CallResponse>(
          `/conversations/${conversation.id}/calls`,
          { type, clientRequestId: clientMessageId() },
        );
        const createdKey = normalizeId(result.call.id);
        if (
          !alive.current ||
          cancelPendingStart.current ||
          closed.current.has(createdKey) ||
          hangupRequestedForCallId.current === createdKey ||
          (current.current &&
            isOpen(current.current) &&
            !sameId(current.current.id, result.call.id))
        ) {
          void audioPrep.catch(() => {});
          markClosed(result.call.id);
          await api
            .authenticated(`/calls/${result.call.id}/end`, {})
            .catch(() => {});
          return;
        }
        receive(result.call);
        await connectMedia(result.call, result.media, audioPrep);
      });
    },
    [connectMedia, markClosed, prepareAudio, receive, run],
  );

  const join = () =>
    run(async () => {
      const next = current.current;
      if (!next || !isOpen(next)) return;
      const targetKey = normalizeId(next.id);
      if (
        closed.current.has(targetKey) ||
        hangupRequestedForCallId.current === targetKey
      )
        return;
      // Ask before accepting, so denied permissions do not accept the remote call.
      await permissions(next.type);
      if (
        !alive.current ||
        closed.current.has(targetKey) ||
        hangupRequestedForCallId.current === targetKey ||
        !sameId(current.current?.id, next.id) ||
        !current.current ||
        !isOpen(current.current)
      )
        return;
      const audioPrep = prepareAudio();
      const result = isInvited(current.current, user.id)
        ? await api.authenticated<CallResponse>(`/calls/${next.id}/accept`, {})
        : await api.authenticated<CallResponse>(`/calls/${next.id}`);
      if (
        !alive.current ||
        closed.current.has(targetKey) ||
        hangupRequestedForCallId.current === targetKey
      ) {
        void audioPrep.catch(() => {});
        if (canJoin(result.call, user.id)) {
          const exitAction = resolveHangupAction(result.call, user.id);
          if (exitAction) {
            await api
              .authenticated(`/calls/${next.id}/${exitAction}`, {})
              .catch(() => {});
          }
        }
        return;
      }
      receive(result.call);
      if (canJoin(result.call, user.id))
        await connectMedia(result.call, result.media, audioPrep);
    });

  const hangup = async () => {
    if (endingRef.current) return;
    const next = current.current;
    if (!next) {
      cancelPendingStart.current = true;
      operation.current = undefined;
      if (alive.current) {
        setBusy(false);
        setError('');
      }
      void closeMedia();
      return;
    }
    const targetIdKey = normalizeId(next.id);
    endingRef.current = true;
    hangupRequestedForCallId.current = targetIdKey;
    markClosed(next.id);
    if (alive.current) setEnding(true);
    try {
      await run(async () => {
        // Release hardware immediately; never block hang-up on in-flight setup.
        void closeMedia();
        const action = resolveHangupAction(next, user.id);
        if (!action) {
          if (alive.current && sameId(current.current?.id, next.id)) {
            current.current = undefined;
            setCall(undefined);
          }
          return;
        }
        try {
          const result = await api.authenticated<CallResponse>(
            `/calls/${next.id}/${action}`,
            {},
          );
          markClosed(result.call.id);
          if (alive.current && sameId(current.current?.id, next.id)) {
            current.current = undefined;
            setCall(undefined);
          }
        } catch (failure) {
          if (
            failure instanceof api.ApiError &&
            (failure.status === 409 ||
              failure.status === 403 ||
              failure.status === 404)
          ) {
            // Best-effort re-sync handles stale state transitions (e.g. ringing -> active).
            if (failure.status === 409 || failure.status === 403) {
              try {
                const latest = await api.authenticated<CallResponse>(
                  `/calls/${next.id}`,
                );
                const fallbackAction = resolveHangupAction(
                  latest.call,
                  user.id,
                );
                if (fallbackAction && fallbackAction !== action) {
                  await api
                    .authenticated<CallResponse>(
                      `/calls/${next.id}/${fallbackAction}`,
                      {},
                    )
                    .catch(() => {});
                }
              } catch {
                // Best-effort only; never trap the user in a dead modal.
              }
            }
            markClosed(next.id);
            void closeMedia();
            if (alive.current && sameId(current.current?.id, next.id)) {
              current.current = undefined;
              setCall(undefined);
            }
            return;
          }
          if (failure instanceof api.ApiError && failure.status === 401) {
            if (alive.current && sameId(current.current?.id, next.id)) {
              current.current = undefined;
              setCall(undefined);
            }
            throw failure;
          }
          throw failure;
        }
      }, true);
    } finally {
      if (hangupRequestedForCallId.current === targetIdKey) {
        hangupRequestedForCallId.current = null;
      }
      endingRef.current = false;
      if (alive.current) setEnding(false);
    }
  };

  useEffect(() => {
    alive.current = true;
    let disposed = false;
    let syncing = false;
    const socket = acquireChatSocket(onExpired);
    async function sync() {
      if (disposed || syncing || AppState.currentState !== 'active') return;
      syncing = true;
      try {
        if (!socket.isConnected()) {
          void socket.connect();
        }
        const snapshot = current.current;
        if (snapshot && isOpen(snapshot)) {
          const snapshotKey = normalizeId(snapshot.id);
          if (
            hangupRequestedForCallId.current === snapshotKey ||
            closed.current.has(snapshotKey)
          ) {
            return;
          }
          const response = await api.authenticated<CallResponse>(
            `/calls/${snapshot.id}`,
          );
          if (!disposed && sameId(current.current?.id, snapshot.id))
            receive(response.call);
        } else {
          const page =
            await api.authenticated<api.Page<Call>>('/calls?limit=50');
          if (disposed || (current.current && isOpen(current.current))) return;
          const pending = page.items.find(item => {
            const key = normalizeId(item.id);
            if (
              closed.current.has(key) ||
              hangupRequestedForCallId.current === key
            ) {
              return false;
            }
            return isInvited(item, user.id) || canJoin(item, user.id);
          });
          if (pending) receive(pending);
        }
      } catch (failure) {
        if (
          !disposed &&
          failure instanceof api.ApiError &&
          failure.status === 401
        )
          onExpired();
      } finally {
        syncing = false;
      }
    }
    const offIncoming = socket.on('call:incoming', (event: CallResponse) =>
      receive(event.call),
    );
    const offUpdated = socket.on('call:updated', (event: CallResponse) =>
      receive(event.call),
    );
    const offConnect = socket.on('connect', () => {
      void sync();
    });
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      const hasOpenCall = !!current.current && isOpen(current.current);
      if (!socket.isConnected() || hasOpenCall) {
        void sync();
      }
    }, 8000);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void sync();
    });
    void sync();
    return () => {
      disposed = true;
      alive.current = false;
      clearInterval(timer);
      listener.remove();
      offIncoming();
      offUpdated();
      offConnect();
      socket.release();
      const next = current.current;
      if (next && canJoin(next, user.id)) {
        const action = resolveHangupAction(next, user.id);
        if (action) {
          void api
            .authenticated(`/calls/${next.id}/${action}`, {})
            .catch(() => {});
        }
      }
      void closeMedia(false);
    };
  }, [closeMedia, onExpired, receive, user.id]);

  useAndroidPush(user.id, async action => {
    if (action.action === 'message') {
      const result = await api.authenticated<{
        conversation: api.Conversation;
      }>(`/conversations/${action.conversationId}`);
      if (alive.current) onOpen?.(result.conversation, action.id);
      return;
    }
    const { call: next } = await api.authenticated<CallResponse>(
      `/calls/${action.id}`,
    );
    if (!alive.current || !sameId(next.id, action.id)) return;
    receive(next);
    const selected = current.current;
    if (
      !selected ||
      !sameId(selected.id, next.id) ||
      !isInvited(selected, user.id) ||
      Date.parse(selected.ringExpiresAt) <= Date.now()
    )
      return;
    if (action.action === 'answer') await join();
    if (action.action === 'reject') await hangup();
  });

  const conversationId = call?.conversationId;
  useEffect(() => {
    if (!conversationId) {
      titleConversationRef.current = undefined;
      return;
    }
    if (sameId(titleConversationRef.current, conversationId)) return;
    let disposed = false;
    setTitle('Cuộc gọi');
    async function loadTitle() {
      const { conversation } = await api.authenticated<{
        conversation: api.Conversation;
      }>(`/conversations/${conversationId}`);
      if (disposed) return;
      let name = conversation.title ?? 'Cuộc gọi nhóm';
      if (conversation.type === 'direct') {
        const members = await api.authenticated<api.Page<{ user: api.User }>>(
          `/conversations/${conversationId}/members?limit=2`,
        );
        name =
          members.items.find(member => !sameId(member.user.id, user.id))?.user
            .displayName ?? 'Cuộc gọi';
      }
      if (!disposed) {
        titleConversationRef.current = conversationId;
        setTitle(name);
      }
    }
    void loadTitle().catch(() => {});
    return () => {
      disposed = true;
    };
  }, [conversationId, user.id]);

  useEffect(() => {
    if (!room || !call || !isOpen(call)) return;
    void AudioRoute.startCallService?.(
      title || 'Cuộc gọi',
      call.type === 'video',
    )?.catch(() => {});
  }, [call, room, title]);

  const incoming = !!call && isInvited(call, user.id);
  const ringDeadline =
    incoming && call.status === 'ringing' ? call.ringExpiresAt : undefined;
  useEffect(() => {
    if (!ringDeadline) return;
    const remaining = Date.parse(ringDeadline) - Date.now();
    if (!(remaining > 0)) return;
    if (AppState.currentState !== 'background')
      Vibration.vibrate([0, 500, 1000], true);
    const timer = setTimeout(() => Vibration.cancel(), remaining);
    return () => {
      clearTimeout(timer);
      Vibration.cancel();
    };
  }, [ringDeadline, call?.id]);

  const dismiss = () => {
    const activeCall = current.current;
    if (!activeCall) {
      cancelPendingStart.current = true;
      operation.current = undefined;
      setBusy(false);
      setError('');
      void closeMedia();
      return;
    }
    const hangupAttempted = closed.current.has(normalizeId(activeCall.id));
    if (
      isOpen(activeCall) &&
      !error &&
      !hangupAttempted &&
      (canJoin(activeCall, user.id) || isInvited(activeCall, user.id))
    ) {
      return;
    }
    markClosed(activeCall.id);
    current.current = undefined;
    setCall(undefined);
    setError('');
    void closeMedia();
  };

  return (
    <CallContext.Provider
      value={{ start, busy: busy || (!!call && isOpen(call)) }}
    >
      {children}
      <CallScreen
        call={call}
        room={room}
        title={title}
        incoming={incoming}
        busy={busy}
        ending={ending}
        canHangupWhileBusy={!ending}
        connection={connection}
        error={error}
        onJoin={() => {
          void join();
        }}
        onHangup={() => {
          void hangup();
        }}
        onDismiss={dismiss}
      />
    </CallContext.Provider>
  );
}
