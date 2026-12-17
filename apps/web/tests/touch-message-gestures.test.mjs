import assert from 'node:assert/strict';
import test from 'node:test';
import {
  armPostTouchClickSuppression,
  consumeSuppressedClick,
  copyPlainText,
  createClickSuppressionState,
  evaluateSwipeTouch,
  isTouchControlElement,
  LONG_PRESS_DELAY_MS,
  markLongPressFired,
  POST_GESTURE_CLICK_SUPPRESS_MS,
  shouldCancelLongPress,
  summarizeMessageForSheet,
  SWIPE_MAX_OFFSET_PX,
} from '../src/features/chat/touch-message-gestures.ts';

test('long-press tolerates sub-threshold tap jitter and cancels on movement', () => {
  assert.ok(LONG_PRESS_DELAY_MS >= 300 && LONG_PRESS_DELAY_MS <= 500);
  assert.equal(shouldCancelLongPress(0, 0), false);
  assert.equal(shouldCancelLongPress(6, -8), false);
  assert.equal(shouldCancelLongPress(9, 0), true);
  assert.equal(shouldCancelLongPress(0, 9), true);
});

test('swipe evaluation prioritizes vertical scroll and locks inward horizontal reply drag', () => {
  assert.deepEqual(
    evaluateSwipeTouch({
      startX: 100,
      startY: 200,
      currentX: 105,
      currentY: 204,
      mine: false,
      axis: 'undecided',
    }),
    { axis: 'undecided', offsetX: 0, ready: false },
  );

  // Vertical timeline scroll wins and ignores subsequent sideways drift.
  const scrollStart = evaluateSwipeTouch({
    startX: 100,
    startY: 200,
    currentX: 104,
    currentY: 218,
    mine: false,
    axis: 'undecided',
  });
  assert.equal(scrollStart.axis, 'vertical');
  assert.deepEqual(
    evaluateSwipeTouch({
      startX: 100,
      startY: 200,
      currentX: 180,
      currentY: 220,
      mine: false,
      axis: scrollStart.axis,
    }),
    { axis: 'vertical', offsetX: 0, ready: false },
  );

  // Peer message (left-aligned) swipes right into reply threshold.
  const peerMid = evaluateSwipeTouch({
    startX: 40,
    startY: 300,
    currentX: 68,
    currentY: 302,
    mine: false,
    axis: 'undecided',
  });
  assert.equal(peerMid.axis, 'horizontal');
  assert.ok(peerMid.offsetX > 0 && peerMid.offsetX < SWIPE_MAX_OFFSET_PX);
  assert.equal(peerMid.ready, false);

  const peerReady = evaluateSwipeTouch({
    startX: 40,
    startY: 300,
    currentX: 145,
    currentY: 305,
    mine: false,
    axis: peerMid.axis,
  });
  assert.equal(peerReady.axis, 'horizontal');
  assert.equal(peerReady.offsetX, SWIPE_MAX_OFFSET_PX);
  assert.equal(peerReady.ready, true);

  // Own message (right-aligned) swipes left into reply threshold, never off right edge.
  const ownWrongDir = evaluateSwipeTouch({
    startX: 250,
    startY: 300,
    currentX: 290,
    currentY: 301,
    mine: true,
    axis: 'undecided',
  });
  assert.deepEqual(ownWrongDir, { axis: 'vertical', offsetX: 0, ready: false });

  const ownReady = evaluateSwipeTouch({
    startX: 250,
    startY: 300,
    currentX: 190,
    currentY: 304,
    mine: true,
    axis: 'undecided',
  });
  assert.equal(ownReady.axis, 'horizontal');
  assert.ok(ownReady.offsetX < 0);
  assert.equal(ownReady.ready, true);
});

test('summarizeMessageForSheet formats previews cleanly for each message type', () => {
  const base = {
    id: 'm1',
    conversationId: 'c1',
    senderId: 'u1',
    clientMessageId: 'cm1',
    sequence: '1',
    type: 'text',
    body: 'Xin chào cả nhà',
    createdAt: '2026-11-15T00:00:00Z',
    editedAt: null,
    deletedAt: null,
  };
  assert.equal(summarizeMessageForSheet(base), 'Xin chào cả nhà');
  assert.equal(
    summarizeMessageForSheet({ ...base, deletedAt: '2026-11-15T00:01:00Z' }),
    'Tin nhắn đã thu hồi',
  );
  assert.equal(
    summarizeMessageForSheet(base, 'Cờ caro 3×3'),
    'Trò chơi · Cờ caro 3×3',
  );
  assert.equal(
    summarizeMessageForSheet({
      ...base,
      type: 'image',
      content: { fileName: 'anh.png' },
    }),
    'Hình ảnh · anh.png',
  );
  assert.equal(
    summarizeMessageForSheet({ ...base, type: 'voice' }),
    'Tin nhắn thoại',
  );
  assert.equal(
    summarizeMessageForSheet({ ...base, type: 'location' }),
    'Vị trí được chia sẻ',
  );
});

