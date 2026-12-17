import { io, type Socket } from 'socket.io-client';
import * as api from './api';
import {
  classifyRealtimeErrorDelay,
  extractSocketErrorCode,
  type RealtimeReconnectPolicy,
} from './realtime-policy';

export {
  classifyRealtimeErrorDelay,
  extractSocketErrorCode,
  type RealtimeReconnectPolicy,
};

export const REALTIME_RESUME_PROBE_MS = 5_000;
export const REALTIME_RESUME_RECONNECT_MS = 15_000;

export type RealtimeResumeAction = 'none' | 'connect' | 'probe' | 'reconnect';

export function classifyRealtimeResumeAction({
  connected,
  hiddenDurationMs,
  persisted = false,
}: {
  connected: boolean;
  hiddenDurationMs: number;
  persisted?: boolean;
}): RealtimeResumeAction {
  if (persisted) return 'reconnect';
  if (!connected) return 'connect';
  if (hiddenDurationMs > REALTIME_RESUME_RECONNECT_MS) return 'reconnect';
  if (hiddenDurationMs > REALTIME_RESUME_PROBE_MS) return 'probe';
  return 'none';
}

export interface ChatSocketHandle {
  readonly socket: Socket;
  readonly getLastErrorCode: () => string;
  readonly reconnectNow: (
    forceRefresh?: boolean,
    forceReconnect?: boolean,
  ) => void;
  readonly subscribeError: (listener: (code: string) => void) => () => void;
  readonly release: () => void;
}

interface HubState {
  userId: string;
  socket: Socket;
  refCount: number;
  currentToken: string;
  lastErrorCode: string;
  connecting: boolean;
  retryTimer?: ReturnType<typeof setTimeout>;
  refreshTimer: ReturnType<typeof setInterval>;
  errorListeners: Set<(code: string) => void>;
  connect: (forceRefresh?: boolean, forceReconnect?: boolean) => Promise<void>;
  schedule: (delayMs: number, forceRefresh?: boolean) => void;
  teardown: () => void;
}

let activeHub: HubState | undefined;

