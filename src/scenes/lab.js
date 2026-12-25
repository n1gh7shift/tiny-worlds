// The Mad Science Lab: a round glass-domed laboratory on top of a hill, where any two potions make something happen.
//
//   Tap a potion: it buzzes over on its propeller and pours itself in. Tap another and the pair goes off. There
//   are 15 pairs (see EFFECTS) and 6 doubles (see DOUBLES). The chart on the wall lights a square for each pair
//   found; all 15 bring on the grand finale and then the chart starts again. Nothing is stored.
//
// Who is about: Professor Wobblewick and her tower of hair; Crumbs, a toaster who gets every errand wrong;
// Mrs Nibbs, a pot plant who eats the furniture; Nobody, who drank nothing but is invisible all the same;
// Doris the tortoise, who powers the lights; Bloop in the tank; the Gherkins, a choir; Great-Uncle Mortimer in
// the picture; and Mr Grumbold, who lives downstairs and would like some quiet.
//
// How a result cleans up after itself: nothing an effect does is ever kept. Every frame starts by setting `M`
// (what the potions are doing to the room) back to nothing, the running effect writes into it, and everything
// is then posed from scratch: its ordinary place first, M on top. When the effect stops, so does M.
// While a result is on, potions can still be tapped: the first one waits in the vessel, and the second makes the
// old result wind down (see `cut`) while it pours. Two more taps are remembered, any others just make a bottle hop.
//
// Built for a weak GPU without instancing, so nothing here is an InstancedMesh. Whatever moves is a skeleton of
// plain Object3Ds (`rig`, never rendered) carrying copies of parts. Each layer of parts is ONE mesh whose corners
// are moved on the CPU (see push); layers that only an effect needs are hidden the rest of the time.
//
// The camera goes round inside the room, so there is a wall behind everything from every side. `room` is all that
// turns upside down; `outside` (hills, town, clouds) stays where it is.
//
// Extra preset keys: `lamp` (0..1), `cloud`, `out` (tint of the hills), `fx` (tint of dust), `wall` (tint of walls).
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, paint, jitter, mergeGeometries,
  makeScheduler, disposeObject, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#1667c4', horizon: '#8fcdf0', el: 56, az: 62, discEl: 24, sun: '#fff0d2', sunI: 2.1, disc: '#fff7d6',
    hemiSky: '#f0f4ff', hemiGround: '#c09a90', hemiI: 1.5, stars: 0, glow: 0.3,
    lamp: 0, cloud: '#ffffff', out: '#ffffff', fx: '#ffffff', wall: '#ffffff',
  },
  sunset: {
    top: '#4a2c86', horizon: '#ff9a5c', el: 34, az: -70, discEl: 9, sun: '#ffab6a', sunI: 2.4, disc: '#ffe08a',
    hemiSky: '#ffb8c0', hemiGround: '#a8607a', hemiI: 1.6, stars: 0.1, glow: 0.9,
    lamp: 0.55, cloud: '#ff9a88', out: '#e89a90', fx: '#ffd8b8', wall: '#ffd8d0',
  },
  night: {
    top: '#03051e', horizon: '#1c2c6a', el: 72, az: -76, discEl: 15, sun: '#ffc890', sunI: 1.25, disc: '#f2f7ff',
    hemiSky: '#8a86f0', hemiGround: '#c86a78', hemiI: 1.25, stars: 1, glow: 0.14,
    lamp: 1, cloud: '#33447e', out: '#5668a8', fx: '#dcd8f4', wall: '#a8a0e0',
  },
};

const RAD = Math.PI / 180, HALF = Math.PI / 2;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const arc = (k) => Math.sin(clamp01(k) * Math.PI);
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const angle = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const spring = (k) => { k = clamp01(k); return k === 1 ? 1 : k === 0 ? 0 : 1 + Math.pow(2, -8 * k) * Math.sin((k * 7 - 0.75) * (TAU / 3)); };
const round = (deg, r) => [Math.sin(deg * RAD) * r, -Math.cos(deg * RAD) * r]; // 0 = straight ahead from the home camera, clockwise
const inward = (x, z) => Math.atan2(-x, -z);

const WALL = 27, SIDES = 16, BAYW = 2 * WALL * Math.tan(Math.PI / SIDES), SILL = 4.6, TOP = 13.4;
const BENCH = { z: -3, r: 11, y: 1.6, in: 9.5, out: 12.7, half: 60 };
const POT = { x: 0, y: 5.9, z: 0.4, r: 2.55, lip: 9.15 };     // the mixing vessel
const POTIONS = [ // [name, colour, light, angle along the bench, radius & height profile]
  { key: 'sl_red', c: '#ff2a55', l: '#ff9db4', a: -47, h: 2.9, p: [[0.55, 0], [1.05, 0.3], [1.28, 0.95], [1.08, 1.6], [0.5, 2.0], [0.36, 2.25], [0.36, 2.75], [0.52, 2.9]], seg: 10 },
  { key: 'sl_orange', c: '#ff7a0a', l: '#ffc27a', a: -28, h: 3.1, p: [[0.6, 0], [1.12, 0.35], [1.12, 0.85], [0.5, 1.3], [0.86, 1.65], [0.86, 2.1], [0.36, 2.5], [0.36, 2.95], [0.5, 3.1]], seg: 9 },
  { key: 'sl_yellow', c: '#ffdf1f', l: '#fff6a0', a: -9.5, h: 2.75, p: [[1.4, 0], [1.4, 1.75], [0.55, 2.05], [0.5, 2.6], [0.68, 2.75]], seg: 4 },
  { key: 'sl_green', c: '#2fd84a', l: '#b0f59a', a: 9.5, h: 2.9, p: [[0.95, 0], [1.42, 0.28], [1.46, 0.7], [0.95, 1.15], [0.42, 1.5], [0.32, 2.4], [0.6, 2.7], [0.6, 2.9]], seg: 11 },
  { key: 'sl_blue', c: '#1f92ff', l: '#a0dcff', a: 28, h: 3.5, p: [[0.72, 0], [0.8, 0.2], [0.8, 2.5], [0.52, 2.85], [0.52, 3.3], [0.72, 3.5]], seg: 8 },
  { key: 'sl_purple', c: '#a02ff5', l: '#dcb0ff', a: 47, h: 2.9, p: [[1.3, 0], [1.42, 0.2], [1.42, 1.5], [0.6, 2.0], [0.4, 2.3], [0.4, 2.7], [0.55, 2.9]], seg: 10, star: 0.62 },
];
const HOT = ['#ff2a55', '#ff7a0a', '#ffdf1f', '#2fd84a', '#1f92ff', '#a02ff5', '#ffffff'];
const COIL = { x: -0.4, z: -24.9 }, TANK = { x: -5.2, z: -13.2, r: 2.35 }, PLANT = { x: -10.4, z: -5.0 }, MEAL = { x: -14.6, z: -6.2 };
const MUD = { x: 11.0, z: -7.6, ry: -0.36 }, RUG = { x: 4.2, z: -13.2 }, TREAD = { x: 14.2, z: -1.6, ry: -0.75 }, BTN = { x: 8.1, z: -0.8 };
const NOTES = [0, 2, 4, 7, 4, 2, 5, 3, 1, 3, 6, 3, 0, 4, 7, 7], NOTES_SCALE = NOTES.map((i) => [60, 62, 64, 65, 67, 69, 71, 72][i]); // the glugaphone's tune
const pairId = (a, b) => { const i = Math.min(a, b), j = Math.max(a, b); return (i * (11 - i)) / 2 + (j - i - 1); }; // 0..14 in the order RO RY RG RB RP OY ...
const PAIRS = []; for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) PAIRS.push([i, j]);

