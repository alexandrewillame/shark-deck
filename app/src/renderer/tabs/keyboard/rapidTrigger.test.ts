import { describe, expect, it } from 'vitest';
import { judgeKey, nextEdge, rtInitial, rtStep, rtThresholds, type RtConfig } from './rapidTrigger';

const CFG: RtConfig = { actuationMm: 1.5, pressMm: 0.3, releaseMm: 0.3 };

/** Run a depth trace and return the press/release edges it produced. */
function trace(depths: number[], cfg = CFG) {
  let s = rtInitial();
  const edges: string[] = [];
  for (const d of depths) {
    const next = rtStep(s, d, cfg);
    if (next.down !== s.down) edges.push(`${next.down ? 'press' : 'release'}@${d}`);
    s = next;
  }
  return { edges, state: s };
}

describe('rapid trigger', () => {
  it('fires when the key passes the actuation point', () => {
    expect(trace([0, 0.5, 1.4, 1.6]).edges).toEqual(['press@1.6']);
  });

  it('releases after rising `releaseMm` from the deepest point, NOT at the actuation point', () => {
    // Down to 3.0, then back up. 3.0 - 0.3 = 2.7 releases — well below the
    // 1.5 mm actuation point, which is the entire point of rapid trigger.
    const { edges } = trace([0, 2.0, 3.0, 2.8, 2.7]);
    expect(edges).toEqual(['press@2', 'release@2.7']);
  });

  it('re-fires after falling `pressMm` from the shallowest point, still deep in the stroke', () => {
    const { edges } = trace([0, 3.0, 2.7, 2.6, 2.9]);
    // press at 3.0, release at 2.7 (3.0-0.3), then re-press at 2.9 (2.6+0.3).
    expect(edges).toEqual(['press@3', 'release@2.7', 'press@2.9']);
  });

  it('does several presses per stroke — a plain threshold does one', () => {
    const depths = [0, 2.5, 2.2, 2.5, 2.2, 2.5, 0];
    const rt = trace(depths).edges.filter((e) => e.startsWith('press'));
    expect(rt.length).toBe(3);

    // The same trace with RT effectively off (huge sensitivities) fires once.
    const plain = trace(depths, { actuationMm: 1.5, pressMm: 9, releaseMm: 9 }).edges.filter((e) =>
      e.startsWith('press'),
    );
    expect(plain.length).toBe(1);
  });

  it('disarms once the key returns above the actuation point', () => {
    const { state } = trace([0, 2.0, 0.2]);
    expect(state.armed).toBe(false);
    expect(state.down).toBe(false);
  });

  it('a partial lift smaller than the sensitivity does not release', () => {
    expect(trace([0, 3.0, 2.85]).edges).toEqual(['press@3']);
  });

  describe('thresholds the diagram draws', () => {
    it('has none before the key is armed', () => {
      expect(rtThresholds(rtInitial(), CFG)).toEqual({ releaseAt: null, pressAt: null });
    });

    it('tracks the deepest point while down', () => {
      const { state } = trace([0, 2.0, 3.2]);
      expect(rtThresholds(state, CFG).releaseAt).toBeCloseTo(2.9, 6);
    });

    it('tracks the shallowest point while up', () => {
      const { state } = trace([0, 3.0, 2.6]);
      expect(rtThresholds(state, CFG).pressAt).toBeCloseTo(2.9, 6);
    });

    it('never reports a release threshold above the top of travel', () => {
      const { state } = trace([0, 1.6], { actuationMm: 1.5, pressMm: 0.3, releaseMm: 9 });
      expect(rtThresholds(state, { actuationMm: 1.5, pressMm: 0.3, releaseMm: 9 }).releaseAt).toBe(
        0,
      );
    });
  });
});

/**
 * Whether a press counts, as the Test view and the Keys view's switch drawing
 * both judge it - one function, so the two can never disagree.
 */
describe('judgeKey', () => {
  const run = (depths: number[], k: Parameters<typeof judgeKey>[2]) => {
    let s = rtInitial();
    return depths.map((d) => (s = judgeKey(s, d, k, 0.2)).down);
  };

  it('is down past the actuation point, and up again above the release point', () => {
    const k = { actuationMm: 2.0, releaseMm: 1.5 };
    expect(run([1.0, 2.1, 1.8, 1.6, 1.4, 2.0], k)).toEqual([false, true, true, true, false, true]);
  });

  it('holds a key whose release point is deeper than its actuation, as the board does', () => {
    // The R85 HE's own default: 2.0 mm actuation, a 2.8 mm release. Taken
    // literally the key would let go at once while still held at 2.5 mm.
    const k = { actuationMm: 2.0, releaseMm: 2.8 };
    expect(run([2.1, 2.5, 2.7, 2.2, 1.9], k)).toEqual([true, true, true, true, false]);
  });

  it('follows rapid trigger when it is on', () => {
    const k = { actuationMm: 1.5, rapidTrigger: true, rtPressMm: 0.3, rtReleaseMm: 0.3 };
    // Down past 1.5, deeper to 3.0, up 0.3 releases at 2.7 - far below the
    // actuation point - and down 0.3 again fires.
    expect(run([1.6, 3.0, 2.7, 3.0], k)).toEqual([true, true, false, true]);
  });
});

/**
 * Where a key changes over next: the Test graph cuts its thick "pressed" line
 * there, between two samples (the owner's report, 2026-11-29).
 */
describe('nextEdge', () => {
  const judge = (depths: number[], k: Parameters<typeof judgeKey>[2]) => {
    let s = rtInitial();
    for (const d of depths) s = judgeKey(s, d, k, 0.2);
    return nextEdge(s, k, 0.2);
  };

  it('is the actuation point for a key that is up, and its release point once down', () => {
    const k = { actuationMm: 2, releaseMm: 1.6 };
    expect(judge([0.5], k)).toBe(2);
    expect(judge([0.5, 2.4], k)).toBe(1.6);
  });

  it('lets go at the actuation point when the release point is deeper (the R85 HE default)', () => {
    expect(judge([2.4], { actuationMm: 2, releaseMm: 2.8 })).toBe(2);
  });

  it('follows the key with rapid trigger: from the deepest point down, the shallowest up', () => {
    const k = { actuationMm: 1.5, rapidTrigger: true, rtPressMm: 0.3, rtReleaseMm: 0.3 };
    // Not armed yet: the first press is at the actuation point.
    expect(judge([0.4], k)).toBe(1.5);
    // Down at 3.0: lets go 0.3 above it.
    expect(judge([1.6, 3.0], k)).toBeCloseTo(2.7);
    // Let go at 2.7, risen to 2.2: fires again 0.3 below that.
    expect(judge([1.6, 3.0, 2.7, 2.2], k)).toBeCloseTo(2.5);
  });

  it('never lets a rapid-trigger key go below its actuation point', () => {
    // Deepest 1.7, release 0.3 would be 1.4 — above the actuation point the
    // key is released anyway, so that is where it changes over.
    const k = { actuationMm: 1.5, rapidTrigger: true, rtPressMm: 0.3, rtReleaseMm: 0.3 };
    expect(judge([1.6, 1.7], k)).toBe(1.5);
  });
});
