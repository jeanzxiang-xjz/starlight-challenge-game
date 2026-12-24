type Ctor = typeof AudioContext;

const PREFS_KEY = 'starlight-challenge:audio:v1';

/** C major pentatonic, C5 upward: every random sparkle note stays consonant with the music. */
const PENTA = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093];

const NOTE: Record<string, number> = {};
{
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  for (let oct = 1; oct <= 7; oct++) {
    names.forEach((n, i) => (NOTE[`${n}${oct}`] = 440 * Math.pow(2, (i - 9) / 12 + (oct - 4))));
  }
}

// 16-bar music-box loop, eight 8th-note slots per bar ('.' holds). Chords drive bass and pad.
const MELODY = [
  'E5 . G5 . C6 . G5 .', 'A5 . G5 E5 . . C5 .', 'F5 . A5 . C6 . A5 G5', 'G5 . . D5 G5 . B4 .',
  'E5 . G5 . E6 . D6 C6', 'B5 . G5 . E5 . G5 .', 'A5 . C6 A5 F5 . A5 .', 'G5 . F5 . E5 . D5 .',
  'C6 . B5 A5 E5 . A5 .', 'A5 . G5 F5 C5 . F5 .', 'E5 . G5 C6 E6 . D6 .', 'D6 . B5 . G5 . D5 .',
  'F5 A5 C6 . A5 . F5 .', 'G5 B5 D6 . B5 . G5 .', 'E6 . D6 C6 G5 . E5 .', 'C6 . . . G5 . C5 .',
].map((bar) => bar.split(' '));
const CHORDS = [
  ['C3', 'C4', 'E4', 'G4'], ['A2', 'A3', 'C4', 'E4'], ['F2', 'F3', 'A3', 'C4'], ['G2', 'G3', 'B3', 'D4'],
  ['C3', 'C4', 'E4', 'G4'], ['E2', 'E3', 'G3', 'B3'], ['F2', 'F3', 'A3', 'C4'], ['G2', 'G3', 'B3', 'D4'],
  ['A2', 'A3', 'C4', 'E4'], ['F2', 'F3', 'A3', 'C4'], ['C3', 'C4', 'E4', 'G4'], ['G2', 'G3', 'B3', 'D4'],
  ['F2', 'F3', 'A3', 'C4'], ['G2', 'G3', 'B3', 'D4'], ['C3', 'C4', 'E4', 'G4'], ['C3', 'C4', 'E4', 'G4'],
];
const BPM = 104;
/** Music bus level: roughly 8-10 dB under the interaction sounds. */
const MUSIC_LEVEL = 0.1;
const EIGHTH = 60 / BPM / 2;

/** Half a second of 8 kHz silence as a WAV blob URL (keeps the iOS media session alive). */
function silentWavUrl() {
  const samples = 4000;
  const buf = new ArrayBuffer(44 + samples);
  const v = new DataView(buf);
  const str = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  str(36, 'data');
  v.setUint32(40, samples, true);
  new Uint8Array(buf, 44).fill(128);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

interface Prefs {
  music: boolean;
  sfx: boolean;
}

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
    return { music: p.music !== false, sfx: p.sfx !== false };
  } catch {
    return { music: true, sfx: true };
  }
}

interface BlipOpts {
  f0: number;
  f1?: number;
  dur: number;
  gain: number;
  type?: OscillatorType;
  delay?: number;
  attack?: number;
  /** Jelly wobble: vibrato rate (Hz) and depth (fraction of pitch). */
  wobble?: [number, number];
  bus?: AudioNode;
}

class SoftSynth {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicDuck: GainNode | null = null;
  private echo: GainNode | null = null;
  private lastBump = 0;
  private lastAim = 0;
  private chargeVoice: { osc: OscillatorNode; lfo: OscillatorNode; g: GainNode } | null = null;
  private prefs = loadPrefs();
  private hidden = false;

  private musicTimer = 0;
  private nextNoteAt = 0;
  private step = 0;

