// Usage: node test/joins.mjs <part: 0 buttons, ball, sea, sand | 1 | 2 the things in the scene>
// Every action must send its own join, once per press, and the processor must know its name.
import { prepare } from './helper.mjs';
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const part = +process.argv[2];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const check = (ok, m) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', m); };
const js = readFileSync('src/joins.js', 'utf8'), cs = readFileSync('processor/TinyWorlds.cs', 'utf8');
const JOINS = Object.fromEntries([...js.split('};')[0].matchAll(/'?([\w:]+)'?: (\d+)/g)].map((m) => [m[1], +m[2]]));
const known = [...cs.matchAll(/\{ (\d+), "/g)].map((m) => +m[1]);
check(JSON.stringify(Object.values(JOINS).sort()) === JSON.stringify(known.sort()), `${known.length} joins match the processor program`);
const browser = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 800, hasTouch: true } });
const page = await browser.newPage();
page.on('pageerror', (e) => check(false, e.message));
await prepare(page);
await page.goto(pathToFileURL(resolve('dist/index.html')).href); await page.waitForFunction(() => window.__scene && !window.__scene.loading);
await wait(1500);
await page.evaluate(() => { window.sent = []; const real = window.CrComLib; window.CrComLib = { ...real, publishEvent: (t, j, v) => { if (+j !== 10) window.sent.push([t, +j, v]); return real.publishEvent(t, j, v); } }; });
const expect = async (label, want) => { await page.waitForFunction(() => window.sent.some((x) => x[2] === false), { timeout: 3000 }).catch(() => {}); await wait(60); const got = await page.evaluate(() => window.sent.splice(0)); check(JSON.stringify(got) === JSON.stringify(want), `${label} -> ${JSON.stringify(got)}`); };
const pulse = (n) => [['b', JOINS[n], true], ['b', JOINS[n], false]];
if (part === 0) {
for (const [sel, n] of [['#btnInfo', 'btn:info'], ['#btnSpin', 'btn:spin'], ['#btnShadow', 'btn:shadows'], ['[data-time=sunset]', 'btn:sunset'], ['[data-time=night]', 'btn:night'], ['[data-time=day]', 'btn:day'], ['#btnReset', 'btn:reset'], ['#btnSound', 'btn:sound']]) { await page.tap(sel); await expect(n, pulse(n)); }
await wait(400);
await page.tap('#btnMute'); await expect('btn:mute', pulse('btn:mute'));
const s = await page.$eval('#volume', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + 18 + (r.width - 36) * 0.5, y: r.y + r.height / 2 }; });
await page.touchscreen.tap(s.x, s.y); await wait(180);
const vol = await page.evaluate(() => window.sent.splice(0)); check(vol.length === 1 && vol[0][0] === 'n' && Math.abs(vol[0][2] - 50) < 4, 'volume -> ' + JSON.stringify(vol));
} else {
await page.tap('#btnSpin'); await page.tap('[data-time=sunset]'); await wait(2500); // the sun is too high by day
await page.evaluate(() => { window.sent.length = 0; });
}
// Real touches at a spot where the scene itself says the item is; the scene-tap path is the same for all.
const spot = (n) => page.evaluate((n) => {
  const { surprises: s, camera, controls } = __beach, V = __beach.THREE_Vector3, it = s.items.find((i) => i.name === n), p = it.obj.getWorldPosition(new V());
  const a = Math.atan2(p.z, p.x), high = /cloud|sun/.test(n), away = high || n === 'boat';
  for (const swing of [0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5, 0.8, -0.8]) for (const h of high ? [2.5, 1, 4] : [9, 14, 5]) {
    const d = away ? -22 : 24; controls.target.set(0, high ? 6 : 1.5, 0); camera.position.set(Math.cos(a + swing) * d, h, Math.sin(a + swing) * d); controls.update(); camera.updateMatrixWorld();
    p.project(camera); const X = (p.x + 1) / 2 * innerWidth, Y = (1 - p.y) / 2 * innerHeight; it.obj.getWorldPosition(p);
    for (let y = Math.max(150, Y - 220); y < Math.min(690, Y + 100); y += 11) for (let x = Math.max(60, X - 110); x < Math.min(1180, X + 110); x += 11) { const u = s.under(x, y); if (u && u.name === n && document.elementFromPoint(x, y).id === 'scene') { const b = __beach.ballOnScreen(); if (Math.hypot(b.x - x, b.y - y) > 60) return { x, y }; } }
  }
  return null;
}, n);
const items = Object.keys(JOINS).filter((n) => JOINS[n] < 60 && !/:|sea|sand|plane/.test(n)); // the beach's own: below 60
for (const n of items.filter((_, i) => part && i % 2 === part - 1)) { const q = await spot(n); if (!q) { check(false, n + ': could not be seen from any angle tried'); continue; } await page.touchscreen.tap(q.x, q.y); await expect(n, pulse(n)); }
if (part === 0) {
await page.tap('[data-time=day]'); await wait(200);
await page.evaluate(() => { __beach.ball.x = -1.4; __beach.ball.z = 1.6; __beach.camera.position.set(-13, 9, 16); __beach.controls.target.set(0, 1.5, 0); __beach.controls.update(); window.sent.length = 0; }); await wait(200);
for (const [n, want] of [['sand', null], ['sea', null]]) {
  const q = await page.evaluate((n) => { const s = __beach.surprises, V = __beach.THREE_Vector3; const b = __beach.ballOnScreen(); for (const [x, z] of n === 'sea' ? [[10, -30], [25, -10], [-20, -8], [18, -24], [2, -34], [30, -2]] : [[1, 5], [-5, 3], [-3, 6], [2, 7]]) { const p = new V(x, n === 'sea' ? 0 : __beach.heightAt(x, z), z).project(__beach.camera), X = (p.x + 1) / 2 * innerWidth, Y = (1 - p.y) / 2 * innerHeight; if (X > 60 && X < 1180 && Y > 100 && Y < 690 && !s.under(X, Y) && Math.hypot(b.x - X, b.y - Y) > 70) return { x: X, y: Y }; } return null; }, n);
  if (!q) { check(false, n + ': no clear spot'); continue; }
  await page.touchscreen.tap(q.x, q.y); await expect(n, pulse(n));
}
const ball = () => page.evaluate(() => __beach.ballOnScreen());
let b = await ball(); await page.touchscreen.tap(b.x, b.y); await expect('ball:tap', pulse('ball:tap'));
await page.waitForFunction(() => !__beach.ball.moving, { timeout: 15000 }).catch(() => {}); await page.tap('#btnReset'); await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); await wait(1600); // menu away: open, it covers the ball
await page.evaluate(() => { __beach.camera.position.set(-13, 9, 16); __beach.controls.update(); window.sent.length = 0; }); await wait(200);
b = await ball(); await page.touchscreen.touchStart(b.x, b.y); for (let i = 1; i < 7; i++) await page.touchscreen.touchMove(b.x + i * 15, b.y); await page.touchscreen.touchEnd(); await expect('ball:swipe', pulse('ball:swipe'));
await page.evaluate(() => { window.sent.length = 0; }); await wait(1000); await page.evaluate(() => { window.sent.length = 0; }); await page.tap('#btnSpin'); await page.tap('#btnSpin'); await wait(1000);
const twice = await page.evaluate(() => window.sent.splice(0)); check(twice.filter((x) => x[2]).length === 2, 'two quick presses are two presses: ' + JSON.stringify(twice));
}
console.log(bad ? bad + ' FAILED' : 'joins passed');
await browser.close(); process.exit(bad ? 1 : 0);
