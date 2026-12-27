import { describe, expect, it, vi } from 'vitest';
import { asKeyboardStores } from '@shared/keyboard-macro';
import type { LightingSettings, PerKeyColor } from '@shared/types/lighting';
import type { Macro, MacroStep } from '@shared/types/macros';
import { bytes, hexOf } from '../../../../test/lib/bekenMouse';

vi.mock('node-hid', () => ({
  default: { devicesAsync: async () => [], HIDAsync: { open: vi.fn() } },
}));

const {
  SHINETEK_NEVER,
  ShinetekKeyboard,
  parseShinetekStatus,
  shinetekFrame,
  shinetekMacroEvents,
  shinetekWait,
} = await import('./shinetek-keyboard');
const { X98_FN_FIXED, X98_LAYOUT, x98Cable, x98Receiver } =
  await import('../catalog/shinetek-keyboards');

/**
 * The X98 against its owner's recording of the official software (issue #11,
 * 2026-12-27): every frame marked "recorded" is from it, byte for byte. The
 * rest — macros, combinations, key response, the media keys but Volume + — is
 * the chip maker's own web driver's (`inferred` on an X98).
 */

/** A report as the software sent it, after `aa 55 cc 33`, zero padded. */
const sent = (hex: string) => {
  const b = bytes(`aa 55 cc 33 ${hex}`);
  return hexOf([0x00, ...b, ...new Array(64 - b.length).fill(0)]);
};

/** A keyboard answering its status, and keeping what it is sent. */
function rig({
  status = '0e 4f 01' as string | null,
  descriptor = x98Receiver(false),
  release = 0x0006,
} = {}) {
  const store = new Map<string, unknown>();
  const out: string[] = [];
  const waiting: Uint8Array[] = [];
  const box = { status };
  const io = {
    write: async (f: Uint8Array) => {
      expect(f).toHaveLength(65);
      if (f[5] !== 0x0e) return void out.push(hexOf(f));
      if (box.status) waiting.push(bytes(sent(box.status)).slice(1));
    },
    readInput: async () => waiting.shift() ?? null,
  };
  const channel = {
    descriptorRelease: release,
    transaction: async <T>(fn: (x: typeof io) => Promise<T>) => fn(io),
  };
  const make = () => {
    const drv = new ShinetekKeyboard({
      descriptor,
      channel: channel as never,
      onWarning: () => undefined,
      state: {
        get: async (k) => structuredClone(store.get(k)),
        set: async (k, v) => void store.set(k, structuredClone(v)),
      },
    });
    (drv as unknown as { gaps: object }).gaps = { part: 0, macro: 0, key: 0, reset: 0 };
    return drv;
  };
  return {
    drv: make(),
    /** Shark Deck started again: the same store, nothing in memory. */
    again: make,
    box,
    waiting,
    /** What went out since the last look, status requests aside. */
    took: () => out.splice(0),
  };
}

const slotOf = (code: number) => X98_LAYOUT.find((k) => k.code === code)!.slot!;
const light = (over: Partial<LightingSettings>): LightingSettings => ({
  zone: 'keyboard',
  effect: 'Wave',
  brightness: 100,
  speed: 75,
  color: [255, 0, 0],
  enabled: true,
  dazzle: true,
  option: 0,
  ...over,
});

describe('the X98 layout, from the official software', () => {
  it('has its 102 keys, each on a light of its own', () => {
    expect(X98_LAYOUT).toHaveLength(102);
    const slots = X98_LAYOUT.map((k) => k.slot!).sort((a, b) => a - b);
    // Recorded: "select all" lit every light from 0 to 103 but these two.
    const lit = Array.from({ length: 104 }, (_, i) => i).filter((i) => i !== 42 && i !== 96);
    expect(slots).toEqual(lit);
    const codes = X98_LAYOUT.map((k) => k.code).filter((c) => c !== null);
    expect(new Set(codes).size).toBe(101);
    expect(new Set(X98_LAYOUT.map((k) => `${k.row}:${k.col}`)).size).toBe(102);
  });

  it('puts the keys the owner lit where the recording lit them', () => {
    expect([slotOf(0x29), slotOf(0x2c)]).toEqual([15, 94]); // Esc, Space
    // W A S D and the arrows, white in the software's own starting picture.
    expect([0x1a, 0x04, 0x16, 0x07].map(slotOf)).toEqual([55, 59, 60, 61]);
    expect([0x52, 0x50, 0x51, 0x4f].map(slotOf)).toEqual([78, 99, 100, 101]);
  });

  it('draws no key over another', () => {
    const over = X98_LAYOUT.flatMap((a, i) =>
      X98_LAYOUT.slice(i + 1).filter(
        (b) =>
          a.x < b.x + (b.w ?? 1) &&
          b.x < a.x + (a.w ?? 1) &&
          a.y < b.y + (b.h ?? 0.87) &&
          b.y < a.y + (a.h ?? 0.87),
      ),
    );
    expect(over).toEqual([]);
  });
});

