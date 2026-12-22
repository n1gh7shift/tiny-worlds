// A little plane that tows the time and date across the top of the screen every 8 to 10 minutes,
// over everything that otherwise never moves. Catch it and it loops the loop.
const [MIN_GAP, MAX_GAP] = PLANE_GAP; // seconds between flights, from build.mjs: 8 to 10 minutes unless testing
const Y = 78, H = 122, SPEED = 125, FAST = 330; // flying height and banner height (px), px/s
const R = 96, DIVE = 40 * Math.PI / 180, BEND = 90, SLOPE = 178; // the loop: swoop down, round, climb back
const GAP = 92, SLICE = 10, DEPTH = 440; // plane to banner, banner strip width, canvas height

// Heading (0 = level, + = nose down) at distance s into the trick. The climb mirrors the dive, so it ends level at Y.
const SWOOP = [[BEND, DIVE], [SLOPE, 0], [BEND, -DIVE], [2 * Math.PI * R, -2 * Math.PI], [BEND, -DIVE], [SLOPE, 0], [BEND, DIVE]];
const TIGHT = [[2 * Math.PI * R, 2 * Math.PI]]; // no room left to swoop: straight round, downwards
function heading(trick, s) {
  let a = 0;
  for (const [len, turn] of trick) {
    if (s < len) return a + (turn * s) / len;
    a += turn; s -= len;
  }
  return null; // finished
}
const whole = (trick) => Math.round(trick.reduce((a, [, turn]) => a + turn, 0) / (2 * Math.PI)) * 2 * Math.PI;

