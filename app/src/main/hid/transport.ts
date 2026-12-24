/**
 * The HID channel: enumeration, feature/output report exchange, echo
 * rejection and the native-call wedge deadline.
 *
 * Provenance of the behaviours encoded here, which are about the *transport*
 * rather than any wire format:
 *
 *  - `verified-capture` on Windows. The echo filter (`isEcho`) and the
 *    command-byte filter in `request()` both exist because the Windows HID
 *    stack hands back our own SET buffer when the firmware has not populated
 *    a reply -- observed directly on hardware, and the cause of the `v0.00`
 *    firmware readout before they were added.
 *  - `inferred` everywhere else. Whether Linux hidraw or macOS IOHIDManager
 *    echo or broadcast the same way is unconfirmed (see
 *    docs/platform-support.md). If a report is rejected or misread ONLY on
 *    macOS or Linux, suspect these filters before the wire protocol.
 */
import HID from 'node-hid';
import type { ChecksumScheme } from '@shared/types/device';
import { buildFrame, toHex } from './frame';
import { compxFeaCkIndex, verifyChecksum } from './checksum';

export interface HidCandidate {
  path: string;
  vendorId: number;
  productId: number;
  usagePage?: number;
  usage?: number;
  serialNumber?: string;
  interface: number;
  release?: number;
  product?: string;
  manufacturer?: string;
}

export interface FrameLogger {
  (dir: 'tx' | 'rx', deviceKey: string, hex: string, note?: string): void;
}

/**
 * In feature-report mode Windows hands back the report we just SET when the
 * firmware has not populated the buffer (a wrong checksum, a sleeping device, or
 * a command with no reply). Such an "answer" has the right command byte but is
 * byte-for-byte our own zero-padded query — accepting it is what produced the
 * `v0.00` firmware readout. Only the version GETs (no SET counterpart to mirror)
 * opt into this check; commands whose zero payload is a valid value must not.
 */
function isEcho(reply: Uint8Array, query: Uint8Array): boolean {
  if (reply.length !== query.length) return false;
  for (let i = 0; i < reply.length; i++) {
    if (reply[i] !== query[i]) return false;
  }
  return true;
}

/**
 * `compx-fea` reply-checksum enforcement — OFF, and it must stay off.
 *
 * The firmware does not compute a checksum over its replies. Byte 8 of a reply
 * is simply whatever our query left in the buffer (our query's own checksum),
 * unless the reply's data runs past byte 8, in which case it is data.
 * `verifyChecksum` recomputes `0xFF - Σ reply[1..7]`, which coincides with our
 * query's checksum only when reply bytes 2..7 are all zero. So enforcement
 * passes for trivial replies and rejects exactly the informative ones.
 *
 * Measured on an R85HE (fw v5.11):
 *   GET_PROFILE  `00 84 00 00 00 00 00 00 7b`  -> expects 7b, gets 7b  (passes)
 *   GET_USB_VER  `00 8f 33 0c 00 00 00 00 11`  -> expects 31, gets 11  (REJECTED)
 *
 * That rejection made `getFirmware()` return null forever, which in turn pinned
 * `CompxHeKeyboard.travelMultiplier()` at its 10 fallback instead of 200 — so
 * every magnetic travel value was off by 20x in both directions (a 2.0 mm
 * actuation read back as 40 mm, and written as 0.1 mm).
 *
 * `shark-sum` (V8 mouse) is a real trailing checksum and is always enforced.
 */
const ENFORCE_COMPX_FEA_REPLY_CHECKSUM = false;

let lastEnumerateError: string | null = null;

/** The last error thrown by `HID.devicesAsync()`, or null if the last call was clean. */
export function lastHidError(): string | null {
  return lastEnumerateError;
}

/**
 * Enumerate every HID collection for a VID/PID. We match the vendor config
 * collection by usage page + usage (from the report descriptor), never by the
 * `colNN` index or instance suffix in the path — those change with USB port.
 * This rule is carried over verbatim from the proven Python switcher that
 * came before this app (its `find_device`).
 *
 * node-hid v3 `HID.devicesAsync()` accepts *either* no arguments *or* both a
 * vendor and product id — passing a lone vid (or `vid, undefined`) throws
 * "unexpected number of arguments". So we always call it with none and filter
 * here; that keeps every caller safe regardless of how it invokes us.
 *
 * Async (runs on the libuv threadpool, not the main event loop) — see
 * `HidChannel` below for why every HID call in this module is async now: the
 * previous synchronous API blocked the whole main process for the duration of
 * every read/write, which is what froze frameless-window dragging.
 */
export async function enumerate(vid?: number, pid?: number): Promise<HidCandidate[]> {
  try {
    const all = (await HID.devicesAsync())
      .filter(
        (d) =>
          (vid === undefined || d.vendorId === vid) && (pid === undefined || d.productId === pid),
      )
      .map((d) => ({
        path: d.path ?? '',
        vendorId: d.vendorId,
        productId: d.productId,
        // node-hid leaves a usage page or usage of 0 out (seen on Windows). The
        // Beken mice announce on 000A:0000 and take settings on 000B:0000, so
        // matching "usage 0" never found their announcements beside the
        // settings (the X8 PRO's cable: no battery, no stage, its owner's log
        // of 2026-11-25). Every candidate carries both, 0 when left out.
        usagePage: d.usagePage ?? 0,
        usage: d.usage ?? 0,
        serialNumber: d.serialNumber,
        interface: d.interface ?? -1,
        release: d.release,
        product: d.product,
        manufacturer: d.manufacturer,
      }));
    lastEnumerateError = null;
    return all;
  } catch (err) {
    lastEnumerateError = String((err as Error)?.message ?? err);
    console.error('[hid] enumerate failed:', lastEnumerateError);
    return [];
  }
}

