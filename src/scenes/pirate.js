// Pirate Cove: a turquoise lagoon walled in by limestone cliffs, with one gap out to the open sea.
// Two rival ships, the round old Soggy Biscuit (square sails) and the sharp Grumpy Gherkin (ribbed
// fan sails), lob coconuts, custard pies and confetti at each other. Between them lives Auntie Squelch,
// a kraken in a knitted hat. Round about: a treasure island, the Leaky Ladle tavern (half a ship stood on
// its end), a smugglers' cave of glowing gems, a rowing boat followed by hopeful sharks, and Professor
// Pardon, a parrot in spectacles who repeats the last thing you tapped.
// Two set pieces: tap the kraken for her juggling act, or the tavern for a shanty the whole cove joins in.
//
// Built for a weak GPU without instancing, so nothing here is an InstancedMesh. People, tools, barrels and
// creatures are a skeleton of plain Object3Ds (`rig`, never rendered) carrying copies of a few small parts;
// all the copies live in ONE indexed mesh per material, whose vertices are moved on the CPU (see push).
// A node may carry a stretch, `userData.s`, which applies to its part only and not to its children.
// Arms and legs are single stretchy limbs aimed at whatever the hand or foot is meant to be touching.
// Sails, tentacles and water move their vertices on the CPU, so there are no custom shaders.
//
// Extra preset keys: `water` and `sheen`, `cloud` and `cloudGlow`, `fx` (tint on spray), `mist` (haze added
// so nothing goes black), `lamp` (lantern and window glow 0..1), `gem` (cave brightness), `ghost` (0..1),
// `path` (glitter on the water under the sun or moon), `pathC`.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, paint, jitter, mergeGeometries,
  makeScheduler, disposeObject, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#0f62c4', horizon: '#a9e0ee', el: 50, az: 58, sun: '#fff2d0', sunI: 2.5, disc: '#fff7d6',
    hemiSky: '#e0f4ff', hemiGround: '#6fa8a0', hemiI: 1.45, stars: 0, glow: 0.3,
    water: '#ffffff', sheen: '#04262c', cloud: '#ffffff', cloudGlow: '#4a5c68', fx: '#ffffff',
    mist: '#000000', lamp: 0.0, gem: 0.8, ghost: 0, path: 0, pathC: '#ffffff',
  },
  sunset: {
    top: '#43307e', horizon: '#ff9566', el: 26, discEl: 6.5, az: -80, sun: '#ffb27c', sunI: 2.5, disc: '#ffe39a',
    hemiSky: '#ffc4b4', hemiGround: '#8a6a8c', hemiI: 1.95, stars: 0.1, glow: 0.8,
    water: '#d3a8c8', sheen: '#241a38', cloud: '#f08a80', cloudGlow: '#7a3044', fx: '#ffd0a8',
    mist: '#12060e', lamp: 0.55, gem: 1.0, ghost: 0, path: 0.8, pathC: '#ffb060',
  },
  night: {
    top: '#050a30', horizon: '#285a86', el: 50, discEl: 10, az: -81, sun: '#a8c8ff', sunI: 1.3, disc: '#f2f7ff',
    hemiSky: '#7298ea', hemiGround: '#356a8c', hemiI: 2.2, stars: 1, glow: 0.22,
    water: '#6f94c8', sheen: '#041a30', cloud: '#2c4674', cloudGlow: '#0a1830', fx: '#a8c4ec',
    mist: '#0a1a34', lamp: 1, gem: 1.35, ghost: 1, path: 1, pathC: '#cfe2ff',
  },
};

const RAD = Math.PI / 180;
const GAP = -82 * RAD;                       // the way out to sea, seen between the two masts from home
// Ships face each other. `side` is the local x that the home camera sees.
const BERTH = [{ x: -9.7, z: -1.7, ry: 1.13, side: -1 }, { x: 9.7, z: -1.7, ry: -1.13, side: 1 }];
const ISLE = { x: -10.9, z: 10.6, rx: 5.0, rz: 3.7, h: 1.05, seed: 1 };
const PUB = { x: 20.3, z: -9.6, rx: 5.0, rz: 4.5, h: 1.3, seed: 2 };
const CAVE = { x: -20.6, z: -9.8, rx: 5.8, rz: 4.8, h: 0.35, seed: 3 };
const PERCH = { x: 11.0, z: 10.9, rx: 2.1, rz: 1.8, h: 0.85, seed: 4 };
const ISLES = [ISLE, PUB, CAVE, PERCH];
const DIG = { x: -8.3, z: 11.9 };
const KRAKEN = { x: 0, z: -10.8 };
const LAP = { cx: 2.5, cz: 7.9, rx: 5.0, rz: 2.7 }; // where the rowing boat goes round
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const turn = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const arc = (k) => Math.sin(clamp01(k) * Math.PI);
const swell = (x, z, t) => 0.085 * Math.sin(x * 0.42 + t * 1.15) + 0.07 * Math.sin(z * 0.5 - t * 0.95 + x * 0.17) + 0.035 * Math.sin((x - z) * 1.1 + t * 1.9);

