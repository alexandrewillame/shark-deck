import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { bridgeTo, liveDevice, settle } from '../../../test/lib/simDevice';
import { bekenDescriptorFor, bekenReceiverDescriptor } from '../../main/devices/catalog/beken-mice';
import { BekenX8SeMouse } from '../../main/devices/drivers/beken-8k-mouse';
import { configTabs } from './index';

/**
 * The X8 SE's settings, drawn from what its own driver reads — report 10 as
 * its owner's X8 SE answered it when the vendor software opened
 * (beken-8k-mouse.test.ts, issue #10) — rather than from the simulated
 * device, through the receiver and on its cable.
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
  `0a 80 01 08 f7 01 01 3f 00 20 01 0a 38 4b bc c7 01 01 ${'00 '.repeat(8)}03 ${RGB} 00 ac 0f ` +
    '00 13 08 00 ff 00 0d 02 29 01 ' +
    '02 00 00 03 00 00 04 00 00 0d 00 00 11 00 45 12 00 11 3c 00 00 ' +
    '01 00 00 '.repeat(9) +
    '0a 00 00 09 00 00 e7' +
    ' 00'.repeat(8),
);
const READY = bytes('a0 01 00 00 00 00 00 00');

/** The X8 SE's driver over a mouse that answers report 10 as recorded. */
function x8se(cable: boolean) {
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
    descriptorRelease: 0x1108,
  };
  const descriptor = cable ? bekenDescriptorFor(0x2120)! : bekenReceiverDescriptor(0x02);
  const store = new Map<string, unknown>();
  const driver = new BekenX8SeMouse({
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
  describe(`the X8 SE ${cable ? 'on its cable' : 'through its receiver'}`, () => {
    const { descriptor } = x8se(cable);
    const tabs = configTabs(liveDevice(descriptor, 'x8se-tabs'));

    it('has its settings tabs, and no lighting', () => {
      const ids = tabs.map((t) => t.id);
      expect(ids).toEqual(expect.arrayContaining(['profile', 'buttons']));
      expect(ids).not.toContain('lighting');
    });

    for (const tab of tabs) {
      it(`opens its ${tab.id} tab on what its driver reads`, async () => {
        const { driver } = x8se(cable);
        bridgeTo(driver as never);
        const Tab = tab.component;
        const { container } = render(<Tab device={liveDevice(descriptor, `x8se-${tab.id}`)} />);
        await settle();
        expect(container.textContent).not.toContain("Couldn't read this from the device.");
        expect(container.textContent?.length).toBeGreaterThan(0);
      });
    }
  });
}
