import type { DeviceDescriptor } from '@shared/types/device';
import type { KeyLayoutEntry } from '@shared/types/keys';
import type { KbLightEffect, KeyLight } from '@shared/lighting';
import { readOnly } from '../identity';

/**
 * Attack Shark keyboards on Shinetek chips (VID 0x1A2C, "Shinetek
 * Technology"): the X98, the plain mechanical one (not the X98 HE nor the
 * X98 PRO, which are ROYUAN boards).
 *
 * Driven from its owner's recording of the official software (2026-12-27,
 * issue #11) and that software's own files: `drivers/shinetek-keyboard.ts`
 * for the frames, `docs/protocol/keyboard-shinetek.md` for where each fact
 * comes from.
 *
 * The vendor id is shared by many makers, so only these product ids are taken:
 * the X98's cable (A034), and the 2.4 GHz receiver every Shinetek keyboard and
 * some mice ship with (8FFF). The receiver attaches as "Identifying…" and is
 * sent only the status request the official software sends it every 5 seconds.
 * Newer keyboards name themselves in the answer; the X98 leaves those bytes
 * empty, so an unnamed one is taken for an X98 and its owner is asked first
 * (`DeviceDescriptor.unnamed`).
 *
 * provenance: ported-from-vendor.
 */

export const SHINETEK_VID = 0x1a2c;
/** The X98 on its cable ("USB Gaming Keyboard"). */
export const X98_CABLE = 0xa034;
/** The 2.4 GHz receiver, "2.4 Wireless Device": every Shinetek keyboard's. */
export const SHINETEK_RECEIVER = 0x8fff;

/**
 * The other brands' keyboards that name themselves behind that receiver, by
 * the product id of their cable (the chip maker's own web drivers, and the
 * BrimDeck project's notes).
 */
const OTHER_BRANDS: ReadonlyMap<number, string> = new Map([
  [0xa036, 'AJAZZ AK820 Max'],
  [0xa128, 'AJAZZ AK820'],
  [0xa143, 'AJAZZ AK108 V2'],
  [0xa206, 'AJAZZ AK820 Max'],
  [0xa207, 'AJAZZ AK820 Max'],
  [0xa208, 'AJAZZ AK820 Max'],
  [0xa047, 'LANGTU T98'],
  [0xa071, 'LANGTU T75'],
]);

/** label, light, HID usage, x, width, height: a key of the drawing, in key units. */
type Key = [string, number, number | null, number, number?, number?];

const drawn = (row: number, y: number, keys: Key[]): KeyLayoutEntry[] =>
  keys.map(([label, slot, code, x, w = 1, h = 1], col) => ({
    label,
    slot,
    code,
    row,
    col,
    x: x + 0.02,
    y: y + 0.02,
    w: Math.round((w - 0.13) * 100) / 100,
    ...(h === 1 ? {} : { h: Math.round((h - 0.13) * 100) / 100 }),
  }));

/**
 * The X98's 102 keys. A key's `slot` is its light's place in the colour table
 * (0 to 103; 42 and 96 have none): the official software's own layout file
 * (`key_index`). The recording bears it out — Esc alone lit light 15, the space
 * bar 94, "select all" every one but 42 and 96. A remap is addressed by the
 * key's HID usage, `code`.
 */
