import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Macro } from '@shared/types/macros';
import type { ButtonMapping } from '@shared/types/mouse-settings';
import { liveDevice, settle } from '../../../../test/lib/simDevice';
import { sdMock } from '../../../../test/lib/sdStub';
import { CATALOG } from '../../../main/devices/catalog';
import { bekenMouseRoster } from '../../../main/devices/catalog/beken-mice';
import { clearDeviceCache } from '../../state/deviceCache';
import { ButtonsSection } from './ButtonsSection';

/**
 * A macro given to a mouse button: the slot written is the slot the button
 * plays, the picker says which macro a button plays as read back, and a mouse
 * that keeps a macro for each button is given the two in one write.
 */
const model = (id: string) => [...CATALOG, ...bekenMouseRoster()].find((d) => d.model === id)!;
const steps: Macro['steps'] = [
  { type: 'key', action: 'down', value: '04' },
  { type: 'key', action: 'up', value: '04' },
];
const macro = (id: string, name: string): Macro => ({ id, name, repeatCount: 1, steps });
const MACRO = { actionKey: 'macro', action: 6 } as const;

async function open(modelId: string, buttons: Record<number, ButtonMapping>) {
  sdMock.readButtons!.mockResolvedValue(buttons);
  render(
    <ButtonsSection
      device={liveDevice(model(modelId), 'm')}
      active={null}
      onActive={() => undefined}
    />,
  );
  await settle();
}
/** The macro picker in button n's row. */
const picker = (n: number) =>
  document
    .querySelectorAll('.btn-row:not(.btn-row-head)')
    [n - 1]!.querySelector<HTMLSelectElement>('.btn-row-options select')!;

