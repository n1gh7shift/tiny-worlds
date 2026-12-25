// Close-up of the sailor's speech bubble against the sea. Seen across the island, where draw order matters.
// Usage: node test/bubble.mjs <output png> [old]   (old = put the original fault back)
import { prepare } from './helper.mjs';
import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['--ignore-gpu-blocklist'], defaultViewport: { width: 960, height: 600 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await prepare(page);
await page.goto(pathToFileURL(resolve('dist/index.html')).href); await page.waitForFunction(() => window.__scene && !window.__scene.loading);
await wait(1500);
await page.click('#btnSpin');
await page.evaluate((old) => {
  const { surprises, camera, controls } = window.__beach, it = surprises.items.find((i) => i.name === 'boat'), p = it.obj.position;
  controls.target.set(p.x, 3, p.z);
  camera.position.set(p.x * -0.5, 17, p.z * -0.5);
  camera.fov = 14;
  camera.updateProjectionMatrix();
  if (old) it.obj.traverse((o) => { if (o.isSprite) { o.material.depthWrite = true; o.renderOrder = 0; } });
  it.act();
}, process.argv[3] === 'old');
await wait(2000);
await page.screenshot({ path: process.argv[2] });
await browser.close();
