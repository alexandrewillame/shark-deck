import { describe, expect, it, vi } from 'vitest';
import { V8_BLOCK } from '@shared/mouse-wire';
import { createMemoryStorage } from '../../../test/lib/memoryStorage';
import { HUB_RECEIVER, hubMouse } from '../../../test/lib/hubMouse';

/**
 * One change at a time on a device. A V8 answers for the profile it is on and
 * for no other, so a backup, the profile comparison and the profile copy go
 * through all four — and a change sent meanwhile used to land on whichever the
 * walk had reached, or a second first change started a second backup among the
 * first one's hops. Each takes its turn now (`deviceManager.takeTurn`).
 */
const bus: unknown[] = [];
let open: () => unknown = () => null;
vi.mock('node-hid', () => ({
  default: { devicesAsync: async () => bus, HID: class {}, HIDAsync: { open: async () => open() } },
}));

const { installStorage } = await import('../store');
const { deviceManager } = await import('./manager');
const { createDeviceHandlers, createDispatcher } = await import('../handlers');
const call = createDispatcher(createDeviceHandlers({ onDeviceWrite: () => undefined }) as never);
const scan = () => (deviceManager as unknown as { scan(): Promise<void> }).scan();

/** What profile n holds as its key response time, so a block says whose it is. */
const own = (n: number) => 10 * n;

/** A V8 just plugged in, with no backup of it yet. */
async function plugged() {
  bus.length = 0;
  await scan();
  const { mouse, open: handle } = hubMouse();
  mouse.mem.forEach((m, i) => (m[V8_BLOCK.DEBOUNCE] = own(i + 1)));
  open = handle;
  bus.push(HUB_RECEIVER);
  const storage = createMemoryStorage();
  installStorage(storage);
  await scan();
  const { id, displayName } = deviceManager.list()[0]!;
  expect(displayName).toBe('Attack Shark V8');
  /**
   * Do something each time a walk has the mouse on a profile, holding the walk
   * there until it is done. Watching `mouse.active` from a timer instead could
   * miss a profile the walk went through between two looks (it did, on CI).
   */
  const onArrival = (then: (profile: number) => unknown) => {
    const { driver } = (
      deviceManager as unknown as {
        entries: Map<string, { driver: { goToProfile(n: number): Promise<boolean> } }>;
      }
    ).entries.get(id)!;
    const go = driver.goToProfile.bind(driver);
    driver.goToProfile = async (n) => {
      const there = await go(n);
      await then(mouse.active);
      return there;
    };
  };
  return { mouse, storage, id, onArrival };
}

describe('changes to one device', () => {
  it('are held until the first backup is done, and share it', async () => {
    const { mouse, storage, id } = await plugged();
    const changes = await Promise.all([
      call('setDebounce', [id, 5]),
      call('setPollRate', [id, 500]),
    ]);
    expect(changes).toMatchObject([{ verified: 'match' }, { verified: 'match' }]);
    expect(new Set(mouse.writes.map((w) => w.profile))).toEqual(new Set([1]));
    expect(mouse.active).toBe(1);

    expect(storage.backups.size).toBe(1);
    const { blocks } = JSON.parse([...storage.backups.values()][0]!) as {
      blocks: Record<string, string>;
    };
    for (const n of [1, 2, 3, 4]) {
      const held = blocks[`profile${n}`]!.split(' ')[V8_BLOCK.DEBOUNCE];
      expect(parseInt(held!, 16), `profile ${n}`).toBe(own(n));
    }
  });

  it.each([
    ['“Back up now”', 'backupNow'],
    ['the profile comparison', 'snapshotProfiles'],
  ])('wait for %s to be back on the profile in use, and so do reads', async (_name, walk) => {
    const { mouse, id, onArrival } = await plugged();
    let asked: Promise<unknown>[] = [];
    onArrival((profile) => {
      // Not waited for here: they are to wait for the walk.
      if (profile === 3 && !asked.length)
        asked = [call('readDebounce', [id]), call('setPollRate', [id, 500])];
    });
    await call(walk, [id]);
    expect(asked).toHaveLength(2);
    expect(await asked[0]).toBe(own(1));
    expect(await asked[1]).toMatchObject({ verified: 'match' });
    expect(mouse.writes.map((w) => w.profile)).toEqual([1]);
    expect(mouse.active).toBe(1);
  });

  it('do not go to another profile in the middle of a read', async () => {
    const { mouse, id } = await plugged();
    const read = call('readDebounce', [id]);
    const walking = call('backupNow', [id]);
    expect(await read).toBe(own(1));
    expect(mouse.visited).toEqual([]);
    await walking;
    expect(mouse.visited).toEqual([1, 2, 3, 4, 1]);
  });

  it('go one after the other whatever becomes of the one before', async () => {
    const { id } = await plugged();
    const order: string[] = [];
    const first = deviceManager.takeTurn(id, async () => {
      await new Promise((r) => setImmediate(r));
      order.push('first');
      throw new Error('gone');
    });
    const second = deviceManager.takeTurn(id, async () => void order.push('second'));
    // Another device is not held up.
    await deviceManager.takeTurn('other', async () => void order.push('other'));
    await expect(first).rejects.toThrow('gone');
    await second;
    expect(order).toEqual(['other', 'first', 'second']);
  });
});

describe('a walk through the profiles', () => {
  it('is never announced as the user changing profile', async () => {
    const { mouse, id, onArrival } = await plugged();
    const seen = new Set<number | null>();
    const note = (l: { activeProfile: number | null }[]) =>
      l.forEach((d) => seen.add(d.activeProfile));
    deviceManager.on('devices:changed', note);
    const looked = new Set<number>();
    onArrival(async (profile) => {
      looked.add(profile);
      await scan();
    });
    await call('snapshotProfiles', [id]);
    await scan();
    expect(looked).toEqual(new Set([1, 2, 3, 4]));
    deviceManager.off('devices:changed', note);
    expect([...seen].filter((p) => p !== 1)).toEqual([]);
    expect(deviceManager.list()[0]!.activeProfile).toBe(1);
    expect(mouse.active).toBe(1);
  });

  it('gives up on a profile the mouse does not go to, and comes back', async () => {
    const { mouse, id } = await plugged();
    await call('backupNow', [id]);
    mouse.stuck = true;
    const { slots } = await deviceManager.snapshotProfiles(id);
    expect(slots.map((s) => [s.slot, !!s.error])).toEqual([
      [1, false],
      [2, true],
      [3, true],
      [4, true],
    ]);
    const copied = await deviceManager.copyProfile(id, 1, 2);
    expect(copied).toMatchObject({ ok: false, error: 'could not select profile 2' });
    expect(mouse.writes).toEqual([]);
  });
});
