/**
 * The Test view's travel graph, as curves: the line through a key's samples,
 * and the parts of it where the key was down, cut where it crossed the depth
 * at which it changed over. Pure geometry, in the graph's own pixels.
 */

export interface Pt {
  x: number;
  y: number;
}
/** One cubic Bézier: from `p1` to `p2`, pulled by `c1` and `c2`. */
export interface Seg {
  p1: Pt;
  c1: Pt;
  c2: Pt;
  p2: Pt;
}

/**
 * The curve through `pts` as cubic Béziers, one per gap between samples,
 * using centripetal Catmull-Rom.
 *
 * The graph drew straight segments between samples, and at ~6 samples a second
 * a keypress is four or five points — so a stroke that is physically a smooth
 * curve came out as a spiky polyline whose corners were just the sample
 * instants.
 *
 * Centripetal (alpha = 0.5), not uniform: samples are NOT evenly spaced in x
 * (the poll jitters, and a key at rest is dropped from the ring entirely), and
 * uniform Catmull-Rom overshoots badly where a short segment meets a long one
 * — it puts a control point outside the range of its own neighbours, which on
 * a travel graph reads as the key having gone deeper than it did. Centripetal
 * parameterisation cannot do that.
 */
export function curveThrough(pts: Pt[]): Seg[] {
  const segs: Seg[] = [];
  const dist = (a: Pt, b: Pt) => Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;

    // Knot spacing to the power of alpha/... — the square root IS alpha = 0.5.
    const d1 = Math.sqrt(dist(p0, p1)) || 1e-6;
    const d2 = Math.sqrt(dist(p1, p2)) || 1e-6;
    const d3 = Math.sqrt(dist(p2, p3)) || 1e-6;

    segs.push({
      p1,
      c1: {
        x: p1.x + ((p2.x - p0.x) * d2) / (3 * (d1 + d2)),
        y: p1.y + ((p2.y - p0.y) * d2) / (3 * (d1 + d2)),
      },
      c2: {
        x: p2.x - ((p3.x - p1.x) * d2) / (3 * (d2 + d3)),
        y: p2.y - ((p3.y - p1.y) * d2) / (3 * (d2 + d3)),
      },
      p2,
    });
  }
  return segs;
}

/** SVG path data for consecutive segments. */
export function pathOf(segs: Seg[]): string {
  if (!segs.length) return '';
  const d = [`M ${segs[0]!.p1.x} ${segs[0]!.p1.y}`];
  for (const s of segs) d.push(`C ${s.c1.x} ${s.c1.y} ${s.c2.x} ${s.c2.y} ${s.p2.x} ${s.p2.y}`);
  return d.join(' ');
}

const lerp = (a: Pt, b: Pt, u: number): Pt => ({
  x: a.x + (b.x - a.x) * u,
  y: a.y + (b.y - a.y) * u,
});

/** `s` cut at `u` (0..1): the part before and the part after, on the same curve. */
export function splitSeg(s: Seg, u: number): [Seg, Seg] {
  const q0 = lerp(s.p1, s.c1, u);
  const q1 = lerp(s.c1, s.c2, u);
  const q2 = lerp(s.c2, s.p2, u);
  const r0 = lerp(q0, q1, u);
  const r1 = lerp(q1, q2, u);
  const m = lerp(r0, r1, u);
  return [
    { p1: s.p1, c1: q0, c2: r0, p2: m },
    { p1: m, c1: r1, c2: q2, p2: s.p2 },
  ];
}

/**
 * Where along `s` the curve reaches height `y`, by halving. Its two ends lie
 * either side of `y` — one sample before a press or release, one after — so
 * there is a crossing to find.
 */
export function crossingAt(s: Seg, y: number): number {
  const yAt = (u: number) => {
    const v = 1 - u;
    return (
      v * v * v * s.p1.y + 3 * v * v * u * s.c1.y + 3 * v * u * u * s.c2.y + u * u * u * s.p2.y
    );
  };
  let lo = 0;
  let hi = 1;
  const below = yAt(0) < y;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (yAt(mid) < y === below) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * The parts of a key's curve where it was down, as separate runs.
 *
 * Cut where the curve crosses the depth at which the key changed over
 * (each sample's `edge`, `nextEdge` in rapidTrigger.ts), not at the samples on either side: one sample up at the
 * top and the next down at the bottom is a press that began where the line
 * passed the actuation point, and the thick line used to begin only at that
 * second sample — halfway down the stroke (the owner's report, 11-29).
 */
export function downRuns(
  ring: ReadonlyArray<{ down: boolean; edge: number }>,
  segs: Seg[],
  yOf: (mm: number) => number,
): Seg[][] {
  const runs: Seg[][] = [];
  let run: Seg[] = [];
  const close = () => {
    if (run.length) runs.push(run);
    run = [];
  };
  for (let i = 0; i < segs.length; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    const seg = segs[i]!;
    if (a.down && b.down) run.push(seg);
    else if (!a.down && b.down) {
      close();
      run.push(splitSeg(seg, crossingAt(seg, yOf(a.edge)))[1]);
    } else if (a.down && !b.down) {
      run.push(splitSeg(seg, crossingAt(seg, yOf(a.edge)))[0]);
      close();
    } else close();
  }
  close();
  return runs;
}
