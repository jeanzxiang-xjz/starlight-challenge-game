import '@fontsource/caprasimo/latin-400.css';
import './style.css';
import { DESIGN_H, DESIGN_W, LAYOUT, LEVELS } from './config';
import { Game } from './game';
import { sfx } from './audio';
import { ShakeButton } from './shakeButton';
import { clearRecords, loadRecords, recordAttempt, recordClear, setCurrentLevel, type Records } from './records';
import { BattleMatch } from './battle';
import { drawMiniBoard } from './render/mini';
import { isRoomCode } from './rng';
import type { Snapshot } from './net/protocol';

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
  lobby: $('modal-lobby'),
  round: $('modal-round'),
  match: $('modal-match'),
  drop: $('modal-drop'),
};
type ModalName = keyof typeof modals;

let scale = 1;
/** The "tap to start" layer shown once per page load; it is the gesture that unlocks audio. */
let startShowing = true;
let gameRef: Game | null = null;
let records: Records = loadRecords();
/** The current level attempt has not been written to the records yet. */
let attemptOpen = true;
let battle: BattleMatch | null = null;
let battleLive = false;
let oppSnap: Snapshot | null = null;
let oppCollapsed = false;
const oppPanel = $('opp-panel');
const oppCanvas = $<HTMLCanvasElement>('opp-canvas');
const jamToast = $('jam-toast');
const pendingRoom = new URLSearchParams(location.search).get('room') ?? '';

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
      if (battleLive && battle) {
        battle.noteLocalClear(elapsedMs, score);
        return;
      }
      const level = game.levelIndex;
      attemptOpen = false;
      records = recordClear(level, score, elapsedMs);
      fillWin(level, score, elapsedMs);
      openModal('win');
    },
    onGameOver(score) {
      if (battleLive && battle) {
        battle.noteLocalOverflow(score);
        return;
      }
      const level = game.levelIndex;
      attemptOpen = false;
      records = recordAttempt(level, score);
      $('over-sub').textContent = `第 ${level + 1} 关「${LEVELS[level].name}」· 星星堆过了警戒线`;
      $('over-score').textContent = String(score);
      $('over-best').textContent = String(records.levels[level].best);
      $('over-target').textContent = String(LEVELS[level].target);
      openModal('over');
    },
    onBurst(points, color) {
      if (battleLive && battle) battle.noteBurst(points, color);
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
  syncBattleBar();
}

