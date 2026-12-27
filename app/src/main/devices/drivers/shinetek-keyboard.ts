import {
  KB_LIGHT_EFFECTS,
  KB_PERKEY_EFFECT_INDEX,
  currentEffectLabel,
  nearestColour,
} from '@shared/lighting';
import { asKeyboardStores, macroSlotOf } from '@shared/keyboard-macro';
import { MACRO_QUAD_TYPE, isModifierUsage } from '@shared/keyboard-fn-codes';
import { MEDIA_KEY_USAGE } from '@shared/keys';
import type { KeyBinding } from '@shared/types/keys';
import type { KeyboardOptions } from '@shared/types/keyboard-settings';
import type { LightingSettings, PerKeyColor, PerKeyLightingOpts } from '@shared/types/lighting';
import type { FirmwareInfo, WriteResult } from '@shared/types/live';
import type { Macro } from '@shared/types/macros';
import type { PowerSettings } from '@shared/types/mouse-settings';
import type { HidChannel } from '../../hid/transport';
import { toHex } from '../../hid/frame';
import {
  SHINETEK_EFFECTS,
  SHINETEK_FIXED_QUAD,
  SHINETEK_MEDIA,
  SHINETEK_PALETTE,
  X98_FN_FIXED,
} from '../catalog/shinetek-keyboards';
import { Driver, delay, fmtVersion, type BackupPolicy } from './base';
import { decodeQuad, quadFor, type KeyQuad } from './compx-keyboard';

/**
 * Attack Shark keyboards on Shinetek chips: the X98 (1A2C:A034 on its cable,
 * 1A2C:8FFF through the receiver, the same frames on both).
 *
 * Every report is `aa 55 cc 33 <command> <arguments>`, 64 bytes, zero padded,
 * no checksum, on the FF02:0002 collection. The keyboard answers one command,
 * its status (0x0E): the official software reads nothing else back, and
 * nothing tells a write was taken. So what Shark Deck shows is what it last
 * sent, kept per model (`DriverContext.state`), and a change is refused while
 * the keyboard does not answer the status, which behind the receiver means it
 * sleeps and would miss it.
 *
 * provenance: ported-from-vendor — the X98 owner's recording (issue #11,
 * 2026-12-27; every frame in shinetek-keyboard.test.ts), the software's own
 * layout file (lights, effects, fixed Fn keys), and the ajazz-linux project's
 * notes on the same program. `inferred`, from the chip maker's web driver for
 * another keyboard of the line and from ajazz-linux, not seen on an X98: a key
 * of the Fn layer (its layer byte alone was recorded, with no key), the key
 * response levels, the media keys but Volume +, macros and shortcuts of
 * several keys. Shark Deck has not run on an X98 yet. See
 * docs/protocol/keyboard-shinetek.md.
 */
export const SHINETEK_CMD = {
  /** three of them, 0x00 to 0x02: a macro, on the key that plays it */
  MACRO: 0x00,
  /** layer (1 base, 2 Fn), the key's usage, what it sends */
  KEY: 0x04,
  /** effect − 1, brightness 0–4, speed 0–4, 0, colour 0–7 */
  LIGHT: 0x07,
  /** factory settings */
  RESET: 0x08,
  /** keep the colours just sent */
  SAVE_COLOURS: 0x0a,
  /** colours of single keys follow */
  COLOURS: 0x0b,
  SLEEP: 0x0c,
  RESPONSE: 0x0d,
  STATUS: 0x0e,
  /** the Fn key: 0 holds its layer, 1 switches it */
  FN_MODE: 0x10,
  /** six of them, 0xF6 to 0xFB: eighteen lights each */
  COLOUR_TABLE: 0xf6,
} as const;

/**
 * Never sent: 0x0F clears every key assignment (the official software sends it
 * before it writes a whole profile), 0x09 and 0xF0–0xF5 stream a picture the
 * keyboard does not keep, 0x12–0x14 belong to other models' screens.
 */
export const SHINETEK_NEVER: readonly number[] = [
  0x03, 0x05, 0x06, 0x09, 0x0f, 0x12, 0x13, 0x14, 0xf0, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5,
];

