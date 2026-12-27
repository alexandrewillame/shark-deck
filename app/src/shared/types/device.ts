/**
 * Static per-model facts: the descriptor a catalog entry declares, and its spec.
 *
 * Split out of the former shared/types.ts.
 */
import type { Capability } from './capability';
import type { KeyLayoutEntry, KnobSlots } from './keys';
import type { KeyLight } from '../lighting';

export type DeviceKind = 'mouse' | 'keyboard' | 'dongle' | 'unknown';

export type ConnectionType = 'usb' | 'bt' | '2.4g' | 'unknown';

export type Provenance = 'verified-capture' | 'ported-from-vendor' | 'inferred';

/**
 * How a device came to be attached as its descriptor. VID/PID cannot tell
 * these devices apart (~99 boards share 3151:5029; another brand's mouse uses
 * the V8's 3554:F517), so each is first attached `pending` and asked what it
 * is (see main/devices/identity.ts):
 * - `pending`: nothing but the identify command is sent until it answers;
 * - `exact`: a named Attack Shark model;
 * - `class`: an Attack Shark device whose exact model is not named yet (a
 *   Hub mouse known only by its sensor class) — the settings that class shares;
 * - `unsupported`: an Attack Shark model whose command set has no driver yet;
 * - `foreign`: another brand on the same chip;
 * - `unknown`: an id in no table.
 * The last three are read-only cards: nothing is read or written.
 */
export type IdentityStatus = 'pending' | 'exact' | 'class' | 'unsupported' | 'foreign' | 'unknown';

/** Static, code-defined description of a supported model. */
export interface DeviceDescriptor {
  /** stable slug, e.g. "attack-shark-v8" */
  model: string;
  displayName: string;
  vendor: string;
  kind: DeviceKind;
  vid: number;
  pid: number;
  /**
   * Model id the firmware reports via `GET_USB_VERSION`, when known.
   *
   * VID/PID does NOT identify these boards — ~99 keyboards share
   * `0x3151:0x5029` and the vendor tools disambiguate on this id. Set it and
   * `resolveModelId()` will correct a VID/PID mis-resolution once the device
   * answers. Omit it for descriptors that were never matched to a vendor row.
   */
  modelId?: number;
  /** HID usage page of the vendor config collection (matched, never the path) */
  usagePage: number;
  usage: number;
  /** output/input report length in bytes, including the leading report id */
  reportLength: number;
  /**
   * How the vendor collection is driven:
   *  - 'output-report'  : WriteFile / ReadFile (the V8 mouse dongle)
   *  - 'feature-report' : HidD_SetFeature / HidD_GetFeature (the R85HE keyboard)
   */
  transport: 'output-report' | 'feature-report';
  /** checksum scheme used on the vendor collection */
  checksum: ChecksumScheme;
  /** driver class key — see drivers/registry */
  driver: string;
  capabilities: Capability[];
  /** per-model tuning data (DPI range, button count, key matrix, …) */
  spec: DeviceSpec;
  /** how well the protocol for this model is trusted */
  provenance: Provenance;
  /**
   * This descriptor is the cable-attached variant of a device that also has a
   * wireless one.
   *
   * The Attack Shark V8 enumerates as `3554:F517` through its 8K dongle and as
   * `3554:F515` over USB-C — same vendor id, same vendor collection, same
   * protocol, same serial, but a genuinely different endpoint. Nothing about
   * the VID/PID pair says which is which, so the connection type and the
   * battery/power UI cannot be derived from it; this says so explicitly.
   *
   * It also decides which side `bcdDevice` describes: over the dongle that is
   * the receiver's firmware, over the cable it is the mouse's own. See
   * `CompxMouse8K.getFirmware`.
   */
  wired?: boolean;
  /**
   * This endpoint is a 2.4 GHz receiver that carries the device's packets
   * (hid/transport.ts `relaySendUnlocked`): `target` 0x0A keyboard, 0x05 mouse.
   * Set from the receiver's PID (registry.ts) and kept through identification.
   */
  relay?: { target: number };
  /** How the endpoint reaches the computer, where its VID cannot say (a
   *  Beken receiver): wins over the derivation in the manager's live device. */
  connection?: ConnectionType;
  /** The collection the device announces things on unasked — its battery,
   *  its DPI stage (a Beken mouse) — read beside the settings one. */
  events?: { usagePage: number; usage: number };
  /** relative art path under assets/devices, or null for the generic silhouette */
  art: string | null;
  /** cosmetic colour/edition photos available for this model, if any — see DeviceColorVariant */
  colorVariants?: DeviceColorVariant[];
  /** absent = `exact` (a hand-written catalog entry) — see IdentityStatus */
  identity?: IdentityStatus;
  /** for a read-only card: what the device said it is (brand, model id) */
  identityNote?: string;
  /**
   * Its receiver carries several brands' keyboards and this one did not say
   * which it is (the X98's firmware leaves that empty): taken for this model,
   * and its owner is asked to say so before the first write
   * (`LiveDevice.backupWaiver.unnamed`).
   */
  unnamed?: true;
  /**
   * Which photo set (`assets/devices/manifest.json`) this model shows. One
   * product often spans several firmware model ids (the X68 HE is 2270, 2472
   * and 2902), and they share one set of photos. Absent = `model`.
   */
  artKey?: string;
  /**
   * True only for descriptors synthesised by demo mode (see
   * main/devices/virtual.ts) — never a real device. Every path that would
   * write to a per-model on-disk store checks this first, so a simulated
   * device can never pollute the colours / profile names / software profiles
   * / backups belonging to real hardware of the same model.
   */
  simulated?: boolean;
}

