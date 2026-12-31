import { describe, expect, it, vi } from 'vitest';
import type { ButtonMapping, DpiStage, PowerSettings } from '@shared/types/mouse-settings';
import type { LightingSettings } from '@shared/types/lighting';
import type { Macro } from '@shared/types/macros';
import {
  bekenMouse,
  blockReport,
  bytes,
  hexOf,
  hurried,
  report10,
  type BekenBlocks,
  type BekenMouseOptions,
} from '../../../../test/lib/bekenMouse';

vi.mock('node-hid', () => ({
  default: { devicesAsync: async () => [], HIDAsync: { open: vi.fn() } },
}));

const {
  Beken8kCableMouse,
  Beken8kMouse,
  BekenR1Mouse,
  BekenX11Mouse,
  BekenX11SeMouse,
  BekenX8SeMouse,
  BEKEN_8K_POLL,
  bekenReceiverMacroFrames,
  deepSleepOf,
  bekenMacroPauses,
  encodeBekenMacro,
  putDeepSleep,
  SEED_BUTTONS,
  bekenFrame,
  withVendorColours,
  decodeBekenButton,
  decodeBekenDpi,
  decodeBekenTableDpi,
  encodeBekenButton,
  encodeBekenDpi,
  encodeBekenTableDpi,
  encodeX11Macro,
  R1_DPI,
  X11_DPI,
  X11_SE_DPI,
  X8_SE_DPI,
  parseX11Settings,
  x11MacroFrames,
} = await import('./beken-8k-mouse');
const { bekenDescriptorFor, bekenMouseRoster, bekenReceiverDescriptor } =
  await import('../catalog/beken-mice');
const { BekenIdentify } = await import('./identify');

/**
 * Every frame here is verbatim from the owner's recording of the vendor's
 * "Attack Shark Software" 1.0.0.2 against an X8 PRO on its 8K receiver
 * (1D57:FA65, 2026-11-16). Each write starts from the block as the recording
 * had it just before, so the frame Shark Deck builds must be that step's
 * frame byte for byte — encodings and both checksums included.
 */

const frame = (hex: string): Uint8Array => {
  const f = new Uint8Array(64);
  f.set(hex.split(' ').map((h) => parseInt(h, 16)));
  return f;
};

const COLOURS_ETC =
  '00 00 00 00 00 00 00 01 00 00 01 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02';
const REC = {
  dpiTour: `04 3d 00 04 38 01 01 01 3f 20 00 0e 0f 3f 6f 9f 8f ${COLOURS_ETC} 0f 91 00 00 00 00 10 af`,
  dpi400: `04 3d 00 04 38 01 01 01 3f 20 00 07 0f 3f 6f 9f 8f ${COLOURS_ETC} 0f 8a 00 00 00 00 10 a1`,
  dpi50: `04 3d 00 04 38 01 01 01 3f 20 00 00 0f 3f 6f 9f 8f ${COLOURS_ETC} 0f 83 00 00 00 00 10 93`,
  dpi12000: `04 3d 00 04 38 01 01 01 3f 20 00 ef 0f 3f 6f 9f 8f ${COLOURS_ETC} 10 72 00 00 00 00 11 72`,
  dpiMax:
    '04 3d 00 04 38 01 01 01 3f 21 00 8f 0f 3f 6f 9f 8f 00 00 01 00 00 00 00 01 00 00 01 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02 10 14 00 00 00 00 10 b6',
  dpiS2_1200: `04 3d 00 04 38 01 01 01 3f 20 00 0e 17 3f 6f 9f 8f ${COLOURS_ETC} 0f 99 00 00 00 00 10 bf`,
  lodHigh: `04 3d 00 04 38 01 11 01 3f 20 00 0e 0f 3f 6f 9f 8f ${COLOURS_ETC} 0f a1 00 00 00 00 10 cf`,
  angleOn: `04 3d 00 04 38 01 01 11 3f 20 00 0e 0f 3f 6f 9f 8f ${COLOURS_ETC} 0f a1 00 00 00 00 10 cf`,
  rippleOff: `04 3d 00 04 38 01 00 01 3f 20 00 0e 0f 3f 6f 9f 8f ${COLOURS_ETC} 0f 90 00 00 00 00 10 ad`,
  motionOff: `04 3d 00 04 38 01 00 00 3f 20 00 0e 0f 3f 6f 9f 8f ${COLOURS_ETC} 0f 8f 00 00 00 00 10 ab`,
  powerTour: '04 14 00 05 0f 01 00 03 a8 00 ff 00 01 04 01 af 00 00 02 8c',
  powerDeb4: '04 14 00 05 0f 01 00 03 a8 00 ff 00 01 02 01 ad 00 00 02 88',
  powerSleep10: '04 14 00 05 0f 01 00 03 a8 00 ff 00 14 02 01 c0 00 00 02 ae',
};
const POLL_REC: Record<number, string> = {
  125: '04 0e 00 06 09 01 14 eb 00 00 00 00 01 21',
  250: '04 0e 00 06 09 01 24 db 00 00 00 00 01 21',
  500: '04 0e 00 06 09 01 34 cb 00 00 00 00 01 21',
  1000: '04 0e 00 06 09 01 44 bb 00 00 00 00 01 21',
  2000: '04 0e 00 06 09 01 54 ab 00 00 00 00 01 21',
  4000: '04 0e 00 06 09 01 64 9b 00 00 00 00 01 21',
  8000: '04 0e 00 06 09 01 74 8b 00 00 00 00 01 21',
};
/** The button block with slots 4 (Backward) and 5 (Forward) as given, and the recorded sums. */
const buttons = (slot4: string, slot5: string, sums: string) =>
  `04 40 00 08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 ${slot4} ${slot5} 3c 00 00 ` +
  `${'01 00 00 '.repeat(9)}0a 00 00 09 00 00 ${sums}`;
const BTN_DEFAULT =
  '04 40 00 08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 05 00 00 06 00 00 3c 00 00 01 00 00 01 00 00 01 00 00 01 00 00 01 00 00 01 00 00 01 00 00 01 00 00 01 00 00 0a 00 00 09 00 00 00 79 01 7a';

const ACK_GOT = frame('04 06 c0 01 00 cb');
const ACK_DONE = frame('04 06 c1 01 00 cc');
const ACK_REFUSED = frame('04 06 c1 00 00 cb');

/** A channel whose receiver answers every frame with `answers`, and a kept-state store;
 *  `events` holds what the mouse announces on its own collection. */
function rig(answers: Uint8Array[] = [ACK_GOT, ACK_DONE], kept: Record<string, number[]> = {}) {
  const sent: Uint8Array[] = [];
  const queue: Uint8Array[] = [];
  const events: Uint8Array[] = [];
  const io = {
    write: async (f: Uint8Array) => {
      sent.push(f);
      queue.push(...answers);
    },
    read: async () => queue.shift() ?? null,
    readInput: async () => null,
    request: async () => null,
  };
  const store = new Map<string, unknown>(Object.entries(kept).map(([k, v]) => [`beken8k.${k}`, v]));
  const state = {
    get: async (k: string) => store.get(k),
    set: async (k: string, v: unknown) => void store.set(k, v),
  };
  const channel = {
    transaction: <T>(fn: (x: typeof io) => Promise<T>) => fn(io),
    readEvent: async () => events.shift() ?? null,
    descriptorRelease: 0x0118,
  };
  const drv = new Beken8kMouse({
    descriptor: bekenMouseRoster()[0]!,
    channel: channel as never,
    onWarning: () => undefined,
    state,
  });
  Object.assign(drv as unknown as Record<string, number>, {
    minGapMs: 0,
    ackTimeoutMs: 40,
    firstBatteryWaitMs: 0,
  });
  return { drv, sent, store, queue, events };
}

/** A block's data bytes as the recorded frame carries them. */
const dpiData = (hex: string) => [...frame(hex).subarray(6, 53)];
const powerData = (hex: string) => [...frame(hex).subarray(6, 14)];

const z = (n: number) => ' 00'.repeat(n);
/** "A down, A up, B down, B up", each with the delay after it. */
const ab = (downA: number, upA: number, downB: number, upB: number, repeatCount = 1): Macro => ({
  id: 'lib-1',
  name: 'T1',
  repeatCount,
  steps: [
    { type: 'key', action: 'down', value: 0x04 },
    { type: 'delay', ms: downA },
    { type: 'key', action: 'up', value: 0x04 },
    { type: 'delay', ms: upA },
    { type: 'key', action: 'down', value: 0x05 },
    { type: 'delay', ms: downB },
    { type: 'key', action: 'up', value: 0x05 },
    { type: 'delay', ms: upB },
  ],
});

const withStage = (stages: DpiStage[], i: number, dpi: number) =>
  stages.map((s) => (s.index === i ? { ...s, dpi } : s));

describe('Beken 8K receiver frames', () => {
  it('builds every recorded polling frame', () => {
    for (const [hz, hex] of Object.entries(POLL_REC)) {
      const code = BEKEN_8K_POLL[Number(hz)]!;
      expect(hexOf(bekenFrame(0x06, [code, 0xff - code, 0, 0, 0, 0])), `${hz} Hz`).toBe(
        hexOf(frame(hex)),
      );
    }
  });

  it('never builds a command the recording does not show', () => {
    for (const cmd of [0x09, 0x0b, 0x0c, 0x10, 0xa0]) {
      expect(() => bekenFrame(cmd, [])).toThrow(/never sent/);
    }
  });

  it('encodes DPI in 50s to 26000 and in doubled 100s above, as the vendor software does', () => {
    expect(encodeBekenDpi(50)).toEqual({ raw: 0, doubled: false });
    expect(encodeBekenDpi(12000)).toEqual({ raw: 239, doubled: false });
    // Past one byte: the stage's HIGH byte (putStageDpi), still in 50s.
    expect(encodeBekenDpi(20000)).toEqual({ raw: 399, doubled: false });
    expect(encodeBekenDpi(26000)).toEqual({ raw: 519, doubled: false });
    expect(encodeBekenDpi(26100)).toEqual({ raw: 260, doubled: true });
    expect(encodeBekenDpi(40000)).toEqual({ raw: 399, doubled: true });
    expect(encodeBekenDpi(99999)).toEqual({ raw: 399, doubled: true });
    for (const dpi of [50, 750, 12750, 12800, 20050, 26000, 26100, 40000]) {
      const { raw, doubled } = encodeBekenDpi(dpi);
      expect(decodeBekenDpi(raw, doubled)).toBe(dpi);
    }
  });
});

describe('Beken8kMouse writes, against the recording', () => {
  it('sends each DPI step the vendor software sent', async () => {
    const cases: [number, number, string][] = [
      [0, 400, REC.dpi400],
      [0, 50, REC.dpi50],
      [0, 12000, REC.dpi12000],
      [0, 40000, REC.dpiMax],
      [1, 1200, REC.dpiS2_1200],
    ];
    for (const [stage, dpi, hex] of cases) {
      const { drv, sent } = rig(undefined, { dpi: dpiData(REC.dpiTour) });
      const stages = await drv.readDpiStages();
      expect(stages.map((s) => s.dpi)).toEqual([750, 800, 3200, 5600, 8000, 40000]);
      const r = await drv.setDpiStages(withStage(stages, stage, dpi));
      expect(r).toMatchObject({ ok: true, verified: 'match' });
      expect(hexOf(sent[0]!), `stage ${stage + 1} = ${dpi}`).toBe(hexOf(frame(hex)));
    }
  });

  it('sends the sensor switches as recorded', async () => {
    const cases: [Parameters<InstanceType<typeof Beken8kMouse>['setSensor']>[0], string][] = [
      [{ lod: 1 }, REC.lodHigh],
      [{ angleSnapping: true }, REC.angleOn],
      [{ rippleControl: false }, REC.rippleOff],
    ];
    for (const [s, hex] of cases) {
      const { drv, sent } = rig(undefined, { dpi: dpiData(REC.dpiTour) });
      await drv.setSensor(s);
      expect(hexOf(sent[0]!), JSON.stringify(s)).toBe(hexOf(frame(hex)));
    }
    const { drv, sent } = rig(undefined, { dpi: dpiData(REC.rippleOff) });
    await drv.setSensor({ motionSync: false });
    expect(hexOf(sent[0]!)).toBe(hexOf(frame(REC.motionOff)));
    expect(await drv.readSensor()).toEqual({
      lod: 0,
      rippleControl: false,
      angleSnapping: false,
      motionSync: false,
    });
  });

  it('sends key response and sleep as recorded, the other bytes unchanged', async () => {
    const a = rig(undefined, { power: powerData(REC.powerTour) });
    expect(await a.drv.readDebounce()).toBe(8);
    await a.drv.setDebounce(4);
    expect(hexOf(a.sent[0]!)).toBe(hexOf(frame(REC.powerDeb4)));

    const b = rig(undefined, { power: powerData(REC.powerDeb4) });
    await b.drv.setPower({ sleepTimerSec: 600 });
    expect(hexOf(b.sent[0]!)).toBe(hexOf(frame(REC.powerSleep10)));
    expect(await b.drv.readPower()).toMatchObject({ sleepTimerSec: 600, never: false });
  });

  it('sends every recorded polling step', async () => {
    for (const [hz, hex] of Object.entries(POLL_REC)) {
      const { drv, sent } = rig();
      await drv.setPollRate(Number(hz));
      expect(hexOf(sent[0]!)).toBe(hexOf(frame(hex)));
      expect(await drv.readPollRate()).toBe(Number(hz));
    }
  });

  it('remaps Forward (button 4, slot 5) to each recorded action', async () => {
    const cases: [ButtonMapping, string, string][] = [
      [{ actionKey: 'button', action: 1, param: 0x0400 }, '04 00 00', '00 77 01 76'],
      [{ actionKey: 'button', action: 1, param: 0x0200 }, '03 00 00', '00 76 01 74'],
      [{ actionKey: 'combo', action: 5, combo: [0x04] }, '11 00 04', '00 88 01 98'],
      [{ actionKey: 'combo', action: 5, combo: [0xe0, 0x06] }, '11 01 06', '00 8b 01 9e'],
      [{ actionKey: 'multimedia', action: 5, multimedia: 0xe9 }, '1b 00 00', '00 8e 01 a4'],
      [{ actionKey: 'multimedia', action: 5, multimedia: 0xea }, '1c 00 00', '00 8f 01 a6'],
      [{ actionKey: 'multimedia', action: 5, multimedia: 0xcd }, '18 00 00', '00 8b 01 9e'],
      [{ actionKey: 'multimedia', action: 5, multimedia: 0xb5 }, '17 00 00', '00 8a 01 9c'],
      [{ actionKey: 'dpiSwitch', action: 2, param: 0x0200 }, '0e 00 00', '00 81 01 8a'],
      [{ actionKey: 'dpiSwitch', action: 2, param: 0x0300 }, '0f 00 00', '00 82 01 8c'],
      [{ actionKey: 'scrollUD', action: 0x0b, param: 0x0100 }, '09 00 00', '00 7c 01 80'],
      [{ actionKey: 'disable', action: 0 }, '01 00 00', '00 74 01 70'],
      [{ actionKey: 'button', action: 1, param: 0x1000 }, '06 00 00', '00 79 01 7a'],
    ];
    expect(hexOf(frame(buttons('05 00 00', '06 00 00', '00 79 01 7a')))).toBe(
      hexOf(frame(BTN_DEFAULT)),
    );
    for (const [m, slot5, sums] of cases) {
      const { drv, sent } = rig();
      const r = await drv.setButtonMapping(3, m);
      expect(r.ok, JSON.stringify(m)).toBe(true);
      expect(hexOf(sent[0]!), JSON.stringify(m)).toBe(
        hexOf(frame(buttons('05 00 00', slot5, sums))),
      );
    }
  });

  it('remaps Backward (button 5, slot 4) as recorded', async () => {
    // Slot 4 is the rear side button (button 5): the tool called it "button 4
    // (Back)" then, and the owner's test of the first build showed it.
    const { drv, sent } = rig();
    await drv.setButtonMapping(4, { actionKey: 'combo', action: 5, combo: [0x05] });
    expect(hexOf(sent[0]!)).toBe(hexOf(frame(buttons('11 00 05', '06 00 00', '00 8a 01 9c'))));
  });

  it('reads back the default buttons as Shark Deck names them', async () => {
    const { drv } = rig();
    expect(await drv.readButtons()).toEqual({
      0: { actionKey: 'button', action: 0x02, param: 0x0100 },
      1: { actionKey: 'button', action: 0x03, param: 0x0200 },
      2: { actionKey: 'button', action: 0x04, param: 0x0400 },
      3: { actionKey: 'button', action: 0x06, param: 0x1000 },
      4: { actionKey: 'button', action: 0x05, param: 0x0800 },
      5: { actionKey: 'dpiSwitch', action: 0x0d, param: 0x0100 },
    });
    expect(SEED_BUTTONS.length).toBe(54);
    expect(decodeBekenButton([0x11, 0x01, 0x06])).toEqual({
      actionKey: 'combo',
      action: 0x11,
      combo: [0xe0, 0x06],
    });
  });
});

