import { describe, expect, it } from 'vitest';
import { crossingAt, curveThrough, downRuns, splitSeg } from './travelCurve';

/** 10 px a millimetre, one sample every 10 px — easy numbers to read. */
const yOf = (mm: number) => mm * 10;
const pts = (mms: number[]) => mms.map((mm, i) => ({ x: i * 10, y: yOf(mm) }));

describe('the travel curve', () => {
  it('cuts a segment into two halves of the same curve', () => {
    const [seg] = curveThrough(pts([0, 3.5]));
    const [a, b] = splitSeg(seg!, 0.4);
    expect(a.p1).toEqual(seg!.p1);
    expect(b.p2).toEqual(seg!.p2);
    expect(a.p2).toEqual(b.p1);
  });

  it('finds where a segment reaches a depth', () => {
    const [seg] = curveThrough(pts([0, 4]));
    const [before] = splitSeg(seg!, crossingAt(seg!, yOf(2)));
    expect(before.p2.y).toBeCloseTo(yOf(2), 6);
  });
});

/**
 * The thick "pressed" line starts and ends where the curve crosses the depth
 * the key changed over at, not at the samples either side: at 60 samples a
 * second a fast stroke is still one sample at the top and the next at the
 * bottom, and the line began halfway down it (the owner's report, 11-29).
 */
describe('where a key was down', () => {
  it('runs from the actuation crossing to the release crossing', () => {
    const mms = [0, 3.5, 3.5, 0];
    const ring = [
      { down: false, edge: 2 },
      { down: true, edge: 2 },
      { down: true, edge: 2 },
      { down: false, edge: 2 },
    ];
    const runs = downRuns(ring, curveThrough(pts(mms)), yOf);
    expect(runs).toHaveLength(1);
    const run = runs[0]!;
    expect(run).toHaveLength(3);
    expect(run[0]!.p1.y).toBeCloseTo(yOf(2), 6);
    expect(run[0]!.p1.x).toBeGreaterThan(0);
    expect(run[0]!.p1.x).toBeLessThan(10);
    expect(run[2]!.p2.y).toBeCloseTo(yOf(2), 6);
    expect(run[2]!.p2.x).toBeGreaterThan(20);
    expect(run[2]!.p2.x).toBeLessThan(30);
  });

  it('lets go where the release point says, not where it fired', () => {
    // Fired at 2.0, lets go at 1.2 on the way up (a shallower release point).
    const mms = [0, 3, 0];
    const ring = [
      { down: false, edge: 2 },
      { down: true, edge: 1.2 },
      { down: false, edge: 2 },
    ];
    const [run] = downRuns(ring, curveThrough(pts(mms)), yOf);
    expect(run![0]!.p1.y).toBeCloseTo(yOf(2), 6);
    expect(run!.at(-1)!.p2.y).toBeCloseTo(yOf(1.2), 6);
  });

  it('starts at the first sample for a key already down there', () => {
    const ring = [
      { down: true, edge: 2 },
      { down: true, edge: 2 },
    ];
    const [run] = downRuns(ring, curveThrough(pts([3, 3.2])), yOf);
    expect(run![0]!.p1).toEqual({ x: 0, y: yOf(3) });
  });

  it('is two runs when rapid trigger lets go and fires again without coming up', () => {
    const mms = [0, 3, 2.6, 3];
    const ring = [
      { down: false, edge: 1.5 },
      { down: true, edge: 2.7 },
      { down: false, edge: 2.9 },
      { down: true, edge: 2.7 },
    ];
    const runs = downRuns(ring, curveThrough(pts(mms)), yOf);
    expect(runs).toHaveLength(2);
    expect(runs[0]!.at(-1)!.p2.y).toBeCloseTo(yOf(2.7), 6);
    expect(runs[1]![0]!.p1.y).toBeCloseTo(yOf(2.9), 6);
  });

  it('is nothing for a key that never went down', () => {
    const ring = [
      { down: false, edge: 2 },
      { down: false, edge: 2 },
    ];
    expect(downRuns(ring, curveThrough(pts([0, 1])), yOf)).toEqual([]);
  });
});
