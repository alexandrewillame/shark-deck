import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceDescriptor } from '@shared/types/device';
import { KB_TRAVEL_PUSH_COLLECTION } from '@shared/keyboard-travel';

/**
 * A magnetic board pushes its live travel on a collection of its own
 * (KB_TRAVEL_PUSH_COLLECTION). Two ways the R85 HE's live view stayed on page
 * reads (the owner's test, 2026-11-29: 6-7 samples a second):
 *
 * - a keyboard on 3151:5029 is identified on the channel it was found on,
 *   made before its model — and so where it pushes — was known;
 * - the collection was looked for among every board on that VID/PID, where
 *   the first one could be another board's (an R98 HE beside it).
 */

/** What node-hid enumerates: collections, as `HidCandidate` describes them. */
const bus = vi.hoisted(() => [] as object[]);
const opened = vi.hoisted(() => [] as string[]);
vi.mock('node-hid', () => ({
  default: {
    devicesAsync: async () => bus,
    HID: class {},
    HIDAsync: {
      open: vi.fn(async (path: string) => {
        opened.push(path);
        return {
          close: vi.fn(async () => undefined),
          // Nothing pushed: a still board. Not at once, or the listening loop
          // would never let a timer run.
          read: vi.fn(() => new Promise((r) => setTimeout(() => r(undefined), 5))),
          write: vi.fn(async (b: number[]) => b.length),
          sendFeatureReport: vi.fn(async (b: number[]) => b.length),
          getFeatureReport: vi.fn(async () => []),
        };
      }),
    },
  },
}));
vi.mock('electron', () => ({ app: { getPath: () => '/tmp/sharkdeck-test', isPackaged: false } }));
const mockSettings = { demoMode: false, language: 'en', batteryLowThreshold: 15 };
vi.mock('../settings', () => ({
  getSettingsSync: () => mockSettings,
  getSettings: async () => mockSettings,
  setSettings: async () => mockSettings,
}));
vi.mock('../store', () => ({
  paths: {
    deviceState: () => '/tmp/device-state.json',
    deviceColors: () => '/tmp/device-colors.json',
    onboardProfileNames: () => '/tmp/onboard-names.json',
    keyGroups: () => '/tmp/key-groups.json',
  },
  readJson: async (_p: string, d: unknown) => d,
  writeJson: async () => undefined,
  withFileLock: <T>(_p: string, fn: () => Promise<T>) => fn(),
  listBackupFiles: async () => [],
  writeBackup: async () => 'f.json',
}));

import { DeviceManager } from './manager';
import { HidChannel, type HidCandidate } from '../hid/transport';
import { ATTACK_SHARK_R85HE } from './catalog/r85he';

/** One board's settings and travel collections, on the shared VID/PID. */
function board(product: string, n: number, serialNumber = '') {
  const at = (mi: number, col: number) =>
    `\\\\?\\HID#VID_3151&PID_5029&MI_0${mi}&Col0${col}#${n}&0000#{x}`;
  const settings: HidCandidate = {
    path: at(2, 1),
    vendorId: 0x3151,
    productId: 0x5029,
    usagePage: 0xffff,
    usage: 0x02,
    interface: 2,
    serialNumber,
    product,
  };
  const travel: HidCandidate = {
    ...settings,
    path: at(1, 5),
    usagePage: KB_TRAVEL_PUSH_COLLECTION.usagePage,
    usage: KB_TRAVEL_PUSH_COLLECTION.usage,
    interface: 1,
  };
  return { settings, travel };
}

/** What a keyboard on 3151:5029 is before it answers: no model, nowhere to listen. */
const PENDING: DeviceDescriptor = {
  ...ATTACK_SHARK_R85HE,
  model: 'pending-5029',
  events: undefined,
};

/** The R85 HE's entry as the scan leaves it, still pending, on its own settings collection. */
function pendingEntry(m: DeviceManager, settings: HidCandidate) {
  const e = {
    descriptor: PENDING,
    channel: new HidChannel(settings),
    driver: {},
    live: { id: 'kb', capabilities: [], ui: {} },
  };
  (m as unknown as { entries: Map<string, unknown> }).entries.set('kb', e);
  const identify = () =>
    (m as unknown as { applyIdentity(e: unknown, key: unknown): Promise<void> }).applyIdentity(e, {
      family: 'royuan',
      modelId: ATTACK_SHARK_R85HE.modelId,
    });
  return { e, identify };
}

describe('where an identified magnetic board listens for its travel', () => {
  beforeEach(() => {
    bus.length = 0;
    opened.length = 0;
  });

  it("is its own collection, learned when it is identified — not another board's", async () => {
    const r98 = board('R98HE', 1);
    const r85 = board('R85HE', 2);
    // The R98 HE's first: a search across the VID/PID found its collection.
    bus.push(r98.settings, r98.travel, r85.settings, r85.travel);
    const { e, identify } = pendingEntry(new DeviceManager(), r85.settings);
    expect(e.channel.listen(() => undefined)).toBeNull();
    await identify();
    const listening = e.channel.listen(() => undefined);
    expect(listening).not.toBeNull();
    await vi.waitFor(() => expect(opened).toContain(r85.travel.path));
    expect(opened).not.toContain(r98.travel.path);
    await listening!.stop();
  });

  it('is nowhere when two identical boards cannot be told apart', async () => {
    const one = board('R85HE', 1);
    const two = board('R85HE', 2);
    bus.push(one.settings, one.travel, two.settings, two.travel);
    const { e, identify } = pendingEntry(new DeviceManager(), two.settings);
    await identify();
    // Page reads, as before: a wrong board's travel would be worse than none.
    expect(e.channel.listen(() => undefined)).toBeNull();
  });

  it('is by serial number where the boards have one', async () => {
    const one = board('R85HE', 1, 'SN-1');
    const two = board('R85HE', 2, 'SN-2');
    bus.push(one.settings, one.travel, two.settings, two.travel);
    const { e, identify } = pendingEntry(new DeviceManager(), two.settings);
    await identify();
    const listening = e.channel.listen(() => undefined);
    await vi.waitFor(() => expect(opened).toContain(two.travel.path));
    expect(opened).not.toContain(one.travel.path);
    await listening!.stop();
  });
});

/**
 * What a device answered when it was identified, kept for the device report
 * tool: its Linux / macOS version cannot ask a device, and a report without
 * the answer carried nothing new (issue #4, an R11 ULTRA's).
 */
describe('what an identified device answered', () => {
  beforeEach(() => {
    bus.length = 0;
  });

  it('is kept, for the device report tool', async () => {
    const r85 = board('R85HE', 1);
    bus.push(r85.settings, r85.travel);
    const m = new DeviceManager();
    const { identify } = pendingEntry(m, r85.settings);
    expect(m.identifiedAs('kb')).toBeNull();
    await identify();
    expect(m.identifiedAs('kb')).toEqual({
      family: 'royuan',
      modelId: ATTACK_SHARK_R85HE.modelId,
    });
    expect(m.identifiedAs('not-here')).toBeNull();
  });
});
