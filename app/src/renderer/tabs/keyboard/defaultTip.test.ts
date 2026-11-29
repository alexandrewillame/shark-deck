import { describe, expect, it } from 'vitest';
import { getT } from '@shared/i18n';
import { KB_FACTORY_RELEASE_MM, releaseDefaultFor } from '@shared/keyboard-travel';
import { VirtualDriver, virtualDescriptors } from '../../../main/devices/virtual';
import { withDefault } from './defaultTip';
import { isFactoryDefault } from './magneticSelection';

/**
 * A setting's default is what Driver v4's reset writes on THAT board (the
 * owner's rule, 2026-11-27), read back on both keyboards: the R85 HE's reset
 * writes a 2.8 mm release, the R98 HE's the actuation point.
 */
describe('defaults', () => {
  it('puts the default on a line of its own under the explanation', () => {
    expect(withDefault(getT('en'), 'How far down.', 2)).toBe('How far down.\nDefault: 2.00 mm');
    expect(withDefault(getT('fr'), 'Jusqu’où.', 0.3)).toBe('Jusqu’où.\nPar défaut : 0.30 mm');
  });

  it('takes the R85 HE’s own release, and the actuation point elsewhere', () => {
    const r85 = virtualDescriptors().find((d) => d.model === 'attack-shark-r85he')!;
    expect(releaseDefaultFor(r85.spec.magnetic)).toBe(KB_FACTORY_RELEASE_MM);
    expect(releaseDefaultFor(undefined)).toBe(2);
  });

  it('opens a simulated R85 HE with every key at its defaults', async () => {
    const r85 = virtualDescriptors().find((d) => d.model === 'attack-shark-r85he')!;
    const vd = new VirtualDriver({
      descriptor: { ...r85, simulated: true },
      channel: {} as never,
      onWarning: () => undefined,
    });
    const keys = (await vd.readMagnetic())!;
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((k) => k.releaseMm === KB_FACTORY_RELEASE_MM)).toBe(true);
    expect(keys.every((k) => isFactoryDefault(k, releaseDefaultFor(r85.spec.magnetic)))).toBe(true);
  });
});
