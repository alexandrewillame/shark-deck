import { beforeEach, describe, expect, it } from 'vitest';
import type { LiveDevice } from '@shared/types/live';
import { HOME_TAB, useStore } from './store';
import { isRestore, rememberTabs, restoreTabs } from './session';

/**
 * The open tabs survive the desktop window being let go in the tray: the page
 * built again on the next open comes back on them (`?restore=1`), and a fresh
 * start still opens on Home.
 */

const dev = (id: string) => ({ id }) as LiveDevice;
const config = (deviceId: string) => ({
  id: `device:${deviceId}`,
  route: { name: 'config' as const, deviceId },
});

beforeEach(() => {
  localStorage.clear();
  useStore.setState({ tabs: [HOME_TAB], closedTabs: [], activeTabId: HOME_TAB.id });
});

describe('the open tabs, across the window being let go', () => {
  it('are remembered as they change', () => {
    const stop = rememberTabs();
    useStore.setState({ tabs: [HOME_TAB, config('kb')], activeTabId: 'device:kb' });
    stop();
    expect(JSON.parse(localStorage.getItem('sd.openTabs')!)).toEqual({
      tabs: [HOME_TAB, config('kb')],
      closedTabs: [],
      activeTabId: 'device:kb',
    });
  });

  it('come with the closed ones Ctrl+Shift+T brings back', () => {
    const stop = rememberTabs();
    const { openTab, closeTab } = useStore.getState();
    openTab({ name: 'settings' });
    closeTab('settings');
    stop();
    useStore.setState({ tabs: [HOME_TAB], closedTabs: [], activeTabId: HOME_TAB.id });
    restoreTabs([], '?restore=1');
    useStore.getState().reopenTab();
    expect(useStore.getState().tabs.map((t) => t.id)).toEqual(['home', 'settings']);
  });

  it('come back on a reopen, without a device that has gone', () => {
    localStorage.setItem(
      'sd.openTabs',
      JSON.stringify({
        tabs: [
          HOME_TAB,
          config('kb'),
          config('gone'),
          { id: 'settings', route: { name: 'settings' } },
        ],
        activeTabId: 'device:kb',
      }),
    );
    restoreTabs([dev('kb')], '?restore=1');
    const s = useStore.getState();
    expect(s.tabs.map((t) => t.id)).toEqual(['home', 'device:kb', 'settings']);
    expect(s.activeTabId).toBe('device:kb');
  });

  it('fall back to Home when the active one is gone', () => {
    localStorage.setItem(
      'sd.openTabs',
      JSON.stringify({ tabs: [HOME_TAB, config('gone')], activeTabId: 'device:gone' }),
    );
    restoreTabs([], '?restore=1');
    expect(useStore.getState().tabs).toEqual([HOME_TAB]);
    expect(useStore.getState().activeTabId).toBe('home');
  });

  it('are left alone on a fresh start, and when the saved list is unreadable', () => {
    localStorage.setItem(
      'sd.openTabs',
      JSON.stringify({ tabs: [HOME_TAB, config('kb')], activeTabId: 'device:kb' }),
    );
    restoreTabs([dev('kb')], '');
    expect(isRestore('')).toBe(false);
    expect(useStore.getState().tabs).toEqual([HOME_TAB]);
    localStorage.setItem('sd.openTabs', '{not json');
    restoreTabs([dev('kb')], '?restore=1');
    expect(useStore.getState().tabs).toEqual([HOME_TAB]);
  });
});
