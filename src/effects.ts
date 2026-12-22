import { PALETTE, type ColorId } from './config';
import { sparklePath } from './render/shapes';

type Ctx = CanvasRenderingContext2D;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  kind: 'spark' | 'dot' | 'ring' | 'flash' | 'wave';
  rot: number;
  vr: number;
  gravity: number;
}

interface Popup {
  x: number;
  y: number;
  t: number;
  text: string;
  combo: number;
}

const SPARK_COLORS = ['#fff3b0', '#ffd75e', '#ffffff', '#ffe9a0'];
const RAINBOW = ['#ff8fb1', '#7fd6ff', '#ffd75e', '#a8f0c6', '#c6a8ff', '#ffb07a'];
const DUST_COLORS = ['#f6dca4', '#fbe8bf', '#efc98a', '#fff6dc'];

export const FONT_CN =
  '"PingFang SC","HarmonyOS Sans SC","MiSans","Noto Sans SC","Noto Sans CJK SC","Source Han Sans SC","Microsoft YaHei",sans-serif';

export class Effects {
  particles: Particle[] = [];
  popups: Popup[] = [];
  shake = 0;

  clear() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  private add(p: Partial<Particle> & { x: number; y: number }) {
    this.particles.push({
      vx: 0,
      vy: 0,
      life: 0,
      max: 0.8,
      size: 6,
      color: '#fff',
      kind: 'spark',
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 6,
      gravity: 0,
      ...p,
    });
  }

