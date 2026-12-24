import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MagneticKeySettings } from '@shared/types/keyboard-settings';
import type { LiveDevice, WriteResult } from '@shared/types/live';
import { resetSd, sdMock } from '../../../test/lib/sdStub';
import { bridgeTo, liveDevice, settle } from '../../../test/lib/simDevice';
import { VirtualDriver, virtualDescriptors } from '../../main/devices/virtual';
import { resetLeaveGuard } from '../state/leaveGuard';
import { useStore } from '../state/store';
import { WholeBoardActuation } from '../tabs/keyboard/WholeBoardActuation';
import { DeviceConfig } from './DeviceConfig';

/**
 * A change the keyboard did not take: the screen goes back to what the board
 * holds, and the next change does not count on the one that was lost. Every
 * write names what the keys held before, and the driver leaves out what that
 * says is unchanged.
 */

const R85HE = virtualDescriptors().find((d) => d.model === 'attack-shark-r85he')!;
const OK: WriteResult = { ok: true, verified: 'match' };
const NO: WriteResult = { ok: false, verified: 'unverified', error: 'no answer' };

let vd: VirtualDriver;
/** What each write of several keys was given: the keys, and what they held. */
let sent: { keys: MagneticKeySettings[]; before?: MagneticKeySettings[] }[] = [];
let answer: WriteResult = OK;

beforeEach(() => {
  resetSd();
  resetLeaveGuard();
  useStore.setState({ compareProfiles: {}, toasts: [] });
  sent = [];
  answer = OK;
  vd = new VirtualDriver({
    descriptor: { ...R85HE, simulated: true },
    channel: {} as never,
    onWarning: () => undefined,
  });
  bridgeTo(vd);
  sdMock.setMagneticKeys!.mockImplementation(
    async (_id: unknown, keys: MagneticKeySettings[], before?: MagneticKeySettings[]) => {
      sent.push({ keys, before });
      if (answer.ok) await vd.setMagneticKeys(keys);
      return answer;
    },
  );
});

async function open(id: string, section: 'Remap' | 'Actuation', over: Partial<LiveDevice> = {}) {
  const device = { ...liveDevice(R85HE, id), ...over };
  useStore.setState({ devices: [device], activeTabId: `device:${id}` });
  render(<DeviceConfig device={device} />);
  await settle();
  fireEvent.click(
    [...document.querySelectorAll('.tabrail-nav button')].find(
      (b) => b.textContent?.trim() === section,
    )!,
  );
  await settle();
}
const click = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
};
const row = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('.row')].find(
    (r) => r.querySelector('.label')?.textContent?.trim() === label,
  )!;

