import { TRAVEL_POLL_MIN_MS } from '@shared/keyboard-travel';
import type { DeviceDescriptor, Provenance } from '@shared/types/device';
import type { BackupInfo, ScanDiagnostic } from '@shared/types/diagnostics';
import type { LiveDevice, TravelStreamResult, WriteResult } from '@shared/types/live';
import type { Capability } from '@shared/types/capability';
import {
  profileFieldsFor,
  type ProfileField,
  type ProfileKeysCopy,
  type ProfileSnapshot,
  type ProfileSnapshots,
} from '@shared/types/profiles';
import { actionOfQuad } from '@shared/key-zones';
import { getT } from '@shared/i18n';
import { getSettingsSync } from '../settings';
import { toHex } from '../hid/frame';
import {
  enumerate,
  findVendorCollection,
  HidChannel,
  lastHidError,
  configCollections,
  sameUnit,
  unitCollection,
} from '../hid/transport';
import type { HidCandidate } from '../hid/transport';
import type { DpiStage } from '@shared/types/mouse-settings';
import { COMPX_8K_DONGLE_VID, knownVendorIds, resolveDescriptor, spansEndpoints } from './registry';
import { isReadOnly, resolveIdentity } from './identity';
import { colorVariantsOf } from '@shared/device-art';
import {
  deriveLayout,
  findKnob,
  keepLayout,
  type KeptLayout,
  layoutAgreement,
  layoutHolds,
  placeKept,
} from './layout-check';
import { boardLayoutGeometry, withBoardLayout } from './catalog/keyboards';
import type { KeyLayoutEntry, KnobSlots } from '@shared/types/keys';

/** Where a board's placed layout is kept, per model (deviceState.ts). */
const BOARD_LAYOUT_STATE_KEY = 'boardLayout';
/** And its knob's slots, found with it. */
const BOARD_KNOB_STATE_KEY = 'boardKnob';

/** A kept knob, believed only in its own shape. */
function keptKnob(v: unknown): KnobSlots | null {
  if (!v || typeof v !== 'object') return null;
  const k = v as Record<string, unknown>;
  return ['left', 'right', 'press'].every((p) => Number.isInteger(k[p]))
    ? (k as unknown as KnobSlots)
    : null;
}
import type { IdentityKey } from './identity-key';
import { Emitter } from '../emitter';
import { createDriver, Driver } from './drivers';
import { BACKUP_META_BLOCKS, type BackupPolicy } from './drivers/base';
import { VirtualDriver, virtualDescriptors } from './virtual';
import { frameLog } from '../diagnostics';
import { listBackupFiles, readBackup, writeBackup } from '../store';
import { hasBackupWaiver, recordBackupWaiver } from './backupWaivers';
import { getOnboardProfileNames, renameOnboardProfile } from './profileNames';
import { getDeviceColor, setDeviceColor } from './colors';
import { ioFor } from './demoScope';
import { deviceStateFor } from './deviceState';
import { deviceUi } from './deviceUi';

interface Entry {
  descriptor: DeviceDescriptor;
  /** What a device that stopped answering was. It has to say what it is again
   *  before anything is sent to it, but its card, its menus and the records
   *  kept for its model stay its own (see `known`). */
  asleepAs?: DeviceDescriptor;
  channel: HidChannel;
  driver: Driver;
  live: LiveDevice;
  lastBatteryPoll: number;
  /** An imported layout has been held to the board's own keymap (see checkLayout). */
  layoutChecked?: boolean;
  /** Passes left to ask a mouse whether it is the model it said (see checkModel). */
  modelChecks: number;
  /** The board's key map was just reset to the factory one: place its keys
   *  afresh rather than from what was kept (see `relayout`). */
  relayout?: boolean;
  /** firmware read-back attempts so far, before falling back to slow retry */
  fwAttempts: number;
  /** last firmware attempt timestamp, once past FW_MAX_ATTEMPTS */
  lastFwAttempt: number;
  /** consecutive `ping()` failures so far — see PING_MISS_THRESHOLD */
  pingMisses: number;
  /** true once a read/write on this device has thrown what looks like an
   *  OS permission error — the common case on Linux without the SharkDeck
   *  udev rule installed (see assets/linux/60-sharkdeck.rules). The device
   *  still enumerates and resolves to a descriptor (reading the report
   *  descriptor needs no privilege), so this can only be detected here, once
   *  the driver actually tries to open and talk to it. */
  permissionError: boolean;
  /** How many times this device's channel has wedged (see HidWedgedError).
   *  Drives the reopen backoff — a wedged endpoint usually re-wedges. */
  wedges: number;
  /** Timestamp of the most recent wedge, for that backoff. */
  lastWedge: number;
  /** Last `readLiveState()` timestamp; 0 = never, which also forces the next
   *  due pass to poll (see `liveDue`). */
  lastLivePoll: number;
  /** The stage table the DPI *number* is derived from, so the live poll itself
   *  never has to re-read it. Cleared whenever it might have changed. */
  liveStages: DpiStage[] | null;
  /** What the device answered when it was identified (see `identifiedAs`). */
  identified?: IdentityKey;
}

/** What a device is: for one that stopped answering, what it was until then. */
const known = (e: Entry): DeviceDescriptor => e.asleepAs ?? e.descriptor;

/** node-hid surfaces hidapi's own text, not a typed error — "cannot open
 *  device with path …: " plus the OS's reason — so match on that: Linux says
 *  "Permission denied" (EACCES); macOS's IOKit says "(iokit/common) not
 *  permitted" or "privilege violation", or "exclusive access" when another
 *  program has seized the device. */
function looksLikePermissionError(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err ?? '');
  return /EACCES|permission|denied|insufficient|not permitted|privilege|exclusive access/i.test(
    msg,
  );
}

/** Give the firmware query a few quick tries — a device can be mid-wake on first scan. */
const FW_MAX_ATTEMPTS = 8;
/** After the quick tries are used up, keep retrying but only this often, so a
 *  permanently-null firmware is never cached for good. */
const FW_SLOW_RETRY_MS = 30_000;
/** How many passes a mouse is asked whether it is the model it said (`checkModel`). */
const MODEL_CHECKS = 5;
/**
 * Consecutive `ping()` failures required before flipping a device to
 * offline. Only matters for the V8 mouse's stricter ping() (see its
 * class doc comment) — a single missed status reply on a scan tick would
 * otherwise flicker the card offline/online, which the old "did the dongle
 * answer at all" check never did (the dongle answers near-perfectly
 * reliably; the mouse's own radio link is the noisier part now that it's
 * what's actually being checked).
 */
const PING_MISS_THRESHOLD = 4;

/**
 * Reopen backoff after a wedge, and the point at which we stop trying.
 *
 * A cap is not optional. hidapi opens with FILE_SHARE_READ|FILE_SHARE_WRITE,
 * so a reopen *succeeds* while the old IRP is still pending — and the new
 * handle talks to the same wedged endpoint and wedges again, each attempt
 * stranding another libuv threadpool slot forever. Reopening on every 2.5s
 * scan tick would burn all 8 of them in about 20 seconds, which is a worse
 * bug than the one this is fixing. The device docs are clear that only a
 * power-cycle or replug clears this firmware state; re-enumeration builds a
 * fresh entry and resets the count.
 */
const WEDGE_BACKOFF_MS = 5_000;
const WEDGE_BACKOFF_MAX_MS = 60_000;
const WEDGE_GIVE_UP = 4;

/**
 * Live-travel sample cadence, and the floor for any slower rate a consumer
 * asks for. One sample is a whole paced magnetism-page read (~140ms), so this
 * is a floor rather than a spare-time poll — see `startTravel`.
 *
 * At this rate a sample is ~27 feature writes/sec sustained, which is the
 * traffic FINDINGS-R85HE.md's "endpoint lockup" note says wedges MI_02 (and
 * only a replug clears). Fine for the seconds someone spends watching one
 * key; not fine for the minutes a full calibration pass takes, which is why
 * `startTravel` takes an `intervalMs` and the SLOWEST request wins.
 */
const TRAVEL_POLL_MS = TRAVEL_POLL_MIN_MS;

/** Consecutive failed samples before the stream gives up rather than
 *  hammering a board that has stopped answering. */
const TRAVEL_MISS_GIVE_UP = 8;

/**
 * How often to re-read the state an on-device button can change (DPI stage,
 * poll rate), while a device's config screen is the active tab.
 *
 * Effective cadence is `max(scanIntervalMs, this)` — the poll runs inside a
 * scan pass rather than on a timer of its own, so the two were halved
 * together.
 *
 * Only while it is watched: nothing polls in the background. The values exist
 * to keep an open screen honest, and idle radio traffic to a mouse that may be
 * dozing buys nothing when nobody is looking. `setLiveWatch` is what arms it.
 */
const LIVE_POLL_MS = 1_500;
/**
 * Quiet period after a write before the live poll may run again.
 *
 * Without it the poll races the user: a read that started before their write
 * lands after it and pushes the old value back into the UI they just changed.
 * Stamped by `takeTurn`, which every change to a device goes through.
 */
const LIVE_WRITE_QUIET_MS = 750;

/**
 * The stored colour pick, validated against the descriptor's current variants.
 *
 * The stored id is written per model by devices/colors.ts and survives app
 * updates, so a variant that gets renamed in the catalogue (the R85HE's
 * `black` -> `green`, whose photo was always the green board) would otherwise
 * leave the user pinned to an id nothing answers to — `resolveDeviceArt` finds
 * no entry and falls back to the generic silhouette. Falling back to the
 * catalogue default keeps a real product photo on the card, and the next
 * explicit pick overwrites the stale value on disk.
 */
function resolveColorVariant(descriptor: DeviceDescriptor, stored: string | null): string | null {
  const variants = colorVariantsOf(descriptor);
  if (stored && variants.some((v) => v.id === stored)) return stored;
  return variants[0]?.id ?? null;
}

/**
 * Is the receiver present while the device behind it is not?
 *
 * There is no separate dongle card to read this off — both endpoints of one
 * device collapse into a single entry (see `key`/`prefersEndpoint`) — so it
 * is derived: an entry that stopped enumerating is pruned, so a wireless one
 * that is there and does not answer is a receiver whose mouse has gone away.
 */
const receiverOnline = (d: LiveDevice): boolean => d.wireless && !d.online;

/**
 * What the host decides, set once with `deviceManager.configure()` before
 * `start()` — main/index.ts on the desktop, web/main.ts in the browser
 * edition. The defaults are the conservative values, so a host that forgets
 * the call ships no developer aids.
 */
export interface ManagerConfig {
  /** Demo mode may add the simulated devices. Desktop: unpackaged builds
   *  only; the browser edition: always. */
  allowSimulated: boolean;
  /** Show developer-only card notes (the "protocol inferred" hint). Desktop: unpackaged builds only. */
  showDevNotes: boolean;
  /** A `process.platform`-style OS name. Picks the advice a refused open gets. */
  os: string;
  /**
   * How a device that reports no USB serial is keyed. `'path'` keys it by its
   * endpoint (the desktop; the R85HE reports an empty serial). `'family'`
   * keys a family whose devices span two endpoints (registry.ts
   * `spansEndpoints` — the Hub mice) by that family — for WebHID, which
   * exposes no serial at all, so the V8's dongle and cable still collapse into
   * one card through the cable-preferred handover in `scan()`. Every other
   * family stays on its endpoint key.
   */
  serialless: 'path' | 'family';
  /**
   * Whether there is a USB HID bus to scan at all. False in a browser with no
   * WebHID (Firefox, Safari): every pass would fail the same way and put a
   * "cannot read the USB HID bus, restart the app" error on the welcome
   * screen, for something no restart changes. Demo devices are still added.
   */
  hid: boolean;
}

const DEFAULT_CONFIG: ManagerConfig = {
  allowSimulated: false,
  showDevNotes: false,
  os: 'unknown',
  serialless: 'path',
  hid: true,
};

