import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { BUSINESS_PLANS, formatVnd } from '@chat/contracts';
import {
  Alert,
  BackHandler,
  Dimensions,
  Image,
  KeyboardAvoidingView,
  PermissionsAndroid,
  Platform,
  ScrollView,
  Text,
  TextInput,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Geolocation from '@react-native-community/geolocation';
import * as Keychain from 'react-native-keychain';
import ReactNativeBlobUtil from 'react-native-blob-util';
import Sound from 'react-native-nitro-sound';
import { launchImageLibrary } from 'react-native-image-picker';
import App from '../App';
import * as api from '../src/api';
import { Brand } from '../src/components/Common';
import { Login } from '../src/features/auth/LoginScreen';
import {
  AiHelperModal,
  selectAiSources,
} from '../src/features/chat/AiHelperModal';
import { Chat, resolveAndroidMimeType } from '../src/features/chat/ChatScreen';
import { ConversationInfo } from '../src/features/chat/ConversationInfo';
import {
  ChatHistoryCache,
  MAX_CACHED_MEDIA_FILES,
} from '../src/features/chat/chat-history-cache';
import {
  GameModal,
  canDeclineGameInvite,
} from '../src/features/games/GameModal';
import {
  GridBoardStage,
  MIN_CARO_CELL_SIZE,
} from '../src/features/games/GameStages';
import { AccountScreen } from '../src/features/home/AccountScreen';
import { AutoReplyModal } from '../src/features/home/AutoReplyModal';
import { BusinessPanel } from '../src/features/home/BusinessPanel';
import { artwork } from '../src/features/home/business-icons';
import {
  ConversationList,
  applyIncomingMessageToConversations,
  applyMessageDeletedToConversations,
  applyMessageUpdatedToConversations,
  computeTotalUnreadCount,
} from '../src/features/home/ConversationList';
import {
  Home,
  resolveNoticeView,
  type NoticeItem,
} from '../src/features/home/HomeScreen';
import {
  PeopleScreen,
  clearPeopleSectionCache,
} from '../src/features/home/PeopleScreen';
import { SearchPeopleScreen } from '../src/features/home/SearchPeopleScreen';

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

describe('PingPong Cloud', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });
  test.each([true, false])(
    'Cloud actions and call controls match the chat type (self=%s)',
    async self => {
      const conversation: api.Conversation = self
        ? {
            ...sampleConversation,
            type: 'self',
            title: 'PingPong Cloud',
            peer: null,
          }
        : sampleConversation;
      const msg = makeTextMessage('msg-cloud', 2, 'Ghi chú kiểm thử');
      const request = jest
        .spyOn(api, 'authenticated')
        .mockImplementation(async path => {
          if (path === '/conversations/cloud')
            return { id: 'cloud', usedBytes: 0, limitBytes: 524288000 };
          if (path.includes('/messages?'))
            return { items: [msg], nextCursor: null, highWatermark: '2' };
          return { items: [], conversation };
        });
      jest.spyOn(api, 'accessToken').mockResolvedValue('fixture');
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      let tree!: ReactTestRenderer.ReactTestRenderer;
      try {
        await act(async () => {
          tree = ReactTestRenderer.create(
            <Chat
              conversation={conversation}
              history={new ChatHistoryCache()}
              user={sampleUser}
              onBack={jest.fn()}
              onExpired={jest.fn()}
            />,
          );
        });
        const buttons = findPressables(tree);
        expect(
          buttons.some(n => n.props.accessibilityLabel === 'Gọi thoại'),
        ).toBe(!self);
        const bubble = tree.root
          .findAll(
            n =>
              typeof n.props.onLongPress === 'function' &&
              textOf(n).includes('Ghi chú kiểm thử'),
          )
          .at(-1);
        await act(async () => {
          bubble!.props.onLongPress();
        });
        const save = findButtonByText(tree, 'Lưu vào Cloud');
        if (self) {
          expect(save).toBeUndefined();
          expect(findButtonByText(tree, 'Xóa khỏi Cloud')).toBeDefined();
        } else {
          await act(async () => {
            save!.props.onPress();
          });
          expect(request).toHaveBeenCalledWith(
            '/conversations/conv-1/messages/msg-cloud/forward',
            { conversationId: 'cloud', clientMessageId: expect.any(String) },
          );
        }
      } finally {
        await act(async () => tree?.unmount());
      }
    },
  );
});

