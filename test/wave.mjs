// Film the wave taking out the castle and check the rubble. Usage: node test/wave.mjs <output dir>
import { prepare } from './helper.mjs';
import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['--ignore-gpu-blocklist'], defaultViewport: { width: 960, height: 600 } });
const page = await browser.newPage();
let bad = 0;
const fail = (m) => { bad++; console.log('FAIL', m); };
page.on('pageerror', (e) => fail(e.message));
page.on('console', (m) => { if (m.type() === 'error' || /shader|NaN/i.test(m.text())) fail(m.text()); });
await prepare(page);
await page.goto(pathToFileURL(resolve('dist/index.html')).href); await page.waitForFunction(() => window.__scene && !window.__scene.loading);
await wait(1500);
await page.click('#btnSpin');
await page.evaluate(() => {
  const { surprises, camera, controls, ball } = window.__beach;
  controls.target.set(8.5, 1.2, 3); camera.position.set(14, 6.5, -11);
  window.castleItem = surprises.items.find((i) => i.name === 'castle');
  Object.assign(ball, { x: 5.6, z: 3.4, moving: true }); // on the beach, in the way
  window.castleItem.act();
});
const grown = () => page.waitForFunction(() => !window.__beach.surprises.animating().length); // however slow the computer is
await grown();
await page.evaluate(() => window.castleItem.act());
await grown();
const start = await page.evaluate(() => {
  const { ball, surprises } = window.__beach;
  window.t0 = performance.now(); window.farthest = 0; window.bad = 0;
  const from = [ball.x, ball.z];
  const watch = setInterval(() => {
    window.farthest = Math.max(window.farthest, Math.hypot(ball.x - from[0], ball.z - from[1]));
    for (const c of surprises.wave.rubble()) if (c.loose && (!Number.isFinite(c.x + c.y + c.z) || Math.hypot(c.x, c.z) > 40)) window.bad++;
  }, 50);
  window.castleItem.act();
  return from;
});
const at = [900, 1700, 2050, 2250, 2450, 2800, 3400, 4300, 5400, 6500, 7100, 8300];
for (const [i, ms] of at.entries()) {
  await wait(Math.max(0, ms - (await page.evaluate(() => performance.now() - window.t0))));
  await page.screenshot({ path: join(process.argv[2], `s_w${i}.png`) });
  if (i === 5) console.log('blocks loose at 2.8 s:', await page.evaluate(() => { const r = window.__beach.surprises.wave.rubble(); return r.filter((c) => c.loose).length + ' of ' + r.length; }));
}
await wait(1200);
const r = await page.evaluate(() => { const { surprises: s } = window.__beach, o = window.castleItem.obj; return { stage: s.stage(), scale: o.scale.toArray(), visible: o.visible, left: s.wave.rubble().filter((c) => c.life > 0.02).length, bad: window.bad, ballMoved: window.farthest.toFixed(1), fps: window.__beach.getFps(), still: s.animating() }; });
console.log(JSON.stringify(r));
if (r.stage !== 0 || !r.visible || r.scale.some((v) => v !== 1) || r.bad || r.left || r.still.length) fail('castle not rebuilt cleanly');
console.log(bad ? 'FAILED' : 'wave passed');
await browser.close();
process.exit(bad ? 1 : 0);
