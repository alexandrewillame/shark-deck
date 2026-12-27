import type { DriverContext } from './base';
import { Driver } from './base';
import { CompxMouse8K } from './compx-mouse-8k';
import { CompxKeyboard } from './compx-keyboard';
import { CompxHeKeyboard } from './compx-he-keyboard';
import { BekenIdentify, HubIdentify, NoIo, RoyuanIdentify, ShinetekIdentify } from './identify';
import { Yc500Keyboard } from './yc500-keyboard';
import { GearHubMouse } from './gearhub-mouse';
import { JxcMouse } from './jxc-mouse';
import { ShinetekKeyboard } from './shinetek-keyboard';
import {
  Beken8kCableMouse,
  Beken8kMouse,
  BekenR1Mouse,
  BekenX11Mouse,
  BekenX11SeMouse,
  BekenV6Mouse,
  BekenX3Mouse,
  BekenX6Mouse,
  BekenX8SeMouse,
} from './beken-8k-mouse';

type DriverCtor = new (ctx: DriverContext) => Driver;

/** Exported for test/contract/backup-policy.test.ts, which holds every entry to a policy. */
export const DRIVERS: Readonly<Record<string, DriverCtor>> = {
  'compx-mouse-8k': CompxMouse8K,
  'compx-keyboard': CompxKeyboard,
  'compx-he-keyboard': CompxHeKeyboard,
  // The older YC3121 command set — never CompxKeyboard: its opcodes collide (yc500-keyboard.ts).
  'yc500-keyboard': Yc500Keyboard,
  // The X98 on its Shinetek chip, cable and receiver: write-only (shinetek-keyboard.ts).
  'shinetek-keyboard': ShinetekKeyboard,
  // Mice on the same chip, their own options-block protocol (gearhub-mouse.ts).
  'gearhub-mouse': GearHubMouse,
  // Attack Shark's JXC mice on VID 0x373E, known by PID (jxc-mouse.ts).
  'jxc-mouse': JxcMouse,
  // The X8 PRO through its 8K receiver, once it has said it is one: write-only (beken-8k-mouse.ts).
  'beken-8k-mouse': Beken8kMouse,
  // The same mouse on its cable: the same blocks as feature reports, and readable.
  'beken-8k-mouse-cable': Beken8kCableMouse,
  // The X11 on its cable: the same protocol, its own encodings, nothing read.
  'beken-x11-mouse': BekenX11Mouse,
  // The R1 through its receiver: the X11's protocol, read a block at a time.
  'beken-r1-mouse': BekenR1Mouse,
  // The X11 SE on its cable and through the receiver: the X11's, to 24000 DPI, no light.
  'beken-x11-se-mouse': BekenX11SeMouse,
  // The X8 SE: the X11 SE's protocol, to 25000 DPI, the X8 PRO's buttons.
  'beken-x8-se-mouse': BekenX8SeMouse,
  // The V6: the X8 SE's protocol, its switches swapped, its own button slots.
  'beken-v6-mouse': BekenV6Mouse,
  // The X6 and the X3: the X11's protocol with the X3's own DPI block (lift-off, motion sync).
  'beken-x6-mouse': BekenX6Mouse,
  'beken-x3-mouse': BekenX3Mouse,
  // A device attached before it has identified sends nothing but identify;
  // a read-only card sends nothing at all (see drivers/identify.ts).
  'royuan-identify': RoyuanIdentify,
  'hub-identify': HubIdentify,
  // The Beken receivers (FA60, several brands'; FA65, three models'): listen for the mouse's model byte.
  'beken-identify': BekenIdentify,
  // The Shinetek receiver several brands' keyboards share (8FFF): its status request, nothing else.
  'shinetek-identify': ShinetekIdentify,
  'no-io': NoIo,
};

export function createDriver(ctx: DriverContext): Driver {
  const Ctor = DRIVERS[ctx.descriptor.driver];
  if (!Ctor) throw new Error(`No driver registered for "${ctx.descriptor.driver}"`);
  return new Ctor(ctx);
}

export { Driver } from './base';
export type { DriverContext } from './base';
