// Dragon Castle: Castle Slowmoor stands on a crag in a moat, with a village, a market and a jousting ground
// at its foot. Clementine, a marmalade dragon with the wings of a moth, circles it, lands on her tower, toasts
// the cook's marshmallows, sneezes and naps; at night she lights the beacons. Her youngster Pip practises
// flying from a pile of hay bales. The royal badge is a golden snail, after Burble, who lives in the moat.
// Tapping the trumpeters starts the royal tournament.
//
// Kept cheap for the panel's GPU: everything that stands still is one mesh. Everything that moves is a small
// skeleton of plain Object3Ds (`rig`, never rendered). Small parts are welded into four meshes whose corners are
// worked out here when they move (see WELDED); big ones are InstancedMeshes, a draw call a copy on the TSW-1060. A node may carry a stretch, `userData.s`, for its own part only. Creatures and people face
// +z of their own node. World: +x right, +z towards the home camera.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, paint, jitter, mergeGeometries, makeScheduler, disposeObject, pop, TAU, TINY,
} from '../kit.js';

// Extra keys: water, sheen (its glow), cloud, cloudGlow, winC (window panes), torch (size of flames), pool (light
// they throw), mist (added to everything, moonlight), fxC (tint of dust and feathers), sleep (0..1).
const PRESETS = {
  day: {
    top: '#2b7fd6', horizon: '#cfe8ee', el: 48, az: 52, sun: '#fff0cf', sunI: 2.5, disc: '#fff7d6',
    hemiSky: '#e4eefc', hemiGround: '#a9b07c', hemiI: 1.3, stars: 0, glow: 0.3,
    water: '#3b9fc4', sheen: '#0a2c3a', cloud: '#ffffff', cloudGlow: '#4a5560', winC: '#54506e', torch: 0, pool: 0, mist: '#000000', fxC: '#ffffff', sleep: 0,
  },
  sunset: {
    top: '#4a3a96', horizon: '#ffa56a', el: 25, discEl: 8, az: -64, sun: '#ffae6a', sunI: 2.5, disc: '#ffe6a0',
    hemiSky: '#ffc8bc', hemiGround: '#a4687a', hemiI: 1.8, stars: 0.12, glow: 0.8,
    water: '#a47fae', sheen: '#40203a', cloud: '#e8788a', cloudGlow: '#7c3450', winC: '#ffc05c', torch: 0.8, pool: 0.45, mist: '#10040c', fxC: '#ffd2b0', sleep: 0,
  },
  night: {
    top: '#050828', horizon: '#2c3a72', el: 46, discEl: 13, az: -60, sun: '#a9bfff', sunI: 1.15, disc: '#f3f2e2',
    hemiSky: '#6c84d8', hemiGround: '#3c4668', hemiI: 1.75, stars: 1, glow: 0.18,
    water: '#2a4f96', sheen: '#081c44', cloud: '#38457e', cloudGlow: '#0a1230', winC: '#ffcf6a', torch: 1, pool: 1, mist: '#080c22', fxC: '#a8b4dc', sleep: 1,
  },
};

// ---- where everything is
const K = { x: 1, z: -6, rx: 8.4, rz: 6.8 };   // the crag; distances from it are in units of its size (see crag())
const WATER_Y = -0.42, TOP_Y = 3.2;            // the moat, and the castle yard
const KEEP = { x: 0.4, z: -7.2, r: 2.5 };
const PERCH = { x: 8.3, y: 9.85, z: -2.9, ry: -0.92 }; // Clementine's tower
const COOK = { x: 5.0, y: 6.6, z: -0.6 };
const WIZ = { x: -13.4, z: -8.6 };
const TOWERS = [[-5.6, -2.6, 1.25, 8.2], [-5.0, -9.7, 1.4, 9.0], [1.4, -12.1, 1.2, 7.6], [7.0, -9.5, 1.3, 8.6]]; // roofed corner towers
const LIST = { x0: -6.5, x1: 10.5, z: 9.2, w: 1.25 };  // the jousting lane: a long loop round a rail
const CATA = { x: 16.0, z: 5.4 }, ANVIL = { x: -4.3, z: 12.7 }, JEST = { x: 0.8, z: 12.8 }, HAY = { x: 6.7, z: 13.2 }, BALES = { x: 10.6, z: 13.4 };
const FORGE = { x: -9.2, z: 4.6, ry: 0.35 }, WELL = { x: -8.2, z: 12.0 }, STALLS = [[-13.6, 7.6, 0.35], [-12.2, 11.4, 0.25]];
const TARGET = { x: 18.0, z: -7.4 }, RANGE = { x: 17.2, z: 0.0 };
const HOUSES = [[-14.6, 2.4, 0.5, 3.0, 2.5, 1.9], [-18.6, 5.6, 0.8, 2.8, 2.4, 1.8], [-18.0, -2.2, 0.7, 3.2, 2.6, 2.0], [-21.6, 1.8, 1.0, 2.8, 2.4, 1.8], [-14.9, -15.2, 2.6, 3.0, 2.5, 1.8], [18.6, -14.6, -2.4, 3.2, 2.6, 1.9]];
const BEACONS = [[11.8, 0.6], [-9.6, -0.9], [-9.9, -14.2], [12.2, -13.4]];
const TENTS = [[-9.9, 8.6, '#d8356b'], [13.9, 9.3, '#2f9aa0']];

