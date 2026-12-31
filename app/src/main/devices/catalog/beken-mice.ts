import type { Capability } from '@shared/types/capability';
import type { BodyLightEffect, DeviceDescriptor } from '@shared/types/device';
import { readOnly } from '../identity';
import { mouseButtonMap } from './mouse-buttons';

/**
 * Attack Shark mice on Beken chips (VID 0x1D57): X11, X11 SE, X11 PRO V2, R1,
 * X6, X3, X3 MAX, X3 PRO (first revision), X1, X8 SE / PLUS / PRO, G3,
 * G3 PRO, V3, V3 PRO, V6.
 *
 * Eight are driven (drivers/beken-8k-mouse.ts). Five from their owners' USB
 * recordings of the vendor software: the X8 PRO through its 8K receiver
 * (FA65) and on its cable (2126), the X11 on its cable (FA55) and through its
 * receiver (FA60), the X11 SE on its cable (2125) and through the same
 * receiver, the R1 and the X8 SE through that receiver too (the X8 SE on its
 * cable, 2120, inferred). The V6, through it and on its cable (2224), from a
 * community capture of the vendor software on both. The X6 and the X3,
 * through it and on their cables (2055, 201B), inferred from the vendor
 * software's code and community captures of their own software. On a cable, and
 * through FA60, they are read through the one-shot permission mailbox (report
 * 0xA0); the recordings show it working on Windows. The rest are shown, never
 * driven — see docs/protocol/mouse-beken.md. In short: Chromium cannot reach
 * the configuration collection at all; reports 0x10 (bootloader — the mouse
 * stays in it across replugs) and 0x0B (unpairs the receiver) sit next to the
 * settings ones; the model byte the receiver reports is ambiguous (most X3s
 * and X6s send the R1's: BekenR1Mouse tells them by their settings); and DPI
 * encodings differ per model (the X11's is not the X8 PRO's, nor the X3's).
 *
 * So a card names the model where its PID is its own, and says it is not
 * supported yet. The receiver 0xFA60 is shared by several brands: it attaches
 * as "Identifying…" and is sent nothing until the mouse behind it has said
 * what it is (BekenIdentify: its model byte, which every Beken mouse sends
 * unasked); only an X11, an X11 SE, an R1, an X8 SE, a V6, an X6 or an X3 is
 * then driven. The 8K
 * receiver 0xFA65 waits the same way: the vendor software shares it between
 * the X8 PRO, the X11 PRO and the X3 PRO, and only the X8 PRO is driven.
 *
 * The model bytes and PIDs of the models only named: the vendor software's
 * own table (AttackShark.exe, which drives eighteen of them, as the
 * attack-shark-configurator project read it), the community tools, and
 * linux-hardware. provenance: ported-from-vendor (the recordings; community
 * X11 tools; that table).
 */

export const BEKEN_VID = 0x1d57;

/** The X8 PRO's 8K receiver, which the X11 PRO and the X3 PRO use too: identified, then driven if an X8 PRO. */
export const X8_PRO_8K_RECEIVER = 0xfa65;
/** The X8 PRO on its cable — driven, and readable (Beken8kCableMouse). */
export const X8_PRO_CABLE = 0x2126;
/** The X11 on its cable — driven (BekenX11Mouse). */
export const X11_CABLE = 0xfa55;
/** The receiver the X11 ships with, which other brands' mice use too ("2.4G
 *  Wireless Device" by LXDDZ): identified by listening, then driven if an X11. */
export const BEKEN_SHARED_RECEIVER = 0xfa60;
/** The cable the R1, X6 and X3 share: named, not driven. */
export const BEKEN_R1_CABLE = 0xfa61;
/** The X11 SE on its cable ("X11SE Mouse" by ATTACK SHARK) — driven (BekenX11SeMouse). */
export const X11_SE_CABLE = 0x2125;
/** The X8 SE on its cable (the vendor software's PID for it) — driven, inferred (BekenX8SeMouse). */
export const X8_SE_CABLE = 0x2120;
/** The V6 on its cable — driven, from a community capture of the vendor software (BekenV6Mouse). */
export const V6_CABLE = 0x2224;
/** The X6 and the X3 on their cables (the vendor software's PIDs) — driven, inferred (BekenX6Mouse). */
export const X6_CABLE = 0x2055;
export const X3_CABLE = 0x201b;

