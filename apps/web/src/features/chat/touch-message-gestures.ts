import type { Message } from '../../lib/chat-model';

export const LONG_PRESS_DELAY_MS = 380;
export const POST_GESTURE_CLICK_SUPPRESS_MS = 500;
export const TOUCH_MOVE_CANCEL_PX = 8;
export const SWIPE_LOCK_THRESHOLD_PX = 10;
export const SWIPE_REPLY_TRIGGER_PX = 50;
export const SWIPE_MAX_OFFSET_PX = 68;

export type SwipeAxis = 'undecided' | 'horizontal' | 'vertical';

export interface SwipeEvaluation {
  axis: SwipeAxis;
  offsetX: number;
  ready: boolean;
}

export interface ClickSuppressionState {
  holdingSuppressed: boolean;
  suppressUntilMs: number;
}

export function createClickSuppressionState(): ClickSuppressionState {
  return { holdingSuppressed: false, suppressUntilMs: 0 };
}

/**
 * Latches click suppression while a long-press hold is still active so holding
 * past 830ms / 1000ms never expires before the finger lifts.
 */
export function markLongPressFired(
  state: ClickSuppressionState,
): ClickSuppressionState {
  return { ...state, holdingSuppressed: true };
}

/**
 * Arms a short post-touchend click suppression window after a long-press or
 * horizontal swipe-to-reply completes.
 */
export function armPostTouchClickSuppression(
  state: ClickSuppressionState,
  nowMs: number,
  windowMs = POST_GESTURE_CLICK_SUPPRESS_MS,
): ClickSuppressionState {
  return {
    holdingSuppressed: false,
    suppressUntilMs: Math.max(state.suppressUntilMs, nowMs + windowMs),
  };
}

/**
 * Determines whether a click event should be swallowed following a touch
 * gesture and returns the updated state. Consuming a post-touchend suppression
 * allows the next intentional tap to work immediately.
 */
export function consumeSuppressedClick(
  state: ClickSuppressionState,
  nowMs: number,
): { suppressed: boolean; next: ClickSuppressionState } {
  if (state.holdingSuppressed) {
    return { suppressed: true, next: state };
  }
  if (nowMs <= state.suppressUntilMs) {
    return {
      suppressed: true,
      next: { holdingSuppressed: false, suppressUntilMs: 0 },
    };
  }
  return { suppressed: false, next: state };
}

/**
 * Cancels a pending long-press hold once the finger drifts past tap jitter.
 */
export function shouldCancelLongPress(dx: number, dy: number): boolean {
  return (
    Math.abs(dx) > TOUCH_MOVE_CANCEL_PX || Math.abs(dy) > TOUCH_MOVE_CANCEL_PX
  );
}

/**
 * Classifies single-finger drag motion on a message bubble so vertical timeline
 * scrolling stays native while inward horizontal pulls slide into quick reply.
 */
export function evaluateSwipeTouch({
  startX,
  startY,
  currentX,
  currentY,
  mine,
  axis,
}: {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  mine: boolean;
  axis: SwipeAxis;
}): SwipeEvaluation {
  if (axis === 'vertical') {
    return { axis: 'vertical', offsetX: 0, ready: false };
  }

  const dx = currentX - startX;
  const dy = currentY - startY;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  let nextAxis = axis;
  if (nextAxis === 'undecided') {
    if (absDx <= SWIPE_LOCK_THRESHOLD_PX && absDy <= SWIPE_LOCK_THRESHOLD_PX) {
      return { axis: 'undecided', offsetX: 0, ready: false };
    }
    if (absDy >= absDx * 0.9) {
      return { axis: 'vertical', offsetX: 0, ready: false };
    }
    const inward = mine ? -dx : dx;
    if (inward <= 0) {
      return { axis: 'vertical', offsetX: 0, ready: false };
    }
    nextAxis = 'horizontal';
  }

  const inward = Math.max(0, mine ? -dx : dx);
  const magnitude = Math.min(SWIPE_MAX_OFFSET_PX, Math.round(inward * 0.72));
  const offsetX = magnitude === 0 ? 0 : mine ? -magnitude : magnitude;
  return {
    axis: nextAxis,
    offsetX,
    ready: inward >= SWIPE_REPLY_TRIGGER_PX,
  };
}

/**
 * Selector for controls that own their own touch drag/tap interactions
 * (e.g., audio range scrubbers, form fields, reaction pills, action sheets)
 * without blocking swipe-to-reply or long-press on media/file/voice/location bubbles.
 */
export const TOUCH_CONTROL_IGNORE_SELECTOR = [
  'input',
  'textarea',
  'select',
  'audio[controls]',
  'video[controls]',
  '.reaction-badges',
  '.message-tools',
  '.sent-status-row',
  '.read-avatars',
  '.message-bottom-sheet',
  '.message-action-menu',
  '.message-action-dialog',
  '.voice-transcript-note',
  '.translation-note',
  '.spam-warning',
  '[data-touch-gesture-ignore="true"]',
].join(', ');

