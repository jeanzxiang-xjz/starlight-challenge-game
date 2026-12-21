import { PALETTE, TIERS, type ColorId, type Palette, type Shape } from '../config';
import { pentagonHolePath, sparklePath, starPath } from './shapes';

type Ctx = CanvasRenderingContext2D;

export interface Sprite {
  canvas: HTMLCanvasElement;
  /** Half extent in design units; draw centered with this size. */
  half: number;
}

const cache = new Map<string, Sprite>();

function hexToRgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function makeCanvas(half: number, ppu: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  const px = Math.max(4, Math.ceil(half * 2 * ppu));
  c.width = px;
  c.height = px;
  const ctx = c.getContext('2d')!;
  ctx.scale(px / (half * 2), px / (half * 2));
  ctx.translate(half, half);
  return [c, ctx];
}

function shapePath(ctx: Ctx, shape: Shape, R: number, begin = true) {
  if (begin) ctx.beginPath();
  if (shape === 'sparkle') {
    sparklePath(ctx, 0, 0, R);
  } else {
    starPath(ctx, 0, R * 0.04, R, 0.57);
    if (shape === 'donut' || shape === 'crown') pentagonHolePath(ctx, 0, R * 0.06, R * 0.3);
  }
}

/**
 * Inner glow: fill everything outside the shape while clipped to the shape, so only
 * the blurred shadow bleeds in. Shadow blur/offset are in device pixels.
 */
function innerShadow(ctx: Ctx, shape: Shape, R: number, color: string, blur: number, ox: number, oy: number) {
  ctx.save();
  shapePath(ctx, shape, R);
  ctx.clip('evenodd');
  ctx.beginPath();
  ctx.rect(-R * 4, -R * 4, R * 8, R * 8);
  shapePath(ctx, shape, R, false);
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetX = ox;
  ctx.shadowOffsetY = oy;
  ctx.fillStyle = '#000';
  ctx.fill('evenodd');
  ctx.restore();
}

