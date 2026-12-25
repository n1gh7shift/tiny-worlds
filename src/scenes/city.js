// A toy city on a harbour island. Four blocks round a crossroads: an art-deco tower, a twisting glass
// tower with a helipad, a clock tower and a building site with a crane behind; a theatre, a corner
// cafe, a hotel, brick walk-ups and a park in front. An elevated train crosses the island and leaves
// over a suspension bridge, traffic obeys the lights, boats go round the harbour, and on every shore
// a skyline fades into the haze. The water all round is also what keeps the orbiting camera clear.
//
// Built for a weak GPU: everything that never moves is written straight into a few big meshes (sink()),
// repeats are instanced, the skyline is one textured mesh, and taps test invisible proxy boxes.
//
// Extra preset keys: `win` (how lit the windows are), `lights` (bulbs), `lamp` (light pools and halos),
// `sign` (neon), `warm`/`gain` (tint on the city itself, as if lit by its lamps), `skyWin` (far windows),
// `lampC` (lamp colour), `trainC` (train windows), `water`.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, jitter, mesh, bubble,
  makeParticles, makeScheduler, disposeObject, hold, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#2f8be0', horizon: '#d3ebf7', el: 47, az: 14, sun: '#fff3dc', sunI: 2.35, disc: '#fff7d8',
    hemiSky: '#e2f1ff', hemiGround: '#cfc4b4', hemiI: 1.45, stars: 0, glow: 0.3,
    water: '#3fa9cf', lampC: '#fff1cf', trainC: '#7fb4d6', warm: '#ffffff', gain: 1, skyC: '#ffffff', win: 0, skyWin: 0, lights: 0.9, lamp: 0, sign: 0.92,
  },
  sunset: {
    top: '#4a58b8', horizon: '#ffc08c', el: 21, discEl: 5, az: 84, sun: '#ffb566', sunI: 2.9, disc: '#ffe0a0',
    hemiSky: '#efb4cc', hemiGround: '#a07c98', hemiI: 1.6, stars: 0.1, glow: 0.6,
    water: '#7f8fd0', lampC: '#ffdf9a', trainC: '#ffd591', warm: '#ffffff', gain: 1.08, skyC: '#ffffff', win: 0.88, skyWin: 0.55, lights: 1.05, lamp: 0.42, sign: 1,
  },
  night: {
    top: '#070d33', horizon: '#33418c', el: 42, discEl: 13, az: -28, sun: '#a9bcff', sunI: 1.05, disc: '#f1f4ff',
    hemiSky: '#5a74c8', hemiGround: '#3a3c74', hemiI: 1.75, stars: 1, glow: 0.16,
    water: '#3d6296', lampC: '#ffe3a2', trainC: '#ffe2a0', warm: '#ffe9cf', gain: 1.45, skyC: '#c6d2ff', win: 1, skyWin: 1, lights: 1.25, lamp: 0.8, sign: 1.15,
  },
};

const WATER_Y = -1.15, KERB = 0.14;
const RX = 16, RZ = 12.5;            // ring road centre line (half sizes); the avenue is x = 0, the cross street z = -1
const L_Z = -1, L_Y = 3.6;           // elevated railway
const BLOCKS = { NW: [-14.4, -10.9, -1.6, -2.5], NE: [1.6, -10.9, 14.4, -2.5], SW: [-14.4, 0.5, -1.6, 10.9], SE: [1.6, 0.5, 14.4, 10.9] };
const POND = { x: 8.7, z: 5.5, rx: 2.7, rz: 1.75 };
const PARTY = ['#ff4f6d', '#ffd23c', '#4fe08a', '#4fb4ff', '#c77dff', '#ff9a3c'];
const FACES = [[0, 1, 1, 0], [1, 0, 0, -1], [0, -1, -1, 0], [-1, 0, 0, 1]]; // normal x,z and "right" x,z of a box's four sides

// ------------------------------------------------------------------ geometry builders
const T = (x = 0, y = 0, z = 0, ry = 0) => new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
const memo = {};
const K = (c) => (typeof c === 'string' ? memo[c] || (memo[c] = C(c)) : c);
// Collects triangles for one big mesh. `m` moves whatever is added next.
function sink() {
  const pos = [], col = [], v = new THREE.Vector3();
  const s = { m: null, pos, col };
  const vert = (p, c) => { v.set(p[0], p[1], p[2]); if (s.m) v.applyMatrix4(s.m); pos.push(v.x, v.y, v.z); col.push(c.r, c.g, c.b); };
  s.tri = (a, b, c, k) => { k = K(k); vert(a, k); vert(b, k); vert(c, k); };
  s.quad = (a, b, c, d, k, k2 = k) => { k = K(k); k2 = K(k2); vert(a, k); vert(b, k); vert(c, k2); vert(a, k); vert(c, k2); vert(d, k2); }; // a, b along the bottom, anticlockwise from outside
  // y is the BASE of the box. o.ao darkens the foot of the walls, o.under adds a floor, o.top recolours the roof.
  s.box = (color, w, h, d, x, y, z, o = {}) => {
    const k = K(color), lo = o.ao ? k.clone().multiplyScalar(1 - o.ao) : k, X = w / 2, Z = d / 2, y1 = y + h;
    const A = [x - X, y, z + Z], B = [x + X, y, z + Z], Cc = [x + X, y, z - Z], D = [x - X, y, z - Z], up = (p) => [p[0], y1, p[2]];
    [[A, B], [B, Cc], [Cc, D], [D, A]].forEach(([p, q], i) => { if (i !== o.no) s.quad(p, q, up(q), up(p), lo, k); }); // o.no: the side nobody sees
    s.quad(up(A), up(B), up(Cc), up(D), o.top || k);
    if (o.under) s.quad(D, Cc, B, A, k);
    return s;
  };
  s.geo = (g, m = null) => { // take in a ready coloured geometry
    const p = g.attributes.position, c = g.attributes.color, w = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { w.fromBufferAttribute(p, i); if (m) w.applyMatrix4(m); if (s.m) w.applyMatrix4(s.m); pos.push(w.x, w.y, w.z); col.push(c.getX(i), c.getY(i), c.getZ(i)); }
    return s;
  };
  s.cyl = (color, r1, r0, h, seg, x, y, z, o = {}) => { // y is the base
    const k = K(color), kt = K(o.top || color), at = (r, i, yy) => { const a = ((i + (o.turn || 0)) / seg) * TAU; return [x + Math.sin(a) * r, yy, z + Math.cos(a) * r]; };
    for (let i = 0; i < seg; i++) {
      const kk = o.alt && i % 2 ? K(o.alt) : k;
      if (r1 > 0.001) { s.quad(at(r0, i, y), at(r0, i + 1, y), at(r1, i + 1, y + h), at(r1, i, y + h), kk); if (!o.open) s.tri(at(r1, i, y + h), at(r1, i + 1, y + h), [x, y + h, z], kt); } else s.tri(at(r0, i, y), at(r0, i + 1, y), [x, y + h, z], kk);
    }
    return s;
  };
  s.ball = (color, sx, sy, sz, x, y, z, detail = 0) => s.geo(prep(new THREE.IcosahedronGeometry(1, detail), K(color)).scale(sx, sy, sz).translate(x, y, z));
  s.beam = (color, r, a, b, sides = 4) => { // bar between two points
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return s.geo(prep(new THREE.CylinderGeometry(r, r, len, sides, 1, true).translate(0, len / 2, 0), K(color)), new THREE.Matrix4().compose(new THREE.Vector3(...a), q, new THREE.Vector3(1, 1, 1)));
  };
  // Thin upright band between two points, seen from both sides: a rail or a wire for 4 triangles
  s.strap = (color, h, a, b) => { const c = [b[0], b[1] + h, b[2]], d = [a[0], a[1] + h, a[2]]; s.quad(a, b, c, d, color); s.quad(b, a, d, c, color); return s; };
  // Flat-topped slab from an outline [[x, z], ...]
  s.slab = (pts, y0, y1, top, side) => {
    const p2 = pts.map(([x, z]) => new THREE.Vector2(x, z)), area = THREE.ShapeUtils.area(p2), list = area < 0 ? pts.slice().reverse() : pts;
    const q2 = list.map(([x, z]) => new THREE.Vector2(x, z));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(q2, [])) {
      const [P, Q, R] = [list[a], list[b], list[c]], flip = (Q[0] - P[0]) * (R[1] - P[1]) - (Q[1] - P[1]) * (R[0] - P[0]) > 0;
      const V = ([x, z]) => [x, y1, z];
      if (flip) s.tri(V(P), V(R), V(Q), top); else s.tri(V(P), V(Q), V(R), top);
    }
    if (side) list.forEach((p, i) => { const q = list[(i + 1) % list.length]; s.quad([q[0], y0, q[1]], [p[0], y0, p[1]], [p[0], y1, p[1]], [q[0], y1, q[1]], side); });
    return s;
  };
  s.done = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  };
  return s;
}
const rrect = (X, Z, r, seg = 5, cx = 0, cz = 0) => { // rounded rectangle, from the south side eastwards
  const out = [];
  [[1, 1, 90], [1, -1, 0], [-1, -1, -90], [-1, 1, -180]].forEach(([sx, sz, a0]) => {
    for (let i = 0; i <= seg; i++) { const a = ((a0 - (i / seg) * 90) * Math.PI) / 180; out.push([cx + sx * (X - r) + Math.cos(a) * r, cz + sz * (Z - r) + Math.sin(a) * r]); }
  });
  return out;
};
const oval = (cx, cz, rx, rz, n = 28) => Array.from({ length: n }, (_, i) => { const a = Math.PI / 2 - (i / n) * TAU; return [cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]; });

// A route sampled every quarter unit, so looking up a place on it is one array read.
function route(pts, closed = true) {
  const src = closed ? [...pts, pts[0]] : pts, cum = [0], STEP = 0.25;
  for (let i = 1; i < src.length; i++) cum.push(cum[i - 1] + Math.hypot(src[i][0] - src[i - 1][0], src[i][1] - src[i - 1][1]));
  const len = cum[cum.length - 1], n = Math.round(len / STEP), xs = [], zs = [];
  for (let i = 0, k = 0; i <= n; i++) { const d = (i / n) * len; while (k < src.length - 2 && cum[k + 1] < d) k++; const f = (d - cum[k]) / (cum[k + 1] - cum[k] || 1); xs.push(lerp(src[k][0], src[k + 1][0], f)); zs.push(lerp(src[k][1], src[k + 1][1], f)); }
  const at = (s, out) => { const u = (closed ? ((s % len) + len) % len : Math.min(Math.max(s, 0), len)) / len * n, i = Math.min(Math.floor(u), n - 1), f = u - i; out.x = lerp(xs[i], xs[i + 1], f); out.z = lerp(zs[i], zs[i + 1], f); return out; };
  return { len, n, xs, zs, at };
}

