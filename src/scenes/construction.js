// A muddy building site at the bottom of an old quarry. An excavator digs a pit and fills a dump truck,
// which drives round, backs up, tips and comes back; a bulldozer clears what it tipped. There is a mixer,
// a roller, a forklift, a tower crane moving loads, a wrecking ball with a wall to knock down, a crew,
// a dog, a hut and a suspicious toilet. The star is the building in the middle: every tap adds a stage,
// from foundations to ribbon cutting, then the next tap starts a different building.
//
// Kept cheap for the panel's GPU: everything that stands still is one mesh; every ram, rope, arm and leg
// is one instanced rod mesh; wheels, track plates, bricks, cones and people are instanced; the building
// is one mesh that grows. Vehicles drive forwards along +z of their own model. World: +x right, +z to home.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, paint, jitter, mergeGeometries, makeScheduler, disposeObject, pop, TAU, TINY,
} from '../kit.js';

// Extra keys: matR,G,B (lifts the paint after dark), earth (tint of the ground), farC, cloud, pud (puddles),
// lamp (floodlight faces), beam (light in the air and on the ground), win (glow of windows), sign.
const PRESETS = {
  day: { top: '#2f8fe0', horizon: '#dfe9ea', el: 46, az: 50, sun: '#fff0d2', sunI: 2.5, disc: '#fff6d0',
    hemiSky: '#e6f0fa', hemiGround: '#c9a877', hemiI: 1.25, stars: 0, glow: 0.3,
    matR: 1, matG: 1, matB: 1, earth: '#ffffff', farC: '#ffffff', cloud: '#ffffff', pud: '#8fb9cf', lamp: 0.8, beam: 0, win: 0, winC: '#8fc4dc', sign: 1 },
  sunset: { top: '#54489c', horizon: '#ff9e55', el: 20, discEl: 7, az: -128, sun: '#ff9f58', sunI: 2.7, disc: '#ffe39a',
    hemiSky: '#f0b6b0', hemiGround: '#b06f4a', hemiI: 1.75, stars: 0.1, glow: 0.8,
    matR: 1.08, matG: 1.05, matB: 1.08, earth: '#ffe2c8', farC: '#ffd0b4', cloud: '#ffa58c', pud: '#ffa777', lamp: 1.1, beam: 0.35, win: 0.7, winC: '#ffc873', sign: 1.05 },
  night: { top: '#040822', horizon: '#232f66', el: 44, discEl: 13, az: -62, sun: '#a9bcff', sunI: 0.9, disc: '#f1efe0',
    hemiSky: '#6f7fc4', hemiGround: '#5a4a50', hemiI: 1.5, stars: 1, glow: 0.12,
    matR: 2.5, matG: 2.05, matB: 1.5, earth: '#e8c9b4', farC: '#6d78b4', cloud: '#3f4a86', pud: '#5d6fae', lamp: 1.5, beam: 1, win: 1, winC: '#ffd98a', sign: 1.15 },
};

// ---- where everything is
const BX = 0, BZ = -3.5;                       // building
const EX = -11.5, EZ = 3.6, PIT = [-15.2, 3.5]; // excavator and its pit
const CX = 5.8, CZ = -8.3, JIB_Y = 12.6;       // tower crane
const LANE_A = 7.2, LANE_B = 11.2, LOAD_X = -10.9, TIP_X = 12.5, TIP_Z = 6.55; // the truck's road
const DOZ_Z = 3.0, ROLL_Z = 3.15, MOUND_X = 7.5;
const HUT = [-8.4, -2.4], LOO = [-5.0, -1.7], TABLE = [-7.1, 0.55];
const WX = -8.6, WZ = -11, WD = [-0.64, 0.768];  // wrecker, and the way it faces
const FORK = { q: [13.7, -3.5], s: [17.2, -3.5], a: [13.7, -7.5] }; // turning place, and the two pallet places
const PIANO = [9.9, -5.6], YARD = [11.9, -8.2], IDLE_A = [9.6, -11.2], IDLE_B = [0.2, -11.6];

const STEEL = '#c3cad2', DARK = '#3a3d47', TYRE = '#2b2c33', WOOD = '#c8935a', CONC = '#b9b4aa', DIRT = '#8a5a35', GLASS = '#5fa3c4';
const ORANGE = '#f59a1b', RED = '#e2432f', GREEN = '#6fae35', BLUE = '#2f8fce', PLUM = '#8a4a9e', TEAL = '#1fa99a', CREAM = '#fff0d6', NAVY = '#31456f', MUSTARD = '#e8b62c';
const CONFETTI = ['#ff4f6d', '#ffd23c', '#4fe08a', '#4fb4ff', '#c77dff', '#ff9a3c', '#ffffff'];

// ---------------------------------------------------------------- geometry collector
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
function sink() {
  const list = [], s = { list, m: null };
  s.add = (g) => { if (s.m) g.applyMatrix4(s.m); list.push(g); return s; };
  s.at = (x = 0, y = 0, z = 0, ry = 0) => { s.m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z); return s; };
  // boxes are placed by their centre
  s.box = (c, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => { const g = prep(new THREE.BoxGeometry(w, h, d), C(c)); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry); return s.add(g.translate(x, y, z)); };
  s.cyl = (c, r1, r0, h, seg, x, y, z, axis = 'y', open = false) => { const g = prep(new THREE.CylinderGeometry(r1, r0, h, seg, 1, open), C(c)); if (axis === 'x') g.rotateZ(Math.PI / 2); if (axis === 'z') g.rotateX(Math.PI / 2); return s.add(g.translate(x, y, z)); };
  s.cone = (c, r, h, seg, x, y, z) => s.cyl(c, 0, r, h, seg, x, y, z);
  s.ball = (c, sx, sy, sz, x, y, z, d = 1) => s.add(prep(new THREE.IcosahedronGeometry(1, d), C(c)).scale(sx, sy, sz).translate(x, y, z));
  s.beam = (c, r, a, b, sides = 4, open = true) => { // bar between two points
    const d = V(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
    return s.add(prep(new THREE.CylinderGeometry(r, r, len, sides, 1, open).translate(0, len / 2, 0), C(c)).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize())).translate(...a));
  };
  // a side view, given as [forward, up] points, pulled out to width w
  s.ext = (c, pts, w, x = 0, y = 0, z = 0) => s.add(prep(new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b))), { depth: w, bevelEnabled: false }), C(c)).translate(0, 0, -w / 2).rotateY(-Math.PI / 2).translate(x, y, z));
  s.lathe = (c, pts, seg, x = 0, y = 0, z = 0) => s.add(prep(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), seg), C(c)).translate(x, y, z));
  s.done = () => mergeGeometries(list);
  return s;
}
// A cab: a side view with glass let into the sides and front. f = [bottom front, top front] of the windscreen.
function cab(s, c, pts, w, x, y, z, side, f) {
  s.ext(c, pts, w, x, y, z).ext(GLASS, side, w + 0.05, x, y, z);
  const [[z0, y0], [z1, y1]] = f, n = Math.hypot(z1 - z0, y1 - y0);
  s.box(GLASS, w * 0.8, n * 0.82, 0.05, x, y + (y0 + y1) / 2, z + (z0 + z1) / 2, Math.atan2(z1 - z0, y1 - y0));
  return s;
}
const stadium = (len, r, n = 5) => { // outline of a crawler track, standing on y = 0
  const o = [], h = len / 2 - r;
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + i / n * Math.PI; o.push([h + Math.cos(a) * r, r + Math.sin(a) * r]); }
  for (let i = 0; i <= n; i++) { const a = Math.PI / 2 + i / n * Math.PI; o.push([-h + Math.cos(a) * r, r + Math.sin(a) * r]); }
  return o;
};
// a driver for the open machines: hat, vest, arms out to the wheel
function driver(s, x, y, z, vest, hat) {
  s.cyl(vest, 0.17, 0.2, 0.46, 7, x, y + 0.25, z).ball('#d9a273', 0.16, 0.17, 0.16, x, y + 0.63, z).cyl(hat, 0.1, 0.19, 0.16, 8, x, y + 0.79, z).cyl(hat, 0.23, 0.23, 0.03, 8, x, y + 0.71, z + 0.04);
  for (const e of [-1, 1]) s.beam('#3f6fb0', 0.055, [x + e * 0.17, y + 0.4, z], [x + e * 0.1, y + 0.32, z + 0.42], 5).box('#3c4666', 0.14, 0.13, 0.42, x + e * 0.1, y + 0.03, z + 0.2);
  return s;
}
function track(s, len, r, w, x, color) {
  s.ext(TYRE, stadium(len, r), w, x);
  const n = 4, h = len / 2 - r;
  for (let i = 0; i < n; i++) s.cyl(i === 0 || i === n - 1 ? color : '#6d6f78', r * 0.62, r * 0.62, w + 0.08, 8, x, r, lerp(-h, h, i / (n - 1)), 'x');
}
const mod = (a, n) => ((a % n) + n) % n;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const swell = (k, a, b) => smoothstep(0, a, k) * smoothstep(1, b, k);
const ss = (a, b, x) => smoothstep(a, b, x);