/**
 * Byte 1 of a Beken mouse's notifications (input report 3), the model: 0x55
 * from the X11's own recording, 0x07 from the X11 SE's, 0x10 from the R1's
 * (the vendor software named it "R1 Mouse"; X3s and X6s send it too: both X3
 * community projects' mice and attack-shark-linux's X6), 0x02 from the X8
 * SE's, 0x08 from the X8 PRO's; the others from the vendor software's table
 * (AttackShark.exe; the X11 PRO V2 and the F1 from its web driver's), 0x4F as
 * a community tool lists it. Eight are driven (DRIVEN_BEHIND_FA60, and the X8
 * PRO behind FA65).
 */
const BY_MODEL_BYTE: ReadonlyMap<number, [string, string | null]> = new Map([
  [0x55, ['Attack Shark X11', 'attack-shark-x11']],
  [0xbe, ['Attack Shark X11 PRO', null]],
  [0xa9, ['Attack Shark X11 PRO V2', 'attack-shark-x11-pro-v2']],
  [0x85, ['Attack Shark X6', 'attack-shark-x6']],
  [0x4d, ['Attack Shark X3', 'attack-shark-x3']],
  [0x4e, ['Attack Shark X3 MAX', 'attack-shark-x3-max']],
  [0x01, ['Attack Shark X3 PRO (first revision)', 'attack-shark-x3-pro']],
  [0x4f, ['Attack Shark X3 PRO (first revision)', 'attack-shark-x3-pro']],
  [0xb1, ['Attack Shark X1', 'attack-shark-x1']],
  [0x03, ['Attack Shark V5 SE', null]],
  [0x06, ['Attack Shark X8 PLUS', 'attack-shark-x8']],
  [0x08, ['Attack Shark X8 PRO', 'attack-shark-x8']],
  [0x04, ['Attack Shark G3', 'attack-shark-g3']],
  [0x0e, ['Attack Shark G3 PRO', 'attack-shark-g3-pro']],
  [0xea, ['Attack Shark V3', 'attack-shark-v3']],
  [0xe5, ['Attack Shark V3 PRO', 'attack-shark-v3-pro']],
  [0x24, ['Attack Shark V6', 'attack-shark-v6']],
  [0x16, ['Attack Shark F1', null]],
]);

/** The models the 8K receiver (FA65) carries for the vendor software: their model bytes. */
const ON_8K_RECEIVER: ReadonlySet<number> = new Set([0x08, 0xbe, 0x01]);

/**
 * PID -> [the name shown, the photo set]: the cables, as the vendor
 * software's table gives them (AttackShark.exe; the F1's and the X11 PRO V2's
 * from its web driver), the X11's and the X11 SE's in their recordings.
 */
