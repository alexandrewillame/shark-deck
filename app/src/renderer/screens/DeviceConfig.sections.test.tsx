import { act, fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetSd, sdMock } from '../../../test/lib/sdStub';
import { bridgeTo, liveDevice, settle } from '../../../test/lib/simDevice';
import { VirtualDriver, virtualDescriptors } from '../../main/devices/virtual';
import { resetLeaveGuard } from '../state/leaveGuard';
import { useStore } from '../state/store';
import { DeviceConfig } from './DeviceConfig';

/**
 * The device screen over the simulated R85 HE, the owner's requests of
 * 2026-11-27 and 11-29:
 *
 *  - Remap: the onboard-profile picker only where profiles exist (the Base
 *    layer — the Fn layer is one for the whole board), and a search that does
 *    not outlive the pick it was typed for;
 *  - Actuation: the picker on the tabs' row, one row of controls under the
 *    board, and Test keys still watching the board while another window has
 *    the focus;
 *  - the side rail folded by a click on its edge.
 */

const R85HE = virtualDescriptors().find((d) => d.displayName === 'Attack Shark R85 HE')!;

function press(el: Element) {
  fireEvent.pointerDown(el, { button: 0 });
  fireEvent.mouseDown(el, { button: 0 });
  fireEvent.pointerUp(el, { button: 0 });
  fireEvent.mouseUp(el, { button: 0 });
  fireEvent.click(el, { button: 0 });
}
const railButton = (name: string) =>
  [...document.querySelectorAll('.tabrail-nav button')].find(
    (el) => el.textContent?.trim() === name,
  )!;
const layerTab = (name: string) =>
  [...document.querySelectorAll('.title-tabs button')].find(
    (el) => el.textContent?.trim() === name,
  )!;
const boardKey = (label: string) =>
  [...document.querySelectorAll('.kbkey')].find((k) => k.textContent?.trim() === label)!;
const panelButton = (label: string) =>
  [...document.querySelectorAll('.keeps-selection button')].find(
    (b) => b.textContent?.trim() === label,
  ) as HTMLButtonElement;
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.trim().endsWith(label),
  ) as HTMLButtonElement;
const search = () => document.querySelector<HTMLInputElement>('.key-search input')!;
const picker = () => document.querySelector('.profile-switcher-bar');

const board = () =>
  new VirtualDriver({
    descriptor: { ...R85HE, simulated: true },
    channel: {} as never,
    onWarning: () => undefined,
  });

async function open(id: string, section: 'Remap' | 'Actuation', driver = board()) {
  const device = liveDevice(R85HE, id);
  bridgeTo(driver);
  sdMock.setKeyRemap!.mockResolvedValue({ ok: true, verified: 'match' });
  useStore.setState({ devices: [device], activeTabId: `device:${id}` });
  render(<DeviceConfig device={device} />);
  await settle();
  press(railButton(section));
  await settle();
}

/** Typed into the search box, as a keystroke would. */
async function typeSearch(q: string) {
  await act(async () => {
    fireEvent.change(search(), { target: { value: q } });
  });
  expect(search().value).toBe(q);
}

/** Another window takes the focus. */
async function blurWindow() {
  act(() => {
    window.dispatchEvent(new Event('blur'));
  });
  await settle();
}

beforeEach(() => {
  resetSd();
  resetLeaveGuard();
  useStore.setState({ compareProfiles: {} });
});

describe('the Remap section', () => {
  it('has the onboard-profile picker on the Base layer only', async () => {
    await open('r85-picker', 'Remap');
    // It opens on the Fn layer, which no profile changes.
    expect(picker()).toBeNull();
    press(layerTab('Base'));
    await settle();
    expect(picker()).not.toBeNull();
    press(layerTab('Fn layer'));
    await settle();
    expect(picker()).toBeNull();
  });

  it('empties the key search when a pick is cancelled', async () => {
    await open('r85-cancel', 'Remap');
    press(boardKey('CAPS'));
    await settle();
    await typeSearch('esc');
    press(panelButton('Esc'));
    await settle();
    press(panelButton('Cancel'));
    await settle();
    expect(search().value).toBe('');
  });

  it('empties the key search when a pick is applied', async () => {
    await open('r85-apply', 'Remap');
    press(boardKey('CAPS'));
    await settle();
    await typeSearch('esc');
    press(panelButton('Esc'));
    await settle();
    await act(async () => {
      press(panelButton('Apply'));
    });
    await settle();
    expect(sdMock.setKeyRemap).toHaveBeenCalledTimes(1);
    expect(search().value).toBe('');
  });
});

