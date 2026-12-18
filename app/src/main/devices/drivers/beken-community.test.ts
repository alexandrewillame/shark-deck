import { describe, expect, it, vi } from 'vitest';
import type { DpiStage } from '@shared/types/mouse-settings';

vi.mock('node-hid', () => ({
  default: { devicesAsync: async () => [], HIDAsync: { open: vi.fn() } },
}));

const { BekenR1Mouse, BekenV6Mouse, BekenX3Mouse, BekenX6Mouse, keptTheX3Way, parseX11Settings } =
  await import('./beken-8k-mouse');
const { bekenDescriptorFor, bekenReceiverDescriptor } = await import('../catalog/beken-mice');

/**
 * The Beken mice Shark Deck drives from community evidence rather than its own
 * recordings: the V6 from the attackshark-v6-rs project's captures of the
 * vendor software on it (through the receiver FA60; facts only, no licence),
 * the X6 and the X3 from the vendor software's code (attack-shark-configurator)
 * and the X3's own software's frames (the Attack-Shark-X3 project, MIT). Every
 * frame below is from those captures, byte for byte up to its sum: the vendor
 * software handed hidapi 56 and 15 bytes, which it sends at the report's own
 * length (52, 13, as the X11 family's recordings have them on the wire).
 */

const bytes = (hex: string) =>
  Uint8Array.from(
    hex
      .trim()
      .split(/\s+/)
      .map((h) => parseInt(h, 16)),
  );
const hexOf = (f: Uint8Array) => [...f].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const READY = bytes('a0 01 00 00 00 00 00 00');
const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff';
const z = (n: number) => ' 00'.repeat(n);
type Blocks = { poll: number[]; dpi: number[]; power: number[]; buttons: number[] };
type Driver = typeof BekenV6Mouse | typeof BekenX6Mouse | typeof BekenX3Mouse | typeof BekenR1Mouse;

/** Report 10 from blocks, as the X11 family answers it (parseX11Settings). */
function report10(b: Blocks): Uint8Array {
  const le = (x: number[]) => {
    const sum = x.reduce((a, v) => a + v, 0) & 0xffff;
    return [sum & 0xff, sum >> 8];
  };
  const r = [0x0a, 0x80, 0x01, b.poll[0]!, 0xff - b.poll[0]!, ...b.dpi, 0x00, ...le(b.dpi)];
  r.push(...b.power, ...le(b.power), ...b.buttons, ...le(b.buttons));
  return Uint8Array.from([...r, ...new Array<number>(128 - r.length).fill(0)]);
}

/** A block read on its own, as the R1 answers it: two bytes over the asked length. */
function blockAnswer(id: number, b: Blocks): Uint8Array | null {
  if (id === 0x06) return Uint8Array.from([0x06, 0x0b, 0x01, b.poll[0]!, 0xff - b.poll[0]!]);
  const [data, pad] =
    id === 0x04 ? [b.dpi, 4] : id === 0x05 ? [b.power, 2] : id === 0x08 ? [b.buttons, 0] : [];
  if (!data) return null;
  const s = data.reduce((a, v) => a + v, 0) & 0xffff;
  const len = 3 + data.length + 2 + pad!;
  return Uint8Array.from([id, len + 2, 0x01, ...data, s >> 8, s & 0xff, ...new Array(pad).fill(0)]);
}

/**
 * A mouse answering the mailbox from its blocks — in report 10, or a block at
 * a time (`byBlock`) — its firmware version in report 0x0B when given, and
 * keeping every block it is sent.
 */
