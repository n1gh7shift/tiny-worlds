// Haunted Hill: a crooked house (Creakmore Hall) on a hill that coils up like a snail shell. Everyone who
// lives here is friendly: a housework ghost, a tiny ghost who tries to scare, one who never wakes up, one who
// thinks a lampshade is a good disguise, one lost in the maze and one at the pipe organ; a bone band that
// falls to bits, pumpkins that sing, a clumsy witch and her cauldron, armour driven by a mouse, a knitting
// spider, a cat, bats, and a coach pulled by a giant snail on roller skates.
// Tapping the crooked clock tower brings them all out to dance at the midnight ball.
//
// Kept cheap for the panels' GPUs, one of which has no instancing: what stands still is one mesh. Every
// character is a little tree of joints (plain Object3Ds, never drawn) with simple shapes hung on them, and each
// frame the corners of the shapes that moved are written into a handful of merged meshes: the whole cast is about
// five draw calls. All characters face +z of their own joints. World: +x right, +z to home.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  C, lerp, smoothstep as ss, clamp01, vnoise, makeRand, prep, paint, jitter, mergeGeometries, makeScheduler, disposeObject, pop, TAU, TINY,
} from '../kit.js';

// Extra keys: matR,G,B (lifts the paint after dark), earth (tint of the ground), farC, cloud, mist + mistA,
// ghost (their own glow), pane (window glass), lamp (lantern faces), beam (pools of light), sign.
const PRESETS = {
  day: { top: '#2f86cc', horizon: '#e6e6d8', el: 42, az: 48, sun: '#ffe6bd', sunI: 2.3, disc: '#fff3d2',
    hemiSky: '#dfe6ee', hemiGround: '#b99a6c', hemiI: 1.3, stars: 0, glow: 0.3,
    matR: 1, matG: 1, matB: 1, earth: '#ffffff', farC: '#ffffff', cloud: '#fff6e8', mist: '#fff6e4', mistA: 0.62,
    ghost: '#4a5260', pane: '#7f9db0', lamp: 0.75, beam: 0, sign: 1 },
  sunset: { top: '#6d2f6e', horizon: '#ff8426', el: 24, discEl: 6, az: -70, sun: '#ff9548', sunI: 2.5, disc: '#ffd98a',
    hemiSky: '#f2ac9c', hemiGround: '#a8603f', hemiI: 1.85, stars: 0.12, glow: 1.0,
    matR: 1.1, matG: 1.04, matB: 1.08, earth: '#ffdcc0', farC: '#ffb58f', cloud: '#ff8d5c', mist: '#ffb878', mistA: 0.5,
    ghost: '#6a4a52', pane: '#ffc25e', lamp: 1.1, beam: 0.4, sign: 1.05 },
  night: { top: '#0a0624', horizon: '#46307e', el: 46, discEl: 7, az: -70.5, sun: '#a9b6ff', sunI: 0.95, disc: '#fff2c4',
    hemiSky: '#8a7edc', hemiGround: '#47866a', hemiI: 1.6, stars: 1, glow: 0.2,
    matR: 1.95, matG: 1.85, matB: 1.7, earth: '#cfd8d0', farC: '#7a66b4', cloud: '#4b3a86', mist: '#58d892', mistA: 0.42,
    ghost: '#6f8f96', pane: '#ffd05e', lamp: 1.5, beam: 1, sign: 1.15 },
};

// ---- where everything is
const HX = 0, HZ = -9, R0 = 13.3, PITCH = 2.9, STEP = 2.2, TOP = STEP * 2; // the hill: two turns of a ledge
const HOUSE = [-0.7, TOP, -10], FLOOR = [0.9, 6.3];                           // house; middle of the dance lawn
const GATE = [0, 10.2], CAULD = [-4.7, 5.6], BAND = [12.4, 2.6], ORGAN = [5.6, -5.4], MAZE = [-13.4, 2.6];
const TREE_L = [-12.9, 8.6], TREE_R = [14.6, -4.4], CHAIR = [-4.9, -4.9], LAMPY = [2.5, -3.2], LINE = [4.8, 4.35];
const ROAD = [0, -5.8, 18.6, 17.4];
const BEAT = 0.36, INTRO = 3.4, BALL_LEN = INTRO + 48 * BEAT + 2.6;           // the ball: twelve chimes, sixteen bars, a bow

const STONE = '#8d8a9c', IRON = '#3c3a50', WOOD = '#8a5f45', CREAM = '#f3e6c8', PLUM = '#7a5c96', TEAL = '#2f7f86', SLATE = '#3f4a6b', BONE = '#fbf3dc';
const ORANGE = '#f08a24', RED = '#d8453a', GOLD = '#e9b93c', MOSS = '#7f9a48', PINK = '#ff8fb8', LIME = '#9be564', BLACK = '#2a2634';
const PARTY = ['#ff5f8f', '#ffd23c', '#7dff9a', '#5fd0ff', '#c98bff', '#ff9a3c'];

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0), DOWN = V(0, -1, 0);
const mod = (a, n) => ((a % n) + n) % n;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const swell = (k, a, b) => ss(0, a, k) * ss(1, b, k);
const turn = (from, to, k) => from + (mod(to - from + Math.PI, TAU) - Math.PI) * k;

// The hill: a ledge climbs round it twice, starting and ending at the front.
const spiral = (w) => Math.floor(w) + ss(0.42, 0.95, w - Math.floor(w));
const yard = (x, z) => 0.95 * ss(9.9, 5.4, z) * ss(3.3, 4.6, z) * ss(5.4, 6.6, x) * ss(12.7, 11.4, x);
function hill(x, z) {
  const dx = x - HX, dz = z - HZ, r = Math.hypot(dx, dz);
  if (r > R0) return yard(x, z);
  const v = mod(Math.atan2(dx, dz), TAU) / TAU, u = (R0 - r) / PITCH;
  return Math.min(Math.max(STEP * (v + spiral(u - v)), 0), TOP);
}
const heightAt = (x, z) => { const h = hill(x, z); return h + (vnoise(x * 0.4, z * 0.4) - 0.5) * 0.14 * (h > 0.02 && h < TOP ? 0.5 : 1); };
// a point k turns along the ledge
const ledge = (k, o) => { const r = R0 - PITCH * (k + 0.2), a = k * TAU; return o.set(HX + Math.sin(a) * r, STEP * k, HZ + Math.cos(a) * r); };

