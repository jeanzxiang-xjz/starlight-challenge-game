import '@fontsource/caprasimo/latin-400.css';
import './style.css';
import { DESIGN_H, DESIGN_W, LAYOUT, LEVELS } from './config';
import { Game } from './game';
import { sfx } from './audio';
import { ShakeButton } from './shakeButton';
import { clearRecords, loadRecords, recordAttempt, recordClear, setCurrentLevel, type Records } from './records';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const shell = $('shell');
const stage = $('stage');
const canvas = $<HTMLCanvasElement>('game');
const scoreEl = $('score');
const scoreRow = scoreEl.parentElement!;
const warnEl = $('warn');
const bottomBar = $('bottom-bar');
const levelToast = $('level-toast');

const modals = {
  records: $('modal-records'),
  over: $('modal-over'),
  win: $('modal-win'),
  back: $('modal-back'),
};
type ModalName = keyof typeof modals;

let scale = 1;
/** The "tap to start" layer shown once per page load; it is the gesture that unlocks audio. */
let startShowing = true;
let gameRef: Game | null = null;
let records: Records = loadRecords();
/** The current level attempt has not been written to the records yet. */
let attemptOpen = true;

function renderScore(score: number) {
  scoreEl.textContent = String(score);
  // called once from the Game constructor, before `game` is assigned
  if (gameRef) gameRef.barX0 = Math.max(LAYOUT.bar.x0, scoreRow.offsetLeft + scoreRow.offsetWidth + 12);
}

const game = new Game(
  canvas,
  {
    onScore(score) {
      renderScore(score);
      if (score > 0) {
        scoreEl.classList.add('bump');
        window.setTimeout(() => scoreEl.classList.remove('bump'), 160);
      }
    },
    onWin(score, elapsedMs) {
      const level = game.levelIndex;
      attemptOpen = false;
      records = recordClear(level, score, elapsedMs);
      fillWin(level, score, elapsedMs);
      openModal('win');
    },
    onGameOver(score) {
      const level = game.levelIndex;
      attemptOpen = false;
      records = recordAttempt(level, score);
      $('over-sub').textContent = `第 ${level + 1} 关「${LEVELS[level].name}」· 星星堆过了警戒线`;
      $('over-score').textContent = String(score);
      $('over-best').textContent = String(records.levels[level].best);
      $('over-target').textContent = String(LEVELS[level].target);
      openModal('over');
    },
    onDanger(active) {
      warnEl.classList.toggle('show', active);
    },
  },
  records.current,
);

gameRef = game;

const shakeBtn = new ShakeButton($<HTMLButtonElement>('btn-shake'), game, () => anyOpen());

function fmtDuration(ms: number) {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function syncLevelUi() {
  const i = game.levelIndex;
  $('level-chip').textContent = `第 ${i + 1}/${LEVELS.length} 关`;
  $('score-max').textContent = `/${LEVELS[i].target}`;
  renderScore(game.score);
}

let toastTimer = 0;
function showLevelToast() {
  const i = game.levelIndex;
  $('lt-num').textContent = `第 ${i + 1}/${LEVELS.length} 关`;
  $('lt-name').textContent = LEVELS[i].name;
  $('lt-goal').textContent = `目标 ${LEVELS[i].target} 分`;
  levelToast.classList.remove('show');
  void levelToast.offsetWidth;
  levelToast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => levelToast.classList.remove('show'), 1900);
}

/** Writes an unfinished attempt (one that scored) before the board is thrown away. */
function closeAttempt() {
  if (attemptOpen && game.score > 0) records = recordAttempt(game.levelIndex, game.score);
  attemptOpen = true;
}

/** Same level, back to its starting board. */
function retryLevel() {
  closeAttempt();
  closeAll(false);
  game.reset();
  closeAll();
  sfx.restart();
}

/** Clears the board and loads another level's baffles and starting pile. */
function enterLevel(index: number) {
  closeAttempt();
  closeAll(false);
  game.loadLevel(index);
  records = setCurrentLevel(game.levelIndex);
  syncLevelUi();
  closeAll();
  showLevelToast();
  sfx.levelUp();
}

function fillWin(level: number, score: number, elapsedMs: number) {
  const last = level === LEVELS.length - 1;
  $('win-title').textContent = last ? '全部通关！' : `第 ${level + 1} 关通关！`;
  $('win-sub').textContent = last ? '五关星光全部点亮，你就是星光大师！' : `「${LEVELS[level].name}」已点亮，向下一关出发吧`;
  $('win-score').textContent = String(score);
  $('win-time').textContent = fmtDuration(elapsedMs);
  $('win-best').textContent = String(records.levels[level].best);
  $('btn-win-next').textContent = last ? '从第 1 关再玩' : `下一关（第 ${level + 2} 关）`;
  $('btn-win-replay').textContent = last ? '重玩第 5 关' : '重玩本关';
  const dots = $('win-dots');
  dots.replaceChildren(
    ...LEVELS.map((_, i) => {
      const d = document.createElement('span');
      d.className = i <= level || records.levels[i].clears ? 'on' : '';
      if (i === level) d.classList.add('now');
      return d;
    }),
  );
}

