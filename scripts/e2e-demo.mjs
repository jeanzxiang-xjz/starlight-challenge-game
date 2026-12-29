// End-to-end walkthrough in a 390x844 phone viewport through the level ladder: start layer, level 1 (aim, COMBO,
// third-merge burst, shake, baffle pair), level clear -> next level (board, score, target and baffles reset),
// level 2 play, records, pause menu (sound toggles, level picker), overflow -> retry stays on the level,
// clears up to level 5 and the final all-clear. Saves screenshots, a silent .webm screen recording and the
// game's own audio mix (audio.webm + events.json). Exits non-zero when a check fails.
// Usage: node scripts/e2e-demo.mjs [url] [outDir]   (CHROME_PATH overrides the browser)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const url = process.argv[2] || 'http://localhost:5173/';
const out = process.argv[3] || 'e2e-output';
const VIDEO_DIR = path.join(out, 'video');
fs.mkdirSync(out, { recursive: true });
fs.rmSync(VIDEO_DIR, { recursive: true, force: true });
const W = 390, H = 844, s = W / 592;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome' });
const ctx = await browser.newContext({
  viewport: { width: W, height: H },
  deviceScaleFactor: 2,
  recordVideo: { dir: VIDEO_DIR, size: { width: W, height: H } },
});
await ctx.addInitScript(() => {
  window.addEventListener('DOMContentLoaded', () => {
    const c = document.createElement('div');
    c.style.cssText = 'position:fixed;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;' +
      'background:rgba(60,40,20,0.25);border:2px solid rgba(255,255,255,0.95);box-shadow:0 1px 4px rgba(0,0,0,0.3);' +
      'pointer-events:none;z-index:99999;transition:transform .08s;transform:translate(-100px,-100px)';
    document.body.appendChild(c);
    let x = -100, y = -100, down = false;
    const upd = () => (c.style.transform = `translate(${x}px,${y}px) scale(${down ? 0.75 : 1})`);
    window.addEventListener('pointermove', (e) => { x = e.clientX; y = e.clientY; upd(); }, true);
    window.addEventListener('pointerdown', (e) => { x = e.clientX; y = e.clientY; down = true; upd(); }, true);
    window.addEventListener('pointerup', () => { down = false; upd(); }, true);
    const key = document.createElement('div');
    key.style.cssText = 'position:fixed;left:50%;bottom:120px;transform:translateX(-50%);padding:8px 18px;border-radius:12px;' +
      'background:rgba(40,28,16,0.78);color:#fff;font:700 18px system-ui;pointer-events:none;z-index:99999;opacity:0;transition:opacity .15s';
    document.body.appendChild(key);
    let hide = 0;
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Space') return;
      key.textContent = '␣ 空格键 · 震一震';
      key.style.opacity = '1';
      clearTimeout(hide);
      hide = setTimeout(() => (key.style.opacity = '0'), 1000);
    }, true);
  });
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });

const g = (fn, arg) => page.evaluate(fn, arg);
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const ready = () => page.waitForFunction(() => window.__starlight.held && window.__starlight.heldPop > 0.9, null, { timeout: 6000 });
const force = (held) => g((h) => { window.__starlight.held = h; }, held);
const glide = async (x0, x1, y, steps = 14, delay = 22) => {
  for (let k = 1; k <= steps; k++) {
    await page.mouse.move((x0 + ((x1 - x0) * k) / steps) * s, y * s);
    await page.waitForTimeout(delay);
  }
};
async function dropAt(x, { held, from = 296, y = 430, pause = 120 } = {}) {
  await ready();
  if (held) await force(held);
  await page.mouse.move(from * s, y * s);
  await page.waitForTimeout(80);
  await page.mouse.down();
  await glide(from, x, y);
  await page.waitForTimeout(pause);
  await page.mouse.up();
}
const t0 = Date.now();
const marks = [];
const mark = (name) => marks.push([name, (Date.now() - t0) / 1000]);
async function startAudioCapture() {
  await g(() => {
    const stream = window.__starlightAudio.captureStream();
    const rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 128000 });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.start(250);
    window.__rec = { rec, chunks };
  });
  mark('audio-start');
}
async function saveAudio() {
  const b64 = await g(() => new Promise((resolve) => {
    const { rec, chunks } = window.__rec;
    rec.onstop = async () => {
      const buf = await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer();
      let bin = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      resolve(btoa(bin));
    };
    rec.stop();
  }));
  fs.writeFileSync(path.join(out, 'audio.webm'), Buffer.from(b64, 'base64'));
  fs.writeFileSync(path.join(out, 'events.json'), JSON.stringify(marks, null, 1));
}
const state = () =>
  g(() => {
    const q = window.__starlight;
    return {
      level: q.levelIndex + 1,
      score: q.score,
      combo: q.combo,
      pieces: q.pieces.length,
      baffles: q.level.baffles.length,
      seed: q.level.seed.length + 2 * (q.level.pairs?.length ?? 0),
      over: q.over,
      cleared: q.cleared,
      chip: document.getElementById('level-chip').textContent,
      max: document.getElementById('score-max').textContent,
    };
  });
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};
const LEVELS = [
  { target: 80, baffles: 1 },
  { target: 130, baffles: 2 },
  { target: 160, baffles: 3 },
  { target: 210, baffles: 2 },
  { target: 250, baffles: 4 },
];
async function expectFreshLevel(n, label) {
  const st = await state();
  const L = LEVELS[n - 1];
  console.log(label, JSON.stringify(st));
  check(st.level === n && st.chip === `第 ${n}/5 关` && st.max === `/${L.target}`, `${label}: header shows 第 ${n}/5 关 and /${L.target}`);
  check(st.score === 0 && !st.over && !st.cleared, `${label}: score reset to 0`);
  check(st.pieces === st.seed, `${label}: board holds only the ${st.seed} starting pieces (got ${st.pieces})`);
  check(st.baffles === L.baffles, `${label}: ${L.baffles} baffles`);
}
/** Drops a matching sparkle onto the highest reachable single sparkle. */
async function dropOnMatch() {
  const t = await g(() => {
    const q = window.__starlight;
    const under = (x, y) => q.level.baffles.some((b) => x > Math.min(b.x0, b.x1) - 30 && x < Math.max(b.x0, b.x1) + 30 && b.y0 + (b.y1 - b.y0) * Math.max(0, Math.min(1, (x - b.x0) / (b.x1 - b.x0))) < y);
    const c = q.pieces
      .filter((p) => p.tier === 0 && p.part.parent === p.part && !under(p.part.position.x, p.part.position.y))
      .sort((a, b) => a.part.position.y - b.part.position.y)[0];
    return c ? { x: c.part.position.x, color: c.color } : null;
  });
  if (!t) return false;
  await dropAt(Math.min(560, Math.max(32, t.x)), { held: { kind: 'single', colors: [t.color] } });
  return true;
}
/** Brings the score just under the level target, then crosses it with a real merge. */
async function clearLevel() {
  const target = await g(() => window.__starlight.level.target);
  await g((t) => { const q = window.__starlight; q.score = t - 2; q.events.onScore(t - 2); }, target);
  for (let attempt = 0; attempt < 6 && !(await state()).cleared; attempt++) {
    if (!(await dropOnMatch())) break;
    await page.waitForFunction(() => window.__starlight.cleared, null, { timeout: 1800 }).catch(() => {});
  }
  if (!(await state()).cleared) await g(() => window.__starlight.addScore(4));
  await page.waitForSelector('#modal-win:not([hidden])', { timeout: 5000 });
  await page.waitForTimeout(450);
}
const clickEl = async (sel, wait = 600) => {
  await page.hover(sel);
  await page.waitForTimeout(220);
  await page.click(sel);
  await page.waitForTimeout(wait);
};