const MAGIC = [0xaa, 0x55, 0xcc, 0x33] as const;
const LIGHTS = 108;
const TABLE_CHUNK = 54;
/** The per-key colours are an effect of their own, "Custom Mode". */
const CUSTOM_MODE = 24;
const RAINBOW = 7;
const LEVELS = 4;

/** "At most 60 actions can be recorded" (the official software). */
export const SHINETEK_MACRO_MAX_EVENTS = 60;
export const SHINETEK_MACRO_MAX_WAIT_MS = 31_000;
/** Shark Deck's own list: the keyboard keeps each macro on the key that plays it. */
export const SHINETEK_MACRO_SLOTS = 16;

/** Between two parts of one change, as recorded (4 to 5 ms). */
const PART_GAP_MS = 5;
/** Between a macro's three parts, the chip maker's own wait. */
const MACRO_GAP_MS = 20;
/** Between two key assignments: the official software left 220 to 246 ms. */
const KEY_GAP_MS = 220;
const STATUS_TIMEOUT_MS = 600;
/** How long one status answer serves the liveness probe and the battery alike. */
const STATUS_FOR_MS = 5_000;

const SLEEP_LEVELS: readonly number[] = [120, 900, 1800, 0];

const ASLEEP =
  'The keyboard is not answering, so it would miss this change. Press a key to wake it, then try again.';

/** `aa 55 cc 33 <command> <arguments>`, behind the report id 0. */
export function shinetekFrame(command: number, args: readonly number[] = []): Uint8Array {
  const f = new Uint8Array(65);
  f.set([0x00, ...MAGIC, command, ...args.slice(0, 59)]);
  return f;
}

export interface ShinetekStatus {
  level: number;
  /** 0: no keyboard behind the receiver; 1: through the receiver; 3: on the cable */
  link: number;
  charging: boolean;
  /** its own ids, 0 on firmware that leaves them empty (the X98's) */
  vid: number;
  pid: number;
  /** its own firmware, two bytes, 0 likewise */
  firmware: number;
}

/** A status answer, or null for any other report. */
export function parseShinetekStatus(r: ArrayLike<number>): ShinetekStatus | null {
  const o = r[0] === 0x00 && r[1] === MAGIC[0] ? 1 : 0;
  const at = (i: number) => r[o + i] ?? 0;
  if (!MAGIC.every((b, i) => at(i) === b) || at(4) !== SHINETEK_CMD.STATUS) return null;
  return {
    level: at(5),
    link: at(6),
    charging: at(7) === 1,
    vid: (at(8) << 8) | at(9),
    pid: (at(10) << 8) | at(11),
    firmware: (at(12) << 8) | at(13),
  };
}

const present = (s: ShinetekStatus | null): boolean => s?.link === 1 || s?.link === 3;

/**
 * The status, asked for as the official software asks every 5 seconds. What
 * the keyboard said on its own since the last look is dropped first: it also
 * reports unasked, and an old report would pass for the answer.
 */
export function askShinetekStatus(
  ch: HidChannel,
  timeoutMs = STATUS_TIMEOUT_MS,
): Promise<ShinetekStatus | null> {
  return ch.transaction(async (io) => {
    for (let i = 0; i < 64 && (await io.readInput(1)); i++);
    await io.write(shinetekFrame(SHINETEK_CMD.STATUS));
    const end = Date.now() + timeoutMs;
    for (;;) {
      const r = await io.readInput(Math.max(1, end - Date.now()));
      if (!r) return null;
      const s = parseShinetekStatus(r);
      if (s) return s;
      if (Date.now() >= end) return null;
    }
  });
}

/**
 * The wait after a macro event, on its second byte: the top bit says released,
 * the next two the step (10, 50, 100 or 1000 ms), the low five how many. The
 * chip maker's own rounding; 10 ms is its least.
 */
export function shinetekWait(up: boolean, ms: number): number {
  const t = Math.min(Math.max(Math.round(ms), 10), SHINETEK_MACRO_MAX_WAIT_MS);
  const [unit, step] = t <= 310 ? [0, 10] : t <= 1550 ? [1, 50] : t <= 3100 ? [2, 100] : [3, 1000];
  const n = Math.max(1, Math.min(31, Math.round(t / step)));
  return ((up ? 1 : 0) << 7) | (unit << 5) | n;
}

