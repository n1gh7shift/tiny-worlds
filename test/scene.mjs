// Build and screenshot ONE scene in isolation, using the real host (main.js) with a
// generated single-scene registry swapped in for scenes/index.js. A broken sibling scene
// cannot break this build, and each scene writes to its own folders, so many can run at once.
//
//   node test/scene.mjs <name> [day|sunset|night ...]   (default: all three + a tap pass)
//
// Screenshots -> preview-shots/<name>/ , build -> .preview/<name>/ . Exits non-zero on a page error.
import puppeteer from 'puppeteer-core';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { cpSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { prepare, wait } from './helper.mjs';

const name = process.argv[2];
if (!name) { console.error('usage: node test/scene.mjs <name> [times...]'); process.exit(2); }
const times = process.argv.slice(3).filter((t) => ['day', 'sunset', 'night'].includes(t));
const which = times.length ? times : ['day', 'sunset', 'night'];

const buildDir = resolve('.preview', name);
const shotDir = resolve('preview-shots', name);
rmSync(buildDir, { recursive: true, force: true });
mkdirSync(join(buildDir, 'lib'), { recursive: true });
mkdirSync(shotDir, { recursive: true });

// Replace scenes/index.js with a one-scene registry, so only this scene is bundled.
const single = {
  name: 'single-scene',
  setup(b) {
    b.onResolve({ filter: /scenes[\\/]index\.js$/ }, () => ({ path: 'scenes-index', namespace: 'single' }));
    b.onLoad({ filter: /.*/, namespace: 'single' }, () => ({
      contents: `import { create } from './src/scenes/${name}.js';\n` +
        `export const SCENES = { '${name}': { create, title: '${name}' } };\n` +
        `export const DEFAULT_SCENE = '${name}';\n`,
      resolveDir: process.cwd(),
    }));
  },
};

await build({
  entryPoints: ['src/main.js'], bundle: true, minify: false, format: 'iife', target: 'es2017',
  outfile: join(buildDir, 'app.js'), legalComments: 'none', plugins: [single],
  define: { PLANE_GAP: '[480, 600]', PLANE_CHECK: 'false' },
});
cpSync('public/index.html', join(buildDir, 'index.html'));
cpSync('node_modules/@crestron/ch5-crcomlib/build_bundles/umd/cr-com-lib.js', join(buildDir, 'lib/cr-com-lib.js'));
const wxp = 'node_modules/@crestron/ch5-webxpanel/dist/umd';
cpSync(`${wxp}/index.js`, join(buildDir, 'lib/webxpanel.js'));
for (const f of readdirSync(wxp).filter((f) => f.endsWith('.worker.js'))) cpSync(`${wxp}/${f}`, join(buildDir, 'lib', f));

const browser = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 800, hasTouch: true } });
const page = await browser.newPage();
let bad = 0;
page.on('pageerror', (e) => { bad++; console.log('PAGE ERROR:', e.message); });
page.on('console', (m) => { if (m.type() === 'error') console.log('console.error:', m.text()); });
await prepare(page, '2026-12-22T12:00:00');
await page.goto(pathToFileURL(join(buildDir, 'index.html')).href); await page.waitForFunction(() => window.__scene && !window.__scene.loading);
await wait(2000);

const err = await page.$eval('#error', (e) => (getComputedStyle(e).display !== 'none' ? e.textContent : '')).catch(() => '');
if (err) { bad++; console.log('ON-SCREEN ERROR:', err); }

const setTime = async (t) => { await page.evaluate((t) => window.__scene.setTime(t), t); await wait(2200); };
for (const t of which) {
  await setTime(t);
  await page.screenshot({ path: join(shotDir, `${t}.png`) });
  console.log('shot', t);
}

// Tap pass: poke the middle and a few spots to exercise interactions, then grab a couple of frames.
await setTime('day');
await page.evaluate(() => { window.__scene.controls.autoRotate = false; });
for (const [x, y] of [[640, 420], [420, 460], [860, 460], [640, 300], [500, 560]]) { await page.touchscreen.tap(x, y); await wait(500); }
await wait(600);
await page.screenshot({ path: join(shotDir, 'tapped.png') });
console.log('shot tapped');

const fps = await page.evaluate(() => window.__scene.getFps());
console.log('fps ~', fps);
console.log(bad ? `${name}: ${bad} PROBLEM(S)` : `${name}: ok — shots in preview-shots/${name}/`);
await browser.close();
process.exit(bad ? 1 : 0);