const BY_PID: ReadonlyMap<number, [string, string | null]> = new Map([
  [X11_CABLE, ['Attack Shark X11', 'attack-shark-x11']],
  [X11_SE_CABLE, ['Attack Shark X11 SE', 'attack-shark-x11-se']],
  [X8_SE_CABLE, ['Attack Shark X8 SE', 'attack-shark-x8']],
  [X8_PRO_CABLE, ['Attack Shark X8 PRO', 'attack-shark-x8']],
  [X8_PRO_8K_RECEIVER, ['Attack Shark X8 PRO', 'attack-shark-x8']],
  [0x2111, ['Attack Shark X1', 'attack-shark-x1']],
  [0x2124, ['Attack Shark X8 PLUS', 'attack-shark-x8']],
  [BEKEN_R1_CABLE, ['Attack Shark R1 / X6 / X3', null]],
  [0x2055, ['Attack Shark X6', 'attack-shark-x6']],
  [0x201b, ['Attack Shark X3', 'attack-shark-x3']],
  [0x201c, ['Attack Shark X3 MAX', 'attack-shark-x3-max']],
  [0x211d, ['Attack Shark X11 PRO', null]],
  [0x22a9, ['Attack Shark X11 PRO V2', 'attack-shark-x11-pro-v2']],
  [0x211f, ['Attack Shark X3 PRO (first revision)', 'attack-shark-x3-pro']],
  [0x2121, ['Attack Shark V5 SE', null]],
  [0x2122, ['Attack Shark G3', 'attack-shark-g3']],
  [0x212c, ['Attack Shark G3 PRO', 'attack-shark-g3-pro']],
  [0x215a, ['Attack Shark V3', 'attack-shark-v3']],
  [0x2155, ['Attack Shark V3 PRO', 'attack-shark-v3-pro']],
  [0x2224, ['Attack Shark V6', 'attack-shark-v6']],
  [0x2416, ['Attack Shark F1', null]],
]);

const X8_PRO_CAPS: Capability[] = [
  'dpi',
  'pollRate',
  'sensorTuning',
  'lod',
  'rippleControl',
  'angleSnapping',
  'motionSync',
  'mouseDebounce',
  'sleepTimer',
  'buttonRemap',
  'macros',
];

/** Deep sleep, 1–60 min on both mice's sliders (the X11's recording; the X8 PRO's pages). */
const DEEP_SLEEP_PRESETS = [60, 300, 600, 900, 1200, 1800, 2700, 3600];
/** Their button codes are one set (drivers/beken-8k-mouse.ts). A macro is kept for each button but the left. */
const BEKEN_BUTTON_ACTIONS = [
  'button',
  'dpiSwitch',
  'scrollUD',
  'firepower',
  'easyAim',
  'combo',
  'multimedia',
  'macro',
  'disable',
];

/**
 * The X8 PRO through its 8K receiver. Every range is the vendor software's as
 * the recording showed it: DPI 50–40000, 125–8000 Hz, lift-off 1 or 2 mm, key
 * response from 4 ms (8 the most recorded), sleep from half a minute (10 min
 * the most recorded); the five buttons it lets you remap.
 */
function x8Pro8k(): DeviceDescriptor {
  return {
    model: 'attack-shark-x8-pro',
    displayName: 'Attack Shark X8 PRO',
    vendor: 'Attack Shark',
    kind: 'mouse',
    vid: BEKEN_VID,
    pid: X8_PRO_8K_RECEIVER,
    connection: '2.4g',
    // Its battery and DPI-stage announcements (FF00:0001, input report 3).
    events: { usagePage: 0xff00, usage: 0x0001 },
    usagePage: 0xff01,
    usage: 0x0002,
    reportLength: 64,
    transport: 'output-report',
    checksum: 'none',
    driver: 'beken-8k-mouse',
    provenance: 'ported-from-vendor',
    art: null,
    artKey: 'attack-shark-x8',
    identity: 'exact',
    capabilities: X8_PRO_CAPS,
    spec: {
      dpi: { min: 50, max: 40000, step: 50, stages: 6, colorPerStage: false },
      pollRates: [125, 250, 500, 1000, 2000, 4000, 8000],
      lodOptions: [
        { wire: 0, mm: 1 },
        { wire: 1, mm: 2 },
      ],
      // The owner's slider ends (2026-11-19): key response 4–50 ms, sleep 0.5–30 min.
      debounceRange: { min: 4, max: 50 },
      sleepPresets: [30, 60, 120, 300, 600, 900, 1200, 1800],
      // Left, Right, Wheel, Forward, Backward, and the DPI button underneath.
      buttons: 6,
      buttonMap: mouseButtonMap(6),
      buttonActions: BEKEN_BUTTON_ACTIONS,
      deepSleepPresets: DEEP_SLEEP_PRESETS,
      // Its media keys (the MEDIA table, drivers/beken-8k-mouse.ts): Previous
      // track, Stop and Mute are guesses, and the eleven Shark Deck lists after
      // Volume+ (Media player… Favorites) have no code, so the driver refuses
      // them — what its owner saw, 2026-11-19. The tool's "Media keys" steps
      // ask for each by name.
    },
  };
}