describe('the Actuation section', () => {
  it('puts the profile picker on the tabs’ row, and one row of controls under the board', async () => {
    await open('r85-act-rows', 'Actuation');
    expect(document.querySelector('.pane-head .profile-switcher-bar')).not.toBeNull();
    // No heading of its own over the board…
    expect(document.querySelector('.panel-board-first > h4')).toBeNull();
    // …and the legend on demand, on the row with Reset all, not a line of its own.
    expect(document.querySelector('.kb-legend-trigger')).not.toBeNull();
    expect(document.querySelector('.panel-board-first > .kb-legend')).toBeNull();
    expect(button('Reset all')).toBeTruthy();
  });

  it('keeps Test keys watching the board while another window has the focus', async () => {
    await open('r85-test-blur', 'Actuation');
    press(button('Test keys'));
    await settle();
    expect(sdMock.startTravelStream).toHaveBeenCalled();
    await blurWindow();
    expect(sdMock.stopTravelStream).not.toHaveBeenCalled();
  });

  it('still pauses a selected key’s live view when the window loses the focus', async () => {
    await open('r85-sel-blur', 'Actuation');
    press(boardKey('W'));
    await settle();
    expect(sdMock.startTravelStream).toHaveBeenCalled();
    await blurWindow();
    expect(sdMock.stopTravelStream).toHaveBeenCalled();
  });

  /**
   * Escape drops the selection, which stops the live view — and the board
   * had just reported Escape itself being pressed. The panel stayed on
   * "pressing ESC", and no key after it could replace it (11-29).
   */
  it('leaves no “pressing” key behind when Escape drops the selection', async () => {
    await open('r85-esc', 'Actuation');
    press(boardKey('W'));
    await settle();
    const travel = sdMock.on.mock.calls
      .filter(([channel]) => channel === 'device:travel')
      .at(-1)?.[1] as (p: unknown) => void;
    const esc = R85HE.spec.keyMatrix!.layout!.find((k) => k.label === 'ESC')!.slot!;
    act(() => travel({ id: 'r85-esc', keys: [{ slot: esc, mm: 2 }], complete: true }));
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    await settle();
    expect(document.querySelector('.remap-title')?.textContent).not.toContain('pressing');
  });
});

/**
 * A key pressed to be watched does nothing else: with Space selected, pressing
 * it to see it move used to scroll the page (the owner's report, 12-22).
 */