export function create(ctx) {
  const { camera, controls, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(2027);
  const jit = (c, amt = 0.05) => jitter(K(c), amt, rand);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const wp = new THREE.Vector3(), wq = new THREE.Vector3();
  const sched = makeScheduler();

  // ---------------------------------------------------------- materials (our own, so we may tint them)
  const cityMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, shadowSide: THREE.DoubleSide });
  const landMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const waterMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const movMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const litMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const showMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const bulbMat = new THREE.MeshBasicMaterial();
  const trainMat = new THREE.MeshBasicMaterial({ color: '#7fb4d6' });
  const rayMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const beamMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const inkMat = new THREE.MeshBasicMaterial({ color: '#2a2433', side: THREE.DoubleSide });
  const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // Static scenery is collected here, then built once: S casts shadows, D (detail) does not, G is ground, E glows
  const S = sink(), D = sink(), G = sink(), E = sink();
  const halos = [], haloCol = [], bulbs = []; // bulbs: { x, y, z, r, color, kind, i }
  const halo = (x, y, z, c, k = 1) => { const q = K(c); halos.push(x, y, z); haloCol.push(q.r * k, q.g * k, q.b * k); };
  const bulb = (x, y, z, r, color, kind, i = 0) => { bulbs.push({ x, y, z, r, color: C(color), kind, i }); return bulbs.length - 1; };
  const all = (m, fn) => { for (const s of [S, D, E]) s.m = m; fn(); for (const s of [S, D, E]) s.m = null; };
  // Lamplight on the ground and long reflections on the water are both a soft dot, stretched over a flat quad
  const soft = { pos: [], uv: [], col: [] };
  function glint(x, z, y, ax, az, w, color, k) { // ax, az: half its length as a vector; w: half its width
    const L = Math.hypot(ax, az), bx = (-az / L) * w, bz = (ax / L) * w, c = K(color), P = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const i of [0, 2, 1, 0, 3, 2]) { const [a, b] = P[i]; soft.pos.push(x + ax * a + bx * b, y, z + az * a + bz * b); soft.uv.push((a + 1) / 2, (b + 1) / 2); soft.col.push(c.r * k, c.g * k, c.b * k); }
  }
  const pool = (x, z, r, color, k = 1, y = KERB + 0.05) => glint(x, z, y, r * 1.35, 0, r * 1.35, color, k * 1.75);
  const streak = (x0, z0, x1, z1, w, color, k) => glint((x0 + x1) / 2, (z0 + z1) / 2, WATER_Y + 0.24, (x1 - x0) / 2, (z1 - z0) / 2, w / 2, color, k * 1.6);

  // ---------------------------------------------------------- textures: signs, far windows, soft dot
  const dot = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.3, 'rgba(255,255,255,0.42)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  })();
  const CELLS = { // x, y, w, h in the 1024 square sheet
    hotel: [0, 0, 128, 512], roxy: [128, 0, 128, 448], marquee: [256, 0, 512, 160], marquee2: [256, 160, 512, 160], cafe: [256, 320, 384, 96], cityhall: [640, 320, 384, 64], station: [640, 384, 384, 64],
    pizza: [768, 0, 256, 80], books: [768, 80, 256, 80], records: [768, 160, 256, 80], pier: [768, 240, 256, 80], blimp: [256, 416, 384, 96], clock: [896, 448, 128, 128], helipad: [768, 448, 128, 128],
    ad0: [0, 512, 256, 160], ad1: [256, 512, 256, 160], ad2: [512, 512, 256, 160], ad3: [768, 576, 256, 160],
  };
  const signTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1024;
    const g = cv.getContext('2d');
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineCap = 'round';
    const FONT = '"Segoe UI", Roboto, Arial, sans-serif';
    const cell = (n, fn) => { const [x, y, w, h] = CELLS[n]; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); fn(w, h); g.restore(); };
    const neon = (text, x, y, px, color, max) => { // glowing tube lettering
      g.font = `800 ${px}px ${FONT}`; g.shadowColor = color; g.strokeStyle = color; g.fillStyle = '#fffaf2'; g.lineWidth = px * 0.17;
      g.shadowBlur = px * 0.4; g.strokeText(text, x, y, max); g.strokeText(text, x, y, max); g.shadowBlur = 0; g.fillText(text, x, y, max);
    };
    const tube = (x, y, w, h, color, lw = 6) => { g.shadowColor = color; g.shadowBlur = 14; g.strokeStyle = color; g.lineWidth = lw; g.strokeRect(x, y, w, h); g.strokeRect(x, y, w, h); g.shadowBlur = 0; g.strokeStyle = '#ffffff'; g.lineWidth = lw * 0.3; g.strokeRect(x, y, w, h); };
    const plain = (text, w, h, px, fg, bg, edge) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); if (edge) { g.strokeStyle = edge; g.lineWidth = 6; g.strokeRect(7, 7, w - 14, h - 14); } g.fillStyle = fg; g.font = `800 ${px}px ${FONT}`; g.fillText(text, w / 2, h / 2 + 3, w - 28); };
    cell('hotel', (w, h) => { g.fillStyle = '#2a1238'; g.fillRect(0, 0, w, h); tube(10, 10, w - 20, h - 20, '#ffc93c'); [...'HOTEL'].forEach((c, i) => neon(c, w / 2, 66 + i * 95, 88, '#ff3f8e')); });
    cell('roxy', (w, h) => { g.fillStyle = '#101a4a'; g.fillRect(0, 0, w, h); tube(10, 10, w - 20, h - 20, '#ff4a5a'); [...'ROXY'].forEach((c, i) => neon(c, w / 2, 72 + i * 102, 98, '#29d3ff')); });
    const board = (a, b) => (w, h) => { g.fillStyle = '#fff6dc'; g.fillRect(0, 0, w, h); g.fillStyle = '#c4253f'; g.font = `800 50px ${FONT}`; g.fillText(a, w / 2, 48, w - 30); g.fillStyle = '#2a2347'; g.font = `800 60px ${FONT}`; g.fillText(b, w / 2, 112, w - 30); };
    cell('marquee', board('TONIGHT AT 8', 'MOONLIGHT MAMBO')); cell('marquee2', board('NOW SHOWING', 'MOONLIGHT MAMBO'));
    cell('cafe', (w, h) => { g.fillStyle = '#143a34'; g.fillRect(0, 0, w, h); neon('CAFE LUNA', w / 2, h / 2 + 3, 66, '#ff9d2e', w - 30); });
    cell('cityhall', (w, h) => plain('CITY HALL', w, h, 46, '#5b3a22', '#f3dfae'));
    cell('station', (w, h) => plain('ISLAND CENTRAL', w, h, 42, '#ffffff', '#1f5fa8', '#ffffff'));
    cell('pizza', (w, h) => { g.fillStyle = '#7d1522'; g.fillRect(0, 0, w, h); neon('PIZZA', w / 2, h / 2 + 3, 56, '#ffcf3a'); });
    cell('books', (w, h) => plain('BOOKS', w, h, 54, '#fff3cf', '#1d5c46', '#e8c469'));
    cell('records', (w, h) => { g.fillStyle = '#2a1650'; g.fillRect(0, 0, w, h); neon('RECORDS', w / 2, h / 2 + 3, 50, '#c86bff', w - 24); });
    cell('pier', (w, h) => { g.fillStyle = '#12305c'; g.fillRect(0, 0, w, h); neon('PIER 9', w / 2, h / 2 + 3, 56, '#4fe0c0'); });
    cell('blimp', (w, h) => plain('HELLO CITY!', w, h, 64, '#ffffff', '#e2483d'));
    cell('clock', (w) => { g.fillStyle = '#fff6da'; g.fillRect(0, 0, w, w); g.fillStyle = '#4a3222'; for (let i = 0; i < 12; i++) { g.save(); g.translate(64, 64); g.rotate((i / 12) * TAU); g.fillRect(i % 3 ? -2 : -4, -56, i % 3 ? 4 : 8, i % 3 ? 9 : 15); g.restore(); } });
    cell('helipad', (w) => { g.fillStyle = '#3f6f86'; g.fillRect(0, 0, w, w); g.strokeStyle = '#ffffff'; g.lineWidth = 7; g.beginPath(); g.arc(64, 64, 50, 0, TAU); g.stroke(); g.lineWidth = 11; g.beginPath(); for (const [a, b, c, d] of [[46, 40, 46, 88], [82, 40, 82, 88], [46, 64, 82, 64]]) { g.moveTo(a, b); g.lineTo(c, d); } g.stroke(); });
    const disc = (c, x, y, r, a0 = 0, a1 = TAU) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, a0, a1); g.fill(); };
    cell('ad0', (w, h) => { // a fizzy drink
      g.fillStyle = '#ff4f6d'; g.fillRect(0, 0, w, h); for (let i = 0; i < 12; i++) { g.fillStyle = i % 2 ? '#ff6d85' : '#ff4f6d'; g.beginPath(); g.moveTo(190, 80); g.arc(190, 80, 260, (i / 12) * TAU, ((i + 1) / 12) * TAU); g.fill(); }
      g.fillStyle = '#ffffff'; g.font = `900 66px ${FONT}`; g.fillText('FIZZ!', 88, 82); g.fillStyle = '#ffe27a'; g.beginPath(); g.moveTo(160, 40); g.lineTo(224, 40); g.lineTo(214, 146); g.lineTo(170, 146); g.fill(); g.fillStyle = '#ff9a2e'; g.fillRect(166, 66, 52, 78); g.fillStyle = '#ffffff'; g.fillRect(196, 10, 9, 70); [[180, 90], [202, 104], [186, 122], [206, 82]].forEach(([x, y]) => disc('#fff3cf', x, y, 5));
    });
    cell('ad1', (w, h) => { // fly away
      g.fillStyle = '#2f9be8'; g.fillRect(0, 0, w, h); disc('#ffd23c', 212, 38, 24); g.fillStyle = '#ffffff'; for (const [x, y] of [[40, 128], [80, 136], [130, 140], [190, 132], [226, 140]]) disc('#ffffff', x, y, 28);
      g.beginPath(); g.moveTo(40, 84); g.lineTo(176, 40); g.lineTo(196, 48); g.lineTo(184, 60); g.lineTo(70, 100); g.fill(); g.fillStyle = '#ff5a4a'; g.beginPath(); g.moveTo(98, 72); g.lineTo(74, 24); g.lineTo(92, 22); g.lineTo(146, 60); g.fill(); g.fillStyle = '#12406e'; g.font = `900 34px ${FONT}`; g.fillText('FLY AWAY', 128, 136);
    });
    cell('ad2', (w, h) => { // ice cream
      g.fillStyle = '#8b6bff'; g.fillRect(0, 0, w, h); g.fillStyle = '#7a59f2'; for (let i = 0; i < 6; i++) g.fillRect(i * 52, 0, 26, h); g.fillStyle = '#f0b25a'; g.beginPath(); g.moveTo(34, 78); g.lineTo(98, 78); g.lineTo(66, 152); g.fill(); disc('#ff9ac8', 48, 66, 22); disc('#9af0d0', 84, 66, 22); disc('#fff3cf', 66, 40, 23); disc('#e3213c', 66, 16, 8);
      g.fillStyle = '#ffffff'; g.font = `900 44px ${FONT}`; g.fillText('GELATO', 176, 62, 146); g.font = `800 30px ${FONT}`; g.fillStyle = '#ffe27a'; g.fillText('2 scoops!', 176, 108);
    });
    cell('ad3', (w, h) => { // smile
      g.fillStyle = '#19b88a'; g.fillRect(0, 0, w, h); disc('#ffd93c', 72, 80, 56); disc('#3a2a18', 54, 66, 7); disc('#3a2a18', 90, 66, 7); g.strokeStyle = '#3a2a18'; g.lineWidth = 7; g.beginPath(); g.arc(72, 80, 32, 0.4, 2.74); g.stroke(); g.fillStyle = '#ffffff'; g.font = `900 46px ${FONT}`; g.fillText('SMILE', 190, 82, 118);
    });
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  })();
  const signMat = new THREE.MeshBasicMaterial({ map: signTex, vertexColors: true });

  // Every sign is a quad in one mesh; its four corners carry its own brightness, so each can flicker alone
  const sg = { pos: [], uv: [], idx: [], n: 0 };
  const uvOf = (name) => { const [x, y, w, h] = CELLS[name], p = 2; return [(x + p) / 1024, 1 - (y + h - p) / 1024, (x + w - p) / 1024, 1 - (y + p) / 1024]; };
  function sign(name, m, w, h, x = 0, y = 0, z = 0) { // centred at x, y, z in the space of m, facing +z
    const [u0, v0, u1, v1] = uvOf(name);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { wp.set(x + a * w / 2, y + b * h / 2, z).applyMatrix4(m); sg.pos.push(wp.x, wp.y, wp.z); sg.uv.push(a < 0 ? u0 : u1, b < 0 ? v0 : v1); }
    const b = sg.n * 4; sg.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    return sg.n++;
  }

  // ---------------------------------------------------------- windows
  // One mesh for all of them. Each pane knows its daytime glass and its evening colour, and is repainted as dusk falls.
  const panes = [], ranges = [];
  const WARM = ['#ffd27a', '#ffe3a0', '#ffbf5c', '#fff0c8', '#ffcb6e'], ODD = ['#cfe4ff', '#a8ecff', '#ffb0d8'], OFF = ['#2b3c74', '#33467f', '#26356a'];
  const litColour = (p) => K(rand() > p ? pick(OFF) : rand() < 0.12 ? pick(ODD) : pick(WARM));
  const begin = () => ranges.push([panes.length, 0]) - 1, end = () => { const r = ranges[ranges.length - 1]; r[1] = panes.length - r[0]; };
  // A quad on side f of a box hx, hz (half sizes) centred on the origin of m; u = distance right of the middle
  function facePts(f, hx, hz, u, y, w, h, out) {
    const [nx, nz, tx, tz] = FACES[f], r = nx ? hx : hz, cx = nx * (r + out) + tx * u, cz = nz * (r + out) + tz * u, a = tx * w / 2, b = tz * w / 2;
    return [[cx - a, y, cz - b], [cx + a, y, cz + b], [cx + a, y + h, cz + b], [cx - a, y + h, cz - b]];
  }
  const faceBox = (s, color, f, hx, hz, u, y, w, h, t) => { const [nx, nz, tx, tz] = FACES[f], r = nx ? hx : hz; s.box(color, nx ? t : w, h, nx ? w : t, nx * (r + t / 2) + tx * u, y, nz * (r + t / 2) + tz * u, { no: (f + 2) % 4 }); };
  function sill(color, f, hx, hz, u, y, w, h, t) { const a = facePts(f, hx, hz, u, y, w, h, t), b = facePts(f, hx, hz, u, y, w, h, 0); D.quad(a[0], a[1], a[2], a[3], color); D.quad(a[3], a[2], b[2], b[3], color); } // front and top only
  function pane(m, f, hx, hz, u, y, w, h, { glass = '#7fb8dc', p = 0.62, out = 0.03 } = {}) { // y is the sill
    wq.set(FACES[f][0], 0, FACES[f][1]).transformDirection(m);
    const g = jit(glass, 0.09).multiplyScalar(0.66 + 0.4 * Math.max(0, wq.x) + 0.16 * Math.max(0, wq.z)); // sunlit sides look brighter
    panes.push({ q: facePts(f, hx, hz, u, y, w, h, out).map((v) => wp.set(...v).applyMatrix4(m).toArray()), g, g2: g.clone().lerp(K('#d8f0fb'), 0.28), c: litColour(p) });
  }
  function grid(m, hx, hz, y0, rows, dy, cols, w, h, o = {}) { // the same grid of windows on every side (or the sides in o.sides)
    for (const f of o.sides || [0, 1, 2, 3]) {
      const n = Array.isArray(cols) ? cols[f % 2] : cols, span = (FACES[f][0] ? hz : hx) * 2 - (o.edge ?? 0.7), step = span / n;
      for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) {
        const u = (i - (n - 1) / 2) * step, y = y0 + r * dy;
        if (o.skip && o.skip(f, r, i)) continue;
        pane(m, f, hx, hz, u, y, w, h, o);
        if (o.sill) { const was = D.m; D.m = m; sill(o.sill, f, hx, hz, u, y - 0.1, w + 0.12, 0.09, 0.1); D.m = was; }
      }
    }
  }

  // ---------------------------------------------------------- far land and water
  const landShade = [C('#9fbf8c'), C('#b9c2b4'), C('#c9c3b3'), C('#a9b7a4')];
  {
    const N = 60, radii = [57, 60, 68, 82, 105, 140, 190, 270, 430];
    const at = (i, j) => { const a = ((j + (i % 2) * 0.5) / N) * TAU, r = i < 1 ? 57 + 1.6 * Math.sin(a * 5) + 1.2 * Math.sin(a * 11 + 1) : radii[i]; return [Math.cos(a) * r, i > 5 ? 0 : -0.08, Math.sin(a) * r]; };
    for (let i = 0; i < radii.length - 1; i++) for (let j = 0; j < N; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1), k = () => jit(landShade[Math.floor(vnoise(a[0] * 0.07 + 9, a[2] * 0.07 + 4) * 3.99)], 0.035);
      if (i % 2) { G.tri(a, b, d, k()); G.tri(a, d, c, k()); } else { G.tri(a, b, c, k()); G.tri(b, d, c, k()); }
      if (!i) G.quad([a[0], WATER_Y - 0.4, a[2]], [b[0], WATER_Y - 0.4, b[2]], b, a, '#b5a78f');
    }
    for (let i = 0; i < 26; i++) { // far hills
      const a = (i / 26) * TAU + rand() * 0.15, r = 235 + rand() * 40, h = 13 + rand() * 17, w = 34 + rand() * 22;
      G.cyl(jit('#8fb0a8', 0.06), 0, w, h, 6, Math.cos(a) * r, -1, Math.sin(a) * r, { turn: rand() });
    }
  }
  const WN = 48, WR = [13, 18, 21.5, 24.5, 27.5, 30.5, 34, 37.5, 41, 45, 49, 53.5, 60];
  const water = (() => {
    const pos = [], col = [], idx = [], a0 = C('#ffffff'), a1 = C('#cfe3ee'), a2 = C('#e8f5fa');
    WR.forEach((r, i) => { for (let j = 0; j < WN; j++) { const a = ((j + (i % 2) * 0.5) / WN) * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r, c = a0.clone().lerp(rand() < 0.5 ? a1 : a2, rand()); pos.push(x, WATER_Y, z); col.push(c.r, c.g, c.b); } });
    for (let i = 0; i < WR.length - 1; i++) for (let j = 0; j < WN; j++) {
      const k = (j + 1) % WN, a = i * WN + j, b = i * WN + k, c = a + WN, d = b + WN;
      if (i % 2) idx.push(a, b, d, a, d, c); else idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    return mesh(g, waterMat, false, false);
  })();
  group.add(water);

  // ---------------------------------------------------------- the island: road, quay, four blocks
  const PAVE = '#d9cdbb', STONE = '#b9a88f', ROAD = '#6a7080', ROAD2 = '#747b8b';
  G.slab(rrect(20, 16.5, 4.4, 6), -2, 0, ROAD, STONE);
  for (const sd of [1, -1]) { // quay: a raised strip round each half, broken where the avenue leaves
    const outer = rrect(20, 16.5, 4.4, 6).filter(([x]) => x > 0), inner = rrect(17.6, 14.1, 3.4, 5).filter(([x]) => x > 0);
    const ring = [[1.6, 16.5], ...outer, [1.6, -16.5], [1.6, -14.1], ...inner.reverse(), [1.6, 14.1]].map(([x, z]) => [x * sd, z]);
    G.slab(ring, 0, KERB, PAVE, '#c2b49e');
    // railing along the water
    const rail = [[1.9, 16.35], ...rrect(19.85, 16.35, 4.3, 5).filter(([x]) => x > 0), [1.9, -16.35]].map(([x, z]) => [x * sd, z]);
    const line = route(rail, false), p = {}, q = {}, gap = (x, z) => (x < 0 && z > 3.4 && z < 9.6) || (x > 0 && z > 6.2 && z < 8.8) || Math.abs(z - L_Z) < 0.2;
    for (let d = 0; d < line.len - 0.2; d += 1.7) {
      line.at(d, p); line.at(Math.min(d + 1.7, line.len), q);
      if (gap(p.x, p.z) || gap(q.x, q.z)) continue;
      { const l = Math.hypot(q.x - p.x, q.z - p.z) || 1, a = (q.x - p.x) / l * 0.04, b = (q.z - p.z) / l * 0.04; D.strap('#4f6f86', 0.52, [p.x - a, KERB, p.z - b], [p.x + a, KERB, p.z + b]); }
      for (const y of [0.18, 0.44]) D.strap('#5f8199', 0.06, [p.x, KERB + y, p.z], [q.x, KERB + y, q.z]);
    }
  }
  for (const [x0, z0, x1, z1] of Object.values(BLOCKS)) {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, X = (x1 - x0) / 2, Z = (z1 - z0) / 2;
    G.slab(rrect(X, Z, 0.8, 3, cx, cz), 0, KERB, PAVE, '#c2b49e');
    for (let x = x0 + 0.5; x < x1 - 0.5; x += 1) for (let z = z0 + 0.5; z < z1 - 0.5; z += 1) { // scattered paving stones
      if (rand() > 0.32 || (x0 > 0 && z0 > 0 && x > 2.8 && x < 13.2 && z > 1.7 && z < 9.7)) continue;
      const y = KERB + 0.012, h = 0.48; D.quad([x - h, y, z + h], [x + h, y, z + h], [x + h, y, z - h], [x - h, y, z - h], jit(rand() < 0.5 ? '#cfc1ac' : '#e3d8c8', 0.03));
    }
  }
  // Road paint, a little above the tar
  const flat = (color, x, z, w, d, y = 0.02) => D.quad([x - w / 2, y, z + d / 2], [x + w / 2, y, z + d / 2], [x + w / 2, y, z - d / 2], [x - w / 2, y, z - d / 2], color);
  for (let x = -12; x <= 12; x += 1.5) if (Math.abs(x) > 3.4) for (const z of [RZ, -RZ]) flat('#ffe08a', x, z, 0.75, 0.11);
  for (let z = -9; z <= 9; z += 1.5) { for (const x of [RX, -RX]) flat('#ffe08a', x, z, 0.11, 0.75); if (Math.abs(z - L_Z) > 2.6 && Math.abs(z) < 9.3) flat('#ffe08a', 0, z, 0.11, 0.75); }
  for (const zc of [RZ, -RZ]) { // zebra crossings on all four arms of both junctions
    for (let i = 0; i < 6; i++) { const o = -1.25 + i * 0.5; for (const sd of [-1, 1]) { flat('#f4f1ea', sd * 2.45, zc + o, 0.9, 0.27); flat('#f4f1ea', o, zc + sd * 2.45, 0.27, 0.9); } }
  }
  for (const zc of [L_Z - 1.05, L_Z + 1.05]) for (let i = 0; i < 6; i++) flat('#f4f1ea', -1.25 + i * 0.5, zc, 0.27, 0.8);
  for (let i = 0; i < 40; i++) { const x = (rand() - 0.5) * 30, z = pick([RZ, -RZ]) + (rand() - 0.5) * 2.4; if (Math.abs(x) > 3.2 && Math.abs(x) < 13) flat(ROAD2, x, z, 0.8 + rand(), 0.5, 0.01); }

  // Road bridges north and south, running into a grand gatehouse on each shore
  const FAR = 84;
  for (const sd of [1, -1]) {
    const z0 = 16.4 * sd, z1 = 100 * sd, mid = (z0 + z1) / 2;
    flat(ROAD, 0, mid, 3.2, Math.abs(z1 - z0), 0.0);
    for (let z = 18; z < 84; z += 3) flat('#ffe08a', 0, z * sd, 0.11, 1.2, 0.03);
    for (const x of [-1.85, 1.85]) {
      S.box('#e7d6b8', 0.5, 0.62, 41.5, x, -0.36, sd * 37.2, { top: '#f3e6cd' });
      for (let i = 0; i < 6; i++) { // piers and lamps
        const z = sd * (20 + i * 7);
        S.box('#d3bf9d', 0.9, 2.1, 1.5, x, WATER_Y - 0.7, z); S.box('#e7d6b8', 0.62, 0.95, 0.62, x, 0.0, z);
        D.cyl('#3f5268', 0.05, 0.07, 1.1, 5, x, 0.95, z); E.geo(prep(new THREE.OctahedronGeometry(0.21, 0), K('#ffffff')).translate(x, 2.15, z)); halo(x, 2.15, z, '#ffbe62', 0.7);
        streak(x + Math.sign(x) * 0.4, z, x + Math.sign(x) * 5, z, 1.7, '#ffb45c', 0.42);
      }
    }
    for (let i = 0; i < 6; i++) pool(0, sd * (20 + i * 7), 2.4, '#ffb45c', 0.55, 0.05);
    const m = T(0, 0, sd * FAR, 0);
    all(m, () => { S.box('#e9cfa2', 13, 9, 7, 0, 3.2, 0, { ao: 0.12, under: true }); for (const x of [-1, 1]) S.box('#e9cfa2', 4.6, 3.2, 7, x * 4.2, 0, 0, { ao: 0.2 }); S.box('#c65b48', 14, 0.7, 8, 0, 12.2, 0); S.box('#e9cfa2', 5, 4, 4, 0, 12.9, 0); S.cyl('#58a89a', 0, 3.6, 3, 4, 0, 16.9, 0, { turn: 0.5 }); });
    begin(); grid(m, 6.5, 3.5, 4.2, 4, 2, [7, 3], 1.0, 1.35, { p: 0.7 }); end();
  }

  // ---------------------------------------------------------- buildings. ranges[] order: 0, 1 gatehouses, then bldg0..7
  const solids = []; // x0, z0, x1, z1, height: keeps the camera out, and the taps honest
  const FIRST = 2;
  const solid = (x, z, hx, hz, h) => solids.push([x - hx, z - hz, x + hx, z + hz, h]);

  // bldg0: the art-deco tower. Cream stone, teal panels between the piers, a gold sunburst crown.
  const DECO = { x: -5.6, z: -6.7 };
  const decoM = T(DECO.x, KERB, DECO.z);
  begin();
  all(decoM, () => {
    const cream = '#f7e6c3', shade = '#e9cf9f', teal = '#2fa79b', gold = '#ffc83d';
    const tier = (w, y, h, cols, rows, dy) => {
      const X = w / 2;
      S.box(cream, w, h, w, 0, y, 0, { ao: y < 1 ? 0.18 : 0.1, top: shade });
      for (let f = 0; f < 4; f++) {
        const step = (w - 0.5) / cols;
        for (let i = 0; i <= cols; i++) faceBox(S, '#fff3d6', f, X, X, (i - cols / 2) * step, y, 0.16, h + 0.22, 0.13); // piers run past the roof line
        for (let i = 0; i < cols; i++) for (let r = 0; r < rows; r++) { const u = (i - (cols - 1) / 2) * step, yy = y + 0.5 + r * dy; pane(decoM, f, X, X, u, yy, step - 0.3, dy * 0.6, { glass: '#4f94bd', p: 0.68 }); D.m = decoM; D.quad(...facePts(f, X, X, u, yy + dy * 0.62, step - 0.3, dy * 0.3, 0.03), teal); }
      }
      S.m = decoM;
    };
    S.box('#cdb27f', 6.0, 0.24, 6.0, 0, 0, 0);
    tier(5.4, 0.2, 9.0, 5, 8, 1.06);
    tier(4.1, 9.2, 3.5, 4, 3, 1.06);
    tier(2.9, 12.7, 2.4, 3, 2, 1.06);
    S.box(teal, 2.2, 0.8, 2.2, 0, 15.1, 0); S.box(gold, 1.7, 0.6, 1.7, 0, 15.9, 0);
    S.cyl(gold, 0, 0.95, 1.7, 8, 0, 16.5, 0, { alt: '#ffe08a' }); S.cyl('#f7e6c3', 0.05, 0.1, 1.9, 4, 0, 17.8, 0);
    for (let f = 0; f < 4; f++) for (const u of [-1, 0, 1]) faceBox(S, u ? gold : '#ffe08a', f, 1.1, 1.1, u * 0.62, 15.1, 0.22, u ? 0.95 : 1.3, 0.12);
    for (const f of [0, 1]) { // brass doors on the two street sides
      faceBox(S, gold, f, 2.7, 2.7, 0, 0.2, 1.9, 2.5, 0.2); D.quad(...facePts(f, 2.7, 2.7, 0, 0.2, 1.4, 1.9, 0.22), '#8a4a26');
      E.quad(...facePts(f, 2.7, 2.7, 0, 0.3, 1.1, 1.7, 0.24), '#ffd58a'); D.quad(...facePts(f, 2.7, 2.7, 0, 0.3, 0.08, 1.7, 0.26), '#8a4a26');
    }
  });
  end(); solid(DECO.x, DECO.z, 2.7, 2.7, 15);
  const spireBulb = bulb(DECO.x, 19.95, DECO.z, 0.2, '#ff4a3a', 'beacon'); halo(DECO.x, 19.95, DECO.z, '#ff5a4a', 1);
  for (const [a, b] of [[1, 0], [0, 1]]) pool(DECO.x + a * 3.4, DECO.z + b * 3.5, 1.9, '#ffb45c', 0.7);

  // bldg1: glass tower. Each floor is turned a little more than the one below; the roof is a helipad.
  const GLASS = { x: 5.7, z: -6.7, w: 4.3, floors: 15, fh: 0.98, turn: 0.052 };
  const glassTop = KERB + 1.5 + GLASS.floors * GLASS.fh;
  begin();
  for (let i = 0; i < GLASS.floors; i++) {
    const m = T(GLASS.x, KERB + 1.5 + i * GLASS.fh, GLASS.z, i * GLASS.turn), X = GLASS.w / 2;
    S.m = m; S.box('#dff3f5', GLASS.w, 0.2, GLASS.w, 0, 0, 0, { under: true }); S.box(jit('#3f9fc0', 0.04), GLASS.w - 0.2, GLASS.fh - 0.2, GLASS.w - 0.2, 0, 0.2, 0); S.m = null;
    grid(m, X - 0.1, X - 0.1, 0.24, 1, 1, 4, 0.92, GLASS.fh - 0.28, { glass: i % 3 === 2 ? '#8fe3ea' : '#69c6e4', edge: 0.1, p: 0.72 });
  }
  all(T(GLASS.x, KERB, GLASS.z), () => { // lobby on slim columns
    S.box('#3f9fc0', 3.2, 1.5, 3.2, 0, 0, 0); for (const x of [-1, 1]) for (const z of [-1, 1]) S.cyl('#f4fbff', 0.13, 0.13, 1.5, 6, x * 1.85, 0, z * 1.85);
    for (let f = 0; f < 4; f++) for (const u of [-1, 0, 1]) E.quad(...facePts(f, 1.6, 1.6, u, 0.1, 0.85, 1.25, 0.03), '#bfeaff');
  });
  end(); solid(GLASS.x, GLASS.z, 2.9, 2.9, glassTop);
  const padM = T(GLASS.x, glassTop, GLASS.z, GLASS.floors * GLASS.turn);
  all(padM, () => { S.box('#dff3f5', 4.5, 0.26, 4.5, 0, 0, 0, { under: true }); });
  sign('helipad', padM.clone().multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)), 3.7, 3.7, 0, 0, 0.29);
  for (const x of [-1, 1]) for (const z of [-1, 1]) { wp.set(x * 2.05, 0.36, z * 2.05).applyMatrix4(padM); bulb(wp.x, wp.y, wp.z, 0.12, '#4fe08a', 'steady'); }
  pool(GLASS.x, GLASS.z + 2.8, 2.3, '#8fd8ff', 0.6);

  // bldg2: city hall and its clock tower
  const HALL = { x: -11.4, z: -6.7 }, CLOCK_Y = 9.35;
  const hallM = T(HALL.x, KERB, HALL.z);
  begin();
  all(hallM, () => {
    const brick = '#d8664c', stone = '#fbe9c8', copper = '#4fb09a';
    S.box(stone, 3.9, 0.5, 5.8, 0, 0, 0); S.box(brick, 3.6, 3.9, 5.5, 0, 0.5, 0, { ao: 0.15 }); S.box(stone, 3.9, 0.25, 5.8, 0, 4.4, 0);
    S.cyl(copper, 0.8, 2.55, 1.1, 4, 0, 4.65, 0, { turn: 0.5, top: '#6cc7b0' });
    S.box(brick, 2.4, 5.4, 2.4, 0, 4.7, 0); for (const y of [7.7, 10.1]) S.box(stone, 2.7, 0.24, 2.7, 0, y, 0);
    for (const x of [-1, 1]) for (const z of [-1, 1]) { S.box(stone, 0.32, 5.4, 0.32, x * 1.12, 4.7, z * 1.12); S.cyl(copper, 0, 0.26, 0.9, 4, x * 1.12, 10.3, z * 1.12); }
    S.cyl(copper, 0, 1.72, 3.0, 4, 0, 10.3, 0, { turn: 0.5 }); S.cyl('#ffd23c', 0, 0.14, 0.9, 4, 0, 13.0, 0);
    grid(hallM, 1.8, 2.75, 1.15, 2, 1.6, [3, 4], 0.62, 1.05, { sill: stone, glass: '#6aa9cf', skip: (f, r, i) => f === 0 && r === 0 && i === 1 });
    grid(hallM, 1.2, 1.2, 5.6, 1, 1, 2, 0.45, 1.5, { glass: '#6aa9cf', p: 1 });
    S.m = hallM; faceBox(S, stone, 0, 1.8, 2.75, 0, 0.5, 1.3, 1.75, 0.16); E.quad(...facePts(0, 1.8, 2.75, 0, 0.5, 0.8, 1.4, 0.18), '#ffd58a'); S.box(stone, 1.7, 0.25, 0.5, 0, 0, 3.1);
    for (let f = 0; f < 4; f++) sign('clock', hallM.clone().multiply(T(0, 0, 0, f * Math.PI / 2)), 1.62, 1.62, 0, CLOCK_Y - KERB - 0.42, 1.24);
  });
  sign('cityhall', hallM, 2.4, 0.4, 0, 2.55, 2.8);
  end(); solid(HALL.x, HALL.z, 1.9, 2.9, 12);
  halo(HALL.x + 1.4, CLOCK_Y - 0.42, HALL.z, '#ffe0a0', 0.55); halo(HALL.x, CLOCK_Y - 0.42, HALL.z + 1.4, '#ffe0a0', 0.55);

  // bldg3: a building site
  const SITE = { x: 11.5, z: -6.7 }, siteM = T(SITE.x, KERB, SITE.z), CRANE = { x: 12.7, z: -9.2, h: 13.4 };
  begin();
  all(siteM, () => {
    const conc = '#d5d2c8', X = 1.9, Z = 2.1, FH = 1.45;
    for (let r = 0; r <= 5; r++) {
      if (r < 5) for (const x of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || z) S.box(r > 3 ? '#e8653c' : conc, 0.2, FH, 0.2, x * (X - 0.15), r * FH, z * (Z - 0.15));
      if (r) S.box(r > 4 ? '#e8653c' : conc, X * 2, 0.17, Z * 2, 0, r * FH - 0.17, 0, { under: true, top: r > 4 ? '#c9864a' : '#c6c2b6' });
    }
    for (const x of [-1, 1]) for (const z of [-1, 1]) S.box('#e8653c', 0.14, 1.1, 0.14, x * (X - 0.15), 5 * FH, z * (Z - 0.15)); // steel for the next floor
    for (let r = 0; r < 2; r++) for (let f = 0; f < 4; f++) { S.m = siteM; faceBox(S, '#f3c96a', f, X - 0.2, Z - 0.2, 0, r * FH, (FACES[f][0] ? Z : X) * 2 - 0.5, FH - 0.17, 0.05); } // lower floors already walled
    grid(siteM, X - 0.12, Z - 0.12, 0.35, 2, FH, 3, 0.7, 0.75, { glass: '#7fb8dc', p: 0.35, edge: 0.4 });
    for (const [x, r, z, c] of [[-0.6, 2, 0.9, '#c9864a'], [0.8, 2, 1.2, '#e2483d'], [0.5, 3, -0.4, '#c9864a'], [-0.9, 4, 0.8, '#4f8fd0'], [0.9, 5, 0.6, '#c9864a'], [0.2, 3, 1.3, '#ffd23c']]) S.box(c, 0.6, 0.35, 0.5, x, r * FH, z);
    for (let f = 0; f < 4; f++) { const n = 8, L = (FACES[f][0] ? 2.75 : 1.98) * 2; if (f === 2) continue; for (let i = 0; i < n; i++) faceBox(D, i % 2 ? '#ffd23c' : '#f4f1ea', f, 1.98, 2.75, (i - (n - 1) / 2) * (L / n), 0, L / n, 0.72, 0.06); } // striped hoarding
  });
  end(); solid(SITE.x, SITE.z, 2.0, 2.7, 8.5);
  { // the crane's mast: lattice as a zigzag of bars
    const { x, z, h } = CRANE, r = 0.34, y0 = KERB; S.box('#b9b4a6', 1.5, 0.3, 1.5, x, y0, z);
    for (const a of [-1, 1]) for (const b of [-1, 1]) S.box('#ffc531', 0.1, h, 0.1, x + a * r, y0, z + b * r);
    for (let y = 0.3, i = 0; y < h - 1.2; y += 1.2, i++) for (const s of [-1, 1]) { const q = i % 2 ? 1 : -1; D.beam('#f0b020', 0.045, [x - r * q, y0 + y, z + s * r], [x + r * q, y0 + y + 1.2, z + s * r], 3); D.beam('#f0b020', 0.045, [x + s * r, y0 + y, z - r * q], [x + s * r, y0 + y + 1.2, z + r * q], 3); }
  }

  // bldg4: the Roxy theatre, facing the avenue and the park
  const ROXY = { x: -5.1, z: 3.7 }, roxyM = T(ROXY.x, KERB, ROXY.z, Math.PI / 2); // local +z looks down the avenue side
  const neonSigns = [];
  begin();
  all(roxyM, () => {
    const wall = '#e8506a', trim = '#ffe9c4', X = 2.0, Z = 2.3;
    S.box(wall, X * 2, 4.9, Z * 2, 0, 0, 0, { ao: 0.15, top: '#b9a08c' }); S.box(trim, X * 2 + 0.2, 0.22, Z * 2 + 0.2, 0, 4.9, 0, { top: '#cbb79c' });
    S.box(trim, 2.7, 1.0, 0.3, 0, 5.1, Z - 0.1); S.box('#ffc83d', 1.7, 0.5, 0.3, 0, 6.1, Z - 0.1); S.ball('#ffe08a', 0.3, 0.3, 0.2, 0, 6.75, Z - 0.1);
    for (const x of [-1.55, -0.52, 0.52, 1.55]) S.box(trim, 0.2, 2.0, 0.14, x, 3.05, Z + 0.07);
    for (const x of [-1.03, 0, 1.03]) pane(roxyM, 0, X, Z, x, 3.3, 0.55, 1.2, { glass: '#7f8fd8', p: 1 });
    grid(roxyM, X, Z, 1.0, 2, 1.7, 3, 0.55, 0.9, { sides: [1, 2, 3], sill: trim, glass: '#7f8fd8' });
    for (const x of [-1, 0, 1]) { E.quad(...facePts(0, X, Z, x * 1.1, 0.1, 0.85, 1.75, 0.03), '#ffe0a0'); D.quad(...facePts(0, X, Z, x * 1.1, 0.1, 0.07, 1.75, 0.05), '#8a2a3c'); }
    S.box('#c4253f', 3.9, 0.95, 1.25, 0, 2.05, Z + 0.62, { under: true, top: '#8a1f34' }); // the marquee itself
    S.box('#ffc83d', 4.0, 0.12, 1.32, 0, 2.95, Z + 0.62); S.box('#ffc83d', 4.0, 0.12, 1.32, 0, 1.97, Z + 0.62, { under: true });
    S.box('#1b2560', 0.3, 4.2, 0.95, 2.02, 3.4, Z + 0.5, { under: true }); S.box('#ffc83d', 0.4, 0.2, 1.05, 2.02, 7.6, Z + 0.5);
  });
  sign('marquee', roxyM, 3.6, 0.76, 0, 2.52, 2.3 + 1.27);
  for (const [sd, x] of [[1, 1.97], [-1, -1.97]]) sign('marquee2', roxyM.clone().multiply(T(x, 0, 2.92, sd * Math.PI / 2)), 1.1, 0.7, 0, 2.52, 0);
  { const a = [1, -1].map((sd) => sign('roxy', roxyM.clone().multiply(T(2.02 + sd * 0.17, 0, 2.8, sd * Math.PI / 2)), 0.88, 3.9, 0, 5.5, 0)); neonSigns.push(null, a); }
  end(); solid(ROXY.x, ROXY.z, 2.3, 2.0, 6);
  { // marquee bulbs, chasing round three edges
    let n = 0; const b = (x, y, z) => { wp.set(x, y, z).applyMatrix4(roxyM); bulb(wp.x, wp.y, wp.z, 0.075, '#ffe08a', 'chase', n++); };
    for (const y of [2.03, 3.01]) { for (let i = 0; i <= 4; i++) b(-2.02, y, 2.4 + i * 0.3); for (let i = 0; i <= 13; i++) b(-1.95 + i * 0.3, y, 3.6); for (let i = 4; i >= 0; i--) b(2.02, y, 2.4 + i * 0.3); }
  }
  pool(-1.9, 3.7, 3.0, '#ffb04a', 0.95); pool(-1.0, 1.7, 2.0, '#3aa8ff', 0.35, 0.05); halo(-2.0, 5.6, 1.7, '#36b8ff', 0.8); halo(-1.3, 2.6, 3.7, '#ffc060', 0.8);

  // bldg5: corner cafe with a striped awning, tables outside and a garden on the roof
  const CAFE = { x: -5.2, z: 7.8 }, cafeM = T(CAFE.x, KERB, CAFE.z);
  const cafeCup = new THREE.Vector3(CAFE.x, 5.2, CAFE.z);
  begin();
  all(cafeM, () => {
    const X = 1.45, Z = 1.3;
    S.box('#36b39a', X * 2, 3.4, Z * 2, 0, 0, 0, { ao: 0.12, top: '#8fc46a' }); for (let f = 0; f < 4; f++) faceBox(S, '#fff1d4', f, X, Z, 0, 3.3, (FACES[f][0] ? Z : X) * 2 + 0.24, 0.36, 0.12);
    S.box('#fff1d4', X * 2 + 0.1, 0.14, Z * 2 + 0.1, 0, 1.78, 0);
    for (const f of [0, 1]) {
      const L = f ? Z : X, n = 7;
      for (const u of [-0.5, 0.5]) E.quad(...facePts(f, X, Z, u * L, 0.4, L * 0.85, 1.0, 0.03), '#ffd98c');
      for (let i = 0; i < n; i++) { // awning: sloping stripes with a scalloped drop
        const w = (L * 2) / n, u = (i - (n - 1) / 2) * w, c = i % 2 ? '#fff6e4' : '#e8453c', hi = facePts(f, X, Z, u, 1.72, w, 0, 0.03), lo = facePts(f, X, Z, u, 1.32, w, 0, 0.72), dr = facePts(f, X, Z, u, 1.18, w, 0, 0.72);
        S.quad(lo[0], lo[1], hi[1], hi[0], c); S.quad(dr[0], dr[1], lo[1], lo[0], c);
      }
    }
    grid(cafeM, X, Z, 2.15, 1, 1, [3, 3], 0.55, 0.8, { sill: '#fff1d4', p: 0.85, glass: '#7fc0dc' });
    S.m = D.m = E.m = cafeM;
    for (const [x, z, s] of [[-1, -0.8, 0.36], [-0.9, 0.3, 0.28], [0.9, -0.8, 0.32], [0.2, -0.9, 0.24]]) { S.box('#c9864a', 0.5, 0.26, 0.5, x, 3.4, z); S.ball(pick(['#5fae4a', '#7cc458', '#4d9a4a']), s, s * 1.15, s, x, 3.85 + s * 0.4, z); }
    for (let i = 0; i < 7; i++) D.ball(pick(['#ff6f91', '#ffd23c', '#ffffff', '#c77dff']), 0.1, 0.1, 0.1, -1.1 + rand() * 2.2, 3.78, 0.7 + rand() * 0.4);
    S.box('#fff6e4', 0.62, 0.55, 0.62, 0.55, 3.4, 0.1); S.cyl('#fff6e4', 0.5, 0.34, 0.62, 10, 0.55, 3.95, 0.1, { top: '#6b3f24' }); S.box('#fff6e4', 0.28, 0.3, 0.1, 1.12, 4.1, 0.1); // a giant coffee cup
  });
  cafeCup.set(CAFE.x + 0.55, KERB + 4.6, CAFE.z + 0.1);
  for (const f of [0, 1]) { const w = f ? 2.4 : 2.6, o = f ? 1.45 : 1.3, m = cafeM.clone().multiply(T(0, 0, 0, f * Math.PI / 2)); S.m = m; S.box('#143a34', w + 0.12, 0.68, 0.1, 0, 3.2, o + 0.16, { under: true }); S.m = null; sign('cafe', m, w, 0.6, 0, 3.54, o + 0.225); }
  end(); solid(CAFE.x, CAFE.z, 1.5, 1.4, 4.6);
  pool(CAFE.x + 2.1, CAFE.z, 2.1, '#ffb04a', 0.85); pool(CAFE.x, CAFE.z + 2.0, 2.1, '#ffb04a', 0.85); halo(CAFE.x + 1.7, 2.1, CAFE.z, '#ffa040', 0.6); halo(CAFE.x, 2.1, CAFE.z + 1.6, '#ffa040', 0.6);
  [[-3.05, 7.0, '#ff6f91'], [-3.05, 8.5, '#ffd23c'], [-5.9, 9.65, '#4fb4ff'], [-4.4, 9.65, '#ff6f91']].forEach(([x, z, c]) => { // parasols
    S.cyl('#f4f1ea', 0.24, 0.24, 0.05, 7, x, KERB + 0.42, z); D.cyl('#e8e4da', 0.03, 0.03, 1.2, 4, x, KERB, z); S.cyl(c, 0, 0.5, 0.28, 8, x, KERB + 1.12, z, { alt: '#fffaf0' });
    for (const s of [-1, 1]) D.box('#c9864a', 0.17, 0.26, 0.17, x + (x > -4 ? 0 : s * 0.4), KERB, z + (x > -4 ? s * 0.4 : 0));
  });

  // bldg6: three brick walk-ups with fire escapes, shops below, a water tower and a billboard above
  const WALK = [[-12.35, 1.75, 4.6, '#c9553f', '#fbe3bd', 'books', '#1d5c46'], [-10.4, 1.95, 5.9, '#e9a64f', '#fff3d8', 'pizza', '#7d1522'], [-8.35, 1.95, 5.0, '#8f6bb0', '#f7e6f5', 'records', '#2a1650']];
  begin();
  WALK.forEach(([x, w, h, brick, trim, shop, dark], n) => {
    const m = T(x, KERB, 8.1), X = w / 2, Z = 1.55;
    all(m, () => {
      S.box(brick, w, h, Z * 2, 0, 0, 0, { ao: 0.15, top: '#a8988a' }); S.box(trim, w + 0.06, 0.2, Z * 2 + 0.3, 0, h, 0, { top: '#a8988a' }); S.box(trim, w * 0.5, 0.3, 0.2, 0, h + 0.2, Z);
      S.box(dark, w - 0.12, 1.5, 0.1, 0, 0, Z + 0.05); E.quad(...facePts(0, X, Z, 0.3, 0.32, w - 0.95, 0.72, 0.12), '#ffdc92'); E.quad(...facePts(0, X, Z, -X + 0.38, 0.05, 0.4, 1.0, 0.12), '#ffc873');
      sign(shop, m, w - 0.25, 0.4, 0, 1.27, Z + 0.13);
      const rows = Math.floor((h - 1.9) / 1.05);
      grid(m, X, Z, 1.85, rows, 1.05, [2, 3], 0.5, 0.66, { sill: trim, sides: n === 0 ? [0, 2, 3] : n === 2 ? [0, 1, 2] : [0, 2], glass: '#79b2d4' });
      D.m = m;
      for (let r = 0; r < rows; r++) { // fire escape: a landing per floor and a stair between
        const y = 1.72 + r * 1.05, zz = Z + 0.22;
        D.box('#39404f', w * 0.82, 0.05, 0.42, 0, y, zz, { under: true }); D.strap('#39404f', 0.05, [-w * 0.41, y + 0.33, Z + 0.42], [w * 0.41, y + 0.33, Z + 0.42]); for (const u of [-1, -0.5, 0, 0.5, 1]) D.strap('#39404f', 0.34, [u * w * 0.4 - 0.02, y, Z + 0.42], [u * w * 0.4 + 0.02, y, Z + 0.42]);
        if (r) { const s = r % 2 ? 1 : -1; D.beam('#39404f', 0.05, [-s * w * 0.32, y - 1.0, Z + 0.33], [s * w * 0.32, y, Z + 0.33]); }
      }
    });
    pool(x, 10.2, 1.5, ['#ffb04a', '#ff9a4a', '#d08aff'][n], 0.7);
  });
  all(T(-12.4, KERB + 4.6, 7.8), () => { for (const a of [-1, 1]) for (const b of [-1, 1]) S.box('#5a4a40', 0.09, 0.9, 0.09, a * 0.36, 0.1, b * 0.36); S.cyl('#b07a4a', 0.56, 0.6, 1.0, 9, 0, 1.0, 0, { alt: '#9a683c' }); S.cyl('#6b4a34', 0, 0.68, 0.5, 9, 0, 2.0, 0); });
  // the billboard stands on the middle roof, turned towards the park
  const boardM = T(-10.3, KERB + 5.9, 8.0, 0.62), AD_W = 3.7, AD_H = 2.3;
  all(boardM, () => { for (const x of [-1.3, 0, 1.3]) { S.box('#4a5160', 0.1, 0.95, 0.1, x, 0.1, 0); D.beam('#4a5160', 0.04, [x, 0.15, -0.8], [x, 1.8, -0.1]); } S.box('#39404f', AD_W + 0.24, AD_H + 0.24, 0.14, 0, 0.78, -0.05, { under: true }); });
  const adSign = sign('ad0', boardM, AD_W, AD_H, 0, 0.9 + AD_H / 2, 0.05); sign('ad3', boardM.clone().multiply(T(0, 0, 0, Math.PI)), AD_W, AD_H, 0, 0.9 + AD_H / 2, 0.14);
  end(); solid(-10.3, 8.1, 3.0, 1.6, 6);
  wp.set(0, 2, 0.9).applyMatrix4(boardM); halo(wp.x, wp.y, wp.z, '#ffffff', 0.35);

  // bldg7: the hotel
  const HOTEL = { x: -10.9, z: 3.5 }, hotelM = T(HOTEL.x, KERB, HOTEL.z);
  begin();
  all(hotelM, () => {
    const X = 2.2, Z = 1.75, wall = '#4f9fd8', trim = '#fdf3df';
    S.box(wall, X * 2, 8.6, Z * 2, 0, 0, 0, { ao: 0.14, top: '#c9bda8' }); for (const y of [1.65, 8.6]) S.box(trim, X * 2 + 0.26, 0.24, Z * 2 + 0.26, 0, y, 0, { top: y > 2 ? '#c9bda8' : trim });
    for (const a of [-1, 1]) for (const b of [-1, 1]) S.box(trim, 0.24, 8.6, 0.24, a * (X - 0.04), 0, b * (Z - 0.04));
    grid(hotelM, X, Z, 2.2, 6, 1.06, [4, 3], 0.56, 0.68, { sill: trim, glass: '#a5dcef', p: 0.66 });
    S.m = D.m = E.m = hotelM;
    S.m = D.m = E.m = null; grid(hotelM, X, Z, 0.4, 1, 1, [4, 3], 0.7, 0.95, { sill: trim, p: 0.95, glass: '#a5dcef' }); S.m = D.m = E.m = hotelM;
    S.box('#ff6f61', 2.2, 1.3, 1.9, -0.7, 8.84, -0.3, { top: '#d9584c' }); S.cyl('#e9e4d8', 0.42, 0.42, 0.5, 8, 1.4, 8.84, -0.9);
    S.box('#2a1238', 0.95, 4.2, 0.26, X + 0.35, 4.6, Z - 0.35, { under: true });
  });
  neonSigns[0] = [sign('hotel', hotelM, 0.86, 4.0, 2.2 + 0.35, 6.7, 1.75 - 0.2), sign('hotel', hotelM.clone().multiply(T(0, 0, 0, Math.PI)), 0.86, 4.0, -2.55, 6.7, -1.75 + 0.5)];
  end(); solid(HOTEL.x, HOTEL.z, 2.3, 1.85, 9.5);
  halo(HOTEL.x + 2.55, 6.8, HOTEL.z + 1.9, '#ff4a98', 0.9); halo(HOTEL.x + 2.55, 5.3, HOTEL.z + 1.9, '#ff4a98', 0.6);

  // ---------------------------------------------------------- elevated railway
  const STEEL = '#3f9a8d', STEEL2 = '#35877c';
  function viaduct(x0, x1, color = STEEL) {
    const w = x1 - x0, x = (x0 + x1) / 2;
    for (const z of [-1, 1]) S.box(color, w, 0.42, 0.14, x, L_Y - 0.42, L_Z + z * 0.95, { under: true });
    S.box('#8a7a68', w, 0.12, 1.8, x, L_Y - 0.2, L_Z, { under: true });
    for (const z of [-0.42, 0.42]) D.box('#c9d2da', w, 0.1, 0.07, x, L_Y - 0.08, L_Z + z);
    for (let i = Math.ceil(x0); i < x1; i += Math.abs(i) < 40 ? 1 : 2) flat('#6b5644', i, L_Z, 0.26, 1.5, L_Y - 0.065);
  }
  viaduct(-20.5, 20.5);
  for (const x of [-18.9, -13, -9, -5.2, -2.3, 2.3, 5.4, 9.4, 13, 18.6]) { for (const z of [-1, 1]) { S.box(STEEL2, 0.2, L_Y - 0.42, 0.2, x, 0, L_Z + z * 0.95); S.box(STEEL2, 0.42, 0.2, 0.42, x, 0, L_Z + z * 0.95); } S.box(STEEL2, 0.18, 0.22, 2.0, x, L_Y - 0.64, L_Z, { under: true }); }
  viaduct(-70, -20.5); for (let x = -25; x > -58; x -= 5.5) for (const z of [-1, 1]) S.beam(STEEL2, 0.16, [x, WATER_Y - 0.6, L_Z + z * 1.25], [x, L_Y - 0.4, L_Z + z * 0.8]);
  // Station: platform, canopy and a stair down to the pavement
  const STN = { x0: 4.4, x1: 11.4, z: L_Z - 1.75 };
  {
    const w = STN.x1 - STN.x0, x = (STN.x0 + STN.x1) / 2, m = T();
    S.box('#d9cdbb', w, 0.2, 1.3, x, L_Y, STN.z, { under: true }); D.box('#ffd23c', w, 0.02, 0.1, x, L_Y + 0.2, STN.z + 0.56);
    for (let i = 0; i < 5; i++) { const px = STN.x0 + 0.5 + i * (w - 1) / 4; S.box('#e8653c', 0.1, 1.75, 0.1, px, L_Y + 0.2, STN.z - 0.25); if (i % 2) S.box(STEEL2, 0.2, L_Y, 0.2, px, 0, STN.z - 0.3); }
    S.quad([STN.x0, L_Y + 1.85, STN.z + 0.75], [STN.x1, L_Y + 1.85, STN.z + 0.75], [STN.x1, L_Y + 2.15, STN.z - 0.7], [STN.x0, L_Y + 2.15, STN.z - 0.7], '#e8653c');
    S.box('#fff1d4', w + 0.1, 0.16, 0.08, x, L_Y + 1.76, STN.z + 0.76, { under: true });
    S.box('#fff1d4', w, 0.7, 0.08, x, L_Y + 0.2, STN.z - 0.62); sign('station', m, 2.7, 0.45, x, L_Y + 2.12, STN.z + 0.83); S.box('#1f5fa8', 2.8, 0.52, 0.06, x, L_Y + 1.86, STN.z + 0.78);
    for (let i = 0; i < 4; i++) { bulb(STN.x0 + 0.9 + i * 1.75, L_Y + 1.8, STN.z, 0.09, '#fff0c0', 'steady'); }
    halo(x, L_Y + 1.5, STN.z + 0.3, '#ffe0a0', 0.5);
    for (let i = 0; i < 9; i++) S.box('#cfc2ae', 0.36, 0.1, 0.8, STN.x1 + 0.2 + i * 0.3, L_Y - 0.1 - i * 0.4, STN.z, { under: true }); D.beam('#e8653c', 0.05, [STN.x1, L_Y + 0.6, STN.z + 0.4], [STN.x1 + 2.7, 0.75, STN.z + 0.4]);
  }
  // Suspension bridge to the east
  {
    const RED = '#ec6a4a', y = L_Y; viaduct(20.5, 70, RED);
    const TX = [21.6, 50], TOP = 8.7, cable = (x) => { // main cable height
      if (x < TX[0]) { return TOP; }
      if (x > TX[1]) { const f = clamp01((58 - x) / (58 - TX[1])); return lerp(y, TOP, Math.pow(f, 1.4)); }
      const f = (x - 35.8) / 14.2; return lerp(y + 0.75, TOP, f * f);
    };
    for (const x of TX) { for (const z of [-1, 1]) S.box(RED, 0.5, TOP + 2.6, 0.42, x, -2, L_Z + z * 1.3); for (const h of [2.5, 6.4, 8.2]) S.box('#d9583a', 0.42, 0.42, 2.3, x, h, L_Z, { under: true }); S.box('#cbb898', 2.2, 1.6, 4.4, x, WATER_Y - 0.6, L_Z); bulb(x, TOP + 0.85, L_Z - 1.3, 0.12, '#ff4a3a', 'beacon'); bulb(x, TOP + 0.85, L_Z + 1.3, 0.12, '#ff4a3a', 'beacon'); }
    for (const z of [L_Z - 1.3, L_Z + 1.3]) for (let x = TX[0]; x < 57.4; x += 1.42) {
      S.beam(RED, 0.09, [x, cable(x), z], [x + 1.42, cable(x + 1.42), z], 3);
      if (cable(x) > y + 0.4) D.strap('#ffd9c2', cable(x) - y + 0.1, [x - 0.03, y - 0.1, z], [x + 0.03, y - 0.1, z]);
      E.geo(prep(new THREE.TetrahedronGeometry(0.15, 0), K('#fff4d6')).translate(x, cable(x) + 0.14, z));
      if (z > L_Z && Math.round(x) % 4 === 0) streak(x, z + 0.6, x, z + 5, 1.1, '#ffcf8a', 0.4);
    }
  }
  // Gatehouses where the railway meets each shore: the train vanishes inside
  for (const sd of [-1, 1]) all(T(sd * 71, 0, L_Z), () => { S.box(sd > 0 ? '#e58a6a' : '#7fb8b0', 9, 10, 11, 0, 6.2, 0, { ao: 0.1, under: true }); for (const z of [-1, 1]) S.box(sd > 0 ? '#e58a6a' : '#7fb8b0', 9, 6.2, 3.9, 0, 0, z * 3.55, { ao: 0.1 }); S.box('#fdf3df', 9.6, 0.6, 11.6, 0, 16.2, 0); D.box('#4a4a5a', 8.6, 6.2, 3.2, sd * 1.5, 0, 0); grid(T(sd * 71, 0, L_Z), 4.5, 5.5, 7, 4, 2.2, 5, 1.1, 1.45, { sides: [sd > 0 ? 3 : 1] }); });

  // ---------------------------------------------------------- the park
  const LAWN_Y = KERB + 0.07, BLOSSOM = ['#ff9ec0', '#ffc1d6'];
  G.slab(rrect(5.2, 4.0, 1.0, 3, 8.05, 5.7), KERB, LAWN_Y, '#7cc05a', '#e9dfcc');
  for (let i = 0; i < 90; i++) { const x = 3.4 + rand() * 9.3, z = 2.2 + rand() * 7, a = rand() * TAU, r = 0.35 + rand() * 0.4, y = LAWN_Y + 0.006; const p = (k) => [x + Math.cos(a - k * 2.1) * r, y, z + Math.sin(a - k * 2.1) * r]; D.tri(p(0), p(1), p(2), jit(rand() < 0.5 ? '#8bcf66' : '#6db24e', 0.04)); }
  const pathY = LAWN_Y + 0.02, PATH_C = '#f0dfb8';
  const band = (cx, cz, rx, rz, w, n = 28) => { for (let i = 0; i < n; i++) { const p = (k, o) => { const a = (k / n) * TAU; return [cx + Math.cos(a) * (rx + o), pathY, cz + Math.sin(a) * (rz + o)]; }; D.quad(p(i + 1, 0), p(i, 0), p(i, w), p(i + 1, w), jit(PATH_C, 0.025)); } };
  band(POND.x, POND.z, POND.rx + 0.55, POND.rz + 0.55, 0.8);
  for (const [ax, az, bx, bz] of [[2.6, 5.5, 5.5, 5.5], [11.9, 5.5, 13.5, 5.5], [8.7, 1.5, 8.7, 3.3], [8.7, 7.8, 8.7, 9.9]]) { const h = az === bz; flat(PATH_C, (ax + bx) / 2, (az + bz) / 2, h ? bx - ax : 0.8, h ? 0.8 : bz - az, pathY - 0.005); }
  D.slab(oval(4.0, 5.5, 1.15, 1.15, 12), 0, pathY + 0.004, '#f6e9c9'); D.slab(oval(4.0, 5.5, 0.6, 0.6, 8), 0, pathY + 0.012, '#e8a06a');
  D.slab(oval(POND.x, POND.z, POND.rx + 0.22, POND.rz + 0.22, 20), 0, LAWN_Y + 0.05, '#cfc2a8'); D.slab(oval(POND.x, POND.z, POND.rx, POND.rz, 20), 0, LAWN_Y + 0.075, '#4fbfdd');
  D.slab(oval(POND.x, POND.z, POND.rx * 0.62, POND.rz * 0.62, 14), 0, LAWN_Y + 0.085, '#7fd6ea');
  for (let i = 0; i < 15; i++) { const a = (i / 15) * TAU, k = 0.17 + rand() * 0.1; S.ball(jit('#c9c2b4', 0.08), k * 1.3, k * 0.8, k, POND.x + Math.cos(a) * (POND.rx + 0.15), LAWN_Y + 0.08, POND.z + Math.sin(a) * (POND.rz + 0.15)); }
  for (const [x, z] of [[7.1, 6.3], [10.4, 4.7], [10.2, 6.4]]) { D.cyl('#58b04f', 0.24, 0.24, 0.03, 7, x, LAWN_Y + 0.09, z); D.ball('#ff9ec0', 0.09, 0.08, 0.09, x, LAWN_Y + 0.16, z); }
  // fountain in the pond
  S.cyl('#f0e8da', 0.85, 0.95, 0.4, 10, POND.x, LAWN_Y, POND.z, { top: '#7fdcf0' }); S.cyl('#f0e8da', 0.16, 0.24, 0.75, 8, POND.x, LAWN_Y + 0.4, POND.z); S.cyl('#f0e8da', 0.5, 0.18, 0.2, 10, POND.x, LAWN_Y + 1.1, POND.z, { top: '#9fe6f4' }); S.cyl('#f0e8da', 0.1, 0.13, 0.4, 6, POND.x, LAWN_Y + 1.3, POND.z);
  pool(POND.x, POND.z, 3.0, '#48c8ff', 0.6, LAWN_Y + 0.11);
  const jet = new THREE.Vector3(POND.x, LAWN_Y + 1.75, POND.z);
  // flower beds, benches
  for (const [x, z, w, d] of [[5.0, 2.45, 1.7, 0.6], [11.0, 2.45, 1.7, 0.6], [5.9, 9.05, 1.8, 0.6], [11.2, 9.05, 1.8, 0.6]]) { D.box('#8a5f3c', w, 0.1, d, x, LAWN_Y, z); for (let i = 0; i < 9; i++) D.geo(prep(new THREE.TetrahedronGeometry(0.17, 0), K(pick(['#ff5f7f', '#ffd23c', '#ffffff', '#c77dff', '#ff9a3c']))).translate(x + (rand() - 0.5) * (w - 0.2), LAWN_Y + 0.2, z + (rand() - 0.5) * (d - 0.2))); }
  const bench = (x, z, ry, y = KERB) => all(T(x, y, z, ry), () => { S.box('#c98a4f', 0.95, 0.07, 0.32, 0, 0.26, 0, { under: true }); S.box('#c98a4f', 0.95, 0.24, 0.06, 0, 0.38, -0.17); for (const s of [-1, 1]) S.quad([s * 0.36 - 0.05, 0, 0.1], [s * 0.36 + 0.05, 0, 0.1], [s * 0.36 + 0.05, 0.26, 0.1], [s * 0.36 - 0.05, 0.26, 0.1], '#4a5160'); });
  bench(7.4, 8.25, Math.PI, LAWN_Y); bench(10.2, 8.2, Math.PI + 0.3, LAWN_Y); bench(12.6, 4.3, -Math.PI / 2, LAWN_Y); bench(7.0, 2.75, 0.15, LAWN_Y); bench(10.3, 2.8, -0.15, LAWN_Y);
  for (const [x, z, r] of [[19.2, 3.2, Math.PI / 2], [19.2, -8, Math.PI / 2], [-19.2, -6, -Math.PI / 2], [6, 15.9, 0], [-7, 15.9, 0], [-6, -15.9, Math.PI], [8, -15.9, Math.PI]]) bench(x, z, r + Math.PI);

  // food cart on the corner of the park
  const cartM = T(3.35, KERB, 8.8, -0.5 + Math.PI / 2 + 0.25);
  all(cartM, () => {
    S.box('#e8453c', 1.35, 0.55, 0.7, 0, 0.3, 0, { under: true }); S.box('#fff1d4', 1.42, 0.07, 0.78, 0, 0.85, 0); for (const x of [-0.55, 0.55]) S.box('#c9d2da', 0.05, 0.75, 0.05, x, 0.9, -0.28);
    for (let i = 0; i < 6; i++) { const u = -0.65 + i * 0.26; S.quad([u - 0.13, 1.5, 0.55], [u + 0.13, 1.5, 0.55], [u + 0.13, 1.75, -0.45], [u - 0.13, 1.75, -0.45], i % 2 ? '#ffffff' : '#ffb52e'); }
    for (const x of [-0.4, 0.4]) S.geo(prep(new THREE.CylinderGeometry(0.22, 0.22, 0.06, 8).rotateX(Math.PI / 2), K('#39404f')).translate(x, 0.22, 0.37)); S.cyl('#c9d2da', 0.17, 0.17, 0.2, 7, 0.35, 0.92, 0); D.ball('#e2703a', 0.2, 0.08, 0.08, -0.25, 0.97, 0.05); D.ball('#ffd98c', 0.22, 0.06, 0.12, -0.25, 0.93, 0.05);
  });
  const cartAt = new THREE.Vector3(0.35, 1.2, 0).applyMatrix4(cartM);

  // ---------------------------------------------------------- ferris wheel on its own little pier
  const FW = { x: -23.6, z: 6.5, y: 3.35, r: 2.35, ry: 0.72 };
  G.slab([[-19.6, 3.6], [-27, 3.6], [-27, 9.4], [-19.6, 9.4]], -0.25, KERB + 0.01, '#c79a66', '#a87c4c');
  for (let i = 0; i < 8; i++) { flat('#b3854f', -20.4 - i * 0.9, 6.5, 0.07, 5.7, KERB + 0.025); if (i % 2) for (const z of [3.8, 9.2]) S.cyl('#8a6238', 0.16, 0.16, 1.6, 5, -20 - i * 0.95, WATER_Y - 0.6, z); }
  all(T(FW.x, KERB, FW.z, FW.ry), () => { for (const z of [-0.75, 0.75]) for (const x of [-1.15, 1.15]) S.beam('#fdf3df', 0.1, [x, 0, z * 1.25], [0, FW.y - KERB, z * 0.6]); S.box('#e8453c', 3.0, 0.22, 2.3, 0, 0, 0); });
  { // ticket booth with the sign
    const m = T(-20.9, KERB, 8.3, 0.7); all(m, () => { S.box('#4fc0a8', 1.0, 1.25, 0.9, 0, 0, 0); S.cyl('#e8453c', 0, 0.85, 0.55, 4, 0, 1.25, 0, { turn: 0.5 }); E.quad([-0.3, 0.6, 0.47], [0.3, 0.6, 0.47], [0.3, 1.0, 0.47], [-0.3, 1.0, 0.47], '#ffdc92'); });
    const p = T(-20.2, KERB, 6.4, 0.9); all(p, () => { for (const x of [-1.0, 1.0]) S.box('#fdf3df', 0.12, 2.2, 0.12, x, 0, 0); S.box('#12305c', 2.2, 0.72, 0.1, 0, 1.95, 0, { under: true }); }); sign('pier', p, 2.05, 0.62, 0, 2.31, 0.07); sign('pier', p.clone().multiply(T(0, 0, 0, Math.PI)), 2.05, 0.62, 0, 2.31, 0.07);
    pool(-21.5, 6.6, 2.6, '#ffb04a', 0.7);
  }
  const wheel = new THREE.Group(), wheelBase = new THREE.Group();
  wheelBase.position.set(FW.x, FW.y, FW.z); wheelBase.rotation.y = FW.ry; wheelBase.add(wheel); group.add(wheelBase);
  const wheelBulbMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const CAB = 8;
  {
    const g = sink(), b = sink();
    for (const z of [-0.34, 0.34]) { g.geo(prep(new THREE.TorusGeometry(FW.r, 0.07, 3, 24), K('#fdf3df')).translate(0, 0, z)); for (let i = 0; i < CAB; i++) { const a = (i / CAB) * TAU; g.beam(i % 2 ? '#ff6f91' : '#4fb4ff', 0.04, [0, 0, z], [Math.cos(a) * FW.r, Math.sin(a) * FW.r, z]); } }
    g.geo(prep(new THREE.CylinderGeometry(0.3, 0.3, 0.95, 8).rotateX(Math.PI / 2), K('#ffd23c')));
    for (let i = 0; i < 24; i++) { const a = ((i + 0.5) / 24) * TAU; for (const z of [-0.45, 0.45]) b.geo(prep(new THREE.OctahedronGeometry(0.1, 0), K(PARTY[i % 6])).translate(Math.cos(a) * FW.r, Math.sin(a) * FW.r, z)); }
    wheel.add(mesh(g.done(), movMat, true, false), new THREE.Mesh(b.done(), wheelBulbMat));
  }
  const inst = (geom, mat, n, cast = true) => { const m = new THREE.InstancedMesh(geom, mat, n); m.castShadow = cast; m.frustumCulled = false; group.add(m); return m; };
  const cabins = (() => { const g = sink(); g.box('#ffffff', 0.62, 0.34, 0.6, 0, -0.62, 0, { under: true }); g.cyl('#ffffff', 0, 0.5, 0.26, 4, 0, -0.12, 0, { turn: 0.5 }); for (const x of [-0.27, 0.27]) g.strap('#e8e4da', 0.36, [x, -0.34, -0.25], [x, -0.34, -0.17]).strap('#e8e4da', 0.36, [x, -0.34, 0.17], [x, -0.34, 0.25]); const m = inst(g.done(), movMat, CAB, false); for (let i = 0; i < CAB; i++) m.setColorAt(i, K(PARTY[i % 6])); return m; })();
  halo(FW.x + 0.6, FW.y, FW.z + 0.6, '#ff8ac0', 0.35);
  streak(-27, 6.5, -34, 7.4, 2.4, '#ff7ac0', 0.35); streak(-24, 9.6, -26, 15.5, 1.8, '#5fc8ff', 0.3);

  // ---------------------------------------------------------- street furniture
  const LAMPS = [[-1.78, 9.8], [1.78, 1.6], [1.78, 7.2], [-1.78, -9.8], [1.78, -3.6], [1.78, -9.6], [-8.0, 10.72], [-14.2, 9.8], [-14.2, 1.6], [-14.2, -3.6], [-8.4, -2.7], [14.2, 1.6], [14.2, 9.8], [8.7, 10.72], [14.2, -3.6], [8.4, -10.72], [-8.4, -10.72],
    [18.4, 0.9], [18.4, 10.2], [18.4, -6.2], [-18.4, 1.2], [-18.4, -7], [9.8, 14.9], [3.2, 14.9], [-3.2, 14.9], [-10.4, 14.9], [9.8, -14.9], [-10, -14.9]];
  const LAMP_H = 2.3;
  for (const [x, z] of LAMPS) {
    S.cyl('#33506a', 0.045, 0.08, LAMP_H - 0.14, 4, x, KERB, z, { open: true }); E.cyl('#ffffff', 0.17, 0.11, 0.3, 6, x, LAMP_H, z, { open: true }); D.cyl('#33506a', 0, 0.22, 0.16, 6, x, LAMP_H + 0.3, z);
    halo(x, LAMP_H + 0.15, z, '#ffb54e', 0.85); pool(x, z, 2.1, '#ffa850', 0.72);
  }
  for (const [x, z] of LAMPS.slice(17)) { const L = Math.hypot(x / 20, z / 16.5), ax = Math.abs(x) > 17, sx = ax ? Math.sign(x) * 20.2 : x, sz = ax ? z : Math.sign(z) * 16.7; if (L) streak(sx, sz, sx + (ax ? Math.sign(x) * 6 : 0), sz + (ax ? 0 : Math.sign(z) * 6), 1.9, '#ffb45c', 0.42); }

  // Traffic lights: one post on each corner of both junctions. Lamps are bulbs; junction 0 is south (nearest the park).
  const TL = [{ z: RZ }, { z: -RZ }].map((q, j) => {
    const lamps = [];
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz], n) => { // n even: seen by the ring road, odd: by the avenue
      const x = sx * 2.05, z = q.z + sz * 2.05, ring = n % 2 === 0, dir = ring ? [sx, 0] : [0, sz];
      S.cyl('#39404f', 0.05, 0.07, 2.0, 5, x, KERB, z); S.box('#39404f', 0.3, 0.82, 0.3, x, KERB + 1.9, z, { under: true });
      for (let k = 0; k < 3; k++) lamps.push([bulb(x + dir[0] * 0.16, KERB + 2.57 - k * 0.24, z + dir[1] * 0.16, 0.1, '#000000', 'traffic'), ring, k]);
    });
    return { z: q.z, lamps, phase: j ? 2 : 0, t: j * 2, j };
  });
  // hydrants, bins, post boxes, planters, parked cars under the tracks
  for (const [x, z] of [[-1.82, 6.4], [14.18, 7.6], [-14.15, -8], [1.82, -5]]) { S.cyl('#e8453c', 0.1, 0.12, 0.34, 6, x, KERB, z); D.ball('#e8453c', 0.11, 0.09, 0.11, x, KERB + 0.36, z); }
  for (const [x, z] of [[-6.8, 10.65], [1.86, 3.0], [-14.12, 5.6]]) { S.box('#2f6fd0', 0.34, 0.55, 0.32, x, KERB, z); D.box('#2a62b8', 0.36, 0.12, 0.34, x, KERB + 0.55, z); }
  // string lights from the cafe to the corner of the theatre, over the pavement tables
  for (const [a, b] of [[[-3.6, 3.0, 5.8], [-1.76, 2.5, 7.2]], [[-1.76, 2.5, 7.2], [-1.76, 2.5, 9.0]], [[-1.76, 2.5, 9.0], [-3.7, 3.0, 9.2]]]) for (let i = 0; i <= 7; i++) { const f = i / 7; bulb(lerp(a[0], b[0], f), lerp(a[1], b[1], f) - 0.35 * 4 * f * (1 - f), lerp(a[2], b[2], f), 0.07, PARTY[i % 6], 'twinkle', i); }
  for (const z of [7.2, 9.0]) D.cyl('#33506a', 0.03, 0.04, 2.5, 4, -1.76, KERB, z);
  // steaming street vent, orange and white
  const VENT = [-3.2, 0.6]; S.cyl('#ff8a3c', 0.17, 0.2, 0.4, 7, VENT[0], 0.0, L_Z + 0.3 + 0.9, { alt: '#fff6e4' }); S.cyl('#fff6e4', 0.15, 0.17, 0.4, 7, VENT[0], 0.4, L_Z + 1.2);
  // ferry landing on the east quay, balloons for sale by the pier
  G.slab([[19.6, 6.2], [23.2, 6.2], [23.2, 8.8], [19.6, 8.8]], -0.3, KERB + 0.01, '#c79a66', '#a87c4c'); for (const z of [6.4, 8.6]) S.cyl('#8a6238', 0.15, 0.15, 2.1, 5, 23, WATER_Y - 0.6, z);
  { const [x, z] = [-18.9, 10.6]; D.cyl('#c98a4f', 0.03, 0.03, 1.1, 4, x, KERB, z); PARTY.forEach((c, i) => { const a = i * 1.05, bx = x + Math.cos(a) * 0.32, bz = z + Math.sin(a) * 0.32, by = 1.85 + (i % 3) * 0.28; S.ball(c, 0.2, 0.25, 0.2, bx, by, bz); D.beam('#ffffff', 0.012, [x, 1.2, z], [bx, by - 0.2, bz]); }); }

  // ---------------------------------------------------------- trees: one instanced mesh
  const TREES = [[4.1, 3.5, 1.05, 0], [12.4, 3.2, 1.1, 1], [12.3, 7.9, 1.0, 2], [5.0, 8.0, 0.95, 1], // the four in the park that have their own names
    [6.2, 3.4, 0.7, 2], [12.7, 9.0, 0.7, 0], [-3.6, -10.68, 0.62, 0], [-6.6, -10.68, 0.62, 0], [-12.4, -10.68, 0.62, 1], [4, -10.68, 0.62, 0], [8.6, -9.4, 0.9, 1], [8.4, -4.2, 0.75, 0],
    [18.9, 13.2, 0.95, 0], [19, 5, 0.85, 0], [18.9, -4, 0.9, 0], [18.9, -11.2, 0.95, 1], [12.6, 15.5, 0.9, 0], [-13.4, 15.3, 0.95, 0], [-17.8, 13.8, 0.9, 1], [-18.9, -3.6, 0.9, 0], [-18.9, -10.4, 0.95, 0], [-14, -15.3, 0.9, 0], [5.4, -15.3, 0.9, 1], [13.4, -15.3, 0.95, 0], [-5, 15.9, 0.75, 1]];
  const TREE_C = ['#8fd06a', '#a8dc72', '#ffb4cc'];
  const trees = inst((() => { const g = sink(); g.cyl('#8a6a4a', 0.07, 0.11, 0.8, 5, 0, 0, 0); g.ball('#ffffff', 0.72, 0.62, 0.72, 0, 1.15, 0); g.ball('#ededed', 0.52, 0.5, 0.52, 0.1, 1.65, 0.05); return g.done(); })(), cityMat, TREES.length);
  TREES.forEach((q, i) => trees.setColorAt(i, jit(q[3] === 2 ? pick(BLOSSOM) : TREE_C[q[3]], 0.08)));
  const shake = new Float32Array(TREES.length), dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';
  function placeTree(i, t) {
    const [x, z, s] = TREES[i], k = shake[i];
    dummy.position.set(x, KERB, z); dummy.rotation.set(Math.cos(t * 21) * 0.09 * k, i * 1.7, Math.sin(t * 25) * 0.13 * k); dummy.scale.setScalar(s * 1.12); dummy.updateMatrix(); trees.setMatrixAt(i, dummy.matrix); trees.instanceMatrix.needsUpdate = true;
  }
  TREES.forEach((_, i) => placeTree(i, 0));

  // ---------------------------------------------------------- the skyline: every far tower in one textured mesh
  const farTex = (() => {
    const mk = () => { const cv = document.createElement('canvas'); cv.width = cv.height = 512; return [cv, cv.getContext('2d')]; };
    const [dayC, d] = mk(), [litC, l] = mk();
    d.fillStyle = '#ffffff'; d.fillRect(0, 0, 512, 512); l.fillStyle = '#000000'; l.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) { // left half: punched windows; right half: glass bands
      const [x, y, w, h] = i < 8 ? [8, 6, 16, 19] : [2, 6, 28, 19], v = 120 + rand() * 45;
      d.fillStyle = `rgb(${v * 0.82 | 0},${v * 1.05 | 0},${v * 1.28 | 0})`; d.fillRect(i * 32 + x, j * 32 + y, w, h);
      if (rand() < 0.56) { l.fillStyle = rand() < 0.14 ? pick(['#a8d8ff', '#ffb0d8', '#9affe0']) : pick(['#ffd27a', '#ffc45e', '#ffe6a8']); l.fillRect(i * 32 + x, j * 32 + y, w, h); }
    }
    return [dayC, litC].map((cv) => { const t = new THREE.CanvasTexture(cv); t.wrapT = t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; });
  })();
  const farMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: farTex[0], emissiveMap: farTex[1], emissive: '#000000' });
  {
    const pos = [], uv = [], col = [], PAL = ['#f6d9b0', '#e9a58c', '#a9cfe6', '#c9d6de', '#f3c98a', '#b9d9c6', '#d8b9d8', '#fbeedb', '#8fb9d6', '#e6b8a2'];
    const CLUSTERS = [[-52, -92, 30, 38], [-108, -30, 24, 34], [88, -70, 26, 36], [-90, 70, 24, 32], [104, 40, 22, 32], [30, 105, 24, 34]]; // x, z, extra height, spread
    const tower = (x, z, w, d, y0, h, c) => { // walls that face away from the harbour are never seen, so they are left out
      const X = w / 2, Z = d / 2, y1 = y0 + h, cols = Math.min(Math.max(Math.round(w / 1.25), 3), 8), rows = Math.max(1, Math.round(h / 1.7)), half = rand() < 0.6 ? 0 : 0.5, u0 = half + Math.floor(rand() * (9 - cols)) / 16, v0 = Math.floor(rand() * 16) / 16, u1 = u0 + cols / 16, v1 = v0 + rows / 16;
      const P = [[x - X, z + Z], [x + X, z + Z], [x + X, z - Z], [x - X, z - Z]];
      for (let i = 0; i < 4; i++) { const a = P[i], b = P[(i + 1) % 4], [nx, nz] = FACES[i]; if (nx * a[0] + nz * a[1] > 48) continue; for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b); pos.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y0, a[1], b[0], y1, b[1], a[0], y1, a[1]); uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1); }
      const r = [[0, 1, 2], [0, 2, 3]]; for (const t of r) for (const i of t) { pos.push(P[i][0], y1, P[i][1]); uv.push(0.002, 0.002); }
      for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b);
    };
    for (let gx = -23; gx <= 23; gx++) for (let gz = -23; gz <= 23; gz++) {
      const x = gx * 8.4 + (rand() - 0.5) * 1.6, z = gz * 8.4 + (rand() - 0.5) * 1.6, r = Math.hypot(x, z);
      if (r < 64.5 || r > 190 || (Math.abs(x) < 9.5 && Math.abs(z) < 92) || (Math.abs(z - L_Z) < 9.5 && Math.abs(x) < 80) || rand() > (r < 84 ? 0.8 : r < 112 ? 0.38 : 0.16)) continue;
      let h = 2.6 + rand() * 3.6; for (const [cx, cz, top, s] of CLUSTERS) h += top * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (s * s)) * (0.25 + rand() * 0.9);
      h *= smoothstep(56, 88, r) * 0.6 + 0.5;
      const w = 4.6 + rand() * 2.6, d = 4.6 + rand() * 2.6, c = jit(pick(PAL), 0.07);
      if (h > 13 && rand() < 0.6) { const k = 0.55 + rand() * 0.2; tower(x, z, w, d, 0, h * k, c); tower(x, z, w * 0.66, d * 0.66, h * k, h * (1 - k), c); if (rand() < 0.5) tower(x, z, 0.5, 0.5, h, 4 + rand() * 3, K('#fff3d6')); } else tower(x, z, w, d, -0.1, h, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
    group.add(mesh(g, farMat, false, false));
    for (let i = 0; i < 38; i++) { const a = rand() * TAU, r = 59.4 + rand() * 3.6, x = Math.cos(a) * r, z = Math.sin(a) * r, s = 1 + rand() * 0.8; if (Math.abs(x) > 7 && Math.abs(z - L_Z) > 7) G.ball(jit(rand() < 0.5 ? '#79b45c' : '#8cc268', 0.08), s, s * 1.1, s, x, s * 0.8, z); } // trees along the shore
    for (let i = 0; i < 54; i++) { const a = (i / 54) * TAU + rand() * 0.06, r = 55.2; streak(Math.cos(a) * r, Math.sin(a) * r, Math.cos(a) * (r - 7 - rand() * 7), Math.sin(a) * (r - 7 - rand() * 7), 1.8 + rand() * 2, pick(['#ffc46a', '#ffd890', '#ff9a5a', '#8fc8ff', '#ff8ac0']), 0.42 + rand() * 0.25); }
  }

  // ---------------------------------------------------------- build the static meshes
  const land = mesh(G.done(), landMat, false, true);
  const scenery = mesh(S.done(), cityMat, true, true);
  const detail = mesh(D.done(), cityMat, false, true);
  group.add(land, scenery, detail);
  const glows = new THREE.Mesh(E.done(), glowMat); group.add(glows);
  const paneGeo = (() => {
    const pos = new Float32Array(panes.length * 18), col = new Float32Array(panes.length * 18);
    panes.forEach(({ q }, i) => { [0, 1, 2, 0, 2, 3].forEach((v, k) => pos.set(q[v], i * 18 + k * 3)); });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  })();
  group.add(new THREE.Mesh(paneGeo, litMat));
  let paneWin = -1;
  const paintPane = (i) => { const { g, g2, c } = panes[i], a = paneGeo.attributes.color.array; [g, g, g2, g, g2, g2].forEach((d, k) => { const o = i * 18 + k * 3; a[o] = lerp(d.r, c.r, paneWin); a[o + 1] = lerp(d.g, c.g, paneWin); a[o + 2] = lerp(d.b, c.b, paneWin); }); };
  function paintPanes(win) { if (Math.abs(win - paneWin) < 0.03) return; paneWin = win; for (let i = 0; i < panes.length; i++) paintPane(i); paneGeo.attributes.color.clearUpdateRanges(); paneGeo.attributes.color.needsUpdate = true; }
  const showGeo = new THREE.BufferGeometry(); showGeo.setAttribute('position', paneGeo.attributes.position); showGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(panes.length * 18), 3));
  const show = new THREE.Mesh(showGeo, showMat); show.renderOrder = 2; show.visible = false; show.frustumCulled = false; group.add(show);
  const softGeo = new THREE.BufferGeometry(); for (const [k, n] of [['pos', 3], ['uv', 2], ['col', 3]]) softGeo.setAttribute({ pos: 'position', uv: 'uv', col: 'color' }[k], new THREE.Float32BufferAttribute(soft[k], n));
  const softMat = new THREE.MeshBasicMaterial({ map: dot, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const addMesh = new THREE.Mesh(softGeo, softMat); addMesh.renderOrder = 1; addMesh.frustumCulled = false; group.add(addMesh);
  const signGeo = (() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(sg.pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(sg.uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(sg.n * 12).fill(1), 3)); g.setIndex(sg.idx); return g; })();
  group.add(new THREE.Mesh(signGeo, signMat));
  const signLevel = (i, v) => { const c = signGeo.attributes.color; for (let k = 0; k < 4; k++) c.setXYZ(i * 4 + k, v, v, v); c.needsUpdate = true; };
  const haloMat = new THREE.PointsMaterial({ map: dot, vertexColors: true, size: 2.7, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const haloPts = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(halos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(haloCol, 3)), haloMat);
  haloPts.renderOrder = 2; group.add(haloPts);

  // ---------------------------------------------------------- traffic
  const ROUTES = [ // right-hand traffic: anticlockwise on the outer lane, clockwise on the inner, and both ways over the bridges
    route(rrect(RX + 0.8, RZ + 0.8, 3.0, 6)), route(rrect(RX - 0.8, RZ - 0.8, 1.6, 5).reverse()), route([[0.8, FAR], [0.8, -FAR]], false), route([[-0.8, -FAR], [-0.8, FAR]], false)];
  ROUTES.forEach((r, i) => { // where each route must stop for a red light: [distance along, junction]
    r.stops = []; const inside = (k) => (i < 2 ? Math.abs(r.xs[k]) < 3.05 : Math.abs(Math.abs(r.zs[k]) - RZ) < 3.05);
    for (let k = 1; k <= r.n; k++) if (inside(k) && !inside(k - 1)) r.stops.push([(k / r.n) * r.len, r.zs[k] > 0 ? 0 : 1]);
    r.cars = [];
  });
  const wheelsOf = (g, L, w, r = 0.2) => { for (const z of [-1, 1]) for (const x of [-1, 1]) { // outer disc and tread only
    const X = x * (w / 2 + 0.04), X2 = x * (w / 2 - 0.1), P = Array.from({ length: 7 }, (_, i) => [r + Math.sin((i / 6) * TAU) * r, z * L * 0.3 + Math.cos((i / 6) * TAU) * r]), at = (i, q) => [q, P[i][0], P[i][1]];
    for (let i = 0; i < 6; i++) { g.quad(at(i, X), at(i + 1, X), at(i + 1, X2), at(i, X2), '#2b3040'); if (i && i < 5) g.tri(at(0, X), at(i, X), at(i + 1, X), '#4a5166'); }
  } };
  const carGeo = (taxi) => {
    const g = sink(), c = taxi ? '#ffc62e' : '#ffffff'; wheelsOf(g, 2, 0.9);
    g.box(c, 0.9, 0.34, 2.0, 0, 0.2, 0, { under: true }); g.box('#3f5f7c', 0.78, 0.32, 1.06, 0, 0.54, -0.12); g.box(c, 0.76, 0.07, 0.94, 0, 0.84, -0.12); for (const z of [-0.62, 0.38]) g.box(c, 0.8, 0.31, 0.07, 0, 0.54, z);
    g.box('#e8edf2', 0.86, 0.1, 0.08, 0, 0.24, 1.0); g.box('#e8edf2', 0.86, 0.1, 0.08, 0, 0.24, -1.0);
    if (taxi) { g.box('#fff6da', 0.34, 0.15, 0.2, 0, 0.91, -0.1); for (let i = 0; i < 6; i++) for (const s of [-1, 1]) { const z = -0.7 + i * 0.28, d = 0.07 * s; g.quad([s * 0.455, 0.38, z + d], [s * 0.455, 0.38, z - d], [s * 0.455, 0.47, z - d], [s * 0.455, 0.47, z + d], '#2b3040'); } }
    return g.done();
  };
  const busGeo = (() => { const g = sink(); wheelsOf(g, 4.2, 1.08, 0.24); g.box('#e8453c', 1.1, 1.95, 4.2, 0, 0.22, 0, { under: true, top: '#fff1d4' }); g.box('#fff1d4', 1.13, 0.1, 4.22, 0, 1.34, 0); return g.done(); })();
  const busWin = (() => { // both decks, front and back
    const g = sink(), k = '#ffffff';
    for (const y of [0.85, 1.55]) {
      for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { const z = -1.6 + i * 0.8, d = 0.33 * s, x = s * 0.56; g.quad([x, y, z + d], [x, y, z - d], [x, y + 0.4, z - d], [x, y + 0.4, z + d], k); }
      for (const s of [-1, 1]) { const z = s * 2.115, d = 0.44 * s; g.quad([-d, y, z], [d, y, z], [d, y + 0.4, z], [-d, y + 0.4, z], k); }
    }
    return g.done();
  })();
  const fireGeo = (() => { const g = sink(); wheelsOf(g, 3.5, 1.02, 0.24); g.box('#e0282f', 1.04, 0.85, 3.5, 0, 0.22, 0, { under: true }); g.box('#e0282f', 1.02, 0.62, 1.1, 0, 1.07, 1.1); g.box('#3f5f7c', 1.05, 0.38, 0.8, 0, 1.16, 1.2); g.box('#ffffff', 1.06, 0.12, 3.52, 0, 0.6, 0); g.box('#c9d2da', 0.9, 0.3, 1.9, 0, 1.07, -0.6); for (const x of [-0.24, 0.24]) g.box('#f4f1ea', 0.07, 0.09, 2.9, x, 1.5, -0.35); for (let i = 0; i < 8; i++) g.box('#f4f1ea', 0.46, 0.05, 0.06, 0, 1.52, -1.6 + i * 0.36); g.box('#e8edf2', 0.98, 0.16, 0.1, 0, 0.28, 1.76); return g.done(); })();
  const FLEET = [ // route, kinds in driving order (first is last in the queue)
    [0, ['car', 'fire', 'taxi', 'car', 'bus', 'taxi']], [1, ['taxi', 'car', 'car', 'taxi', 'car']], [2, ['car', 'taxi', 'bus', 'car', 'taxi', 'car']], [3, ['taxi', 'car', 'car', 'taxi', 'car', 'car']]];
  const CAR_C = ['#4fa8f0', '#ff7a6b', '#6fd08a', '#f4f6fa', '#b58cf0', '#3fc4c0', '#ff9ecb', '#5a78e0', '#f2f2ee', '#ff9a4a', '#7fd0f0'];
  const cars = [], KIND = { car: { L: 2.0, h: 0.95, v: 3.5 }, taxi: { L: 2.0, h: 1.0, v: 3.7 }, bus: { L: 4.2, h: 2.2, v: 3.1 }, fire: { L: 3.5, h: 1.6, v: 3.6 } };
  FLEET.forEach(([r, kinds]) => kinds.forEach((kind, i) => { const k = KIND[kind], R = ROUTES[r], c = { kind, R, r, s: ((i + 0.35) / kinds.length) * R.len, L: k.L, h: k.h, vmax: k.v * (0.94 + rand() * 0.12), v: 2, hop: 0, o: new THREE.Object3D(), n: 0 }; c.o.rotation.order = 'YXZ'; R.cars.push(c); cars.push(c); }));
  const kindMesh = {};
  for (const kind in KIND) { const list = cars.filter((c) => c.kind === kind); kindMesh[kind] = inst(kind === 'bus' ? busGeo : kind === 'fire' ? fireGeo : carGeo(kind === 'taxi'), movMat, list.length); list.forEach((c, i) => { c.n = i; if (kind === 'car') kindMesh.car.setColorAt(i, K(CAR_C[i % CAR_C.length])); }); }
  const buses = cars.filter((c) => c.kind === 'bus'), busGlow = inst(busWin, trainMat, buses.length, false);
  const fire = cars.find((c) => c.kind === 'fire');
  const beaconAt = [bulb(0, 0, 0, 0.13, '#ff3a3a', 'siren', 0), bulb(0, 0, 0, 0.13, '#3a8aff', 'siren', 1)];
  const carLights = inst((() => { const g = sink(); for (const x of [-0.3, 0.3]) { g.quad([x - 0.1, 0.36, 0.515], [x + 0.1, 0.36, 0.515], [x + 0.1, 0.5, 0.515], [x - 0.1, 0.5, 0.515], '#fff4d0'); g.quad([x + 0.12, 0.38, -0.515], [x - 0.12, 0.38, -0.515], [x - 0.12, 0.5, -0.515], [x + 0.12, 0.5, -0.515], '#ff3324'); } return g.done(); })(), glowMat, cars.length, false);
  const beams = inst((() => { const g = sink(); g.quad([-0.38, 0.05, 0], [0.38, 0.05, 0], [1.0, 0.05, 3.4], [-1.0, 0.05, 3.4], C('#ffe9b0').multiplyScalar(0.5), '#000000'); return g.done(); })(), beamMat, cars.length, false);
  beams.renderOrder = 1; beams.visible = false;

  // Lights: ring road goes, amber, everyone waits, avenue goes, amber, everyone waits
  const PHASE = [8, 1.7, 1.6, 7, 1.7, 1.6], LAMP_ON = ['#ff3b2e', '#ffb52b', '#3fe36a'].map(C), LAMP_OFF = ['#4a1512', '#4a3410', '#123f20'].map(C);
  const canGo = (j, r) => { const p = TL[j].phase; return r < 2 ? (p === 0 ? 2 : p === 1 ? 1 : 0) : (p === 3 ? 2 : p === 4 ? 1 : 0); };
  let siren = 0;
  const pA = {}, pB = {};
  function driveAll(dt) {
    for (const q of TL) { q.t += dt; const want = siren > 0 && q.phase === 3; if (q.t > PHASE[q.phase] || want) { if (!(siren > 0 && q.phase === 0)) { q.t = 0; q.phase = (q.phase + 1) % 6; bulbsDirty = true; } } }
    for (const R of ROUTES) {
      const n = R.cars.length, open = R === ROUTES[2] || R === ROUTES[3];
      for (let i = 0; i < n; i++) {
        const c = R.cars[i], a = R.cars[(i + 1) % n];
        let gap = a.s - c.s; if (gap <= 0) gap += R.len;
        gap -= (a.L + c.L) / 2;
        let v = c.vmax * (siren > 0 && c.r === 0 ? 1.7 : 1) + (c.rush > 0 ? 1.4 : 0);
        v = Math.min(v, Math.max(0, (gap - 0.75) * 1.8));
        for (const [s, j] of R.stops) {
          const d = s - (c.s + c.L / 2);
          if (d < -0.35 || d > 7) continue;
          const go = canGo(j, c.r);
          if (go === 2 || (go === 1 && d < 0.9 && c.v > 1.5)) continue;
          v = Math.min(v, Math.max(0, d * 1.6));
        }
        c.v += Math.max(Math.min(v - c.v, 3.2 * dt), -14 * dt);
        if (c.v > v) c.v = Math.max(v, c.v - 14 * dt);
        if (c.rush > 0) c.rush -= dt;
      }
      for (const c of R.cars) c.s += c.v * dt;
      // off one end, in at the other: the front of the queue joins the back
      for (let k = 0; k < n; k++) { const c = R.cars[n - 1]; if (c.s < R.len) break; const back = R.cars[0]; if (open && back.s - back.L / 2 < c.L / 2 + 1) { c.s = R.len; break; } c.s -= R.len; R.cars.unshift(R.cars.pop()); }
    }
    cars.forEach((c, i) => {
      const o = c.o, h = c.L * 0.3;
      c.R.at(c.s + h, pA); c.R.at(c.s - h, pB);
      o.position.set((pA.x + pB.x) / 2, 0.02 + c.hop, (pA.z + pB.z) / 2); if (pA.x !== pB.x || pA.z !== pB.z) o.rotation.y = Math.atan2(pA.x - pB.x, pA.z - pB.z);
      o.rotation.x = -c.hop * 0.25; o.scale.set(1, 1, 1); o.updateMatrix(); kindMesh[c.kind].setMatrixAt(c.n, o.matrix); if (c.kind === 'bus') busGlow.setMatrixAt(c.n, o.matrix);
      o.scale.set(1, 1, c.L); o.updateMatrix(); carLights.setMatrixAt(i, o.matrix);
      if (beams.visible) { dummy.position.set(0, 0, c.L / 2).applyEuler(o.rotation).add(o.position); dummy.rotation.set(0, o.rotation.y, 0); dummy.scale.setScalar(1); dummy.updateMatrix(); beams.setMatrixAt(i, dummy.matrix); }
      o.scale.set(1, 1, 1); o.updateMatrix();
    });
    for (const k in kindMesh) kindMesh[k].instanceMatrix.needsUpdate = true;
    busGlow.instanceMatrix.needsUpdate = carLights.instanceMatrix.needsUpdate = beams.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------- bulbs: one instanced mesh, coloured in code
  const bulbMesh = inst(new THREE.OctahedronGeometry(1, 0), bulbMat, bulbs.length, false);
  let bulbsDirty = true, chaseFast = 0, sparkle = 0, bulbTick = -1;
  const m4 = new THREE.Matrix4(), tint = new THREE.Color();
  const placeBulb = (i, x, y, z) => { const r = bulbs[i].r; m4.makeScale(r, r, r).setPosition(x, y, z); bulbMesh.setMatrixAt(i, m4); };
  bulbs.forEach((b, i) => { placeBulb(i, b.x, b.y, b.z); bulbMesh.setColorAt(i, b.color); });
  function lightBulbs(t) {
    const k = Math.floor(t * (chaseFast ? 14 : 5)); if (k === bulbTick && !bulbsDirty) return; bulbTick = k; bulbsDirty = false;
    bulbs.forEach((b, i) => {
      if (b.kind === 'traffic') return;
      let v = 1;
      if (b.kind === 'chase') v = (b.i + 300000 - k) % 3 ? 0.42 : 1.15; else if (b.kind === 'twinkle') v = sparkle ? ((b.i + k) % 2 ? 1.3 : 0.3) : 0.75 + 0.3 * Math.sin(t * 2 + b.i); else if (b.kind === 'beacon') v = 0.35 + 0.8 * Math.max(0, Math.sin(t * 2.4 + b.x)); else if (b.kind === 'siren') v = siren > 0 ? (k + b.i) % 2 ? 1.3 : 0.15 : 0.5;
      bulbMesh.setColorAt(i, tint.copy(b.color).multiplyScalar(v));
    });
    for (const q of TL) for (const [i, ring, k2] of q.lamps) { const p = q.phase, on = ring ? (p === 0 ? 2 : p === 1 ? 1 : 0) : (p === 3 ? 2 : p === 4 ? 1 : 0); bulbMesh.setColorAt(i, (k2 === on ? LAMP_ON : LAMP_OFF)[k2]); }
    bulbMesh.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------- people: two instanced meshes, coats and heads
  const WALKS = [];
  for (const [x0, z0, x1, z1] of Object.values(BLOCKS)) { const f = x0 > 0 && z0 < 0 ? 1.05 : 0.7; WALKS.push({ r: route(rrect((x1 - x0) / 2 - 0.7, (z1 - f - z0 - 0.7) / 2, 0.5, 2, (x0 + x1) / 2, (z0 + 0.7 + z1 - f) / 2)), n: 4, y: KERB }); } // the north-east walk stays clear of the station stair
  WALKS.push({ r: route(oval(POND.x, POND.z, POND.rx + 0.95, POND.rz + 0.95)), n: 3, y: pathY });
  for (const sd of [1, -1]) WALKS.push({ r: route([[3, 15.4], ...rrect(18.75, 15.3, 3.6, 5).filter(([x]) => x > 1), [3, -15.4]].map(([x, z]) => [x * sd, z]), false), n: 4, y: KERB, back: true });
  const COATS = ['#ff6f61', '#4fb4ff', '#ffd23c', '#6fd08a', '#c77dff', '#ff9a3c', '#f4f6fa', '#3fc4c0', '#ff9ecb', '#5a78e0'], SKIN = ['#ffd9b8', '#e8b488', '#c08a5c', '#8a5a3a', '#f4c8a0'];
  const people = [];
  WALKS.forEach((w) => { for (let i = 0; i < w.n; i++) people.push({ w, s: ((i + rand() * 0.6) / w.n) * w.r.len, v: (0.42 + rand() * 0.3) * (rand() < 0.5 ? -1 : 1), o: new THREE.Object3D(), hop: 0, turn: 0, p: rand() * 9, k: 0.92 + rand() * 0.16, side: (rand() - 0.5) * 0.26 }); });
  const coats = inst((() => { const g = sink(); g.cyl('#ffffff', 0.12, 0.19, 0.42, 5, 0, 0.24, 0); for (const s of [-1, 1]) g.beam('#e4e4e4', 0.055, [s * 0.14, 0.62, 0], [s * 0.21, 0.34, 0.03], 3); return g.done(); })(), movMat, people.length);
  const heads = inst((() => { const g = sink(); g.ball('#ffffff', 0.135, 0.145, 0.135, 0, 0.79, 0); g.cyl('#6a4a34', 0.08, 0.15, 0.1, 5, 0, 0.83, -0.02); for (const s of [-1, 1]) g.cyl('#4a4f70', 0.055, 0.055, 0.28, 4, s * 0.07, 0, 0, { open: true }); return g.done(); })(), movMat, people.length, false);
  people.forEach((_, i) => { coats.setColorAt(i, K(COATS[i % COATS.length])); heads.setColorAt(i, K(SKIN[(i * 7) % 5])); });
  function walkAll(dt, t) {
    people.forEach((q, i) => {
      const R = q.w.r, still = q.hop > 0 || q.wait > 0;
      if (!still) { q.s += q.v * dt; if (q.w.back) { if (q.s > R.len) { q.s = R.len; q.v = -q.v; } else if (q.s < 0) { q.s = 0; q.v = -q.v; } } }
      R.at(q.s, pA); R.at(q.s + Math.sign(q.v) * 0.3, pB);
      let dx = pB.x - pA.x, dz = pB.z - pA.z; const d = Math.hypot(dx, dz);
      if (d > 0.01) { const want = Math.atan2(dx, dz); q.turn += Math.atan2(Math.sin(want - q.turn), Math.cos(want - q.turn)) * Math.min(1, dt * 8); dx /= d; dz /= d; q.nx = dz; q.nz = -dx; }
      const step = still ? 0 : Math.abs(Math.sin(t * 6.5 + q.p)), o = q.o;
      o.position.set(pA.x + (q.nx || 0) * q.side, q.w.y + step * 0.05 + q.hop, pA.z + (q.nz || 0) * q.side); o.rotation.set(0, q.turn, still ? 0 : Math.sin(t * 6.5 + q.p) * 0.07); o.scale.setScalar(q.k); o.updateMatrix();
      coats.setMatrixAt(i, o.matrix); heads.setMatrixAt(i, o.matrix);
    });
    coats.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
  }
  const hello = [bubble('Hello!', '#c4253f'), bubble('Taxi!', '#1f5fa8'), bubble('Hi!', '#1d7a4c')];
  hello.forEach((b) => { b.visible = false; b.scale.set(1.9, 0.95, 1); group.add(b); });

  // ---------------------------------------------------------- pigeons on the little plaza
  const PLAZA = [4.0, 5.5], PIG = 8;
  const pigeons = inst((() => { const g = sink(); g.ball('#8a94b8', 0.09, 0.09, 0.15, 0, 0.13, 0); g.ball('#5f6a96', 0.06, 0.07, 0.06, 0, 0.25, 0.11); g.tri([0.05, 0.16, 0.06], [0.05, 0.16, -0.1], [0.3, 0.2, -0.04], '#c4cbe0'); g.tri([-0.05, 0.16, 0.06], [-0.05, 0.16, -0.1], [-0.3, 0.2, -0.04], '#c4cbe0'); return g.done(); })(), movMat, PIG, false);
  const birds = Array.from({ length: PIG }, (_, i) => ({ x: PLAZA[0] + (rand() - 0.5) * 1.7, z: PLAZA[1] + (rand() - 0.5) * 1.7, ry: rand() * TAU, p: i * 1.3 }));
  let flock = 0; // 0 on the ground .. 1 back again
  function placeBirds(t) {
    birds.forEach((b, i) => {
      const f = clamp01((flock - (i % 4) * 0.02) / 0.92), up = flock ? Math.sin(f * Math.PI) : 0, a = b.p + f * TAU * 1.5 , r = up * 3.2;
      dummy.position.set(b.x + (Math.cos(a) - Math.cos(b.p)) * r * 0.8 + Math.sin(f * TAU) * up, LAWN_Y + 0.02 + up * 4.6, b.z + (Math.sin(a) - Math.sin(b.p)) * r * 0.8);
      const flap = up > 0.02 ? 1 + Math.sin(t * 26 + i) * 0.4 : 0.45, peck = up > 0.02 ? 0 : Math.max(0, Math.sin(t * 2.2 + b.p * 3)) ** 6 * 0.7;
      dummy.rotation.set(peck, up > 0.02 ? -a : b.ry, 0); dummy.scale.set(flap * 1.15, 1.15, 1.15); dummy.updateMatrix(); pigeons.setMatrixAt(i, dummy.matrix);
    });
    pigeons.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------- the train
  const CARS_L = 4.7, train = new THREE.Group();
  {
    const g = sink(), w = sink();
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * (CARS_L + 0.25);
      g.box('#e9eef4', CARS_L, 1.15, 1.3, x, 0.22, 0, { under: true, top: '#c4ced8' }); g.box('#ff8a3c', CARS_L + 0.02, 0.2, 1.33, x, 0.36, 0); g.box('#c4ced8', CARS_L - 0.5, 0.12, 0.8, x, 1.37, 0);
      for (const s of [-1, 1]) { for (const dx of [-1.5, 1.5]) g.box('#3a4152', 0.9, 0.24, 1.0, x + dx, 0.0, 0); for (let k = 0; k < 6; k++) { const u = x - 1.9 + k * 0.76, z = s * 0.66, door = k === 1 || k === 4, y0 = door ? 0.62 : 0.78, h = 0.55 / 2, ww = 0.26 * s; w.quad([u - ww, y0, z], [u + ww, y0, z], [u + ww, 0.78 + h + 0.12, z], [u - ww, 0.78 + h + 0.12, z], '#ffffff'); } }
    }
    const X = (CARS_L + 0.25) + CARS_L / 2 + 0.01; for (const s of [-1, 1]) { w.quad([s * X, 0.75, s * 0.45], [s * X, 0.75, -s * 0.45], [s * X, 1.2, -s * 0.45], [s * X, 1.2, s * 0.45], '#ffffff'); }
    for (const s of [-1, 1]) g.box('#ffd23c', 0.06, 0.12, 0.8, s * (X + 0.01), 0.4, 0);
    train.add(mesh(g.done(), movMat, true, false), new THREE.Mesh(w.done(), trainMat));
  }
  group.add(train);
  const STOP_X = (STN.x0 + STN.x1) / 2, TR = { x: -6, v: 0, wait: 0, hurry: 0, stopped: false, gone: 0 };
  function driveTrain(dt) { // west to east, a pause at the station, then away over the bridge
    if (TR.gone > 0) { TR.gone -= dt * (1 + TR.hurry * 2); if (TR.gone <= 0) { TR.x = -77; TR.v = 9; TR.stopped = false; } }
    else if (TR.wait > 0) { TR.wait -= dt; if (TR.wait <= 0) audio.play('ct_doors', train.position, 0.5); }
    else {
      const top = 9 + TR.hurry * 5, left = STOP_X - TR.x;
      let v = top; if (!TR.stopped && left > 0) v = Math.min(top, Math.max(0.35, Math.sqrt(2 * 2.6 * left)));
      TR.v += Math.max(Math.min(v - TR.v, 2.4 * dt), -9 * dt);
      TR.x += TR.v * dt;
      if (!TR.stopped && TR.x >= STOP_X) { TR.x = STOP_X; TR.v = 0; TR.stopped = true; TR.wait = 4; }
      if (TR.x > 77) TR.gone = 5;
    }
    train.visible = TR.gone <= 0; train.position.set(TR.x, L_Y + 0.0, L_Z);
  }

  // ---------------------------------------------------------- crane
  const jib = new THREE.Group(); jib.position.set(CRANE.x, CRANE.h + KERB, CRANE.z);
  {
    const g = sink(), Y = '#ffc531'; g.box(Y, 0.9, 0.9, 0.9, 0, 0, 0); g.box('#5f9fc4', 0.5, 0.5, 0.06, 0.2, 0.25, 0.46);
    for (const z of [-0.24, 0.24]) g.box(Y, 8.6, 0.1, 0.1, 2.4, 0.9, z); g.box(Y, 8.6, 0.1, 0.1, 2.4, 1.35, 0); for (let i = 0; i < 13; i++) { const x = -1.7 + i * 0.66, s = i % 2 ? 1 : -1; g.beam('#f0b020', 0.035, [x, 0.95, s * 0.24], [x + 0.66, 1.4, 0]); g.beam('#f0b020', 0.035, [x, 1.4, 0], [x + 0.66, 0.95, s * 0.24]); }
    g.box('#8f97a6', 1.0, 0.75, 0.7, -1.6, 0.25, 0, { under: true }); g.box(Y, 0.16, 1.5, 0.16, 0, 0.9, 0); g.beam('#5a6272', 0.03, [0, 2.4, 0], [5.6, 1.4, 0]); g.beam('#5a6272', 0.03, [0, 2.4, 0], [-1.8, 1.4, 0]);
    jib.add(mesh(g.done(), movMat, true, false));
  }
  const hook = new THREE.Group(), rope = mesh((() => { const g = sink(); for (const x of [-0.12, 0.12]) g.box('#3a4152', 0.03, 1, 0.03, x, -1, 0); return g.done(); })(), movMat, false), load = mesh((() => { const g = sink(); g.box('#3a4152', 0.4, 0.2, 0.2, 0, 0, 0); g.box('#e8653c', 1.8, 0.16, 0.2, 0, -0.55, 0.16, { under: true }); g.box('#e8653c', 1.8, 0.16, 0.2, 0, -0.55, -0.16, { under: true }); for (const x of [-0.6, 0.6]) g.beam('#3a4152', 0.02, [0, 0, 0], [x, -0.4, 0]); return g.done(); })(), movMat);
  hook.add(rope, load); jib.add(hook); group.add(jib);
  const CR = { a: 2.05, out: 4.4, drop: 3.4 };
  function setCrane(a, out, drop) { jib.rotation.y = a; hook.position.set(out, 0.9, 0); rope.scale.y = drop; load.position.y = -drop; }

  // ---------------------------------------------------------- helicopter and blimp
  const heli = new THREE.Group(); heli.rotation.order = 'YXZ';
  {
    const g = sink(), R = '#ff5a4a'; g.ball(R, 0.48, 0.46, 0.8, 0, 0.72, 0.1, 1); g.ball('#8fd0ea', 0.38, 0.33, 0.45, 0, 0.8, 0.56, 1); g.geo(prep(new THREE.CylinderGeometry(0.07, 0.16, 1.5, 6).rotateX(-Math.PI / 2), K('#ffffff')).translate(0, 0.86, -1.3)); g.box(R, 0.06, 0.6, 0.34, 0, 0.85, -2.0); g.box('#3a4152', 0.06, 0.6, 0.07, 0.09, 0.95, -2.0); g.box('#ffffff', 0.98, 0.1, 0.9, 0, 0.58, 0.02);
    for (const x of [-0.36, 0.36]) { g.box('#3a4152', 0.06, 0.06, 1.4, x, 0.02, 0.05); for (const z of [-0.3, 0.4]) g.beam('#3a4152', 0.03, [x, 0.05, z], [x * 0.7, 0.45, z]); } g.cyl('#3a4152', 0.05, 0.07, 0.24, 5, 0, 1.14, 0);
    heli.add(mesh(g.done(), movMat, true, false));
  }
  const rotor = mesh((() => { const g = sink(); g.box('#39404f', 3.0, 0.03, 0.13, 0, 0, 0, { under: true }); g.box('#39404f', 0.13, 0.03, 3.0, 0, 0, 0, { under: true }); return g.done(); })(), movMat, false);
  rotor.position.y = 1.38; heli.add(rotor); group.add(heli);
  const PAD = new THREE.Vector3(GLASS.x, glassTop + 0.27, GLASS.z), HELI_RY = 0.9;
  const heliHome = () => { heli.position.copy(PAD); heli.rotation.set(0, HELI_RY, 0); };
  heliHome();
  const flight = new THREE.CatmullRomCurve3([[PAD.x, PAD.y, PAD.z], [PAD.x, PAD.y + 1.6, PAD.z], [8.5, 18.8, -2.5], [14, 16.5, 6], [8, 14.2, 13], [-4, 14.0, 13], [-15, 15.2, 6], [-16.5, 17.5, -6], [-8, 20.6, -14], [2, 20, -11.5], [PAD.x, PAD.y + 2.4, PAD.z], [PAD.x, PAD.y, PAD.z]].map((p) => new THREE.Vector3(...p)), false, 'centripetal');
  flight.arcLengthDivisions = 300;

  const blimp = new THREE.Group();
  {
    const g = sink(), b = prep(new THREE.IcosahedronGeometry(1, 2), K('#ffffff')).scale(1.35, 1.35, 3.6); const p = b.attributes.position, c = b.attributes.color, red = K('#e2483d'), wh = K('#fff6e4');
    for (let i = 0; i < p.count; i += 3) { const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3, k = y < -0.55 || y > 0.85 ? red : wh; for (let q = 0; q < 3; q++) c.setXYZ(i + q, k.r, k.g, k.b); }
    g.geo(b); g.box('#4a5a78', 0.55, 0.42, 1.2, 0, -1.68, 0.3, { under: true }); g.box('#bfe6f5', 0.57, 0.2, 0.9, 0, -1.52, 0.35); for (let i = 0; i < 4; i++) g.geo(prep(new THREE.BoxGeometry(0.08, 1.1, 0.9), red).translate(0, 1.15, -2.9), new THREE.Matrix4().makeRotationZ((i / 4) * TAU + 0.785));
    blimp.add(mesh(g.done(), movMat, false, false));
  }
  const blimpSign = (() => {
    const [u0, v0, u1, v1] = uvOf('blimp'), pos = [], uv = [], idx = []; let n = 0;
    for (const s of [-1, 1]) for (let i = 0; i <= 4; i++) { const f = i / 4 - 0.5, z = f * 3.7, x = s * (1.4 * Math.sqrt(1 - (z / 3.75) ** 2) + 0.02); for (const y of [-0.42, 0.5]) { pos.push(x, y, z); uv.push(lerp(u0, u1, s > 0 ? 0.5 - f : 0.5 + f), y < 0 ? v0 : v1); } if (i) idx.push(...(s < 0 ? [n - 2, n, n + 1, n - 2, n + 1, n - 1] : [n - 2, n + 1, n, n - 2, n - 1, n + 1])); n += 2; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length).fill(1), 3)); g.setIndex(idx);
    return new THREE.Mesh(g, signMat);
  })();
  blimp.add(blimpSign); blimp.rotation.order = 'YXZ'; group.add(blimp);
  let blimpA = -2.5, blimpDip = 0, blimpRoll = 0;

  // ---------------------------------------------------------- boats. The low road bridges split the harbour, so each keeps to its half.
  const ferryPath = route(rrect(7.5, 25, 7, 6, 32.2, 0)), sailPath = route(oval(-30, 26, 9.5, 8.5, 32)), tugPath = route(oval(-34, -20, 12, 10, 32));
  const boats = [];
  function boat(geom, path, s, v, L) { const o = new THREE.Group(); o.rotation.order = 'YXZ'; o.add(mesh(geom, movMat, false, false)); group.add(o); const b = { o, path, s, v, L, boost: 0, roll: 0, p: boats.length * 2 }; boats.push(b); return b; }
  const hull = (g, color, w, L, h, y = 0) => { const X = w / 2, Z = L / 2, P = [[-X, -Z], [X, -Z], [X, Z * 0.45], [0, Z], [-X, Z * 0.45]]; g.slab(P, y, y + h, '#e8d3a8', color); };
  const ferry = boat((() => { const g = sink(); hull(g, '#2f6fd0', 2.2, 6.4, 0.9, -0.2); g.box('#ffffff', 1.8, 0.8, 3.8, 0, 0.7, -0.5); g.box('#45688a', 1.82, 0.34, 3.5, 0, 0.92, -0.5); g.box('#ffffff', 1.5, 0.7, 2.4, 0, 1.5, -0.6); g.box('#ffd98c', 1.52, 0.3, 2.1, 0, 1.68, -0.6); g.cyl('#e8453c', 0.24, 0.28, 0.8, 8, 0, 2.2, -1.0); g.cyl('#2b3040', 0.25, 0.25, 0.14, 8, 0, 2.9, -1.0); g.box('#ffffff', 1.1, 0.5, 0.8, 0, 2.2, 0.3); g.box('#45688a', 1.12, 0.24, 0.6, 0, 2.34, 0.42); return g.done(); })(), ferryPath, 20, 1.5, 6.4);
  const sail = boat((() => { const g = sink(); hull(g, '#ff6f61', 1.0, 3.0, 0.5, -0.12); g.cyl('#c98a4f', 0.04, 0.05, 3.3, 5, 0, 0.35, 0.2); g.tri([0, 0.75, 0.1], [0, 0.75, -1.3], [0, 3.4, 0.15], '#ffffff'); g.tri([0, 0.75, 0.35], [0, 3.1, 0.25], [0, 0.6, 1.35], '#ffd23c'); g.box('#c98a4f', 0.5, 0.2, 0.7, 0, 0.36, -0.5); return g.done(); })(), sailPath, 6, 0.9, 3.0);
  const tug = boat((() => { const g = sink(); hull(g, '#e8453c', 1.5, 3.6, 0.8, -0.2); g.box('#ffffff', 1.0, 0.8, 1.2, 0, 0.6, 0.3); g.box('#45688a', 1.02, 0.3, 1.0, 0, 0.95, 0.36); g.cyl('#ffd23c', 0.2, 0.24, 0.8, 7, 0, 0.6, -0.7); g.cyl('#2b3040', 0.21, 0.21, 0.14, 7, 0, 1.36, -0.7); g.box('#ffd23c', 1.2, 0.1, 1.4, 0, 1.4, 0.3); return g.done(); })(), tugPath, 10, 1.1, 3.6);

  // ---------------------------------------------------------- clock hands: four faces, two hands each, one small mesh
  const handGeo = new THREE.BufferGeometry(); handGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4 * 2 * 18), 3));
  const hands = new THREE.Mesh(handGeo, inkMat); hands.frustumCulled = false; group.add(hands);
  let clockSpin = 0, lastMin = -1;
  function setHands() {
    const d = new Date(), mins = d.getMinutes(), a = [((d.getHours() % 12 + mins / 60) / 12) * TAU + clockSpin, (mins / 60) * TAU + clockSpin * 12], p = handGeo.attributes.position; let n = 0;
    for (let f = 0; f < 4; f++) for (let h = 0; h < 2; h++) {
      const [nx, nz, tx, tz] = FACES[f], L = h ? 0.66 : 0.44, w = h ? 0.045 : 0.07, s = Math.sin(a[h]), c = Math.cos(a[h]), o = 1.27 + h * 0.015;
      const pt = (along, side) => { const u = s * along + c * side, v = c * along - s * side; p.setXYZ(n++, HALL.x + nx * o + tx * u, CLOCK_Y - 0.42 + v, HALL.z + nz * o + tz * u); };
      for (const [q, e] of [[-0.1, -w], [L, -w], [L, w], [-0.1, -w], [L, w], [-0.1, w]]) pt(q, e);
    }
    p.needsUpdate = true;
  }

  // ---------------------------------------------------------- searchlights (night)
  const search = new THREE.Group(); search.position.set(ROXY.x, 5.2, ROXY.z);
  {
    const pos = [], col = [], n = 8, c = C('#a8c8ff').multiplyScalar(0.035);
    for (const [ax, az] of [[0.42, 0.1], [-0.38, 0.28]]) for (let i = 0; i < n; i++) { const p = (k) => { const a = (k / n) * TAU; return [ax * 22 + Math.cos(a) * 1.7, 22, az * 22 + Math.sin(a) * 1.7]; }, q = (k) => { const a = (k / n) * TAU; return [Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16]; }; pos.push(...q(i), ...q(i + 1), ...p(i + 1), ...q(i), ...p(i + 1), ...p(i)); for (const f of [1, 1, 0, 1, 0, 0]) col.push(c.r * f, c.g * f, c.b * f); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, rayMat); m.renderOrder = 3; m.frustumCulled = false; search.add(m);
  }
  group.add(search);

  // ---------------------------------------------------------- effects
  const fx = makeParticles(group, 280);
  const L = { win: 0, lights: 1, lamp: 0, sign: 1 };
  const steam = (p, n = 1, k = 1) => fx.emit(n, p.x, p.y, p.z, { color: ['#ffffff', '#eef2f6', '#dfe6ee'], speed: 0.2, up: 1.0 * k, size: 0.16 * k, life: 1.6, g: -0.3, drag: 0.5, jitter: 0.15 });
  const burst = (x, y, z, colors, n = 46, speed = 6) => fx.emit(n, x, y, z, { color: colors, speed, sphere: true, size: 0.2, life: 1.4, g: 2.6, drag: 1.1 });
  // Windows of one building dance. pattern(row 0..1, column 0..1, t) -> [hue 0..1, brightness]
  let shown = -1;
  function windowShow(b, secs, pattern) {
    const [from, n] = ranges[FIRST + b], col = showGeo.attributes.color, box = [1e9, -1e9]; shown = b;
    for (let i = 0; i < n; i++) { const y = panes[from + i].q[0][1]; box[0] = Math.min(box[0], y); box[1] = Math.max(box[1], y); }
    sched.active.delete('show'); showGeo.setDrawRange(from * 6, n * 6);
    let last = -1;
    sched.play('show', secs, (k, t) => {
      const f = Math.floor(t * 12); if (f === last) return; last = f; show.visible = true;
      for (let i = 0; i < n; i++) {
        const q = panes[from + i].q[0], [h, v] = pattern((q[1] - box[0]) / (box[1] - box[0] + 0.01), Math.atan2(q[2] - panes[from].q[0][2], q[0] - panes[from].q[0][0]), t, i);
        tint.setHSL(((h % 1) + 1) % 1, 0.95, 0.62).multiplyScalar(v); for (let c = 0; c < 6; c++) tint.toArray(col.array, (from + i) * 18 + c * 3);
      }
      col.needsUpdate = true;
    }, () => { show.visible = false; shown = -1; });
  }
  const rise = (r, c, t) => [r * 0.8 - t * 0.7, 0.35 + 0.75 * Math.max(0, Math.sin((r * 2.2 - t * 1.6) * TAU * 0.5))];
  const party = (r, c, t, i) => { const q = Math.sin(i * 91.7 + Math.floor(t * 5) * 7.3) * 9999; return [q, (q * 7) % 1 > 0.2 ? 1.05 : 0.18]; };
  const spiral = (r, c, t) => [r - t * 0.4, Math.sin(r * 14 + c * 2 - t * 7) > 0 ? 1.1 : 0.22];

  // ---------------------------------------------------------- what taps do
  const BLDG = [
    () => { // HERO: the tower runs through its colours and the whole harbour gets fireworks
      if (sched.has('hero')) return;
      audio.play('ct_fanfare', null, 0.9); windowShow(0, 8, rise);
      const spots = [[-13, 17.5, -13], [3, 19, -14], [12, 17, -6], [-16, 16, 2], [-4, 20.5, -9], [9, 18.5, -13], [-10, 18.5, -8], [0, 19.5, -14], [15, 16.5, -11]]; let n = 0, w = 0;
      sched.play('hero', 8, (k, t) => {
        if (n < spots.length && t > 0.6 + n * 0.75) { const [x, y, z] = spots[n], c = PARTY[n % 6]; burst(x, y, z, [c, c, '#fff6da'], 54, 7.5); audio.play('ct_firework', { x, y, z }, 0.9, 0.9 + (n % 3) * 0.1); n++; w = 0; }
        else if (n < spots.length && (w += 1) % 2 === 0) { const [x, y, z] = spots[n], f = clamp01((t - (n * 0.75 - 0.15)) / 0.75); fx.emit(1, x, lerp(2, y, f), z, { color: '#ffe9b0', speed: 0.2, size: 0.12, life: 0.4, g: 1 }); }
      });
    },
    () => { audio.play('ct_glass', GLASSV); windowShow(1, 5, spiral); },
    () => { audio.play('ct_knock', HALLV); windowShow(2, 3.5, party); wp.set(HALL.x, 14.2, HALL.z); fx.emit(12, wp.x, wp.y, wp.z, { color: ['#ffd23c', '#fff6da'], speed: 2, sphere: true, size: 0.12, life: 0.9, g: 1.5 }); },
    () => { // welders at work on the top floors
      audio.play('ct_weld', SITEV); windowShow(3, 3, party); let n = 0;
      sched.play('weld', 3, (k, t) => { if (t > n * 0.07) { n++; const a = n % 3; fx.emit(3, SITE.x + [-1.7, 1.75, 0.6][a], 7.5 - [0, 1.45, 0][a], SITE.z + [1.9, 1.9, 1.95][a], { color: ['#ffffff', '#ffe27a', '#ff9a3c'], speed: 1.6, up: 1.6, size: 0.08, life: 0.7, g: 7 }); } });
    },
    () => { // showtime at the Roxy
      audio.play('ct_show', ROXYV); windowShow(4, 5, party); chaseFast = 1; let n = 0;
      sched.play('roxy', 5, (k, t) => { if (t > n * 0.5 && n < 9) { n++; fx.emit(8, -1.7, 3.4, ROXY.z + (n % 5 - 2) * 0.8, { color: PARTY, speed: 1.6, up: 3.2, size: 0.09, life: 1.2, g: 5 }); } for (const i of neonSigns[1]) signLevel(i, 0.8 + 0.35 * Math.sin(t * 14)); }, () => { chaseFast = 0; neonSigns[1].forEach((i) => signLevel(i, 1)); });
    },
    () => { // a great puff from the giant coffee cup
      audio.play('ct_coffee', cafeCup); windowShow(5, 3, party); sparkle = 1; let n = 0;
      sched.play('cafe', 3, (k, t) => { if (t > n * 0.09 && k < 0.85) { n++; steam(cafeCup, 1, 1.7); if (n % 6 === 0) fx.emit(2, cafeCup.x, cafeCup.y + 0.3, cafeCup.z, { color: ['#ff6f91', '#ff9ecb'], speed: 0.5, up: 2.4, size: 0.17, life: 1.6, g: -0.2 }); } }, () => { sparkle = 0; });
    },
    () => { audio.play('ct_radio', WALKV); windowShow(6, 4, party); let n = 0; sched.play('walk', 4, (k, t) => { if (t > n * 0.45 && n < 8) { const [x, , h] = WALK[n % 3]; n++; fx.emit(4, x + (rand() - 0.5), 1.9 + ((n * 1.05) % (h - 2)), 9.9, { color: PARTY, speed: 0.8, up: 2.2, size: 0.1, life: 1.1, g: 2.5 }); } }); },
    () => { audio.play('ct_bellhop', HOTELV); windowShow(7, 4, rise); },
  ];
  const GLASSV = new THREE.Vector3(GLASS.x, 8, GLASS.z), HALLV = new THREE.Vector3(HALL.x, 6, HALL.z), SITEV = new THREE.Vector3(SITE.x, 6, SITE.z), ROXYV = new THREE.Vector3(-2, 3, ROXY.z), WALKV = new THREE.Vector3(-10, 4, 9), HOTELV = new THREE.Vector3(HOTEL.x, 5, HOTEL.z);

  function flickNeon(k) {
    const list = neonSigns[k]; audio.play('flick', k ? ROXYV : HOTELV);
    if (sched.has('neon' + k) || (k && sched.has('roxy'))) return;
    sched.play('neon' + k, 1.8, (q, t) => { const v = q < 0.55 ? (Math.sin(t * 37) + Math.sin(t * 61) > 0 ? 1 : 0.12) : 1 + 0.35 * Math.sin(((q - 0.55) / 0.45) * Math.PI); for (const i of list) signLevel(i, v); }, () => list.forEach((i) => signLevel(i, 1)));
  }
  // The billboard squashes flat, changes and opens again. It also turns over by itself, which is not a tap reaction.
  let adNow = 0;
  const adStep = makeScheduler();
  const turnAd = () => { let done = false; return (k) => { if (k >= 0.5 && !done) { done = true; setAd((adNow + 1) % 4); } adWidth(Math.max(Math.abs(1 - 2 * k), 0.02)); }; };
  function nextAd() { audio.play('ct_flip', WALKV); if (!adStep.busy()) sched.play('ad', 0.7, turnAd()); }
  function honk(c) {
    const i = cars.indexOf(c);
    if (c.kind === 'fire') { audio.play('ct_siren', c.o.position); siren = Math.max(siren, 5.5); bulbsDirty = true; if (!sched.has('siren')) sched.play('siren', 5.5, () => {}); return; }
    audio.play('honk', c.o.position, 1, c.kind === 'bus' ? 0.68 : c.kind === 'taxi' ? 1.18 : 1); c.rush = 2.2;
    sched.play('hop' + i, 0.7, (k) => { c.hop = Math.abs(Math.sin(k * Math.PI * 2)) * 0.32 * (1 - k); }, () => { c.hop = 0; });
  }
  function greet(q) {
    const i = people.indexOf(q), b = hello[i % 3];
    if (sched.has('person' + i) || sched.has('bubble' + (i % 3))) return;
    audio.play('ct_hello', q.o.position, 1, 0.9 + (i % 5) * 0.08); q.wait = 1;
    sched.play('bubble' + (i % 3), 2, (k) => { const s = Math.max(hold(k, 0.2, 0.8), TINY); b.visible = true; b.position.copy(q.o.position); b.position.y += 1.55 * q.k; b.scale.set(1.9 * s, 0.95 * s, 1); }, () => { b.visible = false; });
    sched.play('person' + i, 2, (k) => { q.hop = Math.abs(Math.sin(k * Math.PI * 4)) * 0.3 * (1 - k); }, () => { q.hop = 0; q.wait = 0; });
  }
  function scatter() { if (sched.has('birds')) return; audio.play('ct_flap', { x: PLAZA[0], y: 1, z: PLAZA[1] }); sched.play('birds', 5, (k) => { flock = smoothstep(0, 1, k); }, () => { flock = 0; }); }
  function splash() {
    if (!sched.play('fountain', 3, (k) => { const s = smoothstep(0, 0.12, k) * (1 - smoothstep(0.7, 1, k)); fx.emit(3, jet.x, jet.y, jet.z, { color: ['#ffffff', '#c8f2ff', '#8fe0f6'], speed: 0.6 + 0.9 * s, up: 3 + 6.5 * s, size: 0.15, life: 1.1, g: 11, jitter: 0.2 }); })) return;
    audio.play('ct_fountain', jet);
  }
  function serve() { if (!sched.play('cart', 2, (k) => { if (Math.random() < 0.5) steam(cartAt, 1, 1.3); })) return; audio.play('ct_ding', cartAt); fx.emit(8, cartAt.x, cartAt.y, cartAt.z, { color: ['#ffd98c', '#e2703a', '#ffd23c'], speed: 1.2, up: 3.2, size: 0.1, life: 0.9, g: 7 }); }
  let wheelBoost = 0, lampFlash = 0;
  function spinWheel() { audio.play('ct_wheel', wheelBase.position); if (sched.has('ferris')) return; sched.play('ferris', 6, (k) => { wheelBoost = smoothstep(0, 0.12, k) * (1 - smoothstep(0.55, 1, k)); }, () => { wheelBoost = 0; }); }
  function blinkLamps() { audio.play('flick', null); sched.active.delete('lamps'); sched.play('lamps', 1.6, (k) => { lampFlash = Math.sin(k * Math.PI * 7) ** 2 * (1 - k * 0.5); }, () => { lampFlash = 0; }); }
  function changeLight(j) { audio.play('beep', { x: 0, y: 2, z: TL[j].z }); const q = TL[j]; if (q.phase === 0 || q.phase === 3) { q.phase++; q.t = 0; bulbsDirty = true; } }
  function rustle(i) { audio.play('ct_rustle', { x: TREES[i][0], y: 1, z: TREES[i][1] }); if (sched.has('tree' + i)) return; const [x, z, s] = TREES[i], blossom = TREES[i][3] === 2; fx.emit(12, x, 1.6 * s, z, { color: blossom ? BLOSSOM : ['#8fd06a', '#6db24e', '#c4e88a'], speed: 1.2, up: 1.2, size: 0.09, life: 1.4, g: 2.2, drag: 0.8, jitter: 0.8 }); sched.play('tree' + i, 1.3, (k, t) => { shake[i] = (1 - k) * smoothstep(0, 0.08, k); placeTree(i, t); }, () => { shake[i] = 0; placeTree(i, 0); }); }
  function callTrain() { audio.play('ct_train', train.visible ? train.position : { x: STOP_X, y: 4, z: L_Z }); TR.hurry = 1; if (TR.wait > 0) TR.wait = 0.01; sched.active.delete('train'); sched.play('train', 4, (k) => { TR.hurry = 1 - smoothstep(0.7, 1, k); }, () => { TR.hurry = 0; }); }
  function flyHeli() {
    if (sched.has('heli')) { audio.play('ct_heli', heli.position, 0.6); return; }
    audio.play('ct_heli', heli.position); const tan = new THREE.Vector3(), SECS = 15; let second = false;
    sched.play('heli', SECS, (k, t) => {
      const f = clamp01((t - 1.4) / (SECS - 2.4)), u = f * f * (3 - 2 * f);
      flight.getPointAt(u, heli.position); flight.getTangentAt(clamp01(u + 0.01), tan);
      const go = smoothstep(0.03, 0.1, u) * (1 - smoothstep(0.88, 0.97, u)), turn = Math.atan2(tan.x, tan.z) - HELI_RY;
      heli.rotation.y = HELI_RY + Math.atan2(Math.sin(turn), Math.cos(turn)) * go; heli.rotation.x = 0.22 * go * Math.sin(f * Math.PI) ; heli.position.y += Math.sin(t * 3) * 0.08 * go;
      if (t > 7.4 && !second) { second = true; audio.play('ct_heli', heli.position, 0.8); }
    }, heliHome);
  }
  function dipBlimp() { audio.play('ct_blimp', blimp.position); if (sched.has('blimp')) return; let n = 0; sched.play('blimp', 5, (k, t) => { blimpDip = Math.sin(k * Math.PI) * 2.2; blimpRoll = Math.sin(k * TAU * 2) * 0.32 * (1 - k); if (t > n * 0.16 && k < 0.8) { n++; fx.emit(4, blimp.position.x, blimp.position.y - 2, blimp.position.z, { color: PARTY, speed: 1.6, up: 0.5, size: 0.2, life: 2.4, g: 2.4, drag: 0.8, jitter: 1 }); } }, () => { blimpDip = blimpRoll = 0; }); }
  function swingCrane() {
    audio.play('ct_crane', jib.position); if (sched.has('crane')) return;
    sched.play('crane', 9, (k) => { // hoist, swing out over the harbour and back, set down
      const up = smoothstep(0, 0.16, k) * (1 - smoothstep(0.84, 1, k)), sw = smoothstep(0.14, 0.45, k) * (1 - smoothstep(0.55, 0.86, k));
      setCrane(CR.a - sw * 2.3, lerp(CR.out, 5.8, sw), lerp(CR.drop, 1.3, up)); load.rotation.y = Math.sin(k * TAU * 3) * 0.35 * up;
    }, () => { setCrane(CR.a, CR.out, CR.drop); load.rotation.y = 0; });
  }
  function chime() { audio.play('ct_chime', HALLV); if (sched.has('clock')) return; sched.play('clock', 4.6, (k) => { clockSpin = smoothstep(0, 1, k) * TAU; setHands(); }, () => { clockSpin = 0; setHands(); }); fx.emit(16, HALL.x, CLOCK_Y, HALL.z + 1.4, { color: ['#ffd23c', '#fff6da'], speed: 1.8, sphere: true, size: 0.1, life: 1, g: 1 }); }
  function toot(b, name) { audio.play(name, b.o.position); const i = boats.indexOf(b); if (sched.has('boat' + i)) return; sched.play('boat' + i, 3.4, (k, t) => { const s = smoothstep(0, 0.12, k) * (1 - smoothstep(0.5, 1, k)); b.boost = s * 2.6; b.roll = Math.sin(t * 5) * 0.13 * s; if (b !== sail && Math.random() < 0.3) steam({ x: b.o.position.x, y: b.o.position.y + 2.7, z: b.o.position.z }, 1, 1.8); }, () => { b.boost = b.roll = 0; }); }
  let bridgeWave = 0;
  function lightBridge(p) { audio.play('ct_harp', p); sched.active.delete('bridge'); let n = 0; sched.play('bridge', 2.6, (k) => { bridgeWave = Math.sin(k * Math.PI); while (n < k * 24) { const x = 21 + n * 1.45; n++; for (const z of [-1.3, 1.3]) fx.emit(2, x, 4.6 + 4 * ((x - 35.8) / 14.2) ** 2, L_Z + z, { color: ['#fff4d6', '#ffd23c', '#ff9ecb'], speed: 0.8, up: 1.6, size: 0.13, life: 1.1, g: 1.5 }); } }, () => { bridgeWave = 0; }); }

  // ---------------------------------------------------------- taps: invisible proxies, cheap to test and easy to hit
  const items = [], proxies = [];
  function target(name, act, parent, [w, h, d], { small = false, x = 0, y = 0, z = 0 } = {}) { // y is the base
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), proxyMat); m.visible = false; m.position.set(x, y + h / 2, z); if (parent) parent.add(m);
    m.userData.item = { name, act, small, obj: m }; items.push(m.userData.item); proxies.push(m); return m;
  }
  const B = (i, x, z, w, h, d, y = 0) => target('bldg' + i, BLDG[i], group, [w, h, d], { x, y, z });
  B(0, DECO.x, DECO.z, 5.8, 9.3, 5.8); B(0, DECO.x, DECO.z, 4.3, 3.6, 4.3, 9.3); B(0, DECO.x, DECO.z, 3, 6.8, 3, 12.9);
  B(1, GLASS.x, GLASS.z, 4.9, glassTop - 0.2, 4.9); B(2, HALL.x, HALL.z, 3.9, 5, 5.8); B(2, HALL.x, HALL.z, 2.5, 8.2, 2.5, 5); B(3, SITE.x, SITE.z, 4.2, 8.4, 4.8); B(4, ROXY.x, ROXY.z, 4.6, 6, 4.1); B(4, -2.15, ROXY.z, 1.3, 1.1, 4, 2.1); B(5, CAFE.x, CAFE.z, 3, 4.8, 2.7);
  WALK.forEach(([x, w, h]) => B(6, x, 8.1, w, h + 0.4, 3.2)); B(7, HOTEL.x, HOTEL.z, 4.6, 10, 3.7);
  target('neon0', () => flickNeon(0), group, [1.0, 4.4, 0.7], { small: true, x: HOTEL.x + 2.6, y: 4.6, z: HOTEL.z + 1.5 });
  target('neon1', () => flickNeon(1), group, [1.1, 4.5, 0.6], { small: true, x: -2.3, y: 3.5, z: 1.68 });
  { const m = target('ct_billboard', nextAd, group, [AD_W, AD_H + 0.3, 0.5], { x: -10.3, y: KERB + 6.65, z: 8 }); m.rotation.y = 0.62; }
  for (let f = 0; f < 4; f++) { const [nx, nz] = FACES[f]; target('ct_clock', chime, group, [nx ? 0.4 : 1.8, 1.9, nz ? 0.4 : 1.8], { small: true, x: HALL.x + nx * 1.25, y: CLOCK_Y - 1.37, z: HALL.z + nz * 1.25 }); }
  target('ct_crane', swingCrane, group, [1.1, CRANE.h - 1, 1.1], { x: CRANE.x, y: 1, z: CRANE.z }); target('ct_crane', swingCrane, jib, [8.6, 1.9, 1.0], { small: true, x: 2.4, y: 0.4 }); target('ct_crane', swingCrane, load, [2, 1.0, 0.9], { small: true, y: -0.7 });
  target('ct_heli', flyHeli, heli, [1.5, 1.7, 3.4], { small: true, z: -0.5 }); target('ct_blimp', dipBlimp, blimp, [2.9, 3.4, 7], { small: true, y: -1.9 });
  target('ct_train', callTrain, train, [3 * CARS_L + 0.6, 1.7, 1.6], { small: true }); target('ct_train', callTrain, group, [7, 2.2, 1.5], { x: STOP_X, y: L_Y, z: STN.z });
  target('ct_ferry', () => toot(ferry, 'ct_horn'), ferry.o, [2.4, 3.2, 6.4], { small: true }); target('ct_ferry', () => toot(tug, 'ct_tug'), tug.o, [1.8, 2, 3.8], { small: true }); target('ct_sail', () => toot(sail, 'ct_sail'), sail.o, [1.4, 3.6, 3.2], { small: true });
  target('ct_bridge', () => lightBridge({ x: 34, y: 5, z: 0 }), group, [36, 2.4, 3.2], { x: 38.5, y: L_Y - 0.5, z: L_Z }); for (const x of [21.6, 50]) target('ct_bridge', () => lightBridge({ x, y: 5, z: 0 }), group, [0.9, 11, 3.4], { x, y: 0, z: L_Z });
  target('ferris', spinWheel, wheelBase, [FW.r * 2 + 0.8, FW.r * 2 + 1, 1.4], { y: -FW.r - 0.6 });
  target('fountain', splash, group, [1.7, 1.9, 1.7], { small: true, x: POND.x, y: LAWN_Y, z: POND.z }); target('fountain', splash, group, [POND.rx * 2, 0.2, POND.rz * 2], { x: POND.x, y: LAWN_Y, z: POND.z });
  target('cart', serve, group, [1.5, 1.9, 1.3], { small: true, x: 3.35, y: KERB, z: 8.8 });
  for (let i = 0; i < 4; i++) target('tree' + i, () => rustle(i), group, [1.4 * TREES[i][2], 2.5 * TREES[i][2], 1.4 * TREES[i][2]], { small: true, x: TREES[i][0], y: KERB, z: TREES[i][1] });
  for (const [x, z] of LAMPS) target('lamp', blinkLamps, group, [0.5, LAMP_H + 0.4, 0.5], { small: true, x, y: 0, z });
  TL.forEach((q, j) => { for (const x of [-2.05, 2.05]) for (const s of [-2.05, 2.05]) target('light' + j, () => changeLight(j), group, [0.55, 2.9, 0.55], { small: true, x, y: 0, z: q.z + s }); });
  target('ct_pigeons', scatter, group, [2.0, 0.5, 2.0], { small: true, x: PLAZA[0], y: LAWN_Y, z: PLAZA[1] });
  const KNAME = { car: 'car0', taxi: 'car1', bus: 'car2', fire: 'car3' };
  // Movers write their own matrices, so their proxies hang on the same Object3D
  for (const c of cars) { group.add(c.o); c.proxy = target(KNAME[c.kind], () => honk(c), c.o, [1.15, c.h + 0.15, c.L + 0.2], { small: true }); }
  for (const q of people) { group.add(q.o); target('ct_people', () => greet(q), q.o, [0.55, 1.1, 0.55], { small: true }); }

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const planeHit = (y) => { const { origin: o, direction: d } = ray.ray, t = (y - o.y) / d.y; return t > 0 ? { x: o.x + d.x * t, y, z: o.z + d.z * t, t } : null; };
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    camera.updateMatrixWorld(); group.updateMatrixWorld();
    ray.setFromCamera(ndc.set((px / w) * 2 - 1, 1 - (py / h) * 2), camera);
    const hit = ray.intersectObjects(proxies, false).find((q) => q.object.parent !== train || train.visible);
    let item = hit && hit.object.userData.item;
    const top = planeHit(KERB), onLand = top && Math.abs(top.x) < 20 && Math.abs(top.z) < 16.5, sea = planeHit(WATER_Y);
    const wall = Math.min(hit ? hit.distance : 1e9, onLand ? top.t : sea ? sea.t : 1e9);
    if (!item || !item.small) { // forgive a near miss on anything small, more so on open ground than on a big building
      let best = item ? 20 : 40;
      for (const it of items) {
        if (!it.small || (it.obj.parent === train && !train.visible)) continue;
        it.obj.getWorldPosition(wp); const away = wp.distanceTo(camera.position);
        if (wall < away - 2.5) continue;
        wp.project(camera); if (wp.z >= 1) continue;
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py) * (it.name === 'lamp' ? 1.6 : 1);
        if (d < best) { best = d; item = it; }
      }
    }
    if (!item && !sea && sunDisc.visible) { sunDisc.getWorldPosition(wp).project(camera); if (wp.z < 1 && Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py) < 60) { ctx.touched(); cycleTime(); return 'sun'; } }
    if (item) { ctx.touched(); item.act(); return item.name; }
    if (onLand) {
      ctx.touched(); const lawn = top.x > 2.9 && top.x < 13.2 && top.z > 1.8 && top.z < 9.6;
      fx.emit(10, top.x, 0.25, top.z, { color: lawn ? ['#ff6f91', '#ffd23c', '#8fd06a', '#ffffff'] : ['#f3e6cd', '#d9cdbb', '#ffffff'], speed: 1.1, up: 2.4, size: 0.09, life: 0.7, g: 7, jitter: 0.3 }); audio.play('plip', top, 0.5);
      return 'street';
    }
    if (sea && Math.hypot(sea.x, sea.z) < 56) { ctx.touched(); fx.emit(18, sea.x, WATER_Y + 0.1, sea.z, { color: ['#ffffff', '#c8f2ff', '#8fd0ea'], speed: 1.6, up: 4.6, size: 0.17, life: 0.9, g: 10 }); audio.play('ct_splash', sea); return 'ct_water'; }
    return '';
  }

  // ---------------------------------------------------------- keep the camera outside the buildings when zoomed right in
  const debug = { items, proxies, cars, ROUTES, TL, people, sched, TR, train, hook, heli, jib, load, blimp, boats, wheel, CR, PAD, shake, setCrane, freeCam: false, solids, show, signGeo, birds };
  const camDir = new THREE.Vector3();
  function guardCamera(dt) {
    if (debug.freeCam) return;
    const o = controls.target, d = camDir.copy(camera.position).sub(o).normalize(); let far = 12;
    for (const [x0, z0, x1, z1, h] of solids) { // where does the view line leave this box (grown a little)?
      let a = -1e9, b = 1e9; const G2 = 1.3;
      for (const [p, q, lo, hi] of [[o.x, d.x, x0 - G2, x1 + G2], [o.z, d.z, z0 - G2, z1 + G2], [o.y, d.y, -5, h + G2]]) { if (Math.abs(q) < 1e-5) { if (p < lo || p > hi) b = -1; continue; } const t0 = (lo - p) / q, t1 = (hi - p) / q; a = Math.max(a, Math.min(t0, t1)); b = Math.min(b, Math.max(t0, t1)); }
      if (b > a && b > 0) far = Math.max(far, b);
    }
    controls.minDistance = far > controls.minDistance ? far : lerp(controls.minDistance, far, Math.min(1, dt * 2));
  }

  // ---------------------------------------------------------- frame
  const waterPos = water.geometry.attributes.position, wBase = waterPos.array.slice();
  let puff = 0, wake = 0, toggle = 0, adIn = 9, base = new THREE.Color();
  setCrane(CR.a, CR.out, CR.drop); setHands();
  function update(dt, t) {
    siren = Math.max(0, siren - dt);
    sched.update(dt);
    driveAll(dt); walkAll(dt, t); driveTrain(dt);
    fire.o.updateMatrix(); [-0.28, 0.28].forEach((x, i) => { wp.set(x, 1.8, 1.1).applyMatrix4(fire.o.matrix); placeBulb(beaconAt[i], wp.x, wp.y, wp.z); }); bulbMesh.instanceMatrix.needsUpdate = true;
    lightBulbs(t);
    placeBirds(t);

    wheel.rotation.z -= dt * (0.22 + wheelBoost * 1.9);
    for (let i = 0; i < CAB; i++) { const a = (i / CAB) * TAU + wheel.rotation.z; dummy.position.set(Math.cos(a) * FW.r, Math.sin(a) * FW.r, 0).applyEuler(wheelBase.rotation).add(wheelBase.position); dummy.rotation.set(0, FW.ry, Math.sin(t * 2 + i) * (0.05 + wheelBoost * 0.25)); dummy.scale.setScalar(1); dummy.updateMatrix(); cabins.setMatrixAt(i, dummy.matrix); }
    cabins.instanceMatrix.needsUpdate = true;
    wheelBulbMat.color.setScalar(L.lights * (wheelBoost > 0.02 ? 0.8 + 0.5 * Math.sin(t * 18) * wheelBoost : 0.95));

    rotor.rotation.y += dt * (sched.has('heli') ? 24 : 1.2);
    blimpA += dt * 0.035;
    blimp.position.set(Math.cos(blimpA) * 31, 18.6 + Math.sin(t * 0.4) * 0.4 - blimpDip, Math.sin(blimpA) * 31); blimp.rotation.set(0, -blimpA, blimpRoll);
    for (const b of boats) {
      b.s += (b.v + b.boost) * dt; b.path.at(b.s + b.L * 0.3, pA); b.path.at(b.s - b.L * 0.3, pB);
      b.o.position.set((pA.x + pB.x) / 2, WATER_Y + 0.1 + Math.sin(t * 1.3 + b.p) * 0.06, (pA.z + pB.z) / 2); b.o.rotation.set(Math.sin(t * 1.1 + b.p) * 0.025, Math.atan2(pA.x - pB.x, pA.z - pB.z), Math.sin(t * 0.9 + b.p) * 0.035 + b.roll);
    }
    if ((wake -= dt) <= 0) { wake = 0.22; for (const b of boats) { wp.set((Math.random() - 0.5) * 1.1, 0, -b.L / 2).applyEuler(b.o.rotation).add(b.o.position); fx.emit(1 + (b.boost > 1 ? 2 : 0), wp.x, WATER_Y + 0.16, wp.z, { color: ['#ffffff', '#e4f6fc'], speed: 0.25, size: 0.13, life: 1.5, g: 0, drag: 0.5 }); } }
    if ((puff -= dt) <= 0) { puff = 0.3; wp.set(VENT[0], 0.9, L_Z + 1.2); steam(wp, 1, 1.1); if (Math.random() < 0.4) steam(cafeCup, 1, 0.9); }
    if (!sched.has('fountain')) { fx.emit(1, jet.x, jet.y, jet.z, { color: ['#ffffff', '#c8f2ff', '#8fe0f6'], speed: 0.55, up: 3.1, size: 0.11, life: 0.75, g: 9, jitter: 0.1 }); }
    if ((adIn -= dt) <= 0) { adIn = 9; if (!sched.has('ad')) adStep.play('ad', 0.7, turnAd()); }
    adStep.update(dt);
    if (clockSpin === 0) { const m = new Date().getMinutes(); if (m !== lastMin) { lastMin = m; setHands(); } }

    // the harbour rocks
    for (let i = 0; i < waterPos.count; i++) { const x = wBase[i * 3], z = wBase[i * 3 + 2]; waterPos.array[i * 3 + 1] = WATER_Y + 0.09 * Math.sin(x * 0.55 + t * 1.1) + 0.08 * Math.sin(z * 0.62 - t * 0.9 + x * 0.2); }
    waterPos.needsUpdate = true;

    // now and then somebody switches a light on or off
    if (L.win > 0.3 && (toggle -= dt) <= 0) {
      toggle = 0.5; const i = Math.floor(Math.random() * panes.length), a = paneGeo.attributes.color; panes[i].c = K(Math.random() < 0.6 ? WARM[i % 5] : OFF[i % 3]); paintPane(i);
      if (!a.updateRanges.length || a.updateRanges[0].count !== panes.length * 18) { a.clearUpdateRanges(); a.addUpdateRange(i * 18, 18); } a.needsUpdate = true;
    }
    search.rotation.y = Math.sin(t * 0.23) * 1.4 + t * 0.05;
    glowMat.color.copy(base).multiplyScalar(1 - 0.75 * lampFlash + 0.5 * bridgeWave);
    softMat.opacity = rayMat.opacity = L.lamp * (1 - 0.7 * lampFlash); haloMat.opacity = L.lamp * 0.72 * (1 - 0.7 * lampFlash);
    if (lampFlash > 0 && L.lamp < 0.05) glowMat.color.multiplyScalar(1 + lampFlash);
    fx.step(dt);
    guardCamera(dt);
  }
  function setAd(n) { adNow = n; const [u0, v0, u1, v1] = uvOf('ad' + n), uv = signGeo.attributes.uv; [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].forEach(([u, v], i) => uv.setXY(adSign * 4 + i, u, v)); uv.needsUpdate = true; }
  function adWidth(s) { const p = signGeo.attributes.position; [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => { wp.set(a * AD_W / 2 * s, 0.9 + AD_H / 2 + b * AD_H / 2, 0.05).applyMatrix4(boardM); p.setXYZ(adSign * 4 + i, wp.x, wp.y, wp.z); }); p.needsUpdate = true; }

  return {
    group, presets: PRESETS,
    camera: { pos: [23, 13.5, 28.5], target: [0, 5, 0], minDistance: 12, maxDistance: 46, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 62, far: 330, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['cityhum', 'ct_jazz'],
    joins: ['ferris', 'fountain', 'cart', 'sun', 'street', 'lamp', ...BLDG.map((_, i) => 'bldg' + i), 'tree0', 'tree1', 'tree2', 'tree3', 'car0', 'car1', 'car2', 'car3', 'light0', 'light1', 'neon0', 'neon1',
      'ct_train', 'ct_heli', 'ct_blimp', 'ct_crane', 'ct_clock', 'ct_ferry', 'ct_sail', 'ct_bridge', 'ct_billboard', 'ct_people', 'ct_pigeons', 'ct_water'],

    onLighting(cur) {
      const n = cur.nums, c = cur.colors;
      Object.assign(L, { win: n.win, lights: n.lights, lamp: n.lamp, sign: n.sign });
      cityMat.color.copy(c.warm).multiplyScalar(n.gain); movMat.color.copy(cityMat.color); landMat.color.copy(c.warm).multiplyScalar(lerp(1, n.gain, 0.5));
      waterMat.color.copy(c.water); base.copy(c.lampC).multiplyScalar(n.lights); trainMat.color.copy(c.trainC);
      paintPanes(n.win);
      farMat.color.copy(c.skyC); farMat.emissive.setScalar(n.skyWin);
      bulbMat.color.setScalar(n.lights); signMat.color.setScalar(n.sign);
      const on = n.lamp > 0.02; addMesh.visible = haloPts.visible = beams.visible = on; beamMat.opacity = n.lamp; search.visible = n.win > 0.95;
    },
    onTime(name) { audio.setBeds(name === 'day' ? ['cityhum'] : ['cityhum', 'ct_jazz']); },
    busy: () => sched.busy(),
    reset() { if (sched.active.delete('heli')) heliHome(); },
    tap, update, debug,
    dispose() {
      sched.active.clear();
      controls.minDistance = 12;
      for (const m of [trees, cabins, bulbMesh, coats, heads, pigeons, carLights, beams, busGlow, ...Object.values(kindMesh)]) m.dispose();
      fx.dispose(); disposeObject(group);
      for (const m of [cityMat, landMat, waterMat, movMat, litMat, showMat, glowMat, bulbMat, trainMat, softMat, rayMat, beamMat, inkMat, proxyMat, signMat, haloMat, farMat, wheelBulbMat]) m.dispose();
      dot.dispose(); signTex.dispose(); farTex.forEach((t) => t.dispose());
    },
  };
}

