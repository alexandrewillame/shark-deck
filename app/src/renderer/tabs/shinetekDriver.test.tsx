import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { hexOf } from '../../../test/lib/bekenMouse';
import { bridgeTo, liveDevice, settle } from '../../../test/lib/simDevice';
import { sdMock } from '../../../test/lib/sdStub';
import { x98Cable, x98Receiver } from '../../main/devices/catalog/shinetek-keyboards';
import { ShinetekKeyboard } from '../../main/devices/drivers/shinetek-keyboard';
import { clearDeviceCache } from '../state/deviceCache';
import { configTabs } from './index';
import { KeyRemapSection } from './keyboard/KeyRemapSection';

/**
 * The X98's settings, drawn from its own driver — a keyboard that answers its
 * status and nothing else — and what its controls send. The frames are its
 * owner's recording's (drivers/shinetek-keyboard.test.ts).
 */
const sent: string[] = [];
/** Every write the panes make, through the driver. */
function attach(descriptor = x98Receiver(false)) {
  const waiting: Uint8Array[] = [];
  const io = {
    write: async (f: Uint8Array) => {
      if (f[5] === 0x0e) {
        waiting.push(Uint8Array.from([0xaa, 0x55, 0xcc, 0x33, 0x0e, 0x4f, 0x01]));
      } else sent.push(hexOf(f.slice(5)).replace(/( 00)+$/, ''));
    },
    readInput: async () => waiting.shift() ?? null,
  };
  const drv = new ShinetekKeyboard({
    descriptor,
    channel: { transaction: (fn: (x: typeof io) => unknown) => fn(io) } as never,
    onWarning: () => undefined,
  });
  (drv as unknown as { gaps: object }).gaps = { part: 0, macro: 0, key: 0, reset: 0 };
  bridgeTo(drv as never);
  sdMock.setLighting!.mockImplementation((_id, l) => drv.setLighting(l as never));
  sdMock.setDebounce!.mockImplementation((_id, v) => drv.setDebounce(v as number));
  sdMock.setKeyboardOptions!.mockImplementation((_id, o) => drv.setKeyboardOptions(o as never));
  sdMock.setPower!.mockImplementation((_id, p) => drv.setPower(p as never));
  return drv;
}
const open = async (id: string, descriptor = x98Receiver(false)) => {
  const device = liveDevice(descriptor, `x98-${id}`);
  const Tab = configTabs(device).find((t) => t.id === id)!.component;
  const { container } = render(<Tab device={device} />);
  await settle();
  return container;
};

describe('the X98', () => {
  beforeEach(() => {
    cleanup();
    clearDeviceCache();
    sent.length = 0;
    attach();
  });

  it.each(['profile', 'keys', 'macros', 'lighting', 'device'])(
    'opens its %s tab on what its driver reads, and sends nothing',
    async (id) => {
      const container = await open(id);
      expect(container.textContent).not.toContain("Couldn't read this from the device.");
      expect(container.textContent?.length).toBeGreaterThan(0);
      expect(sent).toEqual([]);
    },
  );

  it('has no profile, polling rate or side light: it has none', () => {
    const ids = configTabs(liveDevice(x98Cable(), 'x')).map((t) => t.id);
    expect(ids).toEqual(['profile', 'keys', 'macros', 'lighting', 'device']);
  });

  it('offers its own nineteen effects, seven colours and Rainbow', async () => {
    await open('lighting');
    const effects = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(effects.map((e) => e.textContent)).toHaveLength(20); // and Off
    expect(screen.queryByText('Mountain Wave')).toBeNull();
    const colours = within(screen.getByRole('radiogroup')).getAllByRole('radio');
    expect(colours.map((c) => c.getAttribute('aria-label'))).toEqual([
      ...['Red', 'Green', 'Blue', 'Yellow', 'Magenta', 'Cyan', 'White', 'Rainbow'],
    ]);
    expect(colours.at(-1)!.getAttribute('aria-checked')).toBe('true');
    // It reports nothing, so there is nothing to read from it.
    expect(screen.queryByText('Read from keyboard')).toBeNull();
    expect(screen.queryByText('Direction')).toBeNull();
  });

  it('sends the effect and the colour picked, as recorded', async () => {
    await open('lighting');
    fireEvent.click(screen.getByRole('option', { name: 'Always On' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Blue' }));
    expect(sent).toEqual([]); // nothing before Apply
    fireEvent.click(screen.getByText('Apply to keyboard'));
    await settle();
    expect(sent).toEqual(['07 06 04 03 00 02']);
  });

  it('shows no colour for an effect with its own', async () => {
    await open('lighting');
    fireEvent.click(screen.getByRole('option', { name: 'Starry Dots' }));
    expect(screen.queryByRole('radiogroup')).toBeNull();
    fireEvent.click(screen.getByText('Apply to keyboard'));
    await settle();
    expect(sent).toEqual(['07 01 04 03 00 07']);
  });

  it('gives the key response in the milliseconds of its connection', async () => {
    await open('profile');
    fireEvent.click(screen.getByText('7–8 ms'));
    await settle();
    expect(sent).toEqual(['0d 02']);
    cleanup();
    clearDeviceCache();
    await open('profile', x98Cable());
    expect(screen.getByText('4–5 ms')).toBeTruthy();
    expect(screen.queryByText('7–8 ms')).toBeNull();
  });

  it('switches the Fn key, where another keyboard has its Fn row layout', async () => {
    await open('profile');
    expect(screen.queryByText('macOS')).toBeNull();
    fireEvent.click(screen.getByText('Press to switch'));
    await settle();
    expect(sent).toEqual(['10 01']);
  });

  it('draws its fixed Fn keys reserved, and offers no way to turn a key off', async () => {
    for (const layer of ['fn', 'base'] as const) {
      const { container, unmount } = render(
        <KeyRemapSection device={liveDevice(x98Receiver(false), `x98-${layer}`)} layer={layer} />,
      );
      await settle();
      const red = [...container.querySelectorAll<HTMLElement>('.kbkey')].filter((k) =>
        k.outerHTML.includes('var(--red)'),
      );
      expect(red, layer).toHaveLength(layer === 'fn' ? 17 : 1);
      expect(screen.queryByText('Disable key')).toBeNull();
      expect(screen.queryByText('Clear remap')).toBeNull();
      expect(screen.getByRole<HTMLButtonElement>('button', { name: /Reset all/ }).disabled).toBe(
        true,
      );
      unmount();
    }
  });

  it('offers only the media keys it has', async () => {
    render(<KeyRemapSection device={liveDevice(x98Cable(), 'x98-media')} layer="base" />);
    await settle();
    expect(screen.getByLabelText('Volume +')).toBeTruthy();
    expect(screen.getByLabelText('Calculator')).toBeTruthy();
    expect(screen.queryByLabelText('Screen brightness +')).toBeNull();
  });

  it('builds a macro of keys alone', async () => {
    await open('macros');
    expect(screen.getByText('Key')).toBeTruthy();
    expect(screen.queryByText('Mouse')).toBeNull();
  });
});
