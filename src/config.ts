// Design space: 592 px wide, measured 1:1 from the reference recording (592x1280)
// with the iOS status bar (70 px) removed.
export const DESIGN_W = 592;
export const DESIGN_H = 1210;

export const TARGET_SCORE = 300;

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
export const BAFFLES: Segment[] = [
  { x0: 113, y0: 532, x1: 242, y1: 573 },
  { x0: 326, y0: 732, x1: 455, y1: 774 },
];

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

export const PAIR_OFFSET = 31;
export const PAIR_CHANCE = 0.2;

export const COMBO_WINDOW_MS = 1100;
export const DROP_COOLDOWN_MS = 520;
export const MERGE_CHAIN_DELAY_MS = 420;
export const DANGER_WARN_MS = 900;
export const DANGER_LOSE_MS = 3200;
export const SHAKE_COOLDOWN_MS = 1000;

export interface SeedPiece {
  x: number;
  y: number;
  color: ColorId;
  tier: number;
}

// Starting pile, transcribed from the first frame of the recording.
export const SEED_PILE: SeedPiece[] = [
  { x: 46, y: 679, color: 'teal', tier: 1 },
  { x: 122, y: 676, color: 'pink', tier: 0 },
  { x: 71, y: 771, color: 'orange', tier: 1 },
  { x: 166, y: 758, color: 'teal', tier: 0 },
  { x: 244, y: 744, color: 'blue', tier: 0 },
  { x: 27, y: 832, color: 'purple', tier: 0 },
  { x: 144, y: 832, color: 'blue', tier: 1 },
  { x: 212, y: 792, color: 'pink', tier: 0 },
  { x: 308, y: 789, color: 'pink', tier: 1 },
  { x: 250, y: 882, color: 'pink', tier: 2 },
  { x: 406, y: 842, color: 'blue', tier: 2 },
  { x: 542, y: 783, color: 'orange', tier: 1 },
  { x: 557, y: 704, color: 'orange', tier: 0 },
  { x: 525, y: 892, color: 'purple', tier: 2 },
  { x: 46, y: 908, color: 'teal', tier: 1 },
  { x: 125, y: 904, color: 'pink', tier: 0 },
  { x: 343, y: 935, color: 'pink', tier: 1 },
];