// ------------------------------------------------------------------ sounds
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const vibe = (s, at, n, vol = 0.5, dur = 1.2) => { s.tone({ at, dur, f: hz(n), vol, attack: 0.004 }); s.tone({ at, dur: dur * 0.35, f: hz(n) * 4, vol: vol * 0.16, attack: 0.002 }); };
const bellAt = (s, at, f, vol, dur) => [[1, 1], [2.0, 0.5], [2.76, 0.4], [5.4, 0.15]].forEach(([m, v]) => s.tone({ at, dur: dur / Math.sqrt(m), f: f * m, vol: vol * v, attack: 0.002 }));
const brass = (s, at, n, dur, vol = 0.3) => { for (const [m, v] of [[1, 1], [2, 0.5], [3, 0.3]]) s.tone({ at, dur, type: 'triangle', f: hz(n) * m, vol: vol * v, env: [[0.03, 1], [dur * 0.7, 0.75], [dur, 0]] }); };
const SOUNDS = {
  honk: [0.5, 0.6, 0.06, (s) => { for (const [at, d] of [[0, 0.13], [0.19, 0.24]]) for (const [f, v] of [[392, 0.42], [494, 0.34]]) s.tone({ at, dur: d, type: 'square', f, low: 1500, vol: v, env: [[0.01, 1], [d - 0.03, 0.9], [d, 0]] }); }],
  beep: [0.5, 0.42, 0.03, (s) => { for (const at of [0, 0.14, 0.28]) s.tone({ at, dur: 0.09, type: 'square', f: 880, low: 2400, vol: 0.45 }); }],
  flick: [0.9, 0.4, 0.08, (s) => { for (const at of [0, 0.09, 0.24, 0.31]) { s.noise({ at, dur: 0.05, type: 'highpass', f: 3200, vol: 0.5, attack: 0.001 }); s.tone({ at, dur: 0.06, type: 'sawtooth', f: 120, low: 900, vol: 0.4 }); } s.tone({ at: 0.4, dur: 0.45, type: 'sawtooth', f: 120, low: 700, vol: 0.18 }); }],
  cityhum: [11, 0.12, 0, (s) => { // distant traffic, a far horn, sparrows
    s.noise({ dur: 11, type: 'lowpass', f: 170, vol: 0.6, env: [[0, 1], [11, 1]] });
    [[0.8, 4], [5, 4.6]].forEach(([at, d]) => s.noise({ at, dur: d, type: 'bandpass', f: [[0, 480], [d * 0.5, 900], [d, 500]], q: 0.6, vol: 0.36, env: [[d * 0.4, 1], [d * 0.6, 0.65], [d, 0]] }));
    for (const [at, f] of [[2.6, 311], [2.6, 392], [7.4, 262]]) s.tone({ at, dur: 0.5, type: 'triangle', f, low: 700, vol: 0.12, env: [[0.05, 1], [0.35, 0.8], [0.5, 0]] });
    for (const at of [1.6, 1.75, 4.1, 4.22, 4.34, 8.6, 8.75]) s.tone({ at, dur: 0.07, f: [[0, 3300], [0.03, 4300], [0.06, 3500]], vol: 0.12 });
  }],
  // Evening: slow vibraphone over a walking bass, our own tune. Rests for the first second, where the end is blended in.
  ct_jazz: [22.6, 0.12, 0, (s) => {
    const B = 0.45, tune = [[0, 74], [1.67, 72], [2, 69], [3, 65], [4.67, 67], [5, 69], [6, 72], [8, 70], [9.67, 69], [10, 65], [11, 62], [12, 64], [14, 67], [16, 69], [17.67, 72], [18, 74], [19, 77], [20.67, 76], [21, 72], [22, 69], [24, 70], [25, 67], [26, 64], [27, 67], [28, 65], [32, 69], [33.67, 67], [34, 65], [35, 62], [36, 64], [37, 67], [38, 72], [40, 69], [41.67, 65], [42, 62], [43, 65]];
    for (const [b, n] of tune) vibe(s, 1 + b * B, n, 0.5, 1.7);
    [38, 41, 45, 48, 43, 47, 50, 41, 36, 40, 43, 45, 41, 45, 48, 40, 38, 41, 45, 44, 43, 47, 50, 53, 48, 43, 40, 43, 41, 45, 48, 41, 38, 41, 45, 48, 43, 47, 50, 47, 41, 45, 48, 45].forEach((n, i) => s.tone({ at: 1 + i * B, dur: 0.5, type: 'triangle', f: hz(n), low: 500, vol: 0.62 }));
    for (let i = 0; i < 44; i++) s.noise({ at: 1 + i * B, dur: i % 2 ? 0.12 : 0.05, type: 'highpass', f: 6500, vol: i % 2 ? 0.13 : 0.06 });
  }],
  ct_fanfare: [3.4, 0.6, 0, (s) => { [[0, 60, 0.25], [0.25, 65, 0.25], [0.5, 69, 0.25], [0.75, 72, 0.6], [1.35, 70, 0.25], [1.6, 72, 0.25], [1.85, 77, 1.4]].forEach(([at, n, d]) => { brass(s, at, n, d, 0.34); brass(s, at, n - 5, d, 0.2); brass(s, at, n - 12, d, 0.22); }); s.noise({ at: 1.85, dur: 1.4, type: 'highpass', f: 5000, vol: 0.3 }); }],
  ct_firework: [2.0, 0.75, 0.08, (s) => { s.tone({ dur: 0.4, f: [[0, 130], [0.35, 45]], vol: 1, attack: 0.002 }); s.noise({ dur: 0.5, type: 'lowpass', f: 900, vol: 0.8, attack: 0.002 }); for (let i = 0; i < 22; i++) s.noise({ at: 0.25 + Math.random() * 1.4, dur: 0.05, type: 'highpass', f: 4200, vol: 0.3, attack: 0.001 }); }],
  ct_glass: [2.4, 0.45, 0, (s) => { [72, 74, 79, 81, 86, 88, 93, 91, 86, 81].forEach((n, i) => vibe(s, i * 0.14, n, 0.5, 1)); }],
  ct_knock: [1.5, 0.5, 0, (s) => { [0, 0.15, 0.3].forEach((at) => { s.tone({ at, dur: 0.12, f: [[0, 240], [0.1, 160]], vol: 0.9, attack: 0.001 }); s.noise({ at, dur: 0.04, f: 900, vol: 0.4 }); }); [67, 72, 76].forEach((n, i) => brass(s, 0.55 + i * 0.14, n, i === 2 ? 0.6 : 0.16, 0.3)); }],
  ct_weld: [3.0, 0.42, 0.03, (s) => { for (const [at, d] of [[0, 0.7], [0.95, 0.5], [1.7, 1.0]]) s.noise({ at, dur: d, type: 'highpass', f: 2400, vol: 0.6, env: [[0.02, 1], [d - 0.05, 0.8], [d, 0]], flutter: [48, 0.7] }); [0.8, 1.55, 2.75].forEach((at) => { s.tone({ at, dur: 0.25, f: 1900, vol: 0.35, attack: 0.001 }); s.tone({ at, dur: 0.12, f: 760, vol: 0.4, attack: 0.001 }); }); }],
  ct_show: [5, 0.55, 0, (s) => { // a bar or two of mambo
    const T0 = 0.2; [0, 3, 6, 10, 12, 16, 19, 22].forEach((k, i) => { for (const n of [[62, 65, 69], [60, 64, 70]][i > 3 ? 1 : 0]) brass(s, k * T0, n, 0.18, 0.22); }); [74, 0, 77, 76, 0, 74, 72, 0, 69, 70, 72, 0, 74, 0, 81, 81].forEach((n, i) => { if (n) brass(s, 0.1 + i * T0 * 1.4, n, 0.22, 0.26); });
    for (let i = 0; i < 24; i++) { s.noise({ at: i * T0, dur: 0.05, type: 'highpass', f: 5200, vol: i % 4 === 2 ? 0.4 : 0.18 }); if (i % 4 === 0) s.tone({ at: i * T0, dur: 0.16, f: [[0, 150], [0.14, 70]], vol: 0.7 }); if (i % 8 === 3 || i % 8 === 6) s.tone({ at: i * T0, dur: 0.09, f: [[0, 420], [0.08, 330]], vol: 0.45 }); }
  }],
  ct_coffee: [2.6, 0.45, 0.03, (s) => { s.noise({ dur: 1.5, type: 'highpass', f: [[0, 2600], [1.4, 4200]], vol: 0.5, env: [[0.08, 1], [1.1, 0.7], [1.5, 0]], flutter: [24, 0.3] }); [76, 79, 84].forEach((n, i) => vibe(s, 1.5 + i * 0.1, n, 0.55, 0.8)); }],
  ct_radio: [4, 0.42, 0, (s) => { [67, 70, 72, 0, 72, 70, 67, 65, 67, 0, 63, 65, 60, 0, 60, 63].forEach((n, i) => { if (n) s.tone({ at: i * 0.24, dur: 0.28, type: 'square', low: 1700, f: hz(n), vol: 0.32, vib: [6, 4] }); if (i % 2 === 0) s.tone({ at: i * 0.24, dur: 0.22, type: 'triangle', low: 500, f: hz([36, 36, 43, 43, 41, 41, 36, 43][i / 2]), vol: 0.6 }); s.noise({ at: i * 0.24, dur: 0.04, type: 'highpass', f: 5600, vol: 0.18 }); }); }],
  ct_bellhop: [2.4, 0.5, 0, (s) => { bellAt(s, 0, 1480, 0.7, 1); bellAt(s, 0.22, 1480, 0.7, 1.2); [65, 69, 72, 77].forEach((n, i) => vibe(s, 0.7 + i * 0.12, n, 0.45, 1)); }],
  ct_flip: [0.9, 0.42, 0.04, (s) => { for (let i = 0; i < 9; i++) s.noise({ at: i * 0.045, dur: 0.03, f: 1500 + i * 180, q: 2, vol: 0.55, attack: 0.001 }); vibe(s, 0.42, 84, 0.45, 0.45); }],
  ct_siren: [5.4, 0.42, 0, (s) => { const f = []; for (let i = 0; i <= 9; i++) f.push([i * 0.58, i % 2 ? 960 : 620]); for (const [m, v] of [[1, 0.5], [1.01, 0.3]]) s.tone({ dur: 5.3, type: 'triangle', f: f.map(([t, q]) => [t, q * m]), low: 2400, vol: v, env: [[0.1, 1], [4.2, 0.8], [5.3, 0]] }); }],
  ct_hello: [0.6, 0.5, 0.06, (s) => { for (const [at, a, b] of [[0, 330, 470], [0.2, 480, 360]]) { s.tone({ at, dur: 0.2, type: 'triangle', f: [[0, a], [0.1, b], [0.19, a]], vol: 0.8, attack: 0.02 }); s.tone({ at, dur: 0.18, f: [[0, a * 2.5], [0.1, b * 2.4], [0.17, a * 2.4]], vol: 0.25, attack: 0.02 }); } }],
  ct_flap: [2.2, 0.45, 0.06, (s) => { for (let i = 0; i < 22; i++) s.noise({ at: i * 0.07 + Math.random() * 0.03, dur: 0.06, f: 700 + Math.random() * 700, q: 0.8, vol: 0.7 * (1 - i / 26) }); for (const at of [0.05, 0.5]) s.tone({ at, dur: 0.4, f: [[0, 330], [0.15, 410], [0.38, 300]], vib: [19, 26], vol: 0.35 }); }],
  ct_fountain: [3.2, 0.5, 0.04, (s) => { s.noise({ dur: 3, f: [[0, 900], [0.5, 2600], [3, 1200]], q: 0.5, vol: 0.8, env: [[0.3, 1], [2, 0.7], [3, 0]], flutter: [13, 0.25] }); for (let i = 0; i < 16; i++) { const f = 500 + Math.random() * 900; s.tone({ at: 0.3 + Math.random() * 2.4, dur: 0.08, f: [[0, f], [0.07, f * 1.7]], vol: 0.28 }); } }],
  ct_ding: [1.4, 0.5, 0.02, (s) => { bellAt(s, 0, 1760, 0.6, 0.7); bellAt(s, 0.14, 1760, 0.6, 0.9); s.noise({ at: 0.4, dur: 0.9, type: 'highpass', f: 3800, vol: 0.3, flutter: [31, 0.6] }); }],
  ct_wheel: [5.2, 0.45, 0, (s) => { [72, 76, 79, 76, 72, 76, 79, 76, 74, 77, 81, 77, 74, 77, 81, 83, 84].forEach((n, i) => { s.tone({ at: i * 0.28, dur: 0.3, type: 'square', low: 2000, f: hz(n), vol: 0.3 }); if (i % 2 === 0) s.tone({ at: i * 0.28, dur: 0.24, type: 'triangle', f: hz(i % 4 ? 55 : 48), vol: 0.5 }); }); }],
  ct_rustle: [1.1, 0.5, 0.1, (s) => { for (let i = 0; i < 12; i++) s.noise({ at: i * 0.07 + Math.random() * 0.03, dur: 0.15, f: 3200 + Math.random() * 2800, q: 0.8, vol: 0.75 * (1 - i / 14), attack: 0.03 }); }],
  ct_doors: [0.9, 0.35, 0, (s) => { bellAt(s, 0, 988, 0.5, 0.5); bellAt(s, 0.25, 784, 0.5, 0.6); }],
  ct_train: [3.4, 0.55, 0.02, (s) => { for (const f of [466, 587]) s.tone({ dur: 0.75, type: 'triangle', f, vol: 0.45, env: [[0.04, 1], [0.6, 0.9], [0.75, 0]] }); for (let i = 0; i < 9; i++) for (const o of [0, 0.1]) { const at = 0.8 + i * 0.28 + o; s.noise({ at, dur: 0.07, f: 420, q: 1.2, vol: 0.8 }); s.tone({ at, dur: 0.06, f: 130, vol: 0.4 }); } }],
  ct_heli: [7.5, 0.5, 0, (s) => { s.noise({ dur: 7.4, type: 'lowpass', f: 520, vol: 1, env: [[1.2, 0.9], [5.6, 0.8], [7.4, 0]], flutter: [11.5, 0.9] }); s.tone({ dur: 7.2, type: 'sawtooth', f: [[0, 60], [1.4, 92], [7, 88]], low: 260, vol: 0.4, env: [[1.2, 1], [5.6, 0.8], [7.2, 0]] }); }],
  ct_blimp: [3, 0.45, 0, (s) => { s.tone({ dur: 2.6, type: 'triangle', f: [[0, 110], [1.2, 146], [2.6, 98]], low: 600, vol: 0.6, env: [[0.3, 1], [2, 0.7], [2.6, 0]] }); [77, 81, 84, 89].forEach((n, i) => vibe(s, 0.5 + i * 0.18, n, 0.4, 0.9)); }],
  ct_crane: [6, 0.42, 0, (s) => { s.tone({ dur: 5.8, type: 'sawtooth', f: [[0, 70], [1, 118], [4.8, 112], [5.8, 64]], low: 520, vol: 0.45, vib: [16, 4], env: [[0.4, 1], [5, 0.8], [5.8, 0]] }); for (const at of [0.1, 0.45, 0.8]) s.tone({ at, dur: 0.2, type: 'square', f: 1040, low: 2600, vol: 0.22 }); s.noise({ at: 4.9, dur: 0.3, f: 380, vol: 0.6 }); }],
  ct_chime: [5, 0.6, 0, (s) => { [72, 68, 70, 63].forEach((n, i) => bellAt(s, i * 0.55, hz(n), 0.55, 2)); [2.6, 3.4].forEach((at) => bellAt(s, at, hz(48), 0.8, 1.6)); }],
  ct_horn: [2.6, 0.65, 0, (s) => { for (const f of [98, 147, 196]) s.tone({ dur: 2.3, type: 'sawtooth', f, low: 620, vol: 0.42, env: [[0.12, 1], [1.8, 0.9], [2.3, 0]] }); }],
  ct_tug: [1.6, 0.55, 0, (s) => { for (const [at, d] of [[0, 0.3], [0.45, 0.8]]) for (const f of [233, 294]) s.tone({ at, dur: d, type: 'sawtooth', f, low: 900, vol: 0.4, env: [[0.04, 1], [d * 0.8, 0.9], [d, 0]] }); }],
  ct_sail: [2, 0.5, 0.03, (s) => { bellAt(s, 0, 1100, 0.55, 1); bellAt(s, 0.26, 1100, 0.55, 1.4); s.noise({ at: 0.4, dur: 1.4, f: [[0, 500], [0.6, 1300], [1.4, 500]], q: 0.7, vol: 0.6, env: [[0.5, 1], [1.4, 0]], flutter: [9, 0.4] }); }],
  ct_harp: [2.8, 0.45, 0, (s) => { for (let i = 0; i < 18; i++) vibe(s, i * 0.11, [53, 57, 60, 64, 65, 69, 72, 76, 77, 81, 84, 88, 89, 93, 96, 93, 89, 84][i], 0.42, 1); }],
  ct_splash: [0.9, 0.55, 0.1, (s) => { s.noise({ dur: 0.75, f: [[0, 2600], [0.7, 700]], q: 0.6, vol: 1 }); s.noise({ dur: 0.25, type: 'lowpass', f: 420, vol: 0.9 }); for (let i = 0; i < 6; i++) { const f = 400 + Math.random() * 600; s.tone({ at: 0.12 + Math.random() * 0.5, dur: 0.09, f: [[0, f], [0.08, f * 1.9]], vol: 0.3 }); } }],
};
