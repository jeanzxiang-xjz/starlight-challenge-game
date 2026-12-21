type Ctx = CanvasRenderingContext2D;

interface Pt {
  x: number;
  y: number;
}

/** Polygon with every corner rounded by a quadratic curve through the vertex. */
function roundedPolygon(ctx: Ctx, pts: Pt[], rounding: (i: number) => number) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const t = rounding(i);
    const a = { x: cur.x + (prev.x - cur.x) * t, y: cur.y + (prev.y - cur.y) * t };
    const b = { x: cur.x + (next.x - cur.x) * t, y: cur.y + (next.y - cur.y) * t };
    if (i === 0) ctx.moveTo(a.x, a.y);
    else ctx.lineTo(a.x, a.y);
    ctx.quadraticCurveTo(cur.x, cur.y, b.x, b.y);
  }
  ctx.closePath();
}

/** Chubby five-point gummy star, point up. */
export function starPath(ctx: Ctx, cx: number, cy: number, R: number, innerRatio = 0.56) {
  const pts: Pt[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? R : R * innerRatio;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  roundedPolygon(ctx, pts, (i) => (i % 2 === 0 ? 0.3 : 0.22));
}

/** Pentagon hole used by the "donut" stars, drawn counter-clockwise for even-odd fills. */
export function pentagonHolePath(ctx: Ctx, cx: number, cy: number, r: number) {
  const pts: Pt[] = [];
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 - (i * 2 * Math.PI) / 5;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  roundedPolygon(ctx, pts, () => 0.26);
}

/** Four-point sparkle with concave sides. */
export function sparklePath(ctx: Ctx, cx: number, cy: number, R: number, pinch = 0.34) {
  const back = R * 0.16;
  const half = R * 0.12;
  const sides = [];
  for (let i = 0; i < 4; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 2;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const tip = { x: cx + dx * R, y: cy + dy * R };
    const bx = tip.x - dx * back;
    const by = tip.y - dy * back;
    sides.push({
      tip,
      before: { x: bx + dy * half, y: by - dx * half },
      after: { x: bx - dy * half, y: by + dx * half },
      mid: a + Math.PI / 4,
    });
  }
  ctx.moveTo(sides[0].before.x, sides[0].before.y);
  for (let i = 0; i < 4; i++) {
    const s = sides[i];
    const n = sides[(i + 1) % 4];
    ctx.quadraticCurveTo(s.tip.x, s.tip.y, s.after.x, s.after.y);
    const c = { x: cx + Math.cos(s.mid) * R * pinch, y: cy + Math.sin(s.mid) * R * pinch };
    ctx.quadraticCurveTo(c.x, c.y, n.before.x, n.before.y);
  }
  ctx.closePath();
}