describe('Beken8kMouse: what it keeps, and when', () => {
  it('keeps a block only once the mouse confirmed it', async () => {
    const ok = rig();
    await ok.drv.setPollRate(500);
    expect(ok.store.get('beken8k.poll')).toEqual([0x34]);

    const refused = rig([ACK_GOT, ACK_REFUSED]);
    const r = await refused.drv.setPollRate(500);
    expect(r).toMatchObject({ ok: false, verified: 'unverified' });
    expect(r.error).toMatch(/did not confirm/);
    expect(refused.store.has('beken8k.poll')).toBe(false);
    expect(await refused.drv.readPollRate()).toBe(1000);

    const silent = rig([]);
    expect((await silent.drv.setPollRate(500)).error).toMatch(/receiver did not answer/);
  });

  it('drops answers still queued from earlier frames before sending', async () => {
    const { drv, queue } = rig([ACK_GOT, ACK_REFUSED]);
    queue.push(ACK_DONE);
    expect((await drv.setPollRate(250)).ok).toBe(false);
  });

  it('paces frames at least the gap apart', async () => {
    const { drv } = rig();
    Object.assign(drv as unknown as Record<string, number>, { minGapMs: 60 });
    const t0 = Date.now();
    await drv.setPollRate(500);
    await drv.setPollRate(1000);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(55);
  });

  it('refuses what this mouse cannot do, without sending anything', async () => {
    const { drv, sent } = rig();
    expect((await drv.setPollRate(300)).ok).toBe(false);
    expect(
      (await drv.setButtonMapping(4, { actionKey: 'multimedia', action: 5, multimedia: 0x0999 }))
        .ok,
    ).toBe(false);
    expect(
      (await drv.setButtonMapping(4, { actionKey: 'combo', action: 5, combo: [0x04, 0x05] })).ok,
    ).toBe(false);
    expect((await drv.setButtonMapping(4, { actionKey: 'combo', action: 5, combo: [] })).ok).toBe(
      false,
    );
    expect((await drv.setButtonMapping(6, { actionKey: 'disable', action: 0 })).ok).toBe(false);
    expect((await drv.setSensor({ lod: 2 })).ok).toBe(false);
    expect(sent).toEqual([]);
    expect(encodeBekenButton({ actionKey: 'pollRateSwitch', action: 7 })).toMatch(/no such/);
  });

  // The X8 PRO owner's 11-23 recording: one change a step, button 2 (slot 1)
  // through the vendor software's media and shortcut lists, button 4 to its
  // fire key, button 3 to easy aim, button 5 to mute. The slot bytes it wrote:
  it('writes the buttons the 11-23 recording showed, and reads them back as themselves', () => {
    const media = (multimedia: number) =>
      encodeBekenButton({ actionKey: 'multimedia', action: 5, multimedia });
    expect(
      [0x00e2, 0x0192, 0x018a, 0x0225, 0x0224, 0x0226, 0x0194, 0x0227, 0x0223].map(media),
    ).toEqual([0x1a, 0x1d, 0x1e, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25].map((a) => [a, 0x00, 0x00]));
    // Favorites is the vendor software's Ctrl + Shift + O.
    expect(media(0x022a)).toEqual([0x11, 0x03, 0x12]);
    expect(encodeBekenButton({ actionKey: 'firepower', action: 4 })).toEqual([0x08, 0x00, 0x00]);
    expect(encodeBekenButton({ actionKey: 'easyAim', action: 0x10 })).toEqual([0x10, 0x00, 0x03]);
    // The 11-24 recording: media player, search, previous track, stop.
    expect([0x0183, 0x0221, 0x00b6, 0x00b7].map(media)).toEqual(
      [0x15, 0x26, 0x16, 0x19].map((a) => [a, 0x00, 0x00]),
    );

    expect(decodeBekenButton([0x08, 0x00, 0x00]).actionKey).toBe('firepower');
    expect(decodeBekenButton([0x10, 0x00, 0x03]).actionKey).toBe('easyAim');
    expect(decodeBekenButton([0x25, 0x00, 0x00])).toMatchObject({
      actionKey: 'multimedia',
      multimedia: 0x0223,
    });
    // The shortcuts tab is keys with modifiers: Alt + F4, Win + Shift + S.
    expect(decodeBekenButton([0x11, 0x04, 0x3d]).combo).toEqual([0xe2, 0x3d]);
    expect(decodeBekenButton([0x11, 0x0a, 0x16]).combo).toEqual([0xe1, 0xe3, 0x16]);
  });

  // The owner's 11-25 log: after a block on stage 4 carrying a table turned to
  // start at yellow, the button lit stage 5 green — entry 5 of that table.
  // The mouse lights stage n with entry n: the vendor's table, always.
  it('sends the vendor colours whatever table a block was kept with', () => {
    const turned = dpiData(REC.dpi400);
    // 0.3.8's table for stage 4: yellow, cyan, magenta, red, green, blue…
    turned.splice(
      22,
      18,
      0xff,
      0xff,
      0,
      0,
      0xff,
      0xff,
      0xff,
      0,
      0xff,
      0xff,
      0,
      0,
      0,
      0xff,
      0,
      0,
      0,
      0xff,
    );
    expect(withVendorColours(turned)).toEqual(dpiData(REC.dpi400));
  });

  it('turns stages off with the mask, and reads them back off', async () => {
    const { drv, sent } = rig();
    const stages = await drv.readDpiStages();
    expect(stages.map((s) => s.dpi)).toEqual([800, 1600, 3200, 5600, 8000, 40000]);
    await drv.setDpiStages(stages.map((s) => ({ ...s, enabled: s.index < 4 })));
    expect(sent[0]![8]).toBe(0x0f);
    expect((await drv.readDpiStages()).map((s) => s.enabled)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it('backs up nothing, names everything it cannot read, and sends nothing to poll', async () => {
    const { drv, sent } = rig();
    expect(await drv.backup()).toEqual({});
    const p = drv.backupPolicy();
    expect(p).toMatchObject({ kind: 'partial', required: [] });
    expect(p.unreadable).toEqual(expect.arrayContaining(['dpi', 'pollRate', 'buttonRemap']));
    expect(await drv.ping()).toBe(true);
    expect(await drv.getFirmware()).toEqual({
      device: null,
      receiver: 'v1.18',
      receiverRaw: 0x0118,
    });
    expect(sent).toEqual([]);
  });
});

/**
 * The cable (1D57:2126), from its owner's second recording (2026-11-19): the
 * same blocks as feature reports, readable. The rig answers each read the way
 * the mouse did: `a0 01` to the request, then the block as it was just before
 * the recorded step.
 */
describe('Beken8kCableMouse, against the cable recording', () => {
  const DPI_400_BEFORE =
    '04 38 01 11 00 3f 10 00 1f 0e ae c7 8f 05 00 00 00 00 00 00 01 00 00 00 01 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02 0f cd 00 00 00 00';
  const DPI_400 =
    '04 38 01 11 00 3f 10 00 07 0e ae c7 8f 05 00 00 00 00 00 00 01 00 00 00 01 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02 0f b5';
  const btn = (slot4: string, slot5: string, sum: string) =>
    `08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 ${slot4} ${slot5} 3c 00 00 ` +
    `${'01 00 00 '.repeat(9)}0a 00 00 09 00 00 ${sum}`;

  /** The X8 PRO on its cable, holding the blocks given (as whole reports); one it does not hold it does not answer. */
  function cableRig(held: Record<number, string>, opts: Partial<BekenMouseOptions> = {}) {
    const data = (id: number, n: number) => {
      const r = held[id];
      return r ? [...bytes(r).subarray(3, 3 + n)] : undefined;
    };
    const mouse = bekenMouse({
      model: 0x08,
      release: 0x1103,
      blocks: { dpi: data(0x04, 47), power: data(0x05, 8), poll: data(0x06, 1) },
      answer: (id, now) => (id === 0x08 ? null : blockReport(id, now)),
      pages: 2,
      ...opts,
    });
    const drv = hurried(
      new Beken8kCableMouse({ descriptor: bekenMouseRoster()[1]!, ...mouse.ctx }),
    );
    return { drv, ...mouse };
  }

  it('is the same model on its cable, read through feature reports', () => {
    const [receiver, cable] = bekenMouseRoster();
    expect(cable!.model).toBe(receiver!.model);
    expect([cable!.pid, cable!.usagePage, cable!.usage, cable!.transport]).toEqual([
      0x2126,
      0x000b,
      0x0000,
      'feature-report',
    ]);
    expect(cable!.spec.pollRates).toEqual([125, 250, 500, 1000]);
  });

  it('reads the DPI block the way the vendor software does, and sends the recorded DPI step', async () => {
    const { drv, sent, writes } = cableRig({ 0x04: DPI_400_BEFORE });
    const stages = await drv.readDpiStages();
    expect(hexOf(sent[0]!)).toBe('a0 04 38 00 01 00 00 00');
    expect(stages.map((s) => s.dpi)).toEqual([1600, 750, 8750, 10000, 40000, 300]);
    // Each stage in its own colour, in the vendor software's order: stage 1
    // red, stage 6 magenta (bekenStageColours keeps them so on the mouse).
    expect(stages[0]!.color).toEqual([0xff, 0x00, 0x00]);
    expect(stages[5]!.color).toEqual([0xff, 0x00, 0xff]);
    const r = await drv.setDpiStages(withStage(stages, 0, 400));
    expect(writes()).toEqual([DPI_400]);
    expect(r.ok).toBe(true);
  });

  it('keeps the active stage the mouse reports, where the receiver could only resend its own', async () => {
    // Stage 2 active on the mouse (byte 24): a sensor change must not move it back to 1.
    const active2 = DPI_400_BEFORE.replace(
      '00 00 00 01 ff 00 00 00 ff',
      '00 00 00 02 ff 00 00 00 ff',
    ).replace(' 02 0f cd ', ' 02 0f ce ');
    const { drv, writes } = cableRig({ 0x04: active2 });
    await drv.setSensor({ motionSync: true });
    expect(writes()[0]!.split(' ')[24]).toBe('02');
  });

  it('sends sleep, key response and polling as recorded', async () => {
    const a = cableRig({ 0x05: '05 0f 01 00 06 b8 00 ff 00 09 02 01 c8 00 00' });
    await a.drv.setPower({ sleepTimerSec: 30 });
    expect(a.writes()).toEqual(['05 0f 01 00 06 b8 00 ff 00 01 02 01 c0']);
    const b = cableRig({ 0x05: '05 0f 01 00 06 b8 00 ff 00 01 02 01 c0 00 00' });
    await b.drv.setDebounce(50);
    expect(b.writes()).toEqual(['05 0f 01 00 06 b8 00 ff 00 01 19 01 d7']);
    const c = cableRig({ 0x06: '06 09 01 74 8b 00 00 00 00' });
    expect(await c.drv.readPollRate()).toBe(1000);
    await c.drv.setPollRate(125);
    expect(c.writes()).toEqual(['06 09 01 71 8e 00 00 00 00']);
  });

  it('remaps Forward (slot 5) and Backward (slot 4) as recorded', async () => {
    const a = cableRig({});
    await a.drv.setButtonMapping(3, { actionKey: 'button', action: 1, param: 0x0400 });
    expect(a.writes()).toEqual([btn('05 00 00', '04 00 00', '00 77')]);
    const b = cableRig({});
    await b.drv.setButtonMapping(4, { actionKey: 'combo', action: 5, combo: [0x05] });
    expect(b.writes()).toEqual([btn('11 00 05', '06 00 00', '00 8a')]);
  });

  it('gives button 4 its macro as recorded: the button, then the macro (macro.assign, macro.repeat, macro.clear)', async () => {
    const macro = (repeat: string, sum: string) => [
      btn('05 00 00', '12 00 11', '00 96'),
      `09 40 11 00 00 00 00 00 ${repeat} 04 64 04 8a 04 64 05 81 05${z(46)}`,
      `09 40 11 01${z(46)} ${sum}${z(12)}`,
    ];
    const { drv, writes } = cableRig({});
    const r = await drv.saveMacro(ab(100, 10, 100, 1), 3);
    await drv.saveMacro(ab(100, 10, 100, 1, 3), 3);
    await drv.deleteMacro('onboard-3');
    expect(writes()).toEqual([
      ...macro('01', '01 ea'),
      ...macro('03', '01 ec'),
      btn('05 00 00', '06 00 00', '00 79'),
    ]);
    // The mouse says it has it (03 08 50 00 09).
    expect(r).toMatchObject({ ok: true, verified: 'match' });
  });

  it('names the release the mouse firmware', async () => {
    const { drv } = cableRig({});
    expect(await drv.getFirmware()).toEqual({ device: 'v11.03', receiver: null });
  });
});

/**
 * The X11 on its cable (1D57:FA55), from its owner's recording of the vendor
 * software (2026-11-19, issue #2). Every frame expected here is verbatim from
 * it. The software read the mouse once (report 10, AT_START); each recorded
 * change then sent a block that differs from that read only by the change, so
 * the same change made from the same read must send that frame byte for byte.
 */
describe('BekenX11Mouse, against the X11 recording', () => {
  /** Report 10 as the mouse answered at start.open. */
  const AT_START =
    '0a 80 01 01 fe 00 00 3f 20 20 12 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02 00 68 0f 30 01 38 ff 78 00 02 02 e4 01 02 00 00 03 00 00 04 00 00 00 00 00 00 00 00 0d 00 00 06 00 00 05 00 00 ' +
    '00 '.repeat(24) +
    '09 00 00 0a 00 00 34' +
    ' 00'.repeat(8);
  const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02';
  /** A recorded DPI frame: its first 22 data bytes (switches to active stage), the colours, its sum. */
  const dpi = (head: string, sum: string) => `04 38 01 ${head} ${RGB} ${sum}`;
  /** A recorded button frame: slots 6 and 7 as given, the rest as the software sends them. */
  const btn = (slot6: string, slot7: string, sum: string) =>
    `08 3b 01 02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 0d 00 00 ${slot6} ${slot7} ` +
    `${'01 00 00 '.repeat(8)}09 00 00 0a 00 00 ${sum}`;

  const START = parseX11Settings(bytes(AT_START)) as BekenBlocks;
  /** The same as the mouse holds it: its unused button slots at zero. */
  const HELD: BekenBlocks = { ...START, buttons: [...bytes(AT_START).subarray(65, 119)] };

  /** The X11, on its cable or through its receiver (1D57:FA60); null: one that answers no read. */
  function x11Rig(
    blocks: BekenBlocks | null = HELD,
    { receiver = false, ...opts }: Partial<BekenMouseOptions> & { receiver?: boolean } = {},
  ) {
    const mouse = bekenMouse({
      model: 0x55,
      blocks,
      answer: (id, now) => (id === 0x0a ? report10(now as BekenBlocks) : null),
      ...opts,
    });
    const descriptor = receiver
      ? bekenReceiverDescriptor(0x55)
      : bekenMouseRoster().find((d) => d.model === 'attack-shark-x11')!;
    return { drv: hurried(new BekenX11Mouse({ descriptor, ...mouse.ctx })), ...mouse };
  }
  /** AT_START with one button slot changed. */
  const startWithSlot = (slot: number, hex: string): BekenBlocks => {
    const b = [...START.buttons];
    b.splice(3 * slot, 3, ...bytes(hex));
    return { ...START, buttons: b };
  };

  it('is the X11 on its cable, driven through feature reports', () => {
    const x11 = bekenMouseRoster().find((d) => d.model === 'attack-shark-x11')!;
    expect([x11.vid, x11.pid, x11.usagePage, x11.usage, x11.transport, x11.driver]).toEqual([
      0x1d57,
      0xfa55,
      0x000b,
      0x0000,
      'feature-report',
      'beken-x11-mouse',
    ]);
    expect(x11.spec.dpi).toMatchObject({ min: 50, max: 22000, stages: 6 });
    expect(x11.spec.pollRates).toEqual([125, 250, 500, 1000]);
  });

  it('reads every block out of report 10, its sums low byte first', () => {
    expect(START.poll).toEqual([0x01]);
    expect(hexOf(Uint8Array.from(START.dpi))).toBe(
      `00 00 3f 20 20 12 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01 ${RGB}`,
    );
    expect(hexOf(Uint8Array.from(START.power))).toBe('30 01 38 ff 78 00 02 02');
    // The slots the mouse holds as 00 00 00 come back off (01), as the software sends them.
    expect(hexOf(Uint8Array.from(START.buttons))).toBe(
      '02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 0d 00 00 06 00 00 05 00 00 ' +
        '01 00 00 '.repeat(8) +
        '09 00 00 0a 00 00',
    );
    // The helper the other tests build answers with lays report 10 out as the mouse did.
    expect(hexOf(report10(HELD))).toBe(AT_START);
  });

  it('leaves out a block it cannot trust', () => {
    // Cut at 64 bytes: polling and the DPI block only.
    expect(Object.keys(parseX11Settings(bytes(AT_START).subarray(0, 64))).sort()).toEqual([
      'dpi',
      'poll',
    ]);
    const bad = bytes(AT_START);
    bad[60] = 0x77; // a power byte, its sum unchanged
    expect(parseX11Settings(bad).power).toBeUndefined();
    expect(parseX11Settings(new Uint8Array(128))).toEqual({});
  });

  it('asks once, as the vendor software asks, for a first look at every setting', async () => {
    const { drv, asks } = x11Rig();
    const stages = await drv.readDpiStages();
    await Promise.all([drv.readSensor(), drv.readPollRate(), drv.readPower(), drv.readButtons()]);
    expect(asks()).toEqual(['a0 0a 80 00 01 00 00 00']);
    expect(stages.map((s) => s.dpi)).toEqual([800, 1600, 2400, 3200, 5000, 22000]);
    expect(await drv.readPollRate()).toBe(1000);
    expect(await drv.readDebounce()).toBe(4);
    expect(await drv.readPower()).toMatchObject({ sleepTimerSec: 60 });
    expect(await drv.readSensor()).toEqual({ angleSnapping: false, rippleControl: false });
  });

  it('asks again when the mouse turns the first request down', async () => {
    const { drv, asks } = x11Rig(HELD, { refuse: (n) => n === 0 });
    expect((await drv.readDpiStages()).map((s) => s.dpi)[0]).toBe(800);
    expect(asks()).toEqual(['a0 0a 80 00 01 00 00 00']);
  });

  it.each([
    [400, dpi('00 00 3f 20 20 09 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 5f')],
    [1600, dpi('00 00 3f 20 20 25 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 7b')],
    [3200, dpi('00 00 3f 20 20 4b 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f a1')],
    [50, dpi('00 00 3f 20 20 01 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 57')],
    [1000, dpi('00 00 3f 20 20 17 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 6d')],
    [6400, dpi('00 00 3f 20 20 96 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f ec')],
    [12000, dpi('00 00 3f 20 20 8d 25 38 4b 75 81 01 01 01 00 00 00 00 01 00 00 01', '0f e4')],
    [22000, dpi('00 00 3f 21 21 81 25 38 4b 75 81 01 01 01 00 00 00 00 01 00 00 01', '0f da')],
  ])('sends stage 1 at %i DPI as recorded', async (value, recorded) => {
    const { drv, writes } = x11Rig();
    const r = await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, value));
    expect(writes()).toEqual([recorded]);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
    expect((await drv.readDpiStages())[0]!.dpi).toBe(value);
  });

  it('brings a stage back down from the top, and sends stage 2 as recorded', async () => {
    const a = x11Rig();
    await a.drv.setDpiStages(withStage(await a.drv.readDpiStages(), 0, 22000));
    await a.drv.setDpiStages(withStage(await a.drv.readDpiStages(), 0, 800));
    expect(a.writes()[1]).toBe(
      dpi('00 00 3f 20 20 12 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 68'),
    );
    for (const [value, recorded] of [
      [1200, dpi('00 00 3f 20 20 12 1c 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 5f')],
      [2400, dpi('00 00 3f 20 20 12 38 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 7b')],
    ] as const) {
      const b = x11Rig();
      await b.drv.setDpiStages(withStage(await b.drv.readDpiStages(), 1, value));
      expect(b.writes()).toEqual([recorded]);
    }
  });

  it('keeps the stage the mouse has active (byte 24, counted from 1)', async () => {
    const d = [...START.dpi];
    d[21] = 0x02;
    const { drv, writes } = x11Rig({ ...HELD, dpi: d });
    await drv.setDpiStages(await drv.readDpiStages());
    // dpi.active.2: the software made stage 2 active, as recorded.
    expect(writes()).toEqual([
      dpi('00 00 3f 20 20 12 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 02', '0f 69'),
    ]);
  });

  it('turns angle snapping and ripple control on as recorded', async () => {
    const a = x11Rig();
    await a.drv.setSensor({ angleSnapping: true });
    expect(a.writes()).toEqual([
      dpi('01 00 3f 20 20 12 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 69'),
    ]);
    const b = x11Rig();
    await b.drv.setSensor({ rippleControl: true });
    expect(b.writes()).toEqual([
      dpi('00 01 3f 20 20 12 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 69'),
    ]);
  });

  it('sends polling as 1000 ÷ the rate', async () => {
    for (const [hz, recorded] of [
      [125, '06 09 01 08 f7 00 00 00 00'],
      [250, '06 09 01 04 fb 00 00 00 00'],
      [500, '06 09 01 02 fd 00 00 00 00'],
      [1000, '06 09 01 01 fe 00 00 00 00'],
    ] as const) {
      const { drv, writes } = x11Rig();
      await drv.setPollRate(hz);
      expect(writes()).toEqual([recorded]);
      expect(await drv.readPollRate()).toBe(hz);
    }
  });

  it('sends key response and sleep as recorded, the lighting in their block kept', async () => {
    const cases: [(d: InstanceType<typeof BekenX11Mouse>) => Promise<unknown>, string][] = [
      [(d) => d.setDebounce(50), '05 0f 01 30 01 38 ff 78 00 02 19 01 fb'],
      [(d) => d.setDebounce(8), '05 0f 01 30 01 38 ff 78 00 02 04 01 e6'],
      [(d) => d.setPower({ sleepTimerSec: 30 }), '05 0f 01 30 01 38 ff 78 00 01 02 01 e3'],
      [(d) => d.setPower({ sleepTimerSec: 1800 }), '05 0f 01 30 01 38 ff 78 00 3c 02 02 1e'],
      [(d) => d.setPower({ sleepTimerSec: 600 }), '05 0f 01 30 01 38 ff 78 00 14 02 01 f6'],
    ];
    for (const [change, recorded] of cases) {
      const { drv, writes } = x11Rig();
      await change(drv);
      expect(writes()).toEqual([recorded]);
    }
  });

  it('leaves sleep and key response alone when the mouse does not report them', async () => {
    const { drv, writes } = x11Rig(null);
    expect((await drv.setDebounce(8)).ok).toBe(false);
    expect((await drv.setPower({ sleepTimerSec: 600 })).ok).toBe(false);
    expect(writes()).toEqual([]);
    // What it shows until then: the vendor software's factory settings.
    expect((await drv.readDpiStages()).map((s) => s.dpi)).toEqual([
      800, 1600, 2400, 3200, 5000, 22000,
    ]);
  });

  it('reads button 4 as Forward (slot 6, the front button) and button 5 as Backward (slot 7)', async () => {
    const { drv } = x11Rig();
    const b = await drv.readButtons();
    expect(b[3]).toMatchObject({ actionKey: 'button', param: 0x1000 }); // Forward
    expect(b[4]).toMatchObject({ actionKey: 'button', param: 0x0800 }); // Backward
    // The five the vendor software numbers ("4 Adelante" on the front one);
    // the DPI button (slot 5) is not one of them.
    expect(Object.keys(b)).toHaveLength(5);
    expect((await drv.setButtonMapping(5, { actionKey: 'disable', action: 0 })).ok).toBe(false);
  });

  // btn.b4.*: slot 6 changed each time, slot 7 left at Middle click (04) by the step before.
  it.each([
    ['Right click', { actionKey: 'button', action: 1, param: 0x0200 }, '03 00 00', '00 3a'],
    ['key A', { actionKey: 'combo', action: 5, combo: [0x04] }, '11 00 04', '00 4c'],
    ['Ctrl + C', { actionKey: 'combo', action: 5, combo: [0xe0, 0x06] }, '11 01 06', '00 4f'],
    ['Volume up', { actionKey: 'multimedia', action: 4, multimedia: 0xe9 }, '1b 00 00', '00 52'],
    ['Volume down', { actionKey: 'multimedia', action: 4, multimedia: 0xea }, '1c 00 00', '00 53'],
    ['Play / Pause', { actionKey: 'multimedia', action: 4, multimedia: 0xcd }, '18 00 00', '00 4f'],
    ['Next track', { actionKey: 'multimedia', action: 4, multimedia: 0xb5 }, '17 00 00', '00 4e'],
    ['DPI up', { actionKey: 'dpiSwitch', action: 2, param: 0x0200 }, '0e 00 00', '00 45'],
    ['DPI down', { actionKey: 'dpiSwitch', action: 2, param: 0x0300 }, '0f 00 00', '00 46'],
    ['Scroll up', { actionKey: 'scrollUD', action: 3, param: 0x0100 }, '09 00 00', '00 40'],
    ['Disabled', { actionKey: 'disable', action: 0 }, '01 00 00', '00 38'],
    ['Forward', { actionKey: 'button', action: 1, param: 0x1000 }, '06 00 00', '00 3d'],
  ] as [string, ButtonMapping, string, string][])(
    'sends button 4 (front) as %s, in slot 6',
    async (_, mapping, slot6, sum) => {
      const { drv, writes } = x11Rig(startWithSlot(7, '04 00 00'));
      const r = await drv.setButtonMapping(3, mapping);
      expect(writes()).toEqual([btn(slot6, '04 00 00', sum)]);
      expect(r).toMatchObject({ ok: true, verified: 'match' });
    },
  );

  it('sends button 5 (rear) in slot 7: Middle click, then Backward again', async () => {
    const { drv, writes } = x11Rig();
    await drv.setButtonMapping(4, { actionKey: 'button', action: 1, param: 0x0400 });
    await drv.setButtonMapping(4, { actionKey: 'button', action: 1, param: 0x0800 });
    // btn.b4.middle (that step named the rear button "Back"), then btn.b4.default's second
    // frame. The owner's btn.b5.key-b went to slot 6, the front button: not a slot 7 frame.
    expect(writes()).toEqual([
      btn('06 00 00', '04 00 00', '00 3d'),
      btn('06 00 00', '05 00 00', '00 3e'),
    ]);
  });

  it('names the release the mouse firmware', async () => {
    const { drv } = x11Rig();
    expect(await drv.getFirmware()).toEqual({ device: 'v1.10', receiver: null });
  });

  // — its light, in the power block -------------------------------------------

  /** AT_START with this power block. */
  const withPower = (hex: string): BekenBlocks => ({ ...HELD, power: [...bytes(hex)] });
  const light = (p: Partial<LightingSettings>): LightingSettings => ({
    zone: 'body',
    effect: '1',
    brightness: 100,
    speed: 50,
    color: [0, 255, 0],
    enabled: true,
    ...p,
  });

  it('reads its light: effect, brightness 1–8, speed 1 (fast) – 5 (slow), colour', async () => {
    const { drv } = x11Rig(withPower('10 03 a8 ff 00 00 01 02'));
    expect(await drv.readLighting()).toEqual([light({ color: [255, 0, 0] })]);
    const b = x11Rig(withPower('30 05 a1 ff ff ff 01 02'));
    expect(await b.drv.readLighting()).toEqual([
      light({ effect: '3', brightness: 0, speed: 0, color: [255, 255, 255] }),
    ]);
  });

  it.each([
    // [step, block before, change, recorded frame]
    [
      'light.each #2 (Static)',
      '00 03 a8 00 ff 00 01 02',
      {},
      '05 0f 01 10 03 a8 00 ff 00 01 02 01 bd',
    ],
    [
      'light.red',
      '10 03 a8 00 ff 00 01 02',
      { color: [255, 0, 0] },
      '05 0f 01 10 03 a8 ff 00 00 01 02 01 bd',
    ],
    [
      'light.dim',
      '10 03 a8 ff ff ff 01 02',
      { brightness: 0, color: [255, 255, 255] },
      '05 0f 01 10 03 a1 ff ff ff 01 02 03 b4',
    ],
    [
      'light.slow (Neon)',
      '30 03 a8 ff ff ff 01 02',
      { effect: '3', speed: 0, color: [255, 255, 255] },
      '05 0f 01 30 05 a8 ff ff ff 01 02 03 dd',
    ],
    [
      'light.fast',
      '30 05 a8 ff ff ff 01 02',
      { effect: '3', speed: 100, color: [255, 255, 255] },
      '05 0f 01 30 01 a8 ff ff ff 01 02 03 d9',
    ],
    [
      'light.off',
      '30 01 a8 ff ff ff 01 02',
      { effect: '0', speed: 100, color: [255, 255, 255] },
      '05 0f 01 00 01 a8 ff ff ff 01 02 03 a9',
    ],
  ] as [string, string, Partial<LightingSettings>, string][])(
    'sends %s as recorded',
    async (_, before, change, recorded) => {
      const { drv, writes } = x11Rig(withPower(before));
      const r = await drv.setLighting(light(change));
      expect(writes()).toEqual([recorded]);
      expect(r).toMatchObject({ ok: true, verified: 'match' });
    },
  );

  it('keeps deep sleep (the high halves of bytes 1 and 2) when the light changes', async () => {
    // deep.max: 60 min is 3 and c in the high halves.
    const { drv, writes } = x11Rig(withPower('30 31 c8 ff 78 00 02 02'));
    await drv.setLighting(light({ effect: '3', speed: 0, brightness: 100, color: [255, 120, 0] }));
    expect(writes()[0]!.split(' ').slice(3, 11).join(' ')).toBe('30 35 c8 ff 78 00 02 02');
  });

  it('leaves the light alone when the mouse does not report its block', async () => {
    const { drv, writes } = x11Rig(null);
    expect((await drv.setLighting(light({}))).ok).toBe(false);
    expect(writes()).toEqual([]);
  });

  it('sends a change again when the mouse dropped it, as the vendor software did', async () => {
    const { drv, writes } = x11Rig(HELD, { miss: (n) => n === 0 });
    const r = await drv.setPollRate(500);
    expect(writes()).toEqual(['06 09 01 02 fd 00 00 00 00', '06 09 01 02 fd 00 00 00 00']);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
  });

  // — through its receiver (1D57:FA60) -------------------------------------------

  it('waits, through the shared receiver, for the mouse to say what it is', () => {
    const pending = bekenDescriptorFor(0xfa60)!;
    expect([pending.identity, pending.driver, pending.usagePage, pending.usage]).toEqual([
      'pending',
      'beken-identify',
      0x000a,
      0x0000,
    ]);
    const x11 = bekenReceiverDescriptor(0x55);
    expect([x11.model, x11.pid, x11.driver, x11.usagePage, x11.connection]).toEqual([
      'attack-shark-x11',
      0xfa60,
      'beken-x11-mouse',
      0x000b,
      '2.4g',
    ]);
    expect(bekenReceiverDescriptor(0x08)).toMatchObject({
      displayName: 'Attack Shark X8 PRO',
      identity: 'unsupported',
      driver: 'no-io',
    });
    expect(bekenReceiverDescriptor(0x33)).toMatchObject({ identity: 'unknown', driver: 'no-io' });
  });

  it('hears the model byte in the notifications, and sends nothing', async () => {
    const sent: Uint8Array[] = [];
    const queue = [bytes('03 55 40 02 64')];
    const channel = {
      readInput: async () => queue.shift() ?? null,
      write: async (f: Uint8Array) => void sent.push(f),
      request: async () => null,
    };
    const drv = new BekenIdentify({
      descriptor: bekenDescriptorFor(0xfa60)!,
      channel: channel as never,
      onWarning: () => undefined,
    });
    expect(await drv.identify()).toEqual({ family: 'beken', model: 0x55 });
    // Nothing heard: nothing known yet.
    expect(await drv.identify()).toBeNull();
    expect(sent).toEqual([]);
  });

  it('sends the very frames of the cable through the receiver (conn.dpi.1600, conn.green)', async () => {
    const a = x11Rig(HELD, { receiver: true });
    await a.drv.setDpiStages(withStage(await a.drv.readDpiStages(), 0, 1600));
    // The receiver's report is 56 bytes: the system pads the 52 with zeros.
    expect(a.writes()).toEqual([
      dpi('00 00 3f 20 20 25 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01', '0f 7b'),
    ]);
    const b = x11Rig(withPower('10 01 a8 ff ff ff 01 02'), { receiver: true });
    await b.drv.setLighting(light({ speed: 100 }));
    expect(b.writes()).toEqual(['05 0f 01 10 01 a8 00 ff 00 01 02 01 bb']);
  });

  it('codes DPI as the vendor table does, every recorded value byte for byte', () => {
    const recorded: [number, number, boolean, boolean][] = [
      [50, 0x01, false, false],
      [400, 0x09, false, false],
      [800, 0x12, false, false],
      [1000, 0x17, false, false],
      [1200, 0x1c, false, false],
      [1600, 0x25, false, false],
      [2400, 0x38, false, false],
      [3200, 0x4b, false, false],
      [5000, 0x75, false, false],
      [6400, 0x96, false, false],
      [12000, 0x8d, true, false],
      [22000, 0x81, true, true],
    ];
    for (const [value, raw, high, flags] of recorded) {
      const code = { raw, high, flagA: flags, flagB: flags };
      expect(encodeBekenTableDpi(value, X11_DPI)).toEqual(code);
      expect(decodeBekenTableDpi(code, X11_DPI)).toBe(value);
    }
    // Every step of the vendor's sliders shows as itself to 20100; above, two
    // steps share a code (20300 sends what 20200 does) and show as the lower.
    for (let v = 50; v <= 22000; v += v < 10000 ? 50 : 100) {
      const shown = decodeBekenTableDpi(encodeBekenTableDpi(v, X11_DPI), X11_DPI);
      expect(v - shown).toBe(v <= 20100 || v % 200 === 0 ? 0 : 100);
    }
  });

  it('follows the vendor table where no recording reached', () => {
    // AttackShark.exe's table, as the attack-shark-configurator project read
    // it; 3400 → 0x4f is in the X11 tools' captures too.
    const code = (raw: number, high = false, flagA = false, flagB = false) => ({
      raw,
      high,
      flagA,
      flagB,
    });
    // One step less where 2·dpi/85 is whole, and its one exception (300 → 6).
    expect(encodeBekenTableDpi(850, X11_DPI)).toEqual(code(19));
    expect(encodeBekenTableDpi(1700, X11_DPI)).toEqual(code(39));
    expect(encodeBekenTableDpi(3400, X11_DPI)).toEqual(code(79));
    expect(encodeBekenTableDpi(300, X11_DPI)).toEqual(code(6));
    expect(encodeBekenTableDpi(10000, X11_DPI)).toEqual(code(235));
    expect(encodeBekenTableDpi(10100, X11_DPI)).toEqual(code(118, true));
    // Above 12000 the flags, not HIGH: in pairs on the X11, the first alone on the X8 SE.
    expect(encodeBekenTableDpi(12100, X11_DPI)).toEqual(code(142, false, true, true));
    expect(encodeBekenTableDpi(12100, X8_SE_DPI)).toEqual(code(142, false, true, false));
    expect(encodeBekenTableDpi(20000, X11_DPI)).toEqual(code(235, false, true, true));
    // Then HIGH and the flags; 20100 is the rule's code, not the table's 235 (40000 or so).
    expect(encodeBekenTableDpi(20100, X11_DPI)).toEqual(code(117, true, true, true));
    expect(encodeBekenTableDpi(20200, X11_DPI)).toEqual(code(118, true, true, true));
    expect(encodeBekenTableDpi(20300, X11_DPI)).toEqual(code(118, true, true, true));
    expect(encodeBekenTableDpi(23800, X11_SE_DPI)).toEqual(code(139, true, true, true));
    expect(encodeBekenTableDpi(24000, X8_SE_DPI)).toEqual(code(141, true, true, false));
    // The X8 SE's last ten, B alone.
    expect(encodeBekenTableDpi(24100, X8_SE_DPI)).toEqual(code(189, false, false, true));
    expect(encodeBekenTableDpi(24600, X8_SE_DPI)).toEqual(code(194, false, false, true));
    // Over a model's top: its top.
    expect(encodeBekenTableDpi(30000, X11_DPI)).toEqual(encodeBekenTableDpi(22000, X11_DPI));
    expect(encodeBekenTableDpi(30000, R1_DPI)).toEqual(encodeBekenTableDpi(18000, R1_DPI));
    expect(encodeBekenTableDpi(30000, X8_SE_DPI)).toEqual(code(199, false, false, true));
    // A stage an older Shark Deck wrote above 12000 (HIGH alone) shows near its value.
    expect(decodeBekenTableDpi(code(176, true), X11_DPI)).toBe(15000);
  });
});

/**
 * The R1 through its receiver (1D57:FA60, model byte 0x10), from its owner's
 * recording of the vendor software (2026-12-05, issue #6). Every frame here is
 * verbatim from it: the four reads the software made as it opened, and each
 * change it then sent. The R1 is read a block at a time, so each change is
 * made from the block the mouse reports, and must send the recorded frame
 * byte for byte.
 */
describe('BekenR1Mouse, against the R1 recording', () => {
  const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02';
  /** The four answers at start.open, as recorded: two bytes more than asked for, in byte 1. */
  const AT_START = {
    0x04: `04 3a 01 00 00 3f 20 20 12 25 38 4b 75 d3 00 00 00 00 00 00 00 00 00 00 03 ${RGB} 0f b9 00 00 00 00`,
    0x05: '05 11 01 00 03 a8 00 ff 00 0a 02 01 b6 00 00',
    0x06: '06 0b 01 01 fe 00 00 00 00',
    0x08:
      '08 3d 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 ' +
      '01 00 00 '.repeat(8) +
      '09 00 00 0a 00 00 00 87',
  } as const;
  const START: BekenBlocks = {
    dpi: [...bytes(AT_START[0x04]).subarray(3, 50)],
    power: [...bytes(AT_START[0x05]).subarray(3, 11)],
    poll: [bytes(AT_START[0x06])[3]!],
    buttons: [...bytes(AT_START[0x08]).subarray(3, 57)],
  };
  /** START with the DPI block's active stage (byte 21, counted from 1) as given. */
  const onStage = (stage: number): BekenBlocks => {
    const d = [...START.dpi];
    d[21] = stage;
    return { ...START, dpi: d };
  };
  /** A recorded DPI frame: its first 22 data bytes (switches to active stage), the colours, its sum. */
  const dpi = (head: string, sum: string) => `04 38 01 ${head} ${RGB} ${sum}`;
  const STAGES_1 = '3f 20 20 12 25 38 4b 75 d3 00 00 00 00 00 00 00 00 00 00';
  /** A recorded button frame: slots 6 (button 4) and 7 (button 5) as given. */
  const btn = (slot6: string, slot7: string, sum: string) =>
    `08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 ${slot6} ${slot7} ` +
    `${'01 00 00 '.repeat(8)}09 00 00 0a 00 00 ${sum}`;

  /** The R1 through its receiver: it answers a block at a time, two bytes over the asked length. */
  function r1Rig(blocks: BekenBlocks = START, opts: Partial<BekenMouseOptions> = {}) {
    const mouse = bekenMouse({
      model: 0x10,
      release: 0x0109,
      blocks,
      answer: (id, now) => blockReport(id, now, 2),
      ...opts,
    });
    const descriptor = bekenReceiverDescriptor(0x10);
    return { drv: hurried(new BekenR1Mouse({ descriptor, ...mouse.ctx })), ...mouse };
  }

  it('is the R1 once the receiver has heard its model byte', () => {
    const r1 = bekenReceiverDescriptor(0x10);
    expect([r1.model, r1.displayName, r1.pid, r1.driver, r1.usagePage, r1.connection]).toEqual([
      'attack-shark-r1',
      'Attack Shark R1',
      0xfa60,
      'beken-r1-mouse',
      0x000b,
      '2.4g',
    ]);
    expect(r1.events).toEqual({ usagePage: 0x000a, usage: 0x0000 });
    expect(r1.spec.dpi).toMatchObject({ min: 50, max: 18000, stages: 6 });
    expect(r1.spec.pollRates).toEqual([125, 250, 500, 1000]);
    expect(r1.capabilities).not.toContain('mouseLighting');
    // Its cable, which the X6 and the X3 share, stays a card.
    expect(bekenDescriptorFor(0xfa61)).toMatchObject({ identity: 'unsupported', driver: 'no-io' });
  });

  it('answers as recorded (the rig lays its answers out as the mouse did)', () => {
    for (const id of [0x04, 0x05, 0x06, 0x08] as const) {
      expect(hexOf(blockReport(id, START, 2)!)).toBe(AT_START[id]);
    }
  });

  it('reads each block as the vendor software did, once for a tab', async () => {
    const { drv, asks } = r1Rig();
    const stages = await drv.readDpiStages();
    expect(stages.map((s) => s.dpi)).toEqual([800, 1600, 2400, 3200, 5000, 18000]);
    expect(await drv.readActiveDpiStage()).toBe(2);
    expect(await drv.readSensor()).toEqual({ angleSnapping: false, rippleControl: false });
    expect(await drv.readPollRate()).toBe(1000);
    expect(await drv.readPower()).toMatchObject({ sleepTimerSec: 300, deepSleepSec: 600 });
    expect(await drv.readDebounce()).toBe(4);
    expect(asks()).toEqual([
      'a0 04 38 00 01 00 00 00',
      'a0 06 09 00 01 00 00 00',
      'a0 05 0f 00 01 00 00 00',
    ]);
    const b = await drv.readButtons();
    expect(asks()[3]).toBe('a0 08 3b 00 01 00 00 00');
    expect(b[3]).toMatchObject({ actionKey: 'button', param: 0x1000 }); // Forward, the front one
    expect(b[4]).toMatchObject({ actionKey: 'button', param: 0x0800 }); // Backward, the rear one
    expect(b[5]).toMatchObject({ actionKey: 'dpiSwitch', param: 0x0100 }); // DPI cycle
    expect(Object.keys(b)).toHaveLength(6);
  });

  it('takes an answer at either firmware’s length byte, and at no other', async () => {
    for (const [over, power] of [
      [2, START.power],
      [0, START.power],
      [1, null],
      [4, null],
    ] as const) {
      const { drv } = r1Rig(START, { answer: (id, now) => blockReport(id, now, over) });
      const r = drv as unknown as { mailboxRead(k: string): Promise<number[] | null> };
      expect(await r.mailboxRead('power')).toEqual(power);
    }
  });

  it.each([
    [400, '09', '0f ae'],
    [3200, '4b', '0f f0'],
    [50, '01', '0f a6'],
    [800, '12', '0f b7'],
  ])('sends stage 1 at %i DPI as recorded', async (value, raw, sum) => {
    const { drv, writes } = r1Rig(onStage(1));
    const r = await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, value));
    expect(writes()).toEqual([
      dpi(`00 00 3f 20 20 ${raw} 25 38 4b 75 d3 00 00 00 00 00 00 00 00 00 00 01`, sum),
    ]);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
    expect((await drv.readDpiStages())[0]!.dpi).toBe(value);
  });

  it('sends 12000 with the high byte, then 18000 with the flag bits alone, as recorded', async () => {
    const { drv, writes } = r1Rig(onStage(1));
    await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, 12000));
    expect((await drv.readDpiStages())[0]!.dpi).toBe(12000);
    await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, 18000));
    expect((await drv.readDpiStages())[0]!.dpi).toBe(18000);
    expect(writes()).toEqual([
      dpi('00 00 3f 20 20 8d 25 38 4b 75 d3 00 00 01 00 00 00 00 00 00 00 01', '10 33'),
      dpi('00 00 3f 21 21 d3 25 38 4b 75 d3 00 00 00 00 00 00 00 00 00 00 01', '10 7a'),
    ]);
  });

  it('sends stage 2 as recorded, on the stage the mouse is on', async () => {
    for (const [value, raw, sum] of [
      [1200, '1c', '0f af'],
      [2400, '38', '0f cb'],
      [1600, '25', '0f b8'],
    ] as const) {
      const { drv, writes } = r1Rig(onStage(2));
      await drv.setDpiStages(withStage(await drv.readDpiStages(), 1, value));
      expect(writes()).toEqual([
        dpi(`00 00 3f 20 20 12 ${raw} 38 4b 75 d3 00 00 00 00 00 00 00 00 00 00 02`, sum),
      ]);
    }
  });

  it('makes a stage the active one as recorded (dpi.active.2, dpi.active.1, the fourth dot)', async () => {
    for (const [i, stage, sum] of [
      [1, '02', '0f b8'],
      [0, '01', '0f b7'],
      [3, '04', '0f ba'],
    ] as const) {
      const { drv, writes } = r1Rig(onStage(3));
      await drv.setActiveDpiStage(i);
      expect(writes()).toEqual([dpi(`00 00 ${STAGES_1} ${stage}`, sum)]);
    }
  });

  it('turns angle snapping and ripple control on and off as recorded', async () => {
    const a = r1Rig(onStage(2));
    await a.drv.setSensor({ angleSnapping: true });
    await a.drv.setSensor({ angleSnapping: false });
    await a.drv.setSensor({ rippleControl: true });
    await a.drv.setSensor({ rippleControl: false });
    expect(a.writes()).toEqual([
      dpi(`01 00 ${STAGES_1} 02`, '0f b9'),
      dpi(`00 00 ${STAGES_1} 02`, '0f b8'),
      dpi(`00 01 ${STAGES_1} 02`, '0f b9'),
      dpi(`00 00 ${STAGES_1} 02`, '0f b8'),
    ]);
    expect(await a.drv.readSensor()).toEqual({ angleSnapping: false, rippleControl: false });
  });

  it('sends polling as 1000 ÷ the rate, as recorded', async () => {
    for (const [hz, recorded] of [
      [125, '06 09 01 08 f7 00 00 00 00'],
      [500, '06 09 01 02 fd 00 00 00 00'],
      [1000, '06 09 01 01 fe 00 00 00 00'],
    ] as const) {
      const { drv, writes } = r1Rig();
      await drv.setPollRate(hz);
      expect(writes()).toEqual([recorded]);
      expect(await drv.readPollRate()).toBe(hz);
    }
  });

  it('sends sleep and deep sleep as recorded, the other bytes of their block kept', async () => {
    const power = (sleep: number): BekenBlocks => ({
      ...START,
      power: [0x00, 0x03, 0xa8, 0x00, 0xff, 0x00, sleep, 0x02],
    });
    const cases: [BekenBlocks, PowerSettings, string][] = [
      [START, { sleepTimerSec: 30 }, '05 0f 01 00 03 a8 00 ff 00 01 02 01 ad'],
      [power(0x01), { sleepTimerSec: 1800 }, '05 0f 01 00 03 a8 00 ff 00 3c 02 01 e8'],
      [power(0x3c), { sleepTimerSec: 600 }, '05 0f 01 00 03 a8 00 ff 00 14 02 01 c0'],
      [power(0x14), { sleepTimerSec: 540 }, '05 0f 01 00 03 a8 00 ff 00 12 02 01 be'],
      [
        power(0x12),
        { sleepTimerSec: 540, deepSleepSec: 60 },
        '05 0f 01 00 03 18 00 ff 00 12 02 01 2e',
      ],
      [
        power(0x12),
        { sleepTimerSec: 540, deepSleepSec: 3600 },
        '05 0f 01 00 33 c8 00 ff 00 12 02 02 0e',
      ],
    ];
    for (const [before, change, recorded] of cases) {
      const { drv, writes } = r1Rig(before);
      expect(await drv.setPower(change)).toMatchObject({ ok: true, verified: 'match' });
      expect(writes()).toEqual([recorded]);
    }
    // deep.back: from 60 min to 10 again.
    const { drv, writes } = r1Rig({
      ...START,
      power: [0x00, 0x33, 0xc8, 0x00, 0xff, 0x00, 0x12, 0x02],
    });
    await drv.setPower({ sleepTimerSec: 540, deepSleepSec: 600 });
    expect(writes()).toEqual(['05 0f 01 00 03 a8 00 ff 00 12 02 01 be']);
  });

  it('leaves sleep and key response alone when the mouse does not report them', async () => {
    const { drv, writes } = r1Rig();
    Object.assign(drv as unknown as Record<string, unknown>, { mailboxRead: async () => null });
    expect((await drv.setPower({ sleepTimerSec: 600 })).ok).toBe(false);
    expect((await drv.setDebounce(8)).ok).toBe(false);
    expect(writes()).toEqual([]);
  });

  // btn.b4.*: slot 6 (button 4, the front one) changed each time, from the factory map.
  it.each([
    ['Middle click', { actionKey: 'button', action: 1, param: 0x0400 }, '04 00 00', '00 85'],
    ['Ctrl + C', { actionKey: 'combo', action: 5, combo: [0xe0, 0x06] }, '11 01 06', '00 99'],
    ['Volume up', { actionKey: 'multimedia', action: 4, multimedia: 0xe9 }, '1b 00 00', '00 9c'],
    ['Volume down', { actionKey: 'multimedia', action: 4, multimedia: 0xea }, '1c 00 00', '00 9d'],
    ['Play / Pause', { actionKey: 'multimedia', action: 4, multimedia: 0xcd }, '18 00 00', '00 99'],
    ['Next track', { actionKey: 'multimedia', action: 4, multimedia: 0xb5 }, '17 00 00', '00 98'],
    ['DPI up', { actionKey: 'dpiSwitch', action: 2, param: 0x0200 }, '0e 00 00', '00 8f'],
    ['DPI down', { actionKey: 'dpiSwitch', action: 2, param: 0x0300 }, '0f 00 00', '00 90'],
    ['Scroll up', { actionKey: 'scrollUD', action: 3, param: 0x0100 }, '09 00 00', '00 8a'],
    ['Disabled', { actionKey: 'disable', action: 0 }, '01 00 00', '00 82'],
  ] as [string, ButtonMapping, string, string][])(
    'sends button 4 (front) as %s, in slot 6',
    async (_, mapping, slot6, sum) => {
      const { drv, writes } = r1Rig();
      const r = await drv.setButtonMapping(3, mapping);
      expect(writes()).toEqual([btn(slot6, '05 00 00', sum)]);
      expect(r).toMatchObject({ ok: true, verified: 'match' });
    },
  );

  it('puts button 4 back to Forward, and button 5 (rear, slot 7) to Left then Backward', async () => {
    const off = { ...START, buttons: [...START.buttons] };
    off.buttons.splice(18, 3, 0x01, 0x00, 0x00);
    const a = r1Rig(off);
    await a.drv.setButtonMapping(3, { actionKey: 'button', action: 1, param: 0x1000 });
    await a.drv.setButtonMapping(4, { actionKey: 'button', action: 1, param: 0x0100 });
    await a.drv.setButtonMapping(4, { actionKey: 'button', action: 1, param: 0x0800 });
    expect(a.writes()).toEqual([
      btn('06 00 00', '05 00 00', '00 87'),
      btn('06 00 00', '02 00 00', '00 84'),
      btn('06 00 00', '05 00 00', '00 87'),
    ]);
  });

  it('remaps its DPI button (button 6) in slot 3, where its factory DPI cycle is', async () => {
    const { drv, writes } = r1Rig();
    await drv.setButtonMapping(5, { actionKey: 'dpiSwitch', action: 2, param: 0x0200 });
    expect(writes()[0]!.split(' ').slice(12, 15).join(' ')).toBe('0e 00 00');
    expect((await drv.setButtonMapping(6, { actionKey: 'disable', action: 0 })).ok).toBe(false);
  });

  it('takes its battery in tenths, and the stage its DPI button moves to', async () => {
    const { drv, writes } = r1Rig(START, { events: ['03 10 40 01 09', '03 10 10 02 00'] });
    expect(await drv.getBattery()).toMatchObject({ level: 90, charging: false });
    expect(await drv.readLiveState()).toMatchObject({ activeDpiStage: 1 });
    expect(writes()).toEqual([]);
  });

  it('names the release the receiver firmware', async () => {
    const { drv } = r1Rig();
    expect(await drv.getFirmware()).toMatchObject({ device: null, receiver: 'v1.09' });
  });

  it('codes DPI with the vendor table, HIGH to 12000 and both flags above', () => {
    const recorded: [number, number, boolean, boolean][] = [
      [50, 0x01, false, false],
      [400, 0x09, false, false],
      [800, 0x12, false, false],
      [1200, 0x1c, false, false],
      [1600, 0x25, false, false],
      [2400, 0x38, false, false],
      [3200, 0x4b, false, false],
      [5000, 0x75, false, false],
      [12000, 0x8d, true, false],
      [18000, 0xd3, false, true],
    ];
    for (const [value, raw, high, flags] of recorded) {
      const code = { raw, high, flagA: flags, flagB: flags };
      expect(encodeBekenTableDpi(value, R1_DPI)).toEqual(code);
      expect(decodeBekenTableDpi(code, R1_DPI)).toBe(value);
    }
    // Every value the 50-step slider offers shows a value that encodes as it did.
    for (let v = 50; v <= 18000; v += 50) {
      const e = encodeBekenTableDpi(v, R1_DPI);
      const shown = decodeBekenTableDpi(e, R1_DPI);
      expect(encodeBekenTableDpi(shown, R1_DPI)).toEqual(e);
      expect(Math.abs(shown - v)).toBeLessThanOrEqual(50);
    }
  });
});

