import type { FirmwareInfo, LiveState, WriteResult } from '@shared/types/live';
import type { Macro } from '@shared/types/macros';
import type {
  ButtonMapping,
  DpiStage,
  PowerSettings,
  SensorSettings,
} from '@shared/types/mouse-settings';
import type { Capability } from '@shared/types/capability';
import type { LightingSettings } from '@shared/types/lighting';
import { macroSlotOf } from '@shared/keyboard-macro';
import { isLongPause, pausesAfterEvents, type MacroPauses } from '@shared/mouse-macro';
import { applicableDpiStages } from '@shared/mouse-wire';
import { toHex } from '../../hid/frame';
import type { IdentityKey } from '../identity-key';
import { Driver, delay, fmtVersion, type BackupPolicy } from './base';

/**
 * Attack Shark mice on the Beken platform (docs/protocol/mouse-beken.md): the
 * X8 PRO through its 8K receiver (1D57:FA65) first, then its cable, then every
 * other model as what differs from those.
 *
 * The 8K receiver, decoded from an owner's USB recording of the vendor's
 * "Attack Shark Software" 1.0.0.2, made with
 * tools/SharkDeck-device-report.bat (78 steps):
 *
 * - Every setting goes out as output report 4 on the vendor collection
 *   FF01:0002, 64 bytes: `04 <len> 00 <cmd> <inner> 01 <body…> <sum>`.
 *   `<len>` counts the frame up to its checksum, `<inner>` the bytes from
 *   `<cmd>` to the end of the body, and `<sum>` is the 16-bit big-endian sum
 *   of every byte before it. A data block ends its body with its own 16-bit
 *   sum of its data bytes (the DPI, power and button blocks; not the poll).
 * - The receiver answers each frame with input report 4 `04 06 c0 01 00 cb`
 *   (it has the frame), then `04 06 c1 <s> 00 <sum>`: s = 01 when the mouse
 *   took it — within 10–700 ms in the recording — and 00 after about two
 *   seconds when it did not answer.
 * - Nothing is ever read. The vendor software keeps the settings itself and
 *   always writes whole blocks; so does this driver. Each block is kept per
 *   model as it last went out (`ctx.state`), a change patches that copy and
 *   sends it whole, and until a block has gone out once it is `SEED_*` below
 *   — which is why the backup policy is `partial` with nothing to read.
 *
 * Sent, exactly as recorded and at least a second apart (how the vendor paced
 * its bursts; on other Beken receivers faster writes froze the link): 0x04
 * (DPI stages + the sensor switches), 0x05 (sleep + key response, its other
 * bytes unchanged), 0x06 (polling), 0x08 (buttons), 0x09 (a macro). Never
 * anything else: 0x0C selects the profile, and on other Beken firmware 0x10 is
 * the bootloader and 0x0B unpairs the receiver.
 *
 * provenance: ported-from-vendor — the frames below reproduce the recorded
 * ones byte for byte (beken-8k-mouse.test.ts), and its owner runs it (issue
 * #1). `inferred`: the stage mask for fewer than six
 * stages, DPI over 12000 other than 40000, the DPI-loop, scroll-down,
 * previous-track, stop and mute codes, and the 0.5–10 min / 4–8 ms ranges'
 * inner values.
 */

export const BEKEN_8K_CMD = { DPI: 0x04, POWER: 0x05, POLL: 0x06, BUTTONS: 0x08 } as const;
const SENT: ReadonlySet<number> = new Set(Object.values(BEKEN_8K_CMD));

const REPORT_ID = 0x04;
export const BEKEN_8K_FRAME_LEN = 64;

const sum16 = (bytes: ArrayLike<number>, from = 0, to = bytes.length): number => {
  let s = 0;
  for (let i = from; i < to; i++) s += bytes[i] ?? 0;
  return s & 0xffff;
};

/** A whole output report: `04 <len> 00 <cmd> <inner> 01 <body…> <sum16>`, zero-padded. */
export function bekenFrame(cmd: number, body: readonly number[]): Uint8Array {
  if (!SENT.has(cmd)) throw new Error(`0x${cmd.toString(16)} is never sent to a Beken receiver`);
  const inner = 3 + body.length;
  const len = 3 + inner + 2;
  if (len > BEKEN_8K_FRAME_LEN) throw new Error(`a ${len}-byte frame does not fit one report`);
  const f = new Uint8Array(BEKEN_8K_FRAME_LEN);
  f.set([REPORT_ID, len, 0x00, cmd, inner, 0x01, ...body]);
  const s = sum16(f, 0, len - 2);
  f[len - 2] = s >> 8;
  f[len - 1] = s & 0xff;
  return f;
}

/** A data block: its bytes, their 16-bit sum, then `pad` zeros. */
const dataBlock = (data: readonly number[], pad: number): number[] => {
  const s = sum16(data);
  return [...data, s >> 8, s & 0xff, ...new Array<number>(pad).fill(0)];
};

// — the DPI block (0x04): 47 data bytes ------------------------------------

/** Data-byte offsets in the DPI block (frame byte = offset + 6). */
const D = {
  /** bit 4: lift-off 2 mm (clear: 1 mm); bit 0: ripple control */
  FLAGS_A: 0,
  /** bit 4: angle snapping; bit 0: motion sync */
  FLAGS_B: 1,
  /** one bit per enabled stage */
  MASK: 2,
  /** one bit per stage stored in 100-DPI steps */
  DOUBLED: 3,
  LOW: 5,
  HIGH: 13,
  /** 1-based; the DPI button changes it without a word on this collection */
  ACTIVE: 21,
  RGB: 22,
} as const;
/** Of the block's eight stage slots, the vendor software uses six. */
const STAGES = 6;
const LOD_2MM = 0x10;
const RIPPLE = 0x01;
const ANGLE = 0x10;
const MOTION = 0x01;

/** The X8 PRO's highest DPI in 50s: above it, the vendor software sends 100s. */
const BEKEN_50S_TOP = 26000;

/**
 * One stage: `(raw + 1) × 50`, raw over two bytes (LOW and HIGH), or
 * `(raw + 1) × 100` with its DOUBLED bit. Recorded: 50 (raw 0) to 12000
 * (239) in 50s, and the factory 40000 as raw 399 doubled. In between, the
 * vendor software's own split: 50s up to 26000, 100s above — so both of its
 * programs write, as two community projects read them (LinShark from the
 * X8 PRO's captures, attack-shark-configurator from AttackShark.exe).
 */
export function encodeBekenDpi(dpi: number): { raw: number; doubled: boolean } {
  const v = Math.max(50, Math.min(40000, Math.round(dpi)));
  if (v <= BEKEN_50S_TOP) return { raw: Math.round(v / 50) - 1, doubled: false };
  return { raw: Math.round(v / 100) - 1, doubled: true };
}

export function decodeBekenDpi(raw: number, doubled: boolean): number {
  return (raw + 1) * (doubled ? 100 : 50);
}

/**
 * The block's eight colours, in the vendor software's order: stage 1 red, then
 * green, blue, yellow, cyan, magenta (orange and white unused). The vendor
 * software always sends them so, and the mouse keeps them so (its cable read).
 *
 * The mouse lights stage n with entry n of the last table it was sent. Shark
 * Deck 0.3.6–0.3.8 turned the table to start at the stage a block made
 * current (from a reading of the owner's 11-23 report that his app's stage
 * numbering, not the mouse, explains): after a block on stage 4 the button
 * lit stage 5 green and, after one on stage 5, stage 6 yellow — entries 5 and
 * 6 of the turned tables those blocks carried (his 11-25 log). So every block
 * goes out with this table as it is, which also puts back one turned before.
 */
const COLOURS: [number, number, number][] = [
  [0xff, 0x00, 0x00],
  [0x00, 0xff, 0x00],
  [0x00, 0x00, 0xff],
  [0xff, 0xff, 0x00],
  [0x00, 0xff, 0xff],
  [0xff, 0x00, 0xff],
  [0xff, 0x40, 0x00],
  [0xff, 0xff, 0xff],
];

/** Stages on: the mask's bits (contiguous from stage 1). */
const stagesOn = (mask: number): number => {
  let n = 0;
  for (let i = 0; i < STAGES; i++) if ((mask >> i) & 1) n++;
  return n;
};

/** The block with the vendor's colour table, whatever one it was kept with. */
export function withVendorColours(d: readonly number[]): number[] {
  const out = [...d];
  COLOURS.forEach((c, i) => out.splice(D.RGB + 3 * i, 3, ...c));
  return out;
}

function dpiData(stages: number[], flagsA: number, flagsB: number): number[] {
  const d = new Array<number>(47).fill(0);
  d[D.FLAGS_A] = flagsA;
  d[D.FLAGS_B] = flagsB;
  d[D.MASK] = (1 << stages.length) - 1;
  stages.forEach((dpi, i) => {
    const { raw, doubled } = encodeBekenDpi(dpi);
    d[D.LOW + i] = raw & 0xff;
    d[D.HIGH + i] = raw >> 8;
    if (doubled) d[D.DOUBLED] = (d[D.DOUBLED] ?? 0) | (1 << i);
  });
  d[D.ACTIVE] = 1;
  COLOURS.forEach((c, i) => d.splice(D.RGB + 3 * i, 3, ...c));
  d[46] = 0x02;
  return d;
}

/**
 * Until Shark Deck has sent a block, it is these. The switches, colours and
 * the bytes Shark Deck never changes are the recording's first frames; the
 * stages are a guess — 3200 / 5600 / 8000 / 40000 were in both of the
 * owner's profiles, so likely the factory ones.
 */
export const SEED_DPI: readonly number[] = dpiData(
  [800, 1600, 3200, 5600, 8000, 40000],
  RIPPLE,
  MOTION,
);

// — the power block (0x05): 8 data bytes -----------------------------------

/** Data-byte offsets in the power block; bytes 0–5 are carried unchanged. */
const P = { SLEEP: 6, DEBOUNCE: 7 } as const;

/**
 * Deep sleep, 1–60 min: the high half of byte 1, then that of byte 2 — the
 * X11's recording (1, 60, 2 and 3 min) and the X8 PRO's (its pages showed 11
 * and 4 min as `b8` and `48`). The low halves are carried unchanged.
 */
export function deepSleepOf(p: readonly number[]): number {
  return (((p[1] ?? 0) >> 4) << 4) | ((p[2] ?? 0) >> 4);
}
export function putDeepSleep(p: number[], minutes: number): void {
  const m = Math.max(1, Math.min(60, Math.round(minutes)));
  p[1] = ((p[1] ?? 0) & 0x0f) | ((m >> 4) << 4);
  p[2] = ((p[2] ?? 0) & 0x0f) | ((m & 0x0f) << 4);
}
/** Bytes 0–5 as recorded; sleep 1 min (half-minutes), key response 8 ms (÷ 2). */
export const SEED_POWER: readonly number[] = [0x00, 0x03, 0xa8, 0x00, 0xff, 0x00, 0x02, 0x04];

// — polling (0x06) ----------------------------------------------------------

/** `06 09 01 <code> <0xFF − code> 00 00 00 00`; the high nibble doubles from 125 Hz. */
export const BEKEN_8K_POLL: Readonly<Record<number, number>> = {
  125: 0x14,
  250: 0x24,
  500: 0x34,
  1000: 0x44,
  2000: 0x54,
  4000: 0x64,
  8000: 0x74,
};
const POLL_FROM_WIRE = Object.fromEntries(
  Object.entries(BEKEN_8K_POLL).map(([hz, w]) => [w, Number(hz)]),
);
const SEED_POLL = BEKEN_8K_POLL[1000]!;

// — buttons (0x08): 18 slots of [action, modifiers, usage] -----------------

/**
 * Shark Deck's button i -> its slot: Left, Right, Middle, button 4 = Forward
 * (the side button nearer the front), button 5 = Backward (the one nearer the
 * rear), the DPI button underneath. Slot 5 is the front button, slot 4 the
 * rear one. How we know: the report tool used to call the rear button
 * "button 4 (Back)" and the front one "button 5 (Forward)", the reverse of the
 * vendor software's numbers; the owner's "button 4" steps went to slot 5 and
 * his "button 5" steps to slot 4. The first driver trusted the tool's names and
 * swapped the two; the owner's test of it showed Shark Deck's button 4 acting
 * on the rear button, whose factory action is Backward (`05`). Slot 6 is an
 * unknown `3c`, 7–15 unused, 16–17 the wheel.
 */
export const BEKEN_8K_BUTTON_SLOTS = [0, 1, 2, 5, 4, 3] as const;

/** The default map, as the recording restored it. */
export const SEED_BUTTONS: readonly number[] = [
  0x02, 0x03, 0x04, 0x0d, 0x05, 0x06, 0x3c, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01,
  0x0a, 0x09,
].flatMap((a) => [a, 0x00, 0x00]);

const ACT = { DISABLED: 0x01, FIRE: 0x08, EASY_AIM: 0x10, KEY: 0x11, MACRO: 0x12 } as const;

/**
 * The macro, as the X8 PRO's vendor software sent it (both recordings,
 * macro.assign and macro.repeat): the id of the button it is for (below), then
 * 106 data bytes — four zeros (the first says how it plays: 0, a number of
 * times), the repeat count, the event count, two bytes an event (the delay
 * after it in ms, its top bit set on a release; the key's usage) — and their
 * 16-bit sum. The vendor's editor shows each event with its own delay
 * ("A Pushed 100, A Release 10, B Pushed 100, B Release 1" = `64 04 8a 04 64 05
 * 81 05`). A mouse button goes as `f1`–`f5` (left, right, middle, back,
 * forward) in the key's place: `inferred` — in none of our recordings, but in
 * LinShark's capture of the X8 PRO's own software (all five), the X11
 * community driver's and the vendor's code as attack-shark-configurator read it.
 */
const MACRO_DATA = 106;