describe('the status, the one thing it answers', () => {
  it('reads the recorded answers: the receiver, then the cable', () => {
    expect(parseShinetekStatus(bytes(sent('0e 4f 01')))).toEqual({
      level: 79,
      link: 1,
      charging: false,
      vid: 0,
      pid: 0,
      firmware: 0,
    });
    expect(parseShinetekStatus(bytes(sent('0e 60 03')).slice(1))).toMatchObject({
      level: 96,
      link: 3,
    });
    expect(parseShinetekStatus(bytes(sent('12 00 00')))).toBeNull();
  });

  it('is asked afresh: a report sent unasked before is not the answer', async () => {
    const { drv, waiting } = rig({ status: '0e 32 01' });
    waiting.push(bytes(sent('0e 05 00')).slice(1), bytes(sent('0e 05 00')).slice(1));
    expect(await drv.ping()).toBe(true);
    expect(await drv.getBattery()).toEqual({ level: 50, charging: false });
  });

  it('says the battery, charging on the cable, and nothing while the keyboard sleeps', async () => {
    const cable = rig({ status: '0e 60 03', descriptor: x98Cable(), release: 0x0018 });
    expect(await cable.drv.getBattery()).toEqual({ level: 96, charging: true });
    expect(await cable.drv.getFirmware()).toEqual({ device: 'v0.18', receiver: null });
    for (const status of ['0e 00 00', null]) {
      const { drv } = rig({ status });
      expect(await drv.ping()).toBe(false);
      expect(await drv.getBattery()).toEqual({ level: null, charging: false });
    }
  });

  it('refuses a change the keyboard would miss, and does not record it as made', async () => {
    const { drv, box, took } = rig({ status: '0e 00 00' });
    const r = await drv.setKeyRemap('base', slotOf(0x04), '05');
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/wake it/) });
    expect(took()).toEqual([]);
    box.status = '0e 4f 01';
    expect((await drv.readKeyBindings('base'))![slotOf(0x04)]!.code).toBe('04');
  });
});

describe('keys, as recorded', () => {
  it.each([
    ['A to B', 0x04, '05', '04 01 04 05'],
    ['A back', 0x04, '04', '04 01 04 04'],
    ['Caps Lock to Left Ctrl', 0x39, 'e0', '04 01 39 e0'],
    ['Caps Lock back', 0x39, '39', '04 01 39 39'],
    ['F1 to Volume +', 0x3a, '0300e900', '04 01 3a ea'],
    ['F1 back', 0x3a, '3a', '04 01 3a 3a'],
    ['Esc to Y', 0x29, '1c', '04 01 29 1c'],
    ['Win to T', 0xe3, '17', '04 01 e3 17'],
    ['K to H', 0x0e, '0b', '04 01 0e 0b'],
  ])('%s', async (_what, key, action, frame) => {
    const { drv, took } = rig();
    expect(await drv.setKeyRemap('base', slotOf(key), action)).toMatchObject({ ok: true });
    expect(took()).toEqual([sent(frame)]);
  });

  it('shows what it last sent, across a restart too, and the factory keys otherwise', async () => {
    const { drv, again } = rig();
    await drv.setKeyRemap('base', slotOf(0x04), '05');
    await drv.setKeyRemap('fn', slotOf(0x05), '0300cd00');
    const base = (await again().readKeyBindings('base'))!;
    expect(base[slotOf(0x04)]).toMatchObject({ code: '05', provenance: 'device' });
    expect(base[slotOf(0x05)]).toMatchObject({ code: '05', provenance: 'vendor-default' });
    const fn = (await again().readKeyBindings('fn'))!;
    expect(fn[slotOf(0x05)]).toMatchObject({ kind: 'consumer', provenance: 'device' });
    expect(fn[slotOf(0x04)]!.kind).toBe('unused');
    // Given its own key back, it is a factory key again.
    await again().setKeyRemap('base', slotOf(0x04), '04');
    expect((await drv.readKeyBindings('base'))![slotOf(0x04)]!.provenance).toBe('vendor-default');
  });

  it('writes the Fn layer as layer 2, and clears a key of it with its own code', async () => {
    const { drv, took } = rig();
    await drv.setKeyRemap('fn', slotOf(0x04), '05');
    await drv.setKeyRemap('fn', slotOf(0x04), '00');
    expect(took()).toEqual([sent('04 02 04 05'), sent('04 02 04 04')]);
    expect((await drv.readKeyBindings('fn'))![slotOf(0x04)]!.kind).toBe('unused');
  });

  it('refuses what the keyboard cannot do, and sends nothing', async () => {
    const { drv, took } = rig();
    const no = async (layer: 'base' | 'fn', slot: number, action: string) =>
      expect(await drv.setKeyRemap(layer, slot, action), action).toMatchObject({ ok: false });
    await no('base', slotOf(0x04), '00'); // a key turned off
    await no('base', 97, '05'); // the Fn key
    await no('base', 42, '05'); // no key there
    await no('base', slotOf(0x04), '0d080000'); // another line's lighting function
    await no('base', slotOf(0x04), '03006f00'); // screen brightness: not in its list
    await no('base', slotOf(0x04), '09000300'); // a macro there is not
    for (const slot of X98_FN_FIXED) await no('fn', slot, '05');
    const fn = (await drv.readKeyBindings('fn'))!;
    for (const slot of X98_FN_FIXED) expect(fn[slot]!.locked, `slot ${slot}`).toBe(true);
    expect(took()).toEqual([]);
  });

  it('writes several keys on one key as the chip maker does: held, pressed, let go', async () => {
    const { drv, took } = rig();
    // Ctrl + C on F5: one round of four events, 10 ms apart.
    await drv.setKeyRemap('base', slotOf(0x3e), '00e00600');
    expect(took()).toEqual([
      sent('00 01 3e 01 04 e0 01 06 01 06 81 e0 81'),
      sent('01'),
      sent('02'),
    ]);
  });
});