/**
 * Another R1, on a newer firmware (report 0x0B says `10 70`, the first one's
 * `10 00`), from its owner's recording of the vendor software (2026-12-30,
 * issue #12): key response and macros, which the first did not have. Every
 * frame here is verbatim from it.
 */
describe('BekenR1Mouse, against the recording of a newer R1', () => {
  const z = (n: number) => ' 00'.repeat(n);
  const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02';
  /** The four answers at start.open: their length byte is the asked one. */
  const AT_START = {
    0x04: `04 38 01 00 01 3f 20 20 12 25 38 4b 75 d3${z(10)} 02 ${RGB} 0f b9${z(4)}`,
    0x05: '05 0f 01 70 03 a8 00 ff 00 01 04 02 1f 00 00',
    0x06: '06 09 01 01 fe 00 00 00 00',
    0x08:
      '08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 00 00 00 06 00 00 05 00 00' +
      `${z(24)} 0a 00 00 09 00 00 00 70`,
  } as const;
  const START: BekenBlocks = {
    dpi: [...bytes(AT_START[0x04]).subarray(3, 50)],
    power: [...bytes(AT_START[0x05]).subarray(3, 11)],
    poll: [bytes(AT_START[0x06])[3]!],
    buttons: [...bytes(AT_START[0x08]).subarray(3, 57)],
  };
  const newR1 = (blocks: BekenBlocks = START, opts: Partial<BekenMouseOptions> = {}) => {
    const mouse = bekenMouse({
      model: 0x10,
      release: 0x1108,
      blocks,
      answer: (id, now) => blockReport(id, now),
      ...opts,
    });
    const descriptor = bekenReceiverDescriptor(0x10);
    return { drv: hurried(new BekenR1Mouse({ descriptor, ...mouse.ctx })), ...mouse };
  };

  // Up to 0.3.18 none of its answers was taken: Shark Deck showed another R1's
  // settings, and turned down its DPI, sleep and key response.
  it('reads what the vendor software showed (screens/001, 008)', async () => {
    for (const id of [0x04, 0x05, 0x06, 0x08] as const) {
      expect(hexOf(blockReport(id, START)!)).toBe(AT_START[id]);
    }
    const { drv, writes } = newR1(START, { events: ['03 10 40 01 08'] });
    expect(await drv.trueIdentity()).toBeNull();
    expect((await drv.readDpiStages()).map((s) => s.dpi)).toEqual([
      800, 1600, 2400, 3200, 5000, 18000,
    ]);
    expect(await drv.readActiveDpiStage()).toBe(1);
    expect(await drv.readSensor()).toEqual({ angleSnapping: false, rippleControl: true });
    expect(await drv.readPollRate()).toBe(1000);
    expect(await drv.readPower()).toMatchObject({ sleepTimerSec: 30, deepSleepSec: 600 });
    expect(await drv.readDebounce()).toBe(8);
    expect(await drv.getBattery()).toMatchObject({ level: 80 });
    expect(writes()).toEqual([]);
  });

  it('changes its DPI, from what it reports', async () => {
    const { drv, writes } = newR1();
    const r = await drv.setActiveDpiStage(0);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
    expect(writes()).toEqual([`04 38 01 00 01 3f 20 20 12 25 38 4b 75 d3${z(10)} 01 ${RGB} 0f b8`]);
  });

  it('sends key response as recorded: ms ÷ 2, 4 to 50 (debounce.*)', async () => {
    // As the vendor software had it by then: 11 minutes of deep sleep.
    const { drv, writes } = newR1({ ...START, power: [...bytes('00 03 b8 00 ff 00 01 04')] });
    for (const ms of [4, 50, 18]) {
      expect(await drv.setDebounce(ms)).toMatchObject({ ok: true, verified: 'match' });
      expect(await drv.readDebounce()).toBe(ms);
    }
    expect(writes()).toEqual([
      '05 0f 01 00 03 b8 00 ff 00 01 02 01 bd',
      '05 0f 01 00 03 b8 00 ff 00 01 19 01 d4',
      '05 0f 01 00 03 b8 00 ff 00 01 09 01 c4',
    ]);
    expect(bekenReceiverDescriptor(0x10).spec.debounceRange).toEqual({ min: 4, max: 50 });
  });

  // Its owner's log of 0.3.19 (2026-12-31): every change was sent three times,
  // "read back a different value", and its macro never went out.
  it('gives its wheel’s two actions back the other way round: no mismatch, sent once', async () => {
    const turned = (now: Partial<BekenBlocks>): Partial<BekenBlocks> => {
      const b = now.buttons!;
      return { ...now, buttons: [...b.slice(0, 48), ...b.slice(51, 54), ...b.slice(48, 51)] };
    };
    const { drv, writes, macros } = newR1(START, {
      answer: (id, now) => blockReport(id, turned(now)),
    });
    expect(await drv.saveMacro(ab(10, 10, 10, 10), 3)).toMatchObject({ verified: 'match' });
    expect(macros).toHaveLength(1);
    expect(await drv.deleteMacro('onboard-3')).toMatchObject({ verified: 'match' });
    const buttons = writes().filter((w) => w.startsWith('08'));
    expect(buttons).toHaveLength(2);
    for (const w of buttons) expect(w).toContain('01 00 00 09 00 00 0a 00 00');
  });

  // It gives `01` back as `00`: taken for the factory action, a button turned
  // off showed as Forward, and the next change turned it on again.
  it('keeps a button that is off, off', async () => {
    const zeroed = (now: Partial<BekenBlocks>): Partial<BekenBlocks> => ({
      ...now,
      buttons: now.buttons!.map((b, i) => (i % 3 === 0 && b === 0x01 ? 0 : b)),
    });
    const { drv, writes } = newR1(START, { answer: (id, now) => blockReport(id, zeroed(now)) });
    const off = await drv.setButtonMapping(3, { actionKey: 'disable', action: 0 });
    expect(off.verified).toBe('match');
    expect((await drv.readButtons())[3]).toMatchObject({ actionKey: 'disable' });
    expect(await drv.saveMacro(ab(10, 10, 10, 10), 4)).toMatchObject({ verified: 'match' });
    expect(writes().filter((w) => w.startsWith('08'))[1]).toContain('0f 00 00 01 00 00 12 00 08');
  });

  it.each([
    ['another slot', 3 * 9, 'match'],
    ['the button itself', 3 * 6 + 2, 'mismatch'],
  ])('sends the macro though %s reads back otherwise', async (_, at, verified) => {
    const { drv, macros } = newR1(START, {
      answer: (id, now) =>
        blockReport(id, {
          ...now,
          buttons: now.buttons!.map((b, i) => (i === at ? 0x33 : b)),
        }),
    });
    expect(await drv.saveMacro(ab(10, 10, 10, 10), 3)).toMatchObject({ ok: true, verified });
    expect(macros).toHaveLength(1);
  });

  it('gives its side buttons each a macro, every frame as recorded (macro.assign, .repeat, .second, .clear)', async () => {
    /** Two keys pressed one after the other, 10 ms an event as the vendor software records them. */
    const keys = (a: number, b: number, repeatCount = 1): Macro => {
      const m = ab(10, 10, 10, 10, repeatCount);
      const swap = new Map<unknown, number>([
        [0x04, a],
        [0x05, b],
      ]);
      return {
        ...m,
        steps: m.steps.map((s) => (s.type === 'key' ? { ...s, value: swap.get(s.value)! } : s)),
      };
    };
    const macro = (id: string, repeat: string, events: string, sum: string) => [
      `09 40 ${id} 00 00 00 00 00 ${repeat}${z(20)} 04 ${events}${z(26)}`,
      `09 40 ${id} 01${z(60)}`,
      `09 0c ${id} 02${z(6)} ${sum}${z(52)}`,
    ];
    /** Slot 5 and the ones after 7 went out at their factory action, where the mouse held nothing.
     *  The wheel's two the other way round from the recording: the factory's order. */
    const btn = (slot6: string, slot7: string, sum: string) =>
      `08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 ${slot6} ${slot7} ` +
      `${'01 00 00 '.repeat(8)}09 00 00 0a 00 00 ${sum}`;
    const { drv, writes, macros } = newR1();
    const r = await drv.saveMacro(keys(0x04, 0x05), 3);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
    await drv.saveMacro(keys(0x04, 0x05, 3), 3);
    await drv.saveMacro(keys(0x06, 0x07), 4);
    const first = macro('07', '01', '01 04 81 04 01 05 81 05', '01 1b');
    const again = macro('07', '03', '01 04 81 04 01 05 81 05', '01 1d');
    const second = macro('08', '01', '01 06 81 06 01 07 81 07', '01 23');
    expect(writes()).toEqual([
      btn('12 00 07', '05 00 00', '00 9a'),
      ...first,
      btn('12 00 07', '05 00 00', '00 9a'),
      ...again,
      btn('12 00 07', '12 00 08', '00 af'),
      ...second,
    ]);
    expect(macros).toEqual([first, again, second]);
    await drv.deleteMacro('onboard-4');
    await drv.deleteMacro('onboard-3');
    expect(writes().at(-1)).toBe(btn('06 00 00', '05 00 00', '00 87'));
  });
});

