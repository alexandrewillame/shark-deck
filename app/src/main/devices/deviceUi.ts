/**
 * The renderer-facing slice of a descriptor: `deviceUi()` plus the two tables
 * it reads.
 *
 * Split out of manager.ts because this is a register-here hub -- a capability
 * that needs per-model bounds (a range, an option list, a slot limit) has to
 * add a field here AND to DeviceUi in shared/types/live.ts. Finding it used to
 * mean opening a 1,200-line file that is otherwise all scan loop, hotplug and
 * timers.
 */
import { KB_MACRO_INLINE_WAIT_MS } from '@shared/keyboard-macro';
import type { DeviceDescriptor } from '@shared/types/device';
import { mouseButtonMap } from './catalog/mouse-buttons';
import { supportPlan } from './support';
import type { DeviceUi, MacroLimits } from '@shared/types/live';
import { PERFORMANCE_TIMEOUTS } from '@shared/mouse-options';
import { artKeyOf, colorVariantsOf } from '@shared/device-art';
import { SWITCH_CHOICES_DEFAULT } from '@shared/keyboard-switches';
import { KB_MACRO_MAX_STEPS, KB_MACRO_SLOTS } from './drivers/compx-keyboard';
import { BEKEN_MACRO_MAX_EVENTS } from './drivers/beken-8k-mouse';
import {
  V8_MACRO_MAX_STEPS,
  V8_MACRO_NAME_MAX,
  V8_MACRO_SLOTS,
  dpiCodecFor,
  hubMacroSlots,
} from '@shared/mouse-wire';

/**
 * The vendor's own sleep-timeout choices (Mouse Hub Language/en.json,
 * `ported-from-vendor` — see mouse-options.ts), converted from its
 * value-in-10s-units encoding to plain seconds: 10s, 30s, 1/2/3/5/10/15 min.
 */
export const SLEEP_PRESETS = PERFORMANCE_TIMEOUTS.map((o) => o.value * 10);

/**
 * Onboard macro-slot limits per driver, so the macro editor can show how much
 * of a slot a step list uses before the codec silently truncates it. Keyed by
 * `descriptor.driver` like everything else driver-shaped — the numbers belong
 * to the wire format, not to any one model, and both keyboard drivers share
 * CompxKeyboard's 256-byte payload (CompxHeKeyboard extends it).
 */
export const MACRO_LIMITS: Record<string, MacroLimits> = {
  // The V8 slot folds a step's preceding delay into that step's own record, so
  // a delay costs no record of its own; the keyboard carries the wait after
  // each key event in that event's own two bytes (compx-keyboard.ts).
  'compx-mouse-8k': {
    maxSteps: V8_MACRO_MAX_STEPS,
    slots: V8_MACRO_SLOTS,
    nameMax: V8_MACRO_NAME_MAX,
    delaysConsumeSteps: false,
  },
  // One slot, and the payload has no name field at all — readMacros() always
  // reports it as "Onboard macro" (see compx-keyboard.ts), hence no nameMax.
  'compx-keyboard': {
    maxSteps: KB_MACRO_MAX_STEPS,
    slots: KB_MACRO_SLOTS,
    delaysConsumeSteps: false,
    inlineWaitMs: KB_MACRO_INLINE_WAIT_MS,
  },
  'compx-he-keyboard': {
    maxSteps: KB_MACRO_MAX_STEPS,
    slots: KB_MACRO_SLOTS,
    delaysConsumeSteps: false,
    inlineWaitMs: KB_MACRO_INLINE_WAIT_MS,
  },
  // The Beken mice (X8 PRO, X11, X11 SE, R1, X8 SE, V6, X6, X3): one macro of 50 key events, each carrying the
  // delay after it, and no name on the mouse (drivers/beken-8k-mouse.ts).
  'beken-8k-mouse': { maxSteps: BEKEN_MACRO_MAX_EVENTS, slots: 1, delaysConsumeSteps: false },
  'beken-8k-mouse-cable': { maxSteps: BEKEN_MACRO_MAX_EVENTS, slots: 1, delaysConsumeSteps: false },
  'beken-x11-mouse': { maxSteps: BEKEN_MACRO_MAX_EVENTS, slots: 1, delaysConsumeSteps: false },
  'beken-r1-mouse': { maxSteps: BEKEN_MACRO_MAX_EVENTS, slots: 1, delaysConsumeSteps: false },
  'beken-x11-se-mouse': { maxSteps: BEKEN_MACRO_MAX_EVENTS, slots: 1, delaysConsumeSteps: false },
  'beken-x8-se-mouse': { maxSteps: BEKEN_MACRO_MAX_EVENTS, slots: 1, delaysConsumeSteps: false },
  'beken-v6-mouse': { maxSteps: BEKEN_MACRO_MAX_EVENTS, slots: 1, delaysConsumeSteps: false },
  'beken-x6-mouse': { maxSteps: BEKEN_MACRO_MAX_EVENTS, slots: 1, delaysConsumeSteps: false },
  'beken-x3-mouse': { maxSteps: BEKEN_MACRO_MAX_EVENTS, slots: 1, delaysConsumeSteps: false },
};

