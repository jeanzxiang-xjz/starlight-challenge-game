import { LEVELS } from './config';

const KEY = 'starlight-challenge:records:v2';
/** Single-level records from before the level ladder; only the play count carries over. */
const LEGACY_KEY = 'starlight-challenge:records:v1';

export interface LevelRecord {
  best: number;
  /** Fastest clear in ms; 0 until the level has been cleared. */
  bestTimeMs: number;
  clears: number;
  plays: number;
}

export interface Records {
  levels: LevelRecord[];
  plays: number;
  /** Highest level index that can be played. */
  unlocked: number;
  /** Level the player was on, restored on the next visit. */
  current: number;
}

const emptyLevel = (): LevelRecord => ({ best: 0, bestTimeMs: 0, clears: 0, plays: 0 });
const empty = (): Records => ({ levels: LEVELS.map(emptyLevel), plays: 0, unlocked: 0, current: 0 });

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const clampLevel = (v: unknown) => Math.min(LEVELS.length - 1, Math.floor(num(v)));

function read(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function loadRecords(): Records {
  const r = empty();
  const v2 = read(KEY);
  if (v2) {
    const levels = Array.isArray(v2.levels) ? v2.levels : [];
    r.levels = LEVELS.map((_, i) => {
      const l = (levels[i] && typeof levels[i] === 'object' ? levels[i] : {}) as Record<string, unknown>;
      return { best: num(l.best), bestTimeMs: num(l.bestTimeMs), clears: num(l.clears), plays: num(l.plays) };
    });
    r.plays = num(v2.plays);
    r.unlocked = clampLevel(v2.unlocked);
    r.current = Math.min(r.unlocked, clampLevel(v2.current));
    return r;
  }
  const v1 = read(LEGACY_KEY);
  if (v1) r.plays = num(v1.plays);
  return r;
}

function save(r: Records) {
  try {
    localStorage.setItem(KEY, JSON.stringify(r));
  } catch {
    // storage unavailable (private mode); records stay in memory only
  }
}

function update(fn: (r: Records) => void): Records {
  const r = loadRecords();
  fn(r);
  save(r);
  return r;
}

export function recordClear(level: number, score: number, timeMs: number) {
  return update((r) => {
    const l = r.levels[level];
    l.clears += 1;
    l.plays += 1;
    l.best = Math.max(l.best, score);
    l.bestTimeMs = l.bestTimeMs ? Math.min(l.bestTimeMs, timeMs) : timeMs;
    r.plays += 1;
    r.unlocked = Math.max(r.unlocked, Math.min(LEVELS.length - 1, level + 1));
  });
}

/** A level attempt that ended without a clear (overflow, or restarted / left with points on the board). */
export function recordAttempt(level: number, score: number) {
  return update((r) => {
    const l = r.levels[level];
    l.plays += 1;
    l.best = Math.max(l.best, score);
    r.plays += 1;
  });
}

export function setCurrentLevel(level: number) {
  return update((r) => {
    r.current = level;
    r.unlocked = Math.max(r.unlocked, level);
  });
}

/** Wipes stats and progress; the level being played stays unlocked. */
export function clearRecords(current: number) {
  const r = empty();
  r.unlocked = r.current = current;
  save(r);
  return r;
}
