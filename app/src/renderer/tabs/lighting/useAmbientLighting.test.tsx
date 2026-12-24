import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sdMock } from '../../../../test/lib/sdStub';
import { useAmbientLighting } from './useAmbientLighting';

type Rgb = [number, number, number];

describe('the lighting this computer feeds', () => {
  const capture = vi.fn();
  let start: (typeof sdMock)[string];
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  const follow = (first: { color: Rgb; dazzle?: boolean; on?: boolean }) =>
    renderHook(
      ({ color, dazzle = false, on = true }: typeof first) =>
        useAmbientLighting('kb', 'music', color, on, dazzle),
      { initialProps: first },
    );

  beforeEach(() => {
    start = sdMock.startAmbientLighting!;
    start.mockResolvedValue({ ok: true });
    sdMock.stopAmbientLighting!.mockResolvedValue(undefined);
    capture.mockReset().mockResolvedValue({ getTracks: () => [], getAudioTracks: () => [] });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: capture },
    });
  });

  it('takes a colour or Rainbow applied while it runs, on the same capture', async () => {
    const { rerender } = follow({ color: [255, 0, 0] });
    await settle();
    expect(start).toHaveBeenCalledTimes(1);
    rerender({ color: [255, 0, 0] }); // another array, the same colour
    expect(start).toHaveBeenCalledTimes(1);
    rerender({ color: [0, 0, 255] });
    expect(start).toHaveBeenLastCalledWith('kb', 'music', [0, 0, 255], false);
    rerender({ color: [0, 0, 255], dazzle: true });
    expect(start).toHaveBeenLastCalledWith('kb', 'music', [0, 0, 255], true);
    await settle();
    expect(start).toHaveBeenCalledTimes(3);
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('starts nothing over a colour while it is off', async () => {
    const { rerender } = follow({ color: [255, 0, 0], on: false });
    rerender({ color: [0, 0, 255], on: false });
    await settle();
    expect(start).not.toHaveBeenCalled();
    rerender({ color: [0, 0, 255] });
    await settle();
    rerender({ color: [0, 0, 255], on: false });
    rerender({ color: [9, 9, 9], on: false });
    expect(start).toHaveBeenCalledTimes(1);
  });
});
