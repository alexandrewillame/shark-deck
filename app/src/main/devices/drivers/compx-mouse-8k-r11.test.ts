import { describe, expect, it } from 'vitest';
import type { HidChannel } from '../../hid/transport';
import { hubMouseFor } from '../catalog/hub-mice';
import { CompxMouse8K } from './compx-mouse-8k';

/**
 * The R11 ULTRA against its owner's recording of ATTACK SHARK MOUSE HUB
 * (issue #4, 2026-12-02): every frame below is one the official software sent
 * it, byte for byte, checksum included.
 */

const hex = (b: ArrayLike<number>) =>
  Array.from(b)
    .map((x) => x.toString(16).padStart(2, '0'))
    .join(' ');

/** Its receiver as recorded: 0x15 answers the mode and the bytes after it;
 *  0x14 sets the mode; 0x17 answers long-distance mode (`long`, or a bare
 *  acknowledgement for 'ack'); region-A reads answer zeros. */
function r11(opts: { mode?: number; answers?: boolean; long?: number | 'ack' } = {}) {
  let mode = opts.mode ?? 3;
  const tail = [0x00, 0xff, 0x00, 0xff, 0xff, 0x00, 0xff, 0x00, 0x00];
  const sent: string[] = [];
  const reply = () => {
    const out = new Uint8Array(17);
    out.set([0x08, 0x15, 0x00, 0x00, 0x00, 0x0a, mode, ...tail]);
    return out;
  };
  const io = {
    write: async (f: Uint8Array) => {
      sent.push(hex(f));
      if (f[1] === 0x14) mode = f[6]!;
    },
    request: async (q: Uint8Array, cmd: number) => {
      sent.push(hex(q));
      if (cmd === 0x08) {
        const out = new Uint8Array(17);
        out.set(q.subarray(0, 6));
        return out;
      }
      if (cmd === 0x17) {
        const out = new Uint8Array(17);
        const long = opts.long ?? 0;
        out.set(long === 'ack' ? [0x08, 0x17, 0x01] : [0x08, 0x17, 0, 0, 0, 0x0a, long]);
        return out;
      }
      return (opts.answers ?? true) && cmd === 0x15 ? reply() : null;
    },
  };
  const ch = {
    ...io,
    transaction: <T>(fn: (x: typeof io) => Promise<T>) => fn(io),
  } as unknown as HidChannel;
  const d = new CompxMouse8K({
    descriptor: hubMouseFor(3, 5),
    channel: ch,
    onWarning: () => undefined,
  });
  return { d, sent, mode: () => mode };
}

describe('the R11 ULTRA, as its recording shows it', () => {
  it('has the sensor mode, long-distance mode and its receiver light — not on its cable', () => {
    const radio = hubMouseFor(3, 5);
    const cable = hubMouseFor(3, 2);
    for (const cap of ['sensorMode', 'longDistanceMode', 'receiverLed'] as const)
      expect(radio.capabilities, cap).toContain(cap);
    expect(radio.spec.sensorModes).toBe(true);
    expect(radio.spec.receiverLedMode).toBe(true);
    // Over the cable there is no receiver, and long range is a radio setting.
    expect(cable.capabilities).toContain('sensorMode');
    expect(cable.capabilities).not.toContain('longDistanceMode');
    expect(cable.capabilities).not.toContain('receiverLed');
  });

  it('sets the LP / HP sensor mode as the official software does', async () => {
    const { d, sent } = r11();
    await d.setSensor({ sensorMode: 1 });
    expect(sent[0]).toBe('08 07 00 00 b9 02 01 54 00 00 00 00 00 00 00 00 36');
  });

  it('turns long-distance mode on and off as the official software does', async () => {
    const { d, sent } = r11();
    await d.setSensor({ longDistanceMode: true });
    await d.setSensor({ longDistanceMode: false });
    expect(sent).toEqual([
      '08 16 00 00 00 0a 01 00 00 00 00 00 00 00 00 00 2c',
      '08 16 00 00 00 0a 00 00 00 00 00 00 00 00 00 00 2d',
    ]);
  });
});

describe('long-distance mode, read', () => {
  it('is read with 0x17, never with 0x16: `08 16 … 0a` alone is the "off" write', async () => {
    const { d, sent } = r11({ long: 1 });
    expect((await d.readSensor())?.longDistanceMode).toBe(true);
    expect(sent).toContain('08 17 00 00 00 00 00 00 00 00 00 00 00 00 00 00 36');
    expect(sent.filter((f) => f.startsWith('08 16'))).toEqual([]);
    expect((await r11({ long: 0 }).d.readSensor())?.longDistanceMode).toBe(false);
  });

  it('shows no value for an answer of another shape', async () => {
    expect((await r11({ long: 'ack' }).d.readSensor())?.longDistanceMode).toBeUndefined();
    expect((await r11({ long: 7 }).d.readSensor())?.longDistanceMode).toBeUndefined();
  });
});

describe('the R11 ULTRA’s receiver light', () => {
  it('reads what it shows with 0x15', async () => {
    const { d, sent } = r11({ mode: 3 });
    const r = await d.readReceiverLed();
    expect(r).toMatchObject({ mode: 3, source: 'device' });
    expect(sent[0]).toBe('08 15 00 00 00 00 00 00 00 00 00 00 00 00 00 00 38');
  });

  it('sets it with 0x14, the rest of the payload as read, and reads it back', async () => {
    const { d, sent, mode } = r11({ mode: 3 });
    await d.readReceiverLed();
    sent.length = 0;
    const r = await d.setReceiverLed({ indications: [0, 0, 0], mode: 1 });
    expect(sent[0]).toBe('08 14 00 00 00 0a 01 00 ff 00 ff ff 00 ff 00 00 32');
    expect(r.verified).toBe('match');
    expect(mode()).toBe(1);
  });

  it('sends the recorded payload when nothing has been read yet', async () => {
    const { d, sent } = r11({ answers: false });
    const r = await d.setReceiverLed({ indications: [0, 0, 0], mode: 2 });
    expect(sent[0]).toBe('08 14 00 00 00 0a 02 00 ff 00 ff ff 00 ff 00 00 31');
    expect(r.verified).toBe('unverified');
    // …and says what it set, from this run, when asked.
    expect(await d.readReceiverLed()).toMatchObject({ mode: 2, source: 'lastWrite' });
  });

  it('sends nothing for a mode its recording never showed', async () => {
    const { d, sent } = r11();
    for (const mode of [0, 4, undefined]) {
      const r = await d.setReceiverLed({ indications: [1, 2, 3], mode });
      expect(r.ok).toBe(false);
    }
    expect(sent).toEqual([]);
  });

  it('says it does not know rather than showing a mode it was never told', async () => {
    const { d } = r11({ answers: false });
    expect(await d.readReceiverLed()).toMatchObject({ source: 'unreadable' });
    expect((await d.readReceiverLed()).mode).toBeUndefined();
  });
});
