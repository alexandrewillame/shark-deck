import { describe, expect, it } from 'vitest';
import {
  EMPTY_MOUSE_MACRO,
  decodeButtonExt,
  decodeMouseMacro,
  encodeButtonExt,
  encodeMouseMacro,
} from './mouse-macro-codec';
import { companion, V8_CMD, V8_MACRO_MAX_STEPS } from '@shared/mouse-wire';
import type { Macro, MacroStep } from '@shared/types/macros';

const hex = (s: string) => s.split(' ').map((h) => parseInt(h, 16));
const text = (b: ArrayLike<number> | string | null) =>
  typeof b === 'string' || b === null
    ? b
    : Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');

describe('V8 command bytes (regression guard for the 0x09 write bug)', () => {
  it('write is 0x07 and restore is 0x09 — never the other way round', () => {
    expect(V8_CMD.WRITE_SETTING).toBe(0x07);
    expect(V8_CMD.RESTORE).toBe(0x09);
    expect(V8_CMD.READ_BLOCK).toBe(0x08);
  });
});

const macro = (steps: MacroStep[], name = 'test'): Macro => ({
  id: 'onboard-5',
  name,
  repeatCount: 1,
  steps,
});
const key = (action: 'down' | 'up', value: string): MacroStep => ({ type: 'key', action, value });
const wait = (ms: number): MacroStep => ({ type: 'delay', ms });
const encoded = (m: Macro) => encodeMouseMacro(m) as number[];

describe('mouse macro codec', () => {
  // The macro the official software recorded and put on a V8's button 6, as it
  // wrote it at 0x0A80: A held 910 ms, 1295 ms, B held 967 ms, 10 ms, a click.
  const CAPTURED = hex(
    `04 74 65 73 74 ${'ff '.repeat(26)}06 ` +
      '81 04 00 03 8e 41 04 00 05 0f 81 05 00 03 c7 41 05 00 00 0a 84 01 00 00 0a 44 01 00 00 00 6c',
  );
  const STEPS: MacroStep[] = [
    key('down', '04'),
    wait(910),
    key('up', '04'),
    wait(1295),
    key('down', '05'),
    wait(967),
    key('up', '05'),
    wait(10),
    { type: 'mouse', action: 'down', value: 1 },
    wait(10),
    { type: 'mouse', action: 'up', value: 1 },
  ];

  it('writes and reads the official software’s own macro, byte for byte', () => {
    expect(text(encodeMouseMacro(macro(STEPS)))).toBe(text(CAPTURED));
    expect(decodeMouseMacro('onboard-5', CAPTURED)).toEqual(macro(STEPS));
  });

  it('keeps a wait with the event before it: waits in a row add up, one before the first is left out', () => {
    const m = macro([
      wait(500),
      key('down', '04'),
      wait(30),
      wait(12),
      key('up', '04'),
      wait(70000),
    ]);
    expect(decodeMouseMacro('onboard-5', encoded(m))!.steps).toEqual([
      key('down', '04'),
      wait(42),
      key('up', '04'),
      wait(65535),
    ]);
  });

  it('sends a modifier by its bit and a media key by its consumer usage', () => {
    // Ctrl + C, then Volume + (the picker's own code, ed).
    const steps = ['e0', '06', 'ed'].flatMap((k) => [key('down', k), key('up', k)]);
    const bytes = encoded(macro(steps));
    expect(text(bytes.slice(0x20, -1))).toBe(
      '80 01 00 00 00 40 01 00 00 00 81 06 00 00 00 41 06 00 00 00 82 e9 00 00 00 42 e9 00 00 00',
    );
    expect(decodeMouseMacro('onboard-5', bytes)!.steps).toEqual(steps);
  });

  it('shows what it can of a macro made elsewhere: a wheel step is left out, its wait kept', () => {
    const events = '81 04 00 00 0a 06 01 00 00 14 06 00 00 00 00 41 04 00 00 00';
    const body = [4, ...hex(events)];
    const slot = [...CAPTURED.slice(0, 0x1f), ...body, companion(...body)];
    expect(decodeMouseMacro('onboard-5', slot)!.steps).toEqual([
      key('down', '04'),
      wait(30),
      key('up', '04'),
    ]);
  });

  it('says why it cannot hold a macro, rather than cut it short', () => {
    const taps = (n: number) => Array.from({ length: n }, () => key('down', '04'));
    expect(encoded(macro(taps(V8_MACRO_MAX_STEPS)))).toHaveLength(0x180 - 1);
    expect(encodeMouseMacro(macro(taps(V8_MACRO_MAX_STEPS + 1)))).toMatch(/70 key events at most/);
    expect(encodeMouseMacro(macro([wait(10)]))).toMatch(/no key or button/);
    expect(encodeMouseMacro(macro([key('down', '')]))).toMatch(/cannot send/);
  });

  it('reads an unused slot as none: fresh from the factory, zeroed, or emptied by Shark Deck', () => {
    for (const slot of [new Array(0x180).fill(0xff), new Array(16).fill(0), EMPTY_MOUSE_MACRO])
      expect(decodeMouseMacro('onboard-1', slot)).toBeNull();
  });

  it('keeps the name as printable ASCII, and never none at all', () => {
    const name = (n: string) => decodeMouseMacro('onboard-0', encoded(macro(STEPS, n)))!.name;
    expect(name('café日😀')).toBe('caf???');
    expect(name('   ')).toBe('Macro'); // a slot with no name counts as empty
    expect(name('x'.repeat(40))).toBe('x'.repeat(30));
  });
});

describe('what a shortcut or media button sends', () => {
  it('writes and reads the two records the official software wrote', () => {
    const cv = '04 81 06 00 81 19 00 41 19 00 41 06 00 8f';
    const volume = '02 82 e9 00 42 e9 00 bd';
    expect(text(encodeButtonExt({ combo: [0x06, 0x19] }))).toBe(cv);
    expect(text(encodeButtonExt({ multimedia: 0xe9 }))).toBe(volume);
    expect(decodeButtonExt(hex(cv))).toEqual({ combo: [0x06, 0x19] });
    expect(decodeButtonExt(hex(volume))).toEqual({ multimedia: 0xe9 });
  });

  it('presses the modifiers first, by their bits, whichever was picked first', () => {
    const rec = encodeButtonExt({ combo: [0x06, 0xe1, 0xe0] })!;
    expect(text(rec.slice(0, -1))).toBe('06 80 02 00 80 01 00 81 06 00 41 06 00 40 01 00 40 02 00');
    expect(decodeButtonExt(rec)).toEqual({ combo: [0xe1, 0xe0, 0x06] });
  });

  it('keeps a media usage whole: the calculator is 0x192, not 0x92', () => {
    const rec = encodeButtonExt({ multimedia: 0x192 })!;
    expect(text(rec.slice(0, 7))).toBe('02 82 92 01 42 92 01');
    expect(decodeButtonExt(rec)).toEqual({ multimedia: 0x192 });
  });

  it('has nothing for an empty shortcut, a cleared record or one whose sum is wrong', () => {
    expect(encodeButtonExt({ combo: [] })).toBeNull();
    expect(encodeButtonExt({})).toBeNull();
    // What a V8 held after the official software cleared Volume +.
    expect(decodeButtonExt(hex('00 ff e9 00 42 e9 00 bd'))).toBeNull();
    expect(decodeButtonExt(hex('02 82 e9 00 42 e9 00 be'))).toBeNull();
    expect(decodeButtonExt(new Array(20).fill(0xff))).toBeNull();
    expect(decodeButtonExt(null)).toBeNull();
  });
});
