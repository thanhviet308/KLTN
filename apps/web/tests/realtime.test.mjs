import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import {
  classifyRealtimeErrorDelay,
  extractSocketErrorCode,
} from '../src/lib/realtime-policy.ts';

async function loadRealtimeModule(key) {
  const source = (
    await readFile(new URL('../src/lib/realtime.ts', import.meta.url), 'utf8')
  )
    .replace(
      "import { io, type Socket } from 'socket.io-client';",
      'const io = (...args) => globalThis.__TEST_IO__(...args);',
    )
    .replace(
      "import * as api from './api';",
      'const api = globalThis.__TEST_API__;',
    )
    .replace(
      "from './realtime-policy';",
      `from '${new URL('../src/lib/realtime-policy.ts', import.meta.url).href}';`,
    );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
  return import(
    `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}#${key}`
  );
}

test('realtime reconnect policy refreshes token on auth failures and backs off on limits', () => {
  assert.deepEqual(classifyRealtimeErrorDelay('AUTH_REQUIRED'), {
    refreshAuth: true,
    delayMs: 1500,
  });
  assert.deepEqual(classifyRealtimeErrorDelay('CONNECTION_LIMIT'), {
    refreshAuth: false,
    delayMs: 5000,
  });
  assert.deepEqual(classifyRealtimeErrorDelay('websocket error'), {
    refreshAuth: false,
    delayMs: 2000,
  });
});

test('extractSocketErrorCode reads gateway data.code before Error message', () => {
  const err = Object.assign(new Error('ORIGIN_FORBIDDEN'), {
    data: { code: 'CONNECTION_LIMIT' },
  });
  assert.equal(extractSocketErrorCode(err), 'CONNECTION_LIMIT');
  assert.equal(
    extractSocketErrorCode(new Error('websocket error')),
    'websocket error',
  );
  assert.equal(extractSocketErrorCode(null), '');
});

test('classifyRealtimeResumeAction distinguishes short hide, probe window, long background, and bfcache pageshow', async () => {
  const realtime = await loadRealtimeModule('resume-policy');
  assert.equal(
    realtime.classifyRealtimeResumeAction({
      connected: true,
      hiddenDurationMs: 2000,
      persisted: false,
    }),
    'none',
  );
  assert.equal(
    realtime.classifyRealtimeResumeAction({
      connected: false,
      hiddenDurationMs: 500,
      persisted: false,
    }),
    'connect',
  );
  assert.equal(
    realtime.classifyRealtimeResumeAction({
      connected: true,
      hiddenDurationMs: 8000,
      persisted: false,
    }),
    'probe',
  );
  assert.equal(
    realtime.classifyRealtimeResumeAction({
      connected: true,
      hiddenDurationMs: 20000,
      persisted: false,
    }),
    'reconnect',
  );
  assert.equal(
    realtime.classifyRealtimeResumeAction({
      connected: true,
      hiddenDurationMs: 0,
      persisted: true,
    }),
    'reconnect',
  );
});

test('realtime hub recovers half-open sockets on pageshow bfcache, long background hide, and failed mid-hide probe', async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    'document',
  );
  const originalNow = Date.now;

  let nowMs = 1_000_000;
  Date.now = () => nowMs;

  const windowListeners = new Map();
  const docListeners = new Map();
  let visibilityState = 'visible';

  const emitDom = (store, type, event = {}) => {
    for (const handler of [...(store.get(type) ?? [])]) {
      handler(event);
    }
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener(type, fn) {
        if (!windowListeners.has(type)) windowListeners.set(type, new Set());
        windowListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        windowListeners.get(type)?.delete(fn);
      },
    },
  });

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        docListeners.get(type)?.delete(fn);
      },
    },
  });

  let connectCalls = 0;
  let disconnectCalls = 0;
  let probeHandler = null;
  const socketListeners = new Map();
  const mockSocket = {
    connected: false,
    auth: {},
    on(event, fn) {
      if (!socketListeners.has(event)) socketListeners.set(event, new Set());
      socketListeners.get(event).add(fn);
    },
    removeAllListeners() {
      socketListeners.clear();
    },
    connect() {
      connectCalls++;
      this.connected = true;
      for (const fn of [...(socketListeners.get('connect') ?? [])]) fn();
    },
    disconnect() {
      disconnectCalls++;
      this.connected = false;
      for (const fn of [...(socketListeners.get('disconnect') ?? [])]) {
        fn('io client disconnect');
      }
    },
    timeout() {
      return {
        emit(event, _payload, ack) {
          if (event === 'presence:sync') probeHandler = ack;
        },
      };
    },
  };

  globalThis.__TEST_IO__ = () => mockSocket;
  globalThis.__TEST_API__ = {
    API_ORIGIN: '',
    accessToken: async () => 'token-1',
    refresh: async () => {},
  };

  try {
    const realtime = await loadRealtimeModule('resume-runtime');
    const handle = realtime.acquireChatSocket('User-1');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(connectCalls, 1);
    assert.equal(mockSocket.connected, true);

    // 1. iOS Safari bfcache restore (pageshow persisted=true) force-reconnects half-open socket.
    emitDom(windowListeners, 'pageshow', { persisted: true });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(disconnectCalls, 1);
    assert.equal(connectCalls, 2);

    // 2. Backgrounded for 20s -> visibilitychange visible force-reconnects.
    visibilityState = 'hidden';
    emitDom(docListeners, 'visibilitychange');
    nowMs += 20_000;
    visibilityState = 'visible';
    emitDom(docListeners, 'visibilitychange');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(disconnectCalls, 2);
    assert.equal(connectCalls, 3);

    // 3. Backgrounded for 8s -> probes with presence:sync; probe timeout triggers reconnect.
    visibilityState = 'hidden';
    emitDom(docListeners, 'visibilitychange');
    nowMs += 8_000;
    visibilityState = 'visible';
    emitDom(docListeners, 'visibilitychange');
    assert.equal(typeof probeHandler, 'function');
    assert.equal(disconnectCalls, 2);
    probeHandler(new Error('operation has timed out'));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(disconnectCalls, 3);
    assert.equal(connectCalls, 4);

    // 4. Teardown removes all registered window/document listeners.
    handle.release();
    assert.equal(windowListeners.get('pageshow')?.size ?? 0, 0);
    assert.equal(windowListeners.get('pagehide')?.size ?? 0, 0);
    assert.equal(windowListeners.get('online')?.size ?? 0, 0);
    assert.equal(windowListeners.get('focus')?.size ?? 0, 0);
    assert.equal(docListeners.get('visibilitychange')?.size ?? 0, 0);
  } finally {
    Date.now = originalNow;
    delete globalThis.__TEST_IO__;
    delete globalThis.__TEST_API__;
    if (originalWindow)
      Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
    if (originalDocument)
      Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});