/**
 * Avoids hijacking touch gestures inside range scrubbers, form inputs,
 * reaction pills, or explicit action-sheet controls while still allowing
 * swipe-to-reply and long-press on file, voice, image, and location bubbles.
 */
export function isTouchControlElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const element =
    'closest' in target && typeof target.closest === 'function'
      ? (target as { closest: (selector: string) => unknown })
      : 'parentElement' in target &&
          target.parentElement &&
          typeof (target.parentElement as { closest?: unknown }).closest ===
            'function'
        ? (target.parentElement as { closest: (selector: string) => unknown })
        : null;
  if (!element) {
    return false;
  }
  return element.closest(TOUCH_CONTROL_IGNORE_SELECTOR) !== null;
}

/**
 * Detects touch-first devices where message actions belong in gestures rather than hover bars.
 */
export function isCoarseTouchDevice(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(hover: none), (pointer: coarse)').matches;
}

/**
 * Builds a concise preview string for the mobile long-press action sheet header.
 */
export function summarizeMessageForSheet(
  message: Message,
  gameTitle?: string,
): string {
  if (message.deletedAt) return 'Tin nhắn đã thu hồi';
  if (gameTitle) return `Trò chơi · ${gameTitle}`;
  if (message.type === 'image') {
    return message.content?.fileName
      ? `Hình ảnh · ${message.content.fileName}`
      : 'Hình ảnh';
  }
  if (message.type === 'voice') return 'Tin nhắn thoại';
  if (message.type === 'file') {
    return message.content?.fileName
      ? `Tệp · ${message.content.fileName}`
      : 'Tệp đính kèm';
  }
  if (message.type === 'location') return 'Vị trí được chia sẻ';
  return (message.body ?? '').trim() || 'Tin nhắn';
}

/**
 * Copies plain text using Clipboard API with an iOS Safari / mobile WebView
 * compatible textarea fallback.
 */
export async function copyPlainText(value: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      /* Fallback below supports restricted mobile WebViews. */
    }
  }
  if (typeof document === 'undefined' || !document.body) return false;

  const previousActive = document.activeElement as
    | (Element & {
        focus?: (options?: FocusOptions) => void;
        isConnected?: boolean;
      })
    | null;
  const selection =
    typeof window !== 'undefined' && typeof window.getSelection === 'function'
      ? window.getSelection()
      : typeof document.getSelection === 'function'
        ? document.getSelection()
        : null;
  const savedRanges: Range[] = [];
  if (selection && selection.rangeCount > 0) {
    for (let index = 0; index < selection.rangeCount; index++) {
      try {
        savedRanges.push(selection.getRangeAt(index).cloneRange());
      } catch {
        /* Ignore unreadable ranges from shadow DOM or restricted WebViews. */
      }
    }
  }

  const helper = document.createElement('textarea');
  try {
    helper.value = value;
    helper.contentEditable = 'true';
    helper.readOnly = false;
    helper.inputMode = 'none';
    helper.tabIndex = -1;
    helper.setAttribute?.('aria-hidden', 'true');
    helper.style.position = 'fixed';
    helper.style.top = '0';
    helper.style.left = '0';
    helper.style.width = '2em';
    helper.style.height = '2em';
    helper.style.padding = '0';
    helper.style.border = '0';
    helper.style.outline = 'none';
    helper.style.boxShadow = 'none';
    helper.style.background = 'transparent';
    helper.style.fontSize = '16px';
    helper.style.opacity = '0';
    helper.style.pointerEvents = 'none';
    document.body.appendChild(helper);

    try {
      helper.focus({ preventScroll: true });
    } catch {
      helper.focus?.();
    }
    helper.select?.();
    if (selection && typeof document.createRange === 'function') {
      try {
        const range = document.createRange();
        range.selectNodeContents(helper);
        selection.removeAllRanges();
        selection.addRange(range);
      } catch {
        /* Fall through to setSelectionRange below. */
      }
    }
    if (typeof helper.setSelectionRange === 'function') {
      helper.setSelectionRange(0, value.length);
    }

    return typeof document.execCommand === 'function'
      ? document.execCommand('copy')
      : false;
  } catch {
    return false;
  } finally {
    if (helper.parentNode) {
      helper.parentNode.removeChild(helper);
    } else if (typeof document.body.removeChild === 'function') {
      try {
        document.body.removeChild(helper);
      } catch {
        /* Already detached. */
      }
    }
    if (selection) {
      try {
        selection.removeAllRanges();
        for (const range of savedRanges) {
          selection.addRange(range);
        }
      } catch {
        /* Ignore selection restoration errors. */
      }
    }
    if (
      previousActive &&
      previousActive !== helper &&
      previousActive !== document.body &&
      previousActive.isConnected !== false &&
      typeof previousActive.focus === 'function'
    ) {
      try {
        previousActive.focus({ preventScroll: true });
      } catch {
        try {
          previousActive.focus();
        } catch {
          /* Ignore focus restoration errors. */
        }
      }
    }
  }
}