  get musicOn() {
    return this.prefs.music;
  }
  get sfxOn() {
    return this.prefs.sfx;
  }

  get state(): string {
    return this.ctx?.state ?? 'none';
  }

  /**
   * Call from every user gesture (touchend / click / pointerup / keydown): iOS only lets audio
   * start inside such a handler, and an iOS context can fall back to "suspended" or
   * "interrupted" after a call or a trip to the background. Cheap once audio is running.
   */
  unlock() {
    this.bypassSilentSwitch();
    if (this.ctx && this.ctx.state === 'running') {
      this.startMusic();
      return;
    }
    try {
      if (!this.ctx) {
        const C: Ctor | undefined =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext;
        if (!C) return;
        const ctx = new C();
        this.ctx = ctx;
        ctx.onstatechange = () => {
          if (ctx.state === 'running' && this.pendingCue) {
            const cue = this.pendingCue;
            this.pendingCue = null;
            if (performance.now() - cue.at < 1500) cue.play();
          }
        };
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.ratio.value = 4;
        this.out = ctx.createGain();
        this.out.gain.value = 2;
        this.out.connect(comp).connect(ctx.destination);

        this.sfxBus = ctx.createGain();
        this.sfxBus.gain.value = this.prefs.sfx ? 0.55 : 0;
        this.sfxBus.connect(this.out);

        // music sits well under the effects and dips further when something big happens
        this.musicBus = ctx.createGain();
        this.musicBus.gain.value = this.prefs.music ? MUSIC_LEVEL : 0;
        this.musicDuck = ctx.createGain();
        this.musicDuck.connect(this.musicBus).connect(this.out);

        // dotted-8th echo, darkened each repeat: gives the music box its starry tail
        const delay = ctx.createDelay(1);
        delay.delayTime.value = EIGHTH * 1.5;
        const fb = ctx.createGain();
        fb.gain.value = 0.28;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2600;
        this.echo = ctx.createGain();
        this.echo.gain.value = 0.35;
        this.echo.connect(delay).connect(lp).connect(fb).connect(delay);
        lp.connect(this.musicDuck);
      }
      if (!this.hidden) {
        // a silent buffer started inside the gesture is what older iOS needs to open the output
        const src = this.ctx.createBufferSource();
        src.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        src.connect(this.ctx.destination);
        src.start(0);
        void this.ctx.resume().catch(() => undefined);
      }
      this.startMusic();
    } catch {
      /* keep whatever context exists; the next gesture tries again */
    }
  }

  private silentEl: HTMLAudioElement | null = null;
  private pendingCue: { play: () => void; at: number } | null = null;