describe('lighting, as recorded', () => {
  it.each([
    ['its starting effect', light({}), '07 00 04 03 00 07'],
    ['dots', light({ effect: 'Starry Dots' }), '07 01 04 03 00 07'],
    ['kaleidoscope', light({ effect: 'Kaleidoscope' }), '07 05 04 03 00 07'],
    ['static', light({ effect: 'Always On' }), '07 06 04 03 00 07'],
    [
      'static in blue',
      light({ effect: 'Always On', dazzle: false, color: [0, 0, 255] }),
      '07 06 04 03 00 02',
    ],
    [
      'static in yellow',
      light({ effect: 'Always On', dazzle: false, color: [255, 255, 0] }),
      '07 06 04 03 00 03',
    ],
    [
      'dim',
      light({ effect: 'Always On', dazzle: false, color: [255, 255, 0], brightness: 25 }),
      '07 06 01 03 00 03',
    ],
    [
      'half',
      light({ effect: 'Always On', dazzle: false, color: [255, 255, 0], brightness: 50 }),
      '07 06 02 03 00 03',
    ],
    ['breathing, slowest', light({ effect: 'Breath', speed: 0 }), '07 07 04 00 00 07'],
    ['breathing, fastest', light({ effect: 'Breath', speed: 100 }), '07 07 04 04 00 07'],
    ['effect 18', light({ effect: 'Sine Wave' }), '07 11 04 03 00 07'],
  ])('%s', async (_what, l, frame) => {
    const { drv, took, again } = rig();
    expect(await drv.setLighting(l)).toMatchObject({ ok: true });
    expect(took()).toEqual([sent(frame)]);
    expect((await again().readLighting())[0]).toMatchObject({
      effect: l.effect,
      brightness: l.brightness,
    });
  });

  it('turns the light off on the effect it shows, as the owner’s software did', async () => {
    const { drv, took } = rig();
    await drv.setLighting(light({ effect: 'Sine Wave' }));
    await drv.setLighting(light({ effect: 'Off', enabled: false }));
    expect(took()).toEqual([sent('07 11 04 03 00 07'), sent('07 11 00 03 00 07')]);
    expect((await drv.readLighting())[0]!.effect).toBe('Off');
  });

  it('sends the nearest of its seven colours, and says which', async () => {
    const { drv, took } = rig();
    await drv.setLighting(light({ dazzle: false, color: [230, 20, 40] }));
    expect(took()).toEqual([sent('07 00 04 03 00 00')]);
    expect((await drv.readLighting())[0]!.color).toEqual([255, 0, 0]);
  });

  it('writes a picture as recorded: Esc in red alone, then every key', async () => {
    const { drv, took, again } = rig();
    const start = sent('07 17 04 03 00 07');
    const row = (n: number, cells: Record<number, string>) => {
      const data = Array.from({ length: 18 }, (_, i) => cells[n * 18 + i] ?? '00 00 00').join(' ');
      return sent(`${(0xf6 + n).toString(16)} ${data}`);
    };
    const picture = (cells: Record<number, string>) => [
      start,
      sent('0b'),
      ...[0, 1, 2, 3, 4, 5].map((n) => row(n, cells)),
      sent('0a'),
    ];
    await drv.setPerKeyLighting([{ index: 15, color: [255, 0, 0] }], { brightness: 100 });
    expect(took()).toEqual(picture({ 15: 'ff 00 00' }));
    const all: PerKeyColor[] = X98_LAYOUT.map((k) => ({ index: k.slot!, color: [0, 255, 0] }));
    await drv.setPerKeyLighting(all, { brightness: 100 });
    expect(took()).toEqual(
      picture(Object.fromEntries(X98_LAYOUT.map((k) => [k.slot!, '00 ff 00']))),
    );
    expect(await again().readPerKeyLighting()).toHaveLength(102);
    expect((await again().readLighting())[0]).toMatchObject({ effect: 'Custom (per-key)' });
  });

  it('puts the picture back when the per-key effect is applied again', async () => {
    const { drv, took } = rig();
    await drv.setPerKeyLighting([{ index: 94, color: [0, 0, 255] }], { brightness: 50 });
    const first = took();
    const [custom] = await drv.readLighting();
    await drv.setLighting(light({}));
    took();
    await drv.setLighting(custom!);
    expect(took()).toEqual(first);
  });
});

