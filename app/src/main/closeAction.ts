/**
 * Whether Shark Deck quits once its main window is gone (main/index.ts, the
 * window's `closed` event).
 *
 * Yes when it closed for real and nothing is meant to stay: with no tray
 * there is no way back to a window, and with "Close to tray" off the owner
 * asked for nothing to go on running. It used to quit only for a missing
 * tray, so with one, Shark Deck went on in it whatever the setting said (an
 * owner's report on Linux, issue #4, 2026-11-30; the same everywhere).
 *
 * No when it is quitting already, or when Shark Deck let the window go itself
 * (`released`: hidden to the tray long enough, main/windowRelease.ts).
 */
export function quitsWhenClosed(s: {
  quitting: boolean;
  released: boolean;
  trayReady: boolean;
  closeToTray: boolean;
}): boolean {
  if (s.quitting || s.released) return false;
  return !s.trayReady || !s.closeToTray;
}