/** Minimal DOM-like mock matching CSS tag/class/attribute tokens in closest(). */
function mockElement(tokens, parent = null) {
  const tokenSet = new Set(tokens);
  const el = {
    parentElement: parent,
    closest(selectorList) {
      const selectors = selectorList
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      let cursor = el;
      while (cursor) {
        if (selectors.some((selector) => cursor._tokens.has(selector))) {
          return cursor;
        }
        cursor = cursor.parentElement;
      }
      return null;
    },
    _tokens: tokenSet,
  };
  return el;
}

test('isTouchControlElement allows swipe/long-press on file, voice, image, and location bubbles while ignoring range sliders and action controls', () => {
  // File download button inside .message-media -> ALLOWED
  const mediaWrap = mockElement(['div', '.message-media']);
  const fileButton = mockElement(['button'], mediaWrap);
  assert.equal(isTouchControlElement(fileButton), false);

  // Unloaded image placeholder button & loaded image lightbox trigger -> ALLOWED
  const unloadedImageBtn = mockElement(
    ['button', '.message-media-image-placeholder'],
    mediaWrap,
  );
  const loadedImageBtn = mockElement(
    ['button', '.message-media-image-trigger'],
    mediaWrap,
  );
  const loadedImageImg = mockElement(['img'], loadedImageBtn);
  assert.equal(isTouchControlElement(unloadedImageBtn), false);
  assert.equal(isTouchControlElement(loadedImageBtn), false);
  assert.equal(isTouchControlElement(loadedImageImg), false);

  // Voice player container, play button, transcribe button -> ALLOWED
  const voicePlayer = mockElement(['div', '.voice-player'], mediaWrap);
  const voicePlayBtn = mockElement(['button', '.voice-play'], voicePlayer);
  const voiceTranscribeBtn = mockElement(
    ['button', '.voice-transcribe-trigger'],
    mediaWrap,
  );
  assert.equal(isTouchControlElement(voicePlayer), false);
  assert.equal(isTouchControlElement(voicePlayBtn), false);
  assert.equal(isTouchControlElement(voiceTranscribeBtn), false);

  // Location link -> ALLOWED
  const locationLink = mockElement(['a', '.location-message']);
  assert.equal(isTouchControlElement(locationLink), false);

  // Voice scrubber <input type="range"> -> IGNORED
  const voiceRangeInput = mockElement(['input'], voicePlayer);
  assert.equal(isTouchControlElement(voiceRangeInput), true);

  // Text inputs, textareas, selects -> IGNORED
  assert.equal(isTouchControlElement(mockElement(['textarea'])), true);
  assert.equal(isTouchControlElement(mockElement(['select'])), true);

  // Reaction pills, hover tools, bottom sheet controls -> IGNORED
  const reactionWrap = mockElement(['div', '.reaction-badges']);
  const reactionBtn = mockElement(['button'], reactionWrap);
  assert.equal(isTouchControlElement(reactionBtn), true);

  const toolsWrap = mockElement(['div', '.message-tools']);
  assert.equal(isTouchControlElement(mockElement(['button'], toolsWrap)), true);

  const sheetWrap = mockElement(['div', '.message-bottom-sheet']);
  assert.equal(isTouchControlElement(mockElement(['button'], sheetWrap)), true);

  // Text node (no closest(), delegates via parentElement) inside reaction pill vs file button
  assert.equal(isTouchControlElement({ parentElement: reactionBtn }), true);
  assert.equal(isTouchControlElement({ parentElement: fileButton }), false);
  assert.equal(isTouchControlElement(null), false);
});

