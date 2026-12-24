import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { bridgeTo, liveDevice, settle } from '../../../../test/lib/simDevice';
import { sdMock } from '../../../../test/lib/sdStub';
import { VirtualDriver, virtualDescriptors } from '../../../main/devices/virtual';
import { DpiSection } from './DpiSection';

/**
 * A stage's number is its place in the mouse's cycle, not its rank by DPI.
 *
 * The X8 PRO's owner set stage 3 above stage 4 (11-27): the tab renamed them
 * 3 <-> 4 and re-sorted the list, while the mouse kept stepping 1, 2, 3, 4 and
 * lighting each stage its own colour — so the highlight went 1, 3, 2… as the
 * DPI button went round.
 */
describe('DPI stages', () => {
  it('are numbered and listed in the mouse’s cycle order, whatever their values', async () => {
    const descriptor = virtualDescriptors().find((d) => d.model === 'attack-shark-x8-pro')!;
    const vd = new VirtualDriver({
      descriptor: { ...descriptor, simulated: true },
      channel: {} as never,
      onWarning: () => undefined,
    });
    const seeded = await vd.readDpiStages();
    const values = [750, 1200, 2400, 1600];
    await vd.setDpiStages(values.map((dpi, i) => ({ ...seeded![i]!, index: i, dpi })));
    bridgeTo(vd);

    const { container } = render(<DpiSection device={liveDevice(descriptor, 'dpi-order')} />);
    await settle();

    const rows = [...container.querySelectorAll('.dpi-stage-list .row')];
    expect(rows.map((r) => r.querySelector('.dpi-stage-pick')!.textContent!.trim())).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
    expect(
      rows.map((r) => (r.querySelector('input[type=number]') as HTMLInputElement).value),
    ).toEqual(values.map(String));

    // On the track, each tick keeps its stage's number and colour…
    const labels = [...container.querySelectorAll<HTMLElement>('.dpi-tick-label')];
    expect(labels.map((l) => l.textContent!.trim())).toEqual(['1', '2', '3', '4']);
    expect(labels.map((l) => l.style.getPropertyValue('--handle-color'))).toEqual(
      seeded!
        .slice(0, 4)
        .map((s) => '#' + s.color.map((c) => c.toString(16).padStart(2, '0')).join('')),
    );
    // …and the labels alternate above and below by place on the track, so
    // 1600 (stage 4, third from the left) is up and 2400 (stage 3) down.
    const side = (n: string) =>
      labels.find((l) => l.textContent!.trim() === n)!.getAttribute('data-side');
    expect(['1', '2', '4', '3'].map(side)).toEqual(['up', 'down', 'up', 'down']);
  });

  // Emptied, the box read 0; only passed through, it wrote every stage again.
  it('takes a typed DPI once, on leaving its box, on the sensor’s steps', async () => {
    const descriptor = virtualDescriptors().find((d) => d.model === 'attack-shark-x8-pro')!;
    const vd = new VirtualDriver({
      descriptor: { ...descriptor, simulated: true },
      channel: {} as never,
      onWarning: () => undefined,
    });
    bridgeTo(vd);
    sdMock.setDpiStages!.mockImplementation((_id: unknown, s: never) => vd.setDpiStages(s));
    const { container } = render(<DpiSection device={liveDevice(descriptor, 'dpi-typed')} />);
    await settle();
    const box = container.querySelector<HTMLInputElement>('.dpi-stage-list input[type=number]')!;
    for (const text of ['', '1', '16', '161', '1613']) {
      fireEvent.change(box, { target: { value: text } });
      expect(box.value).toBe(text);
    }
    await settle();
    expect(sdMock.setDpiStages).not.toHaveBeenCalled();
    fireEvent.blur(box);
    await settle();
    expect(sdMock.setDpiStages).toHaveBeenCalledTimes(1);
    expect((await vd.readDpiStages())![0]!.dpi).toBe(1600);
  });

  // The mouse keeps the number it is on. Taking away a stage before that one
  // gave the number to the next stage, and the mouse changed DPI.
  it.each([
    ['before the one in use', 2, 0, 2400],
    ['in use', 2, 2, 1600],
    ['in use, the last one', 3, 3, 2400],
    ['after the one in use', 1, 3, 1200],
  ])('one taken away %s leaves the mouse on the right DPI', async (_, active, removed, dpi) => {
    const descriptor = virtualDescriptors().find((d) => d.model === 'attack-shark-x8-pro')!;
    const vd = new VirtualDriver({
      descriptor: { ...descriptor, simulated: true },
      channel: {} as never,
      onWarning: () => undefined,
    });
    const seeded = await vd.readDpiStages();
    await vd.setDpiStages(
      [800, 1200, 2400, 1600].map((v, i) => ({ ...seeded![i]!, index: i, dpi: v })),
    );
    await vd.setActiveDpiStage(active);
    bridgeTo(vd);
    sdMock.setDpiStages!.mockImplementation((_id: unknown, s: never) => vd.setDpiStages(s));
    sdMock.setActiveDpiStage!.mockImplementation((_id: unknown, i: number) =>
      vd.setActiveDpiStage(i),
    );

    const live = liveDevice(descriptor, `dpi-remove-${active}-${removed}`);
    const { container } = render(<DpiSection device={{ ...live, activeDpiStage: active }} />);
    await settle();
    const rows = () => [...container.querySelectorAll('.dpi-stage-list .row')];
    fireEvent.click([...rows()[removed]!.querySelectorAll('button')].at(-1)!);
    await settle();

    const stages = (await vd.readDpiStages())!;
    expect(stages).toHaveLength(3);
    const on = (await vd.readActiveDpiStage())!;
    expect(stages[on]!.dpi).toBe(dpi);
    // …and that is the stage the tab shows as the one in use.
    expect(rows().findIndex((r) => r.querySelector('.dpi-stage-pick-dot.is-selected'))).toBe(on);
  });
});