/**
 * The same mouse on its cable: the same blocks, as feature reports on the
 * cable's 000B:0000 collection, and readable (drivers/beken-8k-mouse.ts,
 * Beken8kCableMouse). Over USB 1.1 it polls 1000 Hz at most. The same model,
 * so both connections share what was last sent.
 */
function x8ProCable(): DeviceDescriptor {
  const r = x8Pro8k();
  return {
    ...r,
    pid: X8_PRO_CABLE,
    connection: undefined,
    events: { usagePage: 0x000a, usage: 0x0000 },
    usagePage: 0x000b,
    usage: 0x0000,
    transport: 'feature-report',
    driver: 'beken-8k-mouse-cable',
    spec: { ...r.spec, pollRates: [125, 250, 500, 1000] },
  };
}

/** The models named by their PID, each with its PIDs — for the lineup doc (devices/lineup.ts). */
export function bekenRoster(): { name: string; pids: number[] }[] {
  const byName = new Map<string, number[]>();
  for (const [pid, [name]] of BY_PID) byName.set(name, [...(byName.get(name) ?? []), pid]);
  return [...byName].map(([name, pids]) => ({ name, pids }));
}

/**
 * The X11's light (its recording and the vendor software's pages): effect in
 * the power block, and which of brightness, speed and colour each one takes.
 * Names as the vendor software gives them (its owner's Spanish, in English).
 */
const X11_LIGHT_EFFECTS: BodyLightEffect[] = [
  { value: 0, label: 'Off', labelKey: 'common.off' },
  { value: 1, label: 'Static', labelKey: 'light.mouseFx.static', brightness: true, color: true },
  { value: 2, label: 'Breathing', labelKey: 'light.mouseFx.breathing', speed: true, color: true },
  { value: 3, label: 'Neon', labelKey: 'light.mouseFx.neon', speed: true },
  { value: 4, label: 'Colour breathing', labelKey: 'light.mouseFx.colourBreathing', speed: true },
  { value: 5, label: 'Static colour', labelKey: 'light.mouseFx.staticColour', brightness: true },
  { value: 6, label: 'Mixed breathing', labelKey: 'light.mouseFx.mixedBreathing', speed: true },
];

/**
 * The X11 on its cable, from its owner's recording (2026-11-19, issue #2):
 * 50–22000 DPI in six stages, 125–1000 Hz, angle snapping and ripple control,
 * key response 4–50 ms, sleep 0.5–30 min, its light, and the five buttons the
 * vendor software lets you remap (its DPI button is not one of them); read as
 * the vendor software reads it. Its macros are the X11 SE's (its recording sent
 * none), under the ids a community project tested on an X11.
 */
function x11Cable(): DeviceDescriptor {
  return {
    model: 'attack-shark-x11',
    displayName: 'Attack Shark X11',
    vendor: 'Attack Shark',
    kind: 'mouse',
    vid: BEKEN_VID,
    pid: X11_CABLE,
    // Its battery and DPI-stage announcements (000A:0000, input report 3).
    events: { usagePage: 0x000a, usage: 0x0000 },
    usagePage: 0x000b,
    usage: 0x0000,
    reportLength: 64,
    transport: 'feature-report',
    checksum: 'none',
    driver: 'beken-x11-mouse',
    provenance: 'ported-from-vendor',
    art: null,
    artKey: 'attack-shark-x11',
    identity: 'exact',
    capabilities: [
      'dpi',
      'pollRate',
      'sensorTuning',
      'angleSnapping',
      'rippleControl',
      'mouseDebounce',
      'sleepTimer',
      'mouseLighting',
      'buttonRemap',
      'macros',
    ],
    spec: {
      dpi: { min: 50, max: 22000, step: 50, stages: 6, colorPerStage: false },
      pollRates: [125, 250, 500, 1000],
      debounceRange: { min: 4, max: 50 },
      sleepPresets: [30, 60, 120, 300, 600, 900, 1200, 1800],
      buttons: 5,
      buttonMap: mouseButtonMap(5),
      buttonActions: BEKEN_BUTTON_ACTIONS,
      bodyLight: { effects: X11_LIGHT_EFFECTS },
      deepSleepPresets: DEEP_SLEEP_PRESETS,
    },
  };
}