describe('Batch 4 Android bugfixes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSocket.connected = true;
    jest.mocked(Keychain.getGenericPassword).mockResolvedValue(false);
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

describe('Android Critical/High bugfixes (A-C1, A-H1, A-H5..A-H11)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSocket.connected = true;
    jest.mocked(Keychain.getGenericPassword).mockResolvedValue(false);
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test.each([
    { version: 30, top: 0, bottom: 0 },
    { version: 36, top: 26.67, bottom: 24 },
  ])(
    'A-C1: Chat accounts for the top safe area above the keyboard on Android API $version',
    async ({ version, top, bottom }) => {
      jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
      const msg = makeTextMessage('msg-kav', 1, 'Hello');
      const history = new ChatHistoryCache();
      jest.spyOn(api, 'authenticated').mockImplementation(async path => {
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
            <SafeAreaInsetsContext.Provider
              value={{ top, bottom, left: 0, right: 0 }}
            >
              <Chat
                conversation={sampleConversation}
                history={history}
                user={sampleUser}
                onBack={jest.fn()}
                onExpired={jest.fn()}
              />
            </SafeAreaInsetsContext.Provider>,
          );
        });
        const kav = tree.root.findByType(KeyboardAvoidingView);
        expect(kav.props.behavior).toBe('padding');
        expect(kav.props.keyboardVerticalOffset).toBe(top);
        const composer = kav.findByProps({
          accessibilityLabel: 'Nội dung tin nhắn',
        });
        expect(composer.props.multiline).toBe(true);
      } finally {
        await act(async () => tree?.unmount());
      }
    },
  );

  test('A-H1: offline cold start shows Vietnamese retry screen instead of kicking logged-in user to Login', async () => {
    const restoreSpy = jest
      .spyOn(api, 'restore')
      .mockRejectedValueOnce(new api.ApiError(0, 'NETWORK_ERROR'))
      .mockResolvedValueOnce({
        accessToken: 'tok',
        refreshToken: 'ref',
        expiresIn: 900,
        user: sampleUser,
      });
    jest.spyOn(api, 'me').mockResolvedValue(sampleUser);
    jest.spyOn(api, 'accessToken').mockResolvedValue('tok');
    jest.spyOn(api, 'authenticated').mockResolvedValue({
      items: [],
      nextCursor: null,
      unreadCount: 0,
    });

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(<App />);
      });
      const safeAreaNode = tree.root.find(
        node => typeof node.props?.onInsetsChange === 'function',
      );
      await act(async () => {
        safeAreaNode.props.onInsetsChange({
          nativeEvent: {
            insets: { top: 24, bottom: 24, left: 0, right: 0 },
            frame: { x: 0, y: 0, width: 390, height: 844 },
          },
        });
      });

      const texts = tree.root
        .findAllByType(Text)
        .map(node => textOf(node))
        .join(' ');
      expect(texts).toContain(
        'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.',
      );
      expect(texts).toContain('Thử lại');
      expect(texts).toContain('Đăng xuất');

      const retryBtn = findButtonByText(tree, 'Thử lại');
      expect(retryBtn).toBeDefined();
      await act(async () => {
        retryBtn!.props.onPress();
      });

      expect(restoreSpy).toHaveBeenCalledTimes(2);
      const afterTexts = tree.root
        .findAllByType(Text)
        .map(node => textOf(node))
        .join(' ');
      expect(afterTexts).toContain('Đoạn chat');
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('A-H5: safeParseBlobJson handles synchronous SyntaxError, preserves 401 retry, and flushes failed downloads', async () => {
    const htmlErrorResponse = {
      json: () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    };
    const parsedHtml = await api.safeParseBlobJson(htmlErrorResponse);
    expect(parsedHtml).toEqual({ ok: false, data: {} });

    const validParsed = await api.safeParseBlobJson({
      json: () => ({ ok: 1 }),
    });
    expect(validParsed).toEqual({ ok: true, data: { ok: 1 } });

    // Seed an active session and stored refresh token so internal accessToken()/refresh() run end-to-end
    jest.mocked(Keychain.getGenericPassword).mockResolvedValue({
      username: 'refresh',
      password: 'ref-1',
      service: 'com.pingpong.android.refresh-token',
      storage: 'keychain',
    } as never);
    const httpFetchSpy = jest
      .spyOn(globalThis, 'fetch')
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
          accessToken: 'tok-2',
          refreshToken: 'ref-2',
          expiresIn: 900,
          user: sampleUser,
        }),
      } as Response);
    await api.login('me@example.test', 'password123');

    // Simulate downloadChatFile receiving 502 HTML response -> must flush temp file and throw ApiError(502, 'UNKNOWN')
    const flushMock = jest.fn().mockResolvedValue(undefined);
    const fetchMock = jest.fn().mockResolvedValueOnce({
      info: () => ({ status: 502 }),
      json: () => {
        throw new SyntaxError('<html>502 Bad Gateway</html>');
      },
      flush: flushMock,
      path: () => '/cache/failed.tmp',
    });
    jest
      .mocked(ReactNativeBlobUtil.config)
      .mockReturnValue({ fetch: fetchMock } as never);

    await expect(
      api.downloadChatFile('conv-1', 'msg-1', 'doc.pdf'),
    ).rejects.toMatchObject({ status: 502, code: 'UNKNOWN' });
    expect(flushMock).toHaveBeenCalledTimes(1);

    // Simulate uploadChatFile getting 401 non-JSON proxy page -> refreshes & retries cleanly with tok-2
    const uploadMsg = makeTextMessage('up-1', 10, 'ok');
    fetchMock
      .mockResolvedValueOnce({
        info: () => ({ status: 401 }),
        json: () => {
          throw new SyntaxError('Unauthorized HTML');
        },
      })
      .mockResolvedValueOnce({
        info: () => ({ status: 201 }),
        json: () => ({ message: uploadMsg }),
      });

    const uploaded = await api.uploadChatFile(
      'conv-1',
      'client-1',
      { uri: 'file:///tmp/a.jpg', name: 'a.jpg', mimeType: 'image/jpeg' },
      'image',
    );
    expect(uploaded.message.id).toBe('up-1');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][2]).toEqual(
      expect.objectContaining({ Authorization: 'Bearer tok-2' }),
    );
    expect(httpFetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/auth/refresh'),
      expect.anything(),
    );

    // Simulate network timeout on blob fetch -> ApiError(408, 'REQUEST_TIMEOUT')
    fetchMock.mockRejectedValueOnce(new Error('Socket timeout expired'));
    await expect(
      api.downloadChatFile('conv-1', 'msg-2', 'pic.jpg'),
    ).rejects.toMatchObject({ status: 408, code: 'REQUEST_TIMEOUT' });
  });

  test('A-H6: detectImageMimeFromBase64 & AccountScreen handle Android HEIC transcoded to JPEG and reject oversized base64', async () => {
    expect(api.detectImageMimeFromBase64('/9j/4AAQSkZJRgABAQAAAQ==')).toBe(
      'image/jpeg',
    );
    expect(api.detectImageMimeFromBase64('iVBORw0KGgoAAAANSUhEUg==')).toBe(
      'image/png',
    );
    // "RIFF\0\0\0\0WEBP" in base64 = "UklGRgAAAABXRUJQ"
    expect(api.detectImageMimeFromBase64('UklGRgAAAABXRUJQ')).toBe(
      'image/webp',
    );
    // Raw HEIC ftyp header (not JPEG/PNG/WebP)
    expect(api.detectImageMimeFromBase64('AAAAGGZ0eXBoZWljAAAAAG1pZjE=')).toBe(
      null,
    );

    const onUser = jest.fn();
    const updatedUser = { ...sampleUser, avatarUrl: '/avatars/new.webp' };
    const authSpy = jest
      .spyOn(api, 'authenticated')
      .mockResolvedValue({ user: updatedUser });
    jest.mocked(launchImageLibrary).mockResolvedValueOnce({
      assets: [
        {
          uri: 'file:///cache/rn_image_picker_lib_temp_1.heic',
          type: 'image/heic',
          fileName: 'IMG_001.HEIC',
          base64: '/9j/4AAQSkZJRgABAQAAAQ==',
        },
      ],
    });

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <AccountScreen
            user={sampleUser}
            onUser={onUser}
            onLogout={jest.fn().mockResolvedValue(undefined)}
            onExpired={jest.fn()}
          />,
        );
      });

      const avatarBtn = findPressables(tree).find(
        node => node.props.accessibilityLabel === 'Đổi ảnh đại diện',
      );
      expect(avatarBtn).toBeDefined();
      await act(async () => {
        avatarBtn!.props.onPress();
      });

      expect(launchImageLibrary).toHaveBeenCalledWith(
        expect.objectContaining({
          assetRepresentationMode: 'compatible',
          includeBase64: true,
        }),
      );
      expect(authSpy).toHaveBeenCalledWith(
        '/users/me/avatar',
        { image: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQ==' },
        'PATCH',
      );
      expect(onUser).toHaveBeenCalledWith(updatedUser);
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('A-H8: ChatHistoryCache protects active conversation media from eviction and Chat recovers broken images once', async () => {
    const cache = new ChatHistoryCache();
    cache.protectConversation('conv-active');

    // Fill 3 protected files in active conversation
    cache.setMediaPath('active-1', '/cache/active-1.webp', 'conv-active');
    cache.setMediaPath('active-2', '/cache/active-2.webp', 'conv-active');
    cache.setMediaPath('active-3', '/cache/active-3.webp', 'conv-active');

    // Fill MAX_CACHED_MEDIA_FILES + 5 files in another conversation
    for (let i = 0; i < MAX_CACHED_MEDIA_FILES + 5; i++) {
      cache.setMediaPath(`other-${i}`, `/cache/other-${i}.webp`, 'conv-other');
    }

    // Protected conversation files MUST survive eviction
    expect(cache.getMediaPath('active-1')).toBe('/cache/active-1.webp');
    expect(cache.getMediaPath('active-2')).toBe('/cache/active-2.webp');
    expect(cache.getMediaPath('active-3')).toBe('/cache/active-3.webp');
    // Unprotected oldest files WERE evicted
    expect(cache.getMediaPath('other-0')).toBeUndefined();
    expect(ReactNativeBlobUtil.fs.unlink).toHaveBeenCalledWith(
      '/cache/other-0.webp',
    );
    expect(ReactNativeBlobUtil.fs.unlink).not.toHaveBeenCalledWith(
      '/cache/active-1.webp',
    );

    // Leaving the conversation allows cleanup of excess files
    cache.protectConversation(null);
    expect(cache.getProtectedConversation()).toBeNull();

    // Test Chat <Image onError> bounded single retry
    const imgMsg: api.Message = {
      id: 'img-1',
      conversationId: sampleConversation.id,
      senderId: 'user-peer',
      clientMessageId: 'client-img-1',
      sequence: '1',
      type: 'image',
      body: null,
      content: { fileName: 'photo.webp', mimeType: 'image/webp' },
      createdAt: '2026-12-16T09:00:00Z',
      editedAt: null,
      deletedAt: null,
    };
    const chatCache = new ChatHistoryCache();
    chatCache.setMediaPath(
      imgMsg.id,
      '/cache/stale.webp',
      sampleConversation.id,
    );
    jest.spyOn(api, 'authenticated').mockImplementation(async path => {
      if (path.includes('/messages?')) {
        return { items: [imgMsg], nextCursor: null, highWatermark: '1' };
      }
      return { items: [], conversation: sampleConversation };
    });
    jest.spyOn(api, 'accessToken').mockResolvedValue('tok');
    const downloadSpy = jest
      .spyOn(api, 'downloadChatFile')
      .mockResolvedValue('/cache/fresh.webp');

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <Chat
            conversation={sampleConversation}
            history={chatCache}
            user={sampleUser}
            onBack={jest.fn()}
            onExpired={jest.fn()}
          />,
        );
      });
      expect(chatCache.getProtectedConversation()).toBe(sampleConversation.id);

      const chatImages = tree.root
        .findAllByType(Image)
        .filter(img => img.props.source?.uri === 'file:///cache/stale.webp');
      expect(chatImages).toHaveLength(1);

      // First image load error -> clears stale path and triggers single re-download
      await act(async () => {
        chatImages[0].props.onError();
      });
      expect(downloadSpy).toHaveBeenCalledTimes(1);

      // Second error on the freshly downloaded image -> bounded, NO second re-download loop
      const freshImages = tree.root
        .findAllByType(Image)
        .filter(img => img.props.source?.uri === 'file:///cache/fresh.webp');
      expect(freshImages).toHaveLength(1);
      await act(async () => {
        freshImages[0].props.onError();
      });
      expect(downloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => tree?.unmount());
      expect(chatCache.getProtectedConversation()).toBeNull();
    }
  });

  test('A-H9: unread badge increments on other tabs/chats, preserves group senderName, and handles update/delete', () => {
    const groupConv: api.Conversation = {
      id: 'group-1',
      type: 'group',
      title: 'Nhóm KLTN',
      unreadCount: 0,
      lastMessageSequence: '1',
      membership: { role: 'member', lastReadSequence: '1' },
      peer: null,
      participants: [{ id: 'u-lan', displayName: 'Lan Nguyễn' }],
      lastMessage: null,
    };
    const directConv: api.Conversation = {
      ...sampleConversation,
      id: 'direct-1',
      unreadCount: 0,
      lastMessageSequence: '1',
    };
    const incomingGroupMsg: api.Message = {
      id: 'm-g2',
      conversationId: 'group-1',
      senderId: 'u-lan',
      clientMessageId: 'c-g2',
      sequence: '2',
      type: 'text',
      body: 'Họp lúc 3h nhé',
      createdAt: '2026-12-16T10:00:00Z',
      editedAt: null,
      deletedAt: null,
    };

    // User is inside a DIFFERENT chat (direct-1) -> group-1 unreadCount MUST increment and include senderName!
    const afterOtherChat = applyIncomingMessageToConversations(
      [directConv, groupConv],
      incomingGroupMsg,
      {
        currentUser: sampleUser,
        activeConversationId: 'direct-1',
      },
    );
    expect(afterOtherChat.found).toBe(true);
    expect(afterOtherChat.items[0].id).toBe('group-1');
    expect(afterOtherChat.items[0].unreadCount).toBe(1);
    expect(afterOtherChat.items[0].lastMessage?.senderName).toBe('Lan Nguyễn');
    expect(computeTotalUnreadCount(afterOtherChat.items)).toBe(1);

    // User is on Friends/Account tab (activeConversationId: null) -> MUST also increment!
    const incomingDirectMsg: api.Message = {
      id: 'm-d2',
      conversationId: 'direct-1',
      senderId: 'user-peer',
      clientMessageId: 'c-d2',
      sequence: '2',
      type: 'text',
      body: 'Alo bạn ơi',
      createdAt: '2026-12-16T10:01:00Z',
      editedAt: null,
      deletedAt: null,
    };
    const afterOtherTab = applyIncomingMessageToConversations(
      afterOtherChat.items,
      incomingDirectMsg,
      {
        currentUser: sampleUser,
        activeConversationId: null,
      },
    );
    expect(afterOtherTab.items[0].id).toBe('direct-1');
    expect(afterOtherTab.items[0].unreadCount).toBe(1);
    expect(computeTotalUnreadCount(afterOtherTab.items)).toBe(2);

    // If user IS currently viewing direct-1 -> unreadCount MUST NOT increment!
    const incomingWhileViewing: api.Message = {
      ...incomingDirectMsg,
      id: 'm-d3',
      sequence: '3',
      body: 'Tin tiếp theo',
    };
    const whileViewing = applyIncomingMessageToConversations(
      afterOtherTab.items,
      incomingWhileViewing,
      {
        currentUser: sampleUser,
        activeConversationId: 'direct-1',
      },
    );
    expect(whileViewing.items[0].unreadCount).toBe(1);

    // message:updated updates latest preview body and preserves senderName
    const afterEdit = applyMessageUpdatedToConversations(whileViewing.items, {
      ...incomingGroupMsg,
      body: 'Họp lúc 4h nhé',
      editedAt: '2026-12-16T10:02:00Z',
    });
    const editedGroup = afterEdit.find(c => c.id === 'group-1')!;
    expect(editedGroup.lastMessage?.body).toBe('Họp lúc 4h nhé');
    expect(editedGroup.lastMessage?.senderName).toBe('Lan Nguyễn');

    // message:deleted marks latest preview deleted and decrements unread
    const afterDelete = applyMessageDeletedToConversations(
      afterEdit,
      {
        ...incomingGroupMsg,
        body: null,
        deletedAt: '2026-12-16T10:03:00Z',
      },
      sampleUser.id,
    );
    const deletedGroup = afterDelete.items.find(c => c.id === 'group-1')!;
    expect(deletedGroup.lastMessage?.deletedAt).toBe('2026-12-16T10:03:00Z');
    expect(deletedGroup.lastMessage?.body).toBeNull();
    expect(deletedGroup.unreadCount).toBe(0);
    expect(afterDelete.needsUnreadSync).toBe(true);
  });

  test('A-H10: tapping friend_request notification in Home opens PeopleScreen directly on "Lời mời nhận"', async () => {
    const friendReqNotice: NoticeItem = {
      id: 'n-fr-1',
      type: 'friend_request',
      payload: {
        title: 'An đã gửi cho bạn lời mời kết bạn',
        actorId: 'u-an',
        actorName: 'An',
        requesterId: 'u-an',
      },
      actor: { id: 'u-an', displayName: 'An' },
      readAt: null,
      createdAt: '2026-12-16T09:00:00Z',
    };
    jest.spyOn(api, 'accessToken').mockResolvedValue('tok');
    jest.spyOn(api, 'me').mockResolvedValue(sampleUser);
    const authSpy = jest
      .spyOn(api, 'authenticated')
      .mockImplementation(async path => {
        if (path.startsWith('/notifications?')) {
          return {
            items: [friendReqNotice],
            nextCursor: null,
            unreadCount: 1,
          };
        }
        if (path.startsWith('/friend-requests?direction=incoming')) {
          return {
            items: [{ id: 'req-1', user: { id: 'u-an', displayName: 'An' } }],
            nextCursor: null,
          };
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
            onOpen={jest.fn()}
            onPreload={jest.fn()}
            onExpired={jest.fn()}
          />,
        );
      });

      const bellBtn = findPressables(tree).find(node =>
        String(node.props.accessibilityLabel ?? '').startsWith('Thông báo'),
      );
      await act(async () => {
        bellBtn!.props.onPress();
      });

      const noticeRow = findButtonByText(tree, 'An');
      expect(noticeRow).toBeDefined();
      await act(async () => {
        noticeRow!.props.onPress();
      });

      const incomingTab = tree.root
        .findAll(
          node =>
            node.props?.accessibilityRole === 'tab' &&
            textOf(node).includes('Lời mời nhận'),
        )
        .at(-1);
      expect(incomingTab).toBeDefined();
      expect(incomingTab!.props.accessibilityState).toEqual({ selected: true });
      expect(authSpy).toHaveBeenCalledWith(
        expect.stringContaining('/friend-requests?direction=incoming'),
      );
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('A-H11 & A-H7: GameModal hides decline for non-admin group members, maps GAME_FORBIDDEN, and applies safe-area insets', async () => {
    expect(api.errorMessage(new api.ApiError(403, 'GAME_FORBIDDEN'))).toContain(
      'quản trị viên',
    );

    const groupGame = {
      id: 'g-1',
      conversationId: 'group-1',
      gameType: 'group_bomb_pass' as const,
      xUserId: 'u-host',
      oUserId: 'u-host',
      turn: 'X' as const,
      status: 'invited' as const,
      board: [],
      moveCount: 0,
      winnerId: null,
    };
    expect(canDeclineGameInvite(groupGame, 'u-member', true, 'member')).toBe(
      false,
    );
    expect(canDeclineGameInvite(groupGame, 'u-admin', true, 'admin')).toBe(
      true,
    );
    expect(canDeclineGameInvite(groupGame, 'u-owner', true, 'owner')).toBe(
      true,
    );
    expect(canDeclineGameInvite(groupGame, 'u-host', true, 'member')).toBe(
      true,
    );
    expect(
      canDeclineGameInvite(
        { xUserId: 'u-a', oUserId: 'u-b' },
        'u-b',
        false,
        'member',
      ),
    ).toBe(true);

    jest.spyOn(api, 'authenticated').mockResolvedValue({ game: groupGame });
    jest.spyOn(api, 'accessToken').mockResolvedValue('tok');

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <SafeAreaInsetsContext.Provider
            value={{ top: 44, bottom: 34, left: 0, right: 0 }}
          >
            <GameModal
              visible
              conversationId="group-1"
              userId="u-member"
              isGroup
              memberRole="member"
              names={id => (id === 'u-host' ? 'Chủ bàn' : 'Thành viên')}
              onClose={jest.fn()}
              onExpired={jest.fn()}
            />
          </SafeAreaInsetsContext.Provider>,
        );
      });

      expect(findButtonByText(tree, 'Tham gia nhóm')).toBeDefined();
      expect(findButtonByText(tree, 'Từ chối')).toBeUndefined();
      expect(findButtonByText(tree, 'Hủy lời mời')).toBeUndefined();

      // Verify safe-area insets applied to header & root page
      const viewsWithTopInset = tree.root.findAll(node => {
        const st = Array.isArray(node.props?.style)
          ? Object.assign({}, ...node.props.style)
          : node.props?.style;
        return st?.paddingTop === 44;
      });
      expect(viewsWithTopInset.length).toBeGreaterThan(0);

      // Re-render as admin -> cancel button SHOULD appear
      await act(async () => {
        tree.update(
          <SafeAreaInsetsContext.Provider
            value={{ top: 44, bottom: 34, left: 0, right: 0 }}
          >
            <GameModal
              visible
              conversationId="group-1"
              userId="u-admin"
              isGroup
              memberRole="admin"
              names={id => (id === 'u-host' ? 'Chủ bàn' : 'Quản trị')}
              onClose={jest.fn()}
              onExpired={jest.fn()}
            />
          </SafeAreaInsetsContext.Provider>,
        );
      });
      expect(findButtonByText(tree, 'Hủy lời mời')).toBeDefined();
    } finally {
      await act(async () => tree?.unmount());
    }
  });
});

