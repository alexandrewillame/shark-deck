import type { MacroStep } from './types/macros';

/**
 * How a Beken mouse keeps the pause after a macro event — shared by its driver
 * (drivers/beken-8k-mouse.ts `encodeBekenMacro`) and the macro editor, which
 * counts with it. Seven bits of the event hold a short one, in `unitMs` steps;
 * a longer one takes the room of a second event, which counts it in blocks.
 * `provenance: ported-from-vendor` — each model's numbers, and where they are
 * from, are in the driver (`MACRO_PAUSES`).
 */
export interface MacroPauses {
  unitMs: number;
  /** what one of a long pause's blocks lasts */
  blockMs: number;
  /** the longest pause the vendor's software takes */
  maxMs: number;
  /** how many long pauses one macro holds, where the vendor's software stops short of its size */
  maxLong?: number;
}

const SHORT_MAX = 0x7f;

/** Whether a pause takes the room of a second event. */
export const isLongPause = (ms: number, p: MacroPauses): boolean =>
  Math.round(ms / p.unitMs) > SHORT_MAX;

/**
 * The pause after each key or button event: pauses in a row add up, and one
 * before the first event has nowhere to go.
 */
export function pausesAfterEvents(steps: readonly MacroStep[]): number[] {
  const out: number[] = [];
  for (const s of steps) {
    if (s.type === 'key' || s.type === 'mouse') out.push(0);
    else if (s.type === 'delay' && out.length) {
      out[out.length - 1]! += Math.max(0, Math.round(s.ms ?? 0));
    }
  }
  return out;
}
