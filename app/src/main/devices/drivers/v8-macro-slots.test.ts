import { describe, expect, it } from 'vitest';
import type { Macro, MacroStep } from '@shared/types/macros';
import { v8ButtonExtOffset, v8ButtonOffset, v8MacroOffset } from '@shared/mouse-wire';
import { hubMouse } from '../../../../test/lib/hubMouse';
import { ATTACK_SHARK_V8 } from '../catalog/v8';
import { CompxMouse8K } from './compx-mouse-8k';

/**
 * The V8's buttons, shortcuts and macros in the mouse's own memory, against
 * what the official software wrote there: the "test" macro on button 6, in the
 * slot at 0x0A80 its record names (slot 5, played by `06 05`), and C + V and
 * Volume + in the same button's record at 0x01A0. Shark Deck had macros one
 * slot too far, so a button played the slot before the one it was given.
 */
const hex = (s: string) => s.split(' ').map((h) => parseInt(h, 16));
const text = (b: ArrayLike<number>) =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');
const BUTTON_6 = 5;

const TEST_MACRO =
  `04 74 65 73 74 ${'ff '.repeat(26)}06 ` +
  '81 04 00 03 8e 41 04 00 05 0f 81 05 00 03 c7 41 05 00 00 0a 84 01 00 00 0a 44 01 00 00 00 6c';

const tap = (value: string): MacroStep[] => [
  { type: 'key', action: 'down', value },
  { type: 'key', action: 'up', value },
];
const macro = (name: string, over: Partial<Macro> = {}): Macro => ({
  id: `lib-${name}`,
  name,
  repeatCount: 1,
  steps: tap('04'),
  ...over,
});

function v8() {
  const hub = hubMouse();
  const warnings: string[] = [];
  const drv = new CompxMouse8K({
    descriptor: ATTACK_SHARK_V8,
    channel: hub.channel,
    onWarning: (m) => warnings.push(m),
  });
  return { drv, warnings, ...hub };
}

/** The V8 as the official software left it: button 6 plays "test". */
function withTestMacro() {
  const at = v8();
  at.mouse.mem[0]!.set(hex(TEST_MACRO), 0x0a80);
  at.mouse.mem[0]!.set(hex('06 05 fe 4c'), v8ButtonOffset(BUTTON_6));
  return at;
}

