// The loading screen between scenes. Usage: node test/loading.mjs [outDir] [query, e.g. webgl1]   (default preview-shots/loading)
import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { prepare, wait } from './helper.mjs';
const outDir = resolve(process.argv[2] || 'preview-shots/loading'), query = process.argv[3] || '', tag = query || 'webgl2';
mkdirSync(outDir, { recursive: true });
let bad = 0;
const check = (ok, m) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', m); };

const browser = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 800, hasTouch: true } });
const page = await browser.newPage();
page.on('pageerror', (e) => check(false, 'page error: ' + e.message));
await prepare(page);
await page.evaluateOnNewDocument(() => { // was the spinner up while the first scene was still being built?
  window.boot = [];
  const look = () => { const l = document.getElementById('load'); if (l) window.boot.push([getComputedStyle(l).display, !!window.__scene]); if (window.boot.length < 5) requestAnimationFrame(look); };
  requestAnimationFrame(look);
});
await page.goto(pathToFileURL(resolve('dist/index.html')).href + (query ? '?' + query : ''), { waitUntil: 'domcontentloaded' });
const loaded = () => page.waitForFunction(() => window.__scene && !window.__scene.loading, { timeout: 30000 });
await loaded();
check((await page.evaluate(() => window.boot)).some(([d, up]) => d === 'block' && !up), 'spinner shows before the first scene exists');
check(await page.$eval('#load', (e) => getComputedStyle(e).display === 'none'), 'and is gone once it has');
check((await page.evaluate(() => __scene.glVersion)) === (query === 'webgl1' ? 'WebGL 1' : 'WebGL 2'), 'running on ' + tag);

// Watch a load from the inside: every create() notes what is on screen, and `hold` ms of extra work stands in for a slow panel.
await page.evaluate(() => {
  const S = window.__scene; window.hold = 0; window.log = {};
  window.watch = () => { // count the updates of the scene showing now
    const a = S.active, real = a.update; a.seen = 0; a.dts = []; a.ts = [];
    a.update = (dt, t) => { a.seen++; a.dts.push(dt); a.ts.push(t); real(dt, t); };
    return a;
  };
  window.shotInfo = () => {
    const c = document.getElementById('loadShot'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let lo = 765, hi = 0, step = 0;
    for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; lo = Math.min(lo, v); hi = Math.max(hi, v); if (i % (c.width * 4)) step = Math.max(step, Math.abs(v - d[i - 4] - d[i - 3] - d[i - 2])); }
    return { lo, hi, step };
  };
  for (const key in S.SCENES) {
    const real = S.SCENES[key].create;
    S.SCENES[key].create = (ctx) => {
      const l = document.getElementById('load'), r = l.getBoundingClientRect(), old = S.active;
      window.log = { key, at: performance.now(), shown: getComputedStyle(l).display === 'block' && getComputedStyle(l).opacity === '1' && r.width === innerWidth && r.height === innerHeight,
        painted: window.paints, name: document.getElementById('loadName').textContent, shot: window.shotInfo(), seen: old.seen, spin: document.getElementById('loadSpin').getAnimations().length };
      while (performance.now() - window.log.at < window.hold);
      const made = real(ctx), tap = made.tap; window.taps = 0;
      made.tap = (x, y) => { window.taps++; return tap(x, y); };
      return made;
    };
  }
  window.sent = []; const lib = window.CrComLib; window.CrComLib = { ...lib, publishEvent: (t, j, v) => { if (v === true) window.sent.push(+j); return lib.publishEvent(t, j, v); } };
});
const size = () => page.evaluate(() => document.getElementById('scene').width);
const key = () => page.evaluate(() => __scene.active.key);
const names = { winter: 'Winter', space: 'Space', city: 'City', beach: 'Beach' };

