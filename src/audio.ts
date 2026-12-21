type Ctor = typeof AudioContext;

class SoftSynth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private lastBump = 0;
  muted = false;

  /** Must be called from a user gesture; safe to call repeatedly. */
  unlock() {
    try {
      if (!this.ctx) {
        const C: Ctor | undefined =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext;
        if (!C) return;
        this.ctx = new C();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.55;
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 4;
        this.master.connect(comp).connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    } catch {
      this.ctx = null;
    }
  }

  private ready(): AudioContext | null {
    if (this.muted || !this.ctx || !this.master || this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  /** Pitched blip with a downward/upward glide and soft envelope. */
  private blip(opts: {
    f0: number;
    f1: number;
    dur: number;
    gain: number;
    type?: OscillatorType;
    delay?: number;
    attack?: number;
  }) {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime + (opts.delay ?? 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(opts.f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.f1), t + opts.dur);
    const atk = opts.attack ?? 0.006;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(opts.gain, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    osc.connect(g).connect(this.master!);
    osc.start(t);
    osc.stop(t + opts.dur + 0.02);
  }

  private noise(dur: number, gain: number, freq: number, delay = 0) {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const len = Math.ceil(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(this.master!);
    src.start(t);
  }

  drop() {
    this.blip({ f0: 620, f1: 240, dur: 0.12, gain: 0.22 });
    this.noise(0.05, 0.05, 1800);
  }

  /** Soft squishy collision; strength 0..1. */
  bump(strength: number) {
    const ctx = this.ready();
    if (!ctx) return;
    const now = performance.now();
    if (now - this.lastBump < 45) return;
    this.lastBump = now;
    const s = Math.min(1, strength);
    const base = 150 + Math.random() * 70;
    this.blip({ f0: base * 1.9, f1: base, dur: 0.09 + s * 0.05, gain: 0.05 + s * 0.16, attack: 0.004 });
  }

  merge(tier: number, combo: number) {
    const root = [880, 990, 1110, 1320][Math.min(tier, 3)] * Math.pow(2, Math.min(combo - 1, 6) / 12);
    this.blip({ f0: root * 0.5, f1: root * 0.42, dur: 0.1, gain: 0.18 });
    this.blip({ f0: root, f1: root * 1.02, dur: 0.22, gain: 0.16, type: 'triangle', delay: 0.02 });
    this.blip({ f0: root * 2, f1: root * 2, dur: 0.16, gain: 0.05, delay: 0.03 });
  }

  combo(count: number) {
    const scale = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568];
    const steps = Math.min(3 + count, scale.length);
    for (let i = 0; i < steps; i++) {
      this.blip({ f0: scale[i], f1: scale[i], dur: 0.25, gain: 0.09, type: 'triangle', delay: 0.05 + i * 0.055 });
    }
    this.blip({ f0: scale[steps - 1] * 2, f1: scale[steps - 1] * 2, dur: 0.4, gain: 0.04, delay: 0.05 + steps * 0.055 });
  }

  burst() {
    this.noise(0.4, 0.12, 2600);
    this.combo(3);
  }

  warn() {
    this.blip({ f0: 440, f1: 420, dur: 0.18, gain: 0.08, type: 'triangle' });
    this.blip({ f0: 440, f1: 420, dur: 0.18, gain: 0.08, type: 'triangle', delay: 0.22 });
  }

  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5];
    notes.forEach((f, i) => {
      this.blip({ f0: f, f1: f, dur: 0.3, gain: 0.12, type: 'triangle', delay: i * 0.11 });
      this.blip({ f0: f / 2, f1: f / 2, dur: 0.3, gain: 0.06, delay: i * 0.11 });
    });
  }

  lose() {
    [523.25, 466.16, 392, 329.63].forEach((f, i) =>
      this.blip({ f0: f, f1: f * 0.97, dur: 0.32, gain: 0.1, type: 'triangle', delay: i * 0.16 }),
    );
  }

  click() {
    this.blip({ f0: 900, f1: 600, dur: 0.06, gain: 0.08 });
  }
}

export const sfx = new SoftSynth();
