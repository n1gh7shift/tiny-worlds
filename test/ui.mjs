// Clock, automatic time of day, debug info and the swipe-up menu. Usage: node test/ui.mjs <output dir>
import puppeteer from 'puppeteer-core';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { prepare, swipeUp, wait } from './helper.mjs';
let bad = 0;
const check = (ok, m) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', m); };
// Sunrise/sunset against published Sydney times
const out = await build({ entryPoints: ['src/daytime.js'], bundle: true, format: 'esm', write: false });
const { sunTimes, timeOfDay } = await import('data:text/javascript,' + encodeURIComponent(out.outputFiles[0].text));
const mins = (h, m) => h * 60 + m, hm = (v) => `${Math.floor(Math.round(v) / 60)}:${String(Math.round(v) % 60).padStart(2, '0')}`;
for (const [d, r, s] of [['2026-12-22', mins(5, 41), mins(20, 5)], ['2026-06-21', mins(7, 0), mins(16, 54)], ['2026-03-20', mins(6, 58), mins(19, 6)]]) {
  const t = sunTimes(new Date(d + 'T12:00')); check(Math.abs(t.rise - r) < 6 && Math.abs(t.set - s) < 6, `${d}: sunrise ${hm(t.rise)}, sunset ${hm(t.set)}`);
}
check(['00:10', '05:30', '05:50', '12:00', '19:00', '19:10', '20:30', '20:40', '23:59'].map((t) => timeOfDay(new Date('2026-12-22T' + t))).join() === 'night,night,day,day,day,sunset,sunset,night,night', 'day, sunset and night at the right times');

const browser = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 800, hasTouch: true } });
const page = await browser.newPage();
page.on('pageerror', (e) => check(false, e.message));
await prepare(page, '2026-12-22T19:04:00');
await page.goto(pathToFileURL(resolve('dist/index.html')).href); await wait(1500); await page.waitForFunction(() => window.__scene && !window.__scene.loading);
const look = () => page.$eval('[data-time].on', (e) => e.dataset.time);
const isOpen = () => page.$eval('#menu', (e) => e.classList.contains('open'));
const shot = (n) => page.screenshot({ path: join(process.argv[2], `ui_${n}.png`) });
const setClock = async (t) => { await page.evaluate((t) => { window.clockShift += new Date(t) - new Date(); }, t); await wait(1300); };
check((await page.$eval('#time', (e) => e.textContent)) === '7:04 pm' && (await page.$eval('#date', (e) => e.textContent)) === 'Tuesday 22 December 2026', 'time and date shown');
check((await look()) === 'day', 'starts as day'); check((await page.$eval('#volume', (e) => e.value)) === '10', 'volume starts at 10%'); check(!(await isOpen()), 'menu starts hidden');
check(await page.$eval('#stats', (e) => getComputedStyle(e).display === 'none'), 'debug info starts hidden');
await shot('closed');
await setClock('2026-12-22T19:10:00'); check((await look()) === 'sunset', 'changes to sunset by itself'); await wait(2500); await shot('sunset');
await setClock('2026-12-22T20:40:00'); check((await look()) === 'night', 'changes to night by itself'); await wait(1500);
await page.tap('#btnInfo'); await wait(200); check(await page.$eval('#stats', (e) => e.getBoundingClientRect().width > 100), 'icon opens debug info');
const cam = () => page.evaluate(() => __beach.camera.position.toArray());
await page.evaluate(() => { __beach.controls.autoRotate = false; }); await page.touchscreen.tap(640, 600); await wait(1500);
const c0 = await cam(); await swipeUp(page, 200); await wait(500); const c1 = await cam();
check(await isOpen(), 'swipe up from the bottom opens the menu'); check(Math.hypot(...c0.map((v, i) => v - c1[i])) < 0.05, 'and does not spin the scene');
await shot('open');
await page.tap('[data-time=day]'); await setClock('2026-12-22T22:00:00'); check((await look()) === 'day', 'a button choice sticks');
await setClock('2026-12-23T05:50:00'); await setClock('2026-12-23T19:30:00'); check((await look()) === 'sunset', 'until the next change of the real day');
if (!(await isOpen())) { await swipeUp(page); await wait(450); }
await page.touchscreen.touchStart(200, 740); for (let i = 1; i < 6; i++) await page.touchscreen.touchMove(200, 740 + i * 10); await page.touchscreen.touchEnd(); await wait(100);
check(!(await isOpen()), 'swipe down closes it'); await wait(400);
await page.touchscreen.tap(640, 775); await wait(450); check(await isOpen(), 'tapping the arrow opens it');
await page.touchscreen.tap(640, 300); await wait(100); check(!(await isOpen()), 'touching elsewhere closes it');
await wait(400); await page.touchscreen.tap(640, 775); await wait(8600); check(!(await isOpen()), 'closes by itself after 8 s');
await page.tap('#btnInfo'); check(await page.$eval('#stats', (e) => getComputedStyle(e).display === 'none'), 'icon hides debug info again');
// Pixel shift and the plane
const at = () => page.evaluate(() => ['#time', '#btnInfo span', '#btnSound svg', '#handle svg path'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x, r.y]; }));
const seen = [];
for (let i = 0; i < 4; i++) { await setClock(`2026-12-22T12:0${i * 2}:00`); await wait(2700); seen.push(await at()); }
check([0, 1, 2, 3].every((k) => new Set(seen.map((s) => s[k].map(Math.round).join())).size === 4) && seen.flat().every((p) => p[0] > 0 && p[1] > 0 && p[0] < 1270 && p[1] < 790), 'clock, i, speaker and arrow all shift');
const st = () => page.evaluate(() => __beach.plane.state());
const w0 = (await st()).wait; check(w0 > 300 && w0 <= 600 && !(await st()).flying, `next flight in ${(w0 / 60).toFixed(1)} min`);
check((await page.evaluate(() => { const e = document.elementFromPoint(40, 60); return e.id; })) === 'scene', 'nothing in the way of touches between flights');
await page.evaluate(() => __beach.plane.fly());
const covered = new Set(); let caught = 0, maxY = 0, minY = 999;
for (let i = 0; i < 400 && (await st()).flying; i++) {
  await wait(60);
  const s = await st(); maxY = Math.max(maxY, s.y); minY = Math.min(minY, s.y);
  for (const [n, X] of [['clock', 150], ['volume and i', 1240]]) if (await page.evaluate((X) => { const c = document.getElementById('plane'); if (c.width < 2) return false; const r = c.width / innerWidth; return [30, 60, 100, 130].every((y) => c.getContext('2d').getImageData(X * r, y * r, 1, 1).data[3] > 250); }, X)) covered.add(n);
  if (!caught && s.x > 380 && s.x < 900) { await shot('plane'); const q = await st(); await page.touchscreen.tap(q.x, q.y); caught = 1; await wait(100); check((await st()).looping, 'catching the plane starts a loop'); }
  if (caught && caught < 6 && i % 6 === 0) { await shot('loop' + caught); caught++; }
}
const end = await st();
check(covered.size === 2, 'banner covers: ' + [...covered].join(', ')); check(end.loops === 1 && maxY > 200 && minY > 40, `loop stays on screen (${Math.round(minY)} to ${Math.round(maxY)} px)`);
check(!end.flying && end.wait > 470 && end.wait <= 600, `flies off, next one in ${(end.wait / 60).toFixed(1)} min`);
console.log(bad ? bad + ' FAILED' : 'ui passed'); await browser.close(); process.exit(bad ? 1 : 0);
