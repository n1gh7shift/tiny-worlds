// Candy cane and lollipop land: rolling frosting hills, a chocolate pond fed by a cake waterfall,
// a grove of swirl lollipops that play a scale, striped candy canes, a gingerbread house and a
// sweet train on a loop. Everything static is merged into a few meshes; only things that move
// (or are tapped) are separate. Follows the SCENE_API contract.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh, blob, box, tube, cone,
  flatMat, mergeGeometries, makeParticles, makeScheduler,
  disposeObject, pop, hold, clamp01, TAU, TINY,
} from '../kit.js';

// Extra keys: 'choc' tints the chocolate, 'pane' the windows; 'candyR/G/B' tint the
// lollipops, canes and jellies: multipliers above 1 that also cancel the colour of the light, so they
// seem to glow at night for free. 'bulb' and 'floss' do the same for the fairy lights and clouds.
const PRESETS = {
  day: { top: '#58b2f2', horizon: '#ffdcea', el: 50, az: 14, sun: '#fff3df', sunI: 2.2, disc: '#fff3c4',
    hemiSky: '#fff2fa', hemiGround: '#eebfd2', hemiI: 1.15, stars: 0, glow: 0.25,
    choc: '#7a4122', pane: '#ffe9a8', candyR: 1, candyG: 1, candyB: 1, floss: 1.3, bulb: 1.15 },
  sunset: { top: '#6d3a86', horizon: '#ff9f86', el: 17, discEl: 5.5, az: -123, sun: '#ffab86', sunI: 2.2, disc: '#ffe08e',
    hemiSky: '#ffc6bc', hemiGround: '#b45678', hemiI: 2.0, stars: 0.12, glow: 0.8,
    choc: '#6a3020', pane: '#ffc55e', candyR: 1.35, candyG: 1.5, candyB: 1.45, floss: 1.35, bulb: 1.25 },
  night: { top: '#0d0730', horizon: '#432a78', el: 42, discEl: 6, az: -144.5, sun: '#b7a6ff', sunI: 1.15, disc: '#fff1e2',
    hemiSky: '#7f6cd4', hemiGround: '#43286e', hemiI: 1.5, stars: 1, glow: 0.12,
    choc: '#8c4c50', pane: '#ffd25a', candyR: 3.7, candyG: 4.4, candyB: 1.45, floss: 1.5, bulb: 1.7 },
};

const SWEETS = ['#ff4f8b', '#ffd23f', '#41c9e2', '#8be04e', '#ff8a3c', '#b06cf0', '#ffffff'];
const RED = C('#e3213c'), WHITE = C('#fff8f4');
const FACE = Math.PI / 4;           // yaw that turns a model's +z to the home camera, +x to screen right
const TRACK_R = 13.2, TRACK_Y = 0.75, CHOC_Y = 0.2;
// Layout is written as seen from the home camera: r = to the right, d = away from it.
const V = (r, d) => [(r - d) * Math.SQRT1_2, (-r - d) * Math.SQRT1_2];
const POND = V(3.6, -5.4), POND_R = 3.7;
const CAKE = V(8.2, 4.4), RIVER_A = V(7.4, 1.4), RIVER_B = V(4.6, -3.4), HOUSE = V(-6.2, 1.6);

