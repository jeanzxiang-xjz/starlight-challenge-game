// Browser checks for the 震一震 button: layout (390x844, 375x667, 1440x900), tap vs. hold-to-charge, cooldown,
// Space short / long press, and strict isolation between the bottom bar and the board (no star is ever dropped
// from a button press, and a drag from the board onto the bar only drops). Phone runs use real touch events.
// Saves screenshots and a phone recording; exits non-zero when a check fails.
// Usage: node scripts/e2e-shake.mjs [url] [outDir]   (CHROME_PATH overrides the browser)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const url = process.argv[2] || 'http://localhost:5173/';
const out = process.argv[3] || 'e2e-shake-output';
const VIDEO_DIR = path.join(out, 'video');
fs.mkdirSync(out, { recursive: true });
fs.rmSync(VIDEO_DIR, { recursive: true, force: true });

const failures = [];
const errors = [];
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome' });

/** Visible touch / cursor dot and a label for Space, drawn into the page for the recording. */
const overlay = () => {
  window.addEventListener('DOMContentLoaded', () => {
    const c = document.createElement('div');
    c.style.cssText = 'position:fixed;left:0;top:0;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;' +
      'background:rgba(60,40,20,0.25);border:2px solid rgba(255,255,255,0.95);box-shadow:0 1px 4px rgba(0,0,0,0.3);' +
      'pointer-events:none;z-index:99999;transition:transform .08s;transform:translate(-100px,-100px)';
    document.body.appendChild(c);
    let x = -100, y = -100, down = false;
    const upd = () => (c.style.transform = `translate(${x}px,${y}px) scale(${down ? 0.75 : 1})`);
    window.addEventListener('pointermove', (e) => { x = e.clientX; y = e.clientY; upd(); }, true);
    window.addEventListener('pointerdown', (e) => { x = e.clientX; y = e.clientY; down = true; upd(); }, true);
    window.addEventListener('pointerup', () => { down = false; upd(); }, true);
    window.addEventListener('pointercancel', () => { down = false; upd(); }, true);
    const key = document.createElement('div');
    key.style.cssText = 'position:fixed;left:50%;top:90px;transform:translateX(-50%);padding:8px 18px;border-radius:12px;' +
      'background:rgba(40,28,16,0.78);color:#fff;font:700 18px system-ui;pointer-events:none;z-index:99999;opacity:0;transition:opacity .15s';
    document.body.appendChild(key);
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || e.repeat) return;
      key.textContent = '␣ 空格键 按住…';
      key.style.opacity = '1';
    }, true);
    window.addEventListener('keyup', (e) => {
      if (e.code !== 'Space') return;
      key.textContent = '␣ 空格键 松开';
      setTimeout(() => (key.style.opacity = '0'), 700);
    }, true);
  });
};

/** Counts accepted board presses, real drops and shakes (with their power) from inside the page. */
const instrument = (page) =>
  page.evaluate(() => {
    const q = window.__starlight;
    const log = (window.__log = { boardDowns: 0, drops: 0, shakes: [] });
    const down = q.pointerDown.bind(q);
    q.pointerDown = (x, y) => {
      const ok = down(x, y);
      if (ok) log.boardDowns++;
      return ok;
    };
    const drop = q.drop.bind(q);
    q.drop = () => {
      const had = q.held;
      drop();
      if (had && !q.held) log.drops++;
    };
    const shake = q.shake.bind(q);
    q.shake = (p) => {
      const ok = shake(p);
      if (ok) log.shakes.push(Math.round(Math.max(1, Math.min(1.9, p ?? 1)) * 100) / 100);
      return ok;
    };
  });

async function setup(viewport, { touch = false, video = false } = {}) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    hasTouch: touch,
    isMobile: touch,
    ...(video ? { recordVideo: { dir: VIDEO_DIR, size: viewport } } : {}),
  });
  await ctx.addInitScript(overlay);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
  await page.goto(url);
  await page.waitForTimeout(900);
  return { ctx, page };
}

