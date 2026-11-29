import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { windowRelease } from './windowRelease';

/**
 * The window is let go once it has sat hidden in the tray for a while, and
 * kept while its page is doing something (ambient lighting, a change nobody
 * applied). Measured on a built copy, 2026-11-29: 470 MB with the window,
 * 296 MB once it was let go.
 */
describe('windowRelease', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const rig = (over: { hidden?: boolean; busy?: boolean } = {}) => {
    const state = { hidden: over.hidden ?? true, busy: over.busy ?? false };
    const release = vi.fn();
    const r = windowRelease({
      delayMs: 60_000,
      hiddenWindow: () => state.hidden,
      busy: () => state.busy,
      release,
    });
    return { r, release, state };
  };

  it('lets the window go once it has stayed hidden for the delay, not before', () => {
    const { r, release } = rig();
    r.hidden();
    vi.advanceTimersByTime(59_000);
    expect(release).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(release).toHaveBeenCalledTimes(1);
    expect(r.pending()).toBe(false);
  });

  it('keeps a window shown again before the delay', () => {
    const { r, release } = rig();
    r.hidden();
    vi.advanceTimersByTime(30_000);
    r.shown();
    vi.advanceTimersByTime(60_000);
    expect(release).not.toHaveBeenCalled();
  });

  it('keeps the window while its page is busy, and lets it go once it is not', () => {
    const { r, release, state } = rig({ busy: true });
    r.hidden();
    vi.advanceTimersByTime(60_000);
    expect(release).not.toHaveBeenCalled();
    expect(r.pending()).toBe(true);
    state.busy = false;
    vi.advanceTimersByTime(60_000);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('does nothing for a window already back in sight, or gone', () => {
    const { r, release, state } = rig();
    r.hidden();
    state.hidden = false;
    vi.advanceTimersByTime(60_000);
    expect(release).not.toHaveBeenCalled();
    expect(r.pending()).toBe(false);
  });

  it('restarts the wait on every hide', () => {
    const { r, release } = rig();
    r.hidden();
    vi.advanceTimersByTime(50_000);
    r.hidden();
    vi.advanceTimersByTime(50_000);
    expect(release).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