// ---------------------------------------------------------------- geometry collector
function sink() {
  const list = [], s = { list, m: null, warp: null };
  s.add = (g) => {
    if (s.m) g.applyMatrix4(s.m);
    if (s.warp) { const p = g.attributes.position, v = V(); for (let i = 0; i < p.count; i++) { s.warp(v.fromBufferAttribute(p, i)); p.setXYZ(i, v.x, v.y, v.z); } g.computeVertexNormals(); }
    list.push(g); return s;
  };
  s.at = (x = 0, y = 0, z = 0, ry = 0, k = 1) => { s.m = new THREE.Matrix4().makeRotationY(ry).scale(V(k, k, k)).setPosition(x, y, z); return s; };
  s.box = (c, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => { const g = prep(new THREE.BoxGeometry(w, h, d), C(c)); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry); return s.add(g.translate(x, y, z)); };
  s.cyl = (c, r1, r0, h, seg, x, y, z, axis = 'y', open = false) => { const g = prep(new THREE.CylinderGeometry(r1, r0, h, seg, 1, open), C(c)); if (axis === 'x') g.rotateZ(Math.PI / 2); if (axis === 'z') g.rotateX(Math.PI / 2); return s.add(g.translate(x, y, z)); };
  s.cone = (c, r, h, seg, x, y, z) => s.cyl(c, 0, r, h, seg, x, y + h / 2, z);
  s.ball = (c, sx, sy, sz, x, y, z, d = 1) => s.add(prep(new THREE.IcosahedronGeometry(1, d), C(c)).scale(sx, sy, sz).translate(x, y, z));
  s.beam = (c, r0, a, b, r1 = r0, sides = 4) => {
    const d = V(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
    return s.add(prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, true).translate(0, len / 2, 0), C(c)).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize())).translate(...a));
  };
  s.limb = (c, pts, r0, r1, sides = 5) => { for (let i = 0; i < pts.length - 1; i++) s.beam(c, lerp(r0, r1, i / (pts.length - 1)) * 1.06, pts[i], pts[i + 1], lerp(r0, r1, (i + 1) / (pts.length - 1)), sides); if (r0 > 0.2) for (let i = 1; i < pts.length - 1; i++) { const q = lerp(r0, r1, i / (pts.length - 1)) * 1.04; if (q > 0.1) s.ball(c, q, q, q, ...pts[i], 0); } return s; };
  s.loft = (loops, fn) => s.add(loft(loops, fn));
  s.done = () => mergeGeometries(list);
  return s;
}
// A skin over a stack of loops of points. Loops run from the front (+z) towards +x, bottom loop first.
function loft(loops, fn) {
  const pos = [], cols = [], n = loops[0].length;
  for (let i = 0; i < loops.length - 1; i++) for (let j = 0; j < n; j++) {
    const a = loops[i][j], b = loops[i][(j + 1) % n], c = loops[i + 1][j], d = loops[i + 1][(j + 1) % n], q = fn(i, j);
    for (const p of [a, b, d, a, d, c]) { pos.push(p[0], p[1], p[2]); cols.push(q.r, q.g, q.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); g.computeVertexNormals();
  g.setAttribute('normal', g.attributes.normal); return g;
}
const ringLoop = (n, r, y, dx = 0, dz = 0) => Array.from({ length: n }, (_, j) => { const a = (j - 0.5) / n * TAU; return [dx + Math.sin(a) * r, y, dz + Math.cos(a) * r]; });
function rectLoop(hw, hd, y, n = 3, dx = 0, dz = 0) {
  const c = [[-hw, hd], [hw, hd], [hw, -hd], [-hw, -hd]], o = [];
  for (let s = 0; s < 4; s++) for (let i = 0; i < n; i++) { const [a, b] = c[s], [d, e] = c[(s + 1) % 4], k = i / n; o.push([dx + lerp(a, d, k), y, dz + lerp(b, e, k)]); }
  return o;
}

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(4711);
  const jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const sched = makeScheduler();
  const mat4 = new THREE.Matrix4(), mat4b = new THREE.Matrix4(), quat = new THREE.Quaternion(), quat2 = new THREE.Quaternion();
  const tmp = V(), tmp2 = V(), tmp3 = V(), p1 = V(), p2 = V();
  let mode = ctx.preset(), clock = 0, amp = 1;
  const isDay = () => mode === 'day';
  const snd = (name, pos, vol = 1, rate = 1) => audio.play(name, pos, vol * amp, rate);

  // ---------------------------------------------------------------- materials
  const lambert = (o) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...o });
  const basic = (o) => new THREE.MeshBasicMaterial({ vertexColors: true, ...o });
  const mat = lambert(), groundMat = lambert(), farMat = lambert({ side: THREE.DoubleSide }), cloudMat = lambert({ fog: false });
  const ghostMat = lambert({ side: THREE.DoubleSide });
  const glowMat = basic({ side: THREE.DoubleSide }), glassMat = basic(), lampMat = basic(); // glowMat: eyes, lights and silhouettes
  const mistMat = basic({ transparent: true, depthWrite: false, opacity: 0.2 });
  const airMat = basic({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false });
  const spotMat = basic({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false });
  const mats = [mat, groundMat, farMat, cloudMat, ghostMat, glowMat, glassMat, lampMat, mistMat, airMat, spotMat];
  const mk = (geo, m = mat, cast = true, receive = false, parent = group) => { const o = new THREE.Mesh(geo, m); o.castShadow = cast; o.receiveShadow = receive; parent.add(o); return o; };

  // ---------------------------------------------------------------- particles: a fixed pool, nothing allocated while running
  const PMAX = 220;
  const pPos = new Float32Array(PMAX * 18), pTint = new Float32Array(PMAX * 18), pGeo = new THREE.BufferGeometry(); // each is an octahedron: six corners
  { const ix = []; for (let i = 0; i < PMAX; i++) for (const f of [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5]) ix.push(i * 6 + f); pGeo.setIndex(ix); }
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage)); pGeo.setAttribute('color', new THREE.BufferAttribute(pTint, 3).setUsage(THREE.DynamicDrawUsage));
  const pMesh = new THREE.Mesh(pGeo, basic({ side: THREE.DoubleSide })); pMesh.frustumCulled = false; group.add(pMesh);
  const pool = Array.from({ length: PMAX }, () => ({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 1, st: null, col: null, seed: 0 }));
  let pNext = 0, dim = 1;
  const style = (c, speed, up, size, life, g, drag = 0, spread = 0.2, o = {}) => ({ c: c.map(C), speed, up, size, life, g, drag, spread, grow: 0, lit: true, sway: 0, ...o });
  const FX = {
    leaf: style(['#d8762c', '#c4522c', '#e6a93a', '#a8562e'], 0.5, 0.1, 0.11, 6, 0.32, 0.6, 3, { sway: 1.6 }),
    burst: style(['#d8762c', '#c4522c', '#e6a93a', '#a8562e'], 2.8, 2.6, 0.13, 2.2, 3, 1.2, 1.4, { sway: 1.6 }),
    dust: style(['#e8dcc4', '#cfc2b4', '#f6eedd'], 1.1, 0.8, 0.17, 1, -0.3, 1.4, 0.4, { grow: 1 }),
    smoke: style(['#d6cfe4', '#c3bbd6', '#e6e0ee'], 0.2, 1.0, 0.17, 2.4, -0.2, 0.5, 0.15, { grow: 1, sway: 0.5 }),
    steam: style([LIME, '#b8f59a', '#8fe0a8'], 0.18, 0.9, 0.12, 1.7, -0.2, 0.5, 0.7, { grow: 1, sway: 0.5, lit: false }),
    slime: style([LIME, '#5fd08a', '#d8ff9a'], 2.6, 5.2, 0.13, 1, 10, 0, 0.6, { lit: false }),
    magic: style([LIME, '#c98bff', '#ff8fd0', '#ffe27a'], 1.5, 1.6, 0.09, 1.4, 0.4, 1, 0.5, { lit: false }),
    note: style(PARTY, 0.5, 1.5, 0.13, 1.7, -0.3, 0.4, 0.6, { lit: false, sway: 1.2 }),
    party: style(PARTY, 4.4, 6.4, 0.12, 2, 4.6, 1, 0.4, { lit: false }),
    wisp: style(['#a8ffb0', '#d6ff9a', '#9fe8ff'], 0.35, 0.25, 0.06, 4.5, -0.02, 0.2, 6, { lit: false, sway: 1 }),
    bone: style([BONE, '#e8dcc0'], 2.2, 2.6, 0.06, 0.8, 9, 0, 0.5),
    spark: style(['#fff6c8', '#ffd25a', '#9fd4ff'], 2.2, 2, 0.06, 0.6, 8, 0, 0.1, { lit: false }),
    star: style(['#fff3b0', '#ffffff', '#ffe27a'], 0.25, 0.3, 0.06, 1.3, 0.2, 0.4, 0.3, { lit: false }),
    crumb: style(['#c98a4a', '#e6b06a', '#8a5a34'], 1.6, 2.4, 0.07, 0.9, 9, 0, 0.3),
  };
  function emit(n, x, y, z, st, k = 1) {
    for (let i = 0; i < n; i++) {
      const p = pool[pNext]; pNext = (pNext + 1) % PMAX;
      const a = Math.random() * TAU, s = st.speed * k * (0.35 + Math.random() * 0.65), j = st.spread;
      p.on = true; p.st = st; p.col = st.c[Math.floor(Math.random() * st.c.length)]; p.seed = Math.random() * TAU;
      p.x = x + (Math.random() - 0.5) * j; p.y = y + (Math.random() - 0.5) * j * 0.5; p.z = z + (Math.random() - 0.5) * j;
      p.vx = Math.cos(a) * s; p.vz = Math.sin(a) * s; p.vy = st.up * k * (0.6 + Math.random() * 0.4);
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
      p.x += (p.vx + (st.sway ? Math.sin(p.age * 2.3 + p.seed) * st.sway * 0.4 : 0)) * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (st.g > 0.3 && p.vy < 0) { const h = p.y < TOP + 0.3 ? hill(p.x, p.z) + p.size * 0.5 : -1; if (p.y < h) { p.y = h; p.vx = p.vy = p.vz = 0; } }
      const k = p.age / p.life, s = p.size * (st.grow ? (0.6 + 2 * k) * (1 - k * k) : Math.min(k * 12, 1) * (1 - k * k * k));
      const h = s * (st.sway > 1.5 ? 0.35 : 1), o = n * 18, c = st.lit && dim < 0.99 ? pCol.copy(p.col).multiplyScalar(dim) : p.col;
      for (let j = 0; j < 18; j += 3) { pPos[o + j] = p.x; pPos[o + j + 1] = p.y; pPos[o + j + 2] = p.z; pTint[o + j] = c.r; pTint[o + j + 1] = c.g; pTint[o + j + 2] = c.b; }
      pPos[o] += s; pPos[o + 3] -= s; pPos[o + 8] += s; pPos[o + 11] -= s; pPos[o + 13] += h; pPos[o + 16] -= h;
      n++;
    }
    pMesh.visible = n > 0; pGeo.setDrawRange(0, n * 24);
    if (n) { pGeo.attributes.position.needsUpdate = true; pGeo.attributes.color.needsUpdate = true; }
  }

  // ================================================================ PUPPETS: joints and shared shapes
  const stage = new THREE.Object3D(), parts = {}, shapes = {};
  const white = C('#ffffff');
  // batch: which merged mesh the shape goes in. 'slow' is for things that hardly ever move.
  const shape = (k, geo, batch = 'solid') => { geo.deleteAttribute('normal'); const g = mergeVertices(geo, 1e-4); geo.dispose(); const q = g.index.array, ix = []; for (let i = 0; i < q.length; i += 3) if (q[i] !== q[i + 1] && q[i + 1] !== q[i + 2] && q[i] !== q[i + 2]) ix.push(q[i], q[i + 1], q[i + 2]); shapes[k] = { pos: g.attributes.position.array, col: g.attributes.color.array, ix, n: g.attributes.position.count, batch }; g.dispose(); parts[k] = []; };
  const merged = (fn) => { const s = sink(); fn(s); return s.done(); };
  const plain = (g) => prep(g, white);
  shape('ball', plain(new THREE.SphereGeometry(1, 6, 5)));
  shape('dot', plain(new THREE.IcosahedronGeometry(1, 0))); shape('bead', plain(new THREE.OctahedronGeometry(1.1, 0))); // small dots become beads
  shape('box', plain(new THREE.BoxGeometry(1, 1, 1)));
  shape('cyl', plain(new THREE.CylinderGeometry(1, 1, 1, 6)));
  shape('cone', plain(new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0)));
  shape('rod', plain(new THREE.CylinderGeometry(1, 1, 1, 4, 1, true).translate(0, -0.5, 0)));  // hangs down from its joint
  shape('bone', merged((s) => { s.cyl(white, 0.62, 0.62, 1, 4, 0, -0.5, 0, 'y', true); for (const y of [-0.03, -0.97]) s.add(prep(new THREE.OctahedronGeometry(1.35, 0), white).scale(1, 0.1, 1).translate(0, y, 0)); }));
  shape('skull', merged((s) => { // big round head, small chin, wide friendly sockets
    s.ball(white, 0.3, 0.29, 0.29, 0, 0.27, 0).box(white, 0.3, 0.14, 0.2, 0, 0.06, 0.1);
    for (const e of [-1, 1]) s.ball('#2c2438', 0.1, 0.12, 0.06, e * 0.115, 0.25, 0.25, 0).ball('#ffffff', 0.024, 0.03, 0.02, e * 0.1, 0.285, 0.3, 0);
    s.cone('#2c2438', 0.035, 0.06, 3, 0, 0.12, 0.27);
    for (const x of [-0.075, 0, 0.075]) s.box('#8c8070', 0.012, 0.07, 0.02, x, 0.02, 0.2);
  }));
  shape('ribs', merged((s) => {
    for (let i = 0; i < 4; i++) s.add(prep(new THREE.TorusGeometry(0.2 + 0.035 * Math.sin(i * 1.1), 0.036, 3, 6), white).rotateX(Math.PI / 2).scale(1, 1, 0.72).translate(0, i * 0.105, 0));
    s.box(white, 0.05, 0.36, 0.04, 0, 0.17, 0.15).box(white, 0.52, 0.05, 0.05, 0, 0.36, 0);
  }));
  // a ghost: a sheet with a scalloped hem that trails out behind
  shape('ghost', (() => {
    const N = 10, prof = [[0.5, 0], [0.48, 0.32], [0.42, 0.72], [0.38, 1.02], [0.26, 1.22], [0.1, 1.32], [0.001, 1.335]];
    const loops = prof.map(([r, y], i) => ringLoop(N, r, y, 0, -Math.pow(1 - y / 1.34, 2) * 0.34).map((p, j) => (i ? p : [p[0] * (j % 2 ? 1.08 : 0.86), j % 2 ? -0.2 : 0.02, p[2]])));
    const lo = C('#a9b6e8'), hi = C('#ffffff');
    return loft(loops, (i) => lo.clone().lerp(hi, clamp01((i + 0.6) / 4)));
  })(), 'ghost');
  shape('paw', plain(new THREE.SphereGeometry(1, 6, 4)), 'ghost');
  const eyeball = (white2) => merged((s) => {
    const sp = (c, r, w, h, x, y, z) => s.add(prep(new THREE.SphereGeometry(r, w, h), C(c)).translate(x, y, z));
    if (white2) { sp('#ffffff', 1, 7, 4, 0, 0, 0); s.list[0].scale(1, 1, 0.6); sp('#1c1826', 0.5, 5, 3, 0, 0, 0.36); s.list[1].scale(1, 1, 1.0); sp('#ffffff', 0.17, 3, 2, 0.18, 0.2, 0.84); }
    else { sp('#241c34', 1, 6, 4, 0, 0, 0); s.list[0].scale(0.8, 1.1, 0.5); sp('#ffffff', 0.27, 3, 2, 0.2, 0.42, 0.42); }
  });
  shape('eye', eyeball(false), 'glow'); shape('eyeW', eyeball(true), 'glow');
  shape('mouth', merged((s) => { const o = new THREE.CircleGeometry(1, 9); s.add(prep(o, C('#4a2040'))); s.add(prep(new THREE.CircleGeometry(0.58, 7), C('#ff7f96')).translate(0, -0.36, 0.02)); }), 'glow');
  shape('glow', plain(new THREE.SphereGeometry(1, 6, 4)), 'glow');
  shape('tri', plain(new THREE.CylinderGeometry(1, 1, 0.5, 3).rotateX(Math.PI / 2)), 'glow'); // pumpkin eyes, flames
  shape('pump', (() => { // ribbed pumpkin, standing on y = 0, one unit across
    const N = 12, prof = [[0.12, 0], [0.42, 0.1], [0.52, 0.46], [0.42, 0.68], [0.2, 0.78], [0.02, 0.72]];
    return loft(prof.map(([r, y]) => ringLoop(N, r, y).map((p, j) => [p[0] * (j % 2 ? 1 : 0.88), p[1], p[2] * (j % 2 ? 1 : 0.88)])), (i, j) => (j % 4 < 2 ? C('#ffffff') : C('#e2ddd6')));
  })());
  shape('hedge', (() => { const g = plain(new THREE.BoxGeometry(1, 1, 1, 3, 2, 1)), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = 1 + (vnoise(x * 7 + z * 5, y * 6 + z * 3) - 0.5) * 0.3; p.setXYZ(i, x * (1 + (n - 1) * 0.3), y * (y > 0.2 ? n : 1) + 0.5, z * n * 1.05); } g.computeVertexNormals(); return paint(g, (c) => C(c.y > 0.9 ? '#ffffff' : '#c9cfc0')); })(), 'slow');
  shape('stone', (() => { // a headstone with a rounded top
    const o = new THREE.Shape(); o.moveTo(-0.5, 0); o.lineTo(0.5, 0); o.lineTo(0.5, 0.68); o.quadraticCurveTo(0.46, 1, 0, 1.04); o.quadraticCurveTo(-0.46, 1, -0.5, 0.68);
    return plain(new THREE.ExtrudeGeometry(o, { depth: 0.2, bevelEnabled: false, curveSegments: 5 }).translate(0, 0, -0.1));
  })(), 'slow');
  const flat = (pts, m = white) => { const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b)))); return prep(g, m); };
  const twoSided = (g) => { const b = g.clone(), p = b.attributes.position; for (let i = 0; i < p.count; i += 3) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); p.setXYZ(i, p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)); p.setXYZ(i + 1, x, y, z); } return mergeGeometries([g, b]); };
  shape('bat', merged((s) => s.ball(white, 0.19, 0.22, 0.17, 0, 0, 0, 0).cone(white, 0.07, 0.2, 4, -0.09, 0.12, 0).cone(white, 0.07, 0.2, 4, 0.09, 0.12, 0)
    .ball('#fff6b0', 0.045, 0.05, 0.03, -0.065, 0.05, 0.135, 0).ball('#fff6b0', 0.045, 0.05, 0.03, 0.065, 0.05, 0.135, 0)));
  shape('wing', twoSided(flat([[0, 0.14], [0.35, 0.3], [0.85, 0.14], [0.66, 0.02], [0.6, -0.16], [0.42, -0.03], [0.34, -0.2], [0.18, -0.06], [0, -0.12]]).rotateX(-0.2)));
  shape('wheel', merged((s) => { s.add(prep(new THREE.TorusGeometry(0.88, 0.12, 3, 10), white).rotateY(Math.PI / 2)); for (let i = 0; i < 3; i++) s.box('#d8cfc0', 0.12, 1.72, 0.12, 0, 0, 0, i / 3 * Math.PI); s.cyl('#d8cfc0', 0.22, 0.22, 0.3, 6, 0, 0, 0, 'x'); }));
  shape('sdisc', prep(new THREE.CircleGeometry(1, 10), C('#1d1530')), 'glow');
  shape('sbar', prep(new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0), C('#1d1530')), 'glow');
  shape('spot', plain(new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2)), 'spot');

  const node = (parent = stage, x = 0, y = 0, z = 0) => { const o = new THREE.Object3D(); o.rotation.order = 'YXZ'; o.position.set(x, y, z); parent.add(o); return o; };
  function P(k, c, parent, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) {
    if (k === 'dot' && Math.max(sx, sy, sz) < 0.1) k = 'bead';
    const o = node(parent, x, y, z);
    o.k = k; o.col = C(c); o.scale.set(sx, sy, sz); o.rotation.set(rx, ry, rz);
    parts[k].push(o); return o;
  }
  // stretch a rod from a to b, given as points of its parent
  const aimV = V();
  function stick(o, ax, ay, az, bx, by, bz, r) {
    aimV.set(bx - ax, by - ay, bz - az); const len = aimV.length() || TINY;
    o.position.set(ax, ay, az); o.quaternion.setFromUnitVectors(DOWN, aimV.divideScalar(len)); o.scale.set(r, len, r);
  }
  const bar = (k, c, parent, a, b, r) => { const o = P(k, c, parent); stick(o, ...a, ...b, r); return o; };
  const batches = {};
  function finishParts() {
    const looks = { solid: [mat, true], slow: [mat, true], ghost: [ghostMat, true], glow: [glowMat, false], spot: [spotMat, false] };
    for (const key in looks) {
      const list = []; let n = 0, m = 0; for (const k in shapes) if (shapes[k].batch === key) for (const p of parts[k]) { p.b = key; p.at = n; p.s = shapes[k]; n += p.s.n; m += p.s.ix.length; list.push(p); }
      const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), ix = new Uint16Array(m); let j = 0;
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setIndex(new THREE.BufferAttribute(ix, 1));
      const o = mk(geo, looks[key][0], looks[key][1]); o.frustumCulled = false; if (key === 'spot') o.renderOrder = 3;
      batches[key] = { pos, col, geo, mesh: o, moved: false, tinted: false };
      for (const p of list) { for (let i = 0; i < p.s.ix.length; i++) ix[j++] = p.s.ix[i] + p.at; tint(p, p.col); }
    }
  }
  function tint(o, c) { const b = batches[o.b], q = o.s.col; for (let i = 0, j = o.at * 3; i < q.length; i += 3, j += 3) { b.col[j] = q[i] * c.r; b.col[j + 1] = q[i + 1] * c.g; b.col[j + 2] = q[i + 2] * c.b; } b.tinted = true; }
  function place(o) {
    const b = batches[o.b], q = o.s.pos, out = b.pos, e = o.matrixWorld.elements, a0 = e[0], a1 = e[1], a2 = e[2], b0 = e[4], b1 = e[5], b2 = e[6], c0 = e[8], c1 = e[9], c2 = e[10], d0 = e[12], d1 = e[13], d2 = e[14];
    for (let i = 0, j = o.at * 3, n = q.length; i < n; i += 3, j += 3) { const x = q[i], y = q[i + 1], z = q[i + 2]; out[j] = a0 * x + b0 * y + c0 * z + d0; out[j + 1] = a1 * x + b1 * y + c1 * z + d1; out[j + 2] = a2 * x + b2 * y + c2 * z + d2; }
    b.moved = true;
  }
  function wipe(o) { if (o.k) { const b = batches[o.b]; b.pos.fill(0, o.at * 3, (o.at + o.s.n) * 3); b.moved = true; } for (const c of o.children) wipe(c); }
  // Works out where every joint is. Sleeping branches keep the place they had; hidden ones shrink to nothing.
  function walk(o) {
    if (!o.visible) { if (!o.gone) { o.gone = true; wipe(o); } return; }
    o.gone = false;
    if (o.sleep && o.placed) return;
    o.placed = true;
    o.updateMatrix();
    if (o.parent) o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix); else o.matrixWorld.copy(o.matrix);
    if (o.k) { if (o.fly) o.fly(o); place(o); }
    const kids = o.children;
    for (let i = 0; i < kids.length; i++) walk(kids[i]);
  }
  function flushParts() {
    for (const k in batches) { const b = batches[k]; if (b.moved) { b.geo.attributes.position.needsUpdate = true; b.moved = false; } if (b.tinted) { b.geo.attributes.color.needsUpdate = true; b.tinted = false; } }
    batches.spot.mesh.visible = spotOn > 0.02;
  }

  // ================================================================ SPEECH
  const talk = (() => {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
    const g = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
    const m = new THREE.SpriteMaterial({ map: tex, fog: false, depthWrite: false, depthTest: false }), s = new THREE.Sprite(m);
    s.visible = false; s.renderOrder = 8; group.add(s);
    let t = 0, dur = 1, on = null, up = 0;
    return {
      say(text, at, secs = 1.6, lift = 1.2) { // at: any vector that moves with the speaker
        g.clearRect(0, 0, 256, 128); g.fillStyle = '#fffdf2'; g.strokeStyle = '#3a2f55'; g.lineWidth = 6;
        g.beginPath(); g.ellipse(128, 52, 120, 46, 0, 0, TAU); g.fill(); g.stroke(); g.beginPath(); g.moveTo(104, 92); g.lineTo(120, 124); g.lineTo(142, 93); g.fill(); g.stroke();
        g.fillRect(100, 84, 46, 9); g.fillStyle = '#3a2f55'; g.textAlign = 'center'; g.textBaseline = 'middle';
        let px = 50; do g.font = `bold ${px}px sans-serif`; while (g.measureText(text).width > 200 && (px -= 3) > 12); g.fillText(text, 128, 54);
        tex.needsUpdate = true; t = 0; dur = secs; on = at; up = lift;
      },
      step(dt) {
        s.visible = !!on; if (!on) return; t += dt; if (t > dur) { on = null; s.visible = false; return; }
        const k = Math.max(pop(t / 0.35) * (1 - ss(dur - 0.2, dur, t)), 0.01), z = 0.09 * camera.position.distanceTo(on);
        s.scale.set(z * 1.5 * k, z * 0.75 * k, 1); s.position.copy(on); s.position.y += up + z * 0.3;
      },
      free() { tex.dispose(); m.dispose(); },
    };
  })();

  // ================================================================ GROUND
  const roadAt = (() => { // a squarish loop round everything, walked by distance
    const N = 200, pts = [], q = 2 / 2.8; let len = 0; const f = (a) => { const s = Math.sin(a), c = Math.cos(a); return [ROAD[0] + ROAD[2] * Math.sign(s) * Math.abs(s) ** q, ROAD[1] + ROAD[3] * Math.sign(c) * Math.abs(c) ** q]; };
    for (let i = 0; i <= N; i++) { const [x, z] = f(i / N * TAU); if (i) len += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]); pts.push([x, z, len]); }
    const at = (s, o) => { s = mod(s, len); let a = 0, b = N; while (b - a > 1) { const m = (a + b) >> 1; if (pts[m][2] > s) b = m; else a = m; } const p = pts[a], r = pts[b], k = (s - p[2]) / (r[2] - p[2]); return o.set(lerp(p[0], r[0], k), 0, lerp(p[1], r[1], k)); };
    return { len, at };
  })();
  const roadK = (x, z) => { const a = Math.abs((x - ROAD[0]) / ROAD[2]) ** 2.8 + Math.abs((z - ROAD[1]) / ROAD[3]) ** 2.8; return Math.abs(a ** (1 / 2.8) - 1) * 18; }; // rough distance from its middle
  {
    const pos = [], col = [], put = (c, ...v) => { for (const p of v) { pos.push(p[0], p[1], p[2]); col.push(c.r, c.g, c.b); } };
    const grass = C('#8fa04c'), gold = C('#b8a04e'), litter = C('#c07a38'), rock = C('#776585'), rock2 = C('#8f7a96'), path = C('#dcc392'), road = C('#c2a57c'), rut = C('#a4865f'), lawn = C('#7f9f4e');
    const top = C('#93a653');
    const tone = (x, z, steep) => {
      const h = hill(x, z), n = vnoise(x * 0.28 + 3, z * 0.28 + 9), r0 = Math.hypot(x - HX, z - HZ);
      if (h > 0.05 && r0 < R0 && steep > 0.62) return jit(vnoise(x * 0.8, z * 0.8) > 0.5 ? rock : rock2, 0.07);
      const dx = x - HX, dz = z - HZ, r = Math.hypot(dx, dz), v = mod(Math.atan2(dx, dz), TAU) / TAU, w = (R0 - r) / PITCH - v, f = w - Math.floor(w);
      if (h > 0.05 && r0 < R0 && h < TOP - 0.05 && f < 0.44) return jit(path, 0.05);
      const q = roadK(x, z);
      if (q < 1.15) return jit(q > 0.35 && q < 0.75 ? rut : road, 0.05);
      if (Math.hypot(x - FLOOR[0], z - FLOOR[1]) < 3.7 || (Math.abs(x) < 1.2 && z > 3 && z < 12)) return jit(path.clone().lerp(lawn, Math.hypot(x, z - FLOOR[1]) > 3 && Math.abs(x) > 0.8 ? 0.55 : 0.12), 0.04);
      if (h >= TOP - 0.05) return jit(n > 0.6 ? path.clone().lerp(top, 0.4) : top, 0.06);
      return jit((n > 0.62 ? gold : n < 0.32 ? lawn : grass).clone().lerp(litter, ss(0.55, 0.8, vnoise(x * 0.5 + 20, z * 0.5)) * 0.65), 0.06);
    };
    const NX = 42, NZ = 42, S = 42, at = (i, j) => { const x = (i / NX - 0.5) * S, z = (j / NZ - 0.5) * S - 5.5; return [x, heightAt(x, z), z]; };
    const tri = (a, b, c) => { const lo = Math.min(a[1], b[1], c[1]), hi = Math.max(a[1], b[1], c[1]); put(tone((a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3, (hi - lo) / (S / NX)), a, b, c); };
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
      if ((i + j) % 2) { tri(a, c, d); tri(a, d, b); } else { tri(a, c, b); tri(b, c, d); }
    }
    const R = [[19.6, -0.12], [27, -0.04], [38, 0.5], [52, 2.2], [72, 5], [100, 8], [150, 6], [300, -2]], N = 44, field = [C('#a59a4c'), C('#8c9a4c'), C('#b98a44'), C('#94864a')];
    const ring = (i, j) => { const a = (mod(j, N) + (i % 2) * 0.5) / N * TAU, [r, h] = R[i]; return [Math.cos(a) * r, i ? h + (vnoise(Math.cos(a) * 3 + i * 3, Math.sin(a) * 3) - 0.4) * h * 1.6 : h, Math.sin(a) * r - 5.5]; };
    for (let i = 0; i < R.length - 1; i++) for (let j = 0; j < N; j++) {
      const a = ring(i, j), b = ring(i, j + 1), c = ring(i + 1, j), d = ring(i + 1, j + 1), q = () => jit(field[Math.floor(vnoise(a[0] * 0.06 + 5, a[2] * 0.06) * 3.99)], 0.06);
      if (i % 2) { put(q(), a, b, d); put(q(), a, d, c); } else { put(q(), a, b, c); put(q(), b, d, c); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
    mk(g, groundMat, false, true);
  }

  // ================================================================ EVERYTHING THAT STANDS STILL
  const still = sink(), lamps = sink(), air = sink(), far = sink(), sky = sink();
  const glowPool = (x, z, r, c, k = 1, y = 0) => {
    const g = new THREE.CircleGeometry(r, 14).toNonIndexed(), n = g.attributes.position.count, col = new Float32Array(n * 3), q = C(c).multiplyScalar(k);
    for (let i = 0; i < n; i++) if (Math.hypot(g.attributes.position.getX(i), g.attributes.position.getY(i)) < 0.01) col.set([q.r, q.g, q.b], i * 3);
    g.deleteAttribute('uv'); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    air.add(g.rotateX(-Math.PI / 2).translate(x, y + 0.13, z));
  };

  // --- distant hills that curl over at the top like breaking waves
  {
    const curl = (x, z, s, yaw, c, turns = 1.15) => {
      const loops = [], n = 11; let px = 0, py = 0, a = Math.PI / 2 - 0.25;
      for (let i = 0; i <= n; i++) {
        const k = i / n, r = (1 - k) ** 1.25 * 13 + 0.12, nx = Math.sin(a), ny = -Math.cos(a);
        loops.push(Array.from({ length: 6 }, (_, j) => { const b = j / 6 * TAU, u = Math.cos(b) * r, v = Math.sin(b) * r; return [px + nx * u, py + ny * u, v]; }));
        const l = 4.6 * (1 - k * 0.62); px += Math.cos(a) * l; py += Math.sin(a) * l; a -= turns * TAU / n * k ** 1.3 * 1.55;
      }
      const base = C(c), g = loft(loops, (i, j) => jit(base.clone().lerp(C('#d6b56a'), i % 3 === 1 ? 0.28 : 0), 0.06));
      far.add(g.scale(s, s, s).rotateY(yaw).translate(x, 0, z));
    };
    curl(-74, -80, 1.15, 0, '#7f7a52'); curl(98, -84, 1.35, Math.PI, '#8a7a56', 1.25); curl(-26, -122, 1.0, Math.PI + 0.4, '#8f8458'); curl(33, -132, 0.8, 0.2, '#7f7a52'); curl(-104, -20, 1.4, 0.9, '#8a7a56'); curl(100, -8, 1.3, 2.4, '#7f7a52');
    curl(74, 74, 1.3, -2.4, '#8f8458'); curl(-60, 92, 1.4, -0.9, '#7f7a52'); curl(10, 116, 1.2, 0, '#8a7a56');
  }

  // --- trees: crooked trunks, some bare, some with the last of the leaves
  const LEAF = ['#d8762c', '#c4522c', '#e0a53a', '#b8643a', '#c98f3a'];
  function tree(s, x, z, k, leafy, seed, y = 0) {
    const near = y === 0, D = near ? 1 : 0; // plain crowns in the distance
    const r = makeRand(seed), bark = leafy ? '#6a4c44' : '#574a5c', lean = (r() - 0.5) * 1.4, f = (a, b) => (r() - 0.5) * 2 * a + b;
    s.at(x, y, z, r() * TAU, k);
    const p = [[0, -0.1, 0], [lean * 0.2, 1.1, f(0.2, 0)], [lean * -0.3, 2.2, f(0.3, 0)], [lean * 0.5, 3.3, f(0.4, 0)]];
    for (let i = 0; i < 3; i++) s.beam(bark, 0.36 - i * 0.06, p[i], p[i + 1], 0.31 - i * 0.06, near ? 5 : 4);
    for (let i = 0; i < (leafy ? 3 : 4); i++) { const a = r() * TAU, b = p[2 + (i % 2)], l = 1.1 + r() * 0.7, e = [b[0] + Math.cos(a) * l, b[1] + 0.7 + r() * 0.5, b[2] + Math.sin(a) * l]; s.beam(bark, 0.13, b, e, 0.06, 4); if (!leafy) { s.beam(bark, 0.06, e, [e[0] + f(0.5, 0.1), e[1] + 0.6, e[2] + f(0.5, 0)], 0.015, 3).beam(bark, 0.05, e, [e[0] + Math.cos(a) * 0.7, e[1] - 0.05 + r() * 0.3, e[2] + Math.sin(a) * 0.7], 0.015, 3); } else s.ball(jit(LEAF[(i + seed) % 5], 0.06), 0.95 + r() * 0.35, 0.7 + r() * 0.2, 0.95 + r() * 0.3, e[0], e[1] + 0.25, e[2], i ? 0 : D); }
    if (leafy) s.ball(jit(LEAF[seed % 5], 0.06), 1.15, 0.9, 1.1, p[3][0], p[3][1] + 0.75, p[3][2], D);
    s.m = null;
  }
  [[-21.6, 6.6, 0.95, 1], [-20.2, -15.5, 1.0, 0], [-12.5, -25.8, 1.1, 1], [-2.5, -27, 1.0, 0], [18.5, -21, 1.05, 1], [21.8, -10.5, 1.0, 1], [20.9, 9.6, 0.9, 1], [-16.4, 14.8, 0.8, 0], [16.6, 15.4, 0.8, 1],
    [-47, -34, 1.9, 1], [-39, -46, 1.7, 1], [-27, -52, 1.9, 0], [-52, -12, 2.0, 1], [38, -47, 1.9, 1], [27, -55, 1.7, 1], [49, -30, 1.9, 0], [54, -6, 2.0, 1], [-50, 22, 1.9, 1], [50, 24, 1.9, 1], [28, 50, 2.0, 1], [6, -58, 1.9, 1]].forEach(([x, z, k, l], i) => tree(still, x, z, k, l, 31 + i * 7, Math.hypot(x, z) > 30 ? 2.1 : 0));

  // --- the spider's tree (front left) and the bats' tree (right): each has one long branch
  const BRANCH_L = V(TREE_L[0] + 3.0, 5.35, TREE_L[1] - 0.2);
  still.limb('#5d4a5e', [[TREE_L[0], -0.1, TREE_L[1]], [TREE_L[0] + 0.35, 1.5, TREE_L[1]], [TREE_L[0] - 0.25, 3.0, TREE_L[1] - 0.1], [TREE_L[0] + 0.5, 4.7, TREE_L[1]], [TREE_L[0] + 1.7, 5.6, TREE_L[1] - 0.1], [BRANCH_L.x, BRANCH_L.y + 0.1, BRANCH_L.z], [BRANCH_L.x + 0.7, BRANCH_L.y + 0.5, BRANCH_L.z]], 0.62, 0.07, 6)
    .limb('#5d4a5e', [[TREE_L[0] + 0.3, 4.2, TREE_L[1]], [TREE_L[0] - 0.9, 5.4, TREE_L[1] - 0.2], [TREE_L[0] - 0.7, 6.6, TREE_L[1] - 0.6]], 0.3, 0.05).limb('#5d4a5e', [[TREE_L[0] - 0.1, 2.6, TREE_L[1]], [TREE_L[0] - 1.3, 3.5, TREE_L[1] + 0.5], [TREE_L[0] - 1.7, 4.7, TREE_L[1] + 0.4]], 0.24, 0.05);
  for (const [a, r] of [[0.4, 1.2], [2.2, 1.1], [3.9, 1.2], [5.3, 1.0]]) still.beam('#5d4a5e', 0.26, [TREE_L[0], 0.35, TREE_L[1]], [TREE_L[0] + Math.cos(a) * r, -0.1, TREE_L[1] + Math.sin(a) * r], 0.07, 4);
  still.ball('#d8762c', 0.95, 0.65, 0.9, TREE_L[0] - 0.7, 6.9, TREE_L[1] - 0.7).ball('#c4522c', 0.75, 0.5, 0.7, TREE_L[0] - 1.8, 4.9, TREE_L[1] + 0.4).ball('#e0a53a', 0.7, 0.45, 0.65, TREE_L[0] + 0.9, 6.2, TREE_L[1] - 0.3);
  // a face in the bark, fast asleep
  still.ball('#3a2c40', 0.13, 0.05, 0.06, TREE_L[0] - 0.18, 2.35, TREE_L[1] + 0.47, 0).ball('#3a2c40', 0.13, 0.05, 0.06, TREE_L[0] + 0.28, 2.35, TREE_L[1] + 0.47, 0).ball('#3a2c40', 0.1, 0.16, 0.06, TREE_L[0] + 0.12, 1.85, TREE_L[1] + 0.53, 1).beam('#6d586e', 0.11, [TREE_L[0] + 0.06, 2.25, TREE_L[1] + 0.45], [TREE_L[0] + 0.1, 2.02, TREE_L[1] + 0.66], 0.06, 4);
  const BRANCH_R = [V(TREE_R[0] - 0.8, 6.3, TREE_R[1] + 0.5), V(TREE_R[0] - 4.6, 6.75, TREE_R[1] + 1.8)];
  still.limb('#574a5c', [[TREE_R[0], -0.1, TREE_R[1]], [TREE_R[0] + 0.4, 2.1, TREE_R[1]], [TREE_R[0] - 0.2, 4.4, TREE_R[1] + 0.1], [BRANCH_R[0].x, BRANCH_R[0].y, BRANCH_R[0].z], [TREE_R[0] - 2.7, 6.45, TREE_R[1] + 1.1], [BRANCH_R[1].x, BRANCH_R[1].y, BRANCH_R[1].z], [BRANCH_R[1].x - 0.8, 7.3, BRANCH_R[1].z + 0.2]], 0.68, 0.07, 6)
    .limb('#574a5c', [[TREE_R[0] - 0.1, 4.0, TREE_R[1]], [TREE_R[0] + 1.2, 5.6, TREE_R[1] - 0.3], [TREE_R[0] + 1.0, 7.4, TREE_R[1] - 0.5]], 0.36, 0.05).limb('#574a5c', [[TREE_R[0] - 0.7, 6.1, TREE_R[1] + 0.4], [TREE_R[0] - 0.6, 7.6, TREE_R[1] + 0.2], [TREE_R[0] - 1.3, 8.6, TREE_R[1] + 0.3]], 0.26, 0.04);
  still.ball('#c98f3a', 1.1, 0.7, 1.0, TREE_R[0] + 1.0, 7.7, TREE_R[1] - 0.5).ball('#c4522c', 0.85, 0.55, 0.8, TREE_R[0] - 1.3, 8.9, TREE_R[1] + 0.3);

  // --- gate posts, low wall with railings, and the name over the gate
  const [GX, GZ] = GATE;
  for (const e of [-1, 1]) {
    still.at(GX + e * 1.75, 0, GZ, 0).box(STONE, 0.72, 0.3, 0.72, 0, 0.15, 0).box('#9c98ac', 0.56, 2.1, 0.56, 0, 1.2, 0, 0, e * 0.06, e * -0.05).box(STONE, 0.78, 0.16, 0.78, -e * -0.05, 2.32, 0);
    still.m = null;
    for (let i = 0; i < 5; i++) { // wall, a bit wavy
      const x = GX + e * (2.55 + i * 0.95), h = 0.62 + 0.07 * Math.sin(i * 2.1 + e);
      still.box(jit('#8b8799', 0.06), 0.97, h, 0.42, x, h / 2, GZ, 0, 0, 0.03 * Math.sin(i * 3)).box('#a5a1b4', 1.0, 0.1, 0.54, x, h + 0.03, GZ, 0, 0, 0.03 * Math.sin(i * 3));
    }
    still.box(STONE, 0.55, 1.05, 0.55, GX + e * 7.15, 0.5, GZ, 0, 0.1).cone('#a5a1b4', 0.45, 0.4, 4, GX + e * 7.15, 1.02, GZ);
  }
  const ARCH = []; for (let i = 0; i <= 8; i++) { const k = i / 8 * 2 - 1; ARCH.push([GX + k * 1.75, 2.45 + 1.15 * Math.sqrt(1 - k * k * 0.92), GZ]); }
  still.limb(IRON, ARCH, 0.05, 0.05, 4);

  // --- lanterns on bent poles
  const LANTERNS = [[-2.4, 4.4, 0], [2.0, 4.6, 1], [-7.4, 6.4, 1], [8.6, 3.4, 0], [-9.2, -1.8, 0], [4.4, -2.6, 1], [-3.6, -2.7, 0], [3.4, -15.6, 1]], lampSpots = [];
  LANTERNS.forEach(([x, z, w], i) => {
    const y = heightAt(x, z), e = w ? 1 : -1, top = V(x + e * 0.62, y + 2.35, z);
    still.limb(IRON, [[x, y - 0.1, z], [x + e * 0.12, y + 0.9, z], [x - e * 0.12, y + 1.9, z], [x + e * 0.1, y + 2.65, z], [x + e * 0.5, y + 2.85, z], [top.x, y + 2.6, z]], 0.075, 0.04, 5).cone(IRON, 0.26, 0.2, 5, top.x, top.y + 0.17, z).cyl(IRON, 0.16, 0.12, 0.06, 5, top.x, top.y - 0.22, z);
    lamps.cyl(['#ffc65a', '#a8ff8a', '#d79bff'][i % 3], 0.17, 0.13, 0.38, 5, top.x, top.y, z); lampSpots.push(top);
    glowPool(x + e * 0.3, z, 2.5, ['#ffb14a', '#6fe07a', '#a56bff'][i % 3], 0.34, y);
  });

  // --- pumpkins lying about, toadstools, grass, stray bones of furniture
  const free = (x, z) => heightAt(x, z) < 0.3 && roadK(x, z) > 1.6 && Math.hypot(x - FLOOR[0], z - FLOOR[1]) > 4.3 && Math.max(Math.abs(x - MAZE[0]), Math.abs(z - MAZE[1])) > 3.7 && Math.hypot(x - BAND[0], z - BAND[1]) > 3.8 && Math.abs(z - GZ) > 0.6 && Math.hypot(x - CAULD[0], z - CAULD[1]) > 2;
  for (let i = 0, n = 0; i < 400 && n < 28; i++) {
    const x = (rand() - 0.5) * 38, z = (rand() - 0.5) * 38 - 5; if (!free(x, z)) continue; n++;
    const c = rand() > 0.5 ? '#a8b058' : '#c9a850', y = heightAt(x, z) - 0.03;
    for (let j = 0; j < 3; j++) still.beam(c, 0.05, [x + j * 0.09 - 0.09, y, z + (j % 2) * 0.08], [x + (j - 1) * 0.24, y + 0.32 + rand() * 0.2, z + (rand() - 0.5) * 0.2], 0.004, 3);
  }
  // a pumpkin patch on the ledge behind the house, and one on the plateau
  for (const [k, u, r, c] of [[0.4, 0, 0.5, '#f08a24'], [0.43, 0.1, 0.36, '#ffb347'], [0.52, 0, 0.55, '#e07a28'], [0.56, -0.1, 0.4, '#f5a13a'], [1.42, 0, 0.5, '#f08a24'], [1.55, 0.05, 0.42, '#ffb347'], [1.62, 0, 0.56, '#e07a28']]) { ledge(k, tmp); const y = heightAt(tmp.x, tmp.z); still.ball(c, r, r * 0.78, r, tmp.x + u, y + r * 0.62, tmp.z, 0).cyl('#6f8a3a', 0.05, 0.07, 0.22, 5, tmp.x + u, y + r * 1.45, tmp.z); }
  const shroom = (x, z, k, c) => { const y = heightAt(x, z); still.at(x, y, z, rand() * 6, k).cyl(CREAM, 0.09, 0.13, 0.4, 6, 0, 0.18, 0).cone(c, 0.38, 0.32, 7, 0, 0.34, 0).ball('#fff6e0', 0.06, 0.04, 0.06, 0.16, 0.5, 0.12, 0).ball('#fff6e0', 0.05, 0.04, 0.05, -0.13, 0.53, 0.1, 0); still.m = null; };
  [[-11.3, 7.0, 1.2, '#a35fc4'], [-11.0, 7.5, 0.8, '#a35fc4'], [-13.9, 9.9, 1.3, '#3fa39a'], [9.7, 4.6, 1.0, '#a35fc4'], [15.6, 6.2, 1.3, '#3fa39a'], [15.1, 6.7, 0.9, '#3fa39a'], [-7.4, 4.2, 0.9, '#d8453a'], [-9.4, -3.2, 1.1, '#3fa39a'], [6.6, 3.3, 0.9, '#d8453a']].forEach((q) => shroom(...q));

  // --- graveyard fence at the back, a crooked signpost, and a bench
  still.at(8.4, heightAt(9, 4) - 0.1, 4.0);
  for (let i = 0; i < 9; i++) still.box(IRON, 0.07, 1.0 + 0.12 * Math.sin(i * 1.9), 0.07, -2.6 + i * 0.62, 0.5, 0, 0, 0, 0.05 * Math.sin(i * 2.7)).cone(IRON, 0.08, 0.2, 4, -2.6 + i * 0.62, 1.0 + 0.12 * Math.sin(i * 1.9), 0);
  still.box(IRON, 5.2, 0.06, 0.05, -0.1, 0.3, 0).box(IRON, 5.2, 0.06, 0.05, -0.1, 0.82, 0, 0, 0, 0.02).m = null;

  // --- washing line with bloomers, socks and a sheet that is really somebody
  for (const e of [-1, 1]) still.beam(WOOD, 0.07, [LINE[0] + e * 1.75, -0.1, LINE[1]], [LINE[0] + e * 1.95, 2.3, LINE[1]], 0.05, 5).beam(WOOD, 0.045, [LINE[0] + e * 1.93 - 0.3, 2.1, LINE[1]], [LINE[0] + e * 1.93 + 0.3, 2.15, LINE[1]], 0.045, 4);
  const linePts = []; for (let i = 0; i <= 8; i++) { const k = i / 4 - 1; linePts.push([LINE[0] + k * 1.93, 2.0 + 0.18 * k * k, LINE[1]]); }
  still.limb('#f6eedd', linePts, 0.018, 0.018, 3);

  // --- cauldron on its fire, a crate of odd ingredients, a ladle
  const POT = V(CAULD[0], 0.42, CAULD[1]), SOUP = 1.32;
  still.loft([[0.5, 0.36], [1.02, 0.62], [1.2, 1.0], [1.1, 1.36], [1.0, 1.5], [1.16, 1.62], [1.05, 1.66], [0.96, 1.5], [0.98, 1.2]].map(([r, y]) => ringLoop(12, r, y, POT.x, POT.z)), () => jit('#4a4860', 0.07));
  for (let i = 0; i < 3; i++) { const a = i / 3 * TAU + 0.5; still.beam('#4a4860', 0.12, [POT.x + Math.cos(a) * 0.85, 0.7, POT.z + Math.sin(a) * 0.85], [POT.x + Math.cos(a) * 1.15, -0.05, POT.z + Math.sin(a) * 1.15], 0.09, 5); }
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; still.beam('#6a4636', 0.1, [POT.x + Math.cos(a) * 0.15, 0.32, POT.z + Math.sin(a) * 0.15], [POT.x + Math.cos(a) * 0.95, 0.06, POT.z + Math.sin(a) * 0.95], 0.1, 5); }
  still.at(POT.x - 1.9, 0, POT.z - 0.5, 0.4).box(WOOD, 0.9, 0.5, 0.7, 0, 0.26, 0).box('#6a4636', 0.94, 0.08, 0.74, 0, 0.5, 0).cyl('#6fc3a0', 0.13, 0.16, 0.36, 6, -0.22, 0.72, 0).cyl('#d99bff', 0.1, 0.13, 0.28, 6, 0.12, 0.68, 0.12).ball(CREAM, 0.12, 0.12, 0.12, 0.28, 0.66, -0.14).m = null;
  glowPool(POT.x, POT.z, 3.4, '#5fe07a', 0.42);

  // --- the band's stage: round boards, a patched backdrop like an open fan
  const BYAW = Math.atan2(-BAND[0] * 0.75, 28 - BAND[1]);
  still.at(BAND[0], 0, BAND[1], BYAW).cyl('#6a4636', 3.1, 3.25, 0.4, 14, 0, 0.2, 0).cyl('#b98a5c', 3.0, 3.0, 0.08, 14, 0, 0.43, 0);
  for (let i = 0; i < 9; i++) { const a = (i - 4) * 0.27, x = Math.sin(a) * 2.75, z = -Math.cos(a) * 2.75, h = 2.5 + 1.0 * Math.cos(a * 1.5) + (i % 2) * 0.14; still.box([PLUM, TEAL, GOLD][i % 3], 0.8, h, 0.1, x, h / 2 + 0.35, z, 0, -a).cone([PLUM, TEAL, GOLD][i % 3], 0.4, 0.4, 4, x, h + 0.33, z); lamps.m = still.m; lamps.ball(['#ff9a5a', '#a8ff8a', '#d79bff'][i % 3], 0.11, 0.11, 0.11, x * 0.97, h + 0.72, z * 0.97, 0); }
  still.m = lamps.m = null;
  glowPool(BAND[0], BAND[1], 4.6, '#ffa04a', 0.4, 0.36);

  // --- the maze: walls are shapes that can hop, so only the corner topiary and the lying signpost are here
  still.box(WOOD, 0.1, 1.9, 0.1, MAZE[0] + 3.7, 0.95, MAZE[1] + 3.5, 0, 0, 0.06);

  // ================================================================ THE HOUSE
  // Built square, then bent: everything goes through warp(), so walls, windows and porch lean together.
  const house = new THREE.Group(); house.position.set(...HOUSE); group.add(house);
  const rig = node(stage, ...HOUSE); // the same place, for the parts that belong to the house
  const warp = (p) => { const y = p.y, x = p.x; p.x = x * (1 + 0.012 * y) + 0.5 * Math.sin(y * 0.46) - 0.02 * y; p.z += 0.12 * Math.sin(y * 0.7 + x * 0.3); p.y = y + 0.13 * Math.sin(x * 0.85 + 0.6) * Math.min(y, 4) / 4; return p; };
  const walls = sink(), glass = sink(); walls.warp = glass.warp = warp;
  const FRONT = 2.4, winAt = [];
  const siding = (c, c2) => (i) => jit(i % 2 ? c : c2, 0.035);
  const levels = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));
  // a pointed window: pane, frame, bars and sill, on a wall that faces yaw
  function pane(x, y, z, w, h, yaw = 0, act = false, tintC = '#ffffff') {
    const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z), hw = w / 2, sh = h * 0.62;
    glass.m = walls.m = m;
    glass.add(flat([[-hw, 0], [hw, 0], [hw, sh], [0, h], [-hw, sh]], C(tintC)).translate(0, 0, 0.03));
    const f = 0.085, F = 0.1, at = (a, b) => walls.beam(CREAM, f, [a[0], a[1], F], [b[0], b[1], F], f, 3);
    at([-hw, 0], [-hw, sh]); at([hw, 0], [hw, sh]); at([-hw, sh], [0, h]); at([hw, sh], [0, h]);
    walls.box(CREAM, w + 0.34, 0.13, 0.26, 0, -0.04, 0.12);
    if (!act) walls.beam(CREAM, 0.035, [0, 0, 0.07], [0, h, 0.07], 0.035, 4).beam(CREAM, 0.035, [-hw, sh * 0.62, 0.07], [hw, sh * 0.62, 0.07], 0.035, 4);
    glass.m = walls.m = null;
    if (act) { const a = warp(V(x, y, z + 0.05)), b = warp(V(x, y + 1, z + 0.05)); const n = node(rig, a.x, a.y, a.z + 0.02); n.rotation.z = -Math.atan2(b.x - a.x, b.y - a.y); winAt.push({ n, w, h, i: glass.list.length - 1 }); }
  }
  const shutter = (x, y, z, h, e, tilt = 0) => walls.box(TEAL, 0.36, h, 0.07, x, y + h / 2, z, 0, 0, tilt).box('#3f959b', 0.26, h * 0.36, 0.09, x, y + h * 0.27, z, 0, 0, tilt).box('#3f959b', 0.26, h * 0.36, 0.09, x, y + h * 0.72, z, 0, 0, tilt);
  // main block and mansard roof
  walls.loft(levels(0, 5.6, 8).map((y) => rectLoop(3.9, FRONT, y)), siding('#8468a4', '#7a5e9a'));
  walls.box('#5d5872', 8.1, 0.5, 5.1, 0, 0.2, 0).box(CREAM, 8.2, 0.16, 5.2, 0, 2.85, 0);
  walls.loft([[4.35, 2.85, 5.5], [4.4, 2.9, 5.72], [3.55, 2.1, 6.3], [2.95, 1.55, 7.2], [2.75, 1.35, 8.1], [2.9, 1.5, 8.2], [2.9, 1.5, 8.34], [0.05, 0.05, 8.36]].map(([a, b, y]) => rectLoop(a, b, y)), (i, j) => jit(i === 0 || i === 5 ? CREAM : (i + j) % 2 ? '#35506a' : '#2f4660', 0.07));
  for (let i = 0; i < 9; i++) walls.box(IRON, 0.05, 0.4, 0.05, -2.6 + i * 0.65, 8.5, 1.35).box(IRON, 0.05, 0.4, 0.05, -2.6 + i * 0.65, 8.5, -1.35);
  walls.box(IRON, 5.4, 0.05, 0.05, 0, 8.55, 1.35).box(IRON, 5.4, 0.05, 0.05, 0, 8.55, -1.35);
  // attic gable
  walls.loft([[1.25, 1.0, 5.5], [1.25, 1.0, 7.35]].map(([a, b, y]) => rectLoop(a, b, y, 1, 0, 1.75)), siding('#8468a4', '#8f73ae'));
  walls.loft([[1.62, 1.3, 7.25], [1.62, 1.3, 7.36], [0.95, 1.2, 8.0], [0.4, 1.15, 8.9], [0.02, 1.1, 9.7]].map(([a, b, y]) => rectLoop(a, b, y, 1, 0.02 * y, 1.75)), (i) => jit(i ? '#35506a' : CREAM, 0.07));
  // left tower: round, with a hat that flops over
  walls.at(-4.35, 0, 1.3).loft(levels(0, 7.8, 9).map((y) => ringLoop(8, 1.5 + 0.12 * Math.sin(y), y)), siding('#5f8f94', '#578489')); walls.m = null;
  walls.loft([[2.0, 7.7, 0], [2.02, 7.86, 0], [1.4, 8.5, 0], [1.0, 9.4, -0.05], [0.72, 10.4, -0.22], [0.48, 11.4, -0.6], [0.28, 12.2, -1.15], [0.14, 12.6, -1.75], [0.02, 12.55, -2.2]].map(([r, y, d]) => ringLoop(8, r, y, -4.35 + d, 1.3)), (i, j) => jit(!i ? CREAM : (i + j) % 2 ? '#6a4a8a' : '#5d4080', 0.06));
  walls.ball(GOLD, 0.16, 0.16, 0.16, -4.35 - 2.3, 12.5, 1.3);
  walls.at(-4.35, 0, 1.3).cyl(CREAM, 1.72, 1.72, 0.14, 8, 0, 2.9, 0).cyl(CREAM, 1.72, 1.72, 0.14, 8, 0, 5.6, 0).m = null;
  // right tower: square, with the clock
  const TX = 4.3, TZ = 0.9, CY = 8.15;
  walls.loft(levels(0, 9.6, 9).map((y) => rectLoop(1.35 + 0.03 * y, 1.35 + 0.03 * y, y, 1, TX, TZ)), siding('#b07a5c', '#a57052'));
  walls.loft([[2.05, 9.5], [2.08, 9.68], [1.35, 10.4], [0.8, 11.5], [0.45, 12.8], [0.03, 14.2]].map(([a, y]) => rectLoop(a, a, y, 1, TX + 0.03 * (y - 9.5) ** 2, TZ)), (i, j) => jit(!i ? CREAM : (i + j) % 2 ? '#35506a' : '#2f4660', 0.07));
  walls.cyl(IRON, 1.24, 1.24, 0.16, 14, TX, CY, TZ + 1.66, 'z').cyl('#fff3d0', 1.08, 1.08, 0.2, 14, TX, CY, TZ + 1.67, 'z');
  for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; walls.box(i % 3 ? '#8a6a5a' : BLACK, i % 3 ? 0.07 : 0.11, i % 3 ? 0.14 : 0.22, 0.04, TX + Math.sin(a) * 0.86, CY + Math.cos(a) * 0.86, TZ + 1.79, 0, 0, -a); }
  walls.box(CREAM, 3.3, 0.14, 3.3, TX, 2.9, TZ).box(CREAM, 3.4, 0.14, 3.4, TX, 6.4, TZ);
  // chimneys
  const CHIM = [V(-1.9, 9.9, -1.0), V(1.9, 9.5, -1.1)];
  CHIM.forEach((c, i) => { walls.box('#a5604c', 0.62, 2.6, 0.62, c.x, c.y - 1.4, c.z, 0, 0, i ? -0.1 : 0.12).box('#8a4c3c', 0.82, 0.2, 0.82, c.x - (i ? -0.14 : 0.16), c.y - 0.1, c.z).cyl('#c98a5c', 0.14, 0.18, 0.36, 6, c.x - (i ? -0.14 : 0.16), c.y + 0.15, c.z); });
  // porch: deck, steps, wonky posts and a little roof
  walls.box('#8a6a5a', 4.6, 0.28, 1.9, 0, 0.14, FRONT + 0.9).box('#9a7a68', 2.2, 0.16, 0.5, 0, 0.08, FRONT + 2.05);
  for (const [x, l] of [[-2.05, 0.1], [-0.98, -0.08], [0.98, 0.08], [2.05, -0.1]]) walls.beam(CREAM, 0.1, [x, 0.2, FRONT + 1.65], [x + l, 2.6, FRONT + 1.6], 0.08, 6);
  walls.loft([[2.55, 1.05, 2.55], [2.6, 1.1, 2.7], [2.2, 0.75, 3.1], [1.9, 0.5, 3.25], [0.05, 0.05, 3.3]].map(([a, b, y]) => rectLoop(a, b, y, 2, 0, FRONT + 0.85)), (i, j) => jit(!i ? CREAM : (i + j) % 2 ? '#6a4a8a' : '#5d4080', 0.06));
  // doorway: a dark hall behind, frame round it
  walls.box('#2a1f3a', 1.5, 2.2, 0.06, 0, 1.38, FRONT + 0.03).box(CREAM, 0.14, 2.3, 0.18, -0.82, 1.4, FRONT + 0.08).box(CREAM, 0.14, 2.3, 0.18, 0.82, 1.4, FRONT + 0.08).box(CREAM, 1.8, 0.16, 0.2, 0, 2.5, FRONT + 0.08);
  // windows. Those marked true have somebody in them
  pane(-2.55, 3.35, FRONT, 1.25, 1.75, 0, true); shutter(-3.38, 3.35, FRONT + 0.1, 1.2, -1, 0.07); shutter(-1.74, 3.35, FRONT + 0.1, 1.2, 1, 0);
  pane(0, 3.55, FRONT, 1.25, 1.6, 0, true, '#d9ffb8'); pane(2.05, 3.35, FRONT, 1.25, 1.75, 0, true); shutter(1.24, 3.35, FRONT + 0.1, 1.2, -1, -0.1);
  pane(0, 5.95, 2.75, 1.25, 1.35, 0, true, '#e6b8ff'); pane(-4.35, 6.0, 2.82, 1.0, 1.35, 0, true); pane(TX, 4.2, TZ + 1.5, 1.15, 1.6, 0, true, '#d9ffb8');
  pane(-2.7, 0.75, FRONT, 0.9, 1.4); pane(-4.35, 3.4, 2.78, 0.85, 1.4); pane(-4.35, 0.8, 2.78, 0.8, 1.35); pane(TX, 1.0, TZ + 1.42, 1.0, 1.45);
  for (const [x, y] of [[-2.4, 0.9], [0, 0.9], [2.4, 0.9], [-2.4, 3.4], [0, 3.4], [2.4, 3.4]]) pane(x, y, -FRONT, 0.95, 1.5, Math.PI, false, y > 2 && !x ? '#e6b8ff' : '#ffffff');
  pane(TX + 1.5, 1.2, TZ, 0.95, 1.5, Math.PI / 2); pane(TX + 1.55, 4.3, TZ, 0.95, 1.5, Math.PI / 2, false, '#d9ffb8'); pane(-3.9, 3.4, -1.2, 0.95, 1.5, -Math.PI / 2); pane(-3.9, 0.9, -1.2, 0.95, 1.5, -Math.PI / 2);
  // round the back: a kitchen door, a barrel, creeper up the wall, and firewood
  walls.box('#c4573f', 1.0, 1.9, 0.1, -1.2, 1.2, -FRONT - 0.05).box(CREAM, 1.24, 0.12, 0.16, -1.2, 2.2, -FRONT - 0.08).ball(GOLD, 0.07, 0.07, 0.07, -0.85, 1.2, -FRONT - 0.13, 0).box('#8a6a5a', 1.5, 0.2, 0.8, -1.2, 0.1, -FRONT - 0.5);
  walls.cyl('#9a6a48', 0.42, 0.36, 0.95, 8, 1.2, 0.5, -FRONT - 0.65).cyl(IRON, 0.43, 0.43, 0.08, 8, 1.2, 0.72, -FRONT - 0.65);
  for (let i = 0; i < 11; i++) { const u = rand(), y = 0.3 + i * 0.5; walls.ball(jit(['#6f9a48', '#8aa84a', '#c4622c'][i % 3], 0.08), 0.42 - i * 0.012, 0.36, 0.14, 3.1 + Math.sin(i * 0.9) * 0.45 - u * 0.4, y, -FRONT - 0.06, 0); }
  for (let i = 0; i < 9; i++) walls.cyl(i % 2 ? '#8a5f45' : '#a5795a', 0.16, 0.16, 0.9, 6, -3.2 + (i % 4) * 0.33 + (i > 3 ? 0.16 : 0) + (i > 7 ? 0.3 : 0), 0.18 + (i > 3 ? 0.28 : 0) + (i > 7 ? 0.28 : 0), -FRONT - 0.65, 'z');
  const paneStart = []; { let n = 0; for (const g of glass.list) { paneStart.push(n); n += g.attributes.position.count; } }
  mk(walls.done(), mat, true, true, house);
  const glassMesh = mk(glass.done(), glassMat, false, false, house);
  // clock hands and door, as parts
  const clockAt = warp(V(TX, CY, TZ + 1.84)), face = node(rig, clockAt.x, clockAt.y, clockAt.z + 0.06);
  const hourHand = node(face), minHand = node(face); P('box', '#2a2634', hourHand, 0, 0.26, 0, 0.13, 0.56, 0.05); P('box', '#2a2634', minHand, 0, 0.38, 0.03, 0.09, 0.84, 0.05); P('dot', GOLD, face, 0, 0, 0.05, 0.12);
  const doorL = node(rig, -0.73 + 0.06, 0.3, FRONT + 0.12), doorR = node(rig, 0.73 + 0.06, 0.3, FRONT + 0.12);
  for (const [d, e] of [[doorL, 1], [doorR, -1]]) { P('box', '#c4573f', d, e * 0.36, 1.05, 0, 0.72, 2.1, 0.09); P('box', '#a8452f', d, e * 0.36, 1.55, 0.03, 0.46, 0.7, 0.07); P('box', '#a8452f', d, e * 0.36, 0.6, 0.03, 0.46, 0.7, 0.07); P('dot', GOLD, d, e * 0.62, 1.08, 0.09, 0.07); }

  // --- who is behind the door: a very large, very shy fluffy thing with a plate of biscuits
  const mumble = node(rig, 0.06, 0.3, FRONT - 0.9), mum = {};
  mumble.visible = false;
  { const b = mum.body = node(mumble); P('ball', '#5fb8c4', b, 0, 0.85, 0, 0.66, 0.85, 0.6); for (let i = 0; i < 9; i++) { const a = i / 9 * TAU; P('dot', i % 2 ? '#7fd0d8' : '#52a6b4', b, Math.sin(a) * 0.52, 0.4 + (i % 3) * 0.38, Math.cos(a) * 0.46, 0.26); } P('cone', CREAM, b, -0.3, 1.55, 0, 0.1, 0.32, 0.1, 0, 0, 0.35); P('cone', CREAM, b, 0.3, 1.55, 0, 0.1, 0.32, 0.1, 0, 0, -0.35); mum.eyes = [P('eyeW', '#ffffff', b, -0.21, 1.22, 0.5, 0.17), P('eyeW', '#ffffff', b, 0.21, 1.22, 0.5, 0.17)]; mum.mouth = P('mouth', '#ffffff', b, 0, 0.86, 0.64, 0.16, 0.08, 1); mum.arms = [node(b, -0.52, 0.8, 0.25), node(b, 0.52, 0.8, 0.25)]; mum.arms.forEach((a) => { P('rod', '#5fb8c4', a, 0, 0, 0, 0.13, 0.5, 0.13); P('dot', '#7fd0d8', a, 0, -0.55, 0, 0.18); }); const pl = node(mum.arms[1], 0, -0.62, 0.16); P('cyl', '#ffffff', pl, 0, 0, 0, 0.32, 0.05, 0.32); for (let i = 0; i < 4; i++) P('cyl', '#d99a55', pl, Math.cos(i * 1.6) * 0.15, 0.06, Math.sin(i * 1.6) * 0.15, 0.11, 0.06, 0.11); mum.plate = pl; }

  // --- silhouettes: little flat figures, each with something silly to do
  const actors = winAt.map((w, i) => {
    const n = w.n, S = (x, y, sx, sy, par = n) => P('sdisc', '#ffffff', par, x, y, 0, sx, sy, 1), B = (par, x, y, wd, len, rz = 0) => P('sbar', '#ffffff', par, x, y, 0, wd, len, 1, 0, 0, rz);
    const a = { w, mad: 0, n, fig: node(n, 0, 0.06, 0) }, f = a.fig;
    if (i !== 3 && i !== 5) { S(0, 0.48, 0.13, 0.2, f); a.head = S(0, 0.82, 0.13, 0.14, f); a.arms = [B(f, -0.1, 0.62, 0.06, 0.3), B(f, 0.1, 0.62, 0.06, 0.3)]; a.legs = [B(f, -0.06, 0.34, 0.07, 0.34), B(f, 0.06, 0.34, 0.07, 0.34)]; }
    if (i === 0) a.toys = [0, 1, 2].map(() => S(0, 1, 0.06, 0.06)); // juggler
    if (i === 1) { a.toys = [B(f, 0, 1.0, 1, 0.05)]; a.toys[0].scale.set(0.95, 0.045, 1); a.ends = [S(-0.44, 1, 0.12, 0.2, f), S(0.44, 1, 0.12, 0.2, f)]; } // weightlifter
    if (i === 2) { S(0, 0.95, 0.24, 0.05, f); S(0, 1.03, 0.12, 0.12, f); } // dancer in a big hat
    if (i === 3) { S(0, 0.05, 0.5, 0.26); a.tub = S(0, 0.2, 0.56, 0.05); a.head = S(-0.2, 0.5, 0.14, 0.16, f); S(-0.2, 0.62, 0.17, 0.09, f); a.arms = [B(f, 0.0, 0.4, 0.05, 0.42)]; a.duck = node(n, 0.3, 0.3, 0); S(0, 0, 0.12, 0.07, a.duck); S(0.07, 0.1, 0.06, 0.06, a.duck); S(0.14, 0.09, 0.05, 0.02, a.duck); } // bath, with duck
    if (i === 4) { a.toys = [S(0.3, 0.3, 0.1, 0.1)]; } // bouncing ball on the head
    if (i === 5) { S(0, 0.52, 0.26, 0.2, f); a.head = node(f, 0.2, 0.62, 0); B(a.head, 0, 0.28, 0.08, 0.32); S(0, 0.32, 0.1, 0.1, a.head); S(0.12, 0.3, 0.08, 0.03, a.head); S(-0.02, 0.43, 0.05, 0.05, a.head); a.legs = [B(f, -0.05, 0.38, 0.04, 0.36), B(f, 0.08, 0.38, 0.04, 0.36)]; S(-0.27, 0.62, 0.12, 0.07, f); } // an enormous chicken
    return a;
  });
  function stepWindows(dt, t) {
    const T = ball.on ? 2.1 : 1;
    actors.forEach((a, i) => {
      a.mad = Math.max(a.mad - dt, 0); a.p = (a.p || i) + dt * T * (a.mad > 0 ? 2.6 : 1); const q = a.p, m = Math.min(a.mad, 1), f = a.fig;
      if (i === 0) { a.toys.forEach((b, j) => { const k = mod(q * 0.75 + j / 3, 1); b.position.set(lerp(-0.26, 0.26, mod(Math.floor(q * 0.75 + j / 3) + j, 2) ? k : 1 - k), 0.72 + Math.sin(k * Math.PI) * 0.62, 0); }); a.arms[0].rotation.z = -1.5 - 0.5 * Math.sin(q * 9); a.arms[1].rotation.z = 1.5 + 0.5 * Math.sin(q * 9 + 2); f.rotation.z = Math.sin(q * 2) * 0.05; } else if (i === 1) {
        const u = ss(0, 0.4, mod(q * 0.28, 1)) * ss(1, 0.75, mod(q * 0.28, 1)), y = lerp(0.42, 1.08, u) + 0.012 * Math.sin(q * 30) * u; a.toys[0].position.y = y + 0.02; a.ends.forEach((e) => { e.position.y = y; }); for (const e of [0, 1]) a.arms[e].rotation.z = (e ? 1 : -1) * lerp(0.5, 2.75, u); f.rotation.z = m * Math.sin(q * 3) * 0.4; f.position.y = 0.06 - 0.05 * (1 - u); } else if (i === 2) {
        const s = Math.sin(q * 5); f.position.set(s * 0.1, 0.06 + Math.abs(s) * 0.05, 0); f.rotation.z = -s * 0.2; a.arms[0].rotation.z = -2.2 + s * 0.7; a.arms[1].rotation.z = 2.2 + s * 0.7; a.legs[0].rotation.z = s * 0.35; a.legs[1].rotation.z = s * 0.35; } else if (i === 3) {
        f.position.y = 0.06 + 0.04 * Math.sin(q * 2.2); a.arms[0].rotation.z = 2.4 + 0.45 * Math.sin(q * 7); const k = mod(q * 0.6, 1); a.duck.position.set(0.28, 0.29 + (k < 0.35 ? Math.sin(k / 0.35 * Math.PI) * (0.3 + 0.35 * m) : 0.012 * Math.sin(q * 5)), 0); a.duck.rotation.z = k < 0.35 ? k / 0.35 * TAU * (m > 0 ? 1 : 0) : 0; } else if (i === 4) {
        const k = mod(q * 1.3, 1); a.toys[0].position.set(0.02 * Math.sin(q * 3), 1.03 + 0.28 * 4 * k * (1 - k), 0); a.head.position.y = 0.82 - 0.05 * Math.exp(-k * 8); a.arms[0].rotation.z = -1.2 + 0.3 * Math.sin(q * 4); a.arms[1].rotation.z = 1.2 + 0.3 * Math.sin(q * 4 + 1); f.rotation.z = 0.06 * Math.sin(q * 1.7); } else {
        const x = Math.sin(q * 0.9) * 0.22, d = Math.cos(q * 0.9); f.position.set(x, 0.06 + 0.03 * Math.abs(Math.sin(q * 5)) + m * 0.2 * Math.abs(Math.sin(q * 4)), 0); f.rotation.y = d > 0 ? 0 : Math.PI; a.legs[0].rotation.z = 0.5 * Math.sin(q * 5); a.legs[1].rotation.z = -0.5 * Math.sin(q * 5); a.head.rotation.z = -0.25 + 0.35 * Math.sin(q * 5); }
      if (a.mad > 0 || a.lit) { // the light in the room goes disco
        const on = a.mad > 0, p = glassMesh.geometry.attributes.color, s = paneStart[a.w.i], g = glassMesh.geometry.attributes.position.count, n = (paneStart[a.w.i + 1] || g) - s;
        if (!a.keep) a.keep = C('#ffffff').setRGB(p.getX(s), p.getY(s), p.getZ(s));
        if (on) pCol.set(PARTY[(Math.floor(t * 5) + i) % 6]); else pCol.copy(a.keep);
        for (let j = 0; j < n; j++) p.setXYZ(s + j, pCol.r, pCol.g, pCol.b); p.needsUpdate = true; a.lit = on;
      }
    });
  }
  // ================================================================ THE CAST
  // --- limbs that bend in the middle: hip and knee, shoulder and elbow
  const limb2 = (parent, x, y, z, k, c, r, a, b, end) => { const u = node(parent, x, y, z); P(k, c, u, 0, 0, 0, r, a, r); const l = node(u, 0, -a, 0); P(k, c, l, 0, 0, 0, r * 0.92, b, r * 0.92); end(l, -b); return { u, l }; };
  const squat = (legs, hip, y, d, len) => { const a = Math.acos(clamp01(1 - d / len)); hip.position.y = y - d; for (const l of legs) { l.u.rotation.x = -a; l.l.rotation.x = 2 * a; } };

  // --- ghosts
  function ghost(c, k, x, y, z) {
    const root = node(stage, x, y, z), body = node(root); root.scale.setScalar(k);
    P('ghost', c, body);
    const arms = [-1, 1].map((e) => { const a = node(body, e * 0.4, 0.78, 0.1); P('paw', c, a, 0, -0.13, 0.05, 0.11, 0.2, 0.12); return a; });
    const eyes = [-1, 1].map((e) => P('eye', '#ffffff', body, e * 0.145, 1.0, 0.345, 0.092)), mouth = P('mouth', '#ffffff', body, 0, 0.79, 0.41, 0.06, 0.05, 1, -0.06);
    for (const e of [-1, 1]) P('dot', PINK, body, e * 0.25, 0.87, 0.31, 0.06, 0.035, 0.03, 0, e * 0.6);
    return { root, body, arms, eyes, mouth, k, goal: V(x, y, z), yaw: 0, to: 0, ph: rand() * 9, blink: 2 + rand() * 4, rate: 1.6, open: 1, say: 0.05, vx: 0, vz: 0, big: 1 };
  }
  const HEAD = 1.25;
  // Flora keeps the whole hill dusted
  const flora = ghost('#ffe3f0', 1.42, 8, 0.4, 7);
  { const b = flora.body; P('ball', RED, b, 0, 1.13, -0.05, 0.36, 0.27, 0.36); P('cone', RED, b, 0, 1.15, -0.32, 0.12, 0.32, 0.08, -2.3); for (const [x, y] of [[-0.17, 1.3], [0.14, 1.33], [0, 1.2]]) P('dot', '#ffffff', b, x, y, y > 1.25 ? 0.16 : 0.3, 0.04); P('box', '#ffffff', b, 0, 0.42, 0.44, 0.46, 0.5, 0.04, -0.12); P('box', RED, b, 0, 0.66, 0.42, 0.5, 0.06, 0.05); const d = flora.dust = node(flora.arms[1], 0, -0.3, 0.1); d.rotation.x = 1.1; P('rod', WOOD, d, 0, 0.12, 0, 0.03, 0.42, 0.03); for (const [x, y, z] of [[0, 0.34, 0], [0.1, 0.24, 0.05], [-0.1, 0.24, 0], [0, 0.24, -0.09]]) P('dot', GOLD, d, x, y, z, 0.14); }
  // Pip is very small and wants to be very scary
  const pip = ghost('#d8f4ff', 1.05, LINE[0], 0.7, LINE[1]);
  { const b = pip.body; P('cyl', TEAL, b, 0, 1.27, 0, 0.27, 0.12, 0.27); P('ball', GOLD, b, 0, 1.31, 0, 0.24, 0.14, 0.24); pip.fan = node(b, 0, 1.52, 0); P('box', RED, pip.fan, 0, 0, 0, 0.5, 0.03, 0.1); P('dot', RED, b, 0, 1.48, 0, 0.05); pip.pegs = [P('box', WOOD, b, -0.3, 1.34, 0, 0.07, 0.24, 0.07), P('box', WOOD, b, 0.3, 1.34, 0, 0.07, 0.24, 0.07)]; }
  // Gramps has been asleep since the house was built
  const chair = node(stage, CHAIR[0], TOP, CHAIR[1]), rock = node(chair, 0, 0, 0), gramps = ghost('#e6e0ff', 1.5, 0, 0, 0);
  { rock.add(gramps.root); gramps.root.position.set(0, 0.62, 0.05); const b = gramps.body; P('cone', '#4f7fc4', b, 0, 1.12, -0.02, 0.37, 0.42, 0.37, 0, 0, 0); P('cone', '#4f7fc4', b, 0.05, 1.42, -0.02, 0.16, 0.5, 0.16, 0, 0, -1.9); P('dot', '#ffffff', b, 0.5, 1.26, -0.02, 0.1); P('cyl', '#ffffff', b, 0, 1.14, -0.02, 0.38, 0.09, 0.38); for (const e of [-1, 1]) P('cone', '#cfc8dc', b, e * 0.02, 0.86, 0.43, 0.075, 0.3, 0.06, 0, 0, e * -1.85); P('ball', '#f3b7c8', b, 0, 0.92, 0.42, 0.07, 0.06, 0.06); P('box', '#c4573f', b, 0, 0.36, 0.28, 0.98, 0.5, 0.5, -0.12); P('box', GOLD, b, 0, 0.36, 0.3, 1.0, 0.1, 0.5, -0.12); gramps.open = 0; }
  { const w = '#9a6a48'; P('box', w, rock, 0, 0.62, 0, 1.5, 0.1, 1.2); P('box', w, rock, 0, 1.35, -0.62, 1.5, 1.6, 0.1, -0.16); for (const e of [-1, 1]) { P('box', '#7a5238', rock, e * 0.72, 0.09, 0, 0.1, 0.1, 1.9); P('box', '#7a5238', rock, e * 0.72, 0.18, 0.98, 0.1, 0.1, 0.34, -0.5); P('box', '#7a5238', rock, e * 0.72, 0.18, -0.98, 0.1, 0.1, 0.34, 0.5); P('rod', w, rock, e * 0.72, 1.1, 0.5, 0.05, 1.0, 0.05); P('box', w, rock, e * 0.72, 1.12, 0, 0.14, 0.07, 1.2); } }
  const zeds = [0, 1, 2].map(() => { const n = node(stage), z = node(n); P('box', '#ffffff', z, 0, 0.2, 0, 0.42, 0.1, 0.06); P('box', '#ffffff', z, 0, 0, 0, 0.5, 0.1, 0.06, 0, 0, 0.72); P('box', '#ffffff', z, 0, -0.2, 0, 0.42, 0.1, 0.06); return n; });
  // Shady is certain nobody can see a ghost under a lampshade
  const shady = ghost('#fff0c8', 1.4, LAMPY[0], TOP, LAMPY[1]);
  { const s = shady.shade = node(shady.body, 0, 0.84, 0); shady.lampC = P('cone', '#e8a04c', s, 0, 0, 0, 0.62, 0.86, 0.62); P('cyl', '#b8683c', s, 0, 0.02, 0, 0.63, 0.06, 0.63); for (let i = 0; i < 7; i++) { const a = i / 7 * TAU; P('dot', GOLD, s, Math.sin(a) * 0.6, -0.05, Math.cos(a) * 0.6, 0.06); } P('dot', '#b8683c', s, 0, 0.86, 0, 0.08); shady.bulb = P('glow', '#fff0a8', shady.body, 0, 0.98, 0, TINY); }
  // the Maestro, behind the organ
  const maestro = ghost('#d9e6ff', 1.4, ORGAN[0], TOP + 0.35, ORGAN[1] - 0.95);
  { const b = maestro.body; for (const [x, y, z, r] of [[-0.36, 1.1, 0, 0.19], [0.36, 1.1, 0, 0.19], [-0.27, 1.27, -0.08, 0.17], [0.27, 1.27, -0.08, 0.17], [0, 1.27, -0.24, 0.2], [-0.42, 0.93, -0.05, 0.13], [0.42, 0.93, -0.05, 0.13]]) P('dot', '#ffffff', b, x, y, z, r); for (const e of [-1, 1]) P('cone', BLACK, b, 0, 0.62, 0.46, 0.09, 0.2, 0.05, 0, 0, e * 1.57); P('box', '#3a3560', b, 0, 0.3, -0.36, 0.7, 0.6, 0.1, 0.32); }
  // Lostwick has been two minutes from the middle of the maze for years
  const lost = ghost('#dcffd8', 1.35, MAZE[0], 0.3, MAZE[1] + 2.1);
  { const b = lost.body; P('cyl', '#b9925c', b, 0, 1.17, 0, 0.52, 0.05, 0.52); P('ball', '#c9a46a', b, 0, 1.21, 0, 0.33, 0.24, 0.33); P('box', '#8a5f45', b, 0, 0.62, -0.42, 0.5, 0.55, 0.26); lost.map = node(b, 0, 0.55, 0.62); P('box', '#fff3d0', lost.map, -0.17, 0, 0, 0.34, 0.42, 0.02, 0, 0.25); P('box', '#f3e2b4', lost.map, 0.17, 0, 0, 0.34, 0.42, 0.02, 0, -0.25); P('box', RED, lost.map, 0.12, 0.05, -0.05, 0.1, 0.1, 0.02); lost.map.rotation.x = -0.5; }
  // and the one who pops up in the graveyard
  const imp = ghost('#ffd9c2', 0.95, 0, 0, 0); imp.root.visible = false; P('cone', '#8f5fc4', imp.body, 0, 1.22, 0, 0.22, 0.44, 0.22); P('dot', GOLD, imp.body, 0, 1.68, 0, 0.09);
  const roamers = [flora, pip, shady, maestro, lost];

  // --- the organ: console, and pipes that can hop
  still.at(ORGAN[0], TOP, ORGAN[1], 0).box('#6a3f3a', 2.5, 1.0, 0.7, 0, 0.5, 0.05).box('#8a5548', 2.7, 0.12, 0.9, 0, 1.02, 0.02).box('#f6eedd', 1.9, 0.07, 0.24, 0, 1.12, -0.18).box('#8a5548', 2.7, 0.5, 0.12, 0, 0.85, 0.42).box(GOLD, 2.2, 0.08, 0.05, 0, 0.55, 0.43).box('#6a3f3a', 3.6, 0.7, 0.7, 0, 0.35, -1.75).m = null;
  for (const x of [-0.7, 0, 0.7]) { still.at(ORGAN[0] + x, TOP, ORGAN[1]).ball(GOLD, 0.16, 0.16, 0.05, 0, 0.78, 0.4, 0).m = null; }
  const organ = { t: 9, pipes: [] };
  for (let i = 0; i < 11; i++) { const u = (i - 5) / 5, h = 1.5 + 1.9 * (1 - Math.abs(u)) + (i % 2) * 0.22, n = node(stage, ORGAN[0] + u * 1.6, TOP + 0.6, ORGAN[1] - 1.75 - (1 - Math.abs(u)) * 0.12); P('cyl', i % 2 ? '#d99a4a' : '#f0c46a', n, 0, h / 2, 0, 0.145, h, 0.145); P('cone', '#f7dc94', n, 0, h + 0.12, 0, 0.23, 0.3, 0.23, Math.PI); P('box', '#5a3a2c', n, 0, 0.32, 0.13, 0.16, 0.1, 0.05); organ.pipes.push({ n, h, y: n.position.y, k: 0 }); }

  // --- pumpkin choir
  still.box('#8a5f45', 4.3, 0.24, 1.25, -8.9, 0.12, 9.0).box('#9a6d50', 3.5, 0.66, 1.25, -8.9, 0.33, 7.75);
  const choir = [[-10.25, 9.0, 0.24, 1.25, '#f08a24', -8], [-8.9, 9.05, 0.24, 1.0, '#f5a13a', 0], [-7.6, 9.0, 0.24, 0.82, '#ffb347', 7], [-9.7, 7.7, 0.66, 1.45, '#e07a28', -12], [-8.1, 7.7, 0.66, 1.12, '#ee9130', 4]].map(([x, z, y, k, c, semi], i) => {
    const root = node(stage, x, y, z), b = node(root); root.scale.setScalar(k); root.rotation.y = -Math.atan2(x, 26) * 0.9;
    P('pump', c, b, 0, 0, 0, 1.12, 1.0, 1.12); P('cyl', '#6f8a3a', b, 0.02, 0.82, 0, 0.06, 0.24, 0.06, 0, 0, 0.25);
    const eyes = [-1, 1].map((e) => P(i % 2 ? 'glow' : 'tri', '#ffd95a', b, e * 0.2, 0.5, 0.5, i % 2 ? 0.085 : 0.1, i % 2 ? 0.1 : 0.1, i % 2 ? 0.05 : 0.12, 0, e * 0.35, i % 2 ? 0 : Math.PI)), mouth = P('glow', '#ffd95a', b, 0, 0.23, 0.51, 0.18, 0.04, 0.05, 0.1);
    if (i === 3) { P('cyl', BLACK, b, 0, 0.8, 0, 0.36, 0.05, 0.36); P('cyl', BLACK, b, 0, 0.98, 0, 0.24, 0.34, 0.24); P('cyl', RED, b, 0, 0.87, 0, 0.25, 0.07, 0.25); }
    if (i === 2) for (const e of [-1, 1]) P('cone', PINK, b, 0, 0.82, 0.12, 0.12, 0.26, 0.08, 0, 0, e * 1.57);
    return { root, b, eyes, mouth, semi, k, sing: 0, x, y, z, i, hop: 0 };
  });

  // --- cauldron: soup, bubbles, flames, a spoon that stirs by itself, frogs
  const soup = P('glow', LIME, stage, POT.x, SOUP, POT.z, 0.97, 0.07, 0.97), soupC = C(LIME), soupTo = C(LIME);
  const bubs = Array.from({ length: 7 }, (_, i) => ({ o: P('glow', LIME, stage, POT.x, SOUP, POT.z, TINY), t: i / 7, s: 0.5 + rand() * 0.4, a: rand() * TAU }));
  const flames = Array.from({ length: 7 }, (_, i) => P('tri', i % 2 ? '#ffb02e' : '#ff7a3a', stage, POT.x + Math.cos(i / 7 * TAU) * (0.35 + (i % 2) * 0.3), 0.25, POT.z + Math.sin(i / 7 * TAU) * (0.35 + (i % 2) * 0.3), 0.15, 0.3, 0.1));
  const spoon = node(stage, POT.x, SOUP, POT.z); { const n = node(spoon, 0.45, 0, 0); n.rotation.z = -0.35; P('rod', '#b98a5c', n, 0, 1.25, 0, 0.055, 1.6, 0.055); P('dot', '#b98a5c', n, 0, 1.3, 0, 0.1); }
  const frogs = [0, 1, 2, 3].map((i) => { const n = node(stage), c = ['#7fd05a', '#ff9ac4', '#ffc24a', '#7ab8ff'][i]; n.visible = false; P('ball', c, n, 0, 0.2, 0, 0.26, 0.2, 0.3); P('ball', c, n, 0, 0.34, 0.16, 0.2, 0.15, 0.17); for (const e of [-1, 1]) { P('eyeW', '#ffffff', n, e * 0.12, 0.49, 0.2, 0.08); P('box', c, n, e * 0.24, 0.1, -0.12, 0.1, 0.12, 0.34); } n.scale.setScalar(1.25); return n; });

  // --- Dizzy Nettle, who learned to fly from a book with pages missing
  const witch = { root: node(stage), dye: [], ph: 2.2, mode: 0, pos: V(), at: V(), k: 0, yaw: 0 };
  {
    const w = witch.root; w.scale.setScalar(1.35); const b = witch.body = node(w), dress = '#a44fb8', skin = '#f3c8a2', hair = '#f07a2c';
    const br = witch.broom = node(b); bar('rod', '#b98a5c', br, [0, 0, 1.15], [0, 0, -1.0], 0.045); P('cone', '#e6c05a', br, 0, 0, -1.75, 0.24, 0.85, 0.24, Math.PI / 2); P('cyl', RED, br, 0, 0, -1.08, 0.09, 0.09, 0.09, Math.PI / 2);
    witch.dye.push(P('cone', dress, b, 0, -0.06, -0.12, 0.36, 0.95, 0.34)); const h = witch.head = node(b, 0, 0.92, -0.05); P('ball', skin, h, 0, 0.05, 0, 0.23, 0.22, 0.22); P('cone', skin, h, 0, -0.02, 0.2, 0.05, 0.16, 0.05, 1.7);
    for (const e of [-1, 1]) { P('eyeW', '#ffffff', h, e * 0.095, 0.1, 0.18, 0.085); P('dot', hair, h, e * 0.22, 0.02, -0.02, 0.1); P('rod', hair, h, e * 0.24, -0.02, -0.05, 0.06, 0.4, 0.06, 0.9, 0, e * 0.4); P('dot', LIME, h, e * 0.37, -0.23, -0.33, 0.08); }
    P('ball', hair, h, 0, 0.1, -0.07, 0.24, 0.2, 0.2); P('mouth', '#ffffff', h, 0, -0.08, 0.205, 0.06, 0.035, 1);
    const hat = witch.hat = node(h, 0, 0.22, -0.02); hat.rotation.set(-0.12, 0, 0.12); witch.dye.push(P('cyl', dress, hat, 0, 0, 0, 0.42, 0.04, 0.42), P('cone', dress, hat, 0, 0.02, 0, 0.24, 0.4, 0.24), P('cone', dress, hat, 0.02, 0.32, 0, 0.12, 0.42, 0.12, -0.9, 0, 0)); P('cyl', LIME, hat, 0, 0.06, 0, 0.245, 0.07, 0.245);
    witch.arms = [-1, 1].map((e) => bar('rod', dress, b, [e * 0.16, 0.62, -0.06], [e * 0.06, 0.06, 0.52], 0.065)); witch.legs = [-1, 1].map((e) => { const l = node(b, e * 0.15, 0.02, 0.1); for (let i = 0; i < 4; i++) P('rod', i % 2 ? '#ffffff' : '#3fa39a', l, 0, -i * 0.13, 0, 0.065, 0.135, 0.065); P('box', BLACK, l, 0, -0.58, 0.07, 0.13, 0.13, 0.32); P('cone', BLACK, l, 0, -0.6, 0.2, 0.06, 0.2, 0.06, 0.9); return l; });
  }
  const DYES = ['#a44fb8', '#3fae6a', '#ff7a3c', '#4f8fe0', '#e84f8a'].map(C);

  // --- Sir Rustibus: an empty suit of armour, driven by a mouse
  const knight = { root: node(stage), k: 1.0, dir: 1, ph: 0, wait: 0, panic: 0, open: 0, pos: V(), yaw: 0, v: 0 };
  {
    const r = knight.root, st = '#a9b8cc', dk = '#7d8ba6'; r.scale.setScalar(1.4); const hip = knight.hip = node(r, 0, 0.86, 0), c = knight.chest = node(hip, 0, 0.1, 0);
    P('cyl', dk, hip, 0, 0.02, 0, 0.22, 0.2, 0.18); P('cone', st, hip, 0, -0.12, 0, 0.3, 0.3, 0.26); P('ball', st, c, 0, 0.32, 0, 0.33, 0.34, 0.27); P('cone', '#ffd23c', c, 0, 0.22, 0.25, 0.17, 0.3, 0.06); for (const [x, y] of [[-0.05, 0.27], [0.06, 0.3], [0, 0.38]]) P('dot', '#c98f2e', c, x, y, 0.3, 0.03);
    const h = knight.helm = node(c, 0, 0.62, 0); P('cyl', st, h, 0, 0.16, 0, 0.21, 0.34, 0.21); P('ball', st, h, 0, 0.34, 0, 0.215, 0.14, 0.215); P('box', '#241f33', h, 0, 0.19, 0.165, 0.27, 0.17, 0.1); knight.plume = node(h, 0, 0.45, -0.05); for (let i = 0; i < 3; i++) P('dot', i % 2 ? '#ff7a5a' : RED, knight.plume, 0, 0.08 + i * 0.06, -i * 0.13, 0.13 - i * 0.02);
    const v = knight.visor = node(h, 0, 0.3, 0); P('box', dk, v, 0, -0.1, 0.2, 0.36, 0.2, 0.09); P('box', '#241f33', v, 0, -0.07, 0.25, 0.26, 0.03, 0.02); P('box', '#241f33', v, 0, -0.13, 0.25, 0.2, 0.02, 0.02);
    const m = knight.mouse = node(h, 0, 0.14, 0.1); P('ball', '#d8b89a', m, 0, 0.06, 0, 0.1, 0.1, 0.1); for (const e of [-1, 1]) { P('dot', '#ffb0b8', m, e * 0.09, 0.16, 0, 0.07, 0.07, 0.03); P('eye', '#ffffff', m, e * 0.04, 0.08, 0.09, 0.028); } P('dot', PINK, m, 0, 0.04, 0.12, 0.025);
    knight.arms = [-1, 1].map((e) => { P('ball', dk, c, e * 0.36, 0.5, 0, 0.16, 0.14, 0.16); return limb2(c, e * 0.38, 0.46, 0, 'rod', st, 0.08, 0.3, 0.28, (l, y) => P('dot', dk, l, 0, y - 0.04, 0, 0.11)); });
    knight.legs = [-1, 1].map((e) => limb2(hip, e * 0.13, -0.06, 0, 'rod', st, 0.095, 0.38, 0.36, (l, y) => { P('box', dk, l, 0, y - 0.02, 0.07, 0.17, 0.12, 0.34); P('dot', GOLD, l, 0, 0, 0.05, 0.1); }));
    const mop = node(knight.arms[1].l, 0, -0.3, 0.04); mop.rotation.x = -1.35; P('rod', WOOD, mop, 0, 1.25, 0, 0.03, 1.9, 0.03); for (let i = 0; i < 4; i++) P('dot', '#efe6d2', mop, Math.sin(i * 1.6) * 0.11, 1.28, Math.cos(i * 1.6) * 0.11, 0.13);
  }

  // --- Inkling the cat, on the garden wall
  const cat = { root: node(stage, 4.6, 0.72, GZ), x: 4.6, to: 4.6, dir: 1, sit: 1, t: 0, ph: 0, puff: 0, yaw: 0, y: 0.72 };
  {
    const r = cat.root, c = '#3b3450'; r.scale.setScalar(1.55); const b = cat.body = node(r, 0, 0.34, 0); P('ball', c, b, 0, 0.02, 0, 0.17, 0.17, 0.34); P('ball', '#4a4262', b, 0, 0.0, 0.2, 0.16, 0.17, 0.17);
    const h = cat.head = node(b, 0, 0.23, 0.34); P('ball', c, h, 0, 0, 0, 0.19, 0.17, 0.17); for (const e of [-1, 1]) { P('cone', c, h, e * 0.11, 0.1, 0, 0.07, 0.17, 0.05, 0, 0, e * -0.15); P('eyeW', '#d8ff7a', h, e * 0.08, 0.03, 0.13, 0.062); } P('dot', PINK, h, 0, -0.04, 0.17, 0.03);
    P('cyl', RED, b, 0, 0.12, 0.27, 0.13, 0.04, 0.13, 0.7); P('dot', GOLD, b, 0, 0.04, 0.4, 0.045);
    cat.legs = [[-0.09, 0.22], [0.09, 0.22], [-0.09, -0.22], [0.09, -0.22]].map(([x, z]) => { const l = node(b, x, -0.04, z); P('rod', c, l, 0, 0, 0, 0.052, 0.3, 0.052); P('dot', '#f3e6f6', l, 0, -0.29, 0.02, 0.06, 0.04, 0.075); return l; });
    cat.tail = []; let p = node(b, 0, 0.06, -0.31); p.rotation.x = -2.2; for (let i = 0; i < 4; i++) { cat.tail.push(p); P('rod', i === 3 ? '#f3e6f6' : c, p, 0, 0, 0, 0.05 - i * 0.004, 0.19, 0.05 - i * 0.004); p = node(p, 0, -0.18, 0); }
  }

  // --- Mabel the spider, knitting on the end of a thread
  const spider = { root: node(stage), y: 3.2, v: 0, to: 3.2, t: 0, thread: P('rod', '#f6eedd', stage), legs: [], spin: 0, yaw: 0.35 };
  {
    const r = spider.root; r.scale.setScalar(1.25); const b = spider.body = node(r); P('ball', '#8f5fc4', b, 0, 0.12, -0.16, 0.42, 0.4, 0.42); P('dot', '#ffd23c', b, 0, 0.5, -0.12, 0.09); P('ball', '#a678d8', b, 0, -0.02, 0.28, 0.29, 0.27, 0.25);
    for (const e of [-1, 1]) { P('eyeW', '#ffffff', b, e * 0.12, 0.05, 0.5, 0.115); P('eye', '#ffffff', b, e * 0.24, 0.17, 0.42, 0.05); } P('mouth', '#ffffff', b, 0, -0.13, 0.52, 0.07, 0.04, 1); P('box', '#ffffff', b, -0.025, -0.13, 0.535, 0.03, 0.05, 0.02);
    for (let i = 0; i < 8; i++) { const e = i % 2 ? 1 : -1, j = i >> 1, c = ['#ff8fb8', LIME, '#5fd0ff', GOLD][j]; spider.legs.push({ e, j, a: P('rod', '#6a4492', b), b: P('rod', '#6a4492', b), sock: P('rod', c, b), boot: P('dot', c, b, 0, 0, 0, 0.085) }); }
    spider.pins = [bar('rod', '#d8dbe6', b, [-0.3, -0.18, 0.72], [0.08, -0.38, 0.8], 0.016), bar('rod', '#d8dbe6', b, [0.3, -0.18, 0.72], [-0.08, -0.38, 0.8], 0.016)];
    spider.scarf = []; let p = node(b, 0, -0.38, 0.8); for (let i = 0; i < 8; i++) { spider.scarf.push(p); P('box', i % 2 ? '#ffd23c' : '#e84f6a', p, 0, -0.07, 0, 0.26, 0.15, 0.035); p = node(p, 0, -0.145, 0); }
  }

  // --- bats
  const bats = Array.from({ length: 7 }, (_, i) => { const n = node(stage); n.scale.setScalar(1.55); P('bat', ['#7a5f9e', '#5f6fa8', '#8a5a86'][i % 3], n); const w = [-1, 1].map((e) => { const a = node(n, e * 0.1, 0.02, 0); P('wing', ['#6a4f8e', '#4f5f98', '#7a4a76'][i % 3], a, 0, 0, 0, e, 1, 1); return a; }); const k = (i + 0.3) / 7, home = V().lerpVectors(BRANCH_R[0], BRANCH_R[1], k); home.y += -0.42 + 0.02 * Math.sin(i * 3); return { n, w, home, k: 0, ph: i * 0.9, off: i, go: 0, pos: V() }; });
  let batRush = 0;

  // --- gate: two iron leaves, and a stone gremlin on each post
  const leaves = [-1, 1].map((e) => { const n = node(stage, GX + e * 1.42, 0.1, GZ); for (let i = 0; i < 5; i++) { const h = 1.45 + 0.4 * (i / 4) + 0.05 * (i % 2); P('rod', '#4a4664', n, -e * (0.08 + i * 0.29), h, 0, 0.04, h, 0.04); P('cone', GOLD, n, -e * (0.08 + i * 0.29), h - 0.02, 0, 0.07, 0.2, 0.07); } for (const y of [0.25, 1.25]) P('box', '#4a4664', n, -e * 0.66, y, 0, 1.24, 0.06, 0.05); return { n, e }; });
  const gate = { a: 0.5, v: 0, push: 0 };
  const gremlins = [-1, 1].map((e) => { const n = node(stage, GX + e * 1.7, 2.4, GZ); n.scale.setScalar(1.15); P('ball', '#a9a5ba', n, 0, 0.22, 0, 0.26, 0.26, 0.22); const h = node(n, 0, 0.5, 0.08); P('ball', '#b4b0c4', h, 0, 0.05, 0, 0.23, 0.2, 0.2); for (const s of [-1, 1]) { P('cone', '#a9a5ba', h, s * 0.17, 0.12, 0, 0.09, 0.3, 0.06, 0, 0, s * -0.9); P('eyeW', '#ffffff', h, s * 0.085, 0.09, 0.16, 0.07); P('wing', '#8d8a9c', n, s * 0.12, 0.35, -0.16, s * 0.5, 0.6, 0.6); P('dot', '#a9a5ba', n, s * 0.13, 0.04, 0.17, 0.09); } const tongue = P('box', '#ff7f96', h, 0, -0.08, 0.2, 0.1, 0.02, TINY); return { n, h, tongue, e }; });

  // --- the Rattletrap Four
  const band = { root: node(stage, BAND[0], 0.47, BAND[1]), t: -1, players: [] };
  band.root.rotation.y = BYAW;
  function skeleton(i, x, z, yaw, c) {
    const root = node(band.root, x, 0, z), mark = Object.fromEntries(Object.keys(parts).map((k) => [k, parts[k].length])); root.rotation.y = yaw; root.scale.setScalar(1.42);
    const hip = node(root, 0, 0.92, 0); P('ball', c, hip, 0, 0, 0, 0.19, 0.09, 0.12); P('rod', c, hip, 0, 0.5, 0, 0.045, 0.5, 0.045);
    const chest = node(hip, 0, 0.3, 0); P('ribs', c, chest, 0, 0, 0); const head = node(chest, 0, 0.46, 0.02), skull = P('skull', c, head), jaw = P('box', c, head, 0, -0.06, 0.1, 0.24, 0.07, 0.17);
    const arms = [-1, 1].map((e) => limb2(chest, e * 0.27, 0.35, 0, 'bone', c, 0.045, 0.34, 0.32, (l, y) => P('dot', c, l, 0, y - 0.05, 0, 0.075)));
    const legs = [-1, 1].map((e) => limb2(hip, e * 0.11, -0.04, 0, 'bone', c, 0.05, 0.42, 0.4, (l, y) => P('box', c, l, 0, y - 0.03, 0.06, 0.12, 0.07, 0.27)));
    return { i, root, hip, chest, head, skull, jaw, arms, legs, mark, parts: [], hop: 0 };
  }
  const closeUp = (s) => { for (const k in parts) for (let i = s.mark[k] || 0; i < parts[k].length; i++) s.parts.push(parts[k][i]); band.players.push(s); };
  { // bass, a box as tall as its player
    const s = skeleton(0, -1.95, -0.35, 0.25, '#fbf3dc'); P('cyl', '#4a6fa8', s.head, 0, 0.5, 0, 0.3, 0.05, 0.3); P('ball', '#4a6fa8', s.head, 0, 0.5, 0, 0.22, 0.2, 0.22);
    const b = s.bass = node(s.root, 0.32, 0, 0.42); b.rotation.set(-0.12, 0.3, 0.1); P('ball', '#b8573a', b, 0, 0.5, 0, 0.34, 0.42, 0.13); P('ball', '#c96a46', b, 0, 0.95, 0, 0.25, 0.28, 0.12); P('rod', '#5a3a2c', b, 0, 2.1, 0.06, 0.045, 1.3, 0.045); P('box', '#f3e6c8', b, 0, 0.62, 0.14, 0.2, 0.05, 0.05); P('dot', GOLD, b, 0, 2.12, 0.06, 0.09); closeUp(s);
  }
  { // drums: every pan in the kitchen
    const s = skeleton(1, 0.1, -1.35, 0, '#fff8e8'); P('box', RED, s.head, 0, 0.42, 0, 0.6, 0.07, 0.56); P('cyl', RED, s.head, 0, 0.47, 0, 0.26, 0.12, 0.26); for (const a of s.arms) P('rod', WOOD, a.l, 0, -0.32, 0.02, 0.022, 0.42, 0.022, -1.15);
    s.kit = [[-0.5, 0.62, 0.62, 0.26, '#c97a4a'], [0.0, 0.52, 0.78, 0.33, '#6f7f9c'], [0.52, 0.62, 0.62, 0.24, '#d99a4a']].map(([x, y, z, r, c]) => { const n = node(s.root, x, y, z); P('cyl', c, n, 0, 0, 0, r, 0.34, r); P('cyl', '#f3e6c8', n, 0, 0.18, 0, r * 0.92, 0.04, r * 0.92); P('rod', IRON, n, 0, -0.1, 0, 0.03, y - 0.12, 0.03); return n; });
    s.lids = [-0.92, 0.95].map((x) => { P('rod', IRON, s.root, x, 1.2, 0.45, 0.022, 1.2, 0.022); const n = node(s.root, x, 1.22, 0.45); P('cyl', GOLD, n, 0, 0, 0, 0.3, 0.025, 0.3); return n; }); closeUp(s);
  }
  { // trumpet
    const s = skeleton(2, 1.95, -0.1, -0.3, '#f6ecd0'); P('cone', '#3f8f6a', s.head, 0, 0.44, 0, 0.29, 0.2, 0.29); P('cyl', '#3f8f6a', s.head, 0, 0.45, 0, 0.32, 0.05, 0.32); const h = s.horn = node(s.head, 0, 0.02, 0.26); P('rod', GOLD, h, 0, 0, 0.62, 0.04, 0.62, 0.04, Math.PI / 2); P('cone', GOLD, h, 0, 0, 0.92, 0.2, 0.36, 0.2, -Math.PI / 2); P('box', '#c98f2e', h, 0, -0.07, 0.34, 0.05, 0.16, 0.22); s.arms[0].u.rotation.set(-1.25, 0.35, 0); s.arms[0].l.rotation.x = -1.0; s.arms[1].u.rotation.set(-1.2, -0.45, 0); s.arms[1].l.rotation.x = -1.05; closeUp(s);
  }
  { // banjo
    const s = skeleton(3, 0.75, 1.1, 0.05, '#fff3d8'); for (const e of [-1, 1]) P('cone', '#e84f6a', s.chest, 0, 0.42, 0.14, 0.09, 0.2, 0.05, 0, 0, e * 1.57); P('ball', '#8f5fc4', s.head, 0, 0.44, -0.04, 0.32, 0.13, 0.32); P('dot', '#8f5fc4', s.head, 0.05, 0.6, -0.04, 0.05);
    const b = s.banjo = node(s.chest, -0.06, -0.08, 0.27); b.rotation.z = -1.05; P('cyl', '#c97a4a', b, 0, 0, 0, 0.23, 0.1, 0.23, Math.PI / 2); P('cyl', '#fff6e0', b, 0, 0, 0.05, 0.19, 0.04, 0.19, Math.PI / 2); P('rod', '#5a3a2c', b, 0, 0.98, 0.02, 0.035, 0.8, 0.03); P('box', '#5a3a2c', b, 0, 1.0, 0.02, 0.12, 0.16, 0.05); s.arms[0].u.rotation.set(-0.5, 0, -0.25); s.arms[0].l.rotation.set(-1.3, 0.9, 0); s.arms[1].u.rotation.set(-0.9, 0, 0.55); s.arms[1].l.rotation.set(-1.3, -0.2, 0); closeUp(s);
  }

  // --- maze walls and topiary
  const hedges = []; {
    const add = (x, z, w, ry, h = 1.15) => { const n = node(stage, MAZE[0] + x, 0, MAZE[1] + z); n.rotation.y = ry; P('hedge', jit('#4f8a48', 0.1), n, 0, -0.03, 0, w, h, 0.55); hedges.push({ n, d: Math.hypot(x, z) }); };
    const H = 3.0, I = 1.35, Q = Math.PI / 2; for (const [a, b] of [[-2, 1], [0, 1], [2, 1]]) { if (a) add(a, H, 2, 0); add(a, -H, 2, 0); add(-H, a, 2, Q); if (a !== 2 || b === 0) add(H, a, 2, Q); }
    add(-0.72, I, 1.5, 0); add(0.72, I, 1.4, 0); add(-I, 0, 2.6, Q); add(I, 0, 2.6, Q); add(-0.85, -I, 1.2, 0);
    for (const [x, z, k] of [[-H, H, 0], [H, H, 1], [-H, -H, 1], [H, -H, 0]]) { const n = node(stage, MAZE[0] + x, 0, MAZE[1] + z), g = '#5f9a50'; P('hedge', g, n, 0, 0, 0, 0.75, 1.2, 0.75); if (k) { P('ball', '#6aa858', n, 0, 1.55, 0, 0.46, 0.46, 0.46); P('ball', '#6aa858', n, 0, 2.2, 0, 0.28, 0.28, 0.28); } else { P('cone', '#6aa858', n, 0, 1.15, 0, 0.5, 0.8, 0.5); P('cone', '#6aa858', n, 0, 1.75, 0, 0.36, 0.7, 0.36); } hedges.push({ n, d: 4.2 }); }
  }

  // --- headstones, with something to say
  const STONES = [[7.35, 5.5, 'LONG LEN', '(see next', 'stone)'], [8.95, 5.45, 'LONG LEN', '(the rest', 'of him)'], [10.55, 5.75, 'GONE TO', 'LOOK FOR', 'MY SOCKS'], [6.35, 7.5, 'SHH!', 'NAP IN', 'PROGRESS'], [8.0, 7.55, 'THIS WAY', 'UP', ''], [9.65, 7.6, 'I SAID', 'NO', 'FLOWERS'], [11.3, 7.85, 'PLEASE', 'KNOCK', 'FIRST'], [8.7, 9.45, 'BACK IN', 'FIVE', 'MINUTES'], [10.45, 9.5, 'BEWARE', 'OF THE', 'DAISIES']];
  const stones = STONES.map(([x, z, ...text], i) => { const n = node(stage, x, heightAt(x, z), z), q = node(n), w = 1.42 + 0.1 * Math.sin(i * 2.3), h = 1.32 + 0.16 * Math.cos(i * 1.7); n.rotation.y = 0.1 * Math.sin(i * 1.9) + x * -0.02; q.rotation.z = 0.07 * Math.sin(i * 2.7 + 1); P('stone', jit(['#b4b0c4', '#a9b4ba', '#bcb2b0'][i % 3], 0.04), q, 0, -0.04, 0, w, h, 1.1); return { n, q, w, h, text, x, z, i, t: 9, rz: q.rotation.z }; });
  still.at(9.65, heightAt(9.65, 8), 8.0); for (let i = 0; i < 5; i++) still.beam('#6f8a3a', 0.025, [-0.3 + i * 0.15, 0, 0], [-0.34 + i * 0.17, 0.3, 0.05], 0.02, 3).ball(['#ffffff', PINK, GOLD][i % 3], 0.08, 0.06, 0.08, -0.34 + i * 0.17, 0.33, 0.05, 0); still.m = null;
  // --- one picture holds all the lettering: nine stones, the gate sign and the maze sign
  const words = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1024; const g = cv.getContext('2d'); g.textAlign = 'center'; g.textBaseline = 'middle';
    const line = (s, x, y, max, size) => { do g.font = `bold ${size}px Georgia, serif`; while (g.measureText(s).width > max && (size -= 2) > 10); g.fillText(s, x, y); };
    g.fillStyle = '#2f2942'; STONES.forEach(([, , ...t], i) => { const x = (i % 4) * 256 + 128, y = Math.floor(i / 4) * 256, l = t.filter(Boolean); l.forEach((s, j) => line(s, x, y + 128 + (j - (l.length - 1) / 2) * 68, 236, 62)); });
    g.fillStyle = '#5a3f58'; g.fillRect(0, 772, 640, 248); g.strokeStyle = '#e9b93c'; g.lineWidth = 10; g.strokeRect(10, 782, 620, 228); g.fillStyle = '#ffe9b0'; line('CREAKMORE HALL', 320, 858, 570, 84); g.fillStyle = '#ffffff'; line('visitors welcome · ghosts live free', 320, 950, 560, 40);
    g.fillStyle = '#a97a52'; g.fillRect(656, 772, 364, 248); g.fillStyle = '#fff3d0'; line('THE MIDDLE', 838, 840, 330, 60); line('(probably)', 838, 930, 330, 56);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 2;
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const N = stones.length + 2, pos = new Float32Array(N * 12), uv = [], idx = []; const quad = (i, u0, v0, u1, v1) => { uv.push(u0, v0, u1, v0, u1, v1, u0, v1); idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3); };
    stones.forEach((s, i) => { const u = (i % 4) / 4, v = 1 - (Math.floor(i / 4) + 1) / 4; quad(i, u, v, u + 0.25, v + 0.25); });
    quad(N - 2, 0, 4 / 1024, 640 / 1024, 252 / 1024); quad(N - 1, 656 / 1024, 4 / 1024, 1020 / 1024, 252 / 1024);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
    const o = new THREE.Mesh(geo, m); o.frustumCulled = false; o.renderOrder = 1; group.add(o);
    const v = V(), put = (i, mx, w, h, y, z) => { [[-w, y - h], [w, y - h], [w, y + h], [-w, y + h]].forEach(([a, b], j) => { v.set(a, b, z).applyMatrix4(mx); pos.set([v.x, v.y, v.z], i * 12 + j * 3); }); geo.attributes.position.needsUpdate = true; };
    return { put, m, tex, N };
  })();
  const sign = node(stage, GX, 3.62, GZ + 0.02); P('box', '#5a3f58', sign, 0, -0.52, 0, 2.5, 0.98, 0.08); for (const e of [-1, 1]) P('rod', IRON, sign, e * 0.85, 0.02, 0, 0.02, 0.12, 0.02);
  const arrow = node(stage, MAZE[0] + 3.75, 1.75, MAZE[1] + 3.55); arrow.rotation.y = 0.35; P('box', '#a97a52', arrow, 0, 0, 0, 1.4, 0.62, 0.08); P('cone', '#a97a52', arrow, -0.66, 0, 0, 0.42, 0.45, 0.06, 0, 0, Math.PI / 2);
  const letterStone = (s) => words.put(s.i, s.q.matrixWorld, s.w * 0.43, s.w * 0.43, s.h * 0.55, 0.115);

  // --- the coach, and Turbo, who pulls it
  const HULL = 0.42, snail = node(stage), coach = node(stage), haul = { s: 60, v: 1.7, boost: 0, ph: 0, ph2: 0, stretch: 0, was: 0 };
  const snailG = new THREE.Group(), coachG = new THREE.Group(); group.add(snailG, coachG);
  {
    const s = sink(), skin = '#f2b27a', sk2 = '#ffd0a0';
    s.ball(skin, 0.42, 0.26, 1.35, 0, 0.56, 0, 1).ball(skin, 0.33, 0.42, 0.4, 0, 0.85, 1.08, 1).ball(sk2, 0.36, 0.33, 0.33, 0, 1.22, 1.26, 1).cone(skin, 0.24, 0.7, 6, 0, 0.42, -1.2);
    const g = prep(new THREE.IcosahedronGeometry(1, 2)); paint(g, (c) => { const r = Math.hypot(c.y, c.z), a = Math.atan2(c.y, c.z); return jit(mod(a / TAU + r * 2.1, 1) < 0.5 ? '#3fa39a' : '#ffe27a', 0.05); }); s.add(g.scale(0.62, 0.98, 0.98).translate(0, 1.42, -0.18));
    for (const e of [-1, 1]) s.ball(GOLD, 0.1, 0.16, 0.16, e * 0.6, 1.42, -0.18, 1);
    s.cyl(RED, 0.4, 0.44, 0.16, 8, 0, 0.98, 1.16);
    for (const z of [0.75, -0.65]) for (const e of [-1, 1]) s.box('#e84f6a', 0.24, 0.24, 0.5, e * 0.27, 0.36, z).box('#ffffff', 0.25, 0.06, 0.52, e * 0.27, 0.27, z);
    mk(s.done(), mat, true, false, snailG);
    snail.eyes = [-1, 1].map((e) => { const n = node(snail, e * 0.17, 1.46, 1.3); P('rod', skin, n, 0, 0.5, 0, 0.055, 0.5, 0.055); P('eyeW', '#ffffff', n, 0, 0.55, 0.04, 0.17); return n; }); snail.mouth = P('mouth', '#ffffff', snail, 0, 1.14, 1.585, 0.12, 0.05, 1);
    snail.wheels = []; for (const z of [0.58, 0.92, -0.82, -0.48]) for (const e of [-1, 1]) snail.wheels.push(P('cyl', BLACK, snail, e * 0.27, 0.13, z, 0.13, 0.1, 0.13, 0, 0, Math.PI / 2));
    const c = sink(), a = '#7a4a9a', b = '#8f5cb0';
    c.loft([[0.5, 0.85, 0.72], [0.72, 1.12, 1.05], [0.82, 1.25, 1.7], [0.78, 1.18, 2.25]].map(([w, d, y]) => rectLoop(w, d, y, 2)), (i, j) => jit(i % 2 ? a : b, 0.04)).loft([[0.95, 1.36, 2.22], [0.98, 1.4, 2.34], [0.7, 1.05, 2.7], [0.35, 0.6, 2.95], [0.02, 0.02, 3.05]].map(([w, d, y]) => rectLoop(w, d, y, 2)), (i, j) => jit(i ? '#2f6f78' : GOLD, 0.05));
    c.box(IRON, 0.7, 0.1, 3.0, 0, 0.66, 0.1).box(WOOD, 1.0, 0.12, 0.5, 0, 1.15, 1.5).box(WOOD, 1.0, 0.5, 0.1, 0, 0.9, 1.72).cyl(IRON, 0.05, 0.05, 1.7, 5, 0, 0.55, 1.05, 'x').cyl(IRON, 0.05, 0.05, 1.8, 5, 0, 0.68, -0.85, 'x').ball(GOLD, 0.13, 0.13, 0.13, 0, 3.14, 0);
    for (const e of [-1, 1]) for (const z of [-0.45, 0.45]) c.at(0, 0, 0).box(CREAM, 0.06, 0.74, 0.66, e * 0.8, 1.68, z).m = null;
    for (const e of [-1, 1]) c.limb(GOLD, [[e * 0.8, 2.2, 1.1], [e * 1.05, 2.15, 1.35], [e * 1.05, 1.9, 1.4]], 0.03, 0.03, 4);
    mk(c.done(), mat, true, false, coachG);
    for (const e of [-1, 1]) { for (const z of [-0.45, 0.45]) P('glow', '#ffd98a', coach, e * 0.83, 1.68, z, 0.04, 0.34, 0.28); P('glow', '#ffc65a', coach, e * 1.05, 1.78, 1.4, 0.12, 0.15, 0.12); }
    coach.wheels = [[-0.86, 0.5, 1.05, 0.5], [0.86, 0.5, 1.05, 0.5], [-0.92, 0.66, -0.85, 0.66], [0.92, 0.66, -0.85, 0.66]].map(([x, y, z, r]) => ({ r, o: P('wheel', '#e9b93c', coach, x, y, z, r * 0.8, r, r) }));
    const f = coach.frog = node(coach, 0, 1.22, 1.5); P('ball', '#7fbf4a', f, 0, 0.26, 0, 0.27, 0.27, 0.24); P('ball', '#8fd05a', f, 0, 0.62, 0.06, 0.27, 0.2, 0.22); P('box', RED, f, 0, 0.24, 0.12, 0.42, 0.34, 0.24); for (const e of [-1, 1]) { P('eyeW', '#ffffff', f, e * 0.15, 0.82, 0.12, 0.1); P('rod', '#7fbf4a', f, e * 0.25, 0.38, 0.05, 0.06, 0.45, 0.06, -1.1); P('box', '#7fbf4a', f, e * 0.16, 0.03, 0.28, 0.15, 0.12, 0.4); } P('mouth', '#ffffff', f, 0, 0.56, 0.28, 0.13, 0.03, 1); P('cyl', BLACK, f, 0, 0.93, -0.02, 0.27, 0.04, 0.27); P('cyl', BLACK, f, 0, 1.12, -0.02, 0.18, 0.36, 0.18); P('cyl', '#e84f6a', f, 0, 0.99, -0.02, 0.185, 0.07, 0.185);
    haul.reins = [-1, 1].map((e) => ({ e, o: P('rod', '#5a3a2c', stage) })); haul.pole = P('rod', WOOD, stage);
  }

  // --- low mist that wanders round the hill, clouds, and the ball's own lights
  const puff = (() => {
    const N = 11, pos = [], col = [], R = [[0, 1, 1], [0.5, 0.7, 0.6], [1, 0, 0]], at = (i, j) => { const a = j / N * TAU; pos.push(Math.sin(a) * R[i][0], R[i][1], Math.cos(a) * R[i][0]); col.push(1, 1, 1, R[i][2]); };
    for (let i = 0; i < 2; i++) for (let j = 0; j < N; j++) { at(i + 1, j); at(i + 1, j + 1); at(i, j + 1); if (i) { at(i + 1, j); at(i, j + 1); at(i, j); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4)); return g;
  })();
  const mist = mk(mergeGeometries(Array.from({ length: 11 }, (_, i) => { const a = i / 11 * TAU + rand(), q = [15.5, 18.5, 22, 14][i % 4], w = 4.2 + rand() * 3; return puff.clone().scale(w, 0.34 + rand() * 0.25, w * 0.55).rotateY(-a).translate(Math.sin(a) * q, 0, Math.cos(a) * q * 0.92); })), mistMat, false); mist.position.set(0, 0.2, -5); mist.renderOrder = 2; puff.dispose();
  for (const [x, y, z, k] of [[-58, 40, -120, 1.2], [36, 52, -130, 1.0], [96, 36, -70, 1.3], [-110, 44, 10, 1.4], [70, 50, 90, 1.2], [-50, 46, 110, 1.3]]) sky.ball('#ffffff', 17 * k, 3.4 * k, 6 * k, x, y, z, 1).ball('#f3ecff', 10 * k, 3.0 * k, 5 * k, x + 15 * k, y - 1.5, z + 2, 0).ball('#ffffff', 9 * k, 4.2 * k, 5 * k, x - 7 * k, y + 2.4 * k, z, 0);
  const clouds = mk(sky.done(), cloudMat, false);
  const mirror = (() => { const g = prep(new THREE.IcosahedronGeometry(0.95, 2)); paint(g, (c, i) => C(['#ffffff', '#bfe8ff', '#ffd6f2', '#e0d2ff', '#8f9fd0', '#fff3b0'][Math.floor(vnoise(i * 3.7, 2.2) * 5.99)])); const o = mk(g, glowMat, false); o.visible = false; return o; })();
  const spots = Array.from({ length: 18 }, (_, i) => ({ o: P('spot', C(PARTY[i % 6]).multiplyScalar(0.62), stage, 0, 0, 0, TINY), r: 1 + (i % 6) * 1.05, a: i * 2.4, v: (i % 2 ? 1 : -1) * (0.5 + (i % 3) * 0.16) }));

  const SPROUTS = Array.from({ length: 5 }, (_, i) => { const n = node(stage), c = ['#a35fc4', '#3fa39a', '#d8453a', '#f08a24', '#4f8fe0'][i]; n.visible = false; P('cyl', CREAM, n, 0, 0.18, 0, 0.11, 0.4, 0.11); P('cone', c, n, 0, 0.32, 0, 0.38, 0.32, 0.38); for (const e of [-1, 1]) P('eye', '#ffffff', n, e * 0.05, 0.25, 0.11, 0.035); return { n, t: 0 }; });
  mk(far.done(), farMat, false); mk(still.done(), mat, true, true); mk(lamps.done(), lampMat, false);
  const airMesh = mk(air.done(), airMat, false); airMesh.renderOrder = 2;
  finishParts();
  // ================================================================ THE MIDNIGHT BALL
  const ball = { on: false, t: 0, beat: 0, chime: 0, hour: 1.1, min: 3.4 };
  const slot = V();
  // where dancer i of 7 should be: a ring that turns, drawing in to the middle every fourth bar
  function dancePlace(i, o) { const b = ball.beat, a = i / 7 * TAU + b * 0.115, r = 1 - 0.34 * ss(0.55, 0.95, Math.sin(b * TAU / 12)); return o.set(FLOOR[0] + Math.sin(a) * r * 3.5, 0, FLOOR[1] + Math.cos(a) * r * 1.95); } // an oval, so it shows on both sides of the gate
  const danceYaw = (i) => { const b = ball.beat, bar3 = Math.floor(b / 3), k = ss(0, 1, mod(b, 3) / 2.6); return bar3 % 2 ? i / 7 * TAU + b * 0.115 + Math.PI + k * TAU : i / 7 * TAU + b * 0.115 + Math.PI; };
  const hopBeat = () => (ball.on && ball.t > INTRO ? Math.abs(Math.sin(ball.beat * Math.PI)) : 0);
  function startBall() {
    if (ball.on) return;
    ball.on = true; ball.t = 0; ball.beat = 0; ball.chime = 0; snd('hh_ball', null); if (band.t >= 0) band.t = -1; mum.t = -1; spotOn = 0;
    talk.say('MIDNIGHT!', clockP, 2.6, 1.2);
  }
  let spotOn = 0;
  const clockP = V(HOUSE[0] + 4.6, HOUSE[1] + 9.6, HOUSE[2] + 3);
  function stepBall(dt, t) {
    const b = ball;
    if (b.on) {
      b.t += dt; b.beat = Math.max((b.t - INTRO) / BEAT, 0);
      while (b.chime < 12 && b.t > b.chime * 0.25) { b.chime++; emit(3, clockP.x, clockP.y - 1, clockP.z, FX.star, 3); }
      if (b.t > INTRO && b.t < BALL_LEN - 2 && Math.random() < dt * 5) { const a = Math.random() * TAU; emit(1, FLOOR[0] + Math.sin(a) * 4, 1.5 + Math.random() * 2, FLOOR[1] + Math.cos(a) * 4, FX.note); }
      if (b.last < BALL_LEN - 2.4 && b.t >= BALL_LEN - 2.4) { for (let i = 0; i < 6; i++) emit(16, FLOOR[0] + Math.sin(i) * 3.4, 0.6, FLOOR[1] + Math.cos(i) * 3.4, FX.party); }
      b.last = b.t;
      if (b.t > BALL_LEN) { b.on = false; for (const p of band.players) scatter(p); band.t = JAM; snd('hh_bones', band.root.position); }
    } else b.last = 0;
    // the clock is never right, except once a night
    const want = b.on ? ss(0, 2.4, b.t) : 0;
    b.min += dt * (b.on ? 0 : 0.35 + 0.3 * Math.sin(t * 0.5)); if (!b.on) b.hour += dt * 0.03;
    minHand.rotation.z = -lerp(b.min, Math.ceil(b.min / TAU + 1) * TAU, want); hourHand.rotation.z = -lerp(b.hour, Math.ceil(b.hour / TAU) * TAU, want);
    if (!b.on && b.was) { b.min = 0; b.hour = 0; } b.was = b.on;
    // a mirror ball comes out of the chimney and hangs over the lawn
    const up = b.on ? ss(INTRO - 1.4, INTRO + 0.6, b.t) * (1 - ss(BALL_LEN - 1.6, BALL_LEN - 0.1, b.t)) : 0;
    mirror.visible = up > 0.001;
    if (mirror.visible) { mirror.position.set(lerp(HOUSE[0] + CHIM[0].x, FLOOR[0], up), lerp(HOUSE[1] + CHIM[0].y, 5.2, up) + Math.sin(up * Math.PI) * 2.6, lerp(HOUSE[2] + CHIM[0].z, FLOOR[1], up)); mirror.rotation.y = t * 1.3; mirror.scale.setScalar(0.3 + 0.7 * Math.min(up * 3, 1)); }
    spotOn += ((up > 0.8 ? 1 : 0) - spotOn) * ease(3, dt);
    for (const s of spots) { const k = spotOn * (0.42 + 0.12 * Math.sin(t * 3 + s.a)); if (k < 0.01) { s.o.visible = false; continue; } s.o.visible = true; const a = s.a + t * s.v, x = FLOOR[0] + Math.sin(a) * s.r, z = FLOOR[1] + Math.cos(a) * s.r; s.o.position.set(x, hill(x, z) + 0.17, z); s.o.scale.setScalar(k); }
  }

  // ================================================================ GHOSTS
  const blinkOf = (g, dt) => { g.blink -= dt; if (g.blink < -0.13) g.blink = 2 + Math.random() * 4; return g.blink < 0 ? 0.12 : 1; };
  function moveGhost(g, dt, t, float = 0.12) {
    const p = g.root.position, ox = p.x, oz = p.z, k = ease(g.rate * (ball.on ? 1.6 : 1), dt);
    p.x += (g.goal.x - p.x) * k; p.z += (g.goal.z - p.z) * k;
    const wantY = Math.max(g.goal.y, hill(p.x, p.z) + 0.2) + Math.sin(t * 1.7 + g.ph) * float; p.y += (wantY - p.y) * ease(4, dt);
    const vx = dt ? (p.x - ox) / dt : 0, vz = dt ? (p.z - oz) / dt : 0; g.vx += (vx - g.vx) * ease(5, dt); g.vz += (vz - g.vz) * ease(5, dt);
    const v = Math.hypot(g.vx, g.vz); if (!ball.on && v > 0.9 && !g.face) g.to = Math.atan2(g.vx, g.vz);
    g.yaw = turn(g.yaw, g.to, ease(ball.on ? 9 : 4, dt)); g.root.rotation.y = g.yaw;
    g.body.rotation.x = Math.min(v * 0.09, 0.42); g.body.rotation.z = Math.sin(t * 2.1 + g.ph) * 0.06;
    const s = 1 + 0.035 * Math.sin(t * 3.1 + g.ph); g.body.scale.set(g.big / Math.sqrt(s), g.big * s, g.big / Math.sqrt(s));
    const o = blinkOf(g, dt) * g.open; for (const e of g.eyes) e.scale.set(0.092, 0.092 * Math.max(o, 0.1), 0.092);
    g.say = Math.max(g.say - dt * 0.12, 0.045); g.mouth.scale.set(0.05 + g.say * 0.45, 0.02 + g.say, 1);
  }
  const looksHome = (g) => { g.to = Math.atan2(camera.position.x - g.root.position.x, camera.position.z - g.root.position.z); };
  const wave = (g, i, a) => { g.arms[i].rotation.z = (i ? 1 : -1) * a; };
  function danceArms(g, i) { const u = Math.sin(ball.beat * Math.PI + i); for (const e of [0, 1]) { g.arms[e].rotation.x = -0.5; wave(g, e, 1.6 + 0.7 * u * (e ? 1 : -1)); } g.say = 0.09; }
  let dustAt = 3, dustT = 0;
  function stepGhosts(dt, t) {
    const d = isDay(), b = ball.on && ball.t > 0.6;
    for (const g of roamers) { g.face = false; g.arms[0].rotation.x = g.arms[1].rotation.x = 0; }
    // Flora: every headstone gets a dusting by day; after dark she does the air
    if (b) { dancePlace(0, flora.goal); flora.goal.y = 0.45 + 0.65 * hopBeat(); flora.to = danceYaw(0); danceArms(flora, 0); } else if (sched.has('flora')) { /* sneezing */ } else {
      if (d) { dustT -= dt; if (dustT < 0) { dustT = 5 + Math.random() * 2; dustAt = (dustAt + 2) % stones.length; } const s = stones[dustAt]; flora.goal.set(s.x - 0.35, 0, s.z + 0.95); flora.goal.y = s.n.position.y * 0.6 + 0.3 + 1.7 * Math.min(Math.hypot(flora.goal.x - flora.root.position.x, flora.goal.z - flora.root.position.z), 1); flora.face = Math.hypot(flora.vx, flora.vz) < 0.7; if (flora.face) { flora.to = Math.PI + 0.5; if (Math.random() < dt * 3) emit(1, s.x, 1.2, s.z + 0.2, FX.dust, 0.6); } } else flora.goal.set(4.2 + Math.sin(t * 0.33) * 6.5, 1.5 + Math.sin(t * 0.7) * 0.7, 6.2 + Math.sin(t * 0.66) * 2.4);
      flora.arms[1].rotation.set(-1.3 + 0.35 * Math.sin(t * 9), 0, 0.5 + 0.5 * Math.sin(t * 6)); wave(flora, 0, 0.35);
    }
    moveGhost(flora, dt, t);
    // Pip: pegged out to dry by day, up to no good at night
    pip.fan.rotation.y = t * (b || !d ? 9 : 1.2); const hung = d && !b && !sched.has('pip');
    for (const q of pip.pegs) q.visible = hung;
    if (b) { dancePlace(1, pip.goal); pip.goal.y = 0.3 + 0.7 * hopBeat(); pip.to = danceYaw(1); danceArms(pip, 1); } else if (sched.has('pip')) looksHome(pip); else if (d) { pip.goal.set(LINE[0], 0.62, LINE[1] + 0.03); pip.face = true; pip.to = 0; wave(pip, 0, 0.2); wave(pip, 1, 0.2); } else { pip.goal.set(Math.sin(t * 0.41 + 1) * 7, 0.7 + 0.6 * Math.sin(t * 1.1), 7.4 + Math.cos(t * 0.57) * 2.6); for (const e of [0, 1]) { pip.arms[e].rotation.x = -1.2; wave(pip, e, 0.6 + 0.3 * Math.sin(t * 5 + e)); } }
    moveGhost(pip, dt, t, hung ? 0.01 : 0.14);
    if (hung) { pip.body.rotation.z = Math.sin(t * 1.3) * 0.13; pip.body.rotation.x = 0.1 * Math.sin(t * 0.9); }
    // Shady: a perfectly ordinary lamp. Now and then the lamp has moved.
    if (b) { dancePlace(2, shady.goal); shady.goal.y = 0.45 + 0.65 * hopBeat(); shady.to = danceYaw(2); danceArms(shady, 2); } else { shady.goal.set(LAMPY[0] + Math.floor(mod(t * 0.045, 3)) * -1.5, TOP + 0.12, LAMPY[1] + 0.2); shady.face = true; looksHome(shady); wave(shady, 0, 0.15); wave(shady, 1, 0.15); }
    moveGhost(shady, dt, t, 0.02);
    const peek = b ? 0.5 : Math.max(ss(0.93, 0.97, Math.sin(t * 0.7)) * 0.32, shady.lift || 0); shady.shade.position.y = 0.84 + peek; shady.shade.rotation.y = t * (b ? 2 : 0);
    // Maestro stays at the organ, and plays harder at the ball
    const hard = b ? 1 : Math.max(1 - Math.abs(organ.t - 2.6) / 2.6, 0); maestro.goal.set(ORGAN[0], TOP + 0.35, ORGAN[1] - 0.92); maestro.face = true; maestro.to = 0.25 * Math.sin(t * 0.8);
    moveGhost(maestro, dt, t, 0.05); maestro.body.rotation.x = 0.12 + 0.2 * hard * Math.sin(t * 8); for (const e of [0, 1]) maestro.arms[e].rotation.set(-1.25 + (0.18 + 0.4 * hard) * Math.sin(t * (4 + 7 * hard) + e * 3), (e ? 1 : -1) * 0.2 * Math.sin(t * 2.3 + e), 0); if (hard > 0.3) maestro.say = 0.08;
    // Lostwick goes round the maze, always the wrong way
    if (b) { dancePlace(3, lost.goal); lost.goal.y = 0.45 + 0.65 * hopBeat(); lost.to = danceYaw(3); danceArms(lost, 3); } else {
      const u = mod(t * 0.045 + (Math.sin(t * 0.13) > 0.4 ? 0.02 : 0), 1) * 4, s = Math.floor(u), k = (u - s) * 2 - 1, r = 2.2; lost.goal.set(MAZE[0] + [k, 1, -k, -1][s] * r, 0.42 + (lost.lift || 0), MAZE[1] + [1, -k, -1, k][s] * r); if (sched.has('maze')) { lost.face = true; looksHome(lost); }
      for (const e of [0, 1]) lost.arms[e].rotation.set(-1.1, (e ? -1 : 1) * 0.3, 0);
    }
    moveGhost(lost, dt, t, 0.07); lost.map.visible = !b; lost.map.rotation.z = Math.floor(mod(t * 0.4, 4)) * Math.PI / 2;
    // Gramps, who sleeps through everything, including the ball
    const f = ball.on ? ss(0.6, INTRO, ball.t) * (1 - ss(BALL_LEN - 2, BALL_LEN, ball.t)) : 0; dancePlace(4, slot);
    if (!sched.has('gramps')) { chair.position.set(lerp(CHAIR[0], slot.x, f), lerp(TOP, 0.5 + 0.3 * hopBeat(), f) + Math.sin(f * Math.PI) * 2.6, lerp(CHAIR[1], slot.z, f)); chair.rotation.y = 0.2 + f * (danceYaw(4) - 0.2); }
    rock.rotation.x = Math.sin(t * 1.5) * 0.11; const br = 0.5 + 0.5 * Math.sin(t * 1.5 - 0.6), G = gramps.body; if (!sched.has('gramps')) G.scale.set(1.12 + 0.1 * br, 1 + 0.05 * br, 1.1 + 0.1 * br);
    G.rotation.z = 0.12; for (const e of gramps.eyes) e.scale.set(0.12, 0.012, 0.092); gramps.mouth.position.y = 0.74; gramps.mouth.scale.set(0.05 + 0.03 * br, 0.03 + 0.05 * (1 - br), 1); for (const e of [0, 1]) gramps.arms[e].rotation.set(-0.9, 0, 0);
    zeds.forEach((z, i) => { const k = mod(t * 0.3 + i / 3, 1), s = 0.75 * k * (1 - ss(0.8, 1, k)); z.visible = s > 0.02; z.position.set(chair.position.x + 0.7 + k * 1.1 + Math.sin(k * 7 + i) * 0.2, chair.position.y + 2.7 + k * 2.1, chair.position.z + 0.3); z.scale.setScalar(Math.max(s, TINY)); z.rotation.y = Math.atan2(camera.position.x - z.position.x, camera.position.z - z.position.z); z.rotation.z = Math.sin(k * 5) * 0.3; });
  }
  const headOf = (g) => g.root.position;
  function sneeze() { // Flora's own dust gets her
    if (ball.on || !sched.play('flora', 3.2, (k, t) => { looksHome(flora); flora.goal.copy(flora.root.position); flora.face = true; const a = ss(0, 1.3, t); flora.big = 1 + 0.32 * a * (1 - ss(1.4, 1.55, t)); flora.say = t < 1.4 ? 0.05 + 0.1 * a : t < 2 ? 0.17 : 0.05; flora.open = t < 1.4 ? 1 - a * 0.9 : 1; if (t > 1.42 && t < 1.7) { emit(4, flora.root.position.x, flora.root.position.y + 1.2, flora.root.position.z, FX.dust, 2.4); flora.root.position.y += 2.2 * 0.05; } }, () => { flora.big = 1; flora.open = 1; })) return;
    snd('hh_sneeze', flora.root.position); talk.say('A-CHOO!', headOf(flora), 1.6, 2.6);
  }
  const SCARES = ['ROOAR!', 'BE SCARED!', 'GRRR?', 'I AM HUGE!']; let scareN = 0;
  function scare() {
    if (ball.on || !sched.play('pip', 3.6, (k, t) => { const u = pop(t / 0.5) * (1 - ss(1.5, 2.3, t)); pip.goal.copy(pip.root.position); pip.goal.y = 0.5 + 0.5 * u; pip.big = 1 + 1.35 * u; pip.say = 0.05 + 0.13 * u; for (const e of [0, 1]) { pip.arms[e].rotation.x = -1.2 * u; wave(pip, e, 0.3 + 1.7 * u + 0.2 * Math.sin(t * 22)); } if (t > 1.5 && t < 2.3) { pip.root.position.x += Math.sin(t * 34) * 0.07; if (Math.random() < 0.5) emit(1, pip.root.position.x, 1.6, pip.root.position.z, FX.dust); } }, () => { pip.big = 1; })) return;
    snd('hh_boo', pip.root.position); talk.say(SCARES[scareN++ % 4], headOf(pip), 1.5, 3.3);
  }
  const LAMPS = ['CLICK', 'JUST A LAMP', 'NO GHOSTS HERE']; let lampN = 0, lampOn = 0;
  function lampTap() {
    if (!sched.play('lamp', 3.0, (k, t) => { shady.lift = 0.45 * pop(t / 0.4) * (1 - ss(1.9, 2.3, t)); shady.root.position.y += t < 0.3 ? 0.05 : 0; }, () => { shady.lift = 0; })) return;
    lampOn = lampOn ? 0 : 1; snd('hh_lamp', shady.root.position); talk.say(LAMPS[lampN++ % 3], headOf(shady), 1.8, 2.9); emit(8, shady.root.position.x, shady.root.position.y + 1.6, shady.root.position.z, FX.star);
  }
  function snore() { // one enormous snore: up like a balloon, round the garden, and never wakes
    if (ball.on || !sched.play('gramps', 6.4, (k, t) => {
      const G = gramps.body, u = ss(0, 1.8, t), fl = ss(1.9, 5.2, t), out = Math.sin(fl * Math.PI), a = fl * TAU;
      const s = 1.12 + 0.75 * u * (1 - ss(2.0, 5.0, t)); G.scale.set(s, 0.9 * s, s);
      chair.position.set(CHAIR[0] + Math.sin(a) * 4.2 * out + (t < 1.9 ? Math.sin(t * 40) * 0.03 * u : 0), TOP + 0.5 * u * (1 - fl) + out * 3.4, CHAIR[1] + (1 - Math.cos(a)) * 3.2); chair.rotation.y = 0.2 + fl * TAU * 2;
      if (t > 1.9 && t < 5) emit(1, chair.position.x, chair.position.y + 1.4, chair.position.z, FX.dust, 1.5);
    }, () => { emit(14, CHAIR[0], TOP + 0.2, CHAIR[1], FX.dust, 2); chair.position.set(CHAIR[0], TOP, CHAIR[1]); chair.rotation.y = 0.2; snd('hh_thud', chair.position, 0.6); })) return;
    snd('hh_snore', chair.position); talk.say('ZZZZZZ', chair.position, 1.9, 4);
  }

  // ================================================================ ORGAN, PUMPKINS, CAULDRON
  function playOrgan() { if (organ.t < 5.2 || ball.on) return; organ.t = 0; organ.shot = false; snd('hh_organ', V(ORGAN[0], TOP + 2, ORGAN[1])); }
  const RIFF = [5, 3, 7, 2, 8, 4, 6, 1, 9, 5, 0, 10, 3, 7, 5, 6, 4, 8, 2, 9, 5];
  function stepOrgan(dt, t) {
    const o = organ, was = o.t; o.t += dt; const quick = o.t < 4.4 ? 0.21 : ball.on && ball.t > INTRO ? BEAT : 1.6, base = o.t < 4.4 ? o.t : t;
    const now = Math.floor(base / quick); if (now !== o.n) { o.n = now; const p = o.pipes[RIFF[mod(now, RIFF.length)]]; p.k = o.t < 4.4 ? 1 : ball.on ? 0.7 : 0.3; if (o.t < 4.4 || ball.on || !isDay()) emit(o.t < 4.4 ? 2 : 1, p.n.position.x, p.y + p.h + 0.2, p.n.position.z, FX.note); }
    if (was < 4.5 && o.t >= 4.5 && !o.shot) { o.shot = true; frogShot(); for (const p of o.pipes) { p.k = 1.4; } emit(24, ORGAN[0], TOP + 4.2, ORGAN[1] - 1.8, FX.party); }
    for (const p of o.pipes) { p.k = Math.max(p.k - dt * 3.2, 0); p.n.position.y = p.y + 0.55 * Math.sin(Math.min(p.k, 1) * Math.PI) * (p.k > 1 ? 1.4 : 1); p.n.scale.set(1 - 0.1 * p.k, 1 + 0.12 * p.k, 1 - 0.1 * p.k); }
  }
  function frogShot() { // the big pipe has had a frog in it all along
    const f = frogs[3]; sched.play('shot', 2.6, (k, t) => { f.visible = true; const x = lerp(ORGAN[0], 2.4, k), z = lerp(ORGAN[1] - 1.9, 8.4, k); f.position.set(x, lerp(TOP + 4, 0.05, k) + Math.sin(k * Math.PI) * 4.2, z); f.rotation.set(k * TAU * 2, 0.4, 0); }, () => { f.visible = false; f.rotation.x = 0; emit(10, 2.4, 0.2, 8.4, FX.magic); snd('hh_croak', f.position); });
  }
  let singT = 9, singMode = 0, singN = 0;
  const SONG = [[0, 0, 4, 7, 0], [5, 0, 5, 9, 5], [7, 2, 7, 11, 5], [0, 4, 7, 12, 4], [9, 0, 4, 9, 4], [5, 0, 5, 9, 5], [7, 2, 5, 11, 7], [0, 4, 7, 12, 0]];
  function sing(i) {
    if (ball.on) return; singN++;
    if (singN % 3 === 0 && singT > 5) { singT = 0; singMode = 1; snd('hh_choir', V(-8.8, 1, 8.4)); return; }
    if (singT < 2 && singMode === 0) { const p = choir[i]; p.sing = 1; p.hop = 1; snd('hh_ooh' + i, p.root.position); return; }
    if (singMode && singT < 6) return;
    singMode = 0; singT = 0; choir.lead = i; choir.forEach((p) => { p.due = p.i === i ? 0 : 0.35 + 0.3 * mod(p.i - i, 5); });
  }
  function stepChoir(dt, t) {
    const was = singT; singT += dt; const party = ball.on && ball.t > INTRO;
    for (const p of choir) {
      if (!singMode && singT < 3 && was <= p.due && singT > p.due) { p.sing = 1; p.hop = 1; snd('hh_ooh' + p.i, p.root.position); emit(2, p.x, p.y + p.k, p.z + 0.3, FX.note); }
      if (singMode && singT < 6) { const n = Math.floor(singT / 0.72); if (n !== p.n) { p.n = n; p.sing = 0.95; p.hop = p.i === n % 5 ? 1 : 0.3; if (p.i === n % 5) emit(1, p.x, p.y + p.k, p.z + 0.3, FX.note); } }
      if (party) { const n = Math.floor(ball.beat); if (n !== p.n) { p.n = n; if ((n % 3 === 0) === (p.i > 2)) { p.sing = 0.8; p.hop = 0.8; } } }
      p.sing = Math.max(p.sing - dt * (singMode ? 0.9 : 0.75), 0); p.hop = Math.max(p.hop - dt * 2.4, 0);
      const s = Math.min(p.sing * 2.2, 1), y = Math.sin(p.hop * Math.PI) * 0.4, q = s * 0.05 * Math.sin(t * 34 + p.i);
      p.root.position.y = p.y + y; p.b.scale.set(1 - 0.05 * s + 0.1 * (p.hop < 0.15 ? p.hop * 5 : 0), 1 + 0.08 * s + q, 1 - 0.05 * s); p.b.rotation.z = Math.sin(t * 1.3 + p.i * 1.7) * 0.045 + (singMode && singT < 6 ? Math.sin(singT * 4.36) * 0.12 : 0);
      p.mouth.scale.set(0.18 - 0.05 * s, 0.035 + 0.12 * s, 0.05); const bl = Math.sin(t * 0.8 + p.i * 2.1) > 0.985 ? 0.2 : 1; for (const e of p.eyes) e.scale.y = 0.1 * bl * (1 - 0.35 * s) ;
      const f = (isDay() ? 0.62 : 0.95) + 0.1 * Math.sin(t * 9 + p.i * 3) * Math.sin(t * 5.3 + p.i) + 0.4 * s; if (Math.abs(f - (p.f || 0)) > 0.02) { p.f = f; pCol.set(p.i % 2 ? '#ffcf4a' : '#ffbf3a').multiplyScalar(f); tint(p.mouth, pCol); for (const e of p.eyes) tint(e, pCol); }
    }
  }
  let brew = 0, boil = 1;
  const POTS = [LIME, '#ff8fd0', '#7fd0ff', '#c98bff', '#ffc24a'].map(C); let dyeN = 0;
  function stir() {
    if (witch.mode || sched.has('pot')) return; const n = brew++ % 3; soupTo.copy(POTS[++dyeN % 5]);
    if (n === 0) { // frogs, one after another, off to the lawn
      snd('hh_frogs', POT); sched.play('pot', 5.2, (k, t) => { boil = 3; for (let i = 0; i < 3; i++) { const f = frogs[i], s = t - 0.5 - i * 0.5, hop = s / 0.62; f.visible = s > 0 && hop < 6; if (!f.visible) continue; const j = Math.floor(hop), q = hop - j, a = 0.5 + i * 0.75, r0 = j ? 1.0 + j * 0.95 : 0, r1 = 1.0 + (j + 1) * 0.95; const r = lerp(r0, r1, q); f.position.set(POT.x + Math.sin(a) * r, (j ? 0 : SOUP * (1 - q)) + 4 * q * (1 - q) * (j ? 0.8 : 1.6), POT.z + Math.cos(a) * r); f.rotation.set(-0.5 * Math.cos(q * Math.PI), a, 0); f.scale.setScalar(1.25 * (1 - ss(5.4, 6, hop))); if (s < 0.1) emit(3, POT.x, SOUP, POT.z, FX.slime, 0.7); } }, () => { boil = 1; for (const f of frogs) { f.visible = false; f.scale.setScalar(1.25); } });
    } else if (n === 1) { // a bubble so big it has weather in it
      snd('hh_bubble', POT); const b = bigBub; sched.play('pot', 5.4, (k, t) => { boil = 2.4; const g = pop(t / 1.4); b.visible = t < 4.9; b.position.set(POT.x + Math.sin(t * 1.4) * 0.5, SOUP + 0.5 + g * 0.6 + Math.max(t - 1.2, 0) * 0.95, POT.z + Math.cos(t) * 0.3); const w = 0.07 * Math.sin(t * 9); b.scale.set(g * (1 + w), g * (1 - w), g * (1 + w)); if (t > 4.86 && !b.done) { b.done = true; emit(40, b.position.x, b.position.y, b.position.z, FX.magic, 2.2); snd('hh_pop', b.position); } }, () => { b.visible = false; b.done = false; boil = 1; });
    } else { snd('hh_burp', POT); talk.say('BUUURP!', POT, 1.8, 2.4); sched.play('pot', 2.8, (k, t) => { boil = 4; if (t > 0.5 && t < 1.7) { emit(3, POT.x, SOUP + 0.2, POT.z, FX.slime, 1.15); emit(2, POT.x, SOUP + 0.4, POT.z, FX.smoke, 1.6); } }, () => { boil = 1; }); }
  }
  const bigBub = new THREE.Mesh(new THREE.IcosahedronGeometry(1.05, 2), new THREE.MeshLambertMaterial({ color: '#d8f6ff', emissive: '#3f7f9a', transparent: true, opacity: 0.45, depthWrite: false, flatShading: true })); bigBub.visible = false; group.add(bigBub); mats.push(bigBub.material);
  function stepPot(dt, t) {
    soupC.lerp(soupTo, ease(3, dt)); tint(soup, soupC); soup.position.y = SOUP + 0.02 * Math.sin(t * 3); soup.rotation.y = t * 0.8;
    for (const b of bubs) { b.t += dt * b.s * boil; if (b.t > 1) { b.t -= 1; b.a = Math.random() * TAU; tint(b.o, soupC); if (boil > 1.5) emit(1, POT.x + Math.cos(b.a) * 0.5, SOUP + 0.3, POT.z + Math.sin(b.a) * 0.5, FX.slime, 0.5); } const k = b.t; b.o.scale.setScalar(Math.max((0.09 + 0.11 * k) * (k < 0.92 ? Math.min(k * 5, 1) : 1.3 * (1 - k) / 0.08), TINY)); b.o.position.set(POT.x + Math.cos(b.a) * 0.55, SOUP + k * k * 1.1, POT.z + Math.sin(b.a) * 0.55); }
    flames.forEach((f, i) => { const h = 0.24 + 0.1 * Math.sin(t * 11 + i * 2.3) + 0.05 * Math.sin(t * 17 + i); f.scale.set(0.15, h * (1 + 0.2 * boil), 0.12); f.position.y = 0.12 + h * 0.45; f.rotation.y = i + 0.3 * Math.sin(t * 3 + i); });
    spoon.rotation.y = -t * 1.1 * Math.min(boil, 2.5);
    if (Math.random() < dt * 1.6) emit(1, POT.x, SOUP + 0.5, POT.z, FX.steam);
  }

  // ================================================================ WITCH
  // Her round trip: about the house and out over the lawn, never quite level.
  const orbit = (ph, o) => o.set(1.0 + Math.sin(ph) * 13.2, 8.6 + 1.5 * Math.sin(ph * 2 + 0.6) + 0.35 * Math.sin(ph * 7), -4.2 + Math.cos(ph) * 10.4);
  const from = V(), ahead = V();
  function crash() {
    if (witch.mode || ball.on || sched.has('pot')) return; witch.mode = 1; witch.t = 0; from.copy(witch.root.position); witch.from = witch.yaw; witch.splash = witch.out = false; snd('hh_witch', witch.root.position); talk.say('WHOOPS!', witch.root.position, 1.5, 1.9);
  }
  function stepWitch(dt, t) {
    const w = witch, p = w.root.position; let pitch = 0, roll = 0;
    if (w.mode) {
      const s = w.t += dt;
      if (s < 2.0) { const k = ss(0, 2.0, s), a = Math.sin(k * Math.PI); p.set(lerp(from.x, POT.x, k), lerp(from.y, SOUP + 1.9, k) + 2.8 * a, lerp(from.z, POT.z, k)); const y = Math.atan2(POT.x - from.x, POT.z - from.z); w.yaw = turn(w.from, y, ss(0, 0.5, s)); pitch = -0.6 * a + k * k * Math.PI; roll = s * TAU * 0.9 * (1 - k * 0.2); if (Math.random() < 0.6) emit(1, p.x, p.y, p.z, FX.star); } else if (s < 5.0) { // head first into the soup, boots waving
        p.set(POT.x, SOUP + 0.42 + 1.4 * (1 - ss(2.0, 2.2, s)) + 0.1 * Math.sin(s * 7), POT.z); pitch = Math.PI + 0.1 * Math.sin(s * 5); roll = 0.16 * Math.sin(s * 6.3); boil = 3; if (!w.splash && s > 2.12) { w.splash = true; emit(44, POT.x, SOUP + 0.2, POT.z, FX.slime, 1.2); snd('hh_splosh', POT); w.dyeN = ((w.dyeN || 0) + 1) % DYES.length; }
      } else { // out she shoots, a different colour
        if (!w.out) { w.out = true; for (const d of w.dye) tint(d, DYES[w.dyeN]); for (const a of w.arms) tint(a, DYES[w.dyeN]); soupTo.copy(DYES[w.dyeN]).lerp(white, 0.35); emit(40, POT.x, SOUP + 0.4, POT.z, FX.magic, 2.4); snd('hh_pop', POT); boil = 1; w.ph = Math.atan2(POT.x - 1, POT.z + 4.2); talk.say(['NEW DRESS!', 'TINGLY!', 'MUCH BETTER'][w.dyeN % 3], p, 1.7, 1.9); }
        const k = ss(5.0, 7.0, s); w.ph += dt * 0.32 * k; orbit(w.ph, tmp); p.set(lerp(POT.x, tmp.x, k), lerp(SOUP + 0.5, tmp.y, ss(5.0, 6.4, s)), lerp(POT.z, tmp.z, k)); orbit(w.ph + 0.05, ahead); pitch = Math.PI * (1 - ss(5.0, 5.4, s)) * 1 - 0.5 * (1 - k); w.yaw = turn(w.yaw, Math.atan2(ahead.x - tmp.x, ahead.z - tmp.z), ease(4, dt)); roll = ss(5.0, 6.2, s) * TAU; if (s > 7) w.mode = 0;
      }
    } else {
      w.ph += dt * (0.24 + 0.07 * Math.sin(t * 0.9)); orbit(w.ph, tmp); orbit(w.ph + 0.05, ahead);
      const want = ball.on && ball.t > 0.6 && ball.t < BALL_LEN - 0.4 ? 1 : 0; w.k += (want - w.k) * ease(1.7, dt); const k = ss(0, 1, w.k); if (k > 0.001) { dancePlace(5, slot); slot.y = 1.0 + 0.45 * hopBeat(); }
      p.lerpVectors(tmp, slot, k); if (k > 0.001) p.y += Math.sin(k * Math.PI) * 1.5;
      const yw = Math.atan2(ahead.x - tmp.x, ahead.z - tmp.z); w.yaw = k > 0.5 ? turn(w.yaw, danceYaw(5), ease(9, dt)) : turn(w.yaw, yw, ease(5, dt)); pitch = -Math.atan2(ahead.y - tmp.y, 0.6) * 0.6 * (1 - k); roll = (0.34 * Math.sin(t * 1.9) + 0.22 * Math.sin(t * 3.7) - 0.18) * (1 - 0.6 * k);
      if (Math.random() < dt * 7) emit(1, p.x - Math.sin(w.yaw) * 2, p.y - 0.1, p.z - Math.cos(w.yaw) * 2, FX.star);
    }
    const under = w.mode > 0 && w.t > 2.12 && w.t < 5; w.broom.visible = w.head.visible = !under; for (const a of w.arms) a.visible = !under; // only the boots stick out of the soup
    w.root.rotation.set(0, w.yaw, 0); w.body.rotation.set(pitch, 0, roll); w.head.rotation.set(0.12 * Math.sin(t * 2.3), 0.4 * Math.sin(t * 0.8), 0);
    w.legs.forEach((l, i) => { l.rotation.x = w.mode && w.t < 5.2 && w.t > 1.9 ? Math.sin(t * 15 + i * 3) * 0.6 : -0.5 + 0.25 * Math.sin(t * 3.4 + i * 2.4); l.rotation.z = (i ? 1 : -1) * 0.12; }); w.hat.rotation.z = 0.12 + 0.12 * Math.sin(t * 5.1); w.hat.position.y = 0.22 + (w.mode && w.t < 2 ? 0.25 * Math.sin(w.t / 2 * Math.PI) : 0);
  }

  // ================================================================ ARMOUR, CAT, SPIDER, BATS, GATE
  const kAt = V(), kGo = V();
  function rattle() { if (ball.on || knight.panic > 0) return; knight.panic = 4.6; snd('hh_clank', knight.root.position); talk.say('EEK!', knight.root.position, 1.3, 3.3); }
  function stepKnight(dt, t) {
    const k = knight, p = k.root.position, ox = p.x, oz = p.z, b = ball.on && ball.t > 0.4 && ball.t < BALL_LEN - 1.2;
    k.panic = Math.max(k.panic - dt, 0); const early = k.panic > 3.0, run = k.panic > 0 && !early; // first the mouse looks out, then they both leg it
    if (b) { dancePlace(6, kGo); const dx = kGo.x - p.x, dz = kGo.z - p.z, d = Math.hypot(dx, dz), v = Math.min(d * 5, 8.5) * dt; if (d > 0.01) { p.x += dx / d * Math.min(v, d); p.z += dz / d * Math.min(v, d); } k.away = 1; } else if (k.away) { ledge(k.k, kAt); const dx = kAt.x - p.x, dz = kAt.z - p.z, d = Math.hypot(dx, dz), v = 4.2 * dt; if (d <= v) k.away = 0; else { p.x += dx / d * v; p.z += dz / d * v; } } else if (!early) {
      if (k.wait > 0) k.wait -= dt; else { k.k += k.dir * dt * (run ? 0.075 : 0.021); if (k.k > 1.17 || k.k < 0.86) { k.k = clamp01(k.k - 0.86) + 0.86; k.k = Math.min(k.k, 1.17); k.dir *= -1; k.wait = run ? 0 : 1.6; } } ledge(k.k, kAt); p.x = kAt.x; p.z = kAt.z;
    }
    const slope = hill(p.x, p.z); p.y += (slope + 0.02 - p.y) * (dt ? ease(16, dt) : 1);
    const v = dt ? Math.hypot(p.x - ox, p.z - oz) / dt : 0; k.v += (v - k.v) * ease(8, dt); k.ph += v * dt * 2.5;
    const face2 = early || (k.wait > 0 && !k.away) ? Math.atan2(camera.position.x - p.x, camera.position.z - p.z) : b && ball.t > INTRO ? danceYaw(6) : v > 0.1 ? Math.atan2(p.x - ox, p.z - oz) : k.yaw; k.yaw = turn(k.yaw, face2, ease(7, dt)); k.root.rotation.y = k.yaw;
    const m = Math.min(k.v / 0.8, 1), sw = Math.sin(k.ph), amp2 = 0.55 * m, bob = Math.abs(Math.cos(k.ph)) * 0.05 * m; k.hip.position.y = 0.86 - 0.05 * m + bob;
    k.legs.forEach((l, i) => { const s = i ? sw : -sw, c = i ? Math.cos(k.ph) : -Math.cos(k.ph); l.u.rotation.x = -s * amp2 - 0.05; l.l.rotation.x = m * (0.15 + 0.75 * Math.max(c, 0)); });
    k.arms[0].u.rotation.set(run ? -2.6 + 0.4 * Math.sin(t * 19) : -sw * amp2, 0, run ? -0.5 : -0.12); k.arms[0].l.rotation.x = -0.25; k.arms[1].u.rotation.set(run ? -2.6 + 0.4 * Math.sin(t * 19 + 2) : b ? -1.1 + 0.5 * hopBeat() : -0.25 + sw * amp2 * 0.4, 0, run ? 0.5 : 0.1); k.arms[1].l.rotation.x = run ? -0.2 : -1.2;
    k.chest.rotation.set(run ? 0.2 : 0.03, 0.12 * sw * m, 0.05 * sw * m); k.helm.rotation.set(early ? 0.1 * Math.sin(t * 26) : 0, 0.3 * Math.sin(t * 0.9) * (1 - m), run ? 0.18 * Math.sin(t * 21) : 0.03 * sw); k.plume.rotation.x = -0.2 - 0.3 * m + 0.1 * Math.sin(t * 5);
    k.open += ((early || (k.wait > 0.3 && k.wait < 1.3) ? 1 : 0) - k.open) * ease(12, dt); k.visor.rotation.x = -1.5 * k.open; k.mouse.position.set(0, 0.12 + 0.04 * k.open, 0.02 + 0.2 * k.open + (early ? 0.03 * Math.sin(t * 24) : 0)); k.mouse.visible = k.open > 0.1;
  }
  function yowl() { if (cat.puff > 0) return; cat.puff = 2.6; cat.jump = 0; cat.sit = 1; snd('hh_cat', cat.root.position); }
  function stepCat(dt, t) {
    const c = cat, r = c.root; c.puff = Math.max(c.puff - dt, 0); c.t -= dt; let walk = 0;
    if (c.puff > 0) c.yaw = turn(c.yaw, Math.atan2(camera.position.x - r.position.x, camera.position.z - r.position.z) + 1.2, ease(10, dt)); else if (ball.on) c.yaw = turn(c.yaw, ball.beat * 0.52, ease(8, dt)); else if (c.sit) { if (c.t < 0) { c.sit = 0; c.to = 2.7 + Math.random() * 3.9; } c.yaw = turn(c.yaw, 0.3, ease(4, dt)); } else {
      const d = c.to - c.x; if (Math.abs(d) < 0.05) { c.sit = 1; c.t = 4 + Math.random() * 6; } else { walk = 1; c.x += Math.sign(d) * Math.min(0.85 * dt, Math.abs(d)); c.yaw = turn(c.yaw, d > 0 ? Math.PI / 2 : -Math.PI / 2, ease(7, dt)); } }
    const u = c.puff > 0 ? 2.6 - c.puff : 9, up = u < 0.8 ? Math.sin(u / 0.8 * Math.PI) * 1.5 : 0, fuzz = c.puff > 0 ? ss(0, 0.15, u) * ss(0, 0.7, c.puff) : 0;
    r.position.set(c.x, 0.71 + up + (ball.on ? hopBeat() * 0.35 : 0), GZ); r.rotation.y = c.yaw; c.ph += dt * walk * 9; const s = 1.55 * (1 + 0.35 * fuzz); r.scale.set(s, s, s);
    c.k = (c.k === undefined ? 1 : c.k) + ((c.sit && !fuzz && !ball.on ? 1 : 0) - (c.k === undefined ? 1 : c.k)) * ease(6, dt); const q = c.k;
    c.body.rotation.x = -0.85 * q; c.body.position.y = 0.34 + 0.02 * q; c.legs.forEach((l, i) => { const f = i < 2, w = Math.sin(c.ph + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.5 * walk; l.rotation.x = f ? lerp(w, 0.85, q) : lerp(w, -0.55, q); l.position.y = f ? -0.04 : lerp(-0.04, 0.02, q); });
    const wash = q * ss(0.2, 0.5, Math.sin(t * 0.45)); if (wash > 0.01) { c.legs[1].rotation.x = lerp(0.85, -1.2 + 0.3 * Math.sin(t * 9), wash); }
    c.head.rotation.set(0.85 * q * 0.9 + 0.3 * wash, 0.45 * Math.sin(t * 0.6) * (1 - wash), 0.2 * wash); c.tail.forEach((n, i) => { n.rotation.x = i ? (fuzz ? 0 : -0.3 + 0.24 * Math.sin(t * 1.9 - i * 0.8)) : lerp(-2.2, -0.75, q) - 0.5 * fuzz; n.rotation.z = i ? 0.3 * Math.sin(t * 1.4 - i * 0.7) : 0; });
  }
  let yarn = 3;
  function yoyo() { if (spider.spin > 0) return; spider.spin = 3.4; snd('hh_spider', spider.root.position); talk.say(['DROPPED A STITCH', 'WHEEE!', 'NEARLY DONE'][yarn++ % 3], spider.root.position, 1.6, 1.3); }
  function stepSpider(dt, t) {
    const s = spider; s.spin = Math.max(s.spin - dt, 0); s.t += dt; const u = 3.4 - s.spin;
    s.to = s.spin > 0 ? (u < 0.7 ? 0.95 : u < 1.3 ? 4.2 : u < 2.0 ? 1.4 : 3.0) : 3.3 + 0.95 * Math.sin(t * 0.32) + (ball.on ? 0.5 * Math.sin(ball.beat * Math.PI * 0.67) : 0);
    s.v += ((s.to - s.y) * (s.spin > 0 ? 60 : 9) - s.v * (s.spin > 0 ? 7 : 4)) * dt; s.y = Math.max(s.y + s.v * dt, 0.85);
    const sway = 0.14 * Math.sin(t * 0.9) * (BRANCH_L.y - s.y) * 0.35; s.root.position.set(BRANCH_L.x + sway, s.y, BRANCH_L.z + 0.12); s.yaw = 0.4 + 0.3 * Math.sin(t * 0.5) + (s.spin > 0 ? ss(0, 2.4, u) * TAU * 3 : 0); s.root.rotation.set(0, s.yaw, sway * 0.4); s.body.rotation.x = 0.1 * Math.sin(t * 1.1);
    stick(s.thread, BRANCH_L.x, BRANCH_L.y + 0.12, BRANCH_L.z, s.root.position.x, s.y + 0.5, s.root.position.z, 0.018);
    for (const l of s.legs) { const f = l.j === 0, a = [0.95, 0.35, -0.3, -0.95][l.j], w = Math.sin(t * (s.spin > 0 ? 16 : 2.2) + l.j * 1.7 + l.e) * 0.08, kn = f ? 0 : 0.34 + w, x = l.e * Math.cos(a), z = Math.sin(a); let kx = x * 0.75, ky = kn, kz = z * 0.7 + 0.05, fx = x * 1.05, fy = -0.42 + w, fz = z * 0.95; if (f) { kx = l.e * 0.55; ky = -0.05; kz = 0.55; fx = l.e * (0.24 + 0.05 * Math.sin(t * 11 + l.e)); fy = -0.2 + 0.05 * Math.cos(t * 11 + l.e); fz = 0.75; } stick(l.a, l.e * 0.2, 0.05, z * 0.18 + 0.08, kx, ky, kz, 0.045); stick(l.b, kx, ky, kz, fx, fy, fz, 0.038); const m = 0.5; stick(l.sock, lerp(kx, fx, m), lerp(ky, fy, m), lerp(kz, fz, m), fx, fy, fz, 0.055); l.boot.position.set(fx, fy, fz); }
    const n = Math.floor(2 + mod(t * 0.12, 6)); s.scarf.forEach((q, i) => { q.visible = i < n; q.rotation.x = i ? 0.1 * Math.sin(t * 1.6 - i * 0.6) - clamp01(s.v * 0.03) : 0; q.rotation.z = 0.06 * Math.sin(t * 1.3 - i * 0.5); }); s.pins.forEach((o, i) => { o.rotation.z += 0; o.position.y = -0.18 + 0.03 * Math.sin(t * 11 + i * 3); });
  }
  function flap() { if (batRush > 0) return; batRush = 7; snd('hh_bats', V(BRANCH_R[1].x, BRANCH_R[1].y, BRANCH_R[1].z)); }
  function stepBats(dt, t) {
    batRush = Math.max(batRush - dt, 0); const out = !isDay() || batRush > 0 || ball.on;
    for (const b of bats) {
      b.k += ((out ? 1 : 0) - b.k) * ease(out ? 1.6 : 1.1, dt); const k = ss(0.02, 0.98, b.k), a = t * (0.62 + (batRush > 0 && isDay() ? 0.5 : 0)) + b.off * 0.85;
      if (ball.on && ball.t > INTRO) tmp.set(FLOOR[0] + Math.sin(a * 1.5) * 4.4, 6.0 + 0.5 * Math.sin(t * 2 + b.off), FLOOR[1] + Math.cos(a * 1.5) * 4.4); else tmp.set(3.4 + Math.sin(a) * (6.6 + 1.4 * Math.sin(b.off * 2)), 11.0 + 1.9 * Math.sin(a * 1.7 + b.off), -8 + Math.cos(a) * 6.4);
      b.pos.lerp(tmp, dt ? ease(3, dt) : 1); p1.lerpVectors(b.home, b.pos, k); const ox = b.n.position.x, oz = b.n.position.z; b.n.position.copy(p1);
      if (k > 0.3 && dt) b.yaw = turn(b.yaw || 0, Math.atan2(p1.x - ox, p1.z - oz), ease(6, dt)); else b.yaw = turn(b.yaw || 0, 0.1, ease(5, dt));
      b.n.rotation.set(0.25 * k, b.yaw, (1 - ss(0, 0.35, b.k)) * Math.PI + (1 - k) * 0.06 * Math.sin(t * 1.2 + b.off)); const f = Math.sin(t * 13 + b.off * 2) * 0.75; b.w.forEach((w, i) => { const e = i ? 1 : -1; w.rotation.set(0, e * lerp(-1.25, 0, k), e * f * k); });
    }
  }
  function creak() { gate.v += 3.6 * (gate.a > 0.9 ? -1 : 1); gate.push = 3; snd('hh_gate', V(GX, 1.4, GZ)); gremlins.forEach((g) => { g.t = 2.6; }); }
  function stepGate(dt, t) {
    const to = ball.on ? 1.5 + 0.15 * Math.sin(ball.beat * Math.PI) : 0.5 + 0.22 * Math.sin(t * 0.55); gate.push = Math.max(gate.push - dt, 0); gate.v += ((to - gate.a) * (gate.push > 0 ? 9 : 3) - gate.v * 1.5) * dt; gate.a += gate.v * dt; if (gate.a < 0) { gate.a = 0; gate.v *= -0.4; } if (gate.a > 1.75) { gate.a = 1.75; gate.v *= -0.4; }
    leaves.forEach(({ n, e }) => { n.rotation.y = -e * gate.a; });
    gremlins.forEach((g) => { g.t = Math.max((g.t || 0) - dt, 0); const k = ss(0, 0.2, g.t) * ss(2.6, 2.4, g.t); g.h.rotation.set(-0.1 * k, k > 0.01 ? turn(0, Math.atan2(camera.position.x - g.n.position.x, camera.position.z - g.n.position.z), k) : 0.5 * Math.sin(t * 0.4 + g.e), k * 0.15 * Math.sin(t * 20)); g.tongue.scale.z = Math.max(0.34 * k * (0.8 + 0.2 * Math.sin(t * 40)), TINY); g.tongue.position.z = 0.2 + g.tongue.scale.z / 2; g.n.position.y = 2.4 + 0.15 * hopBeat(); });
    sign.flip = (sign.flip || 0) + ((ball.on && ball.t > 1.5 && ball.t < BALL_LEN - 1 ? 1 : 0) - (sign.flip || 0)) * ease(4, dt); sign.rotation.x = (0.06 * Math.sin(t * 1.1) + 0.03 * gate.v) * (1 - sign.flip) - sign.flip * (1.95 + 0.12 * Math.sin(ball.beat * Math.PI)); // swings up out of the way for the dancing
  }

  // ================================================================ THE BAND
  const JAM = 6.2; // the tune is this long; the last chord is always too much for them
  const wq = new THREE.Quaternion(), wp = V(), ws = V(), deck = () => 0.47;
  // A bone that has come loose: it falls by itself, then finds its way back (or to somebody else's place).
  function loosen(p, kick) {
    const m = p.L || (p.L = { x: V(), q: new THREE.Quaternion(), s: V(), v: V(), w: V(), k: 0, on: false }); p.matrixWorld.decompose(m.x, m.q, m.s); m.on = true; m.k = 0; m.as = null;
    m.v.set((Math.random() - 0.5) * 2.4 * kick, (1 + Math.random() * 2.2) * kick, (Math.random() - 0.3) * 2.2 * kick); m.w.set(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4); if (!p.fly) p.fly = fly;
  }
  function fly(p) {
    const m = p.L; if (!m.on) return; const home = m.as || p;
    if (m.k > 0) { (m.as ? m.as.trueM || m.as.matrixWorld : p.matrixWorld).decompose(wp, wq, ws); const k = m.k; tmp.lerpVectors(m.x, wp, k); tmp.y += Math.sin(k * Math.PI) * 0.9; quat.copy(m.q).slerp(wq, k); if (home === p && p.trueM) p.trueM.copy(p.matrixWorld); p.matrixWorld.compose(tmp, quat, m.s); } else { if (p.trueM) p.trueM.copy(p.matrixWorld); p.matrixWorld.compose(m.x, m.q, m.s); }
  }
  function scatter(s) { s.down = 1; s.back = 0; for (const p of s.parts) loosen(p, p === s.skull ? 1.5 : 1); emit(5, band.root.position.x, 1.4, band.root.position.z, FX.bone); }
  const inv = new THREE.Quaternion();
  function stepLoose(s, dt) {
    for (const p of s.parts) {
      const m = p.L; if (!m || !m.on || m.k > 0) continue; m.v.y -= 13 * dt; m.x.addScaledVector(m.v, dt); const r = p === s.skull ? 0.24 : 0.09, on = Math.hypot(m.x.x - BAND[0], m.x.z - BAND[1]) < 3.05 ? deck() : 0.02, fl = on + r;
      if (m.x.y < fl) { m.x.y = fl; if (m.v.y < -1) m.v.y *= -0.38; else m.v.y = 0; m.v.x *= 0.7; m.v.z *= 0.7; m.w.multiplyScalar(0.55); }
      quat.set(m.w.x * dt * 0.5, m.w.y * dt * 0.5, m.w.z * dt * 0.5, 1).normalize(); m.q.premultiply(quat);
    }
  }
  const mend = (s, k) => { for (let i = 0; i < s.parts.length; i++) { const m = s.parts[i].L; if (m && m.on) m.k = Math.max(ss(0, 1, clamp01(k * 1.7 - 0.7 * i / s.parts.length)), 0.0001); } };
  const whole = (s) => { for (const p of s.parts) if (p.L && !(p.L.as && band.t < 99)) p.L.on = false; s.down = 0; };
  function jam() { if (ball.on || band.t >= 0) return; band.t = 0; snd('hh_band', band.root.position); }
  function stepBand(dt, t) {
    const b = band, pl = b.players; const was = b.t; if (b.t >= 0) b.t += dt; const s = b.t;
    if (was < JAM && s >= JAM && was >= 0) { pl.forEach(scatter); snd('hh_bones', b.root.position); talk.say('OOPS', band.root.position, 1.2, 2.2); }
    const loose = s >= JAM && s < JAM + 5.6;
    if (loose) {
      const u = s - JAM, A = pl[0], B = pl[3]; for (const q of pl) if (q.down) stepLoose(q, dt);
      if (u > 1.7 && !b.swap) { b.swap = 1; for (const [x, y] of [[A, B], [B, A]]) { x.skull.trueM = x.skull.trueM || new THREE.Matrix4(); x.skull.L.as = y.skull; } snd('hh_mend', b.root.position); }
      if (u > 1.7 && b.swap === 1) { pl.forEach((q, i) => mend(q, clamp01((u - 1.7 - i * 0.12) / 1.1))); if (u > 3.3) { for (const q of pl) for (const p of q.parts) if (p !== A.skull && p !== B.skull) p.L.on = false; pl.forEach((q) => { q.down = 0; }); b.swap = 2; talk.say('WRONG HEAD!', V(BAND[0], 2.6, BAND[1]), 1.6, 1.4); } }
      if (u > 4.6 && b.swap === 2) { b.swap = 3; for (const q of [A, B]) { q.skull.L.x.setFromMatrixPosition(q.skull.L.as.trueM); q.skull.L.as = null; q.skull.L.k = 0.0001; } snd('hh_pop', b.root.position); }
      if (b.swap === 3) for (const q of [A, B]) q.skull.L.k = Math.max(ss(0, 1, (u - 4.6) / 0.8), 0.0001);
    } else if (s >= JAM) { for (const q of pl) for (const p of q.parts) if (p.L) p.L.on = false; b.swap = 0; b.t = -1; pl.forEach((q) => { q.down = 0; q.hop = 1; }); }
    // playing: everything hangs off one beat
    const hot = (s >= 0 && s < JAM) || (ball.on && ball.t > INTRO), lazy = isDay() ? 1.5 : 2.4, bt = ball.on ? ball.beat : s >= 0 && s < JAM ? s / 0.26 : t * lazy, a = hot ? 1 : 0.45, puzzled = b.swap === 2;
    pl.forEach((q, i) => {
      q.hop = Math.max(q.hop - dt * 1.6, 0); const w = bt * Math.PI + i * 0.2, d = (0.05 + 0.07 * a) * (1 + Math.cos(w * 2)) * 0.5 + 0.02; squat(q.legs, q.hip, 0.96 + 0.02, d, 0.84); q.root.position.y = Math.sin(q.hop * Math.PI) * 0.5 + (hot ? Math.max(Math.sin(w + i), 0) * 0.12 : 0);
      q.legs.forEach((l, j) => { const kick = hot && i !== 1 ? Math.max(Math.sin(w * 0.5 + j * Math.PI + i), 0) * 0.35 : 0; l.u.rotation.x -= kick; l.l.rotation.x += kick * 1.5; }); q.hip.rotation.set(0, 0.16 * a * Math.sin(w * 0.5), 0.1 * a * Math.sin(w)); q.chest.rotation.set(0.07 * Math.sin(w), -0.14 * a * Math.sin(w * 0.5), -0.09 * a * Math.sin(w)); q.head.rotation.set(0.16 * a * Math.sin(w * 2), 0.3 * a * Math.sin(w * 0.5 + i), 0.14 * a * Math.sin(w + 1) + (puzzled && (i === 0 || i === 3) ? 0.5 : 0)); q.jaw.position.y = -0.06 - (hot ? 0.05 * Math.abs(Math.sin(w * 2 + i)) : puzzled ? 0.07 : 0.01);
      if (i === 0) { q.arms[0].u.rotation.set(-0.95, 0.5, 0); q.arms[0].l.rotation.set(-0.9 + 0.35 * a * Math.sin(w * 2), 0.5, 0); q.arms[1].u.rotation.set(-1.9 + 0.2 * Math.sin(w), 0, 0.15); q.arms[1].l.rotation.set(-0.7, 0, 0); q.bass.rotation.z = 0.1 + 0.07 * a * Math.sin(w); } else if (i === 1) { q.arms.forEach((m, j) => { const z = Math.sin(w * 2 + j * Math.PI); m.u.rotation.set(-0.75 - 0.35 * a * z, 0, (j ? 1 : -1) * (0.15 + 0.2 * Math.sin(w * 0.5))); m.l.rotation.x = -0.75 - 0.4 * a * z; }); q.lids.forEach((n, j) => n.rotation.set(0.2 * a * Math.sin(w * 4 + j), 0, 0.25 * a * Math.sin(w * 3 + j))); q.kit.forEach((n, j) => { n.position.y = [0.62, 0.52, 0.62][j] + 0.03 * a * Math.max(Math.sin(w * 2 + j * 2), 0); }); } else if (i === 2) { q.horn.rotation.x = -0.18 + 0.16 * a * Math.sin(w * 0.5); q.horn.scale.setScalar(1 + 0.07 * a * Math.max(Math.sin(w * 2), 0)); q.chest.rotation.x -= hot ? 0.2 : 0; } else q.arms[0].l.rotation.set(-1.3 + 0.35 * a * Math.sin(w * 4), 0.9, 0);
    });
    if (hot && Math.random() < dt * 6) emit(1, BAND[0] + (Math.random() - 0.5) * 3, 2.6, BAND[1], FX.note);
  }

  // ================================================================ HOUSE, DOOR, GRAVES, MAZE, LAMPS, COACH
  let lampPick = -1, lampT = 0;
  function atchoo() { // the whole house sneezes
    if (ball.on) return; if (!sched.play('house', 3.4, (k, t) => { const u = ss(0, 1.5, t) * (1 - ss(1.6, 1.72, t)), r = t > 1.7 ? Math.exp(-(t - 1.7) * 2.6) * Math.sin((t - 1.7) * 17) : 0; house.scale.set(1 + 0.06 * u - 0.05 * r, 1 + 0.07 * u + 0.09 * r, 1 + 0.05 * u - 0.05 * r); house.rotation.z = (t < 1.6 ? Math.sin(t * 30) * 0.006 * u : 0) + 0.02 * r; if (t > 1.66 && t < 2.0) { emit(3, HOUSE[0] + (Math.random() - 0.5) * 6, TOP + 3.6, HOUSE[2] + 3, FX.dust, 2.4); for (const c of CHIM) emit(2, HOUSE[0] + c.x, HOUSE[1] + c.y + 0.4, HOUSE[2] + c.z, FX.smoke, 2.6); } if (t > 1.66 && !atchoo.bat) { atchoo.bat = 1; batRush = 6; emit(24, HOUSE[0], TOP + 8, HOUSE[2] + 2, FX.burst, 1.5); } }, () => { atchoo.bat = 0; house.scale.setScalar(1); house.rotation.z = 0; })) return;
    snd('hh_house', V(...HOUSE)); actors.forEach((a) => { a.mad = Math.max(a.mad, 1.4); }); talk.say('AAAAH...', V(HOUSE[0], TOP + 6.4, HOUSE[2] + 3.4), 1.6, 0);
  }
  function stepHouse(dt, t) {
    if (!sched.has('house')) { const h = ball.on && ball.t > INTRO ? 1 : 0, w = Math.sin(ball.beat * TAU / 6); house.rotation.z = h * 0.035 * w; house.scale.set(1, 1 + h * 0.035 * hopBeat() + 0.004 * Math.sin(t * 1.1), 1); }
    rig.position.copy(house.position); rig.rotation.copy(house.rotation); rig.scale.copy(house.scale);
    if (Math.random() < dt * 1.6) { const c = CHIM[Math.random() < 0.6 ? 0 : 1]; emit(1, HOUSE[0] + c.x * 0.9, HOUSE[1] + c.y + 0.5, HOUSE[2] + c.z, FX.smoke); }
  }
  mum.t = -1; const TREATS = ['BISCUIT?', 'TEA?', 'MUMBLE!']; let treat = 0;
  function answer() { if (mum.t >= 0 || ball.on) return; mum.t = 0; snd('hh_door', V(HOUSE[0], TOP + 1.5, HOUSE[2] + 3)); }
  function stepDoor(dt, t) {
    const m = mum, was = m.t; if (m.t >= 0) m.t += dt; if (m.t > 5) m.t = -1; const u = ball.on ? ss(INTRO - 1, INTRO, ball.t) * (1 - ss(BALL_LEN - 1.4, BALL_LEN - 0.8, ball.t)) : m.t < 0 ? 0 : pop((m.t - 0.5) / 0.8) * (1 - ss(3.9, 4.4, m.t)), door = ball.on ? u : m.t < 0 ? 0 : ss(0, 0.6, m.t) * (1 - ss(4.3, 4.9, m.t));
    if (was < 1.1 && m.t >= 1.1) { talk.say(TREATS[treat++ % 3], V(HOUSE[0], TOP + 2.4, HOUSE[2] + 4.4), 1.8, 0.8); snd('hh_mumble', V(HOUSE[0], TOP + 1.5, HOUSE[2] + 3)); emit(6, HOUSE[0] + 0.7, TOP + 1.2, HOUSE[2] + 4.4, FX.crumb); }
    doorL.rotation.y = -1.9 * door; doorR.rotation.y = 1.9 * door; mumble.visible = door > 0.02; mumble.position.z = FRONT - 0.9 + 1.9 * u; const h = ball.on ? hopBeat() : Math.abs(Math.sin(t * 5)) * 0.25 * u; m.body.position.y = 0.3 * h; const sq = 0.07 * Math.sin(t * 10) * u; m.body.scale.set(1 + sq, 1 - sq, 1 + sq); m.body.rotation.z = ball.on ? 0.22 * Math.sin(ball.beat * Math.PI / 1.5) : 0.05 * Math.sin(t * 2.4);
    m.arms[0].rotation.set(-0.5, 0, -0.5 - 1.6 * u * (0.7 + 0.3 * Math.sin(t * 9))); m.arms[1].rotation.set(-1.25, 0, 0.35); m.plate.rotation.set(1.25, 0, -0.3); m.mouth.scale.y = 0.05 + 0.06 * Math.abs(Math.sin(t * 8)) * u; const bl = Math.sin(t * 1.4) > 0.97 ? 0.15 : 1; for (const e of m.eyes) e.scale.y = 0.17 * bl;
  }
  const PEEPS = ['SHHH!', 'COOEE!', 'YOU FOUND ME', 'MY TURN!', 'WHO KNOCKED?', 'HEE HEE!']; let peepN = 0;
  function knock(s) {
    if (ball.on || sched.has('grave')) { if (!ball.on && s.t > 1) { s.t = 0; snd('hh_stone', s.n.position, 0.7); } return; }
    s.t = 0; const x = s.x, z = s.z; imp.root.visible = true; dustAt = (s.i + 5) % stones.length; dustT = 5; // Flora makes room snd('hh_stone', s.n.position); snd('hh_peep', s.n.position); const said = PEEPS[peepN++ % PEEPS.length]; talk.say(said, imp.root.position, 1.9, 2.1);
    sched.play('grave', 2.9, (k, t) => { const u = pop((t - 0.15) / 0.55) * (1 - ss(2.2, 2.7, t)); imp.root.position.set(x, s.n.position.y - 1.7 + 2.35 * u, z - 0.42); imp.root.rotation.y = Math.atan2(camera.position.x - x, camera.position.z - z); imp.root.rotation.z = 0.16 * Math.sin(t * 7) * u; for (const e of [0, 1]) { imp.arms[e].rotation.x = -0.6; wave(imp, e, 1.5 + 0.7 * Math.sin(t * 13 + e * 2)); } imp.mouth.scale.set(0.09, 0.07, 1); }, () => { imp.root.visible = false; });
  }
  function stepStones(dt) {
    for (const s of stones) {
      s.t += dt; const b = ball.on && ball.t > INTRO; if (!b && s.t > 1.6) { if (s.live) { s.live = false; s.q.rotation.set(0, 0, s.rz); s.q.position.y = 0; s.n.sleep = false; s.fresh = 1; } else if (s.fresh) { s.fresh = 0; letterStone(s); s.n.sleep = true; } continue; }
      s.live = true; s.n.sleep = false; const r = b ? 0 : Math.exp(-s.t * 2.6) * Math.sin(s.t * 14); s.q.rotation.z = s.rz + (b ? 0.12 * Math.sin(ball.beat * Math.PI / 1.5 + s.i) : 0.16 * r); s.q.rotation.x = 0.25 * r; s.q.position.y = b ? 0.22 * Math.max(Math.sin(ball.beat * Math.PI + s.i * Math.PI), 0) : Math.max(Math.sin(Math.min(s.t * 4, Math.PI)), 0) * 0.3; letters.push(s);
    }
  }
  const letters = [];
  function shuffleMaze() {
    if (ball.on || !sched.play('maze', 4.0, (k, t) => { for (const h of hedges) { const q = clamp01((t - h.d * 0.13) / 0.9), q2 = clamp01((t - 1.9 - h.d * 0.13) / 0.9); h.n.sleep = false; h.n.position.y = 1.1 * Math.sin(q * Math.PI) - 0.8 * Math.sin(q2 * Math.PI); h.n.scale.y = 1 + 0.15 * Math.sin(q * TAU); } lost.lift = 1.7 * ss(0.4, 1, t) * (1 - ss(2.9, 3.6, t)); }, () => { for (const h of hedges) { h.n.position.y = 0; h.n.scale.y = 1; h.n.updateMatrix(); h.doze = 2; } lost.lift = 0; })) return;
    snd('hh_maze', V(MAZE[0], 1, MAZE[1])); talk.say(['LEFT AGAIN?', 'NEARLY THERE!', 'WAS IT HERE?'][lampN++ % 3], lost.root.position, 2.4, 2.9);
  }
  function shake(right) {
    const p = right ? V(TREE_R[0] - 0.6, 8, TREE_R[1]) : V(TREE_L[0] - 0.4, 6.2, TREE_L[1]); emit(36, p.x, p.y, p.z, FX.burst); snd('hh_leaves', p); if (!right) talk.say('FIVE MORE MINUTES', V(TREE_L[0] + 0.4, 2.6, TREE_L[1] + 0.8), 1.7, 0.7); else flap();
  }
  function lampSong(i) { lampPick = i; lampT = 3; snd('hh_lantern', lampSpots[i], 1, 1 + i * 0.06); emit(14, lampSpots[i].x, lampSpots[i].y, lampSpots[i].z, FX.magic); }
  let turboN = 0;
  function turbo() { if (haul.boost > 0) return; haul.boost = 4.2; snd('hh_coach', snail.position); talk.say(['HOLD ON TO YOUR HAT', 'GIDDY UP!', 'TOP SPEED!'][turboN++ % 3], coach.position, 1.7, 4); }
  const ca = V(), cb = V();
  function stepCoach(dt, t) {
    const h = haul; h.boost = Math.max(h.boost - dt, 0); const to = h.boost > 0 ? (h.boost > 3.5 ? 0.4 : 11) : ball.on ? 0.9 : 1.7; h.v += (to - h.v) * ease(h.boost > 0 ? 3.5 : 1.3, dt); h.s = mod(h.s + h.v * dt, roadAt.len); h.ph += dt * (1.6 + h.v * 0.75);
    const place = (n, s, g) => { roadAt.at(s, ca); roadAt.at(s + 0.6, cb); n.position.set(ca.x, 0.04, ca.z); n.rotation.y = Math.atan2(cb.x - ca.x, cb.z - ca.z); g.position.copy(n.position); g.rotation.copy(n.rotation); };
    place(snail, h.s, snailG); place(coach, h.s - 4.3, coachG);
    const st = 0.07 * Math.sin(h.ph * 2) + (h.boost > 0 && h.boost < 3.5 ? 0.12 : h.boost >= 3.5 ? -0.18 : 0); snail.scale.set(1 - st * 0.4, 1 - st * 0.4, 1 + st); snailG.scale.copy(snail.scale);
    const bump = Math.min(h.v / 6, 1), by = 0.05 * Math.abs(Math.sin(h.ph * 1.7)) + bump * 0.32 * Math.abs(Math.sin(h.ph * 2.2)); coach.position.y = coachG.position.y = 0.04 + by; coach.rotation.z = coachG.rotation.z = 0.035 * Math.sin(h.ph * 1.7) + bump * 0.09 * Math.sin(h.ph * 2.2); coach.rotation.x = coachG.rotation.x = -bump * 0.1;
    for (const w of snail.wheels) w.rotation.x += h.v * dt / 0.13; for (const w of coach.wheels) w.o.rotation.x += h.v * dt / w.r;
    snail.eyes.forEach((e, i) => e.rotation.set((h.boost > 0 ? -1.0 * bump : 0) + 0.12 * Math.sin(t * 2 + i), 0, (i ? -1 : 1) * 0.22 + 0.1 * Math.sin(t * 1.6 + i * 2))); snail.mouth.scale.y = 0.04 + 0.07 * bump; coach.frog.rotation.x = -0.35 * bump + 0.05 * Math.sin(t * 2.2); coach.frog.position.y = 1.22 + 0.16 * bump * Math.abs(Math.sin(h.ph * 2.2 + 1)); coach.frog.rotation.y = 0.4 * Math.sin(t * 0.7);
    snail.updateMatrix(); coach.updateMatrix(); for (const r of h.reins) { p1.set(r.e * 0.3, 1.0, 0.55).applyMatrix4(snail.matrix); p2.set(r.e * 0.24, 1.42, 1.98).applyMatrix4(coach.matrix); stick(r.o, p2.x, p2.y, p2.z, p1.x, p1.y, p1.z, 0.022); } p1.set(0, 0.62, -1.15).applyMatrix4(snail.matrix); p2.set(0, 0.68, 1.6).applyMatrix4(coach.matrix); stick(h.pole, p2.x, p2.y, p2.z, p1.x, p1.y, p1.z, 0.05);
    if (h.v > 4 && Math.random() < 0.7) { emit(1, coach.position.x, 0.2, coach.position.z, FX.dust, 1.6); emit(1, snail.position.x, 0.2, snail.position.z, FX.star, 2); }
  }
  let mole = 0;
  function pat(p) { // a toadstool springs up where you touch the ground
    snd('hh_ground', p, 0.8); emit(10, p.x, p.y + 0.1, p.z, FX.magic); const m = SPROUTS[mole++ % SPROUTS.length]; m.t = 0; m.n.position.copy(p); m.n.visible = true;
  }
  function stepSprouts(dt) { for (const m of SPROUTS) { if (!m.n.visible) continue; m.t += dt; const k = pop(m.t / 0.6) * (1 - ss(5, 5.5, m.t)); if (m.t > 5.6) { m.n.visible = false; continue; } m.n.scale.setScalar(Math.max(1.5 * k, TINY)); m.n.rotation.z = 0.12 * Math.sin(m.t * 5) * Math.exp(-m.t); } }

  // ================================================================ TAPS: invisible boxes, then whoever is nearest on screen
  const items = [], ghostBox = new THREE.MeshBasicMaterial(); mats.push(ghostBox);
  const solid = (name, act, w, h, d, x, y, z, yaw = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), ghostBox); m.visible = false; m.position.set(x, y, z); m.rotation.y = yaw; m.userData.item = { name, act }; group.add(m); items.push(m); return m; };
  const [hx, hy, hz] = HOUSE;
  solid('hh_house', atchoo, 7.8, 8.4, 4.8, hx, hy + 4.2, hz); solid('hh_house', atchoo, 3.2, 12, 3.2, hx - 4.2, hy + 6, hz + 1.3); solid('hh_house', atchoo, 2.8, 6.4, 2.8, hx + 4.6, hy + 3.2, hz + 0.9); solid('hh_house', atchoo, 2.4, 4, 2.6, hx, hy + 7.4, hz + 1.5);
  solid('hh_clock', startBall, 3.6, 7.4, 3.6, hx + 4.4, hy + 10.2, hz + 0.9); solid('hh_door', answer, 2.2, 2.7, 2.4, hx, hy + 1.35, hz + 2.7);
  actors.forEach((a) => { a.n.updateMatrix(); const p = a.n.position; solid('hh_window', () => { a.mad = 3.2; snd('hh_window', V(hx + p.x, hy + p.y + 0.6, hz + p.z), 1, 0.85 + a.w.i * 0.08); emit(4, hx + p.x, hy + p.y + 1, hz + p.z + 0.3, FX.note); }, a.w.w + 0.35, a.w.h + 0.2, 0.5, hx + p.x, hy + p.y + a.w.h / 2, hz + p.z + 0.1); });
  solid('hh_organ', playOrgan, 3.8, 4.4, 2.8, ORGAN[0], TOP + 2.1, ORGAN[1] - 0.9); solid('hh_band', jam, 6, 3.2, 5.6, BAND[0], 1.6, BAND[1], BYAW); solid('hh_cauldron', stir, 2.7, 2.7, 2.7, POT.x, 1.35, POT.z);
  for (const p of choir) solid('hh_pumpkins', () => sing(p.i), 1.2 * p.k, 1.1 * p.k + p.y, 1.2 * p.k, p.x, (1.1 * p.k + p.y) / 2, p.z);
  solid('hh_gate', creak, 4.3, 3.9, 0.9, GX, 1.95, GZ); for (const s of stones) solid('hh_grave', () => knock(s), s.w + 0.25, s.h + 0.35, 0.7, s.x, s.n.position.y + s.h / 2, s.z, s.n.rotation.y);
  solid('hh_maze', shuffleMaze, 7, 1.9, 7, MAZE[0], 0.95, MAZE[1]); solid('hh_tree', () => shake(false), 2.6, 7.2, 2.2, TREE_L[0] - 0.3, 3.6, TREE_L[1]); solid('hh_tree', () => shake(true), 2.6, 8.6, 2.4, TREE_R[0], 4.3, TREE_R[1]); solid('hh_bats', flap, 5.2, 1.8, 2.4, TREE_R[0] - 3.0, 6.2, TREE_R[1] + 1.2, 0.33);
  solid('hh_gramps', snore, 2.3, 3.0, 2.3, CHAIR[0], TOP + 1.5, CHAIR[1]);
  lampSpots.forEach((p, i) => solid('hh_lantern', () => lampSong(i), 0.95, 2.9, 0.8, p.x - (LANTERNS[i][2] ? 0.35 : -0.35), p.y - 0.9, p.z));
  // everyone who moves: [name, what to do, where, how far above that, reach in metres]
  const movers = [['hh_flora', sneeze, flora.root.position, 1.0, 1.05], ['hh_pip', scare, pip.root.position, 0.8, 1.0], ['hh_shady', lampTap, shady.root.position, 1.1, 1.0], ['hh_witch', crash, witch.root.position, 0.5, 1.5], ['hh_armour', rattle, knight.root.position, 1.3, 1.1], ['hh_cat', yowl, cat.root.position, 0.6, 0.85], ['hh_spider', yoyo, spider.root.position, 0, 1.05],
    ['hh_coach', turbo, snail.position, 1.1, 1.5], ['hh_coach', turbo, coach.position, 1.6, 1.7], ['hh_organ', playOrgan, maestro.root.position, 1.2, 0.9], ['hh_gramps', snore, chair.position, 1.6, 1.2], ...bats.map((b) => ['hh_bats', flap, b.n.position, 0, 0.8])];
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), sp = V();
  const px2 = (p, up, px, py) => { sp.set(p.x, p.y + up, p.z).project(camera); return sp.z > 1 ? 1e9 : Math.hypot((sp.x + 1) / 2 * window.innerWidth - px, (1 - sp.y) / 2 * window.innerHeight - py); };
  function tap(px, py) {
    group.updateMatrixWorld(true); ray.setFromCamera(ndc.set((px / window.innerWidth) * 2 - 1, 1 - (py / window.innerHeight) * 2), camera);
    const hit = ray.intersectObjects(items, false)[0], reach = hit ? hit.distance : 1e9, unit = window.innerHeight / 2 / Math.tan(camera.fov * Math.PI / 360);
    let best = 1, act = null, name = '';
    for (const [n, fn, p, up, r] of movers) { const d = camera.position.distanceTo(p); if (d > reach + 1.6) continue; const s = px2(p, up, px, py) / Math.max(r * unit / d, hit ? 24 : 36); if (s < best) { best = s; act = fn; name = n; } }
    if (!act && hit) ({ name, act } = hit.object.userData.item);
    if (!act && sunDisc.visible && px2(sunDisc.position, 0, px, py) < 84) { name = 'sun'; act = cycleTime; }
    if (!act) { // walk along the ray until it meets the ground
      const o = ray.ray.origin, d = ray.ray.direction; for (let s = 6; s < 60; s += 0.4) { const x = o.x + d.x * s, y = o.y + d.y * s, z = o.z + d.z * s; if (Math.hypot(x, z + 5) < 24 && y <= heightAt(x, z)) { const p = V(x, heightAt(x, z), z); name = 'hh_ground'; act = () => pat(p); break; } }
    }
    if (act) act();
    return name;
  }

  // ================================================================ EVERY FRAME
  const PEEK = [() => { mum.t < 0 && answer(); }, creak, () => knock(stones[Math.floor(Math.random() * stones.length)]), () => { actors[Math.floor(Math.random() * 6)].mad = 2.4; }, yoyo, () => sing(Math.floor(Math.random() * 5)), sneeze, lampTap, stir, scare];
  let quietT = 9, peekN = 3, leafT = 0;
  function stepIdle(dt) { // something small happens by itself every so often, at a murmur
    if (ball.on || sched.busy() || (quietT -= dt) > 0) return; quietT = 9 + Math.random() * 7; amp = 0.35; PEEK[peekN++ * 7 % PEEK.length](); amp = 1;
  }
  const lampC = new THREE.Color(); let lampI = 1, beamI = 0;
  function stepLamps(dt, t) {
    lampT = Math.max(lampT - dt, 0); const p = ball.on ? clamp01((ball.t - 1) * 0.6) : Math.min(lampT, 1); lampC.set(PARTY[mod(Math.floor(t * (ball.on ? 1 / BEAT : 4)), 6)]);
    lampMat.color.setScalar(lampI * (1 + 0.05 * Math.sin(t * 7.3) * Math.sin(t * 3.1))).lerp(lampC, p * 0.8); airMat.color.setScalar(beamI).lerp(lampC.multiplyScalar(0.4 + 0.7 * beamI), p * 0.7); airMesh.visible = beamI > 0.02 || p > 0.01;
    const on = lampOn * (0.9 + 0.1 * Math.sin(t * 13)); shady.bulb.scale.setScalar(Math.max(0.3 * on, TINY)); if (lampOn !== shady.was) { shady.was = lampOn; tint(shady.lampC, C(lampOn ? '#ffd27a' : '#e8a04c')); }
  }
  let settled = 0;
  function update(dt, t) {
    clock = t; sched.update(dt);
    stepBall(dt, t); stepHouse(dt, t); stepWindows(dt, t); stepGhosts(dt, t); stepOrgan(dt, t); stepChoir(dt, t); stepPot(dt, t); stepWitch(dt, t); stepKnight(dt, t); stepCat(dt, t); stepSpider(dt, t); stepBats(dt, t); stepGate(dt, t); stepBand(dt, t); stepDoor(dt, t); stepStones(dt); stepCoach(dt, t); stepSprouts(dt); stepLamps(dt, t); stepIdle(dt);
    walk(stage); flushParts();
    for (const s of letters) letterStone(s); letters.length = 0; words.put(words.N - 2, sign.matrixWorld, 1.2, 0.465, -0.52, 0.055);
    if (settled < 2 && ++settled === 2) { for (const s of stones) { letterStone(s); s.n.sleep = true; } words.put(words.N - 1, arrow.matrixWorld, 0.66, 0.27, 0, 0.055); for (const h of hedges) h.n.sleep = true; arrow.sleep = true; }
    for (const h of hedges) if (h.doze && --h.doze === 0) h.n.sleep = true;
    mist.rotation.y = t * 0.016; mist.position.y = 0.2 + 0.1 * Math.sin(t * 0.4);
    leafT -= dt; if (leafT < 0) { leafT = isDay() ? 0.4 : mode === 'sunset' ? 0.5 : 0.8; if (mode === 'night') emit(1, (Math.random() - 0.5) * 26, 0.8 + Math.random() * 1.6, 2 + Math.random() * 9, FX.wisp); else { const r = Math.random(); emit(1, r < 0.4 ? TREE_L[0] : r < 0.7 ? TREE_R[0] : (Math.random() - 0.5) * 24, 6.4, r < 0.4 ? TREE_L[1] : r < 0.7 ? TREE_R[1] : 1 + Math.random() * 8, FX.leaf); } }
    clouds.rotation.y = t * 0.003; stepParticles(dt); talk.step(dt);
  }
  ledge(1, knight.root.position); knight.root.position.y = STEP; orbit(witch.ph, witch.root.position); for (const g of roamers) g.root.position.copy(g.goal); update(0, 0);

  const discWas = sunDisc.scale.x; let veil = 0;
  return {
    group, presets: PRESETS,
    camera: { pos: [1.5, 11.0, 28.6], target: [0, 4.95, -4], minDistance: 12, maxDistance: 38, maxPolarAngle: Math.PI / 2 - 0.07 },
    fog: { near: 48, far: 235, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['hh_day', 'hh_night'],
    joins: ['hh_clock', 'hh_house', 'hh_door', 'hh_window', 'hh_organ', 'hh_band', 'hh_pumpkins', 'hh_cauldron', 'hh_witch', 'hh_armour', 'hh_cat', 'hh_spider', 'hh_bats', 'hh_gate', 'hh_grave', 'hh_maze', 'hh_coach', 'hh_flora', 'hh_pip', 'hh_shady', 'hh_gramps', 'hh_lantern', 'hh_tree', 'hh_ground', 'sun'],
    update, tap,
    onLighting(cur) {
      const n = cur.nums, c = cur.colors;
      mat.color.setRGB(n.matR, n.matG, n.matB); groundMat.color.copy(c.earth).multiplyScalar(lerp(1, 1.45, clamp01(n.stars * 1.6 - 0.6))); farMat.color.copy(c.farC); cloudMat.color.copy(c.cloud); cloudMat.emissive.copy(c.cloud).multiplyScalar(0.3);
      ghostMat.emissive.copy(c.ghost); mistMat.color.copy(c.mist); mistMat.opacity = n.mistA; glassMat.color.copy(c.pane); words.m.color.setScalar(Math.min(n.sign, 1.2));
      lampI = n.lamp; beamI = n.beam; dim = lerp(1, 0.66, clamp01(n.stars)); sunDisc.scale.setScalar(discWas * lerp(lerp(1.15, 2.1, clamp01(n.beam * 2.5)), 2.5, clamp01(n.stars)));
      // when the big disc drifts behind the white clock, a passing cloud seems to dim it
      sp.copy(sunDisc.position).project(camera); const under = sp.z < 1 && sp.x < -0.22 && sp.x > -1.2 && sp.y > 0.45 && sp.y < 1.3 ? 1 : 0; veil += (under - veil) * 0.06; sunDisc.material.color.lerp(c.horizon, 0.7 * veil);
    },
    onTime(name) { mode = name; audio.setBeds([name === 'day' ? 'hh_day' : 'hh_night']); },
    busy: () => sched.busy() || ball.on || band.t >= 0 || witch.mode > 0 || haul.boost > 0 || knight.panic > 0,
    debug: { ball, band, witch, knight, cat, spider, haul, sched, items, movers, stones, choir, actors, batches, organ, chair, flora, pip, shady, lost, stage, heightAt, quiet: () => { quietT = 1e9; }, actions: { startBall, atchoo, answer, playOrgan, jam, sing, stir, crash, rattle, yowl, yoyo, flap, creak, knock, shuffleMaze, turbo, sneeze, scare, lampTap, snore, lampSong, shake, pat } },
    dispose() {
      sunDisc.scale.setScalar(discWas);
      disposeObject(group); talk.free(); words.tex.dispose(); words.m.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

// ================================================================== SOUNDS (all tunes written for this scene)
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const reps = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
const plink = (s, at, n, vol = 0.4, dur = 0.4) => { s.tone({ at, dur, type: 'triangle', f: hz(n), vol, attack: 0.002 }); s.tone({ at, dur: dur * 0.4, f: hz(n) * 3, vol: vol * 0.2, attack: 0.001 }); };
const reed = (s, at, n, dur, vol = 0.3, low = 1800) => { for (const [m, v] of [[1, 1], [2, 0.5], [3, 0.22]]) s.tone({ at, dur, type: 'triangle', f: hz(n) * m, vol: vol * v, env: [[0.03, 1], [Math.max(dur - 0.05, 0.04), 0.85], [dur, 0]] }); s.tone({ at, dur, type: 'sawtooth', f: hz(n), low, vol: vol * 0.25, env: [[0.03, 1], [Math.max(dur - 0.05, 0.04), 0.8], [dur, 0]] }); };
const thump = (s, at, f = 120, vol = 0.9) => { s.tone({ at, dur: 0.24, f: [[0, f], [0.2, f * 0.4]], vol, attack: 0.002 }); s.noise({ at, dur: 0.1, type: 'lowpass', f: 900, vol: vol * 0.4, attack: 0.002 }); };
const tock = (s, at, f = 900, vol = 0.5) => { s.tone({ at, dur: 0.07, f: [[0, f], [0.05, f * 0.75]], vol, attack: 0.001 }); s.noise({ at, dur: 0.03, f: f * 2, q: 3, vol: vol * 0.5, attack: 0.001 }); };
const bong = (s, at, f, vol, dur) => [[1, 1], [2.02, 0.5], [2.74, 0.35], [4.1, 0.15]].forEach(([m, v]) => s.tone({ at, dur: dur / Math.sqrt(m), f: f * m, vol: vol * v, attack: 0.003 }));
const ooh = (s, at, n, dur, vol = 0.4) => { s.tone({ at, dur, type: 'triangle', f: [[0, hz(n) * 0.94], [0.08, hz(n)]], vib: [5.2, hz(n) * 0.012], vol, env: [[0.07, 1], [dur * 0.75, 0.8], [dur, 0]] }); s.tone({ at, dur, f: [[0, hz(n) * 1.88], [0.08, hz(n) * 2]], vib: [5.2, hz(n) * 0.024], vol: vol * 0.35, env: [[0.1, 1], [dur * 0.7, 0.6], [dur, 0]] }); s.noise({ at, dur: dur * 0.6, f: hz(n) * 2, q: 6, vol: vol * 0.16, attack: 0.05 }); };
const yelp = (s, at, dur, a, b, c, vol, type = 'triangle', low = 2200) => s.tone({ at, dur, type, low, f: [[0, a], [dur * 0.4, b], [dur, c]], vib: [7, a * 0.02], vol, env: [[0.03, 1], [dur * 0.7, 0.8], [dur, 0]] });
const NOTES = [52, 60, 67, 48, 64]; // the pumpkins, left to right along the front and then the back
const SOUNDS = {
  // backgrounds: wind in dry leaves and a far-off crow; at night a soft hooting wind, an owl and crickets
  hh_day: [17, 0.085, 0, (s) => {
    s.noise({ dur: 17, type: 'lowpass', f: 420, vol: 0.4, env: [[0, 1], [17, 1]] }); [[0.5, 5.5], [6.5, 5], [11.4, 5]].forEach(([at, d]) => s.noise({ at, dur: d, f: [[0, 900], [d * 0.5, 2600], [d, 1100]], q: 0.6, vol: 0.35, env: [[d * 0.45, 1], [d, 0]], flutter: [7, 0.3] }));
    [3.2, 3.75, 12.1].forEach((at) => s.tone({ at, dur: 0.3, type: 'sawtooth', f: [[0, 640], [0.1, 720], [0.28, 520]], low: 1500, vib: [38, 40], vol: 0.12, env: [[0.03, 1], [0.2, 0.7], [0.3, 0]] })); [8.4, 8.62, 9.2].forEach((at, i) => s.tone({ at, dur: 0.1, f: [[0, 2600 + i * 200], [0.08, 3300]], vol: 0.12 }));
  }],
  hh_night: [17, 0.075, 0, (s) => {
    s.noise({ dur: 17, type: 'lowpass', f: 360, vol: 0.35, env: [[0, 1], [17, 1]] }); [[1, 6], [8.5, 6.5]].forEach(([at, d]) => s.noise({ at, dur: d, f: [[0, 380], [d * 0.45, 620], [d, 400]], q: 9, vol: 0.7, env: [[d * 0.4, 1], [d, 0]] }));
    [[5.2, 0.22], [5.55, 0.2], [5.85, 0.5], [13.6, 0.22], [13.95, 0.5]].forEach(([at, d]) => s.tone({ at, dur: d, f: [[0, 370], [d, 345]], vol: 0.4, env: [[0.05, 1], [d * 0.7, 0.8], [d, 0]] })); for (let at = 0.3; at < 16; at += 1.05) reps(3, (i) => s.tone({ at: at + i * 0.055, dur: 0.035, f: 4100, vol: 0.12 }));
  }],
  // the midnight ball: twelve quick chimes, then sixteen bars of a waltz in D minor and a big finish
  hh_ball: [BALL_LEN + 0.4, 0.6, 0, (s) => {
    reps(12, (i) => bong(s, i * 0.25, i % 2 ? 294 : 330, 0.42, 1.3)); const T = BEAT, at = (b) => INTRO + b * T;
    const bass = [38, 45, 43, 45, 38, 46, 45, 45, 41, 48, 43, 38, 46, 43, 45, 38], ch = [[62, 65, 69], [62, 65, 69], [62, 67, 70], [61, 64, 69], [62, 65, 69], [62, 65, 70], [61, 64, 67], [61, 64, 69], [60, 65, 69], [60, 64, 67], [62, 67, 70], [62, 65, 69], [62, 65, 70], [62, 67, 70], [61, 64, 67], [62, 65, 69]];
    bass.forEach((n, i) => { s.tone({ at: at(i * 3), dur: 0.5, type: 'triangle', f: hz(n), vol: 0.75 }); thump(s, at(i * 3), 95, 0.35); for (const b of [1, 2]) { for (const c of ch[i]) s.tone({ at: at(i * 3 + b), dur: 0.2, type: 'triangle', f: hz(c), vol: 0.15 }); s.noise({ at: at(i * 3 + b), dur: 0.05, type: 'highpass', f: 5000, vol: 0.09, attack: 0.001 }); } });
    const mel = [[0, 74, 1.5], [1.5, 77, 0.5], [2, 76, 1], [3, 74, 1], [4, 69, 2], [6, 70, 1.5], [7.5, 74, 0.5], [8, 79, 1], [9, 76, 1], [10, 73, 2], [12, 77, 1.5], [13.5, 81, 0.5], [14, 79, 1], [15, 77, 1], [16, 74, 2], [18, 76, 1], [19, 77, 1], [20, 76, 1], [21, 73, 1], [22, 69, 2],
      [24, 81, 1.5], [25.5, 79, 0.5], [26, 77, 1], [27, 79, 1], [28, 76, 1], [29, 72, 1], [30, 82, 1.5], [31.5, 81, 0.5], [32, 79, 1], [33, 77, 1], [34, 74, 2], [36, 74, 1], [37, 77, 1], [38, 82, 1], [39, 81, 1], [40, 79, 1], [41, 76, 1], [42, 74, 1], [43, 77, 1], [44, 73, 1], [45, 74, 2.8]];
    mel.forEach(([b, n, d]) => { reed(s, at(b), n, d * T * 0.94, 0.27); if (b >= 24) plink(s, at(b), n + 12, 0.16, 0.5); }); reps(16, (i) => { if (i % 2) [86, 89, 93].forEach((n, k) => plink(s, at(i * 3 + 1 + k * 0.5), n, 0.07, 0.3)); });
    [38, 50, 62, 66, 69, 74, 78].forEach((n) => reed(s, at(48) + 0.1, n, 1.5, 0.15)); reps(8, (i) => plink(s, at(48) + 0.1 + i * 0.07, [74, 78, 81, 86, 90, 93, 98, 102][i], 0.2, 0.7));
  }],
  // the band: a loping rag for bass, pans, horn and banjo, with a last chord that is too loud
  hh_band: [7, 0.55, 0, (s) => {
    const T = 0.26; reps(23, (i) => { const n = [43, 50, 43, 50, 48, 55, 48, 55, 43, 50, 46, 47, 48, 55, 48, 51, 50, 57, 50, 54, 43, 47, 50][i]; s.tone({ at: i * T, dur: 0.22, type: 'triangle', f: hz(n), vol: 0.75 }); if (i % 2) for (const c of [55, 59, 62]) plink(s, i * T + 0.01, c + (i > 3 && i < 8 ? 5 : i > 15 && i < 20 ? 7 : 0), 0.14, 0.16); tock(s, i * T, i % 2 ? 1100 : 620, 0.3); if (i % 2) tock(s, (i + 0.55) * T, 1500, 0.16); });
    [[0.5, 67], [1, 71], [1.5, 74], [2.5, 76], [3, 74], [4, 72], [4.5, 76], [5.5, 79], [6.5, 76], [7, 72], [8.5, 71], [9, 74], [9.5, 79], [10.5, 82], [11, 83], [12, 79], [12.5, 76], [13.5, 72], [14.5, 75], [15.5, 76], [16, 78], [16.5, 81], [17.5, 78], [18, 74], [19, 72], [20, 71], [20.5, 74], [21, 79], [22, 86]].forEach(([b, n], i) => { if (i % 5 === 4) reed(s, b * T, n, 0.34, 0.22, 2600); else reed(s, b * T, n, 0.16, 0.24, 2600); });
    [43, 55, 59, 62, 67, 71, 74, 79].forEach((n) => reed(s, 23 * T, n, 0.8, 0.13, 2400)); thump(s, 23 * T, 140, 0.8); s.noise({ at: 23 * T, dur: 0.7, type: 'highpass', f: 4200, vol: 0.3, attack: 0.001 });
  }],
  hh_bones: [1.7, 0.55, 0.05, (s) => reps(34, (i, r) => tock(s, 0.02 + r * r * 1.4, 480 + Math.random() * 1100, 0.6 * (1.1 - r * 0.7)))],
  hh_mend: [1.6, 0.5, 0.02, (s) => { reps(26, (i) => tock(s, i * 0.05, 520 + i * 42, 0.5)); s.tone({ at: 0.2, dur: 1.1, f: [[0, 240], [1.05, 900]], vol: 0.25, vib: [13, 30], env: [[0.2, 1], [1, 0.8], [1.1, 0]] }); }],
  // the organ: a stately start that cannot help turning into a jig
  hh_organ: [5.6, 0.55, 0, (s) => {
    [[0, [38, 62, 65, 69], 0.8], [0.84, [43, 62, 67, 71], 0.8]].forEach(([at, ns, d]) => ns.forEach((n) => reed(s, at, n, d, 0.26, 1400))); [74, 77, 81, 79, 77, 74, 76, 72, 74, 78, 81, 86, 84, 81].forEach((n, i) => { reed(s, 1.72 + i * 0.19, n, 0.16, 0.28, 2400); if (i % 2 === 0) reed(s, 1.72 + i * 0.19, [50, 57, 48, 55, 50, 57, 45][i / 2], 0.15, 0.24, 1200); });
    [50, 62, 66, 69, 74].forEach((n) => reed(s, 4.42, n, 0.5, 0.2)); s.tone({ at: 4.5, dur: 0.4, f: [[0, 180], [0.3, 950]], vol: 0.6 }); s.noise({ at: 4.5, dur: 0.6, f: [[0, 600], [0.5, 2400]], q: 1, vol: 0.4 });
  }],
  hh_choir: [6.2, 0.55, 0, (s) => { [[48, 60, 64, 67], [53, 60, 65, 69], [55, 62, 67, 71], [48, 64, 67, 72], [45, 60, 64, 69], [53, 60, 65, 69], [43, 62, 65, 71], [48, 64, 67, 72]].forEach((c, i) => c.forEach((n, j) => ooh(s, i * 0.72 + j * 0.012, n, i === 7 ? 1.05 : 0.64, j === 3 ? 0.4 : 0.26))); }],
  ...Object.fromEntries(NOTES.map((n, i) => ['hh_ooh' + i, [1.5, 0.42, 0, (s) => ooh(s, 0, n, 1.4, 0.8)]])),
  hh_frogs: [3.6, 0.5, 0.03, (s) => { reps(14, (i, r) => { const f = 220 + r * 420; s.tone({ at: r * 1.2, dur: 0.1, f: [[0, f], [0.09, f * 2]], vol: 0.3 }); }); [0.55, 1.05, 1.55, 2.2, 2.6, 3.0].forEach((at, i) => s.tone({ at, dur: 0.2, type: 'sawtooth', f: [[0, 190 + i * 22], [0.08, 270 + i * 24], [0.19, 200 + i * 20]], low: 900, vib: [44, 40], vol: 0.45 })); }],
  hh_croak: [0.5, 0.4, 0.08, (s) => [0, 0.2].forEach((at) => s.tone({ at, dur: 0.18, type: 'sawtooth', f: [[0, 230], [0.08, 320], [0.17, 220]], low: 1000, vib: [46, 40], vol: 0.6 }))],
  hh_bubble: [3.2, 0.45, 0.02, (s) => { s.tone({ dur: 1.4, f: [[0, 110], [1.3, 420]], vib: [8, 22], vol: 0.6, env: [[0.3, 1], [1.2, 0.8], [1.4, 0]] }); reps(12, (i, r) => s.tone({ at: 0.1 + r * 1.3, dur: 0.1, f: [[0, 260 + r * 300], [0.09, 900]], vol: 0.3 })); [72, 76, 79, 83].forEach((n, i) => s.tone({ at: 1.4 + i * 0.28, dur: 0.8, f: hz(n), vib: [5, 6], vol: 0.22, attack: 0.12 })); }],
  hh_burp: [2.2, 0.55, 0.03, (s) => { s.tone({ at: 0.4, dur: 1.2, type: 'sawtooth', f: [[0, 95], [0.3, 140], [0.8, 82], [1.15, 120]], low: 560, vib: [24, 18], vol: 0.8, env: [[0.06, 1], [0.95, 0.85], [1.2, 0]] }); s.noise({ at: 0.4, dur: 1.2, f: 380, q: 1, vol: 0.4, env: [[0.1, 1], [1.2, 0]], flutter: [24, 0.7] }); reps(10, (i, r) => s.tone({ at: r * 1.9, dur: 0.09, f: [[0, 300 + r * 200], [0.08, 800]], vol: 0.3 })); }],
  hh_pop: [0.6, 0.5, 0.06, (s) => { s.tone({ dur: 0.1, f: [[0, 420], [0.08, 1500]], vol: 0.9, attack: 0.001 }); [84, 88, 91].forEach((n, i) => plink(s, 0.08 + i * 0.05, n, 0.25, 0.35)); }],
  hh_witch: [2.2, 0.5, 0.02, (s) => { yelp(s, 0, 0.5, 620, 980, 700, 0.35); s.tone({ at: 0.3, dur: 1.8, f: [[0, 1400], [0.5, 900], [0.9, 1300], [1.75, 300]], vib: [9, 60], vol: 0.4, env: [[0.1, 0.8], [1.6, 1], [1.8, 0]] }); reps(7, (i) => s.noise({ at: 0.1 + i * 0.13, dur: 0.07, f: 500, q: 1, vol: 0.5, attack: 0.004 })); }],
  hh_splosh: [2.6, 0.6, 0.05, (s) => { s.noise({ dur: 0.7, f: [[0, 1800], [0.6, 450]], q: 0.6, vol: 0.9 }); s.tone({ dur: 0.3, f: [[0, 260], [0.25, 80]], vol: 0.8 }); reps(20, (i, r) => { const f = 180 + Math.random() * 420; s.tone({ at: 0.3 + r * 2, dur: 0.1, f: [[0, f], [0.09, f * 1.9]], vol: 0.35 }); }); }],
  hh_clank: [4.4, 0.45, 0.03, (s) => { [1900, 2300, 2100].forEach((f, i) => yelp(s, 0.1 + i * 0.16, 0.12, f, f * 1.25, f, 0.3)); reps(20, (i) => { const at = 1.55 + i * 0.135; [1, 2.4, 3.9].forEach((m, j) => s.tone({ at, dur: 0.12 / (j + 1), f: (i % 2 ? 470 : 390) * m, vol: 0.35 / (j + 1), attack: 0.001 })); }); }],
  hh_cat: [1.6, 0.42, 0.04, (s) => { s.tone({ dur: 0.7, type: 'sawtooth', f: [[0, 420], [0.18, 900], [0.42, 760], [0.68, 480]], low: 2000, vib: [12, 26], vol: 0.6, env: [[0.05, 1], [0.5, 0.8], [0.7, 0]] }); s.noise({ at: 0.72, dur: 0.6, type: 'highpass', f: 3000, vol: 0.3, env: [[0.05, 1], [0.6, 0]] }); }],
  hh_spider: [2.6, 0.42, 0.02, (s) => { s.tone({ dur: 0.65, f: [[0, 1300], [0.6, 260]], vol: 0.5 }); s.tone({ at: 0.68, dur: 0.6, f: [[0, 220], [0.15, 760], [0.55, 420]], vib: [16, 60], vol: 0.6 }); s.tone({ at: 1.3, dur: 0.4, f: [[0, 760], [0.38, 320]], vol: 0.4 }); s.tone({ at: 1.75, dur: 0.6, f: [[0, 300], [0.15, 620], [0.55, 500]], vib: [14, 40], vol: 0.45 }); reps(8, (i) => tock(s, 0.2 + i * 0.27, 2200, 0.12)); }],
  hh_bats: [2.4, 0.38, 0.05, (s) => { reps(24, (i, r) => s.noise({ at: i * 0.085 + r * 0.03, dur: 0.05, f: 800 + (i % 3) * 200, q: 1.2, vol: 0.5, attack: 0.008 })); reps(12, (i, r) => { const f = 2600 + Math.random() * 1200; s.tone({ at: r * 1.9, dur: 0.07, f: [[0, f], [0.03, f * 1.2], [0.06, f]], vol: 0.2 }); }); }],
  hh_gate: [3.0, 0.42, 0.04, (s) => { s.tone({ dur: 2.1, type: 'sawtooth', f: [[0, 190], [0.5, 330], [1.1, 260], [1.6, 520], [2.05, 420]], low: 1700, vib: [23, 24], vol: 0.4, env: [[0.2, 0.7], [1.6, 1], [2.1, 0]] }); s.noise({ dur: 2.0, f: [[0, 700], [1.8, 1700]], q: 5, vol: 0.3, env: [[0.3, 1], [2, 0]], flutter: [19, 0.7] }); reps(2, (i) => s.noise({ at: 0.9 + i * 0.75, dur: 0.6, type: 'lowpass', f: 700, vol: 0.6, env: [[0.05, 1], [0.6, 0]], flutter: [30, 0.9] })); }],
  hh_stone: [0.8, 0.5, 0.08, (s) => { s.noise({ dur: 0.4, f: [[0, 260], [0.3, 480]], q: 1.6, vol: 0.7, flutter: [17, 0.5] }); thump(s, 0.3, 110, 0.7); }],
  hh_peep: [1.7, 0.4, 0.04, (s) => { s.tone({ at: 0.12, dur: 0.3, f: [[0, 300], [0.26, 1000]], vol: 0.6 }); [0.55, 0.8, 1.02].forEach((at, i) => yelp(s, at, 0.18, 760 + i * 90, 980 + i * 90, 820 + i * 90, 0.35)); }],
  hh_maze: [3.6, 0.5, 0.02, (s) => { reps(16, (i) => s.noise({ at: i * 0.19, dur: 0.2, f: 1600 + (i % 4) * 500, q: 0.8, vol: 0.5, attack: 0.04 })); [55, 58, 62, 58, 63, 62, 58, 55, 54, 55].forEach((n, i) => plink(s, 0.2 + i * 0.3, n + 12, 0.45, 0.35)); }],
  hh_coach: [4.4, 0.5, 0.01, (s) => { [523, 659, 784].forEach((f, i) => s.tone({ at: i * 0.13, dur: 0.16, type: 'sawtooth', f, low: 1900, vol: 0.3 })); s.tone({ at: 0.6, dur: 3.5, type: 'triangle', f: [[0, 90], [1.2, 330], [2.4, 340], [3.4, 100]], vib: [15, 14], vol: 0.5, env: [[0.4, 1], [2.6, 0.9], [3.5, 0]] }); reps(18, (i) => tock(s, 0.8 + i * 0.15, i % 3 ? 420 : 640, 0.4)); yelp(s, 1.0, 1.1, 380, 720, 560, 0.3); }],
  hh_sneeze: [2.4, 0.5, 0.02, (s) => { yelp(s, 0, 0.5, 480, 620, 700, 0.3); yelp(s, 0.65, 0.6, 560, 780, 900, 0.35); s.noise({ at: 1.4, dur: 0.5, f: [[0, 3200], [0.4, 900]], q: 0.6, vol: 0.9, attack: 0.005 }); yelp(s, 1.4, 0.5, 900, 640, 380, 0.4); }],
  hh_boo: [3.0, 0.5, 0.02, (s) => { s.tone({ at: 0.05, dur: 1.4, type: 'sawtooth', f: [[0, 130], [0.4, 210], [1.35, 110]], low: 700, vib: [11, 14], vol: 0.6, env: [[0.1, 1], [1.1, 0.9], [1.4, 0]] }); s.tone({ at: 1.5, dur: 0.85, f: [[0, 1100], [0.8, 260]], vib: [28, 90], vol: 0.45, env: [[0.03, 1], [0.7, 0.6], [0.85, 0]] }); yelp(s, 2.45, 0.2, 1300, 1700, 1400, 0.35); }],
  hh_lamp: [1.0, 0.45, 0.02, (s) => { tock(s, 0, 1700, 0.8); tock(s, 0.09, 1200, 0.5); [79, 83, 86].forEach((n, i) => plink(s, 0.2 + i * 0.09, n, 0.35, 0.5)); }],
  hh_snore: [5.6, 0.5, 0.01, (s) => { s.tone({ dur: 1.7, type: 'sawtooth', f: [[0, 65], [1.6, 120]], low: 420, vib: [19, 16], vol: 0.8, env: [[0.8, 0.8], [1.6, 1], [1.7, 0]] }); s.noise({ dur: 1.7, f: [[0, 300], [1.6, 620]], q: 1.4, vol: 0.5, env: [[1.5, 1], [1.7, 0]], flutter: [19, 0.8] }); s.tone({ at: 1.9, dur: 3.2, type: 'triangle', f: [[0, 900], [0.8, 1200], [1.8, 700], [3.1, 240]], vib: [31, 90], vol: 0.4, env: [[0.05, 1], [2.6, 0.7], [3.2, 0]] }); s.noise({ at: 1.9, dur: 3.1, f: 1500, q: 0.8, vol: 0.25, env: [[0.1, 1], [3.1, 0]], flutter: [27, 0.6] }); }],
  hh_thud: [0.4, 0.5, 0.05, (s) => thump(s, 0, 110, 1)],
  hh_house: [3.4, 0.6, 0, (s) => { s.tone({ dur: 1.6, type: 'sawtooth', f: [[0, 60], [1.5, 170]], low: 420, vib: [6, 6], vol: 0.6, env: [[0.4, 0.7], [1.5, 1], [1.6, 0]] }); reps(8, (i) => tock(s, 0.2 + i * 0.17, 260 + i * 30, 0.35)); s.noise({ at: 1.65, dur: 0.9, type: 'lowpass', f: [[0, 3400], [0.8, 400]], vol: 1, attack: 0.004 }); s.tone({ at: 1.65, dur: 0.6, f: [[0, 260], [0.5, 60]], vol: 0.8 }); reps(9, (i, r) => tock(s, 2.0 + r * 1.1, 500 + r * 500, 0.35)); }],
  hh_door: [1.2, 0.42, 0.03, (s) => { [0, 0.14].forEach((at) => thump(s, at, 190, 0.6)); s.tone({ at: 0.3, dur: 0.8, type: 'sawtooth', f: [[0, 240], [0.4, 420], [0.75, 360]], low: 1500, vib: [21, 18], vol: 0.35, env: [[0.1, 1], [0.7, 0.8], [0.8, 0]] }); }],
  hh_mumble: [1.4, 0.45, 0.04, (s) => [[0, 150], [0.22, 190], [0.45, 165], [0.72, 230]].forEach(([at, f]) => s.tone({ at, dur: 0.24, type: 'sawtooth', f: [[0, f], [0.12, f * 1.25], [0.23, f]], low: 640, vol: 0.55, env: [[0.04, 1], [0.18, 0.8], [0.24, 0]] }))],
  hh_window: [1.6, 0.42, 0.01, (s) => { [0, 3, 7, 10, 12, 10, 7, 12].forEach((k, i) => plink(s, i * 0.15, 62 + k, 0.45, 0.25)); reps(5, (i) => thump(s, i * 0.3, 120, 0.4)); }],
  hh_leaves: [1.3, 0.45, 0.08, (s) => { reps(14, (i) => s.noise({ at: i * 0.07, dur: 0.18, f: 2800 + Math.random() * 2600, q: 0.8, vol: 0.7 * (1 - i / 16), attack: 0.03 })); s.tone({ at: 0.35, dur: 0.7, type: 'sawtooth', f: [[0, 120], [0.3, 165], [0.65, 90]], low: 480, vib: [6, 4], vol: 0.4, env: [[0.1, 1], [0.5, 0.8], [0.7, 0]] }); }],
  hh_lantern: [1.6, 0.4, 0, (s) => [74, 77, 81, 86].forEach((n, i) => bong(s, i * 0.1, hz(n), 0.35, 1.0))],
  hh_ground: [0.9, 0.4, 0.08, (s) => { s.tone({ dur: 0.22, f: [[0, 260], [0.18, 820]], vol: 0.7 }); [79, 84].forEach((n, i) => plink(s, 0.18 + i * 0.09, n, 0.35, 0.4)); }],
};