const STONE = '#ddd0cf', STONE2 = '#c6b8c0', PALE = '#f4ebe0', SLATE = '#2f8791', WOOD = '#8a5f3e', WOOD2 = '#6b4730', PLASTER = '#f6e8cc', GOLD = '#ffc53a', ROSE = '#d8356b', TEAL = '#2f9aa0', STRAW = '#e3b750', IRON = '#4a4a58';
const PARTY = ['#ff4f7d', '#ffd23c', '#4fe0a0', '#4fb4ff', '#c98bff', '#ff9a3c', '#ffffff'];

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const mod = (a, n) => ((a % n) + n) % n;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const bump = (k, a, b) => smoothstep(0, a, k) * smoothstep(1, b, k); // up by a, down from b
const crag = (x, z) => Math.hypot((x - K.x) / K.rx, (z - K.z) / K.rz);

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(4177);
  const jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const m4 = new THREE.Matrix4(), wp = V(), wq = V(), wr = V(), pc = new THREE.Color();

  // ---------------------------------------------------------- materials (our own, so nothing is shared with other scenes)
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...o });
  const groundMat = lam(), stoneMat = lam(), farMat = lam(), instMat = lam({ side: THREE.DoubleSide }), clothMat = lam({ side: THREE.DoubleSide }), weldMat = lam({ side: THREE.DoubleSide }), cloudMat = lam({ fog: false });
  const waterMat = new THREE.MeshLambertMaterial({ color: '#3b9fc4', flatShading: true });
  const winMat = new THREE.MeshBasicMaterial({ vertexColors: true }), flameMat = new THREE.MeshBasicMaterial({ vertexColors: true }), eyeMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const poolMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // ---------------------------------------------------------- modelling helpers
  function raw(pos, colour) { // a mesh from loose triangles
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return colour ? paint(g, colour) : g;
  }
  const ball = (color, sx, sy, sz, x, y, z, d = 0) => prep(new THREE.IcosahedronGeometry(1, d), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const gem = (color, sx, sy, sz, x, y, z) => prep(new THREE.OctahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const slab = (color, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => prep(new THREE.BoxGeometry(w, h, d), C(color)).rotateX(rx).rotateZ(rz).rotateY(ry).translate(x, y, z);
  const disc = (color, r, n, x, y, z) => prep(new THREE.CircleGeometry(r, n), C(color)).translate(x, y, z); // faces +z
  const both = (fn) => [fn(-1), fn(1)].flat();
  function rod(color, r0, r1, a, b, sides = 5, open = true) { // tapered stick from a (radius r0) to b (radius r1)
    const p = V(...a), q = V(...b).sub(p), len = q.length();
    return prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), C(color)).translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, q.normalize())).translate(...a);
  }
  const spike = (color, r, a, b, sides = 4) => rod(color, r, 0.012, a, b, sides);
  // Skin over oval rings [z, y, halfWidth, halfHeight]; color is a hex or fn(ring, side, upness -1..1)
  function loft(pts, sides, color, amt = 0.04) {
    const n = pts.length, ring = [], pos = [], cols = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)], [z, y, w, h] = pts[i];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, tz = (b[0] - a[0]) / len, ty = (b[1] - a[1]) / len;
      ring.push(Array.from({ length: sides }, (_, j) => { const an = ((j + 0.5) / sides) * TAU, q = Math.sin(an) * h; return [Math.cos(an) * w, y + tz * q, z - ty * q]; }));
    }
    const at = (i, j, u) => C(typeof color === 'function' ? color(i, j, u) : color);
    const tri = (a, b, c, col) => { pos.push(...a, ...b, ...c); cols.push(col); };
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides, a = ring[i][j], b = ring[i][k], c = ring[i + 1][j], d = ring[i + 1][k], col = jit(at(i, j, Math.sin(((j + 1) / sides) * TAU)), amt);
      tri(a, b, c, col); tri(b, d, c, col);
    }
    for (const [i, flip] of [[0, true], [n - 1, false]]) {
      const c = [0, pts[i][1], pts[i][0]], col = at(Math.min(i, n - 2), 0, 0);
      for (let j = 0; j < sides; j++) { const a = ring[i][j], b = ring[i][(j + 1) % sides]; if (flip) tri(c, b, a, col); else tri(c, a, b, col); }
    }
    return raw(pos, (c, i) => cols[i]);
  }
  function lean(list, floor = false) { // merge, and drop the triangles without any area that three's cones and cylinders come with
    const g = Array.isArray(list) ? mergeGeometries(list) : list, p = g.attributes.position.array, keep = [];
    for (let i = 0; i < p.length; i += 9) {
      const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2], bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
      if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) > 1e-7 && !(floor && g.attributes.normal.array[i + 1] < -0.98 && !(p[i + 1] > 7 && p[i + 1] < 11.6))) keep.push(i); // floor: undersides nobody can see
    }
    const out = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'color']) { const from = g.attributes[n].array, to = new Float32Array(keep.length * 9); keep.forEach((i, k) => { for (let q = 0; q < 9; q++) to[k * 9 + q] = from[i + q]; }); out.setAttribute(n, new THREE.BufferAttribute(to, 3)); }
    return out;
  }
  // A heap of parts that share a placement: at() moves the origin for everything added after it.
  function heap() {
    const list = [], h = { list, m: null };
    h.at = (x = 0, y = 0, z = 0, ry = 0, rz = 0) => { h.m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, ry, rz, 'YXZ')).setPosition(x, y, z); return h; };
    h.home = () => { h.m = null; return h; };
    h.add = (...g) => { for (const q of g.flat()) { if (h.m) q.applyMatrix4(h.m); list.push(q); } return h; };
    h.quads = (qs, color, amt = 0.05) => { // [[a, b, c, d], ...] counter-clockwise, one shade each
      const pos = [], cols = [];
      for (const [a, b, c, d] of qs) { pos.push(...a, ...b, ...c, ...a, ...c, ...d); const k = jit(typeof color === 'function' ? color(a) : color, amt); cols.push(k, k); }
      return h.add(raw(pos, (c, i) => cols[i]));
    };
    // a round wall of blocks, each a slightly different shade
    h.drum = (color, x, z, r0, r1, y0, y1, sides, rows, amt = 0.06) => {
      const qs = [], P = (j, i) => { const a = (j / sides) * TAU, k = i / rows, r = lerp(r0, r1, k); return [x + Math.cos(a) * r, lerp(y0, y1, k), z + Math.sin(a) * r]; };
      for (let i = 0; i < rows; i++) for (let j = 0; j < sides; j++) qs.push([P(j, i), P(j, i + 1), P(j + 1, i + 1), P(j + 1, i)]);
      return h.quads(qs, color, amt);
    };
    h.lid = (color, x, z, r, y, sides) => h.add(prep(new THREE.CircleGeometry(r, sides), C(color)).rotateX(-Math.PI / 2).translate(x, y, z));
    h.face = (color, ax, az, bx, bz, y0, y1, nx, ny, amt = 0.06) => { // flat wall of blocks; seen from the side where b is on the left of a
      const qs = [], P = (i, j) => [lerp(ax, bx, i / nx), lerp(y0, y1, j / ny), lerp(az, bz, i / nx)];
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) qs.push([P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)]);
      return h.quads(qs, color, amt);
    };
    return h;
  }
  const mk = (geo, mat, cast = true, receive = false) => { const o = new THREE.Mesh(geo, mat); o.castShadow = cast; o.receiveShadow = receive; group.add(o); return o; };

  // ---------------------------------------------------------- the ground: crag, moat, meadow, fields
  function heightAt(x, z) {
    const q = crag(x, z), d = Math.hypot(x, z);
    if (q < 1.45) return q < 1.02 ? TOP_Y - (TOP_Y + 1.1) * smoothstep(0.84, 1.02, q) : lerp(-1.1, 0, smoothstep(1.28, 1.44, q));
    return d > 20 ? (vnoise(x * 0.07 + 3, z * 0.07 + 8) - 0.3) * 5 * smoothstep(23, 50, d) * (1 - smoothstep(120, 260, d)) : 0;
  }
  const seg2 = (x, z, ax, az, bx, bz) => { const dx = bx - ax, dz = bz - az, k = clamp01(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)); return Math.hypot(x - ax - dx * k, z - az - dz * k); };
  const ROADS = [[1, 3.5, 1, 6.2], [1, 5.6, -11, 6.2], [-11, 6.2, -16.4, 4.6], [-11, 6.2, -10.6, 13.5], [1, 5.6, 14.6, 6.0], [-16.4, 4.6, -27, 9], [14.6, 6, 30, 11]];
  const road = (x, z) => { let d = 9; for (const r of ROADS) d = Math.min(d, seg2(x, z, ...r)); return d; };
  {
    const N = 46, QS = [0, 0.5, 0.84, 0.9, 0.96, 1.02, 1.28, 1.44, 1.53, 1.63, 1.74, 1.85, 1.97, 2.1, 2.24, 2.39, 2.56, 2.76, 3.02, 3.4, 4, 5, 6.5, 9, 14, 22, 36, 62];
    const pos = [], P = (i, j) => { const a = ((j + (i % 2) * 0.5) / N) * TAU, w = i > 2 && i < 6 ? 1 + 0.05 * Math.sin(a * 7) + 0.03 * Math.sin(a * 13 + 1) : 1, q = QS[i] * (i === 5 ? 1 : w), x = K.x + Math.cos(a) * K.rx * q, z = K.z + Math.sin(a) * K.rz * q; return [x, i > 2 && i < 6 ? [2.7, 0.9, -1.1][i - 3] + (i < 5 ? 0.5 * Math.sin(a * 9 + i) : 0) : heightAt(x, z), z]; };
    for (let i = 0; i < QS.length - 1; i++) for (let j = 0; j < N; j++) {
      const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j), d = P(i + 1, j + 1);
      if (i % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else { if (i) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const grass = C('#7fbf4d'), lime = C('#a3d05c'), deep = C('#57a04c'), dirt = C('#d3a976'), sand = C('#e6cb92'), rock = ['#a79aa6', '#94879a', '#b9adb2'].map(C), mud = C('#6f6a5a'), yard = C('#c9b795');
    const fields = ['#e8c659', '#8fc455', '#c9d466', '#b58fd0', '#6fb257', '#d9a94e', '#93bf4f'].map(C);
    mk(raw(pos, (c) => {
      const q = crag(c.x, c.z), d = Math.hypot(c.x, c.z), n = vnoise(c.x * 0.2 + 5, c.z * 0.2 + 9);
      if (q < 0.86) return jit(yard, 0.05);
      if (q < 1.03) return jit(c.y > 99 ? deep : rock[Math.floor(rand() * 3)], 0.07);
      if (q < 1.4) return jit(mud, 0.05);
      const col = grass.clone().lerp(lime, smoothstep(0.45, 0.8, n)).lerp(deep, 0.7 * smoothstep(0.42, 0.15, n));
      if (d > 27 && d < 170) { // strips of farmland
        const u = c.x * 0.8 + c.z * 0.6, v = c.z * 0.8 - c.x * 0.6, k = d < 60 ? 0.085 : 0.045, h = Math.floor(vnoise(Math.floor(u * k) * 7.3 + 1, Math.floor(v * k * 0.6) * 3.1 + 4) * 6.99);
        col.lerp(fields[h], 0.75 * smoothstep(27, 34, d) * (1 - smoothstep(110, 170, d)));
      }
      if (d < 34) {
        col.lerp(dirt, 0.85 * (1 - smoothstep(0.7, 1.35, road(c.x, c.z))));
        const e = Math.max(LIST.x0 - 0.6 - c.x, c.x - LIST.x1 - 0.6, 0), f = Math.max(Math.abs(c.z - LIST.z) - 1.5, 0);
        col.lerp(sand, 0.95 * (1 - smoothstep(0.4, 1.3, Math.hypot(e, f))));
        for (const [x, z, r] of [[FORGE.x, FORGE.z + 0.8, 2], [CATA.x, CATA.z, 2], [WELL.x, WELL.z, 1.3], [ANVIL.x, ANVIL.z, 1.2], [JEST.x, JEST.z, 1.3]]) col.lerp(dirt, 0.6 * (1 - smoothstep(r * 0.6, r * 1.2, Math.hypot(c.x - x, c.z - z))));
      }
      return jit(col, 0.035);
    }), groundMat, false, true);
  }
  const moat = (() => {
    const N = 64, QS = [0.94, 1.08, 1.22, 1.44], pos = [], P = (i, j) => { const a = ((j + (i % 2) * 0.5) / N) * TAU; return [K.x + Math.cos(a) * K.rx * QS[i], WATER_Y, K.z + Math.sin(a) * K.rz * QS[i]]; };
    for (let i = 0; i < 3; i++) for (let j = 0; j < N; j++) { const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j), d = P(i + 1, j + 1); if (i % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else pos.push(...a, ...b, ...c, ...b, ...d, ...c); }
    return mk(raw(pos), waterMat, false, true);
  })();
  const WP = moat.geometry.attributes.position, waterBase = WP.array.slice();

  // ---------------------------------------------------------- everything that stands still
  const S = heap(), W = heap(), F = heap(); // stone and wood; lit windows; far away
  const pennants = [];                      // [x, y, z, length, height, colour]
  const torches = [];                       // [x, y, z, size, always]
  const pane = (w, h, x, y, z, ry = 0, tint = '#ffffff') => { // an arched window with a stone surround, facing ry
    W.at(x, y, z, ry).add(raw([-w / 2, 0, 0, w / 2, 0, 0, w / 2, h * 0.7, 0, -w / 2, 0, 0, w / 2, h * 0.7, 0, -w / 2, h * 0.7, 0, -w / 2, h * 0.7, 0, w / 2, h * 0.7, 0, 0, h, 0], () => C(tint)));
  };
  const onTower = (x, z, r, a, y, w = 0.34, h = 0.8) => pane(w, h, x + Math.cos(a) * r, y, z + Math.sin(a) * r, Math.PI / 2 - a);
  const teeth = (x, z, r, y, n, w = 0.5, h = 0.55, color = PALE, skip = () => false) => { for (let i = 0; i < n; i++) { const a = ((i + 0.5) / n) * TAU; if (!skip(a)) S.add(slab(jit(color, 0.05), w, h, 0.26, 0, y + h / 2, r).rotateY(Math.PI / 2 - a).translate(x, 0, z)); } };
  function curtain(ax, az, bx, bz, y0, y1, th = 0.9) { // a wall between towers, with a walk on top and teeth on the outside
    const L = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L, dz = (bz - az) / L, h = th / 2, out = Math.sign((((ax + bx) / 2) - K.x) * dz - (((az + bz) / 2) - K.z) * dx) || 1, n = Math.max(2, Math.round(L / 0.95)), m = Math.ceil(n / 2), rows = Math.round((y1 - y0) / 1.25);
    S.face(STONE, ax + dz * h, az - dx * h, bx + dz * h, bz - dx * h, y0, y1, m, rows).face(STONE, bx - dz * h, bz + dx * h, ax - dz * h, az + dx * h, y0, y1, 2, 1);
    S.quads([[[ax - dz * h, y1, az + dx * h], [bx - dz * h, y1, bz + dx * h], [bx + dz * h, y1, bz - dx * h], [ax + dz * h, y1, az - dx * h]]], '#d8cfc4');
    for (let i = 0; i < n; i++) { const k = (i + 0.5) / n * L; S.add(slab(jit(PALE, 0.05), 0.48, 0.5, 0.24, ax + dx * k + dz * (h - 0.12) * out, y1 + 0.25, az + dz * k - dx * (h - 0.12) * out, 0, -Math.atan2(dz, dx))); }
    return { ax, az, bx, bz, y: y1, L, dx, dz };
  }
  // the royal badge: a golden snail, facing ry
  const snail = (h, k, x, y, z, ry = 0) => { h.at(x, y, z, ry).add(disc(GOLD, 0.42 * k, 9, -0.06 * k, 0.1 * k, 0.02), disc('#e8902a', 0.28 * k, 8, -0.03 * k, 0.08 * k, 0.035), disc(GOLD, 0.14 * k, 6, 0, 0.06 * k, 0.05), slab(GOLD, 1.15 * k, 0.15 * k, 0.03, 0.06 * k, -0.34 * k, 0.01), slab(GOLD, 0.15 * k, 0.5 * k, 0.03, 0.58 * k, -0.16 * k, 0.01), slab(GOLD, 0.05 * k, 0.28 * k, 0.03, 0.54 * k, 0.2 * k, 0.01, 0, 0, 0.35), slab(GOLD, 0.05 * k, 0.28 * k, 0.03, 0.7 * k, 0.2 * k, 0.01, 0, 0, -0.35)); h.home(); };
  const drape = (w, len, x, y, z, ry, color, k = 0.8) => { // a banner hanging on a wall
    S.at(x, y, z, ry).add(raw([-w / 2, 0, 0, -w / 2, -len, 0, w / 2, 0, 0, w / 2, 0, 0, -w / 2, -len, 0, w / 2, -len, 0, -w / 2, -len, 0, 0, -len * 1.18, 0, 0, -len, 0, 0, -len, 0, 0, -len * 1.18, 0, w / 2, -len, 0], () => C(color)), slab(GOLD, w * 1.12, 0.09, 0.09, 0, 0.02, 0), slab(GOLD, w, 0.08, 0.02, 0, -len * 0.92, 0.005)).home();
    snail(S, k, x + Math.sin(ry) * 0.01, y - len * 0.48, z + Math.cos(ry) * 0.01, ry);
  };

  // --- the keep: a fat round tower with a timbered gallery bulging over the top
  S.drum(STONE, KEEP.x, KEEP.z, KEEP.r + 0.25, KEEP.r, 2.6, 11.2, 14, 6).drum(PALE, KEEP.x, KEEP.z, KEEP.r + 0.32, KEEP.r + 0.18, 2.6, 3.3, 14, 1).drum(PALE, KEEP.x, KEEP.z, KEEP.r + 0.1, KEEP.r + 0.1, 6.55, 6.8, 14, 1);
  S.drum(WOOD, KEEP.x, KEEP.z, KEEP.r, 3.15, 10.7, 11.5, 14, 1).drum(PLASTER, KEEP.x, KEEP.z, 3.1, 3.2, 11.5, 13.4, 14, 1, 0.03).drum(WOOD2, KEEP.x, KEEP.z, 3.24, 3.24, 11.45, 11.68, 14, 1).drum(WOOD2, KEEP.x, KEEP.z, 3.3, 3.3, 13.2, 13.45, 14, 1);
  for (let i = 0; i < 14; i++) { const a = (i / 14) * TAU, b = ((i + 1) / 14) * TAU, q = (t, y, r) => [KEEP.x + Math.cos(t) * r, y, KEEP.z + Math.sin(t) * r]; S.add(rod(WOOD2, 0.08, 0.08, q(a, 11.5, 3.14), q(a, 13.4, 3.24), 4)); if (i % 2) S.add(rod(WOOD2, 0.06, 0.06, q(a, 11.6, 3.12), q(b, 13.3, 3.2), 4)); else onTower(KEEP.x, KEEP.z, 3.2 * Math.cos(Math.PI / 14), (a + b) / 2, 12.05, 0.6, 0.85); }
  for (const [a, y] of [[2.35, 5.0], [0.75, 5.0], [2.3, 8.6], [0.8, 9.2], [3.6, 7], [4.7, 9], [5.6, 6.2], [4.4, 5.2], [3.2, 9.6], [6.0, 9.2]]) onTower(KEEP.x, KEEP.z, KEEP.r + 0.16, a, y, 0.42, 1.0);
  // the royal balcony, its door and canopy
  const BALC = { x: KEEP.x, y: 7.55, z: KEEP.z + 3.15 };
  S.add(slab(PALE, 3.0, 0.26, 1.6, BALC.x, BALC.y - 0.13, BALC.z), slab(PALE, 3.0, 0.14, 0.16, BALC.x, BALC.y + 0.58, BALC.z + 0.72), ...both((s) => [slab(PALE, 0.16, 0.14, 1.4, BALC.x + s * 1.42, BALC.y + 0.58, BALC.z), rod(GOLD, 0.06, 0.06, [BALC.x + s * 1.4, BALC.y, BALC.z + 0.7], [BALC.x + s * 1.4, BALC.y + 2.35, BALC.z + 0.7], 5), rod(STONE2, 0.2, 0.12, [BALC.x + s * 0.42, BALC.y - 1.3, BALC.z - 0.6], [BALC.x + s * 0.42, BALC.y - 0.2, BALC.z + 0.4], 5)]));
  for (let i = 0; i < 11; i++) S.add(rod(PALE, 0.055, 0.055, [BALC.x - 1.35 + i * 0.27, BALC.y, BALC.z + 0.72], [BALC.x - 1.35 + i * 0.27, BALC.y + 0.55, BALC.z + 0.72], 4));
  { const y0 = BALC.y + 2.3, y1 = BALC.y + 2.95, z0 = BALC.z + 0.85, z1 = BALC.z - 0.7; for (let i = 0; i < 6; i++) { const a = BALC.x - 1.6 + i * 0.533, b = a + 0.533, c = i % 2 ? PLASTER : ROSE; S.quads([[[a, y0, z0], [b, y0, z0], [b, y1, z1], [a, y1, z1]], [[a, y0 - 0.3, z0], [b, y0 - 0.3, z0], [b, y0, z0], [a, y0, z0]]], c, 0.02).add(gem(GOLD, 0.07, 0.09, 0.07, b - 0.27, y0 - 0.34, z0)); } }
  drape(1.35, 2.6, KEEP.x - 1.28, 7.1, KEEP.z + 2.36, -0.5, ROSE, 0.62); drape(1.35, 2.6, KEEP.x + 1.28, 7.1, KEEP.z + 2.36, 0.5, TEAL, 0.62);
  W.at(BALC.x, BALC.y, BALC.z - 0.5).add(slab('#ffffff', 0.9, 1.7, 0.1, 0, 0.85, 0)).home();

  // --- corner towers, Clementine's tower, the cook's turret
  for (const [x, z, r, h] of TOWERS) {
    S.drum(STONE, x, z, r + 0.2, r, -1, h, 9, Math.round(h * 0.6)).drum(PALE, x, z, r + 0.02, r + 0.22, h, h + 0.35, 9, 1).drum(STONE, x, z, r + 0.22, r + 0.22, h + 0.35, h + 0.8, 9, 1);
    const out = Math.atan2(z - K.z, x - K.x); for (const [d, y] of [[0, h - 1.7], [0.9, h - 3.4], [-0.9, h - 2.6], [2.4, h - 1.5]]) onTower(x, z, r * 0.98 + 0.03, out + d, y, 0.34, 0.8);
  }
  S.drum(STONE, PERCH.x, PERCH.z, 2.15, 1.85, -1, 8.4, 12, 5).drum(PALE, PERCH.x, PERCH.z, 1.9, 2.75, 8.4, 9.3, 12, 1).drum(STONE, PERCH.x, PERCH.z, 2.75, 2.8, 9.3, 9.75, 12, 1).lid('#d9c9a0', PERCH.x, PERCH.z, 2.8, 9.75, 12);
  teeth(PERCH.x, PERCH.z, 2.66, 9.75, 11, 0.6, 0.5, PALE, (a) => a > 1.4 && a < 3.4); // worn away on the side where she sits
  for (let i = 0; i < 26; i++) { const a = rand() * TAU, r = 1.5 + rand() * 0.8, b = a + 0.7 + rand() * 0.6; S.add(rod(i % 3 ? STRAW : '#c79a3c', 0.07, 0.05, [PERCH.x + Math.cos(a) * r, 9.82 + rand() * 0.16, PERCH.z + Math.sin(a) * r], [PERCH.x + Math.cos(b) * r, 9.85 + rand() * 0.22, PERCH.z + Math.sin(b) * r], 3)); }
  for (const [a, y] of [[1.2, 6.6], [2.4, 5.0], [0.3, 7], [1.0, 3.6], [-0.8, 6], [-2, 5]]) onTower(PERCH.x, PERCH.z, 1.98, a, y, 0.4, 0.95);
  drape(1.3, 2.8, PERCH.x - 0.25, 8.15, PERCH.z + 2.02, -0.05, TEAL, 0.62);
  S.drum(STONE, COOK.x, COOK.z, 1.1, 0.92, -1, COOK.y - 0.4, 9, 4).drum(PALE, COOK.x, COOK.z, 0.94, 1.15, COOK.y - 0.4, COOK.y, 9, 1).lid('#d8cfc4', COOK.x, COOK.z, 1.15, COOK.y, 9); teeth(COOK.x, COOK.z, 1.06, COOK.y, 7, 0.42, 0.34, PALE);
  onTower(COOK.x, COOK.z, 0.99, 1.45, 4.4, 0.32, 0.8);

  // --- curtain walls
  const WALLS = [curtain(-1.4, 0.2, -5.6, -2.6, -0.8, 5.4), curtain(-5.6, -2.6, -5.0, -9.7, 1.5, 5.4), curtain(-5.0, -9.7, 1.4, -12.1, 1.5, 5.4), curtain(1.4, -12.1, 7.0, -9.5, 1.5, 5.4), curtain(7.0, -9.5, PERCH.x, PERCH.z, -0.8, 5.4), curtain(PERCH.x, PERCH.z, 3.4, 0.2, -0.8, 5.4)];
  // --- great hall with a steep roof, and the chapel's little gable at the back
  function gable(x, z, ry, w, d, y0, h, rise, wall, roof, amt = 0.05) { // ridge along the width; front is +z
    const a = w / 2, b = d / 2, e = 0.28, y1 = y0 + h, yr = y1 + rise, drop = e * rise / b;
    S.at(x, 0, z, ry).face(wall, a, b, -a, b, y0, y1, Math.round(w), 2, amt).face(wall, -a, -b, a, -b, y0, y1, Math.round(w), 2, amt).face(wall, a, -b, a, b, y0, y1, 2, 2, amt).face(wall, -a, b, -a, -b, y0, y1, 2, 2, amt);
    S.add(raw([a, y1, b, a, y1, -b, a, yr, 0, -a, y1, -b, -a, y1, b, -a, yr, 0], () => C(wall)));
    const n = Math.round(w * 0.9), m = 2, qs = []; for (const s of [1, -1]) for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const X = (k) => lerp(-a - e, a + e, k / n) * s, P = (i2, j2) => { const k = j2 / m; return [X(i2), lerp(y1 - drop, yr + 0.06, k), lerp(b + e, 0, k) * s]; }; qs.push([P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)]); }
    S.quads(qs, roof, 0.09);
    for (const s of [-1, 1]) for (const t of [1, -1]) S.add(rod(WOOD2, 0.07, 0.07, [s * (a + e - 0.03), y1 - drop - 0.03, t * (b + e)], [s * (a + e - 0.03), yr, 0], 4));
  }
  gable(-3.0, -5.6, 0.12, 3.4, 2.6, 2.8, 3.4, 2.5, STONE, SLATE); S.home(); W.home();
  for (let i = 0; i < 3; i++) { const [dx, dz] = [-1.05 + i * 1.05, 1.32]; pane(0.45, 1.3, -3.0 + Math.cos(0.12) * dx + Math.sin(0.12) * dz, 4.1, -5.6 - Math.sin(0.12) * dx + Math.cos(0.12) * dz, 0.12); }
  gable(3.9, -7.6, 1.45, 2.6, 2.2, 2.8, 2.6, 2.0, PALE, '#a85a78'); S.home();

  // --- the gatehouse
  const GATE = { x: 1, z: 1.25 };
  for (const s of [-1, 1]) {
    const x = GATE.x + s * 2.1, z = 0.5;
    S.drum(STONE, x, z, 1.32, 1.12, -1.1, 5.9, 10, 5).drum(PALE, x, z, 1.14, 1.4, 5.9, 6.25, 10, 1).lid('#d8cfc4', x, z, 1.38, 6.25, 10); teeth(x, z, 1.27, 6.25, 8, 0.5, 0.5);
    onTower(x, z, 1.24, Math.PI / 2, 3.6, 0.36, 0.95); onTower(x, z, 1.24, Math.PI / 2 - s * 1.0, 2.2, 0.3, 0.8);
    torches.push([GATE.x + s * 1.18, 2.75, GATE.z + 0.38, 0.9]); S.add(rod(IRON, 0.05, 0.08, [GATE.x + s * 1.18, 2.2, GATE.z + 0.05], [GATE.x + s * 1.18, 2.66, GATE.z + 0.36], 5));
    pennants.push([x, 8.4, z, 1.5, 0.7, s > 0 ? TEAL : ROSE, s]); S.add(rod(GOLD, 0.05, 0.04, [x, 6.2, z], [x, 8.55, z], 4), gem(GOLD, 0.1, 0.12, 0.1, x, 8.6, z));
    S.face(STONE, GATE.x + (s > 0 ? 2.1 : -1.05), GATE.z, GATE.x + (s > 0 ? 1.05 : -2.1), GATE.z, -1, 2.9, 2, 5);
  }
  S.face(STONE, GATE.x + 2.1, GATE.z, GATE.x - 2.1, GATE.z, 2.9, 5.2, 5, 3).add(slab('#d8cfc4', 3.4, 0.2, 2.6, GATE.x, 5.1, 0), slab(PALE, 3, 0.3, 0.2, GATE.x, 5.35, GATE.z - 0.05));
  for (let i = 0; i < 4; i++) S.add(slab(jit(PALE, 0.04), 0.42, 0.34, 0.2, GATE.x - 1.05 + i * 0.7, 5.6, GATE.z - 0.05));
  S.add(slab('#2a2434', 2.1, 4, 0.1, GATE.x, 1, -0.6), slab('#2a2434', 0.1, 4, 1.9, GATE.x - 1.05, 1, 0.3), slab('#2a2434', 0.1, 4, 1.9, GATE.x + 1.05, 1, 0.3), slab('#5a4a50', 2.1, 0.1, 1.9, GATE.x, 0.02, 0.35), slab('#2a2434', 2.1, 0.1, 1.9, GATE.x, 2.86, 0.3));
  for (const s of [-1, 1]) S.add(raw(s < 0 ? [-1.06, 2.95, 0, -1.06, 1.9, 0, 0, 2.95, 0] : [1.06, 2.95, 0, 0, 2.95, 0, 1.06, 1.9, 0], () => C(PALE)).translate(GATE.x, 0, GATE.z + 0.03), slab(PALE, 0.2, 3, 0.16, GATE.x + s * 1.12, 1.4, GATE.z + 0.02));
  snail(S, 0.85, GATE.x, 4.1, GATE.z + 0.03);

  // --- the wizard's tower: four drums that never quite lined up, on a spike of rock
  {
    const g = new THREE.CylinderGeometry(1.5, 3.4, 4.6, 9, 3, true), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.82 + 0.4 * vnoise(p.getX(i) * 0.9 + 4, p.getZ(i) * 0.9 + p.getY(i)); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
    const o = prep(g).translate(WIZ.x, 1.9, WIZ.z); o.computeVertexNormals(); S.add(paint(o, () => jit(['#a79aa6', '#8f8396', '#b7aab2'][Math.floor(rand() * 3)], 0.06)));
    let y = 3.4; [[0, 1.55, 1.45, 2.1, '#d9c7b0'], [0.42, 1.4, 1.35, 1.8, '#b8d4c4'], [-0.1, 1.3, 1.45, 1.7, '#ecd9b6'], [0.36, 1.55, 1.7, 1.6, '#c9b6da']].forEach(([dx, r0, r1, h, c], i) => { S.drum(c, WIZ.x + dx, WIZ.z, r0, r1, y, y + h, 9, 2, 0.05).drum(WOOD2, WIZ.x + dx, WIZ.z, r1 + 0.12, r1 + 0.18, y + h - 0.1, y + h + 0.12, 9, 1).lid(WOOD, WIZ.x + dx, WIZ.z, r1 + 0.18, y + h + 0.12, 9); W.at(WIZ.x + dx + Math.cos(1.3 + i * 0.35) * (r0 * 0.97), y + h * 0.5, WIZ.z + Math.sin(1.3 + i * 0.35) * (r0 * 0.97), Math.PI / 2 - 1.3 - i * 0.35).add(disc(['#c9ffd9', '#ffffff', '#ffc9f0', '#c9e6ff'][i], 0.34, 8, 0, 0, 0.09)).home(); y += h; });
    S.add(slab(WOOD, 1.7, 0.14, 1.0, WIZ.x + 0.5, 8.62, WIZ.z + 1.85), rod(WOOD2, 0.08, 0.08, [WIZ.x + 0.1, 7.4, WIZ.z + 1.35], [WIZ.x + 0.1, 8.55, WIZ.z + 2.2], 4), rod(WOOD2, 0.08, 0.08, [WIZ.x + 0.9, 7.4, WIZ.z + 1.35], [WIZ.x + 0.9, 8.55, WIZ.z + 2.2], 4), slab(WOOD2, 1.7, 0.09, 0.09, WIZ.x + 0.5, 9.2, WIZ.z + 2.3), ...[-0.8, -0.27, 0.27, 0.8].map((k) => rod(WOOD2, 0.04, 0.04, [WIZ.x + 0.5 + k, 8.65, WIZ.z + 2.3], [WIZ.x + 0.5 + k, 9.2, WIZ.z + 2.3], 4)));
    S.add(rod(IRON, 0.17, 0.17, [WIZ.x - 1.2, 6.2, WIZ.z + 0.4], [WIZ.x - 2.1, 6.6, WIZ.z + 0.5], 6), rod(IRON, 0.17, 0.17, [WIZ.x - 2.1, 6.5, WIZ.z + 0.5], [WIZ.x - 2.2, 9.6, WIZ.z + 0.5], 6), prep(new THREE.ConeGeometry(0.36, 0.3, 6), C(IRON)).translate(WIZ.x - 2.2, 9.9, WIZ.z + 0.5));
    S.add(rod(GOLD, 0.13, 0.2, [WIZ.x + 1.9, 10.1, WIZ.z - 0.2], [WIZ.x + 3.0, 11.0, WIZ.z + 0.2], 7, false)); // telescope
    for (let i = 0; i < 9; i++) S.add(slab(jit('#b7aab2', 0.08), 1.0, 0.24, 0.6, WIZ.x + Math.cos(0.4 + i * 0.22) * (3.7 - i * 0.2), 0.15 + i * 0.38, WIZ.z + Math.sin(0.4 + i * 0.22) * (3.7 - i * 0.2), 0, -0.4 - i * 0.22)); // steps
  }

  // --- the village
  for (const [i, [x, z, ry, w, d, h]] of HOUSES.entries()) {
    gable(x, z, ry, w, d, 0, h, 1.55, ['#f6e8cc', '#f2d6c0', '#e8e4d0', '#f4e0b8', '#efe0d0', '#f6e8cc'][i], ['#dcae4c', '#c96a4a', '#dcae4c', '#b8785a', '#c96a4a', '#dcae4c'][i], 0.03);
    const a = w / 2, b = d / 2 + 0.03;
    S.add(...[-a, -a * 0.33, a * 0.33, a].map((k) => slab(WOOD2, 0.13, h, 0.08, k, h / 2, b)), slab(WOOD2, w, 0.12, 0.08, 0, h - 0.05, b), slab(WOOD2, w, 0.1, 0.08, 0, 0.92, b), rod(WOOD2, 0.05, 0.05, [-a, 0.95, b], [-a * 0.4, h - 0.1, b], 4), slab([TEAL, '#7a4f8c', '#c94f5a', '#4f7fb0', TEAL, '#7a4f8c'][i], 0.62, 1.25, 0.1, 0, 0.62, b), slab('#b9958a', 0.44, 1.5, 0.44, a * 0.55, h + 1.2, -0.2), slab('#8f6f68', 0.54, 0.14, 0.54, a * 0.55, h + 1.98, -0.2));
    W.m = S.m; W.add(slab('#ffffff', 0.5, 0.5, 0.1, -a * 0.66, h * 0.72, b), slab('#ffffff', 0.5, 0.5, 0.1, a * 0.66, h * 0.72, b));
    S.add(slab(WOOD, 0.62, 0.14, 0.2, a * 0.66, h * 0.72 - 0.34, b + 0.1), ...[-0.18, 0, 0.18].map((k, j) => gem(['#ff5a7a', '#ffd23c', '#ff9a3c'][j], 0.1, 0.1, 0.1, a * 0.66 + k, h * 0.72 - 0.2, b + 0.12)));
    S.home(); W.home();
  }
  // the smithy: open at the front, with a glowing hearth
  S.at(FORGE.x, 0, FORGE.z, FORGE.ry);
  S.add(...both((s) => [slab(WOOD2, 0.2, 2.2, 0.2, s * 1.5, 1.1, 1.0), slab(WOOD2, 0.2, 2.2, 0.2, s * 1.5, 1.1, -1.1), slab('#b7aab2', 0.16, 1.6, 2.0, s * 1.5, 0.8, 0)]), slab('#a79aa6', 3.1, 2.2, 0.2, 0, 1.1, -1.15), slab('#8f8396', 1.3, 0.9, 0.9, -0.7, 0.45, -0.65), slab('#8f8396', 0.9, 1.8, 0.7, -0.7, 2.6, -0.8), slab(WOOD, 0.12, 0.7, 0.9, 1.3, 1.5, -0.1));
  S.add(raw([-1.9, 2.1, 1.6, 1.9, 2.1, 1.6, 1.9, 3.0, -1.3, -1.9, 2.1, 1.6, 1.9, 3.0, -1.3, -1.9, 3.0, -1.3, -1.9, 2.0, 1.6, 1.9, 3.0 - 0.1, -1.3, 1.9, 2.0, 1.6, -1.9, 2.0, 1.6, -1.9, 2.9, -1.3, 1.9, 2.9, -1.3], (c, i) => C(i < 2 ? '#b8785a' : '#8a5f3e')));
  S.add(rod(WOOD2, 0.3, 0.32, [0.5, 0, 0.5], [0.5, 0.5, 0.5], 8, false), slab(IRON, 0.7, 0.2, 0.32, 0.5, 0.72, 0.5), slab(IRON, 0.36, 0.2, 0.24, 0.5, 0.56, 0.5), spike(IRON, 0.13, [0.82, 0.72, 0.5], [1.15, 0.76, 0.5], 4), prep(new THREE.CylinderGeometry(0.36, 0.3, 0.55, 8), C(WOOD)).translate(-1.75, 0.28, 1.3), disc('#4fb4d8', 0.32, 8, 0, 0, 0).rotateX(-Math.PI / 2).translate(-1.75, 0.53, 1.3));
  for (let i = 0; i < 3; i++) S.add(prep(new THREE.TorusGeometry(0.16, 0.045, 3, 7, 4.4), C('#8f94a4')).rotateZ(-0.6).translate(1.0 - i * 0.45, 1.75, -1.0));
  S.home();
  const HEARTH = [FORGE.x - 0.7 * Math.cos(FORGE.ry) - 0.55 * Math.sin(FORGE.ry), 0.95, FORGE.z + 0.7 * Math.sin(FORGE.ry) - 0.55 * Math.cos(FORGE.ry)]; torches.push([...HEARTH, 1.5, 1]);
  // market stalls with striped awnings
  STALLS.forEach(([x, z, ry], q) => {
    S.at(x, 0, z, ry).add(slab(WOOD, 2.5, 0.12, 1.0, 0, 0.86, 0), slab('#a8784c', 2.4, 0.8, 0.08, 0, 0.42, 0.45), ...both((s) => [slab(WOOD2, 0.1, 2.2, 0.1, s * 1.2, 1.1, 0.5), slab(WOOD2, 0.1, 2.5, 0.1, s * 1.2, 1.25, -0.6)]));
    for (let i = 0; i < 6; i++) { const a = -1.38 + i * 0.46, b = a + 0.46, c = i % 2 ? PLASTER : [ROSE, TEAL][q]; S.quads([[[a, 2.1, 0.85], [b, 2.1, 0.85], [b, 2.6, -0.75], [a, 2.6, -0.75]], [[a, 1.85, 0.87], [b, 1.85, 0.87], [b, 2.1, 0.85], [a, 2.1, 0.85]], [[a, 2.55, -0.75], [b, 2.55, -0.75], [b, 2.05, 0.84], [a, 2.05, 0.84]]], c, 0.02); }
    S.home();
  });
  // the well, the sword's knoll, bales and haystack
  S.drum('#b7aab2', WELL.x, WELL.z, 0.72, 0.7, 0, 0.7, 9, 2, 0.08).drum('#8f8396', WELL.x, WELL.z, -0.5, -0.5, 0, 0.7, 9, 1).lid('#1d2c40', WELL.x, WELL.z, 0.52, 0.3, 9).add(prep(new THREE.RingGeometry(0.5, 0.74, 9, 1), C('#cfc4cc')).rotateX(-Math.PI / 2).translate(WELL.x, 0.7, WELL.z), ...both((s) => rod(WOOD2, 0.07, 0.06, [WELL.x + s * 0.68, 0.5, WELL.z], [WELL.x + s * 0.68, 1.75, WELL.z], 4)), rod(WOOD, 0.08, 0.08, [WELL.x - 0.8, 1.55, WELL.z], [WELL.x + 0.8, 1.55, WELL.z], 6));
  S.at(WELL.x, 0, WELL.z).quads([[[-1, 1.7, 0.65], [1, 1.7, 0.65], [1, 2.25, 0], [-1, 2.25, 0]], [[1, 1.7, -0.65], [-1, 1.7, -0.65], [-1, 2.25, 0], [1, 2.25, 0]], [[-1, 2.2, 0], [1, 2.2, 0], [1, 1.65, 0.65], [-1, 1.65, 0.65]]], '#c96a4a', 0.06).home();
  const straw = (c, i) => jit(i % 3 ? '#e8bf58' : '#cf9f40', 0.08);
  for (const [dx, y, dz, ry] of [[0, 0.36, 0, 0.1], [1.25, 0.36, 0.1, -0.1], [0.1, 1.08, 0.02, -0.05], [1.2, 1.08, 0.1, 0.12], [0.62, 1.8, 0.05, 0.05], [0.6, 0.36, -1.0, 0.5]]) S.add(paint(prep(new THREE.BoxGeometry(1.2, 0.72, 0.85)), straw).rotateY(ry).translate(BALES.x + dx, y, BALES.z + dz), ...both((s) => slab('#b5563c', 0.06, 0.74, 0.87, s * 0.3, 0, 0, 0, 0, 0).rotateY(ry).translate(BALES.x + dx, y, BALES.z + dz)));
  { const g = new THREE.SphereGeometry(1, 9, 5, 0, TAU, 0, Math.PI / 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.9 + 0.25 * vnoise(p.getX(i) * 3 + 2, p.getZ(i) * 3 + 5); p.setXYZ(i, p.getX(i) * 1.45 * k, p.getY(i) * 1.15 * k, p.getZ(i) * 1.2 * k); } S.add(paint(prep(g), straw).translate(HAY.x, -0.03, HAY.z)); }
  // the jousting rail, and ropes for the crowd
  for (let x = LIST.x0 + 1.6; x <= LIST.x1 - 1.5; x += 1.72) S.add(rod(WOOD2, 0.08, 0.08, [x, 0, LIST.z], [x, 1.05, LIST.z], 5));
  for (let i = 0; i < 14; i++) { const x = LIST.x0 + 1.4 + i * 1.02; S.add(slab(i % 2 ? PLASTER : ROSE, 1.02, 0.34, 0.09, x + 0.5, 0.92, LIST.z), slab(i % 2 ? TEAL : PLASTER, 1.02, 0.2, 0.09, x + 0.5, 0.5, LIST.z)); }
  for (const [x, c] of [[LIST.x0 + 1.4, ROSE], [LIST.x1 - 1.3, TEAL]]) { S.add(rod(GOLD, 0.06, 0.05, [x, 0, LIST.z], [x, 2.9, LIST.z], 5)); pennants.push([x, 2.8, LIST.z, 1.1, 0.5, c]); }
  const FENCE = [-5.2, -3.6, -2.0, -0.4, 2.4, 4.0, 5.6, 7.2, 8.8];
  FENCE.forEach((x, i) => { S.add(rod(WOOD, 0.06, 0.05, [x, 0, 6.75], [x, 1.7, 6.75], 5), gem(GOLD, 0.09, 0.1, 0.09, x, 1.75, 6.75)); pennants.push([x, 1.66, 6.75, 0.55, 0.32, [ROSE, GOLD, TEAL][i % 3]]); if (i !== 3 && i < 8) S.add(rod('#e8d6b0', 0.035, 0.035, [x, 0.62, 6.75], [x + 1.6, 0.62, 6.75], 4)); });
  // knights' pavilions
  for (const [x, z, c] of TENTS) {
    const n = 10, qs = [[], []], P = (j, r, y) => { const a = (j / n) * TAU; return [x + Math.cos(a) * r, y, z + Math.sin(a) * r]; };
    for (let j = 0; j < n; j++) { qs[j % 2].push([P(j, 1.25, 0), P(j, 1.3, 1.5), P(j + 1, 1.3, 1.5), P(j + 1, 1.25, 0)], [P(j, 1.42, 1.42), P(j, 0.02, 3.1), P(j + 1, 0.02, 3.1), P(j + 1, 1.42, 1.42)]); }
    S.quads(qs[0], c, 0.02).quads(qs[1], PLASTER, 0.02).add(gem(GOLD, 0.12, 0.16, 0.12, x, 3.2, z), raw([x - 0.42, 0, z + 1.23, x + 0.42, 0, z + 1.23, x, 1.45, z + 1.29], () => C('#5a3448')));
    S.add(rod(GOLD, 0.04, 0.03, [x, 3.1, z], [x, 4.2, z], 4)); pennants.push([x, 4.1, z, 0.95, 0.42, c]);
  }
  // archery: a big straw target
  S.add(rod(WOOD2, 0.1, 0.08, [TARGET.x - 0.8, 0, TARGET.z - 0.5], [TARGET.x - 0.2, 3.1, TARGET.z - 0.15], 4), rod(WOOD2, 0.1, 0.08, [TARGET.x + 0.8, 0, TARGET.z - 0.5], [TARGET.x + 0.2, 3.1, TARGET.z - 0.15], 4));
  [[1.55, STRAW], [1.35, '#ffffff'], [1.0, '#4fb4d8'], [0.68, '#ff6a5a'], [0.34, '#ffd84a']].forEach(([r, c], i) => S.add(prep(new THREE.CylinderGeometry(r, r, 0.22, 14), C(c)).rotateX(Math.PI / 2).translate(TARGET.x, 1.75, TARGET.z + i * 0.03)));
  // beacons: iron baskets on posts
  for (const [x, z] of BEACONS) { S.add(rod(WOOD2, 0.16, 0.11, [x, 0, z], [x, 4.0, z], 5), rod(IRON, 0.12, 0.45, [x, 3.95, z], [x, 4.55, z], 7), ...[0, 1, 2].map((i) => rod('#7a5238', 0.09, 0.07, [x + Math.cos(i * 2.1) * 0.3, 4.45, z + Math.sin(i * 2.1) * 0.3], [x - Math.cos(i * 2.1) * 0.2, 4.8, z - Math.sin(i * 2.1) * 0.2], 4))); for (const [dx, dz] of [[0.6, 0], [-0.4, 0.5], [-0.3, -0.5]]) S.add(rod(WOOD2, 0.07, 0.06, [x + dx, 0, z + dz], [x, 1.3, z], 4)); }
  // boulders at the foot of the crag, rushes in the moat, flowers and grass in the meadow
  for (let i = 0; i < 26; i++) { const a = (i / 26) * TAU + rand() * 0.15; if (Math.abs(a - Math.PI / 2) < 0.32) continue; const x = K.x + Math.cos(a) * K.rx * (0.99 + rand() * 0.05), z = K.z + Math.sin(a) * K.rz * (0.99 + rand() * 0.05), s = 0.5 + rand() * 0.7; S.add(paint(ball('#a79aa6', s * 1.2, s * (0.9 + rand()), s, x, -0.5, z), () => jit(['#a79aa6', '#94879a', '#b9adb2'][i % 3], 0.08))); }
  const blade = (h, c, x, y, z, hi, lean2, a, w) => { const p = Math.cos(a), q = Math.sin(a); h.add(raw([x - p * w, y, z - q * w, x + p * w, y, z + q * w, x + q * lean2, y + hi, z - p * lean2], () => c)); };
  for (let i = 0; i < 40; i++) { const a = rand() * TAU; if (Math.abs(a - Math.PI / 2) < 0.4) continue; const q = 1.38 + rand() * 0.05, x = K.x + Math.cos(a) * K.rx * q, z = K.z + Math.sin(a) * K.rz * q; for (let k = 0; k < 3; k++) blade(F, jit('#5fa54c', 0.12), x + (rand() - 0.5) * 0.5, -0.5, z + (rand() - 0.5) * 0.5, 0.9 + rand() * 0.8, (rand() - 0.5) * 0.4, rand() * 3, 0.06); }
  const clear = (x, z, pad = 1.2) => crag(x, z) > 1.5 && road(x, z) > pad && !(x > LIST.x0 - 1.6 && x < LIST.x1 + 1.6 && z > 5 && z < 11.5) && ![...HOUSES.map((h) => [h[0], h[1], 2.6]), [FORGE.x, FORGE.z, 2.6], [CATA.x, CATA.z, 2.4], ...STALLS.map((s) => [s[0], s[1], 2]), [WELL.x, WELL.z, 1.4], [HAY.x, HAY.z, 2], [BALES.x + 0.6, BALES.z, 2], [WIZ.x, WIZ.z, 4.2], [ANVIL.x, ANVIL.z, 1.6], [JEST.x, JEST.z, 1.4], [TARGET.x, TARGET.z, 1.8], [RANGE.x, RANGE.z, 2.2], ...BEACONS.map((b) => [b[0], b[1], 1.1]), ...TENTS.map((t) => [t[0], t[1], 1.8])].some(([a, b, r]) => Math.hypot(x - a, z - b) < r * pad / 1.2);
  for (let i = 0; i < 230; i++) {
    const a = rand() * TAU, r = 9 + Math.pow(rand(), 0.8) * 24, x = Math.cos(a) * r, z = Math.sin(a) * r - 1;
    if (!clear(x, z, 1)) continue;
    const y = heightAt(x, z) - 0.04, col = C(['#9fd65a', '#6fb24a', '#86c450', '#5a9f48'][i % 4]);
    for (let k = 0; k < 3; k++) blade(F, jit(col, 0.1), x + (rand() - 0.5) * 0.4, y, z + (rand() - 0.5) * 0.4, 0.25 + rand() * 0.35, (rand() - 0.5) * 0.35, rand() * 3.1, 0.055);
    if (i % 3 === 0) F.add(gem(['#ff7fb0', '#ffe05a', '#ffffff', '#a98bff', '#ff8a5a'][(i / 3) % 5], 0.12, 0.09, 0.12, x + 0.18, y + 0.36, z + 0.1));
  }
  // far away: woods, hills, a village on a ridge
  for (let i = 0; i < 50; i++) { const a = rand() * TAU, d = 46 + rand() * 60, x = Math.cos(a) * d, z = Math.sin(a) * d, s = 1.2 + rand() * 1.3, y = heightAt(x, z) - 0.3, c = ['#4f9a4c', '#6bab4a', '#3f8a52', '#83b550'][i % 4]; if (i % 3) F.add(ball(jit(c, 0.08), 1.7 * s, 1.9 * s, 1.7 * s, x, y + 2.1 * s, z)); else F.add(prep(new THREE.ConeGeometry(1.4 * s, 4.6 * s, 6, 1, true), jit('#3a7f58', 0.08)).translate(x, y + 2.5 * s, z)); }
  for (let i = 0; i < 20; i++) { const a = (i / 20) * TAU + rand() * 0.2, d = 185 + rand() * 60, r = 44 + rand() * 30, h = 12 + rand() * 20, g = new THREE.ConeGeometry(r, h, 8, 2, true), p = g.attributes.position; for (let q = 0; q < p.count; q++) { const y = p.getY(q) / h + 0.5, k = (1 + 0.3 * Math.sin(y * Math.PI)) * (0.86 + 0.28 * vnoise(p.getX(q) * 0.05 + i, p.getZ(q) * 0.05 + 7)); p.setX(q, p.getX(q) * k); p.setZ(q, p.getZ(q) * k); } F.add(paint(prep(g), () => jit(i % 3 ? '#74a878' : '#8c9fb8', 0.07)).translate(Math.cos(a) * d, h / 2 - 2, Math.sin(a) * d)); }
  for (const [a, d] of [[-0.62, 74], [-2.45, 80], [1.2, 78], [2.6, 72]]) for (let i = 0; i < 5; i++) { const x = Math.cos(a) * d + (rand() - 0.5) * 12, z = Math.sin(a) * d + (rand() - 0.5) * 12, y = heightAt(x, z) - 0.2, t = rand() * 3; F.add(slab('#f6e8cc', 3, 2.6, 2.4, 0, 1.3, 0).rotateY(t).translate(x, y, z), prep(new THREE.ConeGeometry(2.4, 2, 4), C(i % 2 ? '#c96a4a' : '#dcae4c')).rotateY(t + 0.78).translate(x, y + 3.5, z)); if (!i) F.add(slab('#cdc4d4', 1.8, 6, 1.8, x + 2.6, y + 3, z), prep(new THREE.ConeGeometry(1.5, 3.4, 4), C('#5a7f98')).rotateY(0.78).translate(x + 2.6, y + 7.6, z)); }

  mk(lean(S.list, true), stoneMat, true, true); mk(mergeGeometries(W.list), winMat, false, false); mk(lean(F.list), farMat, false, true);
  const clouds = (() => {
    const g = [], puff = (a, d, y, dx, dy, r, h) => { const b = new THREE.SphereGeometry(1, 7, 4), p = b.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.88 + 0.26 * vnoise(p.getX(i) * 2 + dx, p.getZ(i) * 2 + a); p.setXYZ(i, p.getX(i) * k, Math.max(p.getY(i) * k, -0.4), p.getZ(i) * k); } g.push(prep(b, C('#ffffff')).scale(r, h, r * 0.6).translate(dx, y + dy, -d).rotateY(-(a + 90) * Math.PI / 180)); };
    for (const [a, d, y, s] of [[-76, 275, 72, 0.7], [9, 275, 66, 0.8], [85, 270, 60, 1.05], [150, 280, 62, 1]]) for (const [dx, dy, r, h] of [[0, 0, 22, 7.5], [-19, -1.5, 14, 4.8], [15, 1.5, 15, 6.5]]) puff(a, d, y, dx * s, dy * s, r * s, h * s);
    return mk(mergeGeometries(g), cloudMat, false, false);
  })();

  // ================================================================ THINGS THAT MOVE
  const rig = new THREE.Group();
  const node = (parent, x = 0, y = 0, z = 0, ry = 0, s = 1) => { const o = new THREE.Object3D(); o.rotation.order = 'YXZ'; o.position.set(x, y, z); o.rotation.y = ry; o.scale.setScalar(s); parent.add(o); return o; };
  const batches = [];
  function batch(geoms, nodes, { colors, mat = instMat, cast = true } = {}) {
    const m = new THREE.InstancedMesh(lean(geoms), mat, nodes.length);
    m.frustumCulled = false; m.castShadow = cast; m.instanceMatrix.array.fill(0);
    for (let i = 0; i < nodes.length; i++) { const c = colors && colors[i % colors.length]; m.setColorAt(i, c ? (typeof c === 'string' ? C(c) : c) : C('#ffffff')); }
    group.add(m); batches.push({ m, nodes });
    return m;
  }
  function push() {
    for (const { m, nodes } of batches) {
      if (!m.visible) continue;
      const arr = m.instanceMatrix.array; let dirty = false;
      for (let i = 0, o = 0; i < nodes.length; i++, o += 16) {
        const e = nodes[i].matrixWorld.elements, s = nodes[i].userData.s;
        for (let k = 0; k < 16; k++) { const v = s && k < 12 ? e[k] * s[k >> 2] : e[k]; if (Math.abs(arr[o + k] - v) > 1e-4) { arr[o + k] = v; dirty = true; } }
      }
      if (dirty) m.instanceMatrix.needsUpdate = true;
    }
  }
  const T = {}; // parts waiting to be batched: T.name = { nodes, colors }
  const part = (kind, n, color, s) => { const q = T[kind] || (T[kind] = { nodes: [], colors: [] }); if (s) n.userData.s = s; q.nodes.push(n); q.colors.push(color); return n; };
  // The small parts (arms, legs, heads, necks, sticks) would each be a draw call on a chip without instancing, so
  // they are welded into a few meshes instead: every part's corners are worked out here, and only when it has moved.
  const WELDED = new Set(['torso', 'head', 'arm', 'leg', 'cap', 'helm', 'beard', 'pole', 'bits', 'limb', 'hoof', 'paw', 'seg', 'tree', 'crown', 'great', 'jester', 'pointy', 'horn', 'arrow', 'eye']);
  const welds = [], welding = { quick: [], folkA: [], folkB: [], still: [] };
  const build = (kind, geoms, o = {}) => {
    if (!WELDED.has(kind)) return batch(geoms, T[kind].nodes, { colors: T[kind].colors, ...o });
    const g = lean(geoms), src = g.attributes.position.array, tint = g.attributes.color.array; g.dispose();
    T[kind].nodes.forEach((n, i) => {
      let top = n; while (top.parent !== rig && top.parent) top = top.parent;
      const where = kind === 'tree' ? 'still' : /limb|hoof|paw|seg|eye/.test(kind) ? 'quick' : folkOf.has(top) ? (folkOf.get(top) % 2 ? 'folkA' : 'folkB') : 'quick';
      const w = { n, src, tint, color: T[kind].colors[i] || '#ffffff', last: new Float32Array(16).fill(9e9), at: 0, weld: null }; n.userData.w = w; welding[where].push(w);
    });
    return null;
  };
  const folkOf = new Map();
  function tintPart(w, color) {
    const k = typeof color === 'string' ? wt.set(color) : color, a = w.weld.col.array, o = w.at * 4;
    for (let i = 0, j = o; i < w.tint.length; i += 3, j += 4) { a[j] = Math.min(255, w.tint[i] * k.r * 255 + 0.5); a[j + 1] = Math.min(255, w.tint[i + 1] * k.g * 255 + 0.5); a[j + 2] = Math.min(255, w.tint[i + 2] * k.b * 255 + 0.5); a[j + 3] = 255; }
    w.weld.col.needsUpdate = true;
  }
  const wt = new THREE.Color();
  function weldAll() {
    let turn = 0;
    for (const [name, parts] of Object.entries(welding)) {
      let n = 0; for (const w of parts) { w.at = n; n += w.src.length / 3; }
      const g = new THREE.BufferGeometry(), pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage), nor = new THREE.BufferAttribute(new Int8Array(n * 4), 4, true).setUsage(THREE.DynamicDrawUsage), col = new THREE.BufferAttribute(new Uint8Array(n * 4), 4, true);
      nor.itemSize = 4; g.setAttribute('position', pos); g.setAttribute('normal', nor); g.setAttribute('color', col);
      const m = mk(g, weldMat, true, false); m.frustumCulled = false; const weld = { name, m, parts, pos, nor, col, turn: name.startsWith('folk') ? turn++ : -1 }; welds.push(weld);
      for (const w of parts) { w.weld = weld; tintPart(w, w.color); }
    }
  }
  function stepWelds() {
    for (const { parts, pos, nor, turn } of welds) {
      if (turn >= 0 && frame % 2 !== turn && frame > 2) continue; // people take turns
      const P = pos.array, N = nor.array; let lo = 1e9, hi = -1;
      for (let q = 0; q < parts.length; q++) {
        const w = parts[q], e = w.n.matrixWorld.elements, s = w.n.userData.s, L = w.last; let moved = false;
        for (let k = 0; k < 16; k++) { const v = s && k < 12 ? e[k] * s[k >> 2] : e[k]; if (Math.abs(L[k] - v) > 4e-4) { L[k] = v; moved = true; } }
        if (!moved) continue;
        const a = L[0], b = L[1], c = L[2], d = L[4], f = L[5], g = L[6], h = L[8], i = L[9], j = L[10], X = L[12], Y = L[13], Z = L[14], S = w.src, n = S.length, o = w.at * 3;
        for (let v = 0; v < n; v += 3) { const x = S[v], y = S[v + 1], z = S[v + 2], u = o + v; P[u] = a * x + d * y + h * z + X; P[u + 1] = b * x + f * y + i * z + Y; P[u + 2] = c * x + g * y + j * z + Z; }
        for (let v = 0, u = o, r = w.at * 4; v < n; v += 9, u += 9, r += 12) { // one normal for each flat triangle
          const ax = P[u + 3] - P[u], ay = P[u + 4] - P[u + 1], az = P[u + 5] - P[u + 2], bx = P[u + 6] - P[u], by = P[u + 7] - P[u + 1], bz = P[u + 8] - P[u + 2];
          const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, k = 127 / (Math.sqrt(x * x + y * y + z * z) || 1), nx = x * k, ny = y * k, nz = z * k;
          N[r] = N[r + 4] = N[r + 8] = nx; N[r + 1] = N[r + 5] = N[r + 9] = ny; N[r + 2] = N[r + 6] = N[r + 10] = nz;
        }
        if (w.at < lo) lo = w.at; if (w.at + n / 3 > hi) hi = w.at + n / 3;
      }
      if (hi < 0) continue;
      pos.clearUpdateRanges(); nor.clearUpdateRanges(); pos.addUpdateRange(lo * 3, (hi - lo) * 3); nor.addUpdateRange(lo * 4, (hi - lo) * 4); pos.needsUpdate = nor.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------- people
  const folk = [], SKIN = ['#f0b98c', '#8a5638', '#ffd3ae', '#b5744a', '#e0a070', '#6b4030'];
  let folkNo = 0;
  function person(x, y, z, ry, { tunic = ROSE, legs = '#5a4a6a', skin, hat, hatC = '#ffffff', beard, robe, s = 1, act } = {}) {
    const i = folkNo++, root = node(rig, x, y, z, ry, s), body = node(root, 0, 0.46, 0), head = node(body, 0, 0.54, 0);
    part('torso', body, tunic); part('head', head, skin || SKIN[i % SKIN.length]);
    const p = { i, root, body, head, x, y, z, ry, act, ph: i * 1.7, hop: 0, cheer: 0, walk: 0, size: s, hat: null, armL: node(body, 0.19, 0.45, 0), armR: node(body, -0.19, 0.45, 0) };
    part('arm', p.armL, tunic); part('arm', p.armR, tunic);
    if (robe) part('torso', node(root, 0, 0.13, 0), tunic, [1.32, 0.95, 1.32]); else { p.legL = part('leg', node(root, 0.1, 0.46, 0), legs); p.legR = part('leg', node(root, -0.1, 0.46, 0), legs); }
    if (hat) p.hat = part(hat, node(head, 0, 0.3, 0), hatC);
    if (beard) part('beard', node(head, 0, 0.12, 0.17), beard);
    folk.push(p); folkOf.set(root, i);
    return p;
  }
  const L = (p, up, out = 0.12) => p.armL.rotation.set(-up, 0, out), R = (p, up, out = 0.12) => p.armR.rotation.set(-up, 0, -out); // up: 0 hanging, 1.57 forward, 3.1 overhead
  function stand(p, t, dt) { // everybody's resting pose; act() then adds to it
    p.hop = Math.max(0, p.hop - dt); p.cheer = Math.max(0, p.cheer - dt);
    const c = clamp01(p.cheer * 2), b = Math.sin(t * 1.9 + p.ph), w = p.walk;
    p.root.position.set(p.x, p.y + Math.abs(Math.sin(p.hop * 7.5)) * 0.42 * Math.min(1, p.hop * 3) + c * Math.abs(Math.sin(t * 7 + p.ph)) * 0.18, p.z); p.root.rotation.set(0, p.ry, 0);
    p.body.position.y = 0.46 + b * 0.008 + (w ? Math.abs(Math.sin(p.stride || 0)) * 0.03 * w : 0); p.body.rotation.set(w * 0.07, Math.sin(t * 0.6 + p.ph) * 0.06, w ? Math.sin(p.stride || 0) * 0.05 * w : 0);
    p.head.rotation.set(-c * 0.2, Math.sin(t * 0.45 + p.ph * 2) * 0.35 * (1 - w), 0);
    const sw = w ? Math.sin(p.stride || 0) * 0.65 * w : 0;
    if (p.legL) { p.legL.rotation.set(-sw, 0, 0); p.legR.rotation.set(sw, 0, 0); }
    L(p, lerp(sw * 0.8 + 0.05, 2.7 + Math.sin(t * 9 + p.ph) * 0.35, c), 0.14 + c * 0.25); R(p, lerp(-sw * 0.8 + 0.05, 2.7 - Math.sin(t * 9 + p.ph) * 0.35, c), 0.14 + c * 0.25);
  }
  const face = (p, ry, dt, rate = 6) => { p.ry += (mod(ry - p.ry + Math.PI, TAU) - Math.PI) * ease(rate, dt); };
  function walkTo(p, x, z, v, dt) { // take a step towards a place; true when there
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    if (d < 0.08) { p.walk = Math.max(0, p.walk - dt * 5); return true; }
    const k = Math.min(v * dt, d); p.x += (dx / d) * k; p.z += (dz / d) * k; face(p, Math.atan2(dx, dz), dt, 9); p.walk = Math.min(1, p.walk + dt * 5); p.stride = (p.stride || 0) + dt * v * 4.6 / p.size;
    return false;
  }
  const pole = (parent, color, r, len, x = 0, y = 0, z = 0) => part('pole', node(parent, x, y, z), color, [r, len, r]); // stands up along +y
  const span = (o, ax, ay, az, bx, by, bz, r) => { wq.set(bx - ax, by - ay, bz - az); const l = wq.length() || 1; o.position.set(ax, ay, az); o.quaternion.setFromUnitVectors(UP, wq.divideScalar(l)); o.userData.s[0] = o.userData.s[2] = r; o.userData.s[1] = l; };

  // the drawbridge and its two guards
  const bridge = (() => {
    const g = []; for (let i = 0; i < 8; i++) g.push(slab(jit(WOOD, 0.1), 2.1, 0.12, 0.35, 0, 0, 0.2 + i * 0.37)); for (const s of [-1, 1]) g.push(slab(IRON, 0.12, 0.05, 2.9, s * 0.85, 0.07, 1.45), slab(WOOD2, 0.14, 0.12, 2.9, s * 0.7, -0.1, 1.45));
    const h = heap(); h.add(disc(ROSE, 0.85, 12, 0, 0, 0)); snail(h, 1.1, 0, 0, 0.01); for (const q of h.list) q.rotateX(Math.PI / 2).translate(0, -0.18, 1.6); // the badge underneath, seen when it is up
    const m = mk(mergeGeometries([...g, ...h.list]), clothMat, true, true); m.position.set(GATE.x, 0.1, GATE.z + 0.05);
    return Object.assign(m, { up: 0, to: 0, wait: 0, rider: 0 });
  })();
  const grate = (() => { const g = []; for (let i = 0; i < 6; i++) g.push(rod('#5d5a6c', 0.055, 0.055, [-0.88 + i * 0.35, 0.15, 0], [-0.88 + i * 0.35, 2.65, 0], 4), spike('#5d5a6c', 0.06, [-0.88 + i * 0.35, 0.16, 0], [-0.88 + i * 0.35, -0.06, 0], 4)); for (let i = 0; i < 5; i++) g.push(slab('#6d6a7c', 2.0, 0.08, 0.07, 0, 0.35 + i * 0.52, 0)); const m = mk(mergeGeometries(g), clothMat, true, false); m.position.set(GATE.x, 2.4, GATE.z - 0.35); return m; })();
  const chains = [pole(rig, '#6d6a7c', 0.035, 1), pole(rig, '#6d6a7c', 0.035, 1)];
  const guards = [[-0.75, 4.75], [2.75, 4.75]].map(([x, z], i) => {
    const p = person(x, 0, z, 0, { tunic: i ? TEAL : ROSE, legs: '#6a6478', hat: 'helm' }), sp = pole(rig, WOOD2, 0.035, 1.9); p.spear = sp;
    p.act = (t) => { const s = clamp01(p.salute || 0); R(p, 0.9, 0.35); L(p, lerp(0.05, 2.5, s), lerp(0.14, 0.5, s)); wr.set(-0.36, 0, 0.26).applyAxisAngle(UP, p.ry); sp.position.set(p.root.position.x + wr.x, p.root.position.y, p.root.position.z + wr.z); };
    return p;
  });
  // two more walk the battlements
  const wallers = [WALLS[0], WALLS[5]].map((w, i) => {
    const p = person(w.ax, w.y, w.az, 0, { tunic: i ? ROSE : TEAL, legs: '#6a6478', hat: 'helm' }), sp = pole(rig, WOOD2, 0.035, 1.8);
    p.k = 0.3 + i * 0.3; p.dir = 1; p.stun = 0;
    p.act = (t, dt) => {
      if (p.stun > 0) { p.stun -= dt; p.walk = 0; p.body.rotation.z = Math.sin(t * 9) * 0.14; p.hat.position.y = 0.3 - 0.2 * clamp01(p.stun); L(p, 1.6 + Math.sin(t * 8) * 0.4, 0.7); R(p, 1.6 - Math.sin(t * 8) * 0.4, 0.7); if (p.stun <= 0) p.hat.position.y = 0.3; } else if (p.pause > 0) { p.pause -= dt; p.walk = Math.max(0, p.walk - dt * 5); face(p, Math.atan2(w.dz * w.side, -w.dx * w.side), dt, 3); } else {
        p.k += p.dir * dt * 0.75 / w.L; p.walk = 1; p.stride = (p.stride || 0) + dt * 4; if (p.k > 0.82) { p.k = 0.82; p.dir = -1; p.pause = 2.5; } if (p.k < 0.2) { p.k = 0.2; p.dir = 1; p.pause = 2; }
        face(p, Math.atan2(w.dx * p.dir, w.dz * p.dir), dt, 5);
      }
      p.x = lerp(w.ax, w.bx, p.k); p.z = lerp(w.az, w.bz, p.k); R(p, 0.9, 0.35); wr.set(-0.36, 0, 0.26).applyAxisAngle(UP, p.ry); sp.position.set(p.x + wr.x, w.y, p.z + wr.z);
    };
    return p;
  });
  for (const w of WALLS) w.side = Math.sign(((w.ax + w.bx) / 2 - K.x) * w.dz - ((w.az + w.bz) / 2 - K.z) * w.dx) || 1;
  // trumpeters on the gatehouse roof
  const trumpets = [-0.62, 0.62].map((dx, i) => { const p = person(GATE.x + dx, 5.2, 0.75, 0, { tunic: i ? TEAL : ROSE, legs: '#f2e4d0', hat: 'cap', hatC: GOLD }); p.horn = part('horn', node(p.body, 0, 0.5, 0.2, 0, TINY), i ? ROSE : TEAL); p.blow = 0; p.act = (t, dt) => { p.toot = Math.max(0, (p.toot || 0) - dt); p.blow += ((p.toot > 0 ? 1 : 0) - p.blow) * ease(8, dt); const k = p.blow; p.horn.scale.setScalar(Math.max(TINY, k)); p.horn.rotation.x = lerp(0.9, -0.32, k) + Math.sin(t * 17) * 0.03 * k; R(p, lerp(0.05, 1.75, k), 0.1); L(p, lerp(0.05, 1.55, k), 0.1); p.head.rotation.x = -0.12 * k; if (k > 0.5) p.head.rotation.y = 0; }; return p; });
  // the king and queen on their balcony
  const king = person(BALC.x - 0.55, BALC.y, BALC.z + 0.25, 0, { tunic: '#b8325e', hat: 'crown', beard: '#f3e6d2', robe: 1, s: 1.12, skin: '#ffd3ae' }), queen = person(BALC.x + 0.5, BALC.y, BALC.z + 0.25, 0, { tunic: '#2f8f98', hat: 'crown', robe: 1, s: 1.06, skin: '#8a5638' });
  king.act = queen.act = null;
  for (const [i, p] of [king, queen].entries()) p.act = (t, dt) => {
    p.jig = Math.max(0, (p.jig || 0) - dt); const k = clamp01(p.jig * 1.5), w = Math.sin(t * 5.5 + i * 2);
    if (k > 0) { const a = t * 3 + i * Math.PI, bx = BALC.x, r = 0.5; p.root.position.set(lerp(p.x, bx + Math.cos(a) * r, k), p.y + Math.abs(Math.sin(t * 8)) * 0.16 * k, lerp(p.z, BALC.z + 0.1 + Math.sin(a) * 0.32, k)); p.root.rotation.y = -a * k; L(p, 1.6 * k, 0.5); R(p, 1.6 * k, 0.5); } else if (Math.sin(t * 0.5 + i * 1.3) > 0.1) { L(p, 2.3 + w * 0.12, 0.35 + w * 0.22); } // the royal wave
    p.hat.position.y = 0.3 - (p.slip || 0) * 0.2; p.hat.rotation.z = (p.slip || 0) * 0.35; p.slip = Math.max(0, (p.slip || 0) - dt * 0.35);
  };
  // the crowd along the rope, in two groups with the road between them
  const crowd = [-4.7, -3.5, -2.6, -1.3, 3.1, 4.4, 5.3, 6.6, 7.9].map((x, i) => person(x, 0, 6.15 + (i % 2) * 0.12, 0, { tunic: ['#6f9fd8', '#e88a4a', '#8ac46a', '#c07ad0', '#f0c04a', '#e0607a', '#58b0a8', '#a88860', '#d88ab0'][i], legs: ['#5a4a6a', '#7a5a40', '#4a5a7a'][i % 3], hat: i % 3 === 1 ? null : 'cap', hatC: ['#7a4f8c', '#c94f5a', '#e3b750', '#4f7fb0', '#8a5f3e'][i % 5], robe: i % 4 === 2, s: i === 2 || i === 6 ? 0.72 : 1 + (i % 3) * 0.05 }));
  // walkers going about their day; they wait when the bridge is up
  const ROUTES = [[[1, 0.1], [1, 5.2], [-6.4, 5.7], [-11.6, 6.8], [-12.0, 9.4]], [[1, 0.1], [1, 5.2], [10.8, 5.0], [13.2, 6.6], [12.0, 12.2]], [[-19.4, 8.6], [-15.4, 5.5], [-11.8, 6.4], [-11.0, 13.6]]];
  const walkers = ROUTES.map((path, i) => {
    const p = person(path[0][0], 0, path[0][1], 0, { tunic: ['#7fae5a', '#d88a4a', '#8a78c8'][i], hat: 'cap', hatC: ['#c96a4a', '#f6e8cc', '#e3b750'][i], robe: i === 1, s: [1, 0.98, 1.05][i] });
    p.at = 1 + i % 2; p.dir = 1; p.x = path[p.at][0]; p.z = path[p.at][1]; p.basket = part('bits', node(p.body, 0, 0.62 + (i === 1 ? 0.5 : -0.4), i === 1 ? 0 : 0.34), STRAW, [0.24, 0.13, 0.24]);
    p.act = (t, dt) => {
      const onIt = p.z > 0.9 && p.z < 4.5 && Math.abs(p.x - 1) < 1.2, [tx, tz] = path[p.at];
      p.y += ((p.z < 4.4 && Math.abs(p.x - 1) < 1.3 ? 0.17 : 0) - p.y) * ease(14, dt);
      if (p.pause > 0) { p.pause -= dt; p.walk = Math.max(0, p.walk - dt * 5); } else if (i < 2 && !onIt && (bridge.to || bridge.up > 0.02) && ((tz < 1 && p.z < 5.5) || p.z < 0.9)) { p.walk = 0; L(p, 2.6 + Math.sin(t * 9) * 0.3, 0.3); } else if (walkTo(p, tx, tz, onIt && bridge.to ? 3.4 : 1.05, dt)) {
        if (p.at === path.length - 1 || p.at === 0) { p.dir *= -1; p.pause = p.at ? 3 : 1.5; } p.at += p.dir;
      }
      if (i === 1) R(p, 2.9, 0.1); else { L(p, 1.1, -0.1); R(p, 1.1, -0.1); }
    };
    return p;
  });
  // archers with a target across the field
  const archers = [-1.3, 0, 1.3].map((dx, i) => {
    const p = person(RANGE.x + dx, 0, RANGE.z + (i === 1 ? 0.4 : 0), 0, { tunic: '#6f9a4a', legs: '#6b4f3a', hat: 'cap', hatC: ['#4f7a3a', '#c94f5a', '#e3b750'][i] });
    p.ry = p.aim = Math.atan2(TARGET.x - p.x, TARGET.z - p.z); p.bow = node(p.body, 0.1, 0.45, 0.48); for (const s of [0.42, Math.PI - 0.42]) pole(p.bow, WOOD, 0.028, 0.66).rotation.x = -s; p.pull = 0; p.act = (t) => { const k = p.pull; L(p, 1.5, -0.12); R(p, lerp(0.8, 1.55, k), lerp(0.1, 0.35, k)); p.armR.position.z = -0.18 * k; p.body.rotation.y = 0; p.head.rotation.y = 0; p.bow.rotation.x = lerp(0.5, 0, k); };
    return p;
  });
  const arrows = Array.from({ length: 12 }, () => part('arrow', node(rig, 0, -9, 0), '#ffffff'));
  // cook with a marshmallow on a very long fork; wizard; jester; smith; stallholders; catapult crew; the strong one
  const cook = person(COOK.x, COOK.y, COOK.z, 0, { tunic: '#ffffff', legs: '#7a8aa0', hat: 'cap', hatC: '#ffffff', beard: '#b5673a', s: 1.12 });
  const fork = pole(rig, IRON, 0.04, 2), mallow = part('bits', node(rig, COOK.x, 9, COOK.z), '#ffffff', [0.3, 0.27, 0.3]); cook.up = 0; cook.puff = 1;
  cook.act = (t, dt) => { cook.up += ((cook.want || 0) - cook.up) * ease(4, dt); const k = cook.up, a = PERCH.ry + Math.PI; face(cook, lerp(a - 0.8, a, k), dt); R(cook, lerp(1.0, 2.0, k), 0.05); L(cook, lerp(0.7, 1.7, k), -0.1); const sx = Math.sin(cook.ry), sz = Math.cos(cook.ry), h = COOK.y + 0.95; span(fork, cook.x + sx * 0.2, h, cook.z + sz * 0.2, cook.x + sx * lerp(0.5, -0.36, k), h + lerp(1.0, 2.85, k), cook.z + sz * lerp(0.5, -0.36, k), 0.035); if (cook.gone) return; mallow.position.set(cook.x + sx * lerp(0.52, -0.4, k), h + lerp(1.12, 3.0, k) + (cook.puff - 1) * 0.2, cook.z + sz * lerp(0.52, -0.4, k)); mallow.scale.setScalar(cook.puff); };
  const wizard = person(WIZ.x + 0.5, 8.7, WIZ.z + 1.85, 0.4, { tunic: '#6a58b8', hat: 'pointy', beard: '#e8ecf4', robe: 1, skin: '#ffd3ae' }), staff = pole(rig, WOOD, 0.04, 1.6), orb = part('bits', node(rig), '#8affd0', [0.15, 0.15, 0.15]); wizard.cast = 0;
  wizard.act = (t, dt) => { wizard.cast = Math.max(0, wizard.cast - dt); const k = clamp01(wizard.cast * 2), w = Math.sin(t * 14) * 0.3 * k; R(wizard, lerp(0.9, 2.5, k) + w, 0.2); L(wizard, lerp(0.2, 2.2, k) - w, 0.3); const sx = Math.sin(wizard.ry), sz = Math.cos(wizard.ry), x = wizard.x - sz * 0.32 + sx * 0.3, z = wizard.z + sx * 0.32 + sz * 0.3, y = wizard.y + k * 0.7; span(staff, x, y, z, x + sx * 0.35 * k, y + 1.55, z + sz * 0.35 * k, 0.04); orb.position.set(x + sx * 0.35 * k, y + 1.65, z + sz * 0.35 * k); orb.scale.setScalar(1 + k * 0.7 + Math.sin(t * 3) * 0.08); };
  const jester = person(JEST.x, 0, JEST.z, 0, { tunic: '#e0508a', legs: '#2f9aa0', hat: 'jester', s: 1.1, skin: '#e0a070' }); jester.go = 0; jester.sit = 0;
  const juggle = Array.from({ length: 5 }, (_, i) => part('bits', node(rig, JEST.x, 1, JEST.z), PARTY[i], [0.13, 0.13, 0.13]));
  jester.act = (t, dt) => { // balls run on one clock so that every throw is caught
    const g = jester, k = g.sit; g.clock = (g.clock || 0) + dt * (1.0 + g.go * 0.9);
    g.root.position.y = -0.32 * k; g.body.rotation.x = -0.15 * k; if (g.legL) { g.legL.rotation.x = lerp(Math.sin(t * 3) * 0.1, -1.5, k); g.legR.rotation.x = lerp(-Math.sin(t * 3) * 0.1, -1.5, k); g.legL.rotation.z = 0.25 * k; g.legR.rotation.z = -0.25 * k; }
    L(g, lerp(1.15 + Math.sin(g.clock * 6) * 0.25, 0.3, k), 0.1 + 0.5 * k); R(g, lerp(1.15 - Math.sin(g.clock * 6) * 0.25, 0.3, k), 0.1 + 0.5 * k); g.head.rotation.x = -0.3 * (1 - k); g.head.rotation.y = 0;
    if (g.loose) return;
    const top = 1.0 + g.go * 1.5; juggle.forEach((o, i) => { const u = mod(g.clock * 0.72 / (1 + g.go * 0.25) + i / 5, 1), s = u < 0.5 ? 1 : -1, q = mod(u * 2, 1); o.position.set(g.x + lerp(s * 0.36, -s * 0.36, q), 0.85 + 4 * q * (1 - q) * top, g.z + 0.42); o.scale.setScalar(1); });
  };
  const at2 = (o, x, z) => [o.x + Math.cos(o.ry) * x + Math.sin(o.ry) * z, o.z - Math.sin(o.ry) * x + Math.cos(o.ry) * z];
  const AN = at2(FORGE, 0.5, 0.5), smith = (() => { const [x, z] = at2(FORGE, -0.3, 0.55); return person(x, 0, z, FORGE.ry + Math.PI / 2, { tunic: '#7a5238', legs: '#4a4a58', beard: '#3a2a26', s: 1.2, skin: '#b5744a' }); })();
  pole(smith.armR, WOOD, 0.035, 0.5, 0, -0.44, -0.08).rotation.x = Math.PI / 2; part('bits', node(smith.armR, 0, -0.44, 0.42), '#6d7084', [0.11, 0.18, 0.11]); const bar = part('bits', node(rig, AN[0], 0.87, AN[1], FORGE.ry), '#ff9a3c', [0.3, 0.05, 0.08]); smith.beat = 0;
  smith.act = (t, dt) => { const v = 0.55 + (smith.fast || 0) * 1.1, was = smith.beat; smith.beat = mod(was + dt * v, 1); const b = smith.beat, up = smith.show ? 1.2 : b < 0.7 ? smoothstep(0, 0.6, b) * 1.5 + 0.95 : lerp(2.45, 0.95, smoothstep(0.7, 0.8, b)); R(smith, up, 0.05); L(smith, 1.0, 0.0); smith.body.rotation.x = 0.12 + (b > 0.7 && !smith.show ? 0.14 : 0); smith.body.rotation.y = -0.1; if (!smith.show && was < 0.8 && b >= 0.8) smith.hit(); };
  const sellers = STALLS.map(([x, z, ry], i) => { const [a, b] = at2({ x, z, ry }, 0.2, -0.35); return person(a, 0, b, ry, { tunic: ['#f0a04a', '#7f6ac0'][i], hat: 'cap', hatC: ['#f6e8cc', '#c94f5a'][i], beard: i ? null : '#8a5a3a', robe: 1, s: 1.02 }); });
  const fruit = STALLS.flatMap(([x, z, ry], q) => Array.from({ length: 9 }, (_, i) => { const [a, b] = at2({ x, z, ry }, -0.95 + (i % 5) * 0.46 + (i > 4 ? 0.22 : 0), i > 4 ? -0.02 : 0.28), r = q ? 0.15 : 0.16, o = part('bits', node(rig, a, 0.92 + r, b), q ? ['#e8c070', '#d89a4a', '#f0d490'][i % 3] : ['#ff5a4a', '#8ad04a', '#ffa53a', '#c05ad0'][i % 4], q ? [r * 1.5, r * 0.8, r] : [r, r, r]); o.userData.h = { x: a, y: 0.92 + r, z: b, q, i }; return o; }));
  const crew = [[-1.25, -0.9], [1.3, -0.3]].map(([x, z], i) => person(CATA.x + x, 0, CATA.z + z, 0, { tunic: ['#c9704a', '#5a88c0'][i], legs: '#5a4a40', hat: 'helm', hatC: '#e8dcc8', s: [1.05, 0.92][i] }));
  const strong = person(ANVIL.x - 1.5, 0, ANVIL.z + 0.2, 0.6, { tunic: '#e8a83a', legs: '#7a4f8c', beard: '#d8703a', s: 1.25, skin: '#ffd3ae' });

  // ---------------------------------------------------------- limbs worked by where the foot should be
  function reach(l, tx, ty, tz) { // target relative to the hip
    const { a, b, L1, L2, knee } = l, d = Math.min(Math.hypot(tx, ty, tz), (L1 + L2) * 0.999), al = Math.acos(clamp01((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))), ga = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))));
    const x = Math.atan2(-tz, -ty) - knee * al, k = knee * (Math.PI - ga); a.rotation.set(x, 0, Math.asin(Math.max(-1, Math.min(1, tx / d)))); b.rotation.set(k, 0, 0); if (l.c) l.c.rotation.set((l.toe || 0) - x - k, 0, 0);
  }
  function limb(parent, x, y, z, L1, L2, r, knee, color, end) { const a = node(parent, x, y, z), b = node(a, 0, -L1, 0), l = { a, b, x, y, z, L1, L2, knee }; part('limb', a, color, [r, L1, r * 1.1]); part(end === 'hoof' ? 'hoof' : 'limb', b, color, [r * 0.7, L2, r * 0.7]); if (end === 'paw') l.c = part('paw', node(b, 0, -L2, 0), color, [r * 1.15, r * 1.15, r * 1.15]); return l; }
  // four-legged farm animals: little legs that swing as they walk
  const farm = [];
  function critter(kind, x, z, ry, s, color, legC, act) { const root = node(rig, x, heightAt(x, z), z, ry, s), body = part(kind, node(root, 0, 0.5, 0), color), o = { kind, root, body, x, z, ry, s, hx: x, hz: z, hop: 0, walk: 0, stride: 0, ph: farm.length * 2.1, nextMove: 2 + farm.length, tx: x, tz: z, act, legs: [] }; for (const [a, b] of [[0.2, 0.25], [-0.2, 0.25], [0.2, -0.25], [-0.2, -0.25]]) o.legs.push(part('limb', node(root, a, 0.42, b), legC, [0.075, 0.42, 0.075])); farm.push(o); return o; }
  const sheep = [[14.4, 9.6 + 3.6], [21.5, 5.2], [22.6, 1.6], [-4, -20], [1.5, -21.5], [6, -19.4], [CATA.x + 1.9, CATA.z + 1.6]].map(([x, z], i) => critter('sheep', x, z, i * 1.3, [1, 1.05, 0.95, 1.1, 0.9, 1, 1.05][i], i === 2 ? '#6b5a68' : '#ffffff', '#4a3a44'));
  const pigs = [[-17.4, 10.6], [-16.2, 11.9], [-11.2, -18.2]].map(([x, z], i) => critter('pig', x, z, 1 + i, [1, 0.7, 1.05][i], ['#ffaeb8', '#ffbfc4', '#f0a0a8'][i], '#e8929c'));
  const hens = [[-6.8, 14.6], [-5.6, 11.9], [3.2, 14.6], [-15.6, 9.0], [12.4, 11.9]].map(([x, z], i) => { const o = part('hen', node(rig, x, 0, z, i * 1.4), ['#ffffff', '#e8a060', '#fff0d0', '#c97a4a', '#ffffff'][i]); return { o, x, z, hx: x, hz: z, ry: i * 1.4, ph: i * 1.9, hop: 0, tx: x, tz: z, wait: i }; });
  const spare = Array.from({ length: 11 }, (_, i) => part('hen', node(rig, 0, -9, 0, 0, TINY), i % 2 ? '#ffffff' : '#ffd8a0')); // for the wizard's mistakes and for chimneys
  const frogs = Array.from({ length: 10 }, (_, i) => ({ o: part('frog', node(rig, 0, -9, 0, 0, TINY), i % 3 ? '#7fd05a' : '#5ac8a0'), i, on: 0, x: 0, y: 0, z: 0, vy: 0, ry: 0 }));

  // ---------------------------------------------------------- the two knights and their horses, on one long loop round the rail
  const STR = LIST.x1 - LIST.x0, LAP = STR * 2 + TAU * LIST.w, HALF = LAP / 2;
  function lane(s, o) { // where the loop is, s metres along it; both long sides are ridden with the rail on the left
    s = mod(s, LAP); const w = LIST.w;
    if (s < STR) { o.x = LIST.x0 + s; o.z = LIST.z + w; o.ry = Math.PI / 2; } else if (s < HALF) { const a = Math.PI / 2 - (s - STR) / w; o.x = LIST.x1 + Math.cos(a) * w; o.z = LIST.z + Math.sin(a) * w; o.ry = a; } else if (s < HALF + STR) { o.x = LIST.x1 - (s - HALF); o.z = LIST.z - w; o.ry = -Math.PI / 2; } else { const a = -Math.PI / 2 - (s - HALF - STR) / w; o.x = LIST.x0 + Math.cos(a) * w; o.z = LIST.z + Math.sin(a) * w; o.ry = a; }
    return o;
  }
  const riders = [[ROSE, '#a9683e', '#5a3626'], [TEAL, '#ece4e6', '#8f8396']].map(([c, coat, dark], i) => {
    const root = node(rig, 0, 0, 0, 0, 1.06), body = node(root, 0, 1.42, 0), neck = part('mane', node(body, 0, 0.12, 0.72), coat), tail = part('limb', node(body, 0, 0.16, -0.9), dark, [0.13, 0.85, 0.13]);
    const r = { i, root, body, neck, tail, s: i * HALF, v: 0, phase: i * 0.4, amp: 0, g: 0, spin: 0, spinTo: 0, giggle: 0, legs: [], c };
    part('horse' + i, body, '#ffffff');
    for (const [z, knee, off, goff] of [[-0.68, -1, 0, 0], [-0.68, -1, 0.5, 0.12], [0.62, 1, 0.25, 0.42], [0.62, 1, 0.75, 0.55]]) { const l = limb(root, (r.legs.length % 2 ? -1 : 1) * 0.2, 1.32, z, 0.62, 0.7, 0.14, knee, coat, 'hoof'); l.off = off; l.goff = goff; r.legs.push(l); }
    const k = r.man = node(body, 0, 0.4, -0.08); part('torso', k, c, [1.12, 1, 1.12]); r.helm = part('great', node(k, 0, 0.52, 0), c); r.armL = part('arm', node(k, 0.2, 0.45, 0), '#b9bccb'); r.armR = part('arm', node(k, -0.2, 0.45, 0), '#b9bccb'); r.lance = part('lance', node(k, -0.3, 0.16, 0.1), i ? '#bff0f0' : '#ffd0de'); r.low = 0;
    for (const s of [-1, 1]) { const l = part('leg', node(body, s * 0.3, 0.34, 0), '#b9bccb', [1.15, 1.25, 1.15]); l.rotation.set(-0.45, 0, s * 0.3); }
    return r;
  });
  const joust = { on: 0, p: 0, hit: false, wait: 5 };
  const lp = { x: 0, z: 0, ry: 0 };
  function stepRider(r, t, dt) {
    lane(r.s, lp); r.root.position.set(lp.x, 0, lp.z); r.root.rotation.y = lp.ry;
    const g = r.g += (smoothstep(2.2, 5, r.v) - r.g) * ease(5, dt), S = lerp(0.72, 1.7, g), duty = lerp(0.62, 0.36, g); r.amp += (clamp01(r.v / 0.9) - r.amp) * ease(7, dt);
    r.phase = mod(r.phase + (r.v / 1.06) * duty / S * dt, 1);
    const w = r.phase * TAU, idle = 1 - r.amp;
    for (const l of r.legs) { const p = mod(r.phase + lerp(l.off, l.goff, g), 1); let z, y = 0; if (p < duty) z = S * (0.5 - p / duty); else { const k = (p - duty) / (1 - duty); z = S * (smoothstep(0, 1, k) - 0.5); y = Math.sin(k * Math.PI) * lerp(0.24, 0.42, g); } const paw = idle * (l === r.legs[2] && Math.sin(t * 0.7 + r.i * 2) > 0.86 ? Math.abs(Math.sin(t * 5)) * 0.3 : 0); reach(l, 0, -l.y + (y * r.amp + paw + 0.04), z * r.amp + paw * 0.8); }
    r.body.position.y = 1.42 + r.amp * (Math.sin(w * (g > 0.5 ? 1 : 2) + 1) * lerp(0.03, 0.12, g)); r.body.rotation.x = r.amp * g * Math.sin(w + 2.4) * 0.11;
    r.neck.rotation.x = 0.06 + r.amp * Math.sin(w * (g > 0.5 ? 1 : 2) + 0.4) * lerp(0.07, 0.16, g) + g * 0.28 + idle * Math.max(0, Math.sin(t * 0.5 + r.i * 3)) ** 6 * 0.5; r.neck.rotation.y = idle * Math.sin(t * 0.4 + r.i) * 0.2;
    r.tail.rotation.set(0.28 + g * 0.75 + Math.sin(w) * 0.12 * r.amp, 0, Math.sin(t * 2.2 + r.i) * 0.2);
    r.spin += (r.spinTo - r.spin) * ease(5, dt); r.giggle = Math.max(0, r.giggle - dt); const j = clamp01(r.giggle);
    r.man.rotation.set(0.1 * g - j * 0.25 + Math.sin(w + 1) * 0.08 * g, r.spin, Math.sin(t * 16) * 0.14 * j); r.man.position.y = 0.4 + Math.abs(Math.sin(w)) * 0.05 * r.amp; r.helm.rotation.set(-j * 0.3, Math.sin(t * 0.7 + r.i * 2) * 0.3 * idle, 0);
    r.lance.rotation.set(lerp(-1.42, -0.06, r.low), 0.24 * r.low, 0); r.armR.rotation.set(lerp(-0.7, -0.85, r.low), 0, 0.05); r.armL.rotation.set(-0.95 - j * Math.abs(Math.sin(t * 9)) * 0.9, 0, 0.1);
  }
  function stepJoust(t, dt) {
    if (joust.on) {
      const p = joust.p, v = p < 9 ? Math.min(7.6, 1.2 + Math.sqrt(p) * 2.7) : p < STR ? lerp(7.6, 1.7, smoothstep(10, STR - 0.6, p)) : Math.max(0.35, 1.7 * smoothstep(HALF + 0.05, HALF - 0.9, p));
      joust.p = Math.min(HALF, p + v * dt);
      for (const r of riders) { r.v = v; r.s = joust.from + r.i * HALF + joust.p; r.low += ((p > 1.5 && p < STR / 2 + 0.4 ? 1 : 0) - r.low) * ease(4, dt); }
      if (!joust.hit && joust.p > STR / 2 - 1.1) { joust.hit = true; tickle(); }
      if (joust.p >= HALF - 0.01) { joust.on = 0; joust.from += HALF; joust.wait = 11 + Math.random() * 5; for (const r of riders) { r.v = 0; r.s = joust.from + r.i * HALF; r.spinTo = 0; } }
    } else { if (sleepy < 0.5) joust.wait -= dt; if (joust.wait < 0) charge(false); }
    for (const r of riders) stepRider(r, t, dt);
  }
  joust.from = 0;

  // ---------------------------------------------------------- dragons. Four wings each, like a moth: a fore wing in two pieces and a hind wing
  const TAPER = 0.87, W0 = '#ffffff', eyes = [];
  function dragon(color, stripe, s, big, look) {
    const root = node(rig, 0, 0, 0, 0, s), body = part('dbody', node(root, 0, 1.25, 0), color), d = { root, body, s, neck: [], tail: [], wings: [], legs: [], fold: 1, flap: 0, amp: 0, sit: 1, nap: 0, air: 0, jawOpen: 0, yaw: 0, nod: 0, puff: 0, wag: 0, blink: 0, big, stretch: 0 };
    let p = body, r = 0.38, l = 0.5; const nn = 6;
    for (let i = 0; i < nn; i++) { p = part('seg', node(p, 0, i ? 0 : 0.3, i ? l : 1.42), i % 2 ? stripe : color, [r, r, l]); d.neck.push(p); r *= 0.93; }
    d.head = part('dhead', node(p, 0, 0, l, 0, big), color); d.jaw = part('djaw', node(d.head, 0, -0.1, 0.05), color);
    p = body; r = 0.44; l = 0.6; for (let i = 0; i < 8; i++) { p = part('seg', node(p, 0, 0, i ? l : -1.35, i ? 0 : Math.PI), i % 2 ? color : stripe, [r, r, l]); d.tail.push(p); r *= TAPER; } d.fan = part('fan', node(p, 0, 0, l), look);
    for (const sd of [-1, 1]) { const hold = node(body, sd * 0.42, 0.48, 0.55); hold.scale.x = sd; const a = part('wingA', node(hold), look), b = part('wingB', node(a, 2.5, 0, 0), look), h = part('wingC', node(hold, 0, -0.03, -0.5), look); d.wings.push({ sd, a, b, h }); }
    for (const [x, z, k, L1, L2, q] of [[0.55, -0.7, 1, 0.75, 0.68, 0.3], [-0.55, -0.7, 1, 0.75, 0.68, 0.3], [0.5, 0.95, -1, 0.62, 0.6, 0.22], [-0.5, 0.95, -1, 0.62, 0.6, 0.22]]) d.legs.push(limb(body, x, -0.15, z, L1, L2, q, k, stripe, 'paw'));
    for (const sd of [-1, 1]) { const o = part('eye', node(d.head, sd * 0.31, 0.26, 0.36, sd < 0 ? Math.PI + 0.85 : -0.85), W0, s < 0.6 ? [0.2, 0.22, 0.2] : [0.18, 0.2, 0.18]); eyes.push({ o, d }); }
    return d;
  }
  const clem = dragon('#f28a30', '#d9642c', 1.12, 1.12, '#ffffff'), pip = dragon(new THREE.Color(1.0, 0.47, 0.06), new THREE.Color(0.95, 0.3, 0.04), 0.44, 1.5, '#fff2c0');
  const NECK = { perch: [-0.75, -0.42, -0.12, 0.3, 0.5, 0.4], air: [-0.12, -0.12, 0.0, 0.08, 0.1, 0.08], nap: [0.5, 0.12, 0.02, -0.02, -0.08, -0.2], aim: [-0.69, -0.44, -0.02, 0.43, 0.8, 0.98] };
  const TAILP = { perch: [0.12, 0.35, 0.5, 0.4, 0.15, -0.1, -0.25, -0.35], ground: [0.32, 0.05, -0.05, -0.12, -0.15, -0.18, -0.2, -0.2], air: [0.0, 0.03, 0.0, -0.03, -0.03, -0.03, 0, 0] };
  function poseDragon(d, t, dt) {
    const A = d.air, N = d.nap, F = d.fold, n = Math.sin(t * 1.5) * (1 + N), aim = d.aim || 0, perch = 1 - A;
    d.flap += dt * (d.rate || 7.5); const f = Math.sin(d.flap), f2 = Math.sin(d.flap - 0.85), f3 = Math.sin(d.flap - 0.5), amp = d.amp;
    d.body.position.y = lerp(lerp(1.3, 0.72, N), 1.0, A) + (perch * n * 0.03) - A * f * amp * 0.22 - (d.crouch || 0) * 0.45; d.body.rotation.x = -(d.rear || 0) * 0.4; d.body.scale.setScalar(1 + (d.puff || 0) * 0.16 + perch * n * 0.012);
    for (let i = 0; i < 6; i++) { let x = lerp(NECK.perch[i], NECK.air[i], A); x = lerp(lerp(x, NECK.nap[i], N), NECK.aim[i], aim); d.neck[i].rotation.set(x + d.nod * 0.18 - (d.back || 0) * 0.28 * (i < 4 ? 1 : -0.8), lerp(d.yaw * 0.17 + Math.sin(t * 0.9 + i * 0.5) * 0.03, 0.5, N), 0); }
    d.head.rotation.set(d.nod * 0.25 + aim * 0.15 + N * 0.2, d.yaw * 0.2 + 0.25 * N, (d.tilt || 0)); d.jaw.rotation.x = 0.05 + d.jawOpen * 0.62;
    for (let i = 0; i < 8; i++) d.tail[i].rotation.set(lerp((d === pip ? TAILP.ground : TAILP.perch)[i], TAILP.air[i] + Math.sin(d.flap - 1 - i * 0.55) * 0.06 * (0.3 + amp), A), (i ? 0 : Math.PI) + Math.sin(t * (1.1 + d.wag * 5) - i * 0.5) * (0.06 + 0.1 * A + d.wag * 0.12) + N * 0.24 * perch, 0);
    d.fan.rotation.x = Math.sin(d.flap - 5) * 0.2 * A;
    const s = d.stretch; // a lazy stretch of the wings while sitting
    for (const w of d.wings) { const k = F * (1 - s); w.a.rotation.set(-0.75 * k, 1.32 * k, lerp(0.16 + amp * f * 0.95 + s * 0.8, -0.18, k)); w.b.rotation.set(0, lerp(0.0, 0.42, k), lerp(amp * f2 * 0.75 - 0.06, -0.12, k)); w.h.rotation.set(-0.7 * k, lerp(0, 0.72, k), lerp(0.1 + amp * f3 * 0.8 + s * 0.25, -0.22, k)); }
    const by = d.body.position.y; d.legs.forEach((l, i) => { const hind = i < 2, sx = i % 2 ? -1 : 1, st = d.steps ? Math.sin(t * 13 + (i === 0 || i === 3 ? 0 : Math.PI)) : 0; l.toe = A * (hind ? 1.1 : 0.9); reach(l, sx * lerp(0.08, 0.02, A), lerp(-(by - 0.15) + 0.2 + Math.max(0, st) * 0.25, hind ? -0.42 : -0.45, A), lerp((hind ? 0.12 : 0.1) + N * (hind ? 0.1 : 0.35) + st * 0.22, hind ? -1.1 : -0.6, A)); });
  }
  function mouth(d, out, dir) { d.head.updateWorldMatrix(true, false); const e = d.head.matrixWorld.elements, k = 1 / Math.hypot(e[8], e[9], e[10]); dir.set(e[8] * k, e[9] * k, e[10] * k); return out.set(0, -0.12, 1.0).applyMatrix4(d.head.matrixWorld); }

  // ---------------------------------------------------------- Burble, the snail in the moat
  const burble = { a: 0.75, dir: 1, up: 0.35, want: 0.35, gulp: 0, hide: 0, turn: 0, root: node(rig, 0, WATER_Y, 0, 0, 1.15) };
  burble.shell = part('shell', node(burble.root, 0, 0.1, -0.25), '#ffffff'); burble.neck = part('snail', node(burble.root, 0, -0.5, 0.75), '#ffffff');
  for (const sd of [-1, 1]) eyes.push({ o: part('eye', node(burble.neck, sd * 0.3, 2.42, 0.42, sd < 0 ? Math.PI + 0.9 : -0.9), '#ffffff', [0.17, 0.17, 0.17]), d: burble });

  // ---------------------------------------------------------- roofs that lift like lids, trees, flames
  const roofs = [];
  const roof = (x, y, z, r, h, color, turn = 0) => { const o = part('roof', node(rig, x, y, z, turn), color, [r, h, r]); o.userData.h = { x, y, z, hop: 0, spin: 0 }; roofs.push(o); return o; };
  roof(KEEP.x, 13.4, KEEP.z, 3.85, 5.0, SLATE); TOWERS.forEach(([x, z, r, h], i) => roof(x, h + 0.75, z, r + 0.62, 3.3 + (i % 2) * 0.5, [SLATE, '#b8587c', SLATE, '#3f7fa0'][i], i));
  const wizRoof = part('wizroof', node(rig, WIZ.x + 0.36, 10.75, WIZ.z), '#ffffff'); wizRoof.userData.h = { x: WIZ.x + 0.36, y: 10.75, z: WIZ.z, hop: 0 };
  const TREES = [[-19.4, 12.6, 1.0], [-22.8, 7.2, 1.2], [20.4, 10.4, 1.1], [17.6, 13.6, 0.8], [23.6, -3.4, 1.2], [22, -10.2, 1.0], [14.2, -17.4, 1.2], [8.8, -20.4, 1.0], [-1.6, -23.4, 1.2], [-7.6, -20.8, 1.0], [-19.4, -9.2, 1.1], [-20.8, -14.6, 1.2], [-24.6, -4.2, 1.1], [16.4, -21, 1.1], [-15.6, -20.8, 1.0], [26, 4.6, 1.1], [-9.6, -23, 0.9], [4.4, -25.4, 1.1]];
  const trees = TREES.map(([x, z, s], i) => { const o = part('tree', node(rig, x, heightAt(x, z) - 0.1, z, i * 2.2, s * 1.15), [new THREE.Color(1, 1, 1), new THREE.Color(1.25, 1.1, 0.75), new THREE.Color(0.8, 0.95, 1)][i % 3]); o.userData.shake = 0; return o; });
  for (const b of BEACONS) torches.push([b[0], 4.75, b[1], 2.1, 2]);
  const flames = torches.map(([x, y, z, s, kind], i) => { const o = part('flame', node(rig, x, y, z), '#ffffff'); o.userData.f = { s, kind: kind || 0, lit: kind === 1 ? 1 : 0, ph: i * 1.7, flare: 0 }; return o; });
  const beacons = flames.slice(-4), hearth = flames.find((f) => f.userData.f.kind === 1);

  // ---------------------------------------------------------- the catapult, the sword, and things that only turn up sometimes
  const cata = mk(mergeGeometries([...both((s) => [slab(WOOD, 0.22, 0.24, 3.2, s * 0.62, 0.42, 0), rod(WOOD2, 0.12, 0.1, [s * 0.62, 0.5, -0.8], [s * 0.55, 1.75, 0.1], 5), rod(WOOD2, 0.12, 0.1, [s * 0.62, 0.5, 0.95], [s * 0.55, 1.75, 0.1], 5), ...[-1.1, 1.1].map((z) => prep(new THREE.CylinderGeometry(0.42, 0.42, 0.16, 10), C('#a8784c')).rotateZ(Math.PI / 2).translate(s * 0.86, 0.42, z)), ...[-1.1, 1.1].map((z) => prep(new THREE.CylinderGeometry(0.13, 0.13, 0.2, 6), C(GOLD)).rotateZ(Math.PI / 2).translate(s * 0.87, 0.42, z))]), rod(IRON, 0.09, 0.09, [-0.75, 1.62, 0.1], [0.75, 1.62, 0.1], 6), slab(WOOD2, 1.4, 0.18, 0.2, 0, 0.45, 1.35), slab(WOOD2, 1.4, 0.18, 0.2, 0, 0.45, -1.35), slab(ROSE, 1.3, 0.4, 0.06, 0, 1.2, 0.62, -0.6)]), clothMat);
  cata.position.set(CATA.x, 0, CATA.z);
  const arm = mk(mergeGeometries([rod(WOOD, 0.11, 0.09, [0, 0, 0.9], [0, 0, -2.3], 6, false), slab('#8f94a4', 0.6, 0.6, 0.6, 0, -0.3, 1.0), slab(IRON, 0.66, 0.08, 0.66, 0, -0.02, 1.0), prep(new THREE.CylinderGeometry(0.46, 0.24, 0.26, 9, 1, false), C(WOOD2)).translate(0, 0.16, -2.5), prep(new THREE.CylinderGeometry(0.38, 0.38, 0.02, 9), C('#3d2a20')).translate(0, 0.3, -2.5)]), clothMat);
  cata.add(arm); arm.position.set(0, 1.62, 0.1); arm.rotation.x = -0.42; const COCKED = -0.42, AIM0 = Math.atan2(-1 - CATA.x, 3 - CATA.z); cata.rotation.y = AIM0;
  const shot = { on: false, n: 0 }, loadNode = part('bits', node(rig, 0, -9, 0), '#8fcf5a', [0.34, 0.3, 0.34]);
  const cake = part('cake', node(rig, 0, -9, 0, 0, TINY), '#ffffff'), splat = part('splat', node(rig, 0, -9, 0, 0, TINY), '#ffffff'), chute = part('chute', node(rig, 0, -9, 0, 0, TINY), '#ffffff'), cupcake = part('cupcake', node(rig, WIZ.x + 0.36, -9, WIZ.z, 0, TINY), '#ffffff');
  const anvil = part('anvil', node(rig, ANVIL.x, 0, ANVIL.z), '#ffffff'), sword = part('sword', node(anvil, 0, 1.0, 0), '#ffffff'), henCrown = part('crown', node(rig, 0, -9, 0, 0, TINY), '#ffffff');
  const pan = part('pan', node(rig, 0, -9, 0, 0, TINY), '#ffffff'), bucket = part('bits', node(rig, WELL.x, 0.75, WELL.z), '#a8784c', [0.24, 0.2, 0.24]), rope = pole(rig, '#e8d6b0', 0.03, 1);
  const apples = Array.from({ length: 6 }, () => ({ o: part('bits', node(rig, 0, -9, 0, 0, TINY), '#ff5a4a', [0.17, 0.17, 0.17]), on: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));

  // ---------------------------------------------------------- the parts themselves
  const W1 = '#ffffff', dim = (k) => new THREE.Color(k, k, k);
  const turned = (rows, n, cols) => { const pos = [], c = []; for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < n; j++) { const P = (q, k) => { const a = ((k + 0.5) / n) * TAU; return [Math.sin(a) * rows[q][0], rows[q][1], Math.cos(a) * rows[q][0]]; }, a = P(i, j), b = P(i, j + 1), e = P(i + 1, j), d = P(i + 1, j + 1), k = cols[i % cols.length], kk = typeof k === 'string' ? C(k) : k; pos.push(...a, ...b, ...d, ...a, ...d, ...e); c.push(kk, kk); } return raw(pos, (q, i) => c[i]); }; // [radius, height] from the bottom up
  build('torso', [turned([[0.28, -0.14], [0.21, 0.07], [0.22, 0.38], [0.09, 0.56]], 6, [dim(0.72), W1, dim(1.08)])]);
  build('head', [paint(prep(new THREE.SphereGeometry(0.235, 7, 4)).rotateY(TAU / 28).translate(0, 0.21, 0), () => C(W1)), ...both((s) => prep(new THREE.CircleGeometry(0.036, 6), C('#22161c')).scale(1, 1.35, 1).rotateY(s * 0.3).translate(s * 0.082, 0.25, 0.225)), gem(dim(0.9), 0.05, 0.05, 0.06, 0, 0.17, 0.23)]);
  build('arm', [prep(new THREE.CylinderGeometry(0.075, 0.062, 0.36, 5, 1, true), C(W1)).translate(0, -0.16, 0), gem(new THREE.Color(1.5, 1.35, 1.2), 0.08, 0.09, 0.08, 0, -0.4, 0)]);
  build('leg', [prep(new THREE.CylinderGeometry(0.085, 0.07, 0.4, 5, 1, true), C(W1)).translate(0, -0.2, 0), slab(dim(0.5), 0.13, 0.1, 0.24, 0, -0.41, 0.05)]);
  build('cap', [turned([[0.26, -0.04], [0.225, 0.02], [0.2, 0.13], [0.03, 0.2]], 7, [dim(0.7), W1, dim(1.1)])]);
  build('helm', [turned([[0.33, -0.06], [0.23, 0.01], [0.2, 0.12], [0.02, 0.22]], 8, ['#9da2b6', '#c8ccdc', '#dfe3f0'])]);
  build('great', [turned([[0.2, 0.0], [0.24, 0.02], [0.24, 0.24], [0.24, 0.3], [0.23, 0.44], [0.04, 0.54]], 8, [dim(0.9), dim(1.2), '#1c1822', dim(1.2), dim(1.5)]), ...[0, 1, 2].map((i) => gem(new THREE.Color(1.7, 1.7, 1.7), 0.07, 0.13, 0.15, 0, 0.62 - i * 0.05, -0.02 - i * 0.14)), slab(GOLD, 0.05, 0.2, 0.03, 0, 0.13, 0.235)]);
  build('crown', [turned([[0.19, -0.02], [0.22, 0.1]], 8, [GOLD]), ...[0, 1, 2, 3, 4].map((i) => spike('#ffd86a', 0.07, [Math.sin(i * 1.257) * 0.2, 0.08, Math.cos(i * 1.257) * 0.2], [Math.sin(i * 1.257) * 0.25, 0.26, Math.cos(i * 1.257) * 0.25], 4)), gem('#ff4f6d', 0.05, 0.05, 0.03, 0, 0.05, 0.22)]);
  build('jester', [turned([[0.25, -0.05], [0.24, 0.08], [0.08, 0.16]], 8, ['#ffd23c', '#2f9aa0']), ...[[0.45, 0.02, ROSE], [-0.45, 0.02, '#2f9aa0'], [0, -0.42, '#ffd23c']].flatMap(([x, z, c]) => [rod(c, 0.13, 0.08, [x * 0.2, 0.08, z * 0.3], [x * 0.75, 0.32, z * 0.75], 5), rod(c, 0.08, 0.03, [x * 0.75, 0.32, z * 0.75], [x * 1.15, 0.1, z * 1.15], 5), gem(GOLD, 0.07, 0.07, 0.07, x * 1.18, 0.05, z * 1.18)])]);
  build('pointy', [turned([[0.42, -0.05], [0.24, 0.0], [0.17, 0.3]], 8, ['#4a3a90', '#6a58b8']), rod('#6a58b8', 0.17, 0.09, [0, 0.29, 0], [0.05, 0.58, -0.08], 7), rod('#7a68c8', 0.09, 0.02, [0.05, 0.58, -0.08], [0.24, 0.72, -0.1], 6), gem('#ffe27a', 0.07, 0.07, 0.03, 0, 0.17, 0.22), gem('#8affd0', 0.05, 0.05, 0.03, 0.11, 0.05, 0.22)]);
  build('beard', [rod(W1, 0.17, 0.03, [0, 0.0, -0.02], [0, -0.3, 0.09], 6), ...both((s) => gem(dim(1.1), 0.1, 0.04, 0.05, s * 0.07, 0.03, 0.07))]);
  build('pole', [prep(new THREE.CylinderGeometry(1, 1, 1, 5, 1, true), C(W1)).translate(0, 0.5, 0), prep(new THREE.ConeGeometry(1.6, 0.09, 5), dim(1.5)).translate(0, 1.02, 0)]);
  build('horn', [rod(GOLD, 0.03, 0.05, [0, 0.02, 0.05], [0, 0.02, 0.85], 5), rod('#ffdc7a', 0.05, 0.17, [0, 0.02, 0.85], [0, 0.02, 1.1], 8), raw([0, 0, 0.25, 0, 0, 0.8, 0, -0.42, 0.25, 0, 0, 0.8, 0, -0.42, 0.8, 0, -0.42, 0.25, 0, -0.42, 0.25, 0, -0.42, 0.8, 0, -0.56, 0.52], () => C(W1))]);
  build('arrow', [rod('#c8935a', 0.025, 0.025, [0, 0, -0.7], [0, 0, 0], 4), prep(new THREE.CylinderGeometry(0.1, 0.05, 0.07, 6), C('#ff5a5a')).rotateX(Math.PI / 2).translate(0, 0, 0.02), ...[0, 1.57].map((a) => slab(ROSE, 0.2, 0.015, 0.2, 0, 0, -0.62).rotateZ(a))]); // sucker tips
  build('bits', [prep(new THREE.SphereGeometry(1, 7, 4), null)].map((g) => paint(g, (c) => dim(c.y > 0.6 ? 1.12 : c.y < -0.6 ? 0.82 : 1))));
  build('limb', [prep(new THREE.CylinderGeometry(1, 0.7, 1.02, 5, 1, true), C(W1)).translate(0, -0.5, 0), prep(new THREE.CylinderGeometry(0.4, 1, 0.24, 5, 1, true), dim(0.95)).translate(0, 0.12, 0)]);
  build('hoof', [prep(new THREE.CylinderGeometry(1, 0.7, 0.86, 6, 1, true), C(W1)).translate(0, -0.42, 0), prep(new THREE.CylinderGeometry(0.85, 1.25, 0.18, 6, 1, false), C('#4a3a3a')).translate(0, -0.92, 0.1)]);
  build('paw', [ball(W1, 1.0, 0.7, 1.15, 0, -0.1, 0.25), ...[-0.6, 0, 0.6].map((x) => spike('#6b4a6e', 0.24, [x, -0.3, 1.0], [x * 1.15, -0.62, 1.75], 4))]);
  build('sheep', [paint(prep(new THREE.SphereGeometry(1, 8, 5)).scale(0.38, 0.36, 0.52), () => dim(0.9 + rand() * 0.14)).translate(0, 0.18, 0), ball('#4a3a44', 0.15, 0.17, 0.24, 0, 0.36, 0.58), ball(W1, 0.17, 0.12, 0.16, 0, 0.53, 0.5), ...both((s) => [gem('#4a3a44', 0.16, 0.05, 0.08, s * 0.22, 0.4, 0.5), gem('#ffffff', 0.05, 0.06, 0.05, s * 0.1, 0.42, 0.74), gem('#161014', 0.028, 0.035, 0.03, s * 0.11, 0.42, 0.785)])]);
  build('pig', [loft([[-0.5, 0.08, 0.2, 0.2], [-0.2, 0.1, 0.33, 0.32], [0.25, 0.1, 0.32, 0.31], [0.5, 0.12, 0.22, 0.22], [0.68, 0.08, 0.12, 0.11]], 7, W1), ...both((s) => [spike(dim(0.86), 0.09, [s * 0.14, 0.28, 0.42], [s * 0.2, 0.42, 0.52], 3), gem('#2a1a20', 0.03, 0.04, 0.03, s * 0.12, 0.2, 0.6), gem('#a8606a', 0.025, 0.035, 0.02, s * 0.04, 0.08, 0.69)]), rod(dim(0.9), 0.03, 0.02, [0, 0.16, -0.5], [0.07, 0.28, -0.6], 3)]);
  build('hen', [loft([[-0.24, 0.34, 0.05, 0.08], [-0.08, 0.26, 0.15, 0.15], [0.1, 0.27, 0.14, 0.15], [0.2, 0.42, 0.075, 0.08], [0.24, 0.52, 0.07, 0.07]], 5, W1), raw([0, 0.3, -0.12, 0.07, 0.52, -0.36, -0.07, 0.52, -0.36], () => dim(0.8)), spike('#ffb02e', 0.045, [0, 0.52, 0.28], [0, 0.49, 0.4], 4), gem('#ff4a4a', 0.02, 0.07, 0.07, 0, 0.62, 0.22), gem('#ff4a4a', 0.02, 0.05, 0.03, 0, 0.43, 0.32), ...both((s) => [gem('#1a1214', 0.02, 0.025, 0.02, s * 0.06, 0.55, 0.27), rod('#ffb02e', 0.018, 0.018, [s * 0.06, 0.15, 0], [s * 0.06, 0, 0.02], 3), gem('#ffb02e', 0.04, 0.012, 0.07, s * 0.06, 0.015, 0.05)])]);
  const henMesh = batches[batches.length - 1].m;
  const frogMesh = build('frog', [ball(W1, 0.19, 0.13, 0.22, 0, 0.13, 0), ...both((s) => [gem(W1, 0.07, 0.08, 0.07, s * 0.1, 0.26, 0.1), gem('#1a1214', 0.035, 0.045, 0.035, s * 0.11, 0.28, 0.15), rod(dim(0.85), 0.05, 0.03, [s * 0.17, 0.13, -0.1], [s * 0.27, 0.02, 0.06], 4)]), gem('#e8f8b0', 0.13, 0.06, 0.12, 0, 0.06, 0.12)]); frogMesh.visible = false;

  // horses: the cloth is baked in each knight's colours, the neck and head are tinted by the coat
  [[ROSE, PLASTER], [TEAL, GOLD]].forEach(([c, c2], i) => {
    const pos = [], cols = [], coat = i ? '#ece4e6' : '#a9683e'; const N = 7;
    const g = [loft([[-1.0, 0.0, 0.2, 0.22], [-0.72, 0.04, 0.37, 0.38], [-0.1, -0.04, 0.36, 0.36], [0.5, 0.02, 0.36, 0.4], [0.86, 0.1, 0.22, 0.3]], 8, coat)];
    for (const s of [-1, 1]) for (let k = 0; k < N; k++) for (let r = 0; r < 3; r++) { const z0 = -1.02 + k * 0.27, z1 = z0 + 0.27, w = (q) => 0.405 + q * 0.05 + (Math.abs(k - 3) > 2 ? -0.05 : 0), y = (q) => [0.3, 0.02, -0.3, -0.58][q], a = [s * w(r), y(r), z0], b = [s * w(r), y(r), z1], e = [s * w(r + 1), y(r + 1), z0], d = [s * w(r + 1), y(r + 1), z1]; pos.push(...a, ...b, ...d, ...a, ...d, ...e); const q = C(i ? ((k + r) % 2 ? c2 : c) : k % 2 ? c2 : c); cols.push(q, q); if (r === 2) { pos.push(...e, ...d, s * 0.56, -0.72, (z0 + z1) / 2); cols.push(C(GOLD)); } }
    g.push(raw(pos, (q, k) => cols[k]), slab(c, 0.8, 0.05, 1.86, 0, 0.36, -0.08), slab('#7a4a34', 0.5, 0.16, 0.62, 0, 0.42, -0.1), slab('#7a4a34', 0.5, 0.26, 0.1, 0, 0.5, -0.42), disc(GOLD, 0.24, 8, 0, 0, 0).rotateY(Math.PI / 2).translate(0.53, 0.05, 0.05), disc(c, 0.15, 8, 0, 0, 0).rotateY(Math.PI / 2).translate(0.545, 0.05, 0.05));
    build('horse' + i, g);
  });
  build('mane', [loft([[-0.12, -0.2, 0.2, 0.32], [0.2, 0.28, 0.16, 0.25], [0.42, 0.7, 0.13, 0.19]], 7, W1), loft([[0.3, 0.86, 0.1, 0.13], [0.5, 0.86, 0.145, 0.18], [0.78, 0.7, 0.115, 0.14], [1.02, 0.54, 0.1, 0.1]], 7, (i) => (i > 1 ? dim(0.82) : dim(1))), ...both((s) => [spike(W1, 0.06, [s * 0.09, 0.98, 0.4], [s * 0.12, 1.2, 0.42], 4), gem('#1a1214', 0.03, 0.05, 0.05, s * 0.135, 0.86, 0.58), gem('#2a1c20', 0.02, 0.03, 0.03, s * 0.075, 0.56, 1.03), slab(GOLD, 0.02, 0.05, 0.4, s * 0.14, 0.78, 0.66, 0.55)]), ...[0, 1, 2, 3, 4].map((i) => gem(dim(0.42), 0.05, 0.17, 0.13, 0, 0.2 + i * 0.2, -0.13 + i * 0.1)), slab(GOLD, 0.24, 0.05, 0.05, 0, 0.7, 0.88, 0.55)]);
  build('lance', [rod(W1, 0.055, 0.04, [0, 0, -0.7], [0, 0, 2.7], 6, false), ...[0, 1, 2, 3].map((i) => prep(new THREE.CylinderGeometry(0.058, 0.058, 0.26, 6, 1, true), C(ROSE)).rotateX(Math.PI / 2).translate(0, 0, 0.7 + i * 0.52)), prep(new THREE.ConeGeometry(0.2, 0.3, 8, 1, true), C(GOLD)).rotateX(-Math.PI / 2).translate(0, 0, 0.3), ...Array.from({ length: 9 }, (_, i) => gem(['#ff9ac0', '#ffd0e4', '#ffb45a'][i % 3], 0.1, 0.1, 0.3, Math.cos(i * 0.9) * 0.14, Math.sin(i * 0.9) * 0.14, 2.95 + (i % 3) * 0.06).applyMatrix4(new THREE.Matrix4()))]);

  // the dragon's parts
  const CREAMY = new THREE.Color(1.1, 2.7, 11), PLUM = '#6b4a6e';
  build('dbody', [loft([[-1.5, 0, 0.34, 0.36], [-1.0, 0, 0.62, 0.66], [-0.2, -0.05, 0.84, 0.84], [0.65, 0.05, 0.8, 0.84], [1.25, 0.18, 0.56, 0.62], [1.6, 0.3, 0.4, 0.42]], 10, (i, j, u) => (u < -0.55 ? CREAMY : i % 2 && u > 0.1 ? new THREE.Color(0.8, 0.62, 0.75) : C(W1))),
    ...Array.from({ length: 11 }, (_, i) => { const a = (i / 11) * TAU; return gem(new THREE.Color(1.12, 3.3 - (i % 2) * 0.5, 20 - (i % 2) * 6), 0.26, 0.2, 0.36, 0, 0, 0).rotateX(-0.5).translate(0, 0.45, 0).rotateZ(a).rotateX(-0.35).translate(0, 0.32, 1.36); }), // the ruff
    ...[-1.1, -0.6, -0.1, 0.4].map((z, i) => gem(new THREE.Color(0.5, 0.75, 1.9), 0.05, 0.22, 0.17, 0, [0.68, 0.84, 0.88, 0.86][i], z))]);
  build('seg', [(() => { const n = 7, pos = [], Q = [[-0.14, 0.72], [0.02, 1.0], [1.03, TAPER]], P = (i, j) => { const a = ((j + 0.5) / n) * TAU; return [Math.cos(a) * Q[i][1], Math.sin(a) * Q[i][1], Q[i][0]]; }; for (let i = 0; i < 2; i++) for (let j = 0; j < n; j++) { const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j), d = P(i + 1, j + 1); pos.push(...a, ...b, ...c, ...b, ...d, ...c); } return raw(pos, (c) => (c.y < -0.45 ? CREAMY : C(W1))); })(), gem(new THREE.Color(0.5, 0.75, 1.9), 0.12, 0.42, 0.26, 0, 0.98, 0.55)]);
  build('dhead', [loft([[-0.34, 0.02, 0.26, 0.26], [0.02, 0.12, 0.42, 0.38], [0.42, 0.06, 0.38, 0.29], [0.8, 0.0, 0.29, 0.21], [1.04, -0.02, 0.2, 0.14]], 9, (i, j, u) => (u < -0.6 ? CREAMY : i > 1 && u > 0 ? new THREE.Color(1.02, 1.2, 1.5) : C(W1))),
    ...both((s) => [prep(new THREE.TorusGeometry(0.2, 0.085, 4, 9, 4.9), C(PLUM)).rotateY(Math.PI / 2).rotateX(-0.6).translate(s * 0.44, 0.27, -0.16), gem(PLUM, 0.05, 0.04, 0.06, s * 0.1, 0.13, 0.96), bitCheek(s), rod(PLUM, 0.03, 0.015, [s * 0.16, 0.42, 0.26], [s * 0.5, 0.98, 0.12], 4), ...[0, 1, 2, 3].map((k) => raw([s * (0.22 + k * 0.08), 0.52 + k * 0.13, 0.23 - k * 0.03, s * (0.27 + k * 0.08), 0.62 + k * 0.13, 0.21 - k * 0.03, s * (0.42 + k * 0.1), 0.5 + k * 0.13, 0.34 - k * 0.02], () => new THREE.Color(1.1, 3, 14))), slab(PLUM, 0.24, 0.05, 0.05, s * 0.28, 0.53, 0.42, 0, 0, -s * 0.34)])]);
  function bitCheek(s) { return gem(new THREE.Color(1.1, 0.75, 2.2), 0.05, 0.08, 0.1, s * 0.37, -0.02, 0.44); }
  build('djaw', [loft([[-0.1, -0.02, 0.3, 0.14], [0.4, -0.06, 0.31, 0.12], [0.75, -0.05, 0.24, 0.1], [0.94, -0.03, 0.15, 0.07]], 8, (i, j, u) => (u > 0.4 ? C('#e2607a') : CREAMY)), ball('#ff9aa8', 0.13, 0.05, 0.34, 0, 0.05, 0.42)]);
  build('eye', [paint(prep(new THREE.SphereGeometry(1, 7, 4)).rotateZ(Math.PI / 2).scale(0.72, 1, 1), () => C('#fffaf0')), ...[[0.66, 0.735, '#2f8f9a', 0, 0], [0.42, 0.76, '#1c1220', 0, 0], [0.17, 0.785, '#ffffff', 0.24, 0.2]].map(([r, x, c, y, z]) => prep(new THREE.CircleGeometry(r, 9), C(c)).rotateY(Math.PI / 2).translate(x, y, z))], { mat: eyeMat, cast: false });
  { // moth wings: rings of colour round the middle of each panel, and an eye-spot
    const RUST = '#b8482c', PEACH = '#ffbe7a', CREAM = '#fff0d2', INK = '#5a2f4a';
    const panel = (outline, cx, cz) => { const pos = [], cols = [], n = outline.length, ks = [0, 0.5, 0.8, 1], P = (i, k) => { const [x, z] = outline[mod(i, n)]; return [lerp(cx, x, ks[k]), 0.05 * Math.sin(ks[k] * 3) * (i % 2 ? 1 : -0.4), lerp(cz, z, ks[k])]; }; for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const c = C([CREAM, PEACH, RUST][k]).multiplyScalar(i % 2 ? 1 : 0.92); pos.push(...P(i, k), ...P(i, k + 1), ...P(i + 1, k + 1)); cols.push(c); if (k) { pos.push(...P(i, k), ...P(i + 1, k + 1), ...P(i + 1, k)); cols.push(c); } } return raw(pos, (q, i) => cols[i]); };
    const spot = (x, z, r) => [1, -1].flatMap((s) => [[r, INK], [r * 0.76, '#ffd23c'], [r * 0.52, '#2f9aa0'], [r * 0.26, INK]].map(([q, c], i) => prep(new THREE.CircleGeometry(q, 9), C(c)).rotateX(-Math.PI / 2 * s).translate(x + i * 0.02, s * (0.075 + i * 0.012), z)));
    build('wingA', [panel([[0, 0.4], [1.3, 0.92], [2.5, 1.0], [2.5, -0.55], [1.3, -0.85], [0, -0.6]], 1.4, 0.1), rod(RUST, 0.11, 0.08, [0, 0.03, 0.35], [1.3, 0.05, 0.92], 5), rod(RUST, 0.08, 0.07, [1.3, 0.05, 0.92], [2.55, 0.04, 1.0], 5)]);
    build('wingB', [panel([[0, 1.0], [1.2, 0.95], [2.3, 0.45], [2.75, -0.2], [2.2, -0.75], [1.1, -1.05], [0, -0.55]], 1.1, 0.0), ...spot(1.35, 0.0, 0.46), rod(RUST, 0.07, 0.03, [0, 0.04, 1.0], [1.2, 0.03, 0.95], 5), rod(RUST, 0.04, 0.015, [1.2, 0.03, 0.95], [2.3, 0.02, 0.45], 4)]);
    build('wingC', [panel([[0, 0.3], [1.5, 0.1], [2.4, -0.6], [2.2, -1.6], [1.5, -2.2], [0.95, -2.75], [0.55, -1.9], [0, -0.7]], 1.15, -0.85), ...spot(1.35, -0.95, 0.5)]);
    build('fan', [panel([[0, -0.05], [0.42, 0.35], [0.85, 0.75], [0.62, 1.25], [0, 1.55], [-0.62, 1.25], [-0.85, 0.75], [-0.42, 0.35]], 0, 0.75), ...spot(0, 0.85, 0.3)]);
  }
  build('shell', [(() => { // a tube that winds outwards, thicker as it goes, standing on edge
    const pos = [], cols = [], N = 20, n = 6, P = (i, j) => { const k = i / N, a = 14.55 - k * TAU * 1.75, R = 0.08 + 0.74 * k ** 1.15, r = 0.1 + 0.4 * k, u = (j / n) * TAU, q = R + Math.cos(u) * r * 0.85; return [Math.sin(u) * r * 1.05 + (1 - k) * 0.0, 0.86 + Math.sin(a) * q, -Math.cos(a) * q]; };
    for (let i = 0; i < N; i++) for (let j = 0; j < n; j++) { const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j), d = P(i + 1, j + 1), k = jit(['#ffc53a', '#ffc53a', '#ee8f34'][i % 3], 0.04); pos.push(...a, ...b, ...c, ...b, ...d, ...c); cols.push(k, k); }
    return raw(pos, (c, i) => cols[i]);
  })(), ...both((s) => ball('#ffe08a', 0.1, 0.3, 0.3, s * 0.12, 0.86, 0)), ball('#c79ae0', 0.6, 0.42, 1.5, 0, -0.1, 0.2)]);
  build('snail', [loft([[0.0, 0.1, 0.42, 0.4], [0.12, 0.8, 0.34, 0.3], [0.1, 1.45, 0.32, 0.28], [0.35, 1.72, 0.36, 0.3], [0.68, 1.68, 0.26, 0.2]], 8, (i, j, u) => (i % 2 ? '#c79ae0' : '#d6b0ea')), ...both((s) => [rod('#c79ae0', 0.1, 0.075, [s * 0.18, 1.85, 0.3], [s * 0.3, 2.42, 0.4], 5), gem('#ff9ac0', 0.09, 0.08, 0.05, s * 0.3, 1.62, 0.52)]), slab('#6a3a70', 0.26, 0.035, 0.05, 0, 1.62, 0.7)]);

  build('roof', [(() => { const n = 9, rows = [[1.04, -0.02], [0.86, 0.09], [0.62, 0.26], [0.42, 0.46], [0.22, 0.7], [0.02, 1]], g = turned(rows, n, [W1]); let i = 0; return paint(g, (c) => { const k = i++, row = Math.floor(k / (n * 2)), j = Math.floor(k / 2) % n; return dim(0.86 + ((row + j) % 2) * 0.16 + (rand() - 0.5) * 0.06); }); })(), prep(new THREE.CircleGeometry(1.04, 9), dim(0.4)).rotateX(Math.PI / 2).translate(0, -0.02, 0), gem(new THREE.Color(40, 3.2, 0.5), 0.07, 0.05, 0.07, 0, 1.0, 0)]);
  build('wizroof', [turned([[2.15, -0.1], [1.75, 0.25], [1.3, 0.95], [0.95, 1.7]], 9, ['#5a4aa8', '#6a58b8', '#7a68c8']), rod('#6a58b8', 0.95, 0.5, [0, 1.68, 0], [0.3, 2.6, 0], 9), rod('#7a68c8', 0.5, 0.18, [0.3, 2.55, 0], [1.1, 3.1, 0.1], 8), rod('#6a58b8', 0.18, 0.03, [1.1, 3.1, 0.1], [1.75, 2.75, 0.15], 6), gem(GOLD, 0.2, 0.2, 0.2, 1.8, 2.6, 0.15), prep(new THREE.CircleGeometry(2.15, 9), C('#3a2f60')).rotateX(Math.PI / 2).translate(0, -0.1, 0), ...[[0.5, 0.7], [1.6, 1.2], [2.6, 0.6], [3.7, 1.3], [4.8, 0.7], [5.7, 1.4]].map(([a, y]) => gem('#ffe27a', 0.16, 0.16, 0.16, Math.sin(a) * (1.78 - y * 0.45), y, Math.cos(a) * (1.78 - y * 0.45)))]);
  build('tree', [rod('#7a5640', 0.26, 0.17, [0, 0, 0], [0.05, 2.0, 0], 6), ...[[0, 2.7, 0, 1.3, '#5fae4a'], [0.75, 2.2, 0.35, 0.95, '#76bf50'], [-0.75, 2.25, -0.25, 1.0, '#52a04c'], [0.05, 3.6, -0.1, 0.95, '#86cc58']].map(([x, y, z, r, c], i) => paint(prep(i ? new THREE.IcosahedronGeometry(1, 0) : new THREE.SphereGeometry(1, 6, 4)).scale(r, r * 0.86, r).translate(x, y, z), () => jit(c, 0.09))), ...[0, 1, 2].map((i) => gem('#ff5a4a', 0.13, 0.13, 0.13, Math.sin(i * 2.1) * 1.2, 2.3 + (i % 3) * 0.45, Math.cos(i * 2.1) * 1.15))]);
  build('flame', [paint(prep(new THREE.ConeGeometry(0.2, 0.62, 5, 2)).translate(0, 0.26, 0), (c) => C(c.y > 0.35 ? '#ff7a1e' : '#ffb02e')), gem('#fff0a0', 0.12, 0.2, 0.12, 0, 0.12, 0), gem('#ff9a2a', 0.21, 0.14, 0.21, 0, 0.03, 0)], { mat: flameMat, cast: false });
  build('cake', [turned([[0.42, 0], [0.42, 0.26]], 9, ['#ffd0dc', '#ffb8cc']), turned([[0.44, 0.22], [0.4, 0.32], [0.01, 0.33]], 9, ['#ffffff']), turned([[0.26, 0.32], [0.26, 0.52], [0.01, 0.53]], 8, ['#ffe08a', '#ffffff']), gem('#ff3a4a', 0.09, 0.09, 0.09, 0, 0.62, 0)]).visible = false;
  build('splat', [disc('#ffffff', 0.55, 9, 0, 0, 0.02), ...[0, 1, 2, 3, 4, 5, 6].map((i) => disc(i % 2 ? '#ffd0dc' : '#ffffff', 0.22 + (i % 3) * 0.06, 6, Math.cos(i * 0.9) * 0.6, Math.sin(i * 0.9) * 0.55, 0.03)), slab('#ffffff', 0.12, 0.7, 0.02, -0.25, -0.75, 0.02), slab('#ffd0dc', 0.1, 0.5, 0.02, 0.22, -0.7, 0.02), gem('#ff3a4a', 0.12, 0.12, 0.1, 0.05, 0.08, 0.1)]).visible = false;
  build('chute', [(() => { const g = turned([[1.35, 0], [1.2, 0.35], [0.7, 0.72], [0.02, 0.85]], 10, [W1]); let i = 0; return paint(g, () => { const j = Math.floor(i++ / 2) % 10; return C(j % 2 ? ROSE : PLASTER); }); })(), ...[0, 1, 2, 3].map((i) => rod('#e8d6b0', 0.02, 0.02, [Math.sin(i * 1.57 + 0.78) * 1.3, 0, Math.cos(i * 1.57 + 0.78) * 1.3], [0, -1.5, 0], 3))]).visible = false;
  build('cupcake', [turned([[1.35, -0.1], [1.85, 1.1]], 14, ['#ff9ac0', '#ffc8dc']), turned([[2.1, 1.05], [2.0, 1.55], [1.5, 1.75]], 11, ['#fff4dc', '#ffe6c0']), turned([[1.6, 1.7], [1.45, 2.2], [0.95, 2.4]], 10, ['#fff4dc', '#ffe6c0']), turned([[1.0, 2.35], [0.75, 2.8], [0.05, 3.15]], 9, ['#fff4dc', '#ffe6c0']), ball('#ff3a4a', 0.38, 0.38, 0.38, 0, 3.35, 0, 1), ...Array.from({ length: 16 }, (_, i) => slab(PARTY[i % 6], 0.09, 0.28, 0.09, Math.sin(i * 2.4) * (1.9 - (i % 3) * 0.45), 1.5 + (i % 3) * 0.6, Math.cos(i * 2.4) * (1.9 - (i % 3) * 0.45), 0.5, i, 0.6))]).visible = false;
  build('anvil', [paint(ball('#b9adb2', 0.85, 0.42, 0.7, 0, 0.05, 0), () => jit('#b0a4ae', 0.08)), slab('#565a70', 0.5, 0.24, 0.36, 0, 0.5, 0), slab('#6d7288', 0.34, 0.2, 0.26, 0, 0.68, 0), slab('#7d829a', 0.86, 0.24, 0.42, -0.02, 0.88, 0), spike('#7d829a', 0.17, [0.4, 0.9, 0], [0.86, 0.96, 0], 5)]);
  build('sword', [slab('#e6ecf8', 0.12, 0.85, 0.04, 0, 0.42, 0), slab('#b8c4dc', 0.03, 0.85, 0.05, 0, 0.42, 0), slab(GOLD, 0.56, 0.1, 0.12, 0, 0.88, 0), rod('#8a3a5a', 0.05, 0.05, [0, 0.92, 0], [0, 1.18, 0], 6), gem('#ff4f6d', 0.1, 0.1, 0.1, 0, 1.24, 0)]);
  build('pan', [prep(new THREE.CylinderGeometry(0.36, 0.28, 0.1, 10), C('#3a3a48')), rod('#3a3a48', 0.045, 0.04, [0.3, 0.02, 0], [0.95, 0.1, 0], 5), prep(new THREE.CylinderGeometry(0.25, 0.27, 0.04, 9), C('#ffffff')).translate(0, 0.07, 0), ball('#ffb02e', 0.11, 0.07, 0.11, 0.03, 0.1, 0)]).visible = false;
  weldAll();
  const only = Object.fromEntries(['cake', 'splat', 'chute', 'cupcake', 'pan'].map((k) => [k, batches.find((b) => b.nodes === T[k].nodes).m]));

  // ---------------------------------------------------------- flags, light on the ground
  const FSEG = 5, flags = (() => {
    const pos = new Float32Array(pennants.length * FSEG * 18), col = [];
    for (const [, , , , , c] of pennants) for (let i = 0; i < FSEG; i++) { const q = C(i === 1 ? GOLD : c); for (let v = 0; v < 6; v++) col.push(q.r, q.g, q.b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).fill(0.58), 3));
    const m = mk(g, clothMat, false, false); m.frustumCulled = false; return m;
  })();
  let gust = 0;
  function stepFlags(t) {
    const a = flags.geometry.attributes.position.array; let o = 0;
    for (let n = 0; n < pennants.length; n++) {
      const [x, y, z, len, h, , side = 1] = pennants[n], w = 0.32 + 0.16 * Math.sin(t * 0.5 + n) + gust * 0.9, dir = 0.35 + 0.25 * Math.sin(t * 0.31 + n * 0.4), dx = Math.cos(dir) * side, dz = Math.sin(dir), droop = 0.5 - gust * 0.3;
      const at = (k, up) => { const u = k / FSEG, f = Math.sin(u * 5.5 - t * (5 + gust * 9) + n) * 0.16 * len * u * w * 2, hh = h * (1 - u * 0.86) * 0.5; a[o++] = x + dx * u * len - dz * f; a[o++] = y - droop * u * u * len * 0.45 + up * hh; a[o++] = z + dz * u * len + dx * f; };
      for (let i = 0; i < FSEG; i++) { at(i, 1); at(i, -1); at(i + 1, 1); at(i + 1, 1); at(i, -1); at(i + 1, -1); }
    }
    flags.geometry.attributes.position.needsUpdate = true;
  }
  const pools = (() => {
    const pos = [], col = [], c = new THREE.Color();
    const pool = (x, z, r, hex, k, y = 0.09) => { c.set(hex).multiplyScalar(k); const n = 14; for (let i = 0; i < n; i++) { const a = (i / n) * TAU, b = ((i + 1) / n) * TAU; pos.push(x, y, z, x + Math.cos(b) * r, y, z + Math.sin(b) * r, x + Math.cos(a) * r, y, z + Math.sin(a) * r); col.push(c.r, c.g, c.b, 0, 0, 0, 0, 0, 0); } };
    const wall = (x, y, z, w, h, hex, k) => { c.set(hex).multiplyScalar(k); const n = 12; for (let i = 0; i < n; i++) { const a = (i / n) * TAU, b = ((i + 1) / n) * TAU; pos.push(x, y, z, x + Math.cos(a) * w, y + Math.sin(a) * h, z, x + Math.cos(b) * w, y + Math.sin(b) * h, z); col.push(c.r, c.g, c.b, 0, 0, 0, 0, 0, 0); } };
    pool(1, 5.4, 4.2, '#ff9040', 0.26); pool(HEARTH[0], HEARTH[2] + 1.6, 3.6, '#ff7a2a', 0.55); pool(-13, 9.3, 4.8, '#ff9a48', 0.2); pool(-15.6, 4.6, 3.6, '#ff9a48', 0.2); pool(1, 13.2, 3.4, '#ff9a48', 0.13); pool(-4.3, 13.0, 2.8, '#7ab0ff', 0.17); pool(TENTS[0][0], TENTS[0][1] + 1.4, 2.6, '#ff9a5a', 0.32); pool(TENTS[1][0], TENTS[1][1] + 1.2, 2.8, '#ff9a5a', 0.32); pool(8.4, 13.6, 4, '#ff9a48', 0.13); pool(CATA.x, CATA.z, 3.4, '#ff9a5a', 0.24);
    pool(-3.6, 9.4, 4.8, '#ff9a48', 0.15); pool(2, 9.4, 5.2, '#ff9a48', 0.17); pool(7.6, 9.4, 4.8, '#ff9a48', 0.15); wall(GATE.x, 3.0, GATE.z + 0.12, 2.5, 2.4, '#ff8a30', 0.26); wall(WIZ.x + 0.6, 8.6, WIZ.z + 1.9, 2.3, 1.9, '#8a6aff', 0.14);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = mk(g, poolMat, false, false); m.renderOrder = 2; return m;
  })();

  // ---------------------------------------------------------- particles: one fixed pool, nothing allocated while running
  const PMAX = 300, pGeo = new THREE.BufferGeometry(), pPos = new THREE.BufferAttribute(new Float32Array(PMAX * 36), 3).setUsage(THREE.DynamicDrawUsage), pCol = new THREE.BufferAttribute(new Uint8Array(PMAX * 48), 4, true).setUsage(THREE.DynamicDrawUsage);
  pGeo.setAttribute('position', pPos); pGeo.setAttribute('color', pCol); // six-sided dots that always face the camera, all in one mesh
  const pMesh = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })), HEX = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5].map((i) => [Math.cos(i * 1.0472), Math.sin(i * 1.0472)]); pMesh.frustumCulled = false; group.add(pMesh);
  const pool = Array.from({ length: PMAX }, () => ({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 1, st: null, col: null, floor: 0 }));
  const style = (c, speed, up, size, life, g, o = {}) => ({ c: c.map((q) => C(q)), speed, up, size, life, g, drag: 0, jitter: 0.2, bounce: 0, grow: 0, lit: false, ramp: false, ...o });
  const FX = {
    fire: style(['#fffbd0', '#ffe25a', '#ff9a24', '#ff5a1e', '#b8402c'], 0.7, 0, 0.3, 0.75, -2.2, { drag: 0.8, grow: 1, ramp: true, jitter: 0.12 }), rose: style(['#ffffff', '#ff9ac0', '#ff5a9a', '#ffd23c'], 0.5, 0, 0.26, 1.7, -0.3, { drag: 1.5, grow: 1, jitter: 0.1 }),
    smoke: style(['#f0eef4', '#d8d4e0'], 0.2, 0.9, 0.14, 1.9, -0.3, { drag: 0.6, grow: 1, lit: true, jitter: 0.12 }), puffs: style(PARTY.slice(0, 6), 0.7, 1.7, 0.26, 1.8, -0.2, { drag: 1, grow: 1, jitter: 0.3 }), spark: style(['#fff6c8', '#ffd25a', '#ff9a3c'], 2.2, 2.6, 0.055, 0.5, 9, { jitter: 0.05 }),
    dust: style(['#e8d0a0', '#d8bc88', '#f2e2bc'], 1.1, 0.9, 0.15, 0.8, 0.4, { drag: 1.6, lit: true, grow: 1, jitter: 0.4 }), feather: style(['#ffb0d0', '#ffffff', '#ffd08a'], 2.4, 2.4, 0.13, 1.9, 1.1, { drag: 1.8, lit: true, jitter: 0.5 }), water: style(['#a9dcf2', '#d8f2ff', '#6fb9dc'], 1.9, 4.6, 0.12, 0.9, 11, { jitter: 0.3, lit: true }),
    party: style(PARTY, 3.6, 6.4, 0.13, 2.2, 4, { drag: 1, jitter: 0.5 }), magic: style(['#8affd0', '#c98bff', '#ffe27a', '#8ad0ff'], 2.6, 2.2, 0.12, 1.2, -0.4, { drag: 1.4, jitter: 0.6 }), straw: style([STRAW, '#ffe08a', '#c79a3c'], 2.6, 3.4, 0.11, 1.1, 8, { lit: true, jitter: 0.8 }), cream: style(['#ffffff', '#ffd0dc', '#ffe08a'], 2.6, 2.2, 0.13, 0.9, 9, { lit: true, jitter: 0.4 }),
    leaf: style(['#86cc58', '#5fae4a', '#a8d868'], 1.5, 0.6, 0.13, 1.8, 2, { drag: 1.2, lit: true, jitter: 1.9 }), bloom: style(['#ff7fb0', '#ffe05a', '#ffffff', '#a98bff', '#ff8a5a'], 1.5, 3.6, 0.12, 1.1, 7, { lit: true, jitter: 0.4 }), note: style(PARTY, 0.5, 1.5, 0.11, 1.4, -0.4, { drag: 0.4, jitter: 0.4 }), rain: style(['#a9dcf2', '#d8f2ff'], 0.3, 0, 0.13, 2.4, 9, { jitter: 9, lit: true }), z: style(['#e6ecff', '#c8d4ff'], 0.12, 0.7, 0.13, 2.6, -0.12, { jitter: 0.1 }),
  };
  let pNext = 0, dimK = 1;
  function emit(n, x, y, z, st, k = 1, vx = 0, vy = 0, vz = 0) {
    for (let i = 0; i < n; i++) {
      const p = pool[pNext]; pNext = (pNext + 1) % PMAX;
      const a = Math.random() * TAU, s = st.speed * k * (0.35 + Math.random() * 0.65), j = st.jitter;
      p.on = true; p.st = st; p.col = st.c[Math.floor(Math.random() * st.c.length)]; p.x = x + (Math.random() - 0.5) * j; p.y = y + (Math.random() - 0.5) * j * 0.5; p.z = z + (Math.random() - 0.5) * j;
      p.vx = vx + Math.cos(a) * s; p.vz = vz + Math.sin(a) * s; p.vy = vy + st.up * k * (0.6 + Math.random() * 0.4) + (vx || vz ? (Math.random() - 0.5) * s : 0); p.age = 0; p.life = st.life * (0.7 + Math.random() * 0.6); p.size = st.size * (0.65 + Math.random() * 0.7);
    }
  }
  function stepParticles(dt) {
    let n = 0; const e = camera.matrixWorld.elements, A = pPos.array, B = pCol.array;
    for (let i = 0; i < PMAX; i++) {
      const p = pool[i]; if (!p.on) continue;
      p.age += dt; if (p.age >= p.life) { p.on = false; continue; }
      const st = p.st, f = Math.exp(-st.drag * dt); p.vy -= st.g * dt; p.vx *= f; p.vy *= f; p.vz *= f; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const k = p.age / p.life, s = p.size * (st.grow ? (0.6 + 2 * k) * (1 - k * k) : 1 - k * k * k);
      for (let q = 0, o = n * 36; q < 12; q++, o += 3) { const u = HEX[q][0] * s, v = HEX[q][1] * s; A[o] = p.x + e[0] * u + e[4] * v; A[o + 1] = p.y + e[1] * u + e[5] * v; A[o + 2] = p.z + e[2] * u + e[6] * v; }
      const c = st.ramp ? st.c[Math.min(4, Math.floor(k * 5))] : p.col, g = (st.lit ? dimK : 1) * 255; for (let q = 0, o = n * 48; q < 12; q++, o += 4) { B[o] = c.r * g; B[o + 1] = c.g * g; B[o + 2] = c.b * g; B[o + 3] = 255; } n++;
    }
    pMesh.visible = n > 0; pGeo.setDrawRange(0, n * 12); if (n) { pPos.clearUpdateRanges(); pCol.clearUpdateRanges(); pPos.addUpdateRange(0, n * 36); pCol.addUpdateRange(0, n * 48); pPos.needsUpdate = pCol.needsUpdate = true; }
  }

  // ================================================================ WHAT EVERYBODY DOES
  const sched = makeScheduler(), idle = makeScheduler(); // idle: things nobody asked for, which do not hold the camera
  let sleepy = 0, isNight = false, frame = 0, now = 0, tourney = false, torchK = 0, poolK = 0, flash = 0, tick = 0;
  const say = (name, p, vol = 1, rate = 1) => audio.play('ca_' + name, p, vol, rate);
  const later = (secs, fn) => idle.play('later' + later.n++, secs, () => {}, fn); later.n = 0;
  const bitTint = (o, c) => tintPart(o.userData.w, pc.set(c));
  const nearby = (x, z, r, secs) => { for (const p of folk) if (Math.hypot(p.x - x, p.z - z) < r) p.cheer = Math.max(p.cheer, secs * (0.7 + Math.random() * 0.5)); };

  // ---- Clementine: sits on her tower, takes off, circles, lands; naps at night once the beacons are lit
  const ORB = { x: 4.0, z: -5, rx: 11.3, rz: 11.4 };
  const fly = { mode: 'perch', t: 0, wait: 9, th: 1.9, low: 0, lowTo: 0, call: null, fire: 0, trick: null, k: 0, p0: V(), v0: V(), p1: V(), v1: V(), dur: 1, taps: 0, roll: 0, ry: PERCH.ry, pitch: 0, vel: V() };
  const orbitAt = (th, o) => { const s = Math.sin(th), l = mod(th - 3.45 + Math.PI, TAU) - Math.PI; return o.set(ORB.x + Math.cos(th) * ORB.rx, 13.9 + 0.8 * Math.sin(2 * th + 1) + 0.5 * Math.exp(-l * l * 2.2) - (1.7 + fly.low * 3) * Math.max(0, s) ** 1.6, ORB.z + s * ORB.rz); };
  const hermite = (o, k) => { const a = k * k, b = a * k; return o.copy(fly.p0).multiplyScalar(2 * b - 3 * a + 1).addScaledVector(fly.v0, b - 2 * a + k).addScaledVector(fly.p1, 3 * a - 2 * b).addScaledVector(fly.v1, b - a); };
  const spd = () => (fly.call || tourney ? 0.6 : 0.37);
  function takeOff() {
    if (fly.mode !== 'perch' || sched.has('dragon')) return false;
    fly.mode = 'crouch'; fly.t = 0; return true;
  }
  function stepClem(t, dt) {
    const d = clem, r = d.root; fly.t += dt; fly.low += (fly.lowTo - fly.low) * ease(1.2, dt);
    const seated = fly.mode === 'perch', napping = seated && sleepy > 0.6 && !sched.has('dragon') && !tourney && beacons.every((b) => b.userData.f.lit > 0.5) && fly.t > 3;
    d.nap += ((napping ? 1 : 0) - d.nap) * ease(napping ? 1.1 : 3, dt); d.fold += ((seated || fly.mode === 'crouch' ? 1 : 0) - d.fold) * ease(fly.mode === 'crouch' ? 1 : seated ? 2.4 : 6, dt); d.air += ((seated || fly.mode === 'crouch' ? 0 : 1) - d.air) * ease(seated ? 5 : 3.2, dt);
    d.crouch = (d.crouch || 0) + ((fly.mode === 'crouch' ? 1 : 0) - (d.crouch || 0)) * ease(7, dt);
    if (!sched.has('dragon')) { d.aim = (d.aim || 0) * (1 - ease(4, dt)); d.jawOpen *= 1 - ease(6, dt); d.puff *= 1 - ease(3, dt); d.back = (d.back || 0) * (1 - ease(5, dt)); }
    if (seated) {
      r.position.set(PERCH.x, PERCH.y, PERCH.z); r.rotation.set(0, PERCH.ry, 0); fly.ry = PERCH.ry; fly.pitch = fly.roll = 0; d.amp *= 1 - ease(3, dt);
      if (!sched.has('dragon')) { d.yaw += (Math.sin(t * 0.37) * 1.3 * (1 - d.nap) - d.yaw) * ease(2, dt); d.nod += (Math.sin(t * 0.61) * 0.7 - d.nod) * ease(2, dt); d.tilt = Math.sin(t * 0.43) * 0.12; d.stretch += ((Math.sin(t * 0.31) > 0.93 && d.nap < 0.1 ? 1 : 0) - d.stretch) * ease(2.4, dt); }
      if (d.nap > 0.6) { fly.snore = (fly.snore || 0) + dt; const k = mod(fly.snore, 4.2); d.puff = Math.sin(clamp01(k / 2) * Math.PI) * 0.9; d.jawOpen = k > 1.9 && k < 3 ? 0.22 : 0; if (k > 2.0 && k - dt <= 2.0) { mouth(d, wp, wq); emit(3, wp.x, wp.y + 0.2, wp.z, FX.smoke, 0.6, wq.x * 0.6, 0.4, wq.z * 0.6); emit(1, wp.x, wp.y + 0.4, wp.z, FX.fire, 0.3); if (Math.random() < 0.5) say('snore', wp, 0.5); } }
      if (fly.call === 'toast' && fly.t > 1) { fly.call = null; toast(); } else if (!sched.has('dragon') && !napping && (fly.wait -= dt) < 0) takeOff();
      return;
    }
    if (fly.mode === 'crouch') { d.back = 0.5; if (fly.t > 0.55) { fly.mode = 'off'; fly.t = 0; fly.th = 1.95; fly.p0.copy(r.position); fly.v0.set(Math.sin(PERCH.ry) * 9, 13, Math.cos(PERCH.ry) * 9); orbitAt(1.95, fly.p1); orbitAt(2.0, fly.v1).sub(fly.p1).multiplyScalar(spd() / 0.05 * 2.4); fly.dur = 2.4; fly.lap = 0; say('flap', r.position); emit(10, PERCH.x, PERCH.y + 0.3, PERCH.z, FX.straw, 1.2); } return; }
    wp.copy(r.position); d.back *= 0.95;
    if (fly.mode === 'off') { const k = Math.min(1, fly.t / fly.dur); hermite(wq, k); if (k >= 1) { fly.mode = 'fly'; fly.t = 0; fly.lap = 0; } } else if (fly.mode === 'fly') {
      const was = fly.th; fly.th += spd() * dt; fly.lap += fly.th - was; orbitAt(fly.th, wq);
      const at = mod(fly.th, TAU), due = fly.lap > (isNight ? 5.2 : 10) || fly.call;
      if (due && !tourney && !fly.trick && at > 5.55 && at < 5.75) { fly.mode = 'land'; fly.t = 0; fly.dur = 2.9; fly.p0.copy(wq); orbitAt(fly.th + 0.05, fly.v0).sub(wq).multiplyScalar(spd() / 0.05 * 2.6); fly.p1.set(PERCH.x, PERCH.y, PERCH.z); fly.v1.set(Math.sin(PERCH.ry) * 3, -5, Math.cos(PERCH.ry) * 3); }
      if (isNight || tourney) for (const b of beacons) { const f = b.userData.f; if (f.lit < 0.5 && !f.aimed && Math.hypot(b.position.x - wq.x, b.position.z - wq.z) < 5.6) { f.aimed = true; fly.at = b; fly.fire = 0.8; say('fire', r.position, 0.7); later(0.85, () => { f.lit = 1; f.flare = 1; f.aimed = false; say('beacon', b.position, 0.6); }); } }
    } else { const k = Math.min(1, fly.t / fly.dur); hermite(wq, k); if (k > 0.55) d.air += (0.25 - d.air) * ease(6, dt); if (k >= 1) { fly.mode = 'perch'; fly.t = 0; fly.wait = 13 + Math.random() * 6; say('land', r.position, 0.6); emit(8, PERCH.x, PERCH.y + 0.2, PERCH.z, FX.straw); fly.trick = null; } }
    fly.vel.subVectors(wq, wp).multiplyScalar(1 / Math.max(dt, 1e-3)); r.position.copy(wq);
    const flat = Math.hypot(fly.vel.x, fly.vel.z), land = fly.mode === 'land' ? smoothstep(0.5, 0.95, fly.t / fly.dur) : 0;
    const want = land > 0.2 ? PERCH.ry : flat > 0.6 ? Math.atan2(fly.vel.x, fly.vel.z) : fly.ry, dy = mod(want - fly.ry + Math.PI, TAU) - Math.PI, turn = dy * ease(4.5, dt); fly.ry += turn;
    const up = Math.atan2(fly.vel.y, Math.max(flat, 1.5)); fly.pitch += (lerp(-up * 0.75, -0.5, land * (1 - smoothstep(0.93, 1, fly.t / fly.dur))) - fly.pitch) * ease(5, dt); fly.roll += (Math.max(-0.6, Math.min(0.6, -turn / Math.max(dt, 1e-3) * 0.55)) - fly.roll) * ease(3, dt);
    let extra = 0, spin = 0;
    if (fly.trick) { fly.k += dt / 2.3; const k = smoothstep(0, 1, fly.k); if (fly.trick === 'loop') { extra = -k * TAU; const a = k * TAU; r.position.y += 2.7 * (1 - Math.cos(a)); r.position.x += Math.sin(fly.ry) * 2.7 * Math.sin(a); r.position.z += Math.cos(fly.ry) * 2.7 * Math.sin(a); } else spin = k * TAU; if (fly.k >= 1) fly.trick = null; }
    r.rotation.set(fly.pitch + extra, fly.ry, fly.roll + spin);
    const work = fly.mode !== 'fly' || fly.vel.y > 0.4 || Math.sin(t * 0.8) > 0 || fly.trick; d.amp += ((work ? (fly.mode === 'fly' ? 0.62 : 0.95) : 0.1) - d.amp) * ease(3, dt); d.rate = fly.mode === 'fly' ? 6.6 : 9.5;
    d.yaw += (Math.sin(t * 0.7) * 0.6 - d.yaw) * ease(2, dt); d.nod += (0 - d.nod) * ease(2, dt); d.stretch = 0; d.tilt = 0;
    if (tourney && fly.mode === 'fly' && frame % 2 === 0) { d.fan.getWorldPosition(wp); const s = FX.puffs, c = s.c; s.c = [c[Math.floor(t * 5) % c.length]]; emit(1, wp.x, wp.y, wp.z, s, 0.4); s.c = c; }
  }
  function breathe(dt) { // the stream of fire: from her mouth to whatever she is aiming at, or straight ahead
    if (fly.fire <= 0) { fly.at = null; return; }
    fly.fire -= dt; clem.jawOpen = 1; mouth(clem, wp, wq); flash = Math.max(flash, 0.9);
    if (fly.at) { wq.copy(fly.at.position).sub(wp); wq.y += 0.2; wq.multiplyScalar(1.65); } else wq.multiplyScalar(8);
    emit(4, wp.x, wp.y, wp.z, FX.fire, fly.at ? 0.8 : 1, wq.x, wq.y + (fly.at ? -0.6 : 0.4), wq.z);
  }
  function wakeUp() { clem.nap *= 0.4; fly.t = Math.min(fly.t, 0); }
  function toast() { // the cook holds up a marshmallow; Clementine does the rest
    if (sched.has('dragon')) return;
    fly.wait = Math.max(fly.wait, 5); let done = 0; const m = mallow, tw = V(), from = V();
    say('breath', clem.root.position);
    sched.play('dragon', 7.2, (k, t) => {
      cook.want = t < 5.2 ? 1 : 0; clem.stretch *= 0.9; clem.yaw *= 0.9; clem.nod *= 0.9; clem.tilt = 0;
      clem.aim = smoothstep(0, 1, t) * (1 - smoothstep(5.6, 6.8, t)); clem.puff = bump(t / 1.7, 0.7, 0.8); clem.back = bump(t / 1.6, 0.5, 0.75) * 0.9;
      if (t > 1.5 && done === 0) { done = 1; say('fire', clem.root.position); }
      if (t > 1.5 && t < 2.9) { fly.fire = 0.05; fly.at = m; }
      if (t > 1.7 && t < 4.6) { cook.puff = 1 + 1.3 * pop((t - 1.7) / 1.5) * (t > 1.7 ? 1 : 0); bitTint(m, pc.set('#ffffff').lerp(wC, smoothstep(1.9, 2.9, t))); }
      if (t > 2.95 && done === 1) { done = 2; say('mmm', m.position); cook.hop = 0.8; for (const p of trumpets) p.hop = 0.7; emit(10, m.position.x, m.position.y, m.position.z, FX.smoke, 1); }
      if (t > 3.9) { cook.gone = true; if (done === 2) { done = 3; from.copy(m.position); say('whee', m.position, 0.4, 1.5); } const q = clamp01((t - 3.9) / 0.75); mouth(clem, tw, wq); clem.jawOpen = t < 4.75 ? 1 : 0; m.position.lerpVectors(from, tw, q); m.position.y += Math.sin(q * Math.PI) * 1.3; m.scale.setScalar(Math.max(TINY, q < 1 ? cook.puff * (1 - q * 0.55) : TINY)); }
      if (t > 4.72 && done === 3) { done = 4; say('gulp', clem.root.position); }
      if (t > 5.5 && done === 4) { done = 5; mouth(clem, wp, wq); say('burp', wp); for (let i = 0; i < 9; i++) emit(1, wp.x, wp.y + 0.2, wp.z, FX.rose, 1, wq.x * 1.4, 0.7 + i * 0.05, wq.z * 1.4); clem.jawOpen = 0.6; }
    }, () => { cook.gone = false; cook.puff = 1; cook.want = 0; bitTint(m, '#ffffff'); });
  }
  const wC = C('#e8a24a');
  function sneeze(asleep) {
    let n = 0; const small = asleep ? 0.6 : 1; fly.wait = Math.max(fly.wait, 4);
    say('sneeze', clem.root.position, small);
    sched.play('dragon', 4.4, (k, t) => {
      const w = [0.35, 0.95, 1.55].reduce((a, s, i) => a + bump(clamp01((t - s) / 0.55), 0.45, 0.6) * (0.5 + i * 0.3), 0); clem.nap *= 0.95; clem.tilt = 0; clem.yaw *= 0.9;
      clem.back = t < 2.25 ? w : 0; clem.puff = t < 2.25 ? w * 0.7 : 0; clem.jawOpen = t < 2.25 ? w * 0.5 : t < 2.9 ? 1 : 0; clem.aim = bump(clamp01((t - 2.2) / 1), 0.12, 0.5) * 0.9; clem.nod = t > 3 ? Math.sin((t - 3) * 9) * 0.6 : clem.nod * 0.9;
      if (t > 2.25 && n === 0) {
        n = 1; mouth(clem, wp, wq); for (let i = 0; i < 5; i++) emit(9, wp.x, wp.y, wp.z, FX.fire, 2, wq.x * (5 + i * 2.4), wq.y * 5 + 0.5, wq.z * (5 + i * 2.4)); emit(14, wp.x, wp.y, wp.z, FX.smoke, 3, wq.x * 5, 1, wq.z * 5); gust = 1.6 * small; flash = 1;
        roofs.forEach((o) => hopRoof(o, Math.hypot(o.position.x - PERCH.x, o.position.z - PERCH.z) * 0.045, 1)); emit(18, PERCH.x, PERCH.y + 0.3, PERCH.z, FX.straw, 1.6); cook.hat.userData.fly = 1; for (const p of folk) if (p.y < 9) p.hop = 0.5 + Math.random() * 0.4;
        for (const f of flames) if (f.userData.f.kind === 2 && !asleep) f.userData.f.flare = 1;
      }
      if (t > 3.1 && n === 1) { n = 2; mouth(clem, wp, wq); emit(3, wp.x, wp.y + 0.4, wp.z, FX.rose, 0.6); }
    });
  }
  function dragonTap() {
    const n = fly.taps++;
    if (fly.mode === 'perch') {
      if (sched.has('dragon')) { say('mmm', clem.root.position, 0.5); return; }
      if (clem.nap > 0.5) { if (n % 2) { wakeUp(); fly.wait = 2.5; toast(); } else sneeze(true); return; }
      [toast, () => sneeze(false), () => { say('call', clem.root.position); takeOff(); later(3.4, () => { if (fly.mode === 'fly') trick('loop'); }); }][n % 3]();
    } else if (!trick(n % 2 ? 'loop' : 'roll')) fly.fire = 0.7;
  }
  function trick(kind) { if (fly.mode !== 'fly' || fly.trick) return false; fly.trick = kind; fly.k = 0; say('call', clem.root.position); say('flap', clem.root.position, 0.7); if (kind === 'roll') { fly.fire = 1.1; say('fire', clem.root.position, 0.6); } for (const p of folk) if (p.z > 3) p.cheer = 1.6; return true; }

  // ---- Pip: up on the bales, a run-up, a lot of flapping, a face full of hay. One day it works
  const TOP = V(BALES.x + 0.55, 2.16, BALES.z + 0.05), MOUND = V(HAY.x + 0.2, 0.95, HAY.z), kid = { mode: 'sit', t: 0, wait: 6, tries: 0, follow: 0, ry: -Math.PI / 2, pos: TOP.clone(), last: TOP.clone() };
  const HOPS = [[MOUND.x, 0.8, MOUND.z], [8.7, 0, 13.4], [10.2, 0.72, 13.0], [BALES.x + 0.1, 1.46, BALES.z], [TOP.x, TOP.y, TOP.z]];
  function pipGo(lap) { if (kid.mode !== 'sit' || kid.follow > 0.02) return false; kid.mode = lap ? 'lap' : 'jump'; kid.t = 0; kid.hit = 0; say('pip', TOP); return true; }
  function stepPip(t, dt) {
    const d = pip, k = kid, p = k.pos; k.t += dt; let air = 0, amp = 0, fold = 1, pitch = 0, roll = 0, want = k.ry; d.steps = 0; d.nap += ((sleepy > 0.6 && k.mode === 'sit' && k.t > 5 && !k.follow ? 1 : 0) - d.nap) * ease(1.4, dt); d.wag = 0.25;
    if (k.mode === 'sit') { p.copy(TOP); want = -Math.PI / 2 + 0.75 + Math.sin(t * 0.5) * 0.4; const prac = d.nap < 0.2 && Math.sin(t * 0.9) > 0.35; amp = prac ? 0.7 : 0; fold = prac ? 0.12 : 1; p.y += prac ? Math.abs(Math.sin(d.flap)) * 0.12 : 0; d.yaw = Math.sin(t * 0.7) * 1.5; d.nod = Math.sin(t * 1.1) * 0.6; if (d.nap < 0.3 && !tourney && (k.wait -= dt) < 0) pipGo(false); }
    if (k.mode === 'jump') { const u = clamp01((k.t - 0.7) / 1.25); d.crouch = bump(clamp01(k.t / 0.8), 0.6, 0.9); want = -Math.PI / 2; if (u > 0) { air = 1; fold = 0; amp = 1.1; p.lerpVectors(TOP, MOUND, u); p.y += Math.sin(u * Math.PI) * 1.5 * (1 - u * 0.4); pitch = lerp(-0.5, 1.0, u); roll = Math.sin(k.t * 14) * 0.3 * u; } if (u >= 1) { k.mode = 'flop'; k.t = 0; emit(26, MOUND.x, MOUND.y + 0.2, MOUND.z, FX.straw, 1.1); say('flop', MOUND, sched.busy() ? 0.8 : 0.4); } }
    if (k.mode === 'flop') { p.copy(MOUND); p.y -= 0.25; air = 0.5; fold = 0.3; pitch = 1.15; want = -Math.PI / 2; amp = Math.sin(k.t * 3) > 0 ? 0.35 : 0; d.wag = 1; roll = Math.sin(k.t * 11) * 0.12; if (k.t > 1.9) { k.mode = 'back'; k.t = 0; emit(6, p.x, p.y + 0.4, p.z, FX.straw, 0.7); } }
    if (k.mode === 'back') { const q = Math.min(3.999, k.t / 0.62), i = Math.floor(q), u = q - i, a = HOPS[i], b = HOPS[i + 1]; want = Math.atan2(b[0] - a[0], b[2] - a[2]); p.set(lerp(a[0], b[0], u), lerp(a[1], b[1], u) + Math.sin(u * Math.PI) * 0.7, lerp(a[2], b[2], u)); amp = 0.7; fold = 0.3; d.steps = 1; pitch = -0.2; if (q >= 3.99) { k.mode = 'sit'; k.t = 0; k.wait = 9 + Math.random() * 6; } }
    if (k.mode === 'lap') { const u = clamp01((k.t - 0.5) / 6.4), a = smoothstep(0, 1, u) * TAU; if (u > 0) { air = 1; fold = 0; amp = 1.0; p.set(TOP.x - 4.6 * (1 - Math.cos(a)), TOP.y + Math.sin(u * Math.PI) * 3.6 + Math.sin(k.t * 5) * 0.22 * Math.sin(u * Math.PI), TOP.z - 3.6 * Math.sin(a)); roll = Math.sin(k.t * 5) * 0.2 - 0.3; if (frame % 6 === 0) emit(1, p.x, p.y + 0.4, p.z, FX.magic, 0.3); } want = u > 0 && u < 0.97 ? Math.atan2(-Math.sin(a), -Math.cos(a) * 0.78) : -Math.PI / 2; if (u > 0.1 && !k.hit) { k.hit = 1; nearby(6, 12, 9, 5); } if (u >= 1) { k.mode = 'sit'; k.t = 0; k.wait = 12; say('done', TOP); emit(20, p.x, p.y + 1, p.z, FX.party, 0.8); } }
    k.follow += ((tourney && fly.mode === 'fly' && k.mode === 'sit' ? 1 : 0) - k.follow) * ease(k.follow > 0.5 && !tourney ? 0.9 : 1.1, dt); if (k.follow < 0.004) k.follow = 0;
    if (k.follow > 0) { const f = smoothstep(0, 1, k.follow); orbitAt(fly.th - 0.42, wr); wr.y += -1.4 + Math.sin(t * 4) * 0.35; p.lerp(wr, f); air = Math.max(air, smoothstep(0, 0.1, f)); amp = 1; fold = 0; wr.subVectors(p, k.last); if (wr.length() > 0.01) want = Math.atan2(wr.x, wr.z); roll = Math.sin(t * 4) * 0.2; pitch = 0; }
    k.last.copy(p); k.ry += (mod(want - k.ry + Math.PI, TAU) - Math.PI) * ease(8, dt); d.air += (air - d.air) * ease(9, dt); d.amp += (amp - d.amp) * ease(8, dt); d.fold += (fold - d.fold) * ease(7, dt); d.rate = 17; if (k.mode !== 'jump') d.crouch = 0; k.pitch = (k.pitch || 0) + (pitch - (k.pitch || 0)) * ease(9, dt); k.roll = (k.roll || 0) + (roll - (k.roll || 0)) * ease(9, dt);
    d.root.position.copy(p); d.root.rotation.set(k.pitch, k.ry, k.roll);
  }

  // ---- jousting with feather dusters: whoever gets tickled ends up facing the wrong way
  function charge(loud) { if (joust.on) return false; joust.on = 1; joust.p = 0; joust.hit = false; joust.vol = loud ? 1 : 0.4; say('neigh', V(2, 1, 9), joust.vol * 0.8); later(1.0, () => say('gallop', V(2, 1, 9), joust.vol)); return true; }
  function tickle() { const i = Math.floor(Math.random() * 2), r = riders[i]; for (const q of riders) { q.helm.getWorldPosition(wp); emit(14, wp.x, wp.y - 0.2, wp.z, FX.feather, 1, Math.sin(q.root.rotation.y) * 2.2, 0.6, 0); } r.spinTo = Math.PI; r.giggle = 3.2; riders[1 - i].giggle = 0.7; say('tickle', V(2, 2, 9), joust.vol); for (const p of crowd) p.cheer = 1.6 + Math.random(); king.cheer = queen.cheer = 1.6; }

  // ---- roofs lift like lids
  function hopRoof(o, delay = 0, k = 1) { const h = o.userData.h; h.delay = delay + 0.001; h.k = k; }
  function stepRoofs(dt) { for (const o of roofs) { const h = o.userData.h; if (h.delay > 0) { h.delay -= dt; if (h.delay <= 0) { h.hop = 1; if (h.note) say('lid', o.position, 0.8, h.note); h.note = 0; } } if (h.hop > 0) { h.hop = Math.max(0, h.hop - dt * 1.25); const u = 1 - h.hop; o.position.y = h.y + Math.abs(Math.sin(u * Math.PI * 2)) * 1.5 * (1 - u) * (h.k || 1); o.rotation.z = Math.sin(u * 16) * 0.12 * (1 - u); o.scale.y = 1 + Math.sin(u * 22) * 0.12 * (1 - u); } else { o.position.y = h.y; o.rotation.z = 0; o.scale.y = 1; } } }
  function lids(p) { const from = p || KEEP; roofs.slice().sort((a, b) => Math.hypot(a.position.x - from.x, a.position.z - from.z) - Math.hypot(b.position.x - from.x, b.position.z - from.z)).forEach((o, i) => { o.userData.h.note = [1, 1.26, 1.5, 1.68, 2][i]; hopRoof(o, 0.02 + i * 0.2, 1.1); later(0.05 + i * 0.2, () => emit(9, o.position.x, o.position.y + 0.3, o.position.z, FX.party, 0.75)); }); }

  // ---- the catapult throws whatever is in the bucket: a cabbage, a cake, a sheep
  const flock = sheep[6], KINDS = ['cabbage', 'cake', 'sheep'], cup = V(), dest = V();
  let nextShot = 34, loaded = 0, wound = 1;
  function bucketAt(o) { const a = arm.rotation.x, s = Math.sin(cata.rotation.y), c = Math.cos(cata.rotation.y), y = 1.62 + 2.5 * Math.sin(a) + 0.42 * Math.cos(a), z = 0.1 - 2.5 * Math.cos(a) + 0.42 * Math.sin(a); return o.set(CATA.x + s * z, y, CATA.z + c * z); }
  function fling(loud = true) {
    const S2 = loud ? sched : idle; if (sched.has('cata') || idle.has('cata')) return false;
    const kind = KINDS[loaded % 3], from = V(), aim0 = cata.rotation.y; let n = 0; nextShot = 45 + Math.random() * 20;
    if (kind === 'cabbage') burble.call = 6;
    say('wind', V(CATA.x, 1, CATA.z), loud ? 1 : 0.4);
    const tx = kind === 'cabbage' ? burble.root.position.x : kind === 'cake' ? KEEP.x + 0.35 : 3.2, tz = kind === 'cabbage' ? burble.root.position.z : kind === 'cake' ? KEEP.z + 3.24 : 12.6, aim1 = kind === 'sheep' ? AIM0 : Math.atan2(tx - CATA.x, tz - CATA.z), item = kind === 'cabbage' ? loadNode : kind === 'cake' ? cake : flock.root, dur = kind === 'sheep' ? 1.5 : 1.55;
    for (const p of crew) p.cheer = 0;
    S2.play('cata', kind === 'sheep' ? 7.6 : 6, (k, t) => {
      cata.rotation.y = lerp(lerp(aim0, aim1, smoothstep(0, 0.9, t)), AIM0, smoothstep(3.6, 5.4, t));
      if (t < 1) arm.rotation.x = COCKED - Math.sin(clamp01(t) * Math.PI) * 0.05; else if (t < 3) arm.rotation.x = lerp(COCKED, 1.9, smoothstep(1, 1.17, t)) + Math.sin((t - 1.17) * 24) * 0.16 * Math.exp(-(t - 1.17) * 4) * (t > 1.17 ? 1 : 0); else arm.rotation.x = lerp(1.9, COCKED, smoothstep(3, 5.2, t));
      if (t > 1.13 && !n) { n = 1; loaded++; bucketAt(from); shot.on = true; say('twang', from, loud ? 1 : 0.5); if (kind === 'sheep') say('bleat', from, loud ? 1 : 0.5, 1.25); emit(8, CATA.x, 0.2, CATA.z, FX.dust); for (const p of crew) p.cheer = 1.5; }
      if (!n || n === 9) return;
      const u = t - 1.13;
      if (kind === 'sheep') { // up, a parachute, and a long float down
        dest.set(-1.2, 12.6, 6.5); if (u < dur) { const q = u / dur; item.position.set(lerp(from.x, dest.x, q), lerp(from.y, dest.y, 1 - (1 - q) ** 2), lerp(from.z, dest.z, q)); item.rotation.set(q * 14, 0, 0); } else {
          if (n === 1) { n = 2; say('chute', dest, loud ? 1 : 0.5); } const v = clamp01((u - dur) / 4.4), sw = Math.sin(u * 2.4) * (1 - v * 0.6); item.position.set(lerp(-1.2, 3.2, v) + sw * 0.7, lerp(12.6, 0, v), lerp(6.5, 12.6, v)); item.rotation.set(0, 0.6 + Math.sin(u) * 0.5, -sw * 0.25); chute.position.set(item.position.x - sw * 0.35, item.position.y + 2.3, item.position.z); chute.rotation.z = -sw * 0.25; chute.scale.setScalar(Math.max(TINY, pop(clamp01((u - dur) / 0.7)) * (v < 0.97 ? 1 : TINY)));
          if (v >= 1) { n = 9; shot.on = false; Object.assign(flock, { x: 3.2, z: 12.6, ry: 0.6, hop: 0.5, path: [[14.9, 12.2], [CATA.x + 2.2, 8.4], [flock.hx, flock.hz]] }); item.rotation.set(0, 0.6, 0); say('bleat', item.position, loud ? 0.8 : 0.4); emit(8, 3.2, 0.1, 12.6, FX.dust); jester.hop = 0.8; }
        }
        return;
      }
      if (kind === 'cabbage') { burble.neck.getWorldPosition(dest); dest.y = 1.9; } else dest.set(tx, 12.4, tz);
      const q = u / dur; item.position.lerpVectors(from, dest, Math.min(q, 1)); item.position.y += 4 * q * (1 - q) * 4.6; item.rotation.set(q * 9, 0, q * 5);
      if (q >= 1) { n = 9; shot.on = false; item.position.y = -9; if (kind === 'cabbage') { burble.gulp = 2.4; say('gulp', dest, loud ? 1 : 0.5); emit(10, dest.x, dest.y, dest.z, FX.leaf, 0.7); } else { splat.position.set(tx, 12.4, tz + 0.1); splat.userData.t = 7; say('splat', dest, loud ? 1 : 0.5); emit(22, tx, 12.4, tz + 0.3, FX.cream); king.cheer = queen.cheer = 1.5; king.slip = 1; } }
    });
    return true;
  }
  crew.forEach((p, i) => { p.act = (t) => { if (p.cheer > 0) return; const w = arm.rotation.x > COCKED + 0.03 && arm.rotation.x < 1.6, a = t * 7 + i; face(p, Math.atan2(CATA.x - p.x, CATA.z - p.z), 0.05); if (w) { L(p, 1.2 + Math.sin(a) * 0.4, -0.1); R(p, 1.2 + Math.cos(a) * 0.4, -0.1); p.body.rotation.x = 0.2 + Math.sin(a) * 0.1; } }; });
  function stepCata(dt) {
    if ((nextShot -= dt) < 0 && !sched.busy() && sleepy < 0.5) fling(false);
    if (!shot.on) { bucketAt(cup); const kind = KINDS[loaded % 3], busy = sched.has('cata') || idle.has('cata'), show = arm.rotation.x < -0.1; loadNode.position.set(cup.x, kind === 'cabbage' && show ? cup.y : -9, cup.z); loadNode.rotation.set(0, 0, 0); if (!busy || arm.rotation.x < 0.1) { cake.position.set(cup.x, cup.y - 0.16, cup.z); cake.rotation.set(0, 0, 0); } cake.scale.setScalar(kind === 'cake' && show ? 0.95 : TINY); if (kind === 'sheep' && !flock.path && show && arm.rotation.x < COCKED + 0.1) { flock.ride = true; flock.root.position.set(cup.x, cup.y - 0.42, cup.z); flock.root.rotation.set(0, cata.rotation.y, 0); } else flock.ride = false; } else flock.ride = KINDS[(loaded + 2) % 3] === 'sheep';
    if (splat.userData.t > 0) { splat.userData.t -= dt; const q = splat.userData.t; splat.scale.setScalar(Math.max(TINY, 1.15 * pop((7 - q) * 3) * smoothstep(0, 0.8, q))); splat.position.y -= dt * 0.07; } else splat.scale.setScalar(TINY);
  }

  // ---- archers: sucker-tipped arrows, and with enough of them, a smile
  const SMILE = [[-0.5, 0.45], [0.5, 0.45], [-0.78, -0.12], [0.78, -0.12], [0, -0.72], [-0.6, -0.42], [0.6, -0.42], [-0.32, -0.63], [0.32, -0.63]], quiver = arrows.map(() => ({ t: 9, a: V(), b: V(), stuck: 0 }));
  let nextArrow = 4, solo = 9;
  function loose(who, i, tx, ty, vol) {
    const p = archers[who]; idle.play('draw' + who + i, 0.75, (k, t) => { p.pull = t < 0.55 ? smoothstep(0, 0.5, t) : 0; }, () => { p.pull = 0; });
    later(0.56, () => { const q = quiver[i]; q.t = 0; q.a.set(p.x, 1.15, p.z); q.b.set(TARGET.x + tx, 1.75 + ty, TARGET.z + 0.24); q.stuck = i > 8 ? 9 : 12; say('arrow', p.root.position, vol); later(0.55, () => say('thock', V(TARGET.x, 2, TARGET.z), vol)); });
  }
  function volley() {
    if (sched.has('archers')) return false; let n = 0; quiver.forEach((q) => { q.stuck = Math.min(q.stuck, 0.01); });
    sched.play('archers', 6.2, (k, t) => { while (n < 9 && t > Math.floor(n / 3) * 1.05 + (n % 3) * 0.12) { loose(n % 3, n, ...SMILE[n], 0.8); n++; } if (t > 3.6 && n === 9) { n = 10; for (const p of archers) p.cheer = 2.2; emit(24, TARGET.x, 3.4, TARGET.z + 0.6, FX.party, 0.8); say('done', V(TARGET.x, 2, TARGET.z)); } });
    return true;
  }
  function stepArrows(dt) {
    if ((nextArrow -= dt) < 0) { nextArrow = 5 + Math.random() * 5; if (!sched.has('archers') && sleepy < 0.5 && !quiver.some((q, i) => i < 9 && q.stuck > 0)) { const a = Math.random() * TAU, r = Math.random() * 1.1; loose(solo % 3, solo, Math.cos(a) * r, Math.sin(a) * r, 0.25); solo = solo === 11 ? 9 : solo + 1; } }
    arrows.forEach((o, i) => { const q = quiver[i]; q.t += dt; q.stuck -= dt; if (q.stuck <= 0 && q.t > 0.55) { o.position.y = -9; return; } const k = Math.min(1, q.t / 0.55); if (q.a.y === 0) { o.position.y = -9; return; } o.position.lerpVectors(q.a, q.b, k); o.position.y += Math.sin(k * Math.PI) * 0.9; o.rotation.set(k < 1 ? lerp(-0.3, 0.3, k) : Math.sin(q.t * 40) * 0.14 * Math.exp(-(q.t - 0.55) * 5), Math.atan2(q.b.x - q.a.x, q.b.z - q.a.z), 0); });
  }

  // ---- the wizard: every spell is meant to be a nice cup of tea
  let spell = 0; const TEA = V(WIZ.x + 0.5, 9.6, WIZ.z + 2.2);
  function cast() {
    if (sched.has('spell')) return false; const n = spell++ % 4; let k0 = 0; wizard.cast = 1.6; say('zap', TEA);
    const boom = (x, y, z, c = 24) => { emit(c, x, y, z, FX.magic, 1.4); emit(8, x, y, z, FX.puffs, 1.2); };
    boom(TEA.x, TEA.y + 1, TEA.z, 16); flash = Math.max(flash, 0.7); const h = wizRoof.userData.h;
    if (n === 0) sched.play('spell', 6.4, (k, t) => { // the roof blows up like a balloon and wanders off
      const g = smoothstep(0.3, 1.5, t) * (1 - smoothstep(4.2, 5.2, t)), y = smoothstep(1.2, 2.8, t) * (1 - smoothstep(4.4, 5.8, t)); wizRoof.scale.set(1 + g * 0.45, 1 + g * 0.25 + Math.sin(t * 13) * 0.05 * g, 1 + g * 0.45); wizRoof.position.set(h.x + Math.sin(t * 1.9) * 1.4 * y, h.y + y * 3.6, h.z + Math.cos(t * 1.4) * 0.9 * y); wizRoof.rotation.set(Math.sin(t * 2.3) * 0.25 * y, t * y * 1.2, Math.sin(t * 2.9) * 0.3 * y); if (t > 0.35 && k0 === 0) { k0 = 1; say('blow', wizRoof.position); } if (t > 5.7 && k0 === 1) { k0 = 2; say('lid', wizRoof.position); emit(10, h.x, h.y, h.z, FX.dust); }
    }, () => { wizRoof.position.set(h.x, h.y, h.z); wizRoof.rotation.set(0, 0, 0); wizRoof.scale.setScalar(1); });
    else if (n === 1) sched.play('spell', 6.8, (k, t) => { // the crowd is briefly poultry
      const on = t > 0.9 && t < 5.6; if (t > 0.9 && !k0) { k0 = 1; say('cluck', V(2, 1, 6)); for (const p of crowd) boom(p.x, 1, p.z, 3); } if (t > 5.6 && k0 === 1) { k0 = 2; say('zap', V(2, 1, 6), 0.6, 1.3); for (const p of crowd) { boom(p.x, 1, p.z, 3); p.hop = 0.6; } }
      crowd.forEach((p, i) => { p.hidden = on; const o = spare[i]; if (i > 8) return; o.scale.setScalar(on ? 1.5 : TINY); o.position.set(p.x + Math.sin(t * 2 + i) * 0.25, Math.abs(Math.sin(t * 6 + i * 1.3)) * 0.25, p.z); o.rotation.set(Math.sin(t * 9 + i) > 0.4 ? 0.7 : 0, Math.sin(t * 1.7 + i * 2) * 1.2, 0); });
    }, () => { crowd.forEach((p, i) => { p.hidden = false; spare[i].scale.setScalar(TINY); }); });
    else if (n === 2) { say('ribbit', V(0, 1, 13)); sched.play('spell', 7.6, (k, t) => { for (const f of frogs) if (!f.on && t > 0.6 + f.i * 0.17 && t < 3) Object.assign(f, { on: 1, x: -5.5 + mod(f.i * 3.7, 14), y: 9.5, z: 11.6 + mod(f.i * 1.3, 3.4), vy: 0, ry: f.i * 2, life: 5 }); if (t > 0.5 && !k0) { k0 = 1; say('ribbit', V(4, 1, 13)); } }); } else sched.play('spell', 7, (k, t) => { // cake again
      const on = bump(clamp01((t - 0.7) / 5.6), 0.02, 0.97); if (t > 0.7 && !k0) { k0 = 1; boom(h.x, h.y + 1.5, h.z, 30); say('done', wizRoof.position); } if (t > 6.2 && k0 === 1) { k0 = 2; boom(h.x, h.y + 1.5, h.z, 24); say('zap', wizRoof.position, 0.6, 0.8); }
      const c = t > 0.7 && t < 6.25; cupcake.position.set(h.x, h.y, h.z); cupcake.scale.setScalar(c ? Math.max(TINY, pop((t - 0.7) / 0.9) * (0.9 + on * 0.1)) : TINY); cupcake.rotation.set(0, t * 0.8, Math.sin(t * 6) * 0.05); wizRoof.scale.setScalar(c ? TINY : pop(clamp01((t - 6.25) / 0.7)) || 1);
    }, () => { cupcake.scale.setScalar(TINY); wizRoof.scale.setScalar(1); });
    return true;
  }
  function stepFrogs(dt, t) {
    let live = false;
    for (const f of frogs) { if (!f.on) continue; live = true; f.life -= dt; f.vy -= 12 * dt; f.y += f.vy * dt; if (f.y > 0.02) { f.x += Math.sin(f.ry) * dt * 1.7 * f.moving; f.z += Math.cos(f.ry) * dt * 1.7 * f.moving; } else { f.y = 0; if (f.vy < -4) { emit(3, f.x, 0.05, f.z, FX.dust, 0.6); f.rest = 0.5 + Math.random() * 0.4; } f.vy = 0; f.rest -= dt; if (f.rest < 0) { f.rest = 0.25 + Math.random() * 0.6; f.vy = 3.8 + Math.random(); f.moving = 1; f.ry += (Math.random() - 0.5) * 1.6; if (Math.random() < 0.3) say('croak', f.o.position, 0.3); } } if (f.life < 0) { f.on = 0; emit(4, f.x, f.y + 0.2, f.z, FX.magic, 0.5); f.o.scale.setScalar(TINY); continue; } f.o.position.set(f.x, f.y, f.z); f.o.rotation.set(-f.vy * 0.07, f.ry, 0); f.o.scale.setScalar(1.35); }
    frogMesh.visible = live; henMesh.count = spare.some((o) => o.scale.x > 0.01) ? 16 : 5;
  }
  for (const f of frogs) { f.moving = 0; f.rest = 0.5; }

  // ---- short turns
  function juggleUp() { if (sched.has('jester')) return false; let n = 0; say('juggle', jester.root.position); sched.play('jester', 6.6, (k, t) => { jester.go = smoothstep(0, 2.4, t) * (t < 3 ? 1 : 0); if (t > 3 && t < 5.9) { jester.loose = true; juggle.forEach((o, i) => { const u = t - 3 - i * 0.17, q = u < 0 ? 0 : u; const y = u < 0 ? 5.2 : Math.max(0.14, u < 0.55 ? 5.2 - 11.6 * q * q : 1.7 + 3.2 * (u - 0.55) - 7 * (u - 0.55) ** 2); if (u > 0.55 && n === i) { n++; say('bonk', jester.root.position, 0.8, 1 + i * 0.12); jester.sit = Math.min(1, jester.sit + 0.25); } const out = Math.max(0, Math.min(u - 0.55, 1)) * 1.1; o.position.set(jester.x + Math.cos(i * 1.3) * out, y, jester.z + 0.1 + Math.sin(i * 1.3) * out); }); } else jester.loose = false; if (t > 5) jester.sit = Math.max(0, 1 - (t - 5) * 1.6); }, () => { jester.sit = jester.go = 0; jester.loose = false; nearby(jester.x, jester.z, 7, 1.5); }); return true; }
  smith.hit = () => { emit(smith.fast ? 9 : 4, AN[0], 0.95, AN[1], FX.spark, smith.fast ? 1.2 : 0.8); if (smith.fast || Math.random() < 0.16) say('clang', V(...[AN[0], 1, AN[1]]), smith.fast ? 0.8 : 0.16); };
  function forge() { if (sched.has('smith')) return false; let n = 0; sched.play('smith', 6, (k, t) => { smith.fast = t < 2.5 ? 1 : 0; smith.show = t > 2.6 && t < 5.4; hearth.userData.f.flare = t < 2.5 ? 0.5 : 0; const on = t > 2.6 && t < 5.4; bar.scale.setScalar(on ? TINY : 1); pan.scale.setScalar(on ? 1.7 : TINY); { const u = clamp01((t - 2.6) / 2.8), out = Math.sin(u * Math.PI); pan.position.set(AN[0] + out * 0.5, 1.4 + out * 3.0, AN[1] + 0.15 + smoothstep(0, 0.3, u) * (1 - smoothstep(0.75, 1, u)) * 2.0); pan.rotation.set(0.7 + smoothstep(0.35, 0.65, u) * TAU, FORGE.ry + 0.4, Math.sin(t * 5) * 0.15); } if (t > 2.6 && !n) { n = 1; say('done', V(AN[0], 1, AN[1])); emit(16, AN[0], 1.4, AN[1], FX.party, 0.6); emit(8, AN[0], 1.4, AN[1], FX.smoke); } if (on) smith.head.rotation.z = Math.sin(t * 6) * 0.15; }, () => { smith.fast = 0; smith.show = false; pan.scale.setScalar(TINY); bar.scale.setScalar(1); }); return true; }

  // ---- the sword that will not budge
  let tug = 0; const HOB = { x: strong.x, z: strong.z }, spot = [ANVIL.x, ANVIL.z - 0.72];
  strong.act = (t) => { const p = strong; if (p.job) p.job(t); else { L(p, 2.6 + Math.sin(t * 5) * 0.15, 0.3); p.body.rotation.x = 0.05; p.head.rotation.z = 0.12; } };
  function heave() {
    if (sched.has('sword')) return false; const n = tug++ % 3; let q = 0; const p = strong, hen = spare[10];
    sched.play('sword', n === 2 ? 8 : 7, (k, t) => {
      const go = t < 5.4 && n < 2, dt2 = tick; if (n < 2) { if (t < 1.2) { p.job = null; walkTo(p, spot[0], spot[1], 2.2, dt2); } else if (t > 5.6) { p.job = null; walkTo(p, HOB.x, HOB.z, 2.2, dt2); } }
      if (go && t > 1.2) p.walk = 0;
      if (n === 0) { // it stretches
        const s = t > 1.4 && t < 3.6 ? smoothstep(1.4, 3.5, t) : 0, b = t > 3.6 ? Math.sin((t - 3.6) * 26) * Math.exp(-(t - 3.6) * 3) * 0.5 : 0; sword.scale.set(1 - s * 0.3, 1 + s * 1.5 + b, 1); sword.rotation.z = t > 3.6 ? b * 0.8 : Math.sin(t * 30) * 0.03 * s;
        if (t > 1.3 && t < 3.6) p.job = (tt) => { face(p, 0, 0.1); L(p, 1.5 + s * 1.3, -0.12); R(p, 1.5 + s * 1.3, -0.12); p.body.rotation.x = -0.25 * s + Math.sin(tt * 31) * 0.03; };
        else if (t >= 3.6 && t < 5.4) p.job = () => { const u = clamp01((t - 3.6) / 0.5); p.z = lerp(spot[1], spot[1] - 1.1, u); p.root.position.z = p.z; p.root.position.y = Math.sin(u * Math.PI) * 0.7 - 0.42 * smoothstep(0.7, 1, u); p.body.rotation.x = -0.35; p.legL.rotation.x = p.legR.rotation.x = -1.5; L(p, 0.5, 0.9); R(p, 0.5, 0.9); };
        if (t > 1.3 && q === 0) { q = 1; say('strain', p.root.position); } if (t > 3.6 && q === 1) { q = 2; say('boing', p.root.position); } if (t > 4.1 && q === 2) { q = 3; say('thud', p.root.position); emit(10, p.x, 0.1, p.z, FX.dust); nearby(p.x, p.z, 6, 0.8); }
      } else if (n === 1) { // everything comes up but the sword
        const up = bump(clamp01((t - 1.8) / 3.2), 0.3, 0.93); anvil.position.y = up * 1.15; anvil.rotation.set(0, up * Math.sin(t * 1.3) * 0.5, Math.sin(t * 7) * 0.1 * up); if (t > 1.3 && t < 5.2) p.job = (tt) => { face(p, 0, 0.1); L(p, 1.5 + up * 1.1, -0.12); R(p, 1.5 + up * 1.1, -0.12); p.body.rotation.x = -0.12 * up; p.legL.rotation.x = Math.sin(tt * 8) * 0.25 * up; p.legR.rotation.x = -Math.sin(tt * 8) * 0.25 * up; };
        if (t > 1.4 && q === 0) { q = 1; say('strain', p.root.position); } if (t > 4.95 && q === 1) { q = 2; anvil.position.y = 0; say('thud', p.root.position); say('clang', p.root.position, 0.6, 0.6); emit(18, ANVIL.x, 0.1, ANVIL.z, FX.dust, 1.5); for (const f of [...folk]) if (Math.hypot(f.x - ANVIL.x, f.z - ANVIL.z) < 9) f.hop = 0.45; }
      } else { // and then a hen has a go
        const a = clamp01(t / 1.3), up = smoothstep(2.6, 3.4, t) * (1 - smoothstep(6, 6.4, t)), off = smoothstep(6.5, 7.8, t); hen.scale.setScalar(t < 7.8 ? 1.5 : TINY); hen.position.set(lerp(lerp(ANVIL.x + 3, ANVIL.x + 0.02, a), ANVIL.x + 3.4, off), a < 1 ? Math.abs(Math.sin(a * 9)) * 0.4 + smoothstep(0.7, 1, a) * 1.72 : off > 0 ? Math.max(0, lerp(1.72, 0, off * 1.4)) + Math.abs(Math.sin(off * 10)) * 0.3 : 1.72 + up * 1.25, lerp(ANVIL.z + 0.4, ANVIL.z, a)); hen.rotation.set(Math.sin(t * 8) * 0.12, a < 1 ? -1.57 : off > 0 ? 1.57 : t * 1.3 * up, 0); sword.position.y = 0.62 + up * 1.25; sword.rotation.z = up * Math.sin(t * 3) * 0.06;
        henCrown.scale.setScalar(up > 0.4 ? 0.62 : TINY); henCrown.position.set(hen.position.x + Math.sin(hen.rotation.y) * 0.32, hen.position.y + 0.98, hen.position.z + Math.cos(hen.rotation.y) * 0.32);
        if (t > 1.2 && q === 0) { q = 1; say('cluck', hen.position, 0.7); } if (t > 2.7 && q === 1) { q = 2; say('hail', hen.position); emit(26, ANVIL.x, 2.6, ANVIL.z, FX.party, 0.9); nearby(ANVIL.x, ANVIL.z, 14, 3); } if (t > 6.35 && q === 2) { q = 3; say('clang', hen.position, 0.5, 1.4); } if (t > 2.8 && t < 6) p.job = () => { p.root.position.y = -0.4; p.legL.rotation.x = p.legR.rotation.x = -1.5; L(p, 2.6, -0.3); R(p, 2.6, -0.3); p.head.rotation.x = 0.3; }; else p.job = null;
      }
    }, () => { p.job = null; p.x = HOB.x; p.z = HOB.z; p.walk = 0; sword.scale.setScalar(1); sword.rotation.z = 0; sword.position.y = 0.62; anvil.position.y = 0; anvil.rotation.set(0, 0, 0); hen.scale.setScalar(TINY); henCrown.scale.setScalar(TINY); });
    return true;
  }
  sword.position.y = 0.62;

  // ---- the drawbridge, with a guard who is always standing in the wrong place
  function gate() { if (bridge.to || bridge.up > 0.02) { say('knock', V(1, 1, 2)); return; } bridge.to = 1; bridge.wait = 3.4; bridge.rider = 1; bridge.lz = 2.55; say('horn', V(1, 6, 1), 0.7); }
  function stepGate(dt) {
    const b = bridge, clearB = !walkers.some((p) => p.z > 0.9 && p.z < 4.4 && Math.abs(p.x - 1) < 1.2), g = guards[0], was = b.up;
    if (b.to && b.up < 1 && (clearB || b.up > 0)) { if (b.up === 0) say('bridge', V(1, 1, 3)); b.up = Math.min(1, b.up + dt / 2.1); if (b.up >= 1) say('thud', V(1, 2, 1), 0.6); } else if (b.to && b.up >= 1) { if ((b.wait -= dt) < 0) { b.to = 0; say('bridge', V(1, 1, 3), 0.8); } } else if (!b.to && b.up > 0) { b.up = Math.max(0, b.up - dt / 1.9); if (!b.up) { say('thud', V(1, 0, 4), 0.8); emit(14, 1, 0.1, 4.3, FX.dust, 1.2); gust = Math.max(gust, 0.4); } }
    const a = -1.48 * smoothstep(0, 1, b.up); b.rotation.x = a; grate.position.y = lerp(2.4, 0.02, b.to ? smoothstep(0.35, 0.6, b.up) : smoothstep(0.5, 1, b.up)); if (b.to && was < 0.58 && b.up >= 0.58) say('grate', V(1, 1, 1));
    const ez = GATE.z + 0.05 + 1.9 * Math.cos(a), ey = 0.16 - 1.9 * Math.sin(a); chains.forEach((c, i) => { const x = GATE.x + (i ? 0.92 : -0.92); span(c, x, ey, ez, x, 3.0, GATE.z + 0.06, 0.03); });
    if (b.rider === 1) { // hops on, goes up with it, slides down the middle, walks home
      g.scare = 1; g.x += (GATE.x - 0.3 - g.x) * ease(8, dt); if (b.up > 0.4) { b.slide = (b.slide || 0) + dt * 4; b.lz = Math.max(0.5, b.lz - b.slide * dt); } const s = clamp01(b.up * 6 + 0.2); g.z += (GATE.z + 0.05 + b.lz * Math.cos(a) - 0.0 - g.z) * (b.up > 0 ? 1 : ease(8, dt)); g.y = lerp(g.y, 0.16 - b.lz * Math.sin(a) + 0.03, s); if (!b.to && b.up <= 0) { b.rider = 2; b.slide = 0; }
      if (b.lz <= 0.52 && b.to) { g.y = 0.2; g.z = GATE.z + 0.42; }
    } else if (b.rider === 2) { g.scare = 0; g.y += ((g.z < 4.3 ? 0.17 : 0) - g.y) * ease(12, dt); if (walkTo(g, g.hx, g.hz, 1.6, dt)) { face(g, 0, dt); if (Math.abs(mod(g.ry + 1, TAU) - 1) < 0.05) { b.rider = 0; g.walk = 0; g.y = 0; } } }
  }
  guards.forEach((p) => { p.hx = p.x; p.hz = p.z; const base = p.act; p.act = (t, dt) => { p.salute = Math.max(0, (p.salute || 0) - dt); base(t, dt); if (p.scare) { L(p, 2.6 + Math.sin(t * 15) * 0.4, 0.5); R(p, 2.6 - Math.sin(t * 15) * 0.4, 0.5); if (p.y > 0.5) { p.legL.rotation.x = Math.sin(t * 17) * 0.6; p.legR.rotation.x = -Math.sin(t * 17) * 0.6; } } if (p.bonk > 0) { p.bonk -= dt; p.hat.position.y = 0.3 - 0.2 * clamp01(p.bonk * 2); p.hat.rotation.y += dt * 9; p.body.rotation.z = Math.sin(t * 10) * 0.1; } }; });

  // ---- Burble: glides up and down the moat with her eyes out
  let peek = 0;
  function stepBurble(t, dt) {
    const b = burble; b.call = Math.max(0, (b.call || 0) - dt); b.gulp = Math.max(0, b.gulp - dt); const stop = b.call > 0 || b.gulp > 0 || sched.has('burble');
    if (!stop) { b.a += b.dir * dt * 0.045; if (b.a > 1.08) b.dir = -1; if (b.a < 0.15) b.dir = 1; }
    const x = K.x + Math.cos(b.a) * K.rx * 1.21, z = K.z + Math.sin(b.a) * K.rz * 1.21, ry = stop ? 0.5 : Math.atan2(-Math.sin(b.a) * K.rx * b.dir, Math.cos(b.a) * K.rz * b.dir); b.ry = (b.ry === undefined ? ry : b.ry) + (mod(ry - (b.ry ?? ry) + Math.PI, TAU) - Math.PI) * ease(1.6, dt);
    b.want = sched.has('burble') ? b.want : b.call > 0 || b.gulp > 0 ? 1 : 0.42 + 0.2 * Math.sin(t * 0.5) - 0.25 * sleepy; b.up += (b.want - b.up) * ease(4, dt); b.root.position.set(x, WATER_Y - 0.06 + Math.sin(t * 1.1) * 0.05, z); b.root.rotation.set(Math.sin(t * 0.9) * 0.03, b.ry, Math.sin(t * 0.7) * 0.03);
    b.neck.position.y = lerp(-2.7, -0.5, b.up); b.neck.rotation.set(0.05 * Math.sin(t * 1.3) - (b.call > 0 ? 0.25 : 0), Math.sin(t * 0.6) * 0.35, 0); const g = b.gulp > 0 ? Math.sin(b.gulp * 9) * 0.1 : 0; b.neck.scale.set(1 + g, 1 - g * 0.6, 1 + g); b.shell.rotation.z = (b.wob || 0) * Math.sin(t * 18) * 0.2; b.wob = Math.max(0, (b.wob || 0) - dt); if (!stop && frame % 40 === 0) emit(2, x, WATER_Y + 0.05, z, FX.water, 0.25);
  }
  function burbleTap() {
    if (sched.has('burble')) return false; const n = peek++ % 2, b = burble; let q = 0; if (n === 0) sched.play('burble', 3.8, (k, t) => { b.want = 1; if (t > 0.7 && t < 2.6) { if (!q) { q = 1; say('squirt', b.root.position); } b.neck.getWorldPosition(wp); const s = Math.sin(b.ry), c = Math.cos(b.ry), sc = 1.15; emit(3, wp.x + s * 0.8 * sc, wp.y + 1.75 * sc, wp.z + c * 0.8 * sc, FX.water, 0.35, s * 3.4 + Math.sin(t * 5), 4.2, c * 3.4); } }); else sched.play('burble', 3.8, (k, t) => { b.want = t < 1.9 ? -0.3 : 1; if (!q) { q = 1; say('plop', b.root.position); b.wob = 1.7; emit(14, b.root.position.x, 0, b.root.position.z, FX.water, 0.8); } if (t > 2 && q === 1) { q = 2; say('pop', b.root.position); emit(12, b.root.position.x, 1.6, b.root.position.z, FX.puffs, 0.9); } });
    return true;
  }

  // ---- animals, trees, houses, stalls, well
  function stepFarm(t, dt) {
    for (const o of farm) {
      o.hop = Math.max(0, o.hop - dt); if (o.ride) { o.walk = 0; for (const l of o.legs) l.rotation.x = Math.sin(t * 9) * 0.5; o.body.rotation.x = 0; continue; }
      const to = o.path ? o.path[0] : [o.tx, o.tz], dx = to[0] - o.x, dz = to[1] - o.z, d = Math.hypot(dx, dz), v = (o.path ? 2.1 : 0.55) * (o.hop > 0 ? 1.6 : 1);
      if (d > 0.08) { const s = Math.min(d, v * dt); o.x += dx / d * s; o.z += dz / d * s; o.ry += (mod(Math.atan2(dx, dz) - o.ry + Math.PI, TAU) - Math.PI) * ease(6, dt); o.walk = Math.min(1, o.walk + dt * 4); o.stride += dt * v * 5.5 / o.s; } else { o.walk = Math.max(0, o.walk - dt * 4); if (o.path) { o.path.shift(); if (!o.path.length) { o.path = null; o.tx = o.hx; o.tz = o.hz; } } else if ((o.nextMove -= dt) < 0 && sleepy < 0.5) { o.nextMove = 4 + Math.random() * 7; const a = Math.random() * TAU, r = Math.random() * 1.2; o.tx = o.hx + Math.cos(a) * r; o.tz = o.hz + Math.sin(a) * r; } }
      const graze = (1 - o.walk) * smoothstep(-0.2, 0.5, Math.sin(t * 0.5 + o.ph)) * (o.kind === 'sheep' ? 0.24 : 0.16); o.root.position.set(o.x, heightAt(o.x, o.z) + Math.abs(Math.sin(o.hop * 8)) * 0.5 * Math.min(1, o.hop * 2) + Math.abs(Math.sin(o.stride)) * 0.03 * o.walk - sleepy * 0.18 * (1 - o.walk), o.z); o.root.rotation.set(0, o.ry, 0); o.body.rotation.set(graze + Math.sin(t * 3 + o.ph) * 0.03 * (graze > 0.1 ? 1 : 0), 0, Math.sin(o.stride) * 0.06 * o.walk);
      o.legs.forEach((l, i) => { l.rotation.x = Math.sin(o.stride + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.6 * o.walk; });
    }
    for (const h of hens) { h.hop = Math.max(0, h.hop - dt); const dx = h.tx - h.x, dz = h.tz - h.z, d = Math.hypot(dx, dz); let peck = 0; if (d > 0.05) { const s = Math.min(d, dt * 1.1); h.x += dx / d * s; h.z += dz / d * s; h.ry = Math.atan2(dx, dz); } else { peck = Math.max(0, Math.sin(t * 5 + h.ph)) * 0.8 * (Math.sin(t * 0.8 + h.ph) > 0 ? 1 : 0) * (1 - sleepy); if ((h.wait -= dt) < 0 && sleepy < 0.5) { h.wait = 2 + Math.random() * 4; const a = Math.random() * TAU; h.tx = h.hx + Math.cos(a) * 0.9; h.tz = h.hz + Math.sin(a) * 0.7; } } h.o.position.set(h.x, Math.abs(Math.sin(h.hop * 9)) * 0.7 * Math.min(1, h.hop * 2) + (d > 0.05 ? Math.abs(Math.sin(t * 16)) * 0.05 : 0), h.z); h.o.rotation.set(peck, h.ry + h.hop * 6, 0); h.o.scale.setScalar(1.25); }
  }
  function animal(o) { o.hop = 1.1; if (o.o) say('cluck', o.o.position, 0.7); else say(o.kind === 'pig' ? 'oink' : 'bleat', o.root.position); for (const q of farm) if (q !== o && Math.hypot(q.x - o.x, q.z - o.z) < 5) q.hop = 0.7; emit(5, o.x, 0.2, o.z, FX.dust, 0.7); }
  function shakeTree(i) { const o = trees[i]; o.userData.shake = 1; say('leaves', o.position); emit(14, o.position.x, o.position.y + 3, o.position.z, FX.leaf); apples.forEach((a, k) => { Object.assign(a, { on: 3.4, x: o.position.x + Math.cos(k * 1.05) * 1.1, y: o.position.y + 3 + (k % 3) * 0.4, z: o.position.z + Math.sin(k * 1.05) * 1.1, vx: Math.cos(k * 1.05) * 0.9, vy: 0, vz: Math.sin(k * 1.05) * 0.9, gy: o.position.y + 0.1 }); }); }
  function stepLoose(t, dt) {
    for (const o of trees) { const u = o.userData; u.shake = Math.max(0, u.shake - dt * 0.8); if (u.shake > 0 || frame % 3 === 0) o.rotation.z = Math.sin(t * 24) * 0.07 * u.shake + Math.sin(t * 0.8 + o.position.x) * 0.012; }
    for (const a of apples) { if (a.on <= 0) continue; a.on -= dt; a.vy -= 11 * dt; a.x += a.vx * dt; a.y += a.vy * dt; a.z += a.vz * dt; if (a.y < a.gy + 0.12 && a.vy < 0) { a.y = a.gy + 0.12; a.vy *= -0.5; a.vx *= 0.8; a.vz *= 0.8; } a.o.position.set(a.x, a.y, a.z); a.o.scale.setScalar(a.on > 0 ? Math.max(TINY, Math.min(1, a.on * 2)) : TINY); }
    for (const o of fruit) { const h = o.userData.h; if (h.hop > 0) { h.hop -= dt; const u = clamp01(1 - h.hop / 1.2 - 0); o.position.y = h.y + Math.abs(Math.sin(u * Math.PI * 2.5)) * 1.05 * (1 - u); o.rotation.x = u * 9; } else if (o.position.y !== h.y) o.position.y = h.y; }
    if (chick.on > 0) { chick.on -= dt; const u = 3.6 - chick.on, o = spare[9]; o.scale.setScalar(chick.on > 0 ? 1.4 : TINY); o.position.set(chick.x + chick.dx * Math.min(u, 1.7) * 1.7, Math.max(0, chick.y + 7 * u - 7 * u * u) + (u > 1.75 ? Math.abs(Math.sin(u * 14)) * 0.15 : 0), chick.z + chick.dz * Math.min(u, 1.7) * 1.7 + Math.max(0, u - 1.75) * 1.2); o.rotation.set(u < 1.7 ? Math.sin(u * 20) * 0.4 : 0, u * (u < 1.7 ? 7 : 0) , 0); }
    const wk = well.k, y = 0.8 + 0.42 * wk - 0.6 * (well.down || 0); bucket.position.set(WELL.x, y, WELL.z); bucket.rotation.z = Math.sin(t * 6) * 0.12 * wk; span(rope, WELL.x, y + 0.14, WELL.z, WELL.x, 1.55, WELL.z, 0.025);
  }
  const chick = { on: 0 }, well = { k: 0, down: 0 };
  function house(i) { const [x, z, ry, w, , h] = HOUSES[i], [cx, cz] = at2({ x, z, ry }, w * 0.275, -0.2), y = h + 2.1; say('puff', V(cx, y, cz)); emit(22, cx, y, cz, FX.puffs, 1.3); if (chick.on <= 0) { Object.assign(chick, { on: 3.6, x: cx, y, z: cz, dx: Math.sin(ry) * 1.1, dz: Math.cos(ry) * 1.1 }); say('cluck', V(cx, y, cz), 0.8, 1.1); } }
  function market(q) { say('market', V(STALLS[q][0], 1, STALLS[q][1])); for (const o of fruit) { const h = o.userData.h; if (h.q === q) h.hop = 1.2 + h.i * 0.05; } sellers[q].cheer = 1.6; nearby(STALLS[q][0], STALLS[q][1], 3, 1); }
  function wellUp() { if (sched.has('well')) return false; let n = 0; say('well', V(WELL.x, 1, WELL.z)); sched.play('well', 5, (k, t) => { well.down = bump(clamp01(t / 1.9), 0.45, 0.6); well.k = bump(clamp01((t - 1.7) / 3), 0.15, 0.85); if (t > 2.1 && !n) { n = 1; emit(12, WELL.x, 1.4, WELL.z, FX.water, 0.7); frogs.slice(0, 2).forEach((f, i) => Object.assign(f, { on: 1, x: WELL.x, y: 1.5, z: WELL.z, vy: 4.6, ry: 0.4 - i * 1.3, life: 4.2, moving: 1 })); say('croak', V(WELL.x, 1, WELL.z)); } }, () => { well.k = well.down = 0; }); return true; }
  function light(b) { const f = b.userData.f; f.lit = 1; f.flare = 1; f.until = now + 14; say('beacon', b.position); emit(20, b.position.x, b.position.y + 0.4, b.position.z, FX.puffs, 1.4); }
  function guardTap(p) { say('clank', p.root.position); if (p.stun !== undefined) p.stun = 2; else { p.bonk = 1.8; p.salute = 2.2; } p.hop = 0.4; }
  function wave() { say('cheer', V(2, 1, 6)); [...crowd].sort((a, b) => a.x - b.x).forEach((p, i) => later(0.02 + i * 0.13, () => { p.cheer = 1.1; p.hop = 0.8; })); for (const p of walkers) p.cheer = 1.5; }
  let royalNo = 0;
  function royals() { if (royalNo++ % 2) { king.slip = 1.25; king.hop = 0.6; say('bonk', king.root.position, 0.7, 0.8); say('laugh', king.root.position, 0.8); queen.cheer = 1.6; } else { king.jig = queen.jig = 4.6; say('jig', king.root.position); for (const p of [...trumpets, cook]) p.cheer = 3; } }

  // ---- the royal tournament
  function tournament() {
    if (sched.has('tourney')) { for (const p of trumpets) p.toot = 0.7; say('horn', V(1, 6, 1)); return; }
    let q = 0; tourney = true; fly.lowTo = 1; fly.call = null; say('fanfare', V(1, 6, 1)); if (bridge.to) bridge.wait = 0;
    const burst = (n) => { const a = n * 2.4, x = 1 + Math.cos(a) * 8, y = 13 + (n % 3) * 2.2, z = -5 + Math.sin(a) * 5; emit(18, x, y, z, FX.party, 1); say('bang', V(x, y, z), 0.45, 0.9 + (n % 4) * 0.12); flash = Math.max(flash, 0.5); };
    sched.play('tourney', 19, (k, t) => {
      for (const p of trumpets) if (t < 3.3 || (t > 12.2 && t < 15.4)) p.toot = 0.2; gust = Math.max(gust, 0.45);
      const step = (at, fn) => { if (t > at && q < at) { q = at; fn(); } };
      step(0.2, () => { for (const p of folk) p.cheer = Math.max(p.cheer, 1.2 + Math.random()); });
      step(1.6, () => { if (fly.mode === 'perch') { sched.active.delete('dragon'); cook.want = 0; cook.gone = false; bitTint(mallow, '#ffffff'); cook.puff = 1; wakeUp(); say('call', clem.root.position); takeOff(); } });
      step(3.4, () => { charge(true); }); step(5.5, () => { for (const b of beacons) if (!b.userData.f.lit) light(b); });
      step(7, () => { wave(); fling(true); }); for (let i = 0; i < 9; i++) step(8.2 + i * 0.75, () => burst(i));
      step(12.1, () => { say('fanfare', V(1, 6, 1), 0.9); lids(); }); step(12.6, () => { for (const p of folk) { p.cheer = 3.5 + Math.random(); } king.jig = queen.jig = 4; }); step(14, () => { trick('loop'); });
    }, () => { tourney = false; fly.lowTo = 0; });
  }

  // ---- a gentle hop for flowers, clouds and the wind
  let hopCloud = 0;
  const bloom = (p) => { emit(12, p.x, heightAt(p.x, p.z) + 0.15, p.z, FX.bloom); say('bloom', p, 0.8); };
  const sky = () => { hopCloud = 1; say('cloud', null); };
  const blow = () => { gust = 1.7; say('flag', V(1, 7, 1)); };

  // ================================================================ WHAT A TAP HITS
  const proxies = new THREE.Group(), items = [];
  function solid(name, act, w, h, d, x, y, z, ry = 0) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), proxyMat); m.position.set(x, y, z); m.rotation.y = ry; m.userData = { name, act }; proxies.add(m); items.push(m); }
  const lidsAt = (x, z) => () => lids({ x, z });
  solid('ca_tower', lidsAt(KEEP.x, KEEP.z), 5, 10, 5, KEEP.x, 6, KEEP.z, 0.4); solid('ca_tower', lidsAt(KEEP.x, KEEP.z), 6.2, 7, 6.2, KEEP.x, 14.2, KEEP.z, 0.4); solid('ca_royals', royals, 3.4, 3.4, 1.6, BALC.x, BALC.y + 1.3, BALC.z);
  for (const [x, z, r, h] of TOWERS) solid('ca_tower', lidsAt(x, z), r * 2, h + 4, r * 2, x, h / 2 + 1, z, 0.4);
  solid('ca_tower', lidsAt(PERCH.x, PERCH.z), 3.9, 9.6, 3.9, PERCH.x, 4.8, PERCH.z, 0.4); solid('ca_cook', () => callToast(), 2, 7.4, 2, COOK.x, 3.0, COOK.z);
  for (const w of WALLS) solid('ca_tower', lidsAt((w.ax + w.bx) / 2, (w.az + w.bz) / 2), w.L, 5.4, 0.9, (w.ax + w.bx) / 2, 2.7, (w.az + w.bz) / 2, -Math.atan2(w.dz, w.dx));
  solid('ca_tower', lidsAt(-3, -5.6), 4, 6, 3, -3, 5.6, -5.6);
  for (const s of [-1, 1]) solid('ca_gate', gate, 2.3, 6.4, 2.3, GATE.x + s * 2.1, 3.0, 0.5); solid('ca_gate', gate, 2.4, 5.2, 2, GATE.x, 2.5, 0.3); solid('ca_gate', gate, 2.2, 0.5, 3, GATE.x, 0.1, 2.8);
  solid('ca_wizard', cast, 4, 14.4, 4, WIZ.x + 0.2, 6.8, WIZ.z);
  HOUSES.forEach(([x, z, ry, w, d, h], i) => solid('ca_house', () => house(i), w + 0.4, h + 1.7, d + 0.4, x, (h + 1.7) / 2, z, ry)); STALLS.forEach(([x, z, ry], i) => solid('ca_market', () => market(i), 2.7, 2.6, 1.8, x, 1.3, z, ry));
  solid('ca_smith', forge, 3.6, 3.3, 2.9, FORGE.x, 1.6, FORGE.z, FORGE.ry); solid('ca_well', wellUp, 2.1, 2.4, 1.6, WELL.x, 1.2, WELL.z); solid('ca_catapult', () => fling(true), 3, 2.8, 4, CATA.x, 1.4, CATA.z, AIM0); solid('ca_archers', volley, 3.3, 3.4, 0.8, TARGET.x, 1.7, TARGET.z);
  solid('ca_sword', heave, 1.7, 2.2, 1.3, ANVIL.x, 1.1, ANVIL.z); solid('ca_pip', () => pipTap(), 2.9, 1.3, 2.4, HAY.x, 0.65, HAY.z); solid('ca_pip', () => pipTap(), 2.7, 2.3, 1.9, BALES.x + 0.6, 1.1, BALES.z - 0.2);
  beacons.forEach((b) => solid('ca_beacon', () => light(b), 1.5, 5.6, 1.5, b.position.x, 2.8, b.position.z)); trees.forEach((o, i) => solid('ca_tree', () => shakeTree(i), 2.6 * TREES[i][2], 4.4 * TREES[i][2], 2.6 * TREES[i][2], o.position.x, o.position.y + 2.6 * TREES[i][2], o.position.z));
  for (const [x, z] of TENTS) solid('ca_knights', () => knights(), 2.6, 3.2, 2.6, x, 1.6, z); pennants.forEach(([x, y, z, l, h, , sd = 1], i) => { if (i < 2 || y > 2.5) solid('ca_flag', blow, l * 1.2, h * 1.7, 0.7, x + l * 0.45 * sd, y, z + 0.2); });
  proxies.updateMatrixWorld(true);
  function knights() { if (!charge(true)) { for (const r of riders) { r.giggle = 1.4; } say('neigh', V(2, 1, 9)); } }
  function callToast() { cook.hop = 0.8; if (fly.mode === 'perch') { if (clem.nap > 0.3) wakeUp(); if (sched.has('dragon')) say('mmm', cook.root.position); else toast(); } else { cook.want = 1; cook.cheer = 1.5; say('horn', cook.root.position, 0.6, 1.5); fly.call = 'toast'; later(1.6, () => { if (!sched.has('dragon')) cook.want = 0; }); } }
  function pipTap() { kid.tries++; if (kid.mode !== 'sit') { say('pip', kid.pos); return; } if (pip.nap > 0.4) { pip.nap = 0.2; kid.t = 0; } pipGo(kid.tries % 3 === 0); }

  const dots = []; // things that move, tapped by how near the finger is on screen: [name, node, height, radius, act]
  const dot = (name, o, y, r, act) => dots.push({ name, o, y, r, act });
  dot('ca_dragon', clem.body, 0.2, 2.1, dragonTap); dot('ca_dragon', clem.head, 0.1, 1.2, dragonTap); dot('ca_dragon', clem.tail[2], 0, 0.9, dragonTap); dot('ca_pip', pip.body, 0, 1.0, pipTap); for (const r of riders) { dot('ca_knights', r.man, 0.3, 0.9, knights); dot('ca_knights', r.body, 0, 1.0, knights); }
  for (const [list, name, act] of [[guards, 'ca_guard', guardTap], [wallers, 'ca_guard', guardTap], [trumpets, 'ca_trumpets', tournament], [[king, queen], 'ca_royals', royals], [crowd, 'ca_crowd', wave], [walkers, 'ca_crowd', wave], [archers, 'ca_archers', volley], [[cook], 'ca_cook', callToast], [[wizard], 'ca_wizard', cast], [[jester], 'ca_jester', juggleUp], [[smith], 'ca_smith', forge], [[strong], 'ca_sword', heave], [crew, 'ca_catapult', () => fling(true)], [[sellers[0]], 'ca_market', () => market(0)], [[sellers[1]], 'ca_market', () => market(1)]]) for (const p of list) dot(name, p.root, 0.8, list === trumpets ? 1.0 : 0.72, () => act(p));
  for (const o of farm) dot('ca_animals', o.root, 0.5, 0.75, () => animal(o)); for (const h of hens) dot('ca_animals', h.o, 0.25, 0.5, () => animal(h)); dot('ca_moat', burble.shell, 0.8, 1.3, burbleTap); dot('ca_moat', burble.neck, 1.6, 0.8, burbleTap);

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), sp = V(), seen = V();
  function tap(px, py) {
    ray.setFromCamera(ndc.set((px / window.innerWidth) * 2 - 1, 1 - (py / window.innerHeight) * 2), camera);
    const hit = ray.intersectObjects(items, false)[0], reachD = hit ? hit.distance : 1e9, scale = window.innerHeight / (2 * Math.tan(camera.fov * Math.PI / 360));
    let best = 1, name = '', act = null;
    for (const d of dots) {
      d.o.getWorldPosition(seen); seen.y += d.y; const far = seen.distanceTo(camera.position); if (far > reachD + 1.6 || seen.y < -3) continue;
      sp.copy(seen).project(camera); if (sp.z > 1) continue;
      const px2 = Math.hypot((sp.x + 1) / 2 * window.innerWidth - px, (1 - sp.y) / 2 * window.innerHeight - py), score = px2 / Math.max(hit ? 20 : 30, d.r * scale / far);
      if (score < best) { best = score; name = d.name; act = d.act; }
    }
    if (!act && hit) { name = hit.object.userData.name; act = hit.object.userData.act; }
    if (!act && sunDisc.visible) { sp.copy(sunDisc.position).project(camera); if (sp.z < 1 && Math.hypot((sp.x + 1) / 2 * window.innerWidth - px, (1 - sp.y) / 2 * window.innerHeight - py) < 46) { cycleTime(); return 'sun'; } }
    if (!act && ray.ray.direction.y < -0.02) { const p = V().copy(ray.ray.origin).addScaledVector(ray.ray.direction, -ray.ray.origin.y / ray.ray.direction.y), q = crag(p.x, p.z); if (q > 0.95 && q < 1.42) { name = 'ca_moat'; emit(14, p.x, WATER_Y + 0.1, p.z, FX.water); act = () => { say('plop', p, 0.8); burbleTap(); }; } else if (q <= 0.95) { name = 'ca_tower'; act = () => lids(p); } else { name = 'ca_ground'; act = () => bloom(p); } }
    if (!act) { name = 'ca_sky'; act = sky; }
    act();
    return name;
  }

  // ================================================================ EVERY FRAME
  const mistC = C('#000000'), EMBER = C('#7a2c0a'), hiddenY = -20;
  function stepFolk(t, dt) { for (const p of folk) { stand(p, t, dt); if (p.act) p.act(t, dt); if (p.act && p.walk) { p.root.rotation.y = p.ry; } if (p.act && p !== king && p !== queen && p !== strong) { p.root.position.x = p.x; p.root.position.z = p.z; if (p !== jester) p.root.rotation.y = p.ry; } if (p.hidden) p.root.position.y = hiddenY; } const h = cook.hat, f = h.userData; if (f.fly > 0) { f.fly -= dt * 0.45; const u = 1 - f.fly; h.position.set(-Math.sin(u * Math.PI) * 1.2, 0.3 + Math.sin(u * Math.PI) * 3.4, Math.sin(u * Math.PI) * 0.6); h.rotation.y = u * 20; if (f.fly <= 0) { h.position.set(0, 0.3, 0); h.rotation.y = 0; } } }
  function stepFlames(t, dt) {
    for (const o of flames) { const f = o.userData.f; f.flare = Math.max(0, f.flare - dt * 0.7); if (f.kind === 2 && !isNight && f.lit && f.until !== undefined && now > f.until) f.lit = Math.max(0, f.lit - dt * 0.6); const on = f.kind === 0 ? torchK : f.kind === 1 ? 1 : f.lit, w = Math.sin(t * 13 + f.ph) * 0.12 + Math.sin(t * 23 + f.ph * 2) * 0.08; o.scale.set(Math.max(TINY, f.s * on * (1 + w * 0.5 + f.flare * 0.7)), Math.max(TINY, f.s * on * (1 + w + f.flare * 1.2)), Math.max(TINY, f.s * on * (1 + w * 0.5 + f.flare * 0.7))); o.rotation.set(Math.sin(t * 7 + f.ph) * 0.1, t * 2 + f.ph, Math.sin(t * 9 + f.ph) * 0.1 - gust * 0.3); }
    if (Math.random() < dt * 5) { const b = flames[Math.floor(Math.random() * flames.length)], f = b.userData.f; if (b.scale.x > 0.3) emit(1, b.position.x, b.position.y + 0.6 * f.s, b.position.z, FX.spark, 0.3); }
    if (Math.random() < dt * 1.2) { const h = HOUSES[Math.floor(Math.random() * 4)], [x, z] = at2({ x: h[0], z: h[1], ry: h[2] }, h[3] * 0.275, -0.2); emit(1, x, h[5] + 2.1, z, FX.smoke, 0.7); } if (Math.random() < dt * 1.5) { const [x, z] = at2(FORGE, -0.7, -0.8); emit(1, x, 3.6, z, FX.smoke); } if (Math.random() < dt * 1.4) emit(1, WIZ.x - 2.2, 10.1, WIZ.z + 0.5, FX.magic, 0.12);
  }
  function stepEyes(t) { for (const { o, d } of eyes) { const nap = d.nap || 0, ph = d === clem ? 0 : d === pip ? 1.3 : 2.7, b = mod(t * 0.31 + ph, 1) < 0.035 || nap > 0.5 ? 0.12 : 1; o.userData.s[1] = o.userData.s[0] * b; } }
  function update(dt, t) {
    now = t; tick = dt; gust = Math.max(0, gust - dt * 0.5); flash = Math.max(0, flash - dt * 1.6);
    sched.update(dt); idle.update(dt);
    stepClem(t, dt); poseDragon(clem, t, dt); stepPip(t, dt); poseDragon(pip, t, dt); breathe(dt);
    stepGate(dt); stepBurble(t, dt); stepCata(dt); stepFolk(t, dt); stepJoust(t, dt); stepFarm(t, dt); stepRoofs(dt); stepArrows(dt); stepFrogs(dt, t); stepLoose(t, dt); stepFlames(t, dt); stepEyes(t);
    for (const k in only) only[k].visible = T[k].nodes[0].scale.x > 0.01;
    rig.updateMatrixWorld(); push(); stepWelds();
    if (frame % 2) stepFlags(t); else { const a = WP.array; for (let i = 0; i < WP.count; i++) { const x = waterBase[i * 3], z = waterBase[i * 3 + 2]; a[i * 3 + 1] = WATER_Y + 0.05 * Math.sin(x * 1.3 + t * 1.5) + 0.04 * Math.sin(z * 1.7 - t * 1.9 + x * 0.4); } WP.needsUpdate = true; }
    if (Math.random() < dt * 0.5 && jester.go < 0.1 && !isNight) emit(1, jester.x + (Math.random() - 0.5), 2.2, jester.z, FX.note, 0.5);
    hopCloud = Math.max(0, hopCloud - dt * 0.7); clouds.position.y = Math.abs(Math.sin(hopCloud * Math.PI * 2)) * 10 * hopCloud; clouds.rotation.y = Math.sin(t * 0.008) * 0.08;
    pc.copy(EMBER).multiplyScalar(flash * (0.1 + torchK * 0.12)).add(mistC); for (const m of [groundMat, stoneMat, farMat, instMat, clothMat, weldMat]) m.emissive.copy(pc);
    const g = poolK * (0.93 + 0.05 * Math.sin(t * 9) + 0.03 * Math.sin(t * 17)); pools.visible = g > 0.02; poolMat.color.setScalar(g);
    stepParticles(dt); frame++;
  }
  loadNode.rotation.set(0, 0, 0); fly.t = 2; stepRoofs(0);
  update(0, 0);

  const api = {
    group, presets: PRESETS,
    camera: { pos: [2.2, 12.4, 34.2], target: [1, 5.5, -1], minDistance: 12, maxDistance: 40, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 60, far: 430, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['ca_day', 'ca_night'],
    joins: ['ca_dragon', 'ca_pip', 'ca_trumpets', 'ca_royals', 'ca_knights', 'ca_catapult', 'ca_archers', 'ca_wizard', 'ca_jester', 'ca_smith', 'ca_sword', 'ca_gate', 'ca_moat', 'ca_cook', 'ca_beacon', 'ca_house', 'ca_market', 'ca_well', 'ca_animals', 'ca_guard', 'ca_tower', 'ca_flag', 'ca_crowd', 'ca_tree', 'ca_ground', 'ca_sky'],
    update, tap, busy: () => sched.busy() || bridge.up > 0 || !!fly.trick,
    onLighting(cur) {
      const c = cur.colors, n = cur.nums;
      waterMat.color.copy(c.water); waterMat.emissive.copy(c.sheen); cloudMat.color.copy(c.cloud); cloudMat.emissive.copy(c.cloudGlow); winMat.color.copy(c.winC); mistC.copy(c.mist); eyeMat.color.copy(c.fxC).lerp(pc.set('#ffffff'), 0.4);
      torchK = n.torch; poolK = n.pool; sleepy = n.sleep; dimK = (c.fxC.r + c.fxC.g + c.fxC.b) / 3;
    },
    onTime(name) { const was = isNight; isNight = name === 'night'; for (const b of beacons) { const f = b.userData.f; f.lit = 0; f.aimed = false; f.until = undefined; } if (isNight && !was) fly.wait = Math.min(fly.wait, 2.5); if (!isNight) fly.wait = Math.max(fly.wait, 4); audio.setBeds([isNight ? 'ca_night' : 'ca_day']); },
    reset() { fly.call = null; },
    debug: { parts: Object.fromEntries(Object.keys(T).map((k) => [k, (batches.find((b) => b.nodes === T[k].nodes) || {}).m])), welds, sched, idle, fly, clem, pip, kid, bridge, burble, joust, riders, folk, dots, items, beacons, roofs, frogs, farm, flock, state: () => ({ mode: fly.mode, sleepy, tourney, loaded }), acts: { toast, sneeze, takeOff, trick, pipGo, charge, lids, fling, volley, cast, juggleUp, forge, heave, gate, burbleTap, animal, shakeTree, house, market, wellUp, light, wave, royals, tournament, sky, blow, callToast, dragonTap } },
    dispose() {
      sched.active.clear(); idle.active.clear();
      for (const { m } of batches) m.dispose();
      disposeObject(group); disposeObject(proxies);
      for (const m of [groundMat, stoneMat, farMat, instMat, clothMat, weldMat, cloudMat, waterMat, winMat, flameMat, eyeMat, poolMat, proxyMat]) m.dispose();
    },
  };
  return api;
}

