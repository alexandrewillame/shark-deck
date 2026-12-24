import type { Macro, MacroStep } from '@shared/types/macros';
import type { ButtonMapping } from '@shared/types/mouse-settings';
import { isModifierUsage } from '@shared/keyboard-fn-codes';
import { MEDIA_KEY_USAGE } from '@shared/keys';
import {
  companion,
  v8MacroName,
  BUTTON_EXT_MAX_EVENTS,
  EVENT_DOWN,
  EVENT_KIND,
  EVENT_KIND_MASK,
  EVENT_UP,
  V8_MACRO_BODY_OFF,
  V8_MACRO_COUNT_OFF,
  V8_MACRO_MAX_STEPS,
  V8_MACRO_NAME_MAX,
  V8_MACRO_NAME_OFF,
  V8_MACRO_STEP_BYTES,
} from '@shared/mouse-wire';

/**
 * What a Hub mouse plays on its own: the macros of region C and the shortcuts
 * of region B, two records of the same events (layouts and limits:
 * shared/mouse-wire.ts).
 *
 * `provenance: verified-capture` for both layouts: the "test" macro and the
 * two button records the official software wrote on a V8 come out of these
 * functions byte for byte (mouse-macro-codec.test.ts). `provenance: inferred`
 * for the modifiers, sent by their bit as `EVENT_KIND` says.
 */

/** The longest wait an event carries. */
const MAX_WAIT_MS = 0xffff;

interface HubEvent {
  kind: number;
  value: number;
}

const eventBytes = (e: HubEvent, up: boolean): number[] => [
  (up ? EVENT_UP : EVENT_DOWN) | e.kind,
  e.value & 0xff,
  (e.value >> 8) & 0xff,
];

const USAGE_OF_MEDIA = new Map(
  Object.entries(MEDIA_KEY_USAGE).map(([code, usage]) => [usage, Number(code)]),
);

/** A key of the picker as its event. */
function keyEvent(usage: number): HubEvent {
  if (isModifierUsage(usage)) return { kind: EVENT_KIND.modifier, value: 1 << (usage - 0xe0) };
  const media = MEDIA_KEY_USAGE[usage];
  if (media !== undefined) return { kind: EVENT_KIND.media, value: media };
  return { kind: EVENT_KIND.key, value: usage };
}

/** The keys an event is, by the picker's codes: a modifier event can be several. Null for what the picker has no code for. */
function keysOf({ kind, value }: HubEvent): number[] | null {
  if (kind === EVENT_KIND.key) return [value];
  if (kind === EVENT_KIND.modifier)
    return Array.from({ length: 8 }, (_, bit) => bit)
      .filter((bit) => value & (1 << bit))
      .map((bit) => 0xe0 + bit);
  const code = kind === EVENT_KIND.media ? USAGE_OF_MEDIA.get(value) : undefined;
  return code === undefined ? null : [code];
}

const eventAt = (b: ArrayLike<number>, at: number): HubEvent & { up: boolean } => ({
  up: (b[at]! & EVENT_UP) !== 0,
  kind: b[at]! & EVENT_KIND_MASK,
  value: b[at + 1]! | (b[at + 2]! << 8),
});

// — macros ----------------------------------------------------------

/**
 * A macro as its slot holds it, from the name's length to the companion — or
 * why this mouse cannot hold it. A delay goes with the event before it, so one
 * before the first event has nowhere to go; `move` steps are left out.
 */
export function encodeMouseMacro(m: Macro): number[] | string {
  const events: { bytes: number[]; wait: number }[] = [];
  for (const s of m.steps) {
    const last = events[events.length - 1];
    if (s.type === 'delay') {
      if (last) last.wait += Math.max(0, Math.round(s.ms ?? 0));
      continue;
    }
    if (s.type === 'move') continue;
    const value = typeof s.value === 'number' ? s.value : parseInt(s.value ?? '', 16);
    if (!Number.isInteger(value) || value <= 0 || value > 0xff)
      return `This mouse cannot send ${String(s.value)} in a macro.`;
    const event = s.type === 'mouse' ? { kind: EVENT_KIND.mouse, value } : keyEvent(value);
    events.push({ bytes: eventBytes(event, s.action === 'up'), wait: 0 });
  }
  if (!events.length) return 'The macro has no key or button in it.';
  if (events.length > V8_MACRO_MAX_STEPS)
    return `A macro on this mouse holds ${V8_MACRO_MAX_STEPS} key events at most.`;

  const name = [...v8MacroName(m.name)].map((c) => c.charCodeAt(0));
  const head = new Array<number>(V8_MACRO_COUNT_OFF).fill(0xff);
  head.splice(0, 1 + name.length, name.length, ...name);
  const body = [events.length];
  for (const e of events) {
    const wait = Math.min(MAX_WAIT_MS, e.wait);
    body.push(...e.bytes, wait >> 8, wait & 0xff);
  }
  return [...head, ...body, companion(...body)];
}

