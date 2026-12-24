import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DeviceDescriptor } from '@shared/types/device';
import { bekenMouse, bytes, hurried } from '../../../test/lib/bekenMouse';
import { bridgeTo, liveDevice, settle } from '../../../test/lib/simDevice';
import { bekenDescriptorFor, bekenReceiverDescriptor } from '../../main/devices/catalog/beken-mice';
import {
  BekenR1Mouse,
  BekenX11Mouse,
  BekenX11SeMouse,
  BekenX6Mouse,
  BekenX8SeMouse,
  type Beken8kCableMouse,
} from '../../main/devices/drivers/beken-8k-mouse';
import { configTabs } from './index';

/**
 * A Beken mouse's settings, drawn from what its own driver reads — what its
 * owner's mouse answered when the vendor software opened (each recording:
 * drivers/beken-8k-mouse.test.ts; the X6's, as the ATKsoft project read one,
 * MIT) — rather than from the simulated device.
 * The X11's first test build opened them on "Cannot read properties of
 * undefined (reading 'wire')": the Sensor panel assumed a list of lift-off
 * distances, which the X11 does not have, and the simulated X11 had read one.
 */
const z = (n: number) => ' 00'.repeat(n);
const off = (n: number) => '01 00 00 '.repeat(n);
const RGB = 'ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02';

const X11 = {
  0x0a:
    `0a 80 01 01 fe 00 00 3f 20 20 12 25 38 4b 75 81 01 01${z(5)} 01 00 00 01 ${RGB} 00 68 0f ` +
    '30 01 38 ff 78 00 02 02 e4 01 ' +
    `02 00 00 03 00 00 04 00 00 00 00 00 00 00 00 0d 00 00 06 00 00 05 00 00${z(24)} ` +
    `09 00 00 0a 00 00 34${z(8)}`,
};
const X11_SE = {
  0x0a:
    `0a 80 01 01 fe 00 00 3f 00 00 12 15 17 12 15 17${z(10)} 06 ${RGB} 00 f6 0d ` +
    '00 03 a8 00 00 ff 02 04 b0 01 ' +
    `02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 0d 00 00 06 00 00 05 00 00 ${off(8)}` +
    `09 00 00 0a 00 00 3e${z(8)}`,
};
const X8_SE = {
  0x0a:
    `0a 80 01 08 f7 01 01 3f 00 20 01 0a 38 4b bc c7 01 01${z(8)} 03 ${RGB} 00 ac 0f ` +
    '00 13 08 00 ff 00 0d 02 29 01 ' +
    `02 00 00 03 00 00 04 00 00 0d 00 00 11 00 45 12 00 11 3c 00 00 ${off(9)}` +
    `0a 00 00 09 00 00 e7${z(8)}`,
};
/** Read a block at a time. */
const R1 = {
  0x04: `04 3a 01 00 00 3f 20 20 12 25 38 4b 75 d3${z(10)} 03 ${RGB} 0f b9${z(4)}`,
  0x05: '05 11 01 00 03 a8 00 ff 00 0a 02 01 b6 00 00',
  0x06: `06 0b 01 01 fe${z(4)}`,
  0x08:
    `08 3d 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 ${off(8)}` +
    '09 00 00 0a 00 00 00 87',
};

const X6 = {
  0x0b: `0b 0a 10${z(7)}`,
  0x04: `04 3a 01 00 00 3f 00 01 25 17 1f 3f 6f 07${z(7)} 02 00 00 02 ${RGB.replace(/02$/, '01')} 0e 88`,
  0x05: '05 11 01 50 03 a8 00 ff 00 01 04 01 ff',
  0x06: `06 0b 01 01 fe${z(4)}`,
  0x08:
    `08 3d 01 02 00 00 03 00 00 04 00 00 0d 00 00 0e 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 ${off(7)}` +
    '0a 00 00 09 00 00 00 94',
};

type Model = [
  name: string,
  Drv: typeof Beken8kCableMouse,
  descriptor: DeviceDescriptor,
  answers: Record<number, string>,
  tabs?: string[],
];
const LIT = ['profile', 'buttons', 'lighting'];
const MODELS: Model[] = [
  ['X11 on its cable', BekenX11Mouse, bekenDescriptorFor(0xfa55)!, X11, LIT],
  ['X11 through its receiver', BekenX11Mouse, bekenReceiverDescriptor(0x55), X11, LIT],
  ['X11 SE on its cable', BekenX11SeMouse, bekenDescriptorFor(0x2125)!, X11_SE],
  ['X11 SE through its receiver', BekenX11SeMouse, bekenReceiverDescriptor(0x07), X11_SE],
  ['X8 SE on its cable', BekenX8SeMouse, bekenDescriptorFor(0x2120)!, X8_SE],
  ['X8 SE through its receiver', BekenX8SeMouse, bekenReceiverDescriptor(0x02), X8_SE],
  ['R1 through its receiver', BekenR1Mouse, bekenReceiverDescriptor(0x10), R1],
  ['X6 through its receiver', BekenX6Mouse, bekenReceiverDescriptor(0x85), X6, LIT],
];

describe.each(MODELS)('the %s', (_name, Drv, descriptor, answers, lit) => {
  const tabs = configTabs(liveDevice(descriptor, 'tabs'));

  it('has its settings tabs, lighting only where it has a light', () => {
    const ids = tabs.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(lit ?? ['profile', 'buttons']));
    expect(ids.includes('lighting')).toBe(!!lit);
  });

  it.each(tabs.map((t) => [t.id, t.component] as const))(
    'opens its %s tab on what its driver reads',
    async (id, Tab) => {
      const mouse = bekenMouse({
        model: 0,
        blocks: {},
        answer: (report) => (answers[report] ? bytes(answers[report]) : null),
      });
      bridgeTo(hurried(new Drv({ descriptor, ...mouse.ctx })) as never);
      const { container } = render(<Tab device={liveDevice(descriptor, id)} />);
      await settle();
      expect(container.textContent).not.toContain("Couldn't read this from the device.");
      expect(container.textContent?.length).toBeGreaterThan(0);
      expect(mouse.writes()).toEqual([]);
    },
  );
});
