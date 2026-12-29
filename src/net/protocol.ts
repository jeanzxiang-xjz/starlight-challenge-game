import type { ColorId } from '../config';

export interface SnapPiece {
  x: number;
  y: number;
  r: number;
  c: ColorId;
  t: number;
  a: number;
}

export interface Snapshot {
  lv: number;
  sc: number;
  tg: number;
  ov: boolean;
  cl: boolean;
  hx: number;
  hk: 0 | 1 | 2;
  hc: ColorId[];
  /** Held single-star tier; pairs stay 0. */
  ht?: number;
  ps: SnapPiece[];
}

export interface JamStar {
  c: ColorId;
  t: number;
  x: number;
  y: number;
}

export type BattleMsg =
  | { t: 'hello'; role: 'host' | 'guest' }
  | { t: 'full' }
  | { t: 'ready' }
  | { t: 'match'; seed: number; round: number; hostWins: number; guestWins: number }
  | { t: 'go'; round: number; seed: number }
  | { t: 'snap'; s: Snapshot }
  | { t: 'burst'; pts: number; color: ColorId; row: JamStar[] }
  | { t: 'clear'; elapsed: number; score: number }
  | { t: 'overflow'; score: number }
  | {
      t: 'round';
      round: number;
      winner: 'host' | 'guest' | 'draw';
      hostScore: number;
      guestScore: number;
      hostWins: number;
      guestWins: number;
      reason: string;
    }
  | {
      t: 'matchover';
      winner: 'host' | 'guest' | 'draw';
      hostWins: number;
      guestWins: number;
      hostTotal: number;
      guestTotal: number;
      reason: string;
    }
  | { t: 'rematch' }
  | { t: 'bye' }
  | { t: 'ping'; n: number }
  | { t: 'pong'; n: number };

export function isBattleMsg(v: unknown): v is BattleMsg {
  return !!v && typeof v === 'object' && typeof (v as { t?: unknown }).t === 'string';
}