type MacroEvent = [code: number, wait: number];

/** The three reports of a macro on one key: `<layer> <key> <times> <events> <event>…`. */
export function shinetekMacroFrames(
  layer: 'base' | 'fn',
  key: number,
  times: number,
  events: readonly MacroEvent[],
): Uint8Array[] {
  const data = [layer === 'fn' ? 2 : 1, key, times, events.length, ...events.flat()];
  return [0, 1, 2].map((n) => {
    const part = data.slice(n * TABLE_CHUNK, (n + 1) * TABLE_CHUNK);
    return shinetekFrame(SHINETEK_CMD.MACRO + n, part);
  });
}

/** A macro's events, or why this keyboard cannot hold it. */
export function shinetekMacroEvents(m: Pick<Macro, 'steps'>): MacroEvent[] | string {
  const out: { code: number; up: boolean; ms: number }[] = [];
  for (const s of asKeyboardStores(m.steps)) {
    if (s.type === 'delay') {
      const last = out[out.length - 1];
      if (last) last.ms = s.ms ?? 0;
      continue;
    }
    const usage = typeof s.value === 'string' ? parseInt(s.value, 16) : Number(s.value);
    // The editor's six media keys stand for a consumer usage, which this
    // keyboard knows by a code of its own.
    const media = MEDIA_KEY_USAGE[usage];
    const code = media === undefined ? usage : SHINETEK_MEDIA.get(media);
    if (!code || (media === undefined && usage > 0xe7)) {
      return 'A macro on this keyboard takes the keys of a keyboard and the media keys only.';
    }
    out.push({ code, up: s.action === 'up', ms: 0 });
  }
  if (!out.length) return 'The macro has no key in it.';
  if (out.length > SHINETEK_MACRO_MAX_EVENTS) {
    return `This keyboard holds ${SHINETEK_MACRO_MAX_EVENTS} key presses and releases in a macro; this one has ${out.length}.`;
  }
  return out.map((e) => [e.code, shinetekWait(e.up, e.ms)]);
}

/**
 * Several keys on one key: the chip maker's driver writes them as a macro —
 * the modifiers down, the key down and up, the modifiers up, 10 ms apart.
 */
function comboEvents(usages: readonly number[]): MacroEvent[] {
  const held = usages.filter(isModifierUsage);
  const keys = usages.filter((u) => !isModifierUsage(u));
  const down = (u: number): MacroEvent => [u, shinetekWait(false, 10)];
  const up = (u: number): MacroEvent => [u, shinetekWait(true, 10)];
  return [
    ...held.map(down),
    ...keys.map(down),
    ...[...keys].reverse().map(up),
    ...[...held].reverse().map(up),
  ];
}

type Layer = 'base' | 'fn';
type Assigned = Record<Layer, Record<number, KeyQuad>>;

const PER_KEY = KB_LIGHT_EFFECTS[KB_PERKEY_EFFECT_INDEX]!;

/** The software's own starting point: effect 1 in rainbow, full brightness, speed 4 of 5. */
const FACTORY_LIGHTING: LightingSettings = {
  zone: 'keyboard',
  effect: 'Wave',
  brightness: 100,
  speed: 75,
  color: [255, 0, 0],
  enabled: true,
  dazzle: true,
  option: 0,
};

const step = (ui: number) => Math.max(0, Math.min(LEVELS, Math.round((ui / 100) * LEVELS)));

export class ShinetekKeyboard extends Driver {
  /** It reports no key map, so there is none to hold the layout to. */
  override readonly reportsKeyMap: boolean = false;

  private status: { at: number; s: ShinetekStatus | null } | null = null;
  private lastKeyAt = 0;
  /** What was sent, where no store keeps it (a test, a store that fails). */
  private readonly kept = new Map<string, unknown>();
  /** Shortened by the tests. */
  protected gaps = { part: PART_GAP_MS, macro: MACRO_GAP_MS, key: KEY_GAP_MS, reset: 1000 };

