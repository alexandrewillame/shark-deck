import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Macro, MacroStep } from '@shared/types/macros';
import { asKeyboardStores } from '@shared/keyboard-macro';
import { liveDevice, settle } from '../../../../test/lib/simDevice';
import { sdMock } from '../../../../test/lib/sdStub';
import { ATTACK_SHARK_V8 } from '../../../main/devices/catalog';
import { bekenReceiverDescriptor } from '../../../main/devices/catalog/beken-mice';
import { KEYBOARDS_BY_ID } from '../../../main/devices/catalog/keyboards';
import { clearDeviceCache } from '../../state/deviceCache';
import { MacroEditor } from './MacroEditor';

/**
 * The Macros tab on a keyboard: its macros in numbered slots (64 on an R98
 * HE), Push to the one chosen, Timing applied to the macro being edited, a
 * macro on the board copied into the library, a library row deleted from the
 * row, and unsaved edits saved on the way to another macro.
 */
const r98 = KEYBOARDS_BY_ID.get(3743)!;
const key = (action: 'down' | 'up', value: string): MacroStep => ({ type: 'key', action, value });
const wait = (ms: number): MacroStep => ({ type: 'delay', ms });

const HELLO: Macro = {
  id: 'lib-hello',
  name: 'Hello',
  repeatCount: 1,
  steps: [
    key('down', '0b'),
    wait(761),
    key('up', '0b'),
    wait(40),
    key('down', '08'),
    wait(63),
    key('up', '08'),
  ],
};
/** On the board: an unknown macro in the first slot, Hello as stored in the second. */
const ON_BOARD: Macro[] = [
  { id: 'onboard-0', name: 'Macro 1', repeatCount: 1, steps: [key('down', '04'), key('up', '04')] },
  { id: 'onboard-1', name: 'Macro 2', repeatCount: 1, steps: asKeyboardStores(HELLO.steps) },
];

async function open(d = r98, id = 'kb') {
  render(<MacroEditor device={liveDevice(d, id)} />);
  await settle();
}

