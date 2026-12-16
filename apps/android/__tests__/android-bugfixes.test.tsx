import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, PermissionsAndroid, Platform, Text } from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import ReactNativeBlobUtil from 'react-native-blob-util';
import * as api from '../src/api';
import {
  AiHelperModal,
  selectAiSources,
} from '../src/features/chat/AiHelperModal';
import { Chat, resolveAndroidMimeType } from '../src/features/chat/ChatScreen';
import { ConversationInfo } from '../src/features/chat/ConversationInfo';
import { ChatHistoryCache } from '../src/features/chat/chat-history-cache';
import {
  Home,
  resolveNoticeView,
  type NoticeItem,
} from '../src/features/home/HomeScreen';

const mockSocket = {
  auth: {} as Record<string, unknown>,
  connected: true,
  connect: jest.fn(),
  disconnect: jest.fn(),
  emit: jest.fn(),
  on: jest.fn(),
  removeAllListeners: jest.fn(),
  timeout: jest.fn().mockReturnThis(),
};

jest.mock('../src/features/calls/CallProvider', () => ({
  CallProvider: ({ children }: { children: React.ReactNode }) => children,
  useCalls: () => ({ start: jest.fn(), busy: false }),
}));

jest.mock('../src/features/chat/ConversationInfo', () => ({
  ConversationInfo: jest.fn(() => null),
}));

jest.mock('@react-native-documents/picker', () => ({
  errorCodes: { OPERATION_CANCELED: 'OPERATION_CANCELED' },
  isErrorWithCode: jest.fn(() => false),
  keepLocalCopy: jest.fn(),
  pick: jest.fn(),
}));

jest.mock('@react-native-community/geolocation', () => ({
  getCurrentPosition: jest.fn(),
}));

jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(),
}));

jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    config: jest.fn(() => ({ fetch: jest.fn() })),
    wrap: jest.fn((value: string) => value),
    fs: { unlink: jest.fn().mockResolvedValue(undefined) },
    android: { actionViewIntent: jest.fn().mockResolvedValue(undefined) },
    ios: { openDocument: jest.fn().mockResolvedValue(undefined) },
  },
}));

jest.mock('react-native-nitro-sound', () => ({
  __esModule: true,
  default: {
    addPlaybackEndListener: jest.fn(),
    addPlayBackListener: jest.fn(),
    addRecordBackListener: jest.fn(),
    removePlaybackEndListener: jest.fn(),
    removePlayBackListener: jest.fn(),
    removeRecordBackListener: jest.fn(),
    startPlayer: jest.fn(),
    startRecorder: jest.fn(),
    stopPlayer: jest.fn().mockResolvedValue(undefined),
    stopRecorder: jest.fn().mockResolvedValue(''),
  },
}));

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly' },
  getGenericPassword: jest.fn().mockResolvedValue(false),
  resetGenericPassword: jest.fn().mockResolvedValue(true),
  setGenericPassword: jest.fn().mockResolvedValue(true),
}));

jest.mock('socket.io-client', () => ({
  io: jest.fn(() => mockSocket),
}));

function textOf(node: ReactTestRenderer.ReactTestInstance): string {
  return node.children
    .map(child => (typeof child === 'string' ? child : textOf(child)))
    .join('');
}

function findPressables(tree: ReactTestRenderer.ReactTestRenderer) {
  return tree.root.findAll(
    node => node.props && typeof node.props.onPress === 'function',
  );
}

function findButtonByText(
  tree: ReactTestRenderer.ReactTestRenderer,
  snippet: string,
) {
  return findPressables(tree)
    .filter(node => textOf(node).includes(snippet))
    .at(-1);
}

const sampleUser: api.User = {
  id: 'user-me',
  email: 'me@example.test',
  displayName: 'Me',
};

const sampleConversation: api.Conversation = {
  id: 'conv-1',
  type: 'direct',
  title: null,
  unreadCount: 0,
  lastMessageSequence: '2',
  membership: { role: 'member', lastReadSequence: null },
  peer: { id: 'user-peer', displayName: 'Minh' },
  lastMessage: null,
};