/**
 * The id a button keeps its macro under, in Shark Deck's button order (left,
 * right, middle, button 4, button 5, the DPI button; 0: that button holds
 * none). The button's own bytes name it (`12 00 <id>`), and so does the
 * upload: one macro a button, and in every recording the vendor software gives
 * each button its own id, never another's.
 *
 * Shark Deck kept a single macro at `11`, on whichever button, up to 0.3.16.
 * That is button 4's on the X8 PRO, whose owner's macros worked; but button
 * 5's on the X11 SE, whose owner's did not (issue #8), and no button's at all
 * on the X11, the R1, the X6 and the X3, whose ids are their buttons' places in
 * the button block, counted from 1 (`BekenX11Mouse.macroIds`).
 *
 * The left button holds none: it is the one that always clicks (its row in the
 * Buttons tab is locked).
 */
const OLD_MACRO_ID = 0x11;
/**
 * The X8 family's. Recorded: button 4 at `11` (the X8 PRO, the X8 SE), button 5
 * at `0d` (the X8 SE). Right and middle, and the V6 whole, are the
 * shark-config-mac project's (MIT): four ids a button, counted from `01` in the
 * button block's order, so that a long macro can run on into the next. Its
 * table gives every id recorded here too, but it ran no macro on these mice.
 * `inferred`: the X8 PRO's DPI button, given the left button's `01`, which
 * Shark Deck leaves unused.
 */
const X8_MACRO_IDS: readonly number[] = [0, 0x05, 0x09, 0x11, 0x0d, 0x01];
/** The X11 SE's: button 4 at `0d` and button 5 at `11` recorded, right and middle from the same table. */
const X11_SE_MACRO_IDS: readonly number[] = [0, 0x05, 0x09, 0x0d, 0x11];
export const BEKEN_MACRO_MAX_EVENTS = (MACRO_DATA - 6) / 2;

/**
 * The pause after a macro event, by driver. One past 127 units goes as what is
 * left of its blocks, then a second pair: the blocks, and `03`.
 *
 * - 1 ms, blocks of 100: the X8 PRO (its recordings: the vendor's "100" sent as
 *   `64`). `inferred` for the X8 SE and the V6: the shark-config-mac project's
 *   table (MIT) has them so, and the X8 SE's recording sent `0a 8a 0a 81`, the
 *   vendor editor's default 10 with a last event of 1, as the X8 PRO's end.
 * - 10 ms, blocks of 200: the X11 SE (its recording pictures the vendor's
 *   editor at 10 ms an event, sent as `01`), the X11 (its community driver's
 *   captures), the R1 (that project read `0a 05 07 03`, 1500 ms, back off one),
 *   the X3 (its owner's tests, short pauses only). `inferred`: the X6.
 *
 * `ported-from-vendor`: the long form, which none of our recordings has — the
 * X11 driver, shark-config-mac's reference values and attack-shark-configurator
 * agree on it — with the longest pause, and the ten long ones an X6 or X3 macro
 * holds.
 */
const PAUSES_1MS: MacroPauses = { unitMs: 1, blockMs: 100, maxMs: 25_599 };
const PAUSES_10MS: MacroPauses = { unitMs: 10, blockMs: 200, maxMs: 50_000 };
const MACRO_PAUSES: Record<string, MacroPauses> = {
  'beken-8k-mouse': PAUSES_1MS,
  'beken-8k-mouse-cable': PAUSES_1MS,
  'beken-x8-se-mouse': PAUSES_1MS,
  'beken-v6-mouse': PAUSES_1MS,
  'beken-x6-mouse': { ...PAUSES_10MS, maxLong: 10 },
  'beken-x3-mouse': { ...PAUSES_10MS, maxLong: 10 },
};
export const bekenMacroPauses = (driver: string): MacroPauses =>
  MACRO_PAUSES[driver] ?? PAUSES_10MS;
const LONG_PAUSE = 0x03;
/** A mouse button in a macro: the editor's bit (1 left, 2 right, 4 middle, 8 back, 16 forward) -> its code. */
const MACRO_MOUSE: ReadonlyMap<number, number> = new Map([
  [0x01, 0xf1],
  [0x02, 0xf2],
  [0x04, 0xf3],
  [0x08, 0xf4],
  [0x10, 0xf5],
]);

/** A macro's 106 data bytes, its pauses as `p` has them, or why this mouse cannot hold it. */
export function encodeBekenMacro(m: Macro, p: MacroPauses = PAUSES_1MS): number[] | string {
  const events: { up: boolean; usage: number }[] = [];
  for (const s of m.steps) {
    if (s.type === 'delay') continue;
    if (s.type === 'mouse') {
      const code = MACRO_MOUSE.get(Number(s.value));
      if (code === undefined) return 'A macro on this mouse takes one mouse button at a time.';
      events.push({ up: s.action === 'up', usage: code });
      continue;
    }
    if (s.type !== 'key') return 'A macro on this mouse takes keys and mouse buttons only.';
    const usage = typeof s.value === 'number' ? s.value : parseInt(String(s.value ?? ''), 16);
    if (!Number.isInteger(usage) || usage <= 0 || usage > 0xe7) {
      return `This mouse cannot send the key ${String(s.value)} in a macro.`;
    }
    events.push({ up: s.action === 'up', usage });
  }
  if (!events.length) return 'The macro has no key or button in it.';
  const pauses = pausesAfterEvents(m.steps);
  if (pauses.some((ms) => ms > p.maxMs)) {
    return `A delay in a macro on this mouse is ${p.maxMs} ms at most.`;
  }
  const long = pauses.filter((ms) => isLongPause(ms, p)).length;
  if (p.maxLong !== undefined && long > p.maxLong) {
    return `A macro on this mouse holds ${p.maxLong} delays over ${0x7f * p.unitMs} ms at most.`;
  }
  const count = events.length + long;
  if (count > BEKEN_MACRO_MAX_EVENTS) {
    return `A macro on this mouse holds ${BEKEN_MACRO_MAX_EVENTS} key events at most, and a delay over ${0x7f * p.unitMs} ms counts as one.`;
  }
  const data = new Array<number>(MACRO_DATA).fill(0);
  data[4] = Math.max(1, Math.min(0xff, Math.round(m.repeatCount || 1)));
  data[5] = count;
  let at = 6;
  events.forEach((e, i) => {
    const ms = pauses[i] ?? 0;
    const units = Math.round(ms / p.unitMs);
    const block = p.blockMs / p.unitMs;
    const own = isLongPause(ms, p) ? units % block : units;
    // Never 0, which no vendor software sends.
    data[at++] = (e.up ? 0x80 : 0) | Math.max(1, own);
    data[at++] = e.usage;
    if (own !== units) {
      data[at++] = Math.floor(units / block);
      data[at++] = LONG_PAUSE;
    }
  });
  return data;
}

const pad64 = (b: number[]) => Uint8Array.from([...b, ...new Array<number>(64 - b.length).fill(0)]);

/** On the cable: two feature reports 9, `09 40 <id> <page> <data…>`, the second ending with the sum. */
export function bekenCableMacroFrames(data: readonly number[], id: number): Uint8Array[] {
  const s = sum16(data);
  return [
    pad64([0x09, 0x40, id, 0x00, ...data.slice(0, 60)]),
    pad64([0x09, 0x40, id, 0x01, ...data.slice(60), s >> 8, s & 0xff]),
  ];
}

/**
 * Through the 8K receiver: two output reports 4, `04 40 00 09 6f <id> <data 56>`
 * and `04 39 01 <data 50> <its sum>`, each closed by the sum of its own bytes.
 */
export function bekenReceiverMacroFrames(data: readonly number[], id: number): Uint8Array[] {
  const ds = sum16(data);
  const first = [0x04, 0x40, 0x00, 0x09, 0x6f, id, ...data.slice(0, 56)];
  const second = [0x04, 0x39, 0x01, ...data.slice(56), ds >> 8, ds & 0xff];
  return [first, second].map((f) => {
    const fs = sum16(f);
    return pad64([...f, fs >> 8, fs & 0xff]);
  });
}

/** `button` children (vendor values) <-> action byte. */
const MOUSE_BUTTON: ReadonlyMap<number, number> = new Map([
  [0x0100, 0x02], // left
  [0x0200, 0x03], // right
  [0x0400, 0x04], // wheel click
  [0x0800, 0x05], // backward: slot 4's default
  [0x1000, 0x06], // forward: slot 5's default
]);
/** `dpiSwitch`: DPI loop is the DPI button's own default (inferred), + and − recorded. */
const DPI_SWITCH: ReadonlyMap<number, number> = new Map([
  [0x0100, 0x0d],
  [0x0200, 0x0e],
  [0x0300, 0x0f],
]);
/** `scrollUD`: up recorded; down is the wheel's other default slot (inferred). */
const SCROLL: ReadonlyMap<number, number> = new Map([
  [0x0100, 0x09],
  [0x0200, 0x0a],
]);
/** Consumer usage <-> action byte: next, play, volume ± recorded; previous, stop, mute fill the run. */
const MEDIA: ReadonlyMap<number, number> = new Map([
  [0x00b6, 0x16],
  [0x00b5, 0x17],
  [0x00cd, 0x18],
  [0x00b7, 0x19],
  [0x00e2, 0x1a],
  [0x00e9, 0x1b],
  [0x00ea, 0x1c],
  // The X8 PRO owner's 11-23 recording, one each: calculator, email, browser
  // forward, back, stop, My Computer, refresh, home.
  [0x0192, 0x1d],
  [0x018a, 0x1e],
  [0x0225, 0x20],
  [0x0224, 0x21],
  [0x0226, 0x22],
  [0x0194, 0x23],
  [0x0227, 0x24],
  [0x0223, 0x25],
  // …and its 11-24 one: media player, search (previous and stop confirmed above).
  [0x0183, 0x15],
  [0x0221, 0x26],
]);
/** Favorites is no media code: the vendor software sends Ctrl + Shift + O (the same recording). */
const FAVORITES = 0x022a;
const FAVORITES_KEYS: [number, number, number] = [0x11, 0x03, 0x12];
const invert = (m: ReadonlyMap<number, number>) => new Map([...m].map(([k, v]) => [v, k]));
const MOUSE_BUTTON_FROM = invert(MOUSE_BUTTON);
const DPI_SWITCH_FROM = invert(DPI_SWITCH);
const SCROLL_FROM = invert(SCROLL);
const MEDIA_FROM = invert(MEDIA);

const isModifier = (usage: number) => usage >= 0xe0 && usage <= 0xe7;

/**
 * A mapping as its slot's three bytes, or why this mouse cannot do it.
 * `macroId`: what the button keeps its macro under (0: it holds none).
 */
export function encodeBekenButton(
  m: ButtonMapping,
  macroId = 0,
): [number, number, number] | string {
  const pick = (table: ReadonlyMap<number, number>, v: number | undefined) =>
    v === undefined ? undefined : table.get(v);
  let action: number | undefined;
  switch (m.actionKey) {
    case 'button':
      action = pick(MOUSE_BUTTON, m.param);
      break;
    case 'dpiSwitch':
      action = pick(DPI_SWITCH, m.param);
      break;
    case 'scrollUD':
      action = pick(SCROLL, m.param);
      break;
    case 'multimedia': {
      const v = m.multimedia ?? m.param;
      if (v === FAVORITES) return [...FAVORITES_KEYS];
      action = pick(MEDIA, v);
      break;
    }
    case 'firepower':
      // Clicks while held; the vendor software sets nothing else (11-23).
      return [ACT.FIRE, 0x00, 0x00];
    case 'easyAim':
      // Its byte 3 as the vendor software sends it, which offers no setting.
      return [ACT.EASY_AIM, 0x00, 0x03];
    case 'disable':
      action = ACT.DISABLED;
      break;
    case 'macro':
      return macroId ? [ACT.MACRO, 0x00, macroId] : 'This button cannot play a macro.';
    case 'combo': {
      const keys = (m.combo ?? []).filter((k) => !isModifier(k));
      if (keys.length !== 1) return 'A shortcut on this mouse is one key, with any modifiers.';
      const mods = (m.combo ?? [])
        .filter(isModifier)
        .reduce((bits, k) => bits | (1 << (k - 0xe0)), 0);
      return [ACT.KEY, mods, keys[0]! & 0xff];
    }
    default:
      return 'This mouse has no such button action.';
  }
  return action === undefined ? 'This mouse has no such button action.' : [action, 0x00, 0x00];
}

/** A slot's bytes as a mapping the Buttons tab shows. `button`: whose they are, a macro's slot (`readMacros`). */
export function decodeBekenButton([action, mods, usage]: number[], button?: number): ButtonMapping {
  const a = action ?? ACT.DISABLED;
  if (a === ACT.DISABLED) return { actionKey: 'disable', action: a };
  if (a === ACT.FIRE) return { actionKey: 'firepower', action: a };
  if (a === ACT.EASY_AIM) return { actionKey: 'easyAim', action: a };
  if (a === ACT.MACRO) {
    return {
      actionKey: 'macro',
      action: a,
      ...(button === undefined ? {} : { macroSlot: button }),
    };
  }
  if (a === ACT.KEY) {
    const combo: number[] = [];
    for (let bit = 0; bit < 8; bit++) if (((mods ?? 0) >> bit) & 1) combo.push(0xe0 + bit);
    if (usage) combo.push(usage);
    return { actionKey: 'combo', action: a, combo };
  }
  const found: [string, number | undefined][] = [
    ['button', MOUSE_BUTTON_FROM.get(a)],
    ['dpiSwitch', DPI_SWITCH_FROM.get(a)],
    ['scrollUD', SCROLL_FROM.get(a)],
  ];
  for (const [actionKey, param] of found)
    if (param !== undefined) return { actionKey, action: a, param };
  const media = MEDIA_FROM.get(a);
  if (media !== undefined)
    return { actionKey: 'multimedia', action: a, multimedia: media, param: media };
  return { actionKey: 'undefined', action: a };
}

// — the driver --------------------------------------------------------------

type BlockKey = 'dpi' | 'power' | 'poll' | 'buttons';
const SEEDS: Record<BlockKey, readonly number[]> = {
  dpi: SEED_DPI,
  power: SEED_POWER,
  poll: [SEED_POLL],
  buttons: SEED_BUTTONS,
};

