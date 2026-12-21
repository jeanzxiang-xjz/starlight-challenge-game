import '@fontsource/caprasimo/latin-400.css';
import './style.css';
import { DESIGN_H, DESIGN_W, LAYOUT } from './config';
import { Game } from './game';
import { sfx } from './audio';
import { clearRecords, commitRun, loadRecords, markClear, updateLatestRun } from './records';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const shell = $('shell');
const stage = $('stage');
const canvas = $<HTMLCanvasElement>('game');
const scoreEl = $('score');
const scoreRow = scoreEl.parentElement!;
const warnEl = $('warn');
const restartBtn = $('btn-restart');

const modals = {
  records: $('modal-records'),
  over: $('modal-over'),
  win: $('modal-win'),
  back: $('modal-back'),
};
type ModalName = keyof typeof modals;

let scale = 1;
let gameRef: Game | null = null;
/** History entry state of the current run: none yet, opened by a clear, or finalized. */
let runEntry: 'none' | 'open' | 'closed' = 'none';

const game = new Game(canvas, {
  onScore(score) {
    scoreEl.textContent = String(score);
    // called once from the Game constructor, before `game` is assigned
    if (gameRef) gameRef.barX0 = Math.max(LAYOUT.bar.x0, scoreRow.offsetLeft + scoreRow.offsetWidth + 12);
    if (score > 0) {
      scoreEl.classList.add('bump');
      window.setTimeout(() => scoreEl.classList.remove('bump'), 160);
    }
  },
  onWin(score) {
    const r = markClear(score);
    runEntry = 'open';
    $('win-score').textContent = String(score);
    $('win-clears').textContent = String(r.clears);
    openModal('win');
  },
  onGameOver(score) {
    const r = finishRun();
    $('over-score').textContent = String(score);
    $('over-best').textContent = String(r.best);
    openModal('over');
  },
  onDanger(active) {
    warnEl.classList.toggle('show', active);
  },
});

gameRef = game;

function finishRun() {
  const prev = runEntry;
  runEntry = 'closed';
  if (prev === 'open') return updateLatestRun(game.score);
  if (prev === 'closed') return loadRecords();
  return commitRun(game.score, game.cleared);
}

function restart() {
  if (runEntry === 'open' || (runEntry === 'none' && game.score > 0)) finishRun();
  runEntry = 'none';
  closeAll();
  game.reset();
  sfx.restart();
}

// ---------------------------------------------------------------- modals

function anyOpen() {
  return Object.values(modals).some((m) => !m.hidden);
}

function openModal(name: ModalName) {
  closeAll(false);
  if (name === 'records') fillRecords();
  modals[name].hidden = false;
  game.paused = true;
  game.pointerCancel();
}

function closeAll(resume = true) {
  for (const m of Object.values(modals)) m.hidden = true;
  if (resume && !game.over) game.paused = false;
}

function fmtTime(t: number) {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fillRecords() {
  const r = loadRecords();
  const best = Math.max(r.best, game.score);
  $('rec-clears').textContent = String(r.clears);
  $('rec-best').textContent = String(best);
  $('rec-plays').textContent = String(r.plays);
  const list = $('rec-history');
  list.replaceChildren();
  if (!r.history.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = '还没有记录，快去合成星星吧～';
    list.append(li);
    return;
  }
  for (const h of r.history.slice(0, 12)) {
    const li = document.createElement('li');
    const when = document.createElement('span');
    when.className = 'when';
    when.textContent = fmtTime(h.at);
    const pts = document.createElement('span');
    pts.className = 'pts';
    pts.textContent = `${h.score} 分`;
    const tag = document.createElement('span');
    tag.className = h.cleared ? 'tag' : 'tag no';
    tag.textContent = h.cleared ? '已通关' : '未通关';
    li.append(when, pts, tag);
    list.append(li);
  }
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
    // keep Space for shaking instead of re-pressing the last button
    (e.currentTarget as HTMLElement).blur();
  });

click('btn-records', () => openModal('records'));
click('btn-back', () => openModal('back'));
click('btn-restart', restart);
click('btn-again', restart);
click('btn-win-restart', restart);
click('btn-back-restart', restart);
click('btn-continue', () => closeAll());
click('btn-over-records', () => openModal('records'));
click('btn-clear-records', () => {
  clearRecords();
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

let activePointer: number | null = null;
canvas.addEventListener('pointerdown', (e) => {
  if (anyOpen() || activePointer !== null) return;
  const p = toDesign(e);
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
document.addEventListener('visibilitychange', () => {
  sfx.setHidden(document.hidden);
  if (document.hidden && !anyOpen() && !game.over) openModal('back');
});

// ---------------------------------------------------------------- shake (device motion / Space)

type MotionPermission = { requestPermission?: () => Promise<'granted' | 'denied'> };

function listenMotion() {
  const grav = { x: 0, y: 0, z: 0 };
  let primed = false;
  window.addEventListener('devicemotion', (e) => {
    let x: number;
    let y: number;
    let z: number;
    const a = e.acceleration;
    if (a && a.x !== null && a.y !== null && a.z !== null) {
      x = a.x;
      y = a.y;
      z = a.z;
    } else {
      // no gravity-free reading: high-pass the raw accelerometer instead
      const g = e.accelerationIncludingGravity;
      if (!g || g.x === null || g.y === null || g.z === null) return;
      if (!primed) {
        Object.assign(grav, { x: g.x, y: g.y, z: g.z });
        primed = true;
      }
      grav.x += (g.x - grav.x) * 0.1;
      grav.y += (g.y - grav.y) * 0.1;
      grav.z += (g.z - grav.z) * 0.1;
      x = g.x - grav.x;
      y = g.y - grav.y;
      z = g.z - grav.z;
    }
    const mag = Math.hypot(x, y, z);
    // a deliberate shake peaks well above 13 m/s^2; carrying or tilting the phone stays below
    if (mag < 13) return;
    game.shake((mag - 9) / 22, x / mag);
  });
}

let motionAsked = false;
/** iOS only allows asking from inside a user gesture, so this runs on the first touch. */
function enableMotion() {
  if (motionAsked || typeof DeviceMotionEvent === 'undefined') return;
  motionAsked = true;
  const ask = (DeviceMotionEvent as unknown as MotionPermission).requestPermission;
  if (typeof ask !== 'function') {
    listenMotion();
    return;
  }
  ask
    .call(DeviceMotionEvent)
    .then((state) => {
      if (state === 'granted') listenMotion();
    })
    .catch(() => undefined);
}

window.addEventListener(
  'pointerdown',
  () => {
    sfx.unlock();
    enableMotion();
  },
  { capture: true, once: true },
);

window.addEventListener('keydown', (e) => {
  sfx.unlock();
  if (e.code !== 'Space' || anyOpen()) return;
  e.preventDefault();
  if (!e.repeat) game.shake(0.55 + Math.random() * 0.35, Math.random() * 2 - 1);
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
  restartBtn.style.top = `${LAYOUT.buttonY - 35 + (designH - DESIGN_H) * 0.35}px`;
  game.renderer.resize(scale, designH, Math.min(window.devicePixelRatio || 1, 3));
}

void document.fonts?.load('400 40px Caprasimo').catch(() => undefined);
window.addEventListener('resize', layout);
layout();
game.start();

Object.assign(window as unknown as Record<string, unknown>, { __starlight: game, __starlightAudio: sfx });