// ---------------------------------------------------------------- modals

function anyOpen() {
  return startShowing || Object.values(modals).some((m) => !m.hidden);
}

function openModal(name: ModalName) {
  closeAll(false);
  if (name === 'records') fillRecords();
  if (name === 'back') fillLevelChips();
  modals[name].hidden = false;
  game.paused = true;
  game.pointerCancel();
  shakeBtn.cancel();
}

function closeAll(resume = true) {
  for (const m of Object.values(modals)) m.hidden = true;
  if (resume && !game.over && !game.cleared && !startShowing) game.paused = false;
}

function fillRecords() {
  records = loadRecords();
  const cleared = records.levels.filter((l) => l.clears > 0).length;
  $('rec-progress').textContent = `${cleared}/${LEVELS.length}`;
  $('rec-clears').textContent = String(records.levels.reduce((n, l) => n + l.clears, 0));
  $('rec-plays').textContent = String(records.plays);
  const list = $('rec-levels');
  list.replaceChildren(
    ...LEVELS.map((lv, i) => {
      const r = records.levels[i];
      const locked = i > records.unlocked;
      const li = document.createElement('li');
      if (i === game.levelIndex) li.className = 'now';
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(i + 1);
      const info = document.createElement('span');
      info.className = 'info';
      const name = document.createElement('b');
      name.textContent = lv.name;
      const meta = document.createElement('small');
      const best = Math.max(r.best, i === game.levelIndex ? game.score : 0);
      meta.textContent = `目标 ${lv.target} · 最佳 ${best} 分${r.bestTimeMs ? ` · ${fmtDuration(r.bestTimeMs)}` : ''}`;
      info.append(name, meta);
      const tag = document.createElement('span');
      tag.className = r.clears ? 'tag' : locked ? 'tag lock' : 'tag no';
      tag.textContent = r.clears ? `已通关${r.clears > 1 ? ` ×${r.clears}` : ''}` : locked ? '未解锁' : '未通关';
      li.append(num, info, tag);
      return li;
    }),
  );
}

function fillLevelChips() {
  const box = $('level-chips');
  box.replaceChildren(
    ...LEVELS.map((lv, i) => {
      const b = document.createElement('button');
      const locked = i > records.unlocked;
      b.className = `chip${i === game.levelIndex ? ' now' : ''}${records.levels[i].clears ? ' done' : ''}`;
      b.textContent = String(i + 1);
      b.disabled = locked;
      b.title = locked ? `第 ${i + 1} 关（未解锁）` : `第 ${i + 1} 关 ${lv.name}`;
      b.setAttribute('aria-label', b.title);
      b.addEventListener('click', () => {
        sfx.click();
        if (i === game.levelIndex) retryLevel();
        else enterLevel(i);
      });
      return b;
    }),
  );
}

for (const m of Object.values(modals)) {
  m.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-close]')) {
      sfx.click();
      closeAll();
    }
  });
}

const click = (id: string, fn: () => void) =>
  $(id).addEventListener('click', (e) => {
    sfx.unlock();
    sfx.click();
    fn();
    // keep Space for the shake button instead of re-pressing the last button
    (e.currentTarget as HTMLElement).blur();
  });

click('btn-records', () => openModal('records'));
click('btn-back', () => openModal('back'));
click('btn-restart', retryLevel);
click('btn-again', retryLevel);
click('btn-back-restart', retryLevel);
click('btn-win-replay', retryLevel);
click('btn-win-next', () => enterLevel(game.levelIndex >= LEVELS.length - 1 ? 0 : game.levelIndex + 1));
click('btn-back-first', () => enterLevel(0));
click('btn-over-records', () => openModal('records'));
click('btn-clear-records', () => {
  records = clearRecords(game.levelIndex);
  fillRecords();
});

const toggles = [
  { el: $('tgl-music'), get: () => sfx.musicOn, set: (on: boolean) => sfx.setMusic(on) },
  { el: $('tgl-sfx'), get: () => sfx.sfxOn, set: (on: boolean) => sfx.setSfx(on) },
];
for (const t of toggles) {
  t.el.setAttribute('aria-checked', String(t.get()));
  t.el.addEventListener('click', () => {
    sfx.unlock();
    t.set(!t.get());
    t.el.setAttribute('aria-checked', String(t.get()));
    sfx.click();
    t.el.blur();
  });
}