/** A slot emptied: no name, no events. */
export const EMPTY_MOUSE_MACRO: readonly number[] = [
  ...new Array<number>(V8_MACRO_COUNT_OFF + 1).fill(0),
  companion(0),
];

/** Whether a slot whose first byte this is holds a macro: that byte is its name's length. */
export const macroSlotUsed = (first: number): boolean => first > 0 && first <= V8_MACRO_NAME_MAX;

/** The bytes a slot's events take, companion included, from `V8_MACRO_BODY_OFF`; 0 for a count no macro has. */
export const macroBodyLength = (count: number): number =>
  count > 0 && count <= V8_MACRO_MAX_STEPS ? count * V8_MACRO_STEP_BYTES + 1 : 0;

/** The macro in a slot's bytes, null when it holds none. An event no step can show is left out, its wait kept. */
export function decodeMouseMacro(id: string, slotBytes: ArrayLike<number>): Macro | null {
  const b = Array.from(slotBytes);
  const nameLen = b[0] ?? 0;
  const count = b[V8_MACRO_COUNT_OFF] ?? 0;
  if (!macroSlotUsed(nameLen) || !macroBodyLength(count)) return null;
  const name = String.fromCharCode(...b.slice(V8_MACRO_NAME_OFF, V8_MACRO_NAME_OFF + nameLen));

  const steps: MacroStep[] = [];
  for (let i = 0; i < count; i++) {
    const at = V8_MACRO_BODY_OFF + i * V8_MACRO_STEP_BYTES;
    if (at + V8_MACRO_STEP_BYTES > b.length) break;
    const e = eventAt(b, at);
    const action = e.up ? 'up' : 'down';
    if (e.kind === EVENT_KIND.mouse) steps.push({ type: 'mouse', action, value: e.value });
    else
      for (const usage of keysOf(e) ?? [])
        steps.push({ type: 'key', action, value: usage.toString(16).padStart(2, '0') });
    const wait = (b[at + 3]! << 8) | b[at + 4]!;
    if (!wait) continue;
    const last = steps[steps.length - 1];
    if (last?.type === 'delay') last.ms! += wait;
    else if (last) steps.push({ type: 'delay', ms: wait });
  }
  return { id, name, repeatCount: 1, steps };
}

// — shortcuts and media buttons -------------------------------------

/** The bytes a button's record can take: its count, six events, the companion. */
export const BUTTON_EXT_BYTES = 1 + BUTTON_EXT_MAX_EVENTS * 3 + 1;

/**
 * A shortcut or media button's record, or null with nothing in it to send. The
 * keys go down in order, modifiers first, and up the other way round.
 */
export function encodeButtonExt(m: Pick<ButtonMapping, 'combo' | 'multimedia'>): number[] | null {
  const keys = m.combo ?? [];
  const events = m.multimedia
    ? [{ kind: EVENT_KIND.media, value: m.multimedia }]
    : [...keys.filter(isModifierUsage), ...keys.filter((k) => !isModifierUsage(k))]
        .slice(0, BUTTON_EXT_MAX_EVENTS / 2)
        .map(keyEvent);
  if (!events.length) return null;
  const rec = [events.length * 2];
  for (const e of events) rec.push(...eventBytes(e, false));
  for (const e of [...events].reverse()) rec.push(...eventBytes(e, true));
  return [...rec, companion(...rec)];
}

/** What a button's record sends, or null when it holds nothing (or is not one: its companion is wrong). */
export function decodeButtonExt(
  rec: ArrayLike<number> | null,
): Pick<ButtonMapping, 'combo' | 'multimedia'> | null {
  const b = Array.from(rec ?? []);
  const count = b[0] ?? 0;
  const end = 1 + count * 3;
  if (!count || count > BUTTON_EXT_MAX_EVENTS || companion(...b.slice(0, end)) !== b[end])
    return null;
  const downs = Array.from({ length: count }, (_, i) => eventAt(b, 1 + i * 3)).filter((e) => !e.up);
  if (downs.length === 1 && downs[0]!.kind === EVENT_KIND.media)
    return { multimedia: downs[0]!.value };
  return { combo: downs.flatMap((e) => keysOf(e) ?? []) };
}