function rig(
  Drv: Driver,
  descriptor: ReturnType<typeof bekenReceiverDescriptor>,
  blocks: Blocks | null,
  { version = null as string | null, byBlock = false, events = [] as string[] } = {},
) {
  const sent: Uint8Array[] = [];
  const asked: number[] = [];
  const now: Blocks | null = blocks ? { ...blocks } : null;
  const heard = events.map(bytes);
  const io = {
    write: async (f: Uint8Array) => {
      sent.push(f);
      if (f[0] === 0xa0) asked.push(f[1]!);
      if (!now) return;
      const data = (n: number) => [...f.subarray(3, 3 + n)];
      if (f[0] === 0x04) now.dpi = data(47);
      if (f[0] === 0x05) now.power = data(8);
      if (f[0] === 0x06) now.poll = [f[3]!];
      if (f[0] === 0x08) now.buttons = data(54);
    },
    read: async () => null,
    readFeature: async (id: number) => {
      if (id === 0xa0) return READY;
      if (id === 0x0b) return version ? bytes(version) : null;
      if (!now) return null;
      if (id === 0x0a) return byBlock ? null : report10(now);
      return byBlock ? blockAnswer(id, now) : null;
    },
    readInput: async () => null,
    request: async () => null,
  };
  const channel = {
    transaction: <T>(fn: (x: typeof io) => Promise<T>) => fn(io),
    write: io.write,
    readEvent: async () => heard.shift() ?? null,
    descriptorRelease: 0x1108,
  };
  const store = new Map<string, unknown>();
  const drv = new Drv({
    descriptor,
    channel: channel as never,
    onWarning: () => undefined,
    state: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => void store.set(k, v),
    },
  });
  Object.assign(drv as unknown as Record<string, number>, {
    readWaitMs: 0,
    resendMs: 0,
    macroGapMs: 0,
    firstBatteryWaitMs: 0,
  });
  const writes = () => sent.filter((f) => f[0] !== 0xa0).map(hexOf);
  return { drv, writes, asked };
}

const withStage = (stages: DpiStage[], i: number, dpi: number) =>
  stages.map((s, j) => (j === i ? { ...s, dpi } : s));

// — the V6 -------------------------------------------------------------------------

