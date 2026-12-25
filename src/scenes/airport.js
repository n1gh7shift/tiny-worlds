// Muddlewick International: a small, busy, slightly hopeless airport in green hills. Four invented airlines
// (Noodle Air, Odd Sock Airways, Snail Air Cargo, Teapot Air) land, taxi, unload, push back and take off all day.
// Round about: a terminal whose roof would like to fly, a control tower with a harassed controller, a lemonade
// tanker, a baggage train and carousel, a lost balloon, a biplane, a helicopter, sheep with no road sense.
// Two set pieces: tap the big cloud for a storm that ends in a rainbow, or the plane spotters for an air show.
//
// Nothing collides because everything that moves on the tarmac has to CLAIM the ground first (see `claim`):
//   RWY runway, W and E the waiting places at its two ends, TX the taxiway, G0..G2 the gates, S the road behind the
//   parked planes, F the road in front of them, L0 L1 L3 the lanes between them, H the lane by the baggage hall.
// Claims are all-or-nothing and traffic is one way round, so it can't deadlock either.
//
// Built for a weak GPU without instancing. Planes are one mesh each. Everything else that moves is a part hung on a
// skeleton of plain Object3Ds (`rig`, never rendered) and copied on the CPU into one mesh per material (see push).
// One atlas holds the lettering; its twin, used as an emissive map, makes windows and lamps glow at night for free.
//
// Extra preset keys: `lamp` (lights 0..1), `cloud`, `cloudGlow`, `fx` (tint on puffs and trails), `mist` (a little
// added light so nothing goes black).
import * as THREE from 'three';
import { C, lerp, smoothstep, clamp01, vnoise, hash, makeRand, prep, paint, jitter, mergeGeometries, makeScheduler, disposeObject, TAU, TINY } from '../kit.js';

const PRESETS = {
  day: {
    top: '#1f78d6', horizon: '#bfe4f6', el: 52, az: 62, sun: '#fff1d2', sunI: 2.5, disc: '#fff7d6',
    hemiSky: '#e6f4ff', hemiGround: '#93b380', hemiI: 1.35, stars: 0, glow: 0.3,
    lamp: 0, cloud: '#ffffff', cloudGlow: '#50606c', fx: '#ffffff', mist: '#000000',
  },
  sunset: {
    top: '#4a3a92', horizon: '#ffa56a', el: 24, discEl: 6, az: -112, sun: '#ffb078', sunI: 2.5, disc: '#ffe39a',
    hemiSky: '#ffc8b8', hemiGround: '#8a7088', hemiI: 1.75, stars: 0.1, glow: 0.8,
    lamp: 0.6, cloud: '#f7a08c', cloudGlow: '#7a3448', fx: '#ffd8b8', mist: '#0e0408',
  },
  night: {
    top: '#050a2c', horizon: '#27487e', el: 48, discEl: 11, az: -70, sun: '#a4c2ff', sunI: 1.05, disc: '#f2f7ff',
    hemiSky: '#6c8ee0', hemiGround: '#2f4d78', hemiI: 1.75, stars: 1, glow: 0.22,
    lamp: 1, cloud: '#33497c', cloudGlow: '#0a1632', fx: '#b4c6ea', mist: '#050c1e',
  },
};

const T = 3.8, R = 11.2;                    // taxiway and runway centre lines (z)
const GX = [-10.2, -2, 6.2], PARK = -5.4;   // gates, and where the main wheels stop
const HOLDW = -17, HOLDE = 18, TURN = (R - T) / 2, BEND = 4.5;
const LANE = { L0: -14.3, L1: -6.1, L3: 10.3 }, ROADF = -10.4, ROADS = -1.1, HALL = 13.5;
const TOWER = { x: 15.7, z: -15.2, y: 9.2 }, HANGAR = { x: -23.2, z: -9.5, ry: 0.62 }, PAD = { x: 23.6, z: -8.6 };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const arc = (k) => Math.sin(clamp01(k) * Math.PI);
const turnTo = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const PARTY = ['#ff5d73', '#ffc93c', '#4cc9a0', '#4a9df8', '#b57bee', '#ff944d'];