// ================================================================== SOUNDS
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const reps = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
const lute = (s, at, n, vol = 0.4, dur = 0.7) => { s.tone({ at, dur, type: 'triangle', f: hz(n), vol, attack: 0.003 }); s.tone({ at, dur: dur * 0.35, type: 'sawtooth', f: hz(n), low: 1800, vol: vol * 0.3, attack: 0.002 }); };
const brass = (s, at, n, dur, vol = 0.3) => { s.tone({ at, dur, type: 'sawtooth', f: hz(n), low: 1700, vol, env: [[0.03, 1], [dur * 0.7, 0.75], [dur, 0]] }); s.tone({ at, dur, type: 'triangle', f: hz(n), vol: vol * 0.8, env: [[0.02, 1], [dur * 0.8, 0.6], [dur, 0]] }); };
const drum = (s, at, f = 110, vol = 0.8) => { s.tone({ at, dur: 0.25, f: [[0, f], [0.2, f * 0.45]], vol, attack: 0.002 }); s.noise({ at, dur: 0.1, type: 'lowpass', f: 900, vol: vol * 0.45, attack: 0.002 }); };
const ding = (s, at, f, vol = 0.4, dur = 0.8) => [1, 2.76, 5.4].forEach((m, i) => s.tone({ at, dur: dur / (1 + i), f: f * m, vol: vol / (1 + i * 1.4), attack: 0.001 }));
const voice = (s, at, dur, a, b, vol, low = 1300) => s.tone({ at, dur, type: 'sawtooth', f: [[0, a], [dur * 0.4, b], [dur, a * 0.92]], low, vib: [6, a * 0.015], vol, env: [[0.04, 1], [dur * 0.7, 0.8], [dur, 0]] });
const SOUNDS = {
  // backgrounds: sparrows, a far-off hammer and a lute that never quite finishes its tune; crickets, an owl, the moat
  ca_day: [25, 0.085, 0, (s) => {
    s.noise({ dur: 25, type: 'lowpass', f: 320, vol: 0.18, env: [[0, 1], [25, 1]] });
    [[0.6, 62], [1.0, 69], [1.4, 72], [1.8, 74], [2.6, 72], [3.0, 69], [3.4, 65], [4.2, 67], [4.6, 72], [5.0, 76], [5.8, 74], [11, 60], [11.4, 67], [11.8, 71], [12.2, 74], [13, 72], [13.4, 71], [13.8, 67], [14.6, 69], [15.0, 65], [15.4, 62], [18.6, 57], [19, 64], [19.4, 69], [19.8, 72], [20.6, 71], [21, 69], [21.4, 74]].forEach(([at, n]) => lute(s, at, n, 0.42, 1.3));
    [8.2, 8.8, 9.4, 16.6, 17.2].forEach((at) => ding(s, at, 1450, 0.1, 0.5));
    [2.3, 6.4, 7.6, 10.1, 14.2, 17.8, 22.6].forEach((at, i) => reps(3 + i % 3, (k) => s.tone({ at: at + k * 0.12, dur: 0.07, f: [[0, 3100 + i * 130], [0.06, 4100]], vol: 0.16 })));
  }],
  ca_night: [19, 0.075, 0, (s) => {
    s.noise({ dur: 19, type: 'lowpass', f: 260, vol: 0.3, env: [[0, 1], [19, 1]] });
    for (let at = 0.4; at < 17.6; at += 1.25) reps(3, (i) => s.tone({ at: at + i * 0.06, dur: 0.04, f: 4050, vol: 0.22 }));
    [[4, 390], [4.5, 390], [4.9, 350], [13.2, 420], [13.8, 370]].forEach(([at, f]) => s.tone({ at, dur: 0.36, f: [[0, f], [0.3, f * 0.92]], vol: 0.4, env: [[0.08, 1], [0.25, 0.7], [0.36, 0]] }));
    [[1.5, 57], [2.3, 64], [3.1, 60], [7.5, 55], [8.3, 62], [9.1, 59], [10.8, 57], [15.4, 53], [16.2, 60]].forEach(([at, n]) => lute(s, at, n, 0.25, 2));
  }],
  // the dragon
  ca_breath: [1.6, 0.4, 0.03, (s) => { s.noise({ dur: 1.5, f: [[0, 300], [1.3, 1300]], q: 1, vol: 0.8, env: [[1.2, 1], [1.5, 0]] }); s.tone({ dur: 1.4, type: 'sawtooth', f: [[0, 90], [1.3, 170]], low: 420, vol: 0.3, vib: [17, 6], env: [[1, 1], [1.4, 0]] }); }],
  ca_fire: [1.9, 0.55, 0.04, (s) => { s.noise({ dur: 1.8, type: 'lowpass', f: [[0, 500], [0.25, 2300], [1.2, 1500], [1.8, 300]], vol: 1, env: [[0.12, 1], [1.2, 0.8], [1.8, 0]], flutter: [15, 0.3] }); s.tone({ dur: 1.5, type: 'sawtooth', f: [[0, 120], [0.3, 95], [1.4, 70]], low: 300, vol: 0.5, vib: [21, 9], env: [[0.1, 1], [1.1, 0.7], [1.5, 0]] }); }],
  ca_call: [1.6, 0.5, 0.05, (s) => { s.tone({ dur: 1.4, type: 'sawtooth', f: [[0, 190], [0.35, 420], [0.8, 360], [1.35, 170]], low: 1100, vol: 0.6, vib: [9, 16], env: [[0.08, 0.8], [0.4, 1], [1, 0.7], [1.4, 0]] }); s.tone({ dur: 1.4, f: [[0, 380], [0.35, 840], [0.8, 720], [1.35, 340]], vol: 0.3, env: [[0.1, 1], [1, 0.6], [1.4, 0]] }); }],
  ca_flap: [2.0, 0.45, 0.04, (s) => reps(4, (i) => s.noise({ at: i * 0.45, dur: 0.4, type: 'lowpass', f: [[0, 900], [0.3, 220]], vol: 1 - i * 0.16, attack: 0.08 }))],
  ca_land: [0.8, 0.45, 0.05, (s) => { drum(s, 0, 85, 1); s.noise({ at: 0.05, dur: 0.6, f: 2600, q: 0.8, vol: 0.4, attack: 0.03 }); }],
  ca_snore: [2.0, 0.3, 0.06, (s) => { s.noise({ dur: 1.0, f: [[0, 220], [0.9, 420]], q: 2, vol: 0.9, env: [[0.8, 1], [1, 0]], flutter: [24, 0.6] }); s.tone({ at: 1.1, dur: 0.8, f: [[0, 520], [0.7, 280]], vol: 0.35, env: [[0.1, 1], [0.8, 0]] }); }],
  ca_sneeze: [4.2, 0.8, 0, (s) => { [0.35, 0.95, 1.55].forEach((at, i) => { s.tone({ at, dur: 0.5, type: 'sawtooth', f: [[0, 170 + i * 45], [0.45, 270 + i * 80]], low: 900 + i * 300, vol: 0.35 + i * 0.1, env: [[0.3, 1], [0.5, 0]] }); s.noise({ at, dur: 0.5, f: [[0, 500], [0.45, 1500]], q: 1, vol: 0.4, env: [[0.4, 1], [0.5, 0]] }); }); s.noise({ at: 2.25, dur: 1.1, type: 'lowpass', f: [[0, 4200], [0.2, 2200], [1, 260]], vol: 1, attack: 0.004 }); s.tone({ at: 2.25, dur: 0.5, type: 'sawtooth', f: [[0, 520], [0.4, 110]], low: 1600, vol: 0.7 }); [3.2, 3.4].forEach((at) => s.tone({ at, dur: 0.14, f: [[0, 500], [0.12, 390]], vol: 0.25 })); }],
  ca_mmm: [1.2, 0.4, 0.04, (s) => voice(s, 0, 1.1, 175, 235, 0.7, 600)],
  ca_gulp: [0.7, 0.6, 0.06, (s) => { s.tone({ dur: 0.22, f: [[0, 420], [0.18, 130]], vol: 0.9 }); s.tone({ at: 0.28, dur: 0.2, f: [[0, 140], [0.16, 330]], vol: 0.7 }); }],
  ca_burp: [0.8, 0.5, 0.06, (s) => s.tone({ dur: 0.7, type: 'sawtooth', f: [[0, 120], [0.25, 88], [0.65, 125]], low: 620, vib: [25, 15], vol: 0.8, env: [[0.04, 1], [0.5, 0.8], [0.7, 0]] })],
  ca_pip: [0.9, 0.35, 0.08, (s) => [0, 0.2, 0.42].forEach((at, i) => s.tone({ at, dur: 0.18, type: 'triangle', f: [[0, 720 + i * 120], [0.07, 1250 + i * 160], [0.17, 860]], vol: 0.6 }))],
  ca_flop: [1.0, 0.45, 0.06, (s) => { s.noise({ dur: 0.45, f: 2300, q: 0.6, vol: 0.9, attack: 0.01 }); drum(s, 0, 120, 0.7); s.tone({ at: 0.55, dur: 0.3, type: 'triangle', f: [[0, 900], [0.28, 520]], vol: 0.35 }); }],
  // people
  ca_fanfare: [4.4, 0.55, 0, (s) => { [[0, 62, 0.16], [0.18, 62, 0.16], [0.36, 69, 0.42], [0.84, 66, 0.16], [1.02, 69, 0.16], [1.2, 74, 0.5], [1.8, 71, 0.16], [1.98, 73, 0.16], [2.16, 74, 0.16], [2.34, 76, 0.34], [2.74, 74, 0.16], [2.92, 78, 1.3]].forEach(([at, n, d]) => { brass(s, at, n, d, 0.3); brass(s, at, n - (n % 2 ? 5 : 4), d, 0.17); }); [0, 0.36, 1.2, 1.8, 2.34, 2.92, 3.1, 3.28].forEach((at) => drum(s, at, 105, 0.55)); }],
  ca_horn: [1.0, 0.4, 0.02, (s) => { brass(s, 0, 62, 0.2, 0.35); brass(s, 0.26, 69, 0.6, 0.35); }],
  ca_jig: [4.7, 0.5, 0, (s) => { const B = 0.19; [74, 76, 78, 81, 78, 76, 74, 71, 74, 76, null, 69, 74, 76, 78, 83, 81, 78, 76, 78, 74, 74].forEach((n, i) => { if (n) { lute(s, i * B, n, 0.5, 0.35); s.tone({ at: i * B, dur: 0.16, f: hz(n + 12), vol: 0.14 }); } }); for (let i = 0; i < 22; i += 3) { drum(s, i * B, 120, 0.5); lute(s, i * B, [50, 57, 55, 50, 57, 55, 57, 50][i / 3], 0.4, 0.4); } }],
  ca_laugh: [1.4, 0.4, 0.05, (s) => reps(6, (i) => voice(s, 0.05 + i * 0.19, 0.15, 260 - i * 12, 330 - i * 14, 0.6 - i * 0.05, 1600))],
  ca_cheer: [3.0, 0.45, 0.03, (s) => { s.noise({ dur: 2.9, f: [[0, 700], [0.6, 1300], [2.8, 800]], q: 0.7, vol: 0.6, env: [[0.3, 1], [1.9, 0.7], [2.9, 0]], flutter: [10, 0.3] }); reps(7, (i) => voice(s, (i * 0.29) % 1.4, 0.8, 240 + (i * 71) % 220, 370 + (i * 71) % 260, 0.12, 2000)); }],
  ca_juggle: [3.2, 0.45, 0, (s) => { let at = 0; for (let i = 0; i < 17; i++) { s.tone({ at, dur: 0.12, type: 'triangle', f: [[0, hz(60 + i * 1.5)], [0.1, hz(67 + i * 1.5)]], vol: 0.5 }); at += 0.24 - i * 0.006; } }],
  ca_bonk: [0.3, 0.5, 0.04, (s) => { s.tone({ dur: 0.2, f: [[0, 640], [0.16, 420]], vol: 0.9, attack: 0.001 }); s.noise({ dur: 0.05, f: 1500, vol: 0.4, attack: 0.001 }); }],
  ca_clank: [0.7, 0.35, 0.06, (s) => { ding(s, 0, 620, 0.5, 0.5); ding(s, 0.13, 540, 0.35, 0.4); ding(s, 0.24, 580, 0.2, 0.3); }],
  ca_clang: [0.8, 0.4, 0.03, (s) => { ding(s, 0, 1180, 0.6, 0.7); s.noise({ dur: 0.04, f: 3000, vol: 0.4, attack: 0.001 }); }],
  ca_done: [1.2, 0.42, 0, (s) => [67, 72, 76, 79, 84].forEach((n, i) => lute(s, i * 0.085, n, 0.5, 0.6))],
  ca_hail: [3.0, 0.45, 0, (s) => { [[0, 60, 0.3], [0.32, 64, 0.3], [0.64, 67, 0.3], [0.96, 72, 1.6]].forEach(([at, n, d]) => [0, 4, 7].forEach((k) => s.tone({ at, dur: d, type: 'triangle', f: hz(n + k), vol: 0.26, env: [[0.05, 1], [d * 0.7, 0.8], [d, 0]] }))); reps(12, (i) => ding(s, 1 + i * 0.12, hz(84 + [0, 4, 7, 12][i % 4]), 0.1, 0.5)); }],
  ca_strain: [2.3, 0.4, 0.03, (s) => { s.tone({ dur: 2.2, type: 'sawtooth', f: [[0, 130], [2.1, 260]], low: 800, vib: [14, 9], vol: 0.6, env: [[0.2, 0.7], [2, 1], [2.2, 0]] }); s.noise({ dur: 2.2, f: [[0, 700], [2.1, 1900]], q: 4, vol: 0.4, env: [[0.4, 0.4], [2, 1], [2.2, 0]], flutter: [19, 0.6] }); }],
  ca_boing: [1.0, 0.5, 0.03, (s) => s.tone({ dur: 0.9, f: [[0, 150], [0.07, 430], [0.85, 240]], vib: [14, 80], vol: 0.9, env: [[0.01, 1], [0.35, 0.6], [0.9, 0]] })],
  ca_thud: [0.5, 0.6, 0.06, (s) => drum(s, 0, 100, 1)],
  // jousting
  ca_neigh: [1.3, 0.3, 0.05, (s) => s.tone({ dur: 1.2, type: 'sawtooth', f: [[0, 620], [0.2, 1020], [0.7, 800], [1.15, 430]], low: 2100, vib: [15, 75], vol: 0.6, env: [[0.06, 0.8], [0.3, 1], [1.2, 0]] })],
  ca_gallop: [2.8, 0.4, 0.03, (s) => { for (let i = 0, at = 0; at < 2.5; i++) { drum(s, at, [120, 105, 135][i % 3], 0.65 * (i < 3 ? 0.6 : at > 2 ? 0.6 : 1)); at += [0.1, 0.1, 0.17][i % 3]; } }],
  ca_tickle: [2.3, 0.45, 0.05, (s) => { s.noise({ dur: 0.5, f: 1900, q: 0.8, vol: 0.5, attack: 0.02, flutter: [30, 0.5] }); reps(10, (i) => voice(s, 0.15 + i * 0.17, 0.13, 430 + (i % 3) * 60 - i * 9, 620 + (i % 3) * 70 - i * 9, 0.6 - i * 0.03, 2400)); }],
  // catapult and archers
  ca_wind: [1.1, 0.4, 0.03, (s) => reps(9, (i) => { s.noise({ at: i * 0.11, dur: 0.04, f: 1300 + i * 60, q: 4, vol: 0.7, attack: 0.001 }); s.tone({ at: i * 0.11, dur: 0.06, f: 240 + i * 18, vol: 0.4, attack: 0.001 }); })],
  ca_twang: [1.3, 0.6, 0.03, (s) => { drum(s, 0, 150, 0.9); s.tone({ dur: 0.7, type: 'sawtooth', f: [[0, 95], [0.6, 75]], low: 600, vib: [23, 18], vol: 0.6 }); s.noise({ at: 0.04, dur: 1.0, f: [[0, 500], [0.3, 1700], [0.9, 600]], q: 1.2, vol: 0.6, env: [[0.15, 1], [1, 0]] }); }],
  ca_whee: [1.2, 0.4, 0.03, (s) => s.tone({ dur: 1.1, f: [[0, 700], [0.5, 1700], [1.05, 900]], vol: 0.8, env: [[0.06, 0.7], [0.6, 1], [1.1, 0]] })],
  ca_splat: [0.8, 0.6, 0.05, (s) => { s.noise({ dur: 0.35, type: 'lowpass', f: [[0, 2600], [0.3, 500]], vol: 1, attack: 0.002 }); s.tone({ dur: 0.25, f: [[0, 340], [0.22, 90]], vol: 0.8 }); reps(4, (i) => s.tone({ at: 0.3 + i * 0.1, dur: 0.07, f: [[0, 300 + i * 60], [0.06, 600]], vol: 0.25 })); }],
  ca_chute: [0.8, 0.45, 0.04, (s) => { s.noise({ dur: 0.5, type: 'lowpass', f: [[0, 400], [0.08, 2300], [0.45, 500]], vol: 1, attack: 0.03 }); s.tone({ at: 0.05, dur: 0.6, f: [[0, 220], [0.5, 520]], vol: 0.35 }); }],
  ca_arrow: [0.5, 0.35, 0.08, (s) => { s.tone({ dur: 0.2, type: 'triangle', f: [[0, 300], [0.18, 210]], vib: [30, 20], vol: 0.8 }); s.noise({ at: 0.02, dur: 0.4, f: [[0, 1700], [0.35, 3200]], q: 1.5, vol: 0.4, attack: 0.04 }); }],
  ca_thock: [0.3, 0.4, 0.1, (s) => { s.tone({ dur: 0.12, f: [[0, 520], [0.1, 900]], vol: 0.8, attack: 0.001 }); s.noise({ dur: 0.05, f: 900, vol: 0.5, attack: 0.001 }); }],
  // magic
  ca_zap: [1.6, 0.45, 0.04, (s) => { s.tone({ dur: 0.6, f: [[0, 260], [0.5, 1900]], vib: [22, 120], vol: 0.6, env: [[0.1, 1], [0.6, 0]] }); reps(12, (i) => ding(s, 0.25 + i * 0.07, hz(79 + [0, 3, 6, 9, 12, 15][i % 6]), 0.16, 0.4)); }],
  ca_blow: [4.8, 0.45, 0, (s) => { reps(4, (i) => s.noise({ at: i * 0.28, dur: 0.24, f: [[0, 500 + i * 90], [0.2, 900 + i * 90]], q: 1.4, vol: 0.7, attack: 0.05 })); s.tone({ at: 1.2, dur: 2.6, type: 'triangle', f: [[0, 260], [1.3, 420], [2.5, 330]], vib: [5, 26], vol: 0.35, env: [[0.3, 1], [2, 0.8], [2.6, 0]] }); s.tone({ at: 3.8, dur: 0.9, type: 'sawtooth', f: [[0, 340], [0.85, 90]], low: 900, vib: [27, 40], vol: 0.5, env: [[0.05, 1], [0.7, 0.7], [0.9, 0]] }); }],
  ca_cluck: [1.0, 0.4, 0.08, (s) => [0, 0.16, 0.3, 0.52].forEach((at, i) => s.tone({ at, dur: i === 3 ? 0.32 : 0.09, type: 'sawtooth', f: [[0, 480], [0.03, 760 + (i === 3 ? 240 : 0)], [i === 3 ? 0.3 : 0.08, 420]], low: 2300, vol: 0.55 }))],
  ca_croak: [0.6, 0.35, 0.12, (s) => [0, 0.22].forEach((at) => s.tone({ at, dur: 0.18, type: 'sawtooth', f: [[0, 150], [0.15, 240]], low: 1000, vib: [38, 40], vol: 0.8 }))],
  ca_ribbit: [3.4, 0.4, 0.03, (s) => { reps(10, (i) => s.tone({ at: 0.2 + i * 0.17, dur: 0.3, f: [[0, 1300 - i * 40], [0.28, 420]], vol: 0.22 })); reps(8, (i, r) => s.tone({ at: 1.0 + i * 0.27, dur: 0.17, type: 'sawtooth', f: [[0, 140 + r * 60], [0.15, 230 + r * 60]], low: 1000, vib: [38, 36], vol: 0.45 })); }],
  // castle and village
  ca_bridge: [2.2, 0.5, 0.02, (s) => { reps(15, (i) => ding(s, i * 0.14, 340 + (i % 3) * 45, 0.24, 0.22)); s.tone({ dur: 2.1, type: 'sawtooth', f: [[0, 70], [1, 92], [2, 74]], low: 340, vib: [13, 8], vol: 0.5, env: [[0.2, 1], [1.8, 0.8], [2.1, 0]] }); }],
  ca_grate: [0.8, 0.5, 0.03, (s) => { s.noise({ dur: 0.35, f: 1900, q: 1.5, vol: 0.5, flutter: [34, 0.7] }); ding(s, 0.34, 250, 0.7, 0.45); drum(s, 0.34, 90, 0.7); }],
  ca_knock: [0.6, 0.45, 0.04, (s) => [0, 0.17, 0.34].forEach((at) => drum(s, at, 190, 0.7))],
  ca_lid: [0.9, 0.42, 0.01, (s) => { ding(s, 0, 392, 0.5, 0.8); s.tone({ dur: 0.18, f: [[0, 260], [0.14, 520]], vol: 0.5 }); }],
  ca_bang: [1.2, 0.5, 0.08, (s) => { drum(s, 0, 140, 0.8); s.noise({ dur: 0.4, type: 'lowpass', f: [[0, 2400], [0.35, 300]], vol: 0.6, attack: 0.002 }); reps(18, (i, r) => s.noise({ at: 0.15 + r * 0.9, dur: 0.03, type: 'highpass', f: 3800, vol: 0.3 * (1.1 - r), attack: 0.001 })); }],
  ca_beacon: [1.4, 0.5, 0.04, (s) => { s.noise({ dur: 1.3, type: 'lowpass', f: [[0, 400], [0.2, 1900], [1.2, 400]], vol: 0.9, env: [[0.12, 1], [1.3, 0]] }); reps(10, (i, r) => s.noise({ at: 0.2 + r, dur: 0.03, f: 2600, q: 2, vol: 0.5, attack: 0.001 })); }],
  ca_puff: [1.0, 0.45, 0.05, (s) => { s.noise({ dur: 0.35, type: 'lowpass', f: [[0, 1800], [0.3, 300]], vol: 0.9, attack: 0.01 }); s.tone({ at: 0.02, dur: 0.4, f: [[0, 230], [0.12, 520], [0.38, 330]], vol: 0.5 }); }],
  ca_market: [1.4, 0.4, 0, (s) => [64, 67, 71, 74, 76, 79, 83, 86].forEach((n, i) => s.tone({ at: i * 0.1, dur: 0.15, f: [[0, hz(n) * 0.8], [0.06, hz(n)]], vol: 0.5 }))],
  ca_well: [2.6, 0.4, 0.02, (s) => { reps(7, (i) => s.tone({ at: i * 0.24, dur: 0.18, type: 'sawtooth', f: [[0, 430 + (i % 2) * 90], [0.16, 540 + (i % 2) * 90]], low: 1500, vol: 0.22 })); s.noise({ at: 0.95, dur: 0.4, f: [[0, 1700], [0.35, 600]], q: 0.7, vol: 0.7 }); }],
  ca_bleat: [1.0, 0.4, 0.08, (s) => s.tone({ dur: 0.85, type: 'sawtooth', f: [[0, 330], [0.12, 420], [0.8, 340]], low: 1500, vib: [11, 34], vol: 0.8, env: [[0.05, 1], [0.6, 0.8], [0.85, 0]] })],
  ca_oink: [0.8, 0.42, 0.08, (s) => [0, 0.26, 0.42].forEach((at) => { s.tone({ at, dur: 0.17, type: 'sawtooth', f: [[0, 150], [0.07, 250], [0.16, 170]], low: 800, vib: [31, 22], vol: 0.7 }); s.noise({ at, dur: 0.13, f: 700, q: 2, vol: 0.4 }); })],
  ca_squirt: [2.2, 0.45, 0.03, (s) => { s.noise({ dur: 2, f: [[0, 900], [0.3, 2500], [1.8, 1300]], q: 0.7, vol: 0.8, env: [[0.15, 1], [1.5, 0.8], [2, 0]], flutter: [12, 0.3] }); reps(8, (i, r) => s.tone({ at: 0.3 + r * 1.4, dur: 0.08, f: [[0, 400 + r * 300], [0.07, 1100]], vol: 0.25 })); }],
  ca_plop: [0.7, 0.5, 0.08, (s) => { s.tone({ dur: 0.2, f: [[0, 620], [0.08, 210], [0.18, 520]], vol: 0.9 }); s.noise({ at: 0.04, dur: 0.5, f: [[0, 1800], [0.45, 600]], q: 0.7, vol: 0.5 }); }],
  ca_pop: [0.5, 0.5, 0.05, (s) => { s.tone({ dur: 0.12, f: [[0, 260], [0.09, 980]], vol: 1, attack: 0.001 }); s.tone({ at: 0.16, dur: 0.22, type: 'triangle', f: [[0, 520], [0.1, 760], [0.2, 600]], vol: 0.45 }); }],
  ca_leaves: [1.1, 0.42, 0.08, (s) => { reps(11, (i, r) => s.noise({ at: i * 0.07 + r * 0.03, dur: 0.15, f: 3000 + r * 2600, q: 0.8, vol: 0.7 * (1 - i / 14), attack: 0.03 })); [0.55, 0.68, 0.84].forEach((at) => drum(s, at, 210, 0.3)); }],
  ca_flag: [1.6, 0.4, 0.04, (s) => { s.noise({ dur: 1.5, f: [[0, 400], [0.5, 1200], [1.4, 400]], q: 1, vol: 0.7, env: [[0.4, 1], [1.5, 0]] }); reps(9, (i) => s.noise({ at: 0.25 + i * 0.11, dur: 0.07, type: 'lowpass', f: 1500, vol: 0.5, attack: 0.004 })); }],
  ca_bloom: [0.8, 0.35, 0.06, (s) => [76, 81, 85].forEach((n, i) => s.tone({ at: i * 0.07, dur: 0.3, f: [[0, hz(n) * 0.7], [0.05, hz(n)]], vol: 0.5 }))],
  ca_cloud: [1.4, 0.35, 0.03, (s) => [0, 0.36, 0.66].forEach((at, i) => s.tone({ at, dur: 0.34, f: [[0, 230 + i * 60], [0.14, 520 + i * 90], [0.32, 300 + i * 60]], vol: 0.6 - i * 0.12 }))],
};
