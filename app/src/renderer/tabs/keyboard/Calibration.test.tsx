import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LightingSettings, PerKeyColor } from '@shared/types/lighting';
import { bridgeTo, liveDevice, settle } from '../../../../test/lib/simDevice';
import { sdMock } from '../../../../test/lib/sdStub';
import { VirtualDriver, virtualDescriptors } from '../../../main/devices/virtual';
import { useStore } from '../../state/store';
import { CALIBRATION_PAINT_MS } from './calibrationLights';
import { MagneticSection } from './MagneticSection';

/**
 * Calibration lights the keys still to press, over whatever the board shows,
 * and puts that back when it closes. The colours painted on its keys are the
 * board's only copy.
 *
 * The board here answers nothing about its lighting while it learns its keys:
 * harsher than an R98 HE, which only misses what it is asked while it saves
 * (USERPIC_SAVE_MS). Read then, what it showed was never known.
 */
// The guidance is repainted twice a second: these wait for it, on slow machines too.
describe('calibrating the switches', { timeout: 20_000 }, () => {
  const descriptor = virtualDescriptors().find((d) => d.model === 'attack-shark-r85he')!;
  const slots = descriptor.spec.keyMatrix!.layout!.map((k) => k.slot!);
  const OK = { ok: true, verified: 'match' };
  const WHITE = [255, 255, 255];
  const PAINTED: PerKeyColor[] = [
    { index: 9, color: [255, 0, 0] },
    { index: 15, color: [0, 40, 200] },
  ];
  const SHOWN: LightingSettings = {
    zone: 'keyboard',
    effect: 'Custom (per-key)',
    speed: 100,
    brightness: 25,
    color: [0, 200, 200],
    enabled: true,
  };
  /** What the board holds, and whether it is learning its keys. */
  let board: { keys: PerKeyColor[]; lighting: LightingSettings; learning: boolean };
  /** How many colour writes it loses, and reads it does not answer, from now. */
  let deaf = 0;
  let silent = 0;
  /** What was seen on the keys, one entry a change: the effect hides the colours, or shows them. */
  let looks: string[] = [];
  const look = () => {
    const { effect, enabled, brightness, color } = board.lighting;
    const keys = board.keys.map((k) => `${k.index}:${k.color.join()}`).join(' ');
    const shown = !enabled
      ? 'dark'
      : isWhite(board.keys) && effect === SHOWN.effect
        ? `white at ${brightness}`
        : effect === SHOWN.effect
          ? `${keys} at ${brightness}`
          : effect === 'Always On' && color.join() === WHITE.join()
            ? `white at ${brightness}`
            : `${effect} at ${brightness}`;
    if (looks.at(-1) !== shown) looks.push(shown);
  };

  const SOON = { timeout: 4000 };

  /** The colours a device was sent, one entry a write. */
  const sent = (id: string) =>
    sdMock.setPerKeyLighting!.mock.calls.filter((c) => c[0] === id).map((c) => c[1]);
  const isWhite = (keys: PerKeyColor[]) =>
    keys.length === slots.length && keys.every((k) => k.color.join() === WHITE.join());
  const expectAsBefore = () =>
    waitFor(() => {
      expect(board).toEqual({ keys: PAINTED, lighting: SHOWN, learning: false });
    }, SOON);

  const open = async (id: string) => {
    const view = render(<MagneticSection device={liveDevice(descriptor, id)} />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Recalibrate' }));
    await settle();
    return view;
  };
  /** Keys pressed to the bottom, as the board reports them: one list a sample. */
  const report = (id: string, ...samples: number[][]) =>
    act(async () => {
      for (const pressed of samples) {
        const keys = pressed.map((slot) => ({ slot, mm: 3.9 }));
        for (const [event, heard] of sdMock.on!.mock.calls)
          if (event === 'device:travel') heard({ id, raw: '', keys, complete: true });
      }
    });
  /** Press keys, and wait for the guidance to put them out. */
  const press = async (id: string, pressed: number[]) => {
    const before = sent(id).length;
    await report(id, pressed);
    await waitFor(() => expect(sent(id).length).toBeGreaterThan(before), SOON);
  };
  const click = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name }));
    await settle();
  };

  beforeEach(() => {
    board = { keys: PAINTED, lighting: SHOWN, learning: false };
    deaf = 0;
    silent = 0;
    looks = [];
    bridgeTo(
      new VirtualDriver({
        descriptor: { ...descriptor, simulated: true },
        channel: {} as never,
        onWarning: () => undefined,
      }),
    );
    sdMock.setMagneticCalibration!.mockImplementation(async (_id: unknown, half: unknown) => {
      board.learning = half === 'zero';
      return OK;
    });
    sdMock.readLighting!.mockImplementation(async () => (board.learning ? [] : [board.lighting]));
    sdMock.readPerKeyLighting!.mockImplementation(async () =>
      board.learning || silent-- > 0 ? null : board.keys.filter((k) => k.color.some(Boolean)),
    );
    sdMock.setPerKeyLighting!.mockImplementation(
      async (_id: unknown, keys: PerKeyColor[], opts?: { brightness?: number }) => {
        if (deaf > 0) deaf--;
        else {
          board.keys = keys;
          look();
          if (opts?.brightness)
            board.lighting = {
              ...board.lighting,
              brightness: opts.brightness,
              effect: SHOWN.effect,
            };
          look();
        }
        return OK;
      },
    );
    sdMock.setLighting!.mockImplementation(async (_id: unknown, l: LightingSettings) => {
      board.lighting = l;
      look();
      return OK;
    });
  });

  it('lights every key white, puts out the ones pressed, and puts all back at the end', async () => {
    await open('cal-1');
    expect(isWhite(board.keys)).toBe(true);
    await press('cal-1', [slots[0]!]);
    expect(board.keys.filter((k) => k.color.join() === '0,0,0').map((k) => k.index)).toEqual([
      slots[0],
    ]);
    await press('cal-1', slots);
    expect(board.keys.every((k) => k.color.join() === '0,0,0')).toBe(true);
    await click('Finish');
    await expectAsBefore();
  });

  // Each repaint is saved by the board, and seen as a flicker.
  it('puts out together the keys pressed between two repaints', async () => {
    await open('cal-12');
    const [a, b, c] = slots;
    await report('cal-12', [a!], [b!], [c!]);
    expect(screen.getByText(/^3 of/)).toBeTruthy();
    await waitFor(() => expect(sent('cal-12').length).toBeGreaterThan(1), SOON);
    const out = sent('cal-12')[1].filter((k: PerKeyColor) => k.color.join() === '0,0,0');
    expect(out.map((k: PerKeyColor) => k.index)).toEqual([a, b, c]);
  });

  it('puts all back when it is cancelled, and when Escape closes it', async () => {
    await open('cal-2');
    expect(isWhite(board.keys)).toBe(true);
    await click('Cancel');
    await expectAsBefore();
    await click('Recalibrate');
    expect(isWhite(board.keys)).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    await expectAsBefore();
  });

  it('puts another effect back, with the colours under it', async () => {
    board.lighting = { ...SHOWN, effect: 'Wave', brightness: 50 };
    await open('cal-3');
    expect(board.lighting.effect).toBe(SHOWN.effect);
    await click('Cancel');
    await waitFor(() => {
      expect(board.lighting).toEqual({ ...SHOWN, effect: 'Wave', brightness: 50 });
      expect(board.keys).toEqual(PAINTED);
    });
  });

  // Its effect and its colours are two commands. Seen between them, the
  // guidance was first white at the board's own brightness, then bright; and
  // on the way back dimmed first, then changed colour (the user, 2026-12-31).
  it.each([
    [
      'the colours painted on its keys',
      SHOWN,
      ['white at 100', 'dark', '9:255,0,0 15:0,40,200 at 25'],
    ],
    [
      'another effect',
      { ...SHOWN, effect: 'Wave', brightness: 50 },
      ['white at 100', 'Wave at 50'],
    ],
    ['nothing: lights off', { ...SHOWN, effect: 'Off', enabled: false }, ['white at 100', 'dark']],
  ] as const)('goes white, and back to %s, in one step each', async (what, lighting, seen) => {
    board.lighting = lighting;
    const id = `cal-look-${what}`;
    await open(id);
    await click('Cancel');
    await waitFor(() => expect(board).toEqual({ keys: PAINTED, lighting, learning: false }), SOON);
    expect(looks).toEqual(seen);
  });

  it('does not leave the keys dark when their colours could not be sent', async () => {
    await open('cal-13');
    sdMock.setPerKeyLighting!.mockRejectedValueOnce(new Error('lost'));
    await click('Cancel');
    await waitFor(() => expect(board.lighting).toEqual(SHOWN), SOON);
  });

  // It says nothing when it did not take a write.
  it('sends it again to a board that did not take it', async () => {
    await open('cal-4');
    deaf = 2;
    await click('Cancel');
    await waitFor(() => expect(board.keys).toEqual(PAINTED), SOON);
    expect(deaf).toBe(0);
  });

  // Each write changes the lights: sent again and again, they flickered.
  it('sends it once, to a board slow to answer', async () => {
    await open('cal-11');
    const before = sent('cal-11').length;
    sdMock.setLighting!.mockClear();
    silent = 2;
    await click('Cancel');
    await waitFor(() => expect(silent).toBeLessThan(0), SOON);
    await settle();
    expect(board).toEqual({ keys: PAINTED, lighting: SHOWN, learning: false });
    expect(sent('cal-11')).toHaveLength(before + 1);
    // Off, then its own again once its colours are back.
    expect(sdMock.setLighting!.mock.calls.map((c) => c[1].enabled)).toEqual([false, true]);
  });

  // Two writes under way can land in either order: the guidance second would
  // leave the keys black.
  it('puts it back only once the last guidance has landed', async () => {
    await open('cal-5');
    let landed!: () => void;
    sdMock.setPerKeyLighting!.mockImplementationOnce(
      () => new Promise((res) => (landed = () => res(OK))),
    );
    await press('cal-5', [slots[0]!]);
    const before = sent('cal-5').length;
    await click('Cancel');
    expect(sent('cal-5')).toHaveLength(before);
    landed();
    await expectAsBefore();
  });

  // What it would read meanwhile is the guidance.
  it('starts again only once the lighting is back', async () => {
    await open('cal-6');
    let landed!: () => void;
    sdMock.setPerKeyLighting!.mockImplementationOnce(
      (_id: unknown, keys: PerKeyColor[]) =>
        new Promise((res) => {
          landed = () => {
            board.keys = keys;
            res(OK);
          };
        }),
    );
    await click('Cancel');
    await click('Recalibrate');
    expect(board.learning).toBe(false);
    landed();
    await waitFor(() => expect(board.learning).toBe(true));
    await settle();
    expect(isWhite(board.keys)).toBe(true);
    await click('Cancel');
    await expectAsBefore();
  });

  // The device is published anew on every change of its state.
  it('leaves the guidance alone when the state of the device changes', async () => {
    const view = await open('cal-7');
    view.rerender(<MagneticSection device={structuredClone(liveDevice(descriptor, 'cal-7'))} />);
    await settle();
    expect(sent('cal-7')).toHaveLength(1);
    expect(looks).toEqual(['white at 100']);
  });

  // Its guidance is repainted on a timer, which nothing would stop any more.
  it('repaints nothing once it was closed during its first paint', async () => {
    let painted!: () => void;
    sdMock.setPerKeyLighting!.mockImplementationOnce(
      () => new Promise((res) => (painted = () => res(OK))),
    );
    const timers = vi.spyOn(globalThis, 'setInterval');
    await open('cal-8');
    await click('Cancel');
    timers.mockClear();
    painted();
    await settle();
    // Testing Library polls on an interval of its own: only the guidance's counts.
    expect(timers.mock.calls.filter(([, ms]) => ms === CALIBRATION_PAINT_MS)).toEqual([]);
    timers.mockRestore();
  });

  it('says so when the board could not be told it is over', async () => {
    await open('cal-9');
    sdMock.setMagneticCalibration!.mockRejectedValue(new Error('unplugged'));
    await click('Cancel');
    expect(
      useStore
        .getState()
        .toasts.map((x) => x.text)
        .join(),
    ).toContain('unplugged');
  });

  it('paints nothing over colours the board never tells, and calibrates all the same', async () => {
    sdMock.readPerKeyLighting!.mockResolvedValue(null);
    await open('cal-10');
    await waitFor(() => expect(board.learning).toBe(true), SOON);
    await click('Cancel');
    expect(board.learning).toBe(false);
    expect(sent('cal-10')).toEqual([]);
  });
});
