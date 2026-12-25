// Monster Trucks at the Muddledome: a packed bowl of a stadium with a dirt floor, and five very silly trucks.
//   Scaldilocks       a teapot with golden ringlets who boils over
//   Gran Slam         a sofa, driven by a grandmother who does backflips
//   Prickle Me Pink   a tall cactus in a pink pot
//   Tusk Tusk         a walrus in a bowler hat
//   Rub-a-Dub Thud    a bathtub that adores mud
// Round about: a sparkle ring to jump through, a row of blow-up cars to squash (a man with a foot pump puts
// them right again), a mud pit, commentators, a big screen, a mascot, a hot-dog stall, a breakdown lorry,
// clowns at half-time, and a mole. Set pieces: the grand finale (tap the big screen) and the clowns.
//
// How the driving works: all five go round one closed circuit (see `route`), each keeping its distance from the
// one in front and waiting its turn for the ramp, the cars and the mud, so no two can ever be in one place. How
// high a truck is, and how it pitches and bounces, is a small spring simulation (see `drive`) fed by the ground
// under each axle. A jump is simply what happens when the ramp stops.
//
// Built for a weak GPU without instancing, so nothing here is an InstancedMesh. Trucks, people and props that
// move are a skeleton of plain Object3Ds (`rig`, never rendered) carrying copies of parts; all the copies live
// in ONE mesh per material, whose vertices are moved on the CPU (see push). A node may carry a stretch,
// `userData.s`, which applies to its part only and not to its children. The crowd is eight meshes, one per
// block of seats, so that the blocks behind the camera cost nothing.
//
// Extra preset keys: `cloud`, `fx` (tint on dust), `mist` (haze added so nothing goes black), `lamp` (0..1),
// `stand` (tint on crowd and seats).
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, paint, jitter, mergeGeometries,
  makeScheduler, disposeObject, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#0d57c2', horizon: '#7cc0ee', el: 50, az: 48, discEl: 20, sun: '#fff0d0', sunI: 2.5, disc: '#fff7d6',
    hemiSky: '#e2f1ff', hemiGround: '#b08a64', hemiI: 1.35, stars: 0, glow: 0.25,
    cloud: '#ffffff', fx: '#ffffff', mist: '#000000', stand: '#ffffff', lamp: 0,
  },
  sunset: {
    top: '#3a2a86', horizon: '#ff8a56', el: 30, az: -80, discEl: 7.5, sun: '#ffb070', sunI: 2.5, disc: '#ffe08a',
    hemiSky: '#ffc0c8', hemiGround: '#8a5a72', hemiI: 1.75, stars: 0.12, glow: 0.85,
    cloud: '#ff9a88', fx: '#ffd0a8', mist: '#12060c', stand: '#d8a8c8', lamp: 0.55,
  },
  night: {
    top: '#02041a', horizon: '#141f52', el: 62, az: -80, discEl: 8, sun: '#c4d2ff', sunI: 1.5, disc: '#f2f7ff',
    hemiSky: '#7488d8', hemiGround: '#5a4468', hemiI: 1.5, stars: 1, glow: 0.05,
    cloud: '#28386e', fx: '#d8dcf0', mist: '#040612', stand: '#7c86cc', lamp: 1,
  },
};