/**
 * The X11 through its receiver (FA60), once it has said it is one: the very
 * blocks of the cable, which the receiver carries (its recording, the "other
 * connection" steps), on the receiver's own 000B:0000 collection.
 */
function x11Receiver(): DeviceDescriptor {
  const c = x11Cable();
  return { ...c, pid: BEKEN_SHARED_RECEIVER, connection: '2.4g' };
}

/**
 * The X11 SE on its cable (2125), from its owner's recording (2026-12-06,
 * issue #8), through the receiver and on the cable: the X11's blocks, read as
 * the X11's are (drivers/beken-8k-mouse.ts BekenX11SeMouse). 50–24000 DPI in
 * six stages, 125–1000 Hz, angle snapping and ripple control, key response
 * 4–50 ms, sleep 0.5–30 min and deep sleep 1–60 (the vendor software's "sleep
 * level 1" and "sleep"), the five buttons the vendor software lets you remap.
 * No light: the vendor software has no lighting page for it.
 */
function x11SeCable(): DeviceDescriptor {
  const c = x11Cable();
  return {
    ...c,
    model: 'attack-shark-x11-se',
    displayName: 'Attack Shark X11 SE',
    pid: X11_SE_CABLE,
    driver: 'beken-x11-se-mouse',
    artKey: 'attack-shark-x11-se',
    capabilities: c.capabilities.filter((cap) => cap !== 'mouseLighting'),
    spec: {
      dpi: { min: 50, max: 24000, step: 50, stages: 6, colorPerStage: false },
      pollRates: [125, 250, 500, 1000],
      debounceRange: { min: 4, max: 50 },
      sleepPresets: [30, 60, 120, 300, 600, 900, 1200, 1800],
      buttons: 5,
      buttonMap: mouseButtonMap(5),
      buttonActions: BEKEN_BUTTON_ACTIONS,
      deepSleepPresets: DEEP_SLEEP_PRESETS,
    },
  };
}

/** The X11 SE through the shared receiver (FA60), once it has said it is one (model byte 0x07). */
function x11SeReceiver(): DeviceDescriptor {
  return { ...x11SeCable(), pid: BEKEN_SHARED_RECEIVER, connection: '2.4g' };
}

/**
 * The X8 SE through the shared receiver (FA60), once it has said it is one
 * (model byte 0x02), from its owner's recording (2026-12-18, issue #10): the
 * X11 SE's blocks, read as the X11's are (drivers/beken-8k-mouse.ts
 * BekenX8SeMouse). 50–25000 DPI in six stages, 125–1000 Hz, angle snapping
 * and ripple control, key response 4–50 ms, sleep 0.5–30 min and deep sleep
 * 1–60, the five buttons the vendor software lets you remap. No light: the
 * vendor software has no lighting page for it.
 */
function x8SeReceiver(): DeviceDescriptor {
  const c = x11SeCable();
  return {
    ...c,
    model: 'attack-shark-x8-se',
    displayName: 'Attack Shark X8 SE',
    pid: BEKEN_SHARED_RECEIVER,
    connection: '2.4g',
    driver: 'beken-x8-se-mouse',
    artKey: 'attack-shark-x8',
    spec: { ...c.spec, dpi: { min: 50, max: 25000, step: 50, stages: 6, colorPerStage: false } },
  };
}