// Press a scene button in the page and follow the load, frame by frame, until it clears.
const go = async (to, hold = 0) => {
  await page.evaluate((to, hold) => {
    window.hold = hold; window.sent.length = 0;
    const old = window.watch(), before = old.seen; window.paints = 0; window.run = { before, old };
    document.getElementById('menu').classList.add('open');
    const t0 = performance.now(), b = document.querySelector(`[data-scene="${to}"]`);
    b.click();
    window.run.menuShut = !document.getElementById('menu').classList.contains('open');
    window.run.upAtOnce = document.body.classList.contains('loading');
    b.click(); document.querySelector('[data-scene="reef"]').click(); // a second tap, mid-load
    window.run.second = null; __scene.switchTo('reef').then((v) => { window.run.second = v; });
    const count = () => { window.paints++; if (__scene.loading) requestAnimationFrame(count); else window.run.ms = performance.now() - t0; };
    requestAnimationFrame(count);
  }, to, hold);
};
const w0 = await size();
for (const [to, hold] of [['winter', 0], ['space', 1500], ['city', 1500], ['beach', 0]]) {
  const from = await key();
  await go(to, hold);
  await loaded(); await wait(50);
  const r = await page.evaluate(() => ({ ...window.log, before: window.run.before, after: window.run.old.seen, upAtOnce: window.run.upAtOnce, menuShut: window.run.menuShut, second: window.run.second, ms: window.run.ms, sent: window.sent.slice() }));
  const what = `${from} -> ${to}: `;
  check(r.upAtOnce && r.shown && r.painted >= 1 && r.spin === 1, `${what}overlay up and ${r.painted} frame(s) painted before the build`);
  check(r.name === names[to], `${what}says "${r.name}"`);
  check(r.shot.hi - r.shot.lo > 40 && r.shot.step < 90, `${what}snapshot has a picture (${r.shot.lo} to ${r.shot.hi}) and is soft (sharpest step ${r.shot.step})`);
  check(r.after === r.before && r.menuShut, `${what}old scene frozen, menu shut`);
  check((await key()) === to && r.second === false && r.sent.length === 1, `${what}second tap ignored, one press sent`);
  check(r.ms >= 780 + (hold ? hold - 500 : 0), `${what}up for ${Math.round(r.ms)} ms`);
  await wait(2300); // long enough for a frame rate reading to be acted on
}
check((await size()) === w0, `resolution unchanged by switching (${w0} -> ${await size()})`);

// The scene's clock runs on smoothly across a stall
await page.evaluate(() => { window.hold = 1200; window.lastT = window.watch().ts; });
await wait(300);
await page.evaluate(() => { const real = __scene.SCENES.space.create; __scene.SCENES.space.create = (c) => { const a = real(c), u = a.update; a.ts = []; a.update = (dt, t) => { a.ts.push(t); u(dt, t); }; __scene.SCENES.space.create = real; return a; }; __scene.switchTo('space'); });
await loaded();
const jump = await page.evaluate(() => __scene.active.ts[0] - window.lastT[window.lastT.length - 1]);
check(jump >= 0 && jump < 0.3, `scene time moves ${jump.toFixed(3)} s across a 1.2 s stall`);

// Real touches on the overlay go nowhere: not to the old scene, the new one, the camera, the menu or the buttons
await page.evaluate(() => { window.hold = 0; document.getElementById('btnSpin').click(); }); await wait(1500); // let the spin's momentum die
await page.evaluate(() => { window.sent.length = 0; window.done = 0; __scene.switchTo('winter').then(() => { window.done = 1; }); });
await page.waitForFunction(() => __scene.active.key === 'winter');
const cam = () => page.evaluate(() => __scene.camera.position.toArray().map((v) => v.toFixed(3)).join());
const c0 = await cam(), under = await page.evaluate(() => [[640, 400], [640, 775], [1240, 100], [1260, 20]].map(([x, y]) => document.elementFromPoint(x, y).closest('#load') ? 1 : 0).join(''));
const t0 = await page.evaluate(() => performance.now());
await page.touchscreen.tap(640, 420); await page.touchscreen.touchStart(500, 400); await page.touchscreen.touchMove(600, 400); await page.touchscreen.touchMove(700, 420); await page.touchscreen.touchEnd(); await page.touchscreen.tap(640, 775);
const still = await page.evaluate(() => __scene.loading);
const c1 = await cam(), got = await page.evaluate(() => ({ taps: window.taps, sent: window.sent.length, menu: document.getElementById('menu').classList.contains('open') }));
check(still, 'touches landed while the overlay was up');
check(under === '1111', 'overlay is what a finger meets, over the scene, menu and icons');
check(c0 === c1 && !got.taps && !got.sent && !got.menu, `touches swallowed (taps ${got.taps}, presses ${got.sent}, menu ${got.menu}, camera ${c0} -> ${c1})`);
await loaded(); await page.touchscreen.tap(640, 420); await wait(100);
check((await page.evaluate(() => window.taps)) === 1, 'and work again afterwards');
await page.touchscreen.touchStart(500, 400); for (let i = 1; i < 6; i++) await page.touchscreen.touchMove(500 + i * 30, 400); await page.touchscreen.touchEnd();
check((await cam()) !== c1, 'camera can be dragged afterwards');

