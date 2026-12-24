import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { LiveDevice } from '@shared/types/live';
import { resetSd, sdMock } from '../../../../test/lib/sdStub';
import { useStore } from '../../state/store';
import { ActuationTestSection } from './ActuationTestSection';

/**
 * The Test view when the travel stream does not run.
 *
 * The main process used to answer "ok" to every start without asking the
 * board, and gave up on a board that stopped answering without a word — so
 * none of these three could reach the screen, and each looked like a test
 * running with nobody pressing a key.
 */

const device = {
  id: 'kb',
  ui: { keyMatrix: { layout: [{ label: 'A', row: 0, col: 0, slot: 9, x: 0, y: 0 }] } },
} as unknown as LiveDevice;

/** The view's travel listener, to play the main process with. */
const travel = () =>
  sdMock.on.mock.calls.find(([channel]) => channel === 'device:travel')?.[1] as
    ((p: unknown) => void) | undefined;

const view = () => render(<ActuationTestSection device={device} settings={new Map()} />);
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

beforeEach(() => {
  resetSd();
  useStore.setState({ activeTabId: 'device:kb' });
});

describe('the Test view, when the stream does not run', () => {
  it('says a keyboard with no stream has none, and stops offering Start', async () => {
    sdMock.startTravelStream.mockResolvedValue({ ok: false, unsupported: true, error: 'none' });
    view();
    await screen.findByText('This keyboard has no live travel stream.');
    expect(button('Start test').disabled).toBe(true);
  });

  it('says a start the board refused failed, and lets it be tried again', async () => {
    sdMock.startTravelStream.mockResolvedValue({ ok: false, error: 'write failed' });
    view();
    await screen.findByText(/did not start its live travel stream/);
    expect(button('Start test').disabled).toBe(false);

    sdMock.startTravelStream.mockResolvedValue({ ok: true });
    await userEvent.click(button('Start test'));
    expect(screen.queryByText(/did not start/)).toBeNull();
    expect(button('Stop test')).toBeTruthy();
  });

  it('says so when the stream ends by itself, and withdraws from it', async () => {
    sdMock.startTravelStream.mockResolvedValue({ ok: true });
    view();
    await waitFor(() => expect(travel()).toBeTruthy());
    act(() => travel()!({ id: 'kb', raw: '', keys: [], complete: false, ended: true }));
    await screen.findByText(/stopped answering/);
    expect(button('Start test').disabled).toBe(false);
    expect(sdMock.stopTravelStream).toHaveBeenCalledWith('kb', expect.any(Number));
  });
});

describe('the Test view, judging a press', () => {
  it('holds a key whose release point is deeper than its actuation (the R85 HE default)', async () => {
    sdMock.startTravelStream.mockResolvedValue({ ok: true });
    const settings = new Map([
      [
        9,
        { row: 0, col: 0, actuationMm: 2.0, releaseMm: 2.8, rapidTrigger: false, mode: 'normal' },
      ],
    ]) as never;
    render(<ActuationTestSection device={device} settings={settings} />);
    await waitFor(() => expect(travel()).toBeTruthy());
    const sample = (mm: number) =>
      act(() => travel()!({ id: 'kb', raw: '', keys: [{ slot: 9, mm }], complete: true }));
    sample(2.1);
    sample(2.5);
    // Still held between the two points: it counts as actuated.
    await screen.findByText(/Actuated:\s*A/);
    sample(1.5);
    // Up past both: no key named, and the pill hidden — kept in its place so
    // the heading does not change height (the owner's report, 11-29).
    await waitFor(() => expect(screen.queryByText(/Actuated:\s*A/)).toBeNull());
    expect(document.querySelector('.act-test-status .pill')?.classList.contains('is-idle')).toBe(
      true,
    );
  });
});
