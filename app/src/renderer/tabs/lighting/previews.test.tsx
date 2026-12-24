import { act, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { bridgeTo, liveDevice, settle } from '../../../../test/lib/simDevice';
import { VirtualDriver, virtualDescriptors } from '../../../main/devices/virtual';
import { useStore } from '../../state/store';
import { LightingTab } from '../LightingTab';

/** A device's tab stays mounted behind the others, and drew its twenty moving
 *  effect tiles twenty times a second there too. */
it('moves the effect previews only while they can be seen', async () => {
  const running = new Set<unknown>();
  const set = globalThis.setInterval;
  const clear = globalThis.clearInterval;
  vi.stubGlobal('setInterval', (...a: Parameters<typeof set>) => {
    const id = set(...a);
    running.add(id);
    return id;
  });
  vi.stubGlobal('clearInterval', (id: Parameters<typeof clear>[0]) => {
    running.delete(id);
    clear(id);
  });
  const show = (activeTabId: string) => act(() => useStore.setState({ activeTabId }));
  const descriptor = virtualDescriptors().find((d) => d.model === 'attack-shark-r85he')!;
  bridgeTo(
    new VirtualDriver({
      descriptor: { ...descriptor, simulated: true },
      channel: {} as never,
      onWarning: () => undefined,
    }),
  );
  show('device:prev');
  render(<LightingTab device={liveDevice(descriptor, 'prev')} />);
  await settle();
  expect(running.size).toBeGreaterThan(0);
  show('home');
  expect(running.size).toBe(0);
  show('device:prev');
  expect(running.size).toBeGreaterThan(0);
  vi.unstubAllGlobals();
});