export const X98_LAYOUT: KeyLayoutEntry[] = [
  ...drawn(0, 0, [
    ['ESC', 15, 0x29, 0],
    ['F1', 14, 0x3a, 2],
    ['F2', 13, 0x3b, 3],
    ['F3', 12, 0x3c, 4],
    ['F4', 11, 0x3d, 5],
    ['F5', 10, 0x3e, 6.5],
    ['F6', 9, 0x3f, 7.5],
    ['F7', 8, 0x40, 8.5],
    ['F8', 7, 0x41, 9.5],
    ['F9', 6, 0x42, 11],
    ['F10', 5, 0x43, 12],
    ['F11', 4, 0x44, 13],
    ['F12', 3, 0x45, 14],
    ['DEL', 43, 0x4c, 15.25],
    ['INS', 30, 0x49, 16.5],
    ['PrtSc', 2, 0x46, 17.5],
    ['ScrLk', 1, 0x47, 18.5],
    ['Pause', 0, 0x48, 19.5],
  ]),
  ...drawn(1, 1.25, [
    ['`~', 16, 0x35, 0],
    ['1!', 17, 0x1e, 1],
    ['2@', 18, 0x1f, 2],
    ['3#', 19, 0x20, 3],
    ['4$', 20, 0x21, 4],
    ['5%', 21, 0x22, 5],
    ['6^', 22, 0x23, 6],
    ['7&', 23, 0x24, 7],
    ['8*', 24, 0x25, 8],
    ['9(', 25, 0x26, 9],
    ['0)', 26, 0x27, 10],
    ['-_', 27, 0x2d, 11],
    ['=+', 28, 0x2e, 12],
    ['Bksp', 29, 0x2a, 13, 2],
    ['Home', 31, 0x4a, 15.25],
    ['Num', 33, 0x53, 16.5],
    ['N/', 34, 0x54, 17.5],
    ['N*', 35, 0x55, 18.5],
    ['N-', 36, 0x56, 19.5],
  ]),
  ...drawn(2, 2.25, [
    ['TAB', 57, 0x2b, 0, 1.5],
    ['Q', 56, 0x14, 1.5],
    ['W', 55, 0x1a, 2.5],
    ['E', 54, 0x08, 3.5],
    ['R', 53, 0x15, 4.5],
    ['T', 52, 0x17, 5.5],
    ['Y', 51, 0x1c, 6.5],
    ['U', 50, 0x18, 7.5],
    ['I', 49, 0x0c, 8.5],
    ['O', 48, 0x12, 9.5],
    ['P', 47, 0x13, 10.5],
    ['[{', 46, 0x2f, 11.5],
    [']}', 45, 0x30, 12.5],
    ['\\|', 44, 0x31, 13.5, 1.5],
    ['PgUp', 32, 0x4b, 15.25],
    ['N7', 40, 0x5f, 16.5],
    ['N8', 39, 0x60, 17.5],
    ['N9', 38, 0x61, 18.5],
    ['N+', 37, 0x57, 19.5, 1, 2],
  ]),
  ...drawn(3, 3.25, [
    ['CAPS', 58, 0x39, 0, 1.75],
    ['A', 59, 0x04, 1.75],
    ['S', 60, 0x16, 2.75],
    ['D', 61, 0x07, 3.75],
    ['F', 62, 0x09, 4.75],
    ['G', 63, 0x0a, 5.75],
    ['H', 64, 0x0b, 6.75],
    ['J', 65, 0x0d, 7.75],
    ['K', 66, 0x0e, 8.75],
    ['L', 67, 0x0f, 9.75],
    [';:', 68, 0x33, 10.75],
    ['\'"', 69, 0x34, 11.75],
    ['Enter', 70, 0x28, 12.75, 2.25],
    ['PgDn', 41, 0x4e, 15.25],
    ['N4', 71, 0x5c, 16.5],
    ['N5', 72, 0x5d, 17.5],
    ['N6', 73, 0x5e, 18.5],
  ]),
  ...drawn(4, 4.25, [
    ['SHIFT', 90, 0xe1, 0, 2.25],
    ['Z', 89, 0x1d, 2.25],
    ['X', 88, 0x1b, 3.25],
    ['C', 87, 0x06, 4.25],
    ['V', 86, 0x19, 5.25],
    ['B', 85, 0x05, 6.25],
    ['N', 84, 0x11, 7.25],
    ['M', 83, 0x10, 8.25],
    [',<', 82, 0x36, 9.25],
    ['.>', 81, 0x37, 10.25],
    ['/?', 80, 0x38, 11.25],
    ['SHIFT', 79, 0xe5, 12.25, 1.75],
  ]),
  // The arrows sit a quarter key lower than the rows beside them.
  ...drawn(4, 4.5, [['Up', 78, 0x52, 14.25]]).map((k) => ({ ...k, col: 12 })),
  ...drawn(4, 4.25, [
    ['N1', 77, 0x59, 16.5],
    ['N2', 76, 0x5a, 17.5],
    ['N3', 75, 0x5b, 18.5],
    ['NEnt', 74, 0x58, 19.5, 1, 2],
  ]).map((k) => ({ ...k, col: k.col + 13 })),
  ...drawn(5, 5.25, [
    ['CTRL', 91, 0xe0, 0, 1.25],
    ['WIN', 92, 0xe3, 1.25, 1.25],
    ['ALT', 93, 0xe2, 2.5, 1.25],
    ['Space', 94, 0x2c, 3.75, 6.25],
    ['ALT', 95, 0xe6, 10],
    ['FN', 97, null, 11],
    ['CTRL', 98, 0xe4, 12],
  ]),
  ...drawn(5, 5.5, [
    ['Left', 99, 0x50, 13.25],
    ['Down', 100, 0x51, 14.25],
    ['Right', 101, 0x4f, 15.25],
  ]).map((k) => ({ ...k, col: k.col + 7 })),
  ...drawn(5, 5.25, [
    ['N0', 102, 0x62, 16.5, 2],
    ['N.', 103, 0x63, 18.5],
  ]).map((k) => ({ ...k, col: k.col + 10 })),
];

