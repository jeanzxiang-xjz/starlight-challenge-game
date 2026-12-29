import { DESIGN_W, LAYOUT, PAIR_OFFSET, TIERS, type ColorId } from './config';
import type { Game, Piece } from './game';
import { getBubbleSprite, getGiftSprite, getGoldStar, getPieceSprite, type Sprite } from './render/sprites';
import { baffleGeometry, GROUND_LIFT, waveY } from './world';

type Ctx = CanvasRenderingContext2D;

export class Renderer {
  private ctx: Ctx;
  private bg: HTMLCanvasElement = document.createElement('canvas');
  scale = 1;
  dpr = 1;
  height = 1210;

  constructor(
    private canvas: HTMLCanvasElement,
    private game: Game,
  ) {
    this.ctx = canvas.getContext('2d')!;
  }

  get ppu() {
    return this.scale * this.dpr;
  }

  resize(scale: number, height: number, dpr: number) {
    this.scale = scale;
    this.height = height;
    this.dpr = dpr;
    const w = Math.round(DESIGN_W * this.ppu);
    const h = Math.round(height * this.ppu);
    this.canvas.width = w;
    this.canvas.height = h;
    this.canvas.style.width = `${DESIGN_W}px`;
    this.canvas.style.height = `${height}px`;
    this.bg.width = w;
    this.bg.height = h;
    this.drawBackground();
  }

  /** Re-bakes the static background (sand + baffles), e.g. after a level change. */
  drawBackground() {
    const ctx = this.bg.getContext('2d')!;
    const H = this.height;
    ctx.setTransform(this.ppu, 0, 0, this.ppu, 0, 0);

    const sky = ctx.createLinearGradient(0, 0, 0, 1000);
    sky.addColorStop(0, '#fef9ea');
    sky.addColorStop(0.3, '#fbf6e1');
    sky.addColorStop(1, '#f9f3dc');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, DESIGN_W, H);

    // cream highlight band the bubbles sit on
    const wave = (offset: number) => {
      ctx.beginPath();
      for (let x = -4; x <= DESIGN_W + 4; x += 4) {
        const y = waveY(x) + offset;
        if (x === -4) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    };
    ctx.save();
    wave(-GROUND_LIFT / 2 + 1);
    ctx.lineWidth = GROUND_LIFT - 2;
    ctx.strokeStyle = 'rgba(255,252,243,0.75)';
    ctx.shadowColor = 'rgba(255,255,250,0.9)';
    ctx.shadowBlur = 12 * this.ppu;
    ctx.stroke();
    ctx.restore();

    wave(0);
    ctx.lineTo(DESIGN_W + 4, H + 4);
    ctx.lineTo(-4, H + 4);
    ctx.closePath();
    const sand = ctx.createLinearGradient(0, 940, 0, H);
    sand.addColorStop(0, '#fde3ad');
    sand.addColorStop(0.25, '#fde1a8');
    sand.addColorStop(1, '#fddfa3');
    ctx.fillStyle = sand;
    ctx.fill();
    wave(0.5);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(246,210,150,0.6)';
    ctx.stroke();

    for (const b of baffleGeometry(this.game.level.baffles)) this.drawBaffle(ctx, b.cx, b.cy, b.len, b.thickness, b.angle);
  }

