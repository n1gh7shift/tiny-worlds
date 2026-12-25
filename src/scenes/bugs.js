// Bug Garden: a sunny flowerbed seen from beetle height. Flowers are towers, grass is a forest, and every
// drip from the garden tap is an event. Residents: a file of ants stealing a picnic for their cutaway nest,
// Wellington Wiggins the caterpillar in nine pairs of rain boots, Hortense Heave the lady rhino beetle,
// Horace Toot whose shell is a party blower, a ladybird buttoned up with real buttons, Madame Plink on the
// web harp, the Itchy Knees (a band on a toadstool), the Trundles of Little Crock (a flowerpot town), pond
// skaters, bees with buckets, a dragonfly, and Mount Prickle, a hill that turns out to be somebody.
// Set pieces: tap the sky for a downpour of bug-sized drops, or the chequered gate for the Puddle Cup.
//
// Built for a weak GPU without instancing, so nothing here is an InstancedMesh. Everything that moves is a
// skeleton of plain Object3Ds (`rig`, never rendered) carrying copies of small parts; all the copies that share
// a material live in ONE mesh, whose corners are moved on the CPU (see push). Petals, leaves and grass use an
// unlit material with the light baked in from both sides, so they glow as if the sun were behind them.
//
// Extra preset keys: `leaf` (tint of everything unlit and leafy), `lamp` (0..1 windows, lamp, glow-worms),
// `lit` (tint of windows), `beam` (sunbeams), `bokeh` (out-of-focus discs), `water`, `sheen`, `cloud`, `dew`, `fx`.
import * as THREE from 'three';
import { C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, paint, jitter, mergeGeometries, makeScheduler, disposeObject, TAU, TINY } from '../kit.js';

const PRESETS = {
  day: {
    top: '#1f86d2', horizon: '#b5e3a8', el: 52, az: 52, sun: '#fff0c4', sunI: 2.5, disc: '#fff8d8',
    hemiSky: '#eaf8ff', hemiGround: '#8fae58', hemiI: 1.5, stars: 0, glow: 0.4,
    leaf: '#ffffff', lit: '#8fa4b4', lamp: 0, beam: '#4a4420', bokeh: '#ffffff', water: '#ffffff', sheen: '#062430', cloud: '#ffffff', dew: 0.55, fx: '#ffffff',
  },
  sunset: {
    top: '#6a3f8c', horizon: '#ffab62', el: 24, discEl: 9, az: -72, sun: '#ffb070', sunI: 2.7, disc: '#ffe6a0',
    hemiSky: '#ffc8b0', hemiGround: '#a8784a', hemiI: 1.75, stars: 0.05, glow: 0.8,
    leaf: '#ffb98a', lit: '#ffdca0', lamp: 0.55, beam: '#6a3a18', bokeh: '#ffb884', water: '#e8c8dc', sheen: '#a8583c', cloud: '#ff9a88', dew: 0.35, fx: '#ffd8b0',
  },
  night: {
    top: '#060a2c', horizon: '#1f4a6c', el: 48, discEl: 15, az: -74, sun: '#a4c6ff', sunI: 1.25, disc: '#f0f6ff',
    hemiSky: '#6c8ee0', hemiGround: '#2c5a5a', hemiI: 1.9, stars: 1, glow: 0.24,
    leaf: '#42659c', lit: '#fff0c0', lamp: 1, beam: '#0c1a34', bokeh: '#3c6496', water: '#5f86c0', sheen: '#081c3a', cloud: '#2a4272', dew: 1, fx: '#a8c4ee',
  },
};

const RAD = Math.PI / 180;
const PUD = { x: 0.5, z: 1.5, rx: 6.4, rz: 4.4, y: -0.12 };
const TRACK = { rx: 8.3, rz: 6.0 };            // the Puddle Cup course; angle 0 is the gate, and it runs towards the camera first
const NEST = { x: -13.2, z: 3.4, w: 5.4, h: 6.6 };
const SPOUT = { x: 1.5, y: 10.6, z: -2.3 };     // where the garden tap drips from, above the puddle
const STAGE = { x: 13.0, y: 3.5, z: -3.4 };
const TOWN = { x: 18, z: -11.5 };
const HOG = { x: -5, z: -54 };
const CAN = { x: 11, y: 2.2, z: -42 };
const LAMP = { x: -20.5, y: 9.6, z: -9 };
const WEB = { x: -5.6, y: 8.6, z: -7.4, r: 3.1 };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const arc = (k) => Math.sin(clamp01(k) * Math.PI);
const bump = (k, a, b) => smoothstep(0, a, k) * (1 - smoothstep(b, 1, k)); // up by a, down from b
const turn = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const pick = (list) => list[Math.floor(Math.random() * list.length)];

