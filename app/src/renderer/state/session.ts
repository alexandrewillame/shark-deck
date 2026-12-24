import type { LiveDevice } from '@shared/types/live';
import { HOME_TAB, useStore, type ClosedTab, type Tab } from './store';

/**
 * The open tabs, and those Ctrl+Shift+T can bring back, kept across the window
 * being let go in the tray.
 *
 * The desktop app frees its window once it has sat hidden in the tray for a
 * while (main/index.ts, `RELEASE_AFTER_MS`): the page is most of its memory,
 * and nobody is looking at it. The next open builds the page again, with
 * `?restore=1` on its address — and without this, it came back on Home, as if
 * it had forgotten what was open.
 *
 * Only on that reopen. A fresh start of the app opens on Home, as it always
 * has; what was open last time is not something it promises to remember.
 */

const KEY = 'sd.openTabs';

interface Saved {
  tabs: Tab[];
  closedTabs: ClosedTab[];
  activeTabId: string;
}

/** Keep the open tabs where a rebuilt page can find them. Returns the unsubscriber. */
export function rememberTabs(): () => void {
  const save = ({ tabs, closedTabs, activeTabId }: Saved) => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ tabs, closedTabs, activeTabId }));
    } catch {
      /* storage blocked or full: a reopen just starts on Home */
    }
  };
  save(useStore.getState());
  return useStore.subscribe((s, prev) => {
    if (s.tabs !== prev.tabs || s.activeTabId !== prev.activeTabId) save(s);
  });
}

/** Whether this page was opened to come back where the last one was. */
export function isRestore(search = location.search): boolean {
  return new URLSearchParams(search).has('restore');
}

/**
 * Put back the tabs the page had before it was let go — those whose device is
 * still here — once the device list is known (a device tab without its device
 * would be dropped by `setDevices` anyway).
 */
export function restoreTabs(devices: LiveDevice[], search = location.search): void {
  if (!isRestore(search)) return;
  let saved: Saved | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null;
  } catch {
    saved = null;
  }
  if (!saved || !Array.isArray(saved.tabs)) return;
  const ids = new Set(devices.map((d) => d.id));
  const isTab = (t: Tab | null) => !!t && typeof t.id === 'string' && !!t.route;
  const tabs = saved.tabs.filter(
    (t) => isTab(t) && (t.route.name !== 'config' || ids.has(t.route.deviceId)),
  );
  const closedTabs = (Array.isArray(saved.closedTabs) ? saved.closedTabs : []).filter(
    (t) => isTab(t) && Number.isInteger(t.at) && !tabs.some((o) => o.id === t.id),
  );
  if (!tabs.some((t) => t.id === HOME_TAB.id)) tabs.unshift(HOME_TAB);
  const activeTabId = tabs.some((t) => t.id === saved!.activeTabId)
    ? saved.activeTabId
    : HOME_TAB.id;
  useStore.setState({ tabs, closedTabs, activeTabId });
}