function makeTextMessage(id: string, seq: number, body: string): api.Message {
  return {
    id,
    conversationId: sampleConversation.id,
    senderId: seq % 2 === 0 ? sampleUser.id : 'user-peer',
    clientMessageId: `client-${id}`,
    sequence: String(seq),
    type: 'text',
    body,
    createdAt: new Date(Date.UTC(2026, 11, 16, 9, seq, 0)).toISOString(),
    editedAt: null,
    deletedAt: null,
  };
}

describe('Batch 4 Android bugfixes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSocket.connected = true;
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('Bug 1 & 7: opening/closing ConversationInfo preserves hook order and unmount emits conversation:unsubscribe', async () => {
    const msg = makeTextMessage('msg-1', 1, 'Xin chào');
    const history = new ChatHistoryCache();
    const requestSpy = jest
      .spyOn(api, 'authenticated')
      .mockImplementation(async path => {
        if (path.includes('/messages?')) {
          return { items: [msg], nextCursor: null, highWatermark: '1' };
        }
        return { items: [], conversation: sampleConversation };
      });
    const tokenSpy = jest.spyOn(api, 'accessToken').mockResolvedValue('tok');

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <Chat
            conversation={sampleConversation}
            history={history}
            user={sampleUser}
            onBack={jest.fn()}
            onExpired={jest.fn()}
          />,
        );
      });

      const titleButton = findButtonByText(tree, 'Minh');
      expect(titleButton).toBeDefined();

      // Open ConversationInfo (previously crashed with Rules of Hooks error)
      await act(async () => {
        titleButton!.props.onPress();
      });
      expect(ConversationInfo).toHaveBeenCalled();
      const lastInfoProps = jest.mocked(ConversationInfo).mock.calls.at(-1)![0];

      // Close ConversationInfo and return to Chat without hook mismatch
      await act(async () => {
        lastInfoProps.onClose();
      });
      expect(
        tree.root
          .findAllByType(Text)
          .some(node => node.props.children === 'Xin chào'),
      ).toBe(true);

      // Unmount Chat and verify conversation:unsubscribe is emitted
      mockSocket.emit.mockClear();
      await act(async () => {
        tree.unmount();
      });
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'conversation:unsubscribe',
        { conversationId: sampleConversation.id },
        expect.any(Function),
      );
    } finally {
      await act(async () => {
        try {
          tree?.unmount();
        } catch {
          /* Already unmounted. */
        }
      });
      requestSpy.mockRestore();
      tokenSpy.mockRestore();
    }
  });

  test('Bug 2: location sharing strips extra GeolocationCoordinates fields', async () => {
    const msg = makeTextMessage('msg-1', 1, 'Hello');
    const history = new ChatHistoryCache();
    const requestSpy = jest
      .spyOn(api, 'authenticated')
      .mockImplementation(async path => {
        if (path.includes('/messages?')) {
          return { items: [msg], nextCursor: null, highWatermark: '1' };
        }
        if (path === `/conversations/${sampleConversation.id}/messages`) {
          return {
            message: {
              ...msg,
              id: 'msg-loc',
              sequence: '2',
              type: 'location',
              body: null,
              content: { latitude: 10.77, longitude: 106.7 },
            },
          };
        }
        return { items: [], conversation: sampleConversation };
      });
    jest.spyOn(api, 'accessToken').mockResolvedValue('tok');
    jest
      .spyOn(PermissionsAndroid, 'request')
      .mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
    jest.mocked(Geolocation.getCurrentPosition).mockImplementation(success => {
      success({
        coords: {
          latitude: 10.77,
          longitude: 106.7,
          accuracy: 15,
          altitude: 8,
          altitudeAccuracy: 3,
          heading: 180,
          speed: 1.5,
        },
        timestamp: Date.now(),
      });
    });
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_title, _msg, buttons) => {
        const shareBtn = buttons?.find(b => b.text === 'Chia sẻ');
        shareBtn?.onPress?.();
      });

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <Chat
            conversation={sampleConversation}
            history={history}
            user={sampleUser}
            onBack={jest.fn()}
            onExpired={jest.fn()}
          />,
        );
      });

      const mediaMenuBtn = findPressables(tree).find(
        node =>
          node.props.accessibilityLabel === 'Gửi ảnh, tệp, vị trí hoặc ghi âm',
      );
      expect(mediaMenuBtn).toBeDefined();
      await act(async () => {
        mediaMenuBtn!.props.onPress();
      });

      const locationOption = findButtonByText(tree, 'Chia sẻ vị trí hiện tại');
      expect(locationOption).toBeDefined();

      await act(async () => {
        locationOption!.props.onPress();
      });

      expect(alertSpy).toHaveBeenCalled();
      const postCall = requestSpy.mock.calls.find(
        ([path]) => path === `/conversations/${sampleConversation.id}/messages`,
      );
      expect(postCall).toBeDefined();
      const body = postCall![1] as {
        type: string;
        location: Record<string, unknown>;
      };
      expect(body.type).toBe('location');
      expect(body.location).toEqual({ latitude: 10.77, longitude: 106.7 });
      expect(Object.keys(body.location).sort()).toEqual([
        'latitude',
        'longitude',
      ]);
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('Bug 3: pinning a message uses PUT with undefined body', async () => {
    const msg = makeTextMessage('msg-pin-1', 1, 'Tin cần ghim');
    const history = new ChatHistoryCache();
    const requestSpy = jest
      .spyOn(api, 'authenticated')
      .mockImplementation(async path => {
        if (path.includes('/messages?')) {
          return { items: [msg], nextCursor: null, highWatermark: '1' };
        }
        return { items: [], conversation: sampleConversation };
      });
    jest.spyOn(api, 'accessToken').mockResolvedValue('tok');

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <Chat
            conversation={sampleConversation}
            history={history}
            user={sampleUser}
            onBack={jest.fn()}
            onExpired={jest.fn()}
          />,
        );
      });

      const bubble = tree.root
        .findAll(
          node =>
            node.props &&
            typeof node.props.onLongPress === 'function' &&
            textOf(node).includes('Tin cần ghim'),
        )
        .at(-1);
      expect(bubble).toBeDefined();

      await act(async () => {
        bubble!.props.onLongPress();
      });

      const pinBtn = findButtonByText(tree, 'Ghim tin nhắn');
      expect(pinBtn).toBeDefined();

      await act(async () => {
        pinBtn!.props.onPress();
      });

      expect(requestSpy).toHaveBeenCalledWith(
        `/conversations/${sampleConversation.id}/pins/${msg.id}`,
        undefined,
        'PUT',
      );
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('Bug 4: resolveNoticeView parses backend payload shape and Home opens payload.conversationId on press', async () => {
    const friendReq: NoticeItem = {
      id: 'n-1',
      type: 'friend_request',
      payload: {
        title: 'An đã gửi cho bạn lời mời kết bạn',
        actorId: 'u-an',
        actorName: 'An',
        requesterId: 'u-an',
      },
      actor: { id: 'u-an', displayName: 'An', avatarUrl: '/avatars/an' },
      readAt: null,
      createdAt: '2026-12-16T09:00:00Z',
    };
    const friendView = resolveNoticeView(friendReq);
    expect(friendView.actorName).toBe('An');
    expect(friendView.actorId).toBe('u-an');
    expect(friendView.text).toBe('đã gửi cho bạn lời mời kết bạn');

    const aiNotice: NoticeItem = {
      id: 'n-2',
      type: 'ai_completed',
      payload: {
        title: 'AI đã hoàn thành yêu cầu của bạn',
        conversationId: 'conv-1',
        kind: 'summary',
      },
      readAt: null,
      createdAt: '2026-12-16T09:05:00Z',
    };
    const aiView = resolveNoticeView(aiNotice);
    expect(aiView.actorName).toBe('');
    expect(aiView.text).toBe('AI đã hoàn thành yêu cầu của bạn');
    expect(aiView.conversationId).toBe('conv-1');

    const mentionNotice: NoticeItem = {
      id: 'n-3',
      type: 'message',
      payload: {
        title: 'Bạn được nhắc đến trong một nhóm',
        conversationId: 'conv-1',
        messageId: 'msg-42',
        senderId: 'u-lan',
        actorId: 'u-lan',
      },
      actor: { id: 'u-lan', displayName: 'Lan' },
      readAt: null,
      createdAt: '2026-12-16T09:06:00Z',
    };
    const mentionView = resolveNoticeView(mentionNotice);
    expect(mentionView.actorName).toBe('Lan');
    expect(mentionView.conversationId).toBe('conv-1');
    expect(mentionView.messageId).toBe('msg-42');
    expect(mentionView.text).toContain('nhắc đến');

    const legacyNotice: NoticeItem = {
      id: 'n-4',
      type: 'report_updated',
      title: 'Báo cáo đã xử lý',
      data: { actorName: 'Hệ thống', conversationId: 'conv-legacy' },
      readAt: null,
      createdAt: '2026-12-16T09:07:00Z',
    };
    expect(resolveNoticeView(legacyNotice)).toMatchObject({
      actorName: 'Hệ thống',
      text: 'Báo cáo đã xử lý',
      conversationId: 'conv-legacy',
    });

    // Test Home click handling opening conversation from payload.conversationId
    const onOpen = jest.fn();
    jest.spyOn(api, 'accessToken').mockResolvedValue('tok');
    jest.spyOn(api, 'me').mockResolvedValue(sampleUser);
    jest.spyOn(api, 'authenticated').mockImplementation(async path => {
      if (path.startsWith('/notifications?')) {
        return {
          items: [mentionNotice],
          nextCursor: null,
          unreadCount: 1,
        };
      }
      if (path === '/conversations/conv-1') {
        return { conversation: sampleConversation };
      }
      return { items: [], nextCursor: null };
    });

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <Home
            active
            presence={{}}
            user={sampleUser}
            onUser={jest.fn()}
            onOpen={onOpen}
            onPreload={jest.fn()}
            onExpired={jest.fn()}
          />,
        );
      });

      const bellBtn = findPressables(tree).find(node =>
        String(node.props.accessibilityLabel ?? '').startsWith('Thông báo'),
      );
      expect(bellBtn).toBeDefined();

      await act(async () => {
        bellBtn!.props.onPress();
      });

      const noticeRow = findButtonByText(tree, 'Lan');
      expect(noticeRow).toBeDefined();

      await act(async () => {
        noticeRow!.props.onPress();
      });

      expect(onOpen).toHaveBeenCalledWith(sampleConversation, 'msg-42');
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('Bug 5: AI helper translate always sends 1 message and replies slices up to targetMessage', async () => {
    const msgs = Array.from({ length: 30 }, (_, i) =>
      makeTextMessage(`m-${i + 1}`, i + 1, `Message ${i + 1}`),
    );

    // translate without target -> last 1 message only
    const tNoTarget = selectAiSources('translate', msgs);
    expect(tNoTarget.sources).toHaveLength(1);
    expect(tNoTarget.sources[0].id).toBe('m-30');

    // translate with target -> that 1 message only
    const tWithTarget = selectAiSources('translate', msgs, msgs[4]);
    expect(tWithTarget.sources).toHaveLength(1);
    expect(tWithTarget.sources[0].id).toBe('m-5');

    // replies with older target at index 27 (msg 28 of 30) -> slices [3..27] (25 msgs ending at m-28)
    const rWithTarget = selectAiSources('replies', msgs, msgs[27]);
    expect(rWithTarget.sources).toHaveLength(25);
    expect(rWithTarget.sources[0].id).toBe('m-4');
    expect(rWithTarget.sources.at(-1)?.id).toBe('m-28');
    expect(rWithTarget.targetMessageId).toBe('m-28');

    // replies with early target at index 2 (msg 3 of 30) -> slices [0..2] (3 msgs ending at m-3)
    const rEarly = selectAiSources('replies', msgs, msgs[2]);
    expect(rEarly.sources.map(m => m.id)).toEqual(['m-1', 'm-2', 'm-3']);
    expect(rEarly.targetMessageId).toBe('m-3');

    // Verify AiHelperModal actually sends the exact payload to /conversations/:id/ai
    const requestSpy = jest.spyOn(api, 'authenticated').mockResolvedValue({
      result: {
        summary: '',
        decisions: [],
        tasks: [],
        replies: ['Ok nhé'],
        translation: 'Hello',
      },
    });

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <AiHelperModal
            visible
            initialMode="translate"
            conversationId="conv-1"
            messages={msgs}
            onClose={jest.fn()}
            onUseReply={jest.fn()}
          />,
        );
      });
      const runBtn = findButtonByText(tree, 'Dịch tin nhắn gần nhất');
      expect(runBtn).toBeDefined();

      await act(async () => {
        runBtn!.props.onPress();
      });

      expect(requestSpy).toHaveBeenCalledWith(
        '/conversations/conv-1/ai',
        expect.objectContaining({
          kind: 'translate',
          messageIds: ['m-30'],
        }),
        'POST',
        35000,
      );
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('Bug 6: resolveAndroidMimeType infers MIME types from filename/path when octet-stream or missing', () => {
    expect(
      resolveAndroidMimeType('application/octet-stream', 'report.pdf'),
    ).toBe('application/pdf');
    expect(resolveAndroidMimeType(undefined, 'slides.PPTX')).toBe(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
    expect(
      resolveAndroidMimeType('application/octet-stream', 'sheet.xlsx'),
    ).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(resolveAndroidMimeType(null, 'doc.docx')).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(resolveAndroidMimeType('application/octet-stream', 'app.apk')).toBe(
      'application/vnd.android.package-archive',
    );
    expect(resolveAndroidMimeType(undefined, undefined, '/cache/a.mp4')).toBe(
      'video/mp4',
    );
    expect(resolveAndroidMimeType('application/octet-stream', 'a.7z')).toBe(
      'application/x-7z-compressed',
    );
    expect(
      resolveAndroidMimeType('application/octet-stream', 'unknown.xyz'),
    ).toBe('*/*');
    expect(resolveAndroidMimeType('application/pdf', 'file.bin')).toBe(
      'application/pdf',
    );
    expect(ReactNativeBlobUtil.android.actionViewIntent).toBeDefined();
  });

  test('Bug 9: transcribeVoiceMessage uses 45s timeout and errorMessage covers 409 codes + timeouts', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');

    // Simulate AbortError on fetch -> must throw ApiError(408, 'REQUEST_TIMEOUT'), NOT NETWORK_ERROR
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    fetchSpy.mockRejectedValueOnce(abortErr);
    await expect(api.login('a@b.c', 'secret')).rejects.toMatchObject({
      status: 408,
      code: 'REQUEST_TIMEOUT',
    });

    // Simulate non-abort network failure -> NETWORK_ERROR
    fetchSpy.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(api.login('a@b.c', 'secret')).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });

    // Verify transcribeVoiceMessage passes 45000 ms timeout to setTimeout
    const timeoutSpy = jest.spyOn(globalThis, 'setTimeout');
    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          accessToken: 'tok-1',
          refreshToken: 'ref-1',
          expiresIn: 900,
          user: sampleUser,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          messageId: 'v-1',
          result: {
            transcript: 'Xin chào',
            language: 'vi',
            translation: '',
            replies: [],
          },
        }),
      } as Response);

    await api.login('me@example.test', 'password123');
    timeoutSpy.mockClear();
    await api.transcribeVoiceMessage('conv-1', 'v-1');
    expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 45000);

    // Verify all newly added errorMessage mappings
    const codes = [
      'USER_BUSY',
      'HIGHER_TIER_ACTIVE',
      'PIN_LIMIT',
      'POLL_CLOSED',
      'MESSAGE_DELETED',
      'MESSAGE_EDIT_UNSUPPORTED',
      'FORWARD_SOURCE_CHANGED',
      'REQUEST_TIMEOUT',
    ];
    for (const code of codes) {
      const msg = api.errorMessage(new api.ApiError(409, code));
      expect(msg).not.toBe('Yêu cầu chưa hợp lệ. Vui lòng kiểm tra lại.');
      expect(msg).not.toBe(
        'Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.',
      );
    }
    const rawTimeoutErr = new Error('timed out');
    rawTimeoutErr.name = 'TimeoutError';
    expect(api.errorMessage(rawTimeoutErr)).toBe(
      api.errorMessage(new api.ApiError(408, 'REQUEST_TIMEOUT')),
    );
    expect(api.errorMessage(new api.ApiError(408, 'REQUEST_TIMEOUT'))).not.toBe(
      api.errorMessage(new api.ApiError(0, 'NETWORK_ERROR')),
    );
  });
});