describe('a key under test on the Actuation tab', () => {
  /** Whether the app would act on this press: nothing took it for itself. */
  const acts = (key: string, code = key, more: object = {}) => {
    const el = document.activeElement ?? document.body;
    const down = fireEvent.keyDown(el, { key, code, ...more });
    fireEvent.keyUp(el, { key, code, ...more });
    return down;
  };
  /** The cap drawn for the key that types this HID usage from the factory. */
  const keyTyping = (usage: number) => {
    const k = R85HE.spec.keyMatrix!.layout!.find((k) => k.code === usage)!;
    return document.querySelector(`.kbkey[data-row="${k.row}"][data-col="${k.col}"]`)!;
  };
  const selected = () => document.querySelectorAll('.kbkey.sel').length;

  it('does nothing while it is the key selected, and the others work as ever', async () => {
    await open('r85-space', 'Actuation');
    expect(acts(' ', 'Space')).toBe(true);
    press(keyTyping(0x2c));
    await settle();
    expect(acts(' ', 'Space')).toBe(false);
    expect(acts('Enter')).toBe(true);
    // Let go of, it is a key like any other again.
    acts('Escape');
    await settle();
    expect(selected()).toBe(0);
    expect(acts(' ', 'Space')).toBe(true);
  });

  it('does nothing even on the control used last: a slider, a switch', async () => {
    await open('r85-slider', 'Actuation');
    press(keyTyping(0x4f));
    await settle();
    const slider = document.querySelector<HTMLInputElement>('.act-cols input[type="range"]')!;
    slider.focus();
    expect(acts('ArrowRight')).toBe(false);
    expect(acts('ArrowLeft')).toBe(true);
  });

  it('leaves the keys to a field being typed in', async () => {
    await open('r85-field', 'Actuation');
    press(keyTyping(0x1e));
    await settle();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    expect(acts('1', 'Digit1')).toBe(true);
    field.remove();
    expect(acts('1', 'Digit1')).toBe(false);
  });

  it('keeps Esc selected when Esc is the key being tried, and lets go of any others with it', async () => {
    await open('r85-esc-key', 'Actuation');
    press(keyTyping(0x29));
    await settle();
    expect(acts('Escape')).toBe(false);
    await settle();
    expect(selected()).toBe(1);
    press(button('Select all'));
    await settle();
    expect(selected()).toBe(R85HE.spec.keyMatrix!.layout!.length);
    expect(acts('Tab')).toBe(false);
    expect(acts('w', 'KeyW', { ctrlKey: true })).toBe(false);
    acts('Escape');
    await settle();
    expect(selected()).toBe(0);
  });

  it('leaves a shortcut alone: Ctrl+W with W selected is not W being tried', async () => {
    await open('r85-chord', 'Actuation');
    press(keyTyping(0x1a));
    await settle();
    expect(acts('w', 'KeyW')).toBe(false);
    expect(acts('w', 'KeyW', { ctrlKey: true })).toBe(true);
  });

  it('goes by what a remapped key types', async () => {
    const space = R85HE.spec.keyMatrix!.layout!.find((k) => k.code === 0x2c)!.slot!;
    const driver = board();
    await driver.setKeyRemap('base', space, '28');
    await open('r85-remapped', 'Actuation', driver);
    press(keyTyping(0x2c));
    await settle();
    expect(acts('Enter')).toBe(false);
    expect(acts(' ', 'Space')).toBe(true);
  });

  it('gives the keys back to someone who moves by the keyboard', async () => {
    await open('r85-by-keyboard', 'Actuation');
    press(keyTyping(0x2c));
    await settle();
    expect(acts('Tab')).toBe(true);
    // The focus is theirs to see now, and Space presses what it is on.
    expect(acts(' ', 'Space')).toBe(true);
    press(keyTyping(0x28));
    await settle();
    expect(acts('Enter')).toBe(false);
  });

  it('holds nothing from behind another tab', async () => {
    await open('r85-behind', 'Actuation');
    press(keyTyping(0x2c));
    await settle();
    act(() => useStore.setState({ activeTabId: 'home' }));
    await settle();
    expect(acts(' ', 'Space')).toBe(true);
    // Nor is the board watched there.
    expect(sdMock.stopTravelStream).toHaveBeenCalled();
  });

  it('takes every key in the Test view, until Esc stops it', async () => {
    await open('r85-test-view', 'Actuation');
    press(layerTab('Test'));
    await settle();
    expect(document.body.textContent).toContain('Esc stops');
    expect(acts(' ', 'Space')).toBe(false);
    expect(acts('Tab')).toBe(false);
    expect(acts('Escape')).toBe(false);
    await settle();
    expect(button('Start test')).toBeTruthy();
    expect(acts(' ', 'Space')).toBe(true);
  });
});

/**
 * Reading every profile for the comparison switches the board through each
 * one, which remounts the pane — and on Actuation the button that opened the
 * dialog sits in that pane. The dialog went with it, before it ever showed
 * (the owner's report, 11-29).
 */
describe('Compare profiles', () => {
  const dialog = () =>
    [...document.querySelectorAll('.modal-head h4')].find(
      (h) => h.textContent === 'Compare profiles',
    );

  it('stays open while reading the profiles remounts the pane', async () => {
    sdMock.snapshotProfiles!.mockReturnValue(new Promise(() => undefined));
    await open('r85-compare', 'Actuation');
    press(
      document.querySelector(
        '.pane-head .profile-switcher-bar button[aria-label="Compare profiles"]',
      )!,
    );
    await settle();
    expect(dialog()).toBeTruthy();
    act(() => useStore.getState().bumpConfigEpoch('r85-compare'));
    await settle();
    expect(dialog()).toBeTruthy();
  });
});

describe('the side rail', () => {
  it('folds by a click on its edge, and has no button at its foot for it', async () => {
    sdMock.setSettings!.mockImplementation(async (p: unknown) => ({
      ...useStore.getState().settings,
      ...(p as object),
    }));
    await open('r85-rail', 'Remap');
    expect(document.querySelector('.tabrail-collapse')).toBeNull();
    const edge = document.querySelector<HTMLButtonElement>('.tabrail-edge')!;
    expect(edge.getAttribute('aria-label')).toBe('Collapse to icons');
    press(edge);
    await settle();
    expect(sdMock.setSettings).toHaveBeenCalledWith({ railCollapsed: true });
  });
});