  // — what was last sent ------------------------------------------------------

  private async recall<T>(key: string): Promise<T | undefined> {
    const k = `shinetek.${key}`;
    const v = await this.state?.get(k).catch(() => undefined);
    return (v ?? this.kept.get(k)) as T | undefined;
  }

  private async keep(key: string, v: unknown): Promise<void> {
    const k = `shinetek.${key}`;
    this.kept.set(k, v);
    await this.state?.set(k, v).catch(() => undefined);
  }

  // — the keyboard's own answers ------------------------------------------------

  private async ask(): Promise<ShinetekStatus | null> {
    const s = await askShinetekStatus(this.ch);
    this.status = { at: Date.now(), s };
    return s;
  }

  override async ping(): Promise<boolean> {
    return present(await this.ask());
  }

  override async getBattery(): Promise<{ level: number | null; charging: boolean }> {
    const fresh = this.status && Date.now() - this.status.at < STATUS_FOR_MS;
    const s = fresh ? this.status!.s : await this.ask();
    if (!s || !present(s) || s.level > 100) return { level: null, charging: false };
    // The X98 leaves the charging byte at 0 on its cable too, where it charges.
    return { level: s.level, charging: s.charging || (s.link === 3 && s.level < 100) };
  }

  /** The endpoint's own release number: the keyboard's on its cable, else the receiver's. */
  override async getFirmware(): Promise<FirmwareInfo> {
    const release = this.ch.descriptorRelease;
    const usb = release === undefined ? null : fmtVersion(release);
    if (this.d.connection !== '2.4g') return { device: usb, receiver: null };
    const own = this.status?.s?.firmware;
    return {
      device: own ? fmtVersion(own) : null,
      receiver: usb,
      ...(release === undefined ? {} : { receiverRaw: release }),
    };
  }

  // — sending ---------------------------------------------------------------------

  private refuse(error: string): WriteResult {
    return { ok: false, verified: 'unverified', error };
  }

  /**
   * The reports of one change, in one go. Nothing confirms them, so the
   * keyboard is asked whether it is there first.
   */
  private async send(frames: Uint8Array[], gapMs = this.gaps.part): Promise<WriteResult> {
    const hex = frames.map(toHex);
    if (!present(await this.ask())) return this.refuse(ASLEEP);
    return this.ch.transaction(async (io) => {
      try {
        for (const [i, f] of frames.entries()) {
          if (i) await delay(gapMs);
          await io.write(f);
        }
        return { ok: true, verified: 'unverified', frames: hex };
      } catch (e) {
        return { ok: false, verified: 'unverified', error: String(e), frames: hex };
      }
    });
  }

  // — lighting ----------------------------------------------------------------------

  override async readLighting(): Promise<LightingSettings[]> {
    return [(await this.recall<LightingSettings>('lighting')) ?? FACTORY_LIGHTING];
  }

  private lightFrame(l: LightingSettings, mode: number, off = false): Uint8Array {
    const colour = l.dazzle ? RAINBOW : nearestColour(SHINETEK_PALETTE, l.color);
    return shinetekFrame(SHINETEK_CMD.LIGHT, [
      mode - 1,
      off ? 0 : step(l.brightness),
      step(l.speed),
      0,
      colour,
    ]);
  }

  override async setLighting(l: LightingSettings): Promise<WriteResult> {
    const label = currentEffectLabel(l.effect);
    if (label === PER_KEY) {
      const keys = (await this.recall<PerKeyColor[]>('colours')) ?? [];
      return this.setPerKeyLighting(keys, { brightness: l.brightness });
    }
    const effect = SHINETEK_EFFECTS.find((e) => e.label === label);
    if (!effect) return this.refuse(`This keyboard has no effect called ${l.effect}.`);
    let r: WriteResult;
    if (!l.enabled || effect.mode === 0) {
      // Off is the effect it is on at brightness 0, as the owner's software sent it.
      const on = (await this.recall<number>('mode')) ?? 1;
      r = await this.send([this.lightFrame(l, on, true)]);
    } else {
      // A colour is needed even by an effect that shows its own.
      const own = effect.colour ? l : { ...l, dazzle: true };
      r = await this.send([this.lightFrame(own, effect.mode)]);
      if (r.ok) await this.keep('mode', effect.mode);
    }
    if (r.ok) {
      const color = l.dazzle
        ? l.color
        : SHINETEK_PALETTE[nearestColour(SHINETEK_PALETTE, l.color)]!;
      await this.keep('lighting', { ...l, effect: label, color, zone: 'keyboard' });
    }
    return r;
  }

