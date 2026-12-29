import Matter from 'matter-js';
import {
  COLORS,
  COMBO_WINDOW_MS,
  DANGER_LOSE_MS,
  DANGER_WARN_MS,
  DESIGN_W,
  DROP_COOLDOWN_MS,
  JAM_ROW_SIZE,
  LEVEL2_DROP_CHANCE,
  MERGE_CHAIN_DELAY_MS,
  LAYOUT,
  LEVELS,
  MAX_TIER,
  PAIR_OFFSET,
  SHAKE_COOLDOWN_MS,
  SHAKE_MAX_POWER,
  SHAKE_SQUASH_MS,
  TIERS,
  type ColorId,
  type LevelDef,
} from './config';
import { sfx } from './audio';
import { Effects } from './effects';
import { baffleGeometry, groundY, waveSamples } from './world';
import { Renderer } from './renderer';

const { Engine, Bodies, Body, Composite, Events } = Matter;

// Matter treats any contact sliding slower than ~2.45 px/step as "resting" and warm-starts
// near-full friction, so bubbles creep down the baffles instead of sliding off them.

type MBody = Matter.Body;

/** Gravity in design px / s^2 (Matter: gravity.y * scale * 1e6). */
export const GRAVITY = 4300;
const STEP_MS = 1000 / 120;

export interface Piece {
  id: number;
  color: ColorId;
  tier: number;
  part: MBody;
  /** Visual radius currently simulated (grows after a merge). */
  r: number;
  sq: number;
  sqv: number;
  sqAngle: number;
  rest: number;
  ox: number;
  oy: number;
  ovx: number;
  ovy: number;
  pop: number;
  popv: number;
  tilt: number;
  tiltV: number;
  baseTilt: number;
  prevVx: number;
  prevVy: number;
  bornAt: number;
  /** Fresh merge results wait a beat before chaining, so each step of a COMBO reads on screen. */
  mergeReadyAt: number;
  landed: boolean;
  dead: boolean;
}

export interface Ghost {
  color: ColorId;
  tier: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  angle: number;
  t: number;
}

export type Held =
  | { kind: 'single'; colors: [ColorId]; tier?: number }
  | { kind: 'pair'; colors: [ColorId, ColorId] };

export interface JamStar {
  c: ColorId;
  t: number;
  x: number;
  y: number;
}

export interface GameEvents {
  onScore(score: number): void;
  onWin(score: number, elapsedMs: number): void;
  onGameOver(score: number): void;
  onDanger(active: boolean): void;
  /** Third merge burst (+16 before combo). Battle mode uses this to send a light干扰. */
  onBurst?(points: number, color: ColorId): void;
}

// Strong air drag gives the reference's floaty fall: ~615 px/s terminal speed reached in ~0.18 s.
const MATERIAL = {
  restitution: 0.24,
  friction: 0.1,
  frictionStatic: 0.6,
  frictionAir: 0.1,
  density: 0.0012,
  slop: 0.03,
};