function createHub(userId: string): HubState {
  const socket = io(`${api.API_ORIGIN}/chat`, {
    transports: ['websocket'],
    autoConnect: false,
    reconnection: false,
  });

  const state: HubState = {
    userId,
    socket,
    refCount: 0,
    currentToken: '',
    lastErrorCode: '',
    connecting: false,
    errorListeners: new Set(),
    refreshTimer: 0 as unknown as ReturnType<typeof setInterval>,
    schedule(delayMs: number, forceRefresh = false) {
      if (state.refCount <= 0 || state.retryTimer) return;
      state.retryTimer = setTimeout(() => {
        state.retryTimer = undefined;
        void state.connect(forceRefresh);
      }, delayMs);
    },
    async connect(forceRefresh = false, forceReconnect = false) {
      if (state.refCount <= 0 || state.connecting) return;
      if (socket.connected && !forceRefresh && !forceReconnect) return;
      state.connecting = true;
      try {
        if (forceRefresh) await api.refresh();
        const accessToken = await api.accessToken();
        if (state.refCount <= 0 || activeHub !== state) return;
        const rotated =
          socket.connected &&
          state.currentToken &&
          accessToken !== state.currentToken;
        state.currentToken = accessToken;
        socket.auth = { accessToken };
        if (rotated || (forceReconnect && socket.connected)) {
          socket.disconnect();
          socket.connect();
        } else if (!socket.connected) {
          socket.connect();
        }
      } catch {
        if (state.refCount > 0 && activeHub === state) {
          state.schedule(3000, false);
        }
      } finally {
        state.connecting = false;
      }
    },
    teardown() {
      clearInterval(state.refreshTimer);
      if (state.retryTimer) clearTimeout(state.retryTimer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      socket.removeAllListeners();
      socket.disconnect();
      state.errorListeners.clear();
    },
  };

  let hiddenAt: number | null =
    typeof document !== 'undefined' && document.visibilityState === 'hidden'
      ? Date.now()
      : null;
  let probeInFlight = false;

  socket.on('connect', () => {
    probeInFlight = false;
    state.lastErrorCode = '';
    if (state.retryTimer) {
      clearTimeout(state.retryTimer);
      state.retryTimer = undefined;
    }
    state.errorListeners.forEach((listener) => listener(''));
  });

  socket.on('disconnect', (reason) => {
    probeInFlight = false;
    if (
      reason !== 'io client disconnect' &&
      state.refCount > 0 &&
      activeHub === state
    ) {
      state.schedule(1500, false);
    }
  });

  socket.on('connect_error', (failure) => {
    if (state.refCount <= 0 || activeHub !== state) return;
    const code = extractSocketErrorCode(failure);
    state.lastErrorCode = code;
    state.errorListeners.forEach((listener) => listener(code));
    const policy = classifyRealtimeErrorDelay(code);
    state.schedule(policy.delayMs, policy.refreshAuth);
  });

  const probeConnection = () => {
    if (
      probeInFlight ||
      state.connecting ||
      state.refCount <= 0 ||
      activeHub !== state
    ) {
      return;
    }
    if (!socket.connected) {
      void state.connect(false, false);
      return;
    }
    if (typeof socket.timeout !== 'function') {
      void state.connect(false, true);
      return;
    }
    probeInFlight = true;
    socket
      .timeout(4000)
      .emit(
        'presence:sync',
        {},
        (err: Error | null, ack?: { ok?: boolean; code?: string }) => {
          probeInFlight = false;
          if (state.refCount <= 0 || activeHub !== state) return;
          if (err || ack?.ok === false) {
            const forceRefresh =
              typeof ack?.code === 'string' &&
              classifyRealtimeErrorDelay(ack.code).refreshAuth;
            void state.connect(forceRefresh, true);
          }
        },
      );
  };

  const handleResume = (persisted: boolean) => {
    if (state.refCount <= 0 || activeHub !== state) {
      hiddenAt = null;
      return;
    }
    const hiddenDurationMs =
      hiddenAt !== null ? Math.max(0, Date.now() - hiddenAt) : 0;
    hiddenAt = null;
    const action = classifyRealtimeResumeAction({
      connected: socket.connected,
      hiddenDurationMs,
      persisted,
    });
    if (action === 'none') return;
    if (state.retryTimer) {
      clearTimeout(state.retryTimer);
      state.retryTimer = undefined;
    }
    if (action === 'connect') {
      void state.connect(false, false);
    } else if (action === 'reconnect') {
      void state.connect(false, true);
    } else if (action === 'probe') {
      probeConnection();
    }
  };

  const onPageHide = () => {
    if (hiddenAt === null) hiddenAt = Date.now();
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      if (hiddenAt === null) hiddenAt = Date.now();
      return;
    }
    if (document.visibilityState === 'visible') {
      handleResume(false);
    }
  };

  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted || document.visibilityState === 'visible') {
      handleResume(Boolean(event.persisted));
    }
  };

  const onFocus = () => {
    if (document.visibilityState === 'visible') {
      handleResume(false);
    }
  };

  const onOnline = () => {
    if (state.refCount <= 0 || activeHub !== state) return;
    if (state.retryTimer) {
      clearTimeout(state.retryTimer);
      state.retryTimer = undefined;
    }
    if (!socket.connected) {
      void state.connect(false, false);
    } else {
      probeConnection();
    }
  };

  window.addEventListener('focus', onFocus);
  window.addEventListener('online', onOnline);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibilityChange);

  state.refreshTimer = setInterval(() => {
    if (state.refCount <= 0 || activeHub !== state) return;
    void api
      .accessToken()
      .then((accessToken) => {
        if (state.refCount <= 0 || activeHub !== state) return;
        if (
          socket.connected &&
          state.currentToken &&
          accessToken !== state.currentToken
        ) {
          state.currentToken = accessToken;
          socket.auth = { accessToken };
          socket.disconnect();
          socket.connect();
        } else if (!socket.connected && !state.retryTimer) {
          void state.connect(false);
        }
      })
      .catch(() => {});
  }, 15000);

  return state;
}

export function acquireChatSocket(userId: string): ChatSocketHandle {
  if (activeHub && activeHub.userId.toLowerCase() !== userId.toLowerCase()) {
    activeHub.teardown();
    activeHub = undefined;
  }
  if (!activeHub) {
    activeHub = createHub(userId);
  }
  const hub = activeHub;
  hub.refCount++;
  if (!hub.socket.connected) {
    void hub.connect(false);
  }
  let released = false;
  return {
    socket: hub.socket,
    getLastErrorCode: () => hub.lastErrorCode,
    reconnectNow: (forceRefresh = false, forceReconnect = false) => {
      if (hub.retryTimer) {
        clearTimeout(hub.retryTimer);
        hub.retryTimer = undefined;
      }
      void hub.connect(forceRefresh, forceReconnect);
    },
    subscribeError: (listener) => {
      hub.errorListeners.add(listener);
      return () => {
        hub.errorListeners.delete(listener);
      };
    },
    release: () => {
      if (released) return;
      released = true;
      hub.refCount = Math.max(0, hub.refCount - 1);
      if (hub.refCount === 0 && activeHub === hub) {
        hub.teardown();
        activeHub = undefined;
      }
    },
  };
}