/**
 * What stands for a fixed Fn key in Shark Deck: a firmware function (quad type
 * 10) no picker offers, so the Remap view draws it reserved.
 */
export const SHINETEK_FIXED_QUAD: readonly [number, number, number, number] = [10, 0xff, 0, 0];

/**
 * The keys whose Fn function the official software lets no one change
 * (`fnlayer_disable` in its layout file; drawn in red on its Fn page): Esc, `,
 * 1, Backspace, Q, W, E, R, \, Enter, X, Win and the arrows. The Fn key itself
 * is one by nature.
 */
export const X98_FN_FIXED: readonly number[] = [
  15, 16, 17, 29, 56, 55, 54, 53, 44, 70, 88, 92, 78, 99, 100, 101, 97,
];

/** An effect as the firmware numbers it: `mode` − 1 goes on the wire. */
export interface ShinetekEffect extends KbLightEffect {
  mode: number;
}

const B = { brightness: true, listed: true } as const;
/** Brightness, speed, one of the eight colours: attribute 67 in the layout file. */
const ALL = { ...B, speed: true, colour: true, dazzle: true } as const;

/**
 * The X98's effects: the modes its layout file lists, each with the controls
 * it gives it (no effect has a direction), named in Shark Deck's words;
 * `official` is the software's own English. Three of the names were noted by
 * the owner beside the mode that went out (0 waves, 1 dots, 5 kaleidoscope).
 * `preview` is the effect the picture is borrowed from.
 */
