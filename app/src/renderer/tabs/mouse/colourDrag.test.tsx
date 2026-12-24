import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { bridgeTo, liveDevice, settle } from '../../../../test/lib/simDevice';
import { sdMock } from '../../../../test/lib/sdStub';
import { VirtualDriver, virtualDescriptors } from '../../../main/devices/virtual';
import { LightingTab } from '../LightingTab';
import type { TabProps } from '../common';
import { DpiSection } from './DpiSection';

/**
 * Dragged across the colour square, a colour passes through dozens on its way
 * to the one meant. The mouse was written every one of them.
 */
describe('a colour being dragged', () => {
  const open = async (model: string, tab: (p: TabProps) => ReactElement) => {
    const descriptor = virtualDescriptors().find((d) => d.model === model)!;
    bridgeTo(
      new VirtualDriver({
        descriptor: { ...descriptor, simulated: true },
        channel: {} as never,
        onWarning: () => undefined,
      }),
    );
    render(tab({ device: liveDevice(descriptor, `drag-${model}`) }));
    await settle();
  };
  /** The colour field's red channel stepped up: what a drag gives, step by step. */
  const steps = async (n: number) => {
    const red = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Red channel' });
    for (let i = 1; i <= n; i++) {
      await act(async () => {
        fireEvent.change(red, { target: { value: String(i * 10) } });
      });
    }
  };

  it('goes to the mouse once, as it ends up: a DPI stage’s', async () => {
    sdMock.setDpiStages!.mockResolvedValue({ ok: true, verified: 'match' });
    await open('attack-shark-v8', (p) => <DpiSection {...p} />);
    fireEvent.click(document.querySelector('.dpi-stage-list .cpf-trigger')!);
    await steps(5);
    expect(sdMock.setDpiStages).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(sdMock.setDpiStages).toHaveBeenCalled());
    expect(sdMock.setDpiStages).toHaveBeenCalledTimes(1);
    expect(sdMock.setDpiStages!.mock.calls[0]![1][0].color[0]).toBe(50);
  });

  it('goes to the mouse once, as it ends up: its own light’s', async () => {
    sdMock.setLighting!.mockResolvedValue({ ok: true, verified: 'match' });
    await open('attack-shark-x11', (p) => <LightingTab {...p} />);
    fireEvent.click(document.querySelector('.cpf-trigger')!);
    await steps(5);
    expect(sdMock.setLighting).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(sdMock.setLighting).toHaveBeenCalled());
    expect(sdMock.setLighting).toHaveBeenCalledTimes(1);
    expect(sdMock.setLighting!.mock.calls[0]![1].color[0]).toBe(50);
  });
});