await page.goto(url);
await page.waitForTimeout(1400);
await shot('00-start-layer');
await clickEl('#btn-start', 450);
await shot('01a-level1-intro-toast');
await page.waitForTimeout(2000);
await shot('01-level1-initial');
await expectFreshLevel(1, 'level 1 start');
const dropSample = await g(async () => {
  const q = window.__starlight;
  let single = 0, level2 = 0, pair = 0, bad = 0;
  for (let i = 0; i < 80; i++) {
    q.held = null;
    q.nextSpawnAt = 0;
    const start = performance.now();
    while (!q.held && performance.now() - start < 500) await new Promise((r) => requestAnimationFrame(r));
    if (!q.held) { bad++; continue; }
    if (q.held.kind === 'pair') pair++;
    else {
      single++;
      const tier = q.held.tier ?? 0;
      if (tier === 1) level2++;
      if (tier > 1) bad++;
    }
  }
  return { single, level2, pair, bad, ratio: single ? level2 / single : 0 };
});
console.log('drop sample', JSON.stringify(dropSample));
check(dropSample.bad === 0 && dropSample.single > 40, 'sampled held drops without invalid tiers');
check(dropSample.ratio >= 0.15 && dropSample.ratio <= 0.5, `level-2 drop ratio ${dropSample.ratio.toFixed(2)} is near 0.30`);
const mergeOk = await g(() => {
  const q = window.__starlight;
  q.mergesEnabled = true;
  const a = q.addSingle('teal', 1, 180, 520);
  const b = q.addSingle('teal', 1, 230, 520);
  a.bornAt = -10000;
  b.bornAt = -10000;
  for (let i = 0; i < 90; i++) q.frame(1 / 60);
  const made = q.pieces.some((p) => p.color === 'teal' && p.tier === 2);
  const c = q.addSingle('pink', 2, 300, 500);
  const d = q.addSingle('pink', 2, 360, 500);
  c.bornAt = -10000;
  d.bornAt = -10000;
  const before = q.score;
  for (let i = 0; i < 90; i++) q.frame(1 / 60);
  return { made, burstScore: q.score - before, hollowGone: !q.pieces.includes(c) && !q.pieces.includes(d) };
});
check(mergeOk.made, 'two level-2 stars merge into level-3');
check(mergeOk.burstScore >= 16 && mergeOk.hollowGone, `third-merge burst still scores (${mergeOk.burstScore})`);
await g(() => window.__starlight.reset());
await expectFreshLevel(1, 'level 1 after drop checks');

// aim: drag the held sparkle left and right along the launch line, then drop on the teal sparkle that tops the
// level's teal ladder (sparkle -> star -> hollow star -> burst)
await ready();
await force({ kind: 'single', colors: ['teal'] });
const teal = await g(() => {
  const p = window.__starlight.pieces.find((q) => q.color === 'teal' && q.tier === 0);
  return p ? p.part.position.x : 420;
});
await page.mouse.move(296 * s, 430 * s);
await page.mouse.down();
await startAudioCapture();
mark('aim-drag');
await glide(296, 110, 430, 18, 26);
await shot('02-aim-drag');
await glide(110, 520, 430, 22, 26);
await glide(520, teal, 430, 10, 26);
await page.waitForTimeout(150);
await page.mouse.up();
mark('drop');
await page.waitForTimeout(330);
await shot('03-falling');
await page.waitForFunction(() => window.__starlight.combo >= 1, null, { timeout: 4000 }).catch(() => {});
await page.waitForTimeout(150);
await shot('04-merge');
await page.waitForFunction(() => window.__starlight.combo >= 2, null, { timeout: 3000 }).catch(() => {});
await page.waitForTimeout(200);
await shot('05-combo');
mark('combo');
const ladder = await state();
console.log('after teal ladder', JSON.stringify(ladder));
check(ladder.combo >= 2 && ladder.score > 0, 'level 1: teal drop chains into a COMBO');
await page.waitForFunction(() => window.__starlight.score >= 20, null, { timeout: 3000 }).catch(() => {});
await page.waitForTimeout(140);
await shot('05b-third-merge-burst');
const burst = await state();
console.log('after burst', JSON.stringify(burst));
check(burst.score >= 20, 'level 1: ladder ends in a hollow-star burst (+16)');
await page.waitForTimeout(1200);

// shake (Space mirrors the 震一震 button)
await page.keyboard.press('Space');
mark('shake');
await page.waitForTimeout(160);
await shot('05c-shake');
check(await g(() => window.__starlight.effects.shake > 0 || window.__starlight.lastShakeAt > 0), 'shake works');
await page.waitForTimeout(1300);

// linked pair tumbling onto the level-1 baffle
await dropAt(250, { held: { kind: 'pair', colors: ['orange', 'blue'] } });
await page.waitForTimeout(520);
await shot('06-pair-baffle');
await page.waitForTimeout(1500);
for (let k = 0; k < 2; k++) {
  await dropOnMatch();
  await page.waitForTimeout(950);
}
await shot('07-level1-play');
console.log('level 1 play', JSON.stringify(await state()));

// clear level 1
await clearLevel();
mark('win');
await shot('09-level1-clear-modal');
check(await g(() => document.getElementById('btn-win-next').textContent === '下一关（第 2 关）' && document.getElementById('win-title').textContent === '第 1 关通关！'), 'level 1 clear modal offers 下一关（第 2 关）');
await clickEl('#btn-win-next', 500);
mark('next-level');
await shot('10a-level2-intro-toast');
await page.waitForTimeout(1900);
await shot('10-level2-reset');
await expectFreshLevel(2, 'level 2 after 下一关');

