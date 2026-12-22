import { BAFFLE_THICKNESS, DESIGN_W, WAVE_POINTS, type Segment } from './config';

/** Catmull-Rom interpolation of the sampled sand edge. */
export function waveY(x: number): number {
  const pts = WAVE_POINTS;
  let i = 0;
  while (i < pts.length - 2 && pts[i + 1][0] < x) i++;
  const p0 = pts[Math.max(0, i - 1)];
  const p1 = pts[i];
  const p2 = pts[i + 1];
  const p3 = pts[Math.min(pts.length - 1, i + 2)];
  const t = Math.min(1, Math.max(0, (x - p1[0]) / (p2[0] - p1[0])));
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1[1] +
      (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
  );
}

/** Height of the cream highlight band above the sand that the bubbles actually rest on. */
export const GROUND_LIFT = 16;

export function groundY(x: number) {
  return waveY(x) - GROUND_LIFT;
}

export function waveSamples(step = 8): [number, number][] {
  const out: [number, number][] = [];
  for (let x = -40; x <= DESIGN_W + 40; x += step) out.push([x, waveY(x)]);
  return out;
}

export function baffleGeometry(baffles: Segment[]) {
  return baffles.map((b) => {
    const dx = b.x1 - b.x0;
    const dy = b.y1 - b.y0;
    return {
      cx: (b.x0 + b.x1) / 2,
      cy: (b.y0 + b.y1) / 2,
      len: Math.hypot(dx, dy),
      angle: Math.atan2(dy, dx),
      thickness: BAFFLE_THICKNESS,
    };
  });
}