function wrapAngle(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export class Game {
  readonly engine: Matter.Engine;
  readonly effects = new Effects();
  readonly renderer: Renderer;
  pieces: Piece[] = [];
  ghosts: Ghost[] = [];

  held: Held | null = null;
  heldX = DESIGN_W / 2;
  heldTargetX = DESIGN_W / 2;
  heldPop = 0;
  heldPopV = 0;
  private nextSpawnAt = 0;
  private lastColors: ColorId[] = [];

  aiming = false;
  score = 0;
  displayProgress = 0;
  combo = 0;
  chainTotal = 0;
  private lastMergeAt = -1e9;
  cleared = false;
  over = false;
  paused = false;
  dangerMs = 0;
  dangerOn = false;
  time = 0;
  levelIndex = 0;
  private levelStartAt = 0;
  /** Play time of the current level (pauses excluded), frozen once it is cleared. */
  clearedAfterMs = 0;
  private baffleBodies: MBody[] = [];
  /** Bumped on every reset so delayed win / game-over callbacks of an abandoned board are dropped. */
  private runId = 0;
  /** Left end of the progress bar; pushed right when the score text grows to 3+ digits. */
  barX0 = LAYOUT.bar.x0;
  /** Right end of the progress bar; pulled left in battle so it stops before the opponent window. */
  barX1 = LAYOUT.bar.x1;
  /** 0..1 while the shake button is being charged; drives the anticipation tremble. */
  charge = 0;
  private lastShakeAt = -1e9;
  private pendingKick: { s: number; bias: number; at: number } | null = null;

  private nextId = 1;
  private candidates: [MBody, MBody][] = [];
  private mergesEnabled = true;
  private accumulator = 0;
  private lastFrame = 0;
  private twinkleT = 0;
  /** Drop-sequence RNG; battle rounds replace Math.random with a shared seed. */
  rng: () => number = Math.random;
  battleMode = false;
  /** Stars created by the latest interfere() call, before any merges. */
  lastJamSpawned = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private events: GameEvents,
    level = 0,
  ) {
    this.levelIndex = Math.max(0, Math.min(LEVELS.length - 1, level));
    this.engine = Engine.create({
      gravity: { x: 0, y: GRAVITY / 1000, scale: 0.001 },
      positionIterations: 10,
      velocityIterations: 8,
    });
    this.renderer = new Renderer(canvas, this);
    this.buildStatics();
    this.buildBaffles();
    Events.on(this.engine, 'collisionStart', (e) => this.onCollision(e.pairs, true));
    Events.on(this.engine, 'collisionActive', (e) => this.onCollision(e.pairs, false));
    this.reset();
  }

  get level(): LevelDef {
    return LEVELS[this.levelIndex];
  }

  get levelCount() {
    return LEVELS.length;
  }

  get elapsedMs() {
    return this.cleared ? this.clearedAfterMs : this.time - this.levelStartAt;
  }

  // ---------------------------------------------------------------- world

  // Matter's setStatic() forces friction 1 / restitution 0, so materials are applied afterwards.
  private static material(b: MBody, friction: number, restitution: number) {
    b.friction = friction;
    b.frictionStatic = friction > 0 ? 0.5 : 0;
    b.restitution = restitution;
    return b;
  }

  private buildStatics() {
    const material = Game.material;
    const statics: MBody[] = [];
    for (const x of [-60, DESIGN_W + 60]) {
      statics.push(material(Bodies.rectangle(x, 400, 120, 2400, { isStatic: true, label: 'wall' }), 0, 0.3));
    }

    // invisible lid at the top of the play area so a hard shake can never fling stars out
    statics.push(material(Bodies.rectangle(DESIGN_W / 2, LAYOUT.playTop - 60, DESIGN_W + 240, 120, { isStatic: true, label: 'lid' }), 0, 0.2));

    // Sand: chain of thick slabs whose top faces trace the wave.
    const pts = waveSamples(12).map(([x]) => [x, groundY(x)] as const);
    const thick = 60;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const ang = Math.atan2(y1 - y0, x1 - x0);
      const len = Math.hypot(x1 - x0, y1 - y0) + 3;
      const mx = (x0 + x1) / 2 - (Math.sin(ang) * thick) / 2;
      const my = (y0 + y1) / 2 + (Math.cos(ang) * thick) / 2;
      const body = Bodies.rectangle(mx, my, len, thick, { isStatic: true, angle: ang, label: 'ground' });
      statics.push(material(body, 0.3, 0.15));
    }
    Composite.add(this.engine.world, statics);
  }

  /**
   * Any non-zero friction on the baffles turns sticky at low speed (warm-started tangent
   * impulses), so they are frictionless and the air drag alone sets the slide speed.
   */
  private buildBaffles() {
    if (this.baffleBodies.length) Composite.remove(this.engine.world, this.baffleBodies);
    this.baffleBodies = baffleGeometry(this.level.baffles).map((b) =>
      Game.material(
        Bodies.rectangle(b.cx, b.cy, b.len, b.thickness, {
          isStatic: true,
          angle: b.angle,
          chamfer: { radius: b.thickness / 2 - 0.5 },
          label: 'baffle',
        }),
        0,
        0.5,
      ),
    );
    Composite.add(this.engine.world, this.baffleBodies);
  }

  /** Swaps in another level's baffles and starting pile; the board starts over from scratch. */
  loadLevel(index: number) {
    this.levelIndex = Math.max(0, Math.min(LEVELS.length - 1, index));
    for (const p of this.pieces) Composite.remove(this.engine.world, Game.owner(p));
    this.pieces = [];
    this.buildBaffles();
    this.renderer.drawBackground();
    this.reset();
  }

  private makePiece(color: ColorId, tier: number, part: MBody): Piece {
    const piece: Piece = {
      id: this.nextId++,
      color,
      tier,
      part,
      r: TIERS[tier].radius,
      sq: 0,
      sqv: 0,
      sqAngle: Math.PI / 2,
      rest: 0,
      ox: 0,
      oy: 0,
      ovx: 0,
      ovy: 0,
      pop: 1,
      popv: 0,
      tilt: 0,
      tiltV: 0,
      baseTilt: (Math.random() - 0.5) * 0.36,
      prevVx: 0,
      prevVy: 0,
      bornAt: this.time,
      mergeReadyAt: 0,
      landed: false,
      dead: false,
    };
    part.plugin = { piece };
    return piece;
  }

  private circle(x: number, y: number, r: number) {
    const b = Bodies.circle(x, y, r, { ...MATERIAL, label: 'piece' }, 40);
    this.slowSpin(b);
    return b;
  }

  /**
   * A bubble's spin is invisible, so single pieces don't rotate physically (rock-steady stacking);
   * the star inside gets a visual roll/wobble spring instead.
   */
  private slowSpin(b: MBody) {
    Body.setInertia(b, Infinity);
  }

  addSingle(color: ColorId, tier: number, x: number, y: number): Piece {
    const b = this.circle(x, y, TIERS[tier].radius);
    const p = this.makePiece(color, tier, b);
    Composite.add(this.engine.world, b);
    this.pieces.push(p);
    return p;
  }

  private addPair(colors: [ColorId, ColorId], x: number, y: number, angle = 0): Piece[] {
    const r = TIERS[0].radius;
    const a = Bodies.circle(x - PAIR_OFFSET, y, r, { ...MATERIAL }, 40);
    const b = Bodies.circle(x + PAIR_OFFSET, y, r, { ...MATERIAL }, 40);
    const parent = Body.create({ parts: [a, b], ...MATERIAL, label: 'pair' });
    Body.setInertia(parent, parent.inertia * 1.6);
    if (angle) Body.setAngle(parent, angle);
    const pa = this.makePiece(colors[0], 0, a);
    const pb = this.makePiece(colors[1], 0, b);
    Composite.add(this.engine.world, parent);
    this.pieces.push(pa, pb);
    return [pa, pb];
  }

  /** The rigid body that owns a piece's circle (the pair compound for linked pieces). */
  static owner(p: Piece): MBody {
    return p.part.parent ?? p.part;
  }

  static isLinked(p: Piece) {
    return p.part.parent !== p.part;
  }

  partner(p: Piece): Piece | null {
    if (!Game.isLinked(p)) return null;
    const parent = p.part.parent;
    for (const part of parent.parts) {
      if (part === parent || part === p.part) continue;
      return (part.plugin as { piece?: Piece }).piece ?? null;
    }
    return null;
  }

  /** Breaks a pair compound, re-creating the surviving half as a free body. */
  private unlink(p: Piece) {
    const parent = p.part.parent;
    const v = Body.getVelocity(parent);
    const av = Body.getAngularVelocity(parent);
    const other = this.partner(p);
    Composite.remove(this.engine.world, parent);
    for (const q of [p, other]) {
      if (!q || q.dead) continue;
      const pos = q.part.position;
      const nb = this.circle(pos.x, pos.y, TIERS[q.tier].radius);
      // sparkles are 4-fold symmetric, so unwind to the nearest quarter turn
      const quarter = Math.PI / 2;
      q.tilt = ((((parent.angle + quarter / 2) % quarter) + quarter) % quarter) - quarter / 2;
      q.baseTilt = q.tilt * 0.4;
      const rx = pos.x - parent.position.x;
      const ry = pos.y - parent.position.y;
      Body.setVelocity(nb, { x: v.x - av * ry, y: v.y + av * rx });
      nb.plugin = { piece: q };
      q.part = nb;
      Composite.add(this.engine.world, nb);
    }
  }

  private removePiece(p: Piece) {
    p.dead = true;
    if (Game.isLinked(p)) this.unlink(p);
    else Composite.remove(this.engine.world, p.part);
  }

  // ---------------------------------------------------------------- lifecycle

  reset() {
    this.runId += 1;
    for (const p of this.pieces) Composite.remove(this.engine.world, Game.owner(p));
    this.pieces = [];
    this.ghosts = [];
    this.effects.clear();
    this.candidates = [];
    this.score = 0;
    this.displayProgress = 0;
    this.combo = 0;
    this.chainTotal = 0;
    this.cleared = false;
    this.over = false;
    this.paused = false;
    this.dangerMs = 0;
    this.setDanger(false);
    this.aiming = false;
    this.held = null;
    this.lastColors = [];
    this.charge = 0;
    this.pendingKick = null;

    for (const s of this.level.seed) this.addSingle(s.color, s.tier, s.x, s.y);
    for (const p of this.level.pairs ?? []) this.addPair(p.colors, p.x, p.y, p.angle);
    this.mergesEnabled = false;
    for (let i = 0; i < 900; i++) Engine.update(this.engine, STEP_MS);
    this.candidates = [];
    this.mergesEnabled = true;
    for (const p of this.pieces) {
      p.landed = true;
      p.bornAt = -10000;
      const v = Body.getVelocity(Game.owner(p));
      p.prevVx = v.x * 60;
      p.prevVy = v.y * 60;
      p.sq = 0;
      p.sqv = 0;
      p.ox = p.oy = p.ovx = p.ovy = 0;
    }
    this.heldX = this.heldTargetX = DESIGN_W / 2;
    this.nextSpawnAt = this.time + 250;
    this.levelStartAt = this.time;
    this.clearedAfterMs = 0;
    this.events.onScore(0);
  }

  start() {
    const loop = (t: number) => {
      const dt = this.lastFrame ? Math.min(0.05, (t - this.lastFrame) / 1000) : 1 / 60;
      this.lastFrame = t;
      this.frame(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private frame(dt: number) {
    if (!this.paused) {
      this.time += dt * 1000;
      this.accumulator += dt * 1000;
      let steps = 0;
      while (this.accumulator >= STEP_MS && steps < 8) {
        if (this.pendingKick && this.time >= this.pendingKick.at) this.applyKick();
        Engine.update(this.engine, STEP_MS);
        this.processMerges();
        this.accumulator -= STEP_MS;
        steps++;
      }
      if (steps === 8) this.accumulator = 0;
      this.updatePieces(dt);
      this.updateHeld(dt);
      this.updateDanger(dt);
      this.updateGhosts(dt);
      this.effects.update(dt);
      const target = Math.min(1, this.score / this.level.target);
      this.displayProgress += (target - this.displayProgress) * (1 - Math.exp(-dt * 5));
      this.twinkleT -= dt;
      if (this.twinkleT <= 0) {
        this.twinkleT = 0.18 + Math.random() * 0.2;
        const bx = this.barX0 + (this.barX1 - this.barX0) * this.displayProgress;
        this.effects.twinkle(bx, LAYOUT.bar.y);
      }
    }
    this.renderer.render();
  }

  // ---------------------------------------------------------------- spawning & input

  private pickColor(exclude?: ColorId): ColorId {
    for (let tries = 0; tries < 10; tries++) {
      const palette = this.level.colors;
      const c = palette[(this.rng() * palette.length) | 0];
      if (c === exclude) continue;
      const recent = this.lastColors.slice(-2);
      if (recent.length === 2 && recent[0] === c && recent[1] === c) continue;
      return c;
    }
    return this.level.colors.find((c) => c !== exclude) ?? 'orange';
  }

  private spawnHeld() {
    if (this.rng() < this.level.pairChance) {
      const a = this.pickColor();
      const b = this.pickColor(a);
      this.held = { kind: 'pair', colors: [a, b] };
      this.lastColors.push(a, b);
    } else {
      const c = this.pickColor();
      const tier = this.rng() < LEVEL2_DROP_CHANCE ? 1 : 0;
      this.held = { kind: 'single', colors: [c], tier };
      this.lastColors.push(c);
    }
    this.lastColors = this.lastColors.slice(-4);
    if (!this.aiming) this.heldTargetX = DESIGN_W / 2;
    this.heldX = this.clampHeldX(this.heldTargetX);
    this.heldPop = 0.3;
    this.heldPopV = 0;
    sfx.spawn();
  }

  heldExtent() {
    if (this.held?.kind === 'pair') return PAIR_OFFSET + TIERS[0].radius;
    const tier = this.held?.kind === 'single' ? (this.held.tier ?? 0) : 0;
    return TIERS[Math.max(0, Math.min(1, tier))].radius;
  }

  private clampHeldX(x: number) {
    const e = this.heldExtent() + 2;
    return Math.min(DESIGN_W - e, Math.max(e, x));
  }

  pointerDown(x: number, y: number) {
    sfx.unlock();
    if (this.over || this.cleared || this.paused || y < LAYOUT.playTop) return false;
    this.aiming = true;
    this.heldTargetX = x;
    this.lastAimTick = x;
    if (this.held) sfx.pick();
    return true;
  }

  private lastAimTick = 0;

  pointerMove(x: number) {
    if (!this.aiming) return;
    this.heldTargetX = x;
    if (this.held && Math.abs(x - this.lastAimTick) > 26) {
      this.lastAimTick = x;
      sfx.aim(this.clampHeldX(x) / DESIGN_W);
    }
  }

  pointerUp(x: number) {
    if (!this.aiming) return;
    this.aiming = false;
    this.heldTargetX = x;
    this.drop();
  }

  pointerCancel() {
    this.aiming = false;
  }

  private drop() {
    if (!this.held || this.over || this.cleared || this.paused || this.heldPop < 0.75) return;
    const x = this.clampHeldX(this.heldTargetX);
    const y = LAYOUT.heldY;
    const tier = this.held.kind === 'single' ? Math.max(0, Math.min(1, this.held.tier ?? 0)) : 0;
    const spawned =
      this.held.kind === 'pair'
        ? this.addPair(this.held.colors, x, y)
        : [this.addSingle(this.held.colors[0], tier, x, y)];
    for (const p of spawned) {
      p.bornAt = this.time;
      p.pop = 1.06;
    }
    // a whisper of the drag direction carries into the fall without hurting tap precision
    const flick = Math.max(-0.6, Math.min(0.6, (x - this.heldX) * 0.006));
    Body.setVelocity(Game.owner(spawned[0]), { x: flick, y: 1.2 });
    this.held = null;
    this.nextSpawnAt = this.time + DROP_COOLDOWN_MS;
    sfx.drop();
  }

  private updateHeld(dt: number) {
    if (!this.held && !this.over && !this.cleared && this.time >= this.nextSpawnAt) this.spawnHeld();
    if (!this.held) return;
    const target = this.clampHeldX(this.heldTargetX);
    this.heldX += (target - this.heldX) * (1 - Math.exp(-dt * 24));
    const acc = -320 * (this.heldPop - 1) - 16 * this.heldPopV;
    this.heldPopV += acc * dt;
    this.heldPop += this.heldPopV * dt;
  }

  // ---------------------------------------------------------------- physics hooks

  private onCollision(pairs: Matter.Pair[], isStart: boolean) {
    for (const pair of pairs) {
      const pa = (pair.bodyA.plugin as { piece?: Piece }).piece;
      const pb = (pair.bodyB.plugin as { piece?: Piece }).piece;
      if (this.mergesEnabled && pa && pb && pa.color === pb.color && pa.tier === pb.tier && !pa.dead && !pb.dead) {
        this.candidates.push([pair.bodyA, pair.bodyB]);
      }
      if (!isStart) {
        this.restContact(pa, pair);
        this.restContact(pb, pair);
        continue;
      }
      const ownerA = pa ? Game.owner(pa) : pair.bodyA;
      const ownerB = pb ? Game.owner(pb) : pair.bodyB;
      const va = Body.getVelocity(ownerA);
      const vb = Body.getVelocity(ownerB);
      const n = pair.collision.normal;
      const impact = Math.abs((va.x - vb.x) * n.x + (va.y - vb.y) * n.y) * 60;
      const support = pair.collision.supports[0] ?? pair.bodyA.position;
      if (pa) this.squash(pa, support, impact);
      if (pb) this.squash(pb, support, impact);
      if (impact > 260 && (pa || pb)) sfx.bump(impact / 2200, Math.max(pa?.tier ?? 0, pb?.tier ?? 0));
    }
  }

  private squash(p: Piece, at: Matter.Vector, impact: number) {
    p.landed = true;
    if (impact < 60) return;
    const pos = p.part.position;
    const ang = Math.atan2(at.y - pos.y, at.x - pos.x);
    const kick = Math.min(5, impact * 0.0056);
    if (kick > Math.abs(p.sqv) * 0.6) p.sqAngle = ang;
    p.sqv += kick;
    p.tiltV += (Math.random() - 0.5) * kick * 3;
  }

  private restContact(p: Piece | undefined, pair: Matter.Pair) {
    if (!p) return;
    const s = pair.collision.supports[0];
    if (!s) return;
    if (s.y > p.part.position.y + p.r * 0.4) p.rest = Math.min(0.06, 0.03 + p.tier * 0.008);
  }

  private processMerges() {
    if (!this.candidates.length) return;
    const list = this.candidates;
    this.candidates = [];
    for (const [ba, bb] of list) {
      const a = (ba.plugin as { piece?: Piece }).piece;
      const b = (bb.plugin as { piece?: Piece }).piece;
      if (!a || !b || a.dead || b.dead || a.part !== ba || b.part !== bb) continue;
      if (a.color !== b.color || a.tier !== b.tier) continue;
      if (this.time < a.mergeReadyAt || this.time < b.mergeReadyAt) continue;
      this.merge(a, b);
    }
  }

  private merge(a: Piece, b: Piece) {
    const pa = a.part.position;
    const pb = b.part.position;
    // Lean the result toward the lower piece so it settles into the pile.
    const wa = pa.y >= pb.y ? 0.62 : 0.38;
    const mx = pa.x * wa + pb.x * (1 - wa);
    const my = pa.y * wa + pb.y * (1 - wa);
    const va = Body.getVelocity(Game.owner(a));
    const vb = Body.getVelocity(Game.owner(b));
    const tier = a.tier;
    const color = a.color;

    for (const p of [a, b]) {
      this.ghosts.push({
        color: p.color,
        tier: p.tier,
        x: p.part.position.x,
        y: p.part.position.y,
        tx: mx,
        ty: my,
        angle: Game.isLinked(p) ? p.part.angle : p.tilt,
        t: 0,
      });
      this.removePiece(p);
    }

    const now = this.time;
    if (now - this.lastMergeAt < COMBO_WINDOW_MS) {
      this.combo += 1;
    } else {
      this.combo = 1;
      this.chainTotal = 0;
    }
    this.lastMergeAt = now;
    const mult = this.combo >= 3 ? 1 + (this.combo - 2) * 0.5 : 1;
    const points = Math.round(TIERS[tier].mergeScore * mult);
    this.chainTotal += points;

    if (tier >= MAX_TIER) {
      this.effects.bigBurst(mx, my, color);
      sfx.burst(this.combo);
      this.nudgeAround(mx, my);
      this.events.onBurst?.(points, color);
    } else {
      const np = this.addSingle(color, tier + 1, mx, my);
      const startR = TIERS[tier].radius;
      Body.scale(np.part, startR / np.r, startR / np.r);
      this.slowSpin(np.part);
      np.r = startR;
      // grows out of a point like the reference, overshooting elastically
      np.pop = 0.25;
      np.popv = 2;
      np.landed = true;
      np.bornAt = now;
      np.mergeReadyAt = now + MERGE_CHAIN_DELAY_MS;
      Body.setVelocity(np.part, { x: (va.x + vb.x) / 2, y: Math.min(0, (va.y + vb.y) / 2) - 1.2 });
      np.prevVx = (va.x + vb.x) * 30;
      np.prevVy = -72;
      this.effects.mergeBurst(mx, my, color, TIERS[tier + 1].radius, this.combo);
      sfx.merge(tier + 1, this.combo);
    }
    if (this.combo >= 2) sfx.combo(this.combo);
    this.effects.score(mx, my - TIERS[Math.min(tier + 1, MAX_TIER)].radius * 0.6, points, this.combo, this.chainTotal);
    this.addScore(points);
  }

  /** Burst shockwave: a soft outward shove that fades with distance and barely lifts anything. */
  private nudgeAround(x: number, y: number) {
    const reach = 190;
    for (const p of this.pieces) {
      if (p.dead) continue;
      const pos = p.part.position;
      const dx = pos.x - x;
      const dy = pos.y - y;
      const d = Math.hypot(dx, dy);
      if (d > reach || d < 1) continue;
      const k = (1 - d / reach) * 3.2;
      const owner = Game.owner(p);
      const v = Body.getVelocity(owner);
      Body.setVelocity(owner, { x: v.x + (dx / d) * k, y: v.y + Math.max(-0.8, (dy / d) * k) });
      p.sqAngle = Math.atan2(dy, dx);
      p.sqv += 1.5 * (1 - d / reach);
    }
  }

  /** Remaining shake cooldown in game time (frozen while paused). */
  shakeCooldownLeft() {
    return Math.max(0, SHAKE_COOLDOWN_MS - (this.time - this.lastShakeAt));
  }

  get canShake() {
    return !this.paused && !this.over && !this.cleared && this.shakeCooldownLeft() <= 0;
  }

  /**
   * Shake the box. `power` runs from 1 (a tap of 震一震) to SHAKE_MAX_POWER (full charge). Stars
   * squash first and the kick lifts them SHAKE_SQUASH_MS later. The held piece is untouched.
   */
  shake(power = 1) {
    if (!this.canShake) return false;
    this.lastShakeAt = this.time;
    const pw = Math.max(1, Math.min(SHAKE_MAX_POWER, power));
    const s = 0.5 * pw;
    this.charge = 0;
    for (const p of this.pieces) {
      if (p.dead) continue;
      p.landed = true;
      p.sqAngle = Math.PI / 2;
      p.sqv += (2.4 + Math.random() * 1.4) * s;
    }
    this.pendingKick = { s, bias: Math.random() * 2 - 1, at: this.time + SHAKE_SQUASH_MS };
    const dust: [number, number][] = [];
    for (let i = 0; i < 26; i++) {
      const x = 12 + Math.random() * (DESIGN_W - 24);
      dust.push([x, groundY(x) + 10]);
    }
    this.effects.groundDust(dust, pw);
    this.effects.shake = Math.max(this.effects.shake, 5 + 9 * (pw - 1));
    sfx.shake(s);
    return true;
  }

  /**
   * Every star gets its own random share and direction around the shake's bias. Per-step speed is
   * capped (about 16 px per 120 Hz step at full power, well under the walls' and sand's thickness),
   * and the lid keeps anything from leaving the box.
   */
  private applyKick() {
    const { s, bias } = this.pendingKick!;
    this.pendingKick = null;
    const maxStep = 14 * s + 3;
    for (const p of this.pieces) {
      if (p.dead) continue;
      const owner = Game.owner(p);
      const jitter = 0.55 + Math.random() * 0.9;
      const side = Math.max(-1, Math.min(1, bias * 0.6 + (Math.random() * 2 - 1)));
      const kx = side * 10 * s * jitter;
      const ky = -(4 + Math.random() * 8) * s * jitter;
      const v = Body.getVelocity(owner);
      let nx = v.x + kx;
      let ny = v.y + ky;
      const m = Math.hypot(nx, ny);
      if (m > maxStep) {
        nx *= maxStep / m;
        ny *= maxStep / m;
      }
      Body.setVelocity(owner, { x: nx, y: ny });
      p.sqAngle = Math.PI / 2;
      p.sqv -= (3 + Math.random() * 2) * s;
      p.tiltV += (Math.random() - 0.5) * 14 * s;
    }
  }

  private addScore(points: number) {
    this.score += points;
    this.events.onScore(this.score);
    if (!this.cleared && !this.over && this.score >= this.level.target) {
      this.clearedAfterMs = this.time - this.levelStartAt;
      this.cleared = true;
      this.held = null;
      this.aiming = false;
      this.dangerMs = 0;
      this.setDanger(false);
      this.effects.confetti(DESIGN_W);
      sfx.win();
      // chain merges still settling in the next moment count toward the shown score
      const run = this.runId;
      window.setTimeout(() => run === this.runId && this.events.onWin(this.score, this.clearedAfterMs), 900);
    }
  }

  // ---------------------------------------------------------------- per-frame jelly

  private updatePieces(dt: number) {
    const K = 440;
    const D = 10.5;
    for (const p of this.pieces) {
      if (p.dead) continue;
      const owner = Game.owner(p);

      const target = TIERS[p.tier].radius;
      if (p.r < target) {
        const startR = TIERS[Math.max(0, p.tier - 1)].radius;
        const nr = Math.min(target, p.r + ((target - startR) * dt) / 0.16);
        Body.scale(p.part, nr / p.r, nr / p.r);
        this.slowSpin(p.part);
        p.r = nr;
      }

      const v = Body.getVelocity(owner);
      const vx = v.x * 60;
      const vy = v.y * 60;
      const speed = Math.hypot(vx, vy);
      // stretch along the direction of travel while flying free
      if (p.rest < 0.004 && speed > 260) {
        p.rest = -Math.min(0.07, (speed - 260) * 0.00012);
        if (Math.abs(p.sqv) < 0.4) p.sqAngle = Math.atan2(vy, vx);
      }
      // charging the shake: stars hunker down and shiver, ready to spring
      if (this.charge > 0) {
        p.rest = Math.max(p.rest, 0.02 + 0.07 * this.charge);
        p.ovx += (Math.random() - 0.5) * 90 * this.charge;
        p.ovy += (Math.random() - 0.5) * 50 * this.charge;
      }

      // squash & stretch spring around a resting compression
      const acc = -K * (p.sq - p.rest) - D * p.sqv;
      p.sqv += acc * dt;
      p.sq += p.sqv * dt;
      p.sq = Math.max(-0.22, Math.min(0.28, p.sq));
      if (Math.abs(p.sqv) < 0.25 && p.rest >= 0) {
        p.sqAngle += wrapAngle(Math.PI / 2 - p.sqAngle) * (1 - Math.exp(-dt * 4));
      }
      p.rest *= Math.exp(-dt * 6);

      // inner star lags behind the bubble: driven by felt acceleration (minus gravity)
      const fx = vx - p.prevVx;
      const fy = vy - p.prevVy - GRAVITY * dt;
      p.prevVx = vx;
      p.prevVy = vy;
      const k2 = 0.085;
      p.ovx += -fx * k2;
      p.ovy += -fy * k2;
      p.ovx += (-900 * p.ox - 20 * p.ovx) * dt;
      p.ovy += (-900 * p.oy - 20 * p.ovy) * dt;
      p.ox += p.ovx * dt;
      p.oy += p.ovy * dt;
      const lim = p.r * 0.13;
      const m = Math.hypot(p.ox, p.oy);
      if (m > lim) {
        p.ox *= lim / m;
        p.oy *= lim / m;
      }

      // star rolls with horizontal motion, then springs back to its resting tilt
      if (!Game.isLinked(p)) {
        p.tiltV += (-38 * (p.tilt - p.baseTilt) - 7 * p.tiltV) * dt;
        p.tilt += (p.tiltV + (vx / p.r) * 0.55) * dt;
      }

      const pacc = -300 * (p.pop - 1) - 15 * p.popv;
      p.popv += pacc * dt;
      p.pop += p.popv * dt;
    }
    if (this.pieces.some((p) => p.dead)) this.pieces = this.pieces.filter((p) => !p.dead);
  }

  private updateGhosts(dt: number) {
    for (const g of this.ghosts) g.t += dt;
    this.ghosts = this.ghosts.filter((g) => g.t < 0.12);
  }

  private setDanger(on: boolean) {
    if (on === this.dangerOn) return;
    this.dangerOn = on;
    this.events.onDanger(on);
    if (on) sfx.warn();
  }

  private updateDanger(dt: number) {
    if (this.over || this.cleared) return;
    let over = false;
    for (const p of this.pieces) {
      if (!p.landed || this.time - p.bornAt < 1200) continue;
      const pos = p.part.position;
      const speed = Body.getSpeed(Game.owner(p)) * 60;
      if (pos.y - p.r < LAYOUT.dangerY && speed < 240) {
        over = true;
        break;
      }
    }
    if (over) this.dangerMs += dt * 1000;
    else this.dangerMs = Math.max(0, this.dangerMs - dt * 2000);
    this.setDanger(this.dangerMs > DANGER_WARN_MS);
    if (this.dangerMs > DANGER_LOSE_MS) {
      this.over = true;
      this.held = null;
      this.aiming = false;
      this.setDanger(false);
      sfx.lose();
      const run = this.runId;
      window.setTimeout(() => run === this.runId && this.events.onGameOver(this.score), 450);
    }
  }

  /** Compact board state for the opponent mini-window. Physics stays local. */
  snapshot() {
    return {
      lv: this.levelIndex,
      sc: this.score,
      tg: this.level.target,
      ov: this.over,
      cl: this.cleared,
      hx: Math.round(this.heldX),
      hk: (!this.held ? 0 : this.held.kind === 'single' ? 1 : 2) as 0 | 1 | 2,
      ht: this.held?.kind === 'single' ? (this.held.tier ?? 0) : 0,
      hc: this.held ? [...this.held.colors] : [],
      ps: this.pieces
        .filter((p) => !p.dead)
        .map((p) => ({
          x: Math.round(p.part.position.x),
          y: Math.round(p.part.position.y),
          r: Math.round(p.r),
          c: p.color,
          t: p.tier,
          a: Math.round((Game.isLinked(p) ? p.part.angle : p.tilt) * 100) / 100,
        })),
    };
  }

  /**
   * Build a jam row without touching the shared drop RNG, so battle drop order stays aligned.
   * The burst message carries this row to the opponent.
   */
  makeJamRow(): JamStar[] {
    const n = JAM_ROW_SIZE;
    const margin = 54;
    const span = DESIGN_W - margin * 2;
    const row: JamStar[] = [];
    for (let i = 0; i < n; i++) {
      const tier = Math.random() < LEVEL2_DROP_CHANCE ? 1 : 0;
      const color = COLORS[(Math.random() * COLORS.length) | 0];
      const base = margin + (span * i) / (n - 1);
      const jitter = (Math.random() * 2 - 1) * 9;
      const r = TIERS[tier].radius;
      const x = Math.min(DESIGN_W - r - 6, Math.max(r + 6, base + jitter));
      const y = LAYOUT.playTop + r + 4 + (i % 2) * 28;
      row.push({ c: color, t: tier, x: Math.round(x), y: Math.round(y) });
    }
    return row;
  }

  /**
   * Incoming battle干扰: a light board tremble plus a row of stars falling in from the top.
   * New stars keep the normal drop grace, so the overflow timer does not start while they fall.
   */
  interfere(row: JamStar[]) {
    if (this.over || this.cleared) return;
    this.effects.shake = Math.max(this.effects.shake, 4.2);
    const maxStep = 6.5;
    for (const p of this.pieces) {
      if (p.dead) continue;
      p.landed = true;
      p.sqAngle = Math.PI / 2;
      p.sqv += 1.1 + Math.random() * 0.6;
      const owner = Game.owner(p);
      const v = Body.getVelocity(owner);
      let nx = v.x + (Math.random() * 2 - 1) * 2.4;
      let ny = v.y - (1.2 + Math.random() * 1.6);
      const m = Math.hypot(nx, ny);
      if (m > maxStep) {
        nx *= maxStep / m;
        ny *= maxStep / m;
      }
      Body.setVelocity(owner, { x: nx, y: ny });
    }
    this.lastJamSpawned = 0;
    for (const star of row) {
      const tier = Math.max(0, Math.min(1, star.t | 0));
      const piece = this.addSingle(star.c, tier, star.x, star.y);
      piece.bornAt = this.time;
      piece.landed = false;
      piece.pop = 1.08;
      Body.setVelocity(piece.part, { x: 0, y: 1.1 });
      this.lastJamSpawned++;
    }
    sfx.recvJam();
  }
}
