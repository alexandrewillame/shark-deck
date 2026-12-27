import { describe, expect, it } from 'vitest';
import { supportPlan } from './support';
import { CONFIRMED } from './catalog/confirmed';
import { CATALOG } from './catalog';
import { KEYBOARDS_BY_ID } from './catalog/keyboards';
import { bekenMouseRoster } from './catalog/beken-mice';
import { shinetekRoster } from './catalog/shinetek-keyboards';

/**
 * One recording must be enough: the plan Shark Deck asks an owner for covers
 * what the model lacks and every setting it shows that no recording of it
 * confirmed (catalog/confirmed.ts).
 */

const byModel = (model: string) =>
  [...CATALOG, ...bekenMouseRoster()].find((d) => d.model === model)!;

describe('supportPlan', () => {
  it('asks nothing of a model checked on real hardware', () => {
    expect(supportPlan(byModel('attack-shark-r85he'))).toBeUndefined();
    expect(supportPlan(byModel('attack-shark-v8'))).toBeUndefined();
  });

  it('asks a recorded model only for what its recordings did not cover', () => {
    const x11 = supportPlan(byModel('attack-shark-x11'))!;
    expect(x11.record).toEqual(['start', 'macro']);
    expect(x11.unconfirmed).toEqual(['macros']);
    // the X8 PRO: every setting recorded, its media keys the last (issue #1)
    expect(supportPlan(byModel('attack-shark-x8-pro'))).toBeUndefined();
  });

  it('asks an X98 owner for what the first recording left out', () => {
    for (const d of shinetekRoster()) {
      expect(supportPlan(d)!.record).toEqual(['start', 'key', 'macro', 'debounce']);
    }
  });

  it('asks a model no one recorded for what only its own recording shows', () => {
    const x65 = KEYBOARDS_BY_ID.get(2268)!; // a vendor slot map, nothing recorded
    const plan = supportPlan(x65)!;
    expect(plan.gaps).toEqual([]);
    expect(plan.record[0]).toBe('start');
    // What this model offers: its ranges, effects and switches.
    for (const w of ['light', 'act', 'rt', 'dz', 'sw', 'poll']) expect(plan.record, w).toContain(w);
    // How a change goes on the wire, the same on every board of its command
    // set: confirmed by the R85 HE (hardware) and the R98 HE (its recording).
    for (const w of ['key', 'perkey', 'dks', 'mt', 'snap', 'macro', 'profile', 'opt'])
      expect(plan.record, w).not.toContain(w);
    expect(plan.unconfirmed).toEqual(expect.arrayContaining(['lighting', 'actuation', 'switches']));
    // no knob on this board: nothing asked about one
    expect(plan.record).not.toContain('knob');
  });

  it('asks the R98 HE for nothing more, once its recordings covered everything', () => {
    const r98 = KEYBOARDS_BY_ID.get(3743)!;
    // its slot map is its recording's (catalog/recorded-keymaps.ts)
    expect(r98.spec.keyMatrix?.layoutStatus).toBe('certain');
    expect(CONFIRMED[r98.model]).toBe('all');
    expect(supportPlan(r98)?.unconfirmed ?? []).toEqual([]);
  });
});