  /** Start-of-game jingle. The context is still resuming during the gesture that unlocks it, so wait for it. */
  startCue() {
    const play = () => {
      if (!this.ready()) return;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
        this.blip({ f0: f * 0.75, f1: f, dur: 0.14, gain: 0.12, delay: i * 0.07, wobble: [18, 0.04] }),
      );
      this.blip({ f0: 1567.98, dur: 0.4, gain: 0.06, type: 'triangle', delay: 0.3 });
      this.glitter(8, 0.5, 0.03, 0.3);
    };
    if (this.ctx?.state === 'running') play();
    else this.pendingCue = { play, at: performance.now() };
  }

  /**
   * The iPhone ring/silent switch mutes Web Audio unless the page's audio session plays like
   * media. Safari 17+ exposes that directly; older iOS needs a looping silent <audio> element.
   */
  private bypassSilentSwitch() {
    if ((!this.prefs.music && !this.prefs.sfx) || this.hidden) return;
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) {
      try {
        nav.audioSession.type = 'playback';
      } catch {
        /* unsupported value */
      }
      return;
    }
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!ios) return;
    if (!this.silentEl) {
      const el = document.createElement('audio');
      el.src = silentWavUrl();
      el.loop = true;
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      el.setAttribute('x-webkit-airplay', 'deny');
      this.silentEl = el;
    }
    if (this.silentEl.paused) void this.silentEl.play().catch(() => undefined);
  }

  setMusic(on: boolean) {
    this.prefs.music = on;
    this.savePrefs();
    if (!on && !this.prefs.sfx) this.silentEl?.pause();
    if (on) this.bypassSilentSwitch();
    if (this.ctx && this.musicBus) this.musicBus.gain.setTargetAtTime(on ? MUSIC_LEVEL : 0, this.ctx.currentTime, 0.08);
  }

  setSfx(on: boolean) {
    this.prefs.sfx = on;
    this.savePrefs();
    if (!on && !this.prefs.music) this.silentEl?.pause();
    if (on) this.bypassSilentSwitch();
    if (this.ctx && this.sfxBus) this.sfxBus.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.03);
  }

  /** Silence everything while the page is in the background. */
  setHidden(hidden: boolean) {
    this.hidden = hidden;
    if (hidden) this.silentEl?.pause();
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend().catch(() => undefined);
    else void this.ctx.resume().catch(() => undefined);
  }

  /** A copy of the final mix, for recording a session. */
  captureStream(): MediaStream | null {
    if (!this.ctx || !this.out) return null;
    const dest = this.ctx.createMediaStreamDestination();
    this.out.connect(dest);
    return dest.stream;
  }

  private savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch {
      /* private mode: keep the in-memory preference */
    }
  }

  private ready(): AudioContext | null {
    if (!this.prefs.sfx || !this.ctx || !this.sfxBus || this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  private duck(level: number, hold: number) {
    if (!this.ctx || !this.musicDuck) return;
    const g = this.musicDuck.gain;
    const t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(level, t, 0.03);
    g.setTargetAtTime(1, t + hold, 0.35);
  }

  // ---------------------------------------------------------------- voices

  /** Pitched blip with a glide, soft envelope and optional jelly vibrato. */
  private blip(o: BlipOpts) {
    const ctx = this.ctx;
    if (!ctx) return;
    const bus = o.bus ?? this.sfxBus!;
    const t = ctx.currentTime + (o.delay ?? 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 && o.f1 !== o.f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
    if (o.wobble) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = o.wobble[0];
      depth.gain.setValueAtTime(o.f0 * o.wobble[1], t);
      depth.gain.exponentialRampToValueAtTime(o.f0 * o.wobble[1] * 0.05, t + o.dur);
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + o.dur + 0.02);
    }
    const atk = o.attack ?? 0.006;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    osc.connect(g).connect(bus);
    osc.start(t);
    osc.stop(t + o.dur + 0.02);
  }

  private noise(o: {
    dur: number;
    gain: number;
    freq: number;
    freq1?: number;
    type?: BiquadFilterType;
    q?: number;
    delay?: number;
    tremolo?: number;
    bus?: AudioNode;
  }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + (o.delay ?? 0);
    const len = Math.ceil(ctx.sampleRate * o.dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = 1 - i / len;
      const trem = o.tremolo ? 0.55 + 0.45 * Math.sin((i / ctx.sampleRate) * o.tremolo * Math.PI * 2) : 1;
      d[i] = (Math.random() * 2 - 1) * env * trem;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'bandpass';
    f.frequency.setValueAtTime(o.freq, t);
    if (o.freq1) f.frequency.exponentialRampToValueAtTime(o.freq1, t + o.dur);
    f.Q.value = o.q ?? 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(o.gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f).connect(g).connect(o.bus ?? this.sfxBus!);
    src.start(t);
  }

  /** Music-box tine: bright attack, glassy overtones, long soft tail. */
  private tine(freq: number, when: number, gain: number, bus: AudioNode) {
    const ctx = this.ctx!;
    const partials: [number, number, number][] = [
      [1, 1, 1.1],
      [2.0, 0.32, 0.5],
      [3.01, 0.12, 0.25],
      [5.4, 0.05, 0.12],
    ];
    for (const [mult, amp, dur] of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.frequency.value = freq * mult;
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(gain * amp, when + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      osc.connect(g).connect(bus);
      osc.start(when);
      osc.stop(when + dur + 0.02);
    }
  }

  /** Random pentatonic glitter: a short shower of high chimes. */
  private glitter(count: number, spread: number, gain: number, delay = 0) {
    for (let i = 0; i < count; i++) {
      const f = PENTA[4 + ((Math.random() * (PENTA.length - 4)) | 0)] * (Math.random() < 0.3 ? 2 : 1);
      this.blip({ f0: f, dur: 0.18 + Math.random() * 0.15, gain: gain * (0.6 + Math.random() * 0.4), delay: delay + (i / count) * spread + Math.random() * 0.03 });
    }
  }

  // ---------------------------------------------------------------- background music

  private startMusic() {
    if (!this.ctx || this.musicTimer) return;
    this.nextNoteAt = this.ctx.currentTime + 0.1;
    this.step = 0;
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 30);
  }

  private scheduleMusic() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.musicDuck || !this.echo) return;
    if (this.nextNoteAt < ctx.currentTime - 0.1) this.nextNoteAt = ctx.currentTime + 0.05;
    while (this.nextNoteAt < ctx.currentTime + 0.16) {
      this.playStep(this.step, this.nextNoteAt);
      this.step = (this.step + 1) % (MELODY.length * 8);
      this.nextNoteAt += EIGHTH;
    }
  }

  private playStep(step: number, t: number) {
    const ctx = this.ctx!;
    const bus = this.musicDuck!;
    const bar = (step / 8) | 0;
    const slot = step % 8;
    const chord = CHORDS[bar];

    const note = MELODY[bar][slot];
    if (note !== '.') {
      // a hair of swing and velocity variation keeps the loop from feeling mechanical
      const tt = t + (slot % 2 ? EIGHTH * 0.06 : 0);
      const vel = 0.16 + (slot % 4 === 0 ? 0.05 : 0) + Math.random() * 0.02;
      this.tine(NOTE[note], tt, vel, bus);
      this.tine(NOTE[note], tt, vel * 0.8, this.echo!);
    }

    // soft plucked bass on beats 1 and 3, a passing fifth on the "and" of 4
    if (slot === 0 || slot === 4 || slot === 7) {
      const root = NOTE[chord[0]] * (slot === 7 ? 1.5 : 1);
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = root;
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + 0.35);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(slot === 7 ? 0.12 : 0.22, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (slot === 7 ? 0.2 : 0.45));
      osc.connect(lp).connect(g).connect(bus);
      osc.start(t);
      osc.stop(t + 0.5);
    }

    // warm pad swelling under each bar
    if (slot === 0) {
      for (const n of chord.slice(1)) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.frequency.value = NOTE[n];
        osc.detune.value = (Math.random() - 0.5) * 8;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.028, t + EIGHTH * 3);
        g.gain.linearRampToValueAtTime(0.0001, t + EIGHTH * 8.5);
        osc.connect(g).connect(bus);
        osc.start(t);
        osc.stop(t + EIGHTH * 9);
      }
    }

    // candy-box percussion: tiny kick on 1, shaker ticks on the off-beats
    if (slot === 0) this.blip({ f0: 140, f1: 55, dur: 0.16, gain: 0.16, delay: t - ctx.currentTime, bus });
    if (slot % 2 === 1) this.noise({ dur: 0.04, gain: 0.05, freq: 7500, type: 'highpass', delay: t - ctx.currentTime, bus });
    if (slot === 4 && bar % 2 === 1) this.noise({ dur: 0.09, gain: 0.05, freq: 2200, q: 2, delay: t - ctx.currentTime, bus });

    // now and then a star twinkles across the top of the mix
    if (slot === 6 && Math.random() < 0.35) {
      const base = 4 + ((Math.random() * (PENTA.length - 8)) | 0);
      for (let i = 0; i < 3; i++) this.tine(PENTA[base + i * 2], t + i * EIGHTH * 0.33, 0.05, this.echo!);
    }
  }

  // ---------------------------------------------------------------- interaction sounds

  /** Finger lands on the board: the waiting star perks up. */
  pick() {
    if (!this.ready()) return;
    this.blip({ f0: 330, f1: 560, dur: 0.09, gain: 0.1, wobble: [22, 0.05] });
    this.blip({ f0: 1568, dur: 0.07, gain: 0.025, delay: 0.03 });
  }

  /** Dragging to aim: soft pentatonic ticks that climb from left to right. */
  aim(pos: number) {
    if (!this.ready()) return;
    const now = performance.now();
    if (now - this.lastAim < 55) return;
    this.lastAim = now;
    const f = PENTA[Math.max(0, Math.min(PENTA.length - 1, Math.round(pos * 8)))];
    this.blip({ f0: f, f1: f * 0.98, dur: 0.05, gain: 0.035, type: 'triangle' });
  }

  /** The next star pops into the claw. */
  spawn() {
    if (!this.ready()) return;
    this.blip({ f0: 620, f1: 1040, dur: 0.07, gain: 0.04 });
  }

  drop() {
    if (!this.ready()) return;
    this.blip({ f0: 720, f1: 250, dur: 0.15, gain: 0.18, wobble: [16, 0.04] });
    this.noise({ dur: 0.08, gain: 0.05, freq: 2400, freq1: 900 });
  }

  /** Squishy landing; strength 0..1, bigger stars sound plumper. */
  bump(strength: number, tier = 0) {
    if (!this.ready()) return;
    const now = performance.now();
    if (now - this.lastBump < 45) return;
    this.lastBump = now;
    const s = Math.min(1, strength);
    const base = [250, 190, 140][Math.min(2, tier)] * (0.9 + Math.random() * 0.2);
    this.blip({ f0: base * 1.9, f1: base, dur: 0.1 + s * 0.08, gain: 0.05 + s * 0.15, attack: 0.004, wobble: [14 + s * 10, 0.05 + s * 0.06] });
  }

  /** Two stars become one bigger star; higher tiers and longer chains ring higher and richer. */
  merge(newTier: number, combo: number) {
    if (!this.ready()) return;
    const lift = Math.pow(2, Math.min(combo - 1, 7) * (2 / 12));
    const root = (newTier >= 2 ? 784 : 988) * lift;
    this.blip({ f0: root * 0.42, f1: root * 0.7, dur: 0.13, gain: 0.17, wobble: [18, 0.06] });
    this.blip({ f0: root, f1: root * 1.01, dur: 0.28, gain: 0.14, type: 'triangle', delay: 0.03 });
    this.blip({ f0: root * 1.5, dur: 0.22, gain: 0.06, delay: 0.07 });
    this.blip({ f0: root * 2, dur: 0.18, gain: 0.04, delay: 0.1 });
    if (newTier >= 2) this.blip({ f0: 190, f1: 120, dur: 0.18, gain: 0.12 });
    this.glitter(2 + newTier, 0.18, 0.025, 0.08);
  }

  combo(count: number) {
    if (!this.ready()) return;
    const steps = Math.min(3 + count, 8);
    const start = Math.min(count - 1, 3);
    for (let i = 0; i < steps; i++) {
      const f = PENTA[Math.min(PENTA.length - 1, start + i)];
      this.blip({ f0: f, dur: 0.22, gain: 0.11, type: 'triangle', delay: 0.05 + i * 0.05 });
    }
    if (count >= 3) this.blip({ f0: 600, f1: 1900, dur: 0.28, gain: 0.05, delay: 0.05, wobble: [9, 0.03] });
    if (count >= 4) this.glitter(6, 0.3, 0.03, 0.1 + steps * 0.05);
    this.duck(0.55, 0.5);
  }

  /** Third merge: the big star bursts into light. */
  burst(combo = 1) {
    if (!this.ready()) return;
    this.duck(0.35, 0.9);
    this.blip({ f0: 150, f1: 45, dur: 0.5, gain: 0.26 });
    this.noise({ dur: 0.55, gain: 0.14, freq: 500, freq1: 4200, q: 0.9 });
    this.blip({ f0: 300, f1: 900, dur: 0.18, gain: 0.08, wobble: [20, 0.08] });
    const lift = Math.pow(2, Math.min(combo - 1, 5) / 12);
    [1046.5, 1318.51, 1567.98, 2093].forEach((f, i) =>
      this.blip({ f0: f * lift, dur: 0.6, gain: 0.07, type: 'triangle', delay: 0.06 + i * 0.045 }),
    );
    this.glitter(14, 0.7, 0.035, 0.12);
  }

  /** 震一震 held past a tap: a soft hum that swells and quickens until full charge, then shivers in place. */
  chargeStart(fullIn: number) {
    this.chargeStop();
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(230, t);
    osc.frequency.exponentialRampToValueAtTime(560, t + fullIn);
    const lfo = ctx.createOscillator();
    lfo.frequency.setValueAtTime(8, t);
    lfo.frequency.linearRampToValueAtTime(24, t + fullIn);
    const depth = ctx.createGain();
    depth.gain.value = 0.45;
    const trem = ctx.createGain();
    trem.gain.value = 0.55;
    lfo.connect(depth).connect(trem.gain);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.014, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.07, t + fullIn);
    osc.connect(trem).connect(g).connect(this.sfxBus!);
    osc.start(t);
    lfo.start(t);
    this.chargeVoice = { osc, lfo, g };
  }

  /** Full charge reached: a bright little ping. */
  chargeFull() {
    if (!this.ready()) return;
    this.blip({ f0: 1318.51, f1: 1567.98, dur: 0.16, gain: 0.07, type: 'triangle' });
    this.blip({ f0: 2093, dur: 0.22, gain: 0.035, delay: 0.05 });
  }

  chargeStop() {
    const v = this.chargeVoice;
    if (!v || !this.ctx) return;
    this.chargeVoice = null;
    const t = this.ctx.currentTime;
    const gain = v.g.gain as AudioParam & { cancelAndHoldAtTime?: (t: number) => void };
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(t);
    else gain.cancelScheduledValues(t);
    gain.setTargetAtTime(0.0001, t, 0.02);
    v.osc.stop(t + 0.15);
    v.lfo.stop(t + 0.15);
  }

  /** 震一震 pressed while it is still cooling down: a muted tick. */
  denied() {
    if (!this.ready()) return;
    this.blip({ f0: 320, f1: 250, dur: 0.09, gain: 0.05, type: 'triangle' });
  }

  /** Box shaken: a rattle of wobbling jelly, harder shakes rattle longer and land with a thump. */
  shake(strength: number) {
    if (!this.ready()) return;
    const s = Math.max(0.2, Math.min(1, strength));
    if (s > 0.62) this.blip({ f0: 120, f1: 55, dur: 0.32, gain: 0.12 + 0.12 * (s - 0.62) });
    this.noise({ dur: 0.45, gain: 0.08 + 0.08 * s, freq: 320, type: 'lowpass', q: 0.8, tremolo: 13 });
    this.blip({ f0: 240, f1: 150, dur: 0.4, gain: 0.1 + 0.06 * s, wobble: [11, 0.14] });
    const n = 5 + Math.round(7 * s);
    let t = 0.02;
    for (let i = 0; i < n; i++) {
      const f = 180 + Math.random() * 300;
      this.blip({ f0: f * 1.6, f1: f, dur: 0.08, gain: 0.04 + 0.05 * s, delay: t, wobble: [20, 0.08] });
      t += 0.03 + Math.random() * 0.045;
    }
  }

  /** Stars piling above the line: a worried little "uh-oh". */
  warn() {
    if (!this.ready()) return;
    this.blip({ f0: 560, f1: 540, dur: 0.16, gain: 0.13, type: 'triangle', wobble: [7, 0.02] });
    this.blip({ f0: 430, f1: 380, dur: 0.26, gain: 0.13, type: 'triangle', delay: 0.2, wobble: [7, 0.03] });
  }

  win() {
    if (!this.ready()) return;
    this.duck(0.2, 2.2);
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.51];
    notes.forEach((f, i) => {
      this.blip({ f0: f, dur: 0.3, gain: 0.12, type: 'triangle', delay: i * 0.11 });
      this.blip({ f0: f / 2, dur: 0.3, gain: 0.06, delay: i * 0.11 });
    });
    this.glitter(18, 1.2, 0.035, 0.5);
  }

  lose() {
    if (!this.ready()) return;
    this.duck(0.15, 2.4);
    [523.25, 466.16, 392, 329.63].forEach((f, i) =>
      this.blip({ f0: f, f1: f * (i === 3 ? 0.75 : 0.95), dur: i === 3 ? 0.6 : 0.3, gain: 0.14, type: 'triangle', delay: i * 0.18, wobble: [5.5, i === 3 ? 0.025 : 0.012] }),
    );
  }

  /** Board resets: a quick rewind swoosh into a bright bubbly hello. */
  restart() {
    if (!this.ready()) return;
    this.noise({ dur: 0.28, gain: 0.09, freq: 3200, freq1: 500, q: 1.5 });
    [523.25, 783.99, 1046.5].forEach((f, i) =>
      this.blip({ f0: f * 0.7, f1: f, dur: 0.1, gain: 0.12, delay: 0.2 + i * 0.07, wobble: [20, 0.04] }),
    );
  }

  /** Entering a new level: an upward whoosh into a bright rising arpeggio and a sparkle. */
  levelUp() {
    if (!this.ready()) return;
    this.duck(0.35, 1.2);
    this.noise({ dur: 0.32, gain: 0.07, freq: 600, freq1: 4200, q: 1.2 });
    [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      this.blip({ f0: f * 0.8, f1: f, dur: 0.16, gain: 0.12, type: i % 2 ? 'sine' : 'triangle', delay: 0.18 + i * 0.075, wobble: [16, 0.03] }),
    );
    this.blip({ f0: 1567.98, dur: 0.5, gain: 0.07, type: 'triangle', delay: 0.6, wobble: [6, 0.01] });
    this.glitter(10, 0.6, 0.03, 0.55);
  }

  click() {
    if (!this.ready()) return;
    this.blip({ f0: 900, f1: 600, dur: 0.06, gain: 0.08 });
    this.blip({ f0: 1800, dur: 0.03, gain: 0.02, delay: 0.01 });
  }

  /** 3-2-1 countdown tick; the last beat is brighter. */
  count(n: number) {
    if (!this.ready()) return;
    const f = n <= 0 ? 1046.5 : 523.25 + (3 - n) * 80;
    this.blip({ f0: f, f1: f * 1.02, dur: n <= 0 ? 0.28 : 0.14, gain: 0.12, type: 'triangle' });
  }

  /** Local burst just launched a light干扰 toward the opponent. */
  sendJam() {
    if (!this.ready()) return;
    this.blip({ f0: 420, f1: 980, dur: 0.16, gain: 0.1, wobble: [18, 0.05] });
    this.blip({ f0: 1568, dur: 0.12, gain: 0.04, delay: 0.05 });
  }

  /** Incoming干扰: a short rattle, lighter than 震一震. */
  recvJam() {
    if (!this.ready()) return;
    this.noise({ dur: 0.22, gain: 0.08, freq: 380, type: 'lowpass', q: 0.8, tremolo: 16 });
    this.blip({ f0: 260, f1: 160, dur: 0.2, gain: 0.1, wobble: [14, 0.1] });
  }

  roundWin() {
    if (!this.ready()) return;
    [659.25, 783.99, 1046.5].forEach((f, i) => this.blip({ f0: f, dur: 0.2, gain: 0.11, type: 'triangle', delay: i * 0.08 }));
  }

  roundLose() {
    if (!this.ready()) return;
    this.blip({ f0: 392, f1: 330, dur: 0.22, gain: 0.1, type: 'triangle' });
    this.blip({ f0: 294, f1: 247, dur: 0.28, gain: 0.1, type: 'triangle', delay: 0.16 });
  }
}

export const sfx = new SoftSynth();
