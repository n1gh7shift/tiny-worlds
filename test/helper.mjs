// Shared by the tests: a fixed time of day, and opening the bottom menu before pressing what is in it.
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function prepare(page, at = '2026-12-22T12:00:00') {
  await page.evaluateOnNewDocument((at) => {
    const Real = Date; window.clockShift = new Real(at) - Real.now();
    window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + window.clockShift); } static now() { return Real.now() + window.clockShift; } };
  }, at);
  for (const how of ['tap', 'click']) {
    const real = page[how].bind(page);
    page[how] = async (sel) => {
      if (await page.evaluate((s) => !!document.querySelector(s).closest('#controls') && !document.getElementById('menu').classList.contains('open'), sel)) { await swipeUp(page); await wait(450); }
      return real(sel);
    };
  }
}
export async function swipeUp(page, x = 300) {
  const h = await page.evaluate(() => innerHeight), c = await page.createCDPSession(); // works with or without touch emulation
  const send = (type, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await send('touchStart', h - 12); for (let i = 1; i <= 6; i++) await send('touchMove', h - 12 - i * 20); await send('touchEnd'); await c.detach();
}