/** Read off an input report 4: `04 06 c0|c1 <status> <sum16>`, or null. */
function ackOf(r: Uint8Array): { stage: 'got' | 'done'; ok: boolean } | null {
  if (r[0] !== REPORT_ID || r[1] !== 0x06 || r.length < 6) return null;
  if (sum16(r, 0, 4) !== (((r[4] ?? 0) << 8) | (r[5] ?? 0))) return null;
  if (r[2] === 0xc0) return { stage: 'got', ok: r[3] === 0x01 };
  if (r[2] === 0xc1) return { stage: 'done', ok: r[3] === 0x01 };
  return null;
}

const NOT_CONFIRMED =
  'The mouse did not confirm the change. Move it to wake it, check it is on 2.4 GHz with this receiver, and try again.';

export class Beken8kMouse extends Driver {
  /** How long to wait for the mouse's answer (`c1`): its "no" came after ~2.1 s. */
  protected ackTimeoutMs = 3000;
  /** The least time between two frames. */
  protected minGapMs = 1000;
  protected lastSentAt = 0;
  private readonly blocks = new Map<BlockKey, number[]>();

  // — what a model may do its own way (BekenX11Mouse) ---------------------------

  /** Shark Deck's button i -> its slot in the button block. */
  protected get slots(): readonly number[] {
    return BEKEN_8K_BUTTON_SLOTS;
  }

  /** A block until one has gone out. */
  protected seed(key: BlockKey): readonly number[] {
    return SEEDS[key];
  }

  /** Stage i's DPI, as the DPI block holds it. */
  protected stageDpi(d: readonly number[], i: number): number {
    return decodeBekenDpi(
      (d[D.LOW + i] ?? 0) | ((d[D.HIGH + i] ?? 0) << 8),
      (((d[D.DOUBLED] ?? 0) >> i) & 1) === 1,
    );
  }

  protected putStageDpi(d: number[], i: number, dpi: number): void {
    const { raw, doubled } = encodeBekenDpi(dpi);
    d[D.LOW + i] = raw & 0xff;
    d[D.HIGH + i] = raw >> 8;
    d[D.DOUBLED] = doubled ? (d[D.DOUBLED] ?? 0) | (1 << i) : (d[D.DOUBLED] ?? 0) & ~(1 << i);
  }

  /** The sensor switches, the DPI block's first two bytes. */
  protected sensorOf(d: readonly number[]): SensorSettings {
    const a = d[D.FLAGS_A] ?? 0;
    const b = d[D.FLAGS_B] ?? 0;
    return {
      lod: a & LOD_2MM ? 1 : 0,
      rippleControl: (a & RIPPLE) !== 0,
      angleSnapping: (b & ANGLE) !== 0,
      motionSync: (b & MOTION) !== 0,
    };
  }

  protected putSensor(d: number[], s: SensorSettings): void {
    const set = (at: number, bit: number, on: boolean | undefined) => {
      if (on !== undefined) d[at] = on ? (d[at] ?? 0) | bit : (d[at] ?? 0) & ~bit;
    };
    set(D.FLAGS_A, LOD_2MM, s.lod === undefined ? undefined : s.lod === 1);
    set(D.FLAGS_A, RIPPLE, s.rippleControl);
    set(D.FLAGS_B, ANGLE, s.angleSnapping);
    set(D.FLAGS_B, MOTION, s.motionSync);
  }

  /** A block as it last went out, else its seed. */
  protected async block(key: BlockKey): Promise<number[]> {
    const have = this.blocks.get(key);
    if (have) return [...have];
    const seed = this.seed(key);
    const kept = await this.state?.get(`beken8k.${key}`).catch(() => undefined);
    const ok =
      Array.isArray(kept) &&
      kept.length === seed.length &&
      kept.every((n) => Number.isInteger(n) && n >= 0 && n <= 255);
    const b = ok ? (kept as number[]) : [...seed];
    this.blocks.set(key, b);
    return [...b];
  }

  private frameFor(key: BlockKey, data: readonly number[]): Uint8Array {
    switch (key) {
      case 'dpi':
        return bekenFrame(BEKEN_8K_CMD.DPI, dataBlock(data, 4));
      case 'power':
        return bekenFrame(BEKEN_8K_CMD.POWER, dataBlock(data, 2));
      case 'buttons':
        return bekenFrame(BEKEN_8K_CMD.BUTTONS, dataBlock(data, 0));
      case 'poll': {
        const code = data[0] ?? SEED_POLL;
        return bekenFrame(BEKEN_8K_CMD.POLL, [code, 0xff - code, 0, 0, 0, 0]);
      }
    }
  }

  /** A block as the mouse has it now: kept for the next change, on every connection. */
  protected async remember(key: BlockKey, data: readonly number[]): Promise<void> {
    this.blocks.set(key, [...data]);
    await this.state?.set(`beken8k.${key}`, [...data]).catch(() => undefined);
  }

  /** Send a block whole; it is kept only once the mouse has said it took it. */
  protected async send(key: BlockKey, data: number[]): Promise<WriteResult> {
    // The vendor's colours, so each stage lights its own (see COLOURS).
    if (key === 'dpi') data = withVendorColours(data);
    const result = await this.transmit(key, data);
    if (result.ok) await this.remember(key, data);
    return result;
  }

  /** The block on the wire, through the receiver: a frame, then its two answers. */
  protected async transmit(key: BlockKey, data: number[]): Promise<WriteResult> {
    const tx = this.frameFor(key, data);
    const frames = [toHex(tx)];
    const wait = this.lastSentAt + this.minGapMs - Date.now();
    if (wait > 0) await delay(wait);
    const result = await this.ch.transaction(async (io): Promise<WriteResult> => {
      // Answers to earlier frames (ours, or the vendor software's) may still
      // be queued, and every answer looks alike: drop them first.
      for (let i = 0; i < 64 && (await io.read(1, BEKEN_8K_FRAME_LEN)); i++);
      try {
        await io.write(tx);
      } catch (e) {
        return { ok: false, verified: 'unverified', error: String(e), frames };
      } finally {
        this.lastSentAt = Date.now();
      }
      const deadline = Date.now() + this.ackTimeoutMs;
      let got = false;
      while (Date.now() < deadline) {
        const r = await io.read(
          Math.max(1, Math.min(250, deadline - Date.now())),
          BEKEN_8K_FRAME_LEN,
        );
        const a = r && ackOf(r);
        if (!a) continue;
        frames.push(toHex(r));
        if (a.stage === 'got') {
          got = true;
          continue;
        }
        return a.ok
          ? { ok: true, verified: 'match', frames }
          : { ok: false, verified: 'unverified', error: NOT_CONFIRMED, frames };
      }
      return {
        ok: false,
        verified: 'unverified',
        error: got ? NOT_CONFIRMED : 'The receiver did not answer.',
        frames,
      };
    });
    return result;
  }

  protected refuse(error: string): WriteResult {
    return { ok: false, verified: 'unverified', error };
  }

  // — what a poll may ask: nothing goes out ---------------------------------

  /**
   * The receiver is there; whether the mouse is awake shows only when a change
   * goes out. Each pass also takes what the mouse announced: the handle opens
   * on the first read and keeps only what arrives after it, so listening only
   * at the minute's battery poll left the battery unknown for a minute or more
   * (the X8 PRO's owner, 11-23). Nothing is sent.
   */
  override async ping(): Promise<boolean> {
    await this.listen().catch(() => undefined);
    return true;
  }

  override async getFirmware(): Promise<FirmwareInfo> {
    const release = this.ch.descriptorRelease;
    return {
      device: null,
      receiver: release === undefined ? null : fmtVersion(release),
      ...(release === undefined ? {} : { receiverRaw: release }),
    };
  }

  // — DPI ---------------------------------------------------------------------

  override async readDpiStages(): Promise<DpiStage[]> {
    const d = await this.block('dpi');
    const mask = d[D.MASK] ?? 0x3f;
    return Array.from({ length: STAGES }, (_, i) => ({
      index: i,
      dpi: this.stageDpi(d, i),
      // Stage i lights with its own colour in the vendor's order (see COLOURS):
      // Shark Deck's blocks keep it so, however the table is turned.
      color: [...COLOURS[i]!],
      enabled: ((mask >> i) & 1) === 1,
    }));
  }

  override async setDpiStages(stages: DpiStage[]): Promise<WriteResult> {
    const live = applicableDpiStages(stages).slice(0, STAGES);
    if (!live.length) return this.refuse('At least one DPI stage has to stay on.');
    const d = await this.dpiBlock();
    d[D.MASK] = (1 << live.length) - 1;
    live.forEach((s, i) => this.putStageDpi(d, i, s.dpi));
    // On a stage this takes away, the mouse moves to the last one left.
    const moves = (d[D.ACTIVE] ?? 1) > live.length;
    if (moves) d[D.ACTIVE] = live.length;
    const r = await this.send('dpi', d);
    if (moves && r.ok) this.heard.stage = live.length;
    return r;
  }

  /**
   * The stage it is on: the one it last announced, else the block's own (the
   * mouse's, read over the cable; through the receiver the one last sent or
   * heard, kept). It used to answer nothing, which the DPI tab showed as
   * "couldn't read this from the device", with no stage picked until the DPI
   * button was pressed (the X8 PRO's owner, 11-24).
   */
  override async readActiveDpiStage(): Promise<number | null> {
    await this.listen();
    const s = this.heard.stage ?? (await this.block('dpi'))[D.ACTIVE];
    return s !== undefined && s >= 1 && s <= STAGES ? s - 1 : null;
  }

  /**
   * Stage i made the one the mouse is on: the DPI block with its active byte
   * set, as the vendor software does it (the 11-19 recording's "stage 1
   * active again", the 11-23 one's "a stage in the middle"). It was refused
   * as "DPI stage not supported" (the X8 PRO's owner, 11-24).
   */
  override async setActiveDpiStage(i: number): Promise<WriteResult> {
    const d = await this.dpiBlock();
    const on = stagesOn(d[D.MASK] ?? 0x3f);
    if (!Number.isInteger(i) || i < 0 || i >= on) return this.refuse(`no DPI stage ${i + 1}`);
    d[D.ACTIVE] = i + 1;
    const r = await this.send('dpi', d);
    if (r.ok) this.heard.stage = i + 1;
    return r;
  }

  /**
   * The DPI block to change, on the stage the mouse last said it is on: a
   * change sends the active stage too, and through the receiver the block is
   * only what Shark Deck last sent — the X8 PRO's owner saw every sensor
   * change put the mouse back on that stage.
   */
  protected async dpiBlock(): Promise<number[]> {
    const d = await this.block('dpi');
    await this.listen();
    const stage = this.heard.stage;
    if (stage && stage <= STAGES) d[D.ACTIVE] = stage;
    return d;
  }

  // — sensor switches (the DPI block's first two bytes) ----------------------

  override async readSensor(): Promise<SensorSettings> {
    return this.sensorOf(await this.block('dpi'));
  }

  override async setSensor(s: SensorSettings): Promise<WriteResult> {
    if (s.lod !== undefined && s.lod !== 0 && s.lod !== 1) {
      return this.refuse(`lift-off code ${s.lod} is not one this sensor has`);
    }
    const d = await this.dpiBlock();
    this.putSensor(d, s);
    return this.send('dpi', d);
  }

  // — polling -------------------------------------------------------------------

  /** The byte's high half is the rate through the receiver; the low half is the
   *  cable's (Beken8kCableMouse), carried unchanged. */
  override async readPollRate(): Promise<number | null> {
    const [code] = await this.block('poll');
    return POLL_FROM_WIRE[((code ?? SEED_POLL) & 0xf0) | 0x04] ?? null;
  }

  override async setPollRate(hz: number): Promise<WriteResult> {
    const code = BEKEN_8K_POLL[hz];
    if (code === undefined) return this.refuse(`poll rate not offered: ${hz} Hz`);
    const [kept] = await this.block('poll');
    return this.send('poll', [(code & 0xf0) | ((kept ?? SEED_POLL) & 0x0f || 0x04)]);
  }

  // — sleep and key response (the power block) ----------------------------------

  override async readPower(): Promise<PowerSettings> {
    const p = await this.block('power');
    return {
      sleepTimerSec: (p[P.SLEEP] ?? 2) * 30,
      never: false,
      deepSleepSec: deepSleepOf(p) * 60,
    };
  }

  /** Sleep in half-minutes, 30 s to 30 min (the owner's slider); no "never". Deep sleep in minutes. */
  override async setPower(pw: PowerSettings): Promise<WriteResult> {
    const half = Math.max(1, Math.min(60, Math.round((pw.sleepTimerSec || 30) / 30)));
    const p = await this.block('power');
    p[P.SLEEP] = half;
    if (pw.deepSleepSec) putDeepSleep(p, pw.deepSleepSec / 60);
    return this.send('power', p);
  }

  override async readDebounce(): Promise<number | null> {
    const p = await this.block('power');
    return (p[P.DEBOUNCE] ?? 4) * 2;
  }

  /** Sent as ms ÷ 2: 4–50 ms (50 recorded over the cable as 0x19). */
  override async setDebounce(ms: number): Promise<WriteResult> {
    const r = this.d.spec.debounceRange ?? { min: 4, max: 8 };
    const v = Math.max(r.min, Math.min(r.max, Math.round(ms / 2) * 2));
    const p = await this.block('power');
    p[P.DEBOUNCE] = v / 2;
    return this.send('power', p);
  }

  // — buttons -------------------------------------------------------------------

  override async readButtons(): Promise<Record<number, ButtonMapping>> {
    const b = await this.block('buttons');
    const out: Record<number, ButtonMapping> = {};
    this.slots.forEach((slot, i) => {
      out[i] = decodeBekenButton(b.slice(3 * slot, 3 * slot + 3), i);
    });
    return out;
  }

  override async setButtonMapping(button: number, m: ButtonMapping): Promise<WriteResult> {
    const slot = this.slots[button];
    if (slot === undefined) return this.refuse(`no button ${button + 1}`);
    const bytes = encodeBekenButton(m, this.macroIds[button]);
    if (typeof bytes === 'string') return this.refuse(bytes);
    const b = await this.block('buttons');
    b.splice(3 * slot, 3, ...bytes);
    return this.send('buttons', b);
  }

