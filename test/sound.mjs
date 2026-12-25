// Check the sound effects: made correctly, silent until touched, muted by the button, played by each tap.
// Usage: node test/sound.mjs <output dir> <part: ui | 0 | 1 | 2>   (ui also writes every sound there as a .wav)
import { prepare } from './helper.mjs';
import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
const part = process.argv[3];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['--ignore-gpu-blocklist', '--autoplay-policy=user-gesture-required'], ignoreDefaultArgs: ['--mute-audio'], defaultViewport: { width: 1280, height: 800, hasTouch: true } });
const page = await browser.newPage();
let bad = 0;
const check = (ok, m) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', m); };
page.on('pageerror', (e) => check(false, e.message));
page.on('console', (m) => { if (m.type() === 'error') check(false, m.text()); });
await prepare(page);
// Levels below were set for 70%; the page itself starts at 10%
await page.evaluateOnNewDocument(() => { if (!localStorage.getItem('beach-volume')) localStorage.setItem('beach-volume', '{"volume":70,"muted":false}'); });
await page.goto(pathToFileURL(resolve('dist/index.html')).href); await page.waitForFunction(() => window.__scene && !window.__scene.loading);
const t0 = Date.now();
await page.waitForFunction(() => window.__beach.audio.isReady(), { timeout: 30000 });
console.log('     all sounds made in', Date.now() - t0, 'ms');
const A = (fn, ...a) => page.evaluate(fn, ...a);
check((await A(() => __beach.audio.ctx.state)) === 'suspended', 'silent until touched');
const info = await A(() => Object.entries(__beach.audio.buffers).map(([name, b]) => {
  const d = b.getChannelData(0); let peak = 0, sum = 0, nan = 0, dc = 0, bytes = '';
  for (const v of d) { if (!Number.isFinite(v)) nan++; peak = Math.max(peak, Math.abs(v)); sum += v * v; dc += v; const i = Math.round(Math.max(-1, Math.min(1, v)) * 32767) & 65535; bytes += String.fromCharCode(i & 255, i >> 8); }
  return { name, secs: b.duration, rate: b.sampleRate, peak, rms: Math.sqrt(sum / d.length), dc: dc / d.length, nan, end: Math.abs(d[d.length - 1]), seam: Math.abs(d[0] - d[d.length - 1]), pcm: btoa(bytes) };
}));
for (const s of part === 'ui' ? info : []) {
  const pcm = Buffer.from(s.pcm, 'base64'), h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(s.rate, 24); h.writeUInt32LE(s.rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  writeFileSync(join(process.argv[2], s.name + '.wav'), Buffer.concat([h, pcm]));
  const loop = s.name === 'sea' || s.name === 'crickets';
  if (s.nan || s.peak < 0.85 || s.peak > 0.95 || s.rms < 0.01 || Math.abs(s.dc) > 0.02 || (loop ? s.seam > 0.15 : s.end > 0.01)) check(false, `${s.name}: ${JSON.stringify({ ...s, pcm: 0 })}`);
}
console.log('     sounds:', info.length, ' total seconds:', info.reduce((a, s) => a + s.secs, 0).toFixed(0));

await A(() => { const { ctx, master } = __beach.audio; const an = ctx.createAnalyser(); an.fftSize = 32768; master.connect(an); window.level = () => { const d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d); return Math.sqrt(d.reduce((a, v) => a + v * v, 0) / d.length); }; });
await page.tap('#btnSpin'); await wait(2500);
check((await A(() => __beach.audio.ctx.state)) === 'running', 'a touch starts the sound');
const sea = await A(() => level());
check(sea > 0.005, 'sea can be heard: ' + sea.toFixed(4));
await page.screenshot({ path: join(process.argv[2], 'buttons.png') });