// A road made of straight lines and arcs; at(s) gives the place and heading s metres along it.
function roadOf(...segs) {
  const parts = []; let len = 0;
  for (const q of segs) {
    const p = q.length === 4 ? { line: q, n: Math.hypot(q[2] - q[0], q[3] - q[1]) } : { arc: q, n: Math.abs(q[4] - q[3]) * q[2] }; // [x0,z0,x1,z1] or [cx,cz,r,a0,a1]
    p.from = len; len += p.n; parts.push(p);
  }
  return { len, at(s, o) {
    s = Math.min(Math.max(s, 0), len);
    let p = parts[parts.length - 1];
    for (const q of parts) if (s < q.from + q.n) { p = q; break; }
    const k = (s - p.from) / p.n;
    if (p.line) { const [a, b, c, d] = p.line; o.x = lerp(a, c, k); o.z = lerp(b, d, k); o.yaw = Math.atan2(c - a, d - b); o.bend = 0; } else {
      const [cx, cz, r, a0, a1] = p.arc, a = lerp(a0, a1, k), dir = Math.sign(a1 - a0);
      o.x = cx + Math.cos(a) * r; o.z = cz + Math.sin(a) * r; o.yaw = Math.atan2(-Math.sin(a) * dir, Math.cos(a) * dir); o.bend = -dir / r;
    }
    return o;
  } };
}

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(20261);
  const jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const sched = makeScheduler();
  const mat4 = new THREE.Matrix4(), mat4b = new THREE.Matrix4(), quat = new THREE.Quaternion(), quat2 = new THREE.Quaternion(), eul = new THREE.Euler();
  const tmp = V(), tmp2 = V(), tmp3 = V(), p1 = V(), p2 = V(), p3 = V(), ONE = V(1, 1, 1), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

  // ---------------------------------------------------------------- materials
  const lambert = (o) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...o });
  const mat = lambert(), groundMat = lambert(), farMat = lambert(), cloudMat = lambert({ fog: false }), pudMat = lambert({ emissive: '#223040' });
  const glassMat = lambert({ emissive: '#000000' });
  const lampMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const beaconMat = new THREE.MeshBasicMaterial();
  const airMat = new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const mk = (geo, m = mat, cast = true, receive = false, parent = group) => { const o = new THREE.Mesh(geo, m); o.castShadow = cast; o.receiveShadow = receive; parent.add(o); return o; };
  const inst = (geo, n, m = mat, cast = true) => { const o = new THREE.InstancedMesh(geo, m, n); o.frustumCulled = false; o.castShadow = cast; for (let i = 0; i < n; i++) o.setMatrixAt(i, ZERO); group.add(o); return o; };
  const node = (parent = group, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };

  // ---------------------------------------------------------------- particles: a fixed pool, nothing allocated while running
  const PMAX = 240;
  const pMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), PMAX);
  pMesh.frustumCulled = false; pMesh.setColorAt(0, C('#ffffff')); group.add(pMesh);
  const pool = Array.from({ length: PMAX }, () => ({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 1, st: null, col: null }));
  let pNext = 0, dim = 1;
  const style = (c, speed, up, size, life, g, drag = 0, jitter = 0.2, o = {}) => ({ c: c.map(C), speed, up, size, life, g, drag, jitter, bounce: 0, grow: 0, lit: true, ...o });
  const FX = {
    dirt: style(['#8a5a35', '#744827', '#a06c40'], 1.6, 1.8, 0.13, 0.7, 9, 0, 0.4),
    pour: style(['#8a5a35', '#744827', '#a06c40'], 0.5, 0, 0.16, 0.55, 11, 0, 0.6),
    dust: style(['#d9bf98', '#c9aa7e', '#e6d2b0'], 0.9, 0.7, 0.17, 0.9, -0.3, 1.5, 0.4),
    mud: style(['#6d4527', '#83552f', '#5a3820'], 3, 4.6, 0.14, 0.8, 12, 0, 0.2),
    smoke: style(['#8d8f96', '#a9abb0'], 0.15, 1.1, 0.12, 1.1, -0.5, 0.6, 0.06, { grow: 1 }),
    steam: style(['#ffffff', '#f2f2f2'], 0.12, 0.6, 0.07, 1, -0.3, 0.5, 0.06, { grow: 1 }),
    concrete: style(['#c9c4ba', '#b5b0a6'], 0.35, 0, 0.13, 0.5, 9, 0, 0.2, { dx: -1.7 }),
    spark: style(['#fff6c8', '#ffd25a', '#ffffff', '#9fd4ff'], 2.6, 2.4, 0.06, 0.45, 9, 0, 0.04, { lit: false }),
    brick: style(['#b5533a', '#93402c', '#d9bf98'], 3.2, 3, 0.13, 0.8, 9, 0, 0.8),
    water: style(['#a9dcf2', '#d8f2ff', '#6fb9dc'], 2, 5, 0.12, 0.9, 11, 0, 0.3),
    balls: style(CONFETTI, 1.9, 1.6, 0.18, 3.2, 8, 0.1, 0.7, { bounce: 0.74 }),
    bubble: style(['#bfefff', '#ffd3ee', '#d9ffd8', '#ffffff'], 1.1, 1.8, 0.2, 2.6, -0.5, 1, 0.4),
    party: style(CONFETTI, 4.2, 6.5, 0.13, 1.9, 4.5, 1, 0.4, { lit: false }),
    keys: style(['#ffffff', '#20222a', '#fff0d6'], 3, 5, 0.13, 1.1, 10, 0, 0.6, { bounce: 0.5 }),
    fire: style(['#fff3b0', '#ffb02e', '#ff6a3d', '#bfe8ff'], 0.9, -4, 0.22, 0.5, 0, 1, 0.4, { lit: false }),
    note: style(CONFETTI, 0.5, 1.6, 0.12, 1.5, -0.4, 0.4, 0.5, { lit: false }),
  };
  function emit(n, x, y, z, st, k = 1) {
    for (let i = 0; i < n; i++) {
      const p = pool[pNext]; pNext = (pNext + 1) % PMAX;
      const a = Math.random() * TAU, s = st.speed * k * (0.35 + Math.random() * 0.65), j = st.jitter;
      p.on = true; p.st = st; p.col = st.c[Math.floor(Math.random() * st.c.length)];
      p.x = x + (Math.random() - 0.5) * j; p.y = y + (Math.random() - 0.5) * j * 0.5; p.z = z + (Math.random() - 0.5) * j;
      p.vx = Math.cos(a) * s + (st.dx || 0); p.vz = Math.sin(a) * s; p.vy = st.up * k * (0.6 + Math.random() * 0.4);
      p.age = 0; p.life = st.life * (0.7 + Math.random() * 0.6); p.size = st.size * (0.65 + Math.random() * 0.7);
    }
  }
  const pCol = new THREE.Color();
  function stepParticles(dt) {
    let n = 0;
    for (let i = 0; i < PMAX; i++) {
      const p = pool[i];
      if (!p.on) continue;
      p.age += dt;
      if (p.age >= p.life) { p.on = false; continue; }
      const st = p.st, f = Math.exp(-st.drag * dt);
      p.vy -= st.g * dt; p.vx *= f; p.vy *= f; p.vz *= f;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (st.g > 3 && p.y < p.size * 0.6 && p.vy < 0) { if (st.bounce) { p.y = p.size * 0.6; p.vy *= -st.bounce; } else if (p.age > 0.1 && p.x > -13) p.vy = p.vx = p.vz = 0; }
      const k = p.age / p.life, s = p.size * (st.grow ? (0.6 + 2 * k) * (1 - k * k) : 1 - k * k * k);
      pMesh.setMatrixAt(n, mat4.makeScale(s, s, s).setPosition(p.x, p.y, p.z));
      pMesh.setColorAt(n, st.lit && dim < 0.99 ? pCol.copy(p.col).multiplyScalar(dim) : p.col);
      n++;
    }
    pMesh.count = n;
    if (n) { pMesh.instanceMatrix.needsUpdate = true; pMesh.instanceColor.needsUpdate = true; }
  }

  // ---------------------------------------------------------------- terrain: the site floor, and quarry benches round it
  let clouds;
  const cone1 = (c, r, h, y) => prep(new THREE.ConeGeometry(r, h, 6), C(c)).translate(0, y, 0);
  const rimAt = (r) => 9.2 + smoothstep(62, 110, r) * 1.5;
  const heightAt = (x, z) => {
    let h = (vnoise(x * 0.5, z * 0.5) - 0.5) * 0.12 * smoothstep(20, 15, Math.max(Math.abs(x), Math.abs(z) * 1.2));
    const p = Math.hypot(x - PIT[0], z - PIT[1]);
    return h - 1.5 * smoothstep(2.6, 1.0, p) + 0.22 * smoothstep(3.4, 2.7, p) * smoothstep(2.0, 2.6, p);
  };
  {
    const pos = [], col = [], put = (c, ...v) => { for (const p of v) { pos.push(p[0], p[1], p[2]); col.push(c.r, c.g, c.b); } };
    const base = C('#c99a62'), pale = C('#dcb47c'), mud = C('#9b6a41'), wet = C('#7d5233'), pit = C('#6f4629'), grass = C('#94a552'), grass2 = C('#7c9648'), strata = ['#d69a5c', '#c17f4a', '#e2b377'].map(C);
    const nearLane = (x, z) => { // how much the truck has churned it up
      if (x < -15.6 || x > 14) return 0;
      const l = Math.min(Math.abs(z - LANE_A), Math.abs(z - LANE_B));
      return smoothstep(1.5, 0.6, x > 11 ? Math.min(l, Math.abs(x - TIP_X)) : l) * (z > 4.5 && z < 13 ? 1 : 0);
    };
    const tone = (x, z) => {
      if (heightAt(x, z) < -0.4) return jit(pit, 0.09);
      const n = vnoise(x * 0.3 + 2, z * 0.3 + 7), c = (n > 0.58 ? pale : base).clone().lerp(mud, Math.max(nearLane(x, z) * 0.85, smoothstep(0.35, 0.15, n) * 0.6));
      if (Math.abs(x) < 6 && z > -8 && z < 1) c.lerp(wet, 0.18);
      return jit(c, 0.045);
    };
    const NX = 40, NZ = 38, at = (i, j) => { const x = (i / NX - 0.5) * 42, z = (j / NZ - 0.5) * 40; return [x, heightAt(x, z), z]; };
    const tri = (a, b, c) => put(tone((a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3), a, b, c);
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
      if ((i + j) % 2) { tri(a, c, d); tri(a, d, b); } else { tri(a, c, b); tri(b, c, d); }
    }
    // rings: [radius, height, kind]. Each cliff has its own wobble, so the benches wander in and out.
    const R = [[18.7, -0.09, 0], [27, -0.05, 0], [36, 0, 0], [44, 0.1, 0], [45.2, 3.0, 1], [51, 3.1, 0], [52.2, 6.1, 1], [58, 6.2, 0], [59.4, 9.2, 1], [70, 9.4, 2], [90, 10.3, 2], [125, 11, 2], [190, 9, 2], [420, 2, 2]], N = 60;
    const ring = (i, j) => {
      const a = (mod(j, N) + (i % 2) * 0.5) / N * TAU, [r0, h, ] = R[i], lvl = i < 3 ? 0 : i < 9 ? Math.floor((i - 3) / 2) + 1 : 0;
      const w = lvl ? (vnoise(Math.cos(a) * 3 + lvl * 7, Math.sin(a) * 3 + lvl * 3) - 0.4) * 9 : i >= 9 ? vnoise(Math.cos(a) * 3 + 1, Math.sin(a) * 3) * 6 : 0, r = r0 + Math.max(w, -2.5);
      return [Math.cos(a) * r, h + (i > 9 ? vnoise(Math.cos(a) * 4 + i, Math.sin(a) * 4) * 5 * (r0 > 80 ? 1 : 0) : 0), Math.sin(a) * r];
    };
    for (let i = 0; i < R.length - 1; i++) for (let j = 0; j < N; j++) {
      const a = ring(i, j), b = ring(i, j + 1), c = ring(i + 1, j), d = ring(i + 1, j + 1), kind = R[i + 1][2];
      const q = () => jit(kind === 1 ? strata[((i >> 1) + (j % 7 === 0 ? 1 : 0)) % 3] : kind === 2 ? (vnoise(a[0] * 0.05, a[2] * 0.05) > 0.5 ? grass : grass2) : i > 2 && vnoise(a[0] * 0.09, a[2] * 0.09) > 0.62 ? grass2 : vnoise(a[0] * 0.1 + 4, a[2] * 0.1) > 0.5 ? pale : base, 0.05);
      if (i % 2) { put(q(), a, b, d); put(q(), a, d, c); } else { put(q(), a, b, c); put(q(), b, d, c); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
    mk(g, groundMat, false, true);
  }

  // ---------------------------------------------------------------- everything that stands still
  const still = sink(), lamps = sink(), air = sink(), pud = sink();
  const beacons = []; // [x, y, z, colour, speed, offset, parent]

  // new tarmac under the roller, and the wheel ruts on the haul road
  still.box('#55545c', 13.2, 0.1, 2.0, -0.9, 0.05, ROLL_Z).box('#e9e4d6', 13.2, 0.13, 0.12, -0.9, 0.06, ROLL_Z - 1.02).box('#e9e4d6', 13.2, 0.13, 0.12, -0.9, 0.06, ROLL_Z + 1.02);

  // --- hoarding round three sides, painted in wide friendly bands
  {
    const H = 1.75, cols = ['#2c7f86', '#e9dcc0', '#2c7f86', '#f0a63a'], panel = (x, z, ry, i) => {
      still.at(x, 0, z, ry).box(cols[i % 4], 2.5, H, 0.08, 0, H / 2 + 0.1, 0).box('#7a5a3c', 0.12, H + 0.25, 0.12, -1.27, (H + 0.25) / 2, -0.06).box(jit('#dccba6', 0.03).getStyle(), 2.5, 0.12, 0.12, 0, H + 0.12, 0);
      if (i % 4 === 1) still.box('#2c7f86', 1.1, 0.16, 0.16, 0, 1.15, 0, 0, 0, 0.6).box('#2c7f86', 1.1, 0.16, 0.17, 0, 1.15, 0, 0, 0, -0.6);
    };
    let n = 0;
    for (let x = -18.1; x < 19; x += 2.58) panel(x, -14.6, 0, n++);
    for (let z = -13.2; z < 11; z += 2.58) { panel(-19.5, z, Math.PI / 2, n++); panel(19.5, z, -Math.PI / 2, n); }
    still.m = null;
  }

  // --- striped barriers along the front, each with a blinking lamp
  const BARS = [-13.2, -9.9, -6.6, -3.3, 3.3, 6.6, 9.9, 13.2];
  for (const x of BARS) {
    still.at(x, 0, 13.9);
    for (let i = 0; i < 6; i++) still.box(i % 2 ? '#ffffff' : RED, 0.4, 0.3, 0.07, -1 + i * 0.4, 0.78, 0);
    still.box(MUSTARD, 0.1, 0.95, 0.1, -0.95, 0.47, 0).box(MUSTARD, 0.1, 0.95, 0.1, 0.95, 0.47, 0).box(DARK, 0.16, 0.08, 0.7, -0.95, 0.05, 0).box(DARK, 0.16, 0.08, 0.7, 0.95, 0.05, 0);
    beacons.push([x + 0.95, 1.06, 13.9, '#ffb02e', 1.1, x * 0.35, null, 0.12]);
  }
  still.m = null;

  // --- floodlight towers
  const FLOODS = [[-17.4, 10.6, 2.25], [17.4, 10.4, -2.25], [-17.6, -12.8, 0.8], [17.6, -12.8, -0.8]];
  for (const [x, z, yaw] of FLOODS) {
    still.at(x, 0, z, yaw).box(MUSTARD, 1.3, 0.7, 0.9, 0, 0.55, 0).cyl(TYRE, 0.26, 0.26, 1.5, 8, 0, 0.26, 0, 'x').cyl(STEEL, 0.07, 0.11, 5.6, 6, 0, 3.6, 0).box(DARK, 1.9, 0.12, 0.14, 0, 6.35, 0);
    lamps.m = still.m;
    for (const u of [-0.62, 0, 0.62]) { still.box(DARK, 0.55, 0.45, 0.24, u, 6.55, 0.08, 0.5); lamps.box('#fff6da', 0.46, 0.36, 0.06, u, 6.49, 0.2, 0.5); }
    // the light in the air: a soft wedge that fades out, and a pool where it lands
    const g = new THREE.CylinderGeometry(0.55, 2.5, 8.5, 10, 1, true).toNonIndexed(), col = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < g.attributes.position.count; i++) if (g.attributes.position.getY(i) > 0) col.set([0.06, 0.05, 0.033], i * 3);
    g.deleteAttribute('uv'); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    air.m = still.m; air.add(g.translate(0, -4.25, 0).rotateX(-0.8).translate(0, 6.5, 0.3));
    air.m = null;
  }
  still.m = lamps.m = null;
  const glowPool = (x, z, r, c, k = 1) => {
    const g = new THREE.CircleGeometry(r, 16).toNonIndexed(), n = g.attributes.position.count, col = new Float32Array(n * 3), q = C(c).multiplyScalar(k);
    for (let i = 0; i < n; i++) if (Math.hypot(g.attributes.position.getX(i), g.attributes.position.getY(i)) < 0.01) col.set([q.r, q.g, q.b], i * 3);
    g.deleteAttribute('uv'); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    air.add(g.rotateX(-Math.PI / 2).translate(x, 0.17, z));
  };
  glowPool(-9.5, 6.4, 7, '#ffcf8a', 0.24); glowPool(10.5, 6.2, 7, '#ffcf8a', 0.26); glowPool(-11.5, -6, 6.4, '#ffd9a0', 0.24); glowPool(12.5, -6.5, 6.4, '#ffd9a0', 0.26);
  glowPool(0, 2.2, 5.4, '#ffd08a', 0.26); glowPool(0, 10, 6, '#ffbf78', 0.2); glowPool(TABLE[0], TABLE[1] + 0.4, 2.4, '#ffb050', 0.3);

  // --- puddles
  const PUDDLES = [[2.6, 9.25, 1.7, 0.75], [16.6, 9.3, 1.3, 1.0], [-17.3, -0.6, 1.1, 1.3], [-2.6, 13.2, 1.2, 0.45], [8.9, 0.2, 0.9, 0.5], [16.8, 1.0, 0.9, 0.7]];
  for (const [x, z, rx, rz] of PUDDLES) {
    const ring = (k, c, y) => { const g = prep(new THREE.CircleGeometry(1, 11), C(c)), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const r = Math.hypot(p.getX(i), p.getY(i)), q = 0.82 + 0.3 * vnoise(p.getX(i) * 1.7 + x, p.getY(i) * 1.7 + z); if (r > 0.1) p.setXY(i, p.getX(i) * q, p.getY(i) * q); } return g.rotateX(-Math.PI / 2).scale(rx * k, 1, rz * k).translate(x, y, z); };
    still.add(ring(1.22, '#7d5233', 0.075));
    pud.add(ring(1, '#ffffff', 0.1)).add(ring(0.55, '#dff0ff', 0.115));
  }

  // --- pipes, kerbs, sand and planks on the island in the middle of the haul road
  const PIPES = [-3.4, 9.2], pipeEnds = [];
  for (const [dz, dy] of [[-0.52, 0.32], [0, 0.32], [0.52, 0.32], [-0.26, 0.78], [0.26, 0.78]]) {
    const c = dy > 0.5 ? '#d9693f' : '#c8b99a';
    still.cyl(c, 0.27, 0.27, 3.4, 9, PIPES[0], dy + 0.03, PIPES[1] + dz, 'x').cyl('#2a2320', 0.2, 0.2, 3.44, 8, PIPES[0], dy + 0.03, PIPES[1] + dz, 'x');
    pipeEnds.push(V(PIPES[0] + 1.8, dy, PIPES[1] + dz));
  }
  still.box(WOOD, 0.14, 0.2, 1.7, PIPES[0] - 1, 0.1, PIPES[1]).box(WOOD, 0.14, 0.2, 1.7, PIPES[0] + 1, 0.1, PIPES[1]);
  for (let i = 0; i < 8; i++) still.box(jit('#e3d2ac', 0.08).getStyle(), 0.52, 0.2, 0.34, 6.6 + (i % 4) * 0.5 - (i > 3 ? -0.25 : 0), 0.14 + (i > 3 ? 0.2 : 0), 9.2 + (i % 2) * 0.1);
  for (let i = 0; i < 5; i++) still.box(jit(WOOD, 0.1).getStyle(), 2.6, 0.09, 0.26, -8.6 + rand() * 0.1, 0.12 + i * 0.1, 9.2 + (rand() - 0.5) * 0.12, 0, (rand() - 0.5) * 0.1);

  // --- the yard behind the crane: beams, bricks, reels
  for (let i = 0; i < 4; i++) still.box('#c4502f', 3.4, 0.06, 0.32, 12.7, 0.18 + i * 0.3, -12.8).box('#c4502f', 3.4, 0.2, 0.07, 12.7, 0.07 + i * 0.3 + 0.22, -12.8);
  const pallet = (s, x, z, c, n = 3) => { s.box(WOOD, 1.2, 0.07, 1.1, x, 0.2, z).box(WOOD, 0.12, 0.14, 1.1, x - 0.5, 0.09, z).box(WOOD, 0.12, 0.14, 1.1, x + 0.5, 0.09, z); for (let i = 0; i < n; i++) s.box(jit(c, 0.09).getStyle(), 1.08, 0.24, 0.96, x, 0.36 + i * 0.26, z); };
  pallet(still, 17.4, -6.6, '#c8643f', 4); pallet(still, 17.4, -8.2, '#8fa0ae', 3); pallet(still, 17.4, -9.9, '#e3cf9d', 4); pallet(still, 2.2, -12.3, '#c8643f', 2); pallet(still, -2.2, -12.4, '#8fa0ae', 4);
  still.cyl(WOOD, 0.75, 0.75, 0.1, 12, 15.2, 0.75, -11.5, 'z').cyl(WOOD, 0.75, 0.75, 0.1, 12, 15.2, 0.75, -12.3, 'z').cyl('#e2432f', 0.5, 0.5, 0.7, 10, 15.2, 0.75, -11.9, 'z');

  // --- excavator: tracks and spoil heap
  still.at(EX, 0.02, EZ, 0.35);
  track(still, 3.3, 0.38, 0.52, -0.92, ORANGE); track(still, 3.3, 0.38, 0.52, 0.92, ORANGE);
  still.box(DARK, 1.4, 0.34, 1.7, 0, 0.46, 0).cyl(DARK, 0.62, 0.7, 0.24, 12, 0, 0.7, 0);
  still.m = null;
  const heap = (c, r, h, x, z, seed = 1) => { const g = prep(new THREE.ConeGeometry(1, 1, 11, 3)), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = p.getX(i), b = p.getY(i) + 0.5, d = p.getZ(i), n = 0.8 + 0.42 * vnoise(a * 2.4 + seed, d * 2.4 + b * 3); p.setXYZ(i, a * n, Math.sin(b * 1.45) * 0.93 * (0.9 + 0.12 * n), d * n); } return paint(g, () => jit(c, 0.11)).scale(r, h, r).translate(x, 0, z); };
  const SPOIL = [EX - 3.0, EZ - 3.3];
  still.add(heap(DIRT, 1.5, 1.15, SPOIL[0], SPOIL[1], 4)).add(heap('#e0b878', 1.25, 0.95, 17.7, 6.1, 9));

  // --- cement mixer (parked, nose to the right)
  const MIX = [6.95, -2.2];
  still.at(MIX[0], 0, MIX[1], Math.PI / 2);
  still.box(DARK, 1.1, 0.22, 4.5, 0, 0.72, -0.1);
  cab(still, BLUE, [[1.15, 0.6], [1.15, 2.15], [1.95, 2.15], [2.3, 1.4], [2.35, 0.6]], 1.7, 0, 0, 0, [[1.3, 1.4], [1.3, 2.0], [1.85, 2.0], [2.1, 1.4]], [[2.32, 1.38], [1.97, 2.13]]);
  still.box(CREAM, 1.74, 0.16, 1.24, 0, 1.05, 1.76).box(STEEL, 1.8, 0.22, 0.14, 0, 0.62, 2.38).box('#fff3c0', 0.26, 0.2, 0.06, -0.6, 0.92, 2.36).box('#fff3c0', 0.26, 0.2, 0.06, 0.6, 0.92, 2.36);
  still.box(BLUE, 1.5, 0.8, 0.14, 0, 1.15, 0.85).beam(BLUE, 0.08, [-0.6, 0.8, -1.9], [-0.42, 2.2, -1.75]).beam(BLUE, 0.08, [0.6, 0.8, -1.9], [0.42, 2.2, -1.75]).box(BLUE, 1.7, 0.1, 1.5, 0, 0.92, -1.05);
  still.ext(STEEL, [[-2.05, 2.3], [-2.05, 1.75], [-2.35, 1.6], [-2.6, 2.35]], 0.7).box(STEEL, 0.42, 0.06, 1.25, 0, 1.12, -2.75, -0.62).box(STEEL, 0.06, 0.2, 1.25, -0.2, 1.2, -2.75, -0.62).box(STEEL, 0.06, 0.2, 1.25, 0.2, 1.2, -2.75, -0.62);
  still.m = null;
  beacons.push([MIX[0] + 1.5, 2.25, MIX[1], '#ffb02e', 1.7, 0, null, 0.14]);
  const drumTilt = node(group, MIX[0] - 0.42, 1.88, MIX[1]);
  drumTilt.rotation.set(0, -Math.PI / 2, 0); drumTilt.rotateX(-0.2); // drum axis runs along local +z, mouth towards the building
  const drum = (() => {
    const g = prep(new THREE.LatheGeometry([[0, -1.35], [0.62, -1.3], [0.98, -0.6], [0.98, 0.1], [0.44, 1.45], [0.34, 1.5]].map(([a, b]) => new THREE.Vector2(a, b)), 12, 0, TAU)).rotateX(Math.PI / 2);
    paint(g, (c) => C(mod(Math.atan2(c.y, c.x) / TAU * 3 + c.z * 0.42, 1) < 0.42 ? BLUE : CREAM));
    return mk(g, mat, true, false, drumTilt);
  })();
  drum.geometry.scale(1, 1, 1.12);
  const mixer = { v: 1.1, a: 0 };
  const CHUTE = V(MIX[0] - 3.2, 0.72, MIX[1]);

  // --- wrecker: crawler, cab and a lattice boom
  const wAt = (f, u, y, o = V()) => o.set(WX + WD[0] * f + WD[1] * u, y, WZ + WD[1] * f - WD[0] * u); // f forwards, u sideways
  const WYAW = Math.atan2(WD[0], WD[1]), BOOM_F = 6.2, BOOM_Y = 7.5, ROPE = 5.55, WALL_F = 8.25;
  still.at(WX, 0, WZ, WYAW);
  track(still, 3.2, 0.4, 0.5, -0.95, MUSTARD); track(still, 3.2, 0.4, 0.5, 0.95, MUSTARD);
  still.box(DARK, 1.5, 0.35, 1.8, 0, 0.6, 0).ext(NAVY, [[-1.9, 0.85], [-2.0, 1.2], [-1.85, 1.95], [-0.3, 2.0], [0.5, 1.5], [0.5, 0.85]], 1.8).box(MUSTARD, 1.84, 0.2, 2.3, 0, 1.0, -0.72);
  cab(still, NAVY, [[-0.3, 0.9], [-0.3, 2.5], [0.75, 2.5], [1.1, 1.7], [1.1, 0.9]], 0.85, -0.5, 0, 0, [[-0.15, 1.65], [-0.15, 2.35], [0.68, 2.35], [0.95, 1.65]], [[1.1, 1.7], [0.75, 2.5]]);
  { // boom: two side frames tied together, tapering to the tip
    const a = [0, 1.2, 0.7], b = [0, BOOM_Y, BOOM_F], n = 7, at = (k, x, y) => { const w = Math.sin(clamp01(k * 0.9 + 0.1) * Math.PI) * 0.6 + 0.4; return [x * 0.36 * w, lerp(a[1], b[1], k) + y * 0.32 * w, lerp(a[2], b[2], k) - y * 0.32 * w]; };
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (let i = 0; i < 2; i++) still.beam(MUSTARD, 0.055, at(i / 2, x, y), at((i + 1) / 2, x, y));
    for (let i = 0; i < n; i++) for (const x of [-1, 1]) still.beam(MUSTARD, 0.035, at(i / n, x, i % 2 ? 1 : -1), at((i + 1) / n, x, i % 2 ? -1 : 1), 3).beam(MUSTARD, 0.035, at((i + 0.5) / n, -1, x), at((i + 0.5) / n, 1, x), 3);
    still.cyl(DARK, 0.26, 0.26, 0.22, 10, 0, BOOM_Y, BOOM_F, 'x').beam(DARK, 0.03, [0, 2.6, -1.4], [0, BOOM_Y, BOOM_F], 3).beam(NAVY, 0.07, [0.3, 1.9, -1.2], [0, 2.8, -1.5]).beam(NAVY, 0.07, [-0.3, 1.9, -1.2], [0, 2.8, -1.5]);
  }
  still.m = null;
  beacons.push([...wAt(0.2, 0.5, 2.62).toArray(), '#ff7a3c', 1.5, 0.4, null, 0.14]);

  // --- tower crane: footing and mast
  still.box(CONC, 2.7, 0.5, 2.7, CX, 0.25, CZ);
  {
    const R2 = 0.5, H = JIB_Y - 0.6, n = 10, c = '#e85a3c', w = '#fff0e0';
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) still.box(c, 0.13, H, 0.13, CX + a * R2, H / 2 + 0.4, CZ + b * R2);
    for (let i = 0; i < n; i++) { const y0 = 0.5 + i * H / n, y1 = y0 + H / n, d = i % 2 ? 1 : -1; for (const e of [-1, 1]) still.beam(i % 5 === 4 ? w : c, 0.045, [CX - R2 * d, y0, CZ + e * R2], [CX + R2 * d, y1, CZ + e * R2], 3).beam(i % 5 === 4 ? w : c, 0.045, [CX + e * R2, y0, CZ + R2 * d], [CX + e * R2, y1, CZ - R2 * d], 3); }
    still.cyl(DARK, 0.75, 0.75, 0.3, 12, CX, JIB_Y - 0.15, CZ);
  }

  // ---------------------------------------------------------------- moving parts of the machines
  // --- excavator house, boom, stick, bucket
  const L1 = 2.9, L2 = 2.1, PIV = [0.62, 0.55]; // boom pivot: forwards, up from the slew ring
  const house = node(group, EX, 0.82, EZ);
  {
    const s = sink();
    s.box(DARK, 1.9, 0.16, 2.6, 0, 0.1, -0.35).ext(ORANGE, [[-1.35, 0.15], [-1.35, 1.12], [-0.25, 1.16], [0.05, 0.85], [0.05, 0.15]], 1.88).ext(CREAM, [[-1.75, 0.3], [-1.75, 0.85], [-1.55, 1.05], [-1.3, 1.05], [-1.3, 0.12], [-1.55, 0.12]], 1.94);
    s.box(ORANGE, 0.75, 0.42, 1.0, 0.56, 0.36, 0.5).box(CREAM, 1.92, 0.12, 1.2, 0, 0.62, -0.68).cyl(DARK, 0.07, 0.07, 0.5, 6, 0.6, 1.35, -0.9).box(DARK, 0.5, 0.06, 0.7, 0.3, 1.18, -0.7);
    cab(s, ORANGE, [[-0.3, 0.15], [-0.3, 1.85], [0.7, 1.9], [1.08, 1.15], [1.08, 0.15]], 0.82, -0.54, 0, 0, [[-0.15, 0.75], [-0.15, 1.8], [0.62, 1.74], [0.94, 1.12], [0.94, 0.6]], [[1.08, 1.12], [0.7, 1.88]]);
    s.box(DARK, 0.3, 0.5, 0.35, 0.12, 0.42, 0.62);
    mk(s.done(), mat, true, false, house);
    beacons.push([-0.54, 2.0, 0.1, '#ffb02e', 1.4, 0.2, house, 0.14]);
  }
  const boom = node(house, 0.12, PIV[1], PIV[0]), stick = node(boom, 0, 0, L1), bucket = node(stick, 0, 0, L2);
  mk(sink().ext(ORANGE, [[-0.14, -0.14], [-0.1, 0.18], [1.25, 0.98], [1.75, 0.98], [3.02, 0.14], [2.95, -0.14], [1.62, 0.55], [1.35, 0.55]], 0.34).cyl(DARK, 0.15, 0.15, 0.5, 8, 0, 0, 0, 'x').cyl(DARK, 0.12, 0.12, 0.46, 8, 0, 0, L1, 'x').done(), mat, true, false, boom);
  mk(sink().ext(ORANGE, [[-0.55, 0.3], [-0.55, 0.12], [0, -0.15], [L2 + 0.05, -0.09], [L2 + 0.08, 0.09], [0.35, 0.28]], 0.26).box(CREAM, 0.28, 0.12, 0.9, 0, 0.07, 1.0).cyl(DARK, 0.1, 0.1, 0.4, 8, 0, 0, L2, 'x').done(), mat, true, false, stick);
  {
    const o = [[-0.16, -0.3], [-0.14, 0.08], [0.32, 0.34], [0.78, 0.2], [1.02, -0.26]], s = sink();
    for (const x of [-0.46, 0.46]) s.ext('#5a5d68', o, 0.06, x);
    for (let i = 0; i < 4; i++) { const [a, b] = o[i], [c, d] = o[i + 1]; s.box('#6d707c', 0.92, 0.06, Math.hypot(c - a, d - b) + 0.05, 0, (b + d) / 2, (a + c) / 2, -Math.atan2(d - b, c - a)); }
    for (const x of [-0.36, -0.12, 0.12, 0.36]) s.box(STEEL, 0.11, 0.22, 0.07, x, -0.36, 1.05, -0.25);
    mk(s.done(), mat, true, false, bucket);
  }
  const scoop = mk(heap(DIRT, 0.52, 0.42, 0, 0, 2).rotateX(Math.PI).scale(0.86, 1, 1.05).translate(0, -0.16, 0.4), mat, false, false, bucket);
  scoop.visible = false;

  // --- wheels, all in one mesh: truck 0-5, forklift 6-9, barrow 10, mixer 11-16
  const wheelGeo = (() => { const s = sink(); s.cyl(TYRE, 1, 1, 1, 12, 0, 0, 0, 'x').cyl('#e8e2d2', 0.52, 0.52, 1.1, 6, 0, 0, 0, 'x').box('#a7a49a', 1.14, 0.2, 0.86, 0, 0, 0); return s.done(); })();
  const wheels = inst(wheelGeo, 17);
  function wheel(i, m, x, y, z, r, w, spin, steer = 0) {
    quat.setFromEuler(eul.set(spin, steer, 0, 'YXZ'));
    wheels.setMatrixAt(i, mat4b.compose(tmp3.set(x, y, z), quat, tmp2.set(w, r, r)).premultiply(m));
  }
  mat4.makeRotationY(Math.PI / 2).setPosition(MIX[0], 0, MIX[1]);
  [[-0.72, 1.7], [0.72, 1.7], [-0.72, -0.55], [0.72, -0.55], [-0.72, -1.5], [0.72, -1.5]].forEach(([x, z], i) => wheel(11 + i, mat4, x, 0.44, z, 0.44, 0.34, i));

  // --- dump truck
  const truck = node(), body = node(truck), tub = node(body, 0, 0.98, -1.75);
  const TW = [[-0.78, 1.2], [0.78, 1.2], [-0.78, -0.55], [0.78, -0.55], [-0.78, -1.4], [0.78, -1.4]];
  {
    const s = sink();
    s.box(DARK, 0.95, 0.24, 3.7, 0, 0.68, 0).box(DARK, 1.6, 0.5, 0.5, 0, 0.72, 0.42);
    cab(s, RED, [[0.72, 0.62], [0.72, 2.05], [1.45, 2.05], [1.78, 1.35], [1.98, 1.25], [1.98, 0.62]], 1.8, 0, 0, 0, [[0.86, 1.32], [0.86, 1.92], [1.38, 1.92], [1.64, 1.32]], [[1.8, 1.32], [1.47, 2.03]]);
    s.box(CREAM, 1.76, 0.14, 1.3, 0, 1.08, 1.34).box(STEEL, 1.86, 0.24, 0.14, 0, 0.66, 2.0).box('#fff3c0', 0.3, 0.2, 0.06, -0.58, 0.95, 2.0).box('#fff3c0', 0.3, 0.2, 0.06, 0.58, 0.95, 2.0).box(DARK, 0.6, 0.22, 0.05, 0, 0.97, 2.0);
    s.cyl(STEEL, 0.07, 0.07, 1.5, 6, -0.7, 1.5, 0.58).box(RED, 0.42, 0.1, 0.95, -0.8, 0.98, 1.2).box(RED, 0.42, 0.1, 0.95, 0.8, 0.98, 1.2);
    mk(s.done(), mat, true, false, body);
    const t = sink(), grey = '#6f8798', lite = '#8aa3b4';
    t.box(grey, 1.5, 0.12, 2.55, 0, 0.08, 1.2).box(grey, 1.8, 0.9, 0.1, 0, 0.5, 2.45, 0.12).box(grey, 1.8, 0.1, 0.62, 0, 0.98, 2.72, -0.12);
    for (const x of [-1, 1]) { t.box(lite, 0.09, 0.82, 2.6, x * 0.84, 0.45, 1.2, 0, 0, x * -0.14); for (let i = 0; i < 4; i++) t.box(grey, 0.08, 0.78, 0.12, x * 0.92, 0.45, 0.15 + i * 0.7, 0, 0, x * -0.14); t.box(CREAM, 0.14, 0.1, 2.62, x * 0.9, 0.87, 1.2); }
    mk(t.done(), mat, true, false, tub);
  }
  const load = mk(heap(DIRT, 1, 1, 0, 0, 6).scale(0.74, 1, 1.2).translate(0, 0.14, 1.22), mat, false, false, tub);
  beacons.push([0, 2.15, 0.95, '#ffb02e', 1.6, 0.6, body, 0.14]);

  // --- bulldozer
  const dozer = node(), blade = node(dozer, 0, 0.42, 0);
  {
    const s = sink();
    track(s, 3.0, 0.42, 0.5, -0.82, GREEN); track(s, 3.0, 0.42, 0.5, 0.82, GREEN);
    s.box(DARK, 1.2, 0.4, 2.4, 0, 0.62, 0).ext(GREEN, [[0.2, 0.75], [0.2, 1.42], [1.25, 1.3], [1.45, 1.1], [1.45, 0.65], [0.2, 0.65]], 1.05).box(DARK, 0.8, 0.44, 0.05, 0, 0.95, 1.46).box(CREAM, 1.09, 0.12, 1.2, 0, 0.98, 0.82).cyl(DARK, 0.07, 0.07, 0.6, 6, 0.3, 1.65, 0.8);
    cab(s, GREEN, [[-0.95, 0.75], [-0.95, 2.1], [0.2, 2.1], [0.32, 1.4], [0.32, 0.75]], 1.2, 0, 0, 0, [[-0.8, 1.35], [-0.8, 1.95], [0.1, 1.95], [0.18, 1.35]], [[0.33, 1.42], [0.21, 2.08]]);
    s.box(CREAM, 1.36, 0.12, 1.42, 0, 2.16, -0.36).box(GREEN, 1.1, 0.5, 0.5, 0, 1.0, -1.15).box(DARK, 0.9, 0.12, 0.5, 0, 0.75, -1.6).box(DARK, 0.1, 0.7, 0.12, -0.3, 0.55, -1.8, 0.3).box(DARK, 0.1, 0.7, 0.12, 0.3, 0.55, -1.8, 0.3);
    mk(s.done(), mat, true, false, dozer);
    const b = sink();
    for (const [y, z, r] of [[-0.16, 1.92, -0.32], [0.16, 1.85, 0], [0.48, 1.92, 0.34]]) b.box('#e9d9ae', 2.3, 0.36, 0.09, 0, y, z, r);
    b.box(STEEL, 2.34, 0.1, 0.12, 0, -0.33, 1.99, -0.3).box(GREEN, 0.14, 0.2, 1.95, -1.16, 0, 0.9).box(GREEN, 0.14, 0.2, 1.95, 1.16, 0, 0.9).box(GREEN, 0.09, 0.96, 0.4, -1.13, 0.16, 2.0).box(GREEN, 0.09, 0.96, 0.4, 1.13, 0.16, 2.0);
    mk(b.done(), mat, true, false, blade);
    beacons.push([0, 2.3, -0.4, '#ffb02e', 1.45, 0.3, dozer, 0.14]);
  }
  const tipHeap = mk(heap(DIRT, 1.3, 0.95, 0, 0, 3), mat, true, false), pushHeap = mk(heap(DIRT, 1, 0.8, 0, 0, 7).scale(1.1, 1, 0.75), mat, true, false), mound = mk(heap('#94623a', 1.55, 1.25, 0, 0, 5), mat, true, false);
  tipHeap.position.set(TIP_X, 0, DOZ_Z); mound.position.set(MOUND_X, 0, DOZ_Z);

  // --- road roller
  const roller = node(), RR = 0.62;
  {
    const s = sink();
    s.ext(PLUM, [[-1.05, 0.75], [-1.05, 1.35], [-0.55, 1.45], [0.1, 1.4], [0.35, 1.05], [1.0, 1.0], [1.05, 0.8], [0.4, 0.7]], 1.25).box(CREAM, 1.29, 0.12, 1.1, 0, 1.15, -0.45);
    for (const z of [-1, 1]) s.box(PLUM, 0.12, 0.16, 1.55, 0.82, 0.68, z * 0.98).box(PLUM, 0.12, 0.16, 1.55, -0.82, 0.68, z * 0.98).box(PLUM, 1.76, 0.18, 0.16, 0, z > 0 ? 1.34 : 0.7, z > 0 ? 1.06 : -1.8);
    s.box(PLUM, 0.12, 0.7, 0.14, 0.82, 1.02, 1.06).box(PLUM, 0.12, 0.7, 0.14, -0.82, 1.02, 1.06).box(DARK, 0.5, 0.12, 0.45, 0, 1.5, -0.35).box(DARK, 0.5, 0.5, 0.1, 0, 1.8, -0.6).beam(DARK, 0.04, [0, 1.4, 0.3], [0, 1.85, 0.1]).cyl(DARK, 0.2, 0.2, 0.05, 8, 0, 1.87, 0.1);
    for (const x of [-0.6, 0.6]) for (const z of [-0.95, 0.25]) s.box(DARK, 0.06, 1.35, 0.06, x, 2.0, z);
    s.box(PLUM, 1.5, 0.1, 1.6, 0, 2.7, -0.35).box(CREAM, 1.3, 0.06, 1.4, 0, 2.77, -0.35);
    driver(s, 0, 1.55, -0.33, '#c6e02b', '#ffd23c');
    mk(s.done(), mat, true, false, roller);
    beacons.push([0, 2.9, -0.35, '#ffb02e', 1.3, 0.9, roller, 0.14]);
  }
  const drums = inst((() => { const g = prep(new THREE.CylinderGeometry(RR, RR, 1.5, 16), C('#aab0b8')).rotateZ(Math.PI / 2); return paint(g, (c, i) => C(Math.abs(c.x) > 0.7 ? (mod(Math.atan2(c.y, c.z), TAU / 3) < 0.7 ? '#e9d9ae' : '#7a808a') : i % 8 < 4 ? '#b9bfc7' : '#9aa1ab')); })(), 2);

  // --- forklift
  const fork = node(), carriage = node(fork, 0, 0, 0.98);
  {
    const s = sink();
    s.ext(TEAL, [[-1.05, 0.3], [-1.12, 0.75], [-0.95, 1.0], [-0.35, 1.02], [-0.25, 0.62], [0.35, 0.62], [0.5, 0.95], [0.7, 0.95], [0.7, 0.3]], 1.0).box(CREAM, 1.04, 0.12, 0.8, 0, 0.7, -0.72).box(DARK, 0.5, 0.12, 0.42, 0, 0.98, -0.35).box(DARK, 0.5, 0.5, 0.1, 0, 1.2, -0.58).beam(DARK, 0.035, [0, 0.9, 0.5], [0, 1.25, 0.28]).cyl(DARK, 0.16, 0.16, 0.05, 8, 0, 1.27, 0.26);
    for (const x of [-0.45, 0.45]) s.box(DARK, 0.06, 1.35, 0.06, x, 1.4, 0.55).box(DARK, 0.06, 1.2, 0.06, x, 1.5, -0.85).box(DARK, 0.1, 2.5, 0.12, x * 0.72, 1.4, 0.86);
    s.box(TEAL, 1.0, 0.06, 1.5, 0, 2.1, -0.15).box(DARK, 0.75, 0.1, 0.1, 0, 2.62, 0.86).box(DARK, 0.75, 0.1, 0.1, 0, 0.3, 0.86);
    driver(s, 0, 1.03, -0.33, '#ff7a1f', '#ffffff');
    mk(s.done(), mat, true, false, fork);
    mk(sink().box(STEEL, 0.8, 0.5, 0.07, 0, 0.3, 0).box(STEEL, 0.13, 0.06, 1.15, -0.26, 0.09, 0.6).box(STEEL, 0.13, 0.06, 1.15, 0.26, 0.09, 0.6).done(), mat, false, false, carriage);
    beacons.push([0, 2.22, -0.4, '#ffb02e', 1.8, 0.1, fork, 0.12]);
  }
  const boxes = (() => { const s = sink(); s.box(WOOD, 1.15, 0.07, 1.05, 0, 0.17, 0).box(WOOD, 0.1, 0.12, 1.05, -0.5, 0.08, 0).box(WOOD, 0.1, 0.12, 1.05, 0.5, 0.08, 0).box('#d9a566', 0.52, 0.42, 0.9, -0.28, 0.42, 0).box('#c98f50', 0.52, 0.42, 0.9, 0.28, 0.42, 0).box('#e3b577', 0.75, 0.4, 0.75, 0.04, 0.83, 0).box(RED, 0.1, 0.42, 0.77, 0.04, 0.83, 0); return mk(s.done()); })();

  // --- tower crane top: jib, counter-jib, cab, tie bars. The jib runs along +z
  const JIB = 10.2, craneTop = node(group, CX, JIB_Y, CZ);
  {
    const s = sink(), c = '#f0634a', w = '#fff0e0', n = 10, h = 0.75;
    for (let i = 0; i < n; i++) {
      const a = 0.4 + i * (JIB - 0.4) / n, b = a + (JIB - 0.4) / n, m = (a + b) / 2, k = i % 4 === 3 ? w : c;
      for (const x of [-0.36, 0.36]) s.beam(k, 0.05, [x, 0.1, a], [x, 0.1, b]).beam(k, 0.032, [x, 0.1, a], [0, h, m], 3).beam(k, 0.032, [0, h, m], [x, 0.1, b], 3);
      s.beam(k, 0.03, [-0.36, 0.1, a], [0.36, 0.1, b], 3); if (i < n - 1) s.beam(k, 0.05, [0, h, m], [0, h, b + (b - a) / 2]);
    }
    s.box(c, 0.9, 0.14, 4.2, 0, 0.1, -1.9).box(c, 0.05, 0.5, 4.2, 0.44, 0.4, -1.9).box(c, 0.05, 0.5, 4.2, -0.44, 0.4, -1.9);
    for (let i = 0; i < 3; i++) s.box(i % 2 ? '#a7a196' : CONC, 1.15, 1.1, 0.42, 0, -0.1, -3.5 + i * 0.47);
    s.beam(c, 0.07, [-0.4, 0.1, -0.4], [0, 2.3, 0]).beam(c, 0.07, [0.4, 0.1, -0.4], [0, 2.3, 0]).beam(c, 0.07, [-0.4, 0.1, 0.4], [0, 2.3, 0]).beam(c, 0.07, [0.4, 0.1, 0.4], [0, 2.3, 0]);
    s.beam(DARK, 0.03, [0, 2.3, 0], [0, h, 6.6], 3).beam(DARK, 0.03, [0, 2.3, 0], [0, 0.4, -3.6], 3);
    cab(s, c, [[-0.4, -1.1], [-0.4, 0.05], [0.55, 0.05], [0.65, -0.5], [0.5, -1.1]], 0.75, 0.85, 0, 0.3, [[-0.28, -0.62], [-0.28, -0.08], [0.45, -0.08], [0.52, -0.5]], [[0.64, -0.55], [0.56, 0.02]]);
    mk(s.done(), mat, true, false, craneTop);
    beacons.push([0, 2.45, 0, '#ff3b30', 0.8, 0, craneTop, 0.15], [0, 0.95, JIB - 0.3, '#ff3b30', 0.8, 0.5, craneTop, 0.12]);
  }
  const trolley = mk(sink().box(DARK, 0.86, 0.14, 0.7, 0, 0, 0).cyl(MUSTARD, 0.12, 0.12, 0.7, 8, 0, -0.1, 0, 'x').done(), mat, false, false, craneTop);
  const hook = mk(sink().box(MUSTARD, 0.34, 0.42, 0.24, 0, 0.1, 0).box(DARK, 0.36, 0.1, 0.26, 0, 0.1, 0).add(prep(new THREE.TorusGeometry(0.15, 0.05, 4, 7, 4.4), C(STEEL)).rotateZ(2.6).translate(0, -0.26, 0)).done());
  // idle job: this pallet goes to and fro behind the building
  const craneBox = mk((() => { const s = sink(); pallet(s, 0, 0, '#c8643f', 3); return s.done(); })());
  // building loads, one shown at a time; and the piano, which nobody ordered
  const cargo = {
    frame: mk((() => { const s = sink(); for (let i = 0; i < 5; i++) s.box('#c4502f', 0.22, 0.22, 3.4, (i % 3 - 1) * 0.28 + (i > 2 ? 0.14 : 0), i > 2 ? 0.36 : 0.12, 0); return s.done(); })()),
    floors: mk(sink().box('#c9c3b6', 2.4, 0.16, 2.0, 0, 0.1, 0).box('#b5afa2', 2.4, 0.16, 2.0, 0, 0.3, 0).box('#c9c3b6', 2.4, 0.16, 2.0, 0, 0.5, 0).done()),
    walls: mk((() => { const s = sink(); for (let i = 0; i < 4; i++) s.box(i % 2 ? '#e9dcc0' : '#d3c19b', 2.2, 1.3, 0.12, 0, 0.7, (i - 1.5) * 0.24); return s.box(WOOD, 2.4, 0.1, 1.1, 0, 0.03, 0).done(); })()),
    windows: mk((() => { const s = sink(); for (let i = 0; i < 4; i++) s.box('#ffffff', 1.3, 1.1, 0.08, 0, 0.62, (i - 1.5) * 0.24).box(GLASS, 1.1, 0.9, 0.1, 0, 0.62, (i - 1.5) * 0.24); return s.box(WOOD, 1.6, 0.1, 1.1, 0, 0.03, 0).done(); })()),
  };
  const piano = mk((() => { const s = sink(); s.ext('#5b2f22', [[-0.4, 0.1], [-0.4, 1.3], [0.05, 1.3], [0.12, 0.85], [0.5, 0.8], [0.5, 0.62], [0.1, 0.6], [0.1, 0.1]], 1.7).box('#ffffff', 1.5, 0.05, 0.3, 0, 0.84, 0.32); for (let i = 0; i < 8; i++) s.box('#20222a', 0.07, 0.06, 0.18, -0.65 + i * 0.185, 0.88, 0.26); return s.box('#7a4533', 1.8, 0.08, 0.6, 0, 1.33, -0.17).box('#5b2f22', 0.1, 0.6, 0.1, -0.75, 0.3, 0.42).box('#5b2f22', 0.1, 0.6, 0.1, 0.75, 0.3, 0.42).box('#fff0d6', 0.7, 0.35, 0.03, 0, 1.08, 0.12, -0.2).done(); })());
  piano.position.set(PIANO[0], 0.05, PIANO[1]);
  for (const k in cargo) cargo[k].visible = false;

  // --- wrecking ball
  const ball = mk(sink().ball('#4a4e5a', 0.52, 0.52, 0.52, 0, 0, 0, 1).cyl(STEEL, 0.12, 0.16, 0.24, 6, 0, 0.55, 0).done());
  // --- the old wall: instanced bricks
  const COLS = 9, ROWS = 10, BL = 0.52, BH = 0.29, BRICKS = COLS * ROWS, bricks = inst(prep(new THREE.BoxGeometry(BL * 0.96, BH * 0.93, 0.32), C('#ffffff')), BRICKS);
  const wall = { state: 'up', t: 0, b: [] };
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const i = r * COLS + c, home = wAt(WALL_F, (c - (COLS - 1) / 2) * BL + (r % 2 ? BL / 2 : 0), r * BH + BH / 2 + 0.02);
    wall.b.push({ home, p: home.clone(), v: V(), e: V(0, WYAW, 0), w: V(), from: V(), fe: V(), floor: 0.16, on: false });
    bricks.setColorAt(i, jit(['#b9573c', '#a84a33', '#c76b4a', '#9c4530'][Math.floor(rand() * 4)], 0.06));
  }
  // the stump and doorway the wall belonged to
  still.at(WX + WD[0] * WALL_F, 0, WZ + WD[1] * WALL_F, WYAW).box('#8d8578', COLS * BL + 0.9, 0.14, 0.7, 0.1, 0.04, 0);
  still.m = null;

  // ---------------------------------------------------------------- hut, toilet, tea table, kennel, workbench, site board
  const hut = node(group, HUT[0], 0, HUT[1]);
  {
    const s = sink(), c = '#d9593c';
    s.box('#8d8578', 0.4, 0.25, 0.4, -1.4, 0.12, 0.6).box('#8d8578', 0.4, 0.25, 0.4, 1.4, 0.12, 0.6).box('#8d8578', 0.4, 0.25, 0.4, -1.4, 0.12, -0.6).box('#8d8578', 0.4, 0.25, 0.4, 1.4, 0.12, -0.6);
    s.box(c, 3.3, 1.95, 1.8, 0, 1.22, 0).box(CREAM, 3.36, 0.2, 1.86, 0, 0.45, 0).box('#f3efe4', 3.6, 0.14, 2.2, 0, 2.28, 0.08, 0.05).box(CREAM, 1.36, 0.9, 0.06, 0.6, 1.4, 0.92).box(DARK, 0.86, 1.5, 0.04, -0.85, 1.08, 0.91);
    for (let i = 0; i < 7; i++) s.box('#c04a30', 0.05, 1.5, 0.04, -1.6 + i * 0.53 + (i > 3 ? 0.02 : 0), 1.3, -0.91);
    s.box(WOOD, 1.0, 0.16, 0.5, -0.85, 0.1, 1.15).box(CREAM, 0.05, 0.9, 0.04, 0.6, 1.4, 0.98);
    // a mug on the roof says what the hut is for
    s.cyl('#ffffff', 0.4, 0.36, 0.72, 10, 0.75, 2.75, 0.1).cyl('#6b3f22', 0.33, 0.33, 0.02, 10, 0.75, 3.11, 0.1).cyl(TEAL, 0.41, 0.39, 0.16, 10, 0.75, 2.75, 0.1).add(prep(new THREE.TorusGeometry(0.2, 0.06, 5, 9), C('#ffffff')).translate(1.2, 2.76, 0.1));
    mk(s.done(), mat, true, false, hut);
    mk(prep(new THREE.BoxGeometry(1.2, 0.74, 0.04), C('#ffffff')).translate(0.6, 1.4, 0.95), glassMat, false, false, hut);
  }
  const hutDoor = node(hut, -1.26, 0.35, 0.93);
  mk(sink().box(TEAL, 0.82, 1.46, 0.06, 0.41, 0.73, 0.03).box(CREAM, 0.4, 0.4, 0.07, 0.41, 1.05, 0.035).ball(MUSTARD, 0.05, 0.05, 0.05, 0.7, 0.7, 0.1, 0).done(), mat, false, false, hutDoor);
  const loo = node(group, LOO[0], 0, LOO[1]);
  mk((() => { const s = sink(), c = '#3f7fd0'; s.box('#cfd6dd', 1.2, 0.14, 1.2, 0, 0.07, 0).box(c, 0.08, 2.0, 1.1, -0.52, 1.12, 0).box(c, 0.08, 2.0, 1.1, 0.52, 1.12, 0).box(c, 1.1, 2.0, 0.08, 0, 1.12, -0.51).box('#23304a', 0.96, 1.9, 0.02, 0, 1.1, -0.45).box('#f3efe4', 1.22, 0.1, 1.22, 0, 2.17, 0).box('#f3efe4', 0.9, 0.16, 0.9, 0, 2.28, 0).cyl('#f3efe4', 0.07, 0.07, 0.5, 6, 0.36, 2.5, -0.36).box('#f3efe4', 0.5, 0.42, 0.42, 0, 0.35, -0.2); return s.done(); })(), mat, true, false, loo);
  const looDoor = node(loo, -0.48, 0.16, 0.53);
  mk(sink().box('#5596e0', 0.96, 1.9, 0.06, 0.48, 0.95, 0).box('#23304a', 0.3, 0.09, 0.07, 0.48, 1.6, 0.01).box('#23304a', 0.3, 0.09, 0.07, 0.48, 1.45, 0.01).box('#e8f0f8', 0.12, 0.12, 0.09, 0.84, 0.95, 0.02).box('#6fd06a', 0.22, 0.12, 0.07, 0.48, 1.15, 0.01).done(), mat, false, false, looDoor);
  const goose = mk((() => { const s = sink(), w = '#ffffff', o = '#f59a1b'; s.ball(w, 0.27, 0.27, 0.36, 0, 0.62, 0).cyl(w, 0.08, 0.11, 0.6, 7, 0, 1.0, 0.16).ball(w, 0.14, 0.13, 0.16, 0, 1.34, 0.2).add(prep(new THREE.ConeGeometry(0.07, 0.24, 6), C(o)).rotateX(Math.PI / 2).translate(0, 1.31, 0.43)); for (const x of [-1, 1]) s.ball('#20222a', 0.026, 0.03, 0.026, x * 0.09, 1.38, 0.31, 0).box(o, 0.05, 0.3, 0.05, x * 0.12, 0.24, 0.1).box(o, 0.16, 0.04, 0.2, x * 0.12, 0.09, 0.16).box('#f4efe0', 0.34, 0.44, 0.02, x * 0.17, 0.78, 0.5, -0.15, x * -0.3); for (let i = 0; i < 4; i++) for (const x of [-1, 1]) s.box('#8a8a8a', 0.24, 0.03, 0.03, x * 0.17, 0.92 - i * 0.09, 0.51 + (0.012 * i), 0, x * -0.3); return s.cyl(ORANGE, 0.1, 0.17, 0.1, 8, 0, 1.47, 0.18).cyl(ORANGE, 0.2, 0.2, 0.025, 8, 0, 1.44, 0.2).done(); })(), mat, false, false, loo);
  goose.visible = false;

  still.at(TABLE[0], 0, TABLE[1]).cyl('#d9b48a', 0.62, 0.62, 0.08, 10, 0, 0.72, 0).cyl('#8a5a35', 0.12, 0.2, 0.7, 7, 0, 0.35, 0).ball('#c94f3a', 0.19, 0.17, 0.19, 0, 0.93, 0).beam('#c94f3a', 0.035, [0.15, 0.9, 0], [0.32, 1.03, 0], 4).cyl(DARK, 0.03, 0.05, 0.08, 5, 0, 1.12, 0).box('#f3efe4', 0.34, 0.03, 0.34, -0.3, 0.78, 0.2).cyl('#e0a24e', 0.1, 0.1, 0.06, 7, -0.33, 0.82, 0.17).cyl('#e0a24e', 0.1, 0.1, 0.06, 7, -0.24, 0.84, 0.27).cyl('#ff8fb0', 0.09, 0.09, 0.05, 7, -0.24, 0.89, 0.27);
  still.at(-11.1, 0, -1.7, 0.5).box('#4f8f96', 0.9, 0.62, 0.95, 0, 0.33, 0).box('#20222a', 0.42, 0.42, 0.03, 0, 0.25, 0.48).box(RED, 0.72, 0.07, 1.1, -0.28, 0.82, 0, 0, 0, 0.62).box(RED, 0.72, 0.07, 1.1, 0.28, 0.82, 0, 0, 0, -0.62).cyl(MUSTARD, 0.2, 0.16, 0.12, 8, 0.75, 0.06, 0.6); // the dog's place
  still.at(2.35, 0, 0.44).box(WOOD, 1.5, 0.08, 0.5, 0, 0.66, 0).box('#8a5a35', 0.08, 0.68, 0.4, -0.55, 0.33, 0, 0, 0, 0.15).box('#8a5a35', 0.08, 0.68, 0.4, 0.55, 0.33, 0, 0, 0, -0.15).box('#e3c08a', 1.1, 0.06, 0.2, 0.1, 0.73, 0.02); // workbench
  still.at(4.75, 0, 1.0).beam(MUSTARD, 0.03, [0, 1.0, 0], [0.3, 0, 0.2], 3).beam(MUSTARD, 0.03, [0, 1.0, 0], [-0.3, 0, 0.2], 3).beam(MUSTARD, 0.03, [0, 1.0, 0], [0, 0, -0.34], 3).box(DARK, 0.18, 0.18, 0.3, 0, 1.1, 0); // surveyor's level
  still.m = null;
  const BOARD = [12.2, 3.75, -14.25];
  still.box('#7a5a3c', 0.18, 4.6, 0.18, BOARD[0] - 2.1, 2.3, BOARD[2] - 0.16).box('#7a5a3c', 0.18, 4.6, 0.18, BOARD[0] + 2.1, 2.3, BOARD[2] - 0.16);

  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
  const boardTex = new THREE.CanvasTexture(cv); boardTex.colorSpace = THREE.SRGBColorSpace; boardTex.generateMipmaps = false; boardTex.minFilter = THREE.LinearFilter;
  const boardMat = new THREE.MeshBasicMaterial({ map: boardTex });
  const board = node(group, ...BOARD);
  board.add(new THREE.Mesh((() => { const a = new THREE.PlaneGeometry(5, 2.5).translate(0, 0, 0.06), b = new THREE.PlaneGeometry(5, 2.5).rotateY(Math.PI).translate(0, 0, -0.06); return mergeGeometries([a, b]); })(), boardMat));
  function paintBoard(name, col, line = 'COMING SOON') {
    const g = cv.getContext('2d'), r = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
    r('#fff4dc', 0, 0, 512, 256); r('#2c7f86', 0, 0, 512, 112); g.strokeStyle = '#f0a63a'; g.lineWidth = 12; g.strokeRect(6, 6, 500, 244);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff'; g.font = 'bold 50px sans-serif'; g.fillText('WOBBLE & WELD', 256, 46);
    g.font = 'bold 24px sans-serif'; g.fillStyle = '#ffe2a8'; g.fillText('BUILDERS · MOSTLY UPRIGHT', 256, 88);
    g.fillStyle = '#7a5a3c'; g.font = 'bold 26px sans-serif'; g.fillText(line, 256, 144);
    g.fillStyle = col; g.font = 'bold 42px sans-serif'; g.fillText(name, 256, 194, 470);
    boardTex.needsUpdate = true;
  }

  // --- far away: trees along the quarry rim, clouds
  {
    const far = [];
    for (let i = 0; i < 46; i++) {
      const a = rand() * TAU, r = 66 + rand() * 34, s = 1.6 + rand() * 1.6, x = Math.cos(a) * r, z = Math.sin(a) * r, y = rimAt(r) - 0.4, g = [];
      g.push(prep(new THREE.CylinderGeometry(0.12, 0.2, 1, 4, 1, true), C('#7a5638')).translate(0, 0.5, 0));
      if (i % 3) g.push(paint(prep(new THREE.IcosahedronGeometry(1, 0)), (c) => jit(c.y > 0 ? '#8aa648' : '#6b8a3a', 0.08)).scale(1.1, 0.95, 1.1).translate(0, 1.7, 0));
      else g.push(cone1('#4f7d45', 0.9, 2.4, 2.0));
      far.push(mergeGeometries(g).scale(s, s, s).rotateY(rand() * 6).translate(x, y, z));
    }
    mk(mergeGeometries(far), farMat, false);
    const cl = [];
    for (let i = 0; i < 5; i++) { const a = i / 5 * TAU + 0.62, r = 170 + rand() * 40; for (let k = 0; k < 3; k++) cl.push(prep(new THREE.IcosahedronGeometry(5 + rand() * 4, 1), jit('#ffffff', 0.03)).translate((k - 1) * 8, rand() * 2.5, rand() * 4).scale(1, 0.5, 1).rotateY(Math.PI / 2 - a).translate(Math.cos(a) * r, 30 + (i * 7) % 16, Math.sin(a) * r)); }
    clouds = mk(mergeGeometries(cl), cloudMat, false);
  }

  // ---------------------------------------------------------------- things that pop up
  const secret = {
    chest: mk(sink().box('#8a4f2a', 0.9, 0.45, 0.55, 0, 0.22, 0).box(MUSTARD, 0.94, 0.1, 0.59, 0, 0.44, 0).cyl('#8a4f2a', 0.3, 0.3, 0.9, 8, 0, 0.62, -0.28, 'x').ball('#ffd84a', 0.36, 0.2, 0.22, 0, 0.52, 0.02).ball(RED, 0.09, 0.09, 0.09, 0.2, 0.68, 0.1, 0).ball(BLUE, 0.08, 0.08, 0.08, -0.18, 0.7, 0.08, 0).done()),
    skull: mk((() => { // a horned dinosaur: bony frill, brow horns, beak
      const s = sink(), b = '#f4ead0', d = '#dcc9a0';
      for (let i = 0; i < 7; i++) { const a = (i - 3) * 0.42; s.box(i % 2 ? b : d, 0.3, 0.62, 0.09, Math.sin(a) * 0.52, 0.62 + Math.cos(a) * 0.52, -0.28, -0.25, 0, -a).add(prep(new THREE.ConeGeometry(0.08, 0.2, 4), C(b)).rotateZ(-a).translate(Math.sin(a) * 0.9, 0.62 + Math.cos(a) * 0.9, -0.36)); }
      s.ball(b, 0.38, 0.34, 0.42, 0, 0.55, 0).ball(b, 0.24, 0.24, 0.42, 0, 0.42, 0.42).add(prep(new THREE.ConeGeometry(0.17, 0.42, 5), C(d)).rotateX(2.2).translate(0, 0.24, 0.8)).add(prep(new THREE.ConeGeometry(0.08, 0.3, 5), C(d)).rotateX(0.3).translate(0, 0.76, 0.62)).box(d, 0.3, 0.09, 0.62, 0, 0.08, 0.32, 0.12);
      for (const x of [-1, 1]) s.ball('#3a2a22', 0.1, 0.12, 0.09, x * 0.25, 0.58, 0.27).add(prep(new THREE.ConeGeometry(0.09, 0.75, 6), C(d)).rotateX(0.95).rotateY(x * 0.25).translate(x * 0.27, 0.98, 0.4));
      return s.done();
    })()),
    boot: mk(sink().cyl('#e2432f', 0.24, 0.2, 0.7, 9, 0, 0.6, -0.1).ball('#e2432f', 0.21, 0.19, 0.38, 0, 0.2, 0.12).box(DARK, 0.42, 0.08, 0.78, 0, 0.04, 0.08).cyl(CREAM, 0.26, 0.26, 0.1, 9, 0, 0.93, -0.1).ball('#8fc46a', 0.12, 0.1, 0.12, 0, 1.0, -0.1).ball('#ffffff', 0.05, 0.05, 0.05, -0.06, 1.1, -0.04, 0).ball('#ffffff', 0.05, 0.05, 0.05, 0.06, 1.1, -0.04, 0).done()),
  };
  for (const k in secret) secret[k].visible = false;
  const mole = mk((() => { const s = sink(), b = '#5d4a52'; s.ball(b, 0.34, 0.5, 0.32, 0, 0.35, 0).ball('#e9a3a0', 0.09, 0.08, 0.1, 0, 0.52, 0.34, 0).ball('#d8c0b8', 0.2, 0.26, 0.1, 0, 0.26, 0.26); for (const x of [-1, 1]) s.ball('#15151a', 0.035, 0.04, 0.035, x * 0.12, 0.62, 0.27, 0).ball('#e9a3a0', 0.13, 0.07, 0.12, x * 0.36, 0.38, 0.14, 0); return s.cyl(MUSTARD, 0.17, 0.3, 0.2, 9, 0, 0.88, 0).cyl(MUSTARD, 0.36, 0.36, 0.04, 9, 0, 0.78, 0.05).done(); })());
  mole.visible = false;
  const worm = mk((() => { const s = sink(), p = '#f0908c'; for (let i = 0; i < 4; i++) s.cyl(i % 2 ? p : '#f7a8a0', 0.12, 0.13, 0.17, 7, Math.sin(i * 0.8) * 0.05, 0.08 + i * 0.16, 0); return s.ball(p, 0.14, 0.13, 0.14, 0.03, 0.73, 0).ball('#ffffff', 0.05, 0.06, 0.04, -0.03, 0.77, 0.11, 0).ball('#ffffff', 0.05, 0.06, 0.04, 0.09, 0.77, 0.11, 0).ball('#15151a', 0.025, 0.03, 0.02, -0.03, 0.77, 0.15, 0).ball('#15151a', 0.025, 0.03, 0.02, 0.09, 0.77, 0.15, 0).done(); })());
  worm.visible = false;

  // --- cones: the first three are the brave ones beside the tarmac
  const CONES = [[-3.9, 4.75], [-1.1, 4.75], [1.7, 4.75], [-9.2, 5.6], [-13.0, 5.9], [-16.8, 6.1], [-17.8, 3.8], [-0.7, 9.2], [0.2, 9.5], [5.2, 9.4], [10.2, 0.6], [6.0, 5.4], [-11.0, 9.5], [15.2, 12.0], [-16.8, 11.8]];
  const cones = inst(sink().box(DARK, 0.52, 0.06, 0.52, 0, 0.03, 0).cyl('#ff6a1f', 0.05, 0.2, 0.68, 8, 0, 0.4, 0).cyl('#ffffff', 0.112, 0.158, 0.2, 8, 0, 0.42, 0).done(), CONES.length);
  const cone = CONES.map(([x, z]) => ({ x, z, hx: x, hz: z, y: 0, flat: 0, tilt: 0 }));

  // ---------------------------------------------------------------- rods: every ram, rope, arm, leg and tool handle
  const WN = 7, LIMB = 21, RODS = LIMB + WN * 6 + 4;
  const rods = inst(prep(new THREE.CylinderGeometry(1, 1, 1, 5), C('#ffffff')).translate(0, 0.5, 0), RODS);
  const rod = (i, a, b, r) => {
    tmp3.subVectors(b, a); const l = tmp3.length() || 1e-4;
    rods.setMatrixAt(i, mat4b.compose(a, quat2.setFromUnitVectors(UP, tmp3.divideScalar(l)), tmp2.set(r, l, r)));
  };
  const ram = (i, a, b, r) => { rod(i, a, tmp.lerpVectors(a, b, 0.62), r); rod(i + 1, tmp.lerpVectors(a, b, 0.5), b, r * 0.58); }; // fat barrel, bright rod
  for (let i = 0; i < LIMB; i++) rods.setColorAt(i, C(i < 14 ? (i % 2 ? '#dfe5ea' : '#565a66') : '#3a3d47'));

  // ---------------------------------------------------------------- the crew
  const SKIN = ['#f3c39a', '#8d5d3d', '#ffd9b5', '#c88f62', '#6f4630', '#f0bf92', '#dba77a'], HATS = ['#ffd23c', '#ffffff', '#ff8a2a', '#4fb4ff', '#ffd23c', '#ff6f91', '#8fd14f'], VEST = ['#ff7a1f', '#c6e02b'];
  const torso = inst(sink().cyl('#ffffff', 0.17, 0.23, 0.52, 8, 0, 0.8, 0).cyl('#5a5a62', 0.235, 0.225, 0.07, 8, 0, 0.74, 0).cyl('#3c4666', 0.22, 0.2, 0.16, 8, 0, 0.5, 0).done(), WN);
  const heads = inst(sink().ball('#ffffff', 0.17, 0.18, 0.17, 0, 1.22, 0).ball('#ffffff', 0.035, 0.035, 0.05, 0, 1.2, 0.18, 0).box('#1c1c22', 0.03, 0.045, 0.02, -0.065, 1.25, 0.16).box('#1c1c22', 0.03, 0.045, 0.02, 0.065, 1.25, 0.16).done(), WN, mat, false);
  const hats = inst(sink().add(prep(new THREE.SphereGeometry(0.2, 9, 4, 0, TAU, 0, Math.PI / 2), C('#ffffff')).scale(1, 0.95, 1.08).translate(0, 1.29, 0)).cyl('#f0f0f0', 0.24, 0.24, 0.025, 9, 0, 1.3, 0.05).box('#f0f0f0', 0.06, 0.05, 0.26, 0, 1.468, 0).done(), WN);
  const mitts = inst(prep(new THREE.IcosahedronGeometry(1, 0), C('#ffffff')), WN * 4, mat, false);
  const WS = 1.18;
  const crew = [
    { x: 2.2, z: 1.0, yaw: Math.PI, job: 'hammer' }, { x: -4.1, z: 0.1, yaw: 2.2, job: 'weld' }, { x: 4.75, z: 1.45, yaw: Math.PI, job: 'survey' }, { x: -0.6, z: 0.7, yaw: Math.PI - 0.5, job: 'foreman' },
    { x: -3.0, z: 1.8, yaw: 1.57, job: 'barrow' }, { x: 3.3, z: 5.3, yaw: -0.3, job: 'marshal', stay: true }, { x: 11.1, z: -0.5, yaw: 2.2, job: 'yard', stay: true },
  ].map((w, i) => ({ ...w, i, hx: w.x, hz: w.z, hyaw: w.yaw, step: 0, walk: 0, jump: 0, wave: 0, u: 0, dir: 1, pos: V(w.x, 0.7, w.z), L: V(-0.27, 0.5, 0.05), R: V(0.27, 0.5, 0.05), tl: V(), tr: V(), ph: i * 1.7 }));
  const limbCol = (i, k, c) => rods.setColorAt(LIMB + i * 6 + k, C(c));
  crew.forEach((w, i) => {
    torso.setColorAt(i, C(VEST[i % 2])); heads.setColorAt(i, C(SKIN[i])); hats.setColorAt(i, C(HATS[i]));
    const sleeve = ['#3f6fb0', '#a03f4a', '#4a8a5a', '#f1ede2', '#7a5aa6', '#3f6fb0', '#a03f4a'][i];
    limbCol(i, 0, sleeve); limbCol(i, 1, sleeve); limbCol(i, 2, '#3c4666'); limbCol(i, 3, '#3c4666'); limbCol(i, 4, WOOD); limbCol(i, 5, i === 5 ? '#4fcf5a' : STEEL);
    for (let k = 0; k < 4; k++) mitts.setColorAt(i * 4 + k, C(k < 2 ? SKIN[i] : '#6b452c'));
  });
  const DOGLEG = LIMB + WN * 6; for (let i = 0; i < 4; i++) rods.setColorAt(DOGLEG + i, C(i % 2 ? '#fff0d6' : '#c98440'));
  const seats = [0.55, 1.8, 0, -0.7, -1.95].map((a, i) => { if (i === 2) a = 3.06; return [TABLE[0] + Math.sin(a) * 1.18, TABLE[1] + Math.cos(a) * 1.12, a + Math.PI]; });
  const partySpots = [[2.7, 0.9], [-2.7, 0.8], [3.7, 1.3], [-3.7, 1.3], [-1.9, 1.75]];
  const barrow = mk((() => { const s = sink(), c = '#3fa35a'; s.ext(c, [[-0.4, 0.35], [-0.52, 0.72], [0.62, 0.78], [0.4, 0.35]], 0.62).add(heap('#e0b878', 0.42, 0.24, 0, 0.05, 3).scale(0.75, 1, 1.05).translate(0, 0.7, 0)); for (const x of [-0.26, 0.26]) s.beam(DARK, 0.03, [x, 0.55, -0.95], [x * 0.5, 0.3, 0.6]).beam(DARK, 0.03, [x, 0.45, -0.35], [x, 0.0, -0.4]); return s.done(); })());

  // --- the site dog
  const dog = node(), dogHead = node(dog, 0, 0.52, 0.32), dogTail = node(dog, 0, 0.5, -0.3);
  mk(sink().ball('#c98440', 0.17, 0.17, 0.36, 0, 0.42, 0).ball('#fff0d6', 0.12, 0.12, 0.2, 0, 0.38, 0.16).box(RED, 0.27, 0.07, 0.1, 0, 0.5, 0.26, 0.5).done(), mat, true, false, dog);
  mk(sink().ball('#c98440', 0.16, 0.16, 0.17, 0, 0.12, 0.05).ball('#fff0d6', 0.085, 0.08, 0.13, 0, 0.07, 0.2).ball('#1c1c22', 0.035, 0.03, 0.03, 0, 0.11, 0.32, 0).box('#1c1c22', 0.03, 0.04, 0.02, -0.07, 0.18, 0.18).box('#1c1c22', 0.03, 0.04, 0.02, 0.07, 0.18, 0.18).box('#8a5528', 0.06, 0.2, 0.1, -0.17, 0.12, 0.02, 0, 0, -0.25).box('#8a5528', 0.06, 0.2, 0.1, 0.17, 0.12, 0.02, 0, 0, 0.25).cyl(MUSTARD, 0.08, 0.15, 0.09, 8, 0, 0.3, 0.02).cyl(MUSTARD, 0.17, 0.17, 0.02, 8, 0, 0.26, 0.04).done(), mat, false, false, dogHead);
  mk(sink().beam('#c98440', 0.04, [0, 0, 0], [0, 0.26, -0.14], 5, false).done(), mat, false, false, dogTail);
  const bone = mk(sink().cyl('#fff6e2', 0.05, 0.05, 0.4, 6, 0, 0, 0, 'x').ball('#fff6e2', 0.08, 0.08, 0.08, -0.2, 0.05, 0, 0).ball('#fff6e2', 0.08, 0.08, 0.08, -0.2, -0.05, 0, 0).ball('#fff6e2', 0.08, 0.08, 0.08, 0.2, 0.05, 0, 0).ball('#fff6e2', 0.08, 0.08, 0.08, 0.2, -0.05, 0, 0).done(), mat, false);
  bone.visible = false;
  const WALK = [[-9.7, 0.2], [-9.0, 1.6], [-5.2, 1.6], [-5.1, 0.35]]; // to and fro round the tea table
  const pup = { x: -9.0, z: 1.6, yaw: 1, to: 2, dir: 1, rest: 0, step: 0, go: 0, spin: 0 };

  // --- flashing beacons, all one mesh
  const beaconMesh = inst(prep(new THREE.CylinderGeometry(0.8, 1, 1.5, 7), C('#ffffff')), beacons.length + 6, beaconMat, false);
  const beaconCol = beacons.map((b) => C(b[3])), partyCol = CONFETTI.map(C), hot = new THREE.Color();
  // ================================================================ THE BUILDING
  // A design is a list of stages, each a list of pieces that drop into place one after another. Finished
  // stages are folded into one mesh, so a complete building costs two draws: walls and glass.
  const P = (fn) => { const s = sink(); fn(s); return s.done(); };
  const sideOf = (W, D) => [[0, 0, D / 2, W], [Math.PI / 2, W / 2, 0, D], [Math.PI, 0, -D / 2, W], [-Math.PI / 2, -W / 2, 0, D]]; // yaw, x, z, length
  function footing(W, D, xs, zs) {
    const o = [P((s) => s.box('#6a442a', W + 0.5, 0.05, D + 0.5, 0, 0.06, 0))];
    for (const [ry, x, z, len] of sideOf(W, D)) o.push(P((s) => { s.at(x, 0, z, ry).box(WOOD, len + 0.24, 0.42, 0.09, 0, 0.24, 0.06); for (let i = 0; i < 4; i++) s.box('#a8743f', 0.08, 0.5, 0.1, (i - 1.5) * len / 4, 0.26, 0.14); }));
    for (const x of xs) for (const z of zs) o.push(P((s) => { s.box(CONC, 0.7, 0.16, 0.7, x, 0.12, z); for (const a of [-1, 1]) for (const b of [-1, 1]) s.box('#8a5a48', 0.04, 0.9, 0.04, x + a * 0.13, 0.5, z + b * 0.13); }));
    o.push(P((s) => s.box('#c2bdb1', W - 0.02, 0.34, D - 0.02, 0, 0.2, 0))); // the pour, always the last piece
    return o;
  }
  function framing(xs, zs, floors, h, y0, c) {
    const o = [];
    for (let f = 0; f < floors; f++) {
      const y = y0 + f * h;
      for (const x of xs) for (const z of zs) o.push(P((s) => s.box(c, 0.2, h, 0.2, x, y + h / 2, z).box('#8f3a22', 0.3, 0.07, 0.3, x, y + 0.05, z)));
      for (const z of zs) o.push(P((s) => s.box(c, xs[xs.length - 1] - xs[0] + 0.2, 0.2, 0.16, (xs[0] + xs[xs.length - 1]) / 2, y + h - 0.12, z)));
      for (const x of xs) o.push(P((s) => s.box(c, 0.16, 0.2, zs[zs.length - 1] - zs[0], x, y + h - 0.12, 0)));
    }
    return o;
  }
  // One bay of wall with an opening w wide from lo to hi, and what goes in the opening
  const bay = (s, c, len, h, w, lo, hi, trim, t = 0.16) => {
    s.box(c, (len - w) / 2, h, t, -(len + w) / 4, h / 2, 0).box(c, (len - w) / 2, h, t, (len + w) / 4, h / 2, 0).box(c, w, h - hi, t, 0, (h + hi) / 2, 0);
    if (lo > 0) s.box(c, w, lo, t, 0, lo / 2, 0).box(trim, w + 0.24, 0.1, t + 0.14, 0, lo - 0.03, 0.03);
    return s.box(trim, w + 0.24, 0.12, t + 0.08, 0, hi + 0.05, 0.02);
  };
  const casement = (s, w, lo, hi, c) => { const m = (lo + hi) / 2, h = hi - lo; return s.box(c, w, 0.08, 0.1, 0, lo + 0.04, 0.02).box(c, w, 0.08, 0.1, 0, hi - 0.04, 0.02).box(c, 0.08, h, 0.1, -w / 2 + 0.04, m, 0.02).box(c, 0.08, h, 0.1, w / 2 - 0.04, m, 0.02).box(c, 0.06, h, 0.09, 0, m, 0.02).box(c, w, 0.05, 0.09, 0, m, 0.02); };
  const pane = (s, w, lo, hi) => s.box('#ffffff', w, hi - lo, 0.04, 0, (lo + hi) / 2, -0.01);
  // Walls and windows for a box-shaped building. spec(side, bay, floor) -> { c, w, lo, hi, trim, door }
  function shell(W, D, floors, h, y0, nx, nz, spec) {
    const walls = [], windows = [], glass = [], order = [1, 2, 3, 0];
    for (let f = 0; f < floors; f++) for (const k of order) {
      const [ry, x, z, len] = sideOf(W, D)[k], n = k % 2 ? nz : nx, L = (k % 2 ? len - 0.3 : len) / n; // side walls tuck in between front and back
      for (let i = 0; i < n; i++) {
        const q = spec(k, i, f), m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y0 + f * h, z).multiply(new THREE.Matrix4().makeTranslation((i - (n - 1) / 2) * L, 0, -0.08));
        const w = (fn) => P((s) => { s.m = m; fn(s); });
        walls.push(w((s) => { bay(s, q.c, L, h, q.w, q.lo, q.hi, q.trim); if (q.wall) q.wall(s, L); }));
        if (q.door) windows.push(w((s) => q.door(s)));
        else { windows.push(w((s) => casement(s, q.w, q.lo, q.hi, q.frame || '#ffffff'))); glass.push(w((s) => pane(s, q.w, q.lo, q.hi))); }
      }
    }
    return { walls, windows, glass };
  }
  const slabs = (W, D, floors, h, y0, c) => { const o = []; for (let f = 1; f <= floors; f++) for (const x of [-1, 0, 1]) o.push(P((s) => s.box(c, W / 3 - 0.04, 0.14, D - 0.2, x * W / 3, y0 + f * h - 0.02, 0))); return o; };
  const Y0 = 0.37;

  const DESIGNS = [
    function school() {
      const W = 7, D = 5, h = 2.05, xs = [-3.2, 0, 3.2], zs = [-2.2, 2.2], brick = ['#c8553a', '#d0603f'], trim = '#fff0d6';
      const sh = shell(W, D, 2, h, Y0, 3, 2, (k, i, f) => (k === 0 && i === 1 && !f
        ? { c: trim, w: 1.3, lo: 0, hi: 1.6, trim: '#2f8fce', door: (s) => s.box('#2f8fce', 0.63, 1.58, 0.1, -0.32, 0.79, 0).box('#2f8fce', 0.63, 1.58, 0.1, 0.32, 0.79, 0).box('#bfe4f4', 0.34, 0.5, 0.12, -0.32, 1.12, 0).box('#bfe4f4', 0.34, 0.5, 0.12, 0.32, 1.12, 0) }
        : { c: brick[(i + f + k) % 2], w: 1.3, lo: 0.55, hi: 1.6, trim }));
      const roof = P((s) => {
        const e = D / 2 + 0.4, H = 1.75;
        s.ext('#f3d9b4', [[-D / 2, 0], [0, H - 0.12], [D / 2, 0]], W - 0.1);
        const L = Math.hypot(e, H), a = Math.atan2(H, e);
        for (const d of [-1, 1]) { for (let r = 0; r < 5; r++) s.box(r % 2 ? '#4a6a8c' : '#557aa0', W + 0.6, 0.12, L / 5 + 0.06, 0, H - (r + 0.5) / 5 * H + 0.04, d * (r + 0.5) / 5 * e, d * a); }
        s.box('#38526e', W + 0.66, 0.16, 0.3, 0, H + 0.1, 0);
        s.box(trim, 1.15, 0.9, 1.15, 0, H + 0.35, 0).box(trim, 1.3, 0.1, 1.3, 0, H + 0.82, 0);
        for (const x of [-0.45, 0.45]) for (const z of [-0.45, 0.45]) s.box(trim, 0.12, 0.7, 0.12, x, H + 1.2, z);
        s.cyl(MUSTARD, 0.12, 0.28, 0.36, 8, 0, H + 1.22, 0).add(prep(new THREE.ConeGeometry(0.95, 0.75, 4), C('#4a6a8c')).rotateY(Math.PI / 4).translate(0, H + 1.92, 0)).ball(MUSTARD, 0.1, 0.1, 0.1, 0, H + 2.36, 0, 0);
        s.cyl('#ffffff', 0.36, 0.36, 0.06, 12, 0, H + 0.36, 0.6, 'z').box(DARK, 0.05, 0.24, 0.04, 0, H + 0.44, 0.65).box(DARK, 0.2, 0.05, 0.04, 0.07, H + 0.36, 0.65); // a clock over the door
        s.box('#c8553a', 0.6, 1.5, 0.6, 2.3, H - 0.1, -1.1).box(trim, 0.72, 0.12, 0.72, 2.3, H + 0.7, -1.1);
      });
      return { name: 'A LITTLE SCHOOL', col: '#c8553a', W, D, top: Y0 + 2 * h, stages: [footing(W, D, xs, zs), framing(xs, zs, 2, h, Y0, '#e0733f'), slabs(W, D, 2, h, Y0, '#d9cdb4'), sh.walls, sh.windows, [roof]], glass: sh.glass };
    },
    function flats() {
      const W = 6, D = 4.8, h = 1.7, F = 4, xs = [-2.7, 0, 2.7], zs = [-2.1, 2.1], cols = ['#25a79d', '#f7f1e2', '#ff8a5c', '#f7f1e2'];
      const rail = (s, L) => { s.box('#e8e2d4', L - 0.3, 0.1, 0.62, 0, 0.12, 0.38).box('#355c7d', L - 0.3, 0.05, 0.05, 0, 0.66, 0.66); for (let i = 0; i < 6; i++) s.box('#355c7d', 0.04, 0.5, 0.04, (i / 5 - 0.5) * (L - 0.36), 0.4, 0.66); };
      const sh = shell(W, D, F, h, Y0, 2, 2, (k, i, f) => (k === 0 && i === 0 && !f
        ? { c: '#f7f1e2', w: 1.5, lo: 0, hi: 1.4, trim: '#ff8a5c', door: (s) => s.box('#ff8a5c', 0.72, 1.38, 0.1, -0.37, 0.69, 0).box('#ff8a5c', 0.72, 1.38, 0.1, 0.37, 0.69, 0).box('#bfe4f4', 0.4, 0.9, 0.12, -0.37, 0.78, 0).box('#bfe4f4', 0.4, 0.9, 0.12, 0.37, 0.78, 0) }
        : { c: cols[(f + (k % 2)) % 4], w: 1.7, lo: k === 0 && f ? 0.15 : 0.45, hi: 1.4, trim: '#ffffff', frame: '#355c7d', wall: k === 0 && f ? rail : null }));
      const roof = P((s) => {
        s.box('#e8e2d4', W + 0.3, 0.2, D + 0.3, 0, 0.08, 0).box('#7fb24a', W - 0.5, 0.12, D - 0.5, 0, 0.2, 0);
        for (const [ry, x, z, len] of sideOf(W + 0.2, D + 0.2)) s.at(x, 0, z, ry).box('#f7f1e2', len, 0.36, 0.1, 0, 0.32, 0);
        s.m = null;
        for (const [x, z, k] of [[-2.1, -1.3, 1], [-1.2, 1.3, 0.8], [2.2, 1.2, 0.95]]) s.cyl('#8a5a35', 0.08, 0.1, 0.6 * k, 5, x, 0.5, z).add(prep(new THREE.IcosahedronGeometry(0.62 * k, 0), C('#4f9a3f')).translate(x, 0.4 + 0.95 * k, z));
        s.cyl('#d9693f', 0.62, 0.62, 1.0, 10, 1.7, 1.15, -1.2).cyl('#a84a33', 0, 0.75, 0.45, 10, 1.7, 1.86, -1.2); for (const a of [-1, 1]) for (const b of [-1, 1]) s.box(DARK, 0.08, 0.55, 0.08, 1.7 + a * 0.38, 0.45, -1.2 + b * 0.38);
        s.cyl(WOOD, 0.03, 0.03, 1.1, 5, 0.3, 0.75, 0.3).add((() => { const g = prep(new THREE.ConeGeometry(0.75, 0.34, 8)); return paint(g, (c) => C(mod(Math.floor(Math.atan2(c.z, c.x) / TAU * 8), 2) ? '#ffffff' : '#ff6f91')).translate(0.3, 1.4, 0.3); })()).cyl(WOOD, 0.36, 0.36, 0.05, 8, 0.3, 0.6, 0.3);
      });
      return { name: 'SKY GARDEN FLATS', col: '#1c8a82', W, D, top: Y0 + F * h, stages: [footing(W, D, xs, zs), framing(xs, zs, F, h, Y0, '#4f86a8'), slabs(W, D, F, h, Y0, '#dcd5c6'), sh.walls, sh.windows, [roof]], glass: sh.glass };
    },
    function observatory() {
      const W = 7, D = 5, h = 2.3, xs = [-3.2, 0, 3.2], zs = [-2.2, 2.2], stone = ['#ead9b8', '#e2cda6'], blue = '#5b57b8';
      const sh = shell(W, D, 2, h, Y0, 3, 2, (k, i, f) => (k === 0 && i === 1 && !f
        ? { c: stone[0], w: 1.4, lo: 0, hi: 1.75, trim: blue, door: (s) => s.box(blue, 0.68, 1.74, 0.1, -0.34, 0.87, 0).box(blue, 0.68, 1.74, 0.1, 0.34, 0.87, 0).ball(MUSTARD, 0.16, 0.16, 0.05, -0.34, 1.2, 0.05, 0).ball(MUSTARD, 0.16, 0.16, 0.05, 0.34, 1.2, 0.05, 0) }
        : { c: stone[(i + k) % 2], w: 1.05, lo: 0.6, hi: 1.85, trim: blue, frame: '#fff4dc', wall: k === 0 && !f ? (s, L) => { for (const x of [-L / 2 + 0.12, L / 2 - 0.12]) s.cyl('#fff4dc', 0.13, 0.15, h, 8, x, h / 2, 0.24); } : null }));
      const roof = P((s) => {
        s.box('#fff4dc', W + 0.4, 0.26, D + 0.4, 0, 0.12, 0).box(blue, W + 0.1, 0.16, D + 0.1, 0, 0.32, 0).cyl('#ead9b8', 2.15, 2.15, 0.8, 16, 0, 0.8, 0).cyl(blue, 2.25, 2.25, 0.14, 16, 0, 1.24, 0);
        const g = prep(new THREE.SphereGeometry(2.1, 16, 6, 0, TAU, 0, Math.PI / 2)); s.add(paint(g, (c) => C(mod(Math.floor(Math.atan2(c.z, c.x) / TAU * 16 + 0.5), 2) ? '#49b39a' : '#3f9f8a')).translate(0, 1.28, 0));
        s.box('#2a2c4a', 0.62, 1.7, 0.5, 0, 2.05, 1.55, -0.62).cyl('#fff4dc', 0.24, 0.3, 1.9, 9, 0, 0, 0); s.list.pop(); // the slit
        s.add(prep(new THREE.CylinderGeometry(0.34, 0.24, 2.0, 9), C('#fff4dc')).rotateX(0.75).translate(0, 2.75, 1.7)).add(prep(new THREE.CylinderGeometry(0.4, 0.4, 0.22, 9), C(MUSTARD)).rotateX(0.75).translate(0, 3.42, 2.33));
        for (const x of [-2.9, 2.9]) for (const z of [-1.9, 1.9]) s.cyl('#fff4dc', 0.12, 0.16, 0.5, 6, x, 0.6, z).ball(MUSTARD, 0.22, 0.22, 0.22, x, 0.98, z);
        s.ball(MUSTARD, 0.16, 0.16, 0.16, 0, 3.5, 0);
      });
      return { name: 'STAR-GAZING HOUSE', col: '#5b57b8', W, D, top: Y0 + 2 * h, stages: [footing(W, D, xs, zs), framing(xs, zs, 2, h, Y0, '#9a6cc0'), slabs(W, D, 2, h, Y0, '#dcd0bd'), sh.walls, sh.windows, [roof]], glass: sh.glass };
    },
  ];

  const site = node(group, BX, 0, BZ);
  // A mesh made of pieces that can be shown arriving one by one
  function grower(pieces, m, parent) {
    const geo = mergeGeometries(pieces), base = geo.attributes.position.array.slice(), ends = [], mid = [];
    let n = 0;
    for (const p of pieces) { p.computeBoundingSphere(); mid.push(p.boundingSphere.center.clone()); n += p.attributes.position.count; ends.push(n); p.dispose(); }
    const o = mk(geo, m, true, true, parent); o.frustumCulled = false;
    let live = 0;
    // k 0..1 over the whole stage; from(i): height piece i falls from (negative: it rises)
    return { mesh: o, geo, count: pieces.length, mid, base, step(k, from, over = 3) {
      const N = pieces.length, head = k * (N + over - 1), arr = geo.attributes.position.array;
      let shown = 0, landed = 0;
      for (let i = live; i < N; i++) {
        const q = clamp01((head - i) / over);
        if (q <= 0) break;
        const a = i ? ends[i - 1] : 0, b = ends[i], h = from(i), off = h * (h > 0 ? (q < 0.7 ? 1 - (q / 0.7) ** 2 : 0.06 * Math.sin((q - 0.7) / 0.3 * Math.PI)) : 1 - q);
        for (let j = a; j < b; j++) arr[j * 3 + 1] = base[j * 3 + 1] + off;
        shown = b;
        if (q >= 1 && i === live) { live++; landed = i + 1; }
      }
      geo.setDrawRange(0, Math.max(shown, live ? ends[live - 1] : 0));
      geo.attributes.position.needsUpdate = true;
      return landed; // 1-based number of a piece that has just settled, or 0
    } };
  }
  const work = { id: 0, def: null, stage: 0, built: null, glass: null, grow: null, growGlass: null, roof: null, mode: 'rest', t: 0, hurry: 1, last: 0, want: 0, armed: false };
  function fold(geo) { // add a finished stage to the one built mesh
    geo.setDrawRange(0, Infinity);
    const old = work.built;
    work.built = mk(old ? mergeGeometries([old.geometry, geo]) : geo.clone(), mat, true, true, site);
    if (old) { site.remove(old); old.geometry.dispose(); }
  }
  // scaffolding stands along the front and left while the shell goes up
  let scaffold = null;
  function raiseScaffold() {
    const { W, D, top } = work.def;
    scaffold = mk(P((s) => {
      const lv = Math.max(2, Math.round(top / 1.9)), H = top + 0.5, run = (ax, az, bx, bz, n) => { // two rows of poles, planks and braces
        const dx = (bx - ax) / n, dz = (bz - az) / n, l = Math.hypot(bx - ax, bz - az), ox = -(bz - az) / l * 0.55, oz = (bx - ax) / l * 0.55;
        for (let i = 0; i <= n; i++) for (const k of [0, 1]) s.beam('#c9ced6', 0.035, [ax + dx * i + ox * k, 0, az + dz * i + oz * k], [ax + dx * i + ox * k, H, az + dz * i + oz * k], 4);
        for (let q = 1; q <= lv; q++) { const y = q * top / lv - 0.3; s.box(WOOD, Math.abs(bx - ax) > 0.1 ? l + 0.3 : 0.6, 0.07, Math.abs(bx - ax) > 0.1 ? 0.6 : l + 0.3, (ax + bx + ox) / 2, y, (az + bz + oz) / 2); s.beam(ORANGE, 0.03, [ax + ox, y + 0.55, az + oz], [bx + ox, y + 0.55, bz + oz], 3); if (q < lv) s.beam('#c9ced6', 0.03, [ax + ox + dx * (q % n), y, az + oz + dz * (q % n)], [ax + ox + dx * (q % n + 1), y + top / lv, az + oz + dz * (q % n + 1)], 3); }
      };
      run(-W / 2 - 0.1, D / 2 + 0.18, -W / 2 + 2.3, D / 2 + 0.18, 2); run(-W / 2 - 0.22, -D / 2, -W / 2 - 0.22, D / 2 - 0.3, 2);
    }), mat, true, false, site);
  }
  function dropScaffold() { if (scaffold) { site.remove(scaffold); scaffold.geometry.dispose(); scaffold = null; } }
  function newPlot(id) {
    work.id = id; work.def = DESIGNS[id](); work.stage = 0;
    paintBoard(work.def.name, work.def.col);
  }
  const CARGO = { 1: 'frame', 2: 'floors', 3: 'walls', 4: 'windows' };
  function showNextLoad() {
    for (const k in cargo) cargo[k].visible = false;
    const c = cargo[CARGO[work.stage]];
    if (c) { c.visible = true; c.position.set(YARD[0], 0.05, YARD[1]); c.rotation.y = 0; }
    if (work.roof) { site.remove(work.roof); work.roof.geometry.dispose(); work.roof = null; }
  }
  function startGrow(i) {
    const d = work.def;
    work.grow = grower(d.stages[i], mat, site);
    if (i === 4) work.growGlass = grower(d.glass, glassMat, site);
    work.last = 0;
  }
  function endGrow() {
    const g = work.grow; g.geo.attributes.position.array.set(g.base); g.geo.attributes.position.needsUpdate = true; fold(g.geo); site.remove(g.mesh); g.geo.dispose(); work.grow = null;
    if (work.growGlass) { const q = work.growGlass; q.geo.attributes.position.array.set(q.base); q.geo.attributes.position.needsUpdate = true; q.geo.setDrawRange(0, Infinity); work.glass = q.mesh; work.growGlass = null; }
    work.stage++;
    if (work.stage === 3) raiseScaffold();
    if (work.stage === 5) { // closed in: keep only what can still be seen, not the steel and pads inside
      dropScaffold();
      const q = work.def.stages, g = work.built.geometry;
      work.built.geometry = mergeGeometries([...q[0].slice(0, 5), q[0][q[0].length - 1], ...q[2].slice(-3), ...q[3], ...q[4]]); g.dispose();
    }
    showNextLoad();
  }

  // the opening ceremony: a ribbon in two halves, and the biggest scissors on site
  const ribbon = [node(site), node(site)];
  ribbon.forEach((g, i) => { const d = i ? 1 : -1, s = sink(); for (let k = 0; k < 6; k++) s.box(k % 2 ? '#ff5a78' : '#e8304f', 0.36, 0.26, 0.04, -d * (0.18 + k * 0.33), 0, 0); s.cyl(MUSTARD, 0.05, 0.05, 1.15, 6, 0.06 * d, -0.42, 0).ball(MUSTARD, 0.1, 0.1, 0.1, 0.06 * d, 0.2, 0, 0); if (i) s.ball('#ff5a78', 0.24, 0.16, 0.08, -1.98, 0.02, 0.05, 0); mk(s.done(), mat, false, false, g); g.position.set(d * 2, 1.0, 0); g.visible = false; });
  const blades = [node(site), node(site)];
  blades.forEach((g, i) => { const d = i ? 1 : -1, s = sink(); s.ext('#e3e9ef', [[-0.1, 0], [0.06, 0.09], [1.15, 0.02], [1.15, 0], [0.06, -0.06]], 0.05, d * 0.03).add(prep(new THREE.TorusGeometry(0.2, 0.06, 5, 9), C(i ? '#ff8a2a' : '#ffc02a')).rotateY(Math.PI / 2).translate(d * 0.03, -0.14 * d, -0.48)).beam('#e3e9ef', 0.04, [d * 0.03, 0, 0], [d * 0.03, -0.09 * d, -0.32], 4); mk(s.done().rotateY(Math.PI / 2).rotateZ(-Math.PI / 2), mat, false, false, g); g.visible = false; });
  // ================================================================ THE CRANE
  // A queue of steps; every axis speeds up and slows down on its own, and the load swings from the acceleration.
  const HIGH = 11.0, crane = { th: 1.9, r: 5, y: HIGH, vt: 0, vr: 0, vy: 0, sx: 0, sz: 0, ux: 0, uz: 0, px: 0, pz: 0, qx: 0, qz: 0, wait: 0, q: [], load: null, h: 0, hx: 0, hz: 0, sp: 1, gag: 0, box: 0 };
  const hookAt = V(), loadAt = V();
  craneBox.position.set(IDLE_A[0], 0, IDLE_A[1]);
  const toPlace = (x, z, o = {}) => ({ th: Math.atan2(x - CX, z - CZ), r: Math.hypot(x - CX, z - CZ), ...o });
  const attach = (o, h, hx, hz) => () => { crane.load = o; crane.h = h; crane.hx = hx; crane.hz = hz; audio.play('cs_clank', o.position, 0.5); };
  const letGo = (y = 0) => () => { if (crane.load) crane.load.position.y = y; crane.load = null; };
  function idleCrane() {
    const [a, b] = crane.box ? [IDLE_B, IDLE_A] : [IDLE_A, IDLE_B];
    crane.q.push({ y: HIGH }, toPlace(...a), { y: 1.9, do: attach(craneBox, 1.05, 0.55, 0.5) }, { wait: 0.5 }, { y: 6 }, toPlace(...b), { wait: 0.6 }, { y: 1.88, do: () => { letGo(0)(); crane.box ^= 1; } }, { wait: 1 }, { y: HIGH }, { wait: 3 });
  }
  function takeCrane() { // drop whatever it was doing; a pallet in the air goes back where it came from
    if (crane.load === craneBox) { const p = crane.box ? IDLE_B : IDLE_A; emit(12, craneBox.position.x, craneBox.position.y + 0.5, craneBox.position.z, FX.dust); craneBox.position.set(p[0], 0, p[1]); emit(12, p[0], 0.5, p[1], FX.dust); }
    crane.load = null; crane.q.length = 0; crane.wait = 0;
  }
  const axis = (d, v, max, acc, dt, gain) => { const want = Math.max(-max, Math.min(max, d * gain)), k = acc * dt; return v + Math.max(-k, Math.min(k, want - v)); };
  function stepCrane(dt) {
    const c = crane, sp = c.sp * (work.mode === 'fetch' ? work.hurry : 1);
    if (!c.q.length) idleCrane();
    const s = c.q[0];
    if (s.th !== undefined && !s.set) { s.set = true; s.th = c.th + mod(s.th - c.th + Math.PI, TAU) - Math.PI; }
    const dT = (s.th === undefined ? c.th : s.th) - c.th, dR = (s.r === undefined ? c.r : s.r) - c.r, dY = (s.y === undefined ? c.y : s.y) - c.y;
    const gain = sp > 1 ? 5.5 : 2.6, tol = sp > 1 ? 4 : 1; // a tapped job hustles
    c.vt = axis(dT, c.vt, 0.42 * sp * (sp > 1 ? 1.35 : 1), 0.5 * sp * sp, dt, gain); c.vr = axis(dR, c.vr, 1.6 * sp, 3 * sp * sp, dt, gain); c.vy = axis(dY, c.vy, 2.1 * sp * (sp > 1 ? 1.7 : 1), 5 * sp * sp, dt, gain);
    c.th += c.vt * dt; c.r += c.vr * dt; c.y += c.vy * dt;
    if (Math.abs(dT) < 0.015 * tol && Math.abs(dR) < 0.05 * tol && Math.abs(dY) < 0.05 * tol) { c.wait += dt * sp; if (c.wait >= (s.wait || 0)) { c.wait = 0; c.q.shift(); if (s.do) s.do(); } }
    // pendulum
    const x = CX + Math.sin(c.th) * c.r, z = CZ + Math.cos(c.th) * c.r;
    if (dt > 0) {
      const wx = (x - c.px) / dt, wz = (z - c.pz) / dt, L = Math.max(JIB_Y - c.y, 1.5);
      if (c.on) { const ax = Math.max(-9, Math.min(9, (wx - c.qx) / dt)), az = Math.max(-9, Math.min(9, (wz - c.qz) / dt)); c.ux += (-9.8 / L * c.sx - 0.9 * c.ux - ax) * dt; c.uz += (-9.8 / L * c.sz - 0.9 * c.uz - az) * dt; c.sx = Math.max(-1.1, Math.min(1.1, c.sx + c.ux * dt)); c.sz = Math.max(-1.1, Math.min(1.1, c.sz + c.uz * dt)); }
      c.on = true; c.qx = wx; c.qz = wz; c.px = x; c.pz = z;
    }
    craneTop.rotation.y = c.th; trolley.position.set(0, -0.02, c.r);
    hookAt.set(x + c.sx, c.y, z + c.sz); hook.position.copy(hookAt); hook.rotation.y = c.th;
    for (const d of [0, 1]) { const e = d ? 0.16 : -0.16; p1.set(x + Math.cos(c.th) * e, JIB_Y - 0.1, z - Math.sin(c.th) * e); p2.set(hookAt.x + Math.cos(c.th) * e, c.y + 0.28, hookAt.z - Math.sin(c.th) * e); rod(14 + d, p1, p2, 0.022); }
    if (c.load) {
      loadAt.set(hookAt.x, c.y - 0.8 - c.h, hookAt.z); c.load.position.copy(loadAt);
      p1.copy(hookAt).y -= 0.32;
      for (let i = 0; i < 4; i++) { p2.set(loadAt.x + (i & 1 ? 1 : -1) * c.hx, loadAt.y + c.h, loadAt.z + (i & 2 ? 1 : -1) * c.hz); rod(16 + i, p1, p2, 0.02); }
    } else for (let i = 0; i < 4; i++) rods.setMatrixAt(16 + i, ZERO);
  }

  // ================================================================ BUILDING, STAGE BY STAGE
  const crate = mk((() => { const s = sink(); s.box('#d9a566', 2.2, 0.9, 1.6, 0, 0.5, 0).box('#b9803f', 2.24, 0.1, 0.3, 0, 0.93, 0).box(WOOD, 2.3, 0.1, 1.7, 0, 0.03, 0); for (const z of [-0.81, 0.81]) for (const x of [-0.5, 0.5]) s.box(RED, 0.12, 0.3, 0.02, x, 0.34, z).add(prep(new THREE.CylinderGeometry(0, 0.24, 0.3, 4), C(RED)).rotateY(Math.PI / 4).scale(1, 1, 0.06).translate(x, 0.62, z)); return s.done(); })());
  crate.visible = false; cargo.roof = crate; CARGO[5] = 'roof';
  const SIZE = { frame: [0.47, 0.3, 1.5], floors: [0.58, 1.1, 0.9], walls: [1.35, 0.95, 0.4], windows: [1.17, 0.6, 0.4], roof: [0.98, 1, 0.7] }; // height, and where the slings go
  const FRONT = () => V(BX, 1.2, BZ + work.def.D / 2 + 0.6);
  function build() {
    const w = work;
    if (w.mode !== 'rest') { w.hurry = 2.4; crew.forEach((c) => { c.wave = Math.max(c.wave, 0.8); }); audio.play('cs_toot', FRONT(), 0.6, 1.25); return; } // tapped again: get a move on!
    w.hurry = 1; w.t = 0;
    audio.play('cs_toot', FRONT(), 0.7);
    if (tea.on) endTea();
    if (w.stage === 0) { w.mode = 'grow'; startGrow(0); audio.play('cs_pour', CHUTE); return; }
    if (w.stage < 6) { w.mode = 'fetch'; w.armed = false; crew.forEach((c) => { c.wave = 1.1; }); return; } // stepWork sends the crane once it is free
    if (w.stage === 6) { w.mode = 'party'; audio.play('cs_fanfare', null, 0.9); return; }
    w.mode = 'pack'; audio.play('cs_pack', FRONT());
  }
  function sendCrane() {
    const w = work, key = CARGO[w.stage], [h, hx, hz] = SIZE[key], o = cargo[key], d = w.def;
    takeCrane(); crane.sp = 4;
    crane.q.push(toPlace(...YARD, { y: Math.max(Math.min(crane.y, 7), 4) }), { y: 0.05 + h + 0.8, do: attach(o, h, hx, hz) }, { y: 7.5 }, toPlace(BX, BZ, { y: HIGH }));
    if (w.stage < 5) crane.q.push({ y: Math.min(d.top + 1.6 + h, HIGH), do: () => { emit(16, loadAt.x, loadAt.y, loadAt.z, FX.dust); crane.load = null; o.visible = false; w.mode = 'grow'; w.t = 0; startGrow(w.stage); crane.sp = 1; } }, { y: HIGH });
    else crane.q.push({ wait: 0.2, do: () => { // the flat-pack roof unfolds in mid-air
      o.visible = false; w.roof = mk(d.stages[5][0], mat, true, true); w.roof.frustumCulled = false; w.roof.geometry.computeBoundingBox();
      crane.load = w.roof; crane.h = Math.min(w.roof.geometry.boundingBox.max.y, 2.6); crane.hx = 1.9; crane.hz = 1.4; w.pop = 0;
      emit(26, loadAt.x, loadAt.y, loadAt.z, FX.party); audio.play('cs_boing', loadAt);
    } }, { wait: 0.9 }, { y: d.top + 0.8 + 0.02 + Math.min(roofTop(), 2.6), do: () => {
      crane.load = null; const g = w.roof.geometry; g.translate(0, d.top, 0); w.roof.visible = false; fold(g); w.stage++; w.mode = 'rest'; showNextLoad(); crane.sp = 1;
      for (let i = 0; i < 10; i++) emit(3, BX + (i / 9 - 0.5) * d.W, d.top + 0.1, BZ + d.D / 2 + 0.3, FX.dust); audio.play('cs_thud', FRONT()); crew.forEach((c) => { c.jump = 1.6; });
    } }, { wait: 0.3 }, { y: HIGH });
  }
  const roofTop = () => { const g = work.def.stages[5][0]; g.computeBoundingBox(); return g.boundingBox.max.y; };
  const FROM = [(i) => (i === work.grow.count - 1 ? -0.42 : 1.3), () => 1.5, () => 1.4, () => 1.6, () => 0.9];
  const SECS = [4.2, 3.4, 2.4, 3.6, 3.2];
  function stepWork(dt) {
    const w = work, d = w.def;
    if (w.mode === 'rest') return;
    w.t += dt * w.hurry;
    if (w.mode === 'fetch') {
      if (!w.armed && !crane.gag) { w.armed = true; sendCrane(); }
      if (w.roof && w.pop < 1) { w.pop = Math.min(w.pop + dt * 1.6, 1); const k = Math.max(pop(w.pop), 0.05); w.roof.scale.set(k, 0.3 + 0.7 * k, k); }
    } else if (w.mode === 'grow') {
      const k = clamp01(w.t / SECS[w.stage]), n = w.grow.step(k, FROM[w.stage]), s = w.stage;
      if (w.growGlass) w.growGlass.step(clamp01(k * 1.15 - 0.1), FROM[4]);
      if (n) { const m = w.grow.mid[n - 1]; emit(3, BX + m.x, m.y, BZ + m.z, s === 4 ? FX.party : FX.dust, 0.6); audio.play(s === 4 ? 'cs_tink' : s === 1 ? 'cs_clank' : 'cs_tock', m, 0.55, 0.85 + n / w.grow.count * 0.6); }
      if (s === 0) { mixer.v = k > 0.45 ? 9 : 4; if (k > 0.55 && k < 0.97) emit(2, CHUTE.x - 0.1, 0.78, CHUTE.z, FX.concrete); }
      if (k >= 1) { endGrow(); w.mode = 'rest'; w.hurry = 1; crew.forEach((c) => { c.jump = 1.1; }); audio.play('cs_done', FRONT(), 0.8, 0.9 + s * 0.07); }
    } else if (w.mode === 'party') {
      const t = w.t, z = d.D / 2 + 1.0, cut = 2.5;
      ribbon.forEach((g, i) => { const e = i ? 1 : -1, f = ss(cut, cut + 0.5, t); g.visible = t < 5.2; g.position.set(e * 2, 1.0, z); g.scale.setScalar(Math.max(pop(t / 0.7) * (1 - ss(4.7, 5.2, t)), TINY)); g.children[0].scale.set(1 - 0.75 * f, 1 + 0.9 * f, 1); });
      blades.forEach((g, i) => { const e = i ? 1 : -1, open = 0.55 * (1 - ss(cut - 0.35, cut, t)) + 0.12 * Math.sin(t * 9) * ss(0.8, 1.2, t) * (1 - ss(1.8, 2, t)); g.visible = t > 0.4 && t < 4.4; g.position.set(0, 1.75 + 0.08 * Math.sin(t * 3) + 4 * (1 - ss(0.4, 1.7, t) + ss(3.4, 4.4, t)), z + 0.1); g.rotation.z = e * open; g.scale.setScalar(1.7 * Math.max(1 - ss(4, 4.4, t), TINY)); });
      if (t >= cut && w.last < cut) { audio.play('cs_snip', FRONT()); emit(50, BX, 1.4, BZ + z, FX.party); audio.play('cs_cheer', null, 0.9); crew.forEach((c) => { c.jump = 4; }); lights.party = 4; }
      for (let i = 0; i < 6; i++) { const at = 2.8 + i * 0.5; if (t >= at && w.last < at) { emit(26, BX + (i % 2 ? -1 : 1) * (d.W / 2 + 0.4), i > 2 ? d.top + 1.5 : 1.2, BZ + (i % 3 ? d.D / 2 : 0), FX.party, 1.2); audio.play('cs_popper', FRONT(), 0.7, 0.9 + i * 0.06); } }
      if (t > 6.4) { w.mode = 'rest'; w.stage = 7; paintBoard(d.name, d.col, 'NOW OPEN!'); }
    } else if (w.mode === 'pack') { // the whole thing winds itself back into the ground
      const k = clamp01(w.t / 2.4), e = ss(0.15, 1, k);
      site.rotation.y = e * e * TAU * 1.5; site.scale.set(1 - 0.75 * e + 0.12 * Math.sin(k * 30) * (1 - k), Math.max(1 + 0.18 * Math.sin(k * 9) * (1 - k) - e * 0.99, TINY), 1 - 0.75 * e);
      if (Math.random() < 0.7) emit(2, BX + (Math.random() - 0.5) * 7, 0.3, BZ + (Math.random() - 0.5) * 6, FX.dust, 1.5);
      if (k >= 1) {
        for (const o of [w.built, w.glass]) if (o) { site.remove(o); o.geometry.dispose(); }
        w.built = w.glass = null; site.rotation.y = 0; site.scale.setScalar(1);
        emit(30, BX, 0.4, BZ, FX.party); w.mode = 'rest'; newPlot((w.id + 1) % DESIGNS.length); showNextLoad(); build();
      }
    }
    w.last = w.t;
  }

  // ================================================================ EXCAVATOR AND TRUCK
  // Arm poses are [slew, reach, height of the bucket pin, bucket angle]; two-bone maths does the rest.
  const PY = Math.atan2(PIT[0] - EX, PIT[1] - EZ), SY = Math.atan2(SPOIL[0] - EX, SPOIL[1] - EZ);
  const exc = { p: [PY, 3.6, 2.4, -1.4], a: [PY, 3.6, 2.4, -1.4], b: null, t: 0, dur: 1, q: [], full: 0, act: null, digs: 0, shake: 0 };
  const go = (p, dur, act) => exc.q.push({ p, dur, act });
  function digCycle() {
    go([PY, 4.3, 1.5, -0.9], 0.8); go([PY, 4.25, 0.35, -1.2], 0.6, () => { emit(5, PIT[0] - 0.4, 0, PIT[1], FX.dirt); audio.play('cs_dig', PIT3, 0.4); });
    go([PY, 3.3, -0.05, -2.0], 0.8, () => { exc.full = 1; emit(6, PIT[0] + 0.4, -0.2, PIT[1], FX.dirt); }); go([PY, 3.0, 0.9, -2.95], 0.7); go([PY, 3.1, 2.9, -3.0], 0.8, () => { exc.full = 1; exc.choose = true; });
  }
  function swingOut() {
    if (haul.phase === 'load' && haul.fill < 0.98) { go([0.02, 3.5, 3.35, -3.0], 1.3); go([0.0, 3.55, 3.25, -1.25], 0.6, () => { exc.full = 0; haul.fill = Math.min(haul.fill + 0.34, 1); truckBump = 1; emit(12, EX + 0.05, 2.5, LANE_A, FX.pour); audio.play('cs_dirt', truck.position, 0.45); }); go([-0.75, 3.4, 3.0, -1.5], 0.8, () => { exc.clear = true; }); go([PY, 3.6, 2.3, -1.1], 0.7); } else if (haul.fill >= 0.98 || haul.phase !== 'load') {
      go([SY, 3.7, 2.7, -3.0], 1.1); go([SY, 3.85, 2.6, -1.2], 0.6, () => { exc.full = 0; emit(10, SPOIL[0], 1.9, SPOIL[1], FX.pour); audio.play('cs_dirt', house.position, 0.3); }); go([PY, 3.6, 2.4, -1.1], 1.0); go([PY, 3.7, 2.3, -1.2], 1.2);
    }
  }
  const PIT3 = V(PIT[0], 0, PIT[1]);
  function poseArm([yaw, r, y, c]) {
    house.rotation.y = yaw;
    const dr = r - PIV[0], dy = y - 0.82 - PIV[1], D = Math.min(Math.max(Math.hypot(dr, dy), 1.0), L1 + L2 - 0.02), up = Math.atan2(dy, dr);
    const a = up + Math.acos(clamp01((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D))), b = Math.atan2(Math.sin(up) * D - L1 * Math.sin(a), Math.cos(up) * D - L1 * Math.cos(a));
    boom.rotation.x = -a; stick.rotation.x = a - b; bucket.rotation.x = b - c;
    house.updateMatrixWorld(true);
    const at = (o, x, yy, z, v) => v.set(x, yy, z).applyMatrix4(o.matrixWorld);
    ram(0, at(house, 0.38, 0.35, 1.0, p1), at(boom, 0.26, 0.5, 1.15, p2), 0.075); ram(2, at(house, -0.12, 0.35, 1.0, p1), at(boom, -0.26, 0.5, 1.15, p2), 0.075);
    ram(4, at(boom, 0, 1.02, 1.3, p1), at(stick, 0, 0.3, -0.45, p2), 0.075); ram(6, at(stick, 0, 0.3, 0.15, p1), at(bucket, 0, 0.3, 0.12, p2), 0.06);
  }
  function stepExc(dt) {
    const e = exc;
    if (!e.b) {
      if (!e.q.length) { if (e.choose) { e.choose = false; swingOut(); } else digCycle(); }
      const s = e.q.shift(); for (let i = 0; i < 4; i++) e.a[i] = e.p[i]; e.b = s.p; e.dur = s.dur; e.act = s.act; e.t = 0;
    }
    e.t = Math.min(e.t + dt, e.dur);
    const k = ss(0, 1, e.t / e.dur); for (let i = 0; i < 4; i++) e.p[i] = lerp(e.a[i], e.b[i], k);
    if (e.t >= e.dur) { const f = e.act; e.b = e.act = null; if (f) f(); }
    scoop.visible = e.full > 0;
    poseArm(e.p);
  }

  const OUT = roadOf([LOAD_X, LANE_A, 9, LANE_A], [9, 10.7, 3.5, -Math.PI / 2, 0]);
  const BACK = roadOf([TIP_X, 10.7, TIP_X, TIP_Z]);
  const HOME = roadOf([TIP_X, TIP_Z, TIP_X, 8.7], [10, 8.7, 2.5, 0, Math.PI / 2], [10, LANE_B, -12.5, LANE_B], [-12.5, 9.2, 2, Math.PI / 2, Math.PI * 1.5], [-12.5, LANE_A, LOAD_X, LANE_A]);
  const haul = { phase: 'load', s: 0, v: 0, fill: 0.34, bed: 0, roll: 0, steer: 0, wait: 0, x: LOAD_X, z: LANE_A, yaw: Math.PI / 2, bend: 0, party: 0, lift: 0, beep: 0, heap: 0 };
  let truckBump = 0, pitch = 0;
  function stepTruck(dt) {
    const h = haul, road = h.phase === 'out' ? OUT : h.phase === 'back' ? BACK : h.phase === 'home' ? HOME : null;
    let v = 0;
    if (road && h.party <= 0) {
      const left = road.len - h.s, top = h.phase === 'back' ? 1.9 : 3.6 / (1 + Math.abs(h.bend) * 1.6);
      v = Math.min(h.v + 2.6 * dt, top, Math.sqrt(2 * 2.2 * left) + 0.05);
    }
    const acc = (v - h.v) / Math.max(dt, 0.001); h.v = v;
    const back = h.phase === 'back' ? -1 : 1;
    if (road) {
      h.s += v * dt; road.at(h.s, h); if (back < 0) h.yaw += Math.PI;
      if (h.phase === 'back') { h.beep -= dt; if (h.beep < 0 && h.party <= 0) { h.beep = 0.75; audio.play('cs_beep', h, 0.5); } }
      if (h.s >= road.len - 0.03 && h.party <= 0) { h.s = 0; h.v = 0; h.phase = { out: 'turn', back: 'tip', home: 'load' }[h.phase]; h.wait = 0; if (h.phase === 'load') h.fill = 0; }
    } else if (h.phase === 'load') { if (h.fill >= 0.98 && exc.clear) { h.wait += dt; if (h.wait > 0.5 && h.party <= 0) { h.phase = 'out'; h.s = 0; h.wait = 0; audio.play('cs_toot', h, 0.35); } } else { h.wait = 0; exc.clear = false; } } else if (h.phase === 'turn') { h.wait += dt; if (h.wait > 0.7) { h.phase = 'back'; h.wait = 0; } } else if (h.phase === 'tip' && dozerOut() && h.party <= 0) {
      h.wait += dt; const t = h.wait;
      h.lift = ss(0.2, 1.7, t) * (1 - ss(3.4, 4.7, t));
      if (t > 1.0 && t < 3 && h.fill > 0) { const q = Math.min(dt * 0.62, h.fill); h.fill -= q; tip.size = Math.min(tip.size + q, 1.15); if (Math.random() < 0.7) emit(2, h.x, 0.95, h.z - 2.2, FX.pour); if (!h.said) { h.said = true; audio.play('cs_dirt', h, 0.6); } }
      if (t > 3) h.fill = 0;
      if (t > 4.7) { h.phase = 'home'; h.s = 0; h.wait = 0; h.lift = 0; h.said = false; }
    }
    // a tap: it stops where it is, throws up its tub and pours out bouncy balls
    let bed = h.lift;
    if (h.party > 0) {
      h.party -= dt; const t = 3.4 - h.party; bed = Math.max(bed, ss(0.1, 0.8, t) * (1 - ss(2.5, 3.3, t)));
      if (t > 0.7 && t < 2.2 && Math.random() < 0.8) { emit(1, h.x - Math.sin(h.yaw) * 2.3, 1.2, h.z - Math.cos(h.yaw) * 2.3, FX.balls); }
    }
    h.bed += (bed - h.bed) * ease(9, dt);
    truckBump *= Math.exp(-5 * dt); pitch += (Math.max(-0.05, Math.min(0.05, -acc * 0.014)) - pitch) * ease(6, dt);
    truck.position.set(h.x, 0, h.z); truck.rotation.y = h.yaw;
    const wheelie = h.party > 0 ? 0.26 * Math.sin(clamp01((3.4 - h.party) / 0.7) * Math.PI) : 0;
    body.position.y = 0.03 * Math.sin(h.s * 5.1) * Math.min(h.v, 1) - 0.09 * truckBump * Math.cos((1 - truckBump) * 9);
    body.rotation.set(pitch - wheelie, 0, 0.012 * Math.sin(h.s * 3.3) * Math.min(h.v, 1)); if (wheelie) body.position.y += 0.35 * wheelie * 4 * 0.5;
    tub.rotation.x = -h.bed * 0.92;
    load.visible = h.fill > 0.03; load.scale.set(0.75 + 0.25 * h.fill, 0.15 + 0.85 * h.fill, 0.7 + 0.3 * h.fill); load.position.z = -h.bed * 0.35;
    h.roll += v * back * dt / 0.42; h.steer += (Math.max(-0.5, Math.min(0.5, h.bend * 2.4)) - h.steer) * ease(6, dt);
    truck.updateMatrixWorld(true);
    TW.forEach(([x, z], i) => wheel(i, truck.matrixWorld, x, 0.42 + (i < 2 ? wheelie * 1.6 : 0), z, 0.42, 0.34, h.roll, i < 2 ? h.steer : 0));
    p1.set(0, 0.62, -0.2).applyMatrix4(body.matrixWorld); p2.set(0, 0.05, 1.5).applyMatrix4(tub.matrixWorld); ram(8, p1, p2, 0.09);
    if (v > 2.2 && Math.random() < 0.25) emit(1, h.x - Math.sin(h.yaw) * 1.7, 0.2, h.z - Math.cos(h.yaw) * 1.7, FX.dust, 0.7);
  }

  // ================================================================ BULLDOZER
  const DOZ_HOME = 16.3, DOZ_END = 11.0, tip = { size: 0.7 };
  const doz = { x: DOZ_HOME, v: 0, phase: 'wait', wait: 2, push: 0, up: 0.35, tread: 0, gag: 0, big: 1, yaw: 0 };
  const dozerOut = () => doz.x > 15.6 && doz.phase === 'wait';
  const PLATE = 17, cleats = inst(prep(new THREE.BoxGeometry(0.56, 0.05, 0.12), C('#4a4c55')), PLATE * 4, mat, false);
  { // the excavator's own tracks never move, so theirs are placed once
    mat4.makeRotationY(0.35).setPosition(EX, 0.02, EZ);
    for (let i = 0; i < PLATE; i++) for (const e of [0, 1]) plate(PLATE * 2 + i * 2 + e, mat4, e ? 0.92 : -0.92, i / PLATE, 3.3, 0.38);
  }
  function plate(i, m, x, u, len, r) { // one track plate, u 0..1 round the loop
    const h = len - 2 * r, per = 2 * h + TAU * r; let s = mod(u, 1) * per, y, z, a;
    if (s < h) { z = -h / 2 + s; y = 0; a = 0; } else if ((s -= h) < Math.PI * r) { const q = s / r; z = h / 2 + Math.sin(q) * r; y = r - Math.cos(q) * r; a = -q; } else if ((s -= Math.PI * r) < h) { z = h / 2 - s; y = 2 * r; a = Math.PI; } else { const q = (s - h) / r; z = -h / 2 - Math.sin(q) * r; y = r + Math.cos(q) * r; a = Math.PI - q; }
    quat.setFromEuler(eul.set(a, 0, 0, 'XYZ')); cleats.setMatrixAt(i, mat4b.compose(tmp3.set(x, y, z), quat, ONE).premultiply(m));
  }
  function stepDozer(dt) {
    const d = doz; let v = 0;
    if (d.gag > 0) { d.gag -= dt; } else if (d.phase === 'wait') {
      d.wait -= dt; d.up += (0.35 - d.up) * ease(4, dt);
      if (d.wait <= 0 && haul.phase !== 'back' && haul.phase !== 'tip' && haul.phase !== 'turn') { d.phase = 'push'; }
    } else if (d.phase === 'push') {
      d.up += (-0.06 - d.up) * ease(5, dt); v = -Math.min(1.5, Math.sqrt(3 * Math.max(d.x - DOZ_END, 0)) + 0.05);
      const edge = d.x - 2.1, reach = TIP_X + 1.2 * tip.size;
      if (edge < reach && tip.size > 0.02) { const q = Math.min(tip.size, dt * 0.75); tip.size -= q; d.push = Math.min(d.push + q * 1.1, 1.1); } else d.push = Math.min(d.push + dt * 0.06, 1.1);
      if (Math.random() < 0.2) emit(1, edge, 0.4, DOZ_Z, FX.dirt, 0.7);
      if (d.x <= DOZ_END + 0.03) { d.phase = 'back'; d.wait = 0.5; }
    } else { // back up, blade raised; what it pushed joins the mound
      if (d.push > 0) { const q = Math.min(d.push, dt * 1.4); d.push -= q; d.big = Math.min(d.big + q * 0.12, 1.22); }
      d.wait -= dt; d.up += (0.4 - d.up) * ease(4, dt);
      if (d.wait < 0) { v = Math.min(1.7, Math.sqrt(3 * Math.max(DOZ_HOME - d.x, 0)) + 0.05); if (d.x >= DOZ_HOME - 0.03) { d.phase = 'wait'; d.wait = 5; tip.size = Math.max(tip.size, 0); } }
    }
    d.big += (1 - d.big) * dt * 0.02;
    d.v += (v - d.v) * ease(5, dt); d.x = Math.min(Math.max(d.x + d.v * dt, DOZ_END), DOZ_HOME); d.tread -= d.v * dt;
    const g = d.gag > 0 ? 1 - d.gag / 2.6 : 0, heave = g ? Math.sin(clamp01(g / 0.35) * Math.PI) : 0;
    dozer.position.set(d.x, 0.02 + 0.015 * Math.sin(d.tread * 9), DOZ_Z); dozer.rotation.set(-heave * 0.16, -Math.PI / 2, 0, 'YXZ');
    blade.rotation.x = -(d.up * 0.55) - heave * 0.6; blade.position.y = 0.42;
    dozer.updateMatrixWorld(true);
    for (let i = 0; i < PLATE; i++) for (const e of [0, 1]) plate(i * 2 + e, dozer.matrixWorld, e ? 0.82 : -0.82, i / PLATE - d.tread / 7.0, 3.0, 0.42);
    cleats.instanceMatrix.needsUpdate = true;
    for (const e of [0, 1]) { const x = e ? 0.42 : -0.42; ram(10 + e * 2, p1.set(x, 1.25, 1.2).applyMatrix4(dozer.matrixWorld), p2.set(x, 0.25, 1.82).applyMatrix4(blade.matrixWorld), 0.06); }
    tipHeap.visible = tip.size > 0.04; tipHeap.scale.set(0.45 + 0.6 * tip.size, tip.size, 0.45 + 0.6 * tip.size); tipHeap.position.x = Math.min(TIP_X, d.x - 2.2 + 1.3);
    if (d.phase !== 'push') tipHeap.position.x = TIP_X;
    pushHeap.visible = d.push > 0.04; pushHeap.scale.setScalar(Math.max(d.push, TINY)); pushHeap.position.set(Math.min(d.x, d.phase === 'back' ? DOZ_END : 99) - 2.65, 0, DOZ_Z);
    mound.scale.setScalar(d.big);
  }

  // ================================================================ ROLLER, FORKLIFT
  const roll = { x: -5, v: 0, dir: 1, wait: 0, gag: 0, squash: 0 };
  const COURT = [-3.7, -1.2, 1.3];
  function stepRoller(dt) {
    const r = roll; let want;
    if (r.gag > 0) {
      const from = r.gag === 1; // 1: hurry back to the start, 2: flatten the cones
      want = from ? -Math.min(5, 1 + (r.x + 5.6) * 4) : Math.min(3.4, Math.sqrt(8 * Math.max(3.4 - r.x, 0)) + 0.05);
      if (from) { if (r.x < -5.5) { want = 0; r.wait += dt; if (r.wait > 0.55) { r.gag = 2; r.wait = 0; } } } else if (r.x > 3.35) { r.gag = 0; r.dir = -1; r.wait = 1.4; for (let i = 0; i < 3; i++) cone[i].spring = 0.35 + i * 0.18; }
    } else if (work.mode === 'party') { want = -Math.min(4, Math.max(r.x + 5.6, 0) * 3); r.dir = 1; r.wait = 1; } else if (r.wait > 0) { r.wait -= dt; want = 0; } else {
      const end = r.dir > 0 ? 3.4 : -5.6, left = (end - r.x) * r.dir; want = r.dir * Math.min(1.15, Math.sqrt(1.6 * Math.max(left, 0)) + 0.03);
      if (left < 0.04) { r.dir *= -1; r.wait = 0.8; }
    }
    r.v += (want - r.v) * ease(r.gag ? 9 : 5, dt); r.x += r.v * dt;
    roller.position.set(r.x, 0.1 + (r.v ? 0.008 * Math.sin(r.x * 40) : 0), ROLL_Z); roller.rotation.y = Math.PI / 2; roller.updateMatrixWorld();
    for (let i = 0; i < 2; i++) { quat.setFromEuler(eul.set(r.x / RR, 0, 0)); drums.setMatrixAt(i, mat4b.compose(tmp3.set(0, RR, i ? -1.0 : 1.06), quat, ONE).premultiply(roller.matrixWorld)); }
    drums.instanceMatrix.needsUpdate = true;
    if (r.gag === 2) COURT.forEach((x, i) => { if (!cone[i].flat && r.x + 1.06 > x - 0.05) { cone[i].flat = 1; audio.play('cs_splat', cone[i], 0.8, 0.9 + i * 0.15); emit(6, x, 0.3, ROLL_Z, FX.dust); } });
  }

  const FW = [[-0.46, 0.55, 0.27], [0.46, 0.55, 0.27], [-0.42, -0.72, 0.22], [0.42, -0.72, 0.22]];
  const F_S = FORK.s[0] - 1.63, F_A = FORK.a[1] + 1.63;
  const lift = { x: FORK.q[0], z: FORK.q[1], yaw: Math.PI / 2, h: 0.12, roll: 0, i: 0, t: 0, has: false, at: 's', gag: 0, spin: 0 };
  // [where to, facing, fork height, what happens]
  const TRIP = (from, to) => { const place = (k) => (k === 's' ? [[F_S, FORK.q[1]], Math.PI / 2] : [[FORK.q[0], F_A], Math.PI]), [pa, ya] = place(from), [pb, yb] = place(to); return [[FORK.q, ya, 0.0], [pa, ya, 0.0], [pa, ya, 0.55, 'take'], [FORK.q, ya, 0.3], [FORK.q, yb, 0.45], [pb, yb, 0.45], [pb, yb, 0.0, 'drop'], [FORK.q, yb, 0.0], [FORK.q, yb, 0.12, 'rest']]; };
  let trip = TRIP('s', 'a');
  boxes.position.set(FORK.s[0], 0, FORK.s[1]); boxes.rotation.y = Math.PI / 2;
  function stepFork(dt) {
    const f = lift; let up = 0;
    if (f.gag > 0) { f.gag -= dt; const k = 1 - f.gag / 4; up = 1.75 * swell(k, 0.25, 0.75); f.spin = ss(0.2, 0.8, k) * TAU * 2; if (f.gag <= 0) { f.spin = 0; f.gag = 0; } } else {
      const [p, yaw, h, act] = trip[f.i], dx = p[0] - f.x, dz = p[1] - f.z, dist = Math.hypot(dx, dz), dy = mod(yaw - f.yaw + Math.PI, TAU) - Math.PI, dh = h - f.h;
      const mv = Math.min(dist, dt * Math.min(1.7, 0.25 + dist * 2.2)); if (dist > 1e-4) { f.x += dx / dist * mv; f.z += dz / dist * mv; f.roll += mv * Math.sign(dx * Math.sin(f.yaw) + dz * Math.cos(f.yaw)) / 0.27; }
      f.yaw += Math.sign(dy) * Math.min(Math.abs(dy), dt * 1.3); f.h += Math.sign(dh) * Math.min(Math.abs(dh), dt * 0.55);
      if (dist < 0.01 && Math.abs(dy) < 0.01 && Math.abs(dh) < 0.01) { if (act === 'take') f.has = true; if (act === 'drop') { f.has = false; f.at = f.at === 's' ? 'a' : 's'; } f.t += dt; if (f.t > (act === 'rest' ? 2.5 : 0.25)) { f.t = 0; f.i++; if (f.i >= trip.length) { f.i = 0; trip = TRIP(f.at, f.at === 's' ? 'a' : 's'); } } }
    }
    fork.position.set(f.x, 0, f.z); fork.rotation.y = f.yaw + f.spin; carriage.position.y = f.h + up; fork.updateMatrixWorld(true);
    if (f.has) { boxes.position.set(0, f.h + up - 0.02, 1.63).applyMatrix4(fork.matrixWorld); boxes.rotation.set(Math.sin(f.gag * 9) * 0.07 * Math.min(up, 1), f.yaw + f.spin, Math.cos(f.gag * 7) * 0.09 * Math.min(up, 1)); }
    for (let i = 0; i < 4; i++) { const q = FW[i]; wheel(6 + i, fork.matrixWorld, q[0], q[2], q[1], q[2], 0.2, f.roll, i > 1 && f.gag > 0 ? 0.9 : 0); }
  }
  // ================================================================ WRECKING BALL AND WALL
  const PHI_HIT = Math.asin((WALL_F - 0.68 - BOOM_F) / ROPE), swing = { a: 0.05, v: 0, mode: 'idle', t: 0 };
  const boomTip = wAt(BOOM_F, 0, BOOM_Y);
  function knock() {
    wall.state = 'down'; wall.t = 0;
    const hit = wAt(WALL_F, 0, 2.0); audio.play('cs_smash', hit); emit(40, hit.x, 1.7, hit.z, FX.brick, 1.2); emit(20, hit.x, 1.0, hit.z, FX.dust, 2);
    wall.b.forEach((b, i) => {
      const row = Math.floor(i / COLS), u = (i % COLS) - (COLS - 1) / 2, near = 1 / (1 + 0.25 * Math.hypot(u, row - 6)), stay = row < 1 || (row < 3 && Math.abs(u) > 2.2);
      b.on = !stay; b.wait = Math.hypot(u * BL, (row - 6) * BH) * 0.09;
      const f = (1.6 + 3.4 * near) * (0.7 + Math.random() * 0.6) * (0.4 + row * 0.07);
      b.v.set(WD[0] * f + (WD[1] * u * 0.25), 1.2 + 2.2 * near * Math.random(), WD[1] * f - WD[0] * u * 0.25); b.w.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 9);
      b.floor = 0.15 + (Math.random() < 0.4 ? Math.random() * 0.45 : 0);
    });
  }
  function mend() {
    if (wall.state !== 'down' || wall.t < 1.2) return false;
    wall.state = 'mend'; wall.t = 0; for (const b of wall.b) { b.from.copy(b.p); b.fe.copy(b.e); }
    audio.play('cs_mend', wAt(WALL_F, 0, 1)); return true;
  }
  function strike() {
    if (swing.mode !== 'idle') return;
    if (wall.state === 'down') { mend(); return; }
    swing.mode = 'pull'; swing.t = 0; audio.play('cs_ball', boomTip);
  }
  let wallDirty = true;
  function stepWall(dt) {
    const s = swing;
    if (s.mode === 'pull') { s.t += dt; s.a += (-0.52 - s.a) * ease(3.4, dt); s.v = 0; if (s.t > 1.25) s.mode = 'swing'; } else {
      s.v += (-(9.8 / ROPE) * (s.mode === 'swing' ? 2.4 : 1) * Math.sin(s.a) - s.v * (s.mode === 'swing' ? 0.12 : 0.35)) * dt; s.a += s.v * dt;
      if (s.mode === 'swing' && s.v > 0 && s.a >= PHI_HIT && wall.state === 'up') { knock(); s.v *= 0.45; s.mode = 'idle'; }
      if (s.mode !== 'swing' && wall.state === 'up' && s.a > PHI_HIT - 0.02) { s.a = PHI_HIT - 0.02; s.v *= -0.2; }
      if (s.mode === 'swing' && s.v < 0 && s.a < 0) s.mode = 'idle';
      if (s.mode === 'idle' && Math.abs(s.a) < 0.03 && Math.abs(s.v) < 0.03) s.v += 0.05;
    }
    const f = BOOM_F + Math.sin(s.a) * ROPE; wAt(f, 0, BOOM_Y - Math.cos(s.a) * ROPE, ball.position); ball.rotation.set(0, WYAW, 0); ball.rotateX(-s.a);
    p2.copy(ball.position); p2.y += 0.6; rod(20, boomTip, p2, 0.035);
    const w = wall; w.t += dt;
    if (w.state === 'down') {
      if (w.t < 6) { wallDirty = true;
        for (const b of w.b) { if (!b.on || w.t < b.wait) continue; b.v.y -= 11 * dt; b.p.addScaledVector(b.v, dt); b.e.x += b.w.x * dt; b.e.y += b.w.y * dt; b.e.z += b.w.z * dt;
          if (b.p.y < b.floor) { b.p.y = b.floor; if (b.v.y < -1.2) { b.v.y *= -0.32; b.v.x *= 0.55; b.v.z *= 0.55; b.w.multiplyScalar(0.5); } else { b.v.set(0, 0, 0); b.w.set(0, 0, 0); const k = ease(9, dt), qx = Math.round(b.e.x / (Math.PI / 2)) * Math.PI / 2, qz = Math.round(b.e.z / (Math.PI / 2)) * Math.PI / 2; b.e.x += (qx - b.e.x) * k; b.e.z += (qz - b.e.z) * k; } } } }
      if (w.t > 26) mend();
    } else if (w.state === 'mend') { wallDirty = true; let all = true;
      for (let i = 0; i < BRICKS; i++) { const b = w.b[i], k = ss(0, 0.55, w.t - i * 0.022); if (k < 1) all = false; b.p.lerpVectors(b.from, b.home, k); b.p.y += Math.sin(k * Math.PI) * 1.3; b.e.set(lerp(b.fe.x, 0, k), lerp(b.fe.y, WYAW, k), lerp(b.fe.z, 0, k)); }
      if (all) { w.state = 'up'; emit(14, w.b[40].home.x, 2.9, w.b[40].home.z, FX.party); }
    }
    if (wallDirty) { for (let i = 0; i < BRICKS; i++) { const b = w.b[i]; quat.setFromEuler(eul.set(b.e.x, b.e.y, b.e.z, 'XYZ')); bricks.setMatrixAt(i, mat4.compose(b.p, quat, ONE)); } bricks.instanceMatrix.needsUpdate = true; wallDirty = false; }
  }

  // ================================================================ PEOPLE AND DOG
  const tea = { on: false, t: 0, next: 75 }, SH = V();
  function startTea() { if (tea.on || work.mode === 'party') return; tea.on = true; tea.t = 0; audio.play('cs_tea', TABLE3); }
  function endTea() { tea.on = false; tea.next = 90; }
  const TABLE3 = V(TABLE[0], 1, TABLE[1]);
  const PARK = [-2.8, 1.8];
  const place = (w, x, y, z, o) => { const c = Math.cos(w.yaw) * WS, s = Math.sin(w.yaw) * WS; return o.set(w.pos.x + x * c + z * s, w.pos.y + y * WS, w.pos.z - x * s + z * c); };
  const hand = (v, x, y, z, k) => { v.x += (x - v.x) * k; v.y += (y - v.y) * k; v.z += (z - v.z) * k; };
  function stepCrew(dt, t) {
    if (tea.on) { tea.t += dt; if (tea.t > 13) endTea(); else if (tea.t > 3 && Math.random() < 0.12) emit(1, TABLE[0] + 0.3, 1.1, TABLE[1], FX.steam); } else if (work.mode === 'rest' && (tea.next -= dt) < 0) startTea();
    for (let i = 0; i < WN; i++) {
      const w = crew[i], party = work.mode === 'party', away = (tea.on || party) && !w.stay, parking = party && w.held && w.x > -2.75, spot = away && !parking ? (party ? (i === 4 && w.parked ? w.parked : partySpots[i]) : seats[i]) : null;
      if (parking) { w.dir = -1; w.parked = PARK; } else if (!party) w.parked = null;
      let tx = w.hx, tz = w.hz, ty = w.hyaw, speed = party ? 3.2 : tea.on ? 2.1 : 1.8, carry = false;
      if (spot) { tx = spot[0]; tz = spot[1]; ty = party ? Math.atan2(camera.position.x - tx, camera.position.z - tz) : spot[2]; } else if (w.job === 'barrow') { // to and fro with the wheelbarrow
        const home = Math.abs(w.z - 1.8) < 0.08 && Math.hypot(w.x - barrow.position.x, w.z - barrow.position.z) < 1.25;
        if (!home && !w.held) { tx = barrow.position.x - Math.sin(barrow.rotation.y) * 1.05; tz = 1.8; ty = barrow.rotation.y; } else { w.held = true; carry = true; if ((w.dir > 0 && w.x > 2.7) || (w.dir < 0 && w.x < -2.9)) w.dir *= -1; tx = w.x + w.dir * 0.5; tz = 1.8; speed = 0.85; }
      }
      if (spot) w.held = false;
      const dx = tx - w.x, dz = tz - w.z, dist = Math.hypot(dx, dz);
      let yaw = ty, going = 0;
      if (dist > 0.05) {
        yaw = Math.atan2(dx, dz);
        const face = Math.cos(yaw - w.yaw); // turn first, then walk
        const mv = Math.min(dist, speed * Math.max(face, 0) ** 2 * dt); w.x += dx / dist * mv; w.z += dz / dist * mv; going = mv / Math.max(dt, 0.001); w.step += mv * 5.2;
      }
      w.yaw += (mod(yaw - w.yaw + Math.PI, TAU) - Math.PI) * ease(carry ? 4 : 8, dt); w.walk += (clamp01(going / 1.2) - w.walk) * ease(9, dt);
      w.jump = Math.max(w.jump - dt, 0); w.wave = Math.max(w.wave - dt, 0); w.hat = Math.max((w.hat || 0) - dt, 0);
      const hop = w.jump > 0 ? Math.abs(Math.sin(t * 7 + w.ph)) * 0.42 * Math.min(w.jump, 1) : 0;
      w.pos.set(w.x, 0.02 + hop + Math.abs(Math.sin(w.step)) * 0.035 * w.walk, w.z);
      // what the hands are doing: local [side, height, forward]
      const k = ease(11, dt), sw = Math.sin(w.step) * 0.24 * w.walk, L = w.L, R = w.R; let tool = 0;
      const atWork = !spot && dist < 0.3 && w.wave <= 0 && w.jump <= 0;
      if (w.jump > 0) { hand(L, -0.3, 1.52, 0.1, k); hand(R, 0.3, 1.52, 0.1, k); } else if (w.wave > 0) { hand(L, -0.27, 0.55, 0.05, k); hand(R, 0.34 + Math.sin(t * 13) * 0.16, 1.5, 0.12, k); } else if (tea.on && (w.stay || dist < 0.3)) { const sip = ss(0.55, 0.85, Math.sin(t * 1.3 + w.ph)); hand(R, 0.14 - 0.08 * sip, 0.88 + 0.24 * sip, 0.32 - 0.1 * sip, k); hand(L, -0.26, 0.6, 0.08, k); tool = 6; } else if (carry) { hand(L, -0.26, 0.55, 0.34, k); hand(R, 0.26, 0.55, 0.34, k); } else if (atWork && w.job === 'hammer') { const q = mod(t * 1.6 + w.ph, 1), up = q < 0.6 ? ss(0, 0.6, q) : 1 - ss(0.6, 0.72, q); hand(R, 0.12, 0.82 + 0.55 * up, 0.42 - 0.14 * up, 0.9); hand(L, -0.18, 0.72, 0.45, k); w.beat = q; tool = 1; if (q > 0.7 && !w.hit) { w.hit = true; emit(1, 2.3, 0.86, 0.7, FX.spark); } if (q < 0.5) w.hit = false; } else if (atWork && w.job === 'weld') { hand(R, 0.1, 0.72, 0.42, k); hand(L, -0.12, 0.8, 0.4, k); tool = 2; } else if (atWork && w.job === 'survey') { const p = mod(t * 0.17, 1) > 0.72; hand(L, -0.1, 0.98, 0.34, k); if (p) hand(R, 0.5, 1.35, 0.15, k); else hand(R, 0.1, 0.98, 0.34, k); } else if (atWork && w.job === 'foreman') { const p = mod(t * 0.13 + 0.3, 1) > 0.6; hand(L, -0.08, 0.86, 0.3, k); if (p) hand(R, 0.38, 1.25 + 0.05 * Math.sin(t * 5), 0.38, k); else hand(R, 0.1, 0.92 + 0.03 * Math.sin(t * 9), 0.34, k); tool = 4; } else if (atWork && w.job === 'marshal') { hand(R, 0.36, 1.05 + 0.05 * Math.sin(t * 2), 0.26, k); hand(L, -0.4, 0.8 + 0.22 * Math.sin(t * 4), 0.3, k); tool = 5; } else if (atWork && w.job === 'yard') { const q = Math.sin(t * 3.4); hand(L, -0.4, 1.2 + 0.25 * q, 0.25, k); hand(R, 0.4, 1.2 + 0.25 * q, 0.25, k); } else { hand(L, -0.27, 0.55, 0.05 - sw, k); hand(R, 0.27, 0.55, 0.05 + sw, k); }
      const o = LIMB + i * 6;
      for (let e = 0; e < 2; e++) { const h = e ? R : L, q = e ? 1 : -1; SH.set(q * 0.2, 1.0, 0); tmp.subVectors(h, SH); if (tmp.length() > 0.54) h.copy(SH).addScaledVector(tmp.normalize(), 0.54); place(w, SH.x, SH.y, SH.z, p1); place(w, h.x, h.y, h.z, p2); rod(o + e, p1, p2, 0.068); mitts.setMatrixAt(i * 4 + e, mat4.makeScale(0.075, 0.075, 0.075).setPosition(p2.x, p2.y, p2.z));
        const st = Math.sin(w.step + (e ? 0 : Math.PI)) * 0.2 * w.walk, ly = Math.max(Math.cos(w.step + (e ? 0 : Math.PI)), 0) * 0.09 * w.walk; place(w, q * 0.1, 0.46, 0, p1); place(w, q * 0.11, 0.1 + ly, st, p2); rod(o + 2 + e, p1, p2, 0.08); place(w, q * 0.11, 0.065 + ly, st + 0.05, p3); quat.setFromAxisAngle(UP, w.yaw); mitts.setMatrixAt(i * 4 + 2 + e, mat4.compose(p3, quat, tmp2.set(0.1, 0.075, 0.15))); }
      // tools are rods too: a hammer, a torch, a clipboard, a round sign on a stick, a mug
      rods.setMatrixAt(o + 4, ZERO); rods.setMatrixAt(o + 5, ZERO);
      const h = w.R;
      if (tool === 1) { const s = ss(0.6, 0.72, w.beat); place(w, h.x, h.y, h.z, p1); place(w, h.x, h.y + 0.28 * (1 - s), h.z + 0.1 + 0.2 * s, p2); rod(o + 4, p1, p2, 0.025); place(w, h.x, h.y + 0.28 * (1 - s) - 0.09, h.z + 0.1 + 0.2 * s + 0.04, p1); place(w, h.x, h.y + 0.28 * (1 - s) + 0.09, h.z + 0.1 + 0.2 * s, p2); rod(o + 5, p1, p2, 0.05); } else if (tool === 2) { place(w, h.x, h.y, h.z, p1); place(w, 0.02, 0.5, 0.72, p2); rod(o + 5, p1, p2, 0.03); if (mod(t * 0.45, 1) < 0.55) { emit(1, p2.x, p2.y, p2.z, FX.spark); w.arc = 1; } else w.arc = 0; } else if (tool === 4) { place(w, -0.06, 0.86, 0.36, p1); place(w, -0.06, 0.9, 0.38, p2); rod(o + 5, p1, p2, 0.17); } else if (tool === 5) { place(w, h.x, h.y - 0.35, h.z, p1); place(w, h.x, h.y + 0.5, h.z, p2); rod(o + 4, p1, p2, 0.025); place(w, h.x, h.y + 0.62, h.z - 0.02, p1); place(w, h.x, h.y + 0.62, h.z + 0.02, p2); rod(o + 5, p1, p2, 0.24); } else if (tool === 6) { place(w, h.x, h.y - 0.02, h.z + 0.08, p1); place(w, h.x, h.y + 0.13, h.z + 0.08, p2); rod(o + 5, p1, p2, 0.065); }
      if (tool !== 2) w.arc = 0;
      if (carry) { place(w, 0, 0, 0.86, p1); barrow.position.set(p1.x, 0.02, p1.z); barrow.rotation.y = w.yaw; mat4.makeRotationY(w.yaw).setPosition(barrow.position); wheel(10, mat4, 0, 0.2, 0.62, 0.2, 0.1, w.step * 0.9); }
      quat.setFromEuler(eul.set(w.walk * 0.07, w.yaw, Math.sin(w.step) * 0.05 * w.walk, 'YXZ'));
      torso.setMatrixAt(i, mat4.compose(w.pos, quat, tmp2.setScalar(WS)));
      quat.setFromEuler(eul.set(0, w.yaw + Math.sin(t * 0.7 + w.ph) * 0.3 * (atWork ? 0.5 : 1), 0, 'YXZ'));
      heads.setMatrixAt(i, mat4.compose(w.pos, quat, tmp2)); p1.copy(w.pos);
      if (w.hat > 0) { const q = 1 - w.hat / 1.3; p1.y += Math.sin(q * Math.PI) * 1.6; }
      hats.setMatrixAt(i, mat4.compose(p1, quat, tmp2));
      
    }
    torso.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = hats.instanceMatrix.needsUpdate = mitts.instanceMatrix.needsUpdate = true;
  }
  function elbowRoom(dt) { // nobody walks through anybody: whoever is moving gives way sideways
    for (let i = 0; i < WN; i++) for (let j = i + 1; j <= WN; j++) {
      const a = crew[i], b = j < WN ? crew[j] : pup, dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 0.01, gap = j < WN ? 0.62 : 0.78;
      if (d > gap) continue;
      const k = (gap - d) * ease(14, dt), am = a.walk > 0.15 && !a.held ? 1 : 0, bm = j === WN || (b.walk > 0.15 && !b.held) ? 1 : 0, n = am + bm; if (!n) continue;
      const ux = dx / d, uz = dz / d; a.x -= (ux - uz * 0.7) * k * am / n; a.z -= (uz + ux * 0.7) * k * am / n; b.x += (ux - uz * 0.7) * k * bm / n; b.z += (uz + ux * 0.7) * k * bm / n;
    }
    for (let i = 0; i <= WN; i++) { const w = i < WN ? crew[i] : pup; if (w.stay) continue; w.z = Math.min(Math.max(w.z, w.z > -0.7 ? -0.62 : w.z), i < WN ? 1.85 : 1.62); }
  }
  const RED_S = C('#e2432f'), GO_S = C('#4fcf5a'); let sign = 0;
  function marshalSign() { const want = haul.phase === 'out' || haul.phase === 'home' ? 1 : 0; if (want !== sign) { sign = want; rods.setColorAt(LIMB + 5 * 6 + 5, want ? GO_S : RED_S); rods.instanceColor.needsUpdate = true; } }

  function stepDog(dt, t) {
    const d = pup, bw = crew[4]; let v = 0;
    if (d.go > 0) {
      d.go -= dt; const q = 3.6 - d.go;
      if (q < 1.7) { d.yaw += dt * 11; d.step += dt * 16; bone.visible = false; } else if (q < 2.7) { d.step += dt * 22; if (Math.random() < 0.7) emit(2, d.x - Math.sin(d.yaw) * 0.3, 0.1, d.z - Math.cos(d.yaw) * 0.3, FX.dirt, 1.2); } else bone.visible = true;
      if (d.go <= 0) d.rest = 2.5;
    } else if (d.rest > 0) { d.rest -= dt; if (d.rest <= 0) { if (d.to + d.dir < 0 || d.to + d.dir >= WALK.length) d.dir *= -1; d.to += d.dir; bone.visible = false; } } else {
      const [x, z] = WALK[d.to], dx = x - d.x, dz = z - d.z, l = Math.hypot(dx, dz), yaw = Math.atan2(dx, dz);
      d.yaw += (mod(yaw - d.yaw + Math.PI, TAU) - Math.PI) * ease(6, dt);
      const close = Math.hypot(bw.x + Math.sin(bw.yaw) * 0.7 - d.x, bw.z + Math.cos(bw.yaw) * 0.7 - d.z) < 1.1 && Math.sin(yaw) * (bw.x - d.x) > 0;
      v = close ? 0 : Math.min(1.5, l * 3) * Math.max(Math.cos(yaw - d.yaw), 0); d.x += Math.sin(d.yaw) * v * dt; d.z += Math.cos(d.yaw) * v * dt; d.step += v * dt * 8;
      if (l < 0.18) d.rest = 2 + Math.random() * 4;
    }
    const dig = d.go > 0 && d.go < 1.9 && d.go > 0.9, sit = d.rest > 0 ? 1 : 0;
    d.sit = (d.sit || 0) + (sit - (d.sit || 0)) * ease(5, dt);
    dog.position.set(d.x, Math.abs(Math.sin(d.step)) * 0.04 - 0.04 * d.sit, d.z); dog.rotation.set(dig ? 0.35 : -0.32 * d.sit, d.yaw, 0, 'YXZ'); dog.scale.setScalar(1.25);
    dogHead.rotation.set(dig ? 0.4 : 0.3 * d.sit + Math.sin(t * 2) * 0.08, Math.sin(t * 0.8) * 0.35, Math.sin(t * 0.6) * 0.15); dogTail.rotation.z = Math.sin(t * 13) * 0.6;
    dog.updateMatrixWorld(true);
    for (let i = 0; i < 4; i++) { const x = i & 1 ? 0.1 : -0.1, z = i & 2 ? 0.2 : -0.2, s = Math.sin(d.step + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.12 * (v > 0.1 || d.go > 0 ? 1 : 0); p1.set(x, 0.36, z).applyMatrix4(dog.matrixWorld); p2.set(x, 0.0, z + s + (i & 2 ? 0 : 0.16 * d.sit)).applyMatrix4(dog.matrixWorld); p2.y = 0.02; rod(DOGLEG + i, p1, p2, 0.05); }
    if (bone.visible) { p1.set(0, 0.04, 0.33).applyMatrix4(dogHead.matrixWorld); bone.position.copy(p1); bone.rotation.y = d.yaw; }
  }

  // ================================================================ WHAT TAPS DO
  const lights = { party: 0, bars: 0, disco: 0 }, over = (o, y = 1) => V(o.x, y, o.z);
  let find = 0, looGo = 0;
  function dig() { // the excavator finds something
    if (exc.gag) return;
    exc.gag = true; exc.q.length = 0; exc.b = null; exc.full = 0; exc.choose = false; exc.clear = true;
    const key = ['skull', 'chest', 'boot'][find++ % 3], it = secret[key];
    audio.play('cs_dig', PIT3); const YW = -0.62;
    go([PY, 4.1, 2.2, -1.1], 0.45); go([PY, 4.0, 0.1, -1.4], 0.4, () => { emit(26, PIT[0], 0.1, PIT[1], FX.mud); }); go([PY, 3.0, 0.5, -2.9], 0.5, () => { it.visible = true; exc.item = it; exc.pop = 0; }); go([YW, 3.4, 3.7, -3.05], 1.1, () => { audio.play('cs_ta', house.position); emit(34, it.position.x, it.position.y + 0.6, it.position.z, FX.party); crew[0].wave = crew[3].wave = 1.6; });
    go([YW - 0.1, 3.4, 3.95, -3.2], 0.4); go([YW + 0.1, 3.4, 3.6, -3.0], 0.4); go([YW - 0.1, 3.4, 3.95, -3.2], 0.4); go([YW, 3.4, 3.7, -3.05], 0.6, () => { exc.toss = 0.0001; }); go([YW, 3.5, 3.5, -1.3], 0.45); go([PY, 3.6, 2.4, -1.4], 0.9, () => { exc.gag = false; });
  }
  function stepFind(dt) {
    const it = exc.item; if (!it) return;
    exc.pop = Math.min(exc.pop + dt * 1.4, 1); let s = Math.max(pop(exc.pop), 0.05) * 1.25;
    if (exc.toss > 0) { exc.toss += dt; it.position.y += (6 - exc.toss * 11) * dt; it.rotation.x += dt * 7; if (exc.toss > 0.8) { emit(16, it.position.x, it.position.y, it.position.z, FX.dust, 1.5); it.visible = false; it.rotation.x = 0; exc.item = null; exc.toss = 0; return; } } else { it.position.set(0, -0.1, 0.42).applyMatrix4(bucket.matrixWorld); it.rotation.set(0, Math.atan2(camera.position.x - it.position.x, camera.position.z - it.position.z), 0); }
    it.scale.setScalar(s);
  }
  function honk() { if (haul.party > 0) return; haul.party = 3.4; audio.play('cs_truck', truck.position); }
  function doDozer() {
    if (doz.gag > 0) return;
    doz.gag = 2.6; audio.play('cs_dozer', dozer.position); emit(30, doz.x - 2.4, 0.5, DOZ_Z, FX.mud, 1.25); emit(12, doz.x + 1.5, 0.4, DOZ_Z, FX.smoke, 2); if (!sched.has('mole')) sched.play('late', 0.7, () => {}, popMole);
  }
  function popMole() {
    if (!sched.play('mole', 3.4, (k, t) => { mole.visible = true; mole.position.set(MOUND_X, lerp(0.0, 1.02 * doz.big, pop(t / 0.6) * (1 - ss(2.9, 3.3, t))), DOZ_Z + 0.15); mole.rotation.set(0, Math.atan2(camera.position.x - MOUND_X, camera.position.z - DOZ_Z) + Math.sin(t * 5) * 0.4 * swell(k, 0.2, 0.8), Math.sin(t * 9) * 0.08); mole.scale.setScalar(1.35); }, () => { mole.visible = false; })) return;
    emit(18, MOUND_X, 1.2, DOZ_Z, FX.dirt, 1.5); audio.play('cs_mole', mound.position);
  }
  function churn() {
    if (!sched.play('mixer', 4.2, (k, t) => { mixer.v = 1 + 17 * swell(k, 0.25, 0.7); drumTilt.position.y = 1.88 + Math.sin(t * 40) * 0.035 * swell(k, 0.25, 0.7); if (t > 1.1 && t < 3.6 && Math.random() < 0.42) emit(1, MIX[0] - 2.1, 2.5, MIX[1], FX.bubble); }, () => { drumTilt.position.y = 1.88; mixer.v = 1.1; })) return;
    audio.play('cs_mixer', drumTilt.position);
  }
  function squash() { if (roll.gag) return; roll.gag = 1; roll.wait = 0; audio.play('cs_roller', roller.position); }
  function hoist() { if (lift.gag > 0) return; lift.gag = 4; audio.play('cs_fork', fork.position); }
  function dropPiano() {
    if (crane.gag || work.mode === 'fetch') { audio.play('cs_toot', hook.position, 0.5, 1.4); crane.ux += 2; return; }
    crane.gag = 1; takeCrane(); crane.sp = 3; audio.play('cs_crane', craneTop.position);
    crane.q.push(toPlace(...PIANO, { y: Math.max(crane.y, 6) }), { y: 0.05 + 1.4 + 0.8, do: attach(piano, 1.4, 0.8, 0.25) }, { y: 9.6 }, { wait: 1.6, do: () => { crane.load = null; crane.fall = 0.0001; crane.fv = 0; audio.play('cs_whistle', piano.position); emit(6, piano.position.x, piano.position.y + 1.5, piano.position.z, FX.dust); } }, { y: HIGH }, { wait: 5 });
  }
  function stepPiano(dt) {
    const c = crane; if (!c.fall) return;
    c.fall += dt; c.fv -= 13 * dt; piano.position.y += c.fv * dt; piano.rotation.z = Math.sin(c.fall * 9) * 0.12 * (c.hits ? 0.4 : 1);
    if (piano.position.y <= 0.05 && c.fv < 0) {
      piano.position.y = 0.05; c.hits = (c.hits || 0) + 1;
      if (c.hits === 1) { audio.play('cs_piano', piano.position); emit(46, piano.position.x, 1, piano.position.z, FX.keys); emit(20, piano.position.x, 0.3, piano.position.z, FX.dust, 2); crew.forEach((w) => { w.jump = 0.9; w.hat = 1.3; }); }
      c.fv *= -0.34; c.squash = 1; if (Math.abs(c.fv) < 1.2) { c.fall = c.hits = 0; c.gag = 0; c.sp = 1; piano.position.set(PIANO[0], 0.05, PIANO[1]); piano.rotation.z = 0; }
    }
  }
  function party() { // the hut has a disco in it
    if (!sched.play('hut', 5, (k, t) => { const e = swell(k, 0.08, 0.9), b = Math.abs(Math.sin(t * 6.6)); hut.scale.set(1 + 0.04 * e * (1 - b), 1 + 0.09 * e * b, 1 + 0.04 * e * (1 - b)); hutDoor.rotation.y = -1.9 * e; lights.disco = e; if (Math.random() < 0.3 * e) emit(1, HUT[0] - 0.8, 1.9, HUT[1] + 1.1, FX.note); }, () => { hut.scale.setScalar(1); hutDoor.rotation.y = 0; lights.disco = 0; })) return;
    audio.play('cs_disco', over({ x: HUT[0], z: HUT[1] }));
  }
  function occupied() {
    if (sched.has('loo')) return;
    if (looGo++ % 2) { // blast off
      audio.play('cs_rocket', over({ x: LOO[0], z: LOO[1] }));
      sched.play('loo', 5.4, (k, t) => { const up = t < 1 ? 0 : t < 3 ? 9.5 * ((t - 1) / 2) ** 2 : 9.5 * (1 - ss(3.1, 5.0, t)); loo.position.set(LOO[0] + (t < 1.2 ? Math.sin(t * 60) * 0.05 * t : Math.sin(t * 5) * 0.12 * Math.min(up, 1)), up, LOO[1]); loo.rotation.y = up > 0.05 ? ss(1, 5, t) * TAU * 2 : 0; if (t > 0.4 && t < 4.8) emit(2, loo.position.x, up + 0.05, LOO[1], FX.fire); if (t < 1.4 || t > 4.6) emit(1, LOO[0], 0.2, LOO[1], FX.dust, 2); }, () => { loo.position.set(LOO[0], 0, LOO[1]); loo.rotation.y = 0; audio.play('cs_thud', over({ x: LOO[0], z: LOO[1] }), 0.6); emit(14, LOO[0], 0.2, LOO[1], FX.dust, 2); });
      return;
    }
    audio.play('cs_goose', over({ x: LOO[0], z: LOO[1] }));
    sched.play('loo', 4.2, (k, t) => { const o = pop(t / 0.5) * (1 - ss(3.4, 3.8, t)); looDoor.rotation.y = -2.0 * o; goose.visible = t < 3.9; goose.position.set(0, 0.12 + 0.12 * Math.abs(Math.sin(t * 9)) * ss(0.7, 1, t) * (1 - ss(2.2, 2.5, t)), 0.1 + 0.25 * o); goose.rotation.z = Math.sin(t * 9) * 0.06; if (t > 2.5 && t < 3.3 && Math.random() < 0.7) emit(2, LOO[0], 2.3, LOO[1], FX.water); }, () => { goose.visible = false; looDoor.rotation.y = 0; });
  }
  function hops() { if (!sched.play('cones', 2.4, (k, t) => { for (let i = 0; i < cone.length; i++) { const q = clamp01((t - i * 0.11) / 0.8); cone[i].y = Math.sin(q * Math.PI) * 1.1; cone[i].tilt = Math.sin(q * TAU) * 0.35; } }, () => { for (const c of cone) c.y = c.tilt = 0; })) return; audio.play('cs_cones', null, 0.8); }
  function blinkers() { lights.bars = 3; audio.play('cs_bars', null, 0.7); }
  function pipes() { if (!sched.play('pipes', 2.6, (k, t) => { pipeEnds.forEach((p, i) => { if (t > i * 0.32 && t < i * 0.32 + 0.3 && Math.random() < 0.8) emit(1, p.x, p.y, p.z, i === 4 ? FX.water : FX.note, 1.4); }); })) return; audio.play('cs_pipes', pipeEnds[0]); }
  function spinBoard() { if (!sched.play('board', 2.2, (k) => { board.rotation.y = ss(0, 1, k) * TAU * 2; board.position.y = BOARD[1] + Math.sin(k * Math.PI) * 0.5; }, () => { board.rotation.y = 0; board.position.y = BOARD[1]; })) return; audio.play('cs_sign', board.position); }
  function floodParty() { lights.party = 5; audio.play('cs_flood', null, 0.8); }
  function splash(p) { audio.play('cs_splash', p); emit(30, p.x, 0.2, p.z, FX.water); emit(10, p.x, 0.15, p.z, FX.mud); }
  function hey(w) { if (typeof w === 'number') w = crew[w]; w.wave = 2.4; w.jump = 0.8; w.hat = 1.3; audio.play('cs_hey', w.pos, 0.8, 0.8 + w.i * 0.09); }
  function bark() { if (pup.go > 0) return; pup.go = 3.6; pup.rest = 0; audio.play('cs_bark', dog.position); }
  function mud(p) {
    audio.play('cs_mud', p, 0.8); emit(18, p.x, 0.1, p.z, FX.mud);
    if (Math.abs(p.x) < 19 && Math.abs(p.z) < 14.2) sched.play('worm', 2.2, (k, t) => { worm.visible = true; worm.position.set(p.x, -0.95 * 1.3 + 0.95 * 1.3 * pop(t / 0.5) * (1 - ss(1.7, 2.1, t)), p.z); worm.rotation.set(0, Math.atan2(camera.position.x - p.x, camera.position.z - p.z), Math.sin(t * 6) * 0.14); worm.scale.setScalar(1.3); }, () => { worm.visible = false; });
  }

  // ---------------------------------------------------------------- picking: invisible boxes, then nearest on screen
  const items = [], ghost = new THREE.MeshBasicMaterial();
  const solid = (name, act, w, h, d, x, y, z, parent = group, yaw = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), ghost); m.visible = false; m.position.set(x, y, z); m.rotation.y = yaw; m.userData.item = { name, act }; parent.add(m); items.push(m); return m; };
  solid('cs_building', build, 7.4, 6, 5.9, BX, 3, BZ);
  const tall = solid('cs_building', build, 6.4, 3.4, 5.2, BX, 7.6, BZ);
  solid('cs_excavator', dig, 2.6, 2.6, 3.4, 0, 0.7, -0.3, house); solid('cs_excavator', dig, 0.9, 1.3, 3.2, 0, 0.5, 1.5, boom); solid('cs_excavator', dig, 1.2, 1.3, 1.4, 0, 0, 0.4, bucket); solid('cs_excavator', dig, 4, 0.8, 4, PIT[0], -0.2, PIT[1]);
  solid('cs_truck', honk, 2.1, 2.4, 4.4, 0, 1.2, 0, truck); solid('cs_dozer', doDozer, 2.5, 2.4, 4.2, 0, 1.2, 0.2, dozer);
  solid('cs_mole', popMole, 2.8, 1.5, 2.6, MOUND_X, 0.7, DOZ_Z);
  solid('cs_mixer', churn, 5.6, 3.2, 2.1, MIX[0] - 0.1, 1.6, MIX[1]); solid('cs_roller', squash, 1.8, 3, 3.6, 0, 1.5, -0.2, roller); solid('cs_forklift', hoist, 1.5, 2.8, 3.4, 0, 1.4, 0.4, fork);
  solid('cs_crane', dropPiano, 1.8, JIB_Y, 1.8, CX, JIB_Y / 2, CZ); solid('cs_crane', dropPiano, 1.8, 2, JIB + 4.5, 0, 0.6, 2.9, craneTop); solid('cs_crane', dropPiano, 1.2, 1.6, 1.2, 0, 0, 0, hook);
  solid('cs_piano', dropPiano, 2.1, 1.8, 1.4, 0, 0.8, 0, piano);
  solid('cs_wrecker', strike, 2.6, 2.8, 3.8, WX, 1.4, WZ, group, WYAW); { const m = wAt(3.4, 0, 4.4); const q = solid('cs_wrecker', strike, 1.3, 1.4, 9, m.x, m.y, m.z); q.rotation.set(-Math.atan2(BOOM_Y - 1.2, BOOM_F - 0.7), WYAW, 0, 'YXZ'); } solid('cs_wrecker', strike, 1.5, 1.7, 1.5, 0, 0, 0, ball);
  solid('cs_wall', strike, COLS * BL + 0.6, 3, 1.2, ...wAt(WALL_F, 0, 1.5).toArray(), group, WYAW); solid('cs_wall', strike, 4.6, 0.7, 2.6, ...wAt(WALL_F + 1.6, 0, 0.35).toArray(), group, WYAW);
  solid('cs_hut', party, 3.5, 3, 2.4, HUT[0], 1.5, HUT[1]); solid('cs_loo', occupied, 1.4, 2.8, 1.4, 0, 1.3, 0, loo); solid('cs_tea', startTea, 1.6, 1.5, 1.3, TABLE[0], 0.7, TABLE[1]);
  for (const [x, z] of BARS.map((x) => [x, 13.9])) solid('cs_barrier', blinkers, 2.4, 1.3, 0.7, x, 0.6, z);
  solid('cs_pipes', pipes, 3.8, 1.4, 1.8, PIPES[0], 0.65, PIPES[1]); solid('cs_sign', spinBoard, 5.2, 2.7, 0.4, ...BOARD);
  for (const [x, z] of FLOODS) { solid('cs_floodlight', floodParty, 0.9, 6, 0.9, x, 3.4, z); solid('cs_floodlight', floodParty, 2.4, 1.3, 1.6, x, 6.5, z); }
  for (const [x, z, rx, rz] of PUDDLES) solid('cs_puddle', () => splash(V(x, 0, z)), rx * 2, 0.3, rz * 2, x, 0.05, z);

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), sp = V();
  const px2 = (p, y, px, py) => { sp.set(p.x, y, p.z).project(camera); return sp.z > 1 ? 1e9 : Math.hypot((sp.x + 1) / 2 * window.innerWidth - px, (1 - sp.y) / 2 * window.innerHeight - py); };
  function tap(px, py) {
    tall.visible = false; tall.scale.setScalar(work.def.top > 5 && work.stage > 1 ? 1 : TINY); group.updateMatrixWorld(true);
    ray.setFromCamera(ndc.set((px / window.innerWidth) * 2 - 1, 1 - (py / window.innerHeight) * 2), camera);
    const hit = ray.intersectObjects(items, false)[0], reach = hit ? hit.distance : 1e9;
    let best = 1, act = null, name = '';
    const offer = (score, n, fn) => { if (score < best) { best = score; name = n; act = fn; } };
    const near = (p) => camera.position.distanceTo(p) < reach + 0.6;
    for (const w of crew) if (near(w.pos)) offer(px2(w.pos, 0.95 + w.pos.y, px, py) / (hit ? 26 : 38), 'cs_worker', () => hey(w)); // people win over what is behind them
    if (near(dog.position)) offer(px2(dog.position, 0.5, px, py) / (hit ? 26 : 38), 'cs_dog', bark);
    if (near(barrow.position)) offer(px2(barrow.position, 0.5, px, py) / 24, 'cs_worker', () => hey(crew[4]));
    if (!hit || hit.object.userData.item.name === 'cs_puddle') for (const c of cone) offer(px2(c, 0.4, px, py) / 28, 'cs_cones', hops);
    if (!act && hit) { name = hit.object.userData.item.name; act = hit.object.userData.item.act; }
    if (!act && sunDisc.visible) offer(px2(sunDisc.position, sunDisc.position.y, px, py) / 46, 'sun', cycleTime);
    if (!act && ray.ray.direction.y < -0.01) { const p = V().copy(ray.ray.origin).addScaledVector(ray.ray.direction, -ray.ray.origin.y / ray.ray.direction.y); if (Math.hypot(p.x, p.z) < 42) { name = 'cs_ground'; act = () => mud(p); } }
    if (act) act();
    return name;
  }

  // ================================================================ EVERY FRAME
  let beamI = 0, lampI = 1; const beamC = new THREE.Color();
  function stepLights(dt, t) {
    lights.party = Math.max(lights.party - dt, 0); lights.bars = Math.max(lights.bars - dt, 0);
    const n = beacons.length;
    for (let i = 0; i < n; i++) {
      const b = beacons[i], bar = b[7] === 0.12 && b[6] === null, f = mod(t * (bar && lights.bars ? 3.2 : b[4]) - b[5], 1);
      p1.set(b[0], b[1], b[2]); if (b[6]) p1.applyMatrix4(b[6].matrixWorld);
      const on = f < 0.28 ? 1 : 0.55, s = b[7] * (1 + (on > 0.9 ? 0.25 : 0));
      beaconMesh.setMatrixAt(i, mat4.makeScale(s, s, s).setPosition(p1.x, p1.y, p1.z)); beaconMesh.setColorAt(i, hot.copy(bar && lights.bars ? partyCol[(i + Math.floor(t * 6)) % 6] : beaconCol[i]).multiplyScalar(on * 1.15));
    }
    for (let i = 0; i < 6; i++) { const s = 0.15 * lights.disco; if (s < 0.01) beaconMesh.setMatrixAt(n + i, ZERO); else { beaconMesh.setMatrixAt(n + i, mat4.makeScale(s, s, s).setPosition(HUT[0] - 1.6 + i * 0.64, 2.25, HUT[1] + 1.25)); beaconMesh.setColorAt(n + i, partyCol[(i + Math.floor(t * 7)) % 6]); } }
    beaconMesh.instanceMatrix.needsUpdate = true; beaconMesh.instanceColor.needsUpdate = true;
    const p = Math.min(lights.party, 1);
    beamC.setHSL(mod(t * 0.55, 1), 0.9, 0.6);
    lampMat.color.setScalar(lampI).lerp(beamC, p); airMat.color.setScalar(beamI).lerp(beamC.multiplyScalar(0.55 + 0.8 * beamI), p); airMesh.visible = beamI > 0.02 || p > 0;
  }
  const airMesh = new THREE.Mesh(air.done(), airMat); airMesh.renderOrder = 2; group.add(airMesh);
  group.add(new THREE.Mesh(lamps.done(), lampMat)); mk(pud.done(), pudMat, false, true); mk(still.done(), mat, true, true);
  function stepCones(dt) {
    const g = roll.gag === 2;
    for (let i = 0; i < cone.length; i++) {
      const c = cone[i];
      if (i < 3) { if (c.spring > 0 && (c.spring -= dt) <= 0) { c.up = 0.0001; audio.play('cs_boing', c, 0.5, 1.2 + i * 0.2); } const to = (roll.gag === 1 && roll.x < -5.4) || g || c.flat || c.up ? 1 : 0; c.k = (c.k || 0) + Math.max(-dt * 1.8, Math.min(dt * 1.9, to - (c.k || 0))); c.x = lerp(c.hx, COURT[i], c.k); c.z = lerp(c.hz, ROLL_Z, c.k); }
      let sy = 1, sx = 1; if (c.up) { c.up += dt; const q = pop(c.up / 0.9); sy = Math.max(q, 0.07); sx = 1.55 - 0.55 * clamp01(q); c.flat = 0; if (c.up > 1.3) c.up = 0; } else if (c.flat) { sy = 0.07; sx = 1.55; }
      quat.setFromEuler(eul.set(c.tilt, 0, c.tilt * 0.6)); cones.setMatrixAt(i, mat4.compose(tmp.set(c.x, (i < 3 ? 0.1 * (c.k || 0) + Math.sin((c.k || 0) * Math.PI) * 0.9 : 0) + c.y, c.z), quat, tmp2.set(sx, sy, sx)));
    }
    cones.instanceMatrix.needsUpdate = true;
  }
  function update(dt, t) {
    sched.update(dt);
    stepWork(dt); stepCrane(dt); stepPiano(dt); stepExc(dt); stepFind(dt); stepTruck(dt); stepDozer(dt); stepRoller(dt); stepFork(dt); stepWall(dt);
    if (work.mode !== 'grow' && !sched.has('mixer')) mixer.v += (1.1 - mixer.v) * ease(2, dt);
    mixer.a += mixer.v * dt; drum.rotation.z = mixer.a;
    { const q = crane.squash || 0; if (q > 0) { crane.squash = Math.max(q - dt * 2.2, 0); const s = Math.sin(q * 11) * 0.3 * q; piano.scale.set(1 + s, 1 - s, 1 + s); if (!crane.squash) piano.scale.setScalar(1); } }
    marshalSign(); elbowRoom(dt); stepCrew(dt, t); stepDog(dt, t); stepCones(dt); stepLights(dt, t);
    if (Math.random() < dt * 2.2) { p1.set(0.6, 1.65, -0.9).applyMatrix4(house.matrixWorld); emit(1, p1.x, p1.y, p1.z, FX.smoke, 0.8); }
    if (Math.random() < dt * 1.8 && Math.abs(doz.v) > 0.3) { p1.set(0.3, 2.0, 0.8).applyMatrix4(dozer.matrixWorld); emit(1, p1.x, p1.y, p1.z, FX.smoke); }
    wheels.instanceMatrix.needsUpdate = rods.instanceMatrix.needsUpdate = true;
    clouds.rotation.y = t * 0.0025;
    stepParticles(dt);
  }
  // the first look: foundations and frame are up, and the floors are waiting in the yard
  newPlot(0); for (let i = 0; i < 2; i++) { startGrow(i); endGrow(); } showNextLoad();
  barrow.position.set(-2.1, 0.02, 1.8); barrow.rotation.y = Math.PI / 2; crew[4].x = -3.0; crew[4].z = 1.8; crew[4].yaw = Math.PI / 2;
  update(0, 0);

  return {
    group, presets: PRESETS,
    camera: { pos: [1.5, 10.6, 28.5], target: [0, 4.5, -1], minDistance: 12, maxDistance: 38, maxPolarAngle: Math.PI / 2 - 0.07 },
    fog: { near: 70, far: 330, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['cs_day', 'cs_night'],
    joins: ['cs_building', 'cs_excavator', 'cs_truck', 'cs_dozer', 'cs_mole', 'cs_mixer', 'cs_roller', 'cs_forklift', 'cs_crane', 'cs_piano', 'cs_wrecker', 'cs_wall', 'cs_hut', 'cs_loo', 'cs_tea', 'cs_worker', 'cs_dog', 'cs_cones', 'cs_barrier', 'cs_pipes', 'cs_sign', 'cs_floodlight', 'cs_puddle', 'cs_ground', 'sun'],
    update, tap,
    onLighting(cur) {
      const n = cur.nums, c = cur.colors;
      mat.color.setRGB(n.matR, n.matG, n.matB); groundMat.color.copy(c.earth).multiplyScalar(lerp(1, 1.75, n.stars > 0.5 ? n.stars * 2 - 1 : 0)); farMat.color.copy(c.farC);
      cloudMat.color.copy(c.cloud); cloudMat.emissive.copy(c.cloud).multiplyScalar(0.35); pudMat.color.copy(c.pud); pudMat.emissive.copy(c.pud).multiplyScalar(0.35);
      glassMat.color.copy(c.winC); glassMat.emissive.copy(c.winC).multiplyScalar(n.win * 0.85); boardMat.color.setScalar(Math.min(n.sign, 1.2));
      lampI = n.lamp; beamI = n.beam; dim = lerp(1, 0.62, clamp01(n.stars));
    },
    onTime(name) { audio.setBeds([name === 'night' ? 'cs_night' : 'cs_day']); },
    busy: () => sched.busy() || work.mode !== 'rest' || crane.gag > 0 || swing.mode !== 'idle' || haul.party > 0 || roll.gag > 0 || !!exc.gag,
    debug: { work, crane, exc, haul, doz, roll, lift, wall, swing, tea, crew, pup, sched, items, lights, truck, dozer, roller, fork, boxes, hook, tip, build, truckRoads: [OUT, BACK, HOME], actions: { build, dig, honk, doDozer, popMole, churn, squash, hoist, dropPiano, strike, party, occupied, startTea, hops, blinkers, pipes, spinBoard, floodParty, bark, hey, mud, splash } },
    dispose() {
      group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
      disposeObject(group);
      for (const m of [mat, groundMat, farMat, cloudMat, pudMat, glassMat, lampMat, beaconMat, airMat, boardMat, ghost]) m.dispose();
      boardTex.dispose();
    },
  };
}

