import { verifyChecksum } from '../../src/main/hid/checksum';
import type { HidChannel } from '../../src/main/hid/transport';
import { KB_CMD } from '../../src/main/devices/drivers/compx-keyboard';
import { KB_MAGNETISM_PAGE_CHUNKS } from '../../src/shared/keyboard-options';

/**
 * A gen2 keyboard on its cable for the tests, as an R85 HE answers: a base
 * layer and magnetism pages per profile, one Fn layer, the macros and the sleep
 * timers. A frame with a wrong checksum changes nothing, as on the board.
 */

/** Bytes a key takes on a magnetism page. */
const widthOf = (page: number) => Math.max(1, (KB_MAGNETISM_PAGE_CHUNKS[page] ?? 4) / 2);
/** The DKS flags are written to page 8 and read back from page 10. */
const readSide = (page: number) => (page === 8 ? 10 : page);

export function gen2Keyboard({ profiles = 4, firmware = 0x0511 } = {}) {
  const board = {
    /** The profile it is on, from 0. */
    profile: 0,
    /** null: it does not say. */
    firmware: firmware as number | null,
    base: Array.from({ length: profiles }, () => new Uint8Array(512)),
    fn: new Uint8Array(512),
    /** 64 macros of 256 bytes, unwritten flash being 0xFF. */
    macros: new Uint8Array(0x4000).fill(0xff),
    sleep: new Uint8Array(8),
    pages: Array.from({ length: profiles }, () => new Map<number, Uint8Array>()),
    /** The commands it gives no answer to. */
    mute: new Set<number>(),
    /** Every SET it took, in order. */
    sets: [] as number[][],
  };
  const page = (n: number, profile = board.profile) => {
    const pages = board.pages[profile]!;
    if (!pages.has(n)) pages.set(n, new Uint8Array(128 * widthOf(n)));
    return pages.get(n)!;
  };
  /** A key's value on a magnetism page, and setting it as if on the keyboard itself. */
  const value = (n: number, slot: number, profile = board.profile) => {
    const w = widthOf(n);
    return page(n, profile)
      .subarray(slot * w, slot * w + w)
      .reduce((v, b, i) => v + b * 2 ** (8 * i), 0);
  };
  const setValue = (n: number, slot: number, v: number, profile = board.profile) => {
    const w = widthOf(n);
    for (let i = 0; i < w; i++)
      page(n, profile)[slot * w + i] = Math.floor(v / 2 ** (8 * i)) & 0xff;
  };

  const take = (f: Uint8Array): void => {
    const cmd = f[1]!;
    const data = f.subarray(9);
    if (cmd === KB_CMD.SET_PROFILE) board.profile = f[2]!;
    else if (cmd === KB_CMD.SET_KEYMATRIX) {
      // The other zones of a mod-tap or DKS key cannot be read back.
      if (f[7] === 0) board.base[f[2]!]!.set(data.subarray(0, 4), f[3]! * 4);
    } else if (cmd === KB_CMD.SET_FN) board.fn.set(data.subarray(0, 4), f[4]! * 4);
    else if (cmd === KB_CMD.SET_MACRO)
      board.macros.set(data.subarray(0, f[4]!), f[2]! * 256 + f[3]! * 56);
    else if (cmd === KB_CMD.SET_SLEEPTIME) board.sleep.set(data.subarray(0, 8));
    else if (cmd === KB_CMD.SET_MULTI_MAGNETISM) {
      const to = page(readSide(f[2]!));
      const w = widthOf(readSide(f[2]!));
      const at = f[3] === 1 ? f[4]! * 56 : f[4]! * w;
      to.set(data.subarray(0, Math.min(f[3] === 1 ? 56 : w, to.length - at)), at);
    } else return;
    board.sets.push([...f]);
  };
  const reply = (f: Uint8Array): Uint8Array | null => {
    const cmd = f[1]!;
    if (cmd < 0x80 || board.mute.has(cmd)) return null;
    const r = new Uint8Array(65);
    const bulk = (from: Uint8Array, chunk: number) => {
      r.set(from.subarray(chunk * 64, chunk * 64 + 64), 1);
      return r;
    };
    if (cmd === KB_CMD.GET_KEYMATRIX) return bulk(board.base[f[2]!]!, f[4]!);
    if (cmd === KB_CMD.GET_FN) return bulk(board.fn, f[5]!);
    if (cmd === KB_CMD.GET_MACRO) return bulk(board.macros, f[3]!);
    if (cmd === KB_CMD.GET_USERPIC) return r;
    if (cmd === KB_CMD.GET_MULTI_MAGNETISM) return bulk(page(f[2]!), f[4]!);
    r[1] = cmd;
    if (cmd === KB_CMD.GET_PROFILE) r[2] = board.profile;
    else if (cmd === KB_CMD.GET_SLEEPTIME) r.set(board.sleep, 9);
    else if (cmd === KB_CMD.GET_USB_VERSION) {
      if (board.firmware === null) return null;
      r.set([board.firmware & 0xff, board.firmware >> 8], 8);
    } else if (cmd === KB_CMD.GET_RF_VERSION) return null;
    return r;
  };

  let last: Uint8Array | null = null;
  const send = (f: Uint8Array): Uint8Array | null => {
    if (!verifyChecksum(f, 'compx-fea', f[1] === 7 || f[1] === 8 ? 9 : 8)) return null;
    take(f);
    return reply(f);
  };
  const channel = {
    write: async (f: Uint8Array) => void (last = send(f)),
    read: async () => last,
    request: async (f: Uint8Array) => send(f),
    transaction: async <T>(run: (io: unknown) => Promise<T>) => run(channel),
  } as unknown as HidChannel;

  /** A key of a layer, its four bytes. */
  const key = (layer: Uint8Array, slot: number) => [...layer.subarray(slot * 4, slot * 4 + 4)];
  const setKey = (layer: Uint8Array, slot: number, quad: number[]) => layer.set(quad, slot * 4);
  return { board, channel, value, setValue, key, setKey };
}
