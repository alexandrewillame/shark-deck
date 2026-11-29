import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTACK_SHARK_R85HE } from '../catalog/r85he';
import { frameLog } from '../../diagnostics';
import { CompxHeKeyboard } from './compx-he-keyboard';

/**
 * Live travel (magnetism page 254) had no read coverage. This page is what
 * the Actuation tab's Test view, its live "deepest key" preview and the
 * calibration overlay all consume, and it was reporting a slot that is not a
 * key: slot 126 reads a constant non-sentinel word at rest on an R85HE, so
 * the Test view showed "126" permanently pressed.
 *
 * The fixture is synthetic, not a capture: 128 uint16-LE slots split into
 * the page's 4 chunks of 64 data bytes, behind the reply's report id.
 */

const TRAVEL_PAGE = 254;
const MULT = 200; // R85HE fw >= 1280: mm * 200

/** Slots on the R85HE's ANSI_79_SG9047 layout, and two that are not keys. */
const SLOT = { A: 9, D: 21, UNPOPULATED: 10, TAIL: 126, LAST: 127 };

class TravelHe extends CompxHeKeyboard {
  protected readonly settleMs = 0;
  protected override async travelMultiplier(): Promise<number> {
    return MULT;
  }
}

function driver(slots: Record<number, number>): TravelHe {
  const units = new Array<number>(128).fill(0);
  for (const [slot, v] of Object.entries(slots)) units[Number(slot)] = v;
  let q = { page: -1, chunk: -1 };
  const io = {
    // `compx-fea` lays the GET args from byte 2: page, 1, chunk.
    write: async (f: Uint8Array) => void (q = { page: f[2] ?? -1, chunk: f[4] ?? -1 }),
    read: async (): Promise<Buffer | null> => {
      if (q.page !== TRAVEL_PAGE) return null;
      const data = Buffer.alloc(64);
      for (let i = 0; i < 32; i++) data.writeUInt16LE(units[q.chunk * 32 + i]!, i * 2);
      return Buffer.concat([Buffer.from([0x00]), data]);
    },
  };
  return new TravelHe({
    descriptor: ATTACK_SHARK_R85HE,
    channel: { transaction: <T>(fn: (x: typeof io) => Promise<T>) => fn(io) } as never,
    onWarning: () => undefined,
  });
}

describe('live travel (page 254)', () => {
  beforeEach(() => frameLog.clear());

  it('reports layout keys only, not the non-key word in slot 126', async () => {
    const s = await driver({
      [SLOT.A]: 2 * MULT,
      [SLOT.TAIL]: 3 * MULT, // between the 2.5 mm default and the 4.2 mm gate
      [SLOT.LAST]: 0xffff,
    }).readTravel();
    expect(s?.complete).toBe(true);
    expect(s?.keys).toEqual([{ slot: SLOT.A, mm: 2 }]);
  });

  it('ignores an unpopulated matrix position', async () => {
    const s = await driver({ [SLOT.UNPOPULATED]: 2 * MULT, [SLOT.D]: 1 * MULT }).readTravel();
    expect(s?.keys).toEqual([{ slot: SLOT.D, mm: 1 }]);
  });

  it('does not let an off-layout slot trip the sanity gate', async () => {
    // 4.5 mm is past TRAVEL_MAX_MM. Counted as a key, it marked every sample
    // incomplete — a live monitor that never shows anything, with no hint why.
    const s = await driver({ [SLOT.A]: 2 * MULT, [SLOT.TAIL]: 4.5 * MULT }).readTravel();
    expect(s?.complete).toBe(true);
    expect(s?.keys).toEqual([{ slot: SLOT.A, mm: 2 }]);
  });

  it('still discards an implausible sample from a real key', async () => {
    const s = await driver({ [SLOT.A]: 4.5 * MULT }).readTravel();
    expect(s?.complete).toBe(false);
    expect(s?.keys).toEqual([]);
  });

  it('records what an ignored slot held, once per slot', async () => {
    const d = driver({ [SLOT.TAIL]: 0x0258 });
    await d.readTravel();
    await d.readTravel();
    const notes = frameLog.all().filter((e) => e.note?.includes('slot 126'));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.note).toContain('0x0258');
  });
});

/**
 * A board that pushes its travel (`05 1b <u16 LE> <slot>` on interface 1):
 * sampled from what it pushed, with no page read per sample — the stutter the
 * owner saw beside Driver v4 was ~7 page reads a second (2026-11-29).
 */
