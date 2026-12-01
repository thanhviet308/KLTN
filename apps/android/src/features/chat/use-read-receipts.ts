import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as api from '../../api';

type ReceiptMessage = Pick<
  api.Message,
  'id' | 'conversationId' | 'senderId' | 'deletedAt'
>;

export function useReadReceipts(
  conversationId: string,
  userId: string,
  enabled: boolean,
  fail: (error: unknown) => void,
) {
  const [visible, setVisible] = useState<ReceiptMessage[]>([]);
  const [foreground, setForeground] = useState(
    AppState.currentState === 'active',
  );
  const acknowledged = useRef(new Set<string>());
  const pending = useRef(new Set<string>());
  const inFlight = useRef(false);
  const nextAttemptAt = useRef(0);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state =>
      setForeground(state === 'active'),
    );
    return () => listener.remove();
  }, []);

  useEffect(() => {
    if (!enabled || !foreground) return;
    for (const message of visible) {
      if (
        message.conversationId === conversationId &&
        message.senderId !== userId &&
        !message.deletedAt &&
        !acknowledged.current.has(message.id)
      )
        pending.current.add(message.id);
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      if (!stopped && pending.current.size) {
        timer = setTimeout(
          () => void send(),
          Math.max(
            0,
            nextAttemptAt.current - Date.now(),
            inFlight.current ? 250 : 0,
          ),
        );
      }
    }
    async function send() {
      if (stopped || AppState.currentState !== 'active') return;
      if (inFlight.current || Date.now() < nextAttemptAt.current) {
        schedule();
        return;
      }
      const id = pending.current.values().next().value;
      if (!id) return;
      inFlight.current = true;
      nextAttemptAt.current = Date.now() + 250;
      try {
        await api.authenticated(
          `/conversations/${conversationId}/messages/read`,
          { messageId: id },
        );
        acknowledged.current.add(id);
        pending.current.delete(id);
      } catch (error) {
        const status = error instanceof api.ApiError ? error.status : 0;
        if (status === 429 || !status || status >= 500) {
          nextAttemptAt.current = Date.now() + (status === 429 ? 60_000 : 5000);
        } else {
          pending.current.delete(id);
          if (!stopped && status !== 404) fail(error);
        }
      } finally {
        inFlight.current = false;
        schedule();
      }
    }
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [conversationId, enabled, fail, foreground, userId, visible]);

  return useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: { item: ReceiptMessage; isViewable: boolean }[];
    }) => {
      setVisible(
        viewableItems
          .filter(token => token.isViewable)
          .map(token => token.item),
      );
    },
    [],
  );
}
