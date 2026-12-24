import { cleanup, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { bridgeTo, liveDevice, settle } from '../../../../test/lib/simDevice';
import { KEYBOARDS_BY_ID } from '../../../main/devices/catalog/keyboards';
import { VirtualDriver } from '../../../main/devices/virtual';
import { clearDeviceCache } from '../../state/deviceCache';
import { KeyRemapSection } from './KeyRemapSection';

const r98 = KEYBOARDS_BY_ID.get(3743)!;
const [FN_F11, FN_F12] = [66, 72]; // Volume -, Volume +

describe('the Fn layer’s legend', () => {
  let board: VirtualDriver;
  beforeEach(() => {
    board = new VirtualDriver({
      descriptor: { ...r98, simulated: true },
      channel: {} as never,
      onWarning: () => undefined,
    });
    bridgeTo(board);
  });
  /** The layer opened afresh: its legend's first two entries, and Reset all. */
  const open = async () => {
    cleanup();
    clearDeviceCache();
    render(<KeyRemapSection device={liveDevice(r98, 'kb')} layer="fn" />);
    await settle();
    const [remapped, factory] = document.querySelectorAll('.kb-legend-item');
    return {
      remapped: remapped!.textContent!.trim(),
      factory: factory!.textContent!.trim(),
      resetAll: !screen.getByRole<HTMLButtonElement>('button', { name: /Reset all/ }).disabled,
    };
  };

  it('has nothing remapped on a board as shipped', async () => {
    const { remapped, factory, resetAll } = await open();
    expect(remapped).toBe('Remapped');
    expect(factory).toMatch(/^Keyboard default \(\d+\)$/);
    expect(resetAll).toBe(false);
  });

  // It said "Remapped (2)" over a board with one key in that colour.
  it('counts the keys drawn as remapped, not one emptied, which Reset all still puts back', async () => {
    await board.setKeyRemap('fn', FN_F12, '00');
    expect(await open()).toMatchObject({ remapped: 'Remapped', resetAll: true });
    await board.setKeyRemap('fn', FN_F11, '04');
    expect(await open()).toMatchObject({ remapped: 'Remapped (1)', resetAll: true });
  });
});
