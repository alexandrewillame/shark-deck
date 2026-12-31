import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The page's own start (src/web/main.ts), up to where the app takes over.
 *
 * The case that went wrong: two tabs, the second waiting for the first. The
 * first restarts into a new version, which replaces the cached files; the
 * second then got its turn on the old page, could not load the app any more,
 * and kept the devices to itself — both tabs stood still, saying nothing true.
 */
const app = vi.hoisted(() => ({ load: () => {} }));

vi.mock('node-hid', () => ({
  default: { devicesAsync: async () => [], HIDAsync: { open: vi.fn() } },
}));
vi.mock('../renderer/main', () => {
  app.load();
  return {};
});

/** The page's service worker container. */
let worker: EventTarget;
const reload = vi.fn();
/** Hands this tab the lock another one held. */
let myTurn = () => {};

const start = async () => {
  await act(async () => {
    await import('./main');
    await new Promise((r) => setTimeout(r, 0));
  });
};
const shown = () => document.getElementById('root')!.textContent;

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  reload.mockClear();
  app.load = () => {};
  document.body.innerHTML = '<div id="root"></div>';
  vi.stubGlobal('location', { hash: '', pathname: '/', search: '', reload });
  worker = new EventTarget();
  Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      query: async () => ({ held: [{ name: 'shark-deck-devices' }] }),
      request: (_name: string, run: () => Promise<never>) => {
        myTurn = () => void run();
        return new Promise(() => {});
      },
    },
  });
});

afterEach(async () => {
  const { deviceManager } = await import('../main/devices/manager');
  deviceManager.stop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// The first one loads the whole app: some 5 s with every other test running.
describe('a tab waiting for another one', { timeout: 20_000 }, () => {
  it('says why it waits', async () => {
    await start();
    expect(shown()).toMatch(/already open in another tab/);
  });

  it('starts over when the other one restarts into a new version', async () => {
    await start();
    worker.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says so when the app cannot be loaded, instead of waiting on', async () => {
    app.load = () => {
      throw new Error('its files are gone');
    };
    await start();
    myTurn();
    await vi.waitFor(() => expect(shown()).toMatch(/could not start\. Reload the page/));
  });

  it('is left alone by an update once the app is up', async () => {
    const loaded = vi.fn();
    app.load = loaded;
    await start();
    myTurn();
    await vi.waitFor(() => expect(loaded).toHaveBeenCalled());
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    worker.dispatchEvent(new Event('controllerchange'));
    expect(reload).not.toHaveBeenCalled();
  });
});