describe('BekenV6Mouse, against the captures of the vendor software on a V6', () => {
  /** Report 10 through the receiver, when the vendor software opened (the capture). */
  const AT_START =
    `0a 80 01 01 fe 00 01 3f 00 20 12 25 38 4b bc c7 01 01${z(8)} 02 ${RGB} 02 00 d6 0f ` +
    '00 03 a8 00 ff 00 01 04 af 01 ' +
    `02 00 00 03 00 00 04 00 00 05 00 00 06 00 00 0d 00 00 3c 00 00 ${'01 00 00 '.repeat(9)}` +
    `0a 00 00 09 00 00 79 00${z(8)}`;
  const START = parseX11Settings(bytes(AT_START)) as Blocks;
  /** A captured DPI frame: the two switches, the active stage, the sum. */
  const dpi = (switches: string, active: string, sum: string) =>
    `04 38 01 ${switches} 3f 00 20 12 25 38 4b bc c7 01 01${z(8)} ${active} ${RGB} 02 ${sum}`;
  const v6 = (blocks: Blocks | null = START, opts = {}) =>
    rig(BekenV6Mouse, bekenReceiverDescriptor(0x24), blocks, opts);

  it('is the V6 behind the shared receiver (model byte 0x24), and on its cable (2224)', () => {
    for (const d of [bekenReceiverDescriptor(0x24), bekenDescriptorFor(0x2224)!]) {
      expect(d).toMatchObject({
        model: 'attack-shark-v6',
        displayName: 'Attack Shark V6',
        driver: 'beken-v6-mouse',
        identity: 'exact',
        spec: { dpi: { min: 50, max: 25000 } },
      });
      expect(d.capabilities).toEqual(
        expect.arrayContaining(['dpi', 'angleSnapping', 'rippleControl', 'macros']),
      );
      expect(d.capabilities).not.toContain('mouseLighting');
    }
    expect(bekenDescriptorFor(0x2224)!.connection).toBeUndefined();
  });

  it('reads what the vendor software read: the X8 SE’s DPI table, its own buttons and switches', async () => {
    const { drv } = v6();
    expect((await drv.readDpiStages()).map((s) => s.dpi)).toEqual([
      800, 1600, 2400, 3200, 8000, 25000,
    ]);
    expect(await drv.readActiveDpiStage()).toBe(1);
    expect(await drv.readSensor()).toMatchObject({ angleSnapping: true, rippleControl: false });
    expect(await drv.readPollRate()).toBe(1000);
    const b = await drv.readButtons();
    expect(b[3]).toMatchObject({ actionKey: 'button', param: 0x1000 }); // Forward, slot 4
    expect(b[4]).toMatchObject({ actionKey: 'button', param: 0x0800 }); // Backward, slot 3
  });

  it('changes the active stage as captured', async () => {
    const { drv, writes } = v6();
    for (const i of [0, 1, 2, 3, 4, 5]) await drv.setActiveDpiStage(i);
    expect(writes()).toEqual([
      dpi('00 01', '01', '0f d5'),
      dpi('00 01', '02', '0f d6'),
      dpi('00 01', '03', '0f d7'),
      dpi('00 01', '04', '0f d8'),
      dpi('00 01', '05', '0f d9'),
      dpi('00 01', '06', '0f da'),
    ]);
  });

  it('switches angle snapping in the second byte and ripple control in the first, as captured', async () => {
    const { drv, writes } = v6();
    await drv.setSensor({ angleSnapping: false });
    await drv.setSensor({ angleSnapping: true });
    await drv.setSensor({ rippleControl: true });
    await drv.setSensor({ rippleControl: false });
    expect(writes()).toEqual([
      dpi('00 00', '02', '0f d5'),
      dpi('00 01', '02', '0f d6'),
      dpi('01 01', '02', '0f d7'),
      dpi('00 01', '02', '0f d6'),
    ]);
  });

  it('sets the polling rate as captured', async () => {
    const { drv, writes } = v6();
    for (const hz of [125, 250, 500, 1000]) await drv.setPollRate(hz);
    expect(writes()).toEqual(
      ['08 f7', '04 fb', '02 fd', '01 fe'].map((c) => `06 09 01 ${c}${z(4)}`),
    );
  });

  it('sets sleep, deep sleep and key response as captured', async () => {
    // The vendor software's first change also turned the light-speed half of
    // byte 4 from 3 to 6; the V6 has no light, and Shark Deck sends it back as
    // the mouse reported it. Its next two changes started from that block.
    const power = (head: string, sleep: string, key: string, sum: string) =>
      `05 0f 01 00 ${head} 00 ff 00 ${sleep} ${key} ${sum}`;
    const a = v6();
    await a.drv.setPower({ sleepTimerSec: 14 * 60, deepSleepSec: 600 });
    expect(a.writes()).toEqual([power('03 a8', '1c', '04', '01 ca')]);
    const b = v6({ ...START, power: [...bytes('00 06 a8 00 ff 00 1c 04')] });
    await b.drv.setPower({ sleepTimerSec: 14 * 60, deepSleepSec: 33 * 60 });
    await b.drv.setDebounce(36);
    expect(b.writes()).toEqual([
      power('26 18', '1c', '04', '01 5d'),
      power('26 18', '1c', '12', '01 6b'),
    ]);
  });

  it('starts from the vendor software’s reset when the mouse has not answered', async () => {
    const { drv, writes } = v6(null);
    await drv.setActiveDpiStage(1);
    // The reset's own DPI frame: stages 7 and 8 at zero.
    expect(writes()).toEqual([
      `04 38 01 00 01 3f 00 20 12 25 38 4b bc c7 00 00${z(8)} 02 ${RGB} 02 0f d4`,
    ]);
  });

  it('reads its battery from its 0x41 announcements, in percent', async () => {
    const { drv } = v6(START, { events: ['03 24 41 01 64'] });
    expect(await drv.getBattery()).toMatchObject({ level: 100, charging: false });
    const low = v6(START, { events: ['03 24 41 01 23'] });
    expect(await low.drv.getBattery()).toMatchObject({ level: 35 });
  });
});

// — the X6 and the X3 ----------------------------------------------------------------