/**
 * Trailing-byte schemes (`shark-sum` for the V8, the historical `bit7`/`bit8`
 * reconstructions) plus `compx-fea`, the **verified** Attack Shark keyboard
 * scheme: `frame[k] = (0xFF - Σ frame[1 .. k-1]) & 0xFF`, where `k` is 8 —
 * or 9 for SET_LEDPARAM (0x07) / SET_SLEDPARAM (0x08). Arguments are laid from
 * byte 2 and STEP OVER the checksum slot; bulk payload after `k` is not summed.
 *
 * Confirmed twice: verbatim frames from the 2515-frame R85HE capture
 * (hid/checksum.test.ts), and qmk.top's own `___encodeCmd`, which computes
 * `r[7] = 255 - (sum(r[0..6]) & 255)` over the 64-byte payload — the same byte
 * once the leading report id is counted. The vendor calls these `CheckSumType`
 * `Bit7` (k=8) and `Bit8` (k=9).
 */
export type ChecksumScheme = 'shark-sum' | 'bit7' | 'bit8' | 'compx-fea' | 'none';

/**
 * One selectable cosmetic colour/edition of a model — purely a display
 * choice (which product photo to show), never written to the device. See
 * `main/devices/colors.ts` for where the user's pick is persisted and
 * `renderer/components/deviceArtAssets.ts` for the id -> image mapping.
 */
export interface DeviceColorVariant {
  /** stable slug matched against deviceArtAssets.ts, e.g. "black" */
  id: string;
  /** a translated label; absent for an edition name, shown as `label` */
  labelKey?: string;
  /** the store's own name for an edition ("Ice Ninja"), shown as written */
  label?: string;
  /** CSS colour/gradient for the picker swatch */
  swatch: string;
}

/**
 * How far a board's key layout can be trusted to address keys:
 * - `verified`: slots confirmed against this model on real hardware (R85HE);
 * - `certain`: every key carries a firmware slot from the vendor's own data,
 *   re-checked against the board's keymap before the first per-key write;
 * - `board`: the vendor's drawing, each key placed on the slot the board's own
 *   factory key map says types it (devices/layout-check.ts `deriveLayout`);
 * - `none`: drawing only — no per-key settings are offered.
 */
export type LayoutStatus = 'verified' | 'certain' | 'board' | 'none';

/** One settable travel range in millimetres (see shared/keyboard-travel.ts). */
export interface TravelRangeSpec {
  min: number;
  max: number;
  step: number;
  default: number;
}

/** Per-model magnetic-switch limits; anything absent falls back to KB_TRAVEL_RANGE. */
export interface MagneticSpec {
  ranges?: Partial<Record<'travel' | 'rt' | 'deadzone', TravelRangeSpec>>;
  /** the top dead zone (magnetism page 251) — the vendor marks it "only if supported" */
  deadZoneTop?: boolean;
  /**
   * The release point Driver v4's reset writes, in mm, where it is not the
   * actuation point: 2.8 on the R85 HE (measured 2026-11-27), against 2.0 =
   * the actuation on the R98 HE. Absent: the actuation default.
   */
  releaseDefault?: number;
}

