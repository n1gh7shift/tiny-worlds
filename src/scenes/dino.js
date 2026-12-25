// Dinosaur Valley: a lake under a smoking volcano. Three long-necks wade round a wooded islet, a big
// meat-eater stalks the near shore, two horned dinosaurs settle an argument, a plated one plays its
// own back like a xylophone, and a crested mother minds four eggs that hatch when tapped. Tapping the
// volcano sets off the big one: everybody runs, burning rocks fall in the lake, then it all calms down.
//
// Built for a weak GPU. Every animal is a small skeleton of plain Object3Ds (`rig`, which is never
// rendered); each kind of body part is ONE InstancedMesh that copies its matrices from the skeleton,
// and necks, tails and legs of every species share the same few parts, tinted. A node may carry a
// stretch, `userData.s`, that is applied to its part only and not to its children.
// Walking: whatever moves an animal, its legs work out how far it went and step to suit, with the
// feet planted by a two-bone reach (see stepLegs), so nothing slides.
//
// Extra preset keys: `water`, `sheen`, `cloud`, `cloudGlow`, `fx` (tint on dust and spray), `eyeC`,
// `mist` (moonlit haze added to ground and plants), `ash` (smoke), `lava` (brightness), `shroom`
// (mushroom brightness), `sleep` (0..1), `halo` (soft light round lava and mushrooms).
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, paint, jitter, mesh, mergeGeometries,
  makeParticles, makeScheduler, disposeObject, faceCamera, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#1c6fc4', horizon: '#a6dbe2', el: 50, az: 48, sun: '#fff1cc', sunI: 2.6, disc: '#fff7d6',
    hemiSky: '#def2ee', hemiGround: '#8fa860', hemiI: 1.35, stars: 0, glow: 0.3,
    water: '#2aa59c', sheen: '#06302f', cloud: '#ffffff', cloudGlow: '#43565e', fx: '#ffffff', eyeC: '#ffffff',
    mist: '#000000', ash: '#b9b3b8', lava: 0.95, shroom: 0.85, sleep: 0, halo: 0,
  },
  sunset: {
    top: '#532c7c', horizon: '#ff9a58', el: 24, discEl: 7, az: -70, sun: '#ffb872', sunI: 2.7, disc: '#ffe69a',
    hemiSky: '#ffc6b2', hemiGround: '#96606c', hemiI: 1.85, stars: 0.12, glow: 0.8,
    water: '#8c86b4', sheen: '#3c2438', cloud: '#e0707a', cloudGlow: '#7a2f44', fx: '#ffc79a', eyeC: '#fff0d8',
    mist: '#12040c', ash: '#8a5f78', lava: 1.05, shroom: 0.95, sleep: 0, halo: 0.4,
  },
  night: {
    top: '#04082a', horizon: '#1f4a6e', el: 46, discEl: 9, az: -66, sun: '#9fc4ff', sunI: 1.35, disc: '#f0f6ff',
    hemiSky: '#5a8ae0', hemiGround: '#2a5a6a', hemiI: 1.9, stars: 1, glow: 0.2,
    water: '#2c6c98', sheen: '#0a2a4a', cloud: '#2a4470', cloudGlow: '#08162e', fx: '#8fb0dc', eyeC: '#fff3c0',
    mist: '#061a30', ash: '#3c3a5c', lava: 1.25, shroom: 1.3, sleep: 1, halo: 1,
  },
};

