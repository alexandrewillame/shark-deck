import { describe, expect, it, vi } from 'vitest';
import type { Macro } from '@shared/types/macros';
import {
  bekenMouse,
  blockReport,
  bytes,
  hexOf,
  hurried,
  report10,
  type BekenBlocks,
  type BekenMouseOptions,
} from '../../../../test/lib/bekenMouse';

vi.mock('node-hid', () => ({
  default: { devicesAsync: async () => [], HIDAsync: { open: vi.fn() } },
}));

const beken = await import('./beken-8k-mouse');
const { bekenDescriptorFor, bekenMouseRoster, bekenReceiverDescriptor } =
  await import('../catalog/beken-mice');

/**
 * What a Beken mouse says to a change, and what Shark Deck does about it — and
 * with it a macro, which only that word can confirm (docs/protocol/
 * mouse-beken.md). The recordings show the exchange: a report, `03 <model> 50
 * 00 <report>` within some 50 ms, and the report again half a second later
 * when that did not come. The frames themselves are pinned against each
 * recording in beken-8k-mouse.test.ts.
 */

const c = (value: number): Macro['steps'] => [
  { type: 'key', action: 'down', value },
  { type: 'key', action: 'up', value },
];
const macro = (name: string, key = 0x06): Macro => ({
  id: `lib-${name}`,
  name,
  repeatCount: 1,
  steps: c(key),
});

/** The X11 SE through its receiver, holding its factory blocks. */
function x11se(opts: Partial<BekenMouseOptions> = {}) {
  const buttons = [2, 3, 4, 1, 1, 0x0d, 6, 5, 1, 1, 1, 1, 1, 1, 1, 1, 9, 0x0a];
  const held: BekenBlocks = {
    poll: [0x01],
    dpi: [
      ...bytes(
        '00 01 3f 20 20 12 25 38 4b 75 81 00 00 00 00 00 00 00 01 00 00 02 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 02',
      ),
    ],
    power: [...bytes('00 03 a8 00 ff 00 01 04')],
    buttons: buttons.flatMap((a) => [a, 0, 0]),
  };
  const mouse = bekenMouse({
    model: 0x07,
    blocks: held,
    answer: (id, now) => (id === 0x0a ? report10(now as BekenBlocks) : null),
    ...opts,
  });
  const descriptor = bekenReceiverDescriptor(0x07);
  return { drv: hurried(new beken.BekenX11SeMouse({ descriptor, ...mouse.ctx })), ...mouse };
}
const POLL_500 = '06 09 01 02 fd 00 00 00 00';