// Every item, by its own tap action; what did it play, and was it louder than the sea?
const WANT = { rock0: ['turtle'], rock1: ['plip', 'splash', 'whistle', 'thud'], rock2: ['geyser', 'splash'], rock3: ['fuse', 'bang'], rock4: ['juggle', 'splash'], rock5: ['crab'], rock6: ['dolphin', 'splash'], boat: ['boat'], towel: ['carpet', 'sand'], umbrella: ['umbrella'], cloud0: ['rain'], palm0: ['rustle'], castle: ['build1'], sun: ['chime'] };
const go = async (label, act, want) => {
  await A(() => { for (const k in __beach.audio.played) delete __beach.audio.played[k]; });
  await act();
  let loud = 0;
  for (let i = 0; i < 100; i++) { await wait(150); loud = Math.max(loud, await A(() => level())); if (i > 5 && !(await A(() => __beach.surprises.busy() || __beach.ball.moving))) break; }
  const got = await A(() => ({ ...__beach.audio.played }));
  check(want.every((w) => got[w]) && loud > sea, `${label}: level ${loud.toFixed(3)} ${JSON.stringify(got)}`);
};
const tap = (n) => () => A((n) => __beach.surprises.items.find((i) => i.name === n).act(), n);
const PARTS = [['rock0', 'rock1', 'rock2', 'rock3', 'umbrella'], ['rock4', 'rock5', 'rock6', 'boat', 'cloud0', 'palm0'], ['towel', 'sun', 'castle']];
for (const n of PARTS[part] || []) await go(n, tap(n), WANT[n]);
if (part === '2') {
await go('castle 2', tap('castle'), ['build2']);
await go('castle 3', tap('castle'), ['wave', 'crumble', 'rebuild']);
await go('coconut', () => A(() => __beach.surprises.dropCoconut(1)), ['drop', 'thud']);
}
if (part === '0') {
await A(() => { const { camera, controls, ball } = __beach; camera.position.set(ball.x - 12, 9, ball.z + 14); controls.update(); }); await wait(200); // no tree in the way
await go('ball', async () => { const p = await A(() => __beach.ballOnScreen()); await page.touchscreen.tap(p.x, p.y); }, ['kick', 'bounce']);
}
if (part === 'ui') {

// The drawer
const open = () => A(() => document.getElementById('sound').classList.contains('open'));
const left = () => A(() => document.getElementById('btnSound').getBoundingClientRect().left);
check(!(await open()) && (await left()) === 1200, 'drawer starts closed, icon at the edge');
await page.tap('#btnSound'); await wait(500);
check((await open()) && (await left()) === 760, 'icon slides it in');
await page.screenshot({ path: join(process.argv[2], 'drawer.png') });
const slideTo = async (k) => {
  const r = await A(() => { const { x, y, width, height } = document.getElementById('volume').getBoundingClientRect(); return { x, y: y + height / 2, w: width }; });
  const from = await A(() => document.getElementById('volume').value / 100), px = (k) => r.x + 18 + (r.w - 36) * k;
  const cam = await A(() => __beach.camera.position.toArray());
  await page.touchscreen.touchStart(px(from), r.y);
  for (let i = 1; i <= 6; i++) await page.touchscreen.touchMove(px(from + ((k - from) * i) / 6), r.y);
  await page.touchscreen.touchEnd(); await wait(900);
  return { value: await A(() => +document.getElementById('volume').value), level: await A(() => __beach.audio.master.gain.value), turned: Math.hypot(...(await A(() => __beach.camera.position.toArray())).map((v, i) => v - cam[i])) };
};
const lo = await slideTo(0.2), hi = await slideTo(1);
check(Math.abs(lo.value - 20) < 4 && hi.value > 97 && lo.level < 0.15 && hi.level > 1.8, `slider drags: ${JSON.stringify([lo, hi])}`);
check(lo.turned < 0.05 && hi.turned < 0.05, 'sliding does not spin the scene');
await slideTo(0.7);
await page.tap('#btnMute'); await wait(700);
await page.screenshot({ path: join(process.argv[2], 'muted.png') });
check((await A(() => __beach.audio.ctx.state)) === 'suspended', 'Mute turns it off');
await tap('boat')(); await page.tap('#btnReset'); await wait(500);
check((await A(() => __beach.audio.ctx.state)) === 'suspended', 'stays off while tapping');
check(!(await open()), 'touching elsewhere closes the drawer');
await page.reload(); await page.waitForFunction(() => window.__scene && !window.__scene.loading); await wait(2500);
check(await A(() => document.getElementById('sound').classList.contains('muted')), 'mute is remembered after a restart');
await page.tap('#btnSound'); await wait(400); await page.tap('#btnMute'); await wait(1500);
check((await A(() => __beach.audio.ctx.state)) === 'running' && (await A(() => __beach.audio.master.gain.value)) > 0.8, 'Unmute brings it back at the old volume');
await wait(5500);
check(!(await open()), 'drawer closes by itself');
await page.tap('[data-time="night"]'); await wait(2500);
await page.screenshot({ path: join(process.argv[2], 'night.png') });
await A(() => { const real = performance.now.bind(performance); performance.now = () => real() + 125000; }); await wait(600);
check((await A(() => __beach.audio.ctx.state)) === 'suspended', 'goes quiet after 2 minutes untouched');
await page.tap('#btnSpin'); await wait(500);
check((await A(() => __beach.audio.ctx.state)) === 'running', 'next touch brings it back');
}
console.log(bad ? bad + ' FAILED' : 'sound passed');
await browser.close();
process.exit(bad ? 1 : 0);