// play a little of level 2
for (let k = 0; k < 4; k++) {
  await dropOnMatch();
  await page.waitForTimeout(1000);
}
await shot('11-level2-play');
const l2 = await state();
console.log('level 2 play', JSON.stringify(l2));
check(l2.level === 2 && l2.score > 0, 'level 2 is playable and scores');

// records: level 1 cleared, level 2 unlocked, 3-5 locked
await clickEl('#btn-records');
await shot('12-records-modal');
check(await g(() => [...document.querySelectorAll('#rec-levels .tag')].map((t) => t.textContent).join(',')).then((t) => t.startsWith('已通关,未通关,未解锁')), 'records list per-level status');
await clickEl('#modal-records .primary', 400);

// pause menu: sound switches and the level picker (only unlocked levels are selectable)
await clickEl('#btn-back', 450);
await page.click('#tgl-music');
mark('music-off');
await page.waitForTimeout(300);
await shot('13-pause-menu');
check(await g(() => [...document.querySelectorAll('#level-chips .chip')].map((c) => (c.disabled ? 'x' : 'o')).join('')) .then((v) => v === 'ooxxx'), 'level picker: 1-2 open, 3-5 locked');
await page.waitForTimeout(1500);
await page.click('#tgl-music');
mark('music-on');
await page.waitForTimeout(700);
await clickEl('#modal-back .primary', 400);

// overflow: pile big pieces above the dashed line until the level is lost
for (let row = 0; row < 4; row++) {
  await g((r) => {
    const q = window.__starlight;
    q.mergesEnabled = false; // keep the overflow pile intact; reset() turns merging back on
    const cs = ['orange', 'teal', 'pink', 'blue', 'purple'];
    for (let i = 0; i < 4; i++) q.addSingle(cs[(r * 4 + i) % 5], 2, 75 + i * 147, 245);
  }, row);
  await page.waitForTimeout(650);
}
await page.waitForFunction(() => window.__starlight.dangerOn, null, { timeout: 8000 }).catch(() => {});
mark('warn');
await page.waitForTimeout(400);
await shot('14-danger-warning');
await page.waitForSelector('#modal-over:not([hidden])', { timeout: 10000 });
mark('lose');
await page.waitForTimeout(500);
await shot('15-level2-overflow');
await clickEl('#btn-again', 1200);
mark('retry');
await shot('16-level2-retry');
await expectFreshLevel(2, 'level 2 after 再试本关');

// bottom restart mid-level keeps the level too
await dropAt(400, { held: { kind: 'single', colors: ['blue'] } });
await page.waitForTimeout(800);
await clickEl('#btn-restart', 900);
await expectFreshLevel(2, 'level 2 after 重新开始');

// clear level 2 -> level 3 layout
await clearLevel();
await clickEl('#btn-win-next', 2300);
await shot('17-level3-layout');
await expectFreshLevel(3, 'level 3');

// levels 3 and 4 -> level 5, then the final clear
await clearLevel();
await clickEl('#btn-win-next', 2300);
await shot('18-level4-layout');
await expectFreshLevel(4, 'level 4');
await clearLevel();
await clickEl('#btn-win-next', 2300);
await shot('19-level5-layout');
await expectFreshLevel(5, 'level 5');
await clearLevel();
await shot('20-all-clear-modal');
check(await g(() => document.getElementById('win-title').textContent === '全部通关！' && document.getElementById('btn-win-next').textContent === '从第 1 关再玩' && document.getElementById('btn-win-replay').textContent === '重玩第 5 关'), 'final clear: 全部通关！ with 从第 1 关再玩 / 重玩第 5 关');
await clickEl('#btn-win-next', 2300);
await expectFreshLevel(1, 'back to level 1');
await clickEl('#btn-records');
await shot('21-records-all-cleared');
check(await g(() => document.getElementById('rec-progress').textContent === '5/5'), 'records: 5/5 levels cleared');
await clickEl('#modal-records .primary', 400);
console.log('records', await page.evaluate(() => localStorage.getItem('starlight-challenge:records:v2')));

await page.waitForTimeout(1000);
await saveAudio();
console.log('errors', JSON.stringify(errors));
check(errors.length === 0, 'no console errors or warnings');
const video = page.video();
await ctx.close();
await browser.close();
console.log('video', await video.path());
if (failures.length) {
  console.log(`${failures.length} check(s) failed`);
  process.exit(1);
}
