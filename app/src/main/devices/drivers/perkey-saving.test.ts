import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PerKeyColor } from '@shared/types/lighting';
import { ATTACK_SHARK_R85HE } from '../catalog/r85he';
import { CompxHeKeyboard } from './compx-he-keyboard';

/**
 * The keys' colours on a board that is saving, as an R98 HE does: for some
 * 110 ms after a picture's last packet, and after either half of a calibration
 * (its owner's recording, 2026-11-21 and 22). Meanwhile it hands our own query
 * back, and loses packets of a picture. White sent right behind `1c 00` left
 * nine keys as they were, every picture read back `unverified`, and the effect
 * read as Off, so that it was put back twice (2026-12-23).
 */
describe('the colours of the keys, on a board that is saving', () => {
  const SAVE_MS = 116;
  const slots = ATTACK_SHARK_R85HE.spec.keyMatrix!.layout!.map((k) => k.slot!);
  const all = (color: PerKeyColor['color']): PerKeyColor[] =>
    slots.map((index) => ({ index, color }));
  const WHITE: PerKeyColor['color'] = [255, 255, 255];

  const rig = () => {
    const board = {
      picture: new Uint8Array(384),
      led: [13, 0, 1, 0, 0, 0xc8, 0xc8],
      savingUntil: 0,
      /** Packets lost to a save, and pictures sent whole. */
      lost: 0,
      pictures: 0,
      /** Packets to lose whatever the board is doing. */
      drop: 0,
    };
    let reply = new Uint8Array(65);
    const saving = () => Date.now() < board.savingUntil;
    const write = async (f: Uint8Array) => {
      const cmd = f[1];
      const save = () => (board.savingUntil = Date.now() + SAVE_MS);
      reply = Uint8Array.from(f); // our own query, until it answers
      if (cmd === 0x0c) {
        if (saving() || board.drop-- > 0) board.lost++;
        else board.picture.set(f.subarray(9, 9 + f[5]!), f[4]! * 56);
        if (f[6]) {
          board.pictures++;
          save();
        }
      } else if (cmd === 0x8c && !saving())
        reply.set(board.picture.subarray(f[4]! * 64, f[4]! * 64 + 64), 1);
      else if (cmd === 0x07) board.led = [...f.subarray(2, 9)];
      else if (cmd === 0x87 && !saving())
        reply = Uint8Array.from([0, 0x87, ...board.led, ...Array(56).fill(0)]);
      else if ((cmd === 0x1c || cmd === 0x1e) && !f[2]) save();
    };
    const io = {
      write,
      read: async () => reply,
      request: async (f: Uint8Array) => (await write(f), reply),
    };
    const d = new CompxHeKeyboard({
      descriptor: ATTACK_SHARK_R85HE,
      channel: { ...io, transaction: async (fn: (x: typeof io) => unknown) => fn(io) } as never,
      onWarning: () => undefined,
    });
    return { d, board };
  };
  /** Run it with the clock moving. */
  const run = async <T>(p: Promise<T>): Promise<T> => {
    let over = false;
    void p.finally(() => (over = true));
    for (let i = 0; i < 2000 && !over; i++) await vi.advanceTimersByTimeAsync(10);
    return p;
  };

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('are read back once saved, and confirmed', async () => {
    const { d, board } = rig();
    expect((await run(d.setPerKeyLighting(all(WHITE)))).verified).toBe('match');
    expect(board.pictures).toBe(1);
  });

  it('can be black: an unlit key is what was asked for', async () => {
    const { d } = rig();
    await run(d.setPerKeyLighting(all(WHITE)));
    expect((await run(d.setPerKeyLighting(all([0, 0, 0])))).verified).toBe('match');
  });

  it('all land behind a calibration’s start, and behind its end', async () => {
    const { d, board } = rig();
    await run(d.setMagneticCalibration('zero'));
    expect((await run(d.setPerKeyLighting(all(WHITE)))).verified).toBe('match');
    await run(d.setMagneticCalibration('max'));
    expect(await run(d.readPerKeyLighting())).toEqual(all(WHITE).sort((a, b) => a.index - b.index));
    await run(d.setMagneticCalibration('max'));
    await run(d.setPerKeyLighting(all([0, 0, 255]), { streaming: true }));
    expect(board.lost).toBe(0);
  });

  it('leave the effect they are under readable, right behind them', async () => {
    const { d } = rig();
    const was = (await run(d.readLighting()))[0]!;
    expect(was.brightness).toBe(25);
    await run(d.setPerKeyLighting(all(WHITE), { brightness: 100 }));
    await run(d.setMagneticCalibration('max'));
    expect((await run(d.setLighting(was))).verified).toBe('match');
    await run(d.setPerKeyLighting(all([0, 0, 255]), { streaming: true }));
    expect((await run(d.readLighting()))[0]).toEqual(was);
  });

  it('are sent once more when a packet was lost', async () => {
    const { d, board } = rig();
    board.drop = 2;
    expect((await run(d.setPerKeyLighting(all(WHITE)))).verified).toBe('match');
    expect([board.lost, board.pictures]).toEqual([2, 2]);
  });
});
