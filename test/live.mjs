// Live check: a browser copy of the page taps things while connected to a real processor.
// Usage: node test/live.mjs <processor-ip>   WebXPanel token in WXP_TOKEN (console command: websockettoken)
import { prepare } from './helper.mjs';
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, normalize, extname } from 'node:path';
const T = { '.html': 'text/html', '.js': 'text/javascript' };
const srv = createServer((q, r) => { try { const f = normalize(new URL(q.url, 'http://x').pathname).replace(/^[\\/]+/, ''); const d = readFileSync(join('dist', f || 'index.html')); r.setHeader('content-type', T[extname(f)] || 'text/html'); r.end(d); } catch { r.statusCode = 404; r.end(); } }).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', acceptInsecureCerts: true, args: ['--ignore-gpu-blocklist', '--ignore-certificate-errors'], defaultViewport: { width: 1280, height: 800, hasTouch: true } });
const p = await b.newPage();
p.on('console', (m) => { if (/WXP|error/i.test(m.text())) console.log('  ', m.text().replace(/eyJ[\w.-]+/g, '<token>').slice(0, 160)); });
await prepare(p);
await p.goto(`http://127.0.0.1:${srv.address().port}/index.html?host=${process.argv[2]}&ipid=0x03&authtoken=${process.env.WXP_TOKEN}`, { waitUntil: 'domcontentloaded' });
const up = await p.waitForFunction(() => CrComLib.getState('b', 'Csig.All_Control_Systems_Online_fb') === true, { timeout: 20000 }).then(() => true, () => false);
console.log('connected:', up);
if (up) {
  await wait(1500);
  for (const s of ['#btnSpin', '[data-time=night]', '[data-time=day]', '#btnSound']) { await p.tap(s); await wait(300); }
  await wait(300); await p.tap('#btnMute'); await wait(300); await p.tap('#btnMute'); await wait(300);
  // same path as a finger, minus the aiming (test/joins.mjs covers that)
  await p.evaluate(async () => { const { surprises: s } = __beach; for (const [x, y] of [[640, 420], [560, 480], [300, 460], [800, 520], [975, 490]]) { const c = document.getElementById('scene'), o = { clientX: x, clientY: y, isPrimary: true, pointerId: 1, bubbles: true }; c.dispatchEvent(new PointerEvent('pointerdown', o)); c.dispatchEvent(new PointerEvent('pointerup', o)); console.log('tap error-free: ' + s.last()); await new Promise((r) => setTimeout(r, 300)); } });
  await wait(1000);
}
await b.close(); srv.close(); process.exit(up ? 0 : 1);