describe('V8 macros', () => {
  it('shows the official software’s macro in slot 6, which button 6 plays', async () => {
    const { drv } = withTestMacro();
    const macros = await drv.readMacros();
    expect(macros.map((m) => [m.id, m.name, m.steps.length])).toEqual([['onboard-5', 'test', 11]]);
    expect((await drv.readButtons())![BUTTON_6]).toMatchObject({
      actionKey: 'macro',
      macroSlot: 5,
    });
  });

  it('puts a macro where the button given its slot looks for it', async () => {
    const { drv, at } = v8();
    expect(await drv.saveMacro(macro('T1'), 2)).toMatchObject({ ok: true, verified: 'match' });
    expect(text(at(1, 0x0600, 3))).toBe('02 54 31'); // slot 3: 0x0300 + 2 × 0x180
    await drv.setButtonMapping(3, { actionKey: 'macro', action: 6, macroSlot: 2, macroRepeat: 3 });
    expect(text(at(1, v8ButtonOffset(3), 4))).toBe('06 02 03 4a');
    expect((await drv.readMacros())[0]).toMatchObject({ id: 'onboard-2', repeatCount: 3 });
  });

  it('runs a macro as often as it says, on every button already playing its slot', async () => {
    const { drv, at } = withTestMacro();
    await drv.setButtonMapping(3, { actionKey: 'macro', action: 6, macroSlot: 1 });
    expect((await drv.saveMacro(macro('T1', { repeatCount: 7 }), 5)).verified).toBe('match');
    expect(text(at(1, v8ButtonOffset(BUTTON_6), 4))).toBe('06 05 07 43');
    // The other button plays another slot.
    expect(text(at(1, v8ButtonOffset(3), 4))).toBe('06 01 01 4d');
  });

  it('reads no more of a slot than it holds', async () => {
    const { drv, mouse } = withTestMacro();
    await drv.readButtons(); // the settings, read once for the buttons that play one
    mouse.reads = 0;
    await drv.readMacros();
    // One look at each slot, then what is left of the one in use: 63 bytes, 10 at a time.
    expect(mouse.reads).toBe(16 + 3 + 4);
  });

  it('empties a slot, and refuses one it does not have', async () => {
    const { drv, at } = withTestMacro();
    expect((await drv.deleteMacro('onboard-5')).verified).toBe('match');
    expect(await drv.readMacros()).toEqual([]);
    expect(at(1, 0x0a80, 1)).toEqual([0]);
    expect((await drv.saveMacro(macro('T1'), 16)).ok).toBe(false);
    expect((await drv.saveMacro(macro('T1'), -1)).ok).toBe(false);
    expect((await drv.deleteMacro('lib-T1')).ok).toBe(false);
  });

  it('keeps each profile’s own macros', async () => {
    const { drv, mouse } = withTestMacro();
    await drv.setActiveProfile(2);
    expect(await drv.readMacros()).toEqual([]);
    await drv.saveMacro(macro('Other'), 5);
    mouse.active = 1;
    expect((await drv.readMacros())[0]!.name).toBe('test');
  });

  it('says what it could not send, and sends nothing', async () => {
    const { drv, mouse } = v8();
    expect((await drv.saveMacro(macro('Empty', { steps: [] }), 0)).error).toMatch(/no key/);
    expect((await drv.setButtonMapping(3, { actionKey: 'macro', action: 6 })).ok).toBe(false);
    expect((await drv.setButtonMapping(3, { actionKey: 'combo', action: 5 })).ok).toBe(false);
    expect(mouse.writes).toEqual([]);
  });
});

describe('V8 shortcut and media buttons', () => {
  it('writes the records the official software wrote, and reads them back as they were set', async () => {
    const { drv, at } = v8();
    const combo = { actionKey: 'combo', action: 5, combo: [0x06, 0x19] };
    expect((await drv.setButtonMapping(BUTTON_6, combo)).verified).toBe('match');
    expect(text(at(1, 0x01a0, 14))).toBe('04 81 06 00 81 19 00 41 19 00 41 06 00 8f');
    expect((await drv.readButtons())![BUTTON_6]).toMatchObject({
      actionKey: 'combo',
      combo: [0x06, 0x19],
    });

    const media = { actionKey: 'multimedia', action: 5, multimedia: 0xe9 };
    await drv.setButtonMapping(BUTTON_6, media);
    expect(text(at(1, 0x01a0, 8))).toBe('02 82 e9 00 42 e9 00 bd');
    expect(text(at(1, v8ButtonOffset(BUTTON_6), 4))).toBe('05 00 00 50');
    expect((await drv.readButtons())![BUTTON_6]).toMatchObject({
      actionKey: 'multimedia',
      multimedia: 0xe9,
    });
  });

  it('clears the record with the action, as the official software does', async () => {
    const { drv, at } = v8();
    await drv.setButtonMapping(BUTTON_6, { actionKey: 'combo', action: 5, combo: [0x06] });
    await drv.setButtonMapping(BUTTON_6, { actionKey: 'disabled', action: 0 });
    expect(at(1, v8ButtonExtOffset(BUTTON_6), 2)).toEqual([0x00, 0xff]);
  });
});