// ---------------------------------------------------------------- input

function toDesign(e: PointerEvent) {
  const rect = stage.getBoundingClientRect();
  return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
}

/** Top of the bottom control bar in design px; the board only takes presses that start above it. */
let barTop = LAYOUT.buttonY - 48;

let activePointer: number | null = null;
canvas.addEventListener('pointerdown', (e) => {
  if (anyOpen() || activePointer !== null) return;
  const p = toDesign(e);
  if (p.y >= barTop) return;
  if (game.pointerDown(p.x, p.y)) {
    activePointer = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== activePointer) return;
  game.pointerMove(toDesign(e).x);
});
const release = (e: PointerEvent) => {
  if (e.pointerId !== activePointer) return;
  activePointer = null;
  if (e.type === 'pointercancel') game.pointerCancel();
  else game.pointerUp(toDesign(e).x);
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// The control bar is its own island: nothing pressed on it ever reaches the board.
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend']) {
  bottomBar.addEventListener(type, (e) => e.stopPropagation());
}
for (const type of ['contextmenu', 'selectstart', 'dragstart']) {
  bottomBar.addEventListener(type, (e) => e.preventDefault());
}
bottomBar.addEventListener('pointerdown', (e) => {
  // presses on the bar's empty space do nothing (and never start a text selection or scroll)
  if (e.target === bottomBar) e.preventDefault();
});

document.addEventListener('visibilitychange', () => {
  sfx.setHidden(document.hidden);
  if (document.hidden) shakeBtn.cancel();
  if (document.hidden && !anyOpen() && !game.over) openModal('back');
});
window.addEventListener('blur', () => shakeBtn.cancel());
window.addEventListener('pagehide', () => shakeBtn.cancel());

// Every real gesture retries: iOS only starts (or resumes an interrupted) audio context inside one.
for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  window.addEventListener(type, () => sfx.unlock(), { capture: true, passive: true });
}

// ---------------------------------------------------------------- start layer

const startLayer = $('start-layer');
game.paused = true;

/** The tap on the start layer is the gesture that unlocks audio; it never reaches the board. */
function beginGame(e: Event) {
  if (!startShowing) return;
  e.preventDefault();
  e.stopPropagation();
  startShowing = false;
  sfx.unlock();
  sfx.startCue();
  startLayer.classList.add('leaving');
  window.setTimeout(() => (startLayer.hidden = true), 320);
  if (!Object.values(modals).some((m) => !m.hidden)) {
    game.paused = false;
    showLevelToast();
  }
}
startLayer.addEventListener('click', beginGame);
window.addEventListener('keydown', (e) => {
  if (startShowing && (e.code === 'Enter' || e.code === 'Space')) beginGame(e);
});

// Space mirrors the 震一震 button: a short press is a tap, holding charges, releasing fires.
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || anyOpen() || e.defaultPrevented) return;
  e.preventDefault();
  if (!e.repeat) shakeBtn.keyDown();
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && shakeBtn.keyUp()) e.preventDefault();
});

// ---------------------------------------------------------------- layout

function layout() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const desktop = vw >= 640 && vw / vh > 0.8;
  document.body.classList.toggle('desktop', desktop);
  let frameH: number;
  if (desktop) {
    // phone-shaped frame (~390x844 proportions) centered on the page
    const margin = Math.min(28, vh * 0.03);
    frameH = vh - margin * 2;
    scale = Math.min(frameH / 1270, (vw - margin * 2) / DESIGN_W);
    shell.style.marginTop = `${margin}px`;
  } else {
    frameH = vh;
    scale = Math.min(vw / DESIGN_W, vh / DESIGN_H);
    shell.style.marginTop = '0';
  }
  const designH = Math.max(DESIGN_H, frameH / scale);
  shell.style.width = `${DESIGN_W * scale}px`;
  shell.style.height = `${frameH}px`;
  stage.style.height = `${designH}px`;
  stage.style.transform = `scale(${scale})`;
  barTop = LAYOUT.buttonY - 48 + (designH - DESIGN_H) * 0.35;
  bottomBar.style.top = `${barTop}px`;
  game.renderer.resize(scale, designH, Math.min(window.devicePixelRatio || 1, 3));
}

void document.fonts?.load('400 40px Caprasimo').catch(() => undefined);
window.addEventListener('resize', layout);
layout();
syncLevelUi();
game.start();

Object.assign(window as unknown as Record<string, unknown>, { __starlight: game, __starlightAudio: sfx });
