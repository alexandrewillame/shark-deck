import type { HidChannel } from '../../src/main/hid/transport';
import { appendChecksum } from '../../src/main/hid/checksum';
import { V8_BLOCK, V8_CMD } from '../../src/shared/mouse-wire';

/**
 * A V8 on its receiver for the tests: four profiles, each with its own
 * settings, shortcuts and macros behind the one set of addresses, which answer
 * for the profile it is on (docs/protocol/README.md).
 */

/** The V8's buttons from the factory: left, right, wheel, back, forward, polling rate. */
const BUTTONS = [
  [0x01, 0x01, 0x00, 0x53],
  [0x01, 0x02, 0x00, 0x52],
  [0x01, 0x04, 0x00, 0x50],
  [0x01, 0x08, 0x00, 0x4c],
  [0x01, 0x10, 0x00, 0x44],
  [0x07, 0x00, 0x00, 0x4e],
];

/** Its receiver, as node-hid lists it. */
export const HUB_RECEIVER = {
  path: 'HID#VID_3554&PID_F517&MI_01&Col05#rx',
  vendorId: 0x3554,
  productId: 0xf517,
  usagePage: 0xff02,
  usage: 0x02,
  serialNumber: '541505796617',
  interface: 1,
  release: 0x300,
  product: 'ATTACK SHARK Mouse',
};

export function hubMouse({ latencyMs = 0 } = {}) {
  const mouse = {
    /** The profile it is on, from 1. */
    active: 1,
    awake: true,
    /** Set: it takes a profile switch and stays where it is. */
    stuck: false,
    /** The addresses it gives no answer for. */
    mute: (_at: number): boolean => false,
    /** Each profile's memory, unwritten flash being 0xFF. */
    mem: Array.from({ length: 4 }, () => {
      const m = new Uint8Array(0x2000).fill(0xff);
      m.fill(0, 0, 0xd8);
      BUTTONS.forEach((b, i) => m.set(b, V8_BLOCK.BUTTON_BASE + i * V8_BLOCK.BUTTON_STRIDE));
      return m;
    }),
    /** The profiles it was sent to. */
    visited: [] as number[],
    writes: [] as { profile: number; at: number; bytes: number[] }[],
    reads: 0,
  };
  /** `length` bytes of a profile, from `at`. */
  const at = (profile: number, from: number, length: number) =>
    Array.from(mouse.mem[profile - 1]!.subarray(from, from + length));

  const reply = (q: ArrayLike<number>): Uint8Array | null => {
    const cmd = q[1]!;
    const r = new Uint8Array(17);
    r[0] = 0x08;
    r[1] = cmd;
    const from = (q[3]! << 8) | q[4]!;
    const bytes = Array.from(q).slice(6, 6 + q[5]!);
    // Asleep, only its receiver is there to answer.
    if (!mouse.awake && cmd !== V8_CMD.STATUS) return null;
    if (cmd === V8_CMD.IDENTIFY) r.set([0, 0, 0, 8, ...bytes.slice(0, 4), 124, 5, 5], 2);
    else if (cmd === V8_CMD.STATUS) r.set([1, mouse.awake ? 1 : 0], 5);
    else if (cmd === V8_CMD.BATTERY) r.set([2, 80, 0, 0x0f, 0xa0], 5);
    else if (cmd === V8_CMD.DEVICE_VERSION) r.set([2, 3, 3], 5);
    else if (cmd === V8_CMD.GET_PROFILE) r.set([1, mouse.active - 1], 5);
    else if (cmd === V8_CMD.SET_PROFILE) {
      if (!mouse.stuck) mouse.active = bytes[0]! + 1;
      mouse.visited.push(mouse.active);
      r[2] = 1;
    } else if (cmd === V8_CMD.WRITE_SETTING) {
      mouse.mem[mouse.active - 1]!.set(bytes, from);
      mouse.writes.push({ profile: mouse.active, at: from, bytes });
      r[2] = 1;
    } else if (cmd === V8_CMD.READ_BLOCK) {
      if (mouse.mute(from)) return null;
      mouse.reads++;
      r.set([q[3]!, q[4]!, q[5]!, ...at(mouse.active, from, q[5]!)], 3);
    } else r[2] = 1;
    return Uint8Array.from(appendChecksum(r, 'shark-sum'));
  };

  type Accept = (r: Uint8Array) => boolean;
  /** What a driver talks through. */
  const channel = {
    descriptorRelease: HUB_RECEIVER.release,
    write: async (f: Uint8Array) => void reply(f),
    request: async (
      f: Uint8Array,
      _c: number,
      _n: number,
      _r: number,
      _e: boolean,
      ok?: Accept,
    ) => {
      const r = reply(f);
      return r && (!ok || ok(r)) ? r : null;
    },
    transaction: async <T>(run: (io: unknown) => Promise<T>) => run(channel),
  } as unknown as HidChannel;

  const wait = (ms: number) => new Promise((r) => (ms ? setTimeout(r, ms) : setImmediate(r)));
  /** The handle node-hid opens on it, for the manager: each reply comes `latencyMs` later. */
  const open = () => {
    const queue: Uint8Array[] = [];
    return {
      close: async () => undefined,
      write: async (b: number[]) => {
        const r = reply(b);
        if (r) queue.push(r);
        return b.length;
      },
      read: async (timeout = 0) => {
        await wait(latencyMs);
        const r = queue.shift();
        if (!r) await wait(Math.min(timeout, 5));
        return Buffer.from(r ?? []);
      },
      on: () => undefined,
      pause: () => undefined,
      resume: () => undefined,
    };
  };
  return { mouse, at, channel, open };
}
