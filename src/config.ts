// Design space: 592 px wide, measured 1:1 from the reference recording (592x1280)
// with the iOS status bar (70 px) removed.
export const DESIGN_W = 592;
export const DESIGN_H = 1210;

export const LAYOUT = {
  navY: 51,
  scoreY: 123,
  bar: { x0: 183, x1: 512, y: 123, h: 8 },
  gift: { x: 537, y: 117 },
  heldY: 267,
  dangerY: 336,
  playTop: 170,
  buttonY: 1073,
};

export interface Segment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const BAFFLE_THICKNESS = 14;

// Top edge of the sand, sampled column by column from the recording.
export const WAVE_POINTS: [number, number][] = [
  [-40, 992],
  [0, 980],
  [24, 976],
  [48, 969],
  [72, 961],
  [96, 953],
  [120, 946],
  [144, 942],
  [168, 941],
  [216, 948],
  [264, 964],
  [312, 984],
  [348, 996],
  [384, 1002],
  [408, 1002],
  [432, 997],
  [456, 990],
  [480, 983],
  [504, 975],
  [528, 968],
  [552, 963],
  [576, 960],
  [632, 958],
];

export type ColorId = 'orange' | 'teal' | 'pink' | 'blue' | 'purple';
export const COLORS: ColorId[] = ['orange', 'teal', 'pink', 'blue', 'purple'];

export interface Palette {
  base: string;
  light: string;
  deep: string;
  glow: string;
}

export const PALETTE: Record<ColorId, Palette> = {
  orange: { base: '#fc7b36', light: '#ffb07a', deep: '#e8571f', glow: '#ffd2a8' },
  teal: { base: '#45b6b6', light: '#9fdedb', deep: '#25948f', glow: '#c4efea' },
  pink: { base: '#f7617f', light: '#ffa3b3', deep: '#e03e62', glow: '#ffd0d8' },
  blue: { base: '#5a9ed6', light: '#a6cdf0', deep: '#3b7fc2', glow: '#cfe4f8' },
  purple: { base: '#a690ea', light: '#cfc2f7', deep: '#8169d9', glow: '#e2daf9' },
};

export type Shape = 'sparkle' | 'star' | 'donut';

export interface TierDef {
  radius: number;
  shape: Shape;
  /** Inner star outer radius as a fraction of the bubble radius. */
  content: number;
  /** Points awarded when two of this tier merge. */
  mergeScore: number;
}

// The three forms in the recording. Merging two of the last tier (the third merge up the chain)
// bursts instead of growing, so stars never outgrow the box.
export const TIERS: TierDef[] = [
  { radius: 28, shape: 'sparkle', content: 0.78, mergeScore: 2 },
  { radius: 44, shape: 'star', content: 0.92, mergeScore: 4 },
  { radius: 63, shape: 'donut', content: 0.92, mergeScore: 16 },
];
export const MAX_TIER = TIERS.length - 1;
/** Chance a single held drop is a level-2 star. Pairs stay level-1. Never level-3. */
export const LEVEL2_DROP_CHANCE = 0.3;
/** Stars dropped on the opponent after a third-merge burst. */
export const JAM_ROW_SIZE = 5;

export const PAIR_OFFSET = 31;

export const COMBO_WINDOW_MS = 1100;
export const DROP_COOLDOWN_MS = 520;
export const MERGE_CHAIN_DELAY_MS = 420;
export const DANGER_WARN_MS = 900;
export const DANGER_LOSE_MS = 3200;
export const SHAKE_COOLDOWN_MS = 1000;
/** 震一震 button: shorter presses are taps (power 1); charge then builds until SHAKE_FULL_MS. */
export const SHAKE_TAP_MS = 250;
export const SHAKE_FULL_MS = 850;
/** Kick of a fully charged shake relative to a tap. */
export const SHAKE_MAX_POWER = 1.9;
/** Stars squash this long before the kick lifts them, so the shake reads as squash-and-bounce. */
export const SHAKE_SQUASH_MS = 60;

export interface SeedPiece {
  x: number;
  y: number;
  color: ColorId;
  tier: number;
}

export interface SeedPair {
  x: number;
  y: number;
  colors: [ColorId, ColorId];
  angle?: number;
}

export interface LevelDef {
  name: string;
  target: number;
  /**
   * Every gap between two baffles, a baffle and a side wall, or a baffle and the sand is wider
   * than the largest bubble (126 px + rope), or the baffle is sealed against the wall and slopes
   * away from it, so nothing can wedge for good.
   */
  baffles: Segment[];
  seed: SeedPiece[];
  pairs?: SeedPair[];
  /** Chance that the next held piece is a linked pair. */
  pairChance: number;
  /** Colors the held pieces are drawn from; fewer colors means more merges. */
  colors: ColorId[];
}

