/**
 * Letting the main window go while it sits in the tray — and keeping it while
 * its page is doing something.
 *
 * The page is most of what Shark Deck holds in memory while nobody looks at
 * it (measured 2026-11-29 on a built copy: 470 MB with the window, 296 MB once
 * it was let go). Everything that works from the tray — devices, auto-switch,
 * the switch card — runs in the main process, so the page can go and be built
 * again on the next open. See `RELEASE_AFTER_MS` in index.ts.
 *
 * Kept apart from index.ts so the timing can be tested without Electron.
 */
export interface WindowReleaseDeps {
  /** How long the window stays hidden before it is let go. */
  delayMs: number;
  /** Is there a window, and is it out of sight? */
  hiddenWindow: () => boolean;
  /**
   * Is the page doing something that must not stop — ambient lighting, which
   * measures the screen there, or a change nobody applied? Asked again a
   * delay later.
   */
  busy: () => boolean;
  /** Let the window go. */
  release: () => void;
}

export interface WindowRelease {
  /** The window was hidden to the tray: let it go if it stays hidden. */
  hidden(): void;
  /** The window is back in sight: keep it. */
  shown(): void;
  /** A release is waiting to happen. */
  pending(): boolean;
}

export function windowRelease(deps: WindowReleaseDeps): WindowRelease {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const schedule = () => {
    cancel();
    timer = setTimeout(() => {
      timer = null;
      // Shown again (or already gone) in the meantime: nothing to let go.
      if (!deps.hiddenWindow()) return;
      if (deps.busy()) {
        schedule();
        return;
      }
      deps.release();
    }, deps.delayMs);
  };
  return { hidden: schedule, shown: cancel, pending: () => timer !== null };
}