/**
 * The Beken mice's button slots (drivers/beken-8k-mouse.ts `encodeBekenButton`):
 * one key with any modifiers per shortcut, and rapid fire with nothing to set.
 */
const BEKEN_BUTTONS: ReadonlySet<string> = new Set([
  'beken-8k-mouse',
  'beken-8k-mouse-cable',
  'beken-x11-mouse',
  'beken-r1-mouse',
  'beken-x11-se-mouse',
  'beken-x8-se-mouse',
  'beken-v6-mouse',
  'beken-x6-mouse',
  'beken-x3-mouse',
]);

/** A Hub mouse's slot count follows its sensor (shared/mouse-wire.ts `hubMacroSlots`). */
function macroLimitsFor(d: DeviceDescriptor): MacroLimits | undefined {
  const base = MACRO_LIMITS[d.driver];
  if (!base || d.driver !== 'compx-mouse-8k') return base;
  return { ...base, slots: hubMacroSlots(d.spec.dpi?.codec) };
}

/**
 * Where the sensor stops taking every UI step (a codec's `coarseAbove`). Only
 * a band coarser than the UI's own step is passed on — none is today: the
 * PAW3955's band (even values above 42000) is no coarser than its UI step.
 */
function coarseBand(d: DeviceDescriptor): { coarseAbove?: { dpi: number; step: number } } {
  const dpi = d.spec.dpi;
  if (!dpi || d.driver !== 'compx-mouse-8k') return {};
  const c = dpiCodecFor(dpi.codec);
  if (c.coarseAbove === null || c.coarseAbove >= dpi.max || c.coarseStep <= dpi.step) return {};
  return { coarseAbove: { dpi: c.coarseAbove, step: c.coarseStep } };
}

/** The renderer-facing slice of a descriptor's static spec (see DeviceUi). */
export function deviceUi(d: DeviceDescriptor): DeviceUi {
  const s = d.spec;
  const radioRate = s.pollRates?.length ? s.pollRates : [125, 250, 500, 1000];
  const support = supportPlan(d);
  return {
    profileCount: s.profileCount ?? 4,
    pollRates: radioRate,
    dpiRange: s.dpi
      ? {
          min: s.dpi.min,
          max: s.dpi.max,
          step: s.dpi.step,
          stages: s.dpi.stages,
          ...(s.dpi.colorPerStage !== undefined ? { colorPerStage: s.dpi.colorPerStage } : {}),
          ...coarseBand(d),
        }
      : undefined,
    buttons: s.buttons,
    // A mouse without positions of its own gets the standard ones (catalog/mouse-buttons.ts).
    buttonMap:
      s.buttonMap ?? (d.kind === 'mouse' && s.buttons ? mouseButtonMap(s.buttons) : undefined),
    keyMatrix: s.keyMatrix,
    supportedSwitches: d.capabilities.includes('replaceableSwitches')
      ? (s.supportedSwitches ?? SWITCH_CHOICES_DEFAULT)
      : undefined,
    lightZones: s.lighting?.zones ?? [],
    perKeyLighting: !!s.lighting?.perKey,
    colorVariants: colorVariantsOf(d),
    artKey: artKeyOf(d),
    sleepPresets: s.sleepPresets ?? SLEEP_PRESETS,
    magnetic: s.magnetic,
    debouncePresets: s.debouncePresets,
    lodOptions: s.lodOptions,
    debounceRange: s.debounceRange,
    buttonSlotOrder: s.buttonSlotOrder,
    buttonActions: s.buttonActions,
    ...(BEKEN_BUTTONS.has(d.driver) ? { comboOneKey: true, fireWhileHeld: true } : {}),
    sensorModes: s.sensorModes,
    receiverLedMode: s.receiverLedMode,
    dpiDynamicModes: s.dpiDynamicModes,
    bodyLightZones: s.bodyLightZones,
    bodyLight: s.bodyLight,
    deepSleepPresets: s.deepSleepPresets,
    macroLimits: d.capabilities.includes('macros') ? macroLimitsFor(d) : undefined,
    ...(d.identity && d.identity !== 'exact' ? { identity: d.identity } : {}),
    ...(d.identityNote ? { identityNote: d.identityNote } : {}),
    ...(support ? { support } : {}),
  };
}