/**
 * Macros, deep sleep and what the mouse announces unasked, from the X8 PRO's
 * two recordings (receiver 2026-11-16, cable 2026-11-19) and the X11's: every
 * expected frame is a recorded one.
 */
describe('Beken mice: macros, deep sleep, announcements', () => {
  // The receiver's two reports (FA65, macro.assign and macro.repeat).
  const RX = (repeat: string, s0: string, s1: string, f1: string) => [
    `04 40 00 09 6f 11 00 00 00 00 ${repeat} 04 0a 04 81 04 0a 05 81 05${z(42)} ${s0}`,
    `04 39 01${z(50)} ${s1} ${f1}${z(7)}`,
  ];

  it('encodes a macro the way the vendor software sent it', () => {
    const sent = (m: Macro) => bekenReceiverMacroFrames(encodeBekenMacro(m) as number[], 0x11);
    expect(sent(ab(10, 1, 10, 1)).map(hexOf)).toEqual(RX('01', '01 fa', '01 2d', '00 6c'));
    expect(sent(ab(10, 1, 10, 1, 3)).map(hexOf)).toEqual(RX('03', '01 fc', '01 2f', '00 6e'));
  });

  it('refuses what the mouse cannot hold', () => {
    expect(encodeBekenMacro({ ...ab(100, 10, 100, 1), steps: [] })).toMatch(/no key/);
    expect(
      encodeBekenMacro({
        ...ab(1, 1, 1, 1),
        steps: [{ type: 'move', dx: 5, dy: 5 }],
      }),
    ).toMatch(/keys and mouse buttons only/);
    expect(
      encodeBekenMacro({ ...ab(1, 1, 1, 1), steps: [{ type: 'mouse', action: 'down', value: 3 }] }),
    ).toMatch(/one mouse button at a time/);
    expect(encodeBekenMacro(ab(25_600, 10, 100, 1))).toMatch(/25599 ms at most/);
    expect(encodeX11Macro(ab(50_010, 10, 100, 1))).toMatch(/50000 ms at most/);
  });

  describe('a long delay: what is left of its blocks, then a pair counting them and 03', () => {
    /** The event count and the events, of a macro's data with `gap` zeros before them. */
    const events = (data: number[] | string, n: number, gap = 0) =>
      hexOf(Uint8Array.from((data as number[]).slice(5 + gap, 6 + gap + 2 * n)));

    it('in 10 ms steps, as a real R1 gave it back (shark-config-mac)', () => {
      expect(events(encodeX11Macro(ab(50, 50, 1500, 1500, 2)), 6, 20)).toBe(
        '06 05 04 85 04 0a 05 07 03 8a 05 07 03',
      );
      // The X11 driver's captures: 1270 ms is the last short one.
      expect(events(encodeX11Macro(ab(1270, 1510, 49_910, 10)), 6, 20)).toBe(
        '06 7f 04 8b 04 07 03 0b 05 f9 03 81 05',
      );
    });

    it('in 1 ms steps (shark-config-mac’s reference values)', () => {
      expect(events(encodeBekenMacro(ab(127, 128, 25_599, 199)), 7)).toBe(
        '07 7f 04 9c 04 01 03 63 05 ff 03 e3 05 01 03',
      );
      // Nothing left over: 1, never 0.
      expect(events(encodeBekenMacro(ab(1, 1500, 1, 1)), 5)).toBe(
        '05 01 04 81 04 0f 03 01 05 81 05',
      );
    });

    it('takes an event’s room, and there is room for 50', () => {
      const taps = (n: number, ms: number): Macro => ({
        ...ab(1, 1, 1, 1),
        steps: Array.from({ length: n }, () => [
          { type: 'key' as const, action: 'down' as const, value: 0x04 },
          { type: 'delay' as const, ms },
          { type: 'key' as const, action: 'up' as const, value: 0x04 },
        ]).flat(),
      });
      expect((encodeBekenMacro(taps(16, 500)) as number[])[5]).toBe(48);
      expect(encodeBekenMacro(taps(17, 500))).toMatch(
        /50 key events at most, and a delay over 127/,
      );
      expect((encodeBekenMacro(taps(25, 100)) as number[])[5]).toBe(50);
    });

    it('goes ten times at most in an X6’s or an X3’s macro', () => {
      const taps = (n: number): Macro => ({
        ...ab(1, 1, 1, 1),
        steps: Array.from({ length: n }, () => [
          { type: 'key' as const, action: 'down' as const, value: 0x04 },
          { type: 'delay' as const, ms: 2000 },
        ]).flat(),
      });
      for (const driver of ['beken-x6-mouse', 'beken-x3-mouse']) {
        const p = bekenMacroPauses(driver);
        expect((encodeX11Macro(taps(10), p) as number[])[25]).toBe(20);
        expect(encodeX11Macro(taps(11), p)).toMatch(/10 delays over 1270 ms at most/);
      }
      expect((encodeX11Macro(taps(11), bekenMacroPauses('beken-r1-mouse')) as number[])[25]).toBe(
        22,
      );
    });
  });

  it('sends mouse buttons as f1–f5 in a macro (inferred: LinShark’s X8 PRO capture, the X11 tools)', () => {
    const click = (value: number, ms: number) => [
      { type: 'mouse' as const, action: 'down' as const, value },
      { type: 'delay' as const, ms },
      { type: 'mouse' as const, action: 'up' as const, value },
      { type: 'delay' as const, ms },
    ];
    const m: Macro = {
      id: 'lib-1',
      name: 'Clicks',
      repeatCount: 1,
      steps: [1, 4, 16, 8, 2].flatMap((b) => click(b, 10)),
    };
    // The order and the bytes of LinShark's capture of the X8 PRO's own software.
    const events = '0a f1 8a f1 0a f3 8a f3 0a f5 8a f5 0a f4 8a f4 0a f2 8a f2';
    expect(hexOf(Uint8Array.from((encodeBekenMacro(m) as number[]).slice(5, 26)))).toBe(
      `0a ${events}`,
    );
    // The X11 family's delays in 10 ms: 10 ms is `01`.
    expect(hexOf(Uint8Array.from((encodeX11Macro(m) as number[]).slice(25, 31)))).toBe(
      '0a 01 f1 81 f1 01',
    );
  });

  it('gives button 4 its macro through the 8K receiver as recorded (macro.assign, macro.repeat, macro.clear)', async () => {
    // Slot 4 (button 5) then held Forward (06).
    const kept = [...SEED_BUTTONS];
    kept.splice(3 * 4, 3, 0x06, 0x00, 0x00);
    const { drv, sent } = rig(undefined, { buttons: kept });
    const r = await drv.saveMacro(ab(10, 1, 10, 1), 3);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
    await drv.saveMacro(ab(10, 1, 10, 1, 3), 3);
    expect((await drv.readButtons())[3]).toMatchObject({ actionKey: 'macro', macroSlot: 3 });
    expect((await drv.readMacros()).map((m) => [m.id, m.name, m.repeatCount])).toEqual([
      ['onboard-3', 'T1', 3],
    ]);
    await drv.deleteMacro('onboard-3');
    const given = hexOf(frame(buttons('06 00 00', '12 00 11', '00 97 01 b6')));
    expect(sent.map(hexOf)).toEqual([
      given,
      ...RX('01', '01 fa', '01 2d', '00 6c'),
      given,
      ...RX('03', '01 fc', '01 2f', '00 6e'),
      hexOf(frame(buttons('06 00 00', '06 00 00', '00 7a 01 7c'))),
    ]);
    expect(await drv.readMacros()).toEqual([]);
  });

  it('says a macro did not arrive when the receiver says the mouse did not take it', async () => {
    const { drv } = rig([ACK_GOT, ACK_REFUSED]);
    expect((await drv.saveMacro(ab(10, 1, 10, 1), 3)).ok).toBe(false);
    expect(await drv.readMacros()).toEqual([]);
  });

  it('reads and sends deep sleep: the high halves of the power block’s bytes 1 and 2', async () => {
    // The X8 PRO through its receiver: its pages said 4 min and 20.5 min sleep (other.each).
    const a = rig(undefined, { power: [0x00, 0x06, 0xb8, 0x00, 0xff, 0x00, 0x01, 0x02] });
    expect((await a.drv.readPower()).deepSleepSec).toBe(11 * 60);
    await a.drv.setPower({ sleepTimerSec: 1230, deepSleepSec: 240 });
    expect(hexOf(a.sent[0]!)).toBe(
      hexOf(frame('04 14 00 05 0f 01 00 06 48 00 ff 00 29 02 01 78 00 00 02 1e')),
    );
    // Its deep sleep at 1, 60 and 2 min: the X11's deep.min, deep.max and deep.back.
    expect(deepSleepOf([0x30, 0x01, 0x18])).toBe(1);
    expect(deepSleepOf([0x30, 0x31, 0xc8])).toBe(60);
    const p = [0x30, 0x31, 0xc8, 0xff, 0x78, 0x00, 0x02, 0x02];
    putDeepSleep(p, 2);
    expect(p.slice(0, 3)).toEqual([0x30, 0x01, 0x28]);
  });

  it('shows the battery and the DPI stage the mouse announces, and keeps that stage', async () => {
    const { drv, sent, events } = rig();
    events.push(bytes('03 08 40 03 64'), bytes('03 08 10 03 00'));
    // Charging: no level, as the vendor software shows it (the owner's video, 11-24).
    expect(await drv.getBattery()).toMatchObject({ level: null, charging: true });
    expect(await drv.readLiveState()).toMatchObject({ activeDpiStage: 2 });
    // A sensor change sends the stage the mouse is on, not the one Shark Deck last sent,
    // with the vendor's colours.
    await drv.setSensor({ motionSync: true });
    expect(sent[0]![6 + 21]).toBe(3);
    expect([...sent[0]!.subarray(6 + 22, 6 + 25)]).toEqual([0xff, 0x00, 0x00]);
  });

  it('hears what the mouse announces on every pass, not only at the battery poll', async () => {
    const { drv, events } = rig();
    events.push(bytes('03 08 40 01 5a'), bytes('03 08 10 04 00'));
    expect(await drv.ping()).toBe(true);
    expect(events).toEqual([]);
    expect(await drv.getBattery()).toMatchObject({ level: 90, charging: false });
    expect(await drv.readLiveState()).toMatchObject({ activeDpiStage: 3 });
  });

  // The owner's 11-24 test: picking a stage was refused as "DPI stage not
  // supported", and the DPI tab said it could not read the stage it is on.
  it('makes a stage the one the mouse is on, as the vendor software does', async () => {
    const { drv, sent } = rig();
    const r = await drv.setActiveDpiStage(2);
    expect(r.ok).toBe(true);
    // The DPI block, stage 3 active, the vendor's colours (red first).
    expect([sent[0]![3], sent[0]![6 + 21]]).toEqual([0x04, 3]);
    expect([...sent[0]!.subarray(6 + 22, 6 + 25)]).toEqual([0xff, 0x00, 0x00]);
    expect(await drv.readActiveDpiStage()).toBe(2);
    expect((await drv.setActiveDpiStage(6)).ok).toBe(false);
  });

  it('moves to the last stage left when the one it is on is taken away', async () => {
    const { drv, sent } = rig();
    const stages = (await drv.readDpiStages())!;
    await drv.setActiveDpiStage(stages.length - 1);
    sent.length = 0;
    expect((await drv.setDpiStages(stages.slice(0, 2))).ok).toBe(true);
    // Two stages on, the second one active.
    expect([sent[0]![6 + 2], sent[0]![6 + 21]]).toEqual([0x03, 2]);
    expect(await drv.readActiveDpiStage()).toBe(1);
  });

  it('says which stage it is on before the mouse has said anything, and keeps what it says', async () => {
    // Nothing heard, nothing sent: the kept block's (stage 1 as the vendor sends it).
    const first = rig();
    expect(await first.drv.readActiveDpiStage()).toBe(0);
    // The mouse says stage 4: kept, so a new start shows it before it says again.
    first.events.push(bytes('03 08 10 04 00'));
    expect(await first.drv.readActiveDpiStage()).toBe(3);
    const kept = (await first.store.get('beken8k.dpi')) as number[];
    const again = rig(undefined, { dpi: kept });
    expect(await again.drv.readActiveDpiStage()).toBe(3);
  });
});

