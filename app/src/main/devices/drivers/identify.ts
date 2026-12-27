import { Driver } from './base';
import { KB_CMD } from './compx-keyboard';
import { V8_CMD } from '@shared/mouse-wire';
import type { IdentityKey } from '../identity-key';
import { askShinetekStatus } from './shinetek-keyboard';

/**
 * Drivers for a device that has not said what it is yet, or that Shark Deck
 * leaves alone.
 *
 * Until a device identifies, nothing but its family's identify command is
 * sent: the ROYUAN command sets disagree on what most opcodes do (0x09 is a
 * keymap flash upload on yc500 and an options read on gen2), and another
 * brand's mouse on the V8's PIDs must not receive V8 writes. Every other
 * method keeps the base class's null / not-supported answers.
 *
 * provenance: verified-capture for both identify frames (see identity-key.ts).
 */

/** Keyboards (and GearHub mice) on the ROYUAN chips: identify 0x8F only. */
export class RoyuanIdentify extends Driver {
  override async identify(): Promise<IdentityKey | null> {
    const usb = await this.ch.request(
      this.frame(KB_CMD.GET_USB_VERSION),
      KB_CMD.GET_USB_VERSION,
      2,
      6,
      true,
    );
    if (!usb) return null;
    const modelId = ((usb[3] ?? 0) << 8) | (usb[2] ?? 0);
    return modelId && modelId !== 0xffff ? { family: 'royuan', modelId } : null;
  }
}

/** The V8's protocol family: identify 0x01 only. */
export class HubIdentify extends Driver {
  override async identify(): Promise<IdentityKey | null> {
    const nonce = [0, 1, 2, 3].map(() => Math.floor(Math.random() * 256));
    const reply = await this.ch.request(
      this.frame(V8_CMD.IDENTIFY, [0x00, 0x00, 0x00, 0x08, ...nonce]),
      V8_CMD.IDENTIFY,
      3,
      6,
    );
    if (!reply || reply.length < 13 || (reply[2] ?? 1) !== 0x00) return null;
    return { family: 'compx-hub', cid: reply[10]!, mid: reply[11]!, link: reply[12]! };
  }
}

/**
 * The Beken receiver several brands share (1D57:FA60): nothing is sent at all.
 * The mouse behind it says what it is on its own, on the notification
 * collection this endpoint is opened on: `03 <model> …` (its battery every
 * 2 s, a DPI change, a write's answer). The system keeps those reports while
 * nobody reads, so each look takes what came since the last one.
 */
export class BekenIdentify extends Driver {
  override async identify(): Promise<IdentityKey | null> {
    for (let i = 0; i < 64; i++) {
      const r = await this.ch.readInput(i === 0 ? 300 : 20);
      if (!r) return null;
      if (r[0] === 0x03 && r.length >= 3 && r[1] !== undefined) {
        return { family: 'beken', model: r[1] };
      }
    }
    return null;
  }
}

/**
 * The Shinetek receiver several brands' keyboards share (1A2C:8FFF): the
 * status request its official software sends every 5 seconds, and nothing
 * else. No answer, or one saying no keyboard is there (link 0): it sleeps, or
 * a mouse sits behind it, and it is asked again on the next pass.
 */
export class ShinetekIdentify extends Driver {
  override async identify(): Promise<IdentityKey | null> {
    const s = await askShinetekStatus(this.ch);
    return s?.link ? { family: 'shinetek', vid: s.vid, pid: s.pid } : null;
  }
}

/** A read-only card (another brand, an unknown id, an unsupported command set): no I/O at all. */
export class NoIo extends Driver {}