export const SHINETEK_EFFECTS: readonly ShinetekEffect[] = [
  { mode: 0, id: 'LightOff', label: 'Off', listed: true },
  {
    mode: 1,
    id: 'StWave',
    label: 'Wave',
    official: 'Left and right ripples',
    preview: { label: 'Wave', option: 0 },
    ...ALL,
  },
  {
    mode: 2,
    id: 'StStars',
    label: 'Starry Dots',
    official: 'Starry dots',
    preview: { label: 'Raindrop' },
    ...B,
    speed: true,
  },
  {
    mode: 3,
    id: 'StWaveVertical',
    label: 'Vertical Wave',
    official: 'Up and Down Ripples',
    preview: { label: 'Wave', option: 2 },
    ...ALL,
  },
  {
    mode: 4,
    id: 'StLaser',
    label: 'Press Laser',
    official: 'Bidirectional ejection',
    preview: { label: 'Press Laser' },
    ...ALL,
  },
  {
    mode: 5,
    id: 'StSpectrum',
    label: 'Spectrum Cycle',
    official: 'Spectral cycle',
    preview: { label: 'Spectrum Cycle' },
    ...B,
    speed: true,
  },
  {
    mode: 6,
    id: 'StKaleidoscope',
    label: 'Kaleidoscope',
    official: 'Kaleidoscope',
    preview: { label: 'Kaleidoscope' },
    ...ALL,
  },
  {
    mode: 7,
    id: 'StAlwaysOn',
    label: 'Always On',
    official: 'Static constant light',
    preview: { label: 'Always On' },
    ...B,
    colour: true,
    dazzle: true,
  },
  {
    mode: 8,
    id: 'StBreath',
    label: 'Breath',
    official: 'Overall breathing',
    preview: { label: 'Breath' },
    ...ALL,
  },
  {
    mode: 9,
    id: 'StCross',
    label: 'Crossing Lines',
    official: 'Cross operation',
    preview: { label: 'Line Wave' },
    ...ALL,
  },
  {
    mode: 10,
    id: 'StGlow',
    label: 'Sunset Glow',
    official: 'Xiaguang Flying Over',
    preview: { label: 'Converge' },
    ...B,
    speed: true,
  },
  {
    mode: 11,
    id: 'StPressBreath',
    label: 'Press Breath',
    official: 'Single key breathing',
    preview: { label: 'Press Action' },
    ...ALL,
  },
  {
    mode: 12,
    id: 'StScroll',
    label: 'Picture Scroll',
    official: 'Jiangshan Picture Scroll',
    preview: { label: 'Sine Wave' },
    ...ALL,
  },
  {
    mode: 13,
    id: 'StSnake',
    label: 'Snake',
    official: 'Snake shaped winding',
    preview: { label: 'Snake' },
    ...ALL,
  },
  {
    mode: 14,
    id: 'StTornado',
    label: 'Tornado',
    official: 'Tornado storm',
    preview: { label: 'Circle Wave' },
    ...ALL,
  },
  {
    mode: 15,
    id: 'StTopBottom',
    label: 'Top and Bottom',
    official: 'Top three, bottom three',
    preview: { label: 'Line Wave', option: 1 },
    ...ALL,
  },
  {
    mode: 16,
    id: 'StRain',
    label: 'Rain Down',
    official: 'Rain Falling Pavilion',
    preview: { label: 'Rain Down' },
    ...ALL,
  },
  {
    mode: 17,
    id: 'StWindmill',
    label: 'Windmill',
    official: 'windmill',
    preview: { label: 'Circle Wave', option: 1 },
    ...ALL,
  },
  {
    mode: 18,
    id: 'StSine',
    label: 'Sine Wave',
    official: 'Sine wave',
    preview: { label: 'Sine Wave' },
    ...ALL,
  },
  {
    mode: 19,
    id: 'StGallop',
    label: 'Gallop',
    official: 'Galloping horse',
    preview: { label: 'Train' },
    ...ALL,
  },
];

/**
 * The seven colours an effect can take, by their number on the wire; 7 is the
 * rainbow. The software's colour buttons, as the ajazz-linux project read them
 * and saw them light on another Shinetek board; the recording's "blue" went out as 2.
 */
export const SHINETEK_PALETTE: readonly [number, number, number][] = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [255, 0, 255],
  [0, 255, 255],
  [255, 255, 255],
];

const KEY_LIGHT: KeyLight = {
  effects: [...SHINETEK_EFFECTS],
  palette: [...SHINETEK_PALETTE],
};

/**
 * The Consumer-page usages the firmware has a one-byte code for (the eighteen
 * media buttons of the official software's key page): the usage -> its code.
 * Volume + (`ea`) is recorded; the rest are the chip maker's own table, in its
 * web driver for another keyboard of the line, where Volume + is `ea` too.
 */
export const SHINETEK_MEDIA: ReadonlyMap<number, number> = new Map([
  [0x0183, 0xe8], // media player
  [0x00ea, 0xe9], // volume -
  [0x00e9, 0xea], // volume +
  [0x00e2, 0xeb], // mute
  [0x00b7, 0xec], // stop
  [0x00b6, 0xed], // previous track
  [0x00cd, 0xee], // play / pause
  [0x00b5, 0xef], // next track
  [0x018a, 0xf0], // mail
  [0x0223, 0xf1], // home page
  [0x0192, 0xf2], // calculator
  [0x0224, 0xf3], // back
  [0x0225, 0xf4], // forward
  [0x0226, 0xf5], // stop browsing
  [0x0227, 0xf6], // refresh
  [0x0221, 0xf7], // search
  [0x022a, 0xf8], // favourites
  [0x0194, 0xf9], // my computer
]);