// ================================================================== SOUNDS
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const reps = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
const brass = (s, at, n, dur, vol = 0.35) => { s.tone({ at, dur, type: 'sawtooth', f: hz(n), low: 1500, vol, env: [[0.03, 1], [dur * 0.7, 0.75], [dur, 0]] }); s.tone({ at, dur, type: 'triangle', f: hz(n), vol: vol * 0.9, env: [[0.02, 1], [dur * 0.8, 0.6], [dur, 0]] }); };
const plink = (s, at, n, vol = 0.4, dur = 0.4) => { s.tone({ at, dur, type: 'triangle', f: hz(n), vol, attack: 0.002 }); s.tone({ at, dur: dur * 0.4, f: hz(n) * 3, vol: vol * 0.25, attack: 0.001 }); };
const thump = (s, at, f = 120, vol = 0.9) => { s.tone({ at, dur: 0.26, f: [[0, f], [0.2, f * 0.4]], vol, attack: 0.002 }); s.noise({ at, dur: 0.14, type: 'lowpass', f: 900, vol: vol * 0.5, attack: 0.002 }); };
const clank = (s, at, f, vol = 0.5, dur = 0.5) => [1, 2.32, 3.87, 5.1].forEach((m, i) => s.tone({ at, dur: dur / (1 + i * 0.5), f: f * m, vol: vol / (i + 1), attack: 0.001 }));
const chug = (s, at, dur, f, vol) => { s.tone({ at, dur, type: 'sawtooth', f, low: 260, vol, vib: [11, 3], env: [[dur * 0.12, 1], [dur * 0.8, 0.8], [dur, 0]] }); s.noise({ at, dur, type: 'lowpass', f: 300, vol: vol * 0.7, env: [[dur * 0.12, 1], [dur * 0.8, 0.8], [dur, 0]], flutter: [13, 0.4] }); };
const yell = (s, at, dur, a, b, vol, low = 1500) => s.tone({ at, dur, type: 'sawtooth', f: [[0, a], [dur * 0.4, b], [dur, a * 0.95]], low, vib: [6, a * 0.015], vol, env: [[0.04, 1], [dur * 0.7, 0.8], [dur, 0]] });
const SOUNDS = {
  // backgrounds: a far-off engine, someone tapping, someone whistling a few notes, sparrows
  cs_day: [19, 0.085, 0, (s) => {
    s.tone({ dur: 19, type: 'sawtooth', f: 52, low: 150, vol: 0.28, vib: [5, 1], env: [[0, 1], [19, 1]] }); s.noise({ dur: 19, type: 'lowpass', f: 240, vol: 0.3, env: [[0, 1], [19, 1]] });
    [2, 2.5, 3, 7.4, 7.9, 8.4, 8.9, 13.1, 13.6].forEach((at) => { s.tone({ at, dur: 0.09, f: 720, vol: 0.4, attack: 0.001 }); s.noise({ at, dur: 0.05, f: 1900, vol: 0.3, attack: 0.001 }); });
    [[4.5, 74, 0.28], [4.8, 78, 0.28], [5.1, 81, 0.5], [5.7, 79, 0.22], [5.95, 76, 0.6], [10, 81, 0.25], [10.3, 78, 0.25], [10.6, 74, 0.25], [10.9, 76, 0.7]].forEach(([at, n, d]) => s.tone({ at, dur: d + 0.1, f: hz(n + 12), vib: [6, 14], vol: 0.35, env: [[0.05, 1], [d, 0.7], [d + 0.1, 0]] }));
    [1.4, 6.6, 9.3, 12, 15.2, 16.4].forEach((at, i) => reps(3 + i % 3, (k) => s.tone({ at: at + k * 0.13, dur: 0.07, f: [[0, 3300 + i * 110], [0.06, 4200]], vol: 0.2 })));
  }],
  cs_night: [13, 0.07, 0, (s) => {
    s.tone({ dur: 13, f: 100, vol: 0.3, env: [[0, 1], [13, 1]] }); s.tone({ dur: 13, f: 200, vol: 0.12, env: [[0, 1], [13, 1]] }); s.noise({ dur: 13, type: 'lowpass', f: 320, vol: 0.25, env: [[0, 1], [13, 1]] });
    for (let at = 0.4; at < 12; at += 1.15) reps(3, (i) => s.tone({ at: at + i * 0.06, dur: 0.04, f: 3900, vol: 0.3 }));
    [[3.2, 0.7], [8.6, 0.9]].forEach(([at, d]) => s.noise({ at, dur: d, type: 'highpass', f: 3500, vol: 0.12, flutter: [37, 0.6], env: [[0.05, 1], [d, 0]] }));
  }],
  cs_toot: [0.6, 0.5, 0.02, (s) => [0, 0.2].forEach((at, i) => [311, 392].forEach((f) => s.tone({ at, dur: i ? 0.34 : 0.13, type: 'sawtooth', f, low: 1300, vol: 0.4, env: [[0.02, 1], [i ? 0.28 : 0.1, 0.9], [i ? 0.34 : 0.13, 0]] })))],
  cs_beep: [0.4, 0.16, 0, (s) => s.tone({ dur: 0.34, f: 880, vol: 0.8, env: [[0.03, 1], [0.27, 0.9], [0.34, 0]] })],
  cs_clank: [0.6, 0.35, 0.1, (s) => clank(s, 0, 410, 0.6)],
  cs_tock: [0.25, 0.4, 0.06, (s) => { s.tone({ dur: 0.12, f: [[0, 420], [0.1, 300]], vol: 0.9, attack: 0.001 }); s.noise({ dur: 0.06, f: 1300, vol: 0.5, attack: 0.001 }); }],
  cs_tink: [0.6, 0.3, 0.02, (s) => { s.tone({ dur: 0.5, f: 1760, vol: 0.7, attack: 0.001 }); s.tone({ dur: 0.3, f: 4200, vol: 0.25, attack: 0.001 }); }],
  cs_thud: [0.7, 0.7, 0.05, (s) => { thump(s, 0, 110, 1); thump(s, 0.16, 90, 0.4); s.noise({ at: 0.05, dur: 0.5, f: 900, q: 0.6, vol: 0.3 }); }],
  cs_done: [1.1, 0.45, 0, (s) => [67, 71, 74, 79].forEach((n, i) => plink(s, i * 0.09, n, 0.5, 0.6))],
  cs_pour: [4.2, 0.45, 0.02, (s) => { chug(s, 0, 4, 62, 0.4); s.noise({ at: 1.7, dur: 2.3, f: [[0, 500], [2, 900]], q: 0.8, vol: 0.7, env: [[0.3, 1], [1.8, 0.8], [2.3, 0]], flutter: [17, 0.45] }); reps(12, (i, r) => s.tone({ at: 1.8 + r * 2, dur: 0.1, f: [[0, 160 + r * 120], [0.09, 330]], vol: 0.3 })); }],
  cs_dig: [1.6, 0.5, 0.08, (s) => { s.tone({ dur: 1.4, type: 'sawtooth', f: [[0, 95], [0.6, 150], [1.3, 100]], low: 420, vol: 0.4, env: [[0.1, 1], [1.1, 0.8], [1.4, 0]] }); s.noise({ at: 0.45, dur: 0.8, f: [[0, 500], [0.7, 1100]], q: 0.7, vol: 0.6, flutter: [21, 0.5], attack: 0.1 }); }],
  cs_dirt: [1.2, 0.5, 0.1, (s) => { s.noise({ dur: 1.05, type: 'lowpass', f: [[0, 1400], [1, 400]], vol: 0.7, attack: 0.08 }); reps(9, (i, r) => thump(s, 0.05 + r * 0.6, 90 + r * 80, 0.3)); }],
  cs_ta: [1.6, 0.5, 0, (s) => { [[0, 67], [0.12, 72], [0.24, 76]].forEach(([at, n]) => brass(s, at, n, 0.14)); [72, 76, 79, 84].forEach((n) => brass(s, 0.4, n, 1.05, 0.26)); }],
  cs_truck: [3.6, 0.55, 0, (s) => { [330, 415].forEach((f) => { s.tone({ dur: 0.18, type: 'sawtooth', f, low: 1500, vol: 0.35 }); s.tone({ at: 0.24, dur: 0.5, type: 'sawtooth', f, low: 1500, vol: 0.35, env: [[0.03, 1], [0.4, 0.8], [0.5, 0]] }); }); reps(26, (i, r) => { const f = 260 + Math.random() * 520; s.tone({ at: 0.8 + r * 2.4, dur: 0.16, f: [[0, f], [0.04, f * 1.5], [0.15, f * 0.9]], vol: 0.3 }); }); }],
  cs_dozer: [2.8, 0.55, 0.03, (s) => { chug(s, 0, 2.6, [[0, 58], [0.5, 105], [2.5, 60]], 0.7); s.noise({ at: 0.15, dur: 0.6, f: 700, q: 0.7, vol: 0.7, attack: 0.03 }); reps(7, (i) => clank(s, 0.3 + i * 0.22, 250 + (i % 3) * 40, 0.14, 0.2)); }],
  cs_mole: [1.5, 0.5, 0.05, (s) => { s.tone({ dur: 0.2, f: [[0, 220], [0.16, 900]], vol: 0.8 }); [0.35, 0.55, 0.85].forEach((at, i) => s.tone({ at, dur: 0.15, type: 'triangle', f: [[0, 900 + i * 90], [0.07, 1350], [0.14, 950]], vol: 0.5 })); }],
  cs_mixer: [4.2, 0.55, 0.02, (s) => { chug(s, 0, 4, [[0, 60], [1.2, 150], [2.8, 140], [3.9, 60]], 0.45); s.noise({ dur: 3.9, f: 700, q: 1, vol: 0.4, env: [[1.1, 1], [2.8, 0.9], [3.9, 0]], flutter: [9, 0.7] }); reps(20, (i, r) => { const f = 300 + Math.random() * 600; s.tone({ at: 1.1 + r * 2.4, dur: 0.1, f: [[0, f], [0.09, f * 2]], vol: 0.4 }); }); s.tone({ at: 3.5, dur: 0.5, type: 'sawtooth', f: [[0, 130], [0.2, 85], [0.45, 120]], low: 520, vib: [23, 14], vol: 0.6, env: [[0.04, 1], [0.35, 0.8], [0.5, 0]] }); }],
  cs_roller: [2.6, 0.45, 0.02, (s) => { chug(s, 0, 2.5, [[0, 70], [1.2, 120], [2.4, 90]], 0.8); [0, 0.22].forEach((at) => s.tone({ at, dur: 0.14, type: 'square', f: 520, low: 1500, vol: 0.25 })); }],
  cs_splat: [0.6, 0.6, 0.06, (s) => { s.tone({ dur: 0.25, f: [[0, 520], [0.22, 95]], vol: 0.9 }); s.noise({ at: 0.05, dur: 0.22, type: 'lowpass', f: 1300, vol: 0.7, attack: 0.002 }); }],
  cs_boing: [0.9, 0.5, 0.05, (s) => { s.tone({ dur: 0.8, f: [[0, 170], [0.08, 420], [0.75, 260]], vib: [15, 70], vol: 0.8, env: [[0.01, 1], [0.3, 0.6], [0.8, 0]] }); }],
  cs_fork: [4.2, 0.45, 0.02, (s) => { s.tone({ dur: 1.4, type: 'triangle', f: [[0, 180], [1.3, 520]], vol: 0.5, vib: [18, 6], env: [[0.1, 1], [1.2, 0.8], [1.4, 0]] }); [76, 79, 83, 79, 76, 79, 84, 88].forEach((n, i) => plink(s, 1.1 + i * 0.17, n, 0.35, 0.3)); s.tone({ at: 2.8, dur: 1.2, type: 'triangle', f: [[0, 520], [1.1, 170]], vol: 0.5, vib: [18, 6], env: [[0.1, 1], [1, 0.8], [1.2, 0]] }); }],
  cs_crane: [2.4, 0.4, 0.02, (s) => { s.tone({ dur: 2.3, type: 'sawtooth', f: [[0, 110], [0.6, 220], [1.8, 210], [2.2, 110]], low: 600, vol: 0.4, env: [[0.2, 1], [1.8, 0.8], [2.3, 0]] }); reps(9, (i) => s.noise({ at: 0.1 + i * 0.22, dur: 0.04, f: 1500, q: 4, vol: 0.4, attack: 0.001 })); }],
  cs_whistle: [1.2, 0.35, 0, (s) => s.tone({ dur: 1.15, f: [[0, 1500], [1.1, 380]], vol: 0.8, env: [[0.06, 0.7], [1, 1], [1.14, 0]] })],
  cs_piano: [3, 0.75, 0.02, (s) => { thump(s, 0, 130, 1); [36, 41, 43, 48, 54, 55, 59, 61, 66, 72, 73, 79].forEach((n, i) => plink(s, 0.01 + i * 0.012, n, 0.34, 2.2)); reps(12, (i, r) => plink(s, 0.5 + r * 1.3, 55 + Math.floor(Math.random() * 34), 0.22, 0.6)); clank(s, 0.6, 300, 0.2, 0.7); }],
  cs_ball: [2.2, 0.45, 0.03, (s) => { reps(7, (i) => s.noise({ at: i * 0.15, dur: 0.05, f: 1100, q: 4, vol: 0.5, attack: 0.001 })); s.noise({ at: 1.2, dur: 0.95, f: [[0, 250], [0.7, 1100], [0.9, 500]], q: 1.2, vol: 0.8, env: [[0.6, 1], [0.95, 0]] }); }],
  cs_smash: [2.2, 0.85, 0.05, (s) => { thump(s, 0, 140, 1); s.noise({ dur: 0.7, type: 'lowpass', f: [[0, 2600], [0.6, 350]], vol: 0.8, attack: 0.002 }); reps(24, (i, r) => { const at = 0.08 + r * r * 1.6; s.tone({ at, dur: 0.08, f: 260 + Math.random() * 380, vol: 0.4, attack: 0.001 }); s.noise({ at, dur: 0.05, f: 1500 + r * 900, vol: 0.4, attack: 0.001 }); }); }],
  cs_mend: [2.8, 0.45, 0, (s) => { reps(24, (i) => { const at = i * 0.095; s.tone({ at, dur: 0.07, f: 330 + i * 24, vol: 0.55, attack: 0.001 }); s.noise({ at, dur: 0.04, f: 1700, vol: 0.4, attack: 0.001 }); }); [72, 76, 81].forEach((n, i) => plink(s, 2.3 + i * 0.09, n, 0.5, 0.4)); }],
  cs_hey: [0.9, 0.4, 0.05, (s) => { yell(s, 0, 0.26, 230, 330, 0.5); yell(s, 0.3, 0.42, 250, 390, 0.55); }],
  cs_tea: [3.4, 0.45, 0, (s) => { s.tone({ dur: 1.6, f: [[0, 1200], [0.7, 2100], [1.5, 2250]], vib: [21, 60], vol: 0.45, env: [[0.5, 0.7], [1.3, 1], [1.6, 0]] }); s.noise({ dur: 1.6, type: 'highpass', f: 3600, vol: 0.2, env: [[0.6, 1], [1.6, 0]] }); [0, 0.24, 0.48].forEach((d) => s.tone({ at: 1.75 + d, dur: 0.12, f: [[0, 420], [0.11, 760]], vol: 0.35 })); yell(s, 2.6, 0.7, 210, 235, 0.3, 700); }],
  cs_bark: [3.6, 0.5, 0.03, (s) => { [0, 0.26, 1.5, 3.05, 3.28].forEach((at) => { s.tone({ at, dur: 0.15, type: 'sawtooth', f: [[0, 390], [0.04, 620], [0.14, 300]], low: 1900, vol: 0.6 }); s.noise({ at, dur: 0.09, f: 1200, vol: 0.4, attack: 0.003 }); }); reps(11, (i) => s.noise({ at: 1.75 + i * 0.09, dur: 0.07, f: 900, q: 0.8, vol: 0.45, attack: 0.01 })); }],
  // hut disco: a four-bar bounce of its own
  cs_disco: [5, 0.5, 0, (s) => { const T = 0.238; reps(20, (i) => { if (i % 2 === 0) thump(s, i * T, 120, 0.9); else s.noise({ at: i * T, dur: 0.09, type: 'highpass', f: 5200, vol: 0.35, attack: 0.001 }); s.tone({ at: i * T, dur: 0.15, type: 'square', f: hz([45, 57, 45, 57, 48, 60, 48, 60, 41, 53, 41, 53, 43, 55, 43, 55, 45, 57, 45, 57][i]), low: 700, vol: 0.4 }); }); [[0, 69], [1.5, 72], [2.5, 76], [4, 74], [5, 72], [6.5, 67], [8, 65], [9.5, 69], [10.5, 72], [12, 74], [13, 71], [14.5, 67], [16, 69], [17, 76], [18, 81]].forEach(([k, n]) => s.tone({ at: k * T, dur: 0.22, type: 'sawtooth', f: hz(n), low: 2200, vol: 0.3 })); }],
  cs_goose: [4, 0.5, 0.02, (s) => { s.noise({ dur: 0.3, f: [[0, 400], [0.25, 900]], q: 4, vol: 0.4 }); [0.7, 1.0, 1.55, 1.8].forEach((at, i) => s.tone({ at, dur: 0.22, type: 'sawtooth', f: [[0, 330 + (i % 2) * 60], [0.06, 470 + (i % 2) * 60], [0.2, 300]], low: 1500, vol: 0.6, vib: [31, 22] })); s.noise({ at: 2.45, dur: 1.4, f: [[0, 2400], [1.3, 350]], q: 0.8, vol: 0.8, env: [[0.12, 1], [0.8, 0.8], [1.4, 0]], flutter: [12, 0.4] }); reps(8, (i) => s.tone({ at: 3.1 + i * 0.09, dur: 0.08, f: [[0, 240], [0.07, 480]], vol: 0.35 })); }],
  cs_rocket: [5.2, 0.6, 0, (s) => { reps(4, (i) => s.tone({ at: i * 0.22, dur: 0.12, f: 700, vol: 0.4 })); s.noise({ at: 0.4, dur: 4.6, type: 'lowpass', f: [[0, 260], [1.2, 1300], [2.8, 700], [4.5, 260]], vol: 0.9, env: [[0.8, 1], [3, 0.6], [4.6, 0]], flutter: [15, 0.35] }); s.tone({ at: 1, dur: 3.8, f: [[0, 160], [2, 900], [3.7, 170]], vol: 0.3, vib: [9, 14], env: [[0.4, 1], [3, 0.7], [3.8, 0]] }); }],
  cs_cones: [2.4, 0.4, 0, (s) => [60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84, 86, 88, 91, 93].forEach((n, i) => s.tone({ at: i * 0.11, dur: 0.16, f: [[0, hz(n) * 0.75], [0.07, hz(n)]], vol: 0.5 }))],
  cs_bars: [2.4, 0.3, 0, (s) => reps(14, (i) => s.tone({ at: i * 0.16, dur: 0.1, type: 'triangle', f: hz(i % 2 ? 79 : 74), vol: 0.5 }))],
  cs_pipes: [2.8, 0.5, 0, (s) => { [55, 62, 59, 67, 71].forEach((n, i) => { s.tone({ at: i * 0.32, dur: 0.5, f: hz(n), vol: 0.7, env: [[0.04, 1], [0.35, 0.6], [0.5, 0]] }); s.noise({ at: i * 0.32, dur: 0.3, f: hz(n) * 2, q: 9, vol: 0.5, attack: 0.03 }); }); s.noise({ at: 1.35, dur: 0.5, f: 2100, q: 0.7, vol: 0.4 }); }],
  cs_sign: [2.2, 0.4, 0.03, (s) => { reps(4, (i) => s.noise({ at: i * 0.42, dur: 0.4, f: [[0, 400], [0.2, 1300], [0.39, 400]], q: 1.4, vol: 0.6, attack: 0.15 })); s.tone({ at: 1.8, dur: 0.3, f: [[0, 330], [0.06, 660]], vol: 0.5 }); }],
  cs_flood: [2.6, 0.45, 0, (s) => { reps(4, (i) => { s.noise({ at: i * 0.12, dur: 0.04, f: 1700, q: 3, vol: 0.8, attack: 0.001 }); }); [57, 64, 69, 73, 76, 81].forEach((n, i) => s.tone({ at: 0.5 + i * 0.12, dur: 1.3 - i * 0.1, type: 'triangle', f: hz(n), vol: 0.3, attack: 0.02 })); }],
  cs_splash: [0.9, 0.5, 0.1, (s) => { s.noise({ dur: 0.7, f: [[0, 2500], [0.6, 650]], q: 0.6, vol: 0.9 }); reps(6, (i, r) => s.tone({ at: 0.12 + r * 0.45, dur: 0.09, f: [[0, 400 + r * 500], [0.08, 1300]], vol: 0.35 })); }],
  cs_mud: [0.9, 0.5, 0.1, (s) => { s.tone({ dur: 0.25, f: [[0, 260], [0.12, 90], [0.24, 210]], vol: 0.8 }); s.noise({ dur: 0.25, type: 'lowpass', f: 800, vol: 0.6, attack: 0.01 }); s.tone({ at: 0.35, dur: 0.3, f: [[0, 500], [0.12, 950], [0.28, 700]], vol: 0.35 }); }],
  cs_snip: [0.4, 0.5, 0, (s) => [0, 0.13].forEach((at) => { s.noise({ at, dur: 0.09, f: 4200, q: 1.5, vol: 0.8, attack: 0.002 }); s.tone({ at: at + 0.05, dur: 0.12, f: 2400, vol: 0.35, attack: 0.001 }); })],
  cs_popper: [0.7, 0.5, 0.08, (s) => { s.tone({ dur: 0.12, f: [[0, 700], [0.1, 160]], vol: 0.9, attack: 0.001 }); s.noise({ dur: 0.5, type: 'highpass', f: 2500, vol: 0.4, attack: 0.002 }); }],
  cs_cheer: [3.2, 0.5, 0.02, (s) => { s.noise({ dur: 3.1, f: [[0, 700], [0.6, 1300], [3, 800]], q: 0.7, vol: 0.7, env: [[0.3, 1], [2, 0.7], [3.1, 0]], flutter: [10, 0.3] }); reps(7, (i) => yell(s, (i * 0.31) % 1.5, 0.8, 230 + (i * 67) % 210, 360 + (i * 67) % 260, 0.12, 2000)); }],
  cs_fanfare: [2.6, 0.5, 0, (s) => { [[0, 62], [0.2, 66], [0.4, 69], [0.6, 74], [0.95, 71], [1.15, 74], [1.35, 78]].forEach(([at, n], i) => { const d = i === 6 ? 1.1 : 0.18; brass(s, at, n, d, 0.3); brass(s, at, n - 5 + (i % 2), d, 0.16); }); reps(8, (i) => s.noise({ at: i * 0.17, dur: 0.06, f: 2300, q: 0.7, vol: 0.2, attack: 0.001 })); thump(s, 1.35, 120, 0.7); }],
  cs_pack: [2.7, 0.5, 0, (s) => { s.tone({ dur: 2.3, f: [[0, 900], [2.2, 110]], vib: [12, 45], vol: 0.6, env: [[0.1, 1], [2, 0.8], [2.3, 0]] }); s.noise({ dur: 2.3, f: [[0, 600], [2.2, 2600]], q: 1.2, vol: 0.4, env: [[1.8, 1], [2.3, 0]] }); s.tone({ at: 2.32, dur: 0.2, f: [[0, 300], [0.15, 900]], vol: 0.9 }); }],
};
