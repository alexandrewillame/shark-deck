import { fireEvent, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveDevice } from '@shared/types/live';
import { peekPaneView, setPaneView } from './paneView';
import { useTabShortcuts } from './shortcuts';
import { HOME_TAB, sectionKey, useStore } from './store';

/** Ctrl+Shift+T brings closed tabs back, the latest first, as a browser does. */

const dev = (id: string) => ({ id }) as LiveDevice;
const store = () => useStore.getState();
const ids = () => store().tabs.map((t) => t.id);
const open = (deviceId: string) => store().openTab({ name: 'config', deviceId });

beforeEach(() => {
  useStore.setState({
    tabs: [HOME_TAB],
    closedTabs: [],
    activeTabId: HOME_TAB.id,
    devices: [],
  });
  store().setDevices([dev('a'), dev('b'), dev('c')]);
});

describe('bringing back a closed tab', () => {
  it('puts it where it was and shows it, one more each time', () => {
    open('a');
    open('b');
    store().openTab({ name: 'settings' });
    store().closeTab('device:a');
    store().closeTab('settings');
    expect(ids()).toEqual(['home', 'device:b']);

    store().reopenTab();
    expect(ids()).toEqual(['home', 'device:b', 'settings']);
    expect(store().activeTabId).toBe('settings');
    store().reopenTab();
    expect(ids()).toEqual(['home', 'device:a', 'device:b', 'settings']);
    expect(store().activeTabId).toBe('device:a');

    // None left: nothing happens.
    const before = store().tabs;
    store().reopenTab();
    expect(store().tabs).toBe(before);
  });

  it('forgets one that was opened again another way', () => {
    open('a');
    open('b');
    store().closeTab('device:a');
    store().closeTab('device:b');
    open('b');
    store().reopenTab();
    expect(ids()).toEqual(['home', 'device:a', 'device:b']);
    expect(store().closedTabs).toEqual([]);
  });

  it('rebuilds the strip after the device tabs were closed together', () => {
    open('a');
    store().openTab({ name: 'autoswitch' });
    open('b');
    open('c');
    const before = ids();
    store().closeDeviceTabs();
    expect(ids()).toEqual(['home', 'autoswitch']);
    for (let i = 0; i < 3; i++) store().reopenTab();
    expect(ids()).toEqual(before);
  });

  it('waits for a device that is away, and takes the tab before it', () => {
    store().openTab({ name: 'settings' });
    open('a');
    store().closeTab('settings');
    store().setDevices([dev('b')]);
    expect(ids()).toEqual(['home']);
    store().reopenTab();
    expect(ids()).toEqual(['home', 'settings']);
    store().reopenTab();
    expect(ids()).toEqual(['home', 'settings']);
    store().setDevices([dev('a'), dev('b')]);
    store().reopenTab();
    expect(ids()).toEqual(['home', 'device:a', 'settings']);
  });

  it('comes back to the section the menu was on; opened from Home, on the first', () => {
    open('a');
    setPaneView(sectionKey('a'), 'actuation');
    store().closeTab('device:a');
    store().reopenTab();
    expect(peekPaneView(sectionKey('a'))).toBe('actuation');
    store().closeTab('device:a');
    open('a');
    expect(peekPaneView(sectionKey('a'))).toBeUndefined();
  });
});

it('a device list with no tab to close is no change to the tabs', () => {
  open('a');
  const { tabs, closedTabs } = store();
  store().setDevices([dev('a'), dev('b')]);
  expect(store().tabs).toBe(tabs);
  expect(store().closedTabs).toBe(closedTabs);
});

describe('the shortcut', () => {
  const press = (init: object) => fireEvent.keyDown(window, { key: 'T', code: 'KeyT', ...init });

  it('is Ctrl+Shift+T, and Ctrl+T still goes Home', () => {
    const { unmount } = renderHook(() => useTabShortcuts());
    open('a');
    open('b');
    fireEvent.keyDown(window, { key: 'w', code: 'KeyW', ctrlKey: true });
    expect(ids()).toEqual(['home', 'device:a']);
    // Taken from the browser, which would act on it too.
    expect(press({ ctrlKey: true, shiftKey: true })).toBe(false);
    expect(ids()).toEqual(['home', 'device:a', 'device:b']);
    expect(store().activeTabId).toBe('device:b');
    press({ key: 't', ctrlKey: true });
    expect(store().activeTabId).toBe('home');
    unmount();
  });

  it('is ⌘⇧T on a Mac', () => {
    document.documentElement.classList.add('platform-mac');
    const { unmount } = renderHook(() => useTabShortcuts());
    const reopenTab = vi.fn();
    useStore.setState({ reopenTab });
    press({ ctrlKey: true, shiftKey: true });
    expect(reopenTab).not.toHaveBeenCalled();
    press({ metaKey: true, shiftKey: true });
    expect(reopenTab).toHaveBeenCalledTimes(1);
    unmount();
    document.documentElement.classList.remove('platform-mac');
  });
});
