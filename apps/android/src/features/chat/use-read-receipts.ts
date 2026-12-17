import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as api from '../../api';

type ReceiptMessage = Pick<
  api.Message,
  'id' | 'conversationId' | 'senderId' | 'deletedAt'
> & {
  sequence?: string;
};

interface PendingCandidate {
  id: string;
  sequence: bigint | null;
}

const RECEIPT_BATCH_DELAY_MS = 150;

function parseSequence(value?: string): bigint | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  try {
    return BigInt(trimmed);
  } catch {
    return null;
  }
}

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
  const highestAckedSeq = useRef<bigint | null>(null);
  const pendingTarget = useRef<PendingCandidate | null>(null);
  const inFlight = useRef(false);
  const nextAttemptAt = useRef(0);
  const activeConversationRef = useRef(conversationId);
  activeConversationRef.current = conversationId;

  useEffect(() => {
    acknowledged.current.clear();
    highestAckedSeq.current = null;
    pendingTarget.current = null;
    inFlight.current = false;
    nextAttemptAt.current = 0;
  }, [conversationId]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state =>
      setForeground(state === 'active'),
    );
    return () => listener.remove();
  }, []);

  useEffect(() => {
    if (!enabled || !foreground) return;
    let best: PendingCandidate | null = pendingTarget.current;
    for (const message of visible) {
      if (
        message.conversationId !== conversationId ||
        message.senderId === userId ||
        message.deletedAt ||
        acknowledged.current.has(message.id)
      ) {
        continue;
      }
      const seq = parseSequence(message.sequence);
      if (
        seq !== null &&
        highestAckedSeq.current !== null &&
        seq <= highestAckedSeq.current
      ) {
        continue;
      }
      if (!best) {
        best = { id: message.id, sequence: seq };
      } else if (seq !== null && best.sequence !== null) {
        if (seq > best.sequence) {
          best = { id: message.id, sequence: seq };
        }
      } else if (seq !== null && best.sequence === null) {
        best = { id: message.id, sequence: seq };
      } else if (seq === null && best.sequence === null) {
        best = { id: message.id, sequence: null };
      }
    }
    if (
      best &&
      best.sequence !== null &&
      highestAckedSeq.current !== null &&
      best.sequence <= highestAckedSeq.current
    ) {
      best = null;
    }
    pendingTarget.current = best;

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule(delayOverride?: number) {
      if (stopped || !pendingTarget.current) return;
      if (timer) clearTimeout(timer);
      const waitMs = Math.max(
        delayOverride ?? RECEIPT_BATCH_DELAY_MS,
        nextAttemptAt.current - Date.now(),
        inFlight.current ? 250 : 0,
      );
      timer = setTimeout(() => void send(), waitMs);
    }
    async function send() {
      if (stopped || AppState.currentState !== 'active') return;
      if (inFlight.current || Date.now() < nextAttemptAt.current) {
        schedule();
        return;
      }
      const target = pendingTarget.current;
      if (!target) return;
      if (
        acknowledged.current.has(target.id) ||
        (target.sequence !== null &&
          highestAckedSeq.current !== null &&
          target.sequence <= highestAckedSeq.current)
      ) {
        pendingTarget.current = null;
        return;
      }
      inFlight.current = true;
      nextAttemptAt.current = Date.now() + 250;
      const activeConversation = conversationId;
      try {
        await api.authenticated(
          `/conversations/${activeConversation}/messages/read`,
          { messageId: target.id },
        );
        if (activeConversationRef.current !== activeConversation) return;
        acknowledged.current.add(target.id);
        if (
          target.sequence !== null &&
          (highestAckedSeq.current === null ||
            target.sequence > highestAckedSeq.current)
        ) {
          highestAckedSeq.current = target.sequence;
        }
        const current = pendingTarget.current;
        if (
          current &&
          (current.id === target.id ||
            (current.sequence !== null &&
              highestAckedSeq.current !== null &&
              current.sequence <= highestAckedSeq.current))
        ) {
          pendingTarget.current = null;
        }
      } catch (error) {
        if (activeConversationRef.current !== activeConversation) return;
        const status = error instanceof api.ApiError ? error.status : 0;
        if (status === 429 || !status || status >= 500) {
          nextAttemptAt.current = Date.now() + (status === 429 ? 60_000 : 5000);
        } else {
          if (pendingTarget.current?.id === target.id) {
            pendingTarget.current = null;
          }
          if (!stopped && status !== 404) fail(error);
        }
      } finally {
        if (activeConversationRef.current === activeConversation) {
          inFlight.current = false;
          schedule(0);
        }
      }
    }
    schedule();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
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