export function create(ctx) {
  const { camera, controls, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group(), room = new THREE.Group(), outside = new THREE.Group(); group.add(room, outside);
  const rand = makeRand(4711), jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const UP = V(0, 1, 0), wp = V(), wq = V(), wr = V(), pc = new THREE.Color(), pd = new THREE.Color();

  // ---------------------------------------------------------- materials
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const floorMat = lam({ side: THREE.FrontSide }), wallMat = lam(), propMat = lam({ shadowSide: THREE.BackSide }), rigMat = lam(), outMat = lam();
  const glassMat = lam({ transparent: true, opacity: 0.12, depthWrite: false, side: THREE.FrontSide }), softMat = lam({ transparent: true, opacity: 0.62, depthWrite: false }), filmMat = lam({ transparent: true, opacity: 0.4, depthWrite: false, side: THREE.FrontSide });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true }), townMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const lit = [floorMat, wallMat, propMat, rigMat, glassMat, softMat, filmMat]; // what the light, and the potions, may tint

  // ---------------------------------------------------------- modelling helpers. Everything faces +z.
  const ico = (d) => (color, sx, sy = sx, sz = sx, x = 0, y = 0, z = 0) => prep(new THREE.IcosahedronGeometry(1, d), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const bit = ico(0), ball = ico(1);
  const gem = (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.OctahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const slab = (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.BoxGeometry(sx, sy, sz), C(color)).translate(x, y, z);
  function rod(color, r0, r1, a, b, sides = 5, open = true) {
    const p = V(...a), q = V(...b).sub(p), len = q.length();
    return prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), C(color)).translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, q.normalize())).translate(...a);
  }
  const bent = (color, r, pts, sides = 5) => pts.slice(1).map((p, i) => rod(color, r, r, pts[i], p, sides));
  function raw(pos, colour) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return colour ? paint(g, colour) : g;
  }
  const quad = (pos, a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  function lean(list) { // merge, and drop triangles without any area
    const g = Array.isArray(list) ? mergeGeometries(list.flat(3)) : list, p = g.attributes.position.array, keep = [];
    for (let i = 0; i < p.length; i += 9) {
      const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2], bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
      if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) > 1e-7) keep.push(i);
    }
    const out = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'color']) { const src = g.attributes[n].array, to = new Float32Array(keep.length * 9); keep.forEach((i, k) => { for (let q = 0; q < 9; q++) to[k * 9 + q] = src[i + q]; }); out.setAttribute(n, new THREE.BufferAttribute(to, 3)); }
    return out;
  }
  // Rings [radius, y] spun round the y axis; colour is a hex or fn(ring, angle). star: every other corner is pulled in.
  function lathe(pts, seg, color, amt = 0.03, off = 0, star = 1) {
    const pos = [], cols = [], P = (i, j) => { const a = ((j + off) / seg) * TAU, r = Math.max(pts[i][0], 0.0001) * (j % 2 ? star : 1); return [Math.sin(a) * r, pts[i][1], Math.cos(a) * r]; };
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < seg; j++) { quad(pos, P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)); const c = jit(typeof color === 'function' ? color(i, ((j + 0.5 + off) / seg) * TAU, j) : color, amt); cols.push(c, c); }
    return lean(raw(pos, (c, i) => cols[i]));
  }
  const place = (list, x, y, z, ry = 0) => { for (const g of list.flat(3)) g.rotateY(ry).translate(x, y, z); return list; };
  const mk = (geo, mat, cast = false, receive = false, parent = room) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; parent.add(m); return m; };
  const eye = (x, y, z, r, look = 0) => [ball('#ffffff', r, r * 1.12, r * 0.7, x, y, z), gem('#1c1430', r * 0.46, r * 0.6, r * 0.3, x + look, y, z + r * 0.62)];

  // ---------------------------------------------------------- the skeleton and its layers of parts
  const rig = new THREE.Object3D(), batches = [], layers = {};
  function layer(name, mat, cast = true, order = 0) { layers[name] = { name, mat, cast, order, mesh: null, on: true }; return name; }
  layer('main', rigMat); layer('glow', glowMat, false); layer('glass', glassMat, false, 3);
  for (const n of ['duck', 'jelly', 'foam', 'snow', 'sock', 'cloud', 'balls', 'pop', 'bird', 'hair', 'ooze']) layer(n, rigMat);
  layer('ballroom', glowMat, false); layer('bow', softMat, false, 2); layer('bubble', filmMat, false, 4); layer('twist', softMat, false, 4);
  const node = (parent = rig, x = 0, y = 0, z = 0) => { const o = new THREE.Object3D(); o.position.set(x, y, z); parent.add(o); return o; };
  function weld(geo) { // share corners with the same place and colour: flat shading comes from the pixels, so no normals are needed
    const P = geo.attributes.position, K = geo.attributes.color, seen = new Map(), pos = [], col = [], idx = [];
    for (let i = 0; i < P.count; i++) {
      const v = [P.getX(i), P.getY(i), P.getZ(i)], c = [K.getX(i), K.getY(i), K.getZ(i)], key = v.concat(c).map((q) => Math.round(q * 1e4)).join();
      if (!seen.has(key)) { seen.set(key, pos.length / 3); pos.push(...v); col.push(...c); }
      idx.push(seen.get(key));
    }
    geo.dispose();
    return { pos: new Float32Array(pos), col, idx, n: pos.length / 3 };
  }
  const batch = (geo, lay = 'main') => { const b = { ...weld(lean(Array.isArray(geo) ? geo : [geo])), lay, nodes: [], skin: null }; batches.push(b); return b; };
  function put(b, parent, x = 0, y = 0, z = 0, color = '#ffffff', s = null) { // hang a copy of a part on the skeleton; s stretches the part but not its children
    const o = node(parent, x, y, z); Object.assign(o.userData, { s, b, c: C(color), last: new Float32Array(15) }); b.nodes.push(o); return o;
  }
  const own = (geo, parent, x = 0, y = 0, z = 0, lay = 'main') => put(batch(geo, lay), parent, x, y, z); // a part used once
  const tintOf = (o, c) => { const { b, at } = o.userData, a = b.skin.geometry.attributes.color.array; for (let v = 0; v < b.n * 3; v += 3) { a[at + v] = b.col[v] * c.r; a[at + v + 1] = b.col[v + 1] * c.g; a[at + v + 2] = b.col[v + 2] * c.b; } };
  const recolour = (o, c) => { const l = o.userData.tone || (o.userData.tone = new THREE.Color(-1, 0, 0)); if (Math.abs(l.r - c.r) + Math.abs(l.g - c.g) + Math.abs(l.b - c.b) < 0.004) return; l.copy(c); tintOf(o, c); o.userData.b.skin.geometry.attributes.color.needsUpdate = true; };
  function buildSkins() {
    for (const L of Object.values(layers)) {
      const mine = batches.filter((b) => b.lay === L.name), total = mine.reduce((n, b) => n + b.n * b.nodes.length, 0), idx = [], g = new THREE.BufferGeometry(); let at = 0;
      if (!total) continue;
      if (total > 65535) throw new Error('lab: too many corners for 16-bit indices');
      for (const b of mine) for (const o of b.nodes) { o.userData.at = at * 3; for (const i of b.idx) idx.push(at + i); at += b.n; }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(total * 3), 3)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
      L.mesh = mk(g, L.mat, L.cast); L.mesh.frustumCulled = false; L.mesh.renderOrder = L.order; L.mesh.name = L.name;
      for (const b of mine) { b.skin = L.mesh; for (const o of b.nodes) tintOf(o, o.userData.c); }
    }
  }
  function push() {
    for (const { skin, pos, n, nodes } of batches) {
      if (!skin || !skin.visible) continue;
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
  const size = (o, k) => o.scale.setScalar(Math.max(k, TINY));
  const worldOf = (o, x, y, z, out) => o.localToWorld(out.set(x, y, z));
  const B = {
    limb: batch(rod('#ffffff', 0.24, 0.17, [0, 0, 0], [0, 1, 0], 6)), stick: batch(rod('#ffffff', 1, 1, [0, 0, 0], [0, 1, 0], 5, false)), bit: batch(bit('#ffffff', 1)), ball: batch(ball('#ffffff', 1)), slab: batch(slab('#ffffff', 1, 1, 1)),
    glove: batch([ball('#ffffff', 0.3, 0.34, 0.24), gem('#ffffff', 0.12, 0.26, 0.12, 0.26, 0.1, 0.06), lathe([[0.2, -0.42], [0.3, -0.5]], 6, '#e0e0e8')]),
    boot: batch([lathe([[0.3, 0.1], [0.27, 0.75], [0.34, 0.78]], 7, (i) => (i ? '#e8e8e8' : '#ffffff')), slab('#ffffff', 0.52, 0.34, 0.95, 0, 0.19, 0.16), slab('#4a3a5a', 0.58, 0.1, 1.02, 0, 0.05, 0.16)]),
    glowbit: batch(bit('#ffffff', 1), 'glow'), glowstick: batch(rod('#ffffff', 1, 1, [0, 0, 0], [0, 1, 0], 5, false), 'glow'),
  };

  // ---------------------------------------------------------- the room: floor, walls, windows, dome
  const still = [], walls = [], bright = [], floor = [];
  const WOOD = '#8a4f34', BRASS = '#e2a63a', CREAM = '#f6e6c8', PLUM = '#6f4a96', TEAL = '#1f8f94';
  {
    const S = 3, n = 10;
    for (let i = -n; i < n; i++) for (let j = -n; j < n; j++) { // tiles, cut off at the wall
      const c = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]].map(([a, b]) => { const x = a * S, z = b * S, r = Math.hypot(x, z), k = r > WALL + 0.6 ? (WALL + 0.6) / r : 1; return [x * k, 0, z * k]; });
      if (Math.min(...c.map((q) => Math.hypot(q[0], q[2]))) > WALL + 0.4) continue;
      const p = [], tone = jit((i + j) % 2 ? '#e8d3b4' : '#9a78b8', 0.05); quad(p, ...c); floor.push(raw(p, () => tone));
    }
    const p = [], cols = []; // a colour wheel painted round the vessel
    for (let k = 0; k < 24; k++) for (const [a, b, y] of [[0.01, 3.3, 0.03], [3.5, 6.2, 0.03], [6.2, 6.6, 0.034]]) { const u = (k / 24) * TAU, v = ((k + 1) / 24) * TAU, P = (r, q) => [POT.x + Math.sin(q) * r, y, POT.z + Math.cos(q) * r]; quad(p, P(a, u), P(b, u), P(b, v), P(a, v)); const c = b > 6.3 ? jit(CREAM) : a < 1 ? jit('#54386f') : jit(C(HOT[Math.floor(k / 4)]).lerp(C(CREAM), 0.28), 0.04); cols.push(c, c); }
    floor.push(lean(raw(p, (c, i) => cols[i])));
  }
  const bay = (i) => { const [x, z] = round((i * 360) / SIDES, WALL); return { x, z, ry: inward(x, z) }; };
  const onWall = (i, list, y = 0, off = 0) => { const b = bay(i); const n = V(-b.x, 0, -b.z).normalize().multiplyScalar(off); return place(list, b.x + n.x, y, b.z + n.z, b.ry); };
  const SOLID = new Set([1, 9, 15, 6, 12]), W2 = 3.55; // bays with no window in them
  for (let i = 0; i < SIDES; i++) {
    const L = [], tone = i % 2 ? '#74509c' : PLUM;
    L.push(slab(WOOD, BAYW + 0.1, SILL - 0.5, 0.5, 0, (SILL - 0.5) / 2, -0.2)); for (const u of [-3.4, 0, 3.4]) L.push(slab('#a1623e', 2.7, 2.6, 0.16, u, 2.1, 0.1), slab('#7a432c', 1.9, 1.8, 0.1, u, 2.1, 0.2));
    L.push(slab('#4f2c22', BAYW + 0.1, 0.5, 0.7, 0, 0.25, 0), slab(BRASS, BAYW + 0.2, 0.36, 0.9, 0, SILL - 0.32, 0));
    if (SOLID.has(i)) { const p = [], cols = []; for (let a = 0; a < 6; a++) for (let b = 0; b < 4; b++) { const x0 = -BAYW / 2 + (a / 6) * BAYW, x1 = x0 + BAYW / 6, y0 = SILL + (b / 4) * (TOP - SILL), y1 = y0 + (TOP - SILL) / 4; quad(p, [x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]); const c = jit((a + b) % 2 ? tone : '#7c58a4', 0.03); cols.push(c, c); } L.push(raw(p, (c, k) => cols[k])); }
    else {
      const w = (BAYW - W2 * 2) / 2; for (const s of [-1, 1]) L.push(slab(tone, w, TOP - SILL, 0.5, s * (W2 + w / 2), (TOP + SILL) / 2, -0.25), slab(CREAM, 0.32, TOP - SILL - 0.8, 0.8, s * W2, (TOP + SILL) / 2 - 0.4, 0));
      const p = []; for (const s of [-1, 1]) for (let k = 0; k < 3; k++) { const a = (k / 3) * HALF, b = ((k + 1) / 3) * HALF, P = (q) => [s * W2 * Math.cos(q), TOP - 2.4 + 2.2 * Math.sin(q), 0]; p.push(...P(a), ...P(b), s * W2, TOP + 0.1, 0); L.push(rod(CREAM, 0.2, 0.2, [s * W2 * Math.cos(a), TOP - 2.4 + 2.2 * Math.sin(a), 0.1], [s * W2 * Math.cos(b), TOP - 2.4 + 2.2 * Math.sin(b), 0.1], 4)); } p.push(-W2, TOP + 0.1, 0, W2, TOP + 0.1, 0, 0, TOP - 0.2, 0); L.push(raw(p, () => jit(tone, 0.02)));
      L.push(slab(CREAM, 0.24, TOP - SILL - 0.4, 0.4, 0, (TOP + SILL) / 2 - 0.2, 0), slab(CREAM, W2 * 2, 0.24, 0.4, 0, 8.2, 0), slab(CREAM, W2 * 2 + 0.6, 0.3, 1.1, 0, SILL + 0.05, 0.2));
    }
    L.push(slab('#5a3a80', BAYW + 0.3, 1.1, 1.1, 0, TOP + 0.6, 0.1), slab(BRASS, BAYW + 0.3, 0.26, 1.5, 0, TOP + 1.2, 0.15));
    walls.push(...onWall(i, L));
    { const a = ((i + 0.5) * 360) / SIDES, [x, z] = round(a, WALL / Math.cos(Math.PI / SIDES) - 0.2), ry = inward(x, z); walls.push(...place([slab('#8a5fb0', 1.3, TOP - 0.4, 0.9, 0, TOP / 2 + 0.1, 0), slab(BRASS, 1.6, 0.5, 1.2, 0, TOP - 0.2, 0.1), slab(BRASS, 1.6, 0.5, 1.2, 0, 0.6, 0.1)], x, 0, z, ry)); }
  }
  { // the dome: ribs and hoops, all sky between
    const ribs = [], D = (u) => [lerp(0, WALL + 0.8, Math.cos(u * HALF * 0.93)), TOP + 1.2 + Math.sin(u * HALF * 0.93) * 12.5], n = 4;
    for (let i = 0; i < SIDES; i++) { const a = ((i + 0.5) * 360) / SIDES, b = ((i + 1.5) * 360) / SIDES; for (let k = 0; k < n; k++) { const [r0, y0] = D(k / n), [r1, y1] = D((k + 1) / n), [x0, z0] = round(a, r0), [x1, z1] = round(a, r1); ribs.push(rod('#c98a2e', 0.24 - k * 0.03, 0.2 - k * 0.03, [x0, y0, z0], [x1, y1, z1], 4)); if (k) { const [x2, z2] = round(b, r0); ribs.push(rod('#c98a2e', 0.14, 0.14, [x0, y0, z0], [x2, y0, z2], 3)); } } }
    walls.push(...ribs);
  }

  // ---------------------------------------------------------- things on the walls that never move
  const pipe = (color, r, pts, sides = 6) => { const L = bent(color, r, pts, sides); for (const p of pts.slice(1, -1)) L.push(bit(color, r * 1.25, r * 1.25, r * 1.25, ...p)); return L; };
  { // pipework round the room, with gauges and little wheels
    for (const [r, y, c, from, to] of [[25.9, 5.6, '#e2574a', 20, 200], [25.6, 6.3, '#2fa8a0', -150, -60], [26, 5.5, '#e2a63a', -58, 12], [26, 6.1, '#5a8ad8', 60, 150]]) { const n = Math.round((to - from) / 11), pts = Array.from({ length: n + 1 }, (_, i) => { const [x, z] = round(from + ((to - from) * i) / n, r); return [x, y, z]; }); still.push(...bent(c, 0.2, pts, 5)); for (let i = 1; i < n; i += 3) still.push(bit(c, 0.34, 0.34, 0.34, ...pts[i])); for (const q of [pts[0], pts[n]]) still.push(rod(c, 0.2, 0.2, q, [q[0], SILL, q[2]], 5)); }
    const shelf = (i, y, seed) => { const L = [slab(WOOD, 8.6, 0.24, 1.5, 0, y, 0.7)]; let x = -4; const r2 = makeRand(seed); while (x < 3.8) { const w = 0.3 + r2() * 0.35, h = 1 + r2() * 0.7, k = r2(); if (k < 0.72) L.push(slab(['#e2574a', '#2fa8a0', '#f2b83a', '#5a8ad8', '#e87aa8', '#8ac85a'][Math.floor(r2() * 6)], w, h, 1, x + w / 2, y + 0.12 + h / 2, 0.6)); else if (k < 0.86) { L.push(lathe([[0.3, 0], [0.42, 0.4], [0.3, 0.8], [0.14, 1], [0.14, 1.3]], 6, ['#8af0c8', '#ffb8e0', '#ffe27a'][Math.floor(r2() * 3)]).translate(x + 0.5, y + 0.12, 0.7)); x += 0.7; } else x += 0.4; x += w + 0.04; } return L; };
    for (const [i, y] of [[6, 7.2], [6, 10], [12, 11.4]]) still.push(...onWall(i, shelf(i, y, i * 97 + Math.round(y * 10)), 0, 0.2));
  }

  // ---------------------------------------------------------- the bench: a long curved counter, with a drawer for each potion
  {
    const n = 20, p = [], cols = [], P = (k, r, y) => { const a = (-BENCH.half + (2 * BENCH.half * k) / n) * RAD; return [Math.sin(a) * r, y, BENCH.z + Math.cos(a) * r]; };
    const add = (a, b, c, d, col) => { quad(p, a, b, c, d); cols.push(col, col); };
    for (let k = 0; k < n; k++) {
      const y = BENCH.y, I = BENCH.in, O = BENCH.out, A = (r, h) => P(k, r, h), Z = (r, h) => P(k + 1, r, h), top = jit('#f2d9a8', 0.03), side = jit(k % 2 ? '#1f8f94' : '#25a0a0', 0.03);
      add(A(I, y), A(O, y), Z(O, y), Z(I, y), top); add(A(O, y), A(O, y - 0.32), Z(O, y - 0.32), Z(O, y), jit(BRASS, 0.04)); add(A(O - 0.25, y - 0.3), A(O - 0.25, 0), Z(O - 0.25, 0), Z(O - 0.25, y - 0.3), side); add(Z(I, y), Z(I, 0), A(I, 0), A(I, y), side);
    }
    for (const k of [0, n]) { const q = []; quad(q, P(k, BENCH.in, 0), P(k, BENCH.out - 0.2, 0), P(k, BENCH.out - 0.2, BENCH.y), P(k, BENCH.in, BENCH.y)); still.push(raw(q, () => C(TEAL))); }
    still.push(raw(p, (c, i) => cols[i]));
    POTIONS.forEach((o, i) => { // a coaster and a drawer in its own colour
      const a = o.a * RAD, x = Math.sin(a) * BENCH.r, z = BENCH.z + Math.cos(a) * BENCH.r, f = BENCH.out - 0.18; o.x = x; o.z = z; o.i = i;
      still.push(lathe([[1.55, 0], [1.55, 0.1], [0.01, 0.1]], 14, (r) => (r ? C(o.c).multiplyScalar(0.62) : CREAM)).translate(x, BENCH.y, z), ...place([slab(C(o.c).lerp(C('#fff'), 0.12), 2.2, 0.85, 0.14, 0, 0.72, 0), rod(BRASS, 0.16, 0.2, [0, 0.72, 0.05], [0, 0.72, 0.26], 6, false)], Math.sin(a) * f, 0, BENCH.z + Math.cos(a) * f, a));
    });
  }

  // ---------------------------------------------------------- the mixing vessel
  still.push(...place([lathe([[2.7, 0], [2.7, 0.5], [2.2, 0.7], [2.0, 1.6], [2.3, 1.8], [2.3, 2.1], [0.01, 2.1]], 12, (i) => ['#5a3a80', BRASS, '#7a4fa0', '#7a4fa0', BRASS, '#5a3a80'][i]),
    ...[0, 1, 2, 3].map((k) => { const a = (k / 4) * TAU + TAU / 8, s = Math.sin(a), c = Math.cos(a); return [rod(BRASS, 0.26, 0.2, [s * 1.9, 2, c * 1.9], [s * 2.75, 4.4, c * 2.75], 5), rod(BRASS, 0.2, 0.2, [s * 2.75, 4.4, c * 2.75], [s * 2.62, 6.3, c * 2.62], 5), bit(BRASS, 0.32, 0.32, 0.32, s * 2.62, 6.35, c * 2.62)]; }),
    rod('#c86a4a', 0.5, 0.35, [0, 2.1, 0], [0, 3.6, 0], 8), bit('#ff8a3a', 0.5, 0.35, 0.5, 0, 3.05, 0)], POT.x, 0, POT.z));
  const pot = node(rig, POT.x, POT.y, POT.z), potIn = node(pot);
  const globe = [[0.9, -2.45], [1.9, -1.7], [2.5, -0.6], [2.5, 0.5], [2.0, 1.55], [1.05, 2.3], [0.85, 2.8], [1.25, 3.25]];
  own(lathe(globe, 14, '#dff4ff', 0.02), pot, 0, 0, 0, 'glass'); own([lathe([[1.22, 3.1], [1.42, 3.2], [1.42, 3.36], [1.2, 3.4]], 14, BRASS), lathe([[0.95, 2.1], [1.12, 2.2], [0.95, 2.36]], 12, BRASS)], pot);
  const LQ = 14, potLiquid = own(lathe([[0.01, -2.4], [0.85, -2.36], [1.8, -1.66], [2.38, -0.6], [2.38, 0.35], [2.1, 0.95], [0.01, 1.02]], LQ, '#ffffff', 0.05), potIn, 0, 0, 0, 'glow');
  const potLamps = [-1, 1].map((s) => { const n = node(pot, s * 2.6, 2.3, 0); own([rod(BRASS, 0.12, 0.12, [-s * 1.3, 0.45, 0], [0, -0.75, 0], 4), lathe([[0.3, -0.8], [0.62, -0.6], [0.4, -0.5]], 8, BRASS)], n); const g = own(ball('#ffffff', 0.68), n, 0, 0.06, 0, 'glow'); return { n, g }; });
  const potBubbles = Array.from({ length: 12 }, (_, i) => ({ i, o: put(B.glowbit, pot), a: rand() * TAU, s: 0.16 + rand() * 0.2, v: 0.5 + rand() * 0.7, k: rand() }));

  // ---------------------------------------------------------- the potions. Each has a propeller in its stopper.
  const glassy = (o) => lathe(o.p, o.seg, '#f4fbff', 0.02, o.seg === 4 ? 0.5 : 0, o.star || 1);
  const propGeo = [slab('#ffffff', 1.5, 0.07, 0.26), bit('#ffd23a', 0.14, 0.14, 0.14)]; B.prop = batch(propGeo);
  const potions = POTIONS.map((o, i) => {
    const n = node(rig, o.x, BENCH.y + 0.1, o.z), tilt = node(n), b = { ...o, n, tilt, f: -1, side: -1, again: 0, hop: 0, spin: 0, wob: 0, from: V(), bubbles: [] };
    n.rotation.order = 'YXZ'; n.rotation.y = o.a * RAD * 0.6;
    const wide = (y) => { let r = o.p[0][0]; for (let k = 1; k < o.p.length; k++) if (y <= o.p[k][1]) { const [r0, y0] = o.p[k - 1], [r1, y1] = o.p[k]; r = lerp(r0, r1, (y - y0) / (y1 - y0 || 1)); break; } return r; };
    const full = o.h * 0.68, cut = [...o.p.filter((q) => q[1] < full - 0.1), [wide(full), full]], inner = [[0.01, 0.08], ...cut.map(([r, y]) => [r * 0.9 - 0.02, y * 0.96 + 0.08])], last = inner[inner.length - 1];
    own(lathe([...inner, [0.01, last[1] + 0.05]], o.seg, (k, a, j) => C(o.c).lerp(C(o.l), (k === inner.length - 1 ? 0.5 : (k / inner.length) * 0.3) + (j % 2) * 0.07), 0.05, o.seg === 4 ? 0.5 : 0, o.star || 1), tilt, 0, 0, 0, 'glow');
    own(glassy(o), tilt, 0, 0, 0, 'glass');
    const neck = o.p[o.p.length - 1][0]; own([lathe([[neck * 0.98, o.h - 0.16], [neck * 1.18, o.h - 0.08], [neck * 1.18, o.h + 0.08], [neck * 0.6, o.h + 0.12]], 8, C(o.c).multiplyScalar(0.75)), lathe([[neck * 0.7, o.h], [neck * 0.8, o.h + 0.34], [0.01, o.h + 0.4]], 7, '#c98a5a'), rod(BRASS, 0.05, 0.05, [0, o.h + 0.35, 0], [0, o.h + 0.72, 0], 4)], tilt);
    b.prop = put(B.prop, tilt, 0, o.h + 0.72, 0, o.l); b.stream = put(B.glowstick, rig, 0, 0, 0, o.c, [0.17, 1, 0.17]);
    b.wide = wide; b.level = last[1]; const count = [6, 4, 4, 3, 5, 6][i]; for (let k = 0; k < count; k++) b.bubbles.push({ k, o: put(B.glowbit, tilt, 0, 0, 0, o.l), a: rand() * TAU, p: k / count });
    return b;
  });

  // ---------------------------------------------------------- Professor Wobblewick: tangerine overalls, turquoise gloves, and a hairdo with things in it
  const actors = []; // whoever and whatever the potions can throw about: { n, x, y, z, ry, i, ... }
  const actor = (n, o = {}) => { n.rotation.order = 'YXZ'; const a = { n, i: actors.length, heads: [], x: n.position.x, y: n.position.y, z: n.position.z, ry: n.rotation.y, lift: 3, big: 1, ...o }; actors.push(a); return a; };
  const prof = { root: node(rig, -4.7, 0, 0.6), arm: [], hand: [], leg: [], boot: [], lag: 0, lagV: 0, act: 0, say: 0, look: 0 };
  {
    const P = prof, S = '#ff8420', SK = '#7a4a30';
    P.hips = node(P.root, 0, 1.75, 0); own([lathe([[0.62, -0.35], [0.98, 0.1], [0.92, 0.6], [0.7, 1.25], [0.62, 1.6], [0.25, 1.85]], 9, (i) => (i === 1 ? '#f2701a' : S)), lathe([[0.97, 0.36], [1.02, 0.46], [0.94, 0.6]], 9, '#2f7a8a'), slab(BRASS, 0.34, 0.26, 0.12, 0, 0.47, 0.95), slab('#ffb04a', 0.6, 0.5, 0.1, 0.02, 1.02, 0.76), rod('#ff4a7a', 0.05, 0.05, [-0.15, 1.1, 0.84], [-0.18, 1.5, 0.84], 4), rod('#2fa8a0', 0.05, 0.05, [0.06, 1.1, 0.84], [0.08, 1.42, 0.84], 4), lathe([[0.34, 1.72], [0.46, 1.84], [0.3, 1.96]], 8, '#ffe27a')], P.hips);
    P.head = node(P.hips, 0, 1.95, 0); own([lathe([[0.2, -0.12], [0.62, 0.14], [0.76, 0.55], [0.66, 1.0], [0.01, 1.2]], 9, SK), gem('#8f5a3c', 0.13, 0.13, 0.2, 0, 0.42, 0.78), ball('#8f5a3c', 0.13, 0.18, 0.1, -0.74, 0.5, 0), ball('#8f5a3c', 0.13, 0.18, 0.1, 0.74, 0.5, 0), gem('#ffd23a', 0.08, 0.16, 0.08, -0.8, 0.22, 0), gem('#ffd23a', 0.08, 0.16, 0.08, 0.8, 0.22, 0), raw([-0.26, 0.24, 0.66, 0.26, 0.24, 0.66, 0, 0.02, 0.58], () => C('#ffffff'))], P.head);
    P.specs = node(P.head, 0, 0.6, 0.62); own([-1, 1].flatMap((s) => [prep(new THREE.TorusGeometry(0.33, 0.07, 4, 10), C('#ff5aa8')).translate(s * 0.36, 0, 0.08), rod('#ffffff', 0.3, 0.3, [s * 0.36, 0, 0], [s * 0.36, 0, 0.06], 9, false)]), P.specs); P.pupils = [-1, 1].map((s) => put(B.bit, P.specs, s * 0.36, 0, 0.1, '#1c1430', [0.12, 0.15, 0.05]));
    P.hair = [0, 1, 2].reduce((l, k) => { l.push(node(k ? l[k - 1] : P.head, 0, k ? 0.62 : 0.98, k ? 0 : -0.08)); return l; }, []);
    const H = ['#38d0b0', '#2ab89c'], roll = (r, h) => lathe([[r * 0.8, 0], [r, h * 0.3], [r, h * 0.62], [r * 0.72, h]], 9, (i, a, j) => H[(i + j) % 2]);
    own([roll(0.92, 0.74), ball(H[1], 0.6, 0.5, 0.5, -0.4, 0.05, -0.3), ball(H[1], 0.6, 0.5, 0.5, 0.4, 0.05, -0.3)], P.hair[0]); own([roll(0.78, 0.74), rod('#ffd23a', 0.06, 0.06, [-0.9, 0.1, 0.3], [0.8, 0.6, 0.35], 5), gem('#ff5aa8', 0.08, 0.1, 0.08, -0.96, 0.08, 0.3)], P.hair[1]); own([roll(0.6, 0.62), ball(H[0], 0.36, 0.3, 0.36, 0, 0.7, 0), rod('#d8d8e8', 0.04, 0.04, [0.3, 0.3, 0], [0.95, 0.75, 0.1], 4), ball('#d8d8e8', 0.16, 0.08, 0.22, 1.02, 0.8, 0.1)], P.hair[2]);
    P.bird = node(P.hair[2], 0, 0.92, 0); own([ball('#ffe23a', 0.26, 0.24, 0.3, 0, 0.18, 0), ball('#ffe23a', 0.18, 0.18, 0.18, 0, 0.46, 0.1), gem('#ff7a2e', 0.07, 0.05, 0.14, 0, 0.44, 0.3), gem('#1c1430', 0.04, 0.05, 0.04, -0.1, 0.52, 0.22), gem('#1c1430', 0.04, 0.05, 0.04, 0.1, 0.52, 0.22)], P.bird);
    for (const s of [-1, 1]) { P.arm.push(put(B.limb, P.hips, 0, 0, 0, S, [1, 1, 1])); P.hand.push(put(B.glove, P.hips, 0, 0, 0, '#25c4d8', [s, 1, 1])); P.leg.push(put(B.limb, P.root, 0, 0, 0, S, [1.35, 1, 1.35])); P.boot.push(put(B.boot, P.root, s * 0.42, 0, 0, s < 0 ? '#ff5aa8' : '#ffd23a')); }
    P.ladle = node(P.hips); own([rod('#c98a5a', 0.07, 0.07, [0, -0.5, 0], [0, 2.4, 0], 5), ball('#ffd23a', 0.3, 0.18, 0.3, 0, 2.5, 0.06)], P.ladle);
    P.a = actor(P.root, { heads: [P.head], who: 'prof', lift: 4.2, jelly: 0, bub: 0, walk: 0 });
  }
  // ---------------------------------------------------------- Crumbs, a toaster on a wheel
  const bot = { root: node(rig, 6.4, 0, -4.4), arm: [], hand: [], toast: [], t: 0, item: 0, pop: 0, spin: 0, x: 6.4, z: -4.4, ry: 0, umb: 0 };
  {
    const b = bot, T = '#58c8e8', D = '#2f8ab0';
    b.wheel = node(b.root, 0, 0.85, 0); own([lathe([[0.5, -0.22], [0.85, -0.26], [0.85, 0.26], [0.5, 0.22]], 12, (i, a, j) => (i === 1 ? (j % 2 ? '#3a3050' : '#5a4a70') : '#ffb02e')).rotateZ(HALF), ...[0, 1, 2].map((k) => slab('#fff0d8', 0.2, 1.1, 0.2).rotateX((k / 3) * Math.PI))], b.wheel);
    b.body = node(b.root, 0, 2.5, 0); own([rod(BRASS, 0.13, 0.13, [-0.42, -1.65, 0], [-0.42, -0.5, 0], 5), rod(BRASS, 0.13, 0.13, [0.42, -1.65, 0], [0.42, -0.5, 0], 5), slab(BRASS, 1.2, 0.2, 0.5, 0, -0.55, 0), slab(BRASS, 0.7, 0.16, 0.7, 0, -0.35, 0)], b.body);
    b.head = node(b.body, 0, -0.2, 0); const prof2 = [[-1.35, 0], [-1.5, 0.25], [-1.5, 1.45], [-1.25, 1.85], [1.25, 1.85], [1.5, 1.45], [1.5, 0.25], [1.35, 0]], p = [], z = 0.78; prof2.forEach(([x, y], i) => { const [u, v] = prof2[(i + 1) % 8]; quad(p, [x, y, -z], [x, y, z], [u, v, z], [u, v, -z]); }); for (const s of [-z, z]) for (let i = 1; i < 7; i++) p.push(...prof2[0], s, ...prof2[i], s, ...prof2[i + 1], s);
    own([raw(p, (c) => (c.y > 1.8 ? C('#8fe0f4') : c.y < 0.1 ? C(D) : C(T))), slab('#24405a', 2.0, 0.08, 0.24, 0, 1.87, 0.32), slab('#24405a', 2.0, 0.08, 0.24, 0, 1.87, -0.32), slab('#fff0d8', 2.5, 1.3, 0.06, 0, 0.88, 0.8), slab(D, 1.0, 0.08, 0.06, 0, 0.42, 0.85), slab(D, 0.9, 0.08, 0.06, 0, 0.56, 0.85), slab('#e2574a', 0.26, 0.2, 0.5, 1.62, 1.1, 0), rod(BRASS, 0.04, 0.04, [-0.9, 1.8, -0.5], [-1.2, 2.7, -0.6], 4), ball('#ff5aa8', 0.16, 0.16, 0.16, -1.2, 2.78, -0.6)], b.head);
    b.eyes = [-1, 1].map((s) => { const e = node(b.head, s * 0.58, 1.08, 0.84); own([rod('#ffffff', 0.4, 0.4, [0, 0, 0], [0, 0, 0.08], 9, false)], e); return { e, p: put(B.bit, e, 0, 0, 0.1, '#1c1430', [0.17, 0.2, 0.06]) }; });
    b.toast = [-0.32, 0.32].map((dz) => { const n = node(b.head, 0, 1.3, dz); own([slab('#e8a84a', 1.35, 1.2, 0.16), slab('#ffdf9a', 1.12, 0.98, 0.18), ball('#e8a84a', 0.42, 0.26, 0.08, -0.32, 0.58, 0), ball('#e8a84a', 0.42, 0.26, 0.08, 0.32, 0.58, 0)], n); return n; });
    for (const s of [-1, 1]) b.arm.push(put(B.limb, b.head, 0, 0, 0, '#ffb02e', [0.62, 1, 0.62])); b.hand = [own([ball('#e2574a', 0.42, 0.5, 0.3), ball('#e2574a', 0.18, 0.28, 0.2, 0.36, 0, 0.05), slab('#fff0d8', 0.62, 0.2, 0.44, 0, -0.42, 0)], b.head), own([rod('#c98a5a', 0.08, 0.08, [0, -0.3, 0], [0, 0.6, 0], 5), lathe([[0.5, 0.95], [0.46, 0.75], [0.1, 0.55]], 9, '#e2574a')], b.head)];
    b.umbrella = node(b.head); own([rod('#ffffff', 0.05, 0.05, [0, -0.2, 0], [0, 2.4, 0], 4), lathe([[1.9, 1.7], [1.1, 2.2], [0.01, 2.4]], 8, (i, a, j) => (j % 2 ? '#ff5aa8' : '#fff0d8'))], b.umbrella); size(b.umbrella, 0);
    b.a = actor(b.root, { heads: [b.head], who: 'bot', lift: 5.5, jelly: 1, bub: 3, walk: 1 });
  }
  // what Crumbs fetches, and what the Muddler turns out
  const THINGS = {
    fish: [ball('#5aa8f0', 0.3, 0.46, 0.8), raw([0, 0, -0.7, 0, 0.5, -1.25, 0, -0.5, -1.25], () => C('#3a80d0')), gem('#ffffff', 0.34, 0.14, 0.14, 0, 0.12, 0.5), gem('#1c1430', 0.37, 0.07, 0.07, 0, 0.12, 0.54)],
    boot: [lathe([[0.36, -0.2], [0.3, 0.6], [0.4, 0.66]], 7, '#e2574a').translate(0, 0, -0.2), slab('#e2574a', 0.6, 0.42, 1.1, 0, -0.35, 0.08), slab('#3a3050', 0.66, 0.12, 1.18, 0, -0.58, 0.08)],
    cactus: [lathe([[0.4, -0.6], [0.52, -0.1], [0.01, -0.1]], 7, '#e8804a'), lathe([[0.3, -0.1], [0.4, 0.3], [0.3, 0.75], [0.01, 0.9]], 7, '#4ab85a'), gem('#ff5aa8', 0.2, 0.16, 0.2, 0, 0.95, 0)],
    cake: [lathe([[0.36, -0.55], [0.54, 0], [0.01, 0]], 8, '#5ac8d8'), lathe([[0.62, 0], [0.5, 0.34], [0.2, 0.62], [0.01, 0.7]], 8, '#ff9ac8'), bit('#e2203a', 0.16, 0.16, 0.16, 0, 0.78, 0)],
    banana: [...bent('#ffe23a', 0.24, [[-0.75, 0.35, 0], [-0.4, -0.12, 0], [0.2, -0.22, 0], [0.7, 0.18, 0]], 5), bit('#6a4a2a', 0.13, 0.13, 0.13, 0.76, 0.28, 0), bit('#6a4a2a', 0.13, 0.13, 0.13, -0.8, 0.42, 0)],
    egg: [lathe([[0.01, -0.6], [0.4, -0.42], [0.54, -0.05], [0.4, 0.42], [0.01, 0.75]], 8, (i, a, j) => ((i + j) % 3 ? '#fff6e0' : '#ff8ab0'))],
    teapot: [lathe([[0.3, -0.5], [0.62, -0.1], [0.5, 0.32], [0.01, 0.42]], 8, (i, a, j) => (j % 2 ? '#8a5ad0' : '#a87ae8')), rod('#8a5ad0', 0.14, 0.09, [0.45, -0.1, 0], [0.98, 0.36, 0], 5), bit('#ffd23a', 0.12, 0.12, 0.12, 0, 0.5, 0), ...bent('#8a5ad0', 0.07, [[-0.5, 0.2, 0], [-0.95, 0.1, 0], [-0.55, -0.3, 0]], 4)],
    hat: [lathe([[0.85, -0.3], [0.5, -0.28], [0.46, 0.4], [0.01, 0.45]], 9, (i) => (i ? '#3a3050' : '#4a3f66')), lathe([[0.5, -0.24], [0.49, -0.05]], 9, '#ffb02e')],
  };
  const TB = {}; for (const k in THINGS) TB[k] = batch(THINGS[k]);
  const FETCH = ['fish', 'cactus', 'boot', 'cake', 'hat', 'teapot']; bot.carry = FETCH.map((k) => { const n = put(TB[k], bot.head); size(n, 0); return n; });

  // ---------------------------------------------------------- Mrs Nibbs, a pot plant with false teeth
  const nib = { root: node(rig, PLANT.x, 0, PLANT.z), seg: [], leaf: [], jaw: 0, chew: 0, bulge: -1, hunger: 9, t: -1 };
  {
    const n = nib; n.root.rotation.y = 0.35;
    own([lathe([[1.0, 0.25], [1.5, 0.45], [1.95, 1.5], [2.05, 2.05], [1.85, 2.1], [1.75, 1.75], [0.01, 1.7]], 12, (i, a, j) => (i === 5 ? '#6a4030' : i > 2 ? '#fff0d8' : j % 2 ? '#ff7ab0' : '#fff0d8')), lathe([[1.9, 0], [2.4, 0.22], [1.6, 0.28], [0.9, 0.3]], 12, (i, a, j) => (i === 1 ? '#fff0d8' : '#ff7ab0')), ...bent('#ff7ab0', 0.2, [[1.85, 1.7, 0], [2.75, 1.6, 0], [2.7, 0.8, 0], [1.6, 0.7, 0]], 5)], n.root);
    let p = node(n.root, 0, 1.6, 0); for (let k = 0; k < 6; k++) { put(B.limb, p, 0, 0, 0, k % 2 ? '#3aa858' : '#46bc64', [2.1 - k * 0.1, 0.86, 2.1 - k * 0.1]); n.seg.push(p); p = node(p, 0, 0.82, 0); }
    n.head = node(n.seg[5], 0, 0.95, 0); const jawG = (up) => { const pts = [], cols = [], S = 9, R0 = 1.25; for (let i = 0; i < 3; i++) for (let j = 0; j < S; j++) { const P = (a, b) => { const th = (a / 3) * HALF * 0.98, ph = (b / S) * TAU, r = Math.cos(th) * R0; return [Math.sin(ph) * r, up * Math.sin(th) * (up > 0 ? 1.0 : 0.72), Math.cos(ph) * r * 1.2 + 0.35]; }; quad(pts, P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)); const c = jit(up > 0 ? ['#2f9fa8', '#35b0b4', '#48c4c0'][i] : '#8fdcc8', 0.04); cols.push(c, c); } const L = [raw(pts, (c, i) => cols[i]), rod('#d8486a', 1.2, 1.2, [0, 0, 0], [0, 0.02, 0], 9, false).scale(1, 1, 1.18).translate(0, up * 0.03, 0.35)]; for (let k = 0; k < 6; k++) { const a = -1.15 + k * 0.46; L.push(slab('#fffbe8', 0.34, 0.3, 0.16, 0, -up * 0.12, 0).rotateY(a).translate(Math.sin(a) * 1.12, 0, Math.cos(a) * 1.34 + 0.35)); } return L; };
    n.lower = node(n.head, 0, 0, -0.5); own(jawG(-1).map((g) => g.translate(0, 0, 0.5)), n.lower); n.upper = node(n.head, 0, 0.04, -0.5); own([...jawG(1).map((g) => g.translate(0, 0, 0.5)), ...[-1, 1].flatMap((s) => [...eye(s * 0.5, 1.12, 1.28, 0.34, s * -0.05), gem('#7a3aa8', 0.42, 0.08, 0.2, s * 0.5, 1.5, 1.32).rotateZ(s * -0.1), ...[0, 1, 2].map((k) => rod('#3a2050', 0.03, 0.01, [s * (0.4 + k * 0.14), 1.5, 1.45], [s * (0.46 + k * 0.22), 1.76, 1.6], 3))])], n.upper);
    B.petal = batch(raw([0, 0, 0, 0.42, 0.75, 0.12, 0, 1.5, 0, 0, 0, 0, 0, 1.5, 0, -0.42, 0.75, 0.12], () => C('#ffffff'))); for (let k = 0; k < 11; k++) { const o = put(B.petal, n.head, 0, 0.1, -0.35, k % 2 ? '#ff8a3a' : '#ffb84a', [1.15, 1.25, 1]); o.rotation.z = (k / 11) * TAU; o.position.set(-Math.sin(o.rotation.z) * 0.7, 0.1 + Math.cos(o.rotation.z) * 0.6, -0.5); }
    B.leaf = batch(raw([0, 0, 0, 0.6, 0.12, 1.1, 0, 0.32, 1.2, 0, 0, 0, 0, 0.32, 1.2, -0.6, 0.12, 1.1, 0.6, 0.12, 1.1, 0, 0.0, 2.5, 0, 0.32, 1.2, 0, 0.32, 1.2, 0, 0, 2.5, -0.6, 0.12, 1.1], () => C('#ffffff'))); n.leaf = [[1, HALF], [1, -HALF], [3, HALF + 0.4], [3, -HALF - 0.4], [0, Math.PI]].map(([k, ry], i) => { const o = put(B.leaf, n.seg[k], 0, 0.3, 0, i % 2 ? '#3fae5c' : '#58c870', [1.1, 1, 1.05]); o.rotation.order = 'YXZ'; o.rotation.y = ry; return o; });
    n.a = actor(n.root, { heads: [n.head], who: 'plant', lift: 2.4 });
  }
  const MEALS = [[lathe([[0.9, 2.0], [1.0, 2.2], [0.9, 2.4], [0.01, 2.5]], 10, '#e2574a'), ...[0, 1, 2, 3].map((k) => rod(WOOD, 0.13, 0.1, [Math.sin(k * HALF + 0.8) * 0.9, 0, Math.cos(k * HALF + 0.8) * 0.9], [Math.sin(k * HALF + 0.8) * 0.5, 2.05, Math.cos(k * HALF + 0.8) * 0.5], 5))],
    [slab('#8a5ad0', 2.1, 0.7, 1.7, 0, 0.95, 0), slab('#a87ae8', 1.5, 0.35, 1.4, 0, 1.45, 0.1), slab('#8a5ad0', 2.1, 2.1, 0.5, 0, 1.9, -0.75), ...[-1, 1].flatMap((s) => [slab('#7a4ac0', 0.45, 1.3, 1.8, s * 1.05, 1.25, 0), rod(WOOD, 0.12, 0.1, [s * 0.8, 0.6, 0.6], [s * 0.85, 0, 0.7], 4), rod(WOOD, 0.12, 0.1, [s * 0.8, 0.6, -0.6], [s * 0.85, 0, -0.7], 4)])],
    [lathe([[0.7, 0], [0.7, 0.16], [0.12, 0.2], [0.12, 2.3], [0.01, 2.3]], 8, BRASS), lathe([[1.1, 2.0], [0.55, 3.1], [0.01, 3.1]], 10, (i, a, j) => (j % 2 ? '#ffe27a' : '#ff9a5a'))]];
  const meal = { n: node(rig, MEAL.x, 0, MEAL.z), kinds: [], kind: 0, phase: 'sit', t: 0 }; meal.kinds = MEALS.map((g, i) => { const o = own(g, meal.n); size(o, i ? 0 : 1); return o; }); meal.a = actor(meal.n, { loose: 1, lift: 4.6, bub: 4 });

  // ---------------------------------------------------------- Nobody: a hat, a moustache, a bow tie, gloves, boots and a broom
  const nob = { root: node(rig, 0, 0, 0), a0: 200, trick: 0 };
  {
    const n = nob; n.body = node(n.root, 0, 3.0, 0); n.hat = node(n.body, 0, 1.75, 0); own([lathe([[1.0, 0], [1.02, 0.1], [0.62, 0.12], [0.6, 0.55], [0.01, 0.6]], 10, (i) => (i > 1 ? '#f2d98a' : '#ffe9a8')), lathe([[0.64, 0.14], [0.63, 0.34]], 10, '#e2574a')], n.hat);
    n.face = node(n.body, 0, 1.05, 0.5); own([...[-1, 1].flatMap((s) => [gem('#5a3420', 0.34, 0.14, 0.12, s * 0.28, 0, 0), gem('#5a3420', 0.2, 0.1, 0.1, s * 0.62, 0.1, -0.02), gem('#5a3420', 0.2, 0.05, 0.07, s * 0.3, 0.72, 0)])], n.face); n.tie = own([gem('#ff5aa8', 0.34, 0.24, 0.12, -0.3, 0.32, 0.4), gem('#ff5aa8', 0.34, 0.24, 0.12, 0.3, 0.32, 0.4), bit('#ffd23a', 0.12, 0.12, 0.12, 0, 0.32, 0.44), bit('#ffd23a', 0.08, 0.08, 0.06, 0, -0.2, 0.5), bit('#ffd23a', 0.08, 0.08, 0.06, 0, -0.7, 0.5)], n.body);
    n.hand = [-1, 1].map((s) => put(B.glove, n.body, 0, 0, 0, '#ffffff', [s, 1, 1])); n.boot = [-1, 1].map((s) => put(B.boot, n.root, s * 0.42, 0, 0, '#8a4a2c', [1.05, 0.9, 1.1])); n.broom = node(n.body); own([rod('#c98a5a', 0.07, 0.07, [0, 0, 0], [0, 3.6, 0], 5), lathe([[0.5, -0.7], [0.3, 0.1], [0.1, 0.2]], 7, '#f2c84a')], n.broom);
    n.a = actor(n.root, { heads: [n.hat, n.face], who: 'nob', lift: 4, bub: 5, walk: 2 });
  }

  // ---------------------------------------------------------- Doris the tortoise on her treadmill, and the bulb she keeps going
  const dor = { root: node(rig, TREAD.x, 0, TREAD.z), leg: [], turbo: 0, step: 0, belt: [] };
  still.push(...place([slab('#3a3050', 2.6, 0.5, 5.2, 0, 0.9, 0), slab('#5a4a70', 0.3, 0.7, 5.6, -1.45, 0.9, 0), slab('#5a4a70', 0.3, 0.7, 5.6, 1.45, 0.9, 0), ...[[-1.4, -2.2], [1.4, -2.2], [-1.4, 2.2], [1.4, 2.2]].map(([x, z]) => slab(BRASS, 0.4, 0.7, 0.4, x, 0.35, z)), rod(BRASS, 0.12, 0.12, [-1.45, 1.1, 2.2], [-1.45, 4.1, 2.9], 5), rod(BRASS, 0.12, 0.12, [1.45, 1.1, 2.2], [1.45, 4.1, 2.9], 5), slab('#2fa8a0', 3.2, 0.9, 0.3, 0, 4.2, 2.95), rod('#e2574a', 0.09, 0.09, [1.5, 0.9, -1], [2.7, 0.2, -1.4], 4), rod(BRASS, 0.5, 0.4, [2.9, 0, -1.6], [2.9, 0.5, -1.6], 8, false), rod(BRASS, 0.12, 0.12, [2.9, 0.5, -1.6], [2.9, 4.6, -1.6], 5), lathe([[0.4, 4.5], [0.55, 4.7], [0.42, 5.0]], 8, BRASS).translate(2.9, 0, -1.6)], TREAD.x, 0, TREAD.z, TREAD.ry));
  {
    const d = dor; d.root.rotation.y = TREAD.ry; for (let k = 0; k < 6; k++) d.belt.push(put(B.slab, d.root, 0, 1.17, 0, '#8a7aa8', [2.3, 0.04, 0.16]));
    d.n = node(d.root, 0, 1.18, -0.2); d.body = node(d.n, 0, 0.75, 0); own([lathe([[1.15, 0.1], [1.2, 0.35], [0.85, 0.95], [0.4, 1.25], [0.01, 1.3]], 9, (i, a, j) => (i === 0 ? '#e8d08a' : (i + j) % 2 ? '#c8703a' : '#e09048')).scale(1, 1, 1.2), lathe([[0.01, -0.05], [0.95, 0], [1.15, 0.12]], 9, '#d8c888').scale(1, 1, 1.2)], d.body);
    d.head = node(d.body, 0, 0.35, 1.25); own([rod('#8ac06a', 0.26, 0.3, [0, -0.1, -0.2], [0, 0.45, 0.45], 6), ball('#9ad078', 0.44, 0.42, 0.5, 0, 0.75, 0.6), ...eye(-0.24, 0.9, 0.92, 0.15), ...eye(0.24, 0.9, 0.92, 0.15), lathe([[0.45, 0.95], [0.46, 1.12]], 8, '#ff5aa8').translate(0, 0, 0.58)], d.head);
    B.paw = batch([rod('#8ac06a', 0.22, 0.26, [0, 0, 0], [0, -0.75, 0], 5, false), gem('#8ac06a', 0.26, 0.16, 0.36, 0, -0.72, 0.1)]); d.leg = [[-0.75, 0.8], [0.75, 0.8], [-0.75, -0.8], [0.75, -0.8]].map(([x, z]) => put(B.paw, d.body, x, 0.05, z)); d.bulb = node(d.root, 2.9, 5.5, -1.6); d.glass = own(ball('#ffffff', 0.72, 0.8, 0.72), d.bulb, 0, 0, 0, 'glow');
    d.a = actor(d.n, { heads: [d.head], who: 'dor', lift: 3.4, jelly: 2, bub: 1, walk: 3 });
  }

  // ---------------------------------------------------------- Bloop in the tank
  const blo = { root: node(rig, TANK.x, 0, TANK.z), puff: 0, x: 0, y: 4.5, z: 0 };
  still.push(...place([lathe([[2.75, 0], [2.75, 1.1], [2.45, 1.3], [0.01, 1.3]], 12, (i, a, j) => (i === 0 ? (j % 2 ? '#3a5a9a' : '#456ab0') : BRASS)), lathe([[2.5, 6.6], [2.8, 6.75], [2.6, 7.2], [1.2, 7.6], [0.01, 7.65]], 12, (i) => (i === 1 ? '#456ab0' : BRASS)), ...[0, 1, 2, 3].map((k) => rod(BRASS, 0.12, 0.12, [Math.sin(k * HALF + 0.78) * 2.5, 1.2, Math.cos(k * HALF + 0.78) * 2.5], [Math.sin(k * HALF + 0.78) * 2.5, 6.7, Math.cos(k * HALF + 0.78) * 2.5], 4)), rod('#e2574a', 0.24, 0.24, [0, 7.6, 0], [0, 8.1, 0], 6), ball('#ffd23a', 0.42, 0.42, 0.42, 0, 8.3, 0)], TANK.x, 0, TANK.z));
  {
    const b = blo; own([lathe([[2.3, 1.3], [2.3, 6.6]], 12, '#c8f4ff')], b.root, 0, 0, 0, 'glass'); b.water = own([lathe([[2.2, 1.35], [2.2, 6.2], [0.01, 6.22]], 12, '#7fe8f0')], b.root, 0, 0, 0, 'glass'); own([lathe([[1.9, 1.31], [1.2, 1.7], [0.01, 1.6]], 9, '#f2d08a'), ...[[-1.1, 0.4, 2.2], [1.2, 0.2, 2.7], [0.4, -1.2, 3.6]].flatMap(([x, z, h], i) => [0, 1].map((k) => rod(['#ff7ab0', '#46bc64', '#ff9a3a'][i], 0.12, 0.05, [x, 1.5, z], [x + (k - 0.5) * 0.7, 1.5 + h * (1 - k * 0.3), z], 4)))], b.root);
    b.n = node(b.root, 0, 4.5, 0); b.body = node(b.n); own([ball('#ff9a4a', 1.0, 0.86, 0.95), ball('#ffd8a0', 0.75, 0.5, 0.5, 0, -0.32, 0.5), ...[[-0.6, 0.5, 0.35], [0.55, 0.6, 0.2], [0.1, 0.8, -0.2], [-0.4, 0.4, -0.7]].map(([x, y, z]) => ball('#ff5a6a', 0.2, 0.16, 0.2, x, y, z)), gem('#d8486a', 0.3, 0.08, 0.1, 0, -0.18, 0.95)], b.body); b.eyes = [-1, 1].map((s) => own(eye(s * 0.42, 0.3, 0.78, 0.32), b.body)); b.fin = [-1, 1].map((s) => { const o = own(raw([0, 0.3, 0, 0, -0.3, 0, s * 1.0, 0.45, -0.3, 0, -0.3, 0, s * 0.8, -0.5, -0.3, s * 1.0, 0.45, -0.3], () => C('#ff6a8a')), b.body, s * 0.85, 0, 0); return o; }); b.tail = own(raw([0, 0, 0, 0, 0.7, -1.0, 0, 0, -0.75, 0, 0, 0, 0, 0, -0.75, 0, -0.7, -1.0], () => C('#ff6a8a')), b.body, 0, 0, -0.8);
    b.bub = Array.from({ length: 6 }, (_, i) => ({ i, p: i / 6, o: put(B.glowbit, b.root, 0, 0, 0, '#d8fbff') })); actors.push({ n: b.n, i: 90, heads: [b.body], fixed: 1 });
  }

  // ---------------------------------------------------------- the Gherkins, five in five jars
  const [CX, CZ] = round(-37, 22.6), CRY = inward(CX, CZ), choir = { root: node(rig, CX, 3.3, CZ), g: [], sing: 0 };
  still.push(...place([slab(WOOD, 11.6, 3.0, 2.4, 0, 1.6, 0), slab(BRASS, 12, 0.3, 2.8, 0, 3.15, 0), ...[-4, 0, 4].flatMap((x) => [slab('#a1623e', 3.4, 2.2, 0.14, x, 1.6, 1.22), bit(BRASS, 0.18, 0.18, 0.18, x + 1.2, 1.7, 1.36)])], CX, 0, CZ, CRY));
  choir.root.rotation.y = CRY;
  {
    const jar = batch(lathe([[0.95, 0], [1.02, 0.2], [1.02, 1.9], [0.8, 2.15]], 9, '#e8ffd8'), 'glass'), lid = batch(lathe([[0.88, 0], [0.88, 0.32], [0.01, 0.36]], 9, '#ffffff')), gh = batch([lathe([[0.01, 0], [0.42, 0.2], [0.52, 0.75], [0.46, 1.25], [0.01, 1.6]], 8, (i, a, j) => (j % 2 ? '#6ab03a' : '#84c84a')), ...eye(-0.2, 1.05, 0.42, 0.17), ...eye(0.2, 1.05, 0.42, 0.17)]), hats = ['#ff5aa8', '#ffb02e', '#58c8e8', '#a87ae8', '#e2574a'];
    for (let i = 0; i < 5; i++) { const n = node(choir.root, (i - 2) * 2.25, 0, 0); put(jar, n); const l = put(lid, n, 0, 2.12, 0, hats[i]), g = put(gh, n, 0, 0.12, 0, '#ffffff', [1, 1, 1]), m = put(B.bit, g, 0, 0.72, 0.5, '#5a1c2c', [0.12, 0.05, 0.06]); choir.g.push({ i, n, l, g, m }); actors.push({ n: g, i: 80 + i, heads: [], fixed: 1 }); }
  }

  // ---------------------------------------------------------- the Muddler: anything in, something else out
  const mud = { root: node(rig, MUD.x, 0, MUD.z), slots: [], gulp: 0, t: 0, fast: 0 }; mud.root.rotation.y = MUD.ry;
  still.push(...place([slab('#3a3050', 11, 0.36, 1.9, 0, 2.6, 0), slab('#5a4a70', 11.2, 0.5, 0.2, 0, 2.55, 1.05), slab('#5a4a70', 11.2, 0.5, 0.2, 0, 2.55, -1.05), ...[-5, -3, 3, 5].flatMap((x) => [rod(BRASS, 0.13, 0.13, [x, 0, 0.8], [x, 2.4, 0.8], 5), rod(BRASS, 0.13, 0.13, [x, 0, -0.8], [x, 2.4, -0.8], 5)]), slab('#456ab0', 3.4, 2.4, 2.6, 0, 1.2, 0), slab('#5a8ad8', 1.0, 1.2, 0.1, -0.7, 1.3, 1.36), ...[0, 1, 2].map((k) => bit(['#e2574a', '#ffd23a', '#46bc64'][k], 0.2, 0.2, 0.2, 0.55 + (k % 2) * 0.5, 0.8 + k * 0.45, 1.36))], MUD.x, 0, MUD.z, MUD.ry));
  {
    mud.box = node(mud.root, 0, 2.4, 0); own([slab('#ffb02e', 4.2, 4.0, 3.0, 0, 2.0, 0), slab('#ff9a1e', 4.5, 0.4, 3.3, 0, 0.2, 0), slab('#ff9a1e', 4.5, 0.4, 3.3, 0, 3.9, 0), slab('#3a2438', 0.1, 1.7, 1.8, -2.12, 1.2, 0), slab('#3a2438', 0.1, 1.7, 1.8, 2.12, 1.2, 0), lathe([[0.5, 4.0], [0.6, 4.2], [1.4, 4.9], [1.5, 5.0], [1.2, 4.9]], 9, (i) => (i > 1 ? '#ff7ab0' : '#e2574a')), ...eye(-0.85, 2.7, 1.5, 0.62), ...eye(0.85, 2.7, 1.5, 0.62), ...[0, 1, 2, 3].map((k) => slab(k % 2 ? '#fffbe8' : '#ffe9b0', 0.56, 0.42, 0.1, -0.84 + k * 0.56, 1.1, 1.54)), slab('#7a2f4a', 2.6, 0.7, 0.06, 0, 1.1, 1.51)], mud.box);
    mud.cog = [[-2.3, 5.5, 0.7, '#58c8e8'], [2.5, 5.0, 0.9, '#ff7ab0']].map(([x, y, r, c]) => { const L = [rod(c, r, r, [0, 0, -0.15], [0, 0, 0.15], 9, false)]; for (let k = 0; k < 8; k++) L.push(slab(c, 0.26, 0.4, 0.28, 0, r + 0.12, 0).rotateZ((k / 8) * TAU)); L.push(rod('#fff0d8', r * 0.35, r * 0.35, [0, 0, -0.2], [0, 0, 0.2], 7, false)); return own(L, mud.root, x, y, 1.2); });
    const swaps = [['banana', 'boot'], ['egg', 'teapot'], ['hat', 'fish'], ['cactus', 'cake']]; mud.slots = swaps.map(([a, b], i) => { const n = node(mud.root); return { i, n, a: put(TB[a], n), b: put(TB[b], n), was: -9 }; }); mud.ribs = Array.from({ length: 10 }, () => put(B.slab, mud.root, 0, 2.8, 0, '#6a5a88', [0.12, 0.05, 1.8]));
  }

  // ---------------------------------------------------------- the Tickler (a coil), the telescope, the glugaphone, the button
  const coil = { arcs: [], hot: 0 };
  still.push(...place([lathe([[2.1, 0], [2.1, 0.5], [1.4, 0.9], [0.55, 1.1]], 10, (i) => (i % 2 ? BRASS : '#5a3a80')), ...Array.from({ length: 9 }, (_, k) => lathe([[0.62, 0], [0.95 - k * 0.03, 0.32], [0.62, 0.64]], 9, k % 2 ? '#e8804a' : '#ffa85a').translate(0, 1.1 + k * 0.72, 0)), lathe([[0.4, 7.5], [0.9, 7.8], [0.5, 8.2], [0.35, 9.2]], 9, BRASS)].map((g) => g.scale(1.2, 1.14, 1.2)), COIL.x, 0, COIL.z));
  { const n = node(rig, COIL.x, 0, COIL.z); coil.n = n; n.scale.setScalar(1.14); coil.orb = own(ball('#ffffff', 1.35), n, 0, 10.4, 0, 'glow'); for (let a = 0; a < 5; a++) coil.arcs.push(Array.from({ length: 5 }, () => put(B.glowstick, n, 0, 0, 0, '#ffb8f0', [0.07, 1, 0.07]))); }
  const [SX, SZ] = round(122, 14.8), scope = { root: node(rig, SX, 0, SZ), look: 0, yaw: 0, pitch: 0 };
  still.push(...place([...[0, 1, 2].map((k) => rod(WOOD, 0.22, 0.16, [Math.sin(k * 2.09) * 2, 0, Math.cos(k * 2.09) * 2], [0, 3.2, 0], 5)), lathe([[0.5, 3.0], [0.7, 3.2], [0.5, 3.5]], 8, BRASS)], SX, 0, SZ));
  { const s = scope; s.turn = node(s.root, 0, 3.7, 0); s.turn.rotation.order = 'YXZ'; own([rod('#2fa8a0', 0.62, 0.78, [0, 0, -2.4], [0, 0, 1.2], 10), rod('#38c0b4', 0.85, 0.98, [0, 0, 1.0], [0, 0, 3.6], 10), prep(new THREE.TorusGeometry(1.0, 0.16, 4, 12), C(BRASS)).translate(0, 0, 3.6), prep(new THREE.TorusGeometry(0.88, 0.12, 4, 12), C(BRASS)).translate(0, 0, 1.0), rod(BRASS, 0.4, 0.34, [0, 0, -3.1], [0, 0, -2.4], 8, false), rod('#1c2a4a', 0.9, 0.9, [0, 0, 3.2], [0, 0, 3.22], 10, false)], s.turn); s.eye = node(s.turn, 0, 0, 3.3); own([ball('#ffffff', 0.92, 0.92, 0.5), rod('#46bc64', 0.46, 0.46, [0, 0, 0.42], [0, 0, 0.5], 9, false), rod('#1c1430', 0.24, 0.24, [0, 0, 0.44], [0, 0, 0.54], 8, false)], s.eye); size(s.eye, 0); }
  const [GX, GZ] = round(172, 15.4), GRY = inward(GX, GZ), glug = { root: node(rig, GX, 0, GZ), t: [], play: -1 }; glug.root.rotation.y = GRY;
  still.push(...place([slab(WOOD, 11.4, 0.5, 2.2, 0, 0.9, 0), slab(BRASS, 11.4, 0.3, 0.5, 0, 3.1, -0.5), ...[-5.4, 5.4].map((x) => slab(WOOD, 0.5, 3.4, 1.8, x, 1.7, 0)), slab('#e2574a', 11.8, 0.3, 2.5, 0, 0.55, 0)], GX, 0, GZ, GRY));
  { const tb = batch(lathe([[0.2, 0], [0.5, 0.25], [0.5, 4.0], [0.62, 4.1]], 8, '#f0fbff'), 'glass'), lq = batch(lathe([[0.01, 0.06], [0.42, 0.25], [0.42, 1.0], [0.01, 1.0]], 8, '#ffffff', 0.04), 'glow'); for (let i = 0; i < 8; i++) { const n = node(glug.root, (i - 3.5) * 1.3, 1.15, 0); put(tb, n); glug.t.push({ i, n, l: put(lq, n, 0, 0, 0, ['#ff2a55', '#ff7a0a', '#ffdf1f', '#2fd84a', '#2adfd8', '#1f92ff', '#a02ff5', '#ff6ac8'][i], [1, 1, 1]), h: 0, v: 0, b: put(B.bit, n, 0, 0, 0, '#ffffff', [0.24, 0.24, 0.24]) }); } }
  const btn = { root: node(rig, BTN.x, 0, BTN.z), lid: 0, press: 0 };
  still.push(...place([lathe([[1.2, 0], [1.2, 0.4], [0.6, 0.7], [0.6, 3.7], [1.15, 4.1], [1.2, 4.7], [0.01, 4.7]], 8, (i, a, j) => (i === 4 ? (j % 2 ? '#2a2438' : '#ffd23a') : i === 2 ? '#8a86a8' : '#5a5678'))], BTN.x, 0, BTN.z));
  { btn.knob = own(lathe([[0.72, 0], [0.7, 0.3], [0.4, 0.52], [0.01, 0.56]], 9, '#ff2a3a'), btn.root, 0, 4.7, 0); btn.cover = node(btn.root, 0, 4.75, -0.9); own(lathe([[0.95, 0], [0.9, 0.5], [0.6, 0.95], [0.01, 1.1]], 9, '#ffffff').translate(0, 0, 0.9), btn.cover, 0, 0, 0, 'glass'); }

  // ---------------------------------------------------------- Great-Uncle Mortimer, and the cuckoo clock without a cuckoo
  const PB = bay(15), wallNode = (u, y, off = 0.4) => { const n = node(rig, PB.x + Math.cos(PB.ry) * u + Math.sin(PB.ry) * off, y, PB.z - Math.sin(PB.ry) * u + Math.cos(PB.ry) * off); n.rotation.y = PB.ry; return n; };
  const mor = { n: wallNode(-2.65, 9.3), t: 0, act: -1 }, cuc = { n: wallNode(2.75, 9.6), t: 0, act: -1, kind: 0 };
  {
    const L = [slab('#2f5a5a', 4.4, 5.6, 0.16)]; for (const [w, h, x, y] of [[5.2, 0.5, 0, 2.95], [5.2, 0.5, 0, -2.95], [0.5, 6.2, -2.4, 0], [0.5, 6.2, 2.4, 0]]) L.push(slab(BRASS, w, h, 0.5, x, y, 0.1)); for (const x of [-2.4, 2.4]) for (const y of [-2.95, 2.95]) L.push(bit('#ffc85a', 0.42, 0.42, 0.3, x, y, 0.25)); own(L, mor.n);
    mor.f = node(mor.n, 0, -0.4, 0.16); own([slab('#c84a6a', 2.9, 1.4, 0.1, 0, -1.35, 0), slab('#ffe27a', 0.7, 1.0, 0.12, 0, -1.2, 0.02), ball('#a86a48', 0.98, 1.15, 0.3, 0, 0.2, 0.02), gem('#8a5236', 0.2, 0.3, 0.3, 0, 0.12, 0.3), lathe([[0.9, 0], [0.98, 0.3], [0.86, 0.62], [0.7, 0.9], [0.45, 1.3], [0.01, 1.45]], 8, (i, a, j) => ((i + j) % 2 ? '#e8e0f0' : '#cfc4e0')).scale(1, 1, 0.3).translate(0, 0.95, 0.02), ...[-1, 1].flatMap((s) => [ball('#ffffff', 0.25, 0.28, 0.12, s * 0.38, 0.45, 0.26), gem('#e8e0f0', 0.42, 0.16, 0.12, s * 0.38, -0.22, 0.32), gem('#e8e0f0', 0.3, 0.09, 0.1, s * 0.4, 0.84, 0.3)])], mor.f);
    mor.p = [-1, 1].map((s) => put(B.bit, mor.f, s * 0.38, 0.45, 0.38, '#1c1430', [0.1, 0.12, 0.05])); mor.tongue = put(B.slab, mor.f, 0, -0.5, 0.34, '#ff6a8a', [0.4, 0.01, 0.08]);
    own([slab('#c8703a', 3.0, 3.0, 1.0), raw([-2.1, 1.3, 0.8, 2.1, 1.3, 0.8, 0, 3.1, 0.8, -2.1, 1.3, -0.4, 0, 3.1, -0.4, 2.1, 1.3, -0.4], () => C('#7a3a24')), (() => { const p = []; for (const s of [-1, 1]) quad(p, [s * 2.2, 1.2, -0.4], [s * 2.2, 1.2, 1.0], [0, 3.2, 1.0], [0, 3.2, -0.4]); return raw(p, () => C('#46bc64')); })(), rod('#fff0d8', 1.05, 1.05, [0, -0.35, 0.45], [0, -0.35, 0.58], 12, false), ...Array.from({ length: 12 }, (_, k) => slab('#5a3a2a', 0.1, 0.22, 0.05, 0, 0.84, 0.61).rotateZ((k / 12) * TAU).translate(0, -0.35, 0)), slab('#3a2018', 1.1, 0.9, 0.06, 0, 1.45, 0.52)], cuc.n);
    cuc.hands = [0.85, 0.6].map((h, i) => put(B.slab, node(cuc.n, 0, -0.35, 0.66 + i * 0.03), 0, h / 2, 0, '#1c1430', [0.12, h, 0.04])); cuc.pend = node(cuc.n, 0, -1.4, 0.2); own([rod(BRASS, 0.05, 0.05, [0, 0, 0], [0, -1.9, 0], 4), rod('#ffd23a', 0.42, 0.42, [0, -2.1, -0.06], [0, -2.1, 0.06], 9, false)], cuc.pend); cuc.doors = [-1, 1].map((s) => { const n = node(cuc.n, s * 0.55, 1.45, 0.56); own(slab('#46bc64', 0.54, 0.9, 0.08, -s * 0.27, 0, 0), n); return n; });
    cuc.out = node(cuc.n, 0, 1.4, 0.2); cuc.kinds = [
      own([rod('#d8d8e8', 0.1, 0.1, [0, 0, -0.6], [0, 0, 1.2], 4), cuckooHead('#fff6f0', '#ffb0c0'), ...[-1, 1].flatMap((s) => [gem('#3a3050', 0.3, 0.2, 0.2, s * 0.4, 0.4, 1.3), gem('#f0d8a0', 0.08, 0.22, 0.08, s * 0.22, 0.72, 1.3), ...eye(s * 0.22, 0.32, 1.72, 0.13)])], cuc.out),
      own([rod('#d8d8e8', 0.1, 0.1, [0, 0, -0.6], [0, 0, 1.0], 4), ...popOut('fish')], cuc.out),
      own([rod('#d8d8e8', 0.1, 0.1, [0, 0, -0.6], [0, 0, 1.0], 4), lathe([[0.3, -0.4], [0.5, 0], [0.3, 0.5], [0.01, 0.6]], 8, '#ffb02e').translate(0, 0.1, 1.4), ...eye(-0.2, 0.3, 1.8, 0.15), ...eye(0.2, 0.3, 1.8, 0.15), gem('#46bc64', 0.3, 0.3, 0.3, 0, 0.9, 1.4)], cuc.out)];
  }
  function cuckooHead(a, b) { return [ball(a, 0.5, 0.5, 0.55, 0, 0.12, 1.4), ball(b, 0.36, 0.28, 0.24, 0, -0.12, 1.88)]; }
  function popOut(k) { return { fish: [ball('#ff7ab0', 0.4, 0.5, 0.75, 0, 0.1, 1.5), gem('#ffffff', 0.46, 0.18, 0.18, 0, 0.25, 1.8), gem('#1c1430', 0.49, 0.09, 0.09, 0, 0.25, 1.86), gem('#e2574a', 0.3, 0.14, 0.12, 0, -0.1, 2.2)] }[k]; }

  // ---------------------------------------------------------- Mr Grumbold's rug, and Mr Grumbold underneath it
  const rug = { n: node(rig, RUG.x, 0, RUG.z), act: -1 };
  floor.push(lathe([[0.01, 0.08], [2.6, 0.08], [2.75, 0.02]], 14, (i, a, j) => (j % 2 ? '#e2574a' : '#ffd8a0')).translate(RUG.x, 0, RUG.z));
  { rug.flap = node(rug.n, 0, 0.1, -2.6); own(lathe([[0.01, 0.06], [1.2, 0.06], [2.6, 0.04]], 14, (i, a, j) => (i ? (j % 2 ? '#e2574a' : '#ffd8a0') : '#2fa8a0')).translate(0, 0, 2.6), rug.flap); rug.man = node(rug.n, 0, -4, 0); own([lathe([[1.1, -1.5], [1.15, 0.2], [0.8, 1.3], [0.3, 1.6]], 8, (i, a, j) => (j % 2 ? '#8ab8e8' : '#fff6e8')), ball('#f0b48c', 0.8, 0.85, 0.75, 0, 2.3, 0.05), ball('#e88a78', 0.28, 0.26, 0.3, 0, 2.2, 0.8), gem('#8a8494', 0.75, 0.24, 0.25, 0, 1.9, 0.66), ...[-1, 1].flatMap((s) => [...eye(s * 0.3, 2.5, 0.66, 0.2), slab('#5a5464', 0.5, 0.13, 0.14, s * 0.32, 2.82, 0.76).rotateZ(0)]), lathe([[0.82, 2.65], [0.7, 3.1], [0.4, 3.6], [0.2, 4.0]], 8, (i) => (i % 2 ? '#e2574a' : '#fff6e8')), bit('#ffd23a', 0.24, 0.24, 0.24, 0.1, 4.1, 0)], rug.man); rug.broom = node(rug.man, 1.4, 1.2, 0.5); own([rod('#c98a5a', 0.09, 0.09, [0, -1.5, 0], [0, 2.4, 0], 5), lathe([[0.2, 2.3], [0.55, 2.6], [0.6, 3.3], [0.01, 3.3]], 8, '#f2c84a'), ball('#f0b48c', 0.28, 0.28, 0.28, 0, 0, 0)], rug.broom); }

  // ---------------------------------------------------------- the chute that sends up new furniture
  const chute = { shake: 0, n: node(rig, -14.0, 0, -10.8) };
  still.push(lathe([[2.2, 0], [2.2, 0.35], [1.5, 0.5]], 12, BRASS).translate(-14, 0, -10.8)); own([lathe([[1.35, 0.3], [1.35, 2.4]], 11, '#2fa8a0'), lathe([[1.5, 2.3], [1.55, 2.6], [1.4, 2.7]], 11, BRASS), lathe([[1.3, 0], [1.4, 1.0], [2.1, 1.9], [2.2, 2.05], [1.9, 1.95], [1.2, 0.9]], 11, (i, a, j) => (i > 3 ? '#1c4a58' : i === 2 ? BRASS : j % 2 ? '#38c0b4' : '#fff0d8')).rotateX(0.55).translate(0, 2.6, 0)], chute.n);

  // ---------------------------------------------------------- odds and ends that can be thrown about
  const odd = (geo, x, y, z, ry, o = {}) => { const n = node(rig, x, y, z); n.rotation.y = ry; own(geo, n); return actor(n, { loose: 1, lift: 3 + rand() * 4, ...o }); };
  const books = (cols) => cols.map((c, i) => slab(c, 1.7 - i * 0.12, 0.34, 1.25, (i % 2) * 0.12, 0.17 + i * 0.35, 0).rotateY((i % 3) * 0.2 - 0.2));
  odd(books(['#e2574a', '#2fa8a0', '#ffd23a', '#a87ae8']), -7.6, 0, -8.6, 0.4, { bub: 2 }); odd([lathe([[0.8, 0], [1.1, 1.5], [1.14, 1.62], [1.0, 1.6]], 9, '#5a8ad8'), ...bent('#d8d8e8', 0.06, [[-1.1, 1.5, 0], [-0.8, 2.2, 0], [0.8, 2.2, 0], [1.1, 1.5, 0]], 4)], 7.4, 0, -11.6, 0.3, { bub: 6 });
  odd([slab('#c98a5a', 2.0, 1.7, 1.8, 0, 0.85, 0), slab('#e8b07a', 2.1, 0.2, 1.9, 0, 1.75, 0), slab('#e2574a', 0.7, 0.7, 0.1, 0, 0.9, 0.93)], 17.6, 0, -12.4, -0.5, { bub: 7 }); odd(THINGS.teapot.map((g) => g.clone().scale(1.3, 1.3, 1.3).translate(0, 0.7, 0)), -9, 3.3 + 0.02, 0, 0, { x0: 1 }); odd([ball('#ff7ab0', 1.0, 1.0, 1.0, 0, 1, 0), lathe([[1.01, 0.85], [1.03, 1.15]], 9, '#fff0d8')], 9.6, 0, -13.4, 0);
  { const t = actors[actors.length - 2]; const [x, z] = round(-128, 16); t.x = x; t.z = z; } const [DX, DZ] = round(-128, 16), DRY = inward(DX, DZ); still.push(...place([slab(WOOD, 7, 0.36, 3, 0, 3.12, 0), ...[-3, 3].flatMap((x) => [slab('#7a432c', 0.4, 3, 2.4, x, 1.5, 0)]), slab('#a1623e', 5.6, 0.8, 0.16, 0, 2.5, 1.4), lathe([[0.7, 3.3], [0.7, 3.5], [0.12, 3.6], [0.12, 5.2]], 8, BRASS).translate(-2.4, 0, 0), ball('#5ab8d8', 1.0, 1.0, 1.0, 2.1, 4.7, 0), ball('#7ac85a', 0.7, 0.6, 0.6, 2.4, 5.0, 0.5), prep(new THREE.TorusGeometry(1.2, 0.08, 4, 12), C(BRASS)).translate(2.1, 4.7, 0), rod(BRASS, 0.5, 0.2, [2.1, 3.3, 0], [2.1, 3.6, 0], 8)], DX, 0, DZ, DRY));
  odd(books(['#58c8e8', '#ff9a3a', '#e87aa8']), ...(() => { const [x, z] = round(-128, 16); return [x, 3.32, z]; })(), DRY + 0.3); actors[actors.length - 1].x -= Math.cos(DRY) * 1.4; actors[actors.length - 1].z += Math.sin(DRY) * 1.4;
  { const [x, z] = round(62, 22.9); odd([lathe([[1.0, 0], [1.3, 0.8], [1.35, 1.9], [1.2, 1.9]], 9, (i, a, j) => (j % 2 ? '#ffd23a' : '#fff0d8')), ...['#e2574a', '#2fa8a0', '#a87ae8'].map((c, k) => rod(c, 0.16, 0.16, [Math.sin(k * 2) * 0.6, 0.6, Math.cos(k * 2) * 0.6], [Math.sin(k * 2) * 0.95, 3.6 + k * 0.4, Math.cos(k * 2) * 0.95], 6, false))], x, 0, z, 0); }

  // ---------------------------------------------------------- what only the potions bring out (each its own layer, hidden until then)
  const duck = { n: node(rig, 0, 0, -6.6) }; duck.head = node(duck.n, 0, 6.3, 1.9); duck.wing = [];
  own([prep(new THREE.IcosahedronGeometry(1, 2), C('#ffd21f')).scale(3.7, 3.0, 4.3).translate(0, 3.0, 0), lathe([[1.6, 0], [0.9, 1.5], [0.01, 2.4]], 8, '#ffc21a').rotateX(-0.9).translate(0, 3.9, -3.2), rod('#ff7a2e', 0.4, 0.5, [0, 3.0, -4.1], [0, 3.0, -4.9], 8, false)], duck.n, 0, 0, 0, 'duck');
  own([prep(new THREE.IcosahedronGeometry(1, 2), C('#ffd83a')).scale(2.35, 2.25, 2.3), lathe([[0.01, 0.75], [1.25, 0.3], [1.35, 0], [1.1, -0.25], [0.01, -0.45]], 10, '#ff7a2e').scale(1, 0.75, 1.15).translate(0, -0.25, 2.3), ...[-1, 1].flatMap((s) => eye(s * 0.95, 0.75, 1.75, 0.55, s * -0.08)), lathe([[0.25, 0], [0.5, 0.6], [0.01, 1.1]], 6, '#ffc21a').rotateX(0.4).translate(0, 2.0, 0)], duck.head, 0, 0, 0, 'duck');
  duck.wing = [-1, 1].map((s) => own([ball('#ffc21a', 0.7, 1.4, 2.1, s * 0.25, -0.5, -0.7)], node(duck.n, s * 3.4, 4.0, 0), 0, 0, 0, 'duck'));

  layers.jelly.mat = softMat; layers.jelly.cast = false; layers.jelly.order = 2;
  const JEL = [[-6.2, -4.6, '#ff3a62'], [6.0, -4.4, '#3fe05a'], [0.4, -9.2, '#ff3a62'], [11.4, 1.0, '#3fe05a'], [-11.2, 2.0, '#ff3a62']], jellies = JEL.map(([x, z, c], i) => { const n = node(rig, x, 0, z); own([lathe([[2.75, 0], [2.7, 0.9], [2.35, 1.05], [2.2, 2.1], [1.85, 2.25], [1.6, 3.1], [0.01, 3.35]], 12, (k, a, j) => C(c).lerp(C('#ffffff'), (k % 2) * 0.22 + (j % 2) * 0.1)), ...[0, 1, 2].map((k) => bit(i % 2 ? '#ffe23a' : '#ff9a3a', 0.4, 0.4, 0.4, Math.sin(k * 2.2) * 1.1, 0.8 + k * 0.7, Math.cos(k * 2.2) * 1.1))], n, 0, 0, 0, 'jelly'); return { n, x, z, v: 0 }; });

  const foam = { n: node(rig), blobs: [] };
  { const p = [], cols = [], S = 26, rs = [0.5, 4, 9, 14, 20, WALL - 0.6], P = (i, j) => { const a = ((j + (i % 2) * 0.5) / S) * TAU; return [Math.sin(a) * rs[i], Math.sin(i * 7.1 + (j % S) * 2.3) * 0.32, Math.cos(a) * rs[i]]; }; for (let i = 0; i < 5; i++) for (let j = 0; j < S; j++) { quad(p, P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)); cols.push(jit('#fff6fc', 0.03), jit('#f4f8ff', 0.03)); } own(raw(p, (c, i) => cols[i]), foam.n, 0, 0, 0, 'foam');
    const fb = batch(ball('#ffffff', 1), 'foam'); for (let i = 0; i < 30; i++) { const a = i * 2.4, r = 4.2 + 20 * Math.sqrt((i + 0.5) / 30); foam.blobs.push({ o: put(fb, foam.n, Math.sin(a) * r, 0, Math.cos(a) * r, ['#ffffff', '#ffb8e0', '#b0d8ff'][i % 3], [1.25, 0.95, 1.25]), s: 0.8 + rand() * 0.8, p: rand() * TAU }); }
    foam.peri = node(rig); own([rod('#ffd23a', 0.42, 0.42, [0, -2.5, 0], [0, 2.2, 0], 9), rod('#ffd23a', 0.42, 0.62, [0, 2.0, -0.3], [0, 2.0, 1.0], 9), ball('#8af0ff', 0.5, 0.5, 0.2, 0, 2.0, 1.0), gem('#1c1430', 0.16, 0.2, 0.1, 0, 2.0, 1.2), rod('#e2574a', 0.46, 0.46, [0, 0.9, 0], [0, 1.2, 0], 9)], foam.peri, 0, 0, 0, 'foam'); }

  const snow = { floor: null, caps: [], man: node(rig, 7.6, 0, -8.0) };
  snow.floor = own(lathe([[0.01, 0.4], [6, 0.24], [12, 0.34], [19, 0.2], [WALL - 0.3, 0.5]], 22, (i, a, j) => ((i + j) % 2 ? '#ffffff' : '#e8f4ff')), node(rig), 0, 0, 0, 'snow');
  { const cap = batch(lathe([[1.0, -0.06], [1.06, 0.1], [0.72, 0.42], [0.01, 0.56]], 8, (i, a, j) => (j % 2 ? '#ffffff' : '#eef8ff')), 'snow'), at = (x, y, z, s, h = s) => snow.caps.push(put(cap, node(rig, x, y, z), 0, 0, 0, '#ffffff', [s, h, s]));
    at(POT.x - 2.5, POT.y + 3.8, POT.z, 0.72); at(POT.x + 2.5, POT.y + 3.8, POT.z, 0.72); at(TANK.x, 7.55, TANK.z, 2.5, 1.6); at(MUD.x, 7.4, MUD.z, 1.8, 1.4); at(COIL.x, 13.2, COIL.z, 1.2); at(-14, 0.3, -8, 1.4, 1); at(CX, 3.3, CZ, 1.3, 0.8); at(BTN.x, 5.8, BTN.z, 0.8); for (const b of potions) { snow.caps.push(put(cap, b.n, 0, b.h + 0.72, 0, '#ffffff', [0.62, 0.7, 0.62])); }
    { const p = [], cols = []; const N = 20, P = (k, r, y) => { const a = (-BENCH.half + (2 * BENCH.half * k) / N) * RAD; return [Math.sin(a) * r, y, BENCH.z + Math.cos(a) * r]; }; for (let k = 0; k < N; k++) { const lo = (q) => 1.18 - 0.28 * ((q * 7) % 3) / 2; quad(p, P(k, 9.4, 1.95), P(k, 12.5, 1.98), P(k + 1, 12.5, 1.98), P(k + 1, 9.4, 1.95)); quad(p, P(k, 12.5, 1.98), P(k, 12.85, lo(k)), P(k + 1, 12.85, lo(k + 1)), P(k + 1, 12.5, 1.98)); for (let q = 0; q < 4; q++) cols.push(jit(q > 1 ? '#e4f2ff' : '#ffffff', 0.02)); } snow.bench = own(raw(p, (c, i) => cols[i]), node(rig), 0, 0, 0, 'snow'); }
    own([ball('#ffffff', 1.9, 1.75, 1.9, 0, 1.5, 0), ball('#f4faff', 1.4, 1.3, 1.4, 0, 3.9, 0), ...[0, 1, 2].map((k) => bit(HOT[k], 0.17, 0.17, 0.17, 0, 3.3 + k * 0.5, 1.36 - Math.abs(k - 1) * 0.12)), lathe([[1.32, 4.9], [1.3, 5.2], [1.0, 5.3]], 9, (i, a, j) => (j % 2 ? '#ff5aa8' : '#58c8e8'))], snow.man, 0, 0, 0, 'snow'); snow.head = node(snow.man, 0, 5.7, 0); own([ball('#ffffff', 1.1, 1.05, 1.1), rod('#ff8a3a', 0.2, 0.02, [0, 0, 1.0], [0, -0.05, 2.0], 6, false), gem('#1c1430', 0.14, 0.17, 0.1, -0.36, 0.3, 1.0), gem('#1c1430', 0.14, 0.17, 0.1, 0.36, 0.3, 1.0), lathe([[0.95, 0.6], [1.0, 1.5], [1.12, 1.55], [0.9, 1.5]], 9, '#a0a8c0'), rod('#5a5464', 0.1, 0.1, [0.95, 1.2, 0], [2.2, 1.35, 0], 5)], snow.head, 0, 0, 0, 'snow'); snow.arm = [-1, 1].map((s) => own([rod('#6a4030', 0.12, 0.06, [0, 0, 0], [s * 1.8, 0.9, 0], 4), rod('#6a4030', 0.05, 0.03, [s * 1.3, 0.65, 0], [s * 1.5, 1.25, 0], 3), ball('#e2574a', 0.3, 0.32, 0.3, s * 1.85, 0.95, 0)], node(snow.man, s * 1.2, 4.1, 0), 0, 0, 0, 'snow')); }

  const twist = { n: node(rig), rings: [], socks: [] }; for (let k = 0; k < 8; k++) twist.rings.push(own(lathe([[0.9 + k * 0.52, 0], [1.5 + k * 0.62, 1.9]], 9, (i, a, j) => ['#ff9ad0', '#fff0a0', '#8ae8f0', '#c8a8ff'][(k + j) % 4], 0.03, k * 0.4), node(twist.n, 0, k * 1.35, 0), 0, 0, 0, 'twist'));
  { const sk = batch([rod('#ffffff', 0.3, 0.3, [0, 0.2, 0], [0, 1.2, 0], 6, false), rod('#d8d8e0', 0.36, 0.36, [0, 0.9, 0], [0, 1.24, 0], 6, false), rod('#ffffff', 0.3, 0.24, [0, 0.2, -0.05], [0, 0.05, 0.85], 6, false), bit('#c8c8d8', 0.26, 0.26, 0.26, 0, 0.05, 0.85)], 'sock'); for (let i = 0; i < 26; i++) twist.socks.push({ o: put(sk, node(rig), 0, 0, 0, HOT[i % 6]), h: rand(), a: rand() * TAU, v: 0.7 + rand() * 0.6 }); }

  const storm = { n: node(rig), flowers: [], x: 6, z: -4 };
  own([ball('#8a72c8', 1.9, 1.3, 1.4), ball('#9a84d4', 1.4, 1.1, 1.2, -1.8, -0.2, 0), ball('#9a84d4', 1.5, 1.2, 1.2, 1.8, -0.1, 0), ball('#a894e0', 1.3, 1.1, 1.1, -0.7, 0.9, -0.1), ball('#a894e0', 1.1, 1.0, 1.0, 0.9, 0.95, -0.1), ball('#8a72c8', 0.9, 0.7, 0.9, -2.9, -0.3, 0), ball('#8a72c8', 0.9, 0.7, 0.9, 2.9, -0.3, 0), ...eye(-0.62, 0.15, 1.35, 0.36, 0.05), ...eye(0.62, 0.15, 1.35, 0.36, -0.05), gem('#ff9ac8', 0.3, 0.18, 0.1, -1.3, -0.25, 1.25), gem('#ff9ac8', 0.3, 0.18, 0.1, 1.3, -0.25, 1.25), raw([-0.34, -0.3, 1.46, 0.34, -0.3, 1.46, 0, -0.66, 1.42], () => C('#4a2a70'))], storm.n, 0, 0, 0, 'cloud');
  storm.bolt = own(raw([0, 0, 0, 0.7, 0, 0, -0.1, -1.5, 0, 0.7, 0, 0, 0.45, -1.3, 0, -0.1, -1.5, 0, -0.1, -1.3, 0, 0.9, -1.3, 0, -0.3, -3.2, 0], () => C('#fff06a')), node(storm.n, 0, -0.9, 0.2), 0, 0, 0, 'cloud');
  { const fl = batch([rod('#46bc64', 0.08, 0.06, [0, 0, 0], [0, 1.5, 0], 4), ...Array.from({ length: 6 }, (_, k) => gem('#ffffff', 0.24, 0.36, 0.12, Math.sin((k / 6) * TAU) * 0.4, 1.7 + Math.cos((k / 6) * TAU) * 0.4, 0)), bit('#ffd23a', 0.24, 0.24, 0.2, 0, 1.7, 0.06), gem('#58c870', 0.4, 0.12, 0.2, 0.3, 0.6, 0)], 'cloud'); for (let i = 0; i < 16; i++) { const o = put(fl, node(rig), 0, 0, 0, ['#ff7ab0', '#ffffff', '#ffb02e', '#8ad8ff', '#d89aff'][i % 5]); storm.flowers.push({ o, at: 0, on: false, x: 0, z: 0 }); }
    const p = [], cols = []; for (let k = 0; k < 6; k++) for (let j = 0; j < 16; j++) { const P = (r, q) => { const a = (q / 16) * Math.PI; return [Math.cos(a) * r, Math.sin(a) * r * 0.9, 0]; }, r = 11.4 - k * 0.55; quad(p, P(r, j), P(r - 0.55, j), P(r - 0.55, j + 1), P(r, j + 1)); const c = C(HOT[k]); cols.push(c, c); } storm.bow = own(raw(p, (c, i) => cols[i]), node(rig, 0, 0.5, -10.5), 0, 0, 0, 'bow'); }

  const slime = { n: node(rig, POT.x, 0, POT.z), drips: [], arms: [] }; const GOO = '#5fe04a', GOO2 = '#a45af0';
  slime.body = own(prep(new THREE.IcosahedronGeometry(1, 2), C('#fff')), slime.n, 0, 0, 0, 'ooze'); { const b = slime.body.userData.b; for (let v = 0; v < b.n; v++) { const y = b.pos[v * 3 + 1], c = C(GOO).lerp(C(GOO2), clamp01(0.45 - y * 0.75 + 0.2 * Math.sin(v * 1.7))); b.col[v * 3] = c.r; b.col[v * 3 + 1] = c.g; b.col[v * 3 + 2] = c.b; } }
  { const gb = batch(ball('#ffffff', 1), 'ooze'); for (let i = 0; i < 9; i++) slime.drips.push({ o: put(gb, slime.n, 0, 0, 0, i % 3 ? GOO : GOO2, [1, 1, 1]), a: (i / 9) * TAU, p: rand() * TAU }); for (const s of [-1, 1]) slime.arms.push([0, 1, 2, 3].map((k) => put(gb, slime.n, 0, 0, 0, k === 3 ? GOO2 : GOO, [0.85 - k * 0.1, 0.85 - k * 0.1, 0.85 - k * 0.1])), s); slime.arms = [slime.arms[0], slime.arms[2]];
    slime.face = node(slime.n); own([...[-1, 1].flatMap((s) => [rod(GOO, 0.4, 0.32, [s * 0.95, 0.2, 0], [s * 1.15, 1.5, 0], 7), ...eye(s * 1.15, 1.9, 0.1, 0.72, s * -0.1)]), gem('#4a1c6a', 1.25, 0.42, 0.3, 0, -0.75, 2.5), slab('#ffffff', 0.34, 0.24, 0.1, -0.4, -0.55, 2.72), slab('#ffffff', 0.34, 0.24, 0.1, 0.45, -0.55, 2.72)], slime.face, 0, 0, 0, 'ooze'); }

  const mirror = node(rig, 0, 12.6, -3.6); own([prep(new THREE.IcosahedronGeometry(1.9, 2), null)].map((g) => paint(g, () => pick2(['#ffffff', '#c8d8ff', '#ffd0f4', '#fff2b0', '#b0f4ff', '#8890c8']))), mirror, 0, 0, 0, 'ballroom'); own([rod('#d8d8e8', 0.07, 0.07, [0, 1.8, 0], [0, 13, 0], 4)], node(mirror), 0, 0, 0, 'ballroom');
  function pick2(l) { return C(l[Math.floor(rand() * l.length)]); }
  const BUBS = [[-7.4, 7.4, 1.0, 2.7], [4.6, 9.6, -7.5, 2.0], [-9.5, 10.2, -8, 1.7], [7.0, 7.0, -1.4, 2.6], [-13.4, 5.8, -4.4, 2.2], [1.4, 11.2, -12, 3.1], [11.8, 10.8, -6.6, 1.7], [-3.0, 12.4, -5.4, 1.7]], bubs = BUBS.map(([x, y, z, r], i) => { const n = node(rig, x, y, z); own([lathe(Array.from({ length: 7 }, (_, k) => { const a = (k / 6) * Math.PI; return [Math.sin(a), -Math.cos(a)]; }), 11, (k, a, j) => ['#a8ecff', '#ffb8f0', '#ffffff', '#c8b8ff', '#ffffff'][(k * 2 + j) % 5], 0.02), ball('#ffffff', 0.2, 0.13, 0.05, -0.42, 0.62, 0.66), ball('#ffffff', 0.2, 0.13, 0.05, -0.42, 0.62, 0.67), ball('#ffffff', 0.08, 0.08, 0.05, -0.62, 0.36, 0.68)], n, 0, 0, 0, 'bubble'); return { n, x, y, z, r, i, px: x, py: 0, pz: z, s: 0 }; });
  layer('globs', glowMat, false); const globs = Array.from({ length: 9 }, (_, i) => { const n = node(rig); own(ball(HOT[i % 2 ? 4 : 5], 1).scale(1, 1, 1), n, 0, 0, 0, 'globs'); return { n, a: rand() * TAU, r: 2.5 + rand() * 6, h: 5 + rand() * 7, s: 0.35 + rand() * 0.5 }; });

  const pops = {}; { const T = node(rig, POT.x, POT.lip, POT.z), P = (k, geo) => { const n = node(T); own(geo, n, 0, 0, 0, 'pop'); pops[k] = n; return n; };
    P('tongue', [slab('#ff6a8a', 1.3, 2.2, 0.4, 0, 1.0, 0), ball('#ff6a8a', 0.65, 0.6, 0.3, 0, 2.2, 0), slab('#e04a6e', 0.1, 1.9, 0.44, 0, 1.1, 0), ...eye(-0.42, 0.35, 0.5, 0.36), ...eye(0.42, 0.35, 0.5, 0.36)]);
    P('daisy', [...Array.from({ length: 9 }, (_, k) => prep(new THREE.TorusGeometry(0.42, 0.08, 3, 9), C('#d8d8e8')).rotateX(HALF + 0.15).translate(0, k * 0.3, 0)), ...Array.from({ length: 8 }, (_, k) => gem('#ffffff', 0.4, 0.75, 0.2, Math.sin((k / 8) * TAU) * 1.05, 3.7 + Math.cos((k / 8) * TAU) * 1.05, 0)), ball('#ff9a1e', 0.75, 0.75, 0.4, 0, 3.7, 0.1), ...eye(-0.27, 3.85, 0.42, 0.17), ...eye(0.27, 3.85, 0.42, 0.17)]);
    P('chick', [ball('#ffe23a', 0.95, 0.9, 0.9, 0, 0.9, 0), gem('#ff7a2e', 0.24, 0.17, 0.42, 0, 0.95, 0.95), ...eye(-0.36, 1.25, 0.66, 0.2), ...eye(0.36, 1.25, 0.66, 0.2), lathe([[0.98, 1.4], [0.8, 1.9], [0.4, 2.2], [0.01, 2.3]], 8, '#fff6e8'), gem('#ffc21a', 0.2, 0.36, 0.5, -0.95, 0.9, 0), gem('#ffc21a', 0.2, 0.36, 0.5, 0.95, 0.9, 0)]);
    P('frog', [ball('#58d04a', 1.2, 0.8, 1.0, 0, 0.6, 0), ball('#d8f4a0', 0.85, 0.55, 0.5, 0, 0.4, 0.62), ...[-1, 1].flatMap((s) => [ball('#58d04a', 0.42, 0.42, 0.4, s * 0.6, 1.3, 0.2), ...eye(s * 0.6, 1.4, 0.5, 0.26)]), slab('#2a7a34', 1.3, 0.08, 0.1, 0, 0.65, 1.05)]);
    P('whale', [ball('#3aa0f0', 1.4, 0.95, 1.2, 0, 0.6, 0), ball('#d8f0ff', 1.05, 0.6, 0.9, 0, 0.25, 0.4), ...eye(-0.8, 0.8, 0.85, 0.2), ...eye(0.8, 0.8, 0.85, 0.2), raw([0, 0.9, -1.0, -1.0, 2.0, -1.6, 0, 1.4, -1.4, 0, 0.9, -1.0, 1.0, 2.0, -1.6, 0, 1.4, -1.4], () => C('#2a88d8'))]);
    P('horn', [rod('#ffd23a', 0.16, 0.2, [0, 0, 0], [0, 1.6, 0], 6), lathe([[0.2, 1.5], [0.35, 2.2], [1.0, 2.9], [1.1, 3.0]], 10, (i, a, j) => (j % 2 ? '#ffd23a' : '#ffb82a')), rod('#a02ff5', 0.24, 0.24, [0, 0.7, 0], [0, 1.0, 0], 6, false), rod('#ffd23a', 0.08, 0.08, [-0.4, 0.4, 0], [-0.4, 1.3, 0], 4), rod('#ffd23a', 0.08, 0.08, [0.4, 0.4, 0], [0.4, 1.3, 0], 4)]); }

  const bird = { n: node(rig), act: -1 }; bird.neck = node(bird.n); own([rod('#ff8a5a', 1.3, 1.0, [0, -9, -0.6], [0, 0, 0], 8), ball('#ff9a6a', 2.0, 1.8, 2.1, 0, 0.8, 0.5), ball('#ffe27a', 1.0, 0.7, 1.7, 0, 0.2, 2.6), ball('#ffc85a', 0.8, 0.35, 1.4, 0, -0.35, 2.5), ...eye(-1.15, 1.5, 1.7, 0.75, 0.12), ...eye(1.15, 1.5, 1.7, 0.75, -0.12), ...[-1, 0, 1].map((k) => rod('#ff5aa8', 0.22, 0.04, [k * 0.4, 2.3, 0.2], [k * 1.2, 4.0 - Math.abs(k) * 0.4, -0.3], 5)), lathe([[1.5, -3.2], [1.7, -2.6], [1.3, -2.0]], 9, (i, a, j) => (j % 2 ? '#58c8e8' : '#fff0d8'))], bird.neck, 0, 0, 0, 'bird');
  const balls = { on: 0, t: 0, l: [] }; { const bb = batch([lathe([[0.01, -1], [0.72, -0.7], [1, 0], [0.72, 0.7], [0.01, 1]], 8, (i, a, j) => (j % 4 < 2 ? '#ffffff' : '#e0e0ee'))], 'balls'); for (let i = 0; i < 40; i++) balls.l.push({ o: put(bb, node(rig), 0, 0, 0, HOT[i % 6]), x: 0, y: -5, z: 0, vx: 0, vy: 0, vz: 0, r: 0.45 + rand() * 0.35 }); }

  // hair for everything: a fringe of ginger locks, combed over every edge there is
  const locks = []; {
    const p = [], pts = [[0, 0, 0.34], [0.3, 0.42, 0.36], [-0.25, 0.72, 0.36], [-1.05, 0.74, 0.3], [-1.75, 0.62, 0.2], [-2.3, 0.7, 0.03]]; for (let k = 0; k < 5; k++) { const [y0, z0, w0] = pts[k], [y1, z1, w1] = pts[k + 1]; quad(p, [-w0, y0, z0], [w0, y0, z0], [w1, y1, z1], [-w1, y1, z1]); }
    const lk = batch(raw(p, (c, i) => C(['#ffffff', '#e8e8e8'][(i >> 1) % 2])), 'hair'), GINGER = ['#ff7a1a', '#e8541a', '#ff9a3a', '#d8481e'];
    const tuft = (parent, x, y, z, ry, s = 1) => { const n = node(parent, x, y, z); n.rotation.order = 'YXZ'; n.rotation.y = ry; put(lk, n, 0, 0, 0, GINGER[locks.length % 4], [1.25, 1, 1]); locks.push({ n, s: s * (0.85 + rand() * 0.35), p: rand() * TAU, d: rand() }); };
    const ringTuft = (parent, x, y, z, r, n, s, off = 0) => { for (let k = 0; k < n; k++) { const a = (k / n) * TAU + off; tuft(parent, x + Math.sin(a) * r, y, z + Math.cos(a) * r, a, s); } };
    for (let k = 0; k < 26; k++) { const a = (-57 + (k * 114) / 25) * RAD; tuft(rig, Math.sin(a) * (BENCH.out - 0.6), BENCH.y, BENCH.z + Math.cos(a) * (BENCH.out - 0.6), a, 0.62); }
    ringTuft(rig, POT.x, POT.y + 3.1, POT.z, 1.0, 9, 1.15); ringTuft(rig, TANK.x, 7.3, TANK.z, 1.8, 12, 1.5); ringTuft(rig, COIL.x, 13, COIL.z, 0.8, 8, 1.7); ringTuft(chute.n, 0, 4.4, 0.9, 1.9, 9, 1); ringTuft(mud.box, 0, 4.0, 0, 1.5, 12, 1.2); ringTuft(btn.root, 0, 4.6, 0, 0.9, 6, 0.8);
    for (const b of potions) ringTuft(b.tilt, 0, b.h - 0.1, 0, 0.25, 5, 0.62); ringTuft(prof.head, 0, 1.0, 0, 0.6, 8, 0.8, 0.4); for (let k = -1; k < 2; k++) tuft(prof.head, k * 0.28, 0.25, 0.6, k * 0.3, 0.7); ringTuft(prof.hips, 0, 1.3, 0, 0.5, 7, 0.75); ringTuft(bot.head, 0, 1.75, 0, 0.75, 10, 0.95); ringTuft(nib.head, 0, 1.2, 0, 0.5, 8, 0.8); ringTuft(dor.body, 0, 1.1, 0, 0.5, 9, 0.8); for (let k = -1; k < 2; k++) tuft(nob.face, k * 0.25, -0.05, 0, k * 0.3, 0.85); ringTuft(nob.hat, 0, 0.5, 0, 0.3, 6, 0.8); for (const g of choir.g) ringTuft(g.n, 0, 2.3, 0, 0.5, 5, 0.7, 0.3); ringTuft(blo.body, 0, 0.7, 0, 0.3, 6, 0.8); ringTuft(mor.f, 0, 1.6, 0.2, 0.4, 5, 0.9);
    for (let k = 0; k < 9; k++) { const b = bay(1), u = (k - 4) * 1.75; tuft(rig, b.x + Math.cos(b.ry) * u + Math.sin(b.ry) * 1.6, 13.3, b.z - Math.sin(b.ry) * u + Math.cos(b.ry) * 1.6, b.ry, 1.2); } ringTuft(scope.turn, 0, 0.8, 1.4, 0.3, 6, 1); ringTuft(rig, DX, 3.4, DZ, 1.5, 8, 0.9); ringTuft(rug.n, 0, 0.3, 0, 2.2, 10, 0.55); ringTuft(cuc.n, 0, 3.0, 0.4, 0.4, 5, 1);
  }

  // ---------------------------------------------------------- the chart: fifteen squares, two bottles in each, and a picture once you have found it
  const texs = [], canvasTex = (w, h) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; texs.push(t); return { cv, g: cv.getContext('2d'), t }; };
  const chart = canvasTex(1024, 512), CW = 1024 / 5, CH = 512 / 3, found = new Set(), CHW = 15.6, CHH = 7.8, CHY = 9.5;
  chart.t.anisotropy = 2; const chartMat = new THREE.MeshBasicMaterial({ map: chart.t }), chartGeo = [];
  for (const i of [1, 9]) { chartGeo.push(...onWall(i, [new THREE.PlaneGeometry(CHW, CHH).toNonIndexed().translate(1.4, 0, 0)], CHY, 1.95)); still.push(...onWall(i, [slab('#3a2454', CHW + 1.1, CHH + 1.1, 0.3, 0, 0, 0), ...[-1, 1].flatMap((s) => [slab(BRASS, CHW + 1.6, 0.42, 0.5, 0, s * (CHH / 2 + 0.36), 0.05), slab(BRASS, 0.42, CHH + 1.1, 0.5, s * (CHW / 2 + 0.36), 0, 0.05), bit('#ff5aa8', 0.5, 0.5, 0.4, s * (CHW / 2 + 0.4), CHH / 2 + 0.4, 0.2), bit('#58c8e8', 0.5, 0.5, 0.4, s * (CHW / 2 + 0.4), -CHH / 2 - 0.4, 0.2)])].flat(3).map((g) => g.translate(1.4, 0, 0)), CHY, 1.7)); }
  const chartMesh = mk(mergeGeometries(chartGeo), chartMat);
  const cellAt = (id, out) => { const b = bay(1), u = ((id % 5) - 2) * (CHW / 5) + 1.4, y = CHY - (Math.floor(id / 5) - 1) * (CHH / 3); return out.set(b.x + Math.cos(b.ry) * u + Math.sin(b.ry) * 1.9, y, b.z - Math.sin(b.ry) * u + Math.cos(b.ry) * 1.9); };
  const dot = (g, c, x, y, rx, ry = rx, rot = 0) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, TAU); g.fill(); };
  const poly = (g, c, ...p) => { g.fillStyle = c; g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); g.fill(); };
  function drawBottle(g, i, x, y, s, faded) { // x, y: the middle of its foot
    const o = POTIONS[i], half = (dir) => o.p.map(([r, h]) => [x + dir * r * s, y - h * s]); g.globalAlpha = faded ? 0.55 : 1; const pts = [...half(1), ...half(-1).reverse()];
    g.lineJoin = 'round'; g.lineWidth = 5; g.strokeStyle = '#ffffff'; g.fillStyle = o.c; g.beginPath(); for (const [a, b] of pts) g.lineTo(a, b); g.closePath(); g.stroke(); g.fill(); g.fillStyle = '#8a5230'; g.fillRect(x - 0.42 * s, y - (o.h + 0.42) * s, 0.84 * s, 0.42 * s);
    if (o.star) { const q = []; for (let k = 0; k < 10; k++) { const r = (k % 2 ? 0.42 : 1) * s, a = (k / 10) * TAU; q.push(x + Math.sin(a) * r, y - 0.9 * s - Math.cos(a) * r); } poly(g, o.l, ...q); } else dot(g, o.l, x - 0.4 * s, y - 0.7 * s, 0.2 * s, 0.32 * s); g.globalAlpha = 1;
  }
  const duckIcon = (g) => { dot(g, '#ffd21f', 0, 16, 44, 28); dot(g, '#ffd83a', 22, -20, 24, 22); poly(g, '#ff7a2e', 42, -24, 66, -14, 42, -8); dot(g, '#1c1430', 28, -26, 4.5); poly(g, '#ffc21a', -40, 8, -62, -14, -26, 0); };
  const face = (g, c, x, y, r) => { dot(g, c, x, y, r); dot(g, '#1c1430', x - r * 0.35, y - r * 0.1, r * 0.13); dot(g, '#1c1430', x + r * 0.35, y - r * 0.1, r * 0.13); g.strokeStyle = '#1c1430'; g.lineWidth = r * 0.1; g.beginPath(); g.arc(x, y + r * 0.15, r * 0.4, 0.3, Math.PI - 0.3); g.stroke(); };
  const ICONS = [
    (g) => { for (let k = 0; k < 9; k++) { g.strokeStyle = k % 2 ? '#ff7a1a' : '#d8481e'; g.lineWidth = 11; g.lineCap = 'round'; g.beginPath(); g.moveTo(0, -38); g.quadraticCurveTo((k - 4) * 17, -52, (k - 4) * 14, 42 - Math.abs(k - 4) * 4); g.stroke(); } dot(g, '#ffffff', -14, -4, 11); dot(g, '#ffffff', 14, -4, 11); dot(g, '#1c1430', -13, -3, 5); dot(g, '#1c1430', 15, -3, 5); },
    (g) => { g.fillStyle = '#ff8420'; g.fillRect(-12, 22, 24, 32); face(g, '#a86a48', 0, -12, 40); dot(g, '#38d0b0', 0, -50, 30, 16); },
    (g) => { poly(g, '#ff3a62', -46, 42, -40, 12, -28, 10, -22, -24, 22, -24, 28, 10, 40, 12, 46, 42); poly(g, '#ff8aa0', -40, 12, 40, 12, 28, 10, -28, 10); face(g, '#3fe05a', 0, -42, 17); },
    (g) => { for (const [x, y, r, c] of [[-40, 20, 24, '#ffb8e0'], [0, 24, 30, '#ffffff'], [40, 20, 25, '#b0d8ff'], [-20, -8, 24, '#b0d8ff'], [22, -10, 25, '#ffb8e0'], [0, -36, 18, '#ffffff']]) { dot(g, '#8a9ac8', x, y, r + 3); dot(g, c, x, y, r); } },
    (g) => { dot(g, '#ff5ab8', 0, 0, 50); for (let k = 0; k < 7; k++) dot(g, '#ff5ab8', Math.cos(k * 0.9) * 54, Math.sin(k * 0.9) * 46, 13); face(g, '#ffa0dc', 0, 0, 30); },
    duckIcon,
    (g) => { g.lineWidth = 9; g.lineCap = 'round'; g.strokeStyle = '#8ab8a8'; for (let k = 0; k < 6; k++) { g.beginPath(); g.ellipse(Math.sin(k) * 5, 44 - k * 18, 10 + k * 8, 7, 0, 0, TAU); g.stroke(); } poly(g, '#ff2a55', 26, -14, 40, -14, 40, 6, 56, 10, 54, 20, 28, 18); poly(g, '#ffdf1f', -50, -30, -36, -30, -36, -10, -22, -6, -24, 4, -48, 2); },
    (g) => { g.save(); g.rotate(Math.PI); poly(g, '#7a4fa0', -46, 44, -46, -8, 0, -46, 46, -8, 46, 44); g.fillStyle = '#ffe27a'; g.fillRect(-30, 0, 22, 22); g.fillRect(8, 6, 20, 38); g.restore(); },
    (g) => { g.strokeStyle = '#8890c8'; g.lineWidth = 4; g.beginPath(); g.moveTo(0, -60); g.lineTo(0, -30); g.stroke(); dot(g, '#c8d8ff', 0, 4, 38); for (let k = 0; k < 14; k++) { g.fillStyle = HOT[k % 6]; g.fillRect(-26 + (k % 4) * 15 - (k > 9 ? 4 : 0), -22 + Math.floor(k / 4) * 15, 11, 11); } },
    (g) => { g.lineWidth = 5; g.strokeStyle = '#e2a63a'; dot(g, '#d8f4ff', -8, -8, 40); g.beginPath(); g.arc(-8, -8, 40, 0, TAU); g.stroke(); g.lineWidth = 13; g.beginPath(); g.moveTo(22, 22); g.lineTo(50, 50); g.stroke(); face(g, '#a86a48', -8, 0, 10); dot(g, '#38d0b0', -8, -11, 7, 5); },
    (g) => { for (const [x, y, r] of [[-22, 10, 34], [30, -20, 24], [34, 30, 15]]) { dot(g, '#7ac8f0', x, y, r + 3); dot(g, '#d8f4ff', x, y, r); dot(g, '#ffffff', x - r * 0.4, y - r * 0.4, r * 0.2); } dot(g, '#ff8a3a', -24, 12, 14, 9); poly(g, '#ff8a3a', -12, 12, 0, 3, 0, 21); dot(g, '#1c1430', -31, 10, 2.6); poly(g, '#e2574a', 24, -30, 33, -30, 33, -16, 42, -13, 41, -8, 24, -8); },
    (g) => { poly(g, '#ffe23a', -4, 10, 16, 10, 6, 28, 18, 28, -8, 58, -2, 36, -14, 36); for (const [x, y, r] of [[-28, -10, 22], [28, -10, 22], [0, -22, 28], [0, -4, 26]]) dot(g, '#9a84d4', x, y, r); face(g, '#9a84d4', 0, -12, 22); },
    (g) => { dot(g, '#ffffff', 0, 26, 30); dot(g, '#ffffff', 0, -18, 22); dot(g, '#1c1430', -7, -22, 3.4); dot(g, '#1c1430', 7, -22, 3.4); poly(g, '#ff8a3a', 0, -18, 26, -13, 0, -10); g.fillStyle = '#ff5aa8'; g.fillRect(-20, 0, 40, 8); for (let k = 0; k < 7; k++) dot(g, '#ffffff', Math.sin(k * 2.3) * 62, -44 + k * 15, 5); },
    (g) => { dot(g, '#5fe04a', 0, 14, 50, 32); dot(g, '#5fe04a', -20, -12, 13, 24); dot(g, '#5fe04a', 20, -12, 13, 24); for (const x of [-20, 20]) { dot(g, '#ffffff', x, -28, 14); dot(g, '#1c1430', x, -27, 6); } dot(g, '#4a1c6a', 0, 18, 24, 8); dot(g, '#5fe04a', -34, 46, 8, 14); dot(g, '#a45af0', 28, 46, 8, 13); },
    (g) => { for (let k = 0; k < 8; k++) dot(g, '#ffe27a', Math.sin(k * 2.6) * 64, Math.cos(k * 1.9) * 48, 3.6); g.save(); g.rotate(-0.5); g.fillStyle = '#58c8e8'; g.fillRect(-34, -22, 62, 42); dot(g, '#ffffff', -16, -3, 9); dot(g, '#ffffff', 10, -3, 9); dot(g, '#1c1430', -15, -2, 4); dot(g, '#1c1430', 11, -2, 4); poly(g, '#ffb02e', -34, 0, -58, -16, -54, -24); poly(g, '#ffb02e', 28, 0, 52, -18, 46, -26); g.restore(); },
  ];
  function drawChart(first = -1, hint = -1, party = 0) {
    const { g, t } = chart; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#2a1a42'; g.fillRect(0, 0, 1024, 512);
    PAIRS.forEach(([a, b], id) => {
      const x = (id % 5) * CW + CW / 2, y = Math.floor(id / 5) * CH + CH / 2, on = found.has(id), hot = !on && (id === hint || a === first || b === first);
      const q = g.createLinearGradient(x - CW / 2, 0, x + CW / 2, 0); q.addColorStop(0, POTIONS[a].l); q.addColorStop(1, POTIONS[b].l);
      if (hot) { g.fillStyle = '#ffffff'; g.fillRect(x - CW / 2 + 3, y - CH / 2 + 3, CW - 6, CH - 6); } g.fillStyle = on ? q : hot ? '#6a4a9a' : '#43305f'; const m = hot ? 11 : 6; g.fillRect(x - CW / 2 + m, y - CH / 2 + m, CW - m * 2, CH - m * 2);
      if (on) { g.save(); g.translate(x, y - 2); g.scale(1.06, 1.06); ICONS[id](g); g.restore(); drawBottle(g, a, x - CW / 2 + 29, y + CH / 2 - 13, 10); drawBottle(g, b, x + CW / 2 - 29, y + CH / 2 - 13, 10); }
      else { drawBottle(g, a, x - 50, y + 46, 27, !hot && first >= 0); drawBottle(g, b, x + 50, y + 46, 27, !hot && first >= 0); g.fillStyle = '#ffffff'; g.fillRect(x - 13, y + 4, 26, 7); g.fillRect(x - 3.5, y - 5.5, 7, 26); }
    }); t.needsUpdate = true;
  }

  // ---------------------------------------------------------- one speech bubble at a time
  const talkTex = canvasTex(512, 256), talk = new THREE.Sprite(new THREE.SpriteMaterial({ map: talkTex.t, fog: false, depthWrite: false, depthTest: false })); talk.visible = false; talk.renderOrder = 8; group.add(talk);
  const say1 = { t: 0, dur: 0, at: null, up: 0, size: 1 };
  function say(text, at, up = 2, secs = 2, size1 = 1) {
    const { g, t } = talkTex; g.clearRect(0, 0, 512, 256); dot(g, '#ffffff', 256, 100, 248, 94); poly(g, '#ffffff', 212, 178, 248, 252, 290, 178); g.fillStyle = '#3a1c50'; g.textAlign = 'center'; g.textBaseline = 'middle'; let px = 96; do { g.font = `900 ${px}px "Arial Black", Arial, sans-serif`; px -= 3; } while (g.measureText(text).width > 420 && px > 14); g.fillText(text, 256, 106); t.needsUpdate = true; Object.assign(say1, { t: 0, dur: secs, at, up, size: size1 }); talk.visible = true;
  }
  function stepTalk(dt) { if (!talk.visible) return; const s = say1; s.t += dt; if (s.t > s.dur) { talk.visible = false; return; } const k = spring(Math.min(1, s.t / 0.35)) * (1 - smoothstep(s.dur - 0.2, s.dur, s.t)); s.at.getWorldPosition(wp); wp.y += s.up; wp.applyMatrix4(room.matrixWorld); talk.position.copy(wp); talk.position.y += 1.3 * s.size; talk.scale.set(Math.max(5 * s.size * k, TINY), Math.max(2.5 * s.size * k, TINY), 1); }

  // ---------------------------------------------------------- hanging lamps, pools of light, halos
  const LAMPS = [20, 98, 158, 214, 322].map((a, i) => { const [x, z] = round(a, 8.8); return { x, z, y: 13.1 + (i % 2) * 0.5, c: ['#ffd890', '#ffc0e0', '#a8f0ff', '#ffd890', '#c8b0ff'][i] }; });
  for (const l of LAMPS) { still.push(...place([rod('#4a3a5a', 0.05, 0.05, [0, 1, 0], [0, 12, 0], 3), lathe([[1.5, 0], [1.1, 0.7], [0.4, 1.1], [0.2, 1.4]], 9, (i, a, j) => (j % 2 ? '#e2574a' : '#fff0d8'))], l.x, l.y, l.z)); bright.push(ball(l.c, 0.55, 0.45, 0.55, l.x, l.y + 0.1, l.z)); }
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false };
  const soft = canvasTex(64, 64); { const { g } = soft, q = g.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(0.3, 'rgba(255,255,255,.4)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); }
  const points = (n, s) => { const g = new THREE.BufferGeometry(); for (const k of ['position', 'color']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)); const m = new THREE.Points(g, new THREE.PointsMaterial({ map: soft.t, size: s, vertexColors: true, ...add })); m.frustumCulled = false; m.renderOrder = 5; room.add(m); return m; };
  const haloA = [], haloB = []; for (const l of LAMPS) haloB.push({ x: l.x, y: l.y, z: l.z, c: C(l.c), k: 0.75 }); const hCoil = { x: COIL.x, y: 11.9, z: COIL.z + 0.6, c: C('#ff9af0'), k: 0.8, day: 0.25 }, hPot = { x: POT.x, y: POT.y - 0.4, z: POT.z, c: C('#8af0ff'), k: 0.7 }, hBulb = { x: 0, y: 0, z: 0, c: C('#ffe27a'), k: 0.7, day: 0.1 }, hMirror = { x: 0, y: 12.6, z: -3.6, c: C('#ffffff'), k: 0 }; haloB.push(hCoil, hPot, hBulb, hMirror);
  for (const b of potions) haloA.push(b.halo = { x: b.x, y: BENCH.y + 1.1, z: b.z, c: C(b.c), k: 0.55 }); for (const g of glug.t) haloA.push({ o: g.n, up: 1, c: C(HOT[g.i % 6]), k: 0.4 }); for (const l of potLamps) haloA.push(l.halo = { o: l.n, up: 0, c: C('#ffffff'), k: 0 });
  const ptsA = points(haloA.length, 8), ptsB = points(haloB.length, 11);
  const POOLS = 15, poolMat = new THREE.MeshBasicMaterial({ map: soft.t, vertexColors: true, ...add }), poolUV = new Float32Array(new THREE.PlaneGeometry(2, 2).toNonIndexed().attributes.uv.array), poolGeo = mergeGeometries(Array.from({ length: POOLS }, () => paint(new THREE.PlaneGeometry(2, 2).toNonIndexed(), () => C('#000')))), pools = mk(poolGeo, poolMat); pools.frustumCulled = false; pools.renderOrder = 1;
  function setPool(i, x, y, z, r, c, k) { const P = poolGeo.attributes.position.array, K = poolGeo.attributes.color.array; for (let v = 0; v < 6; v++) { const o = (i * 6 + v) * 3; P[o] = x + (poolUV[v * 2] - 0.5) * 2 * r; P[o + 1] = y; P[o + 2] = z - (poolUV[v * 2 + 1] - 0.5) * 2 * r; K[o] = c.r * k; K[o + 1] = c.g * k; K[o + 2] = c.b * k; } }

  // ---------------------------------------------------------- outside: hills, a little town asleep below, clouds
  let clouds; {
    const p = [], N = 44, RS = [27.6, 40, 70, 115, 170, 240, 330, 430], Y = (i, j) => { const a = ((j % N) / N) * TAU, r = RS[i], x = Math.sin(a) * r, z = Math.cos(a) * r; return [x, i === 0 ? -1 : i === 1 ? -9 : -19 + smoothstep(100, 330, r) * (12 + 44 * vnoise(x * 0.014 + 9, z * 0.014 + 4)) + 5 * vnoise(x * 0.05, z * 0.05), z]; };
    for (let i = 0; i < 7; i++) for (let j = 0; j < N; j++) quad(p, Y(i, j), Y(i + 1, j), Y(i + 1, j + 1), Y(i, j + 1));
    const g = [raw(p, (c) => { const r = Math.hypot(c.x, c.z), n = vnoise(c.x * 0.03, c.z * 0.03); return jit(C('#6fbf6a').lerp(C('#4a9a78'), smoothstep(120, 330, r)).lerp(C('#a8cf6a'), n * 0.5), 0.05); })], win = [];
    { const q = [], cols = []; for (let j = 0; j < 30; j++) { const a = (j / 30) * TAU, b = ((j + 1) / 30) * TAU, P = (r, w) => [Math.sin(w) * r, -13, Math.cos(w) * r]; for (const [r0, r1, c] of [[0.1, 34, '#7cc4f2'], [34, 62, '#93d2f6'], [62, 128, '#b4e4f4']]) { quad(q, P(r0, a), P(r1, a), P(r1, b), P(r0, b)); cols.push(C(c), C(c)); } } g.push(raw(q, (c, i) => cols[i])); for (let k = 0; k < 9; k++) { const a = k * 2.4, r = 12 + k * 5.4; for (const [dx, s] of [[0, 1], [-5, 0.7], [5.5, 0.75]]) g.push(bit('#ffffff', 5 * s, 1.2, 3.4 * s, Math.sin(a) * r + dx, -12.6, Math.cos(a) * r + (s < 1 ? 1 : 0))); } } // a lake with the sky in it: only seen when the room is the other way up
    for (let k = 0; k < 64; k++) { const a = rand() * TAU, r = 150 + rand() * 120, x = Math.sin(a) * r, z = Math.cos(a) * r, y = -20 + smoothstep(100, 330, r) * 30, w = 5 + rand() * 3, h = 6 + rand() * 9, ry = Math.atan2(-x, -z) + (rand() - 0.5) * 0.7, L = [slab(['#f6e0c0', '#f2c8b0', '#d8d0e8', '#ffe8a8', '#c0dce0'][k % 5], w, h, w, 0, h / 2, 0), prep(new THREE.ConeGeometry(w * 0.92, w * (0.8 + rand() * 0.8), 4), C(['#c85a4a', '#5a6ab8', '#3a9a94', '#a8508a'][k % 4])).rotateY(Math.PI / 4).translate(0, h + w * 0.55, 0)]; g.push(...place(L, x, y, z, ry)); for (let q = 0; q < 2; q++) win.push(...place([slab('#ffd87a', w * 0.24, w * 0.3, 0.3, (q - 0.5) * w * 0.5, h * (0.55 + 0.2 * (k % 2)), w / 2)], x, y, z, ry)); }
    mk(lean(g), outMat, false, false, outside); outside.town = mk(lean(win), townMat, false, false, outside);
    const cl = []; for (const [a, d, y, s] of [[-18, 230, 44, 0.9], [16, 260, 62, 0.8], [52, 240, 40, 1], [95, 260, 56, 1.1], [140, 230, 46, 0.9], [185, 260, 60, 1], [232, 240, 42, 1], [285, 250, 54, 1]]) for (const [dx, dy, r, h] of [[0, 0, 22, 8], [-19, -1.5, 14, 5], [16, 1.5, 15, 7], [30, -2, 9, 3.6]]) cl.push(bit('#ffffff', r * s, h * s, r * 0.6 * s, dx * s, y + dy * s, -d).rotateY(-a * RAD)); clouds = mk(mergeGeometries(cl), lam({ fog: false }), false, false, outside);
  }
  const floorMesh = mk(lean(floor), floorMat, false, true), wallMesh = mk(lean(walls), wallMat), stillMesh = mk(lean(still), propMat, true), brightMesh = mk(lean(bright), glowMat);

  // ---------------------------------------------------------- dust, stars and splashes: one mesh, as long as it needs to be
  function makeSparks(max) {
    const CX1 = [1, -1, 0, 0, 0, 0], CY1 = [0, 0, 1, -1, 0, 0], CZ1 = [0, 0, 0, 0, 1, -1], F = [0, 2, 4, 4, 2, 1, 1, 2, 5, 5, 2, 0, 4, 3, 0, 1, 3, 4, 5, 3, 1, 0, 3, 5], idx = [];
    for (let i = 0; i < max; i++) for (const f of F) idx.push(i * 6 + f);
    const g = new THREE.BufferGeometry(), P = new THREE.BufferAttribute(new Float32Array(max * 18), 3).setUsage(THREE.DynamicDrawUsage), Q = new THREE.BufferAttribute(new Float32Array(max * 18), 3).setUsage(THREE.DynamicDrawUsage), mat = new THREE.MeshBasicMaterial({ vertexColors: true });
    g.setAttribute('position', P); g.setAttribute('color', Q); g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1)); g.setDrawRange(0, 0);
    const m = mk(g, mat), pool = Array.from({ length: max }, () => ({ life: 0, age: 0 })), known = new Map(); let next = 0; m.frustumCulled = false; m.visible = false;
    const tint = (c) => { if (c.isColor) return c; let k = known.get(c); if (!k) known.set(c, k = C(c)); return k; };
    function emit(n, x, y, z, o) {
      for (let i = 0; i < n; i++) {
        const q = pool[next++ % max], a = Math.random() * TAU, s = (o.speed || 0) * (0.4 + Math.random() * 0.6), j = o.jitter || 0;
        q.vx = Math.cos(a) * s; q.vz = Math.sin(a) * s; q.vy = (o.up || 0) * (0.6 + Math.random() * 0.4);
        if (o.sphere) { const u = Math.random() * 2 - 1, w = Math.sqrt(1 - u * u); q.vx = Math.cos(a) * w * o.speed; q.vz = Math.sin(a) * w * o.speed; q.vy = u * o.speed + (o.up || 0); }
        q.x = x + (Math.random() - 0.5) * j; q.y = y + (o.flat ? 0 : (Math.random() - 0.5) * j); q.z = z + (Math.random() - 0.5) * j; q.g = o.g === undefined ? 9 : o.g; q.drag = o.drag || 0; q.size = o.size * (0.6 + Math.random() * 0.8); q.age = 0; q.life = o.life * (0.7 + Math.random() * 0.6); q.c = tint(Array.isArray(o.color) ? pick(o.color) : o.color);
      }
    }
    function step(dt) {
      let n = 0; const a = P.array, k = Q.array;
      for (const p of pool) {
        if (p.age >= p.life) continue; p.age += dt; if (p.age >= p.life) continue;
        const f = Math.exp(-p.drag * dt); p.vy -= p.g * dt; p.vx *= f; p.vy *= f; p.vz *= f; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.y < 0.06) { p.y = 0.06; p.vy = 0; p.vx *= 0.8; p.vz *= 0.8; } const s = p.size * (1 - (p.age / p.life) ** 2);
        for (let q = 0, o = n * 18; q < 6; q++, o += 3) { a[o] = p.x + CX1[q] * s; a[o + 1] = p.y + CY1[q] * s; a[o + 2] = p.z + CZ1[q] * s; k[o] = p.c.r; k[o + 1] = p.c.g; k[o + 2] = p.c.b; } n++;
      }
      g.setDrawRange(0, n * 24); m.visible = n > 0; if (n) { P.needsUpdate = true; Q.needsUpdate = true; }
    }
    return { emit, step, mesh: m };
  }
  const fx = makeSparks(300);
  const splats = Array.from({ length: 6 }, (_, i) => { const o = put(i ? splatB() : splatB(), node(rig), 0, 0, 0, HOT[i]); return { o, n: o.parent, t: 9 }; }); let nextSplat = 0;
  function splatB() { return B.splat || (B.splat = batch(lathe([[0.01, 0.16], [0.7, 0.13], [1.25, 0.05]], 10, '#ffffff', 0.05, 0, 0.68))); }

  // ---------------------------------------------------------- the state of things
  const sched = makeScheduler(), idle = makeScheduler(); // sched: things somebody asked for (holds the camera still); idle: everything else
  const M0 = { head: 1, size: 1, float: 0, foam: 0, hair: 0, dance: 0, wind: 0, jelly: 0, bub: 0, tiny: 0, dim: 0, tint: 0, up: 0, shock: 0, glee: 0, cold: 0, lights: 0 }, M = { ...M0 };
  const EXTRA = ['duck', 'jelly', 'foam', 'snow', 'sock', 'twist', 'cloud', 'bow', 'ooze', 'ballroom', 'bubble', 'globs', 'pop', 'bird', 'hair', 'balls'];
  const show = (...n) => { for (const k of n) layers[k].on = true; };
  const WHITE = C('#ffffff'), CLEAR = C('#6fcfe0'), tintC = C('#ffffff'), wallC = C('#ffffff'), OFF = C('#5a5078'), PINK = C('#ff5ab8'), ICE = C('#cfe6ff'), VIOLET = C('#2a1050');
  const POTC = POTIONS.map((o) => C(o.c)), POTL = POTIONS.map((o) => C(o.l)), axis = V(0, 0, 1), pivot = V(0, 8.2, 0);
  let now = 0, frame1 = 0, lampK = 0, active = null, finaleDue = false, autoWait = 9, autoB = -1, autoT = 0, chartKey = -1, isNight = false, power = 0;
  const hint = { id: -1, t: 0 }, coming = new Set();
  const PARTY = HOT.slice(0, 6), GOLD = ['#fff2a0', '#ffffff', '#ffd23a'], potAt = { x: POT.x, y: POT.lip, z: POT.z };
  const trickle = (x, rate, dt, fn) => { x.acc = (x.acc || 0) + rate * dt; while (x.acc > 1) { x.acc -= 1; fn(); } };

  // ---------------------------------------------------------- the mixer
  const mix = { phase: 'idle', t: 0, a: -1, b: -1, auto: false, poured: 0, tok: 0, next: [], level: 0.62, want: 0.62, ca: CLEAR.clone(), cb: CLEAR.clone(), spin: 0, shake: 0, tone: new THREE.Color(-1, 0, 0), tone2: new THREE.Color(-1, 0, 0) };
  const unease = (k) => 0.5 - Math.sin(Math.asin(1 - 2 * clamp01(k)) / 3), out1 = (f) => smoothstep(0, 0.5, f) * (1 - smoothstep(1.15, 1.7, f));
  function fly(b, side) {
    if (b.f >= 0 && b.f < 1.2 && b.tok === mix.tok) { b.again = 1; return; } // the same potion twice: it pours, then pours again
    if (b.f >= 0) b.f = 0.5 * unease(out1(b.f)); else { b.f = 0; b.side = side; }
    b.done = false; b.again = 0; b.tok = mix.tok; audio.play('sl_prop', b.n.position, 0.7, 0.85 + b.i * 0.07);
  }
  function begin(i, auto) { Object.assign(mix, { phase: 'one', t: 0, a: i, b: -1, auto, poured: 0, tok: mix.tok + 1 }); fly(potions[i], -1); }
  function second(i, auto) { mix.b = i; mix.phase = 'two'; mix.t = 0; mix.auto = mix.auto && auto; fly(potions[i], 1); }
  function add1(i, auto = false) {
    const b = potions[i]; if (!auto) { autoWait = 26; autoB = -1; hint.id = -1; }
    if (active && active.def.finale) { b.hop = 1; fx.emit(12, b.x, b.h + 2.4, b.z, { color: b.c, speed: 2.4, up: 6, size: 0.16, life: 1 }); return; }
    if (mix.phase === 'idle' && !mix.next.length) begin(i, auto); else if (mix.phase === 'one' && !mix.next.length) second(i, auto); else { b.hop = 1; if (!auto && mix.next.length < 2) mix.next.push(i); }
  }
  function pouredIn(b) {
    if (b.tok !== mix.tok || (mix.phase !== 'one' && mix.phase !== 'two')) return;
    mix.poured++; audio.play('sl_glug', potAt, 0.9, 0.9 + mix.poured * 0.12); fx.emit(12, POT.x, POT.lip + 0.2, POT.z, { color: [b.c, b.l], speed: 1.6, up: 4, size: 0.17, life: 0.8 });
  }
  function burp() { mix.phase = 'idle'; mix.t = 0; mix.tok++; audio.play('sl_burp', potAt); say('BURP!', pot, 4.2, 1.5, 0.9); ringPuff(potAt.x, potAt.y + 0.6, potAt.z, mix.a >= 0 ? [POTIONS[mix.a].c, POTIONS[mix.a].l] : GOLD); mix.a = mix.b = -1; mix.poured = 0; mix.jolt = 1; }
  function ringPuff(x, y, z, color) { for (let k = 0; k < 14; k++) { const a = (k / 14) * TAU; fx.emit(1, x + Math.sin(a) * 0.7, y, z + Math.cos(a) * 0.7, { color, speed: 0.6, up: 2.6, size: 0.3, life: 1.3, g: -0.6, drag: 0.8 }); } }
  const found15 = () => { if (found.size >= 15) finaleDue = true; };
  function discover(id) { // a star flies from the vessel to the chart and lights the square
    if (found.has(id) || coming.has(id)) return; coming.add(id); cellAt(id, wq); const tx = wq.x, ty = wq.y, tz = wq.z;
    sched.play('star' + id, 1.25, (k) => { const e = k * k * (3 - 2 * k); fx.emit(2, lerp(POT.x, tx, e), lerp(POT.lip + 1, ty, e) + arc(k) * 3, lerp(POT.z, tz, e), { color: GOLD, speed: 0.7, size: 0.26, life: 0.6, g: 1 }); }, () => { coming.delete(id); found.add(id); audio.play('sl_ding', null, 1, 0.9 + found.size * 0.02); fx.emit(26, tx, ty, tz, { color: GOLD, sphere: true, speed: 4, size: 0.24, life: 1, g: 3 }); found15(); });
  }
  function start(def, id, user) { active = { def, id, t: 0, cut: 1, cutting: false, x: {}, user }; if (def.start) def.start(active.x); if (def.s) audio.play(def.s, null); if (def.say) say(def.say, prof.head, 2.6, 2.2, 1); prof.glee = 1.6; if (user && id >= 0 && id < 15) discover(id); }
  function boom() {
    const twin = mix.a === mix.b, id = twin ? 15 + mix.a : pairId(mix.a, mix.b), col = [POTIONS[mix.a].c, POTIONS[mix.b].c, '#ffffff'];
    fx.emit(twin ? 14 : 36, POT.x, POT.lip + 0.4, POT.z, { color: col, speed: 3.4, up: 9, size: 0.26, life: 1.2, g: 9 }); audio.play('sl_poof', potAt); mix.jolt = 1.5;
    start(twin ? DOUBLES[mix.a] : EFFECTS[id], id, !mix.auto); mix.phase = 'idle'; mix.t = 0; mix.a = mix.b = -1; mix.poured = 0;
  }
  function stepMix(dt) {
    mix.t += dt; const m = mix;
    if (m.phase === 'idle') {
      if (m.next.length && m.t > 0.35) begin(m.next.shift(), false);
      else if (!active && !finaleDue) { autoWait -= dt; if (autoWait < 0) { autoWait = 24 + Math.random() * 12; const a = Math.floor(Math.random() * 6); autoB = Math.random() < 0.15 ? a : (a + 1 + Math.floor(Math.random() * 5)) % 6; autoT = 2.3; prof.act = 5; add1(a, true); } }
    } else if (m.phase === 'one') {
      if (m.next.length && m.poured) second(m.next.shift(), false); else if (autoB >= 0) { autoT -= dt; if (autoT < 0) { const b = autoB; autoB = -1; add1(b, true); } } else if (m.t > 15) burp();
    } else if (m.phase === 'two') {
      if (active && !active.def.finale && active.t > 2.6) active.cutting = true; // make way for the next one
      if (m.poured >= 2 || m.t > 7) { m.phase = 'shake'; m.t = 0; audio.play('sl_shake', potAt); }
    } else if (m.phase === 'shake') { if (active && active.t > 2.6) active.cutting = true; if (m.t > 1.25 && !active) boom(); }
    m.want = m.phase === 'idle' ? 0.62 : m.poured >= 2 ? 1 : m.poured ? 0.82 : 0.62; m.level += (m.want - m.level) * (1 - Math.exp(-5 * dt)); m.shake += ((m.phase === 'shake' ? 1 : 0) - m.shake) * (1 - Math.exp(-7 * dt)); m.jolt = Math.max(0, (m.jolt || 0) - dt * 1.4);
    const q = 1 - Math.exp(-6 * dt); if (m.poured && m.a >= 0) { m.ca.lerp(POTC[m.a], q); m.cb.lerp(m.poured > 1 ? POTC[m.b] : POTC[m.a], q); } else { m.ca.lerp(CLEAR, q * 0.5); m.cb.lerp(CLEAR, q * 0.5); }
    if (hint.id >= 0) { hint.t -= dt; if (hint.t < 0) hint.id = -1; }
    const first = m.phase === 'one' ? m.a : -1, key = found.size * 1000 + (first + 1) * 40 + hint.id + 1; if (key !== chartKey) { chartKey = key; drawChart(first, hint.id); }
  }
  function posePotions(dt, t) {
    const waiting = mix.phase === 'one' && mix.poured > 0;
    for (const b of potions) {
      const i = b.i; let k = 0, tilt = 0; b.hop = Math.max(0, b.hop - dt * 1.3);
      if (b.f >= 0) {
        b.f += dt; if (b.f >= 0.95 && !b.done) { b.done = true; pouredIn(b); }
        if (b.again && b.f >= 1.25) { b.again = 0; b.f = 0.5 * unease(out1(b.f)); b.done = false; }
        k = out1(b.f); tilt = smoothstep(0.44, 0.62, b.f) * (1 - smoothstep(1.02, 1.22, b.f)); if (b.f > 1.7) b.f = -1;
      }
      const s = b.side, tx = POT.x + s * (0.45 + 0.93 * b.h), ty = POT.lip + 1.0 + 0.37 * b.h, fresh = waiting && mix.a !== i && !found.has(pairId(mix.a, i)), hinted = hint.id >= 0 && PAIRS[hint.id].includes(i);
      let up = arc(b.hop) * 0.9; if (k === 0) { if (fresh || hinted) up += Math.abs(Math.sin(t * 3.4 + i * 0.7)) * 0.5; else if (mix.phase === 'idle' && Math.floor(t / 1.1) % 9 === i) up += arc((t / 1.1) % 1) * 0.35; up += M.dance * Math.abs(Math.sin(t * TAU + i)) * 0.45 + M.jelly * Math.abs(Math.sin(t * 2.7 + i * 0.8)) * 1.1; }
      const sq = 1 - 0.1 * M.jelly * Math.sin(t * 5.4 + i) + 0.05 * Math.sin(t * 6.8 + i * 2) * (fresh || hinted ? 1 : 0);
      b.n.position.set(lerp(b.x, tx, k), lerp(BENCH.y + 0.1, ty, k) + arc(k) * 1.6 + up, lerp(b.z, POT.z, k)); b.n.rotation.y = b.a * RAD * 0.6 * (1 - k); b.n.rotation.z = (fresh || hinted ? Math.sin(t * 3.4 + i) * 0.1 : 0) + M.dance * Math.sin(t * Math.PI + i) * 0.12; b.n.scale.set(2 - sq, sq, 2 - sq);
      b.tilt.rotation.z = (s < 0 ? -1 : 1) * tilt * 1.95; b.spin += dt * (b.f >= 0 ? 26 : 1.3 + up * 8); b.prop.rotation.y = b.spin;
      if (tilt > 0.8) { const c = Math.sin(1.95 * tilt), d = Math.cos(1.95 * tilt), mx = b.n.position.x - s * c * b.h, my = b.n.position.y + d * b.h; aim(b.stream, mx, my, POT.z, POT.x + s * 0.12, POT.y - 1.6 + mix.level * 2.2, POT.z); const w = (tilt - 0.8) * 0.85; b.stream.userData.s[0] = b.stream.userData.s[2] = w; } else { b.stream.userData.s[0] = b.stream.userData.s[2] = 0; b.stream.position.set(POT.x, POT.y, POT.z); b.stream.userData.s[1] = 0.01; }
      for (const u of b.bubbles) { // six ways to bubble
        let p, a = u.a, r = 0.13; const L = b.level;
        if (i === 0) { p = (t * 0.75 + u.p) % 1; a += t * 0.8; r = 0.11; } else if (i === 1) { p = (t * 0.32 + u.p) % 1; r = 0.12 + 0.16 * arc(p); a += Math.sin(t + u.k) * 0.4; } else if (i === 2) { p = Math.pow((t * 0.5 + u.p) % 1, 2); r = 0.2 * (1 - 0.3 * p); } else if (i === 3) { p = 0.5 - 0.5 * Math.cos(t * 0.55 + u.k * 2.1); r = 0.34 - 0.12 * p; a = (u.k - 1) * 0.9; } else if (i === 4) { p = (t * 0.28 + u.p) % 1; a = 0; r = 0.15; } else { p = (t * 0.4 + u.p) % 1; a = p * TAU * 1.5 + (u.k % 2) * Math.PI; r = 0.16; }
        const y = 0.2 + p * (L - 0.15), star = b.star ? 0.78 : b.seg === 4 ? 0.72 : 0.9, w = b.wide(y) * star; u.o.position.set(Math.sin(a) * w, y, Math.cos(a) * w); size(u.o, r * (p > 0.92 ? (1 - p) * 12.5 : smoothstep(0, 0.1, p)));
      }
      b.halo.x = b.n.position.x; b.halo.y = b.n.position.y + 1.1; b.halo.z = b.n.position.z; b.halo.k = 0.75 + (fresh || hinted ? 0.35 + 0.25 * Math.sin(t * 6.8) : 0);
    }
  }
  const lw = (y) => { const p = [[0.85, 0], [1.8, 0.74], [2.38, 1.8], [2.38, 2.75], [2.1, 3.4]]; for (let k = 1; k < 5; k++) if (y <= p[k][1]) return lerp(p[k - 1][0], p[k][0], (y - p[k - 1][1]) / (p[k][1] - p[k - 1][1])); return 0.4; };
  function posePot(dt, t) {
    const m = mix, w = m.shake, busy1 = m.phase === 'one' || m.phase === 'two', L = m.level * (1 + 0.02 * Math.sin(t * 2.3));
    pot.position.set(POT.x + Math.sin(t * 31) * 0.09 * w, POT.y + Math.abs(Math.sin(t * 17)) * 0.12 * w, POT.z + Math.cos(t * 27) * 0.09 * w); pot.rotation.set(0, 0, Math.sin(t * 14) * 0.07 * w + M.dance * Math.sin(t * Math.PI) * 0.06); const j = m.jolt * Math.sin(m.jolt * 12) * 0.08; pot.scale.set(1 + 0.05 * w - j, 1 - 0.03 * w + j + M.jelly * 0.06 * Math.sin(t * 5.4), 1 + 0.05 * w - j);
    m.spin += dt * (0.35 + (busy1 && m.poured ? 0.9 : 0) + w * 9); potIn.position.y = -2.4 * (1 - L); potIn.scale.setScalar(L); potIn.rotation.y = m.spin; potIn.rotation.z = Math.sin(t * 1.7) * 0.03 + w * Math.sin(t * 13) * 0.08;
    if (Math.abs(m.tone.r - m.ca.r) + Math.abs(m.tone.g - m.ca.g) + Math.abs(m.tone.b - m.ca.b) + Math.abs(m.tone2.r - m.cb.r) + Math.abs(m.tone2.g - m.cb.g) + Math.abs(m.tone2.b - m.cb.b) > 0.004) { // two colours swirled together
      m.tone.copy(m.ca); m.tone2.copy(m.cb); const { b, at } = potLiquid.userData, a = b.skin.geometry.attributes.color.array; for (let v = 0; v < b.n; v++) { const x = b.pos[v * 3], y = b.pos[v * 3 + 1], z = b.pos[v * 3 + 2], q = smoothstep(-0.35, 0.35, Math.sin(Math.atan2(x, z) * 2 + y * 1.5)), g = 0.86 + 0.2 * Math.sin(v * 2.1) + (y > 1 ? 0.12 : 0); pc.copy(m.ca).lerp(m.cb, q); a[at + v * 3] = Math.min(1, pc.r * g + 0.05); a[at + v * 3 + 1] = Math.min(1, pc.g * g + 0.05); a[at + v * 3 + 2] = Math.min(1, pc.b * g + 0.05); } b.skin.geometry.attributes.color.needsUpdate = true;
    }
    for (const u of potBubbles) { const p = (t * u.v * (0.35 + (m.poured ? 0.4 : 0) + w * 1.6) + u.k) % 1, y = 0.2 + p * 3.2, r = lw(y) * L * 0.97, a = u.a + p * 1.5 + m.spin * 0.4; u.o.position.set(Math.sin(a) * r, -2.4 + y * L, Math.cos(a) * r); size(u.o, u.s * (p > 0.9 ? (1 - p) * 10 : smoothstep(0, 0.15, p)) * (m.poured ? 1.15 : 0.7)); recolour(u.o, pc.copy(m.ca).lerp(WHITE, 0.6)); }
    const full = [m.phase !== 'idle' && m.poured > 0, m.phase !== 'idle' && m.poured > 1]; // two bulbs, two potions: anybody can see one is missing
    potLamps.forEach((l, i) => { const want = full[i] ? POTC[i ? m.b : m.a] : m.phase === 'one' && i === 1 ? pd.copy(OFF).lerp(WHITE, 0.5 + 0.5 * Math.sin(t * 5)) : OFF; pc.copy(want); recolour(l.g, pc); l.n.scale.setScalar(1 + (full[i] ? 0.12 : 0) + (m.phase === 'one' && i === 1 ? 0.14 * (0.5 + 0.5 * Math.sin(t * 5)) : 0)); l.halo.c.copy(pc); l.halo.k = full[i] ? 0.8 : m.phase === 'one' && i ? 0.5 : 0; });
    hPot.c.copy(m.ca).lerp(m.cb, 0.5); hPot.k = 0.55 + w * 0.4;
  }

  // ---------------------------------------------------------- the results. run(e, t, dt, x, o): e is how much of it there is (0..1), o how far it has wound down
  const beatAt = (x, t, len, name, vol = 1) => { const n = Math.floor(t / len); if (n !== x.beat) { x.beat = n; audio.play(name, null, vol); } };
  const duckAt = (e, t, o, s) => { show('duck'); const D = duck, b = Math.abs(Math.sin(t * 2.4)), q = 1 - 0.16 * (1 - b) + 0.05 * Math.sin(t * 9) * (1 - b), w = o * o; D.n.position.set(Math.sin(w * 11) * 11 * w, b * 1.5 * (1 - o) + w * 7 + Math.sin(w * 17) * 2 * w, -6.6 + (1 - Math.cos(w * 9)) * 5 * w); D.n.rotation.set(Math.sin(w * 15) * w * 2, Math.sin(t * 1.2) * 0.35 + w * 14, 0); const k = s * Math.max(TINY, spring(Math.min(1, e))); D.n.scale.set(k * (2 - q), k * q, k * (2 - q)); D.head.rotation.set(Math.sin(t * 2.4) * 0.12, Math.sin(t * 0.9) * 0.4, Math.sin(t * 1.7) * 0.12); D.wing.forEach((g, i) => { g.parent.rotation.z = (i ? 1 : -1) * (0.15 + 0.5 * Math.max(0, Math.sin(t * 9)) * (1 - b)); }); };
  const EFFECTS = [
    { name: 'hair', s: 'sl_hair', say: 'HAIRCUT, PLEASE!', dur: 9.5, in: 1.6, out: 1.5, run: (e) => { show('hair'); M.hair = e; } },
    { name: 'heads', s: 'sl_heads', say: 'BIG IDEA!', dur: 9, in: 0.9, out: 0.8, run: (e, t) => { M.head = 1 + 1.35 * spring(e) * (1 + 0.06 * Math.sin(t * 4)); M.heads = e; } },
    { name: 'jelly', s: 'sl_jelly', say: 'WHEEEE!', dur: 10, in: 1.1, out: 0.9, run: (e, t) => { show('jelly'); M.jelly = e; jellies.forEach((j, i) => { const k = spring(clamp01(e * 1.6 - i * 0.12)), hit = Math.abs(Math.sin(t * 2.7 + i * 1.3)), q = 1 + (hit < 0.35 ? (hit - 0.35) * 0.7 : 0) + 0.05 * Math.sin(t * 11 + i); j.top = 3.35 * q * k; j.n.position.y = 0.02; j.n.scale.set(Math.max(TINY, k * (1.5 - q * 0.5)), Math.max(TINY, k * q), Math.max(TINY, k * (1.5 - q * 0.5))); j.n.rotation.y = Math.sin(t * 5.4 + i) * 0.08; }); } },
    { name: 'foam', s: 'sl_foam', say: 'BATH TIME!', dur: 10.5, in: 2.2, out: 2.2, run: (e, t, dt, x) => { show('foam'); M.foam = lerp(-1.4, 2.5, e); foam.n.position.y = M.foam; foam.n.rotation.y = t * 0.06; for (const b of foam.blobs) { b.o.position.y = Math.sin(t * 1.6 + b.p) * 0.35 + 0.15; size(b.o, b.s); } const a = t * 0.42 + 2.2; foam.peri.position.set(Math.sin(a) * 9.5, M.foam - 1.4 + smoothstep(0.8, 1, e) * 1.3, -8.5 + Math.cos(a) * 4.5); foam.peri.rotation.y = a + HALF + Math.sin(t * 1.3) * 0.7; trickle(x, 26 * e, dt, () => { const q = Math.random() * TAU, r = 4 + Math.random() * 18; fx.emit(1, Math.sin(q) * r, M.foam + 0.4, Math.cos(q) * r, { color: ['#ffffff', '#ffd0ec', '#c8e8ff'], speed: 0.4, up: 1.8, size: 0.24, life: 2, g: -0.4, drag: 0.6 }); }); } },
    { name: 'pink', s: 'sl_pink', say: 'EVEN MY SOCKS!', dur: 9, in: 0.9, out: 1.2, start: () => { fx.emit(90, POT.x, POT.lip + 1, POT.z, { color: ['#ff5ab8', '#ff8ad0', '#ffc0e4'], sphere: true, speed: 13, up: 4, size: 0.42, life: 1.6, g: 8, drag: 0.6 }); }, run: (e, t, dt, x) => { tintC.copy(PINK); M.tint = e; M.dance = e * 0.35; trickle(x, 9 * e, dt, () => fx.emit(1, (Math.random() - 0.5) * 24, 13, -16 + Math.random() * 20, { color: ['#ff5ab8', '#ffc0e4', '#ff2a90'], speed: 0.8, size: 0.3, life: 3.4, g: 1.1, drag: 0.4 })); } },
    { name: 'duck', s: 'sl_duck', say: 'QUACK?', dur: 10.5, in: 1.2, out: 2.4, run: (e, t, dt, x, o) => { duckAt(o > 0 ? 1 - o * o * 0.96 : e, t, o, 1.42); if (e >= 1) beatAt(x, t, 2.62, 'sl_quack', 0.9); if (o > 0 && !x.pfft) { x.pfft = 1; audio.play('sl_pfft', null); } if (o > 0.05) { fx.emit(1, duck.n.position.x, duck.n.position.y + 2, duck.n.position.z, { color: '#ffffff', speed: 1, size: 0.3, life: 0.8, g: 0, drag: 1 }); } if (o > 0.98) size(duck.n, 0); } },
    { name: 'twist', s: 'sl_wind', say: 'MY SOCKS!', dur: 10, in: 1.4, out: 1.3, run: (e, t) => { show('twist', 'sock'); M.wind = e; const T = twist; T.n.position.set(Math.sin(t * 0.75) * 8.5, 0, -9.5 + Math.cos(t * 1.1) * 3); T.rings.forEach((r, k) => { const n = r.parent; n.position.set(Math.sin(t * 2.2 - k * 0.6) * 0.12 * k, k * 1.35 * e, Math.cos(t * 2.2 - k * 0.6) * 0.12 * k); n.rotation.y = t * (6.5 - k * 0.45) + k; n.scale.set(Math.max(e, TINY), Math.max(e, TINY), Math.max(e, TINY)); }); for (const s of T.socks) { const h = (s.h + t * 0.05) % 1, r = (1.4 + h * 5.4) * (0.3 + 0.7 * e), a = s.a + t * (3.6 - h * 1.7) * s.v, n = s.o.parent; n.position.set(T.n.position.x + Math.sin(a) * r, 0.6 + h * 11.5 * e, T.n.position.z + Math.cos(a) * r); n.rotation.set(t * 3 * s.v, a, s.a); size(n, 1.35 * e * smoothstep(0, 0.08, h) * (1 - smoothstep(0.94, 1, h))); } } },
    { name: 'upside', s: 'sl_flip', say: 'IS THIS UP?', dur: 10, in: 1.9, out: 1.9, start: () => { axis.set(camera.position.x - controls.target.x, 0, camera.position.z - controls.target.z).normalize(); }, run: (e, t) => { M.up = e; M.sway = Math.sin(t * 1.3) * 0.03 * e; } },
    { name: 'disco', s: 'sl_scratch', say: 'EVERYBODY!', dur: 11, in: 1.0, out: 1.0, run: (e, t, dt, x) => { show('ballroom'); M.dim = 0.55 * e; M.dance = e; M.lights = e; mirror.position.y = lerp(24, 11.6, spring(Math.min(1, e))); mirror.rotation.y = t * 1.1; if (t < 9.6) beatAt(x, t, 2, 'sl_disco', 0.9); } },
    { name: 'tiny', s: 'sl_tiny', say: 'EEK!', dur: 10.5, in: 1.1, out: 1.0, run: (e) => { M.tiny = e; M.size = lerp(1, 0.4, e); } },
    { name: 'bubbles', s: 'sl_bubbles', say: 'BLOOP!', dur: 10.5, in: 1.3, out: 0.5, run: (e, t, dt, x, o) => { show('bubble'); M.bub = o > 0 ? 1 - o : e; for (const b of bubs) { const q = b.i * 1.7, k = clamp01(e * 1.5 - b.i * 0.07); b.px = b.x + Math.sin(t * 0.5 + q) * 0.7; b.py = lerp(b.r + 0.3, b.y, smoothstep(0, 3.2, t)) + Math.sin(t * 0.9 + q) * 0.35; b.pz = b.z + Math.cos(t * 0.45 + q) * 0.6; b.n.position.set(b.px, b.py, b.pz); const w = Math.sin(t * 3.4 + q) * 0.045, r = b.r * (o > 0 ? 1 + o * 0.25 : spring(k)) * (o > 0.45 ? 0 : 1); if (o > 0.45 && !x['p' + b.i]) { x['p' + b.i] = 1; audio.play('sl_pop', b.n.position, 0.8, 0.8 + b.i * 0.08); fx.emit(12, b.px, b.py, b.pz, { color: ['#ffffff', '#c8f0ff', '#ffd8f4'], sphere: true, speed: 4.5, size: 0.17, life: 0.6, g: 3 }); } b.n.scale.set(Math.max(TINY, r * (1 + w)), Math.max(TINY, r * (1 - w)), Math.max(TINY, r * (1 + w))); b.n.rotation.set(0, Math.atan2(camera.position.x - b.px, camera.position.z - b.pz), 0); } } },
    { name: 'storm', s: 'sl_storm', say: 'AWW, A CLOUDLET!', dur: 11.5, in: 1.0, out: 1.1, start: () => { storm.x = bot.x; storm.z = bot.z; for (const f of storm.flowers) f.on = false; }, run: (e, t, dt, x) => { show('cloud'); const S = storm; bot.umb = e; S.x += (bot.root.position.x - S.x) * (1 - Math.exp(-1.6 * dt)); S.z += (bot.root.position.z - S.z) * (1 - Math.exp(-1.6 * dt)); const cy = 9.1 + Math.sin(t * 1.7) * 0.25; S.n.position.set(S.x, cy, S.z); const q = 1 + 0.05 * Math.sin(t * 5); S.n.scale.set(e * q + TINY, e * (2 - q) + TINY, e * q + TINY); S.n.rotation.z = Math.sin(t * 1.3) * 0.06; if (e > 0.6) trickle(x, 95, dt, () => fx.emit(1, S.x + (Math.random() - 0.5) * 5.2, cy - 1, S.z + (Math.random() - 0.5) * 2.2, { color: ['#8ad8ff', '#5ab8f8', '#d8f4ff'], speed: 0.1, up: -7, size: 0.23, life: 0.75, g: 12 }));
      const z = (t % 2.6) - 1.7, on = z > 0 && z < 0.5 ? arc(z / 0.5) : 0; S.bolt.parent.scale.set(Math.max(on, TINY), Math.max(on, TINY), 1); if (on > 0.4 && x.z !== Math.floor(t / 2.6)) { x.z = Math.floor(t / 2.6); bot.pop = 1; bot.jump = 1; audio.play('sl_zap', bot.root.position, 0.6); fx.emit(12, bot.root.position.x, 4.4, bot.root.position.z, { color: GOLD, speed: 3, up: 4, size: 0.16, life: 0.7 }); }
      trickle((x.f = x.f || {}), 1.9 * e, dt, () => { const f = S.flowers[(x.n = (x.n || 0) + 1) % 16]; if (f.on) return; const a = Math.random() * TAU, r = 1.6 + Math.random() * 2; f.on = true; f.at = t; f.x = S.x + Math.sin(a) * r; f.z = S.z + Math.cos(a) * r; }); for (const f of S.flowers) { const n = f.o.parent; if (!f.on) { size(n, 0); continue; } n.position.set(f.x, 0, f.z); n.rotation.set(0, Math.sin(t + f.x) * 0.4, Math.sin(t * 2.2 + f.x) * 0.1); size(n, 1.25 * spring((t - f.at) / 0.7) * e); }
      const r = smoothstep(4.2, 6.2, t) * e; if (r > 0.01) { show('bow'); size(S.bow.parent, r); if (!x.bow) { x.bow = 1; audio.play('sl_star', null, 0.8); } } } },
    { name: 'snow', s: 'sl_snow', say: 'MITTENS, PLEASE!', dur: 11.5, in: 2.4, out: 1.8, run: (e, t, dt, x) => { show('snow'); M.cold = e; tintC.copy(ICE); M.tint = 0.2 * e; trickle(x, 62 * smoothstep(0, 0.25, e), dt, () => { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * 21; fx.emit(1, Math.sin(a) * r, 14.5, Math.cos(a) * r - 3, { color: '#ffffff', speed: 0.7, up: -3.2, size: 0.17, life: 3.9, g: 0 }); }); snow.floor.parent.position.y = lerp(-0.7, 0, e); snow.bench.parent.position.y = lerp(-0.42, 0, e); snow.bench.parent.visible = true; snow.caps.forEach((c, i) => { const k = clamp01(e * 1.3 - (i % 5) * 0.07); c.scale.set(1, Math.max(k, TINY), 1); if (k < 0.02) c.scale.setScalar(TINY); else c.scale.set(0.7 + 0.3 * k, k, 0.7 + 0.3 * k); }); const m = snow.man, u = spring(smoothstep(0.45, 1, e)); m.position.y = Math.abs(Math.sin(t * 3)) * 0.35 * u; m.rotation.y = -0.4 + Math.sin(t * 1.5) * 0.35; m.rotation.z = Math.sin(t * 3) * 0.07; size(m, u); snow.head.rotation.z = Math.sin(t * 3 + 1) * 0.16; snow.arm.forEach((a, i) => { a.parent.rotation.z = (i ? 1 : -1) * (0.25 + Math.sin(t * 6 + i) * 0.45); }); } },
    { name: 'slime', s: 'sl_slime', say: 'IT LIKES YOU!', dur: 10.5, in: 1.4, out: 1.5, run: (e, t) => { show('ooze'); const S = slime, w = Math.sin(t * 3.2) * 0.07, y = lerp(6.6, 8.7, e), k = 0.32 + 0.56 * e, sway = Math.sin(t * 1.6) * 0.5 * e; S.n.scale.setScalar(Math.max(smoothstep(0, 0.12, e), TINY)); S.body.position.set(sway * 0.4, y, 0); S.body.scale.set(3.45 * k * (1 + w), 2.25 * k * (1 - w), 3.2 * k * (1 + w)); S.body.rotation.z = -sway * 0.16; S.face.position.set(sway * 0.7, y + 1.15 * k * (1 - w), 0.35); S.face.rotation.set(0, Math.sin(t * 0.8) * 0.35, -sway * 0.2); const bl = (t % 3.1) < 0.16 ? 0.7 : 1; S.face.scale.set(k, k * bl, k); S.drips.forEach((d) => { const f = 0.5 + 0.5 * Math.sin(t * 1.3 + d.p), r = 2.75 * k; d.o.position.set(Math.sin(d.a) * r + sway * 0.3, y - 1.1 * k - f * 1.9 * e, Math.cos(d.a) * r); d.o.scale.set(0.62 * k, (0.7 + f * 0.9) * k, 0.62 * k); }); S.arms.forEach((A, i) => { const s = i ? 1 : -1, up = 0.55 + 0.6 * Math.sin(t * 4.2 + i * 1.6); A.forEach((o, q) => { const u = (q + 1) / 4; o.position.set(sway * 0.5 + s * (2.9 + u * 2.3) * k, y + (-0.3 + u * u * 3.1 * up) * k, 0.9 * k + u * 0.5); size(o, k); }); }); } },
    { name: 'float', s: 'sl_float', say: 'WHO LOST DOWN?', dur: 11, in: 2.2, out: 1.9, run: (e, t, dt, x) => { show('globs'); M.float = e; M.dim = 0.22 * e; for (const g of globs) { const a = g.a + t * 0.22; g.n.position.set(Math.sin(a) * g.r * (0.3 + 0.7 * e), lerp(POT.y, g.h, e) + Math.sin(t * 0.8 + g.a) * 0.6, POT.z - 2.5 + Math.cos(a) * g.r * (0.3 + 0.7 * e)); const w = Math.sin(t * 2.6 + g.a) * 0.16, s = g.s * e + TINY; g.n.scale.set(s * (1 + w), s * (1 - w), s); } trickle(x, 11 * e, dt, () => fx.emit(1, (Math.random() - 0.5) * 34, 2 + Math.random() * 11, -20 + Math.random() * 30, { color: ['#ffffff', '#c8e0ff', '#e8c8ff'], speed: 0.3, size: 0.17, life: 2.4, g: -0.15 })); } },
  ];
  const popUp = (k, e, t, spin = 0) => { show('pop'); const n = pops[k]; for (const q in pops) if (q !== k) size(pops[q], 0); n.position.y = lerp(-1.2, 0.15, spring(e)); n.rotation.set(Math.sin(t * 5) * 0.06, spin, Math.sin(t * 7) * 0.12 * e); size(n, e < 0.02 ? 0 : (0.35 + 0.95 * spring(e)) * (k === 'daisy' || k === 'horn' ? 0.72 : 1)); return n; };
  const DOUBLES = [
    { name: 'raspberry', s: 'sl_rasp', dur: 3.2, in: 0.35, out: 0.4, run: (e, t, dt, x) => { const n = popUp('tongue', e, t); n.rotation.x = 0.35 + Math.sin(t * 13) * 0.18; if (t < 1.7) trickle(x, 22, dt, () => fx.emit(1, POT.x, POT.lip + 2.4, POT.z + 0.8, { color: ['#ff2a55', '#ff9db4'], speed: 1.4, up: 2.6, size: 0.15, life: 0.8 })); } },
    { name: 'daisy', s: 'sl_boing', dur: 3.6, in: 0.3, out: 0.4, run: (e, t) => { const n = popUp('daisy', e, t); n.scale.y *= 1 + 0.4 * Math.exp(-t * 1.6) * Math.cos(t * 13); n.rotation.z = Math.sin(t * 6) * 0.3; } },
    { name: 'chick', s: 'sl_cheep', dur: 3.6, in: 0.3, out: 0.4, run: (e, t) => { const n = popUp('chick', e, t); n.position.y += Math.abs(Math.sin(t * 8)) * 0.4 * e; n.rotation.y = Math.sin(t * 3) * 0.6; } },
    { name: 'frog', s: 'sl_belch', dur: 3.4, in: 0.3, out: 0.4, start: () => ringPuff(POT.x, POT.lip + 1.6, POT.z, ['#58d04a', '#b0f59a']), run: (e, t, dt, x) => { popUp('frog', e, t); if (t > 1.3 && !x.b) { x.b = 1; ringPuff(POT.x, POT.lip + 2, POT.z, ['#58d04a', '#d8f4a0']); } } },
    { name: 'whale', s: 'sl_spout', dur: 3.8, in: 0.3, out: 0.4, run: (e, t, dt, x) => { popUp('whale', e, t); if (t > 0.5 && t < 2.9) trickle(x, 60, dt, () => fx.emit(1, POT.x, POT.lip + 1.9, POT.z, { color: ['#8ad8ff', '#ffffff', '#5ab8f8'], speed: 1.6, up: 9, size: 0.17, life: 1.2, g: 12 })); } },
    { name: 'horn', s: 'sl_toot', dur: 3.6, in: 0.3, out: 0.4, run: (e, t, dt, x) => { const n = popUp('horn', e, t); const p = Math.max(0, Math.sin(t * 7)); n.scale.multiplyScalar(1 + 0.12 * p); if (t > 0.35 && t < 2.6) trickle(x, 34, dt, () => fx.emit(1, POT.x, POT.lip + 3.9, POT.z, { color: PARTY, speed: 2.4, up: 7, size: 0.15, life: 1.9, g: 5, drag: 0.7 })); } },
  ];
  const FINALE = { name: 'finale', finale: true, s: 'sl_finale', say: 'WE DID ALL OF THEM!', dur: 15, in: 1.2, out: 1.8, run: (e, t, dt, x, o) => {
    show('ballroom', 'bow'); M.dim = 0.3 * e; M.dance = e; M.lights = e; mirror.position.y = lerp(24, 11.6, spring(Math.min(1, e))); mirror.rotation.y = t * 1.4; duckAt(clamp01(e * 1.2), t, o, 1.25); size(storm.bow.parent, 1.25 * smoothstep(1.5, 3, t) * e); M.head = 1 + 0.35 * e * Math.max(0, Math.sin(t * TAU)); if (o > 0.98) size(duck.n, 0);
    trickle(x, 34 * e, dt, () => fx.emit(1, (Math.random() - 0.5) * 30, 14, -18 + Math.random() * 24, { color: PARTY, speed: 1, up: -1, size: 0.19, life: 3.2, g: 1.6, drag: 0.4 })); const n = Math.floor(t / 0.9); if (n !== x.fw && t < 12.5) { x.fw = n; const c = pick(PARTY); fx.emit(38, -10 + ((n * 7) % 21), 9.5 + (n % 3) * 1.6, -15, { color: [c, '#ffffff', c], sphere: true, speed: 7, size: 0.28, life: 1.3, g: 3, drag: 0.8 }); audio.play('sl_poof', null, 0.6, 0.8 + (n % 4) * 0.15); } } };
  function stepEffect(dt) {
    Object.assign(M, M0); M.sway = 0; M.heads = 0; bot.umb = 0; for (const k of EXTRA) layers[k].on = false;
    if (!active && finaleDue && !coming.size && mix.phase !== 'shake') { finaleDue = false; mix.next.length = 0; start(FINALE, -1, true); }
    if (!active) return; const A = active, D = A.def; A.t += dt; if (A.cutting) A.cut = Math.max(0, A.cut - dt / 0.75);
    const o1 = smoothstep(D.dur - D.out, D.dur, A.t), e = smoothstep(0, D.in, A.t) * (1 - o1) * smoothstep(0, 1, A.cut), o = Math.max(o1, 1 - smoothstep(0, 1, A.cut));
    if (A.t >= D.dur || A.cut <= 0) { active = null; if (D.finale) { found.clear(); audio.play('sl_star', null); } return; } // M is already back to nothing
    D.run(e, A.t, dt, A.x, o);
  }
  // After everybody has been put in their ordinary place, let the potions have their way with them.
  function affect(a, t) {
    const o = a.n, p = o.position, s = a.i * 1.73, live = !a.loose;
    for (const h of a.heads) h.scale.setScalar(M.head * (h.userData.k || 1)); if (a.fixed) { if (M.size < 1) o.scale.multiplyScalar(lerp(1, M.size, 0.6)); return; }
    if (M.jelly) { const j = a.jelly !== undefined ? jellies[a.jelly] : null, ph = t * 2.7 + (j ? a.jelly * 1.3 : s), hop = Math.abs(Math.sin(ph)), k = M.jelly, n = Math.floor(ph / Math.PI), turn1 = n % 2 ? smoothstep(0.12, 0.88, ph / Math.PI - n) * TAU : 0; if (j) { p.x = lerp(p.x, j.x, k); p.z = lerp(p.z, j.z, k); p.y = lerp(p.y, (j.top || 0) - 0.25 + hop * 3.7, k); o.rotation.x += turn1 * k; o.rotation.y = lerp(o.rotation.y, 0, k); if (o.rotation.x) p.y += (1 - Math.cos(turn1)) * 1.4 * k; } else { p.y += hop * (a.loose ? 1.6 : 0.8) * k; o.rotation.z += Math.sin(ph * 2) * 0.12 * k; } }
    if (M.bub && a.bub !== undefined) { const b = bubs[a.bub], k = M.bub, q = live ? 0.62 : 0.8, mid = live ? 2.5 : 1; p.x = lerp(p.x, b.px, k); p.y = lerp(p.y, b.py - mid * q, k); p.z = lerp(p.z, b.pz, k); o.rotation.z += Math.sin(t * 1.1 + s) * 0.3 * k; o.rotation.y += Math.sin(t * 0.6 + s) * 0.6 * k; o.scale.multiplyScalar(lerp(1, q, k)); }
    if (M.tiny) { const k = M.tiny; if (a.walk !== undefined) { const w = (t * 0.05 + a.walk * 0.14) % 1, an = lerp(-51, 51, w) * RAD, r = BENCH.out - 0.45; p.x = lerp(p.x, Math.sin(an) * r, k); p.z = lerp(p.z, BENCH.z + Math.cos(an) * r, k); p.y = lerp(p.y, BENCH.y, k) + arc(k) * 5 + Math.abs(Math.sin(t * 9 + s)) * 0.14 * k; o.rotation.y = lerp(o.rotation.y, an + 1.05, k); o.scale.multiplyScalar(lerp(1, 0.34 * smoothstep(0, 0.04, w) * (1 - smoothstep(0.96, 1, w)) + TINY, k)); } else o.scale.multiplyScalar(M.size); }
    if (M.float) { const k = M.float; p.y += k * (a.lift + Math.sin(t * 0.7 + s) * 0.8); p.x += k * Math.sin(t * 0.31 + s) * 1.3; p.z += k * Math.cos(t * 0.27 + s) * 1.1; o.rotation.x += k * Math.sin(t * 0.5 + s) * (live ? 0.45 : 1.3); o.rotation.z += k * Math.sin(t * 0.37 + s * 2) * (live ? 0.6 : 1.5); }
    if (M.foam > 0) { if (a.loose) p.y = Math.max(p.y, M.foam - 0.75 + Math.sin(t * 1.6 + s) * 0.25); else p.y += Math.max(0, M.foam - 1.2) * 0.9 + Math.sin(t * 1.6 + s) * 0.18; o.rotation.z += clamp01(M.foam) * Math.sin(t * 1.3 + s) * 0.13; }
    if (M.wind) { const k = M.wind; if (a.loose) { const h = 2 + ((s * 1.3) % 1) * 7, r = 2.6 + h * 0.5, q = t * 2.3 + s * 2; p.x = lerp(p.x, twist.n.position.x + Math.sin(q) * r, k); p.z = lerp(p.z, twist.n.position.z + Math.cos(q) * r, k); p.y = lerp(p.y, h + Math.sin(t * 2 + s), k); o.rotation.x += t * 1.7 * k; o.rotation.z += k * Math.sin(t * 2.2 + s) * 1.2; } else { const d = Math.atan2(twist.n.position.x - p.x, twist.n.position.z - p.z) - o.rotation.y; o.rotation.x += Math.cos(d) * 0.34 * k; o.rotation.z += -Math.sin(d) * 0.34 * k + Math.sin(t * 9 + s) * 0.05 * k; } }
    if (M.dance) { const b = t * Math.PI + a.i * 0.2, k = M.dance * (a.loose ? 0.4 : 1); p.y += Math.abs(Math.sin(b * 2)) * 0.5 * k; o.rotation.z += Math.sin(b) * 0.2 * k; o.rotation.y += Math.sin(b * 0.5) * 0.75 * k; }
    if (M.cold && live) p.x += Math.sin(t * 38 + s) * 0.035 * M.cold;
  }

  // ---------------------------------------------------------- everybody, every frame, in their ordinary place
  const mood = () => (mix.phase === 'shake' ? 2 : mix.phase === 'one' && mix.poured ? 1 : 0);
  const reach = (P, i, x, y, z, hipY = 1.35, w = 0.66) => { aim(P.arm[i], (i ? 1 : -1) * w, hipY, 0, x, y, z); P.hand[i].position.set(x, y, z); };
  function poseProf(dt, t) {
    const P = prof, md = mood(), g = (P.glee = Math.max(0, (P.glee || 0) - dt)), cheer = clamp01(g * 3) * (active || g > 0 ? 1 : 0), flail = Math.max(M.float, M.up, M.wind, M.bub, M.jelly * 0.8), dance = M.dance; P.act = Math.max(0, P.act - dt); P.say = Math.max(0, P.say - dt); const talk1 = clamp01(P.say * 2);
    const breathe = Math.sin(t * 1.9) * 0.03, crouch = md === 2 ? 0.45 : md === 1 ? 0.12 : 0; P.dip = lerp(P.dip || 0, crouch, 1 - Math.exp(-8 * dt)); P.root.position.set(P.a.x, Math.abs(Math.sin(t * 9)) * 0.35 * Math.max(cheer, talk1 * 0.7), P.a.z); P.root.rotation.set(0, lerp(0.42, 0.15, Math.max(cheer, talk1)), 0); P.root.scale.setScalar(1.12); P.hips.position.y = 1.75 - P.dip + breathe; P.hips.rotation.set(md === 1 ? 0.22 : 0.03, Math.sin(t * 0.6) * 0.1, Math.sin(t * 0.9) * 0.04);
    const cond = P.act > 0 ? 1 : 0, w = t * (cond ? 6 : 2.1); let L = [-0.85, 0.35 + breathe, 0.55], R = [0.95, 0.7 + Math.sin(w) * (0.25 + cond * 0.4), 0.7 + Math.cos(w) * 0.2]; if (md === 1) { L = [-0.55, 1.75, 0.75]; R = [0.55, 1.75, 0.75]; } if (md === 2) { L = [-0.95, 2.5, 0.05]; R = [0.95, 2.5, 0.05]; }
    const upK = Math.max(cheer, talk1, flail, dance * 0.9), f = Math.sin(t * 8) * 0.35; P.h = P.h || [-0.85, 0.35, 0.55, 0.95, 0.7, 0.7]; const q = 1 - Math.exp(-12 * dt), T = [lerp(L[0], -1.15, upK), lerp(L[1], 2.35 + f + dance * Math.sin(t * Math.PI) * 0.8, upK), lerp(L[2], 0.15, upK), lerp(R[0], 1.15, upK), lerp(R[1], 2.35 - f - dance * Math.sin(t * Math.PI) * 0.8, upK), lerp(R[2], 0.15, upK)]; for (let k = 0; k < 6; k++) P.h[k] += (T[k] - P.h[k]) * q;
    reach(P, 0, P.h[0], P.h[1], P.h[2]); reach(P, 1, P.h[3], P.h[4], P.h[5]); P.ladle.position.set(P.h[3], P.h[4], P.h[5]); P.ladle.rotation.set(0.5 + Math.sin(w) * 0.25 * (1 + cond), 0, -0.45 + Math.cos(w) * 0.2 - upK * 0.3);
    for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, st = Math.max(M.tiny, M.jelly * 0.4, M.float, M.bub), ph = t * (M.float || M.bub ? 3.4 : 13) + i * Math.PI, y = Math.max(0, Math.sin(ph)) * 0.4 * st, z = Math.cos(ph) * 0.6 * st; aim(P.leg[i], s * 0.36, P.hips.position.y - 0.15, 0, s * 0.42, y + 0.68, z); P.boot[i].position.set(s * 0.42, y, z); }
    P.head.rotation.set(md === 1 ? 0.12 : Math.sin(t * 0.8) * 0.06 - upK * 0.15, md ? 0.45 : Math.sin(t * 0.45) * 0.45 * (1 - upK), Math.sin(t * 1.1) * 0.05 + (M.heads || 0) * Math.sin(t * 3.4) * 0.14); P.pupils.forEach((o, i) => { o.position.x = (i ? 1 : -1) * 0.36 + Math.sin(t * 0.9) * 0.09; o.position.y = md === 1 ? -0.05 : 0.02; });
    const lean1 = Math.sin(t * 2.1) * 0.25 + (P.h[1] - P.h[4]) * 0.1 + Math.sin(t * 9) * 0.35 * Math.max(cheer, talk1) + M.wind * 0.7 + M.dance * Math.sin(t * TAU) * 0.6; P.lagV += ((lean1 - P.lag) * 90 - P.lagV * 5) * dt; P.lag = clamp(P.lag + P.lagV * dt, -1.6, 1.6); P.hair.forEach((h, k) => { h.rotation.z = P.lag * (0.07 + k * 0.07); h.rotation.x = Math.sin(t * 1.4 - k * 0.7) * 0.03; const zz = M.shock * (0.35 + 0.2 * Math.sin(t * 14 + k)); h.scale.set(1 - zz * 0.25, 1 + zz, 1 - zz * 0.25); });
    { const b = P.fly || 0; if (b > 0) { P.fly = Math.max(0, b - dt); const k = 1 - P.fly / 3, a = k * TAU * 2, r = arc(k) * 2.6; P.bird.position.set(Math.sin(a) * r, 0.92 + arc(k) * 1.3, Math.cos(a) * r - 0.0); P.bird.rotation.set(0, a + HALF, 0.3 * arc(k)); if (P.fly === 0) P.fly = 0; } else { P.bird.position.set(0, 0.92 + Math.max(0, Math.sin(t * 5) - 0.8) * 0.4, 0); P.bird.rotation.set(0, Math.round(Math.sin(t * 0.7) * 2) * 0.5, 0); } }
  }
  const P1 = [5.9, -5.6], P2 = [4.5, -1.5];
  function poseBot(dt, t) {
    const b = bot, was = b.t; b.t += dt * (1 + M.tiny); const c = b.t % 17; if (Math.floor(b.t / 17) !== Math.floor(was / 17)) b.item = (b.item + 1) % FETCH.length;
    const there = smoothstep(3, 6, c) * (1 - smoothstep(10.6, 13.6, c)), x = lerp(P1[0], P2[0], there) + arc(there) * 1.1, z = lerp(P1[1], P2[1], there), going = (c > 3 && c < 6) || (c > 10.6 && c < 13.6); const want = c < 2.4 || c > 14 ? 1.9 : c < 6 ? -0.5 : c < 10.4 ? -0.55 : c < 13.6 ? 2.6 : 1.9;
    b.ry += angle(b.ry, want) * (1 - Math.exp(-5 * dt)); b.wheel.rotation.x += (Math.hypot(x - b.x, z - b.z) / 0.85) * 1 + dt * (M.float + M.tiny * 2) * 6; b.x = x; b.z = z; b.pop = Math.max(0, b.pop - dt * 0.8); b.jump = Math.max(0, (b.jump || 0) - dt * 1.6); b.spinT = Math.max(0, (b.spinT || 0) - dt); const spin = b.spinT > 0 ? smoothstep(0, 1, 1 - b.spinT / 1.4) * TAU * 2 : 0;
    b.root.position.set(x, arc(b.jump) * 0.9, z); b.root.rotation.set(going ? 0.1 * Math.sin(c * 1.05) : 0, b.ry + spin, Math.sin(t * 2.3) * 0.035 * (going ? 2.4 : 1)); b.root.scale.setScalar(1); b.body.rotation.x = Math.sin(t * 3.1) * 0.03 + (going ? 0.1 : 0); b.head.rotation.set(0, Math.sin(t * 0.9) * 0.16, Math.sin(t * 1.7) * 0.04 + (M.heads || 0) * Math.sin(t * 3.1) * 0.12);
    const hold1 = smoothstep(1.4, 2.0, c) * (1 - smoothstep(9.2, 9.35, c)), show1 = smoothstep(6.2, 6.8, c) * (1 - smoothstep(8.8, 9.2, c)), toss = clamp01((c - 9.2) / 1.0), up = Math.max(M.dance, M.float, M.up, M.wind * 0.8, M.jelly, M.bub), it = b.carry[b.item]; if (c > 9.25 && was % 17 <= 9.25) { b.pop = 1; audio.play('sl_toast', b.root.position, 0.4); }
    for (const o of b.carry) if (o !== it) size(o, 0); { const hy = lerp(0.35, 1.25, show1) + (c > 9.2 ? arc(toss) * 3.2 - toss * 2.4 : 0), hz = lerp(1.5, 1.6, show1) - (c > 9.2 ? toss * 5.5 : 0); it.position.set(0, hy, hz); it.rotation.set(c > 9.2 ? -toss * 7 : 0, t * 0.8 * show1, Math.sin(t * 6) * 0.1); size(it, c < 1.4 ? 0 : c < 9.2 ? spring((c - 1.4) / 0.5) * 0.95 : 0.95 * (1 - smoothstep(0.75, 1, toss))); }
    const wave1 = Math.sin(t * 7) * 0.4; for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, y0 = lerp(0.2 + Math.sin(t * 2 + i * 2) * 0.12, lerp(0.1, 0.95, show1), hold1), z0 = lerp(0.5, 1.25, hold1), x0 = lerp(s * 2.05, s * 0.7, hold1); const u = Math.max(up, M.umbrella || 0), X = lerp(x0, s * 2.15, u), Y = lerp(y0, 2.1 + wave1 * s, u), Z = lerp(z0, 0.3, u); reach(b, i, X, Y, Z, 0.8, 1.45); b.hand[i].rotation.z = s * -0.2 * (1 - u); }
    if (b.umb > 0) { size(b.umbrella, b.umb); b.umbrella.position.set(1.9, 1.0, 0.9); b.umbrella.rotation.set(Math.PI - 0.3, 0, 0.35 + Math.sin(t * 3) * 0.12); reach(b, 1, 1.9, 0.9, 0.9, 0.8, 1.45); } else size(b.umbrella, 0); // held the wrong way up, naturally
    b.toast.forEach((n, i) => { n.position.y = 1.2 + 0.12 * Math.sin(t * 1.3 + i) + arc(b.pop) * (2.7 + i * 0.6) + M.shock * 0.7; n.rotation.x = b.pop * TAU * (i ? 1 : -1) * (b.pop > 0 ? 1 : 0); }); b.eyes.forEach((e, i) => { e.p.position.set(Math.sin(t * 0.9) * 0.1 + (b.spinT > 0 ? Math.sin(t * 20) * 0.12 : 0), show1 ? 0.08 : Math.sin(t * 0.7) * 0.06, 0.1); const bl = (t + 1) % 4.3 < 0.13 ? 0.15 : 1; e.e.scale.set(1, bl, 1); });
  }
  function poseNib(dt, t) {
    const n = nib, m = meal; n.hunger -= dt; m.t += dt; if (m.phase === 'sit' && n.t < 0 && n.hunger < 0 && !active) eat(); if (n.t >= 0) { n.t += dt; if (n.t > 5.4) { n.t = -1; n.hunger = 13 + Math.random() * 8; } }
    const T = n.t, on = T >= 0, back = on ? smoothstep(0, 0.6, T) * (1 - smoothstep(0.6, 0.85, T)) : 0, lunge = on ? smoothstep(0.65, 0.95, T) * (1 - smoothstep(1.25, 1.9, T)) : 0, chew = on && T > 1.2 && T < 3.1 ? Math.abs(Math.sin((T - 1.2) * 9)) : 0, bur = on ? arc((T - 4.5) / 0.7) : 0, turnTo = angle(n.a.ry, Math.atan2(MEAL.x - PLANT.x, MEAL.z - PLANT.z));
    if (on && T > 1.02 && m.phase === 'sit') { m.phase = 'gone'; m.t = 0; audio.play('sl_chomp', n.root.position); fx.emit(18, MEAL.x, 1.8, MEAL.z, { color: [WOOD, '#e2574a', '#ffe27a'], speed: 3, up: 5, size: 0.2, life: 0.9 }); } if (on && T > 4.5 && !n.burped) { n.burped = 1; audio.play('sl_burp', n.root.position, 0.6, 1.3); worldOf(n.head, 0, 0.3, 1.6, wq); fx.emit(7, wq.x, wq.y, wq.z, { color: ['#c8c8d8', '#ffe27a'], speed: 2, up: 5, size: 0.18, life: 1.1 }); }
    n.root.position.set(n.a.x, 0, n.a.z); n.root.rotation.set(0, n.a.ry, 0); n.root.scale.setScalar(1); const yaw = turnTo * Math.max(back, lunge, on && T < 1.9 ? 0.6 : 0) + Math.sin(t * 0.5) * 0.35 * (on ? 0.2 : 1), swing = M.dance * Math.sin(t * Math.PI) * 0.16 + M.wind * 0.12; n.seg[0].rotation.set(0, yaw, 0); n.seg.forEach((s, k) => { const rest = [0.1, 0.2, 0.05, -0.15, -0.2, 0.1][k] + Math.sin(t * 1.3 - k * 0.6) * 0.045; s.rotation.x = rest - back * 0.2 + lunge * 0.21 + (n.poke || 0) * 0.1 * Math.sin(t * 12 - k); s.rotation.z = Math.sin(t * 0.9 - k * 0.5) * 0.05 + swing; const g = on && T > 3.0 ? Math.max(0, 1 - Math.abs((T - 3.0) * 4.6 - (5 - k)) / 1.1) : 0; s.scale.setScalar(1); s.children[0].scale.set(1 + g * 0.8, 1, 1 + g * 0.8); }); n.poke = Math.max(0, (n.poke || 0) - dt);
    const open = Math.max(back * 1.1, on && T > 0.6 && T < 1.0 ? 1.15 : 0, chew * 0.4, bur * 0.7, (n.poke || 0) > 0 ? Math.abs(Math.sin(t * 11)) * 0.6 : 0, 0.1 + 0.08 * Math.sin(t * 1.7), M.float * 0.5, M.dance * Math.abs(Math.sin(t * TAU)) * 0.5); n.upper.rotation.x = -open * 0.75; n.lower.rotation.x = open * 0.45; n.head.rotation.set(-0.15 + lunge * 0.4, Math.sin(t * 0.7) * 0.2, Math.sin(t * 1.1) * 0.08 + (M.heads || 0) * Math.sin(t * 2.6) * 0.15); n.leaf.forEach((l, i) => { l.rotation.x = -0.5 + Math.sin(t * 1.6 + i) * 0.12 - bur * 0.5 - M.dance * Math.max(0, Math.sin(t * TAU + i)) * 0.6; });
    // the furniture, and the chute it comes from
    const a = m.a; let y = 0, sq = 1, fly1 = 1; if (m.phase === 'gone' && m.t > 4.5) { m.phase = 'drop'; m.t = 0; m.kind = (m.kind + 1) % 3; audio.play('sl_chute', a.n.position, 0.5); chute.shake = 1; } if (m.phase === 'drop') { const k = m.t / 0.8; fly1 = Math.min(1, k); y = k < 1 ? 5 * (1 - k) + 14 * k * (1 - k) : Math.abs(Math.sin((k - 1) * 4.5)) * 1.1 * Math.exp(-(k - 1) * 2.6); if (k >= 1 && !m.hit) { m.hit = 1; audio.play('sl_thud', a.n.position, 0.5); fx.emit(8, MEAL.x, 0.2, MEAL.z, { color: '#e8d8c8', speed: 2.4, up: 1.6, size: 0.22, life: 0.7, drag: 1.4 }); } sq = k < 1 ? 1.12 : 1; if (m.t > 1.7) { m.phase = 'sit'; m.t = 0; m.hit = 0; } }
    m.kinds.forEach((o, i) => size(o, i === m.kind && m.phase !== 'gone' ? 1 : 0)); m.n.position.set(lerp(-14.1, a.x, fly1), y + (m.hop > 0 ? arc(m.hop) * 1.2 : 0), lerp(-9.6, a.z, fly1)); m.hop = Math.max(0, (m.hop || 0) - dt * 1.6); m.n.rotation.set((1 - fly1) * TAU, 0.5 + (m.hop || 0) * 3, 0); m.n.scale.set(1, sq, 1); chute.shake = Math.max(0, chute.shake - dt); chute.n.scale.set(1 - 0.1 * Math.sin(chute.shake * 16) * chute.shake, 1 + 0.16 * Math.sin(chute.shake * 16) * chute.shake, 1 - 0.1 * Math.sin(chute.shake * 16) * chute.shake);
  }
  function eat() { nib.t = 0; nib.burped = 0; audio.play('sl_growl', nib.root.position, 0.6); }
  function poseNob(dt, t) {
    const n = nob; n.trick = Math.max(0, n.trick - dt); const tr = n.trick > 0, k = 1 - n.trick / 3.2; n.a0 += dt * (tr ? -9 : 4.2) * (n.trick > 2.2 ? 0 : 1); const [x, z] = round(n.a0, 19.4), ry = Math.PI - n.a0 * RAD - HALF + Math.PI, up = Math.max(M.float, M.up, M.wind * 0.8, M.jelly * 0.7, M.dance * 0.8); n.root.position.set(x, 0, z); n.root.rotation.set(0, ry + (tr && k > 0.75 ? smoothstep(0.75, 1, k) * TAU : 0), 0); n.root.scale.setScalar(1);
    const st = t * (M.tiny ? 13 : tr ? 8 : 5), br = Math.sin(t * 3.4); n.body.position.y = 3.0 + Math.abs(Math.sin(st)) * 0.1; n.body.rotation.set(0.12, 0, Math.sin(st) * 0.04); for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, p = st + i * Math.PI; n.boot[i].position.set(s * 0.42, Math.max(0, Math.sin(p)) * 0.4, Math.cos(p) * 0.62); n.boot[i].rotation.x = Math.max(0, Math.sin(p)) * 0.4; }
    const tip = n.trick > 1.9 ? arc((3.2 - n.trick) / 1.3) : 0; n.hat.position.set(0, 1.75 + tip * 1.5 + M.shock * 0.8, 0); n.hat.rotation.set(0, tip * 6, tip * 0.4 + Math.sin(st) * 0.03); n.face.position.y = 1.05 + Math.sin(t * 6) * 0.03; const hx = [-0.5 + br * 0.35, 0.85], L = [lerp(hx[0], -1.4, up), lerp(-0.6, 1.9 + br * 0.4, up), lerp(1.0, 0.2, up)]; n.hand[0].position.set(...L); n.hand[1].position.set(lerp(lerp(0.75 + br * 0.3, 0.9, tip), 1.4, up), lerp(lerp(0.1, 1.9, tip), 1.9 - br * 0.4, up), lerp(0.95, 0.2, up)); n.broom.position.set(-0.55 + br * 0.55, -2.1, 1.7 + Math.cos(t * 3.4) * 0.12); n.broom.rotation.set(-0.35, 0, -0.42 + br * 0.1);
    if (!M.tiny && frame1 % 22 === 0 && br > 0) { worldOf(n.broom, 0, -0.5, 0, wq); fx.emit(2, wq.x, 0.2, wq.z, { color: '#e0d0c8', speed: 1, up: 1.2, size: 0.15, life: 0.8, drag: 1.2 }); }
  }
  function poseDor(dt, t) {
    const d = dor; d.turbo = Math.max(0, d.turbo - dt); const go = smoothstep(0, 0.6, d.turbo), sp = 1.1 + go * 13 + M.dance * 3; d.step += dt * sp; power = go; d.n.position.set(0, 1.18 + Math.abs(Math.sin(d.step * 2)) * 0.05 * (1 + go), -0.2 + go * Math.sin(t * 3) * 0.3); d.n.rotation.set(-go * 0.12, 0, Math.sin(d.step) * 0.04); d.n.scale.setScalar(1); const k = M.tiny || M.jelly || M.bub; if (k || M.float || M.wind) { worldOf(d.root, d.n.position.x, d.n.position.y, d.n.position.z, wq); } d.leg.forEach((l, i) => { l.rotation.x = Math.sin(d.step * 2 + (i === 0 || i === 3 ? 0 : Math.PI)) * (0.45 + go * 0.4); }); d.head.rotation.set(Math.sin(d.step * 2) * 0.05 - go * 0.2, Math.sin(t * 0.7) * 0.3 * (1 - go), 0); d.head.position.z = 1.25 + go * 0.25; d.belt.forEach((b, i) => { b.position.z = 2.4 - ((d.step * 0.55 + i * 0.8) % 4.8); });
    const br = 0.55 + 0.12 * Math.sin(d.step * 2) + go * 0.45; recolour(d.glass, pc.setRGB(Math.min(1, br * 1.15), Math.min(1, br), br * 0.55)); d.bulb.scale.setScalar(1 + go * (0.35 + 0.08 * Math.sin(t * 15))); worldOf(d.bulb, 0, 0, 0, wq); hBulb.x = wq.x; hBulb.y = wq.y; hBulb.z = wq.z; hBulb.k = 0.55 + go * 0.8; hBulb.day = 0.12 + go * 0.8;
  }
  function poseBlo(dt, t) {
    const b = blo; b.puff = Math.max(0, b.puff - dt); const p = b.puff > 0 ? spring(clamp01((3.2 - b.puff) / 0.5)) * smoothstep(0, 0.6, b.puff) : 0, a = t * 0.55, x = Math.sin(a) * 0.95 * (1 - p), z = (0.35 + Math.cos(a * 1.3) * 0.7) * (1 - p), y = 3.9 + Math.sin(t * 0.8) * 1.05 * (1 - p); b.n.position.set(x, y, z); b.n.rotation.set(Math.cos(t * 0.8) * -0.15, Math.cos(a) * 0.9 * (1 - p), Math.sin(t * 1.4) * 0.08); b.n.scale.setScalar(1 + p * 0.95); b.fin.forEach((f, i) => { f.rotation.y = (i ? -1 : 1) * Math.sin(t * (p ? 16 : 5)) * 0.6; }); b.tail.rotation.y = Math.sin(t * 4) * 0.5; b.eyes.forEach((e) => { const k = 1 + p * 0.25; e.scale.set(k, (t % 3.7 < 0.14 ? 0.2 : 1) * k, k); });
    for (const u of b.bub) { const k = (t * (0.22 + p * 0.5) + u.p) % 1; u.o.position.set(Math.sin(u.i * 2.4 + t) * 1.3, 1.6 + k * 4.5, Math.cos(u.i * 2.4) * 1.3); size(u.o, 0.13 + 0.05 * (u.i % 3)); }
  }
  function poseChoir(dt, t) { choir.sing = Math.max(0, choir.sing - dt); const T = 5.2 - choir.sing; choir.g.forEach((g) => { const on = choir.sing > 0 ? smoothstep(g.i * 0.35, g.i * 0.35 + 0.2, T) * smoothstep(0, 0.4, choir.sing) : 0, s = g.g.userData.s, st = on * (0.25 + 0.12 * Math.sin(t * 9 + g.i)) + M.dance * 0.2 * Math.abs(Math.sin(t * TAU + g.i)); g.g.scale.setScalar(1); s[1] = 1 + st + Math.sin(t * 1.8 + g.i) * 0.02; s[0] = s[2] = 1 - st * 0.35; g.g.position.y = 0.12 + on * 0.45; g.g.rotation.set(0, Math.sin(t * 0.8 + g.i) * 0.3, Math.sin(t * 2 + g.i) * 0.07 * (1 + on * 2)); const k = 0.05 + on * (0.17 + 0.07 * Math.sin(t * 11 + g.i * 2)); g.m.userData.s[1] = k; g.m.userData.s[0] = 0.12 + on * 0.06; g.m.position.set(0, 0.72 * s[1], 0.5 * s[0] + 0.02); g.l.position.set(0, 2.12 + on * 1.0 + M.shock * 0.6, 0); g.l.rotation.z = on * Math.sin(t * 7 + g.i) * 0.25; }); }
  function poseMud(dt, t) {
    const m = mud; m.fast = Math.max(0, m.fast - dt); const sp = 1 + 5 * smoothstep(0, 0.5, m.fast); m.t += dt * sp * 0.75; m.gulp = Math.max(0, m.gulp - dt * 2.2); for (const s of m.slots) { const u = (m.t + s.i * 2.9) % 11.6, x = u - 5.8, before = x < 0, k = smoothstep(0, 0.6, u) * (1 - smoothstep(11.1, 11.6, u)), hideMe = Math.abs(x) < 1.95; if (s.was < -1.9 && x >= -1.9) { m.gulp = 1; audio.play('sl_muddle', m.root.position, m.fast ? 0.5 : 0.16, 0.9 + s.i * 0.08); } if (s.was < 1.95 && x >= 1.95 && x < 3) { worldOf(m.root, 2.2, 3.6, 0, wq); fx.emit(7, wq.x, wq.y, wq.z, { color: PARTY, speed: 1.4, up: 2.6, size: 0.14, life: 0.7 }); m.gulp = Math.max(m.gulp, 0.6); } s.was = x; s.n.position.set(x, 3.42 + arc((u * 1.1) % 1) * 0.1 + (x > 1.9 && x < 3.2 ? arc((x - 1.9) / 1.3) * 0.9 : 0), 0); s.n.rotation.y = before ? 0.4 : -0.5 + u; size(s.a, before && !hideMe ? k : 0); size(s.b, !before && !hideMe ? k : 0); }
    const g = arc(m.gulp); m.box.scale.set(1 + g * 0.12 + 0.012 * Math.sin(t * 9 * sp), 1 - g * 0.16 + 0.012 * Math.cos(t * 9 * sp) + M.dance * 0.06 * Math.sin(t * TAU), 1 + g * 0.1); m.box.rotation.z = Math.sin(t * 7 * sp) * 0.012 * sp + M.jelly * Math.sin(t * 5) * 0.06; m.cog.forEach((c, i) => { c.rotation.z = (i ? -0.78 : 1) * m.t * 2.4; }); m.ribs.forEach((r, i) => { r.position.x = -5.4 + ((m.t + i * 1.08) % 10.8); });
  }
  function poseCoil(dt, t) {
    const c = coil; c.hot = Math.max(0, c.hot - dt); const h = smoothstep(0, 0.5, c.hot); if (h > M.shock) M.shock = h; pc.setRGB(1, 0.62 + 0.2 * Math.sin(t * 1.7), 0.95); recolour(c.orb, pc); c.orb.scale.setScalar(1 + 0.04 * Math.sin(t * 3) + h * 0.22); hCoil.k = 0.7 + h * 0.6 + 0.08 * Math.sin(t * 5); hCoil.day = 0.3 + h * 0.5;
    c.arcs.forEach((A, i) => { const a = i * 1.257 + t * 0.35 + Math.sin(t * 0.8 + i) * 0.5, r = 2.5 + h * 2.6 + 0.5 * Math.sin(t * 1.3 + i * 2), y1 = 10.4 + Math.sin(t * 0.9 + i * 1.7) * 1.6 - 0.6; let px = Math.sin(a) * 1.2, py = 10.4, pz = Math.cos(a) * 1.2; A.forEach((o, k) => { const u = (k + 1) / 5, w = Math.sin(u * Math.PI) * (0.45 + h * 0.3), nx = Math.sin(a + Math.sin(t * 6 + k * 2 + i) * 0.16) * lerp(1.2, r, u), nz = Math.cos(a + Math.sin(t * 6 + k * 2 + i) * 0.16) * lerp(1.2, r, u), ny = lerp(10.4, y1, u) + Math.sin(t * 7 + k * 2.3 + i) * w; aim(o, px, py, pz, nx, ny, nz); const wd = (0.09 - u * 0.05) * (1 + h * 0.7); o.userData.s[0] = o.userData.s[2] = wd; px = nx; py = ny; pz = nz; }); });
  }
  function poseBits(dt, t) {
    { const s = scope; s.look = Math.max(0, s.look - dt); const T = 4 - s.look, on = s.look > 0 ? smoothstep(0, 0.9, T) * (1 - smoothstep(3.1, 4, T)) : 0; wp.copy(camera.position).sub(wq.set(SX, 3.7, SZ)); const ya = Math.atan2(wp.x, wp.z), pi = Math.atan2(wp.y, Math.hypot(wp.x, wp.z)); s.turn.rotation.set(-lerp(0.72 + Math.sin(t * 0.4) * 0.12, pi, on), lerp(2.1 + Math.sin(t * 0.17) * 0.8, 2.1 + angle(2.1, ya), on), 0); const op = on > 0.6 ? spring((on - 0.6) * 2.5) : 0; size(s.eye, op); if (op > 0) { s.eye.rotation.set(Math.sin(t * 2) * 0.12, Math.sin(t * 2.7) * 0.25, 0); s.eye.scale.y = Math.max(TINY, op * ((T > 1.8 && T < 1.95) || (T > 2.2 && T < 2.35) ? 0.1 : 1)); } }
    { const G = glug; if (G.play >= 0) { const was = G.play; G.play += dt; NOTES.forEach((n, i) => { const at = 0.1 + i * 0.24; if (was <= at && G.play > at) { G.t[n].v = 9; worldOf(G.t[n].n, 0, 4.3, 0, wq); fx.emit(4, wq.x, wq.y, wq.z, { color: HOT[n % 6], speed: 1, up: 4, size: 0.15, life: 0.8 }); } }); if (G.play > 4.6) G.play = -1; } for (const u of G.t) { u.v += (-u.h * 60 - u.v * 4) * dt; u.h = clamp(u.h + u.v * dt, -0.4, 1.4); const h = 1.0 + ((u.i * 3) % 5) * 0.3 + Math.sin(t * 1.2 + u.i) * 0.1 + u.h + M.dance * 0.6 * Math.abs(Math.sin(t * TAU + u.i)); u.l.userData.s[1] = Math.max(0.3, h); u.b.position.set(0, h + 0.2 + Math.max(0, u.h) * 0.9, 0); } }
    { const b = btn, T = b.press; let lid = 0, dn = 0; if (T > 0) { b.press = Math.max(0, T - dt); const q = 2.6 - T; lid = smoothstep(0, 0.3, q) * (1 - smoothstep(2.0, 2.5, q)); dn = smoothstep(0.35, 0.45, q) * (1 - smoothstep(0.7, 0.9, q)); if (q > 0.45 && !b.went) { b.went = 1; dropBalls(); } } b.cover.rotation.x = -lid * 1.7; b.knob.position.y = 4.7 - dn * 0.32; }
    { const B1 = balls; if (B1.on > 0) { show('balls'); B1.on = Math.max(0, B1.on - dt); B1.t += dt; for (const b of B1.l) { b.vy -= 17 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; if (b.y < b.r) { b.y = b.r; if (b.vy < -3) { b.vy *= -0.72; if (Math.random() < 0.3) audio.play('sl_ball', b.o.position, 0.5, 0.8 + Math.random() * 0.6); } else b.vy = 0; b.vx *= 0.995; b.vz *= 0.995; } const r = Math.hypot(b.x, b.z); if (r > WALL - 1.5) { const nx = b.x / r, nz = b.z / r, d = b.vx * nx + b.vz * nz; if (d > 0) { b.vx -= 1.7 * d * nx; b.vz -= 1.7 * d * nz; } } b.o.parent.position.set(b.x, b.y, b.z); b.o.parent.rotation.set(b.z / b.r, 0, -b.x / b.r); size(b.o.parent, b.r * smoothstep(0, 0.6, B1.on)); } } }
    { const m = mor; let k = 1, rz = 0, tg = 0; if (m.act >= 0) { m.act += dt; const T = m.act; k = T < 0.35 ? 1 - smoothstep(0, 0.35, T) : spring((T - 0.75) / 0.5); rz = T < 0.6 ? 0 : T < 3 ? Math.PI : Math.PI * (1 + smoothstep(3, 3.5, T)); tg = smoothstep(1.4, 1.6, T) * (1 - smoothstep(2.6, 2.8, T)); if (T > 3.6) m.act = -1; } size(m.f, k); m.f.rotation.z = rz; m.f.position.y = -0.4 + (rz && rz < 4 ? 0.7 : 0); const dx = clamp(angle(PB.ry, Math.atan2(camera.position.x - PB.x, camera.position.z - PB.z)) * 0.11, -0.12, 0.12) * (Math.cos(rz) || 1), bl = t % 5.3 < 0.15 ? 0.1 : 1; m.p.forEach((p, i) => { p.position.set((i ? 1 : -1) * 0.38 + dx, 0.45 + Math.sin(t * 0.6) * 0.03, 0.38); p.scale.y = bl; }); m.tongue.userData.s[1] = 0.01 + tg * (0.7 + 0.15 * Math.sin(t * 16)); m.tongue.position.y = -0.48 - tg * 0.35; m.n.rotation.z = Math.sin(t * 9) * 0.03 * (m.act >= 0 ? 1 : 0); }
    { const c = cuc; c.t += dt; if (c.t > 34) cuckoo(); let k = 0, dr = 0; if (c.act >= 0) { c.act += dt; const T = c.act; dr = smoothstep(0, 0.2, T) * (1 - smoothstep(3.0, 3.3, T)); k = smoothstep(0.15, 0.4, T) * (1 - smoothstep(2.6, 3.0, T)); if (T > 3.4) c.act = -1; } c.doors.forEach((d, i) => { d.rotation.y = (i ? 1 : -1) * dr * 1.9; }); c.kinds.forEach((o, i) => size(o, i === c.kind && k > 0.02 ? 0.5 + 0.7 * k : 0)); c.out.position.z = 0.2 + k * 1.1 + arc((c.act * 2) % 1) * 0.3 * k; c.out.rotation.set(Math.sin(t * 12) * 0.16 * k, 0, 0); c.pend.rotation.z = Math.sin(t * 2.6) * 0.32; c.hands[0].parent.rotation.z = -t * 0.5; c.hands[1].parent.rotation.z = -t * 0.05; c.n.rotation.z = Math.sin(t * 13) * 0.04 * k; }
    { const r = rug; let k = 0, f = 0; if (r.act >= 0) { r.act += dt; const T = r.act; f = smoothstep(0, 0.35, T) * (1 - smoothstep(3.6, 3.9, T)); k = spring(smoothstep(0.2, 0.7, T)) * (1 - smoothstep(3.1, 3.6, T)); if (T > 4) r.act = -1; } r.flap.rotation.x = -f * 1.9; r.man.position.y = lerp(-5.2, 0.5, k); size(r.man, k > 0.01 ? 1 : 0); r.man.rotation.y = 0.05 + Math.sin(t * 2.2) * 0.25; r.broom.rotation.set(-0.2, 0, Math.sin(t * 13) * 0.28); }
    { const b = bird; if (b.act >= 0) { show('bird'); b.act += dt; const T = b.act, k = smoothstep(0, 1.1, T) * (1 - smoothstep(4.2, 5.2, T)); b.n.position.set(b.x * 1.13, lerp(-5, 7.4, k), b.z * 1.13); b.n.rotation.y = b.ry; b.neck.rotation.set(0.12 + Math.sin(t * 2) * 0.05, Math.sin(t * 1.5) * 0.35, Math.sin(t * 2.4) * 0.22); if (T > 1.4 && !b.honk) { b.honk = 1; audio.play('sl_honk', b.n.position); } if (T > 5.3) b.act = -1; } }
    for (const s of splats) { if (s.t > 5) { size(s.n, 0); continue; } s.t += dt; size(s.n, spring(s.t / 0.35) * (1 - smoothstep(3.6, 5, s.t))); }
    for (const a of actors) if (a.loose && a !== meal.a) { a.n.position.set(a.x, a.y, a.z); a.n.rotation.set(0, a.ry, 0); a.n.scale.setScalar(1); if (a.kick > 0) { a.kick = Math.max(0, a.kick - dt * 1.2); a.n.position.y += arc(a.kick) * 1.8; a.n.rotation.y += a.kick * TAU; } }
  }
  function dropBalls() { balls.on = 7.5; balls.t = 0; audio.play('sl_press', btn.root.position); for (const b of balls.l) { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * 13; b.x = Math.sin(a) * r; b.z = Math.cos(a) * r - 5; b.y = 16 + Math.random() * 14; b.vx = (Math.random() - 0.5) * 7; b.vz = (Math.random() - 0.5) * 7; b.vy = 0; } }
  function cuckoo() { cuc.t = 0; if (cuc.act >= 0) return; cuc.act = 0; cuc.kind = (cuc.kind + 1) % 3; audio.play(['sl_moo', 'sl_glub', 'sl_boing'][cuc.kind], cuc.n.position, 0.7); }
  function peek(i) { let n = ((i % SIDES) + SIDES) % SIDES; while (SOLID.has(n)) n = (n + 1) % SIDES; if (bird.act >= 0) return; const b = bay(n); Object.assign(bird, { act: 0, honk: 0, x: b.x, z: b.z, ry: b.ry }); audio.play('sl_flap', b, 0.8); }

  function poseHair(t) { if (!M.hair) return; for (const l of locks) { const k = spring(clamp01(M.hair * 1.7 - l.d * 0.7)); l.n.scale.set(l.s * Math.max(k, TINY), l.s * Math.max(k, TINY), l.s * Math.max(k, TINY)); l.n.rotation.z = Math.sin(t * 1.9 + l.p) * 0.12; l.n.rotation.x = Math.sin(t * 1.5 + l.p) * 0.08; } }
  function poseLights(t) {
    const L = clamp01(lampK), party = M.lights;
    for (const [m, list] of [[ptsA, haloA], [ptsB, haloB]]) { const P = m.geometry.attributes.position.array, Q = m.geometry.attributes.color.array; let any = false; hMirror.k = party * 0.6; hMirror.day = party * 0.6; hMirror.y = mirror.position.y; for (let i = 0; i < list.length; i++) { const h = list[i], o = i * 3; if (h.o) { const e = h.o.matrixWorld.elements; P[o] = e[12]; P[o + 1] = e[13] + h.up; P[o + 2] = e[14]; } else { P[o] = h.x; P[o + 1] = h.y; P[o + 2] = h.z; } const k = h.k * Math.max(L, h.day || 0) * (h === hMirror ? 1 : 1 + 0.6 * power); if (k > 0.02) any = true; Q[o] = h.c.r * k; Q[o + 1] = h.c.g * k; Q[o + 2] = h.c.b * k; } m.visible = any; if (any) { m.geometry.attributes.position.needsUpdate = true; m.geometry.attributes.color.needsUpdate = true; } }
    pools.visible = L > 0.03 || party > 0.02; if (!pools.visible) return; const y = 0.1 + (M.cold ? 0.4 * M.cold : 0) + Math.max(0, M.foam); let n = 0; for (const l of LAMPS) setPool(n++, l.x, y, l.z, 9.5, pc.copy(l.c1 || (l.c1 = C(l.c))), 0.5 * L * (1 + power * 0.8) * (1 - party));
    setPool(n++, POT.x, y + 0.02, POT.z, 8, hPot.c, 0.55 * L); setPool(n++, COIL.x, y + 0.02, COIL.z, 7, hCoil.c, 0.5 * L); setPool(n++, hBulb.x, y + 0.02, hBulb.z, 6, hBulb.c, 0.6 * Math.max(L, power * 0.6));
    for (let k = 0; n < POOLS; k++, n++) { const a = t * (0.55 + (k % 3) * 0.13) + k * 0.9, r = 6 + 9 * Math.abs(Math.sin(t * 0.31 + k * 1.3)); pc.setHSL((k * 0.17 + t * 0.06) % 1, 1, 0.6); setPool(n, Math.sin(a) * r, y + 0.03, -4 + Math.cos(a) * r, 6.2, pc, 1.05 * party); }
    poolGeo.attributes.position.needsUpdate = true; poolGeo.attributes.color.needsUpdate = true;
  }
  function applyMats(t) {
    const d = 1 - M.dim; pd.setHSL(0.78 + 0.16 * Math.sin(t * 0.5), 0.9, 0.5).multiplyScalar(0.09 * M.lights);
    for (const m of lit) { m.color.copy(m === wallMat ? wallC : WHITE).lerp(tintC, M.tint * 0.92).multiplyScalar(d); m.emissive.copy(tintC).multiplyScalar(0.3 * M.tint * (M.tint > 0.5 ? 1 : 0.2)); if (M.lights) m.emissive.add(pd); }
    glowMat.color.copy(WHITE).lerp(tintC, M.tint * 0.75); chartMat.color.copy(WHITE).lerp(tintC, M.tint * 0.5); fx.mesh.material.color.copy(WHITE);
    const q = M.up * Math.PI + M.sway; room.quaternion.setFromAxisAngle(axis, q); if (q === 0) room.position.set(0, 0, 0); else { wp.copy(pivot).applyQuaternion(room.quaternion); room.position.copy(pivot).sub(wp); }
  }

  // ---------------------------------------------------------- taps
  const QUIPS = ['EUREKA-ISH!', 'MIND MY HAIR!', 'WHAT DOES THIS DO?', 'TWO, PLEASE!'], quip = { prof: 0, rug: 0 };
  const tapProf = () => { prof.say = 2; prof.fly = 3; prof.lagV += 14; audio.play('sl_prof', prof.root.position); say(QUIPS[quip.prof++ % 4], prof.head, 2.8, 2, 1); sched.play('prof', 2.4, () => {}); };
  const tapBot = () => { bot.pop = 1; bot.spinT = 1.4; bot.jump = 1; audio.play('sl_robot', bot.root.position); audio.play('sl_toast', bot.root.position); say(['TOAST?', 'OOPSIE!', 'I HELPED!'][(bot.n = (bot.n || 0) + 1) % 3], bot.head, 2.9, 1.8, 0.9); worldOf(bot.head, 0, 2, 0, wq); fx.emit(14, wq.x, wq.y, wq.z, { color: ['#e8a84a', '#ffdf9a'], speed: 2.6, up: 5, size: 0.14, life: 1 }); sched.play('bot', 1.6, () => {}); };
  const tapNib = () => { nib.poke = 1.2; if (nib.t < 0 && meal.phase === 'sit') eat(); else audio.play('sl_growl', nib.root.position); sched.play('nib', 5, () => {}); };
  const tapChute = () => { chute.shake = 1; audio.play('sl_chute', chute.n.position); if (meal.phase === 'gone') meal.t = 9; else { meal.hop = 1; nib.hunger = Math.min(nib.hunger, 2.5); } fx.emit(16, -14, 4.8, -10.2, { color: ['#ffffff', '#ffd8a0', '#ff8ac0'], speed: 1.8, up: 7, size: 0.24, life: 1.5, g: 5, drag: 0.6 }); sched.play('chute', 1.6, () => {}); };
  const tapNob = () => { nob.trick = 3.2; audio.play('sl_nobody', nob.root.position); say('NOBODY HERE!', nob.hat, 1.2, 1.9, 0.9); sched.play('nob', 3, () => {}); };
  const tapBlo = () => { blo.puff = 3.2; audio.play('sl_tank', blo.root.position); fx.emit(12, TANK.x, 7.8, TANK.z, { color: ['#8af0ff', '#ffffff'], speed: 2.4, up: 5, size: 0.18, life: 1 }); sched.play('blo', 2.6, () => {}); };
  const tapDor = () => { dor.turbo = 5; audio.play('sl_turbo', dor.root.position); say('WHIRRRR!', dor.head, 2, 1.7, 0.9); sched.play('dor', 3, () => {}); };
  const tapChoir = () => { choir.sing = 5.2; audio.play('sl_choir', choir.root.position); sched.play('choir', 4.5, () => {}); };
  const tapMud = () => { mud.fast = 4; mud.gulp = 1; audio.play('sl_cogs', mud.root.position); sched.play('mud', 3, () => {}); };
  const tapCoil = () => { coil.hot = 4; audio.play('sl_zap', null, 0.8); audio.play('sl_giggle', null); fx.emit(30, COIL.x, 11.8, COIL.z, { color: ['#ffb8f0', '#ffffff', '#c8a0ff'], sphere: true, speed: 5, size: 0.16, life: 0.9, g: 0, drag: 1 }); say('THAT TICKLES!', prof.head, 3.4, 2, 0.9); sched.play('coil', 3, () => {}); };
  const tapScope = () => { scope.look = 4; audio.play('sl_scope', scope.root.position); sched.play('scope', 4, () => {}); };
  const tapGlug = () => { glug.play = 0; audio.play('sl_tubes', glug.root.position); sched.play('glug', 4.2, () => {}); };
  const tapBtn = () => { if (btn.press > 0) return; btn.press = 2.6; btn.went = 0; audio.play('sl_click', btn.root.position); sched.play('btn', 5, () => {}); };
  const tapMor = () => { if (mor.act < 0) mor.act = 0; audio.play('sl_portrait', mor.n.position); sched.play('mor', 3.4, () => {}); };
  const tapRug = () => { if (rug.act >= 0) return; rug.act = 0; audio.play('sl_knock', rug.n.position); say(['KEEP IT DOWN!', 'I AM IN THE BATH!', 'SOME OF US SLEEP!'][quip.rug++ % 3], rug.man, 4.6, 3, 1); sched.play('rug', 3.6, () => {}); };
  const tapChart = () => { const left = PAIRS.map((p, i) => i).filter((i) => !found.has(i)); hint.id = left.length ? pick(left) : -1; hint.t = 4; audio.play('sl_star', null, 0.7); };
  const tapPot = () => { if (mix.phase === 'one') { autoB = -1; burp(); } else { mix.jolt = 1.4; audio.play('sl_glug', potAt); for (let k = 0; k < 3; k++) fx.emit(5, POT.x, POT.lip + 0.3, POT.z, { color: ['#ffffff', '#c8f4ff', '#8fd8e4'], speed: 1.2, up: 5 + k, size: 0.2, life: 1.1 }); for (const b of potions) if (b.f < 0) b.hop = Math.max(b.hop, 0.999 - b.i * 0.09); } };
  const items = [], item = (name, o, x, y, z, r, act, pri = 0, on = null) => items.push({ name, o, x, y, z, r, act, pri, on });
  for (const b of potions) { item(b.key, b.n, 0, 1.0, 0, 1.55, () => add1(b.i), 7); item(b.key, b.n, 0, 2.5, 0, 1.15, () => add1(b.i), 7); }
  item('sl_vessel', pot, 0, 0, 0, 2.7, tapPot, 3); item('sl_vessel', pot, 0, 2.8, 0, 1.5, tapPot, 3); item('sl_vessel', duck.n, 0, 4, 0, 4.5, () => { audio.play('sl_quack', duck.n.position); }, 1, () => layers.duck.on); item('sl_prof', prof.hips, 0, 0.6, 0, 1.4, tapProf, 5); item('sl_prof', prof.head, 0, 1, 0, 1.4, tapProf, 5); item('sl_robot', bot.head, 0, 0.9, 0, 1.8, tapBot, 5); item('sl_plant', nib.head, 0, 0, 0.3, 1.8, tapNib, 4); item('sl_plant', nib.root, 0, 1.2, 0, 1.9, tapNib, 2); item('sl_chute', chute.n, 0, 3.4, 0, 2.2, tapChute, 2); item('sl_chute', meal.n, 0, 1.2, 0, 1.5, tapChute, 1); item('sl_nobody', nob.body, 0, 0, 0, 1.9, tapNob, 5); item('sl_nobody', nob.root, 0, 0.6, 0, 1.2, tapNob, 5); item('sl_tank', blo.root, 0, 3, 0, 2.3, tapBlo, 1); item('sl_tank', blo.root, 0, 5.6, 0, 2.3, tapBlo, 1);
  item('sl_tortoise', dor.body, 0, 0.5, 0, 1.7, tapDor, 4); item('sl_tortoise', dor.bulb, 0, 0, 0, 1.1, tapDor, 3); for (const g of choir.g) item('sl_gherkins', g.n, 0, 1.1, 0, 1.3, tapChoir, 2); item('sl_muddler', mud.root, 0, 4.6, 0, 2.6, tapMud, 2); for (const x of [-3.8, 3.8]) item('sl_muddler', mud.root, x, 3.3, 0, 1.6, tapMud, 1); item('sl_tickler', coil.n, 0, 10.4, 0, 1.9, tapCoil, 2); item('sl_tickler', coil.n, 0, 6, 0, 1.3, tapCoil, 0); item('sl_scope', scope.turn, 0, 0, 2.2, 1.6, tapScope, 2); item('sl_scope', scope.turn, 0, 0, -1.2, 1.6, tapScope, 2); for (const g of glug.t) item('sl_tubes', g.n, 0, 2, 0, 1.3, tapGlug, 1); item('sl_button', btn.root, 0, 4.8, 0, 1.3, tapBtn, 4); item('sl_portrait', mor.n, 0, 0, 0, 2.6, tapMor, 2); item('sl_cuckoo', cuc.n, 0, 0.2, 0, 2.1, cuckoo, 2); item('sl_rug', rug.n, 0, 0.1, 0, 2.3, tapRug, 1); item('sl_rug', rug.man, 0, 2, 0, 1.6, tapRug, 2, () => rug.act >= 0); for (const a of actors) if (a.loose && a !== meal.a) item('sl_floor', a.n, 0, 0.9, 0, 1.2, () => { a.kick = 1; audio.play('sl_boing', a.n.position, 0.7, 1.2); }, 0);
  const ray = new THREE.Raycaster(), inv = new THREE.Matrix4(), solids = [floorMesh, wallMesh, stillMesh, chartMesh];
  function find(px, py) {
    camera.updateMatrixWorld(); room.updateMatrixWorld(); ray.setFromCamera({ x: (px / window.innerWidth) * 2 - 1, y: 1 - (py / window.innerHeight) * 2 }, camera); const wall = ray.intersectObjects(solids, false)[0]; inv.copy(room.matrixWorld).invert(); const O = ray.ray.origin.applyMatrix4(inv), D = ray.ray.direction.transformDirection(inv), perPx = (2 * Math.tan((camera.fov * RAD) / 2)) / window.innerHeight; if (wall) wall.point.applyMatrix4(inv); let best = null, score = 1e9;
    for (const it of items) { if (it.on && !it.on()) continue; it.o.localToWorld(wp.set(it.x, it.y, it.z)); wp.sub(O); const along = wp.dot(D); if (along < 1) continue; const off = Math.sqrt(Math.max(0, wp.lengthSq() - along * along)), r = Math.max(it.r, along * perPx * 26); if (off > r || (wall && along - it.r * 1.5 > wall.distance)) continue; const s = along - it.pri + (off / r) * 4; if (s < score) { score = s; best = it; } }
    return { best, wall, O, D };
  }
  function tap(px, py) {
    const { best, wall, O, D } = find(px, py); ctx.touched(); if (mix.phase === 'idle') autoWait = Math.max(autoWait, 16);
    if (best) { best.act(); return best.name; }
    if (!wall && sunDisc.visible) { sunDisc.getWorldPosition(wp).project(camera); if (wp.z < 1 && Math.hypot(((wp.x + 1) / 2) * window.innerWidth - px, ((1 - wp.y) / 2) * window.innerHeight - py) < 60) { cycleTime(); return 'sun'; } }
    if (wall && wall.object === chartMesh) { tapChart(); return 'sl_chart'; }
    if (wall && wall.object === stillMesh) { const p = wall.point, r = Math.hypot(p.x - BENCH.x0, p.z - BENCH.z); if (Math.abs(r - BENCH.r) < 2.2 && p.y < 2.4 && p.z > 0) { let b = null, d = 2.3; for (const q of potions) { const e = Math.hypot(q.x - p.x, q.z - p.z); if (e < d) { d = e; b = q; } } if (b) { add1(b.i); return b.key; } } }
    if (!wall || wall.object === wallMesh) { let x = O.x, z = O.z, dx = D.x, dz = D.z; const a = dx * dx + dz * dz || 1e-6, b = x * dx + z * dz, c = x * x + z * z - WALL * WALL, k = (-b + Math.sqrt(Math.max(0, b * b - a * c))) / a; x += dx * k; z += dz * k; peek(Math.round(((Math.atan2(x, -z) / TAU) * SIDES + SIDES) % SIDES)); return 'sl_window'; }
    const p = wall.point, s = splats[nextSplat++ % splats.length]; s.t = 0; s.n.position.set(p.x, wall.object === floorMesh ? 0.02 : p.y, p.z); s.n.rotation.y = Math.random() * TAU; if (wall.object !== floorMesh) s.t = 9; audio.play('sl_splat', p); const c = HOT[(nextSplat - 1) % splats.length]; fx.emit(16, p.x, p.y + 0.2, p.z, { color: [c, '#ffffff'], speed: 2.6, up: 5.5, size: 0.18, life: 0.9 }); return 'sl_floor';
  }
  BENCH.x0 = 0;

  // ---------------------------------------------------------- lifecycle
  let choirWait = 20, birdWait = 38;
  function step(dt, t) {
    now = t; stepMix(dt); stepEffect(dt); poseCoil(dt, t); poseBits(dt, t); poseProf(dt, t); poseBot(dt, t); poseNib(dt, t); poseNob(dt, t); poseDor(dt, t); poseBlo(dt, t); poseChoir(dt, t); poseMud(dt, t);
    dorRoom(true); for (const a of actors) affect(a, t); dorRoom(false); posePotions(dt, t); posePot(dt, t); poseHair(t); applyMats(t); for (const k of EXTRA) layers[k].mesh.visible = layers[k].on; rig.updateMatrixWorld();
    if (!active) { choirWait -= dt; if (choirWait < 0) { choirWait = 40 + Math.random() * 25; choir.sing = 5.2; audio.play('sl_choir', choir.root.position, 0.35); } birdWait -= dt; if (birdWait < 0) { birdWait = 48 + Math.random() * 30; peek(0); } }
  }
  // Doris stands on her treadmill, whose node is turned and moved; affect() thinks in the room's space, so take her there and back.
  function dorRoom(on) { const n = dor.n, c = Math.cos(TREAD.ry), s = Math.sin(TREAD.ry), p = n.position; if (on) { const x = p.x * c + p.z * s + TREAD.x, z = -p.x * s + p.z * c + TREAD.z; p.set(x, p.y, z); n.rotation.y += TREAD.ry; } else { const x = p.x - TREAD.x, z = p.z - TREAD.z; p.set(x * c - z * s, p.y, x * s + z * c); n.rotation.y -= TREAD.ry; } }
  const api = {
    group, presets: PRESETS,
    camera: { pos: [0, 11.8, 22.6], target: [0, 4.8, 0], minDistance: 13, maxDistance: 23.6, maxPolarAngle: 1.36 },
    fog: { near: 95, far: 460, color: 'horizon' }, sounds: makeSounds(), loopNames: ['sl_day', 'sl_night'],
    joins: ['sl_red', 'sl_orange', 'sl_yellow', 'sl_green', 'sl_blue', 'sl_purple', 'sl_vessel', 'sl_chart', 'sl_prof', 'sl_robot', 'sl_plant', 'sl_chute', 'sl_nobody', 'sl_tank', 'sl_tortoise', 'sl_gherkins', 'sl_muddler', 'sl_tickler', 'sl_scope', 'sl_tubes', 'sl_button', 'sl_portrait', 'sl_cuckoo', 'sl_rug', 'sl_window', 'sl_floor'],
    onLighting(cur) { const c = cur.colors, n = cur.nums; lampK = n.lamp; clouds.material.color.copy(c.cloud); outMat.color.copy(c.out); wallC.copy(c.wall); outside.town.visible = lampK > 0.05; townMat.color.setScalar(clamp01(lampK)); },
    onTime(name) { isNight = name === 'night'; audio.setBeds([isNight ? 'sl_night' : 'sl_day']); },
    busy: () => sched.busy() || (active !== null && active.user) || (mix.phase !== 'idle' && !mix.auto), tap,
    update(dt, t) { sched.update(dt); idle.update(dt); step(dt, t); poseLights(t); push(); fx.step(dt); stepTalk(dt); clouds.rotation.y = t * 0.0014; frame1++; },
    debug: { M, mix, layers, items, find, potions, add1, found, room, actors, EFFECTS, DOUBLES, FINALE, start, boom, burp, begin, coming, chartState: () => chartKey, active: () => active, finale: () => { finaleDue = true; }, quiet: (s = 1e9) => { autoWait = s; }, batches, sched, lit, glowMat, chartMat, bot, meal, nib,
      state: () => { const o = []; for (const k in M) o.push(M[k]); o.push(...room.position.toArray(), ...room.quaternion.toArray().map(Math.abs)); for (const m of [...lit, glowMat, chartMat]) o.push(m.color.r, m.color.g, m.color.b, m.emissive ? m.emissive.r + m.emissive.g + m.emissive.b : 0, m.opacity); for (const k in layers) o.push(layers[k].mesh.visible ? 1 : 0); for (const a of actors) { if (a.loose && a !== meal.a) o.push(...a.n.position.toArray(), a.n.rotation.x, a.n.rotation.y, a.n.rotation.z, a.n.scale.x, a.n.scale.y); for (const h of a.heads) o.push(h.scale.x); if (a.who) o.push(a.n.scale.x, a.n.scale.y, a.who === 'nib' ? 0 : a.n.rotation.x * 0); } for (const b of potions) o.push(b.f, b.n.scale.x > 0.9 ? 1 : 0); return o; } },
    dispose() { sched.active.clear(); idle.active.clear(); active = null; disposeObject(group); for (const x of texs) x.dispose(); for (const m of [...lit, glowMat, townMat, outMat, chartMat, poolMat]) m.dispose(); },
  };
  buildSkins(); step(0.001, 0); push();
  return api;
}

