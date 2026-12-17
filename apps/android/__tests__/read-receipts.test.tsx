import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';
import * as api from '../src/api';
import { useReadReceipts } from '../src/features/chat/use-read-receipts';

jest.mock('../src/api', () => ({
  authenticated: jest.fn(),
  ApiError: class extends Error {},
}));

beforeEach(() => {
  jest.clearAllMocks();
});

test('batches visible incoming messages to a single POST for the highest sequence', async () => {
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
  const items = [
    { senderId: 'alice', sequence: '1', isViewable: true },
    { senderId: 'bob', sequence: '5', isViewable: true },
    { senderId: 'carol', sequence: '3', isViewable: true },
    { senderId: 'me', sequence: '6', isViewable: true },
    { senderId: 'deleted', sequence: '7', isViewable: true, deleted: true },
    { senderId: 'offscreen', sequence: '8', isViewable: false },
  ].map((entry, index) => ({
    item: {
      id: `msg-${entry.sequence}`,
      conversationId: 'group',
      senderId: entry.senderId,
      sequence: entry.sequence,
      deletedAt: entry.deleted ? 'today' : null,
    },
    index,
    key: String(index),
    isViewable: entry.isViewable,
  }));
  try {
    await act(async () => {
      tree = Renderer.create(<Chat />);
    });
    for (let repeat = 0; repeat < 2; repeat++) {
      await act(async () => visible({ viewableItems: items }));
      await act(async () => jest.advanceTimersByTimeAsync(1000));
    }
    // Only ONE POST for the highest eligible visible sequence ('5').
    expect(jest.mocked(api.authenticated).mock.calls).toEqual([
      ['/conversations/group/messages/read', { messageId: 'msg-5' }],
    ]);

    // Scrolling back to older sequence ('2') does not trigger another POST.
    await act(async () =>
      visible({
        viewableItems: [
          {
            item: {
              id: 'msg-2',
              conversationId: 'group',
              senderId: 'alice',
              sequence: '2',
              deletedAt: null,
            },
            isViewable: true,
          },
        ],
      }),
    );
    await act(async () => jest.advanceTimersByTimeAsync(1000));
    expect(jest.mocked(api.authenticated)).toHaveBeenCalledTimes(1);

    // Rapid updates to newer messages coalesce to the highest sequence ('11').
    await act(async () =>
      visible({
        viewableItems: [
          {
            item: {
              id: 'msg-9',
              conversationId: 'group',
              senderId: 'alice',
              sequence: '9',
              deletedAt: null,
            },
            isViewable: true,
          },
        ],
      }),
    );
    await act(async () =>
      visible({
        viewableItems: [
          {
            item: {
              id: 'msg-11',
              conversationId: 'group',
              senderId: 'bob',
              sequence: '11',
              deletedAt: null,
            },
            isViewable: true,
          },
        ],
      }),
    );
    await act(async () => jest.advanceTimersByTimeAsync(1000));
    expect(jest.mocked(api.authenticated).mock.calls).toEqual([
      ['/conversations/group/messages/read', { messageId: 'msg-5' }],
      ['/conversations/group/messages/read', { messageId: 'msg-11' }],
    ]);
  } finally {
    await act(async () => tree?.unmount());
    jest.useRealTimers();
  }
});
