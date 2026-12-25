// Integration test: load the real build, open the menu, switch through every scene via the
// picker, screenshot each, and check the switch worked and nothing errored.
// Usage: node test/switch.mjs [outDir] [webgl1|mali]   (default preview-shots/switch)
// mali: WebGL 1 with only what the TSW-1060's graphics chip can do.
import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { prepare, swipeUp, wait, likeMali } from './helper.mjs';

const outDir = resolve(process.argv[2] || 'preview-shots/switch');
mkdirSync(outDir, { recursive: true });
const mapped = new Set([...readFileSync('src/joins.js', 'utf8').matchAll(/'?([\w:]+)'?: \d+/g)].map((m) => m[1]));

const browser = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 800, hasTouch: true } });
const page = await browser.newPage();
let bad = 0;
page.on('pageerror', (e) => { bad++; console.log('PAGE ERROR:', e.message); });
page.on('console', (m) => { if (m.type() === 'error') { if (/THREE|WebGL/.test(m.text())) bad++; console.log('console.error:', m.text()); } });
await prepare(page, '2026-12-22T12:00:00');
const mode = process.argv[3];
if (mode === 'mali') await likeMali(page);
await page.goto(pathToFileURL(resolve('dist/index.html')).href + (mode ? '?webgl1' : ''));
const loaded = () => page.waitForFunction(() => window.__scene && !window.__scene.loading, { timeout: 20000 });
await loaded(); await wait(1000);

// Open the menu and shoot it so we can see the picker layout.
await swipeUp(page); await wait(600);
await page.screenshot({ path: join(outDir, 'menu.png') });

const keys = await page.evaluate(() => Object.keys(window.__scene.SCENES));
// The audio engine keeps every sound by name, so two scenes must never share one.
const soundOwner = new Map([...readFileSync('src/audio.js', 'utf8').matchAll(/^  (\w+): \[/gm)].map((m) => [m[1], 'audio.js']));
const current = () => page.evaluate(() => window.__scene.active.key);
for (const k of keys) {
  if (!(await page.$(`[data-scene="${k}"]`))) { bad++; console.log('MISSING picker button:', k); continue; }
  if (await current() !== k) {
    if (!(await page.evaluate(() => document.getElementById('menu').classList.contains('open')))) { await swipeUp(page); await wait(500); }
    await page.tap(`[data-scene="${k}"]`);
    await wait(100); await loaded(); await wait(1500);
  }
  const now = await current();
  if (now !== k) { bad++; console.log(`FAIL switch to ${k} (got ${now})`); continue; }
  const missing = ['scene:' + k, ...await page.evaluate(() => window.__scene.active.joins)].filter((j) => !mapped.has(j));
  if (missing.length) { bad++; console.log(`FAIL ${k}: not in joins.js: ${missing.join(' ')}`); }
  for (const n of await page.evaluate(() => Object.keys(window.__scene.active.sounds || {}))) {
    if (soundOwner.has(n)) { bad++; console.log(`FAIL ${k}: sound ${n} is already used by ${soundOwner.get(n)}`); }
    soundOwner.set(n, k);
  }
  const fps = await page.evaluate(() => window.__scene.getFps());
  // close menu for a clean shot
  await page.touchscreen.tap(640, 300); await wait(900);
  await page.screenshot({ path: join(outDir, `${k}.png`) });
  console.log(`ok  ${k}  (fps ~${fps})`);
}

// Switch back to beach and confirm it still runs (dispose/rebuild cycle survived).
await swipeUp(page); await wait(500); await page.tap('[data-scene="beach"]'); await wait(100); await loaded(); await wait(500);
if (await current() !== 'beach') { bad++; console.log('FAIL switch back to beach'); }
console.log(bad ? `${bad} PROBLEM(S)` : `switch: all ${keys.length} scenes load and render`);
await browser.close();
process.exit(bad ? 1 : 0);
