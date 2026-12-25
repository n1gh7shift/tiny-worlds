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
// Make Chrome's WebGL 1 as limited as the TSW-1060's Mali-450: no instancing, 32-bit indices, float textures
// or textures in vertex shaders. Call before page.goto, and open the page with ?webgl1.
export const likeMali = (page) => page.evaluateOnNewDocument(() => {
  const P = WebGLRenderingContext.prototype, { getExtension, getParameter, getSupportedExtensions } = P;
  const gone = /instanced_arrays|element_index_uint|texture_float|texture_half_float|color_buffer|draw_buffers|frag_depth/;
  P.getExtension = function (n) { return gone.test(n) ? null : getExtension.call(this, n); };
  P.getSupportedExtensions = function () { return getSupportedExtensions.call(this).filter((n) => !gone.test(n)); };
  P.getParameter = function (n) { return n === 0x8B4C ? 0 : getParameter.call(this, n); }; // MAX_VERTEX_TEXTURE_IMAGE_UNITS
});
export async function swipeUp(page, x = 300) {
  const h = await page.evaluate(() => innerHeight), c = await page.createCDPSession(); // works with or without touch emulation
  const send = (type, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await send('touchStart', h - 12); for (let i = 1; i <= 6; i++) await send('touchMove', h - 12 - i * 20); await send('touchEnd'); await c.detach();
}