const pud = (x, z) => { const a = Math.atan2((z - PUD.z) / PUD.rz, (x - PUD.x) / PUD.rx); return Math.hypot((x - PUD.x) / PUD.rx, (z - PUD.z) / PUD.rz) / (1 + 0.05 * Math.sin(3 * a + 1) + 0.04 * Math.sin(2 * a + 0.5)); };
function heightAt(x, z) {
  const r = Math.hypot(x, z), q = pud(x, z);
  const h = ((vnoise(x * 0.16 + 9, z * 0.16 + 4) - 0.5) * 1.1 + (vnoise(x * 0.6 + 3, z * 0.6) - 0.5) * 0.2) * smoothstep(1.7, 2.6, q);
  return h + 3.4 * smoothstep(27, 48, r) - 1.05 * (1 - smoothstep(0.55, 1.06, q));
}

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group(), rand = makeRand(7331), UP = V(0, 1, 0);
  const jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const wp = V(), wq = V(), wr = V(), rightV = V(), upV = V();

  // ---------------------------------------------------------- materials
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const basic = (o = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, ...o });
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false };
  const landMat = lam({ side: THREE.FrontSide }), solidMat = lam({ shadowSide: THREE.BackSide }), skinMat = lam(), waterMat = lam(), cloudsMat = lam({ fog: false }), dropMat = lam({ transparent: true, opacity: 0.82 });
  const leafMat = basic(), leafSkinMat = basic(), farMat = basic(), litMat = basic(), roomMat = basic(), wingMat = basic({ transparent: true, opacity: 0.62, depthWrite: false }), webMat = basic({ transparent: true, opacity: 0.85, depthWrite: false });
  const beamMat = basic({ ...add }), bowMat = basic({ transparent: true, depthWrite: false, fog: false }), trailMat = basic({ ...add }), speckMat = basic({ fog: false });

  // ---------------------------------------------------------- modelling helpers. Everything faces +z.
  const ico = (d) => (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.IcosahedronGeometry(1, d), typeof color === 'string' ? C(color) : color).scale(sx, sy, sz).translate(x, y, z);
  const gem = (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.OctahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const ico0 = ico(0), ico1 = ico(1), low = (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.SphereGeometry(1, 6, 4), C(color)).scale(sx, sy, sz).translate(x, y, z);
  // Round things, with no more triangles than their size deserves: 8, 20, 36 or 80
  const bit = (c, sx, sy, sz, x, y, z) => (Math.max(sx, sy, sz) < 0.16 ? gem : ico0)(c, sx, sy, sz, x, y, z), ball = (c, sx, sy, sz, x, y, z) => (Math.max(sx, sy, sz) < 0.51 ? low : ico1)(c, sx, sy, sz, x, y, z);
  const slab = (color, sx, sy, sz, x = 0, y = 0, z = 0) => prep(new THREE.BoxGeometry(sx, sy, sz), C(color)).translate(x, y, z);
  function rod(color, r0, r1, a, b, sides = 5, open = true) { // a tapered stick from a (radius r0) to b (radius r1)
    const p = V(...a), q = V(...b).sub(p), len = q.length();
    return prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), typeof color === 'string' ? C(color) : color).translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, q.normalize())).translate(...a);
  }
  const both = (fn) => [fn(-1), fn(1)].flat();
  function raw(pos, colour) { // a mesh from loose triangles
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return colour ? paint(g, colour) : g;
  }
  const quad = (pos, a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  // A lathe from [height, radius, colour] rows
  function turned(rows, sides, x = 0, y = 0, z = 0, amt = 0.04) {
    const pos = [], cols = [], at = (i, j) => { const a = (j / sides) * TAU; return [x + Math.cos(a) * rows[i][1], y + rows[i][0], z + Math.sin(a) * rows[i][1]]; };
    for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < sides; j++) {
      const c = jit(rows[i][2], amt); if (rows[i][1] > 0.001) { pos.push(...at(i, j), ...at(i + 1, j), ...at(i, j + 1)); cols.push(c); } if (rows[i + 1][1] > 0.001) { pos.push(...at(i, j + 1), ...at(i + 1, j), ...at(i + 1, j + 1)); cols.push(c); }
    }
    return raw(pos, (c, i) => cols[i]);
  }
  // Skin over oval rings [z, y, halfWidth, halfHeight]; colour is fn(ring, upness -1..1) or a hex
  function loft(rings, sides, color, amt = 0.04) {
    const R = rings.map(([z, y, w, h]) => Array.from({ length: sides }, (_, j) => { const a = ((j + 0.5) / sides) * TAU; return [Math.cos(a) * w, y + Math.sin(a) * h, z]; })), pos = [], cols = [], tone = (i, u) => jit(typeof color === 'function' ? color(i, u) : color, amt);
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < sides; j++) { const k = (j + 1) % sides, c = tone(i, Math.sin(((j + 1) / sides) * TAU)); quad(pos, R[i][j], R[i][k], R[i + 1][k], R[i + 1][j]); cols.push(c, c); }
    for (const i of [0, rings.length - 1]) for (let j = 0; j < sides; j++) { pos.push(0, rings[i][1], rings[i][0], ...R[i][j], ...R[i][(j + 1) % sides]); cols.push(tone(Math.min(i, rings.length - 2), 0)); }
    return raw(pos, (c, i) => cols[i]);
  }
  // Bake daylight into something thin: lit from whichever side the sun is on
  const SUN = V(0.42, 0.72, 0.55).normalize(), e1 = V(), e2 = V();
  function sheer(g, amt = 0.05) {
    const p = g.attributes.position.array, c = g.attributes.color.array;
    for (let i = 0; i < p.length; i += 9) {
      e1.set(p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2]); e2.set(p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]);
      const k = (0.7 + 0.42 * Math.abs(e1.cross(e2).normalize().dot(SUN))) * (1 + (rand() - 0.5) * 2 * amt); for (let q = 0; q < 9; q++) c[i + q] = Math.min(1, c[i + q] * k);
    }
    return g;
  }
  // A leaf or petal along +z from the origin. o: { L, W, up, droop, fold, n, wide (0 leaf .. 1 petal), a, b (root and tip colour), rib }
  function leafGeo(o) {
    const { L, W, up = 0, droop = 0, fold = 0.2, n = 4, wide = 0, rib } = o, a = C(o.a), b = C(o.b), pos = [], cols = [];
    const prof = (u) => (u <= 0 ? 0.12 : u >= 1 ? 0 : lerp(Math.sin(Math.PI * Math.pow(u, 0.72)), Math.pow(Math.sin(Math.PI * Math.min(1, 0.06 + 0.94 * Math.pow(u, 1.5))), 0.62), wide));
    const at = (u, w) => [w * W * prof(u), up * u - droop * u * u + Math.abs(w) * prof(u) * W * fold, L * u];
    for (let i = 0; i < n; i++) for (const w of [-1, 1]) { const u = i / n, v = (i + 1) / n, c = a.clone().lerp(b, (u + v) / 2); if (rib && w > 0) c.multiplyScalar(0.9); if (i < n - 1) { quad(pos, at(u, 0), at(u, w), at(v, w), at(v, 0)); cols.push(c, c); } else { pos.push(...at(u, 0), ...at(u, w), ...at(v, 0)); cols.push(c); } }
    return raw(pos, (c, i) => cols[i]);
  }
  function blade(x, z, h, w, lean, ry, a, b, n = 3, y = heightAt(x, z) - 0.3) { // a blade of grass
    const pos = [], cols = [], ca = C(a), cb = C(b), cx = Math.cos(ry), cz = Math.sin(ry), at = (u, s) => { const k = w * (1 - u * u) * s, d = lean * u * u; return [x + cx * d - cz * k, y + h * u * (1 - 0.12 * u * Math.abs(lean) / h), z + cz * d + cx * k]; };
    for (let i = 0; i < n; i++) { const u = i / n, v = (i + 1) / n, c = ca.clone().lerp(cb, (u + v) / 2); if (i < n - 1) { quad(pos, at(u, -1), at(u, 1), at(v, 1), at(v, -1)); cols.push(c, c); } else { pos.push(...at(u, -1), ...at(u, 1), ...at(1, 0)); cols.push(c); } }
    return raw(pos, (c, i) => cols[i]);
  }
  function stem(points, r0, r1, color, sides = 5) { const out = []; for (let i = 0; i < points.length - 1; i++) { const n = points.length - 1; out.push(rod(jit(color, 0.06), lerp(r0, r1, i / n), lerp(r0, r1, (i + 1) / n), points[i], points[i + 1], sides)); } return out; }
  const place = (list, x, y, z, ry = 0, s = 1) => { for (const g of [list].flat()) g.scale(s, s, s).rotateY(ry).translate(x, y, z); return list; };
  const mk = (geo, mat, cast = false, receive = false) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; group.add(m); return m; };
  const still = (list, mat, cast, receive) => { const m = mk(mergeGeometries(list), mat, cast, receive); for (const g of list) g.dispose(); m.matrixAutoUpdate = false; return m; };

  // ---------------------------------------------------------- the skeleton, and the parts hung on it
  const rig = new THREE.Object3D(), pools = {};
  for (const [name, mat, cast] of [['solid', skinMat, true], ['leaf', leafSkinMat, true], ['lit', litMat, false], ['wing', wingMat, false], ['drop', dropMat, false]]) pools[name] = { mat, cast, parts: [], mesh: null };
  const node = (parent = rig, x = 0, y = 0, z = 0, ry = 0, s = 1) => { const o = new THREE.Object3D(); o.rotation.order = 'YXZ'; o.position.set(x, y, z); o.rotation.y = ry; o.scale.setScalar(s); parent.add(o); return o; };
  function shape(list, pool = 'solid') { // corners with the same place and colour are shared; flat shading needs no normals
    const seen = new Map(), pos = [], col = [], idx = [];
    for (const g of [list].flat()) {
      const P = g.attributes.position, K = g.attributes.color;
      for (let i = 0; i < P.count; i++) {
        const v = [P.getX(i), P.getY(i), P.getZ(i), K.getX(i), K.getY(i), K.getZ(i)], key = v.map((q) => Math.round(q * 1e4)).join();
        if (!seen.has(key)) { seen.set(key, pos.length / 3); pos.push(v[0], v[1], v[2]); col.push(v[3], v[4], v[5]); }
        idx.push(seen.get(key));
      }
      g.dispose();
    }
    return { pos: new Float32Array(pos), col, idx, n: pos.length / 3, pool: pools[pool] };
  }
  // Hang a copy of a shape. c tints it; s stretches this part alone, not its children.
  function hang(sh, parent, x = 0, y = 0, z = 0, { c = '#ffffff', s = null, ry = 0, k = 1 } = {}) {
    const o = node(parent, x, y, z, ry, k); o.userData = { sh, s, c: C(c), at: 0, last: new Float32Array(15).fill(1e9) }; sh.pool.parts.push(o); return o;
  }
  const tintOf = (o, c) => { const { sh, at } = o.userData, a = sh.pool.mesh.geometry.attributes.color; for (let v = 0; v < sh.n * 3; v += 3) { a.array[at + v] = sh.col[v] * c.r; a.array[at + v + 1] = sh.col[v + 1] * c.g; a.array[at + v + 2] = sh.col[v + 2] * c.b; } a.needsUpdate = true; };
  function buildSkins() {
    for (const name in pools) {
      const p = pools[name], total = p.parts.reduce((n, o) => n + o.userData.sh.n, 0), idx = [], g = new THREE.BufferGeometry(); let at = 0;
      if (total > 65535) throw new Error('bugs: too many corners for 16-bit indices');
      for (const o of p.parts) { const { sh } = o.userData; o.userData.at = at * 3; for (const i of sh.idx) idx.push(at + i); at += sh.n; }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(total * 3), 3)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
      p.mesh = mk(g, p.mat, p.cast, false); p.mesh.frustumCulled = false; for (const o of p.parts) tintOf(o, o.userData.c);
    }
  }
  function push() {
    for (const name in pools) {
      const { parts, mesh } = pools[name], out = mesh.geometry.attributes.position; let moved = false;
      for (let i = 0; i < parts.length; i++) {
        const u = parts[i].userData, e = parts[i].matrixWorld.elements, s = u.s, l = u.last; let same = true; // whatever hasn't moved is left alone
        for (let k = 0; k < 15; k++) { if (k === 3 || k === 7 || k === 11) continue; const v = s && k < 12 ? e[k] * s[k >> 2] : e[k]; if (Math.abs(v - l[k]) > 1e-4) { same = false; l[k] = v; } }
        if (same) continue;
        moved = true; const { pos, n } = u.sh, a = out.array, m0 = l[0], m1 = l[1], m2 = l[2], m4 = l[4], m5 = l[5], m6 = l[6], m8 = l[8], m9 = l[9], m10 = l[10], tx = l[12], ty = l[13], tz = l[14];
        for (let v = 0, o = u.at; v < n * 3; v += 3, o += 3) { const x = pos[v], y = pos[v + 1], z = pos[v + 2]; a[o] = m0 * x + m4 * y + m8 * z + tx; a[o + 1] = m1 * x + m5 * y + m9 * z + ty; a[o + 2] = m2 * x + m6 * y + m10 * z + tz; }
      }
      if (moved) out.needsUpdate = true;
    }
  }
  function aim(o, ax, ay, az, bx, by, bz) { // stretch a one-unit stick between two points of its parent
    o.position.set(ax, ay, az); wr.set(bx - ax, by - ay, bz - az); const len = wr.length() || 0.001;
    o.quaternion.setFromUnitVectors(UP, wr.multiplyScalar(1 / len)); o.userData.s[1] = len;
  }
  const show = (o, on) => { const k = on ? 1 : TINY; if (o.scale.x !== k) o.scale.setScalar(k); };

  // ---------------------------------------------------------- the ground
  const antWay = [[21.5, 6.2], [19.6, 8.6], [16.5, 9.6], [12, 9.5], [6, 9.2], [0, 9.6], [-4.6, 9.0], [-6.8, 7.6], [-8.0, 6.0], [-8.75, 4.9]];
  const segD = (x, z) => { let d = 99; for (let i = 0; i < antWay.length - 1; i++) { const [a, b] = antWay[i], [c, e] = antWay[i + 1], k = clamp01(((x - a) * (c - a) + (z - b) * (e - b)) / ((c - a) ** 2 + (e - b) ** 2)); d = Math.min(d, Math.hypot(x - lerp(a, c, k), z - lerp(b, e, k))); } return d; };
  const land = (() => {
    const R = [0, 1.6, 3.2, 4.8, 6.2, 7.6, 9.2, 11, 13, 15.2, 17.8, 21, 25, 30, 36, 43, 52, 66, 90, 130], N = 54, pos = [];
    const at = (i, j) => { const a = ((j + (i % 2) * 0.5) / N) * TAU, r = R[i] * (i > 3 && i < 17 ? 1 + 0.05 * (vnoise(j * 0.9 + i * 7, i * 3.1) - 0.5) : 1), x = Math.cos(a) * r, z = Math.sin(a) * r; return [x, heightAt(x, z), z]; };
    for (let i = 0; i < R.length - 1; i++) for (let j = 0; j < N; j++) { const a = at(i, j), b = at(i, (j + 1) % N + (j + 1 === N ? N : 0) * 0), c = at(i + 1, j), d = at(i + 1, (j + 1) % N); if (i % 2) { pos.push(...a, ...b, ...d, ...a, ...d, ...c); } else { if (i) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); } }
    const g1 = C('#6fb23a'), g2 = C('#9acb4c'), g3 = C('#4c9440'), soil = C('#b07c4c'), wet = C('#7a5236'), sand = C('#d0a468');
    return still([raw(pos, (c) => {
      const q = pud(c.x, c.z), n = vnoise(c.x * 0.3 + 20, c.z * 0.3 + 7), col = g3.clone().lerp(g1, smoothstep(0.2, 0.5, n)).lerp(g2, smoothstep(0.5, 0.85, n));
      col.lerp(soil, 0.9 * (1 - smoothstep(0.9, 1.9, segD(c.x, c.z) + (n - 0.5)))); col.lerp(sand, (1 - smoothstep(1.55, 1.8, q + (n - 0.5) * 0.2)) * 0.8); col.lerp(wet, 1 - smoothstep(0.96, 1.16, q));
      return jit(col, 0.055);
    })], landMat, false, true);
  })();

  // ---------------------------------------------------------- textures: a soft glow, and an out-of-focus disc
  const discTex = (stops) => { const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); for (const [k, a] of stops) r.addColorStop(k, `rgba(255,255,255,${a})`); g.fillStyle = r; g.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t; };
  const softTex = discTex([[0, 1], [0.12, 0.85], [0.35, 0.3], [0.65, 0.08], [1, 0]]), bokehTex = discTex([[0, 0.5], [0.7, 0.55], [0.84, 0.75], [0.92, 0.35], [1, 0]]);
  const bokehMat = basic({ map: bokehTex, transparent: true, depthWrite: false, fog: false, opacity: 0.4 }), haloMat = basic({ ...add, map: softTex });

  // ---------------------------------------------------------- still life. `solid` is lit and casts shadows; `leafy` glows; `far` is the haze behind
  const solid = [], leafy = [], far = [], rooms = [];
  const GRASS = [['#2f7f34', '#8fd24a'], ['#3a8f3a', '#b4e05a'], ['#26703a', '#6cc04c'], ['#4a9a3c', '#d2ea74']];

  { // beyond the bed: a wall of grass, then flowers too big and far away to be in focus
    for (let i = 0; i < 184; i++) {
      const a = (i / 184) * TAU + rand() * 0.03, r = 44 + rand() * 11, x = Math.cos(a) * r, z = Math.sin(a) * r, back = Math.hypot(x - HOG.x, z - HOG.z) < 24, h = back ? 3 + rand() * 3 : 9 + rand() * 11, g = GRASS[i % 4];
      far.push(sheer(blade(x, z, h, 0.5 + rand() * 0.5, (rand() - 0.5) * h * 0.7, a + Math.PI / 2 + (rand() - 0.5), g[0], g[1], 3)));
    }
    for (let i = 0; i < 84; i++) { const a = (i / 84) * TAU + rand() * 0.05, r = 74 + rand() * 18, g = ['#3f8f52', '#58a85a', '#2f7f5a'][i % 3], h = 18 + rand() * 24; far.push(blade(Math.cos(a) * r, Math.sin(a) * r, h, 1.6 + rand() * 1.8, (rand() - 0.5) * h * 0.8, a + Math.PI / 2 + (rand() - 0.5) * 0.6, g, '#a4d67a', 3, -2)); }
    const HUES = [['#ff8fb4', '#ffe08a'], ['#ffd24a', '#c8783a'], ['#b99cff', '#fff0a0'], ['#ff7a5a', '#ffd88a'], ['#fff4e6', '#ffc84a']];
    for (let i = 0; i < 17; i++) {
      const a = (i / 17) * TAU + rand() * 0.2, r = 72 + rand() * 12, y = 15 + rand() * 17, R = 5 + rand() * 3.4, [p, c] = HUES[i % 5], n = 9, pos = [], t = rand() * 0.6 - 0.3;
      for (let k = 0; k < n; k++) { const q = (k / n) * TAU, w = 0.36; pos.push(0, 0, 0, Math.cos(q - w) * R * 0.8, Math.sin(q - w) * R * 0.8, 0.6, Math.cos(q) * R, Math.sin(q) * R, 0.9, 0, 0, 0, Math.cos(q) * R, Math.sin(q) * R, 0.9, Math.cos(q + w) * R * 0.8, Math.sin(q + w) * R * 0.8, 0.6); }
      const x = Math.cos(a) * r, z = Math.sin(a) * r, face = Math.atan2(-x, -z);
      far.push(raw(pos, () => jit(p, 0.06)).rotateX(t).rotateY(face).translate(x, y, z), prep(new THREE.CircleGeometry(R * 0.34, 9), C(c)).translate(0, 0, 1.1).rotateX(t).rotateY(face).translate(x, y, z), rod('#5aa85c', 0.8, 0.5, [x * 1.02, -2, z * 1.02], [x * 1.01, y, z * 1.01], 4));
    }
  }
  still(far, farMat);

  { // the sun, caught in every wet thing beyond the bed
    const pos = [], col = [], uv = [], hue = ['#fff6b8', '#ffd8e8', '#d8ffd0', '#ffffff', '#ffe9a0', '#e4d8ff'].map(C);
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * TAU + rand() * 0.1, r = 58 + rand() * 8, y = 6 + rand() * 34, s = 1.2 + rand() * 2.8, x = Math.cos(a) * r, z = Math.sin(a) * r, tx = -Math.sin(a) * s, tz = Math.cos(a) * s, c = hue[i % 6];
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { pos.push(x + tx * u, y + v * s, z + tz * u); uv.push(u / 2 + 0.5, v / 2 + 0.5); col.push(c.r, c.g, c.b); }
    }
    const g = new THREE.BufferGeometry(); for (const [k, a, n] of [['position', pos, 3], ['color', col, 3], ['uv', uv, 2]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, n)); mk(g, bokehMat).renderOrder = 1;
  }
  const beams = (() => { // sunbeams slanting in from the right
    const pos = [], cols = [], one = C('#ffffff'), none = C('#000000');
    for (const [x, z, w, k] of [[-14, -16, 3.2, 0.8], [-3, -13, 2.2, 1], [9, -18, 4, 0.7], [20, -17, 2.6, 0.9]]) { const top = [x + 13, 30, z], wide = w * 0.55; for (const [u, v] of [[-1, 0], [0, 1]]) { const p = (e, y) => (y ? [top[0] + e * wide, top[1], z] : [x + e * w, 0.4, z]), c = (e, y) => (e === 0 && y ? one.clone().multiplyScalar(k) : none); for (const [e, y] of [[u, 0], [v, 0], [v, 1], [u, 0], [v, 1], [u, 1]]) { pos.push(...p(e, y)); cols.push(c(e, y)); } } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cols.flatMap((c) => [c.r, c.g, c.b]), 3)); const m = mk(g, beamMat); m.renderOrder = 2; return m;
  })();
  const clouds = (() => { const g = []; for (const [deg, r, y, s] of [[-62, 190, 74, 1], [-112, 210, 92, 1.3], [20, 200, 84, 1.1], [95, 190, 80, 1], [165, 210, 88, 1.3]]) { const x = Math.cos(deg * RAD) * r, z = Math.sin(deg * RAD) * r; for (const [dx, dy, q] of [[-13, 0, 8], [0, 3, 12], [13, 0, 9], [23, -2, 5]]) g.push(bit('#ffffff', q * s, q * 0.5 * s, q * 0.7 * s, x + dx * s * Math.sin(deg * RAD), y + dy, z - dx * s * Math.cos(deg * RAD))); } return still(g, cloudsMat); })();

  { // tufts, clover, pebbles, fallen petals
    const busy = (x, z) => pud(x, z) < 1.75 || segD(x, z) < 1.3 || (Math.abs(x - NEST.x) < 6.4 && z > -1 && z < 9) || Math.hypot(x - STAGE.x, z - STAGE.z) < 3 || Math.hypot(x - TOWN.x, z - TOWN.z) < 7.5 || (x > 9.5 && x < 18.5 && z > 0 && z < 10) || (x > -11 && x < 12 && z > 10.5 && z < 19);
    for (let i = 0; i < 190; i++) {
      const a = rand() * TAU, r = 9 + Math.sqrt(rand()) * 24, x = Math.cos(a) * r, z = Math.sin(a) * r, tall = r < 27 && z < -5; if (busy(x, z)) continue;
      const g = GRASS[i % 4], n = 2 + (i % 2); for (let k = 0; k < n; k++) leafy.push(sheer(blade(x + rand() - 0.5, z + rand() - 0.5, (tall ? 3 + rand() * 5.5 : 1.2 + rand() * 1.8), 0.16 + rand() * 0.14, (rand() - 0.5) * 3, rand() * TAU, g[0], g[1], tall ? 3 : 2)));
    }
    for (let i = 0; i < 46; i++) { const a = rand() * TAU, r = 9.5 + rand() * 19, x = Math.cos(a) * r, z = Math.sin(a) * r, y = heightAt(x, z), s = 0.45 + rand() * 0.4; if (busy(x, z)) continue; solid.push(rod('#6cab3c', 0.05, 0.05, [x, y - 0.1, z], [x, y + 0.9 * s, z], 3)); for (let k = 0; k < 3; k++) leafy.push(sheer(place(leafGeo({ L: s, W: s * 0.5, wide: 1, n: 3, a: '#3f9a44', b: '#8ed05c', up: 0.15 }), x, y + 0.9 * s, z, k * 2.09 + i))); }
    for (let i = 0; i < 34; i++) { const a = rand() * TAU, q = i < 20 ? 1.05 + rand() * 0.1 : 0, x = q ? PUD.x + Math.cos(a) * PUD.rx * q : Math.cos(a) * (11 + rand() * 18), z = q ? PUD.z + Math.sin(a) * PUD.rz * q : Math.sin(a) * (11 + rand() * 18), s = 0.25 + rand() * (q ? 0.35 : 0.8); if (!q && busy(x, z)) continue; solid.push(bit(jit(['#a8a0a8', '#c8b8a4', '#8c94a0', '#d8c4b0'][i % 4], 0.08), s, s * 0.6, s * 0.8, x, heightAt(x, z) + s * 0.2, z).rotateY(0)); }
    for (let i = 0; i < 16; i++) { const a = rand() * TAU, r = 10 + rand() * 13, x = Math.cos(a) * r, z = Math.sin(a) * r; if (busy(x, z)) continue; leafy.push(sheer(place(leafGeo({ L: 1, W: 0.42, wide: 1, n: 3, up: 0.25, a: '#ffd0dc', b: ['#ff8fb4', '#ffb04a', '#fff2dc'][i % 3] }), x, heightAt(x, z) + 0.07, z, a * 3))); }
  }

  { // the garden tap: a post, a pipe, and brass gone a little green
    const w = ['#a07048', '#b8845a', '#94643e'], x = SPOUT.x, z = -8;
    for (let i = 0; i < 5; i++) solid.push(slab(w[i % 3], 1.7, 3, 1.3, x, 1 + i * 2.98, z)); solid.push(turned([[0, 1.2, '#8a5c3a'], [0.9, 0.02, '#8a5c3a']], 4).rotateY(Math.PI / 4).translate(x, 14.3, z));
    solid.push(rod('#c89a5c', 0.42, 0.42, [x, -0.5, z + 1.1], [x, 11.6, z + 1.1], 8), rod('#d8a848', 0.62, 0.62, [x, 11.3, z + 1.1], [x, 12.7, z + 1.1], 8, false));
    for (const y of [3, 8]) solid.push(slab('#8c94a0', 1.5, 0.35, 0.3, x, y, z + 1.45)); solid.push(rod('#f0bc4e', 0.52, 0.55, [x, 12, z + 1.4], [x, 12, z + 4.6], 8), rod('#d8a040', 0.74, 0.74, [x, 12, z + 2.2], [x, 12, z + 2.7], 8, false), rod('#ffd46a', 0.72, 0.72, [x, 12, z + 3.8], [x, 12, z + 4.4], 8, false), bit('#f0bc4e', 0.72, 0.68, 0.72, x, 11.95, z + 5.1), rod('#f0bc4e', 0.55, 0.5, [x, 12, z + 5.1], [x, 11, SPOUT.z], 8), rod('#ffd46a', 0.55, 0.6, [x, 11.15, SPOUT.z], [x, 10.6, SPOUT.z], 8), rod('#6fb8a0', 0.3, 0.3, [x, 12.4, z + 3.2], [x, 13.4, z + 3.2], 6));
    // a cane, for the other side of the web
    const cx = WEB.x - WEB.r - 0.75; solid.push(...stem([[cx - 0.4, -0.5, WEB.z - 0.2], [cx - 0.2, 5, WEB.z], [cx, 10, WEB.z], [cx + 0.1, 14, WEB.z]], 0.26, 0.2, '#d8b868', 6)); for (const y of [3.4, 7, 10.4]) solid.push(rod('#b89444', 0.31, 0.31, [cx - 0.13, y, WEB.z], [cx - 0.12, y + 0.22, WEB.z], 6));
  }

  { // toadstools: a big one for a bandstand, and its little relations
    const shroom = (x, z, h, r, cap, spot, lean = 0) => { const y = heightAt(x, z) - 0.3, fl = h > 3; solid.push(turned([[0, r * 0.34, '#f4e6cc'], [h * 0.3, r * 0.24, '#fff4e0'], [h * 0.86, r * 0.22, '#f0dcc0']], 9, x, y, z), turned([[h * 0.84, r * 0.2, '#e8b8a4'], [h * 0.8, r * 0.95, '#f6d2be'], [h * 0.86, r * 1.02, cap], [h * 0.97, r * (fl ? 0.93 : 0.74), cap], [h * (fl ? 1.03 : 1.2), r * (fl ? 0.68 : 0.36), cap], [h * (fl ? 1.03 : 1.28), 0, cap]], 13, x, y, z)); for (let i = 0; i < 8; i++) { const a = i * 2.4 + lean, q = fl ? 0.98 : 0.7 + (i % 2) * 0.2; solid.push(gem(spot, r * 0.12, r * 0.07, r * 0.12, x + Math.cos(a) * r * q, y + h * (fl ? 0.93 : 1.0), z + Math.sin(a) * r * q)); } };
    shroom(STAGE.x, STAGE.z, STAGE.y + 0.2, 3.5, '#8a5ad0', '#ffe9a8'); shroom(9.4, -5.6, 2.0, 1.1, '#ffb43c', '#fff6d8', 1); shroom(16.6, -5.2, 2.7, 1.3, '#ffb43c', '#fff6d8', 2); shroom(-17.4, -14, 5, 2.2, '#4ec0b8', '#fff6d8'); shroom(-21, 9.5, 2.5, 1.4, '#ff8a6a', '#fff6d8'); shroom(-19.2, 11.4, 1.7, 0.9, '#ff8a6a', '#fff6d8', 2);
  }

  { // the ants' nest: a hillock sliced open, with rooms
    const { x: X, z: Z, w: W, h: H } = NEST, top = (u) => H * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.4)), 0.62) * (1 + 0.05 * Math.sin(u * 9)), sh = new THREE.Shape(), N = 22;
    sh.moveTo(-W, -0.6); for (let i = 0; i <= N; i++) { const u = (i / N) * 2 - 1; sh.lineTo(u * W, Math.max(-0.3, top(u))); } sh.lineTo(W, -0.6); sh.closePath();
    const back = [], tint = { 0: '#ffcf8a', 1: '#ffc0a0', 2: '#ffe09a', 3: '#c8a8f0', 4: '#a8d8d0' };
    ROOMS.forEach(([cx, cy, rw, rh], k) => {
      const pts = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * TAU + 0.31, c = Math.cos(a), s = Math.sin(a); return [cx + rw * Math.sign(c) * Math.pow(Math.abs(c), 0.6), cy + rh * Math.sign(s) * Math.pow(Math.abs(s), 0.6)]; }), hole = new THREE.Path(), D = 1.7, side = [];
      pts.forEach(([a, b], i) => (i ? hole.lineTo(a, b) : hole.moveTo(a, b))); hole.closePath(); sh.holes.push(hole);
      pts.forEach((p, i) => { const q = pts[(i + 1) % 10]; quad(side, [p[0], p[1], 0], [q[0], q[1], 0], [q[0], q[1], -D], [p[0], p[1], -D]); }); const s2 = new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b)));
      back.push(raw(side, (c, i) => jit(C(tint[k]).multiplyScalar(c.y < cy ? 0.72 : 0.5), 0.05)), prep(new THREE.ShapeGeometry(s2), C(tint[k]).multiplyScalar(0.82)).translate(0, 0, -D));
    });
    const face = prep(new THREE.ShapeGeometry(sh)); face.computeVertexNormals(); paint(face, () => C('#a06a40'));
    const dirt = [face];
    for (const g of dirt) solid.push(g.translate(X, 0, Z));
    for (let i = 0; i < 26; i++) { const u = rand() * 1.8 - 0.9, y = 0.2 + rand() * (top(u) - 0.8), x = u * W; if (y < 0 || ROOMS.some(([a, b, c, d]) => Math.abs(x - a) < c + 0.3 && Math.abs(y - b) < d + 0.3)) continue; const s = 0.1 + rand() * 0.16; solid.push(bit(jit(['#d8b48a', '#7c5030', '#c8c0c0', '#8c5c38'][i % 4], 0.08), s * 1.3, s, 0.08, X + x, y, Z + 0.02)); }
    // tunnels are dark grooves between the rooms
    const groove = (pts) => { for (let i = 0; i < pts.length - 1; i++) { const [a, b] = pts[i], [c, d] = pts[i + 1], l = Math.hypot(c - a, d - b), nx = (-(d - b) / l) * 0.3, ny = ((c - a) / l) * 0.3, p = []; quad(p, [a - nx, b - ny, 0], [c - nx, d - ny, 0], [c + nx, d + ny, 0], [a + nx, b + ny, 0]); solid.push(raw(p, () => C('#4c2c1c')).translate(X, 0, Z + 0.02 + i * 0.002)); } }; TUNNELS.forEach(groove);
    for (const g of back) rooms.push(g.translate(X, 0, Z));
    const hill = [], M = 7; for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const at = (a, b) => { const u = (a / N) * 2 - 1, v = b / M; return [X + u * W * (1 - 0.1 * v * v), Math.max(-0.5, top(u) * Math.pow(Math.max(0, 1 - Math.pow(v, 2.2)), 0.6) + (v > 0 && v < 1 ? (vnoise(a * 0.7, b * 1.3) - 0.5) * 0.7 * v : 0)), Z - v * 5]; }; quad(hill, at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)); }
    solid.push(raw(hill, (c) => jit(C('#5aa03a').lerp(C('#9acb4c'), vnoise(c.x * 0.7 + 4, c.z * 0.9)), 0.07)));
    for (let i = 0; i < N; i++) { const u = (i / N) * 2 - 1, v = ((i + 1) / N) * 2 - 1, p = []; quad(p, [u * W, top(u), 0.1], [v * W, top(v), 0.1], [v * W, top(v) - 0.42 - rand() * 0.3, 0.06], [u * W, top(u) - 0.42 - rand() * 0.2, 0.06]); if (top(u) > 0.5 && top(v) > 0.5) solid.push(raw(p, () => jit(i % 2 ? '#6cb03c' : '#84c048', 0.07)).translate(X, 0, Z)); }
    solid.push(turned([[0, 0.95, '#d8a878'], [0.3, 0.8, '#e8bc8c'], [0.45, 0.55, '#c89868'], [0.2, 0.4, '#3a2016'], [0.2, 0, '#2a160e']], 9).rotateX(1.15).rotateY(0.7).translate(DOOR.x - 0.5, 0.95, DOOR.z - 0.5));
    for (let i = 0; i < 7; i++) leafy.push(sheer(blade(X - 4 + i * 1.3, Z - 1.4 - rand(), 1 + rand() * 1.4, 0.13, rand() * 1.6 - 0.8, rand() * 6, '#3a8f3a', '#b4e05a', 2, top((i * 1.3 - 4) / W) * 0.86)));
  }

  { // the corner of somebody's picnic
    const n = 7, p = [], cols = [], a = C('#ff6a5a'), b = C('#fff6ec'), m = C('#ffb0a4'), at = (i, j) => { const x = 17.6 + i * 1.5 + j * 0.35, z = 1.0 + j * 1.15 - i * 0.2; return [x, Math.max(heightAt(x, z), -0.1) + 0.16 + 0.22 * Math.sin(i * 1.7 + j) * Math.sin(j * 1.1) + (i === 0 ? -0.1 : 0.12), z]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < n - 1; j++) { quad(p, at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)); const c = i % 2 && j % 2 ? a : i % 2 || j % 2 ? m : b; cols.push(c, c); } still([raw(p, (c, i) => cols[i])], landMat, false, true);
    const cake = [turned([[0, 0, '#fff'], [0, 3, '#e8a860'], [1.1, 3, '#fff2d8'], [1.4, 3, '#ff9ab0'], [1.65, 3, '#e8a860'], [2.6, 3, '#fff'], [3.0, 2.9, '#fff'], [3.05, 0, '#fff']], 5)]; const g = cake[0]; const pp = g.attributes.position.array; for (let i = 0; i < pp.length; i += 3) { const r = Math.hypot(pp[i], pp[i + 2]), an = Math.atan2(pp[i + 2], pp[i]); pp[i] = Math.cos(an * 0.16) * r; pp[i + 2] = Math.sin(an * 0.16) * r; } solid.push(g.rotateY(2.5).translate(24.4, 0.4, 3.6), rod('#d8dce8', 0.12, 0.2, [19.6, 0.6, 1.4], [23, 0.75, -0.6], 5), bit('#e8ecf4', 0.95, 0.22, 0.6, 23.8, 0.8, -1.1));
  }

  { // for the walk round the back: a watering can, a trowel stuck in the soil, a plant label
    const cx = 7, cz = -23, first = solid.length; solid.push(turned([[0, 4.2, '#4aa8c8'], [0.5, 4.2, '#ffffff'], [1, 4.2, '#4aa8c8'], [6.4, 3.7, '#7cc8de'], [7, 3.7, '#4aa8c8'], [7.1, 3.2, '#2c7896'], [5.5, 0, '#1c5066']], 14, cx, -0.2, cz), ...stem([[cx + 3.8, 1.6, cz], [cx + 7.4, 4.6, cz], [cx + 9.6, 8.6, cz]], 0.8, 0.45, '#4aa8c8', 7), rod('#ffd46a', 0.5, 1.6, [cx + 9.6, 8.5, cz], [cx + 10.6, 9.8, cz], 9, false), ...stem([[cx - 3.6, 1.6, cz], [cx - 6.2, 4, cz], [cx - 5.4, 7.6, cz], [cx - 1.5, 9.6, cz], [cx + 3, 7, cz]], 0.32, 0.32, '#ffd46a', 6)); for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; solid.push(bit('#fff4c0', 0.42, 0.42, 0.2, 0, 3.6, 3.95).rotateY(a).translate(cx, 0, cz)); }
    for (const g of solid.slice(first)) g.translate(-cx, 0, -cz).scale(1.6, 1.6, 1.6).translate(CAN.x, CAN.y, CAN.z);
    const tx = -39, tz = 21, tg = heightAt(-39, 21); solid.push(rod('#d85a4a', 1.0, 0.8, [tx, tg + 8.4, tz], [tx - 0.8, tg + 15, tz + 0.3], 7, false), rod('#a8b0bc', 0.36, 0.4, [tx + 0.4, tg + 4.4, tz], [tx, tg + 8.6, tz], 6), slab('#c4ccd8', 3.6, 5.4, 0.4, 0, 0, 0).rotateY(1.0).translate(tx + 0.3, tg + 2.2, tz));
    solid.push(slab('#fff8e8', 1.9, 6, 0.2, 19, 2.6, 17.5).rotateY(0), slab('#ff8a5a', 1.2, 0.5, 0.05, 19, 4.4, 17.62), slab('#6cb04c', 0.9, 0.18, 0.05, 19, 3.6, 17.62), slab('#6cb04c', 1.2, 0.18, 0.05, 19, 3.1, 17.62));
  }

  // ---------------------------------------------------------- flowers. Heads nod and petals close at night, so those are on the skeleton
  const flowers = [];
  const petalOf = (o) => shape(sheer(leafGeo(o)), 'leaf'), P = {
    sun: petalOf({ L: 2.5, W: 0.62, n: 4, up: 0.3, a: '#ff9a1e', b: '#ffe04a' }), poppy: petalOf({ L: 2.7, W: 1.75, n: 4, wide: 1, up: 0.2, fold: 0.14, a: '#c8203c', b: '#ff6a4a' }), pink: petalOf({ L: 2.5, W: 0.95, n: 4, wide: 1, up: 0.1, a: '#d84a9a', b: '#ffa8d4' }),
    white: petalOf({ L: 2.2, W: 0.46, n: 3, wide: 1, up: 0.1, a: '#e4ecc8', b: '#ffffff' }), tulip: petalOf({ L: 3.0, W: 1.15, n: 4, up: 0.1, droop: -0.4, fold: 0.35, a: '#ff7a2a', b: '#ffd45a' }), blue: petalOf({ L: 1.9, W: 0.6, n: 3, wide: 1, up: 0.1, a: '#4a5ae0', b: '#9ab4ff' }),
  }, HEART = {
    sun: shape([turned([[0, 1.75, '#7a4a26'], [0.32, 1.45, '#9a5c28'], [0.5, 0.9, '#c8822e'], [0.56, 0, '#e8a83a']], 12), turned([[-0.4, 0.3, '#5aa03a'], [0, 1.7, '#5aa03a']], 9)]), poppy: shape([turned([[0, 0.7, '#5a3a7a'], [0.5, 0.55, '#7a5aa0'], [0.7, 0, '#a8d06a']], 9)]), pink: shape([turned([[0, 0.62, '#f0a02a'], [0.34, 0.45, '#ffd84a'], [0.42, 0, '#ffe88a']], 9)]), tulip: shape([turned([[0, 0.5, '#6cb04c'], [0.6, 0.2, '#ffe88a'], [1.3, 0.1, '#fff0a8']], 6)]),
  };
  HEART.white = HEART.blue = HEART.pink;
  function flower(kind, x, z, h, { n = 8, tilt = 1.1, ry = 0, s = 1, shut = 1.0, open = 0.1, leaves = 2, lean = 0.6 } = {}) {
    const y = heightAt(x, z), hx = x + Math.sin(ry) * lean, hz = z + Math.cos(ry) * lean; solid.push(...stem([[x, y - 0.3, z], [x - lean * 0.3, y + h * 0.4, z], [x, y + h * 0.8, z], [hx, y + h, hz]], 0.3 * Math.sqrt(s) + 0.06, 0.2 * Math.sqrt(s), '#5fa63c'));
    for (let i = 0; i < leaves; i++) leafy.push(sheer(place(leafGeo({ L: 3.4 * s, W: 0.95 * s, n: 5, up: 1.6 * s, droop: 2 * s, a: '#3a8c38', b: '#8ed04e', rib: true }), x, y + h * (0.2 + 0.26 * i), z, ry + 1.2 + i * 2.7)));
    const head = node(rig, hx, y + h, hz, ry, s); head.rotation.x = tilt; hang(HEART[kind], head); const petals = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * TAU, p = hang(P[kind], head, Math.sin(a) * (kind === 'sun' ? 1.5 : 0.35), 0, Math.cos(a) * (kind === 'sun' ? 1.5 : 0.35), { ry: a }); p.rotation.x = -open; petals.push(p); }
    const f = { kind, head, petals, tilt, ry, shut, open, seed: rand() * 9, spin: 0, spun: 0, wag: 0, x: hx, y: y + h, z: hz, s }; flowers.push(f); return f;
  }
  const sunny = flower('sun', -11.2, -10.5, 14.2, { n: 17, tilt: 1.15, ry: 0.22, shut: 0.7, open: 0.06, leaves: 3, lean: 1 });
  flower('pink', -17.8, -15.5, 11.6, { n: 8, tilt: 0.95, ry: 0.3, s: 1.1 }); flower('white', 6.6, -16.5, 15.6, { n: 13, tilt: 1.1, ry: -0.1, s: 1.25 }); flower('poppy', 26.2, -6.5, 12.8, { n: 5, tilt: 0.75, ry: -0.5, open: 0.55, shut: 1.25, s: 1.2 }); flower('tulip', -23.2, -1.8, 9.2, { n: 6, tilt: 0.25, ry: 0.6, open: 1.12, shut: 1.42, s: 1.15 });
  flower('blue', -6.4, -14.5, 6.6, { n: 9, tilt: 0.9, s: 0.85 }); flower('white', -20.4, 14.6, 5.4, { n: 12, tilt: 0.7, ry: -0.4, s: 0.7, leaves: 1 }); flower('pink', 22.5, 13.2, 3.6, { n: 8, tilt: 0.7, ry: 2.4, s: 0.75, leaves: 1 }); flower('blue', 11.5, 19.5, 3.6, { n: 9, tilt: 0.5, ry: 2.9, s: 0.55, leaves: 1 }); flower('poppy', -15.5, 21.5, 3.6, { n: 5, tilt: 0.6, ry: 3, open: 0.5, shut: 1.25, s: 0.55, leaves: 1 }); flower('tulip', 14.6, -20, 9.5, { n: 6, tilt: 0.25, ry: 2.6, open: 1.1, shut: 1.42, s: 1.0 });

  // ---------------------------------------------------------- the strawberry plant, whose biggest leaf is Wellington's lunch
  const LEAFWAY = [[10.2, 1.7], [11.6, 2.15], [13.4, 2.35], [15, 2.2], [16.5, 2.1], [17.5, 3.0], [17.8, 4.7], [17.4, 6.6], [16.5, 7.7], [15.3, 8.25]].map(([x, y]) => V(x, y, 4.6)), HOOK = LEAFWAY[9];
  const wayCurve = new THREE.CatmullRomCurve3(LEAFWAY), WAYLEN = wayCurve.getLength();
  const CHUNKS = 9, CHEW = 3.7; // the leaf is eaten from the tip in bites
  const chunks = [];
  {
    const gy = heightAt(16.6, 4.6), green = ['#3a9440', '#66b848'];
    solid.push(...stem([[17.3, gy - 0.4, 4.3], [16.9, 0.9, 4.4], [16.7, 1.9, 4.6], ...[5, 6, 7, 8, 9].map((i) => LEAFWAY[i].toArray())], 0.26, 0.1, '#6aa83e'), rod('#6aa83e', 0.1, 0.05, HOOK.toArray(), [14.7, 8.0, 4.6], 4));
    for (const [x, z, h, a, L] of [[17.6, 4.2, 3.4, 1.3, 3.4], [17.4, 3.8, 1.9, 2.5, 3.2], [17.2, 5.0, 0.7, 0.5, 2.6]]) for (const q of [-0.8, 0, 0.8]) leafy.push(sheer(place(leafGeo({ L, W: L * 0.36, n: 4, wide: 0.6, up: 0.9, droop: 1.1, a: green[0], b: '#a4dc5c', rib: true }), x, h, z, a + q)));
    const wide = (u) => 1.75 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + u * 0.93)), 0.7), at = (s, w) => { const p = wayCurve.getPointAt(clamp01(s / WAYLEN)), k = wide(1 - s / 6.7) * w; return [p.x, p.y - 0.1 + Math.abs(w) * 0.16 - k * 0.5, 4.6 + k]; };
    for (let i = 0; i < CHUNKS; i++) { const a = (i / CHUNKS) * 6.7, b = ((i + 1) / CHUNKS) * 6.7, m = (a + b) / 2, p = [], cols = [], c = C(green[0]).lerp(C('#a8dc58'), 1 - i / CHUNKS), q = (x) => { cols.push(x, x); }; for (const w of [-1, 1]) { quad(p, at(a, 0), at(a, w * 0.62), at(b, w * 0.62), at(b, 0)); q(c); quad(p, at(a, w * 0.62), at(m, w), at(m, w), at(b, w * 0.62)); q(c.clone().multiplyScalar(0.88)); } const o = hang(shape(sheer(raw(p, (e, k) => cols[k]), 0.02), 'leaf'), rig); chunks.push(o); }
  }
  const berries = [[14.6, 7.9, 4.6, 0.8], [18.9, 3.0, 5.2, 0.95], [17.0, 1.35, 6.6, 0.62]].map(([x, y, z, k], i) => {
    solid.push(...(i ? [rod('#6aa83e', 0.07, 0.05, [17.2, 2.2, 4.7], [x, y, z], 3)] : [])); const o = node(rig, x, y, z, i, k);
    if (i !== 0) hang(BERRY(), o); return { o, swing: 0, x, y, z };
  });
  function BERRY() { if (BERRY.s) return BERRY.s; const g = [turned([[-2.0, 0, '#e0263c'], [-1.8, 0.4, '#e8304a'], [-1.0, 0.86, '#f03c4c'], [-0.4, 0.9, '#f4505a'], [-0.05, 0.5, '#ffb0a0'], [0, 0, '#ffd0b0']], 8)]; for (let i = 0; i < 14; i++) { const a = i * 2.4, y = -1.5 + (i / 14) * 1.2, r = y < -1 ? lerp(0.45, 0.88, (y + 1.8) / 0.8) : 0.9; g.push(gem('#ffe07a', 0.06, 0.1, 0.06, Math.cos(a) * r, y, Math.sin(a) * r)); } for (let i = 0; i < 6; i++) g.push(leafGeo({ L: 0.85, W: 0.25, n: 2, droop: 0.4, up: 0.2, a: '#4a9c3c', b: '#8ed04e' }).rotateY(i * 1.05)); return (BERRY.s = shape(g)); }

  // ---------------------------------------------------------- Little Crock: a town of upturned flowerpots, home of the Trundles (woodlice)
  const glow = [], pots = [];
  function crock(x, z, h, r, c, { ry = 0, y = heightAt(x, z) - 0.15, door = true } = {}) {
    const dark = '#' + C(c).multiplyScalar(0.8).getHexString(), out = [turned([[0, r * 1.12, c], [h * 0.2, r * 1.1, c], [h * 0.2, r * 0.98, dark], [h, r * 0.72, c], [h, r * 0.3, dark], [h * 0.96, 0, '#6a3824']], 11)], g = [];
    const wall = (yy) => r * lerp(0.98, 0.72, (yy / h - 0.2) / 0.8) + 0.05, on = (geo, a, yy, d = 0) => geo.rotateY(a).translate(Math.sin(a) * (wall(yy) + d), yy, Math.cos(a) * (wall(yy) + d));
    for (const [a, k] of door ? [[-0.75, 0.62], [0.75, 0.62], [0, 0.78], [2.4, 0.6], [-2.4, 0.6]] : [[-0.5, 0.5], [0.6, 0.62], [3, 0.5]]) { out.push(on(prep(new THREE.CircleGeometry(r * 0.25, 8), C('#fff0d0')), a, h * k, -0.02)); g.push(on(prep(new THREE.CircleGeometry(r * 0.18, 8), C('#ffe49a')), a, h * k, 0.02)); out.push(on(prep(new THREE.PlaneGeometry(r * 0.36, 0.06), C('#fff0d0')), a, h * k, 0.05), on(prep(new THREE.PlaneGeometry(0.06, r * 0.36), C('#fff0d0')), a, h * k, 0.05)); }
    if (door) { out.push(slab('#fff0d0', r * 0.72, h * 0.42, 0.1, 0, h * 0.21, r * 1.1)); g.push(slab('#5a3020', r * 0.5, h * 0.34, 0.02, 0, h * 0.17, r * 1.1 + 0.06)); }
    for (const q of out) solid.push(q.rotateY(ry).translate(x, y, z)); for (const q of g) glow.push(q.rotateY(ry).translate(x, y, z));
    const o = { x, y, z, h, r, ry, door: null, open: 0 }; if (door) { const d = node(rig, x, y, z, ry); o.door = hang(shape([slab(['#4a9cc8', '#f0b03c', '#7cb84c', '#c85a9a'][pots.length % 4], r * 0.5, h * 0.34, 0.08, r * 0.25, h * 0.17, 0), gem('#fff4c0', 0.06, 0.06, 0.06, r * 0.42, h * 0.17, 0.07)]), d, -r * 0.25, 0, r * 1.1 + 0.1); } pots.push(o); return o;
  }
  crock(TOWN.x - 3.0, TOWN.z + 1.5, 4.6, 1.9, '#d8764a', { ry: -0.35 }); crock(TOWN.x + 5.2, TOWN.z + 2.0, 3.8, 1.7, '#e08c58', { ry: -0.5 }); crock(TOWN.x + 1.0, TOWN.z - 1.4, 4.2, 2.3, '#c8643c', { ry: -0.3 });
  { const t = pots[2]; crock(t.x, t.z, 3.1, 1.5, '#e08c58', { ry: -0.2, y: t.y + 4.2, door: false }); crock(t.x + 0.1, t.z, 2.1, 0.95, '#d8764a', { ry: -0.4, y: t.y + 7.3, door: false }); // the town hall, with a sundial
    solid.push(prep(new THREE.CircleGeometry(0.72, 12), C('#fff6dc')).translate(0, 0, 1.0).rotateY(-0.3).translate(t.x, t.y + 8.4, t.z), rod('#d85a4a', 0.05, 0.03, [t.x - 0.3, t.y + 8.4, t.z + 1.0], [t.x - 0.6, t.y + 8.8, t.z + 1.35], 3), rod('#8a5c3a', 0.06, 0.05, [t.x, t.y + 9.3, t.z], [t.x, t.y + 11.2, t.z], 4), ...[-1, 1].map((s) => rod('#8a5c3a', 0.12, 0.12, [t.x + s * 0.6 - 2.4, t.y + 5, t.z + 1.4], [t.x + s * 0.6 - 2.4, t.y + 5.9, t.z + 1.4], 5))); leafy.push(raw([t.x, t.y + 11.1, t.z, t.x + 1.5, t.y + 10.75, t.z, t.x, t.y + 10.4, t.z], () => C('#ffd84a'))); }

  // ---------------------------------------------------------- the hive: somebody's lost gardening glove on a cane, one front door per finger
  const HIVE = { x: 8.7, y: 5.6, z: -10.6 }, fingers = [];
  {
    const { x, y, z } = HIVE, R = '#f0644e', K = '#ffb09a', gr = []; gr.push(rod('#d8b868', 0.24, 0.2, [0, -7, 0], [0, 0.4, 0], 6), turned([[-1.5, 1.15, '#fff0d0'], [-1.3, 1.45, '#5ab0a8'], [-0.7, 1.4, '#fff0d0'], [-0.4, 1.3, '#5ab0a8'], [0, 1.32, R], [1.2, 1.75, R], [2.5, 1.9, R], [3.0, 1.5, R], [3.1, 0, R]], 10));
    const finger = (fx, fy, lean, L, r) => { const e = [fx + Math.sin(lean) * L, fy + Math.cos(lean) * L, 0]; gr.push(rod(R, r, r * 0.94, [fx, fy - 0.3, 0], e, 8), ball(R, r * 0.94, r * 0.94, r * 0.94, ...e), bit('#ffd84a', 0.2, 0.2, 0.08, (fx + e[0]) / 2, (fy + e[1]) / 2, r)); gr.push(prep(new THREE.CircleGeometry(r * 0.6, 8), C('#4a1c22')).translate(e[0], e[1] - 0.15, r * 0.97), rod('#fff0d0', 0.05, 0.05, [e[0], e[1] - r * 0.85, r * 0.8], [e[0], e[1] - r * 0.85, r * 1.7], 3)); fingers.push(V(x + e[0], y + e[1] - 0.15, z + r)); };
    finger(-1.3, 2.6, -0.24, 2.0, 0.5); finger(-0.42, 2.9, -0.06, 2.6, 0.53); finger(0.5, 2.9, 0.1, 2.4, 0.53); finger(1.35, 2.5, 0.3, 1.7, 0.46); finger(-1.6, 1.0, -1.0, 1.5, 0.52);
    for (const [a, b] of [[-0.8, 1.4], [0.7, 0.8], [0.1, 2.2], [1.0, 1.9]]) gr.push(bit(K, 0.26, 0.26, 0.1, a, b, 1.72)); for (const g of gr) solid.push(g.scale(1, 1, 0.8).translate(x, y, z)); for (const f of fingers) f.z = z + (f.z - z) * 0.8;
  }

  { // the garden lamp, on a crook
    const { x, y, z } = LAMP, g = heightAt(x, z); solid.push(...stem([[x - 2.2, g - 0.5, z], [x - 2.2, 9, z], [x - 1.9, 11.6, z], [x - 0.9, 12.4, z], [x, 11.9, z]], 0.2, 0.13, '#4a5468', 5), turned([[1.35, 0, '#4a5468'], [0.95, 1.2, '#4a5468'], [0.85, 0.95, '#38404e']], 6, x, y, z), turned([[-1.35, 0.9, '#4a5468'], [-1.0, 1.0, '#4a5468'], [-0.95, 0, '#38404e']], 6, x, y, z), rod('#4a5468', 0.06, 0.06, [x, y + 1.3, z], [x, 11.95, z], 3)); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; solid.push(rod('#4a5468', 0.06, 0.06, [x + Math.cos(a) * 0.9, y - 1, z + Math.sin(a) * 0.9], [x + Math.cos(a) * 0.9, y + 0.9, z + Math.sin(a) * 0.9], 3)); }
    glow.push(turned([[-0.95, 0.72, '#ffe49a'], [0.85, 0.72, '#fff4c8']], 6, x, y, z));
  }
  for (const [x, z] of [[9.4, -5.6], [16.6, -5.2]]) glow.push(prep(new THREE.CircleGeometry(0.2, 7), C('#ffe49a')).translate(x, heightAt(x, z) + 0.8, z + 0.4));

  { // the Puddle Cup gate: two matches and a chequered ribbon
    const x = PUD.x + TRACK.rx, z = PUD.z; for (const s of [-1, 1]) { const px = x + s * 1.6, y = heightAt(px, z); solid.push(rod('#e8c88c', 0.14, 0.14, [px, y - 0.4, z], [px, y + 3.5, z], 4), bit('#e8483c', 0.26, 0.36, 0.26, px, y + 3.7, z)); }
    const p = [], cols = []; for (let i = 0; i < 9; i++) for (let j = 0; j < 2; j++) { const u = (e) => x - 1.6 + ((i + e) / 9) * 3.2, d = (e) => 3.15 - 0.35 * Math.sin(((i + e) / 9) * Math.PI) + heightAt(x, z), c = C((i + j) % 2 ? '#2c2430' : '#fffaf0'); quad(p, [u(0), d(0) - j * 0.38, z], [u(1), d(1) - j * 0.38, z], [u(1), d(1) - j * 0.38 - 0.38, z], [u(0), d(0) - j * 0.38 - 0.38, z]); cols.push(c, c); } leafy.push(raw(p, (c, i) => cols[i]));
    for (let i = 0; i < 6; i++) { const a = x - 1.3 + i * 0.52, c = i % 2 ? '#fffaf0' : '#4a3a40'; solid.push(slab(c, 0.52, 0.03, 0.4, a, heightAt(a, z) + 0.05, z)); }
  }

  // ---------------------------------------------------------- the puddle
  const PR = [0, 0.18, 0.36, 0.54, 0.7, 0.84, 0.95, 1.07], PN = 26, rings = Array.from({ length: 16 }, () => ({ x: 0, z: 0, y: 0, t: 9, r: 1, on: false })); let ringAt = 0, level = 0;
  const water = (() => {
    const vx = [], vz = [], map = [], pos = []; const id = (i, j) => (i === 0 ? 0 : 1 + (i - 1) * PN + (((j % PN) + PN) % PN));
    for (let i = 0; i < PR.length; i++) for (let j = 0; j < (i ? PN : 1); j++) { const a = ((j + (i % 2) * 0.5) / PN) * TAU, k = PR[i] * (1 + 0.05 * Math.sin(3 * a + 1) + 0.04 * Math.sin(2 * a + 0.5)); vx.push(PUD.x + Math.cos(a) * PUD.rx * k); vz.push(PUD.z + Math.sin(a) * PUD.rz * k); }
    for (let i = 0; i < PR.length - 1; i++) for (let j = 0; j < PN; j++) { const a = id(i, j), b = id(i, j + 1), c = id(i + 1, j), d = id(i + 1, j + 1); if (i === 0) map.push(0, d, c); else if (i % 2) map.push(a, b, d, a, d, c); else map.push(a, b, c, b, d, c); }
    for (const k of map) pos.push(vx[k], 0, vz[k]); const g = raw(pos, (c) => jit(C('#5cc8e0').lerp(C('#2c8cc0'), 1 - smoothstep(0.2, 0.95, pud(c.x, c.z))).lerp(C('#d8f8f0'), smoothstep(0.86, 1.02, pud(c.x, c.z)) * 0.8), 0.06)), m = mk(g, waterMat, false, true), P = g.attributes.position, y = new Float32Array(vx.length); P.setUsage(THREE.DynamicDrawUsage);
    return { m, step(t, rough) { for (let k = 0; k < y.length; k++) { let h = 0.035 * Math.sin(vx[k] * 1.7 + t * 1.6) + 0.03 * Math.sin(vz[k] * 2.1 - t * 1.3) + rough * 0.13 * Math.sin(vx[k] * 3.1 + vz[k] * 2.3 + t * 9); for (let q = 0; q < rings.length; q++) { const r = rings[q]; if (!r.on || r.t > 1.4) continue; const d = Math.hypot(vx[k] - r.x, vz[k] - r.z) - r.t * 3.2; if (d < 0.9 && d > -0.9) h += 0.2 * r.r * Math.cos(d * 1.75) * (1 - r.t / 1.4); } y[k] = PUD.y + level + h; } for (let i = 0; i < map.length; i++) P.array[i * 3 + 1] = y[map[i]]; P.needsUpdate = true; } };
  })();
  const ring = (x, z, r = 1, y = null) => { const o = rings[ringAt = (ringAt + 1) % rings.length]; o.x = x; o.z = z; o.t = 0; o.r = r; o.on = pud(x, z) < 1; o.y = y === null ? (o.on ? PUD.y + 0.12 : heightAt(x, z) + 0.08) : y; };

  // ---------------------------------------------------------- Madame Plink's web, strung like a harp. Plucks make it shiver.
  const web = (() => {
    const pos = [], cols = [], rad = [], th = C('#f4fbff'), dew = C('#ffffff'), S = 15, RI = [0.34, 0.72, 1.14, 1.58, 2.04, 2.52, 3.0], an = (i) => (i / S) * TAU + 0.12 * Math.sin(i * 2.3), pt = (i, r) => { const a = an(i); return [Math.cos(a) * r, Math.sin(a) * r]; };
    const line = (a, b, w, c = th) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (-(b[1] - a[1]) / l) * w, ny = ((b[0] - a[0]) / l) * w; for (const [p, s] of [[a, -1], [b, -1], [b, 1], [a, -1], [b, 1], [a, 1]]) { pos.push(WEB.x + p[0] + nx * s, WEB.y + p[1] + ny * s, WEB.z); cols.push(c.r, c.g, c.b); rad.push(Math.hypot(p[0], p[1])); } };
    for (let i = 0; i < S; i++) line([0, 0], pt(i, 3.15), 0.022); for (let k = 0; k < RI.length; k++) for (let i = 0; i < S; i++) { const a = pt(i, RI[k]), b = pt(i + 1, RI[k]), m = [(a[0] + b[0]) * 0.47, (a[1] + b[1]) * 0.47 - 0.02]; line(a, m, 0.02); line(m, b, 0.02); if ((i + k) % 2) { const q = 0.07 + (k % 3) * 0.015; for (const [dx, dy] of [[q, 0], [0, q], [-q, 0], [0, -q]].map((e, n, l) => [e, l[(n + 1) % 4]])) { for (const e of [[0, 0], dx, dy]) { pos.push(WEB.x + m[0] + e[0], WEB.y + m[1] + e[1], WEB.z + 0.02); cols.push(dew.r, dew.g, dew.b); rad.push(RI[k]); } } } }
    for (const [i, x, y] of [[1, 6.15, 2.2], [14, 6.15, -1.9], [6, -3.9, 2.6], [8, -4.0, -1.2], [4, -3.85, 5.0], [11, -3.95, -5.0], [3, 6.15, 4.9]]) line(pt(i, 3.1), [x, y], 0.03);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); const m = mk(g, webMat), P = g.attributes.position; m.renderOrder = 1; let calm = true;
    return { m, amp: 0, z: (r) => (r > 4 ? 0 : 1 - (r / 4) ** 2), step(t, dt) { this.amp *= Math.exp(-2.2 * dt); if (this.amp < 0.004) { if (calm) return; calm = true; this.amp = 0; } else calm = false; for (let i = 0; i < rad.length; i++) P.array[i * 3 + 2] = WEB.z + this.amp * this.z(rad[i]) * Math.sin(t * 34 - rad[i] * 3.2); P.needsUpdate = true; } };
  })();

  // ---------------------------------------------------------- small stuff in one mesh each: specks (tiny solids), halos (soft lights), and flat rings plus the snail's trail
  const MAXP = 110, bits = Array.from({ length: MAXP }, () => ({ t: 1, life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, g: 0, drag: 0, size: 0, spin: 0, c: null })), palette = {}; let bitAt = 0;
  const dyn = (n, mat, uv, order) => { const g = new THREE.BufferGeometry(); for (const k of ['position', 'color']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)); if (uv) { const u = []; for (let i = 0; i < n / 6; i++) u.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); } const m = mk(g, mat); m.frustumCulled = false; m.renderOrder = order; return m; };
  const TET = [[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, 1, 1], [-1, 1, -1], [1, -1, -1], [1, 1, 1], [1, -1, -1], [-1, -1, 1], [-1, -1, 1], [1, -1, -1], [-1, 1, -1]].flat();
  const speckMesh = dyn(MAXP * 12, speckMat, false, 0), fxTint = C('#ffffff');
  // o: { color, speed, up, size, life, g, drag, jitter }
  function emit(n, x, y, z, o) { for (let i = 0; i < n; i++) { const b = bits[bitAt = (bitAt + 1) % MAXP], a = Math.random() * TAU, s = o.speed * (0.4 + Math.random() * 0.6), j = o.jitter || 0, c = Array.isArray(o.color) ? pick(o.color) : o.color; b.t = 0; b.life = o.life * (0.7 + Math.random() * 0.6); b.x = x + (Math.random() - 0.5) * j; b.y = y + (Math.random() - 0.5) * j; b.z = z + (Math.random() - 0.5) * j; b.vx = Math.cos(a) * s; b.vz = Math.sin(a) * s; b.vy = (o.up || 0) * (0.6 + Math.random() * 0.4); b.g = o.g === undefined ? 9 : o.g; b.drag = o.drag || 0; b.size = o.size * (0.6 + Math.random() * 0.8); b.spin = Math.random() * 6; b.c = palette[c] ||= C(c); } }
  function stepSpecks(dt) {
    const P = speckMesh.geometry.attributes.position, K = speckMesh.geometry.attributes.color; let v = 0;
    for (let i = 0; i < MAXP; i++) { const b = bits[i]; if (b.t >= b.life) continue; b.t += dt; const f = Math.exp(-b.drag * dt); b.vy -= b.g * dt; b.vx *= f; b.vy *= f; b.vz *= f; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; const k = b.t / b.life, s = Math.max(0, b.size * (1 - k * k) * 0.8), c = Math.cos(b.spin + b.t * 5) * s, q = Math.sin(b.spin + b.t * 5) * s; for (let e = 0; e < 36; e += 3) { P.array[v] = b.x + TET[e] * c - TET[e + 2] * q; P.array[v + 1] = b.y + TET[e + 1] * s; P.array[v + 2] = b.z + TET[e] * q + TET[e + 2] * c; const l = e < 9 ? 1 : e < 18 ? 0.8 : e < 27 ? 0.9 : 0.7; K.array[v] = b.c.r * l * fxTint.r; K.array[v + 1] = b.c.g * l * fxTint.g; K.array[v + 2] = b.c.b * l * fxTint.b; v += 3; } }
    speckMesh.visible = v > 0; speckMesh.geometry.setDrawRange(0, v / 3); if (v) P.needsUpdate = K.needsUpdate = true;
  }
  const HALOS = 130, haloMesh = dyn(HALOS * 6, haloMat, true, 3); let haloN = 0;
  function halo(x, y, z, r, c, k = 1) { if (haloN >= HALOS || k <= 0.01) return; const p = haloMesh.geometry.attributes.position.array, q = haloMesh.geometry.attributes.color.array; let v = haloN++ * 18; for (let e = 0; e < 6; e++) { const a = e === 1 || e === 2 || e === 4 ? r : -r, b = e === 2 || e === 4 || e === 5 ? r : -r; p[v] = x + rightV.x * a + upV.x * b; p[v + 1] = y + rightV.y * a + upV.y * b; p[v + 2] = z + rightV.z * a + upV.z * b; q[v] = c.r * k; q[v + 1] = c.g * k; q[v + 2] = c.b * k; v += 3; } }
  function flushHalos() { haloMesh.visible = haloN > 0; const g = haloMesh.geometry; g.setDrawRange(0, haloN * 6); if (haloN) g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true; haloN = 0; }
  const RSEG = 12, TRAIL = 34, flat = dyn(rings.length * RSEG * 6 + TRAIL * 6, trailMat, false, 1), slime = Array.from({ length: TRAIL + 1 }, () => ({ x: 0, y: -5, z: 0, dx: 0, dz: 1 }));
  let ringK = 1;
  function stepFlat(dt) {
    const p = flat.geometry.attributes.position.array, q = flat.geometry.attributes.color.array; let v = 0;
    const put = (x, y, z, r, g, b) => { p[v] = x; p[v + 1] = y; p[v + 2] = z; q[v] = r; q[v + 1] = g; q[v + 2] = b; v += 3; };
    for (const o of rings) { o.t += dt; if (o.t > 1.4) continue; const k = o.t / 1.4, r1 = (0.25 + k * 2.4) * o.r, r0 = r1 - (0.14 + 0.1 * k) * o.r, l = (1 - k) * 0.6 * ringK; for (let j = 0; j < RSEG; j++) { const a = (j / RSEG) * TAU, b = ((j + 1) / RSEG) * TAU, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b); for (const [c, s, r] of [[ca, sa, r0], [cb, sb, r1], [ca, sa, r1], [ca, sa, r0], [cb, sb, r0], [cb, sb, r1]]) put(o.x + c * r, o.y, o.z + s * r, l * 0.8, l * 0.95, l); } }
    for (let i = 0; i < TRAIL; i++) { const a = slime[i], b = slime[i + 1]; if (b.y < -4) break; const w = 0.42, h = Math.abs(a.x - b.x) + Math.abs(a.z - b.z) > 2 ? 0 : 1, ka = h * (1 - i / TRAIL) * 0.34 * ringK, kb = h * (1 - (i + 1) / TRAIL) * 0.34 * ringK, sh = 0.75 + 0.25 * Math.sin(i * 1.3 + trailT * 2); for (const [o, s, k] of [[a, -w, ka], [b, w, kb], [a, w, ka], [a, -w, ka], [b, -w, kb], [b, w, kb]]) put(o.x + o.dz * s, o.y, o.z - o.dx * s, k * sh * 0.85, k * sh, k * sh); }
    trailT += dt; flat.visible = v > 0; flat.geometry.setDrawRange(0, v / 3); flat.geometry.attributes.position.needsUpdate = flat.geometry.attributes.color.needsUpdate = true;
  }
  let trailT = 0;

  // ========================================================== the residents
  const sched = makeScheduler(), idle = makeScheduler(), lids = [], brollies = [];
  let isNight = false, lampK = 0, dewK = 0.5, wet = 0, gust = 0, beat = 0, jam = 0, disco = 0, now = 0;
  const INK = '#2a1c2e', BLUSH = '#ff9c8c';
  const SH = {
    ball: shape(ball('#ffffff', 1, 1, 1)), bit: shape(bit('#ffffff', 1, 1, 1)), stick: shape(rod('#ffffff', 1, 0.8, [0, 0, 0], [0, 1, 0], 4)), gem: shape(gem('#ffffff', 1, 1, 1)),
    eye: shape([bit('#ffffff', 1, 1, 0.7), gem(INK, 0.52, 0.62, 0.35, 0, 0, 0.55), prep(new THREE.PlaneGeometry(0.26, 0.26), C('#ffffff')).rotateZ(0.78).translate(0.17, 0.26, 0.86)]),
    leg: shape([rod('#ffffff', 0.09, 0.07, [0, 0, 0], [0.46, 0.3, 0], 3), rod('#ffffff', 0.07, 0.05, [0.46, 0.3, 0], [0.8, -0.62, 0], 3)]),
    feeler: shape([rod(INK, 0.035, 0.025, [0, 0, 0], [0.12, 0.45, 0.12], 3), gem('#ffffff', 0.09, 0.09, 0.09, 0.13, 0.5, 0.13)]),
    brolly: shape([rod('#fff0d0', 0.04, 0.04, [0, 0, 0], [0, 1.5, 0], 3), ...[0, 1, 2, 3, 4, 5, 6].map((i) => { const a = (i / 7) * TAU, b = ((i + 1) / 7) * TAU, r = 1.25; return raw([0, 1.75, 0, Math.cos(b) * r, 1.2, Math.sin(b) * r, Math.cos(a) * r, 1.2, Math.sin(a) * r], () => C(i % 2 ? '#ffffff' : '#ffd8e0')); })]),
    wing: shape(raw([0, 0, 0, 0.5, 0, 0.32, 1, 0, 0.2, 0, 0, 0, 1, 0, 0.2, 1.05, 0, -0.1, 0, 0, 0, 1.05, 0, -0.1, 0.5, 0, -0.22], () => C('#f4fdff')), 'wing'),
  };
  function eyes(parent, x, y, z, r, yaw = 0.25) { return [-1, 1].map((s) => { const e = hang(SH.eye, parent, s * x, y, z, { s: [r, r, r], ry: s * yaw }); lids.push(e); e.userData.r = r; e.userData.shut = 0; return e; }); }
  function blink(t) { for (let i = 0; i < lids.length; i++) { const u = lids[i].userData, q = (t + (i >> 1) * 1.73) % 3.7; u.s[1] = u.r * Math.max(0.12, Math.min(q < 0.14 ? 0.12 : 1, 1 - u.shut)); } }
  const shutEyes = (pair, k) => { for (const e of pair) e.userData.shut = k; };
  // Legs in pairs along the body: [z, scale]; sides alternate in step
  const legSet = (parent, x, y, rows, c) => rows.flatMap(([z, k], i) => [-1, 1].map((s) => { const o = hang(SH.leg, parent, s * x, y, z, { ry: s > 0 ? 0 : Math.PI, k, c }); return { o, base: (s > 0 ? 0 : Math.PI) + (s > 0 ? -1 : 1) * (z > 0 ? 0.35 : z < 0 ? -0.35 : 0), ph: (i + (s > 0 ? 1 : 0)) % 2 * Math.PI, s }; }));
  const step = (L, ph, amt = 0.35) => { for (const l of L) { const a = ph + l.ph; l.o.rotation.y = l.base - l.s * Math.sin(a) * amt; l.o.rotation.z = Math.max(0, Math.cos(a)) * 0.45 * Math.min(1, amt * 3); } };
  function brolly(parent, x, y, z, c, k = 1) { const o = node(parent, x, y, z); o.scale.setScalar(TINY); hang(SH.brolly, o, 0, 0, 0, { c }); brollies.push({ o, k, seed: rand() * 9 }); return o; }
  const at = (o, x = 0, y = 0, z = 0, v = wp) => o.localToWorld(v.set(x, y, z));
  const ground = (o, dy = 0) => { o.position.y = heightAt(o.position.x, o.position.z) + dy; };

  // ---- the ants, and what they have made off with
  const antGeo = (c) => [ball(c, 0.36, 0.33, 0.48, 0, 0.62, -0.72), bit(c, 0.2, 0.2, 0.3, 0, 0.56, -0.1), ball(c, 0.33, 0.31, 0.3, 0, 0.82, 0.42), ...both((s) => [bit('#ffffff', 0.13, 0.15, 0.09, s * 0.15, 0.92, 0.64), gem(INK, 0.065, 0.085, 0.05, s * 0.15, 0.92, 0.72), rod(INK, 0.025, 0.02, [s * 0.12, 1.08, 0.42], [s * 0.3, 1.5, 0.62], 3), gem('#ffd84a', 0.06, 0.06, 0.06, s * 0.31, 1.53, 0.63)]), gem(INK, 0.09, 0.025, 0.03, 0, 0.7, 0.71)];
  const ANT = shape(antGeo('#c4543c')), ANTLEGS = [0, 1].map((k) => shape([-1, 1].flatMap((s) => [-0.3, 0, 0.3].filter((z, i) => (i + (s > 0 ? 1 : 0)) % 2 === k).flatMap((z) => [rod('#8a3428', 0.05, 0.04, [s * 0.1, 0.5, z * 0.6], [s * 0.42, 0.68, z * 1.4], 3), rod('#8a3428', 0.04, 0.03, [s * 0.42, 0.68, z * 1.4], [s * 0.62, 0, z * 1.9], 3)]))));
  const CAP = shape([turned([[0, 0.3, '#ffffff'], [0.2, 0.24, '#f0f0f8'], [0.27, 0, '#ffffff']], 6), slab('#e8e8f0', 0.3, 0.03, 0.24, 0, 0.02, 0.32)]);
  const LOADS = [
    [slab('#fff2d8', 0.8, 0.5, 1.0, 0, 0.3, 0), slab('#ff9ab0', 0.82, 0.14, 1.02, 0, 0.3, 0), slab('#ffffff', 0.84, 0.12, 1.04, 0, 0.6, 0), ball('#ff3a5a', 0.22, 0.22, 0.22, 0, 0.84, 0.2)],                                   // cake
    [turned([[0, 0.72, '#3ab08c'], [0.24, 0.72, '#4ac49c'], [0.24, 0.56, '#3ab08c'], [0.14, 0.5, '#4ac49c'], [0.14, 0, '#4ac49c']], 10), ...[0, 1, 2, 3].map((i) => bit('#1c5a48', 0.09, 0.04, 0.09, Math.cos(i * 1.57 + 0.78) * 0.2, 0.17, Math.sin(i * 1.57 + 0.78) * 0.2))], // a button
    [...[[0, 0, 0], [0.34, 0.02, 0.1], [-0.32, 0.04, 0.12], [0.02, 0.05, 0.42], [0.05, 0.36, 0.16], [0, 0.02, -0.36]].map(([x, y, z]) => ball('#8a5ad0', 0.24, 0.24, 0.24, x, y + 0.26, z)), rod('#6aa83e', 0.04, 0.03, [0.05, 0.6, 0.16], [0.2, 1.0, 0.1], 3)], // grapes
    [rod('#e0e6f0', 0.05, 0.05, [0, 0.12, 1.5], [0, 0.12, -0.9], 4), bit('#e0e6f0', 0.34, 0.1, 0.5, 0, 0.12, -1.2)],                                                                                                       // a teaspoon
    [slab('#5ab0e0', 0.5, 0.26, 0.9, 0, 0.16, -0.1), slab('#fff6e4', 0.52, 0.28, 0.16, 0, 0.16, -0.4), slab('#fff6e4', 0.52, 0.28, 0.16, 0, 0.16, 0.02), slab('#5ab0e0', 0.95, 0.24, 0.42, 0.24, 0.15, 0.5), bit('#ff8a5a', 0.2, 0.13, 0.23, 0.76, 0.15, 0.5)], // a sock
    [prep(new THREE.CylinderGeometry(0.75, 0.75, 0.4, 3), C('#ffd23a')).translate(0, 0.22, 0), ...[[0.1, 0.43, 0.2], [-0.2, 0.43, -0.15], [0.25, 0.43, -0.1]].map((p) => bit('#e0a020', 0.11, 0.03, 0.11, ...p))],              // cheese
    [bit('#ff6a8a', 0.62, 0.16, 0.5, 0, 0.16, 0), ...antGeo('#c4543c').map((g) => g.rotateX(-1.2).scale(0.72, 0.72, 0.72).translate(0, 0.85, -0.12)), slab(INK, 0.36, 0.1, 0.05, 0, 1.18, 0.5)],                          // a colleague, on a cushion
    [turned([[0, 0.34, '#f4b8d8'], [0.5, 0.46, '#ffd0e8'], [0.62, 0.52, '#fff4fa'], [0.92, 0.34, '#fff4fa'], [1.1, 0, '#fff4fa']], 8), bit('#ff3a5a', 0.13, 0.13, 0.13, 0, 1.12, 0)],                                            // a fairy cake
  ].map((g) => shape(g));
  const LEN = [0]; for (let i = 1; i < antWay.length; i++) LEN.push(LEN[i - 1] + Math.hypot(antWay[i][0] - antWay[i - 1][0], antWay[i][1] - antWay[i - 1][1]));
  const WAY = LEN[LEN.length - 1], onWay = { x: 0, z: 0, ry: 0 };
  function along(s) { s = Math.min(Math.max(s, 0), WAY - 0.001); let i = 1; while (LEN[i] < s) i++; const a = antWay[i - 1], b = antWay[i], k = (s - LEN[i - 1]) / (LEN[i] - LEN[i - 1]), n = antWay[Math.min(i + 1, antWay.length - 1)]; onWay.x = lerp(a[0], b[0], k); onWay.z = lerp(a[1], b[1], k); onWay.ry = Math.atan2(b[0] - a[0], b[1] - a[1]); if (i < antWay.length - 1) onWay.ry += turn(onWay.ry, Math.atan2(n[0] - b[0], n[1] - b[1])) * k; return onWay; }
  const NA = 14, ants = Array.from({ length: NA }, (_, i) => { const root = node(rig, 0, 0, 0, 0, 0.95), body = node(root); hang(ANT, body); const legs = [0, 1].map((k) => hang(ANTLEGS[k], root)); hang(CAP, body, 0, 1.08, 0.36, { c: ['#ffd84a', '#5ab0e0', '#ff8ab0', '#8ad06a'][i % 4], k: 0.8 }); const load = node(body, 0, 0.94, -0.35, i * 0.7); hang(LOADS[i % LOADS.length], load); return { i, root, body, legs, load, s: (i / NA) * 2 * WAY, hop: 0, full: 1, ry: 0 }; });
  function poseAnts(dt, t) {
    for (const a of ants) {
      a.s = (a.s + dt * (1.05 + jam * 0.3 + wet * 0.7)) % (2 * WAY); const home = a.s < WAY, w = along(home ? a.s : 2 * WAY - a.s), side = home ? 0.35 : -0.75;
      const ry = home ? w.ry : w.ry + Math.PI, nx = Math.cos(w.ry), nz = -Math.sin(w.ry); a.ry += turn(a.ry, ry) * Math.min(1, dt * 6); a.root.position.set(w.x + nx * side, 0, w.z + nz * side); ground(a.root, a.hop);
      a.root.rotation.y = a.ry; const k = smoothstep(0, 0.7, Math.abs(a.s - WAY)) * smoothstep(0, 0.5, Math.min(a.s, 2 * WAY - a.s)); a.root.scale.setScalar(Math.max(TINY, 0.95 * k));
      const ph = a.s * 6; a.legs[0].rotation.y = Math.sin(ph) * 0.22; a.legs[1].rotation.y = -Math.sin(ph) * 0.22; a.legs[0].position.y = Math.max(0, Math.cos(ph)) * 0.09; a.legs[1].position.y = Math.max(0, -Math.cos(ph)) * 0.09; a.body.position.y = Math.abs(Math.cos(ph)) * 0.05; a.body.rotation.z = Math.sin(ph) * 0.05;
      show(a.load, home); if (home) { a.load.position.y = 0.94 + a.toss; a.load.rotation.set(Math.sin(ph) * 0.05 + a.toss * 1.9, a.i * 0.7, Math.cos(ph * 0.5) * 0.09); }
    }
  }
  for (const a of ants) a.toss = 0;
  // ---- downstairs at the ants'
  const roomAt = (k, dx, z = -0.75) => [NEST.x + ROOMS[k][0] + dx, ROOMS[k][1] - ROOMS[k][3] + 0.04, NEST.z + z];
  const dweller = (k, dx, z, ry, s, cap) => { const [x, y, zz] = roomAt(k, dx, z), root = node(rig, x, y, zz, ry, s), body = node(root); hang(ANT, body); hang(ANTLEGS[0], root); hang(ANTLEGS[1], root); if (cap) hang(CAP, body, 0, 1.08, 0.36, { c: cap, k: 0.85 }); return { root, body, y, ry, seed: rand() * 9 }; };
  const downstairs = [dweller(0, -0.7, -0.5, 0.7, 0.78, '#ffffff'), dweller(1, -0.75, -0.6, 0.35, 0.78, '#ff8ab0'), dweller(1, 0.75, -0.7, -0.4, 0.74, '#5ab0e0'), dweller(2, 0.75, -0.5, -0.8, 0.8, '#ffffff'), dweller(4, 0.1, -0.5, 0.3, 0.66, '#ffd84a')];
  { // pantry, nursery eggs in walnut cradles, and Her Majesty in a thimble bath
    const [x0, y0, z0] = roomAt(0, 0.5, -0.8), pile = node(rig, x0, y0, z0, 0, 0.62); hang(LOADS[2], pile, 0.4, 0, 0.3); hang(LOADS[5], pile, -0.5, 0, 0.1, { ry: 0.5 }); hang(LOADS[7], pile, 0.2, 0.42, -0.4); hang(LOADS[1], pile, -0.4, 0.42, -0.2);
  }
  const cradles = [-0.75, 0.0].map((dx, i) => { const [x, y, z] = roomAt(2, dx, -0.85), o = node(rig, x, y + 0.3, z); hang(CRADLE(), o, 0, 0, 0, { c: i ? '#ffffff' : '#fff0dc' }); return o; });
  function CRADLE() { return (CRADLE.s ||= shape([turned([[-0.3, 0.12, '#a8703c'], [-0.16, 0.36, '#c08a50'], [0.08, 0.42, '#a8703c']], 8), ball('#fff8ec', 0.24, 0.3, 0.24, 0, 0.14, 0), gem(INK, 0.03, 0.04, 0.03, -0.08, 0.2, 0.22), gem(INK, 0.03, 0.04, 0.03, 0.08, 0.2, 0.22), slab('#8ac8f0', 0.5, 0.12, 0.5, 0, 0.06, 0)])); }
  const queen = (() => { const [x, y, z] = roomAt(3, 0, -0.8), root = node(rig, x, y, z), body = node(root, 0, 0.42, 0, 0, 0.92); hang(shape([turned([[0, 0.62, '#c8d0e0'], [0.55, 0.78, '#e4eaf6'], [0.72, 0.84, '#ffffff'], [0.72, 0.7, '#a8b0c4'], [0.55, 0.62, '#d8f4ff'], [0.55, 0, '#d8f4ff']], 10), ...[0, 1, 2, 3, 4, 5].map((i) => bit('#ffffff', 0.17, 0.14, 0.17, Math.cos(i * 1.05) * 0.52, 0.66, Math.sin(i * 1.05) * 0.5))]), root); hang(ANT, body, 0, -0.32, -0.25); hang(shape([turned([[0, 0.22, '#ffd23a'], [0.12, 0.24, '#ffd23a']], 6), ...[0, 1, 2, 3, 4].map((i) => gem(i % 2 ? '#ff5a7a' : '#ffe88a', 0.06, 0.14, 0.06, Math.cos(i * 1.257) * 0.21, 0.2, Math.sin(i * 1.257) * 0.21))]), body, 0, 0.78, 0.14); return { root, body, y }; })();
  function poseNest(dt, t) {
    for (const [i, a] of downstairs.entries()) { const b = t * (disco > 0 ? 7.5 : 2.2) + a.seed; a.body.position.y = Math.abs(Math.sin(b)) * (disco > 0 ? 0.3 : 0.05); a.body.rotation.z = Math.sin(b) * (disco > 0 ? 0.28 : 0.05); a.root.rotation.y = a.ry + (disco > 0 ? Math.sin(b * 0.5) * 1.3 : i === 3 ? 0 : Math.sin(t * 0.6 + a.seed) * 0.35); }
    cradles.forEach((o, i) => { o.rotation.z = Math.sin(t * (disco > 0 ? 7 : 1.9) + i * 0.8) * 0.28; }); queen.body.rotation.y = Math.sin(t * 0.8) * 0.4; queen.body.position.y = 0.42 + disco * Math.abs(Math.sin(t * 7.5)) * 0.25;
    if (Math.random() < dt * (0.7 + disco * 9)) { at(queen.root, (Math.random() - 0.5) * 0.8, 0.9, 0.2); emit(1, wp.x, wp.y, wp.z, { color: ['#ffffff', '#c8f0ff', '#ffd8f0'], speed: 0.12, up: 0.5, size: 0.09, life: 1.4, g: -0.1, drag: 0.5 }); }
  }

  // ---- Wellington Wiggins: eats, turns in, turns out in wings, and enjoys it so much that he goes back to bed and does it again
  const BOOTS = ['#ffd23a', '#e8483c', '#3a8ce0', '#ff8ab0', '#4ab86a', '#ff8a2a', '#8a5ad0', '#3ac0b8', '#f4f4fa'];
  const BOOT = shape([rod('#ffffff', 0.15, 0.17, [0, 0.08, -0.02], [0, 0.44, -0.02], 5), bit('#ffffff', 0.16, 0.11, 0.26, 0, 0.09, 0.08), rod('#5a4a5a', 0.18, 0.18, [0, 0.38, -0.02], [0, 0.45, -0.02], 5)]);
  const SEG = shape([ball('#ffffff', 0.5, 0.5, 0.4), bit('#fff6dc', 0.46, 0.46, 0.2, 0, 0.09, -0.24)]);
  const NS = 9, GAP = 0.58, bodySeg = Array.from({ length: NS }, (_, i) => hang(SEG, rig, 0, 0, 0, { c: i % 2 ? '#ff9a5a' : '#ffb87a', k: 1 - i * 0.03 }));
  const face = node(rig); hang(shape([ball('#ffc890', 0.58, 0.56, 0.5), gem('#ff8a6a', 0.13, 0.1, 0.1, 0, 0.02, 0.5), bit(BLUSH, 0.12, 0.08, 0.06, -0.34, -0.1, 0.38), bit(BLUSH, 0.12, 0.08, 0.06, 0.34, -0.1, 0.38), ...[-0.3, 0, 0.3].map((a) => rod('#3ab0a8', 0.09, 0.02, [a * 0.5, 0.45, -0.05], [a * 1.3, 0.95 - Math.abs(a) * 0.4, -0.1], 4))]), face); const wellEyes = eyes(face, 0.23, 0.18, 0.4, 0.18), chin = hang(shape([gem('#8a3a34', 0.16, 0.07, 0.08)]), face, 0, -0.2, 0.44, { s: [1, 1, 1] });
  const boots = Array.from({ length: NS * 2 }, (_, i) => hang(BOOT, rig, 0, 0, 0, { c: BOOTS[i >> 1] }));
  const bag = node(rig, HOOK.x - 0.55, HOOK.y - 0.35, HOOK.z); hang(shape([turned([[0, 0.12, '#fff0d0'], [-0.2, 0.36, '#8a5ad0'], [-0.55, 0.62, '#ffd23a'], [-0.9, 0.74, '#8a5ad0'], [-1.25, 0.76, '#ffd23a'], [-1.6, 0.7, '#8a5ad0'], [-1.95, 0.52, '#ffd23a'], [-2.2, 0.26, '#8a5ad0'], [-2.3, 0, '#8a5ad0']], 9), slab('#e0e6f0', 0.07, 1.5, 0.05, 0, -1.1, 0.76), bit('#fff6dc', 0.2, 0.2, 0.2, 0, -2.42, 0), rod('#fff0d0', 0.05, 0.05, [0, 0, 0], [0.1, 0.55, 0], 3)]), bag);
  const fly = node(rig); hang(shape([loft([[-0.95, 0, 0.05, 0.06], [-0.4, 0, 0.17, 0.18], [0.2, 0, 0.2, 0.22], [0.5, 0.06, 0.12, 0.14]], 6, '#ff9a5a'), ball('#ffc890', 0.32, 0.31, 0.3, 0, 0.18, 0.68), ...both((s) => [rod(INK, 0.03, 0.02, [s * 0.1, 0.42, 0.72], [s * 0.36, 0.95, 0.95], 3), bit('#3ab0a8', 0.08, 0.08, 0.08, s * 0.36, 0.97, 0.95), ...[0.3, 0, -0.3].flatMap((z, i) => [rod('#ffb87a', 0.04, 0.04, [s * 0.1, -0.12, z], [s * 0.2, -0.45, z], 3), bit(BOOTS[i], 0.09, 0.1, 0.14, s * 0.2, -0.5, z + 0.04)])])]), fly); eyes(fly, 0.13, 0.26, 0.92, 0.1);
  const flyWings = [-1, 1].map((s) => { const p = [], cols = [], poly = (pts, c) => { for (let i = 1; i < pts.length - 1; i++) { p.push(s * pts[0][0], pts[0][2] || 0, pts[0][1], s * pts[i][0], pts[i][2] || 0, pts[i][1], s * pts[i + 1][0], pts[i + 1][2] || 0, pts[i + 1][1]); cols.push(C(c)); } }; poly([[0.05, 0.1], [1.0, 1.5], [2.1, 1.75], [2.35, 1.0], [1.7, 0.1], [0.4, -0.1]], '#ff6aa0'); poly([[0.05, -0.05], [1.6, 0.0], [1.95, -0.7], [1.3, -1.45], [0.6, -1.1]], '#ffb02e'); for (const [x, z, r, c] of [[1.75, 1.2, 0.34, '#fff0a0'], [1.15, 0.7, 0.26, '#7ae0e8'], [1.35, -0.7, 0.34, '#8a5ad0']]) poly(Array.from({ length: 6 }, (_, i) => [x + Math.cos(i * 1.05) * r, z + Math.sin(i * 1.05) * r, 0.03]), c); return hang(shape(raw(p, (c, i) => cols[i]), 'leaf'), fly, s * 0.1, 0.12, 0); });
  const W = { mode: 'eat', t: 0, c: 0, dir: 1, bite: 0, eaten: 0, chomp: 0, rush: 0, row: Array.from({ length: NS * 2 }, () => 0), loop: 0, from: V(), size: 1 };
  const EATEND = CHEW, segS = (i) => W.c + W.dir * (i - 4) * GAP;
  const setW = (m) => { W.mode = m; W.t = 0; };
  const flyPath = (t, v) => v.set(1 + Math.sin(t * 0.42 + 1.3) * 11.5, 7.4 + Math.sin(t * 0.9) * 1.7, 5.5 + Math.cos(t * 0.55) * 5);
  function poseWellington(dt, t) {
    W.t += dt * (1 + W.rush * 3); W.rush *= Math.exp(-dt * 0.4); const m = W.mode, q = W.t; let up = 0, curl = 1;
    // c is the middle of him, measured along the leaf and then up the stalk; dir 1 has his head at the tip
    const tip = W.eaten; if (m === 'eat') { W.eaten = Math.min(EATEND, (q / 34) * EATEND); W.c = tip + 0.35 + 4 * GAP; W.dir = 1; W.chomp = Math.sin(t * 9); if (Math.floor(tip / 0.744) !== Math.floor(W.eaten / 0.744)) { audio.play('bg_munch', HOOK, isNight ? 0.25 : 0.4); wayCurve.getPointAt(clamp01(tip / WAYLEN), wq); emit(5, wq.x, wq.y + 0.1, wq.z, { color: ['#6cb84c', '#a8dc58'], speed: 0.8, up: 1.4, size: 0.12, life: 0.9, g: 5 }); } if (q > 34) { setW('turn'); audio.play('bg_burp', HOOK, 0.5); } }
    else if (m === 'turn') { W.dir = lerp(1, -1, smoothstep(0, 2, q)); up = arc(q / 2) * 0.6; W.c = lerp(W.eaten + 0.35 + 4 * GAP, 7.6, smoothstep(0, 2, q)); if (q > 2) setW('climb'); }
    else if (m === 'climb') { W.c = lerp(7.6, WAYLEN - 4 * GAP - 0.2, smoothstep(0, 6.5, q)); if (q > 6.5) setW('spin'); }
    else if (m === 'spin') { curl = 1 - smoothstep(0.5, 4.6, q); if (q > 5.4) setW('sleep'); }
    else if (m === 'sleep') { curl = 0; if (q > 12) { setW('pop'); audio.play('bg_ta', HOOK, 0.7); emit(26, bag.position.x, bag.position.y - 1.2, bag.position.z, { color: ['#ff6aa0', '#ffb02e', '#7ae0e8', '#fff0a0', '#8a5ad0'], speed: 2.4, up: 3, size: 0.15, life: 1.5, g: 3, drag: 0.6 }); } }
    else if (m === 'pop' || m === 'fly' || m === 'bed') { curl = 0; if (m === 'pop' && q > 1.4) { setW('fly'); W.from.copy(fly.position); } if (m === 'fly' && q > 30) { setW('bed'); W.from.copy(fly.position); } if (m === 'bed' && q > 3) { setW('wake'); audio.play('bg_yawn', HOOK, 0.4); } }
    else if (m === 'wake') { curl = smoothstep(2.6, 4.6, q); W.c = lerp(WAYLEN - 4 * GAP - 0.2, 7.2, smoothstep(5, 10, q)); W.dir = -1; W.eaten = Math.max(0, EATEND * (1 - smoothstep(3, 9, q))); if (q > 10) setW('back'); }
    else if (m === 'back') { W.dir = lerp(-1, 1, smoothstep(0, 1.8, q)); up = arc(q / 1.8) * 0.6; W.c = lerp(7.2, 0.35 + 4 * GAP, smoothstep(0, 5, q)); W.eaten = 0; if (q > 5) setW('eat'); }
    const cu = wayCurve, inBag = m === 'sleep' || m === 'pop' || m === 'fly' || m === 'bed';
    for (let i = 0; i < CHUNKS; i++) { const k = clamp01(((i + 1) * 0.744 - W.eaten) / 0.5); chunks[i].scale.set(1, 1, 1); if (k < 1) { cu.getPointAt((i + 1) * 0.744 / WAYLEN, wq); chunks[i].scale.setScalar(Math.max(TINY, k)); chunks[i].position.copy(wq).multiplyScalar(1 - Math.max(TINY, k)); } else chunks[i].position.set(0, 0, 0); }
    // body: each bead sits on the leaf, with a hump travelling through him
    for (let i = 0; i < NS; i++) {
      const s = segS(i), u = clamp01(s / WAYLEN), o = bodySeg[i]; cu.getPointAt(u, wq); cu.getTangentAt(u, wr); const hump = Math.max(0, Math.sin(W.c * 4.4 + i * 0.95 + (m === 'eat' ? t * 1.2 : 0))) * 0.2 + up * arc(i / 8), sx = 1 - i * 0.03;
      const nx = -wr.y, ny = wr.x, lift = 0.86 + hump, sgn = 1; o.position.set(wq.x + nx * lift * sgn, wq.y + ny * lift * sgn, wq.z);
      const tuck = 1 - curl; if (tuck > 0) { const k = smoothstep(0, 1, clamp01(tuck * 1.6 - i * 0.07)); o.position.x = lerp(o.position.x, bag.position.x, k); o.position.y = lerp(o.position.y, bag.position.y - 1.1 - (i - 4) * 0.12, k); }
      o.rotation.set(0, -Math.PI / 2, 0); o.rotation.x = Math.atan2(wr.y, -wr.x) * -1; o.rotation.set(0, W.dir > 0 ? -Math.PI / 2 : Math.PI / 2, 0); o.rotation.x = Math.atan2(wr.y, wr.x) * (W.dir > 0 ? 1 : -1); o.scale.setScalar(Math.max(TINY, sx * (inBag ? TINY : lerp(0.5, 1, curl)))); if (i === 0) { face.position.copy(o.position); face.rotation.copy(o.rotation); }
      for (let k = 0; k < 2; k++) { // his boots: on his feet, or in a neat row by the bed
        const b = boots[i * 2 + k], r = i * 2 + k, want = m === 'spin' ? (q > 0.6 + r * 0.17 ? 1 : 0) : inBag ? 1 : m === 'wake' && q < 2.9 + r * 0.1 ? 1 : 0; W.row[r] = want ? Math.min(1, W.row[r] + dt * 2.6) : Math.max(0, W.row[r] - dt * 2.6); const e = W.row[r], sd = k ? 0.34 : -0.34, st = Math.max(0, Math.sin(W.c * 4.4 + i * 0.95 + k * 1.4)) * 0.16;
        b.position.set(wq.x + nx * (0.05 + st), wq.y + ny * (0.05 + st) - sd * 0.45 * (1 - clamp01((s - 5.6) / 0.8)), wq.z + sd); b.rotation.set(0, o.rotation.y, 0); b.rotation.x = o.rotation.x; if (e > 0) { const rx = 16.0 - i * 0.42, ru = clamp01((rx - 10) / 6.4) * 6.2 / WAYLEN; cu.getPointAt(Math.min(0.62, ru), wr); const j = arc(e) * 1.2; wr.y = heightAt(rx - 5.7, 7.6) + 0.02; wr.x = rx - 5.7; b.position.lerp(wr.set(wr.x, wr.y, 7.6 + (k ? 0.24 : -0.24)), smoothstep(0, 1, e)); b.position.y += j; b.rotation.y = lerp(b.rotation.y, 0, e); b.rotation.x *= 1 - e; cu.getTangentAt(u, wr); }
      }
    }
    face.scale.setScalar(Math.max(TINY, inBag ? TINY : lerp(0.5, 1, curl) * 1.05)); face.position.y += 0.22; face.rotation.y += (m === 'eat' ? 0.55 : -0.4) + Math.sin(t * 0.7) * 0.25; face.rotation.x *= 0.4; face.rotation.z = Math.sin(t * 1.1) * 0.08; chin.userData.s[1] = m === 'eat' ? 0.5 + (0.5 + 0.5 * W.chomp) * 1.4 : 0.4; shutEyes(wellEyes, m === 'wake' && q < 4 ? 0.7 : 0);
    const bagOn = m === 'spin' ? smoothstep(1.2, 5, q) : inBag ? 1 : m === 'wake' ? 1 - smoothstep(2.6, 3.6, q) : 0; bag.scale.set(Math.max(TINY, bagOn), Math.max(TINY, bagOn), Math.max(TINY, bagOn)); bag.rotation.z = Math.sin(t * 1.3) * 0.06 + (m === 'sleep' ? Math.sin(t * 21) * 0.12 * smoothstep(8, 12, q) : m === 'wake' ? Math.sin(t * 16) * 0.16 : 0);
    if ((m === 'sleep' || m === 'spin') && Math.random() < dt * 0.9 && q > 2) emit(1, bag.position.x + 0.5, bag.position.y - 0.5, bag.position.z + 0.6, { color: '#ffffff', speed: 0.2, up: 0.8, size: 0.13, life: 1.8, g: -0.2 });
    // the wings
    if (m === 'pop') { wq.set(bag.position.x, bag.position.y - 1.2, bag.position.z + 0.9); fly.position.copy(wq); fly.position.y += smoothstep(0.4, 1.4, q) * 0.9; fly.scale.setScalar(Math.max(TINY, smoothstep(0, 0.9, q))); fly.rotation.set(-0.5, -0.3, 0); }
    else if (m === 'fly') { flyPath(q, wq); flyPath(q + 0.08, wr); const k = smoothstep(0, 4, q); fly.position.lerpVectors(W.from, wq, k); W.loop = Math.max(0, W.loop - dt / 1.3); const l = (1 - W.loop) * TAU; if (W.loop > 0) { fly.position.y += (1 - Math.cos(l)) * 1.5; fly.position.x += Math.sin(l) * 1.4; } fly.rotation.set(-0.45, Math.atan2(wr.x - wq.x, wr.z - wq.z), W.loop > 0 ? l : 0); if (wet > 0.4) fly.position.y = Math.min(fly.position.y, 5); }
    else if (m === 'bed') { fly.position.lerpVectors(W.from, wq.set(bag.position.x, bag.position.y - 0.8, bag.position.z + 0.8), smoothstep(0, 2.4, q)); fly.rotation.set(-0.5, Math.atan2(bag.position.x - W.from.x, bag.position.z - W.from.z), 0); fly.scale.setScalar(Math.max(TINY, 1 - smoothstep(2.2, 3, q))); }
    else fly.scale.setScalar(TINY);
    const f = 0.35 + Math.sin(t * 9) * 0.75; flyWings[0].rotation.z = -f; flyWings[1].rotation.z = f;
  }

  // ---- Hortense Heave, a rhino beetle, and her blackberry barbell
  const HX = -4.4, HZ = 12.3, hort = node(rig, HX, 0, HZ, 0.12, 1.02), hTor = node(hort, 0, 1.35, 0); ground(hort);
  hang(shape([loft([[-0.62, 0, 0.5, 0.75], [-0.35, 0, 0.92, 1.02], [0.05, 0, 0.95, 1.05]], 9, '#5a3ab0'), loft([[0.0, 0, 0.88, 0.98], [0.42, -0.05, 0.72, 0.84], [0.62, -0.08, 0.36, 0.5]], 9, (i, u) => (u > 0.62 ? '#8a5ad8' : '#ff5a8a')), ...[-0.38, 0, 0.38].map((x) => bit('#fff0a0', 0.1, 0.1, 0.05, x, -0.1 + Math.abs(x) * 0.4, 0.64)), slab('#ffd23a', 1.5, 0.2, 0.9, 0, -0.52, 0.12), bit('#ffe88a', 0.2, 0.17, 0.1, 0, -0.52, 0.62)]), hTor);
  const hHead = node(hTor, 0, 1.05, 0.14); hang(shape([ball('#7a4ad0', 0.52, 0.44, 0.46, 0, 0.16, 0), ...stem([[0, 0.36, 0.32], [0, 0.85, 0.72], [0, 1.4, 0.7], [0, 1.75, 0.36]], 0.2, 0.05, '#4a2c98', 5), gem('#ffe0ec', 0.2, 0.05, 0.06, 0, -0.07, 0.45), bit(BLUSH, 0.11, 0.07, 0.05, -0.34, 0.02, 0.36), bit(BLUSH, 0.11, 0.07, 0.05, 0.34, 0.02, 0.36), ...both((s) => [gem('#ff5a8a', 0.2, 0.14, 0.07, s * 0.62, 0.42, 0), rod('#4a2c98', 0.03, 0.03, [s * 0.4, 0.4, 0.1], [s * 0.56, 0.44, 0.02], 3)])]), hHead); const hEyes = eyes(hHead, 0.21, 0.24, 0.4, 0.16);
  const limb = (parent, c, r) => hang(SH.stick, parent, 0, 0, 0, { c, s: [r, 1, r] }), hArms = [0, 1].map(() => limb(hort, '#7a4ad0', 0.15)), hMid = [-1, 1].map((s) => { const a = hang(SH.stick, hTor, 0, 0, 0, { c: '#7a4ad0', s: [0.1, 1, 0.1] }); aim(a, s * 0.8, 0.0, 0.2, s * 0.62, -0.5, 0.62); return a; }), hLegs = [0, 1].map(() => limb(hort, '#7a4ad0', 0.17)), hFeet = [-1, 1].map((s) => hang(SH.bit, hort, s * 0.55, 0.12, 0.12, { c: '#ffd23a', s: [0.26, 0.17, 0.36] })), hHands = [0, 1].map(() => hang(SH.bit, hort, 0, 0, 0, { c: '#fff6e4', s: [0.2, 0.2, 0.2] }));
  const bar = node(hort); hang(shape([rod('#f0d49a', 0.09, 0.09, [-1.75, 0, 0], [1.75, 0, 0], 4), ...both((s) => [[0, 0, 0], [0.12, 0.3, 0.1], [0.1, -0.3, 0], [0, 0.05, 0.34], [0.08, 0, -0.34], [0.34, 0.08, 0.05], [-0.22, 0.12, 0.2], [-0.2, -0.14, -0.16]].map(([x, y, z], i) => bit(i % 2 ? '#5a2c70' : '#7a3a90', 0.27, 0.27, 0.27, s * (1.75 + x), y, z)))]), bar);
  brolly(hort, 0, 2.6, 0.1, '#ff8ab0', 1.5); const H = { t: 0, trick: 0, sway: 0 };
  function poseHortense(dt, t) {
    const sleepy = isNight && !sched.has('beetle') && jam < 0.5; H.t += dt * (sleepy ? 0 : 1); let lift = 0, sq = 0, spin = 0, y = 0.55, z = 0.95, x = 0; const q = (H.t % 10) / 10;
    if (H.trick > 0) { const k = 1 - H.trick; sq = bump(k * 5, 0.5, 0.8) * 0.4 + bump(clamp01((k - 0.82) / 0.18), 0.3, 0.6) * 0.3; const fl = clamp01((k - 0.14) / 0.6); lift = 1; y = lerp(0.55, 3.5, smoothstep(0, 0.14, k)) + arc(fl) * 4.4 * (k < 0.74 ? 1 : 0); spin = fl * TAU * 3; if (k > 0.72) { y = 3.75; } } else if (!sleepy) { lift = smoothstep(0.2, 0.32, q) * 0.45 + smoothstep(0.38, 0.46, q) * 0.55 - smoothstep(0.74, 0.8, q); sq = (1 - smoothstep(0.22, 0.34, q)) * smoothstep(0.08, 0.18, q) * 0.45 + bump(clamp01((q - 0.34) / 0.1), 0.5, 0.6) * 0.18; y = lerp(0.55, 3.55, lift); z = 0.95 - Math.sin(lift * Math.PI) * -0.25 - lift * 0.75; }
    if (H.trick > 0) z = 0.2; const wob = lift > 0.9 ? Math.sin(t * 13) * 0.045 : 0; bar.position.set(x, y, z); bar.rotation.set(0, 0, wob + (H.trick > 0 ? spin : 0));
    if (!sleepy && !H.trick && q > 0.8 && H.last <= 0.8) { emit(8, hort.position.x, hort.position.y + 0.1, hort.position.z + 1, { color: ['#d8b078', '#b8d870'], speed: 1.6, up: 1.2, size: 0.13, life: 0.8, g: 3, jitter: 1.5 }); audio.play('bg_thump', hort.position, 0.35); } H.last = q;
    const lie = sleepy ? 1 : 0; H.sway = lerp(H.sway, lie, Math.min(1, dt * 2)); hTor.position.set(0, 1.35 - sq - H.sway * 0.45 + Math.sin(t * 2) * 0.02, -sq * 0.3 - H.sway * 0.5); hTor.rotation.set(sq * 0.5 - H.sway * 0.45 + jam * 0.05 * Math.sin(beat * Math.PI), 0, wob * 0.6 + jam * Math.sin(beat * Math.PI) * 0.12); hHead.rotation.set(H.sway * 0.5 - lift * 0.25, Math.sin(t * 0.6) * 0.25 * (1 - lift), 0); shutEyes(hEyes, H.sway > 0.6 ? 0.88 : lift > 0.3 && lift < 0.98 ? 0.55 : 0);
    const free = H.trick > 0 && 1 - H.trick > 0.18; for (const [i, s] of [[0, -1], [1, 1]]) { let hx = s * 0.95, hy = y + s * wob, hz = z; if (free) { hx = s * 1.35; hy = 2.6 + Math.sin(t * 10 + i) * 0.25; hz = 0.4; } if (H.sway > 0.05) { hx = lerp(hx, s * 0.55, H.sway); hy = lerp(hy, 0.95, H.sway); hz = lerp(hz, 0.55, H.sway); } aim(hArms[i], s * 0.72, hTor.position.y + 0.45, hTor.position.z + 0.15, hx, hy, hz); hHands[i].position.set(hx, hy, hz); aim(hLegs[i], s * 0.42, hTor.position.y - 0.7, hTor.position.z, s * 0.55, 0.12, 0.1); }
    if (H.sway > 0.8 && Math.random() < dt * 0.8) { at(hort, 0.8, 2.9, 0.4); emit(1, wp.x, wp.y, wp.z, { color: '#dce8ff', speed: 0.2, up: 0.9, size: 0.14, life: 1.8, g: -0.2 }); }
  }

  // ---- Horace Toot, a snail who is never without a party
  const horace = node(rig, 7.5, 0, 12.5, 0, 0.98), hs = { x: 7.5, dir: -1, t: 0, toot: 0, hide: 0, last: 0 };
  hang(shape([loft([[-1.5, 0.05, 0.06, 0.05], [-1.0, 0.15, 0.36, 0.16], [-0.2, 0.24, 0.48, 0.26], [0.7, 0.28, 0.44, 0.28], [1.15, 0.34, 0.3, 0.26]], 8, (i, u) => (u < -0.4 ? '#c8e07a' : '#e8c878'))]), horace); const neck = node(horace, 0, 0.35, 0.9); hang(shape([rod('#e8c878', 0.3, 0.27, [0, -0.1, 0], [0, 0.85, 0.35], 7), ball('#f0d48c', 0.36, 0.33, 0.36, 0, 0.98, 0.42), gem('#8a5a34', 0.12, 0.04, 0.05, 0, 0.86, 0.77), bit(BLUSH, 0.09, 0.06, 0.05, -0.24, 0.9, 0.66), bit(BLUSH, 0.09, 0.06, 0.05, 0.24, 0.9, 0.66), ...both((s) => rod('#e8c878', 0.06, 0.05, [s * 0.14, 1.2, 0.42], [s * 0.27, 1.75, 0.5], 4)), gem('#e8483c', 0.16, 0.1, 0.06, -0.15, 0.6, 0.62), gem('#e8483c', 0.16, 0.1, 0.06, 0.15, 0.6, 0.62)]), neck); const horEyes = eyes(neck, 0.27, 1.82, 0.55, 0.17, 0.1);
  const shellO = node(horace, 0, 1.12, -0.32); { const p = [], cols = [], n = 26, turns = 2.3, at2 = (i, w) => { const a = (i / n) * turns * TAU, r = 0.1 + (i / n) * 0.92; return [w * (0.2 + 0.32 * (i / n)), Math.sin(a) * r, Math.cos(a) * r]; }; for (let i = 0; i < n; i++) { const c = C(i % 4 < 2 ? '#ff6a4a' : '#fff2d0'), i2 = i + 1; quad(p, at2(i, -1), at2(i, 1), at2(i2, 1), at2(i2, -1)); cols.push(c, c); for (const s of [-1, 1]) { const k = Math.max(0, i - n / turns), a = at2(i, s), b = at2(i2, s), e = i < n / turns ? [s * 0.2, 0, 0] : at2(k, s), f = i < n / turns ? [s * 0.2, 0, 0] : at2(k + 1, s); quad(p, a, b, f, e); const d = c.clone().multiplyScalar(s > 0 ? 0.94 : 0.86); cols.push(d, d); } } hang(shape(raw(p, (c, i) => cols[i])), shellO); }
  const blower = node(horace, 0, 1.9, -0.3), tubeO = hang(shape([0, 1, 2, 3, 4, 5].flatMap((i) => [rod(i % 2 ? '#fff2d0' : '#ff6a4a', 0.17, 0.17, [0, 0, i / 6], [0, 0, (i + 1) / 6], 5)])), blower, 0, 0, 0, { s: [1, 1, 1] }), tuft = hang(shape([0, 1, 2, 3, 4].map((i) => gem(['#ffd23a', '#5ab0e0', '#ff8ab0', '#8ad06a', '#ffffff'][i], 0.08, 0.08, 0.36, Math.cos(i * 1.26) * 0.18, Math.sin(i * 1.26) * 0.18, 0.1))), blower);
  function poseHorace(dt, t) {
    hs.toot = Math.max(0, hs.toot - dt / 1.5); const go = Math.max(0, Math.sin(t * 1.4)) * 0.42 * (1 - wet) * (hs.toot ? 0 : 1) * (isNight ? 0.5 : 1); hs.x += hs.dir * go * dt; if (hs.x < 0.6) hs.dir = 1; if (hs.x > 9.4) hs.dir = -1;
    const want = hs.dir < 0 ? -Math.PI / 2 : Math.PI / 2; horace.rotation.y += turn(horace.rotation.y, want + 0.0) * Math.min(1, dt * 0.9); horace.position.set(hs.x, 0, 12.7 - Math.sin((hs.x - 0.6) * 0.36) * 0.35); ground(horace, 0.02); const st = 1 + 0.07 * Math.sin(t * 1.4); horace.scale.set(0.98 / Math.sqrt(st), 0.98, 0.98 * st); hs.hide = lerp(hs.hide, wet > 0.3 ? 1 : 0, Math.min(1, dt * 4));
    neck.scale.setScalar(Math.max(TINY, 1 - hs.hide * 0.98)); neck.position.z = 0.9 - hs.hide * 0.7; neck.rotation.set(Math.sin(t * 0.9) * 0.08 - hs.toot * 0.3, Math.sin(t * 0.5) * 0.5 + (hs.dir < 0 ? 0.35 : -0.35), Math.sin(t * 1.2) * 0.05); shutEyes(horEyes, hs.toot > 0 ? 0.6 : isNight ? 0.45 : 0); const k = 1 - hs.toot, len = hs.toot ? bump(k, 0.16, 0.72) : 0; blower.scale.setScalar(len > 0.01 ? 1 : TINY); tubeO.userData.s[2] = Math.max(TINY, len * 3.4); tuft.position.z = len * 3.4; blower.rotation.x = -0.5 - Math.sin(k * 40) * 0.04; shellO.rotation.x = Math.sin(t * 1.4) * 0.05 - len * 0.3; shellO.scale.setScalar(1 + Math.sin(k * 30) * 0.06 * (hs.toot ? 1 : 0));
    if (Math.hypot(horace.position.x - slime[0].x, horace.position.z - slime[0].z) > 0.3) { const l = slime.pop(); slime.unshift(l); } const s0 = slime[0]; s0.x = horace.position.x - Math.sin(horace.rotation.y) * 0.8; s0.z = horace.position.z - Math.cos(horace.rotation.y) * 0.8; s0.y = heightAt(s0.x, s0.z) + 0.09; s0.dx = Math.sin(horace.rotation.y); s0.dz = Math.cos(horace.rotation.y);
  }

  // ---- racers on the track: Beryl Buttons the ladybird, Rollo Trundle, and Sox, a grub in one
  const trackAt = (a, off, o) => { const c = Math.cos(a), s = Math.sin(a); o.position.set(PUD.x + c * (TRACK.rx + off), 0, PUD.z + s * (TRACK.rz + off * 0.9)); ground(o); return Math.atan2(-s * TRACK.rx, c * TRACK.rz); };
  const dora = node(rig, 0, 0, 0, 0, 1.0), dBody = node(dora, 0, 0.42, 0); hang(shape([loft([[-0.95, 0.02, 0.2, 0.1], [-0.5, 0, 0.7, 0.2], [0.3, 0, 0.7, 0.22], [0.85, 0.05, 0.4, 0.2]], 8, '#3a2838'), ball('#3a2838', 0.46, 0.42, 0.4, 0, 0.28, 0.92), bit('#fff0dc', 0.16, 0.12, 0.08, -0.26, 0.12, 1.2), bit('#fff0dc', 0.16, 0.12, 0.08, 0.26, 0.12, 1.2), gem('#ff8a8a', 0.12, 0.04, 0.05, 0, 0.1, 1.29)]), dBody); const dEyes = eyes(dBody, 0.19, 0.4, 1.2, 0.17); for (const s of [-1, 1]) hang(SH.feeler, dBody, s * 0.16, 0.6, 1.0, { c: '#ffd23a', s: [s, 1, 1] });
  const halfDome = (c, rx, ry, rz, sd) => { const p = [], f = (i, j) => { const a = (i / 6) * Math.PI, e = (j / 3) * (Math.PI / 2); return [sd * Math.sin(a) * Math.cos(e) * rx, Math.sin(e) * ry, Math.cos(a) * Math.cos(e) * rz]; }; for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) quad(p, f(i, j), f(i + 1, j), f(i + 1, j + 1), f(i, j + 1)); return raw(p, () => jit(c, 0.05)); };
  const dShell = [-1, 1].map((s) => { const o = node(dBody, 0, 0.35, 0.62); hang(shape(halfDome(s > 0 ? '#f0402e' : '#e8382a', 1.0, 0.95, 1.12, s)), o, 0, -0.33, -0.72); return o; }), dWings = [-1, 1].map((s) => hang(SH.wing, dBody, s * 0.1, 0.5, 0.3, { s: [s * 1.9, 1, 1.9] }));
  const BUTTON = shape([rod('#ffffff', 0.2, 0.2, [0, 0, -0.05], [0, 0, 0.05], 8, false), ...[0, 1, 2, 3].map((i) => gem('#4a3a4a', 0.035, 0.035, 0.03, Math.cos(i * 1.57 + 0.78) * 0.08, Math.sin(i * 1.57 + 0.78) * 0.08, 0.06))]), dButtons = [-1, 1].flatMap((s) => [[0.55, 0.3], [0.95, -0.35], [0.5, -0.75]].map(([a, z], i) => { const o = node(dShell[s < 0 ? 0 : 1], 0, -0.33, -0.72), n = V(s * Math.sin(a) * 1.0, Math.cos(a) * 0.95, z * 1.0).normalize(), k = 1 / Math.sqrt((n.x / 1.0) ** 2 + (n.y / 0.95) ** 2 + (n.z / 1.12) ** 2); const b = hang(BUTTON, o, n.x * k, n.y * k, n.z * k, { c: ['#5ab0e0', '#ffd84a', '#8ad06a', '#fff6e4', '#ff9ad0', '#b48aff'][i + (s > 0 ? 3 : 0)], k: 1.15 }); b.quaternion.setFromUnitVectors(V(0, 0, 1), n); return { o: b, n, r: k, at: b.position.clone(), i: i + (s > 0 ? 3 : 0) }; }));
  const dLegs = legSet(dBody, 0.45, 0.0, [[0.5, 0.72], [0, 0.72], [-0.5, 0.72]], '#3a2838'), D = { a: 2.4, sp: 0, pop: 0, up: 0, lean: 0 };
  brolly(dora, 0, 1.2, 0.2, '#ffe06a', 1.05);
  const TRUN = shape([...[0, 1, 2, 3, 4, 5].map((i) => { const z = 0.6 - i * 0.24, r = 0.5 - Math.abs(i - 2.4) * 0.07; return rod(i % 2 ? '#8a94b4' : '#a4aecc', r, r * 0.9, [0, 0.16, z + 0.16], [0, 0.18, z - 0.14], 7); }), ball('#c0c8e0', 0.34, 0.3, 0.3, 0, 0.22, 0.86), gem(INK, 0.09, 0.03, 0.03, 0, 0.12, 1.15), ...both((s) => [rod('#6a7494', 0.03, 0.02, [s * 0.12, 0.45, 0.95], [s * 0.34, 0.72, 1.2], 3), ...[0.45, 0, -0.45].map((z) => rod('#6a7494', 0.05, 0.03, [s * 0.35, 0.05, z], [s * 0.6, -0.26, z], 3))])]), TBALL = shape([0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const a = (i / 8) * TAU, b = ((i + 1) / 8) * TAU, p = [], f = (q, w) => { const r = 0.62 * Math.cos(w * 0.95), x = 0.56 * Math.sin(w * 1.25); return [x, Math.sin(q) * r, Math.cos(q) * r]; }; for (const [u, v] of [[-1.1, -0.4], [-0.4, 0.4], [0.4, 1.1]]) quad(p, f(a, u), f(b, u), f(b, v), f(a, v)); return raw(p, () => C(i % 2 ? '#8a94b4' : '#a4aecc')); }));
  function trundle(x, z, k, hat) { const root = node(rig, x, 0, z, 0, k), open = node(root, 0, 0.32, 0), roll = node(root, 0, 0.62, 0); hang(TRUN, open); const e = eyes(open, 0.15, 0.34, 1.08, 0.12); if (hat) hang(CAP, open, 0, 0.48, 0.84, { c: hat, k: 0.95 }); hang(TBALL, roll); show(roll, false); ground(root); return { root, open, roll, e, spin: 0, ball: 0 }; }
  const curl = (w, on) => { if ((w.ball > 0.5) !== on) { w.ball = on ? 1 : 0; show(w.open, !on); show(w.roll, on); } };
  const rollo = trundle(12.6, 7.0, 1.05, '#ff8a2a'), sox = node(rig, 9.9, 0, 3.7, 0, 1.0); hang(shape([turned([[0, 0.3, '#ff8a5a'], [0.14, 0.46, '#ff8a5a'], [0.4, 0.5, '#5ab0e0'], [0.62, 0.5, '#fff6e4'], [0.84, 0.48, '#5ab0e0'], [1.06, 0.46, '#fff6e4'], [1.28, 0.5, '#5ab0e0'], [1.3, 0.38, '#3a80b0']], 8), bit('#ff8a5a', 0.34, 0.2, 0.42, 0, 0.18, 0.28), ball('#ffe0c0', 0.42, 0.44, 0.42, 0, 1.6, 0), gem('#a85a4a', 0.1, 0.06, 0.05, 0, 1.46, 0.4), ...both((s) => [bit(BLUSH, 0.1, 0.07, 0.05, s * 0.28, 1.5, 0.33), bit('#ffe0c0', 0.13, 0.13, 0.13, s * 0.4, 1.24, 0.3)]), rod('#ffe0c0', 0.05, 0.02, [0, 2.0, 0], [0.12, 2.3, 0.05], 3)]), sox); eyes(sox, 0.16, 1.68, 0.36, 0.13); ground(sox);
  const race = { on: false, t: 0, a: [0, 0, 0], jam: 0, won: 0 };
  function poseRacers(dt, t) {
    if (!race.on) {
      D.sp = lerp(D.sp, D.pop > 0 ? 0.0 : wet > 0.3 ? 0 : (Math.sin(t * 0.37) > -0.55 ? 0.13 : 0), Math.min(1, dt * 3)); D.a += D.sp * dt; dora.rotation.y += turn(dora.rotation.y, trackAt(D.a, 0.15, dora)) * Math.min(1, dt * 5); step(dLegs, D.a * 34, 0.4 * Math.min(1, D.sp * 9)); dBody.rotation.set(0, 0, 0);
      const j = Math.abs(Math.sin(t * 4.2)); { const p = rollo.root.position; p.x += (12.6 - p.x) * Math.min(1, dt * 2.5); p.z += (7.0 - p.z) * Math.min(1, dt * 2.5); }; ground(rollo.root); curl(rollo, false); rollo.open.position.y = 0.32 + (Math.sin(t * 0.8) > 0 ? j * 0.3 : 0); rollo.root.rotation.y = -0.4 + Math.sin(t * 0.7) * 0.3; sox.position.x += (9.9 - sox.position.x) * Math.min(1, dt * 2.5); sox.position.z += (3.7 - sox.position.z) * Math.min(1, dt * 2.5); ground(sox, Math.sin(t * 0.8) < 0 ? Math.abs(Math.sin(t * 3.6)) * 0.35 : 0); sox.rotation.set(0, 0.1 + Math.sin(t * 0.9) * 0.3, 0); sox.scale.set(1, 1 - 0.08 * Math.cos(t * 7.2), 1);
    }
    D.pop = Math.max(0, D.pop - dt / 2.6); const k = 1 - D.pop, op = D.pop > 0 ? bump(k, 0.08, 0.85) : D.up; dShell.forEach((o, i) => { const s = i ? 1 : -1; o.rotation.set(-op * 0.5, 0, 0); o.rotation.z = -s * op * 0.0; o.rotation.y = s * op * 0.8; }); dWings.forEach((o, i) => { o.visible = true; const s = i ? 1 : -1; o.scale.setScalar(op > 0.1 ? 1 : TINY); o.rotation.z = s * (0.3 + Math.sin(t * 60) * 0.5); });
    for (const b of dButtons) { const q = clamp01(k * 1.25 - b.i * 0.04), h = D.pop > 0 && q < 1 ? Math.abs(Math.sin(q * Math.PI * 2)) * 2.4 * (1 - q * 0.55) : 0; b.o.position.copy(b.at).addScaledVector(b.n, h); if (h > 0) b.o.rotateZ(dt * 14); } if (D.pop > 0) { dora.position.y += arc(k) * 0.9; dora.rotation.y += dt * 9; }
  }

  // ---- the rest of the Trundles, bowling about Little Crock
  const folk = [['#ffd84a', 0], ['#ff8ab0', 1], ['#8ad06a', 2]].map(([c, i]) => ({ ...trundle(TOWN.x, TOWN.z, [0.95, 0.85, 0.62][i], c), i, k: rand() * 9, from: pots[i], to: pots[(i + 1) % 3], t: i * 1.6, wait: i }));
  const porch = (p, d = 1.8) => { wq.set(p.x + Math.sin(p.ry) * (p.r + d), 0, p.z + Math.cos(p.ry) * (p.r + d)); return wq; };
  function poseTown(dt, t) {
    for (const p of pots) { p.open = Math.max(0, p.open - dt * 0.8); if (p.door) p.door.rotation.y = -smoothstep(0, 0.5, Math.min(1, p.open)) * 1.9; }
    for (const w of folk) { w.t += dt * (1 + wet * 0.6); const T = 9, q = w.t; const go = smoothstep(3.4, 5.6, q); porch(w.from, 1.4); const ax = wq.x, az = wq.z; porch(w.to, 1.4); const x = lerp(ax, wq.x, go), z = lerp(az, wq.z, go) + arc(go) * 1.6; const inn = smoothstep(7.6, 8.4, q), out = smoothstep(0.4, 1.4, q); if (q > 0.3 && q - dt <= 0.3) w.from.open = 1.4; if (q > 7.2 && q - dt * 2 <= 7.2) w.to.open = 1.4; const px = out < 1 ? lerp(w.from.x, x, 0.55 + 0.45 * out) : inn > 0 ? lerp(x, w.to.x, inn * 0.45) : x, pz = out < 1 ? lerp(w.from.z, z, 0.55 + 0.45 * out) : inn > 0 ? lerp(z, w.to.z, inn * 0.45) : z; const old = w.root.position.x, oz = w.root.position.z; w.root.position.set(px, 0, pz); ground(w.root, w.hop || 0); const mv = Math.hypot(px - old, pz - oz), rolling = q > 3.2 && q < 5.8; curl(w, rolling || (w.hop || 0) > 0.05); w.spin += mv / 0.6; w.roll.rotation.x = w.spin; if (mv > 0.004) w.root.rotation.y = Math.atan2(px - old, pz - oz); else if (!rolling) w.root.rotation.y += turn(w.root.rotation.y, w.from.ry + Math.sin(t + w.i) * 0.6) * Math.min(1, dt * 3); w.open.position.y = 0.32 + Math.abs(Math.sin(t * 5 + w.i)) * (0.05 + jam * 0.25); const base = [0.95, 0.85, 0.62][w.i]; w.root.scale.setScalar(Math.max(TINY, base * (out < 0.02 || inn > 0.98 ? TINY : 1))); if (q > T) { w.t = -w.i * 0.6; w.from = w.to; w.to = pots[(pots.indexOf(w.to) + 1 + (w.i % 2)) % 3]; if (w.to === w.from) w.to = pots[(pots.indexOf(w.to) + 1) % 3]; } }
  }

  // ---- Madame Plink
  const plink = node(rig, WEB.x + 1.3, WEB.y + 1.1, WEB.z + 0.42, 0, 0.92), pk = { t: 0, x: 1.0, y: 0.9, tx: 1.0, ty: 0.9, next: 3, strum: 0 }; hang(shape([ball('#7a4ab8', 0.66, 0.66, 0.6, 0, -0.42, -0.1), ball('#9a6ad8', 0.5, 0.44, 0.44, 0, 0.42, 0.12), ...[[-0.3, -0.5], [0.25, -0.25], [0.1, -0.78]].map(([x, y]) => bit('#ffd8f0', 0.13, 0.13, 0.06, x, y, 0.44)), gem('#5a2c50', 0.13, 0.05, 0.05, 0, 0.24, 0.54), bit(BLUSH, 0.1, 0.06, 0.05, -0.28, 0.28, 0.46), bit(BLUSH, 0.1, 0.06, 0.05, 0.28, 0.28, 0.46), gem('#ffd23a', 0.24, 0.16, 0.08, -0.2, 0.9, 0.2), gem('#ffd23a', 0.24, 0.16, 0.08, 0.2, 0.9, 0.2), bit('#ff8a2a', 0.09, 0.09, 0.09, 0, 0.9, 0.26)]), plink); eyes(plink, 0.18, 0.48, 0.48, 0.16);
  const pLegs = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const s = i < 4 ? -1 : 1, k = i % 4; return { s, k, a: hang(SH.stick, plink, 0, 0, 0, { c: '#7a4ab8', s: [0.07, 1, 0.07] }), b: hang(SH.stick, plink, 0, 0, 0, { c: '#fff0f8', s: [0.075, 1, 0.05] }), ph: rand() * 6 }; }); brolly(plink, 0.2, 0.8, 0.3, '#b48aff', 0.9);
  function posePlink(dt, t) {
    pk.next -= dt; if (pk.next < 0) { pk.next = 5 + Math.random() * 6; const a = Math.random() * TAU, r = 0.7 + Math.random() * 1.1; pk.tx = Math.cos(a) * r; pk.ty = Math.sin(a) * r; if (wet < 0.3 && !sched.has('harp')) { audio.play('bg_pluck', plink.position, isNight ? 0.25 : 0.35, pick(SCALE)); web.amp = Math.max(web.amp, 0.1); pk.strum = 1; } }
    pk.x = lerp(pk.x, pk.tx, Math.min(1, dt * 1.3)); pk.y = lerp(pk.y, pk.ty, Math.min(1, dt * 1.3)); pk.strum = Math.max(0, pk.strum - dt * 1.2); const mv = Math.hypot(pk.tx - pk.x, pk.ty - pk.y); plink.position.set(WEB.x + pk.x, WEB.y + pk.y + Math.sin(t * 1.4) * 0.04, WEB.z + 0.45 + web.amp * Math.sin(t * 34 - 4) * 0.7); plink.rotation.z = Math.sin(t * 1.1) * 0.08 + pk.strum * Math.sin(t * 9) * 0.15;
    for (const l of pLegs) { const a = [1.0, 0.35, -0.3, -0.95][l.k], w = Math.sin(t * 7 + l.ph) * 0.12 * Math.min(1, mv * 2) + (l.k === 0 ? pk.strum * Math.sin(t * 17 + l.s) * 0.35 : 0), kx = l.s * (0.85 + 0.1 * Math.cos(a)), ky = 0.25 + Math.sin(a) * 0.75 + w * 0.6, ex = l.s * (1.35 + 0.28 * Math.cos(a)), ey = Math.sin(a) * 1.25 - 0.05 + w; aim(l.a, l.s * 0.35, 0.1 + a * 0.12, 0, kx, ky, 0.32); aim(l.b, kx, ky, 0.32, ex, ey, -0.36); }
  }

  // ---- the Itchy Knees: a fiddler who bows his own leg, acorn drums, and a pea-pod bass
  const SY = heightAt(STAGE.x, STAGE.z) - 0.3 + 3.7 * 1.03, SCALE = [1, 1.122, 1.26, 1.498, 1.682, 2];
  const hopper = (x, z, ry, c, d, k) => { const root = node(rig, STAGE.x + x, SY, STAGE.z + z, ry, k), body = node(root, 0, 0.62, 0); hang(shape([rod(c, 0.2, 0.32, [0, -0.35, -0.12], [0, 0.55, 0.02], 7, false), rod(d, 0.34, 0.1, [0, 0.5, -0.16], [0, -0.75, -0.42], 5, false), ball(c, 0.36, 0.42, 0.34, 0, 0.98, 0.08), gem('#6a3a30', 0.13, 0.035, 0.05, 0, 0.8, 0.38), gem(BLUSH, 0.07, 0.05, 0.05, -0.2, 0.86, 0.32), gem(BLUSH, 0.07, 0.05, 0.05, 0.2, 0.86, 0.32), ...both((s) => [rod(d, 0.03, 0.015, [s * 0.12, 1.32, 0.12], [s * 0.42, 1.95, -0.1], 3)])]), body); eyes(body, 0.22, 1.1, 0.26, 0.17, 0.4); const legs = [-1, 1].map((s) => { const a = hang(SH.stick, root, 0, 0, 0, { c, s: [0.15, 1, 0.1] }), b = hang(SH.stick, root, 0, 0, 0, { c: d, s: [0.07, 1, 0.07] }); return { s, a, b }; }), arms = [0, 1].map(() => hang(SH.stick, root, 0, 0, 0, { c: d, s: [0.07, 1, 0.07] })); return { root, body, legs, arms, ry, seed: rand() * 5 }; };
  const band = [hopper(-1.7, 0.7, 0.05, '#8ac83c', '#4f9430', 1.12), hopper(0.05, -0.5, 0, '#e0a040', '#a8683c', 1.02), hopper(1.75, 0.5, -0.25, '#4cc0a0', '#2c8a78', 1.18)];
  hang(shape(both((s) => [turned([[0, 0.24, '#c88a4a'], [0.22, 0.36, '#d89a54'], [0.4, 0.38, '#a8703c'], [0.42, 0, '#fff0d0']], 8, s * 0.42, 0, 0.62)]).flat().concat(turned([[0, 0.36, '#c88a4a'], [0.1, 0.5, '#a8703c'], [0.36, 0.5, '#d89a54'], [0.38, 0, '#fff0d0']], 9).rotateX(1.57).translate(0, 0.42, 0.95), rod('#ffd46a', 0.03, 0.03, [0.95, 0, 0.35], [0.95, 1.25, 0.35], 3), turned([[0, 0.36, '#ffd46a'], [0.07, 0, '#fff0a8']], 8, 0.95, 1.22, 0.35))), band[1].root);
  const bass = hang(shape([loft([[-1.15, 0, 0.05, 0.06], [-0.6, 0, 0.34, 0.26], [0, 0, 0.42, 0.3], [0.6, 0, 0.32, 0.26], [1.2, 0, 0.06, 0.08]], 7, '#6cc04a').rotateX(-Math.PI / 2).translate(0, 1.2, 0.0), ...[-0.6, -0.1, 0.4].map((y) => ball('#b8f07a', 0.24, 0.24, 0.16, 0, y + 1.2, 0.2)), rod('#8a5c3a', 0.07, 0.06, [0, 2.3, 0], [0, 3.0, -0.05], 4), ...[-0.08, 0.08].map((x) => rod('#fff6dc', 0.014, 0.014, [x, 0.5, 0.4], [x, 2.9, 0.06], 3))]), band[2].root, 0.38, 0, 0.55, { k: 0.8 });
  const sticks = [0, 1].map(() => hang(SH.stick, band[1].root, 0, 0, 0, { c: '#fff0d0', s: [0.03, 1, 0.03] })), bow = hang(SH.stick, band[0].root, 0, 0, 0, { c: '#fff0d0', s: [0.035, 1, 0.035] }); brolly(band[1].root, 0, 1.7, -0.4, '#8ad0f0', 2.5);
  function poseBand(dt, t) {
    const on = jam > 0.5, b = on ? beat * Math.PI : t * 1.5, bounce = Math.abs(Math.sin(b)) * (on ? 0.14 : 0.03);
    band.forEach((m, i) => { m.body.position.y = 0.62 + bounce; m.body.rotation.set(on ? Math.sin(b * 2) * 0.05 : 0, 0, Math.sin(b + i) * (on ? 0.13 : 0.04)); m.root.rotation.y = m.ry + Math.sin(t * 0.7 + i * 2) * 0.12; for (const l of m.legs) { const kick = i === 0 && l.s > 0 ? 0.35 : 0, kx = l.s * 0.55, ky = 1.0 + bounce - kick * 0.2, kz = -0.35 + kick * 1.3; aim(l.a, l.s * 0.2, 0.42 + bounce, -0.1, kx, ky, kz); aim(l.b, kx, ky, kz, l.s * 0.48, 0.02 + (on && i !== 1 && l.s < 0 ? Math.max(0, Math.sin(b * 2)) * 0.14 : 0), 0.18 + kick); } });
    { const m = band[0], sw = Math.sin(b * 2) * (on ? 0.5 : 0.08); aim(m.arms[0], -0.28, 1.0 + bounce, 0.1, 0.12 + sw * 0.5, 0.92, 0.72); aim(bow, 0.85 + sw * 0.5, 1.12, 0.5, -0.45 + sw * 0.5, 0.78, 0.92); aim(m.arms[1], 0.28, 1.0 + bounce, 0.1, 0.55, 0.7, 0.72); }
    { const m = band[1]; for (const k of [0, 1]) { const s = k ? 1 : -1, h = on ? Math.max(0, Math.sin(b * 2 + k * Math.PI)) * 0.5 : 0.1 + Math.sin(t * 2 + k) * 0.05; aim(m.arms[k], s * 0.28, 1.0 + bounce, 0.1, s * 0.5, 0.85 + h * 0.5, 0.4); aim(sticks[k], s * 0.5, 0.85 + h * 0.5, 0.4, s * 0.38, 0.45 + h, 0.8); } }
    { const m = band[2], p = Math.sin(b) * (on ? 0.18 : 0.05); aim(m.arms[0], -0.28, 1.0 + bounce, 0.1, 0.3, 1.0 + p, 0.9); aim(m.arms[1], 0.28, 1.0 + bounce, 0.1, 0.42, 2.15 - p, 0.6); bass.rotation.set(0.06, -0.2, -0.1 + Math.sin(b) * 0.05); }
  }

  // ---- the pond skaters, in bow ties
  const skaters = ['#ff6a8a', '#ffc83a', '#5ae0c0'].map((c, i) => { const root = node(rig), body = node(root, 0, 0.42, 0); hang(shape([loft([[-0.85, 0.02, 0.05, 0.06], [-0.3, 0, 0.17, 0.15], [0.4, 0.02, 0.2, 0.17], [0.7, 0.06, 0.12, 0.12]], 6, '#4a5a7a'), ball('#5a6c90', 0.29, 0.27, 0.27, 0, 0.17, 0.82), gem(INK, 0.09, 0.03, 0.03, 0, 0.08, 1.08), gem(c, 0.17, 0.11, 0.05, -0.14, -0.1, 0.95), gem(c, 0.17, 0.11, 0.05, 0.14, -0.1, 0.95)]), body); eyes(body, 0.13, 0.26, 1.02, 0.11); const legs = [-1, 1].flatMap((s) => [[0.9, 0.9, 0.35], [1.35, -0.1, 0], [1.05, -1.05, -0.3]].map(([x, z, h], k) => { const a = hang(SH.stick, root, 0, 0, 0, { c: '#4a5a7a', s: [0.05, 1, 0.05] }); hang(SH.bit, root, s * x, 0.03, z, { c, s: [0.16, 0.05, 0.16] }); return { a, s, x, z, h, k }; })); brolly(body, 0, 0.25, 0.3, c, 0.75); return { i, root, body, legs, a: (i / 3) * TAU, hop: 0, prev: V() }; }), sk = { show: 0, a: 0 };
  function poseSkaters(dt, t) {
    sk.a += dt * (0.42 + sk.show * 0.5); for (const w of skaters) { const a = sk.a + (i3(w.i)), k = sk.show, fx = PUD.x + Math.sin(a) * 4.3, fz = PUD.z + Math.sin(a * 2) * 1.9, b = now * 1.9 + i3(w.i), x = lerp(fx, PUD.x + Math.cos(b) * 3.1, k), z = lerp(fz, PUD.z + Math.sin(b) * 2.0, k), dx = x - w.root.position.x, dz = z - w.root.position.z; w.root.position.set(x, PUD.y + level + 0.03 + w.hop, z); if (Math.hypot(dx, dz) > 0.002) w.root.rotation.y += turn(w.root.rotation.y, Math.atan2(dx, dz)) * Math.min(1, dt * 5); w.root.rotation.y += w.spin || 0; const glide = Math.sin(t * 2.6 + w.i * 2); w.body.position.y = 0.42 + glide * 0.05; for (const l of w.legs) aim(l.a, l.s * 0.14, 0.42 + glide * 0.05, l.h, l.s * l.x, 0.04, l.z + (l.k === 1 ? glide * 0.3 : 0)); if (Math.random() < dt * 0.9) ring(x, z, 0.35 + k * 0.2); }
  }
  const i3 = (i) => (i / 3) * TAU;

  // ---- bees with buckets
  const BEE = shape([loft([[-0.62, 0.02, 0.06, 0.06], [-0.4, 0, 0.26, 0.26], [-0.15, 0, 0.34, 0.34], [0.12, 0, 0.32, 0.32], [0.34, 0.02, 0.22, 0.22]], 7, (i) => (i % 2 ? '#4a3038' : '#ffc42e')), ball('#ffd45a', 0.27, 0.26, 0.25, 0, 0.08, 0.5), bit('#ffffff', 0.09, 0.11, 0.07, -0.11, 0.14, 0.7), bit('#ffffff', 0.09, 0.11, 0.07, 0.11, 0.14, 0.7), gem(INK, 0.05, 0.06, 0.04, -0.11, 0.14, 0.77), gem(INK, 0.05, 0.06, 0.04, 0.11, 0.14, 0.77), ...both((s) => rod(INK, 0.02, 0.015, [s * 0.08, 0.3, 0.52], [s * 0.2, 0.55, 0.66], 3))]), PAIL = shape([rod('#5ab0e0', 0.13, 0.19, [0, -0.62, 0], [0, -0.32, 0], 6), rod('#ffd23a', 0.17, 0.01, [0, -0.35, 0], [0, -0.33, 0], 6), rod('#e0e6f0', 0.015, 0.015, [-0.18, -0.32, 0], [0, -0.08, 0], 3), rod('#e0e6f0', 0.015, 0.015, [0.18, -0.32, 0], [0, -0.08, 0], 3)]);
  const bees = [0, 1, 2, 3, 4].map((i) => { const root = node(rig, HIVE.x, HIVE.y, HIVE.z, 0, 1.15); hang(BEE, root); hang(PAIL, root, 0, 0, 0.1); const wings = [-1, 1].map((s) => hang(SH.wing, root, s * 0.12, 0.28, 0.05, { s: [s * 0.75, 1, 0.85] })); return { i, root, wings, t: i * 3.1, f: [0, 2, 3, 7, 1][i], out: 1 }; }), bz = { party: 0 };
  function poseBees(dt, t) {
    bz.party = Math.max(0, bz.party - dt / 6); for (const b of bees) {
      const stay = (isNight || wet > 0.25) && !bz.party; b.t += dt; const T = 13, q = b.t % T; if (q < dt) b.f = (b.f + 3) % flowers.length; const F = flowers[b.f], g = fingers[b.i]; let k = q < 5 ? smoothstep(0, 5, q) : q < 7 ? 1 : 1 - smoothstep(7, 12, q); b.out = lerp(b.out, stay ? 0 : 1, Math.min(1, dt * 1.2)); k *= b.out; const fx = F.x + Math.sin(F.ry) * 1.1, fy = F.y + 0.5, fz = F.z + Math.cos(F.ry) * 1.1; wq.set(lerp(g.x, fx, k), lerp(g.y, fy, k) + arc(k) * 2.2, lerp(g.z + 0.5, fz, k) + arc(k) * 3.5);
      if (bz.party > 0) { const e = bump(1 - bz.party, 0.15, 0.85), a = t * 2.4 + (b.i / 5) * TAU; wr.set(HIVE.x + Math.sin(a) * 3.6, HIVE.y + 3 + Math.sin(a * 2) * 1.9, HIVE.z + 3 + Math.cos(a) * 1.4); wq.lerp(wr, e); } const p = b.root.position, dx = wq.x - p.x, dz = wq.z - p.z; p.set(wq.x + Math.sin(t * 5.3 + b.i) * 0.12, wq.y + Math.sin(t * 7 + b.i * 2) * 0.13, wq.z); if (Math.hypot(dx, dz) > 0.01) b.root.rotation.y += turn(b.root.rotation.y, Math.atan2(dx, dz)) * Math.min(1, dt * 5); b.root.rotation.x = 0.12; const home = k < 0.02 && !bz.party; b.root.scale.setScalar(home ? TINY : 1.15); const f = Math.sin(t * 70 + b.i) * 0.6; b.wings[0].rotation.z = -0.5 - f; b.wings[1].rotation.z = 0.5 + f; if (q > 5 && q < 7 && k > 0.9 && Math.random() < dt * 5) emit(1, p.x, p.y - 0.4, p.z, { color: '#ffe04a', speed: 0.4, up: 0.2, size: 0.09, life: 0.9, g: 1.5 });
    }
  }

  // ---- the dragonfly, all sudden dashes
  const drag = node(rig, 3, 8, 4, 0, 1.05); hang(shape([loft([[-2.6, 0.05, 0.04, 0.04], [-1.9, 0.04, 0.09, 0.09], [-1.0, 0.03, 0.08, 0.08], [-0.4, 0, 0.12, 0.12]], 5, (i) => (i % 2 ? '#2ab0d0' : '#3ad0c0')), ...[-2.2, -1.6, -1.0].map((z) => rod('#ffe06a', 0.105, 0.105, [0, 0.04, z], [0, 0.04, z + 0.12], 5)), ball('#2a90c0', 0.3, 0.32, 0.42, 0, 0.02, 0), ball('#3ad0c0', 0.3, 0.27, 0.26, 0, 0.06, 0.55), gem(INK, 0.1, 0.03, 0.03, 0, -0.06, 0.8), gem('#ff7a4a', 0.12, 0.1, 0.1, -0.12, -0.2, 0.4), gem('#ff7a4a', 0.12, 0.1, 0.1, 0.12, -0.2, 0.4), slab('#ff7a4a', 0.16, 0.04, 0.8, 0.1, -0.2, -0.1)]), drag); eyes(drag, 0.2, 0.18, 0.66, 0.2, 0.5); const dgWings = [-1, 1].flatMap((s) => [0.18, -0.22].map((z, k) => ({ s, k, o: hang(SH.wing, drag, s * 0.12, 0.26, z, { s: [s * 2.3, 1, 1.5], c: '#d8fbff', ry: s * (k ? 0.18 : -0.12) }) }))), dg = { a: V(3, 8, 4), b: V(5, 9.5, 2), t: 0, loop: 0 };
  function poseDragonfly(dt, t) {
    dg.t += dt; if (dg.t > 2.6) { dg.t = 0; dg.a.copy(dg.b); if (wet > 0.2) dg.b.set(SPOUT.x + 1.4, 9.4, SPOUT.z + 1.2); else dg.b.set(-9 + Math.random() * 20, 6.6 + Math.random() * 4.4, 0.5 + Math.random() * 7); } const k = smoothstep(0.9, 1.75, dg.t); wq.lerpVectors(dg.a, dg.b, k); dg.loop = Math.max(0, dg.loop - dt / 2.4); let pitch = 0;
    if (dg.loop > 0) { const l = 1 - dg.loop; wr.set(PUD.x + Math.cos(l * TAU) * 6, 1.1 + 6 * Math.pow(Math.abs(Math.cos(l * Math.PI)), 1.4), PUD.z + Math.sin(l * TAU) * 3.4); wq.lerp(wr, bump(l, 0.14, 0.86)); if (wq.y < 1.9) { emit(2, wq.x, PUD.y + 0.2, wq.z, { color: ['#ffffff', '#aee8ff'], speed: 1, up: 2.6, size: 0.11, life: 0.7 }); if (Math.random() < 0.3) ring(wq.x, wq.z, 0.6); } pitch = Math.sin(l * TAU) * 0.6; } const p = drag.position, dx = wq.x - p.x, dz = wq.z - p.z, v = Math.hypot(dx, dz); p.set(wq.x, wq.y + Math.sin(t * 3.1) * 0.08, wq.z); const want = v > 0.03 ? Math.atan2(dx, dz) : dg.t < 0.9 ? Math.atan2(dg.b.x - p.x, dg.b.z - p.z) : drag.rotation.y; drag.rotation.y += turn(drag.rotation.y, want) * Math.min(1, dt * 7); drag.rotation.x = lerp(drag.rotation.x, clamp01(v * 3) * 0.3 + pitch, Math.min(1, dt * 6)); for (const w of dgWings) w.o.rotation.z = w.s * (0.12 + Math.sin(t * 55 + w.k * 2) * 0.34);
  }

  // ---- the worm, who treats the lawn as a swimming pool
  const wormO = node(rig, 0, -5, 0, 0, 1.15), wSeg = []; { let p = wormO; for (let i = 0; i < 5; i++) { p = node(p, 0, i ? 0.52 : 0, 0); wSeg.push(p); if (i < 4) hang(shape([rod(i % 2 ? '#f0909c' : '#ffa8b0', 0.36, 0.36, [0, 0, 0], [0, 0.56, 0], 8)]), p); } }
  hang(shape([ball('#ffa8b0', 0.42, 0.42, 0.4, 0, 0.2, 0), rod('#3a8ce0', 0.435, 0.435, [0, 0.2, 0], [0, 0.4, 0], 8), gem('#a8404c', 0.12, 0.05, 0.05, 0, -0.02, 0.4), rod('#ffd23a', 0.06, 0.06, [0.42, 0.0, 0.16], [0.46, 1.05, -0.02], 4), rod('#ff6a4a', 0.075, 0.075, [0.46, 0.85, 0.0], [0.47, 1.1, -0.02], 4), ...both((s) => rod('#d8f4ff', 0.2, 0.2, [s * 0.19, 0.29, 0.3], [s * 0.19, 0.29, 0.42], 7, false))]), wSeg[4]); eyes(wSeg[4], 0.19, 0.29, 0.41, 0.13, 0.1); const mound = hang(shape([turned([[0, 1.0, '#8a5a38'], [0.22, 0.72, '#a87048'], [0.34, 0.5, '#8a5a38'], [0.1, 0.36, '#4a2c1c']], 8)]), rig), medal = hang(shape([rod('#ffd23a', 0.26, 0.26, [0, 0, -0.04], [0, 0, 0.04], 8, false), gem('#ff5a7a', 0.1, 0.1, 0.05, 0, 0, 0.06), slab('#5ab0e0', 0.08, 0.4, 0.02, -0.09, 0.36, -0.02), slab('#e8483c', 0.08, 0.4, 0.02, 0.09, 0.36, -0.02)]), wSeg[3], 0, 0.05, 0.42), worm = { k: 0, t: 99, x: -8.5, z: 11.5, next: 5, won: false, len: 4.2 };
  function popWorm(x, z, won = false, len = 4.2) { for (const [o, d] of [[horace, 2.4], [hort, 2.2], [dora, 1.7], [sox, 1.3], [rollo.root, 1.4]]) { const p = o.position, l = Math.hypot(x - p.x, z - p.z) || 0.01; if (l < d && !won) { x = p.x + ((x - p.x) / l) * d; z = p.z + ((z - p.z) / l) * d; } } worm.t = 0; worm.x = x; worm.z = z; worm.won = won; worm.len = len; emit(14, x, heightAt(x, z) + 0.2, z, { color: ['#8a5a38', '#a87048', '#6cb03c'], speed: 1.8, up: 3.6, size: 0.17, life: 1, g: 8, jitter: 0.6 }); }
  function poseWorm(dt, t) {
    worm.t += dt; if (worm.t > worm.len && !race.on && (worm.next -= dt) < 0) { worm.next = 7 + Math.random() * 7; const [x, z] = pick([[-9.2, 11.3], [10.6, 12.0], [-1.0, 12.0], [-10.6, 9.2], [12.6, 11.6]]); popWorm(x, z); } const k = worm.t / worm.len, u = k < 1 ? bump(k, 0.1, 0.9) : 0; show(mound, u > 0.02); mound.position.set(worm.x, heightAt(worm.x, worm.z) - 0.06, worm.z); show(medal, worm.won); wormO.position.set(worm.x, heightAt(worm.x, worm.z) - 2.95 * (1 - u) - 0.1, worm.z); wormO.scale.setScalar(u > 0.01 ? 1.15 : TINY); wormO.rotation.y = lerp(Math.atan2(camera.position.x - worm.x, camera.position.z - worm.z), 0, 0.3) + Math.sin(t * 1.7) * 0.4; wSeg.forEach((o, i) => { if (i) { o.rotation.z = Math.sin(t * (3 + wet * 4 + jam * 3) - i * 0.7) * 0.16; o.rotation.x = Math.sin(t * 1.3 - i * 0.5) * 0.07 + (worm.won && i > 2 ? bump(k, 0.4, 0.7) * 0.35 : 0); } });
  }

  // ---- Mount Prickle: a hill, until it sneezes
  const hog = node(rig, HOG.x, -0.5, HOG.z), hogHead = node(hog, 0, 2.2, 10.4), hogP = { up: 0, sniff: 0, breath: 0 }; {
    const g = [], N = 13, R = [0, 0.3, 0.6, 0.85, 1.05, 1.3, Math.PI / 2], f = (i, j) => { const a = (j / N) * TAU, e = R[i], k = 0.92 + 0.16 * vnoise(Math.cos(a) * 2 + 5, i + Math.sin(a) * 2 + 5); return [Math.sin(e) * Math.cos(a) * 15 * k, Math.cos(e) * 11.5 * k, Math.sin(e) * Math.sin(a) * 12 * k]; }, p = []; for (let i = 0; i < R.length - 1; i++) for (let j = 0; j < N; j++) { if (i) p.push(...f(i, j), ...f(i, j + 1), ...f(i + 1, j)); p.push(...f(i, j + 1), ...f(i + 1, j + 1), ...f(i + 1, j)); } g.push(raw(p, (c) => jit(c.y > 5 ? '#8a6a4a' : '#7a5c42', 0.1)));
    for (let i = 0; i < 74; i++) { const e = Math.acos(1 - ((i + 0.5) / 74) * 0.92), a = i * 2.39996, x = Math.sin(e) * Math.cos(a), y = Math.cos(e), z = Math.sin(e) * Math.sin(a); if (z > 0.62 && y < 0.45) continue; const L = 2.6 + rand() * 1.4, b = [x * 14.6, y * 11.2, z * 11.6], q = i % 5 === 0; g.push(rod(jit(['#c8a070', '#a87c50', '#e0c090'][i % 3], 0.08), 0.62, 0.02, b, [b[0] + x * L, b[1] + y * L + 0.7, b[2] + z * L - 1.2], 3)); if (q) g.push(gem(['#ff8fb4', '#ffe04a', '#ffffff'][i % 3], 0.8, 0.5, 0.8, b[0] + x * L, b[1] + y * L + 0.7, b[2] + z * L - 1.2)); } hang(shape(g), hog);
    hang(shape([loft([[-2.4, 0.8, 5.4, 4.4], [0, 0.4, 4.6, 3.8], [2.4, -0.4, 2.8, 2.4], [4.6, -1.0, 1.2, 1.1]], 9, (i, u) => (u > 0.5 ? '#f0d4a8' : '#ffe8c8')), ball('#3a2838', 1.15, 1.0, 1.0, 0, -0.7, 5.0), gem('#8a4a44', 1.1, 0.3, 0.3, 0, -2.0, 3.4), bit(BLUSH, 0.9, 0.6, 0.4, -2.8, -0.6, 2.0), bit(BLUSH, 0.9, 0.6, 0.4, 2.8, -0.6, 2.0), ...both((s) => [ball('#c8a070', 1.4, 1.5, 0.7, s * 4.0, 3.9, -0.6), bit('#ffc8b0', 0.8, 0.9, 0.4, s * 4.0, 3.9, 0.0)])]), hogHead); } const hogEyes = eyes(hogHead, 1.75, 1.2, 2.5, 0.8, 0.3);
  function poseHog(dt, t) { const b = Math.sin(t * 0.9); hog.scale.set(1 + b * 0.008, 1 + b * 0.02 + hogP.sniff * 0.05, 1); hogHead.position.y = lerp(1.6, 4.6, hogP.up) + b * 0.1; hogHead.position.z = lerp(9.2, 12.2, hogP.up) + hogP.sniff * 0.4; hogHead.rotation.x = lerp(0.35, -0.05, hogP.up) - hogP.sniff * 0.35; hogHead.rotation.z = Math.sin(t * 0.4) * 0.03; const peek = !hogP.up && t % 17 > 14.5; hogEyes[0].userData.shut = hogP.up > 0.3 ? hogP.sniff : 0.9; hogEyes[1].userData.shut = hogP.up > 0.3 ? hogP.sniff : peek ? 0.2 : 0.9; }

  // ---- night folk: moths about the lamp, glow-worms, and fireflies that spell
  const moths = [0, 1, 2].map((i) => { const root = node(rig, LAMP.x, LAMP.y, LAMP.z, 0, 0.9); hang(shape([ball('#e8d8c0', 0.2, 0.2, 0.42), bit('#fff4e0', 0.26, 0.2, 0.18, 0, 0.06, 0.36), gem(INK, 0.05, 0.06, 0.04, -0.1, 0.14, 0.55), gem(INK, 0.05, 0.06, 0.04, 0.1, 0.14, 0.55), ...both((s) => rod('#a88a70', 0.03, 0.02, [s * 0.07, 0.2, 0.44], [s * 0.3, 0.5, 0.6], 3))]), root); const wings = [-1, 1].map((s) => hang(MOTHW(s), root, s * 0.08, 0.1, 0, { c: ['#ffffff', '#ffe0f0', '#e0e8ff'][i] })); return { root, wings, i }; }), mo = { mad: 0 };
  function MOTHW(s) { MOTHW.c ||= {}; return (MOTHW.c[s] ||= shape(raw([0, 0, 0.3, s * 1.1, 0, 0.55, s * 1.0, 0, -0.3, 0, 0, 0.3, s * 1.0, 0, -0.3, s * 0.35, 0, -0.55, s * 0.6, 0.03, 0.25, s * 0.85, 0.03, 0.2, s * 0.7, 0.03, -0.02], (c, i) => C(i === 2 ? '#b88a5a' : i ? '#d8c0a0' : '#e8d8c0')))); }
  const gloworms = [[-9.0, -3.6], [-7.6, 9.9], [9.8, 8.0], [4.0, 9.9], [15.4, 0.6], [-15.8, 9.8], [6.8, -6.8], [19.0, 9.4]].map(([x, z], i) => { const y = heightAt(x, z), root = node(rig, x, y, z, i * 1.3, 0.85); hang(shape([ball('#a8d860', 0.24, 0.22, 0.24, 0, 0.42, 0.5), rod('#8cc050', 0.2, 0.2, [0, 0.16, -0.4], [0, 0.3, 0.42], 6, false), bit('#ffffff', 0.08, 0.09, 0.05, -0.1, 0.5, 0.7), bit('#ffffff', 0.08, 0.09, 0.05, 0.1, 0.5, 0.7), gem(INK, 0.04, 0.05, 0.03, -0.1, 0.5, 0.75), gem(INK, 0.04, 0.05, 0.03, 0.1, 0.5, 0.75)]), root); hang(GLOWB(), root, 0, 0.18, -0.6); return { root, x, y, z, i }; });
  function GLOWB() { return (GLOWB.s ||= shape(ball('#d8ff9a', 0.32, 0.28, 0.36), 'lit')); }
  function poseNightFolk(dt, t) { mo.mad = Math.max(0, mo.mad - dt / 4); for (const m of moths) { const s = 0.9 + mo.mad * 2.6, a = t * s + m.i * 2.1, r = 1.9 + 0.5 * Math.sin(t * 1.7 + m.i); if (!isNight && !mo.mad) { m.root.position.set(LAMP.x - 0.6 + m.i * 0.62, LAMP.y - 1.75, LAMP.z + 0.95); m.root.rotation.set(0.9, 0, Math.sin(t + m.i) * 0.06); for (const [i, w] of m.wings.entries()) w.rotation.z = (i ? 1 : -1) * -1.15; } else { m.root.position.set(LAMP.x + Math.cos(a) * r, LAMP.y + Math.sin(a * 1.3 + m.i) * 1.2, LAMP.z + 0.6 + Math.sin(a) * r); m.root.rotation.set(-0.3, -a, 0.2); const f = Math.sin(t * 24 + m.i) * 0.8; m.wings[0].rotation.z = -f; m.wings[1].rotation.z = f; } } for (const g of gloworms) g.root.rotation.y = g.i * 1.3 + Math.sin(t * 0.6 + g.i) * 0.4; }
  const NF = 44, SPELL = (() => { const line = (pts, n = NF) => { let L = 0; const d = [0]; for (let i = 1; i < pts.length; i++) d.push(L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return Array.from({ length: n }, (_, k) => { const s = (k / n) * L; let i = 1; while (d[i] < s) i++; const u = (s - d[i - 1]) / (d[i] - d[i - 1] || 1); return [lerp(pts[i - 1][0], pts[i][0], u), lerp(pts[i - 1][1], pts[i][1], u)]; }); }, circ = (cx, cy, r, n, a0 = 0, a1 = TAU, ry = r) => Array.from({ length: n }, (_, i) => { const a = lerp(a0, a1, i / n); return [cx + Math.cos(a) * r, cy + Math.sin(a) * ry]; });
    return [line(Array.from({ length: 41 }, (_, i) => { const a = (i / 40) * TAU; return [3.0 * Math.sin(a) ** 3, 2.5 * Math.cos(a) - 0.95 * Math.cos(2 * a) - 0.38 * Math.cos(3 * a) - 0.18 * Math.cos(4 * a)]; })), line(Array.from({ length: 11 }, (_, i) => { const a = Math.PI / 2 + (i / 10) * TAU, r = i % 2 ? 1.35 : 3.2; return [Math.cos(a) * r, Math.sin(a) * r]; })), [...circ(0, 0, 3, 24), ...circ(-1, 0.8, 0.3, 4), ...circ(1, 0.8, 0.3, 4), ...circ(0, -0.2, 1.7, 12, Math.PI * 1.15, Math.PI * 1.9)], [...line([[-3.6, -2.2], [3.4, -2.2]], 12), ...Array.from({ length: 22 }, (_, i) => { const a = (i / 22) * TAU * 2.1, r = 0.3 + (i / 22) * 1.9; return [-0.4 + Math.cos(a) * r, -0.1 + Math.sin(a) * r]; }), ...line([[2.0, -2.2], [2.9, -0.2], [2.7, 1.0]], 5), ...line([[2.9, -0.2], [3.5, 0.9]], 5)], [...line([[0, 0], [1.2, 2.6], [3.4, 2.6], [3.2, 0.6], [0.2, 0], [2.6, -0.8], [2.2, -2.4], [0.8, -2.2], [0, -0.4]], 20), ...line([[0, 0], [-1.2, 2.6], [-3.4, 2.6], [-3.2, 0.6], [-0.2, 0], [-2.6, -0.8], [-2.2, -2.4], [-0.8, -2.2], [0, -0.4]], 20), ...circ(0, 1.8, 0.8, 4, 0.6, 2.8)]]; })();
  const flies = Array.from({ length: NF }, (_, i) => ({ x: Math.sin(i * 2.4) * 14, y: 3 + (i * 7 % 9), z: Math.cos(i * 1.7) * 7, s: rand() * 9 })), ff = { k: 0, shape: 0, t: 0 }, SPELLAT = V(-0.5, 12.4, 1), FIRE = C('#ffe27a'), WARM = C('#ffc070'), LIME = C('#b8ff7a'), ICE = C('#cfe6ff'), SOFT = C('#ffffff');
  function poseFlies(dt, t) {
    if (lampK < 0.3) return; ff.t += dt; if (ff.t > 16) { ff.t = 0; ff.shape = (ff.shape + 1) % SPELL.length; } const form = bump(ff.t / 16, 0.18, 0.72) > 0.5 ? 1 : 0, pts = SPELL[ff.shape], lk = (lampK - 0.3) / 0.7;
    for (let i = 0; i < NF; i++) { const f = flies[i], w = f.s; let x = Math.sin(t * 0.13 + w * 3) * 17, y = 3.4 + Math.sin(t * 0.31 + w * 5) * 2.6 + (i % 5), z = Math.cos(t * 0.17 + w * 2) * 8 + 1; if (form) { const p = pts[i % pts.length]; x = SPELLAT.x + rightV.x * p[0] + Math.sin(t * 2 + w) * 0.05; y = SPELLAT.y + p[1] * 0.92 + Math.cos(t * 2.3 + w) * 0.05; z = SPELLAT.z + rightV.z * p[0]; } const e = Math.min(1, dt * (form ? 2.6 : 0.9)); f.x += (x - f.x) * e; f.y += (y - f.y) * e; f.z += (z - f.z) * e; halo(f.x, f.y, f.z, form ? 0.46 : 0.4, FIRE, lk * (form ? 1 : 0.45 + 0.55 * Math.sin(t * 2.1 + w * 4))); }
  }

  // ---- rain, drip and gush
  const DROP = shape([turned([[-0.5, 0, '#e8faff'], [-0.42, 0.24, '#a8e4fa'], [-0.16, 0.38, '#8ad4f4'], [0.14, 0.28, '#b8ecff'], [0.62, 0, '#ffffff']], 5)], 'drop'), RN = 18, rain = Array.from({ length: RN }, () => ({ o: hang(DROP, rig, 0, -9, 0), y: -9, v: 0, x: 0, z: 0, on: false })), drip = { o: hang(DROP, rig, 0, -9, 0), t: 0 }, tap1 = { gush: 0 }, jet = hang(shape([rod('#c8f2ff', 0.4, 0.34, [0, 0, 0], [0, 1, 0], 7), rod('#8ad4f4', 0.28, 0.26, [0.12, 0, 0.1], [0.05, 1, 0.1], 5)], 'drop'), rig, 0, 0, 0, { s: [1, 1, 1] });
  let storm = 0, bowK = 0, rough = 0;
  const bow2 = (() => { const hues = ['#ff5a5a', '#ff9a4a', '#ffe05a', '#6ae08a', '#5ab8ff', '#a87aff'], p = [], cols = [], n = 26; hues.forEach((h, k) => { for (let i = 0; i < n; i++) { const f = (a, r) => [Math.cos(a) * r * 1.15 + 2, Math.sin(a) * r - 3, -34], a = (i / n) * Math.PI, b = ((i + 1) / n) * Math.PI, r = 28 - k * 1.05; quad(p, f(a, r), f(a, r - 1.05), f(b, r - 1.05), f(b, r)); const c = C(h); cols.push(c, c); } }); const m = mk(raw(p, (c, i) => cols[i]), bowMat); m.visible = false; m.renderOrder = 1; return m; })();
  function poseRain(dt, t) {
    wet = lerp(wet, storm > 0 ? 1 : 0, Math.min(1, dt * 1.6)); storm = Math.max(0, storm - dt); level = lerp(level, storm > 0 ? 0.1 : 0, Math.min(1, dt * 0.5)); for (const d of rain) { if (!d.on) { if (storm > 1.2 && Math.random() < dt * 5) { d.on = true; d.x = (Math.random() - 0.5) * 34; d.z = -7 + Math.random() * 20; d.y = 22 + Math.random() * 8; d.v = 11; } else { d.o.position.y = -9; d.o.scale.setScalar(TINY); continue; } } d.v += 9 * dt; d.y -= d.v * dt; const inP = pud(d.x, d.z) < 1, floor = inP ? PUD.y + level : heightAt(d.x, d.z); d.o.scale.set(1.35, 1.6, 1.35); d.o.position.set(d.x, d.y, d.z); if (d.y < floor + 0.4) { d.on = false; ring(d.x, d.z, inP ? 1.0 : 0.75); emit(5, d.x, floor + 0.2, d.z, { color: ['#ffffff', '#aee4fa', '#d8f6ff'], speed: 1.7, up: 3.6, size: 0.17, life: 0.7, g: 10 }); } }
    for (const b of brollies) { const k = clamp01(wet * 1.6 - 0.3); b.o.scale.setScalar(Math.max(TINY, b.k * k * (1 + 0.12 * Math.sin(k * 9)))); b.o.rotation.z = Math.sin(t * 3 + b.seed) * 0.08; }
    drip.t += dt; const T = 3.1, q = drip.t % T; if (tap1.gush <= 0) { if (q < 1.7) { const k = 0.25 + 0.75 * smoothstep(0, 1.6, q); drip.o.scale.setScalar(k * 0.8); drip.o.position.set(SPOUT.x, SPOUT.y - 0.35 * k + Math.sin(t * 9) * 0.02, SPOUT.z); drip.hit = false; } else { const f = q - 1.7, y = SPOUT.y - 0.4 - 4.9 * f * f * 1.6; if (y > PUD.y) { drip.o.position.set(SPOUT.x, y, SPOUT.z); drip.o.scale.set(0.8, 0.95, 0.8); } else { drip.o.scale.setScalar(TINY); if (!drip.hit) { drip.hit = true; ring(SPOUT.x, SPOUT.z, 1.1); emit(7, SPOUT.x, PUD.y + 0.2, SPOUT.z, { color: ['#ffffff', '#aee4fa'], speed: 1.1, up: 3.8, size: 0.15, life: 0.8 }); audio.play('bg_drip', SPOUT, isNight ? 0.3 : 0.45); } } } } else drip.o.scale.setScalar(TINY);
    tap1.gush = Math.max(0, tap1.gush - dt); const g = tap1.gush, top = g > 0 ? (g < 0.5 ? lerp(PUD.y, SPOUT.y, g / 0.5) : SPOUT.y) : 0, bot = g > 0 ? Math.max(PUD.y, SPOUT.y - (3.8 - g) * 16) : 0; show(jet, g > 0); if (g > 0) { jet.position.set(SPOUT.x, bot, SPOUT.z); jet.userData.s[1] = Math.max(0.01, top - bot); jet.userData.s[0] = jet.userData.s[2] = 1 + Math.sin(t * 40) * 0.08; if (bot <= PUD.y + 0.1) { rough = Math.max(rough, 1); emit(2, SPOUT.x, PUD.y + 0.2, SPOUT.z, { color: ['#ffffff', '#aee4fa', '#8ad4f4'], speed: 2.8, up: 5, size: 0.18, life: 0.8, jitter: 0.5 }); if (Math.random() < dt * 6) ring(SPOUT.x, SPOUT.z, 1.3); } } rough *= Math.exp(-1.1 * dt);
    bowK = lerp(bowK, bowT > 0 && !isNight ? 1 : 0, Math.min(1, dt * 0.8)); bowT = Math.max(0, bowT - dt); bow2.visible = bowK > 0.02; if (bow2.visible) bowMat.opacity = bowK * 0.55;
  }
  let bowT = 0;

  const cherry = hang(shape([ball('#ff3a5a', 0.62, 0.6, 0.62, 0, 0, 0), rod('#6a8c34', 0.05, 0.03, [0, 0.5, 0], [0.4, 1.5, 0.1], 3)]), rig, 22.6, 4.0, 3.2), cherryAt = cherry.position.clone();
  function poseFlowers(dt, t) {
    const night = smoothstep(0.55, 1, lampK); for (const f of flowers) { const sway = Math.sin(t * 0.8 + f.seed) * 0.05 + gust * Math.sin(t * 7 + f.seed) * 0.22; f.spun += f.spin * dt; f.spin *= Math.exp(-dt * 0.9); f.head.rotation.set(f.tilt + sway + jam * 0.08 * Math.sin(beat * Math.PI) - gust * 0.2, f.ry + sway * 0.6, 0); f.wag = Math.max(0, f.wag - dt); const a = lerp(f.open, f.shut, night * (1 - clamp01(f.wag))) + (f.wag > 0 ? Math.sin(t * 12) * 0.08 * clamp01(f.wag) : 0); if (Math.abs(a - (f.a ?? 9)) > 0.004 || f.spin > 0.02) { f.a = a; const n = f.petals.length, r = f.kind === 'sun' ? 1.5 : 0.35; for (let i = 0; i < n; i++) { const q = (i / n) * TAU + f.spun, p = f.petals[i]; p.position.set(Math.sin(q) * r, 0, Math.cos(q) * r); p.rotation.set(-a, q, 0); } } }
    for (const b of berries) { b.swing *= Math.exp(-1.1 * dt); b.o.rotation.set(Math.sin(t * 6) * b.swing, b.o.rotation.y, Math.sin(t * 0.9 + b.x) * 0.05 + Math.cos(t * 6.6) * b.swing); }
  }

  // ========================================================== what a tap sets off
  const PARTY = ['#ff6aa0', '#ffd23a', '#5ab0e0', '#8ad06a', '#ff8a4a', '#fff6e4'], POLLEN = ['#ffe04a', '#ffd070', '#fff2a8'];
  let beats = 2.6;
  function antics() { audio.play('bg_hup', { x: 0, z: 10 }); sched.play('ants', 3.4, (k, t) => { for (const a of ants) a.toss = arc(clamp01((t - a.i * 0.1) / 1.5)) * 2.1; }, () => { for (const a of ants) a.toss = 0; }); }
  function nestParty() { if (sched.play('nest', 5.4, (k) => { disco = bump(k, 0.06, 0.92); }, () => { disco = 0; })) audio.play('bg_disco', NEST); }
  function wellington() {
    const m = W.mode, p = m === 'fly' ? fly.position : m === 'sleep' ? bag.position : face.position;
    if (m === 'fly') { if (!W.loop) W.loop = 1; audio.play('bg_flutter', p); emit(16, p.x, p.y, p.z, { color: PARTY, speed: 1.6, up: 1, size: 0.12, life: 1.4, g: 1, drag: 0.8 }); }
    else if (m === 'sleep') { W.t = 12.1; }
    else if (m === 'eat') { W.rush = 2.4; audio.play('bg_gulp', p); emit(10, p.x - 0.4, p.y - 0.3, p.z, { color: ['#6cb84c', '#a8dc58'], speed: 1.6, up: 2.4, size: 0.14, life: 1, g: 6 }); }
    else { W.rush = 1.4; audio.play('bg_giggle', p); }
  }
  function heave() { if (!sched.play('beetle', 3.6, (k) => { H.trick = Math.max(0.0001, 1 - k); if (k > 0.72 && !H.done) { H.done = true; emit(24, HX, 6.2, HZ, { color: PARTY, speed: 3, up: 2.5, size: 0.15, life: 1.3, g: 4 }); } }, () => { H.trick = 0; H.done = false; H.t = 4.8; })) return; H.sway = 0; audio.play('bg_heave', hort.position); }
  function toot() { if (hs.toot > 0) return; hs.toot = 1; audio.play('bg_toot', horace.position); idle.play('confetti', 0.35, () => {}, () => { at(horace, 0, 3.0, 2.4); emit(18, wp.x, wp.y, wp.z, { color: PARTY, speed: 2.2, up: 2.6, size: 0.13, life: 1.5, g: 3.4, drag: 0.8 }); }); }
  function unbutton() { if (D.pop > 0 || race.on) return; D.pop = 1; audio.play('bg_buttons', dora.position); }
  const strum = (px, py) => { const r = Math.hypot(px - WEB.x, py - WEB.y), a = Math.atan2(py - WEB.y, px - WEB.x) + Math.PI; audio.play('bg_pluck', WEB, 1, SCALE[Math.floor((a / TAU) * 5.99)] * (r > 1.7 ? 0.5 : 1)); web.amp = Math.max(web.amp, 0.3); };
  function harp() { if (!sched.play('harp', 5, (k, t) => { web.amp = Math.max(web.amp, 0.16 + 0.08 * Math.sin(t * 10)); pk.strum = 1; if (Math.random() < 0.12) { const a = Math.random() * TAU; emit(1, WEB.x + Math.cos(a) * 2, WEB.y + Math.sin(a) * 2, WEB.z + 0.4, { color: ['#ffffff', '#ffd8f0', '#d8d0ff'], speed: 0.4, up: 1.4, size: 0.12, life: 1.5, g: -0.2 }); } })) { web.amp = 0.35; return; } audio.play('bg_harp', WEB); }
  function reel(quiet) { const by = quiet ? idle : sched; if (jam > 0 || !by.play('reel', 9.3, (k, t) => { jam = quiet ? 0.6 : bump(k, 0.04, 0.95); beats = 2.5; if (Math.floor(t * 2.5) !== Math.floor((t - 0.017) * 2.5) && !quiet) emit(1, STAGE.x + (Math.random() - 0.5) * 4, SY + 2.6, STAGE.z, { color: PARTY, speed: 0.6, up: 2.2, size: 0.15, life: 1.6, g: 0.4 }); }, () => { jam = 0; })) return; audio.play('bg_reel', STAGE, quiet ? 0.35 : 1); }
  function bowl() { if (!sched.play('town', 3.4, (k, t) => { for (const p of pots) p.open = Math.max(p.open, bump(k, 0.1, 0.7) * 1.2); for (const w of folk) w.hop = Math.abs(Math.sin(clamp01((t - w.i * 0.25) / 2.6) * Math.PI * 3)) * 3.2 * (1 - k * 0.6); }, () => { for (const w of folk) w.hop = 0; })) return; audio.play('bg_bowl', TOWN); }
  function skate() { if (!sched.play('skate', 6.4, (k, t) => { sk.show = bump(k, 0.12, 0.86); for (const w of skaters) { const q = clamp01((t - 2.2 - w.i * 0.5) / 0.9); w.hop = arc(q) * 1.9; w.spin = q > 0 && q < 1 ? 0.24 : 0; if (q >= 1 && !w.wet) { w.wet = true; ring(w.root.position.x, w.root.position.z, 1.1); emit(6, w.root.position.x, PUD.y + 0.2, w.root.position.z, { color: ['#ffffff', '#aee4fa'], speed: 1.2, up: 3, size: 0.13, life: 0.7 }); } } }, () => { sk.show = 0; for (const w of skaters) { w.hop = w.spin = 0; w.wet = false; } })) return; audio.play('bg_waltz', PUD); }
  function swarm() { if (bz.party > 0) return; bz.party = 1; audio.play('bg_buzz', HIVE); emit(12, HIVE.x, HIVE.y + 4.4, HIVE.z + 1, { color: ['#ffc42e', '#ffe08a'], speed: 1.4, up: 3, size: 0.16, life: 1.2, g: 5 }); }
  function zip() { if (dg.loop > 0) return; dg.loop = 1; audio.play('bg_zip', drag.position); }
  function sneeze() {
    if (!sched.play('hog', 7, (k, t) => {
      hogP.up = bump(k, 0.16, 0.86); hogP.sniff = t < 1.4 ? 0 : t < 3 ? (Math.abs(Math.sin((t - 1.4) * 5.4)) * 0.5 + (t - 1.4) * 0.3) : Math.max(0, 1 - (t - 3) * 3); if (t > 3 && !hogP.done) { hogP.done = true; web.amp = 0.4; rough = 1; }
      gust = t > 3 ? Math.exp(-(t - 3) * 0.9) : 0; if (t > 3 && t < 4.2) for (let i = 0; i < 3; i++) emit(1, (Math.random() - 0.5) * 34, 3 + Math.random() * 10, -20 + Math.random() * 14, { color: ['#ff8fb4', '#ffd24a', '#ffffff', '#ff7a5a', '#b4e05a'], speed: 3, up: 2, size: 0.26, life: 2.3, g: 1.2 }), bits[bitAt].vz = 13 + Math.random() * 7;
    }, () => { hogP.up = hogP.sniff = gust = 0; hogP.done = false; })) return; audio.play('bg_sneeze', null);
  }
  function worming(x, z) { popWorm(x, z); audio.play('bg_pop', { x, z }); }
  function shower() { if (storm > 0) { storm = Math.min(14, storm + 2); return; } storm = 11; bowT = 0; audio.play('bg_rain', null); sched.play('rain', 11, () => {}, () => { bowT = 15; if (!isNight) audio.play('bg_after', null, 0.7); }); }
  function gush() { if (tap1.gush > 0) return; tap1.gush = 3.8; audio.play('bg_gush', SPOUT); }
  function bloom(f) { f.spin = 9; f.wag = 3; const i = flowers.indexOf(f); audio.play('bg_flower', { x: f.x, y: f.y, z: f.z }, 1, SCALE[i % 5] * (i > 5 ? 1.5 : 1)); emit(20, f.x, f.y + 0.6, f.z + 0.6, { color: POLLEN, speed: 2.2, up: 2, size: 0.14, life: 1.8, g: 1.3, drag: 0.8 }); }
  function splash(x, z) { ring(x, z, 1.4); rough = Math.max(rough, 0.5); emit(16, x, PUD.y + 0.2, z, { color: ['#ffffff', '#aee4fa', '#8ad4f4'], speed: 1.8, up: 5, size: 0.17, life: 0.9 }); audio.play('bg_splash', { x, z }); }
  function pickNick() { if (!sched.play('cherry', 2.4, (k) => { const h = Math.abs(Math.cos(clamp01(k) * Math.PI * 2.5)) * (1 - k); cherry.position.y = cherryAt.y + (k < 0.2 ? Math.sin((k / 0.2) * (Math.PI / 2)) * 4.4 : h * 4.4 / 0.8); cherry.rotation.set(k * TAU * 2, 0, k * TAU); }, () => { cherry.position.copy(cherryAt); cherry.rotation.set(0, 0, 0); })) return; audio.play('bg_boing', cherryAt); emit(16, 22.6, 3.6, 3.2, { color: ['#e8a860', '#fff2d8', '#ff9ab0'], speed: 2.4, up: 4, size: 0.17, life: 1.1, g: 8 }); }
  function spores(x, y, z, c) { audio.play('bg_puff', { x, z }); emit(26, x, y, z, { color: c, speed: 2, up: 2.8, size: 0.16, life: 2, g: 0.6, drag: 1.1, jitter: 1.4 }); }
  function jiggle(b) { b.swing = 0.45; audio.play('bg_berry', b); emit(8, b.x, b.y - 1, b.z, { color: ['#ff5a6a', '#ffe07a'], speed: 1.2, up: 1.4, size: 0.12, life: 0.9, g: 5 }); }
  function mothball() { mo.mad = 1; audio.play('bg_lamp', LAMP); }
  function spell() { ff.shape = (ff.shape + 1) % SPELL.length; ff.t = 2.6; audio.play('bg_twinkle', SPELLAT); }
  function canCan() { if (!sched.play('can', 3, (k, t) => { if (t < 2.4) for (let i = 0; i < 2; i++) { emit(1, CAN.x + 17, CAN.y + 15.6, CAN.z + 0.6, { color: ['#d8f6ff', '#8ad4f4', '#ffffff'], speed: 1.4, up: 2.4, size: 0.42, life: 2, g: 8 }); bits[bitAt].vx += 4; bits[bitAt].vz += 5; } })) return; audio.play('bg_can', CAN); }

  // The Puddle Cup: twice round, a dead heat, one narrow gate... and somebody who took the tunnel
  const LAPS = 9.6, GO = 1.9, racers = [rollo.root, dora, sox];
  function cup() {
    if (race.on) return false; if (!sched.play('race', 16.6, raceStep, () => { race.on = false; D.a = 0.1; jam = 0; curl(rollo, false); })) return false; race.on = true; race.t = 0; D.pop = 0; race.puff = 0; for (const [i, o] of racers.entries()) { race.from ||= []; (race.from[i] ||= V()).copy(o.position); } audio.play('bg_race', null); hs.toot = 1; return true;
  }
  function raceStep(k, t) {
    const old = race.t; race.t = t; beats = 2.8; jam = t > GO && t < GO + LAPS + 0.2 ? 0.7 : t > GO + LAPS + 1.6 ? bump((t - GO - LAPS - 1.6) / 3.4, 0.1, 0.8) : 0.01; const u = clamp01((t - GO) / LAPS), stuck = t > GO + LAPS && t < GO + LAPS + 1.9, free = clamp01((t - GO - LAPS - 1.9) / 0.6);
    racers.forEach((o, i) => {
      const a = (4 * Math.PI - 0.13) * clamp01(u + 0.026 * Math.sin(TAU * (u * 2 + i / 3)) * Math.sin(u * Math.PI)) + free * (0.1 + (i % 2) * 0.12), off = lerp((i - 1) * 1.0, (i - 1) * 0.62, smoothstep(0.92, 1, u)), ry = trackAt(a, off, o), run = u > 0 && u < 1;
      if (t < GO) { const q = smoothstep(0, 1.2, t); wq.copy(o.position); o.position.lerpVectors(race.from[i], wq, q); o.position.y = heightAt(o.position.x, o.position.z) + arc(q) * 1.1; o.rotation.y += turn(o.rotation.y, ry) * Math.min(1, q); } else o.rotation.y = ry + (stuck ? Math.sin(t * 17 + i * 2) * 0.22 : 0);
      if (i === 0) { curl(rollo, run); rollo.roll.rotation.x = u * 86; rollo.open.position.y = 0.32 + (stuck ? Math.abs(Math.sin(t * 14)) * 0.2 : 0); if (free > 0) rollo.open.position.y += arc(free) * 1.2; }
      if (i === 1) { step(dLegs, run || stuck ? t * 26 : 0, run ? 0.5 : stuck ? 0.35 : 0); dBody.rotation.z = stuck ? Math.sin(t * 15) * 0.14 : 0; dBody.rotation.x = run ? -0.06 : 0; o.position.y += arc(free) * 0.8; }
      if (i === 2) { const h = Math.abs(Math.sin(t * 6.4)); o.position.y += run ? h * 0.85 : arc(free) * 1.4; o.scale.set(1, run ? 0.9 + h * 0.18 : 1, 1); o.rotation.z = stuck ? Math.sin(t * 16) * 0.2 : 0; o.rotation.x = run ? 0.14 : 0; }
      if (run && Math.random() < 0.1) emit(1, o.position.x, o.position.y + 0.1, o.position.z, { color: ['#d8b078', '#c89868'], speed: 0.8, up: 1.2, size: 0.2, life: 0.8, g: 2 });
    });
    const T = GO + LAPS + 0.9; if (old < T && t >= T) { const a = 0.62; popWorm(PUD.x + Math.cos(a) * TRACK.rx, PUD.z + Math.sin(a) * TRACK.rz + 0.5, true, 4.2); } const T2 = T + 0.7; if (old < T2 && t >= T2) { for (const s of [-1.6, 1.6]) emit(24, PUD.x + TRACK.rx + s, 3.9, PUD.z, { color: PARTY, speed: 2.6, up: 5, size: 0.17, life: 2, g: 4.5, drag: 0.5 }); hs.toot = 1; }
  }

  // ---------------------------------------------------------- lights that come and go
  const roomC = ['#ffc070', '#ff9ab0', '#ffe08a', '#c8a0ff', '#8ae0d0'].map(C), tint = C('#ffffff');
  function poseLights(dt, t) {
    const k = lampK; if (k > 0.02) {
      const fl = 1 + 0.05 * Math.sin(t * 11) + mo.mad * 0.4 * Math.sin(t * 40); halo(LAMP.x, LAMP.y, LAMP.z + 0.9, 3.4, WARM, 0.75 * k * fl); halo(LAMP.x, LAMP.y, LAMP.z + 0.9, 1.4, WARM, 0.6 * k * fl); ROOMS.forEach(([x, y], i) => halo(NEST.x + x, y + 0.2, NEST.z + 0.15, 1.7, roomC[i], 0.3 * k)); for (const p of pots) halo(p.x + Math.sin(p.ry) * (p.r + 0.6), p.y + p.h * 0.5, p.z + Math.cos(p.ry) * (p.r + 0.6), 2.1, WARM, 0.34 * k);
      const gk = smoothstep(0.5, 1, k); for (const g of gloworms) { at(g.root, 0, 0.25, -0.62); const q = gk * (0.75 + 0.25 * Math.sin(t * 1.6 + g.i * 2)); halo(wp.x, wp.y, wp.z, 1.7, LIME, 0.5 * q); halo(wp.x, wp.y, wp.z, 0.5, LIME, 0.8 * q); }
      if (gk > 0) for (const a of ants) { if (a.root.scale.x < 0.5) continue; at(a.root, 0, 1.25, 0.75); halo(wp.x, wp.y, wp.z, 0.42, WARM, 0.8 * gk); }
    } else if (mo.mad > 0) halo(LAMP.x, LAMP.y, LAMP.z + 0.9, 2.6, WARM, 0.6 * Math.abs(Math.sin(mo.mad * 9)));
    for (let i = 0; i < 13; i++) { const q = Math.sin(t * (0.9 + (i % 4) * 0.22) + i * 2.4); if (q > 0.55) { const a = i * 2.4, r = 0.35 + (i % 3) * 0.2; halo(PUD.x + Math.cos(a) * PUD.rx * r, PUD.y + 0.2 + level, PUD.z + Math.sin(a) * PUD.rz * r, 0.34, ICE, (q - 0.55) * 2 * (isNight ? 0.7 : 1)); } } // the light on the puddle
    for (let i = 0; i < 12; i++) { const a = i * 2.4 + 0.3, r = [1.14, 2.04, 3.0][i % 3], q = Math.sin(t * 1.3 + i * 1.9); if (q > 0.3) halo(WEB.x + Math.cos(a) * r, WEB.y + Math.sin(a) * r, WEB.z + 0.1, 0.26, ICE, (q - 0.3) * dewK * 1.4); }
    if (!isNight) for (let i = 0; i < 12; i++) { const y = ((t * 0.25 + i * 1.9) % 11) + 1; halo(-13 + ((i * 7.3) % 27) + Math.sin(t * 0.4 + i) * 1.2, y, -3 + ((i * 3.7) % 8), 0.17, SOFT, 0.55 * arc(y / 12)); }
    if (disco > 0) { tint.setHSL((t * 0.9) % 1, 0.75, 0.68); roomMat.color.copy(ROOMC).lerp(tint, disco * 0.8); ROOMS.forEach(([x, y], i) => halo(NEST.x + x + Math.sin(t * 6 + i) * 0.7, y + Math.cos(t * 5 + i) * 0.3, NEST.z + 0.2, 1.1, roomC[(i + Math.floor(t * 5)) % 5], disco * 0.7)); }
  }

  // ---------------------------------------------------------- taps: round targets hung on things; small ones win over big ones
  const items = [], fixed = (x, y, z) => ({ getWorldPosition: (v) => v.set(x, y, z) }), item = (name, o, x, y, z, r, act, pri = 0, on = null) => items.push({ name, o, x, y, z, r, act, pri, on });
  for (const a of ants) item('bg_ants', a.root, 0, 0.8, 0, 0.95, antics, 3, () => a.root.scale.x > 0.3); for (const [x, y, w] of ROOMS) item('bg_nest', fixed(NEST.x + x, y, NEST.z), 0, 0, 0, w + 0.35, nestParty, 1); item('bg_nest', fixed(NEST.x, 2, NEST.z - 1), 0, 0, 0, 3.8, nestParty, 0);
  item('bg_caterpillar', face, 0, 0, 0, 1.1, wellington, 5, () => face.scale.x > 0.3); for (let i = 1; i < NS; i += 2) item('bg_caterpillar', bodySeg[i], 0, 0, 0, 0.9, wellington, 4, () => bodySeg[i].scale.x > 0.3); item('bg_caterpillar', bag, 0, -1.2, 0, 1.4, wellington, 5, () => bag.scale.x > 0.5); item('bg_caterpillar', fly, 0, 0, 0, 1.5, wellington, 6, () => fly.scale.x > 0.4); item('bg_caterpillar', fixed(13.4, 2.3, 4.6), 0, 0, 0, 1.8, wellington, 1);
  item('bg_beetle', hTor, 0, 0.3, 0, 1.7, heave, 4); item('bg_beetle', bar, 0, 0, 0, 1.7, heave, 3); item('bg_snail', horace, 0, 0.9, 0, 1.5, toot, 4); item('bg_ladybird', dora, 0, 0.6, 0, 1.3, () => (race.on ? hs.toot || toot() : unbutton()), 4);
  item('bg_spider', plink, 0, 0, 0, 1.15, harp, 6); item('bg_spider', fixed(WEB.x, WEB.y, WEB.z), 0, 0, 0, 3.1, null, 0); for (const m of band) item('bg_band', m.root, 0, 1.1, 0, 1.15, () => reel(), 4);
  for (const p of pots) item('bg_town', fixed(p.x, p.y + p.h * 0.5, p.z), 0, 0, 0, p.r * 1.2, bowl, 1); item('bg_town', fixed(pots[2].x, pots[2].y + 7, pots[2].z), 0, 0, 0, 1.9, bowl, 1); for (const w of folk) item('bg_town', w.root, 0, 0.4, 0, 1.0, bowl, 3); for (const w of skaters) item('bg_skaters', w.root, 0, 0.4, 0, 1.25, skate, 4);
  for (const b of bees) item('bg_hive', b.root, 0, 0, 0, 0.85, swarm, 5, () => b.root.scale.x > 0.3); item('bg_hive', fixed(HIVE.x, HIVE.y + 1.4, HIVE.z), 0, 0, 0, 2.0, swarm, 1); item('bg_hive', fixed(HIVE.x, HIVE.y + 4.4, HIVE.z), 0, 0, 0, 1.8, swarm, 1); item('bg_dragonfly', drag, 0, 0.1, -0.7, 1.5, zip, 6);
  item('bg_hedgehog', fixed(HOG.x, 6, HOG.z + 8), 0, 0, 0, 10, sneeze, 0); item('bg_worm', wSeg[3], 0, 0.2, 0, 1.2, () => { worm.t = Math.min(worm.t, 1.4); audio.play('bg_giggle', wormO.position, 1, 0.8); emit(8, worm.x + 0.5, 3.6, worm.z, { color: ['#aee4fa', '#ffffff'], speed: 0.5, up: 3.4, size: 0.12, life: 0.8 }); }, 5, () => worm.t < worm.len * 0.9);
  item('bg_race', fixed(PUD.x + TRACK.rx, 2.9, PUD.z), 0, 0, 0, 1.7, cup, 3); item('bg_race', rollo.root, 0, 0.5, 0, 0.95, cup, 4); item('bg_race', sox, 0, 0.9, 0, 1.0, cup, 4); item('bg_tap', fixed(SPOUT.x, 11.8, SPOUT.z - 0.4), 0, 0, 0, 1.7, gush, 1); item('bg_tap', fixed(SPOUT.x, 7, -7.6), 0, 0, 0, 1.6, gush, 0); item('bg_tap', fixed(SPOUT.x, 3.5, -7.6), 0, 0, 0, 1.5, gush, 0);
  for (const f of flowers) item('bg_flower', f.head, 0, 0.3, 0, f.kind === 'sun' ? 3.6 : 2.4 * f.s, () => bloom(f), 0); item('bg_picnic', cherry, 0, 0, 0, 1.0, pickNick, 3); item('bg_picnic', fixed(22.6, 2.2, 3.4), 0, 0, 0, 1.9, pickNick, 1); item('bg_picnic', fixed(19, 0.5, 1.6), 0, 0, 0, 1.7, pickNick, 2);
  item('bg_toadstool', fixed(STAGE.x, 2.6, STAGE.z), 0, 0, 0, 3.0, () => spores(STAGE.x, SY - 0.2, STAGE.z + 1, ['#b48aff', '#ffe9a8', '#e0d0ff']), 0); item('bg_toadstool', fixed(9.4, 1.7, -5.6), 0, 0, 0, 1.2, () => spores(9.4, 2.2, -5.6, ['#ffb43c', '#fff6d8']), 1); item('bg_toadstool', fixed(16.6, 2.4, -5.2), 0, 0, 0, 1.3, () => spores(16.6, 3, -5.2, ['#ffb43c', '#fff6d8']), 1); item('bg_toadstool', fixed(-17.4, 4.7, -14), 0, 0, 0, 2.2, () => spores(-17.4, 5.2, -14, ['#4ec0b8', '#fff6d8']), 0); item('bg_toadstool', fixed(-20.6, 2, 10), 0, 0, 0, 1.7, () => spores(-20.6, 2.8, 10, ['#ff8a6a', '#fff6d8']), 0);
  for (const b of berries) if (b !== berries[0]) item('bg_strawberry', b.o, 0, -1, 0, 1.15, () => jiggle(b), 3); item('bg_strawberry', fixed(17, 2.4, 4.8), 0, 0, 0, 1.7, () => { jiggle(berries[1]); berries[2].swing = 0.35; }, 0); item('bg_lamp', fixed(LAMP.x, LAMP.y, LAMP.z), 0, 0, 0, 1.9, mothball, 2); for (const m of moths) item('bg_lamp', m.root, 0, 0, 0, 0.8, mothball, 3);
  item('bg_fireflies', fixed(SPELLAT.x, SPELLAT.y, SPELLAT.z), 0, 0, 0, 3.6, spell, 7, () => lampK > 0.6 && ff.t > 3 && ff.t < 13); item('bg_can', fixed(CAN.x, CAN.y + 5.5, CAN.z), 0, 0, 0, 7, canCan, 0); item('bg_can', fixed(CAN.x + 15.5, CAN.y + 14, CAN.z), 0, 0, 0, 3.4, canCan, 0);
  const ray = new THREE.Raycaster();
  function find(px, py) {
    camera.updateMatrixWorld(); ray.setFromCamera({ x: (px / window.innerWidth) * 2 - 1, y: 1 - (py / window.innerHeight) * 2 }, camera); rig.updateMatrixWorld();
    const O = ray.ray.origin, Q = ray.ray.direction, wall = ray.intersectObjects([land, solidMesh, water.m], false)[0], perPx = (2 * Math.tan((camera.fov * RAD) / 2)) / window.innerHeight; let best = null, score = 1e9;
    for (const it of items) { if (it.on && !it.on()) continue; if (it.x || it.y || it.z) it.o.localToWorld(wp.set(it.x, it.y, it.z)); else it.o.getWorldPosition(wp); wp.sub(O); const a = wp.dot(Q); if (a < 1) continue; const off = Math.sqrt(Math.max(0, wp.lengthSq() - a * a)), r = Math.max(it.r, a * perPx * 24); if (off > r || (wall && a - it.r * 1.4 - 0.6 > wall.distance)) continue; const s = a - it.pri + (off / r) * 3; if (s < score) { score = s; best = it; } }
    return { best, wall };
  }
  function tap(px, py) {
    const { best, wall } = find(px, py); ctx.touched();
    if (best) { if (best.act) best.act(); else { ray.ray.at((WEB.z - ray.ray.origin.z) / (ray.ray.direction.z || 1e-6), wq); strum(wq.x, wq.y); } return best.name; }
    if (wall) { const p = wall.point; if (wall.object === water.m) { splash(p.x, p.z); return 'bg_puddle'; } if (Math.hypot(p.x, p.z) > 27) { sneeze(); return 'bg_hedgehog'; } if (pud(p.x, p.z) < 1.2) { splash(p.x, p.z); return 'bg_puddle'; } worming(p.x, p.z); return 'bg_worm'; }
    sunDisc.getWorldPosition(wp).project(camera); if (sunDisc.visible && wp.z < 1 && Math.hypot(((wp.x + 1) / 2) * window.innerWidth - px, ((1 - wp.y) / 2) * window.innerHeight - py) < 60) { cycleTime(); return 'sun'; }
    shower(); return 'bg_rain';
  }

  // ---------------------------------------------------------- sounds, all made up here
  const N = (n) => 440 * Math.pow(2, (n - 69) / 12), many = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
  const pluck = (s, a, n, v = 0.5, d = 0.6) => { s.tone({ at: a, dur: d, type: 'triangle', f: N(n), vol: v, attack: 0.003 }); s.tone({ at: a, dur: d * 0.45, f: N(n + 12), vol: v * 0.35, attack: 0.002 }); };
  const saw = (s, a, n, d, v, low = 2400) => { s.tone({ at: a, dur: d + 0.03, type: 'sawtooth', f: [[0, N(n) * 0.98], [0.03, N(n)]], low, vib: [6.5, N(n) * 0.007], vol: v, env: [[0.02, 1], [d * 0.7, 0.75], [d + 0.02, 0]] }); s.tone({ at: a, dur: d + 0.03, type: 'triangle', f: N(n), vol: v * 0.6, env: [[0.02, 1], [d + 0.02, 0]] }); };
  const reed = (s, a, n, d, v) => { for (const [m, q] of [[1, 1], [1.007, 0.6], [2, 0.25]]) s.tone({ at: a, dur: d + 0.03, type: 'square', f: N(n) * m, low: 1500, vol: v * q, env: [[0.02, 1], [d * 0.8, 0.8], [d + 0.02, 0]] }); };
  const voice = (s, a, d, pts, v, low = 1800) => { for (const [m, q] of [[1, 1], [2.01, 0.4]]) s.tone({ at: a, dur: d, type: 'sawtooth', f: pts.map(([x, f]) => [x, f * m]), low, vol: v * q, env: [[0.03, 1], [d * 0.65, 0.8], [d, 0]] }); };
  const drum = (s, a, v = 0.5, f = 150) => s.tone({ at: a, dur: 0.16, f: [[0, f], [0.14, f * 0.45]], vol: v, attack: 0.002 }), tick = (s, a, v = 0.2, f = 5000) => s.noise({ at: a, dur: 0.04, type: 'highpass', f, vol: v, attack: 0.001 });
  const drops = (s, a, b, n, lo = 500, hi = 1500, v = 0.3) => many(n, (i, r) => { const f = lo + Math.random() * (hi - lo); s.tone({ at: a + r * (b - a), dur: 0.08, f: [[0, f], [0.07, f * 1.8]], vol: v }); });
  const bell = (s, a, n, v, d = 1.1) => [[1, 1], [2.76, 0.35], [5.4, 0.14]].forEach(([m, q]) => s.tone({ at: a, dur: d / Math.sqrt(m), f: N(n) * m, vol: v * q, attack: 0.002 }));
  const SOUNDS = {
    bg_day: [15, 0.085, 0, (s) => { // a warm breeze, bees passing, small birds a long way up
      s.noise({ dur: 15, f: [[0, 700], [5, 1100], [10, 650], [15, 700]], q: 0.5, vol: 0.34, env: [[0, 0.7], [5, 1], [10, 0.6], [15, 0.7]] }); for (const [a, f] of [[1, 196], [6.4, 233], [10.8, 208]]) s.tone({ at: a, dur: 3, type: 'sawtooth', f: [[0, f], [1.5, f * 1.09], [2.9, f * 0.94]], low: 700, vib: [23, 6], vol: 0.12, env: [[1.4, 1], [2.95, 0]] });
      for (const [a, n] of [[2.2, 96], [2.42, 99], [2.6, 96], [7.7, 101], [7.86, 98], [8.02, 101], [12.6, 94], [12.85, 97]]) s.tone({ at: a, dur: 0.12, f: [[0, N(n)], [0.05, N(n + 2)], [0.11, N(n - 1)]], vol: 0.1 }); }],
    bg_night: [14, 0.085, 0, (s) => { // crickets in two parts, and a frog who only knows one word
      for (let a = 0.3; a < 13; a += 0.9) many(4, (i) => { s.tone({ at: a + i * 0.05, dur: 0.035, f: 4150, vol: 0.3 }); if (Math.floor(a / 0.9) % 3) s.tone({ at: a + 0.42 + i * 0.055, dur: 0.035, f: 3500, vol: 0.18 }); }); s.noise({ dur: 14, type: 'lowpass', f: 420, vol: 0.32, env: [[0, 0.8], [6, 1], [14, 0.8]] }); for (const a of [3.2, 9.8]) s.tone({ at: a, dur: 0.4, type: 'sawtooth', f: [[0, 150], [0.38, 210]], low: 620, vib: [34, 30], vol: 0.2, env: [[0.06, 1], [0.39, 0]] }); }],
    bg_hup: [3.4, 0.45, 0, (s) => { [0, 0.42, 0.84, 1.26, 1.68].forEach((a, i) => { many(3, (k) => voice(s, a + k * 0.018, 0.17, [[0, 420 + k * 70 + i * 25], [0.07, 620 + k * 80 + i * 25], [0.16, 480 + k * 60]], 0.3, 2400)); drum(s, a, 0.4, 190); }); [72, 76, 79, 84].forEach((n) => many(3, (k) => voice(s, 2.15 + k * 0.02, 0.7, [[0, N(n) * 0.9], [0.1, N(n)], [0.68, N(n) * 0.96]], 0.09, 2600))); }],
    bg_disco: [5.6, 0.42, 0, (s) => { const T = 0.42; for (let b = 0; b < 12; b++) { drum(s, b * T, 0.7, 130); tick(s, (b + 0.5) * T, 0.3); const r = [40, 40, 45, 43][Math.floor(b / 3)]; [0, 12].forEach((o, i) => s.tone({ at: (b + i * 0.5) * T, dur: 0.16, type: 'sawtooth', f: N(r + o), low: 700, vol: 0.4 })); } [76, 79, 83, null, 81, 79, 76, 74, null, 76, 74, 71, 76, null, 79, 81, 83, 86, 83, 81, 79, null, 88].forEach((n, i) => { if (n) reed(s, i * T * 0.5, n, 0.15, 0.13); }); }],
    bg_munch: [0.5, 0.3, 0.1, (s) => [0, 0.13, 0.26].forEach((a) => { s.noise({ at: a, dur: 0.07, f: 1900 + Math.random() * 900, q: 1.4, vol: 0.8, attack: 0.002 }); s.tone({ at: a, dur: 0.05, f: 340, vol: 0.2 }); })],
    bg_gulp: [1.3, 0.45, 0.04, (s) => { many(7, (i) => s.noise({ at: i * 0.09, dur: 0.06, f: 1700 + (i % 2) * 900, q: 1.5, vol: 0.7, attack: 0.002 })); s.tone({ at: 0.75, dur: 0.3, f: [[0, 260], [0.14, 130], [0.28, 420]], vol: 0.8 }); }],
    bg_burp: [0.8, 0.35, 0.05, (s) => { s.tone({ dur: 0.5, type: 'sawtooth', f: [[0, 120], [0.2, 165], [0.48, 95]], low: 620, vib: [31, 26], vol: 0.8, env: [[0.04, 1], [0.35, 0.8], [0.49, 0]] }); s.tone({ at: 0.58, dur: 0.16, f: [[0, 700], [0.14, 1000]], vol: 0.25 }); }],
    bg_yawn: [1.6, 0.35, 0.03, (s) => voice(s, 0, 1.4, [[0, 260], [0.5, 460], [1.35, 190]], 0.6, 1100)],
    bg_giggle: [1, 0.35, 0.06, (s) => many(6, (i) => voice(s, i * 0.14, 0.11, [[0, 520 + (i % 3) * 70], [0.05, 720 + (i % 2) * 80], [0.1, 480]], 0.5 * (1 - i * 0.09), 2600))],
    bg_flutter: [1.6, 0.36, 0.03, (s) => { many(12, (i) => s.noise({ at: i * 0.075, dur: 0.07, type: 'lowpass', f: 900, vol: 0.5 })); [79, 83, 86, 91, 88, 91].forEach((n, i) => pluck(s, 0.1 + i * 0.13, n, 0.3, 0.6)); }],
    bg_ta: [2.4, 0.42, 0, (s) => { s.noise({ dur: 0.1, f: 1500, vol: 0.7, attack: 0.001 }); [[0.1, 67], [0.26, 67], [0.4, 72], [0.62, 76]].forEach(([a, n]) => reed(s, a, n, 0.12, 0.28)); [72, 76, 79, 84].forEach((n) => reed(s, 0.88, n, 0.8, 0.14)); many(12, (i, r) => s.tone({ at: 0.9 + r * 1.2, dur: 0.2, f: 2300 + Math.random() * 2600, vol: 0.09 })); }],
    bg_heave: [3.6, 0.45, 0.02, (s) => { voice(s, 0, 0.5, [[0, 150], [0.4, 250], [0.49, 230]], 0.6, 900); s.tone({ at: 0.5, dur: 1.0, f: [[0, 340], [0.95, 1500]], vib: [9, 40], vol: 0.35, env: [[0.05, 1], [0.99, 0.2]] }); s.tone({ at: 1.5, dur: 1.05, f: [[0, 1500], [1, 330]], vib: [9, 40], vol: 0.35, env: [[0.05, 0.7], [1.04, 0.6]] }); drum(s, 2.6, 0.9, 170); s.tone({ at: 2.6, dur: 0.5, type: 'triangle', f: 220, vib: [22, 24], vol: 0.4 }); [67, 71, 74, 79].forEach((n) => reed(s, 2.85, n, 0.5, 0.16)); }],
    bg_thump: [0.4, 0.4, 0.08, (s) => { drum(s, 0, 1, 120); s.noise({ dur: 0.16, type: 'lowpass', f: 700, vol: 0.5 }); }],
    bg_toot: [1.6, 0.4, 0.05, (s) => { s.noise({ dur: 0.3, f: [[0, 500], [0.28, 2200]], q: 1, vol: 0.4 }); s.tone({ at: 0.18, dur: 0.95, type: 'sawtooth', f: [[0, 380], [0.1, 545], [0.75, 555], [0.94, 400]], low: 2300, vib: [27, 34], vol: 0.7, env: [[0.03, 1], [0.8, 0.85], [0.94, 0]] }); s.tone({ at: 1.16, dur: 0.34, f: [[0, 700], [0.32, 260]], vol: 0.3 }); }],
    bg_buttons: [2.6, 0.42, 0.03, (s) => { many(6, (i) => { s.tone({ at: i * 0.09, dur: 0.09, f: [[0, 500 + i * 110], [0.08, 1200 + i * 150]], vol: 0.7, attack: 0.001 }); }); many(10, (i) => { s.tone({ at: 0.85 + i * 0.1 + Math.random() * 0.05, dur: 0.07, type: 'triangle', f: 1250 + Math.random() * 900, vol: 0.4 * (1 - i / 14), attack: 0.001 }); }); [76, 79, 81, 84, 88, 91].forEach((n, i) => pluck(s, 1.9 + i * 0.07, n, 0.3, 0.3)); }],
    bg_pluck: [1.8, 0.45, 0, (s) => { s.tone({ dur: 1.7, type: 'triangle', f: N(67), vol: 0.7, attack: 0.003 }); s.tone({ dur: 0.9, f: N(79), vol: 0.3, attack: 0.002 }); s.tone({ dur: 0.4, f: N(86), vol: 0.14, attack: 0.002 }); s.noise({ dur: 0.02, f: 2400, vol: 0.2, attack: 0.001 }); }],
    bg_harp: [5.4, 0.42, 0, (s) => { // Dew on a Tuesday, for eight legs
      const run = [55, 62, 67, 71, 74, 79, 83, 86]; run.forEach((n, i) => pluck(s, i * 0.09, n, 0.4, 1.3)); [[1.0, 79], [1.3, 83], [1.45, 81], [1.75, 78], [2.05, 74], [2.35, 76], [2.5, 79], [2.8, 86], [3.25, 83], [3.4, 81], [3.55, 79]].forEach(([a, n]) => pluck(s, a, n, 0.5, 0.9)); [[1.0, 55], [1.3, 62], [1.75, 50], [2.05, 57], [2.5, 48], [2.8, 55], [3.25, 50], [3.55, 57]].forEach(([a, n]) => pluck(s, a, n, 0.3, 0.9)); [55, 62, 67, 71, 74, 79, 83, 91].forEach((n, i) => pluck(s, 3.95 + i * 0.05, n, 0.4, 1.3)); }],
    bg_reel: [9.4, 0.45, 0, (s) => { // The Itchy Knees' Scratching Reel. 150 beats a minute, eight bars, no scratching on the drums
      const B = 0.4, Q = B / 2, tune = [74, 78, 81, 78, 83, 81, 78, 76, 74, null, 71, 74, 76, null, 76, 78, 79, 78, 76, 74, 73, 76, 79, 83, 81, null, 78, 81, 74, null, 74, null, 86, 85, 83, 81, 83, 78, null, 78, 79, 83, 81, 79, 76, null, 73, 76]; tune.slice(0, 44).forEach((n, i) => { if (n) saw(s, i * Q * 0.98, n, Q * 0.8, 0.2); }); [62, 66, 69, 74].forEach((n) => saw(s, 44 * Q * 0.98, n + 12, 0.42, 0.13));
      const root = [38, 43, 45, 38, 38, 43, 45, 38]; for (let b = 0; b < 22; b++) { const a = b * B * 0.98; pluck(s, a, root[(b >> 2) % 8] + (b % 2 ? 7 : 0) + 12, 0.6, 0.3); drum(s, a, b % 2 ? 0.2 : 0.5, 160); s.tone({ at: a + Q, dur: 0.05, f: 900, vol: 0.18, attack: 0.001 }); tick(s, a + Q, 0.12); if (b % 4 === 3) s.tone({ at: a + Q * 1.5, dur: 0.05, f: 1150, vol: 0.18, attack: 0.001 }); } }],
    bg_bowl: [3.6, 0.42, 0.03, (s) => { s.noise({ dur: 1.0, type: 'lowpass', f: [[0, 200], [0.9, 620]], vol: 0.8, flutter: [17, 0.5], env: [[0.7, 1], [0.99, 0]] }); many(9, (i) => { const a = 1 + i * 0.11 + Math.random() * 0.05; s.tone({ at: a, dur: 0.3, f: 640 + Math.random() * 520, vol: 0.4 * (1 - i / 13), attack: 0.001 }); s.tone({ at: a, dur: 0.1, f: 1700 + Math.random() * 800, vol: 0.2, attack: 0.001 }); }); [0, 0.2, 0.4].forEach((a, i) => voice(s, 2.4 + a, 0.17, [[0, 560 + i * 90], [0.07, 800 + i * 90], [0.16, 600]], 0.35, 2500)); }],
    bg_waltz: [6.4, 0.4, 0, (s) => { // for three pairs of very small skates
      const T = 0.3; [[0, 76], [1, 79], [2, 84], [3, 83], [5, 79], [6, 77], [7, 81], [8, 86], [9, 84], [11, 81], [12, 79], [13, 76], [14, 79], [15, 74], [16, 77], [17, 71], [18, 72]].forEach(([b, n]) => { s.tone({ at: b * T, dur: b === 18 ? 0.9 : 0.42, f: N(n), vib: [5, 5], vol: 0.45, env: [[0.03, 1], [0.38, 0.1]] }); bell(s, b * T, n + 12, 0.1, 0.5); }); [48, 53, 55, 48, 53, 55, 48].forEach((r, b) => { pluck(s, b * 3 * T, r, 0.5, 0.4); if (b < 6) for (const k of [1, 2]) [12, 16, 19].forEach((q) => pluck(s, (b * 3 + k) * T, r + q, 0.12, 0.2)); }); }],
    bg_buzz: [5, 0.34, 0.03, (s) => { [196, 247, 294, 392].forEach((f, i) => s.tone({ at: i * 0.12, dur: 4.4, type: 'sawtooth', f: [[0, f], [0.6, f * 1.26], [1.4, f], [2.2, f * 1.33], [3.2, f * 1.12], [4.3, f]], low: 1100, vib: [27, 7], vol: 0.22, env: [[0.3, 1], [3.6, 0.8], [4.35, 0]] })); }],
    bg_zip: [2.5, 0.38, 0.04, (s) => { s.tone({ dur: 2.3, type: 'sawtooth', f: [[0, 130], [0.6, 260], [1.15, 150], [1.6, 300], [2.25, 120]], low: 1200, vib: [38, 20], vol: 0.5, env: [[0.15, 1], [1.8, 0.8], [2.28, 0]] }); s.noise({ at: 0.85, dur: 0.6, f: [[0, 1200], [0.3, 3000], [0.58, 1200]], q: 0.7, vol: 0.6, env: [[0.2, 1], [0.58, 0]] }); drops(s, 1.2, 1.7, 6); }],
    bg_sneeze: [7, 0.6, 0, (s) => { [[1.4, 0.35], [2.0, 0.45]].forEach(([a, d]) => s.noise({ at: a, dur: d, f: [[0, 500], [d, 1300]], q: 1.4, vol: 0.5, env: [[d * 0.7, 1], [d, 0]] })); voice(s, 2.5, 0.5, [[0, 120], [0.45, 260]], 0.5, 800); s.noise({ at: 3.0, dur: 1.4, type: 'lowpass', f: [[0, 3200], [0.4, 1100], [1.35, 260]], vol: 1, env: [[0.03, 1], [0.35, 0.8], [1.38, 0]] }); voice(s, 3.0, 0.5, [[0, 300], [0.12, 210], [0.48, 90]], 0.8, 1300); s.noise({ at: 3.4, dur: 2.6, f: [[0, 1100], [1, 600], [2.5, 350]], q: 0.7, vol: 0.45, env: [[0.4, 1], [2.55, 0]] }); voice(s, 5.6, 0.9, [[0, 95], [0.4, 125], [0.85, 80]], 0.35, 420); }],
    bg_pop: [0.8, 0.4, 0.06, (s) => { s.noise({ dur: 0.25, type: 'lowpass', f: 800, vol: 0.6, flutter: [24, 0.6] }); s.tone({ at: 0.2, dur: 0.12, f: [[0, 260], [0.1, 780]], vol: 0.9, attack: 0.002 }); drops(s, 0.32, 0.7, 5, 500, 1100, 0.35); }],
    bg_rain: [12, 0.5, 0, (s) => { s.noise({ dur: 2, type: 'lowpass', f: 120, vol: 0.7, env: [[0.3, 0.9], [0.8, 0.4], [1.95, 0]] }); s.noise({ at: 0.4, dur: 11.2, f: 1700, q: 0.4, vol: 0.26, env: [[1.4, 1], [8.6, 0.9], [11.1, 0]] }); many(74, (i, r) => { const a = 0.6 + r * 10.2, f = 260 + Math.random() * 620; s.tone({ at: a, dur: 0.13, f: [[0, f], [0.1, f * 2]], vol: 0.36 }); s.noise({ at: a, dur: 0.05, type: 'lowpass', f: 1500, vol: 0.2 }); }); }],
    bg_after: [2.6, 0.36, 0, (s) => { [60, 64, 67, 71, 74, 79, 83].forEach((n, i) => bell(s, i * 0.13, n + 12, 0.3, 1.3)); drops(s, 0.4, 2.2, 6, 700, 1500, 0.16); }],
    bg_drip: [0.6, 0.4, 0.06, (s) => { s.tone({ dur: 0.18, f: [[0, 520], [0.13, 1350]], vol: 0.8 }); s.tone({ at: 0.12, dur: 0.14, f: [[0, 760], [0.12, 1700]], vol: 0.35 }); s.noise({ dur: 0.06, type: 'lowpass', f: 1300, vol: 0.3 }); }],
    bg_gush: [4.3, 0.5, 0.02, (s) => { s.tone({ dur: 0.4, type: 'sawtooth', f: [[0, 700], [0.2, 1150], [0.38, 820]], low: 2400, vol: 0.22 }); s.noise({ at: 0.35, dur: 3.8, f: [[0, 700], [0.5, 1700], [3, 1500], [3.7, 600]], q: 0.5, vol: 0.9, env: [[0.3, 1], [2.9, 0.9], [3.75, 0]] }); s.noise({ at: 0.35, dur: 3.6, type: 'lowpass', f: 380, vol: 0.7, env: [[0.3, 1], [2.9, 0.8], [3.5, 0]] }); drops(s, 0.7, 4, 26, 260, 900); }],
    bg_flower: [1.6, 0.42, 0, (s) => { bell(s, 0, 72, 0.6, 1.4); bell(s, 0.09, 79, 0.35, 1.2); s.noise({ dur: 0.5, f: 4200, q: 0.8, vol: 0.18, attack: 0.08 }); }],
    bg_splash: [0.9, 0.5, 0.08, (s) => { s.noise({ dur: 0.6, f: [[0, 2300], [0.55, 700]], q: 0.6, vol: 0.9 }); s.tone({ dur: 0.18, f: [[0, 210], [0.16, 560]], vol: 0.7 }); drops(s, 0.15, 0.7, 7); }],
    bg_boing: [2.4, 0.4, 0.03, (s) => [0, 0.72, 1.3, 1.74, 2.04].forEach((a, i) => s.tone({ at: a, dur: 0.34 - i * 0.04, type: 'triangle', f: [[0, 230 + i * 40], [0.08, 520 + i * 60], [0.3 - i * 0.04, 300 + i * 40]], vib: [19, 30], vol: 0.7 * (1 - i * 0.15) }))],
    bg_puff: [1.4, 0.4, 0.08, (s) => { s.tone({ dur: 0.35, type: 'triangle', f: [[0, 150], [0.08, 300], [0.33, 170]], vib: [15, 30], vol: 0.8 }); s.noise({ at: 0.05, dur: 0.6, type: 'lowpass', f: [[0, 1700], [0.55, 400]], vol: 0.6 }); many(8, (i, r) => s.tone({ at: 0.25 + r, dur: 0.12, f: 2000 + Math.random() * 1800, vol: 0.1 })); }],
    bg_berry: [1.1, 0.4, 0.06, (s) => { s.tone({ dur: 0.9, f: [[0, 330], [0.12, 520], [0.88, 390]], vib: [11, 60], vol: 0.7 }); s.tone({ at: 0.04, dur: 0.4, type: 'triangle', f: N(84), vol: 0.25 }); }],
    bg_lamp: [2.4, 0.36, 0.02, (s) => { [0, 0.16, 0.42].forEach((a) => { s.tone({ at: a, dur: 0.04, f: 2100, vol: 0.6, attack: 0.001 }); s.tone({ at: a, dur: 0.12, type: 'sawtooth', f: 100, low: 900, vol: 0.4 }); }); many(16, (i) => s.noise({ at: 0.6 + i * 0.1, dur: 0.06, type: 'lowpass', f: 1300, vol: 0.55 * (1 - i / 22) })); [0.9, 1.25, 1.7].forEach((a) => s.tone({ at: a, dur: 0.09, f: 1500, vol: 0.4, attack: 0.001 })); }],
    bg_twinkle: [2.2, 0.36, 0, (s) => [79, 83, 86, 90, 88, 93, 95].forEach((n, i) => bell(s, i * 0.12, n, 0.32, 1.1))],
    bg_can: [3, 0.42, 0.02, (s) => { s.tone({ dur: 0.5, f: 180, vib: [9, 14], vol: 0.6 }); s.tone({ dur: 0.6, f: 431, vol: 0.25 }); s.noise({ at: 0.3, dur: 2.5, f: 3200, q: 0.6, vol: 0.45, env: [[0.3, 1], [2, 0.8], [2.45, 0]] }); drops(s, 0.5, 2.8, 24, 800, 2200, 0.2); }],
    bg_race: [16.6, 0.46, 0, (s) => { // The Puddle Cup Gallop
      [[0.1, 67, 0.1], [0.24, 67, 0.1], [0.38, 72, 0.2], [0.66, 76, 0.2], [0.94, 79, 0.44]].forEach(([a, n, d]) => reed(s, a, n, d, 0.3)); tick(s, 1.85, 0.8, 1500); drum(s, 1.88, 1, 260);
      const B = 60 / 168, Q = B / 2, a0 = 1.9, A = [72, 74, 76, 72, 79, null, 76, null, 77, 76, 74, 77, 81, null, 77, null, 79, 77, 76, 79, 84, null, 79, null, 81, 79, 77, 74, 72, null, 67, null], Z = [84, null, 83, 84, 81, null, 79, 81, 77, null, 76, 77, 74, null, 71, 74, 76, 79, 77, 76, 74, 77, 81, 79, 77, 74, 71, 74, 72, null, 84, null]; [...A, ...Z, ...A.slice(0, 0)].forEach((n, i) => { if (n && i * Q < 9.5) reed(s, a0 + i * Q * 0.84, n, Q * 0.62, 0.2); });
      const roots = [48, 53, 48, 55, 48, 53, 55, 48]; for (let b = 0; b < 32; b++) { const a = a0 + b * B * 0.84; const r = roots[(b >> 1) % 8]; s.tone({ at: a, dur: 0.14, type: 'triangle', f: N(r), vol: 0.6 }); [12, 16, 19].forEach((k) => s.tone({ at: a + Q * 0.84, dur: 0.07, type: 'square', f: N(r + k), low: 1300, vol: 0.08 })); drum(s, a, 0.35); tick(s, a + Q * 0.84, 0.2); }
      s.tone({ at: 11.45, dur: 0.3, f: [[0, 220], [0.28, 90]], vol: 0.8 }); many(7, (i) => voice(s, 11.7 + i * 0.13, 0.12, [[0, 260 + (i % 3) * 140], [0.11, 330 + (i % 2) * 120]], 0.3, 1500)); s.tone({ at: 12.45, dur: 0.12, f: [[0, 260], [0.1, 900]], vol: 0.9 }); [[12.95, 72, 0.12], [13.1, 72, 0.12], [13.25, 76, 0.12], [13.4, 79, 0.3], [13.75, 76, 0.12], [13.9, 79, 0.12]].forEach(([a, n, d]) => reed(s, a, n, d, 0.26)); [72, 76, 79, 84].forEach((n) => reed(s, 14.05, n, 1.1, 0.14)); many(26, (i, r) => s.noise({ at: 12.9 + r * 3, dur: 0.05, f: 1300 + Math.random() * 900, q: 1, vol: 0.32 * (1 - r * 0.6), attack: 0.002 })); }],
  };

  // ---------------------------------------------------------- lifecycle
  const ROOMC = C('#ffffff'); let frame = 0, reelIn = 26;
  const solidMesh = still(solid, solidMat, true, true); still(leafy, leafMat); still(glow, litMat); still(rooms, roomMat);
  buildSkins();
  function animate(dt, t) {
    now = t; beat += dt * beats; blink(t); poseRain(dt, t); poseAnts(dt, t); poseNest(dt, t); poseWellington(dt, t); poseHortense(dt, t); poseHorace(dt, t); poseRacers(dt, t); poseTown(dt, t); posePlink(dt, t); poseBand(dt, t); poseSkaters(dt, t); poseBees(dt, t); poseDragonfly(dt, t); poseWorm(dt, t); poseHog(dt, t); poseNightFolk(dt, t); poseFlowers(dt, t); rig.updateMatrixWorld();
  }
  const api = {
    group, presets: PRESETS,
    camera: { pos: [0, 10, 33], target: [0, 5.8, 0], minDistance: 12, maxDistance: 38, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 48, far: 200, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['bg_day', 'bg_night'],
    joins: ['bg_ants', 'bg_nest', 'bg_caterpillar', 'bg_beetle', 'bg_snail', 'bg_ladybird', 'bg_spider', 'bg_band', 'bg_town', 'bg_skaters', 'bg_hive', 'bg_dragonfly', 'bg_hedgehog', 'bg_worm', 'bg_rain', 'bg_race', 'bg_tap', 'bg_flower', 'bg_puddle', 'bg_picnic', 'bg_toadstool', 'bg_strawberry', 'bg_lamp', 'bg_fireflies', 'bg_can'],
    onLighting(cur) {
      const c = cur.colors, n = cur.nums, dim = 1 - 0.2 * wet; for (const m of [leafMat, leafSkinMat, farMat]) m.color.copy(c.leaf).multiplyScalar(dim); litMat.color.copy(c.lit); beamMat.color.copy(c.beam).multiplyScalar(1 - wet); bokehMat.color.copy(c.bokeh); waterMat.color.copy(c.water); waterMat.emissive.copy(c.sheen); cloudsMat.color.copy(c.cloud).multiplyScalar(1 - 0.35 * wet); dropMat.color.copy(c.water); fxTint.copy(c.fx); wingMat.color.copy(c.fx); webMat.color.copy(c.fx);
      lampK = n.lamp; dewK = n.dew; ringK = lerp(1, 0.55, n.lamp); ROOMC.setRGB(1, 1 - 0.1 * n.lamp, 1 - 0.28 * n.lamp); roomMat.color.copy(ROOMC); if (lampK > 0.7) skinMat.emissive.setRGB(0.012, 0.02, 0.045); else skinMat.emissive.setRGB(0, 0, 0);
    },
    onTime(name) { isNight = name === 'night'; audio.setBeds([isNight ? 'bg_night' : 'bg_day']); },
    busy: () => sched.busy(),
    tap,
    update(dt, t) {
      rightV.setFromMatrixColumn(camera.matrixWorld, 0); upV.setFromMatrixColumn(camera.matrixWorld, 1); sched.update(dt); idle.update(dt);
      if ((reelIn -= dt) < 0) { reelIn = 46 + Math.random() * 20; if (!sched.busy() && jam === 0) reel(true); }
      animate(dt, t); push(); if (frame++ % 2) water.step(t, rough); web.step(t, dt); stepSpecks(dt); stepFlat(dt); poseFlies(dt, t); poseLights(dt, t); flushHalos();
    },
    debug: { items, sched, idle, find, W, race, worm, pools, sounds: SOUNDS, acts: { antics, nestParty, wellington, heave, toot, unbutton, harp, reel, bowl, skate, swarm, zip, sneeze, shower, gush, pickNick, canCan, mothball, spell, cup, worming, bloom: (i) => bloom(flowers[i]), jiggle: () => jiggle(berries[1]) }, state: () => Object.keys(pools).map((k) => `${k}: ${pools[k].parts.length} parts, ${pools[k].mesh.geometry.attributes.position.count} corners, ${pools[k].mesh.geometry.index.count / 3} triangles`) },
    dispose() {
      sched.active.clear(); idle.active.clear(); disposeObject(group); for (const x of [softTex, bokehTex]) x.dispose(); for (const m of [landMat, solidMat, skinMat, waterMat, cloudsMat, dropMat, leafMat, leafSkinMat, farMat, litMat, roomMat, wingMat, webMat, beamMat, bowMat, trailMat, speckMat, bokehMat, haloMat]) m.dispose();
    },
  };
  animate(0, 0); push(); water.step(0, 0);
  return api;
}
// Rooms of the nest, in the plane of the cut: [x, y, half width, half height]
const ROOMS = [[-2.9, 1.25, 1.5, 0.95], [0.75, 1.2, 1.45, 0.95], [-1.3, 3.35, 1.45, 0.85], [2.0, 3.35, 1.25, 0.8], [-0.1, 5.25, 1.0, 0.62]];
const TUNNELS = [[[4.6, 0.9], [2.1, 0.95]], [[-0.8, 1.0], [-1.5, 1.0]], [[1.0, 2.0], [1.5, 2.7]], [[-2.4, 2.1], [-1.9, 2.6]], [[0.1, 3.3], [0.8, 3.3]], [[-0.9, 4.1], [-0.5, 4.7]]];
const DOOR = { x: -8.6, z: 4.6 };