// ---------------------------------------------------------------- sounds: every tune and noise here is made up for this scene
function makeSounds() {
  const N = (n) => 440 * Math.pow(2, (n - 69) / 12), many = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
  const chime = (s, at, n, dur, vol) => { s.tone({ at, dur, f: N(n), vol, attack: 0.003 }); s.tone({ at, dur: dur * 0.5, f: N(n) * 3.01, vol: vol * 0.22, attack: 0.002 }); };
  const pipe = (s, at, n, dur, vol) => { for (const [m, v] of [[1, 1], [2, 0.35], [3, 0.12]]) s.tone({ at, dur: dur + 0.04, type: 'triangle', f: N(n) * m, vib: [5, 2.5], vol: vol * v, env: [[0.03, 1], [dur * 0.75, 0.8], [dur, 0]] }); };
  const horn = (s, at, n, dur, vol) => { for (const [m, v] of [[1, 1], [1.006, 0.6], [2, 0.3]]) s.tone({ at, dur: dur + 0.05, type: 'sawtooth', f: [[0, N(n) * m * 0.96], [0.05, N(n) * m]], low: 1700, vol: vol * v, env: [[0.03, 1], [dur * 0.7, 0.75], [dur, 0]] }); };
  const drum = (s, at, v = 0.7) => s.tone({ at, dur: 0.2, f: [[0, 135], [0.17, 46]], vol: v, attack: 0.002 }), tick = (s, at, v = 0.25) => s.noise({ at, dur: 0.05, type: 'highpass', f: 5200, vol: v, attack: 0.001 }), clap = (s, at, v = 0.4) => s.noise({ at, dur: 0.12, f: 1600, q: 1, vol: v, attack: 0.002 });
  const voice = (s, at, dur, pts, vol, low = 1300) => { for (const [m, v] of [[1, 1], [1.5, 0.25], [2.01, 0.45]]) s.tone({ at, dur, type: 'sawtooth', f: pts.map(([q, f]) => [q, f * m]), low, vib: [13, 5], vol: vol * v, env: [[0.03, 1], [dur * 0.65, 0.8], [dur, 0]] }); };
  const blip = (s, at, f, vol = 0.3) => s.tone({ at, dur: 0.11, f: [[0, f], [0.1, f * 1.9]], vol });
  const quack = (s, at, f, vol) => { s.tone({ at, dur: 0.24, type: 'sawtooth', f: [[0, f], [0.06, f * 1.2], [0.22, f * 0.72]], low: 1700, vib: [46, 28], vol }); s.noise({ at, dur: 0.2, f: 1200, q: 3, vol: vol * 0.6, flutter: [46, 0.6] }); };
  const wet = (s, at, dur, vol) => s.noise({ at, dur, f: [[0, 320], [dur * 0.45, 980], [dur * 0.95, 280]], q: 4.5, vol, flutter: [18, 0.6] });
  return {
    sl_day: [16, 0.08, 0, (s) => { // a bubbling room, and somebody plinking about on glass
      s.noise({ dur: 16, type: 'lowpass', f: 260, vol: 0.5, env: [[0, 1], [16, 1]] }); many(52, (i, r) => blip(s, 0.2 + i * 0.3, 260 + r * 520, 0.05 + 0.07 * Math.random()));
      [64, null, 67, 71, null, 69, 66, null, 62, null, 66, 69, null, 71, 67, null].forEach((n, i) => { if (n) chime(s, 1 + i * 0.45, n + 12, 0.7, 0.11); if (i % 4 === 0) pipe(s, 1 + i * 0.45, [40, 45, 43, 47][i / 4], 1.5, 0.12); }); [67, null, 64, null, 66, 69, 71, null, 76].forEach((n, i) => { if (n) chime(s, 9 + i * 0.45, n + 12, 0.8, 0.09); if (i % 4 === 0) pipe(s, 9 + i * 0.45, [45, 47, 40][i / 4], 1.5, 0.11); }); }],
    sl_night: [16, 0.07, 0, (s) => { s.noise({ dur: 16, type: 'lowpass', f: 210, vol: 0.5, env: [[0, 1], [16, 1]] }); s.tone({ dur: 16, f: 82, vib: [0.5, 1], vol: 0.16, env: [[0, 0.8], [8, 1], [16, 0.8]] }); many(26, (i, r) => blip(s, 0.3 + i * 0.59, 200 + r * 340, 0.08)); [[1, 76], [2.4, 71], [3.8, 74], [5.9, 69], [8.2, 71], [9.6, 67], [11, 69], [12.4, 64]].forEach(([at, n]) => { chime(s, at, n, 1.8, 0.13); chime(s, at + 0.5, n + 12, 1.2, 0.04); }); [[1, 40], [5, 45], [8.2, 43], [11.8, 40]].forEach(([at, n]) => pipe(s, at, n, 2.8, 0.11)); }],
    sl_prop: [0.9, 0.26, 0.05, (s) => { s.noise({ dur: 0.8, f: [[0, 500], [0.4, 1300], [0.78, 800]], q: 1.4, vol: 0.7, env: [[0.2, 1], [0.78, 0]], flutter: [27, 0.7] }); s.tone({ dur: 0.7, type: 'triangle', f: [[0, 210], [0.45, 420], [0.68, 380]], vib: [27, 18], vol: 0.35, env: [[0.15, 1], [0.68, 0]] }); }],
    sl_glug: [0.9, 0.42, 0.05, (s) => { [0, 0.13, 0.27, 0.42].forEach((at, i) => s.tone({ at, dur: 0.13, f: [[0, 190 + i * 45], [0.11, 400 + i * 75]], vol: 0.8 })); many(6, (i, r) => blip(s, 0.45 + r * 0.3, 500 + r * 500, 0.2)); }],
    sl_shake: [1.4, 0.36, 0, (s) => { many(12, (i) => { s.tone({ at: i * 0.1, dur: 0.09, type: 'triangle', f: 190 + i * 32 + (i % 2) * 55, vol: 0.35 + i * 0.03 }); s.noise({ at: i * 0.1, dur: 0.05, f: 1900, q: 3, vol: 0.25, attack: 0.002 }); }); s.tone({ dur: 1.25, f: [[0, 160], [1.2, 620]], vib: [11, 24], vol: 0.35, env: [[1.1, 1], [1.24, 0]] }); }],
    sl_poof: [0.8, 0.42, 0.06, (s) => { s.tone({ dur: 0.35, f: [[0, 210], [0.08, 300], [0.33, 80]], vol: 0.9 }); s.noise({ dur: 0.6, type: 'lowpass', f: [[0, 2400], [0.55, 300]], vol: 0.7, attack: 0.01 }); }],
    sl_burp: [0.9, 0.42, 0.08, (s) => { s.tone({ dur: 0.62, type: 'sawtooth', f: [[0, 95], [0.2, 145], [0.6, 78]], low: 700, vib: [31, 26], vol: 0.9, env: [[0.04, 1], [0.45, 0.8], [0.61, 0]] }); blip(s, 0.66, 330, 0.4); }],
    sl_belch: [1.9, 0.42, 0.03, (s) => { [0, 0.3].forEach((at) => s.tone({ at, dur: 0.2, type: 'sawtooth', f: [[0, 150], [0.18, 270]], low: 1200, vib: [42, 40], vol: 0.7 })); s.tone({ at: 1.2, dur: 0.6, type: 'sawtooth', f: [[0, 80], [0.25, 130], [0.58, 66]], low: 620, vib: [28, 26], vol: 1, env: [[0.05, 1], [0.45, 0.8], [0.59, 0]] }); }],
    sl_ding: [1.4, 0.32, 0, (s) => [[0, 76], [0.09, 80], [0.18, 83], [0.27, 88]].forEach(([at, n]) => chime(s, at, n, 0.9, 0.5))], sl_star: [1.2, 0.26, 0.02, (s) => [74, 78, 81, 85, 88, 93].forEach((n, i) => chime(s, i * 0.06, n, 0.6, 0.35))],
    // one for each potion pair
    sl_hair: [1.9, 0.34, 0, (s) => { many(9, (i) => s.tone({ at: i * 0.1, dur: 0.12, type: 'triangle', f: [[0, 260 + i * 60], [0.11, 420 + i * 75]], vol: 0.4 })); s.noise({ at: 0.1, dur: 1.4, f: [[0, 900], [1.3, 3400]], q: 1.2, vol: 0.5, env: [[0.8, 1], [1.38, 0]], flutter: [22, 0.5] }); s.tone({ at: 1.05, dur: 0.6, type: 'triangle', f: [[0, 760], [0.12, 1000], [0.58, 640]], vib: [15, 70], vol: 0.6 }); }],
    sl_heads: [1.6, 0.36, 0, (s) => { [0, 0.24, 0.48].forEach((at, i) => s.tone({ at, dur: 0.24, f: [[0, 240 + i * 90], [0.22, 460 + i * 150]], vol: 0.7 })); s.tone({ at: 0.74, dur: 0.8, type: 'triangle', f: [[0, 700], [0.1, 420], [0.78, 330]], vib: [12, 80], vol: 0.7 }); }],
    sl_jelly: [2.6, 0.36, 0, (s) => [0, 0.42, 0.84, 1.26, 1.68].forEach((at, i) => { s.tone({ at, dur: 0.38, type: 'triangle', f: [[0, 150 + i * 28], [0.09, 390 + i * 40], [0.36, 220 + i * 30]], vib: [17, 45], vol: 0.8 }); wet(s, at, 0.16, 0.3); })],
    sl_foam: [3.2, 0.32, 0, (s) => { s.noise({ dur: 3, type: 'highpass', f: [[0, 1600], [1.4, 3400], [2.9, 4200]], vol: 0.5, env: [[1, 1], [2, 0.7], [2.98, 0]], flutter: [23, 0.3] }); many(34, (i, r) => blip(s, r * 2.6, 380 + Math.random() * 900, 0.22)); s.tone({ at: 1.9, dur: 0.6, type: 'triangle', f: [[0, 390], [0.28, 520], [0.58, 392]], vol: 0.35 }); }],
    sl_pink: [2.2, 0.34, 0, (s) => { s.noise({ dur: 0.35, type: 'lowpass', f: [[0, 2600], [0.33, 400]], vol: 0.9, attack: 0.003 }); [[0.35, 73], [0.52, 77], [0.69, 80], [0.95, 78], [1.12, 77], [1.3, 85]].forEach(([at, n]) => { chime(s, at, n, 0.7, 0.4); pipe(s, at, n - 12, 0.2, 0.25); }); }],
    sl_duck: [2.0, 0.38, 0, (s) => { s.noise({ dur: 1.05, f: [[0, 700], [1, 2300]], q: 1.2, vol: 0.6, env: [[0.7, 1], [1.04, 0]] }); s.tone({ dur: 1.1, type: 'triangle', f: [[0, 130], [1.05, 480]], vib: [15, 12], vol: 0.5, env: [[0.9, 1], [1.09, 0]] }); quack(s, 1.25, 330, 0.9); quack(s, 1.56, 300, 0.8); }],
    sl_quack: [0.8, 0.36, 0.08, (s) => { quack(s, 0, 320, 0.9); quack(s, 0.27, 285, 0.7); }],
    sl_pfft: [2.5, 0.34, 0, (s) => { s.noise({ dur: 2.3, f: [[0, 2300], [0.7, 1500], [1.4, 2100], [2.2, 400]], q: 1.4, vol: 0.8, env: [[0.05, 1], [1.8, 0.7], [2.29, 0]], flutter: [29, 0.5] }); s.tone({ dur: 2.3, type: 'sawtooth', f: [[0, 420], [0.5, 260], [1.0, 390], [1.6, 210], [2.25, 80]], low: 1500, vib: [31, 40], vol: 0.5, env: [[0.04, 1], [1.8, 0.8], [2.29, 0]] }); }],
    sl_wind: [3.6, 0.32, 0, (s) => { s.noise({ dur: 3.5, f: [[0, 300], [1, 1000], [2, 620], [2.8, 1100], [3.4, 300]], q: 2.2, vol: 1, env: [[0.7, 1], [2.6, 0.8], [3.48, 0]] }); s.tone({ dur: 3.2, f: [[0, 260], [1, 610], [2, 420], [2.7, 660], [3.1, 300]], vol: 0.18, env: [[0.7, 1], [3.18, 0]] }); many(8, (i, r) => s.noise({ at: 0.6 + r * 2.2, dur: 0.1, f: 700, q: 1, vol: 0.4 })); }],
    sl_flip: [2.4, 0.34, 0, (s) => { s.tone({ dur: 1.9, type: 'triangle', f: [[0, 180], [0.9, 720], [1.85, 240]], vib: [6, 30], vol: 0.6, env: [[0.4, 1], [1.88, 0]] }); s.noise({ dur: 1.9, f: [[0, 300], [0.95, 1400], [1.85, 300]], q: 1, vol: 0.6, env: [[0.8, 1], [1.88, 0]] }); [0.7, 1.1, 1.4, 1.65].forEach((at, i) => s.tone({ at, dur: 0.14, type: 'triangle', f: 500 - i * 60, vol: 0.35 })); }],
    sl_scratch: [1.0, 0.3, 0, (s) => { s.noise({ dur: 0.2, f: [[0, 700], [0.18, 2600]], q: 2.5, vol: 1 }); s.noise({ at: 0.24, dur: 0.22, f: [[0, 2600], [0.2, 600]], q: 2.5, vol: 1 }); s.noise({ at: 0.5, dur: 0.16, f: [[0, 800], [0.15, 2900]], q: 2.5, vol: 0.9 }); clap(s, 0.75, 0.6); }],
    sl_disco: [2.05, 0.36, 0, (s) => { for (let i = 0; i < 4; i++) { drum(s, i * 0.5, 0.65); tick(s, i * 0.5 + 0.25, 0.3); if (i % 2) clap(s, i * 0.5, 0.35); } [38, 50, 38, 53, 36, 48, 41, 43].forEach((n, i) => s.tone({ at: i * 0.25, dur: 0.2, type: 'triangle', f: N(n), vol: 0.5 })); [[0, 74], [0.25, 77], [0.625, 81], [1, 79], [1.25, 77], [1.5, 72], [1.75, 76]].forEach(([at, n]) => { pipe(s, at, n, 0.16, 0.2); s.tone({ at, dur: 0.13, type: 'square', f: N(n - 12), low: 1500, vol: 0.09 }); }); }],
    sl_tiny: [1.7, 0.32, 0, (s) => { many(10, (i) => s.tone({ at: i * 0.085, dur: 0.09, type: 'triangle', f: 400 * Math.pow(1.13, i), vol: 0.5 })); [1.0, 1.12, 1.24, 1.42].forEach((at, i) => s.tone({ at, dur: 0.09, f: [[0, 1700 + i * 130], [0.08, 2200 + i * 130]], vol: 0.35 })); }],
    sl_bubbles: [2.3, 0.34, 0, (s) => { [0, 0.22, 0.45, 0.7, 0.94, 1.2, 1.48, 1.75].forEach((at, i) => s.tone({ at, dur: 0.28, f: [[0, 170 + i * 36], [0.26, 380 + i * 70]], vol: 0.6 })); many(16, (i, r) => blip(s, r * 1.9, 700 + Math.random() * 800, 0.14)); }], sl_pop: [0.3, 0.36, 0.1, (s) => { s.tone({ dur: 0.09, f: [[0, 520], [0.08, 1250]], vol: 0.9, attack: 0.001 }); s.noise({ dur: 0.05, f: 2400, vol: 0.5, attack: 0.001 }); }],
    sl_storm: [3.4, 0.32, 0, (s) => { s.noise({ dur: 1.5, type: 'lowpass', f: [[0, 190], [0.5, 320], [1.4, 110]], vol: 1, env: [[0.25, 1], [1.48, 0]], flutter: [7, 0.4] }); s.noise({ at: 0.6, dur: 2.7, type: 'highpass', f: 3000, vol: 0.32, env: [[0.5, 1], [1.8, 0.8], [2.68, 0]], flutter: [17, 0.3] }); [[1.2, 76], [1.45, 79], [1.7, 83], [2.0, 81]].forEach(([at, n]) => chime(s, at, n, 0.7, 0.25)); }],
    sl_zap: [0.8, 0.24, 0.05, (s) => { many(11, (i, r) => s.noise({ at: r * 0.55, dur: 0.035, f: 2300 + r * 1500, q: 2, vol: 0.5, attack: 0.002 })); s.tone({ dur: 0.65, type: 'triangle', f: [[0, 330], [0.3, 520], [0.62, 380]], vib: [30, 90], vol: 0.5, env: [[0.06, 1], [0.64, 0]] }); }],
    sl_snow: [3.0, 0.3, 0, (s) => { [[0, 88], [0.2, 86], [0.4, 83], [0.75, 86], [0.95, 81], [1.3, 83], [1.5, 79], [1.7, 76]].forEach(([at, n]) => { chime(s, at, n, 1.0, 0.32); tick(s, at, 0.12); }); s.noise({ dur: 2.8, f: [[0, 900], [1.4, 1700], [2.7, 800]], q: 1.4, vol: 0.4, env: [[1, 1], [2.78, 0]] }); }],
    sl_slime: [2.6, 0.38, 0, (s) => { [0, 0.3, 0.62, 0.95].forEach((at, i) => { wet(s, at, 0.27, 0.9); s.tone({ at, dur: 0.24, f: [[0, 120 + i * 25], [0.22, 260 + i * 35]], vol: 0.5 }); }); voice(s, 1.4, 0.95, [[0, 150], [0.3, 235], [0.6, 180], [0.92, 260]], 0.6, 800); }],
    sl_float: [3.6, 0.3, 0, (s) => { s.tone({ dur: 3.4, f: [[0, 220], [1.2, 520], [2.2, 470], [3.3, 660]], vib: [5, 16], vol: 0.45, env: [[0.5, 1], [2.6, 0.8], [3.38, 0]] }); s.tone({ dur: 3.4, f: [[0, 277], [1.4, 392], [3.3, 494]], vib: [4, 10], vol: 0.3, env: [[0.8, 1], [3.38, 0]] }); [[0.8, 83], [1.4, 90], [2.0, 87], [2.6, 95]].forEach(([at, n]) => chime(s, at, n, 0.9, 0.14)); }],
    // the same potion twice
    sl_rasp: [1.9, 0.38, 0.04, (s) => { s.noise({ at: 0.15, dur: 1.45, f: [[0, 480], [1.4, 380]], q: 1.4, vol: 1, env: [[0.05, 1], [1.2, 0.9], [1.44, 0]], flutter: [27, 0.95] }); s.tone({ at: 0.15, dur: 1.45, type: 'sawtooth', f: [[0, 118], [1.4, 84]], low: 560, vib: [27, 34], vol: 0.8, env: [[0.05, 1], [1.2, 0.9], [1.44, 0]] }); }],
    sl_boing: [1.0, 0.34, 0.06, (s) => s.tone({ dur: 0.95, type: 'triangle', f: [[0, 190], [0.09, 470], [0.93, 250]], vib: [13, 75], vol: 0.9 })], sl_cheep: [1.5, 0.28, 0.04, (s) => [0.1, 0.3, 0.5, 0.95, 1.13].forEach((at, i) => s.tone({ at, dur: 0.13, f: [[0, 2300 + (i % 2) * 250], [0.06, 3100], [0.12, 2200]], vol: 0.7 }))],
    sl_spout: [3.1, 0.34, 0, (s) => { s.tone({ dur: 0.7, f: [[0, 210], [0.35, 330], [0.68, 190]], vib: [5, 9], vol: 0.6, env: [[0.15, 1], [0.69, 0]] }); s.noise({ at: 0.5, dur: 2.4, type: 'highpass', f: [[0, 900], [0.4, 2300], [2.3, 1700]], vol: 0.6, env: [[0.2, 1], [1.8, 0.8], [2.38, 0]], flutter: [13, 0.25] }); }],
    sl_toot: [2.0, 0.36, 0.02, (s) => [[0.2, 67, 0.14], [0.4, 67, 0.1], [0.55, 72, 0.22], [0.86, 70, 0.14], [1.06, 75, 0.55]].forEach(([at, n, d]) => { horn(s, at, n, d, 0.3); horn(s, at, n - 12, d, 0.2); })],
    sl_finale: [14.6, 0.38, 0, (s) => { // The Fifteen Potion Polka
      const T = 0.225, A = [72, 76, 79, null, 77, 76, 74, null, 71, 74, 77, null, 76, 74, 72, null, 69, 72, 76, null, 74, 72, 71, 67, 72, null, 76, null, 84, null, null, null], B = [81, null, 81, 79, 77, null, 74, null, 79, null, 79, 77, 76, null, 72, null, 74, 76, 77, 79, 81, 79, 77, 74, 72, null, 79, null, 84, null, null, null], ba = [48, 55, 47, 55, 45, 52, 43, 48], bb = [53, 50, 48, 52, 50, 43, 48, 48];
      horn(s, 0, 60, 0.18, 0.2); horn(s, 0.22, 64, 0.18, 0.2); horn(s, 0.44, 67, 0.4, 0.22); [A, B].forEach((L, v) => L.forEach((n, i) => { const at = 0.95 + (v * 32 + i) * T * 0.88; if (n) { pipe(s, at, n, T * 0.85, 0.2); horn(s, at, n - 12, T * 0.75, 0.07); if (v) chime(s, at, n + 12, 0.3, 0.07); } if (i % 2 === 0) drum(s, at, 0.42); else { tick(s, at, 0.2); if (i % 4 === 3) clap(s, at, 0.28); } if (i % 4 === 0) s.tone({ at, dur: 0.24, type: 'triangle', f: N((v ? bb : ba)[i / 4]), vol: 0.45 }); })); [48, 60, 64, 67, 72, 76].forEach((n) => horn(s, 13.65, n, 0.75, 0.11)); }],
    // things to tap
    sl_prof: [1.7, 0.34, 0.03, (s) => { voice(s, 0, 0.16, [[0, 300], [0.15, 380]], 0.6, 1900); voice(s, 0.2, 0.38, [[0, 420], [0.18, 620], [0.36, 480]], 0.6, 2100); voice(s, 0.64, 0.2, [[0, 390], [0.18, 330]], 0.5, 1800); s.tone({ at: 0.9, dur: 0.7, type: 'triangle', f: [[0, 520], [0.08, 860], [0.68, 560]], vib: [15, 80], vol: 0.4 }); }],
    sl_robot: [1.4, 0.32, 0.03, (s) => [[0, 520, 700], [0.14, 760, 600], [0.28, 480, 920], [0.52, 900, 900], [0.66, 640, 380], [0.86, 420, 190]].forEach(([at, a, b]) => s.tone({ at, dur: 0.13 + (at > 0.8 ? 0.3 : 0), type: 'square', f: [[0, a], [0.12, b]], low: 2200, vol: 0.42 }))],
    sl_toast: [0.7, 0.34, 0.03, (s) => { s.noise({ dur: 0.05, f: 1700, q: 2, vol: 0.8, attack: 0.001 }); s.tone({ dur: 0.18, type: 'triangle', f: [[0, 260], [0.16, 620]], vol: 0.6 }); chime(s, 0.05, 91, 0.6, 0.35); }],
    sl_growl: [1.2, 0.34, 0.05, (s) => { voice(s, 0, 1.05, [[0, 85], [0.4, 125], [0.7, 95], [1.02, 150]], 0.8, 700); wet(s, 0.1, 0.8, 0.35); }], sl_chomp: [2.1, 0.4, 0.04, (s) => { s.noise({ dur: 0.16, f: 700, q: 1, vol: 1, attack: 0.002 }); s.tone({ dur: 0.14, f: [[0, 220], [0.12, 80]], vol: 0.8 }); [0.35, 0.7, 1.05, 1.4, 1.72].forEach((at) => { many(4, (i, r) => s.noise({ at: at + r * 0.12, dur: 0.04, f: 1000 + r * 1600, q: 2, vol: 0.45, attack: 0.001 })); }); }],
    sl_chute: [1.2, 0.34, 0.04, (s) => { s.tone({ dur: 0.36, type: 'triangle', f: [[0, 90], [0.34, 260]], vib: [19, 20], vol: 0.8 }); s.tone({ at: 0.36, dur: 0.12, f: [[0, 280], [0.11, 820]], vol: 0.9 }); s.tone({ at: 0.5, dur: 0.6, f: [[0, 1300], [0.58, 480]], vol: 0.3 }); }], sl_thud: [0.5, 0.42, 0.08, (s) => { s.tone({ dur: 0.24, f: [[0, 150], [0.2, 52]], vol: 1, attack: 0.002 }); s.noise({ at: 0.02, dur: 0.2, f: 900, q: 0.8, vol: 0.5 }); }],
    sl_nobody: [1.6, 0.32, 0.03, (s) => [[0, 67], [0.17, 71], [0.34, 74], [0.6, 73], [0.77, 74], [1.05, 79]].forEach(([at, n], i) => s.tone({ at, dur: i === 5 ? 0.45 : 0.17, f: [[0, N(n) * 0.96], [0.05, N(n)]], vib: [6, 9], vol: 0.6, env: [[0.03, 1], [i === 5 ? 0.43 : 0.16, 0]] }))],
    sl_tank: [1.5, 0.36, 0.04, (s) => { s.tone({ dur: 0.5, type: 'triangle', f: [[0, 140], [0.46, 330]], vib: [21, 16], vol: 0.7, env: [[0.35, 1], [0.49, 0]] }); s.tone({ at: 0.5, dur: 0.4, f: [[0, 330], [0.2, 250], [0.38, 300]], vol: 0.7 }); many(14, (i, r) => blip(s, 0.4 + r * 0.9, 420 + Math.random() * 600, 0.24)); }],
    sl_turbo: [3.2, 0.32, 0, (s) => { s.tone({ dur: 3.1, type: 'sawtooth', f: [[0, 70], [0.7, 240], [2.3, 270], [3, 80]], low: 900, vib: [23, 12], vol: 0.55, env: [[0.4, 1], [2.4, 0.8], [3.08, 0]] }); many(26, (i) => s.noise({ at: 0.1 + i * 0.095, dur: 0.04, f: 1100 + (i % 2) * 500, q: 3, vol: 0.4, attack: 0.002 })); s.tone({ at: 0.3, dur: 2.5, f: [[0, 500], [0.8, 1100], [1.9, 1150], [2.4, 600]], vol: 0.12, env: [[0.6, 1], [2.48, 0]] }); }],
    sl_choir: [5.2, 0.34, 0, (s) => [55, 59, 62, 67, 71].forEach((n, i) => { const at = 0.1 + i * 0.35; for (const [m, v] of [[1, 1], [2, 0.4], [3, 0.16]]) s.tone({ at, dur: 4.7 - at, type: 'triangle', f: [[0, N(n) * m * 0.94], [0.12, N(n) * m], [2.2 - at, N(n) * m], [2.35 - at, N(n + [2, 1, 2, 2, 1][i]) * m], [3.1 - at, N(n + [2, 1, 2, 2, 1][i]) * m], [3.25 - at, N(n) * m], [4.6 - at, N(n) * m]], vib: [5.5, 5], vol: 0.24 * v, env: [[0.1, 1], [4.1 - at, 0.85], [4.68 - at, 0]] }); })],
    sl_muddle: [0.9, 0.32, 0.05, (s) => { s.tone({ dur: 0.18, f: [[0, 170], [0.16, 360]], vol: 0.7 }); many(5, (i) => s.noise({ at: 0.2 + i * 0.08, dur: 0.05, f: 800 + i * 200, q: 3, vol: 0.5, attack: 0.002 })); chime(s, 0.64, 86, 0.25, 0.5); }], sl_cogs: [3.6, 0.32, 0, (s) => { many(34, (i) => { const at = i * 0.1; s.noise({ at, dur: 0.045, f: i % 2 ? 900 : 1500, q: 4, vol: 0.55, attack: 0.002 }); if (i % 4 === 0) s.tone({ at, dur: 0.12, type: 'triangle', f: [[0, 160], [0.1, 240]], vol: 0.5 }); if (i % 8 === 5) blip(s, at, 600, 0.4); }); s.tone({ dur: 3.4, type: 'sawtooth', f: [[0, 60], [0.6, 105], [3.3, 62]], low: 400, vol: 0.4, env: [[0.4, 1], [2.8, 0.8], [3.38, 0]] }); }],
    sl_giggle: [1.2, 0.26, 0.05, (s) => [0, 0.14, 0.28, 0.42, 0.6, 0.74].forEach((at, i) => voice(s, at, 0.12, [[0, 560 + (i % 3) * 80], [0.11, 450 + (i % 3) * 60]], 0.5, 2300))],
    sl_scope: [3.8, 0.3, 0, (s) => { many(9, (i) => s.noise({ at: i * 0.1, dur: 0.05, f: 1500 + i * 110, q: 4, vol: 0.5, attack: 0.002 })); s.tone({ at: 1.0, dur: 0.4, type: 'triangle', f: [[0, 260], [0.1, 640], [0.38, 480]], vib: [14, 60], vol: 0.8 }); [1.85, 2.25].forEach((at) => s.tone({ at, dur: 0.12, f: [[0, 900], [0.1, 500]], vol: 0.6 })); many(7, (i) => s.noise({ at: 3.05 + i * 0.1, dur: 0.05, f: 2300 - i * 110, q: 4, vol: 0.4, attack: 0.002 })); }],
    sl_tubes: [4.6, 0.36, 0, (s) => NOTES_SCALE.forEach((n, i) => { const at = 0.1 + i * 0.24, f = N(n); s.tone({ at, dur: 0.24, type: 'triangle', f: [[0, f * 0.92], [0.06, f]], vol: 0.6 }); s.tone({ at, dur: 0.1, f: [[0, f * 2], [0.09, f * 3.2]], vol: 0.18 }); })],
    sl_click: [0.5, 0.3, 0, (s) => { s.noise({ dur: 0.04, f: 1900, q: 3, vol: 0.9, attack: 0.001 }); s.tone({ at: 0.05, dur: 0.3, type: 'triangle', f: [[0, 420], [0.28, 760]], vol: 0.4 }); }], sl_press: [1.6, 0.36, 0, (s) => { s.tone({ dur: 0.18, f: [[0, 230], [0.15, 100]], vol: 0.9 }); s.tone({ at: 0.2, dur: 1.2, f: [[0, 1500], [1.15, 330]], vol: 0.4, env: [[0.1, 1], [1.18, 0]] }); }], sl_ball: [0.3, 0.3, 0.1, (s) => s.tone({ dur: 0.18, f: [[0, 260], [0.04, 380], [0.16, 190]], vol: 0.8 })],
    sl_portrait: [2.6, 0.32, 0, (s) => { voice(s, 0, 0.3, [[0, 180], [0.28, 260]], 0.6, 1100); s.tone({ at: 0.32, dur: 0.2, f: [[0, 500], [0.18, 130]], vol: 0.5 }); s.tone({ at: 0.72, dur: 0.4, type: 'triangle', f: [[0, 200], [0.09, 520], [0.38, 340]], vib: [14, 60], vol: 0.6 }); s.noise({ at: 1.45, dur: 0.95, f: 430, q: 1.4, vol: 0.9, env: [[0.05, 1], [0.94, 0]], flutter: [25, 0.95] }); }],
    sl_moo: [1.7, 0.34, 0.03, (s) => { chime(s, 0, 79, 0.4, 0.4); chime(s, 0.18, 74, 0.4, 0.4); voice(s, 0.4, 1.1, [[0, 130], [0.3, 190], [1.06, 120]], 0.8, 800); }], sl_glub: [1.4, 0.36, 0.03, (s) => { chime(s, 0, 79, 0.4, 0.4); chime(s, 0.18, 74, 0.4, 0.4); [0.45, 0.68, 0.9].forEach((at, i) => s.tone({ at, dur: 0.18, f: [[0, 260 - i * 30], [0.16, 480 - i * 40]], vol: 0.8 })); }],
    sl_knock: [2.4, 0.36, 0.03, (s) => { [0, 0.16, 0.36].forEach((at) => { s.tone({ at, dur: 0.1, f: [[0, 210], [0.09, 120]], vol: 0.9, attack: 0.001 }); s.noise({ at, dur: 0.04, f: 1100, q: 2, vol: 0.5, attack: 0.001 }); }); s.noise({ at: 0.75, dur: 0.7, type: 'highpass', f: 2600, vol: 0.6, env: [[0.12, 1], [0.69, 0]] }); [[1.5, 210, 260], [1.68, 270, 190], [1.86, 230, 150]].forEach(([at, a, b]) => voice(s, at, 0.17, [[0, a], [0.15, b]], 0.55, 1300)); }],
    sl_flap: [1.3, 0.3, 0.05, (s) => [0, 0.26, 0.52, 0.78].forEach((at) => s.noise({ at, dur: 0.24, f: [[0, 260], [0.1, 760], [0.22, 260]], q: 1, vol: 0.9, attack: 0.06 }))], sl_honk: [1.2, 0.36, 0.04, (s) => { voice(s, 0, 0.3, [[0, 260], [0.1, 360], [0.28, 300]], 0.7, 1500); voice(s, 0.38, 0.6, [[0, 300], [0.2, 430], [0.58, 260]], 0.7, 1500); }],
    sl_splat: [0.6, 0.38, 0.1, (s) => { s.noise({ dur: 0.16, type: 'lowpass', f: [[0, 1900], [0.15, 350]], vol: 0.9, attack: 0.002 }); wet(s, 0.07, 0.3, 0.6); blip(s, 0.24, 420, 0.4); }],
  };
}
