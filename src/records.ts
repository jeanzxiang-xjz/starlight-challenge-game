const KEY = 'starlight-challenge:records:v1';

export interface RunRecord {
  score: number;
  cleared: boolean;
  at: number;
}

export interface Records {
  best: number;
  clears: number;
  plays: number;
  history: RunRecord[];
}

const empty = (): Records => ({ best: 0, clears: 0, plays: 0, history: [] });

export function loadRecords(): Records {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty();
    const r = JSON.parse(raw) as Partial<Records>;
    return {
      best: Number(r.best) || 0,
      clears: Number(r.clears) || 0,
      plays: Number(r.plays) || 0,
      history: Array.isArray(r.history) ? r.history.slice(0, 30) : [],
    };
  } catch {
    return empty();
  }
}

function save(r: Records) {
  try {
    localStorage.setItem(KEY, JSON.stringify(r));
  } catch {
    // storage unavailable (private mode); records stay in memory only
  }
}

/** Records the end of a run in the history list. */
export function commitRun(score: number, cleared: boolean): Records {
  const r = loadRecords();
  r.plays += 1;
  r.best = Math.max(r.best, score);
  r.history.unshift({ score, cleared, at: Date.now() });
  r.history = r.history.slice(0, 30);
  save(r);
  return r;
}

/** A clear is logged right away as a history entry; the run's final score updates it later. */
export function markClear(score: number): Records {
  const r = loadRecords();
  r.clears += 1;
  r.plays += 1;
  r.best = Math.max(r.best, score);
  r.history.unshift({ score, cleared: true, at: Date.now() });
  r.history = r.history.slice(0, 30);
  save(r);
  return r;
}

export function updateLatestRun(score: number): Records {
  const r = loadRecords();
  r.best = Math.max(r.best, score);
  if (r.history[0]) r.history[0].score = Math.max(r.history[0].score, score);
  save(r);
  return r;
}

export function clearRecords() {
  save(empty());
}