/**
 * The X8 SE on its cable (2120, the vendor software's PID for it): the same,
 * as the X11 SE's cable is the same as its receiver. Inferred: its recording
 * is through the receiver only.
 */
function x8SeCable(): DeviceDescriptor {
  const r = x8SeReceiver();
  return { ...r, pid: X8_SE_CABLE, connection: undefined, provenance: 'inferred' };
}

/**
 * The V6 through the shared receiver (FA60), once it has said it is one (model
 * byte 0x24), from a community capture of the vendor software on it
 * (drivers/beken-8k-mouse.ts BekenV6Mouse): the X8 SE's settings — 50–25000
 * DPI in six stages, 125–1000 Hz, angle snapping and ripple control, key
 * response, sleep and deep sleep, five buttons. No light: the vendor software
 * has no lighting page for it.
 */
function v6Receiver(): DeviceDescriptor {
  return {
    ...x8SeReceiver(),
    model: 'attack-shark-v6',
    displayName: 'Attack Shark V6',
    driver: 'beken-v6-mouse',
    artKey: 'attack-shark-v6',
  };
}
/** The V6 on its cable (2224): the same, captured on both. */
function v6Cable(): DeviceDescriptor {
  return { ...v6Receiver(), pid: V6_CABLE, connection: undefined };
}

/**
 * The X6 through the shared receiver (FA60), once it has said it is one (model
 * byte 0x85), inferred from the vendor software's code and from a community
 * capture of its own (drivers/beken-8k-mouse.ts BekenX6Mouse): 50–26000 DPI in
 * six stages, 125–1000 Hz, lift-off 1 or 2 mm, ripple control, angle snapping
 * and motion sync (its page shows all four), key response 4–50 ms, sleep
 * 0.5–30 min and deep sleep 1–60, its light, and seven buttons: DPI + and
 * DPI − behind the wheel, which its own software numbers 6 and 7.
 */
function x6Receiver(): DeviceDescriptor {
  const c = x11Cable();
  return {
    ...c,
    model: 'attack-shark-x6',
    displayName: 'Attack Shark X6',
    pid: BEKEN_SHARED_RECEIVER,
    connection: '2.4g',
    driver: 'beken-x6-mouse',
    provenance: 'inferred',
    artKey: 'attack-shark-x6',
    capabilities: [
      'dpi',
      'pollRate',
      'sensorTuning',
      'lod',
      'rippleControl',
      'angleSnapping',
      'motionSync',
      'mouseDebounce',
      'sleepTimer',
      'mouseLighting',
      'buttonRemap',
      'macros',
    ],
    spec: {
      ...c.spec,
      dpi: { min: 50, max: 26000, step: 50, stages: 6, colorPerStage: false },
      lodOptions: [
        { wire: 0, mm: 1 },
        { wire: 1, mm: 2 },
      ],
      buttons: 7,
      buttonMap: [
        ...mouseButtonMap(5),
        { index: 5, label: 'DPI +', x: 50, y: 40, dpi: 0x0200 },
        { index: 6, label: 'DPI -', x: 50, y: 48.5, dpi: 0x0300 },
      ],
    },
  };
}
/** The X6 on its cable (2055, the vendor software's PID for it): the same. */
function x6Cable(): DeviceDescriptor {
  return { ...x6Receiver(), pid: X6_CABLE, connection: undefined };
}

/** The X3 (model byte 0x4D): the X6's settings without a light (its page has none) or DPI buttons to remap. */
function x3Receiver(): DeviceDescriptor {
  const c = x6Receiver();
  const { bodyLight: _light, ...spec } = c.spec;
  return {
    ...c,
    model: 'attack-shark-x3',
    displayName: 'Attack Shark X3',
    driver: 'beken-x3-mouse',
    artKey: 'attack-shark-x3',
    capabilities: c.capabilities.filter((cap) => cap !== 'mouseLighting'),
    spec: { ...spec, buttons: 5, buttonMap: mouseButtonMap(5) },
  };
}
/** The X3 on its cable (201B, the vendor software's PID for it): the same. */
function x3Cable(): DeviceDescriptor {
  return { ...x3Receiver(), pid: X3_CABLE, connection: undefined };
}