  // — what the mouse says unasked ----------------------------------------------

  /** Its last battery report, and the stage (1-based) it last said it is on. */
  protected heard: { battery?: { level: number | null; charging: boolean }; stage?: number } = {};
  /** The stage last kept in the DPI block (`keepStage`). */
  private stageKept: number | undefined;
  private waitedForBattery = false;
  /** How long the first battery poll waits for a report (they come every 2 s). */
  protected firstBatteryWaitMs = 2_100;
  /**
   * Whether the mouse says it took a change (`03 <model> 50 00 <report>`, on
   * its announcement collection): true once it has, false once a change was
   * read back though it said nothing, unknown until either.
   */
  protected answers: boolean | undefined;

  /**
   * One announcement (input report 3, `03 <model> …`; every recording). Kept:
   *
   * - `40 <state> <level>`, its battery, every 2 s — `41` from the V6 (`03 24
   *   41 01 64`, a community capture of the vendor software). State 3 is
   *   charging, on its cable: the vendor software shows that and no level (the
   *   X8 PRO owner's video, 11-24), and so does Shark Deck. State 2 is full,
   *   whatever its level says, and a level out of range is passed over — how
   *   the vendor software reads them (attack-shark-x11, attack-shark-x3-linux).
   *   State 0 is a mouse asleep, its level still good (the X3's captures).
   * - `10 <stage>`, when its DPI button moves.
   *
   * Given back: the report a `50 00 <report>` says it took.
   */
  protected take(r: Uint8Array): number | undefined {
    if (r[0] !== 0x03 || r.length < 4) return undefined;
    const [, , what, a, b] = r;
    if (what === 0x50 && a === 0x00 && b !== undefined) {
      this.answers = true;
      return b;
    }
    if ((what === 0x40 || what === 0x41) && b !== undefined) {
      if (a === 0x03) this.heard.battery = { level: null, charging: true };
      else if (a === 0x02) this.heard.battery = { level: 100, charging: false };
      else if (b >= 1 && b <= 100) {
        this.heard.battery = { level: this.batteryPercent(b), charging: false };
      }
    }
    if (what === 0x10 && a !== undefined && a >= 1 && a <= STAGES) this.heard.stage = a;
    return undefined;
  }

  /**
   * Takes what the mouse announced since the last look, on its announcement
   * collection (DeviceDescriptor.events). Nothing is sent.
   */
  protected async listen(): Promise<void> {
    for (let i = 0; i < 64; i++) {
      const r = await this.ch.readEvent(0).catch(() => null);
      if (!r) break;
      this.take(r);
    }
    // Kept as the stage it is on, so the next start shows it before the mouse
    // says it again (it only says when the DPI button moves). Nothing is sent.
    const now = this.heard.stage;
    if (now !== undefined && now !== this.stageKept) {
      this.stageKept = now;
      await this.keepStage(now).catch(() => undefined);
    }
  }

  /** The battery as the announcement gives it: a percentage (`0x64` full: the X8 PRO, the X11). */
  protected batteryPercent(level: number): number {
    return Math.min(100, level);
  }

  /** The kept DPI block on `stage`, without asking the mouse (the receiver's way to keep it). */
  private async keepStage(stage: number): Promise<void> {
    const d = await Beken8kMouse.prototype.block.call(this, 'dpi');
    if (d[D.ACTIVE] === stage) return;
    d[D.ACTIVE] = stage;
    await this.remember('dpi', d);
  }

  override async getBattery(): Promise<{
    level: number | null;
    charging: boolean;
    raw?: number | null;
    millivolts?: number | null;
  }> {
    await this.listen();
    // It reports every 2 s: the first poll, just after the handle opened,
    // waits for one report, once.
    if (!this.heard.battery && !this.waitedForBattery) {
      this.waitedForBattery = true;
      await delay(this.firstBatteryWaitMs);
      await this.listen();
    }
    const b = this.heard.battery;
    return { level: b?.level ?? null, charging: b?.charging ?? false, raw: null, millivolts: null };
  }

  /** The stage it is on, as it announced it: nothing is sent. */
  override async readLiveState(): Promise<LiveState | null> {
    await this.listen();
    const s = this.heard.stage;
    return { activeDpiStage: s ? s - 1 : null, dpiStageCount: null, pollRate: null };
  }

  // — its macros (report 9): one a button, never read back by the vendor software ---

  /** The id each of Shark Deck's buttons keeps its macro under (X8_MACRO_IDS); 0: it holds none. */
  protected get macroIds(): readonly number[] {
    return X8_MACRO_IDS;
  }

  /**
   * Whether the macro of Shark Deck 0.3.16 and older plays: the one it kept,
   * at `11`, on each button given it. It does on the X8 PRO (its owner's); it
   * did not on the X11 SE (issue #8), and no one has said so of the others.
   */
  protected readonly playsOldMacro: boolean = true;

  /** The macros Shark Deck put on the mouse, by the id each went under. */
  private async keptMacros(): Promise<Record<number, Macro>> {
    const read = async (key: string) => this.state?.get(key).catch(() => undefined);
    const isMacro = (m: unknown): m is Macro => Array.isArray((m as Macro | null)?.steps);
    const kept = await read('beken8k.macros');
    if (kept && typeof kept === 'object') {
      return Object.fromEntries(Object.entries(kept).filter(([, m]) => isMacro(m)));
    }
    const old = this.playsOldMacro ? await read('beken8k.macro') : undefined;
    return isMacro(old) ? { [OLD_MACRO_ID]: old } : {};
  }

  /** The id of the macro button i plays, off the button block; 0: none this mouse is known to play there. */
  private macroOn(b: readonly number[], i: number): number {
    const at = 3 * (this.slots[i] ?? 0);
    const id = b[at] === ACT.MACRO ? (b[at + 2] ?? 0) : 0;
    return id === this.macroIds[i] || (this.playsOldMacro && id === OLD_MACRO_ID) ? id : 0;
  }

  /** What each button plays, as `onboard-<button>`. */
  override async readMacros(): Promise<Macro[]> {
    const b = await this.block('buttons');
    const kept = await this.keptMacros();
    return this.slots.flatMap((_, i) => {
      const m = kept[this.macroOn(b, i)];
      return m ? [{ ...m, id: `onboard-${i}` }] : [];
    });
  }

  /** A macro as this mouse's data bytes, or why it cannot hold it. */
  protected macroData(m: Macro): number[] | string {
    return encodeBekenMacro(m, bekenMacroPauses(this.d.driver));
  }

  /**
   * A macro put on a button, as the vendor software does it in every
   * recording: the button first, given its own macro (`12 00 <id>`), then what
   * it plays, under the same id. (Shark Deck sent them the other way round up
   * to 0.3.16; the X3's community driver, tested on its mouse, sends the
   * button first too.) A macro the mouse cannot hold is turned down before
   * anything goes out.
   */
  override async saveMacro(m: Macro, button = -1): Promise<WriteResult> {
    const slot = this.slots[button];
    const id = this.macroIds[button];
    if (slot === undefined || !id) {
      return this.refuse('Pick the button that plays the macro: this mouse keeps one for each.');
    }
    const data = this.macroData(m);
    if (typeof data === 'string') return this.refuse(data);
    const b = await this.block('buttons');
    b.splice(3 * slot, 3, ACT.MACRO, 0x00, id);
    const given = await this.send('buttons', b);
    if (!given.ok) return given;
    // Read back otherwise, the macro goes out all the same: left there, the
    // button played the macro it had before (issue #12, on an R1). Only the
    // button's own bytes say whether it was given this one.
    const held = given.verified === 'mismatch' ? await this.block('buttons') : null;
    const amiss = held !== null && [ACT.MACRO, 0x00, id].some((v, i) => held[3 * slot + i] !== v);
    let r = await this.sendMacro(data, id);
    if (r.ok && amiss) r = { ...r, verified: 'mismatch' };
    if (r.ok) {
      const macros = { ...(await this.keptMacros()), [id]: m };
      await this.state?.set('beken8k.macros', macros).catch(() => undefined);
    }
    return { ...r, frames: [...(given.frames ?? []), ...(r.frames ?? [])] };
  }

  /**
   * A macro taken off its button, which gets its factory action back. The
   * mouse keeps the macro's data, which nothing plays then.
   */
  override async deleteMacro(id: string): Promise<WriteResult> {
    const slot = this.slots[macroSlotOf(id) ?? -1];
    const b = await this.block('buttons');
    if (slot === undefined || b[3 * slot] !== ACT.MACRO) {
      return this.refuse('This button plays no macro.');
    }
    b.splice(3 * slot, 3, ...this.seed('buttons').slice(3 * slot, 3 * slot + 3));
    return this.send('buttons', b);
  }

  /**
   * Through the receiver: the two reports, a frame's gap apart; it answered
   * the first `c0` (it has it) and the second `c0` then `c1` (the mouse took it).
   */
  protected async sendMacro(data: number[], id: number): Promise<WriteResult> {
    const frames = bekenReceiverMacroFrames(data, id);
    const log = frames.map((f) => toHex(f));
    for (const [n, tx] of frames.entries()) {
      const last = n === frames.length - 1;
      const wait = this.lastSentAt + this.minGapMs - Date.now();
      if (wait > 0) await delay(wait);
      const r = await this.ch.transaction(async (io): Promise<WriteResult | null> => {
        for (let i = 0; i < 64 && (await io.read(1, BEKEN_8K_FRAME_LEN)); i++);
        try {
          await io.write(tx);
        } catch (e) {
          return { ok: false, verified: 'unverified', error: String(e), frames: log };
        } finally {
          this.lastSentAt = Date.now();
        }
        const deadline = Date.now() + this.ackTimeoutMs;
        while (Date.now() < deadline) {
          const a = ackOf(
            (await io.read(
              Math.max(1, Math.min(250, deadline - Date.now())),
              BEKEN_8K_FRAME_LEN,
            )) ?? new Uint8Array(0),
          );
          if (!a) continue;
          if (!a.ok) break;
          if (a.stage === 'got' && !last) return null;
          if (a.stage === 'done') return { ok: true, verified: 'match', frames: log };
        }
        return { ok: false, verified: 'unverified', error: NOT_CONFIRMED, frames: log };
      });
      if (r) return r;
    }
    return { ok: false, verified: 'unverified', error: NOT_CONFIRMED, frames: log };
  }

  // — backup -------------------------------------------------------------------

  /** Nothing can be read, so nothing backs up: the user's one-time OK is the gate. */
  override backupPolicy(): BackupPolicy {
    const unreadable: Capability[] = [
      'dpi',
      'pollRate',
      'lod',
      'rippleControl',
      'angleSnapping',
      'motionSync',
      'sleepTimer',
      'mouseDebounce',
      'buttonRemap',
      'macros',
    ];
    return { kind: 'partial', required: [], unreadable };
  }

  override async backup(): Promise<Record<string, string>> {
    return {};
  }
}

// — the cable (1D57:2126) -------------------------------------------------------

/** The cable's feature report for each block, and the zeros its length counts
 *  (the padding the receiver's frames carry). */
const CABLE: Record<Exclude<BlockKey, 'poll'>, { id: number; pad: number }> = {
  dpi: { id: 0x04, pad: 4 },
  power: { id: 0x05, pad: 2 },
  buttons: { id: 0x08, pad: 0 },
};
const CABLE_POLL = 0x06;
/** `a0 <id> <len> 00 01` asks for a block; `a0 01` answers that it is ready. */
const CABLE_READ = 0xa0;
/** The blocks the vendor software reads over the cable, and their report length. */
const CABLE_READS: Partial<Record<BlockKey, number>> = { dpi: 0x38, power: 0x0f, poll: 0x09 };

/** A block as the cable takes it: `<id> <len> 01 <data> <sum16>`. */
export function bekenCableFrame(
  key: Exclude<BlockKey, 'poll'>,
  data: readonly number[],
): Uint8Array {
  const { id, pad } = CABLE[key];
  const s = sum16(data);
  return Uint8Array.from([id, 3 + data.length + 2 + pad, 0x01, ...data, s >> 8, s & 0xff]);
}

/** Polling over the cable: `06 09 01 <code> <0xFF − code> 00 00 00 00`. */
export const bekenCablePollFrame = (code: number): Uint8Array =>
  Uint8Array.from([CABLE_POLL, 0x09, 0x01, code, 0xff - code, 0, 0, 0, 0]);

/** The cable's own rates: the poll byte's low half (the high half is the receiver's). */
export const BEKEN_CABLE_POLL: Readonly<Record<number, number>> = {
  125: 1,
  250: 2,
  500: 3,
  1000: 4,
};
const CABLE_POLL_FROM = Object.fromEntries(
  Object.entries(BEKEN_CABLE_POLL).map(([hz, n]) => [n, Number(hz)]),
);

/** What a mouse said to a change it was sent (`Beken8kCableMouse.put`). */
type Word = 'taken' | 'silent' | 'unheard';
/** The writes and announcements of one transaction, as `put` uses them. */
interface ReportIo {
  write(report: Uint8Array): Promise<void>;
}
/** How often a change goes out before Shark Deck gives up on it. */
const SEND_TRIES = 3;
/** How often a report the mouse turns down is sent again. */
const STALL_TRIES = 5;

const NOT_TAKEN =
  'The mouse did not confirm the change. Move it to wake it, or reconnect it, and try again.';
const MACRO_NOT_TAKEN =
  'The mouse did not confirm the macro, so it may not play. Move the mouse to wake it, and send the macro again.';

/**
 * The X8 PRO on its cable (1D57:2126): the receiver's blocks, as feature
 * reports on the cable's 000B:0000 collection (`bekenCableFrame`). The cable
 * also answers reads, the way the vendor software reads polling, the DPI block
 * and the power block when it starts. So every change starts from the mouse's
 * own block — its active stage included, where the receiver can only send the
 * stage it last sent — and is read back. The buttons are never read (the
 * recording has no such read): they are kept as through the receiver.
 *
 * The mouse says it took a report on its announcement collection, within some
 * 50 ms (`03 08 50 00 04` for the DPI block). In every recording, through the
 * shared receiver (FA60) too, the vendor software sends a report again every
 * half second until it has that answer (`put`, `transmit`).
 *
 * provenance: ported-from-vendor — every frame reproduces the 1D57:2126
 * recording of 2026-11-19 (beken-8k-mouse.test.ts), and the X8 PRO's owner
 * runs it (issue #1).
 */