describe('its other settings', () => {
  it('sets the sleep as recorded', async () => {
    const { drv, took, again } = rig();
    for (const sleepTimerSec of [120, 900, 1800]) await drv.setPower({ sleepTimerSec });
    await drv.setPower({ sleepTimerSec: 0, never: true });
    expect(took()).toEqual(['0c 01', '0c 02', '0c 03', '0c 04'].map(sent));
    expect(await again().readPower()).toEqual({ sleepTimerSec: 0, never: true });
    expect(await drv.setPower({ sleepTimerSec: 300 })).toMatchObject({ ok: false });
    expect(took()).toEqual([]);
  });

  it('switches the Fn key as recorded, and back', async () => {
    const { drv, took, again } = rig();
    expect((await drv.readKeyboardOptions())!.fnMode).toBe('hold');
    await drv.setKeyboardOptions({ fnMode: 'switch' });
    expect((await again().readKeyboardOptions())!.fnMode).toBe('switch');
    await drv.setKeyboardOptions({ fnMode: 'hold' });
    expect(took()).toEqual([sent('10 01'), sent('10 00')]);
    expect(await drv.setKeyboardOptions({ fnOs: 'mac' })).toMatchObject({ ok: false });
  });

  it('sets the key response by level', async () => {
    const { drv, took } = rig();
    for (const level of [1, 2, 3]) await drv.setDebounce(level);
    expect(took()).toEqual(['0d 01', '0d 02', '0d 03'].map(sent));
    expect(await drv.readDebounce()).toBe(3);
    for (const level of [0, 4, 1.5]) {
      expect(await drv.setDebounce(level)).toMatchObject({ ok: false });
    }
    expect(took()).toEqual([]);
  });

  it('restores the factory settings as recorded, and forgets what it sent', async () => {
    const { drv, took, again } = rig();
    await drv.setKeyRemap('base', slotOf(0x04), '05');
    await drv.setLighting(light({ effect: 'Snake' }));
    await drv.setPower({ sleepTimerSec: 1800 });
    await drv.saveMacro(MACRO, 0);
    took();
    expect(await drv.restoreDefaults()).toMatchObject({ ok: true });
    expect(took()).toEqual([sent('08')]);
    const fresh = again();
    expect((await fresh.readKeyBindings('base'))![slotOf(0x04)]!.code).toBe('04');
    expect((await fresh.readLighting())[0]!.effect).toBe('Wave');
    expect(await fresh.readPower()).toEqual({ sleepTimerSec: 120, never: false });
    expect(await fresh.readMacros()).toEqual([]);
  });
});

const key = (value: string, action: 'down' | 'up'): MacroStep => ({ type: 'key', value, action });
const wait = (ms: number): MacroStep => ({ type: 'delay', ms });
const MACRO: Macro = {
  id: 'lib-1',
  name: 'ab',
  repeatCount: 3,
  steps: [
    key('04', 'down'),
    wait(50),
    key('04', 'up'),
    wait(400),
    key('05', 'down'),
    wait(2000),
    key('05', 'up'),
  ],
};
/** Three times, four events: A down 50 ms, up 400 ms, B down 2 s, up. */
const DATA = '03 04 04 05 04 a8 05 54 05 81';

