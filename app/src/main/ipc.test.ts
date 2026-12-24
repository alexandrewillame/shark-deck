import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What the page had running ends with it (`wireWindowChrome`): reloaded,
 * crashed or closed, it runs none of its own clean-up.
 */
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '', getVersion: () => '0' },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  ipcMain: { handle: () => undefined },
  nativeTheme: { on: () => undefined },
  screen: {},
  shell: {},
}));
vi.mock('node-hid', () => ({ default: { devicesAsync: async () => [], HIDAsync: {} } }));

const { deviceManager } = await import('./devices/manager');
const { captureArmed, startAmbient } = await import('./lighting/ambient');
const { setPendingChanges, shouldAskBeforeQuit } = await import('./quitGuard');
const { wireWindowChrome } = await import('./ipc');

const fakeWindow = () =>
  Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false }),
    isDestroyed: () => false,
  });

describe('a page that goes away', () => {
  let w: ReturnType<typeof fakeWindow>;
  beforeEach(() => {
    vi.restoreAllMocks();
    w = fakeWindow();
    wireWindowChrome(w as never);
  });

  it.each([
    ['reloaded', () => w.webContents.emit('did-start-loading')],
    ['crashed', () => w.webContents.emit('render-process-gone')],
    ['closed', () => w.emit('closed')],
  ])('%s, leaves nothing running on the devices and nothing holding a quit', (_how, gone) => {
    const devices = vi.spyOn(deviceManager, 'pageGone');
    vi.spyOn(deviceManager, 'getDriver').mockReturnValue({} as never);
    startAmbient('dev', 'screen', [0, 0, 0]);
    setPendingChanges(true);
    expect([captureArmed(), shouldAskBeforeQuit()]).toEqual([true, true]);
    gone();
    expect(devices).toHaveBeenCalledTimes(1);
    expect([captureArmed(), shouldAskBeforeQuit()]).toEqual([false, false]);
  });
});
