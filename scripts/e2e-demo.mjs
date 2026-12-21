// End-to-end walkthrough in a 390x844 phone viewport: aim, merge, COMBO, baffle pair, clear,
// records, overflow game over and restart. Saves screenshots plus a .webm recording.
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
const state = () => g(() => { const q = window.__starlight; return { score: q.score, combo: q.combo, pieces: q.pieces.length, over: q.over, cleared: q.cleared }; });

await page.goto(url);
await page.waitForTimeout(1400);
await shot('01-initial');

// aim: drag the held sparkle left and right along the launch line
await ready();
await force({ kind: 'single', colors: ['orange'] });
await page.mouse.move(296 * s, 430 * s);
await page.mouse.down();
await glide(296, 110, 430, 18, 26);
await shot('02-aim-drag');
await glide(110, 470, 430, 22, 26);
await glide(470, 565, 430, 8, 26);
await page.waitForTimeout(150);
await page.mouse.up();
await page.waitForTimeout(330);
await shot('03-falling');
// orange sparkle + orange sparkle -> orange star, which then touches the orange star -> COMBO
await page.waitForFunction(() => window.__starlight.combo >= 1, null, { timeout: 4000 }).catch(() => {});
await page.waitForTimeout(150);
await shot('04-merge');
await page.waitForFunction(() => window.__starlight.combo >= 2, null, { timeout: 3000 }).catch(() => {});
await page.waitForTimeout(200);
await shot('05-combo');
console.log('after combo', JSON.stringify(await state()));
await page.waitForTimeout(900);

// linked pair tumbling onto the left striped baffle
await dropAt(165, { held: { kind: 'pair', colors: ['teal', 'pink'] } });
await page.waitForTimeout(520);
await shot('06-pair-baffle');
await page.waitForTimeout(1500);
await shot('07-pair-landed');

// a few more ordinary drops
for (const [x, c] of [[125, 'pink'], [254, 'blue'], [430, 'purple'], [30, 'purple']]) {
  await dropAt(x, { held: { kind: 'single', colors: [c] } });
  await page.waitForTimeout(950);
}
await shot('08-after-drops');
console.log('after drops', JSON.stringify(await state()));

// push the score near the target, then merge across 300 to trigger the clear
await g(() => { const q = window.__starlight; q.score = 298; q.events.onScore(298); });
for (let attempt = 0; attempt < 5 && !(await state()).cleared; attempt++) {
  const target = await g(() => {
    const q = window.__starlight;
    const t = q.pieces.filter((p) => p.tier === 0 && p.part.parent === p.part).sort((a, b) => a.part.position.y - b.part.position.y)[0];
    return t ? { x: t.part.position.x, color: t.color } : null;
  });
  console.log('win target', JSON.stringify(target));
  if (!target) break;
  await dropAt(target.x, { held: { kind: 'single', colors: [target.color] } });
  await page.waitForFunction(() => window.__starlight.cleared, null, { timeout: 1600 }).catch(() => {});
}
await page.waitForTimeout(450);
await shot('09-clear-celebration');
await page.waitForSelector('#modal-win:not([hidden])', { timeout: 5000 });
await page.waitForTimeout(500);
await shot('10-win-modal');
await page.hover('#btn-continue');
await page.waitForTimeout(250);
await page.click('#btn-continue');
await page.waitForTimeout(600);

// records modal
await page.hover('#btn-records');
await page.waitForTimeout(250);
await page.click('#btn-records');
await page.waitForTimeout(600);
await shot('11-records-modal');
await page.hover('#modal-records .primary');
await page.waitForTimeout(250);
await page.click('#modal-records .primary');
await page.waitForTimeout(500);

// overflow: pile big pieces above the dashed line until the game ends
await g(() => {
  const q = window.__starlight;
  const cs = ['orange', 'teal', 'pink', 'blue', 'purple'];
  for (let i = 0; i < 12; i++) q.addSingle(cs[i % 5], 2 + (i % 2), 70 + (i % 4) * 150, 120 - Math.floor(i / 4) * 150);
});
await page.waitForFunction(() => window.__starlight.dangerOn, null, { timeout: 8000 }).catch(() => {});
await page.waitForTimeout(400);
await shot('12-danger-warning');
await page.waitForSelector('#modal-over:not([hidden])', { timeout: 10000 });
await page.waitForTimeout(500);
await shot('13-game-over');
await page.hover('#btn-again');
await page.waitForTimeout(250);
await page.click('#btn-again');
await page.waitForTimeout(1200);
await shot('14-restarted');
console.log('after restart', JSON.stringify(await state()));

// restart button mid-game
await dropAt(400, { held: { kind: 'single', colors: ['blue'] } });
await page.waitForTimeout(800);
await page.hover('#btn-restart');
await page.waitForTimeout(250);
await page.click('#btn-restart');
await page.waitForTimeout(900);
console.log('after restart button', JSON.stringify(await state()));
console.log('records', await page.evaluate(() => localStorage.getItem('starlight-challenge:records:v1')));
console.log('errors', JSON.stringify(errors));
const video = page.video();
await ctx.close();
await browser.close();
console.log('video', await video.path());
