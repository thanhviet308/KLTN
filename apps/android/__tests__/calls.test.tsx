import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import {
  AppState,
  PermissionsAndroid,
  Platform,
  Vibration,
} from 'react-native';
import { CallProvider, useCalls } from '../src/features/calls/CallProvider';
import { CallScreen } from '../src/features/calls/CallScreen';
import {
  applyCall,
  canJoin,
  hangupAction,
  type Call,
} from '../src/features/calls/call-model';
import * as api from '../src/api';
import { WebRtcRoom } from '../src/features/calls/webrtc-room';
import { AudioRoute } from '../src/features/calls/audio-route';

jest.mock('../src/api', () => ({
  API_ORIGIN: 'https://example.test',
  accessToken: jest.fn().mockResolvedValue('access'),
  authenticated: jest.fn(),
  ApiError: class extends Error {},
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