/**
 * Picks the vendor config collection for one device out of an already-fetched
 * candidate list (from `enumerate()`) — the caller passes the *whole* list it
 * fetched for this scan pass, rather than this function re-enumerating the
 * entire bus again per device. `manager.scan()` used to call this once per
 * resolved descriptor, each call doing its own full `enumerate()` — an N+1
 * that multiplied `HID.devicesAsync()`'s SetupAPI walk by the device count on
 * every ~2.5s scan tick.
 */
export function findVendorCollection(
  all: HidCandidate[],
  vid: number,
  pid: number,
  usagePage: number,
  usage: number,
): HidCandidate | null {
  return configCollections(all, vid, pid, usagePage, usage)[0] ?? null;
}

/**
 * Every unit's vendor config collection for a VID/PID: one per physical
 * device, since each has exactly one — two R85 HE-class boards on one PC are
 * two of them, at two paths. The exact usagePage + usage matches, else the
 * usagePage matches (as `findVendorCollection` falls back).
 */
export function configCollections(
  all: HidCandidate[],
  vid: number,
  pid: number,
  usagePage: number,
  usage: number,
): HidCandidate[] {
  const candidates = all.filter((c) => c.vendorId === vid && c.productId === pid && !!c.path);
  const exact = candidates.filter((c) => c.usagePage === usagePage && c.usage === usage);
  return exact.length ? exact : candidates.filter((c) => c.usagePage === usagePage);
}

/**
 * Another collection of the SAME unit as `vc` (its settings collection) —
 * where it announces things, say. ~100 boards share 3151:5029, and the first
 * match among all of them could be another board's: an R85 HE beside an R98
 * HE listened for its pushed travel on the R98 HE's (2026-11-29). Matched by
 * serial where the unit has one; else by product name, and only when one unit
 * answers to it — two identical boards with no serial cannot be told apart,
 * and a wrong pairing is worse than none (`ambiguous`).
 */
export function unitCollection(
  all: HidCandidate[],
  vc: HidCandidate,
  usagePage: number,
  usage: number,
): { found: HidCandidate | null; ambiguous: boolean } {
  const same = sameUnit(all, vc).filter((x) => x.usagePage === usagePage && x.usage === usage);
  return same.length === 1
    ? { found: same[0]!, ambiguous: false }
    : { found: null, ambiguous: same.length > 1 };
}

/** The collections enumerated beside `vc` that look like the same unit's (see unitCollection). */
export function sameUnit(all: HidCandidate[], vc: HidCandidate): HidCandidate[] {
  return all.filter(
    (x) =>
      x.vendorId === vc.vendorId &&
      x.productId === vc.productId &&
      !!x.path &&
      (vc.serialNumber
        ? x.serialNumber === vc.serialNumber
        : (x.product ?? '') === (vc.product ?? '')),
  );
}

/**
 * How long `HidChannel.close()` waits for node-hid's own close before giving
 * up on it. A `close()` against a device that has already been yanked can sit
 * there; the caller (the manager's prune sweep) must not stall on it.
 */
const CLOSE_TIMEOUT_MS = 750;

/**
 * Thrown when a native HID call blows its deadline — the channel is dead from
 * that moment on (see `poison()`), so this is the ONE error the read helpers
 * are allowed to let escape instead of folding into their usual `null`.
 */
export class HidWedgedError extends Error {
  constructor(op: string, ms: number, key: string) {
    super(`HID ${op} on ${key} did not return within ${ms}ms — channel wedged`);
    this.name = 'HidWedgedError';
  }
}

/**
 * Deadline for a single native call.
 *
 * Why this exists at all: hidapi's Windows backend has **no timeout** on the
 * feature-report path. `hid_get_feature_report` issues
 * `DeviceIoControl(IOCTL_HID_GET_FEATURE, …)` and then
 * `GetOverlappedResult(…, TRUE)` — an unbounded wait with no timeout
 * parameter to pass down — and `hid_send_feature_report` is a synchronous
 * `HidD_SetFeature`, which is the call the R85HE notes blame for the 0x79
 * "semaphore timeout" lockup. Only `hid_read_timeout` and `hid_write` (the
 * output-report path, used by the V8 mouse) are natively bounded. So
 * `readUnlocked`'s `timeoutMs` was not merely ignored — on a feature-report
 * device there was nothing to pass it to, and the deadline has to live here.
 *
 * 1500 ms is deliberately generous: 6x the largest read timeout any driver
 * asks for (250) and above hidapi's own 1000 ms write timeout, because a false
 * positive costs a device card going offline for a backoff period.
 */
const OP_TIMEOUT_MS = 1500;
/** Added on top of a caller's own read timeout when that is the larger of the two. */
const OP_TIMEOUT_SLACK_MS = 500;
/** How long one `listen` read waits before checking it should go on. */
const LISTEN_READ_MS = 100;

/**
 * Reads per attempt in `request()` once pacing is on (feature-report mode).
 *
 * The extra reads were provably uninformative, not merely risky. In
 * feature-report mode the device parks its answer in the feature buffer and
 * the host pulls it — so re-reading microseconds later cannot show anything
 * new, because the firmware has not run in between. `readUserPicWith` already
 * says as much ("reading too eagerly returns the previous chunk's buffer still
 * sitting in the endpoint"). So the old 3 attempts x 6 reads was one useful
 * frame and five that did nothing but raise the burst rate the endpoint-lockup
 * note blames. Two paced reads strictly dominate six unpaced ones: a
 * guaranteed-miss GET goes from 14 frames to ~6 over ~130 ms — fewer frames
 * AND a faster failure.
 */