export class Beken8kCableMouse extends Beken8kMouse {
  /** The blocks the mouse is asked for, each at its report length. */
  protected get reads(): Partial<Record<BlockKey, number>> {
    return CABLE_READS;
  }

  /** The length bytes the mouse may give its answer to a block asked for at `len`. */
  protected answeredLens(len: number): readonly number[] {
    return [len];
  }

  /** How long after asking for a block the mailbox is first looked at. */
  protected readWaitMs = 50;

  /** One block off the mouse, its data checked against its sum; null if it did not answer. */
  protected readBlock(key: BlockKey): Promise<number[] | null> {
    return this.mailboxRead(key);
  }

  /** How long after a report the mouse turned down it is sent again (`out`). */
  protected stallMs = 200;

  /** How long the vendor software waits for the mouse's answer before it sends a report again. */
  protected resendMs = 500;

  /**
   * One report, sent again while the mouse turns it down (the transfer fails).
   * On its cable the X11 and the X11 SE refused the vendor software's first
   * request each time and took it 200 ms later (their recordings), and an X11
   * refused every other report, changes included (attack-shark-x11, tested).
   */
  private async out(io: ReportIo, report: Uint8Array): Promise<void> {
    for (let n = 1; ; n++) {
      try {
        return await io.write(report);
      } catch (e) {
        if (n === STALL_TRIES) throw e;
        await delay(this.stallMs);
      }
    }
  }

  /**
   * Reports that make one change, `gapMs` apart, then the mouse's word for
   * them: `taken`, or `silent` when none came in `resendMs` — it was asleep
   * or out of reach, or a macro's reports did not all arrive. `unheard` where
   * there is no telling: no announcement collection, or a mouse that takes its
   * changes without a word. Nothing else goes out meanwhile.
   */
  private async put(reports: readonly Uint8Array[], gapMs = 0): Promise<Word> {
    const hears = this.answers !== false && (await this.ch.hearsEvents());
    return this.ch.transaction(async (io) => {
      // What it said before is no answer to this.
      for (let i = 0; hears && i < 64; i++) {
        const r = await io.readEvent(0);
        if (!r) break;
        this.take(r);
      }
      for (const [n, report] of reports.entries()) {
        if (n) await delay(gapMs);
        await this.out(io, report);
      }
      if (!hears) return 'unheard';
      const until = Date.now() + this.resendMs;
      do {
        const r = await io.readEvent(Math.max(0, Math.min(100, until - Date.now())));
        if (r && this.take(r) === reports[0]?.[0]) return 'taken';
        // A read that comes back empty at once must not spin.
        if (!r) await delay(Math.min(5, this.resendMs));
      } while (Date.now() < until);
      return 'silent';
    });
  }

  /**
   * A report off the mouse, through the mailbox: `a0 <id> <len> 00 01`, `a0
   * 01` awaited, then the report. Null if the mouse was not ready in time.
   */
  protected ask(id: number, len: number, take = len): Promise<Uint8Array | null> {
    return this.ch.transaction(async (io) => {
      await this.out(io, Uint8Array.from([CABLE_READ, id, len, 0x00, 0x01, 0x00, 0x00, 0x00]));
      for (let i = 0; i < 10; i++) {
        await delay(i === 0 ? this.readWaitMs : 100);
        const st = await io.readFeature(CABLE_READ, 8);
        if (st && st[0] === CABLE_READ && st[1] === 0x01) return io.readFeature(id, take);
      }
      return null;
    });
  }

  /** A block through the mailbox, its data checked against its sum. */
  protected async mailboxRead(key: BlockKey): Promise<number[] | null> {
    const len = this.reads[key];
    if (len === undefined) return null;
    const id = key === 'poll' ? CABLE_POLL : CABLE[key].id;
    const lens = this.answeredLens(len);
    const r = await this.ask(id, len, Math.max(...lens));
    if (!r || r[0] !== id || !lens.includes(r[1] ?? 0) || r[2] !== 0x01) return null;
    if (key === 'poll') return (r[3] ?? 0) + (r[4] ?? 0) === 0xff ? [r[3] ?? 0] : null;
    const n = len - 3 - 2 - CABLE[key].pad;
    const data = [...r.subarray(3, 3 + n)];
    return sum16(data) === (((r[3 + n] ?? 0) << 8) | (r[4 + n] ?? 0)) ? data : null;
  }

  /** The block as the mouse has it just after a change. */
  protected readBack(key: BlockKey): Promise<number[] | null> {
    return this.readBlock(key);
  }

  /** The mouse's own block where the cable reads it; else as kept. */
  protected override async block(key: BlockKey): Promise<number[]> {
    const read = await this.readBlock(key).catch(() => null);
    if (read) {
      await this.remember(key, read);
      return [...read];
    }
    return super.block(key);
  }

  /**
   * The block as a feature report, then the mouse's word for it and the block
   * read back, where it allows either. A change it missed goes again, three
   * times at most: a mouse that has just woken misses the first one (the
   * recordings through FA60).
   */
  protected override async transmit(key: BlockKey, data: number[]): Promise<WriteResult> {
    const tx = key === 'poll' ? bekenCablePollFrame(data[0] ?? 0x74) : bekenCableFrame(key, data);
    const frames: string[] = [];
    for (let n = 1; ; n++) {
      const last = n === SEND_TRIES;
      frames.push(toHex(tx));
      let said: Word;
      try {
        said = await this.put([tx]);
      } catch (e) {
        return { ok: false, verified: 'unverified', error: String(e), frames };
      }
      // It answers, and did not: it has not heard this one.
      if (said === 'silent' && this.answers && !last) continue;
      const back = await this.readBack(key).catch(() => null);
      if (back && back.length === data.length && back.every((b, i) => b === data[i])) {
        // Taken without a word: it does not answer, and is not waited for again.
        if (said === 'silent') this.answers ??= false;
        return { ok: true, verified: 'match', frames };
      }
      if (back && last) return { ok: true, verified: 'mismatch', frames };
      if (!back) {
        // Nothing to compare with: its word is all there is.
        if (said === 'taken') return { ok: true, verified: 'match', frames };
        if (said === 'silent' && this.answers) {
          return { ok: false, verified: 'unverified', error: NOT_TAKEN, frames };
        }
        if (said === 'unheard' || last) return { ok: true, verified: 'unverified', frames };
      }
      if (said !== 'silent') await delay(this.resendMs);
    }
  }

  override async readPollRate(): Promise<number | null> {
    const [code] = await this.block('poll');
    return CABLE_POLL_FROM[(code ?? 0x74) & 0x0f] ?? null;
  }

  override async setPollRate(hz: number): Promise<WriteResult> {
    const n = BEKEN_CABLE_POLL[hz];
    if (n === undefined) return this.refuse(`poll rate not offered over the cable: ${hz} Hz`);
    const [kept] = await this.block('poll');
    return this.send('poll', [((kept ?? 0x74) & 0xf0) | n]);
  }

  /** The feature reports 9 that carry a macro's data. */
  protected macroFrames(data: readonly number[], id: number): Uint8Array[] {
    return bekenCableMacroFrames(data, id);
  }

  /**
   * The vendor software's gap between a macro's reports: 200 ms on a cable
   * (the X8 PRO's recording; the X3's community driver, tested on its mouse),
   * 500 ms through the shared receiver (the X11 SE's and the X8 SE's).
   */
  protected macroGapMs = this.d.connection === '2.4g' ? 500 : 200;

  /** The vendor software's pause between giving a button its macro and sending the macro. */
  protected macroLeadMs = 500;

  /**
   * The macro's reports, then the mouse's word for them (`03 <model> 50 00
   * 09`). A mouse that missed one of them says nothing and keeps the macro it
   * had: the vendor software then sends them all again (the X8 SE's recording,
   * twice), and so does Shark Deck, slower the second time — a community
   * driver leaves the X3 a whole second a report through its receiver. Up to
   * 0.3.16 they went out once, and Shark Deck said it was done.
   */
  protected override async sendMacro(data: number[], id: number): Promise<WriteResult> {
    const reports = this.macroFrames(data, id);
    const frames = reports.map((f) => toHex(f));
    await delay(this.macroLeadMs);
    for (let n = 1; n <= SEND_TRIES; n++) {
      const gap = this.macroGapMs * Math.min(n, 2);
      let said: Word;
      try {
        said = await this.put(reports, gap);
      } catch (e) {
        return { ok: false, verified: 'unverified', error: String(e), frames };
      }
      if (said === 'taken') return { ok: true, verified: 'match', frames };
      if (said === 'unheard') {
        // Nothing says when it is done with it: leave it the time.
        await delay(gap);
        break;
      }
    }
    return this.answers
      ? { ok: false, verified: 'unverified', error: MACRO_NOT_TAKEN, frames }
      : { ok: true, verified: 'unverified', frames };
  }

  /** Over the cable, the release is the mouse's own firmware; through a receiver (FA60), the receiver's. */
  override async getFirmware(): Promise<FirmwareInfo> {
    if (this.d.connection === '2.4g') return super.getFirmware();
    const release = this.ch.descriptorRelease;
    return { device: release === undefined ? null : fmtVersion(release), receiver: null };
  }
}

// — the X11 (1D57:FA55, on its cable) ---------------------------------------------

/**
 * How a mouse of the X11 family codes a stage's DPI: the vendor software's
 * table (AttackShark.exe, one table for all its models; the attack-shark-
 * configurator project read it out of the program). A stage is a code (LOW)
 * and three switches: its HIGH byte, its bit in D.DOUBLED ("A") and in the
 * byte after it ("B"). `pair` sets A and B together (the X11, the X11 SE, the
 * R1: their recordings); `split` sets A alone to 24000 and B alone above (the
 * X8 SE: its 25000).
 */
export interface BekenDpiTable {
  /** The highest DPI its vendor software's sliders reach. */
  max: number;
  style: 'pair' | 'split';
}

/** A stage as the DPI block holds it. */
export interface BekenStageCode {
  raw: number;
  /** The stage's HIGH byte, 1 (10100–12000, and 20100–24000 with the flags). */
  high: boolean;
  /** Its bit in D.DOUBLED. */
  flagA: boolean;
  /** Its bit in the byte after D.DOUBLED. */
  flagB: boolean;
}

/** The vendor's codes for 24100–25000 in 100s (B alone), the table as it is. */
const SPLIT_TOP_CODES = [189, 190, 191, 191, 192, 194, 194, 195, 196, 199] as const;

/** A DPI on the vendor sliders' steps: 50s to 10000, 100s above. */
function bekenTableStep(dpi: number, max: number): number {
  const v = Math.max(50, Math.min(max, Math.round(dpi)));
  return v <= 10000 ? Math.round(v / 50) * 50 : Math.min(max, Math.round(v / 100) * 100);
}

/**
 * A stage's code, as the vendor software sends it: `ceil(2·dpi/85) − 1` to
 * 10000 (300 → 6, the table's one exception), `ceil(dpi/85) − 1` with HIGH to
 * 12000, the same with the flags to 20000, then HIGH and the flags with the
 * code of half the value rounded down to 100 (20300 sends what 20200 does).
 * Every recorded value agrees: 50 → 1, 400 → 9, 450 → 10, 800 → 18, 1000 →
 * 23, 1200 → 28, 1600 → 37, 2400 → 56, 3200 → 75, 6400 → 150, 8000 → 188,
 * 12000 → 141 HIGH, 18000 → 211 flags, 22000 → 129 and 24000 → 141 HIGH and
 * flags, 25000 → 199 B (beken-8k-mouse.test.ts). Where the table has 20100 →
 * 235 with HIGH and the flags (about 40000 on the sensor), Shark Deck sends
 * what its rule gives, 117.
 */
export function encodeBekenTableDpi(dpi: number, t: BekenDpiTable): BekenStageCode {
  const v = bekenTableStep(dpi, t.max);
  const pair = t.style === 'pair';
  const none = { high: false, flagA: false, flagB: false };
  if (v <= 10000) return { raw: v === 300 ? 6 : Math.ceil((2 * v) / 85) - 1, ...none };
  if (v <= 12000) return { raw: Math.ceil(v / 85) - 1, ...none, high: true };
  if (v <= 20000) return { raw: Math.ceil(v / 85) - 1, high: false, flagA: true, flagB: pair };
  if (v <= 24000 || pair) {
    const raw = Math.ceil((Math.floor(Math.min(v, 24000) / 200) * 20) / 17) - 1;
    return { raw, high: true, flagA: true, flagB: pair };
  }
  const raw = SPLIT_TOP_CODES[Math.min(9, Math.round((v - 24100) / 100))]!;
  return { raw, high: false, flagA: false, flagB: true };
}

/**
 * The value a stage shows: the first slider step that codes to it, as the
 * vendor software shows it. A code it would not send (another program's)
 * shows as the nearest step its switches give: HIGH ×2, A ×2, B alone ×3.
 */
export function decodeBekenTableDpi(c: BekenStageCode, t: BekenDpiTable): number {
  for (let v = 50; v <= t.max; v += v < 10000 ? 50 : 100) {
    const e = encodeBekenTableDpi(v, t);
    if (e.raw === c.raw && e.high === c.high && e.flagA === c.flagA && e.flagB === c.flagB) {
      return v;
    }
  }
  const times = (c.high ? 2 : 1) * (c.flagA ? 2 : c.flagB ? 3 : 1);
  return bekenTableStep((c.raw + 1) * 42.5 * times, t.max);
}

/** The X11: 50–22000, the flags in pairs (its recording's 22000). */
export const X11_DPI: BekenDpiTable = { max: 22000, style: 'pair' };