/**
 * The R1 through the shared receiver (FA60), once it has said it is one (model
 * byte 0x10), from two owners' recordings (2026-12-05, issue #6; 2026-12-30,
 * issue #12, key response and macros on a newer firmware): the X11's
 * blocks on the receiver's 000B:0000 collection, read a block at a time
 * (drivers/beken-8k-mouse.ts BekenR1Mouse). 50–18000 DPI in six stages,
 * 125–1000 Hz, angle snapping and ripple control, sleep 0.5–30 min, deep
 * sleep 1–60, key response 4–50 ms, macros, and six buttons, its DPI button
 * among them. No light. On its cable (FA61, which X6s and X3s use too) it is
 * only named: nothing tells the three apart there, no battery word and no
 * read-back anyone has seen.
 */
function r1Receiver(): DeviceDescriptor {
  const buttonMap = mouseButtonMap(6);
  // Its DPI button sits behind the wheel, in every photo (the vendor software's "6").
  buttonMap[5] = { ...buttonMap[5]!, x: 49, y: 37, notVisibleInPhoto: false };
  return {
    model: 'attack-shark-r1',
    displayName: 'Attack Shark R1',
    vendor: 'Attack Shark',
    kind: 'mouse',
    vid: BEKEN_VID,
    pid: BEKEN_SHARED_RECEIVER,
    connection: '2.4g',
    // Its battery and DPI-stage announcements (000A:0000, input report 3).
    events: { usagePage: 0x000a, usage: 0x0000 },
    usagePage: 0x000b,
    usage: 0x0000,
    reportLength: 64,
    transport: 'feature-report',
    checksum: 'none',
    driver: 'beken-r1-mouse',
    provenance: 'ported-from-vendor',
    art: null,
    artKey: 'attack-shark-r1',
    identity: 'exact',
    capabilities: [
      'dpi',
      'pollRate',
      'sensorTuning',
      'angleSnapping',
      'rippleControl',
      'mouseDebounce',
      'sleepTimer',
      'buttonRemap',
      'macros',
    ],
    spec: {
      dpi: { min: 50, max: 18000, step: 50, stages: 6, colorPerStage: false, sensor: 'PAW3311' },
      pollRates: [125, 250, 500, 1000],
      debounceRange: { min: 4, max: 50 },
      sleepPresets: [30, 60, 120, 300, 600, 900, 1200, 1800],
      buttons: 6,
      buttonMap,
      buttonActions: BEKEN_BUTTON_ACTIONS,
      deepSleepPresets: DEEP_SLEEP_PRESETS,
    },
  };
}

/**
 * The shared receiver before its mouse has said what it is: opened on its
 * notification collection (000A:0000, input report 3), where the mouse's
 * model byte arrives, and sent nothing (drivers/identify.ts BekenIdentify).
 */
function bekenReceiverPending(): DeviceDescriptor {
  return {
    model: 'beken-receiver',
    displayName: 'Beken receiver',
    vendor: 'Beken',
    kind: 'mouse',
    vid: BEKEN_VID,
    pid: BEKEN_SHARED_RECEIVER,
    connection: '2.4g',
    usagePage: 0x000a,
    usage: 0x0000,
    reportLength: 64,
    transport: 'feature-report',
    checksum: 'none',
    driver: 'beken-identify',
    provenance: 'ported-from-vendor',
    art: null,
    identity: 'pending',
    capabilities: [],
    spec: {},
  };
}

/**
 * The 8K receiver before its mouse has said what it is: the X8 PRO's, which
 * the vendor software shares with the X11 PRO and the X3 PRO. Opened on its
 * notification collection (FF00:0001, input report 3), where the mouse's
 * model byte arrives (`03 08 40 …` from the X8 PRO), and sent nothing.
 */