const rect = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2, b: r.bottom, r: r.right }; }, sel);
const log = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__log)));
const ready = (page) => page.waitForFunction(() => window.__starlight.held && window.__starlight.heldPop > 0.9 && !window.__starlight.aiming, null, { timeout: 6000 });
const coolDone = (page) => page.waitForFunction(() => window.__starlight.shakeCooldownLeft() <= 0 && !document.getElementById('btn-shake').classList.contains('cooling'), null, { timeout: 4000 });
const btnState = (page) => page.evaluate(() => { const b = document.getElementById('btn-shake'); return { cls: b.className, charge: +b.style.getPropertyValue('--charge'), cool: +b.style.getPropertyValue('--cool'), gameCharge: window.__starlight.charge }; });
const overlap = (a, b) => !(a.r <= b.x || b.r <= a.x || a.b <= b.y || b.b <= a.y);

async function checkLayout(page, label) {
  const shell = await rect(page, '#shell');
  const rs = await rect(page, '#btn-restart');
  const sh = await rect(page, '#btn-shake');
  const vp = page.viewportSize();
  const inside = (r) => r.x >= shell.x - 0.5 && r.r <= shell.r + 0.5 && r.y >= shell.y && r.b <= Math.min(shell.b, vp.height) + 0.5;
  check(inside(rs) && inside(sh), `${label}: both bottom buttons fully visible inside the game frame`);
  check(!overlap(rs, sh), `${label}: restart circle and 震一震 do not overlap`);
  check(Math.abs(rs.cy - sh.cy) < 1, `${label}: buttons share one horizontal line`);
  check(rs.x < sh.x && sh.w > rs.w * 2.5, `${label}: small restart on the left, larger 震一震 to its right`);
  const groupMid = (rs.x + sh.r) / 2;
  const shellMid = shell.x + shell.w / 2;
  check(Math.abs(groupMid - shellMid) < 2 && sh.cx > shellMid, `${label}: group centered, 震一震 sits right of center`);
  const label2 = await page.evaluate(() => document.getElementById('btn-restart').getAttribute('aria-label'));
  check(label2 === '重新开始', `${label}: restart button has aria-label="重新开始"`);
  return { rs, sh, shell };
}