describe('ButtonsSection macros', () => {
  beforeEach(() => {
    clearDeviceCache();
    sdMock.pushMacroToDevice!.mockResolvedValue({ ok: true, verified: 'unverified' });
    sdMock.setButtonMapping!.mockResolvedValue({ ok: true, verified: 'match' });
  });

  it('binds the slot it wrote: the one holding the macro, else the first empty one', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([
      macro('lib-cafe', 'Café au lait'),
      macro('lib-new', 'New'),
    ]);
    // A V8 keeps 30 ASCII characters of a name, `?` for the rest.
    sdMock.readMacros!.mockResolvedValue([
      { ...macro('', 'Other'), id: 'onboard-0' },
      { ...macro('', 'Caf? au lait'), id: 'onboard-2' },
    ]);
    await open('attack-shark-v8', { 3: { ...MACRO, macroSlot: 0 } });

    // The macro button 4 plays has no library copy: offered as it is.
    expect(picker(4).value).toBe('onboard-0');
    expect([...picker(4).options].map((o) => o.textContent)).toContain('Other · on the device');

    fireEvent.change(picker(4), { target: { value: 'lib-cafe' } });
    await settle();
    expect(sdMock.pushMacroToDevice).toHaveBeenLastCalledWith('m', 'lib-cafe', 2);
    expect(sdMock.setButtonMapping).toHaveBeenLastCalledWith(
      'm',
      3,
      expect.objectContaining({ macroId: 'lib-cafe', macroSlot: 2 }),
    );

    fireEvent.change(picker(4), { target: { value: 'lib-new' } });
    await settle();
    expect(sdMock.pushMacroToDevice).toHaveBeenLastCalledWith('m', 'lib-new', 1);
    expect(sdMock.setButtonMapping).toHaveBeenLastCalledWith(
      'm',
      3,
      expect.objectContaining({ macroSlot: 1 }),
    );
  });

  it('binds a macro the mouse already holds where it is, pushing nothing', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([]);
    sdMock.readMacros!.mockResolvedValue([{ ...macro('', 'Other'), id: 'onboard-5' }]);
    await open('attack-shark-v8', { 3: { ...MACRO } });
    fireEvent.change(picker(4), { target: { value: 'onboard-5' } });
    await settle();
    expect(sdMock.pushMacroToDevice).not.toHaveBeenCalled();
    expect(sdMock.setButtonMapping).toHaveBeenLastCalledWith(
      'm',
      3,
      expect.objectContaining({ actionKey: 'macro', macroSlot: 5 }),
    );
  });

  // The slot has no place for the count, so the button carries it.
  it('has the button run the macro as often as it says', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([{ ...macro('lib-a', 'Alpha'), repeatCount: 5 }]);
    sdMock.readMacros!.mockResolvedValue([
      { ...macro('', 'Other'), id: 'onboard-2', repeatCount: 3 },
    ]);
    await open('attack-shark-v8', { 3: { ...MACRO }, 4: { ...MACRO } });
    fireEvent.change(picker(4), { target: { value: 'lib-a' } });
    await settle();
    expect(sdMock.setButtonMapping).toHaveBeenLastCalledWith(
      'm',
      3,
      expect.objectContaining({ macroSlot: 0, macroRepeat: 5 }),
    );
    fireEvent.change(picker(5), { target: { value: 'onboard-2' } });
    await settle();
    expect(sdMock.setButtonMapping).toHaveBeenLastCalledWith(
      'm',
      4,
      expect.objectContaining({ macroSlot: 2, macroRepeat: 3 }),
    );
  });

  // "Multimedia" went out with nothing to send in it, and the list showed its
  // first entry all the same.
  it('starts "Multimedia" on the entry its list shows', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([]);
    sdMock.readMacros!.mockResolvedValue([]);
    await open('attack-shark-v8', {});
    const row = document.querySelectorAll('.btn-row:not(.btn-row-head)')[3]!;
    fireEvent.change(row.querySelector('.btn-row-action select')!, {
      target: { value: 'multimedia' },
    });
    await settle();
    expect(picker(4).selectedOptions[0]!.textContent).toBe('Previous Track');
    expect(sdMock.setButtonMapping).toHaveBeenLastCalledWith(
      'm',
      3,
      expect.objectContaining({ actionKey: 'multimedia', multimedia: 0xb6 }),
    );
  });

  it('holds rapid fire to what the mouse takes, and sends a typed value once', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([]);
    sdMock.readMacros!.mockResolvedValue([]);
    const fire = { times: 3, interval: 50 };
    await open('attack-shark-v8', { 3: { actionKey: 'firepower', action: 4, fire } });
    const [times, interval] = document.querySelectorAll('.btn-row-fire input');
    for (const text of ['', '5', '50', '500']) {
      fireEvent.change(interval!, { target: { value: text } });
    }
    fireEvent.blur(interval!);
    await settle();
    fireEvent.change(times!, { target: { value: '9' } });
    fireEvent.blur(times!);
    await settle();
    expect(sdMock.setButtonMapping!.mock.calls.map((c) => (c[2] as ButtonMapping).fire)).toEqual([
      { times: 3, interval: 255 },
      { times: 3, interval: 255 },
    ]);
  });

  it('writes nothing when every slot holds another macro', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([macro('lib-new', 'New')]);
    sdMock.readMacros!.mockResolvedValue(
      Array.from({ length: 16 }, (_, s) => ({ ...macro('', `M${s + 1}`), id: `onboard-${s}` })),
    );
    await open('attack-shark-v8', { 3: { ...MACRO, macroSlot: 0 } });
    fireEvent.change(picker(4), { target: { value: 'lib-new' } });
    await settle();
    expect(sdMock.pushMacroToDevice).not.toHaveBeenCalled();
    expect(sdMock.setButtonMapping).not.toHaveBeenCalled();
  });

  it('sends a one-key shortcut once its key is in, not on a modifier picked first', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([]);
    sdMock.readMacros!.mockResolvedValue([]);
    await open('attack-shark-x8-pro', { 3: { actionKey: 'combo', action: 0x05, combo: [] } });
    const keys = () =>
      document
        .querySelectorAll('.btn-row:not(.btn-row-head)')[3]!
        .querySelectorAll<HTMLSelectElement>('.btn-row-combo select');
    fireEvent.change(keys()[0]!, { target: { value: 'e0' } }); // Left Ctrl
    await settle();
    expect(sdMock.setButtonMapping).not.toHaveBeenCalled();
    fireEvent.change(keys()[1]!, { target: { value: '6' } }); // C
    await settle();
    expect(sdMock.setButtonMapping).toHaveBeenLastCalledWith(
      'm',
      3,
      expect.objectContaining({ actionKey: 'combo', combo: [0xe0, 0x06] }),
    );
  });

  it('offers the X8 PRO its fire key and easy aim, with nothing to set', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([]);
    sdMock.readMacros!.mockResolvedValue([]);
    await open('attack-shark-x8-pro', {});
    const action = document
      .querySelectorAll('.btn-row:not(.btn-row-head)')[3]!
      .querySelector<HTMLSelectElement>('.btn-row-action select')!;
    expect([...action.options].map((o) => o.textContent)).toEqual(
      expect.arrayContaining(['Rapid fire', 'Easy aim']),
    );
    fireEvent.change(action, { target: { value: 'firepower' } });
    await settle();
    const [, button, mapping] = sdMock.setButtonMapping!.mock.calls.at(-1)!;
    expect(button).toBe(3);
    expect(mapping).toMatchObject({ actionKey: 'firepower' });
    expect(mapping).not.toHaveProperty('fire');
    expect(document.querySelector('.btn-row-fire')).toBeNull();
  });

  // Its owner (2026-11-25): choosing "Button" put Left click on any button.
  it('starts the Button action on the button’s own click', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([]);
    sdMock.readMacros!.mockResolvedValue([]);
    await open('attack-shark-x8-pro', {});
    const action = (n: number) =>
      document
        .querySelectorAll('.btn-row:not(.btn-row-head)')
        [n - 1]!.querySelector<HTMLSelectElement>('.btn-row-action select')!;
    const sent = () => sdMock.setButtonMapping!.mock.calls.at(-1)!.slice(1);
    fireEvent.change(action(4), { target: { value: 'button' } });
    await settle();
    expect(sent()).toEqual([3, expect.objectContaining({ actionKey: 'button', param: 0x1000 })]);
    fireEvent.change(action(5), { target: { value: 'button' } });
    await settle();
    expect(sent()).toEqual([4, expect.objectContaining({ actionKey: 'button', param: 0x0800 })]);
    // The DPI button gives no click of its own: the list's first.
    fireEvent.change(action(6), { target: { value: 'button' } });
    await settle();
    expect(sent()).toEqual([5, expect.objectContaining({ actionKey: 'button', param: 0x0100 })]);
  });

  it('starts "DPI switch" on the step of a DPI button, and on the loop everywhere else', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([]);
    sdMock.readMacros!.mockResolvedValue([]);
    const off: ButtonMapping = { actionKey: 'disable', action: 0 };
    await open('attack-shark-x6', { 1: off, 5: off, 6: off });
    const start = async (n: number) => {
      const row = document.querySelectorAll('.btn-row:not(.btn-row-head)')[n - 1]!;
      const action = row.querySelector<HTMLSelectElement>('.btn-row-action select')!;
      fireEvent.change(action, { target: { value: 'dpiSwitch' } });
      await settle();
      return sdMock.setButtonMapping!.mock.lastCall!.slice(1);
    };
    const dpi = (param: number) => ({ actionKey: 'dpiSwitch', action: 2, param });
    // The right button's own click is 0x0200, which here would be "DPI +".
    expect(await start(2)).toEqual([1, dpi(0x0100)]);
    expect(await start(6)).toEqual([5, dpi(0x0200)]);
    expect(await start(7)).toEqual([6, dpi(0x0300)]);
  });

  it('gives a Beken mouse’s button its own macro in one write, no other button’s changed', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([macro('lib-a', 'Alpha'), macro('lib-b', 'Beta')]);
    sdMock.readMacros!.mockResolvedValue([
      { ...macro('', 'Alpha'), id: 'onboard-3' },
      { ...macro('', 'Deleted since'), id: 'onboard-4' },
    ]);
    await open('attack-shark-x8-pro', {
      2: { actionKey: 'button', action: 1, param: 0x0400 },
      3: { ...MACRO, macroSlot: 3 },
      4: { ...MACRO, macroSlot: 4 },
    });
    // Read back as "plays its macro", named by the library macro it is; one
    // with no library copy is offered on its own button only.
    expect(picker(4).value).toBe('lib-a');
    expect(picker(5).value).toBe('onboard-4');
    expect([...picker(4).options].map((o) => o.textContent)).toEqual(['Alpha', 'Beta']);

    fireEvent.change(picker(5), { target: { value: 'lib-b' } });
    await settle();
    expect(sdMock.pushMacroToDevice!.mock.calls).toEqual([['m', 'lib-b', 4]]);
    // The driver points the button at it: nothing else to send.
    expect(sdMock.setButtonMapping).not.toHaveBeenCalled();
    expect([picker(4).value, picker(5).value]).toEqual(['lib-a', 'lib-b']);
  });

  it('puts the button back to what the mouse has when the macro did not arrive', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([macro('lib-a', 'Alpha'), macro('lib-b', 'Beta')]);
    sdMock.readMacros!.mockResolvedValue([{ ...macro('', 'Alpha'), id: 'onboard-3' }]);
    await open('attack-shark-x11-se', { 3: { ...MACRO, macroSlot: 3 } });
    sdMock.pushMacroToDevice!.mockResolvedValue({
      ok: false,
      verified: 'unverified',
      error: 'The mouse did not confirm the macro',
    });
    fireEvent.change(picker(4), { target: { value: 'lib-b' } });
    await settle();
    expect(picker(4).value).toBe('lib-a');
  });

  it('sends nothing for "Macro" until a macro is picked', async () => {
    sdMock.listMacroLibrary!.mockResolvedValue([macro('lib-a', 'Alpha')]);
    sdMock.readMacros!.mockResolvedValue([]);
    for (const [i, id] of ['attack-shark-v8', 'attack-shark-x11-se'].entries()) {
      clearDeviceCache();
      document.body.innerHTML = '';
      await open(id, {});
      const action = document
        .querySelectorAll('.btn-row:not(.btn-row-head)')[3]!
        .querySelector<HTMLSelectElement>('.btn-row-action select')!;
      fireEvent.change(action, { target: { value: 'macro' } });
      await settle();
      expect(picker(4).value).toBe('');
      expect(sdMock.setButtonMapping).not.toHaveBeenCalled();
      expect(sdMock.pushMacroToDevice).toHaveBeenCalledTimes(i);
      fireEvent.change(picker(4), { target: { value: 'lib-a' } });
      await settle();
      expect(sdMock.pushMacroToDevice).toHaveBeenLastCalledWith('m', 'lib-a', i ? 3 : 0);
      sdMock.setButtonMapping!.mockClear();
    }
  });
});