const FEATURE_MAX_POLL_READS = 2;

/** Receiver relay opcodes (see `relaySendUnlocked`). */
const RELAY_STATUS = 0xf7;
const RELAY_SELECT = 0xf6;
const RELAY_RELEASE = 0xfc;
const RELAY_POLL_MS = 25;
/** sharkfin allows 500 ms to send and 1000 ms to read; the vendor polls 5 x 100 ms. */
const RELAY_SEND_DEADLINE_MS = 500;
const RELAY_REPLY_DEADLINE_MS = 1000;

export interface RelayStatus {
  replyWaiting: boolean;
  keyboardBattery: number;
  mouseBattery: number;
  keyboardOnline: boolean;
  mouseOnline: boolean;
  ready: boolean;
  /** 1 keyboard, 2 mouse, 3 both */
  paired: number;
}

/** A receiver frame: the same feature-report shape and `compx-fea` checksum as the devices'. */
function relayFrame(command: number, args: number[], len: number): Uint8Array {
  return buildFrame({ reportId: 0, command, args, reportLength: len, checksum: 'compx-fea' });
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * A thin, self-healing wrapper around one open HID collection, driven entirely
 * through node-hid's async `HIDAsync` API so a read/write never blocks the
 * main process event loop — a blocked loop is what froze frameless-window
 * dragging and produced the app's periodic ~1s "stall".
 *
 * Every operation is serialized through `gate` (a chained promise): the wire
 * protocol is stateful (a write followed by its read-back, or several chained
 * write-then-read chunks for a multi-frame payload) and depended on the old
 * synchronous API's side effect of the JS event loop being an implicit lock —
 * once reads/writes are genuinely async, two calls issued close together
 * (a scan-loop poll racing a user-initiated write, say) could otherwise
 * interleave their frames on the wire. `transaction()` lets a driver run a
 * whole multi-frame sequence (chunked reads/writes, a write + its read-back)
 * as one atomic unit against this same gate.
 */
export class HidChannel {
  private dev: HID.HIDAsync | null = null;
  /** The announcement collection's handle (`opts.events`), opened on the first `readEvent` or `listen`. */
  private evDev: HID.HIDAsync | null = null;
  /** Its open on the way, shared by everyone who asks meanwhile. */
  private evOpening: Promise<HID.HIDAsync | null> | null = null;
  /** Where the unit announces things unasked: `opts.events`, or `useEvents` once it is identified. */
  private events: HidCandidate | undefined;
  /** The last trouble with it, logged once rather than on every pass. */
  private evTrouble: string | null = null;
  private opening: Promise<HID.HIDAsync> | null = null;
  /**
   * Set by `close()`, and never cleared — a channel is closed for good.
   *
   * Without this, `close()` was reversible: it nulls `dev`/`opening`, but any
   * operation already queued on `gate` (or any later call) would reach
   * `ensureOpen()` and silently **re-open the handle**. The manager's prune
   * sweep hit exactly that — it stopped the travel stream, which queues a
   * `write`, then fire-and-forget `close()`d the channel and deleted the
   * entry. The queued write then re-opened a handle that nothing could ever
   * close again, and on Windows that stale handle blocks a later
   * `HIDAsync.open()` on the same path — so a replugged keyboard was never
   * picked up again until the app restarted.
   */
  private disposed = false;
  private readonly key: string;
  /** Chained promise every public operation awaits its turn on. */
  private gate: Promise<unknown> = Promise.resolve();
  /** Latched by `poison()`; distinct from `disposed` only so the manager can
   *  tell a deliberate close from a device that stopped answering. */
  private wedged = false;

  constructor(
    private readonly candidate: HidCandidate,
    private readonly log?: FrameLogger,
    private readonly mode: 'output-report' | 'feature-report' = 'output-report',
    /** verify replies against this scheme in `request()`; 'none' skips the check */
    private readonly checksum: ChecksumScheme = 'none',
    /** Optional, positional-last so every existing call site is unchanged. */
    private readonly opts: {
      /** Called once, when this channel wedges. The manager takes the device offline. */
      onWedged?: (reason: string) => void;
      /** Override the native-call deadline. Tests inject a small value. */
      opTimeoutMs?: number;
      /** Delay between the reads of one `request()` attempt, feature-report mode only. */
      requestPaceMs?: number;
      /**
       * This endpoint is a ROYUAN 2.4 GHz receiver relaying to a device behind
       * it: every packet goes through the receiver's handshake (see
       * `relaySendUnlocked`). `target` is 0x0A for a keyboard, 0x05 for a mouse.
       * Absent, every path below is byte-for-byte what it was.
       */
      relay?: { target: number };
      /**
       * The collection the device announces things on unasked (a Beken mouse:
       * its battery, its DPI stage, the answer to a write), read beside the
       * settings one by `readEvent`. Read-only: nothing is written there.
       */
      events?: HidCandidate;
    } = {},
  ) {
    this.key = candidate.serialNumber || candidate.path;
    this.events = opts.events;
  }

  get deviceKey(): string {
    return this.key;
  }

  /** The collection this channel drives: its unit's settings collection. */
  get collection(): HidCandidate {
    return this.candidate;
  }

  /**
   * Where the unit announces things, once it is known which device it is. A
   * keyboard is identified on a channel made before its model was known, and
   * the model is what says where it pushes its travel. Null forgets it; a
   * handle open on the old collection is let go.
   */
  useEvents(c: HidCandidate | null): void {
    if ((c?.path ?? null) === (this.events?.path ?? null)) return;
    const ev = this.evDev;
    this.evDev = null;
    this.evOpening = null;
    this.evTrouble = null;
    this.events = c ?? undefined;
    try {
      void ev?.close().catch(() => undefined);
    } catch {
      /* already closed */
    }
  }

  /**
   * `bcdDevice` from the USB device descriptor of the endpoint this channel
   * talks to, or undefined if the OS didn't report one.
   *
   * This is a real firmware version, not a fallback: the vendor's own
   * `CS_UsbFinder_GetVersion` takes a HID *path* and returns exactly this
   * value (`0x303` in the 2026-08-30 capture), while its wire-level
   * `CS_UsbServer_ReadVersion` came back empty — the same empty answer the
   * `0x02` command still gives. See `CompxMouse8K.getFirmware`.
   */
  get descriptorRelease(): number | undefined {
    return this.candidate.release;
  }

  /** Opens the handle if needed, coalescing concurrent callers onto the same open. */
  private async ensureOpen(): Promise<HID.HIDAsync> {
    if (this.disposed) throw new Error(`HID channel for ${this.key} is closed`);
    if (this.dev) return this.dev;
    if (!this.opening) {
      // Shared, not seized. hidapi opens a device EXCLUSIVELY on macOS unless
      // told otherwise, and there the handle is the whole USB interface — on
      // the V8 that interface also carries input collections, which macOS
      // would stop receiving for as long as Shark Deck held it. The option is
      // macOS-only in node-hid; elsewhere it changes nothing.
      this.opening = HID.HIDAsync.open(this.candidate.path, { nonExclusive: true }).then(
        (dev) => {
          this.dev = dev;
          this.opening = null;
          return dev;
        },
        (err) => {
          // Without this, a rejected open (e.g. Linux EACCES with no udev
          // rule installed) stays cached in `this.opening` forever — every
          // later call on this channel would reject with the *original*
          // error until the manager's 2.5s prune sweep recreates the entry.
          // Clearing it here means fixing the underlying cause (installing
          // the udev rule, freeing the device) takes effect on the very next
          // call, not on the next scan pass.
          this.opening = null;
          throw err;
        },
      );
    }
    return this.opening;
  }

  async open(): Promise<void> {
    await this.ensureOpen();
  }

  /**
   * Close for good. Idempotent, and bounded: a `dev.close()` against a device
   * that has already been unplugged can hang, and the caller (the prune sweep)
   * must not be stuck behind it. Timing out only abandons the wait — `disposed`
   * still guarantees nothing re-opens this channel.
   */
  async close(): Promise<void> {
    const dev = this.dev;
    this.disposed = true;
    this.dev = null;
    this.opening = null;
    const ev = this.evDev;
    this.evDev = null;
    if (ev) {
      try {
        void ev.close().catch(() => undefined);
      } catch {
        /* already closed */
      }
    }
    if (!dev) return;
    try {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        dev.close(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, CLOSE_TIMEOUT_MS);
        }),
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });
    } catch {
      /* ignore */
    }
  }

  isOpen(): boolean {
    return this.dev !== null;
  }

  /** True once `close()` has run — the channel can never be used again. */
  isDisposed(): boolean {
    return this.disposed;
  }

  /** True when this channel died on a blown deadline rather than a deliberate close. */
  isWedged(): boolean {
    return this.wedged;
  }

  /**
   * Runs one native call against a deadline. Must wrap the native call itself
   * and nothing else: node-hid serialises jobs per handle natively
   * (`AsyncWorkerQueue` in its util.h — `QueueJob` only starts a worker when
   * none is running), so only the op at the head of that queue is actually on
   * the wire, and only there does "took too long" mean "the device stopped
   * answering" rather than "something ahead of me is slow".
   */
  private async bounded<T>(op: string, ms: number, fn: () => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new HidWedgedError(op, ms, this.key)), ms);
        }),
      ]);
    } catch (err) {
      if (err instanceof HidWedgedError) this.poison(err.message);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Kill the channel after a blown deadline.
   *
   * Abandoning the promise is NOT enough on its own. The native worker keeps
   * running and keeps node-hid's per-handle queue busy, so every later op —
   * `close()` included — is queued behind it and our JS ordering stops
   * matching what reaches the wire. Hence: latch first, so nothing new can
   * enqueue, then `close()` **without awaiting it** — `HIDAsync::close` marks
   * its handle closed synchronously (its own comment: "to stop new jobs being
   * pushed to the queue"), so anything slipping past the latch rejects
   * immediately, and the queued `CloseWorker` runs the real `hid_close` the
   * moment the stuck IRP finally completes.
   *
   * Reusing `disposed` is deliberate: the manager's scan already rebuilds a
   * channel + driver for a disposed entry, so recovery needs no new concept.
   */
  private poison(reason: string): void {
    if (this.wedged) return;
    this.wedged = true;
    const dev = this.dev;
    this.disposed = true;
    this.dev = null;
    this.opening = null;
    // `close()` THROWS synchronously on an already-closed handle rather than
    // rejecting, so this needs the try as well as the catch.
    for (const d of [dev, this.evDev]) {
      try {
        void d?.close().catch(() => undefined);
      } catch {
        /* already closed */
      }
    }
    this.evDev = null;
    this.log?.('rx', this.key, '', `channel wedged (${reason})`);
    this.opts.onWedged?.(reason);
  }

  /**
   * One report from the device's announcement collection (`opts.events`), or
   * null when none is waiting. The system keeps what arrived while nobody
   * read, so a caller drains what it needs. Null too on a channel without one.
   */
  readEvent(timeoutMs = 0): Promise<Uint8Array | null> {
    return this.run(() => this.readEventUnlocked(timeoutMs));
  }

  private async readEventUnlocked(timeoutMs = 0): Promise<Uint8Array | null> {
    const ev = await this.openEvents();
    if (!ev) return null;
    try {
      const data = await this.bounded('read', this.readDeadline(timeoutMs), () =>
        ev.read(timeoutMs),
      );
      if (!data || data.length === 0) return null;
      const buf = Uint8Array.from(data);
      this.log?.('rx', this.key, toHex(buf), 'event');
      return buf;
    } catch (err) {
      if (err instanceof HidWedgedError) throw err;
      this.eventTrouble('read failed', err);
      return null;
    }
  }

  /**
   * Whether anything the device announces can be heard at all: it has such a
   * collection and it opens. A driver that waits for an announcement (a Beken
   * mouse's answer to a write) asks first, so that "no way to hear it" is not
   * taken for "the device said nothing".
   */
  hearsEvents(): Promise<boolean> {
    return this.run(async () => (await this.openEvents()) !== null);
  }

  /**
   * Every report the announcement collection sends, handed to `onReport` as
   * it arrives, until `stop()`. Null on a channel without that collection.
   *
   * Read beside this channel's chain, not on it: a magnetic keyboard pushes a
   * key's travel up to every millisecond while it moves (`05 1b …`), and
   * queued behind paced settings reads those would arrive in bursts, or hold
   * the reads up. The system keeps only a few dozen reports for a reader that
   * is late, so this one is always asking while it runs. Nothing is written,
   * and nothing goes in the frame log per report — at that rate it would
   * bury everything else in it.
   */
  listen(onReport: (report: Uint8Array) => void): { stop(): Promise<void> } | null {
    if (!this.events || this.disposed) return null;
    let running = true;
    const loop = (async () => {
      const ev = await this.openEvents();
      if (!ev) return;
      while (running && !this.disposed) {
        let data: ArrayLike<number> | undefined;
        try {
          data = await this.bounded('read', this.readDeadline(LISTEN_READ_MS), () =>
            ev.read(LISTEN_READ_MS),
          );
        } catch (err) {
          // A closed channel ends the loop quietly; anything else is worth a line.
          if (!this.disposed && !(err instanceof HidWedgedError))
            this.eventTrouble('read failed', err);
          return;
        }
        if (!data || data.length === 0) continue;
        try {
          onReport(Uint8Array.from(data));
        } catch {
          /* a listener's own trouble must not end the loop */
        }
      }
    })();
    return {
      stop: async () => {
        running = false;
        await loop;
      },
    };
  }

  /** The announcement collection's handle, opened once; null without one or when it will not open. */
  private openEvents(): Promise<HID.HIDAsync | null> {
    const where = this.events;
    if (!where || this.disposed) return Promise.resolve(null);
    if (this.evDev) return Promise.resolve(this.evDev);
    if (!this.evOpening) {
      const hex4 = (n: number | undefined) => (n ?? 0).toString(16).padStart(4, '0');
      this.evOpening = HID.HIDAsync.open(where.path, { nonExclusive: true }).then(
        (dev) => {
          // Closed while it opened, or pointed elsewhere (useEvents): nothing
          // may hold this handle now.
          if (this.disposed || this.events?.path !== where.path) {
            void dev.close().catch(() => undefined);
            return null;
          }
          this.evOpening = null;
          this.evDev = dev;
          this.log?.(
            'rx',
            this.key,
            '',
            `announcements: listening on ${hex4(where.usagePage)}:${hex4(where.usage)}`,
          );
          return dev;
        },
        (err: unknown) => {
          if (this.events?.path === where.path) {
            this.evOpening = null;
            this.eventTrouble('could not open', err);
          }
          return null;
        },
      );
    }
    return this.evOpening;
  }

  /**
   * Trouble with the announcement collection, in the device's log once per
   * kind: a device that never announces anything looked the same as one
   * whose announcements could not be opened (the X8 PRO's cable, issue #1).
   */
  private eventTrouble(what: string, err: unknown): void {
    const line = `announcements: ${what} (${String((err as Error)?.message ?? err)})`;
    if (line !== this.evTrouble) this.log?.('rx', this.key, '', line);
    this.evTrouble = line;
  }

  /** Runs `fn` as the next link in this channel's serialization chain. A
   *  rejection doesn't poison the chain for later callers. */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.gate.then(fn, fn);
    // Swallow so an awaited-elsewhere rejection doesn't become an unhandled
    // rejection on the gate itself; callers still see the real rejection via
    // `result`.
    this.gate = result.catch(() => undefined);
    return result;
  }

  /** The deadline for one native call on this channel. */
  private get opMs(): number {
    return this.opts.opTimeoutMs ?? OP_TIMEOUT_MS;
  }

  /**
   * Deadline for a read, which is allowed to sit for the caller's own
   * `timeoutMs` and legitimately come back empty — so the default must never
   * be tighter than that. An explicit `opTimeoutMs` is a deliberate override
   * and wins outright; without that, tests injecting a small deadline would
   * have it widened straight back out by the caller's timeout.
   */
  private readDeadline(timeoutMs: number): number {
    if (this.opts.opTimeoutMs !== undefined) return this.opts.opTimeoutMs;
    return Math.max(OP_TIMEOUT_MS, timeoutMs + OP_TIMEOUT_SLACK_MS);
  }

  private async writeUnlocked(frame: Uint8Array): Promise<void> {
    if (this.opts.relay) return this.relaySendUnlocked(frame, this.opts.relay.target);
    return this.rawWriteUnlocked(frame);
  }

  private async rawWriteUnlocked(frame: Uint8Array): Promise<void> {
    const dev = await this.ensureOpen();
    const bytes = Array.from(frame);
    if (this.mode === 'feature-report') {
      await this.bounded('sendFeatureReport', this.opMs, () => dev.sendFeatureReport(bytes));
    } else {
      await this.bounded('write', this.opMs, () => dev.write(bytes));
    }
    this.log?.('tx', this.key, toHex(frame));
  }

  /** One feature report by its own id, `[id, ...data]` — for a device whose
   *  feature reports are numbered (the X8 PRO's cable), not report 0. */
  private async readFeatureUnlocked(reportId: number, len: number): Promise<Uint8Array | null> {
    const dev = await this.ensureOpen();
    const data = await this.bounded('getFeatureReport', this.opMs, () =>
      dev.getFeatureReport(reportId, len),
    );
    if (!data || data.length === 0) return null;
    const buf = Uint8Array.from(data);
    this.log?.('rx', this.key, toHex(buf));
    return buf;
  }

  private async readUnlocked(timeoutMs = 250, featureLen = 65): Promise<Uint8Array | null> {
    if (this.opts.relay) return this.relayReceiveUnlocked(timeoutMs, featureLen);
    return this.rawReadUnlocked(timeoutMs, featureLen);
  }

  // — 2.4 GHz receiver relay ---------------------------------------------------
  //
  // A ROYUAN receiver does not answer the device's own commands: it carries
  // them. The sequence, as sharkfin's protocol notes and the GearHub mouse
  // tools document it (and the vendor app runs it, ~100 ms per round trip):
  //
  //   1. poll status 0xF7 until byte 5 = 1 (the receiver accepts a packet);
  //   2. select the target: [0xF6, 0x0A] keyboard, [0xF6, 0x05] mouse —
  //      skipping it drops the packet;
  //   3. send the device's packet unchanged, opcode and checksum included;
  //   4. poll 0xF7 until byte 0 = 1 (a reply is waiting);
  //   5. release it with 0xFC, then read the feature report as usual.
  //
  // Status reply bytes: 0 reply waiting, 1 keyboard battery %, 2 mouse
  // battery %, 3 / 4 keyboard / mouse link (0 = online), 5 ready, 6 what is
  // paired (1 keyboard, 2 mouse, 3 both).
  //
  // provenance: ported-from-vendor (sharkfin PROTOCOL.md "2.4 GHz receiver",
  // tested there on an X86; OpenMouse's GearHub driver, on an R2). Nothing
  // here has been on our hardware: `inferred` until it has.

  /** One status frame, raw (no relay): the parsed reply, or null. */
  private async relayStatusUnlocked(featureLen = 65): Promise<RelayStatus | null> {
    await this.rawWriteUnlocked(relayFrame(RELAY_STATUS, [], featureLen));
    const r = await this.rawReadUnlocked(120, featureLen);
    if (!r || r.length < 8) return null;
    const b = (i: number) => r[1 + i] ?? 0;
    return {
      replyWaiting: b(0) === 1,
      keyboardBattery: b(1),
      mouseBattery: b(2),
      keyboardOnline: b(3) === 0,
      mouseOnline: b(4) === 0,
      ready: b(5) === 1,
      paired: b(6),
    };
  }

  /** Poll status until `want` holds, or the deadline passes. */
  private async relayWaitUnlocked(
    want: (s: RelayStatus) => boolean,
    deadlineMs: number,
    featureLen = 65,
  ): Promise<RelayStatus | null> {
    const until = Date.now() + deadlineMs;
    do {
      const s = await this.relayStatusUnlocked(featureLen);
      if (s && want(s)) return s;
      await sleep(RELAY_POLL_MS);
    } while (Date.now() < until);
    return null;
  }

  private async relaySendUnlocked(frame: Uint8Array, target: number): Promise<void> {
    const len = frame.length;
    if (!(await this.relayWaitUnlocked((s) => s.ready, RELAY_SEND_DEADLINE_MS, len))) {
      throw new Error('the receiver did not take the packet (device asleep or out of range?)');
    }
    await this.rawWriteUnlocked(relayFrame(RELAY_SELECT, [target], len));
    await this.rawWriteUnlocked(frame);
  }

  private async relayReceiveUnlocked(
    timeoutMs: number,
    featureLen: number,
  ): Promise<Uint8Array | null> {
    const waited = await this.relayWaitUnlocked(
      (s) => s.replyWaiting,
      Math.max(timeoutMs, RELAY_REPLY_DEADLINE_MS),
      featureLen,
    );
    if (!waited) return null;
    await this.rawWriteUnlocked(relayFrame(RELAY_RELEASE, [], featureLen));
    return this.rawReadUnlocked(timeoutMs, featureLen);
  }

  /** The receiver's own status (battery and link of what is behind it), or null. */
  relayStatus(): Promise<RelayStatus | null> {
    return this.run(() => this.relayStatusUnlocked());
  }

  /** True when this channel talks through a receiver (see `opts.relay`). */
  isRelayed(): boolean {
    return !!this.opts.relay;
  }

  private async rawReadUnlocked(timeoutMs = 250, featureLen = 65): Promise<Uint8Array | null> {
    const dev = await this.ensureOpen();
    const ms = this.readDeadline(timeoutMs);
    try {
      if (this.mode === 'feature-report') {
        const data = await this.bounded('getFeatureReport', ms, () =>
          dev.getFeatureReport(0x00, featureLen),
        );
        if (!data || data.length === 0) return null;
        const buf = Uint8Array.from(data);
        this.log?.('rx', this.key, toHex(buf));
        return buf;
      }
      const data = await this.bounded('read', ms, () => dev.read(timeoutMs));
      if (!data || data.length === 0) return null;
      const buf = Uint8Array.from(data);
      this.log?.('rx', this.key, toHex(buf));
      return buf;
    } catch (err) {
      // `null` means "the device answered with nothing", which every caller
      // treats as a soft miss worth another frame. A wedge is the opposite: it
      // must abort the whole sweep, so it is the one error allowed out. Folding
      // it into `null` here would leave `readMatrixChunks` returning a partial
      // key matrix and `requestUnlocked` looping on a dead handle — i.e. the
      // deadline above would do nothing at all.
      if (err instanceof HidWedgedError) throw err;
      return null;
    }
  }

  private async readInputUnlocked(timeoutMs = 20): Promise<Uint8Array | null> {
    // Was `if (!this.dev) return null` — unlike every other read primitive
    // this never opened the handle itself, so the very first poll after a
    // fresh app start (before anything else had touched this channel)
    // returned null forever. See readStreamUnlocked for the feature-report
    // fallback a feature-only vendor collection (e.g. the R85HE) may need.
    const dev = await this.ensureOpen();
    try {
      const data = await this.bounded('read', this.readDeadline(timeoutMs), () =>
        dev.read(timeoutMs),
      );
      if (!data || data.length === 0) return null;
      const buf = Uint8Array.from(data);
      this.log?.('rx', this.key, toHex(buf), 'stream');
      return buf;
    } catch (err) {
      if (err instanceof HidWedgedError) throw err;
      return null;
    }
  }

  /**
   * Read one pushed report for a live stream, trying the input-report path
   * first and falling back to a feature-report GET when in `feature-report`
   * mode — the R85HE's vendor collection only speaks feature reports for
   * everything else, so a raw input `read()` may never resolve for its
   * per-key travel stream (`SET_MAGNETISM_REPORT`). `via` tells the caller
   * which path actually answered, for diagnostics. `provenance: inferred`
   * — not yet confirmed on hardware, see
   * docs/reverse-engineering/CAPTURE-KEYBOARD.md.
   */
  private async readStreamUnlocked(
    timeoutMs = 20,
    featureLen = 65,
  ): Promise<{ data: Uint8Array; via: 'input' | 'feature' } | null> {
    const dev = await this.ensureOpen();
    const ms = this.readDeadline(timeoutMs);
    try {
      const data = await this.bounded('read', ms, () => dev.read(timeoutMs));
      if (data && data.length) {
        const buf = Uint8Array.from(data);
        this.log?.('rx', this.key, toHex(buf), 'stream');
        return { data: buf, via: 'input' };
      }
    } catch (err) {
      // A wedge must NOT fall through — the second attempt below would be a
      // fresh op on a handle we have just poisoned.
      if (err instanceof HidWedgedError) throw err;
      /* otherwise fall through to the feature-report attempt below */
    }
    if (this.mode === 'feature-report') {
      try {
        const data = await this.bounded('getFeatureReport', this.opMs, () =>
          dev.getFeatureReport(0x00, featureLen),
        );
        if (data && data.length) {
          const buf = Uint8Array.from(data);
          this.log?.('rx', this.key, toHex(buf), 'stream-feature');
          return { data: buf, via: 'feature' };
        }
      } catch (err) {
        if (err instanceof HidWedgedError) throw err;
        /* ignore */
      }
    }
    return null;
  }

  private async requestUnlocked(
    query: Uint8Array,
    expectCommand: number,
    attempts: number,
    perAttemptReads: number,
    rejectEcho: boolean,
    accept?: (reply: Uint8Array) => boolean,
  ): Promise<Uint8Array | null> {
    const featureLen = query.length;
    // Enforce the reply checksum for every scheme now confirmed against real
    // traffic: `shark-sum` (V8 mouse) and `compx-fea` (R85HE keyboard, decoded
    // from a 2515-frame capture). `none` trivially passes. The legacy
    // `bit7`/`bit8` reconstructions stay unenforced — a genuine reply may not
    // match those. A checksum miss is treated like "no reply yet": keep polling
    // within the attempt budget (see the doc comment on `request()`).
    const enforceChecksum =
      this.checksum === 'shark-sum' ||
      this.checksum === 'none' ||
      (this.checksum === 'compx-fea' && ENFORCE_COMPX_FEA_REPLY_CHECKSUM);
    const ckIndex = this.checksum === 'compx-fea' ? compxFeaCkIndex(expectCommand) : 8;
    // Pacing is feature-report only: the output-report path is natively
    // bounded on both sides and has never shown the lockup, so the V8 mouse's
    // request() behaviour stays byte-for-byte what it was.
    const pace = this.mode === 'feature-report' ? (this.opts.requestPaceMs ?? 0) : 0;
    const reads = pace ? Math.min(perAttemptReads, FEATURE_MAX_POLL_READS) : perAttemptReads;
    for (let a = 0; a < attempts; a++) {
      await this.writeUnlocked(query);
      for (let r = 0; r < reads; r++) {
        // Before the FIRST read too — the firmware needs the settle time to
        // produce an answer at all; reading immediately just returns whatever
        // the endpoint still held from the previous exchange.
        if (pace) await sleep(pace);
        const reply = await this.readUnlocked(250, featureLen);
        if (
          reply &&
          reply[1] === expectCommand &&
          !(rejectEcho && isEcho(reply, query)) &&
          (!enforceChecksum || verifyChecksum(reply, this.checksum, ckIndex)) &&
          (!accept || accept(reply))
        ) {
          return reply;
        }
        if (this.mode === 'output-report' && !reply) break;
      }
    }
    return null;
  }

  write(frame: Uint8Array): Promise<void> {
    return this.run(() => this.writeUnlocked(frame));
  }

  /** Read one report, or null on timeout / no data. */
  read(timeoutMs = 250, featureLen = 65): Promise<Uint8Array | null> {
    return this.run(() => this.readUnlocked(timeoutMs, featureLen));
  }

  /**
   * Read one *input* report (never a feature GET), or null on timeout. Used for
   * asynchronous streams such as the magnetic per-key travel report, which the
   * firmware pushes on its own once enabled.
   */
  readInput(timeoutMs = 20): Promise<Uint8Array | null> {
    return this.run(() => this.readInputUnlocked(timeoutMs));
  }

  /** Public gated form of `readStreamUnlocked` — see its doc comment. */
  readStream(
    timeoutMs = 20,
    featureLen = 65,
  ): Promise<{ data: Uint8Array; via: 'input' | 'feature' } | null> {
    return this.run(() => this.readStreamUnlocked(timeoutMs, featureLen));
  }

  /**
   * Send a query and return the first reply whose command byte matches.
   *
   * output-report mode: Windows delivers every input report to all open
   * handles, so the vendor Hub's status poll is filtered out by command byte;
   * we re-send a few times because a sleeping device leaves the query
   * unacknowledged.
   *
   * feature-report mode: the device keeps its last response in the feature
   * buffer, so one GetFeature after the SetFeature is enough — but we still
   * poll briefly in case the firmware needs a moment to populate it.
   *
   * A reply also has to carry a valid checksum — command-byte matching alone
   * will happily accept a stray or corrupted frame that just happens to share
   * that byte. Enforced for every scheme now confirmed against real captured
   * traffic: `shark-sum` (V8 mouse) and `compx-fea` (R85HE keyboard). The
   * legacy `bit7`/`bit8` reconstructions are NOT enforced — they were a guess
   * at an algorithm computed in a vendor sidecar we cannot see, so a genuine
   * reply may not match them. A checksum failure is treated the same as no
   * reply yet: keep polling within the attempt budget.
   *
   * `accept` narrows it further, for a command where the byte is not enough to
   * identify the answer. The V8's region-A read (`0x08`) is the case that
   * forced this: every offset in the block is read with that same command, so
   * a reply for a DIFFERENT offset — from our own concurrent sweep, or from
   * the vendor Hub polling the device on its own handle (see the note above
   * about Windows fanning input reports out to every open handle) — passes
   * both the command-byte and the checksum test while carrying the wrong
   * bytes. A rejected frame is treated the same as no reply yet, so the right
   * one can still arrive within the attempt budget.
   */
  request(
    query: Uint8Array,
    expectCommand: number,
    attempts = 3,
    perAttemptReads = 6,
    rejectEcho = false,
    accept?: (reply: Uint8Array) => boolean,
  ): Promise<Uint8Array | null> {
    return this.run(() =>
      this.requestUnlocked(query, expectCommand, attempts, perAttemptReads, rejectEcho, accept),
    );
  }

  /**
   * Runs `fn` as one atomic sequence against this channel — no other
   * `write`/`read`/`request`/`readInput`/`transaction` call can interleave its
   * frames with `fn`'s. `fn` receives the *unlocked* primitives (not the public
   * ones above) so it can freely chain several writes/reads without deadlocking
   * against its own lock. Use this for anything that is logically one
   * operation on the wire but more than one frame — a write followed by its
   * read-back, or a multi-chunk block read/write.
   */
  transaction<T>(
    fn: (io: {
      write: (frame: Uint8Array) => Promise<void>;
      read: (timeoutMs?: number, featureLen?: number) => Promise<Uint8Array | null>;
      readFeature: (reportId: number, len: number) => Promise<Uint8Array | null>;
      readInput: (timeoutMs?: number) => Promise<Uint8Array | null>;
      readEvent: (timeoutMs?: number) => Promise<Uint8Array | null>;
      request: (
        query: Uint8Array,
        expectCommand: number,
        attempts?: number,
        perAttemptReads?: number,
        rejectEcho?: boolean,
        accept?: (reply: Uint8Array) => boolean,
      ) => Promise<Uint8Array | null>;
    }) => Promise<T>,
  ): Promise<T> {
    return this.run(() =>
      fn({
        write: (frame) => this.writeUnlocked(frame),
        read: (timeoutMs, featureLen) => this.readUnlocked(timeoutMs, featureLen),
        readFeature: (reportId, len) => this.readFeatureUnlocked(reportId, len),
        readInput: (timeoutMs) => this.readInputUnlocked(timeoutMs),
        readEvent: (timeoutMs) => this.readEventUnlocked(timeoutMs),
        request: (
          query,
          expectCommand,
          attempts = 3,
          perAttemptReads = 6,
          rejectEcho = false,
          accept,
        ) =>
          this.requestUnlocked(query, expectCommand, attempts, perAttemptReads, rejectEcho, accept),
      }),
    );
  }
}
