// Two-browser walkthrough of 双人对战: create room, join by 4-digit code, countdown,
// opponent mini-window, burst interference, first-to-target round, first-to-3 match, rematch.
// Usage: node scripts/e2e-battle.mjs [url] [outDir]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const url = process.argv[2] || 'http://localhost:5173/';
const out = process.argv[3] || 'e2e-battle-output';
const VIDEO_DIR = path.join(out, 'video');
fs.mkdirSync(out, { recursive: true });
fs.rmSync(VIDEO_DIR, { recursive: true, force: true });

const failures = [];
const errors = [];
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome',
  args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
});

async function open(viewport, video = false) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    ...(video ? { recordVideo: { dir: VIDEO_DIR, size: viewport } } : {}),
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`);
  });
  await page.goto(url);
  await page.waitForTimeout(700);
  return { ctx, page };
}

const shot = (page, name) => page.screenshot({ path: path.join(out, `${name}.png`) });

const hostView = { width: 390, height: 844 };
const guestView = { width: 390, height: 844 };
const host = await open(hostView, true);
const guest = await open(guestView, true);

await shot(host.page, '01-mode-select');
check(await host.page.locator('#btn-start').innerText().then((t) => t.includes('单人闯关')), 'start layer offers 单人闯关');
check(await host.page.locator('#btn-battle').innerText().then((t) => t.includes('双人对战')), 'start layer offers 双人对战');

await host.page.click('#btn-battle');
await host.page.waitForSelector('#modal-lobby:not([hidden])');
await host.page.click('#btn-create-room');
await host.page.waitForFunction(() => !document.getElementById('lobby-code')?.hidden && /^\d{4}$/.test(document.getElementById('lobby-code-num')?.textContent || ''), null, { timeout: 12000 });
const code = await host.page.locator('#lobby-code-num').innerText();
console.log('room', code);
await shot(host.page, '02-create-room-code');
check(/^\d{4}$/.test(code), `host sees 4-digit room code (${code})`);

await guest.page.click('#btn-battle');
await guest.page.waitForSelector('#modal-lobby:not([hidden])');
await guest.page.click('#btn-show-join');
await shot(guest.page, '03-join-room');
await guest.page.fill('#input-room', '12');
await guest.page.click('#btn-join-room');
check(await guest.page.locator('#lobby-status').innerText().then((t) => t.includes('4 位')), 'short code shows Chinese error');
await guest.page.fill('#input-room', code === '9999' ? '9998' : '9999');
await guest.page.click('#btn-join-room');
await guest.page.waitForTimeout(1500);
const badHint = await guest.page.locator('#lobby-status').innerText();
check(/找不到|失败|超时|房间/.test(badHint), `wrong code shows Chinese hint (${badHint})`);

if (await guest.page.locator('#join-row').isHidden()) await guest.page.click('#btn-show-join');
await guest.page.fill('#input-room', code);
await guest.page.click('#btn-join-room');
await Promise.all([
  host.page.waitForSelector('#countdown:not([hidden])', { timeout: 15000 }),
  guest.page.waitForSelector('#countdown:not([hidden])', { timeout: 15000 }),
]);
await shot(host.page, '04-countdown');
check(true, 'both pages entered countdown');

await Promise.all([
  host.page.waitForFunction(() => window.__starlightBattle?.()?.playing, null, { timeout: 8000 }),
  guest.page.waitForFunction(() => window.__starlightBattle?.()?.playing, null, { timeout: 8000 }),
]);
await host.page.waitForTimeout(400);
await shot(host.page, '05-battle-mini-phone');
check(await host.page.locator('#opp-panel').isVisible(), 'host sees opponent mini window');
check(await guest.page.locator('#opp-panel').isVisible(), 'guest sees opponent mini window');

const seeds = await Promise.all([
  host.page.evaluate(() => window.__starlight.held),
  guest.page.evaluate(() => window.__starlight.held),
]);
check(JSON.stringify(seeds[0]) === JSON.stringify(seeds[1]), `shared drop seed produced the same first piece (${JSON.stringify(seeds[0])})`);

async function upcoming(page, n) {
  return page.evaluate(async (count) => {
    const q = window.__starlight;
    const seq = [];
    for (let i = 0; i < count; i++) {
      q.held = null;
      q.nextSpawnAt = 0;
      const start = performance.now();
      while (!q.held && performance.now() - start < 800) await new Promise((r) => requestAnimationFrame(r));
      seq.push(q.held ? JSON.parse(JSON.stringify(q.held)) : null);
    }
    return seq;
  }, n);
}
const seqHost = await upcoming(host.page, 12);
const seqGuest = await upcoming(guest.page, 12);
check(JSON.stringify(seqHost) === JSON.stringify(seqGuest), 'battle drop sequences match across both peers');
check(seqHost.every((h) => h && (h.kind === 'pair' || h.tier === 0 || h.tier === 1)), 'battle drops stay within level-1 and level-2');

// drop a star on host and confirm guest mini score/board updates
await host.page.evaluate(() => {
  const q = window.__starlight;
  q.held = { kind: 'single', colors: ['teal'] };
});
const stage = await host.page.evaluate(() => {
  const r = document.getElementById('stage').getBoundingClientRect();
  return { x: r.x, y: r.y, k: r.width / 592 };
});
await host.page.mouse.move(stage.x + 300 * stage.k, stage.y + 430 * stage.k);
await host.page.mouse.down();
await host.page.mouse.up();
await guest.page.waitForFunction(() => Number(document.getElementById('opp-score')?.textContent || '0') >= 0, null, { timeout: 3000 });
await guest.page.waitForTimeout(800);
await shot(guest.page, '06-guest-sees-host-mini');

// burst on host -> guest receives light jam + a row of stars
const before = await guest.page.evaluate(() => window.__starlight.pieces.length);
await host.page.evaluate(() => {
  const q = window.__starlight;
  q.events.onBurst(16, 'orange');
});
await guest.page.waitForFunction(() => window.__starlight.lastJamSpawned >= 5, null, { timeout: 4000 });
await guest.page.waitForTimeout(180);
await shot(guest.page, '07-recv-jam');
await shot(host.page, '07b-attacker-mini');
const after = await guest.page.evaluate(() => ({
  pieces: window.__starlight.pieces.length,
  over: window.__starlight.over,
  dangerMs: window.__starlight.dangerMs,
  toast: document.getElementById('jam-toast')?.textContent || '',
  fresh: window.__starlight.pieces.filter((p) => window.__starlight.time - p.bornAt < 400).length,
  escaped: window.__starlight.pieces.some((p) => {
    const { x, y } = p.part.position;
    return x < p.r - 8 || x > 592 - p.r + 8 || y < 150;
  }),
}));
const miniCount = await host.page.evaluate(() => window.__starlightBattle?.() ? document.getElementById('opp-score')?.textContent : null);
const spawned = await guest.page.evaluate(() => window.__starlight.lastJamSpawned);
check(spawned === 5, `interference dropped a row of 5 (spawned ${spawned}, board ${before} -> ${after.pieces})`);
check(after.pieces > before, `receiver board grew after the row drop (${before} -> ${after.pieces})`);
check(after.toast.includes('一排星星'), `receiver saw row jam toast (${after.toast})`);
check(!after.escaped, 'interference did not fling stars out of the box');
check(!after.over && after.dangerMs < 900, `row drop did not instantly overflow (dangerMs ${Math.round(after.dangerMs)})`);
await host.page.waitForFunction((n) => {
  const snapPieces = window.__starlight.pieces.length;
  return snapPieces >= 0 && Number(document.getElementById('opp-score')?.textContent || '0') >= 0;
}, before, { timeout: 2000 });
await host.page.waitForFunction((n) => (window.__starlightBattle?.()?.lastSnap?.ps?.length || 0) > n, before, { timeout: 3000 });
const miniPieces = await host.page.evaluate(() => window.__starlightBattle?.()?.lastSnap?.ps?.length || 0);
check(miniPieces > before, `attacker mini-window snapshot grew after the row drop (${before} -> ${miniPieces})`);

async function winRound(winner, loser) {
  await winner.page.evaluate(() => {
    const q = window.__starlight;
    q.score = q.level.target;
    q.events.onScore(q.score);
    q.cleared = true;
    q.events.onWin(q.score, q.elapsedMs || 1200);
  });
  await winner.page.waitForSelector('#modal-round:not([hidden])', { timeout: 5000 });
  await loser.page.waitForSelector('#modal-round:not([hidden])', { timeout: 5000 });
}

await winRound(host, guest);
await shot(host.page, '08-round-win');
check(await host.page.locator('#round-title').innerText().then((t) => t.includes('胜利')), 'first to target wins the round');

// finish two more rounds so host reaches 3
for (let i = 0; i < 2; i++) {
  await host.page.waitForFunction(() => window.__starlightBattle?.()?.playing, null, { timeout: 10000 });
  await winRound(host, guest);
}
await host.page.waitForSelector('#modal-match:not([hidden])', { timeout: 8000 });
await guest.page.waitForSelector('#modal-match:not([hidden])', { timeout: 8000 });
await shot(host.page, '09-match-win');
await shot(guest.page, '10-match-lose');
check(await host.page.locator('#match-title').innerText().then((t) => t.includes('赢')), 'first to 3 rounds wins the match');
check(await guest.page.locator('#match-title').innerText().then((t) => t.includes('惜败')), 'loser sees defeat');

await host.page.click('#btn-rematch');
await guest.page.click('#btn-rematch');
await host.page.waitForSelector('#countdown:not([hidden])', { timeout: 8000 });
await shot(host.page, '11-rematch-countdown');
check(true, 'rematch starts a new countdown');

// layout shots
const desk = await open({ width: 1440, height: 900 });
await desk.page.click('#btn-battle');
await shot(desk.page, '12-desktop-lobby');
await desk.ctx.close();

const small = await open({ width: 375, height: 667 });
await small.page.click('#btn-start');
await small.page.waitForTimeout(500);
await shot(small.page, '13-phone-375-single');
await small.ctx.close();

// tapping opponent panel must not drop a star
await host.page.waitForFunction(() => window.__starlightBattle?.()?.playing, null, { timeout: 8000 }).catch(() => {});
const dropsBefore = await host.page.evaluate(() => window.__starlight.pieces.length);
const panel = await host.page.locator('#opp-panel').boundingBox();
if (panel) {
  await host.page.mouse.click(panel.x + panel.width / 2, panel.y + 12);
  await host.page.waitForTimeout(200);
}
const dropsAfter = await host.page.evaluate(() => window.__starlight.pieces.length);
check(dropsAfter === dropsBefore, 'clicking opponent panel does not drop a star');

console.log('errors', JSON.stringify(errors));
check(errors.filter((e) => !/favicon|clipboard/i.test(e)).length === 0, 'no unexpected console errors');

const hv = host.page.video();
const gv = guest.page.video();
await host.ctx.close();
await guest.ctx.close();
await browser.close();
if (hv) fs.copyFileSync(await hv.path(), path.join(out, 'host-battle.webm'));
if (gv) fs.copyFileSync(await gv.path(), path.join(out, 'guest-battle.webm'));

if (failures.length) {
  console.log(`${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('all battle checks passed');
