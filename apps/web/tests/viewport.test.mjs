import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveWorkspaceViewportAction } from '../src/lib/viewport.ts';

test('auth and scrollable non-workspace pages never lock --app-h or reset window scroll', () => {
  assert.deepEqual(
    resolveWorkspaceViewportAction({
      isWorkspaceShell: false,
      innerWidth: 390,
      visualHeight: 460,
      offsetTop: 120,
    }),
    { mode: 'clear' },
  );
});

test('mobile workspace shell syncs fixed viewport height, positive visual offsetTop, and resets negative overscroll', () => {
  assert.deepEqual(
    resolveWorkspaceViewportAction({
      isWorkspaceShell: true,
      innerWidth: 390,
      visualHeight: 468.4,
      offsetTop: 24,
    }),
    { mode: 'fixed', heightPx: 468, topPx: 24, resetWindowScroll: false },
  );
  assert.deepEqual(
    resolveWorkspaceViewportAction({
      isWorkspaceShell: true,
      innerWidth: 390,
      visualHeight: 468.4,
      offsetTop: 0.4,
    }),
    { mode: 'fixed', heightPx: 468, topPx: 0, resetWindowScroll: false },
  );
  assert.deepEqual(
    resolveWorkspaceViewportAction({
      isWorkspaceShell: true,
      innerWidth: 390,
      visualHeight: 468.4,
      offsetTop: 120.6,
    }),
    { mode: 'fixed', heightPx: 468, topPx: 121, resetWindowScroll: false },
  );
  assert.deepEqual(
    resolveWorkspaceViewportAction({
      isWorkspaceShell: true,
      innerWidth: 390,
      visualHeight: 740,
      offsetTop: -18,
    }),
    { mode: 'fixed', heightPx: 740, topPx: 0, resetWindowScroll: true },
  );
});

test('desktop viewports clear mobile --app-h override even inside workspace shell', () => {
  assert.deepEqual(
    resolveWorkspaceViewportAction({
      isWorkspaceShell: true,
      innerWidth: 1280,
      visualHeight: 800,
      offsetTop: 0,
    }),
    { mode: 'clear' },
  );
});