const RAD = Math.PI / 180, HALF = Math.PI / 2;
const TH = 0.5;                                             // how far round the home camera stands
const from = (u, w) => ({ x: u * Math.cos(TH) + w * Math.sin(TH), z: -u * Math.sin(TH) + w * Math.cos(TH) }); // right / towards the home camera
const WALL = 41, G = 9.8;
// The circuit is an oval, taken clockwise from above: the jump along z = -5 (heading +x), round past the pits, back
// along z = 9 over the cars, a few doughnuts in the mud, and round to the start again.
const OVAL = { x: 22, z: 2, r: 7 };
const J = { z: -5, up: [-17, -8], down: [8, 18], h: 3.4, hd: 3.1 };
const K = { x: 3.5, z: 9, half: 8.3, cars: 4, w: 2.4 };
const MUD = { x: -17.2, z: 6.5, r: 5.6, loop: 2.5, laps: 2 };
const TYRE = 1.2, AXLE = 1.75;                              // tyre radius, half the wheelbase
const TRUCKS = [
  { key: 'mt_teapot', name: 'SCALDILOCKS', hub: '#ffd24a', glow: '#ff8a2a', lip: 11.8, bg: '#e2452f', fg: '#fff0c8' },
  { key: 'mt_sofa', name: 'GRAN SLAM', hub: '#ff9ec4', glow: '#b45aff', lip: 9.3, kick: 3.3, bg: '#6a2f8a', fg: '#ffd24a' },
  { key: 'mt_cactus', name: 'PRICKLE ME PINK', hub: '#8fe04a', glow: '#ff3a9a', lip: 11.8, bg: '#ff5aa0', fg: '#ffffff' },
  { key: 'mt_walrus', name: 'TUSK TUSK', hub: '#7ad8ff', glow: '#2a9aff', lip: 11.8, bg: '#2f5a9a', fg: '#fff6e0' },
  { key: 'mt_bathtub', name: 'RUB-A-DUB THUD', hub: '#fff3da', glow: '#2affc0', lip: 11.8, bg: '#1f9a94', fg: '#ffffff' },
];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const turn = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const arc = (k) => Math.sin(clamp01(k) * Math.PI);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export function create(ctx) {
  const { camera, controls, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(9041);
  const jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const UP = V(0, 1, 0), wp = V(), wq = V(), wr = V(), pc = new THREE.Color();

  // ---------------------------------------------------------- materials
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const dirtMat = lam({ side: THREE.FrontSide }), propMat = lam({ shadowSide: THREE.BackSide }), standMat = lam(), crowdMat = lam(), rigMat = lam(), clownMat = lam(), cloudsMat = lam({ fog: false });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const hazed = [dirtMat, propMat, rigMat, clownMat];

  // ---------------------------------------------------------- modelling helpers. Everything faces +z.
  const ico = (d) => (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.IcosahedronGeometry(1, d), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const bit = ico(0), ball = ico(1);
  const gem = (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.OctahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const slab = (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.BoxGeometry(sx, sy, sz), C(color)).translate(x, y, z);
  function rod(color, r0, r1, a, b, sides = 5, open = true) { // tapered stick from a (radius r0) to b (radius r1)
    const p = V(...a), q = V(...b).sub(p), len = q.length();
    return prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), C(color)).translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, q.normalize())).translate(...a);
  }
  const bent = (color, r, pts, sides = 5) => pts.slice(1).map((p, i) => rod(color, r, r, pts[i], p, sides));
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
    for (const n of ['position', 'normal', 'color']) { const src = g.attributes[n].array, to = new Float32Array(keep.length * 9); keep.forEach((i, k) => { for (let q = 0; q < 9; q++) to[k * 9 + q] = src[i + q]; }); out.setAttribute(n, new THREE.BufferAttribute(to, 3)); }
    return out;
  }
  // Oval rings [z, y, halfWidth, halfHeight] joined up along z; colour is a hex or fn(ring, upness -1..1)
  function loft(pts, sides, color, amt = 0.04) {
    const ring = pts.map(([z, y, w, h]) => Array.from({ length: sides }, (_, j) => { const a = ((j + 0.5) / sides) * TAU; return [Math.cos(a) * w, y + Math.sin(a) * h, z]; })), pos = [], cols = [];
    const tone = (i, u) => jit(typeof color === 'function' ? color(i, u) : color, amt);
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < sides; j++) { const k = (j + 1) % sides, c = tone(i, Math.sin(((j + 1) / sides) * TAU)); quad(pos, ring[i][j], ring[i][k], ring[i + 1][k], ring[i + 1][j]); cols.push(c, c); }
    for (const i of [0, pts.length - 1]) for (let j = 0; j < sides; j++) { pos.push(0, pts[i][1], pts[i][0], ...ring[i][j], ...ring[i][(j + 1) % sides]); cols.push(tone(Math.min(i, pts.length - 2), 0)); }
    return raw(pos, (c, i) => cols[i]);
  }
  // Rings [radius, y] spun round the y axis; colour is a hex or fn(ring, angle)
  function lathe(pts, seg, color, amt = 0.03, off = 0) {
    const pos = [], cols = [], P = (i, j) => { const a = ((j + off) / seg) * TAU, r = Math.max(pts[i][0], 0.0001); return [Math.sin(a) * r, pts[i][1], Math.cos(a) * r]; };
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < seg; j++) { quad(pos, P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)); const c = jit(typeof color === 'function' ? color(i, ((j + 0.5 + off) / seg) * TAU) : color, amt); cols.push(c, c); }
    return lean(raw(pos, (c, i) => cols[i]));
  }
  const place = (list, x, y, z, ry = 0) => { for (const g of list) g.rotateY(ry).translate(x, y, z); return list; };
  const mk = (geo, mat = propMat, cast = true, receive = false) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; group.add(m); return m; };

  // ---------------------------------------------------------- the skeleton and its batches of parts
  const rig = new THREE.Object3D(), batches = [], skins = [];
  const node = (parent = rig, x = 0, y = 0, z = 0) => { const o = new THREE.Object3D(); o.position.set(x, y, z); parent.add(o); return o; };
  function weld(geo) { // share corners with the same place and colour: flat shading comes from the pixels, so no normals are needed
    const P = geo.attributes.position, K2 = geo.attributes.color, seen = new Map(), pos = [], col = [], idx = [];
    for (let i = 0; i < P.count; i++) {
      const v = [P.getX(i), P.getY(i), P.getZ(i)], c = [K2.getX(i), K2.getY(i), K2.getZ(i)], key = v.concat(c).map((q) => Math.round(q * 1e4)).join();
      if (!seen.has(key)) { seen.set(key, pos.length / 3); pos.push(...v); col.push(...c); }
      idx.push(seen.get(key));
    }
    geo.dispose();
    return { pos: new Float32Array(pos), col, idx, n: pos.length / 3 };
  }
  const batch = (geo, mat = rigMat) => { const b = { ...weld(Array.isArray(geo) ? lean(geo) : geo), mat, nodes: [], skin: null }; batches.push(b); return b; };
  function put(b, parent, x = 0, y = 0, z = 0, color = '#ffffff', s = null) { // hang a copy of a part on the skeleton
    const o = node(parent, x, y, z); o.userData.s = s; o.userData.b = b; o.userData.c = C(color); o.userData.last = new Float32Array(15); b.nodes.push(o); return o;
  }
  const twin = (b, mat) => { const c = { ...b, mat, nodes: [], skin: null }; batches.push(c); return c; };
  const own = (geo, parent, x = 0, y = 0, z = 0, mat = rigMat) => put(batch(geo, mat), parent, x, y, z); // a part used once
  const tintOf = (o, c) => { const { b, at } = o.userData, a = b.skin.geometry.attributes.color.array; for (let v = 0; v < b.n * 3; v += 3) { a[at + v] = b.col[v] * c.r; a[at + v + 1] = b.col[v + 1] * c.g; a[at + v + 2] = b.col[v + 2] * c.b; } };
  const recolour = (o, c) => { tintOf(o, c); o.userData.b.skin.geometry.attributes.color.needsUpdate = true; };
  function buildSkins() {
    for (const mat of new Set(batches.map((b) => b.mat))) {
      const mine = batches.filter((b) => b.mat === mat), total = mine.reduce((n, b) => n + b.n * b.nodes.length, 0), idx = [], g = new THREE.BufferGeometry(); let at = 0;
      if (total > 65535) throw new Error('trucks: too many corners for 16-bit indices');
      for (const b of mine) for (const o of b.nodes) { o.userData.at = at * 3; for (const i of b.idx) idx.push(at + i); at += b.n; }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(total * 3), 3)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
      const m = mk(g, mat, mat !== glowMat, false); m.frustumCulled = false; skins.push(m);
      for (const b of mine) { b.skin = m; for (const o of b.nodes) tintOf(o, o.userData.c); }
    }
  }
  function push() {
    for (const { skin, pos, n, nodes } of batches) {
      if (!skin.visible) continue;
      const out = skin.geometry.attributes.position.array; let moved = false;
      for (let i = 0; i < nodes.length; i++) {
        const u = nodes[i].userData, e = nodes[i].matrixWorld.elements, s = u.s, l = u.last; let same = true; // whatever hasn't moved is left alone
        for (let k = 0; k < 12; k++) { const v = s ? e[k] * s[k >> 2] : e[k]; if (Math.abs(v - l[k]) > 1e-5) { same = false; l[k] = v; } }
        for (let k = 12; k < 15; k++) if (Math.abs(e[k] - l[k]) > 1e-5) { same = false; l[k] = e[k]; }
        if (same) continue;
        moved = true; const a = l[0], b = l[1], c = l[2], d = l[4], f = l[5], g = l[6], h = l[8], q = l[9], r = l[10], tx = l[12], ty = l[13], tz = l[14];
        for (let v = 0, o = u.at; v < n * 3; v += 3, o += 3) { const x = pos[v], y = pos[v + 1], z = pos[v + 2]; out[o] = a * x + d * y + h * z + tx; out[o + 1] = b * x + f * y + q * z + ty; out[o + 2] = c * x + g * y + r * z + tz; }
      }
      if (moved) skin.geometry.attributes.position.needsUpdate = true;
    }
  }
  function aim(o, ax, ay, az, bx, by, bz) { // a stick or limb from a to b, in its parent's space
    o.position.set(ax, ay, az); wr.set(bx - ax, by - ay, bz - az); const len = wr.length() || 0.001;
    o.quaternion.setFromUnitVectors(UP, wr.multiplyScalar(1 / len)); o.userData.s[1] = len;
  }
  const hide = (o, on = true) => { o.scale.setScalar(on ? TINY : 1); };
  const worldOf = (o, x, y, z, out) => o.localToWorld(out.set(x, y, z));

  // ---------------------------------------------------------- the lie of the land
  const cars = Array.from({ length: K.cars }, (_, i) => ({ i, x: K.x + (i - (K.cars - 1) / 2) * K.w, flat: 0, to: 0, vel: 0, wob: 0 }));
  const carTop = (c) => 1.55 - 1.08 * c.flat;
  function ground(x, z) { // height of whatever a tyre would meet here
    if (Math.abs(z - J.z) < 3) {
      if (x > J.up[0] && x < J.up[1]) return J.h * Math.pow((x - J.up[0]) / (J.up[1] - J.up[0]), 1.6);
      if (x > J.down[0] && x < J.down[1]) return J.hd * Math.pow((J.down[1] - x) / (J.down[1] - J.down[0]), 1.25);
    } else if (Math.abs(z - K.z) < 3) {
      const d = Math.abs(x - K.x), edge = (K.cars * K.w) / 2;
      if (d < edge) return carTop(cars[Math.min(K.cars - 1, Math.floor((x - K.x + edge) / K.w))]);
      if (d < K.half) return 1.08 * smoothstep(K.half, edge, d);
    }
    const m = Math.hypot(x - MUD.x, z - MUD.z);
    return m < MUD.r ? -0.22 * smoothstep(MUD.r, MUD.r - 1.5, m) : 0;
  }

  // ---------------------------------------------------------- dirt, ramps, tyre marks
  const still = [], dirt = [], seats = [];
  const BROWN = C('#b97a48'), PALE = C('#cf9860'), DARK = C('#7a4a2c'), WET = C('#5a3420');
  {
    const N = 30, S = (WALL + 1) / (N / 2), pos = [], P = (i, j) => { const o = j % 2 ? 0.5 : 0, x = (i - N / 2 + o) * S, z = (j - N / 2) * S * 0.94, r = Math.hypot(x, z), k = r > WALL + 0.5 ? (WALL + 0.5) / r : 1; return [x * k, 0.9 * smoothstep(WALL - 4, WALL, r) + (hash2(i, j) - 0.5) * 0.1 * smoothstep(20, 28, r), z * k]; };
    function hash2(i, j) { const s = Math.sin(i * 12.99 + j * 78.23) * 43758.5; return s - Math.floor(s); }
    for (let j = 0; j < N + 1; j++) for (let i = 0; i < N; i++) { const a = P(i, j), b = P(i + 1, j), c = P(i, j + 1), d = P(i + 1, j + 1); if (j % 2) pos.push(...a, ...c, ...d, ...a, ...d, ...b); else pos.push(...a, ...c, ...b, ...b, ...c, ...d); }
    const lane = (x, z) => Math.abs(Math.hypot(Math.max(Math.abs(x) - OVAL.x, 0), z - OVAL.z) - OVAL.r); // from the middle of the track
    dirt.push(lean(paint(raw(pos), (c) => { const n = vnoise(c.x * 0.16 + 9, c.z * 0.16 + 4), w = 1 - smoothstep(1.2, 3.4, lane(c.x, c.z)); return jit(BROWN.clone().lerp(PALE, smoothstep(0.35, 0.75, n)).lerp(DARK, 0.4 * w + 0.35 * smoothstep(0.3, 0.1, n)), 0.055); })));
    // the mud pit: a wet bowl with a lip
    const m = [], M = (q, k) => { const a = (k / 18) * TAU, r = MUD.r * q * (1 + 0.05 * Math.sin(a * 3 + 1) + 0.03 * Math.sin(a * 7)); return [MUD.x + Math.cos(a) * r, [0.05, 0.07, 0.34, 0.02][Math.min(3, q < 0.3 ? 0 : q < 0.99 ? 1 : q < 1.1 ? 2 : 3)], MUD.z + Math.sin(a) * r]; };
    for (const [a, b] of [[0.001, 0.5], [0.5, 0.94], [0.94, 1.05], [1.05, 1.28]]) for (let k = 0; k < 18; k++) quad(m, M(a, k + 1), M(b, k + 1), M(b, k), M(a, k));
    dirt.push(lean(raw(m, (c) => { const r = Math.hypot(c.x - MUD.x, c.z - MUD.z) / MUD.r; return jit(r > 0.93 ? DARK : vnoise(c.x * 0.9, c.z * 0.9) > 0.6 ? C('#7d5236') : WET, 0.09); })));
    // chunky tyre marks along the lanes
    const marks = [], dark = C('#6b4028'), stripe = (x, z, a, w, l) => { const s = Math.sin(a), c = Math.cos(a), q = (u, v) => [x + c * u + s * v, 0.045, z - s * u + c * v]; quad(marks, q(w, -l), q(w, l), q(-w, l), q(-w, -l)); };
    const along = (n, f) => { for (let i = 0; i < n; i++) { const [x, z, a] = f(i / n); if (ground(x, z) > 0.01) continue; for (const o of [-1.3, 1.3]) stripe(x + Math.cos(a) * o, z - Math.sin(a) * o, a, 0.42, 0.2); } };
    along(74, (k) => [-22 + k * 44, -5, HALF]); along(74, (k) => [-22 + k * 44, 9, -HALF]);
    for (const e of [-1, 1]) along(36, (k) => { const a = k * Math.PI; return [e * (OVAL.x + OVAL.r * Math.sin(a)), OVAL.z + OVAL.r * Math.cos(a), e > 0 ? HALF + a : HALF - a]; });
    dirt.push(raw(marks, () => jit(dark, 0.1)));
  }
  function ramp(x0, x1, z, half, paintTop, side) { // a solid wedge under the height function
    const n = 9, top = [], flank = [], Y = (x) => Math.max(ground(THREE.MathUtils.clamp(x, Math.min(x0, x1) + 0.001, Math.max(x0, x1) - 0.001), z), 0.03);
    for (let i = 0; i < n; i++) {
      const a = lerp(x0, x1, i / n), b = lerp(x0, x1, (i + 1) / n), ya = Y(a), yb = Y(b);
      quad(top, [a, ya, z - half], [a, ya, z + half], [b, yb, z + half], [b, yb, z - half]);
      for (const s of [-1, 1]) quad(flank, [a, ya, z + s * half], [b, yb, z + s * half], [b, 0, z + s * (half + yb * 0.42)], [a, 0, z + s * (half + ya * 0.42)]);
    }
    const e = Y(x1), d = Math.sign(x1 - x0); quad(flank, [x1, e, z - half], [x1, e, z + half], [x1 + d * 0.25, 0, z + half + e * 0.42], [x1 + d * 0.25, 0, z - half - e * 0.42]);
    still.push(lean(raw(top, (c, i) => paintTop(i >> 1))), lean(raw(flank, () => jit(side, 0.09))));
  }
  ramp(J.up[0], J.up[1], J.z, 2.6, (i) => jit(i > 7 ? '#ffd23a' : i % 2 ? '#f0682a' : '#fff0d8', 0.03), '#a3653a');
  ramp(J.down[1], J.down[0], J.z, 3.0, (i) => jit(i > 7 ? '#ffd23a' : '#c58c56', 0.06), '#96592f');
  { const e = (K.cars * K.w) / 2 + 0.06; for (const s of [-1, 1]) ramp(K.x + s * K.half, K.x + s * e, K.z, 2.3, (i) => jit(i % 2 ? '#3ab4c8' : '#fff0d8', 0.03), '#a3653a'); }

  // ---------------------------------------------------------- the stadium. rim(phi, r): phi = 0 is straight ahead from home
  const rim = (phi, r) => { const p = from(Math.sin(phi) * r, -Math.cos(phi) * r); return [p.x, p.z]; };
  const facing = (x, z) => Math.atan2(-x, -z);              // the yaw that looks at the middle
  const ROWS = 8, R0 = 43.2, RUN = 1.75, RISE = 1.32, Y0 = 2.7, BLOCKS = 8;
  const BOX = { phi: -25 * RAD, r: 48.6, y: 7.2 }, SCR = { phi: -1 * RAD, r: 61, y: 19.4, w: 22, h: 11 };
  const signs = [];
  const signUV = (g, row, rows = 16) => { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (row + 0.03 + 0.94 * (1 - uv.getY(i))) / rows); return g; };
  const sign = (row, w, h, x, y, z, ry, tilt = 0) => { const g = signUV(new THREE.PlaneGeometry(w, h).toNonIndexed(), row).rotateX(tilt).rotateY(ry).translate(x, y, z); signs.push(g); };
  {
    const wall = [], W = 72, cols = ['#7a2f9a', '#8c3cae'];
    for (let i = 0; i < W; i++) { const [ax, az] = rim((i / W) * TAU, WALL), [bx, bz] = rim(((i + 1) / W) * TAU, WALL), [cx, cz] = rim((i / W) * TAU, WALL + 0.9), [dx, dz] = rim(((i + 1) / W) * TAU, WALL + 0.9), p = []; quad(p, [ax, 0.4, az], [bx, 0.4, bz], [bx, 2.6, bz], [ax, 2.6, az]); quad(p, [ax, 2.6, az], [bx, 2.6, bz], [dx, 2.6, dz], [cx, 2.6, cz]); seats.push(raw(p, (c, k) => jit(k > 1 ? '#ffd23a' : cols[i % 2], 0.03))); }
    const shades = ['#3a5aa8', '#a83a6a', '#2f8a8a', '#b8642a'];
    for (let b = 0; b < BLOCKS; b++) for (let q = 0; q < 5; q++) { // seating, in flat facets
      const a0 = (b / BLOCKS) * TAU + 0.035 + (q / 5) * (TAU / BLOCKS - 0.07), a1 = a0 + (TAU / BLOCKS - 0.07) / 5, p = [];
      for (let r = 0; r < ROWS; r++) { const ra = R0 + r * RUN, y = Y0 + r * RISE, A = (a, rr, yy) => { const [x, z] = rim(a, rr); return [x, yy, z]; }; quad(p, A(a0, ra, y - RISE), A(a1, ra, y - RISE), A(a1, ra, y), A(a0, ra, y)); quad(p, A(a0, ra, y), A(a1, ra, y), A(a1, ra + RUN, y), A(a0, ra + RUN, y)); }
      seats.push(raw(p, (c, k) => jit(C(shades[b % 4]).multiplyScalar(k % 4 < 2 ? 0.62 : 1), 0.05)));
    }
    for (let b = 0; b < BLOCKS; b++) { // aisles, with a dark tunnel under each
      const phi = (b / BLOCKS) * TAU, p = [], n = 8, ax = (a, rr, y) => { const [x, z] = rim(a, rr); return [x, y, z]; };
      for (let i = 0; i < n; i++) quad(p, ax(phi - 0.05, R0 + i * RUN, Y0 + i * RISE - 0.5), ax(phi + 0.05, R0 + i * RUN, Y0 + i * RISE - 0.5), ax(phi + 0.05, R0 + (i + 1) * RUN, Y0 + (i + 1) * RISE - 0.5), ax(phi - 0.05, R0 + (i + 1) * RUN, Y0 + (i + 1) * RISE - 0.5));
      seats.push(raw(p, (c, k) => C((k >> 1) % 2 ? '#d8cfe0' : '#b8aec8')));
    }
    const top = Y0 + (ROWS - 1) * RISE, back = R0 + ROWS * RUN; // the back wall and its bunting
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * TAU, b = ((i + 1) / 48) * TAU, [ax, az] = rim(a, back), [bx, bz] = rim(b, back), p = [], f = []; quad(p, [ax, top, az], [bx, top, bz], [bx, top + 1.7, bz], [ax, top + 1.7, az]); seats.push(raw(p, () => jit(i % 2 ? '#5a2a78' : '#6a3488', 0.03)));
      const col = ['#ffd23a', '#ff5a8a', '#3ad0c0', '#ff8a3a'][i % 4]; f.push(ax, top + 1.7, az, ax, top + 3.6, az, lerp(ax, bx, 0.42), top + 2.9, lerp(az, bz, 0.42)); seats.push(raw(f, () => C(col)));
    }
    // sponsors' boards: all of them invented
    [0, 3, 1, 5, 2, 6, 0, 4, 7, 3, 0, 5, 1, 6, 0, 2, 7, 4].forEach((row, i) => { const phi = (i / 18) * TAU, [x, z] = rim(phi, WALL - 0.42); sign(row, 10.6, 1.33, x, 1.62, z, facing(x, z)); });
  }
  // the big screen's frame, the commentary box and four floodlight towers
  const { cos: cs, sin: sn } = Math, SRY = -TH - SCR.phi, [SX, SZ] = rim(SCR.phi, SCR.r);
  still.push(...place([slab('#2a2440', SCR.w + 1.2, SCR.h + 1.2, 0.8, 0, 0, -0.6), slab('#ffd23a', SCR.w + 1.6, 0.5, 1, 0, SCR.h / 2 + 0.7, -0.5), slab('#ffd23a', SCR.w + 1.6, 0.5, 1, 0, -SCR.h / 2 - 0.7, -0.5), slab('#4a4460', 1.4, 14, 1, -7, -SCR.h / 2 - 7, -0.9), slab('#4a4460', 1.4, 14, 1, 7, -SCR.h / 2 - 7, -0.9),
    ...[-1, 1].flatMap((s) => [slab('#ff5a8a', 1.7, 5.2, 1.6, s * (SCR.w / 2 + 1.7), 1.6, -0.4), slab('#3a3050', 1.7, 4.4, 1.6, s * (SCR.w / 2 + 1.7), -3.4, -0.4), ball('#1c1828', 0.62, 0.62, 0.3, s * (SCR.w / 2 + 1.7), 2.8, 0.4), ball('#1c1828', 0.62, 0.62, 0.3, s * (SCR.w / 2 + 1.7), 0.7, 0.4)])], SX, SCR.y, SZ, SRY));
  const [BX, BZ] = rim(BOX.phi, BOX.r), BRY = facing(BX, BZ);
  still.push(...place([slab('#fff0d8', 9.4, 0.5, 5, 0, 0, 0), slab('#ff8a3a', 9.6, 1.5, 0.4, 0, 0.9, 2.5), slab('#fff0d8', 9.4, 5.4, 0.4, 0, 2.7, -2.3), slab('#ffd9b0', 0.4, 5.4, 4.8, -4.6, 2.7, 0), slab('#ffd9b0', 0.4, 5.4, 4.8, 4.6, 2.7, 0), slab('#7a2f9a', 10.4, 0.5, 6, 0, 5.6, 0.2), slab('#ffd23a', 10.6, 0.4, 0.4, 0, 5.6, 3.2),
    slab('#5a3a78', 1.1, 7, 3, -3.4, -3.6, 0), slab('#5a3a78', 1.1, 7, 3, 3.4, -3.6, 0), rod('#3a3050', 0.07, 0.07, [-1.4, 1.6, 2.3], [-1.6, 2.6, 1.9], 4), bit('#3a3050', 0.24, 0.26, 0.24, -1.6, 2.7, 1.9), rod('#3a3050', 0.07, 0.07, [2.4, 1.6, 2.3], [2.2, 2.6, 1.9], 4), bit('#3a3050', 0.24, 0.26, 0.24, 2.2, 2.7, 1.9)], BX, BOX.y, BZ, BRY));
  sign(8, 8.6, 1.08, BX + sn(BRY) * 2.75, BOX.y + 0.9, BZ + cs(BRY) * 2.75, BRY);
  const towers = [27, 117, 207, 297].map((d, i) => { const [x, z] = rim(d * RAD, 60); const ry = facing(x, z); still.push(...place([rod('#8a86a8', 0.8, 0.45, [0, 4, -0.7], [0, 25, -0.7], 6), slab('#5a5678', 8.4, 4.4, 0.5, 0, 25.2, -0.5), slab('#8a86a8', 9.4, 0.3, 1.2, 0, 22.8, 0)], x, 0, z, ry)); return { i, x, z, ry, y: 25.2, flick: 0 }; });

  // ---------------------------------------------------------- props that never move
  const tyreGeo = (r, w, y, c) => lathe([[r * 0.9, 0], [r * 1.04, w * 0.5], [r * 0.9, w], [r * 0.5, w * 0.9]].slice(0, y > 0.6 ? 4 : 3), 7, c).translate(0, y, 0);
  const stack = (x, z, n, cols, ry = 0) => still.push(...place(Array.from({ length: n }, (_, i) => tyreGeo(0.85, 0.48, i * 0.49, cols[i % cols.length]).translate((rand() - 0.5) * 0.12, 0, (rand() - 0.5) * 0.12)), x, 0, z, ry));
  for (const [x, z] of [[-31.6, -7], [-33.4, 2], [-31.6, 11], [31.5, -8.4], [31, 13.4]]) for (let k = 0; k < 2; k++) stack(x + (k - 0.5) * 0.5, z + (k - 0.5) * 1.8, 3, k % 2 ? ['#e2452f', '#fff0d8'] : ['#fff0d8', '#2f6ad0']);
  stack(-12.6, -0.6, 4, ['#ffd23a', '#2a2632']); stack(-10.7, -1.3, 3, ['#2a2632', '#ff5a8a']);
  const baleGeo = (x, y, z, ry) => place([slab('#e6b84a', 1.9, 0.95, 1.05, 0, 0.475, 0), slab('#c8862f', 0.14, 0.99, 1.09, 0, 0.475, 0)], x, y, z, ry);
  for (let i = 0; i < 9; i++) if (i !== 4) { const a = -0.62 + i * 0.155, x = Math.sin(a) * 33 - 1, z = -Math.cos(a) * 26 + 2; still.push(...baleGeo(x - 1, 0, z, -a), ...baleGeo(x + 1.05, 0, z + 0.05, -a + 0.05), ...baleGeo(x, 0.95, z, -a - 0.04)); }
  // the sparkle ring's stand, and plates for the jellies
  const RING = { x: 0.6, y: 8.3, r: 5.5 };
  for (const s of [-1, 1]) still.push(rod('#f4e8ff', 0.3, 0.22, [RING.x, 0, J.z + s * 6.1], [RING.x, RING.y, J.z + s * 5.75], 6), slab('#7a2f9a', 1.8, 0.5, 1.8, RING.x, 0.25, J.z + s * 6.1), rod('#f4e8ff', 0.14, 0.14, [RING.x - 1.5, 0.1, J.z + s * 6.1], [RING.x, 3.4, J.z + s * 6.0], 4), rod('#f4e8ff', 0.14, 0.14, [RING.x + 1.5, 0.1, J.z + s * 6.1], [RING.x, 3.4, J.z + s * 6.0], 4));
  still.push(prep(new THREE.TorusGeometry(RING.r, 0.2, 4, 26), C('#ffffff')).rotateY(HALF).translate(RING.x, RING.y, J.z));
  const JX = [-4.6, 0.3, 5.0]; for (const x of JX) still.push(lathe([[0.01, 0.12], [1.5, 0.12], [1.85, 0.3], [1.7, 0.1], [0.9, 0.02]], 10, '#f4f0ff').translate(x, 0.02, J.z));
  // the judges' table
  const JT = { x: -0.8, z: -14.6, ry: 0.22 };
  still.push(...place([slab('#fff0d8', 8.6, 0.25, 1.5, 0, 1.75, 0), slab('#e2452f', 8.4, 1.65, 0.2, 0, 0.85, 0.6), ...[-3.4, -1.7, 0, 1.7, 3.4].map((x) => slab('#ffd23a', 0.7, 1.65, 0.24, x, 0.85, 0.6))], JT.x, 0, JT.z, JT.ry));
  sign(9, 5.4, 0.68, JT.x + sn(JT.ry) * 0.76, 0.95, JT.z + cs(JT.ry) * 0.76, JT.ry);
  // the pits: a striped awning, a tool chest, and a kettle on it
  const PIT = { x: 36.4, z: 2 };
  { const L = []; for (const [x, z] of [[-1.9, -4], [1.9, -4], [-1.9, 4], [1.9, 4]]) L.push(rod('#f4e8ff', 0.13, 0.13, [x, 0, z], [x, x < 0 ? 4 : 4.8, z], 5)); for (let i = 0; i < 7; i++) { const z = -4.2 + i * 1.2, p = []; quad(p, [-2.4, 3.9, z], [-2.4, 3.9, z + 1.2], [2.3, 4.95, z + 1.2], [2.3, 4.95, z]); quad(p, [-2.4, 3.9, z], [-2.4, 3.9, z + 1.2], [-2.45, 3.3, z + 1.2], [-2.45, 3.3, z]); L.push(raw(p, () => C(i % 2 ? '#fff0d8' : '#1f9a94'))); } L.push(slab('#e2452f', 1, 1.3, 2.4, 0.8, 0.65, 2.4), slab('#fff0d8', 1.06, 0.12, 2.5, 0.8, 0.85, 2.4), blobPot(0.8, 1.32, 2.0)); still.push(...place(L, PIT.x, 0, PIT.z)); stack(PIT.x + 0.6, PIT.z - 2.6, 4, ['#2a2632']); sign(10, 7, 0.88, PIT.x - 2.62, 3.5, PIT.z, -HALF); }
  function blobPot(x, y, z) { return mergeGeometries([ball('#7ad0e8', 0.3, 0.26, 0.3, x, y + 0.24, z), rod('#7ad0e8', 0.08, 0.05, [x, y + 0.2, z + 0.2], [x, y + 0.45, z + 0.5], 4), bit('#ffd23a', 0.08, 0.08, 0.08, x, y + 0.54, z)]); }
  // the hot-dog stall, under one enormous sausage
  const DOG = { ...from(-11.6, 14.4), ry: 0.72 };
  { const L = [slab('#e2452f', 4.4, 1.5, 1.7, 0, 0.85, 0), slab('#fff0d8', 4.7, 0.18, 2.0, 0, 1.68, 0), rod('#f4e8ff', 0.09, 0.09, [-2, 1.7, -0.7], [-2, 4, -0.7], 4), rod('#f4e8ff', 0.09, 0.09, [2, 1.7, -0.7], [2, 4, -0.7], 4)]; for (let i = 0; i < 5; i++) L.push(slab(i % 2 ? '#fff0d8' : '#ffb52e', 0.96, 0.12, 2.5, -1.92 + i * 0.96, 4.0, 0).rotateX(0.05)); for (const s of [-1, 1]) L.push(rod('#3a3050', 0.5, 0.5, [s * 1.5, 0.45, 0.8], [s * 1.5, 0.45, 1.05], 9, false), rod('#ffd23a', 0.2, 0.2, [s * 1.5, 0.45, 1.0], [s * 1.5, 0.45, 1.1], 6, false)); for (let i = 0; i < 5; i++) L.push(rod('#c2502a', 0.09, 0.09, [0.5 + i * 0.24, 1.86, -0.3], [0.5 + i * 0.24, 1.86, 0.5], 5, false)); still.push(...place(L, DOG.x, 0, DOG.z, DOG.ry)); sign(11, 4.0, 0.5, DOG.x + sn(DOG.ry) * 0.87, 0.95, DOG.z + cs(DOG.ry) * 0.87, DOG.ry); }

  // ---------------------------------------------------------- shared moving parts
  const B = {
    tyre: batch(lathe([[0.6, -0.44], [1.08, -0.5], [1.2, 0], [1.08, 0.5], [0.6, 0.44]], 10, (i, a) => (i === 1 || i === 2 ? (Math.floor((a / TAU) * 10) % 2 ? '#453e4e' : '#1f1b26') : '#332d3a')).rotateZ(HALF)),
    hub: batch([lathe([[0.64, -0.3], [0.5, -0.46], [0.001, -0.4]], 6, (i, a) => (i === 1 ? '#c8c8d0' : '#ffffff')).rotateZ(HALF), lathe([[0.66, 0.36], [0.001, 0.46]], 6, '#ffffff').rotateZ(HALF)]),
    axle: batch([rod('#6a6478', 0.15, 0.15, [-1.4, 0, 0], [1.4, 0, 0], 5), gem('#8a849a', 0.4, 0.38, 0.4)]),
    coil: batch(lathe([[0.14, 0], [0.25, 0.17], [0.14, 0.34], [0.25, 0.5], [0.14, 0.67], [0.25, 0.84]], 4, (i) => (i % 2 ? '#c8c8d0' : '#ffffff'))),
    stick: batch(rod('#ffffff', 1, 1, [0, 0, 0], [0, 1, 0], 5, false)), slab: batch(slab('#ffffff', 1, 1, 1)), ball: batch(ball('#ffffff', 1, 1, 1)), bit: batch(bit('#ffffff', 1, 1, 1)),
    limb: batch(rod('#ffffff', 0.14, 0.095, [0, 0, 0], [0, 1, 0], 4)), hand: batch(gem('#ffffff', 0.15, 0.15, 0.15)), boot: batch(slab('#ffffff', 0.24, 0.17, 0.42, 0, 0.085, 0.07)),
    torso: batch(lathe([[0.2, -0.06], [0.33, 0.2], [0.32, 0.5], [0.13, 0.68]], 7, (i, a) => (i < 2 ? '#d8d8e0' : '#ffffff'))),
    head: batch([lathe([[0.08, -0.25], [0.28, -0.08], [0.25, 0.16], [0.001, 0.28]], 7, '#ffffff'), gem('#ffd8d0', 0.07, 0.07, 0.08, 0, -0.02, 0.3), ...[-1, 1].map((s) => gem('#1c1626', 0.045, 0.065, 0.04, s * 0.11, 0.06, 0.265)), raw([-0.09, -0.1, 0.27, 0, -0.16, 0.25, 0.09, -0.1, 0.27], () => C('#8a2c30'))]),
    cap: batch([lathe([[0.31, 0.04], [0.27, 0.22], [0.001, 0.36]], 8, '#ffffff'), slab('#e8e8e8', 0.4, 0.05, 0.3, 0, 0.08, 0.36)]), helmet: batch([ball('#ffffff', 0.37, 0.36, 0.38, 0, 0.12, -0.05), slab('#3a3050', 0.5, 0.05, 0.2, 0, 0.2, 0.27)]),
    curls: batch([bit('#ffffff', 0.24, 0.24, 0.24, -0.33, 0.1, -0.03), bit('#ffffff', 0.24, 0.24, 0.24, 0.33, 0.1, -0.03), bit('#ffffff', 0.2, 0.16, 0.2, 0, 0.28, -0.06)]), nose: batch(bit('#ffffff', 0.11, 0.11, 0.11, 0, -0.02, 0.34)),
    lamp: batch(prep(new THREE.CircleGeometry(0.25, 7), C('#ffffff')).translate(0, 0, 0.1), glowMat), gem: batch(gem('#ffffff', 0.2, 0.2, 0.2), glowMat), panel: batch(prep(new THREE.PlaneGeometry(1.3, 1.1), C('#ffffff')), glowMat), small: batch(lathe([[0.6, -0.44], [1.2, -0.44], [1.2, 0.44], [0.6, 0.44]], 8, '#2a2530').rotateZ(HALF)), disc: batch([lathe([[0.62, -0.38], [0.001, -0.5]], 6, '#ffffff').rotateZ(HALF), lathe([[0.62, 0.38], [0.001, 0.5]], 6, '#ffffff').rotateZ(HALF)]),
  };
  const links = [], link = (geo, n, mat = propMat) => { const m = mk(geo, mat); m.matrixAutoUpdate = false; links.push([m, n]); return m; };
  const halos = []; // { o: node, c: colour, k: brightness }
  const SKIN = ['#f0b48c', '#8a5636', '#c98a5a', '#ffd0ac', '#6a4030'];

  // ---------------------------------------------------------- people. Hands and feet reach for points in the person's own space.
  const people = []; let P0 = B;
  function man(parent, x, y, z, o = {}) {
    const m = { root: node(parent, x, y, z), arm: [], leg: [], hands: [], boots: [], seed: rand() * 9, t: 0, act: '' };
    m.root.rotation.y = o.ry || 0; m.root.scale.setScalar(o.scale || 1); m.ry = o.ry || 0; m.x = x; m.y = y; m.z = z;
    m.body = node(m.root, 0, 0.84, 0); put(P0.torso, m.body, 0, 0, 0, o.shirt); m.head = node(m.body, 0, 0.9, 0); put(P0.head, m.head, 0, 0, 0, SKIN[o.skin || 0]);
    if (o.hat) put(P0[o.hat[0]], m.head, 0, 0, 0, o.hat[1]); if (o.nose) put(P0.nose, m.head, 0, 0, 0, o.nose);
    for (const s of [-1, 1]) { m.arm.push(put(P0.limb, m.body, 0, 0, 0, o.shirt, [1, 1, 1])); m.hands.push(put(P0.hand, m.body, 0, 0, 0, o.gloves || SKIN[o.skin || 0])); if (!o.sits) { m.leg.push(put(P0.limb, m.root, 0, 0, 0, o.legs || '#3a4a78', [1.2, 1, 1.2])); m.boots.push(put(P0.boot, m.root, 0, 0, 0, o.boots || '#3a2c34')); } }
    hand(m, 0, -0.45, 0.02, 0.08); hand(m, 1, 0.45, 0.02, 0.08); if (!o.sits) { foot(m, 0, 0, 0); foot(m, 1, 0, 0); }
    people.push(m); return m;
  }
  function hand(m, i, x, y, z) { const s = i ? 1 : -1; aim(m.arm[i], s * 0.27, 0.54, 0, x, y, z); m.hands[i].position.set(x, y, z); }
  function foot(m, i, y, z) { const s = i ? 1 : -1; aim(m.leg[i], s * 0.15, 0.84 + m.body.position.y - 0.84, 0, s * 0.17, y + 0.1, z); m.boots[i].position.set(s * 0.17, y, z); }
  function stride(m, th, k = 1) { for (let i = 0; i < 2; i++) { const p = th + i * Math.PI; foot(m, i, Math.max(0, Math.sin(p)) * 0.22 * k, Math.cos(p) * 0.36 * k); hand(m, i, (i ? 0.42 : -0.42), 0.1, -Math.cos(p) * 0.36 * k + 0.05); } m.body.position.y = 0.84 + Math.abs(Math.sin(th)) * 0.05 * k; }
  function cheer(m, t, k = 1) { for (let i = 0; i < 2; i++) hand(m, i, (i ? 0.42 : -0.42) + Math.sin(t * 9 + i) * 0.1, lerp(0.02, 1.15, k), 0.08); const h = Math.abs(Math.sin(t * 7)) * 0.22 * k; m.root.position.y = m.y + h; }
  function rest(m, t) { const b = Math.sin(t * 1.8 + m.seed) * 0.02; m.body.position.y = 0.84 + b; hand(m, 0, -0.42, 0.02, 0.1 + b); hand(m, 1, 0.42, 0.02, 0.1 - b); foot(m, 0, 0, 0); foot(m, 1, 0, 0); m.root.position.y = m.y; m.head.rotation.set(Math.sin(t * 0.7 + m.seed) * 0.08, Math.sin(t * 0.5 + m.seed * 2) * 0.5, 0); }

  // ---------------------------------------------------------- the trucks. In a body's space y = 0 is the axles and +z is forwards.
  const frame = (c) => [slab(c, 1.5, 0.24, 4.4, 0, 0.5, 0), slab(c, 2.7, 0.2, 0.3, 0, 0.62, 2.1), slab(c, 2.7, 0.2, 0.3, 0, 0.62, -2.1), rod('#d8d4e4', 0.12, 0.15, [-0.95, 0.5, -1.9], [-1.2, 1.1, -2.7], 5), rod('#d8d4e4', 0.12, 0.15, [0.95, 0.5, -1.9], [1.2, 1.1, -2.7], 5)];
  const flower = (c, x, y, z, r = 0.3) => [...Array.from({ length: 5 }, (_, i) => gem(c, r * 0.5, r * 0.5, r * 0.3, x + Math.cos((i / 5) * TAU) * r * 0.6, y + Math.sin((i / 5) * TAU) * r * 0.6, z)), gem('#ffd23a', r * 0.35, r * 0.35, r * 0.35, x, y, z + 0.05)];
  const BODY = [
    () => { // Scaldilocks: a tall, zigzag-painted teapot
      const g = frame('#e2452f'), zig = (i, a) => { const k = Math.floor((a / TAU) * 12) % 2; return i === 2 ? (k ? '#ff9a2e' : '#17a398') : i === 3 ? (k ? '#17a398' : '#ff9a2e') : i === 5 ? '#ffd86a' : i === 0 ? '#0f7a74' : '#17a398'; };
      g.push(lathe([[1.1, 0.62], [1.62, 0.8], [2.0, 1.5], [2.02, 2.1], [1.75, 2.75], [1.35, 3.15], [1.45, 3.3], [1.2, 3.3]], 12, zig).scale(0.95, 1, 1.05));
      g.push(...[[0, 1.2, 1.8], [0, 1.5, 2.6], [0, 2.3, 3.05], [0, 3.1, 3.3]].map((p, i, l) => (i < 3 ? rod(i % 2 ? '#ff9a2e' : '#17a398', 0.55 - i * 0.12, 0.43 - i * 0.12, p, l[i + 1], 7) : rod('#ffd86a', 0.26, 0.34, p, [0, 3.3, 3.42], 7))));
      g.push(...bent('#ff9a2e', 0.2, [[0, 2.75, -1.6], [0, 3.0, -2.5], [0, 2.3, -3.0], [0, 1.4, -2.7], [0, 1.1, -1.8]], 6));
      return g;
    },
    () => { // Gran Slam: a deep-buttoned sofa on a rug
      const g = frame('#ffd23a'), P = '#8a3fb8', D = '#6a2a94', L = '#a45ad0';
      g.push(slab('#1f9a94', 3.5, 0.12, 4.0, 0, 0.7, 0)); for (let i = 0; i < 12; i++) g.push(slab(i % 2 ? '#fff0d8' : '#ffd23a', 0.18, 0.05, 0.3, -1.6 + i * 0.29, 0.7, 2.1));
      g.push(slab(D, 3.6, 0.75, 2.9, 0, 1.15, -0.1), slab(L, 1.72, 0.42, 2.1, -0.88, 1.7, 0.4), slab(L, 1.72, 0.42, 2.1, 0.88, 1.7, 0.4));
      const back = lathe([[0.001, -0.35], [1.75, -0.35], [1.95, -0.1], [1.95, 0.25], [1.7, 0.4], [0.001, 0.4]], 14, (i, a) => (i === 4 ? (Math.floor((a / TAU) * 14) % 2 ? P : L) : i === 2 ? L : P)).rotateX(HALF).scale(1, 0.95, 1).translate(0, 2.1, -1.25); g.push(back);
      for (const s of [-1, 1]) { g.push(slab(P, 0.62, 1.0, 2.9, s * 1.75, 1.6, 0), rod(L, 0.48, 0.48, [s * 1.8, 2.2, -1.45], [s * 1.8, 2.2, 1.5], 8, false), rod('#ffd23a', 0.26, 0.26, [s * 1.8, 2.2, 1.5], [s * 1.8, 2.2, 1.56], 7, false)); for (const y of [2.5, 3.2]) for (const x of [0.4, 1.1]) g.push(bit('#ffd23a', 0.08, 0.08, 0.06, s * x, y, -0.82)); }
      g.push(slab('#ffb52e', 0.85, 0.75, 0.3, -1.1, 2.25, -0.55).rotateZ(0), slab('#ff5a8a', 0.8, 0.7, 0.28, 1.15, 2.2, -0.5));
      g.push(rod('#ffd23a', 0.07, 0.07, [1.75, 2.6, -1.1], [1.75, 4.2, -1.1], 5), lathe([[0.75, 0], [0.35, 0.75]], 8, (i, a) => (Math.floor((a / TAU) * 8) % 2 ? '#fff0d8' : '#ff8aa8')).translate(1.75, 4.0, -1.1)); // the standard lamp
      return g;
    },
    () => { // Prickle Me Pink: a cactus in a pot, on wheels
      const g = frame('#3a3050'), rib = (i, a) => (Math.floor((a / TAU) * 14) % 2 ? '#2f9a4a' : '#5cc85a');
      g.push(lathe([[1.15, 0.6], [1.55, 1.7], [1.85, 1.75], [1.9, 2.15], [1.65, 2.2], [1.6, 2.0], [0.001, 2.0]], 10, (i, a) => (i === 5 ? '#7a4a2c' : i === 0 ? (Math.floor((a / TAU) * 10) % 2 ? '#ff5aa0' : '#ff8ac0') : '#ffd23a')));
      g.push(lathe([[0.9, 2.0], [1.08, 2.8], [1.08, 4.0], [0.9, 4.8], [0.5, 5.3], [0.001, 5.45]], 14, rib).scale(1, 0.94, 1)); const sp = '#fff6c8';
      for (let i = 0; i < 22; i++) { const a = i * 2.4, y = 2.5 + (i / 22) * 2.2, x = Math.sin(a) * 1.06, z = Math.cos(a) * 1.06; if (z > 0.75 && y > 3.0 && y < 4.4) continue; g.push(rod(sp, 0.05, 0.004, [x, y, z], [x * 1.28, y + 0.12, z * 1.28], 3)); }
      return g;
    },
    () => { // Tusk Tusk: a walrus out for the evening
      const g = frame('#c8a24a'), S = '#5a7a9a', L = '#7a9aba';
      g.push(loft([[-2.9, 1.0, 0.5, 0.25], [-2.3, 1.35, 1.2, 0.75], [-1.2, 1.75, 1.7, 1.2], [0.2, 2.05, 1.8, 1.45], [1.2, 2.4, 1.6, 1.5], [2.0, 2.6, 1.2, 1.2], [2.5, 2.6, 0.6, 0.7]], 10, (i, u) => (u < -0.55 ? '#c8b0a0' : u > 0.75 ? L : S), 0.05));
      for (const s of [-1, 1]) {
        g.push(ball('#d8c0ac', 0.62, 0.5, 0.5, s * 0.46, 2.15, 2.45)); for (let k = 0; k < 4; k++) g.push(rod('#fff0d8', 0.04, 0.01, [s * 0.7, 2.25 - k * 0.12, 2.7], [s * (1.5 - k * 0.1), 2.35 - k * 0.28, 2.9], 3));
        g.push(rod('#fffbe8', 0.17, 0.12, [s * 0.36, 1.95, 2.72], [s * 0.42, 1.2, 2.92], 6), rod('#fffbe8', 0.12, 0.02, [s * 0.42, 1.2, 2.92], [s * 0.36, 0.55, 2.8], 6), ball('#ffffff', 0.24, 0.27, 0.16, s * 0.58, 3.05, 2.2), gem('#1c1626', 0.12, 0.17, 0.08, s * 0.56, 3.04, 2.37));
        g.push(loft([[-3.7, 1.1, 0.14, 0.05], [-3.2, 1.05, 0.5, 0.12], [-2.7, 1.0, 0.3, 0.2]], 6, S).rotateY(s * 0.4).translate(s * 0.35, 0, 0.3));
      }
      g.push(gem('#3a2c3a', 0.24, 0.16, 0.16, 0, 2.55, 2.88), gem('#ff5a5a', 0.34, 0.24, 0.16, -0.36, 1.35, 1.55), gem('#ff5a5a', 0.34, 0.24, 0.16, 0.36, 1.35, 1.55), bit('#ffd23a', 0.14, 0.14, 0.14, 0, 1.35, 1.65)); // bow tie
      return g;
    },
    () => { // Rub-a-Dub Thud: a roll-top bath
      const g = frame('#1f9a94'), tubR = [[0.9, 0.7], [1.35, 0.95], [1.62, 1.7], [1.7, 2.35], [1.92, 2.45], [1.88, 2.62], [1.66, 2.6], [1.52, 2.25]];
      g.push(lathe(tubR, 14, (i, a) => (i < 3 ? (Math.floor((a / TAU) * 14 + i) % 2 ? '#ff7a5a' : '#ff9474') : '#fffaf0')).scale(1, 1, 1.42));
      for (const [x, z] of [[-1.05, 1.5], [1.05, 1.5], [-1.05, -1.5], [1.05, -1.5]]) g.push(rod('#ffd24a', 0.26, 0.16, [x, 1.1, z], [x * 1.12, 0.62, z * 1.05], 5, false));
      g.push(...bent('#ffd24a', 0.12, [[0, 2.4, -2.55], [0, 3.4, -2.6], [0, 3.6, -2.2], [0, 3.35, -1.95]], 6)); for (const s of [-1, 1]) g.push(rod('#ffd24a', 0.09, 0.09, [s * 0.5, 2.5, -2.45], [s * 0.5, 2.95, -2.45], 5), gem(s < 0 ? '#ff4a5a' : '#4a9aff', 0.24, 0.12, 0.24, s * 0.5, 3.0, -2.45));
      g.push(...bent('#ffd24a', 0.08, [[-1.7, 2.5, -1.2], [-1.7, 5.2, -1.2], [-1.0, 5.6, -0.7], [-0.4, 5.4, -0.3]], 5), rod('#ffd24a', 0.45, 0.12, [-0.4, 5.15, -0.3], [-0.4, 5.4, -0.3], 8, false)); // the shower
      return g;
    },
  ];
  const trucks = TRUCKS.map((o, i) => {
    const T = { ...o, i, root: node(), s: 0, v: 0, y: TYRE, vy: 0, th: 0, om: 0, roll: 0, rollV: 0, air: false, airT: 0, dur: 1, th0: 0, extra: 0, spin: 0, wheel: 0, steer: 0, wild: 0, react: 0, rev: 0, stop: -1, wait: 0, laps: 0, yaw: 0, tilt: 0, x: 0, z: 0, hue: C(o.glow), on: [], dr: [0, 0, 0, 0], gF: 0, gR: 0, pF: TYRE, pR: TYRE, mud: 0, cooldown: 0, over: 0 };
    T.root.rotation.order = 'YXZ'; T.body = node(T.root); T.mesh = link(lean(BODY[i]()), T.body);
    T.axles = [-1, 1].map((f) => { const n = node(T.body, 0, 0, f * AXLE); put(B.axle, n); return n; });
    T.wheels = [0, 1, 2, 3].map((k) => { const s = k % 2 ? 1 : -1, f = k > 1 ? 1 : 0, piv = node(T.axles[f], s * 1.62, 0, 0), w = node(piv); put(B.tyre, w); put(B.hub, w, 0, 0, 0, o.hub); return { piv, w, f }; });
    T.coils = [0, 1, 2, 3].map((k) => ({ s: k % 2 ? 1 : -1, f: k > 1 ? 1 : 0, o: put(B.coil, T.body, 0, 0, 0, o.hub, [1, 1, 1]) }));
    for (const s of [-1, 1]) { const l = put(B.lamp, T.body, s * 0.95, 0.72, 2.25, '#fff2c0'); halos.push({ o: l, c: C('#fff0c0'), k: 0.7, dz: 0.2 }); put(B.lamp, T.body, s * 1.0, 0.72, -2.4, '#ff3a3a', [0.6, 0.6, 1]).rotation.y = Math.PI; }
    return T;
  });
  // what is alive on each of them
  const [tea, sofa, cact, wal, tub] = trucks;
  tea.driver = man(tea.body, 0, 2.05, 0, { skin: 3, shirt: '#e2452f', sits: true, scale: 1.25 }); tea.lid = node(tea.driver.head, 0, 0.2, 0);
  own([lathe([[0.001, 0], [0.62, 0], [0.55, 0.16], [0.2, 0.34], [0.001, 0.36]], 10, (i) => (i === 1 ? '#ffd86a' : '#17a398')), ball('#ff9a2e', 0.13, 0.13, 0.13, 0, 0.44, 0)], tea.lid);
  B.ringlet = batch([0, 1, 2, 3].map((k) => gem(k % 2 ? '#ffcf3a' : '#ffe27a', 0.17 - k * 0.02, 0.15, 0.17 - k * 0.02, (k % 2 ? 0.05 : -0.05), -0.1 - k * 0.2, 0)));
  tea.curls = [-0.36, -0.3, 0.3, 0.36].map((x, k) => put(B.ringlet, tea.driver.head, x, 0.14, k % 3 ? -0.16 : 0.06));
  sofa.driver = man(sofa.body, 0, 1.3, 0.2, { skin: 0, shirt: '#ff8aa8', sits: true, scale: 1.45, hat: ['helmet', '#ffd23a'] });
  own([bit('#f4f0f8', 0.2, 0.2, 0.2, 0, -0.02, -0.4), ...[-1, 1].map((s) => prep(new THREE.TorusGeometry(0.1, 0.025, 3, 8), C('#e2452f')).translate(s * 0.12, 0.06, 0.3)), bit('#f4f0f8', 0.12, 0.12, 0.1, -0.27, 0.05, 0.05), bit('#f4f0f8', 0.12, 0.12, 0.1, 0.27, 0.05, 0.05)], sofa.driver.head);
  own([slab('#1f9a94', 1.0, 0.55, 0.9, 0, 0, 0.35), rod('#3a3050', 0.05, 0.05, [0, 0.2, 1.3], [0, 0.75, 0.85], 4), prep(new THREE.TorusGeometry(0.3, 0.05, 4, 10), C('#3a3050')).rotateX(-0.7).translate(0, 0.8, 0.8)], sofa.driver.root, 0, 0.62, 0); // her skirt and the wheel
  sofa.cat = node(sofa.body, -0.8, 3.95, -1.2); own([ball('#ff9a3a', 0.62, 0.3, 0.34, 0, 0.2, 0), ball('#ff9a3a', 0.26, 0.24, 0.24, 0.55, 0.42, 0.08), cone4('#ff9a3a', 0.45, 0.68, 0.05), cone4('#ff9a3a', 0.68, 0.68, 0.05), slab('#fff0d8', 0.16, 0.32, 0.64, -0.05, 0.22, 0), gem('#ff7a9a', 0.05, 0.04, 0.04, 0.6, 0.4, 0.33)], sofa.cat);
  function cone4(c, x, y, z) { return prep(new THREE.ConeGeometry(0.09, 0.18, 4), C(c)).translate(x, y, z); }
  sofa.tail = put(B.limb, sofa.cat, -0.55, 0.2, 0, '#ff9a3a', [0.8, 0.75, 0.8]);
  cact.face = node(cact.body, 0, 3.7, 0.98); own([slab('#ff2f7a', 0.62, 0.42, 0.12, -0.4, 0.1, 0.1), slab('#ff2f7a', 0.62, 0.42, 0.12, 0.4, 0.1, 0.1), slab('#ff2f7a', 0.3, 0.1, 0.12, 0, 0.2, 0.1), slab('#2a1c3a', 0.46, 0.28, 0.14, -0.4, 0.1, 0.12), slab('#2a1c3a', 0.46, 0.28, 0.14, 0.4, 0.1, 0.12), gem('#7a3a20', 0.45, 0.16, 0.14, -0.28, -0.42, 0.12), gem('#7a3a20', 0.45, 0.16, 0.14, 0.28, -0.42, 0.12)], cact.face);
  const armG = (h) => lean([rod('#4ab850', 0.42, 0.42, [0, 0, 0], [1.1, 0.1, 0], 7), ball('#5cc85a', 0.44, 0.44, 0.44, 1.1, 0.12, 0), rod('#5cc85a', 0.42, 0.36, [1.1, 0.1, 0], [1.2, h, 0], 7), ball('#5cc85a', 0.36, 0.3, 0.36, 1.2, h, 0), ...flower('#ff5aa0', 1.2, h + 0.3, 0.1, 0.36), ...[0.5, 0.9, 1.3].map((y, k) => rod('#fff6c8', 0.05, 0.004, [1.5, y, 0.1 * k], [1.85, y + 0.1, 0.1 * k], 3))]);
  cact.arms = [own(armG(1.7), cact.body, 0.9, 3.2, 0), own(armG(1.2).rotateY(Math.PI), cact.body, -0.9, 2.8, 0)];
  cact.hat = node(cact.body, 0, 5.05, 0); own([...Array.from({ length: 7 }, (_, k) => gem(k % 2 ? '#ff5aa0' : '#ffa0cc', 0.5, 0.18, 0.3, 0.52, 0.12, 0).rotateY((k / 7) * TAU)), ball('#ffd23a', 0.36, 0.3, 0.36, 0, 0.16, 0)], cact.hat);
  wal.hat = node(wal.body, 0, 3.72, 1.55); own([lathe([[0.95, 0.02], [0.98, 0.12], [0.62, 0.1], [0.62, 0.55], [0.45, 0.82], [0.001, 0.92]], 10, (i) => (i === 2 ? '#e2452f' : i < 2 ? '#3a2c4a' : '#4a3a5e'))], wal.hat);
  B.flip = batch(loft([[0, 0, 0.3, 0.14], [0.7, 0, 0.48, 0.12], [1.35, 0, 0.36, 0.06], [1.6, 0, 0.1, 0.03]], 6, '#4a6a8a')); wal.flips = [-1, 1].map((s) => { const f = put(B.flip, wal.body, s * 1.55, 1.9, 0.9); return { f, s }; });
  tub.driver = man(tub.body, 0, 1.35, -0.75, { skin: 1, shirt: '#8a5636', sits: true, scale: 1.4 }); own([ball('#ff8ac0', 0.38, 0.32, 0.38, 0, 0.16, -0.04), ...[0, 1, 2, 3, 4].map((k) => bit('#ffffff', 0.05, 0.05, 0.05, Math.cos(k * 1.3) * 0.3, 0.28, Math.sin(k * 1.3) * 0.3))], tub.driver.head);
  tub.brush = node(tub.driver.body); own([rod('#ffd9a0', 0.05, 0.05, [0, 0, 0], [0, 0.85, 0], 4), slab('#ffd9a0', 0.24, 0.42, 0.1, 0, 0.98, 0), slab('#5ac8ff', 0.22, 0.4, 0.14, 0, 0.98, -0.1)], tub.brush);
  tub.water = own(lathe([[1.52, 0], [1.1, 0.06], [0.001, 0.02]], 12, (i, a) => (Math.floor((a / TAU) * 6) % 2 ? '#8ae4ff' : '#c8f4ff'), 0.04).scale(1, 1, 1.42), tub.body, 0, 2.38, 0);
  tub.foam = [[-0.8, 1.3], [0.3, 1.5], [0.9, 0.6], [-1.0, 0.1], [0.7, -0.6], [-0.6, -1.5], [0.6, -1.7]].map(([x, z], k) => { const o = put(B.bit, tub.body, x, 2.5, z, k % 2 ? '#ffffff' : '#ffe0f4'); o.userData.r = 0.34 + 0.1 * (k % 3); o.scale.setScalar(o.userData.r); return o; });
  tub.duck = node(tub.body, 0, 2.62, 2.35); own([ball('#ffd23a', 0.42, 0.32, 0.5, 0, 0.3, 0), ball('#ffd23a', 0.3, 0.3, 0.3, 0, 0.78, 0.2), gem('#ff7a2e', 0.18, 0.07, 0.24, 0, 0.74, 0.5), gem('#1c1626', 0.05, 0.06, 0.05, -0.14, 0.86, 0.45), gem('#1c1626', 0.05, 0.06, 0.05, 0.14, 0.86, 0.45), gem('#ffb52e', 0.14, 0.2, 0.3, -0.4, 0.34, -0.1), gem('#ffb52e', 0.14, 0.2, 0.3, 0.4, 0.34, -0.1)], tub.duck);

  // ---------------------------------------------------------- the blow-up cars, and the man with the pump
  const carGeo = lean([loft([[-2.25, 0.72, 0.85, 0.4], [-2.0, 0.76, 1.08, 0.52], [2.0, 0.72, 1.08, 0.5], [2.25, 0.68, 0.85, 0.36]], 7, '#ffffff', 0.02), loft([[-1.35, 1.12, 0.8, 0.25], [-0.8, 1.2, 0.92, 0.48], [0.7, 1.2, 0.92, 0.48], [1.35, 1.1, 0.8, 0.25]], 7, (i, u) => (u > 0.7 ? '#ffffff' : '#5a6a88'), 0.02), ...[-1, 1].flatMap((s) => [[-1.35], [1.35]].map(([z]) => gem('#3a3444', 0.22, 0.5, 0.5, s * 1.0, 0.42, z))), ...[-1, 1].map((s) => bit('#fff2c0', 0.18, 0.16, 0.1, s * 0.6, 0.8, 2.25)), rod('#ffd23a', 0.08, 0.13, [0, 0.55, -2.25], [0, 0.55, -2.5], 5)]);
  B.car = batch(carGeo); for (const c of cars) { c.n = node(rig, c.x, 0, K.z); c.n.rotation.y = c.i % 2 ? Math.PI : 0; c.o = put(B.car, c.n, 0, 0, 0, ['#ff5a5a', '#3ab8e8', '#ffc93a', '#8ad04a'][c.i], [1, 1, 1]); }
  const pumpMan = man(rig, K.x, 0, 13.4, { skin: 2, shirt: '#ff8a3a', legs: '#2f6ad0', hat: ['cap', '#2f6ad0'], ry: Math.PI, scale: 1.25 }), pump = node(rig, K.x, 0, 12.7); own([slab('#e2452f', 0.7, 0.12, 0.9, 0, 0.06, 0), rod('#ffd23a', 0.2, 0.2, [0, 0.1, -0.15], [0, 0.5, -0.15], 6, false)], pump); const treadle = put(B.slab, pump, 0, 0.5, 0.1, '#3a3050', [0.5, 0.08, 0.8]);
  const hose = [0, 1, 2, 3].map(() => put(B.stick, rig, 0, 0, 0, '#ffd23a', [0.07, 1, 0.07]));

  // ---------------------------------------------------------- jellies, judges, tubes that dance, molehills
  B.jelly = batch(lathe([[1.45, 0], [1.42, 0.5], [1.25, 0.6], [1.2, 1.1], [0.95, 1.2], [0.85, 1.6], [0.001, 1.75]], 10, (i) => (i % 2 ? '#ffffff' : '#e0e0e8')));
  const jellies = JX.map((x, i) => ({ i, x, w: 0, v: 0, o: put(B.jelly, rig, x, 0.3, J.z, ['#ff4a6a', '#6ae04a', '#ffa02e'][i], [1, 1, 1]), c: put(B.bit, rig, x, 2.1, J.z, '#e2203a', [0.22, 0.22, 0.22]) }));
  const judges = [-2.7, 0, 2.7].map((dx, i) => { const n = node(rig, JT.x + cs(JT.ry) * dx - sn(JT.ry) * 1.25, 0.75, JT.z - sn(JT.ry) * dx - cs(JT.ry) * 1.25); n.rotation.y = JT.ry; n.scale.setScalar(1.55); const h = node(n, 0, 1.1, 0); return { i, n, h, up: 0, nod: 0 }; });
  own([loft([[-0.35, 0.5, 0.3, 0.45], [0.3, 0.55, 0.36, 0.5]], 7, '#f4ecdc'), slab('#e2452f', 0.36, 0.1, 0.1, 0, 0.98, 0.3)], judges[0].n); // a goat with opinions
  own([loft([[-0.25, 0.1, 0.24, 0.28], [0.1, 0.12, 0.27, 0.3], [0.55, -0.05, 0.17, 0.17]], 7, (i) => (i ? '#fffaf0' : '#f4ecdc')), rod('#a8946a', 0.09, 0.02, [-0.12, 0.35, -0.05], [-0.35, 0.8, -0.35], 5), rod('#a8946a', 0.09, 0.02, [0.12, 0.35, -0.05], [0.35, 0.8, -0.35], 5), rod('#ffffff', 0.12, 0.01, [0, -0.2, 0.4], [0, -0.6, 0.42], 4), gem('#1c1626', 0.05, 0.07, 0.05, -0.2, 0.22, 0.25), gem('#1c1626', 0.05, 0.07, 0.05, 0.2, 0.22, 0.25), gem('#f4ecdc', 0.26, 0.09, 0.1, -0.42, 0.15, -0.1), gem('#f4ecdc', 0.26, 0.09, 0.1, 0.42, 0.15, -0.1)], judges[0].h);
  own([ball('#5ac85a', 0.52, 0.5, 0.45, 0, 0.5, 0), ball('#d8f0a0', 0.36, 0.38, 0.2, 0, 0.45, 0.3), slab('#ffd23a', 0.3, 0.1, 0.1, 0, 0.92, 0.4)], judges[1].n); // a frog in a hurry
  own([ball('#6ad86a', 0.52, 0.32, 0.42), ball('#ffffff', 0.17, 0.19, 0.17, -0.27, 0.32, 0.1), ball('#ffffff', 0.17, 0.19, 0.17, 0.27, 0.32, 0.1), gem('#1c1626', 0.08, 0.1, 0.06, -0.27, 0.33, 0.26), gem('#1c1626', 0.08, 0.1, 0.06, 0.27, 0.33, 0.26), slab('#b8384a', 0.56, 0.05, 0.06, 0, -0.06, 0.4)], judges[1].h);
  B.henB = batch([ball('#ffffff', 0.42, 0.45, 0.52, 0, 0.45, 0), gem('#ffffff', 0.16, 0.4, 0.3, 0, 0.75, -0.5), gem('#e8e0e8', 0.12, 0.26, 0.36, -0.42, 0.5, -0.05), gem('#e8e0e8', 0.12, 0.26, 0.36, 0.42, 0.5, -0.05)]); B.henH = batch([ball('#ffffff', 0.27, 0.3, 0.27), gem('#ffa02e', 0.1, 0.08, 0.2, 0, -0.02, 0.32), gem('#e2203a', 0.07, 0.2, 0.22, 0, 0.32, 0.02), gem('#e2203a', 0.06, 0.12, 0.06, 0, -0.2, 0.26), gem('#1c1626', 0.04, 0.055, 0.04, -0.15, 0.08, 0.2), gem('#1c1626', 0.04, 0.055, 0.04, 0.15, 0.08, 0.2)]);
  put(B.henB, judges[2].n, 0, 0, 0, '#ffb07a'); put(B.henH, judges[2].h, 0, 0, 0, '#ffb07a');
  B.tube = batch(rod('#ffffff', 0.5, 0.46, [0, 0, 0], [0, 1, 0], 7)); const tubes = [[-14, -11.5, '#ff5a8a'], [15.5, -11.5, '#ffb52e'], [23, -17, '#3ad0c0']].map(([x, z, c], i) => { const base = node(rig, x, 0, z), seg = []; still.push(slab('#3a3050', 1.5, 0.7, 1.5, x, 0.35, z)); let p = node(base, 0, 0.6, 0); for (let k = 0; k < 6; k++) { put(B.tube, p, 0, 0, 0, c, [1 - k * 0.05, 1.05, 1 - k * 0.05]); seg.push(p); p = node(p, 0, 1.02, 0); } const h = seg[5]; put(B.bit, h, -0.17, 0.62, 0.36, '#ffffff', [0.16, 0.2, 0.1]); put(B.bit, h, 0.17, 0.62, 0.36, '#ffffff', [0.16, 0.2, 0.1]); put(B.bit, h, -0.15, 0.62, 0.45, '#1c1626', [0.07, 0.1, 0.05]); put(B.bit, h, 0.15, 0.62, 0.45, '#1c1626', [0.07, 0.1, 0.05]); put(B.slab, h, 0, 0.28, 0.4, '#7a1c30', [0.4, 0.12, 0.06]); for (let k = 0; k < 5; k++) put(B.stick, h, (k - 2) * 0.16, 1.02, 0, '#ffffff', [0.04, 0.45, 0.04]).rotation.z = (2 - k) * 0.3; const arms = [-1, 1].map((s) => put(B.tube, seg[3], s * 0.4, 0.6, 0, c, [0.4, 2.0, 0.4])); return { i, x, z, base, seg, arms, air: 1 }; });
  const HILLS = [[-8.6, 0.4], [4.7, 0.2], [12.6, 5.6]]; for (const [x, z] of HILLS) dirt.push(prep(new THREE.ConeGeometry(1.15, 0.7, 8, 2, true), DARK).translate(x, 0.33, z), rod('#3a2418', 0.4, 0.4, [x, 0.5, z], [x, 0.52, z], 7, false));
  const mole = node(rig, HILLS[0][0], -2, HILLS[0][1]); own([lathe([[0.42, -0.9], [0.5, 0], [0.42, 0.55], [0.001, 0.85]], 9, '#6a5468'), gem('#ff8a9a', 0.13, 0.11, 0.16, 0, 0.38, 0.52), gem('#b8a0a8', 0.3, 0.2, 0.2, 0, 0.3, 0.36), ...[-1, 1].flatMap((s) => [prep(new THREE.TorusGeometry(0.15, 0.05, 4, 8), C('#ffd23a')).translate(s * 0.18, 0.58, 0.38), ball('#a8f0ff', 0.12, 0.12, 0.05, s * 0.18, 0.58, 0.39), gem('#ffc0c8', 0.24, 0.15, 0.2, s * 0.52, -0.05, 0.3)]), slab('#ff5a3a', 0.9, 0.12, 0.9, 0, 0.74, 0)], mole); mole.scale.setScalar(1.35);
  const moleDo = { at: 0, up: 0, t: 0, next: 4 };

  for (const j of judges) j.stick = put(B.stick, rig, 0, 0, 0, '#fff0d8', [0.05, 1, 0.05]);

  // ---------------------------------------------------------- Splodge the mascot (a splat of mud with ambitions), and the hen in the hay
  const mascot = node(rig, 11.4, 0, 1.2), mBody = node(mascot, 0, 0.9, 0), M0 = { x: 11.4, z: 1.2 }; mascot.scale.setScalar(1.45);
  own([ball('#9a5a34', 0.95, 0.85, 0.75, 0, 0.75, 0), bit('#8a4e2c', 0.4, 0.3, 0.4, -0.75, 1.3, 0), bit('#8a4e2c', 0.32, 0.4, 0.32, 0.6, 1.55, -0.05), bit('#8a4e2c', 0.3, 0.26, 0.3, 0.88, 0.45, 0.05), bit('#8a4e2c', 0.26, 0.22, 0.3, -0.9, 0.55, 0.05), ball('#ffffff', 0.3, 0.34, 0.2, -0.3, 1.05, 0.62), ball('#ffffff', 0.22, 0.25, 0.18, 0.32, 1.0, 0.64), gem('#1c1626', 0.13, 0.16, 0.08, -0.26, 1.03, 0.8), gem('#1c1626', 0.1, 0.13, 0.08, 0.3, 0.98, 0.8), slab('#5a1c2c', 0.6, 0.2, 0.1, 0, 0.55, 0.73), slab('#ffffff', 0.18, 0.1, 0.08, 0.1, 0.61, 0.78),
    lathe([[0.45, 0], [0.42, 0.25], [0.001, 0.36]], 8, '#3ad0c0').translate(-0.05, 1.62, 0), slab('#3ad0c0', 0.5, 0.06, 0.4, -0.05, 1.66, 0.5)], mBody);
  const mArm = [-1, 1].map((s) => put(B.limb, mBody, 0, 0, 0, '#9a5a34', [1.3, 1, 1.3])), mGlove = [-1, 1].map(() => put(B.ball, mBody, 0, 0, 0, '#ffffff', [0.24, 0.24, 0.24])), mLeg = [-1, 1].map(() => put(B.limb, mascot, 0, 0, 0, '#8a4e2c', [1.5, 1, 1.5])), mBoot = [-1, 1].map(() => put(B.boot, mascot, 0, 0, 0, '#ffd23a', [1.9, 1.6, 1.6]));
  const hay = [[-1.05, 0], [1.05, 0], [0, 0.95]].map(([dx, y], i) => { const n = node(rig, -10.8 + dx, y, -14.4); n.rotation.y = 0.12; own(baleGeo(0, 0, 0, 0), n); return { i, n, y }; }), hen = node(rig, -10.8, -3, -14.4); put(B.henB, hen); { const h = put(B.henH, hen, 0, 1.05, 0.38); hen.head = h; } hen.visible = true; hide(hen);
  const spare = { n: node(rig), on: false, t: 0, y: 0, vy: 0, x: 0, z: 0 }; put(B.tyre, spare.n); put(B.hub, spare.n, 0, 0, 0, '#ff5a8a'); hide(spare.n);

  // ---------------------------------------------------------- the clown car and everyone in it
  const CLOWN = { x: -4.4, z: 3.0 }, bug = node(rig, CLOWN.x, 0, CLOWN.z), bugBody = node(bug, 0, 0.42, 0);
  own([loft([[-1.15, 0.35, 0.45, 0.25], [-0.8, 0.45, 0.68, 0.42], [0.6, 0.42, 0.68, 0.38], [1.1, 0.3, 0.45, 0.24]], 8, (i, u) => (i === 1 ? '#ffd23a' : '#ff5aa0')), loft([[-0.75, 0.95, 0.45, 0.2], [-0.45, 1.05, 0.55, 0.4], [0.25, 1.05, 0.55, 0.4], [0.55, 0.95, 0.42, 0.2]], 8, (i, u) => (u > 0.6 ? '#3ad0c0' : '#a8e8ff')), ...[-1, 1].map((s) => bit('#fff2c0', 0.17, 0.17, 0.1, s * 0.36, 0.45, 1.1)), bit('#ff3a3a', 0.2, 0.2, 0.2, 0, 0.4, 1.2), rod('#ffd23a', 0.05, 0.2, [0.75, 0.7, -0.2], [0.75, 0.85, 0.5], 6), rod('#fff0d8', 0.04, 0.04, [0, 1.4, -0.1], [0, 2.1, -0.2], 3), gem('#ffd23a', 0.16, 0.16, 0.16, 0, 2.2, -0.2)], bugBody);
  bug.scale.setScalar(1.3); const bugWheels = [[-0.62, -0.7], [0.62, -0.7], [-0.62, 0.7], [0.62, 0.7]].map(([x, z], k) => { const p = node(bug, x, 0.36, z), w = put(B.small, p, 0, 0, 0, '#ffffff', [0.26, 0.3, 0.3]); put(B.disc, w, 0, 0, 0, ['#ffd23a', '#3ad0c0', '#3ad0c0', '#ffd23a'][k], [0.27, 0.3, 0.3]); return { p, w }; });
  P0 = Object.fromEntries(['torso', 'head', 'limb', 'hand', 'boot', 'curls', 'nose'].map((k) => [k, twin(B[k], clownMat)])); // the clowns get a mesh of their own, only there when they are
  const clowns = [0, 1, 2, 3, 4, 5].map((i) => { const m = man(rig, CLOWN.x, 0, CLOWN.z, { skin: 3, shirt: ['#ff5a5a', '#3ab8e8', '#ffc93a', '#8ad04a', '#c86af0', '#ff8a3a'][i], legs: ['#ffd23a', '#ff5aa0', '#3ad0c0', '#ff8a3a', '#fff0d8', '#5a6af0'][i], boots: ['#3ad0c0', '#ff3a3a'][i % 2], gloves: '#ffffff', hat: ['curls', ['#3ad0c0', '#ff5a2a', '#c86af0', '#ff5aa0', '#5aff8a', '#4a8aff'][i]], nose: '#ff2a3a', scale: 1.35 }); m.i = i; hide(m.root); return m; }); P0 = B;

  // ---------------------------------------------------------- crews and hangers-on
  const chatter = [-1.6, 2.2].map((dx, i) => man(rig, BX + cs(BRY) * dx - sn(BRY) * 0.2, BOX.y + 0.25, BZ - sn(BRY) * dx - cs(BRY) * 0.2, { skin: [1, 3][i], shirt: ['#ffd23a', '#3ad0c0'][i], legs: '#3a3050', ry: BRY, scale: 2.35, hat: i ? ['curls', '#ff7a3a'] : ['cap', '#ff5a8a'] }));
  const pit = [0, 1, 2].map((i) => { const m = man(rig, 34.0, 0, PIT.z + (i - 1) * 2.4, { skin: [4, 0, 2][i], shirt: '#1f9a94', legs: '#1f9a94', hat: ['cap', '#ff5a8a'], ry: -HALF, scale: 1.2 }); m.hx = 34.0; m.hz = m.z; m.go = 0; return m; });
  const lolly = node(pit[1].body); own([rod('#fff0d8', 0.04, 0.04, [0, -0.6, 0], [0, 1.0, 0], 4), rod('#ff5a8a', 0.42, 0.42, [0, 1.35, -0.04], [0, 1.35, 0.04], 10, false), rod('#ffffff', 0.24, 0.24, [0, 1.35, -0.06], [0, 1.35, 0.06], 8, false)], lolly); const gun = node(pit[0].body); own([slab('#ffd23a', 0.16, 0.2, 0.55), slab('#3a3050', 0.1, 0.28, 0.12, 0, -0.18, -0.12)], gun); const mug = node(pit[2].body); own([rod('#ffffff', 0.14, 0.16, [0, 0, 0], [0, 0.3, 0], 7), rod('#8a4e2c', 0.13, 0.13, [0, 0.24, 0], [0, 0.25, 0], 7, false)], mug);
  const starter = man(rig, -18.6, 0, -9.4, { skin: 1, shirt: '#ff5a8a', legs: '#ffffff', hat: ['cap', '#ffd23a'], ry: -0.5, scale: 1.3 }), flags = [0, 1].map((i) => { const n = node(starter.body); own([rod('#fff0d8', 0.035, 0.035, [0, 0, 0], [0, 1.3, 0], 4), ...[0, 1, 2, 3].flatMap((a) => [0, 1, 2].map((b) => slab((a + b) % 2 ? '#ffffff' : i ? '#ff5a8a' : '#2f6ad0', 0.26, 0.24, 0.04, 0.16 + a * 0.26, 0.66 + b * 0.24, 0)))], n); return n; });
  const vx = DOG.x - sn(DOG.ry) * 1.7, vz = DOG.z - cs(DOG.ry) * 1.7, vendor = man(rig, vx, 0, vz, { skin: 2, shirt: '#ffffff', legs: '#3a4a78', hat: ['cap', '#ffffff'], ry: DOG.ry, scale: 1.3 }), tongs = put(B.stick, vendor.body, 0, 0, 0, '#c8c8d8', [0.04, 0.5, 0.04]);
  const bigDog = node(rig, DOG.x, 4.75, DOG.z); bigDog.rotation.y = DOG.ry; own([rod('#e0a04a', 0.62, 0.62, [-2.1, -0.08, 0], [2.1, -0.08, 0], 8, false), ball('#e0a04a', 0.45, 0.6, 0.62, -2.1, -0.08, 0), ball('#e0a04a', 0.45, 0.6, 0.62, 2.1, -0.08, 0), rod('#c2442a', 0.4, 0.4, [-2.6, 0.36, 0], [2.6, 0.36, 0], 8, false), bit('#c2442a', 0.3, 0.4, 0.4, -2.65, 0.36, 0), bit('#c2442a', 0.3, 0.4, 0.4, 2.65, 0.36, 0), ...bent('#ffd23a', 0.09, [[-2.3, 0.72, 0], [-1.7, 0.72, 0.25], [-1.1, 0.72, -0.25], [-0.5, 0.72, 0.25], [0.1, 0.72, -0.25], [0.7, 0.72, 0.25], [1.3, 0.72, -0.25], [1.9, 0.72, 0.25], [2.4, 0.72, 0]], 4)], bigDog);
  // Baron, a long low dog, who is only here for one thing
  const hound = node(rig), hHead = node(hound, 0, 0.72, 1.05), hLegs = []; hound.scale.setScalar(1.35);
  own([loft([[-0.95, 0.5, 0.16, 0.17], [-0.7, 0.52, 0.25, 0.25], [0.7, 0.55, 0.27, 0.27], [1.05, 0.62, 0.18, 0.2]], 7, (i, u) => (u < -0.4 ? '#c87a3a' : '#8a4a24')), slab('#3ab8e8', 0.6, 0.6, 0.55, 0, 0.55, 0)], hound); own([loft([[-0.2, 0.08, 0.15, 0.17], [0.15, 0.08, 0.17, 0.18], [0.6, 0, 0.08, 0.08]], 6, '#8a4a24'), gem('#1c1626', 0.07, 0.06, 0.06, 0, 0.03, 0.63), gem('#6a3416', 0.07, 0.24, 0.13, -0.2, 0.0, -0.02), gem('#6a3416', 0.07, 0.24, 0.13, 0.2, 0.0, -0.02), gem('#1c1626', 0.03, 0.045, 0.03, -0.11, 0.17, 0.24), gem('#1c1626', 0.03, 0.045, 0.03, 0.11, 0.17, 0.24)], hHead);
  for (const z of [-0.65, 0.75]) for (const s of [-1, 1]) hLegs.push(put(B.slab, hound, s * 0.16, 0.2, z, '#8a4a24', [0.13, 0.4, 0.14])); const hTail = put(B.limb, hound, 0, 0.55, -0.95, '#8a4a24', [0.5, 0.5, 0.5]);
  const links2 = [0, 1, 2, 3, 4].map((k) => { const o = put(B.bit, rig, 0, 0, 0, '#d8542e', [0.13, 0.13, 0.26]); hide(o); return { o, k, x: 0, y: 0, z: 0 }; });

  // ---------------------------------------------------------- the breakdown lorry: Hook & Wink
  const TOW = { x: 18.2, z: 2.4, ry: -0.55 }, tow = node(rig, TOW.x, 0, TOW.z), towB = node(tow, 0, 0, -1.7), towIn = node(towB, 0, 0, 1.7); tow.rotation.y = TOW.ry; tow.scale.setScalar(1.12);
  own([slab('#3a3050', 1.7, 0.3, 5.2, 0, 0.8, 0), loft([[0.5, 1.75, 1.05, 0.9], [0.8, 1.95, 1.15, 1.1], [1.7, 1.85, 1.1, 1.0], [1.95, 1.35, 1.05, 0.55], [2.7, 1.3, 0.95, 0.5]], 8, (i, u) => (i === 2 && u > 0.1 ? '#a8e8ff' : u < -0.6 ? '#fff0d8' : '#8ad04a')), slab('#fff0d8', 2.2, 0.5, 2.7, 0, 1.15, -1.0), slab('#ff8a3a', 2.24, 0.14, 2.74, 0, 1.15, -1.0), ...[-1, 1].flatMap((s) => [bit('#fff2c0', 0.2, 0.2, 0.12, s * 0.58, 1.3, 2.72), rod('#ffd23a', 0.13, 0.13, [s * 0.7, 1.3, -0.3], [0, 3.3, -1.9], 5)]), slab('#ffffff', 1.6, 0.24, 0.16, 0, 0.88, 2.76)], towIn);
  sign2(12, 2.0, 0.42, 1); function sign2(row, w, h) { for (const s of [-1, 1]) { const p = V(s * 1.13, 1.18, -1.0).multiplyScalar(1.12); const a = TOW.ry; sign(row, w * 1.15, h * 1.2, TOW.x + p.x * cs(a) + p.z * sn(a), p.y, TOW.z - p.x * sn(a) + p.z * cs(a), a + s * HALF); } }
  for (const [x, z, p] of [[-0.95, 1.6, towIn], [0.95, 1.6, towIn], [-0.95, -1.7, tow], [0.95, -1.7, tow]]) { const w = put(B.small, p, x, 0.62, z, '#ffffff', [0.42, 0.52, 0.52]); put(B.disc, w, 0, 0, 0, '#ff8a3a', [0.44, 0.52, 0.52]); }
  const beacon = put(B.gem, towIn, 0, 3.1, 1.2, '#ff9a1a', [1.3, 1.3, 1.3]); halos.push({ o: beacon, c: C('#ff8a1a'), k: 0, beacon: true });
  const boom = node(towIn, 0, 3.3, -1.9), cable = put(B.stick, towIn, 0, 0, 0, '#3a3050', [0.04, 1, 0.04]), hook = node(towIn, 0, 1.7, -3.1); own([rod('#ffd23a', 0.15, 0.12, [0, 0, 0], [0, 0.35, -1.3], 5, false)], boom); own([...bent('#c8c8d8', 0.08, [[0, 0.35, 0], [0, 0.05, 0], [0, -0.18, 0.12], [0, -0.1, 0.34], [0, 0.08, 0.36]], 5)], hook); const towMan = man(rig, TOW.x - 2.5, 0, TOW.z + 1.6, { skin: 4, shirt: '#8ad04a', legs: '#3a3050', hat: ['cap', '#ff8a3a'], ry: -0.5, scale: 1.25 });

  // ---------------------------------------------------------- the sparkle ring, and lamps on the towers
  const sparks = Array.from({ length: 26 }, (_, i) => ({ i, o: put(B.gem, rig, RING.x, RING.y, J.z, ['#fff2a0', '#ff8ad0', '#8af0ff', '#ffffff'][i % 4]) })), ring = { hot: 0, spin: 0 };
  for (const T of towers) { T.lamps = []; const n = node(rig, T.x, T.y, T.z); n.rotation.y = T.ry; for (let a = 0; a < 5; a++) for (let b = 0; b < 3; b++) T.lamps.push(put(B.panel, n, (a - 2) * 1.58, (b - 1) * 1.35, 0.05, '#ffffff')); T.n = n; T.halo = [-1, 1].map((s) => { const h = node(n, s * 2.2, 0, 0.6); const H = { o: h, c: C('#dfe8ff'), k: 1.5, big: true }; halos.push(H); return H; }); }

  // ---------------------------------------------------------- the crowd: one mesh per block, whose people bob about on the CPU
  const crowd = [], CV = 18, FANS = ['#ff5a5a', '#ffc93a', '#3ab8e8', '#8ad04a', '#ff8ac0', '#fff0d8', '#c08af0', '#ff8a3a'];
  for (let b = 0; b < BLOCKS; b++) {
    const seat = [], step = TAU / BLOCKS, pos = [], col = [], idx = [];
    for (let r = 0; r < ROWS - 1; r++) { const rr = R0 + (r + 0.62) * RUN, n = Math.floor(((step - 0.1) * rr) / 2.0); for (let i = 0; i < n; i++) { const phi = b * step + 0.05 + (step - 0.1) * ((i + 0.5 + (rand() - 0.5) * 0.3) / n), away = Math.abs(turn(BOX.phi, phi)); if (rand() < 0.06 || (away < 0.125 && r > 0)) continue; seat.push({ phi, r: rr, y: Y0 + r * RISE, ph: rand() * TAU, keen: rand(), lift: -1 }); } }
    const team = C(TRUCKS[b % 5].bg);
    for (const p of seat) {
      const [x, z] = rim(p.phi, p.r), ry = facing(x, z) + (rand() - 0.5) * 0.4, c = cs(ry), s = sn(ry), big = 0.9 + rand() * 0.3, at = pos.length / 3, shirt = rand() < 0.4 ? team.clone() : C(FANS[Math.floor(rand() * 8)]), skin = C(SKIN[Math.floor(rand() * 5)]), hat = rand() < 0.35 ? C(FANS[Math.floor(rand() * 8)]) : jit(['#3a2418', '#6a4020', '#e0b050', '#1c1626', '#b0561e'][Math.floor(rand() * 5)]);
      const v = (a, h, d, k) => { pos.push(x + (c * a + s * d) * big, h * big, z + (-s * a + c * d) * big); col.push(k.r, k.g, k.b); };
      v(-0.44, 0, 0.3, shirt); v(0.44, 0, 0.3, shirt); v(0, 0, -0.35, shirt); v(-0.38, 1.0, 0.18, shirt); v(0.38, 1.0, 0.18, shirt); v(0, 1.0, -0.2, shirt);
      v(-0.32, 1.32, 0, skin); v(0.32, 1.32, 0, skin); v(0, 1.72, 0, hat); v(0, 0.98, 0, skin); v(0, 1.36, 0.32, skin); v(0, 1.36, -0.32, hat);
      for (const q of [-1, 1]) { v(q * 0.36, 0.95, 0.12, shirt); v(q * 0.36, 0.72, 0.12, shirt); v(q * 0.6, 0.55, 0.3, skin); }
      for (const t of [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4, 2, 0, 3, 2, 3, 5, 6, 10, 8, 10, 7, 8, 7, 11, 8, 11, 6, 8, 6, 9, 10, 10, 9, 7, 7, 9, 11, 11, 9, 6, 12, 13, 14, 15, 16, 17]) idx.push(at + t);
    }
    const g = new THREE.BufferGeometry(), base = new Float32Array(pos); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
    const [mx, mz] = rim((b + 0.5) * step, 49); g.boundingSphere = new THREE.Sphere(V(mx, 9, mz), 24);
    const m = mk(g, crowdMat, false, false); crowd.push({ b, m, seat, base, phi: (b + 0.5) * step });
  }
  const fans = { wave: -1, cheer: 0, lit: 0 };
  function stepCrowd(b, t) { // sit, bob, stand up when the wave arrives, or go berserk
    const P = b.m.geometry.attributes.position.array; let dirty = false;
    for (let i = 0; i < b.seat.length; i++) {
      const p = b.seat[i], w = fans.wave < 0 ? 0 : Math.max(0, 1 - Math.abs(fans.wave - ((p.phi + 1.1) % TAU)) / 0.42), j = Math.max(0, Math.sin(t * (7 + p.keen * 3) + p.ph)), k = Math.max(w * (2 - w), fans.cheer * (0.35 + 0.65 * p.keen) * j, p.keen > 0.93 ? j * 0.75 : 0);
      if (Math.abs(k - p.lift) < 0.012) continue; p.lift = k; dirty = true;
      let o = i * CV * 3 + 1; const y = p.y + k * 0.55, B0 = b.base; for (let v = 0; v < 12; v++, o += 3) P[o] = B0[o] + y; for (let v = 0; v < 6; v++, o += 3) P[o] = B0[o] + y + (v % 3 === 2 ? k * 1.35 : 0);
    }
    if (dirty) b.m.geometry.attributes.position.needsUpdate = true;
  }

  // ---------------------------------------------------------- painted signs, score cards, the big screen, speech
  const texs = [], canvasTex = (w, h) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; texs.push(t); return { cv, g: cv.getContext('2d'), t }; };
  const fit = (g, text, x, y, w, px, font = '900 {}px "Arial Black", Arial, sans-serif') => { g.textAlign = 'center'; g.textBaseline = 'middle'; do { g.font = font.replace('{}', px); px -= 2; } while (g.measureText(text).width > w && px > 12); g.fillText(text, x, y); };
  const signTex = canvasTex(512, 1024); [['MUDDLEDOME', '#ff5a8a', '#ffffff'], ['GLOOP! FRESH MUD DAILY', '#7a4a2c', '#ffe0a0'], ['HONK FOR SOUP', '#ffd23a', '#7a2f9a'], ['BIG CHEESE WHEELS', '#fff0a0', '#c2442a'], ['BOUNCY INSURANCE', '#3ab8e8', '#ffffff'], ['MIND THE PUDDLE', '#1f9a94', '#fff0d8'], ['SPLODGE LOVES YOU', '#ff8a3a', '#3a1c10'], ['NOODLE OIL', '#2f6ad0', '#ffe27a'], ['BLAH BLAH BOX', '#ff8a3a', '#ffffff'], ['VERY FAIR JUDGES', '#e2452f', '#ffffff'], ['PIT STOP & TEA', '#e2452f', '#fff0d8'], ['LONG DOGS', '#e2452f', '#ffe27a'], ['HOOK & WINK', '#fff0d8', '#3a7a2a']].forEach(([s, bg, fg], i) => { const { g } = signTex; g.fillStyle = bg; g.fillRect(0, i * 64, 512, 64); g.fillStyle = fg; fit(g, s, 256, i * 64 + 35, 470, 46); });
  const signMat = new THREE.MeshBasicMaterial({ map: signTex.t });
  const cardTex = canvasTex(256, 128), CARDS = ['7', '8', '9', '10', '11', 'WOW', '?!', 'BAA']; CARDS.forEach((s, i) => { const { g } = cardTex, x = (i % 4) * 64, y = (i >> 2) * 64; g.fillStyle = ['#fffaf0', '#ffe9a0', '#ffd0e0', '#c8f4e8'][i % 4]; g.fillRect(x, y, 64, 64); g.fillStyle = '#3a1c50'; fit(g, s, x + 32, y + 35, 54, 44); });
  const cardMat = new THREE.MeshBasicMaterial({ map: cardTex.t, side: THREE.FrontSide }), cardGeo = mergeGeometries([0, 1, 2, 3, 4, 5].map(() => new THREE.PlaneGeometry(1, 1).toNonIndexed())), cardMesh = mk(cardGeo, cardMat, false); cardMesh.frustumCulled = false; const cardUV0 = new Float32Array(new THREE.PlaneGeometry(1, 1).toNonIndexed().attributes.uv.array);
  function setCard(i, k) { const uv = cardGeo.attributes.uv; for (let v = 0; v < 6; v++) uv.setXY(i * 6 + v, (k % 4 + 0.02 + cardUV0[v * 2] * 0.96) / 4, 1 - ((k >> 2) + 0.02 + (1 - cardUV0[v * 2 + 1]) * 0.96) / 2); for (let v = 0; v < 6; v++) uv.setXY(18 + i * 6 + v, 0.008, 0.995); uv.needsUpdate = true; }
  function poseCards() { const P = cardGeo.attributes.position, c = cs(JT.ry), s = sn(JT.ry); for (const j of judges) { const h = 1.7 * j.up, x0 = JT.x + c * (j.i - 1) * 2.7 + s * 0.35, z0 = JT.z - s * (j.i - 1) * 2.7 + c * 0.35, y0 = 1.9 + j.up * 2.3; for (let v = 0; v < 6; v++) { const a = (cardUV0[v * 2] - 0.5) * h, b = (cardUV0[v * 2 + 1] - 0.5) * h; P.setXYZ(j.i * 6 + v, x0 + c * a, y0 + b, z0 - s * a); P.setXYZ(18 + j.i * 6 + v, x0 - c * a, y0 + b, z0 + s * a); } aim(j.stick, x0 - s * 0.05, 1.7, z0 - c * 0.05, x0 - s * 0.05, Math.max(1.75, y0 - 0.2), z0 - c * 0.05); } P.needsUpdate = true; cardMesh.visible = judges.some((j) => j.up > 0.02); }
  const scr = canvasTex(512, 256), scrMat = new THREE.MeshBasicMaterial({ map: scr.t }), scrMesh = mk(new THREE.PlaneGeometry(SCR.w, SCR.h), scrMat, false); scrMesh.position.set(SX, SCR.y, SZ); scrMesh.rotation.y = SRY;
  const screen = { t: 0, hold: 0, n: 0 };
  function show(big, small, bg, fg = '#ffffff', hold = 4, top = '') { // three lines on a sunburst
    const { g, t } = scr; g.fillStyle = bg; g.fillRect(0, 0, 512, 256); g.fillStyle = 'rgba(255,255,255,.13)'; for (let i = 0; i < 14; i += 2) { const a = (i / 14) * TAU, b = ((i + 1) / 14) * TAU; g.beginPath(); g.moveTo(256, 130); g.lineTo(256 + Math.cos(a) * 400, 130 + Math.sin(a) * 400); g.lineTo(256 + Math.cos(b) * 400, 130 + Math.sin(b) * 400); g.fill(); }
    g.fillStyle = 'rgba(20,8,36,.35)'; g.fillRect(0, 200, 512, 56); g.fillStyle = fg; fit(g, big, 256, top ? 134 : 104, 480, 96); g.fillStyle = '#ffffff'; if (small) fit(g, small, 256, 229, 480, 34); if (top) fit(g, top, 256, 40, 480, 38); t.needsUpdate = true; screen.hold = hold;
  }
  const talkTex = canvasTex(512, 256), talk = new THREE.Sprite(new THREE.SpriteMaterial({ map: talkTex.t, fog: false, depthWrite: false, depthTest: false })); talk.visible = false; talk.renderOrder = 6; group.add(talk);
  const say1 = { t: 0, dur: 0, at: null, up: 0, size: 1 };
  function say(text, at, up = 2.4, secs = 2.2, size = 1) { // one speech bubble at a time
    const { g, t } = talkTex; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 512, 256); g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(256, 100, 248, 94, 0, 0, TAU); g.fill(); g.beginPath(); g.moveTo(212, 178); g.lineTo(248, 252); g.lineTo(290, 178); g.fill(); g.fillStyle = '#3a1c50'; fit(g, text, 256, 106, 410, 92); t.needsUpdate = true; Object.assign(say1, { t: 0, dur: secs, at, up, size }); talk.visible = true;
  }
  mk(mergeGeometries(signs), signMat, false);

  // ---------------------------------------------------------- lights: halos, pools on the ground, beams, camera flashes
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false };
  const soft = canvasTex(64, 64); { const { g } = soft, q = g.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(0.25, 'rgba(255,255,255,.42)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); }
  const points = (n, size) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)); const m = new THREE.Points(g, new THREE.PointsMaterial({ map: soft.t, size, vertexColors: true, ...add })); m.frustumCulled = false; m.renderOrder = 4; m.visible = false; group.add(m); return m; };
  const small = halos.filter((h) => !h.big), large = halos.filter((h) => h.big), haloA = points(small.length, 2.6), haloB = points(large.length, 13), FLASH = 26, flash = points(FLASH, 5), flashes = Array.from({ length: FLASH }, () => ({ k: 0 }));
  const poolMat = new THREE.MeshBasicMaterial({ map: soft.t, vertexColors: true, ...add }), POOLS = 9, poolGeo = (() => { const p = new THREE.PlaneGeometry(2, 2).toNonIndexed(), l = []; for (let i = 0; i < POOLS; i++) { const g = p.clone(); paint(g, () => C('#000000')); l.push(g); } return mergeGeometries(l); })(), pools = mk(poolGeo, poolMat, false); pools.frustumCulled = false; pools.renderOrder = 2;
  const poolUV = new Float32Array(new THREE.PlaneGeometry(2, 2).toNonIndexed().attributes.uv.array);
  function setPool(i, x, y, z, r, c, k) { const P = poolGeo.attributes.position.array, K1 = poolGeo.attributes.color.array; for (let v = 0; v < 6; v++) { const o = (i * 6 + v) * 3; P[o] = x + (poolUV[v * 2] - 0.5) * 2 * r; P[o + 1] = y; P[o + 2] = z - (poolUV[v * 2 + 1] - 0.5) * 2 * r; K1[o] = c.r * k; K1[o + 1] = c.g * k; K1[o + 2] = c.b * k; } }
  const beamMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, ...add }), beams = (() => { const g = new THREE.BufferGeometry(), idx = [], n = 4 * 18, col = new Float32Array(n * 3); for (let b = 0; b < 4; b++) for (let i = 0; i < 9; i++) { const o = b * 18 + i; col[o * 3] = col[o * 3 + 1] = col[o * 3 + 2] = 0.2; if (i < 8) idx.push(o, o + 9, o + 1, o + 1, o + 9, o + 10); } g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(idx); const m = mk(g, beamMat, false); m.frustumCulled = false; m.renderOrder = 3; return m; })();
  const spots = towers.map((T, i) => ({ T, i, x: 0, y: 0, z: 0, tx: 0, tz: 0, c: C(['#fff4d0', '#d0f0ff', '#ffd8f0', '#e0ffd8'][i]) }));

  const clouds = (() => { const g = []; for (const [a, d, y, s] of [[-28, 280, 74, 0.9], [12, 300, 88, 1.0], [62, 290, 66, 1.1], [140, 280, 78, 1.2], [230, 280, 74, 1.2]]) for (const [dx, dy, r, h] of [[0, 0, 22, 8], [-19, -1.5, 14, 5], [16, 1.5, 15, 7], [30, -2, 9, 3.6]]) { const b = new THREE.IcosahedronGeometry(1, r > 14 && r !== 15 ? 1 : 0), p = b.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, Math.max(p.getY(i), -0.4)); g.push(prep(b, C('#ffffff')).scale(r * s, h * s, r * 0.6 * s).translate(dx * s, y + dy * s, -d).rotateY(-a * RAD + TH)); } return mk(mergeGeometries(g), cloudsMat, false); })();

  const dirtMesh = mk(lean(dirt), dirtMat, false, true), stillMesh = mk(lean(still), propMat, true, false), standMesh = mk(lean(seats), standMat, false, false);
  function makeSparks(max) { // dust, mud, confetti and fireworks: one mesh, only as long as it needs to be
    const CX = [1, -1, 0, 0, 0, 0], CY = [0, 0, 1, -1, 0, 0], CZ = [0, 0, 0, 0, 1, -1], F = [0, 2, 4, 4, 2, 1, 1, 2, 5, 5, 2, 0, 4, 3, 0, 1, 3, 4, 5, 3, 1, 0, 3, 5], idx = [];
    for (let i = 0; i < max; i++) for (const f of F) idx.push(i * 6 + f);
    const g = new THREE.BufferGeometry(), P = new THREE.BufferAttribute(new Float32Array(max * 18), 3).setUsage(THREE.DynamicDrawUsage), Q = new THREE.BufferAttribute(new Float32Array(max * 18), 3).setUsage(THREE.DynamicDrawUsage), mat = new THREE.MeshBasicMaterial({ vertexColors: true });
    g.setAttribute('position', P); g.setAttribute('color', Q); g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1)); g.setDrawRange(0, 0);
    const m = mk(g, mat, false), pool = Array.from({ length: max }, () => ({ life: 0, age: 0 })), known = new Map(); let next = 0; m.frustumCulled = false; m.visible = false;
    const tint = (c) => { if (c.isColor) return c; let k = known.get(c); if (!k) known.set(c, k = C(c)); return k; };
    function emit(n, x, y, z, o) { // dx, dz: a push in one direction
      for (let i = 0; i < n; i++) {
        const p = pool[next++ % max], a = Math.random() * TAU, s = (o.speed || 0) * (0.4 + Math.random() * 0.6), j = o.jitter || 0, d = 0.5 + Math.random() * 0.7;
        p.vx = Math.cos(a) * s; p.vz = Math.sin(a) * s; p.vy = (o.up || 0) * (0.6 + Math.random() * 0.4);
        if (o.sphere) { const u = Math.random() * 2 - 1, q = Math.sqrt(1 - u * u); p.vx = Math.cos(a) * q * o.speed; p.vz = Math.sin(a) * q * o.speed; p.vy = u * o.speed + (o.up || 0); }
        p.vx += (o.dx || 0) * d; p.vz += (o.dz || 0) * d; p.x = x + (Math.random() - 0.5) * j; p.y = y + (o.flat ? 0 : (Math.random() - 0.5) * j); p.z = z + (Math.random() - 0.5) * j; p.g = o.g === undefined ? 9 : o.g; p.drag = o.drag || 0; p.size = o.size * (0.6 + Math.random() * 0.8); p.age = 0; p.life = o.life * (0.7 + Math.random() * 0.6); p.c = tint(Array.isArray(o.color) ? pick(o.color) : o.color);
      }
    }
    function step(dt) {
      let n = 0; const a = P.array, k = Q.array;
      for (const p of pool) {
        if (p.age >= p.life) continue; p.age += dt; if (p.age >= p.life) continue;
        const f = Math.exp(-p.drag * dt); p.vy -= p.g * dt; p.vx *= f; p.vy *= f; p.vz *= f; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.y < 0.05) { p.y = 0.05; p.vy = 0; p.vx *= 0.8; p.vz *= 0.8; } const s = p.size * (1 - (p.age / p.life) ** 2);
        for (let q = 0, o = n * 18; q < 6; q++, o += 3) { a[o] = p.x + CX[q] * s; a[o + 1] = p.y + CY[q] * s; a[o + 2] = p.z + CZ[q] * s; k[o] = p.c.r; k[o + 1] = p.c.g; k[o + 2] = p.c.b; } n++;
      }
      g.setDrawRange(0, n * 24); m.visible = n > 0; if (n) { P.needsUpdate = true; Q.needsUpdate = true; }
    }
    return { emit, step, mesh: m };
  }
  const fx = makeSparks(260), hot = makeSparks(300); // hot: things that keep their colour at night

  // ---------------------------------------------------------- the circuit, measured in metres from (-22, -5)
  const LS = OVAL.x * 2, LC = Math.PI * OVAL.r, SC = LS + LC, SM = SC + OVAL.x - MUD.x, LAP1 = TAU * MUD.loop, SX2 = SM + LAP1 * MUD.laps, SL = SX2 + MUD.x + OVAL.x, L = SL + LC;
  const LIP = J.up[1] + OVAL.x, LINE = L - 1.5, PITS = LS + LC * 0.5, CARS = SC + 6.0, WAITMUD = SC + 29.9, GAP2 = 9;
  const at = { x: 0, z: 0, a: 0, bend: 0 };
  function route(s) {
    if (s < LS) { at.x = -OVAL.x + s; at.z = J.z; at.a = HALF; at.bend = 0; } else if (s < SC) { const p = (s - LS) / OVAL.r; at.x = OVAL.x + Math.sin(p) * OVAL.r; at.z = OVAL.z - Math.cos(p) * OVAL.r; at.a = HALF - p; at.bend = 1; }
    else if (s < SM) { at.x = OVAL.x - (s - SC); at.z = K.z; at.a = -HALF; at.bend = 0; } else if (s < SX2) { const p = (s - SM) / MUD.loop; at.x = MUD.x - Math.sin(p) * MUD.loop; at.z = MUD.z + Math.cos(p) * MUD.loop; at.a = -HALF - p; at.bend = 2; }
    else if (s < SL) { at.x = MUD.x - (s - SX2); at.z = K.z; at.a = -HALF; at.bend = 0; } else { const p = (s - SL) / OVAL.r; at.x = -OVAL.x - Math.sin(p) * OVAL.r; at.z = OVAL.z + Math.cos(p) * OVAL.r; at.a = -HALF - p; at.bend = 1; }
    return at;
  }
  const short = (s) => (s < SM ? s : s < SX2 ? SM : s - LAP1 * MUD.laps), LQ = L - LAP1 * MUD.laps; // the lap without its doughnuts
  const show1 = { on: false, t: 0, last: -9, jumped: 0, free: false, queue: 0 };   // the grand finale
  const within = (T, a, b) => T.s > a && T.s < b;
  function cap(T, s) { // how fast to go here
    s = (s + L) % L; const h = show1.on;
    if (s < LIP) return T.lip; if (s < LIP + 21) return T.lip; if (s < LS) return h ? 10 : 8; if (s < SC) return h ? 9 : 7; if (s < CARS + 3) return h ? 11 : 9; if (s < SC + 29) return h ? 8 : 6.4; if (s < SM) return h ? 9 : 7; if (s < SX2) return 6.6; if (s < SL) return 7; return h ? 9.5 : 7;
  }
  function holdAt(T) { // where this truck must stop and wait, or -1
    if (T.s > SL && T.s <= LINE) {
      let clear = true; for (const o of trucks) if (o !== T && (o.s > LINE || o.s < LS + 4)) clear = false;
      if (show1.on ? !(show1.free && show1.sent < 5 && show1.t - show1.last > 1.75) : !(clear && T.wait > 0.7)) return LINE;
    } else if (T.s > LS && T.s <= PITS && !show1.on) { if (T.wait < T.pitstop) return PITS; } else if (T.s > PITS && T.s <= CARS) { for (const o of trucks) if (o !== T && within(o, CARS, SM)) return CARS; } else if (T.s > CARS && T.s <= WAITMUD) { for (const o of trucks) if (o !== T && within(o, WAITMUD, SL + 7)) return WAITMUD; }
    return -1;
  }
  const passed = (a, b, p) => a <= p && b > p;
  const ROLL = [-1.0, -0.55, 0, 0.55, 1.0].map((d) => [d, Math.sqrt(TYRE * TYRE - d * d) - TYRE]);
  function under(x, z, dx, dz) { let h = -9; for (const [d, q] of ROLL) h = Math.max(h, ground(x + dx * d, z + dz * d) + q); return h + TYRE; } // a round tyre rolls over what a point would hit
  const spin3 = [[0, 0, 0], [-1, 0, 0], [0, -1, 0], [0, 0, 0], [0, 0, 1]];  // the party trick in the air: somersault, twirl, roll
  function takeOff(T) {
    T.air = true; T.airT = 0; T.y = J.h + TYRE; T.v = T.lip; const slope = (J.h * 1.6) / (J.up[1] - J.up[0]); T.vy = slope * T.v + (T.kick || 0); T.th0 = T.th; T.airEnd = -0.3; T.fromX = T.x;
    let t = 0.8; for (; t < 3; t += 0.02) { const y = T.y + T.vy * t - 0.5 * G * t * t; if (y <= under(J.up[1] + T.v * t, J.z, 1, 0)) break; } T.dur = t;
    if (show1.on) { show1.jumped++; } T.tricks = spin3[T.i]; jumpStart(T);
  }
  function drive(T, dt) {
    if (show1.on && T.s >= SM && T.s < SX2) { T.s += Math.floor((SX2 - T.s) / LAP1) * LAP1; }
    const was = T.s, stop = holdAt(T); let want = Math.min(cap(T, T.s), Math.sqrt(cap(T, T.s + 4) ** 2 + 44), Math.sqrt(cap(T, T.s + 9) ** 2 + 99)), braking = false;
    if (T.s < LIP - 1.2 || T.s > LINE) want = T.lip;
    if (stop >= 0) want = Math.min(want, Math.sqrt(Math.max(0, 9 * (stop - T.s - 0.04))));
    if (!T.air && !(T.s < LIP + 12)) { // keep off the bumper of the one in front
      const o = trucks[(T.i + 4) % 5]; let g = short(o.s) - short(T.s); if (g < 0) g += LQ; if (g < 1 && o.s < T.s) g += LQ; want = Math.min(want, Math.sqrt(Math.max(0, 8 * (g - GAP2 - 0.05))) + (g > GAP2 ? o.v * 0.4 : 0));
    }
    if (T.stunt > 0) want = Math.min(want, 5);
    const acc = T.s < LIP || T.s > LINE ? 5.4 : 4.6; T.a = clamp(want - T.v, -7.5 * dt, acc * dt); T.v = Math.max(0, T.v + T.a); T.a /= dt || 1; if (T.v < 0.05 && want < 0.05) T.v = 0;
    if (T.air) T.v = T.lip;
    T.s += T.v * dt; T.wait = T.v < 0.25 ? T.wait + dt : 0;
    if (passed(was, T.s, LINE) && show1.on) { show1.last = show1.t; show1.sent++; } if (T.s >= L) T.s -= L;
    route(T.s); T.x = at.x; T.z = at.z; const drift = at.bend === 2 ? 1 : 0; T.drift = lerp(T.drift || 0, drift, 1 - Math.exp(-4 * dt)); T.steer = lerp(T.steer, at.bend === 1 ? -0.3 : at.bend === 2 ? 0.42 : 0, 1 - Math.exp(-6 * dt)); T.yaw = at.a - T.drift * 0.42;
    if (!T.air && passed(was, T.s, LIP)) takeOff(T);
    const dx = Math.sin(T.yaw), dz = Math.cos(T.yaw), gF = under(T.x + dx * AXLE, T.z + dz * AXLE, dx, dz), gR = under(T.x - dx * AXLE, T.z - dz * AXLE, dx, dz);
    if (T.air) {
      T.airT += dt; T.vy -= G * dt; T.y += T.vy * dt; const k = clamp01(T.airT / T.dur), e = smoothstep(0.1, 0.93, k); T.th = lerp(T.th0, T.airEnd, smoothstep(0, 1, k)); T.flip = -T.tricks[0] * TAU * e; T.twirl = T.tricks[1] * TAU * e; T.barrel = T.tricks[2] * TAU * e; if (T.i === 3) T.th += 0.55 * arc(k); if (T.i === 0) T.th -= 0.45 * arc(k * 1.0);
      for (let i = 0; i < 4; i++) T.dr[i] += (-0.5 - T.dr[i]) * (1 - Math.exp(-9 * dt));
      const s = Math.sin(T.th) * AXLE; if (T.airT > T.dur * 0.7 && (T.y + s < gF || T.y - s < gR)) { T.air = false; T.flip = T.twirl = T.barrel = 0; T.om = 0; T.pF = gF; T.pR = gR; T.vy = Math.max(T.vy, -8.5); landed(T); }
    }
    if (!T.air) { // two springs, one per axle
      const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n, k = 46, c = 6.2, c0 = G / (2 * k); T.ground = 0;
      const vF = (gF - T.pF) / (dt || 1), vR = (gR - T.pR) / (dt || 1);
      for (let i = 0; i < n; i++) {
        const u = (i + 1) / n, wF = lerp(T.pF, gF, u), wR = lerp(T.pR, gR, u), sn1 = Math.sin(T.th), cF = wF - (T.y + sn1 * AXLE), cR = wR - (T.y - sn1 * AXLE), rF = Math.max(-6, Math.min(6, vF)) - (T.vy + T.om * AXLE), rR = Math.max(-6, Math.min(6, vR)) - (T.vy - T.om * AXLE);
        let F = cF > -0.5 ? Math.max(0, k * (cF + c0) + c * rF + (cF > 0.5 ? (cF - 0.5) * 160 : 0)) : 0, R = cR > -0.5 ? Math.max(0, k * (cR + c0) + c * rR + (cR > 0.5 ? (cR - 0.5) * 160 : 0)) : 0;
        F = Math.min(F, 60); R = Math.min(R, 60); T.vy += (F + R - G) * h; let q = ((F - R) * AXLE) / 2.3 - T.a * 0.0;
        if (T.wheelie > 0) q += G * AXLE / 2.3 * smoothstep(0, 0.12, T.th) + 34 * (0.62 - T.th) - 9 * T.om; else q += T.a * 0.55; // up on the back wheels, or just squatting under power
        T.om += q * h; T.om *= 1 - (T.wheelie > 0 ? 0.6 : 2.6) * h; if (!(T.wheelie > 0) && Math.abs(T.th) > 0.42) T.om -= Math.sign(T.th) * (Math.abs(T.th) - 0.42) * 90 * h; T.y += T.vy * h; T.th += T.om * h; if (F + R > 0) T.ground = 1;
      }
      T.th = clamp(T.th, -0.75, 0.95); T.wheelie = Math.max(0, (T.wheelie || 0) - dt);
      const sn1 = Math.sin(T.th), cs1 = Math.max(0.5, Math.cos(T.th)); for (let i = 0; i < 4; i++) { const f = i > 1, goal = clamp((f ? gF - T.y - sn1 * AXLE : gR - T.y + sn1 * AXLE) / cs1, -0.5, 0.75); T.dr[i] += (goal - T.dr[i]) * (1 - Math.exp(-40 * dt)); }
    }
    T.pF = gF; T.pR = gR;
    const lean1 = at.bend === 1 ? -0.012 * T.v : at.bend === 2 ? -0.024 * T.v : 0; T.rollV += ((lean1 - T.roll) * 60 - T.rollV * 5.5) * dt; T.roll += T.rollV * dt; // body roll, the other way from the corner
    T.spin += (T.air ? 14 : at.bend === 2 ? T.v * 2.2 : T.v / TYRE) * dt;
    // what goes with it
    if (T.s > PITS + 6 && T.s < CARS && passed(was, T.s, SC + 0.5) && !show1.on) { T.wheelie = 1.05; rev(T, 0.8, 1.15); }
    if (passed(was, T.s, PITS - 6) && !show1.on) pitCall(T);
    if (was > T.s) { T.lapN = (T.lapN || 0) + 1; if (!show1.on) show(T.name, ['DOING ITS VERY BEST', 'HOLD ON TO YOUR TEA', 'HERE IT COMES!'][T.lapN % 3], T.bg, T.fg, 5, 'NOW JUMPING'); rev(T, 1, 0.95 + T.i * 0.06); }
    for (const c2 of cars) { const over = T.z > 7 && (Math.abs(T.x + dx * AXLE - c2.x) < 1.35 || Math.abs(T.x - dx * AXLE - c2.x) < 1.35); if (over && !T.air) { if (c2.to < 1) squash(c2); c2.held = 0.5; } }
  }
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  function poseTruck(T, dt, t) {
    const idle = (T.v < 0.3 ? 0.012 : 0.006) * Math.sin(t * 34 + T.i), r = T.root; r.position.set(T.x, T.y, T.z); r.rotation.set(0, T.yaw + (T.twirl || 0), 0); T.body.position.set(0, idle, 0);
    const mid = 1.3, turnX = -(T.th + (T.flip || 0)), whole = (T.flip || 0) || (T.barrel || 0); T.body.rotation.set(turnX, 0, T.roll + (T.barrel || 0));
    if (whole) { wp.set(0, mid, 0).applyEuler(T.body.rotation); T.body.position.set(-wp.x, mid - wp.y, -wp.z); } // tricks turn about the truck's middle, not its axles
    for (let i = 0; i < 2; i++) { const a = T.axles[i], l = T.dr[i * 2], sw = T.roll * 0.8; a.position.y = l; a.rotation.z = -T.roll + (T.air ? 0 : 0) + sw * 0; }
    for (const w of T.wheels) { w.piv.rotation.y = w.f ? T.steer : -T.steer * 0.4; w.w.rotation.x = T.spin; }
    for (const c of T.coils) { const y = T.dr[c.f * 2]; aim(c.o, c.s * 0.92, y + 0.12, (c.f ? 1 : -1) * AXLE, c.s * 0.72, 0.55 + 0.1, (c.f ? 1 : -1) * (AXLE - 0.35)); }
  }

  // ---------------------------------------------------------- goings-on
  const sched = makeScheduler(), idle = makeScheduler(); // sched: things you asked for (holds the camera); idle: everything else
  let lampK = 0, now = 0, frame1 = 0, disco = 0, quiet = 0, clownWait = 26, finaleWait = 75, chatWait = 6, waveWait = 12, isNight = false;
  const DUST = ['#c98f5c', '#b97a48', '#dcae7a'], MUCK = ['#5a3420', '#7a4a2c', '#8a5a3a'], PARTY = ['#ff5a8a', '#ffd23a', '#3ad0c0', '#3ab8e8', '#ff8a3a', '#c86af0'], STARS = ['#fff2a0', '#ffffff', '#8af0ff', '#ff8ad0'];
  const mult = () => (show1.on ? 0.75 : 1); // five engines at once is plenty
  function rev(T, vol, rate) { audio.play('mt_rev' + (T.i % 3), T.root.position, vol * 0.8 * mult(T), rate); T.rev = 1; }
  function applause(k) { fans.cheer = Math.max(fans.cheer, k); audio.play('mt_cheer', null, 0.45 + 0.4 * k); }
  function wave() { if (fans.wave >= 0) return false; fans.wave = -0.4; audio.play('mt_wave', null); return true; }
  function jumpStart(T) { audio.play('mt_whoosh', T.root.position); T.ringed = false; fx.emit(12, J.up[1], J.h, J.z, { color: DUST, speed: 2, up: 3, size: 0.24, life: 0.9, drag: 1.4, jitter: 2 }); if (T.i === 3) T.hatT = 0.001; }
  function firework(x, y, z, c, n = 40, v = 9) { hot.emit(n, x, y, z, { color: c || [pick(PARTY), '#ffffff', pick(PARTY)], sphere: true, speed: v, up: 1.5, size: 0.42, life: 1.5, g: 3.4, drag: 0.9 }); audio.play('mt_bang', { x, y, z }, 0.7, 0.9 + Math.random() * 0.3); }
  const rocket = (phi, r, y, wait = 0) => { const key = 'rk' + Math.random(), [x, z] = rim(phi, r); idle.play(key, 0.75 + wait, (k, t) => { const u = (t - wait) / 0.75; if (u > 0) hot.emit(1, x, lerp(16, y, u), z, { color: '#ffe0a0', speed: 0.4, size: 0.26, life: 0.5, g: 2 }); }, () => firework(x, y, z)); };
  function landed(T) {
    audio.play('mt_land', T.root.position); fx.emit(26, T.x, 1.6, T.z, { color: DUST, speed: 5, up: 3.5, size: 0.36, life: 1.1, drag: 1.6, jitter: 3 }); applause(T.i === 1 ? 1 : 0.7); quakeT = 1;
    const best = T.i === 1 ? 2 : 1, marks = judges.map((j) => { const k = j.i === 0 && Math.random() < 0.35 ? 7 : Math.random() < 0.16 ? pick([5, 6, 4]) : best + Math.floor(Math.random() * (5 - best)); setCard(j.i, Math.min(k, 7)); j.show = 3.6; return CARDS[Math.min(k, 7)]; }); audio.play('mt_ding', judges[1].n.position, 0.6);
    if (!show1.on) show(marks.join(' + '), 'THE JUDGES HAVE SPOKEN', T.bg, T.fg, 4.5, T.name); else { show(`${Math.min(5, show1.jumped)} OF 5!`, T.name, T.bg, T.fg, 3); for (let k = 0; k < 2; k++) rocket((Math.random() - 0.5) * 1.1, 52, 24 + Math.random() * 6, k * 0.35); }
    T.landT = 1;
  }
  let quakeT = 0;
  function squash(c) { c.to = 1; c.vel += 6; c.pumped = 0; audio.play('mt_squeak', c.n.position, 0.8, 0.85 + c.i * 0.12); fx.emit(8, c.x, 0.7, K.z - 1.8, { color: ['#ffffff', '#fff0d8'], speed: 1.4, up: 1.6, size: 0.2, life: 0.7, g: 1, drag: 1.5, jitter: 0.8 }); }
  function pitCall(T) { for (const m of pit) m.go = 1; T.pitstop = 2.4; audio.play('mt_gun', pit[0].root.position, 0.5); }

  // ---- set pieces
  function finale() {
    if (show1.on) return false; Object.assign(show1, { on: true, t: 0, last: -9, jumped: 0, sent: 0, free: false, done: 0 }); audio.play('mt_fanfare', null); applause(1); show('GRAND FINALE', 'EVERYBODY JUMPS!', '#7a2f9a', '#ffd23a', 6, 'LADIES, GENTLEMEN AND GOATS'); say('ALL OF THEM?!', chatter[0].head, 1.2, 2.4, 2.2); finaleWait = 170; return true;
  }
  function stepFinale(dt) {
    if (!show1.on) return; show1.t += dt; fans.cheer = Math.max(fans.cheer, 0.55);
    if (!show1.free) { let n = 0, front = false; for (const T of trucks) { const q = LQ - short(T.s); if (q < 42 && T.v < 3) n++; if (Math.abs(T.s - LINE) < 0.4) front = true; } if ((front && n >= 4) || show1.t > 13) { show1.free = true; audio.play('mt_roll', null); } else if (Math.floor(show1.t * 2) !== Math.floor((show1.t - dt) * 2) && show1.t > 3) show(['3', '2', '1'][Math.min(2, Math.floor((show1.t - 3) / 2.2))], 'ENGINES READY', ['#e2452f', '#ff8a3a', '#1f9a94'][Math.min(2, Math.floor((show1.t - 3) / 2.2))], '#ffffff', 5); }
    if (show1.jumped >= 5 && !trucks.some((T) => T.air)) { if (!show1.done) { audio.play('mt_tada', null); for (let k = 0; k < 13; k++) rocket(-0.62 + (k % 7) * 0.21, 50 + (k % 3) * 3, 23 + (k % 4) * 2.5, k * 0.28); show('MUDDLEDOME!', 'THANK YOU! MIND THE PUDDLES!', '#ff5a8a', '#ffffff', 7); fx.emit(90, 0, 15, -4, { color: PARTY, speed: 9, up: 3, size: 0.2, life: 3.4, g: 2.6, drag: 0.7, jitter: 14 }); wave(); } show1.done += dt; fans.cheer = 1; if (show1.done > 5) show1.on = false; }
    if (show1.t > 45) show1.on = false;
  }
  const bugAt = (u) => { const a = u * TAU - 1.2; return [2.0 + Math.cos(a) * 6.4, 2.35 + Math.sin(a) * 1.75, Math.atan2(-Math.sin(a) * 6.4, Math.cos(a) * 1.75)]; };
  const clownSpot = (i) => [CLOWN.x + 2.3 + i * 1.75, 3.9 - (i % 2) * 1.5], clownDo = { t: -1 };
  function halfTime() { if (clownDo.t >= 0) return false; clownDo.t = 0; clownDo.out = 0; audio.play('mt_circus', bug.position); show('HALF TIME!', 'SEND IN THE CLOWNS', '#ff5aa0', '#fff0d8', 6); clownWait = 95; return true; }
  function poseClowns(dt, t) {
    clowns[0].leg[0].userData.b.skin.visible = clownDo.t > 1.15; // one very small car, six very large pairs of shoes
    const d = clownDo; let hop = 0, sq = 0; if (d.t >= 0) d.t += dt; const T1 = d.t;
    if (T1 < 0) { hop = Math.max(0, Math.sin(t * 3.1)) * 0.02; for (const m of clowns) hide(m.root); }
    else {
      const slot = 0.42; hop = T1 < 1.2 ? Math.abs(Math.sin(T1 * 14)) * 0.18 : T1 < 4 || (T1 > 10.6 && T1 < 13.6) ? Math.abs(Math.sin(T1 * 18)) * 0.07 : 0; sq = T1 > 13.6 ? Math.sin((T1 - 13.6) * 16) * 0.25 * Math.exp(-(T1 - 13.6) * 2.4) : 0;
      for (const m of clowns) {
        const i = m.i, [tx, tz] = clownSpot(i), a = T1 - 1.2 - i * slot, b = T1 - 10.6 - (5 - i) * slot; const [bx, bz] = [CLOWN.x + 0.6, CLOWN.z];
        if (a < 0 || b > 0.8) { if (m.out) { m.out = false; audio.play('mt_pop', bug.position, 0.5, 0.8 + i * 0.08); } hide(m.root); continue; }
        if (!m.out) { m.out = true; audio.play('mt_honk', bug.position, 0.7, 0.8 + i * 0.11); fx.emit(5, bx, 2, bz, { color: PARTY, speed: 2, up: 4, size: 0.13, life: 0.9 }); }
        const k = b > 0 ? 1 - clamp01(b / 0.8) : clamp01(a / 0.8), x = lerp(bx, tx, k), z = lerp(bz, tz, k); m.root.scale.setScalar(1.35 * smoothstep(-0.05, 0.3, k)); m.root.rotation.set(0, 0, 0);
        if (k < 1) { m.root.position.set(x, 0.6 * (1 - k) + arc(k) * 2.6, z); m.root.rotation.x = (b > 0 ? -1 : 1) * k * TAU; m.root.rotation.y = 0.2; cheer(m, t, 1); m.root.position.y = 0.6 * (1 - k) + arc(k) * 2.6; }
        else { // a dance in which everybody bumps bottoms
          const beat = (T1 - 3.8) * 2.1, n = Math.floor(beat), f = beat - n, dir = n % 2 ? 1 : -1; m.root.position.set(x + dir * 0.22 * arc(f) * (i % 2 ? -1 : 1), arc(f) * 0.24, z); const spin = n % 8 > 5; m.root.rotation.y = 0.28 + (spin ? (beat % 8 - 6) * Math.PI : dir * 0.3); m.root.rotation.z = dir * 0.13; m.body.position.y = 0.84 - 0.06 * (1 - arc(f)); hand(m, 0, -0.6, dir > 0 ? 1.0 : 0.2, 0.15); hand(m, 1, 0.6, dir > 0 ? 0.2 : 1.0, 0.15); foot(m, 0, dir > 0 ? 0.3 * arc(f) : 0, dir > 0 ? 0.25 : 0); foot(m, 1, dir < 0 ? 0.3 * arc(f) : 0, dir < 0 ? 0.25 : 0); m.head.rotation.set(0, 0, -dir * 0.2);
        }
      }
      if (T1 > 13.6 && !d.out) { d.out = 1; audio.play('mt_boing', bug.position); applause(0.8); hot.emit(30, CLOWN.x, 2.4, CLOWN.z, { color: PARTY, speed: 3, up: 7, size: 0.16, life: 1.6, g: 6, drag: 0.6 }); }
      if (T1 > 15.4) d.t = -1;
    }
    bugBody.position.y = 0.42 + hop; bugBody.scale.set(1 + sq, 1 - sq, 1 + sq); bugBody.rotation.z = Math.sin(t * 17) * hop * 0.8; bug.rotation.y = 0.9;
  }

  // ---- everyone else, frame by frame
  function poseCars(dt, t) {
    let busy = -1; for (const c of cars) { c.held = Math.max(0, (c.held || 0) - dt); if (c.to > 0 && c.held === 0 && busy < 0) busy = c.i; }
    let near = 99; for (const T of trucks) if (T.s > CARS + 0.2 && T.s < SM - 2) near = Math.min(near, T.s); const safe = near === 99; const c = busy >= 0 ? cars[busy] : null, m = pumpMan;
    if (c && safe) { c.wait = (c.wait || 0) + dt; m.pump = (m.pump || 0) + dt; const beat = m.pump * 3.4; if (Math.floor(beat) !== Math.floor((m.pump - dt) * 3.4)) { c.to = Math.max(0, c.to - 0.2); if (c.to < 0.01) { c.to = 0; c.vel = -4; audio.play('mt_pop', c.n.position, 0.45, 1 + c.i * 0.1); } else audio.play('mt_pump', c.n.position, 0.35, 0.9 + (1 - c.to) * 0.4); } const f = beat % 1, d = arc(f) * 0.28; m.body.position.y = 0.84 - d * 0.35; hand(m, 0, -0.5, 0.25 + d, 0.2); hand(m, 1, 0.5, 0.25 + d, 0.2); foot(m, 0, 0, 0); foot(m, 1, 0.42 - d, 0.36); treadle.rotation.x = 0.55 - d * 1.7; m.root.rotation.y = Math.PI; } else { rest(m, t); if (!safe) cheer(m, t, 0.9); treadle.rotation.x = 0.5; }
    const tx = c ? c.x : K.x, ht = [pump.position.x, 0.12, pump.position.z - 0.4]; for (let k = 0; k < 4; k++) { const u = k / 4, v = (k + 1) / 4, w = (q) => [lerp(ht[0], tx, q) + Math.sin(q * 9) * 0.2 * (1 - q), 0.1 + 0.2 * q, lerp(ht[2], K.z + 2.35, q)], a = w(u), b = w(v); hoseTo[k][0] += (a[0] - hoseTo[k][0]) * Math.min(1, dt * 7); hoseTo[k][1] += (b[0] - hoseTo[k][1]) * Math.min(1, dt * 7); aim(hose[k], hoseTo[k][0], a[1], a[2], hoseTo[k][1], b[1], b[2]); }
    for (const o of cars) { o.vel += ((o.to - o.flat) * 190 - o.vel * 13) * dt; o.flat = clamp(o.flat + o.vel * dt, -0.18, 1.05); const f = o.flat, s = o.o.userData.s, wb = Math.sin(t * 2.2 + o.i) * 0.012; s[0] = 1 + 0.12 * f - wb; s[1] = 1 - 0.72 * f + wb; s[2] = 1 + 0.1 * f; }
  }
  const hoseTo = [0, 1, 2, 3].map(() => [K.x, K.x]);
  function poseJellies(dt) { let over = null; for (const T of trucks) if (T.air) over = T; for (const j of jellies) { if (over && Math.abs(over.x - j.x) < 0.5 && Math.abs(j.w) < 0.06) j.v += 1.5; if (quakeT > 0.9) j.v += 0.4 * (j.i - 1 || 1); j.v += (-j.w * 150 - j.v * 1.9) * dt; j.w = clamp(j.w + j.v * dt, -0.42, 0.42); const s = j.o.userData.s; s[0] = 1 + j.w * 0.7; s[1] = 1 - j.w; s[2] = 1 + j.w * 0.7; j.o.rotation.z = j.w * 0.35; j.c.position.set(j.x - j.w * 0.7, 0.3 + 1.86 * s[1], J.z); } quakeT = Math.max(0, quakeT - dt * 3); }
  function poseJudges(dt, t) {
    let any = false; for (const j of judges) { j.show = Math.max(0, (j.show || 0) - dt); const want = j.show > 0 && j.show < 3.6 - j.i * 0.32 ? 1 : 0; if (want !== (j.up > 0.5 ? 1 : 0) || Math.abs(j.up - want) > 0.002) any = true; j.up += (want - j.up) * (1 - Math.exp(-11 * dt)); let look = 0; for (const T of trucks) if (T.air || (T.s < LIP && T.s > 2)) look = Math.atan2(T.x - j.n.position.x, T.z - j.n.position.z); j.look = lerp(j.look || 0, clamp(look, -1, 1), 1 - Math.exp(-7 * dt)); j.nod *= Math.exp(-2 * dt); j.h.rotation.set(Math.sin(t * 13) * 0.4 * j.nod + (j.i === 0 ? Math.sin(t * 6) * 0.06 : 0), j.look + (j.i === 2 ? Math.round(Math.sin(t * 1.7) * 2) * 0.2 : 0), Math.sin(t * 1.1 + j.i) * 0.06); j.h.position.y = 1.1 + j.nod * 0.2 * Math.abs(Math.sin(t * 9)) - (j.i === 0 ? 0.0 : 0.02); j.n.position.y = 0.75 + (j.i === 1 ? Math.max(0, j.nod * Math.sin(t * 8)) * 1.3 : 0); }
    if (any || frame1 < 3) poseCards();
  }
  function poseTubes(dt, t) { for (const b of tubes) { b.air = Math.min(1, b.air + dt * 0.55); const puff = b.air < 0.5 ? smoothstep(0.35, 0, b.air) : smoothstep(1, 0.6, b.air) * 0.0, amp = 0.2 + 0.12 * Math.sin(t * 0.9 + b.i * 2); for (let k = 0; k < 6; k++) { const n = b.seg[k]; n.rotation.z = Math.sin(t * 4.2 - k * 0.85 + b.i * 2) * amp * (0.4 + k * 0.14) + puff * (k ? 0.55 : 0.1); n.rotation.x = Math.cos(t * 3.1 - k * 0.7 + b.i) * amp * 0.45 + puff * 0.35; } for (let k = 0; k < 2; k++) { const s = k ? 1 : -1; b.arms[k].rotation.z = -s * (1.2 + Math.sin(t * 7 + k * 2 + b.i) * 0.8) + s * puff * -1; } b.base.rotation.y = 0.3 + Math.sin(t * 0.5 + b.i) * 0.5; } }
  function poseMole(dt, t) { const d = moleDo; d.t += dt; if (d.up === 0 && d.t > d.next) { d.up = 1; d.t = 0; } if (d.up === 1 && d.t > d.stay) { d.up = 0; d.t = 0; d.next = 3 + Math.random() * 4; d.at = (d.at + 1 + Math.floor(Math.random() * 2)) % 3; d.stay = 4; } let scared = 0; const k = d.up ? pop1(d.t / 0.5) : 1 - smoothstep(0, 0.22, d.t), [x, z] = HILLS[d.up ? d.at : d.t < 0.25 ? d.last || 0 : d.at]; if (d.up) d.last = d.at; mole.position.set(x, lerp(-1.6, 0.95, k) + scared, z); mole.rotation.y = 0.28 + Math.sin(t * 1.6) * 0.8; mole.rotation.z = Math.sin(t * 3) * 0.06; }
  const pop1 = (k) => { k = clamp01(k); return 1 + Math.pow(2, -8 * k) * Math.sin((k * 7 - 0.75) * (TAU / 3)) * (k < 1 ? 1 : 0); }; moleDo.stay = 5;
  function poseMascot(dt, t) {
    const m = mascot, busy1 = m.trick > 0; m.trick = Math.max(0, (m.trick || 0) - dt); const beat = t * (fans.cheer > 0.4 || busy1 ? 4.4 : 2.6), hop = Math.abs(Math.sin(beat)), k = busy1 ? 1 - m.trick / 2.6 : 0, leap = busy1 ? arc((k * 2) % 1) * 2.0 : 0, side = Math.sin(beat);
    m.position.set(M0.x, leap, M0.z); m.rotation.set(0, 0.35 + Math.sin(t * 0.4) * 0.35 + (busy1 && k < 0.5 ? smoothstep(0, 0.5, k) * TAU : 0), 0); mBody.position.y = 0.75 + hop * 0.22; const sq = 1 - 0.14 * (1 - hop); mBody.scale.set(2 - sq, sq, 2 - sq); mBody.rotation.set(busy1 && k >= 0.5 ? smoothstep(0.5, 1, k) * -TAU : 0, 0, side * 0.16);
    for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, y = 1.1 + Math.sin(beat * 1.0 + i * Math.PI) * 0.75, x = s * 1.45; aim(mArm[i], s * 0.8, 0.85, 0, x, y, 0.25); mGlove[i].position.set(x, y, 0.25); const f = Math.max(0, s * side) * 0.28; aim(mLeg[i], s * 0.35, 0.85 + hop * 0.2, 0, s * 0.42, f + 0.2, 0); mBoot[i].position.set(s * 0.42, f, 0); }
  }
  function poseCrew(dt, t) {
    for (const [i, T] of trucks.entries()) { // drivers
      const d = T.driver, up = T.air ? 1 : T.react > 0 ? 0.8 : 0; if (!d) continue; d.lift = lerp(d.lift || 0, up, 1 - Math.exp(-9 * dt)); const j = d.lift; d.body.position.y = 0.84 + (T.vy < -1 && !T.air ? -0.1 : 0) + j * 0.12; d.head.rotation.set(-j * 0.3 + T.th * 0.5, T.steer * -1.2, Math.sin(t * 2 + i) * 0.06);
      if (i === 0) { hand(d, 0, lerp(-0.42, -0.55, j), lerp(0.3, 1.2, j), lerp(0.42, 0.1, j)); hand(d, 1, lerp(0.42, 0.55, j), lerp(0.3, 1.2, j), lerp(0.42, 0.1, j)); }
      if (i === 1) { const kn = Math.sin(t * 13) * 0.05; hand(d, 0, lerp(-0.24, -0.6, j), lerp(0.2 + kn, 1.15, j), lerp(0.6, 0.1, j)); hand(d, 1, lerp(0.24, 0.6, j), lerp(0.2 - kn, 1.15, j), lerp(0.6, 0.1, j)); }
      if (i === 4) { const r = Math.sin(t * 6) * 0.16; hand(d, 0, -0.5, lerp(0.35, 1.2, j), 0.3); hand(d, 1, 0.42, 1.12 + r * (1 - j), -0.05); tub.brush.position.set(0.42, 1.12 + r * (1 - j), -0.05); tub.brush.rotation.set(-2.75 + j * 2, 0, 0.35); }
    }
    { // teapot: ringlets bounce, the lid rattles when she is cross
      const b = tea.react > 0 ? Math.abs(Math.sin(t * 24)) * 0.16 : tea.air ? 0.14 : 0.012; tea.lid.position.y = 0.2 + b; tea.lid.rotation.z = Math.sin(t * 21) * b * 0.8; tea.bob = tea.bob || { y: 0, v: 0 }; tea.bob.v += ((-tea.vy * 0.035 - tea.bob.y) * 120 - tea.bob.v * 6) * dt; tea.bob.y = clamp(tea.bob.y + tea.bob.v * dt, -0.3, 0.5); for (let k = 0; k < 4; k++) { tea.curls[k].rotation.set(tea.a * 0.03 || 0, 0, (k < 2 ? -1 : 1) * (0.12 + Math.abs(tea.bob.y) * 0.9)); tea.curls[k].position.y = 0.14 + tea.bob.y * 0.4; } if (frame1 % (tea.react > 0 ? 1 : 9) === 0) { worldOf(tea.body, 0, 3.4, 3.5, wq); fx.emit(tea.react > 0 ? 2 : 1, wq.x, wq.y, wq.z, { color: '#ffffff', speed: 0.7, up: tea.react > 0 ? 4.5 : 1.6, size: tea.react > 0 ? 0.42 : 0.24, life: 1.3, g: -0.6, drag: 1.2 }); } }
    { const c = sofa.cat; c.position.y = 3.95 + (sofa.air ? 0.25 : 0) + (sofa.react > 0 ? Math.abs(Math.sin(t * 9)) * 0.7 : 0); c.rotation.z = sofa.air ? 0.2 : 0; aim(sofa.tail, -0.55, 0.2, 0, -1.05, 0.55 + (sofa.air ? 0.4 : 0) + Math.sin(t * 2.4) * 0.12, Math.sin(t * 1.9) * 0.3); }
    { const w = cact.react > 0 || cact.air ? 1 : 0.25; cact.arms[0].rotation.set(0, 0, Math.sin(t * (4 + w * 6)) * 0.3 * w + 0.1); cact.arms[1].rotation.set(0, 0, -Math.sin(t * (4 + w * 6) + 1) * 0.3 * w - 0.1); cact.hat.rotation.y = t * (cact.air ? 9 : 0.4); cact.hat.position.y = 5.05 + (cact.react > 0 ? Math.abs(Math.sin(t * 8)) * 0.5 : 0); cact.face.position.y = 3.7 + (cact.react > 0 ? Math.sin(t * 16) * 0.05 : 0); }
    { // the bowler comes off at the top of every jump and lands back on the right head
      let h = 0; if (wal.air) h = arc(clamp01(wal.airT / wal.dur)) * 1.7; else if (wal.react > 0) h = arc(clamp01(1 - wal.react / 2.4)) * 1.6; wal.hat.position.set(0, 3.72 + h, 1.55); wal.hat.rotation.y = h * 5; wal.hat.rotation.z = Math.sin(h * 2) * 0.3; for (const { f, s } of wal.flips) { const fl = wal.air ? Math.sin(t * 16) * 0.7 + 0.2 : wal.react > 0 ? Math.sin(t * 12) * 0.6 + 0.4 : -0.55 + Math.sin(t * 1.7) * 0.08; f.rotation.set(0, s * HALF, 0); f.rotation.order = 'YXZ'; f.rotation.x = -fl; } }
    { const T = tub, sl = clamp(T.a * -0.012 + Math.sin(t * 2.6) * 0.03, -0.09, 0.09); tub.water.rotation.set(sl, 0, clamp(-T.roll * 1.2, -0.12, 0.12)); tub.foam.forEach((o, k) => { o.position.y = 2.5 + Math.sin(t * 2.2 + k) * 0.05; const q = o.userData.r * (1 + 0.08 * Math.sin(t * 3 + k * 2)); o.scale.setScalar(q); }); tub.duck.rotation.y = Math.sin(t * 1.4) * 0.2 + (T.react > 0 ? t * 12 : 0); tub.duck.position.y = 2.62 + (T.react > 0 ? Math.abs(Math.sin(t * 9)) * 0.5 : 0); if (frame1 % (T.react > 0 ? 1 : T.air ? 2 : 12) === 0) { worldOf(T.body, (Math.random() - 0.5) * 2, 3, (Math.random() - 0.5) * 3, wq); fx.emit(T.air ? 2 : 1, wq.x, wq.y, wq.z, { color: T.air ? ['#8ae4ff', '#ffffff'] : ['#ffffff', '#ffd8f4', '#d8f8ff'], speed: T.air ? 2.4 : 0.6, up: 1.6, size: 0.19, life: 1.8, g: T.air ? 8 : -0.5, drag: 0.8 }); } }
    for (const T of trucks) { T.react = Math.max(0, T.react - dt); }
    // commentators, waving their arms about
    chatter.forEach((m, i) => { const ex = fans.cheer > 0.45 || talk.visible && say1.at === m.head; if (ex) cheer(m, t + i, 0.85); else { rest(m, t); hand(m, i ? 0 : 1, (i ? -1 : 1) * 0.42, 0.55 + Math.sin(t * 3 + i) * 0.25, 0.4); } m.head.rotation.y = clamp(turn(BRY, Math.atan2(trucks[0].x - BX, trucks[0].z - BZ)), -0.9, 0.9); });
    // pit crew: a dash to the truck, a frenzy, and a dash back
    let here = null; for (const T of trucks) if (T.s > PITS - 7 && T.s < PITS + 0.3) here = T; const stopped = here && here.v < 0.4 && here.s > PITS - 1; if (!here) for (const m of pit) m.go = 0;
    pit.forEach((m, i) => { const goal = m.go && stopped ? 32.45 : m.hx, d = goal - m.root.position.x; if (Math.abs(d) > 0.05) { m.root.position.x += clamp(d, -5 * dt, 5 * dt); m.step = (m.step || 0) + dt * 14; m.root.rotation.y = d < 0 ? -HALF : HALF; stride(m, m.step); } else { m.root.rotation.y = -HALF; rest(m, t); if (goal < 33) { if (i === 0) { hand(m, 1, 0.2, 0.3 + Math.sin(t * 40) * 0.03, 0.6); hand(m, 0, -0.05, 0.3, 0.6); m.body.rotation.x = 0.3; } else if (i === 1) { cheer(m, t, 0.5); m.root.position.y = 0; } else { hand(m, 1, 0.3 + Math.sin(t * 11) * 0.35, 0.6 + Math.cos(t * 11) * 0.3, 0.62); } } else m.body.rotation.x = 0; } });
    lolly.position.copy(pit[1].hands[1].position); gun.position.copy(pit[0].hands[1].position); mug.position.copy(pit[2].hands[0].position); mug.position.y -= 0.1; if (stopped && frame1 % 7 === 0) hot.emit(1, 31.9, 1.1, pit[0].root.position.z, { color: STARS, speed: 2, up: 2, size: 0.09, life: 0.4 });
    { const go = trucks.some((T) => T.s < 7 && T.v > 0.5), m = starter; if (go || m.act) { const w = Math.sin(t * 13); hand(m, 0, -0.65, 0.9 + w * 0.35, 0.2); hand(m, 1, 0.65, 0.9 - w * 0.35, 0.2); m.root.position.y = Math.abs(w) * 0.15; } else { rest(m, t); hand(m, 0, -0.5, 0.15, 0.25); hand(m, 1, 0.5, 0.15, 0.25); } flags.forEach((f, i) => { f.position.copy(m.hands[i].position); f.rotation.set(0.2, i ? 0 : Math.PI, (go ? 0.2 + Math.sin(t * 13 + i * 3) * 0.7 : 0.5) * (i ? -1 : 1) * (i ? 1 : -1)); }); }
    { const m = vendor; rest(m, t); const r = Math.sin(t * 2.4); hand(m, 1, 0.42 + r * 0.18, 0.42 + Math.max(0, r) * 0.2, 0.62); aim(tongs, m.hands[1].position.x, m.hands[1].position.y, m.hands[1].position.z, m.hands[1].position.x, m.hands[1].position.y - 0.25, m.hands[1].position.z + 0.35); bigDog.rotation.y = DOG.ry + (bigDog.spin || 0) * TAU; bigDog.position.y = 4.75 + Math.abs(Math.sin(t * 2)) * 0.05; }
    { const u = tow.tilt || 0; if (!towMan.act) rest(towMan, t); else cheer(towMan, t, 0.9); towB.rotation.x = -u * 0.42; boom.rotation.x = u * 0.2; const y = lerp(1.6 + Math.sin(t * 1.3) * 0.05, 0.95, u); hook.position.set(Math.sin(t * 1.3) * 0.06 * (1 - u), y, -3.2); aim(cable, 0, 3.65, -3.18, hook.position.x, y + 0.35, -3.2); recolourIf(beacon, u > 0.02 || towMan.act ? (Math.sin(t * 16) > 0 ? 1.6 : 0.4) : 0.7); }
  }
  const recolourIf = (o, k) => { if (o.userData.k === k) return; o.userData.k = k; recolour(o, pc.copy(o.userData.c).multiplyScalar(k)); };
  // Baron trots round and round the stall, and now and then something falls his way
  const trot = { a: 0, steal: 0, sit: 0 };
  function poseHound(dt, t) {
    const d = trot; let x, z, ry, run = 1, up = 0; if (d.steal > 0) { d.steal = Math.max(0, d.steal - dt); d.a += dt * 1.5; } else { d.sit -= dt; if (d.sit < -9) d.sit = 5; run = d.sit > 0 ? 0 : 1; d.a += dt * 0.42 * run; }
    x = DOG.x + Math.cos(d.a) * 4.3; z = DOG.z - 0.6 + Math.sin(d.a) * 3.0; ry = Math.atan2(-Math.sin(d.a) * 4.3, Math.cos(d.a) * 3.0); hound.position.set(x, up, z); hound.rotation.y = ry; const sp = d.steal > 0 ? 24 : 12, bound = d.steal > 0 ? Math.abs(Math.sin(t * 12)) * 0.22 : 0; hound.position.y = bound; hound.rotation.x = run ? 0 : -0.22;
    hLegs.forEach((l, k) => { l.rotation.x = run ? Math.sin(t * sp + (k === 0 || k === 3 ? 0 : Math.PI)) * 0.6 : 0; }); hTail.rotation.set(-0.7, 0, Math.sin(t * 16) * 0.6); hHead.rotation.set(run ? Math.sin(t * sp) * 0.06 : -0.35, run ? 0 : Math.sin(t * 1.3) * 0.4, 0);
    links2.forEach((q, k) => { if (d.steal <= 0) { if (q.on) { q.on = false; hide(q.o); } return; } worldOf(hHead, 0, -0.05, 0.6, wq); if (!q.on) { q.on = true; hide(q.o, false); q.x = wq.x; q.y = wq.y; q.z = wq.z; } let px = wq.x, py = wq.y, pz = wq.z; if (k) { const p = links2[k - 1]; px = p.x; py = p.y; pz = p.z; } const vx1 = q.x - px, vy1 = q.y - 1.6 * dt - py, vz1 = q.z - pz, l = Math.hypot(vx1, vy1, vz1) || 1, r = k ? 0.42 : 0.2; if (l > r) { q.x = px + (vx1 / l) * r; q.y = Math.max(0.15, py + (vy1 / l) * r); q.z = pz + (vz1 / l) * r; } q.o.position.set(q.x, q.y, q.z); q.o.rotation.y = Math.atan2(vx1, vz1); });
  }
  function poseHay(dt, t) { const u = hen.t1 || 0; if (u > 0) { hen.t1 = Math.max(0, u - dt); const e = 3.2 - u, k = clamp01(e / 1.1); hide(hen, false); hen.scale.setScalar(1.4); hen.position.set(-10.8, 0.6 + arc(k) * 3.6 + (k >= 1 ? 1.35 : 1.35 * k), -14.4); hen.rotation.y = 0.4 + (k < 1 ? k * TAU : 0); hen.head.rotation.x = Math.sin(t * 11) * 0.35; if (u < 0.35) hen.position.y -= (0.35 - u) * 8; hay.forEach((h) => { h.n.position.y = h.y + arc((e - h.i * 0.08) / 0.5) * 0.7; h.n.rotation.z = arc((e - h.i * 0.08) / 0.5) * 0.3 * (h.i - 1); }); if (hen.t1 === 0) hide(hen); } }
  function poseSpare(dt) { const s = spare; if (!s.on) return; s.t += dt; s.vy -= 18 * dt; s.y += s.vy * dt; if (s.y < TYRE) { s.y = TYRE; if (s.vy < -1.5) { audio.play('mt_boing', s.n.position, 0.5, 0.8 + s.t * 0.15); fx.emit(8, s.x, 0.1, s.z, { color: DUST, speed: 2.4, up: 1.6, size: 0.2, life: 0.7, drag: 1.4 }); } s.vy *= -0.68; } s.n.position.set(s.x, s.y, s.z); s.n.rotation.set(s.t * 5, 0.4, Math.sin(s.t * 6) * 0.12); s.n.scale.setScalar(Math.max(TINY, 1 - smoothstep(2.7, 3.1, s.t))); if (s.t > 3.1) { s.on = false; hide(s.n); } }
  function poseRing(dt, t) { ring.hot = Math.max(0, ring.hot - dt * 0.5); ring.spin += dt * (0.35 + ring.hot * 5); for (const g of sparks) { const a = (g.i / 26) * TAU + ring.spin, r = RING.r + Math.sin(t * 3 + g.i * 1.7) * 0.12 + ring.hot * 0.35 * Math.sin(t * 20 + g.i); g.o.position.set(RING.x + Math.sin(t * 2 + g.i) * 0.16, RING.y + Math.sin(a) * r, J.z + Math.cos(a) * r); g.o.scale.setScalar((0.8 + 0.4 * Math.sin(t * 6 + g.i * 2.1)) * (1 + ring.hot * 0.9)); g.o.rotation.y = t * 3 + g.i; }
    for (const T of trucks) if (T.air && !T.ringed && T.x > RING.x) { T.ringed = true; ring.hot = 1; audio.play('mt_sparkle', { x: RING.x, y: RING.y, z: J.z }, 0.7, 0.9 + T.i * 0.07); for (let k = 0; k < 16; k++) { const a = (k / 16) * TAU; hot.emit(3, RING.x, RING.y + Math.sin(a) * RING.r, J.z + Math.cos(a) * RING.r, { color: STARS, speed: 1.6, up: 1, size: 0.2, life: 1.2, g: 2, dx: 4 }); } } }
  function poseDust(dt) { for (const T of trucks) { if (T.air || T.v < 1.5) continue; T.puff = (T.puff || 0) + dt * (at2(T) === 2 ? 34 : T.v * 0.75); while (T.puff > 1) { T.puff -= 1; const sx = Math.sin(T.yaw), cz = Math.cos(T.yaw), side = Math.random() < 0.5 ? -1.6 : 1.6, wetT = Math.hypot(T.x - MUD.x, T.z - MUD.z) < MUD.r - 0.6; const px = T.x - sx * 1.9 + cz * side, pz = T.z - cz * 1.9 - sx * side; if (wetT) { const o = Math.atan2(T.x - MUD.x, T.z - MUD.z); fx.emit(1, px, 0.7, pz, { color: MUCK, speed: 1.6, up: 5.6, size: 0.27, life: 1.2, g: 11, dx: Math.sin(o) * 4 - sx * 2, dz: Math.cos(o) * 4 - cz * 2 }); } else fx.emit(1, px, 0.35, pz, { color: DUST, speed: 0.7, up: 1.2, size: 0.27, life: 0.9, g: 0.8, drag: 1.8, dx: -sx * 2, dz: -cz * 2 }); } if (at2(T) === 2 && Math.random() < dt * 1.1) { audio.play('mt_squelch', T.root.position, 0.5); } } }
  const at2 = (T) => (T.s >= SM && T.s < SX2 ? 2 : 0);

  function poseLights(dt, t) {
    disco = Math.max(0, disco - dt); const lit = Math.max(smoothstep(0.6, 1, lampK), disco > 0 ? 0.8 : 0), party = disco > 0 || show1.on && show1.free;
    for (const T of towers) { T.flick = Math.max(0, T.flick - dt); const c = party ? pc.setHSL((t * 0.35 + T.i * 0.25) % 1, 0.95, 0.62) : pc.setRGB(0.7 + 0.35 * lampK, 0.72 + 0.35 * lampK, 0.78 + 0.32 * lampK); if (party ? frame1 % 4 === T.i : Math.abs((T.was ?? -1) - lampK) > 0.03 || T.party) { T.was = lampK; for (const l of T.lamps) tintOf(l, c); T.lamps[0].userData.b.skin.geometry.attributes.color.needsUpdate = true; T.party = party; } for (const H of T.halo) { H.c.copy(party ? c : TOWERC); } }
    haloA.visible = haloB.visible = lit > 0.03; if (lit > 0.03) for (const [m, list, big] of [[haloA, small, 0], [haloB, large, 1]]) { const P = m.geometry.attributes.position.array, Q = m.geometry.attributes.color.array; list.forEach((h, i) => { const e = h.o.matrixWorld.elements, k = h.k * (big ? lit : lampK) * (h.beacon ? 0 : 1); P[i * 3] = e[12] + e[8] * (h.dz || 0); P[i * 3 + 1] = e[13]; P[i * 3 + 2] = e[14] + e[10] * (h.dz || 0); Q[i * 3] = h.c.r * k; Q[i * 3 + 1] = h.c.g * k; Q[i * 3 + 2] = h.c.b * k; }); m.geometry.attributes.position.needsUpdate = true; m.geometry.attributes.color.needsUpdate = true; }
    pools.visible = beams.visible = lit > 0.03;
    if (pools.visible) {
      for (const T of trucks) { const g = T.air ? 0.35 : 1; setPool(T.i, T.x, (T.air ? 0.12 : Math.max(0.12, T.y - TYRE + 0.1)), T.z, 4.3, T.hue, lit * 0.95 * g); }
      let star = null; for (const T of trucks) if (T.air || T.s < LIP) star = T; const P = beams.geometry.attributes.position.array;
      for (const s of spots) { // two follow the action, two wander over the crowd's favourites
        const T = star && s.i < 2 ? star : trucks[(s.i + Math.floor(t / 7)) % 5], sw = party ? 7 : 0, q = 1 - Math.exp(-(party ? 5 : 3.4) * dt); s.tx = T.x + Math.sin(t * 1.7 + s.i * 1.6) * sw; s.tz = T.z + Math.cos(t * 1.3 + s.i * 2) * sw; s.x += (s.tx - s.x) * q; s.z += (s.tz - s.z) * q; const y = 0.1, c = party ? pc.setHSL((t * 0.35 + s.i * 0.25) % 1, 0.9, 0.6) : s.c; setPool(5 + s.i, s.x, y + 0.04, s.z, 5.4, c, 0.5 * lit);
        const K1 = beams.geometry.attributes.color.array; for (let i = 0; i < 9; i++) { const a = (i / 8) * TAU, o = (s.i * 18 + i) * 3, f = (s.i * 18 + 9 + i) * 3; P[o] = s.T.x + Math.cos(a) * 0.7; P[o + 1] = s.T.y; P[o + 2] = s.T.z + Math.sin(a) * 0.7; P[f] = s.x + Math.cos(a) * 2.4; P[f + 1] = y; P[f + 2] = s.z + Math.sin(a) * 2.4; const k = 0.05 * lit; K1[o] = c.r * k; K1[o + 1] = c.g * k; K1[o + 2] = c.b * k; K1[f] = c.r * k * 0.12; K1[f + 1] = c.g * k * 0.12; K1[f + 2] = c.b * k * 0.12; }
      }
      beams.geometry.attributes.position.needsUpdate = true; beams.geometry.attributes.color.needsUpdate = true; poolGeo.attributes.position.needsUpdate = true; poolGeo.attributes.color.needsUpdate = true;
    }
    { // cameras going off in the crowd
      const F = flash.geometry.attributes, rate = lampK * (1.2 + fans.cheer * 16); let any = false; for (let i = 0; i < FLASH; i++) { const f = flashes[i]; if (f.k <= 0 && Math.random() < (rate * dt) / 4) { const b = pick(crowd), p = pick(b.seat); f.k = 1; const [x, z] = rim(p.phi, p.r - 0.6); F.position.setXYZ(i, x, p.y + 1.6, z); } f.k = Math.max(0, f.k - dt * 5.5); if (f.k > 0) any = true; F.color.setXYZ(i, f.k, f.k, f.k); } flash.visible = any; if (any) { F.position.needsUpdate = true; F.color.needsUpdate = true; }
    }
  }
  const TOWERC = C('#dfe8ff'), frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
  function stepFans(dt, t) { fans.cheer *= Math.exp(-0.42 * dt); if (fans.cheer < 0.02) fans.cheer = 0; if (fans.wave > -1) { fans.wave += dt * 1.35; if (fans.wave > TAU + 0.5) fans.wave = -1; } pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(pv); for (const b of crowd) if ((frame1 + b.b) % 3 === 0 && frustum.intersectsSphere(b.m.geometry.boundingSphere)) stepCrowd(b, t); }
  const CHAT = ['WHAT A LANDING!', 'IS THAT LEGAL?', 'I DROPPED MY PIE!', 'MY MUM DRIVES THAT!', 'SO MUCH MUD!', 'WHEELS! FOUR OF THEM!', 'I CANNOT LOOK!', 'TEN OUT OF SEVEN!'];
  function stepTalk(dt) { if (!talk.visible) return; const s = say1; s.t += dt; if (s.t > s.dur) { talk.visible = false; return; } const k = pop1(Math.min(1, s.t / 0.35)) * (1 - smoothstep(s.dur - 0.2, s.dur, s.t)); s.at.getWorldPosition(wp); talk.position.copy(wp); talk.position.y += s.up + 1.1 * s.size; talk.scale.set(4.4 * s.size * k, 2.2 * s.size * k, 1); }
  function stepIdle(dt, t) {
    screen.hold -= dt; if (screen.hold < 0 && !show1.on) { screen.n++; const T = trucks[screen.n % 5], q = screen.n % 4; if (q === 0) show('MUDDLEDOME', 'TONIGHT: TRUCKS! MUD! GOATS!', '#7a2f9a', '#ffd23a', 6); else if (q === 2) show('MAKE A WAVE', 'ARMS UP, EVERYBODY', '#1f9a94', '#fff0d8', 5); else show(T.name, ['TOP SPEED: QUITE', 'WEIGHT: YES', 'FAVOURITE FOOD: RAMPS', 'NEVER BEEN WASHED', 'SPARKLING CLEAN'][T.i], T.bg, T.fg, 6); }
    chatWait -= dt; if (chatWait < 0) { chatWait = 13 + Math.random() * 9; if (!talk.visible) { const m = pick(chatter); say(pick(CHAT), m.head, 1.2, 2.8, 2.1); audio.play('mt_blah', m.root.position, 0.35); } }
    waveWait -= dt; if (waveWait < 0) { waveWait = 34 + Math.random() * 16; if (wave() && !show1.on) show('ARMS UP!', 'KEEP IT GOING', '#3ab8e8', '#ffffff', 4); }
    clownWait -= dt; if (clownWait < 0 && !show1.on) halfTime(); finaleWait -= dt; if (finaleWait < 0 && clownDo.t < 0) finale();
    { const x = trucks[0]; if (tea.air !== tea.wasAir) { tea.wasAir = tea.air; if (tea.air) audio.play('mt_kettle', x.root.position, 0.4); } }
  }

  // ---------------------------------------------------------- taps
  const HORNS = ['mt_kettle', 'mt_gran', 'mt_maraca', 'mt_walrus', 'mt_bubbles'], QUIPS = [['PORRIDGE!', 'TOO HOT!', 'JUST RIGHT!'], ['MIND MY KNITTING!', 'WHEEEE!', 'SIT UP STRAIGHT!'], ['OLÉ!', 'HUG ME!', 'OUCH!'], ['HARRUMPH!', 'MY HAT!', 'FISH, PLEASE!'], ['SPLOSH!', 'NO PEEKING!', 'BEHIND THE EARS!']];
  function poke(T) { // hop, honk, and do whatever it is that this one does
    T.n = (T.n || 0) + 1; T.react = 2.4; audio.play(HORNS[T.i], T.root.position); rev(T, 0.6, 1.1); if (!T.air) { T.vy += 5.4; if (T.n % 2 === 0 && T.s > PITS && T.s < CARS) T.wheelie = 1.3; }
    const p = T.root.position, up = T.i === 2 ? 5.6 : 3.6; if (T.i === 1) hot.emit(14, p.x, p.y + 4, p.z, { color: ['#ff8aa8', '#ffd23a', '#3ad0c0'], speed: 2.4, up: 6, size: 0.24, life: 1.6, g: 6, drag: 0.4 }); if (T.i === 2) hot.emit(22, p.x, p.y + 5, p.z, { color: ['#ff5aa0', '#ffa0cc', '#ffd23a'], speed: 4, up: 6, size: 0.24, life: 1.9, g: 4, drag: 0.8 }); if (T.i === 3) fx.emit(14, p.x + Math.sin(T.yaw) * 3, p.y + 2, p.z + Math.cos(T.yaw) * 3, { color: '#ffffff', speed: 1.4, up: 2, size: 0.24, life: 0.9, g: 3, dx: Math.sin(T.yaw) * 5, dz: Math.cos(T.yaw) * 5 }); if (T.i === 4) hot.emit(26, p.x, p.y + 3, p.z, { color: ['#ffffff', '#ffd8f4', '#a8f0ff'], speed: 2, up: 4.5, size: 0.24, life: 2.4, g: -0.4, drag: 1.4, jitter: 2 });
    say(QUIPS[T.i][T.n % 3], T.body, up + 1.2, 2.2, 1.5); show(T.name, 'IS SHOWING OFF AGAIN', T.bg, T.fg, 4); sched.play('poke' + T.i, 1.4, () => {});
  }
  function ringTap() { ring.hot = 1.6; audio.play('mt_sparkle', { x: RING.x, y: RING.y, z: J.z }); for (let k = 0; k < 24; k++) { const a = (k / 24) * TAU; hot.emit(3, RING.x, RING.y + Math.sin(a) * RING.r, J.z + Math.cos(a) * RING.r, { color: STARS, sphere: true, speed: 3, size: 0.24, life: 1.5, g: 3, drag: 0.6 }); } sched.play('ring', 1.2, () => {}); }
  function carTap(c) { if (c.flat > 0.5) { c.to = 0; c.vel = -9; audio.play('mt_pop', c.n.position, 0.8, 1 + c.i * 0.1); } else { audio.play('mt_squeak', c.n.position, 0.9, 1 + c.i * 0.14); c.vel += 7; sched.play('hop' + c.i, 1.0, (k) => { c.n.position.y = arc((k * 1.4) % 1) * 0.9 * (1 - k); c.n.rotation.z = Math.sin(k * 14) * 0.16 * (1 - k); }, () => { c.n.position.y = 0; c.n.rotation.z = 0; }); } }
  function jellyTap(j) { j.v += 5.5; for (const o of jellies) if (o !== j) o.v += 1.6; audio.play('mt_boing', j.o.position, 0.8, 0.9 + j.i * 0.15); fx.emit(10, j.x, 1.8, J.z, { color: ['#ff4a6a', '#6ae04a', '#ffa02e'][j.i], speed: 2, up: 5, size: 0.16, life: 0.9 }); }
  function mudTap(p) { audio.play('mt_splat', p); for (let k = 0; k < 3; k++) sched.play('mud' + k, 0.12 + k * 0.32, () => {}, () => { const a = Math.random() * TAU; const x = MUD.x + Math.cos(a) * 1.8, z = MUD.z + Math.sin(a) * 1.8; fx.emit(26, x, 0.3, z, { color: MUCK, speed: 2.2, up: 10, size: 0.32, life: 1.6, g: 11, jitter: 0.8 }); audio.play('mt_squelch', { x, y: 0, z }, 0.7); }); }
  function judgeTap(i) { const j = judges[i]; j.nod = 1.4; for (const o of judges) { setCard(o.i, i === 0 ? 7 : i === 1 ? 5 : 4); o.show = 3.2; } audio.play(['mt_baa', 'mt_ribbit', 'mt_cluck'][i], j.n.position); say(['BAA. TEN.', 'RIBBIT!', 'CLUCKING GOOD!'][i], j.h, 1.4, 2.2, 1.4); }
  function boxTap() { const m = pick(chatter); say(pick(CHAT), m.head, 1.2, 2.8, 2.4); audio.play('mt_blah', m.root.position); fans.cheer = Math.max(fans.cheer, 0.5); }
  function clownTap() { if (!halfTime()) { audio.play('mt_honk', bug.position); clowns.forEach((m) => { if (m.out) hot.emit(3, m.root.position.x, 2.6, m.root.position.z, { color: PARTY, speed: 1.6, up: 5, size: 0.15, life: 1 }); }); } }
  function mascotTap() { mascot.trick = 2.6; audio.play('mt_splodge', mascot.position); fx.emit(12, M0.x, 1, M0.z, { color: MUCK, speed: 3, up: 5, size: 0.2, life: 0.9 }); }
  function moleTap() { const d = moleDo; audio.play('mt_mole', mole.position); if (d.up) say(['MIND MY ROOF!', 'SOME OF US ARE ASLEEP!', 'IS IT TEATIME?'][(d.n = (d.n || 0) + 1) % 3], mole, 1.1, 2, 1.2); d.stay = d.up ? d.t + 1.5 : 4; if (!d.up) d.next = 0; }
  function stallTap() { if (!sched.play('sausage', 1.4, (k) => { bigDog.spin = smoothstep(0, 1, k) * 2; }, () => { bigDog.spin = 0; })) return; audio.play('mt_sizzle', bigDog.position); for (let n = 0; n < 5; n++) idle.play('dog' + n, 0.25 + n * 0.16, () => {}, () => { const [cx, cz] = rim(Math.PI + (n - 2) * 0.12, 44); hot.emit(2, DOG.x, 5.4, DOG.z, { color: '#e0703a', speed: 0.5, up: 13, size: 0.3, life: 2.2, g: 9, dx: (cx - DOG.x) * 0.36, dz: (cz - DOG.z) * 0.36 }); audio.play('mt_foomp', bigDog.position, 0.6, 0.9 + n * 0.1); }); applause(0.5); }
  function houndTap() { trot.steal = 6; trot.sit = -1; audio.play('mt_woof', hound.position); say('MINE!', hHead, 0.9, 1.6, 1.1); }
  function towTap() { if (!sched.play('tow', 4.6, (k, t) => { tow.tilt = smoothstep(0.3, 1.5, t) * (1 - smoothstep(3.6, 4.0, t)); towMan.act = 1; if (t > 3.95 && !tow.hit) { tow.hit = 1; audio.play('mt_land', tow.position, 0.6, 1.3); fx.emit(12, TOW.x, 0.3, TOW.z + 1, { color: DUST, speed: 2.4, up: 2, size: 0.24, life: 0.8, drag: 1.4, jitter: 1.6 }); } }, () => { tow.tilt = 0; tow.hit = 0; towMan.act = 0; })) return; audio.play('mt_winch', tow.position); say('WRONG END!', towMan.head, 1.1, 2.6, 1.3); }
  function pitTap() { audio.play('mt_gun', pit[0].root.position); for (const m of pit) idle.play('pc' + m.x, 1.3, (k) => { cheer(m, now, 1); m.root.position.y = arc((k * 2) % 1) * 0.7; }, () => { m.root.position.y = 0; }); say('TEA FIRST!', pit[1].head, 1.5, 2, 1.2); }
  function tubeTap(b) { b.air = 0; audio.play('mt_pfft', b.base.position, 1, 0.9 + b.i * 0.12); }
  function lightTap() { disco = 9; audio.play('mt_disco', null); show('DISCO!', 'NOBODY PANIC', '#c86af0', '#ffffff', 5); }
  function tyreTap(p) { if (spare.on) return; const x = p.x * 0.93, z = p.z * 0.93; Object.assign(spare, { on: true, t: 0, y: 13, vy: 0, x, z }); hide(spare.n, false); audio.play('mt_slide', p); }
  function hayTap() { if (hen.t1 > 0) return; hen.t1 = 3.2; audio.play('mt_cluck', hen.position); fx.emit(24, -10.8, 1.4, -14.4, { color: ['#e6b84a', '#ffe08a', '#c8862f'], speed: 2.6, up: 5, size: 0.17, life: 1.4, g: 5, drag: 0.8, jitter: 1.6 }); }

  const items = [], item = (name, o, x, y, z, r, act, pri = 0, on = null) => items.push({ name, o, x, y, z, r, act, pri, on });
  for (const T of trucks) item(T.key, T.body, 0, 1.8, 0, 2.7, () => poke(T), 6);
  for (const c of cars) item('mt_cars', c.n, 0, 0.8, 0, 1.4, () => carTap(c), 2); for (const j of jellies) item('mt_jelly', j.o, 0, 1, 0, 1.5, () => jellyTap(j), 1); judges.forEach((j, i) => item('mt_judges', j.n, 0, 0.8, 0, 1.2, () => judgeTap(i), 3));
  item('mt_box', chatter[0].root, 0, 0.9, 0, 3, boxTap, 2); item('mt_box', chatter[1].root, 0, 0.9, 0, 3, boxTap, 2); item('mt_screen', scrMesh, 0, 0, 0, 6.5, finale, 4); for (const s of [-7, 7]) item('mt_screen', scrMesh, s, 0, 0, 5, finale, 4);
  item('mt_clowns', bug, 0, 0.8, 0, 1.6, clownTap, 4); for (const m of clowns) item('mt_clowns', m.root, 0, 1, 0, 1.0, clownTap, 4, () => m.out); item('mt_mascot', mascot, 0, 1.4, 0, 1.6, mascotTap, 3); item('mt_mole', mole, 0, 0.2, 0, 1.1, moleTap, 4);
  item('mt_hotdog', vendor.root, 0, 1.2, 0, 1.6, stallTap, 2); item('mt_hotdog', bigDog, 0, 0, 0, 2.2, stallTap, 2); item('mt_dog', hound, 0, 0.6, 0, 1.2, houndTap, 5); item('mt_tow', tow, 0, 1.4, 0, 2.6, towTap, 1); item('mt_tow', towMan.root, 0, 1, 0, 1, towTap, 2);
  for (const m of pit) item('mt_pit', m.root, 0, 1, 0, 1.4, pitTap, 2); item('mt_pit', starter.root, 0, 1, 0, 1.5, () => { starter.act = 1; audio.play('mt_gun', starter.root.position, 0.6); idle.play('flag', 2.2, () => {}, () => { starter.act = 0; }); say('GO GO GO!', starter.head, 1.2, 1.8, 1.3); }, 2); item('mt_cars', pumpMan.root, 0, 1, 0, 1.3, () => { for (const c of cars) if (c.flat > 0.4) { c.to = 0; c.vel = -6; } say('PUFF! PUFF!', pumpMan.head, 1.1, 1.8, 1.2); audio.play('mt_pump', pumpMan.root.position); }, 2);
  for (const b of tubes) { item('mt_tubes', b.seg[1], 0, 0, 0, 1.2, () => tubeTap(b), 1); item('mt_tubes', b.seg[4], 0, 0, 0, 1.4, () => tubeTap(b), 1); } for (const T of towers) item('mt_lights', T.n, 0, 0, 0, 4.4, lightTap, 1); item('mt_hay', hay[2].n, 0, 0.3, 0, 1.7, hayTap, 1);
  const TYRES = [[-31.6, -7], [-33.4, 2], [-31.6, 11], [31.5, -8.4], [31, 13.4], [-11.8, -0.9]].map(([x, z]) => V(x, 1, z)), ray = new THREE.Raycaster();
  function find(px, py) {
    camera.updateMatrixWorld(); ray.setFromCamera({ x: (px / window.innerWidth) * 2 - 1, y: 1 - (py / window.innerHeight) * 2 }, camera);
    const O = ray.ray.origin, D = ray.ray.direction, wall = ray.intersectObjects([dirtMesh, stillMesh, standMesh], false)[0], perPx = (2 * Math.tan((camera.fov * RAD) / 2)) / window.innerHeight; let best = null, score = 1e9;
    for (const it of items) {
      if (it.on && !it.on()) continue; it.o.localToWorld(wp.set(it.x, it.y, it.z)); wp.sub(O); const along = wp.dot(D); if (along < 1) continue;
      const off = Math.sqrt(Math.max(0, wp.lengthSq() - along * along)), r = Math.max(it.r, along * perPx * 26); if (off > r || (wall && along - it.r * 1.4 > wall.distance)) continue; const s = along - it.pri + (off / r) * 4; if (s < score) { score = s; best = it; }
    }
    return { best, wall };
  }
  function tap(px, py) {
    const { best, wall } = find(px, py); let name = '';
    const D = ray.ray.direction, O = ray.ray.origin, tr = (J.z - O.z) / D.z; let onRing = false; if (tr > 0) { const perp = V(RING.x, RING.y, J.z).sub(O), al = perp.dot(D); perp.addScaledVector(D, -al); onRing = perp.length() < RING.r + 0.6 && (!wall || al < wall.distance + 6); }
    if (best) { name = best.name; best.act(); }
    else if (onRing) { name = 'mt_ring'; ringTap(); }
    else if (!wall) { sunDisc.getWorldPosition(wp).project(camera); if (sunDisc.visible && wp.z < 1 && Math.hypot(((wp.x + 1) / 2) * window.innerWidth - px, ((1 - wp.y) / 2) * window.innerHeight - py) < 60) { ctx.touched(); cycleTime(); return 'sun'; } name = 'mt_sky'; wp.copy(O).addScaledVector(D, 75); firework(wp.x, wp.y, wp.z, null, 60, 11); }
    else if (wall.object === standMesh) { if (wall.point.y > 2.7) { name = 'mt_crowd'; wave(); applause(0.9); show('MAKE SOME NOISE', 'LOUDER THAN THE TRUCKS!', '#ff5a8a', '#ffffff', 4); } else { name = 'mt_crowd'; applause(0.8); } }
    else { const p = wall.point; if (Math.hypot(p.x - MUD.x, p.z - MUD.z) < MUD.r + 0.4) { name = 'mt_mud'; mudTap(p); } else if (TYRES.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 3.4)) { name = 'mt_tyres'; tyreTap(p); } else if (Math.abs(p.x - JT.x) < 5 && Math.abs(p.z - JT.z) < 2) { name = 'mt_judges'; judgeTap(1); } else if (Math.hypot(p.x - DOG.x, p.z - DOG.z) < 3 && p.y > 0.3) { name = 'mt_hotdog'; stallTap(); } else if (p.x > 32 && Math.abs(p.z - PIT.z) < 6 && p.y > 0.2) { name = 'mt_pit'; pitTap(); } else if (Math.hypot(p.x - BX, p.z - BZ) < 7 && p.y > 3) { name = 'mt_box'; boxTap(); } else if (p.y > 9) { name = 'mt_lights'; lightTap(); } else { name = 'mt_dirt'; fx.emit(18, p.x, p.y + 0.2, p.z, { color: DUST, speed: 2.4, up: 5, size: 0.26, life: 1, jitter: 0.6 }); audio.play('mt_splat', p, 0.6, 1.3); if (Math.hypot(p.x, p.z) < 33 && Math.abs(Math.hypot(Math.max(Math.abs(p.x) - OVAL.x, 0), p.z - OVAL.z) - OVAL.r) > 5) tyreTap({ x: p.x / 0.93, z: p.z / 0.93 }); } }
    ctx.touched(); return name;
  }

  // ---------------------------------------------------------- lifecycle
  const mistC = C('#000000');
  function step(dt, t) {
    now = t; for (const T of trucks) drive(T, dt); for (const T of trucks) poseTruck(T, dt, t); stepFinale(dt);
    poseCrew(dt, t); poseCars(dt, t); poseJellies(dt); poseJudges(dt, t); poseTubes(dt, t); poseMole(dt, t); poseMascot(dt, t); poseClowns(dt, t); poseHound(dt, t); poseHay(dt, t); poseSpare(dt); poseRing(dt, t);
    rig.updateMatrixWorld();
  }
  // Start them spread around the lap, so there is something to see at once
  [[0, LIP - 9], [1, PITS - 8], [2, CARS - 9], [3, SM + 6], [4, L - 6]].forEach(([i, s]) => { const T = trucks[[0, 4, 3, 2, 1][i]]; T.s = s; T.v = i === 0 ? 8 : 4; T.pitstop = 2.4; route(s); T.x = at.x; T.z = at.z; T.yaw = at.a; });
  const api = {
    group, presets: PRESETS,
    camera: { pos: [from(0, 35).x, 11.8, from(0, 35).z], target: [0, 4.6, 0], minDistance: 12, maxDistance: 38.5, maxPolarAngle: HALF - 0.06 },
    fog: { near: 90, far: 480, color: 'horizon' }, sounds: makeSounds(), loopNames: ['mt_day', 'mt_night'],
    joins: ['mt_teapot', 'mt_sofa', 'mt_cactus', 'mt_walrus', 'mt_bathtub', 'mt_ring', 'mt_cars', 'mt_jelly', 'mt_mud', 'mt_judges', 'mt_screen', 'mt_box', 'mt_clowns', 'mt_mascot', 'mt_mole', 'mt_hotdog', 'mt_dog', 'mt_tow', 'mt_pit', 'mt_tubes', 'mt_crowd', 'mt_tyres', 'mt_lights', 'mt_hay', 'mt_dirt', 'mt_sky'],
    onLighting(cur) { const c = cur.colors, n = cur.nums; cloudsMat.color.copy(c.cloud); fx.mesh.material.color.copy(c.fx); mistC.copy(c.mist); for (const m of hazed) m.emissive.copy(mistC); standMat.color.copy(c.stand); crowdMat.color.copy(c.stand); signMat.color.setScalar(1 - 0.22 * n.lamp); lampK = n.lamp; },
    onTime(name) { isNight = name === 'night'; audio.setBeds([isNight ? 'mt_night' : 'mt_day']); },
    busy: () => sched.busy(), tap,
    reset() { disco = 0; },
    update(dt, t) {
      sched.update(dt); idle.update(dt); if (dt > 0) step(dt, t); stepFans(dt, t); poseDust(dt); poseLights(dt, t); stepTalk(dt); stepIdle(dt, t); push(); for (const [m, n] of links) { m.matrix.copy(n.matrixWorld); m.matrixWorldNeedsUpdate = true; }
      clouds.rotation.y = t * 0.0016; fx.step(dt); hot.step(dt); frame1++;
    },
    debug: { batches, B, group, items, sched, idle, trucks, cars, show1, find, finale, halfTime, clownDo, fans, crowd, screen, SOUNDS: () => Object.keys(api.sounds), skins: () => skins.map((m) => [m.geometry.attributes.position.count, m.geometry.index.count / 3]), L: { L, LIP, SM, SX2, SL, CARS, PITS, LINE } },
    dispose() { sched.active.clear(); idle.active.clear(); disposeObject(group); for (const x of texs) x.dispose(); for (const m of [dirtMat, propMat, standMat, crowdMat, rigMat, clownMat, cloudsMat, glowMat, signMat, cardMat, scrMat, poolMat, beamMat]) m.dispose(); },
  };
  buildSkins(); [4, 5, 4].forEach((k, i) => setCard(i, k)); show('MUDDLEDOME', 'TONIGHT: TRUCKS! MUD! GOATS!', '#7a2f9a', '#ffd23a', 6); step(0.001, 0); push(); for (const b of crowd) stepCrowd(b, 0); for (const [m, n] of links) m.matrix.copy(n.matrixWorld);
  return api;
}