describe('BekenX11SeMouse, against the X11 SE recording', () => {
  const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02';
  const BTN_REST = `${'01 00 00 '.repeat(8)}09 00 00 0a 00 00`;
  /** Report 10 as the mouse answered at start.open, through the receiver (its own stages, stage 6 on). */
  const AT_START =
    `0a 80 01 01 fe 00 00 3f 00 00 12 15 17 12 15 17${z(10)} 06 ${RGB} 00 f6 0d ` +
    '00 03 a8 00 00 ff 02 04 b0 01 ' +
    `02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 0d 00 00 06 00 00 05 00 00 ${BTN_REST} 3e` +
    z(8);
  const START = parseX11Settings(bytes(AT_START)) as BekenBlocks;
  /** The DPI block's first 22 bytes in a recorded frame: stage 1 (and its high byte, its flag bits) as given. */
  const head = (s1: string, high1 = '00', flags = '00 00', active = '01') =>
    `00 00 3f ${flags} ${s1} 15 17 12 15 17 01 01 ${high1}${z(7)} ${active}`;
  /** The DPI block as the vendor software's first change left it (its own profile: stages 7–8 at 01, stage 1 on). */
  const BEFORE: BekenBlocks = { ...START, dpi: [...bytes(`${head('12')} ${RGB}`)] };
  const dpi = (h: string, sum: string) => `04 38 01 ${h} ${RGB} ${sum}`;
  const btn = (slot6: string, slot7: string, sum: string) =>
    `08 3b 01 02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 0d 00 00 ${slot6} ${slot7} ${BTN_REST} ${sum}`;

  /** The X11 SE, through the receiver or on its cable; null: one that answers no read. */
  function seRig(
    blocks: BekenBlocks | null = BEFORE,
    { cable = false, ...opts }: Partial<BekenMouseOptions> & { cable?: boolean } = {},
  ) {
    const mouse = bekenMouse({
      model: 0x07,
      blocks,
      answer: (id, now) => (id === 0x0a ? report10(now as BekenBlocks) : null),
      ...opts,
    });
    const descriptor = cable ? bekenDescriptorFor(0x2125)! : bekenReceiverDescriptor(0x07);
    return { drv: hurried(new BekenX11SeMouse({ descriptor, ...mouse.ctx })), ...mouse };
  }
  const withButtons = (slot6: string, slot7 = '05 00 00'): BekenBlocks => {
    const b = [...BEFORE.buttons];
    b.splice(18, 6, ...bytes(`${slot6} ${slot7}`));
    return { ...BEFORE, buttons: b };
  };

  it('is the X11 SE behind the shared receiver (model byte 0x07) and on its cable (2125)', () => {
    const rx = bekenReceiverDescriptor(0x07);
    const cable = bekenDescriptorFor(0x2125)!;
    for (const d of [rx, cable]) {
      expect(d).toMatchObject({
        model: 'attack-shark-x11-se',
        displayName: 'Attack Shark X11 SE',
        driver: 'beken-x11-se-mouse',
        usagePage: 0x000b,
        usage: 0x0000,
        transport: 'feature-report',
        events: { usagePage: 0x000a, usage: 0x0000 },
        artKey: 'attack-shark-x11-se',
      });
      expect(d.spec.dpi).toMatchObject({ min: 50, max: 24000, stages: 6 });
      expect(d.spec.pollRates).toEqual([125, 250, 500, 1000]);
      // No lighting page in the vendor software.
      expect(d.capabilities).not.toContain('mouseLighting');
    }
    expect([rx.pid, rx.connection]).toEqual([0xfa60, '2.4g']);
    expect([cable.pid, cable.connection]).toEqual([0x2125, undefined]);
    expect(bekenMouseRoster().filter((d) => d.model === 'attack-shark-x11-se')).toHaveLength(2);
  });

  it('reads every block out of report 10, as the X11', async () => {
    expect(hexOf(report10(START))).toBe(hexOf(bytes(AT_START)));
    const { drv, asks } = seRig(START);
    const stages = await drv.readDpiStages();
    await Promise.all([drv.readSensor(), drv.readPollRate(), drv.readPower(), drv.readButtons()]);
    expect(asks()).toEqual(['a0 0a 80 00 01 00 00 00']);
    // Its owner's profile ("r6 800"), stage 6 on (screens/013).
    expect(stages.map((s) => s.dpi)).toEqual([800, 900, 1000, 800, 900, 1000]);
    expect(await drv.readActiveDpiStage()).toBe(5);
    expect(await drv.readPollRate()).toBe(1000);
    expect(await drv.readDebounce()).toBe(8);
    // "Sleep level 1: 1.0 min", "sleep: 10 min" (screens/013).
    expect(await drv.readPower()).toMatchObject({ sleepTimerSec: 60, deepSleepSec: 600 });
    expect(await drv.readSensor()).toEqual({ angleSnapping: false, rippleControl: false });
    const b = await drv.readButtons();
    expect(b[3]).toMatchObject({ actionKey: 'button', param: 0x1000 }); // 4 Avanti: Forward
    expect(b[4]).toMatchObject({ actionKey: 'button', param: 0x0800 }); // 5 Indietro: Backward
    expect(Object.keys(b)).toHaveLength(5);
  });

  it.each([
    [400, dpi(head('09'), '0d ea')],
    [3200, dpi(head('4b'), '0e 2c')],
    [50, dpi(head('01'), '0d e2')],
    [1000, dpi(head('17'), '0d f8')],
    [12000, dpi(head('8d', '01'), '0e 6f')],
    [24000, dpi(head('8d', '01', '01 01'), '0e 71')],
    [800, dpi(head('12'), '0d f3')],
  ])('sends stage 1 at %i DPI as recorded (dpi.s1.*)', async (value, recorded) => {
    const { drv, writes } = seRig();
    const r = await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, value));
    expect(writes()).toEqual([recorded]);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
    expect((await drv.readDpiStages())[0]!.dpi).toBe(value);
  });

  it('sends stage 2 and the active stage as recorded (dpi.s2.*, dpi.active.*)', async () => {
    const on2: BekenBlocks = {
      ...BEFORE,
      dpi: [...bytes(`${head('12', '00', '00 00', '02')} ${RGB}`)],
    };
    for (const [value, recorded] of [
      [1200, dpi('00 00 3f 00 00 12 1c 17 12 15 17 01 01' + z(8) + ' 02', '0d fb')],
      [2400, dpi('00 00 3f 00 00 12 38 17 12 15 17 01 01' + z(8) + ' 02', '0e 17')],
    ] as const) {
      const { drv, writes } = seRig(on2);
      await drv.setDpiStages(withStage(await drv.readDpiStages(), 1, value));
      expect(writes()).toEqual([recorded]);
    }
    const a = seRig();
    await a.drv.setActiveDpiStage(1);
    await a.drv.setActiveDpiStage(0);
    expect(a.writes()).toEqual([
      dpi(head('12', '00', '00 00', '02'), '0d f4'),
      dpi(head('12'), '0d f3'),
    ]);
  });

  it('turns angle snapping and ripple control on and off as recorded', async () => {
    const { drv, writes } = seRig();
    await drv.setSensor({ angleSnapping: true });
    await drv.setSensor({ angleSnapping: false });
    await drv.setSensor({ rippleControl: true });
    await drv.setSensor({ rippleControl: false });
    const off = head('12');
    expect(writes()).toEqual([
      dpi(`01${off.slice(2)}`, '0d f4'),
      dpi(off, '0d f3'),
      dpi(`00 01${off.slice(5)}`, '0d f4'),
      dpi(off, '0d f3'),
    ]);
  });

  it('sends polling as 1000 ÷ the rate (poll.*)', async () => {
    const { drv, writes } = seRig();
    for (const hz of [125, 500, 250, 1000]) await drv.setPollRate(hz);
    expect(writes()).toEqual([
      '06 09 01 08 f7 00 00 00 00',
      '06 09 01 02 fd 00 00 00 00',
      '06 09 01 04 fb 00 00 00 00',
      '06 09 01 01 fe 00 00 00 00',
    ]);
    expect(await drv.readPollRate()).toBe(1000);
  });

  it('sends key response and both sleeps as recorded (debounce.*, sleep.*)', async () => {
    const { drv, writes } = seRig();
    await drv.setDebounce(4);
    await drv.setDebounce(50);
    await drv.setDebounce(6);
    await drv.setDebounce(4);
    // The vendor software's second slider, "sleep" (1–60 min), is deep sleep;
    // "sleep level 1" (half-minutes) stays at 1 min.
    for (const min of [1, 60, 10, 15]) {
      await drv.setPower({ sleepTimerSec: 60, deepSleepSec: min * 60 });
    }
    expect(writes()).toEqual([
      '05 0f 01 00 03 a8 00 00 ff 02 02 01 ae',
      '05 0f 01 00 03 a8 00 00 ff 02 19 01 c5',
      '05 0f 01 00 03 a8 00 00 ff 02 03 01 af',
      '05 0f 01 00 03 a8 00 00 ff 02 02 01 ae',
      '05 0f 01 00 03 18 00 00 ff 02 02 01 1e',
      '05 0f 01 00 33 c8 00 00 ff 02 02 01 fe',
      '05 0f 01 00 03 a8 00 00 ff 02 02 01 ae',
      '05 0f 01 00 03 f8 00 00 ff 02 02 01 fe',
    ]);
    expect(await drv.readPower()).toMatchObject({ sleepTimerSec: 60, deepSleepSec: 900 });
    expect(await drv.readDebounce()).toBe(4);
  });

  it('leaves sleep and key response alone when the mouse does not report them', async () => {
    const { drv, writes } = seRig(null);
    expect((await drv.setDebounce(8)).ok).toBe(false);
    expect((await drv.setPower({ sleepTimerSec: 60, deepSleepSec: 600 })).ok).toBe(false);
    expect(writes()).toEqual([]);
    // What it shows until then: the vendor software's factory settings (end.reset, screens/164).
    expect((await drv.readDpiStages()).map((s) => s.dpi)).toEqual([
      800, 1600, 2400, 3200, 5000, 22000,
    ]);
  });

  // btn.b4.* and media.*: slot 6 (button 4, the front one) each time, slot 7 at Backward.
  it.each([
    ['Middle click', { actionKey: 'button', action: 1, param: 0x0400 }, '04 00 00', '00 3c'],
    ['Ctrl + C', { actionKey: 'combo', action: 5, combo: [0xe0, 0x06] }, '11 01 06', '00 50'],
    ['key A', { actionKey: 'combo', action: 5, combo: [0x04] }, '11 00 04', '00 4d'],
    ['Volume up', { actionKey: 'multimedia', action: 4, multimedia: 0xe9 }, '1b 00 00', '00 53'],
    ['Volume down', { actionKey: 'multimedia', action: 4, multimedia: 0xea }, '1c 00 00', '00 54'],
    ['Play / Pause', { actionKey: 'multimedia', action: 4, multimedia: 0xcd }, '18 00 00', '00 50'],
    ['Next track', { actionKey: 'multimedia', action: 4, multimedia: 0xb5 }, '17 00 00', '00 4f'],
    ['Previous', { actionKey: 'multimedia', action: 4, multimedia: 0xb6 }, '16 00 00', '00 4e'],
    ['Stop', { actionKey: 'multimedia', action: 4, multimedia: 0xb7 }, '19 00 00', '00 51'],
    ['Mute', { actionKey: 'multimedia', action: 4, multimedia: 0xe2 }, '1a 00 00', '00 52'],
    ['Player', { actionKey: 'multimedia', action: 4, multimedia: 0x183 }, '15 00 00', '00 4d'],
    ['Email', { actionKey: 'multimedia', action: 4, multimedia: 0x18a }, '1e 00 00', '00 56'],
    ['Calculator', { actionKey: 'multimedia', action: 4, multimedia: 0x192 }, '1d 00 00', '00 55'],
    ['My Computer', { actionKey: 'multimedia', action: 4, multimedia: 0x194 }, '23 00 00', '00 5b'],
    ['Home', { actionKey: 'multimedia', action: 4, multimedia: 0x223 }, '25 00 00', '00 5d'],
    ['Search', { actionKey: 'multimedia', action: 4, multimedia: 0x221 }, '26 00 00', '00 5e'],
    ['Back page', { actionKey: 'multimedia', action: 4, multimedia: 0x224 }, '21 00 00', '00 59'],
    ['Next page', { actionKey: 'multimedia', action: 4, multimedia: 0x225 }, '20 00 00', '00 58'],
    ['Stop page', { actionKey: 'multimedia', action: 4, multimedia: 0x226 }, '22 00 00', '00 5a'],
    ['Refresh', { actionKey: 'multimedia', action: 4, multimedia: 0x227 }, '24 00 00', '00 5c'],
    ['Favorites', { actionKey: 'multimedia', action: 4, multimedia: 0x22a }, '11 03 12', '00 5e'],
    ['DPI up', { actionKey: 'dpiSwitch', action: 2, param: 0x0200 }, '0e 00 00', '00 46'],
    ['DPI down', { actionKey: 'dpiSwitch', action: 2, param: 0x0300 }, '0f 00 00', '00 47'],
    ['Scroll up', { actionKey: 'scrollUD', action: 3, param: 0x0100 }, '09 00 00', '00 41'],
    ['Fire', { actionKey: 'firepower', action: 7 }, '08 00 00', '00 40'],
    ['Disabled', { actionKey: 'disable', action: 0 }, '01 00 00', '00 39'],
    ['Forward', { actionKey: 'button', action: 1, param: 0x1000 }, '06 00 00', '00 3e'],
  ] as [string, ButtonMapping, string, string][])(
    'sends button 4 as %s, as recorded',
    async (_name, m, slot6, sum) => {
      const { drv, writes } = seRig(withButtons('11 00 05'));
      // The block holds key B on slot 6 first, so each change shows.
      await drv.setButtonMapping(3, m);
      expect(writes()).toEqual([btn(slot6, '05 00 00', sum)]);
    },
  );

  it('sends button 5 and the middle button as recorded (btn.b5.key-b, btn.mid.key-c)', async () => {
    const { drv, writes } = seRig();
    await drv.setButtonMapping(4, { actionKey: 'combo', action: 5, combo: [0x05] });
    await drv.setButtonMapping(4, { actionKey: 'button', action: 1, param: 0x0800 });
    await drv.setButtonMapping(2, { actionKey: 'combo', action: 5, combo: [0x06] });
    expect(writes()).toEqual([
      btn('06 00 00', '11 00 05', '00 4f'),
      btn('06 00 00', '05 00 00', '00 3e'),
      `08 3b 01 02 00 00 03 00 00 11 00 06 01 00 00 01 00 00 0d 00 00 06 00 00 05 00 00 ${BTN_REST} 00 51`,
    ]);
  });

  /** "c down, c up, d down, d up", with no wait between (the vendor's 1 ms each). */
  const keys = (a: number, b: number, repeatCount = 1): Macro => ({
    id: 'lib-1',
    name: 'T2',
    repeatCount,
    steps: [
      { type: 'key', action: 'down', value: a },
      { type: 'key', action: 'up', value: a },
      { type: 'key', action: 'down', value: b },
      { type: 'key', action: 'up', value: b },
    ],
  });
  /** A recorded macro: three feature reports 9 under the button's id. */
  const MACRO = (id: string, repeat: string, events: string, sum: string) => [
    `09 40 ${id} 00 00 00 00 00 ${repeat}${z(20)} 04 ${events}${z(26)}`,
    `09 40 ${id} 01${z(60)}`,
    `09 0c ${id} 02${z(6)} ${sum}${z(52)}`,
  ];

  it('lays out a macro as recorded: 126 bytes, the event count in byte 25', () => {
    const data = encodeX11Macro(keys(0x06, 0x07)) as number[];
    expect(data).toHaveLength(126);
    expect([data[4], data[25], ...data.slice(26, 34)]).toEqual([
      1, 4, 0x01, 0x06, 0x81, 0x06, 0x01, 0x07, 0x81, 0x07,
    ]);
    expect(x11MacroFrames(data, 0x11, false).map(hexOf)).toEqual(
      MACRO('11', '01', '01 06 81 06 01 07 81 07', '01 23'),
    );
    expect(encodeX11Macro({ ...keys(4, 5), steps: [] })).toMatch(/no key/);
  });

  // Issue #8: Shark Deck sent every macro under `11`, button 5's id here, so
  // one given to button 4 (`0d`) never played.
  it('gives buttons 4 and 5 each its own macro, every frame as recorded (macro.assign, .repeat, .second, .clear)', async () => {
    const { drv, writes, macros } = seRig();
    const r = await drv.saveMacro(keys(0x04, 0x05), 3);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
    await drv.saveMacro(keys(0x04, 0x05, 3), 3);
    await drv.saveMacro(keys(0x06, 0x07), 4);
    const first = MACRO('0d', '01', '01 04 81 04 01 05 81 05', '01 1b');
    const again = MACRO('0d', '03', '01 04 81 04 01 05 81 05', '01 1d');
    const second = MACRO('11', '01', '01 06 81 06 01 07 81 07', '01 23');
    expect(writes()).toEqual([
      btn('12 00 0d', '05 00 00', '00 57'),
      ...first,
      btn('12 00 0d', '05 00 00', '00 57'),
      ...again,
      btn('12 00 0d', '12 00 11', '00 75'),
      ...second,
    ]);
    expect(macros).toEqual([first, again, second]);
    const b = await drv.readButtons();
    expect(b[3]).toMatchObject({ actionKey: 'macro', macroSlot: 3 });
    expect(b[4]).toMatchObject({ actionKey: 'macro', macroSlot: 4 });
    expect((await drv.readMacros()).map((m) => [m.id, m.steps[0]!.value])).toEqual([
      ['onboard-3', 0x04],
      ['onboard-4', 0x06],
    ]);
    await drv.deleteMacro('onboard-4');
    await drv.deleteMacro('onboard-3');
    expect(writes().at(-1)).toBe(btn('06 00 00', '05 00 00', '00 3e'));
    expect(await drv.readMacros()).toEqual([]);
  });

  it('sends the same frames on its cable (conn.dpi.*, conn.poll.*)', async () => {
    // Report 10 on the cable, after the vendor's reset and conn.dpi.back: 800 … 22000, stage 1 on.
    const cableBlocks: BekenBlocks = {
      poll: [0x01],
      dpi: [...bytes(`00 01 3f 20 20 12 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01 ${RGB}`)],
      power: [...bytes('00 03 a8 00 ff 00 01 04')],
      buttons: BEFORE.buttons,
    };
    const { drv, writes } = seRig(cableBlocks, { cable: true });
    expect((await drv.readDpiStages()).map((s) => s.dpi)).toEqual([
      800, 1600, 2400, 3200, 5000, 22000,
    ]);
    // "Sleep level 1: 0.5 min", "sleep: 10 min", key response 8 ms (screens/164).
    expect(await drv.readPower()).toMatchObject({ sleepTimerSec: 30, deepSleepSec: 600 });
    expect(await drv.readDebounce()).toBe(8);
    await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, 1600));
    await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, 800));
    await drv.setPollRate(500);
    await drv.setPollRate(1000);
    const stages = (s1: string) =>
      `00 01 3f 20 20 ${s1} 25 38 4b 75 81 01 01 00 00 00 00 00 01 00 00 01`;
    expect(writes()).toEqual([
      dpi(stages('25'), '0f 7c'),
      dpi(stages('12'), '0f 69'),
      '06 09 01 02 fd 00 00 00 00',
      '06 09 01 01 fe 00 00 00 00',
    ]);
  });

  it('reads the battery and the DPI stage from its announcements', async () => {
    const { drv } = seRig(BEFORE, { events: ['03 07 40 01 64', '03 07 10 03 00'] });
    expect(await drv.getBattery()).toMatchObject({ level: 100, charging: false });
    expect(await drv.readLiveState()).toMatchObject({ activeDpiStage: 2 });
    const cable = seRig(BEFORE, { cable: true, events: ['03 07 40 03 64'] });
    expect(await cable.drv.getBattery()).toMatchObject({ level: null, charging: true });
  });

  it('codes DPI with the X11 table, up to 24000', () => {
    const top = { raw: 0x8d, high: true, flagA: true, flagB: true };
    expect(encodeBekenTableDpi(24000, X11_SE_DPI)).toEqual(top);
    expect(encodeBekenTableDpi(22000, X11_SE_DPI)).toEqual({ ...top, raw: 0x81 });
    expect(encodeBekenTableDpi(30000, X11_SE_DPI)).toEqual(top);
    expect(decodeBekenTableDpi({ ...top, raw: 0x81 }, X11_SE_DPI)).toBe(22000);
    expect(decodeBekenTableDpi(top, X11_SE_DPI)).toBe(24000);
    // Every value shows as one that encodes to the same bytes, at most one step away.
    for (let v = 50; v <= 24000; v += 50) {
      const e = encodeBekenTableDpi(v, X11_SE_DPI);
      const shown = decodeBekenTableDpi(e, X11_SE_DPI);
      expect(encodeBekenTableDpi(shown, X11_SE_DPI)).toEqual(e);
      expect(Math.abs(shown - v)).toBeLessThanOrEqual(150);
    }
  });

  it('has no light to back up', () => {
    const { drv } = seRig();
    expect(drv.backupPolicy().unreadable).not.toContain('mouseLighting');
  });
});