function hint(
  config: ManagerConfig,
  kind: string,
  online: boolean,
  wireless: boolean,
  battery: number | null,
  provenance: Provenance,
  permissionError: boolean,
  simulated?: boolean,
): string | null {
  const settings = getSettingsSync();
  const t = getT(settings.language);
  const Kind = `${kind[0]!.toUpperCase()}${kind.slice(1)}`;
  // Takes precedence over every other hint: a simulated card must never be
  // mistaken for hardware that is actually attached.
  if (simulated) return t('hint.demo');
  if (!online && permissionError) {
    // The udev rule is the Linux answer. On macOS and Windows a refused open
    // means another program holds the device (the vendor's software, most
    // often) — the rule would be advice about nothing they have.
    return t(
      config.os === 'darwin'
        ? 'hint.offlinePermission.mac'
        : config.os === 'win32'
          ? 'hint.offlinePermission.win'
          : 'hint.offlinePermission',
    );
  }
  if (!online && (kind === 'mouse' || kind === 'keyboard')) {
    return wireless ? t('hint.offlineWireless', { kind }) : t('hint.offlineWired', { Kind });
  }
  // 0 means the low-battery warning is turned off (see set.lowBattery in
  // AppSettings).
  const threshold = settings.batteryLowThreshold;
  if (online && wireless && battery !== null && threshold > 0 && battery <= threshold) {
    return t('hint.batteryLow', { pct: battery });
  }
  // "not in the verified catalog yet — settings are best-effort" is a note
  // about how much of the protocol we have confirmed, which is developer
  // information: it names no problem the user can act on, and on a card it
  // reads as "this device is half-supported". Unpackaged builds only, matching
  // DevNote in the renderer.
  if (provenance === 'inferred' && config.showDevNotes) {
    return t('hint.inferred');
  }
  return null;
}

/** The endpoint-based device id: what a serial-less device is keyed by on the desktop. */
function pathKey(descriptor: DeviceDescriptor, path: string): string {
  return `${descriptor.vid.toString(16)}:${descriptor.pid.toString(16)}:${path}`;
}

const EMPTY_DIAGNOSTIC: ScanDiagnostic = {
  totalCollections: 0,
  vendorMatches: 0,
  resolved: 0,
  lastError: null,
  unmatched: [],
};

export class DeviceManager extends Emitter {
  private entries = new Map<string, Entry>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private config: ManagerConfig = DEFAULT_CONFIG;
  /** Set by `pause()`: no scan is scheduled, but nothing is dropped either. */
  private paused = false;
  /**
   * Presence/profile poll cadence — and the floor on everything that rides the
   * same pass, including the live DPI/poll-rate read (see LIVE_POLL_MS).
   *
   * Halved from 2500ms: a change made on the device — the DPI button, the
   * profile button, a rate switch — took up to a full scan tick plus a live
   * tick to show up, which read as sluggish. The extra cost is one `0x03` ping
   * and one `0x0E` profile read per device per tick, both single frames; the
   * expensive reads are all gated behind their own longer intervals
   * (battery 60s) or the watch flag.
   */
  private readonly scanIntervalMs = 1250;
  /**
   * The cadence while the window is hidden — in the tray, or minimized. Then
   * nothing is on screen to keep current: a pass only notices a device plugged
   * in or out and keeps the profile auto-switch reads, and 1.25 s of that (a
   * HID enumeration, a ping and a profile read per device, each pass) was CPU
   * spent for nobody. Back on screen, a pass runs at once (`setWindowVisible`).
   */
  private readonly hiddenScanIntervalMs = 5_000;
  private windowVisible = true;
  private readonly batteryIntervalMs = 60_000;
  private diagnostic: ScanDiagnostic = EMPTY_DIAGNOSTIC;
  /** Guards against a pass resurrecting entries after `stop()` clears them —
   *  now that HID I/O is async, a scan already in flight when `stop()` runs
   *  can otherwise finish and re-populate `entries` after `stop()` returns. */
  private stopped = false;
  /** True while a `scan()` pass is actually running. `nudgeScan()` sets
   *  `rescanRequested` instead of forking a second `setTimeout` chain when one
   *  is in flight — two chains would race to create/refresh the same entries
   *  and drive one `HidChannel` from two places. */
  private scanning = false;
  private rescanRequested = false;

  /** Set the host's choices — see `ManagerConfig`. Call before `start()`. */
  configure(patch: Partial<ManagerConfig>): void {
    this.config = { ...this.config, ...patch };
  }

  start(): void {
    this.stopped = false;
    this.paused = false;
    this.scheduleNextScan(0);
  }

  /**
   * Stop polling without forgetting anything — unlike `stop()`, which drops
   * every entry and with it every open device tab. The browser edition pauses
   * while its tab is hidden: Chromium throttles a hidden tab's timers to once
   * a second or slower, so polling there would only stretch each exchange out.
   * A write already in flight is not part of the scan and runs to completion.
   */
  pause(): void {
    this.paused = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /**
   * The desktop window was shown or hidden (main/index.ts): hidden, passes
   * slow to `hiddenScanIntervalMs`; shown again, one runs at once, so the
   * cards are current the moment they are seen.
   */
  setWindowVisible(visible: boolean): void {
    if (this.windowVisible === visible) return;
    this.windowVisible = visible;
    if (!visible || this.stopped || this.paused) return;
    if (this.scanning) this.rescanRequested = true;
    else if (this.timer) this.scheduleNextScan(0);
  }

  /** Undo `pause()` with an immediate pass, so the cards catch up at once. */
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    if (this.stopped) return;
    if (this.scanning) this.rescanRequested = true;
    else this.scheduleNextScan(0);
  }