describe('live travel (pushed)', () => {
  /** A channel with page reads (counted) and a listener the test can push through. */
  function pushing(slots: Record<number, number> = {}) {
    let units = new Array<number>(128).fill(0);
    const setPage = (s: Record<number, number>) => {
      units = new Array<number>(128).fill(0);
      for (const [slot, v] of Object.entries(s)) units[Number(slot)] = v;
    };
    setPage(slots);
    let pageReads = 0;
    let duringRead: (() => void) | null = null;
    let q = { page: -1, chunk: -1 };
    const io = {
      write: async (f: Uint8Array) => {
        q = { page: f[2] ?? -1, chunk: f[4] ?? -1 };
        if (q.page === TRAVEL_PAGE && q.chunk === 0) {
          pageReads++;
          duringRead?.();
          duringRead = null;
        }
      },
      read: async (): Promise<Buffer | null> => {
        if (q.page !== TRAVEL_PAGE) return null;
        const data = Buffer.alloc(64);
        for (let i = 0; i < 32; i++) data.writeUInt16LE(units[q.chunk * 32 + i]!, i * 2);
        return Buffer.concat([Buffer.from([0x00]), data]);
      },
    };
    let onReport: ((r: Uint8Array) => void) | null = null;
    const channel = {
      transaction: <T>(fn: (x: typeof io) => Promise<T>) => fn(io),
      write: async () => undefined,
      listen: (cb: (r: Uint8Array) => void) => {
        onReport = cb;
        return {
          stop: async () => {
            onReport = null;
          },
        };
      },
    };
    const d = new TravelHe({
      descriptor: ATTACK_SHARK_R85HE,
      channel: channel as never,
      onWarning: () => undefined,
    });
    const report = (bytes: number[]) => onReport?.(Uint8Array.from(bytes));
    const push = (slot: number, mm: number) => {
      const raw = Math.round(mm * MULT);
      report([0x05, 0x1b, raw & 0xff, raw >> 8, slot, 0x00]);
    };
    return {
      d,
      push,
      report,
      pageReads: () => pageReads,
      listening: () => onReport !== null,
      onNextRead: (fn: () => void) => void (duringRead = fn),
    };
  }

  beforeEach(() => {
    frameLog.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-29T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  it('reads pages until the board pushes, then nothing', async () => {
    const b = pushing();
    expect((await b.d.startTravelStream()).ok).toBe(true);
    expect(b.listening()).toBe(true);
    await b.d.readTravel();
    expect(b.pageReads()).toBe(1);
    expect(b.d.travelCadenceMs()).toBeNull();

    b.push(SLOT.A, 1.5);
    const s = await b.d.readTravel();
    expect(s?.keys).toEqual([{ slot: SLOT.A, mm: 1.5 }]);
    expect(b.pageReads()).toBe(1);
    // A sample sends nothing now: sampled at screen rate.
    expect(b.d.travelCadenceMs()).toBe(16);
  });

  it('drops a key the board pushes back up to 0', async () => {
    const b = pushing();
    await b.d.startTravelStream();
    b.push(SLOT.A, 2);
    b.push(SLOT.A, 0);
    expect((await b.d.readTravel())?.keys).toEqual([]);
  });

  it('keeps a key that was already held when pushing began, from the page', async () => {
    const b = pushing({ [SLOT.D]: 1 * MULT });
    await b.d.startTravelStream();
    await b.d.readTravel();
    b.push(SLOT.A, 2);
    const s = await b.d.readTravel();
    expect(s?.keys).toEqual([
      { slot: SLOT.A, mm: 2 },
      { slot: SLOT.D, mm: 1 },
    ]);
  });

  it('ignores pushes for slots that are not keys, and reports that are not travel', async () => {
    const b = pushing();
    await b.d.startTravelStream();
    b.push(SLOT.TAIL, 3);
    b.report([0x05, 0x1c, 0x90, 0x01, SLOT.A, 0x00]);
    b.report([0x05, 0x1b, 0x90]);
    b.push(SLOT.D, 1);
    expect((await b.d.readTravel())?.keys).toEqual([{ slot: SLOT.D, mm: 1 }]);
  });

  it('checks the pushes once the board is quiet, and reads pages again when one was lost', async () => {
    const b = pushing();
    await b.d.startTravelStream();
    b.push(SLOT.A, 2);
    later(500);
    await b.d.readTravel();
    expect(b.pageReads()).toBe(0);
    // A second without a push: the page says A came back up, its last push
    // (the release) never arrived.
    later(600);
    const s = await b.d.readTravel();
    expect(b.pageReads()).toBe(1);
    expect(s?.keys).toEqual([]);
    expect(b.d.travelCadenceMs()).toBeNull();
    expect(frameLog.all().some((e) => e.note?.includes('not where its last push left it'))).toBe(
      true,
    );
  });

  it('keeps pushing when the quiet check agrees, and checks once a second at most', async () => {
    const b = pushing({ [SLOT.A]: 2 * MULT });
    await b.d.startTravelStream();
    b.push(SLOT.A, 2);
    later(1100);
    expect((await b.d.readTravel())?.keys).toEqual([{ slot: SLOT.A, mm: 2 }]);
    expect(b.pageReads()).toBe(1);
    expect(b.d.travelCadenceMs()).toBe(16);
    later(400);
    await b.d.readTravel();
    expect(b.pageReads()).toBe(1);
  });

  it('lets a push that arrives during the check win over the page', async () => {
    const b = pushing();
    await b.d.startTravelStream();
    b.push(SLOT.A, 2);
    later(1100);
    // The page (A at 0) is older than this push.
    b.onNextRead(() => b.push(SLOT.A, 3));
    expect((await b.d.readTravel())?.keys).toEqual([{ slot: SLOT.A, mm: 3 }]);
  });

  it('forgets the pushes and stops listening when the stream stops', async () => {
    const b = pushing();
    await b.d.startTravelStream();
    b.push(SLOT.A, 2);
    await b.d.stopTravelStream();
    expect(b.listening()).toBe(false);
    expect(b.d.travelCadenceMs()).toBeNull();
  });
});
