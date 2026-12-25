// Farm: a patchwork valley with a red barn, a farmhouse, a mill, a pond and a pig wallow. The tractor
// ploughs, sows and harvests a field cell by cell; a sheepdog really does round up its flock (see
// stepFlock); a goat climbs the bales and eats the washing; a scarecrow dances when he thinks nobody is
// looking. Every animal tapped joins a little band, one part each, in time and in tune (see BAND).
// Big moments: tap the barn for a barn dance, or keep tapping the pumpkin.
//
// Built for a weak GPU, the same way as dino.js: every creature is a small skeleton of plain Object3Ds
// (`rig`, never rendered) and each kind of body part is ONE InstancedMesh that copies its matrices from
// it. A node may carry `userData.s`, a stretch for its own part only. Legs work out how far the animal
// went and step to suit (stepLegs), so feet stay planted. Whoever walks somewhere does it through
// steer(), and longer errands are a list of small steps in `todo`.
//
// Extra preset keys: `water`, `cloud`, `cloudGlow`, `fx` (tint on dust), `eyeC`, `pane` (window colour), `crop` (light on the wheat),
// `mist` (haze added to ground), `lamp` (0..1 lights), `sleep` (0..1).
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, paint, jitter, mesh, mergeGeometries,
  makeParticles, makeScheduler, disposeObject, faceCamera, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#1f78d2', horizon: '#bfe3f0', el: 52, az: 52, sun: '#fff3d2', sunI: 2.6, disc: '#fff7d6',
    hemiSky: '#e2f2ff', hemiGround: '#92a860', hemiI: 1.35, stars: 0, glow: 0.3,
    water: '#3aa6cf', cloud: '#ffffff', cloudGlow: '#46545e', fx: '#ffffff', eyeC: '#ffffff', pane: '#7ea4bd', crop: '#f4ecd6', mist: '#000000', lamp: 0, sleep: 0,
  },
  sunset: {
    top: '#4a62b0', horizon: '#ffbe6c', el: 20, discEl: 7, az: -62, sun: '#ffb95e', sunI: 3.0, disc: '#ffe9a0',
    hemiSky: '#ffd9a8', hemiGround: '#a07848', hemiI: 1.55, stars: 0.05, glow: 0.85,
    water: '#8db4e6', cloud: '#ffb488', cloudGlow: '#7a3c40', fx: '#ffd9a0', eyeC: '#fff0d8', pane: '#ffc070', crop: '#ffc47e', mist: '#160a00', lamp: 0.45, sleep: 0,
  },
  night: {
    top: '#050a2c', horizon: '#26477e', el: 48, discEl: 9, az: -66, sun: '#a6c4ff', sunI: 1.15, disc: '#f3f6ff',
    hemiSky: '#6088d8', hemiGround: '#2c4c66', hemiI: 1.45, stars: 1, glow: 0.22,
    water: '#2a5a9c', cloud: '#2c4274', cloudGlow: '#0a1632', fx: '#92aede', eyeC: '#fff3c0', pane: '#ffd070', crop: '#566c9c', mist: '#04122a', lamp: 1, sleep: 1,
  },
};