function toSegment(x, z, [ax, az], [bx, bz]) {
  const dx = bx - ax, dz = bz - az, k = clamp01(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
  return Math.hypot(x - ax - dx * k, z - az - dz * k);
}
function heightAt(x, z) {
  const R = Math.hypot(x, z);
  let h = 0.95 + 1.1 * (vnoise(x * 0.12 + 8, z * 0.12 + 3) - 0.5) + 0.35 * (vnoise(x * 0.4, z * 0.4 + 5) - 0.5);
  h = lerp(h, 0.95, smoothstep(5, 3, Math.hypot(x - HOUSE[0], z - HOUSE[1])));
  h = lerp(h, -0.9, smoothstep(POND_R + 1.4, POND_R - 0.9, Math.hypot(x - POND[0], z - POND[1])));
  h = lerp(h, -0.6, smoothstep(2.1, 0.7, toSegment(x, z, RIVER_A, RIVER_B)));
  h = lerp(h, TRACK_Y, smoothstep(2.2, 1.1, Math.abs(R - TRACK_R)));
  // Beyond the camera's reach the frosting rolls up into proper hills.
  h += smoothstep(40, 85, R) * (vnoise(x * 0.024 + 31, z * 0.024 + 12) * 17 - 3.5) * smoothstep(440, 260, R);
  return h;
}

// ------------------------------------------------------------------ geometry builders
function fromTris(pos, col) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
function quadSink() { // quads split b-d: the short way across the twisted grids below
  const pos = [], col = [];
  const tri = (a, b, c, k) => { pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) col.push(k.r, k.g, k.b); };
  return { tri, quad: (a, b, c, d, k) => { tri(a, b, d, k); tri(b, c, d, k); }, done: () => fromTris(pos, col) };
}
// A lens-shaped swirl. The grid itself is twisted, so the arms have clean edges with few triangles.
function swirl(R, pal, { arms = 8, per = 2, rings = 6, twist = 2.4, depth = 0.24 } = {}) {
  const M = arms * per, q = quadSink(), cols = pal.map(C);
  const pt = (k, j, s) => {
    const f = k / rings, a = (j / M) * TAU + twist * f;
    return [Math.cos(a) * R * f, Math.sin(a) * R * f, s * R * (0.07 + depth * Math.sqrt(1 - f * f))];
  };
  for (let j = 0; j < M; j++) {
    const c = cols[Math.floor(j / per) % cols.length];
    for (let k = 0; k < rings; k++) {
      if (k === 0) { q.tri(pt(0, 0, 1), pt(1, j, 1), pt(1, j + 1, 1), c); q.tri(pt(0, 0, -1), pt(1, j + 1, -1), pt(1, j, -1), c); continue; }
      q.quad(pt(k, j, 1), pt(k + 1, j, 1), pt(k + 1, j + 1, 1), pt(k, j + 1, 1), c);
      q.quad(pt(k, j, -1), pt(k, j + 1, -1), pt(k + 1, j + 1, -1), pt(k + 1, j, -1), c);
    }
    q.quad(pt(rings, j, 1), pt(rings, j, -1), pt(rings, j + 1, -1), pt(rings, j + 1, 1), c);
  }
  return q.done();
}
// A hooked cane, base at the origin, hook over +x. Twisted grid again: helical stripes, crisp edges.
function caneGeom(H, { r = 0.3, hook = 0.95, step = 0.24, M = 8, twist = 3.4 } = {}) {
  const q = quadSink(), pts = [], n = Math.ceil(H / step), arc = Math.PI * 1.12, m = Math.ceil((arc * hook) / step);
  for (let i = 0; i <= n; i++) pts.push([0, (H * i) / n, 0, (H * i) / n]);
  for (let i = 1; i <= m; i++) { const a = (arc * i) / m; pts.push([hook - Math.cos(a) * hook, H + Math.sin(a) * hook, a, H + a * hook]); }
  const pt = (i, j) => {
    const [x, y, lean, L] = pts[i], a = (j / M) * TAU + L * twist, o = Math.cos(a) * r;
    return [x - Math.cos(lean) * o, y + Math.sin(lean) * o, Math.sin(a) * r];
  };
  for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < M; j++) {
    q.quad(pt(i, j), pt(i, j + 1), pt(i + 1, j + 1), pt(i + 1, j), j % 4 < 2 ? RED : WHITE);
  }
  const e = pts.length - 1, [ex, ey, lean] = pts[e];
  const tip = [ex + Math.sin(lean) * r * 0.6, ey + Math.cos(lean) * r * 0.6, 0];
  for (let j = 0; j < M; j++) q.tri(pt(e, j), pt(e, j + 1), tip, j % 4 < 2 ? RED : WHITE);
  return q.done();
}
const gumdrop = (color, s, x, y, z, seg = 7) => {
  const g = prep(new THREE.LatheGeometry([[0.62, 0], [0.55, 0.45], [0.36, 0.86], [0, 1]].map(([a, b]) => new THREE.Vector2(a, b)), seg), C(color));
  return g.scale(s, s, s).translate(x, y, z);
};
const ball = (color, s, x, y, z) => prep(new THREE.IcosahedronGeometry(s, 0), C(color)).translate(x, y, z);
const wrapped = (color, tail = '#ffffff') => mergeGeometries([
  prep(new THREE.IcosahedronGeometry(0.3, 1), C(color)).scale(1.15, 1, 1),
  prep(new THREE.ConeGeometry(0.24, 0.32, 6), C(tail)).rotateZ(-Math.PI / 2).translate(-0.44, 0, 0),
  prep(new THREE.ConeGeometry(0.24, 0.32, 6), C(tail)).rotateZ(Math.PI / 2).translate(0.44, 0, 0),
]);
// Banded cylinder: `bands` colours round the barrel, or up it
const banded = (cols, r1, r0, h, seg, round = true) => {
  const g = prep(new THREE.CylinderGeometry(r1, r0, h, seg, round ? 1 : cols.length)), cc = cols.map(C);
  return paint(g, (c) => cc[(round ? Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / TAU) * seg) : Math.min(Math.max(Math.floor((c.y / h + 0.5) * cc.length), 0), cc.length - 1)) % cc.length]);
};

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(77);
  const jit = (c, amt = 0.04) => jitter(c, amt, rand);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const sched = makeScheduler();
  const parts = makeParticles(group, 280);

  const candyMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const caneMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const chocMat = new THREE.MeshLambertMaterial({ color: PRESETS.day.choc, flatShading: true });
  const fallMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const bulbMats = [0, 1].map(() => new THREE.MeshBasicMaterial({ vertexColors: true }));
  const paneMat = new THREE.MeshBasicMaterial({ color: PRESETS.day.pane });
  const flossMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false });
  const sweetMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

  // ---------------------------------------------------------- ground: one polar mesh out to the fog
  function makeGround() {
    const q = quadSink(), N = 72, radii = [0];
    for (let r = 1; r <= 24; r += 0.9) radii.push(r);
    while (radii[radii.length - 1] < 470) radii.push(radii[radii.length - 1] * 1.19 + 0.4);
    const pink = C('#f8aeca'), mint = C('#a9e3c8'), cream = C('#fbe6c6'), icing = C('#fff6f0'), ganache = C('#8a4f2c');
    const thin = (row, r) => (r < 4.2 ? row.map((_, j) => row[j - (j % 4)]) : row); // fewer, fatter slices near the middle
    const grid = radii.map((r, i) => Array.from({ length: N }, (_, j) => {
      const loose = r > 0 && r < 460 ? 0.22 : 0, step = r - (radii[i - 1] || 0);
      const rr = r + (rand() - 0.5) * step * loose, a = ((j + (i % 2) * 0.5 + (rand() - 0.5) * loose) / N) * TAU;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      return [x, heightAt(x, z), z];
    })).map((row, i) => thin(row, radii[i]));
    const shade = (a, b, c) => {
      const x = (a[0] + b[0] + c[0]) / 3, y = (a[1] + b[1] + c[1]) / 3, z = (a[2] + b[2] + c[2]) / 3, R = Math.hypot(x, z);
      const f = R > 40 ? 0.042 : 0.1, n = vnoise(x * f + 4, z * f + 9);
      let col = n < 0.4 ? mint : n < 0.6 ? pink : cream;
      if (Math.abs(R - TRACK_R) < 1.05) col = icing;
      const wet = Math.min(Math.hypot(x - POND[0], z - POND[1]) - POND_R, toSegment(x, z, RIVER_A, RIVER_B) - 1.3);
      if (wet < 0.2 && y < CHOC_Y + 0.12) col = ganache;
      return jit(col, 0.03);
    };
    const tri = (a, b, c) => { if (a !== b && b !== c && c !== a) q.tri(a, b, c, shade(a, b, c)); };
    for (let i = 0; i < radii.length - 1; i++) for (let j = 0; j < N; j++) {
      const k = (j + 1) % N, A = grid[i], B = grid[i + 1];
      if (i === 0) { tri(A[0], B[k], B[j]); continue; }
      if (i % 2) { tri(A[j], A[k], B[k]); tri(A[j], B[k], B[j]); } else { tri(A[j], A[k], B[j]); tri(A[k], B[k], B[j]); }
    }
    return mesh(q.done(), flatMat, false, true);
  }
  const ground = makeGround();
  group.add(ground);

  // ---------------------------------------------------------- static scenery, merged as it is made
  const near = [], low = [], far = []; // low: hugs the ground, so it can skip the shadow pass
  const put = (list, g, [x, z], yaw = FACE, y = 0) => list.push(g.rotateY(yaw).translate(x, heightAt(x, z) + y, z));

  // track: chocolate-finger sleepers and red liquorice rails
  for (let i = 0; i < 84; i++) {
    const a = (i / 84) * TAU;
    low.push(box(i % 2 ? '#7a4526' : '#8f5530', 1.35, 0.1, 0.34, 0, 0, 0).rotateY(-a).translate(Math.cos(a) * TRACK_R, TRACK_Y + 0.06, Math.sin(a) * TRACK_R));
  }
  for (const r of [TRACK_R - 0.42, TRACK_R + 0.42]) {
    low.push(prep(new THREE.RingGeometry(r - 0.07, r + 0.07, 84), C('#d8305a')).rotateX(-Math.PI / 2).translate(0, TRACK_Y + 0.15, 0));
  }

  // the cake the chocolate pours from
  put(near, mergeGeometries([
    banded(['#6e3c20', '#fff0e0', '#8a4b28'], 2.5, 2.6, 1.7, 14, false).translate(0, 0.7, 0),
    banded(['#f49ac0', '#fff0e0', '#f49ac0'], 1.75, 1.85, 1.5, 12, false).translate(0, 2.3, -0.25),
    prep(new THREE.CylinderGeometry(1.45, 1.45, 0.1, 10), C('#6b3a1e')).translate(0, 3.08, -0.25),
    ...Array.from({ length: 11 }, (_, i) => { const a = (i / 11) * TAU + 0.6; return ball(i % 2 ? '#fff6f0' : '#ff5a86', 0.27, Math.cos(a) * 1.62, 3.12, Math.sin(a) * 1.62 - 0.25); }).filter((_, i) => i !== 1 && i !== 2),
    ...Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * TAU; return ball('#fff6f0', 0.3, Math.cos(a) * 2.35, 1.6, Math.sin(a) * 2.35); }).filter((_, i) => i < 2 || i > 4),
  ]), CAKE);

  // piped frosting round the chocolate, hiding where the coarse ground dips under it
  {
    const dab = (x, z, i) => low.push(ball(i % 2 ? '#fff4ee' : '#ffa9cb', 0.44, 0, 0, 0).rotateY(i).scale(1, 0.75, 1).translate(x, CHOC_Y + 0.14, z));
    const n = 36, dx = RIVER_B[0] - RIVER_A[0], dz = RIVER_B[1] - RIVER_A[1], len = Math.hypot(dx, dz);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, x = POND[0] + Math.cos(a) * (POND_R + 0.12), z = POND[1] + Math.sin(a) * (POND_R + 0.12);
      if (toSegment(x, z, RIVER_A, RIVER_B) > 1.4) dab(x, z, i);
    }
    for (const s of [-1, 1]) for (let i = 0; i < 9; i++) {
      const k = i / 8, x = RIVER_A[0] + dx * k - (dz / len) * 1.5 * s, z = RIVER_A[1] + dz * k + (dx / len) * 1.5 * s;
      if (Math.hypot(x - POND[0], z - POND[1]) > POND_R) dab(x, z, i);
    }
  }

  // wafer bridge over the stream
  {
    const mid = [lerp(RIVER_A[0], RIVER_B[0], 0.5), lerp(RIVER_A[1], RIVER_B[1], 0.5)], g = [];
    for (let i = 0; i < 9; i++) {
      const k = i / 8 - 0.5, y = 0.95 - k * k * 2.2;
      g.push(box(i % 2 ? '#e9b469' : '#d99a4c', 0.5, 0.14, 1.5, 0, 0, 0).rotateZ(-k * 1.0).translate(k * 4.2, y, 0));
      if (i % 2 === 0) for (const s of [-1, 1]) g.push(tube('#fff6f0', 0.07, 0.07, 0.6, k * 4.2, y + 0.35, s * 0.7), ball(SWEETS[i / 2], 0.16, k * 4.2, y + 0.72, s * 0.7));
    }
    const across = Math.atan2(RIVER_B[0] - RIVER_A[0], RIVER_B[1] - RIVER_A[1]);
    near.push(mergeGeometries(g).rotateY(across).translate(mid[0], 0.35, mid[1]));
  }

  // biscuit stepping stones from the door
  [[-5.9, -1.2], [-5.3, -2.5], [-4.2, -3.5], [-2.8, -4.0], [-1.5, -4.6]].forEach((p) => {
    put(low, mergeGeometries([prep(new THREE.CylinderGeometry(0.55, 0.6, 0.16, 9), jit(C('#d99a55'))),
      ...[0, 1, 2].map((i) => ball('#6b3a1e', 0.09, Math.cos(i * 2.1) * 0.28, 0.08, Math.sin(i * 2.1) * 0.28))]), V(...p), rand() * 6, 0.05);
  });

  const clear = (x, z, m = 0.6) => heightAt(x, z) > 0.6 && Math.abs(Math.hypot(x, z) - TRACK_R) > 1.2 + m
    && Math.hypot(x - HOUSE[0], z - HOUSE[1]) > 3.2 + m && Math.hypot(x - CAKE[0], z - CAKE[1]) > 2.6 + m;
  const scatter = (n, r0, r1, m, fn) => { for (let i = 0, tries = 0; i < n && tries < 900; tries++) { const a = rand() * TAU, r = Math.sqrt(lerp(r0 * r0, r1 * r1, rand())), x = Math.cos(a) * r, z = Math.sin(a) * r; if (clear(x, z, m)) { fn([x, z], i); i++; } } };
  // sprinkles (three-sided sticks), wrapped sweets, small gumdrops, frosting dollops
  scatter(190, 1, 25, -0.1, (p) => put(low, prep(new THREE.CylinderGeometry(0.065, 0.065, 0.5, 3, 1, true), C(pick(SWEETS))).rotateX(Math.PI / 2), p, rand() * TAU, 0.05));
  scatter(13, 3, 23, 0.4, (p) => put(near, wrapped(pick(SWEETS.slice(0, 6)), pick(['#ffffff', '#ffe08a', '#ffc2dc'])), p, rand() * TAU, 0.27));
  scatter(26, 4, 25, 0.2, (p) => put(near, gumdrop(pick(SWEETS.slice(0, 6)), 0.5 + rand() * 0.6, 0, 0, 0, 6), p, 0, -0.03));
  scatter(9, 16.5, 25, 0.6, (p) => put(near, mergeGeometries([[1.3, 0.35], [0.95, 0.95], [0.55, 1.5]].map(([s, y]) => prep(new THREE.IcosahedronGeometry(1, 1), jit(C('#fff2ee'))).scale(s, s * 0.5, s).translate(0, y, 0))
    .concat(ball('#e3213c', 0.24, 0, 2.05, 0))), p, rand() * 6));

  // Big sweets out on the hills: far enough that the orbiting camera never runs into them.
  const FAR_PAL = [['#ff4f8b', '#ffffff'], ['#41c9e2', '#ffffff'], ['#b06cf0', '#ffe66d'], ['#ff8a3c', '#fff3c4'], ['#8be04e', '#ffffff']];
  for (let i = 0; i < 15; i++) {
    const a = ((i + rand() * 0.6) / 15) * TAU, r = 50 + rand() * 42, p = [Math.cos(a) * r, Math.sin(a) * r], h = 8 + rand() * 6, R = 3 + rand() * 1.6;
    put(far, mergeGeometries([tube('#fff6f0', 0.32, 0.32, h, 0, h / 2, 0), swirl(R, FAR_PAL[i % 5], { arms: 6, rings: 4, twist: 2 }).translate(0, h, 0)]), p, Math.PI / 2 - a + Math.PI + (rand() - 0.5) * 0.7, -0.3);
    if (i % 2) continue;
    const b = a + 0.2, s = 48 + rand() * 30;
    put(far, caneGeom(7 + rand() * 3, { r: 0.6, hook: 1.7, step: 1.2, M: 8, twist: 1.0 }), [Math.cos(b) * s, Math.sin(b) * s], rand() * TAU, -0.4);
  }

  // ---------------------------------------------------------- tappable things
  const items = [];
  // aim: height above the object's origin to measure a near miss from; reach: how near, in pixels
  const item = (name, obj, act, aim = 0.6, reach = 34) => { const it = { name, obj, act, aim, reach }; obj.userData.item = it; items.push(it); return obj; };
  const place = (obj, p, yaw = FACE, y = 0) => { obj.position.set(p[0], heightAt(p[0], p[1]) + y, p[1]); obj.rotation.y = yaw; group.add(obj); return obj; };

  // --- lollipops, left to right = low to high notes
  const LOLLIES = [ // right, away, height, radius, colours, arms, twist
    [-10.7, -3.4, 3.5, 1.3, ['#ff4f8b', '#ffffff'], 6, 2.8], [-10.1, 4.4, 5.6, 1.6, ['#41c9e2', '#ffffff', '#2f7fe0', '#ffffff'], 8, 2.2],
    [-6.2, 8.2, 7.7, 1.9, ['#ff8a3c', '#fff3c4'], 6, 3.0], [-2.4, 3.6, 4.4, 1.5, ['#8be04e', '#ffffff'], 7, 2.4],
    [3.7, 3.0, 4.5, 1.6, ['#b06cf0', '#ffe66d'], 6, 2.8], [5.0, 8.8, 6.7, 1.8, ['#ff4f8b', '#ffd23f', '#41c9e2', '#ffffff'], 8, 2.6],
    [8.6, 8.3, 8.0, 1.8, ['#e3213c', '#ffffff'], 7, 1.2], [11.5, 0.4, 4.6, 1.5, ['#2fc6a4', '#fff0f6'], 6, 3.0]];
  const SCALE = [0, 2, 4, 5, 7, 9, 11, 12];
  const stick = (p, h) => put(near, tube('#fff6f0', 0.11, 0.13, h, 0, h / 2, 0), p, FACE, -0.1);
  const lollies = LOLLIES.map(([r, d, h, R, pal, arms, twist], i) => {
    const p = V(r, d);
    stick(p, h);
    const m = mesh(swirl(R, pal, { arms: pal.length > 2 ? 8 : arms * 2 - (arms * 2) % 4, per: 2, twist }), candyMat);
    place(m, p, 0, h);
    m.userData = { yaw: FACE + (rand() - 0.5) * 0.7, spin: 0, flip: 0, dir: i % 2 ? 1 : -1, note: SCALE[i], i };
    m.rotation.order = 'YXZ';
    return item('cd_lolly' + i, m, () => ring(m), 0, 40);
  });
  const BIG = V(0.7, 7.4), BIG_H = 8.3;
  put(near, tube('#fff6f0', 0.22, 0.26, BIG_H, 0, BIG_H / 2, 0), BIG, FACE, -0.1);
  const giant = place(mesh(swirl(3.0, ['#ff2f6e', '#ffffff', '#ff9ac0', '#ffffff'], { arms: 12, per: 2, rings: 9, twist: 3.4, depth: 0.2 }), candyMat), BIG, 0, BIG_H);
  giant.userData = { yaw: FACE, spin: 0, flip: 0, dir: -1 };
  giant.rotation.order = 'YXZ';
  item('cd_giant', giant, hero, 0, 50);

  // --- candy canes
  const canes = [[-9.7, 0.4, 4.6, 1], [-7.4, -8.5, 2.6, 1], [-1.1, 0.0, 3.3, 0], [1.5, 2.4, 5.6, 0], [10.7, -4.0, 4.1, 1]].map(([r, d, h, flip], i) => {
    const m = place(mesh(caneGeom(h), caneMat), V(r, d), FACE + (flip ? Math.PI : 0) + (rand() - 0.5) * 0.5, -0.15);
    m.userData = { note: [0, 4, 7, 12, 16][i] };
    return item('cd_cane' + i, m, () => ringCane(m, i), h * 0.7, 40);
  });

  // --- gumdrops
  const gums = [[-4.7, -9.8, 1.4, '#8be04e'], [0.2, -1.5, 1.4, '#ffb02e'], [8.0, -8.1, 1.6, '#b06cf0']].map(([r, d, s, col], i) => {
    const sugar = Array.from({ length: 12 }, () => { const a = rand() * TAU, y = 0.12 + rand() * 0.6, q = (0.63 - y * y * 0.36) * s; return ball('#ffffff', 0.06, Math.cos(a) * q, y * s, Math.sin(a) * q); });
    const m = place(mesh(mergeGeometries([gumdrop(col, s, 0, 0, 0, 10), ...sugar]), candyMat), V(r, d), 0, -0.05);
    return item('cd_gum' + i, m, () => squash('gum' + i, m), s * 0.5);
  });

  // --- chocolate: pond and stream surface, waterfall, marshmallows, fountain
  const POOL = [(POND[0] + RIVER_A[0]) / 2, (POND[1] + RIVER_A[1]) / 2];
  const pool = new THREE.Mesh(prep(new THREE.PlaneGeometry(13, 13, 17, 17).rotateX(-Math.PI / 2)), chocMat);
  pool.position.set(POOL[0], CHOC_Y, POOL[1]);
  pool.receiveShadow = true;
  group.add(pool);
  item('cd_pond', pool, fountain, 0, 0);

  const FALL_N = 12, fallTo = [Math.sin(FACE), Math.cos(FACE)];
  const fallPath = (s) => { // from the lip of the cake, over both tiers, into the stream
    const P = [[1.0, 3.2], [1.75, 3.14], [2.0, 1.9], [2.6, 1.66], [2.9, 0.4], [3.3, -0.4]];
    const f = clamp01(s) * (P.length - 1), i = Math.min(Math.floor(f), P.length - 2), k = f - i;
    return [lerp(P[i][0], P[i + 1][0], k), lerp(P[i][1], P[i + 1][1], k)];
  };
  const fall = new THREE.Mesh((() => {
    const pos = [], col = [], A = C('#8d4d28'), B = C('#b06a3c');
    for (let i = -2; i < FALL_N; i++) for (let j = 0; j < 4; j++) { const k = (i + j + 8) % 2 ? A : B; for (let v = 0; v < 6; v++) { pos.push(0, 0, 0); col.push(k.r, k.g, k.b); } }
    return fromTris(pos, col);
  })(), fallMat);
  fall.frustumCulled = false;
  fall.position.set(CAKE[0], heightAt(...CAKE), CAKE[1]);
  group.add(fall);
  item('cd_pond', fall, fountain, 2, 0);
  function pour(t) { // rows slide down two at a time, so the alternating colours loop without a jump
    const p = fall.geometry.attributes.position, phase = (t * 3.2) % 2;
    let n = 0;
    for (let i = -2; i < FALL_N; i++) {
      const [a0, y0] = fallPath((i + phase) / FALL_N), [a1, y1] = fallPath((i + 1 + phase) / FALL_N);
      for (let j = 0; j < 4; j++) {
        const u = (j / 4 - 0.5) * 1.7, w = ((j + 1) / 4 - 0.5) * 1.7, bow = 0.12;
        const at = (a, y, s) => { const o = a + bow * (1 - s * s); p.setXYZ(n++, fallTo[0] * o + fallTo[1] * s, y, fallTo[1] * o - fallTo[0] * s); };
        at(a0, y0, u); at(a1, y1, u); at(a1, y1, w); at(a0, y0, u); at(a1, y1, w); at(a0, y0, w);
      }
    }
    p.needsUpdate = true;
  }
  const mallows = mesh(mergeGeometries([[-1.9, 0.9, '#ffffff'], [1.6, 1.5, '#ffc2dc'], [2.0, -1.0, '#ffffff'], [-0.6, -2.1, '#ffc2dc']].map(([x, z, c], i) =>
    prep(new THREE.CylinderGeometry(0.3, 0.3, 0.36, 8), C(c)).rotateX(i * 0.7 + 0.3).translate(x, 0.1, z))), flatMat, false);
  mallows.position.set(POND[0], CHOC_Y, POND[1]);
  group.add(mallows);
  const jet = new THREE.Mesh(prep(new THREE.LatheGeometry([[2.0, 0], [1.65, 1.3], [1.3, 1.55], [0.5, 1.5], [0.45, 2.0], [1.35, 1.95], [1.05, 2.8], [0.8, 3.0], [0.35, 2.95], [0.3, 3.4], [0.85, 3.35], [0.6, 4.05], [0.3, 4.35], [0, 4.4]].map(([a, b]) => new THREE.Vector2(a, b)), 12)), new THREE.MeshLambertMaterial({ color: '#9a5830', flatShading: true, side: THREE.DoubleSide }));
  jet.position.set(POND[0], CHOC_Y - 0.1, POND[1]);
  jet.visible = false;
  group.add(jet);

  // --- gingerbread
  const DOUGH = '#c27a3e';
  function cookie({ icing = '#fff6f0', button = '#ff4f8b', arms = [2.2, -2.2] } = {}) { // about 1.7 tall, facing +z
    const g = [blob(DOUGH, 0.42, 0.4, 0.13, 0, 1.36, 0), blob(DOUGH, 0.38, 0.52, 0.13, 0, 0.72, 0)];
    for (const s of [-1, 1]) {
      g.push(blob(DOUGH, 0.17, 0.4, 0.12, 0, -0.28, 0).rotateZ(s * 0.28).translate(s * 0.16, 0.42, 0));
      g.push(box(icing, 0.24, 0.06, 0.04, s * 0.24, 0.1, 0.11), ball('#3a1e10', 0.055, s * 0.14, 1.44, 0.13));
    }
    arms.forEach((a, i) => { const s = i ? 1 : -1; if (a !== null) g.push(blob(DOUGH, 0.14, 0.36, 0.11, 0, 0.24, 0).rotateZ(a).translate(s * 0.26, 0.98, 0)); });
    for (const x of [-0.12, 0, 0.12]) g.push(box(icing, 0.13, 0.05, 0.04, 0, 0, 0).rotateZ(x * 3.4).translate(x, 1.2 + Math.abs(x) * 0.25, 0.12));
    g.push(ball(button, 0.075, 0, 0.9, 0.14), ball(button, 0.075, 0, 0.64, 0.14));
    return mergeGeometries(g);
  }
  const people = [[-3.5, -5.4, '#41c9e2'], [-0.9, -6.3, '#ff4f8b']].map(([r, d, button], i) => {
    const m = place(mesh(cookie({ button, arms: i ? [1.3, -2.4] : [2.4, -1.3] })), V(r, d), FACE + (i ? -0.25 : 0.25));
    m.userData = { y: m.position.y, yaw: m.rotation.y };
    return item('cd_ginger' + i, m, () => dance(m, i), 0.8, 40);
  });

  // house (front is +z)
  const house = place(new THREE.Group(), HOUSE, FACE + 0.22, -0.1);
  {
    const wall = '#b8703a', roof = '#8a4a26', g = [box(wall, 4.4, 2.7, 3.4, 0, 1.35, 0)];
    const tri = new THREE.Shape([[-2.2, 0], [2.2, 0], [0, 2.1]].map(([x, y]) => new THREE.Vector2(x, y)));
    g.push(prep(new THREE.ExtrudeGeometry(tri, { depth: 3.4, bevelEnabled: false }), C(wall)).translate(0, 2.7, -1.7));
    const slope = Math.atan2(2.1, 2.2), L = 3.5;
    for (const s of [-1, 1]) {
      const onRoof = (geo, along, up, z) => geo.rotateZ(-s * slope).translate(s * (Math.cos(slope) * along + Math.sin(slope) * up), 4.86 - Math.sin(slope) * along + Math.cos(slope) * up, z);
      g.push(onRoof(box(roof, L, 0.22, 4.3, 0, 0, 0), L / 2, 0.02, 0));
      for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) g.push(onRoof(gumdrop(SWEETS[(i * 2 + j + (s + 1)) % 6], 0.55, 0, 0, 0, 6), 0.75 + i * 1.05, 0.12, (j - 1.5) * 1.05));
      for (const z of [-2.17, 2.17]) g.push(onRoof(box('#fff6f0', L, 0.3, 0.12, 0, 0, 0), L / 2, 0.02, z));
      for (let i = 0; i < 7; i++) g.push(onRoof(ball('#fff6f0', 0.17, 0, 0, 0), 0.4 + i * 0.5, -0.12, 2.17));
      for (let i = 0; i < 8; i++) g.push(onRoof(ball('#fff6f0', 0.2, 0, 0, 0), L, -0.06, (i - 3.5) * 0.6));
      for (const z of [-1.72, 1.72]) g.push(banded(['#e3213c', '#fff6f0', '#e3213c', '#fff6f0', '#e3213c', '#fff6f0'], 0.16, 0.16, 2.6, 6, false).translate(s * 2.2, 1.3, z));
      g.push(box('#fff6f0', 1.0, 0.12, 0.12, s * 1.42, 1.06, 1.74), box('#fff6f0', 1.0, 0.12, 0.12, s * 1.42, 1.98, 1.74), box('#fff6f0', 0.1, 0.85, 0.12, s * 1.42, 1.5, 1.76), box('#fff6f0', 0.85, 0.09, 0.12, s * 1.42, 1.52, 1.76));
      g.push(box('#fff6f0', 0.12, 1.9, 0.14, s * 0.6, 0.98, 1.74), gumdrop(s > 0 ? '#ff4f8b' : '#8be04e', 0.6, s * 1.45, 0, 2.15));
    }
    g.push(box('#fff6f0', 1.32, 0.14, 0.14, 0, 1.98, 1.74), prep(new THREE.TorusGeometry(0.42, 0.09, 4, 10), C('#fff6f0')).translate(0, 3.45, 1.74));
    g.push(banded(['#e3213c', '#fff6f0', '#e3213c', '#fff6f0'], 0.34, 0.34, 1.7, 8, false).translate(1.25, 4.6, -0.8), prep(new THREE.CylinderGeometry(0.46, 0.42, 0.22, 8), C('#fff6f0')).translate(1.25, 5.5, -0.8));
    house.add(mesh(mergeGeometries(g), flatMat, true, true));
    const lit = [box('#fff', 0.92, 0.85, 0.06, -1.42, 1.52, 1.71), box('#fff', 0.92, 0.85, 0.06, 1.42, 1.52, 1.71), box('#fff', 1.08, 1.85, 0.06, 0, 0.98, 1.7),
      prep(new THREE.CircleGeometry(0.42, 10), C('#fff')).translate(0, 3.45, 1.73), box('#fff', 0.06, 0.9, 0.9, 2.21, 1.5, 0), box('#fff', 0.06, 0.9, 0.9, -2.21, 1.5, 0), box('#fff', 1.4, 0.9, 0.06, 0, 1.5, -1.71)];
    house.add(new THREE.Mesh(mergeGeometries(lit), paneMat));
  }
  const door = new THREE.Group();
  door.position.set(-0.53, 0.1, 1.78);
  door.add(mesh(mergeGeometries([box('#7a4022', 1.06, 1.78, 0.1, 0.53, 0.89, 0), box('#ff8fb8', 0.7, 0.5, 0.05, 0.53, 1.3, 0.05), box('#ff8fb8', 0.7, 0.6, 0.05, 0.53, 0.5, 0.05), ball('#ffd23f', 0.1, 0.92, 0.88, 0.1)]), flatMat, false));
  house.add(door);
  const waver = new THREE.Group();
  waver.add(mesh(cookie({ button: '#8be04e', arms: [2.4, null] }), flatMat, false));
  const wavingArm = mesh(blob(DOUGH, 0.14, 0.38, 0.11, 0, 0.3, 0), flatMat, false);
  wavingArm.position.set(0.28, 0.98, 0.02);
  waver.add(wavingArm);
  waver.visible = false;
  house.add(waver);
  item('cd_house', house, openHouse, 2);

  // --- jelly bear
  const bear = place(mesh(mergeGeometries([
    blob('#ff3b4e', 0.72, 0.85, 0.62, 0, 0.92, 0), blob('#ff4c5e', 0.58, 0.54, 0.52, 0, 2.0, 0.05), blob('#ff7d86', 0.42, 0.5, 0.2, 0, 0.95, 0.5),
    blob('#ff7d86', 0.25, 0.19, 0.2, 0, 1.88, 0.52), ball('#7a0f22', 0.08, 0, 1.96, 0.71), ball('#5a0a1a', 0.075, -0.22, 2.14, 0.5), ball('#5a0a1a', 0.075, 0.22, 2.14, 0.5),
    ...[-1, 1].flatMap((s) => [ball('#ff3b4e', 0.24, s * 0.42, 2.46, 0), blob('#ff3b4e', 0.24, 0.42, 0.24, s * 0.72, 1.2, 0.25), blob('#ff3b4e', 0.3, 0.27, 0.45, s * 0.42, 0.27, 0.42)]),
  ]), candyMat), V(-7.5, -5.2), FACE + 0.3);
  item('cd_bear', bear, jiggle, 1.2, 40);

  // --- cupcake with a cherry
  const cupcake = place(new THREE.Group(), V(0.8, -9.9), FACE);
  cupcake.add(mesh(mergeGeometries([
    banded(['#41c9e2', '#e6fbff'], 0.95, 0.68, 0.9, 14).translate(0, 0.45, 0),
    ...[[1.08, 1.08], [0.82, 1.5], [0.5, 1.88]].map(([s, y]) => prep(new THREE.IcosahedronGeometry(1, 1), C('#ffa3c8')).scale(s, 0.36, s).translate(0, y, 0)),
    ...Array.from({ length: 12 }, (_, i) => box(SWEETS[i % 7], 0.07, 0.07, 0.24, 0, 0, 0).rotateY(i * 2).translate(Math.cos(i * 2.4) * (i % 2 ? 0.95 : 0.7), i % 2 ? 1.3 : 1.7, Math.sin(i * 2.4) * (i % 2 ? 0.95 : 0.7))),
  ]), flatMat));
  const cherry = mesh(mergeGeometries([blob('#d3102f', 0.27, 0.26, 0.27, 0, 0, 0), tube('#5c8a2e', 0.025, 0.025, 0.4, 0.06, 0.38, 0).rotateZ(-0.2)]), flatMat);
  const CHERRY_Y = 2.35;
  cherry.position.y = CHERRY_Y;
  cupcake.add(cherry);
  item('cd_cupcake', cupcake, popCherry, 1.2, 40);

  // --- doughnut, standing on its edge
  const donut = place(new THREE.Group(), V(9.3, -5.9), FACE - 0.35, 1.12);
  const ringG = prep(new THREE.TorusGeometry(0.82, 0.42, 8, 16));
  paint(ringG, (c) => (c.z > 0.06 + 0.07 * Math.sin(Math.atan2(c.y, c.x) * 5) ? C('#ff8fc0') : C('#d9974f')));
  donut.add(mesh(mergeGeometries([ringG, ...Array.from({ length: 16 }, (_, i) => {
    const a = i * 2.4, q = 0.82 + ((i % 3) - 1) * 0.17;
    return box(SWEETS[(i % 6) + 1], 0.07, 0.2, 0.06, 0, 0, 0).rotateZ(i * 1.3).translate(Math.cos(a) * q, Math.sin(a) * q, i % 3 === 1 ? 0.43 : 0.4);
  })]), flatMat));
  const donutHome = donut.position.clone();
  item('cd_donut', donut, rollDonut, 0, 40);

  // --- ice-cream-cone trees outside the loop
  const cones = [[-15.6, 2.4, ['#ffb0d0', '#fff0c8', '#a9e8d0']], [15.4, 5.6, ['#a9e8d0', '#ffb0d0', '#8a4f2c']], [-14.0, 10.5, ['#fff0c8', '#c9a6f5', '#ffb0d0']]].map(([r, d, pal], i) => {
    const waffle = prep(new THREE.ConeGeometry(0.95, 2.8, 10, 4).rotateX(Math.PI)), tan = [C('#e0a558'), C('#c98a3e')];
    paint(waffle, (c, k) => tan[(Math.floor(k / 2) + Math.floor(c.y * 1.43 + 4)) % 2]);
    const m = place(mesh(mergeGeometries([waffle.translate(0, 1.3, 0), ...pal.map((c, k) => blob(c, 1.15 - k * 0.2, 0.95 - k * 0.14, 1.15 - k * 0.2, 0, 3.0 + k * 1.05, 0)), ball('#e3213c', 0.25, 0, 5.95, 0)]), flatMat), V(r, d), rand() * 6);
    return item('cd_cone', m, () => wobbleCone('cone' + i, m), 3, 40);
  });

  // --- the train
  const loco = mesh(mergeGeometries([
    box('#7a4526', 1.7, 0.2, 0.85, 0, 0.42, 0),
    banded(['#ff4f8b', '#fff6f0'], 0.36, 0.36, 1.05, 8).rotateZ(Math.PI / 2).translate(0.3, 0.86, 0), ball('#ffd23f', 0.3, 0.86, 0.86, 0),
    box('#41c9e2', 0.62, 1.05, 0.82, -0.52, 1.02, 0), box('#fff6f0', 0.8, 0.14, 1.0, -0.52, 1.6, 0), gumdrop('#ff8a3c', 0.42, -0.52, 1.65, 0),
    box('#fff3c4', 0.4, 0.36, 0.86, -0.5, 1.22, 0), tube('#8a4b28', 0.2, 0.12, 0.5, 0.52, 1.38, 0), gumdrop('#8be04e', 0.3, 0.08, 1.18, 0),
    ...[-0.5, 0.15, 0.65].flatMap((x) => [-1, 1].map((s) => prep(new THREE.CylinderGeometry(0.27, 0.27, 0.12, 8), C(x < 0 ? '#e9b469' : '#d99a4c')).rotateX(Math.PI / 2).translate(x, 0.27, s * 0.45))),
  ]), flatMat);
  const wagon = (col, load) => mesh(mergeGeometries([
    box('#7a4526', 1.45, 0.16, 0.8, 0, 0.42, 0), box(col, 1.35, 0.5, 0.86, 0, 0.74, 0), box('#fff6f0', 1.45, 0.1, 0.94, 0, 1.0, 0), box('#7a4526', 0.5, 0.08, 0.14, 0.9, 0.4, 0),
    ...load.map((c, i) => (i % 2 ? ball(c, 0.3, (i - 1.5) * 0.36, 1.16, i % 3 ? 0.14 : -0.14) : gumdrop(c, 0.5, (i - 1.5) * 0.36, 1.0, i % 3 ? -0.14 : 0.14, 6))),
    ...[-0.42, 0.42].flatMap((x) => [-1, 1].map((s) => prep(new THREE.CylinderGeometry(0.24, 0.24, 0.12, 8), C('#e9b469')).rotateX(Math.PI / 2).translate(x, 0.26, s * 0.43))),
  ]), flatMat);
  const cars = [loco, wagon('#b06cf0', ['#ffd23f', '#ff4f8b', '#8be04e', '#41c9e2']), wagon('#8be04e', ['#ff4f8b', '#ffffff', '#ff8a3c', '#b06cf0']), wagon('#ff8a3c', ['#41c9e2', '#ffd23f', '#ff4f8b', '#ffffff'])];
  cars.forEach((c) => { group.add(c); item('cd_train', c, toot, 0.8, 50); });
  const train = { a: 0.35, boost: 0 };

  // --- candyfloss clouds: two close enough to tap, the rest one far ring
  function floss(cols, s) {
    const g = [];
    for (let i = 0; i < 5; i++) { const q = 1.15 + rand() * 0.75; g.push(prep(new THREE.IcosahedronGeometry(q, 1), jit(C(pick(cols)), 0.03)).translate((i - 2) * 1.25, rand() * 0.7, (rand() - 0.5) * 1.4)); }
    return mergeGeometries(g).scale(s, s * 0.62, s);
  }
  const clouds = [[-12, 9, 11.8, ['#ffb6d6', '#ffc8e2'], 1.05], [12.5, 10, 12.6, ['#bfe3ff', '#d3c8ff'], 1.0]].map(([r, d, y, cols, s], i) => {
    const [x, z] = V(r, d), m = mesh(floss(cols, s), flossMat, false);
    m.position.set(x, y, z);
    m.rotation.y = FACE;
    m.userData = { x, y, z };
    group.add(m);
    return item('cd_cloud' + i, m, () => sprinkle(m, i), 0, 40);
  });
  const farClouds = mesh(mergeGeometries(Array.from({ length: 7 }, (_, i) => {
    const a = (i / 7) * TAU + rand() * 0.4, r = 130 + rand() * 50;
    return floss(i % 2 ? ['#ffc2dc', '#ffd6ea'] : ['#cfe8ff', '#e2d6ff'], 5).rotateY(Math.PI / 2 - a).translate(Math.cos(a) * r, 30 + rand() * 16, Math.sin(a) * r);
  })), flossMat, false);
  group.add(farClouds);

  // --- fairy lights on peppermint posts round the track, and along the eaves of the house
  {
    const bulbs = [[], []], wire = quadSink(), wireCol = C('#7a4526');
    let n = 0;
    const string = (a, b, sag, count) => {
      let prev = a;
      for (let i = 1; i <= count; i++) {
        const k = i / count, p = [lerp(a[0], b[0], k), lerp(a[1], b[1], k) - sag * 4 * k * (1 - k), lerp(a[2], b[2], k)];
        const lo = (q) => [q[0], q[1] - 0.05, q[2]];
        wire.quad(prev, p, lo(p), lo(prev), wireCol); wire.quad(prev, lo(prev), lo(p), p, wireCol);
        if (i < count) bulbs[n % 2].push(prep(new THREE.OctahedronGeometry(0.15, 0), C(SWEETS[n % 5])).translate(p[0], p[1] - 0.14, p[2]));
        n++; prev = p;
      }
    };
    const POSTS = 14, tops = [];
    for (let i = 0; i < POSTS; i++) {
      const a = ((i + 0.5) / POSTS) * TAU + FACE, x = Math.cos(a) * 15, z = Math.sin(a) * 15, y = heightAt(x, z);
      near.push(banded(['#e3213c', '#fff6f0', '#e3213c', '#fff6f0', '#e3213c'], 0.1, 0.13, 2.1, 6, false).translate(x, y + 1, z));
      bulbs[i % 2].push(prep(new THREE.IcosahedronGeometry(0.3, 1), C(i % 2 ? '#ffe08a' : '#ffb0d6')).translate(x, y + 2.25, z));
      tops.push([x, y + 2.0, z]);
    }
    tops.forEach((p, i) => string(p, tops[(i + 1) % POSTS], 0.55, 7));
    house.updateMatrixWorld();
    const onHouse = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(house.matrixWorld).toArray();
    for (const s of [-1, 1]) string(onHouse(0, 4.7, 2.36), onHouse(s * 2.45, 2.4, 2.36), 0, 9);
    low.push(wire.done());
    bulbs.forEach((b, i) => group.add(new THREE.Mesh(mergeGeometries(b), bulbMats[i])));
  }
  const nearMesh = mesh(mergeGeometries(near), flatMat, true, true);
  const farMesh = mesh(mergeGeometries(far), candyMat, false);
  const lowMesh = mesh(mergeGeometries(low), flatMat, false, true);
  group.add(nearMesh, lowMesh, farMesh);

  // --- sweets for the big show: one instanced draw, only while it runs
  const SHOWER = 36;
  const shower = new THREE.InstancedMesh(wrapped('#ffffff'), sweetMat, SHOWER);
  shower.frustumCulled = false;
  shower.visible = false;
  const drops = Array.from({ length: SHOWER }, (_, i) => { shower.setColorAt(i, C(SWEETS[i % 6])); return { live: false }; });
  group.add(shower);
  const dummy = new THREE.Object3D();

  // ---------------------------------------------------------- reactions
  const at = new THREE.Vector3();
  const where = (o) => o.getWorldPosition(at).clone();
  const sparkle = (p, n = 12, color = SWEETS, speed = 3) => parts.emit(n, p.x, p.y, p.z, { color, speed, sphere: true, size: 0.13, life: 0.9, g: 2, drag: 1.2 });
  const sugar = (x, y, z, n = 12, big = 1) => parts.emit(n, x, y, z, { color: ['#ffffff', '#fff0f6', '#ffd6e8'], speed: 1.5 * big, up: 2.6 * big, size: 0.12 * big, life: 0.7, g: 6 });
  const semis = (n) => Math.pow(2, n / 12);

  function ring(m, quiet) {
    const u = m.userData, key = 'lolly' + u.i;
    audio.play('cd_bell', m.position, quiet ? 0.6 : 1, semis(u.note)); // replays even mid-spin, so tunes can be played quickly
    if (sched.has(key)) return;
    sparkle(m.position, quiet ? 5 : 12, ['#ffffff', '#ffe08a', '#ffb0d6']);
    sched.play(key, 1.8, (k) => {
      const e = 1 - (1 - k) ** 3;
      u.flip = e * TAU * 2; u.spin = e * TAU;
      m.scale.setScalar(1 + 0.22 * Math.sin(k * Math.PI) * (1 - k));
    }, () => { u.flip = u.spin = 0; m.scale.setScalar(1); });
  }
  function ringCane(m, i, quiet) {
    audio.play('cd_cane', m.position, quiet ? 0.5 : 1, semis(m.userData.note));
    if (!sched.play('cane' + i, 1.7, (k) => {
      const w = Math.sin(k * TAU * 5) * 0.16 * (1 - k) ** 1.6;
      m.rotation.z = w; m.rotation.x = Math.cos(k * TAU * 4) * 0.05 * (1 - k) * smoothstep(0, 0.1, k);
    }, () => { m.rotation.x = m.rotation.z = 0; })) return;
    if (!quiet) { sugar(m.position.x, m.position.y + 0.3, m.position.z, 8); at.copy(m.position).y += 4; sparkle(at, 8, ['#e3213c', '#ffffff'], 2); }
  }
  function squash(key, m) {
    audio.play('cd_boing', m.position, 1, 1.25 - 0.2 * m.userData.item.aim);
    const y = m.position.y;
    if (!sched.play(key, 1.5, (k) => {
      const hop = Math.abs(Math.sin(clamp01((k - 0.15) / 0.75) * Math.PI * 3)) * 1.7 * (1 - k) ** 1.4;
      const s = k < 0.15 ? 1 - 0.45 * Math.sin((k / 0.15) * Math.PI) : 1 + (hop < 0.25 ? -0.3 : 0.18) * (1 - k);
      m.position.y = y + hop;
      m.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
    }, () => { m.position.y = y; m.scale.setScalar(1); })) return;
    sugar(m.position.x, y + 0.2, m.position.z, 14);
  }
  function dance(m, i) {
    const u = m.userData;
    if (!sched.play('ginger' + i, 3.4, (k) => {
      const b = k * 8, beat = Math.floor(b), f = b - beat, turn = beat >= 6 ? (b - 6) / 2 : 0;
      const ease = smoothstep(0, 0.06, k) * smoothstep(1, 0.94, k);
      m.position.y = u.y + Math.sin(f * Math.PI) * 0.45 * ease;
      m.rotation.z = (beat % 2 ? 1 : -1) * 0.28 * Math.sin(f * Math.PI) * ease;
      m.rotation.y = u.yaw + smoothstep(0, 1, turn) * TAU;
    }, () => { m.position.y = u.y; m.rotation.set(0, u.yaw, 0); })) return;
    audio.play('cd_dance', m.position, 1, i ? 1.12 : 1);
    sugar(m.position.x, u.y, m.position.z, 8);
  }
  function openHouse() {
    if (!sched.play('house', 4.6, (k, t) => {
      door.rotation.y = -1.9 * smoothstep(0, 0.12, k) * smoothstep(1, 0.9, k);
      const out = smoothstep(0.1, 0.26, k) * smoothstep(0.88, 0.74, k);
      waver.visible = out > 0.01;
      waver.scale.setScalar(Math.max(0.95 * smoothstep(0, 0.4, out), TINY));
      waver.position.set(0, 0.12 + Math.abs(Math.sin(t * 7)) * 0.1 * out, lerp(1.72, 2.75, out));
      wavingArm.rotation.z = -0.75 + Math.sin(t * 11) * 0.5;
    }, () => { door.rotation.y = 0; waver.visible = false; })) return;
    const p = where(house);
    audio.play('cd_door', p);
    p.y += 5.4;
    parts.emit(10, p.x, p.y, p.z, { color: ['#ffc2dc', '#ffffff', '#cfe8ff'], speed: 0.8, up: 2, size: 0.28, life: 1.8, g: -0.4, drag: 0.8, jitter: 0.6 });
  }
  function jiggle() {
    audio.play('cd_jelly', bear.position);
    if (!sched.play('bear', 1.9, (k, t) => {
      const w = (1 - k) ** 1.5 * smoothstep(0, 0.05, k);
      const s = 1 + Math.sin(t * 19) * 0.2 * w;
      bear.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
      bear.rotation.z = Math.sin(t * 13) * 0.13 * w;
    }, () => { bear.scale.setScalar(1); bear.rotation.z = 0; })) return;
    at.copy(bear.position).y += 1.4; sparkle(at, 10, ['#ff3b4e', '#ff9aa4'], 2.4);
  }
  function popCherry() {
    if (!sched.play('cupcake', 2.0, (k) => {
      const f = clamp01((k - 0.08) / 0.72);
      cherry.position.y = CHERRY_Y + Math.sin(f * Math.PI) * 5;
      cherry.rotation.x = f * TAU * 3;
      const s = k < 0.08 ? 1 - 0.25 * Math.sin((k / 0.08) * Math.PI) : 1 - 0.18 * Math.sin(clamp01((k - 0.8) / 0.2) * TAU) * (1 - k) * 5;
      cupcake.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
    }, () => { cherry.position.y = CHERRY_Y; cherry.rotation.x = 0; cupcake.scale.setScalar(1); })) return;
    audio.play('cd_pop', cupcake.position);
    at.copy(cupcake.position).y += 2.3; sparkle(at, 20);
  }
  function rollDonut() {
    if (!sched.play('donut', 2.6, (k) => {
      const go = Math.sin(k * TAU) * 1.3, yaw = donut.rotation.y; // out one way, back past home, and home
      donut.position.set(donutHome.x + Math.cos(yaw) * go, 0, donutHome.z - Math.sin(yaw) * go);
      donut.position.y = lerp(donutHome.y, heightAt(donut.position.x, donut.position.z) + 1.12, smoothstep(0, 0.1, k) * smoothstep(1, 0.9, k));
      donut.children[0].rotation.z = -go / 1.12;
    }, () => { donut.position.copy(donutHome); donut.children[0].rotation.z = 0; })) return;
    audio.play('cd_roll', donutHome);
    sugar(donutHome.x, donutHome.y - 0.9, donutHome.z, 10);
  }
  function wobbleCone(key, m) {
    audio.play('cd_boing', m.position, 0.9, 0.7);
    if (!sched.play(key, 1.6, (k) => {
      m.rotation.z = Math.sin(k * TAU * 3) * 0.14 * (1 - k);
      const s = 1 + Math.sin(k * TAU * 4) * 0.09 * (1 - k); m.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
    }, () => { m.rotation.z = 0; m.scale.setScalar(1); })) return;
    parts.emit(16, m.position.x, m.position.y + 4.6, m.position.z, { color: SWEETS, speed: 1.8, up: 3, size: 0.13, life: 1.4, g: 6, jitter: 1 });
  }
  function sprinkle(m, i) {
    if (!sched.play('cloud' + i, 3.4, (k) => {
      const s = 1 + 0.14 * hold(k, 0.15, 0.8); m.scale.set(s, 1 / s, s);
      if (k < 0.8 && Math.random() < 0.7) parts.emit(2, m.position.x, m.position.y - 0.8, m.position.z, { color: SWEETS, speed: 0.4, size: 0.16, life: 2.0, g: 5, jitter: 4.5, flat: true });
    }, () => m.scale.setScalar(1))) return;
    audio.play('cd_rain', m.position, 1, i ? 1.12 : 1);
  }
  function toot() {
    const p = where(loco);
    audio.play('cd_toot', p);
    parts.emit(12, p.x, p.y + 1.8, p.z, { color: ['#ffc2dc', '#ffffff'], speed: 0.8, up: 2.6, size: 0.3, life: 1.5, g: -0.4, drag: 0.8 });
    sched.play('train', 5, (k) => { train.boost = smoothstep(0, 0.12, k) * smoothstep(1, 0.6, k); }, () => { train.boost = 0; });
  }
  function fountain() {
    if (!sched.play('pond', 5.2, (k, t) => {
      const up = smoothstep(0.02, 0.2, k) * smoothstep(1, 0.8, k);
      jet.visible = up > 0.01;
      const w = 1 + Math.sin(t * 17) * 0.05;
      jet.scale.set(lerp(0.4, 1, up) * w, Math.max(up * (1 + Math.sin(t * 11) * 0.06), TINY), lerp(0.4, 1, up) * w);
      jet.rotation.y = t * 0.8;
      if (up > 0.5 && Math.random() < 0.6) parts.emit(2, jet.position.x, CHOC_Y + 4.4 * up, jet.position.z, { color: ['#7a4122', '#a5653a', '#ffe3c4', '#ff8fb8'], speed: 3, up: 3.2, size: 0.15, life: 1.3 });
    }, () => { jet.visible = false; jet.rotation.y = 0; jet.scale.setScalar(1); })) return;
    audio.play('cd_fount', jet.position);
    parts.emit(26, jet.position.x, CHOC_Y, jet.position.z, { color: ['#7a4122', '#a5653a', '#5a2f18'], speed: 3.2, up: 7, size: 0.2, life: 1.1 });
  }
  // HERO: the giant lollipop winds up, whirls, throws sweets all over and sets the whole grove ringing
  function hero() {
    let thrown = 0, rung = -1;
    if (!sched.play('giant', 7, (k) => {
      const u = giant.userData;
      u.spin = TAU * 9 * smoothstep(0, 1, k);
      u.flip = TAU * 2 * smoothstep(0.55, 0.95, k);
      giant.scale.setScalar(1 + 0.16 * smoothstep(0.1, 0.4, k) * smoothstep(1, 0.75, k) + 0.03 * Math.sin(k * 90) * Math.sin(k * Math.PI));
      const due = Math.floor(clamp01((k - 0.18) / 0.5) * SHOWER);
      for (; thrown < due; thrown++) {
        const a = Math.random() * TAU, v = 2.5 + Math.random() * 5.5;
        drops[thrown] = { live: true, age: 0, x: giant.position.x, y: giant.position.y + 0.5, z: giant.position.z, vx: Math.cos(a) * v, vy: 4 + Math.random() * 6, vz: Math.sin(a) * v, r: Math.random() * 6, s: 0.9 + Math.random() * 0.7 };
        if (thrown % 3 === 0) sparkle(giant.position, 3, SWEETS, 6);
      }
      const step = Math.floor((k - 0.22) / 0.06);
      if (step > rung && step < 13) { rung = step; if (step < 8) ring(lollies[step], true); else ringCane(canes[step - 8], step - 8, true); }
    }, () => { giant.userData.spin = giant.userData.flip = 0; giant.scale.setScalar(1); })) return;
    audio.play('cd_hero', giant.position);
    sparkle(giant.position, 20, SWEETS, 6);
  }
  function stepShower(dt) {
    let live = 0;
    drops.forEach((d, i) => {
      if (d.live) {
        d.age += dt; d.vy -= 9.5 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        const floor = heightAt(d.x, d.z) + 0.25;
        if (d.y < floor && d.vy < 0) {
          d.y = floor; d.vy *= -0.45; d.vx *= 0.6; d.vz *= 0.6;
          if (d.vy < 0.8) d.vy = d.vx = d.vz = 0;
        }
        d.r += Math.hypot(d.vx, d.vz) * dt * 1.6;
        if (d.age > 4.4) d.live = false; else live++;
      }
      dummy.position.set(d.x || 0, d.y || 0, d.z || 0);
      dummy.rotation.set(0, i, d.r || 0);
      dummy.scale.setScalar(d.live ? d.s * (1 - smoothstep(3.6, 4.4, d.age)) + TINY : TINY);
      dummy.updateMatrix();
      shower.setMatrixAt(i, dummy.matrix);
    });
    shower.visible = live > 0;
    shower.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------- tapping
  item('sun', sunDisc, cycleTime, 0, 40);
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), wp = new THREE.Vector3();
  const targets = [ground, nearMesh, lowMesh, ...items.map((i) => i.obj)];
  const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    ray.setFromCamera(ndc.set((px / w) * 2 - 1, 1 - (py / h) * 2), camera);
    const hit = ray.intersectObjects(targets, true).find((q) => shown(q.object));
    let it = null;
    for (let o = hit && hit.object; o && !it; o = o.parent) it = o.userData.item;
    // A near miss still counts. The moving train even wins over the big still things around it.
    if (!it || it.name === 'cd_pond') {
      let best = 1;
      for (const c of items) {
        if (!c.reach || !shown(c.obj)) continue;
        c.obj.getWorldPosition(wp); wp.y += c.aim;
        if (hit && c.name !== 'sun' && hit.distance < wp.distanceTo(camera.position) - 3) continue;
        if (hit && c.name === 'sun') continue;
        wp.project(camera);
        const d = Math.hypot(((wp.x + 1) / 2) * w - px, ((1 - wp.y) / 2) * h - py) / c.reach;
        if (wp.z < 1 && d < best) { best = d; it = c; }
      }
    }
    if (it) { it.act(); return it.name; }
    if (!hit) return '';
    const { x, y, z } = hit.point; // ground, or the still scenery standing on it
    sugar(x, y + 0.1, z, 14);
    audio.play('cd_puff', hit.point, 0.8);
    return 'cd_ground';
  }

  // ---------------------------------------------------------- frame
  let bulb = 1;
  let smoke = 0, glint = 0;
  const poolBase = pool.geometry.attributes.position.array.slice();
  function update(dt, t) {
    sched.update(dt);
    for (const m of lollies) { const u = m.userData; m.rotation.set(0, u.yaw + u.flip + Math.sin(t * 0.7 + u.i) * 0.07, u.dir * (t * 0.22 + u.spin)); }
    { const u = giant.userData; giant.rotation.set(0, u.yaw + u.flip, u.dir * (t * 0.16 + u.spin)); }

    const p = pool.geometry.attributes.position, stir = sched.has('pond') ? 3 : 1;
    for (let i = 0; i < p.count; i++) { const x = poolBase[i * 3], z = poolBase[i * 3 + 2]; p.setY(i, 0.04 * stir * Math.sin(x * 1.1 + t * 1.2 * stir) * Math.cos(z * 0.9 - t * 0.9 * stir)); }
    p.needsUpdate = true;
    pour(t);
    mallows.position.y = CHOC_Y + Math.sin(t * 1.4) * 0.05 * stir;
    mallows.rotation.y = t * 0.06;

    train.a = (train.a + dt * (0.1 + train.boost * 0.34)) % TAU;
    cars.forEach((c, i) => {
      const a = train.a - i * 0.138 - (i ? 0.012 : 0);
      c.position.set(Math.cos(a) * TRACK_R, TRACK_Y + 0.13 + Math.abs(Math.sin(t * 9 + i)) * 0.03, Math.sin(a) * TRACK_R);
      c.rotation.y = -a - Math.PI / 2;
    });
    if ((smoke -= dt) <= 0) { // candyfloss puffs
      smoke = train.boost > 0.3 ? 0.12 : 0.5;
      const a = train.a + 0.04;
      parts.emit(1, Math.cos(a) * TRACK_R, TRACK_Y + 1.9, Math.sin(a) * TRACK_R, { color: ['#ffc2dc', '#ffffff', '#ffdcec'], speed: 0.2, up: 1.1, size: 0.2, life: 1.8, g: -0.2, drag: 0.6 });
    }
    clouds.forEach((c, i) => { const u = c.userData; c.position.set(u.x + Math.sin(t * 0.09 + i * 2) * 1.2, u.y + Math.sin(t * 0.5 + i) * 0.2, u.z - Math.sin(t * 0.09 + i * 2) * 1.2); });
    farClouds.rotation.y = t * 0.004;
    bulbMats.forEach((m, i) => m.color.setScalar(bulb * (0.82 + 0.18 * Math.sin(t * 2.2 + i * Math.PI))));
    if (bulb > 1.4 && (glint -= dt) <= 0) { // sugar sparkles drifting at night
      glint = 0.22;
      const a = Math.random() * TAU, r = 3 + Math.random() * 13;
      parts.emit(1, Math.cos(a) * r, 1 + Math.random() * 4, Math.sin(a) * r, { color: ['#ffd6f0', '#fff3c4', '#c8f4ff'], speed: 0.3, up: 0.3, size: 0.07, life: 2.6, g: 0, drag: 0.3 });
    }
    if (shower.visible || sched.has('giant')) stepShower(dt);
    parts.step(dt);
  }
  update(0, 0);

  return {
    group, presets: PRESETS,
    camera: { pos: [18.6, 9.6, 18.6], target: [0, 3.1, 0], minDistance: 11, maxDistance: 40, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 55, far: 340, color: 'horizon' },
    joins: ['cd_giant', 'cd_pond', 'cd_house', 'cd_train', 'cd_bear', 'cd_ginger0', 'cd_ginger1', 'cd_cupcake', 'cd_donut', 'cd_cone',
      'cd_cloud0', 'cd_cloud1', 'cd_gum0', 'cd_gum1', 'cd_gum2', ...canes.map((_, i) => 'cd_cane' + i), ...lollies.map((_, i) => 'cd_lolly' + i), 'cd_ground', 'sun'],
    sounds: SOUNDS, loopNames: ['cd_music'],
    onLighting(cur) {
      chocMat.color.copy(cur.colors.choc);
      paneMat.color.copy(cur.colors.pane);
      const n = cur.nums;
      candyMat.color.setRGB(n.candyR, n.candyG, n.candyB);
      caneMat.color.setRGB(lerp(1, n.candyR, 0.6), lerp(1, n.candyG, 0.6), lerp(1, n.candyB, 0.6));
      flossMat.color.setScalar(n.floss);
      bulb = cur.nums.bulb;
    },
    onTime() { audio.setBeds(['cd_music']); },
    debug: { items, sched, train },
    busy: () => sched.busy(),
    tap, update,
    dispose() { shower.dispose(); parts.dispose(); disposeObject(group); },
  };
}

