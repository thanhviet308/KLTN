import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';
import * as api from '../src/api';
import { useReadReceipts } from '../src/features/chat/use-read-receipts';

jest.mock('../src/api', () => ({
  authenticated: jest.fn(),
  ApiError: class extends Error {},
}));

test('acknowledges each visible incoming group message once, even with an outgoing message last', async () => {
  jest.useFakeTimers();
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  const fail = jest.fn();
  let visible!: ReturnType<typeof useReadReceipts>;
  function Chat() {
    visible = useReadReceipts('group', 'me', true, fail);
    return null;
  }
  let tree: Renderer.ReactTestRenderer | undefined;
  const items = ['alice', 'bob', 'me', 'deleted', 'offscreen'].map(
    (senderId, index) => ({
      item: {
        id: String(index),
        conversationId: 'group',
        senderId,
        deletedAt: senderId === 'deleted' ? 'today' : null,
      },
      index,
      key: String(index),
      isViewable: senderId !== 'offscreen',
    }),
  );
  try {
    await act(async () => {
      tree = Renderer.create(<Chat />);
    });
    for (let repeat = 0; repeat < 2; repeat++) {
      await act(async () => visible({ viewableItems: items }));
      await act(async () => jest.advanceTimersByTimeAsync(1000));
    }
    expect(jest.mocked(api.authenticated).mock.calls).toEqual([
      ['/conversations/group/messages/read', { messageId: '0' }],
      ['/conversations/group/messages/read', { messageId: '1' }],
    ]);
  } finally {
    await act(async () => tree?.unmount());
    jest.useRealTimers();
  }
});