/**
 * The X8 SE through the shared receiver (1D57:FA60, model byte 0x02), from its
 * owner's recording of the vendor software (2026-12-18, issue #10). Every
 * expected frame is a recorded one, the step it comes from named.
 */
describe('BekenX8SeMouse, against the X8 SE recording', () => {
  const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02';
  const REST = `${'01 00 00 '.repeat(9)}0a 00 00 09 00 00`;
  /**
   * Report 10 as the mouse answered at start.open: its owner's profile — 50,
   * 450, 2400, 3200, 8000, 25000 on stage 3, 125 Hz, angle snapping and ripple
   * control on, sleep 6.5 min, deep sleep 16, key response 4 ms, button 4 a
   * macro, button 5 F12 (screens/010).
   */
  const AT_START =
    `0a 80 01 08 f7 01 01 3f 00 20 01 0a 38 4b bc c7 01 01${z(8)} 03 ${RGB} 00 ac 0f ` +
    '00 13 08 00 ff 00 0d 02 29 01 ' +
    `02 00 00 03 00 00 04 00 00 0d 00 00 11 00 45 12 00 11 3c 00 00 ${REST} e7` +
    z(8);
  const START = parseX11Settings(bytes(AT_START)) as BekenBlocks;
  /** The DPI block's first 22 bytes in a recorded frame, stage 1 as given. */
  const head = (
    s1: string,
    { high1 = '00', d4 = '20', d0 = '01', d1 = '01', active = '03' } = {},
  ) => `${d0} ${d1} 3f 00 ${d4} ${s1} 0a 38 4b bc c7 01 01 ${high1}${z(7)} ${active}`;
  const dpi = (h: string, sum: string) => `04 38 01 ${h} ${RGB} ${sum}`;
  /** After dpi.s1.back: stage 1 at 450. */
  const AT_450: BekenBlocks = { ...START, dpi: [...bytes(`${head('0a')} ${RGB}`)] };
  const btn = (slot4: string, slot5: string, sum: string, slot2 = '04 00 00') =>
    `08 3b 01 02 00 00 03 00 00 ${slot2} 0d 00 00 ${slot4} ${slot5} 3c 00 00 ${REST} ${sum}`;
  const withButtons = (slot4: string, slot5: string): BekenBlocks => {
    const b = [...START.buttons];
    b.splice(12, 6, ...bytes(`${slot4} ${slot5}`));
    return { ...START, buttons: b };
  };

  /** The X8 SE, through the receiver or on its cable; null: one that answers no read. */
  function x8Rig(
    blocks: BekenBlocks | null = START,
    { cable = false, ...opts }: Partial<BekenMouseOptions> & { cable?: boolean } = {},
  ) {
    const mouse = bekenMouse({
      model: 0x02,
      release: 0x1108,
      blocks,
      answer: (id, now) => (id === 0x0a ? report10(now as BekenBlocks) : null),
      ...opts,
    });
    const descriptor = cable ? bekenDescriptorFor(0x2120)! : bekenReceiverDescriptor(0x02);
    return { drv: hurried(new BekenX8SeMouse({ descriptor, ...mouse.ctx })), ...mouse };
  }

  it('is the X8 SE behind the shared receiver (model byte 0x02), and on its cable (2120)', () => {
    const rx = bekenReceiverDescriptor(0x02);
    const cable = bekenDescriptorFor(0x2120)!;
    for (const d of [rx, cable]) {
      expect(d).toMatchObject({
        model: 'attack-shark-x8-se',
        displayName: 'Attack Shark X8 SE',
        driver: 'beken-x8-se-mouse',
        usagePage: 0x000b,
        usage: 0x0000,
        transport: 'feature-report',
        events: { usagePage: 0x000a, usage: 0x0000 },
        artKey: 'attack-shark-x8',
      });
      expect(d.spec.dpi).toMatchObject({ min: 50, max: 25000, stages: 6 });
      expect(d.spec.pollRates).toEqual([125, 250, 500, 1000]);
      expect(d.spec.buttons).toBe(5);
      // No lighting page in the vendor software.
      expect(d.capabilities).not.toContain('mouseLighting');
    }
    expect([rx.pid, rx.connection, rx.provenance]).toEqual([0xfa60, '2.4g', 'ported-from-vendor']);
    // Its cable is the vendor software's PID for it: not in the recording.
    expect([cable.pid, cable.connection, cable.provenance]).toEqual([
      0x2120,
      undefined,
      'inferred',
    ]);
    expect(bekenMouseRoster().filter((d) => d.model === 'attack-shark-x8-se')).toHaveLength(2);
  });

  it('reads every block out of report 10 (start.open, screens/010)', async () => {
    expect(hexOf(report10(START))).toBe(hexOf(bytes(AT_START)));
    const { drv, writes } = x8Rig();
    expect((await drv.readDpiStages()).map((s) => s.dpi)).toEqual([
      50, 450, 2400, 3200, 8000, 25000,
    ]);
    expect(await drv.readActiveDpiStage()).toBe(2);
    expect(await drv.readPollRate()).toBe(125);
    expect(await drv.readDebounce()).toBe(4);
    expect(await drv.readPower()).toMatchObject({ sleepTimerSec: 390, deepSleepSec: 960 });
    expect(await drv.readSensor()).toEqual({ angleSnapping: true, rippleControl: true });
    const b = await drv.readButtons();
    expect(b[3]).toMatchObject({ actionKey: 'macro', macroSlot: 3 }); // 4: "Macro--prop climb"
    expect(b[4]).toMatchObject({ actionKey: 'combo', combo: [0x45] }); // 5: F12
    expect(Object.keys(b)).toHaveLength(5);
    expect(writes()).toEqual([]);
  });

  it.each([
    [400, dpi(head('09'), '0f b4')],
    [3200, dpi(head('4b'), '0f f6')],
    [100, dpi(head('02'), '0f ad')],
    [50, dpi(head('01'), '0f ac')],
    [1000, dpi(head('17'), '0f c2')],
    [12000, dpi(head('8d', { high1: '01' }), '10 39')],
    // Stage 1's bit in the second flag byte alone, stage 6's already there.
    [25000, dpi(head('c7', { d4: '21' }), '10 73')],
    [450, dpi(head('0a'), '0f b5')],
  ])('sends stage 1 at %i DPI as recorded (dpi.s1.*)', async (value, recorded) => {
    const { drv, writes } = x8Rig();
    const r = await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, value));
    expect(writes()).toEqual([recorded]);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
    expect((await drv.readDpiStages())[0]!.dpi).toBe(value);
  });

  it('sends stage 2, the active stage and both switches as recorded', async () => {
    const s2 = (code: string) => `01 01 3f 00 20 0a ${code} 38 4b bc c7 01 01${z(8)} 03`;
    const a = x8Rig(AT_450);
    await a.drv.setDpiStages(withStage(await a.drv.readDpiStages(), 1, 1200));
    await a.drv.setDpiStages(withStage(await a.drv.readDpiStages(), 1, 2400));
    await a.drv.setDpiStages(withStage(await a.drv.readDpiStages(), 1, 450));
    await a.drv.setActiveDpiStage(1);
    await a.drv.setActiveDpiStage(2);
    expect(a.writes()).toEqual([
      dpi(s2('1c'), '0f c7'), // dpi.s2.1200
      dpi(s2('38'), '0f e3'), // dpi.s2.2400
      dpi(s2('0a'), '0f b5'), // dpi.s2.back
      dpi(head('0a', { active: '02' }), '0f b4'), // dpi.active.2
      dpi(head('0a'), '0f b5'), // dpi.active.1: its owner went back to stage 3
    ]);
    const b = x8Rig(AT_450);
    await b.drv.setSensor({ angleSnapping: false });
    await b.drv.setSensor({ angleSnapping: true });
    await b.drv.setSensor({ rippleControl: false });
    await b.drv.setSensor({ rippleControl: true });
    expect(b.writes()).toEqual([
      dpi(head('0a', { d0: '00' }), '0f b4'), // angle.on, its first click
      dpi(head('0a'), '0f b5'),
      dpi(head('0a', { d1: '00' }), '0f b4'), // ripple.off
      dpi(head('0a'), '0f b5'), // ripple.on
    ]);
  });

  it('sends polling as 1000 ÷ the rate (poll.*)', async () => {
    const { drv, writes } = x8Rig();
    for (const hz of [250, 125, 500, 1000]) await drv.setPollRate(hz);
    expect(writes()).toEqual([
      '06 09 01 04 fb 00 00 00 00',
      '06 09 01 08 f7 00 00 00 00',
      '06 09 01 02 fd 00 00 00 00',
      '06 09 01 01 fe 00 00 00 00',
    ]);
  });

  it('sends key response and both sleeps as recorded (debounce.*, sleep.*, deep.*)', async () => {
    const at5min: BekenBlocks = { ...START, power: [...bytes('00 13 08 00 ff 00 0a 02')] };
    const { drv, writes } = x8Rig(at5min);
    await drv.setDebounce(50);
    await drv.setDebounce(4);
    for (const sec of [30, 1800, 600, 360]) {
      await drv.setPower({ sleepTimerSec: sec, deepSleepSec: 960 });
    }
    for (const min of [1, 60, 19]) {
      await drv.setPower({ sleepTimerSec: 360, deepSleepSec: min * 60 });
    }
    expect(writes()).toEqual([
      '05 0f 01 00 13 08 00 ff 00 0a 19 01 3d', // debounce.max
      '05 0f 01 00 13 08 00 ff 00 0a 02 01 26', // debounce.4
      '05 0f 01 00 13 08 00 ff 00 01 02 01 1d', // sleep.min
      '05 0f 01 00 13 08 00 ff 00 3c 02 01 58', // sleep.max
      '05 0f 01 00 13 08 00 ff 00 14 02 01 30', // sleep.10
      '05 0f 01 00 13 08 00 ff 00 0c 02 01 28', // sleep.back
      '05 0f 01 00 03 18 00 ff 00 0c 02 01 28', // deep.min
      '05 0f 01 00 33 c8 00 ff 00 0c 02 02 08', // deep.max
      '05 0f 01 00 13 38 00 ff 00 0c 02 01 58', // deep.back
    ]);
  });

  // btn.b4.*: slot 5 (button 4, the front one) each time; its owner's first
  // "key A" went to slot 4, which then holds it.
  it.each([
    ['key A', { actionKey: 'combo', action: 5, combo: [0x04] }, '11 00 04', '00 98'],
    ['Ctrl + C', { actionKey: 'combo', action: 5, combo: [0xe0, 0x06] }, '11 01 06', '00 9b'],
    ['Volume up', { actionKey: 'multimedia', action: 4, multimedia: 0xe9 }, '1b 00 00', '00 9e'],
    ['Volume down', { actionKey: 'multimedia', action: 4, multimedia: 0xea }, '1c 00 00', '00 9f'],
    ['Play / Pause', { actionKey: 'multimedia', action: 4, multimedia: 0xcd }, '18 00 00', '00 9b'],
    ['Next track', { actionKey: 'multimedia', action: 4, multimedia: 0xb5 }, '17 00 00', '00 9a'],
    ['DPI cycle', { actionKey: 'dpiSwitch', action: 2, param: 0x0100 }, '0d 00 00', '00 90'],
    ['DPI down', { actionKey: 'dpiSwitch', action: 2, param: 0x0300 }, '0f 00 00', '00 92'],
    ['Scroll up', { actionKey: 'scrollUD', action: 3, param: 0x0100 }, '09 00 00', '00 8c'],
    ['Fire', { actionKey: 'firepower', action: 7 }, '08 00 00', '00 8b'],
    ['Disabled', { actionKey: 'disable', action: 0 }, '01 00 00', '00 84'],
    ['its macro', { actionKey: 'macro', action: 6, macroSlot: 3 }, '12 00 11', '00 a6'],
  ] as [string, ButtonMapping, string, string][])(
    'sends button 4 as %s, as recorded',
    async (_name, m, slot5, sum) => {
      const { drv, writes } = x8Rig(withButtons('11 00 04', '04 00 00'));
      await drv.setButtonMapping(3, m);
      expect(writes()).toEqual([btn('11 00 04', slot5, sum)]);
    },
  );

  it('sends button 4 as middle click, button 5 and the middle button as recorded', async () => {
    const a = x8Rig();
    await a.drv.setButtonMapping(3, { actionKey: 'button', action: 1, param: 0x0400 });
    expect(a.writes()).toEqual([btn('11 00 45', '04 00 00', '00 c8')]); // btn.b4.middle
    const b = x8Rig(withButtons('11 00 04', '12 00 11'));
    await b.drv.setButtonMapping(4, { actionKey: 'combo', action: 5, combo: [0x05] });
    await b.drv.setButtonMapping(4, { actionKey: 'button', action: 1, param: 0x0800 });
    await b.drv.setButtonMapping(2, { actionKey: 'combo', action: 5, combo: [0x06] });
    await b.drv.setButtonMapping(2, { actionKey: 'button', action: 1, param: 0x0400 });
    expect(b.writes()).toEqual([
      btn('11 00 05', '12 00 11', '00 a7'), // btn.b5.key-b
      btn('05 00 00', '12 00 11', '00 96'), // btn.b5.default
      btn('05 00 00', '12 00 11', '00 a9', '11 00 06'), // btn.mid.key-c
      btn('05 00 00', '12 00 11', '00 96'), // btn.mid.default
    ]);
  });

  it.each([
    ['Previous track', 0xb6, '16 00 00', '00 89'],
    ['Stop', 0xb7, '19 00 00', '00 8c'],
    ['Mute', 0xe2, '1a 00 00', '00 8d'],
    ['Media player', 0x183, '15 00 00', '00 88'],
    ['Email', 0x18a, '1e 00 00', '00 91'],
    ['Calculator', 0x192, '1d 00 00', '00 90'],
    ['My Computer', 0x194, '23 00 00', '00 96'],
    ['Home page', 0x223, '25 00 00', '00 98'],
    ['Search', 0x221, '26 00 00', '00 99'],
    ['Previous page', 0x224, '21 00 00', '00 94'],
    ['Next page', 0x225, '20 00 00', '00 93'],
    ['Stop page', 0x226, '22 00 00', '00 95'],
    ['Refresh page', 0x227, '24 00 00', '00 97'],
    ['Favorites', 0x22a, '11 03 12', '00 99'],
  ] as [string, number, string, string][])(
    'sends button 4 as %s, as recorded (media.*)',
    async (_name, usage, slot5, sum) => {
      const { drv, writes } = x8Rig(withButtons('05 00 00', '06 00 00'));
      await drv.setButtonMapping(3, { actionKey: 'multimedia', action: 4, multimedia: usage });
      expect(writes()).toEqual([btn('05 00 00', slot5, sum)]);
    },
  );

  /** "a down, a up, b down, b up", 10 ms after each but the last (its vendor's T1, `0a`: 1 ms steps). */
  const t1 = (repeatCount = 1): Macro => ({
    id: 'lib-1',
    name: 'T1',
    repeatCount,
    steps: [
      { type: 'key', action: 'down', value: 0x04 },
      { type: 'delay', ms: 10 },
      { type: 'key', action: 'up', value: 0x04 },
      { type: 'delay', ms: 10 },
      { type: 'key', action: 'down', value: 0x05 },
      { type: 'delay', ms: 10 },
      { type: 'key', action: 'up', value: 0x05 },
    ],
  });

  /** A recorded macro of four events: three feature reports 9 under the button's id. */
  const MACRO = (id: string, a: string, b: string, sum: string) => [
    `09 40 ${id} 00 00 00 00 00 01${z(20)} 04 0a ${a} 8a ${a} 0a ${b} 81 ${b}${z(26)}`,
    `09 40 ${id} 01${z(60)}`,
    `09 0c ${id} 02${z(6)} ${sum}${z(52)}`,
  ];

  it('gives buttons 5 and 4 each its own macro as recorded (macro.make, macro.assign, macro.second)', async () => {
    const { drv, writes } = x8Rig(withButtons('05 00 00', '06 00 00'));
    const r = await drv.saveMacro(t1(), 4);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
    await drv.saveMacro(t1(), 3);
    const cd = t1().steps.map((s) => (s.type === 'key' ? { ...s, value: Number(s.value) + 2 } : s));
    await drv.saveMacro({ ...t1(), name: 'T2', steps: cd }, 4);
    expect(writes()).toEqual([
      btn('12 00 0d', '06 00 00', '00 93'),
      ...MACRO('0d', '04', '05', '01 36'),
      btn('12 00 0d', '12 00 11', '00 b0'),
      ...MACRO('11', '04', '05', '01 36'),
      btn('12 00 0d', '12 00 11', '00 b0'),
      ...MACRO('0d', '06', '07', '01 3e'),
    ]);
    expect((await drv.readMacros()).map((m) => [m.id, m.name])).toEqual([
      ['onboard-3', 'T1'],
      ['onboard-4', 'T2'],
    ]);
  });

  it('sends a macro’s reports all again when the mouse says nothing, as recorded (macro.make)', async () => {
    // The second report of the first upload lost: no answer to it.
    const { drv, writes, macros } = x8Rig(withButtons('05 00 00', '06 00 00'), {
      miss: (n) => n === 2,
    });
    const r = await drv.saveMacro(t1(), 4);
    const upload = MACRO('0d', '04', '05', '01 36');
    expect(writes()).toEqual([btn('12 00 0d', '06 00 00', '00 93'), ...upload, ...upload]);
    expect(macros).toEqual([upload]);
    expect(r).toMatchObject({ ok: true, verified: 'match' });
  });

  it('sends the vendor reset’s blocks as its factory settings (end.reset)', async () => {
    // Nothing reported: what it shows is the vendor's reset, and only DPI and
    // buttons go out (the power block needs the mouse's own).
    const { drv, writes } = x8Rig(null);
    expect((await drv.readDpiStages()).map((s) => s.dpi)).toEqual([
      800, 1600, 2400, 3200, 8000, 25000,
    ]);
    expect(await drv.readActiveDpiStage()).toBe(1);
    expect((await drv.setDebounce(8)).ok).toBe(false);
    await drv.setActiveDpiStage(1);
    expect(writes()).toEqual([
      dpi('00 01 3f 00 20 12 25 38 4b bc c7 00 00' + z(8) + ' 02', '0f d4'),
    ]);
  });

  it('reads the battery in percent and the DPI stage from its announcements', async () => {
    const { drv } = x8Rig(START, { events: ['03 02 40 01 10', '03 02 10 05 00'] });
    expect(await drv.getBattery()).toMatchObject({ level: 16, charging: false });
    expect(await drv.readLiveState()).toMatchObject({ activeDpiStage: 4 });
  });

  it('sends the same frames on its cable (inferred: conn.dpi.*, conn.poll.* went through the receiver again)', async () => {
    // The blocks then: stage 2 at 1600 since the button reset, stage 1 at 50.
    const conn = (s1: string) => `01 01 3f 00 20 ${s1} 25 38 4b bc c7 01 01${z(8)} 03`;
    const atConn: BekenBlocks = { ...START, dpi: [...bytes(`${conn('01')} ${RGB}`)] };
    const { drv, writes } = x8Rig(atConn, { cable: true });
    await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, 1600));
    await drv.setDpiStages(withStage(await drv.readDpiStages(), 0, 50));
    await drv.setPollRate(500);
    await drv.setPollRate(125);
    expect(writes()).toEqual([
      dpi(conn('25'), '0f eb'),
      dpi(conn('01'), '0f c7'),
      '06 09 01 02 fd 00 00 00 00',
      '06 09 01 08 f7 00 00 00 00',
    ]);
  });

  it('has no light to back up', () => {
    const { drv } = x8Rig();
    expect(drv.backupPolicy().unreadable).not.toContain('mouseLighting');
  });
});
