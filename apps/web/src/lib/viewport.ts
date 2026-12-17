export type WorkspaceViewportAction =
  | {
      mode: 'fixed';
      heightPx: number;
      topPx: number;
      resetWindowScroll: boolean;
    }
  | { mode: 'clear' };

export function resolveWorkspaceViewportAction({
  isWorkspaceShell,
  innerWidth,
  visualHeight,
  offsetTop,
}: {
  isWorkspaceShell: boolean;
  innerWidth: number;
  visualHeight: number;
  offsetTop: number;
}): WorkspaceViewportAction {
  if (!isWorkspaceShell || innerWidth > 900) {
    return { mode: 'clear' };
  }
  return {
    mode: 'fixed',
    heightPx: Math.round(visualHeight),
    topPx: Math.max(0, Math.round(offsetTop)),
    // Positive visual offsetTop happens legitimately when iOS Safari pans for the soft keyboard.
    // Only request a window scroll reset on negative rubber-band overscroll; App.tsx still
    // resets non-zero window.scrollY and re-reads the post-scroll visualViewport offsetTop.
    resetWindowScroll: offsetTop < -1,
  };
}
