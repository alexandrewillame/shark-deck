import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStorage } from '../../../test/lib/memoryStorage';
import { HUB_RECEIVER, hubMouse } from '../../../test/lib/hubMouse';

/**
 * A device that stops answering, over minutes of scans. Two cases that look
 * alike and are not: a device asleep behind its receiver, looked for on every
 * pass, and a handle whose native calls no longer return. Each of those keeps
 * a thread of the process for good, and four of them stop the app, so that one
 * is opened again less and less often, then not at all.
 */
const opens: number[] = [];
let plugged: unknown = HUB_RECEIVER;
let handle: () => unknown = () => null;
vi.mock('node-hid', () => ({
  default: {
    devicesAsync: async () => [plugged],
    HID: class {},
    HIDAsync: {
      open: async () => {
        opens.push(Date.now());
        return handle();
      },
    },
  },
}));

const { installStorage } = await import('../store');
const { DeviceManager } = await import('./manager');

describe('a device that stops answering', () => {
  let mgr: InstanceType<typeof DeviceManager>;
  beforeEach(() => {
    vi.useFakeTimers();
    installStorage(createMemoryStorage());
    opens.length = 0;
    plugged = HUB_RECEIVER;
    mgr = new DeviceManager();
  });
  afterEach(() => {
    mgr.stop();
    vi.useRealTimers();
  });

  it('is opened again a few times only when its calls never return', async () => {
    const { open } = hubMouse();
    let hung = false;
    let lost = 0;
    handle = () => {
      const h = open();
      const read = (ms: number) => (hung ? new Promise(() => lost++) : h.read(ms));
      return { ...h, read };
    };
    const warnings: string[] = [];
    mgr.on('write:warning', (w: { message: string }) => warnings.push(w.message));
    mgr.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mgr.list()[0]).toMatchObject({ displayName: 'Attack Shark V8', online: true });

    hung = true;
    opens.length = 0;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(mgr.list()[0]).toMatchObject({ displayName: 'Attack Shark V8', online: false });
    expect(opens).toHaveLength(3);
    expect(lost).toBe(4);
    expect(warnings).toHaveLength(4);
  });

  it('keeps its card and its menus until it answers again', async () => {
    const { open } = hubMouse();
    let silent = false;
    handle = () => {
      const h = open();
      return { ...h, write: async (b: number[]) => (silent ? b.length : h.write(b)) };
    };
    mgr.start();
    await vi.advanceTimersByTimeAsync(5000);
    const before = mgr.list()[0]!;
    silent = true;
    await vi.advanceTimersByTimeAsync(60_000);
    const { hint: _was, ...rest } = before;
    expect(mgr.list()[0]).toMatchObject({ ...rest, online: false, receiverOnline: true });
    // It has to say what it is again before anything is written to it…
    expect(await mgr.ensureBackup(before.id)).toBe(false);
    await expect(mgr.backupNow(before.id)).rejects.toThrow(/wake it/);
    // …and what is kept for its model goes on being kept for that model.
    expect(mgr.getDescriptor(before.id)).toMatchObject({ model: before.model });
    await mgr.setProfileName(before.id, 2, 'Games');
    await mgr.setColor(before.id, null);
    expect(mgr.list()[0]).toMatchObject({
      profileNames: { 2: 'Games' },
      colorVariant: before.colorVariant,
    });

    silent = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(mgr.list()[0]).toMatchObject({
      online: true,
      activeProfile: 1,
      profileNames: { 2: 'Games' },
    });
    const backup = mgr.ensureBackup(before.id);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await backup).toBe(true);
  });

  it('is announced once when nothing answers for it, not on every pass', async () => {
    // A JXC mouse: its USB id says what it is, so its handle is opened again
    // on each pass.
    plugged = {
      ...HUB_RECEIVER,
      path: 'HID#VID_373E&PID_0047#rx',
      vendorId: 0x373e,
      productId: 0x0047,
      usagePage: 0xffff,
      usage: 0,
    };
    handle = () => ({
      close: async () => undefined,
      write: async (b: number[]) => b.length,
      read: async () => [],
      sendFeatureReport: async (b: number[]) => b.length,
      getFeatureReport: async () => new Array(65).fill(0),
    });
    let announced = 0;
    mgr.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mgr.list()[0]).toMatchObject({ online: false });
    mgr.on('devices:changed', () => announced++);
    opens.length = 0;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(opens.length).toBeGreaterThan(5); // it is still looked for
    expect(announced).toBe(0);
  });
});
