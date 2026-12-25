// The toy room: a child's attic bedroom seen from toy height. You are on the rug. A wooden train
// runs its loop through a book and over a block bridge, tin robots march about, and the furniture
// looms all round, standing further out than the camera ever goes, so nothing blocks a full spin.
// A cat the size of a bus wanders the lane outside the track. When it is dark and the cat is asleep,
// the toys come out to play. Every toy here is our own design. Follows the SCENE_API contract.
//
// Built for a weak GPU. Everything still is merged. Everything that bends or moves is posed by makePuppet():
// many parts, one draw call, and only the toys that moved are sent to the GPU again.
//
// Extra preset keys: `gain`/`tint` (how the toys are lit), `beam` (sun patches on the rug), `lamp` (lamp pool),
// `dark` (0 day .. 1 night: glow stars, lanterns, projector), `sticker` (glow star colour).
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh, box,
  cone, mergeGeometries, makeParticles, makeScheduler, disposeObject, hold, clamp01, TAU, TINY,
} from '../kit.js';

const DEG = Math.PI / 180;
const PRESETS = {
  day: { top: '#3d92de', horizon: '#c4e4f6', el: 47, az: 20, sun: '#ffeccb', sunI: 1.75, disc: '#fff7db',
    hemiSky: '#eef1ff', hemiGround: '#d0ae90', hemiI: 1.35, stars: 0, glow: 0.25,
    gain: 1, tint: '#ffffff', beam: 1, dusk: 0, lamp: 0, dark: 0, sticker: '#dfe6c0' },
  sunset: { top: '#5a4a9a', horizon: '#ff9a5c', el: 19, discEl: 3.6, az: -118, sun: '#ffa85c', sunI: 2.5, disc: '#ffe39a',
    hemiSky: '#ffd0b0', hemiGround: '#b47a80', hemiI: 1.9, stars: 0.1, glow: 0.85,
    gain: 1.12, tint: '#fff2e0', beam: 0, dusk: 1, lamp: 0.25, dark: 0.15, sticker: '#e8e4a8' },
  night: { top: '#070d33', horizon: '#26387c', el: 42, discEl: 30, az: -100, sun: '#ffb566', sunI: 1.75, disc: '#f1f4ff',
    hemiSky: '#7a80d2', hemiGround: '#7a5676', hemiI: 1.85, stars: 1, glow: 0.05, discShow: 0,
    gain: 1.3, tint: '#fff0e2', beam: 0, dusk: 0, lamp: 1, dark: 1, sticker: '#dcff8e' },
};

// Layout is written as seen from the home camera: r = to the right, d = away from it. P() is the same by angle:
// 0 = right, 90 = far side, 180 = left, 270 = nearest the camera.
const FACE = Math.PI / 4; // yaw that turns a model's +z to the home camera
const V = (r, d) => [(r - d) * Math.SQRT1_2, (-r - d) * Math.SQRT1_2];
const P = (deg, R) => V(Math.cos(deg * DEG) * R, Math.sin(deg * DEG) * R);
const inward = ([x, z]) => Math.atan2(-x, -z); // yaw that faces the middle of the rug

// The room. Everything taller than a slipper stands outside the camera's longest orbit (36).
const X = 46, Z0 = -60, Z1 = 48, KNEE = 15, TOP = 44, FLOOR = -0.3, SLOPE = 1.28;
const RUG = 29, LANE = 18.1;
const WIN = { x: -21, sill: 8, spring: 17, r: 13 };
const BED = { x: -2, z: -37, top: 14 };

const HOUSE = V(-5, 5.6), RUN = V(7.3, 3.8), TOPSPOT = V(0.2, 2.4), JACK = V(6.1, -0.6), BLOCKS = V(-6.3, -2.6), XYLO = V(-0.7, -6.8);
const CUSHION = P(77, 22.8), TEA = P(130, 24.8), PAPER = V(8, -4.3), RAMP = P(40, 23.2), SNAIL = P(96, 23.8), PROJ = P(150, 23.6);
const CUPS = P(203, 23.2), BALLS = [0, 6, 12].map((a) => P(a, 23.6)), SLIPPERS = P(250, 25), STORY = P(300, 24.5), BASKET = P(330, 25);

const RAINBOW = ['#e8453c', '#f58a2c', '#f7c832', '#62b84a', '#2fa8a0', '#3f7fd6', '#7a56c8', '#e0589c'];
const CREAM = '#f6ead0', WOOD = '#d9a766', WOOD2 = '#c48e4e', DARK = '#2b2638', RED = '#d9493f', TEAL = '#2f9c98', GOLD = '#f0b83a', NAVY = '#34507f';

// ------------------------------------------------------------------ geometry builders
const ball = (color, r, x, y, z, detail = r < 0.36 ? 0 : 1) => prep(new THREE.IcosahedronGeometry(r, detail), C(color)).translate(x, y, z);
const egg = (color, sx, sy, sz, x, y, z, detail = Math.max(sx, sy, sz) < 0.4 ? 0 : 1) => prep(new THREE.IcosahedronGeometry(1, detail), C(color)).scale(sx, sy, sz).translate(x, y, z);
const cyl = (color, r1, r0, h, seg, x = 0, y = 0, z = 0) => prep(new THREE.CylinderGeometry(r1, r0, h, seg), C(color)).translate(x, y, z);
const lathe = (color, pts, seg = 10) => prep(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), seg), C(color));
const turn = (g, rx = 0, ry = 0, rz = 0) => { if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz); return g; };
const disc = (color, r, seg, x, y, z) => prep(new THREE.CircleGeometry(r, seg), C(color)).translate(x, y, z); // faces +z
const card = (color, w, h, x, y, z) => prep(new THREE.PlaneGeometry(w, h), C(color)).translate(x, y, z);
const wheel = (color, r, w, x, y, z, hub = CREAM) => mergeGeometries([cyl(color, r, r, w, 8).rotateZ(Math.PI / 2).translate(x, y, z), cyl(hub, r * 0.45, r * 0.45, w + 0.06, 5).rotateZ(Math.PI / 2).translate(x, y, z)]);

function sink() { // collects triangles and quads, each in one colour
  const pos = [], col = [];
  const tri = (a, b, c, k) => { pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); for (let i = 0; i < 3; i++) col.push(k.r, k.g, k.b); };
  const quad = (a, b, c, d, k) => { tri(a, b, c, k); tri(a, c, d, k); };
  return { tri, quad, done() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  } };
}
// A body swept along z through ellipses [z, half width, half height, centre y]. fn(centroid) -> colour
function loft(rings, sides, fn) {
  const q = sink(), white = C('#ffffff');
  const pt = ([z, rx, ry, cy], j) => { const a = ((j + 0.5) / sides) * TAU; return [Math.cos(a) * rx, cy + Math.sin(a) * ry, z]; };
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < sides; j++) q.quad(pt(rings[i], j), pt(rings[i], j + 1), pt(rings[i + 1], j + 1), pt(rings[i + 1], j), white);
  for (const [i, flip] of [[0, true], [rings.length - 1, false]]) {
    const c = [0, rings[i][3], rings[i][0]];
    for (let j = 0; j < sides; j++) { const a = pt(rings[i], j), b = pt(rings[i], j + 1); if (flip) q.tri(c, b, a, white); else q.tri(c, a, b, white); }
  }
  // the sweep above winds inside out when z runs upwards: turn it round
  const g = q.done(), p = g.attributes.position, s = rings[1][0] > rings[0][0] ? 1 : -1;
  if (s < 0) for (let i = 0; i < p.count; i += 3) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); p.setXYZ(i, p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)); p.setXYZ(i + 1, x, y, z); }
  g.computeVertexNormals();
  return typeof fn === 'function' ? paint(g, fn) : paint(g, () => C(fn));
}
// Letters as straight strokes on a 2 x 4 grid
const LETTERS = {
  P: [[0, 0, 0, 4], [0, 4, 2, 4], [2, 4, 2, 2], [2, 2, 0, 2]], L: [[0, 4, 0, 0], [0, 0, 2, 0]], A: [[0, 0, 1, 4], [1, 4, 2, 0], [0.4, 1.5, 1.6, 1.5]],
  Y: [[0, 4, 1, 2], [2, 4, 1, 2], [1, 2, 1, 0]], F: [[0, 0, 0, 4], [0, 4, 2, 4], [0, 2.1, 1.6, 2.1]], U: [[0, 4, 0, 0], [0, 0, 2, 0], [2, 0, 2, 4]],
  N: [[0, 0, 0, 4], [0, 4, 2, 0], [2, 0, 2, 4]], H: [[0, 0, 0, 4], [2, 0, 2, 4], [0, 2, 2, 2]], I: [[1, 0, 1, 4], [0.3, 0, 1.7, 0], [0.3, 4, 1.7, 4]],
};
function letter(ch, color, size, z) {
  const q = sink(), k = C(color), s = size / 4, w = 0.36;
  for (const [x0, y0, x1, y1] of LETTERS[ch]) {
    const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy), ux = (dx / l) * w, uy = (dy / l) * w;
    const f = (x, y) => [(x - 1) * s * 1.15, (y - 2) * s, z];
    q.quad(f(x0 - ux + uy, y0 - uy - ux), f(x1 + ux + uy, y1 + uy - ux), f(x1 + ux - uy, y1 + uy + ux), f(x0 - ux - uy, y0 - uy + ux), k);
  }
  return q.done();
}
function starShape(q, cx, cy, cz, r, ux, uy, uz, vx, vy, vz, rot, k, points = 5, inner = 0.42) { // flat star in the plane of u and v
  const at = (i) => { const a = rot + (i / (points * 2)) * TAU, s = i % 2 ? r * inner : r, c = Math.cos(a) * s, e = Math.sin(a) * s; return [cx + ux * c + vx * e, cy + uy * c + vy * e, cz + uz * c + vz * e]; };
  for (let i = 0; i < points * 2; i++) q.tri([cx, cy, cz], at(i), at(i + 1), k);
}

