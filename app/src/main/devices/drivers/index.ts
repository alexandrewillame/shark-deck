import type { DriverContext } from './base';
import { Driver } from './base';
import { CompxMouse8K } from './compx-mouse-8k';
import { CompxKeyboard } from './compx-keyboard';
import { CompxHeKeyboard } from './compx-he-keyboard';
import { BekenIdentify, HubIdentify, NoIo, RoyuanIdentify } from './identify';
import { Yc500Keyboard } from './yc500-keyboard';
import { GearHubMouse } from './gearhub-mouse';
import { JxcMouse } from './jxc-mouse';
import {
  Beken8kCableMouse,
  Beken8kMouse,
  BekenR1Mouse,
  BekenX11Mouse,
  BekenX11SeMouse,
} from './beken-8k-mouse';

type DriverCtor = new (ctx: DriverContext) => Driver;

/** Exported for test/contract/backup-policy.test.ts, which holds every entry to a policy. */
export const DRIVERS: Readonly<Record<string, DriverCtor>> = {
  'compx-mouse-8k': CompxMouse8K,
  'compx-keyboard': CompxKeyboard,
  'compx-he-keyboard': CompxHeKeyboard,
  // The older YC3121 command set — never CompxKeyboard: its opcodes collide (yc500-keyboard.ts).
  'yc500-keyboard': Yc500Keyboard,
  // Mice on the same chip, their own options-block protocol (gearhub-mouse.ts).
  'gearhub-mouse': GearHubMouse,
  // Attack Shark's JXC mice on VID 0x373E, known by PID (jxc-mouse.ts).
  'jxc-mouse': JxcMouse,
  // The X8 PRO's 8K receiver, the one Beken endpoint driven: write-only (beken-8k-mouse.ts).
  'beken-8k-mouse': Beken8kMouse,
  // The same mouse on its cable: the same blocks as feature reports, and readable.
  'beken-8k-mouse-cable': Beken8kCableMouse,
  // The X11 on its cable: the same protocol, its own encodings, nothing read.
  'beken-x11-mouse': BekenX11Mouse,
  // The R1 through its receiver: the X11's protocol, read a block at a time.
  'beken-r1-mouse': BekenR1Mouse,
  // The X11 SE on its cable and through the receiver: the X11's, to 24000 DPI, no light.
  'beken-x11-se-mouse': BekenX11SeMouse,
  // A device attached before it has identified sends nothing but identify;
  // a read-only card sends nothing at all (see drivers/identify.ts).
  'royuan-identify': RoyuanIdentify,
  'hub-identify': HubIdentify,
  // The Beken receiver several brands share: listens for the mouse's model byte.
  'beken-identify': BekenIdentify,
  'no-io': NoIo,
};

export function createDriver(ctx: DriverContext): Driver {
  const Ctor = DRIVERS[ctx.descriptor.driver];
  if (!Ctor) throw new Error(`No driver registered for "${ctx.descriptor.driver}"`);
  return new Ctor(ctx);
}

export { Driver } from './base';
export type { DriverContext } from './base';