describe('Actuation', () => {
  /** Rapid trigger on or off, as the Key panel shows it. */
  const rapid = () => within(row('Rapid Trigger')).getByRole('button', { pressed: true });
  const setRapid = async (to: 'On' | 'Off') => {
    fireEvent.click(within(row('Rapid Trigger')).getByRole('button', { name: to }));
    await settle();
  };

  it('shows what the board holds after a change it refused, and sends the next in full', async () => {
    await open('kb-refused', 'Actuation');
    await click('Select all');
    const was = rapid().textContent;
    const other = was === 'On' ? 'Off' : 'On';

    answer = NO;
    sdMock.readMagnetic!.mockResolvedValueOnce([]); // nor does it say what it holds
    await setRapid(other);
    expect(sent.at(-1)!.before).toHaveLength(sent.at(-1)!.keys.length);

    // Not known to hold anything now, so nothing is left out of the next one…
    await setRapid(was as 'On' | 'Off');
    expect(sent.at(-1)!.before).toBeUndefined();
    // …after which it answered, and the screen is the board again.
    expect(rapid().textContent).toBe(was);

    answer = OK;
    await setRapid(other);
    expect(sent.at(-1)!.before!.every((k) => k.rapidTrigger === (was === 'On'))).toBe(true);
    expect(rapid().textContent).toBe(other);
  });

  it('sends a sensitivity typed in at once, not at the next click', async () => {
    await open('kb-typed', 'Actuation');
    await click('Select all');
    await setRapid('On');
    sent = [];
    fireEvent.click(screen.getByRole('button', { name: 'RT sensitivity' }));
    const box = document.querySelector<HTMLInputElement>('.editable-number-popover input')!;
    fireEvent.change(box, { target: { value: '0.5' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.keys[0]).toMatchObject({ rtPressMm: 0.5, rtReleaseMm: 0.5 });
  });
});

describe('Actuation of a board whose keys are not known', () => {
  const device = liveDevice(R85HE, 'kb-whole');
  const whole = async () => {
    render(<WholeBoardActuation device={device} />);
    await settle();
  };
  const type = (label: string, value: string) => {
    fireEvent.click(screen.getByRole('button', { name: label }));
    const box = document.querySelector<HTMLInputElement>('.editable-number-popover input')!;
    fireEvent.change(box, { target: { value } });
    fireEvent.keyDown(box, { key: 'Enter' });
  };
  const sentAfterAWhile = async () => {
    await act(async () => {
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
    });
    await settle();
    return sent.at(-1)!;
  };

  it('sends two quick changes as both, from what the board held before either', async () => {
    const held = await vd.readMagnetic();
    await whole();
    type('Actuation', '1.5');
    type('Bottom dead zone', '0.3');
    const { keys, before } = await sentAfterAWhile();
    expect(sent).toHaveLength(1);
    expect(keys[0]).toMatchObject({ actuationMm: 1.5, deadZoneBottomMm: 0.3 });
    expect(before).toEqual(held);
  });

  it('goes back to the board’s own after one it refused, and sends the next in full', async () => {
    await whole();
    const was = screen.getByRole('button', { name: 'Actuation' }).textContent;
    answer = NO;
    type('Actuation', '1.5');
    await sentAfterAWhile();
    expect(screen.getByRole('button', { name: 'Actuation' }).textContent).toBe(was);

    sent = [];
    answer = OK;
    type('Actuation', '2.5');
    expect((await sentAfterAWhile()).before).toBeUndefined();
    sent = [];
    type('Actuation', '3');
    expect((await sentAfterAWhile()).before![0]!.actuationMm).toBe(2.5);
  });
});

describe('the profile picker', () => {
  it('goes back to the profile the device is on when it did not switch', async () => {
    await open('kb-switch', 'Actuation');
    const picker = document.querySelector<HTMLSelectElement>('.profile-switcher-bar select')!;
    sdMock.setActiveProfile!.mockResolvedValue(NO);
    fireEvent.change(picker, { target: { value: '3' } });
    await settle();
    expect(sdMock.setActiveProfile).toHaveBeenCalledWith('kb-switch', 3);
    expect(picker.value).toBe('1');
  });
});

describe('Remap', () => {
  const press = (el: Element) => {
    fireEvent.pointerDown(el, { button: 0 });
    fireEvent.mouseDown(el, { button: 0 });
    fireEvent.pointerUp(el, { button: 0 });
    fireEvent.mouseUp(el, { button: 0 });
    fireEvent.click(el, { button: 0 });
  };
  const boardKey = (label: string) =>
    [...document.querySelectorAll('.kbkey')].find((k) => k.textContent?.trim() === label)!;

  it('keeps the pick to try again when the board did not take it', async () => {
    await open('kb-remap', 'Remap');
    press(boardKey('CAPS'));
    await settle();
    fireEvent.keyDown(document.body, { key: 'a', code: 'KeyA' });
    await settle();
    sdMock.setKeyRemap!.mockResolvedValue(NO);
    await click('Apply');
    expect(sdMock.setKeyRemap).toHaveBeenCalledTimes(1);
    sdMock.setKeyRemap!.mockResolvedValue(OK);
    await click('Apply');
    expect(sdMock.setKeyRemap!.mock.calls[1]).toEqual(sdMock.setKeyRemap!.mock.calls[0]);
    expect(screen.queryByRole('button', { name: 'Apply' })).toHaveProperty('disabled', true);
  });

  it('holds the menu while it resets every key', async () => {
    const slot = R85HE.spec.keyMatrix!.layout!.find((k) => k.label === 'CAPS')!.slot!;
    await vd.setKeyRemap('base', slot, '4');
    let done!: (r: WriteResult) => void;
    sdMock.setKeyRemap!.mockReturnValue(new Promise((r) => (done = r)));
    await open('kb-reset', 'Remap');
    fireEvent.click(
      [...document.querySelectorAll('.title-tabs button')].find((b) => b.textContent === 'Base')!,
    );
    await settle();
    await click(/^Reset all/);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Reset/ }));
    await settle();
    expect(document.querySelector('.busy-scrim')).not.toBeNull();
    await act(async () => done(OK));
    await settle();
    expect(document.querySelector('.busy-scrim')).toBeNull();
  });
});