const L = { x: 0, z: -1, rx: 9.4, rz: 7.4 };  // the lake
const WATER_Y = -0.35;
const INLET = -2.36;                          // where the waterfall's pool joins it (an angle round the lake)
const VOLC = { x: 19, z: -98, h: 29, r0: 7, r1: 50 };
// Closed trails, all running the same way round. None of them cross.
const LOOPS = {
  herd: { cx: 0, cz: -1, rx: 6.8, rz: 5.1 }, pack: { cx: 0, cz: -1, rx: 11.2, rz: 9.2 },
  rex: { cx: 7.5, cz: 12.9, rx: 4.3, rz: 2.7 }, plates: { cx: -15.6, cz: 3.4, rx: 2.0, rz: 2.9 },
  nest: { cx: -6.2, cz: 12.9, rx: 3.0, rz: 2.35 }, horns: { cx: 16.1, cz: 1.4, rx: 2.7, rz: 2.7 },
};
const GEYSER = { x: 14.2, z: -10.6 }, TAR = { x: 7.4, z: -13.4, r: 1.75 };
const RAD = Math.PI / 180;
const TAPER = 0.85;                           // how much each neck or tail piece narrows
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export function create(ctx) {
  const { camera, controls, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(6601);
  const jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const wp = V(), wq = V(), UP = V(0, 1, 0), m4 = new THREE.Matrix4();

  // ---------------------------------------------------------- materials (our own; separate ones for plain,
  // instanced and instance-coloured meshes, so three never has to swap a material's program)
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const basic = (o = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, ...o });
  const groundMat = lam({ side: THREE.FrontSide }), propMat = lam({ shadowSide: THREE.BackSide }), instMat = lam(), tintMat = lam(), floraMat = lam(), cloudsMat = lam({ fog: false }), smokeMat = lam({ side: THREE.FrontSide });
  const waterMat = new THREE.MeshLambertMaterial({ color: '#2aa59c', flatShading: true });
  const fallMat = basic({ side: THREE.DoubleSide }), lavaMat = basic({ side: THREE.DoubleSide }), glowMat = basic(), eyeMat = basic(), markMat = basic({ transparent: true, opacity: 0.4, depthWrite: false });
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide };
  const streakMat = new THREE.MeshBasicMaterial({ color: '#dff0ff', ...add }), bowMat = basic({ ...add, opacity: 0 }), zMat = new THREE.MeshBasicMaterial({ color: '#cfe6ff', side: THREE.DoubleSide });
  const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // ---------------------------------------------------------- modelling helpers. Animals face +z.
  const bit = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z); // 20 triangles
  const gem = (color, sx, sy, sz, x, y, z) => prep(new THREE.OctahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);  // 8 triangles
  const both = (fn) => [fn(-1), fn(1)].flat(); // the same thing on the left and the right
  function rod(color, r0, r1, a, b, sides = 5, open = true) { // tapered stick from a (radius r0) to b (radius r1)
    const p = V(...a), q = V(...b).sub(p), len = q.length();
    return prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), C(color)).translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, q.normalize())).translate(...a);
  }
  const spike = (color, r, a, b, sides = 5) => rod(color, r, 0.012, a, b, sides);
  function raw(pos, colour) { // a mesh from loose triangles
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return colour ? paint(g, colour) : g;
  }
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
  function lean(list) { // merge, and drop the triangles without any area that three's cones and cylinders come with
    const g = Array.isArray(list) ? mergeGeometries(list) : list, p = g.attributes.position.array, keep = [];
    for (let i = 0; i < p.length; i += 9) {
      const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2], bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
      if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) > 1e-7) keep.push(i);
    }
    const out = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'color']) { const from = g.attributes[n].array, to = new Float32Array(keep.length * 9); keep.forEach((i, k) => { for (let q = 0; q < 9; q++) to[k * 9 + q] = from[i + q]; }); out.setAttribute(n, new THREE.BufferAttribute(to, 3)); }
    return out;
  }
  const shift = (list, x, y, z) => { for (const g of list) g.translate(x, y, z); return list; }; // move a part's origin on to its joint

  // ---------------------------------------------------------- the ground
  function shoreK(a) { const q = (a - INLET) / 0.2; return 1 + 0.045 * Math.sin(2 * a + 0.6) + 0.035 * Math.sin(3 * a + 2) + 0.95 * Math.exp(-q * q); }
  function lake(x, z) { // how far out: 1 = the shoreline
    const nx = (x - L.x) / L.rx, nz = (z - L.z) / L.rz;
    return Math.hypot(nx, nz) / shoreK(Math.atan2(nz, nx));
  }
  function heightAt(x, z) {
    const d = Math.hypot(x - L.x, z - L.z);
    let h = 0;
    if (d > 18) h += (vnoise(x * 0.12 + 3, z * 0.12 + 8) - 0.35) * 2.2 * smoothstep(20, 34, d) * (1 - smoothstep(55, 90, d));
    if (d < 24) { const q = lake(x, z); if (q < 1.25) h -= 1.5 * (1 - smoothstep(0.5, 1.22, q)); if (q < 0.4) h += 2.0 * (1 - smoothstep(0.13, 0.36, q)); }
    return h;
  }
  const trail = (lp, x, z) => Math.abs(Math.hypot((x - lp.cx) / lp.rx, (z - lp.cz) / lp.rz) - 1) * Math.min(lp.rx, lp.rz);
  const near = (p, x, z) => Math.hypot(x - p.x, z - p.z);
  const ground = (() => {
    const seg = 54, radii = [0, 1.2, 2.2, 3.2, 4.3, 5.3, 6.2, 7, 7.8, 8.6, 9.4, 10.2, 11.1, 12.2, 13.5, 15, 16.8, 19, 22, 26, 31, 38, 48, 62, 82, 110, 150, 210, 300, 440];
    const pos = [], v = (ri, ai) => { const a = ((ai + (ri % 2) * 0.5) / seg) * TAU, r = radii[ri], x = L.x + Math.cos(a) * r * (r < 20 ? 1.12 : 1), z = L.z + Math.sin(a) * r * (r < 20 ? 0.92 : 1); return [x, heightAt(x, z), z]; };
    for (let ri = 0; ri < radii.length - 1; ri++) for (let ai = 0; ai < seg; ai++) {
      const a = v(ri, ai), b = v(ri, ai + 1), c = v(ri + 1, ai), d = v(ri + 1, ai + 1);
      if (ri % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else { if (ri) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const leaf = C('#6dab3c'), lime = C('#95c24a'), moss = C('#3f8443'), dirt = C('#c0935a'), sand = C('#d9bd80'), wet = C('#6d6a48'), chalk = C('#e8dcc0'), tar = C('#4a3f38');
    const m = mesh(raw(pos, (c) => {
      const d = lake(c.x, c.z), n = vnoise(c.x * 0.16 + 5, c.z * 0.16 + 9), k = vnoise(c.x * 0.4 + 30, c.z * 0.4);
      const col = leaf.clone().lerp(lime, smoothstep(0.4, 0.8, n)).lerp(moss, 0.75 * smoothstep(0.55, 0.85, k));
      if (Math.hypot(c.x, c.z) < 24) {
        col.lerp(dirt, 0.7 * (1 - smoothstep(0.35, 1.15, trail(LOOPS.pack, c.x, c.z))));
        for (const n2 of ['rex', 'nest', 'plates', 'horns']) col.lerp(dirt, 0.6 * (1 - smoothstep(0.5, 1.5, trail(LOOPS[n2], c.x, c.z))));
        col.lerp(chalk, 0.85 * (1 - smoothstep(2.4, 3.6, near(GEYSER, c.x, c.z)))).lerp(tar, 0.85 * (1 - smoothstep(1.7, 3, near(TAR, c.x, c.z))));
      }
      if (d < 1.35) col.lerp(sand, 1 - smoothstep(1.06, 1.3, d));
      if (d < 1.1) col.lerp(wet, 1 - smoothstep(0.86, 1.02, d));
      if (d < 0.3) col.lerp(leaf, 1 - smoothstep(0.2, 0.3, d));
      return jit(col, 0.04);
    }), groundMat, false, true);
    group.add(m);
    return m;
  })();
  const water = (() => {
    const pos = [], n = 60, rs = [0, 0.3, 0.55, 0.8, 1.05];
    const v = (ri, ai) => { const a = ((ai + (ri % 2) * 0.5) / n) * TAU, r = rs[ri] * shoreK(Math.atan2(Math.sin(a), Math.cos(a))); return [L.x + Math.cos(a) * r * L.rx, WATER_Y, L.z + Math.sin(a) * r * L.rz]; };
    for (let ri = 0; ri < rs.length - 1; ri++) for (let ai = 0; ai < n; ai++) {
      const a = v(ri, ai), b = v(ri, ai + 1), c = v(ri + 1, ai), d = v(ri + 1, ai + 1);
      if (ri % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else { if (ri) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const m = mesh(raw(pos), waterMat, false, true);
    group.add(m);
    return m;
  })();

  // ---------------------------------------------------------- scenery that never moves: near (casts shadows) and far
  const solids = [], far = [], grass = [];
  function boulder(color, top, sx, sy, sz, x, y, z, ry = 0, flat = 0.72, detail = 1) { // flat-topped rounded rock
    const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i), b = p.getY(i), c = p.getZ(i), k = 0.84 + 0.34 * vnoise(a * 2.1 + x + 20, c * 2.1 + b * 2 + z + 20);
      p.setXYZ(i, a * k, Math.min(b * 1.15, flat), c * k);
    }
    const o = prep(g).scale(sx, sy, sz).rotateY(ry).translate(x, y, z);
    o.computeVertexNormals();
    return paint(o, (c) => jit(c.y > y + sy * (flat - 0.12) ? top : color, 0.09));
  }
  // The waterfall's cliff
  const FALL = { x: -12.5, z: -10.9, ry: Math.atan2(0.75, 0.66), top: 4.85 };
  const cliffAt = (dx, dz) => [FALL.x + Math.cos(FALL.ry) * dx + Math.sin(FALL.ry) * dz, FALL.z - Math.sin(FALL.ry) * dx + Math.cos(FALL.ry) * dz]; // across, forward
  for (const [dx, dz, sx, sy, sz, c, t] of [[0, -2.7, 2.4, 6.4, 2.3, '#8b7a72', '#6ea343'], [-3.3, -2.3, 2.3, 8.2, 2.2, '#9a8778', '#7db14a'], [3.4, -2.2, 2.3, 7.3, 2.3, '#94806f', '#76aa46'], [-5.6, -1.0, 1.8, 5.2, 1.7, '#8b7a72', '#8abd52'],
    [5.6, -0.9, 1.9, 4.6, 1.8, '#a08c7a', '#7db14a'], [-2.2, 0.0, 0.95, 1.9, 0.9, '#9a8778', '#8b7a72'], [2.3, 0.1, 1.0, 1.5, 0.9, '#8b7a72', '#9a8778'], [-3.8, 0.5, 0.8, 1.0, 0.8, '#94806f', '#a08c7a'], [3.7, 0.6, 0.7, 0.9, 0.8, '#94806f', '#a08c7a']]) {
    const [x, z] = cliffAt(dx, dz); solids.push(boulder(c, t, sx, sy, sz, x, -0.3, z, dx, 0.8, sy < 2 ? 0 : 1));
  }
  for (const [x, z, s] of [[-18.6, 9.4, 1.0], [11.6, -8.9, 0.6], [16.9, -7.4, 0.8], [19, 6.2, 0.9], [2.6, 15.6, 0.55], [-10.7, 8.6, 0.6], [3.6, -11.4, 0.6], [12.8, 7.0, 0.55]]) solids.push(boulder('#93867c', '#a79b8c', s * 1.2, s, s, x, 0, z, x), boulder('#857a72', '#9d9184', s * 0.6, s * 0.6, s * 0.6, x + s * 1.3, 0, z + s * 0.5, z, 0.72, 0));

  // Trees: trunks are static; crowns are instanced so that they can shake. [x, z, height, crown size, kind, lean]
  const TREES = [
    [0.3, -1.2, 7.8, 1.0, 'pad', 0.2], [-1.5, -0.4, 6.2, 0.85, 'pad', -0.6], [1.5, -0.1, 5.4, 0.8, 'pad', 0.6], // the islet
    [2.4, -17.6, 5.0, 1.0, 'pad', 0.3], [18.9, -3.8, 5.2, 0.95, 'pad', 0.2],
    [-8.6, -15.2, 4.6, 1.0, 'frond', 0.7], [-18.4, -3.8, 4.4, 1.05, 'frond', 0.5], [-17.6, 12.6, 3.9, 1.0, 'frond', 0.6], [-13.0, 14.4, 2.7, 0.85, 'frond', -0.5], [18.0, 10.2, 4.2, 1.0, 'frond', -0.6], [10.8, -16.8, 4.4, 1.05, 'frond', -0.4], [16.6, 15.2, 3.0, 0.85, 'frond', 0.4], [5.0, -18.6, 3.4, 0.9, 'frond', 0.6],
  ];
  const crownAt = ([x, z, h, , , lean]) => [x + lean * h * 0.13, heightAt(x, z) + h, z + lean * h * 0.05];
  for (const t of TREES) {
    const [x, z, h, s, kind, lean] = t, y = heightAt(x, z) - 0.2, top = crownAt(t), mid = [x + lean * h * 0.02, y + h * 0.5, z], c = kind === 'pad' ? ['#8a5f48', '#775040'] : ['#6e5038', '#5c422e'];
    solids.push(rod(c[0], 0.36 * s, 0.24 * s, [x, y, z], mid, 6), rod(c[1], 0.26 * s, 0.17 * s, mid, top, 6), rod(c[1], 0.55 * s, 0.3 * s, [x, y, z], [x, y + 0.6, z], 6));
    if (kind === 'frond') for (let i = 1; i < 5; i++) { const k = i / 5, a = k < 0.5 ? [lerp(x, mid[0], k * 2), lerp(y, mid[1], k * 2), z] : [lerp(mid[0], top[0], k * 2 - 1), lerp(mid[1], top[1], k * 2 - 1), lerp(mid[2], top[2], k * 2 - 1)]; solids.push(prep(new THREE.CylinderGeometry(0.4 * s, 0.24 * s, 0.22, 6, 1, true), jit('#8a6a48', 0.1)).translate(...a)); }
  }
  // Cycads: fat scaly barrels with an orange cone; the fronds come from the fern part
  const CYCADS = [[-2.0, 16.4, 0.9], [14.4, 11.2, 1.0], [-12.6, -3.0, 0.0], [-18.8, 6.9, 0.9], [12.0, -5.9, 0.75], [-9.6, 16.2, 0.85], [6.0, 8.9, 0.6], [19.4, -7.6, 0.9]].filter((c) => c[2]);
  for (const [x, z, s] of CYCADS) {
    for (let i = 0; i < 3; i++) solids.push(prep(new THREE.CylinderGeometry(0.5 * s, 0.36 * s, 0.36 * s, 7, 1, true), jit(i % 2 ? '#7a5a3c' : '#8f6b46', 0.06)).translate(x, 0.12 + i * 0.32 * s, z));
    solids.push(prep(new THREE.ConeGeometry(0.2 * s, 0.75 * s, 6, 2), C('#ff9a3a')).translate(x, 1.35 * s, z));
  }
  // Horsetails and reeds along the water, flowers in the grass
  const blade = (list, color, x, y, z, h, lean, a, w) => { const c = Math.cos(a), s = Math.sin(a); list.push(raw([x - c * w, y, z - s * w, x + c * w, y, z + s * w, x + s * lean, y + h, z - c * lean], () => color)); };
  for (const a of [0.35, 0.95, 1.35, 1.75, 2.35, 2.9, 3.35, -0.35, -0.75, -1.2, -1.65]) {
    const k = shoreK(a), x0 = L.x + Math.cos(a) * L.rx * k * 1.02, z0 = L.z + Math.sin(a) * L.rz * k * 1.02;
    for (let i = 0; i < 3; i++) {
      const x = x0 + (rand() - 0.5) * 1.1, z = z0 + (rand() - 0.5) * 0.8, h = 1.0 + rand() * 1.1, n = 3;
      for (let q = 0; q < n; q++) { const y = -0.4 + (q / n) * (h + 0.3), hh = (h + 0.3) / n; solids.push(rod(q % 2 ? '#7fbf5a' : '#5fa54c', 0.05, 0.045, [x, y, z], [x, y + hh, z], 3), prep(new THREE.ConeGeometry(0.17, 0.1, 4, 1, true), C('#3f8a48')).rotateX(Math.PI).translate(x, y + hh, z)); }
    }
  }
  const zones = [[GEYSER.x, GEYSER.z, 3.4], [TAR.x, TAR.z, 2.6], [-6.2, 12.9, 1.5], [FALL.x, FALL.z, 5.4]];
  const open = (x, z, pad = 1.3) => lake(x, z) > 1.18 && ['pack', 'rex', 'nest', 'plates', 'horns'].every((n) => trail(LOOPS[n], x, z) > (n === 'pack' ? 0.9 : pad)) && !zones.some(([a, b, r]) => Math.hypot(x - a, z - b) < r);
  for (let i = 0; i < 270; i++) {
    const a = rand() * TAU, r = 9.5 + Math.pow(rand(), 0.8) * 30, x = Math.cos(a) * r, z = Math.sin(a) * r - 1;
    if (!open(x, z, 0.9)) continue;
    const y = heightAt(x, z) - 0.05, col = C(['#9fd052', '#5fa13c', '#7cbb48', '#4c8f42'][i % 4]);
    for (let k = 0; k < 3; k++) blade(grass, jit(col, 0.1), x + (rand() - 0.5) * 0.5, y, z + (rand() - 0.5) * 0.5, (0.35 + rand() * 0.45) * (r > 20 ? 1.5 : 1), (rand() - 0.5) * 0.45, rand() * 3.1, r > 20 ? 0.09 : 0.06);
    if (i % 5 === 0) grass.push(gem(['#ff7fb0', '#ffd84a', '#ffffff', '#c98bff'][(i / 5) % 4], 0.13, 0.09, 0.13, x + 0.2, y + 0.42, z + 0.1));
  }

  // The nest: a ring of mud and sticks
  const NEST = { x: LOOPS.nest.cx, z: LOOPS.nest.cz };
  solids.push(prep(new THREE.TorusGeometry(1.12, 0.34, 5, 14), null).rotateX(Math.PI / 2).translate(NEST.x, 0.16, NEST.z), prep(new THREE.CircleGeometry(1.1, 12), C('#c9a25c')).rotateX(-Math.PI / 2).translate(NEST.x, 0.16, NEST.z));
  paint(solids[solids.length - 2], () => jit('#93683f', 0.12));
  for (let i = 0; i < 20; i++) { const a = rand() * TAU, b = a + 1.2 + rand() * 0.7, r = 1.05 + rand() * 0.35; solids.push(rod(['#b98a50', '#d8b46a', '#7c5a38'][i % 3], 0.045, 0.03, [NEST.x + Math.cos(a) * r, 0.2 + rand() * 0.3, NEST.z + Math.sin(a) * r], [NEST.x + Math.cos(b) * r, 0.25 + rand() * 0.3, NEST.z + Math.sin(b) * r], 3)); }

  // Hot spring: terraces round a blue pool. Tar pit: a black pool with a rim of stones and an old rib or two.
  [[2.7, 0.22, '#f3e7cb'], [2.15, 0.5, '#f0b765'], [1.65, 0.78, '#f7efd8'], [1.2, 1.05, '#e58f4e']].forEach(([r, h, c]) => { const g = prep(new THREE.CylinderGeometry(r, r * 1.14, h, 13)); solids.push(paint(g, () => jit(c, 0.05)).translate(GEYSER.x, h / 2, GEYSER.z)); });
  solids.push(prep(new THREE.CylinderGeometry(0.8, 0.8, 0.02, 12), C('#38c6d8')).translate(GEYSER.x, 1.07, GEYSER.z), prep(new THREE.CylinderGeometry(0.34, 0.34, 0.03, 9), C('#0f5f86')).translate(GEYSER.x, 1.08, GEYSER.z));
  solids.push(prep(new THREE.CylinderGeometry(TAR.r, TAR.r, 0.04, 16), C('#17131a')).translate(TAR.x, 0.05, TAR.z), prep(new THREE.CylinderGeometry(0.7, 0.7, 0.05, 10), C('#2b2430')).translate(TAR.x - 0.5, 0.055, TAR.z + 0.4));
  for (let i = 0; i < 13; i++) { const a = (i / 13) * TAU, r = TAR.r + 0.12; solids.push(bit(i % 2 ? '#6a5c56' : '#7d6d64', 0.36, 0.22 + rand() * 0.14, 0.3, TAR.x + Math.cos(a) * r, 0.05, TAR.z + Math.sin(a) * r)); }
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) { const z = TAR.z - 0.6 + i * 0.42, x = TAR.x + 0.55; solids.push(rod('#efe6cf', 0.05, 0.05, [x + s * 0.42, 0, z], [x + s * 0.5, 0.45, z], 4), rod('#efe6cf', 0.05, 0.02, [x + s * 0.5, 0.45, z], [x + s * 0.16, 0.85, z], 4)); }

  // ---- far away: the volcano, karst towers, hills and forest, all softened by the fog
  const volcR = (a, u) => (VOLC.r0 + (VOLC.r1 - VOLC.r0) * Math.pow(1 - u, 1.9)) * (1 + (0.09 * Math.sin(a * 7 + u * 3) + 0.06 * Math.sin(a * 13 + 1)) * Math.min(1, (1 - u) * 4));
  const volcY = (a, u) => u * VOLC.h - 1 + (u > 0.99 ? 1.3 * Math.sin(a * 4 + 1) + 0.7 * Math.sin(a * 9) : 0);
  const onVolc = (a, u, out = 0) => { const r = volcR(a, u) + out; return [VOLC.x + Math.cos(a) * r, volcY(a, u) + out * 0.6, VOLC.z + Math.sin(a) * r]; };
  {
    const N = 34, US = [0, 0.08, 0.18, 0.31, 0.46, 0.61, 0.75, 0.87, 0.95, 1], pos = [];
    for (let i = 0; i < US.length - 1; i++) for (let j = 0; j < N; j++) { const s = (k, w) => ((k + (w % 2) * 0.5) / N) * TAU, a = onVolc(s(j, i), US[i]), b = onVolc(s(j + 1, i), US[i]), c = onVolc(s(j, i + 1), US[i + 1]), d = onVolc(s(j + 1, i + 1), US[i + 1]); if (i % 2) pos.push(...a, ...c, ...b, ...b, ...c, ...d); else pos.push(...a, ...c, ...d, ...a, ...d, ...b); }
    for (let j = 0; j < N; j++) { const a = (j / N) * TAU, b = ((j + 1) / N) * TAU, q = (t) => [VOLC.x + Math.cos(t) * VOLC.r0 * 0.7, VOLC.h - 4, VOLC.z + Math.sin(t) * VOLC.r0 * 0.7], p = onVolc(a, 1), r = onVolc(b, 1); pos.push(...p, ...q(a), ...r, ...r, ...q(a), ...q(b)); }
    const green = C('#5f9a4a'), rock = C('#8a6a66'), dark = C('#54404e'), rim = C('#a85a48');
    far.push(raw(pos, (c) => { const u = c.y / VOLC.h, n = vnoise(c.x * 0.13 + 50, c.z * 0.13 + c.y * 0.1 + 50) * 0.24; const col = green.clone().lerp(rock, smoothstep(0.14, 0.3, u + n - 0.1)).lerp(dark, smoothstep(0.42, 0.78, u + n - 0.1)); return jit(col.lerp(rim, 0.8 * smoothstep(0.86, 0.98, u)), 0.07); }));
  }
  function tower(x, z, r, h) { // a steep limestone tower with a green cap
    const n = 8, YS = [-1, h * 0.3, h * 0.62, h * 0.9, h], RS = [1.25, 0.95, 0.86, 0.8, 0.42], pos = [], at = (i, j) => { const a = ((j % n) / n) * TAU, k = r * RS[i] * (0.8 + 0.42 * vnoise(Math.cos(a) * 1.7 + x, Math.sin(a) * 1.7 + i * 0.9 + z)); return [x + Math.cos(a) * k, YS[i] + (i === 4 ? 1 : 0) * vnoise(j + x, z) * h * 0.1, z + Math.sin(a) * k]; };
    for (let i = 0; i < 4; i++) for (let j = 0; j < n; j++) { const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1); pos.push(...a, ...c, ...b, ...b, ...c, ...d); }
    for (let j = 0; j < n; j++) pos.push(...at(4, j), x, h * 1.06, z, ...at(4, j + 1));
    far.push(raw(pos, (c) => jit(c.y > h * 0.86 || c.y < h * 0.12 ? '#5f9c4c' : c.y > h * 0.6 ? '#ab9b86' : '#978772', 0.07)));
  }
  for (const [deg, d, r, h] of [[-142, 104, 8, 17], [-133, 88, 6.5, 13], [-113, 126, 8, 13], [-50, 118, 8, 17], [-32, 92, 6, 13], [-14, 108, 9, 18], [6, 96, 7, 14], [20, 112, 9, 22], [44, 98, 7, 15], [70, 116, 9, 20], [108, 108, 9, 19], [134, 96, 7, 16], [150, 118, 9, 23], [172, 100, 7, 14], [196, 114, 9, 19]]) tower(Math.cos(deg * RAD) * d, Math.sin(deg * RAD) * d, r, h);
  for (let i = 0; i < 20; i++) { // hills behind it all
    const a = (i / 20) * TAU + rand() * 0.2, d = 190 + rand() * 50, r = 42 + rand() * 24, h = 14 + rand() * 16, g = new THREE.ConeGeometry(r, h, 8, 2, true), p = g.attributes.position;
    for (let q = 0; q < p.count; q++) { const y = p.getY(q) / h + 0.5, k = (1 + 0.22 * Math.sin(y * Math.PI)) * (0.86 + 0.28 * vnoise(p.getX(q) * 0.05 + i, p.getZ(q) * 0.05 + 7)); p.setX(q, p.getX(q) * k); p.setZ(q, p.getZ(q) * k); }
    far.push(paint(prep(g), () => jit('#5d9a6a', 0.08)).translate(Math.cos(a) * d, h / 2 - 2, Math.sin(a) * d));
  }
  for (let i = 0; i < 68; i++) { // the forest edge: tall conifers and palms of the far bank, kept out of the orbiting camera's way
    const a = (i / 68) * TAU + rand() * 0.07, d = 47 + rand() * 34, x = Math.cos(a) * d, z = Math.sin(a) * d, s = 1 + rand() * 0.9, y = heightAt(x, z) - 0.3;
    if (near(VOLC, x, z) < VOLC.r1 * 0.72) continue;
    const c = ['#2f7a4a', '#3f8c48', '#5b9e40', '#2a6b4c'][i % 4];
    far.push(rod('#6e5038', 0.3 * s, 0.18 * s, [x, y, z], [x, y + 3.4 * s, z], 4));
    if (i % 2) far.push(prep(new THREE.ConeGeometry(1.9 * s, 3.0 * s, 6, 1, true), jit(c, 0.08)).translate(x, y + 3.4 * s, z), prep(new THREE.ConeGeometry(1.35 * s, 2.7 * s, 6, 1, true), jit(c, 0.08)).translate(x, y + 5.2 * s, z));
    else for (const [r, h] of [[2.7, 3.7], [2.1, 4.5], [1.3, 5.2]]) far.push(prep(new THREE.ConeGeometry(r * s, 0.85 * s, 7, 1, true), jit(c, 0.09)).translate(x, y + h * s, z)); // tiered parasols, like the near ones
  }
  const scenery = mesh(lean(solids), propMat, true, true);
  group.add(scenery, mesh(lean([...far, ...grass]), propMat, false, true));

  // Clouds; one of them has been to the dinosaurs for inspiration
  const clouds = (() => {
    const g = [], puff = (a, d, y, dx, dy, r, h) => {
      const b = new THREE.IcosahedronGeometry(1, 1), p = b.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, Math.max(p.getY(i), -0.4));
      g.push(prep(b, C('#ffffff')).scale(r, h, r * 0.6).translate(dx, y + dy, -d).rotateY(-(a + 90) * RAD));
    };
    for (const [a, d, y, s] of [[-58, 270, 62, 0.8], [-20, 280, 58, 1.1], [40, 270, 62, 1.1], [150, 270, 62, 1.1], [196, 280, 58, 1.0]]) for (const [dx, dy, r, h] of [[0, 0, 22, 7], [-19, -1.5, 14, 4.5], [15, 1.5, 15, 6.5]]) puff(a, d, y, dx * s, dy * s, r * s, h * s);
    for (const [dx, dy, r, h] of [[0, 0, 15, 8.5], [-13, -1.5, 9, 4.5], [-23, -3, 7, 2.6], [12, 6, 6, 6], [16, 13, 4.5, 6], [21, 19, 7, 4], [-7, -8, 4, 6], [7, -8, 4, 6]]) puff(104, 260, 52, dx, dy, r, h);
    const m = mesh(mergeGeometries(g), cloudsMat, false, false);
    group.add(m);
    return m;
  })();

  // The falling water: rows of facets whose colours run downwards
  const FROWS = 11, FCOLS = 7;
  const falls = (() => {
    const pos = [], at = (i, j) => { const g = i > 1 && i < FROWS ? i + (j % 2) * 0.5 : i, u = g / FROWS, x = (j / FCOLS - 0.5) * (2.5 + u * 0.5), k = Math.max(0, (g - 2) / (FROWS - 2)), y = i < 2 ? FALL.top - i * 0.08 : lerp(FALL.top - 0.2, WATER_Y - 0.15, Math.pow(k, 1.25)), f = -1.9 + Math.min(i, 2) * 0.85 + Math.sqrt(k) * 1.15 + 0.08 * Math.sin(j * 2.3 + i); const [a, b] = cliffAt(x, f); return [a, y, b]; };
    for (let i = 0; i < FROWS; i++) for (let j = 0; j < FCOLS; j++) { const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1); pos.push(...a, ...c, ...b, ...b, ...c, ...d); }
    const g = raw(pos, () => C('#ffffff'));
    g.deleteAttribute('normal');
    const m = mesh(g, fallMat, false, false);
    group.add(m);
    return m;
  })();
  const FALLC = [C('#ffffff'), C('#e2f7f8'), C('#b2e6ec'), C('#84d2de')], fallTint = C('#ffffff');

  // Lava: three streams down the near side, rows interleaved so that drawRange makes all of them creep downhill together
  const LROWS = 26, LAVA_PER_ROW = 3 * 2 * 6;
  const lava = (() => {
    const pos = [];
    for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU, b = ((i + 1) / 10) * TAU; pos.push(VOLC.x, VOLC.h - 1.6, VOLC.z, VOLC.x + Math.cos(b) * 6, VOLC.h - 2.3, VOLC.z + Math.sin(b) * 6, VOLC.x + Math.cos(a) * 6, VOLC.h - 2.3, VOLC.z + Math.sin(a) * 6); }
    const at = (s, i, e) => { const [a0, w, f] = [[1.86, 0.16, 5], [1.32, 0.12, 6.5], [2.5, 0.11, 8]][s], u = 1.0 - (i / LROWS) * [0.86, 0.68, 0.58][s], k = i / LROWS, a = a0 + 0.12 * Math.sin(k * f + s) + e * w * (0.75 + 0.35 * Math.sin(k * 9 + s * 2)) * (1 - k * 0.55); return onVolc(a, Math.min(u, 0.985), 0.75 + (e ? 0 : 0.35)); };
    for (let i = 0; i < LROWS; i++) for (let s = 0; s < 3; s++) for (const e of [-1, 0]) { const a = at(s, i, e), b = at(s, i, e + 1), c = at(s, i + 1, e), d = at(s, i + 1, e + 1); pos.push(...a, ...b, ...c, ...b, ...d, ...c); }
    const g = raw(pos, () => C('#ff7a1c'));
    g.deleteAttribute('normal');
    const m = mesh(g, lavaMat, false, false);
    m.frustumCulled = false;
    group.add(m);
    return m;
  })();
  const LAVA = [C('#4a1c1c'), C('#e0421a'), C('#ff8a1e'), C('#ffe06a')];

  // Soft light: round the crater and lava, on the ground by the mushrooms, on the hot spring
  const MUSH = [[-11.4, 10.6, 1.0], [-10.7, 11.3, 0.7], [-12.0, 11.5, 0.55], [0.3, 11.5, 0.8], [-0.5, 12.2, 0.6], [1.0, 12.3, 0.5], [-7.6, -9.6, 1.0], [-7.0, -10.5, 0.65], [12.6, -14.4, 0.9], [13.4, -14.9, 0.6], [-1.0, 1.3, 0.55], [18.8, 7.9, 0.75]];
  const softTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,0.4)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  })();
  const softMat = basic({ map: softTex, ...add });
  const soft = (() => {
    const pos = [], uv = [], col = [], quad = (P, hex, k) => { const c = C(hex).multiplyScalar(k); for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...P[i]); uv.push(i === 0 || i === 3 ? 0 : 1, i < 2 ? 0 : 1); col.push(c.r, c.g, c.b); } };
    const flat = (x, z, r, hex, k, y = heightAt(x, z) + 0.06) => quad([[x - r, y, z + r], [x + r, y, z + r], [x + r, y, z - r], [x - r, y, z - r]], hex, k);
    for (const [x, z, s] of MUSH) flat(x, z, 2.6 * s, '#3fe0ff', 0.5);
    flat(GEYSER.x, GEYSER.z, 2.6, '#4ff0ff', 0.45, 1.14);
    const l = Math.hypot(VOLC.x, VOLC.z), rx = -VOLC.z / l, rz = VOLC.x / l, face = (x, y, z, w, h, hex, k) => quad([[x - rx * w, y - h, z - rz * w], [x + rx * w, y - h, z + rz * w], [x + rx * w, y + h, z + rz * w], [x - rx * w, y + h, z - rz * w]], hex, k);
    face(VOLC.x * 0.93, VOLC.h + 2, VOLC.z * 0.93, 30, 21, '#ff5a1c', 0.75);
    face(VOLC.x * 0.55, VOLC.h * 0.42, VOLC.z * 0.55, 13, 9, '#ff4a14', 0.25);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, softMat);
    m.renderOrder = 2; group.add(m);
    return m;
  })();

  // Fireflies
  const FLIES = 54, flyPos = new Float32Array(FLIES * 3), flySeed = Array.from({ length: FLIES }, () => { const a = rand() * TAU, r = 5 + rand() * 13; return [Math.cos(a) * r, 0.7 + rand() * 1.8, Math.sin(a) * r, rand() * 9]; });
  const flyMat = new THREE.PointsMaterial({ color: '#d8ff7a', size: 3.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  const flies = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(flyPos, 3)), flyMat);
  flies.frustumCulled = false; flies.visible = false;
  group.add(flies);

  // ---------------------------------------------------------- the skeletons and their instanced parts
  const rig = new THREE.Object3D(), flora = new THREE.Object3D(); // never added to the scene, so three does not walk them twice
  const node = (parent, x = 0, y = 0, z = 0, ry = 0, s = 1) => { const o = new THREE.Object3D(); o.rotation.order = 'YXZ'; o.position.set(x, y, z); o.rotation.y = ry; o.scale.setScalar(s); parent.add(o); return o; };
  const batches = [], leafy = [];
  function batch(geoms, nodes, { cast = true, colors = null, mat = colors ? tintMat : instMat, list = batches } = {}) {
    const m = new THREE.InstancedMesh(lean(geoms), mat, nodes.length);
    m.frustumCulled = false; m.castShadow = cast;
    m.instanceMatrix.array.fill(0);
    if (colors) colors.forEach((c, i) => m.setColorAt(i, typeof c === 'string' ? C(c) : c));
    group.add(m);
    list.push({ m, nodes });
    return m;
  }
  function push(list, from, step) {
    for (let b = from; b < list.length; b += step) {
      const { m, nodes } = list[b], arr = m.instanceMatrix.array;
      if (!m.visible) continue;
      let dirty = false;
      for (let i = 0, o = 0; i < nodes.length; i++, o += 16) {
        const e = nodes[i].matrixWorld.elements, s = nodes[i].userData.s;
        for (let k = 0; k < 16; k++) { const v = s && k < 12 ? e[k] * s[k >> 2] : e[k]; if (Math.abs(arr[o + k] - v) > 1e-4) { arr[o + k] = v; dirty = true; } }
      }
      if (dirty) m.instanceMatrix.needsUpdate = true;
    }
  }
  const segs = [], segCol = [], tips = [], tipCol = [], limbs = [], limbCol = [], pads = [], padCol = [], claws = [], clawCol = [], eyes = [];
  // A neck or tail: n pieces, each a little thinner than the last. back: it points backwards. cols alternate as stripes.
  function chain(parent, x, y, z, n, len, r, cols, { back = false, tip = 0, k = TAPER } = {}) {
    const out = []; let p = parent, w = r, l = len;
    for (let i = 0; i < n; i++) {
      p = i ? node(p, 0, 0, l) : node(p, x, y, z, back ? Math.PI : 0);
      if (i) l *= 0.95;
      const s = [w, w, l]; p.userData.s = s;
      segs.push(p); segCol.push(cols[i % cols.length]); out.push(p); w *= k;
    }
    if (tip) { const q = node(p, 0, 0, l); q.userData.s = [w, w, tip]; tips.push(q); tipCol.push(cols[n % cols.length]); out.push(q); }
    out.len = l; out.r = w;
    return out;
  }
  let blinkNo = 0;
  function addEyes(parent, x, y, z, r, w) {
    const ph = blinkNo++;
    for (const sd of [-1, 1]) { const o = node(parent, sd * x, y, z, sd < 0 ? Math.PI - 0.35 : 0.35); if (sd > 0) o.rotation.y = -0.35; else o.rotation.y = Math.PI + 0.35; o.userData.s = [r, r, r]; o.userData.r = r; o.userData.phase = ph; o.userData.w = w; eyes.push(o); }
  }
  // Legs hang from the root, not the body, so that a swaying body never drags the feet about.
  // knee: 1 bends forward (hind legs), -1 backward (elbows). off: when in the stride it steps.
  function addLeg(w, x, y, z, L1, L2, r, color, { knee = 1, off = 0, two = 0 } = {}) {
    const a = node(w.tilt || w.root, x, y, z), b = node(a, 0, -L1, 0), l = { a, b, c: null, x, y, z, L1, L2, knee, off, two };
    a.userData.s = [r, L1, r * 1.12]; limbs.push(a); limbCol.push(color);
    if (two) { // walks on its toes: thigh, shank and a foot of ankle height `two`
      b.userData.s = [r * 0.62, L2, r * 0.62]; limbs.push(b); limbCol.push(color);
      l.c = node(b, 0, -L2, 0); l.c.userData.s = [two, two, two]; claws.push(l.c); clawCol.push(color);
    } else { b.userData.s = [r * 0.78, L2, r * 0.78]; pads.push(b); padCol.push(color); }
    (w.legs || (w.legs = [])).push(l);
    return l;
  }
  // A walker. S: longest step while running, duty: share of the stride a foot is down, run: speed (own lengths) at full stretch
  const walkers = [];
  function walker(o, x, z, ry, s) {
    const root = node(rig, x, heightAt(x, z), z, ry, s);
    Object.assign(o, { root, s, phase: walkers.length * 0.37, px: x, pz: z, v: 0, lift: 0, sleep: 0, wake: 0, hop: 0, tail: [], neck: [] });
    walkers.push(o);
    return o;
  }

  // ---- long-necks: two grown, one calf
  const TEAL = '#4c9c98', TEAL2 = '#387f86', CREAM = '#f0e2b4';
  const herd = [[1.3, 0.15], [1.18, 0.15 + TAU * 0.36], [0.66, 0.15 + TAU * 0.68]].map(([s, th], i) => {
    const w = walker({ kind: 'longneck', i, th, S: 1.5, duty: 0.64, run: 1.6, rear: 0, dunk: 0, hic: 0, look: 0 }, 0, 0, 0, s);
    w.tilt = node(w.root);
    w.body = node(w.tilt, 0, 2.8, 0);
    const c = i === 1 ? ['#5f9f7c', '#477f6c'] : i ? ['#74bdb0', '#549f9a'] : [TEAL, TEAL2];
    w.neck = chain(w.body, 0, 0.5, 1.55, 7, 0.92, 0.66, c);
    w.head = node(w.neck[6], 0, 0, w.neck.len, 0, i === 2 ? 1.35 : 1);
    w.tail = chain(w.body, 0, -0.05, -1.5, 6, 0.82, 0.6, c, { back: true, tip: 1.7 });
    for (const [z, k, y, o] of [[-1.0, 1, 2.35, 0], [1.05, -1, 2.45, 0.25]]) for (const sd of [-1, 1]) addLeg(w, sd * 0.66, y, z, 1.2, y - 1.2, 0.44, c[1], { knee: k, off: o + (sd > 0 ? 0.5 : 0) });
    addEyes(w.head, 0.3, 0.17, 0.2, 0.115, w);
    return w;
  });
  const cream = (u) => u < -0.55;
  batch(shift([loft([[-1.85, 2.72, 0.42, 0.46], [-1.3, 2.8, 0.92, 0.98], [-0.45, 2.78, 1.2, 1.22], [0.5, 2.88, 1.16, 1.2], [1.25, 3.1, 0.9, 0.98], [1.8, 3.34, 0.58, 0.64]], 10, (i, j, u) => (cream(u) ? CREAM : u > 0.85 || (i % 2 && u > 0.3) ? TEAL2 : TEAL)),
    ...[0, 1, 2, 3, 4, 5, 6].map((k) => spike('#f0a24a', 0.14, [0, [3.6, 3.86, 3.98, 4.04, 4.05, 4.02, 3.95][k], -1.4 + k * 0.45], [0, [3.95, 4.3, 4.48, 4.54, 4.55, 4.5, 4.4][k], -1.55 + k * 0.45], 4))], 0, -2.8, 0), herd.map((w) => w.body));
  batch([loft([[-0.22, 0, 0.21, 0.21], [0.08, 0.06, 0.32, 0.31], [0.45, 0, 0.28, 0.23], [0.8, -0.07, 0.27, 0.17], [0.95, -0.1, 0.18, 0.1]], 8, (i, j, u) => (u < -0.3 ? CREAM : i > 1 ? '#5fb0a6' : TEAL)),
    ...both((x) => [gem(TEAL2, 0.07, 0.05, 0.08, x * 0.1, 0.17, 0.62), rod('#2b5f66', 0.02, 0.02, [x * 0.29, -0.1, 0.4], [x * 0.2, -0.12, 0.88], 3)]), spike('#f0a24a', 0.1, [0, 0.28, -0.02], [0, 0.55, -0.16], 4)], herd.map((w) => w.head));

  // ---- the big meat-eater
  const RUST = '#b8543a', RUST2 = '#7f3233', SAND = '#f3cf98', QUILL = ['#ffb03a', '#ff7f3a'];
  const rex = walker({ kind: 'rex', th: 1.35, S: 1.9, duty: 0.58, run: 2.6, roar: 0, gasp: 0, squeak: 0, flail: 0, look: 0 }, LOOPS.rex.cx, LOOPS.rex.cz, 0, 1.12);
  rex.body = node(rex.root, 0, 2.7, 0);
  rex.neck = chain(rex.body, 0, 0.35, 1.25, 2, 0.62, 0.6, [RUST, RUST], { k: 0.94 });
  rex.head = node(rex.neck[1], 0, 0.04, 0.55); rex.jaw = node(rex.head, 0, -0.2, 0.02);
  rex.arms = [-1, 1].map((sd) => { const o = node(rex.body, sd * 0.5, -0.25, 1.15); o.scale.x = sd; return o; });
  rex.tail = chain(rex.body, 0, 0.05, -1.0, 6, 0.85, 0.66, [RUST2, RUST], { back: true, tip: 1.3 });
  for (const sd of [-1, 1]) addLeg(rex, sd * 0.56, 2.65, -0.15, 1.35, 1.3, 0.52, RUST, { off: sd > 0 ? 0.5 : 0, two: 0.78 });
  addEyes(rex.head, 0.4, 0.36, 0.36, 0.115, rex);
  batch(shift([loft([[-1.25, 2.78, 0.5, 0.56], [-0.6, 2.76, 0.76, 0.92], [0.2, 2.68, 0.82, 0.98], [0.9, 2.82, 0.72, 0.86], [1.4, 3.05, 0.54, 0.64]], 9, (i, j, u) => (cream(u) ? SAND : i % 2 && u > 0.2 ? RUST2 : RUST)),
    ...[0, 1, 2, 3, 4, 5].flatMap((k) => [-1, 0, 1].map((q) => spike(QUILL[(k + q + 2) % 2], 0.09, [q * 0.24, 3.62 - Math.abs(k - 2) * 0.03 - Math.abs(q) * 0.12, 1.2 - k * 0.38], [q * 0.4, 4.0 - Math.abs(q) * 0.14, 0.8 - k * 0.38], 3)))], 0, -2.7, 0), [rex.body]);
  const tooth = (x, y, z, d) => spike('#fff8e4', 0.055, [x, y, z], [x * 0.97, y + d, z + 0.02], 4);
  batch([loft([[-0.38, 0.12, 0.42, 0.42], [0.08, 0.2, 0.5, 0.48], [0.55, 0.12, 0.42, 0.38], [1.1, 0.02, 0.34, 0.3], [1.5, -0.03, 0.27, 0.22]], 8, (i, j, u) => (u < -0.75 ? '#8f3040' : i === 0 || u > 0.8 ? RUST2 : RUST)),
    ...both((x) => [bit(RUST2, 0.13, 0.12, 0.26, x * 0.34, 0.53, 0.34), gem('#3a1a20', 0.05, 0.05, 0.06, x * 0.15, 0.1, 1.46), ...[0.5, 0.72, 0.94, 1.16, 1.36].map((z, i) => tooth(x * (0.36 - i * 0.03), -0.14, z, -0.2 - (i % 2) * 0.05))]),
    ...[0, 1, 2, 3].flatMap((k) => [-1, 1].map((q) => spike(QUILL[k % 2], 0.08, [q * 0.12, 0.56 - k * 0.04, 0.0 - k * 0.12], [q * 0.26, 0.95 - k * 0.05, -0.42 - k * 0.14], 3)))], [rex.head]);
  batch([loft([[-0.3, -0.1, 0.38, 0.2], [0.4, -0.12, 0.36, 0.16], [1.0, -0.1, 0.29, 0.13], [1.4, -0.06, 0.2, 0.1]], 8, (i, j, u) => (u > 0.4 ? '#d8586a' : SAND)), bit('#ff8f9a', 0.17, 0.07, 0.45, 0, 0.04, 0.6), ...both((x) => [0.62, 0.84, 1.06, 1.26].map((z, i) => tooth(x * (0.3 - i * 0.03), 0.0, z, 0.15)))], [rex.jaw]);
  batch([rod(RUST, 0.11, 0.07, [0, 0, 0], [0.08, -0.34, 0.1], 5), rod(RUST, 0.075, 0.05, [0.08, -0.34, 0.1], [0.04, -0.4, 0.42], 4), spike('#fff3d6', 0.045, [0.0, -0.4, 0.4], [-0.04, -0.52, 0.56], 3), spike('#fff3d6', 0.045, [0.08, -0.4, 0.4], [0.08, -0.52, 0.58], 3)], rex.arms);

  // ---- the two with horns
  const HX = 0.76, HZ = 0.65; // the line they argue along
  const horns = [-1, 1].map((sd, i) => {
    const w = walker({ kind: 'horns', i, sd, S: 1.0, duty: 0.6, run: 2.2, low: 0, dizzy: 0, sit: 0 }, LOOPS.horns.cx + HX * sd * 2.55, LOOPS.horns.cz + HZ * sd * 2.55, Math.atan2(-HX * sd, -HZ * sd), 0.95);
    const c = i ? ['#c98a5a', '#a76a4a'] : ['#8d9b52', '#6f7f42'];
    w.home = { x: w.root.position.x, z: w.root.position.z, ry: w.root.rotation.y };
    w.body = node(w.root, 0, 1.5, 0); w.head = node(w.body, 0, 0.12, 1.2);
    w.tail = chain(w.body, 0, 0, -1.2, 4, 0.5, 0.42, c, { back: true, tip: 0.6 });
    for (const [z, k, y, o] of [[-0.75, 1, 1.35, 0], [0.75, -1, 1.25, 0.25]]) for (const q of [-1, 1]) addLeg(w, q * 0.56, y, z, 0.68, y - 0.68, 0.32, c[1], { knee: k, off: o + (q > 0 ? 0.5 : 0) });
    addEyes(w.head, 0.36, 0.12, 0.42, 0.095, w);
    return w;
  });
  const HTINT = ['#ffffff', '#ffb089'];
  batch(shift([loft([[-1.45, 1.4, 0.32, 0.36], [-1.05, 1.5, 0.76, 0.76], [-0.2, 1.55, 0.98, 0.92], [0.6, 1.52, 0.9, 0.88], [1.15, 1.55, 0.56, 0.62]], 9, (i, j, u) => (cream(u) ? '#f2e6bd' : i % 2 && u > 0.35 ? '#6f7f42' : '#97a65a')),
    ...[0, 1, 2, 3, 4].map((k) => bit('#6f7f42', 0.16, 0.08, 0.16, 0, 2.4 - Math.abs(k - 2) * 0.06, -0.9 + k * 0.4))], 0, -1.5, 0), horns.map((w) => w.body), { colors: HTINT });
  batch((() => {
    const g = [loft([[-0.1, 0.05, 0.42, 0.45], [0.35, 0.02, 0.44, 0.42], [0.85, -0.16, 0.3, 0.3], [1.15, -0.26, 0.14, 0.24]], 8, (i, j, u) => (i > 1 ? '#e8d8a4' : u < -0.4 ? '#f2e6bd' : '#a9b765'))];
    const pos = [], N = 13, rim = (i, r) => { const a = -0.42 + (i / N) * (Math.PI + 0.84), k = r * (r > 1 ? (i % 2 ? 1.0 : 1.12) : 1); return [Math.cos(a) * k * 0.98, 0.18 + Math.sin(a) * k * 1.02, -0.08 - 0.42 * k * (0.5 + 0.5 * Math.sin(a))]; };
    for (let i = 0; i < N; i++) { const o = [0, 0.2, 0.05], a = rim(i, 0.72), b = rim(i + 1, 0.72), c = rim(i, 1.16), d = rim(i + 1, 1.16); pos.push(...o, ...a, ...b, ...a, ...c, ...b, ...b, ...c, ...d); }
    g.push(raw(pos, (c, i) => C(i % 3 ? '#ff8a5c' : Math.floor(i / 3) % 2 ? '#ffd27a' : '#c9cf6a'))); // the frill, scalloped and patterned
    g.push(...both((x) => [rod('#fff3d6', 0.13, 0.09, [x * 0.26, 0.3, 0.3], [x * 0.36, 0.72, 0.72], 6), spike('#fffaf0', 0.09, [x * 0.36, 0.72, 0.72], [x * 0.34, 0.95, 1.3], 6), spike('#e8d8a4', 0.13, [x * 0.4, -0.1, 0.25], [x * 0.68, -0.28, 0.2], 4)]), spike('#fff3d6', 0.12, [0, 0.12, 0.88], [0, 0.55, 1.05], 5));
    return g;
  })(), horns.map((w) => w.head), { colors: ['#ffffff', '#ffd9c4'] });

  // ---- the one with the plates, which are tuned
  const PLUM = '#7f6aa8', PLUM2 = '#63508e';
  const stego = walker({ kind: 'plates', th: 1.4, S: 1.05, duty: 0.64, run: 2, play: 0, sway: 0 }, LOOPS.plates.cx, LOOPS.plates.cz, 0, 1.08);
  stego.body = node(stego.root, 0, 1.7, 0);
  stego.neck = chain(stego.body, 0, -0.55, 1.2, 2, 0.42, 0.36, [PLUM, PLUM], { k: 0.8 });
  stego.head = node(stego.neck[1], 0, 0, 0.38);
  stego.tail = chain(stego.body, 0, -0.1, -1.35, 5, 0.58, 0.46, [PLUM2, PLUM], { back: true, tip: 0.55 });
  for (const [z, k, y, o] of [[-0.85, 1, 1.6, 0], [0.8, -1, 1.1, 0.25]]) for (const q of [-1, 1]) addLeg(stego, q * 0.52, y, z, y * 0.52, y * 0.48, 0.33, PLUM2, { knee: k, off: o + (q > 0 ? 0.5 : 0) });
  addEyes(stego.head, 0.19, 0.08, 0.2, 0.08, stego);
  batch(shift([loft([[-1.55, 1.55, 0.34, 0.4], [-1.05, 1.78, 0.7, 0.74], [-0.25, 1.88, 0.86, 0.95], [0.55, 1.6, 0.78, 0.82], [1.1, 1.22, 0.48, 0.52], [1.35, 1.1, 0.34, 0.36]], 9, (i, j, u) => (cream(u) ? '#f0dcb8' : (i * 3 + j) % 4 === 0 ? PLUM2 : PLUM))], 0, -1.7, 0), [stego.body]);
  batch([loft([[-0.12, 0, 0.21, 0.21], [0.18, 0.03, 0.24, 0.22], [0.5, -0.04, 0.17, 0.14], [0.66, -0.07, 0.11, 0.09]], 7, (i, j, u) => (u < -0.4 ? '#f0dcb8' : i > 1 ? '#a593c8' : PLUM))], [stego.head]);
  const PLATE = [C('#ff9a4a'), C('#ffd05a')], plates = [], plateHot = [];
  for (const [z, y, s] of [[1.15, 0.0, 0.42], [0.85, 0.35, 0.58], [0.5, 0.62, 0.74], [0.12, 0.82, 0.88], [-0.28, 0.92, 0.98], [-0.68, 0.86, 0.92], [-1.05, 0.66, 0.78]]) { const o = node(stego.body, plates.length % 2 ? 0.17 : -0.17, y, z); o.rotation.set(-(z - 0.1) * -0.35, 0, plates.length % 2 ? -0.2 : 0.2); o.userData.s = [s, s, s]; o.userData.big = s; plates.push(o); }
  for (const [i, s] of [[0, 0.62], [1, 0.5], [2, 0.4]]) { const o = node(stego.tail[i], i % 2 ? -0.08 : 0.08, stego.tail[i].userData.s[1] * 0.8, 0.25); o.rotation.set(0.5, 0, i % 2 ? 0.2 : -0.2); o.userData.s = [s, s, s]; o.userData.big = s; plates.push(o); }
  for (const [i, sd, z] of [[4, -1, 0.15], [4, 1, 0.15], [4, -1, 0.5], [4, 1, 0.5]]) { const o = node(stego.tail[i], sd * 0.12, 0.08, z); o.rotation.set(0.35, 0, -sd * 0.95); o.userData.s = [0.8, 0.82, 0.24]; plates.push(o); }
  const TUNED = 10; // plates that play; the rest are tail spikes
  const plateMesh = batch((() => { // a kite-shaped plate, thick enough to catch the light, pointing up
    const O = [[0, -0.12], [0.36, 0.3], [0.2, 0.75], [0, 1.05], [-0.2, 0.75], [-0.36, 0.3]], pos = [];
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const a = O[i], b = O[(i + 1) % 6]; pos.push(s * 0.11, 0.38, 0, 0, a[1], a[0], 0, b[1], b[0]); }
    return raw(pos, (c) => C('#ffffff').multiplyScalar(c.y > 0.55 ? 1 : 0.84));
  })(), plates, { colors: plates.map((p, i) => (i < TUNED ? PLATE[i % 2] : C('#fff3d6'))) });
  for (let i = 0; i < TUNED; i++) plateHot.push(0);

  // ---- the crested mother, her eggs and babies
  const LEAF = '#7fae4a', LEAF2 = '#5a8c44', CREST = '#ff6f52';
  const mother = walker({ kind: 'mother', th: 2.5, S: 1.1, duty: 0.6, run: 2.2, honk: 0, nuzzle: 0 }, NEST.x, NEST.z, 0, 0.9);
  mother.body = node(mother.root, 0, 1.75, 0);
  mother.neck = chain(mother.body, 0, 0.12, 1.0, 3, 0.45, 0.42, [LEAF, LEAF2], { k: 0.86 });
  mother.head = node(mother.neck[2], 0, 0, 0.4);
  mother.tail = chain(mother.body, 0, 0.02, -1.1, 5, 0.55, 0.5, [LEAF2, LEAF], { back: true, tip: 0.8 });
  for (const [z, k, y, r, o] of [[-0.6, 1, 1.7, 0.37, 0], [0.75, -1, 1.35, 0.2, 0.25]]) for (const q of [-1, 1]) addLeg(mother, q * 0.46, y, z, y * 0.52, y * 0.48, r, LEAF2, { knee: k, off: o + (q > 0 ? 0.5 : 0) });
  addEyes(mother.head, 0.24, 0.12, 0.2, 0.09, mother);
  batch(shift([loft([[-1.25, 1.75, 0.38, 0.42], [-0.7, 1.78, 0.68, 0.74], [0.1, 1.7, 0.7, 0.74], [0.75, 1.72, 0.52, 0.56], [1.1, 1.85, 0.36, 0.42]], 9, (i, j, u) => (cream(u) ? '#fbeec2' : i % 2 && u > 0 ? LEAF2 : LEAF))], 0, -1.75, 0), [mother.body]);
  batch([loft([[-0.16, 0, 0.25, 0.26], [0.16, 0.02, 0.27, 0.26], [0.5, -0.06, 0.16, 0.15], [0.74, -0.1, 0.24, 0.08], [0.9, -0.12, 0.17, 0.05]], 8, (i, j, u) => (i > 1 ? '#f2c46a' : u < -0.4 ? '#fbeec2' : LEAF)),
    rod(CREST, 0.14, 0.13, [0, 0.16, 0.24], [0, 0.5, -0.2], 6), rod('#ff8f5a', 0.13, 0.09, [0, 0.5, -0.2], [0, 0.68, -0.72], 6, false)], [mother.head]);
  const EGGS = [[-0.42, -0.28], [0.4, -0.34], [-0.34, 0.42], [0.44, 0.36]], ETINT = ['#aee4ff', '#ffd2b0', '#d9c4ff', '#c2f0c0'];
  const cups = [], caps = [], babies = [];
  EGGS.forEach(([dx, dz], i) => {
    const cup = node(rig, NEST.x + dx, 0.2, NEST.z + dz, i * 1.7, 0.4);
    cups.push(cup); caps.push(node(rig, NEST.x + dx, 0.2, NEST.z + dz, i * 1.7, 0.4));
    const b = node(rig, NEST.x + dx, 0.2, NEST.z + dz, 0, TINY);
    addEyes(b, 0.25, 0.86, 0.38, 0.1, null);
    babies.push({ root: b, i, out: 0, up: 0, flip: 0, x: cup.position.x, z: cup.position.z });
  });
  const shell = (upper) => { // half an egg with a zigzag edge; the middle of the egg is y = 0.75
    const n = 10, pos = [], R = (y) => 0.72 * Math.sqrt(Math.max(0, 1 - Math.pow((y - 0.75) / (y > 0.75 ? 1.05 : 0.8), 2))), rows = upper ? [0, 0.95, 1.4, 1.72] : [0, 0.45, 0.12, 0];
    const at = (i, j) => { const a = ((j + (i > 1 ? 0.5 * (i - 1) : 0)) / n) * TAU, y = i ? rows[i] : 0.75 + (j % 2 ? 0.13 : -0.13); return [Math.cos(a) * R(y), y, Math.sin(a) * R(y)]; };
    for (let i = 0; i < 3; i++) for (let j = 0; j < n; j++) { const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1); if (upper) pos.push(...a, ...c, ...b, ...b, ...c, ...d); else pos.push(...a, ...b, ...c, ...b, ...d, ...c); }
    return raw(pos, () => (rand() < 0.2 ? C('#a98f8a') : jit('#ffffff', 0.05)));
  };
  batch(shell(false), cups, { colors: ETINT }); batch(shell(true), caps, { colors: ETINT });
  batch([bit('#ffffff', 0.27, 0.27, 0.38, 0, 0.4, 0), bit('#ffffff', 0.27, 0.27, 0.27, 0, 0.8, 0.22), rod('#ffffff', 0.17, 0.2, [0, 0.5, 0.05], [0, 0.72, 0.16], 6), bit('#ffd27a', 0.14, 0.07, 0.15, 0, 0.74, 0.48), rod('#ff8f5a', 0.08, 0.06, [0, 0.98, 0.18], [0, 1.16, 0.0], 5, false),
    bit('#fbeec2', 0.2, 0.2, 0.3, 0, 0.33, 0.1), spike('#dfe8c0', 0.17, [0, 0.42, -0.26], [0, 0.5, -0.85], 5), ...both((x) => [rod('#c6d8a0', 0.1, 0.07, [x * 0.15, 0.32, -0.02], [x * 0.15, 0, 0.02], 5), gem('#ffb35a', 0.09, 0.05, 0.14, x * 0.15, 0.03, 0.08), rod('#c6d8a0', 0.045, 0.03, [x * 0.2, 0.48, 0.24], [x * 0.24, 0.34, 0.4], 4)])], babies.map((b) => b.root), { colors: ['#a5d860', '#8fd6a0', '#d0dc5c', '#9fcf50'] });

  // ---- the feathered runners
  const PACKC = ['#ff7f9c', '#ffb14a', '#ff6a5a', '#c98bff', '#ffd84a'];
  const pack = PACKC.map((c, i) => {
    const w = walker({ kind: 'runner', i, lag: i * 0.17, lat: [0, 0.4, -0.35, 0.3, -0.15][i], S: 1.15, duty: 0.45, run: 6, leap: 0, peck: 0 }, 0, 0, 0, [0.95, 0.85, 0.9, 0.8, 0.72][i]);
    w.body = node(w.root, 0, 1.02, 0); w.head = node(w.body, 0, 0.18, 0.45);
    for (const q of [-1, 1]) addLeg(w, q * 0.15, 1.02, 0, 0.45, 0.48, 0.14, i % 2 ? '#5a4a6a' : '#4a5a7a', { off: q > 0 ? 0.5 : 0, two: 0.28 });
    addEyes(w.head, 0.13, 0.47, 0.24, 0.07, w);
    return w;
  });
  batch(shift([loft([[-0.42, 1.06, 0.1, 0.11], [-0.15, 1.04, 0.22, 0.24], [0.2, 1.06, 0.22, 0.25], [0.5, 1.16, 0.13, 0.17]], 7, (i, j, u) => (u < -0.4 ? '#fff6e0' : i % 2 ? '#d8d8e8' : '#ffffff')), rod('#c8c8dc', 0.09, 0.03, [0, 1.06, -0.4], [0, 1.16, -1.2], 5),
    raw([-0.05, 1.14, -0.7, -0.3, 1.2, -1.45, 0, 1.17, -1.65, 0.05, 1.14, -0.7, 0, 1.17, -1.65, 0.3, 1.2, -1.45, -0.04, 1.14, -0.85, 0, 1.17, -1.65, 0.04, 1.14, -0.85], (c, i) => C(i < 2 ? '#7a78b8' : '#ffffff')),
    ...both((x) => [raw([x * 0.2, 1.08, 0.34, x * 0.5, 0.82, 0.1, x * 0.24, 0.98, -0.12, x * 0.5, 0.82, 0.1, x * 0.44, 0.78, -0.22, x * 0.24, 0.98, -0.12], (c, i) => C(i ? '#7a78b8' : '#eeeef8'))])], 0, -1.02, 0), pack.map((w) => w.body), { colors: PACKC });
  batch([rod('#ffffff', 0.12, 0.08, [0, -0.06, -0.06], [0, 0.36, 0.1], 6), loft([[-0.04, 0.42, 0.09, 0.1], [0.12, 0.45, 0.14, 0.13], [0.34, 0.4, 0.08, 0.08], [0.52, 0.36, 0.05, 0.05]], 6, (i, j, u) => (i > 1 ? '#fff0d0' : u < -0.4 ? '#fff6e0' : '#ffffff')), ...[0, 1, 2].map((k) => spike('#8a86c8', 0.05, [0, 0.54 - k * 0.05, 0.08 - k * 0.07], [0, 0.82 - k * 0.1, -0.14 - k * 0.1], 3))], pack.map((w) => w.head), { colors: PACKC });

  // ---- flying reptiles
  const FURL = '#f6ead0';
  const flyers = [0, 1, 2].map((i) => {
    const root = node(rig, 0, 11, 0, 0, [1.05, 0.9, 0.78][i]), wings = [-1, 1].map((sd) => { const a = node(root, sd * 0.2, 0.08, 0.1); a.scale.x = sd; const b = node(a, 1.35, 0, 0); a.userData.s = b.userData.s = [1.35, 1, 1.35]; return { sd, a, b }; });
    addEyes(root, 0.13, 0.27, 0.98, 0.075, null);
    return { root, wings, i, dive: 0, a0: [0, 2.3, 4.3][i], ry: 0, pitch: 0, at: 0, tx: 0, tz: 0 };
  });
  batch([loft([[-0.65, 0, 0.07, 0.07], [-0.2, 0, 0.22, 0.2], [0.35, 0.05, 0.22, 0.21], [0.62, 0.14, 0.1, 0.11], [0.85, 0.22, 0.1, 0.11]], 7, FURL), loft([[0.78, 0.24, 0.12, 0.13], [1.0, 0.25, 0.15, 0.15], [1.25, 0.2, 0.09, 0.09], [2.0, 0.08, 0.02, 0.03]], 6, (i) => (i > 1 ? '#ffb03a' : FURL)),
    raw([0, 0.34, 1.02, 0, 0.78, 0.2, 0, 0.26, 0.76, 0, 0.34, 1.02, 0, 0.36, 1.25, 0, 0.78, 0.2], (c, i) => C(i ? '#ff5a7a' : '#e23f6a')), ...both((x) => rod(FURL, 0.05, 0.03, [x * 0.1, -0.05, -0.5], [x * 0.2, -0.1, -1.05], 3))], flyers.map((f) => f.root));
  const WINGC = ['#ffffff', '#ffe0c0', '#d0e8ff'].flatMap((c) => [c, c]);
  batch([raw([0, 0, 0.3, 0, 0, -0.55, 1, 0.02, 0.42, 1, 0.02, 0.42, 0, 0, -0.55, 1, 0.02, -0.26], (c, i) => C(i ? '#4f6fb8' : '#6f8fd0')), rod(FURL, 0.07, 0.05, [0, 0.02, 0.3], [1, 0.03, 0.42], 4)], flyers.flatMap((f) => f.wings.map((w) => w.a)), { colors: WINGC });
  batch([raw([0, 0.02, 0.42, 0, 0.02, -0.26, 0.7, 0, 0.05, 0.7, 0, 0.05, 0, 0.02, -0.26, 1.4, 0, -0.52, 0, 0.02, 0.42, 0.7, 0, 0.05, 0.72, 0.01, 0.16], (c, i) => C(['#4f6fb8', '#ff7f6a', '#ffb03a'][i])), rod(FURL, 0.05, 0.015, [0, 0.03, 0.42], [1.4, 0.0, -0.5], 3)], flyers.flatMap((f) => f.wings.map((w) => w.b)), { colors: WINGC });

  // ---- parts shared by everybody
  const DARKBACK = C('#e2e2ea'), PALE = C('#ffffff').multiply(new THREE.Color(1.55, 1.42, 1.2));
  batch((() => { // one piece of neck or tail along +z, with a rounded start that fills the gap when it bends
    const n = 7, pos = [], R = [[-0.14, 0.72], [0.02, 1.0], [1.03, TAPER]], at = (i, j) => { const a = ((j + 0.5) / n) * TAU; return [Math.cos(a) * R[i][1], Math.sin(a) * R[i][1], R[i][0]]; };
    for (let i = 0; i < 2; i++) for (let j = 0; j < n; j++) { const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1); pos.push(...a, ...b, ...c, ...b, ...d, ...c); }
    return raw(pos, (c) => (c.y < -0.45 ? PALE : c.y > 0.6 ? DARKBACK : C('#ffffff')));
  })(), segs, { colors: segCol });
  batch(raw((() => { const pos = [], n = 6; for (let j = 0; j < n; j++) { const a = ((j + 0.5) / n) * TAU, b = ((j + 1.5) / n) * TAU; pos.push(Math.cos(a), Math.sin(a), -0.05, Math.cos(b), Math.sin(b), -0.05, 0, 0.1, 1); } return pos; })(), () => C('#ffffff')), tips, { colors: tipCol });
  batch([prep(new THREE.CylinderGeometry(1, 0.68, 1.02, 7, 1, true), C('#ffffff')).translate(0, -0.5, 0), prep(new THREE.CylinderGeometry(0.55, 1, 0.28, 7, 1, true), C('#eeeef2')).translate(0, 0.14, 0)], limbs, { colors: limbCol });
  batch([prep(new THREE.CylinderGeometry(0.98, 0.82, 0.72, 7, 1, true), C('#ffffff')).translate(0, -0.34, 0), prep(new THREE.CylinderGeometry(0.82, 1.12, 0.3, 7, 1, true), C('#e4e4ea')).translate(0, -0.85, 0), ...[-0.55, 0, 0.55].map((x) => gem('#fff6e0', 0.24, 0.07, 0.2, x, -0.94, 1.0 - Math.abs(x) * 0.35))], pads, { colors: padCol });
  batch([rod('#ffffff', 0.17, 0.13, [0, 0.05, 0], [0, -0.86, 0.5], 5), bit('#f0f0f4', 0.17, 0.12, 0.2, 0, -0.88, 0.52), ...[-0.42, 0, 0.42].flatMap((a) => [rod('#ffffff', 0.12, 0.08, [Math.sin(a) * 0.1, -0.88, 0.52], [Math.sin(a) * 0.62, -0.93, 0.52 + Math.cos(a) * 0.62], 4), spike('#fff6e0', 0.07, [Math.sin(a) * 0.6, -0.92, 0.5 + Math.cos(a) * 0.6], [Math.sin(a) * 0.82, -0.99, 0.5 + Math.cos(a) * 0.85], 3)])], claws, { colors: clawCol });
  batch([paint(prep(new THREE.IcosahedronGeometry(1, 0)), () => C('#fff4d2')), gem('#23181c', 0.42, 0.72, 0.62, 0.68, 0, 0.1), gem('#ffffff', 0.18, 0.24, 0.2, 0.98, 0.32, 0.34)], eyes, { cast: false, mat: eyeMat });

  // ---- plants that sway and shake: ferns, tree-fern crowns and cycads share one part, conifer pads another
  const FERNS = [];
  for (const [x, z, s] of [[-14.6, 9.4, 1.0], [-16.4, 15.6, 1.3], [-11.0, 15.4, 0.9], [-1.4, 11.0, 0.7], [0.2, 16.0, 0.9], [4.0, 16.8, 0.8], [13.8, 9.0, 0.9], [15.2, 13.2, 1.1], [18.8, 12.8, 1.2], [12.6, 5.6, 0.7], [19.4, -0.6, 1.0], [16.8, -4.6, 0.9], [17.6, -12.4, 1.2], [10.6, -11.4, 0.8], [4.6, -15.6, 1.1], [-0.6, -12.6, 0.9], [0.4, -15.2, 1.1],
    [-5.8, -12.8, 1.0], [-6.2, -15.2, 1.2], [-12.4, -5.0, 0.8], [-15.8, -5.8, 1.1], [-18.8, 0.6, 1.0], [-12.2, 0.9, 0.7], [-12.0, 6.6, 0.75], [1.0, 9.4, 0.65], [-1.9, 0.9, 0.7], [1.9, -1.2, 0.8], [0.2, 1.1, 0.65], [8.6, 17.4, 0.9], [-8.6, 9.6, 0.65]]) FERNS.push([x, z, s]);
  for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU, r = 21 + rand() * 7; FERNS.push([Math.cos(a) * r, Math.sin(a) * r, 1.3 + rand() * 0.8]); } // the outer ring, low enough for the camera to pass over
  const plants = [], plantCol = [], padsUp = [], padsCol = [];
  const plant = (list, cols, color, x, y, z, s, sy, kind, no) => { const o = node(flora, x, y, z, rand() * TAU); o.userData = { s: [s, sy, s], shake: 0, phase: rand() * 9, kind, no, sway: kind === 'fern' ? 0 : 0.02, ry: o.rotation.y }; o.matrixAutoUpdate = false; o.updateMatrix(); list.push(o); cols.push(jit(color, 0.1)); return o; };
  FERNS.forEach(([x, z, s], i) => plant(plants, plantCol, ['#5fae48', '#7cc24e', '#469a50'][i % 3], x, heightAt(x, z) - 0.05, z, s, s, 'fern', i));
  CYCADS.forEach(([x, z, s], i) => plant(plants, plantCol, '#8cc850', x, 0.95 * s, z, s * 1.05, s * 1.25, 'cycad', i));
  const crowns = TREES.map((t, i) => { const [x, y, z] = crownAt(t); return t[4] === 'pad' ? plant(padsUp, padsCol, '#4f9a48', x, y, z, t[3], t[3], 'tree', i) : plant(plants, plantCol, '#6dbb4a', x, y, z, 2.1 * t[3], 1.7 * t[3], 'tree', i); });
  batch((() => { // eight arching fronds, folded along the rib, with a feathery edge
    const pos = [], rows = [[0.05, 0.1, 0.06], [0.52, 0.7, 0.26], [1.12, 0.72, 0.24], [1.6, 0.2, 0]];
    for (let f = 0; f < 8; f++) {
      const a = (f / 8) * TAU + (f % 2) * 0.12, k = f % 2 ? 0.86 : 1.06, c = Math.cos(a), s = Math.sin(a), at = (i, side, w = rows[i][2]) => { const [r, y] = rows[i], q = side * w * 1.25; return [(c * r - s * q) * k, y * (f % 2 ? 1.25 : 0.95) - Math.abs(side) * 0.1, (s * r + c * q) * k]; };
      for (const sd of [-1, 1]) { for (let i = 0; i < 2; i++) pos.push(...at(i, 0), ...at(i, sd), ...at(i + 1, 0), ...at(i, sd), ...at(i + 1, sd, rows[i + 1][2] * (i ? 0.75 : 0.85)), ...at(i + 1, 0)); pos.push(...at(2, 0), ...at(2, sd), ...at(3, 0)); }
    }
    return raw(pos, (c, i) => C('#ffffff').multiplyScalar((i % 5 % 2 ? 1.06 : 0.86) * (0.7 + 0.35 * Math.min(Math.hypot(c.x, c.z), 1))));
  })(), plants, { colors: plantCol, mat: floraMat, list: leafy });
  batch([[0, 0.35, 0, 1.5], [0.2, -0.55, 0.15, 2.15], [-0.35, 1.05, -0.1, 0.95]].map(([x, y, z, r]) => { // layered parasols
    const g = new THREE.ConeGeometry(r, r * 0.42, 9, 1), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) { const a = Math.round((Math.atan2(p.getZ(i), p.getX(i)) / TAU) * 9 + 9) % 9, k = Math.hypot(p.getX(i), p.getZ(i)) > 0.1 ? (a % 2 ? 0.84 : 1.12) : 0; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); p.setY(i, p.getY(i) - (a % 2 ? 0.0 : 0.16) + (k ? 0 : 0.25)); }
    const o = prep(g).translate(x, y, z); o.computeVertexNormals();
    return paint(o, (c, i) => C('#ffffff').multiplyScalar(i % 3 === 0 ? 1.12 : c.y < y - r * 0.12 ? 0.72 : 0.94));
  }), padsUp, { colors: padsCol, mat: floraMat, list: leafy });

  // ---- glowing mushrooms, dragonflies, leaping fish
  const caps2 = MUSH.map(([x, z, s], i) => { const o = node(rig, x, heightAt(x, z) - 0.03, z, i * 1.3, s * 1.15); o.userData.hop = 0; o.userData.size = s * 1.15; return o; });
  batch([prep(new THREE.CylinderGeometry(0.12, 0.17, 0.85, 6, 1, true), C('#d8f2e8')).translate(0, 0.42, 0), prep(new THREE.ConeGeometry(0.58, 0.5, 9, 2, true), null).translate(0, 1.0, 0), prep(new THREE.CircleGeometry(0.58, 9), C('#1f8fb0')).rotateX(Math.PI / 2).translate(0, 0.75, 0), ...[0, 1, 2, 3, 4].map((i) => gem('#f0ffd8', 0.09, 0.06, 0.09, Math.cos(i * 1.26) * 0.3, 1.0, Math.sin(i * 1.26) * 0.3))].map((g, i) => (i === 1 ? paint(g, (c, f) => jit(f % 2 ? '#2cc8e0' : '#46e0e8', 0.06)) : g)), caps2, { mat: glowMat });
  const drags = Array.from({ length: 6 }, (_, i) => { const o = node(rig, 0, -9, 0, 0, 0.9); o.userData.seed = [[-3.4, 9.6], [4.2, 9.0], [8.4, 5.2], [-9.0, 4.8], [3.0, -8.6], [-7.0, -6.2]][i]; return o; });
  batch([rod('#ffffff', 0.05, 0.03, [0, 0, 0.1], [0, 0, -0.75], 5), bit('#ffffff', 0.09, 0.1, 0.16, 0, 0.02, 0.16), gem('#ffe27a', 0.1, 0.09, 0.08, 0, 0.04, 0.33), ...both((x) => raw([x * 0.04, 0.06, 0.18, x * 0.72, 0.16, 0.3, x * 0.7, 0.16, 0.12, x * 0.04, 0.06, 0.02, x * 0.7, 0.13, 0.02, x * 0.62, 0.13, -0.18], () => C('#f4ffff')))], drags, { cast: false, colors: ['#3fd0ff', '#ff6a8a', '#7fe05a', '#ffb03a', '#b98bff', '#3fe0c0'] });
  const FISHN = 5, fish = Array.from({ length: FISHN }, () => node(rig, 0, -9, 0, 0, TINY));
  const fishMesh = batch([loft([[-0.42, 0, 0.03, 0.08], [0, 0, 0.12, 0.19], [0.4, 0, 0.03, 0.06]], 6, (i, j, u) => (u < -0.2 ? '#fff3d6' : '#ff9a5a')), raw([0, 0, -0.36, 0, 0.24, -0.66, 0, -0.2, -0.64, 0, 0.17, 0.12, 0, 0.32, -0.12, 0, 0.14, -0.16], () => C('#e8603f'))], fish, { cast: false });
  fishMesh.visible = false;

  // ---- one-off characters that are only there when something happens
  const extra = (geoms, mat = propMat) => { const m = mesh(mergeGeometries(geoms), mat, true); m.visible = false; m.rotation.order = 'YXZ'; group.add(m); return m; };
  const turtle = extra([paint(prep(new THREE.IcosahedronGeometry(1, 1)).scale(0.85, 0.5, 1.0), (c) => jit(c.y > 0.1 ? '#5f9c5a' : '#e8d49a', 0.12)), bit('#a8cf7a', 0.27, 0.25, 0.32, 0, 0.12, 1.18), ...both((x) => [gem('#23181c', 0.06, 0.08, 0.07, x * 0.19, 0.2, 1.32), bit('#a8cf7a', 0.5, 0.08, 0.24, x * 1.05, 0, 0.55), bit('#a8cf7a', 0.32, 0.08, 0.2, x * 0.8, 0, -0.7)])]);
  const mouse = extra([bit('#9a7560', 0.2, 0.19, 0.3, 0, 0.2, 0), bit('#9a7560', 0.15, 0.15, 0.2, 0, 0.32, 0.3), gem('#ff9aa0', 0.05, 0.04, 0.05, 0, 0.3, 0.52), rod('#e0a898', 0.03, 0.01, [0, 0.2, -0.28], [0, 0.4, -0.75], 4), ...both((x) => [bit('#ffc0b8', 0.1, 0.11, 0.04, x * 0.13, 0.48, 0.24), gem('#1a1214', 0.035, 0.045, 0.035, x * 0.1, 0.36, 0.44)])]);
  const jet = extra([paint(prep(new THREE.CylinderGeometry(0.75, 0.42, 1, 8, 3, true)), (c, i) => C(['#ffffff', '#c8f0f6', '#eafcff'][i % 3])).translate(0, 0.5, 0)], fallMat);
  const blob2 = extra([paint(prep(new THREE.IcosahedronGeometry(1, 1)), (c, i) => C(c.y > 0.55 && c.x < 0.2 ? '#6a5a78' : '#241d2a'))]);
  const bow = (() => { // a rainbow over the falls
    const pos = [], cols = [], bands = ['#ff3a3a', '#ff9a2a', '#ffe83a', '#4fe05a', '#3fa0ff', '#a05aff'];
    bands.forEach((c, b) => { for (let i = 0; i < 18; i++) { const p = (k, r) => { const a = (k / 18) * Math.PI; return [Math.cos(a) * r, Math.sin(a) * r, 0]; }, r1 = 5.2 - b * 0.24, r0 = r1 - 0.24; pos.push(...p(i, r1), ...p(i + 1, r1), ...p(i, r0), ...p(i + 1, r1), ...p(i + 1, r0), ...p(i, r0)); cols.push(C(c), C(c)); } });
    const m = new THREE.Mesh(raw(pos, (c, i) => cols[i]), bowMat), [x, z] = cliffAt(0, 1.9);
    m.position.set(x, -0.3, z); m.rotation.y = FALL.ry; m.visible = false; m.renderOrder = 3; group.add(m);
    return m;
  })();
  // Footprints, sleepers' Zs, shooting stars: small instanced pools written straight to
  const pool = (geom, mat, n) => { const m = new THREE.InstancedMesh(geom, mat, n); m.frustumCulled = false; m.instanceMatrix.array.fill(0); m.visible = false; group.add(m); return m; };
  const PRINTS = 9, prints = pool(mergeGeometries([[0, 0], [-0.5, 1], [0, 1], [0.5, 1]].map(([a, toe]) => { const c = Math.cos(a), s = Math.sin(a), l = toe ? 0.72 : 0.3, w = toe ? 0.13 : 0.24, o = toe ? 0.12 : -0.18, P = (u, v) => [s * v - c * u, 0, c * v + s * u]; return raw([...P(-w, o), ...P(w, o), ...P(w * 0.8, o + l * 0.6), ...P(-w, o), ...P(w * 0.8, o + l * 0.6), ...P(-w * 0.8, o + l * 0.6), ...P(-w * 0.8, o + l * 0.6), ...P(w * 0.8, o + l * 0.6), ...P(0, o + l)], () => C('#3a2a1a')); })), markMat, PRINTS);
  const ZN = 10, zeds = pool(mergeGeometries([prep(new THREE.PlaneGeometry(0.7, 0.16)).translate(0, 0.32, 0), prep(new THREE.PlaneGeometry(0.7, 0.16)).translate(0, -0.32, 0), prep(new THREE.PlaneGeometry(0.84, 0.16)).rotateZ(0.75)]), zMat, ZN);
  const MET = 14, meteors = pool(new THREE.ConeGeometry(0.55, 20, 4, 1).rotateX(Math.PI / 2), streakMat, MET), metS = Array.from({ length: MET }, () => ({ t: 9, wait: 0, p: V(), d: V(), q: new THREE.Quaternion() }));

  // ---- smoke from the crater, and ash when it blows
  const PUFFS = 46, puffs = Array.from({ length: PUFFS }, () => ({ age: 99, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, size: 1, hot: 0 }));
  const smoke = new THREE.InstancedMesh(prep(new THREE.IcosahedronGeometry(1, 1), C('#ffffff')), smokeMat, PUFFS);
  for (let i = 0; i < PUFFS; i++) smoke.setColorAt(i, C('#ffffff'));
  smoke.instanceMatrix.array.fill(0); smoke.frustumCulled = false; group.add(smoke);

  // ---------------------------------------------------------- effects
  const fx = makeParticles(group, 340), hot = makeParticles(group, 200);
  const sched = makeScheduler(), idle = makeScheduler(); // idle: things that happen by themselves, which must not hold the camera still
  const DUST = ['#d8b27a', '#c49a62', '#ead0a0'], WET = ['#ffffff', '#d2f4f4', '#8fdcdc'], GREEN = ['#8cc850', '#5fae48', '#c8d85a'], EMBER = [C('#ffd24a').multiplyScalar(1.6), C('#ff8a1e').multiplyScalar(1.6), C('#ff4a1a').multiplyScalar(1.5)], STARS = [C('#fff27a').multiplyScalar(1.4), C('#ffffff').multiplyScalar(1.4), C('#ffb03a').multiplyScalar(1.4)];
  const dust = (x, z, n = 10, big = 1) => fx.emit(n, x, heightAt(x, z) + 0.12, z, { color: DUST, speed: 1.3 * big, up: 1.8 * big, size: 0.13 * big, life: 0.9, g: 2.2, drag: 1.2, jitter: 0.5 });
  const spray = (x, y, z, n = 14, up = 4, wide = 1.7) => fx.emit(n, x, y, z, { color: WET, speed: wide, up, size: 0.11, life: 0.9, g: 9, jitter: 0.3 });
  const leaves = (x, y, z, n, wide) => fx.emit(n, x, y, z, { color: GREEN, speed: 1.1, up: 0.6, size: 0.13, life: 2.4, g: 1.5, drag: 0.9, jitter: wide });
  const bump = (k, a, b) => smoothstep(0, a, k) * (1 - smoothstep(b, 1, k)); // 0 -> 1 -> 0
  const turn = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const nod = (t, ph, f = 0.33) => smoothstep(-0.35, 0.35, Math.sin(t * f + ph)); // slowly alternates between two positions
  const placeOn = (o, lp, th, lat = 0) => { o.position.x = lp.cx + (lp.rx + lat) * Math.cos(th); o.position.z = lp.cz + (lp.rz + lat) * Math.sin(th); o.rotation.y = Math.atan2(-(lp.rx + lat) * Math.sin(th), (lp.rz + lat) * Math.cos(th)); };
  const pace = (lp, th) => Math.hypot(lp.rx * Math.sin(th), lp.rz * Math.cos(th)); // distance covered per radian here
  let shakeAll = 0, tremble = 0, panic = 0, sleepy = 0, isNight = false, dimLava = 1, haloK = 0;
  const wakeUp = (w) => { w.wake = 1; };

  // ---------------------------------------------------------- what taps do
  function erupt() { // the big one
    if (sched.has('erupt')) { audio.play('dn_boom', null, 0.5); return; }
    audio.play('dn_erupt', null);
    for (const w of walkers) wakeUp(w);
    let next = 0, blown = 0, thrown = 0;
    const rocks = [];
    sched.play('erupt', 19, (k, t) => {
      tremble = Math.max(bump(clamp01(t / 2.6), 0.6, 0.95) * 0.5, bump(clamp01((t - 2.4) / 9), 0.02, 0.5)); // builds, then bangs
      shakeAll = Math.max(shakeAll, tremble * 0.05);
      blast = bump(clamp01((t - 2.4) / 11.5), 0.03, 0.62); flow = Math.max(smoothstep(2.6, 11, t), 0); cool = smoothstep(12, 18.4, t);
      panic = bump(clamp01((t - 2.3) / 11), 0.06, 0.72);
      for (const w of walkers) w.wake = 1;
      if (t > 2.4 && !blown) { blown = 1; for (const o of crowns) o.userData.shake = 0.12; hot.emit(90, VOLC.x, VOLC.h + 1, VOLC.z, { color: EMBER, speed: 13, up: 30, size: 0.95, life: 3.6, g: 13, jitter: 6 }); }
      if (t > next && blast > 0.15) { next = t + 0.09; hot.emit(4, VOLC.x, VOLC.h, VOLC.z, { color: EMBER, speed: 9 * blast, up: 25 * blast, size: 0.8, life: 2.8, g: 13, jitter: 7 }); }
      while (thrown < 5 && t > 4.2 + thrown * 1.15) { // burning rocks that come down in the lake
        const a = [2.2, 0.4, 3.9, 1.4, 5.4][thrown++]; rocks.push({ t0: t, x: L.x + Math.cos(a) * 4.1, z: L.z + Math.sin(a) * 3.0, next: 0 });
        audio.play('dn_whistle', rocks[rocks.length - 1], 0.7);
      }
      for (const r of rocks) {
        const q = (t - r.t0) / 1.9;
        if (q < 1) { const x = lerp(VOLC.x * 0.4, r.x, q), z = lerp(VOLC.z * 0.4, r.z, q), y = lerp(24, WATER_Y, q) + Math.sin(q * Math.PI) * 9; hot.emit(2, x, y, z, { color: EMBER, speed: 0.3, up: 0.2, size: 0.42, life: 0.42, g: 0, jitter: 0.25 }); if (t > r.next) { r.next = t + 0.07; fx.emit(1, x, y, z, { color: '#6a5a62', speed: 0.3, up: 0.4, size: 0.34, life: 1.4, g: -0.4 }); } } else if (!r.wet) { r.wet = 1; spray(r.x, WATER_Y + 0.1, r.z, 26, 7.5, 2.4); fx.emit(12, r.x, WATER_Y + 0.4, r.z, { color: ['#ffffff', '#e6f2f2'], speed: 0.6, up: 2.6, size: 0.42, life: 2.2, g: -0.5, drag: 0.6, jitter: 0.7 }); audio.play('dn_hiss', r, 0.8); ripple = 1; }
      }
    }, () => { tremble = panic = blast = flow = cool = 0; });
  }
  let blast = 0, flow = 0, cool = 0, ripple = 0;

  let rexTurn = false;
  function rexAct() {
    if (sched.has('rex')) return;
    wakeUp(rex);
    if (sched.has('erupt')) { audio.play('dn_squeak', rex.root.position); return; }
    rexTurn = !rexTurn;
    if (rexTurn) { // the roar: breath in, then the whole valley shakes
      audio.play('dn_roar', null);
      let next = 0;
      sched.play('rex', 5.2, (k, t) => {
        rex.wake = 1;
        rex.gasp = bump(clamp01(t / 1.0), 0.6, 0.85); rex.roar = bump(clamp01((t - 0.85) / 3.6), 0.07, 0.82);
        shakeAll = Math.max(shakeAll, 0.075 * rex.roar); tremble = Math.max(tremble, 0.45 * rex.roar); cower = rex.roar;
        if (t > next && rex.roar > 0.4) { next = t + 0.05; rex.head.localToWorld(wp.set(0, -0.25, 1.5)); rex.head.getWorldDirection(wq); fx.emit(3, wp.x + wq.x * 0.6, wp.y + wq.y * 0.6, wp.z + wq.z * 0.6, { color: ['#ffffff', '#fff0c8'], speed: 2.4, up: 0.8, size: 0.13, life: 0.6, g: 0.6, drag: 0.6, jitter: 0.5 }); dust(rex.root.position.x, rex.root.position.z, 2, 1.2); }
        if (t > 1 && t - 0.2 < 1) startle(1);
      }, () => { rex.roar = rex.gasp = cower = 0; });
    } else { // an even bigger breath in... and a squeak comes out
      audio.play('dn_gasp', rex.root.position);
      let done = false;
      sched.play('rex', 5.0, (k, t) => {
        rex.wake = 1;
        rex.gasp = 1.35 * bump(clamp01(t / 1.9), 0.8, 0.96); rex.squeak = bump(clamp01((t - 1.85) / 3.1), 0.05, 0.85);
        if (t > 1.85 && !done) { done = true; audio.play('dn_squeak', rex.root.position); rex.head.localToWorld(wp.set(0, -0.2, 1.6)); hot.emit(5, wp.x, wp.y, wp.z, { color: STARS, speed: 0.8, up: 1.2, size: 0.07, life: 0.8, g: 1 }); }
      }, () => { rex.gasp = rex.squeak = 0; });
    }
  }
  let cower = 0, dash = 0;
  function startle(k) { for (const w of pack) w.leap = Math.max(w.leap, k); dash = Math.max(dash, 1); }

  function buttHeads(first) {
    if (sched.has('horns')) return;
    horns.forEach(wakeUp);
    if (sched.has('erupt')) { audio.play('dn_snort', horns[first].root.position); return; }
    audio.play('dn_snort', horns[first].root.position);
    let hit = 0, next = 0;
    sched.play('horns', 6, (k, t) => { // back off, paw the ground, charge, BONK; the one you tapped wins
      const back = smoothstep(0, 1.1, t) * 1.5, go = smoothstep(1.75, 2.25, t), after = clamp01((t - 2.25) / 3.75);
      horns.forEach((w, i) => {
        w.wake = 1;
        const lost = i !== first, rebound = (lost ? 1.5 : 0.35) * smoothstep(0, 0.13, after) * (1 - smoothstep(0.62, 1, after)), d = 2.55 + back * (1 - go) - 0.12 * bump(clamp01((t - 2.0) / 0.5), 0.5, 0.6) + rebound;
        w.root.position.x = LOOPS.horns.cx + HX * w.sd * d; w.root.position.z = LOOPS.horns.cz + HZ * w.sd * d;
        w.low = bump(clamp01(t / 2.6), 0.35, 0.9); w.dizzy = (lost ? 1 : 0.35) * bump(after, 0.08, 0.7); w.sit = lost ? bump(after, 0.12, 0.6) : 0;
        w.root.position.y = heightAt(w.root.position.x, w.root.position.z);
        if (t > 1 && t < 1.8 && t > next) { next = t + 0.16; dust(w.root.position.x + HX * w.sd * -1.1, w.root.position.z + HZ * w.sd * -1.1, 4, 1); }
      });
      if (t > 2.2 && !hit) { hit = 1; audio.play('dn_bonk', horns[0].root.position); hot.emit(26, LOOPS.horns.cx, 1.7, LOOPS.horns.cz, { color: STARS, speed: 4.2, up: 3.6, size: 0.17, life: 0.9, g: 5, sphere: true }); dust(LOOPS.horns.cx, LOOPS.horns.cz, 16, 1.6); tremble = Math.max(tremble, 0.5); }
      if (after > 0.1 && after < 0.65) { const w = horns[1 - first]; w.head.getWorldPosition(wp); for (let i = 0; i < 2; i++) { const a = t * 6 + i * Math.PI; if (Math.random() < 0.6) hot.emit(1, wp.x + Math.cos(a) * 0.9, wp.y + 1.3, wp.z + Math.sin(a) * 0.9, { color: STARS, speed: 0.05, up: 0, size: 0.13, life: 0.35, g: 0 }); } }
    }, () => horns.forEach((w) => { w.low = w.dizzy = w.sit = 0; w.root.position.set(w.home.x, heightAt(w.home.x, w.home.z), w.home.z); }));
  }

  const TUNE = [0, 4, 2, 6, 4, 8, 9, 7, 5, 6, 3, 1, 2, 4, 9]; // which plate sounds when; the notes are in dn_plates
  function playPlates() {
    if (sched.has('plates')) return;
    wakeUp(stego);
    audio.play('dn_plates', stego.root.position);
    let n = -1;
    sched.play('plates', 4.4, (k, t) => {
      stego.wake = 1; stego.play = bump(k, 0.06, 0.9);
      const q = Math.floor((t - 0.1) / 0.24);
      if (q > n && q < TUNE.length && q >= 0) { n = q; const p = plates[TUNE[q]]; plateHot[TUNE[q]] = 1; p.getWorldPosition(wp); hot.emit(3, wp.x, wp.y + 0.9, wp.z, { color: STARS, speed: 0.5, up: 2.2, size: 0.1, life: 0.9, g: 0.5 }); }
    }, () => { stego.play = 0; });
  }

  // The nest: 'eggs' -> (hatching) -> 'out', trotting after mother -> (home to bed) -> 'eggs'
  let brood = 'eggs', outFor = 0;
  function hatch() {
    if (sched.has('hatch')) return;
    if (brood === 'out') { babyFlip(); return; }
    wakeUp(mother);
    audio.play('dn_hatch', NEST);
    const popped = [0, 0, 0, 0];
    sched.play('hatch', 5.6, (k, t) => {
      mother.wake = 1;
      babies.forEach((b, i) => {
        const p = t - 0.7 - i * 0.55, w = smoothstep(-0.7, -0.05, p) * (p < 0 ? 1 : 0), cup = cups[i];
        cup.rotation.z = Math.sin(t * 24 + i) * 0.2 * w; cup.rotation.x = Math.cos(t * 19 + i) * 0.13 * w;
        if (p < 0) { caps[i].rotation.copy(cup.rotation); return; }
        if (!popped[i]) { popped[i] = 1; hot.emit(9, cup.position.x, 0.7, cup.position.z, { color: STARS, speed: 1.6, up: 2.8, size: 0.09, life: 0.8, g: 4 }); fx.emit(7, cup.position.x, 0.6, cup.position.z, { color: ETINT[i], speed: 1.4, up: 2.6, size: 0.09, life: 0.8, g: 7 }); audio.play('dn_pop', cup.position, 0.9, 1 + i * 0.12); }
        b.up = smoothstep(0, 0.3, p); b.cap = clamp01(p / 0.85);
        b.out = smoothstep(4.3 + i * 0.22, 5.0 + i * 0.22, t) * 0.999;
      });
    }, () => { brood = 'out'; outFor = 26; babies.forEach((b) => { b.out = 1; b.up = 1; b.cap = 1; }); });
  }
  function tuckIn() { // hop back in, pull the lid down
    if (sched.has('hatch') || idle.has('tuck')) return;
    brood = 'going';
    audio.play('dn_lullaby', NEST, 0.8);
    idle.play('tuck', 4, (k, t) => babies.forEach((b, i) => { b.out = 1 - smoothstep(i * 0.3, 0.9 + i * 0.3, t); b.up = 1 - smoothstep(2.2, 2.9, t) ; b.cap = 1 - smoothstep(2.5 + i * 0.1, 3.4 + i * 0.1, t); }), () => { brood = 'eggs'; babies.forEach((b) => { b.out = b.up = b.cap = 0; }); });
  }
  function babyFlip() { // head over heels, one after another
    if (sched.has('flip')) return;
    audio.play('dn_giggle', babies[0].root.position);
    outFor = Math.max(outFor, 9);
    sched.play('flip', 1.9, (k, t) => babies.forEach((b, i) => { b.flip = clamp01((t - i * 0.22) / 0.9); }), () => babies.forEach((b) => { b.flip = 0; }));
  }
  function honk() {
    if (sched.has('honk')) return;
    wakeUp(mother);
    audio.play('dn_honk', mother.root.position);
    let n = 0;
    sched.play('honk', 2.9, (k, t) => {
      mother.wake = 1; mother.honk = bump(k, 0.12, 0.85);
      if (n < 5 && t > [0.3, 0.6, 0.9, 1.35, 1.8][n]) { n++; mother.head.localToWorld(wp.set(0, 0.7, -0.75)); hot.emit(4, wp.x, wp.y, wp.z, { color: [C('#ff8f5a').multiplyScalar(1.3), C('#ffe27a').multiplyScalar(1.3)], speed: 0.7, up: 1.8, size: 0.13, life: 1, g: -0.3 }); }
      if (brood === 'eggs' && t > 1.7) cups.forEach((c, i) => { c.rotation.z = Math.sin(t * 22 + i) * 0.14 * (1 - smoothstep(2.3, 2.8, t)); caps[i].rotation.copy(c.rotation); }); // they heard
    }, () => { mother.honk = 0; if (brood === 'eggs') cups.forEach((c, i) => { c.rotation.x = c.rotation.z = 0; caps[i].rotation.copy(c.rotation); }); });
  }

  let packRun = 0;
  function sprint() {
    pack.forEach(wakeUp);
    if (packRun > 1) { audio.play('dn_chirps', pack[0].root.position, 0.8, 1.2); startle(1); return; }
    audio.play('dn_chirps', pack[0].root.position); audio.play('dn_patter', pack[0].root.position, 0.8);
    packRun = 7.2; startle(1);
    sched.play('sprint', 7.2, () => {});
  }

  function rearUp() { // up on the hind legs for the best leaves, then down with a splash that rocks the lake
    const w = herd[0];
    if (sched.has('neck0')) return;
    wakeUp(w);
    audio.play('dn_low', w.root.position);
    let down = false;
    sched.play('neck0', 5.4, (k, t) => {
      w.wake = 1; w.rear = smoothstep(0.3, 1.7, t) * (1 - smoothstep(3.2, 3.75, t));
      if (t > 1.8 && t < 3 && Math.random() < 0.3) { w.head.getWorldPosition(wp); leaves(wp.x, wp.y, wp.z, 2, 0.8); }
      if (t > 3.65 && !down) { down = true; w.root.localToWorld(wp.set(0, 0, 1.2)); spray(wp.x, WATER_Y + 0.1, wp.z, 60, 8.5, 5); audio.play('dn_splosh', w.root.position); tremble = Math.max(tremble, 0.7); ripple = 1; }
    }, () => { w.rear = 0; });
  }
  function dunk() { // head under, bubbles, and up again blowing a fountain
    const w = herd[1];
    if (sched.has('neck1')) return;
    wakeUp(w);
    audio.play('dn_bubbles', w.root.position);
    let next = 0;
    sched.play('neck1', 5.6, (k, t) => {
      w.wake = 1; w.dunk = smoothstep(0, 1.1, t) * (1 - smoothstep(2.9, 3.5, t)); w.blow = bump(clamp01((t - 3.3) / 2), 0.12, 0.8);
      w.head.localToWorld(wp.set(0, 0, 0.7));
      if (t > next && w.dunk > 0.9) { next = t + 0.12; fx.emit(2, wp.x, WATER_Y + 0.05, wp.z, { color: WET, speed: 0.4, up: 1.3, size: 0.17, life: 0.5, g: 2, jitter: 0.6 }); }
      if (t > next && w.blow > 0.3) { next = t + 0.03; w.head.getWorldDirection(wq); fx.emit(2, wp.x + wq.x * 0.3, wp.y + 0.1, wp.z + wq.z * 0.3, { color: WET, speed: 0.9, up: 6.2, size: 0.12, life: 1.3, g: 8 }); }
    }, () => { w.dunk = w.blow = 0; });
  }
  function hiccup() { // the calf has hiccups, and each one lifts it out of the water
    const w = herd[2];
    if (sched.has('neck2')) return;
    wakeUp(w);
    audio.play('dn_hiccup', w.root.position);
    let n = 0;
    const AT = [0.2, 1.0, 1.7, 2.8];
    sched.play('neck2', 4.1, (k, t) => {
      w.wake = 1; let h = 0;
      for (const a of AT) h = Math.max(h, bump(clamp01((t - a) / 0.5), 0.3, 0.35));
      w.hic = h;
      if (n < 4 && t > AT[n] + 0.4) { n++; const p = w.root.position; spray(p.x, WATER_Y + 0.1, p.z, 12, 3.4, 2); w.head.localToWorld(wp.set(0, 0, 1)); fx.emit(2, wp.x, wp.y, wp.z, { color: '#e8ffff', speed: 0.3, up: 0.9, size: 0.2, life: 1.2, g: -0.6 }); }
    }, () => { w.hic = 0; });
  }

  function dive(i, by = sched) {
    const f = flyers[i], key = 'flyer' + i;
    if (sched.has(key) || idle.has(key)) { if (by === sched) audio.play('dn_screech', f.root.position); return; }
    if (by === sched) audio.play('dn_screech', f.root.position);
    let wet = false, best = 9, mid = 0;
    const here = Math.atan2((f.root.position.z - L.z) / 5.1, (f.root.position.x - L.x) / 6.8);
    for (let q = 0; q < 3; q++) { const m = herd[q].th + TAU / 6 + (HERD.v * 2.6) / 6, d = Math.abs(turn(here, m)); if (d < best) { best = d; mid = m; } }
    f.tx = L.x + Math.cos(mid) * 6.4; f.tz = L.z + Math.sin(mid) * 4.8; // where it will touch the water: clear of every long-neck
    by.play(key, 6, (k) => {
      f.at = k * 6 - 2.58; f.dive = Math.pow(Math.sin(clamp01(k / 0.86) * Math.PI), 1.7);
      if (k > 0.43 && !wet) { wet = true; const p = f.root.position; spray(p.x, WATER_Y + 0.1, p.z, 20, 4.4); audio.play('dn_splash', p, by === sched ? 0.8 : 0.35); f.fish = 1; }
      if (k > 0.86 && f.fish === 1) { f.fish = 0; if (by === sched) audio.play('dn_gulp', f.root.position, 0.7); }
    }, () => { f.dive = 0; f.fish = 0; });
  }
  function leap(slot, x, z, a, h = 2, secs = 1.15, y = WATER_Y) { // a fish jumps along direction a
    return idle.play('fish' + slot, secs, (k) => { const o = fish[slot], d = (k - 0.5) * 2.6; o.scale.setScalar(1.15); o.position.set(x + Math.sin(a) * d, y - 0.35 + Math.sin(k * Math.PI) * h, z + Math.cos(a) * d); o.rotation.set((k - 0.5) * 2.5, a, 0); }, () => { const o = fish[slot]; spray(o.position.x, WATER_Y + 0.1, o.position.z, 6, 2.2); o.scale.setScalar(TINY); o.position.y = -9; });
  }

  function geyser() {
    if (sched.has('geyser')) return;
    audio.play('dn_geyser', GEYSER);
    let next = 0;
    sched.play('geyser', 7, (k, t) => { // and on top of it, enjoying the view, a turtle
      const e = smoothstep(0.9, 1.5, t) * (1 - smoothstep(5.0, 6.2, t)), h = 0.1 + e * (6.2 + Math.sin(t * 7) * 0.35);
      jet.visible = turtle.visible = e > 0.01;
      jet.position.set(GEYSER.x, 1.0, GEYSER.z); jet.scale.set(0.75 + Math.sin(t * 23) * 0.07, h, 0.75 + Math.cos(t * 19) * 0.07); jet.rotation.y = t * 5;
      turtle.position.set(GEYSER.x + Math.sin(t * 3) * 0.12, 1.25 + h + Math.sin(t * 9) * 0.12, GEYSER.z); turtle.rotation.set(Math.sin(t * 5) * 0.16, t * 1.6, Math.sin(t * 4) * 0.2); turtle.scale.setScalar(0.95 * smoothstep(0.0, 0.12, e) + TINY);
      if (t < 1 && Math.random() < 0.5) spray(GEYSER.x, 1.1, GEYSER.z, 2, 1.6, 0.6);
      if (t > next && e > 0.2) { next = t + 0.045; fx.emit(5, GEYSER.x, 1.0 + h, GEYSER.z, { color: WET, speed: 2.6, up: 2.2, size: 0.17, life: 1.2, g: 8, jitter: 0.8 }); if (Math.random() < 0.35) fx.emit(1, GEYSER.x, 1.6 + h, GEYSER.z, { color: '#f4ffff', speed: 0.5, up: 1.6, size: 0.45, life: 1.8, g: -0.6, jitter: 1 }); }
    }, () => { jet.visible = turtle.visible = false; });
  }
  function tarBubble() {
    if (sched.has('tar')) return;
    audio.play('dn_tar', TAR);
    let popped = false;
    sched.play('tar', 3.4, (k, t) => { // one enormous, wobbling, rather rude bubble
      const g = smoothstep(0, 2.3, t), s = 0.2 + g * 1.75, wob = Math.sin(t * 13) * 0.07 * g;
      blob2.visible = t < 2.4; blob2.position.set(TAR.x, 0.02 + s * 0.42, TAR.z); blob2.scale.set(s * (1 + wob), s * (1 - wob), s * (1 + wob));
      if (t >= 2.4 && !popped) { popped = true; fx.emit(44, TAR.x, 1.1, TAR.z, { color: ['#241d2a', '#3a3044', '#5a4a66'], speed: 4.6, up: 5.6, size: 0.2, life: 1.1, g: 10, jitter: 1.4 }); startle(0.8); }
    }, () => { blob2.visible = false; });
  }
  function rainbow() {
    if (sched.has('falls')) return;
    audio.play('dn_falls', FALL);
    let n = 0;
    sched.play('falls', 6, (k, t) => {
      bow.visible = true; bowMat.opacity = 0.62 * bump(k, 0.15, 0.7); rush = bump(k, 0.1, 0.8);
      if (n < 5 && t > 0.7 + n * 0.55) { const s = n++; const [x, z] = cliffAt((s % 2 ? 0.7 : -0.7) + (s - 2) * 0.12, 1.4); leap(s, x, z, FALL.ry + Math.PI, 4.0 + (s % 3) * 0.5, 1.2); } // fish having a go at the falls
      if (Math.random() < 0.6) { const [x, z] = cliffAt((Math.random() - 0.5) * 2.8, 1.0); spray(x, WATER_Y + 0.2, z, 2, 3.4, 1.4); }
    }, () => { bow.visible = false; bowMat.opacity = rush = 0; });
  }
  let rush = 0;

  function shakeTree(o) {
    o.userData.shake = 0.15; o.getWorldPosition(wp);
    audio.play('dn_leaves', wp, 1, 0.85);
    leaves(wp.x, wp.y, wp.z, 26, 3 * (o.userData.s[0] > 1.5 ? 0.9 : 1.2));
  }
  function rustle(o) { // something small and furry was hiding in there
    o.userData.shake = 0.3; o.getWorldPosition(wp);
    audio.play('dn_leaves', wp);
    leaves(wp.x, wp.y + 0.6, wp.z, 9, 1);
    if (sched.has('mouse')) return;
    let best = null, bd = 1e9;
    for (const p of plants) { if (p === o || p.userData.kind === 'tree') continue; const d = Math.hypot(p.position.x - o.position.x, p.position.z - o.position.z); if (d < bd && d > 1.4) { bd = d; best = p; } }
    const x0 = o.position.x, z0 = o.position.z, y0 = heightAt(x0, z0), x1 = best.position.x, z1 = best.position.z, y1 = heightAt(x1, z1), hops = Math.max(2, Math.round(Math.min(bd, 8) / 1.3));
    audio.play('dn_eek', wp, 0.8);
    sched.play('mouse', 0.95 + hops * 0.24, (k, t) => {
      const up = smoothstep(0, 0.25, t), q = clamp01((t - 0.75) / (hops * 0.24)), wet = lake(lerp(x0, x1, q), lerp(z0, z1, q)) < 1;
      mouse.visible = true; mouse.scale.setScalar(1.25);
      mouse.position.set(lerp(x0, x1, q), (wet ? WATER_Y : lerp(y0, y1, q)) + (q > 0 ? Math.abs(Math.sin(q * hops * Math.PI)) * 0.8 : up * 0.95 - 0.1), lerp(z0, z1, q));
      if (q === 0) mouse.rotation.set(0, faceCamera(camera, x0, z0) + Math.sin(t * 9) * 0.5, 0); else mouse.rotation.set(-Math.cos((q * hops % 1) * Math.PI) * 0.4, Math.atan2(x1 - x0, z1 - z0), 0);
    }, () => { mouse.visible = false; best.userData.shake = 0.2; });
  }
  const SCALE = [60, 62, 64, 67, 69, 72, 74, 76];
  let sung = 0;
  function singMushroom(i) {
    const o = caps2[i]; o.userData.hop = 1;
    const n = SCALE[[0, 2, 4, 3, 5, 1, 6, 4, 7, 5][sung++ % 10]];
    audio.play('dn_mush', o.position, 0.9, Math.pow(2, (n - 60) / 12));
    hot.emit(12, o.position.x, o.position.y + 1.1 * MUSH[i][2], o.position.z, { color: [C('#7ff4ff'), C('#d8ffb0'), C('#ffffff')], speed: 0.6, up: 2.0, size: 0.07, life: 1.7, g: -0.2, drag: 0.6, jitter: 0.5 });
  }
  let whirl = 0;
  function dragonDance() { whirl = 1; audio.play('dn_buzz', drags[0].position); if (!sched.has('drag')) sched.play('drag', 3.2, () => {}); }

  function poolSplash(p) {
    audio.play('dn_splash', p);
    spray(p.x, WATER_Y + 0.1, p.z, 20, 4.5);
    ripple = Math.max(ripple, 0.4);
    for (let i = 0; i < 5; i++) if (!idle.has('fish' + i)) { leap(i, p.x, p.z, Math.atan2(L.x - p.x, L.z - p.z) + (Math.random() - 0.5) * 2); break; }
  }
  const printAt = Array.from({ length: PRINTS }, () => ({ x: 0, z: 0, a: 0, t0: 0 }));
  function stomp(p) { // somebody very large and quite invisible walks across
    if (sched.has('prints')) { dust(p.x, p.z, 10, 1.2); audio.play('dn_stomp', p, 0.6); return; }
    const a = Math.atan2(-p.x, -p.z) + 1.35, dx = Math.sin(a), dz = Math.cos(a);
    printAt.forEach((q, i) => { const s = i % 2 ? 0.45 : -0.45, d = i * 1.0; q.x = p.x + dx * d + dz * s; q.z = p.z + dz * d - dx * s; q.a = a; });
    let n = 0;
    prints.visible = true;
    sched.play('prints', 5.6, (k, t) => {
      while (n < PRINTS && t > n * 0.3) { const q = printAt[n++]; if (lake(q.x, q.z) < 1.02) { spray(q.x, WATER_Y + 0.1, q.z, 10, 3); audio.play('dn_splash', q, 0.5); } else { dust(q.x, q.z, 7, 1.1); audio.play('dn_stomp', q, 0.8); } }
      printAt.forEach((q, i) => { const s = i < n && lake(q.x, q.z) > 1.02 ? 1.15 * smoothstep(0, 0.1, t - i * 0.3) * (1 - smoothstep(0.84, 1, k)) : 0; m4.makeRotationY(q.a).scale(wp.set(s + TINY, 1, s + TINY)).setPosition(q.x, heightAt(q.x, q.z) + 0.07, q.z); prints.setMatrixAt(i, m4); });
      prints.instanceMatrix.needsUpdate = true;
    }, () => { prints.visible = false; });
  }
  function shower(n, gap) { // shooting stars, where the camera is looking
    const look = Math.atan2(controls.target.z - camera.position.z, controls.target.x - camera.position.x);
    let k = 0;
    for (const m of metS) {
      if (k >= n || m.t < 1 || m.wait > 0) continue;
      const a = look + (Math.random() - 0.5) * 1.3, el = 0.2 + Math.random() * 0.14, dir = Math.random() < 0.8 ? 1 : -1;
      m.p.set(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)).multiplyScalar(400);
      m.d.set(-Math.sin(a) * dir, -0.42 - Math.random() * 0.15, Math.cos(a) * dir).normalize(); m.q.setFromUnitVectors(wq.set(0, 0, 1), m.d);
      m.t = 0; m.wait = k * gap + Math.random() * gap; k++;
    }
  }
  let cloudHop = 0;
  function sky() {
    if (isNight) { shower(12, 0.22); audio.play('dn_meteor', null); } else { cloudHop = 1; audio.play('dn_cloud', null); }
  }

  // ---------------------------------------------------------- taps: invisible proxies on the skeletons
  const items = [], proxies = [];
  function target(name, act, parent, geom, { small = false, x = 0, y = 0, z = 0 } = {}) {
    const m = new THREE.Mesh(geom, proxyMat);
    m.position.set(x, y, z); parent.add(m);
    m.userData.item = { name, act, small, obj: m };
    items.push(m.userData.item); proxies.push(m);
    return m;
  }
  const B = (x, y, z) => new THREE.BoxGeometry(x, y, z), S = { small: true };
  herd.forEach((w, i) => {
    const name = ['dn_longneck0', 'dn_longneck1', 'dn_longcalf'][i], act = [rearUp, dunk, hiccup][i];
    target(name, act, w.tilt, B(2.4, 3.6, 4.2), { ...S, y: 2.4 });
    target(name, act, w.neck[1], B(1.1, 1.1, 2.4), { z: 1 }); target(name, act, w.neck[4], B(1.0, 1.0, 2.4), { z: 0.8 }); target(name, act, w.head, B(1.1, 1.1, 1.6), { ...S, z: 0.3 });
  });
  target('dn_rex', rexAct, rex.body, B(1.8, 3.8, 3.4), { ...S, y: -0.5 }); target('dn_rex', rexAct, rex.head, B(1.2, 1.5, 2.4), { ...S, z: 0.5 }); target('dn_rex', rexAct, rex.tail[2], B(0.9, 0.9, 3.4), { z: 0.4 });
  horns.forEach((w, i) => { target('dn_horns' + i, () => buttHeads(i), w.root, B(2, 2.6, 3), { ...S, y: 1.4 }); target('dn_horns' + i, () => buttHeads(i), w.head, B(1.9, 2, 1.6), { ...S, y: 0.3, z: 0.3 }); });
  target('dn_plates', playPlates, stego.root, B(1.8, 3.3, 3.4), { ...S, y: 1.9 }); target('dn_plates', playPlates, stego.tail[2], B(0.9, 1, 2.6), { z: 0.6 });
  target('dn_mother', honk, mother.root, B(1.4, 2.3, 2.6), { ...S, y: 1.4 }); target('dn_mother', honk, mother.head, B(0.9, 1.4, 1.6), S);
  target('dn_nest', hatch, rig, new THREE.CylinderGeometry(1.4, 1.5, 1.1, 10), { ...S, x: NEST.x, y: 0.5, z: NEST.z });
  babies.forEach((b) => { const m = target('dn_babies', babyFlip, b.root, B(1.3, 1.6, 1.3), { ...S, y: 0.7 }); m.userData.item.on = () => brood === 'out'; });
  pack.forEach((w) => target('dn_runners', sprint, w.root, B(0.9, 1.9, 2.0), { ...S, y: 0.95 }));
  flyers.forEach((f, i) => target('dn_flyer', () => dive(i), f.root, B(5.2, 1.0, 2.6), S));
  target('dn_volcano', erupt, rig, new THREE.CylinderGeometry(VOLC.r0 * 1.25, VOLC.r1 * 0.62, VOLC.h + 4, 12), { x: VOLC.x, y: VOLC.h / 2 + 1, z: VOLC.z });
  target('dn_geyser', geyser, rig, new THREE.CylinderGeometry(1.4, 3.0, 1.8, 10), { ...S, x: GEYSER.x, y: 0.7, z: GEYSER.z });
  target('dn_tar', tarBubble, rig, new THREE.CylinderGeometry(TAR.r + 0.4, TAR.r + 0.4, 0.8, 10), { ...S, x: TAR.x, y: 0.3, z: TAR.z });
  { const [x, z] = cliffAt(0, -1.6), m = target('dn_falls', rainbow, rig, B(9.5, 7, 4.4), { x, y: 3, z }); m.rotation.y = FALL.ry; }
  crowns.forEach((o, i) => {
    const [x, z, h, s] = TREES[i], pad = TREES[i][4] === 'pad', name = i < 3 ? 'dn_island' : 'dn_tree', act = i < 3 ? () => crowns.slice(0, 3).forEach(shakeTree) : () => shakeTree(o);
    target(name, act, rig, new THREE.CylinderGeometry((pad ? 1.6 : 2.4) * s, (pad ? 2.2 : 2.8) * s, 1.9 * s, 9), { x: o.position.x, y: o.position.y + (pad ? 0 : 0.5), z: o.position.z }); target(name, act, rig, new THREE.CylinderGeometry(0.5, 0.6, h, 6), { x, y: h / 2, z });
  });
  plants.forEach((o) => { if (o.userData.kind !== 'tree') target('dn_fern', () => rustle(o), rig, new THREE.CylinderGeometry(1.15 * o.userData.s[0], 1.0 * o.userData.s[0], 1.0 * o.userData.s[1] + (o.userData.kind === 'cycad' ? 0.9 : 0), 7), { x: o.position.x, y: o.position.y + 0.45 - (o.userData.kind === 'cycad' ? 0.4 : 0), z: o.position.z }); });
  caps2.forEach((o, i) => target('dn_mushroom', () => singMushroom(i), rig, new THREE.CylinderGeometry(0.75 * MUSH[i][2], 0.5, 1.5 * MUSH[i][2], 7), { ...S, x: o.position.x, y: o.position.y + 0.7 * MUSH[i][2], z: o.position.z }));
  drags.forEach((o) => target('dn_dragonfly', dragonDance, o, B(1.6, 0.8, 1.4), S));

  const ray = new THREE.Raycaster();
  const px2 = (p, px, py) => { p.project(camera); return p.z >= 1 ? 1e9 : Math.hypot((p.x + 1) / 2 * window.innerWidth - px, (1 - p.y) / 2 * window.innerHeight - py); };
  function tap(px, py) {
    camera.updateMatrixWorld(); rig.updateMatrixWorld(); group.updateMatrixWorld();
    ray.setFromCamera({ x: (px / window.innerWidth) * 2 - 1, y: 1 - (py / window.innerHeight) * 2 }, camera);
    const hits = ray.intersectObjects(proxies, false), land = ray.intersectObject(ground, false)[0];
    const hit = hits.find((h) => !h.object.userData.item.on || h.object.userData.item.on());
    let item = hit && (!land || hit.distance < land.distance + 0.5) ? hit.object.userData.item : null;
    if (item && !item.small) { // an animal seen just behind a frond or a cliff edge still counts, if it is dead under the finger
      const h2 = hits.find((h) => h.object.userData.item.small && (!h.object.userData.item.on || h.object.userData.item.on()) && h.distance < hit.distance + 4);
      if (h2 && (item.name === 'dn_fern' || item.name === 'dn_tree')) item = h2.object.userData.item;
    }
    if (!item && !land && sunDisc.visible && px2(sunDisc.getWorldPosition(wp), px, py) < 60) { ctx.touched(); cycleTime(); return 'sun'; }
    const wet = land && lake(land.point.x, land.point.z) < 1.0;
    if (!item || (!item.small && item.name !== 'dn_longneck0' && item.name !== 'dn_longneck1')) { // forgive a near miss on an animal, less so over open water
      let best = item ? 20 : wet ? 26 : 46;
      const wall = Math.min(item ? hit.distance : 1e9, land ? land.distance : 1e9);
      for (const it of items) {
        if (!it.small || (it.on && !it.on())) continue;
        it.obj.getWorldPosition(wp);
        if (wall < wp.distanceTo(camera.position) - 3) continue;
        const d = px2(wp, px, py);
        if (d < best) { best = d; item = it; }
      }
    }
    if (item) { ctx.touched(); item.act(); return item.name; }
    if (land && land.distance < 130) {
      ctx.touched();
      if (wet) { poolSplash(land.point); return 'dn_lake'; }
      stomp(land.point); return 'dn_ground';
    }
    if (!land) { ctx.touched(); sky(); return 'dn_sky'; }
    return '';
  }

  // ---------------------------------------------------------- sounds
  const N = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const many = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
  const wood = (s, t, n, vol = 0.6, dur = 0.45) => { s.tone({ at: t, dur, f: N(n), vol, attack: 0.002 }); s.tone({ at: t, dur: dur * 0.3, f: N(n) * 3.93, vol: vol * 0.3, attack: 0.001 }); };
  const beast = (s, t, dur, pts, vol, env, low = 800) => { for (const [m, v] of [[1, 1], [1.49, 0.5], [2.02, 0.4]]) s.tone({ at: t, dur, type: 'sawtooth', f: pts.map(([q, f]) => [q, f * m]), low, vib: [19 + m * 5, 8], vol: vol * v, env }); s.noise({ at: t, dur, f: pts.map(([q, f]) => [q, f * 6]), q: 0.7, vol: vol * 0.7, env, flutter: [23, 0.5] }); };
  const SOUNDS = {
    dn_day: [14, 0.1, 0, (s) => { // warm air, insects, the falls, and a far-off long-neck calling
      s.noise({ dur: 14, type: 'lowpass', f: [[0, 420], [5, 700], [10, 460], [14, 420]], vol: 0.7, env: [[0, 0.8], [5, 1], [10, 0.7], [14, 0.8]] });
      s.noise({ dur: 14, type: 'bandpass', f: 1500, q: 0.4, vol: 0.22, env: [[0, 1], [14, 1]] });
      s.noise({ dur: 14, type: 'bandpass', f: 4700, q: 8, vol: 0.2, env: [[0, 0.5], [6, 1], [11, 0.4], [14, 0.5]], flutter: [13, 0.5] });
      for (const [t, f] of [[3, 150], [8.6, 118]]) s.tone({ at: t, dur: 2.3, type: 'triangle', f: [[0, f], [0.9, f * 1.5], [2.2, f * 0.9]], vol: 0.2, env: [[0.5, 1], [1.4, 0.7], [2.25, 0]] });
      for (const t of [1.6, 6.2, 11.4]) [0, 0.16, 0.3].forEach((o, i) => s.tone({ at: t + o, dur: 0.13, f: [[0, 1500 - i * 160], [0.1, 1900 - i * 160]], vol: 0.13 }));
    }],
    dn_night: [12, 0.1, 0, (s) => { // crickets, frogs, slow breathing
      s.noise({ dur: 12, type: 'lowpass', f: 300, vol: 0.5, env: [[0, 1], [12, 1]] });
      for (const t of [0.8, 4.8, 8.8]) { s.noise({ at: t, dur: 1.5, type: 'lowpass', f: [[0, 220], [1.4, 420]], vol: 0.6, env: [[0.8, 1], [1.45, 0]], flutter: [21, 0.6] }); s.noise({ at: t + 1.7, dur: 1.6, type: 'lowpass', f: [[0, 500], [1.5, 240]], vol: 0.35, env: [[0.3, 1], [1.55, 0]] }); }
      for (let t = 0.1; t < 11.6; t += 0.7) many(3, (i) => s.tone({ at: t + i * 0.05, dur: 0.04, f: 3900, vol: 0.22 }));
      for (const t of [1.9, 2.4, 5.6, 6.1, 6.6, 10.1]) s.tone({ at: t, dur: 0.12, type: 'triangle', f: [[0, 520], [0.1, 760]], vol: 0.28 });
    }],
    dn_erupt: [18, 1, 0, (s) => { // a grumble that builds, the bang, a long roaring fall-off, and birdsong after
      s.noise({ dur: 2.6, type: 'lowpass', f: [[0, 60], [2.4, 190]], vol: 0.9, env: [[0.3, 0.3], [2.3, 1], [2.55, 0.5]], flutter: [9, 0.4] });
      s.tone({ at: 2.4, dur: 1.6, f: [[0, 130], [1.4, 26]], vol: 1, attack: 0.003 }); s.noise({ at: 2.4, dur: 1.8, type: 'lowpass', f: [[0, 4200], [1.6, 240]], vol: 1, attack: 0.003 });
      s.noise({ at: 2.7, dur: 11, type: 'lowpass', f: [[0, 260], [3, 420], [10, 110]], vol: 0.9, env: [[0.3, 0.9], [4, 0.8], [8, 0.35], [10.9, 0]], flutter: [7, 0.35] }); s.noise({ at: 2.7, dur: 9, f: [[0, 1400], [8, 500]], q: 0.5, vol: 0.3, env: [[0.3, 1], [5, 0.6], [8.9, 0]], flutter: [11, 0.4] });
      for (const t of [3.6, 4.7, 5.5, 6.9, 8.1]) { s.tone({ at: t, dur: 0.7, f: [[0, 105], [0.6, 32]], vol: 0.6 }); s.noise({ at: t, dur: 0.6, type: 'lowpass', f: [[0, 1500], [0.5, 200]], vol: 0.5 }); }
      for (let t = 3; t < 11; t += 0.09) { const f = 70 + Math.random() * 50; s.tone({ at: t + Math.random() * 0.03, dur: 0.1, f: [[0, f * 1.8], [0.08, f]], vol: 0.3 * smoothstep(3, 4.5, t) * (1 - smoothstep(8.5, 11, t)) + 0.01 }); }
      for (const [t, n] of [[14.6, 84], [14.8, 88], [15.0, 86], [16.0, 88], [16.2, 91], [16.45, 89]]) s.tone({ at: t, dur: 0.16, f: [[0, N(n)], [0.14, N(n) * 1.12]], vol: 0.12 });
    }],
    dn_boom: [1.4, 0.8, 0.06, (s) => { s.tone({ dur: 1.0, f: [[0, 120], [0.9, 30]], vol: 1, attack: 0.004 }); s.noise({ dur: 1.2, type: 'lowpass', f: [[0, 1800], [1, 180]], vol: 0.8 }); }],
    dn_whistle: [2.0, 0.35, 0.06, (s) => { s.tone({ dur: 1.9, f: [[0, 1500], [1.85, 380]], vol: 0.6, env: [[0.3, 0.4], [1.8, 1], [1.88, 0]] }); s.noise({ dur: 1.9, f: [[0, 1200], [1.8, 500]], q: 0.8, vol: 0.5, env: [[0.3, 0.3], [1.8, 1], [1.88, 0]] }); }],
    dn_hiss: [2.2, 0.6, 0.06, (s) => { s.noise({ dur: 0.7, f: [[0, 1800], [0.6, 500]], q: 0.5, vol: 1 }); s.noise({ at: 0.15, dur: 2, type: 'highpass', f: [[0, 2600], [1.9, 5200]], vol: 0.55, env: [[0.1, 1], [0.8, 0.5], [1.95, 0]], flutter: [27, 0.3] }); }],
    dn_roar: [5, 1, 0.02, (s) => { // breath in, then low rolling thunder with a rasp on top
      s.noise({ dur: 0.9, f: [[0, 500], [0.8, 1500]], q: 0.8, vol: 0.35, env: [[0.7, 1], [0.88, 0]] });
      beast(s, 0.85, 3.0, [[0, 66], [0.4, 112], [1.3, 88], [2.95, 44]], 0.6, [[0.12, 1], [1.4, 0.95], [2.3, 0.6], [2.95, 0]], 700); s.tone({ at: 0.85, dur: 3, f: [[0, 48], [0.5, 60], [2.9, 32]], vol: 0.7, env: [[0.15, 1], [2, 0.8], [2.95, 0]] });
      s.noise({ at: 0.9, dur: 3, type: 'lowpass', f: 150, vol: 0.7, env: [[0.2, 1], [2, 0.7], [2.95, 0]], flutter: [14, 0.5] });
    }],
    dn_gasp: [2, 0.45, 0.02, (s) => { s.noise({ dur: 1.8, f: [[0, 350], [1.7, 2400]], q: 0.9, vol: 1, env: [[0.4, 0.4], [1.7, 1], [1.78, 0]], flutter: [9, 0.2] }); s.tone({ dur: 1.7, type: 'triangle', f: [[0, 80], [1.6, 190]], vol: 0.3, env: [[1.5, 1], [1.68, 0]] }); }],
    dn_squeak: [1.7, 0.5, 0.05, (s) => { s.tone({ dur: 0.4, f: [[0, 950], [0.12, 2100], [0.36, 1300]], vol: 1, env: [[0.03, 1], [0.25, 0.8], [0.39, 0]] }); s.tone({ at: 0.75, dur: 0.75, type: 'triangle', f: [[0, 210], [0.7, 120]], low: 700, vol: 0.4, env: [[0.1, 1], [0.7, 0]] }); }], // squeak... cough
    dn_snort: [2.3, 0.6, 0.05, (s) => { for (const t of [0, 0.45]) { s.noise({ at: t, dur: 0.3, f: [[0, 800], [0.25, 400]], q: 0.8, vol: 1, attack: 0.03, flutter: [31, 0.4] }); s.tone({ at: t, dur: 0.3, type: 'sawtooth', f: [[0, 130], [0.28, 85]], low: 500, vol: 0.6 }); } for (const t of [1.05, 1.3, 1.55]) s.noise({ at: t, dur: 0.2, f: 1200, q: 0.8, vol: 0.4, attack: 0.05 }); for (let t = 1.75; t < 2.2; t += 0.1) s.tone({ at: t, dur: 0.1, f: [[0, 130], [0.08, 60]], vol: 0.8 }); }],
    dn_bonk: [1.9, 0.9, 0.03, (s) => { s.tone({ dur: 0.35, f: [[0, 420], [0.3, 210]], vol: 1, attack: 0.001 }); s.tone({ dur: 0.18, f: 1180, vol: 0.4, attack: 0.001 }); s.tone({ dur: 0.4, f: [[0, 120], [0.35, 45]], vol: 0.9 }); s.noise({ dur: 0.08, f: 1800, vol: 0.6 }); [81, 84, 88, 86, 83].forEach((n, i) => s.tone({ at: 0.35 + i * 0.24, dur: 0.22, f: N(n), vib: [11, 40], vol: 0.18 })); }],
    dn_plates: [4.6, 0.6, 0, (s) => { const P = [62, 64, 67, 69, 71, 74, 76, 79, 81, 86]; TUNE.forEach((p, i) => { wood(s, 0.1 + i * 0.24, P[p], 0.7, i === TUNE.length - 1 ? 0.9 : 0.5); if (i % 4 === 0) wood(s, 0.1 + i * 0.24, P[p % 5] - 24, 0.6, 0.6); }); }],
    dn_hatch: [2.9, 0.5, 0.03, (s) => { many(18, (i, r) => s.noise({ at: 0.05 + i * 0.13 + r * 0.05, dur: 0.03, f: 2200 + r * 2200, q: 2, vol: 0.4 + (i % 4 ? 0 : 0.5), attack: 0.001 })); }],
    dn_pop: [0.9, 0.55, 0.03, (s) => { s.tone({ dur: 0.12, f: [[0, 380], [0.1, 1100]], vol: 0.9 }); s.tone({ at: 0.22, dur: 0.13, type: 'triangle', f: [[0, 1500], [0.06, 2300], [0.12, 1800]], vol: 0.6 }); s.tone({ at: 0.42, dur: 0.2, type: 'triangle', f: [[0, 1700], [0.09, 2700], [0.19, 1900]], vol: 0.6 }); }],
    dn_giggle: [1.7, 0.45, 0.05, (s) => { for (let i = 0; i < 9; i++) { const f = 1500 + (i % 3) * 260 + i * 40; s.tone({ at: i * 0.16, dur: 0.12, type: 'triangle', f: [[0, f], [0.05, f * 1.4], [0.11, f]], vol: 0.7 }); } }],
    dn_lullaby: [3.8, 0.35, 0, (s) => [79, 76, 74, 71, 74, 72, 67].forEach((n, i) => { s.tone({ at: i * 0.42, dur: 0.8, f: N(n), vol: 0.6, attack: 0.01 }); s.tone({ at: i * 0.42, dur: 0.5, f: N(n + 12), vol: 0.15 }); })],
    dn_honk: [3, 0.6, 0.02, (s) => { [[0.25, 0.26, 55], [0.55, 0.26, 62], [0.85, 0.38, 59], [1.3, 0.38, 67], [1.75, 1.0, 64]].forEach(([t, d, n]) => { for (const [m, v] of [[1, 1], [2, 0.5], [3, 0.35]]) s.tone({ at: t, dur: d, type: 'sawtooth', f: [[0, N(n) * m * 0.94], [0.05, N(n) * m], [d * 0.95, N(n) * m * 0.97]], low: 1300, vib: [6, 4], vol: 0.35 * v, env: [[0.04, 1], [d * 0.7, 0.8], [d * 0.98, 0]] }); }); }],
    dn_chirps: [1.7, 0.45, 0.05, (s) => many(13, (i, r) => { const f = 1300 + r * 1500; s.tone({ at: i * 0.11 + r * 0.06, dur: 0.1, type: i % 3 ? 'triangle' : 'square', f: [[0, f], [0.04, f * 1.5], [0.09, f * 0.9]], low: 4200, vol: 0.5 }); })],
    dn_patter: [6.6, 0.45, 0.02, (s) => { for (let t = 0.2; t < 6.4; t += 0.06) { const v = smoothstep(0.2, 1, t) * (1 - smoothstep(5, 6.4, t)); s.tone({ at: t + Math.random() * 0.02, dur: 0.05, f: [[0, 330 + Math.random() * 120], [0.04, 160]], vol: 0.6 * v + 0.01 }); if (Math.random() < 0.4) s.noise({ at: t, dur: 0.04, f: 1700, vol: 0.3 * v + 0.005 }); } }],
    dn_low: [4, 0.8, 0.03, (s) => { for (const [m, v] of [[1, 1], [2, 0.5], [3.01, 0.25]]) s.tone({ at: 0.1, dur: 3, type: 'triangle', f: [[0, 62 * m], [0.9, 118 * m], [2, 96 * m], [2.95, 58 * m]], vib: [5, 3 * m], vol: 0.7 * v, env: [[0.5, 0.9], [2, 0.8], [2.95, 0]] }); s.noise({ at: 0.1, dur: 2.8, type: 'lowpass', f: 260, vol: 0.4, env: [[0.5, 1], [2.75, 0]], flutter: [17, 0.4] }); }],
    dn_splosh: [2.4, 0.95, 0.04, (s) => { s.tone({ dur: 0.7, f: [[0, 95], [0.6, 30]], vol: 1 }); s.noise({ dur: 1.6, f: [[0, 1500], [0.3, 2600], [1.5, 600]], q: 0.4, vol: 1 }); s.noise({ dur: 0.6, type: 'lowpass', f: 400, vol: 1 }); many(18, (i, r) => s.tone({ at: 0.4 + r * 1.6, dur: 0.09, f: [[0, 350 + r * 600], [0.08, 800 + r * 900]], vol: 0.25 })); }],
    dn_bubbles: [5.4, 0.55, 0.03, (s) => { many(34, (i, r) => { const f = 140 + Math.random() * 380; s.tone({ at: 1.0 + r * 1.9, dur: 0.11, f: [[0, f], [0.1, f * 2]], vol: 0.4 }); }); s.noise({ at: 3.3, dur: 1.8, f: [[0, 900], [0.3, 3000], [1.7, 1800]], q: 0.5, vol: 0.9, env: [[0.1, 1], [1.2, 0.7], [1.75, 0]] }); s.tone({ at: 3.2, dur: 0.6, type: 'triangle', f: [[0, 120], [0.3, 210], [0.55, 150]], vol: 0.5 }); }],
    dn_hiccup: [3.6, 0.6, 0.02, (s) => { for (const [t, k] of [[0.2, 1], [1.0, 1.1], [1.7, 0.95], [2.8, 1.3]]) { s.tone({ at: t, dur: 0.16, type: 'triangle', f: [[0, 260 * k], [0.1, 680 * k], [0.15, 560 * k]], vol: 1, env: [[0.02, 0.7], [0.12, 1], [0.155, 0]] }); s.noise({ at: t + 0.42, dur: 0.35, f: [[0, 1700], [0.3, 700]], q: 0.6, vol: 0.4 }); } }],
    dn_screech: [1.5, 0.45, 0.06, (s) => { for (const [t, d] of [[0, 0.55], [0.7, 0.4]]) { s.tone({ at: t, dur: d, type: 'sawtooth', f: [[0, 700], [0.1, 1350], [d * 0.95, 620]], low: 3000, vib: [36, 90], vol: 0.55, env: [[0.04, 1], [d * 0.6, 0.7], [d * 0.98, 0]] }); s.noise({ at: t, dur: d, f: 2400, q: 1.2, vol: 0.3 }); } }],
    dn_gulp: [0.5, 0.6, 0.05, (s) => { s.tone({ dur: 0.2, f: [[0, 420], [0.17, 130]], vol: 1 }); s.tone({ at: 0.2, dur: 0.12, f: [[0, 180], [0.1, 360]], vol: 0.7 }); }],
    dn_geyser: [6.8, 0.75, 0, (s) => { s.tone({ dur: 1.2, f: [[0, 40], [1.1, 78]], vib: [12, 9], env: [[0.9, 0.9], [1.18, 0]] }); many(12, (i, r) => s.tone({ at: r, dur: 0.1, f: [[0, 160 + r * 200], [0.09, 420]], vol: 0.35 })); s.noise({ at: 0.95, dur: 5.2, f: [[0, 700], [0.3, 2400], [4, 1800], [5.1, 500]], q: 0.5, env: [[0.15, 1], [0.8, 0.65], [4, 0.6], [5.1, 0]], flutter: [9, 0.12] }); [72, 76, 79, 76, 81, 79, 76, 72].forEach((n, i) => s.tone({ at: 1.9 + i * 0.3, dur: 0.26, type: 'triangle', f: N(n), vol: 0.22 })); }],
    dn_tar: [3.3, 0.7, 0.05, (s) => { s.tone({ dur: 2.35, f: [[0, 70], [2.3, 260]], vib: [13, 16], vol: 0.6, env: [[0.3, 0.5], [2.2, 1], [2.34, 0]] }); s.tone({ at: 2.38, dur: 0.1, f: [[0, 500], [0.08, 130]], vol: 1 }); s.noise({ at: 2.38, dur: 0.25, type: 'lowpass', f: [[0, 2000], [0.2, 300]], vol: 1 }); s.tone({ at: 2.5, dur: 0.7, type: 'sawtooth', f: [[0, 95], [0.3, 120], [0.68, 62]], low: 420, vib: [26, 22], vol: 0.9, env: [[0.05, 1], [0.45, 0.8], [0.69, 0]] }); }],
    dn_falls: [5.6, 0.55, 0, (s) => { s.noise({ dur: 5.4, f: [[0, 900], [1.5, 1900], [5.2, 900]], q: 0.4, vol: 0.6, env: [[1, 1], [4, 0.8], [5.35, 0]] }); [67, 71, 74, 76, 79, 83, 86, 91].forEach((n, i) => { s.tone({ at: 0.3 + i * 0.19, dur: 1.6, f: N(n), vol: 0.35, attack: 0.01 }); s.tone({ at: 0.3 + i * 0.19, dur: 0.7, f: N(n + 12), vol: 0.12 }); }); }],
    dn_leaves: [1.3, 0.55, 0.1, (s) => many(14, (i) => s.noise({ at: i * 0.07 + Math.random() * 0.03, dur: 0.17, f: 2600 + Math.random() * 2600, q: 0.8, vol: 0.75 * (1 - i / 16), attack: 0.03 }))],
    dn_eek: [0.8, 0.35, 0.08, (s) => { for (const t of [0.05, 0.3, 0.48]) s.tone({ at: t, dur: 0.14, f: [[0, 2500], [0.05, 3500], [0.13, 2700]], vol: 0.8 }); }],
    dn_mush: [1.1, 0.5, 0, (s) => { s.tone({ dur: 1.0, f: N(72), vol: 0.8, attack: 0.004 }); s.tone({ dur: 0.6, f: N(84), vol: 0.3, attack: 0.004 }); s.tone({ dur: 0.35, f: N(72) * 2.76, vol: 0.16, attack: 0.002 }); s.tone({ dur: 0.12, f: [[0, 260], [0.1, 520]], vol: 0.4 }); }],
    dn_buzz: [3, 0.35, 0.05, (s) => { for (const [f, v] of [[170, 1], [226, 0.7], [340, 0.3]]) s.tone({ dur: 2.9, type: 'sawtooth', f: [[0, f], [0.8, f * 1.6], [1.6, f * 1.1], [2.8, f * 1.4]], low: 1500, vib: [28, 14], vol: 0.4 * v, env: [[0.4, 1], [1.4, 0.6], [2.1, 1], [2.85, 0]] }); }],
    dn_splash: [1, 0.6, 0.1, (s) => { s.noise({ dur: 0.75, f: [[0, 2500], [0.7, 700]], q: 0.6, vol: 1 }); s.noise({ dur: 0.25, type: 'lowpass', f: 420, vol: 0.9 }); many(8, (i, r) => s.tone({ at: 0.12 + r * 0.6, dur: 0.09, f: [[0, 400 + r * 600], [0.08, 900 + r * 900]], vol: 0.3 })); }],
    dn_stomp: [0.5, 0.75, 0.08, (s) => { s.tone({ dur: 0.35, f: [[0, 115], [0.3, 38]], vol: 1, attack: 0.003 }); s.noise({ dur: 0.25, type: 'lowpass', f: [[0, 900], [0.2, 200]], vol: 0.6 }); }],
    dn_meteor: [3.4, 0.4, 0, (s) => { [96, 91, 88, 93, 86, 84, 88, 81, 79].forEach((n, i) => s.tone({ at: i * 0.24, dur: 1.1, f: [[0, N(n)], [1, N(n) * 0.97]], vol: 0.3, attack: 0.003 })); s.noise({ dur: 3.2, type: 'highpass', f: 5200, vol: 0.14, env: [[0.6, 1], [3.1, 0]] }); }],
    dn_cloud: [1.6, 0.4, 0.05, (s) => { s.tone({ dur: 0.5, f: [[0, 220], [0.25, 440], [0.48, 300]], vol: 0.7, vib: [9, 12] }); s.tone({ at: 0.5, dur: 0.9, f: [[0, 260], [0.4, 520], [0.85, 330]], vol: 0.6, vib: [8, 14], env: [[0.1, 1], [0.86, 0]] }); s.noise({ dur: 1.4, type: 'lowpass', f: 700, vol: 0.3, env: [[0.4, 1], [1.38, 0]] }); }],
  };

  // ---------------------------------------------------------- walking
  function reach(l, fz, fy) { // bend hip and knee so that the end of the leg is at (fz, fy) from the hip
    let d = Math.hypot(fz, fy); const far2 = l.L1 + l.L2 - 0.004, least = Math.abs(l.L1 - l.L2) + 0.12;
    if (d > far2) d = far2; if (d < least) d = least;
    const a = Math.acos(clampU((l.L1 * l.L1 + d * d - l.L2 * l.L2) / (2 * l.L1 * d))), k = Math.PI - Math.acos(clampU((l.L1 * l.L1 + l.L2 * l.L2 - d * d) / (2 * l.L1 * l.L2))), to = Math.atan2(fz, -fy);
    l.a.rotation.x = -(to + a * l.knee); l.b.rotation.x = k * l.knee;
  }
  const clampU = (x) => (x > 1 ? 1 : x < -1 ? -1 : x);
  function stepLegs(w, dt) {
    const r = w.root, dx = r.position.x - w.px, dz = r.position.z - w.pz, ry = r.rotation.y, moved = Math.min(Math.max((dx * Math.sin(ry) + dz * Math.cos(ry)) / w.s, -0.5), 0.5);
    w.px = r.position.x; w.pz = r.position.z;
    if (dt > 0) w.v += (moved / dt - w.v) * Math.min(1, dt * 12);
    const sp = Math.abs(w.v), S1 = w.S * clamp01(sp / 0.22) * (0.5 + 0.5 * clamp01(sp / w.run)), air = clamp01(sp / 0.22) * (0.2 + 0.22 * clamp01(sp / w.run));
    if (S1 > 0.02) w.phase += (moved * w.duty) / S1;
    const rear = (w.rear || 0) * 0.85;
    for (let i = 0; i < w.legs.length; i++) {
      const l = w.legs[i]; let p = (w.phase + l.off) % 1; if (p < 0) p += 1;
      let fz, up = 0, pitch = 0;
      if (p < w.duty) { const q = p / w.duty; fz = S1 * (0.5 - q); pitch = l.two ? smoothstep(0.7, 1, q) * 0.55 * clamp01(sp / 0.4) : 0; } else { const q = (p - w.duty) / (1 - w.duty), e = q * q * (3 - 2 * q); fz = S1 * (e - 0.5); up = Math.sin(q * Math.PI) * air * (l.L1 + l.L2) * 0.5; pitch = l.two ? lerp(0.55, -0.15, q) + Math.sin(q * Math.PI) * 0.5 : 0; pitch *= clamp01(sp / 0.4); }
      l.a.position.y = l.y + w.lift;
      let fy = -(l.y + w.lift) + up - w.hop;
      if (l.two) { // aim the ankle, which is above and behind the toes
        const h = l.two, c = Math.cos(pitch), s = Math.sin(pitch); fy += (0.98 * c + 0.52 * s) * h; fz += (0.98 * s - 0.52 * c) * h + 0.12;
        reach(l, fz, fy); l.c.rotation.x = pitch - l.a.rotation.x - l.b.rotation.x;
      } else if (rear > 0.001) { // up on the hind legs: they stay upright, the front ones dangle
        if (l.z < 0) { l.a.rotation.x = rear * 0.95 - 0.12; l.b.rotation.x = 0.1; } else { const e = w.rear; reach(l, lerp(fz, -0.45, e), lerp(fy, -(l.L1 + l.L2) * 0.74, e)); }
      } else reach(l, fz, fy);
    }
  }

  // ---------------------------------------------------------- poses: idle motion plus whatever is being acted
  const waterBase = water.geometry.attributes.position.array.slice(), WP = water.geometry.attributes.position;
  const tailPose = (w, t, bend, droop, wag, curl) => { for (let i = 0; i < w.tail.length; i++) { const n = w.tail[i]; n.rotation.y = (i ? 0 : Math.PI) + bend + Math.sin(t * 1.5 - i * 0.55 + w.phase) * wag + curl; n.rotation.x = (i ? 0.02 : droop) + Math.sin(t * 0.9 - i * 0.4) * 0.03; } };
  const HERD = { v: 0 }, PACK = { v: 0, th: 0.9 };
  const ZZ = [rex, herd[0], stego, horns[0], mother];
  const seek = (o, want, dt, k = 1.6) => { o.v += (want - o.v) * (1 - Math.exp(-dt * k)); return o.v; };

  function poseHerd(t, dt) {
    const w0 = herd[0].sleep, held = Math.max(herd[0].rear > 0 ? 1 : 0, herd[1].dunk, herd[2].hic > 0 ? 1 : 0, cower * 0.9), go = smoothstep(-0.25, 0.2, Math.sin(t * 0.2 + 0.4)) * 0.75 * (1 - w0) * (1 - held);
    seek(HERD, lerp(go, 3.4, panic) * (sched.has('neck0') || sched.has('neck1') ? 0 : 1), dt, panic > 0.1 ? 1.4 : 2.2);
    for (const w of herd) {
      w.th += (HERD.v * dt) / 6;
      placeOn(w.root, LOOPS.herd, w.th);
      const bed = heightAt(w.root.position.x, w.root.position.z), run = clamp01(w.v / 1.6) * panic, z = w.sleep, i = w.i;
      w.lift = -z * 1.05 + Math.sin(w.phase * TAU * 2) * 0.05 * clamp01(w.v) + run * 0.06; w.root.position.y = bed + (w.hic || 0) * 0.9;
      w.body.position.y = 2.8 + w.lift + Math.sin(t * 1.1 + i) * 0.015; w.body.rotation.z = Math.sin(w.phase * TAU) * 0.035 * clamp01(w.v); w.body.rotation.y = Math.sin(w.phase * TAU + 1) * 0.03 * clamp01(w.v);
      const R = w.rear * 0.85; w.tilt.rotation.x = -R; { const y = 2.35, zz = -1.0, c = Math.cos(R), s = Math.sin(R); w.tilt.position.set(0, y - (y * c - zz * s * -1), zz - (zz * c + y * s * -1)); }
      // the neck: walking, browsing off the islet's trees, drinking, asleep, under water, reaching up, running
      const eat = nod(t, i * 2.1, 0.27) * (1 - z) * (1 - panic), sip = smoothstep(0.75, 0.95, Math.sin(t * 0.19 + i * 1.7)) * (1 - z) * (1 - panic) * (1 - w.rear), dunkK = Math.max(w.dunk || 0, sip * 0.93), blowK = w.blow || 0;
      let P = 0;
      for (let k = 0; k < 7; k++) {
        const q = k / 6, sway = Math.sin(t * 0.7 - k * 0.45 + i * 2) * 0.035;
        let px = lerp([-0.72, -0.2, -0.06, 0, 0.05, 0.1, 0.14][k], [-0.6, -0.16, -0.05, 0.02, 0.1, 0.16, 0.2][k], eat) + sway, y = -0.11 - eat * 0.09 + Math.sin(t * 0.43 - k * 0.3 + i) * 0.05;
        px = lerp(px, [-0.35, -0.05, 0.0, 0.03, 0.06, 0.08, 0.1][k], panic); y = lerp(y, -0.1 + Math.sin(w.phase * TAU - k * 0.7) * 0.07, panic);
        px = lerp(px, [0.12, 0.12, 0.15, 0.15, 0.12, 0.08, 0.06][k], dunkK); y = lerp(y, -0.15, dunkK);
        px = lerp(px, [-0.45, -0.08, 0.06, 0.17, 0.19, 0.15, 0.1][k], z); y = lerp(y, [-0.35, -0.4, -0.45, -0.45, -0.42, -0.38, -0.3][k], z);
        px = lerp(px, [0.25, 0.1, 0, -0.03, -0.03, 0, 0.05][k], w.rear); y = lerp(y, -0.03, w.rear);
        px = lerp(px, [-0.7, -0.25, -0.12, -0.05, 0, 0, 0][k], blowK); px -= (w.hic || 0) * 0.14 * (1 - q);
        w.neck[k].rotation.set(px, y, 0); P += px;
      }
      w.head.rotation.x = lerp(-P * 0.86 + 0.08 + Math.sin(t * 5 + i) * 0.05 * eat, -0.5, Math.max(blowK, 0)) - dunkK * 0.25 + z * 0.1; w.head.rotation.y = Math.sin(t * 0.37 + i * 3) * 0.3 * (1 - z) * (1 - eat); w.head.rotation.z = z * 0.1;
      tailPose(w, t, 0.075, 0.2 - run * 0.2 + z * 0.12 - w.rear * 0.55, 0.05 + run * 0.05, z * 0.12);
      stepLegs(w, dt);
      if (panic > 0.3 && Math.random() < dt * 14) spray(w.root.position.x + (Math.random() - 0.5) * 2, WATER_Y + 0.1, w.root.position.z + (Math.random() - 0.5) * 2, 3, 3.6 * w.s, 2);
    }
  }
  function poseRex(t, dt) {
    const w = rex, z = w.sleep, busy = Math.max(w.roar, w.gasp, w.squeak), stop = smoothstep(0.35, 0.6, Math.sin(t * 0.31 + 2)), go = 1.15 * (1 - stop) * (1 - z) * (sched.has('rex') ? 0 : 1);
    w.want = lerp(go, 3.6, panic); w.sp = (w.sp || 0) + (w.want - (w.sp || 0)) * (1 - Math.exp(-dt * 2.4));
    w.th += (w.sp * dt) / pace(LOOPS.rex, w.th);
    placeOn(w.root, LOOPS.rex, w.th); w.root.position.y = heightAt(w.root.position.x, w.root.position.z);
    const m = clamp01(w.v / 1.2), run = panic * clamp01(w.v / 2), st = Math.sin(w.phase * TAU * 2), sniff = stop * (1 - z) * (1 - busy) * (1 - panic);
    w.lift = -z * 1.55 - 0.1 * Math.abs(st) * m - w.gasp * -0.12 - w.roar * 0.22;
    w.body.position.y = 2.7 + w.lift;
    w.body.rotation.set(lerp(-0.06 - run * 0.12, 0.05, z) - w.gasp * 0.24 + w.roar * 0.16 + Math.sin(t * 1.3) * 0.012 + w.squeak * 0.05, Math.sin(w.phase * TAU) * 0.07 * m + Math.sin(t * 27) * 0.02 * w.roar, Math.cos(w.phase * TAU) * 0.05 * m);
    const look = Math.sin(t * 0.8) * 0.4 * sniff + Math.sin(t * 0.45) * 0.12;
    w.neck[0].rotation.set(lerp(-0.34, 0.12, z) - w.gasp * 0.22 + w.roar * 0.2, look * 0.5 + z * 0.25, 0); w.neck[1].rotation.set(lerp(0.02, 0.18, z) - w.gasp * 0.1 + sniff * 0.12, look * 0.5 + z * 0.3, 0);
    w.head.rotation.set(lerp(0.34, -0.12, z) - w.gasp * 0.25 - w.roar * 0.3 + st * 0.045 * m + Math.sin(t * 7) * 0.03 * sniff + w.squeak * 0.34, look * 0.6 + Math.sin(t * 21) * 0.09 * w.roar + Math.sin(t * 10) * 0.16 * w.squeak * (1 - smoothstep(0.8, 1, w.squeak)), Math.sin(t * 17) * 0.07 * w.roar + z * 0.08);
    w.jaw.rotation.x = 0.05 + w.roar * 0.82 + w.gasp * 0.32 + panic * 0.4 + z * (0.06 + 0.08 * Math.sin(t * 1.1)) + sniff * 0.05 + w.squeak * 0.03;
    for (let i = 0; i < 2; i++) { const a = w.arms[i]; a.rotation.x = Math.sin(t * 2 + i) * 0.12 - w.roar * 0.7 + Math.sin(t * 24 + i * 3) * (0.8 * panic + 0.25 * w.roar) - panic * 0.7 - w.squeak * 1.9; a.rotation.y = w.squeak * -0.3; } // hands over its mouth, as far as they go
    tailPose(w, t, lerp(0.13, 0.17, z), -0.04 + z * 0.24 + w.gasp * 0.15 - w.roar * 0.1, 0.06 + 0.05 * m, z * 0.14);
    stepLegs(w, dt);
    if (m > 0.4 && !w.fell && Math.cos(w.phase * TAU * 2) > 0.9) { w.fell = true; dust(w.root.position.x, w.root.position.z, 3, 1); } else if (Math.cos(w.phase * TAU * 2) < 0) w.fell = false;
  }
  function poseHorns(t, dt) {
    const busy = sched.has('horns');
    for (const w of horns) {
      const z = w.sleep, h = w.home;
      if (!busy) { // a grumbling shove now and then; or, when the mountain blows, round and round
        const push2 = Math.sin(t * 0.9) * 0.14 * smoothstep(0.1, 0.6, Math.sin(t * 0.23)) * (1 - z), e = hornRun, th0 = Math.atan2(HZ * w.sd, HX * w.sd), th = th0 + hornTh;
        w.root.position.x = h.x + HX * push2; w.root.position.z = h.z + HZ * push2; w.root.rotation.y = h.ry;
        if (e > 0.001) { wp.copy(w.root.position); placeOn(w.root, LOOPS.horns, th); const ry = w.root.rotation.y; w.root.position.x = lerp(wp.x, w.root.position.x, e); w.root.position.z = lerp(wp.z, w.root.position.z, e); w.root.rotation.y = h.ry + turn(h.ry, ry) * smoothstep(0, 0.5, e); }
        w.root.position.y = heightAt(w.root.position.x, w.root.position.z);
      }
      const m = clamp01(Math.abs(w.v) / 1.2), graze = nod(t, w.i * 2.4 + 1, 0.4) * (1 - z) * (1 - w.low) * (1 - hornRun);
      w.lift = -z * 0.72 - w.low * 0.1 + Math.abs(Math.sin(w.phase * TAU)) * 0.07 * m - w.sit * 0.25;
      w.body.position.y = 1.5 + w.lift; w.body.rotation.set(-w.sit * 0.34, 0, Math.sin(w.phase * TAU) * 0.04 * m + Math.sin(t * 5) * 0.09 * w.dizzy);
      w.head.rotation.set(0.12 + graze * 0.42 + w.low * 0.5 + z * 0.42 - hornRun * 0.15 - w.sit * 0.1 - cower * 0.1, Math.sin(t * 0.7 + w.i * 2) * 0.16 * (1 - w.low) * (1 - z), Math.sin(t * 5 + 1) * 0.3 * w.dizzy + Math.sin(t * 0.9 + w.i) * 0.05);
      tailPose(w, t, 0, 0.35 - hornRun * 0.3, 0.12, z * 0.2);
      stepLegs(w, dt);
    }
  }
  let hornRun = 0, hornTh = 0;
  const HOTC = C('#fff6c0');
  function poseStego(t, dt) {
    const w = stego, z = w.sleep, go = nod(t, 0.8, 0.24) * 0.6 * (1 - z) * (1 - w.play);
    w.sp = (w.sp || 0) + (lerp(go, 2.7, panic) - (w.sp || 0)) * (1 - Math.exp(-dt * 2));
    w.th += (w.sp * dt) / pace(LOOPS.plates, w.th);
    placeOn(w.root, LOOPS.plates, w.th); w.root.position.y = heightAt(w.root.position.x, w.root.position.z);
    const m = clamp01(w.v / 0.8), beat = Math.sin((t * TAU) / 0.48);
    w.lift = -z * 0.95 + Math.abs(beat) * -0.12 * w.play + Math.abs(Math.sin(w.phase * TAU)) * 0.05 * m;
    w.body.position.y = 1.7 + w.lift; w.body.rotation.z = Math.sin(w.phase * TAU) * 0.05 * m + beat * 0.1 * w.play;
    const graze = (1 - m) * (1 - z) * (1 - w.play);
    w.neck[0].rotation.set(0.25 + graze * 0.35 - w.play * 0.5 + z * 0.1, Math.sin(t * 0.5) * 0.2 * (1 - w.play) - z * 0.3, 0); w.neck[1].rotation.set(0.1 + graze * 0.1 - w.play * 0.25, -z * 0.3, 0);
    w.head.rotation.set(-0.1 - graze * 0.2 + Math.sin(t * 5) * 0.05 * graze + beat * 0.12 * w.play, Math.sin(t * 0.5) * 0.2 * (1 - z), beat * 0.2 * w.play);
    tailPose(w, t, 0.1 + w.play * beat * 0.1, 0.05 - w.play * 0.25 + z * 0.15, 0.07 + panic * 0.05, z * 0.16);
    for (let i = 0; i < TUNED; i++) if (plateHot[i] > 0) { plateHot[i] = Math.max(0, plateHot[i] - dt * 1.7); const h = plateHot[i], s = plates[i].userData.big * (1 + 0.4 * h * h); plates[i].userData.s[0] = plates[i].userData.s[1] = plates[i].userData.s[2] = s; plateMesh.setColorAt(i, tint.copy(PLATE[i % 2]).lerp(HOTC, h).multiplyScalar(1 + h * 0.8)); plateMesh.instanceColor.needsUpdate = true; }
    stepLegs(w, dt);
  }
  const FR = [10.5, 13, 8.5], FY = [12.3, 13.4, 11.7];
  const tint = new THREE.Color();
  function poseNest(t, dt) {
    const w = mother, z = w.sleep, out = brood === 'out', go = (out ? 1.25 : nod(t, 3, 0.26) * 0.55) * (1 - z) * (1 - w.honk) * (sched.has('hatch') || idle.has('tuck') ? 0 : 1);
    w.sp = (w.sp || 0) + (lerp(go, 3.0, panic) - (w.sp || 0)) * (1 - Math.exp(-dt * 2));
    w.th += (w.sp * dt) / pace(LOOPS.nest, w.th);
    placeOn(w.root, LOOPS.nest, w.th); w.root.position.y = heightAt(w.root.position.x, w.root.position.z);
    const m = clamp01(w.v / 1), H = w.honk, care = (1 - m) * (1 - z) * (1 - H) * (1 - panic), toot = H * Math.abs(Math.sin(t * 6.5));
    w.lift = -z * 1.0 + Math.abs(Math.sin(w.phase * TAU)) * 0.05 * m; w.body.position.y = 1.75 + w.lift; w.body.rotation.set(-0.05 - H * 0.12, 0, Math.sin(w.phase * TAU) * 0.05 * m);
    for (let k = 0; k < 3; k++) w.neck[k].rotation.set([-0.55, -0.2, -0.05][k] + care * [0.35, 0.3, 0.25][k] - H * 0.12 + z * [0.45, 0.25, 0.15][k], -care * 0.42 + Math.sin(t * 0.6 - k) * 0.05 - z * 0.35, 0); // leans in over the nest
    w.head.rotation.set(0.75 - care * 0.5 + Math.sin(t * 3) * 0.05 * care - H * 0.45 - toot * 0.2 - z * 0.55, -care * 0.2, 0);
    tailPose(w, t, 0.1, 0.12 - H * 0.15 + z * 0.12, 0.07, z * 0.15);
    stepLegs(w, dt);
    if (out && !sched.has('hatch')) { outFor -= dt; if ((outFor < 0 || (isNight && outFor < 14)) && !panic && !sched.has('flip')) tuckIn(); }
    for (const b of babies) {
      const i = b.i, cup = cups[i], ready = b.up, walkK = b.out;
      if (walkK > 0) { placeOn(b.root, LOOPS.nest, w.th - (2.05 + i * 0.72) / 2.7, (i % 2 ? 0.16 : -0.16)); wp.copy(b.root.position); } else wp.set(cup.position.x, 0, cup.position.z);
      const ry = walkK > 0 ? b.root.rotation.y : Math.atan2(camera.position.x - cup.position.x, camera.position.z - cup.position.z), jig = Math.abs(Math.sin(t * 10 + i * 1.3)), going = clamp01(w.sp) * walkK;
      const y = lerp(0.3 + jig * 0.06 * ready, heightAt(wp.x, wp.z) + jig * 0.16 * going, walkK) + Math.sin(walkK * Math.PI) * 1.3, f = b.flip;
      b.root.position.set(lerp(cup.position.x, wp.x, walkK), y + Math.sin(f * Math.PI) * 1.4, lerp(cup.position.z, wp.z, walkK));
      b.root.rotation.set(-f * TAU, ry + Math.sin(t * 3 + i) * 0.25 * (1 - going), Math.sin(t * 10 + i * 1.3) * 0.12 * going);
      b.root.scale.setScalar(Math.max(ready * 0.72, TINY));
      // the lid pops off, spins, and lands on the baby's head as a hat
      const c = caps[i], q = b.cap || 0;
      if (q > 0) { b.root.updateMatrix(); wp.set(0, 0.62, 0.16).applyMatrix4(b.root.matrix); const e = smoothstep(0, 1, q), hy = Math.sin(q * Math.PI) * 1.5; c.position.set(lerp(cup.position.x, wp.x, e), lerp(0.2, wp.y, e) + hy, lerp(cup.position.z, wp.z, e)); c.rotation.set(lerp(0, b.root.rotation.x, e), lerp(cup.rotation.y, b.root.rotation.y, e), Math.sin(q * Math.PI) * 5 + b.root.rotation.z * e + 0.16 * e); c.scale.setScalar(lerp(0.4, 0.33, e)); } else { c.position.copy(cup.position); c.scale.setScalar(0.4); if (!sched.has('hatch') && !sched.has('honk')) { const wob = Math.max(0, Math.sin(t * 0.8 + i * 1.6) - 0.86) * 7; cup.rotation.z = c.rotation.z = Math.sin(t * 21 + i) * 0.1 * wob; } c.rotation.y = cup.rotation.y; }
    }
  }
  function posePack(t, dt) {
    dash = Math.max(0, dash - dt * 0.55); packRun = Math.max(0, packRun - dt);
    const burst = smoothstep(0.25, 0.6, Math.sin(t * 0.55) + 0.5 * Math.sin(t * 0.21 + 1)), fast = Math.max(packRun > 0.8 ? 1 : 0, panic), want = Math.max(lerp(burst * (isNight ? 1.3 : 2.4), 8.2, fast), dash > 0.3 ? 5 : 0);
    seek(PACK, want, dt, want > PACK.v ? 3.2 : 1.8);
    PACK.th += (PACK.v * dt) / pace(LOOPS.pack, PACK.th);
    for (const w of pack) {
      w.gap = (w.gap === undefined ? 1 : w.gap) + ((1 + clamp01(PACK.v / 8) * 0.55) - (w.gap === undefined ? 1 : w.gap)) * Math.min(1, dt * 1.2); // they string out at speed, and bunch up again
      placeOn(w.root, LOOPS.pack, PACK.th - w.lag * w.gap, w.lat);
      w.leap = Math.max(0, w.leap - dt * 1.6);
      const p = w.root.position, i = w.i, m = clamp01(PACK.v / 3), idleK = 1 - clamp01(PACK.v / 0.8), hop = Math.sin(clamp01(w.leap) * Math.PI) * 0.9, look = Math.sin(Math.sin(t * 1.1 + i * 2.2) * 3) * 0.7, peck = smoothstep(0.55, 0.8, Math.sin(t * 0.9 + i * 1.7)) * idleK;
      const g = heightAt(p.x, p.z), wade = WATER_Y - 0.22; p.y = Math.max(g, wade) + hop;
      w.lift = -0.05 * m * Math.abs(Math.sin(w.phase * TAU * 2)) - peck * 0.2 - 0.04; w.hop = 0;
      w.body.position.y = 1.02 + w.lift; w.body.rotation.set(-0.08 + peck * 0.55 - m * 0.02 + Math.sin(t * 2 + i) * 0.03 * idleK, 0, Math.sin(w.phase * TAU) * 0.05 * m);
      w.head.rotation.set(0.05 + m * 0.35 + peck * 0.75 + Math.sin(w.phase * TAU * 2) * 0.09 * m, look * idleK * (1 - peck), look * 0.2 * idleK);
      stepLegs(w, dt);
      if (g < wade && PACK.v > 1.5 && Math.random() < dt * 9) spray(p.x, WATER_Y + 0.05, p.z, 3, 2.4, 1.1); else if (PACK.v > 5 && Math.random() < dt * 5) dust(p.x, p.z, 1, 0.8);
    }
  }
  function poseFlyers(t, dt) {
    for (const f of flyers) {
      const i = f.i, a = f.a0 - t * 0.21 - 0.3 * Math.sin(t * 0.1), d = f.dive, r = FR[i], y = lerp(FY[i] + Math.sin(t * 0.4 + i * 2) * 0.7 + panic * 3, 0.35, d), flapK = Math.max(smoothstep(0.1, 0.6, Math.sin(t * 0.5 + i * 2.3)), d > 0.02 ? 0.8 : 0, panic), fl = Math.sin(t * (4.6 + i * 0.5) + i) * lerp(0.07, 0.62, flapK);
      const p = f.root.position, ox = p.x, oy = p.y, oz = p.z, tx = Math.sin(a), tz = -Math.cos(a), e = smoothstep(0, 1, d);
      p.set(lerp(L.x + Math.cos(a) * r, (f.tx || 0) + tx * (f.at || 0) * 4, e), y + fl * -0.15, lerp(L.z + Math.sin(a) * r * 0.85, (f.tz || 0) + tz * (f.at || 0) * 4, e));
      const vx = p.x - ox, vz = p.z - oz, vh = Math.hypot(vx, vz);
      if (dt > 0 && vh > dt * 0.4) f.ry += turn(f.ry, Math.atan2(vx, vz)) * Math.min(1, dt * 5); else if (!dt) f.ry = Math.atan2(tx, tz * 0.85);
      if (dt > 0) f.pitch += (Math.max(-0.55, Math.min(0.75, Math.atan2(oy - y, Math.max(vh, dt)) * 0.8)) * smoothstep(0, 0.05, d) - f.pitch) * Math.min(1, dt * 4);
      f.root.rotation.set(f.pitch, f.ry, 0.24 * (1 - d));
      for (let k = 0; k < 2; k++) { const w = f.wings[k]; w.a.rotation.z = w.sd * (0.08 + fl); w.b.rotation.z = -0.12 + Math.sin(t * (4.6 + i * 0.5) + i - 0.9) * lerp(0.06, 0.5, flapK); }
      if (f.fish) { const o = fish[4]; f.root.updateMatrix(); wp.set(0, 0.0, 1.9).applyMatrix4(f.root.matrix); o.position.copy(wp); o.rotation.set(0, f.root.rotation.y + 1.57, Math.sin(t * 22) * 0.4); o.scale.setScalar(0.95); f.had = true; } else if (f.had) { f.had = false; fish[4].scale.setScalar(TINY); fish[4].position.y = -9; }
    }
  }
  function poseSmall(t, dt) {
    whirl = Math.max(0, whirl - dt / 3.2);
    const wh = smoothstep(0, 0.25, whirl) * (1 - smoothstep(0.9, 1, whirl));
    for (let i = 0; i < drags.length; i++) {
      const o = drags[i], [sx, sz] = o.userData.seed, q = t * 0.5 + i * 2.1, hold2 = Math.floor(q), e = smoothstep(0.55, 1, q - hold2), px = (n) => Math.sin(n * 12.9 + i * 4) * 1.5, pz = (n) => Math.cos(n * 7.3 + i * 5) * 1.3; // hover, dart, hover
      const x = sx + lerp(px(hold2), px(hold2 + 1), e), z = sz + lerp(pz(hold2), pz(hold2 + 1), e), a = whirl * 22 + i * 1.05, y = 1.5 + Math.sin(t * 1.7 + i) * 0.25;
      const ox = o.position.x, oz = o.position.z;
      o.position.set(x + Math.cos(a) * 1.7 * wh, y + wh * 1.6 * (i % 3) * 0.5, z + Math.sin(a) * 1.7 * wh);
      const mx = o.position.x - ox, mz = o.position.z - oz; if (Math.hypot(mx, mz) > dt * 0.6) o.rotation.y += turn(o.rotation.y, Math.atan2(mx, mz)) * Math.min(1, dt * 9);
      o.rotation.z = Math.sin(t * 47 + i) * 0.22;
    }
    for (let i = 0; i < caps2.length; i++) { const o = caps2[i], u = o.userData; u.hop = Math.max(0, u.hop - dt * 1.25); const b = u.hop > 0 ? Math.sin(u.hop * 19) * 0.32 * u.hop : Math.sin(t * 1.2 + i) * 0.015; o.scale.set(u.size * (1 - b * 0.6), u.size * (1 + b), u.size * (1 - b * 0.6)); }
    for (const n of eyes) { const u = n.userData, z = u.w ? u.w.sleep : 0, b = (t * 0.23 + u.phase * 0.37) % 1 > 0.965 ? 0.1 : 1, wide = 1 + 0.25 * Math.max(panic, u.w && u.w.kind !== 'rex' ? cower : 0); u.s[1] = u.r * wide * Math.max(0.08, Math.min(b, 1 - z * 1.0)); u.s[0] = u.r * wide; u.s[2] = u.r * wide; }
  }
  let plantTick = 0;
  function poseFlora(t, dt, all) {
    shakeAll *= Math.exp(-3 * dt); if (shakeAll < 1e-3) shakeAll = 0;
    plantTick++;
    let any = false;
    for (const list of [plants, padsUp]) for (const o of list) {
      const u = o.userData, was = u.shake > 0 || shakeAll > 0 || u.moved;
      u.shake *= Math.exp(-2.3 * dt); if (u.shake < 1e-3) u.shake = 0;
      if (!was && !(u.sway && plantTick % 4 === 0) && !all) continue;
      const k = u.shake + shakeAll * (u.sway ? 0.8 : 1.6);
      o.rotation.set(Math.cos(t * 22 + u.phase) * k + Math.sin(t * 0.8 + u.phase) * u.sway, u.ry, Math.sin(t * 25 + u.phase) * k + Math.cos(t * 0.7 + u.phase) * u.sway);
      u.moved = k > 0; o.updateMatrix(); any = true;
    }
    if (any) { flora.updateMatrixWorld(); push(leafy, 0, 1); }
  }

  let puffNo = 0, puffWait = 0;
  const ashC = C('#b9b3b8'), DARKASH = C('#4a3f48'), FIREC = C('#ff7a2a'), pc = new THREE.Color();
  function stepSmoke(dt) {
    puffWait -= dt;
    if (puffWait <= 0) {
      puffWait = blast > 0.05 ? 0.15 : 1.0;
      const p = puffs[puffNo++ % PUFFS], a = Math.random() * TAU, r = Math.random() * 3.5;
      p.age = 0; p.life = blast > 0.05 ? 6.2 : 11; p.x = VOLC.x + Math.cos(a) * r; p.z = VOLC.z + Math.sin(a) * r; p.y = VOLC.h - 1; p.vy = 2.3 + blast * 11 + Math.random(); p.vx = 1.1 + Math.random() * 0.8 + (Math.random() - 0.5) * blast * 7; p.size = (blast > 0.05 ? 5.2 + Math.random() * 3.4 : 2.6 + Math.random() * 1.2); p.hot = blast;
    }
    const arr = smoke.instanceMatrix.array; let n = 0;
    for (const p of puffs) {
      p.age += dt; if (p.age >= p.life) continue;
      const k = p.age / p.life, o = n * 16, s = p.size * (0.35 + 1.1 * Math.sqrt(k)) * (1 - smoothstep(0.62, 1, k));
      p.vy *= Math.exp(-0.22 * dt); p.x += p.vx * dt; p.y += p.vy * dt;
      arr[o] = s; arr[o + 5] = s * 0.86; arr[o + 10] = s; arr[o + 12] = p.x; arr[o + 13] = p.y; arr[o + 14] = p.z; arr[o + 15] = 1;
      pc.copy(ashC).lerp(DARKASH, p.hot * 0.75).lerp(FIREC, (1 - smoothstep(0, 0.16, k)) * (0.35 + 0.65 * p.hot)); smoke.setColorAt(n++, pc);
    }
    smoke.count = n;
    smoke.instanceMatrix.needsUpdate = true; smoke.instanceColor.needsUpdate = true;
  }
  function stepLava(t) { // colours run downhill; an eruption makes the streams longer, then they crust over and creep back
    const col = lava.geometry.attributes.color, arr = col.array, rest = 0.3, k = lerp(rest, 1, flow) * (1 - cool) + rest * cool, rows = Math.max(1, Math.round(LROWS * k));
    lava.geometry.setDrawRange(0, 30 + rows * LAVA_PER_ROW);
    const paintAt = (heat) => { const h = clampU(heat) * 2.999, i = Math.max(0, Math.floor(h)); pc.copy(LAVA[Math.min(i, 3)]).lerp(LAVA[Math.min(i + 1, 3)], clamp01(h - i)).multiplyScalar(dimLava); };
    paintAt(0.86 + Math.sin(t * 2.1) * 0.08);
    for (let q = 0; q < 90; q += 3) { arr[q] = pc.r; arr[q + 1] = pc.g; arr[q + 2] = pc.b; }
    for (let i = 0; i < rows; i++) for (let s = 0; s < 6; s++) {
      const u = i / rows, o = (30 + i * LAVA_PER_ROW + s * 6) * 3;
      paintAt(clamp01(0.86 - u * 0.5 + 0.17 * Math.sin(i * 0.9 - t * 3.2 + s * 1.7) + blast * 0.25 - cool * smoothstep(0.1, 0.5, i / LROWS) * 0.7));
      for (let q = 0; q < 18; q += 3) { arr[o + q] = pc.r; arr[o + q + 1] = pc.g; arr[o + q + 2] = pc.b; }
    }
    col.needsUpdate = true;
  }
  function stepFalls(t) {
    const col = falls.geometry.attributes.color, arr = col.array;
    for (let n = 0; n < FROWS * FCOLS * 2; n++) {
      const i = Math.floor(n / 2 / FCOLS), j = Math.floor(n / 2) % FCOLS + (n % 2) * 0.5, v = Math.sin(i * 0.8 - t * (6 + rush * 5) + j * 2.6) + 0.9 * Math.sin(i * 0.45 - t * 4.1 + j * 4.1), c = FALLC[i > FROWS - 2 || v > 0.8 ? 0 : v > -0.1 ? 1 : v > -1 ? 2 : 3], o = n * 9;
      for (let q = 0; q < 9; q += 3) { arr[o + q] = c.r; arr[o + q + 1] = c.g; arr[o + q + 2] = c.b; }
    }
    col.needsUpdate = true;
  }
  function stepNight(t, dt) {
    const snooze = sleepy > 0.6 && !panic;
    zeds.visible = snooze;
    if (snooze) {
      const yaw = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
      for (let i = 0; i < ZN; i++) {
        const w = ZZ[i % ZZ.length], q = (t * 0.27 + (i >= ZZ.length ? 0.5 : 0) + (i % ZZ.length) * 0.19) % 1, s = w.sleep > 0.7 ? w.s * 0.75 * smoothstep(0, 0.2, q) * (1 - smoothstep(0.75, 1, q)) : 0;
        w.head.getWorldPosition(wp);
        m4.makeRotationY(yaw).scale(wq.set(s + TINY, s + TINY, s + TINY)).setPosition(wp.x + Math.sin(q * 7) * 0.3 + q * 0.7, wp.y + 0.7 * w.s + q * 2.7, wp.z); zeds.setMatrixAt(i, m4);
      }
      zeds.instanceMatrix.needsUpdate = true;
    }
    let live = false;
    for (let i = 0; i < MET; i++) {
      const m = metS[i];
      if (m.wait > 0) { m.wait -= dt; live = true; m4.makeScale(TINY, TINY, TINY); meteors.setMatrixAt(i, m4); continue; }
      if (m.t < 1) { m.t += dt / 0.95; live = true; m.p.addScaledVector(m.d, dt * 150); const s = Math.sin(clamp01(m.t) * Math.PI); m4.compose(m.p, m.q, wq.set(s + TINY, s + TINY, 0.5 + s * 1.7)); } else m4.makeScale(TINY, TINY, TINY);
      meteors.setMatrixAt(i, m4);
    }
    meteors.visible = live;
    if (live) meteors.instanceMatrix.needsUpdate = true;
    if (isNight && sleepy > 0.8) { nextStar -= dt; if (nextStar < 0) { showers++; const big = showers % 4 === 1; shower(big ? 10 : 2, big ? 0.3 : 0.9); nextStar = big ? 9 : 5; } }
    if (flies.visible) {
      for (let i = 0; i < FLIES; i++) { const [x, y, z, s] = flySeed[i], on = Math.sin(t * 1.3 + s * 5) > -0.35; flyPos[i * 3] = x + Math.sin(t * 0.5 + s) * 1.1; flyPos[i * 3 + 1] = on ? y + Math.sin(t * 0.9 + s * 2) * 0.35 : -50; flyPos[i * 3 + 2] = z + Math.cos(t * 0.4 + s * 3) * 1.1; }
      flies.geometry.attributes.position.needsUpdate = true;
    }
  }
  let nextStar = 1.5, showers = 0, nextDive = 9, nextGlup = 2, nextFish = 5;
  function stepIdle(t, dt) { // small things that happen without being asked
    if ((nextDive -= dt) < 0) { nextDive = 11 + Math.random() * 8; if (!panic) dive(Math.floor(Math.random() * 3), idle); }
    if ((nextGlup -= dt) < 0) { nextGlup = 1.1 + Math.random() * 1.6; const a = Math.random() * TAU, r = Math.random() * TAR.r * 0.7; fx.emit(3, TAR.x + Math.cos(a) * r, 0.1, TAR.z + Math.sin(a) * r, { color: ['#3a3044', '#51445e'], speed: 0.4, up: 1.7, size: 0.13, life: 0.5, g: 6 }); fx.emit(2, GEYSER.x, 1.15, GEYSER.z, { color: '#f4ffff', speed: 0.2, up: 0.9, size: 0.26, life: 2.0, g: -0.2, jitter: 0.8 }); }
    if ((nextFish -= dt) < 0) { nextFish = 7 + Math.random() * 7; const a = Math.random() * TAU; if (!sched.has('falls')) leap(3, L.x + Math.cos(a) * 3.9, L.z + Math.sin(a) * 2.9, Math.random() * TAU, 1.5); }
    if (Math.random() < dt * (5 + rush * 14)) { const [x, z] = cliffAt((Math.random() - 0.5) * 2.7, 0.7); fx.emit(1, x, WATER_Y + 0.15, z, { color: WET, speed: 0.9, up: 1.7, size: 0.2, life: 0.8, g: 3 }); }
  }

  // ---------------------------------------------------------- lifecycle
  const mistC = C('#000000'), EMB = C('#5a1604');
  let frame = 0, first = true;
  function animate(dt, t) {
    for (const w of walkers) { w.wake = Math.max(0, w.wake - dt * 0.4); const s = w.kind === 'runner' ? 0 : sleepy * (1 - smoothstep(0, 0.5, w.wake)); w.sleep += (s - w.sleep) * Math.min(1, dt * 1.6); if (first) w.sleep = s; }
    if (panic > 0.05) hornTh += dt * 1.25 * hornRun; else if (hornRun > 0) hornTh += turn(hornTh, 0) * Math.min(1, dt * 1.6);
    hornRun += ((panic > 0.05 ? 1 : 0) - hornRun) * Math.min(1, dt * 1.7); if (hornRun < 1e-3) { hornRun = 0; hornTh = 0; }
    poseHerd(t, dt); poseRex(t, dt); poseHorns(t, dt); poseStego(t, dt); poseNest(t, dt); posePack(t, dt); poseFlyers(t, dt); poseSmall(t, dt);
    fishMesh.visible = fish.some((o) => o.scale.x > 0.01);
    rig.updateMatrixWorld();
    first = false;
  }
  const api = {
    group, presets: PRESETS,
    camera: { pos: [1.5, 9.6, 32], target: [0, 4.3, 0], minDistance: 12, maxDistance: 40, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 60, far: 430, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['dn_day', 'dn_night'],
    joins: ['dn_longneck0', 'dn_longneck1', 'dn_longcalf', 'dn_rex', 'dn_horns0', 'dn_horns1', 'dn_plates', 'dn_mother', 'dn_nest', 'dn_babies', 'dn_runners', 'dn_flyer', 'dn_volcano',
      'dn_geyser', 'dn_tar', 'dn_falls', 'dn_island', 'dn_tree', 'dn_fern', 'dn_mushroom', 'dn_dragonfly', 'dn_lake', 'dn_ground', 'dn_sky'],

    onLighting(cur) {
      const c = cur.colors, n = cur.nums;
      waterMat.color.copy(c.water); waterMat.emissive.copy(c.sheen);
      cloudsMat.color.copy(c.cloud); cloudsMat.emissive.copy(c.cloudGlow);
      eyeMat.color.copy(c.eyeC); fx.mesh.material.color.copy(c.fx); fallMat.color.copy(fallTint.copy(c.fx).lerp(HOTC, 0.12));
      mistC.copy(c.mist); ashC.copy(c.ash); dimLava = n.lava; glowMat.color.setScalar(n.shroom); sleepy = n.sleep; haloK = n.halo;
      flies.visible = n.sleep > 0.05; flyMat.opacity = n.sleep * 0.95;
    },
    onTime(name) { isNight = name === 'night'; nextStar = 1.5; showers = 0; audio.setBeds([isNight ? 'dn_night' : 'dn_day']); },
    busy: () => sched.busy(),
    tap,

    update(dt, t) {
      sched.update(dt); idle.update(dt);
      animate(dt, t);
      // at rest each batch refreshes every other frame, which halves the uploads
      if (sched.busy()) push(batches, 0, 1); else push(batches, frame & 1, 2);
      poseFlora(t, dt, false);
      stepIdle(t, dt); stepNight(t, dt);
      if (frame % 2) {
        ripple = Math.max(0, ripple - dt * 0.7); const big = 1 + Math.max(ripple, panic * 0.8) * 4;
        for (let i = 0; i < WP.count; i++) { const x = waterBase[i * 3], z = waterBase[i * 3 + 2]; WP.array[i * 3 + 1] = WATER_Y + (0.04 * Math.sin(x * 1.2 + t * 1.4) + 0.035 * Math.sin(z * 1.5 - t * 1.8 + x * 0.4)) * big; }
        WP.needsUpdate = true;
        stepFalls(t);
      } else stepLava(t);
      stepSmoke(dt);

      const fire = blast * 0.75 + tremble * 0.12; // the eruption lights the valley
      pc.copy(EMB).multiplyScalar(fire).add(mistC);
      groundMat.emissive.copy(pc); propMat.emissive.copy(pc).multiplyScalar(0.8); floraMat.emissive.copy(pc).multiplyScalar(0.7); instMat.emissive.copy(pc); tintMat.emissive.copy(pc);
      const hk = Math.max(haloK, blast * 0.9) * (0.92 + 0.08 * Math.sin(t * 2.3)); soft.visible = hk > 0.02; softMat.color.setScalar(hk);

      if (tremble > 0.001) { group.position.set((Math.random() - 0.5) * 0.16 * tremble, (Math.random() - 0.5) * 0.14 * tremble, (Math.random() - 0.5) * 0.16 * tremble); if (!sched.has('erupt')) tremble *= Math.exp(-4 * dt); if (tremble < 0.002) tremble = 0; } else if (group.position.x) group.position.set(0, 0, 0);
      cloudHop = Math.max(0, cloudHop - dt * 0.8);
      clouds.position.y = Math.abs(Math.sin(cloudHop * Math.PI * 2)) * 11 * cloudHop; clouds.rotation.y = Math.sin(t * 0.01) * 0.06;
      fx.step(dt); hot.step(dt);
      frame++;
    },

    // for tests
    debug: { items, sched, idle, rig, walkers, herd, rex, horns, stego, mother, babies, pack, flyers, fish, plants, crowns, caps: caps2, drags, state: () => ({ brood, sleepy, panic, blast, flow, packRun, hornRun }) },

    dispose() {
      sched.active.clear(); idle.active.clear();
      fx.mesh.dispose(); hot.mesh.dispose(); fx.dispose(); hot.dispose();
      for (const { m } of [...batches, ...leafy]) m.dispose();
      for (const m of [prints, zeds, meteors, smoke]) m.dispose();
      disposeObject(group);
      for (const p of proxies) p.geometry.dispose();
      softTex.dispose();
      for (const m of [groundMat, propMat, instMat, tintMat, floraMat, cloudsMat, smokeMat, waterMat, fallMat, lavaMat, glowMat, eyeMat, markMat, streakMat, bowMat, zMat, proxyMat, softMat, flyMat]) m.dispose();
    },
  };
  animate(0, 0); push(batches, 0, 1); poseFlora(0, 0, true);
  return api;
}