// ---------------------------------------------------------------- phone 390x844 (touch)
{
  const { ctx, page } = await setup({ width: 390, height: 844 }, { touch: true, video: true });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y, id: 1, radiusX: 8, radiusY: 8, force: 1 }] });
  const tapAt = async (x, y, hold = 90) => {
    await touch('touchStart', x, y);
    await sleep(hold);
    await touch('touchEnd');
  };
  const permissionAsked = await page.evaluate(() => {
    window.__permAsked = 0;
    const D = window.DeviceMotionEvent;
    if (D) D.requestPermission = () => { window.__permAsked++; return Promise.resolve('granted'); };
    window.__motionListeners = 0;
    const add = window.addEventListener;
    window.addEventListener = function (t, ...rest) { if (t === 'devicemotion') window.__motionListeners++; return add.call(this, t, ...rest); };
    return true;
  });
  const start = await rect(page, '#btn-start');
  await tapAt(start.cx, start.cy);
  await page.waitForTimeout(2400);
  check(permissionAsked && (await page.evaluate(() => window.__permAsked === 0 && window.__motionListeners === 0)), 'start tap asks for no motion permission and adds no devicemotion listener');
  check(await page.evaluate(() => document.getElementById('start-layer').hidden && !window.__starlight.paused), 'start tap starts the game');
  await instrument(page);
  await ready(page);
  const { sh, rs } = await checkLayout(page, 'phone 390x844');
  await page.screenshot({ path: `${out}/01-phone-default.png` });

  // tap: light shake, nothing dropped
  await tapAt(sh.cx, sh.cy, 110);
  await page.waitForTimeout(90);
  let L = await log(page);
  check(L.shakes.length === 1 && L.shakes[0] === 1, `tap 震一震 → one light shake at power 1.0 (got ${JSON.stringify(L.shakes)})`);
  check(L.drops === 0 && L.boardDowns === 0, 'tap 震一震 drops no star and never reaches the board');
  const st1 = await btnState(page);
  check(st1.cls.includes('cooling') && st1.cool > 0.6, `cooldown fill shows right after the shake (--cool ${st1.cool})`);

  // hammering it during cooldown: denied, still no drop
  for (let i = 0; i < 4; i++) {
    await tapAt(sh.cx + (i - 2) * 20, sh.cy, 50);
    await page.waitForTimeout(60);
  }
  L = await log(page);
  check(L.shakes.length === 1 && L.drops === 0 && L.boardDowns === 0, 'repeated taps during cooldown: no extra shake, no drop');
  await coolDone(page);
  await page.waitForTimeout(300);

  // hold to charge, slide off the button onto the board, release there
  await touch('touchStart', sh.cx, sh.cy);
  await page.waitForTimeout(520);
  const mid = await btnState(page);
  check(mid.cls.includes('charging') && mid.charge > 0.2 && mid.charge < 0.9 && mid.gameCharge > 0.2, `holding 震一震 charges (button --charge ${mid.charge.toFixed(2)}, board ${mid.gameCharge.toFixed(2)})`);
  await page.screenshot({ path: `${out}/02-phone-charging.png` });
  for (let k = 1; k <= 8; k++) {
    await touch('touchMove', sh.cx - k * 6, sh.cy - k * 45);
    await sleep(25);
  }
  await page.waitForTimeout(420);
  const full = await btnState(page);
  check(full.cls.includes('full') && full.charge === 1, 'charge reaches full and stays full while held, even with the finger off the button');
  await page.screenshot({ path: `${out}/02b-phone-charge-full-finger-off.png` });
  L = await log(page);
  check(L.boardDowns === 0, 'finger sliding from the button onto the board does not start aiming');
  await touch('touchEnd');
  await page.waitForTimeout(110);
  await page.screenshot({ path: `${out}/03-phone-release-shake-cooldown.png` });
  L = await log(page);
  check(L.shakes.length === 2 && L.shakes[1] >= 1.85, `release after full charge → strong shake (power ${L.shakes[1]})`);
  check(L.drops === 0 && L.boardDowns === 0, 'hold, slide off and release on the board: no star dropped');
  const fx = await page.evaluate(() => ({ dust: window.__starlight.effects.particles.filter((p) => p.kind === 'wave').length, cool: +document.getElementById('btn-shake').style.getPropertyValue('--cool') }));
  check(fx.dust > 0 && fx.cool > 0.6, 'release shows the rising dust wave and the cooldown fill');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/03b-phone-cooldown-draining.png` });
  await coolDone(page);

  // touchcancel mid-charge resets cleanly without shaking
  await touch('touchStart', sh.cx, sh.cy);
  await page.waitForTimeout(450);
  await touch('touchCancel');
  await page.waitForTimeout(120);
  const cancelled = await btnState(page);
  L = await log(page);
  check(L.shakes.length === 2 && cancelled.gameCharge === 0 && !/pressing|charging|full/.test(cancelled.cls), 'pointercancel mid-charge: no shake, charge and button state reset');
  // page hidden mid-charge
  await touch('touchStart', sh.cx, sh.cy);
  await page.waitForTimeout(450);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(60);
  await touch('touchEnd');
  await page.waitForTimeout(100);
  const blurred = await btnState(page);
  L = await log(page);
  check(L.shakes.length === 2 && blurred.gameCharge === 0 && !/charging|full/.test(blurred.cls), 'window blur mid-charge: press dropped, no shake on release');

  // restart circle: same level from scratch, no drop
  await ready(page);
  await page.evaluate(() => { const q = window.__starlight; q.score = 12; });
  await tapAt(rs.cx, rs.cy, 80);
  await page.waitForTimeout(700);
  const afterRestart = await page.evaluate(() => { const q = window.__starlight; return { level: q.levelIndex, score: q.score, pieces: q.pieces.length, seed: q.level.seed.length + 2 * (q.level.pairs?.length ?? 0) }; });
  L = await log(page);
  check(afterRestart.level === 0 && afterRestart.score === 0 && afterRestart.pieces === afterRestart.seed, 'restart circle reloads the current level');
  check(L.drops === 0 && L.boardDowns === 0, 'restart circle drops no star');

  // drag from the board down onto the shake button and release there: only the board drop happens
  await ready(page);
  const stage = await rect(page, '#stage');
  const k = stage.w / 592;
  await touch('touchStart', stage.x + 296 * k, stage.y + 430 * k);
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', stage.x + 296 * k + ((sh.cx - stage.x - 296 * k) * i) / 12, stage.y + 430 * k + ((sh.cy - stage.y - 430 * k) * i) / 12);
    await sleep(25);
  }
  const during = await btnState(page);
  await page.waitForTimeout(250);
  await touch('touchEnd');
  await page.waitForTimeout(150);
  L = await log(page);
  check(L.boardDowns === 1 && L.drops === 1, 'drag from the board onto the bar and release: exactly one star dropped');
  check(L.shakes.length === 2 && !/pressing|charging/.test(during.cls), 'that drag never presses 震一震');

  // a press that starts in the bar's empty space (between / beside the buttons) is ignored
  await page.waitForTimeout(600);
  await ready(page);
  await tapAt(sh.r + 30, sh.cy, 120);
  await tapAt((rs.r + sh.x) / 2, sh.cy, 120);
  await page.waitForTimeout(200);
  L = await log(page);
  check(L.boardDowns === 1 && L.drops === 1 && L.shakes.length === 2, 'taps on the bar outside the buttons do nothing');

  // pause menu: no shake / motion row left
  const back = await rect(page, '#btn-back');
  await tapAt(back.cx, back.cy, 60);
  await page.waitForTimeout(500);
  const pause = await page.evaluate(() => ({
    motion: !!document.querySelector('#modal-back .motion-row, #motion-status, #btn-motion'),
    text: document.getElementById('modal-back').innerText,
    toggles: document.querySelectorAll('#modal-back .toggle').length,
    chips: document.querySelectorAll('#level-chips .chip').length,
  }));
  check(!pause.motion && !pause.text.includes('摇一摇') && pause.toggles === 2 && pause.chips === 5, 'pause menu: no 摇一摇 row; music / sound switches and level picker remain');
  await page.screenshot({ path: `${out}/05-phone-pause-menu.png` });
  const cont = await rect(page, '#modal-back .primary');
  await tapAt(cont.cx, cont.cy, 60);
  await page.waitForTimeout(400);

  // long-press defaults are off on the controls
  const css = await page.evaluate(() => {
    const cs = (id) => getComputedStyle(document.getElementById(id));
    const b = cs('btn-shake');
    return { ta: b.touchAction, us: b.userSelect || b.webkitUserSelect, callout: b.webkitTouchCallout, bar: cs('bottom-bar').touchAction, canvas: cs('game').touchAction };
  });
  check(css.ta === 'none' && css.us === 'none' && css.bar === 'none' && css.canvas === 'none' && (css.callout === 'none' || css.callout === undefined), `controls and board: touch-action / user-select / touch-callout disabled (${JSON.stringify(css)})`);
  const ctxMenu = await page.evaluate(() => {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.getElementById('btn-shake').dispatchEvent(e);
    return e.defaultPrevented;
  });
  check(ctxMenu, 'long-press context menu is suppressed on 震一震');

  // physics stays sound under repeated full-power shakes on every level
  const bounds = await page.evaluate(() => {
    const q = window.__starlight;
    const bad = [];
    for (let lv = 0; lv < q.levelCount; lv++) {
      q.loadLevel(lv);
      for (let i = 0; i < 12; i++) {
        q.lastShakeAt = -1e9;
        q.shake(1.9);
        for (let f = 0; f < 40; f++) q.frame(1 / 60);
        for (const p of q.pieces) {
          const { x, y } = p.part.position;
          if (!Number.isFinite(x) || !Number.isFinite(y) || x < p.r - 6 || x > 592 - p.r + 6 || y < 170 - 4 || y > 1000) bad.push([lv + 1, Math.round(x), Math.round(y)]);
        }
      }
    }
    q.loadLevel(0);
    return bad;
  });
  check(bounds.length === 0, `12 full-power shakes per level keep every star inside the box (${bounds.length} escapes)`);

  await page.close();
  const v = await page.video()?.path();
  await ctx.close();
  if (v) fs.copyFileSync(v, path.join(out, 'phone-shake-walkthrough.webm'));
}

// ---------------------------------------------------------------- phone 375x667 (layout only)
{
  const { ctx, page } = await setup({ width: 375, height: 667 }, { touch: true });
  await page.tap('#btn-start');
  await page.waitForTimeout(2400);
  await checkLayout(page, 'phone 375x667');
  await page.screenshot({ path: `${out}/06-phone-375x667.png` });
  await ctx.close();
}

// ---------------------------------------------------------------- desktop 1440x900 (mouse + Space)
{
  const { ctx, page } = await setup({ width: 1440, height: 900 });
  await page.click('#btn-start');
  await page.waitForTimeout(2400);
  await instrument(page);
  await ready(page);
  const { sh } = await checkLayout(page, 'desktop 1440x900');
  await page.screenshot({ path: `${out}/04-desktop-1440x900.png` });

  await page.keyboard.down('Space');
  await page.waitForTimeout(90);
  await page.keyboard.up('Space');
  await page.waitForTimeout(80);
  let L = await log(page);
  check(L.shakes.length === 1 && L.shakes[0] === 1, `short Space → light shake (${JSON.stringify(L.shakes)})`);
  check((await btnState(page)).cls.includes('cooling'), 'Space shake shows cooldown on the button');
  await coolDone(page);

  await page.keyboard.down('Space');
  await page.waitForTimeout(150);
  await page.keyboard.down('Space'); // auto-repeat keydown (repeat: true) must be ignored
  await page.keyboard.down('Space');
  await page.waitForTimeout(350);
  const kb = await btnState(page);
  check(kb.cls.includes('pressing') && kb.cls.includes('charging') && kb.charge > 0.2, `holding Space charges and animates the button (--charge ${kb.charge.toFixed(2)})`);
  await page.screenshot({ path: `${out}/04b-desktop-space-charging.png` });
  await page.waitForTimeout(500);
  await page.keyboard.up('Space');
  await page.waitForTimeout(80);
  L = await log(page);
  check(L.shakes.length === 2 && L.shakes[1] >= 1.85, `long Space → full-power shake on release (power ${L.shakes[1]})`);
  check(L.drops === 0 && L.boardDowns === 0, 'Space never drops a star');
  await coolDone(page);

  // Space held while the window loses focus: dropped, release does nothing
  await page.keyboard.down('Space');
  await page.waitForTimeout(400);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.keyboard.up('Space');
  await page.waitForTimeout(80);
  L = await log(page);
  check(L.shakes.length === 2 && (await btnState(page)).gameCharge === 0, 'blur during a Space charge resets it without shaking');

  // mouse: hold on the button, drag out, release elsewhere
  await page.mouse.move(sh.cx, sh.cy);
  await page.mouse.down();
  await page.waitForTimeout(450);
  await page.mouse.move(sh.cx + 40, sh.cy - 260, { steps: 10 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(80);
  L = await log(page);
  check(L.shakes.length === 3 && L.shakes[2] > 1.1 && L.drops === 0 && L.boardDowns === 0, `mouse hold + drag off + release: charged shake (power ${L.shakes[2]}), no drop`);
  await coolDone(page);

  // mouse drag from the board onto the button
  await ready(page);
  const stage = await rect(page, '#stage');
  const k = stage.w / 592;
  await page.mouse.move(stage.x + 200 * k, stage.y + 420 * k);
  await page.mouse.down();
  await page.mouse.move(sh.cx, sh.cy, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(100);
  L = await log(page);
  check(L.drops === 1 && L.boardDowns === 1 && L.shakes.length === 3, 'desktop drag from the board onto the button: one drop, no shake');
  await ctx.close();
}

await browser.close();
console.log('errors', JSON.stringify(errors));
check(errors.length === 0, 'no console errors or warnings');
if (failures.length) {
  console.log(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