/** The X11's blocks as the vendor software's factory reset wrote them (its recording). */
const X11_SEEDS: Record<BlockKey, readonly number[]> = {
  dpi: [
    0x00,
    0x01,
    0x3f,
    0x20,
    0x20,
    0x12,
    0x25,
    0x38,
    0x4b,
    0x75,
    0x81,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    0x00,
    0x02,
    ...COLOURS.flat(),
    0x02,
  ],
  power: [0x00, 0x03, 0xa8, 0x00, 0xff, 0x00, 0x01, 0x04],
  poll: [0x01],
  buttons: [
    0x02, 0x03, 0x04, 0x01, 0x01, 0x0d, 0x06, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01,
    0x09, 0x0a,
  ].flatMap((a) => [a, 0x00, 0x00]),
};

/** The X11's switches: angle snapping and ripple control, each a byte's bit 0. */
const X11_ANGLE = 0;
const X11_RIPPLE = 1;

/** Polling: 1000 ÷ the rate. */
export const BEKEN_X11_POLL: Readonly<Record<number, number>> = { 125: 8, 250: 4, 500: 2, 1000: 1 };

/** The X11's one read: report 10, 128 bytes, every block in it. */
const X11_ALL = { id: 0x0a, len: 0x80 } as const;
/** How long one read of report 10 answers for every block: a tab's first reads come together. */
const X11_READ_FOR_MS = 2000;

/**
 * Report 10 as the X11 answered it when the vendor software started (its
 * recording): `0a 80 01`, the polling code and its complement, then the DPI
 * block (its 47 bytes and a zero), the power block and the button block, each
 * followed by its sum, low byte first; zeros to 128 bytes. Every block is the
 * one the software's next change then sent, that change aside. A block whose
 * sum does not hold, or that is all zeros, is left out. Button slots the
 * mouse holds as `00 00 00` come back as `01 00 00` (off): the vendor software
 * sends them so.
 */
export function parseX11Settings(r: ArrayLike<number>): Partial<Record<BlockKey, number[]>> {
  const at = (i: number): number => r[i] ?? 0;
  if (at(0) !== X11_ALL.id || at(1) !== X11_ALL.len || at(2) !== 0x01) return {};
  const out: Partial<Record<BlockKey, number[]>> = {};
  if (r.length >= 5 && at(3) !== 0 && at(3) + at(4) === 0xff) out.poll = [at(3)];
  const take = (from: number, n: number, summed = n): number[] | null => {
    if (r.length < from + summed + 2) return null;
    const sum = at(from + summed) | (at(from + summed + 1) << 8);
    const data = Array.from({ length: n }, (_, i) => at(from + i));
    return sum16(r, from, from + summed) === sum && data.some((b) => b !== 0) ? data : null;
  };
  const dpi = take(5, 47, 48);
  const power = take(55, 8);
  const buttons = take(65, 54);
  if (dpi) out.dpi = dpi;
  if (power) out.power = power;
  if (buttons) {
    out.buttons = buttons.map((b, i, all) =>
      i % 3 === 0 && !b && !all[i + 1] && !all[i + 2] ? ACT.DISABLED : b,
    );
  }
  return out;
}

/** The zeros an X11-family macro carries between its repeat count and its event count. */
const X11_MACRO_GAP = 20;

/**
 * A macro on the X11, the X11 SE, the R1 and the X8 SE, as the X11 SE's and
 * the X8 SE's recordings have it (macro.assign.mouse, macro.repeat,
 * macro.second.mouse), and the R1's second: the X8 PRO's data with twenty zeros
 * after the repeat count — 126 bytes, the event count in byte 25, the events
 * from byte 26. The X11's recording sent none: the same vendor software, inferred.
 */
export function encodeX11Macro(m: Macro, p: MacroPauses = PAUSES_10MS): number[] | string {
  const d = encodeBekenMacro(m, p);
  if (typeof d === 'string') return d;
  return [...d.slice(0, 5), ...new Array<number>(X11_MACRO_GAP).fill(0), ...d.slice(5)];
}

/**
 * Three feature reports 9: `09 40 <id> 00 <data 60>`, `09 40 <id> 01 <data 60>`,
 * `09 0c <id> 02 <data 6> <sum16>`. The last one counts its own twelve bytes
 * through the receiver (the X11 SE's and the X8 SE's recordings); on a cable
 * it says `40` like the others, as the X8 PRO's recording has it and the X3's
 * community driver sends it (tested on its mouse, on both).
 */
export function x11MacroFrames(data: readonly number[], id: number, cable: boolean): Uint8Array[] {
  const s = sum16(data);
  return [
    pad64([0x09, 0x40, id, 0x00, ...data.slice(0, 60)]),
    pad64([0x09, 0x40, id, 0x01, ...data.slice(60, 120)]),
    pad64([0x09, cable ? 0x40 : 0x0c, id, 0x02, ...data.slice(120), s >> 8, s & 0xff]),
  ];
}

const X11_POWER_UNREAD =
  'The mouse did not report its settings. Sleep, key response and lighting are stored together on it, so Shark Deck leaves them alone rather than reset the others. Reconnect the mouse and try again.';

/**
 * The X11's light, in the power block (its recording): the effect in byte 0's
 * high half (0 off, 1 static, 2 breathing, 3 neon, 4 colour breathing,
 * 5 static colour, 6 mixed breathing), the speed in byte 1's low half (1 the
 * fastest to 5 the slowest), the brightness in byte 2's low half (1 to 8), the
 * colour in bytes 3–5. The high halves of bytes 1 and 2 are deep sleep,
 * carried unchanged.
 */