describe('a Beken mouse’s word for a change', () => {
  it('sends a change once when the mouse says it took it', async () => {
    const { drv, writes } = x11se();
    expect(await drv.setPollRate(500)).toMatchObject({ ok: true, verified: 'match' });
    expect(writes()).toEqual([POLL_500]);
  });

  it('sends it again when the mouse missed it, three times at most, and says so when it never took it', async () => {
    const once = x11se({ miss: (n) => n === 1 });
    await once.drv.setPollRate(250);
    expect(await once.drv.setPollRate(500)).toMatchObject({ ok: true, verified: 'match' });
    expect(once.writes().slice(1)).toEqual([POLL_500, POLL_500]);

    const never = x11se({ miss: (n) => n > 0 });
    await never.drv.setPollRate(250);
    // It answers reads: what it still has shows the change did not go in.
    expect(await never.drv.setPollRate(500)).toMatchObject({ verified: 'mismatch' });
    expect(never.writes().slice(1)).toEqual([POLL_500, POLL_500, POLL_500]);
  });

  it('fails a change the mouse neither takes nor can be read about', async () => {
    const { drv, writes, says } = x11se({ blocks: null, miss: () => true });
    // It has answered before: its silence means something.
    says.push(bytes('03 07 50 00 06'));
    await drv.ping();
    const r = await drv.setPollRate(500);
    expect(r).toMatchObject({ ok: false, verified: 'unverified' });
    expect(r.error).toMatch(/did not confirm the change/);
    expect(writes()).toEqual([POLL_500, POLL_500, POLL_500]);
  });

  it('believes the read-back of a mouse that takes changes without a word, and stops waiting for one', async () => {
    const { drv, writes } = x11se({ word: 'silent' });
    const waits = vi.spyOn(globalThis, 'setTimeout');
    expect(await drv.setPollRate(500)).toMatchObject({ ok: true, verified: 'match' });
    const first = waits.mock.calls.length;
    expect(await drv.setPollRate(250)).toMatchObject({ ok: true, verified: 'match' });
    expect(waits.mock.calls.length - first).toBeLessThan(first);
    waits.mockRestore();
    expect(writes()).toEqual([POLL_500, '06 09 01 04 fb 00 00 00 00']);
  });

  it('goes by the read-back alone where no announcement can be heard', async () => {
    const { drv, writes } = x11se({ word: 'deaf' });
    expect(await drv.setPollRate(500)).toMatchObject({ ok: true, verified: 'match' });
    expect(writes()).toEqual([POLL_500]);
  });

  // attack-shark-x11, tested on an X11 on its cable: every other report fails.
  it('sends a report again while the mouse turns it down', async () => {
    const { drv, writes } = x11se({ refuse: (n) => n % 2 === 0 });
    expect(await drv.setPollRate(500)).toMatchObject({ ok: true, verified: 'match' });
    expect(await drv.readPollRate()).toBe(500);
    expect(writes()).toEqual([POLL_500]);
  });

  it('gives up on a mouse that turns every report down', async () => {
    let tries = 0;
    const { drv, writes } = x11se({ refuse: () => ++tries > 0 });
    const r = await drv.setPollRate(500);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/could not send feature report/);
    expect(tries).toBe(5);
    expect(writes()).toEqual([]);
  });

  it('takes the battery and the stage it hears while waiting for that word', async () => {
    const { drv, says } = x11se();
    says.push(bytes('03 07 40 01 32'), bytes('03 07 10 04 00'));
    await drv.setPollRate(500);
    expect(await drv.getBattery()).toMatchObject({ level: 50 });
    expect(await drv.readLiveState()).toMatchObject({ activeDpiStage: 3 });
  });
});

