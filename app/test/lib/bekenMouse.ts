/**
 * A Beken mouse for the driver tests, on the feature reports every model but
 * the X8 PRO's 8K receiver uses (docs/protocol/mouse-beken.md), as the
 * recordings have it: it keeps each block it is sent, answers a read from the
 * blocks it then holds, and says which report it took — `03 <model> 50 00
 * <report>` on its announcement collection, a macro's once every page is in.
 */

export const bytes = (hex: string): Uint8Array =>
  Uint8Array.from(
    hex
      .trim()
      .split(/\s+/)
      .map((h) => parseInt(h, 16)),
  );
export const hexOf = (f: ArrayLike<number>): string =>
  Array.from(f, (b) => b.toString(16).padStart(2, '0')).join(' ');

const sum = (b: readonly number[]) => b.reduce((a, v) => a + v, 0) & 0xffff;
const zeros = (n: number) => new Array<number>(n).fill(0);

/** What a mouse holds, by the driver's names: each block's data, without its sum. */
export interface BekenBlocks {
  poll: number[];
  dpi: number[];
  power: number[];
  buttons: number[];
}

/** The report each block goes in, its data bytes and the zeros after its sum. */
const REPORTS: Record<number, { key: keyof BekenBlocks; len: number; pad: number }> = {
  0x04: { key: 'dpi', len: 47, pad: 4 },
  0x05: { key: 'power', len: 8, pad: 2 },
  0x06: { key: 'poll', len: 1, pad: 0 },
  0x08: { key: 'buttons', len: 54, pad: 0 },
};

/** Every block at once, in report 10, as the X11 family answers it: sums low byte first. */
export function report10(b: BekenBlocks): Uint8Array {
  const le = (x: number[]) => [sum(x) & 0xff, sum(x) >> 8];
  const poll = b.poll[0]!;
  const r = [0x0a, 0x80, 0x01, poll, 0xff - poll, ...b.dpi, 0x00, ...le(b.dpi)];
  r.push(...b.power, ...le(b.power), ...b.buttons, ...le(b.buttons));
  return Uint8Array.from([...r, ...zeros(128 - r.length)]);
}

/** A block on its own: `over` is what its length byte adds to the asked length (the R1: 2). */
export function blockReport(id: number, b: Partial<BekenBlocks>, over = 0): Uint8Array | null {
  const at = REPORTS[id];
  const data = at && b[at.key];
  if (!data) return null;
  if (at.key === 'poll') {
    return Uint8Array.from([id, 9 + over, 0x01, data[0]!, 0xff - data[0]!, ...zeros(4)]);
  }
  const len = 3 + data.length + 2 + at.pad + over;
  return Uint8Array.from([
    id,
    len,
    0x01,
    ...data,
    sum(data) >> 8,
    sum(data) & 0xff,
    ...zeros(at.pad),
  ]);
}

export interface BekenMouseOptions {
  /** Its model byte, in what it announces. */
  model: number;
  /** The USB release of what it is plugged in through. */
  release?: number;
  /** What it holds; null: it answers no read. */
  blocks: Partial<BekenBlocks> | null;
  /** Its answer to a read of report `id` (`a0` aside), from the blocks it then holds. */
  answer: (id: number, now: Partial<BekenBlocks>) => Uint8Array | null;
  /** What it announced before the driver first listens. */
  events?: readonly string[];
  /** `silent`: it takes a report without a word. `deaf`: no announcement can be heard. */
  word?: 'says' | 'silent' | 'deaf';
  /** The reports a macro takes. */
  pages?: number;
  /** Whether the n-th report sent (from 0, reads and refused ones too) is turned down: the transfer fails. */
  refuse?: (n: number, report: Uint8Array) => boolean;
  /** Whether the n-th change sent (from 0) gets lost on the way. */
  miss?: (n: number, report: Uint8Array) => boolean;
  /** What Shark Deck kept about it earlier, by the driver's own keys. */
  kept?: Record<string, unknown>;
}

/** The mouse, and what a driver needs to be given to talk to it (`ctx`). */
export function bekenMouse({
  model,
  release = 0x0110,
  blocks,
  answer,
  events = [],
  word = 'says',
  pages = 3,
  refuse = () => false,
  miss = () => false,
  kept = {},
}: BekenMouseOptions) {
  const now = blocks && { ...blocks };
  const says = events.map(bytes);
  const sent: Uint8Array[] = [];
  /** The macro it is being sent: the pages in so far, and those of the last whole one. */
  let macro: Uint8Array[] = [];
  const macros: string[][] = [];
  let reports = 0;
  let changes = 0;

  const write = async (f: Uint8Array): Promise<void> => {
    if (refuse(reports++, f)) throw new Error('could not send feature report to device');
    sent.push(f);
    const id = f[0]!;
    if (id === 0xa0 || miss(changes++, f)) return;
    if (id === 0x09) {
      if (f[3] === 0) macro = [];
      // A page out of turn: one before it was lost, and it keeps the macro it had.
      if (f[3] !== macro.length) return;
      macro.push(f);
      if (macro.length < pages) return;
      macros.push(macro.map(hexOf));
    }
    const at = REPORTS[id];
    if (now && at) now[at.key] = [...f.subarray(3, 3 + at.len)];
    if (word === 'says') says.push(Uint8Array.of(0x03, model, 0x50, 0x00, id));
  };
  const readEvent = async () => says.shift() ?? null;
  const io = {
    write,
    readEvent,
    read: async () => null,
    readFeature: async (id: number) =>
      id === 0xa0 ? bytes('a0 01 00 00 00 00 00 00') : now && answer(id, now),
    readInput: async () => null,
    request: async () => null,
  };
  const store = new Map<string, unknown>(Object.entries(kept));
  return {
    sent,
    store,
    /** What it says next. */
    says,
    /** The macros it took, each as its reports. */
    macros,
    /** The changes sent, read requests left out. */
    writes: () => sent.filter((f) => f[0] !== 0xa0).map(hexOf),
    /** The read requests sent. */
    asks: () => sent.filter((f) => f[0] === 0xa0).map(hexOf),
    ctx: {
      channel: {
        transaction: <T>(fn: (x: typeof io) => Promise<T>) => fn(io),
        write,
        readEvent,
        hearsEvents: async () => word !== 'deaf',
        descriptorRelease: release,
      } as never,
      onWarning: () => undefined,
      state: {
        get: async (k: string) => store.get(k),
        set: async (k: string, v: unknown) => void store.set(k, v),
      },
    },
  };
}

/** A driver whose waits are over at once. */
export function hurried<T>(drv: T): T {
  Object.assign(drv as Record<string, number>, {
    readWaitMs: 0,
    resendMs: 0,
    stallMs: 0,
    macroGapMs: 0,
    macroLeadMs: 0,
    firstBatteryWaitMs: 0,
  });
  return drv;
}