// A finger dragging the camera when the switch starts must not leave the camera stuck to it
await page.touchscreen.touchStart(500, 400); await page.touchscreen.touchMove(540, 400);
await page.evaluate(() => { __scene.switchTo('beach'); }); await wait(100); await page.touchscreen.touchEnd(); await loaded(); await wait(1200);
const d0 = await cam(); await page.touchscreen.touchStart(500, 400); for (let i = 1; i < 6; i++) await page.touchscreen.touchMove(500 + i * 30, 400); await page.touchscreen.touchEnd();
check((await cam()) !== d0, 'a drag held into a load ends cleanly');

// Tapping the scene that is showing does nothing
check((await page.evaluate(() => { window.sent.length = 0; document.querySelector('[data-scene="beach"]').click(); return __scene.loading || window.sent.length; })) === 0, 'tapping the current scene does nothing');

// A scene that fails to build: say so, and go back to the one before
await page.evaluate(() => { const S = __scene.SCENES.candy; window.realCandy = S.create; S.create = () => { throw new Error('test failure'); }; document.querySelector('[data-scene="candy"]').click(); });
await loaded(); await wait(200);
const f = await page.evaluate(() => { const a = window.watch(); return { key: a.key, err: document.getElementById('error').textContent, shown: getComputedStyle(document.getElementById('error')).display, load: getComputedStyle(document.getElementById('load')).display }; });
await wait(300);
check(f.key === 'beach' && f.load === 'none' && f.shown === 'block' && /test failure/.test(f.err), `failed build clears the overlay, shows "${f.err}", stays on ${f.key}`);
check((await page.evaluate(() => __scene.active.seen)) > 2, 'and the scene is alive');
await page.screenshot({ path: join(outDir, `${tag}_failed.png`) });
await page.evaluate(() => { __scene.SCENES.candy.create = window.realCandy; document.getElementById('error').style.display = 'none'; });

// Direct loadScene still works at once, for the other tests
check(await page.evaluate(() => { __scene.loadScene('winter'); return __scene.active.key === 'winter' && !__scene.loading; }), 'loadScene() is still synchronous');

// Pictures mid-load, over a bright scene and a dark one: stretch the page's timers so the overlay waits for the camera
await wait(1500);
for (const [look, on, to] of [['day', 'winter', 'space'], ['night', 'space', 'northpole']]) {
  await page.evaluate((look) => __scene.setTime(look), look); await wait(2500);
  await page.screenshot({ path: join(outDir, `${tag}_${on}_before.png`) });
  await page.evaluate((to) => { window.realTimeout = window.setTimeout; window.setTimeout = (fn, ms, ...a) => window.realTimeout(fn, ms + 2500, ...a); __scene.switchTo(to); }, to);
  await page.waitForFunction((to) => __scene.active.key === to, {}, to); await wait(300);
  await page.screenshot({ path: join(outDir, `${tag}_${on}_loading.png`) });
  check(await page.evaluate(() => __scene.loading && getComputedStyle(document.getElementById('load')).opacity === '1'), `picture taken mid-load over ${on}`);
  await page.evaluate(() => { window.setTimeout = window.realTimeout; }); await loaded(); await wait(400);
  await page.screenshot({ path: join(outDir, `${tag}_${on}_after.png`) });
}
console.log(bad ? bad + ' FAILED' : `loading passed (${tag})`); await browser.close(); process.exit(bad ? 1 : 0);
