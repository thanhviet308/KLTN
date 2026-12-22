import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import * as RN from 'react-native';
import {
  AppState,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Vibration,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CallProvider, useCalls } from '../src/features/calls/CallProvider';
import { CallScreen } from '../src/features/calls/CallScreen';
import {
  applyCall,
  canJoin,
  hangupAction,
  isInvited,
  resolveHangupAction,
  sameId,
  type Call,
} from '../src/features/calls/call-model';
import * as api from '../src/api';
import {
  WebRtcRoom,
  type SignalingSocket,
} from '../src/features/calls/webrtc-room';
import { AudioRoute } from '../src/features/calls/audio-route';

interface MockTrack {
  id: string;
  kind: 'audio' | 'video';
  enabled: boolean;
  readyState: 'live' | 'ended';
  stop: jest.Mock;
  _switchCamera?: jest.Mock;
}

interface MockMediaStreamInstance {
  tracks: MockTrack[];
  getTracks: () => MockTrack[];
  getAudioTracks: () => MockTrack[];
  getVideoTracks: () => MockTrack[];
  addTrack: (track: MockTrack) => void;
  removeTrack: (track: MockTrack) => void;
  toURL: () => string;
}

class MockMediaStream implements MockMediaStreamInstance {
  tracks: MockTrack[];
  constructor(tracks: MockTrack[] = []) {
    this.tracks = [...tracks];
  }
  getTracks() {
    return [...this.tracks];
  }
  getAudioTracks() {
    return this.tracks.filter(t => t.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter(t => t.kind === 'video');
  }
  addTrack(track: MockTrack) {
    this.tracks.push(track);
  }
  removeTrack(track: MockTrack) {
    this.tracks = this.tracks.filter(t => t !== track);
  }
  toURL() {
    return 'mock://stream';
  }
}

class MockRTCPeerConnection {
  static instances: MockRTCPeerConnection[] = [];
  signalingState:
    'stable' | 'have-local-offer' | 'have-remote-offer' | 'closed' = 'stable';
  iceConnectionState:
    | 'new'
    | 'checking'
    | 'connected'
    | 'completed'
    | 'failed'
    | 'disconnected'
    | 'closed' = 'new';
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  private listeners = new Map<string, Set<(event: unknown) => void>>();
  createOffer = jest.fn(async (options?: { iceRestart?: boolean }) => ({
    type: 'offer',
    sdp: options?.iceRestart ? 'v=0 ice-restart-offer' : 'v=0 offer',
  }));
  createAnswer = jest.fn(async () => ({ type: 'answer', sdp: 'v=0 answer' }));
  setLocalDescription = jest.fn(
    async (desc: { type: string; sdp?: string }) => {
      if (desc.type === 'offer') {
        this.localDescription = { type: 'offer', sdp: desc.sdp ?? '' };
        this.signalingState = 'have-local-offer';
      } else if (desc.type === 'answer' || desc.type === 'rollback') {
        this.localDescription =
          desc.type === 'rollback'
            ? null
            : { type: 'answer', sdp: desc.sdp ?? '' };
        this.signalingState = 'stable';
      }
      this.dispatch('signalingstatechange', {});
    },
  );
  setRemoteDescription = jest.fn(
    async (desc: { type: string; sdp?: string }) => {
      this.remoteDescription = { type: desc.type, sdp: desc.sdp ?? '' };
      if (desc.type === 'offer') {
        this.signalingState = 'have-remote-offer';
      } else if (desc.type === 'answer') {
        this.signalingState = 'stable';
      }
      this.dispatch('signalingstatechange', {});
    },
  );
  addIceCandidate = jest.fn(async () => {});
  addTrack = jest.fn((track: MockTrack) => {
    const sender = { track, replaceTrack: jest.fn(async () => {}) };
    this.dispatch('negotiationneeded', {});
    return sender;
  });
  restartIce = jest.fn();
  close = jest.fn(() => {
    this.signalingState = 'closed';
    this.iceConnectionState = 'closed';
  });

  constructor() {
    MockRTCPeerConnection.instances.push(this);
  }

  addEventListener(event: string, listener: (ev: unknown) => void) {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
  }

  dispatch(event: string, payload: unknown) {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      listener(payload);
    }
  }
}

const mockGetUserMedia = jest.fn();

const mockRTCView = jest.fn<null, [Record<string, unknown>]>(() => null);

jest.mock('@livekit/react-native-webrtc', () => ({
  MediaStream: MockMediaStream,
  RTCPeerConnection: MockRTCPeerConnection,
  RTCSessionDescription: class {
    type: string;
    sdp: string;
    constructor(init: { type: string; sdp: string }) {
      this.type = init.type;
      this.sdp = init.sdp;
    }
  },
  RTCIceCandidate: class {
    candidate: string;
    constructor(init: { candidate: string }) {
      this.candidate = init.candidate;
    }
  },
  mediaDevices: {
    getUserMedia: (...args: unknown[]) => mockGetUserMedia(...args),
  },
  RTCView: (props: Record<string, unknown>) => mockRTCView(props),
}));