export interface DeviceSpec {
  profileCount?: number;
  /**
   * The onboard profile byte counts in steps of this: a magnetic yc500 board
   * (the K85 1466) stores profile * 4 + sublayer. 1 when absent.
   */
  profileByteStride?: number;
  dpi?: {
    min: number;
    max: number;
    step: number;
    stages: number;
    sensor?: string;
    /**
     * How a Hub mouse stores its DPI stages: `paw3950` — four-byte records at
     * region-A 0x0C (the V8's); `paw3955` — six-byte records at 0x1B00.
     * Absent = `paw3950`.
     */
    codec?: 'paw3950' | 'paw3955';
    /** each DPI stage carries its own indicator colour */
    colorPerStage?: boolean;
  };
  pollRates?: number[]; // Hz
  buttons?: number;
  /** keyboard physical layout for the interactive map */
  keyMatrix?: {
    rows: number;
    cols: number;
    layout?: KeyLayoutEntry[];
    /** absent = `verified` when every key has a slot, else `none` */
    layoutStatus?: LayoutStatus;
    /** the knob's bindings, once known (recorded, or found on the board) */
    knobSlots?: KnobSlots;
    /**
     * The factory Fn layer by slot, where it is not the ROYUAN line's
     * (shared/keyboard-fn-defaults.ts): a slot left out ships with nothing
     * Shark Deck knows of.
     */
    fnFactory?: Record<number, [number, number, number, number]>;
    /** the media keys (Consumer-page usages) a key can be given; absent: all of them */
    mediaKeys?: number[];
    /** a key cannot be made to send nothing: no Disable */
    alwaysSends?: boolean;
    /** the Fn key itself takes no other function, on either layer */
    fnKeyFixed?: boolean;
  };
  /** a volume knob: its turns and press are bindings of the key matrix */
  knob?: boolean;
  /** magnetic-switch limits for this board */
  magnetic?: MagneticSpec;
  /** a keyboard that also runs on a battery over 2.4 GHz / Bluetooth (mice
   *  are wireless unless `wired`) */
  wireless?: boolean;
  /** sleep-timer choices in seconds (0 = never); absent = the vendor's mouse presets */
  sleepPresets?: number[];
  /** debounce choices in ms; absent = the generic presets */
  debouncePresets?: number[];
  /** Magnetic switch model ids this board can be told it has, in the order the
   *  picker should offer them — see shared/keyboard-switches.ts. The first is
   *  the model's stock switch, which is also what a stored 0 resolves to.
   *  Absent means the canonical six. */
  supportedSwitches?: number[];
  lighting?: { zones: string[]; perKey?: boolean };
  /** the keyboard's own effect list and colours, where not the ROYUAN line's */
  keyLight?: KeyLight;
  /** a keyboard that reports none of its settings: its menus show what was last sent */
  writeOnly?: boolean;
  /** key response as levels, 1 first, each with its delay in ms as the official
   *  software words it: on the cable, and through the receiver */
  responseLevels?: ResponseLevel[];
  /** the Fn key can hold its layer or switch it on and off (`KeyboardOptions.fnMode`) */
  fnModes?: boolean;
  screen?: { width: number; height: number; type: 'oled' | 'lcd' | 'tft' };
  sleepTimerRange?: { min: number; max: number }; // seconds
  /**
   * Lift-off-distance settings the sensor actually accepts, as {wire value, mm}.
   * The V8's PAW3950 does 0.7 / 1 / 2 mm (vendor Mouse Hub `LODOptions`), which
   * is NOT a plain 1/2 index. Absent means the model exposes no LOD control.
   */
  lodOptions?: LodOption[];
  /** key-response-time range in ms, if the mouse has the control */
  debounceRange?: { min: number; max: number };
  /** physical button index -> wire slot number (physical order != slot order
   *  on the V8). Absent means index === slot. */
  buttonSlotOrder?: number[];
  /** which BUTTON_ACTIONS_TREE keys this model offers; absent = the V8 set */
  buttonActions?: string[];
  /** true if the sensor exposes an LP/HP performance-mode select */
  sensorModes?: boolean;
  /** The receiver's light is one setting (GET 0x15 / SET 0x14, the R11
   *  ULTRA's), not the V8 dock's three LEDs (0x2D / 0x2C). */
  receiverLedMode?: boolean;
  /** DPI dynamic-sensitivity curve modes, if the model has that pane */
  dpiDynamicModes?: { value: number; label: string }[];
  /** body-light-strip zones (future mice with `mouseLighting`) */
  bodyLightZones?: string[];
  /** A mouse light with effects of its own (the X11's), each with the
   *  controls it has; absent: the V8 family's list and idle-off rows. */
  bodyLight?: { effects: BodyLightEffect[] };
  /** Deep-sleep choices in seconds (PowerSettings.deepSleepSec); absent: none. */
  deepSleepPresets?: number[];
  /**
   * Physical position of each mouse button, for numbered badges laid over
   * the device's own product photo instead of a plain numbered list — see
   * components/PersistentDeviceArt.tsx, which draws them directly on the
   * one travelling photo. Optional — a model with `buttons` set but no
   * `buttonMap` still gets the numbered-list UI, it just can't show badges
   * on the photo.
   */
  buttonMap?: ButtonMapEntry[];
  /** What this model still lacks, and what its owner can record to help
   *  (main/devices/support.ts). */
  support?: { gaps: SupportGap[]; record: RecordingPlan };
}

