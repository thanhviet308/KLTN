import { useEffect, useLayoutEffect, useRef } from 'react';

const NEAR_BOTTOM_THRESHOLD_PX = 80;
const SCROLL_SETTLE_DELAY_MS = 160;

/**
 * Keeps a message timeline pinned to the latest message until the reader
 * deliberately scrolls away.
 */
export function useTimelineScroll({
  active,
  conversationId,
  loading,
  dependencies,
}: {
  active: boolean;
  conversationId: string;
  loading: boolean;
  /** Values (messages, pending drafts...) whose change should re-follow. */
  dependencies: unknown[];
}) {
  const list = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const initialScrollPending = useRef(true);
  const activeRef = useRef(active);
  activeRef.current = active;
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const syncNearBottom = () => {
    const node = list.current;
    if (
      !activeRef.current ||
      initialScrollPending.current ||
      !node ||
      node.clientHeight <= 0
    ) {
      return;
    }
    const distanceFromBottom =
      node.scrollHeight - node.scrollTop - node.clientHeight;
    nearBottom.current = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD_PX;
  };

  const scheduleSettleCheck = () => {
    if (settleTimer.current !== undefined) {
      clearTimeout(settleTimer.current);
    }
    settleTimer.current = setTimeout(() => {
      settleTimer.current = undefined;
      syncNearBottom();
    }, SCROLL_SETTLE_DELAY_MS);
  };

  useLayoutEffect(() => {
    if (active) {
      nearBottom.current = true;
      initialScrollPending.current = true;
    }
  }, [active, conversationId]);

  useEffect(() => {
    const container = list.current;
    if (!active || !container) return;
    const onScrollEnd = () => {
      if (settleTimer.current !== undefined) {
        clearTimeout(settleTimer.current);
        settleTimer.current = undefined;
      }
      syncNearBottom();
    };
    container.addEventListener('scrollend', onScrollEnd, { passive: true });
    return () => {
      container.removeEventListener('scrollend', onScrollEnd);
      if (settleTimer.current !== undefined) {
        clearTimeout(settleTimer.current);
        settleTimer.current = undefined;
      }
    };
  }, [active, conversationId]);

  useLayoutEffect(() => {
    const container = list.current;
    if (!active || !container) return;
    const followLatest = () => {
      if (
        (nearBottom.current || initialScrollPending.current) &&
        container.clientHeight > 0
      )
        container.scrollTop = container.scrollHeight;
    };
    followLatest();
    let firstFrame = 0;
    let secondFrame = 0;
    if (!loading && initialScrollPending.current) {
      // Let the loaded history and media placeholders finish layout before
      // treating scroll events as deliberate reader navigation.
      firstFrame = requestAnimationFrame(() => {
        if (!initialScrollPending.current) return;
        followLatest();
        secondFrame = requestAnimationFrame(() => {
          if (!initialScrollPending.current) return;
          followLatest();
          initialScrollPending.current = false;
        });
      });
    }
    // Images and composer/layout changes can resize after messages render.
    // Keep following the bottom only while the reader has not scrolled away.
    const observer = new ResizeObserver(followLatest);
    observer.observe(container);
    for (const child of container.children) observer.observe(child);
    return () => {
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
      observer.disconnect();
    };
  }, [active, conversationId, loading, ...dependencies]);

  /** Event handlers to spread onto the scrollable timeline element. */
  const handlers = {
    onScroll: () => {
      syncNearBottom();
      scheduleSettleCheck();
    },
    onTouchEnd: () => {
      scheduleSettleCheck();
    },
    onTouchCancel: () => {
      scheduleSettleCheck();
    },
  };

  const cancelAutoFollow = () => {
    nearBottom.current = false;
    initialScrollPending.current = false;
  };

  return { list, nearBottom, cancelAutoFollow, handlers };
}