// ---------------------------------------------------------------- routes on the ground
// A line of points, corners rounded to radius r. at(s, out) gives place and heading; past either end it runs straight on.
function route(pts, r = 0) {
  const x = [], z = [], S = [0];
  const push = (a, b) => { const n = x.length; if (n && Math.hypot(a - x[n - 1], b - z[n - 1]) < 1e-3) return; x.push(a); z.push(b); if (n) S.push(S[n - 1] + Math.hypot(a - x[n - 1], b - z[n - 1])); };
  pts.forEach((p, i) => {
    if (!r || !i || i === pts.length - 1) return push(p[0], p[1]);
    const a = pts[i - 1], b = pts[i + 1], la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ua = [(a[0] - p[0]) / la, (a[1] - p[1]) / la], ub = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
    const ang = Math.acos(Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1]))), d = Math.min(r / Math.tan(ang / 2), la * 0.98, lb * 0.98), rr = d * Math.tan(ang / 2);
    const h = Math.hypot(ua[0] + ub[0], ua[1] + ub[1]), c = [p[0] + ((ua[0] + ub[0]) / h) * (rr / Math.sin(ang / 2)), p[1] + ((ua[1] + ub[1]) / h) * (rr / Math.sin(ang / 2))];
    const a0 = Math.atan2(p[1] + ua[1] * d - c[1], p[0] + ua[0] * d - c[0]), da = turnTo(a0, Math.atan2(p[1] + ub[1] * d - c[1], p[0] + ub[0] * d - c[0])), n = Math.max(4, Math.ceil(Math.abs(da) * rr / 0.25));
    for (let k = 0; k <= n; k++) push(c[0] + Math.cos(a0 + (da * k) / n) * rr, c[1] + Math.sin(a0 + (da * k) / n) * rr);
  });
  const N = x.length, len = S[N - 1];
  return {
    len,
    at(s, o) {
      let lo = 0, hi = N - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m] <= s) lo = m; else hi = m - 1; }
      const k = (s - S[lo]) / (S[lo + 1] - S[lo]), h = Math.atan2(x[lo + 1] - x[lo], z[lo + 1] - z[lo]);
      o.x = lerp(x[lo], x[lo + 1], k); o.z = lerp(z[lo], z[lo + 1], k); o.h = h;
      if (k > 0.5 && lo < N - 2) o.h = h + turnTo(h, Math.atan2(x[lo + 2] - x[lo + 1], z[lo + 2] - z[lo + 1])) * (k - 0.5);
      else if (k < 0.5 && lo > 0) o.h = h + turnTo(h, Math.atan2(x[lo] - x[lo - 1], z[lo] - z[lo - 1])) * (0.5 - k);
      return o;
    },
  };
}
const half = (cx, dir) => Array.from({ length: 41 }, (_, i) => { const a = (i / 40) * Math.PI; return [cx + dir * TURN * Math.sin(a), (T + R) / 2 + dir * TURN * Math.cos(a)]; });

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group(), rand = makeRand(9127);
  const jit = (c, amt = 0.05) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const wp = V(), wq = V(), wr = V(), UP = V(0, 1, 0), m4 = new THREE.Matrix4(), O = { x: 0, z: 0, h: 0 };

  // ---------------------------------------------------------- the atlas: lettering and pictures, and what glows
  const AT = 1024, reg = {}, cvA = document.createElement('canvas'), cvE = document.createElement('canvas');
  for (const c of [cvA, cvE]) c.width = c.height = AT;
  const gA = cvA.getContext('2d'), gE = cvE.getContext('2d');
  gA.fillStyle = '#ffffff'; gA.fillRect(0, 0, AT, AT); gE.fillStyle = '#000000'; gE.fillRect(0, 0, AT, AT);
  // plain swatches: n doesn't glow; the others only glow when the lamps are on
  [['n', '#000000'], ['w', '#ffd27a'], ['m', '#b8843c'], ['d', '#5c4424'], ['c', '#e8f2ff'], ['r', '#ff3a2c'], ['g', '#38f08a'], ['b', '#3a7cff'], ['a', '#ffa21e'], ['p', '#ff6ad0']].forEach(([k, e], i) => {
    gE.fillStyle = e; gE.fillRect(i * 64, 0, 64, 64); reg[k] = [i * 64 + 24, 24, 16, 16];
  });
  function art(name, x, y, w, h, glow, fn) {
    reg[name] = [x + 3, y + 3, w - 6, h - 6];
    for (const g of [gA, gE]) { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); if (g === gE) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.globalAlpha = glow; } fn(g, w, h); g.restore(); }
  }
  const FONT = '"Arial Black", Impact, sans-serif';
  const words = (g, text, x, y, size, color, max, font = FONT) => { g.fillStyle = color; g.font = `900 ${size}px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y, max); };
  const title = (bg, fg, text) => (g, w, h) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); words(g, text, w / 2, h / 2 + 4, h * 0.84, fg, w - 24); };
  art('t0', 0, 64, 512, 96, 0.35, title('#fff0cc', '#d23c28', 'NOODLE AIR'));
  art('t1', 512, 64, 512, 96, 0.35, title('#a98be6', '#fff6d8', 'ODD SOCK'));
  art('t2', 0, 160, 512, 96, 0.35, title('#7fb850', '#4a2c16', 'SNAIL AIR'));
  art('t3', 512, 160, 512, 96, 0.35, title('#f4f8fc', '#2560b8', 'TEAPOT AIR'));
  art('f0', 0, 256, 192, 192, 0.3, (g, w) => { // a bowl of noodles
    g.fillStyle = '#d23c28'; g.fillRect(0, 0, w, w); g.strokeStyle = '#ffd873'; g.lineWidth = 11;
    for (let i = 0; i < 5; i++) { g.beginPath(); for (let y = 0; y <= 80; y += 4) g.lineTo(50 + i * 23 + Math.sin(y * 0.13 + i) * 9, 34 + y); g.stroke(); }
    g.fillStyle = '#fff4dc'; g.beginPath(); g.arc(96, 104, 66, 0, Math.PI); g.fill(); g.fillStyle = '#2c8a78'; g.fillRect(36, 118, 120, 9);
  });
  art('f1', 192, 256, 192, 192, 0.3, (g, w) => { ['#ff8a3c', '#fff0d0', '#3cb88c', '#fff0d0', '#ee5a9c', '#fff0d0', '#5a6cf0'].forEach((c, i) => { g.fillStyle = c; g.fillRect(0, i * 28, w, 28); }); });
  art('f2', 384, 256, 192, 192, 0.3, (g, w) => { // a curl of shell
    g.fillStyle = '#f0c070'; g.fillRect(0, 0, w, w); g.strokeStyle = '#8a4a22'; g.lineWidth = 17; g.lineCap = 'round'; g.beginPath();
    for (let a = 0; a < 17; a += 0.15) g.lineTo(98 + Math.cos(a) * a * 4.6, 96 + Math.sin(a) * a * 4.6); g.stroke();
  });
  art('f3', 576, 256, 192, 192, 0.3, (g, w) => { g.fillStyle = '#2560b8'; g.fillRect(0, 0, w, w); g.fillStyle = '#f4f8fc'; for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(34 + (i % 3) * 62, 34 + Math.floor(i / 3) * 62, 17, 0, TAU); g.fill(); } });
  art('name', 0, 448, 1024, 96, 0.9, title('#12556a', '#fff4d0', 'MUDDLEWICK INTERNATIONAL'));
  art('reclaim', 0, 544, 512, 96, 0.8, title('#ffc93c', '#2a2438', 'LOST & FOUND-ISH'));
  art('hangar', 512, 544, 512, 96, 0.7, title('#fff0d8', '#b8402c', 'DO NOT PEEK'));
  art('fizz', 0, 640, 512, 128, 0.35, (g, w, h) => { g.fillStyle = '#ffe14a'; g.fillRect(0, 0, w, h); words(g, 'LEMONADE', w / 2 + 40, h / 2 + 4, 84, '#2f9a58', w - 130); g.fillStyle = '#fff8c8'; g.beginPath(); g.arc(52, 64, 40, 0, TAU); g.fill(); g.strokeStyle = '#f0b400'; g.lineWidth = 7; for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 4; g.beginPath(); g.moveTo(52 - Math.cos(a) * 34, 64 - Math.sin(a) * 34); g.lineTo(52 + Math.cos(a) * 34, 64 + Math.sin(a) * 34); g.stroke(); } });
  art('fire', 512, 640, 256, 64, 0.4, title('#d8322c', '#ffffff', 'SPLASH'));
  art('spot', 512, 704, 384, 128, 0.35, (g, w, h) => { g.fillStyle = '#fff6dc'; g.fillRect(0, 0, w, h); words(g, 'PLANE SPOTTERS', w / 2, 40, 42, '#2a5aa8', w - 20); words(g, 'TODAY: 9  SHEEP: LOTS', w / 2, 92, 28, '#c04a30', w - 20); });
  ['1', '2', '3'].forEach((n, i) => art('g' + n, i * 128, 832, 128, 128, 0.9, (g, w) => { g.fillStyle = '#ffc93c'; g.fillRect(0, 0, w, w); words(g, n, 64, 70, 108, '#1d2a3a'); }));
  ['08', '26'].forEach((n, i) => art('r' + n, 384 + i * 192, 832, 192, 128, 0, (g, w, h) => { g.fillStyle = '#4b515c'; g.fillRect(0, 0, w, h); words(g, n, w / 2, h / 2 + 6, 120, '#f4f4ee', w - 16); }));
  art('pad', 768, 832, 192, 192, 0.3, (g, w) => { g.fillStyle = '#5a6270'; g.fillRect(0, 0, w, w); g.strokeStyle = '#ffd34a'; g.lineWidth = 12; g.beginPath(); g.arc(96, 96, 82, 0, TAU); g.stroke(); words(g, 'H', 96, 104, 120, '#ffffff'); });
  art('stairs', 768, 256, 256, 64, 0.3, title('#ffffff', '#e0662a', 'UP WE GO'));
  const texOf = (cv) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  const mapA = texOf(cvA), mapE = texOf(cvE);

  // ---------------------------------------------------------- materials
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...o });
  const landMat = lam(), atlasMat = lam({ map: mapA, emissiveMap: mapE, emissive: '#000000', side: THREE.DoubleSide, shadowSide: THREE.BackSide }), cloudMat = lam({ fog: false }), stormMat = lam({ fog: false }), balloonMat = lam({ side: THREE.DoubleSide });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), fxMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });

  // our own shadow material: three's shared one would hang on to the atlas after this scene has gone, and upload it again
  const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });

  // ---------------------------------------------------------- modelling. Everything faces +z; its left is +x.
  const uvOf = (n) => { const r = reg[n]; return [(r[0] + r[2] / 2) / AT, 1 - (r[1] + r[3] / 2) / AT]; };
  function skin(g, color, sw = 'n') { // plain-coloured geometry, pointed at a swatch
    const o = prep(g, typeof color === 'function' ? null : typeof color === 'string' ? C(color) : color), n = o.attributes.position.count, uv = new Float32Array(n * 2), [u, v] = uvOf(sw);
    if (typeof color === 'function') paint(o, color);
    for (let i = 0; i < n; i++) { uv[i * 2] = u; uv[i * 2 + 1] = v; }
    o.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); if (!o.attributes.normal) o.computeVertexNormals();
    return o;
  }
  const ico = (d) => (c, sx, sy, sz, x = 0, y = 0, z = 0, sw) => skin(new THREE.IcosahedronGeometry(1, d), c, sw).scale(sx, sy, sz).translate(x, y, z);
  const bit = ico(0), ball = ico(1);
  const gem = (c, sx, sy, sz, x = 0, y = 0, z = 0, sw) => skin(new THREE.OctahedronGeometry(1, 0), c, sw).scale(sx, sy, sz).translate(x, y, z);
  const slab = (c, sx, sy, sz, x = 0, y = 0, z = 0, sw) => skin(new THREE.BoxGeometry(sx, sy, sz), c, sw).translate(x, y, z);
  function rod(c, r0, r1, a, b, sides = 6, open = false, sw) { // tapered stick from a to b
    const p = V(...a), q = V(...b).sub(p), len = q.length();
    return skin(new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), c, sw).translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, q.normalize())).translate(...a);
  }
  function raw(pos, color, sw) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return skin(g, color, sw); }
  const quad = (pos, a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  const pane = (c, a, b, d, e, sw) => { const p = []; quad(p, a, b, d, e); return raw(p, c, sw); };
  function decal(name, a, b, c, d, color = '#ffffff') { // corners as the reader sees them: bottom left, bottom right, top right, top left
    const g = pane(color, a, b, c, d), r = reg[name], u0 = r[0] / AT, u1 = (r[0] + r[2]) / AT, v1 = 1 - r[1] / AT, v0 = 1 - (r[1] + r[3]) / AT;
    g.attributes.uv.array.set([u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1]); return g;
  }
  function hexa(c, b, t) { // a solid between two four-cornered faces
    const p = []; quad(p, b[3], b[2], b[1], b[0]); quad(p, t[0], t[1], t[2], t[3]);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(p, b[i], b[j], t[j], t[i]); }
    return raw(p, c);
  }
  // wing: root and tip as [x, y, zFront, zBack, thickness]
  const wing = (c, a, b) => hexa(c, [[a[0], a[1], a[2]], [a[0], a[1] + a[4], (a[2] + a[3]) / 2 + 0.1], [a[0], a[1], a[3]], [a[0], a[1] - a[4] * 0.4, (a[2] + a[3]) / 2]], [[b[0], b[1], b[2]], [b[0], b[1] + b[4], (b[2] + b[3]) / 2], [b[0], b[1], b[3]], [b[0], b[1] - b[4] * 0.4, (b[2] + b[3]) / 2]]);
  function loft(pts, sides, color, amt = 0.02) { // skin over oval rings [z, y, halfWidth, halfHeight]; color(ring, side)
    const ring = pts.map(([z, y, w, h]) => Array.from({ length: sides }, (_, j) => { const a = ((j + 0.5) / sides) * TAU; return [Math.cos(a) * w, y + Math.sin(a) * h, z]; })), pos = [], cols = [];
    const tone = (i, j) => jit(typeof color === 'function' ? color(i, j) : color, amt);
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < sides; j++) { const k = (j + 1) % sides, c = tone(i, k); pos.push(...ring[i][j], ...ring[i][k], ...ring[i + 1][j], ...ring[i][k], ...ring[i + 1][k], ...ring[i + 1][j]); cols.push(c, c); }
    for (const i of [0, pts.length - 1]) for (let j = 0; j < sides; j++) { pos.push(0, pts[i][1], pts[i][0], ...ring[i][j], ...ring[i][(j + 1) % sides]); cols.push(tone(Math.min(i, pts.length - 2), 0)); }
    return raw(pos, (c, i) => cols[i]);
  }
  const join = (l) => { const g = mergeGeometries(l); l.forEach((o) => o.dispose()); return g; };
  const place = (list, x, y, z, ry = 0) => { for (const g of list) g.rotateY(ry).translate(x, y, z); return list; };
  const mk = (geo, mat = atlasMat, cast = true, receive = false) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; if (cast) m.customDepthMaterial = depthMat; group.add(m); return m; };

  // ---------------------------------------------------------- the skeleton and its batches of parts
  const rig = new THREE.Object3D(), batches = [], links = [], skins = [];
  const node = (parent = rig, x = 0, y = 0, z = 0) => { const o = new THREE.Object3D(); o.position.set(x, y, z); parent.add(o); return o; };
  function weld(geo) { // share corners with the same place, colour and swatch. Flat shading needs no normals.
    const P = geo.attributes.position.array, K = geo.attributes.color.array, U = geo.attributes.uv.array, seen = new Map(), pos = [], col = [], uv = [], idx = [];
    for (let i = 0; i < P.length / 3; i++) {
      const v = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2], K[i * 3], K[i * 3 + 1], K[i * 3 + 2], U[i * 2], U[i * 2 + 1]], key = v.map((q) => Math.round(q * 1e4)).join();
      if (!seen.has(key)) { seen.set(key, pos.length / 3); pos.push(v[0], v[1], v[2]); col.push(v[3], v[4], v[5]); uv.push(v[6], v[7]); }
      idx.push(seen.get(key));
    }
    geo.dispose();
    return { pos: new Float32Array(pos), col, uv, idx, n: pos.length / 3 };
  }
  const batch = (list, mat = atlasMat) => { const b = { ...weld(Array.isArray(list) ? join(list) : list), mat, nodes: [], mesh: null }; batches.push(b); return b; };
  function put(b, parent, x = 0, y = 0, z = 0, color = '#ffffff', s = null) { // hang a copy of a part; s stretches this part only
    const o = node(parent, x, y, z); o.userData = { s, b, c: C(color), last: new Float32Array(15) }; b.nodes.push(o); return o;
  }
  const tintOf = (o) => { const { b, at, c } = o.userData, a = b.mesh.geometry.attributes.color.array; for (let v = 0; v < b.n * 3; v += 3) { a[at + v] = b.col[v] * c.r; a[at + v + 1] = b.col[v + 1] * c.g; a[at + v + 2] = b.col[v + 2] * c.b; } };
  const recolour = (o, c) => { o.userData.c.set(c); tintOf(o); o.userData.b.mesh.geometry.attributes.color.needsUpdate = true; };
  function buildSkins() {
    for (const mat of new Set(batches.map((b) => b.mat))) {
      const own = batches.filter((b) => b.mat === mat), total = own.reduce((n, b) => n + b.n * b.nodes.length, 0), idx = [], g = new THREE.BufferGeometry(), uv = new Float32Array(total * 2); let at = 0;
      if (total > 65535) throw new Error('airport: too many corners for 16-bit indices');
      for (const b of own) for (const o of b.nodes) { o.userData.at = at * 3; for (const i of b.idx) idx.push(at + i); uv.set(b.uv, at * 2); at += b.n; }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(total * 3), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
      const m = mk(g, mat, mat === atlasMat, false); m.frustumCulled = false; skins.push(m);
      for (const b of own) { b.mesh = m; for (const o of b.nodes) tintOf(o); }
    }
  }
  function push() {
    for (const { mesh, pos, n, nodes } of batches) {
      if (!mesh.visible) continue;
      const out = mesh.geometry.attributes.position.array; let moved = false;
      for (let i = 0; i < nodes.length; i++) {
        const u = nodes[i].userData, e = nodes[i].matrixWorld.elements, s = u.s, l = u.last; let same = true; // whatever hasn't moved is left alone
        for (let k = 0; k < 15; k++) { const v = s && k < 12 ? e[k] * s[k >> 2] : e[k]; if (Math.abs(v - l[k]) > 1e-5) { same = false; l[k] = v; } }
        if (same) continue;
        moved = true; const a = l[0], b = l[1], c = l[2], d = l[4], f = l[5], g = l[6], h = l[8], q = l[9], r = l[10], tx = l[12], ty = l[13], tz = l[14];
        for (let v = 0, o = u.at; v < n * 3; v += 3, o += 3) { const x = pos[v], y = pos[v + 1], z = pos[v + 2]; out[o] = a * x + d * y + h * z + tx; out[o + 1] = b * x + f * y + q * z + ty; out[o + 2] = c * x + g * y + r * z + tz; }
      }
      if (moved) mesh.geometry.attributes.position.needsUpdate = true;
    }
    for (const [m, n] of links) { m.matrix.copy(n.matrixWorld); m.matrixWorldNeedsUpdate = true; }
  }
  const link = (mesh, n) => { mesh.matrixAutoUpdate = false; links.push([mesh, n]); return mesh; };
  const show = (o, k = 1) => { o.scale.setScalar(k > 0.01 ? k : TINY); };
  function aim(o, ax, ay, az, bx, by, bz) { // stretch a unit stick from a to b
    o.position.set(ax, ay, az); wr.set(bx - ax, by - ay, bz - az); const len = wr.length() || 0.001; o.quaternion.setFromUnitVectors(UP, wr.multiplyScalar(1 / len)); o.userData.s[1] = len;
  }
  const spot = (o, x = 0, y = 0, z = 0, out = wp) => out.set(x, y, z).applyMatrix4(o.matrixWorld);

  // ---------------------------------------------------------- the lie of the land
  const LOW = -0.12; // the grass sits a touch below the tarmac
  function landY(x, z) {
    const r = Math.hypot(x, z), a = vnoise(x * 0.022 + 40, z * 0.022 + 40), b = vnoise(x * 0.06 + 7, z * 0.06 + 7);
    const way = smoothstep(14, 46, Math.abs(z - R)); // the way in and out for the planes stays low
    return LOW + smoothstep(42, 100, r) * (2 + 15 * a + 4 * b) * lerp(0.1, 1, way) + (r > 40 ? 0.3 * b : 0);
  }
  const land = [], base = [], tall = [];
  {
    const RINGS = [0, 7, 14, 21, 28, 35, 42, 50, 59, 69, 81, 96, 115, 140, 180, 240, 330], N = 60, pos = [];
    const at = (i, j) => { const a = ((j + (i % 2) * 0.5) / N) * TAU, x = Math.cos(a) * RINGS[i], z = Math.sin(a) * RINGS[i]; return [x, landY(x, z), z]; };
    for (let i = 0; i < RINGS.length - 1; i++) for (let j = 0; j < N; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1);
      if (i % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else { if (i) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const near = [C('#7cc04e'), C('#69b047')], FIELD = ['#8cc857', '#6fb34a', '#e6cf6a', '#5da24a', '#b7d463', '#d9b45c', '#79bd58', '#c98f58', '#93c95f'].map(C);
    land.push(raw(pos, (c) => {
      const r = Math.hypot(c.x, c.z);
      if (r < 46) return jit(near[0].clone().lerp(near[1], smoothstep(0.35, 0.65, vnoise(c.x * 0.14 + 3, c.z * 0.14))), 0.035);
      const u = Math.floor((c.x * 0.94 + c.z * 0.34 + vnoise(c.x * 0.03, c.z * 0.03) * 16) / 17), w = Math.floor((c.z * 0.94 - c.x * 0.34) / 14);
      const col = FIELD[Math.floor(hash(u, w) * FIELD.length)].clone().lerp(C('#8fbf9a'), smoothstep(110, 260, r) * 0.75);
      return jit(col, 0.04);
    }));
    for (const [deg, d, r, h] of [[-108, 330, 120, 46], [-78, 360, 150, 62], [-52, 330, 110, 40], [20, 340, 130, 48], [75, 350, 140, 56], [130, 340, 130, 44], [178, 350, 120, 50]]) land.push(skin(new THREE.ConeGeometry(r, h, 8, 1, true), jit('#7fa8c4', 0.04)).translate(Math.cos((deg * Math.PI) / 180) * d, h / 2 - 4, Math.sin((deg * Math.PI) / 180) * d));
    // hedges, trees and a hamlet with a steeple
    const tree = (x, z, s, kind) => {
      const y = landY(x, z); land.push(rod('#7a5638', 0.16 * s, 0.1 * s, [x, y - 0.2, z], [x, y + 1.2 * s, z], 4, true));
      if (kind) land.push(skin(new THREE.ConeGeometry(0.95 * s, 2.6 * s, 6, 1, true), jit('#3f8f52', 0.1)).translate(x, y + 2.1 * s, z));
      else land.push(bit(jit('#5aa548', 0.12), 1.15 * s, 1.0 * s, 1.15 * s, x, y + 1.9 * s, z));
    };
    for (let i = 0; i < 120; i++) { const a = rand() * TAU, d = 44 + rand() * 62, x = Math.cos(a) * d, z = Math.sin(a) * d; if (Math.abs(z - R) < 9) continue; tree(x, z, 1.2 + rand() * 1.5, i % 3 === 0); }
    for (const [x, z, s, k] of [[-20, -22, 1.5, 0], [-17.4, -23.5, 1.2, 1], [21, -23, 1.6, 0], [24, -20.5, 1.2, 0], [27.5, -17, 1.4, 1], [-31, -5, 1.4, 0], [-33, 0.5, 1.2, 1], [31, -3, 1.4, 0], [33, 2, 1.1, 1], [-27, 19, 1.3, 0], [26, 20, 1.4, 0], [8, 24, 1.2, 1], [-8, 26, 1.4, 0]]) tree(x, z, s, k);
    const cot = (x, z, ry, c, s = 1) => { const y = landY(x, z); land.push(...place([slab(c, 3 * s, 2 * s, 2.4 * s, 0, 1 * s, 0), hexa('#b5533c', [[-1.7 * s, 1.9 * s, 1.4 * s], [1.7 * s, 1.9 * s, 1.4 * s], [1.7 * s, 1.9 * s, -1.4 * s], [-1.7 * s, 1.9 * s, -1.4 * s]], [[-1.5 * s, 3.1 * s, 0.05], [1.5 * s, 3.1 * s, 0.05], [1.5 * s, 3.1 * s, -0.05], [-1.5 * s, 3.1 * s, -0.05]])], x, y - 0.2, z, ry)); };
    for (const [x, z, ry, c] of [[-46, -44, 0.4, '#f6e8c8'], [-52, -40, -0.3, '#f0d0b8'], [-41, -49, 0.8, '#e8ecf0'], [-56, -48, 0.1, '#f6e0b0'], [48, -42, 0.2, '#f6e8c8'], [53, -36, -0.4, '#e8d8e8'], [58, 34, 0.9, '#f0d0b8'], [-52, 38, 0.3, '#f6e8c8']]) cot(x, z, ry, c, 1.2);
    { const x = -48.5, z = -51, y = landY(x, z); land.push(slab('#e6dcc8', 2.4, 6.5, 2.4, x, y + 3, z), skin(new THREE.ConeGeometry(2.0, 5, 4, 1, true), C('#5a6e86')).rotateY(Math.PI / 4).translate(x, y + 8.6, z)); }
  }
  mk(join(land), landMat, false, true);

  // ---------------------------------------------------------- tarmac and paint
  const flat = (c, x0, z0, x1, z1, y = 0) => pane(c, [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]);
  const tar = (c, x0, z0, x1, z1, nx, nz, y = 0, amt = 0.035) => { const p = []; for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const a = lerp(x0, x1, i / nx), b = lerp(x0, x1, (i + 1) / nx), e = lerp(z0, z1, j / nz), f = lerp(z0, z1, (j + 1) / nz); quad(p, [a, y, f], [b, y, f], [b, y, e], [a, y, e]); } const cols = Array.from({ length: nx * nz }, () => jit(c, amt)); return raw(p, (q, i) => cols[i >> 1]); };
  const strip = (c, rt, w, s0, s1, step, y, on = 1) => { const p = [], a = {}, b = {}; for (let s = s0; s < s1 - 1e-6; s += step) { rt.at(s, a); rt.at(Math.min(s + step * on, s1), b); const q = (o, k) => [o.x + Math.cos(o.h) * w * k, y, o.z - Math.sin(o.h) * w * k]; quad(p, q(a, 1), q(b, 1), q(b, -1), q(a, -1)); } return raw(p, c); };
  const inTo = GX.map((x) => route([[HOLDE, T], [x, T], [x, PARK]], BEND)), uW = route(half(HOLDW, -1)), uE = route(half(HOLDE, 1));
  {
    const RW = '#4b515c', TW = '#6a717d', AP = '#b9bcb8', Y = 0.035, YEL = '#ffcf3a', WHT = '#f4f4ee';
    base.push(tar(RW, -36, R - 2.2, 38, R + 2.2, 24, 1, 0), tar(TW, HOLDW, T - 1.2, HOLDE, T + 1.2, 12, 1, 0), strip(jit(TW, 0.02), uW, 1.25, 0, uW.len, uW.len / 20, 0.004), strip(jit(TW, 0.02), uE, 1.25, 0, uE.len, uE.len / 20, 0.004));
    base.push(tar(AP, -17, -11.7, 15.2, T - 1.2, 12, 5, 0, 0.03), tar('#a9aeb0', 15.2, -11.7, 21.4, 0.6, 3, 4, 0, 0.03), tar('#a9aeb0', -28, -11.7, -17, 1.2, 4, 4, -0.02, 0.03), tar(TW, -17, ROADS - 0.75, 14.4, ROADS + 0.75, 10, 1, 0.014), tar(TW, -15.2, ROADF - 0.65, 14.4, ROADF + 0.65, 10, 1, 0.014), tar(TW, 12.75, ROADF, 14.35, ROADS, 1, 3, 0.012));
    base.push(tar('#8a8f98', -16, -26.5, 12, -18.6, 6, 2, 0, 0.03), tar(TW, 2, -44, 5, -26.5, 1, 5, -0.03)); // the car park
    for (let x = -31; x < 34; x += 3) if (Math.abs(x + 26.5) > 3.4 && Math.abs(x - 29) > 2.6) base.push(flat(WHT, x, R - 0.1, x + 1.6, R + 0.1, Y));
    for (const x of [-34.6, 34.4]) for (const z of [-1.7, -1.15, -0.6, 0.6, 1.15, 1.7]) base.push(flat(WHT, x, R + z - 0.17, x + 2.4, R + z + 0.17, Y));
    base.push(flat(WHT, -36, R - 2.12, 38, R - 2.0, Y), flat(WHT, -36, R + 2.0, 38, R + 2.12, Y));
    for (const x of [-12, -7]) for (const z of [-1.2, 1.2]) base.push(flat(WHT, x, R + z - 0.25, x + 2, R + z + 0.25, Y));
    base.push(decal('r08', [-29.4, Y, R - 1.2], [-29.4, Y, R + 1.2], [-26.6, Y, R + 1.2], [-26.6, Y, R - 1.2]), decal('r26', [31.2, Y, R + 1.2], [31.2, Y, R - 1.2], [28.4, Y, R - 1.2], [28.4, Y, R + 1.2]));
    base.push(flat(YEL, HOLDW, T - 0.07, HOLDE, T + 0.07, Y), strip(YEL, uW, 0.07, 0, uW.len, uW.len / 20, Y), strip(YEL, uE, 0.07, 0, uE.len, uE.len / 20, Y));
    for (const rt of inTo) base.push(strip(YEL, rt, 0.07, rt.len - 16, rt.len, 0.6, Y + 0.004));
    for (const [rt, s] of [[uW, 6.1], [uE, uE.len - 6.1]]) for (const k of [-0.16, 0.16]) base.push(strip(YEL, rt, 1.15, s + k, s + k + 0.14, 0.14, Y + 0.006));
    for (const z of [ROADS, ROADF]) for (let x = -14; x < 13; x += 1.6) base.push(flat(WHT, x, z - 0.05, x + 0.8, z + 0.05, Y));
    GX.forEach((x, i) => {
      for (const s of [-1, 1]) for (let k = 0; k < 6; k++) base.push(flat(k % 2 ? '#e8574a' : WHT, x + s * 3.32 - 0.06, -8.7 + k * 1.05, x + s * 3.32 + 0.06, -7.65 + k * 1.05, Y));
      base.push(flat('#e8574a', x - 0.6, PARK - 0.5, x + 0.6, PARK - 0.36, Y + 0.006), decal('g' + (i + 1), [x + 1.5, Y, -1.95], [x + 2.6, Y, -1.95], [x + 2.6, Y, -3.05], [x + 1.5, Y, -3.05]));
    });
    base.push(skin(new THREE.CylinderGeometry(3.1, 3.1, 0.1, 20), C('#8d949e')).translate(PAD.x, -0.05, PAD.z), decal('pad', [PAD.x - 2, 0.03, PAD.z + 2], [PAD.x + 2, 0.03, PAD.z + 2], [PAD.x + 2, 0.03, PAD.z - 2], [PAD.x - 2, 0.03, PAD.z - 2]));
    // tyre marks where everybody lands
    for (let i = 0; i < 16; i++) { const x = -13 + rand() * 7, z = R + (i % 2 ? 0.55 : -0.55) + (rand() - 0.5) * 0.3; base.push(flat(jit('#3a3f48', 0.05), x, z - 0.06, x + 1.4 + rand() * 1.6, z + 0.06, Y - 0.012)); }
  }

  // ---------------------------------------------------------- buildings
  const TX0 = -15.6, TX1 = 10.4, TZ = -11.75, TB = -17.6, TH = 3.3;
  {
    const wall = '#f6ead2', trim = '#1d7a86', glass = ['#8fd0e4', '#7cc2dc', '#a4dcea'];
    tall.push(slab(wall, TX1 - TX0, TH, TZ - TB - 0.4, (TX0 + TX1) / 2, TH / 2, (TZ + TB) / 2 - 0.1), slab(trim, TX1 - TX0 + 0.5, 0.28, TZ - TB + 0.3, (TX0 + TX1) / 2, TH + 0.1, (TZ + TB) / 2), slab(trim, TX1 - TX0 + 0.1, 0.4, 0.1, (TX0 + TX1) / 2, 0.2, TZ - 0.18));
    for (let i = 0; i < 21; i++) { // the glass front, and the back
      const w = (TX1 - TX0) / 21, x = TX0 + i * w, door = i === 14 || i === 2, sw = 'wmwdwmmwwd'[(i * 7) % 10], y0 = door ? 0.05 : 0.5;
      tall.push(pane(glass[i % 3], [x + 0.08, y0, TZ - 0.1], [x + w - 0.08, y0, TZ - 0.1], [x + w - 0.08, 1.75, TZ - 0.1], [x + 0.08, 1.75, TZ - 0.1], sw), pane(glass[(i + 1) % 3], [x + 0.08, 1.95, TZ - 0.1], [x + w - 0.08, 1.95, TZ - 0.1], [x + w - 0.08, TH - 0.2, TZ - 0.1], [x + 0.08, TH - 0.2, TZ - 0.1], 'wdmwmwdwmw'[(i * 3) % 10]));
      if (i % 2) tall.push(pane(glass[i % 3], [x + 0.1, 1.2, TB - 0.02], [x + w - 0.1, 1.2, TB - 0.02], [x + w - 0.1, 2.7, TB - 0.02], [x + 0.1, 2.7, TB - 0.02], sw));
      if (door) tall.push(slab('#ff8a3c', w + 0.3, 0.12, 0.9, x + w / 2, 1.95, TZ + 0.3));
    }
    for (const s of [TX0 - 0.01, TX1 + 0.01]) for (let k = 0; k < 4; k++) tall.push(pane(glass[k % 3], [s, 0.6, TB + 0.7 + k * 1.3], [s, 0.6, TB + 1.7 + k * 1.3], [s, 2.8, TB + 1.7 + k * 1.3], [s, 2.8, TB + 0.7 + k * 1.3], 'wmdw'[k]));
    // the name, on a frame along the front of the roof
    tall.push(slab('#0e4454', 13.4, 1.35, 0.16, -7.6, TH + 1.05, TZ + 0.1), decal('name', [-14.2, TH + 0.45, TZ + 0.2], [-1.0, TH + 0.45, TZ + 0.2], [-1.0, TH + 1.65, TZ + 0.2], [-14.2, TH + 1.65, TZ + 0.2]));
    // posts for the departures board
    for (const x of [1.4, 8.2]) tall.push(slab('#3a4656', 0.24, 3.6, 0.24, x, TH + 1.7, TZ - 0.5));
    tall.push(slab('#1a2230', 7.6, 3.1, 0.3, 4.8, TH + 3.0, TZ - 0.45), slab('#ffc93c', 7.9, 0.2, 0.42, 4.8, TH + 4.62, TZ - 0.45));
    GX.forEach((x, i) => { if (i < 2) tall.push(slab('#d8dde2', 1.3, 1.3, 1.0, x - 2.6, 2.1, TZ + 0.3)); });
  }
  { // the control tower: a striped lighthouse of a thing under a big lampshade
    const { x, z, y } = TOWER, l = [];
    for (let i = 0; i < 6; i++) { const r = (k) => 1.75 - 0.75 * Math.sin((k / 6) * 2.2) + (k > 4 ? (k - 4) * 0.36 : 0); l.push(rod(i % 2 ? '#f08a3c' : '#fbf0dc', r(i), r(i + 1), [0, (i * (y - 0.4)) / 6, 0], [0, ((i + 1) * (y - 0.4)) / 6, 0], 10, true)); }
    for (let i = 0; i < 5; i++) l.push(gem('#8fd0e4', 0.26, 0.36, 0.12, Math.sin(i * 0.9 - 0.4) * 1.25, 1.6 + i * 1.35, Math.cos(i * 0.9 - 0.4) * 1.25, 'w'));
    l.push(rod('#fbf0dc', 1.5, 2.6, [0, y - 0.45, 0], [0, y, 0], 12), rod('#1d7a86', 2.6, 2.6, [0, y, 0], [0, y + 0.55, 0], 12, true), rod('#c9a77a', 2.5, 2.5, [0, y + 0.02, 0], [0, y + 0.1, 0], 12, false, 'd'));
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + 0.52; l.push(rod('#1d7a86', 0.09, 0.09, [Math.sin(a) * 2.45, y + 0.5, Math.cos(a) * 2.45], [Math.sin(a) * 2.7, y + 2.35, Math.cos(a) * 2.7], 4, true)); }
    l.push(rod('#f08a3c', 3.1, 3.1, [0, y + 2.3, 0], [0, y + 2.5, 0], 12), rod('#fbf0dc', 3.1, 0.9, [0, y + 2.5, 0], [0, y + 3.3, 0], 12, true), rod('#fff0c0', 2.6, 2.6, [0, y + 2.24, 0], [0, y + 2.29, 0], 12, false, 'w'), rod('#3a4656', 0.12, 0.12, [0, y + 3.2, 0], [0, y + 4.1, 0], 5));
    l.push(slab('#3a4656', 2.6, 0.5, 0.5, 0, y + 0.75, 1.75), pane('#54e0a8', [-0.9, y + 1.02, 1.9], [-0.1, y + 1.02, 1.9], [-0.1, y + 1.03, 1.55], [-0.9, y + 1.03, 1.55], 'g'), slab('#ffffff', 0.2, 0.24, 0.2, 0.9, y + 1.12, 1.75), slab('#f6ead2', 4.4, 2.2, 3.4, -0.4, 1.1, -0.6), slab('#1d7a86', 4.7, 0.2, 3.7, -0.4, 2.25, -0.6), pane('#8fd0e4', [-2.0, 0.6, 1.12], [1.2, 0.6, 1.12], [1.2, 1.6, 1.12], [-2.0, 1.6, 1.12], 'm'));
    tall.push(...place(l, x, 0, z, 0));
  }
  { // the hangar: a big ribbed tin arch, open at the front
    const l = [], W = 4.4, D = 7, H = 4.8, N = 10, p = [], cols = [], at = (i, k = 1) => { const a = (i / N) * Math.PI; return [-Math.cos(a) * W * k, Math.sin(a) ** 0.75 * H * k]; };
    for (let j = 0; j < 7; j++) for (let i = 0; i < N; i++) { const a = at(i), b = at(i + 1), z0 = -D / 2 + (j * D) / 7, z1 = z0 + D / 7; quad(p, [a[0], a[1], z1], [b[0], b[1], z1], [b[0], b[1], z0], [a[0], a[1], z0]); const c = jit(j % 2 ? '#d8604a' : '#e8705a', 0.03); cols.push(c, c); }
    l.push(raw(p, (c, i) => cols[i]));
    const back = []; for (let i = 0; i < N; i++) { const a = at(i), b = at(i + 1); back.push(0, 0, -D / 2 + 0.05, a[0], a[1], -D / 2 + 0.05, b[0], b[1], -D / 2 + 0.05); } l.push(raw(back, '#6a4048', 'd'));
    for (let i = 0; i < N; i++) { const a = at(i), b = at(i + 1), a2 = at(i, 0.9), b2 = at(i + 1, 0.9), q = []; quad(q, [a2[0], a2[1], D / 2], [b2[0], b2[1], D / 2], [b[0], b[1], D / 2 + 0.05], [a[0], a[1], D / 2 + 0.05]); l.push(raw(q, '#fff0d8')); }
    l.push(slab('#8a8f98', W * 2 - 0.3, 0.06, D, 0, 0.0, 0), slab('#fff0d8', 4.6, 0.95, 0.12, 0, H + 0.05, D / 2 + 0.1), decal('hangar', [-2.2, H - 0.35, D / 2 + 0.18], [2.2, H - 0.35, D / 2 + 0.18], [2.2, H + 0.46, D / 2 + 0.18], [-2.2, H + 0.46, D / 2 + 0.18]));
    for (const s of [-1, 1]) l.push(slab('#3f6a8a', 0.8, 0.9, 0.8, s * 3.3, 0.45, -2.4), slab('#ffc93c', 0.7, 0.5, 0.7, s * 3.3, 1.15, -2.4));
    tall.push(...place(l, HANGAR.x, 0, HANGAR.z, HANGAR.ry));
  }
  const BELT = { x: 18.2, z: -6.6, a: 1.7, r: 1.15 }; // the carousel, out in the fresh air
  {
    const { x, z, a, r } = BELT, l = [], ring = (r0, r1, y0, y1, c) => { const p = [], N = 28, at = (i, q) => { const u = (i / N) * TAU, cx = Math.cos(u), s = Math.sin(u); return [Math.sign(cx) * a * (Math.abs(cx) > 0.02 ? 1 : 0) + cx * q, s * q]; }; for (let i = 0; i < N; i++) { const A = at(i, r0), B = at(i + 1, r0), D = at(i + 1, r1), E = at(i, r1); quad(p, [A[0], y0, A[1]], [B[0], y0, B[1]], [D[0], y1, D[1]], [E[0], y1, E[1]]); } return raw(p, c); };
    l.push(ring(r + 0.55, r + 0.55, 0, 0.5, '#d8dde2'), ring(r + 0.55, r - 0.5, 0.5, 0.5, '#3d4452'), ring(r - 0.5, r - 0.5, 0.5, 0.75, '#1d7a86'), ring(r - 0.5, 0.01, 0.75, 0.95, '#26939f'));
    l.push(slab('#fff0d8', 5.2, 2.5, 0.25, 0, 1.25, -2.5), slab('#1d7a86', 5.6, 0.22, 0.6, 0, 2.6, -2.45), slab('#2a3444', 1.2, 0.9, 0.1, -1.4, 0.95, -2.36), decal('reclaim', [-2.5, 1.55, -2.34], [2.5, 1.55, -2.34], [2.5, 2.42, -2.34], [-2.5, 2.42, -2.34]));
    tall.push(...place(l, x, 0, z, 0));
  }
  { // odds and ends: parked cars, floodlights, a hut, a fence, the spotters' picnic
    for (let i = 0; i < 17; i++) { if (i === 5 || i === 11) continue; const c = jit(PARTY[(i * 5) % 6], 0.1), x = -14.6 + i * 1.55, z = i % 2 ? -20.4 : -20.1; tall.push(...place([slab(c, 0.85, 0.42, 1.8, 0, 0.36, 0), slab('#bfe0ec', 0.74, 0.34, 0.95, 0, 0.72, -0.1), slab(c, 0.76, 0.06, 0.85, 0, 0.9, -0.1), slab('#2c3038', 0.95, 0.24, 0.32, 0, 0.14, 0.55), slab('#2c3038', 0.95, 0.24, 0.32, 0, 0.14, -0.55)], x, 0, z)); if (i % 3 === 0) tall.push(...place([slab(PARTY[(i + 2) % 6], 0.85, 0.42, 1.8, 0, 0.36, 0), slab('#bfe0ec', 0.74, 0.34, 0.95, 0, 0.72, 0.1), slab('#2c3038', 0.95, 0.24, 1.4, 0, 0.13, 0)], x + 0.5, 0, -24.6)); }
    for (const [x, z, h] of [[-16.4, -11.2, 6.4], [12.2, -11.8, 6.4], [21.8, -1.4, 5.2], [-20, 1.6, 5.2]]) { tall.push(rod('#6d7684', 0.13, 0.08, [x, 0, z], [x, h, z], 5), slab('#3a4656', 1.5, 0.16, 0.3, x, h, z)); for (const s of [-0.5, 0, 0.5]) tall.push(slab('#fffbe8', 0.34, 0.12, 0.24, x + s, h - 0.12, z + 0.1, 'c')); }
    for (let x = -34; x < 36; x += 2.6) if (x < -18 || x > -9) tall.push(rod('#e8e2d2', 0.06, 0.06, [x, LOW, 20.4], [x, 0.8, 20.4], 4, true), slab('#f2ecdc', 2.6, 0.08, 0.06, x + 1.3, 0.62, 20.4), slab('#f2ecdc', 2.6, 0.08, 0.06, x + 1.3, 0.3, 20.4));
    const l = [tar('#e8574a', -1.5, -1, 1.5, 1, 6, 4, 0.02, 0.16), slab('#c98a4c', 0.6, 0.4, 0.45, 0.9, 0.2, 0.4), rod('#8a5a34', 0.06, 0.06, [-2.3, -0.2, -0.5], [-2.3, 1.7, -0.5], 5), rod('#8a5a34', 0.06, 0.06, [-0.1, -0.2, -0.5], [-0.1, 0.7, -0.5], 5)];
    tall.push(...place(l.slice(0, 3), -13.6, 0, 16.6, 0.2));
  }
  mk(join(base), atlasMat, false, true);
  mk(join(tall), atlasMat, true, true);

  // ---------------------------------------------------------- part shapes
  const DARK = '#2c3038';
  const B = {
    // people, 1.3 high. Bodies hang from the hips, limbs from their own top end.
    body: batch([rod('#ffffff', 0.21, 0.16, [0, 0, 0], [0, 0.44, 0], 6), rod('#dadde4', 0.215, 0.215, [0, 0.02, 0], [0, 0.08, 0], 6, true)]),
    vest: batch([rod('#ffe14a', 0.235, 0.19, [0, 0.05, 0], [0, 0.42, 0], 6), rod('#f4f8ff', 0.242, 0.225, [0, 0.16, 0], [0, 0.23, 0], 6, true, 'd')]),
    head: batch([ball('#ffffff', 0.21, 0.21, 0.2, 0, 0.2, 0), gem('#ffb8a0', 0.05, 0.05, 0.08, 0, 0.18, 0.22), gem('#1c1822', 0.032, 0.05, 0.03, -0.08, 0.24, 0.19), gem('#1c1822', 0.032, 0.05, 0.03, 0.08, 0.24, 0.19), gem('#b05a50', 0.07, 0.018, 0.02, 0, 0.09, 0.2)]),
    limb: batch([rod('#ffffff', 0.07, 0.06, [0, 0, 0], [0, -0.8, 0], 5, true), bit('#ffe8d8', 0.09, 0.12, 0.11, 0, -0.88, 0.02)]),
    cap: batch([rod('#ffffff', 0.225, 0.19, [0, 0.27, 0], [0, 0.43, 0], 7), slab('#e4e4ea', 0.3, 0.035, 0.2, 0, 0.29, 0.24)]),
    hair: batch([bit('#ffffff', 0.23, 0.19, 0.22, 0, 0.3, -0.05)]),
    cans: batch([rod('#e8574a', 0.09, 0.09, [-0.26, 0.2, 0], [-0.18, 0.2, 0], 6), rod('#e8574a', 0.09, 0.09, [0.18, 0.2, 0], [0.26, 0.2, 0], 6), slab('#3a4656', 0.46, 0.04, 0.05, 0, 0.43, 0)]), // headset
    umbrella: batch([rod('#ffffff', 0.62, 0.02, [0, 0, 0], [0, 0.32, 0], 8, true), rod('#8a5a34', 0.02, 0.02, [0, -0.6, 0], [0, 0.36, 0], 4, true)]),
    paddle: batch([rod('#ffffff', 0.035, 0.035, [0, 0, 0], [0, 0.3, 0], 4), slab('#ff7a2a', 0.26, 0.3, 0.05, 0, 0.42, 0, 'a')]),
    // general
    box: batch(slab('#ffffff', 1, 1, 1)), ball: batch(bit('#ffffff', 1, 1, 1)), stick: batch(rod('#ffffff', 1, 1, [0, 0, 0], [0, 1, 0], 5)),
    wheel: batch([rod('#262a32', 0.2, 0.2, [-0.07, 0, 0], [0.07, 0, 0], 8), slab('#d8dde4', 0.16, 0.05, 0.24)]),
    leg: batch([rod('#c4ccd4', 0.05, 0.05, [0, 0.2, 0], [0, 0.95, 0], 4, true), rod('#262a32', 0.2, 0.2, [-0.16, 0.2, 0], [-0.04, 0.2, 0], 7), rod('#262a32', 0.2, 0.2, [0.04, 0.2, 0], [0.16, 0.2, 0], 7)]),
    prop: batch([slab('#4a4038', 0.13, 1.5, 0.05), slab('#4a4038', 1.5, 0.13, 0.05), gem('#f0c070', 0.13, 0.13, 0.2, 0, 0, 0.08)]),
    bag: batch([slab('#ffffff', 0.5, 0.42, 0.24, 0, 0.21, 0), slab('#4a3a34', 0.52, 0.05, 0.25, 0, 0.3, 0), slab('#4a3a34', 0.16, 0.05, 0.06, 0, 0.46, 0)]),
    // ground vehicles
    tug: batch([slab('#ffc93c', 0.86, 0.36, 1.3, 0, 0.36, 0), slab('#3a4656', 0.9, 0.12, 1.36, 0, 0.2, 0), slab('#ffc93c', 0.8, 0.12, 0.5, 0, 0.6, 0.36), slab('#3a4656', 0.5, 0.35, 0.12, 0, 0.7, -0.4), slab('#fff8d8', 0.16, 0.12, 0.04, -0.26, 0.42, 0.66, 'w'), slab('#fff8d8', 0.16, 0.12, 0.04, 0.26, 0.42, 0.66, 'w')]),
    cart: batch([slab('#4a5668', 0.9, 0.1, 1.15, 0, 0.3, 0), slab('#1d7a86', 0.92, 0.34, 0.06, 0, 0.5, -0.56), slab('#1d7a86', 0.92, 0.34, 0.06, 0, 0.5, 0.56), slab('#3a4656', 0.07, 0.07, 0.4, 0, 0.26, 0.72)]),
    tanker: batch([slab('#3a4656', 0.86, 0.14, 2.7, 0, 0.32, 0), slab('#2f9a58', 0.9, 0.78, 0.7, 0, 0.78, 1.0), slab('#bfe8f4', 0.78, 0.34, 0.06, 0, 0.92, 1.34, 'm'), slab('#fff8d8', 0.16, 0.12, 0.05, -0.3, 0.5, 1.36, 'w'), slab('#fff8d8', 0.16, 0.12, 0.05, 0.3, 0.5, 1.36, 'w'),
      ...[[0.62, '#ffe14a']].map(([r, c]) => rod(c, r * 0.8, r * 0.8, [0, 0.95, -1.32], [0, 0.95, 0.55], 8)), rod('#2f9a58', 0.16, 0.16, [0, 1.4, -0.4], [0, 1.56, -0.4], 6),
      decal('fizz', [0.52, 0.76, 0.5], [0.52, 0.76, -1.28], [0.52, 1.14, -1.28], [0.52, 1.14, 0.5]), decal('fizz', [-0.52, 0.76, -1.28], [-0.52, 0.76, 0.5], [-0.52, 1.14, 0.5], [-0.52, 1.14, -1.28]), decal('fizz', [0.42, 1.24, 0.5], [0.42, 1.24, -1.28], [0.04, 1.46, -1.28], [0.04, 1.46, 0.5])]),
    steps: batch([slab('#e0662a', 0.84, 0.5, 0.7, 0, 0.42, 1.1), slab('#bfe8f4', 0.74, 0.3, 0.5, 0, 0.8, 1.12, 'm'), slab('#e0662a', 0.84, 0.07, 0.7, 0, 0.98, 1.1), slab('#3a4656', 0.86, 0.14, 2.9, 0, 0.26, -0.1), slab('#fff8d8', 0.16, 0.12, 0.05, -0.28, 0.42, 1.47, 'w'), slab('#fff8d8', 0.16, 0.12, 0.05, 0.28, 0.42, 1.47, 'w')]),
    flight: batch([...Array.from({ length: 7 }, (_, i) => slab(i % 2 ? '#f4f6f8' : '#d4dae0', 0.7, 0.09, 0.42, 0, 0.1 + i * 0.17, i * 0.38)), slab('#d4dae0', 0.76, 0.07, 0.7, 0, 1.22, 2.7), ...[-1, 1].flatMap((s) => [hexa('#ffffff', [[s * 0.36, 0.12, -0.2], [s * 0.4, 0.12, -0.2], [s * 0.4, 1.24, 2.4], [s * 0.36, 1.24, 2.4]], [[s * 0.36, 0.62, -0.2], [s * 0.4, 0.62, -0.2], [s * 0.4, 1.74, 2.4], [s * 0.36, 1.74, 2.4]]), slab('#ffffff', 0.05, 0.5, 0.7, s * 0.38, 1.5, 2.7)])]),
    engine: batch([slab('#d8322c', 1.0, 0.72, 2.9, 0, 0.7, 0), slab('#fff0d8', 1.02, 0.1, 2.92, 0, 0.62, 0), slab('#bfe8f4', 0.86, 0.36, 0.06, 0, 0.9, 1.45, 'm'), slab('#bfe8f4', 1.03, 0.3, 0.5, 0, 0.9, 1.0, 'm'), slab('#3a4656', 0.96, 0.18, 2.8, 0, 0.28, 0), slab('#4a9df8', 0.24, 0.16, 0.24, -0.26, 1.14, 1.1, 'b'), slab('#ff944d', 0.24, 0.16, 0.24, 0.26, 1.14, 1.1, 'a'), rod('#c4ccd4', 0.2, 0.26, [0, 1.05, -0.5], [0, 1.25, -0.5], 7),
      decal('fire', [0.515, 0.7, 0.6], [0.515, 0.7, -1.2], [0.515, 1.02, -1.2], [0.515, 1.02, 0.6]), decal('fire', [-0.515, 0.7, -1.2], [-0.515, 0.7, 0.6], [-0.515, 1.02, 0.6], [-0.515, 1.02, -1.2])]),
    nozzle: batch([rod('#ffc93c', 0.1, 0.07, [0, 0, 0], [0, 0.1, 0.75], 6), bit('#c4ccd4', 0.15, 0.15, 0.15)]),
    // things in the air
    heli: batch([ball('#3cc4b0', 0.78, 0.72, 1.0, 0, 1.0, 0.1), ball('#c8f0fa', 0.6, 0.5, 0.62, 0, 1.16, 0.62, 'm'), hexa('#fff0d8', [[-0.2, 0.95, -0.6], [0.2, 0.95, -0.6], [0.07, 1.15, -2.5], [-0.07, 1.15, -2.5]], [[-0.2, 1.35, -0.6], [0.2, 1.35, -0.6], [0.07, 1.33, -2.5], [-0.07, 1.33, -2.5]]), hexa('#ff944d', [[-0.05, 1.2, -2.1], [0.05, 1.2, -2.1], [0.05, 1.2, -2.6], [-0.05, 1.2, -2.6]], [[-0.05, 2.0, -2.5], [0.05, 2.0, -2.5], [0.05, 2.0, -2.8], [-0.05, 2.0, -2.8]]), rod('#4a5668', 0.09, 0.07, [0, 1.6, 0], [0, 1.95, 0], 5), rod('#fff0d8', 0.62, 0.62, [0, 0.78, 0.2], [0, 0.9, 0.2], 9, true),
      ...[-1, 1].flatMap((s) => [rod('#4a5668', 0.05, 0.05, [s * 0.55, 0.06, -0.8], [s * 0.55, 0.06, 0.9], 4), rod('#4a5668', 0.04, 0.04, [s * 0.55, 0.06, -0.35], [s * 0.35, 0.5, -0.3], 4), rod('#4a5668', 0.04, 0.04, [s * 0.55, 0.06, 0.45], [s * 0.35, 0.5, 0.4], 4)])]),
    rotor: batch([slab('#39424e', 0.17, 0.04, 4.2), slab('#39424e', 4.2, 0.04, 0.17), bit('#ff944d', 0.14, 0.1, 0.14)]),
    biplane: batch([loft([[-1.7, 0.95, 0.06, 0.1], [-1.0, 0.86, 0.2, 0.24], [0, 0.8, 0.36, 0.36], [0.9, 0.8, 0.38, 0.38], [1.15, 0.8, 0.3, 0.3]], 7, (i) => (i > 1 ? '#7a3fa8' : i ? '#8f52c0' : '#ffc93c')), hexa('#ffc93c', [[-2.1, 0.5, 0.75], [2.1, 0.5, 0.75], [2.1, 0.5, 0.05], [-2.1, 0.5, 0.05]], [[-2.1, 0.58, 0.7], [2.1, 0.58, 0.7], [2.1, 0.58, 0.05], [-2.1, 0.58, 0.05]]), hexa('#ffc93c', [[-2.4, 1.6, 0.95], [2.4, 1.6, 0.95], [2.4, 1.6, 0.2], [-2.4, 1.6, 0.2]], [[-2.4, 1.69, 0.9], [2.4, 1.69, 0.9], [2.4, 1.69, 0.2], [-2.4, 1.69, 0.2]]),
      ...[-1.6, -0.45, 0.45, 1.6].flatMap((x) => [rod('#5a3a28', 0.03, 0.03, [x, 0.55, 0.6], [x, 1.62, 0.8], 3, true), rod('#5a3a28', 0.03, 0.03, [x, 0.55, 0.2], [x, 1.62, 0.35], 3, true)]), slab('#ffc93c', 1.5, 0.06, 0.42, 0, 0.98, -1.55), hexa('#7a3fa8', [[-0.03, 0.95, -1.2], [0.03, 0.95, -1.2], [0.03, 0.95, -1.8], [-0.03, 0.95, -1.8]], [[-0.03, 1.6, -1.55], [0.03, 1.6, -1.55], [0.03, 1.6, -1.9], [-0.03, 1.6, -1.9]]), ...[-1, 1].flatMap((s) => [rod('#5a3a28', 0.03, 0.03, [s * 0.2, 0.5, 0.6], [s * 0.45, 0.16, 0.6], 3, true), rod('#262a32', 0.2, 0.2, [s * 0.42, 0.2, 0.6], [s * 0.52, 0.2, 0.6], 7)])]),
    dart: batch([hexa('#ffffff', [[-0.06, 0, 1.4], [0.06, 0, 1.4], [0.24, 0, -0.9], [-0.24, 0, -0.9]], [[-0.03, 0.1, 1.2], [0.03, 0.1, 1.2], [0.14, 0.34, -0.9], [-0.14, 0.34, -0.9]]), raw([0.1, 0.05, 0.9, 1.25, 0.05, -0.9, 0.1, 0.05, -0.6, -0.1, 0.05, 0.9, -1.25, 0.05, -0.9, -0.1, 0.05, -0.6, 0, 0.2, -0.2, 0, 0.95, -1.05, 0, 0.2, -0.9], '#ffffff'), gem('#2a3444', 0.1, 0.09, 0.26, 0, 0.24, 0.3)]),
    // animals
    sheep: batch([ball('#fff8ea', 0.42, 0.36, 0.52, 0, 0.58, 0), bit('#fffdf4', 0.24, 0.2, 0.24, 0, 0.85, 0.2), bit('#fffdf4', 0.22, 0.2, 0.22, 0, 0.82, -0.24), bit('#fff8ea', 0.12, 0.12, 0.12, 0, 0.66, -0.52)]),
    face: batch([bit('#4a4250', 0.15, 0.17, 0.24, 0, 0, 0.12), gem('#4a4250', 0.17, 0.05, 0.07, -0.2, 0.08, 0.02), gem('#4a4250', 0.17, 0.05, 0.07, 0.2, 0.08, 0.02), bit('#fffdf4', 0.17, 0.12, 0.13, 0, 0.17, 0), gem('#ffffff', 0.05, 0.06, 0.04, -0.09, 0.07, 0.28), gem('#ffffff', 0.05, 0.06, 0.04, 0.09, 0.07, 0.28)]),
    dog: batch([bit('#c8793a', 0.22, 0.22, 0.44, 0, 0.44, 0), bit('#fff0dc', 0.17, 0.17, 0.2, 0, 0.42, 0.3)]),
    dogHead: batch([bit('#c8793a', 0.2, 0.2, 0.2), bit('#fff0dc', 0.1, 0.09, 0.17, 0, -0.05, 0.2), gem('#1c1822', 0.05, 0.05, 0.05, 0, -0.01, 0.36), gem('#7a4420', 0.08, 0.17, 0.07, -0.19, 0.02, -0.02), gem('#7a4420', 0.08, 0.17, 0.07, 0.19, 0.02, -0.02), gem('#1c1822', 0.03, 0.04, 0.03, -0.08, 0.07, 0.17), gem('#1c1822', 0.03, 0.04, 0.03, 0.08, 0.07, 0.17), rod('#3a78d8', 0.19, 0.2, [0, -0.2, -0.06], [0, -0.13, -0.04], 7, true)]),
    // scenery that moves
    vault: batch((() => { const p = [], W = 1.86, n = 6, at = (i) => { const u = (i / n) * 2 - 1; return [u * W, 1.15 * (1 - u * u) ** 0.8]; }; for (let i = 0; i < n; i++) { const a = at(i), b = at(i + 1); quad(p, [a[0], a[1], 3.3], [b[0], b[1], 3.3], [b[0], b[1], -3.2], [a[0], a[1], -3.2]); } const f = []; for (let i = 0; i < n; i++) { const a = at(i), b = at(i + 1); f.push(-0, 0, 3.0, a[0], a[1], 3.0, b[0], b[1], 3.0, 0, 0, -3.0, a[0], a[1], -3.0, b[0], b[1], -3.0); } return [raw(p, (c, i) => C((i >> 1) % 2 ? '#ffffff' : '#ece6da')), raw(f, '#8fd0e4', 'w')]; })()),
    bridge: batch([slab('#f0f3f5', 1, 1, 1, 0, 0, 0.5), slab('#7cc2dc', 1.02, 0.36, 0.86, 0, 0.12, 0.5, 'w'), slab('#1d7a86', 1.04, 0.1, 1.01, 0, 0.5, 0.5)]),
    dish: batch([pane('#e8574a', [-1.35, 0, 0], [1.35, 0, 0], [1.2, 0.62, 0.16], [-1.2, 0.62, 0.16]), slab('#ffffff', 2.8, 0.08, 0.1, 0, 0, 0.02), slab('#ffffff', 0.08, 0.66, 0.08, 0, 0.3, 0.05), rod('#ffffff', 0.04, 0.04, [0, 0.05, 0], [0, 0.4, 0.75], 4), bit('#ffc93c', 0.11, 0.11, 0.11, 0, 0.42, 0.78)]),
    sockLeg: batch([rod('#ffffff', 0.4, 0.37, [0, 0, 0], [0, 0, 0.62], 8, true)]), sockToe: batch([rod('#ffffff', 0.37, 0.42, [0, 0, 0], [0, 0, 0.4], 8, true), bit('#ffffff', 0.42, 0.4, 0.36, 0, 0, 0.42), rod('#ffffff', 0.38, 0.3, [0, 0, 0.42], [0, 0.72, 0.62], 8), bit('#ffc93c', 0.33, 0.24, 0.32, 0, 0.78, 0.64)]),
    door: batch([slab('#fff0d8', 1, 3.4, 0.1, 0, 1.7, 0), slab('#d8604a', 0.86, 0.3, 0.14, 0, 0.9, 0), slab('#d8604a', 0.86, 0.3, 0.14, 0, 2.4, 0)]),
    pot: batch([rod('#d87a4a', 0.16, 0.24, [0, 0, 0], [0, 0.3, 0], 6), bit('#4aa84a', 0.17, 0.32, 0.17, 0, 0.56, 0), gem('#ff7ab0', 0.09, 0.09, 0.09, 0, 0.88, 0)]),
    footwear: batch([slab('#ffffff', 0.17, 0.42, 0.14, 0, 0.3, 0), slab('#fff0d0', 0.18, 0.09, 0.15, 0, 0.44, 0), slab('#ffffff', 0.17, 0.15, 0.36, 0, 0.06, 0.1), slab('#fff0d0', 0.18, 0.14, 0.1, 0, 0.06, 0.27)]),
    cloud: batch(ball('#ffffff', 1, 1, 1)),
    glow: batch(gem('#ffffff', 1, 1, 1), glowMat),
  };

  // ---------------------------------------------------------- people
  const SKIN = ['#f2b890', '#c58757', '#8f5a3a', '#e9a47c', '#6a4430'];
  function man(parent, x, y, z, o = {}) {
    const root = node(parent, x, y, z), hips = node(root, 0, 0.42, 0), head = node(hips, 0, 0.45, 0), skinC = SKIN[(o.skin || 0) % 5];
    root.rotation.order = 'YXZ'; root.rotation.y = o.ry || 0;
    const m = { root, hips, head, arm: [], leg: [], seed: rand() * 9 };
    put(B.body, hips, 0, 0, 0, o.shirt || '#ffffff'); if (o.vest) put(B.vest, hips);
    put(B.head, head, 0, 0, 0, skinC); if (o.hair) put(B.hair, head, 0, 0, 0, o.hair);
    if (o.cap) m.cap = put(B.cap, head, 0, 0, 0, o.cap); if (o.cans) put(B.cans, head);
    for (const s of [-1, 1]) { m.arm.push(put(B.limb, hips, s * 0.2, 0.39, 0, o.sleeve || skinC, [1, 0.46, 1])); m.leg.push(put(B.limb, root, s * 0.1, 0.44, 0, o.legs || '#3f5a8c', [1.15, 0.46, 1.15])); }
    if (o.umbrella) { m.umb = put(B.umbrella, hips, 0.24, 1.12, 0.1, o.umbrella); show(m.umb, 0); }
    return m;
  }
  function limbs(m, a0, a1, l0 = 0, l1 = 0, out = 0.12) { m.arm[0].rotation.set(a0, 0, -out); m.arm[1].rotation.set(a1, 0, out); m.leg[0].rotation.x = l0; m.leg[1].rotation.x = l1; }
  function walk(m, ph, amp = 0.6) { const s = Math.sin(ph) * amp; limbs(m, s * 0.9, -s * 0.9, -s, s); m.hips.position.y = 0.42 + Math.abs(Math.cos(ph)) * 0.035; m.hips.rotation.z = Math.sin(ph) * 0.05; }
  function stand(m, t, k = 1) { limbs(m, Math.sin(t * 1.3 + m.seed) * 0.08 * k, Math.sin(t * 1.1 + m.seed) * 0.08 * k); m.hips.position.y = 0.42 + Math.sin(t * 2 + m.seed) * 0.008; m.hips.rotation.set(0, 0, Math.sin(t * 0.7 + m.seed) * 0.03); m.head.rotation.set(0, Math.sin(t * 0.5 + m.seed * 2) * 0.5 * k, 0); }

  // ---------------------------------------------------------- the airliners. The origin is on the ground under the main wheels.
  function airliner(o) {
    const { r, y, nose, tail, top, side, belly, band, wingC, engC } = o, l = [], g = 0.35;
    const rings = [[-tail, y + r * 0.45, r * 0.12, r * 0.14], [-tail + 0.8, y + r * 0.3, r * 0.46, r * 0.5], [-tail + 1.7, y + r * 0.06, r * 0.9, r * 0.92], [-0.9, y, r, r], [nose - 1.35, y, r, r], [nose - 0.75, y - r * 0.05, r * 0.82, r * 0.84], [nose - 0.28, y - r * 0.12, r * 0.52, r * 0.52], [nose, y - r * 0.18, r * 0.12, r * 0.12]];
    l.push(loft(rings, 8, (i, j) => { const k = j % 8; if (i === 5 && (k === 1 || k === 2 || k === 3)) return '#27384c'; if (k === 2) return top; if (k === 1 || k === 3) return i === 6 ? top : side; if (k === 0 || k === 4) return band; return belly; }));
    const c = Math.cos(Math.PI / 8) * r * 1.03, s = Math.sin(Math.PI / 8) * r * 1.03, z1 = nose - 1.4, z0 = -1.35;
    l.push(decal(o.title, [c, y + s, z1], [c, y + s, z0], [s, y + c, z0], [s, y + c, z1]), decal(o.title, [-c, y + s, z0], [-c, y + s, z1], [-s, y + c, z1], [-s, y + c, z0]));
    for (let q = 0; q < o.rows; q++) for (let i = 0; i < 9; i++) for (const d of [-1, 1]) { // cabin windows
      const z = z0 + 0.15 + (i * (z1 - z0 - 0.3)) / 8.4, h = o.rows > 1 ? 0.13 : 0.17, yy = y - h / 2 + (o.rows > 1 ? (q - 0.5) * 0.26 : 0.03); if (!q && i === 7) { l.push(slab('#ffffff', 0.03, 0.62, 0.34, d * c, y - 0.05, z + 0.1)); continue; }
      l.push(pane('#2f4a66', [d * c, yy, z - 0.08], [d * c, yy, z + 0.09], [d * c, yy + h, z + 0.09], [d * c, yy + h, z - 0.08], (i * 3 + q) % 4 ? 'w' : 'd'));
    }
    const wy = o.high ? y + r * 0.86 : y - r * 0.5, sp = o.span;
    for (const d of [-1, 1]) {
      const wc = typeof wingC === 'string' ? wingC : wingC[d < 0 ? 0 : 1];
      l.push(wing(wc, [d * r * 0.55, wy, g + 1.05, g - 0.75, 0.2], [d * sp, wy + (o.high ? 0 : 0.3), g - 0.55 + (o.sweep || 0), g - 1.15 + (o.sweep || 0), 0.09]));
      l.push(wing(o.tipC || wc, [d * r * 0.2, o.tee ? y + r + 1.45 : y + r * 0.45, -tail + 1.1, -tail + 0.3, 0.1], [d * 1.45, o.tee ? y + r + 1.5 : y + r * 0.6, -tail + 0.45, -tail + 0.0, 0.05]));
      if (!o.high && !o.noTips) l.push(hexa(o.tipC || wc, [[d * sp - 0.03, wy + 0.3, g - 0.55 + (o.sweep || 0)], [d * sp + 0.03, wy + 0.3, g - 0.55 + (o.sweep || 0)], [d * sp + 0.03, wy + 0.3, g - 1.15 + (o.sweep || 0)], [d * sp - 0.03, wy + 0.3, g - 1.15 + (o.sweep || 0)]], [[d * sp + 0.02, wy + 0.75, g - 0.95], [d * sp + 0.08, wy + 0.75, g - 0.95], [d * sp + 0.08, wy + 0.75, g - 1.25], [d * sp + 0.02, wy + 0.75, g - 1.25]]));
      (o.engines || [1.35]).forEach((x, i) => { const ey = (o.high ? wy - 0.12 : wy - 0.2 + x * 0.08), ez = g + 0.75 - x * 0.28, er = o.er || 0.3, ec = engC[(d < 0 ? 0 : 1) + (i ? 0 : 0)]; l.push(rod(ec, er * 0.7, er, [d * x, ey, ez - 0.75], [d * x, ey, ez + 0.3], 8), rod('#f4f6f8', er * 1.04, er * 1.0, [d * x, ey, ez + 0.2], [d * x, ey, ez + 0.36], 8, true), rod('#20262e', er * 0.85, er * 0.85, [d * x, ey, ez + 0.28], [d * x, ey, ez + 0.32], 8)); });
    }
    if (o.fin) l.push(...o.fin(y, r, tail)); else { // the fin, with its picture on both sides
      const b = [[-tail + 1.55, y + r * 0.75], [-tail + 0.15, y + r * 0.55]], t = [[-tail + 0.62, y + r + 1.45], [-tail - 0.12, y + r + 1.45]];
      for (const d of [-1, 1]) l.push(d > 0 ? decal(o.pic, [0.06, b[0][1], b[0][0]], [0.06, b[1][1], b[1][0]], [0.04, t[1][1], t[1][0]], [0.04, t[0][1], t[0][0]]) : decal(o.pic, [-0.06, b[1][1], b[1][0]], [-0.06, b[0][1], b[0][0]], [-0.04, t[0][1], t[0][0]], [-0.04, t[1][1], t[1][0]]));
      l.push(hexa(side, [[-0.055, b[0][1], b[0][0]], [0.055, b[0][1], b[0][0]], [0.055, b[1][1], b[1][0]], [-0.055, b[1][1], b[1][0]]], [[-0.035, t[0][1] + 0.01, t[0][0] + 0.02], [0.035, t[0][1] + 0.01, t[0][0] + 0.02], [0.035, t[1][1] + 0.01, t[1][0]], [-0.035, t[1][1] + 0.01, t[1][0]]]));
    }
    if (o.extra) l.push(...o.extra(y, r, tail));
    return join(l);
  }
  const KIND = [
    { name: 'Noodle Air', title: 't0', pic: 'f0', r: 0.72, y: 1.42, nose: 3.4, tail: 3.0, span: 3.05, top: '#fff0cc', side: '#fff0cc', band: '#ffd873', belly: '#d23c28', wingC: '#f2e2bc', tipC: '#d23c28', engC: ['#d23c28', '#d23c28'], engines: [1.15, 2.1], er: 0.23, rows: 1 },
    { name: 'Odd Sock Airways', title: 't1', pic: 'f1', r: 0.76, y: 1.44, nose: 3.2, tail: 2.8, span: 3.0, top: '#c4aef2', side: '#a98be6', band: '#fff0d0', belly: '#ff8a3c', wingC: ['#3cb88c', '#ee5a9c'], tipC: '#fff0d0', engC: ['#ffc93c', '#5a6cf0'], engines: [1.35], er: 0.34, rows: 1 },
    { name: 'Snail Air Cargo', title: 't2', pic: 'f2', r: 0.86, y: 1.4, nose: 3.0, tail: 2.8, span: 3.05, top: '#98cc64', side: '#7fb850', band: '#7fb850', belly: '#f0c070', wingC: '#6aa43e', tipC: '#8a4a22', engC: ['#c98545', '#c98545'], engines: [1.4], er: 0.26, rows: 1, high: true, tee: true,
      extra: (y, r, t) => { const l = []; for (let i = 0; i < 5; i++) { const a = i * 0.62 + 0.2, k = 1 - i * 0.16; l.push(ball(i % 2 ? '#e0a050' : '#b8703a', 0.34, 0.66 * k, 0.72 * k, 0, y + r + 0.12 + (1 - k) * 0.62, -0.95 + (1 - k) * 0.2)); } return l; } },
    { name: 'Teapot Air', title: 't3', pic: 'f3', r: 0.98, y: 1.56, nose: 3.1, tail: 2.7, span: 3.05, top: '#f4f8fc', side: '#f4f8fc', band: '#4a86d8', belly: '#2560b8', wingC: '#dce8f4', tipC: '#2560b8', engC: ['#2560b8', '#2560b8'], engines: [1.65], er: 0.36, rows: 2,
      fin: (y, r, t) => { const l = [], P = [[-t + 1.5, y + r * 0.7], [-t + 1.35, y + r + 0.75], [-t + 0.85, y + r + 1.4], [-t + 0.1, y + r + 1.45], [-t - 0.35, y + r + 0.9], [-t - 0.25, y + r + 0.25], [-t + 0.35, y + r * 0.6]]; for (let i = 0; i < 6; i++) l.push(rod(i % 2 ? '#4a86d8' : '#2560b8', 0.15, 0.15, [0, P[i][1], P[i][0]], [0, P[i + 1][1], P[i + 1][0]], 6)); return l; } },
  ];
  const planes = KIND.map((k, i) => {
    const n = node(rig), body = node(n); n.rotation.order = 'YXZ';
    const p = { i, k, n, body, x: 0, z: 0, h: Math.PI, y: 0, pitch: 0, roll: 0, v: 0, s: 0, st: 'away', t: 0, gate: -1, bump: 0, wag: 0, mesh: link(mk(airliner(k), atlasMat, true, true), body) };
    p.gear = [[0, k.nose - 0.85], [-0.62, 0], [0.62, 0]].map(([x, z]) => put(B.leg, body, x, 0, z));
    if (i === 2) p.props = [-1.4, 1.4].map((x) => put(B.prop, body, x, k.y + k.r * 0.86 - 0.12, 1.1));
    if (i === 3) p.lid = put(B.ball, body, 0, k.y + k.r + 0.12, 0.5, '#2560b8', [0.42, 0.22, 0.42]);
    p.lamps = [['#ff3a2c', 0, k.y + k.r + (i === 2 ? 0.95 : 0.12), i === 2 ? -0.95 : -0.4], ['#ff4a3c', k.span, k.high ? k.y + k.r : k.y + 0.05, -0.4], ['#3cff8a', -k.span, k.high ? k.y + k.r : k.y + 0.05, -0.4]].map(([c, x, y, z]) => put(B.glow, body, x, y, z, c, [0.12, 0.12, 0.12]));
    return p;
  });
  // inside the snail plane there is a snail
  const snail = node(planes[2].body, 0, 2.3, 0.0); { put(B.ball, snail, 0, 0.55, 0, '#e8c890', [0.24, 0.5, 0.24]); put(B.ball, snail, 0, 1.0, 0.1, '#f2d8a8', [0.3, 0.26, 0.32]); for (const s of [-1, 1]) { put(B.stick, snail, s * 0.12, 1.15, 0.1, '#e8c890', [0.04, 0.4, 0.04]).rotation.z = -s * 0.3; put(B.ball, snail, s * 0.25, 1.58, 0.1, '#ffffff', [0.11, 0.11, 0.11]); put(B.ball, snail, s * 0.25, 1.58, 0.2, '#1c1822', [0.05, 0.05, 0.04]); } show(snail, 0); }

  // ---------------------------------------------------------- terminal trimmings
  const vaults = Array.from({ length: 7 }, (_, i) => { const w = (TX1 - TX0) / 7, o = put(B.vault, rig, TX0 + (i + 0.5) * w, TH + 0.22, (TZ + TB) / 2 - 0.35, i % 2 ? '#ffd9a0' : '#fff6e4', [1, 1, 0.78]); o.rotation.order = 'YXZ'; return o; });
  const bridges = [0, 1].map((i) => { const n = node(rig, GX[i] - 2.6, 2.1, TZ + 0.6), a = put(B.bridge, n, 0, 0, 0, '#ffffff', [1.0, 1.0, 1]), hd = node(rig), c = put(B.box, hd, 0, 0, 0, '#ffc93c', [1.15, 1.2, 0.7]); const legs = put(B.stick, rig, 0, 0, 0, '#8a94a0', [0.09, 1, 0.09]), w = put(B.wheel, rig, 0, 0.2, 0); return { i, n, a, hd, c, legs, w, k: 0, want: 0 }; });
  const boardCv = document.createElement('canvas'); boardCv.width = 512; boardCv.height = 256;
  const boardTex = texOf(boardCv), boardMat = new THREE.MeshBasicMaterial({ map: boardTex });
  { const g = new THREE.PlaneGeometry(7.3, 2.95); mk(g, boardMat, false).position.set(4.8, TH + 3.0, TZ - 0.28); }

  // ---------------------------------------------------------- the tower crew
  const dishN = node(rig, TOWER.x, TOWER.y + 4.05, TOWER.z), dish = put(B.dish, dishN);
  const boss = man(rig, TOWER.x - 0.1, TOWER.y + 0.1, TOWER.z + 0.9, { shirt: '#fff6e0', legs: '#5a4a6a', hair: '#e8743a', cans: true, skin: 0 }); boss.root.scale.setScalar(1.45);
  const mug = put(B.stick, rig, 0, 0, 0, '#ffffff', [0.12, 0.26, 0.12]);

  // ---------------------------------------------------------- ground crew and vehicles
  const wheels = (n, z, w = 0.42) => z.flatMap((q) => [-1, 1].map((s) => put(B.wheel, n, s * w, 0.2, q)));
  const tugs = GX.map((x, i) => { const n = node(rig, x, 0, -9.15), b = node(n), drv = man(b, 0, 0.12, -0.12, { shirt: '#ff944d', vest: true, cap: PARTY[i * 2], skin: i * 2 }); drv.root.scale.setScalar(0.78); put(B.tug, b); n.rotation.order = b.rotation.order = 'YXZ'; return { i, n, b, drv, w: wheels(b, [-0.42, 0.42]), bar: put(B.stick, n, 0, 0.3, 0.6, '#e8574a', [0.05, 0.6, 0.05]), wheelie: 0, roll: 0 }; });
  const train = { cars: [], s: 0, v: 0, st: 'hall', t: 4, lane: 'L1', roll: 0, bags: [] };
  { const n = node(rig), b = node(n); put(B.tug, b, 0, 0, 0, '#a8e0d8'); const drv = man(b, 0, 0.12, -0.12, { shirt: '#4a9df8', vest: true, hair: '#4a2c16', skin: 1 }); drv.root.scale.setScalar(0.78); train.cars.push({ n, b, off: 0, w: wheels(b, [-0.42, 0.42]) }); train.drv = drv;
    for (const off of [1.55, 2.95]) { const c = node(rig), cb = node(c); put(B.cart, cb); train.cars.push({ n: c, b: cb, off, w: wheels(cb, [-0.36, 0.36]) }); }
    for (let i = 0; i < 6; i++) { const c = train.cars[1 + Math.floor(i / 3)].b, o = put(B.bag, c, ((i % 3) - 1) * 0.2, 0.35 + (i % 3 === 1 ? 0.18 : 0), ((i % 3) - 1) * 0.3, PARTY[i]); o.rotation.y = 1.57 + (i % 2) * 0.3; train.bags.push({ o, i, home: o.position.clone(), ry: o.rotation.y, air: -1 }); } }
  const runner = node(rig); { const c = put(B.bag, runner, 0, 0.22, 0, PARTY[0], [1.15, 1.15, 1.15]); runner.legs = [-1, 1].map((s) => put(B.limb, runner, s * 0.13, 0.3, 0, '#4a3a34', [0.8, 0.32, 0.8])); runner.eyes = [-1, 1].map((s) => put(B.ball, runner, s * 0.12, 0.5, 0.16, '#ffffff', [0.07, 0.09, 0.05])); runner.userData.c = c; show(runner, 0); }
  const tanker = { n: node(rig), s: 0, v: 0, st: 'lane', lane: 'L3', t: 9, roll: 0 }; tanker.b = node(tanker.n); put(B.tanker, tanker.b); tanker.w = wheels(tanker.b, [-0.95, -0.5, 0.95]);
  const hose = Array.from({ length: 6 }, () => put(B.stick, rig, 0, 0, 0, '#3a4656', [0.06, 0.4, 0.06])), HP = Array.from({ length: 7 }, () => V());
  const stairs = { n: node(rig, GX[2] - 4.0, 0, -7.45), k: 0, want: 0, up: 0 }; stairs.n.rotation.y = Math.PI / 2; stairs.b = node(stairs.n); put(B.steps, stairs.b); stairs.f = put(B.flight, stairs.b, 0, 0.32, -1.45); stairs.w = wheels(stairs.b, [-1.0, 1.0], 0.4);
  const slider = man(rig, 0, 0, 0, { shirt: '#ff5d73', legs: '#3a4656', hair: '#2a1c14', skin: 3 }); show(slider.root, 0);
  const fire = { n: node(rig, 17.6, 0, -1.55), k: 0 }; fire.n.rotation.y = -0.35; put(B.engine, fire.n); wheels(fire.n, [-0.95, 0.95], 0.48); fire.g = put(B.nozzle, fire.n, 0, 1.36, -0.5);
  const hoser = man(rig, 19.4, 0, -2.0, { shirt: '#ffc93c', legs: '#d8322c', cap: '#d8322c', sleeve: '#ffc93c', skin: 2, ry: -0.6 });
  const marshal = Object.assign(man(rig, GX[1] + 1.7, 0, -9.3, { shirt: '#ff944d', vest: true, cap: '#ff5d73', sleeve: '#ff944d', legs: '#2f6a8a', skin: 4, umbrella: '#ff5d73' }), { at: 1, go: 1, s: 0, dance: 0 });
  marshal.pad = [0, 1].map((i) => { const h = node(marshal.arm[i], 0, -0.4, 0.04); h.rotation.x = Math.PI; put(B.paddle, h); return h; });
  const trav = Array.from({ length: 5 }, (_, i) => { const m = man(rig, 0, 0, 0, { shirt: PARTY[i], legs: ['#4a5a8a', '#6a4a3a', '#3a6a5a', '#7a4a7a', '#4a4a55'][i], hair: ['#2a1c14', '#e8c060', '#8a4a22', '#dadada', '#3a2a40'][i], skin: i }); m.bag = put(B.bag, m.root, 0.36, 0.02, 0.05, PARTY[(i + 3) % 6], [0.7, 0.8, 0.8]); show(m.root, 0); return m; });
  // the carousel and the two people who have been waiting since Tuesday
  const belt = Array.from({ length: 11 }, (_, i) => { const n = node(rig), o = i === 3 ? put(B.pot, n) : i === 7 ? null : put(B.bag, n, 0, 0, 0, PARTY[i % 6], [1, 0.8 + (i % 3) * 0.25, 1]); return { n, o, u: i / 11 }; });
  const dozer = man(belt[7].n, 0, 0.14, -0.5, { shirt: '#4cc9a0', legs: '#5a4a8a', hair: '#8a4a22', skin: 3 }); dozer.root.rotation.x = -Math.PI / 2; dozer.root.position.set(0, 0.2, 0.6);
  const waiters = [0, 1].map((i) => man(rig, BELT.x - 1.6 + i * 2.4, 0, BELT.z + 2.35, { shirt: ['#b57bee', '#ff944d'][i], legs: '#3a4656', hair: ['#dadada', '#2a1c14'][i], skin: i * 2 + 1, ry: Math.PI }));

  // ---------------------------------------------------------- windsock, spotters, sheep, dog
  const SOCK = { x: 12.6, z: 16.4, h: 4.3 }, mast = put(B.stick, rig, SOCK.x, LOW, SOCK.z, '#ffffff', [0.09, SOCK.h, 0.09]), sockLinks = [];
  { let p = node(rig, SOCK.x, SOCK.h, SOCK.z); sockLinks.push(p); ['#ff944d', '#fff6e4', '#ff944d', '#fff6e4', '#ff944d'].forEach((c, i) => { if (i) { p = node(p, 0, 0, 0.6); sockLinks.push(p); } p.rotation.order = 'YXZ'; put(i < 4 ? B.sockLeg : B.sockToe, p, 0, 0, 0, c); }); }
  const SPOT = { x: -13.6, z: 16.6 };
  const spotters = [0, 1, 2].map((i) => man(rig, SPOT.x - 1.0 + i * 0.95, 0.02, SPOT.z - 0.25 + (i % 2) * 0.35, { shirt: ['#ff5d73', '#4a9df8', '#ffc93c'][i], legs: ['#4a5a8a', '#6a4a3a', '#3a6a5a'][i], cap: i === 1 ? '#4cc9a0' : null, hair: i !== 1 ? ['#8a4a22', '', '#dadada'][i] : null, skin: i + 1, ry: Math.PI, umbrella: PARTY[i * 2] }));
  spotters.forEach((m, i) => { m.root.scale.setScalar([1.05, 0.8, 1.05][i]); m.bin = put(B.box, m.head, 0, 0.25, 0.26, '#2c3038', [0.24, 0.1, 0.16]); });
  const sheep = Array.from({ length: 5 }, (_, i) => { const n = node(rig, 1.5 + i * 1.5 + (i % 2) * 0.4, LOW, 16.2 + (i % 3) * 0.9), hd = node(n, 0, 0.72, 0.5); n.scale.setScalar(1.12); put(B.sheep, n, 0, 0, 0, i === 3 ? '#8a7c86' : '#ffffff'); put(B.face, hd); const s = { i, n, hd, hx: n.position.x, hz: n.position.z, h: rand() * TAU, hop: 0, ph: rand() * 9, tx: n.position.x, tz: n.position.z, wait: rand() * 4, sp: 0 }; s.leg = [[-0.18, 0.26], [0.18, 0.26], [-0.18, -0.26], [0.18, -0.26]].map(([x, z]) => put(B.limb, n, x, 0.42, z, '#4a4250', [0.7, 0.45, 0.7])); s.umb = put(B.umbrella, n, 0, 1.5, 0, PARTY[i]); show(s.umb, 0); return s; });
  const dog = { n: node(rig, -2.2, LOW, 16.6), h: 1, ph: 0, sp: 0, spin: 0, tx: -2.2, tz: 16.6, wait: 3 }; put(B.dog, dog.n); dog.hd = node(dog.n, 0, 0.66, 0.42); put(B.dogHead, dog.hd); dog.tail = put(B.stick, dog.n, 0, 0.52, -0.4, '#c8793a', [0.05, 0.42, 0.05]); dog.leg = [[-0.12, 0.24], [0.12, 0.24], [-0.12, -0.24], [0.12, -0.24]].map(([x, z]) => put(B.limb, dog.n, x, 0.36, z, '#c8793a', [0.7, 0.38, 0.7]));

  // ---------------------------------------------------------- helicopter, biplane, balloon, hangar
  const heli = { n: node(rig, PAD.x, 0.04, PAD.z), k: 0, rpm: 0, ry: -0.9 }; heli.n.rotation.order = 'YXZ'; put(B.heli, heli.n); heli.r = put(B.rotor, heli.n, 0, 1.95, 0); heli.t = put(B.box, heli.n, 0.12, 1.25, -2.4, '#39424e', [0.03, 0.8, 0.09]);
  const bip = { n: node(rig), a: 0, aero: -1 }; put(B.biplane, bip.n); bip.prop = put(B.box, bip.n, 0, 0.8, 1.24, '#5a3a28', [0.11, 1.5, 0.05]); { const h = node(bip.n, 0, 0.98, -0.32); h.scale.setScalar(1.05); put(B.head, h, 0, 0, 0, SKIN[0]); put(B.cap, h, 0, 0, 0, '#8a5a34'); bip.scarf = put(B.box, h, 0, 0.02, -0.42, '#ff5d73', [0.12, 0.07, 0.75]); }
  const bal = { n: node(rig, -19, 12.5, -21), up: 0, fire: 0 };
  { const pos = [], cols = [], YS = [0, 0.5, 1.5, 2.8, 4.0, 4.8, 5.1], RS = [0.55, 1.1, 1.95, 2.45, 2.1, 1.15, 0.05], N = 12; // patchwork: nobody's idea of a colour scheme
    const PATCH = ['#ff944d', '#4cc9a0', '#ffc93c', '#ee5a9c', '#fff6e4', '#5a9cf0'];
    for (let i = 0; i < 6; i++) for (let j = 0; j < N; j++) { const p = (a, b) => { const u = (b / N) * TAU; return [Math.cos(u) * RS[a], YS[a] + 1.6, Math.sin(u) * RS[a]]; }; quad(pos, p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)); const c = jit(PATCH[(j + i * 2 + (i === 3 ? 1 : 0)) % 6], 0.05); cols.push(c, c); }
    const l = [raw(pos, (c, i) => cols[i]), slab('#a8703c', 1.1, 0.7, 0.9, 0, 0.1, 0), slab('#7a4a26', 1.2, 0.12, 1.0, 0, 0.48, 0)]; for (const x of [-0.5, 0.5]) for (const z of [-0.4, 0.4]) l.push(rod('#6a5240', 0.02, 0.02, [x, 0.5, z], [x * 0.9, 1.7, z * 0.9], 3, true));
    link(mk(join(l), balloonMat, false), bal.n); bal.flame = put(B.glow, bal.n, 0, 1.3, 0, '#ffb030', [0.16, 0.4, 0.16]);
    bal.gran = man(bal.n, -0.18, -0.1, 0.05, { shirt: '#b57bee', hair: '#e8e4ea', sleeve: '#b57bee', skin: 0 }); }
  const buns = Array.from({ length: 5 }, (_, i) => { const n = node(rig); put(B.umbrella, n, 0, 0.75, 0, PARTY[i], [0.8, 0.8, 0.8]); put(B.box, n, 0, 0, 0, '#ffe8b8', [0.34, 0.09, 0.34]); put(B.box, n, 0, 0.08, 0, '#7ac04e', [0.38, 0.05, 0.38]); put(B.box, n, 0, 0.16, 0, '#ffe8b8', [0.34, 0.09, 0.34]); show(n, 0); return { n, on: false, x: 0, y: 0, z: 0, ph: 0 }; });
  const hang = node(rig, HANGAR.x, 0, HANGAR.z); hang.rotation.y = HANGAR.ry;
  const doors = [-1, 1].flatMap((s) => [0, 1].map((k) => ({ s, k, o: put(B.door, hang, 0, 0, 3.55 + k * 0.13, '#ffffff', [1.72, 1, 1]) })));
  const duck = link(mk(join([ball('#ffd52e', 1.5, 1.1, 1.8, 0, 1.0, 0), ball('#ffdc4a', 0.95, 0.9, 0.9, 0, 2.45, 0.9), gem('#ff8a2a', 0.5, 0.16, 0.6, 0, 2.3, 1.85), gem('#ffc820', 0.4, 0.5, 0.7, 0, 1.6, -1.7), ...[-1, 1].flatMap((s) => [bit('#ffffff', 0.17, 0.22, 0.12, s * 0.42, 2.72, 1.6), gem('#1c1822', 0.1, 0.14, 0.08, s * 0.44, 2.72, 1.72), bit('#ffc820', 0.3, 0.55, 0.95, s * 1.4, 1.1, -0.1)]), rod('#e8574a', 0.5, 0.34, [0, 3.2, 0.85], [0, 3.5, 0.85], 8), rod('#3a4656', 0.04, 0.04, [0, 3.5, 0.85], [0, 3.8, 0.85], 4)])), node(hang)); const duckN = links[links.length - 1][1], duckProp = put(B.box, duckN, 0, 3.82, 0.85, '#4a9df8', [1.7, 0.05, 0.2]);
  const paper = link(mk(join([raw([0, 0, 2.2, 1.7, 0.25, -1.6, 0.16, 0.12, -1.6, 0, 0, 2.2, -0.16, 0.12, -1.6, -1.7, 0.25, -1.6, 0, 0, 2.2, 0.16, 0.12, -1.6, 0, -0.6, -1.6, 0, 0, 2.2, 0, -0.6, -1.6, -0.16, 0.12, -1.6], (c, i) => C(i % 2 ? '#ffffff' : '#e4edf6')), raw([0.5, 0.115, -0.2, 1.2, 0.225, -1.35, 0.95, 0.225, -1.4], '#ee5a9c')]), atlasMat, true), node(rig)); const paperN = links[links.length - 1][1];
  const mirror = put(B.ball, hang, 0, 3.4, 0.4, '#e8f0ff', [0.5, 0.5, 0.5]), dancers = [0, 1, 2].map((i) => man(hang, -1.5 + i * 1.5, 0.05, 1.0 - (i % 2) * 0.8, { shirt: ['#4a9df8', '#ff944d', '#4cc9a0'][i], legs: '#3a4a6a', cap: PARTY[i * 2], skin: i * 2, sleeve: ['#4a9df8', '#ff944d', '#4cc9a0'][i] }));
  duck.visible = paper.visible = false; show(duckProp, 0); show(mirror, 0); for (const m of dancers) show(m.root, 0);

  // ---------------------------------------------------------- display team, flung socks, papers, hole in the ground
  const SPARROW = ['#ff5d73', '#ffc93c', '#fff6e4', '#4cc9a0', '#b57bee'], darts = SPARROW.map((c, i) => { const n = node(rig); put(B.dart, n, 0, 0, 0, c); show(n, 0); return { i, n, c }; });
  const socks = Array.from({ length: 12 }, (_, i) => { const n = node(rig); put(B.footwear, n, 0, 0, 0, PARTY[i % 6], [1.25, 1.25, 1.25]); show(n, 0); return { n, on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 0 }; });
  const rabbit = node(rig); { put(B.ball, rabbit, 0, -0.02, 0, '#8a5a34', [0.75, 0.12, 0.75]); const h = rabbit.up = node(rabbit); put(B.ball, h, 0, 0.25, 0, '#d8c0a8', [0.3, 0.42, 0.28]); put(B.ball, h, 0, 0.75, 0.04, '#e8d4bc', [0.28, 0.27, 0.27]); rabbit.ear = [-1, 1].map((s) => put(B.ball, h, s * 0.13, 1.18, 0, '#e8d4bc', [0.08, 0.36, 0.07])); put(B.box, h, 0, 0.82, 0.24, '#5a3a28', [0.5, 0.07, 0.1]); for (const s of [-1, 1]) put(B.ball, h, s * 0.12, 0.82, 0.28, '#a8e8ff', [0.11, 0.11, 0.05]); put(B.ball, h, 0, 0.68, 0.31, '#ff8aa0', [0.05, 0.04, 0.04]); rabbit.paw = put(B.limb, h, 0.24, 0.42, 0.1, '#e8d4bc', [0.9, 0.4, 0.9]); show(rabbit, 0); }

  // the storm switch: a small grey cloud that hangs about behind the terminal looking for trouble
  const grump = node(rig, 11.5, 12, -55); for (const [x, y, z, r] of [[0, 0, 0, 1.3], [1.5, -0.25, 0.2, 0.95], [-1.5, -0.2, 0, 1.0], [0.6, 0.7, -0.2, 0.9], [-0.7, 0.55, 0.1, 0.8], [2.5, -0.5, 0, 0.55], [-2.5, -0.45, 0, 0.6]]) put(B.cloud, grump, x, y, z, '#98a0b4', [r * 1.15, r * 0.85, r]);
  const brow = [-1, 1].map((s) => { put(B.ball, grump, s * 0.48, 0.05, 1.28, '#ffffff', [0.27, 0.3, 0.14]); put(B.ball, grump, s * 0.42, 0.0, 1.42, '#2a3040', [0.12, 0.15, 0.08]); return put(B.box, grump, s * 0.5, 0.42, 1.4, '#4a5268', [0.62, 0.12, 0.12]); });
  // pools of light on the ground after dark: one see-through mesh, brighter in the middle
  const poolMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const pools = (() => {
    const p = [], k = [], disc = (x, z, rx, rz, c) => { const q = C(c); for (let i = 0; i < 14; i++) { const a = (i / 14) * TAU, b = ((i + 1) / 14) * TAU; p.push(x, 0.06, z, x + Math.cos(b) * rx, 0.06, z + Math.sin(b) * rz, x + Math.cos(a) * rx, 0.06, z + Math.sin(a) * rz); k.push(q.r, q.g, q.b, 0, 0, 0, 0, 0, 0); } };
    disc(-15.6, -8.6, 7, 6.5, '#94662c'); disc(11.8, -8.4, 6.5, 6.5, '#94662c'); disc(20.4, -2.2, 5, 5, '#94662c'); disc(-20, 1.2, 6, 4.5, '#94662c'); for (const x of GX) disc(x, -9.6, 4.4, 3.2, '#9a6826'); disc(-20.6, -5.8, 4.4, 4, '#7a4a30'); disc(PAD.x, PAD.z, 3.4, 3.4, '#5a6a58');
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(k, 3)); const m = mk(g, poolMat, false); m.visible = false; return m;
  })();

  // lamps: runway edges white, threshold green, far end red, taxiway blue, and a row of approach lights that run
  const lamps = [], lamp = (x, z, c, kind, i = 0, y = 0.12) => { const o = put(B.glow, rig, x, y, z, '#000000', [0.15, 0.15, 0.15]); lamps.push({ o, c: C(c), kind, i, x, z, hot: 0, was: -1 }); };
  for (let i = 0; i < 13; i++) for (const s of [-1, 1]) lamp(-33 + i * 5.6, R + s * 2.45, i === 0 ? '#3cff8a' : i === 12 ? '#ff4a3c' : '#fff2c8', 'run', i);
  for (let i = 0; i < 8; i++) for (const s of [-1, 1]) lamp(-14.6 + i * 4.3, T + s * (s > 0 ? 1.4 : 1.4), '#4a8cff', 'taxi', i);
  for (let i = 0; i < 8; i++) lamp(-38 - i * 3, R, '#ffffff', 'app', i, 0.5);
  for (let i = 0; i < 4; i++) lamp(-21 + i * 0.7, R - 3.3, i < 2 ? '#ff4a3c' : '#ffffff', 'taxi', i, 0.25);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; lamp(PAD.x + Math.cos(a) * 3.0, PAD.z + Math.sin(a) * 3.0, '#ffc23c', 'pad', i); }
  const beacons = [[TOWER.x, TOWER.y + 4.15, TOWER.z, '#ff3a2c', 0], [HANGAR.x, 5.05, HANGAR.z, '#ff3a2c', 0.5], [fire.n.position.x, 1.35, -0.5, '#5aa8ff', 9]].map(([x, y, z, c, ph]) => ({ o: put(B.glow, rig, x, y, z, c, [0.17, 0.17, 0.17]), ph }));

  buildSkins();

  // ---------------------------------------------------------- who may use which bit of ground
  const held = {}; // zone -> owner
  const free = (who, ...z) => z.every((k) => !held[k] || held[k] === who);
  const claim = (who, ...z) => { if (!free(who, ...z)) return false; for (const k of z) held[k] = who; return true; };
  const release = (who, ...z) => { for (const k of z) if (held[k] === who) delete held[k]; };

  const sched = makeScheduler(), idle = makeScheduler(); // idle: animations that needn't hold the camera still
  const storm = { k: 0, on: 0, t: 0, flash: 0, bolt: 0, rainbow: 0 };

  // one mesh of little puffs, moved on the CPU
  const FXN = 260, fxP = [], fxUnit = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], fxFace = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
  const fxG = new THREE.BufferGeometry(), fxPos = new THREE.BufferAttribute(new Float32Array(FXN * 18), 3).setUsage(THREE.DynamicDrawUsage), fxCol = new THREE.BufferAttribute(new Float32Array(FXN * 18), 3).setUsage(THREE.DynamicDrawUsage);
  { const ix = []; for (let i = 0; i < FXN; i++) for (const f of fxFace) ix.push(i * 6 + f[0], i * 6 + f[1], i * 6 + f[2]); fxG.setIndex(new THREE.BufferAttribute(new Uint16Array(ix), 1)); }
  fxG.setAttribute('position', fxPos); fxG.setAttribute('color', fxCol); fxG.setDrawRange(0, 0);
  const fxMesh = mk(fxG, fxMat, false); fxMesh.frustumCulled = false; fxMesh.visible = false;
  for (let i = 0; i < FXN; i++) fxP.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, g: 0, drag: 0, size: 0, grow: 0, age: 0, life: 1, r: 1, gg: 1, b: 1 });
  let fxAt = 0; const colours = new Map(), hue = (c) => { let k = colours.get(c); if (!k) colours.set(c, k = C(c)); return k; };
  function puff(x, y, z, color, size, life, vx = 0, vy = 0, vz = 0, g = 0, drag = 0.8, grow = 0.6) {
    const p = fxP[fxAt]; fxAt = (fxAt + 1) % FXN; const c = hue(color);
    p.on = true; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.g = g; p.drag = drag; p.size = size; p.grow = grow; p.age = 0; p.life = life; p.r = c.r; p.gg = c.g; p.b = c.b;
  }
  const rnd = (a) => (Math.random() - 0.5) * 2 * a;
  function burst(n, x, y, z, color, o = {}) { const sp = o.speed || 2.4; for (let i = 0; i < n; i++) puff(x + rnd(o.j || 0.2), y + rnd(0.1), z + rnd(o.j || 0.2), Array.isArray(color) ? color[i % color.length] : color, (o.size || 0.14) * (0.7 + Math.random() * 0.6), (o.life || 1) * (0.7 + Math.random() * 0.6), rnd(sp), (o.up === undefined ? 3 : o.up) * (0.5 + Math.random() * 0.7), rnd(sp), o.g === undefined ? 7 : o.g, o.drag || 0.8, o.grow || 0); }
  function stepFx(dt) {
    let n = 0; const P = fxPos.array, K = fxCol.array;
    for (let i = 0; i < FXN; i++) {
      const p = fxP[i]; if (!p.on) continue; p.age += dt; if (p.age >= p.life || p.y < -0.3) { p.on = false; continue; }
      const f = 1 - Math.min(1, p.drag * dt), k = p.age / p.life, s = p.size * (1 + p.grow * k * 2) * (1 - k * k * k);
      p.vy -= p.g * dt; p.vx *= f; p.vy *= f; p.vz *= f; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      for (let v = 0; v < 6; v++) { const o = (n * 6 + v) * 3, u = fxUnit[v]; P[o] = p.x + u[0] * s; P[o + 1] = p.y + u[1] * s; P[o + 2] = p.z + u[2] * s; K[o] = p.r; K[o + 1] = p.gg; K[o + 2] = p.b; }
      n++;
    }
    fxMesh.visible = n > 0; fxG.setDrawRange(0, n * 24); if (n) { fxPos.needsUpdate = true; fxCol.needsUpdate = true; }
  }

  // ---------------------------------------------------------- the airliners' day
  const TDOWN = -9, LANDV = 13, FAR = 150; // where wheels touch, landing speed, where planes appear
  const stopE = uE.len - 2.7, stopW = 2.7, onLane = route([[HOLDE, T], [HOLDW, T]]);
  const doorZ = (p) => PARK - (-1.05 + (8 * (p.k.nose - 1.4 + 1.35 - 0.3)) / 8.4);
  planes.forEach((p, i) => { p.pose = { x: 0, z: 0, h: 0 }; if (i < 3) { p.st = 'gate'; p.gate = i; held['G' + i] = p; p.t = 7 + i * 13; p.x = GX[i]; p.z = PARK; p.h = Math.PI; } else { p.st = 'away'; p.t = 0.5; } p.speed = 0; p.gone = false; p.hop = 0; p.loops = 0; });
  let landings = 0;
  const set = (p, o) => { p.x = o.x; p.z = o.z; p.h = o.h; };
  const ease = (p, want, rate, dt) => { p.v += Math.max(-rate * 1.6 * dt, Math.min(rate * dt, want - p.v)); };
  function smokeWheels(p) { audio.play('ap_screech', p.n.position, 0.8); for (let i = 0; i < 12; i++) puff(p.x + rnd(0.5), 0.15, p.z + (i % 2 ? 0.6 : -0.6) + rnd(0.15), i % 3 ? '#f4f6fa' : '#cfd6de', 0.2, 1.5, -1 + Math.random() * 3, 0.5 + Math.random() * 0.7, rnd(0.8), 0, 1.2, 0.9); }
  function plan(p, dt, t) {
    p.t -= dt; let y = 0, pitch = 0, roll = 0, taxi = 0;
    switch (p.st) {
      case 'away': { // off beyond the hills, until the runway, the way off it and a gate are all free
        p.gone = true; if (p.t > 0) break;
        const g = [2, 1, 0].find((q) => !held['G' + q]); if (g === undefined || !claim(p, 'RWY', 'E', 'G' + g)) break;
        p.gate = g; p.st = 'land'; p.x = -FAR; p.z = R; p.h = Math.PI / 2; p.v = LANDV; p.gone = false; p.down = false; p.s = 0; audio.play('ap_flyin', null, 0.5); break;
      }
      case 'land': {
        const to = TDOWN - p.x; p.z = R;
        if (to > 0) { // glide, then flare
          const f = smoothstep(11, 0, to); y = to > 11 ? 1.35 + (to - 11) * 0.155 : 1.35 * Math.pow(to / 11, 1.55); pitch = lerp(-0.02, 0.13, smoothstep(26, 5, to)) * (1 - f * 0.15); p.v = lerp(LANDV, LANDV - 2, f);
          const w = storm.k * (to < 60 ? 1 : 0.4) * smoothstep(0, 6, to); roll = Math.sin(t * 2.3) * (0.03 + 0.2 * w); y += Math.sin(t * 3.1) * 0.35 * w; pitch += Math.sin(t * 2.7) * 0.07 * w; p.z += Math.sin(t * 1.4) * 0.5 * w; p.wag = Math.sin(t * 1.9) * 0.12 * w; // still inside its own strip of sky
        } else {
          if (!p.down) { p.down = true; p.td = 0; landings++; smokeWheels(p); boardTick(); }
          p.td += dt; pitch = 0.13 * (1 - smoothstep(0.25, 1.1, p.td)); y = Math.abs(Math.sin(Math.min(p.td, 0.5) * TAU)) * 0.13; p.wag = 0;
          const left = HOLDE - p.x; p.v = Math.max(3.2, Math.sqrt(3.2 * 3.2 + Math.max(0, left) * 4.1)); if (p.v > LANDV - 2) p.v = LANDV - 2;
          if (p.x >= HOLDE) { p.st = 'off'; p.s = p.x - HOLDE; set(p, uE.at(p.s, O)); }
        }
        if (p.st === 'land') p.x += p.v * dt; break;
      }
      case 'off': { taxi = 1; const left = stopE - p.s; ease(p, left < 0.02 ? 0 : Math.min(3, Math.sqrt(left * 3)), 2, dt); p.s = Math.min(stopE, p.s + p.v * dt); set(p, uE.at(p.s, O)); if (left < 0.05) { p.v = 0; p.st = 'holdE'; release(p, 'RWY'); } break; }
      case 'holdE': if (claim(p, 'TX', 'S')) { p.st = 'offE'; } break;
      case 'offE': taxi = 1; ease(p, 2.6, 1.5, dt); p.s += p.v * dt; if (p.s >= uE.len) { p.st = 'taxi'; p.s -= uE.len; release(p, 'E'); set(p, inTo[p.gate].at(p.s, O)); } else set(p, uE.at(p.s, O)); if (!p.wet && p.z < 5.2) { p.wet = true; if (Math.random() < 0.65) salute(p); } break;
      case 'taxi': { taxi = 1; const rt = inTo[p.gate], left = rt.len - p.s; ease(p, Math.max(0.12, Math.min(3, Math.sqrt(left * 1.6))), 1.5, dt); p.s = Math.min(rt.len, p.s + p.v * dt); set(p, rt.at(p.s, O)); if (left < 0.02) { p.st = 'gate'; p.wet = false; p.v = 0; p.x = GX[p.gate]; p.z = PARK; p.h = Math.PI; p.t = 24 + Math.random() * 8; release(p, 'TX', 'S'); p.bump = 0.35; audio.play('ap_ding', p.n.position, 0.6); boardTick(); if (p.gate === 2) people(true); } break; }
      case 'gate': if (p.t < 5 && p.gate === 2 && !p.boarded && !queueOn) { p.boarded = true; people(false); }
        if (p.t < 2.5) { if (p.gate < 2) bridges[p.gate].want = 0; else if (!queueOn) stairs.want = 0; } else if (p.t > 4 || queueOn) { if (p.gate < 2) bridges[p.gate].want = 1; else stairs.want = 1; }
        if (p.t <= 0 && docked(p.gate) < 0.02 && tugs[p.gate].st === 'home' && !queueOn && !p.fuel && (p.gate !== 2 || p.boarded) && claim(p, 'TX', 'W', 'S')) { p.st = 'push'; p.boarded = false; p.s = inTo[p.gate].len; p.v = 0; tugs[p.gate].st = 'push'; tugs[p.gate].p = p; audio.play('ap_beep', p.n.position, 0.5); } break;
      case 'push': { const rt = inTo[p.gate], end = Math.max(0, HOLDE - GX[p.gate] - 5.9), left = p.s - end; ease(p, Math.max(0.1, Math.min(1.9, Math.sqrt(left * 1.4))), 0.9, dt); p.s = Math.max(end, p.s - p.v * dt); set(p, rt.at(p.s, O)); if (left < 0.02) { p.st = 'untug'; p.v = 0; const g = tugs[p.gate]; g.st = 'back'; g.s = 0; g.v = 0; } break; }
      case 'untug': if (tugs[p.gate].n.position.z < -2.6) { release(p, 'S'); p.st = 'out'; p.s = HOLDE - p.x; p.v = 0; } break;
      case 'out': { taxi = 1; const left = onLane.len + stopW - p.s; ease(p, Math.max(0.12, Math.min(3, Math.sqrt(left * 1.8))), 1.3, dt); p.s = Math.min(onLane.len + stopW, p.s + p.v * dt); set(p, p.s < onLane.len ? onLane.at(p.s, O) : uW.at(p.s - onLane.len, O)); if (p.gate >= 0 && p.x < GX[p.gate] - 2 && tugs[p.gate].st === 'home') { release(p, 'G' + p.gate); p.gate = -1; } if (left < 0.02) { p.st = 'holdW'; p.v = 0; p.t = 1.2; if (p.gate >= 0) { release(p, 'G' + p.gate); p.gate = -1; } release(p, 'TX'); } break; }
      case 'holdW': if (p.t <= 0 && claim(p, 'RWY')) { p.st = 'lineup'; p.s = stopW; } break;
      case 'lineup': taxi = 1; ease(p, 2.4, 1.4, dt); p.s += p.v * dt; if (p.s >= uW.len) { p.st = 'takeoff'; p.x = HOLDW + p.s - uW.len; p.z = R; p.h = Math.PI / 2; audio.play('ap_takeoff', p.n.position, 0.8); } else set(p, uW.at(p.s, O)); break;
      case 'takeoff': { release(p, 'W'); p.v = Math.min(16, p.v + dt * (2.6 + p.v * 0.36)); p.x += p.v * dt; const u = p.x - 9; if (u > 0) { y = u < 14 ? u * u * 0.0125 : 2.45 + (u - 14) * 0.35; pitch = 0.27 * smoothstep(-0.5, 7, u); roll = Math.sin(t * 2) * 0.12 * storm.k * smoothstep(0, 12, u); } else pitch = 0.1 * smoothstep(-4, 0, u); if (p.x > 52) release(p, 'RWY'); if (p.x > FAR) { p.st = 'away'; p.t = 5 + Math.random() * 5; p.gone = true; } break; }
      default:
    }
    p.hop = Math.max(0, p.hop - dt); p.bump = Math.max(0, p.bump - dt);
    if (taxi) { y += Math.abs(Math.sin(t * 9 + p.i)) * 0.012 * p.v; roll += Math.sin(t * 6 + p.i) * 0.004 * p.v; }
    p.y = y; p.pitch = pitch; p.roll = roll;
  }
  const docked = (g) => (g < 2 ? bridges[g].k : stairs.k);
  function posePlane(p, dt, t) {
    show(p.n, p.gone ? 0 : 1); p.mesh.visible = !p.gone; if (p.gone) return;
    p.n.position.set(p.x, 0, p.z); p.n.rotation.set(0, p.h + (p.st === 'land' ? p.wag : 0), 0);
    const j = p.hop > 0 ? arc(((1.1 - p.hop) / 1.1) * 1) : 0, b = p.bump > 0 ? Math.sin(p.bump * 18) * 0.03 : 0; // a hop on its own wheels, straight up
    p.body.position.y = p.y + j * 0.5; p.body.rotation.set(-p.pitch + b, 0, p.roll + (j ? Math.sin(p.hop * 17) * 0.05 : 0));
    const up = p.st === 'takeoff' ? smoothstep(3, 7, p.y) : p.st === 'land' && !p.down ? smoothstep(12, 8, p.y) * -1 + 1 : 0; for (const g of p.gear) show(g, 1 - up);
    if (p.props) { const run = p.st === 'gate' ? 0 : 1; p.spin = (p.spin || 0) + dt * 26 * run; for (const q of p.props) q.rotation.z = p.spin; }
    if (p.lid) { const l = p.lidT > 0 ? arc((1.6 - p.lidT) / 1.6) : p.st === 'takeoff' ? 0.25 + 0.15 * Math.sin(t * 20) : 0; p.lidT = Math.max(0, (p.lidT || 0) - dt); p.lid.position.y = p.k.y + p.k.r + 0.12 + l * 0.8; p.lid.rotation.z = Math.sin(t * 14) * 0.25 * (l > 0.02 ? 1 : 0); }
    const on = 0.35 + 0.65 * lampK, blink = (t * 1.1 + p.i * 0.37) % 1 < 0.14 ? 1 : TINY; p.lamps[0].scale.setScalar(blink * 1.5); p.lamps[1].scale.setScalar(on); p.lamps[2].scale.setScalar(on);
    if (p.st === 'takeoff' && p.v < 14 && frame % 3 === 0) puff(p.x - 2.4, p.y + 0.9, p.z + rnd(0.8), '#e6ebf2', 0.16, 1.1, -3, 0.3, 0, 0, 1, 1.1);
  }

  // ---------------------------------------------------------- pushback tugs
  const TUGHOME = -9.15;
  tugs.forEach((g, i) => { g.st = 'home'; g.home = route([[GX[i] + 5.9 - 3.75, T], [GX[i], T], [GX[i], TUGHOME]], 1.7); g.v = 0; });
  function stepTug(g, dt, t) {
    const n = g.n, was = g.roll;
    if (g.st === 'push') { const p = g.p, d = p.k.nose - 0.85 + 1.2, s = Math.sin(p.h), c = Math.cos(p.h); n.position.set(p.x + s * d, 0, p.z + c * d); n.rotation.y = p.h + Math.PI; g.roll += p.v * dt; }
    else if (g.st === 'back') { const l = g.home.len - g.s; g.v = Math.min(g.v + dt * 2, 2.8, Math.max(0.15, Math.sqrt(l * 2.4))); g.s = Math.min(g.home.len, g.s + g.v * dt); g.home.at(g.s, O); n.position.set(O.x, 0, O.z); n.rotation.y = O.h + Math.PI; g.roll -= g.v * dt; if (l < 0.02) { g.st = 'home'; n.position.set(GX[g.i], 0, TUGHOME); n.rotation.y = 0; } }
    g.wheelie = Math.max(0, g.wheelie - dt); const w = g.st === 'home' ? arc((1.4 - g.wheelie) / 1.4) : 0; g.b.rotation.x = -w * 0.55; g.b.position.y = w * 0.24;
    for (const o of g.w) o.rotation.x = (g.roll + (g.wheelie > 0 ? g.wheelie * 6 : 0)) / 0.2; if (was !== g.roll && frame % 14 === 0) puff(n.position.x - Math.sin(n.rotation.y) * 0.8, 0.4, n.position.z - Math.cos(n.rotation.y) * 0.8, '#aab2bc', 0.08, 0.7, 0, 0.6, 0, 0, 1, 1);
    const out = g.st === 'push' ? 1 : 0.55; g.bar.rotation.x = Math.PI / 2; g.bar.userData.s[1] = out * 0.62; limbs(g.drv, -1.0, -1.0 + (g.wheelie > 0 ? -1.6 : 0), -1.45, -1.45); g.drv.head.rotation.y = Math.sin(t * 0.8 + g.i * 2) * 0.4;
  }

  // ---------------------------------------------------------- one-way traffic on the service roads
  // hall lane (H) -> front road (F) -> a lane between the planes -> back road (S) -> hall lane
  const LOOP = {}; for (const k in LANE) LOOP[k] = route([[HALL, -7.4], [HALL, ROADF], [LANE[k], ROADF], [LANE[k], ROADS], [HALL, ROADS], [HALL, -7.4]], 0.95);
  const sF = (k) => HALL - LANE[k] + 3 + 5.0, sStop = (k) => 3 + HALL - LANE[k] + 7.0 - 0.75;
  Object.assign(train, { s: 0, st: 'hall', t: 3, lane: 'L1', next: 0 }); Object.assign(tanker, { st: 'lane', lane: 'L3', s: sStop('L3'), t: 11, next: 0 }); held.H = train; held.L3 = tanker;
  function drive(v, len, top, dt) { // one step of the loop; returns true while moving
    const rt = LOOP[v.lane]; v.t -= dt; let stop = v.s;
    if (v.st === 'hall') { if (v.t <= 0) { const pick2 = v.wish.map((k) => k).sort(() => Math.random() - 0.5).find((k) => free(v, k)); if (pick2 && claim(v, 'F', pick2)) { v.lane = pick2; v.s = 0; v.st = 'F'; } } }
    if (v.st === 'F') { stop = sStop(v.lane); if (v.s > 3 + len) release(v, 'H'); if (v.s > sF(v.lane)) release(v, 'F'); if (stop - v.s < 0.02) { v.st = 'lane'; v.v = 0; v.t = v.rest; } }
    if (v.st === 'lane') { stop = v.s; if (v.t <= 0 && !v.busy && claim(v, 'S', 'H')) v.st = 'S'; }
    if (v.st === 'S') { stop = LOOP[v.lane].len; if (v.s > sStop(v.lane) + 1.6 + len) release(v, v.lane); if (stop - v.s < 0.02) { release(v, 'S', 'F', v.lane); v.st = 'hall'; v.v = 0; v.t = v.rest; v.s = 0; } }
    const left = stop - v.s, want = left > 0.02 ? Math.max(0.12, Math.min(top, Math.sqrt(left * 2.2))) : 0; v.v += Math.max(-3 * dt, Math.min(1.6 * dt, want - v.v)); if (left > 0) { const d = Math.min(left, v.v * dt); v.s += d; v.roll += d; } else v.v = 0;
    return LOOP[v.lane];
  }
  train.wish = ['L0', 'L1']; train.rest = 7; tanker.wish = ['L1', 'L3']; tanker.rest = 15;
  const wrap = (rt, s) => (s < 0 ? s + rt.len : s);
  function stepTrain(dt, t) {
    const rt = drive(train, 4.6, 2.9, dt), honk = train.party > 0; train.party = Math.max(0, (train.party || 0) - dt);
    train.cars.forEach((c, i) => { rt.at(wrap(rt, train.s - c.off), O); c.n.position.set(O.x, 0, O.z); c.n.rotation.y = O.h; c.b.position.y = Math.abs(Math.sin(t * 11 + i * 1.7)) * 0.02 * train.v + (honk ? Math.abs(Math.sin(t * 9 - i * 0.8)) * 0.16 : 0); c.b.rotation.z = Math.sin(t * 7 + i) * 0.012 * train.v; for (const w of c.w) w.rotation.x = train.roll / 0.2; });
    limbs(train.drv, -1.0, honk ? -2.7 + Math.sin(t * 12) * 0.3 : -1.0, -1.45, -1.45);
    for (const b of train.bags) { // now and then one falls off, and has to hop after the train
      if (b.air >= 0) { b.air += dt; const u = b.air, H = b.home, o = b.o;
        if (b.up) { const k = clamp01(u / 1.5); o.position.set(H.x, H.y + arc(k) * (1.6 + (b.i % 3) * 0.5), H.z); o.rotation.set(k * TAU, b.ry, 0); if (k >= 1) { b.air = -1; o.rotation.set(0, b.ry, 0); } }
        else { const z2 = -1.0 - (b.i < 3 ? 1.4 : 0); let x = 0, y = 0, z = z2, r = 0; if (u < 0.6) { const k = u / 0.6; x = H.x; z = lerp(H.z, z2, k); y = lerp(H.y, 0, k) + arc(k) * 0.55; r = -k * TAU; } else if (u < b.long) { y = Math.abs(Math.sin((u - 0.6) * 7)) * 0.3; if (y < 0.03 && frame % 3 === 0) { spot(o, 0, 0, 0); puff(wp.x, 0.08, wp.z, '#d8dcd8', 0.07, 0.5, 0, 0.4, 0, 0, 1, 1); } } else { const k = clamp01((u - b.long) / 0.6); x = H.x * k; z = lerp(z2, H.z, k); y = lerp(0, H.y, k) + arc(k) * 0.7; r = k * TAU; if (k >= 1) b.air = -1; } o.position.set(x, y, z); o.rotation.set(r, b.ry, 0); if (b.air < 0) { o.position.copy(H); o.rotation.set(0, b.ry, 0); } }
      }
    }
    if (train.v > 2 && frame % 60 === 0 && Math.random() < 0.3 && train.bags.every((b) => b.air < 0)) stray();
  }
  function stray() { const b = train.bags[3 + Math.floor(Math.random() * 3)]; b.air = 0; b.up = false; b.long = 3 + Math.random() * 2; audio.play('ap_thump', train.cars[2].n.position, 0.5); }

  function stepTanker(dt, t) {
    const rt = drive(tanker, 2.2, 2.4, dt); rt.at(wrap(rt, tanker.s), O); tanker.n.position.set(O.x, 0, O.z); tanker.n.rotation.y = O.h;
    const slosh = tanker.fizz > 0 ? tanker.fizz : 0; tanker.fizz = Math.max(0, slosh - dt); tanker.b.rotation.z = Math.sin(t * 3) * 0.012 * tanker.v + (slosh ? Math.sin(t * 22) * 0.05 : 0); tanker.b.position.y = slosh ? Math.abs(Math.sin(t * 11)) * 0.07 : 0; for (const w of tanker.w) w.rotation.x = tanker.roll / 0.2;
    if (slosh && frame % 2 === 0) puff(O.x - Math.sin(O.h) * 0.4 + rnd(0.1), 1.7, O.z - Math.cos(O.h) * 0.4 + rnd(0.1), pick(['#ffe14a', '#fff8c8', '#ffffff']), 0.13, 1.3, rnd(1.1), 5.5 + Math.random() * 2, rnd(1.1), 9, 0.2, 0);
    // the hose: from the back of the tanker to the wing of whoever is parked on the left of the lane
    const g = tanker.lane === 'L3' ? 2 : 0, p = planes.find((q) => q.st === 'gate' && q.gate === g); tanker.h = tanker.h || 0;
    const want = tanker.st === 'lane' && p && p.t > 1.5 && tanker.t > 1 ? 1 : 0; if (want) tanker.p = p; tanker.h += Math.max(-dt * 1.3, Math.min(dt * 0.9, want - tanker.h)); if (tanker.p) tanker.p.fuel = tanker.h > 0.01; tanker.busy = tanker.h > 0.01;
    const k = smoothstep(0, 1, tanker.h);
    if (k > 0.01) { const x0 = tanker.n.position.x - 0.5, z0 = tanker.n.position.z - 1.0, q = tanker.p, x1 = q.x + 2.3, y1 = q.k.high ? q.k.y + q.k.r * 0.8 : q.k.y - q.k.r * 0.35, z1 = PARK - 0.15; const X = lerp(x0, x1, k), Z = lerp(z0, z1, k), Y = lerp(0.7, y1, k);
      for (let i = 0; i < 7; i++) { const u = i / 6; HP[i].set(lerp(x0, X, u), lerp(0.7, Y, u) - Math.sin(u * Math.PI) * 0.42 * k + Math.sin(t * 6 - i * 1.4) * 0.03 * k, lerp(z0, Z, u)); if (HP[i].y < 0.08) HP[i].y = 0.08; }
      hose.forEach((o, i) => { show(o, 1); aim(o, HP[i].x, HP[i].y, HP[i].z, HP[i + 1].x, HP[i + 1].y, HP[i + 1].z); });
    } else for (const o of hose) show(o, 0);
  }

  // ---------------------------------------------------------- jet bridges, stairs and passengers
  function stepDocks(dt, t) {
    for (const b of bridges) {
      const p = planes.find((q) => q.gate === b.i && q.st === 'gate'); if (!p) b.want = 0; else b.p = p;
      b.wobble = Math.max(0, (b.wobble || 0) - dt); b.k += Math.max(-dt * 0.55, Math.min(dt * 0.45, b.want - b.k)); if (!b.want && b.k < 0.004) b.k = 0;
      const k = smoothstep(0, 1, b.k), x0 = GX[b.i] - 2.6, z0 = TZ + 0.5, x1 = b.p ? GX[b.i] - b.p.k.r - 0.42 : x0, z1 = b.p ? doorZ(b.p) - 0.1 : z0, X = lerp(x0 + 0.1, x1, k), Z = lerp(z0 + 1.0, z1, k), Y = 2.1 + (b.wobble ? Math.sin(b.wobble * 20) * 0.1 : 0) + (b.p ? (b.p.k.y - 1.45) * 0.4 * k : 0);
      b.n.position.set(x0, 2.1, z0); b.n.rotation.set(-Math.atan2(Y - 2.1, Math.hypot(X - x0, Z - z0)), Math.atan2(X - x0, Z - z0), 0, 'YXZ'); b.a.userData.s = b.a.userData.s || [1, 1, 1]; b.a.userData.s[2] = Math.hypot(X - x0, Z - z0);
      b.hd.position.set(X, Y, Z); b.hd.rotation.y = lerp(0, Math.PI / 2, k); aim(b.legs, X - 0.15, 0.3, Z - 0.2, X - 0.15, Y - 0.5, Z - 0.2); b.w.position.set(X - 0.15, 0.2, Z - 0.2); b.w.rotation.y = Math.atan2(X - x0, Z - z0);
    }
    const p = planes.find((q) => q.gate === 2 && q.st === 'gate'); if (!p) stairs.want = 0; else stairs.p = p;
    stairs.k += Math.max(-dt * 0.55, Math.min(dt * 0.45, stairs.want - stairs.k)); if (!stairs.want && stairs.k < 0.004) stairs.k = 0; const k = smoothstep(0, 1, stairs.k), q = stairs.p, x1 = q ? GX[2] - q.k.r - 1.66 : 0; stairs.x = lerp(GX[2] - 4.4, x1, k);
    stairs.n.position.set(stairs.x, 0, q ? doorZ(q) : -7.1); stairs.up = Math.max(0, stairs.up - dt); stairs.f.rotation.x = -(stairs.up > 0 ? Math.sin(stairs.up * 16) * 0.035 : 0); for (const w of stairs.w) w.rotation.x = stairs.x / 0.2;
  }
  let queueOn = 0; const walkers = { t: 0, out: true };
  function people(out) { queueOn = 1; walkers.t = out ? -2.6 : 0; walkers.out = out; walkers.go = false; }
  // along the way: u 0 at the plane door, 1 at the foot of the steps, 2 at the terminal door
  function walkerAt(u, m) {
    const x0 = stairs.x + 1.6, z0 = stairs.n.position.z, xf = stairs.x - 1.62; if (u < 1) { const k = clamp01(u); m.root.position.set(lerp(x0, xf, k), k < 0.2 ? 1.6 : lerp(1.6, 0.35, (k - 0.2) / 0.8), z0); return -Math.PI / 2; }
    const k = clamp01(u - 1), xd = TX0 + 14.5 * ((TX1 - TX0) / 21), zd = TZ - 0.05; m.root.position.set(lerp(xf - 0.1, xd, k), 0, lerp(z0, zd, k)); return Math.atan2(xd - xf, zd - z0);
  }
  function stepPeople(dt, t) {
    if (!queueOn) return;
    if (!walkers.go) { if (walkers.out ? stairs.k > 0.99 : true) { if (walkers.out && walkers.t < 0) walkers.t += dt; else if (claim(trav, 'F')) { walkers.go = true; walkers.t = 0; } } return; }
    walkers.t += dt; let live = 0;
    trav.forEach((m, i) => {
      const t0 = walkers.t - i * 1.15, D = 5.2, u = (t0 / D) * 2; if (u < 0 || u > 2) { show(m.root, 0); if (u < 0) live++; return; } live++;
      show(m.root, Math.min(1, Math.min(u, 2 - u) * 7 + 0.02)); const a = walkers.out ? walkerAt(u, m) : walkerAt(2 - u, m) + Math.PI; m.root.rotation.y = a; walk(m, t * 9 + i, 0.55); m.bag.position.y = 0.02 + Math.abs(Math.sin(t * 9 + i)) * 0.04;
    });
    if (!live) { queueOn = 0; release(trav, 'F'); const p = planes.find((q) => q.gate === 2 && q.st === 'gate'); if (p && !walkers.out && p.t > 2.4) p.t = 2.4; }
  }

  // ---------------------------------------------------------- the marshaller: walks along in front of the windows, on duty at whichever gate needs one
  const mz = -9.3, back = -11.2;
  marshal.x = GX[1] + 1.7; marshal.path = null;
  function stepMarshal(dt, t) {
    const m = marshal, p = planes.find((q) => q.st === 'taxi' || q.st === 'offE' || q.st === 'push' || q.st === 'untug'); m.dance = Math.max(0, m.dance - dt);
    const goal = p && p.gate >= 0 ? p.gate : m.at; const w = storm.k > 0.4 ? 1 : 0; m.uk = (m.uk || 0) + Math.max(-dt * 3, Math.min(dt * 3, w - (m.uk || 0))); show(m.umb, m.uk);
    if (!m.path && goal !== m.at && m.dance <= 0 && claim(m, 'F')) { m.path = route([[m.x, mz], [m.x, back], [GX[goal] + 1.7, back], [GX[goal] + 1.7, mz]], 0.4); m.s = 0; m.at = goal; }
    if (m.path) { m.s += dt * 3.6; m.path.at(Math.min(m.s, m.path.len), O); m.root.position.set(O.x, 0, O.z); m.root.rotation.y = O.h; walk(m, t * 14, 0.8); if (m.s >= m.path.len) { m.path = null; m.x = GX[m.at] + 1.7; release(m, 'F'); } return; }
    m.root.position.set(m.x, m.dance > 0 ? Math.abs(Math.sin(t * 8)) * 0.16 : 0, mz);
    m.root.rotation.y = m.dance > 0 ? m.dance * 4 : 0; m.hips.position.y = 0.42; m.hips.rotation.set(0, 0, 0); m.head.rotation.set(0, 0, 0);
    const come = p && p.gate === m.at && p.st === 'taxi'; let a = 0, b = 0, out = 0.2; const u = m.uk > 0.5;
    if (m.dance > 0) { a = -1.6 + Math.sin(t * 9) * 1.4; b = -1.6 - Math.sin(t * 9) * 1.4; out = 0.5; }
    else if (come) { const left = inTo[m.at].len - p.s; if (left < 0.8) { a = b = -2.9; out = -0.45; } else { a = b = -2.1 + Math.sin(t * 6) * 0.65; out = 0.35; } }
    else { a = Math.sin(t * 1.3) * 0.1; b = Math.sin(t * 1.1) * 0.1; m.head.rotation.y = Math.sin(t * 0.6) * 0.6; }
    limbs(m, a, u && !come && m.dance <= 0 ? -1.5 : b, 0, 0, out);
  }

  // ---------------------------------------------------------- weather and sky
  const CL = [], clouds = new THREE.Group(); let cloudMesh;
  {
    const l = [], shape = (x, y, z, s, c = '#ffffff') => { for (const [a, b, d, r] of [[0, 0, 0, 1], [1.25, -0.2, 0.2, 0.72], [-1.3, -0.15, -0.1, 0.78], [0.5, 0.45, -0.2, 0.7], [-2.2, -0.35, 0.1, 0.45], [2.15, -0.4, 0, 0.42]]) l.push(ball(jit(c, 0.02), r * s * 1.25, r * s * 0.8, r * s, x + a * s, y + b * s, z + d * s)); };
    for (const [deg, d, y, s] of [[-96, 62, 25, 3.6], [-66, 70, 32, 4.4], [-20, 66, 27, 3.6], [32, 64, 29, 4.2], [84, 68, 25, 3.8], [140, 64, 30, 4.3], [-140, 68, 29, 4.0]]) { const a = (deg * Math.PI) / 180, x = Math.cos(a) * d, z = Math.sin(a) * d; shape(x, y, z, s); CL.push({ x, y, z, r: s * 1.7 }); }
    group.add(clouds); cloudMesh = mk(join(l), cloudMat, false); clouds.add(cloudMesh);
    const d = []; for (let i = 0; i < 13; i++) { const a = (i / 13) * TAU; d.push(ball(jit('#8b93a8', 0.08), 6.5, 2.7 + (i % 3), 4.6, Math.cos(a) * 15 * (i % 2 ? 1 : 0.5), (i % 3) * 0.9, Math.sin(a) * 6)); }
    storm.mesh = mk(join(d), stormMat, false); storm.mesh.visible = false;
  }
  const RAINH = 24, rainMat = new THREE.LineBasicMaterial({ color: '#cfe4ff', transparent: true, opacity: 0, fog: false, depthWrite: false });
  const rain = (() => { const p = []; for (let i = 0; i < 330; i++) { const x = -34 + rand() * 68, y = rand() * RAINH, z = -26 + rand() * 50; for (const k of [0, RAINH]) p.push(x, y + k, z, x + 0.16, y + k + 1.0, z); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); const m = new THREE.LineSegments(g, rainMat); m.frustumCulled = false; m.visible = false; group.add(m); return m; })();
  const bowMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, fog: false, depthWrite: false, side: THREE.DoubleSide });
  const bow = (() => { const p = [], c = ['#ff5a5a', '#ff9d3c', '#ffe14a', '#5ad86a', '#4a9dff', '#a06af0']; const cols = []; for (let b = 0; b < 6; b++) for (let i = 0; i < 30; i++) { const a = (i / 30) * Math.PI, e = ((i + 1) / 30) * Math.PI, r0 = 36 - b * 1.05, r1 = r0 - 1.05, P = (u, r) => [Math.cos(u) * r, Math.sin(u) * r * 0.82, 0]; quad(p, P(a, r1), P(a, r0), P(e, r0), P(e, r1)); cols.push(C(c[b]), C(c[b])); } const m = mk(raw(p, (q, i) => cols[i]), bowMat, false); m.scale.setScalar(0.86); m.position.set(-3, -4, -54); m.visible = false; return m; })();
  const bolt = (() => { const p = []; let x = 0, y = 26; const W = 0.42; for (let i = 0; i < 9; i++) { const nx = x + (i % 2 ? 1 : -1) * (1.2 + rand() * 1.6), ny = y - 2.9; quad(p, [x - W, y, 0], [x + W, y, 0], [nx + W * 0.8, ny, 0], [nx - W * 0.8, ny, 0]); if (i === 3 || i === 5) quad(p, [nx - 0.2, ny, 0], [nx + 0.2, ny, 0], [nx + 3.4, ny - 3.4, 0], [nx + 3.2, ny - 3.4, 0]); x = nx; y = ny; } const m = mk(raw(p, '#fff8d0'), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }), false); m.visible = false; return m; })();
  function strike() { // always well away beyond the hills
    if (storm.bolt > 0) return; storm.bolt = 0.5; storm.flash = 1; storm.next = 5 + Math.random() * 4; bolt.position.set(-30 + Math.random() * 56, 0, -70); idle.play('thunder', 0.5, () => {}, () => audio.play('ap_thunder', null, 0.8));
  }
  function weather() { if (storm.on) { strike(); return; } storm.on = 1; storm.t = 0; storm.next = 4.5; audio.play('ap_gust', null); setBeds(); say('BROLLIES UP!', marshal.root, 2.4); }
  function stepStorm(dt, t) {
    if (storm.on) { storm.t += dt; if (storm.t > 24) { storm.on = 0; storm.rainbow = 17; audio.play('ap_rainbow', null); setBeds(); } storm.next -= dt; if (storm.next < 0) strike(); }
    storm.k += Math.max(-dt * 0.4, Math.min(dt * 0.4, storm.on - storm.k)); storm.flash = Math.max(0, storm.flash - dt * 1.5); storm.bolt = Math.max(0, storm.bolt - dt); storm.rainbow = Math.max(0, storm.rainbow - dt);
    const k = smoothstep(0, 1, storm.k); storm.mesh.visible = k > 0.01; if (k > 0.01) { storm.mesh.position.set(lerp(-110, 0, k), 25 + Math.sin(t) * 0.3, -68); storm.mesh.scale.setScalar(0.6 + 0.9 * k); }
    grump.position.y = 12 + Math.sin(t * 0.8) * 0.35; grump.scale.setScalar(1.3 + 0.6 * k + (k > 0.05 ? Math.sin(t * 9) * 0.02 : 0)); brow.forEach((b, i) => { b.rotation.z = (i ? 1 : -1) * (0.35 + 0.25 * k + Math.sin(t * 0.6) * 0.1); });
    rain.visible = k > 0.3; rainMat.opacity = 0.55 * smoothstep(0.3, 0.9, k); rain.position.y = -((t * 26) % RAINH);
    if (k > 0.6 && frame % 2 === 0) puff(rnd(26), 0.05, -8 + rnd(16), '#d8e8fa', 0.06, 0.3, 0, 1.2, 0, 6, 0, 0.8);
    bolt.visible = storm.bolt > 0.1; const r = smoothstep(17, 13.5, storm.rainbow) * smoothstep(0, 3, storm.rainbow); bow.visible = r > 0.01; bowMat.opacity = r * 0.72;
  }

  // ---------------------------------------------------------- speech, one bubble at a time
  const sayCv = document.createElement('canvas'); sayCv.width = 512; sayCv.height = 128; const sayTex = new THREE.CanvasTexture(sayCv); sayTex.colorSpace = THREE.SRGBColorSpace;
  const sayS = new THREE.Sprite(new THREE.SpriteMaterial({ map: sayTex, fog: false, depthWrite: false, depthTest: false, transparent: true })); sayS.visible = false; sayS.renderOrder = 5; group.add(sayS);
  const talk = { t: 0, n: null, up: 0 };
  function say(text, n, up = 2) {
    const g = sayCv.getContext('2d'); g.setTransform(1, 0, 0, 128 / 144, 0, 0); g.clearRect(0, 0, 512, 144); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(40, 6); g.lineTo(472, 6); g.quadraticCurveTo(506, 6, 506, 56); g.quadraticCurveTo(506, 106, 472, 106); g.lineTo(276, 106); g.lineTo(252, 140); g.lineTo(236, 106); g.lineTo(40, 106); g.quadraticCurveTo(6, 106, 6, 56); g.quadraticCurveTo(6, 6, 40, 6); g.fill(); words(g, text, 256, 60, 54, '#22304a', 456); sayTex.needsUpdate = true; talk.t = 2.8; talk.n = n; talk.up = up;
  }
  function stepSay(dt) { talk.t -= dt; sayS.visible = talk.t > 0; if (talk.t <= 0) return; spot(talk.n, 0, talk.up, 0); const d = camera.position.distanceTo(wp), s = d * 0.019 * smoothstep(0, 0.2, talk.t) * (0.4 + 0.6 * smoothstep(2.8, 2.55, talk.t)); wp.y += 1.35 * s; wp.project(camera); wp.x = Math.max(-0.78, Math.min(0.78, wp.x)); wp.y = Math.min(0.88, wp.y); wp.unproject(camera); sayS.position.copy(wp); sayS.scale.set(9.4 * s, 2.64 * s, 1); }

  // ---------------------------------------------------------- the departures board, which has given up
  const DEST = ['OVER YONDER', "GRAN'S HOUSE", 'LEFT A BIT', 'UPSIDE DOWN', 'BACK HERE', 'WARMER', 'WETTER', 'NOT TUESDAY'], STAT = ['NEARLY', 'HAVING LUNCH', 'LOST KEYS', 'NAPPING', 'GO GO GO', 'ASK A SHEEP', 'LATER-ISH', 'WHO KNOWS'], CODE = ['NA 12', 'OS 1+1', 'SN 0.5', 'TP 4PM'];
  let boardN = 0; const boardRows = [0, 1, 2, 3];
  function drawBoard(mix = 0) {
    const g = boardCv.getContext('2d'); g.setTransform(1, 0, 0, 256 / 208, 0, 0); g.fillStyle = '#111a28'; g.fillRect(0, 0, 512, 208); g.fillStyle = '#ffc93c'; g.fillRect(0, 0, 512, 40); g.textBaseline = 'middle'; g.textAlign = 'left'; g.font = '900 28px "Arial Black", sans-serif'; g.fillStyle = '#111a28'; g.fillText('DEPARTURES (MAYBE)', 14, 22);
    const scr = (s) => (mix ? s.replace(/[A-Z]/g, (c) => (Math.random() < mix ? String.fromCharCode(65 + Math.floor(Math.random() * 26)) : c)) : s); g.font = 'bold 25px Consolas, monospace';
    boardRows.forEach((r, i) => { const y = 62 + i * 39; g.fillStyle = i % 2 ? '#182436' : '#1f2d42'; g.fillRect(0, y - 18, 512, 37); g.fillStyle = '#ffe9a8'; g.fillText(scr(CODE[i]), 12, y + 2, 92); g.fillStyle = '#ffffff'; g.fillText(scr(DEST[(r + boardN) % 8]), 118, y + 2, 190); g.fillStyle = ['#7dffb0', '#ff9d7a', '#8fd0ff', '#ffd84a'][(r + boardN) % 4]; g.fillText(scr(STAT[(r * 3 + boardN) % 8]), 322, y + 2, 180); }); boardTex.needsUpdate = true;
  }
  function boardTick() { boardN++; let last = -1; if (!idle.play('board', 0.9, (k) => { const q = Math.floor(k * 7); if (q !== last) { last = q; drawBoard(1 - k); } }, () => drawBoard())) return; audio.play('ap_flap', { x: 4.8, y: 6, z: TZ }, 0.5); }
  drawBoard();

  // ---------------------------------------------------------- the display team: the Biscuit Tin Barnstormers
  const SHOW = { on: 0, s: 0 }, OFF = [0, -1, 1, -2, 2], YL = 9.2, RL = 4, YH = YL + 2 * RL, HALF = Math.PI * RL, E = [120, 120 + HALF, 165 + HALF, 165 + 5 * HALF, 210 + 5 * HALF, 210 + 6 * HALF, 255 + 6 * HALF];
  function dartAt(i, S, o) { // one long line across the sky: flypast, half loop, a ring drawn twice, back again and burst like a flower
    const k = OFF[i], line = smoothstep(122, 160, S) * (1 - smoothstep(E[3] + 8, E[4], S)), s = S - lerp(Math.abs(k) * 2.8, (i * HALF * 2) / 5, line); let x, y, a;
    if (s < E[0]) { x = 75 - s; y = YL; } else if (s < E[1]) { a = (s - E[0]) / RL; x = -45 - Math.sin(a) * RL; y = YL + RL - Math.cos(a) * RL; } else if (s < E[2]) { x = -45 + s - E[1]; y = YH; }
    else if (s < E[3]) { a = (s - E[2]) / RL; x = Math.sin(a) * RL; y = YL + RL + Math.cos(a) * RL; } else if (s < E[4]) { x = s - E[3]; y = YH; } else if (s < E[5]) { a = (s - E[4]) / RL; x = 45 + Math.sin(a) * RL; y = YL + RL + Math.cos(a) * RL; } else if (s < E[6]) { x = 45 - (s - E[5]); y = YL; }
    else { const u = s - E[6], m = (u * u) / (u + 7); a = Math.PI / 2 + k * 0.52; x = -(u - m) * 0.9 + Math.cos(a) * m; y = YL + Math.sin(a) * m + (u - m) * 0.1; }
    o.set(x, y, k * 2.6 * (1 - line)); return s;
  }
  function airshow() { if (SHOW.on) { cheer(); return; } SHOW.on = 1; SHOW.s = 0; SHOW.acc = 0; audio.play('ap_show', null); cheer(); say('LOOK UP!', spotters[1].root, 1.8); sched.play('show', 20, () => {}, () => { SHOW.on = 0; for (const d of darts) show(d.n, 0); }); }
  const cheer = () => { for (const m of spotters) m.cheer = 4; };
  function stepShow(dt) {
    if (!SHOW.on) return; SHOW.s += dt * 20; SHOW.acc += dt; const drop = SHOW.acc > 0.1; if (drop) SHOW.acc = 0;
    for (const d of darts) { const s = dartAt(d.i, SHOW.s, wq); dartAt(d.i, SHOW.s + 0.3, wr); if (s < 0) { show(d.n, 0); continue; } d.n.position.copy(wq); m4.lookAt(wr, wq, s > E[0] && s < E[5] ? wp.set(wq.x < -44.9 ? 1 : wq.x > 44.9 ? -1 : s > E[2] && s < E[3] ? -wq.x : 0, wq.x < -44.9 || wq.x > 44.9 || (s > E[2] && s < E[3]) ? YL + RL - wq.y : s < E[1] ? 1 : -1, 0.001).normalize() : UP); d.n.quaternion.setFromRotationMatrix(m4); show(d.n, 1.5 * smoothstep(E[6] + 42, E[6] + 28, s)); if (drop && s < E[6] + 34) puff(wq.x, wq.y, wq.z, d.c, 0.26, 3.0, 0, 0, 0, 0, 0, 0.8); }
  }

  // ---------------------------------------------------------- in the air
  function stepAir(dt, t) {
    // helicopter: up, a lap of its own corner, and down
    const H = heli, on = H.T > 0; if (on) H.T += dt; const T0 = on ? H.T : 0; H.wait = (H.wait || 26) - dt; if (!on && H.wait < 0) flyHeli(true);
    H.rpm += ((on && T0 < 14.6 ? 24 : 1.2) - H.rpm) * Math.min(1, dt * 1.2); H.r.rotation.y += H.rpm * dt; H.t.rotation.x += H.rpm * 1.4 * dt;
    if (on) { const up = smoothstep(1.4, 4.4, T0) * (1 - smoothstep(10.6, 14, T0)), lap = smoothstep(4, 11, T0), a = lap * TAU, w = arc((T0 - 4) / 7); H.n.position.set(PAD.x + 2.8 * (1 - Math.cos(a)), 0.04 + up * 5.4 + Math.sin(t * 2) * 0.15 * up, PAD.z - 2.8 * Math.sin(a)); H.n.rotation.set(0.24 * w + Math.sin(t * 3) * 0.02 * up, -0.9 - a, Math.sin(t * 1.7) * 0.08 * up + (H.twirl ? w * 0.2 : 0)); if (T0 < 5 && T0 > 1 && frame % 4 === 0) { const q = Math.random() * TAU; puff(PAD.x + Math.cos(q) * 2, 0.15, PAD.z + Math.sin(q) * 2, '#d8dcd8', 0.12, 0.8, Math.cos(q) * 3, 0.3, Math.sin(q) * 3, 0, 1.5, 1); } if (T0 > 15) { H.T = 0; H.wait = 40 + Math.random() * 20; } }
    // the old biplane
    const b = bip; b.a += dt * 0.26; const RX = 33, RZ = 12, cz = -34, x = Math.sin(b.a) * RX, z = cz + Math.cos(b.a) * RZ, yaw = Math.atan2(Math.cos(b.a) * RX, -Math.sin(b.a) * RZ); let py = 17 + Math.sin(t * 0.5) * 0.6, pitch = 0, roll = -0.32, fwd = 0;
    if (b.aero >= 0) { b.aero += dt; const u = b.aero; if (u < 2.6) { const a = smoothstep(0, 2.6, u) * TAU; pitch = a; fwd = Math.sin(a) * 4.2; py += (1 - Math.cos(a)) * 4.2; roll *= 1 - arc(u / 2.6); } else roll -= smoothstep(2.8, 4.6, u) * TAU; if (frame % 3 === 0) puff(b.n.position.x, b.n.position.y + 0.6, b.n.position.z, pick(PARTY), 0.24, 2.2, 0, 0, 0, 0, 0, 0.9); if (u > 5) b.aero = -1; }
    py += 6 * (1 - smoothstep(6, 16, Math.hypot(camera.position.x - x, camera.position.z - z))); // never through the camera on its way round
    b.n.rotation.set(-pitch, yaw, roll, 'YXZ'); b.n.position.set(x + Math.sin(yaw) * fwd, py, z + Math.cos(yaw) * fwd); b.prop.rotation.z = t * 31; b.scarf.rotation.set(Math.sin(t * 13) * 0.2, Math.sin(t * 9) * 0.35, 0);
    // the lost balloon
    const B2 = bal; B2.up = Math.max(0, B2.up - dt); B2.lift = lerp(B2.lift || 0, B2.up > 0 ? 3.2 : 0, Math.min(1, dt * 0.8)); B2.n.position.set(BAL.x + Math.sin(t * 0.13) * 1.2, BAL.y + Math.sin(t * 0.4) * 0.4 + B2.lift, BAL.z + Math.cos(t * 0.11)); B2.n.rotation.set(Math.sin(t * 0.7) * 0.025, t * 0.05, Math.sin(t * 0.9) * 0.03);
    const burn = B2.up > 2.4 || (t * 0.16) % 1 < 0.09; B2.flame.scale.setScalar(burn ? 1 + Math.sin(t * 30) * 0.25 : TINY); balloonMat.emissive.setRGB(1, 0.62, 0.25).multiplyScalar((burn ? 0.32 : 0.12) * lampK); { const m = B2.gran, w = B2.up > 0; m.root.rotation.y = 0.6 - B2.n.rotation.y; limbs(m, w ? -2.6 + Math.sin(t * 9) * 0.4 : -1.1 + Math.sin(t * 5) * 0.12, w ? -0.8 : -1.1 - Math.sin(t * 5) * 0.12, 0, 0, 0.15); }
    for (const o of buns) if (o.on) { o.age += dt; o.y -= dt * 1.7; o.n.position.set(o.x + Math.sin(o.age * 1.3 + o.ph) * 0.8, o.y, o.z + Math.cos(o.age + o.ph) * 0.5); o.n.rotation.set(Math.sin(o.age * 2 + o.ph) * 0.25, o.age, 0); show(o.n, 1.3 * smoothstep(0, 0.4, o.age) * smoothstep(0.1, 0.8, o.y - o.gy)); if (o.y < o.gy + 0.15) { o.on = false; show(o.n, 0); burst(5, o.n.position.x, o.gy + 0.3, o.n.position.z, ['#7ac04e', '#ffe8b8', '#ff7a6a'], { speed: 1.2, up: 2.4, size: 0.09, life: 0.7 }); } }
    for (const o of socks) if (o.on) { o.vy -= 5.5 * dt; o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt; o.r += dt * 6; o.age += dt; o.n.position.set(o.x, Math.max(0.05, o.y), o.z); o.n.rotation.set(o.r, o.r * 0.7, 0); if (o.y < 0.06 && o.vy < 0) { if (o.vy < -2) { o.vy *= -0.45; o.vx *= 0.6; o.vz *= 0.6; } else { o.vy = o.vx = o.vz = 0; o.y = 0.05; o.r = Math.round(o.r / Math.PI) * Math.PI; } } show(o.n, smoothstep(0, 0.2, o.age) * smoothstep(3.6, 3, o.age)); if (o.age > 3.6) o.on = false; }
  }
  const BAL = { x: -9, y: 11.5, z: -56 };
  function flyHeli(auto) { if (heli.T > 0) { heli.twirl = 1; audio.play('ap_toot1', heli.n.position, 0.5); return; } heli.T = 0.01; heli.twirl = 0; audio.play('ap_heli', heli.n.position, auto ? 0.4 : 1); }
  function fling(x, y, z, vx, vz, n) { let k = 0; for (const o of socks) { if (o.on || k >= n) continue; k++; Object.assign(o, { on: true, x: x + rnd(0.3), y, z: z + rnd(0.3), vx: vx + rnd(2.2), vy: 3.5 + Math.random() * 3, vz: vz + rnd(1.6), r: Math.random() * 6, age: 0 }); } }

  // ---------------------------------------------------------- the hangar nobody should peek in
  let peeks = 0; const HG = { open: 0, want: 0, what: -1 };
  function peek() {
    if (sched.has('hangar')) { audio.play('ap_quack', hang.position, 0.7, 1.2); return; }
    const w = peeks++ % 3; HG.what = w; audio.play('ap_door', hang.position); let cue = false; duck.visible = w === 0; paper.visible = w === 1; if (w !== 1) paperN.position.set(0, 1, 0);
    sched.play('hangar', w === 2 ? 11 : 8.2, (k, t) => {
      const D = w === 2 ? 11 : 8.2; HG.open = smoothstep(0, 1.3, t) * (1 - smoothstep(D - 1.4, D - 0.1, t)); if (!cue && t > 1.0) { cue = true; audio.play(['ap_quack', 'ap_whoosh', 'ap_disco'][w], hang.position); if (w === 0) say('QUACK?', duckN, 4.2); }
      if (w === 0) { const o = smoothstep(1.1, 2.6, t) * (1 - smoothstep(5.6, 6.7, t)); duckN.position.set(0, 0.1 + Math.abs(Math.sin(t * 6)) * 0.16 * o, -1.3 + o * 3.6); duckN.rotation.set(0, Math.sin(t * 2.2) * 0.35 * o, Math.sin(t * 6) * 0.06 * o); show(duckN, 0.86); duckProp.userData.show = 1; show(duckProp, 1); duckProp.rotation.y = t * (4 + o * 14); }
      if (w === 1) { const u = Math.max(0, t - 1.3), s = u * u * 2.6 + u * 1.5; show(paperN, smoothstep(6.2, 5.4, t)); const y = 1.1 + smoothstep(2.5, 14, s) * 9 + Math.max(0, s - 14) * 0.14, xx = -0.16 * Math.pow(Math.max(0, s - 9), 1.35); paperN.position.set(xx, y, -0.6 + s * (s > 16 ? 0.9 : 1)); paperN.rotation.set(-smoothstep(1.5, 5, s) * 0.7 + smoothstep(9, 16, s) * 0.6, -smoothstep(8, 26, s) * 0.7, Math.sin(t * 3) * 0.12 + smoothstep(8, 20, s) * 0.5, 'YXZ'); if (s > 1 && t < 5.4 && frame % 3 === 0) { spot(paperN, 0, 0, -1.6); puff(wp.x, wp.y, wp.z, '#ffffff', 0.13, 1.4, 0, 0, 0, 0, 0, 0.8); } }
      if (w === 2) { const o = HG.open; show(mirror, o); mirror.rotation.y = t * 2; for (const m of dancers) { show(m.root, smoothstep(0, 0.25, o)); const i = m.seed, b = t * Math.PI * 2; m.root.position.y = 0.08 + Math.abs(Math.sin(b)) * 0.14; m.root.rotation.y = Math.floor(t / 2) % 2 ? Math.sin(b * 0.5) * 0.8 : t > 6 && t < 7 ? (t - 6) * TAU : 0; m.hips.rotation.z = Math.sin(b) * 0.2; limbs(m, -1.5 + Math.sin(b + i * 0) * 1.3, -1.5 - Math.sin(b) * 1.3, Math.sin(b) * 0.3, -Math.sin(b) * 0.3, 0.6); } if (frame % 4 === 0 && t > 1) { spot(mirror); const q = Math.random() * TAU; puff(wp.x, wp.y, wp.z, pick(PARTY), 0.14, 1.1, Math.cos(q) * 3, -1 + Math.random() * 2, Math.sin(q) * 3, 0, 0.6, 0); } }
    }, () => { HG.open = 0; duck.visible = paper.visible = false; show(duckProp, 0); show(mirror, 0); for (const m of dancers) show(m.root, 0); });
  }
  function stepHangar() { for (const d of doors) d.o.position.x = d.s * lerp(0.86 + d.k * 1.72, 5.0 + d.k * 0.2, HG.open); }

  // ---------------------------------------------------------- the tower
  const YELLS = ['LEFT! OTHER LEFT!', 'WHOSE SHEEP?!', 'WHERE IS MY TEA?', 'ONE AT A TIME!', 'IS THAT A DUCK?', 'I NEED A NAP'];
  let yells = 0; const twr = { flap: 0, spin: 0 };
  function shout() { twr.flap = 3; twr.spin = 3; audio.play('ap_tower', boss.root.position); say(YELLS[yells++ % 6], boss.root, 1.5); burst(16, TOWER.x, TOWER.y + 2.0, TOWER.z + 2.4, ['#ffffff', '#f4f0e0', '#e4edf6'], { speed: 3, up: 3, size: 0.17, life: 2.4, g: 2.4, drag: 1.2 }); }
  function stepTower(dt, t) {
    twr.flap = Math.max(0, twr.flap - dt); twr.spin = Math.max(0, twr.spin - dt); dishN.rotation.y += dt * (1.5 + twr.spin * 5); const busyK = Math.max(storm.k, planes.some((p) => p.st === 'land') ? 0.35 : 0, twr.flap > 0 ? 1 : 0), m = boss;
    const px = Math.sin(t * 0.7) * 0.9 * (1 - (twr.flap > 0 ? 1 : 0) * 0.6); m.root.position.set(TOWER.x + px, TOWER.y + 0.1 + (twr.flap > 0 ? Math.abs(Math.sin(t * 9)) * 0.2 : 0), TOWER.z + 0.75); m.root.rotation.y = Math.cos(t * 0.7) * 0.7 * (1 - busyK) + Math.sin(t * 0.9) * 0.4; walk(m, t * 4, 0.25); m.head.rotation.set(0, Math.sin(t * 1.7) * 0.6, 0); if (busyK > 0.5) limbs(m, -2.5 + Math.sin(t * 11) * 0.5, -2.5 + Math.cos(t * 12) * 0.5, 0, 0, -0.1); else if (busyK > 0.2) limbs(m, -2.3, -1.2 + Math.sin(t * 3) * 0.3, 0, 0, 0.1);
    const sip = busyK < 0.2 && (t * 0.1) % 1 < 0.35; if (sip) m.arm[1].rotation.set(-2.1, 0, -0.35); show(mug, sip ? 1 : 0.0); if (sip) { spot(m.head, 0.08, 0.05, 0.3); mug.position.copy(wp); }
  }

  // ---------------------------------------------------------- terminal roof, tapped: it would like to be a bird
  function flapRoof() { if (!idle.play('roof', 3.4, (k, t) => { const up = arc(k); vaults.forEach((o, i) => { const f = Math.sin(t * 13 - Math.abs(i - 3) * 0.9); o.position.y = TH + 0.22 + up * (1.1 + 0.35 * f); o.rotation.z = (i - 3) * 0.08 * up * f; o.userData.s[1] = 1 + 0.2 * f * up; }); }, () => vaults.forEach((o) => { o.position.y = TH + 0.22; o.rotation.z = 0; o.userData.s[1] = 1; }))) return; audio.play('ap_roof', { x: -2, y: 4, z: TZ }); burst(14, -2, TH + 1, TZ - 2, ['#ffffff', '#e8e4da'], { j: 10, speed: 1, up: 2, size: 0.18, life: 1.2, g: 2 }); for (const b of bridges) b.wobble = 1; }

  // ---------------------------------------------------------- carousel
  const BP = 4 * BELT.a + TAU * 1.17, beltAt = (u, o) => { let s = ((u % 1) + 1) % 1 * BP; const a = BELT.a, r = 1.17, h = Math.PI * r; if (s < 2 * a) { o.x = -a + s; o.z = r; o.h = Math.PI / 2; } else if ((s -= 2 * a) < h) { const q = s / r; o.x = a + Math.sin(q) * r; o.z = Math.cos(q) * r; o.h = Math.PI / 2 + q; } else if ((s -= h) < 2 * a) { o.x = a - s; o.z = -r; o.h = -Math.PI / 2; } else { s -= 2 * a; const q = s / r; o.x = -a - Math.sin(q) * r; o.z = -Math.cos(q) * r; o.h = -Math.PI / 2 + q; } o.x += BELT.x; o.z += BELT.z; return o; };
  let beltU = 0; const run = { t: -1, u: 0 };
  function chase() { if (run.t < 0) { run.t = 0; run.u = beltU + 0.5 / 11; } audio.play('ap_boing', belt[0].n.position); say(['THAT IS MINE!', 'COME BACK!', 'NOT AGAIN!'][Math.floor(Math.random() * 3)], waiters[1].root, 1.8); }
  function stepBelt(dt, t) {
    beltU += dt * (run.t >= 0 ? 0.075 : 0.033); belt.forEach((b, i) => { beltAt(beltU + i / 11, O); b.n.position.set(O.x, 0.5, O.z); b.n.rotation.y = O.h + (i === 7 ? 0 : Math.PI / 2 + (i % 3) * 0.2); if (b.o) b.o.position.y = run.t >= 0 ? Math.abs(Math.sin(t * 9 + i)) * 0.1 : 0; });
    { const up = run.t >= 0 ? smoothstep(0, 0.4, run.t) * (1 - smoothstep(4.4, 4.9, run.t)) : 0; dozer.root.rotation.x = -Math.PI / 2 + Math.sin(t * 1.4) * 0.02; dozer.hips.rotation.x = up * 1.3; dozer.head.rotation.x = up * -0.2; limbs(dozer, up ? -2.4 * up + Math.sin(t * 14) * 0.4 * up : -0.1, up ? -2.4 * up - Math.sin(t * 14) * 0.4 * up : -0.1, 0, 0, 0.25); }
    if (run.t >= 0) { run.t += dt; const k = run.t; run.u -= dt * 0.17; const rel = (run.u - beltU) * 11, y = Math.abs(Math.cos(rel * Math.PI)); beltAt(run.u, O); runner.position.set(O.x, 0.58 + y * 0.95, O.z); runner.rotation.y = O.h + Math.PI; show(runner, smoothstep(0, 0.3, k) * smoothstep(5, 4.6, k)); runner.legs[0].rotation.x = Math.sin(t * 22) * 0.9; runner.legs[1].rotation.x = -Math.sin(t * 22) * 0.9; if (k > 5) { run.t = -1; show(runner, 0); } }
    waiters.forEach((m, i) => { if (run.t >= 0) { m.root.position.y = Math.abs(Math.sin(t * 8 + i)) * 0.14; limbs(m, -2.6 + Math.sin(t * 13) * 0.3, -2.6 - Math.sin(t * 12) * 0.3); m.head.rotation.y = Math.atan2(runner.position.x - m.root.position.x, -(runner.position.z - m.root.position.z)) * -0.6; } else { m.root.position.y = 0; stand(m, t, 1); if (i) limbs(m, -1.5, -0.1); } });
  }

  // ---------------------------------------------------------- the fire engine: a salute over the taxiway
  const SPR = { t: 0, acc: 0 };
  function salute(p, tap) { SPR.t = Math.max(SPR.t, 5.2); audio.play('ap_spray', fire.n.position, tap ? 1 : 0.5); if (tap) audio.play('ap_nee', fire.n.position, 0.7); }
  function stepFire(dt, t) {
    SPR.t = Math.max(0, SPR.t - dt); fire.k = lerp(fire.k, SPR.t > 0 ? 1 : 0, Math.min(1, dt * 4)); fire.g.rotation.set(-1.0 * fire.k, 0.35 * fire.k, 0); const m = hoser; if (SPR.t > 0) { limbs(m, -1.9, -2.4 + Math.sin(t * 9) * 0.4); m.root.position.y = Math.abs(Math.sin(t * 6)) * 0.08; } else { m.root.position.y = 0; stand(m, t); }
    if (SPR.t > 0.3) { SPR.acc += dt * 80; spot(fire.g, 0, 0.1, 0.8); while (SPR.acc > 1) { SPR.acc--; const f = Math.random(); puff(wp.x + rnd(0.05), wp.y, wp.z, f < 0.4 ? '#ffffff' : f < 0.8 ? '#a8dcff' : '#6cc0f8', 0.12, 2.1, rnd(0.45), 8.9 + rnd(0.35), 5.2 + rnd(0.35), 9.4, 0, 0.35); } }
  }

  // ---------------------------------------------------------- windsock, spotters, sheep and dog
  let gust = 0; function sockPop() { gust = 2.6; audio.play('ap_sock', mast.position); spot(sockLinks[4], 0, 0, 0.8); fling(wp.x, wp.y, wp.z, 1.5, 1.8, 8); }
  function stepSock(dt, t) { gust = Math.max(0, gust - dt); const w = 0.5 + 0.5 * vnoise(t * 0.25, 3) + storm.k * 0.6 + gust, droop = clamp01(0.75 - w * 0.6); sockLinks.forEach((n, i) => { n.rotation.x = (i ? 0.45 : 0.2) * droop + Math.sin(t * (4 + w * 3) - i * 1.1) * 0.09 * (0.5 + w * 0.5); n.rotation.y = i ? Math.sin(t * 2.3 - i) * 0.08 : 1.25 + Math.sin(t * 0.3) * 0.3; }); }
  function stepSpotters(dt, t) {
    const near = planes.find((p) => !p.gone && Math.abs(p.x) < 60 && (p.st === 'land' || p.st === 'takeoff' || p.st === 'lineup')); const umb = storm.k > 0.4 ? 1 : 0;
    spotters.forEach((m, i) => { m.cheer = Math.max(0, (m.cheer || 0) - dt); m.uk = (m.uk || 0) + Math.max(-dt * 3, Math.min(dt * 3, umb - (m.uk || 0))); show(m.umb, m.uk); let yaw = Math.PI, pitch = 0; const tx = SHOW.on ? darts[0].n : near && near.n;
      if (tx) { yaw = Math.atan2(tx.position.x - m.root.position.x, tx.position.z - m.root.position.z); pitch = -clamp01(((SHOW.on ? tx.position.y : near.y + 1.4) - 1) / Math.hypot(tx.position.x - m.root.position.x, tx.position.z - m.root.position.z)) * 0.9; }
      m.root.rotation.y += turnTo(m.root.rotation.y, yaw + (tx ? 0 : Math.sin(t * 0.4 + i) * 0.5)) * Math.min(1, dt * 5); m.root.position.y = m.cheer > 0 ? Math.abs(Math.sin(t * 8 + i * 1.3)) * 0.25 : 0.02; stand(m, t, 0.4); m.head.rotation.x = pitch; const b = tx && m.cheer <= 0 && i !== 1; show(m.bin, b ? 1 : 0); if (m.cheer > 0 || (tx && i === 1)) limbs(m, -2.7 + Math.sin(t * 10 + i) * 0.4, umb ? -1.6 : -2.7 - Math.sin(t * 11 + i) * 0.4, 0, 0, 0.1); else if (b) limbs(m, -2.1, -2.1, 0, 0, -0.35); else if (umb) limbs(m, 0, -1.6); });
  }
  const HERD = [[-4.6, 14.6], [-4.6, 8.7], [2.5, 8.2], [9.5, 9.5], [9.8, 14.4], [-2.6, 14.7], [-3.2, 16.6]]; // round behind them, wait, and home along the verge
  const flock = { st: 0, t: 38, wish: 0 };
  function baa() { audio.play('ap_baa', sheep[2].n.position); sheep.forEach((s, i) => { s.hop = 1 + i * 0.13; }); flock.wish = 1; if (flock.st === 0 && held.RWY) say('BAA.', sheep[2].n, 1.7); }
  function stepFlock(dt, t) {
    flock.t -= dt; const f = flock; if (f.st === 0 && (f.wish || f.t < 0) && storm.k < 0.1 && claim(flock, 'RWY')) { f.st = 1; f.wish = 0; f.t = 11; audio.play('ap_baa', sheep[0].n.position, 0.7); say('EXCUSE US', sheep[1].n, 1.7); sheep.forEach((s, i) => { s.tx = s.hx - 3 + (i % 2) * 0.5; s.tz = R - 0.4 + ((i * 7) % 3 - 1) * 1.15; s.wait = i * 0.35; }); }
    if (f.st === 1 && f.t < 4.6) { f.st = 2; f.t = 14; audio.play('ap_woof', dog.n.position, 0.8); sheep.forEach((s, i) => { s.tx = s.hx; s.tz = s.hz; s.wait = 0.5 + i * 0.12; }); dog.ord = 0; }
    if (f.st === 2 && sheep.every((s) => s.n.position.z > 15.4) && dog.n.position.z > 15.3) { f.st = 0; f.t = 60 + Math.random() * 30; release(flock, 'RWY'); }
    const umb = storm.k > 0.4 ? 1 : 0;
    for (const s of sheep) {
      const P = s.n.position; s.wait -= dt; if (f.st === 0 && s.wait < 0) { s.wait = 3 + Math.random() * 5; s.tx = s.hx + rnd(0.55); s.tz = s.hz + rnd(0.3); }
      const dx = s.tx - P.x, dz = s.tz - P.z, d = Math.hypot(dx, dz), go2 = d > 0.06 && (f.st === 0 || s.wait < 0), sp = f.st === 2 ? 3.4 : f.st === 1 ? 1.7 : 0.5; s.sp += ((go2 ? Math.min(sp, d * 3) : 0) - s.sp) * Math.min(1, dt * 6);
      if (go2) { s.h += turnTo(s.h, Math.atan2(dx, dz)) * Math.min(1, dt * 6); P.x += (dx / d) * Math.min(d, s.sp * dt); P.z += (dz / d) * Math.min(d, s.sp * dt); }
      s.ph += dt * s.sp * 5.5; s.hop = Math.max(0, s.hop - dt); const j = s.hop > 0 && s.hop < 1 ? arc(s.hop) : 0; P.y = (P.z < 13.8 ? 0 : LOW * smoothstep(13.4, 14, P.z)) + j * 0.9 + Math.abs(Math.sin(s.ph)) * 0.06 * Math.min(1, s.sp); s.n.rotation.set(j ? Math.sin(s.hop * TAU) * 0.3 : 0, s.h, 0);
      const mv = Math.min(1, s.sp); s.leg.forEach((l, i) => { l.rotation.x = Math.sin(s.ph + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.65 * mv; }); const eat = f.st === 0 && s.sp < 0.05 ? smoothstep(0.1, 0.5, Math.sin(t * 0.5 + s.ph + s.i * 2)) : 0; s.hd.rotation.x = eat * 0.9 + Math.sin(t * 7 + s.i) * 0.06 * eat; s.hd.position.y = 0.72 - eat * 0.24; s.uk = (s.uk || 0) + Math.max(-dt * 3, Math.min(dt * 3, umb - (s.uk || 0))); show(s.umb, s.uk * 1.2);
    }
    // the dog: potters about; when the flock is on the runway it runs round behind and brings them home
    const D = dog, P = D.n.position; D.spin = Math.max(0, D.spin - dt); D.wait -= dt; let fast = 1.3;
    if (f.st === 2) { fast = 7; const S = HERD; D.tx = S[D.ord][0]; D.tz = S[D.ord][1]; if (Math.hypot(D.tx - P.x, D.tz - P.z) < 0.6 && D.ord < 6 && (D.ord !== 4 || sheep.every((s) => s.n.position.z > 15.9))) D.ord++; D.wait = 1; } else if (D.wait < 0) { D.wait = 2.5 + Math.random() * 4; D.tx = -4.6 + rnd(3.2); D.tz = 16.6 + rnd(0.8); }
    const dx = D.tx - P.x, dz = D.tz - P.z, d = Math.hypot(dx, dz); D.sp += ((d > 0.1 && D.spin <= 0 ? Math.min(fast, d * 4) : 0) - D.sp) * Math.min(1, dt * 7); if (d > 0.1 && D.spin <= 0) { D.h += turnTo(D.h, Math.atan2(dx, dz)) * Math.min(1, dt * 9); P.x += (dx / d) * Math.min(d, D.sp * dt); P.z += (dz / d) * Math.min(d, D.sp * dt); } if (D.spin > 0) D.h += dt * 13;
    P.y = P.z < 13.8 ? 0 : LOW * smoothstep(13.4, 14, P.z); D.ph += dt * (D.sp * 5 + (D.spin > 0 ? 18 : 0)); D.n.rotation.y = D.h; P.y += Math.abs(Math.sin(D.ph)) * 0.07 * Math.min(1, D.sp); const mv = Math.min(1, D.sp + (D.spin > 0 ? 1 : 0)); D.leg.forEach((l, i) => { l.rotation.x = Math.sin(D.ph + (i === 0 || i === 3 ? 0 : 2.4)) * 0.8 * mv; }); D.tail.rotation.set(-0.7, 0, Math.sin(t * 14) * 0.6); D.hd.rotation.set(Math.sin(t * 2) * 0.08, D.spin > 0 ? -0.9 : Math.sin(t * 0.8) * 0.4, 0);
  }

  // ---------------------------------------------------------- lamps
  let lampK = 0, wave = 0; const lc = C('#000000'), GLASS = C('#cfd6dc');
  function stepLamps(dt, t) {
    wave = Math.max(0, wave - dt); const app = planes.some((p) => p.st === 'land' && !p.down), pw = wave > 0 ? (2.6 - wave) * 9 : -9;
    for (const l of lamps) { let k = lampK * (l.kind === 'taxi' ? 0.95 : 1); if (l.kind === 'app') { const q = ((t * 1.3) % 1) * 11; k = Math.max(0.3 * lampK, app && Math.abs(q - (7 - l.i)) < 1.1 ? 1 : 0); } if (l.kind === 'pad') k = heli.T > 0 && heli.T < 15 ? (Math.floor(t * 3 + l.i) % 2 ? 1 : 0.25) : lampK * 0.8;
      let hot = 0; if (wave > 0 && l.kind === 'run') hot = Math.max(0, 1 - Math.abs(l.i - ((pw * 1.2) % 13)) * 0.45); const v = Math.round((k + hot * 2) * 12); if (v === l.was) continue; l.was = v; lc.copy(GLASS).multiplyScalar(0.92 - 0.6 * lampK).lerp(hot > 0.1 ? hue(PARTY[l.i % 6]) : l.c, Math.min(1, k + hot)); recolour(l.o, lc); l.o.scale.setScalar(1 + 0.75 * k + hot * 1.6); }
    for (const b of beacons) { const on = b.ph === 9 ? SPR.t > 0 && Math.floor(t * 5) % 2 : (t * 0.7 + b.ph) % 1 < 0.35; b.o.scale.setScalar(on ? 1 + lampK * 0.6 : TINY); }
  }

  // ---------------------------------------------------------- things to tap
  function planeTap(p) {
    const P = p.n.position, top = p.k.y + p.k.r; audio.play('ap_toot' + p.i, P); if (p.hop <= 0) p.hop = 1.1; burst(6, p.x, p.y + top + 0.4, p.z, PARTY, { speed: 2, up: 3, size: 0.11, life: 1 });
    if (p.i === 0) for (let i = 0; i < 26; i++) puff(p.x + rnd(0.3), p.y + top, p.z + rnd(1), i % 5 ? '#ffd873' : '#d23c28', 0.1, 1.7, rnd(2.6), 5 + Math.random() * 3, rnd(2.6), 8, 0.3, 0);
    if (p.i === 1) { fling(p.x, p.y + top, p.z, 0, 0, 7); }
    if (p.i === 2) { idle.play('snail', 3.6, (k, t) => { show(snail, hold2(k)); snail.position.y = 1.5 + hold2(k) * 1.0; snail.rotation.z = Math.sin(t * 3) * 0.2; }, () => show(snail, 0)); say('NO RUSH', p.body, 5); }
    if (p.i === 3) { p.lidT = 1.6; for (let i = 0; i < 18; i++) puff(p.x + rnd(0.2), p.y + top + 0.4, p.z + rnd(0.3), '#ffffff', 0.22, 1.8, rnd(0.6), 2.4 + Math.random() * 2.5, rnd(0.6), -0.3, 0.8, 1.4); }
  }
  const hold2 = (k) => smoothstep(0, 0.12, k) * (1 - smoothstep(0.85, 1, k));
  function honk() { train.party = 1.8; audio.play('ap_honk', train.cars[0].n.position); for (const b of train.bags) if (b.air < 0) { b.air = -0.001 + b.i * 0.0; b.air = 0; b.up = true; } }
  function slide() { if (stairs.k < 0.9 && !queueOn) stairs.up = 1; if (!sched.has('x') && !queueOn && idle.play('slide', 1.9, (k, t) => { const m = slider, u = clamp01((k - 0.25) / 0.5); spot(stairs.b, 0, lerp(2.0, 0.55, u), lerp(1.3, -1.7, u)); show(m.root, smoothstep(0, 0.12, k) * (1 - smoothstep(0.9, 1, k))); m.root.position.set(wp.x - (k > 0.75 ? (k - 0.75) * 2 : 0), u < 1 ? wp.y : 0, wp.z); m.root.rotation.set(-0.5 * arc(u), -Math.PI / 2, 0); limbs(m, -2.7 + Math.sin(t * 16) * 0.3, -2.7 - Math.sin(t * 16) * 0.3, u < 1 ? -1.3 : 0, u < 1 ? -1.3 : 0); }, () => show(slider.root, 0))) audio.play('ap_whee', stairs.n.position); else { stairs.up = 1; audio.play('ap_boing', stairs.n.position); } }
  function fizz() { tanker.fizz = 2.2; audio.play('ap_fizz', tanker.n.position); }
  function dance() { marshal.dance = 3; audio.play('ap_paddle', marshal.root.position); burst(8, marshal.root.position.x, 1.6, marshal.root.position.z, PARTY, { speed: 1.5, up: 2.5, size: 0.1, life: 0.9 }); }
  function wheelie(g) { if (g.st === 'home') g.wheelie = 1.4; else g.p && (g.p.hop = g.p.hop || 1.1); audio.play('ap_vroom', g.n.position); }
  function lights() { wave = 2.6; audio.play('ap_lights', null); }
  function cars(p) { audio.play('ap_cars', p); burst(12, p.x, 1.1, p.z, ['#ffc93c', '#ffffff', '#ff944d'], { j: 5, speed: 0.6, up: 3, size: 0.12, life: 0.8, g: 5 }); }
  function loopy() { if (bip.aero < 0) bip.aero = 0; audio.play('ap_loop', bip.n.position); }
  bal.n.scale.setScalar(1.3);
  function lunch() { bal.up = 4; audio.play('ap_burner', bal.n.position); buns.forEach((o, i) => { if (!o.on) Object.assign(o, { on: true, x: bal.n.position.x + rnd(1.6), y: bal.n.position.y - 0.8 - i * 0.7, z: bal.n.position.z + rnd(1.4), age: -i * 0.25, ph: i * 1.7, gy: landY(bal.n.position.x, bal.n.position.z) }); }); say(['SANDWICH?', 'IS THIS SPAIN?', 'WHICH WAY IS UP?'][peeksB++ % 3], bal.gran.root, 1.6); }
  let peeksB = 0;
  function spin() { dog.spin = 1.5; audio.play('ap_woof', dog.n.position); }
  function dig(x, z, big = 1) { // a rabbit in goggles, wherever there is grass
    if (z > 4.9 && z < 9.4) { z = 7.5; x = Math.max(-13, Math.min(14, x)); } else if (z >= 9.4 && z < 15) z = 15; const y = landY(x, z); audio.play('ap_pop', { x, y, z });
    if (!idle.play('rabbit', 3.2, (k, t) => { show(rabbit, big * smoothstep(0, 0.06, k) * (1 - smoothstep(0.95, 1, k))); rabbit.up.position.y = -1.5 + 1.5 * hold2(k); rabbit.rotation.y = Math.atan2(camera.position.x - x, camera.position.z - z) + Math.sin(t * 2) * 0.4; rabbit.paw.rotation.set(0, 0, 2.5 + Math.sin(t * 12) * 0.4); rabbit.ear.forEach((e, i) => { e.rotation.z = Math.sin(t * 5 + i) * 0.15; }); }, () => { show(rabbit, 0); })) return; rabbit.position.set(x, y + 0.02, z); burst(12, x, y + 0.2, z, ['#8a5a34', '#6f4526', '#7cc04e'], { speed: 1.8, up: 3.4, size: 0.12, life: 0.8 });
  }

  const at = (x, y, z) => () => wp.set(x, y, z), of = (n, y = 0) => () => spot(n, 0, y, 0);
  const TARGETS = [
    ...planes.flatMap((p) => [[-1.6, 1.25], [0.4, 1.25], [2.2, 1.2]].map(([z, r]) => ({ n: 'ap_plane' + p.i, at: () => spot(p.body, 0, p.k.y + 0.2, z), r, on: () => !p.gone, go: () => planeTap(p) }))),
    { n: 'ap_tower', at: at(TOWER.x, TOWER.y + 1.6, TOWER.z), r: 3.1, go: shout }, { n: 'ap_tower', at: at(TOWER.x, 5.6, TOWER.z), r: 1.7, go: shout }, { n: 'ap_tower', at: at(TOWER.x, 2.0, TOWER.z), r: 2, go: shout },
    { n: 'ap_train', at: of(train.cars[0].n, 0.7), r: 0.95, go: honk }, { n: 'ap_train', at: of(train.cars[1].n, 0.7), r: 0.9, go: honk }, { n: 'ap_train', at: of(train.cars[2].n, 0.7), r: 0.9, go: honk },
    { n: 'ap_belt', at: at(BELT.x - 1.7, 0.7, BELT.z), r: 1.6, go: chase }, { n: 'ap_belt', at: at(BELT.x + 1.7, 0.7, BELT.z), r: 1.6, go: chase }, { n: 'ap_belt', at: at(BELT.x, 1.6, BELT.z - 2), r: 1.6, go: chase },
    { n: 'ap_tanker', at: of(tanker.n, 1), r: 1.45, go: fizz }, { n: 'ap_stairs', at: () => spot(stairs.n, 0, 1.2, 0.6), r: 1.15, go: slide }, { n: 'ap_marshal', at: of(marshal.root, 0.8), r: 0.85, go: dance },
    ...tugs.map((g) => ({ n: 'ap_tug', at: of(g.n, 0.5), r: 0.85, go: () => wheelie(g) })),
    { n: 'ap_fire', at: of(fire.n, 0.9), r: 1.6, go: () => salute(null, true) }, { n: 'ap_fire', at: of(hoser.root, 0.8), r: 0.7, go: () => salute(null, true) }, { n: 'ap_heli', at: of(heli.n, 1.1), r: 1.7, go: () => flyHeli() }, { n: 'ap_biplane', at: of(bip.n, 0.9), r: 2.1, go: loopy },
    { n: 'ap_balloon', at: of(bal.n, 4.4), r: 3.5, go: lunch }, { n: 'ap_balloon', at: of(bal.n, 0.6), r: 1.5, go: lunch }, { n: 'ap_hangar', at: at(HANGAR.x + 0.9, 2.2, HANGAR.z + 1.3), r: 3.6, go: peek }, { n: 'ap_hangar', at: at(HANGAR.x - 1.2, 2.0, HANGAR.z - 1.7), r: 3.6, go: peek },
    { n: 'ap_sock', at: () => spot(sockLinks[1]), r: 1.2, go: sockPop }, { n: 'ap_sock', at: () => spot(sockLinks[3]), r: 1.2, go: sockPop }, { n: 'ap_sock', at: at(SOCK.x, 1.6, SOCK.z), r: 0.8, go: sockPop },
    ...sheep.map((s) => ({ n: 'ap_sheep', at: of(s.n, 0.6), r: 0.8, go: baa })), { n: 'ap_dog', at: of(dog.n, 0.5), r: 0.75, go: spin }, { n: 'ap_spotters', at: at(SPOT.x, 0.6, SPOT.z), r: 1.7, go: airshow }, ...darts.map((d) => ({ n: 'ap_spotters', at: of(d.n), r: 1.6, on: () => SHOW.on, go: cheer })),
    { n: 'ap_board', at: at(3, TH + 3, TZ - 0.3), r: 1.9, go: boardTick }, { n: 'ap_board', at: at(6.6, TH + 3, TZ - 0.3), r: 1.9, go: boardTick },
    ...Array.from({ length: 9 }, (_, i) => ({ n: 'ap_terminal', at: at(TX0 + 1.4 + i * 2.9, 2.4, (TZ + TB) / 2 + 0.6), r: 2.5, go: flapRoof })),
    ...CL.map((c) => ({ n: 'ap_cloud', at: () => wp.set(c.x, c.y, c.z).applyMatrix4(clouds.matrixWorld), r: c.r, go: weather })), { n: 'ap_cloud', at: () => wp.copy(grump.position), r: 3.6, go: weather }, { n: 'ap_cloud', at: () => wp.copy(storm.mesh.position), r: 12, on: () => storm.k > 0.5, go: weather },
  ];
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), toC = V();
  function tap(px, py) {
    const rc = ctx.renderer.domElement.getBoundingClientRect(); ndc.set(((px - rc.left) / rc.width) * 2 - 1, -((py - rc.top) / rc.height) * 2 + 1); ray.setFromCamera(ndc, camera); const o = ray.ray.origin, d = ray.ray.direction; ctx.touched();
    if (sunDisc && sunDisc.visible && ray.intersectObject(sunDisc, false).length) { cycleTime(); return 'sun'; }
    let best = null, bestD = 1e9, near = null, nearD = 1e9; const perPx = (2 * Math.tan((camera.fov * Math.PI) / 360)) / rc.height;
    for (const g of TARGETS) { if (g.on && !g.on()) continue; toC.copy(g.at()).sub(o); const along = toC.dot(d); if (along < 0) continue; const off = Math.sqrt(Math.max(0, toC.lengthSq() - along * along)); if (off < g.r) { const h = along - Math.sqrt(g.r * g.r - off * off); if (h < bestD) { bestD = h; best = g; } } else { const px2 = (off - g.r) / (along * perPx); if (px2 < 26 && px2 < nearD) { nearD = px2; near = g; } } }
    const k = d.y < -1e-4 ? -o.y / d.y : 1e9, gx = o.x + d.x * k, gz = o.z + d.z * k; const pickd = best && bestD < k + 6 ? best : near && nearD < 26 ? near : null; if (pickd) { pickd.go(); return pickd.n; }
    if (Math.abs(gz - R) < 2.6 && gx > -38 && gx < 40) { lights(); return 'ap_runway'; } if (gx > -17 && gx < 13 && gz > -27.5 && gz < -18.2) { cars(wp.set(gx, 0.5, gz)); return 'ap_cars'; }
    const tarmac = (gx > -28 && gx < 21.6 && gz > -18 && gz < 5.2) || Math.hypot(gx - PAD.x, gz - PAD.z) < 3.3; if (tarmac) { lights(); return 'ap_runway'; } if (Math.hypot(gx, gz) < 60) { dig(gx, gz); return 'ap_grass'; }
    for (let s = 20; s < 150; s += 0.7) { const x = o.x + d.x * s, y = o.y + d.y * s, z = o.z + d.z * s; if (y < landY(x, z)) { dig(x, z, 1.8); return 'ap_grass'; } } // somewhere up in the hills
    loopy(); return 'ap_biplane'; // open sky
  }

  // ---------------------------------------------------------- lighting, sound beds and the loop
  let frame = 0; const kids = ctx.scene.children, sky = kids.find((o) => o.material && o.material.uniforms && o.material.uniforms.uTop), sunL = kids.find((o) => o.isDirectionalLight), hemiL = kids.find((o) => o.isHemisphereLight);
  const SC = sunL && sunL.shadow.camera, oldShadow = SC && [SC.left, SC.right, SC.top, SC.bottom]; if (SC) { Object.assign(SC, { left: -31, right: 31, top: 25, bottom: -25 }); SC.updateProjectionMatrix(); }
  const stormTop = C('#000000'), stormHor = C('#000000');
  function onLighting(cur) {
    lampK = cur.nums.lamp; const k = smoothstep(0, 1, storm.k), glow = Math.max(lampK, k * 0.6), f = storm.flash * storm.flash * 0.7;
    atlasMat.emissive.setScalar(glow); landMat.emissive.copy(cur.colors.mist); cloudMat.color.copy(cur.colors.cloud).multiplyScalar(1 - k * 0.45); cloudMat.emissive.copy(cur.colors.cloudGlow).multiplyScalar(1 - k * 0.6); stormMat.color.copy(cur.colors.cloud).multiplyScalar(0.62); stormMat.emissive.copy(cur.colors.cloudGlow).multiplyScalar(0.35 + f * 1.6); fxMat.color.copy(cur.colors.fx); boardMat.color.setScalar(0.94); poolMat.opacity = Math.max(0, lampK - 0.25) * 1.2; pools.visible = poolMat.opacity > 0.01;
    if (k > 0.001 || f > 0.001) { // the host sets all of these again every frame, so nothing needs putting back
      const night = 1 - 0.8 * clamp01(cur.nums.stars); stormTop.set('#46566e').multiplyScalar(night); stormHor.set('#93a3b2').multiplyScalar(night); if (sky) { sky.material.uniforms.uTop.value.lerp(stormTop, k * 0.9); sky.material.uniforms.uHorizon.value.lerp(stormHor, k * 0.85).addScalar(f * 0.12); sky.material.uniforms.uGlow.value *= 1 - k; } if (ctx.scene.fog) ctx.scene.fog.color.lerp(stormHor, k * 0.85);
      if (sunL) sunL.intensity *= 1 - 0.62 * k; if (hemiL) hemiL.intensity *= 1 - 0.3 * k + f * 0.8;
    }
  }
  function setBeds() { audio.setBeds(storm.on ? ['ap_rain'] : [ctx.preset() === 'night' ? 'ap_night' : 'ap_day']); }
  function update(dt, t) {
    frame++; sched.update(dt); idle.update(dt); stepStorm(dt, t); for (const p of planes) plan(p, dt, t);
    stepDocks(dt, t); stepTrain(dt, t); stepTanker(dt, t); for (const g of tugs) stepTug(g, dt, t); stepPeople(dt, t); stepMarshal(dt, t); for (const p of planes) posePlane(p, dt, t);
    stepTower(dt, t); stepBelt(dt, t); stepFire(dt, t); stepSock(dt, t); stepFlock(dt, t); stepSpotters(dt, t); stepAir(dt, t); stepShow(dt); stepHangar(); stepLamps(dt, t);
    clouds.rotation.y = t * 0.004; rig.updateMatrixWorld(); push(); stepFx(dt); stepSay(dt);
  }
  rig.updateMatrixWorld(); push();
  return {
    group, presets: PRESETS, camera: { pos: [7, 15.2, 37.5], target: [0.2, 3.7, 0], minDistance: 13, maxDistance: 58, maxPolarAngle: 1.47 }, fog: { near: 90, far: 430, color: 'horizon' }, sounds: SOUNDS, loopNames: ['ap_day', 'ap_night', 'ap_rain'],
    joins: ['ap_plane0', 'ap_plane1', 'ap_plane2', 'ap_plane3', 'ap_tower', 'ap_terminal', 'ap_board', 'ap_train', 'ap_belt', 'ap_tanker', 'ap_stairs', 'ap_marshal', 'ap_tug', 'ap_fire', 'ap_heli', 'ap_biplane', 'ap_balloon', 'ap_hangar', 'ap_sock', 'ap_sheep', 'ap_dog', 'ap_spotters', 'ap_cloud', 'ap_cars', 'ap_runway', 'ap_grass'],
    update, tap, onLighting, onTime: setBeds, busy: () => sched.busy(),
    reset() { storm.on = 0; storm.rainbow = 0; setBeds(); },
    dispose() { if (SC) { [SC.left, SC.right, SC.top, SC.bottom] = oldShadow; SC.updateProjectionMatrix(); } audio.setBeds([]); disposeObject(group); mapA.dispose(); mapE.dispose(); boardTex.dispose(); sayTex.dispose(); for (const m of [landMat, atlasMat, cloudMat, stormMat, balloonMat, glowMat, fxMat, boardMat, rainMat, bowMat, poolMat, depthMat]) m.dispose(); },
    debug: { acts: { plane: (i) => planeTap(planes[i]), shout, honk, chase, fizz, slide, dance, wheelie: (i) => wheelie(tugs[i]), salute: () => salute(null, true), heli: () => flyHeli(), loopy, lunch, peek, sockPop, baa, spin, airshow, boardTick, flapRoof, weather, lights, cars: () => cars(V(0, 0, -21)), dig, stray, rush: () => { flock.wish = 1; } }, planes, held, flock, train, tanker, tugs, stairs, bridges, darts, heli, bip, bal, sheep, dog, storm, camera: 0, marshal, trav, landings: () => landings, TARGETS, queue: () => queueOn, SHOW, run, slider },
  };
}

// ---------------------------------------------------------------- sounds, all synthesised, all our own
const N = (n) => 440 * Math.pow(2, (n - 69) / 12);
const many = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
const reed = (s, at, n, dur, vol = 0.4, type = 'square', low = 1700) => s.tone({ at, dur, type, f: N(n), low, vol, env: [[0.02, 1], [dur * 0.6, 0.7], [dur, 0]] });
const ping = (s, at, n, vol = 0.4, dur = 0.8) => { s.tone({ at, dur, f: N(n), vol, attack: 0.002 }); s.tone({ at, dur: dur * 0.5, f: N(n) * 2.76, vol: vol * 0.3, attack: 0.002 }); };
const oom = (s, at, n, vol = 0.6) => s.tone({ at, dur: 0.24, type: 'triangle', f: [[0, N(n) * 1.05], [0.05, N(n)]], vol });
const SOUNDS = {
  ap_screech: [0.7, 0.3, 0.06, (s) => { [0, 0.09].forEach((at) => { s.noise({ at, dur: 0.3, f: [[0, 2100], [0.28, 900]], q: 5, vol: 0.7, attack: 0.01 }); s.tone({ at, dur: 0.18, type: 'triangle', f: [[0, 980], [0.17, 520]], vol: 0.25 }); }); }],
  ap_flyin: [9.5, 0.2, 0.05, (s) => { s.noise({ dur: 9.4, f: [[0, 260], [6, 620], [9.3, 220]], q: 0.8, vol: 0.9, env: [[5.5, 0.9], [7, 1], [9.4, 0]] }); s.tone({ dur: 9.4, type: 'triangle', f: [[0, 310], [6, 330], [9.3, 170]], vol: 0.16, env: [[5.5, 1], [9.3, 0]] }); }],
  ap_takeoff: [6.5, 0.32, 0.05, (s) => { s.noise({ dur: 6.4, f: [[0, 180], [2.4, 800], [6.3, 260]], q: 0.6, vol: 1, env: [[1.6, 0.8], [3, 1], [6.4, 0]] }); s.tone({ dur: 6.4, type: 'triangle', f: [[0, 130], [2.4, 400], [6.3, 260]], vol: 0.25, env: [[2, 1], [6.3, 0]] }); }],
  ap_ding: [1.6, 0.3, 0, (s) => { ping(s, 0, 79, 0.5, 1); ping(s, 0.28, 74, 0.5, 1.2); }],
  ap_beep: [2.6, 0.14, 0, (s) => many(4, (i) => s.tone({ at: i * 0.62, dur: 0.26, f: 880, vol: 0.6, env: [[0.02, 1], [0.22, 1], [0.26, 0]] }))],
  ap_thump: [0.4, 0.4, 0.1, (s) => { s.tone({ dur: 0.2, f: [[0, 180], [0.18, 70]], vol: 0.9 }); s.noise({ dur: 0.12, f: 700, vol: 0.4 }); }],
  ap_toot0: [1.5, 0.5, 0.02, (s) => { [0, 0.16, 0.3].forEach((at, i) => s.noise({ at, dur: 0.22, f: [[0, 700 + i * 200], [0.2, 2200 + i * 300]], q: 5, vol: 0.7, attack: 0.05 })); [67, 72, 76].forEach((n, i) => reed(s, 0.5 + i * 0.13, n, 0.3, 0.35)); }],
  ap_toot1: [1.3, 0.5, 0.02, (s) => { reed(s, 0, 60, 0.22, 0.5, 'sawtooth'); reed(s, 0.24, 66, 0.22, 0.5, 'square'); reed(s, 0.5, 63, 0.5, 0.5, 'triangle', 3000); }],
  ap_toot2: [2.2, 0.55, 0.02, (s) => s.tone({ dur: 2.1, type: 'sawtooth', f: [[0, 95], [0.6, 150], [1.4, 130], [2, 80]], low: 700, vib: [5, 5], env: [[0.3, 0.9], [1.4, 0.8], [2.1, 0]] })],
  ap_toot3: [2.0, 0.42, 0, (s) => { s.tone({ dur: 1.8, f: [[0, 700], [0.7, 1850], [1.3, 1900], [1.75, 900]], vib: [9, 22], env: [[0.3, 0.4], [0.9, 0.8], [1.8, 0]] }); s.noise({ dur: 1.8, type: 'highpass', f: 3200, vol: 0.35, env: [[0.4, 0.8], [1.8, 0]] }); }],
  ap_tower: [1.5, 0.45, 0.06, (s) => { s.noise({ dur: 0.12, f: 1800, q: 2, vol: 0.5 }); [210, 260, 190, 320, 240].forEach((f, i) => s.tone({ at: 0.12 + i * 0.2, dur: 0.18, type: 'sawtooth', f: [[0, f], [0.08, f * 1.4], [0.17, f * 0.9]], low: 1500, vol: 0.6, env: [[0.03, 1], [0.13, 0.8], [0.18, 0]] })); s.noise({ at: 1.2, dur: 0.15, f: 1800, q: 2, vol: 0.4 }); }],
  ap_roof: [3.4, 0.45, 0, (s) => { many(11, (i) => s.noise({ at: 0.15 + i * 0.25, dur: 0.24, f: [[0, 300], [0.12, 850], [0.23, 300]], q: 0.9, vol: 0.8, attack: 0.08 })); s.tone({ at: 0.1, dur: 2.9, type: 'triangle', f: [[0, 180], [1.4, 420], [2.9, 170]], vib: [4, 14], vol: 0.3, env: [[0.4, 1], [2.3, 0.8], [2.9, 0]] }); }],
  ap_flap: [1.0, 0.3, 0.05, (s) => many(22, (i) => s.noise({ at: i * 0.04, dur: 0.03, f: 1700 + (i % 4) * 400, q: 2.5, vol: 0.7, attack: 0.001 }))],
  ap_honk: [1.6, 0.5, 0.03, (s) => { [[0, 330], [0.22, 262], [0.44, 392]].forEach(([at, f]) => s.tone({ at, dur: 0.18, type: 'square', f, low: 1500, vol: 0.45, env: [[0.02, 1], [0.15, 0.9], [0.18, 0]] })); many(6, (i) => s.tone({ at: 0.75 + i * 0.11, dur: 0.14, f: [[0, 260 + i * 50], [0.12, 130 + i * 20]], vol: 0.6 })); }],
  ap_boing: [1.1, 0.45, 0.06, (s) => { s.tone({ dur: 0.7, type: 'triangle', f: [[0, 160], [0.1, 420], [0.65, 190]], vib: [15, 45], vol: 0.7 }); many(8, (i) => s.noise({ at: 0.35 + i * 0.08, dur: 0.04, f: 1300 + (i % 2) * 500, q: 3, vol: 0.4 })); }],
  ap_fizz: [2.4, 0.4, 0.03, (s) => { s.tone({ dur: 0.12, f: [[0, 320], [0.1, 1100]], vol: 0.9 }); s.noise({ at: 0.1, dur: 2.2, type: 'highpass', f: 4200, vol: 0.5, env: [[0.1, 1], [1.1, 0.6], [2.2, 0]], flutter: [23, 0.3] }); many(18, (i, r) => s.tone({ at: 0.2 + r * 1.8, dur: 0.06, f: [[0, 700 + r * 900], [0.05, 1500 + r * 900]], vol: 0.2 })); }],
  ap_whee: [1.7, 0.4, 0.05, (s) => { s.tone({ at: 0.2, dur: 1.0, type: 'triangle', f: [[0, 520], [0.35, 1180], [0.95, 640]], vib: [8, 25], env: [[0.1, 0.9], [0.8, 0.8], [1, 0]] }); s.tone({ at: 1.25, dur: 0.18, f: [[0, 200], [0.16, 80]], vol: 0.9 }); }],
  ap_paddle: [2.8, 0.4, 0, (s) => [72, 74, 72, 79, 77, 74, 70, 72].forEach((n, i) => { reed(s, i * 0.3, n, 0.22, 0.35); oom(s, i * 0.3, i % 2 ? 53 : 46); })],
  ap_spray: [5.0, 0.26, 0.04, (s) => s.noise({ dur: 4.9, f: [[0, 900], [0.5, 2600], [4.8, 1500]], q: 0.6, vol: 1, env: [[0.4, 1], [4, 0.85], [4.9, 0]], flutter: [7, 0.15] })],
  ap_nee: [1.6, 0.35, 0, (s) => many(4, (i) => s.tone({ at: i * 0.36, dur: 0.33, type: 'square', f: i % 2 ? 494 : 659, low: 1400, vol: 0.5, env: [[0.03, 1], [0.28, 0.9], [0.33, 0]] }))],
  ap_heli: [14, 0.24, 0, (s) => s.noise({ dur: 13.9, f: [[0, 150], [3, 320], [10, 300], [13.8, 140]], q: 1, vol: 1, env: [[2, 0.9], [5, 0.6], [10, 0.8], [13.9, 0]], flutter: [12, 0.85] })],
  ap_loop: [4.6, 0.45, 0, (s) => { s.tone({ dur: 4.5, type: 'sawtooth', f: [[0, 105], [0.8, 85], [1.7, 190], [2.6, 120], [3.6, 165], [4.4, 100]], low: 800, vib: [21, 7], vol: 0.6, env: [[0.2, 1], [3.8, 0.8], [4.5, 0]] }); [65, 69, 72, 77, 81].forEach((n, i) => ping(s, 2.7 + i * 0.1, n, 0.25, 0.6)); }],
  ap_burner: [2.6, 0.5, 0.03, (s) => { s.noise({ dur: 1.7, f: [[0, 400], [0.2, 900], [1.6, 500]], q: 0.5, vol: 1, env: [[0.08, 1], [1.2, 0.9], [1.7, 0]], flutter: [27, 0.3] }); [76, 72, 79].forEach((n, i) => ping(s, 1.7 + i * 0.15, n, 0.3, 0.5)); }],
  ap_door: [1.5, 0.35, 0.03, (s) => { s.noise({ dur: 1.3, f: [[0, 220], [1.2, 420]], q: 1.4, vol: 1, env: [[0.1, 1], [1.1, 0.8], [1.3, 0]], flutter: [14, 0.6] }); s.tone({ at: 1.2, dur: 0.2, f: [[0, 140], [0.18, 60]], vol: 0.8 }); }],
  ap_quack: [2.2, 0.55, 0.03, (s) => [[0, 300], [0.42, 280], [1.0, 340], [1.25, 330], [1.5, 260]].forEach(([at, f]) => { s.tone({ at, dur: 0.24, type: 'sawtooth', f: [[0, f * 1.2], [0.07, f * 1.35], [0.23, f * 0.85]], low: 1900, vol: 0.6, env: [[0.02, 1], [0.15, 0.8], [0.24, 0]] }); s.noise({ at, dur: 0.18, f: 1100, q: 3, vol: 0.35 }); })],
  ap_whoosh: [3.2, 0.42, 0.04, (s) => { s.noise({ dur: 3, f: [[0, 400], [1.2, 2100], [2.9, 600]], q: 0.8, vol: 0.9, env: [[0.9, 1], [3, 0]] }); s.tone({ at: 0.3, dur: 2.2, f: [[0, 500], [1.1, 1250], [2.1, 1900]], vol: 0.2, env: [[0.6, 1], [2.2, 0]] }); }],
  ap_disco: [9.2, 0.42, 0, (s) => { for (let b = 0; b < 18; b++) { const at = b * 0.5; s.tone({ at, dur: 0.18, f: [[0, 135], [0.15, 45]], vol: 0.9 }); s.noise({ at: at + 0.25, dur: 0.07, type: 'highpass', f: 6000, vol: 0.3 }); const r = [45, 45, 50, 52][(b >> 2) % 4]; [0, 0.25].forEach((q, k) => reed(s, at + q, r + (k ? 12 : 0), 0.18, 0.4, 'sawtooth', 700)); } [69, null, 72, 76, null, 74, 72, null, 69, 67, null, 69, 74, null, 76, 79, 81, null, 79, 76, null, 74, 76, null, 72, 69, null, 67, 69, null, null, 69].forEach((n, i) => { if (n) reed(s, i * 0.25 + 0.5, n, 0.2, 0.24, 'square', 2400); }); }],
  ap_sock: [1.4, 0.45, 0.05, (s) => { s.noise({ dur: 0.9, f: [[0, 300], [0.4, 1300], [0.85, 400]], q: 0.8, vol: 0.9, attack: 0.15 }); many(7, (i) => s.tone({ at: 0.35 + i * 0.09, dur: 0.1, f: [[0, 240 + i * 60], [0.08, 480 + i * 80]], vol: 0.5 })); }],
  ap_baa: [1.7, 0.4, 0.08, (s) => [[0, 330], [0.55, 250], [0.95, 390]].forEach(([at, f]) => s.tone({ at, dur: 0.6, type: 'sawtooth', f: [[0, f], [0.15, f * 1.12], [0.58, f * 0.85]], low: 1500, vib: [13, 26], vol: 0.45, env: [[0.06, 1], [0.4, 0.8], [0.6, 0]] }))],
  ap_woof: [0.9, 0.45, 0.06, (s) => [0, 0.24, 0.55].forEach((at) => { s.tone({ at, dur: 0.15, type: 'sawtooth', f: [[0, 260], [0.04, 440], [0.14, 190]], low: 1400, vol: 0.8 }); s.noise({ at, dur: 0.08, f: 900, vol: 0.4 }); })],
  ap_show: [20.5, 0.5, 0, (s) => { // a bright little march in F, and the team going over
    const T = 0.24, tune = [65, 65, 69, 72, null, 70, 69, 67, 69, null, 65, 62, 65, null, null, 60, 65, 65, 69, 74, null, 72, 70, 69, 67, null, 70, 69, 67, null, null, 60, 67, 67, 70, 74, null, 72, 70, 67, 72, null, 69, 65, 69, null, null, 72, 74, null, 72, 70, 69, null, 67, 65, 72, 70, 67, 64, 65, null, 77, null];
    tune.forEach((n, i) => { if (n) { reed(s, 0.6 + i * T, n + 5, T * 1.25, 0.34, 'square', 2300); reed(s, 0.6 + i * T, n - 7, T * 1.25, 0.16, 'sawtooth', 1200); } if (i % 2 === 0) oom(s, 0.6 + i * T, [46, 41, 46, 53, 48, 43, 48, 41][(i >> 3) % 8] + (i % 4 ? 7 : 0), 0.55); else s.noise({ at: 0.6 + i * T, dur: 0.06, f: 3200, q: 0.8, vol: 0.2 }); });
    [2.2, 8.6, 15.2].forEach((at) => s.noise({ at, dur: 3, f: [[0, 400], [1.3, 1500], [2.9, 300]], q: 0.7, vol: 0.55, env: [[1.3, 1], [3, 0]] })); [77, 81, 84, 89].forEach((n, i) => ping(s, 17.6 + i * 0.13, n, 0.35, 1.6)); s.tone({ at: 17.5, dur: 1.1, f: [[0, 120], [1, 45]], vol: 0.7 });
  }],
  ap_gust: [4, 0.35, 0.03, (s) => { s.noise({ dur: 3.9, f: [[0, 250], [1.6, 900], [3.8, 300]], q: 1.2, vol: 0.9, env: [[1.5, 1], [3.9, 0]] }); s.tone({ at: 0.8, dur: 2.4, type: 'triangle', f: [[0, 62], [2.3, 40]], vib: [7, 7], vol: 0.5, env: [[0.5, 1], [2.4, 0]] }); }],
  ap_thunder: [4, 0.38, 0.08, (s) => { s.noise({ dur: 3.8, type: 'lowpass', f: [[0, 420], [0.7, 190], [3.7, 80]], vol: 1, env: [[0.12, 0.9], [0.5, 0.5], [0.9, 0.8], [1.8, 0.35], [2.3, 0.5], [3.8, 0]] }); }],
  ap_rainbow: [4.2, 0.4, 0, (s) => [60, 64, 67, 71, 74, 76, 79, 83, 86].forEach((n, i) => ping(s, i * 0.17, n, 0.32, 1.9))],
  ap_pop: [1.2, 0.45, 0.06, (s) => { s.tone({ dur: 0.14, f: [[0, 240], [0.12, 900]], vol: 0.9 }); s.noise({ dur: 0.2, f: 900, vol: 0.4 }); [0.4, 0.55, 0.78].forEach((at, i) => s.tone({ at, dur: 0.11, f: [[0, 1300 + i * 150], [0.1, 1800 + i * 150]], vol: 0.35 })); }],
  ap_lights: [2.2, 0.32, 0, (s) => [65, 69, 72, 76, 77, 81, 84, 88, 89].forEach((n, i) => ping(s, i * 0.14, n, 0.4, 0.8))],
  ap_cars: [1.9, 0.3, 0.02, (s) => { many(5, (i) => { s.tone({ at: i * 0.36, dur: 0.2, type: 'square', f: 523, low: 1500, vol: 0.4, env: [[0.02, 1], [0.2, 0]] }); s.tone({ at: i * 0.36 + 0.18, dur: 0.16, type: 'square', f: 392, low: 1300, vol: 0.4, env: [[0.02, 1], [0.16, 0]] }); }); s.tone({ at: 0.5, dur: 0.4, type: 'sawtooth', f: 233, low: 900, vol: 0.4 }); }],
  ap_vroom: [1.4, 0.4, 0.05, (s) => { s.tone({ dur: 1.3, type: 'sawtooth', f: [[0, 60], [0.5, 170], [0.7, 120], [1.25, 65]], low: 700, vib: [24, 12], vol: 0.8, env: [[0.1, 1], [0.8, 0.8], [1.3, 0]] }); s.noise({ dur: 0.8, f: 380, vol: 0.4, attack: 0.1 }); }],
  ap_day: [12, 0.07, 0, (s) => { s.noise({ dur: 12, type: 'lowpass', f: 320, vol: 0.6, env: [[0, 1], [12, 1]] }); [1.2, 5.4, 8.6].forEach((at) => many(7, (i, r) => s.tone({ at: at + i * 0.13, dur: 0.1, f: [[0, 2500 + r * 900], [0.09, 3100 + r * 700]], vol: 0.13 }))); }],
  ap_night: [9, 0.06, 0, (s) => { s.noise({ dur: 9, type: 'lowpass', f: 240, vol: 0.45, env: [[0, 1], [9, 1]] }); for (let at = 0.3; at < 7.8; at += 1.1) many(3, (i) => s.tone({ at: at + i * 0.07, dur: 0.05, f: 3900, vol: 0.28 })); }],
  ap_rain: [9, 0.13, 0, (s) => { s.noise({ dur: 9, type: 'highpass', f: 2400, vol: 0.4, env: [[0, 1], [9, 1]] }); s.noise({ dur: 9, f: 700, q: 0.5, vol: 0.35, env: [[0, 1], [9, 1]] }); many(60, (i, r) => s.tone({ at: r * 8.8, dur: 0.03, f: 1200 + Math.random() * 2000, vol: 0.12, attack: 0.001 })); }],
};