// ------------------------------------------------------------------ sounds
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const comb = (s, at, n, vol = 0.5, dur = 1.1) => { // one tine of a music box
  s.tone({ at, dur, f: hz(n), vol, attack: 0.002 });
  s.tone({ at, dur: dur * 0.45, f: hz(n) * 3.01, vol: vol * 0.22, attack: 0.001 });
  s.tone({ at, dur: 0.06, f: hz(n) * 6.3, vol: vol * 0.14, attack: 0.001 });
};
const SOUNDS = {
  cd_bell: [1.7, 0.5, 0, (s) => { comb(s, 0, 72, 0.9, 1.6); s.tone({ dur: 0.9, f: hz(84), vol: 0.35, attack: 0.002 }); }],
  cd_cane: [1.5, 0.42, 0, (s) => [[1, 1], [2.76, 0.5], [5.4, 0.25]].forEach(([m, v]) => s.tone({ dur: 1.4 / Math.sqrt(m), f: hz(76) * m, vol: v, attack: 0.001 }))],
  cd_boing: [0.7, 0.55, 0.05, (s) => s.tone({ dur: 0.65, type: 'triangle', f: [[0, 150], [0.09, 420], [0.2, 210], [0.34, 330], [0.62, 180]], vib: [15, 22], vol: 0.9 })],
  cd_puff: [0.35, 0.4, 0.15, (s) => { s.noise({ dur: 0.3, type: 'highpass', f: 3000, vol: 0.5, attack: 0.02 }); s.tone({ dur: 0.12, f: [[0, 420], [0.1, 700]], vol: 0.25 }); }],
  cd_pop: [1.6, 0.6, 0.04, (s) => {
    s.tone({ dur: 0.1, f: [[0, 240], [0.07, 950]], vol: 1, attack: 0.002 }); s.noise({ dur: 0.05, f: 1500, vol: 0.6, attack: 0.001 });
    s.tone({ at: 0.12, dur: 1.1, f: [[0, 700], [0.5, 1700], [1.08, 640]], env: [[0.1, 0.3], [0.95, 0.25], [1.1, 0]] });
    s.tone({ at: 1.42, dur: 0.12, f: [[0, 520], [0.1, 260]], vol: 0.8 });
  }],
  cd_jelly: [1.3, 0.55, 0.08, (s) => { for (let i = 0; i < 7; i++) s.tone({ at: i * 0.16, dur: 0.15, f: [[0, 190 + i * 14], [0.07, 330 + i * 10], [0.14, 200]], low: 900, type: 'triangle', vol: 0.9 * (1 - i / 8) }); }],
  cd_door: [3.0, 0.55, 0, (s) => {
    s.tone({ dur: 0.45, type: 'sawtooth', f: [[0, 260], [0.2, 340], [0.44, 300]], low: 1200, vib: [23, 30], vol: 0.3, attack: 0.05 });
    [79, 83, 86, 91].forEach((n, i) => comb(s, 0.45 + i * 0.12, n, 0.45, 0.8));
    [[1.15, 520, 760], [1.45, 640, 480]].forEach(([at, a, b]) => s.tone({ at, dur: 0.24, type: 'triangle', f: [[0, a], [0.12, b], [0.23, a]], vib: [8, 14], vol: 0.6, attack: 0.03 }));
  }],
  cd_dance: [3.5, 0.5, 0, (s) => {
    [72, 76, 79, 76, 77, 81, 79, null, 74, 77, 76, 72, 74, 71, 72, 84].forEach((n, i) => { if (n) s.tone({ at: i * 0.2125, dur: 0.24, type: 'triangle', f: hz(n), vol: 0.55 }); });
    for (let i = 0; i < 8; i++) { s.tone({ at: i * 0.425, dur: 0.12, f: [[0, 190], [0.1, 90]], vol: 0.6 }); s.noise({ at: i * 0.425 + 0.2125, dur: 0.05, f: 2600, q: 2, vol: 0.45 }); }
  }],
  cd_roll: [2.5, 0.45, 0.04, (s) => { s.noise({ dur: 2.4, type: 'lowpass', f: 380, vol: 0.7, env: [[0.3, 1], [1.2, 0.7], [1.9, 0.9], [2.4, 0]], flutter: [7, 0.5] }); s.tone({ dur: 2.3, f: [[0, 260], [0.6, 520], [1.2, 300], [1.8, 560], [2.3, 260]], env: [[0.2, 0.25], [2, 0.2], [2.3, 0]] }); }],
  cd_toot: [1.5, 0.55, 0, (s) => [[0, 0.22], [0.32, 0.8]].forEach(([at, d]) => [523, 659, 784].forEach((f) => { s.tone({ at, dur: d, type: 'triangle', f, vib: [6, 4], vol: 0.45, env: [[0.03, 1], [d * 0.8, 0.8], [d, 0]] }); s.noise({ at, dur: d, f: f * 2, q: 6, vol: 0.12 }); }))],
  cd_rain: [3.2, 0.4, 0, (s) => { for (let i = 0; i < 34; i++) { const r = Math.random(); s.tone({ at: r * 2.7, dur: 0.22, f: hz([84, 86, 88, 91, 93, 96, 98][i % 7]), vol: 0.32, attack: 0.001 }); } s.noise({ dur: 3, type: 'highpass', f: 5000, vol: 0.12, env: [[0.4, 1], [2.4, 0.7], [3, 0]] }); }],
  cd_fount: [5.2, 0.7, 0, (s) => {
    s.tone({ dur: 0.9, f: [[0, 50], [0.8, 130]], vib: [11, 9], vol: 0.8 });
    s.noise({ at: 0.15, dur: 4.7, type: 'lowpass', f: [[0, 300], [0.7, 1300], [3.8, 1000], [4.6, 250]], vol: 0.7, env: [[0.5, 1], [3.6, 0.7], [4.7, 0]], flutter: [8, 0.18] });
    for (let i = 0; i < 26; i++) { const f = 160 + Math.random() * 320; s.tone({ at: 0.2 + Math.random() * 4.5, dur: 0.12, f: [[0, f], [0.1, f * 1.9]], vol: 0.35 }); }
    [60, 64, 67, 72, 76].forEach((n, i) => comb(s, 0.7 + i * 0.13, n, 0.35, 0.9));
  }],
  cd_hero: [7, 0.6, 0, (s) => {
    s.tone({ dur: 2.0, type: 'triangle', f: [[0, 130], [1.9, 780]], vib: [9, 14], vol: 0.35, env: [[0.3, 0.6], [1.7, 1], [2, 0]] });
    s.noise({ dur: 6.4, f: [[0, 300], [2, 1700], [4.5, 1200], [6.3, 300]], q: 1.2, vol: 0.35, env: [[1.4, 0.8], [3.6, 1], [6.4, 0]], flutter: [9, 0.45] });
    [60, 64, 67, 72, 76, 79, 84, 83, 79, 76, 77, 81, 84, 88, 86, 83, 84].forEach((n, i) => { comb(s, 1.5 + i * 0.25, n, 0.5, 0.8); if (i % 4 === 0) [n - 12, n - 5].forEach((q) => s.tone({ at: 1.5 + i * 0.25, dur: 0.8, type: 'triangle', f: hz(q), vol: 0.25 })); });
  }],
  // Background: a slow music-box waltz. It rests for the first second, where the end is blended in.
  cd_music: [22.6, 0.12, 0, (s) => {
    const T = 0.3, tune = [ // 72 steps of 0.3 s = the 21.6 s loop
      79, null, 76, 77, 74, null, 76, null, 72, null, null, null, 81, null, 77, 79, 76, null, 74, null, null, 71, 74, null,
      79, null, 84, 83, 81, null, 77, null, 81, null, null, null, 76, null, 79, 77, 74, null, 72, null, null, null, null, null,
      76, 77, 79, 84, null, 81, 79, null, 76, 74, null, null, 77, null, 74, 71, null, 74, 72, null, null];
    const roots = [48, 53, 48, 55, 53, 50, 48, 55, 48, 53, 55];
    tune.forEach((n, i) => { if (n) comb(s, 1 + i * T, n, 0.6, 1.3); });
    roots.forEach((n, i) => [[0, n + 12, 0.32], [2, n + 19, 0.2], [4, n + 24, 0.2]].forEach(([k, m, v]) => { const at = 1 + (i * 6 + k) * T; if (at < 21) comb(s, at, m, v, 1.4); }));
  }],
};