/** The X98 on its cable. */
export function x98Cable(): DeviceDescriptor {
  return {
    model: 'attack-shark-x98',
    displayName: 'Attack Shark X98',
    vendor: 'Attack Shark',
    kind: 'keyboard',
    vid: SHINETEK_VID,
    pid: X98_CABLE,
    connection: 'usb',
    usagePage: 0xff02,
    usage: 0x0002,
    reportLength: 65,
    transport: 'output-report',
    checksum: 'none',
    driver: 'shinetek-keyboard',
    provenance: 'ported-from-vendor',
    art: null,
    identity: 'exact',
    capabilities: [
      'perKeyLighting',
      'keyRemap',
      'fnLayer',
      'macros',
      'debounce',
      'sleepTimer',
      'keyboardOptions',
      'restore',
    ],
    spec: {
      profileCount: 1,
      keyMatrix: {
        rows: 6,
        cols: 18,
        layout: X98_LAYOUT,
        layoutStatus: 'certain',
        fnFactory: Object.fromEntries(
          X98_FN_FIXED.map((slot) => [
            slot,
            [...SHINETEK_FIXED_QUAD] as [number, number, number, number],
          ]),
        ),
        mediaKeys: [...SHINETEK_MEDIA.keys()],
        alwaysSends: true,
        fnKeyFixed: true,
      },
      lighting: { zones: ['per-key'], perKey: true },
      keyLight: KEY_LIGHT,
      // "2 minutes, 15 minutes, 30 minutes, Not Sleeping" (0 = never).
      sleepPresets: [120, 900, 1800, 0],
      // Its three "gears": about these milliseconds on the cable and through
      // the receiver, as the software's page says.
      responseLevels: [
        { usb: '2–3', radio: '5–6' },
        { usb: '4–5', radio: '7–8' },
        { usb: '6–7', radio: '9–10' },
      ],
      fnModes: true,
      writeOnly: true,
      wireless: true,
    },
  };
}

/**
 * The X98 through its receiver. `unnamed`: the keyboard behind it did not say
 * which model it is, as the X98's firmware does not.
 */
export function x98Receiver(unnamed: boolean): DeviceDescriptor {
  return {
    ...x98Cable(),
    pid: SHINETEK_RECEIVER,
    connection: '2.4g',
    ...(unnamed ? { unnamed: true as const } : {}),
  };
}

/** The receiver before its keyboard has answered (drivers/identify.ts ShinetekIdentify). */
function receiverPending(): DeviceDescriptor {
  return {
    model: 'shinetek-receiver',
    displayName: 'Identifying…',
    vendor: '',
    kind: 'keyboard',
    vid: SHINETEK_VID,
    pid: SHINETEK_RECEIVER,
    connection: '2.4g',
    usagePage: 0xff02,
    usage: 0x0002,
    reportLength: 65,
    transport: 'output-report',
    checksum: 'none',
    driver: 'shinetek-identify',
    provenance: 'ported-from-vendor',
    art: null,
    identity: 'pending',
    capabilities: [],
    spec: { wireless: true },
  };
}

/** The X98's cable and the shared receiver; null for any other product id, which is another maker's. */
export function shinetekDescriptorFor(pid: number): DeviceDescriptor | null {
  if (pid === X98_CABLE) return x98Cable();
  if (pid === SHINETEK_RECEIVER) return receiverPending();
  return null;
}

/**
 * What sits behind the receiver, from the ids its status answer carries (0 on
 * firmware that leaves them empty): the X98, or another brand's keyboard,
 * shown and never written to.
 */
export function shinetekBehindReceiver(vid: number, pid: number): DeviceDescriptor {
  if (!pid) return x98Receiver(true);
  if (vid === SHINETEK_VID && pid === X98_CABLE) return x98Receiver(false);
  const hex = pid.toString(16).toUpperCase().padStart(4, '0');
  const brand = vid === SHINETEK_VID ? OTHER_BRANDS.get(pid) : undefined;
  return readOnly(
    { vid: SHINETEK_VID, pid: SHINETEK_RECEIVER },
    'keyboard',
    brand ? 'foreign' : 'unknown',
    brand ? `${brand}, product ${hex}` : `product ${hex}`,
  );
}

/** The driven Shinetek descriptors, for demo mode, the lineup and the contract tests. */
export function shinetekRoster(): DeviceDescriptor[] {
  return [x98Receiver(false), x98Cable()];
}