const YARD = { x: -5.2, z: -1.5 };                                  // where they dance
const POND = { x: -12, z: 9.4, rx: 4.1, rz: 3.2 }, WATER_Y = -0.2;
const WALLOW = { x: -15.2, z: 0.6, r: 2.0 };
const BARN = { x: -7.5, z: -10.3, w: 4, d: 3.5 };                   // half sizes
const SILO = { x: -13.9, z: -10.9 }, MILL = { x: 17.6, z: -11.6 }, HOUSE = { x: 10, z: -11.6, w: 3.1, d: 2.4 };
const COOP = { x: -13.3, z: -5.4 }, PEN = { x0: 11, x1: 16.6, z0: 9, z1: 14.2, g0: 10.6, g1: 12.6 };
const FIELD = { x0: 4, x1: 16.5, z0: -5.5, lanes: 5, cols: 25 };    // lanes 2 wide, cells 0.5 long
const PUMP = { x: -1.3, z: 12.4 }, CROW = { x: -5.3, z: 10.9 }, VEG = { x: -6.6, z: 14.4 }, LINE = { x0: 2.9, x1: 6.5, z: -7.2 };
const STACK = [[-2.3, 0.75, -5.6], [-1.2, 1.5, -6.3], [0.1, 2.25, -6.6]]; // the goat's mountain: tops of the bales
const PAD = { x: 1.6, z: -11.9, rx: 2.7, rz: 2.7 };
const RAD = Math.PI / 180;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export function create(ctx) {
  const { camera, controls, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(4177);
  const jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const wp = V(), wq = V(), UP = V(0, 1, 0), m4 = new THREE.Matrix4(), tint = new THREE.Color();

  // ---------------------------------------------------------- materials (separate ones for plain, instanced and
  // instance-coloured meshes, so three never has to swap a material's program)
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const basic = (o = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, ...o });
  const groundMat = lam({ side: THREE.FrontSide }), propMat = lam({ shadowSide: THREE.BackSide }), instMat = lam(), tintMat = lam(), cloudsMat = lam({ fog: false });
  const waterMat = new THREE.MeshLambertMaterial({ color: '#3aa6cf', flatShading: true });
  const wheatMat = basic({ side: THREE.DoubleSide }), paneMat = basic(), bulbMat = basic(), eyeMat = basic(), speckMat = basic();
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide };
  const streakMat = new THREE.MeshBasicMaterial({ color: '#dff0ff', ...add }), bowMat = basic({ ...add, opacity: 0 }), zMat = new THREE.MeshBasicMaterial({ color: '#d6e6ff', side: THREE.DoubleSide });
  const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // ---------------------------------------------------------- modelling helpers. Creatures face +z.
  const bit = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z); // 20 triangles
  const gem = (color, sx, sy, sz, x, y, z) => prep(new THREE.OctahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);  // 8 triangles
  const slab = (color, sx, sy, sz, x, y, z) => prep(new THREE.BoxGeometry(sx, sy, sz), typeof color === 'string' ? C(color) : color).translate(x, y, z);
  const both = (fn) => [fn(-1), fn(1)].flat();
  function rod(color, r0, r1, a, b, sides = 5, open = true) {
    const p = V(...a), q = V(...b).sub(p), len = q.length();
    return prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), typeof color === 'string' ? C(color) : color).translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, q.normalize())).translate(...a);
  }
  const spike = (color, r, a, b, sides = 5) => rod(color, r, 0.012, a, b, sides);
  function raw(pos, colour) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return colour ? paint(g, colour) : g;
  }
  const quadTri = (pos, a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  // Skin stretched over oval rings [z, y, halfWidth, halfHeight]; color is a hex or fn(ring, side, upness -1..1)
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
  function cull(g, gone) { const p = g.attributes.position.array; for (let i = 0; i < p.length; i += 9) if (gone((p[i] + p[i + 3] + p[i + 6]) / 3, (p[i + 1] + p[i + 4] + p[i + 7]) / 3)) for (let k = 3; k < 9; k++) p[i + k] = p[i + k % 3]; return g; } // flatten triangles nobody will see; lean() then drops them
  function lean(list) { // merge, and drop triangles that have no area
    const g = Array.isArray(list) ? mergeGeometries(list) : list, p = g.attributes.position.array, keep = [];
    for (let i = 0; i < p.length; i += 9) {
      const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2], bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
      if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) > 1e-7) keep.push(i);
    }
    const out = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'color']) { const from = g.attributes[n].array, to = new Float32Array(keep.length * 9); keep.forEach((i, k) => { for (let q = 0; q < 9; q++) to[k * 9 + q] = from[i + q]; }); out.setAttribute(n, new THREE.BufferAttribute(to, 3)); }
    return out;
  }
  const shift = (list, x, y, z) => { for (const g of list) g.translate(x, y, z); return list; };

  // ---------------------------------------------------------- the ground
  const pond = (x, z) => { const a = Math.atan2((z - POND.z) / POND.rz, (x - POND.x) / POND.rx); return Math.hypot((x - POND.x) / POND.rx, (z - POND.z) / POND.rz) / (1 + 0.05 * Math.sin(3 * a + 1) + 0.04 * Math.sin(2 * a)); };
  const near = (p, x, z) => Math.hypot(x - p.x, z - p.z);
  function heightAt(x, z) {
    const d = Math.hypot(x, z);
    let h = 0;
    if (d > 32) h += smoothstep(34, 125, d) * vnoise(x * 0.019 + 4, z * 0.019 + 9) * 13.5 + smoothstep(120, 300, d) * vnoise(x * 0.011 + 8, z * 0.011 + 2) * 20;
    else if (d < 24) { const q = pond(x, z); if (q < 1.25) h -= 1.1 * (1 - smoothstep(0.55, 1.2, q)); h += 1.1 * (1 - smoothstep(1.8, 5, near(MILL, x, z))); if (near(WALLOW, x, z) < 2.6) h -= 0.16 * (1 - smoothstep(1.2, 2.4, near(WALLOW, x, z))); }
    return h;
  }
  const segDist = (x, z, a, b, c, d) => { const k = clamp01(((x - a) * (c - a) + (z - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2)); return Math.hypot(x - lerp(a, c, k), z - lerp(b, d, k)); };
  const LANES = [[10, -9.2, 10, -6.6], [10, -6.7, 0.2, -6.4], [0.2, -6.4, -3, -3], [-5.2, -1, -3.4, 5.5], [-3.4, 5.5, 0.6, 8.4], [0.6, 8.4, 1.4, 20], [-7, -1, -12, 0.4]];
  const solids = [], far = [], grass = [];
  const ground = (() => {
    const seg = 50, radii = [0, 1.1, 2.1, 3.1, 4.1, 5.1, 6.1, 7.1, 8.1, 9.1, 10.1, 11.1, 12.1, 13.1, 14.1, 15.2, 16.4, 17.8, 19.4, 21.4, 23.6, 26.4];
    const pos = [], v = (ri, ai) => { const a = ((ai + (ri % 2) * 0.5) / seg) * TAU, r = radii[ri], x = Math.cos(a) * r, z = Math.sin(a) * r; return [x, heightAt(x, z), z]; };
    for (let ri = 0; ri < radii.length - 1; ri++) for (let ai = 0; ai < seg; ai++) {
      const a = v(ri, ai), b = v(ri, ai + 1), c = v(ri + 1, ai), d = v(ri + 1, ai + 1);
      if (ri % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else { if (ri) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const leaf = C('#7cc044'), lime = C('#98d256'), moss = C('#5ba63c'), dirt = C('#cfa469'), sand = C('#dcc58c'), mud = C('#7a4f34'), wet = C('#5c6a58');
    const inner = raw(pos, (c) => {
      const n = vnoise(c.x * 0.2 + 5, c.z * 0.2 + 9), col = leaf.clone().lerp(lime, smoothstep(0.4, 0.8, n)).lerp(moss, 0.6 * smoothstep(0.55, 0.85, vnoise(c.x * 0.45 + 30, c.z * 0.45)));
      let path = 1 - smoothstep(3.4, 4.9, near(YARD, c.x, c.z));
      for (const l of LANES) path = Math.max(path, 1 - smoothstep(0.7, 1.5, segDist(c.x, c.z, ...l)));
      path = Math.max(path, 0.75 * (1 - smoothstep(0.3, 1.1, Math.abs(Math.hypot((c.x - PAD.x) / PAD.rx, (c.z - PAD.z) / PAD.rz) - 1) * PAD.rx)));
      if (c.x > -0.5 && c.x < 21.5 && c.z > -6.4 && c.z < 5.4) path = Math.max(path, 0.55);
      col.lerp(dirt, 0.9 * path);
      const q = pond(c.x, c.z), w = near(WALLOW, c.x, c.z);
      if (q < 1.4) col.lerp(sand, 1 - smoothstep(1.08, 1.34, q));
      if (q < 1.05) col.lerp(wet, 1 - smoothstep(0.85, 1, q));
      if (w < 3.4) col.lerp(mud, 1 - smoothstep(2.0, 3.3, w));
      return jit(col, 0.035);
    });
    // Beyond: a quilt of fields. Each patch is its own bit of mesh, so its edges are clean.
    const quilt = [], qcol = [], bands = [26.4, 38, 54, 76, 108, 155, 225, 330, 470], CROPS = ['#86c648', '#f4d638', '#a78fdc', '#c79a62', '#5fa844', '#abd65a', '#ecc863', '#74b84e', '#9ccf52', '#d9b25e'];
    let last = 0;
    for (let b = 0; b < bands.length - 1; b++) {
      const n = [11, 13, 15, 17, 18, 18, 16, 14][b], off = rand() * TAU, cut = Array.from({ length: n }, (_, i) => off + ((i + (rand() - 0.5) * 0.5) / n) * TAU); cut.push(cut[0] + TAU);
      for (let i = 0; i < n; i++) {
        const NA = b ? 4 : 6, NR = b < 5 ? 2 : 1; let ci = Math.floor(rand() * CROPS.length); if (ci === last) ci = (ci + 3) % CROPS.length; last = ci;
        const col = C(CROPS[ci]), across = rand() < 0.5;
        const at = (r, a) => { const R = lerp(bands[b], bands[b + 1], r / NR), A = lerp(cut[i], cut[i + 1], a / NA), x = Math.cos(A) * R, z = Math.sin(A) * R; return [x, heightAt(x, z) - (b || r ? 0 : 0.02), z]; };
        for (let r = 0; r < NR; r++) for (let a = 0; a < NA; a++) { quadTri(quilt, at(r, a), at(r, a + 1), at(r + 1, a + 1), at(r + 1, a)); const k = (across ? r : a) % 2 ? 0.93 : 1.05, cc = col.clone().multiplyScalar(k); qcol.push(cc, cc); }
        if (b < 5) { // hedgerows round it
          const H = 0.6 + b * 0.42, W = 0.4 + b * 0.24, hedge = (p, q) => { const dx = q[0] - p[0], dz = q[2] - p[2], l = Math.hypot(dx, dz), nx = (-dz / l) * W, nz = (dx / l) * W, h = H * (0.8 + rand() * 0.5), c = jit(['#3f8038', '#4c9040', '#5a9a3c'][Math.floor(rand() * 3)], 0.1), P = [];
            quadTri(P, [p[0] - nx, p[1] - 0.3, p[2] - nz], [q[0] - nx, q[1] - 0.3, q[2] - nz], [q[0] - nx * 0.1, q[1] + h, q[2] - nz * 0.1], [p[0] - nx * 0.1, p[1] + h, p[2] - nz * 0.1]); quadTri(P, [p[0] + nx, p[1] - 0.3, p[2] + nz], [q[0] + nx, q[1] - 0.3, q[2] + nz], [q[0] + nx * 0.1, q[1] + h, q[2] + nz * 0.1], [p[0] + nx * 0.1, p[1] + h, p[2] + nz * 0.1]); far.push(raw(P, () => c)); };
          for (let r = 0; r < NR; r++) hedge(at(r, 0), at(r + 1, 0));
          for (let a = 0; a < NA; a++) if (rand() > 0.06) hedge(at(NR, a), at(NR, a + 1));
        }
      }
    }
    const outer = raw(quilt, (c, i) => qcol[i]);
    { const nn = outer.attributes.normal; for (let i = 0; i < nn.count; i++) if (nn.getY(i) < 0) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i)); const p = outer.attributes.position.array, c = outer.attributes.color.array; for (let i = 0; i < p.length; i += 9) { const ux = p[i + 3] - p[i], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vz = p[i + 8] - p[i + 2]; if (uz * vx - ux * vz < 0) for (let k = 0; k < 3; k++) { const s = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = s; } } }
    const m = mesh(mergeGeometries([inner, outer]), groundMat, false, true);
    group.add(m);
    return m;
  })();
  const water = (() => {
    const pos = [], n = 36, rs = [0, 0.4, 0.75, 1.06], k = (a) => 1 + 0.05 * Math.sin(3 * a + 1) + 0.04 * Math.sin(2 * a);
    const v = (ri, ai) => { const a = ((ai + (ri % 2) * 0.5) / n) * TAU, r = rs[ri] * k(a); return [POND.x + Math.cos(a) * r * POND.rx, WATER_Y, POND.z + Math.sin(a) * r * POND.rz]; };
    for (let ri = 0; ri < rs.length - 1; ri++) for (let ai = 0; ai < n; ai++) { const a = v(ri, ai), b = v(ri, ai + 1), c = v(ri + 1, ai), d = v(ri + 1, ai + 1); if (ri % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else { if (ri) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); } }
    const m = mesh(raw(pos), waterMat, false, true);
    group.add(m);
    return m;
  })();

  // ---------------------------------------------------------- buildings and everything else that never moves
  // A planked wall in the plane z = 0 of its own frame, from strips, up to top(x)
  function wall(xs, top, colour, place, y0 = 0) { const pos = [], cols = []; for (let i = 0; i < xs.length - 1; i++) { const a = xs[i], b = xs[i + 1]; quadTri(pos, place(a, y0), place(b, y0), place(b, top(b)), place(a, top(a))); const c = jit(colour, 0.08); cols.push(c, c); } return raw(pos, (c, i) => cols[i]); }
  function outward(from, x, y, z) { // turn the triangles added since `from` to face away from a point, or the shadow bias works backwards
    for (let i = from; i < solids.length; i++) { const g = solids[i], p = g.attributes.position.array, n = g.attributes.normal.array; for (let o = 0; o < p.length; o += 9) if (n[o] * (p[o] - x) + n[o + 1] * (p[o + 1] - y) + n[o + 2] * (p[o + 2] - z) < 0) for (let k = 0; k < 3; k++) { const q = p[o + 3 + k]; p[o + 3 + k] = p[o + 6 + k]; p[o + 6 + k] = q; for (let v = 0; v < 9; v += 3) n[o + v + k] *= -1; } }
  }
  const span = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));
  { // the barn: gambrel roof, cream trim, a loft full of hay
    const { x, z, w, d } = BARN, top = (q) => { const a = Math.abs(q); return a > 2.9 ? lerp(5.9, 3.8, (a - 2.9) / 1.1) : lerp(7.2, 5.9, a / 2.9); }, RED = '#c8412f', XS = [-4, -3.45, -2.9, -2.2, -1.45, -0.72, 0, 0.72, 1.45, 2.2, 2.9, 3.45, 4], CREAM = '#fff0d2';
    for (const s of [1, -1]) solids.push(wall(XS, top, RED, (a, y) => [x + a, y, z + s * d]), wall(span(-d, d, 9), () => 3.8, '#b63a2b', (a, y) => [x + s * w, y, z + a]));
    const R = [[4.35, 3.35], [2.95, 6.05], [0, 7.4]];
    for (const s of [-1, 1]) for (let i = 0; i < 2; i++) for (let k = 0; k < 7; k++) { const pos = [], z0 = z - d - 0.4 + k * 1.114, z1 = z0 + 1.114; quadTri(pos, [x + s * R[i][0], R[i][1], z0], [x + s * R[i][0], R[i][1], z1], [x + s * R[i + 1][0], R[i + 1][1], z1], [x + s * R[i + 1][0], R[i + 1][1], z0]); const c = jit(i ? '#6d6a80' : '#7b7890', 0.07); solids.push(raw(pos, () => c)); }
    outward(0, x, 2.6, z);
    const f = z + d + 0.06, bar = (a, b, r = 0.1) => solids.push(rod(CREAM, r, r, [x + a[0], a[1], f], [x + b[0], b[1], f], 4));
    for (const s of [-1, 1]) { bar([s * 4, 0], [s * 4, 3.8]); bar([s * 4.15, 3.6], [s * 2.95, 5.95], 0.13); bar([s * 2.95, 5.95], [0, 7.3], 0.13); bar([s * 1.85, 0], [s * 1.85, 3.35]); bar([s * 0.75, 4.5], [s * 0.75, 5.9]); }
    bar([-4, 3.6], [4, 3.6]); bar([-0.75, 4.5], [0.75, 4.5]); bar([-0.75, 5.9], [0.75, 5.9]);
    solids.push(slab('#2c1712', 1.4, 1.35, 0.05, x, 5.2, z + d + 0.02), bit('#e8bf52', 0.62, 0.3, 0.28, x, 4.62, z + d + 0.16));
    for (let i = 0; i < 9; i++) solids.push(spike('#f2d06c', 0.05, [x - 0.5 + i * 0.12, 4.6, z + d + 0.2], [x - 0.7 + i * 0.17, 4.25 + (i % 3) * 0.1, z + d + 0.5], 3));
    solids.push(rod('#4a4450', 0.04, 0.04, [x, 7.3, z + 2.4], [x, 8.5, z + 2.4], 4), rod('#4a4450', 0.03, 0.03, [x - 0.5, 8.05, z + 2.4], [x + 0.5, 8.05, z + 2.4], 3)); // the weathervane's post
    for (const [zz, s] of [[-1.6, 1], [0.9, 1], [-1.6, -1], [0.9, -1]]) solids.push(slab(CREAM, 0.06, 1.1, 1.1, x + s * (w + 0.02), 2.2, z + zz));
  }
  { // the silo, without its lid
    const { x, z } = SILO;
    for (let i = 0; i < 7; i++) solids.push(prep(new THREE.CylinderGeometry(1.5, 1.5, 1.1, 12, 1, true), jit(i % 2 ? '#a9bccb' : '#bccbd6', 0.04)).translate(x, 0.55 + i * 1.1, z), prep(new THREE.CylinderGeometry(1.56, 1.56, 0.1, 12, 1, true), C('#7f93a6')).translate(x, 1.1 + i * 1.1, z));
    for (let i = 0; i < 12; i++) solids.push(rod('#6d7f92', 0.03, 0.03, [x + 0.28, 0.4 + i * 0.6, z + 1.62], [x - 0.28, 0.4 + i * 0.6, z + 1.62], 3));
    for (const s of [-1, 1]) solids.push(rod('#6d7f92', 0.04, 0.04, [x + s * 0.3, 0, z + 1.62], [x + s * 0.3, 7.7, z + 1.62], 3));
  }
  { // the farmhouse
    const { x, z, w, d } = HOUSE, at0 = solids.length, WALL = '#fbeccb', top = (q) => lerp(6.1, 3.3, Math.abs(q) / d);
    for (const s of [-1, 1]) solids.push(wall(span(-w, w, 5), () => 3.3, WALL, (a, y) => [x + a, y, z + s * d]), wall(span(-d, d, 6), top, '#f3dfb6', (a, y) => [x + s * w, y, z + a]));
    for (const s of [-1, 1]) for (let r = 0; r < 3; r++) for (let k = 0; k < 7; k++) { const pos = [], a = r / 3, b = (r + 1) / 3, x0 = x - w - 0.35 + k * 0.986, P = (q, xx) => [xx, lerp(2.95, 6.3, q) + (q === a ? 0.05 : 0), z + s * lerp(d + 0.42, 0, q)]; quadTri(pos, P(a, x0), P(a, x0 + 0.986), P(b, x0 + 0.986), P(b, x0)); const c = jit(r % 2 ? '#5a79ab' : '#6786b8', 0.08); solids.push(raw(pos, () => c)); }
    outward(at0, x, 2.6, z);
    solids.push(slab('#b9694c', 0.8, 2.0, 0.8, x - 1.9, 6.1, z - 0.6), slab('#96503a', 0.95, 0.2, 0.95, x - 1.9, 7.1, z - 0.6), slab('#c9b48c', 2.4, 0.24, 1.5, x, 0.12, z + d + 0.75), slab('#e0cfa6', 1.8, 0.12, 0.5, x, 0.06, z + d + 1.7));
    for (const s of [-1, 1]) solids.push(rod('#fff8e6', 0.09, 0.09, [x + s * 1.05, 0.2, z + d + 1.3], [x + s * 1.05, 2.45, z + d + 1.3], 5));
    { const pos = []; quadTri(pos, [x - 1.35, 2.4, z + d + 1.6], [x + 1.35, 2.4, z + d + 1.6], [x + 1.35, 2.95, z + d - 0.05], [x - 1.35, 2.95, z + d - 0.05]); solids.push(raw(pos, () => C('#5a79ab'))); }
    for (const s of [-1, 1]) { solids.push(...both((q) => slab('#4fa08a', 0.32, 1.2, 0.08, x + s * 2.1 + q * 0.62, 1.8, z + d + 0.06))); solids.push(slab('#a5673c', 1.1, 0.24, 0.3, x + s * 2.1, 1.02, z + d + 0.2)); for (let i = 0; i < 5; i++) solids.push(gem(['#ff6f91', '#ffd84a', '#ffffff'][i % 3], 0.13, 0.13, 0.13, x + s * 2.1 - 0.44 + i * 0.22, 1.26 + (i % 2) * 0.07, z + d + 0.24)); }
    solids.push(slab('#2c1712', 0.96, 1.9, 0.05, x, 1.2, z + d + 0.02));
  }
  { // the mill tower on its knoll
    const { x, z } = MILL, g = 1.05;
    for (let i = 0; i < 6; i++) { const r = (k) => lerp(2.0, 1.25, k / 6), t = new THREE.CylinderGeometry(r(i + 1), r(i), 1.15, 9, 1, true); solids.push(paint(prep(t), () => jit(i ? '#f6ead2' : '#a99b8c', 0.05)).translate(x, g + 0.55 + i * 1.15, z)); }
    solids.push(prep(new THREE.CylinderGeometry(1.95, 1.95, 0.12, 10), C('#a5673c')).translate(x, g + 3.0, z)); for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU, b = ((i + 1) / 10) * TAU; solids.push(rod('#8a5532', 0.045, 0.045, [x + Math.cos(a) * 1.85, g + 3, z + Math.sin(a) * 1.85], [x + Math.cos(a) * 1.85, g + 3.6, z + Math.sin(a) * 1.85], 3), rod('#8a5532', 0.04, 0.04, [x + Math.cos(a) * 1.85, g + 3.6, z + Math.sin(a) * 1.85], [x + Math.cos(b) * 1.85, g + 3.6, z + Math.sin(b) * 1.85], 3)); }
    solids.push(slab('#4fa08a', 0.95, 1.7, 0.2, x - 0.3, g + 0.9, z + 1.86));
  }
  // the coop, on stilts, with a ramp; the rooster's perch is its ridge
  {
    const { x, z } = COOP;
    solids.push(...both((q) => rod('#8a5532', 0.1, 0.1, [x + q * 0.9, 0, z + 0.6], [x + q * 0.9, 0.7, z + 0.6], 4)), ...both((q) => rod('#8a5532', 0.1, 0.1, [x + q * 0.9, 0, z - 0.6], [x + q * 0.9, 0.7, z - 0.6], 4)), slab('#e8a83c', 2.2, 1.15, 1.6, x, 1.25, z), slab('#3a2018', 0.6, 0.7, 0.06, x + 0.3, 1.1, z + 0.81));
    for (const s of [-1, 1]) { const pos = []; quadTri(pos, [x - 1.35, 1.7, z + s * 1.05], [x + 1.35, 1.7, z + s * 1.05], [x + 1.35, 2.5, z], [x - 1.35, 2.5, z]); solids.push(raw(pos, () => C(s > 0 ? '#4fa08a' : '#458f7c'))); }
    for (const s of [-1, 1]) solids.push(raw([x + s * 1.1, 1.8, z - 0.8, x + s * 1.1, 1.8, z + 0.8, x + s * 1.1, 2.42, z], () => C('#d99a34')));
    { const pos = []; quadTri(pos, [x + 0.0, 0.76, z + 0.8], [x + 0.6, 0.76, z + 0.8], [x + 0.6, 0.02, z + 2.1], [x + 0.0, 0.02, z + 2.1]); solids.push(raw(pos, () => C('#b98250'))); for (let i = 0; i < 4; i++) solids.push(slab('#8a5532', 0.6, 0.05, 0.06, x + 0.3, 0.66 - i * 0.17, z + 1.02 + i * 0.3)); }
  }
  // Fences: posts and two rails
  function fence(x0, z0, x1, z1, colour = '#fff4dc', h = 0.95, y = 0) {
    const l = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(l / 1.7));
    for (let i = 0; i <= n; i++) { const x = lerp(x0, x1, i / n), z = lerp(z0, z1, i / n); solids.push(rod(jit(colour, 0.04), 0.085, 0.07, [x, y - 0.1, z], [x, y + h + 0.12, z], 4)); }
    for (const q of [0.45, 0.9]) solids.push(rod(jit(colour, 0.04), 0.05, 0.05, [x0, y + h * q, z0], [x1, y + h * q, z1], 4));
  }
  const P = PEN;
  fence(P.x0, P.z0, P.x1, P.z0); fence(P.x1, P.z0, P.x1, P.z1); fence(P.x1, P.z1, P.x0, P.z1); fence(P.x0, P.z1, P.x0, P.g1); fence(P.x0, P.g0, P.x0, P.z0);
  fence(-2.4, -8.4, 5.4, -8.4); fence(-2.4, -8.4, -2.4, -15.6); fence(5.4, -8.4, 5.4, -15.6); fence(-2.4, -15.6, 5.4, -15.6);
  const W1 = '#b07a4a';
  fence(-18.2, -2.3, -11.9, -2.3, W1); fence(-18.2, -2.3, -18.2, 3.4, W1); fence(-18.2, 3.4, -11.9, 3.4, W1); fence(-11.9, 3.4, -11.9, 2.0, W1); fence(-11.9, -2.3, -11.9, -0.9, W1);
  solids.push(slab('#a5673c', 0.12, 1.3, 2.4, -17.9, 0.65, -0.9), slab('#a5673c', 1.6, 1.3, 0.12, -17.1, 0.65, -2.05), slab('#4fa08a', 2.1, 0.12, 2.8, -17.1, 1.42, -0.8), rod('#8a5532', 0.08, 0.08, [-16.2, 0, 0.3], [-16.2, 1.4, 0.3], 4), slab('#c9a25c', 0.6, 0.35, 1.8, -12.7, 0.18, -1.2), slab('#f0d27a', 0.45, 0.1, 1.6, -12.7, 0.36, -1.2)); // sty and trough
  // a dry-stone wall between the field and the pasture
  for (let i = 0; i < 26; i++) { const x = 2.2 + i * 0.68; for (let r = 0; r < 1 + (i % 2); r++) solids.push(slab(jit(['#b9ae9c', '#a59a88', '#c9bfae'][(i + r) % 3], 0.07), 0.64 + r * 0.66, 0.34, 0.42 - r * 0.08, x + r * 0.32, 0.16 + r * 0.32, 5.9 + (rand() - 0.5) * 0.06)); }
  // the goat's mountain, and a few spare bales
  const BALE = '#ecc65a';
  const bale = (x, y, z, ry = 0, sx = 1.5) => { const g = slab(BALE, sx, 0.75, 0.9, 0, 0, 0); paint(g, () => jit(BALE, 0.08)); return [g, ...[-0.4, 0.4].map((q) => slab('#c08a3a', 0.05, 0.77, 0.92, q * (sx / 1.5), 0, 0))].map((o) => o.rotateY(ry).translate(x, y + 0.375, z)); };
  solids.push(...bale(-2.3, 0, -5.6, 0.2), ...bale(-1.2, 0, -6.3, -0.1), ...bale(-1.2, 0.75, -6.3, 0.15), ...bale(0.1, 0, -6.6, 0.05), ...bale(0.1, 0.75, -6.6, -0.12), ...bale(0.1, 1.5, -6.6, 0.1), ...bale(-3.6, 0, -6.0, 1.3), ...bale(-11.9, 0, -7.6, 0.4));
  // the jetty, reeds and lily pads
  solids.push(slab('#b98250', 1.1, 0.1, 3.0, -9.7, 0.16, 11.3).rotateY(0), ...both((q) => rod('#8a5532', 0.08, 0.08, [-9.7 + q * 0.5, -0.9, 10.0], [-9.7 + q * 0.5, 0.35, 10.0], 4)));
  for (const [a, n] of [[2.6, 4], [3.1, 5], [3.7, 4], [4.4, 3], [5.0, 4], [1.9, 3]]) for (let i = 0; i < n; i++) { const x = POND.x + Math.cos(a) * POND.rx * 1.02 + (rand() - 0.5) * 0.9, z = POND.z + Math.sin(a) * POND.rz * 1.02 + (rand() - 0.5) * 0.7, h = 0.9 + rand() * 0.8; solids.push(rod('#5f9c44', 0.035, 0.025, [x, -0.4, z], [x + 0.08, h, z], 3)); if (i % 2) solids.push(rod('#7a4a2c', 0.075, 0.075, [x + 0.07, h - 0.1, z], [x + 0.1, h + 0.28, z], 5)); }
  for (const [x, z, s] of [[-13.9, 8.2, 0.42], [-14.5, 9.0, 0.34], [-11.0, 7.4, 0.36], [-13.4, 11.4, 0.4]]) { solids.push(prep(new THREE.CircleGeometry(s, 7, 0.4, 5.6), C('#4fa84a')).rotateX(-Math.PI / 2).translate(x, WATER_Y + 0.06, z)); if (s > 0.39) solids.push(gem('#ffb3d2', 0.16, 0.14, 0.16, x + 0.05, WATER_Y + 0.17, z)); }
  solids.push(rod('#a5673c', 0.05, 0.02, [-10.15, 0.3, 10.7], [-11.4, 2.3, 9.2], 4), rod('#ffffff', 0.01, 0.01, [-11.4, 2.3, 9.2], [-11.7, WATER_Y, 8.9], 3), gem('#ff5a4a', 0.09, 0.12, 0.09, -11.7, WATER_Y + 0.05, 8.9)); // Pip's rod, propped on the jetty
  // wet mud in the wallow
  solids.push(prep(new THREE.CircleGeometry(WALLOW.r * 0.92, 14), C('#5e3a26')).rotateX(-Math.PI / 2).translate(WALLOW.x, -0.06, WALLOW.z), prep(new THREE.CircleGeometry(WALLOW.r * 0.5, 9), C('#6f4830')).rotateX(-Math.PI / 2).translate(WALLOW.x - 0.3, -0.05, WALLOW.z + 0.3));
  // washing-line posts, the scarecrow's pole, the lamp posts for the dance
  for (const x of [LINE.x0, LINE.x1]) solids.push(rod('#8a5532', 0.08, 0.07, [x, 0, LINE.z], [x, 2.5, LINE.z], 4), rod('#8a5532', 0.05, 0.05, [x, 2.35, LINE.z - 0.45], [x, 2.35, LINE.z + 0.45], 4));
  solids.push(rod('#efe6d2', 0.02, 0.02, [LINE.x0, 2.38, LINE.z], [(LINE.x0 + LINE.x1) / 2, 2.22, LINE.z], 3), rod('#efe6d2', 0.02, 0.02, [(LINE.x0 + LINE.x1) / 2, 2.22, LINE.z], [LINE.x1, 2.38, LINE.z], 3), rod('#8a5532', 0.09, 0.08, [CROW.x, -0.1, CROW.z - 0.16], [CROW.x, 2.35, CROW.z - 0.16], 5));
  const POLES = [[-10.3, 2.1], [-0.7, 1.9]], WIRES = [[[-11.4, 3.9, -6.6], [-10.3, 4.0, 2.1]], [[-3.6, 3.9, -6.6], [-0.7, 4.0, 1.9]], [[-10.3, 4.0, 2.1], [-0.7, 4.0, 1.9]], [[-11.4, 3.9, -6.6], [-0.7, 4.0, 1.9]]], bulbs = [];
  for (const [x, z] of POLES) solids.push(rod('#8a5532', 0.12, 0.09, [x, 0, z], [x, 4.1, z], 5), slab('#6d4226', 0.5, 0.16, 0.5, x, 0.08, z));
  WIRES.forEach(([a, b], w) => { const N = 9, at = (i) => { const k = i / N; return [lerp(a[0], b[0], k), lerp(a[1], b[1], k) - Math.sin(k * Math.PI) * 0.8, lerp(a[2], b[2], k)]; }; for (let i = 0; i < N; i++) { solids.push(rod('#4a4450', 0.018, 0.018, at(i), at(i + 1), 3)); if (i) { const [x, y, z] = at(i); bulbs.push(gem(['#ffd45a', '#ff8a6a', '#7fe0c0', '#ffa8d8'][(i + w) % 4], 0.12, 0.16, 0.12, x, y - 0.17, z)); } } });
  // the vegetable patch: soil and drills; and the pumpkin's bed with its vine
  solids.push(slab('#7a4f34', 5.0, 0.12, 2.9, VEG.x, 0.04, VEG.z)); for (let i = 0; i < 3; i++) solids.push(rod('#8a5c3c', 0.22, 0.22, [VEG.x - 2.35, 0.03, VEG.z - 0.95 + i * 0.95], [VEG.x + 2.35, 0.03, VEG.z - 0.95 + i * 0.95], 6, false));
  solids.push(prep(new THREE.CylinderGeometry(1.5, 1.7, 0.16, 12), C('#7a4f34')).translate(PUMP.x, 0.06, PUMP.z));
  for (let i = 0; i < 9; i++) { const a = i * 0.78 + 0.3, r = 1.35 + (i % 3) * 0.4; solids.push(rod('#4f8f3c', 0.05, 0.04, [PUMP.x, 0.16, PUMP.z], [PUMP.x + Math.cos(a) * r, 0.16, PUMP.z + Math.sin(a) * r], 3), gem(i % 2 ? '#4fa044' : '#62b04c', 0.42, 0.07, 0.36, PUMP.x + Math.cos(a) * r, 0.3 + (i % 2) * 0.08, PUMP.z + Math.sin(a) * r)); }
  // Trees: trunks stand still, crowns are instanced so that they can shake. [x, z, height, size, apples?]
  const TREES = [[-18.2, -6.6, 2.6, 1.35, 1], [-20.6, -2.6, 2.5, 1.25, 1], [-20.2, 2.8, 2.7, 1.4, 1], [-18.6, 7.4, 2.5, 1.3, 1], [-19.6, 12.4, 2.6, 1.35, 1], [-16.4, 14.6, 2.3, 1.15, 1], [20.4, 8.0, 2.7, 1.4, 1], [19.6, 14.6, 2.5, 1.3, 1], [22.6, -3.4, 3.0, 1.7, 0], [-17.4, -15.4, 3.2, 1.9, 0], [-1.0, -19.0, 3.0, 1.8, 0], [6.6, -19.4, 2.8, 1.6, 0], [15.2, -17.6, 3.1, 1.8, 0], [-10.6, -18.6, 3.2, 1.9, 0], [22.4, -14.0, 2.8, 1.6, 0]];
  for (const [x, z, h, s] of TREES) { const y = heightAt(x, z) - 0.1; solids.push(rod('#8a6244', 0.24 * s, 0.15 * s, [x, y, z], [x + 0.1, y + h, z], 6), ...both((q) => rod('#7c563a', 0.1 * s, 0.06 * s, [x + 0.05, y + h * 0.62, z], [x + q * 0.6 * s, y + h * 1.02, z + q * 0.2], 4))); }
  for (let i = 0; i < 46; i++) { // round trees out among the fields
    const a = rand() * TAU, d = 44 + rand() * 95, x = Math.cos(a) * d, z = Math.sin(a) * d, s = 1.3 + rand() * 1.4 + d * 0.008, y = heightAt(x, z) - 0.2, c = jit(['#4c9040', '#5fa644', '#3f8038', '#78b048'][i % 4], 0.08);
    far.push(rod('#7c563a', 0.25 * s, 0.18 * s, [x, y, z], [x, y + 1.6 * s, z], 4), bit('#ffffff', 1.25 * s, 1.15 * s, 1.25 * s, x, y + 2.3 * s, z)); paint(far[far.length - 1], () => jit(c, 0.07));
  }
  for (const [deg, d, n] of [[-68, 128, 6], [28, 140, 5], [150, 120, 5]]) for (let i = 0; i < n; i++) { // hamlets
    const a = (deg + i * 4.4 + rand() * 2) * RAD, r = d + rand() * 14, x = Math.cos(a) * r, z = Math.sin(a) * r, y = heightAt(x, z) - 0.4, w = 2.2 + rand() * 1.2, ry = rand() * 3;
    far.push(slab(['#fbeccb', '#f3d9c0', '#ffffff'][i % 3], w * 2, 3, w * 1.4, 0, 1.5, 0).rotateY(ry).translate(x, y, z), prep(new THREE.CylinderGeometry(w * 0.1, w * 1.28, 2.2, 4, 1), C(['#c4674a', '#7a6f8a', '#b5573f'][i % 3])).rotateY(Math.PI / 4).scale(1.12, 1, 0.82).rotateY(ry).translate(x, y + 4.0, z));
  }
  // tufts and flowers where nobody walks much
  for (let i = 0; i < 150; i++) {
    const a = rand() * TAU, r = 4 + Math.pow(rand(), 0.7) * 24, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (pond(x, z) < 1.25 || near(YARD, x, z) < 4.8 || near(WALLOW, x, z) < 3 || (x > -1 && x < 21.8 && z > -7 && z < 6.4) || Math.abs(x - BARN.x) < 4.6 && Math.abs(z - BARN.z) < 4.2 || Math.abs(x - HOUSE.x) < 3.6 && Math.abs(z - HOUSE.z) < 4 || LANES.some((l) => segDist(x, z, ...l) < 1.2) || near(SILO, x, z) < 1.9 || near(MILL, x, z) < 2.3 || Math.abs(x - VEG.x) < 2.8 && Math.abs(z - VEG.z) < 1.8 || near(PUMP, x, z) < 2) continue;
    const y = heightAt(x, z) - 0.03, col = C(['#a4dc5c', '#5fa83c', '#86c848', '#4f9a3c'][i % 4]);
    for (let k = 0; k < 3; k++) { const q = rand() * 3.1, c = Math.cos(q) * 0.06, s = Math.sin(q) * 0.06, bx = x + (rand() - 0.5) * 0.4, bz = z + (rand() - 0.5) * 0.4, l = (rand() - 0.5) * 0.4; grass.push(raw([bx - c, y, bz - s, bx + c, y, bz + s, bx + l, y + 0.28 + rand() * 0.3, bz + l * 0.5], () => col)); }
    if (i % 3 === 0) grass.push(gem(['#ffffff', '#ffe14a', '#ff8fb8', '#ffffff', '#c9a0ff'][(i / 3) % 5], 0.11, 0.07, 0.11, x + 0.15, y + 0.3, z + 0.1));
  }
  for (const g of solids) { const p = g.attributes.position.array, n = g.attributes.normal.array; for (let i = 0; i < p.length; i += 9) if (n[i + 1] < -0.95 && Math.max(p[i + 1], p[i + 4], p[i + 7]) < 0.25) for (let k = 3; k < 9; k++) p[i + k] = p[i + k % 3]; } // undersides resting on the ground
  group.add(mesh(lean(solids), propMat, true, true), mesh(lean([...far, ...grass]), propMat, false, true));

  // windows, and warm light that spills from them
  group.add(mesh(mergeGeometries([slab('#59371f', 3.6, 3.3, 0.05, BARN.x, 1.65, BARN.z + BARN.d + 0.02), slab('#b98a3c', 1.5, 0.7, 0.06, BARN.x - 0.9, 0.36, BARN.z + BARN.d + 0.04), slab('#a87a30', 1.4, 0.7, 0.06, BARN.x + 0.9, 0.36, BARN.z + BARN.d + 0.04), slab('#c89a48', 1.4, 0.7, 0.06, BARN.x - 0.5, 1.07, BARN.z + BARN.d + 0.04), ...both((s) => slab('#fff4d8', 0.8, 1.05, 0.05, HOUSE.x + s * 2.1, 1.8, HOUSE.z + HOUSE.d + 0.05)), ...both((s) => slab('#fff4d8', 0.05, 0.95, 0.8, HOUSE.x + s * (HOUSE.w + 0.03), 3.9, HOUSE.z)), slab('#fff4d8', 0.5, 0.7, 0.06, MILL.x + 0.1, 5.4, MILL.z + 1.46), slab('#fff4d8', 0.06, 0.8, 0.8, HOUSE.x - HOUSE.w - 0.03, 1.8, HOUSE.z + 0.9)]), paneMat, false, false));
  const bulbMesh = mesh(mergeGeometries(bulbs), bulbMat, false, false); group.add(bulbMesh);
  const softTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,0.4)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  })();
  const softMat = basic({ map: softTex, ...add }), beamMat = basic({ map: softTex, ...add });
  function glows(list, mat) { // [centre, half-width vector, half-height vector, colour, strength]
    const pos = [], uv = [], col = [];
    for (const [o, u, v, hex, k] of list) { const c = C(hex).multiplyScalar(k), q = (a, b) => [0, 1, 2].map((i) => o[i] + u[i] * a + v[i] * b); for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { pos.push(...q(a, b)); uv.push(a / 2 + 0.5, b / 2 + 0.5); col.push(c.r, c.g, c.b); } }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, mat); m.renderOrder = 2; m.visible = false; group.add(m);
    return m;
  }
  const flatGlow = (x, z, r, hex, k, rz = r) => [[x, 0.09, z], [r, 0, 0], [0, 0, -rz], hex, k];
  const FZ = BARN.z + BARN.d;
  const soft = glows([flatGlow(YARD.x, YARD.z, 6.4, '#ffb04a', 0.42), flatGlow(BARN.x, FZ + 2.2, 3.4, '#ffc45a', 0.5, 3.4), [[BARN.x, 1.7, FZ + 0.4], [2.5, 0, 0], [0, 2.3, 0], '#ffb347', 0.5], [[BARN.x, 5.2, FZ + 0.08], [1.5, 0, 0], [0, 1.5, 0], '#ffb347', 0.6], flatGlow(HOUSE.x, HOUSE.z + 4.3, 4.6, '#ffc46a', 0.36, 2.4), ...[-1, 1].map((s) => [[HOUSE.x + s * 2.1, 1.8, HOUSE.z + 2.6], [1.2, 0, 0], [0, 1.3, 0], '#ffc46a', 0.4])], softMat);

  // Clouds, one of them a bit of a sheep
  const clouds = (() => {
    const g = [], puff = (a, d, y, dx, dy, r, h) => { const b = cull(new THREE.IcosahedronGeometry(1, 1), (x, y) => y < -0.62), p = b.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, Math.max(p.getY(i), -0.4)); g.push(prep(b, C('#ffffff')).scale(r, h, r * 0.6).translate(dx, y + dy, -d).rotateY(-(a + 90) * RAD)); };
    for (const [a, d, y, s] of [[-74, 280, 54, 0.8], [-34, 280, 60, 1.0], [32, 270, 58, 1.1], [160, 280, 56, 1.0], [205, 270, 60, 0.9]]) for (const [dx, dy, r, h] of [[0, 0, 22, 7], [-17, -1.5, 15, 4.5]]) puff(a, d, y, dx * s, dy * s, r * s, h * s);
    for (const [dx, dy, r, h] of [[0, 0, 14, 8], [-9, 3, 8, 7], [9, 3, 8, 7], [0, 6, 9, 6], [17, 7, 5.5, 5], [-7, -8, 2.4, 5], [8, -8, 2.4, 5]]) puff(-101, 270, 57, dx, dy, r, h);
    const m = mesh(lean(g), cloudsMat, false, false); group.add(m); return m;
  })();

  // ---------------------------------------------------------- the skeletons and their instanced parts
  const rig = new THREE.Object3D(); // never added to the scene, so three does not walk it twice
  const node = (parent, x = 0, y = 0, z = 0, ry = 0, s = 1) => { const o = new THREE.Object3D(); o.rotation.order = 'YXZ'; o.position.set(x, y, z); o.rotation.y = ry; o.scale.setScalar(s); parent.add(o); return o; };
  // The panel's chip can't draw instances, so every copy costs it a draw call. Only big bodies and heads are
  // instanced; everything small is moved here on the CPU, a few merged meshes in all. Flat shading works its
  // normals out from the positions, so only those change; the stored ones all point up, for the shadow bias.
  const batches = [], crowd2 = {};
  const pile = (name) => (crowd2[name] ||= { items: [], pos: null, mesh: null });
  function part(geoms, on, name = 'odd') { const g = lean(geoms); pile(name).items.push({ base: g.attributes.position.array, col: g.attributes.color.array, tint: null, on, was: new Float32Array(16).fill(9), at: 0 }); return on; }
  function gather(mats) {
    for (const name in crowd2) {
      const q = crowd2[name]; let n = 0; for (const l of q.items) { l.at = n; n += l.base.length; }
      const g = new THREE.BufferGeometry(), col = new Float32Array(n), up = new Float32Array(n); for (let i = 1; i < n; i += 3) up[i] = 1;
      for (const l of q.items) for (let i = 0; i < l.col.length; i += 3) { const c = l.tint; col[l.at + i] = l.col[i] * (c ? c.r : 1); col[l.at + i + 1] = l.col[i + 1] * (c ? c.g : 1); col[l.at + i + 2] = l.col[i + 2] * (c ? c.b : 1); }
      q.pos = new THREE.BufferAttribute(new Float32Array(n), 3); q.pos.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', q.pos); g.setAttribute('normal', new THREE.BufferAttribute(up, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      q.mesh = mesh(g, mats[name] || instMat, name !== 'eyes'); q.mesh.frustumCulled = false; group.add(q.mesh);
    }
  }
  function touched(a, lo, hi) { // send only what changed; stretch a range that is still waiting to go
    const w = a.updateRanges[0]; if (w) { const e = Math.max(hi, w.start + w.count); w.start = Math.min(lo, w.start); w.count = e - w.start; } else a.addUpdateRange(lo, hi - lo);
    a.needsUpdate = true;
  }
  function settle(q, from = 0, step = 1) { // move whatever has moved
    const out = q.pos.array; let lo = Infinity, hi = 0;
    for (let j = from; j < q.items.length; j += step) {
      const l = q.items[j], e = l.on.matrixWorld.elements, s = l.on.userData.s, w = l.was, show = l.on.visible ? 1 : 0; let same = w[3] === show;
      const X = s ? s[0] : 1, Y = s ? s[1] : 1, Z = s ? s[2] : 1, a0 = e[0] * X, a1 = e[1] * X, a2 = e[2] * X, b0 = e[4] * Y, b1 = e[5] * Y, b2 = e[6] * Y, c0 = e[8] * Z, c1 = e[9] * Z, c2 = e[10] * Z, x0 = e[12], y0 = e[13], z0 = e[14], T = 5e-4;
      if (same && Math.abs(w[0] - a0) < T && Math.abs(w[1] - a1) < T && Math.abs(w[2] - a2) < T && Math.abs(w[4] - b0) < T && Math.abs(w[5] - b1) < T && Math.abs(w[6] - b2) < T && Math.abs(w[8] - c0) < T && Math.abs(w[9] - c1) < T && Math.abs(w[10] - c2) < T && Math.abs(w[12] - x0) < T && Math.abs(w[13] - y0) < T && Math.abs(w[14] - z0) < T) continue;
      w[0] = a0; w[1] = a1; w[2] = a2; w[3] = show; w[4] = b0; w[5] = b1; w[6] = b2; w[8] = c0; w[9] = c1; w[10] = c2; w[12] = x0; w[13] = y0; w[14] = z0;
      const b = l.base, n = b.length, o = l.at; if (o < lo) lo = o; if (o + n > hi) hi = o + n;
      if (!show) { for (let i = 0; i < n; i++) out[o + i] = -99; continue; }
      for (let i = 0; i < n; i += 3) { const x = b[i], y = b[i + 1], z = b[i + 2]; out[o + i] = a0 * x + b0 * y + c0 * z + x0; out[o + i + 1] = a1 * x + b1 * y + c1 * z + y0; out[o + i + 2] = a2 * x + b2 * y + c2 * z + z0; }
    }
    if (hi) touched(q.pos, lo, hi);
  }
  function batch(geoms, nodes, { cast = true, colors = null, mat = colors ? tintMat : instMat, into = null } = {}) {
    if (into) { const g = lean(geoms), base = g.attributes.position.array, col = g.attributes.color.array; nodes.forEach((on, i) => pile(into).items.push({ base, col, tint: colors ? (typeof colors[i] === 'string' ? C(colors[i]) : colors[i].clone()) : null, on, was: new Float32Array(16).fill(9), at: 0 })); return null; }
    const m = new THREE.InstancedMesh(lean(geoms), mat, nodes.length);
    m.frustumCulled = false; m.castShadow = cast;
    m.instanceMatrix.array.fill(0);
    if (colors) colors.forEach((c, i) => m.setColorAt(i, typeof c === 'string' ? C(c) : c));
    group.add(m); batches.push({ m, nodes });
    return m;
  }
  function push() {
    for (let b = 0; b < batches.length; b++) {
      const { m, nodes } = batches[b], arr = m.instanceMatrix.array;
      if (!m.visible) continue;
      let dirty = false;
      for (let i = 0, o = 0; i < nodes.length; i++, o += 16) {
        const e = nodes[i].matrixWorld.elements, s = nodes[i].userData.s;
        for (let k = 0; k < 16; k++) { const v = s && k < 12 ? e[k] * s[k >> 2] : e[k]; if (Math.abs(arr[o + k] - v) > 1e-4) { arr[o + k] = v; dirty = true; } }
      }
      if (dirty) m.instanceMatrix.needsUpdate = true;
    }
  }
  const segs = [], segCol = [], limbs = [], limbCol = [], pads = [], padCol = [], eyes = [], wings = [], wingCol = [], shins = [], shinCol = [];
  function chain(parent, x, y, z, n, len, r, cols, k = 0.85) { // a tail: n pieces pointing backwards
    const out = []; let p = parent, w = r;
    for (let i = 0; i < n; i++) { p = i ? node(p, 0, 0, len) : node(p, x, y, z, Math.PI); p.userData.s = [w, w, len]; segs.push(p); segCol.push(cols[Math.min(i, cols.length - 1)]); out.push(p); w *= k; }
    return out;
  }
  let blinkNo = 0;
  function addEyes(parent, x, y, z, r, w, yaw = 0.35) {
    const ph = blinkNo++;
    for (const sd of [-1, 1]) { const o = node(parent, sd * x, y, z, sd > 0 ? -yaw : Math.PI + yaw); o.userData = { s: [r, r, r], r, phase: ph, w }; eyes.push(o); }
  }
  // knee: 1 bends forward, -1 backward. off: when in the stride it steps.
  function addLeg(w, x, y, z, L1, L2, r, color, { knee = 1, off = 0, pad = color } = {}) {
    const a = node(w.tilt, x, y, z), b = node(a, 0, -L1, 0);
    a.userData.s = [r, L1, r]; limbs.push(a); limbCol.push(color); b.userData.s = [r * 0.78, L2, r * 0.78]; pads.push(b); padCol.push(pad);
    w.legs.push({ a, b, x, y, z, L1, L2, knee, off });
  }
  const walkers = [];
  function walker(o, x, z, ry, s = 1) {
    const root = node(rig, x, heightAt(x, z), z, ry, s);
    Object.assign(o, { root, s, tilt: node(root), legs: [], S: 0.8, duty: 0.62, run: 2.5, tr: 2.6, rad: 0.7, phase: walkers.length * 0.37, px: x, pz: z, v: 0, sp: 0, lift: 0, sleep: 0, wake: 0, hop: 0, flip: 0, rear: 0, graze: 0, look: 0, nodK: 0, dance: 0, wait: rand() * 4, todo: [], gy: null, tail: [], ax: 0, az: 0, busy: 0, out: 1, ...o });
    walkers.push(o);
    return o;
  }
  function quad(kind, x, z, ry, s, q) { // the four-legged ones
    const w = walker({ kind, q, S: q.S, run: q.run, rad: q.rad * s, tr: q.tr || 2.6 }, x, z, ry, s);
    w.body = node(w.tilt, 0, q.by, 0);
    if (q.neck) { w.neck = node(w.body, 0, q.neck[1] - q.by, q.neck[2]); w.head = node(w.neck, ...q.head, 0, q.hs || 1); } else w.head = node(w.body, 0, q.head[1] - q.by, q.head[2], 0, q.hs || 1);
    for (const [i, k, o] of [[0, 1, 0], [1, -1, 0.25]]) for (const sd of [-1, 1]) addLeg(w, sd * q.hx, q.hip, q.hz[i], q.hip * 0.5, q.hip * 0.5, q.r, q.leg, { knee: k, off: o + (sd > 0 ? 0.5 : 0), pad: q.pad || q.leg });
    if (q.eye) addEyes(w.head, ...q.eye, w);
    if (q.tail) w.tail = chain(w.body, ...q.tail.slice(0, 7)); // the eighth is how it hangs: down, or up if negative
    return w;
  }

  // ---- cows: two and a calf
  const COW = { hip: 1.14, hx: 0.38, hz: [-0.86, 0.8], r: 0.17, by: 1.55, head: [0, 1.78, 1.05], eye: [0.25, 0.44, 0.62, 0.095], S: 0.95, run: 2.6, rad: 1.4, down: 0.86, eat: 1.02, c: 1.4, leg: '#fff6ea', pad: '#fff6ea', tail: [0, 0.12, -1.36, 2, 0.5, 0.05, ['#e8d8c8', '#6b4a3c'], 1.35] };
  const cows = [[-6.6, 4.4, 1.0, 1], [-3.0, 3.6, -2.0, 0.96], [-4.6, 5.6, 2.2, 0.6]].map(([x, z, ry, s], i) => Object.assign(quad('cow', x, z, ry, s, { ...COW, hs: i === 2 ? 1.25 : 1 }), { i }));
  const patch = (x, y, z, k) => vnoise(x * 1.7 + k, z * 1.9 + y * 1.4 + k) > 0.56;
  const COWC = ['#ffffff', '#ffdcb8', '#ffe9d6'];
  const patchy = (g, k) => paint(g, (c) => jit(c.y < -0.42 && Math.abs(c.x) < 0.5 ? '#ffe3da' : patch(c.x, c.y, c.z, k) ? '#4a3a40' : '#fffaf0', 0.04));
  batch([patchy(loft([[-1.42, 0.07, 0.28, 0.32], [-1.12, 0.05, 0.55, 0.57], [-0.7, 0, 0.63, 0.64], [-0.2, -0.05, 0.67, 0.67], [0.3, -0.03, 0.64, 0.65], [0.75, 0.05, 0.56, 0.6], [1.08, 0.12, 0.44, 0.5], [1.28, 0.2, 0.28, 0.34]], 11, '#ffffff'), 12),
    bit('#ffb3b0', 0.27, 0.2, 0.25, 0, -0.66, -0.62), ...both((x) => rod('#ff9a9a', 0.05, 0.04, [x * 0.11, -0.78, -0.62], [x * 0.12, -0.95, -0.62], 4)), rod('#d9a13a', 0.02, 0.02, [0, 0.0, 1.2], [0, -0.42, 1.36], 3), rod('#ffcf4a', 0.17, 0.1, [0, -0.58, 1.36], [0, -0.34, 1.36], 6, false)], cows.map((w) => w.body), { colors: COWC });
  batch([paint(loft([[-0.25, -0.02, 0.32, 0.4], [0.2, 0.18, 0.26, 0.31], [0.34, 0.38, 0.24, 0.26], [0.62, 0.34, 0.27, 0.26], [0.86, 0.22, 0.21, 0.2]], 8, '#ffffff'), (c) => jit(Math.abs(c.x) > 0.1 && c.z > 0.22 || c.z < 0.1 && c.x > 0 ? '#4a3a40' : '#fffaf0', 0.04)), loft([[0.82, 0.2, 0.22, 0.2], [1.04, 0.12, 0.25, 0.19], [1.16, 0.1, 0.2, 0.14]], 8, '#ffb8ae'),
    ...both((x) => [gem('#8a4a4a', 0.04, 0.045, 0.03, x * 0.1, 0.17, 1.17), rod('#5a464a', 0.11, 0.05, [x * 0.24, 0.48, 0.36], [x * 0.6, 0.42, 0.3], 4), spike('#f3e4c4', 0.065, [x * 0.15, 0.6, 0.38], [x * 0.3, 0.86, 0.44], 4)]), bit('#4a3a40', 0.17, 0.1, 0.14, 0, 0.64, 0.42)], cows.map((w) => w.head), { colors: COWC });

  // ---- a mare and her foal
  const HORSE = { hip: 1.55, hx: 0.33, hz: [-0.86, 0.8], r: 0.165, by: 2.0, neck: [0, 2.2, 0.92], head: [0, 0.98, 0.5], eye: [0.18, 0.08, 0.16, 0.08], S: 1.7, run: 4.6, rad: 1.1, tr: 3.2, down: 0, c: 1.9, leg: '#b8703c', pad: '#7a4a2c', tail: [0, 0.22, -1.2, 3, 0.42, 0.13, ['#5a3626', '#4a2c20'], 1.0] };
  const horses = [[0, 1], [2.4, 0.62]].map(([th, s], i) => Object.assign(quad('horse', PAD.x + Math.cos(th) * PAD.rx, PAD.z + Math.sin(th) * PAD.rz, 0, s, i ? { ...HORSE, leg: '#d99a5c', pad: '#fff0dc', hs: 1.18, tail: [0, 0.22, -1.2, 2, 0.4, 0.12, ['#fff0dc', '#ffe8c4'], 1.0] } : HORSE), { i, th }));
  const HC = ['#c47a42', '#e0a468'];
  batch([loft([[-1.24, 0.12, 0.28, 0.34], [-0.95, 0.1, 0.5, 0.54], [-0.3, -0.02, 0.5, 0.54], [0.4, 0, 0.47, 0.53], [0.9, 0.12, 0.4, 0.5], [1.12, 0.24, 0.24, 0.34]], 9, (i, j, u) => (u < -0.6 ? '#ffe4c4' : '#ffffff'))], horses.map((w) => w.body), { colors: HC });
  batch([loft([[0, -0.1, 0.3, 0.3], [0.14, 0.3, 0.25, 0.3], [0.32, 0.68, 0.2, 0.25], [0.46, 0.98, 0.16, 0.2]], 7, '#ffffff'), ...[0, 1, 2, 3, 4].map((k) => bit('#6a4434', 0.07, 0.2, 0.14, 0, 0.14 + k * 0.24, -0.22 + k * 0.12))], horses.map((w) => w.neck), { colors: HC });
  batch([loft([[-0.16, 0.05, 0.17, 0.2], [0.1, 0.03, 0.2, 0.22], [0.42, -0.1, 0.14, 0.15], [0.66, -0.2, 0.13, 0.13], [0.78, -0.24, 0.1, 0.1]], 7, (i, j, u) => (u > 0.75 ? '#fff6e8' : i > 2 ? '#c8a898' : '#ffffff')), ...both((x) => [spike('#ffffff', 0.08, [x * 0.12, 0.18, -0.06], [x * 0.15, 0.46, -0.1], 4), gem('#4a2c28', 0.025, 0.03, 0.04, x * 0.07, -0.18, 0.76)]), bit('#6a4434', 0.07, 0.12, 0.17, 0, 0.27, 0.06)], horses.map((w) => w.head), { colors: HC });

  // ---- pigs: a sow and two who are supposed to be behaving
  const PIG = { hip: 0.56, hx: 0.27, hz: [-0.46, 0.42], r: 0.125, by: 0.88, head: [0, 0.94, 0.58], eye: [0.2, 0.14, 0.3, 0.07], S: 0.5, run: 2.6, rad: 1.05, down: 0.42, eat: 0.5, c: 0.8, leg: '#f59aa4', pad: '#d97a88' };
  const pigs = [[-14.2, -0.4, 1.2, 1.25], [-16.0, 1.8, 2.4, 0.95], [-13.4, 1.9, -1.0, 0.85]].map(([x, z, ry, s], i) => Object.assign(quad('pig', x, z, ry, s, PIG), { i, mud: i === 1 ? 0.9 : 0 }));
  const PINK = [C('#ffb4ba'), C('#ffa6b0'), C('#ffc4c0')], MUDC = C('#8a5c40');
  const pigBody = batch([loft([[-0.82, 0.04, 0.26, 0.28], [-0.55, 0.02, 0.45, 0.46], [0, -0.02, 0.51, 0.51], [0.45, 0.02, 0.44, 0.46], [0.68, 0.06, 0.32, 0.36]], 9, '#ffffff'), prep(new THREE.TorusGeometry(0.11, 0.03, 4, 8, 5), C('#ffd8d8')).rotateY(1.2).translate(0, 0.18, -0.9)], pigs.map((w) => w.body), { colors: PINK });
  const pigHead = batch([loft([[-0.2, 0, 0.35, 0.38], [0.12, 0.03, 0.34, 0.34], [0.36, -0.02, 0.22, 0.21], [0.55, -0.05, 0.17, 0.15]], 8, '#ffffff'), loft([[0.53, -0.05, 0.19, 0.16], [0.62, -0.05, 0.18, 0.15]], 8, '#ffc0c4'), ...both((x) => [gem('#a84a5a', 0.035, 0.05, 0.02, x * 0.07, -0.04, 0.63), raw([x * 0.1, 0.34, 0.1, x * 0.36, 0.26, 0.06, x * 0.3, 0.2, 0.38], () => C('#ffc8c8'))])], pigs.map((w) => w.head), { colors: PINK });

  // ---- the flock
  const SHEEP = { hip: 0.62, hx: 0.22, hz: [-0.36, 0.34], r: 0.085, by: 0.98, head: [0, 1.12, 0.56], eye: [0.16, 0.06, 0.2, 0.066], S: 0.62, run: 2.8, rad: 0.62, tr: 5, down: 0.42, eat: 1.15, c: 0.9, leg: '#5a4a54', pad: '#4a3c46' };
  const flock = [[4.4, 9.2], [6.0, 11.2], [3.6, 12.2], [7.4, 8.6], [5.2, 14.0], [8.4, 12.8], [7.0, 14.8], [9.4, 10.4]].map(([x, z], i) => Object.assign(quad('sheep', x, z, rand() * TAU, i === 7 ? 0.72 : 0.92 + rand() * 0.16, { ...SHEEP, hs: i === 7 ? 1.2 : 1 }), { i, floof: 0, vx: 0, vz: 0, gx: x, gz: z, inPen: false }));
  const WOOL = [C('#fff9ec'), C('#fff4e0'), C('#fffdf6'), C('#fff6e6'), C('#fffaf0'), C('#6a5a68'), C('#fff4e0'), C('#fffdf6')], SKIN = C('#ffc4bc');
  const fleece = (sx, sy, sz, x, y, z, k) => { const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = p.getX(i), b = p.getY(i), c = p.getZ(i), q = 0.9 + 0.26 * vnoise(a * 3 + k + 9, c * 3 + b * 4 + 9); p.setXYZ(i, a * q, b * q, c * q); } const o = prep(g).scale(sx, sy, sz).translate(x, y, z); o.computeVertexNormals(); return paint(o, () => jit('#ffffff', 0.05)); };
  const woolMesh = batch([fleece(0.5, 0.48, 0.68, 0, 0, -0.04, 1), bit('#f4f0f4', 0.14, 0.16, 0.16, 0, 0.06, -0.72)], flock.map((w) => w.body), { colors: WOOL });
  batch([loft([[-0.12, 0, 0.16, 0.18], [0.14, 0.02, 0.18, 0.18], [0.36, -0.08, 0.13, 0.12], [0.44, -0.1, 0.09, 0.08]], 7, '#5a4a54'), ...both((x) => rod('#5a4a54', 0.075, 0.03, [x * 0.14, 0.1, 0.02], [x * 0.38, 0.02, 0.0], 4)), bit('#fff9ec', 0.19, 0.12, 0.17, 0, 0.19, 0.04)], flock.map((w) => w.head));

  // ---- the goat
  const goat = quad('goat', -0.8, -3.6, 2, 1, { hip: 0.78, hx: 0.2, hz: [-0.45, 0.42], r: 0.085, by: 1.12, head: [0, 1.3, 0.52], eye: [0.15, 0.3, 0.24, 0.07], S: 0.7, run: 2.6, rad: 0.6, tr: 4, down: 0.5, eat: 1.2, c: 1, leg: '#c9b8a8', pad: '#7a6a62' });
  part([loft([[-0.72, 0.1, 0.18, 0.2], [-0.45, 0.04, 0.32, 0.36], [0.1, 0, 0.34, 0.37], [0.5, 0.06, 0.26, 0.33], [0.64, 0.12, 0.16, 0.22]], 8, (i, j, u) => (i === 1 || i === 2 ? '#a98a72' : '#f0e4d4')), spike('#a98a72', 0.09, [0, 0.24, -0.66], [0, 0.52, -0.82], 4)], goat.body);
  part([loft([[-0.15, -0.05, 0.16, 0.2], [0.05, 0.18, 0.13, 0.17], [0.14, 0.3, 0.15, 0.16], [0.34, 0.22, 0.13, 0.13], [0.54, 0.1, 0.1, 0.09]], 7, (i, j, u) => (i > 2 ? '#fff4e6' : i > 1 && u > 0.3 ? '#a98a72' : '#f0e4d4')), ...both((x) => [rod('#7a6656', 0.06, 0.045, [x * 0.07, 0.42, 0.12], [x * 0.13, 0.66, -0.02], 5), spike('#6a5648', 0.045, [x * 0.13, 0.66, -0.02], [x * 0.2, 0.7, -0.3], 4), rod('#a98a72', 0.065, 0.02, [x * 0.14, 0.34, 0.12], [x * 0.42, 0.22, 0.06], 4)]), spike('#fff9ee', 0.08, [0, 0.02, 0.44], [0, -0.26, 0.4], 4)], goat.head);

  // ---- the sheepdog: brindled brown, one white sock on the nose, a yellow scarf
  const dog = quad('dog', 2.6, 7.4, 1, 1, { hip: 0.58, hx: 0.15, hz: [-0.4, 0.34], r: 0.075, by: 0.8, head: [0, 0.95, 0.42], eye: [0.12, 0.12, 0.2, 0.06], S: 1.15, run: 5, rad: 0.5, tr: 6.5, down: 0.36, eat: 0.6, c: 0.8, leg: '#c4895a', pad: '#fff4e2', tail: [0, 0.1, -0.52, 3, 0.2, 0.09, ['#a5683e', '#a5683e', '#fff4e2'], -0.6] });
  part([loft([[-0.56, 0.04, 0.12, 0.14], [-0.35, 0.02, 0.2, 0.22], [0.05, -0.02, 0.21, 0.24], [0.38, 0.02, 0.2, 0.25], [0.52, 0.1, 0.13, 0.17]], 8, (i, j, u) => (u < -0.3 || i > 2 ? '#fff4e2' : '#a5683e')), rod('#ffc93a', 0.18, 0.2, [0, 0.12, 0.5], [0, 0.04, 0.42], 7), raw([-0.14, 0.02, 0.6, 0.14, 0.02, 0.6, 0, -0.24, 0.66], () => C('#ffc93a'))], dog.body);
  part([loft([[-0.16, 0.02, 0.15, 0.16], [0.06, 0.06, 0.17, 0.17], [0.24, 0, 0.1, 0.1], [0.44, -0.03, 0.07, 0.07]], 7, (i, j, u) => (i > 1 || u < -0.4 ? '#fff4e2' : '#a5683e')), gem('#2a2024', 0.05, 0.045, 0.045, 0, -0.01, 0.46), ...both((x) => [raw([x * 0.05, 0.18, 0.02, x * 0.2, 0.14, 0, x * 0.2, 0.32, -0.04], () => C('#8a5432')), raw([x * 0.2, 0.32, -0.04, x * 0.2, 0.14, 0, x * 0.28, 0.2, 0.1], () => C('#a5683e'))])], dog.head);

  // ---- the barn cat, and (at night) a fox, who share a build
  const SLINK = { hip: 0.36, hx: 0.1, hz: [-0.28, 0.24], r: 0.055, by: 0.5, head: [0, 0.6, 0.32], eye: [0.09, 0.07, 0.14, 0.05], S: 0.5, run: 3.2, rad: 0.4, tr: 6, down: 0.24, eat: 0.5, c: 0.5 };
  const cat = quad('cat', -11.9, -6.7, 0.6, 1.15, { ...SLINK, leg: '#8c93a8', pad: '#f6f2ff', tail: [0, 0.08, -0.36, 3, 0.2, 0.045, ['#8c93a8', '#767d94', '#8c93a8'], -0.9] });
  const fox = quad('fox', 0, -40, 0, 1.45, { ...SLINK, leg: '#4a3438', pad: '#3a282c', tail: [0, 0.06, -0.36, 3, 0.22, 0.09, ['#e8743a', '#e8743a', '#fff4e6'], 0.25] });
  const CATC = ['#99a1b8', '#f07c3c'];
  batch([loft([[-0.42, 0.02, 0.09, 0.1], [-0.25, 0.02, 0.14, 0.15], [0.05, -0.01, 0.14, 0.15], [0.28, 0.03, 0.12, 0.14], [0.36, 0.07, 0.08, 0.1]], 7, (i, j, u) => (u < -0.4 ? '#ffffff' : i % 2 ? '#e2e2ea' : '#ffffff'))], [cat.body, fox.body], { colors: CATC });
  batch([bit('#ffffff', 0.16, 0.14, 0.14, 0, 0.03, 0.05), bit('#ffffff', 0.08, 0.06, 0.09, 0, -0.03, 0.18), gem('#5a3a44', 0.025, 0.02, 0.02, 0, 0.0, 0.265), ...both((x) => spike('#ffffff', 0.065, [x * 0.09, 0.12, 0.02], [x * 0.12, 0.29, 0.0], 4))], [cat.head, fox.head], { colors: CATC });
  fox.head.userData.s = [1.05, 1, 1.6]; fox.out = 0; fox.sneak = 0; fox.best = 0; fox.slow = 0; fox.aim = null;

  // ---- birds
  function bird(kind, x, z, s, q) {
    const w = walker({ kind, S: 0.34, run: 2, rad: q.rad * s, tr: 5, flap: 0, peck: 0, cluck: 0 }, x, z, rand() * TAU, s);
    w.body = node(w.tilt, 0, q.by, 0);
    if (q.wing) w.wings = [-1, 1].map((sd) => { const o = node(w.body, sd * q.wing[0], q.wing[1], q.wing[2]); o.scale.x = sd; o.userData.s = [q.wing[3], q.wing[3], q.wing[3]]; wings.push(o); wingCol.push(q.wc); return o; });
    if (q.legs) w.pins = [-1, 1].map((sd) => { const o = node(w.tilt, sd * q.legs, q.by - 0.1, 0); o.userData.s = [1, q.by - 0.1, 1]; shins.push(o); shinCol.push('#f0a83c'); return o; });
    return w;
  }
  const HEN = { by: 0.44, rad: 0.4, legs: 0.1, wing: [0.2, 0.06, 0.02, 1] };
  const hens = [['#ffffff', '#f4ece0', -9.6, -3.4], ['#d98a52', '#c4743c', -10.8, -2.2], ['#f0c26a', '#dca84c', -9.0, -5.0], ['#8a7a86', '#74646f', -11.0, -4.0]].map(([c, wc, x, z], i) => Object.assign(bird('hen', x, z, i === 0 ? 1.2 : 1.05, { ...HEN, wc }), { i, c, eggs: 0 }));
  const rooster = Object.assign(bird('rooster', COOP.x, COOP.z, 1.25, { ...HEN, wc: '#2f8f7a' }), { crow: 0 });
  rooster.root.position.set(COOP.x + 0.6, 2.46, COOP.z); rooster.gy = 2.46; rooster.root.rotation.y = 0.9;
  const henGeo = (cock) => [loft([[-0.42, 0.24, 0.05, 0.1], [-0.24, 0.1, 0.17, 0.19], [0.02, 0, 0.22, 0.22], [0.2, 0.08, 0.15, 0.18], [0.25, 0.26, 0.1, 0.12], [0.27, 0.38, 0.09, 0.09]], 7, (i, j, u) => (u < -0.5 ? '#f4ece0' : '#ffffff')), bit('#ffffff', 0.105, 0.11, 0.115, 0, 0.44, 0.27), spike('#ffb43c', 0.045, [0, 0.43, 0.36], [0, 0.4, 0.5], 4), gem('#ff4a4a', 0.03, 0.08, 0.06, 0, 0.34, 0.38), ...(cock ? [0, 1, 2, 3] : [0, 1, 2]).map((k) => gem('#ff4a4a', 0.025, cock ? 0.11 : 0.07, 0.05, 0, 0.56 + (cock ? 0.03 : 0), 0.34 - k * 0.07)), ...both((x) => gem('#241a20', 0.02, 0.028, 0.025, x * 0.095, 0.46, 0.32)),
    ...(cock ? ['#2f8f7a', '#3a6fb0', '#8a4fa8', '#2f8f7a', '#f0a83c'].map((c, k) => rod(c, 0.06, 0.03, [0, 0.16, -0.3], [(k - 2) * 0.05, 0.62 - Math.abs(k - 2) * 0.1, -0.5 - k * 0.05], 3)) : ['#ffffff', '#e8e0dc'].map((c, k) => rod(c, 0.08, 0.05, [0, 0.16, -0.28], [(k - 0.5) * 0.12, 0.46, -0.48], 3)))];
  batch(henGeo(false), hens.map((w) => w.body), { colors: hens.map((w) => w.c) , into: 'folk' });
  part(henGeo(true).map((g, i) => (i === 0 ? paint(g, (c) => jit(c.y > 0.22 && c.z > 0 ? '#ffb347' : c.z < -0.1 ? '#2f6f74' : '#c4532f', 0.06)) : i === 1 ? paint(g, () => C('#ffb347')) : g)), rooster.body);
  const CHICKS = 8, chicks = Array.from({ length: CHICKS }, (_, i) => Object.assign(bird('chick', -9.6 - i * 0.4, -3.8, 0.5, { by: 0.34, rad: 0.3, legs: 0.09 }), { i, out: i < 5 ? 1 : 0, in: i < 5 ? 1 : 0 }));
  const ducks = [0, 1].map((i) => Object.assign(bird('duck', POND.x, POND.z, [1.05, 0.98][i], { by: 0.1, rad: 0.5, wing: [0.21, 0.14, -0.04, 1.05], wc: ['#d8d0c4', '#ffffff'][i] }), { i, th: i * 2.9, dunk: 0, spin: 0 }));
  const ducklings = Array.from({ length: 4 }, (_, i) => Object.assign(bird('duckling', POND.x, POND.z, 0.56, { by: 0.12, rad: 0.3 }), { i, out: 1, in: 1 }));
  batch([bit('#ffe05a', 0.24, 0.22, 0.28, 0, 0, 0), bit('#ffe67a', 0.18, 0.17, 0.18, 0, 0.27, 0.13), spike('#ff9a3c', 0.055, [0, 0.25, 0.27], [0, 0.23, 0.42], 4), ...both((x) => [gem('#241a20', 0.028, 0.036, 0.03, x * 0.13, 0.32, 0.24), gem('#ffd23c', 0.05, 0.1, 0.13, x * 0.23, 0.02, -0.04)]), spike('#ffd23c', 0.08, [0, 0.05, -0.2], [0, 0.16, -0.38], 4)], [...chicks, ...ducklings].map((w) => w.body), { into: 'folk' });
  batch([loft([[-0.5, 0.22, 0.04, 0.05], [-0.3, 0.1, 0.18, 0.15], [0, 0.02, 0.25, 0.2], [0.26, 0.06, 0.17, 0.17], [0.36, 0.14, 0.08, 0.1]], 8, '#ffffff'), rod('#ffffff', 0.1, 0.075, [0, 0.12, 0.28], [0, 0.46, 0.34], 6), bit('#ffffff', 0.125, 0.12, 0.14, 0, 0.52, 0.36), loft([[0.44, 0.5, 0.07, 0.05], [0.58, 0.48, 0.08, 0.03], [0.66, 0.48, 0.05, 0.02]], 6, '#ff9a3c'), ...both((x) => gem('#241a20', 0.022, 0.032, 0.028, x * 0.11, 0.56, 0.42))], ducks.map((w) => w.body), { colors: ['#e8d8c0', '#ffffff'], into: 'folk' });

  // ---- people: Bramble Thistlewick drives; Old Tansy feeds the hens; Pip fishes; Wren goes about patting everybody
  const folk = [];
  const heads = [], headCol = [], torsos = [], torsoCol = [], arms = [], armCol = [], hats = [], hatCol = [];
  function dress(w, parent, by, { skin, shirt, hat, big = 1 }) { // the upper half, on hips at height by
    w.body = node(parent, 0, by, 0); torsos.push(w.body); torsoCol.push(shirt);
    w.head = node(w.body, 0, 0.7, 0.02, 0, big); heads.push(w.head); headCol.push(skin);
    w.hat = node(w.head, 0, 0.36, 0); hats.push(w.hat); hatCol.push(hat);
    w.arms = [-1, 1].map((sd) => { const o = node(w.body, sd * 0.27, 0.6, 0); o.userData.sd = sd; arms.push(o); armCol.push(skin); return o; });
    addEyes(w.head, 0.1, 0.21, 0.2, 0.045, w, 0.95);
    w.wave = w.cheer = w.scatter = 0;
  }
  function person(kind, x, z, ry, s, look) {
    const w = walker({ kind, S: 0.8, run: 2.6, rad: 0.5, tr: 5 }, x, z, ry, s);
    for (const sd of [-1, 1]) addLeg(w, sd * 0.13, 0.84, 0, 0.42, 0.42, 0.11, look.legs, { off: sd > 0 ? 0.5 : 0, pad: look.boots });
    dress(w, w.tilt, 0.84, look); folk.push(w);
    return w;
  }
  const tansy = person('gran', -8.2, -3.2, -1, 1.02, { skin: '#c98a62', shirt: '#b07fd8', hat: '#ffe08a', legs: '#6f5a94', boots: '#5a8a5a' });
  const pip = person('kid', -9.7, 10.5, Math.PI + 0.25, 0.74, { skin: '#f2c09a', shirt: '#ff9a4a', hat: '#6fc4e8', legs: '#4f76b0', boots: '#e8c83c', big: 1.3 });
  const wren = person('kid', -1.6, 1.6, -1, 0.78, { skin: '#8a5a40', shirt: '#ffd84a', hat: '#ff7f8f', legs: '#5a9a8a', boots: '#e85a5a', big: 1.3 });
  const farmer = { kind: 'farmer', sleep: 0, wake: 0 }, scare = { kind: 'scare', sleep: 0, wake: 0, freeze: 0, groove: 0, legs2: [] };
  const TR = node(rig, 0, 0, 0), trTilt = node(TR); // the tractor carries her
  dress(farmer, trTilt, 1.42, { skin: '#e0a07a', shirt: '#ff6f61', hat: '#ffe6a0' }); farmer.body.position.z = -0.62;
  const scRoot = node(rig, CROW.x, 0.95, CROW.z, 0.35, 1.12);
  dress(scare, scRoot, 0.0, { skin: '#e8c890', shirt: '#5aa0d0', hat: '#c08a4a', big: 1.12 });
  for (const sd of [-1, 1]) { const o = node(scRoot, sd * 0.13, 0.02, 0); o.userData.s = [0.11, 0.62, 0.11]; limbs.push(o); limbCol.push('#b0703c'); scare.legs2.push(o); }
  batch([loft([[0, 0, 0.23, 0.17], [0.3, 0, 0.22, 0.16], [0.6, 0, 0.27, 0.15], [0.7, 0, 0.12, 0.1]], 8, (i, j, u) => (i === 0 ? '#c8c8d8' : '#ffffff')).rotateX(-Math.PI / 2), slab('#c0c0d0', 0.28, 0.3, 0.04, 0, 0.36, 0.16), ...both((x) => slab('#b4b4c8', 0.05, 0.3, 0.36, x * 0.15, 0.56, 0.0))], torsos, { colors: torsoCol , into: 'folk' });
  batch([bit('#ffffff', 0.22, 0.24, 0.22, 0, 0.18, 0), gem('#ffc0a8', 0.045, 0.05, 0.06, 0, 0.15, 0.22), raw([-0.08, 0.09, 0.2, 0.08, 0.09, 0.2, 0, 0.04, 0.2], () => C('#b04a4a')), bit('#6a4436', 0.235, 0.17, 0.2, 0, 0.26, -0.07), rod('#ffffff', 0.07, 0.07, [0, -0.05, 0], [0, 0.05, 0], 5)], heads, { colors: headCol , into: 'folk' });
  batch([rod('#ffffff', 0.42, 0.4, [0, -0.02, 0], [0, 0.03, 0], 10, false), rod('#ffffff', 0.235, 0.18, [0, 0.02, 0], [0, 0.2, 0], 8, false), rod('#8a5a5a', 0.245, 0.235, [0, 0.03, 0], [0, 0.09, 0], 8)], hats, { colors: hatCol , into: 'folk' });
  batch([rod('#ffffff', 0.075, 0.055, [0, 0.03, 0], [0, -0.5, 0], 5), bit('#ffffff', 0.075, 0.085, 0.075, 0, -0.55, 0)], arms, { colors: armCol , into: 'folk' });

  // ---- parts shared by everybody
  batch(raw((() => { const pos = [], n = 6; for (let j = 0; j < n; j++) { const at = (i, q) => { const a = ((q + 0.5) / n) * TAU, r = [1, 0.95][i]; return [Math.cos(a) * r, Math.sin(a) * r, [-0.1, 1.02][i]]; }, a = at(0, j), b = at(0, j + 1), c = at(1, j), d = at(1, j + 1); pos.push(...a, ...b, ...c, ...b, ...d, ...c, ...c, ...d, 0, 0, 1.3); } return pos; })(), () => C('#ffffff')), segs, { colors: segCol, into: 'legs' });
  batch([prep(new THREE.CylinderGeometry(1, 0.78, 1.04, 5, 1, true), C('#ffffff')).translate(0, -0.5, 0)], limbs, { colors: limbCol , into: 'legs' });
  batch([prep(new THREE.CylinderGeometry(1, 0.85, 0.78, 5, 1, true), C('#ffffff')).translate(0, -0.38, 0), prep(new THREE.CylinderGeometry(1.05, 1.3, 0.24, 5, 1, true), C('#8a7c80')).translate(0, -0.88, 0.15)], pads, { colors: padCol , into: 'legs' });
  batch([rod('#ffffff', 0.025, 0.02, [0, 0.05, 0], [0, -0.96, 0], 4), ...[-0.5, 0, 0.5].map((a) => rod('#ffffff', 0.02, 0.012, [0, -0.96, 0], [Math.sin(a) * 0.15, -0.99, Math.cos(a) * 0.15], 3))], shins, { colors: shinCol , into: 'legs' });
  batch([raw([0, 0.02, 0.18, 0.05, -0.12, 0.05, 0, 0.04, -0.3, 0, 0.02, 0.18, 0.12, 0, 0.0, 0.05, -0.12, 0.05, 0.05, -0.12, 0.05, 0.12, 0, 0.0, 0, 0.04, -0.3, 0, 0.02, 0.18, 0, 0.04, -0.3, 0.12, 0, 0], () => C('#ffffff')).scale(1.4, 1.2, 1.1)], wings, { colors: wingCol , into: 'folk' });
  batch([cull(bit('#fffaf2', 1, 1, 1, 0, 0, 0), (x) => x < -0.3), gem('#23181c', 0.42, 0.72, 0.66, 0.66, 0, 0.12), raw([1.06, 0.12, 0.3, 1.0, 0.5, 0.42, 0.98, 0.42, 0.08], () => C('#ffffff'))], eyes, { cast: false, mat: eyeMat , into: 'eyes' });

  // ---- the tractor: teal and cream, coral hubs, a hood like a loaf. And its three tools.
  const extra = (geoms, on = node(rig)) => part(geoms, on);
  const TEAL = '#2f9f9c', CREAMY = '#fff1d6';
  extra([loft([[-0.1, 1.25, 0.46, 0.34], [0.5, 1.28, 0.48, 0.42], [1.3, 1.24, 0.44, 0.4], [1.75, 1.18, 0.34, 0.32]], 10, (i, j, u) => (u > 0.8 ? CREAMY : TEAL)), slab('#5a5560', 0.5, 0.4, 2.9, 0, 0.85, 0.35), slab(TEAL, 1.0, 0.5, 0.9, 0, 1.12, -0.6), slab('#8a5a3c', 0.6, 0.12, 0.5, 0, 1.4, -0.68), slab('#8a5a3c', 0.6, 0.5, 0.1, 0, 1.7, -0.95),
    ...both((x) => [raw((() => { const pos = []; for (let i = 0; i < 5; i++) { const a = 0.25 + i * 0.55, b = a + 0.55, R = 1.18, p = (q, xx) => [xx, 1.0 + Math.sin(q) * R, -0.7 + Math.cos(q) * R]; quadTri(pos, p(a, x * 0.5), p(b, x * 0.5), p(b, x * 1.12), p(a, x * 1.12)); } return pos; })(), () => C(CREAMY)), bit('#fff6b8', 0.12, 0.12, 0.07, x * 0.24, 1.32, 1.98), rod(CREAMY, 0.05, 0.05, [x * 0.5, 1.4, -1.0], [x * 0.5, 3.05, -1.0], 4), rod(CREAMY, 0.05, 0.05, [x * 0.5, 1.4, 0.0], [x * 0.5, 3.05, 0.0], 4)]),
    slab(CREAMY, 1.35, 0.12, 1.5, 0, 3.08, -0.5), slab('#ff7f6a', 1.45, 0.08, 1.6, 0, 3.0, -0.5), rod('#5a5560', 0.07, 0.07, [0.22, 1.5, 1.0], [0.22, 2.4, 1.0], 5), rod('#ff7f6a', 0.1, 0.1, [0.22, 2.3, 1.0], [0.22, 2.5, 1.0], 6), rod('#3a3440', 0.03, 0.03, [0, 1.5, -0.02], [0, 1.78, -0.2], 4), prep(new THREE.TorusGeometry(0.2, 0.035, 4, 9), C('#3a3440')).rotateX(-0.9).translate(0, 1.8, -0.22)], trTilt);
  const wheels = [[-0.82, 1.0, -0.7, 1.0, 0.42], [0.82, 1.0, -0.7, 1.0, 0.42], [-0.62, 0.52, 1.3, 0.52, 0.28], [0.62, 0.52, 1.3, 0.52, 0.28]].map(([x, y, z, r, w], i) => { const hub = node(i < 2 ? trTilt : trTilt, x, y, z), o = node(hub); o.userData = { s: [w, r, r], r, hub }; return o; });
  const TOOL = node(rig, 0, 0, 0), toolWheels = [-1, 1].map((s) => { const o = node(TOOL, s * 0.85, 0.36, -0.35); o.userData = { s: [0.16, 0.36, 0.36], r: 0.36 }; return o; });
  batch((() => { const g = [prep(new THREE.CylinderGeometry(1, 1, 1, 12, 1, true), C('#3f3a44')).rotateZ(Math.PI / 2)]; for (const s of [-1, 1]) { const f = new THREE.RingGeometry(0.58, 1, 12); g.push(prep(f, C('#4d4752')).rotateY(Math.PI / 2).translate(s * 0.5, 0, 0), prep(new THREE.CircleGeometry(0.58, 7), C('#ff7f6a')).rotateY(Math.PI / 2).translate(s * 0.46, 0, 0), gem(CREAMY, 0.12, 0.2, 0.2, s * 0.48, 0, 0)); } for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; const q = (b, x) => [x, Math.sin(b) * 1.035, Math.cos(b) * 1.035], P = []; quadTri(P, q(a, -0.51), q(a, 0.51), q(a + 0.3, 0.51), q(a + 0.3, -0.51)); g.push(raw(P, () => C('#26222a'))); } return g; })(), [...wheels, ...toolWheels], { into: 'odd' });
  const bar = [rod('#8a5a3c', 0.06, 0.06, [0, 0.62, 0.0], [0, 0.72, 1.25], 4)];
  const tools = [
    extra([...bar.map((g) => g.clone()), slab('#ff7f6a', 1.9, 0.14, 0.16, 0, 0.62, 0), ...[-0.75, -0.25, 0.25, 0.75].flatMap((x) => [rod('#5a5560', 0.05, 0.05, [x, 0.6, 0], [x, 0.2, -0.12], 4), raw([x, 0.34, -0.06, x - 0.05, -0.05, 0.12, x + 0.24, 0.12, -0.34], () => C('#c8d2dc')), raw([x, 0.34, -0.06, x + 0.24, 0.12, -0.34, x + 0.18, 0.42, -0.3], () => C('#a8b4c0'))])]),
    extra([...bar.map((g) => g.clone()), loft([[-0.95, 0.85, 0.16, 0.12], [-0.93, 0.95, 0.34, 0.26], [0.93, 0.95, 0.34, 0.26], [0.95, 0.85, 0.16, 0.12]], 4, '#ffd04a').rotateY(Math.PI / 2), slab(TEAL, 1.7, 0.08, 0.5, 0, 1.18, 0), ...[-0.75, -0.25, 0.25, 0.75].map((x) => rod('#5a5560', 0.045, 0.03, [x, 0.7, 0], [x, 0.1, -0.16], 4))]),
    extra([...bar.map((g) => g.clone()), slab('#ff7f6a', 1.8, 0.8, 1.1, 0, 0.95, -0.25), slab(CREAMY, 1.85, 0.14, 1.15, 0, 1.4, -0.25), slab('#5a5560', 1.0, 0.5, 0.2, 0, 0.8, -0.86), rod(TEAL, 0.12, 0.16, [0.6, 1.4, -0.3], [0.6, 2.1, -0.55], 6), ...[0, 1, 2, 3, 4, 5].map((i) => { const a = (i / 6) * TAU; return slab('#ffd04a', 1.8, 0.05, 0.12, 0, 0.45 + Math.sin(a) * 0.32, 0.48 + Math.cos(a) * 0.32); })]),
  ];
  // ---- the mill's cap and sails, the silo's lid
  const cap = extra([prep(new THREE.ConeGeometry(1.5, 1.5, 9, 1), C('#4f74b0')).translate(0, 0.75, 0), rod('#8a5532', 0.13, 0.11, [0, 0.45, 0.6], [0, 0.45, 1.75], 6), bit('#ffd04a', 0.12, 0.12, 0.12, 0, 1.55, 0)]);
  const sails = extra([bit('#ff7f6a', 0.24, 0.24, 0.2, 0, 0, 0.05), ...[0, 1, 2, 3].flatMap((i) => { const g = [rod('#8a5532', 0.075, 0.05, [0, 0, 0], [0, 3.9, 0], 4), slab(i % 2 ? '#ffffff' : '#fff1d6', 0.8, 2.9, 0.04, 0.44, 2.35, 0.0), slab('#ff7f6a', 0.8, 0.3, 0.05, 0.44, 3.62, 0.0), ...[1.0, 1.8, 2.6].map((y) => rod('#8a5532', 0.03, 0.03, [0, y, 0.05], [0.84, y, 0.05], 3))]; return g.map((o) => o.rotateZ(i * Math.PI / 2)); })]);
  const lid = extra([prep(new THREE.SphereGeometry(1.58, 12, 4, 0, TAU, 0, Math.PI / 2), C('#e9776a')), gem('#fff1d6', 0.2, 0.25, 0.2, 0, 1.65, 0)]);
  // ---- doors: barn left, barn right, house, pen gate. One leaf shape, stretched.
  const doors = [node(rig, BARN.x - 1.8, 0, FZ + 0.1), node(rig, BARN.x + 1.8, 0, FZ + 0.1), node(rig, HOUSE.x - 0.46, 0.25, HOUSE.z + HOUSE.d + 0.07), node(rig, PEN.x0, 0.12, PEN.g0)];
  [[1.8, 3.25, 1], [1.8, 3.25, 1], [0.92, 1.85, 1], [2.0, 0.95, 1]].forEach((s, i) => { doors[i].userData.s = s; });
  batch([...[0, 1, 2, 3, 4].map((i) => slab(i % 2 ? '#ffffff' : '#ececf0', 0.19, 0.96, 0.06, 0.1 + i * 0.2, 0.5, 0)), ...[0.08, 0.92].map((y) => slab('#ffffff', 1, 0.09, 0.12, 0.5, y, 0)), rod('#ffffff', 0.04, 0.04, [0.06, 0.1, 0.07], [0.94, 0.9, 0.07], 4), rod('#ffffff', 0.04, 0.04, [0.06, 0.1, -0.07], [0.94, 0.9, -0.07], 4)], doors, { colors: ['#fff0d2', '#fff0d2', '#ffc84a', '#fff4dc'] , into: 'still' });
  const doorA = { barn: 0, house: 0, gate: 1 };

  // ---- the field: ridged soil that remembers what was done to each cell, and 200 clumps of wheat
  const NC = FIELD.lanes * FIELD.cols, soil = new Uint8Array(NC), grow = new Float32Array(NC).fill(1), luck = Float32Array.from({ length: NC }, () => 0.8 + rand() * 0.45), SOIL = [C('#dcbc6c'), C('#6d4430'), C('#7f523a')];
  const fieldMesh = (() => {
    const pos = [], cw = (FIELD.x1 - FIELD.x0) / FIELD.cols;
    for (let l = 0; l < FIELD.lanes; l++) for (let c = 0; c < FIELD.cols; c++) for (let r = 0; r < 2; r++) { const x = FIELD.x0 + c * cw, z = FIELD.z0 + l * 2 + r; quadTri(pos, [x, 0.03, z], [x, 0.19, z + 0.5], [x + cw, 0.19, z + 0.5], [x + cw, 0.03, z]); quadTri(pos, [x, 0.19, z + 0.5], [x, 0.03, z + 1], [x + cw, 0.03, z + 1], [x + cw, 0.19, z + 0.5]); }
    const m = mesh(raw(pos, () => SOIL[0]), groundMat, false, true); group.add(m); return m;
  })();
  function paintSoil(cell) { const a = fieldMesh.geometry.attributes.color, o = cell * 24; for (let i = 0; i < 24; i += 3) { tint.copy(SOIL[soil[cell]]).multiplyScalar(0.9 + ((cell * 7 + i * 5) % 11) * 0.018 + (soil[cell] === 2 && i % 2 ? 0.12 : 0)); for (let k = 0; k < 3; k++) a.setXYZ(o + i + k, tint.r, tint.g, tint.b); } a.needsUpdate = true; }
  for (let i = 0; i < NC; i++) paintSoil(i);
  const CLUMPS = 220, clump = Array.from({ length: CLUMPS }, (_, i) => { const row = Math.floor(i / 22), k = i % 22, u = (k + 0.5) / 22, l = Math.floor(row / 2); return { x: lerp(FIELD.x0, FIELD.x1, u) + (rand() - 0.5) * 0.2, z: FIELD.z0 + row + 0.5 + (rand() - 0.5) * 0.2, cell: l * FIELD.cols + Math.floor(u * FIELD.cols), ry: rand() * 3, s: 0.85 + rand() * 0.35, was: -1 }; });
  const stalk = lean([0, 1, 2].flatMap((i) => { const a = i * 2.09, r = 0.15, x = Math.cos(a) * r, z = Math.sin(a) * r, l = 0.09; return [raw([x - 0.05, 0, z, x + 0.05, 0, z + 0.03, x + Math.cos(a) * l, 0.78, z + Math.sin(a) * l], () => C('#dcd890')), raw([0, 1].flatMap((k) => { const hx = x + Math.cos(a) * l * 1.2, hy = 0.86 + i * 0.07, hz = z + Math.sin(a) * l * 1.2, u = k ? 0.1 : 0, v = k ? 0 : 0.1; return [hx - u, hy, hz - v, hx, hy - 0.22, hz, hx + u, hy, hz + v, hx - u, hy, hz - v, hx + u, hy, hz + v, hx, hy + 0.22, hz]; }), () => C('#ffffff'))]; })), SB = stalk.attributes.position.array, SC = stalk.attributes.color.array, SN = SB.length;
  const wheat = (() => { const g = new THREE.BufferGeometry(); for (const k of ['position', 'color']) { const a = new THREE.BufferAttribute(new Float32Array(SN * CLUMPS), 3); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); } const m = mesh(g, wheatMat, true, false); m.frustumCulled = false; group.add(m); return m; })(), wheatP = wheat.geometry.attributes.position, wheatC = wheat.geometry.attributes.color;
  // bales left on the field, apples, vegetables, washing, eggs
  const field2 = Array.from({ length: 10 }, (_, i) => { const o = node(rig, FIELD.x0 + 1.6 + (i % 2 ? 7.2 : 1.6) + (i % 3) * 1.1, 0.42, FIELD.z0 + 1 + Math.floor(i / 2) * 2, 0.2 + i, TINY); o.userData.up = 0; return o; });
  batch([paint(prep(new THREE.CylinderGeometry(0.62, 0.62, 0.9, 9)).rotateZ(Math.PI / 2), (c) => jit(Math.abs(c.x) > 0.4 ? '#f4d67a' : '#e4b94e', 0.06)), ...[-0.2, 0.2].map((x) => prep(new THREE.CylinderGeometry(0.635, 0.635, 0.05, 9, 1, true), C('#fff1d6')).rotateZ(Math.PI / 2).translate(x, 0, 0))], field2, { into: 'still' });
  const crowns = TREES.map(([x, z, h, s], i) => { const o = node(rig, x + 0.1, heightAt(x, z) + h + 0.55 * s, z, i * 1.3); o.userData = { s: [s, s, s], shake: 0, i }; return o; });
  batch([fleece(1, 0.92, 1, 0, 0.1, 0, 5), bit('#e8f0d8', 0.62, 0.56, 0.62, 0.7, -0.24, 0.25), bit('#f4fae4', 0.6, 0.54, 0.6, -0.62, -0.2, -0.3)], crowns, { colors: TREES.map((t, i) => jit(t[4] ? ['#79c04c', '#8ccc52', '#6cb448'][i % 3] : ['#4f9c44', '#5caa48'][i % 2], 0.05)) , into: 'crown' });
  const apples = TREES.flatMap(([x, z, h, s, ok], i) => (ok ? Array.from({ length: 6 }, (_, k) => { const a = k * 1.05 + i, y = heightAt(x, z) + h + 0.55 * s, o = node(rig); o.userData = { x: x + Math.cos(a) * s * 0.98, y: y - 0.25 * s + (k % 3) * 0.32 * s, z: z + Math.sin(a) * s * 0.98, tree: i, t: -1, s: [1, 1, 1] }; o.position.set(o.userData.x, o.userData.y, o.userData.z); return o; }) : []));
  batch([gem('#ff4f4a', 0.17, 0.17, 0.17, 0, 0, 0)], apples, { into: 'still' });
  const greens = Array.from({ length: 21 }, (_, i) => { const r = Math.floor(i / 7), o = node(rig, VEG.x - 2.05 + (i % 7) * 0.68, 0.22, VEG.z - 0.95 + r * 0.95, i); o.userData = { r, y: 0.22, hop: -1 }; return o; });
  batch([bit('#8fd05a', 0.26, 0.2, 0.26, 0, 0.12, 0), ...[0, 1, 2, 3].map((i) => gem(i % 2 ? '#6cb848' : '#a4de6a', 0.2, 0.05, 0.15, Math.cos(i * 1.57) * 0.24, 0.12, Math.sin(i * 1.57) * 0.24))], greens.filter((o) => o.userData.r === 1), { into: 'still' });
  batch([rod('#ff8f3a', 0.02, 0.15, [0, -0.5, 0], [0, 0.08, 0], 6, false), ...[-0.4, 0, 0.4].map((a) => rod('#5fb04a', 0.03, 0.06, [0, 0.08, 0], [Math.sin(a) * 0.4, 0.5, a * 0.3], 3))], greens.filter((o) => o.userData.r !== 1), { into: 'still' });
  const WASH = ['#ff8f9a', '#ffffff', '#6fc4e8', '#ffd84a', '#ff8f9a'], washing = WASH.map((c, i) => { const o = node(rig, LINE.x0 + 0.55 + i * 0.82, 2.2 - (i === 1 || i === 2 ? 0.04 : 0), LINE.z); o.userData = { s: [0.62, [0.8, 1.0, 0.62, 0.9, 0.7][i], 1], there: i < 4 ? 1 : 0, k: i < 4 ? 1 : 0, home: o.position.clone() }; return o; });
  batch([(() => { const pos = []; for (let i = 0; i < 3; i++) quadTri(pos, [-0.5, -i / 3, Math.sin(i * 1.3) * 0.06], [0.5, -i / 3, Math.sin(i * 1.3) * 0.06], [0.5 - (i === 2 ? 0.06 : 0), -(i + 1) / 3, Math.sin((i + 1) * 1.3) * 0.06], [-0.5 + (i === 2 ? 0.06 : 0), -(i + 1) / 3, Math.sin((i + 1) * 1.3) * 0.06]); return raw(pos, (c) => C(c.y < -0.7 ? '#e8e0e8' : '#ffffff')); })()], washing, { colors: WASH , into: 'still' });
  const eggs = Array.from({ length: 4 }, () => { const o = node(rig, 0, -9, 0, 0, TINY); o.userData.t = -1; return o; });
  batch([bit('#fff4e0', 0.13, 0.17, 0.13, 0, 0, 0)], eggs, { into: 'still' });

  // ---- the pumpkin (radius 1), its rosette, the owl, a surprised mole
  const pumpkin = extra([(() => { const pos = [], n = 20, YS = [-0.72, -0.5, 0, 0.45, 0.66, 0.58], RS = [0.35, 0.8, 1, 0.8, 0.42, 0.12], at = (i, j) => { const a = (j / n) * TAU, k = RS[i] * (j % 2 ? 0.88 : 1.02); return [Math.cos(a) * k, YS[i], Math.sin(a) * k]; }; for (let i = 0; i < 5; i++) for (let j = 0; j < n; j++) quadTri(pos, at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)); return raw(pos, (c, f) => jit(Math.floor(f / 2) % 4 > 1 ? '#ff9a2e' : '#f5821f', 0.04)); })(), rod('#6a9a3c', 0.13, 0.08, [0, 0.55, 0], [0.12, 0.98, 0.05], 5, false), gem('#5fa844', 0.3, 0.05, 0.22, 0.3, 0.7, 0.1)]);
  pumpkin.position.set(PUMP.x, 0, PUMP.z);
  const rosette = extra([rod('#ff5a6e', 0.42, 0.42, [0, 0, 0], [0, 0, 0.06], 12, false), rod('#ffd84a', 0.27, 0.27, [0, 0, 0.06], [0, 0, 0.1], 10, false), ...both((x) => raw([x * 0.05, -0.3, 0, x * 0.3, -0.3, 0, x * 0.34, -1.0, 0.02, x * 0.05, -0.3, 0, x * 0.34, -1.0, 0.02, x * 0.1, -0.95, 0.02], () => C('#ff5a6e'))), rod('#ffffff', 0.05, 0.05, [0, -0.12, 0.1], [0, 0.14, 0.1], 4), rod('#ffffff', 0.05, 0.03, [0, 0.14, 0.1], [-0.08, 0.06, 0.1], 4)]); rosette.visible = false;
  const owl = extra([bit('#a88460', 0.3, 0.4, 0.27, 0, 0.36, 0), bit('#e8d4b0', 0.2, 0.28, 0.14, 0, 0.32, 0.16), ...both((x) => gem('#8a6848', 0.1, 0.3, 0.2, x * 0.28, 0.36, -0.02))]), owlHead = extra([bit('#a88460', 0.29, 0.25, 0.25, 0, 0, 0), ...both((x) => [rod('#fff0c8', 0.13, 0.13, [x * 0.12, 0.03, 0.2], [x * 0.12, 0.03, 0.25], 8, false), gem('#23181c', 0.06, 0.07, 0.03, x * 0.12, 0.03, 0.26), spike('#8a6848', 0.08, [x * 0.16, 0.18, 0], [x * 0.24, 0.38, 0.02], 4)]), spike('#ffb43c', 0.05, [0, -0.02, 0.24], [0, -0.13, 0.3], 4)]);
  const mole = extra([bit('#6a5868', 0.26, 0.34, 0.24, 0, 0.2, 0), spike('#ff9fa8', 0.1, [0, 0.3, 0.18], [0, 0.26, 0.42], 5), ...both((x) => [gem('#23181c', 0.035, 0.04, 0.03, x * 0.1, 0.38, 0.2), bit('#ffb8b0', 0.1, 0.07, 0.12, x * 0.26, 0.16, 0.18)]), rod('#ffd84a', 0.2, 0.12, [0, 0.5, 0], [0, 0.62, 0], 7, false)]); mole.visible = false;
  gather({ odd: propMat, eyes: eyeMat });
  const beams = glows([[[0.0, 0.12, 5.2], [1.9, 0, 0], [0, 0, -3.4], '#fff0b0', 0.55], [[0, 1.3, 2.05], [0.7, 0, 0], [0, 0.6, 0], '#fff0b0', 0.8]], beamMat);
  const pool = (geom, mat, n) => { const m = new THREE.InstancedMesh(geom, mat, n); m.frustumCulled = false; m.instanceMatrix.array.fill(0); m.visible = false; group.add(m); return m; };
  const ZN = 8, zeds = pool(mergeGeometries([prep(new THREE.PlaneGeometry(0.7, 0.16)).translate(0, 0.32, 0), prep(new THREE.PlaneGeometry(0.7, 0.16)).translate(0, -0.32, 0), prep(new THREE.PlaneGeometry(0.84, 0.16)).rotateZ(0.75)]), zMat, ZN);
  const MET = 8, meteors = pool(new THREE.ConeGeometry(0.55, 20, 4, 1).rotateX(Math.PI / 2), streakMat, MET), metS = Array.from({ length: MET }, () => ({ t: 9, wait: 0, p: V(), d: V(), q: new THREE.Quaternion() }));
  const bow = (() => { // the rainbow after a shower
    const pos = [], cols = []; ['#ff3a3a', '#ff9a2a', '#ffe83a', '#4fe05a', '#3fa0ff', '#a05aff'].forEach((c, b) => { for (let i = 0; i < 22; i++) { const p = (k, r) => { const a = (k / 22) * Math.PI; return [Math.cos(a) * r, Math.sin(a) * r, 0]; }, r1 = 11.5 - b * 0.42, r0 = r1 - 0.42; quadTri(pos, p(i, r1), p(i + 1, r1), p(i + 1, r0), p(i, r0)); cols.push(C(c), C(c)); } });
    const m = new THREE.Mesh(raw(pos, (c, i) => cols[i]), bowMat); m.position.set(10, -0.5, -7.4); m.visible = false; m.renderOrder = 3; group.add(m); return m;
  })();
  const FLIES = 46, flyPos = new Float32Array(FLIES * 3), flySeed = Array.from({ length: FLIES }, () => { const a = rand() * TAU, r = 3 + rand() * 15; return [Math.cos(a) * r, 0.6 + rand() * 1.8, Math.sin(a) * r + 2, rand() * 9]; });
  const flyMat = new THREE.PointsMaterial({ color: '#e4ff8a', size: 3.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  const flies = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(flyPos, 3)), flyMat); flies.frustumCulled = false; flies.visible = false; group.add(flies);
  const DAISY = 14, daisies = pool(mergeGeometries([rod('#5fa83c', 0.03, 0.03, [0, 0, 0], [0, 0.42, 0], 3), ...[0, 1, 2, 3, 4].map((i) => gem('#ffffff', 0.12, 0.03, 0.07, Math.cos(i * 1.257) * 0.14, 0.44, Math.sin(i * 1.257) * 0.14).rotateY(0)), gem('#ffd23c', 0.08, 0.06, 0.08, 0, 0.46, 0)]), instMat, DAISY), daisyAt = Array.from({ length: DAISY }, () => ({ x: 0, z: 0, s: 0 }));

  // ---------------------------------------------------------- effects
  // The kit works out where each particle is; they are drawn here as one mesh rather than one copy each.
  const offstage = new THREE.Group(), fx = makeParticles(offstage, 300), hot = makeParticles(offstage, 200), fxTint = C('#ffffff'), BITS = 420, OV = fx.mesh.geometry.attributes.position.array, ON = OV.length;
  const specks = (() => { const g = new THREE.BufferGeometry(); for (const k of ['position', 'color']) { const a = new THREE.BufferAttribute(new Float32Array(BITS * ON), 3); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); } const m = mesh(g, speckMat, false, false); m.frustumCulled = false; m.visible = false; group.add(m); return m; })();
  function drawSpecks() {
    const P = specks.geometry.attributes.position, K = specks.geometry.attributes.color, pa = P.array, ka = K.array; let n = 0;
    for (let q = 0; q < 2; q++) {
      const m = q ? hot.mesh : fx.mesh, M = m.instanceMatrix.array, L = m.instanceColor.array, tr = q ? 1 : fxTint.r, tg = q ? 1 : fxTint.g, tb = q ? 1 : fxTint.b;
      for (let i = 0; i < m.count && n < BITS; i++, n++) { const a = i * 16, c = i * 3, z = M[a], o = n * ON, cr = L[c] * tr, cg = L[c + 1] * tg, cb = L[c + 2] * tb; for (let k = 0; k < ON; k += 3) { pa[o + k] = OV[k] * z + M[a + 12]; pa[o + k + 1] = OV[k + 1] * z + M[a + 13]; pa[o + k + 2] = OV[k + 2] * z + M[a + 14]; ka[o + k] = cr; ka[o + k + 1] = cg; ka[o + k + 2] = cb; } }
    }
    specks.visible = n > 0; if (!n) return;
    specks.geometry.setDrawRange(0, n * ON / 3); touched(P, 0, n * ON); touched(K, 0, n * ON);
  }
  const sched = makeScheduler(), idle = makeScheduler(); // idle: things that happen by themselves, which must not hold the camera still
  const DUST = ['#d8b27a', '#c49a62', '#ead0a0'], WET = ['#ffffff', '#d2f0fa', '#8fd2ea'], GREEN = ['#8cc850', '#5fae48', '#c8dc6a'], MUDDY = ['#6b4330', '#7f523a', '#54321f'], GOLD = [C('#ffe06a').multiplyScalar(1.3), C('#ffffff').multiplyScalar(1.3), C('#ffb03a').multiplyScalar(1.3)], PARTY = ['#ff6f91', '#ffd84a', '#6fc4e8', '#8fdc6a', '#ffffff', '#c98bff'].map((c) => C(c).multiplyScalar(1.2)), LOVE = ['#ff6f91', '#ff9ab0'].map((c) => C(c).multiplyScalar(1.2)), CHAFF = ['#f0d27a', '#e4b94e', '#fff0b8'];
  const dust = (x, z, n = 8, big = 1) => fx.emit(n, x, heightAt(x, z) + 0.12, z, { color: DUST, speed: 1.1 * big, up: 1.5 * big, size: 0.11 * big, life: 0.8, g: 2.2, drag: 1.2, jitter: 0.4 });
  const spray = (x, z, n = 14, up = 4, wide = 1.6, color = WET, y = WATER_Y + 0.1) => fx.emit(n, x, y, z, { color, speed: wide, up, size: 0.1, life: 0.9, g: 9, jitter: 0.3 });
  const notes = (o, n = 2) => { o.getWorldPosition(wp); hot.emit(n, wp.x, wp.y + 0.6, wp.z, { color: PARTY, speed: 0.4, up: 1.7, size: 0.1, life: 1.1, g: -0.3 }); };
  const bump = (k, a, b) => smoothstep(0, a, k) * (1 - smoothstep(b, 1, k)); // 0 -> 1 -> 0
  const turn = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const ease = (a, b, dt, k) => a + (b - a) * Math.min(1, dt * k);
  const clampU = (x) => (x > 1 ? 1 : x < -1 ? -1 : x);
  let isNight = false, sleepy = 0, lamp = 0, gust = 0, ripple = 0, party = 0, clockT = 0, pumpR = 0.5;
  const wakeUp = (w, k = 1) => { w.wake = Math.max(w.wake, k); };

  // ---------------------------------------------------------- getting about
  const RECTS = { barn: [-11.7, -3.3, -14, -6.6], house: [6.7, 13.3, -14.2, -8.1], coop: [-14.7, -11.9, -6.5, -4.3], pen: [10.8, 16.8, 8.8, 14.4], paddock: [-2.6, 5.6, -15.8, -8.2], field: [3.3, 17.2, -5.6, 4.7], wall: [1.8, 20, 5.5, 6.3], veg: [-9.3, -3.9, 12.8, 16], stack: [-3.2, 1.0, -7.3, -5.0], sty: [-18.4, -11.7, -2.5, 3.6] };
  const RL = Object.entries(RECTS), ROUND = [[SILO.x, SILO.z, 1.9], [MILL.x, MILL.z, 2.4], [CROW.x, CROW.z, 0.6], [-10.3, 2.1, 0.4], [-0.7, 1.9, 0.4]];
  function avoid(p, r, free) { // keep out of buildings and beds
    for (let i = 0; i < RL.length; i++) {
      const [n, q] = RL[i]; if (n === free) continue;
      const l = p.x - (q[0] - r), rr = q[1] + r - p.x, u = p.z - (q[2] - r), d = q[3] + r - p.z;
      if (l <= 0 || rr <= 0 || u <= 0 || d <= 0) continue;
      const m = Math.min(l, rr, u, d); if (m === l) p.x -= l; else if (m === rr) p.x += rr; else if (m === u) p.z -= u; else p.z += d;
    }
    for (let i = 0; i <= ROUND.length; i++) { const a = i < ROUND.length ? ROUND[i] : null, x = a ? a[0] : PUMP.x, z = a ? a[1] : PUMP.z, R = (a ? a[2] : Math.max(1.5, pumpR)) + r, dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz) || 1; if (d < R) { p.x = x + (dx / d) * R; p.z = z + (dz / d) * R; } }
    if (free !== 'pond') { const q = pond(p.x, p.z); if (q < 1.15) { const k = 1.15 / Math.max(q, 0.2); p.x = POND.x + (p.x - POND.x) * k; p.z = POND.z + (p.z - POND.z) * k; } }
  }
  // Walk towards a point the way an animal does: turn, then go where the nose points. Returns how far is left.
  function steer(w, x, z, want, dt, slow = 0.8) {
    const p = w.root.position, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz), dr = turn(w.root.rotation.y, Math.atan2(dx, dz));
    w.sp = ease(w.sp, want * clamp01(d / slow) * clamp01(1.35 - Math.abs(dr) * 0.9), dt, 5);
    if (d > 0.12) w.root.rotation.y += clampU(dr * 3 / w.tr) * w.tr * dt;
    p.x += Math.sin(w.root.rotation.y) * w.sp * dt; p.z += Math.cos(w.root.rotation.y) * w.sp * dt;
    return d;
  }
  const face = (w, x, z, dt, k = 5) => { w.root.rotation.y += turn(w.root.rotation.y, Math.atan2(x - w.root.position.x, z - w.root.position.z)) * Math.min(1, dt * k); };
  const rest = (w, dt) => { w.sp = ease(w.sp, 0, dt, 6); };
  function roam(w, dt, [x0, x1, z0, z1], speed, eat = 1) { // stroll, stop, graze, stroll
    if (w.wait > 0) { w.wait -= dt; rest(w, dt); w.wantGraze = eat && w.wait > 0.7 ? 1 : 0; if (w.wait <= 0) { w.tx = lerp(x0, x1, Math.random()); w.tz = lerp(z0, z1, Math.random()); w.tries = 0; } return; }
    w.wantGraze = 0; w.tries += dt;
    if (steer(w, w.tx ?? w.root.position.x, w.tz ?? w.root.position.z, speed, dt) < 0.5 || w.tries > 9) w.wait = 2.5 + Math.random() * 6;
  }
  // Errands: go(x,z,speed), hop(x,y,z,height), stay(secs,each), act(fn)
  const go = (x, z, v = 2) => ({ k: 'go', x, z, v, t: 0 }), hop = (x, y, z, h = 0.7, secs = 0.5, flip = 0) => ({ k: 'hop', x, y, z, h, secs, flip, t: 0 }), stay = (secs, each) => ({ k: 'stay', secs, each, t: 0 }), act = (fn) => ({ k: 'act', fn });
  function errand(w, dt) {
    const e = w.todo[0]; if (!e) return false;
    const p = w.root.position;
    if (e.k === 'act') { w.todo.shift(); e.fn(); return true; }
    e.t += dt;
    if (e.k === 'go') { if (steer(w, e.x, e.z, e.v, dt, w.todo[1] && w.todo[1].k === 'go' ? 0.2 : 0.7) < 0.42 || e.t > 14) w.todo.shift(); return true; }
    if (e.k === 'stay') { rest(w, dt); if (e.each) e.each(Math.min(1, e.t / e.secs), dt); if (e.t >= e.secs) w.todo.shift(); return true; }
    if (!e.from) { e.from = [p.x, w.gy === null ? heightAt(p.x, p.z) : w.gy, p.z]; e.ry = Math.atan2(e.x - p.x, e.z - p.z); w.sp = 0; }
    const k = clamp01(e.t / e.secs - 0.25) / 0.75; // crouch first
    w.crouch = bump(clamp01(e.t / e.secs / 0.3), 0.6, 0.7);
    w.root.rotation.y += turn(w.root.rotation.y, e.ry) * Math.min(1, dt * 12);
    p.x = lerp(e.from[0], e.x, k); p.z = lerp(e.from[2], e.z, k);
    w.gy = lerp(e.from[1], e.y, k) + Math.sin(k * Math.PI) * e.h; w.flip = e.flip * TAU * smoothstep(0, 1, k); w.legK = Math.sin(k * Math.PI);
    if (e.t >= e.secs) { w.todo.shift(); w.crouch = w.flip = w.legK = 0; w.gy = e.y > 0.05 ? e.y : null; w.px = p.x; w.pz = p.z; dust(p.x, p.z, 2, 0.6); }
    return true;
  }
  const crowd = () => { // nobody stands in anybody else
    for (let i = 0; i < walkers.length; i++) { const a = walkers[i]; if (a.fixed || a.out < 0.5 || a.gy !== null) continue; for (let j = i + 1; j < walkers.length; j++) { const b = walkers[j]; if (b.fixed || b.out < 0.5 || b.gy !== null) continue; const dx = b.root.position.x - a.root.position.x, dz = b.root.position.z - a.root.position.z, R = (a.rad + b.rad) * 0.92, d2 = dx * dx + dz * dz; if (d2 > R * R || d2 < 1e-6) continue; const d = Math.sqrt(d2), k = ((R - d) / d) * 0.3, wa = b.rad / (a.rad + b.rad); a.root.position.x -= dx * k * wa; a.root.position.z -= dz * k * wa; b.root.position.x += dx * k * (1 - wa); b.root.position.z += dz * k * (1 - wa); } }
  };

  // ---------------------------------------------------------- legs and poses
  function reach(l, fz, fy) { // bend hip and knee so that the end of the leg is at (fz, fy) from the hip
    let d = Math.hypot(fz, fy); const most = l.L1 + l.L2 - 0.004, least = 0.14;
    if (d > most) d = most; if (d < least) d = least;
    const a = Math.acos(clampU((l.L1 * l.L1 + d * d - l.L2 * l.L2) / (2 * l.L1 * d))), k = Math.PI - Math.acos(clampU((l.L1 * l.L1 + l.L2 * l.L2 - d * d) / (2 * l.L1 * l.L2))), to = Math.atan2(fz, -fy);
    l.a.rotation.x = -(to + a * l.knee); l.b.rotation.x = k * l.knee;
  }
  function stride(w, dt) { // how far it went, in its own size, along its nose
    const r = w.root, dx = r.position.x - w.px, dz = r.position.z - w.pz, ry = r.rotation.y, moved = Math.min(Math.max((dx * Math.sin(ry) + dz * Math.cos(ry)) / w.s, -0.4), 0.4);
    w.px = r.position.x; w.pz = r.position.z;
    if (dt > 0) w.v += (moved / dt - w.v) * Math.min(1, dt * 12);
    const sp = Math.abs(w.v), S1 = w.S * clamp01(sp / 0.2) * (0.5 + 0.5 * clamp01(sp / w.run));
    if (S1 > 0.02) w.phase += (moved * w.duty) / S1;
    return S1;
  }
  function stepLegs(w, dt) {
    const S1 = stride(w, dt), sp = Math.abs(w.v), air = clamp01(sp / 0.2) * (0.16 + 0.24 * clamp01(sp / w.run)), rear = w.rear * 0.95, tuck = Math.max(w.legK || 0, w.hop > 0.1 ? 0.7 : 0);
    for (let i = 0; i < w.legs.length; i++) {
      const l = w.legs[i]; let p = (w.phase + l.off) % 1; if (p < 0) p += 1;
      let fz, up = 0;
      if (p < w.duty) fz = S1 * (0.5 - p / w.duty); else { const q = (p - w.duty) / (1 - w.duty); fz = S1 * (q * q * (3 - 2 * q) - 0.5); up = Math.sin(q * Math.PI) * air * (l.L1 + l.L2) * 0.5; }
      l.a.position.y = l.y + w.lift;
      const fy = -(l.y + w.lift) + up + tuck * (l.L1 + l.L2) * 0.32;
      if (w.kick && w.legs.length === 2) fz += w.kick * (i ? 1 : -1) * 0.4;
      if (rear > 0.01 && w.legs.length === 4) { if (l.z < 0) { l.a.rotation.x = rear * 0.95 - 0.1; l.b.rotation.x = 0.12; } else { const e = w.rear, d = Math.sin(clockT * 7 + i * 2) * 0.35; reach(l, lerp(fz, 0.35 + d * 0.5, e), lerp(fy, -(l.L1 + l.L2) * 0.7, e)); } } else reach(l, fz + tuck * (l.z > 0 ? 0.2 : -0.2), fy);
    }
  }
  function tip(w, a, cy, cz) { const c = Math.cos(a), s = Math.sin(a); w.tilt.rotation.x = a; w.tilt.position.y = cy - (cy * c - cz * s); w.tilt.position.z = cz - (cz * c + cy * s); } // turn the whole animal about a point of its own
  function poseQuad(w, t, dt) {
    const q = w.q, z = w.sleep, m = clamp01(Math.abs(w.v) / 0.9), p = w.root.position, i = w.i || 0;
    w.graze = ease(w.graze, (w.wantGraze || 0) * (1 - z) * (1 - w.dance), dt, 2.2); w.bop = Math.max(0, (w.bop || 0) - dt * 3.2);
    const B = Math.sin((w.bop || 0) * Math.PI), run = clamp01(w.v / w.run);
    w.lift = -z * q.down - (w.crouch || 0) * q.hip * 0.35 + Math.abs(Math.sin(w.phase * TAU)) * (0.03 + 0.09 * run) * m - w.graze * 0.05 + B * 0.05;
    p.y = (w.gy === null ? heightAt(p.x, p.z) : w.gy) + w.hop + B * 0.14;
    w.body.position.y = q.by + w.lift;
    w.body.rotation.set(w.graze * 0.05 + (w.crouch || 0) * 0.1 + Math.sin(w.phase * TAU) * 0.06 * run, 0, Math.sin(w.phase * TAU) * 0.035 * m + (w.roll || 0));
    if (w.rear > 0.001) tip(w, -w.rear * 0.95, q.hip, q.hz[0]); else tip(w, w.flip, q.c, 0);
    const look = (Math.sin(Math.sin(t * 0.5 + i * 2.3) * 2.4) * 0.35 * (1 - z) * (1 - w.graze) + w.look), chew = Math.sin(t * 5 + i) * 0.05 * w.graze, br = Math.sin(t * 1.4 + i) * 0.02;
    if (w.neck) { w.neck.rotation.set(0.12 + w.graze * 1.38 + z * 0.55 + w.rear * 0.4 + run * 0.35 + Math.sin(w.phase * TAU) * 0.07 * m + br + w.nodK * 0.5, look * 0.5, 0); w.head.rotation.set(0.3 - w.graze * 0.5 + z * 0.25 + chew - w.nodK * 0.6, look * 0.6, 0); } else w.head.rotation.set(-0.04 + w.graze * q.eat + chew + z * 0.42 + w.rear * 0.55 + br + Math.sin(w.phase * TAU * 2) * 0.05 * m - B * 0.35 + w.nodK, look, (w.tiltK || 0) + B * 0.1);
    for (let k = 0; k < w.tail.length; k++) { const n = w.tail[k], wag = w.wag || 0; n.rotation.y = (k ? 0 : Math.PI) + Math.sin(t * (2 + wag * 13) - k * 0.7 + i) * (0.14 + wag * 0.35); n.rotation.x = q.tail[7] < 0 ? q.tail[7] * (k ? 0.5 : 1) * (1 - run * 0.5) * (1 - z * 0.9) : (k ? 0.12 : q.tail[7]) * (1 - run * 0.55); }
    stepLegs(w, dt);
  }
  const ARM = (w, sd, x, z) => { const a = w.arms[sd < 0 ? 0 : 1]; a.rotation.set(x, 0, z * sd); };
  function posePerson(w, t, dt) {
    const m = clamp01(Math.abs(w.v) / 1.2), p = w.root.position, sw = Math.sin(w.phase * TAU) * 0.65 * m, up = w.cheer, D = w.dance, b = clockT * Math.PI * 2;
    w.lift = -Math.abs(Math.sin(w.phase * TAU)) * 0.03 * m - 0.02 - (w.crouch || 0) * 0.2; w.kick = D * Math.sin(b) * 0.9;
    p.y = (w.gy === null ? heightAt(p.x, p.z) : w.gy) + w.hop; w.root.scale.setScalar(Math.max(TINY, w.s * w.out));
    tip(w, w.flip, 0.95, 0);
    w.body.position.y = 0.84 + w.lift; w.body.rotation.set(m * 0.06 + w.scatter * 0.12, Math.sin(w.phase * TAU) * 0.1 * m + D * Math.sin(b * 0.5) * 0.3, D * Math.sin(b * 0.5) * 0.12);
    ARM(w, -1, lerp(sw, -2.7, up) - D * (0.9 + 0.5 * Math.sin(b)), 0.12 + up * 0.25 + D * 0.5 + Math.sin(t * 9) * 0.25 * up);
    ARM(w, 1, lerp(lerp(-sw, -2.7, Math.max(up, w.wave)), -1.0 + Math.sin(t * 6) * 0.5, w.scatter) - D * (0.9 - 0.5 * Math.sin(b)), 0.12 + up * 0.25 + D * 0.5 + Math.sin(t * 10) * 0.35 * Math.max(up, w.wave));
    w.head.rotation.set(w.scatter * 0.25 - up * 0.2 + Math.sin(t * 1.3 + w.phase) * 0.04, Math.sin(Math.sin(t * 0.6 + w.s * 40) * 2) * 0.35 * (1 - D) + w.look, D * Math.sin(b * 0.5) * 0.2);
    w.hat.position.y = 0.36 + (w.hatUp || 0);
    stepLegs(w, dt);
  }
  function poseBird(w, t, dt) {
    const p = w.root.position, S1 = stride(w, dt), m = clamp01(Math.abs(w.v) / 0.4); w.bop = Math.max(0, (w.bop || 0) - dt * 3.4);
    const B = Math.sin(w.bop * Math.PI), z = w.sleep;
    p.y = (w.gy === null ? heightAt(p.x, p.z) : w.gy) + w.hop + B * 0.16; w.root.scale.setScalar(Math.max(TINY, w.s * w.out)); w.tilt.position.y = -z * 0.22;
    w.body.rotation.set(w.peck * 0.95 - w.cluck * 0.35 + Math.abs(Math.sin(w.phase * TAU)) * 0.12 * m + z * 0.12, Math.sin(Math.sin(t * 1.7 + w.phase * 0.1 + w.s * 30) * 3) * 0.3 * (1 - m) * (1 - z), Math.sin(w.phase * TAU) * 0.1 * m);
    if (w.wings) for (const o of w.wings) o.rotation.z = o.scale.x * ((Math.abs(Math.sin(t * 24)) * 1.4 + 0.1) * w.flap + B * 0.8);
    if (w.pins) for (let i = 0; i < 2; i++) w.pins[i].rotation.x = Math.sin(w.phase * TAU + i * Math.PI) * 0.6 * m - z * 1.2;
  }

  // ---------------------------------------------------------- the flock and the dog
  const FL = { mode: 'graze', t: 0, G: [PEN.x0, (PEN.g0 + PEN.g1) / 2], cx: 6, cz: 11, far: 0, u: 0, n: 0 };
  const inPen = (p, m = 0) => p.x > PEN.x0 + m && p.x < PEN.x1 - m && p.z > PEN.z0 + m && p.z < PEN.z1 - m;
  const WALLS = [[PEN.x0, PEN.z0, PEN.x1, PEN.z0], [PEN.x1, PEN.z0, PEN.x1, PEN.z1], [PEN.x0, PEN.z1, PEN.x1, PEN.z1], [PEN.x0, PEN.z0, PEN.x0, PEN.g0], [PEN.x0, PEN.g1, PEN.x0, PEN.z1], [PEN.x0, PEN.g0, PEN.x0, PEN.g1]];
  function fences(p, r, shut) { for (let i = 0; i < 6; i++) { if (i === 5 && !shut) continue; const [a, b, c, d] = WALLS[i], q = Math.max(a, Math.min(c, p.x)), s = Math.max(b, Math.min(d, p.z)), dx = p.x - q, dz = p.z - s, l = Math.hypot(dx, dz); if (l < r && l > 1e-4) { p.x = q + (dx / l) * r; p.z = s + (dz / l) * r; } } }
  function setFlock(mode) { FL.mode = mode; FL.t = 0; if (mode === 'drive') { audio.play('fm_whistle', dog.root.position, isNight ? 0.4 : 0.7); } if (mode === 'in') { doorA.gate = 0; audio.play('fm_gate', { x: PEN.x0, z: 11.6 }, 0.6); dog.wag = 1; } if (mode === 'out') doorA.gate = 1; }
  function stepFlock(t, dt) {
    const dp = dog.root.position, M = FL.mode, [gx, gz] = FL.G; FL.t += dt;
    let cx = 0, cz = 0, n = 0, inside = 0, vx = 0, vz = 0;
    for (const s of flock) { const p = s.root.position; s.inPen = inPen(p, 0.35); if (s.inPen) inside++; else { cx += p.x; cz += p.z; n++; vx += s.vx; vz += s.vz; } }
    if (n) { cx /= n; cz /= n; vx /= n; vz /= n; } FL.cx = cx; FL.cz = cz; FL.n = inside;
    let far = 0, stray = null; for (const s of flock) if (!s.inPen) { const d = Math.hypot(s.root.position.x - cx, s.root.position.z - cz); if (d > far) { far = d; stray = s; } } FL.far = far;
    const pull = M === 'drive' ? smoothstep(14, 34, FL.t) : 0; // if it is taking all day, they get the idea
    for (const s of flock) {
      const p = s.root.position; let wx = 0, wz = 0, fear = 0;
      for (const o of flock) { if (o === s) continue; const dx = p.x - o.root.position.x, dz = p.z - o.root.position.z, d2 = dx * dx + dz * dz; if (d2 < 1.9 && d2 > 1e-5) { const d = Math.sqrt(d2), k = ((1.38 - d) / d) * 2.6; wx += dx * k; wz += dz * k; } }
      if (M === 'drive' && !s.inPen) {
        const dx = p.x - dp.x, dz = p.z - dp.z, d = Math.hypot(dx, dz) || 1; fear = clamp01(1.25 - d / 5.2);
        wx += (dx / d) * fear * 3.4; wz += (dz / d) * fear * 3.4;
        const k = 0.25 + fear * 0.5; wx += (cx - p.x) * k * 0.55 + vx * 0.45; wz += (cz - p.z) * k * 0.55 + vz * 0.45;
        const ax = gx + 0.2 - p.x, az = gz - p.z, ad = Math.hypot(ax, az) || 1, draw = Math.max(ad < 3.6 ? 2.4 : 0, pull * 2.4); // the gap looks inviting from close by
        wx += (ax / ad) * draw; wz += (az / ad) * draw;
        if (p.x > PEN.x0 - 0.7 && p.x < PEN.x0 + 0.5 && Math.abs(p.z - gz) < 0.95) { wx += 3; wz += (gz - p.z) * 2; }
      } else if (M === 'drive' || M === 'in') { // inside: fill up the far end, then stand about
        const tx = PEN.x0 + 1.5 + (s.i % 4) * 1.15, tz = PEN.z0 + 1.6 + Math.floor(s.i / 4) * 1.9, d = Math.hypot(tx - p.x, tz - p.z);
        if (s.inPen) { if (d > 0.5) { wx += ((tx - p.x) / d) * 1.1; wz += ((tz - p.z) / d) * 1.1; } } else { wx += (gx + 0.6 - p.x) * 0.9; wz += (gz - p.z) * 1.4; }
      } else if (M === 'out' && p.x > PEN.x0 - 0.9) { const line = p.x > PEN.x0 + 0.4 && Math.abs(p.z - gz) > 0.7, tx = line ? PEN.x0 + 1.1 : PEN.x0 - 2.6, d = Math.hypot(tx - p.x, gz - p.z) || 1; wx += ((tx - p.x) / d) * 1.7; wz += ((gz - p.z) / d) * 1.7; } else { // grass
        s.wait -= dt; if (s.wait < 0) { s.wait = 4 + Math.random() * 8; const a = Math.random() * TAU, r = Math.random() * 3.6; s.gx = clampR(6.2 + Math.cos(a) * r, 2.6, 9.6); s.gz = clampR(11.2 + Math.sin(a) * r, 7.4, 15.2); }
        const dx = s.gx - p.x, dz = s.gz - p.z, d = Math.hypot(dx, dz); if (d > 0.6) { wx += (dx / d) * 0.75; wz += (dz / d) * 0.75; }
      }
      if (p.x < 2.4) wx += (2.4 - p.x) * 4; if (p.x > 19) wx -= (p.x - 19) * 4; if (p.z < 7) wz += (7 - p.z) * 4; if (p.z > 15.6) wz -= (p.z - 15.6) * 4;
      if (s.sleep > 0.3) wx = wz = 0;
      const top = M === 'drive' && !s.inPen ? 1.0 + 2.2 * Math.max(fear, pull * 0.7) : M === 'out' ? 1.8 : 1.1, l = Math.hypot(wx, wz), k = l > top ? top / l : l < 0.22 ? 0 : 1;
      s.vx = ease(s.vx, wx * k, dt, 4); s.vz = ease(s.vz, wz * k, dt, 4);
      const v = Math.hypot(s.vx, s.vz);
      if (v > 0.12) { const dr = turn(s.root.rotation.y, Math.atan2(s.vx, s.vz)); s.root.rotation.y += clampU(dr * 0.9) * 5 * dt; const f = v * clamp01(1.3 - Math.abs(dr)); p.x += Math.sin(s.root.rotation.y) * f * dt; p.z += Math.cos(s.root.rotation.y) * f * dt; }
      fences(p, 0.5, doorA.gate < 0.5);
      s.wantGraze = v < 0.15 && Math.sin(t * 0.4 + s.i * 1.9) > -0.5 ? 1 : 0;
    }
    // the dog: fetch the straggler, else push the whole lot from behind, swinging wide round them to get there
    if (!dog.todo.length) {
      if (M === 'drive' && n) {
        let ux = cx - gx, uz = cz - gz, l = Math.hypot(ux, uz) || 1, tx, tz, R = Math.min(far, 3) + 2.0;
        if (far > 3.1 && stray) { ux = stray.root.position.x - cx; uz = stray.root.position.z - cz; l = Math.hypot(ux, uz) || 1; tx = stray.root.position.x + (ux / l) * 1.8; tz = stray.root.position.z + (uz / l) * 1.8; R = far + 1.6; } else { const s = Math.sin(t * 1.9) * 1.5; tx = cx + (ux / l) * R - (uz / l) * s; tz = cz + (uz / l) * R + (ux / l) * s; }
        const a0 = Math.atan2(dp.z - cz, dp.x - cx), a1 = Math.atan2(tz - cz, tx - cx), da = turn(a0, a1), wide = Math.abs(da) > 0.75;
        if (wide) { const a = a0 + Math.sign(da) * 0.7; tx = cx + Math.cos(a) * (R + 0.9); tz = cz + Math.sin(a) * (R + 0.9); }
        tx = clampR(tx, 1.6, 19.4); tz = clampR(tz, 6.7, 16.6);
        const near2 = Math.hypot(tx - dp.x, tz - dp.z); steer(dog, tx, tz, wide || near2 > 2.5 ? 5.4 : 2.6, dt, 0.9);
        fences(dp, 0.45, true); dog.wantGraze = wide ? 0 : 0.4; dog.wag = 0.2; // creeping, head low
        if (Math.random() < dt * 0.35) audio.play('fm_yap', dp, 0.35);
      } else if (M === 'in') { if (steer(dog, PEN.x0 - 1.1, gz - 1.6, 3, dt) < 0.5) face(dog, PEN.x0 + 2, gz, dt, 3); dog.wantGraze = 0; dog.wag = FL.t < 7 ? 1 : 0.2; } else { if (steer(dog, 2.8, 7.4, 2.4, dt) < 0.5) face(dog, 7, 12, dt, 2); dog.wantGraze = 0; dog.wag = 0.3; }
    }
    if (M === 'graze' && (FL.t > 24 || (isNight && FL.t > 1.5))) setFlock('drive');
    if (M === 'drive' && inside === flock.length) { setFlock('in'); if (!isNight) { wren.cheer = 1; notes(dog.head, 8); audio.play('fm_yap', dp, 0.6); } }
    if (M === 'in' && FL.t > 13 && !isNight) setFlock('out');
    if (M === 'out' && ((inside === 0 && FL.t > 5) || FL.t > 16)) setFlock('graze');
  }
  const clampR = (x, a, b) => (x < a ? a : x > b ? b : x);

  // ---------------------------------------------------------- the tractor's day
  // One closed loop that covers the lanes 0 2 4 1 3, then 0 2 4 1 3 the other way about, with turns wide enough to be real.
  const PATH = (() => {
    const pts = [], x0 = FIELD.x0 - 0.5, x1 = FIELD.x1 + 0.5, zz = (l) => FIELD.z0 + 1 + l * 2, order = [0, 2, 4, 1, 3, 0, 2, 4, 1, 3], step = 0.25;
    order.forEach((l, i) => { const right = i % 2 === 0, a = right ? x0 : x1, b = right ? x1 : x0, n = Math.round(Math.abs(b - a) / step); for (let k = 0; k < n; k++) pts.push([lerp(a, b, k / n), zz(l), l]); const z0 = zz(l), z1 = zz(order[(i + 1) % 10]), r = Math.abs(z1 - z0) / 2, m = Math.round((Math.PI * r) / step); for (let k = 0; k < m; k++) { const q = (k / m) * Math.PI; pts.push([b + (right ? 1 : -1) * Math.sin(q) * r, (z0 + z1) / 2 - Math.cos(q) * (z1 - z0) / 2, -1]); } });
    return { pts, len: pts.length * step, step };
  })();
  function onPath(s, o) { const n = PATH.pts.length, q = (((s / PATH.step) % n) + n) % n, i = Math.floor(q), k = q - i, a = PATH.pts[i], b = PATH.pts[(i + 1) % n], c = PATH.pts[(i + 2) % n]; o.x = lerp(a[0], b[0], k); o.z = lerp(a[1], b[1], k); o.lane = a[2]; o.ry = Math.atan2(b[0] - a[0], b[1] - a[1]); o.ry += turn(o.ry, Math.atan2(c[0] - b[0], c[1] - b[1])) * k; return o; }
  const HALF = PATH.len / 2, TK = { s: 0.5, v: 0, job: 2, from: 0, turbo: 0, wheelie: 0, wait: 0, toot: 0, puff: 0, bale: 0 }, tp = {}, tq = {}, tf = {}; // job: 0 plough 1 sow 2 harvest 3 waiting for it to grow
  let ripe = 0;
  function work(lane, x) { // what the tool behind does to the cell it is over
    const c = Math.floor(((x - FIELD.x0) / (FIELD.x1 - FIELD.x0)) * FIELD.cols); if (c < 0 || c >= FIELD.cols) return;
    const i = lane * FIELD.cols + c, z = FIELD.z0 + 1 + lane * 2;
    if (TK.job === 2 && grow[i] > 0) { grow[i] = 0; soil[i] = 0; paintSoil(i); fx.emit(4, x, 1.0, z, { color: CHAFF, speed: 1.4, up: 1.8, size: 0.08, life: 1.1, g: 2.4, drag: 0.8, jitter: 1.2 }); for (const b of field2) if (!b.userData.up && Math.abs(b.position.x - x) < 0.3 && Math.abs(b.position.z - z) < 0.3) { b.userData.up = 1; audio.play('fm_plop', b.position, 0.5); } }
    if (TK.job === 0 && soil[i] !== 1) { soil[i] = 1; grow[i] = 0; paintSoil(i); fx.emit(2, x, 0.25, z, { color: MUDDY, speed: 0.9, up: 1.8, size: 0.1, life: 0.6, g: 6, jitter: 1.4 }); for (const b of field2) if (b.userData.up && Math.abs(b.position.z - z) < 0.5 && Math.abs(b.position.x - x) < 1.6) { b.userData.up = 0; fx.emit(8, b.position.x, 0.6, b.position.z, { color: CHAFF, speed: 1.4, up: 2.2, size: 0.1, life: 0.8, g: 4, jitter: 0.6 }); } }
    if (TK.job === 1 && soil[i] !== 2) { soil[i] = 2; grow[i] = 0.02; paintSoil(i); fx.emit(1, x, 0.45, z, { color: '#ffe9a0', speed: 0.3, up: 0.3, size: 0.05, life: 0.4, g: 5, jitter: 1.4 }); }
  }
  function stepTractor(t, dt) {
    TK.turbo = Math.max(0, TK.turbo - dt); TK.wheelie = Math.max(0, TK.wheelie - dt / 1.5); TK.toot = Math.max(0, TK.toot - dt);
    if (TK.job === 3) { TK.wait += dt; let low = 1; for (let i = 0; i < NC; i++) low = Math.min(low, grow[i]); if (low >= 1 && TK.wait > 4) { TK.job = 2; TK.from = TK.s; audio.play('fm_toot', TR.position, 0.4); } }
    const want = TK.job === 3 ? 0 : TK.turbo > 0 ? 8 : 2.5; TK.v = ease(TK.v, want, dt, TK.turbo > 0 ? 2.5 : 1.8);
    const ds = TK.v * dt; TK.s += ds;
    onPath(TK.s, tp); onPath(TK.s - 1.9, tq); onPath(TK.s + 1.5, tf);
    if (TK.job < 3) { for (let q = 0; q <= ds + 0.26; q += 0.25) { onPath(TK.s - 1.9 - q, tq); if (tq.lane >= 0) work(tq.lane, tq.x); } onPath(TK.s - 1.9, tq); }
    if (TK.job < 3 && TK.s - TK.from > HALF) { TK.from += HALF; TK.job = TK.job === 2 ? 0 : TK.job + 1; TK.wait = 0; for (const w of tools) dust(w.position.x, w.position.z, 3, 1); }
    const jog = clamp01(TK.v / 2.5), wh = Math.sin(clamp01(TK.wheelie) * Math.PI) * 0.62;
    TR.position.set(tp.x, 0.02, tp.z); TR.rotation.y = tp.ry;
    const a = -wh + Math.sin(t * 9) * 0.008 * jog, c = Math.cos(a), s = Math.sin(a); trTilt.rotation.x = a; trTilt.position.y = 1 - (c + 0.7 * s) + Math.abs(Math.sin(t * 13)) * 0.025 * (jog + 0.4); trTilt.position.z = -0.7 - (-0.7 * c + s);
    const bend = turn(tp.ry, tf.ry) * 1.1; for (let i = 0; i < 4; i++) { const o = wheels[i]; o.rotation.x += ds / o.userData.r; if (i > 1) o.userData.hub.rotation.y = clampU(bend) * 0.6; }
    TOOL.position.set(tq.x, 0, tq.z); TOOL.rotation.y = tq.ry; for (const o of toolWheels) o.rotation.x += ds / 0.36;
    for (let i = 0; i < 3; i++) { const g = tools[i]; g.visible = i === (TK.job === 3 ? 1 : TK.job); g.position.set(tq.x, 0.02 + (tq.lane < 0 ? 0.22 : 0) * 0.6, tq.z); g.rotation.y = tq.ry; }
    TK.puff -= dt; if (TK.puff < 0) { TK.puff = TK.turbo > 0 ? 0.07 : 0.4; trTilt.localToWorld(wp.set(0.22, 2.55, 1.0)); fx.emit(1, wp.x, wp.y, wp.z, { color: TK.turbo > 0 ? ['#6a6470', '#ffffff'] : ['#dcd8dc', '#ffffff'], speed: 0.25, up: 1.6, size: TK.turbo > 0 ? 0.3 : 0.17, life: 1.4, g: -0.5, drag: 0.5 }); if (TK.turbo > 0) dust(tp.x, tp.z, 2, 1.2); }
    // Bramble: hands on the wheel, bouncing; hat over her eyes while the wheat grows
    const nap = smoothstep(2, 4, TK.job === 3 ? TK.wait : 0), W = Math.max(TK.toot > 0 ? 1 : 0, farmer.wave);
    farmer.wave = Math.max(0, farmer.wave - dt * 0.4); farmer.body.rotation.set(-0.05 - nap * 0.25 + Math.sin(t * 11) * 0.02 * jog + TK.v * 0.008, 0, Math.sin(t * 3) * 0.04); farmer.head.rotation.set(nap * 0.35, bend * 0.5 + Math.sin(t * 0.7) * 0.3 * (1 - nap), 0); farmer.hat.position.set(0, 0.36 - nap * 0.1, nap * 0.12);
    ARM(farmer, -1, -1.25 + bend * 0.3 + nap * 0.7, 0.05); ARM(farmer, 1, lerp(-1.25 - bend * 0.3 + nap * 0.7, -2.7, smoothstep(0, 0.2, W)), 0.05 + Math.sin(t * 11) * 0.3 * W);
  }
  let waveAt = null, cropTick = 0; const SHOOT = C('#7fce4e'), RIPE = C('#ffd45c');
  function stepField(t, dt) {
    let any = false;
    for (let i = 0; i < NC; i++) if (soil[i] === 2 && grow[i] < 1) { grow[i] = Math.min(1, grow[i] + dt * luck[i] * (TK.job === 3 ? 0.055 : 0.02)); any = true; }
    if (waveAt) { waveAt.t += dt; if (waveAt.t > 2.2) waveAt = null; }
    if (cropTick++ % 2 && !waveAt) return;
    const P = wheatP.array, K = wheatC.array; let recolour = false;
    for (let i = 0; i < CLUMPS; i++) {
      const c = clump[i], g = grow[c.cell], o = i * SN, h = g <= 0 ? 0 : (0.12 + 1.0 * smoothstep(0, 0.75, g)) * c.s * (g < 0.1 ? g * 10 : 1), w = 0.75 + 0.35 * g;
      let lean2 = (Math.sin(t * 1.5 + c.x * 0.55 + c.z * 0.3) * 0.1 + Math.sin(t * 0.63 + c.x * 0.2) * 0.05) * g + gust * 0.45 * g, up = 0;
      if (waveAt) { const d = Math.hypot(c.x - waveAt.x, c.z - waveAt.z), q = waveAt.t * 7 - d; if (q > 0 && q < 4) { up = Math.sin((q / 4) * Math.PI) * 0.45; lean2 += Math.cos((q / 4) * Math.PI) * 0.35; } }
      if (h <= 0) { if (c.was !== -2) { c.was = -2; for (let k = 0; k < SN; k++) P[o + k] = -9; } continue; }
      const cs = Math.cos(c.ry) * w, sn = Math.sin(c.ry) * w, H = h * (1 + up);
const lx = lean2 * H, lz = lx * 0.35;
      for (let k = 0; k < SN; k += 3) { const x = SB[k], y = SB[k + 1], z = SB[k + 2]; P[o + k] = cs * x + lx * y + sn * z + c.x; P[o + k + 1] = H * y + 0.13; P[o + k + 2] = lz * y - sn * x + cs * z + c.z; }
      const b = Math.round(g * 24); if (b !== c.was) { c.was = b; tint.copy(SHOOT).lerp(RIPE, smoothstep(0.55, 0.95, g)); for (let k = 0; k < SN; k += 3) { K[o + k] = SC[k] * tint.r; K[o + k + 1] = SC[k + 1] * tint.g; K[o + k + 2] = SC[k + 2] * tint.b; } recolour = true; }
    }
    wheatP.needsUpdate = true; if (recolour) wheatC.needsUpdate = true;
  }

  // ---------------------------------------------------------- the band: tap an animal and it takes up its part
  // for a few rounds. Four bars of C F G C, eight steps each; numbers are semitones above the voice's own C.
  const each = (f) => Array.from({ length: 32 }, (_, i) => f(i)).reduce((o, v, i) => (v === null ? o : { ...o, [i]: v }), {});
  const BAND = {
    cow: { 0: 0, 6: 0, 8: 5, 14: 5, 16: 7, 22: 7, 24: 0, 28: -5 }, pig: { 2: 0, 5: 4, 10: 5, 13: 9, 18: 7, 21: 4, 26: 0, 29: 4, 30: 7 }, sheep: { 4: 4, 12: 5, 20: 2, 28: 4 },
    hen: each((i) => (i % 4 === 2 ? 0 : i % 4 === 3 ? (i % 8 === 7 ? 7 : 0) : null)), duck: { 6: 4, 7: 7, 14: 9, 15: 5, 22: 11, 23: 7, 30: 4, 31: 0 }, horse: each((i) => (i % 4 === 3 ? null : i % 2 ? -3 : 0)),
    goat: { 7: 0, 15: 5, 23: 7, 31: 0 }, dog: { 4: 0, 12: 0, 20: 0, 27: 0, 28: 0 }, cat: { 0: 4, 3: 7, 4: 9, 8: 9, 11: 12, 16: 7, 19: 11, 20: 14, 24: 12, 28: 7 }, rooster: { 0: 7, 2: 9, 4: 12, 9: 9, 16: 11, 18: 14, 20: 11, 24: 12 },
  };
  const VOICES = { cow: cows, pig: pigs, sheep: flock, hen: hens, duck: ducks, horse: horses, goat: [goat], dog: [dog], cat: [cat], rooster: [rooster] };
  const playing = {}, EIGHTH = 0.27; let beatT = 0, beat = 0, fullHouse = 0;
  function joinBand(kind, w) {
    wakeUp(w); playing[kind] = 26; w.solo = 26;
    const n = Object.values(playing).filter((v) => v > 0).length;
    if (n >= 6 && !fullHouse) { fullHouse = 1; audio.play('fm_fanfare', null, 0.8); for (const v in VOICES) { playing[v] = 26; VOICES[v].forEach((q) => { wakeUp(q); notes(q.head || q.body, 3); }); } }
  }
  function stepBand(dt) {
    let n = 0; for (const k in playing) { playing[k] = Math.max(0, playing[k] - dt); if (playing[k]) n++; }
    if (!n) { fullHouse = 0; beatT = 0; beat = 0; return; }
    if (sched.has('dance')) return;
    beatT += dt; if (beatT < EIGHTH) return; beatT = Math.min(beatT - EIGHTH, EIGHTH);
    const b = beat++ % 32;
    for (const k in playing) {
      if (!playing[k] || BAND[k][b] === undefined) continue;
      const list = VOICES[k], w = list.reduce((a, q) => ((q.solo || 0) > (a.solo || 0) ? q : a)); audio.play('fm_b_' + k, w.root.position, 0.62 * smoothstep(0, 4, playing[k]), Math.pow(2, BAND[k][b] / 12));
      for (const q of fullHouse ? list : [w]) { q.bop = 1; wakeUp(q, 0.7); } notes(w.head || w.body, 1);
    }
  }

  // ---------------------------------------------------------- what taps do
  function leap(w, h, secs, flips = 0, done) { return sched.play('leap' + walkers.indexOf(w), secs, (k) => { w.wake = 1; const q = clamp01((k - 0.12) / 0.76); w.crouch = bump(clamp01(k / 0.2), 0.5, 0.7) + bump(clamp01((k - 0.86) / 0.14), 0.3, 0.6) * 0.8; w.hop = Math.sin(q * Math.PI) * h; w.flip = flips * TAU * smoothstep(0.05, 0.95, q); }, () => { w.hop = w.flip = w.crouch = 0; dust(w.root.position.x, w.root.position.z, 8, 0.6 + w.rad * 0.7); if (done) done(); }); }
  function moo(w) { // she has always felt she could do it. At night, she can.
    if (!leap(w, isNight ? 6.5 : 2.6, isNight ? 3.0 : 1.7, w.i === 1 ? 1 : -1, () => { audio.play('fm_thud', w.root.position); for (const c of cows) if (c !== w) c.bop = 1; })) { audio.play('fm_b_cow', w.root.position, 1, 1.3); return; }
    audio.play('fm_moo', w.root.position, 1, w.i === 2 ? 1.5 : 1 - w.i * 0.08); joinBand('cow', w);
  }
  function wallow(w) { // run up, belly-flop, SPLAT
    audio.play('fm_oink', w.root.position, 1, w.i ? 1.25 : 1); joinBand('pig', w);
    if (w.todo.length || sched.has('dance')) { w.bop = 1; return; }
    const a = Math.atan2(w.root.position.z - WALLOW.z, w.root.position.x - WALLOW.x), ex = WALLOW.x + Math.cos(a) * 2.5, ez = WALLOW.z + Math.sin(a) * 2.5;
    w.todo = [go(clampR(ex, -17.4, -12.6), clampR(ez, -1.6, 2.7), 3.2), hop(WALLOW.x + (w.i - 1) * 0.6, 0, WALLOW.z + (w.i - 1) * 0.3, 1.9, 0.85, w.i ? 1 : 0), act(() => { w.mud = 1; audio.play('fm_splat', w.root.position); spray(w.root.position.x, w.root.position.z, 46, 5.2, 3, MUDDY, 0.1); for (const q of pigs) if (q !== w && near(WALLOW, q.root.position.x, q.root.position.z) < 4) q.mud = Math.max(q.mud, 0.6); }),
      stay(1.7, (k) => { w.roll = Math.sin(k * Math.PI) * Math.sin(k * 14) * 0.9; w.crouch = bump(k, 0.1, 0.85); }), stay(0.8, (k, d) => { w.roll = Math.sin(k * 60) * 0.3 * (1 - k); if (Math.random() < d * 25) spray(w.root.position.x, w.root.position.z, 2, 2.4, 2.4, MUDDY, 0.8); }), act(() => { w.roll = w.crouch = 0; w.wait = 3; })];
  }
  const HR = { v: 0, fast: 0, th: 0 };
  function gallop(w) { audio.play('fm_neigh', w.root.position, 1, w.i ? 1.35 : 1); joinBand('horse', w); if (!sched.play('rear', 1.7, (k) => { horses.forEach((h) => { h.rear = bump(clamp01(k * 1.1 - h.i * 0.08), 0.25, 0.7) * 0.85; h.wake = 1; }); }, () => { horses.forEach((h) => { h.rear = 0; }); HR.fast = 7; audio.play('fm_hooves', PAD, 0.8); })) return; }
  function floof(s) { // a deep breath, up she goes, POP
    audio.play('fm_baa', s.root.position, 1, s.i === 7 ? 1.4 : 0.92 + s.i * 0.03); joinBand('sheep', s);
    if (!sched.has('dance') && FL.mode === 'in' && !isNight && FL.t > 3) FL.t = 99;
    idle.play('floof' + s.i, 7.5, (k, t) => { s.wake = 1; const g = smoothstep(0.1, 1.5, t), pop2 = t > 1.75; s.hop = pop2 ? Math.max(0, 1.1 - (t - 1.75) * 5) : g * 1.1 + (g > 0.5 ? Math.sin(t * 9) * 0.05 : 0); s.floof = pop2 ? -0.42 * (1 - smoothstep(4.6, 7, t)) : g * 0.85; if (pop2 && !s.bare) { s.bare = 1; audio.play('fm_pop', s.root.position); fx.emit(34, s.root.position.x, 1.8, s.root.position.z, { color: ['#ffffff', '#fff6e4', '#f0e8e0'], speed: 3, up: 1.5, size: 0.17, life: 1.7, g: 1, drag: 1.6, sphere: true }); } }, () => { s.floof = s.hop = s.bare = 0; });
  }
  function goodDog() { audio.play('fm_bark', dog.root.position); joinBand('dog', dog); dog.wag = 1; leap(dog, 1.3, 0.9, -1); if (FL.mode === 'graze') setFlock('drive'); else if (FL.mode === 'in' && !isNight && FL.t > 2) setFlock('out'); }
  let goatMood = 0;
  function eatWashing() {
    const i = [0, 2, 3, 1].find((q) => washing[q].userData.there); if (i === undefined) return false;
    const x = washing[i].userData.home.x;
    goat.todo.push(go(1.7, -4.7, 2.4), go(2.3, -6.0, 2.4), go(x, LINE.z + 0.95, 2.2), stay(0.4, (k, d) => face(goat, x, LINE.z, d, 12)), act(() => { washing[i].userData.there = 0; audio.play('fm_rip', goat.root.position); goat.eating = i; }), stay(1.9, (k) => { goat.nodK = Math.abs(Math.sin(k * 22)) * 0.25; }), act(() => { goat.nodK = 0; goat.eating = -1; audio.play('fm_burp', goat.root.position); goat.head.getWorldPosition(wp); fx.emit(5, wp.x, wp.y, wp.z + 0.4, { color: [WASH[i], '#d8f0a0'], speed: 0.6, up: 1, size: 0.13, life: 1.2, g: -0.4 }); washing[i].userData.back = 9; }), go(1.9, -5.6, 1.8), go(1.0, -4.3, 1.8));
    return true;
  }
  function climb() { const [a, b, c] = STACK; goat.todo.push(go(-3.7, -4.4, 2.2), hop(a[0], a[1], a[2], 0.7), stay(0.25), hop(b[0], b[1], b[2], 0.7), stay(0.25), hop(c[0], c[1], c[2], 0.8), act(() => audio.play('fm_meh', goat.root.position, isNight ? 0.2 : 0.5)), stay(6, (k, d) => { face(goat, camera.position.x, camera.position.z, d, 3); goat.nodK = Math.sin(k * 40) * 0.05; }), hop(1.4, 0, -4.3, 1.0, 0.8, 0)); }
  function cheeky() { audio.play('fm_meh', goat.root.position); joinBand('goat', goat); if (goat.gy !== null) { if (goat.todo.length < 9) { goat.bop = 1; } return; } if (goat.todo.length > 2) { leap(goat, 1.1, 0.8); return; } goat.todo = []; if (goatMood++ % 2 || !eatWashing()) climb(); }
  function layEgg(w) {
    audio.play('fm_bukbuk', w.root.position); joinBand('hen', w); wakeUp(w);
    if (!sched.play('egg' + w.i, 1.3, (k) => { w.cluck = bump(k, 0.1, 0.8); w.hop = Math.sin(clamp01((k - 0.4) / 0.5) * Math.PI) * 1.2; w.flap = w.hop > 0.05 ? 1 : 0; }, () => { w.hop = w.flap = w.cluck = 0; })) return;
    const e = eggs.find((o) => o.userData.t < 0); if (e) { e.userData.t = 0; e.userData.w = w; e.position.set(w.root.position.x, 0.14, w.root.position.z); }
  }
  function stepEggs(dt) {
    let live = false;
    for (const o of eggs) {
      const u = o.userData; if (u.t < 0) continue; live = true; const b = u.t; u.t += dt;
      const s = smoothstep(0.6, 0.8, u.t), w = u.t > 1.6 ? Math.sin(u.t * 26) * 0.3 : 0; o.scale.setScalar(Math.max(TINY, s * 1.25)); o.rotation.set(0, 0, w); o.position.y = 0.14 + Math.abs(Math.sin(clamp01((u.t - 0.6) / 0.7) * Math.PI)) * 0.35;
      if (b < 2.6 && u.t >= 2.6) { audio.play('fm_peep', o.position); fx.emit(12, o.position.x, 0.3, o.position.z, { color: ['#fff4e0', '#f4e0c4'], speed: 1.4, up: 2.2, size: 0.07, life: 0.8, g: 6 }); const c = chicks.find((q) => !q.in) || chicks[chickNo++ % CHICKS]; c.in = 1; c.out = 0; c.born = 1; c.root.position.set(o.position.x, 0, o.position.z); c.hopT = 1; hot.emit(6, o.position.x, 0.6, o.position.z, { color: GOLD, speed: 0.8, up: 1.6, size: 0.08, life: 0.9, g: 0.5 }); u.t = -1; o.scale.setScalar(TINY); o.position.y = -9; }
    }

  }
  let chickNo = 5;
  function crow(by = sched, loud = 1) { if (!by.play('crow', 2.7, (k) => { rooster.wake = 1; rooster.cluck = 1.6 * bump(k, 0.12, 0.85); rooster.flap = bump(clamp01(k * 3), 0.2, 0.7); rooster.hop = 0; }, () => { rooster.cluck = rooster.flap = 0; })) return; audio.play('fm_crow', rooster.root.position, loud); notes(rooster.body, 4); if (by === sched) { joinBand('rooster', rooster); if (isNight) for (const w of walkers) if (w.kind !== 'fox') wakeUp(w, 0.8 + Math.random()); } }
  let swim = 0;
  function waterBallet(w) { audio.play('fm_quack', w.root.position); joinBand('duck', w); if (!sched.play('ballet', 5, (k, t) => { swim = bump(k, 0.12, 0.88); for (const d of ducks) d.dunk = bump(clamp01((t - 0.6) / 3.6), 0.15, 0.82); if (Math.random() < 0.5 && swim > 0.8) { const d = ducks[Math.random() < 0.5 ? 0 : 1].root.position; spray(d.x, d.z, 3, 3.4, 0.9); } }, () => { swim = 0; ducks.forEach((d) => { d.dunk = 0; }); })) return; audio.play('fm_ballet', POND, 0.8); }
  function pounce() { // over the bale, up on the coop, and boo to the rooster
    audio.play('fm_miaow', cat.root.position); joinBand('cat', cat); if (cat.todo.length) { cat.bop = 1; return; }
    cat.todo = [act(() => audio.play('fm_eek', cat.root.position, 0.6)), hop(-11.9, 0.75, -7.6, 0.9, 0.6), stay(0.35), hop(COOP.x - 0.5, 2.46, COOP.z, 1.1, 0.75, 0), act(() => { rooster.flap = 1; audio.play('fm_bukbuk', rooster.root.position, 0.8, 1.2); idle.play('fright', 1.3, (k) => { rooster.flap = 1 - k; rooster.hop = Math.sin(k * Math.PI) * 1.3; }, () => { rooster.flap = rooster.hop = 0; }); }), stay(2.2, (k, d) => face(cat, rooster.root.position.x, rooster.root.position.z, d, 6)), hop(-11.6, 0, -6.6, 0.9, 0.8, 1), act(() => { cat.root.rotation.y = 0.6; })];
  }
  function caught() { scare.freeze = 3.4; scare.groove = 0; audio.play('fm_freeze', CROW); }
  function hello(w) {
    if (w === farmer) { farmer.wave = 1.6; audio.play('fm_yoohoo', TR.position); return; }
    audio.play(w.kind === 'gran' ? 'fm_yoohoo' : 'fm_giggle', w.root.position, 1, w === wren ? 1.12 : 1);
    if (w === tansy) { sched.play('seed', 2.6, (k, t) => { w.cheer = bump(k, 0.15, 0.7); w.hatUp = Math.sin(clamp01(k * 1.4) * Math.PI) * 1.1; if (t > 0.3 && t < 1.2) fx.emit(2, w.root.position.x, 2, w.root.position.z, { color: ['#ffe08a', '#f0c050'], speed: 2.6, up: 3.4, size: 0.06, life: 1.2, g: 7 }); }, () => { w.cheer = w.hatUp = 0; }); hens.forEach((h, i) => { h.todo = [go(w.root.position.x + Math.cos(i * 1.6) * 1.1, w.root.position.z + Math.sin(i * 1.6) * 1.1, 2.6)]; h.flapT = 1; }); } else if (w === pip && !pip.todo.length && pip.gy !== null) { // the big one! ...is a sock
      const o = washing[4]; sched.play('fish', 3.2, (k, t) => { const q = clamp01((t - 0.5) / 0.9); w.cheer = bump(clamp01((t - 0.3) / 2.6), 0.15, 0.8); o.userData.k = t < 0.5 ? 0 : 1 - smoothstep(2.8, 3.1, t); o.position.set(lerp(-11.7, w.root.position.x, q), lerp(-0.2, 2.35, q) + Math.sin(q * Math.PI) * 1.6, lerp(8.9, w.root.position.z, q)); o.rotation.y = 0.4 + (1 - q) * 9; if (t > 0.4 && t < 0.56) spray(-11.7, 8.9, 8, 4); if (t > 1.2 && Math.random() < 0.3) spray(o.position.x, o.position.z, 1, 0.2, 0.2, WET, 1.8); }, () => { w.cheer = 0; o.userData.k = 0; }); audio.play('fm_splash', POND, 0.7);
    } else leap(w, 1.0, 0.9, 1);
  }
  function turbo() { audio.play('fm_toot', TR.position); if (TK.turbo > 5) { TK.toot = 1.2; TK.wheelie = 1; return; } audio.play('fm_vroom', TR.position, 0.8); TK.turbo = 8.5; TK.wheelie = 1; TK.toot = 1.4; if (TK.job === 3) { for (let i = 0; i < NC; i++) grow[i] = Math.min(1, grow[i] + 0.5); } sched.play('turbo', 3, () => {}); }
  function fieldWave(p) { waveAt = { x: p.x, z: p.z, t: 0 }; audio.play('fm_rustle', p); let bare = 0, all = 0; for (let i = 0; i < NC; i++) { const x = FIELD.x0 + ((i % FIELD.cols) + 0.5) * 0.5, z = FIELD.z0 + 1 + Math.floor(i / FIELD.cols) * 2, d = Math.hypot(x - p.x, z - p.z); if (d < 3) { all++; if (grow[i] <= 0) bare++; else if (soil[i] === 2 && grow[i] < 1) grow[i] = Math.min(1, grow[i] + 0.45); } } if (bare > all / 2) popMole(p.x, p.z, 0.15); }
  function popMole(x, z, y = 0) { if (!sched.play('mole', 2.6, (k, t) => { mole.visible = true; const e = smoothstep(0, 0.12, k) * (1 - smoothstep(0.86, 1, k)); mole.position.set(x, y - 0.75 + e * 0.75 + Math.abs(Math.sin(t * 7)) * 0.05, z); mole.rotation.set(0, faceCamera(camera, x, z) + Math.sin(t * 4) * 0.5, 0); mole.scale.setScalar(1.35); }, () => { mole.visible = false; })) return; audio.play('fm_eek', { x, z }, 0.7); fx.emit(12, x, y + 0.1, z, { color: MUDDY, speed: 1.3, up: 2.6, size: 0.11, life: 0.8, g: 7, jitter: 0.4 }); }
  function windy() { if (!sched.play('gust', 6.4, (k, t) => { gust = bump(k, 0.18, 0.7); spin = 1.1 + gust * 16; const f = smoothstep(1.6, 2.4, t) * (1 - smoothstep(4.4, 5.4, t)); hover = f * (2.7 + Math.sin(t * 5) * 0.25); if (Math.random() < 0.5 * gust) fx.emit(1, -14 + Math.random() * 30, 1 + Math.random() * 4, -9 + Math.random() * 20, { color: GREEN, speed: 5, up: 1, size: 0.1, life: 1.6, g: 0.6 }); for (const o of crowns) o.userData.shake = Math.max(o.userData.shake, gust * 0.09); }, () => { gust = hover = 0; spin = 1.1; audio.play('fm_thud', MILL, 0.8); dust(MILL.x, MILL.z + 2, 8, 1.2); })) return; audio.play('fm_wind', null, 0.9); }
  let spin = 1.1, hover = 0, lidUp = 0;
  function grainBurst() { if (!sched.play('silo', 5, (k, t) => { const e = smoothstep(0.5, 0.75, t) * (1 - smoothstep(3.6, 4.4, t)); lidUp = e * (2.3 + Math.sin(t * 11) * 0.25) + (t < 0.5 ? Math.abs(Math.sin(t * 40)) * 0.1 : 0); if (e > 0.3) fx.emit(5, SILO.x, 7.8, SILO.z, { color: CHAFF, speed: 2.6, up: 5.6, size: 0.11, life: 1.9, g: 7, jitter: 0.8 }); }, () => { lidUp = 0; audio.play('fm_thud', SILO, 0.6, 1.4); })) return; audio.play('fm_grain', SILO); [...hens, ...chicks].forEach((h, i) => { if (h.out > 0.5) h.todo = [go(-12.0 + (i % 4) * 0.55, -8.0 + (i % 3) * 0.5 + 1.2, 2.8), stay(3)]; }); }
  function dinnerBell() { if (!sched.play('house', 5, (k, t) => { doorA.house = bump(k, 0.12, 0.8); hearth = bump(k, 0.08, 0.85); if (t > nextRing && t < 3.6) { nextRing = t + 0.55; for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; hot.emit(1, HOUSE.x - 1.9 + Math.cos(a) * 0.5, 7.6, HOUSE.z - 0.6 + Math.sin(a) * 0.5, { color: LOVE, speed: 0.05, up: 2.4, size: 0.17, life: 1.8, g: -0.2 }); } } for (const w of folk) if (w.out > 0.5) w.cheer = Math.max(w.cheer, bump(k, 0.15, 0.6)); for (const w of walkers) if (w.q) w.nodK = -0.35 * bump(k, 0.1, 0.5); }, () => { doorA.house = hearth = nextRing = 0; for (const w of walkers) if (w.q) w.nodK = 0; for (const w of folk) w.cheer = 0; })) return; audio.play('fm_bell', HOUSE); }
  let hearth = 0, nextRing = 0;
  let rustling = false;
  function shakeTree(i) { crowns[i].userData.shake = 0.3; audio.play('fm_rustle', crowns[i].position); fx.emit(12, crowns[i].position.x, crowns[i].position.y, crowns[i].position.z, { color: GREEN, speed: 1.1, up: 0.6, size: 0.11, life: 2, g: 1.6, drag: 0.9, jitter: 2.2 }); let k = 0; for (const o of apples) if (o.userData.tree === i && o.userData.t < 0) { o.userData.t = -0.001 - 0; o.userData.wait = k++ * 0.09; o.userData.t = 0; } if (k) audio.play('fm_apples', crowns[i].position); }
  function stepTrees(t, dt) {
    rustling = gust > 0.02; for (const o of crowns) { const u = o.userData; if (u.shake > 0.003) rustling = true; u.shake *= Math.exp(-2.4 * dt); const k = u.shake; o.rotation.set(Math.cos(t * 21 + u.i) * k + Math.sin(t * 0.8 + u.i) * 0.02, u.i * 1.3, Math.sin(t * 24 + u.i) * k + Math.cos(t * 0.7 + u.i) * 0.02 - gust * 0.12); }
    for (const o of apples) { const u = o.userData; if (u.t < 0) continue; if (u.wait > 0) { u.wait -= dt; continue; } u.t += dt; const g = heightAt(u.x, u.z) + 0.15, H = u.y - g, T = Math.sqrt(H / 7); let y = g; if (u.t < T) y = u.y - 7 * u.t * u.t; else { const q = (u.t - T) / 0.42; y = g + (q < 1 ? Math.sin(q * Math.PI) * 0.55 : q < 1.6 ? Math.sin(((q - 1) / 0.6) * Math.PI) * 0.15 : 0); } const out = clamp01((u.t - T) / 0.8), dx = Math.cos(u.x * 9), dz = Math.sin(u.x * 9), s = u.t > 7 ? smoothstep(8, 11, u.t) : 1; if (u.t > 7.6) { o.position.set(u.x, u.y, u.z); } else o.position.set(u.x + dx * out * 0.7, y, u.z + dz * out * 0.7); const s2 = u.t > 7 && u.t < 7.6 ? 1 - smoothstep(7, 7.6, u.t) : s; o.scale.setScalar(Math.max(TINY, s2)); o.rotation.z = u.t < T ? 0 : out * 4; if (u.t > 11) { u.t = -1; o.scale.setScalar(1); o.rotation.z = 0; } }
  }
  function vegHop(p) { audio.play('fm_veg', VEG); greens.forEach((o) => { if (o.userData.hop < 0) o.userData.hop = -0; o.userData.hop = Math.max(0, o.userData.hop); o.userData.wait = Math.hypot(o.position.x - p.x, o.position.z - p.z) * 0.11; }); popMole(clampR(p.x, VEG.x - 2, VEG.x + 2), VEG.z + 1.7); }
  function pondSplash(p) { audio.play('fm_splash', p); spray(p.x, p.z, 22, 4.6); ripple = 1; }
  function shower() {
    if (isNight) { audio.play('fm_twinkle', null); const look = Math.atan2(controls.target.z - camera.position.z, controls.target.x - camera.position.x); metS.forEach((m, k) => { const a = look + (Math.random() - 0.5) * 1.3, el = 0.2 + Math.random() * 0.14, dir = Math.random() < 0.8 ? 1 : -1; m.p.set(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)).multiplyScalar(400); m.d.set(-Math.sin(a) * dir, -0.42 - Math.random() * 0.15, Math.cos(a) * dir).normalize(); m.q.setFromUnitVectors(wq.set(0, 0, 1), m.d); m.t = 0; m.wait = k * 0.25; }); return; }
    if (!sched.play('rain', 8, (k, t) => { const r = bump(clamp01(t / 5), 0.12, 0.8); if (r > 0.1) for (let i = 0; i < 4; i++) fx.emit(1, FIELD.x0 + Math.random() * 13, 8.5, FIELD.z0 + Math.random() * 10, { color: ['#cfeeff', '#8fd2ff'], speed: 0.1, up: -7, size: 0.09, life: 0.9, g: 6 }); bow.visible = true; bowMat.opacity = 0.5 * bump(clamp01((t - 2) / 6), 0.25, 0.7); for (let i = 0; i < NC; i++) if (soil[i] === 2 && grow[i] < 1) grow[i] = Math.min(1, grow[i] + 0.004); }, () => { bow.visible = false; })) return; audio.play('fm_rain', { x: 10, y: 4, z: 0 });
  }
  function bloom(p) { audio.play('fm_bloom', p); daisyAt.forEach((d, i) => { const a = i * 2.4, r = Math.sqrt(i) * 0.36; d.x = p.x + Math.cos(a) * r; d.z = p.z + Math.sin(a) * r; }); idle.active.delete('daisy'); idle.play('daisy', 7, (k, t) => { daisies.visible = true; daisyAt.forEach((d, i) => { const q = t * 2.4 - i * 0.16, s = (q <= 0 ? 0 : q < 1 ? q * (1 + Math.sin(q * Math.PI) * 0.6) : 1) * (1 - smoothstep(0.86, 1, k)); m4.makeRotationY(i).scale(wp.set(s + TINY, s + TINY, s + TINY)).setPosition(d.x, heightAt(d.x, d.z), d.z); daisies.setMatrixAt(i, m4); }); daisies.instanceMatrix.needsUpdate = true; }, () => { daisies.visible = false; }); hot.emit(6, p.x, p.y + 0.5, p.z, { color: PARTY, speed: 0.7, up: 1.5, size: 0.07, life: 1.2, g: -0.2 }); }
  function hoot() { if (!isNight) return; sched.play('owl', 2.6, (k) => { owlSpin = smoothstep(0.1, 0.8, k) * TAU * 2; }, () => { owlSpin = 0; }); audio.play('fm_hoot', { x: BARN.x, y: 5, z: FZ }); }
  let owlSpin = 0;

  // The pumpkin. Each tap, a size bigger; the sixth wins first prize; one more and it is seeds all round
  const PS = [0.5, 0.8, 1.15, 1.55, 1.95, 2.35]; let pStage = 0, pWob = 0;
  function growPumpkin() {
    if (sched.has('prize') || sched.has('burst')) { pWob = 1; return; }
    if (pStage < 5) { pStage++; pWob = 1; audio.play('fm_grow', PUMP, 1, 0.75 + pStage * 0.11); hot.emit(16, PUMP.x, PS[pStage], PUMP.z, { color: GOLD, speed: 2.4, up: 2.4, size: 0.1, life: 1, g: 2 }); if (pStage === 5) sched.play('prize', 7, (k, t) => { rosette.visible = t > 0.8; const q = clamp01((t - 0.8) / 0.6), a = Math.atan2(camera.position.x - PUMP.x, camera.position.z - PUMP.z), R = pumpR * 0.97; rosette.position.set(PUMP.x + Math.sin(a) * R, pumpR * 0.8 + (1 - q) * 5, PUMP.z + Math.cos(a) * R); rosette.rotation.set(0, a, Math.sin(t * 6) * 0.12 * (1 - q * 0.6)); rosette.scale.setScalar(1.35); if (t > 1.3 && t < 5.5 && Math.random() < 0.7) hot.emit(3, PUMP.x + (Math.random() - 0.5) * 9, 6.5, PUMP.z + (Math.random() - 0.5) * 6, { color: PARTY, speed: 0.6, up: -0.3, size: 0.13, life: 2.6, g: 1.4, drag: 0.4 }); for (const w of folk) w.cheer = bump(k, 0.15, 0.85); for (const s of flock) if (Math.random() < 0.03) s.bop = 1; }, () => { for (const w of folk) w.cheer = 0; }); if (pStage === 5) audio.play('fm_prize', null); return; }
    audio.play('fm_burst', PUMP); // too good to last
    sched.play('burst', 3.4, (k, t) => { pWob = t < 1.2 ? 1 : pWob; if (t > 1.2 && pStage) { pStage = 0; pumpR = 0.05; rosette.visible = false; fx.emit(110, PUMP.x, 1.8, PUMP.z, { color: ['#ff9a2e', '#f5821f', '#ffc46a', '#fff4d0'], speed: 6, up: 7, size: 0.2, life: 1.7, g: 9, jitter: 1.8 }); hot.emit(30, PUMP.x, 1.8, PUMP.z, { color: GOLD, speed: 5, size: 0.12, life: 1.2, g: 3, sphere: true }); for (const w of walkers) if (w.q || w.body) { w.bop = 1; } leap(wren, 0.9, 0.8, 1); } });
  }

  // ---- the barn dance
  const dancers = [cows[0], tansy, pigs[1], goat, cows[1], wren, pigs[2], cows[2], pip, pigs[0]], INTRO = 4.6, BEAT = 0.5;
  function dance() {
    if (sched.has('dance')) { audio.play('fm_yoohoo', YARD, 0.8, 1.2); return; }
    audio.play('fm_dance', null);
    if (goat.gy !== null) goat.todo = goat.todo.filter((e) => e.k === 'hop').slice(-1); else goat.todo = [];
    for (const w of dancers) if (w !== goat) { w.todo = []; if (w.gy !== null && w.gy > 0.1) w.todo = [hop(-8.0, 0, 9.4, 0.8)]; }
    pigs.forEach((w) => { w.roll = w.crouch = 0; w.todo = [go(-12.9, 0.7, 3.6), go(-10.9, 0.4, 3.6)]; });
    for (const w of folk) { if (w.out < 0.5) { w.root.position.set(HOUSE.x, 0, HOUSE.z + 3.2); w.todo = [go(9.4, -6.6, 3.8), go(2.6, -6.3, 4), go(1.6, -4.7, 4)]; } w.in = 1; }
    let said = 0;
    sched.play('dance', 33, (k, t) => {
      doorA.barn = smoothstep(0.2, 1.4, t) * (1 - smoothstep(31.4, 32.8, t)); doorA.house = bump(clamp01(t / 4), 0.2, 0.7); party = smoothstep(0.5, 2, t) * (1 - smoothstep(31, 33, t));
      const bt = (t - INTRO) / BEAT, bar = Math.floor(bt / 4), on = t > INTRO && t < INTRO + 24, stop = bar === 5 || bar === 4, up = bar === 6 || bar === 7, dir = bar < 4 ? 1 : -1;
      ring.spin += (on && !stop && !up ? dir * 0.46 : 0) * ring.dt;
      dancers.forEach((w, i) => {
        w.wake = 1; if (w.todo.length) return; w.wantGraze = 0;
        const a = (i / dancers.length) * TAU + ring.spin, R = 3.75 - (stop ? Math.abs(Math.sin((bt / 4) * Math.PI)) * 0.95 : 0), x = YARD.x + Math.cos(a) * R, z = YARD.z + Math.sin(a) * R, p = w.root.position, d = Math.hypot(x - p.x, z - p.z);
        if (d > 1.1 && !w.set) { w.dance = 0; steer(w, x, z, 3.4, ring.dt, 0.4); if (t > INTRO + 5) w.set = 1; return; }
        w.set = 1; const e = Math.min(1, ring.dt * 4); p.x += (x - p.x) * e; p.z += (z - p.z) * e;
        const want = on && !stop && !up ? Math.atan2(-Math.sin(a) * dir, Math.cos(a) * dir) : up ? Math.atan2(YARD.x - p.x, YARD.z - p.z) + smoothstep(0.1, 0.9, ((bt / 4) % 1)) * TAU : Math.atan2(YARD.x - p.x, YARD.z - p.z);
        w.root.rotation.y += turn(w.root.rotation.y, want) * Math.min(1, ring.dt * (up ? 14 : 6));
        const D = on ? 1 : 0; w.dance = ease(w.dance, D, ring.dt, 4); w.hop = on ? Math.abs(Math.sin(bt * Math.PI)) * (up ? 0.3 : 0.17) : 0; w.roll = Math.sin(bt * Math.PI) * 0.09 * w.dance; w.tiltK = Math.sin(bt * Math.PI) * 0.22 * w.dance;
        if (w.q) w.rear = ease(w.rear, up ? 0.92 : 0, ring.dt, 6);
        if (t > INTRO + 22.6 && t < INTRO + 24) { const q = clamp01((t - INTRO - 22.7) / 1.0); w.hop = Math.sin(q * Math.PI) * 1.5; w.flip = smoothstep(0, 1, q) * TAU * (i % 2 ? 1 : -1); w.rear = 0; } else w.flip = 0;
        if (t > INTRO + 24 && w.arms) w.cheer = bump(clamp01((t - INTRO - 24) / 3.5), 0.1, 0.8);
      });
      hens.forEach((h, i) => { const a = i * 1.57 - ring.spin * 1.4, p = h.root.position; h.wake = 1; h.todo = []; const x = YARD.x + Math.cos(a) * 1.5, z = YARD.z + Math.sin(a) * 1.5; if (Math.hypot(x - p.x, z - p.z) > 0.5) steer(h, x, z, 3, ring.dt, 0.4); else { p.x = ease(p.x, x, ring.dt, 5); p.z = ease(p.z, z, ring.dt, 5); face(h, YARD.x, YARD.z, ring.dt); } if (on) { h.hop = Math.abs(Math.sin(bt * Math.PI)) * 0.25; h.flap = 0.35; } else h.hop = h.flap = 0; });
      if (on && Math.floor(bt) > said) { said = Math.floor(bt); for (const w of [...flock, ...horses, dog, cat, ...ducks, rooster]) if ((said + (w.i || 0)) % 2) { w.bop = 1; w.wake = Math.max(w.wake, 0.6); } scare.freeze = 0; scare.groove = 3; dust(YARD.x + (Math.random() - 0.5) * 7, YARD.z + (Math.random() - 0.5) * 7, 3, 0.8); if (said % 4 === 0) notes(dancers[(said / 4) % 10].body, 6); }
      if (t > INTRO + 24 && t < INTRO + 26 && Math.random() < 0.6) hot.emit(3, YARD.x + (Math.random() - 0.5) * 8, 5.5, YARD.z + (Math.random() - 0.5) * 7, { color: PARTY, speed: 0.6, up: 0, size: 0.12, life: 2.4, g: 1.5 });
    }, () => {
      party = doorA.barn = doorA.house = 0; hens.forEach((h) => { h.hop = h.flap = 0; h.wait = 0.5; });
      dancers.forEach((w) => { w.dance = w.hop = w.flip = w.rear = w.roll = w.tiltK = w.set = 0; if (w.arms) w.cheer = 0; w.wait = 0.4 + Math.random(); });
      pigs.forEach((w) => { w.todo = [go(-10.6, 0.5, 2.4), go(-12.9, 0.7, 2.4)]; }); pip.todo = [go(-3.4, 5.6, 2.6), go(-6.4, 7.4, 2.6), go(-7.9, 9.6, 2.6), hop(-9.7, 0.21, 10.4, 0.6)]; for (const w of folk) w.in = isNight ? 0 : 1; if (isNight) folk.forEach(homeward);
    });
  }
  const ring = { spin: 0, dt: 0 };
  function homeward(w) { w.todo = w.gy !== null ? [hop(-8.0, 0, 9.6, 0.6), go(-6.0, 7.2, 3), go(-3.4, 5.2, 3)] : []; w.todo.push(go(-1.5, -3.6, 3), go(1.6, -4.8, 3), go(2.6, -6.4, 3), go(9.6, -6.6, 3), act(() => { doorA.house = 1; }), go(HOUSE.x, HOUSE.z + 3.3, 2), act(() => { w.in = 0; }), stay(0.7), act(() => { if (!sched.has('house')) doorA.house = 0; })); }
  function outdoors(w) { if (w.out > 0.5 && !w.todo.length) return; if (w.out < 0.5) w.root.position.set(HOUSE.x, 0, HOUSE.z + 3.3); w.in = 1; w.gy = null; w.todo = [go(9.4, -6.6, 3), go(2.6, -6.3, 3), go(1.6, -4.7, 3), go(-2, -3.4, 3)]; if (w === pip) w.todo.push(go(-3.4, 5.6, 3), go(-6.4, 7.4, 3), go(-7.9, 9.6, 3), hop(-9.7, 0.21, 10.4, 0.6)); }

  // ---------------------------------------------------------- everybody's day, one step at a time
  for (const w of folk) w.in = 1;
  pip.root.position.set(-9.7, 0.21, 10.4); pip.gy = 0.21; pip.px = -9.7; pip.pz = 10.4;
  const COWS = [-7.6, -0.6, 3.0, 7.6], PIGS = [-17.0, -12.8, -1.6, 2.7], YARDS = [-11.0, -8.0, -4.0, 0.2];
  let first = true, frame = 0, nextCrow = 16, nextFox = 5, nextGoat = 6, nextPet = 4, meadowT = 0;
  function brains(t, dt) {
    const dancing = sched.has('dance');
    for (const w of cows) if (!dancing && !errand(w, dt)) { if (w.sleep > 0.3 || sched.has('leap' + walkers.indexOf(w))) rest(w, dt); else roam(w, dt, COWS, 0.75); }
    for (const w of pigs) { w.mud = Math.max(0, w.mud - dt * 0.012); if (errand(w, dt) || dancing) continue; if (w.sleep > 0.3) rest(w, dt); else roam(w, dt, PIGS, 0.9); }
    // mare and foal: amble, stop, and now and then a good gallop
    HR.fast = Math.max(0, HR.fast - dt); const still = sched.has('rear') || horses[0].sleep > 0.4, trot = smoothstep(0.1, 0.4, Math.sin(t * 0.21 + 1));
    HR.v = ease(HR.v, still ? 0 : HR.fast > 0.6 ? 5.6 : trot * 1.5, dt, 2); HR.th += (HR.v * dt) / PAD.rx;
    horses.forEach((w, i) => { const a = HR.th - i * 1.75, R = i ? 0.94 : 1; w.root.position.x = PAD.x + Math.cos(a) * PAD.rx * R; w.root.position.z = PAD.z + Math.sin(a) * PAD.rz * R; w.root.rotation.y = Math.atan2(-Math.sin(a) * PAD.rx, Math.cos(a) * PAD.rz) + 0.12; w.wantGraze = HR.v < 0.25 && !still && Math.sin(t * 0.33 + i * 2) > -0.3 ? 1 : 0; });
    stepFlock(t, dt); errand(dog, dt);
    // the goat has plans
    if (!errand(goat, dt) && !dancing) { if (goat.sleep > 0.3) rest(goat, dt); else { roam(goat, dt, [-3.4, -0.6, -4.4, -0.5], 1.1); if ((nextGoat -= dt) < 0) { nextGoat = 12 + Math.random() * 10; if (goatMood++ % 2 || !eatWashing()) climb(); } } }
    if (!errand(cat, dt)) { rest(cat, dt); cat.wag = 0.12; }
    // hens scratch about; chicks follow the hen in front
    if (!dancing) hens.forEach((h) => { if (errand(h, dt)) { h.flap = h.todo.length && h.todo[0].k === 'go' ? 0.3 : 0; h.peck = ease(h.peck, h.todo.length && h.todo[0].k === 'stay' ? Math.max(0, Math.sin(t * 9 + h.i)) : 0, dt, 12); return; } h.flap = sched.has('egg' + h.i) ? h.flap : 0; if (h.sleep > 0.3) { rest(h, dt); h.peck = 0; } else { roam(h, dt, [-11.6, -8.6, -4.1, -0.4], 0.9, 0); h.peck = ease(h.peck, h.wait > 0.5 && Math.sin(t * 0.9 + h.i * 2) > -0.2 ? Math.max(0, Math.sin(t * 8 + h.i * 1.7)) : 0, dt, 14); } });
    let lead = hens[0];
    chicks.forEach((c) => { c.out = ease(c.out, c.in, dt, 5); c.hopT = Math.max(0, (c.hopT || 0) - dt * 1.4); c.hop = Math.sin(c.hopT * Math.PI) * 0.7; if (!c.in) return; if (c.todo.length) errand(c, dt); else { const p = lead.root.position, d = near(p, c.root.position.x, c.root.position.z), gap = lead === hens[0] ? 0.62 : 0.42; if (d > gap) steer(c, p.x, p.z, Math.min(3.2, 0.7 + d * 1.6), dt, 0.3); else rest(c, dt); c.peck = d < gap + 0.1 ? Math.max(0, Math.sin(t * 10 + c.i * 2)) * 0.8 : 0; } lead = c; });
    // people
    if (!dancing) for (const w of folk) {
      if (errand(w, dt)) { w.scatter = ease(w.scatter, 0, dt, 5); continue; }
      if (w.gy !== null || w.out < 0.5) { rest(w, dt); if (w === pip) face(w, -11.7, 8.9, dt, 3); continue; }
      if (w === tansy) { // a handful for the hens
        const h = hens[(Math.floor(t / 9)) % 4].root.position; w.pause = (w.pause || 0) - dt;
        if (w.pause < 0) { steer(w, clampR(h.x + 1.5, -10, -6.5), clampR(h.z + 0.6, -4.2, 0.4), 1.3, dt); if (w.sp < 0.25) w.pause = 5; w.scatter = ease(w.scatter, 0, dt, 5); } else { rest(w, dt); face(w, h.x, h.z, dt, 3); w.scatter = ease(w.scatter, 1, dt, 3); if (Math.random() < dt * 5) { const a = w.root.rotation.y; fx.emit(2, w.root.position.x + Math.sin(a) * 0.6, 1.1, w.root.position.z + Math.cos(a) * 0.6, { color: ['#ffe08a', '#f0c050'], speed: 0.9, up: 1.2, size: 0.05, life: 0.7, g: 6 }); } }
      } else if (w === wren) { // goes round the animals, saying hello to each
        nextPet -= dt; const pals = [cows[2], cows[0], goat, cows[1], hens[0]], q = pals[w.pal || 0], p = q.root.position, d = near(p, w.root.position.x, w.root.position.z);
        if (q.gy !== null || q.todo.length || nextPet < -14) { w.pal = ((w.pal || 0) + 1) % 5; nextPet = 1; }
        if (d > q.rad + 0.75) { steer(w, p.x, p.z, 1.9, dt, 0.5); w.scatter = ease(w.scatter, 0, dt, 5); } else { rest(w, dt); face(w, p.x, p.z, dt, 5); w.scatter = ease(w.scatter, 0.8, dt, 4); q.wait = Math.max(q.wait, 0.8); q.wantGraze = 0; if (Math.random() < dt * 2.2) hot.emit(1, p.x, 1.2 + q.rad, p.z, { color: LOVE, speed: 0.3, up: 1.2, size: 0.12, life: 1.1, g: -0.4 }); if (nextPet < -4) { nextPet = 0.5; w.pal = ((w.pal || 0) + 1) % 5; } }
        if (FL.mode === 'in' && FL.t < 3) w.cheer = bump(clamp01(FL.t / 3), 0.1, 0.8);
      }
    }
    for (const w of folk) { w.out = first ? w.in : ease(w.out, w.in, dt, 6); w.wave = Math.max(0, w.wave - dt * 0.5); }
    if ((frame & 1) === 0) crowd();
    for (const w of walkers) { if (w.fixed || w.gy !== null || w.kind === 'horse' || w.kind === 'duck' || w.kind === 'duckling' || w.out < 0.5) continue; if (w.kind === 'sheep') { avoid(w.root.position, 0.55, 'pen'); continue; } avoid(w.root.position, w.rad * 0.55, w.kind === 'pig' ? 'sty' : w.kind === 'dog' ? 'pen' : ''); if (w.kind === 'pig' && !w.todo.length && !dancing) { const p = w.root.position; p.x = clampR(p.x, -17.6, -12.6); p.z = clampR(p.z, -1.7, 2.8); } }
    stepFox(t, dt);
  }
  const FOXGAP = 2.7, SNEAK = [[0.4, 13.8], [0.3, 8.2], [-1.2, 5.2], [-4.4, 1.6], [-8.4, 0.4], [-11.0, -2.6]];
  function stepFox(t, dt) { // tiptoe, stop, listen, tiptoe... and off like a rocket when the owl speaks
    const f = fox, gone = !isNight && !f.todo.length;
    if (gone || (!f.in && (nextFox -= dt) > 0)) { f.out = 0; f.in = 0; f.sneak = 0; f.root.scale.setScalar(TINY); f.root.position.y = -9; f.px = f.root.position.x; f.pz = f.root.position.z; if (gone) nextFox = 4; return; }
    if (!f.in) { f.in = 1; f.sneak = 1; f.root.position.set(2.0, 0, 17.8); f.px = 2; f.pz = 17.8; f.todo = SNEAK.flatMap(([x, z], i) => [go(x, z, 0.95), stay(1.1, (k) => { f.look = Math.sin(k * TAU) * 0.8; })]); f.todo.push(act(() => { f.look = 0; hoot(); }), stay(0.8, () => { f.crouch = 0; }), act(bolt)); }
    f.out = ease(f.out, f.in, dt, 5); f.root.scale.setScalar(f.s * Math.max(TINY, f.out)); errand(f, dt);
    const e = f.todo[0], p = f.root.position;
    if (f.gy === null && e && e.k === 'go') { // round the cows, not through them; and if a place can't be reached, try the next
      let skip = false;
      for (const c of cows) { const q = c.root.position, dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz) || 1; if (Math.hypot(e.x - q.x, e.z - q.z) < FOXGAP + 0.3) skip = true; if (d < FOXGAP) { const k = Math.min(FOXGAP - d, dt * 7) / d, side = (e.x - p.x) * -dz + (e.z - p.z) * dx < 0 ? -0.6 : 0.6; p.x += (dx - dz * side) * k; p.z += (dz + dx * side) * k; } }
      const left = Math.hypot(e.x - p.x, e.z - p.z); if (f.aim !== e || left < f.best - 0.15) { f.aim = e; f.best = left; f.slow = 0; } else if ((f.slow += dt) > 1.3) skip = true;
      if (skip) f.todo.shift();
    }
    if (f.sneak && Math.sin(f.phase * TAU * 2) > 0.95 && f.v > 0.3 && !f.trod) { f.trod = 1; audio.play('fm_tip', f.root.position, 0.4, 0.9 + Math.random() * 0.2); } else if (Math.sin(f.phase * TAU * 2) < 0) f.trod = 0;
  }
  function bolt() { const f = fox; f.sneak = 0; f.look = 0; f.crouch = 0; audio.play('fm_yelp', f.root.position, 0.8); leap(f, 0.9, 0.5); f.todo = [stay(0.4), go(-6, 1.2, 5.5), go(-1.6, 5.0, 5.5), go(0.2, 8.4, 5.5), go(0.8, 13.6, 5.5), go(2.2, 18.5, 5.5), act(() => { f.in = 0; nextFox = 17 + Math.random() * 8; f.out = 0; })]; }
  function poses(t, dt) {
    for (const w of walkers) { w.wake = Math.max(0, w.wake - dt * 0.22); const s = w.kind === 'fox' || w.kind === 'dog' && FL.mode !== 'in' || w.kind === 'sheep' && FL.mode !== 'in' || w.kind === 'kid' || w.kind === 'gran' || w.todo.length ? 0 : sleepy * (1 - smoothstep(0, 0.4, w.wake)); w.sleep = first ? s : ease(w.sleep, s, dt, 1.6); }
    for (const w of walkers) {
      if (w.q) { if (w.kind === 'fox' && !w.in) continue; poseQuad(w, t, dt); } else if (w.arms) posePerson(w, t, dt); else if (w.kind === 'duck' || w.kind === 'duckling') continue; else poseBird(w, t, dt);
    }
    fox.crouch = fox.sneak ? 0.35 + 0.2 * Math.sin(t * 3) : 0;
    // cat: sits and washes, unless busy
    // sheep: fleece swells or is not there
    let recolour = false;
    for (const s of flock) { const f = 1 + s.floof; s.body.userData.s = [f, f, 1 + s.floof * 0.75]; if ((s.floof < -0.01) !== !!s.pink || s.floof < 0) { s.pink = s.floof < -0.01; woolMesh.setColorAt(s.i, tint.copy(WOOL[s.i]).lerp(SKIN, clamp01(-s.floof / 0.35))); recolour = true; } }
    if (recolour) woolMesh.instanceColor.needsUpdate = true;
    for (const w of pigs) { const k = Math.round(w.mud * 20); if (k !== w.mk) { w.mk = k; tint.copy(PINK[w.i]).lerp(MUDC, Math.min(0.85, w.mud)); pigBody.setColorAt(w.i, tint); pigHead.setColorAt(w.i, tint); pigBody.instanceColor.needsUpdate = pigHead.instanceColor.needsUpdate = true; } }
    // ducks: a lazy figure of eight, ducklings strung out behind; bottoms up for the ballet
    ducks.forEach((d, i) => {
      d.th += dt * 0.16 * (1 - d.sleep) * (1 + (swim ? 5 * (1 - d.dunk) : 0)); d.bop = Math.max(0, (d.bop || 0) - dt * 3.4); const p = d.root.position, a = d.th, A = 1.35 * swim, sx = POND.x - 0.2 + Math.cos(a) * 1.9 * (1 - i * 0.3), sz = POND.z - 0.3 + Math.sin(a * 2 + i) * 1.15, x = lerp(sx, POND.x - 0.8 + Math.cos(t * 1.6 + i * Math.PI) * A, swim), z = lerp(sz, POND.z + Math.sin(t * 1.6 + i * Math.PI) * A, swim), dx = x - p.x, dz = z - p.z;
      p.x = x; p.z = z; p.y = WATER_Y + 0.03 + Math.sin(t * 2 + i) * 0.02 + Math.sin(d.bop * Math.PI) * 0.2; if (Math.hypot(dx, dz) > dt * 0.03) d.root.rotation.y += turn(d.root.rotation.y, Math.atan2(dx, dz)) * Math.min(1, dt * 3); d.body.rotation.x = d.dunk * (2.5 + Math.sin(t * 13) * 0.12) + (Math.sin(t * 0.5 + i * 3) > 0.86 && !d.sleep ? 0.9 : 0) * (1 - d.dunk); d.body.position.y = 0.1 + d.dunk * 0.25; for (const o of d.wings) o.rotation.z = o.scale.x * (Math.sin(d.bop * Math.PI) * 1.2 + Math.abs(Math.sin(t * 16)) * d.dunk * 0.4);
    });
    let lead = ducks[0]; ducklings.forEach((d) => { const p = d.root.position, l = lead.root.position, dx = l.x - p.x, dz = l.z - p.z, q = Math.hypot(dx, dz) || 1, gap = lead === ducks[0] ? 0.72 : 0.42, s = Math.max(0, q - gap) * Math.min(1, dt * 4); p.x += (dx / q) * s; p.z += (dz / q) * s; if (q > 0.1) d.root.rotation.y += turn(d.root.rotation.y, Math.atan2(dx, dz)) * Math.min(1, dt * 6); p.y = WATER_Y + 0.02 + Math.abs(Math.sin(t * 5 + d.i)) * 0.03; d.root.scale.setScalar(d.s); d.body.rotation.z = Math.sin(t * 6 + d.i) * 0.08; d.body.rotation.x = swim > 0.5 ? Math.sin(t * 6 + d.i) * 0.5 : 0; lead = d; });
    poseScarecrow(t, dt);
    for (const n of eyes) { const u = n.userData, z = u.w ? u.w.sleep || 0 : 0, b = u.w === scare ? 1 : (t * 0.23 + u.phase * 0.37) % 1 > 0.965 ? 0.1 : 1; u.s[1] = u.r * Math.max(0.08, Math.min(b, 1 - z)); u.s[0] = u.s[2] = u.r * (u.w && u.w.nodK < -0.1 ? 1.2 : 1); }
  }
  function poseScarecrow(t, dt) { // eight seconds of wild abandon, eight of standing about looking like a scarecrow
    const s = scare; s.freeze = Math.max(0, s.freeze - dt); s.groove = ease(s.groove, s.freeze > 0 || (!sched.has('dance') && t % 17 > 9) ? 0 : 1, dt, s.freeze > 0 ? 40 : 3.5);
    const G = Math.min(1, s.groove), b = clockT * Math.PI * 2, still = 1 - G;
    scRoot.position.y = 0.95 + Math.abs(Math.sin(b * 0.5)) * 0.24 * G; scRoot.rotation.y = 0.35 + Math.sin(b * 0.25) * 0.9 * G;
    s.body.rotation.set(Math.sin(b * 0.5) * 0.12 * G, 0, Math.sin(b * 0.5) * 0.24 * G);
    ARM(s, -1, Math.sin(b * 0.5) * 0.9 * G, lerp(1.45, 1.5 + Math.sin(b * 0.5) * 1.1, G)); ARM(s, 1, -Math.sin(b * 0.5) * 0.9 * G, lerp(1.45, 1.5 - Math.sin(b * 0.5) * 1.1, G));
    s.legs2.forEach((o, i) => { o.rotation.x = Math.sin(b * 0.5 + i * Math.PI) * 0.85 * G; o.rotation.z = (i ? 1 : -1) * (0.06 + Math.abs(Math.cos(b * 0.5)) * 0.4 * G); });
    s.head.rotation.set(0.12 * still, s.freeze > 0 ? Math.sign(Math.sin(t * 5)) * 0.35 * smoothstep(3.2, 2.6, s.freeze) : Math.sin(b * 0.25) * 0.4 * G, 0.22 * still + Math.sin(b * 0.5) * 0.35 * G); s.hat.position.y = 0.36 + Math.abs(Math.sin(b * 0.5)) * 0.14 * G;
  }
  function things(t, dt) { // doors, washing, vegetables, pumpkin, mill, lid, owl
    const open = (i, a) => { doors[i].rotation.y = ease(doors[i].rotation.y, a, dt || 1, first ? 1e3 : 6); };
    const ajar = Math.max(doorA.barn, lamp > 0.55 ? 0.42 : 0); open(0, -1.9 * ajar); open(1, Math.PI + 1.9 * ajar); open(2, -1.5 * doorA.house); open(3, doorA.gate > 0.5 ? -Math.PI + 0.25 : -Math.PI / 2);
    washing.forEach((o, i) => {
      const u = o.userData; if (u.back > 0) { u.back -= dt; if (u.back <= 0) u.there = 1; }
      if (goat.eating === i && i < 4) { goat.head.getWorldPosition(wp); goat.head.getWorldDirection(wq); u.k = ease(u.k, 0.02, dt, 1.6); o.position.set(wp.x + wq.x * 0.5, wp.y - 0.1, wp.z + wq.z * 0.5); o.rotation.set(Math.sin(t * 20) * 0.3, goat.root.rotation.y, 0); } else if (i < 4) { u.k = ease(u.k, u.there, dt, 3); o.position.copy(u.home); o.rotation.set(Math.sin(t * 1.9 + i) * 0.12 - gust * (1.3 + Math.sin(t * 13 + i) * 0.2), 0, 0); }
      o.scale.setScalar(Math.max(TINY, u.k));
    });
    greens.forEach((o) => { const u = o.userData; if (u.hop < 0) return; if (u.wait > 0) { u.wait -= dt; return; } u.hop += dt; const k = u.hop / 1.0, two = u.hop > 1 ? Math.max(0, Math.sin((u.hop - 1) / 0.5 * Math.PI)) * 0.5 : 0; o.position.y = u.y + (k < 1 ? Math.sin(k * Math.PI) * 1.5 : two); o.rotation.x = k < 1 ? k * TAU : 0; if (u.hop > 1.5) { u.hop = -1; o.position.y = u.y; o.rotation.x = 0; } });
    pumpR = ease(pumpR, PS[pStage], dt, 5); pWob = Math.max(0, pWob - dt * 0.9); const wb = Math.sin(t * 17) * pWob * 0.13; pumpkin.scale.set(pumpR * (1 + wb), pumpR * (1 - wb), pumpR * (1 + wb)); pumpkin.position.y = 0.1 + pumpR * 0.7 * (1 - wb);
    cap.position.set(MILL.x, 7.9 + hover, MILL.z); cap.rotation.y = MILL_RY + (hover > 0.05 ? Math.sin(t * 2) * 0.12 : 0); cap.rotation.z = hover * Math.sin(t * 3) * 0.05; spun += (first ? 0 : spin + (party ? 1 : 0)) * dt; cap.updateMatrix(); sails.position.set(0, 0.45, 1.75).applyMatrix4(cap.matrix); sails.rotation.set(0, cap.rotation.y, 0); sails.rotation.order = 'YXZ'; sails.rotation.z = -spun;
    lid.position.set(SILO.x, 7.7 + lidUp, SILO.z); lid.rotation.z = Math.sin(t * 9) * 0.12 * clamp01(lidUp);
    const on = lamp > 0.55; owl.visible = owlHead.visible = on; if (on) { owl.position.set(BARN.x + 0.15, 4.9, FZ + 0.36); owlHead.position.set(BARN.x + 0.15, 5.78 + Math.sin(t * 1.3) * 0.015, FZ + 0.38); owlHead.rotation.y = owlSpin || Math.sin(Math.sin(t * 0.4) * 3) * 1.1; }
  }
  const MILL_RY = -0.55; let spun = 0.4;

  // ---------------------------------------------------------- taps: invisible proxies on the skeletons
  const items = [], proxies = [], PN = {};
  function target(name, act2, parent, geom, { small = false, x = 0, y = 0, z = 0, on = null } = {}) { const m = new THREE.Mesh(geom, proxyMat); m.position.set(x, y, z); parent.add(m); m.userData.item = { name, act: act2, small, obj: m, on }; items.push(m.userData.item); proxies.push(m); return m; }
  const B = (x, y, z) => new THREE.BoxGeometry(x, y, z), S = { small: true };
  for (const w of walkers) {
    const box = { cow: ['fm_cow', () => moo(w), 1.5, 2.2, 3.4, 1.4], horse: ['fm_horse', () => gallop(w), 1.3, 2.9, 3.2, 1.9], pig: ['fm_pig', () => wallow(w), 1.2, 1.4, 2.0, 0.8], sheep: ['fm_sheep', () => floof(w), 1.2, 1.4, 1.7, 0.9], goat: ['fm_goat', cheeky, 1.0, 1.9, 1.8, 1.1], dog: ['fm_dog', goodDog, 1.0, 1.4, 1.6, 0.8], cat: ['fm_cat', pounce, 0.9, 1.2, 1.2, 0.5], fox: ['fm_fox', bolt, 1.0, 1.2, 1.6, 0.5], hen: ['fm_hen', () => layEgg(w), 0.9, 1.2, 1.1, 0.5], rooster: ['fm_rooster', () => crow(), 1.0, 1.3, 1.1, 0.5], chick: ['fm_hen', () => { audio.play('fm_peep', w.root.position); w.hopT = 1; joinBand('hen', w); }, 0.9, 1.0, 0.9, 0.4], duck: ['fm_duck', () => waterBallet(w), 1.1, 1.3, 1.4, 0.4], duckling: ['fm_duck', () => waterBallet(ducks[0]), 0.9, 1.0, 0.9, 0.4], gran: ['fm_people', () => hello(w), 0.9, 2.2, 0.9, 1.05], kid: ['fm_people', () => hello(w), 1.0, 2.4, 1.0, 1.1] }[w.kind];
    target(box[0], box[1], w.root, B(box[2], box[3], box[4]), { ...S, y: box[5], on: () => w.out > 0.5 });
  }
  target('fm_people', () => hello(farmer), trTilt, B(0.9, 1.3, 0.8), { ...S, y: 2.1, z: -0.6 }); target('fm_tractor', turbo, TR, B(2.2, 2.0, 3.6), { ...S, y: 1.1, z: 0.3 }); target('fm_tractor', turbo, TOOL, B(2, 1.3, 1.4), { y: 0.7 });
  target('fm_scarecrow', caught, rig, B(1.7, 2.4, 0.9), { ...S, x: CROW.x, y: 1.5, z: CROW.z });
  target('fm_barn', dance, rig, B(8, 6.6, 7), { x: BARN.x, y: 3.3, z: BARN.z }); target('fm_silo', grainBurst, rig, new THREE.CylinderGeometry(1.7, 1.7, 9.2, 10), { x: SILO.x, y: 4.6, z: SILO.z }); target('fm_owl', hoot, rig, B(1.5, 1.6, 0.8), { ...S, x: BARN.x, y: 5.4, z: FZ + 0.3, on: () => lamp > 0.55 });
  target('fm_house', dinnerBell, rig, B(6.6, 6.2, 5.4), { x: HOUSE.x, y: 3.1, z: HOUSE.z }); target('fm_windmill', windy, rig, new THREE.CylinderGeometry(1.5, 2.1, 9, 9), { x: MILL.x, y: 4.8, z: MILL.z }); target('fm_windmill', windy, rig, B(7, 7, 0.5), { x: MILL.x - 0.9, y: 8.4, z: MILL.z + 1.5 });
  target('fm_rooster', () => crow(), rig, B(2.5, 2.4, 2), { x: COOP.x, y: 1.3, z: COOP.z }); target('fm_goat', cheeky, rig, B(3.6, 2.2, 1.6), { x: -1.2, y: 1.0, z: -6.2 }); target('fm_goat', cheeky, rig, B(4, 1.6, 0.5), { x: 4.7, y: 1.7, z: LINE.z });
  target('fm_pumpkin', growPumpkin, pumpkinNode(), new THREE.SphereGeometry(1.1, 8, 6), S); target('fm_veg', () => vegHop({ x: VEG.x, z: VEG.z }), rig, B(5.2, 0.9, 3.1), { x: VEG.x, y: 0.4, z: VEG.z });
  function pumpkinNode() { const o = node(rig, PUMP.x, 0.5, PUMP.z); PN.o = o; return o; }
  TREES.forEach(([x, z, h, s], i) => { const y = heightAt(x, z); target('fm_tree', () => shakeTree(i), rig, new THREE.SphereGeometry(1.15 * s, 7, 5), { x, y: y + h + 0.55 * s, z }); target('fm_tree', () => shakeTree(i), rig, new THREE.CylinderGeometry(0.5, 0.5, h, 6), { x, y: y + h / 2, z }); });

  const ray = new THREE.Raycaster();
  const px2 = (p, px, py) => { p.project(camera); return p.z >= 1 ? 1e9 : Math.hypot((p.x + 1) / 2 * window.innerWidth - px, (1 - p.y) / 2 * window.innerHeight - py); };
  const live = (it) => !it.on || it.on();
  function tap(px, py) {
    camera.updateMatrixWorld(); PN.o.scale.setScalar(Math.max(0.8, pumpR)); PN.o.position.y = pumpR * 0.75; rig.updateMatrixWorld(); group.updateMatrixWorld();
    ray.setFromCamera({ x: (px / window.innerWidth) * 2 - 1, y: 1 - (py / window.innerHeight) * 2 }, camera);
    const hits = ray.intersectObjects(proxies, false), land = ray.intersectObject(ground, false)[0], hit = hits.find((h) => live(h.object.userData.item));
    let item = hit && (!land || hit.distance < land.distance + 0.5) ? hit.object.userData.item : null;
    if (!item && !land && sunDisc.visible && px2(sunDisc.getWorldPosition(wp), px, py) < 60) { ctx.touched(); cycleTime(); return 'sun'; }
    const wet = land && pond(land.point.x, land.point.z) < 1.02;
    if (!item || !item.small) { // forgive a near miss on something small, more so when nothing else was hit
      let best = item ? 24 : 42; const wall = Math.min(item ? hit.distance : 1e9, land ? land.distance : 1e9);
      for (const it of items) { if (!it.small || !live(it)) continue; it.obj.getWorldPosition(wp); if (wall < wp.distanceTo(camera.position) - 3) continue; const d = px2(wp, px, py); if (d < best) { best = d; item = it; } }
    }
    if (item) { ctx.touched(); item.act(); return item.name; }
    if (land && land.distance >= 150) { // far off: something flutters up out of the hedges
      ctx.touched(); const p = land.point, k = land.distance / 150; audio.play('fm_rustle', null, 0.5); hot.emit(14, p.x, p.y + 1, p.z, { color: ['#ffffff', '#fff0c0'], speed: 5 * k, up: 9 * k, size: 0.75 * k, life: 2.2, g: 2, drag: 0.8, jitter: 4 }); return 'fm_ground';
    }
    if (land) {
      ctx.touched(); const p = land.point;
      if (wet) { pondSplash(p); return 'fm_pond'; }
      if (p.x > FIELD.x0 - 0.3 && p.x < FIELD.x1 + 0.3 && p.z > FIELD.z0 - 0.2 && p.z < FIELD.z0 + 10.3) { fieldWave(p); return 'fm_field'; }
      if (near(WALLOW, p.x, p.z) < 2.3) { audio.play('fm_splat', p, 0.8); spray(p.x, p.z, 18, 4, 1.8, MUDDY, 0.1); pigs.forEach((w) => { w.bop = 1; }); return 'fm_pig'; }
      bloom(p); return 'fm_ground';
    }
    ctx.touched(); shower(); return 'fm_sky';
  }

  // ---------------------------------------------------------- sounds
  const N = (n) => 440 * Math.pow(2, (n - 69) / 12), many = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
  const pluck = (s, at, n, vol = 0.5, dur = 0.5) => { s.tone({ at, dur, type: 'triangle', f: N(n), vol, attack: 0.003 }); s.tone({ at, dur: dur * 0.5, f: N(n + 12), vol: vol * 0.3, attack: 0.003 }); };
  const fiddle = (s, at, n, dur, vol) => { s.tone({ at, dur: dur + 0.03, type: 'sawtooth', f: [[0, N(n) * 0.985], [0.03, N(n)]], low: 2600, vib: [6, N(n) * 0.007], vol, env: [[0.025, 1], [dur * 0.75, 0.75], [dur + 0.02, 0]] }); s.tone({ at, dur: dur + 0.03, type: 'triangle', f: N(n) * 1.003, vol: vol * 0.7, env: [[0.02, 1], [dur + 0.02, 0]] }); };
  const brass = (s, at, n, dur, vol) => s.tone({ at, dur: dur + 0.05, type: 'sawtooth', f: [[0, N(n) * 0.96], [0.05, N(n)]], low: 1500, vol, env: [[0.04, 1], [dur * 0.8, 0.75], [dur + 0.04, 0]] });
  const voice = (s, at, dur, pts, vol, low, vib, env) => { for (const [m, v] of [[1, 1], [2.01, 0.35]]) s.tone({ at, dur, type: 'sawtooth', f: pts.map(([q, f]) => [q, f * m]), low, vib, vol: vol * v, env }); };
  const baa = (s, at, dur, f, vol) => { voice(s, at, dur, [[0, f * 0.92], [dur * 0.2, f * 1.06], [dur, f * 0.9]], vol, 1900, [8.5, f * 0.075], [[0.04, 1], [dur * 0.75, 0.8], [dur, 0]]); s.noise({ at, dur, f: f * 4, q: 1.4, vol: vol * 0.35, env: [[0.04, 1], [dur, 0]], flutter: [8.5, 0.6] }); };
  const oink = (s, at, f, vol) => { s.noise({ at, dur: 0.11, f: [[0, 420], [0.1, 900]], q: 1.6, vol, flutter: [42, 0.6], attack: 0.01 }); s.tone({ at: at + 0.09, dur: 0.14, type: 'sawtooth', f: [[0, f], [0.07, f * 1.7], [0.13, f * 1.1]], low: 1600, vol: vol * 0.9 }); };
  const quack = (s, at, f, dur, vol) => { s.tone({ at, dur, type: 'sawtooth', f: [[0, f * 1.12], [dur, f * 0.86]], low: 2400, vol, vib: [31, f * 0.05], env: [[0.012, 1], [dur * 0.6, 0.7], [dur, 0]] }); s.noise({ at, dur, f: 1250, q: 4, vol: vol * 0.8, env: [[0.012, 1], [dur, 0]] }); };
  const woof = (s, at, f, vol) => { s.tone({ at, dur: 0.16, type: 'sawtooth', f: [[0, f * 1.5], [0.05, f * 2], [0.15, f]], low: 1300, vol, env: [[0.01, 1], [0.08, 0.7], [0.155, 0]] }); s.noise({ at, dur: 0.13, f: 900, q: 0.8, vol: vol * 0.7 }); };
  const miaow = (s, at, f, dur, vol) => { s.tone({ at, dur, type: 'sawtooth', f: [[0, f * 0.8], [dur * 0.25, f * 1.08], [dur * 0.6, f], [dur, f * 0.72]], low: 2100, vib: [5.5, f * 0.012], vol, env: [[dur * 0.16, 1], [dur * 0.6, 0.75], [dur, 0]] }); s.tone({ at, dur, type: 'triangle', f: [[0, f * 1.6], [dur * 0.25, f * 2.16], [dur, f * 1.44]], vol: vol * 0.4, env: [[dur * 0.2, 1], [dur, 0]] }); };
  const REEL = [67, 71, 74, 71, 76, 74, 71, 69, 67, 69, 71, 67, 64, 62, 64, 0, 67, 71, 74, 71, 76, 79, 78, 76, 74, 71, 69, 71, 67, 0, 67, 0, 79, 0, 78, 76, 74, 76, 78, 74, 76, 0, 74, 71, 72, 71, 69, 0, 71, 72, 74, 76, 78, 79, 81, 78, 79, 74, 71, 69, 67, 0, 67, 0], REELB = [55, 52, 48, 55, 55, 48, 50, 55]; // our own; bar by bar the bass goes G E C G G C D G
  const SOUNDS = {
    fm_day: [15, 0.09, 0, (s) => { // a warm breeze, small birds, bees, somebody's cow a long way off
      s.noise({ dur: 15, type: 'lowpass', f: [[0, 380], [6, 640], [11, 420], [15, 380]], vol: 0.6, env: [[0, 0.8], [6, 1], [11, 0.7], [15, 0.8]] });
      s.tone({ dur: 15, type: 'sawtooth', f: [[0, 205], [5, 235], [9, 198], [15, 205]], low: 600, vib: [9, 5], vol: 0.05, env: [[0, 0.2], [5, 1], [8, 0.2], [15, 0.2]] });
      for (const [t, f, k] of [[1.2, 3100, 5], [4.4, 2500, 3], [6.9, 3400, 7], [10.2, 2700, 4], [12.6, 3000, 5]]) for (let i = 0; i < k; i++) s.tone({ at: t + i * 0.13, dur: 0.09, f: [[0, f + (i % 2) * 380], [0.08, f * 1.16 - (i % 3) * 160]], vol: 0.16 });
      voice(s, 8.4, 1.4, [[0, 120], [0.4, 165], [1.35, 118]], 0.07, 420, [5, 2], [[0.3, 1], [1.38, 0]]);
    }],
    fm_night: [12, 0.09, 0, (s) => { s.noise({ dur: 12, type: 'lowpass', f: 260, vol: 0.45, env: [[0, 1], [12, 1]] }); for (let t = 0.1; t < 11.6; t += 0.74) many(3, (i) => s.tone({ at: t + i * 0.05, dur: 0.04, f: 4050, vol: 0.2 })); for (const t of [2.1, 7.9]) { s.noise({ at: t, dur: 1.5, type: 'lowpass', f: [[0, 200], [1.4, 380]], vol: 0.45, env: [[0.8, 1], [1.45, 0]], flutter: [19, 0.6] }); s.noise({ at: t + 1.7, dur: 1.5, type: 'lowpass', f: [[0, 460], [1.4, 220]], vol: 0.3, env: [[0.3, 1], [1.45, 0]] }); } for (const t of [5.2, 5.75]) s.tone({ at: t, dur: 0.42, f: [[0, 370], [0.1, 395], [0.4, 350]], vol: 0.16, env: [[0.08, 1], [0.41, 0]] }); }],
    fm_dance: [31, 0.6, 0, (s) => { // three taps of the boot, then sixteen bars' worth of reel in twelve: A B A
      [1, 1.5, 2, 2.5].forEach((q) => { s.tone({ at: q + 1.6, dur: 0.16, f: [[0, 160], [0.12, 70]], vol: 0.7 }); s.noise({ at: q + 1.6, dur: 0.05, f: 1800, vol: 0.4 }); }); fiddle(s, 0.5, 62, 0.24, 0.16); fiddle(s, 0.8, 67, 0.24, 0.17); fiddle(s, 1.1, 71, 0.24, 0.18); fiddle(s, 1.4, 74, 0.8, 0.2);
      const E = 0.25, T0 = 4.6;
      for (let q = 0; q < 96; q++) { const i = q < 64 ? q : q - 64, n = REEL[i], at = T0 + q * E; if (n) fiddle(s, at + (q % 2 ? 0.012 : 0), n, REEL[(i + 1) % 64] ? 0.2 : 0.4, q % 4 ? 0.2 : 0.27); if (q >= 64 && n && q % 2 === 0) fiddle(s, at, n - (i % 8 < 4 ? 3 : 5), 0.2, 0.09);
        const b = REELB[Math.floor(i / 8)]; if (q % 4 === 0) { s.tone({ at, dur: 0.3, type: 'triangle', f: N(b - 12 + (q % 8 ? -5 : 0)), vol: 0.55 }); s.tone({ at, dur: 0.12, f: [[0, 120], [0.1, 55]], vol: 0.35 }); } if (q % 4 === 2) { [0, 4, 7].forEach((k, j) => s.tone({ at: at + j * 0.008, dur: 0.13, type: 'square', f: N(b + 12 + (b === 52 && k === 4 ? 3 : k)), low: 1700, vol: 0.07 })); s.noise({ at, dur: 0.07, f: 1500, q: 0.8, vol: 0.32, attack: 0.002 }); } }
      const e = T0 + 24; [67, 71, 74, 79].forEach((n, i) => fiddle(s, e + i * 0.07, n, 1.1 - i * 0.07, 0.2)); s.tone({ at: e, dur: 0.9, type: 'triangle', f: N(43), vol: 0.6 }); many(26, (i, r) => s.noise({ at: e + 0.25 + r * 1.6, dur: 0.04, f: 1300 + Math.random() * 900, q: 1, vol: 0.3 * (1.1 - r), attack: 0.001 })); s.tone({ at: e + 0.5, dur: 0.6, type: 'triangle', f: [[0, 500], [0.25, 950], [0.55, 640]], vol: 0.18 });
    }],
    // voices: the long ones for a tap, and short tuned ones (each on its own C) for the band
    fm_moo: [2.2, 0.7, 0.03, (s) => { voice(s, 0, 2.0, [[0, 118], [0.35, 172], [1.3, 158], [1.95, 104]], 0.6, 480, [5, 3], [[0.25, 0.7], [0.6, 1], [1.4, 0.85], [1.98, 0]]); s.tone({ at: 0.28, dur: 1.5, type: 'sawtooth', f: [[0, 172], [1.4, 122]], low: 1100, vol: 0.4, env: [[0.3, 1], [1.0, 0.7], [1.48, 0]] }); }],
    fm_b_cow: [0.6, 0.6, 0, (s) => { voice(s, 0, 0.52, [[0, N(48) * 0.93], [0.07, N(48)], [0.5, N(48) * 0.98]], 0.7, 560, [5, 1.5], [[0.05, 1], [0.35, 0.8], [0.51, 0]]); }],
    fm_oink: [1.1, 0.6, 0.05, (s) => { oink(s, 0, 210, 1); oink(s, 0.3, 235, 1); oink(s, 0.55, 190, 0.8); s.tone({ at: 0.8, dur: 0.24, type: 'sawtooth', f: [[0, 520], [0.1, 1150], [0.23, 700]], low: 2600, vol: 0.35 }); }],
    fm_b_pig: [0.3, 0.42, 0, (s) => { s.noise({ dur: 0.07, f: [[0, 480], [0.06, 900]], q: 1.6, vol: 0.7, flutter: [42, 0.6] }); s.tone({ at: 0.04, dur: 0.2, type: 'sawtooth', f: [[0, N(60) * 0.8], [0.04, N(60)], [0.19, N(60) * 0.97]], low: 1500, vol: 0.9 }); }],
    fm_neigh: [2.1, 0.55, 0.03, (s) => { s.tone({ dur: 1.7, type: 'sawtooth', f: [[0, 700], [0.22, 1250], [0.6, 1020], [1.2, 640], [1.65, 380]], low: 2600, vib: [11.5, 110], vol: 0.6, env: [[0.08, 1], [0.9, 0.8], [1.68, 0]] }); s.noise({ dur: 1.7, f: [[0, 2200], [1.6, 1100]], q: 1, vol: 0.3, env: [[0.08, 1], [1.68, 0]], flutter: [11.5, 0.6] }); s.noise({ at: 1.65, dur: 0.4, f: 420, q: 0.8, vol: 0.7, flutter: [27, 0.7], attack: 0.03 }); }],
    fm_b_horse: [0.16, 0.4, 0, (s) => { s.tone({ dur: 0.09, f: [[0, 900], [0.07, 620]], vol: 0.9, attack: 0.001 }); s.tone({ dur: 0.05, f: 1750, vol: 0.35, attack: 0.001 }); }],
    fm_baa: [1.3, 0.55, 0.04, (s) => baa(s, 0, 1.15, 330, 0.8)], fm_b_sheep: [0.55, 0.42, 0, (s) => baa(s, 0, 0.48, N(64), 0.8)],
    fm_meh: [1.2, 0.5, 0.05, (s) => { baa(s, 0, 0.38, 440, 0.7); baa(s, 0.48, 0.62, 470, 0.8); }], fm_b_goat: [0.3, 0.42, 0, (s) => baa(s, 0, 0.26, N(72), 0.8)],
    fm_bark: [0.9, 0.6, 0.05, (s) => { woof(s, 0, 230, 1); woof(s, 0.24, 250, 1); woof(s, 0.56, 215, 0.9); }], fm_yap: [0.3, 0.45, 0.08, (s) => woof(s, 0, 260, 1)], fm_b_dog: [0.22, 0.42, 0, (s) => woof(s, 0, N(55), 1)],
    fm_miaow: [1.1, 0.5, 0.05, (s) => miaow(s, 0, 640, 0.95, 0.8)], fm_b_cat: [0.62, 0.4, 0, (s) => { s.tone({ dur: 0.56, type: 'sawtooth', f: [[0, N(72) * 0.86], [0.09, N(72) * 1.01], [0.55, N(72) * 0.985]], low: 2000, vib: [5.5, 5], vol: 0.6, env: [[0.09, 1], [0.35, 0.7], [0.55, 0]] }); s.tone({ dur: 0.5, type: 'triangle', f: N(84), vol: 0.2, env: [[0.09, 1], [0.49, 0]] }); }],
    fm_bukbuk: [1.5, 0.5, 0.06, (s) => { [0, 0.17, 0.31, 0.43, 0.54].forEach((at, i) => s.tone({ at, dur: 0.09, type: 'sawtooth', f: [[0, 520 + i * 14], [0.04, 640], [0.085, 430]], low: 2000, vol: 0.6 })); s.tone({ at: 0.68, dur: 0.55, type: 'sawtooth', f: [[0, 560], [0.12, 1080], [0.35, 1000], [0.54, 620]], low: 2900, vib: [21, 30], vol: 0.7, env: [[0.05, 1], [0.35, 0.8], [0.54, 0]] }); }],
    fm_b_hen: [0.16, 0.4, 0, (s) => s.tone({ dur: 0.11, type: 'sawtooth', f: [[0, N(72) * 0.95], [0.03, N(72) * 1.18], [0.1, N(72) * 0.8]], low: 2300, vol: 0.9 })],
    fm_peep: [0.7, 0.4, 0.08, (s) => { for (const t of [0, 0.17, 0.4]) s.tone({ at: t, dur: 0.1, f: [[0, 3100], [0.04, 3900], [0.09, 3300]], vol: 0.8 }); }],
    fm_crow: [2.6, 0.55, 0.02, (s) => { [[0, 0.22, 520, 560], [0.27, 0.16, 640, 660], [0.48, 0.3, 700, 780], [0.84, 1.45, 880, 560]].forEach(([at, d, a, b]) => { s.tone({ at, dur: d, type: 'sawtooth', f: [[0, a * 0.86], [d * 0.2, a * 1.05], [d, b]], low: 3000, vib: [24, 18], vol: 0.6, env: [[0.03, 1], [d * 0.7, 0.8], [d * 0.99, 0]] }); s.noise({ at, dur: d, f: a * 2.6, q: 2, vol: 0.2, env: [[0.03, 1], [d, 0]] }); }); }],
    fm_b_rooster: [0.4, 0.36, 0, (s) => { s.tone({ dur: 0.34, type: 'sawtooth', f: [[0, N(72) * 0.9], [0.04, N(72)], [0.33, N(72) * 0.98]], low: 2800, vib: [23, 12], vol: 0.7, env: [[0.03, 1], [0.22, 0.8], [0.335, 0]] }); }],
    fm_quack: [1.0, 0.55, 0.05, (s) => { quack(s, 0, 330, 0.2, 0.9); quack(s, 0.26, 310, 0.17, 0.8); quack(s, 0.48, 290, 0.15, 0.7); quack(s, 0.68, 275, 0.14, 0.55); }], fm_b_duck: [0.3, 0.42, 0, (s) => quack(s, 0, N(60), 0.24, 0.9)],
    fm_hoot: [2.4, 0.5, 0.02, (s) => { for (const [at, d, f] of [[0, 0.32, 400], [0.62, 0.2, 385], [0.88, 0.2, 385], [1.2, 0.9, 400]]) { s.tone({ at, dur: d, f: [[0, f * 0.95], [d * 0.3, f * 1.03], [d, f * 0.9]], vib: [6, 6], vol: 0.8, env: [[0.05, 1], [d * 0.7, 0.8], [d * 0.98, 0]] }); s.noise({ at, dur: d, f: 700, q: 1, vol: 0.12 }); } }],
    fm_yelp: [0.6, 0.45, 0.05, (s) => { s.tone({ dur: 0.2, type: 'triangle', f: [[0, 700], [0.07, 1700], [0.19, 1000]], vol: 1 }); s.tone({ at: 0.27, dur: 0.16, type: 'triangle', f: [[0, 900], [0.06, 1500], [0.15, 900]], vol: 0.6 }); }],
    fm_tip: [0.12, 0.35, 0.05, (s) => s.tone({ dur: 0.09, type: 'triangle', f: N(74), vol: 0.8, attack: 0.002 })],
    fm_yoohoo: [0.9, 0.45, 0.04, (s) => { s.tone({ dur: 0.3, type: 'triangle', f: [[0, 520], [0.25, 700]], vib: [6, 8], vol: 0.8, env: [[0.05, 1], [0.29, 0]] }); s.tone({ at: 0.33, dur: 0.5, type: 'triangle', f: [[0, 560], [0.1, 540], [0.48, 420]], vib: [6, 8], vol: 0.8, env: [[0.04, 1], [0.35, 0.7], [0.49, 0]] }); }],
    fm_giggle: [1.1, 0.42, 0.05, (s) => { for (let i = 0; i < 6; i++) { const f = 640 + (i % 3) * 90 - i * 12; s.tone({ at: i * 0.15, dur: 0.12, type: 'triangle', f: [[0, f], [0.05, f * 1.35], [0.11, f]], vol: 0.8 }); } }],
    fm_eek: [0.6, 0.32, 0.08, (s) => { for (const t of [0.02, 0.22, 0.36]) s.tone({ at: t, dur: 0.12, f: [[0, 2300], [0.05, 3300], [0.11, 2500]], vol: 0.8 }); }],
    fm_burp: [0.7, 0.55, 0.06, (s) => { s.tone({ dur: 0.55, type: 'sawtooth', f: [[0, 110], [0.2, 150], [0.52, 78]], low: 520, vib: [24, 24], vol: 1, env: [[0.05, 1], [0.4, 0.8], [0.54, 0]] }); s.noise({ dur: 0.5, f: 380, q: 1.2, vol: 0.4, flutter: [24, 0.6] }); }],
    fm_rip: [0.6, 0.4, 0.06, (s) => s.noise({ dur: 0.45, f: [[0, 1500], [0.4, 3800]], q: 0.8, vol: 1, flutter: [44, 0.7], attack: 0.02 })],
    // machines, buildings, weather
    fm_toot: [1.1, 0.5, 0.01, (s) => { [[0, 0.13, 67], [0.17, 0.13, 67], [0.34, 0.2, 72], [0.6, 0.4, 69]].forEach(([t, d, n]) => { brass(s, t, n, d, 0.5); brass(s, t, n - 5, d, 0.35); }); }],
    fm_vroom: [4.4, 0.45, 0.02, (s) => { const e = [[0.2, 1], [3.2, 0.8], [4.3, 0]], f = [[0, 46], [0.5, 120], [3, 105], [4.3, 52]]; s.tone({ dur: 4.35, type: 'sawtooth', f, low: 420, vib: [15, 10], vol: 0.8, env: e }); s.noise({ dur: 4.35, type: 'lowpass', f: 500, vol: 0.5, env: e, flutter: [23, 0.7] }); s.noise({ at: 0.05, dur: 0.2, type: 'lowpass', f: 900, vol: 1, attack: 0.002 }); }],
    fm_whistle: [0.9, 0.35, 0.03, (s) => { s.tone({ dur: 0.3, f: [[0, 1500], [0.27, 2300]], vol: 0.8, env: [[0.04, 1], [0.25, 0.9], [0.29, 0]] }); s.tone({ at: 0.36, dur: 0.42, f: [[0, 2200], [0.15, 1650], [0.4, 2500]], vol: 0.8, env: [[0.03, 1], [0.35, 0.8], [0.41, 0]] }); }],
    fm_gate: [0.7, 0.45, 0.05, (s) => { s.tone({ dur: 0.35, type: 'sawtooth', f: [[0, 260], [0.3, 420]], low: 1500, vib: [19, 40], vol: 0.35 }); s.noise({ at: 0.36, dur: 0.12, type: 'lowpass', f: 1400, vol: 1, attack: 0.002 }); s.tone({ at: 0.36, dur: 0.16, f: [[0, 240], [0.13, 110]], vol: 0.8 }); }],
    fm_grain: [4.6, 0.55, 0.02, (s) => { many(7, (i) => s.noise({ at: i * 0.07, dur: 0.06, f: 700 + i * 60, q: 3, vol: 0.6 })); s.tone({ at: 0.5, dur: 0.35, f: [[0, 180], [0.3, 620]], vol: 0.8 }); s.noise({ at: 0.55, dur: 3.7, f: [[0, 2400], [3.5, 3600]], q: 0.7, vol: 0.55, env: [[0.2, 1], [2.8, 0.7], [3.65, 0]], flutter: [29, 0.5] }); many(50, (i, r) => s.tone({ at: 1.1 + r * 3.2, dur: 0.04, f: 1100 + Math.random() * 1200, vol: 0.16, attack: 0.001 })); }],
    fm_wind: [6.2, 0.5, 0.02, (s) => { s.noise({ dur: 6, f: [[0, 300], [1.4, 1000], [3.4, 850], [5.9, 260]], q: 1.1, vol: 0.9, env: [[1.1, 1], [3.9, 0.8], [5.95, 0]] }); for (let t = 0.7; t < 5; t += 0.16) s.noise({ at: t, dur: 0.11, type: 'lowpass', f: 420, vol: 0.5, attack: 0.03 }); s.tone({ at: 1.7, dur: 1.3, f: [[0, 260], [1.2, 780]], vib: [9, 14], vol: 0.28, env: [[0.2, 1], [1.28, 0]] }); s.tone({ at: 4.3, dur: 1.0, f: [[0, 780], [0.95, 240]], vib: [9, 14], vol: 0.28, env: [[0.1, 1], [0.98, 0]] }); }],
    fm_bell: [3.6, 0.45, 0, (s) => { for (let i = 0; i < 9; i++) [[1, 1], [2.76, 0.4], [5.4, 0.2]].forEach(([m, v]) => s.tone({ at: i * 0.24, dur: 0.7 / Math.sqrt(m), f: (i % 2 ? 784 : 880) * m, vol: 0.5 * v, attack: 0.002 })); }],
    fm_rain: [5.4, 0.45, 0.02, (s) => { s.noise({ dur: 5, type: 'highpass', f: 2700, vol: 0.32, env: [[0.8, 1], [3.6, 0.8], [4.95, 0]] }); many(80, (i, r) => s.tone({ at: 0.4 + r * 4, dur: 0.03, f: 1400 + Math.random() * 2600, vol: 0.14, attack: 0.001 })); [72, 76, 79, 84].forEach((n, i) => pluck(s, 3.3 + i * 0.16, n, 0.3, 0.9)); }],
    fm_twinkle: [2.8, 0.35, 0, (s) => [96, 91, 88, 93, 86, 84, 88, 79].forEach((n, i) => s.tone({ at: i * 0.23, dur: 1.0, f: N(n), vol: 0.3, attack: 0.003 }))],
    // small things
    fm_hooves: [6.6, 0.45, 0.02, (s) => { for (let t = 0; t < 6.2; t += 0.42) [0, 0.1, 0.2].forEach((o, i) => s.tone({ at: t + o, dur: 0.09, f: [[0, 210 - i * 18], [0.07, 90]], vol: (i === 2 ? 0.9 : 0.6) * (1 - smoothstep(4.6, 6.3, t)) + 0.01 })); }],
    fm_splat: [1.0, 0.7, 0.06, (s) => { s.tone({ dur: 0.25, f: [[0, 190], [0.2, 48]], vol: 1 }); s.noise({ dur: 0.4, type: 'lowpass', f: [[0, 2300], [0.35, 260]], vol: 1 }); many(11, (i, r) => s.tone({ at: 0.15 + r * 0.6, dur: 0.07, f: [[0, 170 + r * 200], [0.06, 420 + r * 200]], vol: 0.35 })); }],
    fm_splash: [1, 0.55, 0.1, (s) => { s.noise({ dur: 0.75, f: [[0, 2500], [0.7, 700]], q: 0.6, vol: 1 }); s.noise({ dur: 0.25, type: 'lowpass', f: 420, vol: 0.9 }); many(8, (i, r) => s.tone({ at: 0.12 + r * 0.6, dur: 0.09, f: [[0, 400 + r * 600], [0.08, 900 + r * 900]], vol: 0.3 })); }],
    fm_ballet: [5.2, 0.4, 0, (s) => { [72, 76, 79, 0, 77, 74, 71, 0, 72, 79, 84, 0, 81, 79, 76, 0, 77, 74, 72].forEach((n, i) => { if (n) pluck(s, i * 0.24, n, 0.5, 0.6); if (i % 4 === 0) pluck(s, i * 0.24, [48, 43, 45, 41, 48][i / 4], 0.5, 0.7); }); }],
    fm_thud: [0.5, 0.65, 0.08, (s) => { s.tone({ dur: 0.35, f: [[0, 125], [0.3, 40]], vol: 1, attack: 0.003 }); s.noise({ dur: 0.22, type: 'lowpass', f: [[0, 900], [0.2, 200]], vol: 0.6 }); }],
    fm_plop: [0.4, 0.5, 0.08, (s) => { s.tone({ dur: 0.14, f: [[0, 240], [0.12, 620]], vol: 0.9 }); s.tone({ at: 0.14, dur: 0.18, f: [[0, 170], [0.15, 70]], vol: 0.9 }); }],
    fm_pop: [0.4, 0.6, 0.06, (s) => { s.tone({ dur: 0.1, f: [[0, 420], [0.08, 1300]], vol: 1, attack: 0.001 }); s.noise({ dur: 0.16, f: 1500, q: 0.6, vol: 0.8, attack: 0.001 }); }],
    fm_rustle: [1.1, 0.45, 0.1, (s) => many(12, (i) => s.noise({ at: i * 0.07 + Math.random() * 0.03, dur: 0.17, f: 2800 + Math.random() * 2600, q: 0.8, vol: 0.75 * (1 - i / 14), attack: 0.03 }))],
    fm_apples: [1.7, 0.5, 0.04, (s) => many(6, (i) => { const t = 0.62 + i * 0.09; s.tone({ at: t, dur: 0.12, f: [[0, 330 + i * 25], [0.1, 180]], vol: 0.8 }); s.tone({ at: t + 0.42, dur: 0.08, f: [[0, 300 + i * 20], [0.07, 190]], vol: 0.35 }); })],
    fm_veg: [1.7, 0.45, 0.02, (s) => [60, 64, 67, 70, 72, 76, 79, 82].forEach((n, i) => { s.tone({ at: i * 0.1, dur: 0.12, f: [[0, N(n) * 0.7], [0.1, N(n) * 1.2]], vol: 0.7 }); s.tone({ at: 0.8 + i * 0.09, dur: 0.1, f: [[0, 260], [0.08, 120]], vol: 0.4 }); })],
    fm_bloom: [1.0, 0.35, 0.03, (s) => [79, 83, 86, 91, 95].forEach((n, i) => pluck(s, i * 0.07, n, 0.5, 0.5))],
    fm_freeze: [2.6, 0.45, 0, (s) => { s.noise({ dur: 0.22, f: [[0, 3200], [0.2, 600]], q: 2, vol: 0.9 }); [[1.0, 0.3, 76], [1.35, 0.2, 79], [1.6, 0.3, 77], [1.95, 0.45, 72]].forEach(([t, d, n]) => s.tone({ at: t, dur: d, f: N(n + 12), vib: [6, 14], vol: 0.35, env: [[0.04, 1], [d * 0.8, 0.8], [d * 0.98, 0]] })); }], // stops dead, then whistles as if nothing had happened
    fm_grow: [1.0, 0.55, 0, (s) => { s.tone({ dur: 0.65, type: 'triangle', f: [[0, 160], [0.6, 520]], vib: [14, 22], vol: 0.9, env: [[0.05, 1], [0.5, 0.8], [0.64, 0]] }); pluck(s, 0.6, 76, 0.5, 0.35); pluck(s, 0.68, 81, 0.5, 0.3); }],
    fm_prize: [5.2, 0.6, 0, (s) => { [[0.8, 0.14, 67], [0.96, 0.14, 67], [1.12, 0.3, 72], [1.48, 0.14, 71], [1.64, 0.3, 74], [2.0, 0.14, 76], [2.16, 1.2, 79]].forEach(([t, d, n]) => { brass(s, t, n, d, 0.34); brass(s, t, n - 5, d, 0.2); brass(s, t, n - 12, d, 0.2); }); many(60, (i, r) => s.noise({ at: 2.3 + r * 2.6, dur: 0.04, f: 1200 + Math.random() * 1000, q: 1, vol: 0.28 * (1.15 - r), attack: 0.001 })); for (let i = 0; i < 14; i++) s.noise({ at: i * 0.055, dur: 0.05, f: 1900, q: 0.8, vol: 0.12 + i * 0.02 }); }],
    fm_fanfare: [1.6, 0.5, 0, (s) => { [60, 64, 67, 72, 76, 79].forEach((n, i) => pluck(s, i * 0.08, n, 0.5, 0.9 - i * 0.05)); brass(s, 0.5, 72, 0.7, 0.2); brass(s, 0.5, 76, 0.7, 0.16); }],
    fm_burst: [2.6, 0.75, 0, (s) => { s.tone({ dur: 1.18, f: [[0, 90], [1.15, 480]], vib: [16, 30], vol: 0.6, env: [[0.2, 0.5], [1.1, 1], [1.17, 0]] }); s.tone({ at: 1.2, dur: 0.3, f: [[0, 260], [0.25, 50]], vol: 1, attack: 0.002 }); s.noise({ at: 1.2, dur: 0.5, type: 'lowpass', f: [[0, 3000], [0.4, 300]], vol: 1, attack: 0.002 }); many(20, (i, r) => s.tone({ at: 1.4 + r * 1.0, dur: 0.06, f: 300 + Math.random() * 500, vol: 0.22 })); }],
  };

  // ---------------------------------------------------------- lifecycle
  const pc = new THREE.Color();
  function nights(t, dt) {
    const snooze = sleepy > 0.6 && !sched.has('dance'); zeds.visible = snooze;
    if (snooze) { const yaw = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z), who = [cows[0], pigs[0], flock[2], horses[0]]; for (let i = 0; i < ZN; i++) { const w = who[i % 4], q = (t * 0.27 + (i >= 4 ? 0.5 : 0) + (i % 4) * 0.19) % 1, s = w.sleep > 0.7 ? 0.62 * smoothstep(0, 0.2, q) * (1 - smoothstep(0.75, 1, q)) : 0; w.head.getWorldPosition(wp); m4.makeRotationY(yaw).scale(wq.set(s + TINY, s + TINY, s + TINY)).setPosition(wp.x + Math.sin(q * 7) * 0.25 + q * 0.5, wp.y + 0.6 + q * 2.1, wp.z); zeds.setMatrixAt(i, m4); } zeds.instanceMatrix.needsUpdate = true; }
    let any = false;
    for (let i = 0; i < MET; i++) { const m = metS[i]; if (m.wait > 0) { m.wait -= dt; any = true; m4.makeScale(TINY, TINY, TINY); } else if (m.t < 1) { m.t += dt / 0.95; any = true; m.p.addScaledVector(m.d, dt * 150); const s = Math.sin(clamp01(m.t) * Math.PI); m4.compose(m.p, m.q, wq.set(s + TINY, s + TINY, 0.5 + s * 1.7)); } else m4.makeScale(TINY, TINY, TINY); meteors.setMatrixAt(i, m4); }
    meteors.visible = any; if (any) meteors.instanceMatrix.needsUpdate = true;
    if (flies.visible) { for (let i = 0; i < FLIES; i++) { const [x, y, z, s] = flySeed[i], on = Math.sin(t * 1.3 + s * 5) > -0.35; flyPos[i * 3] = x + Math.sin(t * 0.5 + s) * 1.1; flyPos[i * 3 + 1] = on ? y + Math.sin(t * 0.9 + s * 2) * 0.35 : -50; flyPos[i * 3 + 2] = z + Math.cos(t * 0.4 + s * 3) * 1.1; } flies.geometry.attributes.position.needsUpdate = true; }
  }
  const waterBase = water.geometry.attributes.position.array.slice(), WP = water.geometry.attributes.position;
  let nextPuff = 0;
  function animate(t, dt) {
    clockT += dt; ring.dt = dt;
    sched.update(dt); idle.update(dt);
    brains(t, dt); poses(t, dt); stepTractor(t, dt); stepEggs(dt); stepTrees(t, dt); things(t, dt);
    for (const b of field2) { const s = ease(b.scale.x, b.userData.up ? 1 : TINY, dt, 7); b.scale.setScalar(Math.max(TINY, s)); }
    if ((nextCrow -= dt) < 0) { nextCrow = 40 + Math.random() * 25; if (!isNight && !sched.busy()) crow(idle, 0.35); }
    if ((nextPuff -= dt) < 0) { nextPuff = 0.55; fx.emit(1, HOUSE.x - 1.9, 7.4, HOUSE.z - 0.6, { color: ['#ffffff', '#ece6ea'], speed: 0.15, up: 1.1, size: 0.3, life: 3, g: -0.15 }); }
    rig.updateMatrixWorld(); first = false;
  }
  const api = {
    group, presets: PRESETS,
    camera: { pos: [-1.5, 10.6, 32.5], target: [0, 4.0, 0], minDistance: 12, maxDistance: 40, maxPolarAngle: Math.PI / 2 - 0.06 },
    fog: { near: 70, far: 520, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['fm_day', 'fm_night'],
    joins: ['fm_cow', 'fm_pig', 'fm_horse', 'fm_sheep', 'fm_dog', 'fm_goat', 'fm_hen', 'fm_rooster', 'fm_duck', 'fm_cat', 'fm_fox', 'fm_owl', 'fm_people', 'fm_scarecrow', 'fm_tractor', 'fm_field', 'fm_barn', 'fm_house', 'fm_silo', 'fm_windmill', 'fm_pumpkin', 'fm_veg', 'fm_tree', 'fm_pond', 'fm_ground', 'fm_sky'],

    onLighting(cur) {
      const c = cur.colors, n = cur.nums;
      waterMat.color.copy(c.water); cloudsMat.color.copy(c.cloud); cloudsMat.emissive.copy(c.cloudGlow); eyeMat.color.copy(c.eyeC); fxTint.copy(c.fx); paneMat.color.copy(c.pane);
      groundMat.emissive.copy(c.mist); propMat.emissive.copy(c.mist).multiplyScalar(0.8); instMat.emissive.copy(c.mist); tintMat.emissive.copy(c.mist); wheatMat.color.copy(c.crop); lamp = n.lamp; sleepy = n.sleep;
      flies.visible = n.sleep > 0.05; flyMat.opacity = n.sleep * 0.95;
    },
    onTime(name) {
      const was = isNight; isNight = name === 'night'; audio.setBeds([isNight ? 'fm_night' : 'fm_day']); if (isNight) nextFox = 6;
      if (first) { if (isNight) { for (const w of folk) { w.in = w.out = 0; w.gy = null; w.root.position.set(HOUSE.x, 0, HOUSE.z + 3.3); w.px = HOUSE.x; w.pz = HOUSE.z + 3.3; } flock.forEach((s) => { s.root.position.set(PEN.x0 + 1.5 + (s.i % 4) * 1.15, 0, PEN.z0 + 1.6 + Math.floor(s.i / 4) * 1.9); s.px = s.root.position.x; s.pz = s.root.position.z; }); FL.mode = 'in'; FL.t = 8; doorA.gate = 0; dog.root.position.set(PEN.x0 - 1.1, 0, 10); } return; }
      if (isNight && !was && !sched.has('dance')) folk.forEach(homeward);
      if (!isNight && was) { folk.forEach(outdoors); if (FL.mode === 'in') FL.t = 9; crow(idle, 0.7); }
    },
    busy: () => sched.busy(),
    tap,
    reset() { pStage = 0; },

    update(dt, t) {
      animate(t, dt); stepBand(dt); stepField(t, dt); nights(t, dt);
      const full = sched.busy() || frame === 0; if (full || frame & 1) { push(); settle(crowd2.odd); settle(crowd2.legs); settle(crowd2.folk); settle(crowd2.eyes); settle(crowd2.still); } // at rest, every other frame
      if (rustling || frame === 0) settle(crowd2.crown); else settle(crowd2.crown, frame % crowns.length, crowns.length); // trees hardly stir: one a frame will do
      const L = Math.max(lamp, party * 0.8), fl = 0.94 + 0.06 * Math.sin(t * 2.3);
      soft.visible = L > 0.02; softMat.color.setScalar(L * fl * (0.8 + 0.35 * party + 0.3 * hearth)); beams.visible = lamp > 0.1; beamMat.color.setScalar(lamp * 0.9); beams.position.copy(TR.position); beams.rotation.y = TR.rotation.y;
      const beatK = party ? 0.35 * Math.max(0, Math.sin(clockT * TAU * 2)) * party : 0; bulbMat.color.setScalar(0.55 + 0.75 * L + beatK); if (hearth) paneMat.color.lerp(pc.set('#ffd070'), hearth * (0.6 + 0.4 * Math.sin(t * 12)));
      if (frame % 2) { ripple = Math.max(0, ripple - dt * 0.7); const big = 1 + ripple * 4 + swim * 2; for (let i = 0; i < WP.count; i++) { const x = waterBase[i * 3], z = waterBase[i * 3 + 2]; WP.array[i * 3 + 1] = WATER_Y + (0.022 * Math.sin(x * 1.9 + t * 1.6) + 0.02 * Math.sin(z * 2.3 - t * 2 + x * 0.6)) * big; } WP.needsUpdate = true; }
      clouds.rotation.y = Math.sin(t * 0.01) * 0.08 + t * 0.0008;
      fx.step(dt); hot.step(dt); drawSpecks();
      frame++;
    },

    // for tests
    debug: { items, sched, idle, rig, walkers, cows, pigs, horses, flock, goat, dog, cat, fox, hens, rooster, chicks, ducks, tansy, pip, wren, scare, FL, TK, TR, grow, soil, playing, washing, state: () => ({ pStage, sleepy, party, FL: FL.mode, n: FL.n, job: TK.job, fullHouse }) },

    dispose() {
      sched.active.clear(); idle.active.clear();
      fx.mesh.dispose(); hot.mesh.dispose(); fx.dispose(); hot.dispose();
      for (const { m } of batches) m.dispose();
      for (const m of [zeds, meteors, daisies]) m.dispose();
      disposeObject(group);
      for (const p of proxies) p.geometry.dispose();
      softTex.dispose();
      for (const m of [groundMat, propMat, instMat, tintMat, wheatMat, cloudsMat, waterMat, paneMat, bulbMat, eyeMat, speckMat, streakMat, bowMat, zMat, proxyMat, softMat, beamMat, flyMat]) m.dispose();
    },
  };
  return api;
}