describe('BekenX6Mouse and BekenX3Mouse: the X3’s DPI block, the vendor software’s reads', () => {
  /** The vendor software's default DPI block for them (attack-shark-configurator). */
  const DEFAULT = `00 00 3f 00 00 0f 1f 2f 3f 63 07 00 00 00 00 00 00 00 02 00 00 02 ${RGB} 01`;
  const START: Blocks = {
    poll: [0x01],
    dpi: [...bytes(DEFAULT)],
    power: [...bytes('00 03 a8 00 ff 00 01 04')],
    buttons: [
      ...bytes(
        `02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 ` +
          `${'01 00 00 '.repeat(7)}0a 00 00 09 00 00`,
      ),
    ],
  };
  const VERSION = '0b 08 01 06 00 00 00 00';
  const x6 = (blocks: Blocks | null = START, opts: Parameters<typeof rig>[3] = {}) =>
    rig(BekenX6Mouse, bekenReceiverDescriptor(0x85), blocks, { version: VERSION, ...opts });

  it('is the X6 (0x85, cable 2055) and the X3 (0x4D, cable 201B), the X3 without a light', () => {
    for (const d of [bekenReceiverDescriptor(0x85), bekenDescriptorFor(0x2055)!]) {
      expect(d).toMatchObject({
        model: 'attack-shark-x6',
        driver: 'beken-x6-mouse',
        provenance: 'inferred',
        spec: {
          dpi: { min: 50, max: 26000 },
          lodOptions: [
            { wire: 0, mm: 1 },
            { wire: 1, mm: 2 },
          ],
        },
      });
      expect(d.capabilities).toEqual(
        expect.arrayContaining([
          'lod',
          'rippleControl',
          'angleSnapping',
          'motionSync',
          'mouseLighting',
        ]),
      );
    }
    for (const d of [bekenReceiverDescriptor(0x4d), bekenDescriptorFor(0x201b)!]) {
      expect(d).toMatchObject({ model: 'attack-shark-x3', driver: 'beken-x3-mouse' });
      expect(d.capabilities).toContain('motionSync');
      expect(d.capabilities).not.toContain('mouseLighting');
      expect(d.spec.bodyLight).toBeUndefined();
    }
  });

  it('decodes the vendor’s default: DPI ÷ 50 − 1 over two bytes, a switch a byte', async () => {
    const { drv, asked } = x6();
    expect((await drv.readDpiStages()).map((s) => s.dpi)).toEqual([
      800, 1600, 2400, 3200, 5000, 26000,
    ]);
    expect(await drv.readSensor()).toEqual({
      lod: 0,
      rippleControl: false,
      angleSnapping: false,
      motionSync: false,
    });
    // Version 0x0106: report 10, as the X11 is read.
    expect(asked).toEqual([0x0b, 0x0a]);
  });

  it('builds the X3’s own software’s frame byte for byte (its reset: 6400 on stage 5, lift-off 2 mm)', async () => {
    const { drv, writes } = x6();
    await drv.setSensor({ lod: 1 });
    await drv.setDpiStages(withStage(await drv.readDpiStages(), 4, 6400));
    expect(writes().at(-1)).toBe(
      `04 38 01 01 00 3f 00 00 0f 1f 2f 3f 7f 07 00 00 00 00 00 00 00 02 00 00 02 ${RGB} 01 0e 9a`,
    );
  });

  it('puts each switch in its own byte: lift-off, ripple, then angle snapping and motion sync after the mask', async () => {
    const { drv, writes } = x6();
    await drv.setSensor({ rippleControl: true, angleSnapping: true, motionSync: true });
    expect(writes()[0]!.slice(0, 3 * 8)).toBe('04 38 01 00 01 3f 01 01 ');
    expect(await drv.readSensor()).toMatchObject({
      lod: 0,
      rippleControl: true,
      angleSnapping: true,
      motionSync: true,
    });
  });

  it('reads a 0x10xx firmware a block at a time, as the vendor software does (the R1’s way)', async () => {
    const { drv, asked } = x6(START, { version: '0b 08 10 03 00 00 00 00', byBlock: true });
    expect((await drv.readDpiStages()).map((s) => s.dpi)[5]).toBe(26000);
    expect(asked).toEqual([0x0b, 0x04]);
  });

  it('asks for the version again while the mouse has not given it', async () => {
    const { drv, asked } = x6(START, { version: null });
    await drv.readDpiStages();
    await drv.readPollRate();
    expect(asked.filter((id) => id === 0x0b).length).toBeGreaterThan(1);
  });

  it('reads the battery in tenths, as the vendor software reads the X6’s and the X3’s', async () => {
    const { drv } = x6(START, { events: ['03 85 40 01 09'] });
    expect(await drv.getBattery()).toMatchObject({ level: 90, charging: false });
  });

  it('backs up the X6’s light as unreadable, and the X3 has none to', () => {
    const six = x6().drv.backupPolicy();
    const three = rig(BekenX3Mouse, bekenReceiverDescriptor(0x4d), START).drv.backupPolicy();
    expect(six.unreadable ?? []).toContain('mouseLighting');
    expect(three.unreadable ?? []).not.toContain('mouseLighting');
  });
});

