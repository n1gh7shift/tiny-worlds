// Headless check at TSW-1070 resolution. Usage: node test/shots.mjs <output dir> [main|webgl1|xpanel|ball]  (default: all)
import { prepare } from './helper.mjs';
import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';

const outDir = process.argv[2];
if (!outDir) throw new Error('usage: node test/shots.mjs <output dir>');
const page_ = pathToFileURL(resolve('dist/index.html')).href;
const part = process.argv[3];
const runs = (p) => !part || part === p;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1280, height: 800, hasTouch: true },
});
const errors = [];
async function open(query = '') {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`${query} pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' || /shader|webgl/i.test(m.text())) errors.push(`${query} ${m.type()}: ${m.text()}`); });
  await prepare(page);
  await page.goto(page_ + query); await page.waitForFunction(() => window.__scene && !window.__scene.loading);
  await wait(3000);
  return page;
}
const stats = (page) => page.$eval('#stats', (e) => e.textContent);
const errBox = (page) => page.$eval('#error', (e) => (e.style.display === 'block' ? e.textContent : ''));

if (runs('main')) {
const page = await open();
await page.screenshot({ path: join(outDir, '1-day.png') });
console.log('day     :', await stats(page), '| error box:', await errBox(page) || 'none');

// One-finger drag on the canvas should orbit the camera.
await page.touchscreen.touchStart(640, 350);
for (let x = 640; x >= 240; x -= 20) { await page.touchscreen.touchMove(x, 350); await wait(16); }
await page.touchscreen.touchEnd();
await wait(600);
await page.screenshot({ path: join(outDir, '2-dragged.png') });

await page.tap('[data-time="sunset"]');
await wait(3500);
await page.screenshot({ path: join(outDir, '3-sunset.png') });
await page.tap('[data-time="night"]');
await wait(3500);
await page.screenshot({ path: join(outDir, '4-night.png') });
await page.tap('#btnShadow');
const dist = () => page.evaluate(() => window.__beach.camera.position.distanceTo(window.__beach.home).toFixed(2));
console.log('camera distance from home before reset:', await dist());
await page.tap('#btnReset');
await wait(1800);
console.log('camera distance from home after reset :', await dist());
console.log('draw    :', await page.evaluate(() => JSON.stringify(window.__beach.info.render)));
console.log('buttons :', await page.$$eval('button.on', (b) => b.map((x) => x.textContent).join(', ')));

}
if (runs('webgl1')) {
const p1 = await open('?webgl1');
await p1.screenshot({ path: join(outDir, '5-webgl1.png') });
console.log('webgl1  :', await stats(p1), '| error box:', await errBox(p1) || 'none');

}
if (runs('xpanel')) {
// Served over HTTP the page should try to open the XPanel websocket and find its worker.
const http = await import('node:http');
const { readFile } = await import('node:fs/promises');
const types = { html: 'text/html', js: 'text/javascript' };
const missing = [];
const srv = http.createServer(async (q, r) => {
  const f = decodeURIComponent(q.url.split('?')[0]).slice(1);
  try { const b = await readFile(join('dist', f)); r.setHeader('content-type', types[f.split('.').pop()] || 'application/octet-stream'); r.end(b); }
  catch { missing.push(f); r.statusCode = 404; r.end(); }
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const p2 = await browser.newPage();
const log = [];
p2.on('console', (m) => log.push(m.text()));
p2.on('pageerror', (e) => log.push('pageerror ' + e.message));
await p2.goto('http://127.0.0.1:' + srv.address().port + '/index.html?ipid=0x04'); await p2.waitForFunction(() => window.__scene && !window.__scene.loading);
await wait(5000);
console.log('xpanel  :', await stats(p2), '| error box:', await errBox(p2) || 'none', '| 404s:', missing.join(', ') || 'none');
console.log(log.slice(0, 12).map((l) => '   ' + l.slice(0, 200)).join('\n'));
srv.close(); srv.closeAllConnections();
}

if (runs('ball')) {
const p3 = await open();
const st = () => p3.evaluate(() => { const b = window.__beach; return { x: b.ball.x, y: b.ball.y, z: b.ball.z, moving: b.ball.moving, s: b.ballOnScreen(), cam: b.camera.position.toArray() }; });
const moved = (a, b) => Math.hypot(a.x - b.x, a.z - b.z).toFixed(2) + ' m';
const cam = (a, b) => Math.hypot(...a.cam.map((v, i) => v - b.cam[i])).toFixed(2);
let a = await st();
await p3.touchscreen.tap(a.s.x, a.s.y);
await wait(450);
await p3.screenshot({ path: join(outDir, '6-kick.png') });
let b = await st();
console.log('tap     : ball moved', moved(a, b), '| height', b.y.toFixed(2), '| further from viewer:', b.s.y < a.s.y || b.y > a.y, '| camera moved', cam(a, b));
for (let i = 0; i < 40 && (await st()).moving; i++) await wait(250);
a = await st();
console.log('settled :', !a.moving, 'at', a.x.toFixed(1), a.z.toFixed(1));
await p3.touchscreen.touchStart(a.s.x, a.s.y);
for (let i = 1; i <= 5; i++) { await p3.touchscreen.touchMove(a.s.x - i * 20, a.s.y); await wait(16); }
await p3.touchscreen.touchEnd();
await wait(400);
b = await st();
console.log('swipe   : ball moved', moved(a, b), '| went left:', b.s.x < a.s.x, '| camera moved', cam(a, b));
// Hammer the real scene's physics with random kicks.
const r = await p3.evaluate(async () => {
  const { ball: b, sim } = window.__beach;
  return sim(300);
});
console.log('random  :', JSON.stringify(r));
}

console.log('errors  :', errors.length ? '\n' + errors.join('\n') : 'none');
await browser.close();