/** In battle the progress bar must end before the opponent window, including the gold star. */
function syncBattleBar() {
  if (!battleLive) {
    game.barX1 = LAYOUT.bar.x1;
    return;
  }
  const panel = oppPanel.getBoundingClientRect();
  const stageBox = stage.getBoundingClientRect();
  const panelLeft = (panel.left - stageBox.left) / scale;
  game.barX1 = Math.max(game.barX0 + 80, Math.min(LAYOUT.bar.x1, panelLeft - 28));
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
  if (battleLive) {
    jamToast.hidden = false;
    jamToast.textContent = '对战中不能重开本关';
    window.setTimeout(() => (jamToast.hidden = true), 1400);
    return;
  }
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
  return startShowing || !$('countdown').hidden || Object.values(modals).some((m) => !m.hidden);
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
  if (resume && !game.over && !game.cleared && !startShowing && !battleLive) game.paused = false;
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
  $('level-pick').hidden = battleLive;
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
click('btn-back-first', () => {
  if (battleLive) leaveBattle('已离开对战');
  else enterLevel(0);
});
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
  oppPanel.addEventListener(type, (e) => e.stopPropagation());
  $('modal-lobby').addEventListener(type, (e) => e.stopPropagation());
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
  if (document.hidden && !anyOpen() && !game.over && !battleLive) openModal('back');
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
function hideStartLayer() {
  startShowing = false;
  sfx.unlock();
  sfx.startCue();
  startLayer.classList.add('leaving');
  window.setTimeout(() => (startLayer.hidden = true), 320);
}

function beginGame(e: Event) {
  if (!startShowing) return;
  e.preventDefault();
  e.stopPropagation();
  hideStartLayer();
  if (!Object.values(modals).some((m) => !m.hidden)) {
    game.paused = false;
    showLevelToast();
  }
}

function beginBattle(e: Event) {
  if (!startShowing) return;
  e.preventDefault();
  e.stopPropagation();
  hideStartLayer();
  game.paused = true;
  openLobby();
}

$('btn-start').addEventListener('click', beginGame);
$('btn-battle').addEventListener('click', beginBattle);
window.addEventListener('keydown', (e) => {
  if (startShowing && e.code === 'Enter') beginGame(e);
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

// ---------------------------------------------------------------- battle UI

function setBattleChrome(on: boolean) {
  battleLive = on;
  document.body.classList.toggle('battle', on);
  oppPanel.hidden = !on;
  $('series-chip').hidden = !on;
  $('btn-records').hidden = on;
  syncBattleBar();
  if (!on) {
    oppSnap = null;
    drawMiniBoard(oppCanvas, null, 0);
  }
}

function openLobby() {
  closeAll(false);
  game.paused = true;
  $('lobby-code').hidden = true;
  $('lobby-share').hidden = true;
  $('lobby-pick').hidden = false;
  $('join-row').hidden = !isRoomCode(pendingRoom);
  $('lobby-hint').textContent = isRoomCode(pendingRoom)
    ? `好友邀请你加入房间 ${pendingRoom}`
    : '创建房间，或输入朋友的 4 位码加入';
  $('lobby-status').textContent = '';
  if (isRoomCode(pendingRoom)) ($('input-room') as HTMLInputElement).value = pendingRoom;
  modals.lobby.hidden = false;
}

function leaveBattle(reason?: string) {
  battle?.shutdown();
  battle = null;
  setBattleChrome(false);
  closeAll(false);
  modals.round.hidden = true;
  modals.match.hidden = true;
  modals.drop.hidden = true;
  $('countdown').hidden = true;
  game.battleMode = false;
  game.rng = Math.random;
  game.loadLevel(records.current);
  game.paused = true;
  syncLevelUi();
  if (reason) {
    $('drop-sub').textContent = reason;
    modals.drop.hidden = false;
  } else {
    openLobby();
  }
}

function ensureBattle() {
  if (battle) return battle;
  battle = new BattleMatch(game, {
    onLobby(state) {
      $('lobby-status').textContent = state.hint;
      const hosting = state.phase === 'hosting' || state.phase === 'connected';
      $('lobby-code').hidden = !hosting;
      if (hosting) $('lobby-code-num').textContent = state.code;
      $('lobby-share').hidden = state.phase !== 'hosting';
      $('lobby-pick').hidden = state.phase !== 'idle';
      $('join-row').hidden = !(state.phase === 'joining' || (state.phase === 'idle' && isRoomCode(($('input-room') as HTMLInputElement).value)));
      if (state.phase === 'creating') {
        $('lobby-pick').hidden = true;
        $('join-row').hidden = true;
      }
      if (state.phase === 'connected') {
        window.setTimeout(() => {
          modals.lobby.hidden = true;
          setBattleChrome(true);
        }, 280);
      }
    },
    onError(message) {
      $('lobby-status').textContent = message;
    },
    onCountdown(n) {
      const el = $('countdown');
      if (n === null) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      $('countdown-num').textContent = n === 0 ? '开始' : String(n);
      syncLevelUi();
    },
    onHud(hud) {
      if (!hud.active) return;
      $('series-chip').textContent = `${hud.seriesYou} : ${hud.seriesFoe}`;
      syncLevelUi();
    },
    onSnap(snap) {
      oppSnap = snap;
      if (!snap) return;
      $('opp-level').textContent = `对手 · ${snap.lv + 1}关`;
      $('opp-score').textContent = String(snap.sc);
      $('opp-max').textContent = `/${snap.tg}`;
      const pct = snap.tg > 0 ? Math.max(0, Math.min(1, snap.sc / snap.tg)) : 0;
      $('opp-meter-fill').style.width = `${Math.round(pct * 100)}%`;
      oppPanel.classList.toggle('hot', pct >= 0.8 && !snap.cl);
      if (!oppCollapsed) drawMiniBoard(oppCanvas, snap, snap.lv);
    },
    onJam(kind, pts) {
      jamToast.hidden = false;
      jamToast.textContent = kind === 'send' ? `爆星干扰已发出！+${pts ?? 16}` : '受到干扰！棋盘轻震并多了一颗小星';
      window.setTimeout(() => (jamToast.hidden = true), 1200);
      if (kind === 'recv') {
        const flash = $('opp-flash');
        flash.hidden = false;
        flash.textContent = `+${pts ?? 16}`;
        window.setTimeout(() => (flash.hidden = true), 700);
      }
    },
    onRound(info) {
      const you = battle?.role === 'guest' ? info.guestWins : info.hostWins;
      const foe = battle?.role === 'guest' ? info.hostWins : info.guestWins;
      $('round-title').textContent = info.winner === 'you' ? '本小局胜利' : info.winner === 'foe' ? '本小局惜败' : '本小局平局';
      $('round-sub').textContent = info.reason;
      $('round-series').textContent = `比分 ${you} : ${foe}`;
      modals.round.hidden = false;
      window.setTimeout(() => (modals.round.hidden = true), 1600);
    },
    onMatch(info) {
      modals.round.hidden = true;
      $('match-title').textContent = info.winner === 'you' ? '你赢了！' : info.winner === 'foe' ? '惜败' : '战平';
      $('match-sub').textContent = info.reason;
      $('match-score').textContent = `${info.seriesYou} : ${info.seriesFoe}`;
      modals.match.hidden = false;
    },
    onDisconnect(message, canRetry) {
      if (!message) {
        modals.drop.hidden = true;
        return;
      }
      $('drop-sub').textContent = canRetry ? message : message;
      if (!canRetry) {
        setBattleChrome(false);
        modals.drop.hidden = false;
      } else {
        jamToast.hidden = false;
        jamToast.textContent = message;
      }
    },
    onBanner(text) {
      if (!text) {
        jamToast.hidden = true;
        return;
      }
      jamToast.hidden = false;
      jamToast.textContent = text;
    },
  });
  return battle;
}

click('btn-lobby-close', () => {
  battle?.shutdown();
  battle = null;
  setBattleChrome(false);
  modals.lobby.hidden = true;
  game.battleMode = false;
  game.rng = Math.random;
  game.loadLevel(records.current);
  syncLevelUi();
  game.paused = false;
  showLevelToast();
});
click('btn-create-room', () => {
  void ensureBattle().createRoom();
});
click('btn-show-join', () => {
  $('join-row').hidden = false;
  ($('input-room') as HTMLInputElement).focus();
});
click('btn-join-room', () => {
  const code = ($('input-room') as HTMLInputElement).value.trim();
  if (!isRoomCode(code)) {
    $('lobby-status').textContent = '请输入 4 位数字房间码';
    return;
  }
  void ensureBattle().joinRoom(code);
});
click('btn-copy-code', () => {
  const code = battle?.code || $('lobby-code-num').textContent || '';
  void navigator.clipboard.writeText(code).then(
    () => ($('lobby-status').textContent = '房间码已复制'),
    () => ($('lobby-status').textContent = `房间码 ${code}`),
  );
});
click('btn-copy-link', () => {
  const link = battle?.inviteUrl() ?? location.href;
  void navigator.clipboard.writeText(link).then(
    () => ($('lobby-status').textContent = '邀请链接已复制'),
    () => ($('lobby-status').textContent = link),
  );
});
click('btn-rematch', () => {
  modals.match.hidden = true;
  battle?.requestRematch();
});
click('btn-match-leave', () => leaveBattle());
click('btn-drop-ok', () => {
  modals.drop.hidden = true;
  battle?.shutdown();
  battle = null;
  setBattleChrome(false);
  game.loadLevel(records.current);
  syncLevelUi();
  game.paused = false;
});

oppPanel.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  oppCollapsed = !oppCollapsed;
  oppPanel.classList.toggle('collapsed', oppCollapsed);
  if (!oppCollapsed) drawMiniBoard(oppCanvas, oppSnap, oppSnap?.lv ?? game.levelIndex);
});

$('input-room').addEventListener('keydown', (e) => {
  if ((e as KeyboardEvent).code === 'Enter') $('btn-join-room').click();
});
$('input-room').addEventListener('input', () => {
  const el = $('input-room') as HTMLInputElement;
  el.value = el.value.replace(/\D/g, '').slice(0, 4);
});

if (isRoomCode(pendingRoom)) {
  $('btn-battle').querySelector('span')!.textContent = `加入房间 ${pendingRoom}`;
}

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
  if (battleLive) syncBattleBar();
  if (battleLive && !oppCollapsed) drawMiniBoard(oppCanvas, oppSnap, oppSnap?.lv ?? game.levelIndex);
}

void document.fonts?.load('400 40px Caprasimo').catch(() => undefined);
window.addEventListener('resize', layout);
layout();
syncLevelUi();
game.start();

Object.assign(window as unknown as Record<string, unknown>, {
  __starlight: game,
  __starlightAudio: sfx,
  __starlightBattle: () => battle,
});