function drawJelly(ctx: Ctx, shape: Shape, R: number, p: Palette, ppu: number) {
  // soft contact shadow
  ctx.save();
  ctx.shadowColor = hexToRgba(p.deep, 0.2);
  ctx.shadowBlur = R * 0.3 * ppu;
  ctx.shadowOffsetY = R * 0.07 * ppu;
  shapePath(ctx, shape, R);
  ctx.fillStyle = p.base;
  ctx.fill('evenodd');
  ctx.restore();

  // body gradient: saturated core, slightly deeper bottom-right
  const g = ctx.createLinearGradient(-R * 0.6, -R * 0.8, R * 0.6, R * 0.9);
  g.addColorStop(0, p.light);
  g.addColorStop(0.35, p.base);
  g.addColorStop(1, p.deep);
  shapePath(ctx, shape, R);
  ctx.fillStyle = g;
  ctx.fill('evenodd');

  ctx.save();
  shapePath(ctx, shape, R);
  ctx.clip('evenodd');
  const core = ctx.createRadialGradient(0, R * 0.05, 0, 0, R * 0.05, R);
  core.addColorStop(0, hexToRgba(p.base, 0.9));
  core.addColorStop(0.55, hexToRgba(p.base, 0.35));
  core.addColorStop(1, hexToRgba(p.base, 0));
  ctx.fillStyle = core;
  ctx.fillRect(-R, -R, R * 2, R * 2);
  // velvety grain
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < R * 9; i++) {
    const x = (rnd() * 2 - 1) * R;
    const y = (rnd() * 2 - 1) * R;
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.07)' : hexToRgba(p.deep, 0.07);
    ctx.fillRect(x, y, R * 0.035, R * 0.035);
  }
  ctx.restore();

  // translucent jelly rim (light) + volume (deep, offset)
  innerShadow(ctx, shape, R, 'rgba(255,255,255,0.62)', R * 0.24 * ppu, 0, 0);
  innerShadow(ctx, shape, R, hexToRgba(p.deep, 0.32), R * 0.2 * ppu, -R * 0.05 * ppu, -R * 0.08 * ppu);
  innerShadow(ctx, shape, R, 'rgba(255,255,255,0.5)', R * 0.12 * ppu, R * 0.04 * ppu, R * 0.07 * ppu);

  // feathered edge so the gummy body doesn't read as a hard cut-out
  ctx.save();
  shapePath(ctx, shape, R);
  ctx.lineWidth = R * 0.05;
  ctx.strokeStyle = hexToRgba(p.light, 0.45);
  ctx.shadowColor = hexToRgba(p.light, 0.6);
  ctx.shadowBlur = R * 0.08 * ppu;
  ctx.stroke();
  ctx.restore();

  // specular highlights
  ctx.save();
  shapePath(ctx, shape, R);
  ctx.clip('evenodd');
  const hx = shape === 'sparkle' ? -R * 0.12 : -R * 0.18;
  const hy = shape === 'sparkle' ? -R * 0.3 : -R * 0.36;
  const hl = ctx.createRadialGradient(hx, hy, 0, hx, hy, R * 0.32);
  hl.addColorStop(0, 'rgba(255,255,255,0.75)');
  hl.addColorStop(0.45, 'rgba(255,255,255,0.28)');
  hl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hl;
  ctx.fillRect(-R, -R, R * 2, R * 2);
  if (shape !== 'sparkle') {
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(-R * 0.08, -R * 0.66, R * 0.05, R * 0.11, 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function getPieceSprite(color: ColorId, tier: number, ppu: number): Sprite {
  const q = Math.round(ppu * 8) / 8;
  const key = `p:${color}:${tier}:${q}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const def = TIERS[tier];
  const R = def.radius * def.content;
  const half = R * (def.shape === 'crown' ? 1.45 : 1.25);
  const [canvas, ctx] = makeCanvas(half, q);
  const p = PALETTE[color];

  if (def.shape === 'crown') {
    const aura = ctx.createRadialGradient(0, 0, R * 0.4, 0, 0, half);
    aura.addColorStop(0, 'rgba(255,226,120,0.55)');
    aura.addColorStop(0.6, 'rgba(255,214,110,0.22)');
    aura.addColorStop(1, 'rgba(255,214,110,0)');
    ctx.fillStyle = aura;
    ctx.fillRect(-half, -half, half * 2, half * 2);
  }
  drawJelly(ctx, def.shape, R, p, q);
  if (def.shape === 'crown') {
    ctx.save();
    ctx.lineWidth = R * 0.05;
    ctx.strokeStyle = 'rgba(255,232,150,0.95)';
    ctx.shadowColor = 'rgba(255,200,80,0.9)';
    ctx.shadowBlur = R * 0.12 * q;
    shapePath(ctx, 'crown', R);
    ctx.stroke();
    ctx.restore();
    for (const [x, y, s] of [[R * 0.62, -R * 0.78, 0.2], [-R * 0.85, -R * 0.1, 0.14], [R * 0.9, R * 0.35, 0.12]]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath();
      sparklePath(ctx, 0, 0, R * s);
      ctx.fillStyle = '#fff6cf';
      ctx.shadowColor = 'rgba(255,210,90,1)';
      ctx.shadowBlur = R * 0.1 * q;
      ctx.fill();
      ctx.restore();
    }
  }
  const sprite = { canvas, half };
  cache.set(key, sprite);
  return sprite;
}

export function getBubbleSprite(r: number, ppu: number): Sprite {
  const q = Math.round(ppu * 8) / 8;
  const key = `b:${r}:${q}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const half = r + 3;
  const [canvas, ctx] = makeCanvas(half, q);

  const body = ctx.createRadialGradient(-r * 0.15, -r * 0.2, r * 0.1, 0, 0, r);
  body.addColorStop(0, 'rgba(255,255,255,0.05)');
  body.addColorStop(0.7, 'rgba(255,255,255,0.14)');
  body.addColorStop(0.92, 'rgba(255,255,255,0.42)');
  body.addColorStop(1, 'rgba(255,255,255,0.7)');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // iridescent film
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.lineCap = 'round';
  const film: [string, number, number][] = [
    ['rgba(255,180,205,0.16)', Math.PI * 0.55, Math.PI * 1.05],
    ['rgba(170,210,255,0.16)', Math.PI * 1.85, Math.PI * 2.3],
    ['rgba(255,232,160,0.14)', Math.PI * 1.1, Math.PI * 1.4],
  ];
  for (const [c, a0, a1] of film) {
    ctx.strokeStyle = c;
    ctx.lineWidth = r * 0.1;
    ctx.shadowColor = c;
    ctx.shadowBlur = r * 0.12 * q;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.93, a0, a1);
    ctx.stroke();
  }
  ctx.restore();

  ctx.lineWidth = Math.max(1, r * 0.045);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.arc(0, 0, r - ctx.lineWidth / 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(196,176,130,0.2)';
  ctx.beginPath();
  ctx.arc(0, 0, r + 0.4, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = r * 0.075;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.8, -Math.PI * 0.38, -Math.PI * 0.16);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.arc(Math.cos(-Math.PI * 0.08) * r * 0.8, Math.sin(-Math.PI * 0.08) * r * 0.8, r * 0.04, 0, Math.PI * 2);
  ctx.fill();

  const sprite = { canvas, half };
  cache.set(key, sprite);
  return sprite;
}

const GOLD: Palette = { base: '#ffc93c', light: '#fff09a', deep: '#f0a21e', glow: '#fff2b8' };

export function getGoldStar(R: number, ppu: number): Sprite {
  const q = Math.round(ppu * 8) / 8;
  const key = `g:${R}:${q}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const half = R * 1.3;
  const [canvas, ctx] = makeCanvas(half, q);
  drawJelly(ctx, 'star', R, GOLD, q);
  const sprite = { canvas, half };
  cache.set(key, sprite);
  return sprite;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** 3D yellow gift box with an orange ribbon, sitting in a faint bubble. */
export function getGiftSprite(ppu: number): Sprite {
  const q = Math.round(ppu * 8) / 8;
  const key = `gift:${q}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const half = 30;
  const [canvas, ctx] = makeCanvas(half, q);

  const bubble = ctx.createRadialGradient(-6, -8, 4, 0, 0, 28);
  bubble.addColorStop(0, 'rgba(255,255,255,0.15)');
  bubble.addColorStop(0.85, 'rgba(255,255,255,0.35)');
  bubble.addColorStop(1, 'rgba(255,255,255,0.7)');
  ctx.fillStyle = bubble;
  ctx.beginPath();
  ctx.arc(0, 0, 27, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.save();
  ctx.shadowColor = 'rgba(214,120,30,0.35)';
  ctx.shadowBlur = 4 * q;
  ctx.shadowOffsetY = 2 * q;
  const body = ctx.createLinearGradient(-14, 0, 14, 0);
  body.addColorStop(0, '#ffc43e');
  body.addColorStop(0.55, '#ffb52a');
  body.addColorStop(1, '#f39a1a');
  roundRect(ctx, -13, -3, 26, 20, 4);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.restore();

  const lid = ctx.createLinearGradient(0, -9, 0, 0);
  lid.addColorStop(0, '#ffd86a');
  lid.addColorStop(1, '#ffbf3a');
  roundRect(ctx, -15.5, -9, 31, 8, 3);
  ctx.fillStyle = lid;
  ctx.fill();

  const ribbon = ctx.createLinearGradient(-4, 0, 4, 0);
  ribbon.addColorStop(0, '#ff8a2a');
  ribbon.addColorStop(1, '#f2661a');
  ctx.fillStyle = ribbon;
  ctx.fillRect(-3.5, -9, 7, 26);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(-12, -2, 8, 1.4);

  ctx.fillStyle = '#ff7f24';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.bezierCurveTo(s * 4, -20, s * 15, -19, s * 11, -11);
    ctx.bezierCurveTo(s * 9, -8, s * 4, -8, 0, -9);
    ctx.fill();
  }
  ctx.fillStyle = '#ffa04a';
  ctx.beginPath();
  ctx.ellipse(-5, -14, 2.2, 1.4, -0.6, 0, Math.PI * 2);
  ctx.ellipse(5, -14, 2.2, 1.4, 0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ec5d16';
  ctx.beginPath();
  ctx.ellipse(0, -10, 3.4, 2.8, 0, 0, Math.PI * 2);
  ctx.fill();

  const sprite = { canvas, half };
  cache.set(key, sprite);
  return sprite;
}

export function clearSpriteCache() {
  cache.clear();
}