test('long-press click suppression stays active on touchend even after holding >1000ms', () => {
  // Press starts at t=0, long-press fires at t=380ms, user keeps holding past 1000ms.
  let state = createClickSuppressionState();
  state = markLongPressFired(state);

  // Still holding at t=1150ms (well past old 830ms expiry): click remains suppressed.
  const whileHeld = consumeSuppressedClick(state, 1150);
  assert.equal(whileHeld.suppressed, true);
  assert.equal(whileHeld.next.holdingSuppressed, true);

  // User lifts finger at t=1200ms -> touchend arms post-touchend suppression window.
  state = armPostTouchClickSuppression(whileHeld.next, 1200);
  assert.equal(state.holdingSuppressed, false);
  assert.equal(state.suppressUntilMs, 1200 + POST_GESTURE_CLICK_SUPPRESS_MS);

  // Browser dispatches synthetic click on image/location link at t=1230ms -> suppressed!
  const syntheticClick = consumeSuppressedClick(state, 1230);
  assert.equal(syntheticClick.suppressed, true);

  // Consuming the synthetic click clears suppression so the next intentional tap works.
  const intentionalTap = consumeSuppressedClick(syntheticClick.next, 1260);
  assert.equal(intentionalTap.suppressed, false);

  // If no synthetic click occurred, suppression naturally expires after window.
  const armed = armPostTouchClickSuppression(
    createClickSuppressionState(),
    2000,
  );
  assert.equal(
    consumeSuppressedClick(armed, 2000 + POST_GESTURE_CLICK_SUPPRESS_MS + 1)
      .suppressed,
    false,
  );
});

test('copyPlainText iOS/WebView fallback uses editable textarea with setSelectionRange and restores focus/selection', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(
    globalThis,
    'navigator',
  );
  const originalDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    'document',
  );
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const steps = [];
  let createdHelper = null;
  let helperAttached = false;
  let restoredFocusCount = 0;

  const previousRange = {
    id: 'saved-range',
    cloneRange() {
      return { id: 'cloned-saved-range' };
    },
  };
  const activeRanges = [previousRange];
  const selection = {
    get rangeCount() {
      return activeRanges.length;
    },
    getRangeAt(index) {
      return activeRanges[index];
    },
    removeAllRanges() {
      activeRanges.length = 0;
    },
    addRange(range) {
      activeRanges.push(range);
    },
  };

  const previousActive = {
    isConnected: true,
    focus(options) {
      restoredFocusCount++;
      steps.push(['restore-focus', options]);
    },
  };

  const body = {
    appendChild(node) {
      helperAttached = true;
      node.parentNode = body;
      steps.push(['append']);
      return node;
    },
    removeChild(node) {
      helperAttached = false;
      node.parentNode = null;
      steps.push(['remove']);
      return node;
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        async writeText() {
          throw new Error('NotAllowedError');
        },
      },
    },
  });

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      getSelection: () => selection,
    },
  });

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      body,
      activeElement: previousActive,
      createElement(tag) {
        assert.equal(tag, 'textarea');
        const attrs = new Map();
        const helper = {
          value: '',
          readOnly: false,
          contentEditable: '',
          inputMode: '',
          tabIndex: 0,
          style: {},
          parentNode: null,
          setAttribute(name, val) {
            attrs.set(name, val);
          },
          getAttribute(name) {
            return attrs.get(name);
          },
          focus(options) {
            steps.push(['focus', options]);
          },
          select() {
            steps.push(['select']);
          },
          setSelectionRange(start, end) {
            steps.push(['setSelectionRange', start, end]);
          },
        };
        createdHelper = helper;
        return helper;
      },
      createRange() {
        return {
          target: null,
          selectNodeContents(node) {
            this.target = node;
            steps.push(['selectNodeContents']);
          },
        };
      },
      execCommand(command) {
        steps.push(['execCommand', command]);
        assert.equal(helperAttached, true);
        assert.equal(createdHelper.readOnly, false);
        assert.equal(createdHelper.getAttribute('readonly'), undefined);
        assert.equal(createdHelper.contentEditable, 'true');
        assert.equal(createdHelper.inputMode, 'none');
        assert.equal(createdHelper.style.fontSize, '16px');
        assert.equal(createdHelper.style.opacity, '0');
        assert.equal(createdHelper.style.pointerEvents, 'none');
        return true;
      },
    },
  });

  try {
    const sample = 'Xin chào iOS Safari 👋\nDòng 2';
    const copied = await copyPlainText(sample);
    assert.equal(copied, true);
    assert.equal(helperAttached, false);
    assert.equal(restoredFocusCount, 1);
    assert.deepEqual(activeRanges, [{ id: 'cloned-saved-range' }]);

    const rangeStepIndex = steps.findIndex(
      (entry) =>
        entry[0] === 'setSelectionRange' &&
        entry[1] === 0 &&
        entry[2] === sample.length,
    );
    const execStepIndex = steps.findIndex(
      (entry) => entry[0] === 'execCommand' && entry[1] === 'copy',
    );
    const removeStepIndex = steps.findIndex((entry) => entry[0] === 'remove');
    assert.ok(rangeStepIndex > 0);
    assert.ok(execStepIndex > rangeStepIndex);
    assert.ok(removeStepIndex > execStepIndex);
  } finally {
    if (originalNavigator)
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
    if (originalDocument)
      Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow)
      Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});