const X11_LIGHT = { EFFECT: 0, SPEED: 1, BRIGHTNESS: 2, RGB: 3, EFFECTS: 7 } as const;
const within = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * The X11 on its cable (1D57:FA55), from its owner's recording of the vendor
 * software (2026-11-19, issue #2): the X8 PRO's cable protocol — the same
 * feature reports, the same blocks — with its own DPI steps, its own two
 * switches and polling as 1000 ÷ the rate.
 *
 * Its buttons: slot 6 is button 4, the front side button (factory `06`,
 * Forward), slot 7 is button 5, the rear one (factory `05`, Backward); the
 * vendor software numbers them so, button 4 "Adelante" drawn on the front
 * one (its pages, in the recording). The owner's steps mixed the two up (the
 * report tool named them the wrong way round then); the factory actions, the
 * vendor's reset, its read and its pages agree. Slot 5, the DPI button, is
 * not one the vendor software lets you remap, so neither does Shark Deck.
 *
 * It is read the way the vendor software reads it: every block at once, in
 * report 10 (`parseX11Settings`); each change is read back the same way. The
 * power block holds sleep, key response, deep sleep and the light together,
 * so it goes out only as the mouse has just reported it. The same driver
 * runs through its receiver (1D57:FA60, which other brands' mice share) once
 * the mouse has said it is an X11 (drivers/identify.ts BekenIdentify): the
 * receiver carries the very same reports. Its macro is the X11 SE's
 * (x11MacroFrames) under its own ids (`macroIds`): its recording sent none.
 *
 * provenance: ported-from-vendor — every frame reproduces the 1D57:FA55 /
 * 1D57:FA60 recording (beken-8k-mouse.test.ts), and its owner runs it (issue
 * #2). `inferred`: its macro, from the X11 SE's recording and two community
 * projects' tests.
 */
export class BekenX11Mouse extends Beken8kCableMouse {
  private lastRead: {
    at: number;
    blocks: Promise<Partial<Record<BlockKey, number[]>>>;
  } | null = null;

  /** Left, right, middle, button 4 (slot 6: front, Forward), button 5 (slot 7:
   *  rear, Backward) — the five the vendor software numbers and lets you remap. */
  protected override get slots(): readonly number[] {
    return [0, 1, 2, 6, 7];
  }

  /**
   * The button's place in the button block, counted from 1. Three community
   * projects have it: attack-shark-x11 and attack-shark-x3-linux (1.0.5) ran
   * their macros on an X11 and an X3 so, and attack-shark-linux captured the
   * X6's own software giving its DPI + and DPI − buttons `05` and `06`. The
   * R1's second recording gave its side buttons `07` and `08`; its others are
   * `inferred` from those.
   */
  protected override get macroIds(): readonly number[] {
    return this.slots.map((slot, i) => (i === 0 ? 0 : slot + 1));
  }

  protected override readonly playsOldMacro = false;

  /** Why a change to the power block is turned down while the mouse has not reported it. */
  protected powerUnread = X11_POWER_UNREAD;

  protected override macroData(m: Macro): number[] | string {
    return encodeX11Macro(m, bekenMacroPauses(this.d.driver));
  }

  protected override macroFrames(data: readonly number[], id: number): Uint8Array[] {
    return x11MacroFrames(data, id, this.d.connection !== '2.4g');
  }

  // — its light (the power block's first six bytes) ---------------------------

  override async readLighting(): Promise<LightingSettings[]> {
    const p = await this.block('power');
    const effect = (p[X11_LIGHT.EFFECT] ?? 0) >> 4;
    const speed = within((p[X11_LIGHT.SPEED] ?? 0x03) & 0x0f, 1, 5);
    const bright = within((p[X11_LIGHT.BRIGHTNESS] ?? 0x08) & 0x0f, 1, 8);
    return [
      {
        zone: 'body',
        effect: String(effect),
        brightness: Math.round(((bright - 1) * 100) / 7),
        speed: (5 - speed) * 25,
        color: [p[X11_LIGHT.RGB] ?? 0, p[X11_LIGHT.RGB + 1] ?? 0, p[X11_LIGHT.RGB + 2] ?? 0],
        enabled: effect !== 0,
      },
    ];
  }

  /** Speed 0–100 to the wire's 5–1, brightness 0–100 to 1–8; sent only as the
   *  mouse has just reported the block (it holds sleep and key response). */
  override async setLighting(l: LightingSettings): Promise<WriteResult> {
    const effect = l.enabled === false ? 0 : Number(l.effect);
    if (!Number.isInteger(effect) || effect < 0 || effect >= X11_LIGHT.EFFECTS) {
      return this.refuse(`This mouse has no light effect ${l.effect}.`);
    }
    if (!(await this.readBlock('power'))) return this.refuse(this.powerUnread);
    const p = await this.block('power');
    const speed = 5 - Math.round(within(l.speed, 0, 100) / 25);
    const bright = 1 + Math.round((within(l.brightness, 0, 100) * 7) / 100);
    p[X11_LIGHT.EFFECT] = (effect << 4) | ((p[X11_LIGHT.EFFECT] ?? 0) & 0x0f);
    p[X11_LIGHT.SPEED] = ((p[X11_LIGHT.SPEED] ?? 0) & 0xf0) | speed;
    p[X11_LIGHT.BRIGHTNESS] = ((p[X11_LIGHT.BRIGHTNESS] ?? 0) & 0xf0) | bright;
    l.color.forEach((c, i) => {
      p[X11_LIGHT.RGB + i] = within(Math.round(c), 0, 255);
    });
    return this.send('power', p);
  }

  /** Its light cannot be backed up either (`backup()` holds nothing). */
  override backupPolicy(): BackupPolicy {
    const base = super.backupPolicy();
    return { ...base, unreadable: [...(base.unreadable ?? []), 'mouseLighting'] };
  }

  protected override seed(key: BlockKey): readonly number[] {
    return X11_SEEDS[key];
  }

  /** The vendor software asked whether the read was ready 300 ms after asking for it. */
  protected override readWaitMs = 300;

  /** Report 10, asked for as the vendor software asks: `a0 0a 80 00 01`. */
  private readAll(fresh: boolean): Promise<Partial<Record<BlockKey, number[]>>> {
    const now = Date.now();
    if (!fresh && this.lastRead && now - this.lastRead.at < X11_READ_FOR_MS) {
      return this.lastRead.blocks;
    }
    const blocks = this.ask(X11_ALL.id, X11_ALL.len)
      .then((r) => (r ? parseX11Settings(r) : {}))
      .catch(() => ({}));
    this.lastRead = { at: now, blocks };
    return blocks;
  }

  protected override async readBlock(key: BlockKey): Promise<number[] | null> {
    return (await this.readAll(false))[key] ?? null;
  }

  protected override async readBack(key: BlockKey): Promise<number[] | null> {
    return (await this.readAll(true))[key] ?? null;
  }

  /** Each block's last read on its own, which answers for the reads that come with it (a tab's). */
  private readonly lastReads = new Map<BlockKey, { at: number; data: Promise<number[] | null> }>();

  /** A block read on its own (`a0 <id> <len> 00 01`), where a mouse is read so (the R1). */
  protected blockRead(key: BlockKey, fresh: boolean): Promise<number[] | null> {
    const last = this.lastReads.get(key);
    if (!fresh && last && Date.now() - last.at < X11_READ_FOR_MS) return last.data;
    const data = this.mailboxRead(key).catch(() => null);
    this.lastReads.set(key, { at: Date.now(), data });
    return data;
  }

  override async setPower(pw: PowerSettings): Promise<WriteResult> {
    if (!(await this.readBlock('power'))) return this.refuse(this.powerUnread);
    return super.setPower(pw);
  }

  override async setDebounce(ms: number): Promise<WriteResult> {
    if (!(await this.readBlock('power'))) return this.refuse(this.powerUnread);
    return super.setDebounce(ms);
  }

  /** Its DPI table: the range and how the flags go (encodeBekenTableDpi). */
  protected dpiTable: BekenDpiTable = X11_DPI;

  protected override stageDpi(d: readonly number[], i: number): number {
    const bit = 1 << i;
    const code: BekenStageCode = {
      raw: d[D.LOW + i] ?? 0,
      high: (d[D.HIGH + i] ?? 0) !== 0,
      flagA: ((d[D.DOUBLED] ?? 0) & bit) !== 0,
      flagB: ((d[D.DOUBLED + 1] ?? 0) & bit) !== 0,
    };
    return decodeBekenTableDpi(code, this.dpiTable);
  }

  protected override putStageDpi(d: number[], i: number, dpi: number): void {
    const { raw, high, flagA, flagB } = encodeBekenTableDpi(dpi, this.dpiTable);
    const bit = 1 << i;
    d[D.LOW + i] = raw;
    d[D.HIGH + i] = high ? 1 : 0;
    const flag = (at: number, on: boolean) => {
      d[at] = on ? (d[at] ?? 0) | bit : (d[at] ?? 0) & ~bit;
    };
    flag(D.DOUBLED, flagA);
    flag(D.DOUBLED + 1, flagB);
  }

  protected override sensorOf(d: readonly number[]): SensorSettings {
    return {
      angleSnapping: ((d[X11_ANGLE] ?? 0) & 1) === 1,
      rippleControl: ((d[X11_RIPPLE] ?? 0) & 1) === 1,
    };
  }

  protected override putSensor(d: number[], s: SensorSettings): void {
    if (s.angleSnapping !== undefined) d[X11_ANGLE] = s.angleSnapping ? 1 : 0;
    if (s.rippleControl !== undefined) d[X11_RIPPLE] = s.rippleControl ? 1 : 0;
  }

  override async readPollRate(): Promise<number | null> {
    const [code] = await this.block('poll');
    const hz = code ? 1000 / code : NaN;
    return BEKEN_X11_POLL[hz] === code ? hz : null;
  }

  override async setPollRate(hz: number): Promise<WriteResult> {
    const code = BEKEN_X11_POLL[hz];
    if (code === undefined) return this.refuse(`poll rate not offered: ${hz} Hz`);
    return this.send('poll', [code]);
  }
}

// — the R1 (through the receiver 1D57:FA60) ---------------------------------------

/**
 * The R1: the X11's table to 18000, its vendor slider's top (its recording:
 * 12000 → 141 with HIGH, 18000 → 211 with both flags).
 */
export const R1_DPI: BekenDpiTable = { max: 18000, style: 'pair' };

/** The R1's blocks as it reported them when the vendor software opened (its recording). */
const R1_SEEDS: Record<BlockKey, readonly number[]> = {
  dpi: [
    ...[0x00, 0x00, 0x3f, 0x20, 0x20, 0x12, 0x25, 0x38, 0x4b, 0x75, 0xd3, 0x00, 0x00],
    ...new Array<number>(8).fill(0x00),
    0x03,
    ...COLOURS.flat(),
    0x02,
  ],
  power: [0x00, 0x03, 0xa8, 0x00, 0xff, 0x00, 0x0a, 0x02],
  poll: [0x01],
  buttons: [
    0x02, 0x03, 0x04, 0x0d, 0x3c, 0x0f, 0x06, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01,
    0x09, 0x0a,
  ].flatMap((a) => [a, 0x00, 0x00]),
};

/**
 * The length byte of an answer to a block asked for on its own, by firmware
 * (report 0x0B): two over the asked length from a `10 00` (the 2026-12-05
 * recording), the asked length from a `10 70` (2026-12-30, issue #12). The data
 * and its sum are where the asked length puts them on both. Up to 0.3.18 only
 * the first was taken, so an R1 of the second kind was never read.
 */
const blockAnswerLens = (len: number): readonly number[] => [len + 2, len];

/** The button block's slots for the wheel, up and down. */
const R1_WHEEL: readonly number[] = [16, 17];

const R1_POWER_UNREAD =
  'The mouse did not report its settings. Sleep, deep sleep and key response are stored together on it, so Shark Deck leaves them alone rather than reset the others. Wake the mouse and try again.';

const R1_DPI_UNREAD =
  'The mouse did not report its DPI settings. Some X3 and X6 mice answer to the R1’s name but keep their DPI another way, so Shark Deck changes it only as the mouse reports it. Wake the mouse and try again.';

const R1_KEPT_THE_X3_WAY =
  'This mouse answers to the R1’s name but keeps its DPI the way the X3 and X6 do, so it is probably one of them. Shark Deck leaves its DPI and sensor settings alone rather than set them wrong. Reconnect its receiver, and move the mouse, to have it recognised.';

/** The model bytes of the X3 and the X6 that say their own (catalog/beken-mice.ts). */
const X3_MODEL = 0x4d;
const X6_MODEL = 0x85;
/** The button block's slot 4: `3c` on the X3 and the R1, which have no button there; the X6's is its DPI + button. */
const X6_DPI_PLUS_SLOT = 4;
const NO_BUTTON = 0x3c;

/**
 * A DPI block kept the X3's way (BekenX6Mouse), where a mouse answers to the
 * R1's model byte: its indicator byte `01`, which the vendor software sends
 * the X3 and the X6 (the R1, the X11 family: `02`), or a stage's high byte
 * above 1 — the X3's code from 25650 DPI on, which this table never writes.
 * Both X3 community projects' mice answer to 0x10 and keep their DPI so (their
 * captures of the X3's own software: `… ff ff ff 01 0e 9a`, 26000 as `07` and
 * `02`).
 */
export function keptTheX3Way(d: readonly number[]): boolean {
  if (d[X6.INDICATOR] === 0x01) return true;
  for (let i = 0; i < STAGES; i++) if ((d[D.HIGH + i] ?? 0) > 1) return true;
  return false;
}

/**
 * The Attack Shark R1 through its receiver (1D57:FA60, model byte 0x10), from
 * two owners' recordings of the vendor software (2026-12-05, issue #6;
 * 2026-12-30, issue #12: key response and macros, on a newer firmware): the
 * X11's protocol — the same feature reports, blocks, switches, polling and
 * button codes — with its own DPI top (R1_DPI), six buttons and no light.
 * What else differs, all in the recordings:
 *
 * - It is read a block at a time, as the X8 PRO's cable is (`a0 <id> <len>
 *   00 01`, `a0 01`, then the block), its button block too; the vendor
 *   software looked at the mailbox 500 ms after asking. The length its answers
 *   give goes by its firmware (`blockAnswerLens`).
 * - Its buttons: slot 6 is button 4 (the front side button, factory `06`
 *   Forward), slot 7 button 5 (the rear one, `05` Backward), slot 3 (factory
 *   `0d`, DPI cycle) the DPI button behind the wheel, which the vendor
 *   software numbers 6 and offers to remap. Slots 4 and 5 (`3c`, `0f`) are
 *   left as they are. The newer firmware holds `00 00 00` in slot 5 and the
 *   ones after 7: the vendor software sends them their factory action, and so
 *   does Shark Deck (`filled`).
 * - Its battery comes in tenths: `09` drew the vendor software's gauge 90 %
 *   full, where the X8 PRO's `64` (100) fills it.
 *
 * provenance: ported-from-vendor — every frame reproduces the recordings
 * (beken-8k-mouse.test.ts); not yet run on a mouse. `inferred`: DPI between
 * 12000 and 18000, the DPI button's remap, macros on any but the two side
 * buttons, and the battery in tenths. Older X3s and X6s send 0x10 too, with
 * the X3's DPI block: see `trueIdentity`.
 */
export class BekenR1Mouse extends BekenX11Mouse {
  /**
   * An X3 or an X6 that gives the R1's model byte, told by its settings: the
   * DPI block kept the X3's way (`keptTheX3Way`), then the button block, whose
   * slot 4 only the X6 has a button in. An X3's owner read both blocks this way
   * (attack-shark-x3-linux, issue 7: version `10 00`, indicator `01`, factory
   * buttons). attack-shark-linux's X6 says `10` too, and ATKsoft read an X6's
   * blocks so: the same indicator, `0e` in slot 4.
   */
  override async trueIdentity(): Promise<IdentityKey | null | undefined> {
    const dpi = await this.readBlock('dpi');
    if (!dpi) return undefined;
    if (!keptTheX3Way(dpi)) return null;
    // As it holds them: an empty slot 4 is not the R1's `3c` (`filled`).
    const buttons = await this.blockRead('buttons', false);
    if (!buttons) return undefined;
    const x3 = buttons[3 * X6_DPI_PLUS_SLOT] === NO_BUTTON;
    return { family: 'beken', model: x3 ? X3_MODEL : X6_MODEL };
  }

  /** Left, right, middle, button 4 (slot 6: front, Forward), button 5 (slot 7:
   *  rear, Backward), the DPI button (slot 3) — the six the vendor software numbers. */
  protected override get slots(): readonly number[] {
    return [0, 1, 2, 6, 7, 3];
  }

  protected override get reads(): Partial<Record<BlockKey, number>> {
    return { ...CABLE_READS, buttons: 0x3b };
  }

  protected override answeredLens(len: number): readonly number[] {
    return blockAnswerLens(len);
  }

  protected override readWaitMs = 500;

  /** The vendor software's pace on it: some 300 ms a report (its second recording). */
  protected override macroGapMs = 300;

  protected override powerUnread = R1_POWER_UNREAD;

  /**
   * A block as the mouse reports it, the button slots it holds as `00 00 00`
   * as the vendor software sends them: a button's is off (`01`, which the
   * newer firmware gives back so), any other its factory action.
   *
   * The wheel's two are always the factory's (`09`, `0a`: the vendor's reset).
   * The newer firmware gives them back the other way round from how they were
   * sent (its owner's log, 2026-12-31): sent as read, each change turned them
   * over, and none was ever read back as sent. No menu changes them.
   */
  private async filled(key: BlockKey, fresh: boolean): Promise<number[] | null> {
    const data = await this.blockRead(key, fresh);
    if (!data || key !== 'buttons') return data;
    const factory = this.seed(key);
    const empty = (i: number) => {
      const slot = i - (i % 3);
      return !data[slot] && !data[slot + 1] && !data[slot + 2];
    };
    const off = (i: number) => (i % 3 ? 0 : ACT.DISABLED);
    return data.map((b, i) => {
      if (R1_WHEEL.includes(Math.floor(i / 3))) return factory[i] ?? 0;
      if (!empty(i)) return b;
      return this.slots.includes(Math.floor(i / 3)) ? off(i) : (factory[i] ?? 0);
    });
  }

  protected override readBlock(key: BlockKey): Promise<number[] | null> {
    return this.filled(key, false);
  }

  protected override readBack(key: BlockKey): Promise<number[] | null> {
    return this.filled(key, true);
  }

  /**
   * Until `trueIdentity` has told an X3 or an X6 apart, this table would put
   * its DPI wrong. So the block goes out only as the mouse has just reported
   * it, and never when it carries the X3's marks (`keptTheX3Way`).
   */
  protected override async send(key: BlockKey, data: number[]): Promise<WriteResult> {
    if (key === 'dpi') {
      const held = await this.readBlock('dpi');
      if (!held) return this.refuse(R1_DPI_UNREAD);
      if (keptTheX3Way(held)) return this.refuse(R1_KEPT_THE_X3_WAY);
    }
    return super.send(key, data);
  }

  protected override seed(key: BlockKey): readonly number[] {
    return R1_SEEDS[key];
  }

  protected override dpiTable = R1_DPI;

  protected override batteryPercent(level: number): number {
    return Math.min(100, level * 10);
  }

  /** No light on the R1: what cannot be backed up is the X8 PRO's and the X11's list. */
  override backupPolicy(): BackupPolicy {
    const base = super.backupPolicy();
    return { ...base, unreadable: (base.unreadable ?? []).filter((c) => c !== 'mouseLighting') };
  }
}

// — the X11 SE (cable 1D57:2125, receiver FA60) ----------------------------------

/**
 * The X11 SE: the X11's table to 24000 (its recording: 1000 → 23, 1200 → 28,
 * 12000 → 141 with HIGH, 24000 → 141 with HIGH and both flags).
 */
export const X11_SE_DPI: BekenDpiTable = { max: 24000, style: 'pair' };

const X11_SE_POWER_UNREAD =
  'The mouse did not report its settings. Sleep, deep sleep and key response are stored together on it, so Shark Deck leaves them alone rather than reset the others. Wake or reconnect the mouse and try again.';

/**
 * The Attack Shark X11 SE on its cable (1D57:2125, "X11SE Mouse") and through
 * the shared receiver (FA60, model byte 0x07), from its owner's recording of
 * the vendor software (2026-12-06, issue #8), on both: the X11's protocol —
 * report 10 read, the same blocks, switches, polling, power block, five
 * buttons and their codes, the same factory settings (the vendor's reset) —
 * with what differs:
 *
 * - DPI to 24000 (X11_SE_DPI);
 * - no light: the vendor software has no lighting page, so the power block's
 *   light bytes go back as the mouse reports them.
 *
 * Its macro, 126 bytes in three reports 500 ms apart (x11MacroFrames), is the
 * one the X11 and the R1 are sent too, under its own ids: the vendor software
 * kept button 4's at `0d` and button 5's at `11`, each button's bytes naming
 * its own (`12 00 0d`, `12 00 11`).
 *
 * provenance: ported-from-vendor — every frame reproduces the recording
 * (beken-8k-mouse.test.ts), and its owner runs it: DPI and battery work, a
 * macro did not up to 0.3.16 (issue #8), sent under button 5's id whichever
 * the button, before the button, and once. `inferred`: the ids of the right
 * and middle buttons (X11_SE_MACRO_IDS), and a macro on the cable.
 */
export class BekenX11SeMouse extends BekenX11Mouse {
  protected override powerUnread = X11_SE_POWER_UNREAD;

  protected override get macroIds(): readonly number[] {
    return X11_SE_MACRO_IDS;
  }

  protected override dpiTable = X11_SE_DPI;

  /** No light on the X11 SE: what cannot be backed up is the X8 PRO's and the X11's list. */
  override backupPolicy(): BackupPolicy {
    const base = super.backupPolicy();
    return { ...base, unreadable: (base.unreadable ?? []).filter((c) => c !== 'mouseLighting') };
  }
}

// — the X8 SE (receiver FA60; cable 2120) -----------------------------------------

/**
 * The X8 SE: to 25000, its flags split — A alone to 20000, with HIGH to
 * 24000, B alone above (its recording: 12000 → 141 with HIGH, 25000 → 199
 * with B alone; the vendor's table in between).
 */
export const X8_SE_DPI: BekenDpiTable = { max: 25000, style: 'split' };

/**
 * The X8 SE's blocks as the vendor software's reset wrote them (its
 * recording): 800, 1600, 2400, 3200, 8000 and 25000 on stage 2, ripple
 * control on; the X11's power block and 1000 Hz; the X8 PRO's buttons.
 */
const X8_SE_SEEDS: Record<BlockKey, readonly number[]> = {
  dpi: [
    ...[0x00, 0x01, 0x3f, 0x00, 0x20, 0x12, 0x25, 0x38, 0x4b, 0xbc, 0xc7, 0x00, 0x00],
    ...new Array<number>(8).fill(0x00),
    0x02,
    ...COLOURS.flat(),
    0x02,
  ],
  power: X11_SEEDS.power,
  poll: [0x01],
  buttons: SEED_BUTTONS,
};

/**
 * The Attack Shark X8 SE through the shared receiver (FA60, model byte 0x02),
 * from its owner's recording of the vendor software (2026-12-18, issue #10):
 * the X11 SE's protocol — report 10 read, the same blocks, switches (angle
 * snapping, ripple control), polling, power block, button codes, battery in
 * percent and macro, every frame of them alike — with what differs:
 *
 * - DPI to 25000, its flags split (X8_SE_DPI);
 * - the X8 PRO's button block: button 4 (the front side button, Forward) in
 *   slot 5, button 5 (the rear one, Backward) in slot 4; the DPI button
 *   (slot 3) is not one the vendor software lets you remap;
 * - its own factory settings (X8_SE_SEEDS).
 *
 * On its cable (1D57:2120, the vendor software's PID for it) it is driven the
 * same way, as the X11 SE is on its own: inferred, not recorded.
 *
 * provenance: ported-from-vendor — every frame reproduces the recording
 * (beken-8k-mouse.test.ts); not yet run on a mouse. `inferred`: DPI between
 * 12000 and 25000 other than 25000 (the vendor's table), the cable, the macro
 * ids of the right and middle buttons (X8_MACRO_IDS), and a macro's 1 ms (MACRO_PAUSES).
 */
export class BekenX8SeMouse extends BekenX11SeMouse {
  protected override dpiTable = X8_SE_DPI;

  protected override get macroIds(): readonly number[] {
    return X8_MACRO_IDS;
  }

  /** Left, right, middle, button 4 (slot 5: front, Forward), button 5 (slot 4:
   *  rear, Backward) — the five the vendor software numbers and lets you remap. */
  protected override get slots(): readonly number[] {
    return [0, 1, 2, 5, 4];
  }

  protected override seed(key: BlockKey): readonly number[] {
    return X8_SE_SEEDS[key];
  }
}

// — the V6 (receiver FA60; cable 2224) --------------------------------------------

/** The V6's switches, the other way round from the X11's: ripple control first, angle snapping second. */
const V6_RIPPLE = 0;
const V6_ANGLE = 1;

/**
 * The V6's blocks as the vendor software sent them on its first change (the
 * captures below): the X8 SE's DPI block byte for byte (800, 1600, 2400, 3200,
 * 8000 and 25000 on stage 2, angle snapping on), the X11's power block,
 * 1000 Hz, its own buttons.
 */
const V6_SEEDS: Record<BlockKey, readonly number[]> = {
  dpi: X8_SE_SEEDS.dpi,
  power: X11_SEEDS.power,
  poll: [0x01],
  buttons: [
    0x02, 0x03, 0x04, 0x05, 0x06, 0x0d, 0x3c, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01,
    0x0a, 0x09,
  ].flatMap((a) => [a, 0x00, 0x00]),
};

/**
 * The Attack Shark V6 through the shared receiver (FA60, model byte 0x24) and
 * on its cable (1D57:2224), from the attackshark-v6-rs project's captures of
 * the vendor software on both (2026-10-12; no licence, so facts only): the
 * X8 SE's protocol — report 10 read through the mailbox on both connections,
 * the same blocks at the same lengths, the X8 SE's DPI table (its reset sent
 * the X8 SE's very block), polling, power block — with what differs:
 *
 * - its two switches the other way round: ripple control in the block's first
 *   byte, angle snapping in its second (that project's owner ticked the
 *   vendor software's boxes; the vendor's V3 page builds them so too);
 * - its buttons: button 4 (Forward, factory `06`) in slot 4, button 5
 *   (Backward, `05`) in slot 3, the DPI button (`0d`) in slot 5;
 * - its battery announced as `03 24 41 01 <percent>` (listen()).
 *
 * provenance: ported-from-vendor — every captured frame reproduced
 * (beken-8k-mouse.test.ts); not yet run on a mouse, nor recorded through
 * Shark Deck's tool. `inferred`: that the first switch is ripple control (the
 * only other box the vendor software shows for it), DPI other than captured,
 * the macro (the X8 SE's, its ids too).
 */
export class BekenV6Mouse extends BekenX8SeMouse {
  /** Left, right, middle, button 4 (slot 4: Forward), button 5 (slot 3: Backward). */
  protected override get slots(): readonly number[] {
    return [0, 1, 2, 4, 3];
  }

  protected override sensorOf(d: readonly number[]): SensorSettings {
    return {
      angleSnapping: ((d[V6_ANGLE] ?? 0) & 1) === 1,
      rippleControl: ((d[V6_RIPPLE] ?? 0) & 1) === 1,
    };
  }

  protected override putSensor(d: number[], s: SensorSettings): void {
    if (s.angleSnapping !== undefined) d[V6_ANGLE] = s.angleSnapping ? 1 : 0;
    if (s.rippleControl !== undefined) d[V6_RIPPLE] = s.rippleControl ? 1 : 0;
  }

  protected override seed(key: BlockKey): readonly number[] {
    return V6_SEEDS[key];
  }
}

// — the X6 and the X3 (receiver FA60; cables 2055, 201B) ---------------------------

/**
 * The X6's and the X3's DPI block: one byte per switch — lift-off (0 for 1 mm,
 * 1 for 2 mm), ripple control, the stage mask, angle snapping, motion sync —
 * each stage as `DPI ÷ 50 − 1` over its low and high bytes (50–26000), and
 * the indicator byte `01`. The vendor software's own layout for both (its
 * pages 1 and 2, as attack-shark-configurator read AttackShark.exe), which
 * the X3's own software sends too (the Attack-Shark-X3 project's captures).
 *
 * The X6's own software, captured (attack-shark-linux): ripple control in the
 * same byte; angle snapping in its byte and in the lift-off's too. That project
 * takes the last switch for the lift-off; but it went out as `01` while the
 * software showed 1 mm and motion sync on, as this layout has it.
 */
const X6 = { LOD: 0, RIPPLE: 1, ANGLE: 3, MOTION: 4, INDICATOR: 46 } as const;
const X6_TOP = 26000;
/** The firmware version, asked for first: `0b 08 01 06` is 0x0106. */
const X6_VERSION = { id: 0x0b, len: 0x08 } as const;

/** A factory DPI block of theirs, on stage 2: the switches with the stage mask, then the stages' low bytes (26000 last). */
const x6Dpi = (switches: readonly number[], lows: readonly number[]): number[] => [
  ...switches,
  ...[...lows, 0x07, 0x00, 0x00],
  ...[0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00],
  0x02,
  ...COLOURS.flat(),
  0x01,
];
/** A factory button block of theirs: what the slots 4 and 5 hold is all that differs. */
const x6Buttons = (slot4: number, slot5: number): number[] =>
  [
    ...[0x02, 0x03, 0x04, 0x0d, slot4, slot5, 0x06, 0x05, 0x3c],
    ...[0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x0a, 0x09],
  ].flatMap((a) => [a, 0x00, 0x00]);

/**
 * The X6's blocks until one has been read: as its own software's reset sends
 * them (attack-shark-linux's capture: 800, 1200, 1600, 3200, 5600 and 26000,
 * motion sync on), with the X11's power block.
 */
const X6_SEEDS: Record<BlockKey, readonly number[]> = {
  dpi: x6Dpi([0x00, 0x00, 0x3f, 0x00, 0x01], [0x0f, 0x17, 0x1f, 0x3f, 0x6f]),
  power: X11_SEEDS.power,
  poll: [0x01],
  buttons: x6Buttons(0x0e, 0x0f),
};
/** The X3's, as its own software's reset sends them (the Attack-Shark-X3
 *  project's capture: 800, 1600, 2400, 3200, 6400 and 26000, lift-off 2 mm). */
const X3_SEEDS: Record<BlockKey, readonly number[]> = {
  ...X6_SEEDS,
  dpi: x6Dpi([0x01, 0x00, 0x3f, 0x00, 0x00], [0x0f, 0x1f, 0x2f, 0x3f, 0x7f]),
  buttons: x6Buttons(NO_BUTTON, 0x0f),
};

/**
 * The Attack Shark X6 through the shared receiver (FA60, model byte 0x85) and
 * on its cable (2055): the X11's reports, blocks, polling, power block (its
 * light in it), buttons (slot 6 Forward, slot 7 Backward) and macro, with its
 * own DPI block (X6, above), two buttons more — DPI + and DPI − behind the
 * wheel, slots 4 and 5 — and its battery in tenths, as the vendor software
 * reads the X6's, the X3's and the R1's.
 *
 * Read as the vendor software reads it (attack-shark-configurator, its
 * read-back): the firmware version first (report 0x0B), then a 0x10xx
 * firmware a block at a time, as the R1 is read, any other in report 10, as
 * the X11 is.
 *
 * provenance: inferred — from the vendor software's code and from two
 * projects' captures: of the X3's own software (Attack-Shark-X3) and of the
 * X6's (attack-shark-linux: DPI, polling, buttons, macros), whose frames
 * beken-community.test.ts reproduces. No recording of our own, and no owner's
 * word yet. Most X3s and X6s answer to the R1's model byte instead
 * (BekenR1Mouse.trueIdentity tells them).
 */
export class BekenX6Mouse extends BekenX11Mouse {
  /** Whether the mouse is read a block at a time, once its version has said. */
  private split: Promise<boolean> | null = null;

  /** Left, right, middle, button 4 (slot 6: Forward), button 5 (slot 7: Backward),
   *  DPI + (slot 4), DPI − (slot 5) — the seven its own software numbers, in its order. */
  protected override get slots(): readonly number[] {
    return [0, 1, 2, 6, 7, 4, 5];
  }

  /** The firmware version (report 0x0B), through the mailbox; null if it did not answer. */
  private async version(): Promise<number | null> {
    const { id, len } = X6_VERSION;
    const r = await this.ask(id, len, Math.max(...this.answeredLens(len))).catch(() => null);
    return r && r[0] === id ? ((r[2] ?? 0) << 8) | (r[3] ?? 0) : null;
  }

  /** The vendor software's choice: version 0x10xx a block at a time. Asked again while unanswered. */
  private byBlock(): Promise<boolean> {
    if (!this.split) {
      this.split = this.version().then((v) => {
        if (v === null) this.split = null;
        return v !== null && (v & 0xff00) === 0x1000;
      });
    }
    return this.split;
  }

  /** A block at a time, as the R1 answers, its button block too. */
  protected override get reads(): Partial<Record<BlockKey, number>> {
    return { ...CABLE_READS, buttons: 0x3b };
  }

  protected override answeredLens(len: number): readonly number[] {
    return blockAnswerLens(len);
  }

  protected override async readBlock(key: BlockKey): Promise<number[] | null> {
    return (await this.byBlock()) ? this.blockRead(key, false) : super.readBlock(key);
  }

  protected override async readBack(key: BlockKey): Promise<number[] | null> {
    return (await this.byBlock()) ? this.blockRead(key, true) : super.readBack(key);
  }

  protected override stageDpi(d: readonly number[], i: number): number {
    return (((d[D.LOW + i] ?? 0) | ((d[D.HIGH + i] ?? 0) << 8)) + 1) * 50;
  }

  protected override putStageDpi(d: number[], i: number, dpi: number): void {
    const code = Math.max(1, Math.min(X6_TOP / 50, Math.round(dpi / 50))) - 1;
    d[D.LOW + i] = code & 0xff;
    d[D.HIGH + i] = code >> 8;
  }

  protected override sensorOf(d: readonly number[]): SensorSettings {
    return {
      lod: d[X6.LOD] === 1 ? 1 : 0,
      rippleControl: ((d[X6.RIPPLE] ?? 0) & 1) === 1,
      angleSnapping: ((d[X6.ANGLE] ?? 0) & 1) === 1,
      motionSync: ((d[X6.MOTION] ?? 0) & 1) === 1,
    };
  }

  protected override putSensor(d: number[], s: SensorSettings): void {
    if (s.lod !== undefined) d[X6.LOD] = s.lod === 1 ? 1 : 0;
    if (s.rippleControl !== undefined) d[X6.RIPPLE] = s.rippleControl ? 1 : 0;
    if (s.angleSnapping !== undefined) d[X6.ANGLE] = s.angleSnapping ? 1 : 0;
    if (s.motionSync !== undefined) d[X6.MOTION] = s.motionSync ? 1 : 0;
  }

  protected override seed(key: BlockKey): readonly number[] {
    return X6_SEEDS[key];
  }

  protected override batteryPercent(level: number): number {
    return Math.min(100, level * 10);
  }
}

/**
 * The Attack Shark X3 through the shared receiver (FA60, model byte 0x4D) and
 * on its cable (201B): the X6's protocol without its two DPI buttons, nor a
 * light (the vendor software has no lighting page for it; the power block's
 * light bytes go back as the mouse reports them).
 *
 * provenance: inferred — as the X6's; attack-shark-x3-linux has its reads
 * through the receiver and its macros working on an X3.
 */
export class BekenX3Mouse extends BekenX6Mouse {
  /** Left, right, middle, button 4 (slot 6: Forward), button 5 (slot 7: Backward). */
  protected override get slots(): readonly number[] {
    return [0, 1, 2, 6, 7];
  }

  protected override seed(key: BlockKey): readonly number[] {
    return X3_SEEDS[key];
  }

  /** No light on the X3: what cannot be backed up is the X8 PRO's and the X11's list. */
  override backupPolicy(): BackupPolicy {
    const base = super.backupPolicy();
    return { ...base, unreadable: (base.unreadable ?? []).filter((c) => c !== 'mouseLighting') };
  }
}