  /** Yellow twisted-rope baffle with diagonal stripes and round ends. */
  private drawBaffle(ctx: Ctx, cx: number, cy: number, len: number, t: number, angle: number) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.save();
    ctx.shadowColor = 'rgba(214,160,40,0.28)';
    ctx.shadowBlur = 5 * this.ppu;
    ctx.shadowOffsetY = 2 * this.ppu;
    ctx.beginPath();
    ctx.roundRect(-len / 2, -t / 2, len, t, t / 2);
    ctx.fillStyle = '#f7c62a';
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-len / 2, -t / 2, len, t, t / 2);
    ctx.clip();
    ctx.fillStyle = '#ffe066';
    for (let x = -len / 2 - t; x < len / 2 + t; x += 9) {
      ctx.beginPath();
      ctx.moveTo(x, t / 2);
      ctx.lineTo(x + 4.2, t / 2);
      ctx.lineTo(x + 4.2 + t * 0.8, -t / 2);
      ctx.lineTo(x + t * 0.8, -t / 2);
      ctx.closePath();
      ctx.fill();
    }
    const shade = ctx.createLinearGradient(0, -t / 2, 0, t / 2);
    shade.addColorStop(0, 'rgba(255,250,210,0.45)');
    shade.addColorStop(0.45, 'rgba(255,240,170,0)');
    shade.addColorStop(1, 'rgba(226,150,20,0.35)');
    ctx.fillStyle = shade;
    ctx.fillRect(-len / 2, -t / 2, len, t);
    ctx.restore();
    ctx.restore();
  }

  render() {
    const ctx = this.ctx;
    const g = this.game;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.bg, 0, 0);
    ctx.setTransform(this.ppu, 0, 0, this.ppu, 0, 0);

    this.drawDangerLine(ctx);
    this.drawProgress(ctx);
    if (!g.battleMode) this.drawGift(ctx);

    ctx.save();
    const s = g.effects.shake + g.charge * 2.6;
    if (s > 0) ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s * 0.6);
    for (const p of g.pieces) this.drawPieceBody(ctx, p);
    this.drawPairLinks(ctx);
    for (const gh of g.ghosts) {
      const k = gh.t / 0.12;
      const e = k * k;
      const x = gh.x + (gh.tx - gh.x) * e;
      const y = gh.y + (gh.ty - gh.y) * e;
      this.drawPiece(ctx, gh.color, gh.tier, x, y, TIERS[gh.tier].radius * (1 - 0.35 * k), gh.angle, 0, 0, 1, 0, 0, 1 - k * 0.6);
    }
    this.drawHeld(ctx);
    g.effects.drawParticles(ctx);
    g.effects.drawPopups(ctx, DESIGN_W);
    ctx.restore();
  }

  private drawDangerLine(ctx: Ctx) {
    const g = this.game;
    const y = LAYOUT.dangerY;
    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 1.6;
    if (g.dangerOn) {
      const pulse = 0.55 + 0.45 * Math.sin(g.time / 110);
      ctx.strokeStyle = `rgba(240,104,84,${0.5 + pulse * 0.45})`;
      ctx.shadowColor = 'rgba(255,110,90,0.8)';
      ctx.shadowBlur = 8 * this.ppu * pulse;
      ctx.lineWidth = 2.4;
    } else {
      ctx.strokeStyle = 'rgba(236,196,140,0.6)';
    }
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(DESIGN_W, y);
    ctx.stroke();
    ctx.restore();
  }

  private drawProgress(ctx: Ctx) {
    const g = this.game;
    const { y, h } = LAYOUT.bar;
    const x0 = g.barX0;
    const x1 = g.barX1;
    const fx = x0 + (x1 - x0) * g.displayProgress;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = h;
    ctx.strokeStyle = 'rgba(247,232,198,0.75)';
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();

    ctx.setLineDash([4, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(232,198,136,0.75)';
    ctx.beginPath();
    ctx.moveTo(Math.max(fx + 6, x0), y);
    ctx.lineTo(x1, y);
    ctx.stroke();
    ctx.setLineDash([]);

    if (fx > x0 + 1) {
      const fill = ctx.createLinearGradient(x0, 0, fx, 0);
      fill.addColorStop(0, '#ffe47a');
      fill.addColorStop(1, '#ffc93a');
      ctx.shadowColor = 'rgba(255,200,60,0.75)';
      ctx.shadowBlur = 8 * this.ppu;
      ctx.strokeStyle = fill;
      ctx.lineWidth = h;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(fx, y);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255,252,220,0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x0 + 2, y - 1.6);
      ctx.lineTo(Math.max(x0 + 2, fx - 2), y - 1.6);
      ctx.stroke();
    }

    const halo = ctx.createRadialGradient(fx, y, 0, fx, y, 42);
    halo.addColorStop(0, 'rgba(255,236,160,0.75)');
    halo.addColorStop(0.45, 'rgba(255,226,140,0.32)');
    halo.addColorStop(1, 'rgba(255,226,140,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(fx, y, 42, 0, Math.PI * 2);
    ctx.fill();
    const star = getGoldStar(15, this.ppu);
    ctx.translate(fx, y);
    ctx.rotate(Math.sin(g.time / 600) * 0.12);
    const pulse = 1 + Math.sin(g.time / 300) * 0.04;
    ctx.scale(pulse, pulse);
    this.blit(ctx, star, 0, 0, 1);
    ctx.restore();
  }

  private drawGift(ctx: Ctx) {
    const g = this.game;
    const { x, y } = LAYOUT.gift;
    ctx.save();
    ctx.translate(x, y);
    if (g.cleared) {
      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 44);
      glow.addColorStop(0, 'rgba(255,220,120,0.7)');
      glow.addColorStop(1, 'rgba(255,220,120,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(Math.sin(g.time / 120) * 0.08);
    }
    this.blit(ctx, getGiftSprite(this.ppu), 0, 0, 1);
    ctx.restore();
  }

  private blit(ctx: Ctx, s: Sprite, x: number, y: number, k: number) {
    const h = s.half * k;
    ctx.drawImage(s.canvas, x - h, y - h, h * 2, h * 2);
  }

  private drawPieceBody(ctx: Ctx, p: Piece) {
    const pos = p.part.position;
    const shiftX = Math.cos(p.sqAngle) * p.r * p.sq * 0.5;
    const shiftY = Math.sin(p.sqAngle) * p.r * p.sq * 0.5;
    const angle = p.part.parent !== p.part ? p.part.angle : p.tilt;
    this.drawPiece(ctx, p.color, p.tier, pos.x + shiftX, pos.y + shiftY, p.r, angle, p.sq, p.sqAngle, p.pop, p.ox, p.oy, 1);
  }

  drawPiece(
    ctx: Ctx,
    color: ColorId,
    tier: number,
    x: number,
    y: number,
    r: number,
    angle: number,
    sq: number,
    sqAngle: number,
    pop: number,
    ox: number,
    oy: number,
    alpha: number,
  ) {
    const base = TIERS[tier].radius;
    const k = (r / base) * pop;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    if (sq !== 0) {
      ctx.rotate(sqAngle);
      ctx.scale(1 - sq, 1 + sq * 0.75);
      ctx.rotate(-sqAngle);
    }
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(angle);
    const res = this.ppu * 1.25;
    this.blit(ctx, getPieceSprite(color, tier, res), 0, 0, k);
    ctx.restore();
    this.blit(ctx, getBubbleSprite(base, res), 0, 0, k);
    ctx.restore();
  }

  /** Gold "x" tying the two halves of a pair. */
  private drawLink(ctx: Ctx, x: number, y: number, angle: number, k = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(k, k);
    ctx.lineCap = 'round';
    for (const a of [Math.PI / 4, -Math.PI / 4]) {
      ctx.save();
      ctx.rotate(a);
      ctx.strokeStyle = '#f2b72a';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-11, 0);
      ctx.lineTo(11, 0);
      ctx.stroke();
      ctx.strokeStyle = '#ffe36a';
      ctx.lineWidth = 3.4;
      ctx.setLineDash([2.6, 2.6]);
      ctx.beginPath();
      ctx.moveTo(-10, -0.4);
      ctx.lineTo(10, -0.4);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawPairLinks(ctx: Ctx) {
    const seen = new Set<number>();
    for (const p of this.game.pieces) {
      const parent = p.part.parent;
      if (parent === p.part || seen.has(parent.id)) continue;
      seen.add(parent.id);
      this.drawLink(ctx, parent.position.x, parent.position.y, parent.angle);
    }
  }

  private drawHeld(ctx: Ctx) {
    const g = this.game;
    if (!g.held) return;
    const bob = Math.sin(g.time / 420) * 1.6;
    const pop = Math.max(0, g.heldPop);
    const y = LAYOUT.heldY + bob;
    const tilt = Math.max(-0.25, Math.min(0.25, (g.heldTargetX - g.heldX) * 0.006));
    if (g.held.kind === 'single') {
      const tier = Math.max(0, Math.min(1, g.held.tier ?? 0));
      const r = TIERS[tier].radius;
      this.drawPiece(ctx, g.held.colors[0], tier, g.heldX, y, r, tilt, 0, 0, pop, 0, 0, 1);
    } else {
      const r = TIERS[0].radius;
      ctx.save();
      ctx.translate(g.heldX, y);
      ctx.rotate(tilt * 0.5);
      ctx.scale(pop, pop);
      this.drawPiece(ctx, g.held.colors[0], 0, -PAIR_OFFSET, 0, r, 0, 0, 0, 1, 0, 0, 1);
      this.drawPiece(ctx, g.held.colors[1], 0, PAIR_OFFSET, 0, r, 0, 0, 0, 1, 0, 0, 1);
      this.drawLink(ctx, 0, 0, 0);
      ctx.restore();
    }
  }
}