  override async readPerKeyLighting(): Promise<PerKeyColor[] | null> {
    return (await this.recall<PerKeyColor[]>('colours')) ?? [];
  }

  /**
   * The colours of single keys: the custom effect, `0b`, the whole table of
   * lights in six reports, then `0a`, which keeps it.
   */
  override async setPerKeyLighting(
    keys: PerKeyColor[],
    opts: PerKeyLightingOpts = {},
  ): Promise<WriteResult> {
    const table = new Array<number>(LIGHTS * 3).fill(0);
    for (const k of keys) {
      if (k.index >= 0 && k.index < LIGHTS) table.splice(k.index * 3, 3, ...k.color);
    }
    const chunks = [0, 1, 2, 3, 4, 5].map((n) =>
      shinetekFrame(
        SHINETEK_CMD.COLOUR_TABLE + n,
        table.slice(n * TABLE_CHUNK, (n + 1) * TABLE_CHUNK).map((v) => v & 0xff),
      ),
    );
    if (opts.streaming) return this.send(chunks);
    const [now] = await this.readLighting();
    const brightness = opts.brightness ?? now!.brightness;
    // Speed and colour say nothing here; these are the ones the software sends.
    const base: LightingSettings = { ...now!, brightness, speed: 75, dazzle: true };
    const r = await this.send([
      this.lightFrame(base, CUSTOM_MODE),
      shinetekFrame(SHINETEK_CMD.COLOURS),
      ...chunks,
      shinetekFrame(SHINETEK_CMD.SAVE_COLOURS),
    ]);
    if (r.ok) {
      await this.keep('mode', CUSTOM_MODE);
      await this.keep('colours', keys);
      await this.keep('lighting', { ...now!, effect: PER_KEY, brightness, enabled: true });
    }
    return r;
  }

  // — keys ----------------------------------------------------------------------------

  private get layout() {
    return this.d.spec.keyMatrix?.layout ?? [];
  }

  /** The usage of the key on this slot: what a remap names it by. */
  private usageOf(slot: number): number | null {
    return this.layout.find((k) => k.slot === slot)?.code ?? null;
  }

  private async assigned(): Promise<Assigned> {
    const a = await this.recall<Partial<Assigned>>('keys');
    return { base: { ...a?.base }, fn: { ...a?.fn } };
  }

  override async readKeyBindings(layer: Layer): Promise<Record<number, KeyBinding> | null> {
    const own = (await this.assigned())[layer];
    const out: Record<number, KeyBinding> = {};
    for (const k of this.layout) {
      const slot = k.slot!;
      let factory: KeyQuad = [0, 0, 0, 0];
      if (layer === 'fn') {
        if (X98_FN_FIXED.includes(slot)) factory = [...SHINETEK_FIXED_QUAD];
      } else {
        factory = k.code == null ? [10, 1, 0, 0] : [0, 0, k.code, 0];
      }
      const quad = own[slot];
      out[slot] = {
        ...decodeQuad(slot, quad ?? factory),
        provenance: quad ? 'device' : 'vendor-default',
      };
    }
    return out;
  }