export function createPlane({ canvas, hit, text, look, onFly, onCatch }) {
  const g = canvas.getContext('2d'), banner = document.createElement('canvas'), bg = banner.getContext('2d');
  let wait = gap(), flying = false, dir = 1, path = [], dist = 0, x = 0, y = 0, angle = 0, trick = null, trickAt = 0, turned = 0;
  let time = 0, width = 0, ratio = 1, bw = 0, painted = '', puffs = [], speed = SPEED, loops = 0;

  function gap() { return MIN_GAP + Math.random() * (MAX_GAP - MIN_GAP); }

  function paintBanner() {
    const [t, d] = text(), dark = look() === 'night', key = t + d + dark;
    if (key === painted) return;
    painted = key;
    const big = '800 62px "Segoe UI", Roboto, Arial, sans-serif', small = '600 32px "Segoe UI", Roboto, Arial, sans-serif';
    bg.font = big; const w1 = bg.measureText(t).width;
    bg.font = small; const w2 = bg.measureText(d).width;
    bw = Math.ceil((w1 + w2 + 110) / SLICE) * SLICE;
    banner.width = bw * ratio; banner.height = H * ratio; // also clears it
    bg.scale(ratio, ratio);
    bg.fillStyle = dark ? '#33457c' : '#fff6e0'; bg.fillRect(0, 0, bw, H);
    bg.fillStyle = dark ? '#ffb45e' : '#e5533d'; bg.fillRect(0, 0, bw, 9); bg.fillRect(0, H - 9, bw, 9);
    bg.fillStyle = dark ? '#ffffff' : '#0b2235'; bg.textBaseline = 'middle';
    bg.font = big; bg.fillText(t, 38, H / 2 + 2);
    bg.font = small; bg.fillText(d, 38 + w1 + 34, H / 2 + 4);
  }

  function fly() {
    if (flying) return;
    flying = true;
    dir = Math.random() < 0.5 ? 1 : -1;
    width = window.innerWidth; ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = width * ratio; canvas.height = DEPTH * ratio;
    canvas.style.height = DEPTH + 'px';
    canvas.style.display = hit.style.display = 'block';
    painted = ''; paintBanner();
    x = -90; y = Y; angle = turned = 0; dist = 0; trick = null; puffs = []; loops = 0; speed = SPEED;
    path = [];
    for (let s = -(GAP + bw + 60); s <= 0; s += 4) path.push([s, x + s, Y, 0]); // the banner starts straight out behind
    onFly();
  }
  function land() {
    flying = false;
    canvas.style.display = hit.style.display = 'none';
    canvas.width = canvas.height = 1; // give the memory back between flights
    wait = gap();
  }
  function loop() {
    if (!flying || trick) return;
    trick = x < width - 620 ? SWOOP : TIGHT;
    trickAt = dist;
    loops++;
    onCatch();
  }
  hit.addEventListener('pointerdown', (e) => { e.stopPropagation(); loop(); });

  // Where the tow line was when it was `back` px behind the plane. `k` = where to start looking.
  let k = 0;
  function behind(back) {
    const s = dist - back;
    while (k > 0 && path[k][0] > s) k--;
    const a = path[k], b = path[Math.min(k + 1, path.length - 1)], f = b[0] > a[0] ? Math.min((s - a[0]) / (b[0] - a[0]), 1) : 0;
    return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
  }
  const poly = (color, ...p) => { g.fillStyle = color; g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); g.fill(); };
  function drawPlane() { // nose to the right, flat facets like the rest of the scene
    poly('#c23b2a', -62, -6, -78, -40, -56, -40, -36, -10);                      // tail fin
    poly('#d9d2c0', -70, -8, -40, -8, -46, 1, -76, 1);                           // tailplane
    poly('#f0604a', -66, -10, -20, -20, 34, -20, 56, -8, 56, 2, -66, -2);        // body, lit side
    poly('#c94632', -66, -2, 56, 2, 50, 14, 26, 22, -18, 18);                    // body, underside
    poly('#ffd27a', 44, -15, 58, -8, 58, 6, 48, 16);                             // nose ring
    g.fillStyle = '#e8b48c'; g.beginPath(); g.arc(-2, -29, 10, 0, 7); g.fill();  // pilot
    poly('#6b4b2a', -13, -30, -10, -41, 4, -42, 9, -32);
    poly('#1b1b1b', 0, -33, 10, -33, 10, -27, 1, -27);
    poly('#ffffff', -12, -21, -34, -28 + Math.sin(time * 17) * 4, -34, -20 + Math.sin(time * 17 + 1) * 4, -12, -15); // scarf
    poly('#bfe9f5', 12, -20, 20, -36, 25, -35, 24, -20);                         // windscreen
    poly('#fff3d6', -16, -2, 36, -2, 26, 9, -26, 9); poly('#d8c7a0', -26, 9, 26, 9, 24, 13, -24, 13); // wing
    g.strokeStyle = '#5a5148'; g.lineWidth = 4; g.beginPath(); g.moveTo(14, 18); g.lineTo(18, 32); g.stroke();
    g.fillStyle = '#2b2b2b'; g.beginPath(); g.arc(19, 35, 8, 0, 7); g.fill();
    const blade = 32 * Math.abs(Math.sin(time * 47));
    g.fillStyle = 'rgba(255,255,255,.28)'; g.beginPath(); g.ellipse(62, 0, 5, 34, 0, 0, 7); g.fill();
    g.fillStyle = '#5a4a3a'; g.fillRect(60, -blade, 4, blade * 2);
  }

  function draw() {
    const sx = (v) => (dir > 0 ? v : width - v);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, DEPTH);
    for (const p of puffs) { g.fillStyle = `rgba(255,255,255,${0.55 * (1 - p.age)})`; g.beginPath(); g.arc(sx(p.x), p.y, 7 + p.age * 15, 0, 7); g.fill(); }
    // Banner: thin strips laid along the path the plane took, so it follows it round the loop
    k = path.length - 1;
    const n = bw / SLICE, wave = (i) => Math.sin(i * 0.17 - time * 5) * 5 * Math.min(1, i / 12);
    const [hx, hy, ha] = behind(GAP);
    g.strokeStyle = 'rgba(40,40,40,.75)'; g.lineWidth = 2;
    for (const e of [-1, 1]) { g.beginPath(); g.moveTo(sx(x - Math.cos(angle) * 66), y - Math.sin(angle) * 66); g.lineTo(sx(hx - Math.sin(ha) * e * H * 0.47), hy + Math.cos(ha) * e * H * 0.47); g.stroke(); }
    for (let i = n - 1; i >= 0; i--) { // far end first, so where it crosses itself the front is on top
      k = path.length - 1;
      const [px, py, pa] = behind(GAP + (i + 0.5) * SLICE), X = sx(px);
      if (X < -80 || X > width + 80) continue;
      const src = dir > 0 ? bw - (i + 1) * SLICE : i * SLICE, over = Math.abs(pa) > 0.02 && Math.abs(Math.sin(pa)) > 0.02 ? 5 : 1;
      const from = Math.max(src - over, 0), size = Math.min(SLICE + 2 * over, bw - from);
      g.save();
      g.translate(X, py); g.rotate(pa * dir); g.translate(0, wave(i));
      g.drawImage(banner, from * ratio, 0, size * ratio, H * ratio, from - src - SLICE / 2, -H / 2, size, H);
      g.restore();
    }
    g.save(); g.translate(sx(x), y); g.scale(dir, 1); g.rotate(angle); g.scale(1.25, 1.25); drawPlane(); g.restore();
    hit.style.transform = `translate(${sx(x) - 95}px, ${y - 75}px)`;
  }

  function update(dt) {
    time += dt;
    if (!flying) { if ((wait -= dt) <= 0) { if (document.hidden) wait = 30; else fly(); } return; }
    speed += ((trick ? FAST : SPEED) - speed) * Math.min(dt * 3, 1);
    // Small steps, so the loop is the same shape at any frame rate
    for (let left = speed * dt; left > 0; left -= 4) {
      const step = Math.min(left, 4);
      dist += step;
      if (trick) {
        const a = heading(trick, dist - trickAt);
        // Full turns are kept, not reset to 0: the banner blends between neighbouring headings, so a jump would tear it
        if (a === null) { angle = turned += whole(trick); trick = null; } else angle = turned + a;
      }
      x += Math.cos(angle) * step; y += Math.sin(angle) * step;
      if (!trick) y += (Y - y) * 0.02;
      path.push([dist, x, y, angle]);
    }
    while (path.length > 2 && path[1][0] < dist - GAP - bw - 20) path.shift();
    if (trick && (!puffs.length || dist - puffs[puffs.length - 1].at > 14)) puffs.push({ x: x - Math.cos(angle) * 70, y: y - Math.sin(angle) * 70, at: dist, age: 0 });
    for (const p of puffs) p.age += dt / 1.6;
    while (puffs.length && puffs[0].age >= 1) puffs.shift();
    if (x - GAP - bw > width + 60) { land(); return; }
    paintBanner(); // the minute may change on the way across
    draw();
  }
  return { update, fly, loop, state: () => ({ flying, x: dir > 0 ? x : width - x, y, dir, angle, looping: !!trick, loops, wait, bw, kink: path.reduce((m, p, i) => (i ? Math.max(m, Math.abs(p[3] - path[i - 1][3])) : 0), 0) }) };
}