jest.mock('../src/api', () => ({
  API_ORIGIN: 'https://example.test',
  accessToken: jest.fn().mockResolvedValue('access'),
  authenticated: jest.fn(),
  ApiError: class extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string) {
      super(code);
      this.status = status;
      this.code = code;
    }
  },
}));
jest.mock('../src/utils', () => ({ clientMessageId: () => 'request-id' }));
jest.mock('react-native-nitro-sound', () => ({
  __esModule: true,
  default: {
    stopRecorder: jest.fn().mockResolvedValue(''),
    stopPlayer: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('../src/features/calls/CallScreen', () => ({
  CallScreen: jest.fn(() => null),
}));
jest.mock('../src/features/calls/audio-route', () => ({
  AudioRoute: {
    start: jest.fn().mockResolvedValue(undefined),
    selectOutput: jest.fn().mockResolvedValue(undefined),
    stop: jest.fn().mockResolvedValue(undefined),
    startCallService: jest.fn().mockResolvedValue(undefined),
    stopCallService: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('../src/features/calls/webrtc-room', () => ({
  WebRtcRoom: jest.fn().mockImplementation(() => ({
    onConnectionStateChange: jest.fn(() => () => {}),
    onDisconnected: jest.fn(() => () => {}),
    connect: jest.fn().mockResolvedValue(undefined),
    disconnect: jest.fn().mockResolvedValue(undefined),
    state: 'connected',
    setMicrophoneEnabled: jest.fn().mockResolvedValue(undefined),
    setCameraEnabled: jest.fn().mockResolvedValue(undefined),
  })),
}));
const mockEvents: Record<string, (event: { call: Call }) => void> = {};
jest.mock('socket.io-client', () => ({
  io: () => ({
    connected: true,
    on: (event: string, handler: (value: { call: Call }) => void) => {
      mockEvents[event] = handler;
    },
    removeAllListeners: jest.fn(),
    disconnect: jest.fn(),
    connect: jest.fn(),
  }),
}));

const incoming: Call = {
  id: 'call-1',
  conversationId: 'chat-1',
  initiatorId: 'peer',
  type: 'video',
  status: 'ringing',
  ringExpiresAt: new Date(Date.now() + 45_000).toISOString(),
  startedAt: null,
  updatedAt: '2026-11-01T00:00:00Z',
  participants: [
    { userId: 'me', status: 'invited' },
    { userId: 'peer', status: 'accepted' },
  ],
};
const active: Call = {
  ...incoming,
  status: 'active',
  updatedAt: '2026-11-01T00:00:01Z',
  participants: incoming.participants.map(peer => ({
    ...peer,
    status: 'joined',
  })),
};
const ended: Call = {
  ...active,
  status: 'ended',
  updatedAt: '2026-11-01T00:00:02Z',
};
let tree: Renderer.ReactTestRenderer;
let controls: ReturnType<typeof useCalls>;
function Child() {
  controls = useCalls();
  return null;
}
const screen = () => jest.mocked(CallScreen).mock.calls.at(-1)![0];
const request = jest.mocked(api.authenticated);

beforeEach(() => {
  jest.clearAllMocks();
  MockRTCPeerConnection.instances = [];
  jest.replaceProperty(Platform, 'OS', 'android');
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  jest
    .spyOn(PermissionsAndroid, 'requestMultiple')
    .mockImplementation(
      async required =>
        Object.fromEntries(
          required.map(permission => [permission, 'granted']),
        ) as Awaited<ReturnType<typeof PermissionsAndroid.requestMultiple>>,
    );
  request.mockImplementation(async path => {
    if (path.startsWith('/calls?')) return { items: [], nextCursor: null };
    if (path.includes('/members?'))
      return { items: [{ user: { id: 'peer', displayName: 'Người gọi' } }] };
    if (path.startsWith('/conversations/'))
      return { conversation: { type: 'direct', title: null } };
    if (path.endsWith('/token'))
      return {
        callId: 'call-1',
        roomName: 'call_room',
        callType: 'video',
        iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
      };
    if (path.endsWith('/accept')) return { call: active };
    if (
      path.endsWith('/end') ||
      path.endsWith('/leave') ||
      path.endsWith('/reject')
    )
      return { call: ended };
    return { call: active };
  });
});
afterEach(async () => {
  if (tree)
    await act(async () => {
      tree.unmount();
    });
  jest.restoreAllMocks();
});
async function mount() {
  await act(async () => {
    tree = Renderer.create(
      <CallProvider
        user={{ id: 'me', email: 'me@example.test', displayName: 'Me' }}
        onExpired={jest.fn()}
      >
        <Child />
      </CallProvider>,
    );
  });
}
async function receive(call: Call, event = 'call:incoming') {
  await act(async () => {
    mockEvents[event]({ call });
  });
}

test('late ringing events cannot reopen an ended call or replace a different ongoing call', () => {
  expect(applyCall(ended, incoming)).toBe(ended);
  expect(applyCall(active, { ...incoming, id: 'other' })).toBe(active);
  expect(applyCall(active, incoming)).toBe(active);
  expect(canJoin(incoming, 'me')).toBe(false);
  expect(hangupAction(incoming, 'me')).toBe('reject');
  expect(hangupAction(active, 'me')).toBe('leave');
  expect(hangupAction(incoming, 'peer')).toBe('end');
  expect(hangupAction(active, 'peer')).toBe('leave');
});

test('third invited member can answer after the group call is already active', async () => {
  const vibrate = jest.spyOn(Vibration, 'vibrate');
  const cancel = jest.spyOn(Vibration, 'cancel');
  await mount();
  await receive(incoming);
  expect(vibrate).toHaveBeenCalledTimes(1);
  await receive(
    {
      ...active,
      participants: [
        ...incoming.participants,
        { userId: 'third', status: 'joined' },
      ],
    },
    'call:updated',
  );
  expect(screen().incoming).toBe(true);
  expect(cancel).toHaveBeenCalled();
  expect(vibrate).toHaveBeenCalledTimes(1);
  await act(async () => screen().onJoin());
  expect(request).toHaveBeenCalledWith('/calls/call-1/accept', {});
  expect(WebRtcRoom).toHaveBeenCalled();
});

test('group invitation displays the group title without loading members and stops vibrating at expiry', async () => {
  jest.useFakeTimers();
  try {
    const cancel = jest.spyOn(Vibration, 'cancel');
    await mount();
    request.mockResolvedValueOnce({
      conversation: { type: 'group', title: 'Nhóm dự án' },
    });
    await receive({
      ...incoming,
      ringExpiresAt: new Date(Date.now() + 500).toISOString(),
    });
    expect(screen().title).toBe('Nhóm dự án');
    expect(
      request.mock.calls.some(([path]) => path.includes('/members?')),
    ).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(cancel).toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('initiator leaves an active group call and later group updates keep it dismissed', async () => {
  const group: Call = {
    ...active,
    initiatorId: 'me',
    participants: [
      ...active.participants,
      { userId: 'third', status: 'joined' },
    ],
  };
  const afterLeave: Call = {
    ...group,
    participants: group.participants.map(p =>
      p.userId === 'me' ? { ...p, status: 'left' } : p,
    ),
  };
  await mount();
  await receive(group, 'call:updated');
  request.mockResolvedValueOnce({ call: afterLeave });
  await act(async () => screen().onHangup());
  expect(request).toHaveBeenCalledWith('/calls/call-1/leave', {});
  await receive(afterLeave, 'call:updated');
  expect(screen().call).toBeUndefined();
});

test('incoming call is visible outside chat and denied permission does not accept or publish', async () => {
  await mount();
  await receive(incoming);
  expect(screen().incoming).toBe(true);
  jest.mocked(PermissionsAndroid.requestMultiple).mockResolvedValue({
    'android.permission.CAMERA': 'denied',
    'android.permission.RECORD_AUDIO': 'granted',
  } as Awaited<ReturnType<typeof PermissionsAndroid.requestMultiple>>);
  await act(async () => {
    screen().onJoin();
  });
  expect(screen().error).toContain('cấp quyền');
  expect(request).not.toHaveBeenCalledWith('/calls/call-1/accept', {});
  expect(WebRtcRoom).not.toHaveBeenCalled();
});

test('accept connects with server ICE config and publishes audio/video; remote end releases media', async () => {
  await mount();
  await receive(incoming);
  await act(async () => {
    screen().onJoin();
  });
  expect(request).toHaveBeenCalledWith('/calls/call-1/accept', {});
  const room = jest.mocked(WebRtcRoom).mock.results[0].value;
  expect(WebRtcRoom).toHaveBeenCalledWith(expect.any(Object), 'call-1', 'me', [
    { urls: ['stun:stun.l.google.com:19302'] },
  ]);
  expect(room.connect).toHaveBeenCalled();
  expect(room.setMicrophoneEnabled).toHaveBeenCalledWith(true);
  expect(room.setCameraEnabled).toHaveBeenCalledWith(true);
  expect(room.setCameraEnabled.mock.invocationCallOrder[0]).toBeLessThan(
    room.connect.mock.invocationCallOrder[0],
  );
  await receive(ended, 'call:updated');
  expect(room.disconnect).toHaveBeenCalled();
  expect(screen().room).toBeUndefined();
  await receive(incoming);
  expect(screen().call?.status).toBe('ended');
});

test('reject sends the matching server action without requesting device permissions', async () => {
  await mount();
  await receive(incoming);
  await act(async () => {
    screen().onHangup();
  });
  expect(request).toHaveBeenCalledWith('/calls/call-1/reject', {});
  expect(PermissionsAndroid.requestMultiple).not.toHaveBeenCalled();
  expect(WebRtcRoom).not.toHaveBeenCalled();
});

test('a stalled microphone can be cancelled while the call is connecting', async () => {
  const createRoom = jest.mocked(WebRtcRoom).getMockImplementation()!;
  jest.mocked(WebRtcRoom).mockImplementationOnce((...args) => {
    const room = createRoom(...args);
    room.setMicrophoneEnabled = jest.fn(() => new Promise<never>(() => {}));
    return room;
  });
  jest.useFakeTimers();
  try {
    await mount();
    await receive(incoming);
    await act(async () => screen().onJoin());
    expect(screen().busy).toBe(true);
    expect(screen().canHangupWhileBusy).toBe(true);
    await act(async () => screen().onHangup());
    expect(request).toHaveBeenCalledWith('/calls/call-1/leave', {});
    expect(screen().busy).toBe(false);
    await act(async () => jest.advanceTimersByTimeAsync(15000));
    expect(screen().error).toBe('');
  } finally {
    jest.useRealTimers();
  }
});

test('a stalled microphone reaches a retryable error after the deadline', async () => {
  const createRoom = jest.mocked(WebRtcRoom).getMockImplementation()!;
  jest.mocked(WebRtcRoom).mockImplementationOnce((...args) => {
    const room = createRoom(...args);
    jest
      .spyOn(room, 'setMicrophoneEnabled')
      .mockImplementation(() => new Promise<never>(() => {}));
    return room;
  });
  jest.useFakeTimers();
  try {
    await mount();
    await receive(incoming);
    await act(async () => screen().onJoin());
    await act(async () => {
      await jest.advanceTimersByTimeAsync(15000);
    });
    expect(screen().busy).toBe(false);
    expect(screen().room).toBeUndefined();
    expect(screen().error).toContain('Hãy thử kết nối lại');
  } finally {
    jest.useRealTimers();
  }
});

test('remote hangup during token request cannot start a microphone or camera', async () => {
  await mount();
  await receive(incoming);
  let resolveToken!: (value: unknown) => void;
  const implementation = request.getMockImplementation()!;
  request.mockImplementation((path, ...args) =>
    path.endsWith('/token')
      ? new Promise(resolve => {
          resolveToken = resolve;
        })
      : implementation(path, ...args),
  );
  await act(async () => {
    screen().onJoin();
  });
  expect(AudioRoute.start).not.toHaveBeenCalled();
  await receive(ended, 'call:updated');
  await act(async () => {
    resolveToken({
      callId: 'call-1',
      roomName: 'call_room',
      callType: 'video',
      iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
    });
  });
  expect(WebRtcRoom).not.toHaveBeenCalled();
  expect(AudioRoute.start).not.toHaveBeenCalled();
});

test('a double tap creates one outgoing call and audio calls never enable the camera', async () => {
  await mount();
  const outgoing = {
    ...incoming,
    initiatorId: 'me',
    type: 'audio' as const,
    participants: [
      { userId: 'me', status: 'accepted' },
      { userId: 'peer', status: 'invited' },
    ],
  };
  const implementation = request.getMockImplementation()!;
  request.mockImplementation(async (path, ...args) =>
    path === '/conversations/chat-1/calls'
      ? { call: outgoing }
      : implementation(path, ...args),
  );
  await act(async () => {
    controls.start(
      { id: 'chat-1', peer: { displayName: 'Peer' } } as api.Conversation,
      'audio',
    );
    controls.start({ id: 'chat-1' } as api.Conversation, 'audio');
  });
  expect(
    request.mock.calls.filter(
      ([path]) => path === '/conversations/chat-1/calls',
    ),
  ).toHaveLength(1);
  const room = jest.mocked(WebRtcRoom).mock.results[0].value;
  expect(room.setMicrophoneEnabled).toHaveBeenCalledWith(true);
  expect(room.setCameraEnabled).not.toHaveBeenCalled();
  await act(async () => {
    screen().onHangup();
  });
  expect(request).toHaveBeenCalledWith('/calls/call-1/end', {});
});

test('unmounting CallProvider while initiator is ringing calls /end instead of /leave', async () => {
  await mount();
  const outgoing: Call = {
    ...incoming,
    initiatorId: 'me',
    status: 'ringing',
    participants: [
      { userId: 'me', status: 'accepted' },
      { userId: 'peer', status: 'invited' },
    ],
  };
  await receive(outgoing, 'call:updated');
  request.mockClear();
  await act(async () => {
    tree.unmount();
  });
  expect(request).toHaveBeenCalledWith('/calls/call-1/end', {});
  expect(request).not.toHaveBeenCalledWith('/calls/call-1/leave', {});
});

test('unmounting CallProvider during an active joined call calls /leave', async () => {
  await mount();
  await receive(active, 'call:updated');
  request.mockClear();
  await act(async () => {
    tree.unmount();
  });
  expect(request).toHaveBeenCalledWith('/calls/call-1/leave', {});
  expect(request).not.toHaveBeenCalledWith('/calls/call-1/end', {});
});

test('call-model normalizes UUIDs case-insensitively and handles accepted participants in active calls', () => {
  expect(sameId('ABC-123', ' abc-123 ')).toBe(true);
  expect(sameId('abc', null)).toBe(false);

  const upperIncoming: Call = {
    ...incoming,
    id: 'CALL-1',
    initiatorId: 'PEER',
    participants: [
      { userId: 'ME', status: 'invited' },
      { userId: 'PEER', status: 'accepted' },
    ],
  };
  expect(isInvited(upperIncoming, 'me')).toBe(true);
  expect(canJoin(upperIncoming, 'peer')).toBe(true);
  expect(hangupAction(upperIncoming, 'me')).toBe('reject');
  expect(hangupAction(upperIncoming, 'peer')).toBe('end');
  expect(applyCall(ended, upperIncoming)).toBe(ended);

  const activeAcceptedInitiator: Call = {
    ...active,
    initiatorId: 'ME',
    participants: [
      { userId: 'ME', status: 'accepted' },
      { userId: 'PEER', status: 'joined' },
    ],
  };
  expect(hangupAction(activeAcceptedInitiator, 'me')).toBe('end');
  expect(resolveHangupAction(activeAcceptedInitiator, 'me')).toBe('end');

  const activeAcceptedGuest: Call = {
    ...active,
    initiatorId: 'PEER',
    participants: [
      { userId: 'ME', status: 'accepted' },
      { userId: 'PEER', status: 'joined' },
    ],
  };
  expect(hangupAction(activeAcceptedGuest, 'me')).toBe('reject');
  expect(resolveHangupAction(ended, 'me')).toBeNull();
});

test('hangup is allowed pre-media while accept is in flight and blocks call resurrection', async () => {
  await mount();
  await receive(incoming);
  let resolveAccept!: (value: unknown) => void;
  let resolveReject!: (value: unknown) => void;
  const implementation = request.getMockImplementation()!;
  request.mockImplementation((path, ...args) => {
    if (path.endsWith('/accept')) {
      return new Promise(resolve => {
        resolveAccept = resolve;
      });
    }
    if (path.endsWith('/reject')) {
      return new Promise(resolve => {
        resolveReject = resolve;
      });
    }
    return implementation(path, ...args);
  });

  await act(async () => {
    screen().onJoin();
  });
  expect(screen().busy).toBe(true);
  expect(screen().canHangupWhileBusy).toBe(true);
  expect(screen().ending).toBe(false);

  // Hang up BEFORE /accept resolves and before WebRtcRoom is created!
  let hangupDone: Promise<void> | undefined;
  await act(async () => {
    hangupDone = Promise.resolve(screen().onHangup());
  });
  expect(request).toHaveBeenCalledWith('/calls/call-1/reject', {});
  expect(screen().ending).toBe(true);

  // Incoming socket update while hang-up is in flight cannot resurrect the call.
  await receive(active, 'call:updated');
  expect(screen().call?.status).not.toBe('active');

  await act(async () => {
    resolveReject({ call: ended });
    await hangupDone;
  });
  expect(screen().call).toBeUndefined();
  expect(screen().ending).toBe(false);

  // Even if the stale /accept resolves afterwards, media must NOT start.
  await act(async () => {
    resolveAccept({ call: active });
  });
  expect(WebRtcRoom).not.toHaveBeenCalled();
  expect(screen().call).toBeUndefined();
});

test('hangup handles 409, 403, and 404 gracefully without trapping the modal', async () => {
  await mount();
  await receive(active, 'call:updated');
  const implementation = request.getMockImplementation()!;

  // 409 where server already ended the call -> dismisses cleanly
  request.mockImplementation(async (path, ...args) => {
    if (path.endsWith('/leave')) {
      throw new api.ApiError(409, 'CALL_STATE_CONFLICT');
    }
    if (path === '/calls/call-1') {
      return { call: ended };
    }
    return implementation(path, ...args);
  });
  await act(async () => {
    screen().onHangup();
  });
  expect(screen().call).toBeUndefined();
  expect(screen().error).toBe('');

  // 409 where ringing transitioned to active -> retries fallback /leave and exits cleanly
  const call2Incoming: Call = { ...incoming, id: 'call-2' };
  const call2Active: Call = { ...active, id: 'call-2' };
  const call2Ended: Call = { ...ended, id: 'call-2' };
  await receive(call2Incoming);
  request.mockImplementation(async (path, ...args) => {
    if (path === '/calls/call-2/reject') {
      throw new api.ApiError(409, 'CALL_STATE_CONFLICT');
    }
    if (path === '/calls/call-2') {
      return { call: call2Active };
    }
    if (path === '/calls/call-2/leave') {
      return { call: call2Ended };
    }
    return implementation(path, ...args);
  });
  await act(async () => {
    screen().onHangup();
  });
  expect(request).toHaveBeenCalledWith('/calls/call-2/leave', {});
  expect(screen().call).toBeUndefined();

  // 404 / 403 -> exits cleanly without trapping modal
  const call3: Call = { ...active, id: 'call-3' };
  await receive(call3, 'call:updated');
  request.mockImplementation(async (path, ...args) => {
    if (path === '/calls/call-3/leave') {
      throw new api.ApiError(404, 'CALL_NOT_FOUND');
    }
    return implementation(path, ...args);
  });
  await act(async () => {
    screen().onHangup();
  });
  expect(screen().call).toBeUndefined();

  const call4: Call = { ...active, id: 'call-4' };
  await receive(call4, 'call:updated');
  request.mockImplementation(async (path, ...args) => {
    if (path === '/calls/call-4/leave') {
      throw new api.ApiError(403, 'CALL_FORBIDDEN');
    }
    if (path === '/calls/call-4') {
      throw new api.ApiError(403, 'CALL_FORBIDDEN');
    }
    return implementation(path, ...args);
  });
  await act(async () => {
    screen().onHangup();
  });
  expect(screen().call).toBeUndefined();
});

test('hangup network error allows retry or dismissing without locking user out', async () => {
  await mount();
  await receive(active, 'call:updated');
  const implementation = request.getMockImplementation()!;
  request.mockImplementation(async (path, ...args) => {
    if (path.endsWith('/leave')) {
      throw new api.ApiError(0, 'NETWORK_ERROR');
    }
    return implementation(path, ...args);
  });
  await act(async () => {
    screen().onHangup();
  });
  expect(screen().error).toContain('Mất kết nối mạng');
  expect(screen().ending).toBe(false);
  expect(screen().canHangupWhileBusy).toBe(true);

  await act(async () => {
    screen().onDismiss();
  });
  expect(screen().call).toBeUndefined();
  expect(screen().error).toBe('');
});

test('WebRtcRoom stops leaked mic and camera tracks when disposed mid-getUserMedia', async () => {
  const { WebRtcRoom: RealWebRtcRoom } = jest.requireActual<
    typeof import('../src/features/calls/webrtc-room')
  >('../src/features/calls/webrtc-room');

  const audioTrack: MockTrack = {
    id: 'audio-1',
    kind: 'audio',
    enabled: true,
    readyState: 'live',
    stop: jest.fn(),
  };
  const videoTrack: MockTrack = {
    id: 'video-1',
    kind: 'video',
    enabled: true,
    readyState: 'live',
    stop: jest.fn(),
  };

  let resolveAudio!: (stream: MockMediaStream) => void;
  let resolveVideo!: (stream: MockMediaStream) => void;
  mockGetUserMedia.mockImplementation(
    (constraints: { audio?: unknown; video?: unknown }) =>
      new Promise(resolve => {
        if (constraints.video) resolveVideo = resolve;
        else resolveAudio = resolve;
      }),
  );

  const socket: SignalingSocket = {
    on: jest.fn(() => () => {}),
    emit: jest.fn(),
    emitWithTimeout: jest.fn((_timeout, _event, _payload, cb) => {
      (cb as (err: null, ack: unknown) => void)(null, {
        ok: true,
        data: { callId: 'call-1', peers: [] },
      });
      return true;
    }),
    isConnected: () => true,
    connect: jest.fn().mockResolvedValue(undefined),
  };

  const room = new RealWebRtcRoom(socket, 'CALL-1', 'USER-A', []);
  await room.connect();

  const micPromise = room.setMicrophoneEnabled(true);
  const camPromise = room.setCameraEnabled(true);

  // Cancel / disconnect BEFORE getUserMedia resolves
  await room.disconnect();

  resolveAudio(new MockMediaStream([audioTrack]));
  resolveVideo(new MockMediaStream([videoTrack]));
  await Promise.all([micPromise, camPromise]);

  expect(audioTrack.stop).toHaveBeenCalled();
  expect(videoTrack.stop).toHaveBeenCalled();
});

function setupSignaling(self: string) {
  const { WebRtcRoom: RealWebRtcRoom } = jest.requireActual<
    typeof import('../src/features/calls/webrtc-room')
  >('../src/features/calls/webrtc-room');

  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  let connected = true;
  const emit = jest.fn();
  const socket: SignalingSocket = {
    on: (event, handler) => {
      let set = handlers.get(event);
      if (!set) {
        set = new Set();
        handlers.set(event, set);
      }
      const fn = handler as (...args: unknown[]) => void;
      set.add(fn);
      return () => set?.delete(fn);
    },
    emit,
    emitWithTimeout: jest.fn((_timeout, _event, _payload, cb) => {
      (cb as (err: null, ack: unknown) => void)(null, {
        ok: true,
        data: {
          callId: 'CALL-1',
          peers: [
            {
              userId: 'USER-B',
              displayName: 'Peer B',
              audioEnabled: true,
              videoEnabled: true,
            },
          ],
        },
      });
      return true;
    }),
    isConnected: () => connected,
    connect: jest.fn().mockResolvedValue(undefined),
  };
  const trigger = (event: string, ...args: unknown[]) => {
    for (const fn of [...(handlers.get(event) ?? [])]) fn(...args);
  };

  const room = new RealWebRtcRoom(socket, 'CALL-1', self, []);
  return {
    room,
    socket,
    trigger,
    setConnected(value: boolean) {
      connected = value;
    },
  };
}

test.each(['USER-A', 'USER-C'])(
  'Android %s joins web video calls with both tracks and only one initial offerer',
  async self => {
    const { room, socket, trigger } = setupSignaling(self);
    const mic: MockTrack = {
      id: 'mic',
      kind: 'audio',
      enabled: true,
      readyState: 'live',
      stop: jest.fn(),
    };
    const camera: MockTrack = { ...mic, id: 'cam', kind: 'video' };
    mockGetUserMedia
      .mockResolvedValueOnce(new MockMediaStream([mic]))
      .mockResolvedValueOnce(new MockMediaStream([camera]));
    await room.setMicrophoneEnabled(true);
    await room.setCameraEnabled(true);
    await room.connect();
    expect(socket.emitWithTimeout).toHaveBeenCalledWith(
      expect.any(Number),
      'webrtc:join',
      expect.objectContaining({ audioEnabled: true, videoEnabled: true }),
      expect.any(Function),
    );
    const pc = MockRTCPeerConnection.instances[0];
    expect(pc.addTrack.mock.calls.map(([track]) => track.id)).toEqual([
      'mic',
      'cam',
    ]);
    const answering = self === 'USER-C';
    if (answering) pc.dispatch('negotiationneeded', {});
    const type = answering ? 'offer' : 'answer';
    await act(async () => {
      trigger('webrtc:signal', {
        callId: 'CALL-1',
        fromUserId: 'USER-B',
        type,
        payload: { type, sdp: 'v=0 web' },
      });
    });
    expect(pc.createOffer).toHaveBeenCalledTimes(answering ? 0 : 1);
    expect(pc.signalingState).toBe('stable');
    expect(socket.emit).toHaveBeenCalledWith(
      'webrtc:signal',
      expect.objectContaining({
        type: answering ? 'answer' : 'offer',
        targetUserId: 'user-b',
      }),
    );
    const setPeerVideo = (videoEnabled: boolean) =>
      trigger('webrtc:media-state', {
        callId: 'CALL-1',
        userId: 'USER-B',
        audioEnabled: true,
        videoEnabled,
      });
    pc.dispatch('track', { track: { ...camera, id: 'web-camera' } });
    expect(room.getRemotePeers()[0]).toMatchObject({
      hasVideo: true,
      videoTrackId: 'web-camera',
    });
    setPeerVideo(false);
    expect(room.getRemotePeers()[0].hasVideo).toBe(false);
    pc.dispatch('track', { track: { ...camera, id: 'web-camera-2' } });
    setPeerVideo(true);
    expect(room.getRemotePeers()[0]).toMatchObject({
      hasVideo: true,
      videoTrackId: 'web-camera-2',
    });
    await room.disconnect();
  },
);

test('WebRtcRoom queues overlapping renegotiations and restarts ICE on reconnect', async () => {
  const { room, trigger, setConnected } = setupSignaling('USER-A');
  await room.connect();

  const pc = MockRTCPeerConnection.instances[0];
  expect(pc).toBeDefined();
  // First offer already sent during joinSignalingRoom; signalingState is now have-local-offer
  expect(pc.signalingState).toBe('have-local-offer');
  expect(pc.createOffer).toHaveBeenCalledTimes(1);

  // Trigger a second track negotiation while still waiting for answer to offer #1
  pc.dispatch('negotiationneeded', {});
  // Still only 1 offer while non-stable, queued as pendingNegotiation
  expect(pc.createOffer).toHaveBeenCalledTimes(1);

  // Remote answer arrives with uppercase IDs -> signaling returns to stable -> queued offer #2 fires!
  trigger('webrtc:signal', {
    callId: 'CALL-1',
    fromUserId: 'USER-B',
    type: 'answer',
    payload: { type: 'answer', sdp: 'v=0 answer-1' },
  });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();

  expect(pc.createOffer).toHaveBeenCalledTimes(2);

  // Complete offer #2 so signalingState is stable before network switch
  trigger('webrtc:signal', {
    callId: 'CALL-1',
    fromUserId: 'USER-B',
    type: 'answer',
    payload: { type: 'answer', sdp: 'v=0 answer-2' },
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(pc.signalingState).toBe('stable');

  // Simulate Wi-Fi -> 4G switch: socket disconnect, ICE failed, socket reconnect
  setConnected(false);
  trigger('disconnect');
  expect(room.state).toBe('reconnecting');
  pc.iceConnectionState = 'failed';
  pc.dispatch('iceconnectionstatechange', {});

  setConnected(true);
  trigger('connect');
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();

  expect(pc.createOffer).toHaveBeenLastCalledWith({ iceRestart: true });
  await room.disconnect();
});

test('CallScreen fits all 5 video controls within 360dp width and keeps hangup enabled while busy', async () => {
  const { CallScreen: RealCallScreen } = jest.requireActual<
    typeof import('../src/features/calls/CallScreen')
  >('../src/features/calls/CallScreen');
  jest.spyOn(RN.Dimensions, 'get').mockReturnValue({
    width: 360,
    height: 780,
    scale: 2,
    fontScale: 1,
  });

  const fakeRoom = {
    isMicrophoneEnabled: true,
    isCameraEnabled: true,
    localStreamUrl: undefined,
    subscribe: jest.fn(() => () => {}),
    getRemotePeers: jest.fn(() => [
      {
        userId: 'peer',
        displayName: 'Peer',
        streamUrl: 'remote://peer',
        hasVideo: true,
      },
    ]),
    setMicrophoneEnabled: jest.fn().mockResolvedValue(undefined),
    setCameraEnabled: jest.fn().mockResolvedValue(undefined),
    switchCamera: jest.fn().mockResolvedValue(undefined),
  } as unknown as WebRtcRoom;

  const onHangup = jest.fn();
  const onDismiss = jest.fn();
  let screenTree: Renderer.ReactTestRenderer | undefined;
  try {
    await act(async () => {
      screenTree = Renderer.create(
        <SafeAreaProvider
          initialMetrics={{
            frame: { x: 0, y: 0, width: 360, height: 780 },
            insets: { top: 24, left: 0, right: 0, bottom: 16 },
          }}
        >
          <RealCallScreen
            call={active}
            room={fakeRoom}
            title="Peer"
            incoming={false}
            busy={true}
            ending={false}
            canHangupWhileBusy={true}
            connection="connected"
            error=""
            onJoin={jest.fn()}
            onHangup={onHangup}
            onDismiss={onDismiss}
          />
        </SafeAreaProvider>,
      );
    });

    const buttons = screenTree!.root.findAll(
      node =>
        node.props?.accessibilityRole === 'button' &&
        typeof node.props?.onPress === 'function',
    );
    const labels = buttons.map(btn => btn.props.accessibilityLabel);
    expect(labels).toEqual([
      'Thu vừa khung hình',
      'Tắt mic',
      'Tắt cam',
      'Đổi cam',
      'Loa ngoài',
      'Kết thúc',
    ]);
    expect(mockRTCView.mock.calls.at(-1)?.[0]).toMatchObject({
      streamURL: 'remote://peer',
      mirror: false,
    });
    const hangupBtn = buttons.find(
      btn => btn.props.accessibilityLabel === 'Kết thúc',
    )!;
    expect(hangupBtn.props.disabled).toBe(false);
    await act(async () => {
      hangupBtn.props.onPress();
    });
    expect(onHangup).toHaveBeenCalledTimes(1);

    // Check dock maxWidth and item widths fit inside 360 - 24 = 336dp
    const dock = screenTree!.root.findAll(node => {
      const flat = StyleSheet.flatten(node.props?.style);
      return flat?.maxWidth === 336 && flat?.flexDirection === 'row';
    });
    expect(dock.length).toBeGreaterThanOrEqual(1);
    const dockStyle = StyleSheet.flatten(dock[0].props.style);
    const hangupStyle =
      typeof hangupBtn.props.style === 'function'
        ? StyleSheet.flatten(hangupBtn.props.style({ pressed: false }))
        : StyleSheet.flatten(hangupBtn.props.style);
    const perItemMax = hangupStyle.maxWidth as number;
    const totalWidth =
      perItemMax * 5 +
      (dockStyle.gap as number) * 4 +
      (dockStyle.paddingHorizontal as number) * 2 +
      2;
    expect(totalWidth).toBeLessThanOrEqual(336);

    // When ending={true}, hangup button IS disabled
    await act(async () => {
      screenTree!.update(
        <SafeAreaProvider
          initialMetrics={{
            frame: { x: 0, y: 0, width: 360, height: 780 },
            insets: { top: 24, left: 0, right: 0, bottom: 16 },
          }}
        >
          <RealCallScreen
            call={active}
            room={fakeRoom}
            title="Peer"
            incoming={false}
            busy={true}
            ending={true}
            canHangupWhileBusy={false}
            connection="connected"
            error=""
            onJoin={jest.fn()}
            onHangup={onHangup}
            onDismiss={onDismiss}
          />
        </SafeAreaProvider>,
      );
    });
    const disabledHangup = screenTree!.root.find(
      node =>
        node.props?.accessibilityLabel === 'Kết thúc' &&
        typeof node.props?.onPress === 'function',
    );
    expect(disabledHangup.props.disabled).toBe(true);
  } finally {
    if (screenTree) {
      await act(async () => {
        screenTree!.unmount();
      });
    }
  }
});

test('CallProvider starts foreground call service after media permissions/capture and stops it on hangup', async () => {
  await mount();
  await receive(incoming);
  await act(async () => {
    screen().onJoin();
  });
  expect(AudioRoute.startCallService).toHaveBeenCalledWith(
    expect.any(String),
    true,
  );
  await act(async () => {
    screen().onHangup();
  });
  expect(AudioRoute.stopCallService).toHaveBeenCalled();
  expect(AudioRoute.stop).toHaveBeenCalled();
});

test.each([true, false])(
  'CallScreen mirrors only the local front camera and recovers from errors with texture preview available: %s',
  checkCameraPreview,
);

async function checkCameraPreview(textureAvailable: boolean) {
  jest
    .spyOn(RN.UIManager, 'hasViewManagerConfig')
    .mockImplementation(
      name => name === 'PingPongLocalPreview' && textureAvailable,
    );
  const { WebRtcRoom: RealWebRtcRoom } = jest.requireActual<
    typeof import('../src/features/calls/webrtc-room')
  >('../src/features/calls/webrtc-room');
  const { CallScreen: RealCallScreen } = jest.requireActual<
    typeof import('../src/features/calls/CallScreen')
  >('../src/features/calls/CallScreen');

  const switchSpy = jest.fn();
  const videoTrack: MockTrack = {
    id: 'video-1',
    kind: 'video',
    enabled: true,
    readyState: 'live',
    stop: jest.fn(),
    _switchCamera: switchSpy,
  };
  mockGetUserMedia.mockResolvedValue(new MockMediaStream([videoTrack]));

  const socket: SignalingSocket = {
    on: jest.fn(() => () => {}),
    emit: jest.fn(),
    emitWithTimeout: jest.fn((_timeout, _event, _payload, cb) => {
      (cb as (err: null, ack: unknown) => void)(null, {
        ok: true,
        data: { callId: 'call-1', peers: [] },
      });
      return true;
    }),
    isConnected: () => true,
    connect: jest.fn().mockResolvedValue(undefined),
  };

  const room = new RealWebRtcRoom(socket, 'call-1', 'me', []);
  await room.connect();
  await room.setCameraEnabled(true);
  expect(room.cameraFacing).toBe('front');
  expect(room.isFrontCamera).toBe(true);

  let screenTree: Renderer.ReactTestRenderer | undefined;
  const renderCallScreen = (
    callProp: Call | undefined,
    roomProp: WebRtcRoom | undefined,
  ) => (
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 24, left: 0, right: 0, bottom: 16 },
      }}
    >
      <RealCallScreen
        call={callProp}
        room={roomProp}
        title="Peer"
        incoming={false}
        busy={false}
        connection="connected"
        error=""
        onJoin={jest.fn()}
        onHangup={jest.fn()}
        onDismiss={jest.fn()}
      />
    </SafeAreaProvider>
  );

  try {
    await act(async () => {
      screenTree = Renderer.create(renderCallScreen(active, room));
    });
    const previewProps = () =>
      textureAvailable
        ? screenTree!.root.findByProps({ streamURL: 'mock://stream' }).props
        : mockRTCView.mock.calls.at(-1)?.[0];
    expect(previewProps()).toMatchObject({
      streamURL: 'mock://stream',
      mirror: true,
    });
    if (textureAvailable) {
      expect(previewProps()).not.toHaveProperty('zOrder');
      const tile = screenTree!.root.findByProps({
        accessibilityLabel: 'Camera của bạn, chạm để đổi góc',
      });
      expect(StyleSheet.flatten(tile.props.style)).toMatchObject({
        overflow: 'hidden',
        borderRadius: 18,
      });
    }

    await act(async () => {
      screenTree!.root
        .findByProps({ accessibilityLabel: 'Đổi cam' })
        .props.onPress();
    });
    expect(videoTrack.stop).toHaveBeenCalled();
    expect(mockGetUserMedia).toHaveBeenLastCalledWith(
      expect.objectContaining({
        audio: false,
        video: expect.objectContaining({ facingMode: 'environment' }),
      }),
    );
    expect(room.cameraFacing).toBe('back');
    expect(room.isFrontCamera).toBe(false);
    expect(previewProps()).toMatchObject({
      streamURL: 'mock://stream',
      mirror: false,
    });

    // Trigger a deviceError via failed microphone toggle
    const micErrSpy = jest
      .spyOn(room, 'setMicrophoneEnabled')
      .mockRejectedValueOnce(new Error('permission denied'));
    const micBtn = screenTree!.root.find(
      node =>
        node.props?.accessibilityRole === 'button' &&
        (node.props?.accessibilityLabel === 'Bật mic' ||
          node.props?.accessibilityLabel === 'Tắt mic'),
    );
    await act(async () => {
      micBtn.props.onPress();
    });
    expect(micErrSpy).toHaveBeenCalled();
    expect(
      screenTree!.root.findAll(
        node => node.props?.accessibilityRole === 'alert',
      ).length,
    ).toBeGreaterThan(0);

    // Switching to a new call ID resets deviceError cleanly
    await act(async () => {
      screenTree!.update(renderCallScreen({ ...active, id: 'call-2' }, room));
    });
    expect(
      screenTree!.root.findAll(
        node => node.props?.accessibilityRole === 'alert',
      ),
    ).toHaveLength(0);

    // Re-trigger deviceError, then close modal -> deviceError resets cleanly
    micErrSpy.mockRejectedValueOnce(new Error('permission denied again'));
    const micBtn2 = screenTree!.root.find(
      node =>
        node.props?.accessibilityRole === 'button' &&
        (node.props?.accessibilityLabel === 'Bật mic' ||
          node.props?.accessibilityLabel === 'Tắt mic'),
    );
    await act(async () => {
      micBtn2.props.onPress();
    });
    expect(
      screenTree!.root.findAll(
        node => node.props?.accessibilityRole === 'alert',
      ).length,
    ).toBeGreaterThan(0);

    await act(async () => {
      screenTree!.update(renderCallScreen(undefined, undefined));
    });
    await act(async () => {
      screenTree!.update(renderCallScreen({ ...active, id: 'call-2' }, room));
    });
    expect(
      screenTree!.root.findAll(
        node => node.props?.accessibilityRole === 'alert',
      ),
    ).toHaveLength(0);

    // Re-enabling camera or disconnecting resets cameraFacing back to 'front'
    await act(async () => {
      await room.setCameraEnabled(true);
    });
    expect(room.cameraFacing).toBe('front');
    expect(previewProps()).toMatchObject({ mirror: true });
    await act(async () => {
      await room.switchCamera();
    });
    expect(room.cameraFacing).toBe('back');
    await act(async () => {
      await room.disconnect();
    });
    expect(room.cameraFacing).toBe('front');
  } finally {
    if (screenTree) {
      await act(async () => {
        screenTree!.unmount();
      });
    }
    await room.disconnect();
  }
}
