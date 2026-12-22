// End-to-end walkthrough in a 390x844 phone viewport: start layer, aim, merge, COMBO, third-merge burst, shake,
// baffle pair, clear, records, sound toggles, overflow game over and restart. Saves screenshots,
// a silent .webm screen recording, and the game's own audio mix (audio.webm + events.json).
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
      key.textContent = '␣ 空格键 · 摇一摇';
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
const state = () => g(() => { const q = window.__starlight; return { score: q.score, combo: q.combo, pieces: q.pieces.length, over: q.over, cleared: q.cleared }; });

await page.goto(url);
await page.waitForTimeout(1400);
await shot('00-start-layer');
await page.hover('#btn-start');
await page.waitForTimeout(250);
await page.click('#btn-start');
await page.waitForTimeout(700);
await shot('01-initial');

// aim: drag the held sparkle left and right along the launch line
await ready();
await force({ kind: 'single', colors: ['orange'] });
await page.mouse.move(296 * s, 430 * s);
await page.mouse.down();
await startAudioCapture();
mark('aim-drag');
await glide(296, 110, 430, 18, 26);
await shot('02-aim-drag');
await glide(110, 470, 430, 22, 26);
await glide(470, 565, 430, 8, 26);
await page.waitForTimeout(150);
await page.mouse.up();
mark('drop');
await page.waitForTimeout(330);
await shot('03-falling');
// orange sparkle + orange sparkle -> orange star, which then touches the orange star -> COMBO
await page.waitForFunction(() => window.__starlight.combo >= 1, null, { timeout: 4000 }).catch(() => {});
await page.waitForTimeout(150);
await shot('04-merge');
await page.waitForFunction(() => window.__starlight.combo >= 2, null, { timeout: 3000 }).catch(() => {});
await page.waitForTimeout(200);
await shot('05-combo');
mark('combo');
console.log('after combo', JSON.stringify(await state()));
await page.waitForTimeout(900);

// third merge: an orange hollow star dropped onto the one the COMBO just made bursts both
const donut = await g(() => {
  const q = window.__starlight;
  const d = q.pieces.find((p) => p.color === 'orange' && p.tier === 2);
  if (!d) return null;
  q.addSingle('orange', 2, Math.min(520, Math.max(70, d.part.position.x)), 300);
  return { x: d.part.position.x, y: d.part.position.y };
});
console.log('burst target', JSON.stringify(donut));
const before = (await state()).score;
await page.waitForFunction((b) => window.__starlight.score > b, before, { timeout: 4000 }).catch(() => {});
mark('burst');
await page.waitForTimeout(140);
await shot('05b-third-merge-burst');
console.log('after burst', JSON.stringify({ ...(await state()), maxTier: await g(() => Math.max(...window.__starlight.pieces.map((p) => p.tier))) }));
await page.waitForTimeout(1400);

// shake (Space stands in for shaking the phone)
await page.keyboard.press('Space');
mark('shake');
await page.waitForTimeout(160);
await shot('05c-shake');
await page.waitForTimeout(1300);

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
mark('win');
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

// pause menu holds the sound switches; music off for a moment, then back on
await page.hover('#btn-back');
await page.waitForTimeout(250);
await page.click('#btn-back');
await page.waitForTimeout(500);
await page.click('#tgl-music');
mark('music-off');
await page.waitForTimeout(300);
await shot('11b-pause-sound-toggles');
await page.waitForTimeout(1700);
await page.click('#tgl-music');
mark('music-on');
await page.waitForTimeout(900);
await page.hover('#modal-back .primary');
await page.waitForTimeout(200);
await page.click('#modal-back .primary');
await page.waitForTimeout(500);

// overflow: pile big pieces above the dashed line until the game ends
for (let row = 0; row < 3; row++) {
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
await shot('12-danger-warning');
await page.waitForSelector('#modal-over:not([hidden])', { timeout: 10000 });
mark('lose');
await page.waitForTimeout(500);
await shot('13-game-over');
await page.hover('#btn-again');
await page.waitForTimeout(250);
await page.click('#btn-again');
mark('restart');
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
await page.waitForTimeout(1500);
await saveAudio();
console.log('errors', JSON.stringify(errors));
const video = page.video();
await ctx.close();
await browser.close();
console.log('video', await video.path());