describe('macros, as the chip maker writes them (inferred on an X98)', () => {
  it.each([
    [false, 0, 0x01],
    [false, 10, 0x01],
    [true, 310, 0x9f],
    [false, 400, 0x28],
    [false, 1550, 0x3f],
    [true, 2000, 0xd4],
    [false, 5000, 0x65],
    [false, 60_000, 0x7f],
  ])('codes a wait after up=%s of %i ms', (up, ms, code) => {
    expect(shinetekWait(up, ms)).toBe(code);
  });

  it('keeps a macro here until a key plays it, then sends it to that key', async () => {
    const { drv, took, again } = rig();
    expect(await drv.saveMacro(MACRO, 2)).toMatchObject({ ok: true });
    expect(took()).toEqual([]);
    expect((await again().readMacros()).map((m) => [m.id, m.repeatCount])).toEqual([
      ['onboard-2', 3],
    ]);
    await drv.setKeyRemap('fn', slotOf(0x3b), '09000200');
    expect(took()).toEqual([sent(`00 02 3b ${DATA}`), sent('01'), sent('02')]);
    expect((await drv.readKeyBindings('fn'))![slotOf(0x3b)]).toMatchObject({ kind: 'macro' });
  });

  it('sends a macro again to every key that plays it, and gives them back when it goes', async () => {
    const { drv, took } = rig();
    await drv.saveMacro(MACRO, 0);
    await drv.setKeyRemap('base', slotOf(0x3a), '09000000');
    await drv.setKeyRemap('fn', slotOf(0x3b), '09000000');
    took();
    await drv.saveMacro({ ...MACRO, repeatCount: 1 }, 0);
    const once = DATA.replace(/^03/, '01');
    expect(took().filter((f) => !/^00 aa 55 cc 33 0[12]/.test(f))).toEqual([
      sent(`00 01 3a ${once}`),
      sent(`00 02 3b ${once}`),
    ]);
    await drv.deleteMacro('onboard-0');
    expect(took()).toEqual([sent('04 01 3a 3a'), sent('04 02 3b 3b')]);
    expect(await drv.readMacros()).toEqual([]);
    expect((await drv.readKeyBindings('base'))![slotOf(0x3a)]!.code).toBe('3a');
  });

  it('fills the second and third report of a long one, and refuses a longer one', () => {
    const tap = (n: number): MacroStep[] =>
      Array.from({ length: n }, () => [key('04', 'down'), key('04', 'up')]).flat();
    expect(shinetekMacroEvents({ steps: tap(30) })).toHaveLength(60);
    expect(shinetekMacroEvents({ steps: tap(31) })).toMatch(/holds 60/);
    expect(shinetekMacroEvents({ steps: [] })).toMatch(/no key/);
    expect(
      shinetekMacroEvents({ steps: [{ type: 'mouse', value: 'left', action: 'down' } as never] }),
    ).toBeTypeOf('string');
  });

  it('holds back exactly the steps its keyboard stores', async () => {
    const { drv } = rig();
    await drv.saveMacro(MACRO, 0);
    expect((await drv.readMacros())[0]!.steps).toEqual(asKeyboardStores(MACRO.steps));
  });
});

describe('what it never sends', () => {
  it('has no command of another kind in reach of any setting', async () => {
    const { drv, took } = rig();
    await drv.setKeyRemap('base', slotOf(0x04), '05');
    await drv.setLighting(light({ effect: 'Tornado' }));
    await drv.setPerKeyLighting([{ index: 0, color: [1, 2, 3] }]);
    await drv.saveMacro(MACRO, 0);
    await drv.setKeyRemap('base', slotOf(0x04), '09000000');
    await drv.setPower({ sleepTimerSec: 900 });
    await drv.setDebounce(2);
    await drv.setKeyboardOptions({ fnMode: 'switch' });
    await drv.restoreDefaults();
    const commands = took().map((f) => parseInt(f.split(' ')[5]!, 16));
    expect(commands.filter((c) => SHINETEK_NEVER.includes(c))).toEqual([]);
    expect(hexOf(shinetekFrame(0x08))).toBe(sent('08'));
  });

  it('reports nothing a backup could hold, and says so', async () => {
    const { drv } = rig();
    expect(await drv.backup()).toEqual({});
    expect(drv.backupPolicy()).toMatchObject({ kind: 'partial', required: [] });
    expect(drv.reportsKeyMap).toBe(false);
  });
});