  mergeBurst(x: number, y: number, color: ColorId, radius: number, combo: number) {
    const pal = PALETTE[color];
    this.add({ x, y, kind: 'flash', size: radius * 1.6, max: 0.35, color: 'rgba(255,236,160,1)' });
    this.add({ x, y, kind: 'ring', size: radius * 0.9, max: 0.45, color: pal.light, vx: radius * 2.4 });
    const n = 12 + combo * 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      const sp = 120 + Math.random() * 220 + combo * 30;
      const isSpark = i % 2 === 0;
      this.add({
        x: x + Math.cos(a) * radius * 0.5,
        y: y + Math.sin(a) * radius * 0.5,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 60,
        kind: isSpark ? 'spark' : 'dot',
        size: isSpark ? 5 + Math.random() * 6 : 2 + Math.random() * 3,
        color: combo > 1 && Math.random() < 0.5
          ? RAINBOW[(Math.random() * RAINBOW.length) | 0]
          : isSpark ? SPARK_COLORS[(Math.random() * SPARK_COLORS.length) | 0] : pal.light,
        max: 0.5 + Math.random() * 0.45,
        gravity: 260,
      });
    }
    if (combo > 1) this.shake = Math.min(9, 3 + combo * 1.5);
  }

  bigBurst(x: number, y: number, color: ColorId) {
    this.mergeBurst(x, y, color, 90, 4);
    for (let i = 0; i < 3; i++) {
      this.add({ x, y, kind: 'ring', size: 30 + i * 20, max: 0.6 + i * 0.15, color: RAINBOW[i * 2], vx: 420 });
    }
    this.shake = 12;
  }

  /** Shake: sand dust and glitter kicked up from the ground plus a band of light sweeping upward. */
  groundDust(points: [number, number][], power: number) {
    const k = 0.7 + (power - 1) * 0.9;
    for (const [x, y] of points) {
      const isSpark = Math.random() < 0.35;
      this.add({
        x,
        y,
        vx: (Math.random() - 0.5) * 90,
        vy: -(170 + Math.random() * 230) * k,
        kind: isSpark ? 'spark' : 'dot',
        size: isSpark ? 4 + Math.random() * 5 : 2.5 + Math.random() * 3.5,
        color: isSpark ? SPARK_COLORS[(Math.random() * SPARK_COLORS.length) | 0] : DUST_COLORS[(Math.random() * DUST_COLORS.length) | 0],
        max: 0.6 + Math.random() * 0.5,
        gravity: 420,
      });
    }
    const groundMid = points.reduce((s, [, y]) => s + y, 0) / Math.max(1, points.length);
    for (let i = 0; i < (power > 1.45 ? 2 : 1); i++) {
      this.add({ x: 296, y: groundMid - 30, vy: -(520 + 260 * (power - 1)) * (1 - i * 0.25), kind: 'wave', size: 9 + 5 * (power - 1), max: 0.6 + i * 0.12, color: i ? '#ffd27a' : '#fff4c8', rot: 0, vr: 0 });
    }
  }

  twinkle(x: number, y: number) {
    this.add({
      x: x + (Math.random() - 0.5) * 26,
      y: y + (Math.random() - 0.5) * 18,
      vx: (Math.random() - 0.5) * 20,
      vy: -20 - Math.random() * 25,
      kind: 'spark',
      size: 3 + Math.random() * 4,
      color: SPARK_COLORS[(Math.random() * SPARK_COLORS.length) | 0],
      max: 0.7 + Math.random() * 0.4,
    });
  }

  confetti(width: number) {
    for (let i = 0; i < 90; i++) {
      this.add({
        x: Math.random() * width,
        y: -20 - Math.random() * 200,
        vx: (Math.random() - 0.5) * 120,
        vy: 120 + Math.random() * 200,
        kind: Math.random() < 0.6 ? 'spark' : 'dot',
        size: 5 + Math.random() * 7,
        color: RAINBOW[(Math.random() * RAINBOW.length) | 0],
        max: 2.2 + Math.random() * 1.2,
        gravity: 60,
      });
    }
  }

  score(x: number, y: number, points: number, combo: number, chainTotal: number) {
    if (combo >= 2) {
      // one COMBO bubble at a time: the newest chain total replaces earlier popups
      this.popups.length = 0;
      this.popups.push({ x, y: y - 10, t: 0, text: `得分+${chainTotal}`, combo });
    } else {
      this.popups.push({ x, y: y - 20, t: 0, text: `得分+${points}`, combo: 1 });
    }
  }

  update(dt: number) {
    for (const p of this.particles) {
      p.life += dt;
      p.vy += p.gravity * dt;
      p.vx *= Math.exp(-dt * 2.2);
      p.vy *= Math.exp(-dt * 1.2);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
    for (const p of this.popups) p.t += dt;
    this.popups = this.popups.filter((p) => p.t < (p.combo > 1 ? 1.5 : 1.1));
    this.shake *= Math.exp(-dt * 9);
    if (this.shake < 0.05) this.shake = 0;
  }

  drawParticles(ctx: Ctx) {
    for (const p of this.particles) {
      const k = p.life / p.max;
      ctx.save();
      ctx.translate(p.x, p.y);
      if (p.kind === 'flash') {
        const r = p.size * (0.6 + k * 0.6);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        g.addColorStop(0, `rgba(255,248,210,${0.85 * (1 - k)})`);
        g.addColorStop(0.5, `rgba(255,226,140,${0.4 * (1 - k)})`);
        g.addColorStop(1, 'rgba(255,226,140,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'wave') {
        ctx.globalAlpha = (1 - k) * 0.55;
        ctx.strokeStyle = p.color;
        ctx.lineCap = 'round';
        ctx.lineWidth = p.size * (1 - k * 0.6);
        ctx.shadowColor = 'rgba(255,214,120,0.8)';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(-300, 26);
        ctx.quadraticCurveTo(0, -34, 300, 26);
        ctx.stroke();
      } else if (p.kind === 'ring') {
        const r = p.size + p.vx * 0.25 * Math.sqrt(k);
        ctx.globalAlpha = (1 - k) * 0.8;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 4 * (1 - k) + 1;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const fade = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;
        ctx.globalAlpha = Math.max(0, fade);
        ctx.fillStyle = p.color;
        if (p.kind === 'spark') {
          ctx.rotate(p.rot * 0.2);
          ctx.shadowColor = 'rgba(255,210,90,0.9)';
          ctx.shadowBlur = 6;
          ctx.beginPath();
          sparklePath(ctx, 0, 0, p.size * (1 - k * 0.4), 0.18);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  drawPopups(ctx: Ctx, width: number) {
    for (const p of this.popups) {
      if (p.combo > 1) this.drawCombo(ctx, p, width);
      else this.drawScore(ctx, p, width);
    }
  }

  private drawScore(ctx: Ctx, p: Popup, width: number) {
    // scales up in place, lingers, then drifts up a little as it fades (as in the reference)
    const k = p.t / 1.1;
    const rise = k < 0.6 ? 6 * k : 3.6 + 55 * (k - 0.6);
    const alpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    const grow = Math.min(1, p.t / 0.2);
    const scale = grow < 1 ? 0.3 + 0.8 * Math.sin((grow * Math.PI) / 2) : 1.1 - Math.min(1, (p.t - 0.2) / 0.12) * 0.1;
    ctx.save();
    ctx.font = `800 27px ${FONT_CN}`;
    const w = ctx.measureText(p.text).width;
    const x = Math.min(width - w / 2 - 8, Math.max(w / 2 + 8, p.x));
    ctx.translate(x, p.y - rise);
    ctx.scale(scale, scale);
    ctx.globalAlpha = Math.max(0, alpha);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.75);
    glow.addColorStop(0, 'rgba(255,232,150,0.55)');
    glow.addColorStop(1, 'rgba(255,232,150,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-w, -w * 0.6, w * 2, w * 1.2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(255,248,228,0.95)';
    ctx.strokeText(p.text, 0, 0);
    ctx.fillStyle = '#a8692c';
    ctx.fillText(p.text, 0, 0);
    ctx.restore();
  }

  private drawCombo(ctx: Ctx, p: Popup, width: number) {
    const k = p.t / 1.5;
    const appear = Math.min(1, p.t / 0.18);
    const pop = appear < 1 ? 0.3 + appear * 0.95 : 1.25 - Math.min(1, (p.t - 0.18) / 0.15) * 0.25;
    const alpha = k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
    const rise = 34 * k;
    ctx.save();
    // "COMBO" in chunky small caps, outlined brown with a warm glow
    const parts: [string, number][] = [['C', 46], ['OMB', 36], ['O', 46]];
    if (p.combo >= 3) parts.push([` x${p.combo}`, 30]);
    const family = '"Caprasimo","Cooper Black","Georgia",serif';
    let total = 0;
    for (const [s, size] of parts) {
      ctx.font = `400 ${size}px ${family}`;
      total += ctx.measureText(s).width + 1;
    }
    // keep the whole word on screen even at the peak of the pop-in overshoot
    const half = (total + 14) * 0.625;
    const x = Math.min(width - half, Math.max(half, p.x));
    ctx.translate(x, p.y - rise - 26);
    ctx.scale(pop, pop);
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';

    let cx = -total / 2;
    for (const pass of ['glow', 'stroke', 'fill'] as const) {
      cx = -total / 2;
      for (const [s, size] of parts) {
        ctx.font = `400 ${size}px ${family}`;
        if (pass === 'glow') {
          ctx.shadowColor = 'rgba(255,140,70,0.85)';
          ctx.shadowBlur = 14;
          ctx.strokeStyle = 'rgba(214,110,60,0.9)';
          ctx.lineWidth = 12;
          ctx.strokeText(s, cx, 0);
        } else if (pass === 'stroke') {
          ctx.shadowBlur = 0;
          ctx.strokeStyle = '#a9502c';
          ctx.lineWidth = 8;
          ctx.strokeText(s, cx, 0);
        } else {
          const g = ctx.createLinearGradient(0, -size, 0, 0);
          g.addColorStop(0, '#ffffff');
          g.addColorStop(1, '#fff0de');
          ctx.fillStyle = g;
          ctx.fillText(s, cx, 0);
        }
        cx += ctx.measureText(s).width + 1;
      }
    }

    ctx.font = `800 28px ${FONT_CN}`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(255,246,222,0.95)';
    ctx.strokeText(p.text, 0, 34);
    ctx.fillStyle = '#a8692c';
    ctx.fillText(p.text, 0, 34);
    ctx.restore();
  }
}