// — the R1's model byte, answered by older X3s and X6s ------------------------------

describe('BekenR1Mouse with a mouse that keeps its DPI the X3’s way', () => {
  /** The R1's own block (its recording): indicator 02, high bytes 0 or 1. */
  const R1_DPI = `00 00 3f 20 20 12 25 38 4b 75 d3 00 00 00 00 00 00 00 00 00 00 03 ${RGB} 02`;
  /** The X3's own software's block (its reset): indicator 01, 26000 as `07` and `02`. */
  const X3_DPI = `01 00 3f 00 00 0f 1f 2f 3f 7f 07 00 00 00 00 00 00 00 02 00 00 02 ${RGB} 01`;
  const blocks = (dpi: string): Blocks => ({
    poll: [0x01],
    dpi: [...bytes(dpi)],
    power: [...bytes('00 03 a8 00 ff 00 0a 02')],
    buttons: [
      ...bytes(
        `02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 ` +
          `${'01 00 00 '.repeat(8)}09 00 00 0a 00 00`,
      ),
    ],
  });
  const r1 = (b: Blocks | null) =>
    rig(BekenR1Mouse, bekenReceiverDescriptor(0x10), b, { byBlock: true });

  it('tells the two blocks apart', () => {
    expect(keptTheX3Way([...bytes(R1_DPI)])).toBe(false);
    expect(keptTheX3Way([...bytes(X3_DPI)])).toBe(true);
    // An X3 last set by another tool, its indicator 02: its 26000 still says it.
    expect(keptTheX3Way([...bytes(X3_DPI.replace(/01$/, '02'))])).toBe(true);
  });

  it('still changes an R1’s DPI', async () => {
    const { drv, writes } = r1(blocks(R1_DPI));
    await drv.setActiveDpiStage(1);
    expect(writes()).toHaveLength(1);
  });

  it('leaves the DPI and the switches of a mouse that keeps them the X3’s way alone', async () => {
    const { drv, writes } = r1(blocks(X3_DPI));
    const dpi = await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, 400));
    const sensor = await drv.setSensor({ angleSnapping: true });
    for (const r of [dpi, sensor]) {
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/the way the X3 and X6 do/);
    }
    expect(writes()).toEqual([]);
    // Its polling is the same report on both: still sent.
    await drv.setPollRate(500);
    expect(writes()).toEqual([`06 09 01 02 fd${z(4)}`]);
  });

  it('changes no DPI the mouse has not reported', async () => {
    const { drv, writes } = r1(null);
    const r = await drv.setActiveDpiStage(1);
    expect(r).toMatchObject({ ok: false });
    expect(r.error).toMatch(/did not report its DPI/);
    expect(writes()).toEqual([]);
  });
});
