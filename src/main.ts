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
/** The "tap to start" layer shown once per page load; it is the gesture that unlocks audio and motion. */
let startShowing = true;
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
  return startShowing || Object.values(modals).some((m) => !m.hidden);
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
  if (resume && !game.over && !startShowing) game.paused = false;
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

type MotionState = 'idle' | 'needs-permission' | 'asking' | 'listening' | 'active' | 'denied' | 'unsupported';
type MotionPermission = { requestPermission?: () => Promise<'granted' | 'denied'> };

/** Linear acceleration (m/s^2) that counts as a shake; walking or tilting the phone stays under it. */
const SHAKE_THRESHOLD = 11;

const motionApi = typeof DeviceMotionEvent === 'undefined' ? null : (DeviceMotionEvent as unknown as MotionPermission);
const motionNeedsPermission = typeof motionApi?.requestPermission === 'function';
let motionState: MotionState = !motionApi ? 'unsupported' : motionNeedsPermission ? 'needs-permission' : 'idle';

const motionStatus = $('motion-status');
const motionBtn = $<HTMLButtonElement>('btn-motion');
const isTouchDevice = window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

function renderMotion() {
  const text: Record<MotionState, string> = {
    idle: isTouchDevice ? '准备中…' : '电脑请按空格键',
    'needs-permission': '需要授权才能感应摇动',
    asking: '请在弹窗中点「允许」',
    listening: '已开启，用力摇一摇试试',
    active: '已开启',
    denied: '未获授权：完全关闭浏览器后重新打开本页，再点「重新申请」',
    unsupported: '此设备不支持，电脑请按空格键',
  };
  motionStatus.textContent = text[motionState];
  motionStatus.dataset.state = motionState;
  motionBtn.hidden = !(motionState === 'needs-permission' || motionState === 'denied');
  motionBtn.textContent = motionState === 'denied' ? '重新申请' : '开启摇一摇';
}

const grav = { x: 0, y: 0, z: 0 };
let gravPrimed = false;

function onMotion(e: DeviceMotionEvent) {
  let mag = 0;
  let dirX = 0;
  let hasData = false;
  const a = e.acceleration;
  if (a && a.x !== null && a.y !== null && a.z !== null) {
    hasData = true;
    mag = Math.hypot(a.x, a.y, a.z);
    dirX = a.x;
  }
  // some phones report no (or an all-zero) gravity-free reading: high-pass the raw one as well
  const g = e.accelerationIncludingGravity;
  if (g && g.x !== null && g.y !== null && g.z !== null) {
    hasData = true;
    if (!gravPrimed) {
      Object.assign(grav, { x: g.x, y: g.y, z: g.z });
      gravPrimed = true;
    }
    grav.x += (g.x - grav.x) * 0.12;
    grav.y += (g.y - grav.y) * 0.12;
    grav.z += (g.z - grav.z) * 0.12;
    const hx = g.x - grav.x;
    const hp = Math.hypot(hx, g.y - grav.y, g.z - grav.z);
    if (hp > mag) {
      mag = hp;
      dirX = hx;
    }
  }
  if (!hasData) return;
  if (motionState !== 'active') {
    motionState = 'active';
    renderMotion();
  }
  if (mag < SHAKE_THRESHOLD) return;
  game.shake((mag - 8) / 20, dirX / mag);
}

function listenMotion() {
  if (motionState === 'listening' || motionState === 'active') return;
  window.addEventListener('devicemotion', onMotion);
  motionState = 'listening';
  renderMotion();
  // desktops expose the API but never deliver readings
  window.setTimeout(() => {
    if (motionState === 'listening' && !isTouchDevice) {
      motionState = 'unsupported';
      renderMotion();
    }
  }, 3000);
}

/** iOS: must run synchronously inside a click / touchend handler or Safari refuses without asking. */
function requestMotion() {
  if (!motionNeedsPermission || !(motionState === 'needs-permission' || motionState === 'denied')) return;
  motionState = 'asking';
  renderMotion();
  let req: Promise<'granted' | 'denied'>;
  try {
    req = motionApi!.requestPermission!.call(DeviceMotionEvent);
  } catch {
    motionState = 'needs-permission';
    renderMotion();
    return;
  }
  req
    .then((r) => {
      if (r === 'granted') listenMotion();
      else {
        motionState = 'denied';
        renderMotion();
      }
    })
    .catch(() => {
      // refused without a prompt (not a valid gesture): stay askable for the next tap
      motionState = 'needs-permission';
      renderMotion();
    })
    .finally(recoverAudio);
}

/** The iOS permission sheet interrupts audio; try to bring it back once the sheet closes (and again on the next tap). */
function recoverAudio() {
  sfx.unlock();
  window.setTimeout(() => sfx.unlock(), 400);
}

if (motionApi && !motionNeedsPermission) listenMotion();
renderMotion();

motionBtn.addEventListener('click', () => {
  sfx.unlock();
  sfx.click();
  requestMotion();
  motionBtn.blur();
});

// Every real gesture retries: audio may need resuming (iOS suspends / interrupts it), and the
// motion prompt is only accepted from touchend / click. Neither is locked after a failure.
const onGesture = (e: Event) => {
  sfx.unlock();
  if ((e.type === 'touchend' || e.type === 'click') && motionState === 'needs-permission') requestMotion();
};
for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  window.addEventListener(type, onGesture, { capture: true, passive: true });
}

// ---------------------------------------------------------------- start layer

const startLayer = $('start-layer');
game.paused = true;

/** The tap on the start layer is the gesture that unlocks audio and asks for motion; it never reaches the board. */
function beginGame(e: Event) {
  if (!startShowing) return;
  e.preventDefault();
  e.stopPropagation();
  startShowing = false;
  sfx.unlock();
  requestMotion();
  sfx.startCue();
  startLayer.classList.add('leaving');
  window.setTimeout(() => (startLayer.hidden = true), 320);
  if (!Object.values(modals).some((m) => !m.hidden)) game.paused = false;
}
startLayer.addEventListener('click', beginGame);
window.addEventListener('keydown', (e) => {
  if (startShowing && (e.code === 'Enter' || e.code === 'Space')) beginGame(e);
});

window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || anyOpen() || e.defaultPrevented) return;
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
