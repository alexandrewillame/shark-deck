/**
 * What a device's firmware says it is, per protocol family — the answer to
 * each driver's `identify()`. Tagged by family so a keyboard's model id and a
 * mouse's model number can never be confused for one another.
 *
 * - `royuan`: the ROYUAN / Compx keyboard chips (and their GearHub mice),
 *   identify 0x8F (`GET_USB_VERSION`): the vendor model id at reply bytes
 *   [2..3] — `verified-capture` on the R85HE (3123).
 * - `compx-hub`: the V8's protocol, identify 0x01: `cid` (124 = Attack Shark),
 *   `mid` (the model) and the link type at reply bytes 10 / 11 / 12 —
 *   `verified-capture` for the frame from our V8 capture (`… 7c 05 05`).
 */
export type IdentityKey =
  | { family: 'royuan'; modelId: number }
  | { family: 'compx-hub'; cid: number; mid: number; link: number }
  /**
   * `beken`: a mouse behind the Beken receiver several brands share
   * (1D57:FA60), which says what it is unasked: byte 1 of every notification
   * on input report 3 (`03 55 40 …` every 2 s from the X11) —
   * `ported-from-vendor`, the X11's recording.
   */
  | { family: 'beken'; model: number }
  /**
   * `shinetek`: a keyboard behind the receiver several brands share
   * (1A2C:8FFF), from its status answer (0x0E): bytes 8–11 hold its own
   * vendor and product ids, or zeros on firmware that does not fill them (the
   * X98's) — `ported-from-vendor`, the chip maker's web driver.
   */
  | { family: 'shinetek'; vid: number; pid: number };