describe('MacroEditor on a keyboard', () => {
  beforeEach(() => {
    clearDeviceCache();
    sdMock.readMacros!.mockResolvedValue(ON_BOARD);
    sdMock.listMacroLibrary!.mockResolvedValue([HELLO]);
    sdMock.pushMacroToDevice!.mockResolvedValue({ ok: true, verified: 'match' });
    sdMock.saveMacroLibraryEntry!.mockResolvedValue([]);
  });

  it('pushes to the slot holding the macro, or to the one chosen', async () => {
    await open();
    const select = screen.getByLabelText('Push to') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Macro 1 · on the device',
      'Macro 2 · Hello',
      'Macro 3 · empty',
    ]);
    // Hello is already the board's second macro (matched by what it holds)
    expect(select.value).toBe('1');
    fireEvent.change(select, { target: { value: '2' } });
    fireEvent.click(screen.getByText('Push to device'));
    await settle();
    expect(sdMock.pushMacroToDevice).toHaveBeenCalledWith('kb', 'lib-hello', 2);
  });

  it('applies Timing to the macro being edited, and puts its own pauses back', async () => {
    await open();
    const holds = () =>
      [...document.querySelectorAll<HTMLInputElement>('.macro-step-times input')].map(
        (i) => i.value,
      );
    expect(holds()).toEqual(['761', '63']);
    fireEvent.click(screen.getByText('Even'));
    expect(holds()).toEqual(['50', '50']);
    expect(screen.getAllByText('Unsaved').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('As typed'));
    expect(holds()).toEqual(['761', '63']);
  });

  it('copies a macro on the board into the library, named by its slot', async () => {
    await open();
    fireEvent.click(screen.getAllByLabelText('Copy to library')[0]!);
    await settle();
    expect(sdMock.saveMacroLibraryEntry).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Keyboard macro 1', steps: ON_BOARD[0]!.steps }),
    );
  });

  it('deletes a library macro from its own row, after asking', async () => {
    const OTHER: Macro = { ...HELLO, id: 'lib-other', name: 'Other' };
    sdMock.listMacroLibrary!.mockResolvedValue([HELLO, OTHER]);
    await open();
    fireEvent.click(screen.getByLabelText('Delete “Other” from the library'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Delete this macro?')).toBeTruthy();
    fireEvent.click(within(dialog).getByText('Delete'));
    await settle();
    expect(sdMock.deleteMacroLibraryEntry).toHaveBeenCalledWith('lib-other');
    // the macro being edited stays open
    expect((document.querySelector('input.macro-name') as HTMLInputElement).value).toBe('Hello');
  });

  it('offers to save unsaved edits before opening another macro', async () => {
    const OTHER: Macro = { ...HELLO, id: 'lib-other', name: 'Other' };
    sdMock.listMacroLibrary!.mockResolvedValue([HELLO, OTHER]);
    await open();
    fireEvent.click(screen.getByText('Even'));
    fireEvent.click(screen.getByText('Other'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Save this macro first?')).toBeTruthy();
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Keep editing', 'Discard', 'Save']);
    fireEvent.click(within(dialog).getByText('Save'));
    await settle();
    // Hello saved with its even holds, then Other opened
    const saved = sdMock.saveMacroLibraryEntry!.mock.calls[0]![0] as Macro;
    expect(saved.id).toBe('lib-hello');
    expect(saved.steps.filter((x) => x.type === 'delay').map((x) => x.ms)).toContain(50);
    expect((document.querySelector('input.macro-name') as HTMLInputElement).value).toBe('Other');
  });
});

/** A mouse that keeps one macro for each button (MacroLimits.perButton): the X11 SE. */
describe('MacroEditor on a Hub mouse', () => {
  beforeEach(() => {
    clearDeviceCache();
    sdMock.readMacros!.mockResolvedValue([]);
    sdMock.readButtons!.mockResolvedValue({});
    sdMock.listMacroLibrary!.mockResolvedValue([HELLO]);
    sdMock.pushMacroToDevice!.mockResolvedValue({ ok: true, verified: 'match' });
    sdMock.saveMacroLibraryEntry!.mockResolvedValue([]);
  });

  // Past 250, a button's repeat byte means "until released" and the like.
  it('repeats a macro 250 times at most', async () => {
    await open(ATTACK_SHARK_V8, 'v8');
    const repeat = screen.getByLabelText<HTMLInputElement>(/^Repeat/);
    fireEvent.change(repeat, { target: { value: '255' } });
    fireEvent.blur(repeat);
    expect(repeat.value).toBe('250');
    fireEvent.click(screen.getByText('Save'));
    await settle();
    expect(sdMock.saveMacroLibraryEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({ repeatCount: 250 }),
    );
  });

  it('reads the buttons again after a push: one that plays the slot runs it as often as it says', async () => {
    await open(ATTACK_SHARK_V8, 'v8');
    expect(sdMock.readButtons).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Push to device'));
    await settle();
    expect(sdMock.pushMacroToDevice).toHaveBeenCalledWith('v8', 'lib-hello', 0);
    expect(sdMock.readButtons).toHaveBeenCalledWith('v8');
  });
});

describe('MacroEditor on a mouse with a macro for each button', () => {
  const x11se = bekenReceiverDescriptor(0x07);
  const OTHER: Macro = { ...HELLO, id: 'lib-other', name: 'Other' };
  /** What button i plays, as the driver lists it. */
  const on = (i: number, m: Macro): Macro => ({ ...m, id: `onboard-${i}` });
  const pushTo = () => screen.getByLabelText('Push to') as HTMLSelectElement;
  const options = () => [...pushTo().options].map((o) => [o.value, o.textContent]);

  beforeEach(() => {
    clearDeviceCache();
    sdMock.listMacroLibrary!.mockResolvedValue([HELLO, OTHER]);
    sdMock.readMacros!.mockResolvedValue([]);
    sdMock.readButtons!.mockResolvedValue({});
    sdMock.pushMacroToDevice!.mockResolvedValue({ ok: true, verified: 'match' });
    sdMock.deleteMacro!.mockResolvedValue({ ok: true, verified: 'match' });
  });

  it('pushes to a button by name, a side button first, the left one never offered', async () => {
    await open(x11se, 'm');
    expect(options()).toEqual([
      ['1', 'Right click'],
      ['2', 'Wheel click'],
      ['3', 'Forward'],
      ['4', 'Backward'],
    ]);
    expect(pushTo().value).toBe('3');
    sdMock.readMacros!.mockResolvedValue([on(3, HELLO)]);
    fireEvent.click(screen.getByText('Push to device'));
    await settle();
    expect(sdMock.pushMacroToDevice).toHaveBeenCalledWith('m', 'lib-hello', 3);
    // It plays it now, and the Buttons tab is told so.
    expect(options()[2]).toEqual(['3', 'Forward · Hello']);
    expect(sdMock.readButtons).toHaveBeenCalledWith('m');
  });

  it('offers a second macro another button, and the one it is on once it is on one', async () => {
    sdMock.readMacros!.mockResolvedValue([on(3, HELLO), on(4, OTHER)]);
    sdMock.listMacroLibrary!.mockResolvedValue([{ ...HELLO, id: 'lib-new', name: 'New' }, OTHER]);
    await open(x11se, 'm');
    // Both side buttons play one: the first free button left.
    expect(pushTo().value).toBe('1');
    fireEvent.click(screen.getByText('Other'));
    await settle();
    expect(pushTo().value).toBe('4');
  });

  it('takes a macro off its button after asking, naming both', async () => {
    sdMock.readMacros!.mockResolvedValue([on(4, OTHER)]);
    await open(x11se, 'm');
    expect(document.querySelector('.macro-lib-device .nm')!.textContent).toBe('Backward · Other');
    fireEvent.click(screen.getByLabelText('Delete from the device'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Delete Other from the device?')).toBeTruthy();
    expect(within(dialog).getByText('“Backward” goes back to its factory action.')).toBeTruthy();
    fireEvent.click(within(dialog).getByText('Delete'));
    await settle();
    expect(sdMock.deleteMacro).toHaveBeenCalledWith('m', 'onboard-4');
  });
});