describe('V8 backup', () => {
  /** Profile 1 with the macro and a shortcut, profile 3 with a macro no button plays. */
  const filled = () => {
    const m = withTestMacro();
    m.mouse.mem[0]!.set(hex('05 00 00 50'), v8ButtonOffset(2));
    m.mouse.mem[0]!.set(hex('02 82 e9 00 42 e9 00 bd'), v8ButtonExtOffset(2));
    m.mouse.mem[2]!.set(hex(TEST_MACRO), v8MacroOffset(0));
    m.mouse.active = 2;
    return m;
  };

  it('holds every profile’s shortcuts and macros, and puts them back', async () => {
    const { drv, mouse } = filled();
    const before = mouse.mem.map((m) => m.slice());
    const saved = await drv.backup();
    expect(mouse.active).toBe(2);
    expect(Object.keys(JSON.parse(saved['extras1']!))).toEqual(['140', 'a80']);
    expect(Object.keys(JSON.parse(saved['extras3']!))).toEqual(['300']);
    expect(saved['extras2']).toBe('{}');

    // Everything of the user's gone, on every profile.
    for (const m of mouse.mem) m.fill(0xff);
    expect((await drv.restoreFromBackup(saved)).ok).toBe(true);
    expect(mouse.active).toBe(2);
    mouse.mem.forEach((m, i) => {
      expect(text(m.subarray(0, 0xd8)), `settings ${i + 1}`).toBe(
        text(before[i]!.subarray(0, 0xd8)),
      );
    });
    expect(text(mouse.mem[0]!.subarray(0x0a80, 0x0a80 + 63))).toBe(TEST_MACRO);
    expect(text(mouse.mem[0]!.subarray(0x0140, 0x0148))).toBe('02 82 e9 00 42 e9 00 bd');
    expect(text(mouse.mem[2]!.subarray(0x0300, 0x0300 + 63))).toBe(TEST_MACRO);
  });

  it('is not whole without the macro or shortcut a button needs', async () => {
    for (const at of [v8MacroOffset(5), v8ButtonExtOffset(2)]) {
      const { drv, mouse } = filled();
      mouse.mute = (a) => a === at;
      expect(await drv.backup()).not.toHaveProperty('profile1');
      expect(await drv.backup()).toHaveProperty('profile3');
    }
  });

  it('never keeps one profile’s settings as another’s: a switch the mouse does not make', async () => {
    const { drv, mouse } = filled();
    mouse.stuck = true;
    const saved = await drv.backup();
    expect(Object.keys(saved).filter((k) => k.startsWith('profile'))).toEqual(['profile2']);
    // Nor does a restore write one's over another's.
    mouse.stuck = false;
    const whole = await drv.backup();
    mouse.stuck = true;
    mouse.writes.length = 0;
    expect((await drv.restoreFromBackup(whole)).ok).toBe(false);
    expect(new Set(mouse.writes.map((w) => w.profile))).toEqual(new Set([2]));
    expect(text(mouse.mem[1]!.subarray(0, 0xd8))).toBe(whole['profile2']);
  });

  it('asks nothing of a mouse that is asleep', async () => {
    const { drv, mouse } = filled();
    mouse.awake = false;
    expect(await drv.backup()).toEqual({ schema: '3' });
    expect((await drv.restoreFromBackup({ profile1: '00' })).error).toMatch(/wake it/);
    expect(mouse.visited).toEqual([]);
  });

  it('puts back an older backup, which has no macros in it, and leaves the mouse’s alone', async () => {
    const { drv, mouse } = filled();
    const { extras1, extras2, extras3, extras4, ...older } = await drv.backup();
    expect([extras1, extras2, extras3, extras4].every(Boolean)).toBe(true);
    expect((await drv.restoreFromBackup({ ...older, schema: '2' })).ok).toBe(true);
    expect(text(mouse.mem[0]!.subarray(0x0a80, 0x0a80 + 63))).toBe(TEST_MACRO);
  });

  it('refuses extras that are none, or outside what a profile keeps there', async () => {
    const { drv, mouse } = filled();
    for (const extras1 of ['[]', '{"a80":"zz"}', '{"0":"01 54"}', '{"1aff":"01 54"}', 'null']) {
      expect((await drv.restoreFromBackup({ extras1 })).error, extras1).toMatch(/malformed/);
    }
    expect(mouse.writes).toEqual([]);
  });
});
