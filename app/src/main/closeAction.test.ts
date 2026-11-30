import { describe, expect, it } from 'vitest';
import { quitsWhenClosed } from './closeAction';

const closed = (over: Partial<Parameters<typeof quitsWhenClosed>[0]> = {}) =>
  quitsWhenClosed({
    quitting: false,
    released: false,
    trayReady: true,
    closeToTray: true,
    ...over,
  });

describe('closing the main window', () => {
  it('quits when "Close to tray" is off, though a tray is there', () => {
    // Shark Deck went on in the tray whatever the setting said (issue #4).
    expect(closed({ closeToTray: false })).toBe(true);
  });

  it('quits with no tray to come back from', () => {
    expect(closed({ trayReady: false })).toBe(true);
  });

  it('does not quit when Shark Deck let a window hidden in the tray go itself', () => {
    expect(closed({ released: true })).toBe(false);
    expect(closed({ released: true, closeToTray: false })).toBe(false);
  });

  it('does not quit twice', () => {
    expect(closed({ quitting: true, closeToTray: false })).toBe(false);
  });
});