// ============================================================ sounds, all made up here. The tunes are our own.
function makeSounds() {
  const N = (n) => 440 * Math.pow(2, (n - 69) / 12), many = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
  const brass = (s, at, n, dur, vol) => { for (const [m, v] of [[1, 1], [1.005, 0.7], [2, 0.35]]) s.tone({ at, dur: dur + 0.05, type: 'sawtooth', f: [[0, N(n) * m * 0.97], [0.05, N(n) * m]], low: 1900, vol: vol * v, env: [[0.03, 1], [dur * 0.7, 0.75], [dur, 0]] }); };
  const organ = (s, at, n, dur, vol) => { for (const [m, v] of [[1, 1], [2, 0.5], [3, 0.25]]) s.tone({ at, dur: dur + 0.03, f: N(n) * m, vib: [6, 3], vol: vol * v, env: [[0.02, 1], [dur * 0.8, 0.8], [dur, 0]] }); };
  const drum = (s, at, v = 0.8) => s.tone({ at, dur: 0.2, f: [[0, 130], [0.17, 48]], vol: v, attack: 0.002 }), tick = (s, at, v = 0.3) => s.noise({ at, dur: 0.05, type: 'highpass', f: 5000, vol: v, attack: 0.001 }), clap = (s, at, v = 0.5) => s.noise({ at, dur: 0.12, f: 1700, q: 1, vol: v, attack: 0.002 });
  const voice = (s, at, dur, pts, vol, low = 1200) => { for (const [m, v] of [[1, 1], [1.5, 0.3], [2.01, 0.45]]) s.tone({ at, dur, type: 'sawtooth', f: pts.map(([q, f]) => [q, f * m]), low, vib: [18, 5], vol: vol * v, env: [[0.03, 1], [dur * 0.65, 0.8], [dur, 0]] }); };
  const people = (s, at, dur, vol, f = 900) => { s.noise({ at, dur, f: [[0, f * 0.8], [dur * 0.3, f * 1.25], [dur, f * 0.75]], q: 0.7, vol, env: [[dur * 0.18, 1], [dur * 0.6, 0.6], [dur, 0]], flutter: [9, 0.25] }); s.noise({ at, dur, f: 480, q: 1.4, vol: vol * 0.7, env: [[dur * 0.25, 1], [dur, 0]] }); };
  const engine = (a, b, c) => [1.5, 0.34, 0.05, (s) => { s.tone({ dur: 1.4, type: 'sawtooth', f: [[0, a], [0.45, b], [1.35, c]], low: 340, vib: [23, 6], vol: 0.8, env: [[0.12, 0.8], [0.5, 1], [1.38, 0]] }); s.tone({ dur: 1.4, type: 'triangle', f: [[0, a / 2], [0.45, b / 2], [1.35, c / 2]], vol: 0.7, env: [[0.1, 1], [1.38, 0]] }); s.noise({ dur: 1.35, type: 'lowpass', f: [[0, 220], [0.45, 420], [1.3, 200]], vol: 0.5, env: [[0.15, 1], [1.33, 0]], flutter: [27, 0.6] }); }];
  return {
    mt_day: [16, 0.085, 0, (s) => { // a cheerful hum of people, and an organ somewhere behind the seats
      s.noise({ dur: 16, f: [[0, 520], [5, 680], [10, 500], [16, 520]], q: 0.6, vol: 0.8, env: [[0, 0.8], [5, 1], [10, 0.75], [16, 0.8]], flutter: [3.1, 0.14] }); s.noise({ dur: 16, type: 'lowpass', f: 240, vol: 0.5, env: [[0, 1], [16, 1]] });
      const tune = [67, 71, 74, 71, 72, 76, 74, null, 69, 72, 76, 74, 71, 69, 67, null]; tune.forEach((n, i) => { if (n) organ(s, 1 + i * 0.42, n, 0.36, 0.1); if (i % 4 === 0) organ(s, 1 + i * 0.42, [43, 48, 45, 43][i / 4], 0.6, 0.09); }); many(7, (i, r) => s.tone({ at: 8.5 + r * 6, dur: 0.35, f: [[0, 900 + r * 500], [0.3, 1300 + r * 300]], vol: 0.035 })); }],
    mt_night: [16, 0.08, 0, (s) => { s.noise({ dur: 16, f: [[0, 460], [6, 600], [16, 460]], q: 0.6, vol: 0.75, env: [[0, 0.8], [6, 1], [16, 0.8]], flutter: [2.7, 0.14] }); for (let b = 0; b < 30; b++) { const at = b * 0.5; if (b % 2 === 0) drum(s, at, 0.22); else tick(s, at, 0.05); } [40, 40, 43, 45, 40, 40, 47, 45].forEach((n, i) => s.tone({ at: i * 2 * 0.95, dur: 0.9, type: 'triangle', f: N(n), vol: 0.24 })); [64, 67, 71, 69, 67, 64, 62, 64].forEach((n, i) => organ(s, 0.5 + i * 1.8, n, 0.7, 0.06)); }],
    mt_rev0: engine(62, 128, 74), mt_rev1: engine(54, 112, 62), mt_rev2: engine(70, 146, 84),
    mt_whoosh: [1.5, 0.3, 0.04, (s) => { s.noise({ dur: 1.4, f: [[0, 400], [0.5, 1500], [1.35, 500]], q: 0.8, vol: 0.8, env: [[0.4, 1], [1.38, 0]] }); s.tone({ dur: 1.2, type: 'triangle', f: [[0, 220], [0.6, 520], [1.15, 260]], vol: 0.25, env: [[0.3, 1], [1.18, 0]] }); }],
    mt_land: [0.9, 0.5, 0.06, (s) => { s.tone({ dur: 0.4, f: [[0, 110], [0.35, 40]], vol: 1, attack: 0.004 }); s.noise({ dur: 0.5, type: 'lowpass', f: [[0, 900], [0.45, 200]], vol: 0.7 }); [0.12, 0.3].forEach((at, i) => s.tone({ at, dur: 0.25, type: 'triangle', f: [[0, 260 - i * 40], [0.1, 380 - i * 60], [0.24, 240]], vol: 0.25 })); }],
    mt_squeak: [0.5, 0.32, 0.06, (s) => { s.tone({ dur: 0.2, type: 'triangle', f: [[0, 700], [0.08, 1500], [0.19, 900]], vol: 0.8 }); s.noise({ at: 0.06, dur: 0.4, f: [[0, 2400], [0.38, 900]], q: 1, vol: 0.4 }); }],
    mt_pump: [0.3, 0.25, 0.05, (s) => { s.noise({ dur: 0.22, f: [[0, 700], [0.2, 1900]], q: 1.4, vol: 0.8, attack: 0.05 }); s.tone({ at: 0.18, dur: 0.08, f: 380, vol: 0.3 }); }], mt_pop: [0.4, 0.4, 0.05, (s) => { s.tone({ dur: 0.16, f: [[0, 260], [0.13, 760]], vol: 1 }); s.noise({ dur: 0.05, f: 1500, vol: 0.5 }); s.tone({ at: 0.1, dur: 0.2, type: 'triangle', f: [[0, 520], [0.18, 700]], vol: 0.35 }); }],
    mt_squelch: [0.6, 0.25, 0.14, (s) => { s.noise({ dur: 0.45, f: [[0, 380], [0.2, 900], [0.44, 300]], q: 4, vol: 1, flutter: [19, 0.6] }); s.tone({ at: 0.1, dur: 0.2, f: [[0, 160], [0.18, 330]], vol: 0.4 }); }], mt_splat: [0.6, 0.45, 0.1, (s) => { s.noise({ dur: 0.18, type: 'lowpass', f: [[0, 2000], [0.16, 350]], vol: 1, attack: 0.002 }); s.noise({ at: 0.1, dur: 0.4, f: [[0, 800], [0.36, 240]], q: 3, vol: 0.6, flutter: [22, 0.7] }); }],
    mt_cheer: [3, 0.34, 0.04, (s) => { people(s, 0, 2.9, 1); many(14, (i, r) => s.tone({ at: 0.1 + r * 1.7, dur: 0.4, f: [[0, 700 + r * 600], [0.16, 1100 + r * 700], [0.38, 800]], vol: 0.06 })); many(40, (i, r) => clap(s, 0.2 + r * 2.4, 0.13)); }],
    mt_wave: [5, 0.34, 0, (s) => { people(s, 0, 4.8, 0.8, 700); s.tone({ dur: 4.4, type: 'triangle', f: [[0, 220], [2.2, 460], [4.3, 230]], vib: [5, 8], vol: 0.18, env: [[2, 1], [4.38, 0]] }); s.tone({ dur: 4.4, type: 'triangle', f: [[0, 277], [2.2, 580], [4.3, 290]], vib: [6, 9], vol: 0.13, env: [[2, 1], [4.38, 0]] }); }],
    mt_fanfare: [8.4, 0.42, 0, (s) => { [[0, 60, 0.2], [0.24, 60, 0.12], [0.4, 67, 0.36], [0.84, 65, 0.16], [1.04, 69, 0.5], [1.66, 72, 0.9]].forEach(([at, n, d]) => { brass(s, at, n, d, 0.3); brass(s, at, n - 5, d, 0.18); }); for (let i = 0; i < 22; i++) { const at = 2.7 + i * 0.24; drum(s, at, 0.3 + i * 0.02); if (i % 2) clap(s, at, 0.14 + i * 0.01); if (i % 4 === 0) brass(s, at, 48 + (i / 4) * 2, 0.4, 0.14); } }],
    mt_roll: [2.4, 0.36, 0, (s) => { many(40, (i) => s.noise({ at: i * 0.045, dur: 0.05, f: 900, q: 0.8, vol: 0.25 + i * 0.015, attack: 0.002 })); [60, 64, 67, 72].forEach((n) => brass(s, 1.84, n, 0.42, 0.2)); }],
    mt_tada: [6.6, 0.42, 0, (s) => { [[0, 67, 0.16], [0.18, 67, 0.16], [0.36, 72, 0.3], [0.7, 71, 0.16], [0.88, 74, 0.3], [1.22, 76, 0.5], [1.78, 74, 0.16], [1.96, 77, 0.3], [2.3, 76, 0.3], [2.64, 72, 0.3], [2.98, 74, 0.3], [3.32, 79, 1.0], [4.4, 84, 1.4]].forEach(([at, n, d]) => { brass(s, at, n, d, 0.22); brass(s, at, n - 8, d, 0.12); }); for (let i = 0; i < 13; i++) { drum(s, i * 0.36, 0.5); clap(s, i * 0.36 + 0.18, 0.18); } [48, 60, 64, 67].forEach((n) => brass(s, 4.4, n, 1.5, 0.14)); people(s, 4.2, 2.3, 0.35); }],
    mt_circus: [14.6, 0.34, 0, (s) => { // Six Clowns, One Car: a galop of our own, on squeaky organ and tuba
      const T = 0.119, tune = [74, null, 77, 76, 74, null, 69, null, 70, 72, 74, 70, 69, null, 65, null, 67, null, 70, 69, 67, 65, 64, 62, 69, null, 64, 66, 69, null, null, null, 74, 73, 74, 77, 81, null, 77, null, 79, 77, 76, 74, 72, null, 70, null, 69, 70, 72, 74, 76, 77, 79, 76, 74, null, 86, null, 74, null, null, null], bass = [50, 57, 50, 57, 55, 58, 53, 57, 55, 58, 52, 55, 57, 52, 57, 45, 50, 57, 50, 57, 55, 58, 48, 55, 53, 57, 45, 52, 50, 57, 50, 38]; organ(s, 0, 69, 0.4, 0.2); organ(s, 0.5, 70, 0.4, 0.2); organ(s, 1.0, 73, 0.6, 0.2);
      for (let v = 0; v < 2; v++) for (let i = 0; i < 64; i++) { const at = 1.9 + (v * 64 + i) * T * 0.78; if (at > 13.4) break; const n = tune[i]; if (n) organ(s, at, n + (v ? 0 : 0), T * 0.75, 0.2); if (v && n && i % 2 === 0) s.tone({ at, dur: 0.12, type: 'square', f: N(n + 12), low: 2400, vol: 0.05 }); if (i % 2 === 0) { s.tone({ at, dur: 0.16, type: 'triangle', f: N(bass[i / 2] - 0), vol: 0.45 }); if (i % 4 === 2) tick(s, at, 0.14); } } s.tone({ at: 13.5, dur: 0.6, type: 'triangle', f: [[0, 300], [0.55, 90]], vib: [16, 30], vol: 0.6 }); drum(s, 14.1, 0.7); }],
    mt_honk: [0.5, 0.34, 0.03, (s) => [0, 0.16].forEach((at, i) => { s.tone({ at, dur: 0.15 + i * 0.12, type: 'sawtooth', f: [[0, 290], [0.05, 340], [0.24, 270]], low: 1500, vol: 0.8 }); s.tone({ at, dur: 0.14, type: 'square', f: 455, low: 1300, vol: 0.2 }); })],
    mt_boing: [0.9, 0.34, 0.06, (s) => s.tone({ dur: 0.85, type: 'triangle', f: [[0, 170], [0.1, 430], [0.84, 240]], vib: [14, 70], vol: 0.9 })], mt_sparkle: [1.4, 0.32, 0.02, (s) => [79, 83, 86, 91, 95].forEach((n, i) => s.tone({ at: i * 0.07, dur: 0.8, f: N(n), vol: 0.4 }))], mt_ding: [0.9, 0.3, 0, (s) => [0, 0.14, 0.28].forEach((at, i) => s.tone({ at, dur: 0.5, f: N([79, 83, 88][i]), vol: 0.6, attack: 0.002 }))],
    mt_bang: [1.3, 0.34, 0.1, (s) => { s.tone({ dur: 0.32, f: [[0, 130], [0.28, 42]], vol: 0.8, attack: 0.003 }); s.noise({ dur: 0.45, type: 'lowpass', f: [[0, 1900], [0.4, 260]], vol: 0.7, attack: 0.003 }); many(22, (i, r) => s.noise({ at: 0.22 + r * 0.9, dur: 0.03, type: 'highpass', f: 3500, vol: 0.22 * (1.1 - r), attack: 0.001 })); }], mt_foomp: [0.4, 0.4, 0.06, (s) => { s.tone({ dur: 0.3, f: [[0, 200], [0.06, 130], [0.28, 70]], vol: 1 }); s.noise({ dur: 0.2, type: 'lowpass', f: 900, vol: 0.4 }); }],
    mt_gun: [1.3, 0.28, 0.04, (s) => [0, 0.34, 0.68].forEach((at) => { s.tone({ at, dur: 0.24, type: 'sawtooth', f: [[0, 190], [0.08, 430], [0.22, 300]], low: 1500, vib: [38, 40], vol: 0.6 }); s.noise({ at, dur: 0.22, f: 2100, q: 1.5, vol: 0.4, flutter: [40, 0.8] }); })], mt_winch: [3.8, 0.3, 0, (s) => { many(16, (i) => s.noise({ at: 0.2 + i * 0.09, dur: 0.05, f: 1300 + i * 60, q: 3, vol: 0.6, attack: 0.002 })); s.tone({ at: 0.2, dur: 1.5, type: 'sawtooth', f: [[0, 90], [1.4, 170]], low: 500, vol: 0.4, env: [[0.2, 1], [1.45, 0]] }); s.tone({ at: 1.9, dur: 1.6, type: 'triangle', f: [[0, 300], [0.4, 260], [1.55, 200]], vib: [5, 14], vol: 0.35, env: [[0.2, 1], [1.55, 0]] }); }],
    mt_kettle: [1.9, 0.24, 0.03, (s) => { s.tone({ dur: 1.7, f: [[0, 900], [0.5, 1750], [1.2, 1800], [1.65, 1000]], vib: [17, 26], vol: 0.6, env: [[0.4, 0.8], [1.2, 1], [1.68, 0]] }); s.noise({ dur: 1.7, f: 3000, q: 0.8, vol: 0.4, env: [[0.4, 1], [1.68, 0]] }); }], mt_gran: [1.5, 0.36, 0.03, (s) => { voice(s, 0, 0.3, [[0, 400], [0.12, 560], [0.29, 460]], 0.5, 2100); voice(s, 0.38, 0.85, [[0, 480], [0.4, 860], [0.83, 520]], 0.55, 2300); }],
    mt_maraca: [1.6, 0.34, 0.03, (s) => { [0, 0.15, 0.3, 0.38, 0.45, 0.6, 0.75, 0.83, 0.9].forEach((at, i) => s.noise({ at, dur: 0.07, type: 'highpass', f: 4200, vol: i % 3 ? 0.4 : 0.8, attack: 0.012 })); [[0, 64], [0.3, 68], [0.6, 71], [0.9, 76]].forEach(([at, n]) => { brass(s, at, n, 0.22, 0.2); brass(s, at, n + 4, 0.22, 0.12); }); }], mt_walrus: [1.5, 0.4, 0.03, (s) => { voice(s, 0, 0.55, [[0, 95], [0.2, 150], [0.54, 88]], 0.8, 700); voice(s, 0.66, 0.6, [[0, 110], [0.18, 185], [0.58, 80]], 0.8, 800); s.noise({ at: 0.1, dur: 1.1, f: 320, q: 2, vol: 0.4, flutter: [15, 0.7] }); }],
    mt_bubbles: [1.7, 0.36, 0.04, (s) => { many(20, (i, r) => { const f = 320 + Math.random() * 700; s.tone({ at: r * 1.3, dur: 0.1, f: [[0, f], [0.09, f * 1.9]], vol: 0.35 }); }); [0.2, 0.42].forEach((at) => s.tone({ at, dur: 0.16, type: 'triangle', f: [[0, 760], [0.05, 1180], [0.15, 820]], vol: 0.5 })); s.noise({ dur: 0.8, f: [[0, 1900], [0.75, 700]], q: 0.7, vol: 0.4 }); }],
    mt_baa: [1.1, 0.34, 0.05, (s) => voice(s, 0, 0.95, [[0, 330], [0.15, 400], [0.93, 300]].map((p) => p), 0.8, 1900)], mt_ribbit: [0.9, 0.36, 0.05, (s) => [0, 0.34].forEach((at) => { s.tone({ at, dur: 0.14, type: 'sawtooth', f: [[0, 130], [0.13, 190]], low: 1000, vib: [44, 40], vol: 0.8 }); s.tone({ at: at + 0.14, dur: 0.12, type: 'sawtooth', f: [[0, 230], [0.11, 330]], low: 1500, vib: [44, 50], vol: 0.8 }); })], mt_cluck: [1.4, 0.32, 0.05, (s) => { [0, 0.16, 0.3].forEach((at) => s.tone({ at, dur: 0.09, type: 'triangle', f: [[0, 520], [0.03, 760], [0.08, 480]], vol: 0.6 })); s.tone({ at: 0.48, dur: 0.6, type: 'sawtooth', f: [[0, 520], [0.12, 980], [0.58, 560]], low: 2400, vol: 0.5, env: [[0.05, 1], [0.4, 0.7], [0.58, 0]] }); }],
    mt_blah: [1.8, 0.3, 0.05, (s) => [[0, 0.16, 170, 220], [0.2, 0.13, 210, 180], [0.38, 0.22, 190, 270], [0.68, 0.13, 240, 200], [0.86, 0.13, 210, 250], [1.04, 0.5, 260, 170]].forEach(([at, d, a, b]) => voice(s, at, d, [[0, a], [d * 0.5, b * 1.1], [d * 0.96, b]], 0.55, 1300))], mt_splodge: [1.3, 0.38, 0.04, (s) => { [0, 0.2, 0.4].forEach((at, i) => { s.noise({ at, dur: 0.18, f: [[0, 420], [0.08, 1000], [0.17, 360]], q: 4, vol: 0.9 }); s.tone({ at, dur: 0.16, f: [[0, 200 + i * 60], [0.14, 420 + i * 90]], vol: 0.5 }); }); voice(s, 0.7, 0.45, [[0, 260], [0.2, 480], [0.44, 340]], 0.5, 1700); }],
    mt_mole: [0.8, 0.32, 0.06, (s) => { [0, 0.12, 0.24].forEach((at, i) => s.tone({ at, dur: 0.1, type: 'triangle', f: [[0, 900 + i * 150], [0.09, 1250 + i * 150]], vol: 0.6 })); s.noise({ at: 0.36, dur: 0.3, type: 'lowpass', f: 700, vol: 0.5, flutter: [20, 0.6] }); }], mt_woof: [0.8, 0.36, 0.05, (s) => [0, 0.28].forEach((at) => { s.tone({ at, dur: 0.17, type: 'sawtooth', f: [[0, 300], [0.05, 460], [0.16, 210]], low: 1500, vol: 0.8 }); s.noise({ at, dur: 0.1, f: 1100, vol: 0.3 }); })],
    mt_sizzle: [1.5, 0.3, 0, (s) => { s.noise({ dur: 1.4, type: 'highpass', f: 3600, vol: 0.4, env: [[0.1, 1], [1.38, 0]], flutter: [31, 0.6] }); [67, 71, 74, 79].forEach((n, i) => organ(s, 0.1 + i * 0.12, n, 0.2, 0.25)); }], mt_pfft: [1.5, 0.32, 0.03, (s) => { s.noise({ dur: 0.9, f: [[0, 1800], [0.85, 400]], q: 1.2, vol: 0.9, flutter: [28, 0.5] }); s.tone({ dur: 0.9, type: 'sawtooth', f: [[0, 260], [0.88, 80]], low: 700, vib: [26, 30], vol: 0.4 }); s.noise({ at: 0.9, dur: 0.55, f: [[0, 500], [0.5, 1600]], q: 1, vol: 0.5, attack: 0.2 }); }],
    mt_disco: [4.2, 0.34, 0, (s) => { for (let i = 0; i < 16; i++) { const at = i * 0.24; if (i % 2 === 0) drum(s, at, 0.6); else { tick(s, at, 0.35); } if (i % 4 === 2) clap(s, at, 0.4); s.tone({ at: at + 0.12, dur: 0.12, type: 'triangle', f: N([45, 45, 48, 45, 50, 50, 48, 43][i % 8] + (i % 2 ? 12 : 0)), vol: 0.4 }); } [[0, 69], [0.72, 72], [0.96, 74], [1.92, 76], [2.64, 74], [2.88, 72]].forEach(([at, n]) => { organ(s, at, n, 0.3, 0.18); organ(s, at, n - 5, 0.3, 0.12); }); }], mt_slide: [0.9, 0.24, 0.03, (s) => s.tone({ dur: 0.85, f: [[0, 1500], [0.82, 380]], vol: 0.8, env: [[0.06, 1], [0.7, 0.8], [0.84, 0]] })],
  };
}