export function create(ctx) {
  const { camera, controls, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(4127);
  const jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const UP = V(0, 1, 0), wp = V(), wq = V(), wr = V(), qa = new THREE.Quaternion(), m4 = new THREE.Matrix4();

  // ---------------------------------------------------------- materials (separate ones for plain, instanced and
  // instance-coloured meshes, so three never has to swap a material's program)
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const basic = (o = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, ...o });
  const landMat = lam({ side: THREE.FrontSide }), farMat = lam({ side: THREE.FrontSide }), propMat = lam({ shadowSide: THREE.BackSide }), litMat = lam({ shadowSide: THREE.BackSide }), sailMat = lam(), tintMat = lam(), waterMat = lam({ side: THREE.FrontSide }), cloudsMat = lam({ fog: false });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true }), darkMat = basic({ side: THREE.DoubleSide });
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false };
  const hazed = [landMat, farMat, propMat, sailMat, tintMat];

  // ---------------------------------------------------------- modelling helpers. Everything faces +z.
  const ico = (d) => (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.IcosahedronGeometry(1, d), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const bit = ico(0), ball = ico(1);           // 20 and 80 triangles
  const gem = (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.OctahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const slab = (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.BoxGeometry(sx, sy, sz), C(color)).translate(x, y, z);
  function rod(color, r0, r1, a, b, sides = 5, open = true) { // tapered stick from a (radius r0) to b (radius r1)
    const p = V(...a), q = V(...b).sub(p), len = q.length();
    return prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), C(color)).translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, q.normalize())).translate(...a);
  }
  const rope = (a, b, r = 0.035, c = '#6b4a30') => rod(c, r, r, a, b, 3);
  function raw(pos, colour) { // a mesh from loose triangles
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return colour ? paint(g, colour) : g;
  }
  const quad = (pos, a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  function lean(list) { // merge, and drop triangles without any area
    const g = Array.isArray(list) ? mergeGeometries(list) : list, p = g.attributes.position.array, keep = [];
    for (let i = 0; i < p.length; i += 9) {
      const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2], bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
      if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) > 1e-7) keep.push(i);
    }
    const out = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'color']) { const from = g.attributes[n].array, to = new Float32Array(keep.length * 9); keep.forEach((i, k) => { for (let q = 0; q < 9; q++) to[k * 9 + q] = from[i + q]; }); out.setAttribute(n, new THREE.BufferAttribute(to, 3)); }
    return out;
  }
  // Skin stretched over oval rings [z, y, halfWidth, halfHeight]; colour is a hex or fn(ring, upness -1..1)
  function loft(pts, sides, color, amt = 0.04) {
    const ring = pts.map(([z, y, w, h]) => Array.from({ length: sides }, (_, j) => { const a = ((j + 0.5) / sides) * TAU; return [Math.cos(a) * w, y + Math.sin(a) * h, z]; })), pos = [], cols = [];
    const tone = (i, u) => jit(typeof color === 'function' ? color(i, u) : color, amt);
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < sides; j++) { const k = (j + 1) % sides, c = tone(i, Math.sin(((j + 1) / sides) * TAU)); pos.push(...ring[i][j], ...ring[i][k], ...ring[i + 1][j], ...ring[i][k], ...ring[i + 1][k], ...ring[i + 1][j]); cols.push(c, c); }
    for (const i of [0, pts.length - 1]) for (let j = 0; j < sides; j++) { pos.push(0, pts[i][1], pts[i][0], ...ring[i][j], ...ring[i][(j + 1) % sides]); cols.push(tone(Math.min(i, pts.length - 2), 0)); }
    return raw(pos, (c, i) => cols[i]);
  }
  function rock(color, top, sx, sy, sz, x, y, z, ry = 0, flat = 0.75, detail = 1) { // rounded, flat-topped
    const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const a = p.getX(i), b = p.getY(i), c = p.getZ(i), k = 0.82 + 0.36 * vnoise(a * 2.1 + x + 40, c * 2.1 + b * 2 + z + 40); p.setXYZ(i, a * k, Math.min(b * 1.15, flat), c * k); }
    const o = prep(g).scale(sx, sy, sz).rotateY(ry).translate(x, y, z);
    o.computeVertexNormals();
    return paint(o, (c) => jit(c.y > y + sy * (flat - 0.14) ? top : color, 0.08));
  }
  const place = (list, x, y, z, ry = 0) => { for (const g of list) g.rotateY(ry).translate(x, y, z); return list; };
  const mk = (geo, mat = propMat, cast = true, receive = false) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; group.add(m); return m; };

  // ---------------------------------------------------------- the skeleton and its batches of parts
  const rig = new THREE.Object3D(), batches = [], links = [];
  const node = (parent = rig, x = 0, y = 0, z = 0) => { const o = new THREE.Object3D(); o.position.set(x, y, z); parent.add(o); return o; };
  // Share corners that have the same place and colour. Flat shading comes from the pixels, so no normals are needed.
  function weld(geo) {
    const P = geo.attributes.position, K = geo.attributes.color, seen = new Map(), pos = [], col = [], idx = [];
    for (let i = 0; i < P.count; i++) {
      const v = [P.getX(i), P.getY(i), P.getZ(i)], c = [K.getX(i), K.getY(i), K.getZ(i)], key = v.concat(c).map((q) => Math.round(q * 1e4)).join();
      if (!seen.has(key)) { seen.set(key, pos.length / 3); pos.push(...v); col.push(...c); }
      idx.push(seen.get(key));
    }
    geo.dispose();
    return { pos: new Float32Array(pos), col, idx, n: pos.length / 3 };
  }
  const batch = (geo, mat = tintMat) => { const b = { ...weld(geo), mat, nodes: [], skin: null }; batches.push(b); return b; };
  function put(b, parent, x, y, z, color = '#ffffff', s = null) { // hang a copy of a part on the skeleton
    const o = node(parent, x, y, z); o.userData.s = s; o.userData.b = b; o.userData.c = C(color); o.userData.last = new Float32Array(15); b.nodes.push(o); return o;
  }
  const tintOf = (o, c) => { const { b, at } = o.userData, a = b.skin.geometry.attributes.color.array; for (let v = 0; v < b.n * 3; v += 3) { a[at + v] = b.col[v] * c.r; a[at + v + 1] = b.col[v + 1] * c.g; a[at + v + 2] = b.col[v + 2] * c.b; } };
  const recolour = (o, c) => { tintOf(o, c); o.userData.b.skin.geometry.attributes.color.needsUpdate = true; };
  function buildSkins() { // once every copy has been hung up
    for (const mat of new Set(batches.map((b) => b.mat))) {
      const own = batches.filter((b) => b.mat === mat), total = own.reduce((n, b) => n + b.n * b.nodes.length, 0), idx = [], g = new THREE.BufferGeometry(); let at = 0;
      if (total > 65535) throw new Error('pirate: too many corners for 16-bit indices');
      for (const b of own) for (const o of b.nodes) { o.userData.at = at * 3; for (const i of b.idx) idx.push(at + i); at += b.n; }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(total * 3), 3)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
      const m = mk(g, mat, mat === tintMat, false); m.frustumCulled = false; skins.push(m);
      for (const b of own) { b.skin = m; for (const o of b.nodes) tintOf(o, o.userData.c); }
    }
  }
  const skins = [];
  function push() {
    for (const { skin, pos, n, nodes } of batches) {
      if (!skin.visible) continue;
      const out = skin.geometry.attributes.position.array; let moved = false;
      for (let i = 0; i < nodes.length; i++) {
        const u = nodes[i].userData, e = nodes[i].matrixWorld.elements, s = u.s, l = u.last; let same = true; // whatever hasn't moved is left alone
        for (let k = 0; k < 12; k++) { const v = s ? e[k] * s[k >> 2 === 3 ? 0 : k >> 2] : e[k]; if (Math.abs(v - l[k]) > 1e-5) { same = false; l[k] = v; } }
        for (let k = 12; k < 15; k++) if (Math.abs(e[k] - l[k]) > 1e-5) { same = false; l[k] = e[k]; }
        if (same) continue;
        moved = true; const a = l[0], b = l[1], c = l[2], d = l[4], f = l[5], g = l[6], h = l[8], q = l[9], r = l[10], tx = l[12], ty = l[13], tz = l[14];
        for (let v = 0, o = u.at; v < n * 3; v += 3, o += 3) { const x = pos[v], y = pos[v + 1], z = pos[v + 2]; out[o] = a * x + d * y + h * z + tx; out[o + 1] = b * x + f * y + q * z + ty; out[o + 2] = c * x + g * y + r * z + tz; }
      }
      if (moved) skin.geometry.attributes.position.needsUpdate = true;
    }
    for (const [m, n] of links) { m.matrix.copy(n.matrixWorld); m.matrixWorldNeedsUpdate = true; }
  }
  const link = (mesh, n) => { mesh.matrixAutoUpdate = false; links.push([mesh, n]); return mesh; };
  function aim(o, ax, ay, az, bx, by, bz) { // a stick or limb from a to b, in its parent's space
    o.position.set(ax, ay, az); wr.set(bx - ax, by - ay, bz - az); const len = wr.length() || 0.001;
    o.quaternion.setFromUnitVectors(UP, wr.multiplyScalar(1 / len)); o.userData.s[1] = len;
  }
  const hide = (o, on = true) => { o.scale.setScalar(on ? TINY : 1); };

  // ---------------------------------------------------------- the lie of the land
  const isleK = (o, a) => 1 + 0.09 * Math.sin(2 * a + o.seed) + 0.06 * Math.sin(3 * a + o.seed * 2.3) + 0.03 * Math.sin(7 * a + o.seed);
  const isleQ = (o, x, z) => { const nx = (x - o.x) / o.rx, nz = (z - o.z) / o.rz; return Math.hypot(nx, nz) / isleK(o, Math.atan2(nz, nx)); };
  const isleY = (o, x, z) => { const q = isleQ(o, x, z); return 0.16 + o.h * (1 - smoothstep(0.3, 1.0, q)) + (vnoise(x * 0.9 + 9, z * 0.9 + 4) - 0.5) * 0.3 * (1 - smoothstep(0.6, 0.95, q)) - 1.1 * smoothstep(0.93, 1.4, q); };
  const gapK = (a) => smoothstep(0.17, 0.4, Math.abs(turn(GAP, a)));
  const cliffR = (a) => 45.5 + 4.5 * vnoise(Math.cos(a) * 3 + 7, Math.sin(a) * 3 + 7) + 1.6 * Math.sin(a * 11);
  const cliffH = (a) => 12 + 15 * smoothstep(0.2, 0.85, vnoise(Math.cos(a) * 2.3 + 15, Math.sin(a) * 2.3 + 15)) + 3.5 * vnoise(a * 9 + 60, 3);
  function shore(x, z) { // roughly how far from the nearest land, in metres
    let d = 60; for (const o of ISLES) d = Math.min(d, (isleQ(o, x, z) - 1) * Math.min(o.rx, o.rz));
    const r = Math.hypot(x, z), a = Math.atan2(z, x); if (r > 25) d = Math.min(d, lerp(60, cliffR(a) - r, gapK(a)));
    return d;
  }

  const solids = [], land = [], far = [];
  for (const o of ISLES) {
    const n = o === PERCH ? 18 : 30, qs = o === PERCH ? [0, 0.5, 0.8, 1.02, 1.4] : [0, 0.25, 0.45, 0.62, 0.78, 0.9, 1.02, 1.2, 1.45], pos = [];
    const at = (i, j) => { const a = ((j + (i % 2) * 0.5) / n) * TAU, r = qs[i] * isleK(o, a), x = o.x + Math.cos(a) * r * o.rx, z = o.z + Math.sin(a) * r * o.rz; return [x, isleY(o, x, z), z]; };
    for (let i = 0; i < qs.length - 1; i++) for (let j = 0; j < n; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1);
      if (i % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else { if (i) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const inner = { 1: ['#74b845', '#8fcb52'], 2: ['#a3907c', '#8d7c70'], 3: ['#5f9a4c', '#84786e'], 4: ['#9a8c80', '#86a65a'] }[o.seed], beach = o === ISLE ? '#f6d98f' : '#d8c49a';
    land.push(raw(pos, (c) => {
      const q = isleQ(o, c.x, c.z), col = C(inner[0]).lerp(C(inner[1]), smoothstep(0.35, 0.65, vnoise(c.x * 0.8 + 3, c.z * 0.8)));
      col.lerp(C(beach), smoothstep(o === ISLE ? 0.5 : 0.74, o === ISLE ? 0.68 : 0.9, q + (vnoise(c.x, c.z) - 0.5) * 0.16));
      if (o === ISLE) col.lerp(C('#e8c274'), 0.9 * (1 - smoothstep(1.1, 2.2, Math.hypot(c.x - DIG.x, c.z - DIG.z))));
      return jit(col.lerp(C('#a98a5c'), smoothstep(1.0, 1.1, q) * 0.6), 0.04);
    }));
  }

  // Cliffs: crags in bands of grey and violet limestone, jungle on top, a gap out to sea
  {
    const N = 114, ROWS = [[-1.6, -2], [0, 0.04], [0.7, 0.22], [1.0, 0.42], [2.1, 0.62], [2.5, 0.82], [4.2, 1.0], [10, 1.08], [24, 1.24], [46, 1.0], [80, -0.1]], pos = [], tag = [];
    const at = (i, j) => {
      const a = (((j % N) + (i % 2) * 0.5) / N) * TAU, h = cliffH(a), g = gapK(a), crag = i > 0 && i < 7 ? (vnoise(a * 26 + 30, i * 0.6) - 0.5) * 3.6 : 0;
      const r = cliffR(a) + ROWS[i][0] + crag + (1 - g) * 14, y = i === 0 ? -2 : h * ROWS[i][1] + (i > 6 ? (vnoise(a * 14, i * 3) - 0.4) * 6 : 0);
      return [Math.cos(a) * r, lerp(-2, y, g), Math.sin(a) * r];
    };
    const face = (a, b, c, i) => { pos.push(...a, ...b, ...c); tag.push(i); };
    for (let i = 0; i < ROWS.length - 1; i++) for (let j = 0; j < N; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1);
      if (i % 2) { face(a, b, d, i); face(a, d, c, i); } else { face(a, b, c, i); face(b, d, c, i); }
    }
    const bands = ['#8c8698', '#a59ca6', '#767088', '#b9aeb0', '#827a90'], moss = C('#5f9a58');
    far.push(raw(pos, (c, i) => {
      const k = tag[i], n = vnoise(c.x * 0.22 + 70, c.z * 0.22 + 70);
      if (k > 5) return jit(C(n > 0.55 ? '#4f9a4a' : '#3f8748').lerp(C('#8ab868'), 0.35 * n), 0.07);
      const col = C(bands[Math.floor((c.y + n * 4 + 40) / 2.3) % 5]);
      if (c.y < 1.6) col.lerp(C('#4c5a66'), 0.75);
      return jit(col.lerp(moss, smoothstep(0.5, 0.75, vnoise(c.x * 0.5 + 10, c.z * 0.5 + c.y * 0.12)) * smoothstep(3, 12, c.y) * 0.8), 0.06);
    }));
    for (let i = 0; i < 60; i++) { // creepers over the edge, and trees along the top
      const a = (i / 60) * TAU + rand() * 0.06, h = cliffH(a), r = cliffR(a) + 1.9, w = 0.035; if (gapK(a) < 0.8) continue;
      const len = 3 + rand() * 6, p = (b, rr, y) => [Math.cos(b) * rr, y, Math.sin(b) * rr];
      if (i % 2) far.push(raw([...p(a - w * 0.6, r - 0.7, h * 0.92), ...p(a + w * 0.6, r - 0.7, h * 0.92), ...p(a + 0.008, r - 2.6, h * 0.92 - len)], () => jit('#4f9a4a', 0.12)));
      const rr = cliffR(a) + 6 + rand() * 12, x = Math.cos(a) * rr, z = Math.sin(a) * rr, y = h * 1.02, s = 1.1 + rand() * 0.9;
      far.push(rod('#6b5240', 0.25 * s, 0.15 * s, [x, y - 0.5, z], [x + s * 0.4, y + 3 * s, z], 4));
      if (i % 3) for (const [q, dy, rd] of [[0, 3, 1.9], [0.5, 4, 1.4]]) far.push(prep(new THREE.ConeGeometry(rd * s, 1.6 * s, 6, 1, true), jit(i % 2 ? '#2f7f4c' : '#3f9250', 0.1)).translate(x + q * 0.4 + 0.3, y + dy * s, z));
      else far.push(bit(i % 2 ? '#4d9c46' : '#6ab04c', 1.9 * s, 1.3 * s, 1.9 * s, x + 0.3, y + 3.4 * s, z));
    }
    const stack = (x, z, r, h) => { // a sea stack with a tuft
      const n = 8, YS = [-1.5, h * 0.12, h * 0.4, h * 0.7, h], RS = [1.1, 0.8, 1.0, 0.92, 0.7], p = [], q = (i, j) => { const a = ((j % n) / n) * TAU, k = r * RS[i] * (0.8 + 0.4 * vnoise(Math.cos(a) * 1.7 + x, Math.sin(a) * 1.7 + i + z)); return [x + Math.cos(a) * k, YS[i], z + Math.sin(a) * k]; };
      for (let i = 0; i < 4; i++) for (let j = 0; j < n; j++) { const a = q(i, j), b = q(i, j + 1), c = q(i + 1, j), d = q(i + 1, j + 1); p.push(...a, ...c, ...b, ...b, ...c, ...d); }
      far.push(raw(p, (c) => jit(c.y < 1.4 ? '#566272' : bands[Math.floor((c.y + 9) / 2) % 5], 0.06)), bit('#4d9c46', r * 0.95, r * 0.5, r * 0.95, x, h, z), bit('#6ab04c', r * 0.6, r * 0.5, r * 0.6, x + r * 0.3, h + r * 0.35, z));
    };
    for (const [deg, d, r, h] of [[-104, 47, 2.6, 13], [-61, 46, 3.0, 11], [-55, 42.5, 1.7, 7], [-128, 43, 2.0, 8.5], [-18, 43, 2.4, 10], [28, 44, 2.2, 9], [75, 44, 2.8, 12], [118, 43, 2.0, 8], [168, 43, 2.6, 11]]) stack(Math.cos(deg * RAD) * d, Math.sin(deg * RAD) * d, r, h);
    { // a natural arch out in the gap, for the sun and moon to look through
      const M = 13, S = 6, p = [], cx = Math.cos(GAP) * 74, cz = Math.sin(GAP) * 74, ring = (i, j) => { const u = (i / M) * Math.PI, a = ((j % S) / S) * TAU, k = 2.6 * (0.75 + 0.5 * vnoise(i * 1.3, (j % S) * 1.7)) * (1 + 0.8 * Math.abs(Math.cos(u)) ** 3), rx = 11 + Math.cos(a) * k, ry = 13 + Math.cos(a) * k; return [cx + Math.cos(u) * rx + 1.6, Math.sin(u) * ry - 1.5, cz + Math.sin(a) * k]; };
      for (let i = 0; i < M; i++) for (let j = 0; j < S; j++) { const a = ring(i, j), b = ring(i, j + 1), c = ring(i + 1, j), d = ring(i + 1, j + 1); p.push(...a, ...b, ...c, ...b, ...d, ...c); }
      far.push(raw(p, (c) => jit(c.y > 11.5 ? '#5f9a58' : c.y < 1.4 ? '#566272' : bands[Math.floor((c.y + 9) / 2) % 5], 0.06)));
    }
    for (const [deg, d, r, h] of [[-97, 300, 46, 22], [-84, 380, 60, 16], [-69, 320, 40, 26]]) far.push(prep(new THREE.ConeGeometry(r, h, 7, 1, true), jit('#6f8fae', 0.05)).translate(Math.cos(deg * RAD) * d, h / 2 - 3, Math.sin(deg * RAD) * d));
  }

  // The water: a grid, fine in the cove and coarse out to the horizon, pale over the shallows
  const water = (() => {
    const line = []; for (let i = -13; i <= 13; i++) line.push(i * 2.3);
    for (const x of [34, 40, 47, 58, 85, 160, 440]) { line.push(x); line.unshift(-x); }
    const n = line.length, gx = new Float32Array(n * n), gz = gx.slice(), gy = gx.slice(), amp = gx.slice();
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, inside = Math.abs(line[i]) < 29 && Math.abs(line[j]) < 29;
      gx[k] = line[i] + (inside ? (rand() - 0.5) * 0.9 : 0); gz[k] = line[j] + (inside ? (rand() - 0.5) * 0.9 : 0); amp[k] = 1 - smoothstep(40, 75, Math.max(Math.abs(line[i]), Math.abs(line[j])));
    }
    const map = [], pos = [];
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; if ((i + j) % 2) map.push(a, c, b, b, c, d); else map.push(a, c, d, a, d, b); }
    for (const k of map) pos.push(gx[k], 0, gz[k]);
    const pale = C('#b8fbe8'), shallow = C('#4fe3cd'), mid = C('#1fbcc0'), deep = C('#0d8fae'), sea = C('#0b6f9c');
    const g = raw(pos, (c) => {
      const d = shore(c.x, c.z) + (vnoise(c.x * 0.3 + 5, c.z * 0.3 + 5) - 0.5) * 3, col = pale.clone().lerp(shallow, smoothstep(0, 1.6, d)).lerp(mid, smoothstep(1.4, 4.5, d)).lerp(deep, smoothstep(4.5, 11, d));
      return jit(col.lerp(sea, smoothstep(40, 90, Math.hypot(c.x, c.z))), 0.045);
    });
    const m = mk(g, waterMat, false, true), P = g.attributes.position;
    g.boundingSphere = new THREE.Sphere(V(), 640);
    return { m, step(t, rough) {
      for (let k = 0; k < gy.length; k++) if (amp[k] > 0) gy[k] = swell(gx[k], gz[k], t) * amp[k] * (1 + rough * 1.6);
      const arr = P.array; for (let i = 0; i < map.length; i++) arr[i * 3 + 1] = gy[map[i]];
      P.needsUpdate = true;
    } };
  })();

  // ---------------------------------------------------------- part shapes
  const B = {
    body: batch(lean([
      ...[[0.44, 0.25, 0.60, 0.35, '#4a4a55'], [0.60, 0.35, 0.78, 0.38, '#ffffff'], [0.78, 0.38, 0.93, 0.35, '#6e6e7c'], [0.93, 0.35, 1.08, 0.29, '#ffffff'], [1.08, 0.29, 1.24, 0.13, '#8a8a96']].map(([y0, r0, y1, r1, c]) => rod(c, r0, r1, [0, y0, 0], [0, y1, 0], 7)),
      slab('#ffe28a', 0.16, 0.12, 0.06, 0, 0.6, 0.33)]).translate(0, -0.5, 0)),
    head: batch(lean([ball('#ffffff', 0.35, 0.33, 0.34, 0, 0.3, 0), gem('#ff9c86', 0.1, 0.1, 0.16, 0, 0.28, 0.38), bit('#f0c0a8', 0.07, 0.1, 0.07, -0.35, 0.3, 0), bit('#f0c0a8', 0.07, 0.1, 0.07, 0.35, 0.3),
      ...[-1, 1].flatMap((s) => [gem('#1a1420', 0.055, 0.085, 0.05, s * 0.14, 0.38, 0.31)]), gem('#9c4a44', 0.12, 0.03, 0.03, 0, 0.14, 0.32)])),
    limb: batch(lean([rod('#ffffff', 0.115, 0.085, [0, 0, 0], [0, 0.9, 0], 5), bit('#ffe6d8', 0.125, 0.22, 0.15, 0, 0.9, 0.03)])),
    scarf: batch(lean([rod('#ffffff', 0.38, 0.33, [0, 0.36, 0], [0, 0.5, 0], 8), rod('#dcdce4', 0.33, 0.02, [0, 0.5, 0], [0, 0.68, 0], 8), gem('#ffffff', 0.08, 0.16, 0.07, 0.12, 0.3, -0.4), gem('#e8e8ee', 0.07, 0.13, 0.06, -0.08, 0.3, -0.42)])),
    hat: batch((() => { // a captain's hat: a great curled brim with a plume
      const n = 12, pos = [], P = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r];
      for (let j = 0; j < n; j++) { const a = (j / n) * TAU, b = ((j + 1) / n) * TAU, up = (q) => 0.5 + 0.34 * Math.abs(Math.sin(q)) ** 1.5, r = (q) => 0.62 + 0.16 * Math.abs(Math.cos(q)); quad(pos, P(a, 0.34, 0.44), P(b, 0.34, 0.44), P(b, r(b), up(b)), P(a, r(a), up(a))); quad(pos, P(a, 0.34, 0.44), P(b, 0.34, 0.44), P(b, 0.24, 0.8), P(a, 0.24, 0.8)); pos.push(...P(a, 0.24, 0.8), ...P(b, 0.24, 0.8), 0, 0.84, 0); }
      const g = raw(pos, (c) => C(Math.hypot(c.x, c.z) > 0.52 ? '#ffffff' : '#c8c8d2'));
      return lean([g, gem('#ffe9a0', 0.13, 0.13, 0.05, 0, 0.66, 0.6), gem('#fff4d8', 0.09, 0.3, 0.12, 0.42, 1.0, 0.1), gem('#fff4d8', 0.08, 0.24, 0.1, 0.52, 1.2, -0.06)]);
    })()),
    beard: batch(lean([rod('#ffffff', 0.05, 0.3, [0, -0.22, 0.26], [0, 0.17, 0.1], 6), gem('#ffffff', 0.17, 0.06, 0.06, -0.12, 0.19, 0.35), gem('#ffffff', 0.17, 0.06, 0.06, 0.12, 0.19, 0.35)])),
    stick: batch(rod('#ffffff', 1, 1, [0, 0, 0], [0, 1, 0], 5)),
    ball: batch(bit('#ffffff', 1, 1, 1)),
    slab: batch(slab('#ffffff', 1, 1, 1)),
    barrel: batch(lean([[-0.55, 0.33, -0.33, 0.42, '#b87a42'], [-0.33, 0.42, -0.22, 0.45, '#55525e'], [-0.22, 0.45, 0.22, 0.45, '#c98a4c'], [0.22, 0.45, 0.33, 0.42, '#55525e'], [0.33, 0.42, 0.55, 0.33, '#b87a42']].map(([y0, r0, y1, r1, c]) => rod(c, r0, r1, [0, y0, 0], [0, y1, 0], 8)).concat([rod('#8a5a32', 0.33, 0.01, [0, 0.5, 0], [0, 0.501, 0], 8)]))),
    pie: batch(lean([rod('#d89a4e', 0.26, 0.4, [0, -0.12, 0], [0, 0.08, 0], 8), rod('#fff0b8', 0.38, 0.2, [0, 0.08, 0], [0, 0.22, 0], 8), rod('#fff8dc', 0.2, 0.01, [0, 0.22, 0], [0, 0.34, 0], 6), rod('#c4853e', 0.01, 0.26, [0, -0.121, 0], [0, -0.12, 0], 8), gem('#ff4a5a', 0.09, 0.09, 0.09, 0, 0.38, 0)])),
    mortar: batch(lean([rod('#5a5668', 0.46, 0.36, [0, 0, 0], [0, 0.5, 0], 9), rod('#6a667a', 0.36, 0.4, [0, 0.5, 0], [0, 0.95, 0], 9), rod('#e8b84a', 0.47, 0.47, [0, 0.95, 0], [0, 1.12, 0], 9), rod('#1c1824', 0.36, 0.01, [0, 1.0, 0], [0, 0.95, 0], 9), rod('#8a869a', 0.47, 0.47, [0, 0.42, 0], [0, 0.52, 0], 9), bit('#5a5668', 0.42, 0.3, 0.42, 0, 0, 0)])),
    wheel: batch(lean([(() => { const g = prep(new THREE.TorusGeometry(0.5, 0.06, 4, 10), C('#9a6236')); return g; })(), ...[0, 1, 2, 3].map((i) => { const a = (i / 4) * Math.PI, c = Math.cos(a) * 0.68, s = Math.sin(a) * 0.68; return rod('#c98a4c', 0.045, 0.045, [-c, -s, 0], [c, s, 0], 4); }), gem('#ffd85a', 0.13, 0.13, 0.1)])),
    crown: batch((() => { // palm fronds
      const g = []; for (let i = 0; i < 9; i++) {
        const a = (i / 9) * TAU + (i % 2) * 0.12, L = 2.5 + (i % 3) * 0.3, p = [], at = (u, w) => { const r = u * L, y = 0.75 * Math.sin(u * 2.0) - u * u * 1.25, x = w * (0.42 * Math.sin(Math.min(1, u * 1.25 + 0.12) * Math.PI)); return [Math.cos(a) * r - Math.sin(a) * x, y - Math.abs(w) * 0.16, Math.sin(a) * r + Math.cos(a) * x]; };
        for (let k = 0; k < 3; k++) for (const w of [-1, 1]) quad(p, at(k / 3, 0), at(k / 3, w), at((k + 1) / 3, w), at((k + 1) / 3, 0));
        const c = jit(i % 2 ? '#4fa83c' : '#6cc04a', 0.08); g.push(raw(p, (q, n) => (n % 4 < 2 ? c : c.clone().multiplyScalar(0.86))));
      }
      return lean([...g, bit('#7a4d2c', 0.22, 0.22, 0.22, 0.24, -0.15, 0.1), bit('#7a4d2c', 0.22, 0.22, 0.22, -0.2, -0.17, 0.16), bit('#6b4226', 0.2, 0.2, 0.2, 0, -0.17, -0.24)]);
    })()),
    shark: batch(lean([loft([[-1.5, 0.1, 0.05, 0.12], [-0.9, 0.04, 0.2, 0.24], [-0.1, 0, 0.4, 0.44], [0.6, 0, 0.42, 0.42], [1.15, 0.03, 0.27, 0.26], [1.5, 0.08, 0.09, 0.09]], 8, (i, u) => (u < -0.3 ? '#eef4f6' : '#6f93ae')),
      raw([0, 0.36, 0.45, 0.05, 1.0, -0.32, 0, 0.36, -0.42, 0, 0.36, 0.45, -0.05, 1.0, -0.32, 0, 0.36, -0.42, 0, 0.1, -1.3, 0, 0.85, -1.95, 0, 0.02, -1.6, 0, 0.1, -1.3, 0, -0.45, -1.8, 0, 0.02, -1.6, 0.3, -0.1, 0.5, 1.0, -0.4, 0.05, 0.3, -0.12, 0.05, -0.3, -0.1, 0.5, -1.0, -0.4, 0.05, -0.3, -0.12, 0.05], () => C('#5d809c')),
      ...[-1, 1].flatMap((s) => [bit('#ffffff', 0.12, 0.13, 0.1, s * 0.27, 0.24, 0.92), gem('#141420', 0.06, 0.07, 0.07, s * 0.33, 0.25, 0.99)]), slab('#ffffff', 0.4, 0.07, 0.1, 0, -0.1, 1.28), slab('#c25a68', 0.44, 0.03, 0.1, 0, -0.16, 1.25)])),
    gull: batch(lean([loft([[-0.55, 0.05, 0.03, 0.03], [-0.2, 0, 0.13, 0.12], [0.15, 0.02, 0.14, 0.13], [0.36, 0.1, 0.09, 0.1], [0.5, 0.12, 0.05, 0.05]], 6, '#ffffff'), gem('#ffb02e', 0.04, 0.04, 0.14, 0, 0.1, 0.56), gem('#1a1a22', 0.03, 0.03, 0.03, 0.08, 0.15, 0.42), gem('#1a1a22', 0.03, 0.03, 0.03, -0.08, 0.15, 0.42)])),
    wing: batch(raw([0, 0, 0.22, 0.75, 0.1, 0.16, 0, 0, -0.24, 0.75, 0.1, 0.16, 0.7, 0.08, -0.2, 0, 0, -0.24, 0.75, 0.1, 0.16, 1.5, 0, -0.22, 0.7, 0.08, -0.2], (c) => C(c.x > 0.9 ? '#8d95a4' : '#ffffff'))),
    crab: batch(lean([ball('#ff6a4a', 0.42, 0.24, 0.3, 0, 0.3, 0), ...[-1, 1].flatMap((s) => [rod('#ff8a5a', 0.03, 0.03, [s * 0.14, 0.4, 0.18], [s * 0.16, 0.66, 0.22], 4), bit('#ffffff', 0.08, 0.08, 0.08, s * 0.16, 0.7, 0.22), gem('#1a1420', 0.045, 0.05, 0.045, s * 0.16, 0.71, 0.29), bit('#ff5436', 0.2, 0.14, 0.17, s * 0.58, 0.42, 0.28), ...[-1, 0, 1].map((k) => rod('#e8502f', 0.045, 0.02, [s * 0.3, 0.26, k * 0.16], [s * 0.72, 0.02, k * 0.24], 4))])])),
    splat: batch(raw((() => { const p = []; for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU, b = ((i + 1) / 9) * TAU, r = (q) => 0.62 + 0.38 * ((q * 7) % 2), ra = r(i), rb = r((i + 1) % 9); p.push(0, 0, 0.12, Math.cos(a) * ra, Math.sin(a) * ra, 0, Math.cos(b) * rb, Math.sin(b) * rb, 0); } return p; })(), () => C('#ffffff'))),
    glow: batch(gem('#ffffff', 1, 1, 1), glowMat),
    ghost: null,
  };

  // ---------------------------------------------------------- people
  const SKIN = ['#f2b890', '#c58757', '#8f5a3a', '#e9a47c', '#6a4430'];
  function man(parent, x, y, z, o = {}) {
    const root = node(parent, x, y, z), torso = node(root, 0, 0.5, 0), head = node(torso, 0, 0.72, 0), skin = SKIN[o.skin || 0];
    root.rotation.y = o.ry || 0;
    const m = { root, torso, head, x, y, z, arm: [], leg: [], cheer: 0, seed: rand() * 9 };
    put(B.body, torso, 0, 0, 0, o.shirt || '#ffffff'); put(B.head, head, 0, 0, 0, skin);
    if (o.hat) m.hat = put(B.hat, head, 0, 0, 0, o.hat); else if (o.scarf) m.hat = put(B.scarf, head, 0, 0, 0, o.scarf);
    if (o.beard) m.beard = put(B.beard, head, 0, 0, 0, o.beard);
    if (o.bun) put(B.ball, head, 0, 0.42, -0.36, o.bun, [0.24, 0.22, 0.22]);
    for (const s of [-1, 1]) { m.arm.push(put(B.limb, torso, 0, 0, 0, skin, [0.85, 0.5, 0.85])); m.leg.push(put(B.limb, root, 0, 0, 0, o.legs || '#4a5a8a', [1.1, 0.5, 1.1])); }
    stand(m); return m;
  }
  function hand(m, i, x, y, z) { // reach for a point given in the man's own space
    wp.set(x, y, z).sub(m.torso.position).applyQuaternion(qa.copy(m.torso.quaternion).invert());
    aim(m.arm[i], i ? 0.32 : -0.32, 0.56, 0, wp.x, wp.y, wp.z);
  }
  const foot = (m, i, x, y, z) => aim(m.leg[i], i ? 0.16 : -0.16, m.torso.position.y + 0.04, m.torso.position.z, x, y, z);
  function stand(m) { hand(m, 0, -0.46, 0.55, 0.06); hand(m, 1, 0.46, 0.55, 0.06); foot(m, 0, -0.17, 0.04, 0); foot(m, 1, 0.17, 0.04, 0); }
  const walk = (m, ph, amt = 0.26) => { for (const i of [0, 1]) { const a = ph + i * Math.PI; foot(m, i, i ? 0.16 : -0.16, 0.04 + Math.max(0, Math.cos(a)) * 0.16, Math.sin(a) * amt); } };
  function wave(m, t, both) { // arms in the air
    const a = Math.sin(t * 9 + m.seed) * 0.18;
    hand(m, 1, 0.52 + a, 1.75, 0.12); if (both) hand(m, 0, -0.52 + a, 1.75, 0.12);
  }

  // ---------------------------------------------------------- the ships
  // Rows up the side, from the keel; [share of the half width, height] and the last row is the rail.
  const SKIRT = [[0, -1.3], [0.6, -0.95], [0.9, -0.1], [1, 0.62], [0.98, 1.5]];
  const DECKS = { main: 1.7, poop: 3.0, fore: 2.25 };
  const SHAPE = [ // z, half width, rail height
    [-6.0, 1.75, 4.0], [-4.2, 2.15, 3.75], [-2.4, 2.35, 3.6], [-2.38, 2.35, 2.45], [0, 2.4, 2.35], [2.2, 2.15, 2.45], [3.4, 1.75, 2.65], [4.8, 1.1, 3.05], [5.8, 0.45, 3.45], [6.3, 0.05, 3.7]];
  const widthAt = (z) => { for (let i = 1; i < SHAPE.length; i++) if (z <= SHAPE[i][0]) { const [z0, w0] = SHAPE[i - 1], [z1, w1] = SHAPE[i]; return lerp(w0, w1, (z - z0) / (z1 - z0 || 1)); } return 0; };
  function buildHull(c) {
    const out = [], pos = [], cols = [], at = (i, k, s) => { const [z, w, top] = SHAPE[i], [f, y] = k < 5 ? SKIRT[k] : [0.94, top], pull = i === 0 ? 0.4 * (1 - k / 5) : 0; return [s * w * f, k === 0 && i > 6 ? lerp(-1.3, 0.6, (i - 6) / 3) : y, z + pull - (i > 7 && k < 3 ? 0.5 : 0)]; };
    for (const s of [-1, 1]) for (let i = 0; i < SHAPE.length - 1; i++) for (let k = 0; k < 5; k++) {
      if (s < 0) quad(pos, at(i, k, s), at(i + 1, k, s), at(i + 1, k + 1, s), at(i, k + 1, s)); else quad(pos, at(i, k, s), at(i, k + 1, s), at(i + 1, k + 1, s), at(i + 1, k, s)); const col = jit(c.rows[k], 0.06); cols.push(col, col);
    }
    for (let k = 0; k < 5; k++) { quad(pos, at(0, k, -1), at(0, k, 1), at(0, k + 1, 1), at(0, k + 1, -1)); const col = jit(c.rows[k], 0.05); cols.push(col, col); }
    out.push(raw(pos, (q, i) => cols[i]));
    const floor = (y, zs, color) => { for (let i = 0; i < zs.length - 1; i++) { const a = zs[i], b = zs[i + 1], n = 3; for (let k = 0; k < n; k++) { const p = [], u0 = (k / n) * 2 - 1, u1 = ((k + 1) / n) * 2 - 1, wa = widthAt(a) * 0.95, wb = widthAt(b) * 0.95; quad(p, [u0 * wa, y, a], [u0 * wb, y, b], [u1 * wb, y, b], [u1 * wa, y, a]); const q = jit(color, 0.05); out.push(raw(p, () => q)); } } };
    floor(DECKS.main, [-2.38, 0, 2.2, 3.4], c.deck); floor(DECKS.poop, [-5.95, -4.2, -2.4], c.deck); floor(DECKS.fore, [3.4, 4.8, 5.8], c.deck);
    out.push(slab(c.rows[4], 4.4, 1.3, 0.12, 0, 2.36, -2.36), slab(c.rows[2], 3.3, 0.6, 0.12, 0, 1.98, 3.4), slab('#5a3a28', 0.8, 1.05, 0.1, 0.9, 2.2, -2.28));
    for (const s of [-1, 1]) {
      for (let i = 0; i < SHAPE.length - 1; i++) if (i !== 2) out.push(rod(c.trim, 0.11, 0.11, at(i, 5, s), at(i + 1, 5, s), 4));
      out.push(rod(c.trim, 0.12, 0.12, at(2, 5, s), at(3, 5, s), 4));
      for (const z of [-4.6, -3.2, -1.2, 0.2, 1.6]) { const w = widthAt(z); out.push(slab('#241c26', 0.12, 0.5, 0.56, s * w * 0.985, 1.05, z), slab(c.trim, 0.1, 0.12, 0.7, s * (w + 0.06), 1.4, z), rod('#4a4656', 0.16, 0.19, [s * w * 0.8, 1.02, z], [s * (w + 0.42), 1.06, z], 6), rod('#17131c', 0.19, 0.01, [s * (w + 0.42), 1.06, z], [s * (w + 0.4), 1.06, z], 6)); }
      const zs = [-5.3, -3.0]; out.push(rod(c.trim, 0.07, 0.07, [s * (widthAt(zs[0]) + 0.02), 2.5, zs[0]], [s * (widthAt(zs[1]) + 0.02), 2.4, zs[1]], 4));
    }
    return out;
  }
  const shrouds = (out, z, top, side) => { for (const s of side) { const w = widthAt(z) - 0.02, f = z > 2.5 ? 2.7 : 2.45, a = [-0.75, 0, 0.75].map((d) => [s * w, f, z + d]), h = top; for (const p of a) out.push(rope(p, [s * 0.15, h, z], 0.035)); for (let k = 1; k < 6; k++) { const u = k / 6.5, m = (p) => [lerp(p[0], s * 0.15, u), lerp(p[1], h, u), lerp(p[2], z, u)]; out.push(rope(m(a[0]), m(a[2]), 0.028)); } } };

  // Sails: patches of cloth in (u, v), each with a billow and a flutter. One moving mesh a ship.
  function clothMaker() {
    const base = [], nrm = [], bulge = [], flap = [], ph = [], cols = [];
    function tri(p, q, r, colour) { for (const [P, N, b, f, h] of [p, q, r]) { base.push(...P); nrm.push(...N); bulge.push(b); flap.push(f); ph.push(h); } cols.push(colour); }
    // at(u, v) -> [point, normal, billow, flutter, phase]
    function patch(nu, nv, at, colour) { for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = at(i / nu, j / nv), b = at((i + 1) / nu, j / nv), c = at((i + 1) / nu, (j + 1) / nv), d = at(i / nu, (j + 1) / nv), col = colour((i + 0.5) / nu, (j + 0.5) / nv); tri(a, b, c, col); tri(a, c, d, col); } }
    function decal(skins, poly, colour, off = 0.07) { // a flat shape in (u, v), painted on both faces of the sail
      const mid = poly.reduce((s, p) => [s[0] + p[0] / poly.length, s[1] + p[1] / poly.length], [0, 0]);
      for (const d of [off, -off]) for (let i = 0; i < poly.length; i++) { const lift = (p) => { const [P, N, b, f, h] = (Array.isArray(skins) ? skins[d > 0 ? 0 : 1] : skins)(p[0], p[1]); return [[P[0] + N[0] * d, P[1] + N[1] * d, P[2] + N[2] * d], N, b, f, h]; }; tri(lift(mid), lift(poly[i]), lift(poly[(i + 1) % poly.length]), C(colour)); }
    }
    function done(n) {
      const g = raw(base.slice(), (c, i) => jit(cols[i], 0.025)), m = link(mk(g, sailMat, true, false), n), P = g.attributes.position;
      m.frustumCulled = false;
      return { m, step(t, puff, luff) { const a = P.array; for (let i = 0; i < bulge.length; i++) { const d = bulge[i] * puff * (1 + 0.1 * Math.sin(t * 1.6 + ph[i])) + flap[i] * Math.sin(t * 5.5 - ph[i] * 4) + bulge[i] * luff * Math.sin(t * 17 + ph[i] * 9); a[i * 3] = base[i * 3] + nrm[i * 3] * d; a[i * 3 + 1] = base[i * 3 + 1] + nrm[i * 3 + 1] * d; a[i * 3 + 2] = base[i * 3 + 2] + nrm[i * 3 + 2] * d; } P.needsUpdate = true; } };
    }
    return { patch, decal, done };
  }
  const disc = (cu, cv, ru, rv, n = 14, bite) => Array.from({ length: n }, (_, i) => { const a = (i / n) * TAU, k = bite && i < 3 ? 0.62 : 1; return [cu + Math.cos(a) * ru * k, cv + Math.sin(a) * rv * k]; });
  function flagAt(x, y, z, len, h) { return (u, v) => [[x, y + v * h - u * 0.15, z - u * len], [1, 0, 0], 0, u * 0.32, u * 2]; }

  const ships = BERTH.map((b, i) => ({ i, ...b, node: node(rig, b.x, 0, b.z), kick: 0, puff: 1, luff: 0, lift: 0, spin: 0, giggle: 0, cheer: 0, crew: [], mortars: [], splats: [] }));

  { // ---- 0: the Soggy Biscuit. Round, honey-brown and red, square sails with a bitten biscuit on them.
    const S = ships[0], cols = { rows: ['#3c3038', '#4e8a7c', '#b8733c', '#d9432f', '#c4824a'], deck: '#dcb07a', trim: '#ffd46a' }, out = buildHull(cols);
    const mast = (z, h, r) => out.push(rod('#8a5a34', r, r * 0.6, [0, 1.5, z], [0, h, z], 6)), br = -0.62, cb = Math.cos(br), sb = Math.sin(br);
    mast(-0.7, 12.3, 0.24); mast(3.3, 9.3, 0.19); mast(-5.0, 7.2, 0.14);
    out.push(rod('#8a5a34', 0.17, 0.07, [0, 3.2, 5.4], [0, 4.6, 7.9], 5)); // bowsprit
    const yard = (z, y, L) => out.push(rod('#6e4628', 0.09, 0.09, [-L * cb, y, z + 0.28 + L * sb], [L * cb, y, z + 0.28 - L * sb], 5));
    yard(-0.7, 8.55, 3.0); yard(-0.7, 5.25, 3.7); yard(-0.7, 10.15, 2.1); yard(3.3, 7.05, 2.4); yard(3.3, 4.55, 2.6); yard(3.3, 8.5, 1.7);
    shrouds(out, -0.9, 8.3, [-1, 1]); shrouds(out, 3.2, 6.8, [-1, 1]);
    out.push(rope([0, 9.2, 3.3], [0, 4.55, 7.8]), rope([0, 11.9, -0.7], [0, 9.0, 3.3]), rope([0, 11.6, -0.7], [0, 7.0, -5.0]), rope([0, 7.1, -5.0], [0, 4.1, -6.1]));
    const nest = (y, z, c) => out.push(rod(c, 0.5, 0.78, [0, y, z], [0, y + 0.62, z], 9), rod('#6e4628', 0.5, 0.01, [0, y + 0.02, z], [0, y, z], 9), rod(cols.trim, 0.8, 0.8, [0, y + 0.56, z], [0, y + 0.66, z], 9));
    nest(10.35, -0.7, '#b8733c');
    // figurehead: a dunked biscuit with a worried face
    out.push(prep(new THREE.CylinderGeometry(0.75, 0.75, 0.3, 11), C('#e0a75a')).rotateX(Math.PI / 2).translate(0, 3.1, 6.75), bit('#fffbe8', 0.17, 0.2, 0.08, -0.25, 3.25, 6.92), bit('#fffbe8', 0.17, 0.2, 0.08, 0.25, 3.25, 6.92), gem('#241c26', 0.08, 0.1, 0.06, -0.22, 3.22, 7.0), gem('#241c26', 0.08, 0.1, 0.06, 0.22, 3.22, 7.0), slab('#8a4a34', 0.26, 0.07, 0.06, 0, 2.82, 6.92));
    for (const [x, y] of [[-0.45, 2.75], [0.5, 2.85], [0.1, 3.6], [-0.4, 3.62], [0.45, 3.55]]) out.push(gem('#7a4a28', 0.08, 0.08, 0.06, x, y, 6.91));
    out.push(slab('#c98a4c', 0.9, 0.7, 0.9, 1.25, 2.05, -1.4), slab('#e8b84a', 0.94, 0.1, 0.94, 1.25, 2.45, -1.4));
    S.hull = link(mk(lean(out), litMat, true, true), S.node);
    const cloth = clothMaker(), square = (z, y0, y1, w0, w1, puff) => (u, v) => { const x = (u - 0.5) * 2 * lerp(w0, w1, v) * (1 - 0.06 * arc(v)); return [[x * cb, lerp(y0, y1, v) + 0.35 * arc(u) * (1 - v), z + 0.3 - x * sb], [sb, 0, cb], puff * Math.pow(arc(u), 0.7) * arc(v * 0.86 + 0.06), 0, u * 2 + v * 3 + z]; };
    const RED = C('#e2452f'), CREAM = C('#fff3da'), stripes = (n) => (u) => (Math.floor(u * n) % 2 ? RED : CREAM);
    const mainS = square(-0.7, 5.35, 8.45, 3.5, 2.85, 1.05), foreS = square(3.3, 4.65, 6.95, 2.45, 2.2, 0.8);
    cloth.patch(9, 6, mainS, stripes(9)); cloth.patch(7, 3, square(-0.7, 8.65, 10.05, 2.7, 1.95, 0.55), (u, v) => (v > 0.66 ? RED : CREAM)); cloth.patch(7, 5, foreS, stripes(7)); cloth.patch(5, 3, square(3.3, 7.15, 8.4, 2.1, 1.5, 0.45), (u, v) => (v > 0.66 ? RED : CREAM));
    cloth.patch(4, 4, (u, v) => { const a = [0, 8.6, 3.5], b = [0, 4.7, 7.7], c = [0, 3.7, 4.5], k = 1 - v; return [[0, lerp(c[1], lerp(a[1], b[1], u), k), lerp(c[2], lerp(a[2], b[2], u), k)], [-1, 0, 0], 0.45 * arc(u) * arc(v * 0.9), 0, u + v]; }, (u, v) => (v < 0.35 ? RED : CREAM));
    cloth.decal(mainS, disc(0.5, 0.5, 0.25, 0.37, 15, true), '#e0a04e', 0.09); // the biscuit, bitten
    for (const [u, v] of [[0.4, 0.62], [0.52, 0.72], [0.38, 0.4], [0.55, 0.34], [0.5, 0.52]]) cloth.decal(mainS, disc(u, v, 0.028, 0.045, 6), '#7a4424', 0.13);
    const flag = flagAt(0, 11.6, -0.8, 1.9, 0.75); cloth.patch(6, 2, flag, (u) => (u < 0.5 ? RED : CREAM)); cloth.patch(4, 1, flagAt(0, 6.7, -5.1, 1.2, 0.45), () => RED);
    S.cloth = cloth.done(S.node);
  }
  { // ---- 1: the Grumpy Gherkin. Plum and lime, ribbed fan sails, a galley chimney.
    const S = ships[1], cols = { rows: ['#2c2438', '#3a7a86', '#5b4490', '#86c43e', '#6a50a2'], deck: '#c8a890', trim: '#d4f06a' }, out = buildHull(cols);
    const mast = (z, h, r, rake) => out.push(rod('#5a4036', r, r * 0.6, [0, 1.5, z], [0, h, z + rake], 6));
    mast(-0.3, 11.6, 0.24, -0.4); mast(3.9, 8.6, 0.19, 0.5); mast(-5.3, 7.9, 0.17, -0.7);
    out.push(rod('#5a4036', 0.15, 0.06, [0, 3.3, 5.5], [0, 3.9, 7.7], 5), rope([0, 8.4, 4.4], [0, 3.95, 7.5]), rope([0, 11.4, -0.6], [0, 8.5, 4.3]), rope([0, 11.2, -0.6], [0, 7.8, -5.9]));
    shrouds(out, 0.3, 8.0, [-1, 1]);
    out.push(rod('#6e4628', 0.5, 0.78, [0, 10.3, -0.6], [0, 10.92, -0.6], 9), rod('#6e4628', 0.5, 0.01, [0, 10.32, -0.6], [0, 10.3, -0.6], 9), rod(cols.trim, 0.8, 0.8, [0, 10.86, -0.6], [0, 10.96, -0.6], 9));
    // the galley chimney, and a beam with a pulley for people who can't be bothered with stairs
    out.push(rod('#8a869a', 0.2, 0.2, [-1.3, 1.6, -1.6], [-1.3, 3.6, -1.6], 6), rod('#8a869a', 0.2, 0.24, [-1.3, 3.6, -1.6], [-1.05, 4.3, -1.8], 6), rod('#55525e', 0.32, 0.32, [-1.03, 4.25, -1.82], [-0.98, 4.42, -1.86], 6));
    out.push(rod('#5a4036', 0.12, 0.1, [0, 6.6, -2.5], [3.7, 7.0, -2.5], 5), rod('#5a4036', 0.09, 0.09, [0, 5.0, -2.5], [2.5, 6.85, -2.5], 4), rod('#5a4036', 0.17, 0.13, [0, 3, -2.5], [0, 6.9, -2.5], 5), rod('#e8b84a', 0.26, 0.26, [3.35, 6.72, -3.1], [3.35, 6.72, -1.9], 7));
    // figurehead: a gherkin in a mood
    out.push(ball('#7dbb3c', 0.5, 0.95, 0.5, 0, 3.1, 6.7), bit('#fffbe8', 0.17, 0.17, 0.09, -0.2, 3.4, 7.13), bit('#fffbe8', 0.17, 0.17, 0.09, 0.2, 3.4, 7.13), gem('#241c26', 0.08, 0.09, 0.06, -0.17, 3.38, 7.22), gem('#241c26', 0.08, 0.09, 0.06, 0.17, 3.38, 7.22), slab('#3c6a24', 0.36, 0.1, 0.1, 0, 0, 0).rotateZ(-0.5).translate(-0.2, 3.6, 7.16), slab('#3c6a24', 0.36, 0.1, 0.1, 0, 0, 0).rotateZ(0.5).translate(0.2, 3.6, 7.16), slab('#3c6a24', 0.3, 0.07, 0.08, 0, 2.95, 7.16));
    for (const [x, y, z] of [[0.42, 3.1, 6.9], [-0.42, 2.8, 6.95], [0.35, 2.5, 6.95], [-0.45, 3.4, 6.7], [0.1, 3.95, 6.9]]) out.push(gem('#9fdc5a', 0.09, 0.09, 0.09, x, y, z));
    S.hull = link(mk(lean(out), litMat, true, true), S.node);
    const cloth = clothMaker(), LIME = C('#8fcf46'), DARK = C('#5ea03a'), RIB = C('#4a3560'), PLUM = C('#a86ad0');
    // [mast z, y0, y1, forward reach, aft reach]: the ribs fan out from low by the mast
    const fan = (z, y0, y1, f, a, rake, skin) => (u, v) => { const reach = a * (0.72 + 0.28 * arc(v * 0.8 + 0.12)), sc = u > 0.9 ? -0.12 * Math.abs(Math.sin(v * 5 * Math.PI)) : 0; return [[0.14, lerp(y0, y1, v) + (u - 0.2) * lerp(-0.3, 1.5, v) * 0.9, z + rake * v + f - u * (f + reach) - sc], [1, 0, 0], 0.55 * Math.pow(arc(u), 0.8) * (skin || 0.45 + 0.55 * Math.abs(Math.sin(v * 5 * Math.PI))), u * u * 0.05, u + v * 4 + z]; };
    const M = [-0.4, 4.6, 9.4, 1.4, 3.3, -0.2], mainS = fan(...M), skins = [fan(...M, 1), fan(...M, 0.4)];
    for (const [at, nu] of [[mainS, 6], [fan(4.0, 4.3, 7.4, 1.2, 1.9, 0.3), 4], [fan(-5.4, 5.3, 7.2, 0.6, 1.6, -0.3), 4]]) {
      cloth.patch(nu, 10, at, (u, v) => (Math.floor(v * 5) % 2 ? DARK : LIME));
      for (let k = 0; k <= 5; k++) { const v = Math.min(k / 5, 0.985); cloth.patch(nu, 1, (u, q) => at(u * 1.03, v + (q - 0.5) * 0.03 + 0.012), () => RIB); }
    }
    cloth.decal(skins, disc(0.47, 0.5, 0.24, 0.24, 14), '#fff3da', 0.1);
    cloth.decal(skins, disc(0.47, 0.5, 0.09, 0.19, 10), '#5b9a2c', 0.15); // the gherkin and its eyebrows
    for (const s of [-1, 1]) { cloth.decal(skins, [[0.47 + s * 0.012, 0.545], [0.47 + s * 0.06, 0.575], [0.47 + s * 0.06, 0.6], [0.47 + s * 0.012, 0.57]], '#2c2438', 0.2); cloth.decal(skins, disc(0.47 + s * 0.035, 0.53, 0.014, 0.018, 6), '#2c2438', 0.2); }
    cloth.patch(6, 2, flagAt(0, 11.0, -0.75, 1.9, 0.7), (u, v) => (v > 0.5 ? PLUM : LIME)); cloth.patch(4, 1, flagAt(0, 7.5, -6.0, 1.2, 0.4), () => PLUM);
    S.cloth = cloth.done(S.node);
  }
  for (const S of ships) { // mortars, wheel, room for custard
    for (const [x, z, y] of [[S.side * 1.0, 1.75, DECKS.main], [-S.side * 0.85, 2.1, DECKS.main], [0, 4.6, DECKS.fore]]) { const n = node(S.node, x, y + 0.32, z), b = put(B.mortar, n, 0, 0, 0); b.rotation.x = 0.72; S.mortars.push({ n, b, kick: 0 }); }
    S.wheel = put(B.wheel, S.node, 0, DECKS.poop + 1.05, S.i ? -2.95 : -3.15);
    for (let k = 0; k < 5; k++) { const s = put(B.splat, S.node, 0, 0, 0, '#fff0b0', [1, 1, 1]); hide(s); S.splats.push({ o: s, age: 99 }); }
  }

  // ---------------------------------------------------------- treasure island
  const rocksAt = (list) => { for (const [x, z, sx, sy, sz, c, t, d] of list) solids.push(rock(c, t, sx, sy, sz, x, -0.2, z, x * 3, 0.78, d || 0)); };
  rocksAt([[-14.2, 8.8, 1.7, 3.3, 1.5, '#8f8494', '#6fae48', 1], [-12.5, 8.2, 1.2, 2.2, 1.1, '#a0949c', '#84c050', 1], [-15.2, 10.6, 1.0, 1.7, 1.1, '#857a8c', '#6fae48'], [-6.7, 9.6, 0.5, 0.7, 0.5, '#9a8e98', '#b3a8b0'],
    [-23.4, -5.6, 1.0, 1.4, 1.0, '#8f8494', '#a59aa4'], [15.9, -7.4, 0.9, 1.1, 0.8, '#94887c', '#a89a8a'], [24.6, -8.3, 1.1, 1.8, 1.0, '#8d8078', '#7db14a'], [23.2, -13.0, 1.8, 3.2, 1.5, '#94887c', '#7db14a', 1], [18.0, -13.2, 1.4, 2.3, 1.3, '#a09488', '#8fc050', 1]]);
  const PALMS = [[-14.3, 11.0, 4.3, -0.5], [-13.0, 9.2, 3.0, 0.6], [-15.0, 12.2, 2.7, -0.8], [24.2, -10.4, 4.6, 0.6]], crowns = [];
  for (const [x, z, h, le] of PALMS) {
    const o = z > 0 ? ISLE : PUB, y = isleY(o, x, z) - 0.15; let p = [x, y, z];
    for (let i = 1; i <= 5; i++) { const u = i / 5, q = [x + le * u * u * 1.6, y + h * u, z + le * 0.3 * u * u]; solids.push(rod(i % 2 ? '#a9794c' : '#8f6340', 0.25 - u * 0.05, 0.18 - u * 0.05, p, q, 6)); p = q; }
    const c = put(B.crown, rig, ...p); c.rotation.y = x; c.userData.ry = x; c.userData.shake = 0; c.userData.seed = x; crowns.push(c);
  }
  const digY = isleY(ISLE, DIG.x, DIG.z);
  solids.push(prep(new THREE.CylinderGeometry(0.95, 0.95, 0.05, 12), C('#5b4028')).translate(DIG.x, digY + 0.06, DIG.z));
  for (let i = 0; i < 11; i++) { const a = (i / 11) * TAU; if (i > 7) continue; solids.push(bit(i % 2 ? '#d9b066' : '#e8c274', 0.42, 0.22 + rand() * 0.16, 0.38, DIG.x + Math.cos(a) * 1.18, digY + 0.06, DIG.z + Math.sin(a) * 1.1)); }
  const xAt = [-10.9, 12.55], xy = isleY(ISLE, ...xAt) + 0.09; // somebody else's X, in the wrong place
  for (const r of [0.75, -0.75]) solids.push(slab('#e2452f', 1.5, 0.07, 0.3, 0, 0, 0).rotateY(r).translate(xAt[0], xy, xAt[1]));
  const FIRE = [-12.9, isleY(ISLE, -12.9, 10.2) + 0.1, 10.3];
  for (let i = 0; i < 4; i++) { const a = i * 0.8; solids.push(rod('#6b4630', 0.09, 0.07, [FIRE[0] - Math.cos(a) * 0.5, FIRE[1], FIRE[2] - Math.sin(a) * 0.5], [FIRE[0] + Math.cos(a) * 0.15, FIRE[1] + 0.32, FIRE[2] + Math.sin(a) * 0.15], 4)); }
  for (let i = 0; i < 46; i++) { // tufts
    const a = rand() * TAU, r = Math.sqrt(rand()) * 0.62, o = i % 4 ? ISLE : CAVE, x = o.x + Math.cos(a) * r * o.rx, z = o.z + Math.sin(a) * r * o.rz, y = isleY(o, x, z) - 0.05;
    if (Math.hypot(x - DIG.x, z - DIG.z) < 1.8 || Math.hypot(x - xAt[0], z - xAt[1]) < 1.1) continue;
    for (let k = 0; k < 3; k++) { const b = rand() * 3, c = Math.cos(b) * 0.09, s = Math.sin(b) * 0.09, col = jit(['#5fa53c', '#8ccf4c', '#74b845'][k], 0.08); land.push(raw([x - c, y, z - s, x + c, y, z + s, x + (rand() - 0.5) * 0.5, y + 0.4 + rand() * 0.35, z + (rand() - 0.5) * 0.4], () => col)); }
    if (i % 5 === 0) solids.push(gem(['#ff7fb0', '#ffd84a', '#ffffff'][i % 3], 0.13, 0.1, 0.13, x + 0.2, y + 0.42, z));
  }

  // ---------------------------------------------------------- lamps, flames, gems and eyes: anything that shines by itself
  const lamps = [], gems = [], halos = [];
  const lamp = (parent, x, y, z, r = 0.15, c = '#ffcf6a') => { const o = put(B.glow, parent, x, y, z, c, [r, r * 1.35, r]); lamps.push({ o, c: C(c), string: true }); halos.push({ o, c: C(c).multiplyScalar(0.8), gem: false }); return o; };

  // ---------------------------------------------------------- the Leaky Ladle: the front half of a wreck, stood on end
  const pub = node(rig, PUB.x, isleY(PUB, PUB.x, PUB.z) - 0.12, PUB.z), PUBRY = -0.57, pubSign = []; pub.rotation.y = PUBRY;
  {
    const out = [], YS = [0, 1.15, 2.3, 3.4, 4.5, 5.6, 6.7, 7.7, 8.6, 9.3], wid = (y) => 2.75 * Math.pow(Math.max(0, 1 - Math.pow(y / 9.5, 2.3)), 0.6), dep = (y) => 2.7 * Math.pow(Math.max(0, 1 - Math.pow(y / 9.6, 1.8)), 0.6), pos = [], cols = [], n = 7;
    const P = (y, j) => { const a = (j / n) * Math.PI; return [Math.cos(a) * wid(y), y, -Math.sin(a) * dep(y)]; };
    for (let i = 0; i < YS.length - 1; i++) for (let j = 0; j < n; j++) { quad(pos, P(YS[i], j), P(YS[i], j + 1), P(YS[i + 1], j + 1), P(YS[i + 1], j)); const c = jit(j === 0 || j === n - 1 ? '#d9644a' : j % 2 ? '#7a5a4a' : '#8a6852', 0.09); cols.push(c, c); }
    for (let i = 0; i < YS.length - 1; i++) for (let k = 0; k < 6; k++) { const q = (y, u) => [(u / 3 - 1) * wid(y) * 0.97, y, -0.22]; quad(pos, q(YS[i], k), q(YS[i], k + 1), q(YS[i + 1], k + 1), q(YS[i + 1], k)); const c = jit(k % 2 ? '#c99a66' : '#d8ac74', 0.07); cols.push(c, c); }
    out.push(raw(pos, (c, i) => cols[i]));
    for (let i = 0; i < YS.length - 1; i++) for (const s of [-1, 1]) out.push(rod('#f0dcae', 0.17, 0.17, [s * wid(YS[i]), YS[i], 0], [s * wid(YS[i + 1]), YS[i + 1], 0], 5));
    out.push(rod('#8a5a34', 0.17, 0.07, [0, 8.7, -0.2], [0, 12.0, 0.7], 5), slab('#a83c34', 1.15, 1.85, 0.14, 0, 0.95, -0.12), rod('#a83c34', 0.57, 0.57, [0, 1.85, -0.19], [0, 1.85, -0.05], 10, false), gem('#ffd85a', 0.09, 0.09, 0.09, 0.36, 1.0, 0.0), slab('#6b4630', 0.16, 1.95, 0.2, -0.68, 0.95, -0.1), slab('#6b4630', 0.16, 1.95, 0.2, 0.68, 0.95, -0.1));
    // two balconies with railings
    for (const [y, w] of [[4.15, 2.1], [6.75, 1.45]]) {
      out.push(slab('#a8764a', w * 2, 0.14, 1.25, 0, y, 0.42), rod('#8a5a34', 0.07, 0.07, [-w, y + 0.72, 1.0], [w, y + 0.72, 1.0], 4));
      for (let k = 0; k <= 4; k++) out.push(rod('#8a5a34', 0.05, 0.05, [-w + (k * w) / 2, y, 1.0], [-w + (k * w) / 2, y + 0.75, 1.0], 4));
      for (const s of [-1, 1]) out.push(rod('#8a5a34', 0.08, 0.08, [s * w * 0.8, y - 0.9, -0.1], [s * w * 0.8, y, 0.8], 4));
    }
    for (const [x, y, r] of [[-1.45, 5.05, 0.42], [1.45, 5.05, 0.42], [0, 7.75, 0.4], [-1.65, 2.05, 0.4], [1.65, 2.05, 0.4]]) { out.push(prep(new THREE.CylinderGeometry(r + 0.13, r + 0.13, 0.12, 9), C('#7a4a34')).rotateX(Math.PI / 2).translate(x, y, -0.2)); lamps.push({ o: put(B.glow, pub, x, y, -0.12, '#ffd070', [r * 1.05, r * 1.05, 0.05]), c: C('#ffc65a') }); }
    for (const [y, j, c] of [[2.9, 2.5, 1], [2.9, 4.5, 1], [5.05, 3.5, 1], [1.6, 3.6, 0], [4.0, 1.5, 0], [6.6, 4.5, 0]]) { // round the back: portholes, and patches that nearly fit
      const a = (j / n) * Math.PI, q = P(y, j), nx = Math.cos(a) / 2.75, nz = -Math.sin(a) / 2.7, ry = Math.atan2(nx, nz), at = (g, d) => g.rotateX(-0.12 - y * 0.035).rotateY(ry).translate(q[0] * 0.96 + Math.sin(ry) * d, y, q[2] * 0.96 + Math.cos(ry) * d);
      if (c) { out.push(at(prep(new THREE.CylinderGeometry(0.52, 0.52, 0.14, 9), C('#f0dcae')).rotateX(Math.PI / 2), 0.02)); const o = put(B.glow, pub, q[0] * 0.96 + Math.sin(ry) * 0.11, y, q[2] * 0.96 + Math.cos(ry) * 0.11, '#ffd070', [0.4, 0.4, 0.05]); o.rotation.set(-0.12 - y * 0.035, ry, 0, 'YXZ'); lamps.push({ o, c: C('#ffc65a') }); }
      else { out.push(at(slab(['#5ac0b0', '#e8b84a', '#d9644a'][Math.floor(y) % 3], 1.3, 0.95, 0.09).rotateZ(y), 0.04)); }
    }
    for (let i = 0; i < 9; i++) { const y = 0.2 + i * 0.42, q = P(y, 5.4 + Math.sin(i * 1.7) * 0.7); out.push(bit(i % 2 ? '#5fa53c' : '#79bd48', 0.42, 0.3, 0.42, q[0] * 1.02, y, q[2] * 1.02)); }
    out.push(rod('#8a869a', 0.22, 0.22, [2.2, 3.2, -1.0], [3.0, 4.0, -1.1], 6), rod('#8a869a', 0.22, 0.2, [3.0, 4.0, -1.1], [3.0, 5.4, -1.1], 6), rod('#55525e', 0.34, 0.3, [3.0, 5.35, -1.1], [3.0, 5.55, -1.1], 6));
    out.push(rope([0, 11.6, 0.6], [-2.9, 3.4, 1.5], 0.03), rope([0, 11.6, 0.6], [2.9, 3.4, 1.5], 0.03), slab('#e2452f', 0.06, 0.5, 0.95, 0, 11.6, 0.05));
    link(mk(lean(out), litMat, true, true), pub);
    for (const s of [-1, 1]) for (let k = 1; k < 5; k++) { const u = k / 4.6; lamp(pub, s * 2.9 * u, lerp(11.6, 3.4, u) - 0.12, lerp(0.6, 1.5, u), 0.13, ['#ffcf6a', '#ff8a6a', '#8affc8', '#ffcf6a', '#c8a0ff'][k]); }
    lamp(pub, -1.1, 3.0, 0.25, 0.17); lamp(pub, 1.1, 3.0, 0.25, 0.17);
  }

  // ---------------------------------------------------------- the smugglers' cave
  const caveRY = 0.62, cave = node(rig, CAVE.x, 0.55, CAVE.z); cave.rotation.y = caveRY;
  {
    const rk = [], R = (c, t, sx, sy, sz, x, y, z, d = 1) => rk.push(rock(c, t, sx, sy, sz, x, y, z, x, 0.8, d));
    R('#857b90', '#63a648', 2.3, 5.6, 2.3, -3.7, -0.6, -0.9); R('#93889a', '#74b64e', 2.2, 4.7, 2.2, 3.7, -0.6, -0.8); R('#7a7086', '#57983f', 4.4, 7.6, 2.4, 0.2, -0.6, -3.7); R('#8e8396', '#6fb04a', 3.5, 1.9, 2.1, 0, 4.1, -0.9);
    R('#9a90a0', '#84c054', 1.2, 2.6, 1.2, -2.9, -0.5, 1.0, 0); R('#857b90', '#a59aa4', 1.0, 1.6, 1.0, 3.0, -0.5, 1.2, 0); R('#7a7086', '#63a648', 1.7, 9.2, 1.6, -1.6, -0.6, -4.3); R('#93889a', '#74b64e', 1.9, 3.4, 1.7, 5.4, -0.6, -2.4);
    solids.push(...place(rk, CAVE.x, 0.55, CAVE.z, caveRY));
    const p = [], tone = [], n = 8, A = (j, r) => { const a = (j / n) * Math.PI; return [Math.cos(a) * 2.25 * r, -Math.sin(a) * 2.0 * r - 0.1]; };
    for (let j = 0; j < n; j++) for (let k = 0; k < 3; k++) { const a = A(j, 1), b = A(j + 1, 1), y0 = k * 1.35 - 0.3, y1 = y0 + 1.35; quad(p, [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]); const c = C(['#5a3a86', '#3a2560', '#1e1438'][k]).multiplyScalar(0.75 + 0.25 * Math.sin((j / n) * Math.PI)); tone.push(c, c); }
    for (let j = 0; j < n; j++) { const a = A(j, 1), b = A(j + 1, 1); p.push(0, -0.05, 0.6, a[0], -0.05, a[1], b[0], -0.05, b[1]); tone.push(C('#4a3068')); }
    const g = place([raw(p, (c, i) => tone[i])], CAVE.x, 0.55, CAVE.z, caveRY)[0]; mk(g, darkMat, false, false);
    const HUES = ['#ff5aa8', '#ffb03a', '#5affb0', '#4ad8ff', '#b07aff', '#ff7a5a', '#8aff5a', '#6a9aff'];
    [[-1.9, 0.3, -0.5, 0.75], [-1.45, 0.25, 0.25, 0.42], [-0.95, 0.4, -1.4, 0.95], [-0.2, 0.3, -1.7, 0.7], [0.55, 0.4, -1.5, 1.05], [1.25, 0.3, -1.1, 0.75], [1.9, 0.3, -0.3, 0.6], [1.5, 0.2, 0.35, 0.36], [-2.2, 2.3, -0.4, 0.4], [2.2, 2.2, -0.3, 0.42], [0.2, 2.9, -1.4, 0.5], [-1.0, 2.6, -1.1, 0.36], [2.5, 0.1, 2.0, 0.42], [-2.2, 0.1, 2.1, 0.36]].forEach(([x, y, z, h], i) => {
      const c = HUES[i % 8], o = put(B.glow, cave, x, y, z, c, [h * 0.5, h * 1.25, h * 0.5]); o.rotation.set((i % 3 - 1) * 0.2, i, x * -0.12 + (y > 2 ? 2.6 : 0)); gems.push({ o, c: C(c), h, hot: 0 }); if (i < 8) halos.push({ o, c: C(c).multiplyScalar(0.55), gem: true });
    });
    // a landing stage with contraband: mostly jam
    const st = []; for (let k = 0; k < 5; k++) st.push(slab(k % 2 ? '#a8764a' : '#b98656', 1.7, 0.1, 0.5, 0, 0.16, 2.9 + k * 0.56)); for (const [x, z] of [[-0.8, 3.0], [0.8, 3.0], [-0.8, 5.1], [0.8, 5.1]]) st.push(rod('#7a5236', 0.11, 0.1, [x, -1.4, z], [x, 0.75, z], 5));
    st.push(slab('#c98a4c', 0.95, 0.8, 0.95, -2.0, 0.65, 3.0), slab('#b97a40', 0.75, 0.6, 0.75, -1.9, 1.35, 3.05), slab('#e2452f', 0.5, 0.36, 0.5, -1.95, 1.83, 3.0));
    solids.push(...place(st, CAVE.x, 0.1, CAVE.z, caveRY));
    lamp(cave, 0.8, 0.55, 5.1, 0.16);
  }
  const cEyes = [[-0.55, 1.5, -1.0], [0.75, 1.15, -0.8]].map(([x, y, z], i) => ({ x, y, z, i, o: [-1, 1].map((s) => put(B.glow, cave, x + s * 0.17, y, z, '#fff6b0', [0.12, 0.14, 0.05])), pop: 0 }));

  // ---------------------------------------------------------- the parrot's perch
  const PTOP = 3.55;
  {
    const y = isleY(PERCH, PERCH.x, PERCH.z);
    solids.push(rock('#94899a', '#7dbb4a', 1.1, 1.3, 0.9, PERCH.x + 0.6, -0.1, PERCH.z - 0.6, 1, 0.7, 0), rod('#9a6a40', 0.17, 0.13, [PERCH.x, y - 0.2, PERCH.z], [PERCH.x + 0.12, PTOP, PERCH.z], 6), slab('#8a5a34', 1.7, 0.13, 0.17, PERCH.x + 0.1, PTOP, PERCH.z));
    for (const [h, ry, c, s] of [[2.75, 0.25, '#e8b84a', 1], [2.1, -0.3, '#5ac0b0', -1], [1.45, 0.4, '#ff8a6a', 1]]) solids.push(...place([slab(c, 1.75, 0.5, 0.09, 0.2 * s, 0, 0.18), raw([s * 1.07, 0.25, 0.18, s * 1.45, 0, 0.18, s * 1.07, -0.25, 0.18], () => C(c)), raw([s * 1.07, 0.25, 0.17, s * 1.07, -0.25, 0.17, s * 1.45, 0, 0.17], () => C(c))], PERCH.x + 0.08, h, PERCH.z, ry));
  }
  const parrot = node(rig, PERCH.x + 0.1, PTOP + 0.06, PERCH.z), pHead = node(parrot, 0, 1.22, 0.1), pWings = [];
  parrot.scale.setScalar(1.12);
  link(mk(lean([loft([[-0.42, 0.55, 0.12, 0.16], [-0.25, 0.62, 0.34, 0.42], [0.05, 0.7, 0.42, 0.56], [0.3, 0.72, 0.3, 0.42], [0.4, 0.74, 0.1, 0.18]], 8, (i, u) => (i > 1 ? '#ffd84a' : '#19b5a5')), raw([-0.16, 0.45, -0.3, 0.16, 0.45, -0.3, 0.1, -0.95, -0.75, -0.16, 0.45, -0.3, 0.1, -0.95, -0.75, -0.1, -0.95, -0.75, -0.3, 0.4, -0.25, 0, 0.4, -0.35, -0.2, -0.65, -0.62, 0.3, 0.4, -0.25, 0.2, -0.65, -0.62, 0, 0.4, -0.35], (c, i) => C(i < 2 ? '#ff6f61' : '#ff9d3a')), ...[-1, 1].map((s) => bit('#ff9d3a', 0.12, 0.08, 0.17, s * 0.17, 0.1, 0.12))]), propMat), parrot);
  link(mk(lean([ball('#1fc4b2', 0.38, 0.37, 0.37, 0, 0.12, 0), bit('#fff3da', 0.27, 0.2, 0.14, 0, 0.12, 0.27), rod('#ffb02e', 0.17, 0.02, [0, 0.1, 0.32], [0, -0.13, 0.68], 6), rod('#e88a1e', 0.11, 0.03, [0, -0.02, 0.3], [0, -0.18, 0.5], 5),
    ...[-1, 1].flatMap((s) => [bit('#ffffff', 0.11, 0.12, 0.07, s * 0.19, 0.2, 0.32), gem('#17131c', 0.055, 0.07, 0.05, s * 0.18, 0.2, 0.39), prep(new THREE.TorusGeometry(0.16, 0.024, 3, 10), C('#e2452f')).translate(s * 0.19, 0.19, 0.41)]), rod('#e2452f', 0.022, 0.022, [-0.05, 0.22, 0.42], [0.05, 0.22, 0.42], 3),
    ...[[-0.14, 0.62, -0.08], [0, 0.78, -0.02], [0.14, 0.64, -0.12], [0, 0.6, -0.28]].map(([x, y, z]) => rod('#ff6fa8', 0.075, 0.015, [x * 0.5, 0.4, z * 0.7], [x, y, z], 4))]), propMat), pHead);
  for (const s of [-1, 1]) { const w = put(B.wing, parrot, s * 0.36, 0.85, 0.05, '#12a094', [s * 0.62, 1, 1.5]); pWings.push({ o: w, s }); }

  // ---------------------------------------------------------- painted signs
  const signCv = document.createElement('canvas'); signCv.width = 512; signCv.height = 512;
  { const g = signCv.getContext('2d'); [['THE SOGGY BISCUIT', '#d9432f', '#fff3da'], ['THE GRUMPY GHERKIN', '#4a3560', '#d4f06a'], ['THE LEAKY LADLE', '#3a2c40', '#ffd46a'], ['LUNCH', '#e8b84a', '#3a2438'], ['TREASURE?', '#5ac0b0', '#173a40'], ['NOT LOST', '#ff8a6a', '#3a1a20']].forEach(([s, bg, fg], i) => { g.fillStyle = bg; g.fillRect(0, i * 64, 512, 64); g.fillStyle = fg; g.font = 'bold 46px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, 256, i * 64 + 34, 490); }); }
  const signTex = new THREE.CanvasTexture(signCv); signTex.colorSpace = THREE.SRGBColorSpace;
  const signMat = new THREE.MeshLambertMaterial({ map: signTex });
  function sign(row, w, h, x, y, z, ry) { const g = new THREE.PlaneGeometry(w, h).toNonIndexed(), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (row + 0.02 + 0.96 * (1 - uv.getY(i))) / 8); return g.rotateY(ry).translate(x, y, z); }
  for (const S of ships) link(mk(mergeGeometries([-1, 1].map((s) => sign(S.i, 2.9, 0.5, s * 2.32, 3.05, -3.95, s * (Math.PI / 2 + 0.147)))), signMat, false), S.node);
  {
    const at = (g, x, y, z, ry) => g.rotateY(ry).translate(x, y, z), sg = [at(sign(2, 2.6, 0.56, 0, 3.5, 0.42, 0), PUB.x, pub.position.y, PUB.z, PUBRY)];
    for (const [row, h, ry, s] of [[3, 2.75, 0.25, 1], [4, 2.1, -0.3, -1], [5, 1.45, 0.4, 1]]) sg.push(at(sign(row, 1.6, 0.36, 0.2 * s, 0, 0.235, 0), PERCH.x + 0.08, h, PERCH.z, ry));
    mk(mergeGeometries(sg), signMat, false);
  }

  // ---------------------------------------------------------- the rowing boat, sharks, barrels, gulls, crabs
  const boat = node(rig); boat.rotation.order = 'YXZ';
  {
    const ST = [[-1.75, 0.5, 0.62], [-0.9, 0.8, 0.55], [0.3, 0.86, 0.52], [1.2, 0.58, 0.6], [2.0, 0.05, 0.85]], p = [], cols = [], at = (i, k, s) => { const [z, w, top] = ST[i]; return [[0, -0.32, z * 0.9], [s * w * 0.75, -0.12, z * 0.96], [s * w, top, z]][k]; };
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) for (let k = 0; k < 2; k++) { quad(p, at(i, k, s), at(i + 1, k, s), at(i + 1, k + 1, s), at(i, k + 1, s)); const c = jit(k ? '#ff9d4a' : '#c25a34', 0.05); cols.push(c, c); }
    for (let k = 0; k < 2; k++) { quad(p, at(0, k, -1), at(0, k, 1), at(0, k + 1, 1), at(0, k + 1, -1)); cols.push(C('#ff9d4a'), C('#ff9d4a')); }
    const out = [raw(p, (c, i) => cols[i])]; for (const s of [-1, 1]) for (let i = 0; i < 4; i++) out.push(rod('#fff3da', 0.06, 0.06, at(i, 2, s), at(i + 1, 2, s), 4));
    out.push(slab('#b98656', 1.4, 0.08, 0.4, 0, 0.32, 0.45), slab('#b98656', 1.1, 0.08, 0.4, 0, 0.34, -1.2), slab('#e2452f', 0.5, 0.3, 0.36, 0.1, 0.28, 1.15), slab('#fff3da', 0.42, 0.1, 0.3, 0.1, 0.48, 1.15), slab('#8fcf46', 0.44, 0.04, 0.32, 0.1, 0.55, 1.15), slab('#fff3da', 0.42, 0.1, 0.3, 0.1, 0.62, 1.15)); // the sandwich everyone is after
    link(mk(lean(out), propMat), boat);
  }
  const oars = [-1, 1].map((s) => ({ s, o: put(B.stick, boat, 0, 0, 0, '#fff3da', [0.05, 1, 0.05]), b: put(B.slab, boat, 0, 0, 0, '#e2452f', [0.09, 0.5, 0.26]) }));
  const sharks = [0, 1, 2].map((i) => { const n = node(rig); n.rotation.order = 'YXZ'; n.scale.setScalar(0.88); put(B.shark, n, 0, 0, 0, ['#ffffff', '#ffe0f0', '#e0fff0'][i]); put(B.ball, n, 0, 0.42, 0.62, ['#ff6fa8', '#ffd84a', '#8affc8'][i], [0.22, 0.14, 0.24]); return { i, n, leap: 0, wait: 0 }; });
  const drift = [[14.6, 4.6], [-3.2, 14.4], [15.8, 8.3]].map(([x, z], i) => { const n = node(rig, x, 0, z), b = put(B.barrel, n, 0, 0, 0, ['#ffffff', '#ffe2c4', '#e8f4ff'][i]); n.rotation.order = 'YXZ'; return { x, z, i, n, b, hop: 0, tip: i === 2 ? 1.35 : 0.12 }; });
  put(B.barrel, pub, 2.9, 0.45, 2.1, '#ffffff'); put(B.barrel, cave, 2.4, 0.5, 3.3, '#ffe2c4'); put(B.barrel, pub, -2.9, 0.4, 1.3, '#e8f4ff');
  const gulls = [0, 1, 2, 3].map((i) => { const n = node(rig); n.rotation.order = 'YXZ'; n.scale.setScalar(1.25); put(B.gull, n, 0, 0, 0); return { i, n, loop: 0, ph: i * 1.7, w: [-1, 1].map((s) => ({ s, o: put(B.wing, n, s * 0.1, 0.06, 0, '#ffffff', [s, 1, 1]) })) }; });
  const crabs = [0, 1].map((i) => { const n = node(rig); put(B.crab, n, 0, 0, 0, i ? '#ffd0c0' : '#ffffff'); return { i, n, hop: 0, u: i * 3, dash: 0 }; });

  // ---------------------------------------------------------- Auntie Squelch: a head, a hat and six long arms
  const kr = node(rig, KRAKEN.x, -4, KRAKEN.z), kHat = node(kr, 0, 2.5, -0.15), kPup = [], kLid = [];
  {
    const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = y > 0 ? 1 + 0.1 * y : 1 + 0.16 * Math.sin(Math.min(1, -y) * Math.PI); p.setXYZ(i, x * 2.45 * k, y * (y > 0 ? 2.9 : 2.4), z * 2.2 * k); }
    const h = prep(g); h.computeVertexNormals();
    paint(h, (c) => { const n = vnoise(c.x * 1.5 + 20, c.z * 1.5 + c.y * 1.4 + 20); return jit(n > 0.72 && c.z < 1.4 ? '#ffc65a' : C('#ff6f7d').lerp(C('#c23f86'), smoothstep(1.2, -1.6, c.y)), 0.05); });
    const o = [h]; for (const s of [-1, 1]) o.push(ball('#ffffff', 0.72, 0.78, 0.5, s * 0.92, 0.95, 1.85), bit('#ff9db0', 0.34, 0.2, 0.16, s * 1.55, 0.0, 1.72), rod('#c23f86', 0.09, 0.04, [s * 0.62, 2.12, 1.78], [s * 1.35, 1.95, 1.7], 4));
    for (let i = -3; i <= 3; i++) o.push(gem('#7a2050', 0.16, 0.08, 0.08, i * 0.17, -0.12 + i * i * 0.032, 2.22 - Math.abs(i) * 0.02));
    link(mk(lean(o), propMat), kr);
    for (const s of [-1, 1]) { kPup.push(put(B.ball, kr, s * 0.92, 0.95, 2.28, '#1a1024', [0.3, 0.36, 0.14])); kLid.push(put(B.ball, kr, s * 0.92, 1.5, 1.95, '#e85a78', [0.82, 0.3, 0.6])); }
    const rows = ['#2fb8ac', '#fff3da', '#ffb02e', '#fff3da', '#2fb8ac'], hat = [rod('#2fb8ac', 1.5, 1.5, [0, -0.35, 0], [0, 0.05, 0], 10)];
    rows.forEach((c, i) => { const r = (k) => 1.42 * Math.sqrt(Math.max(0.03, 1 - (k / 5.2) ** 2)); hat.push(rod(c, r(i), r(i + 1), [0, 0.05 + i * 0.32, 0], [0, 0.05 + (i + 1) * 0.32, 0], 10)); });
    hat.push(bit('#ff6f61', 0.42, 0.42, 0.42, 0, 1.85, 0)); link(mk(lean(hat), propMat), kHat);
  }
  const TN = 14, TS = 6, ARMS = 6;
  const arms = Array.from({ length: ARMS }, (_, i) => ({ i, rise: 0, x: 0, z: 0, az: 0, bend: 0, curl: 0, wob: 0, tip: V(), len: 8.4 }));
  const armMesh = (() => { // one mesh of soft tubes: pale and dotted on the inside of the curl
    const g = new THREE.BufferGeometry(), idx = [], col = new Float32Array(ARMS * TN * TS * 3), a = C('#ff6f7d'), b = C('#c23f86'), pale = C('#ffe0b8'), c = new THREE.Color();
    for (let i = 0; i < ARMS; i++) for (let k = 0; k < TN; k++) for (let j = 0; j < TS; j++) {
      const v = (i * TN + k) * TS + j; c.copy(b).lerp(a, k / 5 > 1 ? 1 : k / 5); if (j === 0) c.copy(pale).multiplyScalar(k % 2 ? 1 : 0.84); else if (j === 1 || j === TS - 1) c.lerp(pale, 0.35); col.set([c.r, c.g, c.b], v * 3);
      if (k < TN - 1) { const n = (i * TN + k) * TS + ((j + 1) % TS); idx.push(v, v + TS, n, n, v + TS, n + TS); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ARMS * TN * TS * 3), 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(col.length).fill(0.577), 3)); g.setIndex(idx);
    const m = mk(g, propMat, true, false); m.frustumCulled = false; return m;
  })();
  function poseArm(o, t) {
    const P = armMesh.geometry.attributes.position.array, cx = Math.sin(o.az), cz = Math.cos(o.az), seg = o.len / (TN - 1); let x = o.x, y = -0.7 - (1 - o.rise) * (o.len + 0.6), z = o.z;
    for (let k = 0; k < TN; k++) {
      const u = k / (TN - 1), th = o.bend * u + o.curl * u * u * u * u + Math.sin(t * 2.3 - u * 4 + o.i * 1.9) * o.wob * u, sw = Math.cos(t * 1.7 - u * 3 + o.i) * o.wob * 0.6 * u, r = (0.66 * Math.pow(1 - u, 0.75) + 0.07) * (k === TN - 1 ? 0.4 : 1) * (1 + 0.07 * Math.sin(k * 2.2));
      const sn = Math.sin(th), cs = Math.cos(th);
      for (let j = 0; j < TS; j++) { const a = (j / TS) * TAU, f = Math.cos(a) * r, w = Math.sin(a) * r, v = ((o.i * TN + k) * TS + j) * 3; P[v] = x + cx * cs * f - cz * w; P[v + 1] = y - sn * f; P[v + 2] = z + cz * cs * f + cx * w; }
      o.tip.set(x, y, z); x += (cx * sn - cz * sw) * seg; y += cs * seg; z += (cz * sn + cx * sw) * seg;
    }
  }
  const toys = [[B.barrel, '#ffffff', null], [B.pie, '#ffffff', [1.5, 1.5, 1.5]], [B.barrel, '#ffd0b0', null], [B.ball, '#8a5a34', [0.45, 0.45, 0.45]]].map(([b, c, s]) => { const o = put(b, rig, 0, -9, 0, c, s); hide(o); return o; });

  // ---------------------------------------------------------- the crews
  const man0 = (S, x, y, z, o) => { const m = man(S.node, x, y, z, o); S.crew.push(m); return m; };
  const captains = [man0(ships[0], 0, DECKS.poop, -4.15, { skin: 0, shirt: '#e2452f', legs: '#fff0d8', hat: '#3a4a8a', beard: '#ff8a2a', ry: 0 }), man0(ships[1], 0, DECKS.poop, -3.95, { skin: 2, shirt: '#8a4ac0', legs: '#5a3a80', hat: '#7dbb3c', bun: '#f4f0ff', ry: 0 })];
  captains.forEach((m) => { m.root.scale.setScalar(1.2); m.pop = 0; m.talk = 0; });
  const swabber = man0(ships[0], -1.0, DECKS.main, -1, { skin: 1, shirt: '#ffb02e', scarf: '#e2452f', legs: '#3a6a9a' });
  const swinger = man0(ships[0], 0, 0, 0, { skin: 4, shirt: '#38b8a8', scarf: '#ffd84a', legs: '#e2452f' });
  const gunners = [man0(ships[0], 0.15, DECKS.main, 1.0, { skin: 3, shirt: '#e2452f', scarf: '#3a6a9a', legs: '#5a4a3a', beard: '#5a3a28', ry: 0.3 }), man0(ships[1], 0.1, DECKS.main, 0.9, { skin: 0, shirt: '#86c43e', scarf: '#8a4ac0', legs: '#3a3050', beard: '#f0e0c0', ry: -0.3 })];
  const lookouts = [man0(ships[0], 0, 10.4, -0.7, { skin: 2, shirt: '#fff0d8', scarf: '#e2452f' }), man0(ships[1], 0, 10.35, -0.6, { skin: 1, shirt: '#c08af0', scarf: '#d4f06a' })];
  const pullers = [0, 1].map((i) => man0(ships[1], 3.35, 2, i ? -1.95 : -3.05, { skin: [4, 0][i], shirt: ['#ff9d4a', '#d4f06a'][i], scarf: ['#d4f06a', '#ff6fa8'][i], legs: '#4a3560', ry: Math.PI / 2 }));
  const rower = man(boat, 0, -0.12, 0.42, { skin: 1, shirt: '#3a8ad8', scarf: '#fff3da', legs: '#7a4a34', ry: Math.PI, beard: '#3a2a28' }), bossy = man(boat, 0, -0.12, -1.15, { skin: 0, shirt: '#ff6fa8', scarf: '#8a4ac0', legs: '#fff0d8' });
  const digger = man(rig, DIG.x - 1.5, isleY(ISLE, DIG.x - 1.5, DIG.z - 0.35), DIG.z - 0.35, { skin: 3, shirt: '#ffb02e', scarf: '#2f8a5a', legs: '#4a5a8a', ry: 1.35, beard: '#c8c0b8' });
  const cook = man(pub, 0.4, 4.22, 0.3, { skin: 2, shirt: '#ff8a6a', scarf: '#ffffff', legs: '#fff0d8' }), regular = man(pub, 1.95, 0.0, 2.0, { skin: 0, shirt: '#5ac0b0', scarf: '#ff9d4a', legs: '#5a3a28', ry: 1.3, beard: '#8a5a34' });
  const stow = man(drift[0].n, 0, -0.8, 0, { skin: 4, shirt: '#8fcf46', scarf: '#ff6f61', legs: '#4a3560' });
  const people = [...ships[0].crew, ...ships[1].crew, rower, bossy, digger, cook, regular, stow];
  const stick = (p, c, r) => put(B.stick, p, 0, 0, 0, c, [r, 1, r]);
  const mop = stick(swabber.root, '#e0b070', 0.05), mopHead = put(B.ball, swabber.root, 0, 0, 0, '#f4f0ff', [0.26, 0.12, 0.2]), swingRope = stick(ships[0].node, '#e0c088', 0.05), pullRopes = pullers.map(() => stick(ships[1].node, '#e0c088', 0.05));
  const scopes = [...lookouts, bossy].map((m) => stick(m.torso, '#e8b84a', 0.075)), shovel = stick(digger.root, '#a8764a', 0.05), blade = put(B.slab, digger.root, 0, 0, 0, '#9aa4b4', [0.34, 0.44, 0.07]), ladle = stick(cook.root, '#c8ccd8', 0.05), ladleCup = put(B.ball, cook.root, 0, 0, 0, '#c8ccd8', [0.17, 0.12, 0.17]);
  const horn = put(B.stick, captains[1].torso, 0, 0, 0, '#ffd46a', [0.13, 0.5, 0.13]);
  const SWING = { y: 5.15, L: 2.35, x: -3.55, z: -2.45 };                // the end of the lower yard
  for (const S of ships) { lamp(S.node, 0, 4.75, -6.05, 0.22); lamp(S.node, S.side * 0.6, 10.1, -0.6, 0.15); lamp(S.node, 0, 4.0, 5.9, 0.15); for (let k = 1; k < 5; k++) { const u = k / 5; lamp(S.node, 0, lerp(9.6, 7.1, u) - arc(u) * 0.7, lerp(-0.7, S.i ? -5.6 : -5, u), 0.11, ['#ff9d6a', '#ffe08a', '#8affc8', '#ffb0d8'][k - 1]); } }
  lamp(boat, 0, 1.0, 1.95, 0.14); lamp(rig, PERCH.x - 0.65, PTOP - 0.35, PERCH.z, 0.13);
  const flames = [0, 1, 2].map((i) => { const o = put(B.glow, rig, FIRE[0] + (i - 1) * 0.16, FIRE[1] + 0.4, FIRE[2] + (i % 2) * 0.1, ['#ff7a2a', '#ffc23a', '#ff9a2a'][i], [0.2, 0.5, 0.2]); if (i === 1) halos.push({ o, c: C('#ff9a4a'), gem: false }); return o; });

  // ---------------------------------------------------------- shots in the air
  const shots = Array.from({ length: 10 }, () => { const n = node(rig), o = { n, ball: put(B.ball, n, 0, 0, 0, '#8a5a34', [0.34, 0.34, 0.34]), pie: put(B.pie, n, 0, 0, 0, '#ffffff', [1.15, 1.15, 1.15]), v: V(), p: V(), to: V(), on: false }; hide(n); return o; });

  // ---------------------------------------------------------- chest, bottle, scroll
  const chest = new THREE.Group(), lid = new THREE.Group(); group.add(chest); chest.add(lid); chest.position.set(DIG.x, digY - 1.3, DIG.z); chest.rotation.y = -0.25; chest.visible = false;
  {
    const wood = '#b5652e', gold = '#ffd24a', base = [slab(wood, 1.5, 0.75, 0.95, 0, 0.38, 0), slab(gold, 1.54, 0.12, 0.99, 0, 0.7, 0), slab('#3a2030', 1.3, 0.02, 0.76, 0, 0.77, 0)]; for (const s of [-1, 1]) base.push(slab(gold, 0.13, 0.77, 0.99, s * 0.5, 0.385, 0));
    base.push(slab(gold, 0.3, 0.32, 0.1, 0, 0.62, 0.5), gem('#ff4a7a', 0.09, 0.09, 0.09, 0, 0.62, 0.57));
    const top = [prep(new THREE.CylinderGeometry(0.475, 0.475, 1.5, 8, 1, false, 0, Math.PI), C(wood)).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).translate(0, 0, 0.475)]; for (const s of [-1, 1]) top.push(prep(new THREE.CylinderGeometry(0.5, 0.5, 0.13, 8, 1, false, 0, Math.PI), C(gold)).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).translate(s * 0.5, 0, 0.475));
    const a = new THREE.Mesh(mergeGeometries(base), propMat), b = new THREE.Mesh(mergeGeometries(top), sailMat); a.castShadow = b.castShadow = true; chest.add(a); lid.add(b); lid.position.set(0, 0.77, -0.475);
  }
  const bottle = node(rig, 2.2, 0, 13.6); bottle.rotation.order = 'YXZ';
  const cork = put(B.ball, bottle, 0, 0, 0.98, '#c98a4c', [0.13, 0.13, 0.16]);
  link(mk(lean([loft([[-0.62, 0, 0.24, 0.24], [-0.55, 0, 0.32, 0.32], [0.2, 0, 0.32, 0.32], [0.5, 0, 0.13, 0.13], [0.86, 0, 0.12, 0.12], [0.9, 0, 0.17, 0.17]], 8, (i) => (i === 1 ? '#8fe8b0' : '#5fc890')), slab('#fff3da', 0.5, 0.05, 0.62, 0, 0.32, -0.18), slab('#e2452f', 0.52, 0.06, 0.1, 0, 0.33, -0.18)]), propMat), bottle);
  const scrollCv = document.createElement('canvas'); scrollCv.width = 256; scrollCv.height = 256;
  const scrollTex = new THREE.CanvasTexture(scrollCv); scrollTex.colorSpace = THREE.SRGBColorSpace;
  const scroll = new THREE.Sprite(new THREE.SpriteMaterial({ map: scrollTex, fog: false, depthWrite: false })); scroll.visible = false; scroll.renderOrder = 3; group.add(scroll);
  function writeScroll(lines) {
    const g = scrollCv.getContext('2d'); g.clearRect(0, 0, 256, 256); g.fillStyle = '#f7e4b4'; g.beginPath(); g.moveTo(24, 22); for (let i = 0; i <= 8; i++) g.lineTo(24 + i * 26, 22 + (i % 2) * 5); for (let i = 0; i <= 8; i++) g.lineTo(234 - (i % 2) * 6, 22 + i * 26); for (let i = 8; i >= 0; i--) g.lineTo(24 + i * 26, 234 - (i % 2) * 6); for (let i = 8; i >= 0; i--) g.lineTo(24 + (i % 2) * 6, 22 + i * 26); g.fill();
    g.fillStyle = '#d8b878'; g.beginPath(); g.ellipse(128, 24, 118, 13, 0, 0, TAU); g.ellipse(128, 234, 118, 13, 0, 0, TAU); g.fill();
    g.fillStyle = '#4a2a1c'; g.font = 'bold 30px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; lines.forEach((s, i) => g.fillText(s, 128, 128 + (i - (lines.length - 1) / 2) * 38, 196)); scrollTex.needsUpdate = true;
  }
  const talkCv = document.createElement('canvas'); talkCv.width = 512; talkCv.height = 256; // drawn as 384 x 160: WebGL 1 wants powers of two
  const talkTex = new THREE.CanvasTexture(talkCv); talkTex.colorSpace = THREE.SRGBColorSpace;
  const talk = new THREE.Sprite(new THREE.SpriteMaterial({ map: talkTex, fog: false, depthWrite: false, depthTest: false })); talk.visible = false; talk.renderOrder = 4; group.add(talk);
  const say1 = { t: 0, dur: 0, at: null, up: 0, size: 1 };
  function say(text, at, up = 2.4, secs = 2.2, size = 1) { // one speech bubble at a time
    const g = talkCv.getContext('2d'); g.setTransform(512 / 384, 0, 0, 256 / 160, 0, 0); g.clearRect(0, 0, 384, 160); g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(192, 64, 186, 60, 0, 0, TAU); g.fill(); g.beginPath(); g.moveTo(160, 112); g.lineTo(186, 158); g.lineTo(216, 112); g.fill();
    g.fillStyle = '#2c2438'; g.textAlign = 'center'; g.textBaseline = 'middle'; let px = 58; do { g.font = `bold ${px}px sans-serif`; px -= 3; } while (g.measureText(text).width > 310 && px > 24); g.fillText(text, 192, 68); talkTex.needsUpdate = true;
    Object.assign(say1, { t: 0, dur: secs, at, up, size }); talk.visible = true;
  }

  // ---------------------------------------------------------- night things: halos, light on the water, ghosts, glitter
  const softCv = document.createElement('canvas'); softCv.width = softCv.height = 64;
  { const g = softCv.getContext('2d'), q = g.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(0.25, 'rgba(255,255,255,.42)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); }
  const softTex = new THREE.CanvasTexture(softCv);
  const haloMat = new THREE.PointsMaterial({ map: softTex, size: 3.0, vertexColors: true, ...add }), haloGeo = new THREE.BufferGeometry();
  haloGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(halos.length * 3), 3)); haloGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(halos.length * 3), 3));
  const halo = new THREE.Points(haloGeo, haloMat); halo.frustumCulled = false; halo.renderOrder = 2; group.add(halo);
  const poolMat = new THREE.MeshBasicMaterial({ map: softTex, vertexColors: true, ...add });
  const pools = (() => {
    const list = [], spot = (x, y, z, rx, rz, c, ry = 0) => { const g = new THREE.PlaneGeometry(rx * 2, rz * 2).toNonIndexed(); paint(g, () => C(c)); list.push(g.rotateX(-Math.PI / 2).rotateY(ry).translate(x, y, z)); };
    spot(PUB.x - 2.6, 0.24, PUB.z + 6.2, 5.5, 3.6, '#a86a2a', PUBRY); spot(CAVE.x + 3.4, 0.24, CAVE.z + 6.0, 5.2, 4.2, '#7a3aa8', caveRY); spot(FIRE[0], FIRE[1] + 0.55, FIRE[2], 3.2, 2.6, '#a85a22');
    for (const S of ships) { spot(S.x + Math.cos(S.ry) * S.side * 3.6, 0.24, S.z - Math.sin(S.ry) * S.side * 3.6, 3.2, 7, '#7a5226', S.ry); }
    spot(PERCH.x - 1.2, 0.24, PERCH.z + 2.2, 2.2, 1.6, '#7a5226');
    const m = mk(mergeGeometries(list), poolMat, false); m.renderOrder = 1; return m;
  })();
  const ghostMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
  B.ghost = batch((() => {
    const n = 10, YS = [0, 0.35, 0.8, 1.2, 1.5, 1.68], RS = [0.62, 0.52, 0.46, 0.42, 0.27, 0.01], pos = [], P = (i, j) => { const a = (j / n) * TAU, y = i ? YS[i] : (j % 2 ? 0.12 : -0.12); return [Math.cos(a) * RS[i], y, Math.sin(a) * RS[i]]; };
    for (let i = 0; i < 5; i++) for (let j = 0; j < n; j++) quad(pos, P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j));
    return lean([raw(pos, (c) => C('#7fd8e8').lerp(C('#eafcff'), clamp01(c.y / 1.3))), ...[-1, 1].flatMap((s) => [bit('#2a4a6a', 0.07, 0.11, 0.05, s * 0.16, 1.22, 0.37), bit('#ffc0d8', 0.07, 0.04, 0.04, s * 0.27, 1.06, 0.34), bit('#c8f4ff', 0.12, 0.12, 0.2, s * 0.55, 0.85, 0.2)]), bit('#2a4a6a', 0.09, 0.06, 0.05, 0, 1.0, 0.41)]);
  })(), ghostMat);
  const ghosts = [0, 1, 2].map((i) => { const n = node(rig); put(B.ghost, n, 0, 0, 0, ['#ffffff', '#ffe0f4', '#e4ffe0'][i]); return { i, n, whee: 0 }; });
  const GL = 44, glintMat = new THREE.MeshBasicMaterial({ ...add }), glints = new THREE.Mesh(raw(new Array(GL * 18).fill(0)), glintMat), glintAt = Array.from({ length: GL }, (_, i) => [6 + Math.pow(i / GL, 1.6) * 210, (rand() - 0.5) * 2, rand() * 9]);
  glints.frustumCulled = false; glints.renderOrder = 1; group.add(glints);

  const clouds = (() => {
    const g = [];
    for (const [a, d, y, s] of [[-52, 280, 66, 1.1], [-96, 300, 84, 0.8], [20, 270, 62, 1.1], [80, 280, 70, 1.0], [140, 270, 60, 1.2], [196, 280, 70, 0.9]]) for (const [dx, dy, r, h] of [[0, 0, 22, 8], [-19, -1.5, 14, 5], [16, 1.5, 15, 7], [30, -2, 9, 3.6]]) {
      const b = new THREE.IcosahedronGeometry(1, 1), p = b.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, Math.max(p.getY(i), -0.4));
      g.push(prep(b, C('#ffffff')).scale(r * s, h * s, r * 0.6 * s).translate(dx * s, y + dy * s, -d).rotateY(-(a + 90) * RAD));
    }
    return mk(mergeGeometries(g), cloudsMat, false);
  })();

  // Everything still goes into three meshes
  const landMesh = mk(lean(land), landMat, false, true), stillMesh = mk(lean(solids), propMat, true, true), farMesh = mk(lean(far), farMat, false, false);
  function makeSparks(max) { // flecks of spray, custard and confetti: one mesh, only as long as it needs to be
    const CX = [1, -1, 0, 0, 0, 0], CY = [0, 0, 1, -1, 0, 0], CZ = [0, 0, 0, 0, 1, -1], F = [0, 2, 4, 4, 2, 1, 1, 2, 5, 5, 2, 0, 4, 3, 0, 1, 3, 4, 5, 3, 1, 0, 3, 5], idx = [];
    for (let i = 0; i < max; i++) for (const f of F) idx.push(i * 6 + f);
    const g = new THREE.BufferGeometry(), P = new THREE.BufferAttribute(new Float32Array(max * 18), 3).setUsage(THREE.DynamicDrawUsage), K = new THREE.BufferAttribute(new Float32Array(max * 18), 3).setUsage(THREE.DynamicDrawUsage), mat = new THREE.MeshBasicMaterial({ vertexColors: true });
    g.setAttribute('position', P); g.setAttribute('color', K); g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1)); g.setDrawRange(0, 0);
    const m = mk(g, mat, false), pool = Array.from({ length: max }, () => ({ life: 0, age: 0 })), known = new Map(); let next = 0; m.frustumCulled = false; m.visible = false;
    const tint = (c) => { if (c.isColor) return c; let k = known.get(c); if (!k) known.set(c, k = C(c)); return k; };
    function emit(n, x, y, z, o) {
      for (let i = 0; i < n; i++) {
        const p = pool[next++ % max], a = Math.random() * TAU, s = o.speed * (0.4 + Math.random() * 0.6), j = o.jitter || 0;
        p.vx = Math.cos(a) * s; p.vz = Math.sin(a) * s; p.vy = (o.up || 0) * (0.6 + Math.random() * 0.4);
        if (o.sphere) { const u = Math.random() * 2 - 1, q = Math.sqrt(1 - u * u); p.vx = Math.cos(a) * q * o.speed; p.vz = Math.sin(a) * q * o.speed; p.vy = u * o.speed; }
        p.x = x + (Math.random() - 0.5) * j; p.y = y + (o.flat ? 0 : (Math.random() - 0.5) * j); p.z = z + (Math.random() - 0.5) * j; p.g = o.g === undefined ? 9 : o.g; p.drag = o.drag || 0; p.size = o.size * (0.6 + Math.random() * 0.8); p.age = 0; p.life = o.life * (0.7 + Math.random() * 0.6); p.c = tint(Array.isArray(o.color) ? o.color[Math.floor(Math.random() * o.color.length)] : o.color);
      }
    }
    function step(dt) {
      let n = 0; const a = P.array, k = K.array;
      for (const p of pool) {
        if (p.age >= p.life) continue; p.age += dt; if (p.age >= p.life) continue;
        const f = Math.exp(-p.drag * dt); p.vy -= p.g * dt; p.vx *= f; p.vy *= f; p.vz *= f; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; const s = p.size * (1 - (p.age / p.life) ** 2);
        for (let q = 0, o = n * 18; q < 6; q++, o += 3) { a[o] = p.x + CX[q] * s; a[o + 1] = p.y + CY[q] * s; a[o + 2] = p.z + CZ[q] * s; k[o] = p.c.r; k[o + 1] = p.c.g; k[o + 2] = p.c.b; } n++;
      }
      g.setDrawRange(0, n * 24); m.visible = n > 0; if (n) { P.needsUpdate = true; K.needsUpdate = true; }
    }
    return { emit, step, mesh: m };
  }
  const fx = makeSparks(230), hot = makeSparks(200); // hot: things that keep their colour at night

  // ---------------------------------------------------------- goings-on
  const sched = makeScheduler(), idle = makeScheduler(); // sched: things you asked for (holds the camera); idle: small talk
  let isNight = false, lampK = 0, gemK = 1, ghostK = 0, pathK = 0, rough = 0, now = 0, frame = 0;
  const SPRAY = ['#ffffff', '#c8fff4', '#7fe8dc'], CUSTARD = ['#fff0b0', '#ffe07a', '#fffbe8'], PARTY = ['#ff5aa8', '#ffd84a', '#5affb0', '#4ad8ff', '#ff8a4a', '#c89aff'], STARS = ['#ffe27a', '#ffffff', '#ffc23a'], GOLD = ['#ffd24a', '#fff0a0', '#ffb02e'];
  const splash = (x, z, n = 16, v = 3.6) => { fx.emit(n, x, 0.15, z, { color: SPRAY, speed: v * 0.45, up: v, size: 0.16, life: 0.9, g: 8, jitter: 0.5, flat: true }); fx.emit(6, x, 0.12, z, { color: '#ffffff', speed: v * 0.8, up: 0.3, size: 0.2, life: 0.6, g: 0.5, drag: 2, flat: true }); };
  const worldOf = (o, x, y, z, out) => o.localToWorld(out.set(x, y, z));

  // Where a shot can land on a ship, in that ship's space, and what it finds there
  const MARKS = [[0, 5.0, -3.6, 'captain'], [0, 6.7, 0.35, 'sail'], [0.4, 3.2, 1.2, 'gunner'], [0, 5.6, 3.9, 'sail'], [1.0, 1.2, 1.5, 'hull']];
  function fire(S, k, kind, loud, mark = Math.floor(Math.random() * MARKS.length)) { // kind: 0 coconut, 1 custard pie, 2 confetti
    const s = shots.find((o) => !o.on); if (!s) return;
    const M = S.mortars[k], E = ships[1 - S.i], T = 1.45 + Math.random() * 0.25; M.kick = 1; S.kick = Math.min(1, S.kick + 0.45);
    M.b.updateWorldMatrix(true, false); worldOf(M.b, 0, 1.2, 0, s.p); const m = MARKS[mark], x = (m[3] === 'hull' ? E.side * 2.3 : m[0]); worldOf(E.node, x, m[1], m[2], s.to);
    s.v.copy(s.to).sub(s.p).divideScalar(T); s.v.y += 0.5 * 9 * T; Object.assign(s, { on: true, t: 0, T, kind, E, mark, loud, wet: false }); hide(s.n, false); hide(s.ball, kind === 1); hide(s.pie, kind !== 1);
    recolour(s.ball, C(kind === 2 ? PARTY[Math.floor(Math.random() * 6)] : '#8a5a34')); s.n.position.copy(s.p);
    audio.play('pi_foomp', s.p, loud, 0.92 + k * 0.08); fx.emit(loud > 0.6 ? 12 : 7, s.p.x, s.p.y, s.p.z, { color: ['#ffffff', '#e8e4f0', '#d8d0e4'], speed: 1.3, up: 1.4, size: 0.42, life: 0.9, g: -0.6, drag: 1.6, jitter: 0.4 });
    S.crew.forEach((c) => { if (c === gunners[S.i]) c.ears = 0.8; });
  }
  function land1(s) {
    const E = s.E, m = MARKS[s.mark], p = s.n.position; E.kick = Math.min(1, E.kick + 0.35);
    if (s.kind === 2) { hot.emit(s.loud > 0.6 ? 34 : 18, p.x, p.y, p.z, { color: PARTY, speed: 4.2, sphere: true, size: 0.13, life: 1.9, g: 2.6, drag: 1.7 }); audio.play('pi_pop', p, s.loud); s.on = false; hide(s.n); if (E.crew) E.cheer = Math.max(E.cheer, 1.2); return; }
    if (m[3] === 'captain') { captains[E.i].pied = 3.4; captains[E.i].pop = Math.max(captains[E.i].pop, 1); }
    if (s.kind === 1) {
      const o = E.splats.reduce((a, b) => (b.age > a.age ? b : a)); o.age = 0; o.at = m[3] === 'captain' ? [0, 5.05, S0(E)] : m[3] === 'hull' ? [E.side * 2.42, 1.4, m[2]] : [E.side * 0.55, m[1], m[2] + 0.75]; o.ry = m[3] === 'captain' ? 0 : E.side * Math.PI / 2; o.big = m[3] === 'captain' ? 0.36 : 0.85; o.on = m[3] === 'captain';
      fx.emit(16, p.x, p.y, p.z, { color: CUSTARD, speed: 2.8, up: 2, size: 0.17, life: 0.9, g: 8 }); audio.play('pi_splat', p, s.loud); s.on = false; hide(s.n); return;
    }
    hot.emit(8, p.x, p.y, p.z, { color: STARS, speed: 2.6, sphere: true, size: 0.13, life: 0.6, g: 0, drag: 2 }); audio.play('pi_bonk', p, s.loud);
    s.p.copy(p); s.v.set((Math.random() - 0.5) * 3, 5, E.i ? 4.2 : 4.6); s.t = 0; s.T = 9; s.wet = true; // bounces off, into the sea
  }
  const S0 = (E) => (E.i ? -3.42 : -3.62);
  function stepShots(dt) {
    for (const s of shots) {
      if (!s.on) continue;
      s.t += dt; const n = s.n; n.position.set(s.p.x + s.v.x * s.t, s.p.y + s.v.y * s.t - 4.5 * s.t * s.t, s.p.z + s.v.z * s.t); n.rotation.set(s.t * 5, s.t * 2, 0);
      if (s.wet) { if (n.position.y < 0) { splash(n.position.x, n.position.z, 12, 3); audio.play('pi_plop', n.position, s.loud * 0.7); s.on = false; hide(n); } } else if (s.t >= s.T) { n.position.copy(s.to); land1(s); }
      else if (s.kind === 2 && frame % 3 === 0) hot.emit(1, n.position.x, n.position.y, n.position.z, { color: PARTY, speed: 0.4, size: 0.09, life: 0.6, g: 1 });
    }
    for (const S of ships) for (const o of S.splats) { if (o.age > 9) { if (o.age < 90) { hide(o.o); o.age = 99; } continue; } o.age += dt; const g = Math.min(1, o.age * 9), f = 1 - smoothstep(4.5, 6, o.age); o.o.position.set(o.at[0], o.at[1] - Math.max(0, o.age - 1) * (o.on ? 0.05 : 0.22), o.at[2]); o.o.rotation.set(0, o.ry, o.age * 0.03 + o.at[2]); o.o.scale.setScalar(Math.max(TINY, o.big * g * f)); }
  }
  function broadside(i) { // the whole deck lets fly
    const S = ships[i], n = S.volleys = (S.volleys || 0) + 1, kinds = [[1, 0, 1], [2, 2, 2], [0, 1, 0], [1, 1, 1]][n % 4];
    audio.play('pi_aye' + i, S.node.position, 0.9); S.cheer = 2.6; ships[1 - i].duck = 1;
    kinds.forEach((kind, k) => sched.play(`shot${i}${k}${n}`, 0.35 + k * 0.32, () => {}, () => fire(S, k, kind, 1, kind === 1 && k === 0 ? 0 : (k * 2 + n) % 5)));
    sched.play('volley' + i, 3.4, () => {}, () => { ships[1 - i].cheer = 1.4; });
  }

  // Sails: the Biscuit fills hers like a balloon and floats off; the Gherkin flaps hers like wings and hops
  function sails(i) {
    const S = ships[i], p = S.node.position;
    if (sched.has('sail' + i)) return;
    if (!i) { audio.play('pi_blow', p); sched.play('sail0', 6.4, (k, t) => { const up = smoothstep(0.6, 2.6, t) * (1 - smoothstep(4.3, 5.4, t)); S.puff = 1 + 1.25 * smoothstep(0, 1.5, t) * (1 - smoothstep(4.0, 5.2, t)); S.lift = up * 3.4 + Math.sin(t * 2.4) * 0.16 * up; S.luff = t > 4.1 && t < 5.4 ? 0.22 : 0; S.spin = Math.sin(t * 1.1) * 0.09 * up; if (t > 0.8 && t < 5.4 && Math.random() < 0.35) fx.emit(1, p.x + (Math.random() - 0.5) * 8, p.y - 0.3, p.z + (Math.random() - 0.5) * 4, { color: SPRAY, speed: 0.4, up: 0, size: 0.13, life: 0.9 }); if (t > 5.3 && !S.sploosh) { S.sploosh = true; landing(S); } }, () => { S.sploosh = false; S.lift = S.spin = S.luff = 0; S.puff = 1; }); }
    else { audio.play('pi_flap', p); let n = 0; sched.play('sail1', 4.6, (k, t) => { const q = clamp01(t / 4.2) * 4, h = q % 1; S.puff = q < 4 ? Math.cos(h * TAU) * 2.0 : 1; S.lift = q < 4 ? arc(h) * [0.8, 1.4, 2.2, 1.1][Math.floor(q)] : 0; S.spin = q < 4 ? Math.sin(q * Math.PI) * 0.07 : 0; if (Math.floor(q) > n) { n = Math.floor(q); landing(S, n === 4 ? 1 : 0.55); } }, () => { S.lift = S.spin = 0; S.puff = 1; }); }
    S.cheer = 4;
  }
  function landing(S, k = 1) { for (let j = 0; j < 8; j++) { const a = (j / 8) * TAU, x = Math.cos(a) * 3, z = Math.sin(a) * 6.4; worldOf(S.node, x, 0, z, wq); splash(wq.x, wq.z, Math.round(7 * k), 4.6 * k); } audio.play('pi_sploosh', S.node.position, 0.6 + 0.4 * k); rough = Math.max(rough, k); S.kick = 1; }

  const RANTS = [['BISCUITS!', 'TEA TIME!', 'MY HAT!', 'WHO THREW THAT?'], ['GHERKINS!', 'HOW RUDE!', 'PICKLE THEM!', 'MIND THE PAINT!']];
  function rant(i) { const m = captains[i]; m.n = (m.n || 0) + 1; m.talk = 2.2; m.pop = 1; audio.play('pi_cap' + i, ships[i].node.position); say(RANTS[i][m.n % 4], m.head, 2.0, 2.2, 1.2); const o = captains[1 - i]; sched.play('reply' + i, 1.9, () => {}, () => { o.talk = 1; audio.play('pi_cap' + (1 - i), ships[1 - i].node.position, 0.5, 1.1); }); }

  // The kraken's act
  const act = { on: 0, t: 0, face: 0, bases: Array.from({ length: ARMS }, () => [0, 0]) };
  function kraken() {
    if (act.on) return kiss();
    act.on = 1; act.t = 0; act.face = Math.max(-0.9, Math.min(0.9, turn(0, Math.atan2(camera.position.x - KRAKEN.x, camera.position.z - KRAKEN.z)))); if (Math.abs(turn(0, Math.atan2(camera.position.x - KRAKEN.x, camera.position.z - KRAKEN.z))) > 2.2) act.face += Math.PI;
    audio.play('pi_rise', kr.position); audio.play('pi_juggle', kr.position);
    sched.play('kraken', 14.5, (k, t) => { act.t = t; }, () => { act.on = 0; act.t = 0; for (const o of toys) hide(o); });
    for (const S of ships) S.cheer = 9; idle.play('tickle', 7.2, () => {}, () => { for (const S of ships) audio.play('pi_giggle', S.node.position, 0.8, S.i ? 1.15 : 0.95); });
  }
  function kiss() { hot.emit(12, kr.position.x, kr.position.y + 3, kr.position.z + 2, { color: ['#ff7ab0', '#ffb0d0', '#ff5a8a'], speed: 1.4, up: 2.4, size: 0.2, life: 1.6, g: -0.6, drag: 0.8, jitter: 1.4 }); audio.play('pi_kiss', kr.position); act.wink = 1; }
  let look = 0, peekT = 0;
  function poseKraken(dt, t) {
    const T = act.t, on = act.on, up = on ? smoothstep(0.7, 2.4, T) * (1 - smoothstep(12.6, 14.3, T)) : 0, bow = on ? arc((T - 10.8) / 1.6) : 0, beat = Math.abs(Math.sin(t * 5.2));
    const camA = Math.atan2(camera.position.x - kr.position.x, camera.position.z - kr.position.z), want = on ? act.face : camA; look += turn(look, want) * Math.min(1, dt * 1.4);
    peekT += dt; const peek = 0.5 + 0.5 * Math.sin(peekT * 0.42), idleY = lerp(-0.75, 0.0, smoothstep(0.1, 0.5, peek)), sway = Math.sin(t * 2.6) * 0.07 * up;
    kr.position.set(KRAKEN.x, lerp(idleY, 1.35, up) + swell(KRAKEN.x, KRAKEN.z, t) + beat * 0.12 * up * sing2, KRAKEN.z); kr.rotation.set(bow * 0.5 + (sing > 0 ? 0.05 * Math.sin(beatAt * Math.PI) : 0), look, sway + (sing > 0 ? Math.sin(beatAt * Math.PI) * 0.12 * sing : 0));
    const blink = act.wink > 0 ? 0 : (t * 0.21) % 1 > 0.965 ? 1 : 0; act.wink = Math.max(0, (act.wink || 0) - dt * 0.8);
    for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, l = Math.max(blink, act.wink > 0 && i ? 1 : 0), gx = on ? Math.sin(T * 5.4) * 0.16 : Math.sin(t * 0.7) * 0.14, gy = on && T > 3 && T < 10 ? 0.16 : 0.02; kPup[i].position.set(s * 0.92 + gx, 0.95 + gy, 2.27); kLid[i].position.y = lerp(1.74, 0.98, l); kLid[i].userData.s[1] = lerp(0.24, 0.8, l); }
    const doff = on ? smoothstep(10.6, 11.1, T) * (1 - smoothstep(12.0, 12.5, T)) : 0; kHat.position.set(0, 2.42 + doff * 2.2 + beat * 0.06 * up, -0.15 * (1 - doff)); kHat.rotation.set(-0.1 + doff * 0.4, 0, doff * 0.3 + Math.sin(t * 1.3) * 0.03);
    for (const o of arms) { // 0,1 juggle; 2,3 tickle the ships; 4,5 wave at the back
      const i = o.i, s = i % 2 ? 1 : -1, r = on ? smoothstep(0.9 + i * 0.18, 2.6 + i * 0.18, T) * (1 - smoothstep(12.2 + (i === 5 ? 1.1 : 0), 13.4 + (i === 5 ? 1.0 : 0), T)) : 0; let f = look;
      if (i < 2) { o.x = kr.position.x + Math.cos(f) * s * 3.7 + Math.sin(f) * 1.2; o.z = kr.position.z - Math.sin(f) * s * 3.7 + Math.cos(f) * 1.2; o.az = f + s * 0.5; o.len = 8.0; o.rise = r; o.bend = 0.45 + Math.sin(T * 5.6 + i * Math.PI) * 0.12; o.curl = -1.5; o.wob = 0.1; }
      else if (i < 4) { const S = ships[i - 2], x = S.side * 4.9, z = 1.0; o.x = S.x + Math.cos(S.ry) * x + Math.sin(S.ry) * z; o.z = S.z - Math.sin(S.ry) * x + Math.cos(S.ry) * z; o.az = S.ry - S.side * Math.PI / 2; const g = on ? smoothstep(4.2, 5.4, T) * (1 - smoothstep(10.2, 11.2, T)) : 0; o.len = 7.0; o.rise = r; o.bend = lerp(0.15, 1.0, g); o.curl = lerp(1.2, 1.0 + Math.sin(t * 13) * 0.55, g); o.wob = lerp(0.22, 0.05, g); S.giggle = Math.max(S.giggle * Math.exp(-dt * 3), g); }
      else { o.x = kr.position.x + Math.cos(f) * s * lerp(3.5, 5.2, r) - Math.sin(f) * 1.6; o.z = kr.position.z - Math.sin(f) * s * lerp(3.5, 5.2, r) - Math.cos(f) * 1.6; o.az = f - s * 1.4; o.len = 9.4; const idleTip = 0.36 + 0.07 * Math.sin(t * 0.8 + i * 2); o.rise = Math.max(r, idleTip); o.bend = -0.5 * r + Math.sin(t * (r > 0.2 ? 4 : 1.1) + i) * lerp(0.2, 0.35, r); o.curl = lerp(-1.1, -1.9, r); o.wob = 0.24 + 0.12 * r; }
      if (sing > 0 && !on) o.rise = Math.max(o.rise, 0.42 * sing);
      poseArm(o, t);
    }
    armMesh.geometry.attributes.position.needsUpdate = true;
    if (on) { // what goes up
      const A = arms[0].tip, Z = arms[1].tip, live = T > 2.9 && T < 10.6;
      for (let q = 0; q < 4; q++) { const o = toys[q], u = (T * 0.52 + q / 4) % 1, hi = u < 0.5, v = hi ? u * 2 : u * 2 - 1, a = hi ? A : Z, b = hi ? Z : A, k = smoothstep(2.9 + q * 0.4, 3.2 + q * 0.4, T); if (!live) { if (o.scale.x > 0.5) { splash(o.position.x, o.position.z, 10, 3); hide(o); } continue; } o.scale.setScalar(Math.max(TINY, k)); o.position.set(lerp(a.x, b.x, v), lerp(a.y, b.y, v) + 0.4 + arc(v) * (hi ? 3.6 : 1.3), lerp(a.z, b.z, v)); o.rotation.set(T * 4 + q, q, T * 3); }
      if (T < 2.8 || T > 12.4) { if (Math.random() < dt * 26) { const a = Math.random() * TAU, d = 2.6 + Math.random() * 2; fx.emit(3, kr.position.x + Math.cos(a) * d, 0.1, kr.position.z + Math.sin(a) * d, { color: SPRAY, speed: 0.8, up: 2.2, size: 0.17, life: 0.8, g: 6, flat: true }); } rough = Math.max(rough, 0.6); }
      if (T > 10.7 && !act.boom) { act.boom = true; hot.emit(70, kr.position.x, 8, kr.position.z, { color: PARTY, speed: 7, sphere: true, size: 0.16, life: 2.4, g: 2.6, drag: 1.4 }); audio.play('pi_pop', kr.position, 1, 0.8); for (const S of ships) S.cheer = 3; } if (T < 1) act.boom = false;
      else if (T > 1 && T < 2.6 && Math.random() < dt * 14) for (const o of arms) splash(o.x, o.z, 2, 2.4);
    }
  }

  // The shanty: twelve eighths to the bar line, and everybody in time
  const BEAT = 0.42, SONG = 11.4; let sing = 0, sing2 = 0, beatAt = 0;
  function shanty() {
    if (sched.has('shanty')) { hot.emit(10, pub.position.x, 11, pub.position.z, { color: PARTY, speed: 2, up: 3, size: 0.15, life: 1.4, g: 2 }); audio.play('pi_ladle', pub.position); return; }
    audio.play('pi_shanty', null, 1);
    sched.play('shanty', SONG, (k, t) => { sing = smoothstep(0, 0.5, t) * (1 - smoothstep(SONG - 1, SONG - 0.1, t)); const b = Math.floor(t / BEAT); beatAt = t / BEAT;
      if (b !== shanty.b) { shanty.b = b; const at = [[pub.position.x, 11.4, pub.position.z + 0.6], [ships[0].x, 11, ships[0].z], [KRAKEN.x, 5.5, KRAKEN.z], [ships[1].x, 11, ships[1].z]][b % 4]; hot.emit(9, ...at, { color: PARTY, speed: 1.8, up: 3.4, size: 0.16, life: 1.3, g: 3, jitter: 0.6 }); if (b % 2) for (const L of lamps) L.o.scale.setScalar(1.35); else for (const L of lamps) L.o.scale.setScalar(L.string && lampK < 0.5 ? 0.7 : 1); } }, () => { sing = 0; beatAt = 0; lampWas = -1; for (const L of lamps) L.o.scale.setScalar(1); pub.scale.set(1, 1, 1); for (const S of ships) { S.cheer = 2.4; hot.emit(40, S.x, 12.5, S.z, { color: PARTY, speed: 6, sphere: true, size: 0.16, life: 2, g: 2.4, drag: 1.4 }); } audio.play('pi_pop', null, 0.9, 0.8); say('ENCORE!', cook.head, 1.6, 1.8, 1.2); });
  }

  // The dig
  let digs = 0; const crabKing = crabs[1];
  function treasure() {
    if (sched.has('dig')) return;
    const what = digs++ % 4, p = chest.position; let done = false; audio.play('pi_dig', p); chest.visible = true; crabKing.king = 0;
    sched.play('dig', 8.4, (k, t) => {
      if (t < 1.5) { chest.position.y = digY - 1.3; if (Math.random() < 0.7) fx.emit(2, DIG.x, digY + 0.2, DIG.z, { color: ['#e8c274', '#d9b066', '#8a6238'], speed: 1.8, up: 4.2, size: 0.17, life: 0.9, g: 9 }); return; }
      const e = smoothstep(1.5, 2.1, t) * (1 - smoothstep(7.4, 8.3, t)); chest.position.y = lerp(digY - 1.3, digY - 0.02, e) + arc((t - 1.5) / 0.7) * 0.7; chest.rotation.z = t < 2.9 ? Math.sin(t * 34) * 0.05 * smoothstep(2.1, 2.4, t) : 0; const op = smoothstep(2.8, 3.1, t) * (1 - smoothstep(6.8, 7.3, t)); lid.rotation.x = -op * 1.9; chest.scale.setScalar(1 + 0.12 * arc((t - 2.75) / 0.4));
      if (t > 2.8 && !done) {
        done = true; digger.cheer = 3; audio.play('pi_tada', p);
        if (what === 1) { digger.pied = 3; hot.emit(6, p.x, p.y + 1, p.z, { color: STARS, speed: 2, up: 2, size: 0.12, life: 0.7 }); } if (what === 2) crabKing.king = 1; if (what === 3) say('I.O.U. 1 TREASURE', chest, 3.0, 3.2, 1.35);
      }
      if (what === 0 && t > 2.8 && t < 5.8 && frame % 2) hot.emit(2, p.x, p.y + 0.9, p.z, { color: GOLD, speed: 1.9, up: 7.5, size: 0.17, life: 1.5, g: 9 });
      if (what === 1 && t > 2.8) { const q = clamp01((t - 2.8) / 0.45); pieGag(q, t); }
      if (what === 2) { const c = smoothstep(2.9, 3.2, t) * (1 - smoothstep(6.4, 6.8, t)); crabKing.king = c; crabKing.n.position.set(p.x, p.y + 0.55 + c * 0.55 + Math.abs(Math.sin(t * 8)) * 0.22 * c, p.z); crabKing.n.rotation.set(0, -0.2 + Math.sin(t * 4) * 0.5, Math.sin(t * 8) * 0.2); }
    }, () => { chest.visible = false; chest.position.y = digY - 1.3; lid.rotation.x = 0; crabKing.king = 0; hide(kingHat); hide(digPie); });
  }
  const digPie = put(B.pie, rig, 0, 0, 0, '#ffffff', [1, 1, 1]), kingHat = put(B.hat, crabs[1].n, 0, 0.42, -0.02, '#ffd24a', [0.6, 0.6, 0.6]); hide(digPie); hide(kingHat);
  function pieGag(q, t) { worldOf(digger.head, 0, 0.28, 0.42, wq); if (q < 1) { hide(digPie, false); digPie.position.set(lerp(chest.position.x, wq.x, q), lerp(chest.position.y + 0.8, wq.y, q) + arc(q) * 1.3, lerp(chest.position.z, wq.z, q)); digPie.rotation.set(0, 0, q * 5); if (q > 0.85 && !digPie.hit) { digPie.hit = true; audio.play('pi_splat', wq); fx.emit(18, wq.x, wq.y, wq.z, { color: CUSTARD, speed: 2.6, up: 2, size: 0.16, life: 0.9 }); } } else { digPie.position.copy(wq); worldOf(digger.head, 0, 0.28, 2, wp); digPie.lookAt(wp); digPie.rotateX(Math.PI / 2); digPie.position.y -= Math.max(0, t - 5) * 0.5; if (t > 6.2) { hide(digPie); digPie.hit = false; } } }

  // The parrot repeats whatever you did last
  const ECHO = { pi_ship0: 'FOOMP!', pi_ship1: 'FOOMP!', pi_sails0: 'PFFFT!', pi_sails1: 'FLAP FLAP!', pi_captain0: 'BISCUITS!', pi_captain1: 'HOW RUDE!', pi_kraken: 'NICE HAT!', pi_treasure: 'DIG! DIG!', pi_tavern: 'LA LA LAAA!', pi_cave: 'SHINY!', pi_rowboat: 'ROW FASTER!', pi_sharks: 'SO ELEGANT!', pi_bottle: 'YOU HAVE MAIL!', pi_barrel: 'I SAW YOU!', pi_palm: 'WOBBLE!', pi_crab: 'SNIP SNIP!', pi_gull: 'SHOW-OFF!', pi_ghosts: 'BOO! TEE HEE!', pi_sea: 'SPLOOSH!', pi_cliff: 'HELLO-LO-LO!', pi_lookout: 'LAND? WHERE?', pi_swinger: 'WHEEE!', pi_swabber: 'SLIPPERY!', pi_pulley: 'UP! NO, DOWN!', pi_sky: 'OOOOH!' };
  const HEARD = { pi_ship0: 'pi_foomp', pi_ship1: 'pi_foomp', pi_sails0: 'pi_blow', pi_sails1: 'pi_flap', pi_captain0: 'pi_cap0', pi_captain1: 'pi_cap1', pi_kraken: 'pi_kiss', pi_treasure: 'pi_dig', pi_tavern: 'pi_ladle', pi_cave: 'pi_gem', pi_rowboat: 'pi_row', pi_sharks: 'pi_shark', pi_bottle: 'pi_cork', pi_barrel: 'pi_knock', pi_palm: 'pi_boing', pi_crab: 'pi_snip', pi_gull: 'pi_gull', pi_ghosts: 'pi_ghost', pi_sea: 'pi_plop', pi_cliff: 'pi_echo', pi_lookout: 'pi_boing', pi_swinger: 'pi_whee', pi_swabber: 'pi_slip', pi_pulley: 'pi_boing', pi_sky: 'pi_pop' };
  let lastTap = '', tapsSince = 0, squawk = 0, chatIn = 12; const CHAT = ['PARDON?', 'WHO SAID THAT?', 'I HEARD THAT!', 'LOVELY WEATHER!', 'ANY CRACKERS?'];
  function parrotSays() {
    squawk = 1; audio.play('pi_squawk', parrot.position, 0.8); const w = lastTap;
    if (w) { say(ECHO[w], pHead, 1.9, 2.4, 1.15); idle.play('mimic', 0.55, () => {}, () => { squawk = 1; audio.play(HEARD[w], parrot.position, 0.6, 1.65); }); } else say('PARDON?', pHead, 1.9, 2, 1.15);
  }

  const NOTES = [60, 62, 64, 67, 69, 72, 74, 76];
  let caveN = 0;
  function caveGems() { // a run up the crystals, and somebody at home
    const n = caveN++, order = n % 2 ? [7, 5, 6, 4, 3, 1, 2, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
    sched.play('gems' + n, 2.6, (k, t) => { const i = Math.floor(t / 0.2); if (i < 8 && cave.userData.i !== n * 10 + i) { cave.userData.i = n * 10 + i; const G = gems[order[i]]; G.hot = 1; gems[8 + (i % 6)].hot = 1; audio.play('pi_gem', cave.position, 0.9, Math.pow(2, (NOTES[order[i]] - 60) / 12)); G.o.getWorldPosition(wq); hot.emit(6, wq.x, wq.y + 0.5, wq.z, { color: [G.c, '#ffffff'], speed: 0.8, up: 2.2, size: 0.1, life: 1.3, g: -0.4, drag: 0.7 }); } });
    for (const e of cEyes) e.pop = 1; if (n % 3 === 2) say('MIND THE JAM!', cave, 5.6, 2.4, 1.3);
  }
  const LETTERS = [['Dear Mum,', 'it is wet', 'here. Send', 'socks.'], ['HELP!', 'We are out', 'of custard.'], ['X marks', 'the spot.', 'No, the', 'other spot.'], ['You have', 'won a', 'FREE', 'barnacle!'], ['Please', 'return this', 'bottle to', 'the sea.']]; let letter = 0;
  function openBottle() { if (sched.has('mail')) return; writeScroll(LETTERS[letter++ % LETTERS.length]); audio.play('pi_cork', bottle.position); fx.emit(8, bottle.position.x, 0.9, bottle.position.z, { color: '#ffffff', speed: 1, up: 3, size: 0.12, life: 0.7 }); sched.play('mail', 5.2, (k, t) => { const e = smoothstep(0.15, 0.7, t) * (1 - smoothstep(4.5, 5.1, t)), w = 0.25 + 0.75 * smoothstep(0.5, 1.0, t) * (1 - smoothstep(4.3, 4.7, t)); scroll.visible = e > 0.01; const s = 4.3 * e; scroll.scale.set(s, s * w, 1); scroll.position.set(bottle.position.x, 0.8 + e * 2.3, bottle.position.z); cork.position.set(0, arc(t / 1.4) * 2.6, 0.98 + arc(t / 1.4) * 0.5); }, () => { scroll.visible = false; cork.position.set(0, 0, 0.98); }); }
  function barrelGag(o) { if (o.i === 0) { if (!sched.play('stow', 3.6, (k, t) => { stow.up = smoothstep(0.2, 0.5, t) * (1 - smoothstep(3.0, 3.3, t)); if (t < 0.4) o.b.rotation.y = t * 9; })) return; audio.play('pi_knock', o.n.position); say(['SHHH!', 'NOBODY HERE!', 'JUST A BARREL!'][(o.count = (o.count || 0) + 1) % 3], stow.head, 1.7, 2.6, 1.15); } else { o.hop = 1; audio.play('pi_knock', o.n.position); splash(o.x, o.z, 12, 3); } }
  function row() { boat.go = 3.6; audio.play('pi_row', boat.position); for (const s of sharks) s.wait = 0; bossy.cheer = 3; }
  function sharkBallet() { let ok = false; sharks.forEach((s) => { if (sched.play('shark' + s.i, 1.6 + s.i * 0.28, (k, t) => { const u = clamp01((t - s.i * 0.28) / 1.6); s.leap = u; if (u > 0.08 && !s.out) { s.out = 1; splash(s.n.position.x, s.n.position.z, 12, 4); } if (u > 0.93 && s.out === 1) { s.out = 2; splash(s.n.position.x, s.n.position.z, 16, 4.4); } }, () => { s.leap = 0; s.out = 0; })) ok = true; }); if (ok) audio.play('pi_shark', sharks[0].n.position); }
  function letGo() { if (sched.has('swing')) return; swinger.fly = 0; audio.play('pi_whee', ships[0].node.position); sched.play('swing', 3.9, (k, t) => { swinger.fly = t; }, () => { swinger.fly = -1; }); }
  swinger.fly = -1;
  const skid = () => { if (sched.play('slip', 3.0, (k, t) => { swabber.slip = t; }, () => { swabber.slip = -1; })) audio.play('pi_slip', ships[0].node.position); }; swabber.slip = -1;
  const yoyo = () => { if (sched.play('yoyo', 3.6, (k, t) => { pullers.yo = t; }, () => { pullers.yo = 0; })) audio.play('pi_yoyo', ships[1].node.position); }; pullers.yo = 0;
  const spy = (i) => { const m = lookouts[i]; if (sched.play('spy' + i, 3.0, (k, t) => { m.spy = arc(k); }, () => { m.spy = 0; })) { audio.play('pi_boing', ships[i].node.position); say(['I SEE THE SEA!', 'LAND! NO, CAKE!', 'STILL WET!'][(m.n = (m.n || 0) + 1) % 3], m.head, 1.9, 2.4, 1.2); } };
  function shakePalm(c) { c.userData.shake = 1; audio.play('pi_boing', c.position, 0.8); audio.play('pi_rustle', c.position); const s = shots.find((o) => !o.on); if (s) { Object.assign(s, { on: true, t: 0, T: 9, kind: 0, wet: true, loud: 0.7, E: ships[0] }); s.p.set(c.position.x, c.position.y - 0.2, c.position.z); s.v.set((c.position.x > 0 ? -1.4 : -0.8), 3, 5.4); hide(s.n, false); hide(s.ball, false); hide(s.pie); recolour(s.ball, C('#8a5a34')); } }
  function pinch(c) { c.hop = 1; c.dash = 2.2; audio.play('pi_snip', c.n.position); }
  function gullLoop(g) { g.loop = Math.max(g.loop, 1); audio.play('pi_gull', g.n.position); fx.emit(7, g.n.position.x, g.n.position.y, g.n.position.z, { color: '#ffffff', speed: 1.2, size: 0.1, life: 1.6, g: 0.8, drag: 1.6 }); }
  function boo() { for (const g of ghosts) g.whee = 1; audio.play('pi_ghost', ghosts[0].n.position); hot.emit(20, ghosts[0].n.position.x, 3, ghosts[0].n.position.z, { color: ['#a8f4ff', '#ffd0f0', '#ffffff'], speed: 2, up: 2, size: 0.12, life: 1.6, g: -0.3, drag: 1 }); }
  let flare = 0;
  function skyFlare(px, py) { // the lookout answers with a firework
    if (sched.has('flare')) return; const S = ships[flare++ % 2]; worldOf(S.node, 0, 12.5, -0.6, wq); const x0 = wq.x, y0 = wq.y, z0 = wq.z, x1 = x0 * 0.5 + (flare % 3 - 1) * 3; audio.play('pi_flare', wq, 0.8); let hit = false;
    sched.play('flare', 1.9, (k, t) => { const u = clamp01(t / 1.0), x = lerp(x0, x1, u), y = lerp(y0, 18.5, 1 - (1 - u) ** 2), z = z0 - u * 5; if (u < 1) hot.emit(1, x, y, z, { color: STARS, speed: 0.3, size: 0.13, life: 0.6, g: 1 }); else if (!hit) { hit = true; const c = PARTY[flare % 6]; hot.emit(64, x, y, z, { color: [c, c, '#ffffff'], speed: 8, sphere: true, size: 0.2, life: 1.7, g: 2.2, drag: 1.3 }); audio.play('pi_pop', wq, 0.8, 0.7); } });
  }
  function hello(p) { audio.play('pi_echo', p); fx.emit(10, p.x * 0.98, p.y, p.z * 0.98, { color: ['#a59ca6', '#8c8698', '#b9aeb0'], speed: 1.6, up: 1, size: 0.34, life: 1.8, g: 9 }); say(['HELLO!', 'WHO IS IT?', 'ECHO! ECHO!'][Math.floor(Math.random() * 3)], { fixed: p.clone().multiplyScalar(0.9) }, 2.5, 2.2, 2.6); }

  // ---------------------------------------------------------- the crews at work
  function poseCrew(dt, t) {
    const song = sing > 0.02, b = beatAt * Math.PI, hopK = song ? Math.abs(Math.sin(b)) * 0.24 * sing : 0, lean2 = song ? Math.sin(b) * 0.17 * sing : 0;
    for (const m of people) { m.torso.position.set(0, 0.5, 0); m.torso.rotation.set(0, 0, lean2); m.head.rotation.set(0, Math.sin(t * 0.6 + m.seed) * 0.3, lean2 * 0.8); m.root.position.set(m.x, m.y + hopK, m.z); m.root.rotation.x = m.root.rotation.z = 0; m.cheer = Math.max(0, m.cheer - dt); m.pied = Math.max(0, (m.pied || 0) - dt); m.ears = Math.max(0, (m.ears || 0) - dt); }
    for (const S of ships) { S.cheer = Math.max(0, S.cheer - dt); }
    const glad = (m) => m.cheer > 0 || (m.S && m.S.cheer > 0) || song;
    // captains: a hand on the wheel, the other for shouting with
    for (let i = 0; i < 2; i++) {
      const m = captains[i], S = ships[i], w = Math.sin(t * 0.7 + i) * 0.7 + S.spin * 12; S.wheel.rotation.z = w; m.talk = Math.max(0, m.talk - dt); m.pop = Math.max(0, m.pop - dt * 0.7); const a = w * 0.6 + 0.5, big = m.talk > 0 ? 1 : 0;
      hand(m, 0, -Math.cos(a) * 0.4, 0.92 + Math.sin(a) * 0.35, 0.72); foot(m, 0, -0.18, 0.04, 0); foot(m, 1, 0.18, 0.04, 0);
      if (i) { const hx = big ? 0.12 : 0.42, hy = big ? 1.42 : 0.72, hz = big ? 0.72 : 0.3; hand(m, 1, hx, hy, hz); if (big) aim(horn, 0.05, 0.9, 0.35, 0.05, 1.02, 1.05); else aim(horn, 0.42, 0.24, 0.22, 0.42, 0.18, 0.72); horn.userData.s[0] = horn.userData.s[2] = big ? 0.2 : 0.13; } else if (big) hand(m, 1, 0.55, 1.5 + Math.sin(t * 13) * 0.25, 0.45); else hand(m, 1, Math.cos(a) * 0.4, 0.92 - Math.sin(a) * 0.35, 0.72);
      if (big) { m.head.rotation.x = -0.15 + Math.sin(t * 22) * 0.09; m.root.position.y += Math.abs(Math.sin(t * 9)) * 0.12; } if (m.pied > 0) { m.head.rotation.y = 0; m.head.rotation.z = Math.sin(t * 16) * 0.12 * smoothstep(0, 1, m.pied); }
      const p = arc(1 - m.pop) * (m.pop > 0 ? 1 : 0); m.hat.position.set(0, p * 1.25, 0); m.hat.rotation.y = (1 - m.pop) * (m.pop > 0 ? TAU * 2 : 0);
    }
    // swabbing
    {
      const m = swabber, u = t * 0.42, z = -0.95 + Math.sin(u) * 1.0, d = Math.cos(u); if (m.dir === undefined) m.dir = 0; m.dir += turn(m.dir, d > 0 ? 0 : Math.PI) * Math.min(1, dt * 4);
      if (m.slip >= 0) { // whoops
        const s = m.slip, go = smoothstep(0, 0.9, s), back = smoothstep(1.9, 2.9, s); m.root.position.set(lerp(-1.0, -1.15, go), DECKS.main + 0.32 * (go - back), lerp(lerp(z, 0.95, go), z, back)); m.root.rotation.set(-1.45 * smoothstep(0, 0.25, s) * (1 - smoothstep(1.8, 2.2, s)), turn(0, m.dir) * (1 - go + back), Math.sin(s * 16) * 0.12 * go * (1 - back)); wave(m, t * 2, true); foot(m, 0, -0.2, 0.15 + Math.sin(t * 25) * 0.15, 0.1); foot(m, 1, 0.2, 0.15 - Math.sin(t * 25) * 0.15, 0.1); aim(mop, 0.55, 1.0, 0, 0.75, 2.5, 0.2); mopHead.position.set(0.75, 2.6, 0.2);
        if (s < 1 && Math.random() < 0.5) { m.root.getWorldPosition(wq); fx.emit(1, wq.x, wq.y + 0.2, wq.z, { color: ['#ffffff', '#d8f4ff'], speed: 0.8, up: 1.4, size: 0.16, life: 0.9, g: 0.6 }); }
      } else {
        m.root.position.set(m.x, m.y + hopK, z); m.root.rotation.set(0, m.dir, 0); walk(m, z * 5.5, 0.2 * Math.abs(d)); const r = Math.sin(t * 5.5) * 0.24, tz = 0.98 + r; m.torso.rotation.x = 0.16;
        if (glad(m) && !song) { wave(m, t, false); hand(m, 0, -0.25, 1.0, 0.4); } else { hand(m, 0, -0.16, 0.98, 0.42 + r * 0.3); hand(m, 1, 0.14, 0.72, 0.58 + r * 0.5); }
        aim(mop, -0.12, 1.35, 0.25 + r * 0.2, 0.02, 0.12, tz); mopHead.position.set(0.02, 0.1, tz);
      }
    }
    // swinging from the yard, over the side
    {
      const m = swinger, W = SWING, th = 0.62 * Math.sin(t * 1.9) + 0.0001, f = m.fly; let sx = W.x, sy = W.y - Math.cos(th) * W.L, sz = W.z + Math.sin(th) * W.L;
      m.root.rotation.set(-th, Math.cos(t * 1.9) > 0 ? 0 : 0, 0);
      if (f >= 0) {
        const z0 = W.z + 1.4, y0 = W.y - 2; if (f < 1.15) { sz = z0 + f * 2.6; sy = y0 + f * 3.4 - 4.6 * f * f; m.root.rotation.x = f * 7; } else if (f < 2.1) { sy = -4; sz = z0 + 3; if (!m.wet) { m.wet = true; worldOf(ships[0].node, W.x, 0, z0 + 3, wq); splash(wq.x, wq.z, 24, 5); audio.play('pi_sploosh', wq, 0.6); } if (Math.random() < 0.2) { worldOf(ships[0].node, W.x, 0, z0 + 3, wq); fx.emit(1, wq.x, 0.1, wq.z, { color: '#ffffff', speed: 0.2, up: 0.8, size: 0.12, life: 0.7, g: 1 }); } }
        else { const u = clamp01((f - 2.1) / 1.6), e = smoothstep(0, 1, u); if (m.wet && u > 0.02) { m.wet = false; worldOf(ships[0].node, W.x, 0, z0 + 3, wq); splash(wq.x, wq.z, 20, 5); audio.play('pi_plop', wq); } sz = lerp(z0 + 3, sz, e); sy = lerp(-1.5, sy, e) + arc(u) * 2.4; m.root.rotation.x = lerp(-TAU, -th, e); }
        m.root.position.set(sx, sy - 0.9, sz); wave(m, t * 2, true); const r2 = 0.35 * Math.sin(t * 1.9); aim(swingRope, W.x, W.y, W.z, W.x, W.y - 2.3, W.z + r2);
      } else { m.root.position.set(sx, sy - 2.05 * Math.cos(th), sz + 2.05 * Math.sin(th)); hand(m, 0, -0.06, 2.02, 0.05); hand(m, 1, 0.06, 2.18, 0.05); const k = Math.cos(t * 1.9); foot(m, 0, -0.17, 0.12, -0.32 * k); foot(m, 1, 0.17, 0.12, -0.18 * k + 0.12); m.head.rotation.x = -0.2; aim(swingRope, W.x, W.y, W.z, W.x, W.y - W.L * Math.cos(th) * 1.0, W.z + W.L * Math.sin(th) * 1.0); }
    }
    // gunners cover their ears; loaders, really, but nobody says so
    for (let i = 0; i < 2; i++) { const m = gunners[i], S = ships[i]; if (m.ears > 0) { hand(m, 0, -0.38, 1.55, 0.05); hand(m, 1, 0.38, 1.55, 0.05); m.torso.rotation.x = 0.25; m.root.position.y -= 0.05; } else if (S.cheer > 0) { wave(m, t, true); m.root.position.y += Math.abs(Math.sin(t * 7 + i)) * 0.25; } else { const q = Math.sin(t * 1.7 + i * 2); hand(m, 0, S.side * -0.2 - 0.3, 0.82 + q * 0.14, 0.42); hand(m, 1, 0.42, 0.95 - q * 0.14, 0.36); m.torso.rotation.y = q * 0.35; } foot(m, 0, -0.17, 0.04, 0); foot(m, 1, 0.17, 0.04, 0); }
    // lookouts, with telescopes that go on for longer than you'd think
    for (let i = 0; i < 2; i++) { const m = lookouts[i], k = m.spy || 0; m.root.rotation.y = Math.sin(t * 0.33 + i * 2) * 1.5 + ships[i].side * -0.6 + k * 6.3; m.head.rotation.y = 0; hand(m, 0, -0.1, 1.45, 0.72); if (ships[i].cheer > 0 && !k) wave(m, t, false); else hand(m, 1, 0.18, 1.45, 0.5); foot(m, 0, -0.17, 0.04, 0); foot(m, 1, 0.17, 0.04, 0); aim(scopes[i], 0.1, 1.05, 0.34, 0.1, 1.1 + k * 0.3, 1.0 + k * 2.6); }
    // two people, one rope
    { const y = pullers.yo > 0 ? Math.sin(pullers.yo * 7) * 1.5 * (1 - smoothstep(2.6, 3.6, pullers.yo)) + Math.sin(t * 0.8) * 1.5 * smoothstep(2.6, 3.6, pullers.yo) : Math.sin(t * 0.8) * 1.5; pullers.forEach((m, i) => { const h = 2.35 + (i ? y : -y); m.root.position.set(3.35, h, m.z); m.root.rotation.y = Math.PI / 2 + Math.sin(t * 0.9 + i * 3) * 0.5 + (pullers.yo > 0 ? Math.sin(pullers.yo * 6) : 0); hand(m, 0, -0.05, 1.98, 0.08); hand(m, 1, 0.05, 2.16, 0.08); foot(m, 0, -0.17, 0.02, Math.sin(t * 4 + i) * 0.18); foot(m, 1, 0.17, 0.02, -Math.sin(t * 4 + i) * 0.18); aim(pullRopes[i], 3.4, 6.72, m.z + (i ? -0.02 : 0.02), 3.35, h + 1.95, m.z); }); }
    // the boat's crew
    {
      const ph = boat.ph, c = Math.cos(ph), pull = Math.sin(ph) > 0, dip = pull ? -0.22 : 0.42 * Math.abs(Math.sin(ph)); rower.torso.rotation.x = -0.3 * c; rower.torso.position.y = 0.42;
      for (const o of oars) { const s = o.s, px = s * 0.86, pz = 0.0, ang = 0.62 * c, bx = px + s * Math.cos(ang) * 1.75, bz = pz + Math.sin(ang) * 1.75, ix = px - s * Math.cos(ang) * 0.66, iz = pz - Math.sin(ang) * 0.66, iy = 0.78 - dip * 0.3; aim(o.o, ix, iy, iz, bx, 0.18 + dip, bz); o.b.position.set(bx, 0.16 + dip, bz); o.b.quaternion.copy(o.o.quaternion); hand(rower, s > 0 ? 0 : 1, -ix, iy + 0.12, -(iz - 0.42)); }
      foot(rower, 0, -0.2, 0.3, 0.62); foot(rower, 1, 0.2, 0.3, 0.62);
      foot(bossy, 0, -0.18, 0.04, 0); foot(bossy, 1, 0.18, 0.04, 0); bossy.torso.rotation.x = -0.05 - 0.12 * clamp01(boat.go || 0); hand(bossy, 0, -0.08, 1.42, 0.7); if (bossy.cheer > 0) wave(bossy, t, false); else hand(bossy, 1, 0.45, 1.25 + Math.sin(ph) * 0.2, 0.55); aim(scopes[2], 0.08, 1.02, 0.34, 0.08, 1.0, 1.05);
    }
    // digging
    { const m = digger, quick = sched.has('dig') ? 3 : 1; m.ph = (m.ph || 0) + dt * 3.1 * quick; const q = Math.sin(m.ph), d = 0.5 + 0.5 * q; if (m.cheer > 0) { wave(m, t, true); m.root.position.y += Math.abs(Math.sin(t * 8)) * 0.3; aim(shovel, 0.75, 0, -0.1, 0.75, 1.5, 0.1); blade.position.set(0.75, 1.65, 0.1); blade.rotation.set(0, 0, 0); } else { m.torso.rotation.x = 0.2 + d * 0.38; const bx = 0.1 + (1 - d) * 0.25, by = lerp(1.0, 0.1, d), bz = lerp(0.95, 1.2, d); aim(shovel, -0.1, lerp(1.35, 1.25, d), 0.15, bx, by, bz); blade.position.set(bx, by, bz); blade.quaternion.copy(shovel.quaternion); hand(m, 0, -0.06, lerp(1.25, 1.05, d), lerp(0.3, 0.38, d)); hand(m, 1, 0.05, lerp(1.12, 0.62, d), lerp(0.62, 0.72, d)); if (q < -0.6 && m.was >= -0.6 && !m.pied) fx.emit(5, DIG.x - 0.3, digY + 0.8, DIG.z, { color: ['#e8c274', '#d9b066'], speed: 1.2, up: 3, size: 0.13, life: 0.8 }); m.was = q; } foot(m, 0, -0.2, 0.04, -0.15); foot(m, 1, 0.2, 0.04, 0.22); if (m.pied > 0 && m.cheer < 2) m.head.rotation.z = Math.sin(t * 14) * 0.1; }
    // at the Leaky Ladle
    { const m = cook, a = t * 2.4; foot(m, 0, -0.17, 0.04, 0); foot(m, 1, 0.17, 0.04, 0); hand(m, 0, -0.5, 0.75, 0.3); const x = song ? 0.35 + Math.sin(b) * 0.3 : 0.45 + Math.sin(a) * 0.12, y = song ? 1.75 : 1.2 + Math.cos(a) * 0.1; hand(m, 1, x, y, 0.5); aim(ladle, x, y - 0.1, 0.5, x + 0.1, y + 0.65, 0.6); ladleCup.position.set(x + 0.1, y + 0.72, 0.62);
      const r = regular; r.root.rotation.y = 1.3; foot(r, 0, -0.17, 0.04, 0); foot(r, 1, 0.17, 0.04, 0); if (song) wave(r, t, true); else { const s = isNight ? 0.5 : 0.25 + 0.1 * Math.sin(t * 0.7); r.torso.rotation.x = s; r.head.rotation.x = s * 0.7; hand(r, 0, -0.25, 1.1, 0.72); hand(r, 1, 0.25, 1.1, 0.72); } }
    { const u = stow.up || 0; stow.root.position.y = lerp(-1.3, 0.12, u); stow.root.scale.setScalar(u > 0.01 ? 0.86 : TINY); stow.root.rotation.y = Math.atan2(camera.position.x - drift[0].x, camera.position.z - drift[0].z) + Math.sin(t * 4) * 0.4 * u; hand(stow, 0, -0.35, 1.0, 0.35); hand(stow, 1, 0.07, 1.42, 0.45); }
  }
  for (const S of ships) for (const m of S.crew) m.S = S;

  function poseShips(dt, t) {
    for (const S of ships) {
      S.kick *= Math.exp(-2.2 * dt); if (!act.on) S.giggle *= Math.exp(-2.5 * dt); if (S.giggle < 1e-3) S.giggle = 0; S.duck = Math.max(0, (S.duck || 0) - dt);
      const h = swell(S.x, S.z, t) * 1.2, song = sing > 0 ? Math.sin(beatAt * Math.PI) * 0.07 * sing : 0;
      S.node.position.set(S.x + Math.sin(t * 0.17 + S.i) * 0.25, h + S.lift + S.giggle * Math.abs(Math.sin(t * 11)) * 0.12, S.z + Math.sin(t * 0.13 + S.i * 2) * 0.2);
      S.node.rotation.set(0.024 * Math.sin(t * 0.8 + S.i * 1.4) - S.kick * 0.045 * Math.cos(t * 3.4) + S.lift * -0.025, S.ry + 0.03 * Math.sin(t * 0.21 + S.i * 3) + S.spin, 0.036 * Math.sin(t * 0.95 + S.i * 2) * (1 + rough) + song + S.giggle * Math.sin(t * 22) * 0.045 + S.kick * 0.05 * Math.sin(t * 4.2));
      for (const M of S.mortars) { M.kick = Math.max(0, M.kick - dt * 2.4); const k = M.kick * M.kick; M.b.position.y = -0.18 * k; M.b.scale.set(1 + 0.25 * k, 1 - 0.3 * k, 1 + 0.25 * k); }
      if (frame % 2 === S.i || sched.busy()) S.cloth.step(t, S.puff, S.luff);
    }
  }
  ships.forEach((S) => { S.node.rotation.order = 'YXZ'; });
  boat.ph = 0; boat.th = 1.2;
  const lapPace = (th) => Math.hypot(LAP.rx * Math.sin(th), LAP.rz * Math.cos(th));
  function onLap(o, th, out = 0) { const x = LAP.cx + Math.cos(th) * (LAP.rx + out), z = LAP.cz + Math.sin(th) * (LAP.rz + out); o.position.x = x; o.position.z = z; o.rotation.y = Math.atan2(-Math.sin(th) * LAP.rx, Math.cos(th) * LAP.rz); }
  function poseSea(dt, t) {
    boat.go = Math.max(0, (boat.go || 0) - dt); const fast = smoothstep(0, 0.6, boat.go), rate = lerp(2.1, 6.4, fast); boat.ph += dt * rate; const v = lerp(0.75, 3.6, fast) * (1 + 0.45 * Math.sin(boat.ph)); boat.th += (v * dt) / lapPace(boat.th); onLap(boat, boat.th);
    boat.position.y = swell(boat.position.x, boat.position.z, t) + 0.12; boat.rotation.x = Math.sin(t * 1.3) * 0.03 - fast * 0.1 + Math.sin(boat.ph) * 0.02; boat.rotation.z = Math.sin(t * 1.1) * 0.05;
    if (fast > 0.3 && Math.random() < 0.6) fx.emit(2, boat.position.x, 0.2, boat.position.z, { color: SPRAY, speed: 1.6, up: 2, size: 0.13, life: 0.7, jitter: 1.4 });
    for (const s of sharks) {
      let th = boat.th, back = 3.9 + s.i * 2.9 + 0.25 * Math.sin(t * 0.8 + s.i * 2); for (let q = 0; q < 8; q++) th -= back / 8 / lapPace(th); // so many metres behind, bends and all
      onLap(s.n, th, [0, 0.5, -0.4][s.i]); s.n.position.y = -0.4 + 0.1 * Math.sin(t * 1.4 + s.i * 2); s.n.rotation.y += Math.sin(t * lerp(4, 9, fast) + s.i) * 0.13; s.n.rotation.x = 0; s.n.rotation.z = 0;
      if (s.leap > 0) { const u = s.leap; s.n.position.y = -0.8 + arc(u) * 3.3; s.n.rotation.x = -Math.cos(u * Math.PI) * 0.95; s.n.rotation.z = smoothstep(0.2, 0.8, u) * TAU; }
      else if (Math.random() < dt * 1.5) fx.emit(1, s.n.position.x, 0.1, s.n.position.z, { color: '#ffffff', speed: 0.5, up: 0.4, size: 0.12, life: 0.7, g: 0.8, flat: true });
    }
    for (const o of drift) { o.hop = Math.max(0, o.hop - dt * 0.9); const j = arc(o.hop); o.n.position.set(o.x + Math.sin(t * 0.3 + o.i) * 0.25, swell(o.x, o.z, t) + 0.14 + j * 2.2, o.z); o.n.rotation.set(Math.sin(t * 1.2 + o.i) * 0.12, o.i + t * 0.05, o.tip + Math.sin(t + o.i * 2) * 0.12 + (1 - o.hop) * (o.hop > 0 ? TAU : 0)); }
    bottle.position.set(2.2 + Math.sin(t * 0.23) * 0.4, swell(2.2, 13.6, t) + 0.06, 13.6 + Math.cos(t * 0.19) * 0.2); bottle.rotation.set(-0.42 + Math.sin(t * 1.4) * 0.14, 0.9 + Math.sin(t * 0.3) * 0.5, Math.sin(t * 1.1) * 0.1);
    for (const g of gulls) {
      g.loop = Math.max(0, g.loop - dt / 1.5); const a = g.ph + t * (0.3 + g.i * 0.03) * (g.i % 2 ? -1 : 1), d = g.i % 2 ? -1 : 1, r = 7.5 + g.i * 1.9, lk = 1 - g.loop, L = g.loop > 0 ? 1 : 0; g.n.position.set(Math.cos(a) * r + 1, 9.2 + g.i * 1.0 + Math.sin(t * 0.7 + g.i) * 0.6 + (1 - Math.cos(lk * TAU)) * 1.3 * L, Math.sin(a) * r * 0.75 - 1); g.n.rotation.set(-lk * TAU * L, Math.atan2(-Math.sin(a) * d, Math.cos(a) * 0.75 * d), -0.28 * d);
      const flap = smoothstep(-0.2, 0.5, Math.sin(t * 0.8 + g.i * 2)) * 0.6 + 0.06 + 0.5 * L, f = Math.sin(t * 9 + g.i) * flap; for (const w of g.w) w.o.rotation.z = w.s * (0.12 + f);
    }
    for (const c of crabs) {
      if (c.king > 0) { kingHat.scale.setScalar(Math.max(TINY, c.king)); continue; }
      c.hop = Math.max(0, c.hop - dt * 1.4); c.dash = Math.max(0, c.dash - dt); const go = c.dash > 0 ? 3.4 : smoothstep(0.1, 0.5, Math.sin(t * 0.6 + c.i * 3)) * 0.9; c.u += dt * go * 0.55; const a = 1.5 + c.i * 1.35 + Math.sin(c.u) * 0.55, x = ISLE.x + Math.cos(a) * ISLE.rx * 0.84, z = ISLE.z + Math.sin(a) * ISLE.rz * 0.84;
      c.n.position.set(x, isleY(ISLE, x, z) - 0.03 + arc(c.hop) * 1.1 + Math.abs(Math.sin(t * 16)) * 0.05 * Math.min(1, go), z); c.n.rotation.set(0, Math.PI / 2 - a, Math.sin(t * 16) * 0.06 * Math.min(1, go) + (1 - c.hop) * (c.hop > 0 ? TAU : 0)); c.n.scale.setScalar(1.15); if (c.i) hide(kingHat);
    }
  }
  function poseParrot(dt, t) {
    squawk = Math.max(0, squawk - dt * 0.9); const q = squawk > 0 ? Math.sin(squawk * 30) * squawk : 0, song = sing > 0 ? Math.sin(beatAt * Math.PI) * sing : 0, face = Math.atan2(camera.position.x - PERCH.x, camera.position.z - PERCH.z); parrot.userData.ry = (parrot.userData.ry || 0) + turn(parrot.userData.ry || 0, face * 0.7) * Math.min(1, dt * 2);
    parrot.position.y = PTOP + 0.06 + arc(squawk) * 0.35 + Math.abs(song) * 0.18; parrot.rotation.set(-0.05 + q * 0.1, parrot.userData.ry, song * 0.2 + Math.sin(t * 0.9) * 0.03); const tilt = Math.sin(Math.floor(t * 0.7) * 2.4) * 0.38; pHead.rotation.z += (tilt - pHead.rotation.z) * Math.min(1, dt * 9); pHead.rotation.x = q * 0.4; pHead.rotation.y += (Math.sin(Math.floor(t * 0.9) * 5.1) * 0.5 - pHead.rotation.y) * Math.min(1, dt * 8);
    for (const w of pWings) w.o.rotation.set(0, w.s * 0.95 * (1 - Math.min(1, squawk * 3)), w.s * (-1.0 * (1 - Math.min(1, squawk * 3)) + Math.sin(t * 24) * 0.7 * Math.min(1, squawk * 3)));
  }
  const pc = new THREE.Color(), UNLIT = C('#8a7a68');
  let lampWas = -1;
  function poseLights(dt, t) {
    if (Math.abs(lampK - lampWas) > 0.012) { lampWas = lampK; for (const L of lamps) { recolour(L.o, pc.copy(UNLIT).lerp(L.c, clamp01(0.3 + lampK * 0.8))); if (L.string) L.o.scale.setScalar(0.62 + 0.38 * lampK); } }
    for (let i = 0; i < gems.length; i++) { const G = gems[i], was = G.hot; G.hot = Math.max(0, G.hot - dt * 0.75); const tw = 0.86 + 0.14 * Math.sin(t * 1.7 + i * 2.1); if (was > 0 || frame % 6 === i % 6) recolour(G.o, pc.copy(G.c).multiplyScalar(gemK * 0.78 * tw + G.hot * 0.7)); G.o.scale.setScalar(1 + 0.45 * G.hot * Math.abs(Math.sin(G.hot * 14))); }
    for (let i = 0; i < 3; i++) { const o = flames[i]; o.userData.s[1] = 0.42 + 0.14 * Math.sin(t * 11 + i * 2) + 0.08 * Math.sin(t * 17 + i); o.rotation.z = Math.sin(t * 7 + i * 2) * 0.16; }
    for (const e of cEyes) { e.pop = Math.max(0, e.pop - dt * 0.4); const b = (t * 0.27 + e.i * 0.4) % 1 > 0.94 ? 0.1 : 1; for (let k = 0; k < 2; k++) { const o = e.o[k]; o.position.set(e.x + (k ? 0.17 : -0.17) + Math.sin(t * 0.5 + e.i * 2) * 0.22, e.y + e.pop * 0.35, e.z + e.pop * 0.5); o.userData.s[1] = 0.14 * b * (1 + e.pop * 0.6); o.userData.s[0] = 0.12 * (1 + e.pop * 0.5); } }
    halo.visible = lampK > 0.03 || gemK > 1; pools.visible = lampK > 0.03; poolMat.color.setScalar(lampK * (0.9 + 0.04 * Math.sin(t * 8)));
    if (halo.visible) { const P = haloGeo.attributes.position, K = haloGeo.attributes.color; for (let i = 0; i < halos.length; i++) { const H = halos[i], e = H.o.matrixWorld.elements, k = H.gem ? lampK * 0.8 + 0.3 * gemK - 0.2 : lampK * (0.78 + 0.05 * Math.sin(t * 6 + i)); P.setXYZ(i, e[12], e[13], e[14]); K.setXYZ(i, H.c.r * k, H.c.g * k, H.c.b * k); } P.needsUpdate = true; K.needsUpdate = true; }
    B.ghost.skin.visible = ghostK > 0.03; ghostMat.opacity = ghostK * 0.72;
    if (B.ghost.skin.visible) for (const g of ghosts) { g.whee = Math.max(0, g.whee - dt * 0.33); const w = arc(g.whee), a = t * 0.3 + g.i * 1.3 + w * 5, x = lerp(-4.4, 0, w) + Math.cos(a) * lerp(2.3, 9, w), z = lerp(5.4, -1, w) + Math.sin(a) * lerp(1.3, 9, w); g.n.position.set(x, 2.5 + Math.sin(t * 1.4 + g.i * 2) * 0.35 + w * 5.5 + (g.i === 1 ? 0.7 : 0), z); g.n.rotation.set(0, Math.atan2(camera.position.x - x, camera.position.z - z) + Math.sin(t * 0.8 + g.i) * 0.4 + g.whee * TAU * 2 * (w > 0 ? 1 : 0), Math.sin(t * 1.7 + g.i) * 0.16 + (sing > 0 ? Math.sin(beatAt * Math.PI) * 0.3 * sing : 0)); g.n.scale.setScalar(1.15); }
    glints.visible = pathK > 0.03;
    if (glints.visible) { // glitter runs from the camera towards the sun or moon, wherever you stand
      const dx = sunDisc.position.x, dz = sunDisc.position.z, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, arr = glints.geometry.attributes.position.array, ox = camera.position.x, oz = camera.position.z;
      for (let i = 0; i < GL; i++) { const [d, off, sd] = glintAt[i], D = 30 + d, wdt = 1.4 + D * 0.045, x = ox + ux * D + uz * off * wdt, z = oz + uz * D - ux * off * wdt, tw = Math.max(0, Math.sin(t * (1.3 + (i % 5) * 0.23) + sd)), k = (0.55 + D * 0.013) * tw * (isleClear(x, z) ? 1 : 0), w = 0.42 * k, o = i * 18; for (let q = 0; q < 6; q++) { const a = q === 0 || q === 3 ? -k : q === 2 || q === 4 ? k : 0, b = q === 1 ? w : q === 5 ? -w : 0; arr[o + q * 3] = x + uz * a + ux * b; arr[o + q * 3 + 1] = 0.3; arr[o + q * 3 + 2] = z - ux * a + uz * b; } }
      glints.geometry.attributes.position.needsUpdate = true;
    }
  }
  function isleClear(x, z) { for (const o of ISLES) if (Math.abs(x - o.x) < o.rx * 1.3 && Math.abs(z - o.z) < o.rz * 1.3) return false; return true; }
  function stepTalk(dt) {
    if (!talk.visible) return; say1.t += dt; if (say1.t >= say1.dur) { talk.visible = false; return; }
    if (say1.at.fixed) wq.copy(say1.at.fixed); else say1.at.getWorldPosition(wq); const e = smoothstep(0, 0.14, say1.t) * (1 - smoothstep(say1.dur - 0.2, say1.dur, say1.t)), far1 = Math.max(0.8, Math.min(2.4, wq.distanceTo(camera.position) / 30)), s = 3.6 * say1.size * e * far1 * (1 + 0.12 * Math.sin(Math.min(1, say1.t * 4) * Math.PI)); talk.position.set(wq.x, wq.y + say1.up + s * 0.1, wq.z); talk.scale.set(s, s * 0.417, 1);
  }

  // Small talk: the feud goes on whether anyone is watching or not
  let nextShot = 2.5, nextGull = 9, nextLeap = 7, nextPuff = 0, turnOf = 0, nextCreak = 6;
  function stepIdle(dt, t) {
    const quiet = isNight ? 1.7 : 1, busy = sched.busy();
    if ((nextShot -= dt) < 0) { nextShot = (3.6 + Math.random() * 3) * quiet; if (!busy) { const S = ships[turnOf++ % 2]; fire(S, turnOf % 3, isNight ? 2 : [0, 1, 0, 2, 1][turnOf % 5], 0.3); } }
    if ((nextGull -= dt) < 0) { nextGull = 12 + Math.random() * 10; const g = gulls[Math.floor(Math.random() * 4)]; g.loop = 1; }
    if ((nextLeap -= dt) < 0) { nextLeap = 13 + Math.random() * 8; if (!busy) { const s = sharks[Math.floor(Math.random() * 3)]; idle.play('leap', 1.5, (k) => { s.leap = k; }, () => { s.leap = 0; splash(s.n.position.x, s.n.position.z, 12, 3); }); } }
    if ((nextCreak -= dt) < 0) { nextCreak = 9 + Math.random() * 9; audio.play('pi_creak', ships[turnOf % 2].node.position, 0.35); }
    if ((chatIn -= dt) < 0) { chatIn = 24 + Math.random() * 14; if (!busy && !talk.visible) { squawk = 0.7; say(CHAT[Math.floor(Math.random() * CHAT.length)], pHead, 1.9, 2, 1.1); audio.play('pi_squawk', parrot.position, 0.25); } }
    if ((nextPuff -= dt) < 0) { nextPuff = 0.55; const o = { color: ['#e8e4ee', '#d4cede'], speed: 0.2, up: 1.1, size: 0.3, life: 2.4, g: -0.2, drag: 0.4 }; worldOf(ships[1].node, -1.0, 4.5, -1.86, wq); fx.emit(1, wq.x, wq.y, wq.z, o); worldOf(pub, 3.0, 5.6, -1.1, wq); fx.emit(sing > 0 ? 3 : 1, wq.x, wq.y, wq.z, o); hot.emit(1, FIRE[0], FIRE[1] + 0.8, FIRE[2], { color: ['#ffb04a', '#ff8a3a'], speed: 0.3, up: 1.6, size: 0.07, life: 1.3, g: -0.4 }); }
    // the night belongs to small lights on the water
    if (isNight && Math.random() < dt * 5) { const a = Math.random() * TAU, r = 6 + Math.random() * 16, x = Math.cos(a) * r, z = Math.sin(a) * r; if (isleClear(x, z)) hot.emit(1, x, 0.2, z, { color: ['#5affe0', '#8ad8ff', '#b0a0ff'], speed: 0.2, up: 0.5, size: 0.11, life: 3, g: -0.12, drag: 0.4 }); }
  }

  // ---------------------------------------------------------- taps. Round targets hung on the skeleton; small ones win over big ones.
  const items = [];
  const item = (name, o, x, y, z, r, act1, pri = 0, on = null) => items.push({ name, o, x, y, z, r, act: act1, pri, on });
  for (const S of ships) {
    const i = S.i; for (const z of [-4.8, -2, 1, 4]) item('pi_ship' + i, S.node, 0, 1.3, z, 2.0, () => broadside(i));
    for (const [y, z, r] of i ? [[7.0, -0.9, 2.6], [5.8, 3.6, 1.7], [6.3, -6, 1.2]] : [[6.9, -0.4, 2.7], [5.8, 3.6, 2.0], [9.3, -0.4, 1.4]]) item('pi_sails' + i, S.node, 0, y, z, r, () => sails(i), 0);
    item('pi_captain' + i, captains[i].head, 0, 0, 0, 1.0, () => rant(i), 5); item('pi_lookout', lookouts[i].head, 0, -0.2, 0, 0.9, () => spy(i), 5);
  }
  item('pi_swinger', swinger.torso, 0, 0.5, 0, 0.95, letGo, 5, () => swinger.fly < 0); item('pi_swabber', swabber.torso, 0, 0.6, 0, 0.8, skid, 5);
  for (const m of pullers) item('pi_pulley', m.torso, 0, 0.6, 0, 0.95, yoyo, 5);
  item('pi_kraken', kr, 0, 0.9, 0, 2.6, kraken, 2); for (const i of [4, 5]) item('pi_kraken', { getWorldPosition: (v) => v.copy(arms[i].tip) }, 0, 0, 0, 1.3, kraken, 1);
  item('pi_treasure', digger.torso, 0, 0.4, 0, 1.0, treasure, 4); item('pi_treasure', chest, 0, 0.6, 0, 1.1, treasure, 4); item('pi_treasure', { getWorldPosition: (v) => v.set(DIG.x, digY, DIG.z) }, 0, 0, 0, 1.2, treasure, 4);
  item('pi_parrot', parrot, 0, 0.8, 0, 1.15, parrotSays, 4); item('pi_parrot', { getWorldPosition: (v) => v.set(PERCH.x, 1.9, PERCH.z) }, 0, 0, 0, 1.3, parrotSays, 2);
  for (const [y, r] of [[1.3, 2.6], [4.4, 2.5], [7.4, 1.9]]) item('pi_tavern', pub, 0, y, 0, r, shanty, 1);
  item('pi_cave', cave, 0, 1.8, 0, 2.7, caveGems, 1); item('pi_cave', cave, 0, 4.5, -2, 3.0, caveGems, 0);
  item('pi_rowboat', boat, 0, 0.7, 0.1, 1.5, row, 3); for (const s of sharks) item('pi_sharks', s.n, 0, 0.6, 0, 1.0, sharkBallet, 4);
  item('pi_bottle', bottle, 0, 0.2, 0, 0.9, openBottle, 4); for (const o of drift) item('pi_barrel', o.n, 0, 0.2, 0, 0.95, () => barrelGag(o), 4);
  for (const c of crowns) item('pi_palm', c, 0, -0.2, 0, 1.7, () => shakePalm(c), 2); for (const c of crabs) item('pi_crab', c.n, 0, 0.4, 0, 0.75, () => pinch(c), 5, () => !(c.king > 0));
  for (const g of gulls) item('pi_gull', g.n, 0, 0, 0, 0.9, () => gullLoop(g), 5); for (const g of ghosts) item('pi_ghosts', g.n, 0, 0.9, 0, 1.2, boo, 4, () => ghostK > 0.4);
  const ray = new THREE.Raycaster();
  function find(px, py) {
    camera.updateMatrixWorld(); ray.setFromCamera({ x: (px / window.innerWidth) * 2 - 1, y: 1 - (py / window.innerHeight) * 2 }, camera);
    const O = ray.ray.origin, D = ray.ray.direction, wall = ray.intersectObjects([landMesh, stillMesh, farMesh, water.m], false)[0], perPx = (2 * Math.tan((camera.fov * RAD) / 2)) / window.innerHeight; let best = null, score = 1e9;
    for (const it of items) {
      if (it.on && !it.on()) continue; if (it.x || it.y || it.z) it.o.localToWorld(wp.set(it.x, it.y, it.z)); else it.o.getWorldPosition(wp);
      wp.sub(O); const along = wp.dot(D); if (along < 1) continue; const off = Math.sqrt(Math.max(0, wp.lengthSq() - along * along)), r = Math.max(it.r, along * perPx * 26); if (off > r || (wall && along - it.r * 1.3 > wall.distance)) continue;
      const s = along - it.pri + (off / r) * 3; if (s < score) { score = s; best = it; }
    }
    return { best, wall };
  }
  function tap(px, py) {
    const { best, wall } = find(px, py); let name = '';
    if (best) { name = best.name; best.act(); }
    else if (!wall) { sunDisc.getWorldPosition(wp).project(camera); if (sunDisc.visible && wp.z < 1 && Math.hypot(((wp.x + 1) / 2) * window.innerWidth - px, ((1 - wp.y) / 2) * window.innerHeight - py) < 60) { ctx.touched(); cycleTime(); return 'sun'; } name = 'pi_sky'; skyFlare(px, py); }
    else if (wall.object === farMesh) { name = 'pi_cliff'; hello(wall.point); }
    else if (wall.object === water.m) { name = 'pi_sea'; const p = wall.point; splash(p.x, p.z, 22, 4.6); audio.play('pi_plop', p); rough = Math.max(rough, 0.35); }
    else { const p = wall.point; if (Math.hypot(p.x - ISLE.x, p.z - ISLE.z) < 7) { name = 'pi_crab'; const c = crabs[Math.hypot(crabs[0].n.position.x - p.x, crabs[0].n.position.z - p.z) < Math.hypot(crabs[1].n.position.x - p.x, crabs[1].n.position.z - p.z) || crabs[1].king > 0 ? 0 : 1]; pinch(c); } else if (Math.hypot(p.x - PUB.x, p.z - PUB.z) < 8) { name = 'pi_tavern'; shanty(); } else if (Math.hypot(p.x - CAVE.x, p.z - CAVE.z) < 10) { name = 'pi_cave'; caveGems(); } else { name = 'pi_parrot'; parrotSays(); } }
    ctx.touched();
    if (name !== 'pi_parrot') { lastTap = name; if (++tapsSince >= 4 && !talk.visible && !sched.has('shanty') && !act.on) { tapsSince = 0; idle.play('echo', 1.5, () => {}, () => { if (!talk.visible) parrotSays(); }); } } else tapsSince = 0;
    return name;
  }

  // ---------------------------------------------------------- sounds, all made up here
  const N = (n) => 440 * Math.pow(2, (n - 69) / 12), many = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
  const reed = (s, at, n, dur, vol) => { for (const [m, v] of [[1, 1], [1.006, 0.7], [2, 0.3]]) s.tone({ at, dur: dur + 0.04, type: 'sawtooth', f: N(n) * m, low: 1900, vol: vol * v, env: [[0.025, 1], [dur * 0.7, 0.75], [dur, 0]] }); };
  const voice = (s, at, dur, pts, vol, low = 900) => { for (const [m, v] of [[1, 1], [1.5, 0.35], [2.01, 0.45]]) s.tone({ at, dur, type: 'sawtooth', f: pts.map(([q, f]) => [q, f * m]), low, vib: [21, 6], vol: vol * v, env: [[0.03, 1], [dur * 0.65, 0.8], [dur, 0]] }); };
  const drops = (s, a, b, n, lo = 250, hi = 800) => many(n, (i, r) => { const f = lo + Math.random() * (hi - lo); s.tone({ at: a + r * (b - a), dur: 0.09, f: [[0, f], [0.08, f * 1.9]], vol: 0.3 }); });
  const SOUNDS = {
    pi_day: [16, 0.1, 0, (s) => { // lapping, rigging that creaks, a far gull
      s.noise({ dur: 16, type: 'lowpass', f: [[0, 380], [4, 620], [8, 400], [12, 660], [16, 380]], vol: 0.6, env: [[0, 0.8], [4, 1], [8, 0.7], [12, 1], [16, 0.8]] }); [1, 4.7, 8.2, 12].forEach((at) => s.noise({ at, dur: 2.6, f: [[0, 700], [1.2, 1500], [2.5, 900]], q: 0.6, vol: 0.3, env: [[1.1, 1], [2.55, 0]] }));
      [2.4, 6.8, 11.1].forEach((at, i) => s.tone({ at, dur: 0.7, type: 'sawtooth', f: [[0, 92 + i * 9], [0.35, 118 + i * 9], [0.68, 88]], low: 420, vib: [27, 14], vol: 0.13, env: [[0.2, 1], [0.68, 0]] })); [5.5, 5.85, 13.4].forEach((at) => s.tone({ at, dur: 0.3, type: 'triangle', f: [[0, 1150], [0.1, 1650], [0.29, 1050]], vol: 0.09, env: [[0.04, 1], [0.29, 0]] })); drops(s, 0.5, 14.5, 12);
    }],
    pi_night: [15, 0.09, 0, (s) => {
      s.noise({ dur: 15, type: 'lowpass', f: [[0, 300], [5, 470], [10, 310], [15, 300]], vol: 0.6, env: [[0, 0.8], [5, 1], [10, 0.75], [15, 0.8]] }); [2, 7.5].forEach((at) => s.noise({ at, dur: 3, f: [[0, 500], [1.4, 1100], [2.9, 600]], q: 0.6, vol: 0.25, env: [[1.3, 1], [2.95, 0]] }));
      for (let at = 0.5; at < 13.8; at += 1.3) many(3, (i) => s.tone({ at: at + i * 0.07, dur: 0.04, f: 3300, vol: 0.12 })); [[3, 69], [3.9, 72], [4.8, 67], [10, 64], [10.9, 67], [11.8, 60]].forEach(([at, n]) => s.tone({ at, dur: 1.6, f: N(n), vib: [4, 3], vol: 0.08, env: [[0.4, 1], [1.55, 0]] }));
      [6.2, 12.6].forEach((at) => s.tone({ at, dur: 0.8, type: 'sawtooth', f: [[0, 84], [0.4, 106], [0.78, 80]], low: 380, vib: [25, 12], vol: 0.12, env: [[0.25, 1], [0.78, 0]] }));
    }],
    pi_foomp: [0.5, 0.5, 0.06, (s) => { s.tone({ dur: 0.34, f: [[0, 210], [0.07, 120], [0.32, 62]], vol: 1, attack: 0.004 }); s.noise({ dur: 0.3, type: 'lowpass', f: [[0, 1300], [0.28, 260]], vol: 0.55 }); s.tone({ at: 0.02, dur: 0.1, f: [[0, 500], [0.09, 900]], vol: 0.25 }); }],
    pi_bonk: [0.4, 0.5, 0.1, (s) => { s.tone({ dur: 0.2, f: [[0, 560], [0.18, 380]], vol: 0.9, attack: 0.001 }); s.tone({ dur: 0.07, f: 1420, vol: 0.4, attack: 0.001 }); s.tone({ at: 0.06, dur: 0.3, type: 'triangle', f: [[0, 260], [0.28, 420]], vib: [28, 40], vol: 0.35 }); }],
    pi_splat: [0.6, 0.55, 0.1, (s) => { s.noise({ dur: 0.16, type: 'lowpass', f: [[0, 2400], [0.15, 400]], vol: 1, attack: 0.002 }); s.noise({ at: 0.08, dur: 0.4, f: [[0, 900], [0.35, 260]], q: 3, vol: 0.6, flutter: [24, 0.7] }); s.tone({ at: 0.02, dur: 0.2, f: [[0, 220], [0.18, 90]], vol: 0.6 }); }],
    pi_pop: [1.3, 0.45, 0.08, (s) => { s.noise({ dur: 0.08, f: 1800, vol: 0.8, attack: 0.001 }); s.tone({ dur: 0.14, f: [[0, 320], [0.12, 780]], vol: 0.7 }); many(16, (i, r) => s.tone({ at: 0.08 + r * 0.9, dur: 0.12, f: 1900 + Math.random() * 2600, vol: 0.15 * (1.2 - r) })); }],
    pi_plop: [0.7, 0.5, 0.12, (s) => { s.noise({ dur: 0.4, f: [[0, 2200], [0.36, 700]], q: 0.7, vol: 0.7 }); s.tone({ at: 0.03, dur: 0.16, f: [[0, 260], [0.14, 720]], vol: 0.7 }); drops(s, 0.15, 0.5, 4); }],
    pi_sploosh: [1.8, 0.65, 0.06, (s) => { s.noise({ dur: 1.5, f: [[0, 2600], [1.4, 500]], q: 0.5, vol: 1 }); s.noise({ dur: 0.7, type: 'lowpass', f: 380, vol: 1 }); s.tone({ dur: 0.4, f: [[0, 120], [0.36, 45]], vol: 0.8 }); drops(s, 0.3, 1.4, 14); }],
    pi_aye0: [0.9, 0.42, 0.04, (s) => { voice(s, 0, 0.3, [[0, 170], [0.12, 215], [0.29, 180]], 0.5, 1100); voice(s, 0.34, 0.45, [[0, 200], [0.15, 270], [0.44, 150]], 0.6, 1400); }],
    pi_aye1: [0.9, 0.42, 0.04, (s) => { voice(s, 0, 0.18, [[0, 260], [0.16, 330]], 0.5, 1600); voice(s, 0.22, 0.18, [[0, 280], [0.16, 350]], 0.5, 1600); voice(s, 0.46, 0.38, [[0, 390], [0.12, 440], [0.37, 260]], 0.6, 1800); }],
    pi_cap0: [1.6, 0.42, 0.04, (s) => [[0, 0.2, 130, 165], [0.24, 0.16, 170, 140], [0.44, 0.34, 150, 215], [0.84, 0.18, 190, 160], [1.06, 0.46, 210, 112]].forEach(([at, d, a, b]) => voice(s, at, d, [[0, a], [d * 0.5, b * 1.15], [d * 0.96, b]], 0.55, 1000))],
    pi_cap1: [1.6, 0.4, 0.04, (s) => [[0, 0.13, 310, 380], [0.17, 0.13, 350, 290], [0.34, 0.24, 330, 470], [0.66, 0.13, 420, 360], [0.83, 0.13, 390, 330], [1.02, 0.44, 480, 270]].forEach(([at, d, a, b]) => voice(s, at, d, [[0, a], [d * 0.5, b * 1.12], [d * 0.96, b]], 0.5, 2100))],
    pi_blow: [6, 0.5, 0, (s) => { s.noise({ dur: 1.7, f: [[0, 300], [1.6, 1500]], q: 1.2, vol: 0.7, env: [[1.2, 1], [1.65, 0]] }); s.tone({ at: 0.4, dur: 2.4, type: 'triangle', f: [[0, 140], [2.3, 420]], vib: [6, 6], vol: 0.4, env: [[0.4, 1], [2.35, 0]] }); s.tone({ at: 2.8, dur: 1.3, f: 420, vib: [5, 12], vol: 0.25, env: [[0.2, 1], [1.28, 0]] }); s.tone({ at: 4.1, dur: 1.2, type: 'sawtooth', f: [[0, 260], [1.15, 62]], low: 900, vib: [31, 40], vol: 0.7, env: [[0.04, 1], [0.9, 0.8], [1.18, 0]] }); }],
    pi_flap: [4.4, 0.45, 0, (s) => [0, 1.05, 2.1, 3.15].forEach((at, i) => { s.noise({ at, dur: 0.4, type: 'lowpass', f: [[0, 300], [0.15, 1500], [0.38, 300]], vol: 0.9 }); s.tone({ at: at + 0.1, dur: 0.75, type: 'triangle', f: [[0, 150], [0.35, 260 + i * 60], [0.74, 130]], vol: 0.4 }); s.noise({ at: at + 0.52, dur: 0.3, type: 'lowpass', f: 900, vol: 0.6 }); })],
    pi_rise: [3, 0.6, 0, (s) => { s.noise({ dur: 2.8, type: 'lowpass', f: [[0, 90], [2, 320], [2.8, 140]], vol: 1, env: [[1.4, 1], [2.8, 0]] }); s.tone({ dur: 2.2, f: [[0, 46], [2.1, 98]], vib: [7, 6], vol: 0.7, env: [[1, 1], [2.15, 0]] }); drops(s, 0.2, 2.6, 34, 160, 620); }],
    pi_juggle: [12.6, 0.4, 0, (s) => { // Auntie Squelch's Polka: tuba, bubbles and a squeezebox
      const T = 0.24, at0 = 2.7, bass = [45, 52, 50, 57, 45, 52, 47, 52, 45, 52, 50, 57, 52, 47, 45, 45]; bass.forEach((n, i) => { s.tone({ at: at0 + i * 2 * T, dur: 0.3, type: 'triangle', f: [[0, N(n) * 1.03], [0.05, N(n)]], vol: 0.8 }); s.noise({ at: at0 + (i * 2 + 1) * T, dur: 0.05, f: 2600, vol: 0.22 }); });
      [69, 72, 76, null, 77, 76, 74, 72, 71, null, 74, 71, 72, 69, null, null, 81, null, 77, 76, 74, 77, 74, null, 76, 71, 68, 71, 69, null, 81, null].forEach((n, i) => { if (n) reed(s, at0 + i * T, n, T * 0.85, 0.2); }); drops(s, 2.7, 10.5, 26, 300, 1200); [69, 73, 76, 81].forEach((n) => reed(s, 10.8, n, 1.3, 0.16));
    }],
    pi_giggle: [1.5, 0.35, 0.06, (s) => many(7, (i) => voice(s, i * 0.17, 0.12, [[0, 420 + (i % 3) * 60], [0.05, 560 + (i % 2) * 90], [0.115, 380]], 0.5 * (1 - i * 0.08), 2300))],
    pi_kiss: [0.9, 0.42, 0.05, (s) => { s.tone({ dur: 0.12, f: [[0, 700], [0.1, 1900]], vol: 0.6 }); s.noise({ at: 0.08, dur: 0.05, f: 2600, vol: 0.6 }); [76, 81, 85].forEach((n, i) => s.tone({ at: 0.2 + i * 0.09, dur: 0.45, type: 'triangle', f: N(n), vol: 0.35 })); }],
    // The Ballad of the Leaky Ladle: our own tune, in a rolling six-eight
    pi_shanty: [12, 0.5, 0, (s) => {
      const E = BEAT / 3, tune = [[67, 2], [71, 1], [74, 2], [71, 1], [76, 2], [74, 1], [71, 3], [72, 2], [76, 1], [79, 1], [78, 1], [76, 1], [74, 5], [0, 1], [79, 1], [78, 1], [76, 1], [74, 2], [71, 1], [72, 1], [74, 1], [76, 1], [69, 3], [71, 2], [67, 1], [66, 1], [69, 1], [72, 1], [71, 1], [69, 1], [66, 1], [67, 3]];
      for (let v = 0; v < 2; v++) { let at = v * 32 * E * 1.5 * 0; at = v * 48 * E; let q = at; if (q > 11) break; for (const [n, l] of tune) { if (q > 11.1) break; if (n) { reed(s, q, n, l * E * 0.92, 0.19); if (v) s.tone({ at: q, dur: l * E, type: 'triangle', f: N(n + 12), vol: 0.12 }); } q += l * E; } }
      const root = [43, 48, 50, 43, 48, 50, 43, 43]; for (let b = 0; b * BEAT < 11; b++) { const at = b * BEAT, r = root[(b >> 2) % 8]; s.tone({ at, dur: 0.32, type: 'triangle', f: N(b % 2 ? r + 7 : r), vol: 0.55 }); s.tone({ at, dur: 0.14, f: [[0, 130], [0.12, 60]], vol: 0.55 }); for (const k of [0, 4, 7]) s.tone({ at: at + E * 2, dur: 0.1, type: 'square', f: N(r + 12 + k), low: 1300, vol: 0.07 }); if (b % 8 === 7) for (const f of [196, 247, 294]) voice(s, at + E, 0.24, [[0, f], [0.1, f * 1.25], [0.23, f]], 0.2, 1500); }
    }],
    pi_ladle: [1.0, 0.35, 0.04, (s) => [0, 0.14, 0.28].forEach((at, i) => [1, 2.7, 5.2].forEach((m, k) => s.tone({ at, dur: 0.5 / (k + 1), f: (620 + i * 160) * m, vol: 0.5 / (k + 1), attack: 0.001 })))],
    pi_dig: [1.6, 0.45, 0.05, (s) => many(6, (i) => { s.noise({ at: i * 0.24, dur: 0.16, f: [[0, 1500], [0.14, 3200]], q: 1.2, vol: 0.7 }); s.tone({ at: i * 0.24, dur: 0.07, f: 240, vol: 0.3 }); })],
    pi_tada: [1.7, 0.42, 0, (s) => { s.tone({ dur: 0.35, type: 'sawtooth', f: [[0, 90], [0.33, 170]], low: 600, vib: [24, 20], vol: 0.5 }); [[0.36, 67], [0.5, 71], [0.64, 74]].forEach(([at, n]) => reed(s, at, n, 0.12, 0.3)); [67, 74, 79, 83].forEach((n) => reed(s, 0.8, n, 0.75, 0.2)); many(8, (i, r) => s.tone({ at: 0.8 + r * 0.7, dur: 0.2, f: 2400 + Math.random() * 2400, vol: 0.12 })); }],
    pi_squawk: [0.8, 0.4, 0.07, (s) => { voice(s, 0, 0.26, [[0, 620], [0.08, 1050], [0.25, 700]], 0.6, 3400); s.noise({ dur: 0.24, f: 2400, q: 2, vol: 0.3, flutter: [46, 0.9] }); voice(s, 0.34, 0.32, [[0, 760], [0.12, 1240], [0.31, 560]], 0.6, 3400); s.noise({ at: 0.34, dur: 0.3, f: 2700, q: 2, vol: 0.3, flutter: [46, 0.9] }); }],
    pi_gem: [1.3, 0.4, 0, (s) => [[1, 1], [2.0, 0.4], [3.01, 0.25], [5.1, 0.12]].forEach(([m, v]) => s.tone({ dur: 1.2 / Math.sqrt(m), f: N(72) * m, vol: 0.7 * v, attack: 0.003 }))],
    pi_row: [2.4, 0.4, 0.03, (s) => many(5, (i) => { const at = i * 0.42; s.tone({ at, dur: 0.12, type: 'sawtooth', f: [[0, 150], [0.1, 210]], low: 700, vol: 0.3 }); s.noise({ at: at + 0.1, dur: 0.28, f: [[0, 700], [0.25, 1700]], q: 0.8, vol: 0.8, attack: 0.05 }); drops(s, at + 0.15, at + 0.35, 2); })],
    pi_shark: [2.2, 0.38, 0, (s) => { [74, 78, 81, 86, 81, 78].forEach((n, i) => s.tone({ at: i * 0.24, dur: 0.5, type: 'triangle', f: N(n), vib: [6, 6], vol: 0.4 })); [0.1, 0.4, 0.7].forEach((at) => s.noise({ at, dur: 0.5, f: [[0, 2400], [0.45, 800]], q: 0.6, vol: 0.4 })); }],
    pi_cork: [1.4, 0.45, 0.04, (s) => { s.tone({ dur: 0.08, f: [[0, 420], [0.07, 1100]], vol: 0.9, attack: 0.001 }); s.noise({ dur: 0.04, f: 1500, vol: 0.6 }); many(6, (i) => s.noise({ at: 0.35 + i * 0.09, dur: 0.1, type: 'highpass', f: 3000, vol: 0.3 })); s.tone({ at: 0.95, dur: 0.35, type: 'triangle', f: N(79), vol: 0.35 }); }],
    pi_knock: [0.7, 0.45, 0.05, (s) => [0, 0.15, 0.3].forEach((at) => { s.tone({ at, dur: 0.12, f: [[0, 330], [0.1, 240]], vol: 0.9, attack: 0.001 }); s.noise({ at, dur: 0.04, f: 1300, vol: 0.4 }); })],
    pi_boing: [0.9, 0.38, 0.06, (s) => s.tone({ dur: 0.85, type: 'triangle', f: [[0, 180], [0.1, 420], [0.84, 250]], vib: [15, 70], vol: 0.8 })],
    pi_rustle: [0.9, 0.35, 0.1, (s) => many(10, (i) => s.noise({ at: i * 0.07, dur: 0.14, f: 3000 + Math.random() * 2500, q: 0.8, vol: 0.7 * (1 - i / 12), attack: 0.02 }))],
    pi_snip: [0.8, 0.32, 0.08, (s) => [0, 0.09, 0.3, 0.39, 0.55].forEach((at) => { s.tone({ at, dur: 0.05, f: 1900, vol: 0.6, attack: 0.001 }); s.noise({ at, dur: 0.035, f: 2800, q: 3, vol: 0.7, attack: 0.001 }); })],
    pi_gull: [1.2, 0.22, 0.08, (s) => [0, 0.36, 0.68].forEach((at, i) => s.tone({ at, dur: 0.3, type: 'sawtooth', f: [[0, 900 - i * 40], [0.09, 1480 - i * 60], [0.29, 880]], low: 3000, vol: 0.6, env: [[0.03, 1], [0.18, 0.7], [0.29, 0]] }))],
    pi_ghost: [2.2, 0.32, 0.03, (s) => { [0, 0.25, 0.5].forEach((at, i) => s.tone({ at, dur: 1.4, f: [[0, 420 + i * 110], [0.6, 700 + i * 140], [1.35, 480 + i * 110]], vib: [6, 16], vol: 0.35, env: [[0.3, 1], [1.38, 0]] })); many(5, (i) => s.tone({ at: 1.25 + i * 0.12, dur: 0.09, f: [[0, 900], [0.08, 1200]], vol: 0.3 })); }],
    pi_echo: [2.4, 0.4, 0, (s) => [0, 0.55, 1.05, 1.5].forEach((at, i) => { const v = 0.6 * Math.pow(0.52, i); voice(s, at, 0.16, [[0, 300], [0.14, 330]], v, 1700 - i * 350); voice(s, at + 0.17, 0.3, [[0, 390], [0.28, 260]], v, 1700 - i * 350); })],
    pi_whee: [1.5, 0.38, 0.03, (s) => voice(s, 0, 1.2, [[0, 420], [0.45, 860], [1.18, 380]], 0.6, 2400)],
    pi_slip: [1.6, 0.42, 0.03, (s) => { s.tone({ dur: 0.5, f: [[0, 500], [0.45, 1700]], vol: 0.5 }); s.tone({ at: 0.5, dur: 0.35, f: [[0, 1500], [0.33, 300]], vol: 0.5 }); s.tone({ at: 0.86, dur: 0.2, f: [[0, 170], [0.18, 60]], vol: 1 }); s.noise({ at: 0.86, dur: 0.12, f: 900, vol: 0.4 }); drops(s, 0.9, 1.5, 6, 700, 1600); }],
    pi_yoyo: [3.2, 0.36, 0.02, (s) => many(7, (i) => s.tone({ at: i * 0.43, dur: 0.42, type: 'triangle', f: i % 2 ? [[0, 640], [0.4, 270]] : [[0, 270], [0.4, 640]], vol: 0.55 * (1 - i * 0.09), env: [[0.04, 1], [0.34, 0.8], [0.41, 0]] }))],
    pi_flare: [1.2, 0.34, 0.05, (s) => { s.tone({ dur: 1.05, f: [[0, 520], [1, 2400]], vib: [14, 40], vol: 0.5, env: [[0.08, 1], [1.04, 0.1]] }); s.noise({ dur: 1, f: 3200, q: 0.7, vol: 0.3, env: [[0.05, 1], [1, 0]] }); }],
    pi_creak: [1.1, 0.3, 0.1, (s) => s.tone({ dur: 1, type: 'sawtooth', f: [[0, 88], [0.5, 126], [0.98, 80]], low: 520, vib: [29, 18], vol: 0.7, env: [[0.25, 1], [0.7, 0.7], [0.98, 0]] })],
  };

  // ---------------------------------------------------------- lifecycle
  const mistC = C('#000000'), WARM = C('#1a0c04'); // lamplight on the hulls and the tavern, without paying for a light
  function animate(dt, t) {
    sing2 = act.on && act.t > 2.8 && act.t < 10.6 ? 1 : 0; now = t;
    poseShips(dt, t); poseSea(dt, t); poseKraken(dt, t); poseCrew(dt, t); poseParrot(dt, t);
    const s = sing > 0 ? Math.abs(Math.sin(beatAt * Math.PI)) * sing : 0; pub.scale.set(1 + 0.05 * s, 1 - 0.07 * s, 1 + 0.05 * s); pub.rotation.z = sing > 0 ? Math.sin(beatAt * Math.PI) * 0.035 * sing : 0;
    for (const c of crowns) { const u = c.userData; u.shake *= Math.exp(-2.2 * dt); c.rotation.set(Math.cos(t * 20 + u.seed) * u.shake * 0.25 + Math.sin(t * 0.8 + u.seed) * 0.05, u.ry, Math.sin(t * 23) * u.shake * 0.25 + Math.cos(t * 0.7 + u.seed) * 0.05); }
    rig.updateMatrixWorld();
  }
  const api = {
    group, presets: PRESETS,
    camera: { pos: [0, 10.8, 33], target: [0, 4.5, 0], minDistance: 12, maxDistance: 38, maxPolarAngle: Math.PI / 2 - 0.06 },
    fog: { near: 70, far: 420, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['pi_day', 'pi_night'],
    joins: ['pi_ship0', 'pi_ship1', 'pi_sails0', 'pi_sails1', 'pi_captain0', 'pi_captain1', 'pi_lookout', 'pi_swinger', 'pi_swabber', 'pi_pulley', 'pi_kraken', 'pi_treasure', 'pi_parrot', 'pi_tavern', 'pi_cave',
      'pi_rowboat', 'pi_sharks', 'pi_bottle', 'pi_barrel', 'pi_palm', 'pi_crab', 'pi_gull', 'pi_ghosts', 'pi_sea', 'pi_cliff', 'pi_sky'],
    onLighting(cur) {
      const c = cur.colors, n = cur.nums; waterMat.color.copy(c.water); waterMat.emissive.copy(c.sheen); cloudsMat.color.copy(c.cloud); cloudsMat.emissive.copy(c.cloudGlow); fx.mesh.material.color.copy(c.fx);
      mistC.copy(c.mist); for (const m of hazed) m.emissive.copy(mistC); litMat.color.setRGB(1 + 1.05 * n.lamp, 1 + 0.42 * n.lamp, 1 - 0.12 * n.lamp); litMat.emissive.copy(WARM).multiplyScalar(n.lamp).add(mistC); sailMat.color.setRGB(1 + 0.4 * n.lamp, 1 + 0.18 * n.lamp, 1); farMat.color.setScalar(1 - 0.3 * n.ghost); glintMat.color.copy(c.pathC).multiplyScalar(n.path); lampK = n.lamp; gemK = n.gem; ghostK = n.ghost; pathK = n.path; darkMat.color.setScalar(0.55 + 0.45 * n.gem);
    },
    onTime(name) { isNight = name === 'night'; audio.setBeds([isNight ? 'pi_night' : 'pi_day']); },
    busy: () => sched.busy(),
    tap,
    update(dt, t) {
      sched.update(dt); idle.update(dt); rough *= Math.exp(-0.9 * dt); if (rough < 1e-3) rough = 0;
      animate(dt, t); stepShots(dt); poseLights(dt, t); stepTalk(dt); stepIdle(dt, t); rig.updateMatrixWorld(); push();
      if (frame % 2) water.step(t, rough);
      clouds.rotation.y = Math.sin(t * 0.008) * 0.07; fx.step(dt); hot.step(dt); frame++;
    },
    debug: { items, sched, idle, ships, arms, act, kr, find, batches, state: () => ({ sing, act: act.on, T: act.t, lampK, skins: skins.map((m) => `${m.geometry.attributes.position.count} corners, ${m.geometry.index.count / 3} triangles`).join('; '), copies: batches.reduce((n, b) => n + b.nodes.length, 0) }) },
    dispose() {
      sched.active.clear(); idle.active.clear(); disposeObject(group);
      for (const x of [signTex, scrollTex, talkTex, softTex]) x.dispose();
      for (const m of [landMat, farMat, propMat, litMat, sailMat, tintMat, waterMat, cloudsMat, glowMat, darkMat, signMat, haloMat, poolMat, ghostMat, glintMat]) m.dispose();
    },
  };
  buildSkins(); animate(0, 0); push(); water.step(0, 0);
  return api;
}