// ------------------------------------------------------------------ puppets
// Every part hangs on an Object3D. flush() notices which toys moved and re-poses just those, on the CPU, into one shared mesh.
function makePuppet(group, mat, cast) {
  const rigs = [];
  let attr = null, out = null, m = null;
  function rig(x = 0, y = 0, z = 0, yaw = 0) {
    const o = new THREE.Object3D();
    o.rotation.order = 'YXZ'; o.position.set(x, y, z); o.rotation.y = yaw;
    group.add(o); rigs.push({ o, parts: [], nodes: [], sig: NaN, start: 0, count: 0 });
    return o;
  }
  function part(parent, x, y, z, ...geoms) {
    const o = new THREE.Object3D();
    o.rotation.order = 'YXZ'; o.position.set(x, y, z); parent.add(o);
    if (geoms.length) o.userData.geo = geoms.length > 1 ? mergeGeometries(geoms) : geoms[0];
    return o;
  }
  function build() {
    let n = 0;
    const all = [];
    for (const r of rigs) {
      r.start = n;
      r.o.traverse((node) => {
        r.nodes.push(node);
        const g = node.userData.geo;
        if (!g) return;
        const p = g.attributes.position, seen = new Map(), uniq = [], idx = new Uint16Array(p.count);
        for (let i = 0; i < p.count; i++) {
          const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
          if (!seen.has(key)) { seen.set(key, uniq.length / 3); uniq.push(p.getX(i), p.getY(i), p.getZ(i)); }
          idx[i] = seen.get(key);
        }
        r.parts.push({ node, src: new Float32Array(uniq), tmp: new Float32Array(uniq.length), idx, at: n });
        all.push(g); n += p.count;
        node.userData.geo = null;
      });
      r.count = n - r.start;
    }
    const g = mergeGeometries(all);
    all.forEach((q) => q.dispose());
    attr = g.attributes.position; attr.setUsage(THREE.DynamicDrawUsage); out = attr.array;
    m = mesh(g, mat, cast, false);
    m.frustumCulled = false;
    group.add(m);
    flush();
    return m;
  }
  const seenBy = (node, root) => { for (let o = node; ; o = o.parent) { if (!o.visible) return false; if (o === root) return true; } };
  function pose(r) {
    r.o.updateMatrixWorld(true);
    for (const p of r.parts) {
      let w = p.at * 3;
      if (!seenBy(p.node, r.o)) { out.fill(0, w, w + p.idx.length * 3); continue; }
      const e = p.node.matrixWorld.elements, s = p.src, q = p.tmp, idx = p.idx;
      const a = e[0], b = e[1], c = e[2], d = e[4], f = e[5], g = e[6], h = e[8], i = e[9], j = e[10], tx = e[12], ty = e[13], tz = e[14];
      for (let k = 0; k < s.length; k += 3) {
        const x = s[k], y = s[k + 1], z = s[k + 2];
        q[k] = a * x + d * y + h * z + tx; q[k + 1] = b * x + f * y + i * z + ty; q[k + 2] = c * x + g * y + j * z + tz;
      }
      for (let k = 0; k < idx.length; k++) { const u = idx[k] * 3; out[w++] = q[u]; out[w++] = q[u + 1]; out[w++] = q[u + 2]; }
    }
    attr.addUpdateRange(r.start * 3, r.count * 3);
    attr.needsUpdate = true;
  }
  function flush() {
    if (attr.updateRanges.length > 60) attr.clearUpdateRanges(); // nothing drew for a while: send it all
    for (const r of rigs) {
      let sig = 0;
      for (const n of r.nodes) {
        const p = n.position, q = n.quaternion, s = n.scale;
        sig += (n.visible ? 0.71 : 0.13) + p.x * 1.37 + p.y * 3.17 + p.z * 7.31 + q.x * 11.13 + q.y * 13.71 + q.z * 17.93 + q.w * 5.39 + s.x * 23.17 + s.y * 29.39 + s.z * 31.77;
        sig *= 1.0009;
      }
      if (sig !== r.sig) { r.sig = sig; pose(r); }
    }
  }
  return { rig, part, build, flush };
}

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(2718);
  const jit = (c, amt = 0.04) => jitter(typeof c === 'string' ? C(c) : c, amt, rand);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const sched = makeScheduler();
  const parts = makeParticles(group, 220);

  // ---------------------------------------------------------- materials (our own, so they can be tinted)
  const lambert = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...o });
  const roomMat = lambert(), toyMat = lambert({ side: THREE.DoubleSide }), outMat = lambert({ side: THREE.DoubleSide });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });          // always bright: lamp, snail, lanterns
  const stickerMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const roomsMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });         // inside the dolls' house
  const light = () => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beamMat = light(), duskMat = light(), poolMat = light(), projMat = light();
  const dotTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.45, 'rgba(255,255,255,0.72)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  })();
  const shadeMat = new THREE.MeshBasicMaterial({ color: '#2a1526', map: dotTex, transparent: true, opacity: 0.42, depthWrite: false });

  // ---------------------------------------------------------- static scenery lists, merged at the end
  const near = [], low = [], big = [], glows = [], shades = []; // near: casts shadows; low: lies on the rug; big: furniture
  const site = (x, y, z, yaw = 0, s = 1) => { const o = new THREE.Object3D(); o.position.set(x, y, z); o.scale.setScalar(s); o.rotation.y = yaw; o.updateMatrix(); return o.matrix; };
  const put = (list, m, ...g) => { for (const q of g) list.push(q.applyMatrix4(m)); };
  const shade = (x, z, w, h, yaw = 0, y = 0.03) => shades.push(new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2).rotateY(yaw).translate(x, y, z));

  // ---------------------------------------------------------- the room shell
  const panes = []; // the window's glass, as flat polygons [[x, y], ...]
  {
    const cx = WIN.x, r = WIN.r - 0.7, gap = 0.35, w = (r * 2) / 4;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
      const x0 = cx - r + i * w + gap, x1 = cx - r + (i + 1) * w - gap, h = (WIN.spring - WIN.sill) / 2, y0 = WIN.sill + j * h + gap, y1 = y0 + h - gap * 2;
      panes.push([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
    }
    for (let i = 0; i < 4; i++) { // a sunburst of four wedges in the arch
      const poly = [], a0 = (i / 4) * Math.PI, a1 = ((i + 1) / 4) * Math.PI, y = WIN.spring + gap;
      for (let k = 0; k <= 3; k++) { const a = lerp(a0 + 0.035, a1 - 0.035, k / 3); poly.push([cx + Math.cos(a) * r, y + Math.sin(a) * r]); }
      for (const a of [a1 - 0.16, a0 + 0.16]) poly.push([cx + Math.cos(a) * 3.1, y + Math.sin(a) * 3.1]);
      panes.push(poly);
    }
  }
  const SKY = { t0: 9, t1: 25, z0: -2, z1: 14 }; // skylight in the right-hand slope: along the slope, and along the room
  const SL = Math.hypot(1, SLOPE), slopeAt = (side, t, z) => [side * (X - t / SL), KNEE + (t * SLOPE) / SL, z];
  {
    const q = sink(), wall = C('#3f8390'), wall2 = C('#397a88'), board = [C('#47808e'), C('#417785'), C('#4b8794')], white = C('#f3e7d2');
    const face = (a, b, c, d, k, nx, ny, nz) => { // wound to face the room
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      if ((uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz >= 0) q.quad(a, b, c, d, k); else q.quad(a, d, c, b, k);
    };
    for (const s of [-1, 1]) {
      for (let i = 0, z = Z0; z < Z1; i++, z += 4) face([s * X, FLOOR, z], [s * X, FLOOR, z + 4], [s * X, KNEE, z + 4], [s * X, KNEE, z], i % 2 ? wall : wall2, -s, 0, 0);
      const L = ((TOP - KNEE) * SL) / SLOPE;
      let t = 0;
      for (let i = 0; t < L; i++) {
        const cut = [SKY.t0, SKY.t1].find((c) => s > 0 && c > t + 0.1 && c < t + 4.1), t1 = Math.min(cut || t + 4, L), k = board[i % 3];
        const row = (z0, z1) => face(slopeAt(s, t, z0), slopeAt(s, t, z1), slopeAt(s, t1, z1), slopeAt(s, t1, z0), k, -s, -0.7, 0);
        if (s > 0 && t >= SKY.t0 - 0.1 && t1 <= SKY.t1 + 0.1) { row(Z0, SKY.z0); row(SKY.z1, Z1); } else row(Z0, Z1);
        t = t1;
      }
    }
    const xt = X - (TOP - KNEE) / SLOPE;
    face([-xt, TOP, Z0], [xt, TOP, Z0], [xt, TOP, Z1], [-xt, TOP, Z1], board[0], 0, -1, 0);
    for (let i = 0; i < 18; i++) { // floorboards run away from the window
      const x0 = -X + i * (2 * X / 18), x1 = x0 + 2 * X / 18, cut = Z0 + 20 + ((i * 37) % 60);
      face([x0, FLOOR, Z0], [x1, FLOOR, Z0], [x1, FLOOR, cut], [x0, FLOOR, cut], jit('#b9814f', 0.09), 0, 1, 0);
      face([x0, FLOOR, cut], [x1, FLOOR, cut], [x1, FLOOR, Z1], [x0, FLOOR, Z1], jit('#b37a48', 0.09), 0, 1, 0);
    }
    big.push(q.done());
    const outline = [[-X, FLOOR], [X, FLOOR], [X, KNEE], [xt, TOP], [-xt, TOP], [-X, KNEE]].map(([x, y]) => new THREE.Vector2(x, y));
    const shape = new THREE.Shape(outline), hole = new THREE.Path();
    hole.moveTo(WIN.x - WIN.r, WIN.sill); hole.lineTo(WIN.x + WIN.r, WIN.sill); hole.lineTo(WIN.x + WIN.r, WIN.spring);
    hole.absarc(WIN.x, WIN.spring, WIN.r, 0, Math.PI, false); hole.lineTo(WIN.x - WIN.r, WIN.sill);
    shape.holes.push(hole);
    big.push(prep(new THREE.ShapeGeometry(shape, 9), C('#3a7a89')).translate(0, 0, Z0));
    big.push(prep(new THREE.ShapeGeometry(new THREE.Shape(outline)), C('#3a7a89')).rotateY(Math.PI).translate(0, 0, Z1));
    // wallpaper on the two end walls: little seed-head sprigs, our own
    const w = sink(), leaf = C('#58a0a6'), seed = C('#e2b45a');
    for (const [z, n] of [[Z0 + 0.12, 1], [Z1 - 0.12, -1]]) for (let i = 0; i < 17; i++) for (let j = 0; j < 5; j++) {
      const x = -42 + i * 5.2 + (j % 2) * 2.6, y = 5.5 + j * 5;
      if (Math.abs(x) > X - 2 - Math.max(0, y + 1 - KNEE) / SLOPE) continue;
      if (n > 0 && Math.abs(x - WIN.x) < WIN.r + 2.6 && y > WIN.sill - 3 && Math.hypot(x - WIN.x, Math.max(0, y - WIN.spring)) < WIN.r + 2.4) continue;
      const p = (dx, dy) => [x + dx * n, y + dy, z];
      w.tri(p(0, -0.9), p(0.75, 0.1), p(0.12, -0.25), leaf); w.tri(p(0, -0.9), p(-0.12, -0.25), p(-0.75, 0.1), leaf); w.quad(p(0, 0.15), p(0.3, 0.6), p(0, 1.05), p(-0.3, 0.6), seed);
    }
    big.push(w.done());
    // skirting boards, a rail where the slope starts
    for (const s of [-1, 1]) big.push(box('#f3e7d2', 0.7, 3.4, Z1 - Z0, s * (X - 0.35), 1.4, (Z0 + Z1) / 2), box('#e2d3ba', 1.0, 0.4, Z1 - Z0, s * (X - 0.4), 3.2, (Z0 + Z1) / 2), box('#efe0c6', 0.6, 0.9, Z1 - Z0, s * (X - 0.25), KNEE, (Z0 + Z1) / 2));
    for (const [z, s] of [[Z0, 1], [Z1, -1]]) big.push(box('#f3e7d2', 2 * X, 3.4, 0.7, 0, 1.4, z + s * 0.35), box('#e2d3ba', 2 * X, 0.4, 1.0, 0, 3.2, z + s * 0.4));
    // the window: frame, glazing bars, sill, curtains
    const wz = Z0 + 0.4, f = sink(), arch = (r, a) => [WIN.x + Math.cos(a) * r, WIN.spring + Math.sin(a) * r];
    for (let i = 0; i < 14; i++) {
      const [a, b] = [(i / 14) * Math.PI, ((i + 1) / 14) * Math.PI], o0 = arch(WIN.r + 1.2, a), o1 = arch(WIN.r + 1.2, b), i0 = arch(WIN.r - 0.7, a), i1 = arch(WIN.r - 0.7, b);
      f.quad([...i0, wz + 0.5], [...o0, wz + 0.5], [...o1, wz + 0.5], [...i1, wz + 0.5], white); f.quad([...i0, wz - 1.5], [...i0, wz + 0.5], [...i1, wz + 0.5], [...i1, wz - 1.5], C('#d9cbb2'));
    }
    big.push(f.done());
    const h = WIN.spring - WIN.sill, bar = (x, y, wx, hy) => big.push(box('#f3e7d2', wx, hy, 0.8, x, y, wz));
    for (const s of [-1, 1]) big.push(box('#f3e7d2', 1.9, h, 2, WIN.x + s * (WIN.r + 0.25), WIN.sill + h / 2, wz - 0.5));
    bar(WIN.x, WIN.sill + h / 2, WIN.r * 2, 0.5); bar(WIN.x, WIN.spring, WIN.r * 2, 0.7);
    for (const i of [-1, 0, 1]) bar(WIN.x + i * (WIN.r - 0.7) / 2, WIN.sill + h / 2, i ? 0.5 : 0.8, h);
    for (const a of [0.25, 0.5, 0.75]) big.push(box('#f3e7d2', WIN.r - 3, 0.6, 0.7, (WIN.r - 3) / 2 + 2.6, 0, 0).rotateZ(a * Math.PI).translate(WIN.x, WIN.spring, wz));
    big.push(prep(new THREE.RingGeometry(2.3, 3.0, 12, 1, 0, Math.PI), C('#f3e7d2')).translate(WIN.x, WIN.spring, wz + 0.45));
    big.push(box('#fff3dd', WIN.r * 2 + 5, 0.9, 4, WIN.x, WIN.sill - 0.45, Z0 + 1.6), box('#e2d3ba', WIN.r * 2 + 3, 1.4, 1, WIN.x, WIN.sill - 1.5, Z0 + 0.5));
    // a pot plant and a stack of invented picture books on the sill
    big.push(cyl('#c96a4a', 1.5, 1.05, 2.2, 9, WIN.x + 9, WIN.sill + 1.1, Z0 + 2), ...[0, 1, 2, 3, 4, 5, 6].map((i) => turn(egg(i % 2 ? '#5fa85a' : '#4c9455', 0.5, 1.7, 0.16, 0, 1.6, 0), 0.62, i * 0.9).translate(WIN.x + 9, WIN.sill + 2, Z0 + 2)));
    // skylight frame
    const c = slopeAt(1, (SKY.t0 + SKY.t1) / 2, (SKY.z0 + SKY.z1) / 2), len = SKY.t1 - SKY.t0, wd = SKY.z1 - SKY.z0, ang = -Math.atan(SLOPE);
    const lay = (a, b, along, across) => big.push(box('#f3e7d2', along, 0.9, across, a, 0, b).rotateZ(ang).translate(...c));
    lay(0, -wd / 2, len + 1.4, 0.9); lay(0, wd / 2, len + 1.4, 0.9); lay(-len / 2, 0, 0.9, wd); lay(len / 2, 0, 0.9, wd); lay(0, 0, len, 0.5); lay(0, 0, 0.5, wd);
  }

  // ---------------------------------------------------------- the rug: a polar grid, so the woven pattern has crisp edges
  {
    const q = sink(), SEG = 64, cream = C('#efdfbd'), sand = C('#e3cd9f'), sage = C('#7fae9c'), clay = C('#d57f5c'), gold = C('#e6b657'), plum = C('#8a5672'), teal = C('#4f8f95');
    // [outer radius, kind, colour a, colour b]
    const RINGS = [[1.6, 'fan', gold, clay], [3.2, 'zig', gold, cream], [4.1, 'plain', cream], [4.7, 'plain', teal], [6.7, 'plain', cream], [8.2, 'zig', sand, cream], [10, 'plain', cream], [11.2, 'plain', sand],
      [14.3, 'plain', sage], [14.9, 'plain', cream], [16.6, 'zig', clay, cream], [19.4, 'wide', cream, sand], [21.0, 'gaz', clay, cream], [21.6, 'plain', plum], [25.4, 'wide', sage, C('#8bb8a5')], [26.0, 'plain', cream], [27.6, 'zig', gold, plum], [RUG, 'plain', plum]];
    let r0 = 0;
    const pt = (r, j) => { const a = (j / SEG) * TAU; return [Math.cos(a) * r, 0, -Math.sin(a) * r]; };
    for (const [r1, kind, a, b] of RINGS) {
      for (let j = 0; j < SEG; j++) {
        const A = pt(r0, j), B = pt(r0, j + 1), D = pt(r1, j), E = pt(r1, j + 1), up = j % 2 === 0;
        if (!r0) { q.tri(A, D, E, jit(j % 8 < 4 ? a : b, 0.02)); continue; }
        if (kind === 'zig' || kind === 'gaz') { // a row of triangles: each spans two slices
          const [k1, k2] = kind === 'zig' ? [a, b] : [b, a];
          if (up) { q.tri(A, E, B, jit(k1, 0.02)); q.tri(A, D, E, jit(k2, 0.02)); } else { q.tri(A, D, B, jit(k1, 0.02)); q.tri(D, E, B, jit(k2, 0.02)); }
        } else { const k = jit(kind === 'wide' ? (j % 8 < 4 ? a : b) : a, 0.02); q.quad(A, D, E, B, k); }
      }
      r0 = r1;
    }
    for (let j = 0; j < SEG * 2; j++) { // edge and fringe
      const a = (j / SEG / 2) * TAU, b = ((j + 1) / SEG / 2) * TAU, m = (a + b) / 2, at = (r, w, y) => [Math.cos(w) * r, y, -Math.sin(w) * r];
      q.tri(at(RUG, a, 0), at(RUG + 1.3, m, FLOOR + 0.03), at(RUG, b, 0), cream);
    }
    const rug = mesh(q.done(), roomMat, false, true);
    group.add(rug);
  }

  // ---------------------------------------------------------- furniture
  // The bed: patchwork quilt hanging down the side, a dark gap underneath
  {
    const { x, z, top } = BED, x1 = X - 1, wood = '#b06f43', deep = '#8d5533';
    big.push(box(wood, 2.2, 21, 2.2, x, 10.2, z - 1), box(wood, 2.2, 21, 2.2, x, 10.2, Z0 + 2), ball(deep, 1.7, x, 21.4, z - 1), ball(deep, 1.7, x, 21.4, Z0 + 2), box(wood, 1.2, 8, 20, x, 13, (Z0 + z) / 2), box(deep, 1.6, 1.4, 21, x, 17.4, (Z0 + z) / 2));
    big.push(box(deep, x1 - x, 3, 1.2, (x + x1) / 2, 8, z - 1.4), box('#fff3e2', x1 - x - 2, 5, 20, (x + x1) / 2 + 1, 11.4, (Z0 + z) / 2 + 0.4));
    big.push(card('#241a2c', x1 - x, 8.4, (x + x1) / 2, 3.6, z - 6)); // the dark under the bed
    big.push(egg('#fdf6ea', 6, 2.6, 8, x1 - 6, 16.4, (Z0 + z) / 2), egg('#e8d6ee', 5, 2.4, 7, x1 - 12, 16.2, (Z0 + z) / 2));
    const q = sink(), cols = ['#d8604f', '#f3dcae', '#4f9a94', '#e8a940', '#f3dcae', '#7a5a9c', '#e88f7c', '#f3dcae'].map(C), nx = 24, x0 = x + 2.2, w = (x1 - 14 - x0) / nx;
    const drop = [[0, 0.7], [0.04, 0.2], [0.3, 0], [0.55, 0.1], [0.8, 0.3], [1, 0.5]]; // down the side: fraction, how far it swings out
    const side = (i, j) => [x0 + i * w, lerp(top + 0.9, 3.4 + Math.sin(i * 0.9) * 0.35, drop[j][0]), z + 0.5 - (j < 2 ? drop[j][1] : 0) + (j > 1 ? Math.sin(i * 1.05) * 0.75 * drop[j][0] + drop[j][1] : 0)];
    const over = (i, j) => [x0 + i * w, top + 1 + Math.sin(i * 0.7 + j) * 0.25 + Math.min(j, 1) * 0.5, z + 0.2 - j * 4.4];
    const patch = (i, j) => jit(cols[(Math.floor(i / 2) * 3 + j * 5) % 8], 0.03);
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < 5; j++) q.quad(side(i, j + 1), side(i + 1, j + 1), side(i + 1, j), side(i, j), j === 4 ? C('#f8efdc') : patch(i, j < 2 ? 0 : j - 1));
      for (let j = 0; j < 5; j++) q.quad(over(i, j), over(i + 1, j), over(i + 1, j + 1), over(i, j + 1), patch(i, j + 5));
    }
    big.push(q.done());
  }
  // The bookcase in the far corner; one book is a worm's front door
  const SHELF = { x: -38.4, z0: -57, z1: -28 };
  {
    const w = '#bd8a5c', L = SHELF.z1 - SHELF.z0, mz = (SHELF.z0 + SHELF.z1) / 2, dx = (-X + SHELF.x) / 2, dep = X + SHELF.x;
    for (const y of [0.9, 7.2, 13.6]) big.push(box(w, dep, 0.9, L, dx, y, mz));
    for (const z of [SHELF.z0, mz, SHELF.z1]) big.push(box(w, dep, 14.4, 0.9, dx, 6.8, z));
    big.push(box('#5d4a58', 0.3, 13, L, -X + 0.9, 7, mz));
    const cols = ['#c9503f', '#3f6fae', '#e0a53a', '#4d9470', '#8559a5', '#d97a8e', '#2f8a94', '#e6cf9a', '#a8552f', '#5b6bb8'];
    let n = 0;
    for (const y of [1.35, 7.65]) for (const [a, b] of [[SHELF.z0 + 0.8, mz - 0.6], [mz + 0.6, SHELF.z1 - 0.6]]) {
      for (let z = a; z < b - 1;) {
        const t = Math.min(1.1 + rand() * 1.4, b - z), h = 3.9 + rand() * 1.5, c = cols[(n * 7 + 3) % 10], hole = n === 9;
        n++;
        if (!hole) { big.push(box(c, 5.5, h, t - 0.12, SHELF.x - 3.4 + rand() * 0.5, y + h / 2, z + t / 2)); for (const k of [0.2, 0.75]) big.push(card(n % 3 ? '#f3dfa8' : DARK, t * 0.7, 0.3, 0, 0, 0).rotateY(Math.PI / 2).translate(SHELF.x - 0.1, y + h * k, z + t / 2)); }
        z += t;
      }
    }
    // on top: a globe with made-up continents, and a cactus
    const globe = prep(new THREE.IcosahedronGeometry(1.95, 1)); paint(globe, (c) => (vnoise(c.x * 0.9 + 5, c.z * 0.9 + c.y) > 0.52 ? C('#6db06a') : C('#4a8fc8')));
    big.push(globe.translate(-41.5, 17.3, -33), cyl('#8d5533', 0.9, 1.3, 0.6, 8, -41.5, 14.4, -33), cyl('#8d5533', 0.2, 0.2, 1, 5, -41.5, 15, -33));
    big.push(cyl('#d97a8e', 1.2, 0.9, 1.5, 8, -40.5, 14.8, -41), egg('#4c9a62', 0.8, 1.7, 0.8, -40.5, 16.8, -41), egg('#4c9a62', 0.4, 0.8, 0.4, -40.5, 17.2, -39.9), ball('#ffc4d6', 0.35, -40.5, 18.5, -41, 0));
  }
  // The toy chest under the slope: painted front, lid on a hinge (a puppet)
  const CHEST = { x: -41, z: -5, w: 17, d: 9.4, h: 8.2 };
  {
    const { x, z, w, d, h } = CHEST, c = '#c4573f';
    for (const s of [-1, 1]) big.push(box(c, d, h, 0.7, x, h / 2 - 0.3, z + s * (w / 2)), box(c, 0.7, h, w, x + s * (d / 2), h / 2 - 0.3, z));
    big.push(box('#3a2338', d - 0.6, 0.3, w - 0.6, x, h - 2.4, z), box('#a84634', d + 0.6, 1.1, w + 0.6, x, 0.3, z));
    const q = sink(), fx = x + d / 2 + 0.42, cols = [C('#f6dfa6'), C('#4f9a94'), C('#f0b83a')];
    for (let i = 0; i < 5; i++) { // painted diamonds, dots and a star
      const cz = z + (i - 2) * 3.3;
      if (i === 2) starShape(q, fx, 4, cz, 2, 0, 0, -1, 0, 1, 0, Math.PI / 2, cols[2], 6, 0.5); else q.quad([fx, 2.2, cz], [fx, 4, cz - 1.2], [fx, 5.8, cz], [fx, 4, cz + 1.2], cols[i % 2]);
    }
    big.push(q.done());
    shade(x + 1.5, z, d * 1.6, w * 1.5, 0, FLOOR + 0.05);
  }
  // Behind the camera: the door, a framed picture, bunting, a beanbag, a rocking horse, a satchel
  {
    const wz = Z1 - 0.5, dx = -14, d = '#5f8296', dd = '#4d6c80';
    big.push(box('#f3e7d2', 2, 46, 1.6, dx - 11.6, 22, wz), box('#f3e7d2', 2, 46, 1.6, dx + 11.6, 22, wz), box(d, 21.4, 46, 1, dx, 22.6, wz));
    for (const x of [-5.1, 5.1]) big.push(box(dd, 7.6, 15, 0.4, dx + x, 11, wz - 0.6), box(d, 6.4, 13.8, 0.5, dx + x, 11, wz - 0.7), box(dd, 7.6, 18, 0.4, dx + x, 30, wz - 0.6));
    big.push(ball(GOLD, 1.3, dx - 8.8, 20.6, wz - 2), cyl('#c98f2a', 0.5, 0.5, 1.6, 7).rotateX(Math.PI / 2).translate(dx - 8.8, 20.6, wz - 1));
    glows.push(box('#ffd98a', 21, 0.3, 0.6, dx, 0, wz - 0.5)); // the landing light under the door
    const picture = [box('#8d5533', 16, 12, 0.6, 14, 14, wz), box('#f7e3b8', 14.4, 10.4, 0.7, 14, 14, wz - 0.1), ...[[17, 3.6, '#5f8fb4'], [11.5, 5, '#3f7596']].map(([x, h, c]) => prep(new THREE.CircleGeometry(h, 3, Math.PI / 2), C(c)).rotateY(Math.PI).translate(x, 11.5, wz - 0.5)), disc('#e8735a', 1.6, 12, 0, 0, 0).rotateY(Math.PI).translate(17, 17, wz - 0.48)];
    big.push(...picture);
    const q = sink();
    for (let i = 0; i < 16; i++) { const x = -36 + i * 4.7, f = (i % 8) / 8, y = 23.5 - Math.sin(f * Math.PI) * 2.6, k = C(RAINBOW[(i * 3) % 8]); if (x > dx - 13 && x < dx + 12) continue; q.tri([x, y, Z1 - 1.4], [x + 4, y - 0.4, Z1 - 1.4], [x + 2, y - 4, Z1 - 1.4], k); q.tri([x, y, Z1 - 1.4], [x + 2, y - 4, Z1 - 1.4], [x + 4, y - 0.4, Z1 - 1.4], k); }
    big.push(q.done());
    const bag = prep(new THREE.SphereGeometry(1, 12, 7)), seams = [C('#e08a5a'), C('#f0c070'), C('#c9604a')]; // a beanbag, sat in once
    paint(bag, (c) => seams[Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / TAU) * 6) % 3]);
    const bp = bag.attributes.position; for (let i = 0; i < bp.count; i++) { const y = bp.getY(i), l = Math.hypot(bp.getX(i), bp.getZ(i)); if (y > 0) bp.setY(i, y * (0.55 + 0.7 * l) + bp.getX(i) * 0.35); }
    big.push(bag.scale(9, 7, 9).rotateY(-0.8).translate(34, 5.4, 35)); shade(34, 35, 22, 20, 0, FLOOR + 0.05); // beanbag
    // rocking horse, dapple grey with a plum saddle, by the right-hand wall
    const m = site(40.5, FLOOR, 4, -Math.PI / 2 - 0.25), dap = (g) => paint(g, (c) => jit(vnoise(c.x * 1.3 + 3, c.y * 1.3 + c.z) > 0.6 ? '#f4efe4' : '#c9ccd6', 0.03));
    const horse = [dap(prep(new THREE.IcosahedronGeometry(1, 1)).scale(2.4, 2.4, 4.1)).translate(0, 9, 0), turn(dap(prep(new THREE.CylinderGeometry(1.1, 1.9, 4.6, 7))), 0.75).translate(0, 11.4, 4.2), turn(dap(prep(new THREE.IcosahedronGeometry(1, 1)).scale(1.15, 1.25, 2.7)), 0.55).translate(0, 12.9, 6.9), box('#d8604f', 2.5, 0.35, 0.4, 0, 12.9, 7.4), box('#d8604f', 2.4, 0.4, 0.4, 0, 14, 5.6),
      box('#8a5672', 3.6, 0.7, 3, 0, 11.2, -0.4), turn(box('#6b4230', 0.6, 5.2, 1.6, 0, 0, 0), 0.75).translate(0, 12.6, 3.1), turn(cone('#6b4230', 0.9, 5, 5, 0, 0, 0), -2.6).translate(0, 8.4, -4.6), ball(DARK, 0.28, 1.05, 13.4, 6.7, 0), ball(DARK, 0.28, -1.05, 13.4, 6.7, 0)];
    for (const s of [-1, 1]) {
      horse.push(turn(cyl('#c9ccd6', 0.6, 0.45, 6, 6), -0.35, 0, s * 0.1).translate(s * 1.5, 4.8, 3), turn(cyl('#c9ccd6', 0.6, 0.45, 6, 6), 0.35, 0, s * 0.1).translate(s * 1.5, 4.8, -3), cone('#c9ccd6', 0.4, 1.2, 4, s * 0.6, 14.7, 5.3));
      for (let i = 0; i < 6; i++) { const a = (i - 2.5) * 0.2; horse.push(turn(box('#d8604f', 0.7, 0.8, 3.2, 0, 0, 0), -a).translate(s * 2, 16 - Math.cos(a) * 15, Math.sin(a) * 15)); }
    }
    put(big, m, ...horse); shade(40, 4, 10, 18, 0, FLOOR + 0.05);
    put(big, site(41, FLOOR, 23, -Math.PI / 2 - 0.12), box('#3f6aa0', 9, 9, 4, 0, 4.5, 0), box('#355a8a', 9.4, 5, 0.6, 0, 7, 2.2), box('#355a8a', 9.4, 0.6, 4.4, 0, 9.3, 0.1), box('#3f6aa0', 6.4, 3.2, 1.2, 0, 2, 2.4), ...[-2.6, 2.6].flatMap((x) => [box('#a8683c', 1, 6.5, 0.3, x, 6.2, 2.6), box(GOLD, 1.3, 1.1, 0.4, x, 3.9, 2.75)]),
      prep(new THREE.TorusGeometry(2, 0.35, 4, 10, Math.PI), C('#a8683c')).translate(0, 9.4, 0)); // satchel
    shade(41, 23, 9, 14, 0, FLOOR + 0.05);
    // a wicker basket of rolled-up drawings
    big.push(cyl('#c99a5c', 4.6, 3.7, 8, 12, -39, 3.7, 30), cyl('#b08048', 4.8, 4.8, 0.8, 12, -39, 7.6, 30), ...[0, 1, 2, 3].map((i) => turn(cyl(['#fff6e2', '#f7dfc0', '#e8f0ee', '#fff6e2'][i], 0.7, 0.7, 9, 7), 0.2 * Math.sin(i * 2), 0, 0.2 * Math.cos(i * 2)).translate(-39 + Math.cos(i * 1.6) * 1.8, 8.5, 30 + Math.sin(i * 1.6) * 1.8)));
    shade(-39, 30, 14, 14, 0, FLOOR + 0.05);
  }
  // Outside: gardens, rooftops and trees, a long way down the lane
  {
    const g = [], hill = (n, z, y, amp, c, seed) => { const q = sink(); for (let i = 0; i < n; i++) { const a = -210 + (i * 340) / n, b = a + 340 / n, h = (x) => y + vnoise(x * 0.03 + seed, 2) * amp; q.quad([a, -50, z], [b, -50, z], [b, h(b), z], [a, h(a), z], jit(c, 0.04)); } g.push(q.done()); };
    hill(22, -300, 2, 17, '#8fb4c0', 3); hill(18, -220, -6, 16, '#78a872', 8); hill(12, -150, -14, 14, '#5d9050', 5);
    for (const [x, z, s, c] of [[-78, -140, 13, '#4f8a48'], [-50, -128, 10, '#5b9850'], [-30, -146, 14, '#477f49'], [2, -135, 11, '#5b9850'], [-104, -146, 15, '#477f49']]) g.push(ball(c, s, x, -5 + s * 0.4, z), cyl('#6a4a34', 1.6, 2, 24, 5, x, -14, z));
    for (const [x, z, w, r] of [[-64, -175, 26, '#b8604a'], [-8, -180, 22, '#8a6a8a']]) { g.push(box('#ecd9bd', w, 30, 14, x, -14, z), prep(new THREE.CylinderGeometry(0.1, w * 0.62, 11, 4), C(r)).rotateY(Math.PI / 4).scale(1, 1, 0.7).translate(x, 6.4, z), box('#a8553f', 3, 9, 3, x + w * 0.25, 8, z)); for (const s of [-1, 1]) glows.push(card('#ffd67a', 4, 5, x + s * w * 0.25, -4, z + 7.2)); }
    const m = mesh(mergeGeometries(g), outMat, false);
    group.add(m);
  }
  const moon = new THREE.Mesh(prep(new THREE.CircleGeometry(10, 20), C('#fff6d8')), glowMat); // our own, so it can hang in the window while the lamp lights the room
  moon.position.set(-150, 33, -290); moon.lookAt(0, 8, 0); moon.visible = false;
  group.add(moon);

  // Glow-in-the-dark stars, stuck on the slopes and end walls (none behind the clock at the home view)
  {
    const q = sink(), k = [C('#ffffff'), C('#dfffd0'), C('#fff6c0')], s2 = 1 / SL;
    for (let i = 0; i < 36; i++) {
      const s = i % 2 ? 1 : -1, t = 1.8 + rand() * 13, z = lerp(Z0 + 3, Z1 - 3, rand()), r = 0.45 + rand() * 0.75;
      if (s < 0 && z > -26 && z < 12) continue;
      if (s > 0 && z > SKY.z0 - 2 && z < SKY.z1 + 2 && t > SKY.t0 - 2) continue;
      const p = slopeAt(s, t, z); starShape(q, p[0] - s * 0.2, p[1] - 0.15, z, r, 0, 0, 1, -s * s2, SLOPE * s2, 0, rand() * 6, k[i % 3]);
    }
    for (let i = 0; i < 26; i++) { // a made-up constellation band on the window wall and round the door
      const front = i < 13, x = front ? lerp(-3, 40, i / 13) : lerp(2, 40, (i - 13) / 13), y = 19.5 + Math.sin(i * 1.7) * 3 + rand() * 2.5;
      if (Math.abs(x) > X - 2 - (y - KNEE) / SLOPE) continue;
      starShape(q, x, y, front ? Z0 + 0.25 : Z1 - 0.3, 0.5 + rand() * 0.8, front ? 1 : -1, 0, 0, 0, 1, 0, rand() * 6, k[i % 3]);
    }
    group.add(new THREE.Mesh(q.done(), stickerMat));
  }

  // ---------------------------------------------------------- light falling on the rug
  const sunPath = (p) => { const el = p.el * DEG, az = p.az * DEG; return [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)]; };
  function patch(polys, dir, color, mat, y = 0.045) { // project panes of glass on to the floor along the sunlight
    const q = sink(), k = C(color);
    for (const poly of polys) {
      const f = poly.map(([a, b, c]) => { const t = (b - y) / dir[1]; return [a - dir[0] * t, y, c - dir[2] * t]; });
      for (let i = 1; i < f.length - 1; i++) q.tri(f[0], f[i], f[i + 1], k);
    }
    const m = new THREE.Mesh(q.done(), mat);
    m.renderOrder = 1; m.visible = false; group.add(m);
    return m;
  }
  const skyPanes = [0, 1].flatMap((i) => [0, 1].map((j) => {
    const t0 = lerp(SKY.t0, SKY.t1, i / 2) + 0.4, t1 = lerp(SKY.t0, SKY.t1, (i + 1) / 2) - 0.4, z0 = lerp(SKY.z0, SKY.z1, j / 2) + 0.4, z1 = lerp(SKY.z0, SKY.z1, (j + 1) / 2) - 0.4;
    return [slopeAt(1, t0, z0), slopeAt(1, t1, z0), slopeAt(1, t1, z1), slopeAt(1, t0, z1)];
  }));
  const beamDay = patch(skyPanes, sunPath(PRESETS.day), '#2c2110', beamMat);
  const beamDusk = patch(panes.map((p) => p.map(([x, y]) => [x, y, Z0])), sunPath(PRESETS.sunset), '#3c1f0a', duskMat);
  // The lamp's pool on the rug, a short cone of light under the shade, the snail's own little pool
  const LAMP = { x: BED.x - 4.6, y: 14.4, z: BED.z + 5.6 };
  const pool = (() => {
    const q = sink(), n = 36, rings = [[0, 0.5], [0.45, 0.42], [0.75, 0.22], [1, 0]];
    const ring = (cx, cz, rx, rz, y, c) => { const g = new THREE.BufferGeometry(), pos = [], col = [], k = C(c); for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) { const v = (a, b) => { const w = (b / n) * TAU; pos.push(cx + Math.cos(w) * rx * rings[a][0], y, cz - Math.sin(w) * rz * rings[a][0]); col.push(k.r * rings[a][1], k.g * rings[a][1], k.b * rings[a][1]); }; v(i, j); v(i + 1, j); v(i + 1, j + 1); v(i, j); v(i + 1, j + 1); v(i, j + 1); } g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals(); return g; };
    const m = new THREE.Mesh(mergeGeometries([ring(-2, -8, 17, 20, 0.05, '#a8622a'), ring(SNAIL[0], SNAIL[1], 5, 5, 0.06, '#3a7a5a')]), poolMat);
    m.renderOrder = 1; m.visible = false; group.add(m);
    return m;
  })();

  // ---------------------------------------------------------- the railway
  // R and height by angle; then a table by distance, so the train runs at a steady pace.
  const BRIDGE = 166, HIGH = 2.55;
  const trackR = (a) => 12.6 + 0.65 * Math.cos(2 * a * DEG + 0.5) + 0.3 * Math.sin(3 * a * DEG);
  const trackH = (a) => { const off = Math.abs(((a - BRIDGE + 540) % 360) - 180); return HIGH * smoothstep(74, 20, off); };
  const N = 360, T = { x: new Float32Array(N + 1), y: new Float32Array(N + 1), z: new Float32Array(N + 1), s: new Float32Array(N + 1) };
  for (let i = 0; i <= N; i++) {
    const [x, z] = P(i, trackR(i)); T.x[i] = x; T.z[i] = z; T.y[i] = trackH(i) + 0.34;
    if (i) T.s[i] = T.s[i - 1] + Math.hypot(x - T.x[i - 1], T.y[i] - T.y[i - 1], z - T.z[i - 1]);
  }
  const TRACK = T.s[N];
  const spot = { x: 0, y: 0, z: 0 };
  function along(s, o = spot) {
    s = ((s % TRACK) + TRACK) % TRACK;
    let a = 0, b = N;
    while (b - a > 1) { const m = (a + b) >> 1; if (T.s[m] <= s) a = m; else b = m; }
    const k = (s - T.s[a]) / (T.s[b] - T.s[a]);
    o.x = lerp(T.x[a], T.x[b], k); o.y = lerp(T.y[a], T.y[b], k); o.z = lerp(T.z[a], T.z[b], k);
    return o;
  }
  {
    const q = sink(), M = 84, A = [C('#e0b277'), C('#d6a366')], groove = C('#9c6b38'), edge = C('#b88549');
    const cross = [[-0.95, 0], [-0.62, 0], [-0.4, 0], [0.4, 0], [0.62, 0], [0.95, 0]], tints = [0, 1, 0, 1, 0];
    const pt = (i, w, dy) => { const a = along((i / M) * TRACK, { x: 0, y: 0, z: 0 }), b = along((i / M) * TRACK + 0.2, { x: 0, y: 0, z: 0 }), dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz); return [a.x + (dz / l) * w, a.y + dy, a.z - (dx / l) * w]; };
    for (let i = 0; i < M; i++) {
      const piece = A[Math.floor(i / 7) % 2];
      for (let j = 0; j < 5; j++) q.quad(pt(i, cross[j][0], 0), pt(i, cross[j + 1][0], 0), pt(i + 1, cross[j + 1][0], 0), pt(i + 1, cross[j][0], 0), tints[j] ? groove : piece);
      q.quad(pt(i, 0.95, 0), pt(i, 0.95, -0.34), pt(i + 1, 0.95, -0.34), pt(i + 1, 0.95, 0), edge); q.quad(pt(i, -0.95, -0.34), pt(i, -0.95, 0), pt(i + 1, -0.95, 0), pt(i + 1, -0.95, -0.34), edge);
    }
    low.push(q.done()); // casts no shadow: its grooves would only pick up noise
    // the bridge stands on coloured blocks, with a gap for the river
    [-58, -47, -36, -25, -12, 12, 25, 36, 47, 58].forEach((off, i) => {
      const a = BRIDGE + off, h = trackH(a) - 0.02, [x, z] = P(a, trackR(a)), yaw = Math.atan2(x, z), rows = h > 1.5 ? 2 : 1;
      for (let k = 0; k < rows; k++) near.push(box(RAINBOW[(i * 3 + k * 5) % 8], 1.9, h / rows - 0.03, 1.15, 0, 0, 0).rotateY(yaw + Math.PI / 2 + (k ? 0.12 : 0)).translate(x, (h / rows) * (k + 0.5), z));
    });
    for (const s of [-1, 1]) for (let i = -4; i <= 4; i++) { // a peg rail along the high part
      const a = BRIDGE + i * 5.4, [x, z] = P(a, trackR(a) + s * 1.05), y = trackH(a) + 0.3;
      near.push(cyl(i % 2 ? RED : GOLD, 0.11, 0.11, 0.8, 5, x, y + 0.3, z), ball(CREAM, 0.17, x, y + 0.78, z, 0));
    }
  }
  // the river is a knitted scarf; it runs in under the bridge
  {
    const q = sink(), n = 26, cols = [C('#4a90c8'), C('#5fa5d8'), C('#4a90c8'), C('#cfe6f2')];
    const mid = (k) => { const a = BRIDGE + Math.sin(k * 5) * 5, [x, z] = P(a, lerp(20.5, 8.2, k)); return [x, z]; };
    const e = (i, s) => { const k = i / n, a = mid(k), b = mid(k + 0.01), dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); return [a[0] + (dz / l) * s * 1.35, 0.07, a[1] - (dx / l) * s * 1.35]; };
    for (let i = 0; i < n; i++) q.quad(e(i, -1), e(i, 1), e(i + 1, 1), e(i + 1, -1), cols[i % 4]);
    for (const i of [0, n]) for (let k = -3; k <= 3; k++) { const a = e(i, k / 3.2), b = e(i ? n - 1 : 1, k / 3.2), dx = (a[0] - b[0]) * 1.4, dz = (a[2] - b[2]) * 1.4; q.tri([a[0] - dz * 0.1, 0.07, a[2] + dx * 0.1], [a[0] + dx, 0.06, a[2] + dz], [a[0] + dz * 0.1, 0.07, a[2] - dx * 0.1], cols[3]); }
    const g = q.done(), p = g.attributes.position; // make every triangle face up
    for (let i = 0; i < p.count; i += 3) { const ux = p.getX(i + 1) - p.getX(i), uz = p.getZ(i + 1) - p.getZ(i), vx = p.getX(i + 2) - p.getX(i), vz = p.getZ(i + 2) - p.getZ(i); if (uz * vx - ux * vz < 0) { const x = p.getX(i), z = p.getZ(i); p.setX(i, p.getX(i + 1)); p.setZ(i, p.getZ(i + 1)); p.setX(i + 1, x); p.setZ(i + 1, z); } }
    g.computeVertexNormals(); low.push(g);
    const [x, z] = P(BRIDGE - 4, 9.4), b = sink(), w = C('#fffaf0'), g2 = C('#e3e6ee'); // a folded paper boat
    for (const s of [-1, 1]) { b.quad([-1.1, 0.75, 0], [-0.7, 0, s * 0.02], [0.7, 0, s * 0.02], [1.1, 0.75, 0], g2); b.tri([-1.1, 0.75, 0], [0, 0.62, s * 0.5], [1.1, 0.75, 0], w); b.quad([-1.1, 0.75, 0], [-0.7, 0, 0], [0, 0, s * 0.42], [0, 0.62, s * 0.5], w); b.quad([1.1, 0.75, 0], [0.7, 0, 0], [0, 0, s * 0.42], [0, 0.62, s * 0.5], g2); b.tri([-0.55, 0.5, s * 0.1], [0.55, 0.5, s * 0.1], [0, 1.5, 0], w); }
    put(near, site(x, 0.1, z, 0.9), b.done());
  }
  // the tunnel is a big old picture book, standing open like a tent
  const TUNNEL = 9;
  {
    const [x, z] = P(TUNNEL, trackR(TUNNEL)), a = P(TUNNEL - 1, trackR(TUNNEL - 1)), b = P(TUNNEL + 1, trackR(TUNNEL + 1)), yaw = Math.atan2(b[0] - a[0], b[1] - a[1]), m = site(x, 0, z, yaw);
    const H = 5.1, half = 2.9, L = Math.hypot(H, half), lean = Math.atan2(half, H);
    for (const s of [-1, 1]) {
      const lay = (g) => g.translate(0, -L / 2, 0).rotateZ(s * lean).translate(0, H + 0.25, 0);
      put(near, m, lay(box('#8a4a78', 0.26, L, 5.6, s * 0.16, 0, 0)), lay(box('#f8eed6', 0.5, L - 0.5, 5.2, -s * 0.2, 0.1, 0)));
      for (const zz of [-2.5, 2.5]) put(near, m, lay(box(GOLD, 0.06, L - 0.5, 0.14, s * 0.32, 0, zz)));
      const q = sink(); starShape(q, s * 0.33, 0, 0, 1.25, 0, 0, 1, 0, 1, 0, Math.PI / 2, C(GOLD), 8, 0.55); starShape(q, s * 0.35, 0, 0, 0.6, 0, 0, 1, 0, 1, 0, 0, C('#f6dfa6'), 6, 0.6);
      put(near, m, lay(q.done()));
    }
    put(near, m, box('#6e3a60', 0.7, 0.4, 5.6, 0, H + 0.2, 0));
  }
  // peg trees and a signal along the line
  for (const [a, r, c] of [[214, 15, '#5aa860'], [338, 15, '#5aa860'], [330, 15.2, '#8cbf4a'], [57, 14.9, '#3f8f6a'], [98, 14.9, '#8cbf4a']]) {
    const [x, z] = P(a, r); near.push(cyl(WOOD2, 0.16, 0.16, 0.7, 5, x, 0.35, z), cyl(WOOD, 0.5, 0.55, 0.14, 8, x, 0.07, z), prep(new THREE.ConeGeometry(0.85, 2.1, 8), C(c)).translate(x, 1.6, z));
  }

  // --- the train: teal boiler, mustard cab, fat wooden wheels
  const wheels4 = (zs, r = 0.36) => zs.flatMap((z) => [-1, 1].map((s) => wheel('#c95240', r, 0.18, s * 0.52, r, z)));
  const loco = mesh(mergeGeometries([
    box(WOOD, 0.86, 0.26, 2.4, 0, 0.5, 0), cyl(TEAL, 0.5, 0.5, 1.35, 10).rotateX(Math.PI / 2).translate(0, 1.02, 0.42), cyl('#f6dfa6', 0.52, 0.52, 0.14, 10).rotateX(Math.PI / 2).translate(0, 1.02, 0.75),
    cyl(GOLD, 0.4, 0.5, 0.22, 10).rotateX(Math.PI / 2).translate(0, 1.02, 1.2), box(GOLD, 1.0, 1.15, 0.85, 0, 1.18, -0.68), box('#4b3a56', 1.02, 0.42, 0.5, 0, 1.42, -0.68), lathe('#d9493f', [[0.78, 0], [0.7, 0.16], [0, 0.3]], 8).rotateY(Math.PI / 8).translate(0, 1.76, -0.68),
    cyl('#7a4a86', 0.27, 0.15, 0.5, 8, 0, 1.68, 0.82), ball('#f6dfa6', 0.2, 0, 1.6, 0.28, 0), box('#7a4a86', 1.0, 0.16, 0.16, 0, 0.5, 1.26), ...wheels4([-0.7, 0.78], 0.38), ...wheels4([0.06], 0.3),
  ]), toyMat);
  const wagon = (col, ...load) => mesh(mergeGeometries([box(WOOD, 0.84, 0.2, 1.75, 0, 0.5, 0), box(col, 1.04, 0.5, 1.6, 0, 0.8, 0), box(CREAM, 1.08, 0.08, 1.64, 0, 1.05, 0), ball(DARK, 0.1, 0, 0.5, 0.98, 0), ...wheels4([-0.52, 0.52], 0.32), ...load]), toyMat);
  const peg = (col, hat, x, y, z, s = 1) => mergeGeometries([cyl(col, 0.2, 0.28, 0.62, 7, 0, 0.31, 0), ball('#f2c9a0', 0.23, 0, 0.8, 0), lathe(hat, [[0.25, 0], [0.2, 0.14], [0, 0.22]], 7).translate(0, 0.86, 0)]).scale(s, s, s).translate(x, y, z);
  const cars = [loco,
    wagon('#d9493f', ball(RAINBOW[2], 0.32, -0.2, 1.22, 0.38), ball(RAINBOW[4], 0.32, 0.2, 1.22, 0.1), ball(RAINBOW[7], 0.32, -0.18, 1.22, -0.3), ball(RAINBOW[3], 0.28, 0.2, 1.24, -0.48), ball(RAINBOW[5], 0.28, 0, 1.56, -0.05)),
    wagon('#3f7fd6', peg('#e0589c', '#f7c832', 0, 0.98, 0.42), peg('#62b84a', '#e8453c', 0, 0.98, -0.1, 0.85), peg('#f58a2c', '#7a56c8', 0, 0.98, -0.52, 0.7)),
    wagon('#62b84a', turn(cyl(WOOD, 0.24, 0.24, 1.5, 7), Math.PI / 2).translate(-0.24, 1.2, 0), turn(cyl(WOOD2, 0.24, 0.24, 1.5, 7), Math.PI / 2).translate(0.24, 1.2, 0), turn(cyl('#e8bd80', 0.24, 0.24, 1.5, 7), Math.PI / 2).translate(0, 1.58, 0))];
  cars.forEach((c) => { c.rotation.order = 'YXZ'; group.add(c); });
  const train = { s: 3, boost: 0, puff: 0 };

  // ---------------------------------------------------------- still parts of the toys
  // The dolls' house: open at the front, five rooms that light one by one
  const rooms = []; // [first vertex, vertex count]
  const houseY = 0.35, FL = 2.7, HW = 3.3, HD = 1.9;
  let roomsMesh, roomsBase;
  {
    const m = site(HOUSE[0], 0, HOUSE[1], FACE + 0.12), wall = '#f0a08c', trim = '#fff3df', roof = '#4b6fa8';
    put(near, m, box('#7fae6a', 8, 0.34, 5.4, 0, 0.17, 0.3), box(wall, 0.22, FL * 2, HD * 2, -HW, houseY + FL, 0), box(wall, 0.22, FL * 2, HD * 2, HW, houseY + FL, 0), box(wall, HW * 2, FL * 2, 0.2, 0, houseY + FL, -HD));
    for (const y of [0, FL, FL * 2]) put(near, m, box(trim, HW * 2 + 0.4, 0.2, HD * 2 + 0.3, 0, houseY + y, 0.05));
    put(near, m, box(trim, 0.2, FL * 2, HD * 2 - 0.1, 0.5, houseY + FL, 0));
    const rise = 2.7, ang = Math.atan2(rise, HW + 0.4), L = Math.hypot(rise, HW + 0.4) + 0.2, top = houseY + FL * 2 + rise + 0.1;
    for (const s of [-1, 1]) {
      const r = prep(new THREE.BoxGeometry(L, 0.2, HD * 2 + 0.7, 5, 1, 4)), tone = [C(roof), C('#5a80ba')];
      paint(r, (c) => tone[(Math.floor((c.x / L + 0.5) * 5) + Math.floor((c.z / (HD * 2 + 0.7) + 0.5) * 4)) & 1]);
      put(near, m, r.translate(L / 2, 0, 0).rotateZ(-ang).scale(s, 1, 1).translate(0, top, 0.05));
      for (let i = 0; i < 7; i++) put(near, m, ball(trim, 0.17, s * (0.3 + i * 0.55), top - (0.3 + i * 0.55) * (rise / (HW + 0.4)) - 0.12, HD + 0.42, 0));
      put(near, m, cyl('#5fa85a', 0.45, 0.55, 0.5, 7, s * 3.4, 0.6, 2.5), ball('#6db868', 0.62, s * 3.4, 1.15, 2.5), ball('#ff8fa8', 0.15, s * 3.4 + 0.3, 1.5, 2.9, 0), ball('#ffd86a', 0.15, s * 3.4 - 0.35, 1.3, 2.95, 0));
    }
    const back = sink(); back.tri([-HW, houseY + FL * 2, -HD - 0.08], [0, top - 0.1, -HD - 0.08], [HW, houseY + FL * 2, -HD - 0.08], C(wall)); back.tri([-HW, houseY + FL * 2, -HD + 0.02], [HW, houseY + FL * 2, -HD + 0.02], [0, top - 0.1, -HD + 0.02], C(wall));
    put(near, m, back.done(), box('#c9604a', 0.6, 1.7, 0.6, 1.7, top - 0.7, -0.6), box(trim, 0.76, 0.18, 0.76, 1.7, top + 0.2, -0.6));
    for (const s of [-1, 1]) for (const y of [1.45, 1.45 + FL]) { put(near, m, box(trim, 0.12, 1.4, 1.5, s * (HW + 0.1), houseY + y, 0)); put(glows, m, box('#ffd98a', 0.14, 1.1, 1.2, s * (HW + 0.13), houseY + y, 0)); }
    for (const [x, y] of [[-1.8, 1.45], [1.8, 1.45], [-1.8, 1.45 + FL], [1.8, 1.45 + FL]]) { put(near, m, box(trim, 1.4, 1.4, 0.1, x, houseY + y, -HD - 0.12)); put(glows, m, box('#ffd98a', 1.1, 1.1, 0.12, x, houseY + y, -HD - 0.14)); }
    for (let i = 0; i < 9; i++) put(near, m, ball(i % 3 ? '#5fa85a' : '#78bb62', 0.42 + (i % 2) * 0.12, -3 + Math.sin(i * 1.9) * 0.35, houseY + 0.3 + i * 0.55, -HD - 0.2, 0), ball(i % 2 ? '#ff8fa8' : '#fff3df', 0.13, -2.85 + Math.sin(i * 1.9) * 0.5, houseY + 0.45 + i * 0.55, -HD - 0.62, 0));
    // room linings: shaded by hand, because their material ignores the scene's lights
    const list = [], tone = (c, k) => '#' + C(c).multiplyScalar(k).getHexString();
    const room = (x0, x1, y0, h, paper, floor, ...bits) => {
      const w = x1 - x0, cx = (x0 + x1) / 2, z = HD - 0.05, g = [card(paper, w, h, cx, y0 + h / 2, -HD + 0.13), card(tone(floor, 0.95), w, HD * 2, 0, 0, 0).rotateX(-Math.PI / 2).translate(cx, y0 + 0.12, 0), card(tone(paper, 0.7), w, HD * 2, 0, 0, 0).rotateX(Math.PI / 2).translate(cx, y0 + h - 0.12, 0),
        card(tone(paper, 0.84), z * 2, h, 0, 0, 0).rotateY(Math.PI / 2).translate(x0 + 0.12, y0 + h / 2, 0), card(tone(paper, 0.78), z * 2, h, 0, 0, 0).rotateY(-Math.PI / 2).translate(x1 - 0.12, y0 + h / 2, 0), ...bits];
      list.push(mergeGeometries(g));
    };
    const y1 = houseY, y2 = houseY + FL, y3 = houseY + FL * 2;
    room(-HW, 0.45, y1, FL, '#f2cf7c', '#b9774a', box('#4f9a94', 1.9, 0.65, 0.8, -1.7, y1 + 0.45, -1.2), box('#3f827d', 1.9, 0.8, 0.25, -1.7, y1 + 1.05, -1.6), cyl('#d9493f', 0.8, 0.8, 0.05, 10, -1.3, y1 + 0.15, 0.4), box('#8d5533', 0.7, 0.5, 0.5, -0.1, y1 + 0.4, -1.3), ball('#fff3c0', 0.3, -0.1, y1 + 1.1, -1.3));
    room(0.55, HW, y1, FL, '#a8d4c4', '#e8dcc4', box('#fffaf0', 0.9, 1.0, 0.7, 2.6, y1 + 0.6, -1.4), cyl(DARK, 0.25, 0.25, 0.06, 8, 2.6, y1 + 1.13, -1.4), cyl('#d9a766', 0.6, 0.6, 0.1, 9, 1.6, y1 + 0.85, 0.2), cyl('#b9774a', 0.1, 0.1, 0.75, 5, 1.6, y1 + 0.45, 0.2), ball('#e8453c', 0.16, 1.5, y1 + 1.0, 0.2, 0));
    room(-HW, 0.45, y2, FL, '#c4b0e0', '#d9a766', box('#e0589c', 1.4, 0.45, 2.1, -2.3, y2 + 0.4, -0.5), box('#fff3df', 1.2, 0.2, 0.6, -2.3, y2 + 0.7, -1.3), box('#8d5533', 1.5, 1.1, 0.14, -2.3, y2 + 0.7, -1.65), box('#8d5533', 0.9, 1.6, 0.5, -0.3, y2 + 0.9, -1.5));
    room(0.55, HW, y2, FL, '#9ccbe8', '#eef2f4', egg('#fffaf0', 1.0, 0.5, 0.6, 1.9, y2 + 0.55, -0.7), egg('#8fd0ea', 0.8, 0.12, 0.45, 1.9, y2 + 0.95, -0.7), box('#fffaf0', 0.5, 0.8, 0.4, 2.8, y2 + 0.5, -1.5), disc('#dff2fa', 0.4, 10, 2.5, y2 + 1.8, -1.7));
    { // attic
      const q = sink(), a = '#f4b8a0'; q.tri([-HW + 0.3, y3 + 0.12, -HD + 0.14], [HW - 0.3, y3 + 0.12, -HD + 0.14], [0, top - 0.4, -HD + 0.14], C(a)); q.quad([-HW + 0.2, y3 + 0.12, HD], [HW - 0.2, y3 + 0.12, HD], [HW - 0.2, y3 + 0.12, -HD], [-HW + 0.2, y3 + 0.12, -HD], C('#c98f5a'));
      for (const s of [-1, 1]) q.quad([s * (HW - 0.1), y3 + 0.1, HD], [s * (HW - 0.1), y3 + 0.1, -HD], [0, top - 0.32, -HD], [0, top - 0.32, HD], C(tone(a, s > 0 ? 0.72 : 0.82)));
      list.push(mergeGeometries([q.done(), box('#4f9a94', 0.9, 0.7, 0.6, -1.3, y3 + 0.45, -1), box('#f0b83a', 0.95, 0.14, 0.65, -1.3, y3 + 0.85, -1), disc('#bfe6f7', 0.45, 10, 0, y3 + 1.4, -HD + 0.2), ball('#d9493f', 0.3, 1.2, y3 + 0.4, -0.6)]));
    }
    let n = 0;
    for (const g of list) { rooms.push([n, g.attributes.position.count]); n += g.attributes.position.count; }
    roomsMesh = new THREE.Mesh(mergeGeometries(list).applyMatrix4(m), roomsMat);
    roomsBase = roomsMesh.geometry.attributes.color.array.slice();
    group.add(roomsMesh);
  }
  const roomLit = [1, 1, 1, 1, 1];
  function lightRooms() { // k: how brightly each room is lit; only sent to the GPU when it changes
    const c = roomsMesh.geometry.attributes.color;
    rooms.forEach(([at, n], i) => { const k = roomLit[i]; for (let j = at * 3; j < (at + n) * 3; j += 3) { c.array[j] = roomsBase[j] * k; c.array[j + 1] = roomsBase[j + 1] * lerp(k, k * k * 0.9 + 0.08, 0.3); c.array[j + 2] = roomsBase[j + 2] * lerp(1.25, 0.86, clamp01(k)) * k; } });
    c.needsUpdate = true;
  }

  // The marble run: four chutes between two ladders, a cup at the bottom and a lift up the side
  const runYaw = FACE - 0.55, runM = site(RUN[0], 0, RUN[1], runYaw);
  const CHUTES = [[-2.2, 7.3, 2.0, 6.35], [2.4, 5.5, -2.0, 4.55], [-2.4, 3.75, 2.0, 2.8], [2.4, 2.0, -2.3, 0.95]];
  {
    put(near, runM, box(WOOD, 7, 0.24, 2.6, -0.2, 0.12, 0));
    for (const [x, c] of [[-2.9, '#3f7fd6'], [2.9, '#d9493f']]) for (const z of [-0.75, 0.75]) put(near, runM, box(c, 0.26, 8, 0.26, x, 4.1, z), ball(GOLD, 0.24, x, 8.25, z, 0));
    for (const y of [2.3, 4.3, 6.3, 7.8]) for (const x of [-2.9, 2.9]) put(near, runM, box(CREAM, 0.16, 0.16, 1.5, x, y, 0));
    CHUTES.forEach(([x0, y0, x1, y1], i) => {
      const q = sink(), k = C(['#f7c832', '#62b84a', '#f58a2c', '#e0589c'][i]), k2 = k.clone().multiplyScalar(0.82), e = Math.sign(x1 - x0) * 0.4;
      for (const s of [-1, 1]) q.quad([x0 - e, y0 - 0.3 + 0.03, 0], [x1, y1 - 0.3, 0], [x1, y1 + 0.18, s * 0.52], [x0 - e, y0 + 0.18, s * 0.52], s > 0 ? k : k2);
      put(near, runM, q.done());
    });
    put(near, runM, lathe('#7a56c8', [[0.3, 0], [0.75, 0.6], [0.85, 0.62]], 9).translate(-2.5, 7.5, 0), box('#4b3a56', 0.9, 0.5, 1.1, -2.9, 0.45, 0));
    for (const z of [-0.3, 0.3]) put(near, runM, box('#4b3a56', 0.1, 8.4, 0.1, -3.55, 4.2, z), box('#4b3a56', 0.1, 8.4, 0.1, -4.1, 4.2, z));
    put(near, runM, box(GOLD, 0.75, 0.2, 0.8, -3.83, 8.4, 0));
  }
  // xylophone frame, jack's box, tea table, ramp, crayon box, paper, slippers, story book, basket
  const xyloM = site(XYLO[0], 0, XYLO[1], FACE);
  const barLen = (i) => 3.3 - i * 0.2, barX = (i) => (i - 3.5) * 1.12;
  for (const s of [-1, 1]) put(near, xyloM, turn(box(WOOD, 9.2, 0.4, 0.34, 0, 0, 0), 0, s * 0.075).translate(0, 0.32, s * 1.02));
  for (const x of [-4.5, 4.5]) put(near, xyloM, box(WOOD2, 0.4, 0.5, 2.6 - x * 0.08, x, 0.25, 0));
  const jackM = site(JACK[0], 0, JACK[1], FACE - 0.35);
  {
    const s = 2.5, h = 2.3;
    for (const [x, z, ry] of [[0, s / 2, 0], [s / 2, 0, Math.PI / 2], [0, -s / 2, Math.PI], [-s / 2, 0, -Math.PI / 2]]) {
      const q = sink(); starShape(q, 0, 0, 0.1, 0.72, 1, 0, 0, 0, 1, 0, Math.PI / 2, C('#f7c832'), 6, 0.62); starShape(q, 0, 0, 0.12, 0.34, 1, 0, 0, 0, 1, 0, 0, C('#d9493f'), 4, 0.7);
      put(near, jackM, mergeGeometries([box(ry % Math.PI ? '#7a56c8' : '#5b3fa8', s, h, 0.14, 0, 0, 0), box('#f7c832', s + 0.1, 0.18, 0.2, 0, h / 2 - 0.09, 0.02), box('#f7c832', s + 0.1, 0.18, 0.2, 0, -h / 2 + 0.09, 0.02), q.done()]).rotateY(ry).translate(x, h / 2 + 0.03, z));
    }
    put(near, jackM, box('#2a2040', s - 0.2, 0.1, s - 0.2, 0, 0.8, 0));
  }
  const teaM = site(TEA[0], 0, TEA[1], inward(TEA));
  put(low, teaM, turn(cyl('#f3dcae', 4.4, 4.4, 0.06, 18), 0).translate(0, 0.04, 0), prep(new THREE.RingGeometry(3.7, 4.2, 18), C('#d9493f')).rotateX(-Math.PI / 2).translate(0, 0.085, 0));
  put(near, teaM, cyl('#fff3df', 1.75, 1.75, 0.22, 14, 0, 1.35, 0), cyl('#e88f7c', 1.85, 1.95, 0.35, 14, 0, 1.2, 0), cyl(WOOD, 0.35, 0.7, 1.1, 8, 0, 0.6, 0), cyl('#fffaf0', 0.7, 0.55, 0.12, 10, 0.2, 1.52, -0.7), cyl('#f4b8c8', 0.55, 0.55, 0.35, 10, 0.2, 1.74, -0.7), cyl('#fffaf0', 0.42, 0.5, 0.28, 10, 0.2, 2.02, -0.7), ball('#d9493f', 0.14, 0.2, 2.26, -0.7, 0));
  shade(TEA[0], TEA[1], 9.4, 9.4);
  // car ramp: three lanes off a pile of books
  const RAMP_YAW = Math.atan2(P(41, 23)[0] - P(39, 23)[0], P(41, 23)[1] - P(39, 23)[1]), rampM = site(RAMP[0], 0, RAMP[1], RAMP_YAW + Math.PI);
  const rampY = (z) => (z < -2.6 ? 3.35 : z < 1.6 ? lerp(3.35, 0.14, smoothstep(-3.4, 2.4, z) * 1.0) : 0.14);
  {
    const q = sink(), cols = [C('#e8bd80'), C('#dcae6e')], n = 12;
    const y = (z) => rampY(z);
    for (let i = 0; i < n; i++) { const z0 = lerp(-6.2, 3, i / n), z1 = lerp(-6.2, 3, (i + 1) / n); for (let l = 0; l < 3; l++) q.quad([-2.1 + l * 1.4, y(z0), z0], [-2.1 + l * 1.4, y(z1), z1], [-0.7 + l * 1.4, y(z1), z1], [-0.7 + l * 1.4, y(z0), z0], cols[l % 2]); for (const s of [-2.1, 2.1]) { q.quad([s, y(z0) - 0.2, z0], [s, y(z1) - 0.2, z1], [s, y(z1) + 0.3, z1], [s, y(z0) + 0.3, z0], C('#c95240')); q.quad([s, y(z0) + 0.3, z0], [s, y(z1) + 0.3, z1], [s, y(z1) - 0.2, z1], [s, y(z0) - 0.2, z0], C('#c95240')); } }
    put(low, rampM, q.done());
    [['#3f7596', 1.0], ['#e0a53a', 0.8], ['#8a5672', 0.75], ['#4d9470', 0.6]].reduce((yy, [c, h], i) => { put(low, rampM, box(c, 4.6, h, 3.4, (i % 2) * 0.2, yy + h / 2, -4.6 - (i % 2) * 0.2), box('#fff6e2', 4.4, h - 0.24, 3.3, (i % 2) * 0.2 + 0.2, yy + h / 2, -4.5)); return yy + h; }, 0);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) put(low, rampM, card((i + j) % 2 ? DARK : '#fffaf0', 0.7, 0.4, -1.75 + i * 0.7, 0, 0).rotateX(-Math.PI / 2).translate(0, 0.07, 5.1 + j * 0.4)); // finish line
    for (const s of [-1, 1]) put(low, rampM, cyl(s > 0 ? RED : TEAL, 0.14, 0.14, 2.6, 6, s * 2.4, 1.3, 5.3), ball(GOLD, 0.25, s * 2.4, 2.7, 5.3, 0));
    const f = sink(); for (let i = 0; i < 6; i++) { const x = -2.1 + i * 0.7; f.tri([x, 2.5, 5.3], [x + 0.7, 2.5, 5.3], [x + 0.35, 1.8, 5.3], C(RAINBOW[i])); f.tri([x, 2.5, 5.3], [x + 0.35, 1.8, 5.3], [x + 0.7, 2.5, 5.3], C(RAINBOW[i])); } put(low, rampM, f.done());
    shade(...V(Math.cos(40 * DEG) * 23.2 + 2.4, Math.sin(40 * DEG) * 23.2 - 3.8), 7, 7, RAMP_YAW);
  }
  const PW = 3.7, PH = 2.75, PS = 0.62, PYAW = FACE + 0.22; // right way up from the home view
  const paperM = site(PAPER[0], 0, PAPER[1], PYAW, PS);
  put(low, paperM, card('#fffdf5', PW * 2, PH * 2, 0, 0, 0).rotateX(-Math.PI / 2).translate(0, 0.05, 0));
  // slippers, a picture book of our own lying open, a yarn basket, scattered beads and buttons
  for (const s of [-1, 1]) {
    const m = site(SLIPPERS[0] + s * 1.9, 0, SLIPPERS[1] + s * 0.6, inward(SLIPPERS) + s * 0.16);
    put(low, m, egg('#5a7fc0', 1.55, 0.5, 3.4, 0, 0.4, 0), egg('#7f9fd8', 1.6, 1.35, 1.9, 0, 0.9, 1.4), egg('#2f3f6a', 1.15, 0.7, 0.5, 0, 1.25, -0.35), ball('#fff3df', 0.55, 0, 2.2, 1.7), box('#4a69a4', 2.4, 0.2, 5.6, 0, 0.12, 0));
    shade(SLIPPERS[0] + s * 1.9, SLIPPERS[1] + s * 0.6, 5, 9, inward(SLIPPERS));
  }
  {
    const m = site(STORY[0], 0, STORY[1], inward(STORY) + 0.3), q = sink();
    put(low, m, box('#c9503f', 8.6, 0.2, 5.8, 0, 0.1, 0));
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { const y = (k) => 0.25 + Math.sin(k / 4 * Math.PI) * 0.3; q.quad([s * i * 1.02, y(i), 2.7], [s * (i + 1) * 1.02, y(i + 1), 2.7], [s * (i + 1) * 1.02, y(i + 1), -2.7], [s * i * 1.02, y(i), -2.7], C(i ? '#fff8e6' : '#efe2c4')); }
    put(low, m, q.done(), prep(new THREE.CircleGeometry(1.2, 14), C('#f7c832')).rotateX(-Math.PI / 2).translate(-2, 0.62, -0.7), prep(new THREE.CircleGeometry(1.5, 3, -0.52), C('#4d9470')).rotateX(-Math.PI / 2).translate(-1.4, 0.64, 0.9), prep(new THREE.CircleGeometry(1.0, 3, -0.52), C('#3f7596')).rotateX(-Math.PI / 2).translate(-2.8, 0.65, 1.1), ...[0, 1, 2, 3, 4].map((i) => box('#8b8296', i === 4 ? 1.6 : 2.8, 0.03, 0.2, i === 4 ? 1.4 : 2, 0.62, -1.7 + i * 0.75)));
    shade(STORY[0], STORY[1], 11, 8, inward(STORY));
    const b = site(BASKET[0], 0, BASKET[1], 0);
    put(low, b, cyl('#c99a5c', 2.5, 2.0, 2.0, 12, 0, 1, 0), cyl('#b08048', 2.6, 2.6, 0.35, 12, 0, 2, 0), ball('#e0589c', 1.1, -0.8, 2.5, 0.5), ball('#2fa8a0', 1.0, 0.9, 2.45, 0.4), ball('#f7c832', 0.95, 0.1, 2.5, -0.9), turn(cyl('#e8bd80', 0.1, 0.1, 4.4, 5), 0.5, 0, 0.4).translate(-0.3, 3.1, 0.2), turn(cyl('#e8bd80', 0.1, 0.1, 4.4, 5), -0.4, 0, 0.7).translate(-0.4, 3.1, 0.2));
    shade(BASKET[0], BASKET[1], 7, 7);
  }
  for (let i = 0; i < 34; i++) { // beads, buttons and wooden shapes on the rug, off the train's and the cat's paths
    const inner = i % 3 === 0, a = rand() * 360, r = inner ? lerp(3, 9.6, rand()) : lerp(20.8, 28, rand()), [x, z] = P(a, r), c = RAINBOW[i % 8];
    const clash = [HOUSE, RUN, JACK, XYLO, BLOCKS, TOPSPOT, CUSHION, TEA, PAPER, RAMP, SLIPPERS, STORY, BASKET, SNAIL, PROJ, CUPS, ...BALLS].some(([u, v]) => Math.hypot(x - u, z - v) < (inner ? 3.4 : 5));
    if (clash) continue;
    if (i % 2) low.push(cyl(c, 0.42, 0.42, 0.14, 7, x, 0.07, z), cyl(C(c).multiplyScalar(0.7), 0.1, 0.1, 0.16, 4, x - 0.12, 0.08, z), cyl(C(c).multiplyScalar(0.7), 0.1, 0.1, 0.16, 4, x + 0.12, 0.08, z)); else low.push(ball(c, 0.3, x, 0.3, z));
  }
  // The cat's cushion
  low.push(egg('#d8604f', 4.6, 0.95, 4.6, CUSHION[0], 0.7, CUSHION[1], 2), prep(new THREE.TorusGeometry(4.3, 0.28, 5, 22), C('#f3dcae')).rotateX(Math.PI / 2).translate(CUSHION[0], 0.75, CUSHION[1]));
  shade(CUSHION[0], CUSHION[1], 12, 12);
  // The snail night light, and the star projector's stand
  const snailM = site(SNAIL[0], 0, SNAIL[1], inward(SNAIL) + 0.9);
  put(low, snailM, cyl(WOOD, 1.5, 1.7, 0.4, 12, 0, 0.2, 0));
  shade(SNAIL[0], SNAIL[1], 5.5, 5.5);
  const projM = site(PROJ[0], 0, PROJ[1], 0);
  for (let i = 0; i < 3; i++) put(low, projM, turn(cyl(WOOD2, 0.14, 0.18, 1.9, 5), 0.45).translate(0, 0.85, 0.8).rotateY(i * TAU / 3));
  shade(PROJ[0], PROJ[1], 5, 5);

  // ---------------------------------------------------------- puppets: toy box A casts shadows (on the inner rug), B does not
  const A = makePuppet(group, toyMat, true), B = makePuppet(group, toyMat, false);

  // --- tin robots: Tock the barrel, Pim the tall one, Gruff the square one
  const bots = [['#d9493f', '#f0b83a', 0], ['#3f7fd6', '#e8f0f2', 1], ['#4d9470', '#f58a2c', 2]].map(([main, trim, kind], i) => {
    const o = A.rig(), steel = '#aeb8c4', tall = [0, 0.35, -0.1][kind], w = [0.62, 0.46, 0.78][kind], by = 0.62;
    const body = A.part(o, 0, by, 0, ...(kind === 0 ? [lathe(main, [[0.4, 0], [0.66, 0.3], [0.7, 0.65], [0.6, 1.0], [0.4, 1.15]], 9)] : kind === 1 ? [cyl(main, 0.46, 0.52, 1.5, 9, 0, 0.75, 0), cyl(trim, 0.54, 0.54, 0.12, 9, 0, 0.45, 0), cyl(trim, 0.52, 0.52, 0.12, 9, 0, 1.05, 0)] : [box(main, 1.5, 1.05, 1.0, 0, 0.52, 0), box(trim, 1.56, 0.12, 1.06, 0, 0.1, 0)]),
      disc(CREAM, kind === 1 ? 0.24 : 0.32, 10, 0, 0.62, kind === 0 ? 0.72 : kind === 1 ? 0.55 : 0.52), box(DARK, 0.05, 0.24, 0.02, 0.06, 0.68, kind === 0 ? 0.74 : kind === 1 ? 0.57 : 0.54), ...[-1, 1].map((s) => ball(trim, 0.17, s * w, 0.95 + tall, 0)));
    const head = A.part(o, 0, by + 1.15 + tall, 0, ...(kind === 0 ? [lathe(trim, [[0.46, 0.08], [0.48, 0.3], [0.32, 0.56], [0, 0.66]], 9), cyl(steel, 0.05, 0.05, 0.4, 4, 0, 0.8, 0), ball(main, 0.13, 0, 1.05, 0, 0)] : kind === 1 ? [box(trim, 0.7, 0.56, 0.6, 0, 0.36, 0), ...[-1, 1].map((s) => turn(cyl(steel, 0.04, 0.04, 0.45, 4), 0, 0, -s * 0.5).translate(s * 0.3, 0.8, 0)), ...[-1, 1].map((s) => ball(main, 0.1, s * 0.42, 1.0, 0, 0))] : [box(trim, 0.95, 0.62, 0.8, 0, 0.36, 0), cyl(steel, 0.3, 0.36, 0.2, 8, 0, 0.74, 0), box(main, 0.12, 0.3, 0.5, -0.54, 0.38, 0), box(main, 0.12, 0.3, 0.5, 0.54, 0.38, 0)]),
      cyl(steel, 0.2, 0.2, 0.16, 6, 0, 0.02, 0), ...[-1, 1].flatMap((s) => { const z = [0.44, 0.31, 0.41][kind], y = 0.38; return [disc('#fffbe8', 0.14, 8, s * 0.17, y, z + 0.02), disc(DARK, 0.07, 6, s * 0.17, y, z + 0.04)]; }), box(DARK, 0.26, 0.05, 0.03, 0, 0.17, [0.46, 0.32, 0.42][kind]));
    const arm = (s) => A.part(o, s * w, by + 0.95 + tall, 0, box(steel, 0.16, 0.7, 0.18, s * 0.12, -0.36, 0), prep(new THREE.TorusGeometry(0.15, 0.06, 4, 7, Math.PI * 1.4), C(trim)).rotateY(Math.PI / 2).rotateX(2.4).translate(s * 0.12, -0.82, 0));
    const leg = (s) => A.part(o, s * 0.27, by + 0.1, 0, box(steel, 0.2, 0.5, 0.22, 0, -0.26, 0), box(main, 0.36, 0.22, 0.62, 0, -0.6, 0.08));
    const key = A.part(o, 0, by + 0.65, -0.55, cyl(steel, 0.06, 0.06, 0.35, 5).rotateX(Math.PI / 2).translate(0, 0, -0.12), ...[-1, 1].map((s) => prep(new THREE.TorusGeometry(0.19, 0.06, 4, 8), C(GOLD)).translate(s * 0.22, 0, -0.32)));
    const p = [[0.4, -3.2], [-2.4, 1.0], [3.3, -2.4]][i], [x, z] = V(...p);
    return { o, body, head, al: arm(-1), ar: arm(1), ll: leg(-1), lr: leg(1), key, x, z, h: FACE + i * 2.1, want: FACE + i * 2.1, pause: 0, phase: i, wind: 0, bump: 0, v: 1.05 + i * 0.12, dizzy: 0 };
  });

  // --- the jack-in-the-box: Boing, a teal somebody with three springy horns
  const jack = A.rig(JACK[0], 0, JACK[1], FACE - 0.35);
  const jackLid = A.part(jack, 0, 2.36, -1.2, box('#7a56c8', 2.6, 0.16, 2.6, 0, 0.08, 1.25), box('#f7c832', 2.7, 0.1, 0.24, 0, 0.12, 2.45), ball(RED, 0.18, 0, 0.16, 2.5, 0));
  const jackCrank = A.part(jack, 1.36, 1.2, 0, cyl('#aeb8c4', 0.08, 0.08, 0.4, 5).rotateZ(Math.PI / 2).translate(0.15, 0, 0), box('#aeb8c4', 0.1, 0.75, 0.14, 0.34, 0.32, 0), ball(RED, 0.18, 0.52, 0.66, 0, 0));
  const jackBody = A.part(jack, 0, 0.9, 0);
  const jackSpring = A.part(jackBody, 0, 0, 0, prep(new THREE.TubeGeometry(new (class extends THREE.Curve { getPoint(t, v = new THREE.Vector3()) { const a = t * TAU * 5; return v.set(Math.cos(a) * 0.5, t, Math.sin(a) * 0.5); } })(), 36, 0.09, 3), C('#c4ccd6')));
  const jackHead = A.part(jackBody, 0, 1, 0, ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => turn(cone(i % 2 ? '#f7c832' : '#fff3df', 0.34, 0.85, 4, 0, 0.42, 0), 1.35, (i / 9) * TAU).translate(0, 0.2, 0)), egg('#2fa8a0', 0.88, 0.84, 0.8, 0, 1.0, 0, 2), ball('#ff7f6a', 0.24, 0, 0.98, 0.84),
    ...[-1, 1].flatMap((s) => [egg('#ffffff', 0.22, 0.27, 0.1, s * 0.34, 1.26, 0.68), ball(DARK, 0.11, s * 0.31, 1.26, 0.78, 0), egg('#f59aa0', 0.17, 0.12, 0.08, s * 0.56, 0.86, 0.6)]), egg('#8a2f4a', 0.36, 0.16, 0.08, 0, 0.62, 0.7), box('#ffffff', 0.4, 0.07, 0.1, 0, 0.7, 0.72));
  const horns = [-1, 0, 1].map((s) => A.part(jackHead, s * 0.42, 1.68 - Math.abs(s) * 0.14, 0, turn(cyl('#f7c832', 0.06, 0.09, 0.7, 5), 0, 0, -s * 0.35).translate(s * 0.13, 0.32, 0), ball(['#e0589c', '#7a56c8', '#f58a2c'][s + 1], 0.22, s * 0.27, 0.76, 0)));
  const mitts = [-1, 1].map((s) => A.part(jackHead, s * 0.6, 0.12, 0, turn(cyl('#7a56c8', 0.12, 0.15, 0.9, 5), 0, 0, -s * 1.1).translate(s * 0.4, 0.2, 0), ball('#fff3df', 0.25, s * 0.9, 0.42, 0)));
  jackBody.visible = false;

  // --- alphabet blocks. Straight up they read HI / FUN / PLAY; then two more ways to stack them
  const BS = 1.42;
  const blockSets = [
    [[-1.5, 0], [-0.5, 0], [0.5, 0], [1.5, 0], [-1, 1], [0, 1], [1, 1], [-0.5, 2], [0.5, 2]],
    [[-1.5, 0], [-0.5, 0], [0.5, 0], [1.5, 0], [-0.5, 1], [0.5, 1], [1.5, 1], [0.5, 2], [1.5, 2]],
    [[-1, 0], [0, 0], [1, 0], [-1, 1], [1, 1], [-1, 2], [1, 2], [0, 1], [0, 2]],
  ].map((s, k) => s.map(([x, y], i) => [x * BS * 1.03, (y + 0.5) * BS, ((i * 7) % 3 - 1) * 0.05, ((i * 5 + k) % 3 - 1) * 0.07]));
  const blockRoot = A.rig(BLOCKS[0], 0, BLOCKS[1], FACE + 0.1);
  const blocks = ['P', 'L', 'A', 'Y', 'F', 'U', 'N', 'H', 'I'].map((ch, i) => {
    const col = RAINBOW[(i * 3 + 1) % 8], g = [box('#ecca96', BS, BS, BS, 0, 0, 0)], f = BS / 2;
    for (let k = 0; k < 4; k++) g.push(mergeGeometries([card(col, BS * 0.84, BS * 0.84, 0, 0, f + 0.012), card('#fff6e2', BS * 0.68, BS * 0.68, 0, 0, f + 0.022), letter(ch, col, BS * 0.46, f + 0.034)]).rotateY(k * Math.PI / 2));
    const q = sink(); starShape(q, 0, 0, f + 0.022, BS * 0.32, 1, 0, 0, 0, 1, 0, 0, C('#fff6e2'), 4 + (i % 3), 0.55);
    for (const k of [-1, 1]) g.push(mergeGeometries([card(col, BS * 0.84, BS * 0.84, 0, 0, f + 0.012), q.done()]).rotateX(k * Math.PI / 2));
    const o = A.part(blockRoot, ...blockSets[0][i].slice(0, 3), ...g);
    o.rotation.y = blockSets[0][i][3];
    return o;
  });
  // where each lands when the pile goes over: spread out, none touching, all clear of the track
  const FALLEN = [[-2.9, -0.7, 0.4], [-1.4, 1.3, 1.2], [0.5, -1.5, 0.2], [2.7, -0.3, 2.1], [-3.0, 1.5, 0.9], [0.4, 1.7, 1.7], [2.2, 1.6, 0.5], [-1.0, -0.6, 2.6], [-1.5, -2.6, 1.1]];
  let blockSet = 0;

  // --- xylophone bars, low to high
  const xylo = A.rig(XYLO[0], 0, XYLO[1], FACE);
  const bars = RAINBOW.map((c, i) => A.part(xylo, barX(i), 0.62, 0, box(c, 0.94, 0.2, barLen(i), 0, 0, 0), ...[-1, 1].map((s) => cyl('#fff3df', 0.11, 0.11, 0.08, 6, 0, 0.14, s * barLen(i) * 0.36))));
  const mallets = [-1, 1].map((s) => { const o = A.part(xylo, 0, 0.72, 0, cyl('#e8bd80', 0.07, 0.07, 2.6, 5).rotateX(Math.PI / 2).translate(0, 0, 1.3), ball(s > 0 ? '#f7c832' : '#e0589c', 0.26, 0, 0, 0)); return o; });
  function parkMallets() { mallets.forEach((m, i) => { m.position.set(i ? 5.6 : -5.6, 0.27, 0.6); m.rotation.set(0, i ? 0.25 : -0.3, 0); }); }
  parkMallets();

  // --- the paper plane
  const plane = A.rig();
  {
    const q = sink(), w = C('#fffdf5'), g = C('#dfe5ee'), b = C('#4f8fd0');
    for (const s of [-1, 1]) { q.tri([0, 0, 1.7], [s * 1.15, 0.22, -1.2], [0, 0, -1.2], w); q.tri([s * 0.02, 0, 1.7], [s * 0.05, 0, -1.2], [0, -0.55, -1.0], g); q.tri([s * 0.35, 0.09, 0.2], [s * 0.95, 0.2, -1.0], [s * 0.7, 0.155, -1.0], b); }
    plane.userData.body = A.part(plane, 0, 0, 0, q.done());
  }

  // --- toy box B: tea guests, race cars, balls, cups, crayons, and whoever lives in the furniture
  const tea = B.rig(TEA[0], 0, TEA[1], inward(TEA));
  const cup = (o, x, y, z, c) => B.part(o, x, y, z, lathe(c, [[0.18, 0], [0.32, 0.1], [0.38, 0.42]], 8), prep(new THREE.CircleGeometry(0.33, 8), C('#a8643c')).rotateX(-Math.PI / 2).translate(0, 0.34, 0));
  const stitch = (x, y, z, c = DARK) => mergeGeometries([box(c, 0.05, 0.3, 0.04, x, y, z), box(c, 0.16, 0.05, 0.04, x, y + 0.08, z), box(c, 0.16, 0.05, 0.04, x, y - 0.08, z)]);
  const eyes = (x, y, z, r = 0.12) => [-1, 1].map((s) => ball(DARK, r, s * x, y, z, 0));
  const sitter = (a, col, belly) => { // round body and stubby legs, on the picnic cloth, facing the table
    const o = B.part(tea, Math.sin(a) * 3.15, 0, Math.cos(a) * 3.15); o.rotation.y = a + Math.PI;
    const body = B.part(o, 0, 0, 0, egg(col, 1.0, 1.2, 0.95, 0, 1.15, 0, 1), egg(belly, 0.68, 0.85, 0.3, 0, 1.1, 0.75), ...[-1, 1].flatMap((s) => [egg(col, 0.38, 0.38, 0.75, s * 0.62, 0.4, 0.75), disc(belly, 0.26, 8, s * 0.62, 0.42, 1.5)]), turn(egg(col, 0.28, 0.62, 0.28, 0, -0.45, 0), -0.8, 0, 0.35).translate(-0.85, 1.75, 0.2));
    const arm = B.part(body, 0.85, 1.75, 0.2, turn(egg(col, 0.28, 0.62, 0.28, 0, -0.45, 0), -0.75, 0, -0.1));
    return { o, body, arm, a };
  };
  const guests = [sitter(Math.PI * 0.86, '#a99ad0', '#e8b7c4'), sitter(-Math.PI * 0.62, '#8fcfb0', '#f8f0d8'), sitter(Math.PI * 0.36, '#f0b04a', '#fbe3b0')];
  // Button the patchwork elephant, Clover the lop-eared rabbit, Maple the small giraffe
  guests[0].head = B.part(guests[0].body, 0, 2.3, 0.25, egg('#a99ad0', 0.85, 0.8, 0.75, 0, 0.45, 0), ...[-1, 1].map((s) => egg('#e8b7c4', 0.62, 0.72, 0.12, s * 1.15, 0.5, -0.05)), ...[-1, 1].map((s) => egg('#a99ad0', 0.7, 0.8, 0.12, s * 1.15, 0.5, -0.14)), turn(cyl('#a99ad0', 0.2, 0.3, 0.8, 7), 0.45).translate(0, 0.05, 0.85), turn(cyl('#a99ad0', 0.16, 0.2, 0.5, 7), 1.6).translate(0, -0.28, 1.2), ...eyes(0.36, 0.66, 0.66), card('#f3c06a', 0.5, 0.5, 0.3, 1.02, 0.45), stitch(-0.45, 1.0, 0.52));
  guests[1].head = B.part(guests[1].body, 0, 2.3, 0.2, egg('#8fcfb0', 0.75, 0.72, 0.7, 0, 0.42, 0), ...[-1, 1].flatMap((s) => [turn(egg('#8fcfb0', 0.3, 0.95, 0.16, 0, -0.75, 0), 0, 0, s * 0.45).translate(s * 0.6, 0.85, 0), turn(egg('#f6c0cc', 0.17, 0.7, 0.1, 0, -0.78, 0.12), 0, 0, s * 0.45).translate(s * 0.6, 0.85, 0)]), egg('#f8f0d8', 0.36, 0.26, 0.24, 0, 0.24, 0.6), ball('#e0607a', 0.1, 0, 0.38, 0.83, 0), ...eyes(0.3, 0.58, 0.62), stitch(0, 0.92, 0.58, '#4d8a70'));
  guests[2].head = B.part(guests[2].body, 0, 2.2, 0.1, cyl('#f0b04a', 0.3, 0.42, 1.3, 8, 0, 0.45, 0), egg('#f0b04a', 0.5, 0.48, 0.55, 0, 1.4, 0.05), egg('#fbe3b0', 0.36, 0.3, 0.42, 0, 1.24, 0.5), ...eyes(0.36, 1.56, 0.36), ...[-1, 1].flatMap((s) => [cyl('#b06a30', 0.05, 0.05, 0.36, 4, s * 0.18, 1.98, 0), ball('#b06a30', 0.12, s * 0.18, 2.2, 0, 0), turn(egg('#f0b04a', 0.12, 0.3, 0.08, 0, 0.2, 0), 0, 0, -s * 1.2).translate(s * 0.4, 1.6, 0)]), ...[[0.28, 0.3, 0.26], [-0.24, 0.65, 0.24], [0.1, 0.9, 0.3], [-0.34, 0.1, 0.18]].map(([x, y, z]) => ball('#c9743a', 0.15, x, y, z, 0)));
  guests.forEach((g, i) => { g.cup = cup(tea, Math.sin(g.a) * 1.15, 1.47, Math.cos(g.a) * 1.15, ['#4f8fd0', '#e0589c', '#62b84a'][i]); g.cupHome = g.cup.position.clone(); });
  const pot = B.part(tea, -0.55, 1.46, 0.35, lathe('#7a56c8', [[0.35, 0], [0.6, 0.25], [0.55, 0.6], [0.25, 0.75]], 9), ball(GOLD, 0.13, 0, 0.85, 0, 0), turn(cyl('#7a56c8', 0.08, 0.15, 0.6, 5), 0, 0, -0.9).translate(0.7, 0.5, 0), prep(new THREE.TorusGeometry(0.24, 0.06, 4, 8), C('#7a56c8')).translate(-0.62, 0.42, 0));

  const racers = [['#e8453c', '#fff3df', 0], ['#2fa8a0', '#f7c832', 1], ['#f58a2c', '#7a56c8', 2]].map(([c, c2, i]) => {
    const o = B.rig(), body = B.part(o, 0, 0, 0, ...(i === 0 ? [egg(c, 0.55, 0.36, 1.05, 0, 0.5, 0), egg(c2, 0.34, 0.3, 0.4, 0, 0.82, -0.15)] : i === 1 ? [box(c, 1.0, 0.62, 1.8, 0, 0.6, 0), box(c2, 0.9, 0.4, 1.1, 0, 1.08, -0.2), box(DARK, 0.92, 0.26, 0.9, 0, 1.06, -0.18)] : [box(c, 1.0, 0.5, 1.9, 0, 0.5, 0), egg(c2, 0.45, 0.42, 0.5, 0, 0.85, 0.35), box(c, 1.1, 0.12, 0.4, 0, 1.05, -0.85), box(c, 0.1, 0.4, 0.2, 0.4, 0.88, -0.85), box(c, 0.1, 0.4, 0.2, -0.4, 0.88, -0.85)]),
      disc('#fffaf0', 0.24, 8, 0, 0, 0).rotateX(-Math.PI / 2 + 0.5).translate(0, i === 0 ? 0.82 : 0.95, 0.72), ...[-0.55, 0.55].flatMap((z) => [-1, 1].map((s) => wheel(DARK, 0.32, 0.2, s * 0.5, 0.32, z, c2))));
    return { o, body, lane: (i - 1) * 1.4, z: -5.0 };
  });
  const placeRacer = (r) => { const y = rampY(r.z) - 0.02, y1 = rampY(r.z + 0.6), y0 = rampY(r.z - 0.6), s = Math.sin(RAMP_YAW + Math.PI), c = Math.cos(RAMP_YAW + Math.PI); r.o.position.set(RAMP[0] + c * r.lane + s * r.z, Math.max(y, 0.02) - (r.z > 3 ? 0.12 : 0), RAMP[1] - s * r.lane + c * r.z); r.o.rotation.set(Math.atan2(y0 - y1, 1.2), RAMP_YAW + Math.PI, 0); };

  const BALL_R = 1.05;
  const balls = [['#e8453c', '#fff3df', '#3f7fd6'], ['#f7c832', '#62b84a', '#f7c832'], ['#e0589c', '#7ac8e8', '#fff3df']].map((cols, i) => {
    const g = prep(new THREE.SphereGeometry(BALL_R, 12, 8)), cc = cols.map(C);
    paint(g, (c) => (i === 1 ? cc[Math.abs(c.y) < 0.3 ? 1 : 0] : cc[Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / TAU) * 6) % 3]));
    const o = B.rig(BALLS[i][0], BALL_R, BALLS[i][1]); B.part(o, 0, 0, 0, g); o.rotation.set(0.4, i, 0.3);
    return { o, home: o.position.clone() };
  });
  const cupRoot = B.rig(CUPS[0], 0, CUPS[1], inward(CUPS));
  const cups = [['#e8453c', 1.25, 0], ['#f7c832', 1.05, 1.5], ['#3f7fd6', 0.85, 2.8]].map(([c, r, y]) => { const o = B.part(cupRoot, 0, y, 0, lathe(c, [[r, 0], [r * 0.76, r * 1.2], [0, r * 1.2]], 11), lathe('#fff3df', [[r * 1.03, 0], [r * 0.98, r * 0.22]], 11)); return { o, y, r }; });
  let cupsDown = false;

  const CRAYONS = ['#e8453c', '#f0a02c', '#3f9a4c', '#3f7fd6', '#7a4a86'];
  const crayonRoot = B.rig(PAPER[0], 0, PAPER[1], PYAW); crayonRoot.scale.setScalar(PS);
  const crayons = CRAYONS.map((c, i) => { const o = B.part(crayonRoot, 0, 0, 0, cone(c, 0.2, 0.5, 7, 0, 0, 0).rotateX(Math.PI).translate(0, 0.25, 0), cyl(c, 0.26, 0.26, 2.1, 7, 0, 1.55, 0), cyl('#fff3df', 0.272, 0.272, 1.5, 7, 0, 1.6, 0), cyl(c, 0.276, 0.276, 0.7, 7, 0, 1.6, 0)); return { o, home: [-2.7 + i * 1.35, 0.26, PH + 0.8 + (i % 2) * 0.75, 0.1 - i * 0.07] }; });
  const parkCrayon = (c) => { const [x, y, z, yaw] = c.home; c.o.position.set(x - Math.sin(yaw + Math.PI / 2) * 1.3, y, z - Math.cos(yaw + Math.PI / 2) * 1.3); c.o.rotation.set(Math.PI / 2, yaw + Math.PI / 2, 0); };
  crayons.forEach(parkCrayon);

  // The sock in the toy chest, the worm in the bookcase, the dust bunnies under the bed
  const chest = B.rig(CHEST.x, CHEST.h - 0.3, CHEST.z);
  const chestLid = B.part(chest, -CHEST.d / 2, 0.1, 0, box('#d0654a', CHEST.d + 0.9, 1.2, CHEST.w + 1.4, CHEST.d / 2, 0.6, 0), box('#f0b83a', 0.3, 1.5, 2, CHEST.d + 0.5, 0.2, 0), ...[-1, 1].map((s) => box('#a84634', CHEST.d + 1.1, 1.36, 1, CHEST.d / 2, 0.6, s * 6)));
  const sock = B.part(chest, 0.4, -7, 0);
  const sockSegs = [0, 1, 2, 3].map((i, _, a) => i), sockNodes = [];
  sockSegs.forEach((i) => sockNodes.push(B.part(i ? sockNodes[i - 1] : sock, 0, i ? 1.7 : 0, 0, cyl(i % 2 ? '#fff3df' : '#4f9a94', 1.0, 1.05, 1.75, 9, 0, 0.85, 0))));
  const sockHead = B.part(sockNodes[3], 0, 1.6, 0, egg('#4f9a94', 1.75, 0.75, 1.3, 0.75, 0.75, 0), ...[-1, 1].flatMap((s) => [ball('#fff6e2', 0.42, 0.7, 1.45, s * 0.6), ball(DARK, 0.2, 1.02, 1.52, s * 0.62, 0)]), ...[-0.5, 0, 0.5].map((z) => turn(cone('#e8453c', 0.24, 1.1, 4, 0, 0, 0), 0, 0, 0.5).translate(-0.3, 1.75, z)));
  const sockJaw = B.part(sockNodes[3], 0.2, 1.7, 0, egg('#e88f7c', 1.6, 0.35, 1.1, 0.7, -0.1, 0));
  sock.visible = false;
  const WORM = [SHELF.x - 2.2, 8.0, -51.2];
  const worm = B.rig(...WORM);
  const wormBook = B.part(worm, 0, 0, 0, box('#e8735a', 5.5, 4.9, 1.5, -1.2, 2.45, 0), box('#f7e3b8', 0.1, 0.35, 1.1, 1.6, 3.9, 0), box('#f7e3b8', 0.1, 0.35, 1.1, 1.6, 1, 0), prep(new THREE.CircleGeometry(0.5, 9), C(DARK)).rotateY(Math.PI / 2).translate(1.6, 2.5, 0));
  const wormBits = []; for (let i = 0; i < 4; i++) wormBits.push(B.part(i ? wormBits[i - 1] : worm, i ? 0.62 : 1.2, i ? 0 : 2.5, 0, egg(i % 2 ? '#b8d860' : '#9cc848', 0.45, 0.42, 0.42, 0.2, 0, 0)));
  const wormHead = B.part(wormBits[3], 0.6, 0.1, 0, ball('#b8d860', 0.55, 0.2, 0.1, 0), ...[-1, 1].flatMap((s) => [prep(new THREE.TorusGeometry(0.2, 0.05, 4, 8), C(DARK)).rotateY(Math.PI / 2).translate(0.7, 0.25, s * 0.24), prep(new THREE.CircleGeometry(0.18, 7), C('#ffffff')).rotateY(Math.PI / 2).translate(0.69, 0.25, s * 0.24), ball(DARK, 0.08, 0.72, 0.25, s * 0.24, 0)]), ball('#e0607a', 0.1, 0.72, -0.08, 0, 0));
  wormBits[0].visible = false;
  const BUNNY_HOME = [[6, -39], [11, -40], [16, -39.5]];
  const bunnies = BUNNY_HOME.map(([x, z], i) => { const o = B.rig(x, FLOOR, z), f = '#c9c2d6'; B.part(o, 0, 0, 0, ball(f, 1.1, 0, 1.0, 0), ...[0, 1, 2, 3, 4].map((k) => turn(cone('#b5aec6', 0.4, 0.9, 4, 0, 1.2, 0), 0, 0, 0.7 + k * 0.5).rotateY(k * 1.3).translate(0, 1.0, 0)), ...[-1, 1].flatMap((s) => [turn(egg(f, 0.22, 0.75, 0.16, 0, 0.6, 0), 0, 0, -s * 0.25).translate(s * 0.35, 1.8, 0), ball('#ffffff', 0.24, s * 0.4, 1.3, 0.9, 0), ball(DARK, 0.13, s * 0.4, 1.3, 1.08, 0)])); o.visible = false; return o; });

  // The desk lamp clipped to the bed post, and the snail
  const lampRoot = B.rig(BED.x, 11.8, BED.z - 1, Math.atan2(LAMP.x - BED.x, LAMP.z - BED.z + 1));
  B.part(lampRoot, 0, 0, 0, box('#4b3a56', 3.2, 1.4, 3, 0, 0, 0), turn(cyl('#e8b04a', 0.28, 0.28, 5.6, 7), 0.25).translate(0, 3.0, 0.9), ball('#4b3a56', 0.6, 0, 5.7, 1.7));
  const lampHead = B.part(lampRoot, 0, 5.7, 1.7, turn(cyl('#e8b04a', 0.28, 0.28, 5.2, 7), 1.85).translate(0, -0.6, 2.5), turn(lathe('#e0674f', [[0.7, 1.6], [1.1, 1.3], [2.6, -0.9], [2.45, -0.9], [1, 1.1]], 12), -0.5).translate(0, -1.6, 5.6));
  const bulbGeo = mergeGeometries([ball('#fff0b8', 1.15, 0, -0.3, 0), prep(new THREE.CircleGeometry(2.3, 12), C('#ffcf78')).rotateX(Math.PI / 2).translate(0, -0.35, 0)]);
  turn(bulbGeo, -0.5).translate(0, -1.6, 5.6);
  const bulbMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), bulb = new THREE.Mesh(bulbGeo, bulbMat);
  const bulbArm = new THREE.Group(), bulbNod = new THREE.Group();
  bulbArm.position.copy(lampRoot.position); bulbArm.rotation.y = lampRoot.rotation.y; bulbNod.position.copy(lampHead.position); bulbNod.add(bulb); bulbArm.add(bulbNod); group.add(bulbArm);

  const snail = new THREE.Group();
  snail.position.set(SNAIL[0], 0.4, SNAIL[1]); snail.rotation.y = inward(SNAIL) + 0.9;
  const snailShell = new THREE.MeshBasicMaterial({ vertexColors: true }), snailBody = [];
  { // shell: a fat spiral of beads
    const g = [];
    for (let i = 0; i < 15; i++) { const a = i * 0.62, r = 1.12 * Math.pow(0.87, i); g.push(egg(i % 2 ? '#ffffff' : '#dff5ea', 0.62 * Math.pow(0.9, i) + 0.1, 0.62 * Math.pow(0.9, i) + 0.1, 0.75 - i * 0.02, 0, 1.45 - Math.cos(a) * r, -0.2 - Math.sin(a) * r, i < 6 ? 1 : 0).rotateY(0)); }
    snail.add(new THREE.Mesh(mergeGeometries(g).rotateY(0), snailShell));
    snailBody.push(egg('#f0b89a', 0.55, 0.38, 2.0, 0, 0.32, 0.35), egg('#f0b89a', 0.5, 0.75, 0.55, 0, 0.95, 1.95), egg('#f7ccb0', 0.52, 0.45, 0.5, 0, 1.5, 2.1), ...[-1, 1].flatMap((s) => [turn(cyl('#f0b89a', 0.06, 0.08, 0.7, 5), 0.2, 0, -s * 0.3).translate(s * 0.32, 2.1, 2.2), ball('#ffffff', 0.19, s * 0.43, 2.5, 2.3), ball(DARK, 0.1, s * 0.45, 2.52, 2.46, 0)]), box('#a85a4a', 0.3, 0.05, 0.05, 0, 1.38, 2.6));
  }
  put(low, site(SNAIL[0], 0.4, SNAIL[1], inward(SNAIL) + 0.9), ...snailBody);
  group.add(snail);

  // ---------------------------------------------------------- the cat: Tuppence, a grey tabby with cream socks
  const K = makePuppet(group, toyMat, true);
  const catRoot = K.rig();
  const FUR = C('#8d8fa3'), FUR2 = C('#5c5d74'), PALE = C('#f4e6d4');
  const tabby = (freq, lowCream) => (c) => jit(c.y < lowCream ? PALE : Math.sin(c.z * freq + Math.abs(c.x) * 0.9) > 0.35 && c.y > lowCream + 0.7 ? FUR2 : FUR, 0.03);
  const spine = K.part(catRoot, 0, 4, 0, loft([[-1.9, 1.12, 1.28, 0], [-0.6, 1.24, 1.38, -0.06], [0.6, 1.24, 1.38, -0.06], [1.9, 1.12, 1.3, 0]], 9, tabby(3.4, -0.75)));
  const chestN = K.part(spine, 0, 0, 0.7, loft([[-0.8, 1.16, 1.3, 0], [0.6, 1.24, 1.42, 0], [1.7, 1.12, 1.36, 0.08], [2.5, 0.78, 0.95, 0.25], [2.8, 0.3, 0.4, 0.35]], 9, (c) => jit(c.z > 1.5 && c.y < 0.35 ? PALE : c.y < -0.75 ? PALE : Math.sin(c.z * 3.4 + 1) > 0.35 && c.y > 0.1 ? FUR2 : FUR, 0.03)));
  const hipsN = K.part(spine, 0, 0, -0.7, loft([[-2.6, 0.35, 0.45, 0.35], [-2.2, 0.85, 0.95, 0.12], [-1.3, 1.24, 1.38, -0.02], [-0.1, 1.24, 1.38, 0], [0.8, 1.14, 1.28, 0]], 9, tabby(3.4, -0.75)));
  const neckN = K.part(chestN, 0, 0.75, 2.0, loft([[-0.5, 0.85, 0.85, -0.1], [0.4, 0.82, 0.85, 0.25], [1.1, 0.7, 0.7, 0.6]], 8, (c) => jit(c.y < -0.05 ? PALE : FUR, 0.03)));
  const headN = K.part(neckN, 0, 0.75, 0.95,
    paint(prep(new THREE.IcosahedronGeometry(1, 2)).scale(1.32, 1.12, 1.12), (c) => jit(c.z > 0.55 && c.y < -0.1 ? PALE : c.y > 0.45 && Math.sin(c.x * 6.5) > 0.35 ? FUR2 : Math.abs(c.x) > 0.95 && c.y < 0.35 && Math.sin(c.y * 11) > 0.3 ? FUR2 : FUR, 0.03)).translate(0, 0.35, 0.35),
    egg('#f4e6d4', 0.36, 0.28, 0.32, -0.26, -0.04, 1.36), egg('#f4e6d4', 0.36, 0.28, 0.32, 0.26, -0.04, 1.36), egg('#f4e6d4', 0.3, 0.2, 0.3, 0, -0.3, 1.2, 0), prep(new THREE.ConeGeometry(0.17, 0.16, 3), C('#d9788a')).rotateX(Math.PI).rotateY(Math.PI).translate(0, 0.17, 1.62),
    ...[-1, 1].flatMap((s) => [0, 1].map((i) => { const q = sink(), y = -0.02 - i * 0.14; q.tri([s * 0.5, y + 0.03, 1.45], [s * 0.5, y - 0.03, 1.45], [s * 1.85, y + 0.14 - i * 0.3, 1.2], C('#ffffff')); return q.done(); })));
  const earN = [-1, 1].map((s) => K.part(headN, s * 0.72, 1.1, 0.15, prep(new THREE.ConeGeometry(0.5, 0.95, 4), FUR).scale(1, 1, 0.5).rotateZ(-s * 0.22).translate(0, 0.38, 0), prep(new THREE.ConeGeometry(0.32, 0.66, 3), C('#e6a0a8')).scale(1, 1, 0.3).rotateY(Math.PI).rotateZ(-s * 0.22).translate(0, 0.32, 0.2)));
  const eyeN = [-1, 1].map((s) => K.part(headN, s * 0.52, 0.5, 1.33, egg('#d8c64a', 0.3, 0.29, 0.13, 0, 0, 0), egg(DARK, 0.11, 0.24, 0.08, 0, 0, 0.1), ball('#ffffff', 0.06, 0.07, 0.1, 0.17, 0)));
  const lidN = [-1, 1].map((s) => K.part(headN, s * 0.52, 0.42, 1.34, egg('#5c5d74', 0.32, 0.07, 0.12, 0, 0, 0)));
  K.part(neckN, 0, 0.1, 0.35, prep(new THREE.TorusGeometry(0.86, 0.14, 5, 14), C('#e0574a')).rotateX(-0.5), ball(GOLD, 0.24, 0, -0.62, 0.86)); // collar and bell
  const leg = (parent, x, y, z, up, lo, r) => { const u = K.part(parent, x, y, z, loft([[0.25, r * 1.05, r * 1.25, 0], [-up * 0.5, r * 0.95, r * 1.1, 0], [-up, r * 0.7, r * 0.75, 0]], 6, (c) => jit(FUR, 0.04)).rotateX(-Math.PI / 2)); const l = K.part(u, 0, -up, 0, loft([[0.1, r * 0.7, r * 0.75, 0], [-lo, r * 0.58, r * 0.58, 0]], 6, (c) => jit(c.z < -lo * 0.45 ? PALE : FUR, 0.03)).rotateX(-Math.PI / 2)); const p = K.part(l, 0, -lo, 0, egg('#f4e6d4', r * 0.86, 0.27, r * 1.25, 0, 0.02, 0.2)); return [u, l, p]; };
  const LEG = [leg(chestN, 0.68, -0.55, 1.35, 1.6, 1.55, 0.52), leg(chestN, -0.68, -0.55, 1.35, 1.6, 1.55, 0.52), leg(hipsN, 0.72, -0.3, -1.45, 1.85, 1.75, 0.62), leg(hipsN, -0.72, -0.3, -1.45, 1.85, 1.75, 0.62)];
  const TAILN = 8, tailN = [];
  for (let i = 0; i < TAILN; i++) { const r = lerp(0.34, 0.2, i / 7); tailN.push(K.part(i ? tailN[i - 1] : hipsN, 0, i ? 0 : 0.4, i ? -0.86 : -2.3, egg(i > 6 ? '#f4e6d4' : i % 2 ? '#5c5d74' : '#8d8fa3', r, r, 0.62, 0, 0, -0.42, i > 6 ? 1 : 0))); }

  // A pose is a list of numbers, so poses can be blended: [height, pitch, roll, chest pitch, chest yaw, hip pitch, hip yaw,
  // neck pitch, neck yaw, head pitch, front upper, front lower, back upper, back lower, tail base pitch, tail curl, tail yaw each, eyes open, spare]
  const POSES = {
    stand: [4.0, 0, 0, 0, 0, 0, 0, 0, 0, 0.05, 0.1, -0.12, -0.5, 0.95, 0.75, 0.16, 0, 1, 0],
    sit: [2.95, -0.62, 0, -0.12, 0, 0, 0, 0.35, 0, 0.32, 0.74, 0, -1.25, 2.0, -0.42, 0.06, 0.32, 1, 0],
    sleep: [0.4, 0, 0.05, 0.05, 0.75, 0.03, -0.9, 0.3, 0.7, 0.0, -1.62, 2.9, -1.5, 2.7, 0.0, 0, -0.42, 0, 0],
    stretch: [3.2, 0.36, 0, 0.12, 0, -0.1, 0, -0.5, 0, 0, -1.35, 0.5, -0.35, 0.5, 1.1, 0.2, 0, 0.3, 0],
    crouch: [2.5, 0.1, 0, 0, 0, 0, 0, -0.1, 0, 0, -0.75, 1.3, -1.3, 2.05, 0.1, 0.12, 0.1, 1, 0],
  };
  const pose = Float32Array.from(POSES.sleep), poseTo = { p: POSES.sleep, rate: 3 };
  const BEDYAW = Math.atan2(CUSHION[1], -CUSHION[0]) + 0.35; // curled round so its face is towards the toys
  const cat = { state: 'sleep', x: CUSHION[0], z: CUSHION[1], yaw: 0, v: 0, t: 0, nap: 9, step: 0, gx: 0, gz: 0, face: 0, act: '', walk: 0, look: 0, lookUp: 0, blink: 2, dir: 1, alert: 0, paw: 0, y: 1.25, trips: 0 };
  cat.yaw = BEDYAW;
  const wrap = (a) => { a = (a + Math.PI) % TAU; return (a < 0 ? a + TAU : a) - Math.PI; };
  const catSay = (name, vol = 1) => audio.play(name, catRoot.position, vol);

  function posture(dt, t) {
    const k = 1 - Math.exp(-dt * poseTo.rate), T2 = poseTo.p;
    for (let i = 0; i < pose.length; i++) pose[i] = lerp(pose[i], T2[i], k);
    const w = cat.walk, ph = cat.step, asleep = cat.state === 'sleep', br = Math.sin(t * 1.5) * (asleep ? 0.05 : 0.015);
    catRoot.position.set(cat.x, cat.y, cat.z); catRoot.rotation.y = cat.yaw;
    spine.position.y = pose[0] + Math.sin(ph * 2) * 0.07 * w; spine.rotation.set(pose[1], 0, pose[2]); spine.scale.set(1 + br, 1 + br, 1);
    const sway = Math.sin(ph) * 0.07 * w;
    chestN.rotation.set(pose[3], pose[4] + sway, 0); hipsN.rotation.set(pose[5], pose[6] + sway, 0);
    cat.look = lerp(cat.look, cat.alert > 0 || !asleep ? cat.lookTo || 0 : 0, 1 - Math.exp(-dt * 4));
    neckN.rotation.set(pose[7], pose[8] * (1 - 0.5 * clamp01(cat.alert)) + cat.look * 0.4, 0);
    headN.rotation.set(pose[9] - cat.lookUp - clamp01(cat.alert) * 0.45 + Math.sin(ph * 2) * 0.03 * w, cat.look * 0.6, asleep ? 0.12 : 0);
    for (let i = 0; i < 4; i++) { // each foot: back while on the ground, lifted and forward in between
      const front = i < 2, a = ph + [0, Math.PI, Math.PI * 0.85, Math.PI * 1.85][i], [u, l, p] = LEG[i];
      const base = front ? 10 : 12, sw = Math.sin(a), up = Math.max(0, Math.cos(a));
      let ru = pose[base] - sw * 0.42 * w, rl = pose[base + 1] + up * (front ? 0.75 : 0.45) * w;
      if (cat.paw > 0 && i === 0) { ru = lerp(ru, -1.55 + Math.sin(t * 13) * 0.55, cat.paw); rl = lerp(rl, 0.7 + Math.sin(t * 13 + 1) * 0.5, cat.paw); }
      u.rotation.x = ru; l.rotation.x = rl; p.rotation.x = -(ru + rl + pose[1] + (front ? pose[3] : pose[5])) * (asleep ? 0.3 : 1);
    }
    const lash = asleep ? 0.03 : 0.12;
    tailN.forEach((n, i) => n.rotation.set(i ? pose[15] * (1 + 0.6 * Math.sin(i * 0.9)) : pose[14] - pose[1] * 0.2, pose[16] + Math.sin(t * (asleep ? 0.6 : 1.7) - i * 0.5) * lash, 0));
    cat.blink -= dt;
    if (cat.blink < -0.13) cat.blink = 2 + Math.random() * 4;
    const open = (cat.blink < 0 ? 0 : 1) * Math.max(pose[17], clamp01(cat.alert));
    eyeN.forEach((e, i) => { e.visible = open > 0.12; e.scale.y = Math.max(open, 0.1); lidN[i].visible = open <= 0.3; });
    earN.forEach((e, i) => { e.rotation.z = Math.max(0, Math.sin(t * 0.9 + i * 2.3) - 0.965) * 12 * Math.sin(t * 30); });
  }
  // Where the cat goes: always round the lane, by whichever way keeps it out of the camera's face
  const SPOTS = [
    { act: 'ball', at: P(-3.5, LANE + 1.1), face: Math.atan2(BALLS[0][0] - P(-3.5, LANE + 1.1)[0], BALLS[0][1] - P(-3.5, LANE + 1.1)[1]) },
    { act: 'cups', at: P(203, LANE + 0.8), face: inward(CUPS) + Math.PI },
    { act: 'watch', at: P(286, LANE + 0.6), face: inward(P(286, 1)) }, { act: 'watch', at: P(178, LANE + 0.6), face: inward(P(178, 1)) }, { act: 'watch', at: P(62, LANE + 0.4), face: inward(P(62, 1)) },
  ];
  const HOMESPOT = { act: 'sleep', at: CUSHION, face: BEDYAW };
  const ang = (x, z) => Math.atan2(z, x);
  function sendCat(spot2) {
    const a0 = ang(cat.x, cat.z), a1 = ang(...spot2.at), cam = ang(camera.position.x, camera.position.z);
    const span = (((a1 - a0) % TAU) + TAU) % TAU, c = (((cam - a0) % TAU) + TAU) % TAU; // going up in angle covers 0..span
    let dir = span < Math.PI ? 1 : -1;
    const meets = (d) => (d > 0 ? c < span + 0.35 : c > span - 0.35);
    if (meets(dir) && !meets(-dir)) dir = -dir;
    Object.assign(cat, { state: 'walk', spot: spot2, dir, gx: spot2.at[0], gz: spot2.at[1], face: spot2.face, t: 0 });
    poseTo.p = POSES.stand; poseTo.rate = 4;
  }
  function nextTrip() {
    const cam = ang(camera.position.x, camera.position.z), here = ang(cat.x, cat.z);
    const ok = SPOTS.filter((s) => { const a = ang(...s.at); return Math.abs(wrap(a - cam)) > 0.7 && Math.abs(wrap(a - here)) > 0.5 && !(s.act === 'cups' && cupsDown) && !(s.act === 'ball' && sched.has('balls')); });
    cat.trips++;
    sendCat(cat.trips > 3 || !ok.length ? HOMESPOT : ok[Math.floor(Math.random() * ok.length)]);
  }
  function wakeCat() { cat.state = 'rise'; cat.t = 0; cat.trips = 0; poseTo.p = POSES.stretch; poseTo.rate = 2.6; catSay('ty_yawn'); }
  function stepCat(dt, t) {
    const night = lit.dark > 0.5;
    cat.t += dt; cat.alert = Math.max(0, cat.alert - dt * 0.45);
    let walkTo = 0;
    if (cat.state === 'sleep') {
      cat.lookTo = 0;
      if (!night && (cat.nap -= dt) < 0) wakeCat();
    } else if (cat.state === 'rise') {
      if (cat.t > 1.9) nextTrip();
    } else if (cat.state === 'walk') {
      if (night && cat.spot !== HOMESPOT) sendCat(HOMESPOT);
      const dx = cat.gx - cat.x, dz = cat.gz - cat.z, d = Math.hypot(dx, dz);
      let tx = cat.gx, tz = cat.gz;
      if (d > 7) { const a = ang(cat.x, cat.z) + cat.dir * 0.32; tx = Math.cos(a) * LANE; tz = Math.sin(a) * LANE; }
      const want = Math.atan2(tx - cat.x, tz - cat.z), off = wrap(want - cat.yaw), rate = 2.6;
      cat.yaw += Math.max(-rate * dt, Math.min(rate * dt, off));
      const top = (night ? 7 : 4) * Math.max(0.16, Math.cos(Math.min(Math.abs(off), 1.4))) * (d < 2.4 ? 0.55 : 1);
      cat.v = lerp(cat.v, top, 1 - Math.exp(-dt * 4));
      cat.x += Math.sin(cat.yaw) * cat.v * dt; cat.z += Math.cos(cat.yaw) * cat.v * dt;
      cat.step += cat.v * dt * 1.18; walkTo = clamp01(cat.v / 3);
      cat.lookTo = Math.max(-0.5, Math.min(0.5, off * 0.5)); cat.lookUp = 0;
      if (d < 0.75 || (cat.t > 60)) { cat.state = 'settle'; cat.t = 0; cat.v = 0; }
    } else if (cat.state === 'settle') {
      const off = wrap(cat.face - cat.yaw), step = Math.max(-2.2 * dt, Math.min(2.2 * dt, off));
      cat.yaw += step; cat.step += Math.abs(step) * 3; walkTo = Math.abs(off) > 0.08 ? 0.5 : 0;
      cat.x = lerp(cat.x, cat.gx, 1 - Math.exp(-dt * 3)); cat.z = lerp(cat.z, cat.gz, 1 - Math.exp(-dt * 3));
      if (Math.abs(off) < 0.05) {
        cat.t = 0;
        if (cat.spot === HOMESPOT) { cat.state = 'sleep'; cat.nap = 26 + Math.random() * 14; poseTo.p = POSES.sleep; poseTo.rate = 2.2; catSay('ty_purr'); } else { cat.state = 'act'; cat.did = false; poseTo.p = POSES.sit; poseTo.rate = 3.4; }
      }
    } else if (cat.state === 'act') {
      const act = cat.spot.act;
      if (act === 'watch') { // follow the train with its eyes
        const a = Math.atan2(cars[0].position.x - cat.x, cars[0].position.z - cat.z); cat.lookTo = Math.max(-1.2, Math.min(1.2, wrap(a - cat.yaw))); cat.lookUp = -0.12;
        if (cat.t > 8 || night) nextTrip();
      } else {
        cat.lookTo = 0; cat.lookUp = -0.2;
        const go = smoothstep(1.2, 1.5, cat.t) * smoothstep(3.2, 2.8, cat.t); cat.paw = go;
        if (cat.t > 1.9 && !cat.did) { cat.did = true; if (act === 'ball') rollBall(); else tipCups(); }
        if (cat.t > 6.4 || (night && cat.t > 3.4)) { cat.paw = 0; nextTrip(); }
      }
    } else if (cat.state === 'greet') { // stop, sit, look at whoever tapped, and say hello
      const a = Math.atan2(camera.position.x - cat.x, camera.position.z - cat.z), off = wrap(a - cat.yaw), step = Math.max(-2.4 * dt, Math.min(2.4 * dt, off));
      if (cat.t < 1.6) { cat.yaw += step; cat.step += Math.abs(step) * 3; walkTo = Math.min(Math.abs(off), 0.5); }
      cat.lookTo = Math.max(-0.9, Math.min(0.9, off)); cat.lookUp = 0.12;
      if (cat.t > 3.6) { if (cat.spot) sendCat(night ? HOMESPOT : cat.spot); else nextTrip(); }
    }
    if (cat.state !== 'act' && cat.state !== 'sleep') for (let k = -3; k <= 4; k += 7) { // nose and rump both stay off the railway
      const x = cat.x + Math.sin(cat.yaw) * k, z = cat.z + Math.cos(cat.yaw) * k, q = Math.hypot(x, z), push = 15.8 - q;
      if (push > 0) { cat.x += (x / q) * push; cat.z += (z / q) * push; }
    }
    if (cat.state !== 'act') cat.paw = Math.max(0, cat.paw - dt * 4);
    cat.walk = lerp(cat.walk, walkTo, 1 - Math.exp(-dt * 6));
    cat.y = 1.3 * smoothstep(5.6, 3.4, Math.hypot(cat.x - CUSHION[0], cat.z - CUSHION[1])); // up on to the cushion
    posture(dt, t);
  }

  // ---------------------------------------------------------- marbles, the night parade, the star projector
  const dummy = new THREE.Object3D();
  const MARBLES = 12, marbleMesh = new THREE.InstancedMesh(prep(new THREE.IcosahedronGeometry(0.29, 1), C('#ffffff')), toyMat, MARBLES);
  marbleMesh.frustumCulled = false; group.add(marbleMesh);
  const marbleCol = Array.from({ length: MARBLES }, (_, i) => C(RAINBOW[(i * 3) % 8]));
  const marbles = Array.from({ length: MARBLES }, (_, i) => { marbleMesh.setColorAt(i, marbleCol[i]); return { t: i < 3 ? i * 2.7 : 0, on: i < 3, extra: i >= 3 }; });
  // the marble's path: [seconds to get there, x, y]. Chutes speed up as they go; the lift is steady.
  const MP = [[0, -2.4, 7.75]]; CHUTES.forEach(([x0, y0, x1, y1], i) => { MP.push([0.28, x0 * 0.98, y0 + 0.12, 1], [1.25, x1, y1 + 0.02, 2]); });
  MP.push([0.3, -2.95, 0.75, 1], [0.35, -3.83, 0.55, 0], [2.6, -3.83, 8.35, 0], [0.35, -2.6, 8.15, 0]);
  const LOOP = MP.reduce((a, p) => a + p[0], 0);
  function marbleAt(t, o) {
    let i = 1; while (i < MP.length - 1 && t > MP[i][0]) t -= MP[i++][0];
    const a = MP[i - 1], b = MP[i], k = clamp01(t / b[0]), e = b[3] === 2 ? k * (0.45 + 0.55 * k) : k;
    o.position.set(lerp(a[1], b[1], e), b[3] === 1 ? lerp(a[2], b[2], k * k) : lerp(a[2], b[2], e), 0);
    return b[3] === 2 ? i : 0;
  }
  const runMat = runM.clone();
  function stepMarbles(dt) {
    let n = 0;
    marbles.forEach((m, i) => {
      if (m.on) {
        m.t += dt;
        const seg = m.t >= 0 ? marbleAt(m.t % LOOP, dummy) : 0;
        if (seg && seg !== m.seg && (m.extra || m.sing > 0)) audio.play('ty_tick', RUNPOS, 0.8, 1.6 - seg * 0.09);
        m.seg = seg;
        if (m.t > LOOP) { if (m.extra) m.on = false; m.t -= LOOP; }
        dummy.scale.setScalar(m.t < 0 ? TINY : m.extra ? Math.min(1, m.t * 5 + 0.05, (LOOP - m.t) * 3 + 0.05) : 1);
      } else return;
      dummy.rotation.set(0, 0, -m.t * 5); dummy.updateMatrix(); dummy.matrix.premultiply(runMat); marbleMesh.setMatrixAt(n, dummy.matrix); marbleMesh.setColorAt(n++, marbleCol[i]);
    });
    marbleMesh.count = n; marbleMesh.instanceMatrix.needsUpdate = marbleMesh.instanceColor.needsUpdate = true;
  }
  const RUNPOS = { x: RUN[0], y: 4, z: RUN[1] };

  const PARADE = 9; // little peg folk with lanterns, who only come out when the cat is asleep
  const pegGeo = mergeGeometries([cyl('#ffffff', 0.34, 0.5, 1.15, 8, 0, 0.62, 0), ball('#f2c9a0', 0.42, 0, 1.5, 0), ball(DARK, 0.06, -0.14, 1.56, 0.38, 0), ball(DARK, 0.06, 0.14, 1.56, 0.38, 0), cyl('#fff3df', 0.45, 0.45, 0.1, 8, 0, 1.12, 0), cone('#ffffff', 0.42, 0.8, 7, 0, 2.15, 0), turn(cyl(WOOD, 0.05, 0.05, 1.7, 4), 0.35).translate(0.5, 1.5, 0.5)]);
  const pegs = new THREE.InstancedMesh(pegGeo, toyMat, PARADE), lanterns = new THREE.InstancedMesh(mergeGeometries([ball('#ffffff', 0.3, 0.5, 2.15, 0.85), cyl('#8a6a4a', 0.16, 0.16, 0.1, 6, 0.5, 2.46, 0.85)]), glowMat, PARADE);
  for (const m of [pegs, lanterns]) { m.frustumCulled = false; m.visible = false; group.add(m); }
  pegs.castShadow = true;
  for (let i = 0; i < PARADE; i++) { pegs.setColorAt(i, C(RAINBOW[(i * 3) % 8]).lerp(C('#ffffff'), 0.2)); lanterns.setColorAt(i, C(['#ffd76a', '#ff9f8a', '#9fe8c0', '#a8c8ff'][i % 4])); }
  const parade = { s: 0, on: false, show: 0 }, ENTRY = P(16.3, 41), ENTRY2 = P(16.3, LANE - 0.8), ENTRY_L = 41 - LANE + 0.8, PR = LANE - 0.8;
  function stepParade(dt, t, still) {
    const want = lit.dark > 0.6 && cat.state === 'sleep' && cat.t > 2.5;
    if (want && !parade.on) { parade.on = true; parade.s = 0; audio.play('ty_march', { x: ENTRY[0], y: 1, z: ENTRY[1] }); }
    if (parade.on && !want) { if (cat.state !== 'sleep' || lit.dark < 0.5) { parade.show = Math.max(0, parade.show - dt * 1.6); if (parade.show === 0) parade.on = false; } } else if (want) parade.show = Math.min(1, parade.show + dt);
    pegs.visible = lanterns.visible = parade.on;
    if (!parade.on) return;
    if (!still) parade.s += dt * 2.7;
    const a0 = Math.atan2(ENTRY2[1], ENTRY2[0]);
    for (let i = 0; i < PARADE; i++) {
      const s = parade.s - i * 2.3, beat = t * 5.4 + i * 0.6, hop = still || s < 0 ? 0 : Math.abs(Math.sin(beat)) * 0.4 * (1 + parade.jig * 1.4);
      let yaw;
      if (s < ENTRY_L) { const k = Math.max(s, 0) / ENTRY_L; dummy.position.set(lerp(ENTRY[0], ENTRY2[0], k), hop, lerp(ENTRY[1], ENTRY2[1], k)); yaw = Math.atan2(ENTRY2[0] - ENTRY[0], ENTRY2[1] - ENTRY[1]) + smoothstep(0.86, 1, k) * (Math.PI / 2); } else { const a = a0 - (s - ENTRY_L) / PR; dummy.position.set(Math.cos(a) * PR, hop, Math.sin(a) * PR); yaw = Math.atan2(Math.sin(a), -Math.cos(a)); }
      dummy.rotation.set(0, yaw + (still ? 0 : parade.jig * t * 7), still ? 0 : Math.sin(beat) * 0.16);
      dummy.scale.setScalar(s < 0 ? TINY : Math.max(parade.show, TINY)); dummy.updateMatrix();
      pegs.setMatrixAt(i, dummy.matrix); lanterns.setMatrixAt(i, dummy.matrix);
    }
    pegs.instanceMatrix.needsUpdate = lanterns.instanceMatrix.needsUpdate = true;
  }
  parade.jig = 0;

  // Projected stars slide over whatever wall they really land on
  const STARS = 54, starPos = new Float32Array(STARS * 30 * 3), starCol = new Float32Array(STARS * 30 * 3), starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3).setUsage(THREE.DynamicDrawUsage)); starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3).setUsage(THREE.DynamicDrawUsage));
  const starMesh = new THREE.Mesh(starGeo, projMat); starMesh.frustumCulled = false; starMesh.visible = false; starMesh.renderOrder = 2; group.add(starMesh);
  const s1 = SLOPE / SL, c1 = 1 / SL; // slope normal pieces
  const PLANES = [ // n . p = d, with two directions in the plane
    [1, 0, 0, X, 0, 0, 1, 0, 1, 0], [-1, 0, 0, X, 0, 0, 1, 0, 1, 0], [0, 0, 1, Z1, 1, 0, 0, 0, 1, 0], [0, 0, -1, -Z0, 1, 0, 0, 0, 1, 0], [0, 1, 0, TOP, 1, 0, 0, 0, 0, 1],
    [s1, c1, 0, s1 * X + c1 * KNEE, 0, 0, 1, -c1, s1, 0], [-s1, c1, 0, s1 * X + c1 * KNEE, 0, 0, 1, c1, s1, 0]];
  const PC = ['#ffe08a', '#8ad0ff', '#ffa0c0', '#a0f0b0', '#c0a8ff', '#ffffff'].map(C);
  const starList = Array.from({ length: STARS }, (_, i) => ({ a: (i / STARS) * TAU * 5 + rand(), e: lerp(5, 44, Math.pow(rand(), 1.3)) * DEG, r: 0.5 + rand() * 0.65, c: i % 6, sp: (rand() - 0.5) * 1.2, moon: i % 11 === 0 }));
  const proj = { turn: 0, burst: 0, hue: 0 };
  function stepStars(dt, t, k) {
    starMesh.visible = k > 0.02;
    if (!starMesh.visible) return;
    proj.turn += dt * (0.05 + proj.burst * 0.5);
    const ox = PROJ[0], oy = 2.6, oz = PROJ[1];
    let w = 0;
    for (let i = 0; i < STARS; i++) {
      const s = starList[i], a = s.a + proj.turn, ce = Math.cos(s.e), dx = Math.cos(a) * ce, dy = Math.sin(s.e), dz = Math.sin(a) * ce;
      let best = 1e9, pl = PLANES[0];
      for (const p of PLANES) { const v = p[0] * dx + p[1] * dy + p[2] * dz; if (v > 1e-4) { const d = (p[3] - p[0] * ox - p[1] * oy - p[2] * oz) / v; if (d < best) { best = d; pl = p; } } }
      const cx = ox + dx * best - pl[0] * 0.35, cy = oy + dy * best - pl[1] * 0.35, cz = oz + dz * best - pl[2] * 0.35;
      const glass = pl[2] === -1 && Math.abs(cx - WIN.x) < WIN.r + 1 && cy > WIN.sill - 1; // light goes straight out of the window
      const sky = pl[1] > 0 && pl[1] < 1 && pl[0] > 0 && cz > SKY.z0 - 1 && cz < SKY.z1 + 1 && cy > KNEE + SKY.t0 * SLOPE / SL - 1;
      const r = glass || sky ? 0 : s.r * (1 + 0.25 * Math.sin(t * 2 + i)) * (1 + proj.burst * 0.6), n = s.moon ? 0.72 : 0.42;
      const col = PC[(s.c + proj.hue) % 6], tw = (0.75 + 0.25 * Math.sin(t * 1.7 + i * 2)) * (cx < -36 && cz > -26 && cz < 10 ? 0.35 : 1); // faint behind the clock
      for (let j = 0; j < 10; j++) {
        const spin = t * s.sp * 0.4;
        starPos[w] = cx; starPos[w + 1] = cy; starPos[w + 2] = cz; starCol[w] = col.r * tw; starCol[w + 1] = col.g * tw; starCol[w + 2] = col.b * tw; w += 3;
        for (let e = 0; e < 2; e++) {
          const g = spin + ((j + e) / 10) * TAU, q = (j + e) % 2 ? r * n : r, c = Math.cos(g) * q, h = Math.sin(g) * q;
          starPos[w] = cx + pl[4] * c + pl[7] * h; starPos[w + 1] = cy + pl[5] * c + pl[8] * h; starPos[w + 2] = cz + pl[6] * c + pl[9] * h;
          starCol[w] = col.r * tw * 0.7; starCol[w + 1] = col.g * tw * 0.7; starCol[w + 2] = col.b * tw * 0.7; w += 3;
        }
      }
    }
    starGeo.attributes.position.needsUpdate = starGeo.attributes.color.needsUpdate = true;
  }
  const projector = mesh(mergeGeometries([cyl('#4b3a86', 1.25, 1.35, 1.5, 12, 0, 0, 0), cyl('#f0b83a', 1.4, 1.4, 0.2, 12, 0, 0.7, 0), cyl('#f0b83a', 1.42, 1.42, 0.2, 12, 0, -0.7, 0), egg('#6a58b0', 1.2, 0.95, 1.2, 0, 0.8, 0)]), toyMat, false);
  projector.position.set(PROJ[0], 2.4, PROJ[1]); group.add(projector);
  const projHoles = (() => { const g = []; for (let i = 0; i < 8; i++) { const q = sink(); starShape(q, 0, 0, 1.36, 0.36, 1, 0, 0, 0, 1, 0, 0, C(RAINBOW[i]).lerp(C('#ffffff'), 0.45)); g.push(q.done().rotateY((i / 8) * TAU)); } g.push(ball('#fff0b8', 0.3, 0, 1.75, 0)); const m = new THREE.Mesh(mergeGeometries(g), glowMat); projector.add(m); return m; })();

  // --- the spinning top
  const top = new THREE.Group(); top.rotation.order = 'YXZ'; top.position.set(TOPSPOT[0], 0, TOPSPOT[1]); group.add(top);
  const topBody = (() => {
    const g = prep(new THREE.LatheGeometry([[0, 0], [0.14, 0.22], [1.15, 1.15], [1.3, 1.4], [1.05, 1.68], [0.3, 1.86], [0.13, 1.95], [0.13, 2.75], [0.24, 2.85], [0, 3.0]].map(([a, b]) => new THREE.Vector2(a, b)), 16));
    paint(g, (c) => { const a = Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / TAU) * 16); return c.y > 1.95 ? C('#d9493f') : c.y > 1.15 && c.y < 1.42 ? C('#fff3df') : C(c.y > 1.4 ? RAINBOW[(a >> 1) % 8] : a % 4 < 2 ? '#3f7fd6' : '#f7c832'); });
    const m = mesh(g, toyMat); top.add(m); return m;
  })();
  const topS = { spin: 0, fast: 0 };

  // --- crayon pictures: ribbons that appear stroke by stroke, so nothing is sent to the GPU while drawing
  const arc = (x, y, r, a0 = 0, a1 = 360, ry = r) => { const p = [], n = Math.max(6, Math.ceil((Math.abs(a1 - a0) * r) / 14)); for (let i = 0; i <= n; i++) { const a = lerp(a0, a1, i / n) * DEG; p.push([x + Math.cos(a) * r, y + Math.sin(a) * ry]); } return p; };
  const PICTURES = [
    [[3, arc(-1.6, -1.55, 0.9, 200, 340)], [2, [[-3.2, -1.9], [-2, -1.75], [0, -1.9], [1.8, -1.7], [3.2, -1.9]]], [2, [[0.6, -1.85], [0.65, -0.9], [0.55, 0.1]]], [2, arc(1.05, -0.9, 0.42, 200, 20, 0.2)], ...[0, 1, 2, 3, 4, 5].map((i) => [0, arc(0.55 + Math.cos(i * 60 * DEG) * 0.62, 0.7 + Math.sin(i * 60 * DEG) * 0.62, 0.34)]), [1, arc(0.55, 0.7, 0.26)], [1, arc(-2.3, 1.5, 0.55)], ...[0, 1, 2, 3, 4, 5, 6].map((i) => [1, [[-2.3 + Math.cos(i * 51 * DEG) * 0.75, 1.5 + Math.sin(i * 51 * DEG) * 0.75], [-2.3 + Math.cos(i * 51 * DEG) * 1.1, 1.5 + Math.sin(i * 51 * DEG) * 1.1]]])],
    [[3, [[-3.3, -1.1], [-2.7, -0.8], [-2.1, -1.1], [-1.5, -0.8], [-0.9, -1.1], [-0.3, -0.8], [0.3, -1.1], [0.9, -0.8], [1.5, -1.1], [2.1, -0.8], [2.7, -1.1], [3.3, -0.8]]], [3, [[-3, -1.8], [-2.2, -1.6], [-1.4, -1.8], [-0.6, -1.6], [0.2, -1.8], [1, -1.6], [1.8, -1.8], [2.6, -1.6]]], [0, [[-1.6, -0.3], [1.7, -0.3], [1.0, -0.95], [-1.0, -0.95], [-1.6, -0.3]]], [4, [[0, -0.3], [0, 2.1]]], [1, [[0.12, 2.0], [1.5, 0], [0.12, 0], [0.12, 2.0]]], [2, [[-0.12, 1.7], [-1.1, 0], [-0.12, 0], [-0.12, 1.7]]], [4, arc(2.4, 1.6, 0.35, 20, 160)], [4, arc(3.0, 1.6, 0.35, 20, 160)]],
    [[4, arc(0, -0.2, 1.35, 0, 360, 1.15)], [4, [[-1.15, 0.45], [-1.2, 1.6], [-0.4, 0.95]]], [4, [[1.15, 0.45], [1.2, 1.6], [0.4, 0.95]]], [2, arc(-0.5, 0.05, 0.2)], [2, arc(0.5, 0.05, 0.2)], [0, [[-0.14, -0.35], [0.14, -0.35], [0, -0.52], [-0.14, -0.35]]], [0, arc(-0.24, -0.55, 0.24, 180, 360)], [0, arc(0.24, -0.55, 0.24, 180, 360)], [1, [[-0.7, -0.45], [-2.1, -0.2]]], [1, [[-0.7, -0.6], [-2.1, -0.75]]], [1, [[0.7, -0.45], [2.1, -0.2]]], [1, [[0.7, -0.6], [2.1, -0.75]]], [0, [[2.6, 1.3], [2.25, 1.75], [2.42, 2.0], [2.6, 1.8], [2.78, 2.0], [2.95, 1.75], [2.6, 1.3]]]],
    [[0, arc(0, 0.75, 1.25, -60, 240)], [1, arc(0, 0.75, 0.62, -62, 242, 1.25)], [0, [[-0.62, -0.33], [0.62, -0.33]]], [4, [[-0.55, -0.35], [-0.4, -1.2]]], [4, [[0.55, -0.35], [0.4, -1.2]]], [1, [[-0.45, -1.2], [0.45, -1.2], [0.38, -1.8], [-0.38, -1.8], [-0.45, -1.2]]], [3, arc(-2.4, 0.9, 0.4, 0, 180)], [3, arc(-1.75, 0.9, 0.3, 0, 180)], [3, [[-2.8, 0.9], [-1.45, 0.9]]], [3, arc(2.3, -0.2, 0.4, 0, 180)], [3, [[1.9, -0.2], [3.0, -0.2]]], [2, [[-3.2, -2.2], [-1.8, -1.9], [0, -2.2], [1.6, -1.95], [3.2, -2.2]]]],
  ];
  const drawings = PICTURES.map((strokes) => {
    const q = sink(), path = []; // path: one entry per little quad: where the crayon is, and which
    strokes.forEach(([c, pts], si) => {
      const k = C(CRAYONS[c]);
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], l = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(l / 0.24)), dx = (x1 - x0) / l, dy = (y1 - y0) / l, w = 0.075;
        for (let j = 0; j < n; j++) {
          const a = (j / n) * l - 0.05, b = ((j + 1) / n) * l + 0.05, f = (d, s) => [x0 + dx * d - dy * s * w, 0.07 + si * 0.0012, -(y0 + dy * d + dx * s * w)];
          q.quad(f(a, -1), f(b, -1), f(b, 1), f(a, 1), k); path.push([x0 + dx * b, -(y0 + dy * b), c]);
        }
      }
    });
    return { geo: q.done(), path };
  });
  const ink = new THREE.Mesh(drawings[0].geo, glowMat); // swapped for each picture; the spare ones are freed in dispose()
  ink.matrixAutoUpdate = false; ink.matrix.copy(paperM); ink.frustumCulled = false;
  const inkMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); ink.material = inkMat;
  group.add(ink);
  let picture = 0;

  // ---------------------------------------------------------- merge the still things
  const nearMesh = mesh(mergeGeometries(near), toyMat, true, true), lowMesh = mesh(mergeGeometries(low), toyMat, false, true), bigMesh = mesh(mergeGeometries(big), roomMat, false, false);
  const glowMesh = new THREE.Mesh(mergeGeometries(glows), glowMat);
  const shadeMesh = new THREE.Mesh(mergeGeometries(shades), shadeMat); shadeMesh.renderOrder = 1;
  group.add(nearMesh, lowMesh, bigMesh, glowMesh, shadeMesh);
  A.build(); B.build(); K.build();

  // ---------------------------------------------------------- reactions
  const lit = { dark: 0, lamp: 0, gain: 1, beam: 0, dusk: 0 };
  let lampOn = 1, lampK = 1, statue = 0, roomsDirty = true, snailHue = 0;
  const at = new THREE.Vector3();
  const semis = (n) => Math.pow(2, n / 12);
  const pos3 = ([x, z], y = 1) => ({ x, y, z });
  const confetti = (x, y, z, n = 14, speed = 3, color = RAINBOW) => parts.emit(n, x, y, z, { color, speed, up: speed * 1.3, size: 0.15, life: 1.1, g: 8 });
  const twinkle = (x, y, z, n = 10, color = ['#ffe08a', '#ffffff', '#ffb0c8'], speed = 2.4) => parts.emit(n, x, y, z, { color, speed, sphere: true, size: 0.13, life: 0.9, g: 1, drag: 1.4 });

  function toot() {
    const p = cars[0].position;
    audio.play('ty_toot', p);
    parts.emit(8, p.x, p.y + 2.1, p.z, { color: ['#ffffff', '#f3e7d2'], speed: 0.6, up: 2.4, size: 0.3, life: 1.3, g: -0.4, drag: 0.8 });
    sched.play('train', 6, (k) => { train.boost = smoothstep(0, 0.12, k) * smoothstep(1, 0.6, k); }, () => { train.boost = 0; });
  }
  // The pile goes over, then hops back up in the next arrangement
  function topple() {
    const from = blockSets[blockSet], next = (blockSet + 1) % blockSets.length, to = blockSets[next], order = to.map((_, i) => i).sort((a, b) => to[a][1] - to[b][1]);
    let hits = 0, clacks = 0;
    if (!sched.play('blocks', 7.6, (k, t) => {
      blocks.forEach((o, i) => {
        const [x0, y0, z0, r0] = from[i], [fx, fz, fr] = FALLEN[i], [x1, y1, z1, r1] = to[i], fall = 0.45 + y0 * 0.09, d = 0.12 * (3 - y0 / BS), q = clamp01((t - d) / fall);
        const slot = 3.4 + order.indexOf(i) * 0.38, u = clamp01((t - slot) / 0.55), rolls = 1 + (i % 2);
        if (u <= 0) {
          const b = clamp01((t - d - fall) / 0.35), bounce = Math.sin(b * Math.PI) * 0.35;
          o.position.set(lerp(x0, fx, q), lerp(y0, BS / 2, q * q) + bounce + Math.sin(q * Math.PI) * 0.5, lerp(z0, fz, q));
          o.rotation.set(q * rolls * Math.PI / 2 * (fz > 0 ? 1 : -1), lerp(r0, fr, q), 0);
        } else {
          const e = smoothstep(0, 1, u);
          o.position.set(lerp(fx, x1, e), lerp(BS / 2, y1, e) + Math.sin(u * Math.PI) * 1.9, lerp(fz, z1, e));
          o.rotation.set(rolls * Math.PI / 2 * (fz > 0 ? 1 : -1) * (1 - e), lerp(fr, r1, e), 0);
        }
      });
      while (clacks < 9 && t > 3.95 + clacks * 0.38) { audio.play('ty_clack', pos3(BLOCKS), 0.8, 0.8 + clacks * 0.07); clacks++; }
      if (!hits && t > 0.6) { hits = 1; parts.emit(12, BLOCKS[0], 0.3, BLOCKS[1], { color: ['#ffffff', '#e8d8b8'], speed: 3, up: 1, size: 0.2, life: 0.7, g: 1, drag: 2, jitter: 3, flat: true }); }
    }, () => { blockSet = next; twinkle(BLOCKS[0], 4, BLOCKS[1], 12); })) return;
    audio.play('ty_topple', pos3(BLOCKS));
  }
  function windRobot(b) {
    b.wind = 3.2; b.pause = 0;
    audio.play('ty_wind', b.o.position, 1, 1 + (b.phase - 1) * 0.14);
    twinkle(b.x, 2.8, b.z, 8, ['#ffe08a', '#ffffff']);
  }
  function whipTop() { topS.fast = 1; audio.play('ty_top', top.position); twinkle(top.position.x, 1.6, top.position.z, 10); }
  function boing() {
    let popped = 0;
    if (!sched.play('jack', 6.2, (k, t) => {
      jackCrank.rotation.x = Math.min(t, 1.35) * 9;
      const out = t < 1.35 ? 0 : 1, wob = Math.exp(-(t - 1.35) * 1.1), shut = smoothstep(5.2, 5.9, t);
      if (out && !popped) { popped = 1; confetti(JACK[0], 3.4, JACK[1], 24, 4); }
      jackLid.rotation.x = out ? -2.0 * smoothstep(1.35, 1.45, t) * (1 - smoothstep(5.7, 6.1, t)) + Math.sin(t * 20) * 0.08 * wob * (1 - shut) : Math.sin(t * 26) * 0.05;
      jackBody.visible = out && shut < 0.98;
      const h = Math.max((2.6 + Math.sin((t - 1.35) * 9) * 1.5 * wob) * smoothstep(1.33, 1.5, t) * (1 - shut), 0.25);
      jackPose(h, Math.sin(t * 5.2) * 0.24 * (0.3 + wob), t);
    }, () => { jackLid.rotation.x = 0; jackBody.visible = false; })) return;
    audio.play('ty_jack', pos3(JACK));
  }
  function jackPose(h, sway, t) {
    jackSpring.scale.set(1, h, 1); jackBody.rotation.z = sway; jackHead.position.y = h; jackHead.rotation.z = sway * 1.2; jackHead.scale.setScalar(clamp01(h / 1.4) * 0.35 + 0.65);
    horns.forEach((n, i) => { n.rotation.z = -sway * 1.8 + Math.sin(t * 9 + i) * 0.16; n.rotation.x = Math.cos(t * 8 + i * 2) * 0.12; });
    mitts.forEach((m, i) => { m.rotation.z = (i ? 1 : -1) * Math.sin(t * 10) * 0.35; });
  }
  function pourMarbles() {
    audio.play('ty_pour', RUNPOS);
    marbles.forEach((m, i) => { if (m.extra) { if (!m.on) { m.on = true; m.t = -(i - 3) * 0.42; } } });
    confetti(RUN[0], 8.6, RUN[1], 8, 2);
    sched.play('run', 9, () => {});
  }
  function race() {
    const win = Math.floor(Math.random() * 3), pace = [0, 1, 2].map((i) => (i === win ? 1.65 : 1.9 + Math.random() * 0.35));
    let cheered = 0;
    if (!sched.play('cars', 7, (k, t) => {
      racers.forEach((r, i) => {
        const go = clamp01((t - 0.7) / pace[i]), back = smoothstep(4.5, 6.8, t), rev = t < 0.7 ? Math.sin(t * 60) * 0.04 : 0;
        r.z = lerp(lerp(-5.0, 7.2 + (i === win ? 0.5 : 0), go * go * (1.7 - 0.7 * go)), -5.0, back) + rev;
        placeRacer(r);
        if (i === win && go >= 0.88 && !cheered) { cheered = 1; confetti(r.o.position.x, 2.6, r.o.position.z, 26, 4); audio.play('ty_cheer', r.o.position); }
        if (i === win && t > 2.6 && t < 4.3) r.o.position.y += Math.abs(Math.sin((t - 2.6) * 7.4)) * 0.8;
      });
    }, () => { racers.forEach((r) => { r.z = -5; placeRacer(r); }); })) return;
    audio.play('ty_race', pos3(RAMP));
  }
  function loopPlane() { if (sched.play('plane', 2.6, (k) => { flight.loop = smoothstep(0, 1, k); }, () => { flight.loop = 0; })) audio.play('ty_swoosh', plane.position); }
  function bounceBalls() {
    let last = [0, 0, 0];
    if (!sched.play('balls', 5, (k, t) => {
      balls.forEach((b, i) => {
        const u = Math.max(0, t - i * 0.22), beats = u / 0.62, n = Math.floor(beats), f = beats - n, h = 5.2 * Math.pow(0.74, n) * (n < 7 ? 1 : 0);
        const y = 4 * f * (1 - f) * h, sq = h > 0.4 && y < 0.5 && u > 0 ? 1 - 0.28 * (1 - y / 0.5) * clamp01(h / 3) : 1;
        b.o.position.y = BALL_R * sq + y; b.o.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq)); b.o.rotation.y = i + u * 1.4 * (1 - k);
        if (n > last[i] && n < 6) { last[i] = n; audio.play('ty_bounce', b.o.position, clamp01(h / 4) + 0.15, 0.85 + i * 0.18 + n * 0.03); }
      });
    }, () => balls.forEach((b, i) => { b.o.position.copy(b.home); b.o.scale.setScalar(1); }))) return;
    audio.play('ty_bounce', balls[0].home);
  }
  const ROLL = Math.atan2(...((a, b) => [a[0] - b[0], a[1] - b[1]])(P(-15, 25.4), BALLS[0]));
  function rollBall() { // batted: rolls off, slows, and rolls home
    const b = balls[0];
    if (sched.has('balls') || !sched.play('roll', 4.2, (k) => {
      const d = 6.4 * (k < 0.45 ? 1 - Math.pow(1 - k / 0.45, 2.4) : 1 - smoothstep(0.5, 1, k));
      b.o.position.set(b.home.x + Math.sin(ROLL) * d, BALL_R + Math.abs(Math.sin(k * 14)) * 0.5 * clamp01(1 - k * 4), b.home.z + Math.cos(ROLL) * d);
      b.o.rotation.set(0.4, ROLL, 0.3); b.o.rotation.x = 0.4 + d / BALL_R;
    }, () => { b.o.position.copy(b.home); b.o.rotation.set(0.4, 0, 0.3); })) return;
    audio.play('ty_bounce', b.home); audio.play('ty_chirp', catRoot.position);
  }
  function tipCups() { // the cat knocks the cups over; they set themselves right when it has gone
    if (!sched.play('cups', 14, (k, t) => {
      cups.forEach((c, i) => {
        const q = clamp01((t - (2 - i) * 0.12) / 0.6), up = smoothstep(11.5 + i * 0.7, 12.2 + i * 0.7, t), fx = [-0.8, 2.6, -3.0][i], fz = [-2.4, -2.9, -1.3][i], lie = c.r * 0.92;
        const e = q * (1 - up);
        c.o.position.set(fx * e, lerp(c.y, lie, e * e) + Math.sin(q * Math.PI) * 0.7 * (up ? 0 : 1) + Math.sin(up * Math.PI) * 2, fz * e);
        c.o.rotation.set(-e * 1.75, e * [0.3, -0.8, 0.9][i], 0);
      });
    }, () => { cupsDown = false; cups.forEach((c) => { c.o.position.set(0, c.y, 0); c.o.rotation.set(0, 0, 0); }); })) return;
    cupsDown = true;
    audio.play('ty_topple', pos3(CUPS), 0.7, 1.25); audio.play('ty_chirp', catRoot.position);
  }
  const TUNE = [0, 2, 4, 5, 7, 9, 11, 12];
  function strike(i, quiet) {
    const b = bars[i], m = mallets[i > 3 ? 1 : 0];
    at.set(barX(i), 0.8, 0).applyMatrix4(xyloM);
    audio.play('ty_bar', at, quiet ? 0.7 : 1, semis(TUNE[i])); // rings again even while the bar still shakes, so tunes can be played
    twinkle(at.x, at.y + 0.3, at.z, quiet ? 3 : 7, [RAINBOW[i], '#ffffff'], 2.2);
    sched.active.delete('bar' + i);
    sched.play('bar' + i, 0.55, (k) => {
      b.position.y = 0.62 - 0.14 * Math.sin(k * Math.PI * 5) * (1 - k) ** 2; b.rotation.x = Math.sin(k * 30) * 0.03 * (1 - k);
      m.position.set(barX(i), 0.98 + Math.sin(k * Math.PI) * 0.9, 0.7 * k); m.rotation.set(-0.35 - 0.5 * Math.sin(k * Math.PI), 0, 0);
    }, () => { b.position.y = 0.62; b.rotation.x = 0; if (!bars.some((_, j) => sched.has('bar' + j))) parkMallets(); });
  }
  function draw() {
    if (sched.has('draw')) return;
    picture = (picture + 1) % drawings.length;
    const d = drawings[picture], n = d.path.length, DUR = 8.4;
    ink.geometry = d.geo; d.geo.setDrawRange(0, 0);
    let held = -1;
    sched.play('draw', DUR, (k, t) => {
      const f = clamp01((t - 0.5) / (DUR - 1.3)) * (n - 1), i = Math.floor(f), [x, z, c] = d.path[i];
      d.geo.setDrawRange(0, t < 0.5 ? 0 : (i + 1) * 6);
      if (c !== held) { if (held >= 0) parkCrayon(crayons[held]); held = c; }
      const o = crayons[c].o, lift = Math.max(1 - clamp01(t / 0.5), clamp01((t - DUR + 0.7) / 0.7)), home = crayons[c].home;
      o.position.set(lerp(x, home[0], lift), 0.1 + lift * 1.4, lerp(z, home[2], lift));
      o.rotation.set(0.42 + Math.sin(t * 17) * 0.07, 0, -0.3 + Math.cos(t * 15) * 0.07);
    }, () => { if (held >= 0) parkCrayon(crayons[held]); d.geo.setDrawRange(0, Infinity); at.set(0, 1, 0).applyMatrix4(paperM); twinkle(at.x, 1, at.z, 14); audio.play('ty_done', at); });
    audio.play('ty_draw', pos3(PAPER));
  }
  function houseParty() {
    let step = -1;
    const rest = roomLit.slice();
    if (!sched.play('house', 4.6, (k, t) => {
      const s = Math.floor(t / 0.26);
      if (s === step) return;
      step = s; roomsDirty = true;
      const order = [0, 1, 3, 2, 4];
      for (let i = 0; i < 5; i++) roomLit[i] = s < 5 ? (order.indexOf(i) <= s ? 1.1 : 0.3) : s < 15 ? (order[s % 5] === i ? 0.4 : 1.1) : 1.06;
    }, () => { rest.forEach((_, i) => { roomLit[i] = roomRest(); }); roomsDirty = true; })) return;
    audio.play('ty_house', pos3(HOUSE));
    confetti(HOUSE[0], 9, HOUSE[1], 14, 3);
  }
  const roomRest = () => lerp(0.84, 1.02, Math.max(lit.dark, lit.dusk * 0.7));
  function teaParty() {
    if (!sched.play('tea', 5.4, (k, t) => {
      const e = smoothstep(0, 0.1, k) * smoothstep(1, 0.9, k);
      pot.position.y = 1.46 + 1.0 * hold(k, 0.12, 0.42) * (k < 0.5 ? 1 : 0); pot.rotation.z = -0.75 * smoothstep(0.1, 0.18, k) * smoothstep(0.42, 0.34, k); pot.rotation.y = t * 1.6 * (k < 0.42 ? 1 : 0);
      guests.forEach((g, i) => {
        const sip = smoothstep(0.42 + i * 0.05, 0.54 + i * 0.05, k) * smoothstep(0.9, 0.8, k);
        g.arm.rotation.x = -sip * 0.75; g.arm.rotation.z = -sip * 0.3; g.head.rotation.x = -sip * 0.3; g.head.rotation.z = Math.sin(t * 6 + i * 2) * 0.13 * e * (1 - sip); g.body.position.y = Math.abs(Math.sin(t * 5 + i)) * 0.16 * e * (1 - sip);
        const r = lerp(1.15, 1.75, sip); g.cup.position.set(Math.sin(g.a) * r + Math.cos(g.a) * -0.35 * sip, 1.47 + sip * 1.15, Math.cos(g.a) * r + Math.sin(g.a) * 0.35 * sip); g.cup.rotation.x = Math.cos(g.a) * 0.5 * sip; g.cup.rotation.z = -Math.sin(g.a) * 0.5 * sip;
      });
      if (k > 0.14 && k < 0.4 && Math.random() < 0.4) { at.set(-0.55, 3, 0.35).applyMatrix4(teaM); parts.emit(1, at.x, at.y, at.z, { color: ['#ffffff', '#f3e7d2'], speed: 0.3, up: 1.2, size: 0.2, life: 1, g: -0.5, drag: 0.8 }); }
    }, () => { pot.position.y = 1.46; pot.rotation.set(0, 0, 0); guests.forEach((g) => { g.arm.rotation.set(0, 0, 0); g.head.rotation.set(0, 0, 0); g.body.position.y = 0; g.cup.position.copy(g.cupHome); g.cup.rotation.set(0, 0, 0); }); })) return;
    audio.play('ty_tea', pos3(TEA));
  }
  function tapCat() {
    if (cat.state === 'sleep') {
      cat.alert = 1.6; audio.play('ty_mrrp', catRoot.position);
      if (lit.dark > 0.5) { if (parade.on) { statue = 3.2; audio.play('ty_freeze', null); } } else cat.nap = Math.min(cat.nap, 1.4); // at night everybody plays statues; by day it gets up
      return;
    }
    catSay('ty_meow');
    if (cat.state === 'walk') { cat.state = 'greet'; cat.t = 0; poseTo.p = POSES.sit; poseTo.rate = 3.2; }
    at.set(cat.x, 7, cat.z); parts.emit(7, at.x, at.y, at.z, { color: ['#ff8fa8', '#ffb0c8'], speed: 1, up: 1.6, size: 0.2, life: 1.3, g: -0.6, drag: 0.6, jitter: 1.4 });
  }
  function clickLamp() {
    lampOn = lampOn ? 0 : 1;
    audio.play('ty_click', LAMP);
    sched.play('lamp', 1.5, (k) => { lampHead.rotation.x = bulbNod.rotation.x = Math.sin(k * TAU * 2) * 0.12 * (1 - k); }, () => { lampHead.rotation.x = bulbNod.rotation.x = 0; });
    if (lampOn) twinkle(LAMP.x, LAMP.y - 2, LAMP.z, 14, ['#ffe08a', '#fff3c0'], 4);
  }
  function snailGlow() {
    snailHue = (snailHue + 1) % 5; audio.play('ty_snail', pos3(SNAIL), 1, semis([0, 2, 4, 7, 9][snailHue]));
    sched.play('snail', 1.4, (k) => { const s = 1 + Math.sin(k * TAU * 2) * 0.12 * (1 - k); snail.scale.set(1, s, 1 / s); snail.rotation.z = Math.sin(k * TAU * 1.5) * 0.08 * (1 - k); }, () => { snail.scale.setScalar(1); snail.rotation.z = 0; });
    twinkle(SNAIL[0], 2.4, SNAIL[1], 12, SNAILS[snailHue]);
  }
  const SNAILS = ['#8ff0c0', '#ffc46a', '#ff9ac0', '#9ab8ff', '#d8a0ff'];
  function starShow() {
    if (!sched.play('proj', 7, (k) => { proj.burst = smoothstep(0, 0.1, k) * smoothstep(1, 0.55, k); }, () => { proj.burst = 0; })) { proj.hue++; return; }
    proj.hue++; audio.play('ty_stars', pos3(PROJ, 3));
    twinkle(PROJ[0], 4, PROJ[1], 20, ['#ffe08a', '#8ad0ff', '#ffa0c0'], 5);
  }
  function openChest() {
    if (!sched.play('chest', 6, (k, t) => {
      const o = smoothstep(0, 0.12, k) * smoothstep(1, 0.92, k), up = smoothstep(0.1, 0.24, k) * smoothstep(0.88, 0.76, k);
      chestLid.rotation.z = 1.15 * o + Math.sin(t * 22) * 0.02 * o;
      sock.visible = up > 0.02; sock.position.y = lerp(-9, -1.5, up);
      sockNodes.forEach((n, i) => { n.rotation.x = Math.sin(t * 3.1 - i * 0.8) * 0.16; n.rotation.z = -0.1 - (i > 2 ? 0.1 : 0) + Math.sin(t * 2.2 - i * 0.6) * 0.07; });
      const chat = Math.max(0, Math.sin(t * 13)) * (k > 0.26 && k < 0.7 ? 1 : 0); sockJaw.rotation.z = -chat * 0.42; sockHead.rotation.z = chat * 0.14;
      sockHead.rotation.y = sockJaw.rotation.y = Math.sin(t * 1.9) * 0.35;
    }, () => { chestLid.rotation.z = 0; sock.visible = false; })) return;
    audio.play('ty_chest', CHEST_POS);
    parts.emit(18, CHEST.x + 3, CHEST.h + 1, CHEST.z, { color: RAINBOW, speed: 4, up: 9, size: 0.3, life: 1.5, g: 9, jitter: 6, flat: true });
  }
  const CHEST_POS = { x: CHEST.x, y: 8, z: CHEST.z };
  function bookworm() {
    if (!sched.play('worm', 4.8, (k, t) => {
      const o = smoothstep(0, 0.12, k) * smoothstep(1, 0.9, k), out = smoothstep(0.14, 0.32, k) * smoothstep(0.86, 0.7, k);
      wormBook.position.x = o * 2.2; wormBits[0].visible = out > 0.02;
      wormBits[0].position.x = 1.2 + o * 2.2 - (1 - out) * 3.2;
      wormBits.forEach((n, i) => { n.rotation.z = Math.sin(t * 6 - i * 1.1) * 0.35 * out + (i === 1 ? 0.3 : 0); n.rotation.y = Math.sin(t * 2.4 - i * 0.5) * 0.2; });
      wormHead.rotation.z = -0.3 + Math.sin(t * 9) * 0.12;
    }, () => { wormBook.position.x = 0; wormBits[0].visible = false; })) return;
    audio.play('ty_worm', { x: WORM[0], y: 9, z: WORM[2] });
  }
  function dustBunnies() {
    if (!sched.play('bed', 5.2, (k, t) => {
      bunnies.forEach((b, i) => {
        const [hx, hz] = BUNNY_HOME[i], u = clamp01((k - i * 0.05) / 0.85), out = Math.sin(clamp01(u) * Math.PI), z = hz + 11.5 * smoothstep(0, 0.8, out), hop = Math.abs(Math.sin(t * 8 + i)) * 1.1 * (out > 0.02 ? 1 : 0);
        b.visible = u > 0 && u < 1; b.position.set(hx + Math.sin(u * TAU) * 2.6, FLOOR + hop, z); b.rotation.y = u < 0.45 ? 0 : lerp(0, Math.PI, smoothstep(0.42, 0.56, u)); b.scale.y = 1 + Math.sin(t * 16 + i) * 0.1;
      });
      if (k < 0.8 && Math.random() < 0.25) parts.emit(1, 11 + (Math.random() - 0.5) * 10, 0.4, -34, { color: ['#d8d2e4', '#b5aec6'], speed: 1, up: 0.8, size: 0.25, life: 1, g: 1, drag: 1 });
    }, () => bunnies.forEach((b) => { b.visible = false; }))) return;
    audio.play('ty_bunny', { x: 11, y: 2, z: BED.z });
  }
  function paradeJig() { audio.play('ty_jig', pegs.visible ? dummy.position : null); sched.play('jig', 3.4, (k) => { parade.jig = smoothstep(0, 0.1, k) * smoothstep(1, 0.8, k); }, () => { parade.jig = 0; }); }

  // ---------------------------------------------------------- tapping: invisible shapes, each tied to a toy
  const items = [], targets = [], proxyMat = new THREE.MeshBasicMaterial();
  const item = (name, act, geo, x, y, z, yaw = 0, reach = 30) => {
    const m = new THREE.Mesh(geo, proxyMat);
    m.position.set(x, y, z); m.rotation.y = yaw; m.visible = false; group.add(m);
    const it = { name, act, obj: m, reach, on: () => true };
    m.userData.item = it; items.push(it); targets.push(m);
    return it;
  };
  const B3 = (a, b, c) => new THREE.BoxGeometry(a, b, c), S3 = (r) => new THREE.SphereGeometry(r, 8, 6);
  const trainHit = cars.map(() => item('ty_train', toot, B3(1.9, 2.4, 3), 0, 0, 0, 0, 46));
  item('ty_blocks', topple, B3(6.4, 4.5, 2.4), BLOCKS[0], 2.2, BLOCKS[1], FACE);
  item('ty_blocks', topple, new THREE.CylinderGeometry(2.0, 2.0, 2.8, 8), CUPS[0], 1.5, CUPS[1]).act = () => tipCups();
  const botHit = bots.map((b) => item('ty_robots', () => windRobot(b), B3(1.9, 3, 1.7), 0, 0, 0, 0, 44));
  const topHit = item('ty_top', whipTop, new THREE.CylinderGeometry(1.4, 1.1, 3.1, 8), 0, 1.5, 0, 0, 40);
  item('ty_jack', boing, B3(3, 3, 3), JACK[0], 1.5, JACK[1], FACE - 0.35, 40);
  const runHit = item('ty_marble', pourMarbles, B3(7.4, 8.6, 1.8), RUN[0], 4.3, RUN[1], runYaw);
  item('ty_cars', race, B3(5, 4.6, 14), RAMP[0], 2.1, RAMP[1], RAMP_YAW);
  const planeHit = item('ty_plane', loopPlane, S3(1.7), 0, 0, 0, 0, 50);
  balls.forEach((b) => { b.hit = item('ty_balls', bounceBalls, S3(1.35), 0, 0, 0, 0, 40); });
  bars.forEach((_, i) => { at.set(barX(i), 0.6, 0).applyMatrix4(xyloM); item('ty_bar' + i, () => strike(i), B3(1.12, 0.9, barLen(i) + 1), at.x, at.y, at.z, FACE, 26); });
  item('ty_crayons', draw, B3((PW * 2 + 0.6) * PS, 0.5, (PH * 2 + 3) * PS), PAPER[0] + 0.3, 0.2, PAPER[1] + 0.3, PYAW, 0);
  item('ty_house', houseParty, B3(7.4, 8.6, 4.4), HOUSE[0], 4.3, HOUSE[1], FACE + 0.12);
  item('ty_tea', teaParty, new THREE.CylinderGeometry(4.2, 4.2, 4.2, 10), TEA[0], 2.1, TEA[1]);
  const catHit = item('ty_cat', tapCat, B3(3.4, 6, 9), 0, 0, 0, 0, 50);
  item('ty_lamp', clickLamp, S3(4), LAMP.x + 1, LAMP.y, LAMP.z - 1, 0, 46);
  item('ty_nightlight', snailGlow, S3(2.1), SNAIL[0], 1.8, SNAIL[1], 0, 40);
  item('ty_projector', starShow, new THREE.CylinderGeometry(1.7, 1.7, 4.2, 8), PROJ[0], 2, PROJ[1], 0, 40);
  item('ty_chest', openChest, B3(CHEST.d + 1, 11, CHEST.w + 1), CHEST.x, 5, CHEST.z, 0, 0);
  item('ty_shelf', bookworm, B3(X + SHELF.x, 19, SHELF.z1 - SHELF.z0), (-X + SHELF.x) / 2, 9, (SHELF.z0 + SHELF.z1) / 2, 0, 0);
  item('ty_bed', dustBunnies, B3(48, 18, 22), 23, 8.5, -48.5, 0, 0);
  const paradeHit = Array.from({ length: PARADE }, () => { const it = item('ty_parade', paradeJig, B3(1.6, 3, 1.6), 0, -50, 0, 0, 34); it.on = () => pegs.visible; return it; });
  item('sun', cycleTime, new THREE.CircleGeometry(WIN.r + 1, 16), WIN.x, WIN.spring - 1, Z0 + 0.6, 0, 0); // the window: tap the sky and the day moves on
  item('sun', cycleTime, new THREE.PlaneGeometry(16, 16).rotateZ(Math.PI / 2).rotateY(-Math.PI / 2).rotateZ(-0.66), slopeAt(1, 17, 6)[0], slopeAt(1, 17, 6)[1], 6, 0, 0);
  proxyMat.side = THREE.DoubleSide;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(X * 2, Z1 - Z0).rotateX(-Math.PI / 2), proxyMat); ground.position.set(0, 0, (Z0 + Z1) / 2); ground.visible = false; group.add(ground); targets.push(ground);
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), wp = new THREE.Vector3(), hits = [];
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    ray.setFromCamera(ndc.set((px / w) * 2 - 1, 1 - (py / h) * 2), camera);
    hits.length = 0; ray.intersectObjects(targets, false, hits);
    const hit = hits.find((q) => !q.object.userData.item || q.object.userData.item.on());
    let it = hit && hit.object.userData.item;
    if (it === runHit && hits.some((q) => q.object === catHit.obj)) it = catHit; // the marble run is mostly gaps: the cat behind it wins
    // A near miss still counts, and small moving things win over the big still ones behind them.
    if (!it || !it.reach) {
      let best = 1;
      for (const c of items) {
        if (!c.reach || !c.on()) continue;
        c.obj.getWorldPosition(wp);
        if (hit && hit.distance < wp.distanceTo(camera.position) - 5) continue;
        wp.project(camera);
        const d = Math.hypot(((wp.x + 1) / 2) * w - px, ((1 - wp.y) / 2) * h - py) / c.reach;
        if (wp.z < 1 && d < best) { best = d; it = c; }
      }
    }
    if (it) { it.act(); return it.name; }
    const p = hit ? hit.point : wp.copy(ray.ray.direction).multiplyScalar(40).add(camera.position);
    audio.play('ty_pat', p, 0.9);
    twinkle(p.x, Math.max(p.y, 0) + 0.3, p.z, 10, ['#ffe08a', '#f3dcae', '#8fd0c8', '#ff9f8a']);
    return 'ty_rug';
  }

  // ---------------------------------------------------------- frame
  // Things a robot bumps into: [x, z, radius]
  const WALLS = [[...HOUSE, 4.6], [...RUN, 4.0], [...TOPSPOT, 2.1], [...JACK, 2.5], [...BLOCKS, 4.3], ...[-3, 0, 3].map((k) => [...V(-0.7 + k, -6.8), 2.7]), [...PAPER, 3.4]];
  const free = (x, z, me) => {
    if (x * x + z * z > 9.7 * 9.7) return false;
    for (const [a, b, r] of WALLS) if ((x - a) ** 2 + (z - b) ** 2 < r * r) return false;
    for (const o of bots) if (o !== me && (x - o.x) ** 2 + (z - o.z) ** 2 < 3.6) return false;
    return true;
  };
  function stepBots(dt, t, still) {
    const dance = lit.dark > 0.6 && !still;
    bots.forEach((b, i) => {
      if (still) return;
      let walk = 0;
      b.wind = Math.max(0, b.wind - dt); b.bump = Math.max(0, b.bump - dt * 2.4);
      if (b.wind > 0) { b.h += dt * 9 * Math.sin((b.wind / 3.2) * Math.PI); b.want = b.h; walk = 1.4; } else if (dance) { b.h += Math.sin(t * 2.6 + i * 2) * dt * 2.2; b.want = b.h; walk = 1; } else if (b.pause > 0) b.pause -= dt; else {
        const off = wrap(b.want - b.h);
        b.h += Math.max(-2.8 * dt, Math.min(2.8 * dt, off));
        walk = 1;
        if (Math.abs(off) < 0.12) {
          const nx = b.x + Math.sin(b.h) * b.v * dt, nz = b.z + Math.cos(b.h) * b.v * dt;
          if (free(nx, nz, b)) { b.x = nx; b.z = nz; } else { // bump: shudder, think, pick a clear way
            b.pause = 0.55; b.bump = 1; b.want = b.h + Math.PI;
            for (let k = 0; k < 9; k++) { const a = b.h + (Math.random() * 0.8 + 0.5) * Math.PI; if (free(b.x + Math.sin(a) * 1.6, b.z + Math.cos(a) * 1.6, b)) { b.want = a; break; } }
            audio.play('ty_clank', b.o.position, 0.35, 0.9 + i * 0.15);
          }
        }
      }
      b.phase += dt * (6 + (b.wind > 0 ? 8 : 0)) * (walk > 0 ? 1 : 0);
      const s = Math.sin(b.phase), up = dance ? 1 : 0;
      b.o.position.set(b.x, Math.abs(s) * 0.09 * walk + (dance ? Math.abs(Math.sin(t * 5.4)) * 0.25 : 0), b.z);
      b.o.rotation.set(b.bump * -0.22, b.h, s * 0.09 * walk);
      b.ll.rotation.x = s * 0.5 * walk; b.lr.rotation.x = -s * 0.5 * walk;
      b.al.rotation.x = -s * 0.55 * walk - up * (1.9 + Math.sin(t * 5.4) * 0.7); b.ar.rotation.x = s * 0.55 * walk - up * (1.9 - Math.sin(t * 5.4) * 0.7);
      b.head.rotation.y = Math.sin(t * 1.3 + i * 2) * 0.3 + b.bump * Math.sin(t * 40) * 0.2;
      b.key.rotation.z = -t * (b.wind > 0 ? 16 : 2.4);
    });
  }
  const flight = { a: 0.4, loop: 0 };
  function stepPlane(dt, t) {
    flight.a += dt * 0.3;
    const a = flight.a, R = 9.5 + Math.sin(a * 0.7) * 2.2, y = 11.4 + Math.sin(a * 1.9) * 0.8, L = flight.loop * TAU;
    const x = Math.cos(a) * R, z = -Math.sin(a) * R, yaw = Math.atan2(-Math.sin(a), -Math.cos(a)), up = (1 - Math.cos(L)) * 1.5, fwd = Math.sin(L) * 1.5;
    plane.position.set(x + Math.sin(yaw) * fwd, y + up, z + Math.cos(yaw) * fwd);
    plane.rotation.set(-L - Math.cos(a * 1.9) * 0.1, yaw, flight.loop ? 0 : -0.35 + Math.sin(t * 1.3) * 0.08);
  }
  let mote = 0, lastBulb = -1;
  const c0 = new THREE.Color(), a0 = { x: 0, y: 0, z: 0 }, b0 = { x: 0, y: 0, z: 0 };
  function update(dt, t) {
    statue = Math.max(0, statue - dt);
    const still = statue > 0;
    sched.update(dt);

    // the train: each vehicle sits on two points of the track, so it climbs the bridge truly
    train.s = (train.s + (still ? 0 : dt * (2.7 + train.boost * 7))) % TRACK;
    cars.forEach((c, i) => {
      const s = train.s - i * 2.52 - (i ? 0.2 : 0); along(s + 0.7, a0); along(s - 0.7, b0);
      const dx = a0.x - b0.x, dy = a0.y - b0.y, dz = a0.z - b0.z;
      c.position.set((a0.x + b0.x) / 2, (a0.y + b0.y) / 2 - 0.03, (a0.z + b0.z) / 2);
      c.rotation.set(-Math.atan2(dy, Math.hypot(dx, dz)), Math.atan2(dx, dz), still ? 0 : Math.sin(t * 7 + i) * 0.012);
      trainHit[i].obj.position.set(c.position.x, c.position.y + 1, c.position.z); trainHit[i].obj.rotation.y = c.rotation.y;
    });
    if (!still && (train.puff -= dt) < 0) { train.puff = train.boost > 0.3 ? 0.16 : 0.7; at.set(0, 2.1, 0.82).applyMatrix4(cars[0].matrix); if (at.y > 1) parts.emit(1, at.x, at.y, at.z, { color: ['#ffffff', '#f3e7d2'], speed: 0.15, up: 1.1, size: 0.22, life: 1.4, g: -0.3, drag: 0.6 }); }

    stepBots(dt, t, still); stepPlane(dt, t); stepMarbles(still ? 0 : dt); stepCat(dt, t); stepParade(dt, t, still); stepStars(dt, t, lit.dark + proj.burst * 0.35 * (1 - lit.dark));
    // the top: leans and wanders when it is whipped, otherwise hums round upright
    topS.fast = Math.max(0, topS.fast - dt * 0.11 * (still ? 0 : 1));
    const f = smoothstep(0, 0.3, topS.fast), spin = still ? 0 : 3 + topS.fast * 26 + lit.dark * 4;
    topS.spin += dt * spin; topBody.rotation.y = topS.spin;
    const r = f * 0.55; top.position.set(TOPSPOT[0] + Math.cos(t * 2.1) * r, 0, TOPSPOT[1] + Math.sin(t * 2.1) * r);
    top.rotation.set(Math.sin(t * 3.1) * (0.07 + 0.12 * f), 0, Math.cos(t * 3.1) * (0.07 + 0.12 * f));
    topHit.obj.position.set(top.position.x, 1.5, top.position.z);
    // Boing comes out to dance at night
    if (!sched.has('jack') && !still) {
      const up = lit.dark > 0.6 && parade.on ? parade.show : 0;
      if (up > 0.02 || jackBody.visible) { jackBody.visible = up > 0.02; jackLid.rotation.x = -2 * smoothstep(0, 0.4, up); if (jackBody.visible) jackPose(0.3 + up * (1.7 + Math.abs(Math.sin(t * 2.7)) * 0.9), Math.sin(t * 2.7) * 0.3, t * 0.7); }
    }
    if (!sched.has('tea') && lit.dark > 0.6 && !still) guests.forEach((g, i) => { g.head.rotation.z = Math.sin(t * 2.7 + i) * 0.16; g.body.position.y = Math.abs(Math.sin(t * 2.7 + i)) * 0.12; });
    else if (!sched.has('tea') && lit.dark < 0.6 && guests[0].body.position.y) guests.forEach((g) => { g.head.rotation.z = 0; g.body.position.y = 0; });

    botHit.forEach((h, i) => { h.obj.position.set(bots[i].x, 1.4, bots[i].z); h.obj.rotation.y = bots[i].h; });
    planeHit.obj.position.copy(plane.position); balls.forEach((b) => b.hit.obj.position.copy(b.o.position));
    catHit.obj.position.set(cat.x, cat.state === 'sleep' ? 2.4 : 3.4, cat.z); catHit.obj.rotation.y = cat.yaw;
    if (pegs.visible) paradeHit.forEach((h, i) => { pegs.getMatrixAt(i, dummy.matrix); h.obj.position.setFromMatrixPosition(dummy.matrix); h.obj.position.y += 1.4; });

    // light
    lampK = lerp(lampK, lampOn, 1 - Math.exp(-dt * 9));
    const lampGlow = lit.lamp * lampK;
    poolMat.color.setScalar(lampGlow); pool.visible = lampGlow > 0.02;
    const bk = lerp(0.62, 1, clamp01(lampGlow * 1.2 + (lampOn && lit.lamp < 0.1 ? 0.15 : 0)));
    if (bk !== lastBulb) { lastBulb = bk; bulbMat.color.setScalar(bk); }
    toyMat.color.copy(tint).multiplyScalar(lit.gain * lerp(1, 0.86 + 0.14 * lampK, lit.dark));
    snailShell.color.lerp(c0.set(SNAILS[snailHue]).multiplyScalar(lerp(0.85, 1.08 + Math.sin(t * 1.6) * 0.06, lit.dark)), 1 - Math.exp(-dt * 5));
    if (roomsDirty) { roomsDirty = false; lightRooms(); }
    if ((mote -= dt) < 0) { // dust in the sunbeams, sparkles in the dark
      mote = 0.5; const a = Math.random() * TAU, q = 3 + Math.random() * 12;
      parts.emit(1, Math.cos(a) * q, 1 + Math.random() * 8, Math.sin(a) * q, { color: lit.dark > 0.5 ? ['#a8c8ff', '#ffe9b0'] : ['#ffe9b8', '#fff6dc'], speed: 0.2, up: 0.15, size: 0.05, life: 4, g: 0, drag: 0.2 });
    }
    A.flush(); B.flush(); K.flush();
    parts.step(dt);
  }
  const tint = C('#ffffff');
  racers.forEach(placeRacer); lightRooms(); stepMarbles(0);
  posture(1, 0); update(0, 0);

  return {
    group, presets: PRESETS,
    camera: { pos: [20.2, 11.4, 20.2], target: [0, 2.9, 0], minDistance: 14, maxDistance: 36, maxPolarAngle: 1.42 },
    fog: { near: 170, far: 900, color: 'horizon' },
    joins: ['ty_train', 'ty_blocks', 'ty_robots', 'ty_top', 'ty_jack', 'ty_marble', 'ty_cars', 'ty_plane', 'ty_balls', ...bars.map((_, i) => 'ty_bar' + i),
      'ty_crayons', 'ty_house', 'ty_tea', 'ty_cat', 'ty_lamp', 'ty_nightlight', 'ty_projector', 'ty_chest', 'ty_shelf', 'ty_bed', 'ty_parade', 'ty_rug', 'sun'],
    sounds: SOUNDS, loopNames: ['ty_day', 'ty_night'],
    onLighting(cur) {
      const n = cur.nums, k = cur.colors, was = lit.dark;
      lit.dark = n.dark; lit.lamp = n.lamp; lit.gain = n.gain;
      tint.copy(k.tint); lit.dusk = n.dusk;
      roomMat.color.copy(k.tint).multiplyScalar(lerp(1, n.gain, 0.4)); outMat.color.setScalar(lerp(1, 0.55, n.dark));
      beamMat.color.setScalar(n.beam); beamDay.visible = n.beam > 0.03; duskMat.color.setScalar(n.dusk); beamDusk.visible = n.dusk > 0.03;
      stickerMat.color.copy(k.sticker).multiplyScalar(lerp(0.72, 1, n.dark)); glowMat.color.setScalar(lerp(0.88, 1, n.dark));
      projMat.color.setScalar(0.62 * clamp01(n.dark + proj.burst * 0.5));
      moon.visible = n.dark > 0.5;
      if (Math.abs(n.dark - was) > 1e-3 && !sched.has('house')) { const r = roomRest(); for (let i = 0; i < 5; i++) roomLit[i] = r; roomsDirty = true; }
    },
    onTime(name) { audio.setBeds([name === 'night' ? 'ty_night' : 'ty_day']); },
    reset() { lampOn = 1; },
    debug: { items, sched, cat, train, parade, bots, statue: () => statue, sendCat, SPOTS, HOMESPOT, wakeCat, POSES, poseTo, blocks, balls, cups, plane },
    busy: () => sched.busy(),
    tap, update,
    dispose() {
      for (const m of [marbleMesh, pegs, lanterns]) m.dispose();
      drawings.forEach((d) => d.geo.dispose());
      [roomMat, toyMat, outMat, glowMat, stickerMat, roomsMat, beamMat, duskMat, poolMat, projMat, shadeMat, inkMat, bulbMat, snailShell, proxyMat].forEach((m) => m.dispose());
      dotTex.dispose(); parts.dispose(); disposeObject(group);
    },
  };
}

