import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function sounds() {
  const source = await readFile(
    new URL('../src/lib/notification-sounds.ts', import.meta.url),
    'utf8',
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
  return import(
    `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}#${crypto.randomUUID()}`
  );
}

test('message sound plays two short tones', async () => {
  const originalWindow = globalThis.window;
  let starts = 0;
  globalThis.window = fakeWindow(() => starts++);
  try {
    const audio = await sounds();
    await audio.playMessageSound();
    assert.equal(starts, 2);
  } finally {
    globalThis.window = originalWindow;
  }
});

test('incoming ringtone stops its repeating timer', async () => {
  const originalWindow = globalThis.window;
  let starts = 0;
  let repeat;
  let cleared = false;
  const browser = fakeWindow(() => starts++);
  browser.setInterval = (callback) => {
    repeat = callback;
    return 7;
  };
  browser.clearInterval = (id) => {
    assert.equal(id, 7);
    cleared = true;
  };
  globalThis.window = browser;
  try {
    const audio = await sounds();
    const stop = audio.startIncomingCallRingtone();
    await Promise.resolve();
    assert.equal(starts, 3);
    repeat();
    await Promise.resolve();
    assert.equal(starts, 6);
    stop();
    assert.equal(cleared, true);
    repeat();
    await Promise.resolve();
    assert.equal(starts, 6);
  } finally {
    globalThis.window = originalWindow;
  }
});

test('interrupted AudioContext state (iOS Safari) resumes and plays sound', async () => {
  const originalWindow = globalThis.window;
  let starts = 0;
  let resumeCalls = 0;
  const browser = fakeWindow(() => starts++, {
    initialState: 'interrupted',
    onResume(ctx) {
      resumeCalls++;
      ctx.state = 'running';
    },
  });
  globalThis.window = browser;
  try {
    const audio = await sounds();
    await audio.playMessageSound();
    assert.equal(resumeCalls, 1);
    assert.equal(starts, 2);
  } finally {
    globalThis.window = originalWindow;
  }
});

test('installAudioUnlock stays active after first tap and recovers interrupted audio on later taps and visibilitychange', async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  let resumeCalls = 0;
  let latestContext;
  const windowListeners = new Map();
  const documentListeners = new Map();
  const windowOptions = [];

  const browser = fakeWindow(() => {}, {
    initialState: 'suspended',
    onCreate(ctx) {
      latestContext = ctx;
    },
    onResume(ctx) {
      resumeCalls++;
      ctx.state = 'running';
    },
  });
  browser.addEventListener = (type, fn, options) => {
    windowOptions.push({ type, options });
    if (!windowListeners.has(type)) windowListeners.set(type, new Set());
    windowListeners.get(type).add(fn);
  };
  browser.removeEventListener = (type, fn) => {
    windowListeners.get(type)?.delete(fn);
  };

  const fakeDoc = {
    visibilityState: 'visible',
    addEventListener(type, fn) {
      if (!documentListeners.has(type)) documentListeners.set(type, new Set());
      documentListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      documentListeners.get(type)?.delete(fn);
    },
  };

  globalThis.window = browser;
  globalThis.document = fakeDoc;
  try {
    const audio = await sounds();
    const dispose = audio.installAudioUnlock();

    // Must not use { once: true } so iOS interruptions can always be recovered.
    for (const entry of windowOptions) {
      assert.notEqual(entry.options?.once, true);
    }
    assert.ok(windowListeners.get('pointerdown')?.size === 1);
    assert.ok(windowListeners.get('touchend')?.size === 1);
    assert.ok(windowListeners.get('keydown')?.size === 1);
    assert.ok(documentListeners.get('visibilitychange')?.size === 1);

    // First interaction unlocks suspended AudioContext.
    for (const fn of windowListeners.get('pointerdown')) fn();
    await Promise.resolve();
    assert.equal(resumeCalls, 1);
    assert.equal(latestContext.state, 'running');

    // Simulate iOS background/call interrupting AudioContext.
    latestContext.state = 'interrupted';

    // Subsequent touchend re-unlocks without needing re-install.
    for (const fn of windowListeners.get('touchend')) fn();
    await Promise.resolve();
    assert.equal(resumeCalls, 2);
    assert.equal(latestContext.state, 'running');

    // Simulate another interruption followed by returning to foreground.
    latestContext.state = 'interrupted';
    for (const fn of documentListeners.get('visibilitychange')) fn();
    await Promise.resolve();
    assert.equal(resumeCalls, 3);
    assert.equal(latestContext.state, 'running');

    dispose();
    assert.equal(windowListeners.get('pointerdown')?.size, 0);
    assert.equal(windowListeners.get('touchend')?.size, 0);
    assert.equal(windowListeners.get('keydown')?.size, 0);
    assert.equal(documentListeners.get('visibilitychange')?.size, 0);
  } finally {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
  }
});

function fakeWindow(onStart, options = {}) {
  const { initialState = 'running', onCreate, onResume } = options;
  class FakeAudioContext {
    state = initialState;
    currentTime = 0;
    destination = {};
    constructor() {
      onCreate?.(this);
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: { setValueAtTime() {} },
        connect() {
          return this;
        },
        start: onStart,
        stop() {},
      };
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {
          return this;
        },
      };
    }
    async resume() {
      onResume?.(this);
    }
  }
  return {
    AudioContext: FakeAudioContext,
    addEventListener() {},
    removeEventListener() {},
    setInterval,
    clearInterval,
  };
}
