import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Shinetek receiver (1A2C:8FFF) is shipped with several brands' keyboards,
 * and mice. It attaches pending and is sent its official software's status
 * request, nothing else, until a keyboard is behind it. Newer firmware names
 * the keyboard in the answer; the X98's leaves those bytes empty, so an
 * unnamed one is an X98 only once its owner has said so: no change goes out
 * before that.
 */

const bus: Record<string, unknown>[] = [];
const written: string[] = [];
/** The status answer after `aa 55 cc 33`, or null for none. */
let status: number[] | null = null;

vi.mock('node-hid', () => ({
  default: {
    devicesAsync: async () => bus,
    HID: class {},
    HIDAsync: {
      open: vi.fn(async () => {
        const waiting: number[][] = [];
        return {
          close: vi.fn(async () => undefined),
          read: vi.fn(async () => waiting.shift()),
          write: vi.fn(async (b: number[]) => {
            const f = [...b];
            while (f.length && f[f.length - 1] === 0) f.pop();
            written.push(f.map((x) => x.toString(16).padStart(2, '0')).join(' '));
            if (f[5] === 0x0e && status) {
              const r = [0xaa, 0x55, 0xcc, 0x33, 0x0e, ...status];
              waiting.push([...r, ...new Array(64 - r.length).fill(0)]);
            }
            return b.length;
          }),
          sendFeatureReport: vi.fn(),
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
const files = new Map<string, unknown>();
vi.mock('../store', () => ({
  paths: {
    deviceState: () => '/tmp/device-state.json',
    deviceColors: () => '/tmp/device-colors.json',
    onboardProfileNames: () => '/tmp/onboard-names.json',
    backupWaivers: () => '/tmp/backup-waivers.json',
  },
  readJson: async (p: string, d: unknown) => structuredClone(files.get(p) ?? d),
  writeJson: async (p: string, v: unknown) => void files.set(p, structuredClone(v)),
  withFileLock: <T>(_p: string, fn: () => Promise<T>) => fn(),
  listBackupFiles: async () => [],
  writeBackup: async () => 'f.json',
}));

import { DeviceManager } from './manager';

const STATUS_REQUEST = '00 aa 55 cc 33 0e';
const endpoint = (productId: number, over: Record<string, unknown> = {}) => ({
  path: `\\\\?\\HID#VID_1A2C&PID_${productId.toString(16)}&MI_00&Col05#x`,
  vendorId: 0x1a2c,
  productId,
  usagePage: 0xff02,
  usage: 0x0002,
  serialNumber: '',
  interface: 0,
  release: 0x0006,
  product: '2.4 Wireless Device',
  ...over,
});

const scanOnce = (m: DeviceManager) => (m as unknown as { scan(): Promise<void> }).scan();
/** What went out besides status requests. */
const changes = () => written.filter((f) => f !== STATUS_REQUEST);

describe('the receiver several brands’ keyboards share', () => {
  beforeEach(() => {
    bus.length = 0;
    bus.push(endpoint(0x8fff, { serialNumber: 'RX-1' }));
    written.length = 0;
    files.clear();
    status = [0x4f, 0x01];
  });

  it('takes an unnamed keyboard for an X98, and asks before the first change', async () => {
    const mgr = new DeviceManager();
    await scanOnce(mgr);
    const d = mgr.list()[0]!;
    expect([d.displayName, d.connection, d.wireless]).toEqual(['Attack Shark X98', '2.4g', true]);
    expect(d.backupWaiver).toMatchObject({ writeOnly: true, unnamed: true });
    expect(await mgr.ensureBackup(d.id)).toBe(false);

    await mgr.acknowledgeNoBackup(d.id);
    expect(mgr.list()[0]!.backupWaiver).toBeUndefined();
    expect(await mgr.ensureBackup(d.id)).toBe(true);
    await scanOnce(mgr);
    expect([mgr.list()[0]!.battery, mgr.list()[0]!.connection]).toEqual([79, '2.4g']);
    // Looking, asking and polling sent the status request, and nothing else.
    expect(changes()).toEqual([]);
  });

  it('waits while nothing is behind it: asleep, or a mouse', async () => {
    for (const none of [[0x00, 0x00], null]) {
      status = none;
      written.length = 0;
      const mgr = new DeviceManager();
      await scanOnce(mgr);
      expect(mgr.list()[0]).toMatchObject({ ui: { identity: 'pending' } });
      expect(changes()).toEqual([]);
    }
  });

  it('shows another brand’s keyboard that names itself, and never writes to it', async () => {
    status = [0x32, 0x01, 0x00, 0x1a, 0x2c, 0xa0, 0x36, 0x10, 0x05];
    const mgr = new DeviceManager();
    await scanOnce(mgr);
    const d = mgr.list()[0]!;
    expect(d.ui.identity).toBe('foreign');
    expect(d.ui.identityNote).toMatch(/AJAZZ AK820 Max/);
    expect(d.capabilities).toEqual([]);
    const before = written.length;
    await scanOnce(mgr);
    expect(written.length).toBe(before);
  });

  it('knows a named X98, with no question about which keyboard it is', async () => {
    status = [0x32, 0x01, 0x00, 0x1a, 0x2c, 0xa0, 0x34, 0x10, 0x05];
    const mgr = new DeviceManager();
    await scanOnce(mgr);
    expect(mgr.list()[0]!.displayName).toBe('Attack Shark X98');
    expect(mgr.list()[0]!.backupWaiver).toMatchObject({ writeOnly: true });
    expect(mgr.list()[0]!.backupWaiver).not.toHaveProperty('unnamed');
  });

  it('knows it on its cable by its USB id, and its layout is left as it is', async () => {
    status = [0x60, 0x03];
    bus.length = 0;
    bus.push(endpoint(0xa034, { release: 0x0018, product: 'USB Gaming Keyboard' }));
    const mgr = new DeviceManager();
    await scanOnce(mgr);
    await scanOnce(mgr);
    const d = mgr.list()[0]!;
    expect([d.displayName, d.connection, d.battery]).toEqual(['Attack Shark X98', 'usb', 96]);
    expect(d.backupWaiver).not.toHaveProperty('unnamed');
    expect(d.ui.keyMatrix?.layoutStatus).toBe('certain');
    expect(changes()).toEqual([]);
  });

  it('leaves the vendor id’s other keyboards alone: they are other makers’', async () => {
    bus.length = 0;
    bus.push(endpoint(0xa036), endpoint(0x0b23));
    const mgr = new DeviceManager();
    await scanOnce(mgr);
    expect(mgr.list()).toEqual([]);
    expect(written).toEqual([]);
  });
});
