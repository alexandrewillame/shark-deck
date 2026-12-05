import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { bridgeTo, liveDevice, settle } from '../../../test/lib/simDevice';
import { bekenReceiverDescriptor } from '../../main/devices/catalog/beken-mice';
import { BekenR1Mouse } from '../../main/devices/drivers/beken-8k-mouse';
import { configTabs } from './index';

/**
 * The R1's settings, drawn from what its own driver reads — the four blocks
 * its owner's R1 answered as the vendor software opened (beken-8k-mouse.test.ts)
 * — rather than from the simulated device.
 */
const bytes = (hex: string) =>
  Uint8Array.from(
    hex
      .trim()
      .split(/\s+/)
      .map((h) => parseInt(h, 16)),
  );
const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02';
const AT_START: Record<number, Uint8Array> = {
  0x04: bytes(
    `04 3a 01 00 00 3f 20 20 12 25 38 4b 75 d3 00 00 00 00 00 00 00 00 00 00 03 ${RGB} 0f b9 00 00 00 00`,
  ),
  0x05: bytes('05 11 01 00 03 a8 00 ff 00 0a 02 01 b6 00 00'),
  0x06: bytes('06 0b 01 01 fe 00 00 00 00'),
  0x08: bytes(
    '08 3d 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 ' +
      '01 00 00 '.repeat(8) +
      '09 00 00 0a 00 00 00 87',
  ),
};
const READY = bytes('a0 01 00 00 00 00 00 00');

/** The R1's driver over a mouse that answers each block as recorded. */
function r1() {
  const io = {
    write: async () => undefined,
    read: async () => null,
    readFeature: async (id: number) => (id === 0xa0 ? READY : (AT_START[id] ?? null)),
    readInput: async () => null,
    request: async () => null,
  };
  const channel = {
    transaction: <T,>(fn: (x: typeof io) => Promise<T>) => fn(io),
    write: io.write,
    readEvent: async () => null,
    descriptorRelease: 0x0109,
  };
  const descriptor = bekenReceiverDescriptor(0x10);
  const store = new Map<string, unknown>();
  const driver = new BekenR1Mouse({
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

describe('the R1 through its receiver', () => {
  const { descriptor } = r1();
  const tabs = configTabs(liveDevice(descriptor, 'r1-tabs'));

  it('has its settings tabs, and no lighting', () => {
    const ids = tabs.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(['profile', 'buttons']));
    expect(ids).not.toContain('lighting');
  });

  for (const tab of tabs) {
    it(`opens its ${tab.id} tab on what its driver reads`, async () => {
      const { driver } = r1();
      bridgeTo(driver as never);
      const Tab = tab.component;
      const { container } = render(<Tab device={liveDevice(descriptor, `r1-${tab.id}`)} />);
      await settle();
      expect(container.textContent).not.toContain("Couldn't read this from the device.");
      expect(container.textContent?.length).toBeGreaterThan(0);
    });
  }
});