  /** The reports that give a key this binding, or why it cannot have it. */
  private async framesFor(
    layer: Layer,
    key: number,
    quad: KeyQuad,
  ): Promise<Uint8Array[] | string> {
    const [type, a, b, c] = quad;
    const code = (sends: number) => [
      shinetekFrame(SHINETEK_CMD.KEY, [layer === 'fn' ? 2 : 1, key, sends]),
    ];
    if (type === MACRO_QUAD_TYPE) {
      const m = (await this.macros())[b];
      if (!m) return `There is no macro ${b + 1} to give this key.`;
      const events = shinetekMacroEvents(m);
      return typeof events === 'string'
        ? events
        : shinetekMacroFrames(layer, key, timesOf(m), events);
    }
    if (type === 3) {
      const media = SHINETEK_MEDIA.get(b | (c << 8));
      return media === undefined ? 'This keyboard has no such media key.' : code(media);
    }
    if (type !== 0) return 'This keyboard cannot give a key that function.';
    const usages = [a, b, c].filter((u) => u !== 0);
    if (usages.some((u) => u > 0xe7)) return 'This keyboard has no such key.';
    if (usages.length > 1) return shinetekMacroFrames(layer, key, 1, comboEvents(usages));
    // Nothing on the Fn layer is the key's own function, asked for by its own
    // usage: how the official software resets a key, on either layer.
    return code(usages[0] ?? key);
  }

  override async setKeyRemap(layer: Layer, index: number, action: string): Promise<WriteResult> {
    const quad = quadFor(action);
    if (!quad) return this.refuse(`not a HID usage or quad: "${action}"`);
    const key = this.usageOf(index);
    if (key === null || (layer === 'fn' && X98_FN_FIXED.includes(index))) {
      return this.refuse('This key does not support customization.');
    }
    const nothing = quad.every((x) => x === 0);
    if (nothing && layer === 'base') return this.refuse('This keyboard cannot turn a key off.');
    const frames = await this.framesFor(layer, key, quad);
    if (typeof frames === 'string') return this.refuse(frames);
    const r = await this.sendKey(frames);
    if (r.ok) {
      const all = await this.assigned();
      const own = quad[0] === 0 && !quad[1] && quad[2] === key && !quad[3];
      if (nothing || own) delete all[layer][index];
      else all[layer][index] = quad;
      await this.keep('keys', all);
    }
    return r;
  }

  /** One key's reports, no sooner after the last key's than the software leaves. */
  private async sendKey(frames: Uint8Array[]): Promise<WriteResult> {
    const wait = this.lastKeyAt + this.gaps.key - Date.now();
    if (wait > 0) await delay(wait);
    const r = await this.send(frames, this.gaps.macro);
    this.lastKeyAt = Date.now();
    return r;
  }

  // — macros ---------------------------------------------------------------------------

  private async macros(): Promise<Record<number, Macro>> {
    return { ...(await this.recall<Record<number, Macro>>('macros')) };
  }

  override async readMacros(): Promise<Macro[]> {
    const all = await this.macros();
    return Object.keys(all)
      .map(Number)
      .sort((a, b) => a - b)
      .map((slot) => all[slot]!);
  }

  /** The keys that play the macro in this slot. */
  private async playing(slot: number): Promise<{ layer: Layer; index: number }[]> {
    const all = await this.assigned();
    return (['base', 'fn'] as const).flatMap((layer) =>
      Object.entries(all[layer])
        .filter(([, q]) => q[0] === MACRO_QUAD_TYPE && q[2] === slot)
        .map(([index]) => ({ layer, index: Number(index) })),
    );
  }