function beken8kReceiverPending(): DeviceDescriptor {
  return {
    ...bekenReceiverPending(),
    displayName: 'Beken 8K receiver',
    pid: X8_PRO_8K_RECEIVER,
    usagePage: 0xff00,
    usage: 0x0001,
  };
}

/** What is driven behind each receiver, by the model byte of its mouse. */
const DRIVEN_BEHIND_FA60: ReadonlyMap<number, () => DeviceDescriptor> = new Map([
  [0x55, x11Receiver],
  [0x07, x11SeReceiver],
  [0x10, r1Receiver],
  [0x02, x8SeReceiver],
  [0x24, v6Receiver],
  [0x85, x6Receiver],
  [0x4d, x3Receiver],
]);
const DRIVEN_BEHIND_FA65: ReadonlyMap<number, () => DeviceDescriptor> = new Map([[0x08, x8Pro8k]]);

/**
 * What the mouse behind a receiver is, from its model byte: driven when it is
 * one of the above, another Beken model of Attack Shark's a named card,
 * anything else an unknown card. Nothing is written to either card.
 */
export function bekenReceiverDescriptor(
  model: number,
  pid: number = BEKEN_SHARED_RECEIVER,
): DeviceDescriptor {
  const on8k = pid === X8_PRO_8K_RECEIVER;
  const driven = (on8k ? DRIVEN_BEHIND_FA65 : DRIVEN_BEHIND_FA60).get(model);
  if (driven) return driven();
  const endpoint = { vid: BEKEN_VID, pid };
  const note = `model byte 0x${model.toString(16).padStart(2, '0')}`;
  const hit = on8k && !ON_8K_RECEIVER.has(model) ? undefined : BY_MODEL_BYTE.get(model);
  if (!hit) return readOnly(endpoint, 'mouse', 'unknown', note);
  const [name, artKey] = hit;
  return {
    ...readOnly(endpoint, 'mouse', 'unsupported', note, name),
    ...(artKey ? { artKey } : {}),
  };
}

/** The driven Beken descriptors, for demo mode, the lineup and the contract tests. */
export function bekenMouseRoster(): DeviceDescriptor[] {
  return [
    x8Pro8k(),
    x8ProCable(),
    x11Cable(),
    x11Receiver(),
    x11SeCable(),
    x11SeReceiver(),
    r1Receiver(),
    x8SeReceiver(),
    x8SeCable(),
    v6Receiver(),
    v6Cable(),
    x6Receiver(),
    x6Cable(),
    x3Receiver(),
    x3Cable(),
  ];
}

/** The PIDs worked with: the cables driven, both receivers pending until their mouse says what it is. */
const ATTACHED: ReadonlyMap<number, () => DeviceDescriptor> = new Map([
  [X8_PRO_CABLE, x8ProCable],
  [X11_CABLE, x11Cable],
  [X11_SE_CABLE, x11SeCable],
  [X8_SE_CABLE, x8SeCable],
  [V6_CABLE, v6Cable],
  [X6_CABLE, x6Cable],
  [X3_CABLE, x3Cable],
  [BEKEN_SHARED_RECEIVER, bekenReceiverPending],
  [X8_PRO_8K_RECEIVER, beken8kReceiverPending],
]);

/** One of the above; another named model, a never-written card; else null. */
export function bekenDescriptorFor(pid: number): DeviceDescriptor | null {
  const attached = ATTACHED.get(pid);
  if (attached) return attached();
  const hit = BY_PID.get(pid);
  if (!hit) return null;
  const [name, artKey] = hit;
  return {
    ...readOnly({ vid: BEKEN_VID, pid }, 'mouse', 'unsupported', 'Beken platform', name),
    // matched on the mouse collection every one of them has; nothing is opened
    usagePage: 0x01,
    usage: 0x02,
    ...(artKey ? { artKey } : {}),
  };
}