describe('Android Medium/Low bugfixes (Batch 2: A-M1, A-M6, A-M11, A-L1..A-L3)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearPeopleSectionCache();
    mockSocket.connected = true;
    jest.mocked(Keychain.getGenericPassword).mockResolvedValue(false);
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('A-M1: hardware Back returns AccountScreen sub-pages to root and LoginScreen register/forgot to login', async () => {
    type BackHandlerCallback = Parameters<
      typeof BackHandler.addEventListener
    >[1];
    const handlers: BackHandlerCallback[] = [];
    const fireBack = () =>
      Boolean(handlers[handlers.length - 1](undefined as never));
    jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, cb) => {
        handlers.push(cb);
        return {
          remove: () => {
            const idx = handlers.indexOf(cb);
            if (idx >= 0) handlers.splice(idx, 1);
          },
        };
      });

    // 1. AccountScreen sub-page -> Back returns to main Account hub
    let accTree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        accTree = ReactTestRenderer.create(
          <AccountScreen
            user={sampleUser}
            onUser={jest.fn()}
            onLogout={jest.fn().mockResolvedValue(undefined)}
            onExpired={jest.fn()}
          />,
        );
      });
      expect(handlers).toHaveLength(0);

      const editNameBtn = findButtonByText(accTree, 'Sửa tên hiển thị');
      expect(editNameBtn).toBeDefined();
      await act(async () => {
        editNameBtn!.props.onPress();
      });
      expect(handlers).toHaveLength(1);
      expect(findButtonByText(accTree, 'Quay lại Tài khoản')).toBeDefined();

      let handled = false;
      await act(async () => {
        handled = fireBack();
      });
      expect(handled).toBe(true);
      expect(findButtonByText(accTree, 'Quay lại Tài khoản')).toBeUndefined();
      expect(findButtonByText(accTree, 'PingPong Business')).toBeDefined();
      expect(handlers).toHaveLength(0);
    } finally {
      await act(async () => accTree?.unmount());
    }

    // 2. LoginScreen register & forgot -> Back returns to login form
    let loginTree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        loginTree = ReactTestRenderer.create(<Login onLogin={jest.fn()} />);
      });
      expect(handlers).toHaveLength(0);

      const registerLink = findButtonByText(loginTree, 'Đăng ký');
      expect(registerLink).toBeDefined();
      await act(async () => {
        registerLink!.props.onPress();
      });
      expect(handlers).toHaveLength(1);
      expect(
        loginTree.root
          .findAllByType(Text)
          .some(n => textOf(n).includes('Tạo tài khoản mới')),
      ).toBe(true);

      let handledRegister = false;
      await act(async () => {
        handledRegister = fireBack();
      });
      expect(handledRegister).toBe(true);
      expect(
        loginTree.root
          .findAllByType(Text)
          .some(n => textOf(n).includes('Quên mật khẩu?')),
      ).toBe(true);
      expect(handlers).toHaveLength(0);

      const forgotLink = findButtonByText(loginTree, 'Quên mật khẩu?');
      expect(forgotLink).toBeDefined();
      await act(async () => {
        forgotLink!.props.onPress();
      });
      expect(handlers).toHaveLength(1);
      expect(
        loginTree.root
          .findAllByType(Text)
          .some(n => textOf(n).includes('Khôi phục mật khẩu')),
      ).toBe(true);

      let handledForgot = false;
      await act(async () => {
        handledForgot = fireBack();
      });
      expect(handledForgot).toBe(true);
      expect(
        loginTree.root
          .findAllByType(Text)
          .some(n => textOf(n).includes('Quên mật khẩu?')),
      ).toBe(true);
    } finally {
      await act(async () => loginTree?.unmount());
    }
  });

  test('Business shows the selected billing period and keeps details and invoices accessible', async () => {
    const request = jest
      .spyOn(api, 'authenticated')
      .mockResolvedValueOnce({ plans: BUSINESS_PLANS, tier: null })
      .mockResolvedValueOnce([]);
    let tree!: ReactTestRenderer.ReactTestRenderer;
    const press = async (label: string) => {
      await act(async () => {
        findButtonByText(tree, label)!.props.onPress();
      });
    };
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(<BusinessPanel />);
      });
      expect(textOf(tree.root)).toContain(formatVnd(290000));
      const planIcons = () =>
        tree.root
          .findAllByType(Image)
          .filter(image => image.props.testID?.startsWith('business-plan-art-'))
          .map(image => image.props.source.uri);
      const expected = [artwork.free.uri, artwork.lite.uri, artwork.pro.uri];
      expect(new Set(expected).size).toBe(3);
      expect(
        expected.every(uri => uri.startsWith('data:image/png;base64,')),
      ).toBe(true);
      expect(planIcons()).toEqual(expected);
      expect(textOf(tree.root)).not.toContain('Nhóm tối đa 100');
      expect(textOf(tree.root)).toContain('Tiết kiệm ' + formatVnd(58000));
      expect(textOf(tree.root)).toContain('Tiết kiệm ' + formatVnd(118000));
      await act(async () => {
        tree.root
          .findByProps({ accessibilityLabel: 'Xem quyền lợi Tiêu chuẩn' })
          .props.onPress();
      });
      expect(textOf(tree.root)).toContain('Nhóm tối đa 100');
      await press('Theo tháng');
      expect(planIcons()).toEqual(expected);
      expect(textOf(tree.root)).not.toContain('Tiết kiệm');
      expect(textOf(tree.root)).toContain(formatVnd(29000));
      expect(textOf(tree.root)).toContain(formatVnd(59000));
      expect(textOf(tree.root)).not.toContain(formatVnd(290000));
      await press('Hóa đơn của tôi');
      expect(textOf(tree.root)).toContain('Chưa có hóa đơn.');
      await act(async () => {
        tree.root.findByProps({ accessibilityLabel: 'Đóng' }).props.onPress();
      });
      expect(textOf(tree.root)).not.toContain('Chưa có hóa đơn.');
      await press('Thêm thông tin hóa đơn');
      await press('Doanh nghiệp');
      expect(textOf(tree.root)).toContain('Tên doanh nghiệp');
      await press('Hủy');
      expect(textOf(tree.root)).toContain('Thêm thông tin hóa đơn');
      expect(request.mock.calls.map(([path]) => path)).toEqual([
        '/business',
        '/business/invoices',
      ]);
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('Business keeps Lite disabled when Pro is active', async () => {
    jest.spyOn(api, 'authenticated').mockResolvedValue({
      plans: BUSINESS_PLANS,
      tier: 'pro',
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(<BusinessPanel />);
      });
      expect(
        findButtonByText(tree, 'Đã bao gồm trong Pro')?.props.disabled,
      ).toBe(true);
      expect(
        findButtonByText(tree, 'Gia hạn Business Pro')?.props.disabled,
      ).toBe(false);
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('A-M6: AutoReplyModal reverts switch on validation/save error and invokes onExpired on 401 (with BusinessPanel)', async () => {
    const onExpired = jest.fn();
    const onStatusChange = jest.fn();
    const authSpy = jest
      .spyOn(api, 'authenticated')
      .mockResolvedValueOnce({
        autoReply: {
          enabled: false,
          mode: 'outside_hours',
          startTime: '08:00',
          endTime: '17:30',
          timezoneOffset: 420,
          cooldownHours: 6,
          body: 'Xin chào ngoài giờ!',
          aiEnabled: false,
          businessName: '',
          knowledgeBase: '',
          eligible: true,
        },
      })
      .mockRejectedValueOnce(new api.ApiError(500, 'INTERNAL'))
      .mockRejectedValueOnce(new api.ApiError(401, 'UNAUTHORIZED'));

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <AutoReplyModal
            visible
            onClose={jest.fn()}
            onExpired={onExpired}
            onStatusChange={onStatusChange}
          />,
        );
      });

      const getSwitch = () =>
        tree.root.find(node => node.props?.accessibilityRole === 'switch');

      expect(getSwitch().props.accessibilityState).toEqual({ checked: false });

      // 1. Validation error (empty body) -> toggle MUST remain OFF, no PUT fired
      const bodyInput = tree.root
        .findAllByType(TextInput)
        .find(input => input.props.value === 'Xin chào ngoài giờ!');
      expect(bodyInput).toBeDefined();
      await act(async () => {
        bodyInput!.props.onChangeText('   ');
      });
      await act(async () => {
        getSwitch().props.onPress();
      });
      expect(getSwitch().props.accessibilityState).toEqual({ checked: false });
      expect(authSpy).toHaveBeenCalledTimes(1);

      // 2. API save error (500) -> toggle MUST revert to OFF
      await act(async () => {
        bodyInput!.props.onChangeText('Xin chào ngoài giờ!');
      });
      await act(async () => {
        getSwitch().props.onPress();
      });
      expect(authSpy).toHaveBeenCalledTimes(2);
      expect(getSwitch().props.accessibilityState).toEqual({ checked: false });
      expect(onStatusChange).not.toHaveBeenCalledWith(true);
      expect(onExpired).not.toHaveBeenCalled();

      // 3. API 401 -> toggle MUST revert to OFF AND invoke onExpired
      await act(async () => {
        getSwitch().props.onPress();
      });
      expect(authSpy).toHaveBeenCalledTimes(3);
      expect(getSwitch().props.accessibilityState).toEqual({ checked: false });
      expect(onExpired).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => tree?.unmount());
    }

    // 4. BusinessPanel 401 -> invokes onExpired
    const onBizExpired = jest.fn();
    authSpy.mockRejectedValueOnce(new api.ApiError(401, 'UNAUTHORIZED'));
    let bizTree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        bizTree = ReactTestRenderer.create(
          <BusinessPanel user={sampleUser} onExpired={onBizExpired} />,
        );
      });
      expect(onBizExpired).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => bizTree?.unmount());
    }
  });

  test('A-M11: PeopleScreen discards stale out-of-order responses when switching tabs quickly', async () => {
    let resolveFriends!: (value: unknown) => void;
    let resolveIncoming!: (value: unknown) => void;
    jest.spyOn(api, 'user').mockReturnValue(sampleUser);
    jest.spyOn(api, 'authenticated').mockImplementation(path => {
      if (path.startsWith('/friends')) {
        return new Promise(resolve => {
          resolveFriends = resolve;
        });
      }
      if (path.startsWith('/friend-requests?direction=incoming')) {
        return new Promise(resolve => {
          resolveIncoming = resolve;
        });
      }
      return Promise.resolve({ items: [], nextCursor: null });
    });

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <PeopleScreen
            onExpired={jest.fn()}
            onOpen={jest.fn()}
            onSearch={jest.fn()}
            presence={{}}
          />,
        );
      });

      // Switch immediately to 'incoming' while '/friends' is still pending
      const incomingTab = findButtonByText(tree, 'Lời mời nhận');
      expect(incomingTab).toBeDefined();
      await act(async () => {
        incomingTab!.props.onPress();
      });

      // Fast response for 'incoming' arrives first
      await act(async () => {
        resolveIncoming({
          items: [
            {
              id: 'req-fresh',
              user: { id: 'u-incoming', displayName: 'Người Gửi Mới' },
            },
          ],
          nextCursor: null,
        });
      });
      expect(
        tree.root
          .findAllByType(Text)
          .some(n => textOf(n).includes('Người Gửi Mới')),
      ).toBe(true);

      // Slow stale response for 'friends' arrives later -> MUST be discarded!
      await act(async () => {
        resolveFriends({
          items: [
            {
              id: 'fr-stale',
              user: { id: 'u-stale', displayName: 'Bạn Cũ Bị Trễ' },
            },
          ],
          nextCursor: null,
        });
      });
      const allTexts = tree.root
        .findAllByType(Text)
        .map(n => textOf(n))
        .join(' ');
      expect(allTexts).toContain('Người Gửi Mới');
      expect(allTexts).not.toContain('Bạn Cũ Bị Trễ');
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('A-L1: Brand renders a single logo Image without duplicate [P] icon badge', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(<Brand />);
      });
      const images = tree.root.findAllByType(Image);
      expect(images).toHaveLength(1);
      const texts = tree.root.findAllByType(Text).map(n => textOf(n));
      expect(texts.some(t => t === 'P')).toBe(false);
      expect(texts.some(t => t.includes('PingPong'))).toBe(true);
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('A-L2: Caro board uses >=30dp cells in bidirectional ScrollView and SearchPeopleScreen stacks cleanly on 360dp width', async () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 360,
      height: 740,
      scale: 2,
      fontScale: 1,
    });

    // 1. Caro 15x15 GridBoardStage
    const caroGame = {
      id: 'caro-1',
      conversationId: 'conv-1',
      gameType: 'caro' as const,
      xUserId: sampleUser.id,
      oUserId: 'user-peer',
      status: 'active' as const,
      turn: 'X' as const,
      board: Array.from({ length: 225 }, () => 0),
      winnerId: null,
      moveCount: 0,
    };
    let gameTree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        gameTree = ReactTestRenderer.create(
          <GridBoardStage
            busy={false}
            game={caroGame}
            lastMoveCells={new Set()}
            myMark="X"
            myTurn
            onCellPress={jest.fn()}
            othelloValidMap={new Map()}
            selectedFrom={null}
            validStepTargets={new Set()}
            winningCells={new Set()}
          />,
        );
      });

      const scrollViews = gameTree.root.findAllByType(ScrollView);
      expect(scrollViews.length).toBeGreaterThanOrEqual(2);
      expect(
        scrollViews.some(
          sv => sv.props.horizontal && sv.props.nestedScrollEnabled,
        ),
      ).toBe(true);
      expect(
        scrollViews.some(
          sv => !sv.props.horizontal && sv.props.nestedScrollEnabled,
        ),
      ).toBe(true);

      const cellPressables = findPressables(gameTree).filter(
        node =>
          node.props.style &&
          typeof node.props.style === 'object' &&
          !Array.isArray(node.props.style) &&
          typeof node.props.style.width === 'number' &&
          typeof node.props.style.height === 'number',
      );
      expect(cellPressables).toHaveLength(225);
      expect(cellPressables[0].props.style.width).toBeGreaterThanOrEqual(
        MIN_CARO_CELL_SIZE,
      );
      expect(cellPressables[0].props.style.height).toBeGreaterThanOrEqual(
        MIN_CARO_CELL_SIZE,
      );
    } finally {
      await act(async () => gameTree?.unmount());
    }

    // 2. SearchPeopleScreen on 360dp stacks row vertically so text + buttons do not crush
    jest.spyOn(api, 'authenticated').mockResolvedValueOnce({
      items: [
        {
          id: 'u-long',
          displayName: 'Nguyễn Trần Hoàng Minh Quân',
          friendshipStatus: 'none',
        },
      ],
      nextCursor: null,
    });
    let searchTree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        searchTree = ReactTestRenderer.create(
          <SearchPeopleScreen onExpired={jest.fn()} onOpen={jest.fn()} />,
        );
      });
      const input = searchTree.root.findByType(TextInput);
      await act(async () => {
        input.props.onChangeText('Nguyễn');
      });
      const searchBtn = findButtonByText(searchTree, 'Tìm kiếm');
      await act(async () => {
        searchBtn!.props.onPress();
      });

      const stackedRow = searchTree.root.findAll(node => {
        const st = Array.isArray(node.props?.style)
          ? Object.assign({}, ...node.props.style.filter(Boolean))
          : node.props?.style;
        return (
          st?.flexDirection === 'column' &&
          textOf(node).includes('Nguyễn Trần Hoàng Minh Quân') &&
          textOf(node).includes('Kết bạn')
        );
      });
      expect(stackedRow.length).toBeGreaterThan(0);
    } finally {
      await act(async () => searchTree?.unmount());
    }
  });

  test('Note music shows covers and previews tracks independently of selection', async () => {
    jest.useFakeTimers();
    const track = {
      id: '1',
      title: 'Waiting For You',
      artist: 'MONO, Onionn',
      artworkUrl: 'https://example.test/cover.jpg',
      previewUrl: 'https://example.test/preview.m4a',
      trackUrl: 'https://example.test/song',
    };
    const other = {
      ...track,
      id: '2',
      title: 'Từng Quen',
      artist: 'Wren Evans, itsnk',
      previewUrl: 'https://example.test/other.m4a',
    };
    jest.spyOn(api, 'accessToken').mockResolvedValue('tok');
    jest.spyOn(api, 'authenticated').mockImplementation(async path => {
      if (path === '/notes/music/search') return { items: [track, other] };
      if (path === '/notes/music/search?q=MONO') return { items: [track] };
      return { items: [], nextCursor: null };
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    const button = (label: string) =>
      findPressables(tree).find(n => n.props.accessibilityLabel === label);
    const press = async (label: string) => {
      await act(async () => button(label)!.props.onPress());
    };
    const cover = () =>
      tree.root
        .findAllByType(Image)
        .find(n => n.props.source.uri === track.artworkUrl);
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <ConversationList
            active
            presence={{}}
            user={sampleUser}
            onExpired={jest.fn()}
            onOpen={jest.fn()}
            onPreload={jest.fn()}
          />,
        );
      });
      await press('Tạo ghi chú mới');
      await act(async () =>
        findButtonByText(tree, 'Thêm bài hát')!.props.onPress(),
      );
      expect(cover()).toBeDefined();
      await press('Nghe thử Waiting For You');
      expect(Sound.startPlayer).toHaveBeenLastCalledWith(track.previewUrl);
      expect(button('Dừng nghe thử Waiting For You')).toBeDefined();
      await press('Nghe thử Từng Quen');
      expect(Sound.startPlayer).toHaveBeenLastCalledWith(other.previewUrl);
      expect(button('Nghe thử Waiting For You')).toBeDefined();
      jest.mocked(Sound.stopPlayer).mockClear();
      await press('Dừng nghe thử Từng Quen');
      expect(Sound.stopPlayer).toHaveBeenCalledTimes(1);

      const input = tree.root.findByProps({
        accessibilityLabel: 'Tìm kiếm nhạc',
      });
      await act(async () => input.props.onChangeText('MONO'));
      await act(async () => {
        jest.advanceTimersByTime(300);
      });
      expect(button('Nghe thử Từng Quen')).toBeUndefined();
      await act(async () => cover()!.props.onError());
      expect(cover()).toBeUndefined();
      await press('Nghe thử Waiting For You');
      jest.mocked(Sound.stopPlayer).mockClear();
      await press('Chọn Waiting For You, MONO, Onionn');
      expect(Sound.stopPlayer).toHaveBeenCalledTimes(1);
      expect(cover()).toBeDefined();
      expect(findButtonByText(tree, 'Đổi bài')).toBeDefined();
    } finally {
      await act(async () => tree?.unmount());
    }
  });

  test('A-L3: ConversationList clears stale searchedUsers and note music tracks on query clear/close', async () => {
    jest.useFakeTimers();
    jest.spyOn(api, 'accessToken').mockResolvedValue('tok');
    jest.spyOn(api, 'authenticated').mockImplementation(async path => {
      if (path.startsWith('/users?query=An')) {
        return {
          items: [{ id: 'u-stranger', displayName: 'An Người Lạ' }],
        };
      }
      if (path.startsWith('/notes/music/search?q=SonTung')) {
        return {
          items: [
            {
              id: 'tr-1',
              title: 'Lạc Trôi',
              artist: 'Sơn Tùng M-TP',
              artworkUrl: null,
              previewUrl: null,
              trackUrl: null,
            },
          ],
        };
      }
      if (path.startsWith('/notes/music/search?q=zzznone')) {
        return { items: [] };
      }
      return { items: [], nextCursor: null };
    });

    let tree!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = ReactTestRenderer.create(
          <ConversationList
            active
            presence={{}}
            user={sampleUser}
            onExpired={jest.fn()}
            onOpen={jest.fn()}
            onPreload={jest.fn()}
          />,
        );
      });

      const searchInput = tree.root.find(
        node =>
          node.type === TextInput &&
          node.props.accessibilityLabel ===
            'Tìm cuộc trò chuyện, bạn bè và tin nhắn',
      );
      await act(async () => {
        searchInput.props.onChangeText('An');
      });
      await act(async () => {
        jest.advanceTimersByTime(300);
      });
      expect(
        tree.root
          .findAllByType(Text)
          .some(n => textOf(n).includes('An Người Lạ')),
      ).toBe(true);

      // Backspace to 1 character -> stale searchedUsers MUST clear immediately!
      await act(async () => {
        searchInput.props.onChangeText('A');
      });
      expect(
        tree.root
          .findAllByType(Text)
          .some(n => textOf(n).includes('An Người Lạ')),
      ).toBe(false);

      // Clear search completely
      await act(async () => {
        searchInput.props.onChangeText('');
      });

      // Open Note modal -> open music picker -> search -> empty result clears stale tracks
      const noteBtn = findPressables(tree).find(
        node => node.props.accessibilityLabel === 'Tạo ghi chú mới',
      );
      expect(noteBtn).toBeDefined();
      await act(async () => {
        noteBtn!.props.onPress();
      });
      const addMusicBtn = findButtonByText(tree, 'Thêm bài hát');
      expect(addMusicBtn).toBeDefined();
      await act(async () => {
        addMusicBtn!.props.onPress();
      });

      const musicInput = tree.root.find(
        node =>
          node.type === TextInput &&
          node.props.accessibilityLabel === 'Tìm kiếm nhạc',
      );
      await act(async () => {
        musicInput.props.onChangeText('SonTung');
      });
      await act(async () => {
        jest.advanceTimersByTime(300);
      });
      expect(
        tree.root.findAllByType(Text).some(n => textOf(n).includes('Lạc Trôi')),
      ).toBe(true);
      expect(
        findPressables(tree).some(
          n => n.props.accessibilityLabel === 'Nghe thử Lạc Trôi',
        ),
      ).toBe(false);

      // Search with empty API result -> stale 'Lạc Trôi' MUST disappear
      await act(async () => {
        musicInput.props.onChangeText('zzznone');
      });
      await act(async () => {
        jest.advanceTimersByTime(300);
      });
      expect(
        tree.root.findAllByType(Text).some(n => textOf(n).includes('Lạc Trôi')),
      ).toBe(false);
      expect(
        tree.root
          .findAllByType(Text)
          .some(n => textOf(n).includes('Không tìm thấy bài hát phù hợp.')),
      ).toBe(true);

      // Cancel music picker and reopen -> query & tracks reset cleanly to defaults
      const cancelMusicBtn = findButtonByText(tree, 'Hủy');
      expect(cancelMusicBtn).toBeDefined();
      await act(async () => {
        cancelMusicBtn!.props.onPress();
      });
      const addMusicBtnAgain = findButtonByText(tree, 'Thêm bài hát');
      await act(async () => {
        addMusicBtnAgain!.props.onPress();
      });
      const musicInputAgain = tree.root.find(
        node =>
          node.type === TextInput &&
          node.props.accessibilityLabel === 'Tìm kiếm nhạc',
      );
      expect(musicInputAgain.props.value).toBe('');
      expect(
        tree.root
          .findAllByType(Text)
          .some(n => textOf(n).includes('Waiting For You')),
      ).toBe(true);
    } finally {
      await act(async () => tree?.unmount());
    }
  });
});
