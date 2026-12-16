import { AppState } from 'react-native';

type Handler = (...args: unknown[]) => void;

const listeners = new Map<string, Handler[]>();
const mockSocket = {
  auth: {} as Record<string, unknown>,
  connected: false,
  connect: jest.fn(() => {
    mockSocket.connected = true;
  }),
  disconnect: jest.fn(() => {
    mockSocket.connected = false;
  }),
  emit: jest.fn(),
  on: jest.fn((event: string, fn: Handler) => {
    const list = listeners.get(event) ?? [];
    list.push(fn);
    listeners.set(event, list);
  }),
  removeAllListeners: jest.fn(() => {
    listeners.clear();
  }),
  timeout: jest.fn().mockReturnThis(),
};

function emitServerEvent(event: string, ...args: unknown[]) {
  for (const fn of [...(listeners.get(event) ?? [])]) {
    fn(...args);
  }
}

jest.mock('socket.io-client', () => ({
  io: jest.fn(() => mockSocket),
}));

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly' },
  getGenericPassword: jest.fn().mockResolvedValue(false),
  resetGenericPassword: jest.fn().mockResolvedValue(true),
  setGenericPassword: jest.fn().mockResolvedValue(true),
}));

jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    config: jest.fn(() => ({ fetch: jest.fn() })),
    wrap: jest.fn((value: string) => value),
    fs: { unlink: jest.fn().mockResolvedValue(undefined) },
    android: { actionViewIntent: jest.fn() },
    ios: { openDocument: jest.fn() },
  },
}));

import * as api from '../src/api';
import { acquireChatSocket } from '../src/realtime';

describe('SharedChatSocket server-initiated disconnect recovery', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    listeners.clear();
    mockSocket.connected = false;
    mockSocket.auth = {};
    jest
      .spyOn(AppState, 'addEventListener')
      .mockReturnValue({ remove: jest.fn() });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('reconnects with token refresh after io server disconnect when active listeners exist', async () => {
    const refreshSpy = jest.spyOn(api, 'refresh').mockResolvedValue({
      accessToken: 'fresh-token',
      refreshToken: 'fresh-refresh',
      expiresIn: 900,
      user: { id: 'me', email: 'me@test.local', displayName: 'Me' },
    });
    const tokenSpy = jest
      .spyOn(api, 'accessToken')
      .mockResolvedValueOnce('initial-token')
      .mockResolvedValueOnce('fresh-token');

    const handle = acquireChatSocket();
    await Promise.resolve();
    await Promise.resolve();
    expect(mockSocket.connect).toHaveBeenCalledTimes(1);
    expect(mockSocket.auth).toEqual({ accessToken: 'initial-token' });

    emitServerEvent('connect');
    mockSocket.connected = false;
    mockSocket.connect.mockClear();

    emitServerEvent('disconnect', 'io server disconnect');

    // Before backoff timer fires, reconnect has not started yet.
    expect(refreshSpy).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1000);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(tokenSpy).toHaveBeenCalledTimes(2);
    expect(mockSocket.auth).toEqual({ accessToken: 'fresh-token' });
    expect(mockSocket.connect).toHaveBeenCalledTimes(1);

    handle.release();
  });

  test('invokes onAuthExpired instead of looping if refresh returns 401 after server disconnect', async () => {
    jest.spyOn(api, 'accessToken').mockResolvedValueOnce('initial-token');
    jest
      .spyOn(api, 'refresh')
      .mockRejectedValueOnce(new api.ApiError(401, 'SESSION_REVOKED'));

    const onExpired = jest.fn();
    const handle = acquireChatSocket(onExpired);
    await Promise.resolve();
    await Promise.resolve();

    emitServerEvent('connect');
    mockSocket.connected = false;
    mockSocket.connect.mockClear();

    emitServerEvent('disconnect', 'io server disconnect');
    jest.advanceTimersByTime(1000);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(mockSocket.connect).not.toHaveBeenCalled();

    handle.release();
  });

  test('ignores io client disconnect and does not schedule reconnect', async () => {
    const refreshSpy = jest.spyOn(api, 'refresh');
    jest.spyOn(api, 'accessToken').mockResolvedValue('initial-token');

    const handle = acquireChatSocket();
    await Promise.resolve();
    await Promise.resolve();

    mockSocket.connected = false;
    mockSocket.connect.mockClear();

    emitServerEvent('disconnect', 'io client disconnect');
    jest.advanceTimersByTime(5000);
    await Promise.resolve();

    expect(refreshSpy).not.toHaveBeenCalled();
    expect(mockSocket.connect).not.toHaveBeenCalled();

    handle.release();
  });
});