const s = (x: number, y: number, color: ColorId, tier: number): SeedPiece => ({ x, y, color, tier });

export const LEVELS: LevelDef[] = [
  {
    name: '初遇星光',
    target: 80,
    baffles: [{ x0: 200, y0: 600, x1: 360, y1: 628 }],
    seed: [
      s(470, 905, 'teal', 2),
      s(372, 930, 'teal', 1),
      s(420, 850, 'teal', 0),
      s(120, 880, 'pink', 2),
      s(236, 895, 'pink', 1),
      s(52, 925, 'orange', 0),
      s(196, 850, 'blue', 0),
      s(300, 915, 'purple', 0),
      s(556, 905, 'blue', 1),
      s(540, 830, 'orange', 1),
      s(30, 870, 'purple', 0),
    ],
    pairChance: 0.12,
    colors: COLORS,
  },
  {
    // the reference layout, pulled in from the walls so the gaps clear a hollow star and lowered a little
    name: '双星滑道',
    target: 130,
    baffles: [
      { x0: 150, y0: 575, x1: 279, y1: 616 },
      { x0: 311, y0: 775, x1: 440, y1: 817 },
    ],
    seed: [
      s(71, 771, 'orange', 1),
      s(27, 832, 'teal', 0),
      s(144, 832, 'blue', 1),
      s(212, 792, 'pink', 0),
      s(250, 882, 'pink', 2),
      s(420, 915, 'purple', 2),
      s(545, 905, 'purple', 1),
      s(46, 908, 'teal', 1),
      s(125, 904, 'pink', 0),
      s(343, 935, 'pink', 1),
      s(490, 850, 'purple', 0),
    ],
    pairChance: 0.15,
    colors: COLORS,
  },
  {
    name: '交错星阵',
    target: 160,
    baffles: [
      { x0: 140, y0: 585, x1: 230, y1: 610 },
      { x0: 452, y0: 600, x1: 380, y1: 625 },
      { x0: 250, y0: 790, x1: 350, y1: 812 },
    ],
    seed: [
      s(60, 886, 'orange', 2),
      s(160, 882, 'orange', 1),
      s(110, 822, 'orange', 0),
      s(510, 896, 'teal', 2),
      s(410, 942, 'teal', 1),
      s(458, 872, 'teal', 0),
      s(300, 900, 'pink', 2),
      s(365, 930, 'purple', 0),
      s(565, 830, 'blue', 0),
      s(30, 800, 'purple', 0),
      s(250, 850, 'blue', 0),
      s(220, 905, 'purple', 1),
    ],
    pairChance: 0.15,
    colors: COLORS,
  },
  {
    name: '星河漏斗',
    target: 210,
    baffles: [
      { x0: -12, y0: 600, x1: 150, y1: 655 },
      { x0: 604, y0: 600, x1: 442, y1: 655 },
    ],
    seed: [
      s(300, 900, 'purple', 2),
      s(200, 885, 'purple', 1),
      s(212, 818, 'purple', 0),
      s(420, 923, 'pink', 2),
      s(520, 912, 'pink', 1),
      s(470, 860, 'pink', 0),
      s(50, 889, 'teal', 2),
      s(575, 900, 'orange', 1),
      s(560, 820, 'blue', 0),
      s(360, 820, 'teal', 0),
    ],
    pairs: [
      { x: 130, y: 830, colors: ['blue', 'orange'] },
    ],
    pairChance: 0.15,
    colors: COLORS,
  },
  {
    name: '终极星光',
    target: 250,
    baffles: [
      { x0: 140, y0: 600, x1: 215, y1: 622 },
      { x0: 452, y0: 600, x1: 377, y1: 622 },
      { x0: -12, y0: 765, x1: 40, y1: 782 },
      { x0: 604, y0: 790, x1: 555, y1: 805 },
    ],
    seed: [
      s(44, 908, 'pink', 1),
      s(151, 866, 'pink', 2),
      s(95, 842, 'pink', 0),
      s(258, 903, 'orange', 1),
      s(365, 920, 'orange', 2),
      s(310, 850, 'orange', 0),
      s(455, 932, 'blue', 1),
      s(545, 905, 'teal', 1),
      s(500, 870, 'teal', 0),
      s(200, 815, 'purple', 0),
    ],
    pairChance: 0.15,
    colors: COLORS,
  },
];