/** One key-response level (`DeviceSpec.responseLevels`), in milliseconds. */
export interface ResponseLevel {
  usb: string;
  radio: string;
}

/** One effect of a mouse light (`DeviceSpec.bodyLight`): its wire value, its
 *  name, and which of brightness, speed and colour it takes. */
export interface BodyLightEffect {
  value: number;
  label: string;
  labelKey: string;
  brightness?: boolean;
  speed?: boolean;
  color?: boolean;
}

/** A part of a device Shark Deck does not cover yet, as its owner is told. */
export type SupportGap =
  | 'keymap'
  | 'actuation'
  | 'lighting'
  | 'macros'
  | 'deepSleep'
  | 'buttonActions'
  | 'mediaKeys'
  | 'receiver';

/**
 * What the device report tool is asked to do (tools/SharkDeck-device-report.bat):
 * `report` the report alone (USB ids and the model question, nothing
 * recorded); `all` every recording step; `specific` a short recording of one
 * thing the owner chooses; a list: only the steps whose id starts with one of
 * these words (`deep`, `macro`…), `specific` adding that step at the end.
 */
export type RecordingPlan = 'report' | 'all' | 'specific' | string[];

/**
 * A setting a model shows that no recording of it has confirmed, by the topic
 * an owner knows it under (main/devices/recording-steps.ts `WORD_TOPIC`).
 */
export type SupportTopic =
  | 'keys'
  | 'knob'
  | 'lighting'
  | 'actuation'
  | 'keyModes'
  | 'switches'
  | 'options'
  | 'profiles'
  | 'pollRate'
  | 'macros'
  | 'dpi'
  | 'sensor'
  | 'buttons'
  | 'power'
  | 'response'
  | 'pairing'
  | 'receiverLight';

/** What a device's owner can do to help Shark Deck support it (DeviceUi.support). */
export interface SupportPlan {
  /** `none`: nothing is configured (a read-only card); `partial`: some is;
   *  `class`: a Hub mouse known by its sensor only, which a report names. */
  level: 'none' | 'partial' | 'class';
  gaps: SupportGap[];
  record: RecordingPlan;
  /** Settings it shows that no recording of this model confirmed yet: the
   *  recording asked for covers them too, so one recording completes it. */
  unconfirmed?: SupportTopic[];
}

/** One selectable lift-off distance: the byte written to the device and its mm label. */
export interface LodOption {
  /** value written on the wire (0.7 mm is wire 3 on the V8, not 0) */
  wire: number;
  /** physical distance in millimetres, for the label */
  mm: number;
}

/** One physical mouse button's position, for the graphical button picker. */
export interface ButtonMapEntry {
  /** matches the index used by readButtons()/setButtonMapping() */
  index: number;
  /** display label, e.g. "Left", "Side 1" — untranslated fallback */
  label: string;
  /** i18n key for the label, preferred over `label` when present */
  labelKey?: string;
  /** position as a percentage of the device's product photo (0-100, top-down
   *  framing — see components/PersistentDeviceArt.tsx) */
  x: number;
  y: number;
  /** true if this button cannot be reassigned (e.g. left click). Falls back
   *  to "index === 0" when absent, for a model with no explicit buttonMap. */
  locked?: boolean;
  /** The "Button" action's value this button gives from the factory (Left
   *  click `0x0100`, Forward `0x1000`…): what that action starts on here. */
  click?: number;
  /** The same for the "DPI switch" action, on a DPI + or DPI − button. */
  dpi?: number;
  /** This button isn't visible in the top-down product photo (e.g. a DPI
   *  switch on the underside) — its badge is drawn at a best-guess spot on
   *  the shell, styled dashed/dimmed rather than solid. */
  notVisibleInPhoto?: boolean;
}
