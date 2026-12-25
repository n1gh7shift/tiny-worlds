// Step the plane through a loop frame by frame. Usage: node test/plane.mjs <output dir> <name>
// Saves a sheet of close-ups from the end of the loop and checks the banner never kinks.
import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { prepare, wait } from './helper.mjs';
const browser = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 800, deviceScaleFactor: 1.5 } });
const page = await browser.newPage(); let bad = 0;
page.on('pageerror', (e) => { bad++; console.log('FAIL', e.message); });
await prepare(page); await page.goto(pathToFileURL(resolve('dist/index.html')).href); await wait(1500); await page.waitForFunction(() => window.__scene && !window.__scene.loading);
const r = await page.evaluate(() => {
  const { plane } = __beach, step = plane.update, src = document.getElementById('plane'), out = { kinks: {}, shots: 0 };
  const sheet = document.createElement('canvas'); sheet.width = 1920; sheet.height = 1980; const g = sheet.getContext('2d'); g.fillStyle = '#4a90c0'; g.fillRect(0, 0, 1920, 1980);
  const rnd = Math.random; // everything below runs in one go, so the page's own frames cannot interfere
  for (const [name, dir, from] of [['swoop right', 0.1, 420], ['swoop left', 0.9, 420], ['tight', 0.1, 1000]]) {
    Math.random = () => dir; plane.fly(); Math.random = rnd;
    let after = 0, kink = 0, done = false;
    for (let i = 0; i < 3000 && plane.state().flying; i++) {
      step(1 / 30); const s = plane.state(), fwd = s.dir > 0 ? s.x : innerWidth - s.x;
      if (!s.loops && fwd > from) { plane.loop(); done = true; }
      kink = Math.max(kink, s.kink || 0);
      if (done && !s.looping && s.loops) { after++; if (name !== 'tight' && after % 14 === 3 && after < 80) { const k = out.shots++; g.drawImage(src, 0, 0, src.width, src.height, (k % 2) * 960, Math.floor(k / 2) * 330, 960, 330); } }
    }
    out.kinks[name] = +(kink * 180 / Math.PI).toFixed(1);
  }
  out.png = sheet.toDataURL().split(',')[1]; return out;
});
writeFileSync(join(process.argv[2], process.argv[3] + '.png'), Buffer.from(r.png, 'base64'));
const worst = Math.max(...Object.values(r.kinks));
if (!(worst > 0 && worst < 5)) { bad++; console.log('FAIL banner kinks'); }
console.log('sharpest bend between neighbouring points, degrees:', JSON.stringify(r.kinks));
console.log(bad ? 'FAILED' : 'plane passed'); await browser.close(); process.exit(bad ? 1 : 0);