  /** Self-scheduling `setTimeout` chain, not `setInterval` — the next pass is
   *  only scheduled once the previous one (including all its now-async HID
   *  reads) has actually finished, so passes can never pile up on top of each
   *  other. Two truly concurrent passes would race to create/refresh the same
   *  entries and drive the same channel from two places at once. */
  private scheduleNextScan(delayMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.scanning = true;
      void this.scan()
        // A pass that throws must not end the chain, or become an unhandled
        // rejection — the renderer turns those into an error toast, and this
        // fires every tick. `hint()` runs outside the per-entry try, so one
        // bad device can reach here.
        .catch((err) => console.error('[devices] scan pass failed:', err))
        .finally(() => {
          this.scanning = false;
          if (this.stopped || this.paused) return;
          // A nudge that arrived mid-scan runs immediately; otherwise wait out
          // the normal tick (a slower one in the tray). Either way there is
          // exactly one pending timer.
          const interval = this.windowVisible ? this.scanIntervalMs : this.hiddenScanIntervalMs;
          const next = this.rescanRequested ? 0 : interval;
          this.rescanRequested = false;
          this.scheduleNextScan(next);
        });
    }, delayMs);
  }

  /** Re-run the scan now instead of waiting out the rest of the 2.5s tick —
   *  used when a setting that changes what the scan produces (demo mode)
   *  is toggled, so the grid reacts immediately. */
  nudgeScan(): void {
    if (this.stopped || this.paused) return;
    if (this.scanning) {
      // Don't fork a second timer chain on top of the in-flight scan's own
      // `finally` reschedule — just tell that reschedule to fire at once.
      this.rescanRequested = true;
      return;
    }
    this.scheduleNextScan(0);
  }

  stop(): void {
    this.stopped = true;
    this.rescanRequested = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const id of [...this.travelRefs.keys()]) this.stopTravel(id, true, { force: true });
    for (const e of this.entries.values()) void e.channel.close();
    this.entries.clear();
  }

  list(): LiveDevice[] {
    return [...this.entries.values()].map((e) => e.live);
  }

  getDiagnostic(): ScanDiagnostic {
    return this.diagnostic;
  }

  getDriver(deviceId: string): Driver | null {
    return this.entries.get(deviceId)?.driver ?? null;
  }

  getDescriptor(deviceId: string): DeviceDescriptor | null {
    const e = this.entries.get(deviceId);
    return e ? known(e) : null;
  }

  /** Where it is plugged in, as the transport names it. */
  getPath(deviceId: string): string | null {
    return this.entries.get(deviceId)?.channel.collection.path ?? null;
  }

  /** It stopped answering: nothing is written to it until it says what it is again. */
  isAsleep(deviceId: string): boolean {
    return !!this.entries.get(deviceId)?.asleepAs;
  }

  /** Which onboard slot this device is on right now, as the manager last saw
   *  it — what a per-profile setting has to be recorded against. */
  getActiveProfile(deviceId: string): number | null {
    return this.entries.get(deviceId)?.live.activeProfile ?? null;
  }

  /**
   * The descriptor of a connected device, and whether the entries sharing its
   * per-model records are the demo ones or the real ones (devices/demoScope.ts).
   */
  private recordsOf(deviceId: string) {
    const descriptor = this.getDescriptor(deviceId);
    if (!descriptor) throw new Error(`device not connected: ${deviceId}`);
    const demo = !!descriptor.simulated;
    const sharing = (e: Entry) =>
      known(e).model === descriptor.model && !!e.descriptor.simulated === demo;
    return { model: descriptor.model, io: ioFor(demo), sharing };
  }

  /** Rename one onboard profile slot for every live entry of this device's
   *  model — see devices/profileNames.ts. A demo device renames only demo ones. */
  async setProfileName(deviceId: string, slot: number, name: string): Promise<LiveDevice[]> {
    const { model, io, sharing } = this.recordsOf(deviceId);
    const names = await renameOnboardProfile(model, slot, name, io);
    for (const e of this.entries.values()) {
      if (sharing(e)) e.live.profileNames = names;
    }
    this.emitChanged();
    return this.list();
  }

  /** Set the cosmetic colour/edition choice for every live entry of this
   *  device's model — see devices/colors.ts. A demo device recolours only demo ones. */
  async setColor(deviceId: string, variantId: string | null): Promise<LiveDevice[]> {
    const { model, io, sharing } = this.recordsOf(deviceId);
    const chosen = await setDeviceColor(model, variantId, io);
    for (const e of this.entries.values()) {
      // Clearing the stored pick falls back to the catalogue default, not to
      // null — null is the silhouette, and "no pick" is not "no photo".
      if (sharing(e)) {
        e.live.colorVariant = resolveColorVariant(known(e), chosen);
      }
    }
    this.emitChanged();
    return this.list();
  }

  /**
   * Recompute `hasBackup` from what is actually on disk.
   *
   * `ensureBackup` only ever sets the flag TRUE (and the attach path computes
   * it once), so a deleted backup would leave a card claiming a restore point
   * it no longer has until the device next re-attached.
   */
  async refreshBackupState(deviceId: string): Promise<void> {
    const e = this.entries.get(deviceId);
    if (!e) return;
    const hasBackup = e.descriptor.simulated
      ? false
      : (await listBackupFiles(known(e).model)).length > 0;
    if (hasBackup === e.live.hasBackup) return;
    e.live.hasBackup = hasBackup;
    this.emitChanged();
  }

  /**
   * The backup that must exist before any write reaches a
   * device. What it must hold is the driver's `backupPolicy()`:
   *
   *  - the newest stored backup of this model counts only if it holds every
   *    block the policy requires — an older one taken before a policy asked
   *    for them is replaced by a fresh one, once;
   *  - a fresh one counts only if it holds every required block (`full`) and
   *    at least one real setting — never its meta blocks alone. The V8's
   *    always carried `schema` and `firmware`, so it used to "succeed" with
   *    nothing read at all, against a mouse that was asleep;
   *  - a `partial` device, which cannot report some settings, also needs the
   *    user's one-time OK per model + firmware (`acknowledgeNoBackup`).
   *
   * Nothing is written to a pending or read-only device, so neither is backed
   * up: a file would be named for its family, or for another brand's device.
   *
   * A backup to take has a turn of its own (`takeTurn`), so call this before
   * the change's turn, never inside it.
   */
  async ensureBackup(deviceId: string): Promise<boolean> {
    const e = this.entries.get(deviceId);
    if (!e) return false;
    // A simulated device has nothing to back up, and the backup store is keyed
    // by model — a file written here would be reported as a backup of real
    // hardware of this model. (VirtualDriver.backup() returns no blocks, so
    // this is belt-and-braces, but it should not depend on that.)
    if (e.descriptor.simulated) return false;
    if (e.descriptor.identity === 'pending' || isReadOnly(e.descriptor)) return false;
    const policy = e.driver.backupPolicy();
    const covered = () => this.storedBackupCovers(e.descriptor.model, policy);
    // Asked again when its turn comes: a change sent just before may have been
    // the first one, and have taken it.
    const stored =
      (await covered()) ||
      (await this.takeTurn(
        deviceId,
        async () => (await covered()) || this.storeBackup(e).catch(() => null),
        { away: e.driver.backupWalksProfiles },
      ));
    if (!stored) return false;
    // A device that reports nothing at all (a write-only protocol) has no
    // backup to take. Its partial policy requires nothing, so the user's
    // one-time OK is the whole gate.
    if (stored !== true && 'missing' in stored)
      return policy.kind === 'partial' && !policy.required.length ? this.waived(e) : false;
    e.live.hasBackup = true;
    return policy.kind === 'partial' ? this.waived(e) : true;
  }

  /**
   * Read the device and keep what it said, if that makes a backup: at least one
   * real setting, and every block a full policy requires. Otherwise nothing is
   * stored and `missing` says what did not come back.
   */
  private async storeBackup(
    e: Entry,
  ): Promise<{ file: string; blocks: number } | { missing: string[] }> {
    const policy = e.driver.backupPolicy();
    const model = e.descriptor.model;
    const blocks = await e.driver.backup();
    const missing = policy.kind === 'full' ? policy.required.filter((b) => !(b in blocks)) : [];
    if (missing.length || Object.keys(blocks).every((k) => BACKUP_META_BLOCKS.has(k)))
      return { missing };
    blocks.identity = JSON.stringify({
      model,
      vid: e.descriptor.vid,
      pid: e.descriptor.pid,
      identity: e.descriptor.identity ?? 'exact',
      ...(e.descriptor.modelId !== undefined ? { modelId: e.descriptor.modelId } : {}),
    });
    if (policy.kind === 'partial') blocks.unreadable = JSON.stringify(policy.unreadable ?? []);
    const file = await writeBackup(model, e.channel.deviceKey, blocks);
    this.coveredBackups.set(model, file);
    e.live.hasBackup = true;
    this.emitChanged();
    return { file, blocks: Object.keys(blocks).length };
  }

  /**
   * "Back up now". Held to what `ensureBackup` accepts: a mouse that was asleep
   * used to leave a file with nothing in it at the top of the list.
   */
  async backupNow(deviceId: string): Promise<BackupInfo> {
    const e = this.entries.get(deviceId);
    if (!e) throw new Error(`device not connected: ${deviceId}`);
    // A simulated device has nothing to back up, and a file here would be named
    // for the *real* model — which `listBackups()` would then report as a
    // backup of actual hardware.
    if (e.descriptor.simulated) throw new Error('simulated device: nothing to back up');
    if (e.asleepAs) throw new Error('the device did not answer: wake it and try again');
    // Nothing is read from a device that has not said what it is, or that Shark
    // Deck leaves alone — a file here would be named for its family.
    if (e.descriptor.identity === 'pending' || isReadOnly(e.descriptor))
      throw new Error('this device is not configured by Shark Deck: nothing to back up');
    const stored = await this.takeTurn(deviceId, () => this.storeBackup(e), {
      away: e.driver.backupWalksProfiles,
    });
    if ('missing' in stored)
      throw new Error(
        stored.missing.length
          ? `the device did not answer for ${stored.missing.join(', ')}: wake it and try again`
          : 'the device did not answer: wake it and try again',
      );
    return { ...stored, model: e.descriptor.model, createdAt: Date.now() };
  }

  // -- one change at a time ---------------------------------------------
  /** Per device: the change under way, or the last one waiting. Settles, never fails. */
  private readonly turns = new Map<string, Promise<void>>();
  /** The same, for the ones that take the device off the profile in use. */
  private readonly aways = new Map<string, Promise<void>>();
  /** When a device's last change ended — see LIVE_WRITE_QUIET_MS. */
  private readonly changedAt = new Map<string, number>();

  /**
   * Run one change to a device once those before it are done.
   *
   * No frame says which onboard profile it is for: it is the one the device is
   * on. A backup of a Hub mouse, the profile comparison and the copies all go
   * from slot to slot, so a change sent meanwhile was written to whichever one
   * they had reached, and two of them at once stored a backup with its slots
   * mixed up. `away` marks those, and a restore: they and the reads of the
   * profile in use (`atHome`) wait for each other.
   *
   * Not to be taken inside another turn, which would wait for itself.
   */
  async takeTurn<T>(
    deviceId: string,
    run: () => Promise<T>,
    { away = false }: { away?: boolean } = {},
  ): Promise<T> {
    const before = this.turns.get(deviceId);
    const turn = (async () => {
      await before;
      if (away) await Promise.all(this.reading.get(deviceId) ?? []);
      try {
        return await run();
      } finally {
        this.changedAt.set(deviceId, Date.now());
        // It may have changed the stage table: the next live poll reads it again.
        const e = this.entries.get(deviceId);
        if (e) e.liveStages = null;
      }
    })();
    const over = turn.then(
      () => undefined,
      () => undefined,
    );
    this.turns.set(deviceId, over);
    if (away) this.aways.set(deviceId, over);
    try {
      return await turn;
    } finally {
      if (this.turns.get(deviceId) === over) this.turns.delete(deviceId);
      if (this.aways.get(deviceId) === over) this.aways.delete(deviceId);
    }
  }

  /** Per device: the reads of the profile in use under way. */
  private readonly reading = new Map<string, Set<Promise<void>>>();

  /**
   * A read of the profile in use: at once, or when the device is back on it if
   * a change has it on another.
   */
  atHome<T>(deviceId: string, read: () => T | Promise<T>): Promise<T> {
    const away = this.aways.get(deviceId);
    if (away) return away.then(() => this.atHome(deviceId, read));
    const run = new Promise<T>((done) => done(read()));
    const over = run.then(
      () => undefined,
      () => undefined,
    );
    const reads = this.reading.get(deviceId) ?? new Set();
    this.reading.set(deviceId, reads.add(over));
    void over.then(() => reads.delete(over));
    return run;
  }

  /** model -> the stored backup already found to hold what its policy requires. */
  private readonly coveredBackups = new Map<string, string>();

  /** model -> a demo board's placed layout, for the session (see placeLayout). */
  private readonly demoLayouts = new Map<string, KeptLayout>();
  /** model -> a demo board's knob, found with its layout. */
  private readonly demoKnobs = new Map<string, KnobSlots>();

  private async storedBackupCovers(model: string, policy: BackupPolicy): Promise<boolean> {
    const files = await listBackupFiles(model);
    const newest = files[0];
    if (!newest) return false;
    // A partial device's required blocks are taken when it answers; any
    // backup of it is the best there is.
    if (policy.kind === 'partial' || !policy.required.length) return true;
    if (this.coveredBackups.get(model) === newest) return true;
    const b = await readBackup(newest);
    const ok = !!b && policy.required.every((r) => r in (b.blocks ?? {}));
    if (ok) this.coveredBackups.set(model, newest);
    return ok;
  }

  /** The firmware a waiver is kept against — read once if nothing has yet. */
  private async waiverFirmware(e: Entry): Promise<string | null> {
    if (!e.live.firmware?.device) {
      const fw = await e.driver.getFirmware().catch(() => null);
      if (fw) e.live.firmware = fw;
    }
    return e.live.firmware?.device ?? null;
  }

  /**
   * Has the user OK'd writing to this partial device? Keeps
   * `live.backupWaiver` in step, which is what puts the confirmation on screen.
   */
  private async waived(e: Entry): Promise<boolean> {
    const policy = e.driver.backupPolicy();
    const ok =
      policy.kind !== 'partial' ||
      (await hasBackupWaiver(e.descriptor.model, await this.waiverFirmware(e)));
    const want = ok
      ? undefined
      : {
          unreadable: policy.unreadable ?? [],
          // a partial policy that requires nothing: the device reports nothing
          ...(policy.required.length ? {} : { writeOnly: true }),
          ...(e.descriptor.unnamed ? { unnamed: true } : {}),
        };
    if (JSON.stringify(e.live.backupWaiver) !== JSON.stringify(want)) {
      e.live.backupWaiver = want;
      this.emitChanged();
    }
    return ok;
  }

  /** The user's OK for a partial device (see `ensureBackup`), per model + firmware. */
  async acknowledgeNoBackup(deviceId: string): Promise<void> {
    const e = this.entries.get(deviceId);
    if (!e || e.descriptor.simulated) return;
    if (e.driver.backupPolicy().kind !== 'partial') return;
    await recordBackupWaiver(e.descriptor.model, await this.waiverFirmware(e));
    await this.waived(e);
  }

  /**
   * One physical device, one entry — even when it enumerates on more than one
   * endpoint.
   *
   * The V8 is `3554:F517` through its 8K dongle and `3554:F515` over USB-C,
   * with the same serial and the same onboard memory. Keying on VID/PID gave
   * it two cards, and once the cable is in the dongle stops relaying, so one
   * of those two was a dead menu that showed nothing. Keying on model+serial
   * instead collapses them: `adoptEndpoint` below then picks whichever
   * endpoint is actually carrying the traffic.
   *
   * A device with no serial (the R85HE reports an empty one) has nothing to
   * correlate on, so it keeps the path-based key and is unaffected. Two
   * physically distinct units reporting the SAME serial would merge.
   *
   * The key is taken before the device has identified, so `descriptor` is
   * always the family's provisional one (registry.ts) and `model` is the
   * family slug — which is what lets the dongle and the cable meet on one key
   * before either has said what it is. It never changes after
   * identification: the renderer's open tab is keyed on it.
   *
   * Under WebHID nothing has a serial, so the browser edition keys serial-less
   * Hub mice by family instead (`serialless: 'family'`), which merges the V8's
   * two endpoints the same way. The cost is that two Hub mice would share one
   * card there. Two units of any other kind are two cards (`scan`: one entry
   * per unit's config collection).
   */
  private key(descriptor: DeviceDescriptor, serial: string, path: string): string {
    if (serial) return `${descriptor.model}:${serial}`;
    if (this.config.serialless === 'family' && spansEndpoints(descriptor)) return descriptor.model;
    return pathKey(descriptor, path);
  }

  /**
   * Should `candidate` take over an entry currently driven by `current`?
   *
   * Cable wins. When the mouse is plugged in over USB-C it stops talking to
   * its dongle, so the wireless endpoint is the stale one no matter that it
   * still enumerates.
   */
  private static prefersEndpoint(current: DeviceDescriptor, candidate: DeviceDescriptor): boolean {
    return candidate.wired === true && current.wired !== true;
  }

  /** Point an existing entry at a different endpoint of the same device,
   *  keeping everything the UI already knows about it. */
  private async adoptEndpoint(
    entry: Entry,
    id: string,
    vc: HidCandidate,
    descriptor: DeviceDescriptor,
    events?: HidCandidate | null,
  ): Promise<void> {
    const prev = entry.live;
    const was = known(entry);
    // Another endpoint starts afresh. The same one, reopened after it stopped
    // answering, keeps its count: that is what slows the retries down and ends
    // them (`mayReopen`), until the device answers or is plugged in again.
    const same = entry.channel.collection.path === vc.path;
    if (!same) entry.wedges = 0;
    void entry.channel.close();
    entry.descriptor = descriptor;
    entry.channel = this.newChannel(id, vc, descriptor, events);
    entry.driver = createDriver({
      descriptor,
      channel: entry.channel,
      onWarning: (message) => this.emit('write:warning', { deviceId: id, message }),
      state: deviceStateFor(descriptor.model),
    });
    entry.pingMisses = 0;
    entry.permissionError = false;
    entry.layoutChecked = false;
    entry.modelChecks = MODEL_CHECKS;
    // Asleep, a device has to say what it is again before anything is written
    // to it — but its card and its menus stay the ones it had: they used to
    // turn into "Identifying…" until it woke.
    entry.asleepAs =
      same && descriptor.identity === 'pending' && was.identity !== 'pending' ? was : undefined;
    if (entry.asleepAs) return;
    // The endpoint decides connection/wireless/capabilities/ui; everything the
    // device itself told us carries across, so the card doesn't blank out.
    const fresh = await this.newLiveDevice(id, descriptor);
    entry.live = {
      ...fresh,
      online: prev.online,
      battery: prev.battery,
      charging: prev.charging,
      batteryRaw: prev.batteryRaw,
      batteryMillivolts: prev.batteryMillivolts,
      activeProfile: prev.activeProfile,
      activeDpiStage: prev.activeDpiStage,
      activeDpi: prev.activeDpi,
      pollRate: prev.pollRate,
      colorVariant: prev.colorVariant,
      profileNames: prev.profileNames,
    };
    // Firmware belongs to the endpoint, not the device — the dongle reports
    // its own version and the cable reports the mouse's. Re-read rather than
    // carry the previous one across.
    entry.live.firmware = null;
    entry.fwAttempts = 0;
    entry.lastFwAttempt = 0;
    entry.liveStages = null;
    // The OK is kept per model + firmware, and the endpoint is a new one.
    await this.askWaiverUpFront(entry);
  }

  /**
   * A device a backup cannot fully cover asks for its OK when its menus open,
   * as one identified by its answer does (`applyIdentity`). One recognised by
   * its USB id alone — a Beken mouse on its cable — asked only once its first
   * change had been refused: the X11's owner saw the menus open, then a
   * change answered by "some settings can't be backed up" (issue #2).
   */
  private async askWaiverUpFront(e: Entry): Promise<void> {
    if (e.descriptor.simulated || e.descriptor.identity === 'pending') return;
    if (isReadOnly(e.descriptor)) return;
    if (e.driver.backupPolicy().kind !== 'partial') return;
    await this.waived(e).catch(() => undefined);
  }

  /**
   * Bind a device to what it said it is (see identity.ts).
   *
   * Every device is attached `pending` (registry.ts): VID/PID names only its
   * protocol family. This runs on its first identify answer — and again after
   * an endpoint change, since the cable and the receiver each have to answer
   * for themselves. The driver is rebuilt on the SAME channel (the family's
   * transport does not change), and the live device is rebuilt for its static
   * fields with the runtime state carried across so the card does not blink.
   */
  private async applyIdentity(e: Entry, key: IdentityKey): Promise<void> {
    e.identified = key;
    const prev = e.live;
    let next = resolveIdentity({ vid: e.descriptor.vid, pid: e.descriptor.pid }, key);
    const readOnly = isReadOnly(next);
    // A read-only card keeps the endpoint's cable flag: without it the cable
    // would "win" over the card it already is on every scan, and re-identify.
    // (An identified mouse takes it from its link type instead.)
    if (readOnly && e.descriptor.wired) next = { ...next, wired: true };
    // Over a receiver: the channel already relays; the descriptor says so, and
    // what needs the cable (a factory reset) is not offered.
    if (e.descriptor.relay && !readOnly) {
      next = {
        ...next,
        relay: e.descriptor.relay,
        capabilities: next.capabilities.filter((c) => c !== 'restore'),
      };
    }
    // Identified on one collection, driven on another: the Beken receiver
    // several brands share hears its mouse say what it is on its notification
    // collection, and takes settings on another (catalog/beken-mice.ts). No
    // such collection: stay pending, and ask again on the next pass.
    if (
      !readOnly &&
      (next.usagePage !== e.descriptor.usagePage || next.usage !== e.descriptor.usage)
    ) {
      const all = await enumerate(next.vid, next.pid);
      const vc = findVendorCollection(all, next.vid, next.pid, next.usagePage, next.usage);
      if (!vc) return;
      await e.channel.close();
      e.channel = this.newChannel(prev.id, vc, next, this.eventsOf(all, next, prev.id, vc));
    } else if (!readOnly && !next.relay && next.events) {
      // Identified on the channel it was found on, which was made before its
      // model was known — and the model is what says where it announces
      // things: a magnetic board's pushed travel (2026-11-29, the R85 HE's
      // live view stayed on page reads because nobody told the channel).
      const all = await enumerate(next.vid, next.pid);
      e.channel.useEvents(this.eventsOf(all, next, prev.id, e.channel.collection));
    }
    e.descriptor = next;
    e.asleepAs = undefined;
    e.driver = createDriver({
      descriptor: next,
      channel: e.channel,
      onWarning: (message) => this.emit('write:warning', { deviceId: prev.id, message }),
      state: deviceStateFor(next.model),
    });
    const live = await this.newLiveDevice(prev.id, next);
    e.live = {
      ...live,
      online: true,
      battery: prev.battery,
      charging: prev.charging,
      batteryRaw: prev.batteryRaw,
      batteryMillivolts: prev.batteryMillivolts,
      activeProfile: prev.activeProfile,
      activeDpiStage: prev.activeDpiStage,
      activeDpi: prev.activeDpi,
      pollRate: prev.pollRate,
      firmware: prev.firmware,
      connection: prev.connection,
      wireless: readOnly ? false : live.wireless,
    };
    e.fwAttempts = 0;
    e.lastFwAttempt = 0;
    e.liveStages = null;
    e.layoutChecked = false;
    e.modelChecks = MODEL_CHECKS;
    // A read-only device keeps its card and nothing else: release the handle
    // so its own software can have it. `scan()` never reopens it while the
    // device stays attached, so it is asked what it is once per plug-in.
    if (readOnly) await e.channel.close();
    // A device a backup cannot fully cover asks for its OK up front, so the
    // question comes when its menus open rather than as a refused write.
    else if (!next.simulated && e.driver.backupPolicy().kind === 'partial') await this.waived(e);
  }

  /**
   * Some models give another's identify answer, and only their settings tell
   * them apart (`Driver.trueIdentity`): the card, the menus and the driver
   * become the right one's. A device that does not answer is asked again on
   * the next passes, then left as what it said until it is plugged in again.
   */
  private async checkModel(e: Entry): Promise<void> {
    const key = await e.driver.trueIdentity();
    if (key) return this.applyIdentity(e, key);
    e.modelChecks = key === null ? 0 : e.modelChecks - 1;
  }

  /**
   * Hold a layout imported as `certain` to the board's own keymap, once per
   * attach (devices/layout-check.ts). Every per-key write is addressed by the
   * layout's slots, and one model id can ship on more than one PCB: a board
   * that does not bear its layout out keeps whole-board settings only — the
   * same menus as a board with no layout at all, gated by `layoutStatus`.
   * A hand-verified layout (the R85HE's) is not re-checked.
   */
  private async checkLayout(e: Entry): Promise<void> {
    const d = e.descriptor;
    const km = d.spec.keyMatrix;
    const geometry = boardLayoutGeometry(d);
    if (geometry) return this.placeLayout(e, geometry);
    if (
      d.simulated ||
      d.kind !== 'keyboard' ||
      km?.layoutStatus !== 'certain' ||
      !km.layout ||
      e.driver.reportsKeyMap === false
    ) {
      e.layoutChecked = true;
      return;
    }
    const base = await e.driver.readKeyBindings('base');
    if (!base) return; // asked again on a later pass
    e.layoutChecked = true;
    const a = layoutAgreement(km.layout, base);
    if (layoutHolds(a)) return;
    this.layoutNote(
      e,
      `layout check: ${a.agree} of ${a.checked} keys agree with the imported layout — per-key settings off for this board`,
    );
    this.rebuild(e, { ...d, spec: { ...d.spec, keyMatrix: { ...km, layoutStatus: 'none' } } });
  }

  /**
   * A board with a drawing but no slot map (most of the line): each key placed
   * on the slot the board's own key map says types it (layout-check.ts
   * `deriveLayout`), then every per-key menu its row has. Placed once and
   * kept per model, so a key the owner remaps afterwards stays where it is
   * drawn; placed again only after a factory reset (`relayout`), the one time
   * the board's map is sure to be the factory one. A demo board keeps its
   * placing in memory: nothing of demo mode reaches the store.
   */
  private async placeLayout(e: Entry, geometry: KeyLayoutEntry[]): Promise<void> {
    const d = e.descriptor;
    const fresh = !!e.relayout;
    if (d.spec.keyMatrix?.layoutStatus === 'board' && !fresh) {
      e.layoutChecked = true;
      return;
    }
    const kept = d.simulated ? this.demoLayouts : null;
    const state = d.simulated ? null : deviceStateFor(d.model);
    const stored = fresh
      ? null
      : kept
        ? kept.get(d.model)
        : await state!.get(BOARD_LAYOUT_STATE_KEY);
    let layout = placeKept(geometry, stored);
    // Its knob, found once beside its keys and kept with them.
    let knob = layout
      ? keptKnob(
          fresh
            ? null
            : kept
              ? this.demoKnobs.get(d.model)
              : await state!.get(BOARD_KNOB_STATE_KEY),
        )
      : null;
    if (!layout) {
      const base = await e.driver.readKeyBindings('base');
      if (!base) return; // asked again on a later pass
      layout = deriveLayout(geometry, base);
      if (!layout) {
        e.layoutChecked = true;
        e.relayout = false;
        this.layoutNote(
          e,
          `layout: the board's key map does not match its drawing (${geometry.length} keys) — per-key settings off for this board`,
        );
        return;
      }
      knob = d.spec.knob ? findKnob(base, layout) : null;
      if (kept) {
        kept.set(d.model, keepLayout(layout));
        if (knob) this.demoKnobs.set(d.model, knob);
      } else {
        await state!.set(BOARD_LAYOUT_STATE_KEY, keepLayout(layout));
        if (knob) await state!.set(BOARD_KNOB_STATE_KEY, knob);
      }
      this.layoutNote(
        e,
        `layout: ${layout.length} of ${geometry.length} keys placed from the board's own key map`,
      );
    }
    e.layoutChecked = true;
    e.relayout = false;
    this.rebuild(e, withBoardLayout(d, layout, knob));
  }

  /** Place a board's keys afresh on the next pass: its key map was just reset. */
  relayout(id: string): void {
    const e = this.entries.get(id);
    if (!e || !boardLayoutGeometry(e.descriptor)) return;
    e.relayout = true;
    e.layoutChecked = false;
  }

  private layoutNote(e: Entry, note: string): void {
    frameLog.push({ deviceId: e.live.id, dir: 'rx', hex: '', note });
  }

  /** Swap an attached device's descriptor, and with it the driver and the menus it draws. */
  private rebuild(e: Entry, next: DeviceDescriptor): void {
    const onWarning = (message: string) =>
      this.emit('write:warning', { deviceId: e.live.id, message });
    e.descriptor = next;
    e.driver = next.simulated
      ? new VirtualDriver({ descriptor: next, channel: e.channel, onWarning })
      : createDriver({
          descriptor: next,
          channel: e.channel,
          onWarning,
          state: deviceStateFor(next.model),
        });
    e.live = { ...e.live, capabilities: next.capabilities, ui: deviceUi(next) };
  }

  /** The renderer-facing snapshot for a freshly-attached device. Shared by the
   *  real scan path and demo mode so the two cannot drift. */
  private async newLiveDevice(id: string, descriptor: DeviceDescriptor): Promise<LiveDevice> {
    return {
      id,
      model: descriptor.model,
      displayName: descriptor.displayName,
      kind: descriptor.kind,
      vid: descriptor.vid,
      pid: descriptor.pid,
      // `descriptor.wired` wins over both derivations. The V8 uses the SAME
      // vendor id for its dongle and its USB-C endpoint, so the VID/PID pair
      // cannot tell them apart — without this a cabled mouse showed up as a
      // 2.4 GHz device with a battery pill it has no battery for.
      connection:
        descriptor.connection ??
        (descriptor.wired
          ? 'usb'
          : descriptor.vid === COMPX_8K_DONGLE_VID || descriptor.relay
            ? '2.4g'
            : 'usb'),
      // A read-only card reads nothing, battery included: no pill to show.
      wireless:
        descriptor.wired || isReadOnly(descriptor)
          ? false
          : descriptor.kind === 'mouse' ||
            descriptor.vid === COMPX_8K_DONGLE_VID ||
            !!descriptor.relay ||
            // a keyboard known to have a battery, on whichever end it is
            (descriptor.connection !== undefined && !!descriptor.spec.wireless),
      online: false,
      // Set on the first refresh, once a liveness probe has actually run.
      receiverOnline: false,
      battery: null,
      charging: false,
      batteryRaw: null,
      batteryMillivolts: null,
      activeProfile: null,
      activeDpiStage: null,
      activeDpi: null,
      pollRate: null,
      // A demo device reads demo mode's own records (devices/demoScope.ts).
      profileNames: await getOnboardProfileNames(descriptor.model, ioFor(descriptor.simulated)),
      firmware: null,
      capabilities: descriptor.capabilities,
      provenance: descriptor.provenance,
      art: descriptor.art,
      // Any model with catalogue art falls back to its first colour variant, so
      // a device shows its real product photo from the moment it attaches
      // instead of the generic silhouette (resolveDeviceArt needs a variant id
      // to find one, and every current descriptor leaves the legacy single-image
      // `art` field null). The user's own pick, once made, always wins.
      colorVariant: resolveColorVariant(
        descriptor,
        await getDeviceColor(descriptor.model, ioFor(descriptor.simulated)),
      ),
      hint: null,
      hasBackup: descriptor.simulated
        ? false
        : (await listBackupFiles(descriptor.model)).length > 0,
      ui: deviceUi(descriptor),
      // Only on a demo device, so a real one's snapshot is unchanged.
      ...(descriptor.simulated ? { simulated: true } : {}),
    };
  }

  private newChannel(
    id: string,
    vc: HidCandidate,
    descriptor: DeviceDescriptor,
    events?: HidCandidate | null,
  ): HidChannel {
    return new HidChannel(
      vc,
      (dir, _deviceKey, hex, note) => frameLog.push({ deviceId: id, dir, hex, note }),
      descriptor.transport,
      descriptor.checksum,
      {
        onWedged: (reason) => this.onChannelWedged(id, reason),
        // Feature-report boards are the ones that lock up under a burst; 30ms
        // matches the drivers' own `settleMs`. The output-report path is
        // natively bounded and stays unpaced.
        requestPaceMs: descriptor.transport === 'feature-report' ? 30 : 0,
        // A receiver carries the device's packets; the channel runs its
        // handshake around every one (hid/transport.ts).
        ...(descriptor.relay ? { relay: descriptor.relay } : {}),
        // Where the device announces things unasked (a Beken mouse).
        ...(events ? { events } : {}),
      },
    );
  }

  /**
   * A device's announcement collection (`DeviceDescriptor.events`), among those
   * enumerated. None there goes in the device's log with the collections that
   * are, so a report shows it: the X8 PRO's cable listened nowhere, silently,
   * through three versions (its owner's log, 2026-11-25).
   */
  private eventsOf(
    all: HidCandidate[],
    d: DeviceDescriptor,
    id: string,
    vc: HidCandidate,
  ): HidCandidate | null {
    if (!d.events) return null;
    const { usagePage, usage } = d.events;
    // This unit's own, never another board's on the same VID/PID.
    const { found, ambiguous } = unitCollection(all, vc, usagePage, usage);
    if (!found) {
      const hex4 = (n: number | undefined) => (n ?? 0).toString(16).padStart(4, '0');
      const has = sameUnit(all, vc)
        .map((x) => `${hex4(x.usagePage)}:${hex4(x.usage)}`)
        .join(', ');
      frameLog.push({
        deviceId: id,
        dir: 'rx',
        hex: '',
        note: ambiguous
          ? `announcements: ${hex4(usagePage)}:${hex4(usage)} on more than one ${vc.product || 'unit'} with no serial — not used, as there is no telling whose`
          : `announcements: no ${hex4(usagePage)}:${hex4(usage)} collection (it has ${has || 'none'})`,
      });
    }
    return found;
  }

  /**
   * A channel blew a native-call deadline: the handle is dead and the device
   * has stopped answering. Take the card offline **now** rather than after
   * PING_MISS_THRESHOLD more ticks — that threshold exists to absorb a single
   * dropped reply, and this is not a dropped reply. Waiting four more 2.5s
   * ticks is exactly the spinning-UI symptom being fixed.
   */
  private onChannelWedged(deviceId: string, reason: string): void {
    const e = this.entries.get(deviceId);
    if (!e) return;
    e.wedges++;
    e.lastWedge = Date.now();
    e.pingMisses = PING_MISS_THRESHOLD;
    e.live.online = false;
    e.live.receiverOnline = receiverOnline(e.live);
    this.stopTravel(deviceId, false, { force: true });
    e.live.hint = hint(
      this.config,
      e.live.kind,
      false,
      e.live.wireless,
      e.live.battery,
      e.live.provenance,
      e.permissionError,
      e.descriptor.simulated,
    );
    this.emit('write:warning', {
      deviceId,
      message: `${e.live.displayName} stopped responding and had to be disconnected (${reason}). Unplug and replug it if it does not come back.`,
    });
    this.emitChanged();
  }

  /**
   * Whether `scan()` may rebuild a disposed channel yet. An ordinary
   * `close()` (the offline-handle release in `refreshEntry`) reopens at once;
   * a wedge backs off exponentially and eventually gives up. See
   * WEDGE_BACKOFF_MS.
   */
  private mayReopen(e: Entry): boolean {
    // The count is cleared two ways, both of which correspond to the device
    // actually recovering: `refreshEntry` zeroes it the moment a ping answers,
    // and a physical replug drops the device out of enumeration, so the prune
    // sweep at the end of `scan()` deletes the entry entirely and the replugged
    // board gets a fresh one. Since the firmware notes say only a power-cycle
    // clears this state, giving up until one of those happens is the honest
    // behaviour rather than a retry loop stranding a handle per attempt.
    if (e.wedges === 0) return true;
    if (e.wedges >= WEDGE_GIVE_UP) return false;
    const wait = Math.min(WEDGE_BACKOFF_MS * 2 ** (e.wedges - 1), WEDGE_BACKOFF_MAX_MS);
    return Date.now() - e.lastWedge >= wait;
  }

  private async scan(): Promise<void> {
    const seen = new Set<string>();
    let changed = false;

    // One native enumeration per pass; filter to the Attack Shark VIDs here.
    const vendorIds = new Set(knownVendorIds());
    const allCollections = this.config.hid ? await enumerate() : [];
    if (this.stopped) return;
    const vendorCollections = allCollections.filter((c) => vendorIds.has(c.vendorId));

    const diag: ScanDiagnostic = {
      totalCollections: allCollections.length,
      vendorMatches: vendorCollections.length,
      resolved: 0,
      lastError: this.config.hid ? lastHidError() : null,
      unmatched: [],
    };
    const flagged = new Set<number>(); // vid<<16|pid already recorded in `unmatched`

    for (const cand of vendorCollections) {
      const descriptor = resolveDescriptor(cand.vendorId, cand.productId);
      const dedupe = (cand.vendorId << 16) | cand.productId;
      if (!descriptor) {
        if (!flagged.has(dedupe)) {
          flagged.add(dedupe);
          diag.unmatched.push({
            vid: cand.vendorId,
            pid: cand.productId,
            product: cand.product,
            reason: 'unknown-model',
          });
        }
        continue;
      }
      // One entry per unit, each on its own config collection: two boards of
      // one USB id (an R85 HE beside an R98 HE: 3151:5029 both) are two cards.
      // It used to be the first collection for every candidate, so the second
      // board never got one. A unit is handled on its own collection; with a
      // single unit, any of its collections leads to it, as before.
      const units = configCollections(
        allCollections,
        descriptor.vid,
        descriptor.pid,
        descriptor.usagePage,
        descriptor.usage,
      );
      const vc = units.length === 1 ? units[0]! : (units.find((u) => u.path === cand.path) ?? null);
      if (!units.length) {
        if (!flagged.has(dedupe)) {
          flagged.add(dedupe);
          diag.unmatched.push({
            vid: cand.vendorId,
            pid: cand.productId,
            product: cand.product,
            reason: 'no-vendor-collection',
          });
        }
        continue;
      }
      // Another collection of one of several units: that unit is handled on its own.
      if (!vc) continue;

      const id = this.key(descriptor, vc.serialNumber ?? '', vc.path);
      const existing = this.entries.get(id);
      const before = existing && JSON.stringify(existing.live);
      // Both endpoints of one device resolve to the same id, so the usual
      // "already handled this pass" skip would drop the second one before it
      // ever got a chance to take over. Let a PREFERRED endpoint through.
      if (
        seen.has(id) &&
        !(existing && DeviceManager.prefersEndpoint(existing.descriptor, descriptor))
      )
        continue;
      seen.add(id);
      diag.resolved++;

      // A disposed channel can never be used again (see `HidChannel.close`),
      // so an entry holding one needs a fresh channel + driver built against
      // the collection we just enumerated. This is how a device that stopped
      // answering — and had its handle released by `refreshEntry` — comes back
      // without the entry (and its card) ever disappearing.
      //
      // Not for a read-only card: its handle was released on purpose and it
      // has nothing more to say until it is unplugged (which prunes it).
      if (
        existing?.channel.isDisposed() &&
        !isReadOnly(existing.descriptor) &&
        this.mayReopen(existing)
      ) {
        // Rebuild against the collection we just enumerated — which may be a
        // DIFFERENT endpoint than the one that died (unplug the cable and the
        // dongle is what is left), so adopt its descriptor too rather than
        // driving a USB-C descriptor over a 2.4 GHz channel.
        await this.adoptEndpoint(
          existing,
          id,
          vc,
          descriptor,
          this.eventsOf(allCollections, descriptor, id, vc),
        );
      } else if (existing && DeviceManager.prefersEndpoint(existing.descriptor, descriptor)) {
        // Both endpoints of one device are enumerated this pass; the cable
        // takes over from the dongle.
        await this.adoptEndpoint(
          existing,
          id,
          vc,
          descriptor,
          this.eventsOf(allCollections, descriptor, id, vc),
        );
      } else if (!existing) {
        const channel = this.newChannel(
          id,
          vc,
          descriptor,
          this.eventsOf(allCollections, descriptor, id, vc),
        );
        const driver = createDriver({
          descriptor,
          channel,
          onWarning: (message) => this.emit('write:warning', { deviceId: id, message }),
          state: deviceStateFor(descriptor.model),
        });
        const live = await this.newLiveDevice(id, descriptor);
        this.entries.set(id, {
          descriptor,
          channel,
          driver,
          live,
          lastBatteryPoll: 0,
          lastLivePoll: 0,
          liveStages: null,
          fwAttempts: 0,
          modelChecks: MODEL_CHECKS,
          lastFwAttempt: 0,
          pingMisses: 0,
          permissionError: false,
          wedges: 0,
          lastWedge: 0,
        });
        await this.askWaiverUpFront(this.entries.get(id)!);
      }

      const entry = this.entries.get(id)!;
      await this.refreshEntry(entry);
      // What the card says, over the whole pass: a sleeping device's handle is
      // reopened on every one, which on its own is nothing to announce.
      if (JSON.stringify(entry.live) !== before) changed = true;
    }

    // On the desktop, demo mode's Settings row only renders in an unpackaged
    // build (see AppSettings.tsx) — but the *setting* persists in the shared
    // userData config, so a flag left on during development would otherwise
    // follow the user into a packaged build, where there is no longer any row
    // to turn it back off. Gate on what the host allows (the desktop: its
    // build; the browser edition: always) so the setting really is inert where
    // it is not offered.
    if (this.config.allowSimulated && getSettingsSync().demoMode && !this.stopped) {
      if (await this.scanVirtual(seen)) changed = true;
    }

    // Prune vanished devices.
    //
    // Order and awaiting both matter. `stopTravel` must NOT try to notify a
    // device that is already gone: that queues a write on the channel, which
    // used to run after `close()` and re-open the HID handle — and since the
    // entry is deleted immediately below, nothing could ever close it again.
    // A leaked handle blocks the next `HIDAsync.open()` on the same path on
    // Windows, so a replugged keyboard was never re-detected until restart.
    // `close()` is bounded by its own timeout, so awaiting it cannot stall the
    // scan chain.
    for (const [id, e] of this.entries) {
      if (!seen.has(id)) {
        this.stopTravel(id, false, { force: true });
        await e.channel.close();
        this.entries.delete(id);
        changed = true;
      }
    }

    if (JSON.stringify(this.diagnostic) !== JSON.stringify(diag)) {
      this.diagnostic = diag;
      this.emit('scan:diagnostic', diag);
    }
    if (changed) this.emitChanged();
  }

  /**
   * Demo mode: one simulated device per supported shape, so the grid and
   * every config tab are reachable with no hardware attached (see
   * devices/virtual.ts).
   *
   * Deliberately part of the normal scan pass rather than a side channel:
   * adding each id to `seen` is the whole lifecycle. When the setting goes
   * false this is skipped, the ids are absent from `seen`, and the prune sweep
   * below removes the entries and emits `devices:changed` — no teardown code
   * of its own, and the renderer closes the orphaned tabs itself.
   */
  private async scanVirtual(seen: Set<string>): Promise<boolean> {
    let changed = false;
    for (const descriptor of virtualDescriptors()) {
      // No serial: simulated devices are per-descriptor on purpose — developer
      // mode exists to put every supported *shape* on screen at once, including
      // both endpoints of a device that real hardware would merge into one.
      // So always the endpoint key, whatever `serialless` says.
      const id = pathKey(descriptor, `sim-${descriptor.model}`);
      if (seen.has(id)) continue;
      seen.add(id);

      if (!this.entries.has(id)) {
        // A real channel over a candidate that is never opened: HidChannel
        // connects lazily on its first I/O, and VirtualDriver overrides every
        // method that would reach it, so no HID handle is ever created. Using
        // the real class keeps `Entry` (and stop()/prune, which call close())
        // unchanged — close() on an unopened channel is a no-op.
        const channel = new HidChannel(
          {
            path: `virtual:${descriptor.model}`,
            vendorId: descriptor.vid,
            productId: descriptor.pid,
            interface: -1,
            serialNumber: `sim-${descriptor.model}`,
          },
          (dir, _deviceKey, hex, note) => frameLog.push({ deviceId: id, dir, hex, note }),
          descriptor.transport,
          descriptor.checksum,
        );
        // Not createDriver(): the descriptor keeps its real driver key so the
        // rest of the app (MACRO_LIMITS, capability gating) behaves normally,
        // but instantiating that real driver would drive a live protocol at a
        // dead channel.
        const driver = new VirtualDriver({
          descriptor,
          channel,
          onWarning: (message) => this.emit('write:warning', { deviceId: id, message }),
        });
        this.entries.set(id, {
          descriptor,
          channel,
          driver,
          live: await this.newLiveDevice(id, descriptor),
          lastBatteryPoll: 0,
          lastLivePoll: 0,
          liveStages: null,
          fwAttempts: 0,
          modelChecks: MODEL_CHECKS,
          lastFwAttempt: 0,
          pingMisses: 0,
          permissionError: false,
          wedges: 0,
          lastWedge: 0,
        });
        changed = true;
      }

      if (await this.refreshEntry(this.entries.get(id)!)) changed = true;
    }
    return changed;
  }

  private async refreshEntry(e: Entry): Promise<boolean> {
    // Deep snapshot: a shallow `{ ...e.live }` shares nested objects
    // (`profileNames`, `firmware`, …) with the live copy, so an in-place
    // nested mutation would be invisible to the JSON diff at the end.
    const prev = JSON.stringify(e.live);
    if (isReadOnly(e.descriptor)) {
      // Nothing to read or write: the card stays as identified.
      e.live.online = true;
      return JSON.stringify(e.live) !== prev;
    }
    if (e.descriptor.identity === 'pending') {
      // Nothing but identify until the device says what it is — the
      // families' other opcodes are not safe to send blind (drivers/identify.ts).
      try {
        const key = await e.driver.identify();
        if (key) {
          e.pingMisses = 0;
          e.wedges = 0;
          e.permissionError = false;
          await this.applyIdentity(e, key);
        } else {
          e.pingMisses++;
          e.live.online = e.pingMisses < PING_MISS_THRESHOLD && e.live.online;
        }
      } catch (err) {
        e.pingMisses++;
        if (looksLikePermissionError(err)) e.permissionError = true;
      }
      if (e.descriptor.identity === 'pending' || isReadOnly(e.descriptor)) {
        e.live.hint = isReadOnly(e.descriptor)
          ? null
          : hint(
              this.config,
              e.live.kind,
              e.live.online,
              e.live.wireless,
              e.live.battery,
              e.live.provenance,
              e.permissionError,
              e.descriptor.simulated,
            );
        return JSON.stringify(e.live) !== prev;
      }
    }
    try {
      // `ping()` is a driver-chosen liveness probe (defaults to a profile
      // read, but the V8 mouse overrides it — see CompxMouse8K.ping — because
      // its profile GET is documented best-effort). Gating battery/firmware
      // polling on the profile read meant one flaky probe silenced both.
      const pinged = (await e.driver.ping()) || e.descriptor.kind === 'dongle';
      if (pinged) {
        e.pingMisses = 0;
        // Answering again means whatever wedged it is gone — usually a
        // replug, which is the only thing the firmware notes say clears it.
        e.wedges = 0;
        e.permissionError = false;
        e.live.online = true;
      } else {
        e.pingMisses++;
        // A miss doesn't immediately flip the card offline — require
        // PING_MISS_THRESHOLD in a row first, so a single dropped scan tick
        // doesn't flicker it. (Quick to recover, slower to declare down.)
        if (e.pingMisses >= PING_MISS_THRESHOLD) e.live.online = false;
      }
      const online = e.live.online;
      if (online) {
        const read = await e.driver.getActiveProfile();
        // Not while something is being changed: a backup or a comparison walks
        // through the slots, and the one it is passing is not the one in use.
        const profile = this.turns.has(e.live.id) ? null : read;
        // A profile switch replaces the whole per-profile block, so whatever
        // the live poll last derived is stale: drop the cached stage table and
        // make the poll below run in this same pass rather than up to
        // LIVE_POLL_MS later.
        if (profile !== null && profile !== e.live.activeProfile) {
          e.lastLivePoll = 0;
          e.liveStages = null;
          e.live.activeDpi = null;
        }
        e.live.activeProfile = profile ?? e.live.activeProfile;
        if (e.modelChecks > 0) await this.checkModel(e);
        if (!e.layoutChecked) await this.checkLayout(e);
      }

      const now = Date.now();
      if (this.liveDue(e, now)) await this.pollLiveState(e, now);
      if (online && now - e.lastBatteryPoll > this.batteryIntervalMs) {
        const bat = await e.driver.getBattery();
        e.live.battery = bat.level;
        e.live.charging = bat.charging;
        e.live.batteryRaw = bat.raw ?? null;
        e.live.batteryMillivolts = bat.millivolts ?? null;
        e.lastBatteryPoll = now;
        if (bat.level !== null)
          this.emit('device:battery', {
            id: e.live.id,
            battery: bat.level,
            charging: bat.charging,
          });
      }
      // getFirmware() returns an object even on total failure, so keep
      // retrying while the device version is still unknown, instead of
      // caching the first miss forever. Quick tries every scan tick while
      // under FW_MAX_ATTEMPTS (a device can be mid-wake on first scan), then
      // back off to one attempt per FW_SLOW_RETRY_MS so a persistently-null
      // firmware doesn't get queried every 2.5s indefinitely.
      const fwUnknown = !e.live.firmware || e.live.firmware.device === null;
      const fwDue = e.fwAttempts < FW_MAX_ATTEMPTS || now - e.lastFwAttempt > FW_SLOW_RETRY_MS;
      if (online && fwUnknown && fwDue) {
        if (e.fwAttempts < FW_MAX_ATTEMPTS) e.fwAttempts++;
        e.lastFwAttempt = now;
        const fw = await e.driver.getFirmware();
        if (fw && (fw.device !== null || fw.receiver !== null)) {
          e.live.firmware = fw;
        }
        // A keyboard is "wireless" only once it has answered GET_RF_VERSION,
        // unless its descriptor says how it is connected.
        if (e.descriptor.kind === 'keyboard' && fw && e.descriptor.connection === undefined) {
          e.live.wireless = (fw.receiverRaw ?? 0) > 0;
          e.live.connection = e.live.wireless ? '2.4g' : 'usb';
        }
      }
    } catch (err) {
      // Same debounce as a failed ping (above) — a thrown read (e.g. the HID
      // handle briefly unavailable while a receiver re-enumerates) used to
      // flip the card offline on the very first miss, bypassing
      // PING_MISS_THRESHOLD entirely.
      e.pingMisses++;
      if (looksLikePermissionError(err)) e.permissionError = true;
      if (e.pingMisses >= PING_MISS_THRESHOLD) e.live.online = false;
    }
    // Defence in depth for the leaked-handle failure the prune sweep
    // describes: release the OS handle as soon as a device stops answering,
    // instead of waiting for it to drop out of enumeration entirely. The entry
    // stays (so the card stays, shown offline); the channel is disposed, and
    // `scan()` gives the entry a fresh one on the next pass.
    if (!e.live.online && !e.descriptor.simulated && e.channel.isOpen()) {
      this.stopTravel(e.live.id, false, { force: true });
      await e.channel.close();
    }
    e.live.receiverOnline = receiverOnline(e.live);
    e.live.hint = hint(
      this.config,
      e.live.kind,
      e.live.online,
      e.live.wireless,
      e.live.battery,
      e.live.provenance,
      e.permissionError,
      e.descriptor.simulated,
    );

    return prev !== JSON.stringify(e.live);
  }

  // -- live device-state poll -------------------------------------------
  /**
   * Devices whose config screen is open. Only these are polled — see
   * LIVE_POLL_MS.
   */
  private liveWatch = new Set<string>();

  setLiveWatch(deviceId: string, on: boolean): void {
    if (on) this.liveWatch.add(deviceId);
    else this.liveWatch.delete(deviceId);
  }

  /**
   * The page is gone — reloaded, closed, let go from the tray, crashed — and
   * none of its own clean-up ran: what it had running on the devices stops
   * here. Left alone, a board went on being polled, or learning how deep its
   * keys go from ordinary typing, with nothing on screen to show or end it.
   */
  pageGone(): void {
    this.liveWatch.clear();
    for (const id of [...this.travelRefs.keys()]) this.stopTravel(id, true, { force: true });
    for (const e of this.entries.values()) void e.driver.endCalibration();
  }

  private liveDue(e: Entry, now: number): boolean {
    if (!e.live.online) return false;
    // A single missed ping already means the device is answering badly; adding
    // reads on top of that is how a struggling channel gets pushed into a wedge.
    if (e.pingMisses > 0 || e.wedges > 0) return false;
    if (!this.liveWatch.has(e.live.id)) return false;
    // The travel stream drives the same serialized channel on its own 150ms
    // timer; two cadences contending would only slow both down.
    if (this.travelTimers.has(e.live.id)) return false;
    if (this.turns.has(e.live.id)) return false;
    if (now - (this.changedAt.get(e.live.id) ?? 0) < LIVE_WRITE_QUIET_MS) return false;
    return now - e.lastLivePoll >= LIVE_POLL_MS;
  }

  /**
   * One cheap probe (see `Driver.readLiveState`), plus a stage-table read only
   * when the table itself might have changed — so the steady-state cost of
   * tracking DPI and poll rate is a single 17-byte request per tick.
   *
   * Runs inside `refreshEntry`, not on its own timer: the scan chain already
   * guarantees passes cannot overlap, so this needs no busy-guard of its own
   * and inherits the online/wedge/permission handling around it.
   */
  private async pollLiveState(e: Entry, now: number): Promise<void> {
    e.lastLivePoll = now;
    // Null: a driver with no such probe, which answers without asking the
    // device, or a mouse that is asleep. Asked again either way. The first null
    // used to end it, so a mouse asleep when its screen was first opened was
    // not followed again until it was plugged back in.
    const s = await e.driver.readLiveState();
    if (!s) return;
    e.live.activeDpiStage = s.activeDpiStage ?? e.live.activeDpiStage;
    e.live.pollRate = s.pollRate ?? e.live.pollRate;
    if (s.dpiStageCount !== null && (!e.liveStages || e.liveStages.length !== s.dpiStageCount)) {
      e.liveStages = await e.driver.readDpiStages();
    }
    const i = e.live.activeDpiStage;
    e.live.activeDpi = (i !== null ? e.liveStages?.[i]?.dpi : undefined) ?? null;
  }

  // -- live per-key travel stream ---------------------------------------
  private travelTimers = new Map<string, NodeJS.Timeout>();
  /**
   * How many consumers currently want this device's stream.
   *
   * The Actuation tab's own live view and the calibration overlay both drive
   * the same stream, and `stopTravel` used to tear the shared timer down
   * unconditionally — so whichever unmounted first killed the other's feed.
   * Opening calibration with a key selected is exactly that case.
   */
  private travelRefs = new Map<string, number>();
  /** The cadence each open request asked for; the SLOWEST one wins — see
   *  travelRate(). */
  private travelRates = new Map<string, number[]>();
  /** Consecutive failed reads, per device — see TRAVEL_MISS_GIVE_UP. */
  private travelMisses = new Map<string, number>();
  /** A start still waiting on the board's answer, per device. */
  private travelStarts = new Map<string, Promise<TravelStreamResult>>();

  /**
   * Open (or join) a device's live travel stream. Resolves with the board's
   * own answer.
   *
   * It used to answer `{ ok: true }` without waiting for one: the arm command
   * was fire-and-forget, so a device with no stream at all — or one that
   * refused it — looked exactly like a running stream with nobody pressing a
   * key, and the Test view's "no live travel stream" could never show. Now the
   * sampling starts only once the board has said yes, and a caller that joins
   * while the answer is on its way is given that same answer.
   *
   * A refusal still leaves this caller's vote counted, as a stream that ran
   * would: every consumer withdraws with `stopTravel` whatever the answer
   * was, and the bookkeeping stays balanced without special cases.
   */
  async startTravel(deviceId: string, intervalMs?: number): Promise<TravelStreamResult> {
    const e = this.entries.get(deviceId);
    if (!e) return { ok: false, error: 'device not connected' };
    // Not "unsupported": an offline board may well have the stream.
    if (!e.live.online) return { ok: false, error: 'device offline' };

    const rate = Math.max(TRAVEL_POLL_MS, intervalMs ?? TRAVEL_POLL_MS);
    const rates = this.travelRates.get(deviceId) ?? [];
    const wasSlowest = rates.length ? Math.max(...rates) : 0;
    rates.push(rate);
    this.travelRates.set(deviceId, rates);
    this.travelRefs.set(deviceId, (this.travelRefs.get(deviceId) ?? 0) + 1);

    // Being armed: the answer on its way is this caller's too. (The timer it
    // arms reads the cadence per tick, so this vote counts from the start.)
    const pending = this.travelStarts.get(deviceId);
    if (pending) return pending;
    // Already running. Re-arm only if this request actually changes the
    // effective cadence.
    if (this.travelTimers.has(deviceId)) {
      if (rate > wasSlowest) this.restartTravelTimer(deviceId);
      return { ok: true };
    }
    // Arm the firmware's reporting, then sample on a cadence.
    //
    // One `readTravel()` is now a whole magnetism-page read (4 write/read
    // pairs spaced by the driver's 30ms settle, ~140ms), not a single cheap
    // input-report poll — so this is one sample per tick, not a burst of four.
    // At TRAVEL_POLL_MS that is ~27 feature writes/sec, well under the rate
    // FINDINGS-R85HE.md's "Note — endpoint lockup" says wedges the MI_02
    // endpoint, and in line with what the vendor itself does while watching
    // travel during calibration.
    const start: Promise<TravelStreamResult> = e.driver
      .startTravelStream()
      .catch((err: unknown) => ({ ok: false, error: String(err) }))
      .then((r) => {
        // Superseded: stopped while the board was answering (every consumer
        // left, or the device went away), and maybe restarted since — the
        // stream is no longer this start's to arm.
        if (this.travelStarts.get(deviceId) !== start) return r;
        this.travelStarts.delete(deviceId);
        if (r.ok) {
          this.travelMisses.set(deviceId, 0);
          this.armTravelTimer(deviceId);
        }
        return r;
      });
    this.travelStarts.set(deviceId, start);
    return start;
  }

  /**
   * Effective cadence: the SLOWEST any current consumer asked for.
   *
   * Deliberately the slowest, not the fastest. A consumer asking for a slower
   * rate is asking to take load off a wedge-prone endpoint; honouring a
   * faster request from someone else would defeat exactly that. The live
   * readout is a visual guide, so running it at the calibration overlay's
   * cadence while calibration is open costs nothing that matters.
   */
  private travelRate(deviceId: string): number {
    // A board pushing its travel sends nothing per sample, so there is no
    // load for a slower request to take off it: it is sampled at its own rate.
    const pushed = this.entries.get(deviceId)?.driver.travelCadenceMs();
    if (pushed) return pushed;
    const rates = this.travelRates.get(deviceId);
    return rates?.length ? Math.max(...rates) : TRAVEL_POLL_MS;
  }

  private restartTravelTimer(deviceId: string): void {
    const timer = this.travelTimers.get(deviceId);
    if (timer) clearTimeout(timer);
    this.travelTimers.delete(deviceId);
    this.armTravelTimer(deviceId);
  }

  /**
   * A failed read emits an INCOMPLETE sample rather than nothing. Emitting
   * nothing left the renderer showing the last frame indefinitely with no way
   * to tell a stalled stream from a still board.
   */
  private armTravelTimer(deviceId: string): void {
    const e = this.entries.get(deviceId);
    if (!e) return;
    const miss = () => {
      const misses = (this.travelMisses.get(deviceId) ?? 0) + 1;
      this.travelMisses.set(deviceId, misses);
      this.emit('device:travel', { id: deviceId, raw: '', keys: [], complete: false });
      if (misses >= TRAVEL_MISS_GIVE_UP) this.abandonTravel(deviceId);
    };
    /**
     * Chained, not `setInterval`.
     *
     * A sample is a four-chunk paced page read that costs ~130 ms against a
     * 150 ms cadence, so it only has to run slightly long to still be in
     * flight when the next tick arrives — and the busy guard then DROPPED that
     * tick, turning one slow sample into a 300 ms gap. Measuring each sample
     * and waiting only the remainder keeps the stream at the board's own
     * maximum rate instead of halving it whenever it hesitates.
     */
    const tick = () => {
      const started = Date.now();
      void (async () => {
        try {
          const sample = await e.driver.readTravel();
          if (sample) {
            this.travelMisses.set(deviceId, 0);
            this.emit('device:travel', {
              id: deviceId,
              raw: toHex(sample.raw),
              keys: sample.keys,
              complete: sample.complete,
            });
          } else {
            miss();
          }
        } catch {
          miss();
        } finally {
          // Re-arm only if this loop is still the live one: `stopTravel` (and
          // a re-arm at a new cadence) clears the handle, and a sample already
          // in flight when that happens must not resurrect the timer.
          if (this.travelTimers.get(deviceId) === handle) {
            const wait = Math.max(0, this.travelRate(deviceId) - (Date.now() - started));
            handle = setTimeout(tick, wait);
            this.travelTimers.set(deviceId, handle);
          }
        }
      })();
    };
    let handle: NodeJS.Timeout = setTimeout(tick, this.travelRate(deviceId));
    this.travelTimers.set(deviceId, handle);
  }

  /**
   * The board stopped answering travel reads: stop sampling it, and say so.
   *
   * This used to be a silent force-stop. Every consumer was left "running" on
   * a stream that had ended, which on screen looks exactly like a board
   * nobody is pressing — and since the force-stop also dropped their votes,
   * one consumer starting again could then be torn down by another's late
   * stop. So the votes are KEPT: each consumer hears `ended`, and withdraws
   * (or starts again) through the usual calls. The firmware's report is
   * switched off when the last of them withdraws, as for any stream.
   */
  private abandonTravel(deviceId: string): void {
    const timer = this.travelTimers.get(deviceId);
    if (timer) clearTimeout(timer);
    this.travelTimers.delete(deviceId);
    this.travelMisses.delete(deviceId);
    this.emit('device:travel', { id: deviceId, raw: '', keys: [], complete: false, ended: true });
  }

  /**
   * @param notifyDevice send the firmware's disable command. Skipped by the
   *   prune sweep: the device is already gone, and queueing a write on a
   *   channel that is being closed is what used to re-open its HID handle
   *   after `close()` (see the prune loop in `scan()`).
   */
  stopTravel(
    deviceId: string,
    notifyDevice = true,
    opts: { force?: boolean; intervalMs?: number } = {},
  ): void {
    const had = this.travelRefs.get(deviceId) ?? 0;
    // Nothing open: a force-stop (the device went away, or wedged) has already
    // torn it down, and this is a consumer withdrawing after the fact. There
    // is nothing to stop — and nothing to send to a device that may be gone.
    if (!opts.force && had <= 0) return;
    const refs = had - 1;
    if (!opts.force && refs > 0) {
      // Another consumer still wants it. Withdraw THIS consumer's own cadence
      // vote — identified by the interval it opened with, since the IPC
      // surface carries no per-consumer handle — and re-arm at whatever the
      // rest asked for. Withdrawing an arbitrary vote instead would leave the
      // calibration overlay's slow rate in force after it had closed, or
      // strip it while it was still open.
      this.travelRefs.set(deviceId, refs);
      const rates = this.travelRates.get(deviceId) ?? [];
      const rate = Math.max(TRAVEL_POLL_MS, opts.intervalMs ?? TRAVEL_POLL_MS);
      const at = rates.indexOf(rate);
      // An unrecognised rate means a caller that opened before this
      // bookkeeping existed; drop the slowest so the stream can only ever get
      // faster, never stuck slow.
      rates.splice(at >= 0 ? at : rates.indexOf(Math.max(...rates)), 1);
      this.travelRates.set(deviceId, rates);
      this.restartTravelTimer(deviceId);
      return;
    }
    const timer = this.travelTimers.get(deviceId);
    if (timer) clearTimeout(timer);
    this.travelTimers.delete(deviceId);
    this.travelRefs.delete(deviceId);
    this.travelRates.delete(deviceId);
    this.travelMisses.delete(deviceId);
    // A start still on its way must not arm a timer once it lands.
    this.travelStarts.delete(deviceId);
    // Torn down under consumers that still wanted it (offline, wedged, gone):
    // they hear it ended rather than watching a stream that went quiet.
    if (opts.force && had > 0) {
      this.emit('device:travel', { id: deviceId, raw: '', keys: [], complete: false, ended: true });
    }
    if (notifyDevice) void this.entries.get(deviceId)?.driver.stopTravelStream();
  }

  /**
   * What the device answered when it was identified: its model id, or a Hub
   * mouse's vendor, model and link. Handed to the device report tool, whose
   * Linux and macOS version reads only what the system knows and cannot ask
   * (main/reportTool.ts `answerArgs`). Null for a device whose USB ids are
   * its identity, or that has not answered.
   */
  identifiedAs(deviceId: string): IdentityKey | null {
    return this.entries.get(deviceId)?.identified ?? null;
  }

  /**
   * Adopt a profile the app itself just selected, without waiting for a ping.
   *
   * `activeProfile` was only ever discovered by the ~2.5s ping poll, so an
   * in-menu switch had to announce itself: the switcher dropped the read cache
   * and bumped the config epoch by hand, every pane remounted and re-read —
   * and then the poll found the change too, and did the whole thing a second
   * time. Two remounts and two multi-page reads for one switch, which is the
   * reported "reading device appears, vanishes, comes back, vanishes".
   *
   * Telling the manager makes the device's own state the single announcement,
   * so the in-menu switch and the physical profile button arrive by exactly
   * one path and the renderer reacts to them identically.
   */
  noteActiveProfile(deviceId: string, slot: number): void {
    const e = this.entries.get(deviceId);
    if (!e || e.live.activeProfile === slot) return;
    e.live.activeProfile = slot;
    // A switch replaces the whole per-profile block, so whatever the live poll
    // last derived is stale — same reset the poll does when it spots one.
    e.lastLivePoll = 0;
    e.liveStages = null;
    e.live.activeDpi = null;
    this.emitChanged();
  }

  /**
   * Read every onboard slot, one at a time, and put the device back.
   *
   * The device only ever exposes the slot it is ON — not one read in the whole
   * protocol takes a profile argument — so the only way to see slot 3 while
   * you are on slot 1 is to go there. That makes this expensive and visible:
   * the board really does switch four times, its lighting changes as it goes,
   * and on a keyboard the magnetism pages alone are a multi-page sweep per
   * slot. It is on-demand for that reason and never part of a prefetch.
   *
   * Deliberately silent: `noteActiveProfile` is NOT called for the slots
   * passed through. It emits `devices:changed`, which makes DeviceConfig drop
   * the device cache and bump `configEpoch` — so announcing each hop would
   * remount every pane and kick off a cold re-read four times over, in the
   * middle of the sweep those reads are competing with. The sweep ends on the
   * slot it started from, so there is nothing to announce.
   *
   * The profile hops are writes, so this takes a backup first for the same
   * reason `guardedWrite` does. It cannot go through `guardedWrite` itself:
   * that is for methods returning a `WriteResult`, and this returns data.
   */
  async snapshotProfiles(deviceId: string): Promise<ProfileSnapshots> {
    const e = this.entries.get(deviceId);
    if (!e) throw new Error('No such device');
    if (!e.descriptor.simulated && !(await this.ensureBackup(deviceId))) {
      throw new Error('Refusing to switch profiles: could not take a backup of the device first.');
    }
    return this.takeTurn(deviceId, () => this.sweepProfiles(deviceId, e), { away: true });
  }

  private async sweepProfiles(deviceId: string, e: Entry): Promise<ProfileSnapshots> {
    const caps = e.descriptor.capabilities;
    const has = (c: Capability) => caps.includes(c);
    const d = e.driver;

    // Field -> how to read it, gated on capability so a mouse is not asked
    // for key bindings. Order is display order in the compare table.
    const readers: Array<[ProfileField, boolean, () => Promise<unknown>]> = [
      ['pollRate', has('pollRate'), () => d.readPollRate()],
      ['debounce', has('debounce') || has('mouseDebounce'), () => d.readDebounce()],
      ['power', has('sleepTimer'), () => d.readPower()],
      ['sensor', has('sensorTuning'), () => d.readSensor()],
      ['dpiStages', has('dpi'), () => d.readDpiStages()],
      ['buttons', has('buttonRemap'), () => d.readButtons()],
      ['lighting', has('perKeyLighting') || has('mouseLighting'), () => d.readLighting()],
      ['sideLighting', has('sideLighting'), () => d.readSideLighting()],
      ['perKeyLighting', has('perKeyLighting'), () => d.readPerKeyLighting()],
      ['keyRemapBase', has('keyRemap'), () => d.readKeyBindings('base')],
      ['keyRemapFn', has('fnLayer'), () => d.readKeyBindings('fn')],
      ['magnetic', has('magneticSwitches'), () => d.readMagnetic()],
      ['switchTypes', has('replaceableSwitches'), () => d.readSwitchTypes()],
    ];
    // Only what the slot actually carries: on a keyboard that is actuation
    // alone, so the other reads would compare one register against itself.
    const scoped = profileFieldsFor(e.descriptor.kind);
    const active = readers.filter(([f, on]) => on && scoped.includes(f));
    const fields = active.map(([f]) => f);

    // Ask the DEVICE which slot it is on, not the manager's cached view of it.
    // The cache is only as fresh as the last poll or the last write that went
    // through `noteActiveProfile`, and restoring to a stale value would leave
    // the board on a profile nobody selected — the one outcome this sweep must
    // not have. Falls back to the cache if the device declines to answer.
    const started =
      (await e.driver.getActiveProfile().catch(() => null)) ?? e.live.activeProfile ?? 1;
    const count = e.descriptor.spec?.profileCount ?? 4;
    const slots: ProfileSnapshot[] = [];

    try {
      for (let slot = 1; slot <= count; slot++) {
        this.emit('profiles:progress', { deviceId, slot, total: count });
        const snap: ProfileSnapshot = { slot, values: {} };
        try {
          if (!(await d.goToProfile(slot))) throw new Error(`could not select profile ${slot}`);
          for (const [field, , read] of active) {
            // One bad read must not lose the other twelve, or the three slots
            // already swept. A field that throws reads as "not available on
            // this slot" in the table, which is what it is.
            snap.values[field] = await read().catch(() => null);
          }
        } catch (err) {
          snap.error = String((err as Error)?.message ?? err);
        }
        slots.push(snap);
      }
    } finally {
      await this.entries.get(deviceId)?.driver.returnToProfile(started);
    }
    return { slots, restoredTo: started, fields };
  }

  /**
   * Copy some or all of one slot onto another.
   *
   * Same switch-read-switch-write shape as the sweep above, and the same
   * silence about the hops. `fields` omitted means every field this device
   * reports. Runs in its caller's turn (`takeTurn`), as the per-key copy does.
   */
  async copyProfile(
    deviceId: string,
    from: number,
    to: number,
    fields?: ProfileField[],
  ): Promise<WriteResult> {
    const e = this.entries.get(deviceId);
    if (!e) return { ok: false, verified: 'unverified', error: 'No such device' };
    if (from === to)
      return {
        ok: false,
        verified: 'unverified',
        error: 'Source and destination are the same profile',
      };

    const d = e.driver;
    // The device's own answer, for the same reason as the sweep above.
    const started = (await d.getActiveProfile().catch(() => null)) ?? e.live.activeProfile ?? 1;
    // Never "copies" a field the slot does not carry (see profileFieldsFor):
    // on a keyboard that would rewrite a shared register with its own value.
    const scoped = profileFieldsFor(e.descriptor.kind);
    const want = new Set((fields ?? scoped).filter((f) => scoped.includes(f)));
    const written: ProfileField[] = [];
    const skipped: ProfileField[] = [];

    try {
      if (!(await d.goToProfile(from)))
        return {
          ok: false,
          verified: 'unverified',
          error: `could not select profile ${from}`,
        };

      // Read everything wanted BEFORE switching: after the hop the source is
      // no longer reachable, and a half-read copy would write some fields from
      // the source and leave the rest at the destination's own values.
      const copiers: Array<[ProfileField, () => Promise<(() => Promise<WriteResult>) | null>]> = [
        ['pollRate', async () => valueWriter(await d.readPollRate(), (v) => d.setPollRate(v))],
        ['debounce', async () => valueWriter(await d.readDebounce(), (v) => d.setDebounce(v))],
        ['power', async () => valueWriter(await d.readPower(), (v) => d.setPower(v))],
        ['sensor', async () => valueWriter(await d.readSensor(), (v) => d.setSensor(v))],
        [
          'sideLighting',
          async () => valueWriter(await d.readSideLighting(), (v) => d.setSideLighting(v)),
        ],
        [
          'keyRemapBase',
          async () => {
            // The slot's own base layer (the key matrix names its profile):
            // every key the destination binds otherwise, quad for quad.
            const src = await d.readKeyBindings('base');
            if (!src) return null;
            return async () => {
              const dst = (await d.readKeyBindings('base')) ?? {};
              const results: WriteResult[] = [];
              for (const [slotStr, b] of Object.entries(src)) {
                const slot = Number(slotStr);
                const raw = b.raw;
                if (!raw || b.locked) continue;
                if (dst[slot]?.raw?.every((x, i) => x === raw[i])) continue;
                const quad = raw.map((x) => (x & 0xff).toString(16).padStart(2, '0')).join('');
                results.push(await d.setKeyRemap('base', slot, quad));
              }
              const failed = results.find((r) => !r.ok);
              return failed ?? { ok: true, verified: 'unverified' };
            };
          },
        ],
        [
          'magnetic',
          async () => {
            // Everything of Mod-tap and DKS that lives in the slot travels with
            // the keys: mode, hold time, DKS point and zone flags are magnetism
            // pages. Their key bindings (the hold key, the DKS actions) are
            // kept per profile from what Shark Deck wrote (`setKeyZoneBindings`
            // has no read-back), so a copy INTO another slot leaves them
            // alone (`keepZoneBindings`): it has no record of that slot's.
            const keys = await d.readMagnetic();
            return keys.length
              ? () => d.setMagneticKeys(keys, undefined, { keepZoneBindings: to !== started })
              : null;
          },
        ],
        [
          'lighting',
          async () => {
            const all = await d.readLighting();
            return all.length ? () => d.setLighting(all[0]!) : null;
          },
        ],
        [
          'perKeyLighting',
          async () => {
            const colors = await d.readPerKeyLighting();
            return colors?.length ? () => d.setPerKeyLighting(colors) : null;
          },
        ],
      ];

      const pending: Array<[ProfileField, () => Promise<WriteResult>]> = [];
      for (const [field, prepare] of copiers) {
        if (!want.has(field)) continue;
        const write = await prepare().catch(() => null);
        if (write) pending.push([field, write]);
        else skipped.push(field);
      }
      // Fields with no single-shot writer. Named rather than silently dropped
      // so the UI can say which ones it did not move.
      for (const f of want) {
        if (!copiers.some(([c]) => c === f) && !skipped.includes(f)) skipped.push(f);
      }
      if (!pending.length) {
        return {
          ok: false,
          verified: 'unverified',
          error: 'Nothing on this device can be copied between profiles',
        };
      }

      if (!(await d.goToProfile(to)))
        return {
          ok: false,
          verified: 'unverified',
          error: `could not select profile ${to}`,
        };

      for (const [field, write] of pending) {
        const r = await write().catch(
          (err) => ({ ok: false, verified: 'unverified', error: String(err) }) as WriteResult,
        );
        if (r.ok) written.push(field);
        else skipped.push(field);
      }
    } finally {
      await this.entries.get(deviceId)?.driver.returnToProfile(started);
    }

    if (!written.length)
      return { ok: false, verified: 'unverified', error: 'No setting could be copied' };
    return {
      ok: true,
      verified: 'unverified',
      note: skipped.length
        ? `copied ${written.length}; ${skipped.length} not copied (${skipped.join(', ')})`
        : `copied ${written.length}`,
    };
  }

  /**
   * Some keys of one slot onto another — the profile comparator's per-key
   * copy: each key's actuation settings, its base-layer binding, and the
   * actions of its Mod-tap or DKS zones.
   *
   * No magnetism GET or SET carries a profile byte, so a slot the board is not
   * on can only be written by going there: the same silent hop as
   * `copyProfile` (no `noteActiveProfile`, for the same reason), and the board
   * always ends on the slot it started on. The key matrix does name its
   * profile, so once there, every binding written is that slot's own.
   *
   * The source values come from the caller's sweep rather than a fresh read —
   * that read is a full multi-page sweep, and the comparator re-reads after
   * every copy anyway — and the caller sends a Snap Tap pair whole, from both
   * profiles (`planKeyCopy`). What only this side knows is checked here: a
   * Mod-tap or DKS key's other actions sit in zones no read returns, so Shark
   * Deck has them only from having written them (`readKeyZoneBindings`). A key
   * whose source actions it never wrote is refused, by name, rather than
   * copied without them — on the destination it would hold or step through
   * the destination's own leftovers.
   *
   * In the vendor's order: the zones, then the pages (a key leaving Mod-tap
   * gets its own binding back there, on this slot), then the bindings.
   */
  async copyProfileKeys(
    deviceId: string,
    from: number,
    to: number,
    copy: ProfileKeysCopy,
  ): Promise<WriteResult> {
    const e = this.entries.get(deviceId);
    if (!e) return { ok: false, verified: 'unverified', error: 'No such device' };
    if (from === to)
      return {
        ok: false,
        verified: 'unverified',
        error: 'Source and destination are the same profile',
      };
    const d = e.driver;
    const layout = e.descriptor.spec?.keyMatrix?.layout ?? [];
    const slotOf = (k: { row: number; col: number }) =>
      layout.find((x) => x.row === k.row && x.col === k.col)?.slot;
    const zoned = copy.magnetic.filter((k) => k.mode === 'mt' || k.mode === 'dks');
    const srcZones = zoned.length
      ? ((await d.readKeyZoneBindings(from).catch(() => null)) ?? {})
      : {};
    const unknown = zoned.filter((k) => {
      const slot = slotOf(k);
      return slot === undefined || !srcZones[slot];
    });
    if (unknown.length) {
      const names = unknown.map((k) => layout.find((x) => x.row === k.row && x.col === k.col));
      return {
        ok: false,
        verified: 'unverified',
        error: `${names.map((x, i) => x?.label ?? `${unknown[i]!.row},${unknown[i]!.col}`).join(', ')}: its Mod-tap or DKS actions on profile ${from} were set outside Shark Deck, and the keyboard cannot be asked for them, so it is not copied`,
      };
    }

    // The device's own answer, for the same reason as the sweep above.
    const started = (await d.getActiveProfile().catch(() => null)) ?? e.live.activeProfile ?? 1;
    const hop = to !== started;
    try {
      if (hop && !(await d.goToProfile(to)))
        return {
          ok: false,
          verified: 'unverified',
          error: `could not select profile ${to}`,
        };
      const results: WriteResult[] = [];
      /** Slots whose zones already carry the key's own binding (a Mod-tap tap). */
      const bound = new Set<number>();
      for (const k of zoned) {
        const slot = slotOf(k)!;
        results.push(await d.setKeyZoneBindings(slot, [...srcZones[slot]!]));
        if (k.mode === 'mt') bound.add(slot);
      }
      if (copy.magnetic.length) results.push(await d.setMagneticKeys(copy.magnetic, copy.previous));
      for (const b of copy.bindings) {
        if (bound.has(b.slot)) continue;
        results.push(await d.setKeyRemap('base', b.slot, actionOfQuad(b.raw)));
      }
      return results.find((r) => !r.ok) ?? { ok: true, verified: 'unverified' };
    } finally {
      if (hop) await this.entries.get(deviceId)?.driver.returnToProfile(started);
    }
  }

  private emitChanged(): void {
    this.emit('devices:changed', this.list());
  }
}

/**
 * A writer for a value that may not have been readable.
 *
 * Every simple field copies the same way — read it on the source slot, and if
 * something came back, hand out a closure that writes it on the destination.
 * `null` means "the source had nothing to give", which the caller reports as
 * not-copied rather than writing a default over the destination.
 */
function valueWriter<T>(
  value: T | null | undefined,
  write: (v: T) => Promise<WriteResult>,
): (() => Promise<WriteResult>) | null {
  return value === null || value === undefined ? null : () => write(value);
}

export const deviceManager = new DeviceManager();
