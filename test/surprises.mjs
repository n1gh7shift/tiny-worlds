// Tap every item in the scene with a real touch and check what reacted.
// Usage: node test/surprises.mjs <output dir> <group 0-3>
import { prepare } from './helper.mjs';
import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';

const [, , outDir, group] = process.argv;
const GROUPS = [['rock0', 'rock1', 'rock2', 'umbrella'], ['rock3', 'rock4', 'rock5'], ['rock6', 'boat', 'towel', 'cloud0', 'sun'], ['castle', 'palm0', 'palm1', 'palm2', 'palm3']];
const LOOK = { rock0: 1800, rock1: 900, rock2: 2400, rock3: 2500, rock4: 2600, rock5: 3000, rock6: 900, boat: 2000, towel: 4000, umbrella: 900, cloud0: 1800, palm0: 400 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--ignore-gpu-blocklist'], defaultViewport: { width: 960, height: 600, hasTouch: true },
});
const page = await browser.newPage();
let bad = 0;
const fail = (m) => { bad++; console.log('FAIL', m); };
page.on('pageerror', (e) => fail('pageerror ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || /shader|NaN/i.test(m.text())) fail(m.text()); });
await prepare(page);
await page.goto(pathToFileURL(resolve('dist/index.html')).href); await page.waitForFunction(() => window.__scene && !window.__scene.loading);
await wait(1500);
await page.tap('#btnSpin'); await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); await wait(400); // menu away
const pose = () => page.evaluate(() => Object.fromEntries(window.__beach.surprises.items.filter((i) => !/boat|cloud|sun|palm/.test(i.name)).map((i) => [i.name, [...i.obj.position.toArray(), ...i.obj.rotation.toArray().slice(0, 3), ...i.obj.scale.toArray(), +i.obj.visible].map((v) => +(+v).toFixed(3))])));
// Swing the camera round to the item's side of the island, then find a point on it that a finger can reach.
const aim = (name) => page.evaluate((n) => {
  let q;
  for (const swing of n === 'sun' ? [0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3] : [0]) {
  const { surprises, camera, controls, THREE_Vector3: V } = window.__beach;
  const it = surprises.items.find((i) => i.name === n), p = it.obj.getWorldPosition(new V());
  const a = Math.atan2(p.z, p.x) + swing + (n === 'boat' ? 0.45 : 0), far = n === 'sun' || n === 'boat' || n.startsWith('cloud');
  const d = far ? -24 : n.startsWith("rock") ? 27 : 20;
  camera.position.set(Math.cos(a) * d, far ? 3 : n === 'umbrella' ? 14 : 9, Math.sin(a) * d);
  controls.update(); camera.updateMatrixWorld();
  if (n.startsWith('palm')) it.obj.userData.crown.getWorldPosition(p);
  if (n === 'umbrella') p.y += 2.5;
  if (n === 'castle') p.y += 0.6;
  if (n === 'boat') p.y += 1.5;
  p.project(camera);
  q = { x: (p.x + 1) / 2 * innerWidth, y: (1 - p.y) / 2 * innerHeight };
  if ((surprises.under(q.x, q.y) || {}).name === n) break;
  }
  return q;
}, name);
const last = () => page.evaluate(() => window.__beach.surprises.last());
const idle = async () => { for (let i = 0; i < 80 && (await page.evaluate(() => window.__beach.surprises.animating().length)); i++) await wait(250); };
const before = await pose();
const shot = (n) => page.screenshot({ path: join(outDir, `s_${n}.png`) });

for (const n of GROUPS[+group]) {
  if (n === 'sun') { await page.tap('[data-time="sunset"]'); await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); await wait(3000); } // too high to see by day
  const p = await aim(n);
  await wait(150);
  const q = await aim(n);
  await page.touchscreen.tap(q.x, q.y);
  await wait(100);
  const got = await last();
  if (got === n) console.log('ok  ', n); else fail(`${n}: tapped at ${Math.round(q.x)},${Math.round(q.y)} but got "${got}"`);
  if (LOOK[n]) { await wait(LOOK[n]); await shot(n); }
  if (n === 'castle') {
    await wait(1000); await shot('castle1');
    for (const k of [2, 3]) { const c = await aim(n); await page.touchscreen.tap(c.x, c.y); await wait(k === 3 ? 1050 : 1100); await shot('castle' + k); }
    console.log('     stage before wave ends:', await page.evaluate(() => window.__beach.surprises.stage()));
  }
  await idle();
}
if (group === '3') {
  await page.evaluate(() => window.__beach.surprises.dropCoconut(2));
  await wait(2500); await shot('coconut');
  const r = await page.evaluate(() => { // observed coconut rate
    const { surprises: s } = window.__beach; const it = s.items.find((i) => i.name === 'palm1'); let hits = 0;
    const n = 400;
    for (let i = 0; i < n; i++) { const a = s.coconuts(); it.act(); if (s.coconuts() > a) hits++; for (let k = 0; k < 150; k++) s.update(0.1, i); }
    return hits / n;
  });
  console.log('     coconut rate over 400 taps:', r);
  if (Math.abs(r - 0.35) > 0.1) fail('coconut rate');
}
const after = await pose();
for (const k in before) if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) fail(`${k} not put back: ${before[k]} -> ${after[k]}`);
const err = await page.$eval('#error', (e) => (e.style.display === 'block' ? e.textContent : ''));
if (err) fail(err);
console.log(bad ? `${bad} FAILED` : 'group passed');
await browser.close();
process.exit(bad ? 1 : 0);
