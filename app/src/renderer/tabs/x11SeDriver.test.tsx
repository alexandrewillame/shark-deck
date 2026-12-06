import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { bridgeTo, liveDevice, settle } from '../../../test/lib/simDevice';
import { bekenDescriptorFor, bekenReceiverDescriptor } from '../../main/devices/catalog/beken-mice';
import { BekenX11SeMouse } from '../../main/devices/drivers/beken-8k-mouse';
import { configTabs } from './index';

/**
 * The X11 SE's settings, drawn from what its own driver reads — report 10 as
 * its owner's X11 SE answered it when the vendor software opened
 * (beken-8k-mouse.test.ts) — rather than from the simulated device, through
 * the receiver and on its cable.
 */
const bytes = (hex: string) =>
  Uint8Array.from(
    hex
      .trim()
      .split(/\s+/)
      .map((h) => parseInt(h, 16)),
  );
const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02';
const AT_START = bytes(
  `0a 80 01 01 fe 00 00 3f 00 00 12 15 17 12 15 17 ${'00 '.repeat(10)}06 ${RGB} 00 f6 0d ` +
    '00 03 a8 00 00 ff 02 04 b0 01 ' +
    '02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 0d 00 00 06 00 00 05 00 00 ' +
    '01 00 00 '.repeat(8) +
    '09 00 00 0a 00 00 3e' +
    ' 00'.repeat(8),
);
const READY = bytes('a0 01 00 00 00 00 00 00');

/** The X11 SE's driver over a mouse that answers report 10 as recorded. */
function x11se(cable: boolean) {
  const io = {
    write: async () => undefined,
    read: async () => null,
    readFeature: async (id: number) => (id === 0xa0 ? READY : id === 0x0a ? AT_START : null),
    readInput: async () => null,
    request: async () => null,
  };
  const channel = {
    transaction: <T,>(fn: (x: typeof io) => Promise<T>) => fn(io),
    write: io.write,
    readEvent: async () => null,
    descriptorRelease: 0x0110,
  };
  const descriptor = cable ? bekenDescriptorFor(0x2125)! : bekenReceiverDescriptor(0x07);
  const store = new Map<string, unknown>();
  const driver = new BekenX11SeMouse({
    descriptor,
    channel: channel as never,
    onWarning: () => undefined,
    state: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => void store.set(k, v),
    },
  });
  Object.assign(driver as unknown as Record<string, number>, {
    readWaitMs: 0,
    resendMs: 0,
    macroGapMs: 0,
  });
  return { descriptor, driver };
}

for (const cable of [false, true]) {
  describe(`the X11 SE ${cable ? 'on its cable' : 'through its receiver'}`, () => {
    const { descriptor } = x11se(cable);
    const tabs = configTabs(liveDevice(descriptor, 'x11se-tabs'));

    it('has its settings tabs, and no lighting', () => {
      const ids = tabs.map((t) => t.id);
      expect(ids).toEqual(expect.arrayContaining(['profile', 'buttons']));
      expect(ids).not.toContain('lighting');
    });

    for (const tab of tabs) {
      it(`opens its ${tab.id} tab on what its driver reads`, async () => {
        const { driver } = x11se(cable);
        bridgeTo(driver as never);
        const Tab = tab.component;
        const { container } = render(<Tab device={liveDevice(descriptor, `x11se-${tab.id}`)} />);
        await settle();
        expect(container.textContent).not.toContain("Couldn't read this from the device.");
        expect(container.textContent?.length).toBeGreaterThan(0);
      });
    }
  });
}