describe('a Beken mouse’s macros: one for each button', () => {
  /** The rig of any model: its driver, what it is, how it answers a read. */
  const mouse = (
    Drv: typeof beken.Beken8kCableMouse,
    descriptor: ReturnType<typeof bekenReceiverDescriptor>,
    pages = 3,
  ) => {
    const m = bekenMouse({
      model: 0,
      blocks: {},
      answer: (id, now) => blockReport(id, now),
      pages,
    });
    return { drv: hurried(new Drv({ descriptor, ...m.ctx })), ...m };
  };
  const x8proCable = bekenMouseRoster()[1]!;
  /** What a macro's button is given and its first report: the action, 0, the id; then the id again. */
  const idsOf = (writes: string[]) =>
    writes.filter((w) => w.startsWith('09 40')).map((w) => w.slice(6, 8));

  // Button 2 (right), 3 (middle), 4, 5, then the DPI buttons where they can be
  // remapped. Recorded: 4 and 5 on the X11 SE and the X8 SE, 4 on the X8 PRO.
  // From community projects: the X11 and the X3 (tested), the X6's DPI buttons
  // (captured). The rest inferred.
  it.each([
    ['X8 PRO, cable', beken.Beken8kCableMouse, x8proCable, ['05', '09', '11', '0d', '01']],
    ['X11', beken.BekenX11Mouse, bekenReceiverDescriptor(0x55), ['02', '03', '07', '08']],
    ['X11 SE', beken.BekenX11SeMouse, bekenReceiverDescriptor(0x07), ['05', '09', '0d', '11']],
    ['X8 SE', beken.BekenX8SeMouse, bekenReceiverDescriptor(0x02), ['05', '09', '11', '0d']],
    ['V6', beken.BekenV6Mouse, bekenReceiverDescriptor(0x24), ['05', '09', '11', '0d']],
    ['R1', beken.BekenR1Mouse, bekenReceiverDescriptor(0x10), ['02', '03', '07', '08', '04']],
    ['X6', beken.BekenX6Mouse, bekenReceiverDescriptor(0x85), ['02', '03', '07', '08', '05', '06']],
    ['X3', beken.BekenX3Mouse, bekenReceiverDescriptor(0x4d), ['02', '03', '07', '08']],
  ] as [string, typeof beken.Beken8kCableMouse, typeof x8proCable, string[]][])(
    'puts each button’s macro under that button’s own id (%s)',
    async (_name, Drv, descriptor, ids) => {
      const pages = descriptor === x8proCable ? 2 : 3;
      const { drv, writes, macros } = mouse(Drv, descriptor, pages);
      expect(descriptor.spec.buttons).toBe(ids.length + 1);
      for (const [i, id] of ids.entries()) {
        const at = writes().length;
        const r = await drv.saveMacro(macro(`T${i}`), i + 1);
        expect(r).toMatchObject({ ok: true, verified: 'match' });
        const [given, ...reports] = writes().slice(at);
        // The button first (report 8, its slot now `12 00 <id>`), then the reports.
        expect(given).toMatch(new RegExp(`^08 3b 01 .*12 00 ${id}`));
        expect(reports).toHaveLength(pages);
        expect(idsOf(reports).every((x) => x === id)).toBe(true);
      }
      expect(macros).toHaveLength(ids.length);
      // Each button plays its own, and no other's.
      expect((await drv.readMacros()).map((m) => [m.id, m.name])).toEqual(
        ids.map((_, i) => [`onboard-${i + 1}`, `T${i}`]),
      );
      const b = await drv.readButtons();
      ids.forEach((_, i) =>
        expect(b[i + 1]).toMatchObject({ actionKey: 'macro', macroSlot: i + 1 }),
      );
    },
  );

  // The X3's community driver, tested on its mouse on both, and the X8 PRO's
  // cable recording: a cable's last report counts 0x40 like the others.
  it('ends a macro with a report counting 0x0c through the receiver, 0x40 on a cable', async () => {
    const last = async (d: typeof x8proCable) => {
      const { drv, writes } = mouse(beken.BekenX3Mouse, d);
      await drv.saveMacro(macro('T'), 3);
      return writes().at(-1)!.slice(0, 11);
    };
    expect(await last(bekenReceiverDescriptor(0x4d))).toBe('09 0c 07 02');
    expect(await last(bekenDescriptorFor(0x201b)!)).toBe('09 40 07 02');
  });

  // 50 ms went out as 05 on every one of them: 5 ms on the X8 SE and the V6.
  it.each([
    ['the X11 SE', beken.BekenX11SeMouse, 0x07, '05', '0a 06 07 03', 50_000],
    ['the X11', beken.BekenX11Mouse, 0x55, '05', '0a 06 07 03', 50_000],
    ['the R1', beken.BekenR1Mouse, 0x10, '05', '0a 06 07 03', 50_000],
    ['the X6', beken.BekenX6Mouse, 0x85, '05', '0a 06 07 03', 50_000],
    ['the X3', beken.BekenX3Mouse, 0x4d, '05', '0a 06 07 03', 50_000],
    ['the X8 SE', beken.BekenX8SeMouse, 0x02, '32', '01 06 0f 03', 25_599],
    ['the V6', beken.BekenV6Mouse, 0x24, '32', '01 06 0f 03', 25_599],
  ] as const)(
    'counts a macro’s delays as %s does',
    async (_name, Drv, model, sent, long, longest) => {
      const { drv, writes } = mouse(Drv, bekenReceiverDescriptor(model));
      const after = (ms: number): Macro => ({
        ...macro('T'),
        steps: [
          { type: 'key', action: 'down', value: 0x06 },
          { type: 'delay', ms },
          { type: 'key', action: 'up', value: 0x06 },
        ],
      });
      expect((await drv.saveMacro(after(longest + 10), 3)).error).toContain(
        `${longest} ms at most`,
      );
      expect(writes()).toEqual([]);
      await drv.saveMacro(after(50), 3);
      expect(writes()[1]).toContain(` 02 ${sent} 06 81 06`);
      const at = writes().length;
      await drv.saveMacro(after(1500), 3);
      expect(writes()[at + 1]).toContain(` 03 ${long} 81 06`);
    },
  );

  it('turns a macro down before anything goes out: for the left button, for none, or one it cannot hold', async () => {
    const { drv, sent } = x11se();
    expect((await drv.saveMacro(macro('T'), 0)).error).toMatch(/Pick the button/);
    expect((await drv.saveMacro(macro('T'))).error).toMatch(/Pick the button/);
    expect((await drv.saveMacro(macro('T'), 5)).error).toMatch(/Pick the button/);
    const long = { ...macro('T'), steps: [...c(6), { type: 'delay' as const, ms: 50_010 }] };
    expect((await drv.saveMacro(long, 3)).error).toMatch(/50000 ms at most/);
    expect((await drv.deleteMacro('onboard-3')).error).toMatch(/plays no macro/);
    expect(sent.filter((f) => f[0] !== 0xa0)).toEqual([]);
  });

  it('says a macro did not arrive when the mouse never says it has it, and does not list it', async () => {
    // The button block (0) gets through, no report of the macro does.
    const { drv, writes } = x11se({ miss: (n) => n > 0 });
    const r = await drv.saveMacro(macro('T'), 3);
    expect(r).toMatchObject({ ok: false, verified: 'unverified' });
    expect(r.error).toMatch(/did not confirm the macro/);
    expect(writes()).toHaveLength(1 + 3 * 3);
    expect(await drv.readMacros()).toEqual([]);
  });

  it('sends no macro to a button the mouse did not take', async () => {
    const { drv, writes, says } = x11se({ blocks: null, miss: () => true });
    says.push(bytes('03 07 50 00 06'));
    await drv.ping();
    expect((await drv.saveMacro(macro('T'), 3)).ok).toBe(false);
    expect(writes().every((w) => w.startsWith('08 3b'))).toBe(true);
  });

  it('cannot vouch for a macro where no announcement can be heard', async () => {
    const { drv, macros } = x11se({ word: 'deaf' });
    expect(await drv.saveMacro(macro('T'), 3)).toMatchObject({ ok: true, verified: 'unverified' });
    expect(macros).toHaveLength(1);
    expect((await drv.readMacros()).map((m) => m.name)).toEqual(['T']);
  });

  describe('from Shark Deck 0.3.16 and older, which kept one macro at 11', () => {
    const old = { 'beken8k.macro': macro('Old') };
    it('still lists it on the X8 PRO, on every button given it, until one gets its own', async () => {
      const m = bekenMouse({
        model: 0x08,
        blocks: {},
        answer: () => null,
        pages: 2,
        kept: {
          ...old,
          // Buttons 4 and 5 (slots 5 and 4) both playing 11.
          'beken8k.buttons': [
            2, 3, 4, 0x0d, 0x12, 0x12, 0x3c, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0x0a, 9,
          ].flatMap((a) => [a, 0, a === 0x12 ? 0x11 : 0]),
        },
      });
      const drv = hurried(new beken.Beken8kCableMouse({ descriptor: x8proCable, ...m.ctx }));
      const names = async () => (await drv.readMacros()).map((x) => [x.id, x.name]);
      expect(await names()).toEqual([
        ['onboard-3', 'Old'],
        ['onboard-4', 'Old'],
      ]);
      await drv.saveMacro(macro('New'), 4);
      expect(await names()).toEqual([
        ['onboard-3', 'Old'],
        ['onboard-4', 'New'],
      ]);
      expect(hexOf(m.sent[0]!)).toContain('12 00 0d 12 00 11');
    });

    it('does not list it on the X11 SE, whose button 4 never played it (issue #8)', async () => {
      const { drv } = x11se({ kept: old });
      // As 0.3.16 left button 4: a macro, under button 5's id.
      const b = [2, 3, 4, 1, 1, 0x0d, 0x12, 5, 1, 1, 1, 1, 1, 1, 1, 1, 9, 0x0a];
      Object.assign(drv, {
        readBlock: async () => b.flatMap((a) => [a, 0, a === 0x12 ? 0x11 : 0]),
      });
      expect((await drv.readButtons())[3]).toMatchObject({ actionKey: 'macro' });
      expect(await drv.readMacros()).toEqual([]);
    });
  });
});
