import { DESIGN_W, LAYOUT, LEVELS, PALETTE, TIERS, type ColorId } from '../config';
import type { Snapshot } from '../net/protocol';
import { baffleGeometry, waveY } from '../world';

type Ctx = CanvasRenderingContext2D;

const CROP_TOP = 168;
const CROP_BOT = 1008;

export function drawMiniBoard(canvas: HTMLCanvasElement, snap: Snapshot | null, levelIndex: number) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = canvas.clientWidth || 134;
  const cssH = canvas.clientHeight || 168;
  const w = Math.max(2, Math.round(cssW * dpr));
  const h = Math.max(2, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const scale = w / DESIGN_W;
  ctx.setTransform(scale, 0, 0, scale, 0, -CROP_TOP * scale);

  const sky = ctx.createLinearGradient(0, CROP_TOP, 0, CROP_BOT);
  sky.addColorStop(0, '#fef9ea');
  sky.addColorStop(1, '#f9f3dc');
  ctx.fillStyle = sky;
  ctx.fillRect(0, CROP_TOP, DESIGN_W, CROP_BOT - CROP_TOP);

  ctx.beginPath();
  for (let x = 0; x <= DESIGN_W; x += 8) {
    const y = waveY(x);
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.lineTo(DESIGN_W, CROP_BOT);
  ctx.lineTo(0, CROP_BOT);
  ctx.closePath();
  ctx.fillStyle = '#fde3ad';
  ctx.fill();

  const lv = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, snap?.lv ?? levelIndex))];
  for (const b of baffleGeometry(lv.baffles)) {
    ctx.save();
    ctx.translate(b.cx, b.cy);
    ctx.rotate(b.angle);
    ctx.fillStyle = '#f7c62a';
    ctx.beginPath();
    ctx.roundRect(-b.len / 2, -b.thickness / 2, b.len, b.thickness, b.thickness / 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.setLineDash([6, 5]);
  ctx.strokeStyle = snap?.ov ? 'rgba(240,104,84,0.85)' : 'rgba(236,196,140,0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, LAYOUT.dangerY);
  ctx.lineTo(DESIGN_W, LAYOUT.dangerY);
  ctx.stroke();
  ctx.restore();

  if (!snap) return;

  if (snap.hk && snap.hc.length) {
    const y = LAYOUT.heldY;
    if (snap.hk === 1) {
      const tier = Math.max(0, Math.min(1, snap.ht ?? 0));
      drawStar(ctx, snap.hc[0], tier, snap.hx, y, TIERS[tier].radius);
    }
    else {
      drawStar(ctx, snap.hc[0], 0, snap.hx - 31, y, TIERS[0].radius);
      drawStar(ctx, snap.hc[1], 0, snap.hx + 31, y, TIERS[0].radius);
    }
  }

  for (const p of snap.ps) drawStar(ctx, p.c, p.t, p.x, p.y, p.r, p.a);
}

function drawStar(ctx: Ctx, color: ColorId, tier: number, x: number, y: number, r: number, angle = 0) {
  const pal = PALETTE[color];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = pal.light;
  ctx.globalAlpha = 0.95;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = Math.max(1.4, r * 0.08);
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.stroke();
  ctx.fillStyle = pal.base;
  ctx.beginPath();
  const spikes = TIERS[Math.max(0, Math.min(2, tier))].shape === 'sparkle' ? 4 : 5;
  const outer = r * 0.62;
  const inner = outer * (spikes === 4 ? 0.28 : 0.45);
  for (let i = 0; i < spikes * 2; i++) {
    const rad = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / spikes;
    const px = Math.cos(a) * rad;
    const py = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  if (tier >= 2) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}