  /**
   * The keyboard holds a macro on the key that plays it, so one no key plays
   * yet is only kept here, and goes out when a key is given it. The keys that
   * play it already are written again.
   */
  override async saveMacro(m: Macro, slot = 0): Promise<WriteResult> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= SHINETEK_MACRO_SLOTS) {
      return this.refuse(`macro slot out of range: ${slot + 1}`);
    }
    const events = shinetekMacroEvents(m);
    if (typeof events === 'string') return this.refuse(events);
    const kept: Macro = {
      id: `onboard-${slot}`,
      name: `Macro ${slot + 1}`,
      repeatCount: timesOf(m),
      steps: asKeyboardStores(m.steps),
    };
    const frames: string[] = [];
    for (const { layer, index } of await this.playing(slot)) {
      const key = this.usageOf(index);
      if (key === null) continue;
      const r = await this.sendKey(shinetekMacroFrames(layer, key, timesOf(m), events));
      frames.push(...(r.frames ?? []));
      if (!r.ok) return { ...r, frames };
    }
    await this.keep('macros', { ...(await this.macros()), [slot]: kept });
    return { ok: true, verified: 'unverified', frames };
  }

  /** The keys that played it go back to what they are. */
  override async deleteMacro(id: string): Promise<WriteResult> {
    const slot = macroSlotOf(id);
    if (slot === null) return this.refuse('Not a macro on the keyboard');
    const frames: string[] = [];
    for (const { layer, index } of await this.playing(slot)) {
      const own = this.usageOf(index);
      if (own === null) continue;
      const r = await this.setKeyRemap(layer, index, own.toString(16));
      frames.push(...(r.frames ?? []));
      if (!r.ok) return { ...r, frames };
    }
    const left = await this.macros();
    delete left[slot];
    await this.keep('macros', left);
    return { ok: true, verified: 'unverified', frames };
  }

  // — whole-board settings ----------------------------------------------------------------

  override async readPower(): Promise<PowerSettings | null> {
    const sec = (await this.recall<number>('sleep')) ?? SLEEP_LEVELS[0]!;
    return { sleepTimerSec: sec, never: sec === 0 };
  }

  override async setPower(p: PowerSettings): Promise<WriteResult> {
    const level = SLEEP_LEVELS.indexOf(p.never ? 0 : p.sleepTimerSec);
    if (level < 0) return this.refuse(`sleep time not offered: ${p.sleepTimerSec} s`);
    const r = await this.send([shinetekFrame(SHINETEK_CMD.SLEEP, [level + 1])]);
    if (r.ok) await this.keep('sleep', SLEEP_LEVELS[level]);
    return r;
  }

  /** The key response level, from 1 (`DeviceSpec.responseLevels`), not milliseconds. */
  override async readDebounce(): Promise<number | null> {
    return (await this.recall<number>('response')) ?? 1;
  }

  override async setDebounce(level: number): Promise<WriteResult> {
    const count = this.d.spec.responseLevels?.length ?? 0;
    if (!Number.isInteger(level) || level < 1 || level > count) {
      return this.refuse(`key response level not offered: ${level}`);
    }
    const r = await this.send([shinetekFrame(SHINETEK_CMD.RESPONSE, [level])]);
    if (r.ok) await this.keep('response', level);
    return r;
  }

  override async readKeyboardOptions(): Promise<KeyboardOptions | null> {
    return {
      fnOs: 'win',
      fnProfile: 0,
      antiMistouch: false,
      rtStab: 0,
      swapWasd: false,
      fnMode: (await this.recall<KeyboardOptions['fnMode']>('fnMode')) ?? 'hold',
    };
  }

  /** Only the Fn key's mode is this keyboard's to change. */
  override async setKeyboardOptions(o: Partial<KeyboardOptions>): Promise<WriteResult> {
    if (!o.fnMode) return this.notSupported('This option');
    const r = await this.send([
      shinetekFrame(SHINETEK_CMD.FN_MODE, [o.fnMode === 'switch' ? 1 : 0]),
    ]);
    if (r.ok) await this.keep('fnMode', o.fnMode);
    return r;
  }

  /** Factory settings: what was sent before is forgotten here too, macros and all. */
  override async restoreDefaults(): Promise<WriteResult> {
    const r = await this.send([shinetekFrame(SHINETEK_CMD.RESET)]);
    if (!r.ok) return r;
    await delay(this.gaps.reset);
    const forget = ['lighting', 'mode', 'colours', 'keys', 'macros', 'sleep', 'response', 'fnMode'];
    for (const key of forget) await this.keep(key, null);
    return r;
  }

  // — backup ----------------------------------------------------------------------------------

  /** It reports none of its settings: a backup can hold nothing. */
  override backupPolicy(): BackupPolicy {
    return {
      kind: 'partial',
      required: [],
      unreadable: [
        'perKeyLighting',
        'keyRemap',
        'fnLayer',
        'macros',
        'sleepTimer',
        'debounce',
        'keyboardOptions',
      ],
    };
  }

  override async backup(): Promise<Record<string, string>> {
    return {};
  }
}

const timesOf = (m: Pick<Macro, 'repeatCount'>): number =>
  Math.max(1, Math.min(255, Math.round(m.repeatCount || 1)));
