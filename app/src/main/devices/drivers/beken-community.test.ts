import { describe, expect, it, vi } from 'vitest';
import type { Macro } from '@shared/types/macros';
import type { DpiStage } from '@shared/types/mouse-settings';
import {
  bekenMouse,
  blockReport,
  bytes,
  hurried,
  report10,
  type BekenBlocks,
  type BekenMouseOptions,
} from '../../../../test/lib/bekenMouse';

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
 * and their own software's frames (the X3's: the Attack-Shark-X3 project; the
 * X6's: attack-shark-linux; both MIT). Every frame below is from those
 * captures, byte for byte up to its sum: the vendor software handed hidapi 56
 * and 15 bytes, which it sends at the report's own length (52, 13, as the X11
 * family's recordings have them on the wire).
 */

const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff';
const z = (n: number) => ' 00'.repeat(n);
type Driver = typeof BekenV6Mouse | typeof BekenX6Mouse | typeof BekenX3Mouse | typeof BekenR1Mouse;

/**
 * A mouse answering the mailbox from its blocks (null: it answers no read) —
 * in report 10, or a block at a time as the R1 does (`byBlock`) — and its
 * firmware version in report 0x0B when given.
 */
function rig(
  Drv: Driver,
  descriptor: ReturnType<typeof bekenReceiverDescriptor>,
  blocks: BekenBlocks | null,
  {
    version = null,
    byBlock = false,
    ...opts
  }: Partial<BekenMouseOptions> & { version?: string | null; byBlock?: boolean } = {},
) {
  const mouse = bekenMouse({
    model: 0x10,
    release: 0x1108,
    blocks,
    answer: (id, now) => {
      if (id === 0x0b) return version ? bytes(version) : null;
      if (id === 0x0a) return byBlock ? null : report10(now as BekenBlocks);
      return byBlock ? blockReport(id, now, 2) : null;
    },
    ...opts,
  });
  return {
    drv: hurried(new Drv({ descriptor, ...mouse.ctx })),
    ...mouse,
    /** The reports asked for. */
    asked: () => mouse.asks().map((a) => parseInt(a.split(' ')[1]!, 16)),
  };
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
  const START = parseX11Settings(bytes(AT_START)) as BekenBlocks;
  /** A captured DPI frame: the two switches, the active stage, the sum. */
  const dpi = (switches: string, active: string, sum: string) =>
    `04 38 01 ${switches} 3f 00 20 12 25 38 4b bc c7 01 01${z(8)} ${active} ${RGB} 02 ${sum}`;
  const v6 = (blocks: BekenBlocks | null = START, opts = {}) =>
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
  const START: BekenBlocks = {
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
  const x6 = (blocks: BekenBlocks | null = START, opts: Parameters<typeof rig>[3] = {}) =>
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
      // Seven buttons: its DPI + and DPI − too, which the X3 has not.
      expect(d.spec.buttons).toBe(7);
      expect(d.spec.buttonMap?.slice(5).map((b) => [b.label, b.dpi])).toEqual([
        ['DPI +', 0x0200],
        ['DPI -', 0x0300],
      ]);
    }
    for (const d of [bekenReceiverDescriptor(0x4d), bekenDescriptorFor(0x201b)!]) {
      expect(d).toMatchObject({ model: 'attack-shark-x3', driver: 'beken-x3-mouse' });
      expect(d.capabilities).toContain('motionSync');
      expect(d.capabilities).not.toContain('mouseLighting');
      expect(d.spec.bodyLight).toBeUndefined();
      expect(d.spec.buttons).toBe(5);
      expect(d.spec.buttonMap).toHaveLength(5);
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
    expect(asked()).toEqual([0x0b, 0x0a]);
  });

  it('builds the X3’s own software’s frame byte for byte (its reset: 6400 on stage 5, lift-off 2 mm)', async () => {
    const { drv, writes } = x6();
    await drv.setSensor({ lod: 1 });
    await drv.setDpiStages(withStage(await drv.readDpiStages(), 4, 6400));
    expect(writes().at(-1)).toBe(
      `04 38 01 01 00 3f 00 00 0f 1f 2f 3f 7f 07 00 00 00 00 00 00 00 02 00 00 02 ${RGB} 01 0e 9a`,
    );
  });

  // attack-shark-linux's captures of the X6's own software: its reset, then
  // ripple control on, button 6 to a left click, and a left-click macro given
  // to button 6, then to button 7.
  it('starts from the X6’s own reset, and changes it as its own software does', async () => {
    const { drv, writes } = x6(null);
    await drv.setSensor({ rippleControl: true });
    expect(writes()).toEqual([
      `04 38 01 00 01 3f 00 01 0f 17 1f 3f 6f 07 00 00 00 00 00 00 00 02 00 00 02 ${RGB} 01 0e 73`,
    ]);
    await drv.setButtonMapping(5, { actionKey: 'button', action: 0x01, param: 0x0100 });
    expect(writes().at(-1)).toBe(
      `08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 02 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 ${'01 00 00 '.repeat(7)}0a 00 00 09 00 00 00 88`,
    );
  });

  it('gives its two DPI buttons their macros, frame for frame as its own software did', async () => {
    const buttons = (six: string, seven: string, sum: string) =>
      `08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 ${six} ${seven} 06 00 00 05 00 00 3c 00 00 ${'01 00 00 '.repeat(7)}0a 00 00 09 00 00 ${sum}`;
    const pages = (id: string) => [
      `09 40 ${id} 00 00 00 00 00 01${z(20)} 02 01 f1 81 f1${z(30)}`,
      `09 40 ${id} 01${z(60)}`,
      `09 0c ${id} 02 00 00 00 00 00 00 02 67${z(52)}`,
    ];
    const click: Macro = {
      id: 'lib-click',
      name: 'Click',
      repeatCount: 1,
      steps: [
        { type: 'mouse', action: 'down', value: 1 },
        { type: 'delay', ms: 10 },
        { type: 'mouse', action: 'up', value: 1 },
        { type: 'delay', ms: 10 },
      ],
    };
    const { drv, writes } = x6(null);
    expect((await drv.readButtons())[5]).toMatchObject({ actionKey: 'dpiSwitch', param: 0x0200 });
    expect((await drv.readButtons())[6]).toMatchObject({ actionKey: 'dpiSwitch', param: 0x0300 });
    await drv.saveMacro(click, 5);
    expect(writes()).toEqual([buttons('12 00 05', '0f 00 00', '00 9d'), ...pages('05')]);
    await drv.saveMacro(click, 6);
    expect(writes().slice(4)).toEqual([buttons('12 00 05', '12 00 06', '00 a6'), ...pages('06')]);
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
    expect(asked()).toEqual([0x0b, 0x04]);
  });

  it('asks for the version again while the mouse has not given it', async () => {
    const { drv, asked } = x6(START, { version: null });
    await drv.readDpiStages();
    await drv.readPollRate();
    expect(asked().filter((id) => id === 0x0b).length).toBeGreaterThan(1);
  });

  it('reads the battery in tenths, as the vendor software reads the X6’s and the X3’s', async () => {
    const { drv } = x6(START, { events: ['03 85 40 01 09'] });
    expect(await drv.getBattery()).toMatchObject({ level: 90, charging: false });
  });

  // 03 <model> 40 <state> <level>: the states the X3's captures and the vendor software's code give.
  it.each([
    ['asleep, its level still good', '00 09', { level: 90, charging: false }],
    ['charging, no level', '03 06', { level: null, charging: true }],
    ['full, whatever its level says', '02 00', { level: 100, charging: false }],
  ])('reads a battery %s', async (_, said, battery) => {
    const { drv } = x6(START, { events: [`03 85 40 ${said}`] });
    expect(await drv.getBattery()).toMatchObject(battery);
  });

  it('keeps the level it had when one is out of range', async () => {
    const { drv } = x6(START, { events: ['03 85 40 01 08', '03 85 40 01 00', '03 85 40 01 ff'] });
    expect(await drv.getBattery()).toMatchObject({ level: 80 });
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
  /** `slot4`: `3c` on the R1 and the X3, which have no button there; the X6's DPI + button. */
  const blocks = (dpi: string, slot4 = '3c'): BekenBlocks => ({
    poll: [0x01],
    dpi: [...bytes(dpi)],
    power: [...bytes('00 03 a8 00 ff 00 0a 02')],
    buttons: [
      ...bytes(
        `02 00 00 03 00 00 04 00 00 0d 00 00 ${slot4} 00 00 0f 00 00 06 00 00 05 00 00 ` +
          `${'01 00 00 '.repeat(8)}09 00 00 0a 00 00`,
      ),
    ],
  });
  const r1 = (b: BekenBlocks | null) =>
    rig(BekenR1Mouse, bekenReceiverDescriptor(0x10), b, { byBlock: true });

  it('tells the two blocks apart', () => {
    expect(keptTheX3Way([...bytes(R1_DPI)])).toBe(false);
    expect(keptTheX3Way([...bytes(X3_DPI)])).toBe(true);
    // An X3 last set by another tool, its indicator 02: its 26000 still says it.
    expect(keptTheX3Way([...bytes(X3_DPI.replace(/01$/, '02'))])).toBe(true);
  });

  // The X3's owner read it so, on hardware (attack-shark-x3-linux, issue
  // 7): 1D57:FA60, model byte 0x10, indicator 01, factory buttons.
  it('tells which mouse it is by its settings, and sends nothing for it', async () => {
    const x3 = r1(blocks(X3_DPI));
    expect(await x3.drv.trueIdentity()).toEqual({ family: 'beken', model: 0x4d });
    expect(x3.writes()).toEqual([]);
    const x6 = r1(blocks(X3_DPI, '0e'));
    expect(await x6.drv.trueIdentity()).toEqual({ family: 'beken', model: 0x85 });
    // An R1 is what it said, its buttons not even looked at.
    const own = r1(blocks(R1_DPI));
    expect(await own.drv.trueIdentity()).toBeNull();
    expect(own.asked()).toEqual([0x04]);
    // Asleep: nothing known yet, asked again later.
    expect(await r1(null).drv.trueIdentity()).toBeUndefined();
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