// ------------------------------------------------------------------ sounds: every tune here is our own
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const tine = (s, at, n, vol = 0.5, dur = 1.0) => { s.tone({ at, dur, f: hz(n), vol, attack: 0.002 }); s.tone({ at, dur: dur * 0.4, f: hz(n) * 4, vol: vol * 0.22, attack: 0.001 }); };
const wood = (s, at, f, vol = 0.8) => { s.tone({ at, dur: 0.09, f: [[0, f], [0.08, f * 0.82]], vol, attack: 0.001 }); s.noise({ at, dur: 0.03, f: f * 2.2, q: 2, vol: vol * 0.5, attack: 0.001 }); };
const pizz = (s, at, n, vol = 0.4) => s.tone({ at, dur: 0.32, type: 'triangle', f: hz(n), vol, attack: 0.003 });
const many = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
const SOUNDS = {
  ty_toot: [1.1, 0.5, 0, (s) => [[0, 0.2], [0.27, 0.65]].forEach(([at, d]) => [622, 740, 932].forEach((f) => s.tone({ at, dur: d, type: 'triangle', f, vib: [5, 5], vol: 0.45, env: [[0.03, 1], [d * 0.8, 0.8], [d, 0]] })))],
  ty_topple: [1.5, 0.75, 0.05, (s) => many(15, (i, r) => wood(s, 0.05 + r * r * 1.1, 300 + Math.random() * 520, 0.85 - r * 0.4))],
  ty_clack: [0.2, 0.55, 0.04, (s) => wood(s, 0, 640, 1)],
  ty_wind: [3.2, 0.42, 0.03, (s) => { many(30, (i) => s.noise({ at: i * 0.05, dur: 0.025, f: 2600 + i * 40, q: 5, vol: 0.7, attack: 0.001 })); s.tone({ at: 1.5, dur: 1.6, type: 'square', f: [[0, 520], [1.5, 190]], low: 1400, vib: [22, 30], env: [[0.1, 0.4], [1.2, 0.3], [1.6, 0]] }); many(4, (i) => tine(s, 1.6 + i * 0.13, 79 + [0, 4, 7, 12][i], 0.35, 0.4)); }],
  ty_clank: [0.35, 0.45, 0.1, (s) => [[820, 0.9], [1340, 0.5], [2210, 0.3]].forEach(([f, v]) => s.tone({ dur: 0.28, f, vol: v, attack: 0.001 }))],
  ty_top: [4.6, 0.4, 0, (s) => { [261, 392, 523].forEach((f, i) => s.tone({ dur: 4.4, type: 'triangle', f: [[0, f * 0.5], [0.7, f], [3.2, f], [4.4, f * 0.7]], vib: [6 + i, 5], vol: 0.35, env: [[0.6, 1], [3, 0.7], [4.4, 0]] })); s.noise({ dur: 4.2, f: 900, q: 2, vol: 0.25, env: [[0.5, 1], [4.2, 0]], flutter: [12, 0.5] }); }],
  ty_jack: [3.4, 0.62, 0, (s) => { // a cranked little rising tune, then BOING
    [67, 71, 69, 74, 72, 76, 74, 78].forEach((n, i) => { tine(s, i * 0.165, n, 0.45, 0.35); s.noise({ at: i * 0.165, dur: 0.03, f: 1900, q: 4, vol: 0.3, attack: 0.001 }); });
    s.tone({ at: 1.35, dur: 1.7, type: 'triangle', f: [[0, 130], [0.1, 620], [0.3, 240], [0.5, 480], [0.75, 260], [1.0, 390], [1.6, 300]], vib: [13, 40], vol: 1 }); s.noise({ at: 1.35, dur: 0.08, f: 1200, vol: 0.8, attack: 0.001 });
    [500, 620, 540, 700].forEach((f, i) => s.tone({ at: 2.0 + i * 0.16, dur: 0.14, type: 'sawtooth', f: [[0, f], [0.07, f * 1.35], [0.14, f]], low: 1700, vol: 0.35 }));
  }],
  ty_pour: [1.3, 0.5, 0.05, (s) => many(20, (i, r) => s.tone({ at: r * 1.1, dur: 0.08, f: 1500 + Math.random() * 1700, vol: 0.5, attack: 0.001 }))],
  ty_tick: [0.3, 0.3, 0.05, (s) => { s.tone({ dur: 0.2, f: 980, vol: 0.8, attack: 0.001 }); s.tone({ dur: 0.08, f: 2600, vol: 0.4, attack: 0.001 }); }],
  ty_race: [3.2, 0.5, 0.03, (s) => { [0, 0.22, 0.44].forEach((at) => wood(s, at, 900, 0.6)); [180, 214, 246].forEach((f, i) => s.tone({ at: 0.65, dur: 2.2, type: 'sawtooth', f: [[0, f], [1.3, f * 2.3], [2.2, f * 1.2]], low: 1100, vib: [17 + i * 3, 9], vol: 0.3, env: [[0.2, 0.7], [1.4, 1], [2.2, 0]] })); s.noise({ at: 0.65, dur: 2.2, f: [[0, 400], [1.4, 1400], [2.2, 500]], vol: 0.4, env: [[1.2, 1], [2.2, 0]] }); }],
  ty_cheer: [1.3, 0.5, 0, (s) => { [72, 76, 79, 84].forEach((n, i) => tine(s, i * 0.1, n, 0.6, 0.8)); s.noise({ dur: 1.1, f: 1700, q: 0.6, vol: 0.35, attack: 0.15, flutter: [19, 0.5] }); }],
  ty_swoosh: [2.4, 0.4, 0.05, (s) => { s.noise({ dur: 2.3, f: [[0, 500], [0.8, 2300], [1.5, 1100], [2.2, 500]], q: 1.5, vol: 1, env: [[0.7, 1], [1.4, 0.7], [2.3, 0]] }); s.tone({ dur: 2, f: [[0, 420], [0.9, 1180], [1.9, 520]], env: [[0.3, 0.3], [1.6, 0.2], [2, 0]] }); }],
  ty_bounce: [0.35, 0.6, 0.03, (s) => { s.tone({ dur: 0.28, f: [[0, 210], [0.05, 370], [0.27, 190]], vol: 1 }); s.noise({ dur: 0.05, type: 'lowpass', f: 900, vol: 0.5 }); }],
  ty_bar: [1.5, 0.55, 0, (s) => { s.tone({ dur: 1.3, f: hz(72), vol: 0.9, attack: 0.002 }); s.tone({ dur: 0.35, f: hz(72) * 3.93, vol: 0.3, attack: 0.001 }); s.tone({ dur: 0.1, f: hz(72) * 9.2, vol: 0.14, attack: 0.001 }); s.noise({ dur: 0.02, f: 3000, vol: 0.3, attack: 0.001 }); }],
  ty_draw: [7.8, 0.3, 0.03, (s) => { for (let at = 0.45; at < 7.4; at += 0.16 + Math.random() * 0.14) s.noise({ at, dur: 0.15, f: 2100 + Math.random() * 1700, q: 1.6, vol: 0.4 + Math.random() * 0.4, attack: 0.03 }); }],
  ty_done: [1.4, 0.42, 0, (s) => [76, 79, 83, 88].forEach((n, i) => tine(s, i * 0.09, n, 0.55, 0.9))],
  ty_house: [4.4, 0.5, 0, (s) => { [60, 64, 67, 71, 72].forEach((n, i) => tine(s, i * 0.26, n + 12, 0.55, 0.9)); [79, 76, 77, 74, 76, 72, 74, 71, 72, null, 84].forEach((n, i) => { if (n) { tine(s, 1.3 + i * 0.26, n, 0.5, 0.5); if (i % 2 === 0) pizz(s, 1.3 + i * 0.26, [48, 53, 48, 55, 48, 48][i / 2], 0.45); } }); }],
  ty_tea: [5.0, 0.48, 0, (s) => { s.noise({ at: 0.6, dur: 1.3, f: [[0, 700], [1.2, 1900]], q: 3, vol: 0.5, env: [[0.2, 1], [1.1, 0.8], [1.3, 0]], flutter: [14, 0.4] }); [2.2, 2.5, 2.8].forEach((at, i) => { s.tone({ at, dur: 0.5, f: 2300 + i * 260, vol: 0.4, attack: 0.001 }); s.tone({ at, dur: 0.2, f: 4100 + i * 300, vol: 0.2, attack: 0.001 }); }); [[3.1, 320], [3.45, 460], [3.8, 390]].forEach(([at, f]) => s.tone({ at, dur: 0.3, type: 'triangle', f: [[0, f], [0.15, f * 1.3], [0.29, f]], vib: [7, 9], vol: 0.55, attack: 0.05 })); [74, 78, 81].forEach((n, i) => tine(s, 4.2 + i * 0.1, n, 0.35, 0.6)); }],
  ty_meow: [0.95, 0.5, 0.06, (s) => s.tone({ dur: 0.85, type: 'sawtooth', f: [[0, 520], [0.18, 780], [0.45, 720], [0.84, 430]], low: 1900, vib: [7, 14], env: [[0.08, 0.7], [0.4, 1], [0.7, 0.6], [0.85, 0]] })],
  ty_mrrp: [0.5, 0.42, 0.05, (s) => s.tone({ dur: 0.42, type: 'sawtooth', f: [[0, 330], [0.3, 620], [0.41, 560]], low: 1500, vib: [27, 60], env: [[0.05, 0.8], [0.3, 1], [0.42, 0]] })],
  ty_chirp: [0.4, 0.35, 0.08, (s) => s.tone({ dur: 0.3, type: 'sawtooth', f: [[0, 560], [0.15, 900], [0.29, 700]], low: 2000, vib: [24, 40], env: [[0.03, 0.8], [0.2, 1], [0.3, 0]] })],
  ty_yawn: [1.5, 0.3, 0.04, (s) => { s.tone({ dur: 1.3, type: 'sawtooth', f: [[0, 380], [0.5, 640], [1.25, 260]], low: 1300, vib: [6, 8], env: [[0.3, 0.8], [0.8, 0.8], [1.3, 0]] }); }],
  ty_purr: [4.5, 0.26, 0.02, (s) => { for (let i = 0; i < 4; i++) s.noise({ at: i * 1.1, dur: 0.95, type: 'lowpass', f: i % 2 ? 300 : 230, vol: 1, env: [[0.2, 1], [0.7, 0.9], [0.95, 0]], flutter: [25, 0.85] }); }],
  ty_click: [0.25, 0.5, 0.03, (s) => { s.noise({ dur: 0.03, f: 2600, q: 2, vol: 1, attack: 0.001 }); s.noise({ at: 0.07, dur: 0.04, f: 1700, q: 2, vol: 0.8, attack: 0.001 }); s.tone({ at: 0.07, dur: 0.1, f: 420, vol: 0.4, attack: 0.001 }); }],
  ty_snail: [1.8, 0.42, 0, (s) => { [72, 79, 84].forEach((n, i) => s.tone({ at: i * 0.12, dur: 1.4, f: hz(n), vol: 0.5, attack: 0.04 })); s.tone({ dur: 0.5, f: [[0, 260], [0.45, 520]], vol: 0.35, attack: 0.05 }); }],
  ty_stars: [3.4, 0.45, 0, (s) => { many(22, (i, r) => tine(s, r * 2.4, [81, 83, 86, 88, 90, 93, 95][i % 7], 0.3, 0.9)); [57, 64, 69].forEach((n) => s.tone({ dur: 3.2, f: hz(n), vol: 0.25, env: [[0.8, 1], [2, 0.7], [3.2, 0]] })); }],
  ty_chest: [5.2, 0.55, 0, (s) => { s.tone({ dur: 0.7, type: 'sawtooth', f: [[0, 130], [0.3, 210], [0.68, 175]], low: 900, vib: [19, 22], vol: 0.5, attack: 0.08 }); many(8, (i, r) => wood(s, 0.5 + r * 0.7, 500 + r * 700, 0.4)); [310, 380, 290, 420, 350, 470, 330].forEach((f, i) => s.tone({ at: 1.6 + i * 0.36, dur: 0.3, type: 'triangle', f: [[0, f], [0.14, f * 1.4], [0.29, f * 0.9]], vib: [9, 14], vol: 0.6, attack: 0.03 })); wood(s, 4.9, 170, 1); }],
  ty_worm: [4.2, 0.45, 0, (s) => { s.noise({ dur: 0.5, f: 700, q: 1.5, vol: 0.6, attack: 0.12 }); [740, 880, 990, 830, 1100, 940].forEach((f, i) => s.tone({ at: 1.0 + i * 0.3, dur: 0.2, f: [[0, f], [0.1, f * 1.25], [0.19, f]], vol: 0.5, attack: 0.02 })); s.noise({ at: 3.6, dur: 0.4, f: 600, q: 1.5, vol: 0.6, attack: 0.1 }); wood(s, 4.0, 240, 0.6); }],
  ty_bunny: [4.6, 0.45, 0, (s) => { many(14, (i) => s.tone({ at: 0.3 + i * 0.29, dur: 0.16, f: [[0, 330 + (i % 3) * 90], [0.08, 640 + (i % 3) * 120], [0.15, 420]], vol: 0.55 })); s.noise({ dur: 4.2, type: 'lowpass', f: 600, vol: 0.16, attack: 0.5 }); }],
  ty_march: [4.4, 0.4, 0, (s) => { [67, null, 67, 69, 71, null, 74, null, 72, null, 71, 69, 67, null, 62, null].forEach((n, i) => { if (n) s.tone({ at: i * 0.25, dur: 0.24, type: 'triangle', f: hz(n + 12), vol: 0.5, attack: 0.02 }); if (i % 2 === 0) s.noise({ at: i * 0.25, dur: 0.05, f: 2300, q: 1.5, vol: 0.4, attack: 0.001 }); }); }],
  ty_jig: [3.4, 0.45, 0, (s) => [74, 78, 81, 78, 79, 83, 81, null, 76, 79, 78, 74, 76, 73, 74, 86].forEach((n, i) => { if (n) s.tone({ at: i * 0.2, dur: 0.2, type: 'triangle', f: hz(n), vol: 0.55, attack: 0.008 }); if (i % 4 === 0) pizz(s, i * 0.2, 50 + (i % 8 ? 7 : 0), 0.5); })],
  ty_freeze: [0.8, 0.4, 0, (s) => { s.tone({ dur: 0.7, f: [[0, 990], [0.65, 330]], vib: [15, 18], vol: 0.7 }); wood(s, 0.05, 1200, 0.5); }],
  ty_pat: [0.3, 0.4, 0.12, (s) => { s.tone({ dur: 0.14, f: [[0, 230], [0.12, 110]], vol: 0.8 }); s.noise({ dur: 0.1, type: 'lowpass', f: 700, vol: 0.5 }); s.tone({ at: 0.05, dur: 0.2, f: 1250, vol: 0.18 }); }],
  // Backgrounds. Each rests for its first second, where the end is blended in.
  ty_day: [16.4, 0.11, 0, (s) => { // plucked strings and a toy glockenspiel, 64 steps
    const T = 0.24, tune = [67, null, 72, 71, 69, null, 64, null, 65, null, 69, 67, 64, null, 60, null, 62, 64, 65, null, 69, null, 67, 65, 64, null, null, null, 67, null, null, null,
      67, null, 72, 74, 76, null, 72, null, 74, null, 71, 67, 69, null, null, null, 65, 67, 69, 72, 71, null, 67, null, 72, null, null, null, null, null, null, null], bass = [48, 53, 50, 48, 48, 55, 53, 48];
    tune.forEach((n, i) => { if (n) tine(s, 1 + i * T, n + 12, 0.42, 0.7); });
    bass.forEach((n, i) => [[0, n, 0.5], [2, n + 7, 0.28], [4, n + 12, 0.34], [6, n + 7, 0.28]].forEach(([k, m, v]) => { const at = 1 + (i * 8 + k) * T; if (at < 15.9) pizz(s, at, m, v); }));
  }],
  ty_night: [21.2, 0.1, 0, (s) => { // a slow lullaby in three
    const T = 0.42, tune = [64, null, 67, 71, null, 69, 67, null, 64, null, null, null, 62, null, 66, 69, null, 67, 66, null, 62, null, null, null, 60, null, 64, 67, null, 71, 74, null, 72, null, 71, null, 69, null, 66, 62, null, 66, 67, null, null, null, null, null], roots = [40, 40, 38, 38, 36, 36, 38, 43];
    tune.forEach((n, i) => { if (n) tine(s, 1 + i * T, n + 12, 0.4, 1.9); });
    roots.forEach((n, i) => [[0, n + 12, 0.42], [2, n + 19, 0.22], [4, n + 24, 0.22]].forEach(([k, m, v]) => { const at = 1 + (i * 6 + k) * T; if (at < 19.8) s.tone({ at, dur: 1.4, type: 'triangle', f: hz(m), vol: v, attack: 0.03 }); }));
  }],
};
