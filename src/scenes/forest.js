// A storybook autumn wood. A clearing with a great oak and its treehouse, a camp round a fire, a
// stream that falls in little steps into a pond, a fairy ring, and the animals that live there;
// round it, ring behind ring of oak, maple, birch and pine, thinning into misty hills.
//
// Built for a weak GPU: everything that never moves is merged, the ground is one polar mesh from
// the clearing to the horizon, the outer wood is split into sectors so most of it is culled, and
// taps test invisible proxy shapes. The campfire is the one real light; lanterns light the ground
// with additive pools draped over it.
//
// The camera orbits all the way round and is kept above the horizontal, so trees between the
// clearing and the tall outer wood grow no higher than it can pass over (see `roomFor`).
//
// Extra preset keys: `warm`/`gain` tint everything lit, `water`/`sheen` the pond, `foam` the falls,
// `glass` windows and lanterns, `lamp` the pools of light, `fire` the campfire's light, `caps` the
// glow of the mushrooms, `fly` the fireflies, `mist` the band of mist and `fogN`/`fogF` the fog.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh, mergeGeometries,
  makeParticles, makeScheduler, disposeObject, faceCamera, pop, hold, clamp01, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#3d8fd6', horizon: '#e3ead2', el: 46, az: 38, sun: '#fff0cf', sunI: 2.5, disc: '#fff6d0',
    hemiSky: '#e4eefc', hemiGround: '#b08a55', hemiI: 1.35, stars: 0, glow: 0.35,
    warm: '#ffffff', gain: 1.08, water: '#3f9fae', sheen: '#0b2a33', foam: '#ffffff', glass: '#ffe2a0',
    lamp: 0, fire: 5, caps: 0.04, fly: 0, mist: 0.35, fogN: 46, fogF: 250,
  },
  sunset: {
    top: '#5b4a93', horizon: '#ffb765', el: 19, discEl: 7, az: -73, sun: '#ffb35c', sunI: 3.0, disc: '#fff0b0',
    hemiSky: '#ffdcc0', hemiGround: '#94705c', hemiI: 1.8, stars: 0.1, glow: 0.95,
    warm: '#fff2dc', gain: 1.15, water: '#4a7ab4', sheen: '#74484c', foam: '#ffe6c4', glass: '#ffd477',
    lamp: 0.42, fire: 22, caps: 0.16, fly: 0.35, mist: 0.6, fogN: 34, fogF: 175,
  },
  night: {
    top: '#071033', horizon: '#26406e', el: 45, discEl: 9, az: -101, sun: '#a9c0ff', sunI: 1.35, disc: '#f3f5ff',
    hemiSky: '#5a76bd', hemiGround: '#33405c', hemiI: 1.6, stars: 1, glow: 0.2,
    warm: '#fff0dc', gain: 1.75, water: '#24558c', sheen: '#0a1c3c', foam: '#a9c8ee', glass: '#ffd070',
    lamp: 0.75, fire: 60, caps: 0.5, fly: 1, mist: 0.4, fogN: 40, fogF: 210,
  },
};

// [mid, light, deep] foliage colours
const PAL = {
  crimson: ['#c4351f', '#ea6430', '#7d1c20'], orange: ['#dd661b', '#f9973a', '#983815'],
  gold: ['#e6a326', '#ffd560', '#a8621a'], amber: ['#d07e24', '#f3b350', '#8a4518'],
  olive: ['#949638', '#cdb94c', '#586424'], pine: ['#2f6d48', '#4f9159', '#1b4733'],
};
const BARK = ['#6b4a30', '#7d5938', '#553821'], BIRCH = ['#efe9dc', '#fbf7ee', '#d8d0c0'];
const DARK = '#2a201c', WOOD = '#9a6a3e', PLANK = '#b07a48';

// ------------------------------------------------------------------ the lie of the land (x right, z towards the home camera)
const POND = { x: 5.6, z: 5.8, r: 4.0 }, WATER = 0.3;
const pondR = (a) => POND.r * (1 + 0.1 * Math.sin(2 * a + 1) + 0.06 * Math.sin(3 * a));
const pondQ = (x, z) => Math.hypot(x - POND.x, z - POND.z) / pondR(Math.atan2(z - POND.z, x - POND.x));
const OAK = { x: -0.6, z: -4.6 }, FIRE = { x: -5.2, z: 6.1 }, RING = { x: -0.1, z: 11.0, r: 1.45 };
const curve2 = (pts) => new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)));
const samples = (pts, n) => curve2(pts).getSpacedPoints(n).map((p) => [p.x, p.z]);
const STREAM = samples([[17, -15], [13.6, -11], [10.2, -7.4], [9.6, -4], [7.8, -0.6], [6.6, 2.6]], 44);
const PATH = samples([[-10, 27], [-6.6, 18], [-4.6, 11.4], [-1.9, 7.6], [-1.5, 3], [0.9, -0.5], [4.6, -2.1], [9.4, -2.9], [14, -2.6], [21, 0.5], [31, 2]], 72);
const LEVEL0 = 2.35, LEVEL1 = 0.4, STEPS = 4;
function nearest(line, x, z) { // distance to a polyline and how far along it
  let best = 1e9, at = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i], dx = line[i + 1][0] - ax, dz = line[i + 1][1] - az;
    const k = clamp01(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)), d = (x - ax - dx * k) ** 2 + (z - az - dz * k) ** 2;
    if (d < best) { best = d; at = (i + k) / (line.length - 1); }
  }
  return [Math.sqrt(best), at];
}
function heightAt(x, z) {
  const r = Math.hypot(x, z);
  let h = 0.85 + 0.55 * (vnoise(x * 0.13 + 11, z * 0.13 + 4) - 0.5) * smoothstep(3, 10, r);
  h += smoothstep(14, 40, r) * (vnoise(x * 0.06 + 2, z * 0.06 + 7) * 2.6 - 0.6);
  h += 1.7 * smoothstep(11, 2, Math.hypot(x - 16, z + 14)); // the bank the stream springs from
  h += smoothstep(58, 150, r) * (vnoise(x * 0.016 + 5, z * 0.016 + 9) * 25 - 2) * smoothstep(430, 300, r);
  if (r > 30) return h;
  const q = pondQ(x, z);
  if (q < 1.5) h = lerp(h, WATER + (q < 1 ? -0.7 * (1 - q * q) : 0.3 * smoothstep(1, 1.2, q)), smoothstep(1.5, 1.15, q));
  const [d, s] = nearest(STREAM, x, z);
  if (d < 4.5) {
    const lin = lerp(LEVEL0, LEVEL1, s);
    if (s < 1) h = lerp(h, lin + 0.3, smoothstep(4.5, 1.5, d) * smoothstep(1, 0.86, s * smoothstep(1.7, 1, q) + (q > 1.7 ? 0 : 0)));
    h = Math.min(h, lerp(h, lin - 0.45, smoothstep(1.35, 0.7, d)));
  }
  return h;
}
// The banks are drawn as their own finer strips, so the coarse ground ducks under them.
const duck = (x, z) => (Math.hypot(x, z) > 27 ? 0 : 0.32 * Math.max(smoothstep(1.27, 1.14, pondQ(x, z)), smoothstep(1.95, 1.45, nearest(STREAM, x, z)[0])));
const streamLevel = (s) => lerp(LEVEL0, LEVEL1, (Math.min(Math.floor(s * STEPS), STEPS - 1) + 0.5) / STEPS) + 0.02;
const roomFor = (r) => 1.5 + 0.17 * r; // the tallest a tree may be at this distance and stay under the camera

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime, scene } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(3107);
  const jit = (c, amt = 0.05) => jitter(c, amt, rand);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), wp = new THREE.Vector3();
  const fogWas = scene.fog ? [scene.fog.near, scene.fog.far] : null;

  // ---------------------------------------------------------- materials (our own, so we may tint them)
  const propMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const capMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: C('#48b8a8') });
  const waterMat = new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 40, specular: C('#5c5c50') });
  const foamMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const glassMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const flameMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const runeMat = new THREE.MeshBasicMaterial({ color: '#7dfce0', side: THREE.DoubleSide, transparent: true, opacity: 0 });
  const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const dot = (() => { // soft round dot shared by halos and fireflies
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.3, 'rgba(255,255,255,0.45)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  })();

  // ---------------------------------------------------------- geometry helpers
  const blob = (c, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 1), C(c)).scale(sx, sy, sz).translate(x, y, z); // 80 triangles
  const bit = (c, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 0), C(c)).scale(sx, sy, sz).translate(x, y, z);  // 20
  const gem = (c, r, x, y, z) => prep(new THREE.OctahedronGeometry(r, 0), C(c)).translate(x, y, z);                              // 8
  const box = (c, sx, sy, sz, x, y, z) => prep(new THREE.BoxGeometry(sx, sy, sz), C(c)).translate(x, y, z);
  const spike = (c, r, h, n, x, y, z) => prep(new THREE.ConeGeometry(r, h, n, 1, n < 5), C(c)).translate(x, y, z);
  const drum = (c, r1, r0, h, n, x, y, z) => prep(new THREE.CylinderGeometry(r1, r0, h, n), C(c)).translate(x, y, z);
  const spun = (g, rx, ry, rz) => { if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz); return g; };
  const Y = new THREE.Vector3(0, 1, 0), quat = new THREE.Quaternion();
  const rod = (c, a, b, r0, r1 = r0, n = 5) => { // tapered stick from a to b
    v1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const L = v1.length();
    return prep(new THREE.CylinderGeometry(r1, r0, L, n, 1, true), C(c)).translate(0, L / 2, 0).applyQuaternion(quat.setFromUnitVectors(Y, v1.normalize())).translate(...a);
  };
  function tris(pos, col) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }
  // One continuous tapering limb through a list of points, so there are never breaks between segments
  function limb(pts, r0, r1, n, sides, colour, bow = 0.8) {
    const line = pts.length > 2 ? new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))).getPoints(n) : pts.map((p) => new THREE.Vector3(...p));
    const rows = [], u = new THREE.Vector3(1, 0, 0), w = new THREE.Vector3(), tan = new THREE.Vector3();
    line.forEach((p, i) => {
      tan.copy(line[Math.min(i + 1, line.length - 1)]).sub(line[Math.max(i - 1, 0)]).normalize();
      if (!i && Math.abs(tan.x) > 0.8) u.set(0, 0, 1);
      u.addScaledVector(tan, -u.dot(tan)).normalize(); w.crossVectors(tan, u);
      const r = lerp(r0, r1, Math.pow(i / (line.length - 1), bow));
      rows.push(Array.from({ length: sides }, (_, j) => { const a = -(j / sides) * TAU, c = Math.cos(a) * r, s = Math.sin(a) * r; return [p.x + u.x * c + w.x * s, p.y + u.y * c + w.y * s, p.z + u.z * c + w.z * s]; }));
    });
    const pos = [], col = [];
    for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides, c = colour(i, j);
      pos.push(...rows[i][j], ...rows[i + 1][j], ...rows[i + 1][k], ...rows[i][j], ...rows[i + 1][k], ...rows[i][k]);
      for (let q = 0; q < 6; q++) col.push(c.r, c.g, c.b);
    }
    return tris(pos, col);
  }
  const bark = (cols = BARK) => (i, j) => jit(C(cols[(i + j * 2) % 3]), 0.07);
  const birchBark = (i, j) => (rand() < 0.2 ? jit(C('#4a4038'), 0.1) : jit(C(BIRCH[(i + j) % 3]), 0.03));
  // A lumpy mass of leaves: light above, deep below, flattened underneath. lod 0: 80 triangles, 1: 30, 2: 18
  function leaves(cols, sx, sy, sz, x, y, z, lod = 0) {
    const g = lod ? new THREE.LatheGeometry((lod > 1 ? [[1, -0.35], [0.74, 0.5], [0, 1.05]] : [[0.6, -0.5], [1, -0.1], [0.78, 0.52], [0, 0.98]]).map((p) => new THREE.Vector2(...p)), 6).toNonIndexed() : new THREE.IcosahedronGeometry(1, 1), sd = rand() * 60 + 5;
    if (lod) g.deleteAttribute('uv');
    const p = g.attributes.position, keep = [];
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i), b = p.getY(i), c = p.getZ(i), k = 1 + (vnoise(a * 1.9 + b * 1.2 + sd, c * 1.9 - b * 1.1 + sd) - 0.5) * 0.62;
      const v = b * k;
      p.setXYZ(i, a * k, v < -0.35 ? -0.35 + (v + 0.35) * 0.45 : v, c * k);
    }
    for (let i = 0; i < p.count; i += 3) { // drop the slivers at the poles
      const q = [0, 1, 2].map((j) => [p.getX(i + j), p.getY(i + j), p.getZ(i + j)]);
      if (lod && q.some((s, j) => Math.hypot(s[0] - q[(j + 1) % 3][0], s[1] - q[(j + 1) % 3][1], s[2] - q[(j + 1) % 3][2]) < 1e-3)) continue;
      keep.push(...q.flat());
    }
    const o = new THREE.BufferGeometry();
    o.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
    const mid = C(cols[0]), hi = C(cols[1]), lo = C(cols[2]), turn = rand() * 6;
    o.rotateY(turn);
    paint(o, (c) => { const t = c.y * 0.75 + 0.42 + (rand() - 0.5) * 0.28; return jit(t > 0.5 ? mid.clone().lerp(hi, clamp01((t - 0.5) * 1.7)) : lo.clone().lerp(mid, clamp01(t * 2)), 0.05); });
    o.scale(sx, sy, sz).translate(x, y, z);
    o.computeVertexNormals();
    o.userData.shape = [x, y, z, sx, sy, sz];
    return o;
  }
  // Drop the triangles buried inside a neighbouring mass: nobody can see them
  function trimmed(list) {
    const shapes = list.map((g) => g.userData.shape);
    return list.map((g, n) => {
      if (!shapes[n]) return g;
      const p = g.attributes.position, c = g.attributes.color, pos = [], col = [];
      const buried = (i) => shapes.some((e, m) => e && m !== n && ((p.getX(i) - e[0]) / e[3]) ** 2 + ((p.getY(i) - e[1]) / e[4]) ** 2 + ((p.getZ(i) - e[2]) / e[5]) ** 2 < 0.68 && p.getY(i) > e[1] - e[4] * 0.3);
      for (let i = 0; i < p.count; i += 3) if (!(buried(i) && buried(i + 1) && buried(i + 2))) for (let k = i; k < i + 3; k++) { pos.push(p.getX(k), p.getY(k), p.getZ(k)); col.push(c.getX(k), c.getY(k), c.getZ(k)); }
      return tris(pos, col);
    });
  }
  const part = (g, cast = true) => mesh(mergeGeometries(g), propMat, cast, false);
  // Things that stand still until tapped share one mesh. Each keeps its own Object3D to animate; when
  // one moves, its stretch of the shared buffer is rewritten, so a scene at rest costs one draw call.
  const puppets = [], puppet = (o) => { const m = o.isMesh ? o : o.userData.body; m.layers.set(7); puppets.push({ m, was: new THREE.Matrix4(), from: 0 }); return o; };
  let cast;
  function joinPuppets() {
    group.updateMatrixWorld(true);
    let n = 0;
    cast = mesh(mergeGeometries(puppets.map((p) => { const g = p.m.geometry.clone().applyMatrix4(p.m.matrixWorld); p.from = n; n += g.attributes.position.count; p.was.copy(p.m.matrixWorld); return g; })), propMat, true, false);
    cast.frustumCulled = false; cast.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
    group.add(cast);
  }
  function movePuppets() {
    const a = cast.geometry.attributes.position; a.clearUpdateRanges();
    for (const p of puppets) {
      p.m.updateWorldMatrix(true, false);
      if (p.was.equals(p.m.matrixWorld)) continue;
      p.was.copy(p.m.matrixWorld);
      const src = p.m.geometry.attributes.position.array, e = p.was.elements, n = src.length, out = a.array, o = p.from * 3;
      for (let i = 0; i < n; i += 3) {
        const x = src[i], y = src[i + 1], z = src[i + 2];
        out[o + i] = e[0] * x + e[4] * y + e[8] * z + e[12]; out[o + i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; out[o + i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
      a.addUpdateRange(o, n); a.needsUpdate = true;
    }
  }
  const solids = [], low = [], glass = [], halos = [], pools = []; // static scenery, merged at the end (low: hugs the ground, casts no shadow)
  const put = (list, geoms, x, z, ry = 0, dy = 0, s = 1) => { const y = heightAt(x, z) + dy; for (const g of [].concat(geoms)) { if (s !== 1) g.scale(s, s, s); if (ry) g.rotateY(ry); list.push(g.translate(x, y, z)); } };
  const place = (o, x, z, ry = 0, dy = 0) => { o.position.set(x, heightAt(x, z) + dy, z); o.rotation.order = 'YXZ'; o.rotation.y = ry; group.add(o); return o; };

  // ---------------------------------------------------------- trees
  // Returns { wood, crown, pivot }: geometry about the foot of the trunk. lod 0 = clearing, 1 = outer wood, 2 = far.
  function tree(kind, h, pal, lod = 0) {
    const wood = [], crown = [], cols = PAL[pal], a0 = rand() * TAU, far = lod;
    const add = (a, off, y, s, k = 1, f = 0.86) => crown.push(leaves(cols, h * s, h * s * f, h * s, Math.cos(a0 + a) * h * off, h * y, Math.sin(a0 + a) * h * off, far));
    if (kind === 'pine') {
      const tiers = lod ? 4 - (lod > 1 ? 1 : 0) : 6, n = lod ? 7 : 11, mid = C(cols[0]), hi = C(cols[1]), lo = C(cols[2]);
      wood.push(limb([[0, -0.2, 0], [0, h * 0.35, 0]], h * 0.045, h * 0.035, 1, lod ? 4 : 6, bark()));
      for (let i = 0; i < tiers; i++) { // drooping skirts with a ragged hem
        const f = i / tiers, y = h * (0.16 + 0.74 * f), r = h * lerp(0.27, 0.09, f), top = y + h * lerp(0.36, 0.24, f), pos = [], col = [], tw = i * 0.7 + a0;
        const rim = (j) => { const a = tw + (j / n) * TAU, q = r * (j % 2 ? 0.8 : 1.06); return [Math.cos(a) * q, y + (j % 2 ? h * 0.035 : 0), Math.sin(a) * q]; };
        for (let j = 0; j < n; j++) {
          const c = jit(j % 2 ? mid : mid.clone().lerp(hi, 0.35 + 0.4 * f), 0.08), k = lo;
          pos.push(...rim(j), 0, top, 0, ...rim((j + 1) % n)); for (let q = 0; q < 3; q++) { const e = q === 1 ? c.clone().lerp(lo, 0.35) : c; col.push(e.r, e.g, e.b); }
          if (!lod) { pos.push(...rim((j + 1) % n), 0, y + h * 0.07, 0, ...rim(j)); for (let q = 0; q < 3; q++) col.push(k.r, k.g, k.b); }
        }
        crown.push(tris(pos, col));
      }
      return { wood, crown, pivot: h * 0.15 };
    }
    const birch = kind === 'birch', top = birch ? 0.8 : 0.52, r0 = h * (birch ? 0.022 : 0.04) * (lod ? 1.2 : 1), lean = h * 0.045;
    const trunk = [[0, -0.25, 0], [Math.cos(a0) * lean * 0.5, h * top * 0.4, Math.sin(a0) * lean * 0.5], [-Math.cos(a0) * lean * 0.3, h * top * 0.75, 0], [0, h * top, 0]];
    wood.push(limb(trunk, r0 * 1.35, r0 * 0.6, lod ? 1 : birch ? 9 : 5, lod ? 3 : 6, birch ? birchBark : bark(), 0.55));
    if (!lod) {
      const roots = birch ? 3 : 5;
      for (let i = 0; i < roots; i++) { const a = a0 + (i / roots) * TAU, q = r0 * (birch ? 3 : 3.2); wood.push(limb([[Math.cos(a) * r0 * 0.5, h * 0.07, Math.sin(a) * r0 * 0.5], [Math.cos(a) * r0 * 1.5, h * 0.025, Math.sin(a) * r0 * 1.5], [Math.cos(a) * q, -0.1, Math.sin(a) * q]], r0 * 0.6, r0 * 0.25, 2, 4, birch ? birchBark : bark())); }
      for (let i = 0; i < 3; i++) { const a = a0 + i * 2.1 + 0.4, o = h * (birch ? 0.1 : 0.17); wood.push(limb([[0, h * top * (0.62 + i * 0.1), 0], [Math.cos(a) * o * 0.6, h * (top * 0.8 + 0.07 + i * 0.03), Math.sin(a) * o * 0.6], [Math.cos(a) * o * 1.2, h * (top + 0.1 + i * 0.03), Math.sin(a) * o * 1.2]], r0 * 0.5, r0 * 0.2, 2, 4, birch ? birchBark : bark())); }
    }
    if (birch) {
      const m = lod ? [[0, 0.06, 0.48, 0.19], [2.6, 0.05, 0.68, 0.18], [4.4, 0.01, 0.86, 0.13]] : [[0, 0.1, 0.46, 0.15], [2.3, 0.11, 0.54, 0.16], [4.3, 0.09, 0.64, 0.16], [0.8, 0.06, 0.75, 0.15], [3.2, 0.02, 0.88, 0.12]];
      (lod > 1 ? m.slice(0, 2) : m).forEach(([a, o, y, s]) => add(a, o, y + (lod > 1 ? 0.08 : 0), s * (lod > 1 ? 1.25 : 1), 1, 1.12));
    } else if (kind === 'maple') {
      const m = lod ? [[0, 0.1, 0.5, 0.24], [3, 0.09, 0.6, 0.23], [1.5, 0.01, 0.8, 0.18]] : [[0, 0.16, 0.5, 0.19], [1.6, 0.16, 0.54, 0.19], [3.1, 0.16, 0.5, 0.2], [4.7, 0.16, 0.55, 0.19], [1, 0.08, 0.71, 0.19], [4, 0.07, 0.74, 0.18], [0, 0, 0.88, 0.13]];
      (lod > 1 ? [[0, 0.05, 0.54, 0.24], [2, 0.03, 0.78, 0.18]] : m).forEach(([a, o, y, s]) => add(a, o, y, s));
    } else { // oak: broad and low
      const m = lod ? [[0, 0.17, 0.58, 0.24], [2.1, 0.17, 0.55, 0.25], [4.2, 0.1, 0.73, 0.25]] : [[0, 0.25, 0.62, 0.18], [1.3, 0.24, 0.58, 0.18], [2.6, 0.25, 0.63, 0.18], [3.9, 0.24, 0.57, 0.19], [5.1, 0.23, 0.63, 0.17], [0.7, 0.09, 0.8, 0.2], [3.7, 0.09, 0.78, 0.19]];
      (lod > 1 ? [[0, 0.12, 0.58, 0.26], [3, 0.1, 0.72, 0.24]] : m).forEach(([a, o, y, s]) => add(a, o, y, s));
    }
    return { wood, crown: trimmed(crown), pivot: h * top * 0.75 };
  }

  const TREES = [ // name, kind, x, z, height, palette
    ['tree0', 'birch', -4.6, -10.4, 7.6, 'gold'], ['tree1', 'maple', 4.8, -9.8, 7.4, 'crimson'], ['tree2', 'oak', -12.8, -7.4, 5.4, 'amber'],
    ['tree3', 'maple', 13.0, -6.2, 6.2, 'orange'], ['tree4', 'birch', 12.0, 8.6, 5.8, 'gold'], ['pine0', 'pine', -13.6, 8.8, 5.0, 'pine'], ['pine1', 'pine', 8.4, -11.6, 6.2, 'pine'],
  ];
  const shade = TREES.map(([, , x, z, h, pal]) => [x, z, h * 0.42, pal]); // for the leaf-fall under each tree
  shade.push([OAK.x + 0.5, OAK.z + 0.3, 6.2, 'orange']);
  const trees = TREES.map(([name, kind, x, z, h, pal]) => {
    const t = tree(kind, h, pal), crown = part(t.crown.map((g) => g.translate(0, -t.pivot, 0)));
    put(solids, t.wood, x, z);
    place(crown, x, z, 0, t.pivot);
    return { name, crown, x, z, h, pal, y: heightAt(x, z), phase: rand() * 6, shake: 0 };
  });

  // The outer wood: low trees the camera passes over, then tall ones beyond its reach
  const NEAR = 8, FAR = 10, outer = Array.from({ length: NEAR + FAR }, () => []), // culled separately
     KINDS = ['oak', 'maple', 'birch', 'maple', 'pine', 'oak'];
  const HUES = ['crimson', 'orange', 'gold', 'amber', 'orange', 'gold', 'crimson', 'olive'];
  {
    const taken = [];
    const ring = (n, r0, r1, gap, size, lod) => {
      for (let i = 0; i < n; i++) for (let tries = 0; tries < 14; tries++) {
        const a = ((i + rand()) / n) * TAU, r = lerp(r0, r1, rand()), x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (r < 38 && (nearest(PATH, x, z)[0] < 2.2 || nearest(STREAM, x, z)[0] < 3)) continue;
        if (taken.some(([p, q]) => Math.hypot(p - x, q - z) < gap)) continue;
        taken.push([x, z]);
        const kind = pick(KINDS), pal = kind === 'pine' ? 'pine' : kind === 'birch' ? pick(['gold', 'gold', 'olive']) : pick(HUES), t = tree(kind, size(r), pal, lod);
        if (r < 60) shade.push([x, z, r < 38 ? 2.4 : 5, pal]);
        const way = ((Math.atan2(z, x) / TAU) + 1) % 1;
        put(outer[r < 38 ? Math.floor(way * NEAR) : NEAR + Math.floor(way * FAR)], [...t.wood, ...t.crown], x, z, 0, -0.1);
        break;
      }
    };
    ring(20, 19, 25, 3.4, (r) => roomFor(r) * (0.72 + rand() * 0.24), 1);
    ring(27, 27, 35, 3.6, (r) => roomFor(r) * (0.8 + rand() * 0.2), 1);
    ring(36, 39, 49, 4.6, () => 8.5 + rand() * 3.5, 1);
    ring(40, 51, 72, 5.2, () => 10 + rand() * 4.5, 2);
    for (let i = 0; i < 200; i++) { // the wooded hills beyond: just the tops of the trees
      const a = ((i + rand()) / 200) * TAU, r = 74 + rand() ** 0.8 * 105, x = Math.cos(a) * r, z = Math.sin(a) * r, s = 2.6 + rand() * 2 + r * 0.01, pal = rand() < 0.2 ? 'pine' : pick(HUES), eye = (y, d) => (y - 11) / d;
      let ridge = -1; for (let d = 60; d < r - 6; d += 7) ridge = Math.max(ridge, eye(heightAt(Math.cos(a) * d, Math.sin(a) * d), d));
      if (eye(heightAt(x, z) + s * 1.3, r) < ridge) continue; // out of sight behind a hill
      put(outer[NEAR + Math.floor(a / TAU * FAR) % FAR], leaves(PAL[pal], s, s * (pal === 'pine' ? 1.5 : 0.95), s, 0, s * 0.45, 0, 2), x, z);
    }
  }
  outer.forEach((g) => group.add(mesh(mergeGeometries(g), propMat, false, false)));

  // ---------------------------------------------------------- ground
  const G = { moss: C('#71893c'), gold: C('#a99b45'), litter: C('#b06e30'), deep: C('#7c5a2c'), path: C('#c39a64'), trod: C('#a67c4c'), bed: C('#5b4a34'), silt: C('#8d7650') };
  function groundCol(x, z) {
    const r = Math.hypot(x, z), n = vnoise(x * 0.16 + 4, z * 0.16 + 9), m = vnoise(x * 0.5 + 30, z * 0.5 + 3);
    const c = G.moss.clone().lerp(G.gold, smoothstep(0.3, 0.8, n) * 0.75 + (m - 0.5) * 0.25);
    c.lerp(m > 0.5 ? G.litter : G.deep, smoothstep(12, 27, r) * (0.45 + 0.4 * n));
    if (r < 62) {
      let best = 0, pal = null;
      for (const [sx, sz, sr, p] of shade) { const k = smoothstep(sr, sr * 0.3, Math.hypot(x - sx, z - sz)); if (k > best) { best = k; pal = p; } }
      if (best) c.lerp(pal === 'pine' ? G.deep : C(PAL[pal][2]).lerp(C(PAL[pal][0]), 0.55), best * 0.5);
    } else c.lerp(C(PAL[HUES[Math.floor(vnoise(x * 0.05, z * 0.05 + 40) * 7.99)]][2]), 0.72);
    if (r < 34) {
      c.lerp(G.path, 0.9 * smoothstep(1.35, 0.5, nearest(PATH, x, z)[0] + (m - 0.5) * 0.5));
      c.lerp(G.trod, 0.75 * smoothstep(3.6, 1.6, Math.hypot(x - FIRE.x, z - FIRE.z)));
    }
    return c;
  }
  const grid = (rows, colour, wrap, out) => { // rows of points -> triangles with smoothly blended colours
    const pos = [], col = [], cc = rows.map((row, i) => row.map((p, j) => colour(p, i, j)));
    for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < rows[i].length - (wrap ? 0 : 1); j++) {
      const k = (j + 1) % rows[i].length, q = (i + j) % 2 ? [[i, j], [i, k], [i + 1, k], [i, j], [i + 1, k], [i + 1, j]] : [[i, j], [i, k], [i + 1, j], [i, k], [i + 1, k], [i + 1, j]];
      for (let t = 0; t < 6; t += 3) {
        const [a, b, c] = [q[t], q[t + 1], q[t + 2]].map(([m, n]) => rows[m][n]);
        if (Math.hypot(a[0] - b[0], a[2] - b[2]) < 1e-4 || Math.hypot(c[0] - b[0], c[2] - b[2]) < 1e-4 || Math.hypot(a[0] - c[0], a[2] - c[2]) < 1e-4) continue;
        const f = 1 + (rand() - 0.5) * 0.05;
        for (const [m, n] of [q[t], q[t + 1], q[t + 2]]) { pos.push(...rows[m][n]); const c0 = cc[m][n]; col.push(c0.r * f, c0.g * f, c0.b * f); }
      }
    }
    out.push(tris(pos, col));
  };
  {
    const N = 52, radii = [0, 1.1], out = [];
    while (radii[radii.length - 1] < 17) radii.push(radii[radii.length - 1] + 1.2);
    while (radii[radii.length - 1] < 40) radii.push(radii[radii.length - 1] + 2.9);
    while (radii[radii.length - 1] < 440) radii.push(radii[radii.length - 1] * 1.3);
    grid(radii.map((r, i) => Array.from({ length: N }, (_, j) => {
      const step = r < 2 ? 4 : r < 5 ? 2 : 1, a = ((Math.floor(j / step) * step) / N) * TAU + (r > 5 && r < 400 ? (rand() - 0.5) * 0.03 : 0), rr = r > 5 && r < 400 ? r + (rand() - 0.5) * (radii[i] - radii[i - 1]) * 0.25 : r;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      return [x, heightAt(x, z) - duck(x, z), z];
    })), (p) => groundCol(p[0], p[2]), true, out);
    const g = mesh(out[0], propMat, false, true);
    group.add(g);
    trees.ground = g;
  }
  const ground = trees.ground;
  // shore of the pond and bed of the stream: finer strips laid over the ground
  grid([0.8, 0.94, 1.02, 1.1, 1.2, 1.32].map((q, i) => Array.from({ length: 36 }, (_, j) => {
    const a = (j / 36) * TAU, r = pondR(a) * q, x = POND.x + Math.cos(a) * r, z = POND.z + Math.sin(a) * r;
    return [x, heightAt(x, z) + (i === 5 ? -0.12 : 0.012), z];
  })), (p, i) => [G.bed, G.bed, G.silt, G.silt.clone().lerp(groundCol(p[0], p[2]), 0.6), groundCol(p[0], p[2]), groundCol(p[0], p[2])][i], true, low);
  const flow = STREAM.map(([x, z], i) => { const a = STREAM[Math.max(i - 1, 0)], b = STREAM[Math.min(i + 1, STREAM.length - 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]); return { x, z, dx: (b[0] - a[0]) / L, dz: (b[1] - a[1]) / L }; });
  grid([-2.05, -1.3, -0.65, 0.65, 1.3, 2.05].map((o) => flow.slice(0, -2).filter((_, i) => i % 2 === 0).map((f) => {
    const x = f.x - f.dz * o, z = f.z + f.dx * o;
    return [x, heightAt(x, z) + (Math.abs(o) > 2 ? -0.12 : 0.012), z];
  })), (p, i) => [null, G.silt.clone().lerp(groundCol(p[0], p[2]), 0.6), G.bed, G.bed, G.silt.clone().lerp(groundCol(p[0], p[2]), 0.6), null][i] || groundCol(p[0], p[2]), false, low);

  // ---------------------------------------------------------- water: pond and stream in one mesh, falls and foam in another
  const pondVerts = [];
  const water = (() => {
    const pos = [], col = [], deep = C('#7fb0b8'), rim = C('#e2f6ee');
    const M = 24, RR = [0, 0.3, 0.55, 0.78, 1.03], pt = (i, j) => { const a = ((j + (i % 2) * 0.5) / M) * TAU, r = pondR(a) * RR[i]; return [POND.x + Math.cos(a) * r, WATER, POND.z + Math.sin(a) * r]; };
    const tri = (a, b, c, k) => { const f = 1 + (rand() - 0.5) * 0.12; pos.push(...a, ...b, ...c); for (const q of k) { const cc = deep.clone().lerp(rim, RR[q] ** 3).multiplyScalar(f); col.push(cc.r, cc.g, cc.b); } };
    for (let i = 0; i < 4; i++) for (let j = 0; j < M; j++) {
      const A = pt(i, j), B = pt(i, j + 1), D = pt(i + 1, j), E = pt(i + 1, j + 1);
      if (!i) { tri(A, pt(1, j + 1), pt(1, j), [0, 1, 1]); continue; }
      if (i % 2) { tri(A, B, E, [i, i, i + 1]); tri(A, E, D, [i, i + 1, i + 1]); } else { tri(A, B, D, [i, i, i + 1]); tri(B, E, D, [i, i + 1, i + 1]); }
    }
    for (let i = 0; i < pos.length; i += 3) pondVerts.push([i / 3, pos[i], pos[i + 2]]);
    const c = C('#bfe3e2');
    for (let i = 0; i < flow.length - 1; i++) {
      const y = streamLevel((i + 0.5) / (flow.length - 1)), f = flow[i], g = flow[i + 1], w = 1.0, k = 1 + (rand() - 0.5) * 0.16;
      if (pondQ(g.x, g.z) < 1) break;
      const p = (q, o) => [q.x - q.dz * o * w, y, q.z + q.dx * o * w];
      pos.push(...p(f, 1), ...p(g, 1), ...p(g, -1), ...p(f, 1), ...p(g, -1), ...p(f, -1));
      for (let n = 0; n < 6; n++) col.push(c.r * k, c.g * k, c.b * k);
    }
    const m = new THREE.Mesh(tris(pos, col), waterMat);
    m.receiveShadow = true;
    group.add(m);
    return m;
  })();
  const FALLS = [];
  for (let k = 1; k <= STEPS; k++) {
    let i = Math.round((k / STEPS) * (flow.length - 1));
    if (k === STEPS) while (pondQ(flow[i].x, flow[i].z) < 1.0) i--;
    const f = flow[i], top = streamLevel((k - 0.5) / STEPS) + 0.02, end = k === STEPS ? WATER : streamLevel(Math.min((k + 0.5) / STEPS, 0.99));
    FALLS.push({ ...f, s: k / STEPS, top, end });
    for (const sd of [-1, 1]) for (let q = 0; q < 2; q++) put(solids, spun(q ? gem('#8f8a7d', 0.42, 0, 0, 0) : bit('#a39d8e', 0.42, 0.36, 0.4, 0, 0.12, 0), 0, rand() * 6, 0), f.x - f.dz * sd * (1.12 + q * 0.1) + f.dx * q * 0.55, f.z + f.dx * sd * (1.12 + q * 0.1) + f.dz * q * 0.55);
  }
  const FC = 5, falls = new THREE.Mesh((() => { // columns of falling water whose bright bands slide down
    const pos = [], col = [];
    for (const f of FALLS) for (let j = 0; j < FC; j++) for (let r = 0; r < 3; r++) {
      const at = (o, v) => { const q = [0, 0.16, 0.24, 0.42][v] * 1.2, y = [f.top, lerp(f.top, f.end, 0.25), lerp(f.top, f.end, 0.7), f.end + 0.015][v], w = (o / FC - 0.5) * 1.95; return [f.x + f.dx * q - f.dz * w, y, f.z + f.dz * q + f.dx * w]; };
      pos.push(...at(j, r), ...at(j, r + 1), ...at(j + 1, r + 1), ...at(j, r), ...at(j + 1, r + 1), ...at(j + 1, r));
      for (let n = 0; n < 6; n++) col.push(1, 1, 1);
    }
    return tris(pos, col);
  })(), foamMat);
  group.add(falls);
  let fallStep = -1;
  function pour(t) {
    const step = Math.floor(t * 9);
    if (step === fallStep) return;
    fallStep = step;
    const c = falls.geometry.attributes.color;
    for (let i = 0; i < c.count; i += 6) {
      const q = i / 6, r = q % 3, j = Math.floor(q / 3);
      [[j, r], [j, r + 1], [j + 1, r + 1], [j, r], [j + 1, r + 1], [j + 1, r]].forEach(([o, v], n) => { const b = 0.82 + 0.18 * Math.sin(v * 1.9 - step * 0.8 + o * 2.4 + Math.floor(q / 15)); c.setXYZ(i + n, b * 0.84, b * 0.95, b); });
    }
    c.needsUpdate = true;
  }
  // Little crests riding down the stream, and slowly crossing the pond
  const FLECK = 30, flecks = new THREE.InstancedMesh(prep(new THREE.PlaneGeometry(0.34, 0.045).rotateX(-Math.PI / 2), C('#9fd3da')), foamMat, FLECK);
  flecks.frustumCulled = false;
  group.add(flecks);
  const o3 = new THREE.Object3D();
  function drift(t) {
    for (let i = 0; i < FLECK; i++) {
      const s = ((i / FLECK) + t * 0.045) % 1, q = s * (flow.length - 1), a = flow[Math.floor(q)], b = flow[Math.min(Math.floor(q) + 1, flow.length - 1)], k = q % 1, off = Math.sin(i * 7.3) * 0.62;
      const x = lerp(a.x, b.x, k) - a.dz * off, z = lerp(a.z, b.z, k) + a.dx * off, inPond = pondQ(x, z) < 1;
      o3.position.set(x, (inPond ? WATER + 0.05 : streamLevel(s)) + 0.03, z);
      o3.rotation.set(0, Math.atan2(a.dx, a.dz) + Math.sin(i * 4.1) * 0.35, 0);
      o3.scale.setScalar(Math.max(smoothstep(0, 0.05, s) * smoothstep(1, 0.93, s), TINY));
      o3.updateMatrix(); flecks.setMatrixAt(i, o3.matrix);
    }
    flecks.instanceMatrix.needsUpdate = true;
  }

  // Stones: at the spring, stepping stones where the path crosses, pebbles round the shore
  const rock = (s, x, z, c = '#989284', dy = 0, list = solids) => put(list, spun(bit(jit(C(c), 0.08), s, s * 0.72, s * 0.9, 0, 0, 0), 0, rand() * 6, 0), x, z, 0, dy + s * 0.2);
  for (const [x, z, s] of [[16.6, -16.6, 1.5], [18.6, -14.6, 1.3], [15, -16.2, 0.9], [18.3, -13, 0.7]]) rock(s, x, z);
  {
    const [cx, cz] = STREAM.reduce((b, p) => (nearest(PATH, ...p)[0] < nearest(PATH, ...b)[0] ? p : b)), f = flow[STREAM.findIndex((p) => p[0] === cx && p[1] === cz)], y = streamLevel(nearest(STREAM, cx, cz)[1]);
    for (const o of [-1.15, -0.4, 0.4, 1.15]) low.push(drum('#b5ad9c', 0.33, 0.4, 0.3, 7, cx - f.dz * o, y + 0.05, cz + f.dx * o));
  }
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * TAU + rand() * 0.2, r = pondR(a) * (1.03 + rand() * 0.1), x = POND.x + Math.cos(a) * r, z = POND.z + Math.sin(a) * r;
    if (nearest(STREAM, x, z)[0] > 1.3) { const q = 0.2 + rand() * 0.2; put(low, spun(gem(pick(['#a7a092', '#8d877a', '#beb5a2']), q, 0, 0, 0).scale(1, 0.75, 0.9), 0.5, rand() * 6, 0), x, z, 0, q * 0.25); }
  }
  // Reeds and bulrushes, lily pads
  for (const [a, n] of [[-0.35, 7], [0.55, 6], [2.5, 6], [3.5, 5]]) for (let i = 0; i < n; i++) {
    const b = a + (rand() - 0.5) * 0.42, r = pondR(b) * (0.95 + rand() * 0.13), x = POND.x + Math.cos(b) * r, z = POND.z + Math.sin(b) * r, h = 1.1 + rand() * 0.7, t = (rand() - 0.5) * 0.3;
    const g = [rod(i % 2 ? '#7f9440' : '#a59a48', [0, -0.3, 0], [t, h, t * 0.5], 0.035, 0.02, 3)];
    if (i % 2) g.push(rod('#6d4324', [t, h - 0.05, t * 0.5], [t * 1.2, h + 0.32, t * 0.6], 0.07, 0.06, 5));
    else g.push(rod('#93a247', [0, -0.2, 0], [-t * 2.4, h * 0.8, 0.25], 0.04, 0.005, 3));
    low.push(...g.map((q) => q.translate(x, WATER, z)));
  }
  const PADS = [[-2.3, 1.2, 0.5], [-1.5, 2.1, 0.4], [2.1, -1.7, 0.42], [2.6, 0.7, 0.5], [1.7, 2.1, 0.38], [-2.4, -1.3, 0.42]];
  PADS.forEach(([x, z, r], i) => {
    low.push(prep(new THREE.CircleGeometry(r, 8, i, TAU * 0.88), C(i % 2 ? '#5f9a48' : '#74a94e')).rotateX(-Math.PI / 2).translate(POND.x + x, WATER + 0.06, POND.z + z));
    if (i % 2) for (let k = 0; k < 5; k++) low.push(spun(spike(k % 2 ? '#ffd3de' : '#ffeef2', 0.07, 0.24, 3, 0, 0.1, 0), 0.75, k * TAU / 5, 0).translate(POND.x + x + 0.08, WATER + 0.12, POND.z + z));
  });

  // ---------------------------------------------------------- undergrowth: ferns, tufts, fallen leaves, small mushrooms
  const busy2 = (x, z, m) => pondQ(x, z) < 1.25 || nearest(STREAM, x, z)[0] < 1.5 || nearest(PATH, x, z)[0] < 0.9 + m || Math.hypot(x - FIRE.x, z - FIRE.z) < 3.4 || Math.hypot(x - OAK.x - 0.9, z - OAK.z - 0.8) < 2.6 + m || Math.hypot(x - RING.x, z - RING.z) < 2 || [[-9.9, 4.4, 2.2], [-6.9, -4.6, 1.9], [10.7, 4.8, 1.5], [12.2, 6.5, 1.5], [8.3, 11.6, 2.1]].some(([a, b, c]) => Math.hypot(x - a, z - b) < c); // tent, burrows, log
  function scatter(n, r0, r1, m, fn) { for (let i = 0, k = 0; i < n && k < 900; k++) { const a = rand() * TAU, r = Math.sqrt(lerp(r0 * r0, r1 * r1, rand())), x = Math.cos(a) * r, z = Math.sin(a) * r; if (busy2(x, z, m)) continue; fn(x, z, i); i++; } }
  function fern(s, cols) {
    const pos = [], col = [], n = 6, a0 = rand() * 6;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * TAU, L = s * (0.8 + rand() * 0.4), dx = Math.cos(a), dz = Math.sin(a), c = C(cols[i % cols.length]), d = c.clone().multiplyScalar(0.7);
      const at = (k, o) => [dx * L * k - dz * o * s, Math.sin(k * 2.3) * L * 0.62, dz * L * k + dx * o * s];
      pos.push(...at(0, 0), ...at(0.5, 0.17), ...at(0.5, -0.17), ...at(0.5, 0.17), ...at(1, 0), ...at(0.5, -0.17));
      for (let q = 0; q < 6; q++) { const e = q < 3 ? d : c; col.push(e.r, e.g, e.b); }
    }
    return tris(pos, col);
  }
  const FERN = [['#6f9440', '#86a64a'], ['#a3a045', '#c6a13c'], ['#c17a30', '#d99a3e']];
  scatter(22, 6, 16, 0.3, (x, z) => put(low, fern(0.55 + rand() * 0.35, FERN[Math.floor(rand() * 2)]), x, z, 0, 0.02));
  scatter(28, 15, 27, 0.2, (x, z) => put(low, fern(0.8 + rand() * 0.5, pick(FERN)), x, z, 0, 0));
  scatter(26, 5, 17, 0.1, (x, z) => { for (let k = 0; k < 3; k++) put(low, spun(spike(pick(['#8da047', '#b0a44c', '#7d9440']), 0.06, 0.5 + rand() * 0.25, 3, 0, 0.22, 0), (rand() - 0.5) * 0.7, 0, (rand() - 0.5) * 0.7), x + k * 0.1, z + (k % 2) * 0.12); });
  scatter(10, 14.5, 24, 0.5, (x, z) => { const s = 0.7 + rand() * 0.5, p = PAL[pick(['olive', 'amber', 'crimson', 'orange'])]; put(low, [leaves(p, s, s * 0.75, s, 0, s * 0.3, 0, 1), leaves(p, s * 0.7, s * 0.55, s * 0.7, s * 0.8, s * 0.2, 0.2, 1)], x, z); });
  scatter(9, 13.5, 24, 0.4, (x, z) => rock(0.4 + rand() * 0.6, x, z));
  { // fallen leaves: folded pairs of triangles, thickest under the trees
    const pos = [], col = [], leaf = (x, z, pal, small) => {
      const y = heightAt(x, z) + 0.05, a = rand() * TAU, s = 0.13 + rand() * 0.09, c = jit(C(pick(PAL[pal].slice(0, 2))), 0.1), ca = Math.cos(a) * s, sa = Math.sin(a) * s, up = 0.03 + rand() * 0.07;
      pos.push(x + ca * 1.4, y, z + sa * 1.4, x - sa * 0.8, y + up, z + ca * 0.8, x - ca * 1.4, y + 0.02, z - sa * 1.4, x + ca * 1.4, y, z + sa * 1.4, x - ca * 1.4, y + 0.02, z - sa * 1.4, x + sa * 0.8, y + up, z - ca * 0.8);
      if (small) pos.length -= 9;
      for (let q = 0; q < (small ? 3 : 6); q++) { const e = c.clone().multiplyScalar(q < 3 ? 1 : 0.86); col.push(e.r, e.g, e.b); }
    };
    const dry = (x, z) => pondQ(x, z) > 1.12 && nearest(STREAM, x, z)[0] > 1.35;
    for (const [sx, sz, sr, pal] of shade.slice(0, 8)) if (pal !== 'pine') for (let i = 0; i < (sr > 5 ? 90 : 34); i++) { const a = rand() * TAU, r = Math.sqrt(rand()) * sr * 1.15, x = sx + Math.cos(a) * r, z = sz + Math.sin(a) * r; if (dry(x, z)) leaf(x, z, pal, i % 3); }
    for (let i = 0; i < 130; i++) { const a = rand() * TAU, r = 3 + rand() * 17, x = Math.cos(a) * r, z = Math.sin(a) * r; if (dry(x, z)) leaf(x, z, pick(['crimson', 'orange', 'gold', 'amber'])); }
    low.push(tris(pos, col));
  }

  // ---------------------------------------------------------- the great oak, with a treehouse and a swing
  const oakY = heightAt(OAK.x, OAK.z);
  const oakGeo = (list, g) => list.push(...[].concat(g).map((q) => q.translate(OAK.x, oakY, OAK.z)));
  const DECK = 3.75, HUT = { x: 2.0, z: 0.75, w: 2.5, d: 2.1, h: 1.75, rise: 1.15 }, HF = HUT.z + HUT.d / 2;
  {
    const b = bark(), w = [limb([[0, -0.3, 0], [0.12, 1.4, 0.05], [-0.1, 3.4, 0], [0.05, 5.0, -0.1], [0.1, 7.6, -0.2]], 1.15, 0.38, 9, 9, b, 0.55)];
    for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.3, L = 1.9 + (i % 3) * 0.35; w.push(limb([[Math.cos(a) * 0.5, 0.95, Math.sin(a) * 0.5], [Math.cos(a) * 1.15, 0.36, Math.sin(a) * 1.15], [Math.cos(a + 0.15) * L, -0.12, Math.sin(a + 0.15) * L]], 0.44, 0.14, 3, 5, b)); }
    for (const [p, r] of [[[[0, 4.4, 0], [-1.7, 5.7, 0.7], [-3.6, 6.1, 0.9]], 0.36], [[[0, 5.2, 0], [-1.6, 6.8, -0.9], [-2.6, 8, -1.4]], 0.3], [[[0, 5.4, -0.1], [1.0, 7.0, -1.4], [2.4, 7.8, -2.4]], 0.3], [[[0, 6.2, 0], [0.4, 7.6, 0.8], [1.3, 8.6, 1.0]], 0.26], [[[0, 5.6, -0.1], [-0.6, 7.2, 1.0], [-1.4, 8.0, 1.6]], 0.24]]) w.push(limb(p, r, 0.13, 4, 5, b));
    for (let i = 0; i < 3; i++) w.push(spun(prep(new THREE.CircleGeometry(0.16 + i * 0.03, 7), C('#3a271b')), 0, -0.5 + i * 0.5, 0).translate(Math.sin(-0.5 + i * 0.5) * 0.93, 1.6 + i * 0.8, Math.cos(-0.5 + i * 0.5) * 0.93)); // knots
    // deck, struts, railings and ladder
    for (let i = 0; i < 9; i++) w.push(box(i % 2 ? PLANK : '#a06c3e', 0.46, 0.12, 3.3, -0.05 + i * 0.47, DECK - 0.06, 1.05));
    for (const [a, c] of [[[0.3, 2.0, 0.7], [0.3, DECK - 0.1, 2.5]], [[0.7, 1.8, 0.3], [3.4, DECK - 0.1, 0.2]], [[0.6, 1.9, 0.6], [3.4, DECK - 0.1, 2.4]]]) w.push(rod('#7d5635', a, c, 0.13, 0.1, 5));
    w.push(rod('#7d5635', [3.75, -0.2, 2.55], [3.75, DECK + 0.75, 2.55], 0.1, 0.09, 5), rod('#7d5635', [3.75, -0.3, -0.45], [3.75, DECK, -0.45], 0.1, 0.09, 5));
    const rail = [[-0.2, 2.6], [0.9, 2.6], [2.0, 2.6]], rx = [[3.75, 1.4], [3.75, 0.3], [3.75, -0.45]];
    for (const [x, z] of [...rail, ...rx]) w.push(box('#8a5c36', 0.09, 0.75, 0.09, x, DECK + 0.36, z));
    w.push(rod('#c08a54', [-0.3, DECK + 0.72, 2.6], [2.1, DECK + 0.72, 2.6], 0.055, 0.055, 4), rod('#c08a54', [-0.2, DECK + 0.4, 2.6], [2.0, DECK + 0.4, 2.6], 0.035, 0.035, 4), rod('#c08a54', [3.75, DECK + 0.72, 2.6], [3.75, DECK + 0.72, -0.5], 0.055, 0.055, 4));
    for (const x of [2.45, 3.15]) w.push(rod('#a8784a', [x, -0.05, 3.75], [x, DECK + 0.5, 2.62], 0.06, 0.05, 4));
    for (let i = 0; i < 8; i++) { const k = (i + 0.6) / 8.6; w.push(rod('#c08a54', [2.4, k * (DECK + 0.3), 3.72 - k * 1.05], [3.2, k * (DECK + 0.3), 3.72 - k * 1.05], 0.04, 0.04, 4)); }
    // hut
    const { x, z, w: W, d: D, h: H, rise } = HUT;
    for (const [sx, sz, len, ry] of [[0, D / 2, W, 0], [0, -D / 2, W, Math.PI], [W / 2, 0, D, Math.PI / 2], [-W / 2, 0, D, -Math.PI / 2]]) { // plank walls
      const n = 7, g = prep(new THREE.PlaneGeometry(len, H, n, 1));
      paint(g, (c) => jit(C([PLANK, '#a87242', '#bb8652'][Math.floor((c.x / len + 0.5) * n + 0.01) % 3]), 0.03));
      w.push(spun(g, 0, ry, 0).translate(x + sx, DECK + H / 2, z + sz));
    }
    const pos = [], col = [], gc = C('#a87242');
    for (const sz of [1, -1]) { pos.push(x - W / 2, DECK + H, z + sz * D / 2, x + W / 2, DECK + H, z + sz * D / 2, x, DECK + H + rise, z + sz * D / 2); for (let i = 0; i < 3; i++) col.push(gc.r, gc.g, gc.b); }
    w.push(tris(pos, col));
    const ang = Math.atan2(rise, W / 2), L = Math.hypot(rise, W / 2) + 0.42;
    for (const sd of [-1, 1]) for (let i = 0; i < 4; i++) { // shingle courses
      const g = prep(new THREE.BoxGeometry(L / 4 + 0.1, 0.09, D + 0.7, 1, 1, 4)), c = ['#8e4a34', '#a35a3c', '#7d3f30'];
      paint(g, (p) => jit(C(c[(Math.floor((p.z / (D + 0.7) + 0.5) * 3.99) + i) % 3]), 0.05));
      w.push(spun(g.translate((i + 0.5) * L / 4, 0.12 - i * 0.012, 0), 0, 0, -ang).scale(sd, 1, 1).translate(x, DECK + H + rise, z));
    }
    w.push(box('#6d3a2c', 0.2, 0.14, D + 0.8, x, DECK + H + rise + 0.12, z), box('#8f8a7d', 0.3, 0.9, 0.3, x + 0.7, DECK + H + rise * 0.7 + 0.35, z - 0.5), leaves(PAL.orange, 0.5, 0.2, 0.45, x - 0.6, DECK + H + rise * 0.62, z + 0.4, 1));
    for (const s of [-1, 1]) w.push(box('#f0dfbd', 0.07, 1.42, 0.08, x - 0.45 + s * 0.4, DECK + 0.71, HF + 0.05)); // door frame
    w.push(box('#f0dfbd', 0.9, 0.08, 0.1, x - 0.45, DECK + 1.43, HF + 0.05), box('#f0dfbd', 0.7, 0.07, 0.09, x + 0.68, DECK + 0.72, HF + 0.06), box('#f0dfbd', 0.7, 0.07, 0.09, x + 0.68, DECK + 1.36, HF + 0.06), box('#f0dfbd', 0.05, 0.62, 0.09, x + 0.68, DECK + 1.04, HF + 0.06), box('#c8452f', 0.72, 0.16, 0.2, x + 0.68, DECK + 0.62, HF + 0.14), bit('#ffd23c', 0.09, 0.09, 0.09, x + 0.5, DECK + 0.74, HF + 0.16), bit('#ff8fb0', 0.09, 0.09, 0.09, x + 0.7, DECK + 0.76, HF + 0.16), bit('#ffffff', 0.09, 0.09, 0.09, x + 0.88, DECK + 0.74, HF + 0.16));
    w.push(prep(new THREE.TorusGeometry(0.27, 0.05, 4, 8), C('#f0dfbd')).translate(x, DECK + H + 0.36, HF + 0.04));
    oakGeo(solids, w);
    oakGeo(glass, [box('#ffffff', 0.74, 1.34, 0.04, x - 0.45, DECK + 0.7, HF + 0.045), box('#ffffff', 0.62, 0.58, 0.04, x + 0.68, DECK + 1.04, HF + 0.045), prep(new THREE.CircleGeometry(0.26, 8), C('#ffffff')).translate(x, DECK + H + 0.36, HF + 0.03), box('#ffffff', 0.04, 0.6, 0.7, x + W / 2 + 0.05, DECK + 1.0, z), box('#ffffff', 0.7, 0.6, 0.04, x, DECK + 1.0, z - D / 2 - 0.05)]);
    // bunting along the rail
    for (let i = 0; i < 9; i++) { const k = (i + 0.5) / 9; oakGeo(low, prep(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-0.1, 0, 0, 0, -0.24, 0, 0.1, 0, 0], 3)), C(['#e0442e', '#ffc93c', '#3f9fae', '#fff3dc'][i % 4])).translate(lerp(-0.2, 2.05, k), DECK + 0.68 - Math.sin(k * Math.PI) * 0.12, 2.68)); }
    for (const g of low.slice(-9)) g.computeVertexNormals();
  }
  const CROWN = [[-3.0, 7.0, 0.3, 1.9, 'orange'], [-1.5, 8.5, 1.7, 2.1, 'orange'], [1.3, 9.0, 1.2, 2.2, 'amber'], [3.7, 8.5, -0.6, 1.9, 'orange'], [0.1, 8.4, -2.6, 2.2, 'crimson'], [-2.6, 8.6, -1.7, 2.0, 'amber'], [0.2, 10.5, -0.3, 2.0, 'gold'], [2.7, 7.6, -2.7, 1.7, 'orange'], [-4.4, 6.5, 0.9, 1.0, 'gold']];
  const oak = { name: 'fr_oak', x: OAK.x, z: OAK.z, h: 11, pal: 'orange', y: oakY, phase: 1, shake: 0, crown: part(trimmed(CROWN.map(([x, y, z, s, p]) => leaves(PAL[p], s, s * 0.82, s, x, y - 5, z)))) };
  place(oak.crown, OAK.x, OAK.z, 0, 5);
  trees.push(oak);
  const swing = new THREE.Group();
  swing.position.set(OAK.x - 3.35, oakY + 5.95, OAK.z + 0.9);
  swing.add(part([rod('#d9c08e', [-0.34, 0, 0], [-0.34, -4.9, 0], 0.028, 0.028, 3), rod('#d9c08e', [0.34, 0, 0], [0.34, -4.9, 0], 0.028, 0.028, 3), box('#c8452f', 0.95, 0.09, 0.36, 0, -4.9, 0)]));
  group.add(swing);
  const bucket = part([drum('#c07a3e', 0.22, 0.17, 0.32, 7, 0, 0, 0), drum('#6a5a4a', 0.23, 0.23, 0.05, 7, 0, 0.1, 0), rod('#d9c08e', [0, 0.1, 0], [0, 4.2, 0], 0.02, 0.02, 3), bit('#d6392b', 0.09, 0.09, 0.09, 0.06, 0.18, 0.02), bit('#e58a2a', 0.09, 0.09, 0.09, -0.07, 0.18, 0.04)], false);
  const BUCKET_Y = 0.32;
  bucket.position.set(OAK.x - 0.75, heightAt(OAK.x - 0.75, OAK.z + 2.35) + BUCKET_Y, OAK.z + 2.35);
  bucket.scale.y = 1;
  group.add(bucket);
  oakGeo(solids, [rod('#7d5635', [-0.1, DECK + 0.75, 2.35], [-0.95, DECK + 0.95, 2.35], 0.05, 0.05, 4)]);

  // ---------------------------------------------------------- camp: fire, log seats, tent, kettle
  const camp = [];
  for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; camp.push(spun(gem(i % 2 ? '#8f8a80' : '#a8a294', 0.34, 0, 0, 0).scale(1, 0.72, 0.9), 0.6, i, 0).translate(Math.cos(a) * 0.95, 0.1, Math.sin(a) * 0.95)); }
  for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + 0.4; camp.push(rod(i % 2 ? '#5c4029' : '#6e4d30', [Math.cos(a) * 0.75, 0.08, Math.sin(a) * 0.75], [-Math.cos(a) * 0.1, 0.85, -Math.sin(a) * 0.1], 0.12, 0.08, 5)); }
  for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU + 0.9; camp.push(rod('#4a3524', [Math.cos(a) * 1.15, 0, Math.sin(a) * 1.15], [0, 2.35, 0], 0.045, 0.035, 4)); }
  camp.push(rod('#3a3634', [0, 2.3, 0], [0, 1.75, 0], 0.015, 0.015, 3), blob('#4c5560', 0.27, 0.22, 0.27, 0, 1.55, 0), drum('#5f6a76', 0.13, 0.17, 0.06, 7, 0, 1.76, 0), rod('#4c5560', [0.2, 1.55, 0], [0.42, 1.7, 0], 0.05, 0.035, 4));
  put(solids, camp, FIRE.x, FIRE.z);
  const seat = (x, z, L, ry) => put(solids, [prep(new THREE.CylinderGeometry(0.33, 0.36, L, 8, 1, true), C('#7a5537')).rotateZ(Math.PI / 2).translate(0, 0.3, 0), ...[-1, 1].map((s) => prep(new THREE.CircleGeometry(0.345, 8), C('#d8b07a')).rotateY(s * Math.PI / 2).translate(s * L / 2, 0.3, 0)), leaves(PAL.olive, 0.42, 0.12, 0.26, L * 0.25, 0.6, -0.08, 1)], x, z, ry);
  seat(-5.3, 3.7, 2.3, 0.05); seat(-3.0, 6.4, 1.9, 1.45); seat(-6.6, 8.3, 2.0, 0.6);
  put(solids, [drum('#7a5537', 0.36, 0.42, 0.5, 8, 0, 0.22, 0), drum('#d8b07a', 0.33, 0.33, 0.03, 8, 0, 0.48, 0), drum('#e9e4d6', 0.11, 0.09, 0.16, 6, 0.05, 0.57, 0.05)], -7.7, 5.5);
  const TENT = { x: -9.9, z: 4.4, ry: 0.95 };
  const tent = (() => {
    const g = [], A = [0, 2.35, 1.5], B = [0, 2.15, -1.7], W = 1.65, pos = [], col = [];
    const quad = (a, b, c, d, k) => { pos.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) col.push(k.r, k.g, k.b); };
    const mix = (p, q, k) => p.map((v, i) => lerp(v, q[i], k)), stripes = [C('#f2e4c4'), C('#d9582f'), C('#f2e4c4'), C('#e8d3a6'), C('#f2e4c4'), C('#d9582f'), C('#f2e4c4')];
    for (const s of [-1, 1]) {
      const a = [s * W, 0.02, 1.65], b = [s * W, 0.02, -1.85], sagA = mix(A, a, 0.5), sagB = mix(B, b, 0.5); sagA[0] -= s * 0.12; sagB[0] -= s * 0.12;
      stripes.forEach((k, i) => { const p = i / 7, q = (i + 1) / 7; quad(mix(A, B, p), mix(A, B, q), mix(sagA, sagB, q), mix(sagA, sagB, p), k); quad(mix(sagA, sagB, p), mix(sagA, sagB, q), mix(a, b, q), mix(a, b, p), k); });
      quad(A, A, [s * W * 0.55, 0.9, 1.72], [s * 0.35, 1.5, 1.72], C('#e8d3a6')); quad(A, [s * 0.3, 1.45, 1.75], [s * 1.0, 0.05, 1.95], a, C('#c84f2b')); // flaps, tied back
      g.push(rod('#cdb98a', A, [s * 0.5, 0, 3.0], 0.015, 0.015, 3), rod('#8a5c36', [s * 0.5, -0.1, 3.0], [s * 0.5, 0.2, 3.05], 0.04, 0.03, 4));
    }
    quad(B, B, [-W, 0.02, -1.85], [W, 0.02, -1.85], C('#e0caa0'));
    g.push(tris(pos, col), rod('#8a5c36', [0, 0, 1.52], [0, 2.6, 1.52], 0.05, 0.045, 5), rod('#8a5c36', [0, 2.33, 1.6], [0, 2.13, -1.8], 0.04, 0.04, 4), box('#8d4a3a', 2.5, 0.05, 2.9, 0, 0.05, -0.1), box('#3f8f8a', 0.95, 0.2, 2.1, -0.6, 0.17, -0.4), box('#f6ead0', 0.7, 0.18, 0.4, -0.6, 0.32, -1.2), prep(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 2.6, 1.52, 0, 2.35, 1.52, 0.42, 2.48, 1.6], 3)), C('#ffc93c')));
    g[g.length - 1].computeVertexNormals();
    return place(part(g), TENT.x, TENT.z, TENT.ry);
  })();
  const inTent = (x, y, z) => new THREE.Vector3(x, y, z).applyAxisAngle(Y, TENT.ry).add(tent.position);
  // flames: two sets of tongues that lick up in turn
  const tongue = (c, r, h, x, z, tw) => { const g = prep(new THREE.ConeGeometry(r, h, 6, 3)), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = p.getY(i) / h + 0.5, w = k < 0.05 ? 0.62 : k < 0.4 ? 1.22 : 1; p.setXYZ(i, p.getX(i) * w + Math.sin(k * 3 + tw) * 0.1 * k, p.getY(i) + h / 2, p.getZ(i) * w + Math.cos(k * 3 + tw) * 0.1 * k); } return paint(g, (q) => C(c).lerp(C('#ffb52e'), clamp01(0.6 - q.y / h) * 0.7)).translate(x, 0, z); };
  const fire = place(new THREE.Group(), FIRE.x, FIRE.z, 0, 0.12);
  const flames = new THREE.Mesh(mergeGeometries([tongue('#ff6a1a', 0.4, 1.35, 0, 0, 0), tongue('#ff7d1f', 0.24, 0.85, 0.32, 0.12, 2), tongue('#ff5a14', 0.24, 0.8, -0.26, 0.2, 4), tongue('#ff8a24', 0.26, 0.95, 0.05, -0.3, 1), tongue('#ffe27a', 0.25, 0.75, 0.02, 0.2, 3), tongue('#ff7a1c', 0.2, 0.7, 0.22, 0.3, 5), bit('#ff9a34', 0.55, 0.14, 0.55, 0, 0, 0)]), flameMat);
  const flameRest = flames.geometry.attributes.position.array.slice();
  fire.add(flames);
  const fireLight = new THREE.PointLight('#ff8c3a', 1, 17, 1.5);
  fireLight.position.set(0, 1.7, 0);
  fire.add(fireLight);
  const halo = (color, s, x, y, z) => { const h = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false })); h.scale.setScalar(s); h.position.set(x, y, z); return h; };
  const fireHalo = halo('#ff8a30', 5, 0, 0.9, 0);
  fire.add(fireHalo);

  // ---------------------------------------------------------- lanterns on crooked posts, and one by the hut door
  const LANTERNS = [[-8.8, 10.9, 0.3], [0.2, 6.6, 2.6], [2.8, -0.1, 2.4], [12.2, -4.3, 2.6], [-6.9, -2.4, 0.4]];
  const lantern = (x, y, z) => { solids.push(spike(DARK, 0.27, 0.2, 6, x, y + 0.34, z), drum(DARK, 0.19, 0.22, 0.07, 6, x, y - 0.24, z)); for (let i = 0; i < 3; i++) solids.push(rod(DARK, [x + Math.cos(i * 2.1) * 0.19, y - 0.22, z + Math.sin(i * 2.1) * 0.19], [x + Math.cos(i * 2.1) * 0.19, y + 0.26, z + Math.sin(i * 2.1) * 0.19], 0.02, 0.02, 3)); glass.push(drum('#ffffff', 0.15, 0.13, 0.42, 6, x, y, z)); halos.push([x, y, z]); };
  const lampAt = LANTERNS.map(([x, z, a]) => {
    const y = heightAt(x, z), dx = Math.cos(a), dz = Math.sin(a);
    solids.push(limb([[x, y - 0.2, z], [x - dx * 0.16, y + 1.3, z - dz * 0.16], [x + dx * 0.05, y + 2.5, z + dz * 0.05], [x + dx * 0.7, y + 2.75, z + dz * 0.7]], 0.12, 0.05, 5, 4, bark()), rod(DARK, [x + dx * 0.66, y + 2.74, z + dz * 0.66], [x + dx * 0.66, y + 2.45, z + dz * 0.66], 0.015, 0.015, 3));
    lantern(x + dx * 0.66, y + 2.08, z + dz * 0.66);
    pools.push([x + dx * 0.66, z + dz * 0.66, 2.9, C('#ffa648').multiplyScalar(0.75)]);
    return new THREE.Vector3(x + dx * 0.66, y + 2.08, z + dz * 0.66);
  });
  lantern(OAK.x + HUT.x + 1.45, oakY + DECK + 1.25, OAK.z + HF + 0.2); oakGeo(solids, rod(DARK, [HUT.x + 1.0, DECK + 1.62, HF], [HUT.x + 1.45, DECK + 1.62, HF + 0.2], 0.025, 0.025, 3));
  halos.push([OAK.x + HUT.x - 0.4, oakY + DECK + 0.8, OAK.z + HF + 0.3]);
  pools.push([OAK.x + 1.4, OAK.z + 3.4, 3, C('#ffa648').multiplyScalar(0.5)], [FIRE.x, FIRE.z, 5.2, C('#ff7a28').multiplyScalar(0.42)], [RING.x, RING.z, 2.7, C('#39d6b8').multiplyScalar(0.5)]);
  const tl = inTent(0.55, 0.45, 0.3); glass.push(drum('#ffffff', 0.13, 0.13, 0.32, 6, tl.x, tl.y, tl.z)); halos.push([tl.x, tl.y, tl.z]);

  // ---------------------------------------------------------- mushrooms
  const shroom = (s, c, x, y, z, lean = 0) => {
    const g = [prep(new THREE.CylinderGeometry(0.1, 0.14, 0.52, 5, 1, true), C('#f5ead2')).translate(0, 0.26, 0), prep(new THREE.LatheGeometry([[0.1, 0.44], [0.4, 0.44], [0.33, 0.66], [0, 0.84]].map((p) => new THREE.Vector2(...p)), 8), C(c))];
    paint(g[1], (p) => (p.y < 0.45 ? C('#f3dcb6') : jit(C(c), 0.06)));
    for (let i = 0; i < 4; i++) { const a = i * 1.7 + x, r = i ? 0.27 : 0.03; g.push(spike('#fff8ec', 0.075, 0.05, 4, 0, 0.02, 0).translate(Math.cos(a) * r, i ? 0.72 : 0.84, Math.sin(a) * r)); }
    return g.map((q) => spun(q.scale(s, s, s), lean, x * 5, 0).translate(x, y, z));
  };
  const ringCaps = [];
  for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU + 0.2, x = Math.cos(a) * RING.r, z = Math.sin(a) * RING.r; ringCaps.push([x, z, 0.62 + ((i * 7) % 4) * 0.12, i % 3 === 1 ? '#e8802a' : '#d5362a']); }
  const ringY = heightAt(RING.x, RING.z);
  const mush0 = mesh(mergeGeometries(ringCaps.flatMap(([x, z, s, c]) => shroom(s, c, x, heightAt(RING.x + x, RING.z + z) - ringY - 0.02, z))), capMat, true);
  place(mush0, RING.x, RING.z);
  const LOG = { x: 8.3, z: 11.6, ry: 0.42 }, onLog = (x, z) => [LOG.x + Math.cos(LOG.ry) * x + Math.sin(LOG.ry) * z, LOG.z - Math.sin(LOG.ry) * x + Math.cos(LOG.ry) * z];
  const M1 = [3.0, -9.2]; // a clump of big ones by the maple
  const mush1 = mesh(mergeGeometries([[0, 0, 1.5, '#c94a2c'], [0.75, 0.35, 1.0, '#e0882e'], [-0.6, 0.5, 0.8, '#d5362a'], [0.2, 0.85, 0.6, '#e0882e']].flatMap(([x, z, s, c]) => shroom(s, c, x, 0, z, 0.06))), capMat, true);
  M1[0] = 4.0; M1[1] = -5.4;
  place(mush1, M1[0], M1[1], 0.2);
  halos.push([M1[0], heightAt(...M1) + 0.9, M1[1]]); pools.push([M1[0], M1[1], 1.8, C('#39d6b8').multiplyScalar(0.4)]);

  // ---------------------------------------------------------- fallen log (hollow), standing stone, bushes, leaf pile
  const log = part([prep(new THREE.CylinderGeometry(0.56, 0.62, 3.4, 9, 2, true), C('#75512f')).rotateZ(Math.PI / 2).translate(0, 0.5, 0), prep(new THREE.CylinderGeometry(0.4, 0.44, 3.3, 9, 1, true), C('#3b281a')).rotateZ(Math.PI / 2).translate(0, 0.5, 0),
    ...[-1.7, 1.7].map((x) => prep(new THREE.RingGeometry(0.42, x < 0 ? 0.62 : 0.56, 9), C('#d2a56c')).rotateY(Math.PI / 2 * Math.sign(x)).translate(x, 0.5, 0)),
    limb([[0.5, 0.8, 0.1], [0.7, 1.3, 0.25], [0.95, 1.5, 0.3]], 0.16, 0.09, 3, 5, bark()), leaves(PAL.olive, 0.85, 0.22, 0.45, -0.5, 1.02, 0, 1), leaves(['#7f9a3c', '#a5b552', '#55702c'], 0.5, 0.18, 0.4, 1.1, 0.98, -0.1, 1),
    ...[[-1.0, 0.2], [-0.62, 0.42], [-1.25, 0.46]].flatMap(([x, z], i) => [rod('#f5ead2', [x, 0.9, z], [x, 1.16 - i * 0.04, z + 0.05], 0.05, 0.04, 4), drum('#e8a13a', 0.03, 0.17, 0.1, 6, x, 1.18 - i * 0.04, z + 0.05)])]);
  place(log, LOG.x, LOG.z, LOG.ry, -0.08);
  const STONE = { x: 11.6, z: 1.0, ry: -0.45 };
  const stone = new THREE.Group();
  {
    const g = prep(new THREE.CylinderGeometry(0.46, 0.78, 2.5, 7, 3)), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 0.86 + 0.3 * vnoise(p.getX(i) * 2 + 9, p.getZ(i) * 2 + p.getY(i) * 1.3 + 9); p.setX(i, p.getX(i) * k + p.getY(i) * 0.06); p.setZ(i, p.getZ(i) * k * 0.62); }
    paint(g, (c) => jit(C(c.y > 0.95 ? '#8ea04a' : c.y < -0.7 ? '#7d8a52' : '#a19b8e'), 0.09)); g.computeVertexNormals();
        const pos = [], turn = (k) => { const a = k * 0.52, r = 0.05 + k * 0.0125; return [Math.cos(a), Math.sin(a), r]; }; // a carved spiral
    for (let k = 0; k < 24; k++) { const [c, s, r] = turn(k), [d, e, q] = turn(k + 1), P = (x, y, o) => [x * o, 1.45 + y * o, 0.56]; pos.push(...P(c, s, r), ...P(c, s, r + 0.05), ...P(d, e, q + 0.05), ...P(c, s, r), ...P(d, e, q + 0.05), ...P(d, e, q)); }
    const groove = tris(pos, pos.map(() => 0.16)).translate(0, 0, -0.012);
    stone.add(part([g.translate(0, 1.1, 0), bit('#8f897c', 0.5, 0.34, 0.4, -0.75, 0.1, 0.35), bit('#a39d8e', 0.36, 0.26, 0.3, 0.8, 0.08, 0.3), groove]));
    const rune = new THREE.Mesh(tris(pos, pos.map(() => 1)), runeMat); rune.visible = false;
    stone.add(rune); stone.userData.rune = rune;
  }
  place(stone, STONE.x, STONE.z, STONE.ry);
  const bushes = [['bush0', -12.2, 2.0, 'olive'], ['bush1', 7.2, -5.6, 'crimson']].map(([name, x, z, pal]) => {
    const g = trimmed([[0, 0.62, 0, 0.95], [0.85, 0.45, 0.2, 0.7], [-0.8, 0.45, 0.25, 0.7], [0.1, 0.4, 0.75, 0.6]].map(([a, b, c, s]) => leaves(PAL[pal], s, s * 0.82, s, a, b, c)));
    for (let i = 0; i < 12; i++) { const a = i * 2.4, u = 0.3 + (i % 4) * 0.2; g.push(prep(new THREE.OctahedronGeometry(0.075, 0), C(pal === 'olive' ? '#d8283c' : '#ffd45a')).translate(Math.cos(a) * 0.95 * (1.2 - u * 0.5), 0.4 + u, Math.sin(a) * 0.95 * (1.2 - u * 0.5))); }
    const m = place(part(g), x, z); m.userData = { name, shake: 0 };
    return m;
  });
  const PILE = { x: -3.5, z: 0.9 };
  const pile = place(part(trimmed([leaves(PAL.orange, 1.25, 0.72, 1.15, 0, 0.12, 0), leaves(PAL.gold, 0.8, 0.5, 0.75, 0.7, 0.05, 0.45), leaves(PAL.crimson, 0.75, 0.45, 0.7, -0.75, 0.04, 0.4)])), PILE.x, PILE.z);
  put(solids, [rod('#a8784a', [0, 0, 0], [0.35, 2.1, -0.2], 0.04, 0.04, 4), rod('#8a5c36', [-0.32, 0.03, 0.05], [0.32, 0.03, -0.05], 0.04, 0.04, 4)], PILE.x + 1.35, PILE.z - 0.5, 0.4, 0.05); // a rake left standing

  // ---------------------------------------------------------- hollow tree
  const SNAG = { x: -9.7, z: -2.6, ry: 0.55 };
  {
    const g = [limb([[0, -0.3, 0], [0.05, 1.6, 0], [-0.12, 3.4, 0], [0.1, 5.0, -0.1]], 1.3, 0.72, 8, 9, bark(['#75563c', '#866448', '#604430']), 0.5)];
    for (let i = 0; i < 6; i++) { const a = i * 1.05 + 0.5; g.push(limb([[Math.cos(a) * 0.6, 0.8, Math.sin(a) * 0.6], [Math.cos(a) * 1.3, 0.3, Math.sin(a) * 1.3], [Math.cos(a) * 2.0, -0.15, Math.sin(a) * 2.0]], 0.45, 0.15, 3, 5, bark(['#75563c', '#866448', '#604430']))); }
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; g.push(spike(i % 2 ? '#75563c' : '#866448', 0.3, 0.7 + (i % 3) * 0.4, 4, 0.1 + Math.cos(a) * 0.5, 5.15, -0.1 + Math.sin(a) * 0.5)); } // splintered top
    g.push(prep(new THREE.CircleGeometry(0.62, 10), C('#2b1b13')).scale(1, 1.35, 1).translate(-0.05, 2.75, 1.02), prep(new THREE.TorusGeometry(0.64, 0.12, 5, 10), C('#8f6c4c')).scale(1, 1.35, 1).translate(-0.05, 2.75, 0.98), box('#866448', 1.1, 0.16, 0.7, -0.05, 1.92, 1.2));
    g.push(limb([[0.3, 3.6, 0], [1.4, 4.5, 0.2], [2.1, 5.4, 0.1]], 0.3, 0.1, 4, 5, bark()), limb([[-0.4, 3.9, 0], [-1.3, 4.9, -0.2], [-1.6, 5.8, -0.3]], 0.26, 0.1, 4, 5, bark()), leaves(PAL.gold, 1.15, 0.9, 1.1, 2.2, 5.7, 0.1), leaves(PAL.amber, 1.0, 0.8, 1.0, -1.7, 6.0, -0.3));
    for (const [x, y] of [[0.75, 0.75], [0.95, 1.05], [0.72, 1.3]]) g.push(drum('#e6b266', 0.26, 0.12, 0.09, 6, x, y, 0.85)); // bracket fungus
    put(solids, g, SNAG.x, SNAG.z, SNAG.ry);
  }
  // Badger's sett and the rabbits' holes: little mounds with dark mouths
  const SETT = { x: -7.2, z: -5.4, ry: 0.5 }, HOLES = [[10.9, 4.3, -0.5], [12.6, 6.0, -0.9]];
  const mound = (x, z, ry, s) => put(low, [leaves(['#8d7a3e', '#a89a4a', '#6b5630'], 1.35, 0.85, 1.1, 0, 0.15, -0.45, 1), prep(new THREE.CircleGeometry(0.5, 9), C('#241812')).scale(1, 0.95, 1).rotateX(-0.25).translate(0, 0.36, 0.68), prep(new THREE.TorusGeometry(0.5, 0.12, 3, 8), C('#7a5a38')).rotateX(-0.25).translate(0, 0.36, 0.66), prep(new THREE.CircleGeometry(0.75, 8), C('#a07c50')).rotateX(-Math.PI / 2).translate(0, 0.05, 1.15)], x, z, ry, 0, s);
  mound(SETT.x, SETT.z, SETT.ry, 1.25);
  for (const [x, z, ry] of HOLES) mound(x, z, ry, 0.85);

  // ---------------------------------------------------------- animals (all face +z)
  const eyes = (x, y, z, r = 0.05) => [-1, 1].flatMap((s) => [gem('#1c1412', r * 1.2, 0, 0, 0).scale(1, 1.1, 0.8).translate(s * x, y, z), prep(new THREE.OctahedronGeometry(r * 0.36, 0), C('#ffffff')).translate(s * x + r * 0.35, y + r * 0.55, z + r * 0.75)]);
  function actor(g, x, z, ry, dy = 0) { const o = new THREE.Group(), body = part(g); o.add(body); place(o, x, z, ry, dy); o.userData = { x, z, ry, dy, y: o.position.y, body }; return o; }

  const STAG = { x: 4.2, z: -0.9, ry: -0.55 };
  const stag = (() => {
    const c = '#a5653a', d = '#7e4a2a', l = '#d9ab7c', a = '#eadcc0';
    const o = actor([blob(c, 0.46, 0.5, 0.92, 0, 1.55, 0), blob(c, 0.42, 0.52, 0.45, 0, 1.62, 0.6), bit(l, 0.34, 0.34, 0.7, 0, 1.32, -0.05), bit('#fff4e0', 0.26, 0.3, 0.16, 0, 1.6, -0.86), bit(d, 0.1, 0.16, 0.12, 0, 1.78, -0.98), ...[[-0.2, 1.98, -0.3], [0.22, 1.95, 0.05], [-0.24, 1.92, 0.25], [0.2, 1.9, -0.5]].map((p) => gem('#f1d3a8', 0.06, ...p))], STAG.x, STAG.z, STAG.ry);
    const u = o.userData, legs = [0.56, -0.58].map((z) => { const m = part([-1, 1].flatMap((s) => [rod(c, [s * 0.24, 0.12, 0], [s * 0.25, -0.62, z > 0 ? 0.06 : -0.1], 0.18, 0.09, 6), rod(d, [s * 0.25, -0.58, z > 0 ? 0.06 : -0.1], [s * 0.25, -1.22, 0.02], 0.085, 0.07, 5), rod(DARK, [s * 0.25, -1.2, 0.03], [s * 0.25, -1.36, 0.05], 0.09, 0.11, 5)])); m.position.set(0, 1.36, z); o.add(m); return m; });
    const h = [rod(c, [0, -0.15, -0.1], [0, 0.85, 0.42], 0.34, 0.2, 7), blob(l, 0.27, 0.42, 0.22, 0, 0.12, 0.28), blob(c, 0.23, 0.24, 0.32, 0, 1.0, 0.56), bit(l, 0.15, 0.14, 0.24, 0, 0.9, 0.84), bit(DARK, 0.09, 0.07, 0.07, 0, 0.95, 1.05), ...eyes(0.19, 1.07, 0.68, 0.055)];
    for (const s of [-1, 1]) { h.push(spun(bit(c, 0.24, 0.08, 0.13, s * 0.2, 0, 0), 0, s * 0.3, s * 0.35).translate(s * 0.2, 1.16, 0.42)); const A = [[0.1, 1.2, 0.46], [0.42, 1.66, 0.3], [0.62, 2.12, 0.34], [0.52, 2.5, 0.5]].map(([x, y, z]) => [s * x, y, z]); h.push(rod(a, A[0], A[1], 0.06, 0.05, 5), rod(a, A[1], A[2], 0.05, 0.04, 5), rod(a, A[2], A[3], 0.04, 0.012, 4), rod(a, [s * 0.24, 1.42, 0.39], [s * 0.26, 1.6, 0.78], 0.045, 0.012, 4), rod(a, A[1], [s * 0.36, 2.0, 0.58], 0.045, 0.012, 4), rod(a, A[2], [s * 0.86, 2.42, 0.22], 0.04, 0.012, 4)); }
    const head = part(h); head.position.set(0, 1.85, 0.72); o.add(head);
    Object.assign(u, { legs, head });
    return o;
  })();

  const FOX = { x: -5.8, z: 1.1, ry: 1.45 };
  const fox = (() => {
    const c = '#e06a24', w = '#fff3e2', k = '#4a2a1c', o = actor([blob(c, 0.27, 0.28, 0.52, 0, 0.62, 0), bit(w, 0.2, 0.24, 0.22, 0, 0.6, 0.42), ...[[-0.15, 0.36], [0.15, 0.36], [-0.15, -0.34], [0.15, -0.34]].flatMap(([x, z]) => [rod(c, [x, 0.55, z], [x, 0.3, z], 0.1, 0.075, 5), rod(k, [x, 0.32, z], [x, 0.02, z + 0.02], 0.07, 0.06, 5)]),
      blob(c, 0.29, 0.26, 0.27, 0, 0.98, 0.58), bit(w, 0.22, 0.14, 0.2, 0, 0.89, 0.68), spun(spike(c, 0.13, 0.36, 5, 0, 0, 0), Math.PI / 2, 0, 0).translate(0, 0.93, 0.92), bit(DARK, 0.055, 0.05, 0.05, 0, 0.95, 1.11), ...eyes(0.14, 1.05, 0.79, 0.05),
      ...[-1, 1].flatMap((s) => [spun(spike(c, 0.12, 0.34, 4, 0, 0, 0), 0, 0, -s * 0.2).translate(s * 0.18, 1.29, 0.5), spun(spike(k, 0.07, 0.2, 4, 0, 0, 0), 0, 0, -s * 0.2).translate(s * 0.18, 1.29, 0.56)])], FOX.x, FOX.z, FOX.ry);
    const tail = part([blob(c, 0.17, 0.17, 0.42, 0, 0, -0.38), bit(w, 0.14, 0.14, 0.2, 0, 0, -0.78)]); tail.position.set(0, 0.68, -0.44); tail.rotation.x = 0.35; o.add(tail); o.userData.tail = tail; o.scale.setScalar(1.15);
    return o;
  })();

  const STUMP = { x: -1.9, z: -1.3 };
  put(solids, [prep(new THREE.CylinderGeometry(0.5, 0.66, 0.7, 8, 1, true), C('#75512f')).translate(0, 0.3, 0), drum('#dcb47c', 0.49, 0.49, 0.04, 8, 0, 0.65, 0), drum('#c0925a', 0.28, 0.28, 0.02, 8, 0, 0.68, 0), ...[0, 1, 2, 3].map((i) => rod('#6b4a30', [Math.cos(i * 1.6) * 0.45, 0.25, Math.sin(i * 1.6) * 0.45], [Math.cos(i * 1.6) * 0.95, -0.05, Math.sin(i * 1.6) * 0.95], 0.18, 0.08, 4))], STUMP.x, STUMP.z);
  const squirrel = (() => {
    const c = '#b5532a', w = '#ffe9cf';
    const o = actor([blob(c, 0.2, 0.26, 0.2, 0, 0.3, 0), bit(w, 0.13, 0.2, 0.1, 0, 0.29, 0.14), blob(c, 0.17, 0.16, 0.18, 0, 0.66, 0.08), bit(w, 0.08, 0.06, 0.07, 0, 0.61, 0.23), bit(DARK, 0.03, 0.025, 0.03, 0, 0.64, 0.3), ...eyes(0.1, 0.7, 0.2, 0.04), ...[-1, 1].flatMap((s) => [spike(c, 0.055, 0.2, 4, s * 0.1, 0.86, 0.04), bit(c, 0.07, 0.05, 0.15, s * 0.13, 0.06, 0.12), rod(c, [s * 0.15, 0.42, 0.08], [s * 0.05, 0.38, 0.27], 0.05, 0.04, 4)]),
      bit('#8a5a2a', 0.075, 0.09, 0.075, 0, 0.38, 0.31), bit('#5c3b1c', 0.085, 0.045, 0.085, 0, 0.45, 0.31), blob(c, 0.14, 0.3, 0.17, 0, 0.42, -0.3), blob('#d2733c', 0.15, 0.2, 0.19, 0, 0.78, -0.34)], STUMP.x, STUMP.z, 0.35, 0.68);
    o.scale.setScalar(1.25);
    return o;
  })();
  const HOG = { x: -5.4, z: 10.4, ry: 0.9 };
  const hedgehog = (() => {
    const g = [blob('#e6c49a', 0.3, 0.22, 0.42, 0, 0.24, 0.08), spun(spike('#e6c49a', 0.15, 0.32, 6, 0, 0, 0), Math.PI / 2, 0, 0).translate(0, 0.24, 0.55), bit(DARK, 0.05, 0.05, 0.05, 0, 0.25, 0.72), ...eyes(0.12, 0.35, 0.46, 0.04), blob('#6b4a30', 0.4, 0.38, 0.46, 0, 0.36, -0.1)];
    for (let i = 0; i < 46; i++) { const y = (i + 0.5) / 46, a = i * 2.4, r = Math.sqrt(1 - y * y); v1.set(Math.cos(a) * r, y, Math.sin(a) * r - 0.12).normalize(); if (v1.z > 0.72) continue; g.push(prep(new THREE.ConeGeometry(0.075, 0.36, 3, 1, true), C(i % 3 ? '#94694a' : '#dcbb8c')).applyQuaternion(quat.setFromUnitVectors(Y, v1)).translate(v1.x * 0.43, 0.36 + v1.y * 0.4, -0.1 + v1.z * 0.5)); }
    for (const [x, z] of [[-0.17, 0.25], [0.17, 0.25], [-0.17, -0.25], [0.17, -0.25]]) g.push(bit('#b98f66', 0.07, 0.07, 0.1, x, 0.05, z));
    const o = actor(g, HOG.x, HOG.z, HOG.ry); o.scale.setScalar(1.15);
    return o;
  })();
  const rabbitGeo = (c, l) => [blob(c, 0.23, 0.25, 0.33, 0, 0.28, 0), bit('#ffffff', 0.11, 0.11, 0.1, 0, 0.3, -0.34), blob(c, 0.19, 0.18, 0.19, 0, 0.6, 0.24), bit(l, 0.1, 0.08, 0.08, 0, 0.54, 0.4), bit('#e58a8a', 0.03, 0.025, 0.03, 0, 0.58, 0.48), ...eyes(0.13, 0.65, 0.35, 0.04), bit(l, 0.15, 0.17, 0.12, 0, 0.3, 0.25), ...[-1, 1].flatMap((s) => [spun(bit(c, 0.06, 0.25, 0.045, 0, 0.2, 0), -0.25, 0, -s * 0.16).translate(s * 0.08, 0.74, 0.17), bit(c, 0.08, 0.06, 0.18, s * 0.15, 0.06, 0.1), bit(c, 0.12, 0.16, 0.18, s * 0.16, 0.2, -0.14)])];
  const RABBITS = [[10.0, 6.0, -0.6], [9.9, 3.2, -0.75]];
  const rabbits = RABBITS.map(([x, z, ry], i) => { const o = actor(rabbitGeo(['#c39a6c', '#e9dcc8'][i], ['#f3e4cc', '#ffffff'][i]), x, z, ry); o.scale.setScalar(1.2); return o; });
  const BADGER = { x: -6.1, z: -3.7, ry: 0.5 };
  const badger = (() => {
    const c = '#6b6a70', k = '#2e2a2e', w = '#fbf6ea';
    const o = actor([blob(c, 0.42, 0.36, 0.62, 0, 0.5, -0.05), bit('#8b8a90', 0.3, 0.14, 0.5, 0, 0.78, -0.1), bit(k, 0.33, 0.2, 0.5, 0, 0.32, 0), blob(w, 0.25, 0.23, 0.32, 0, 0.62, 0.62), spun(spike(w, 0.16, 0.34, 6, 0, 0, 0), Math.PI / 2, 0, 0).translate(0, 0.56, 0.98), bit(k, 0.065, 0.055, 0.06, 0, 0.6, 1.15), ...[-1, 1].flatMap((s) => [spun(bit(k, 0.075, 0.09, 0.36, 0, 0, 0), 0, -s * 0.24, 0).translate(s * 0.17, 0.71, 0.7), bit(k, 0.09, 0.09, 0.06, s * 0.2, 0.85, 0.45), bit(w, 0.05, 0.04, 0.04, s * 0.21, 0.91, 0.46), bit('#ffffff', 0.05, 0.05, 0.03, s * 0.15, 0.72, 0.93), bit('#111111', 0.032, 0.036, 0.03, s * 0.155, 0.72, 0.955)]), ...[[-0.24, 0.32], [0.24, 0.32], [-0.24, -0.36], [0.24, -0.36]].map(([x, z]) => rod(k, [x, 0.36, z], [x, 0.02, z + 0.03], 0.13, 0.11, 5)), bit(w, 0.09, 0.09, 0.2, 0, 0.55, -0.72)], BADGER.x, BADGER.z, BADGER.ry);
    return o;
  })();

  const owlAt = new THREE.Vector3(-0.05, 1.98, 1.3).applyAxisAngle(Y, SNAG.ry).add(new THREE.Vector3(SNAG.x, heightAt(SNAG.x, SNAG.z), SNAG.z));
  const owl = (() => {
    const c = '#9a6a42', l = '#f0d9b0', d = '#6d4629', o = new THREE.Group();
    o.rotation.order = 'YXZ'; o.position.copy(owlAt); o.rotation.y = SNAG.ry; group.add(o);
    const g = [blob(c, 0.36, 0.46, 0.32, 0, 0.48, 0), blob(l, 0.27, 0.37, 0.16, 0, 0.45, 0.2), bit(d, 0.12, 0.34, 0.22, -0.34, 0.5, -0.04), bit(d, 0.12, 0.34, 0.22, 0.34, 0.5, -0.04), ...[[-0.1, 0.55], [0.1, 0.55], [0, 0.42], [-0.12, 0.32], [0.12, 0.32]].map(([x, y]) => gem(c, 0.05, x, y, 0.35)), ...[-1, 1].map((s) => bit('#f0a030', 0.1, 0.05, 0.12, s * 0.13, 0.04, 0.22))];
    const h = [blob(c, 0.38, 0.31, 0.32, 0, 0.14, 0), ...[-1, 1].flatMap((s) => [spun(drum(l, 0.18, 0.18, 0.06, 9, 0, 0, 0), Math.PI / 2, 0, 0).translate(s * 0.16, 0.16, 0.29), spun(drum('#ffc62e', 0.115, 0.115, 0.05, 8, 0, 0, 0), Math.PI / 2, 0, 0).translate(s * 0.16, 0.16, 0.32), spun(drum('#1c1412', 0.065, 0.065, 0.05, 7, 0, 0, 0), Math.PI / 2, 0, 0).translate(s * 0.16, 0.16, 0.34), spun(spike(d, 0.1, 0.3, 4, 0, 0, 0), 0, 0, -s * 0.45).translate(s * 0.27, 0.42, 0.06)]), spun(spike('#f0a030', 0.065, 0.18, 4, 0, 0, 0), 2.5, 0, 0).translate(0, 0.06, 0.35)];
    const body = part(g), head = part(h); head.position.y = 0.88; o.add(body, head);
    const wings = [-1, 1].map((s) => { const m = part([bit(c, 0.5, 0.06, 0.3, s * 0.45, 0, 0), bit(d, 0.42, 0.05, 0.24, s * 1.0, 0, -0.05), bit(l, 0.34, 0.04, 0.16, s * 0.6, -0.03, 0.02)], false); m.position.set(s * 0.25, 0.62, -0.05); m.visible = false; o.add(m); return m; });
    o.userData = { head, wings };
    return o;
  })();

  function duck1(body, head, breast, k, neck) {
    return [blob(body, 0.3 * k, 0.22 * k, 0.44 * k, 0, 0.14 * k, 0), bit(breast, 0.23 * k, 0.2 * k, 0.2 * k, 0, 0.16 * k, 0.28 * k), spun(spike(body, 0.14 * k, 0.32 * k, 4, 0, 0, 0), -1.1, 0, 0).translate(0, 0.28 * k, -0.46 * k), rod(head, [0, 0.2 * k, 0.3 * k], [0, 0.5 * k, 0.4 * k], 0.11 * k, 0.1 * k, 6), ...(neck ? [drum(neck, 0.125 * k, 0.13 * k, 0.06 * k, 7, 0, 0.36 * k, 0.35 * k)] : []), blob(head, 0.17 * k, 0.16 * k, 0.18 * k, 0, 0.58 * k, 0.43 * k), bit('#f0a030', 0.09 * k, 0.04 * k, 0.16 * k, 0, 0.55 * k, 0.65 * k), ...eyes(0.12 * k, 0.63 * k, 0.53 * k, 0.035 * k)];
  }
  const ducks = [part(duck1('#b9b4aa', '#1f7a52', '#7d4326', 1.15, '#ffffff')), part([...duck1('#a87a4e', '#94683e', '#c39764', 1.05), ...[0, 1, 2].flatMap((i) => duck1('#ffd95c', '#ffd95c', '#ffe88e', 0.55).map((g) => spun(g, 0, -0.2 * i, 0).translate(-0.05 - i * i * 0.11 - i * 0.05, 0, -0.95 - i * 0.6)))])];
  ducks.forEach((d) => { d.rotation.order = 'YXZ'; group.add(d); });
  const DUCK = [[0, 1.5, 2.0, 0.17], [2.8, 1.5, 2.0, 0.17]]; // phase, radii, speed
  const duckHead = { dive: 0 };
  function swim(t) {
    ducks.forEach((d, i) => {
      const [ph, a, b, sp] = DUCK[i], q = ph - t * sp;
      d.position.set(POND.x - 0.1 + Math.cos(q) * a * 1.15, WATER + 0.03 + Math.sin(t * 1.9 + i * 2) * 0.025 - (i ? 0 : duckHead.dive * 0.12), POND.z + 0.1 + Math.sin(q) * b * 0.95);
      d.rotation.y = Math.atan2(Math.sin(q) * a * 1.15, -Math.cos(q) * b * 0.95);
      d.rotation.x = i ? Math.sin(t * 13) * 0.09 * duckHead.dive : duckHead.dive * 1.45; d.rotation.z = Math.sin(t * 2.3 + i) * 0.04;
    });
  }
  const FROG = { x: POND.x + PADS[0][0], z: POND.z + PADS[0][1], y: WATER + 0.08 }, FROG2 = { x: POND.x + PADS[4][0], z: POND.z + PADS[4][1] };
  const frog = part([blob('#5cb23c', 0.24, 0.17, 0.27, 0, 0.17, 0), bit('#d3e88a', 0.18, 0.1, 0.16, 0, 0.11, 0.12), ...[-1, 1].flatMap((s) => [bit('#5cb23c', 0.09, 0.09, 0.09, s * 0.13, 0.32, 0.13), bit('#fff3b0', 0.065, 0.065, 0.05, s * 0.14, 0.34, 0.18), bit('#14100e', 0.035, 0.045, 0.03, s * 0.145, 0.34, 0.215), bit('#4a9a30', 0.1, 0.09, 0.18, s * 0.24, 0.09, -0.08), bit('#4a9a30', 0.05, 0.08, 0.07, s * 0.17, 0.05, 0.22)])], false);
  frog.rotation.order = 'YXZ'; frog.position.set(FROG.x, FROG.y, FROG.z); frog.rotation.y = 0.5; group.add(frog);

  // bear cub (in the tent), raccoon (in the treehouse), mouse (in the log), songbird (in the bushes): hidden until called
  const hide = (m, parent) => { m.visible = false; m.traverse((o) => { o.castShadow = false; }); (parent || group).add(m); return m; };
  const bear = hide(part([blob('#8a5a36', 0.46, 0.5, 0.4, 0, 0.5, 0), bit('#c89a6c', 0.28, 0.32, 0.12, 0, 0.46, 0.34), blob('#8a5a36', 0.4, 0.36, 0.35, 0, 1.16, 0.08), bit('#d9b28a', 0.19, 0.14, 0.16, 0, 1.06, 0.38), bit(DARK, 0.07, 0.055, 0.05, 0, 1.12, 0.53), ...eyes(0.16, 1.24, 0.36, 0.05), ...[-1, 1].flatMap((s) => [bit('#8a5a36', 0.13, 0.13, 0.08, s * 0.3, 1.46, 0.02), bit('#d9b28a', 0.07, 0.07, 0.05, s * 0.3, 1.46, 0.08), bit('#7a4d2c', 0.14, 0.3, 0.14, s * 0.46, 0.62, 0.12)]), spike('#3f8f8a', 0.3, 0.55, 7, 0.05, 1.68, 0), bit('#fff3dc', 0.1, 0.1, 0.1, 0.08, 1.98, 0)], false), tent);
  const raccoon = hide(part([blob('#8d8f98', 0.3, 0.36, 0.26, 0, 0.36, 0), blob('#9a9ca6', 0.29, 0.25, 0.25, 0, 0.84, 0.04), bit('#f7f3ea', 0.2, 0.1, 0.12, 0, 0.75, 0.24), bit('#33313a', 0.25, 0.075, 0.09, 0, 0.88, 0.22), bit(DARK, 0.045, 0.04, 0.04, 0, 0.78, 0.36), ...eyes(0.11, 0.89, 0.29, 0.042), ...[-1, 1].flatMap((s) => [spike('#6d6f78', 0.1, 0.18, 4, s * 0.2, 1.1, 0.02), rod('#8d8f98', [s * 0.24, 0.55, 0.05], [s * 0.42, 0.98, 0.12], 0.075, 0.06, 5), bit('#33313a', 0.07, 0.07, 0.05, s * 0.43, 1.03, 0.13)])], false));
  const mouse = hide(part([blob('#b9a08c', 0.16, 0.15, 0.25, 0, 0.16, 0), bit('#b9a08c', 0.12, 0.11, 0.15, 0, 0.24, 0.24), bit('#f09a9a', 0.03, 0.03, 0.03, 0, 0.23, 0.39), ...eyes(0.07, 0.29, 0.32, 0.028), bit('#e8b8a8', 0.09, 0.09, 0.03, -0.1, 0.38, 0.18), bit('#e8b8a8', 0.09, 0.09, 0.03, 0.1, 0.38, 0.18), rod('#e8a898', [0, 0.12, -0.2], [0.1, 0.22, -0.62], 0.025, 0.01, 3)], false));
  const wingGeo = (c) => prep(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.16, 0, 0, -0.16, 0.55, 0, -0.12], 3)), C(c));
  const bird = hide(new THREE.Group());
  bird.rotation.order = 'YXZ';
  bird.add(part([blob('#7d5236', 0.17, 0.16, 0.26, 0, 0, 0), bit('#e8582a', 0.13, 0.12, 0.16, 0, -0.04, 0.14), bit('#7d5236', 0.12, 0.12, 0.12, 0, 0.12, 0.24), spun(spike('#f0b030', 0.04, 0.12, 4, 0, 0, 0), Math.PI / 2, 0, 0).translate(0, 0.11, 0.38), box('#5c3a24', 0.12, 0.03, 0.26, 0, 0.02, -0.34)], false));
  const birdWings = [-1, 1].map((s) => { const g = wingGeo('#94603c'); g.scale(s, 1, 1); g.computeVertexNormals(); const m = mesh(g, propMat, false); bird.add(m); return m; });

  // A flock that lifts from the far trees
  const FLOCK = 11, flock = new THREE.InstancedMesh((() => { const g = mergeGeometries([wingGeo('#3d3140').scale(1.3, 1, 1), wingGeo('#54424e').scale(-1.3, 1, 1)]); g.computeVertexNormals(); return g; })(), propMat, FLOCK);
  flock.frustumCulled = false; flock.visible = false; group.add(flock);

  [bucket, tent, pile, log, stone.children[0], ...bushes, stag, ...stag.userData.legs, fox, squirrel, hedgehog, ...rabbits, badger, owl.children[0], frog].forEach(puppet);
  joinPuppets();

  // ---------------------------------------------------------- merge the static scenery, then the things that glow
  const scenery = mesh(mergeGeometries(solids), propMat, true, true);
  const litter = mesh(mergeGeometries(low), propMat, false, true);
  group.add(scenery, litter, new THREE.Mesh(mergeGeometries(glass), glassMat));
  const poolMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const poolMesh = (() => { // light on the ground: discs draped over it, fading to black at the rim
    const pos = [], col = [], n = 12, R = [[0, 1], [0.45, 0.4], [1, 0]];
    for (const [x, z, r, c] of pools) for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) {
      const p = (q, j) => { const a = (j / n) * TAU, px = x + Math.cos(a) * r * R[q][0], pz = z + Math.sin(a) * r * R[q][0]; return [px, Math.max(heightAt(px, pz), WATER) + 0.09, pz]; };
      for (const [q, j] of [[k, i], [k, i + 1], [k + 1, i + 1], [k, i], [k + 1, i + 1], [k + 1, i]].slice(k ? 0 : 3)) { pos.push(...p(q, j)); const v = R[q][1]; col.push(c.r * v, c.g * v, c.b * v); }
    }
    const m = new THREE.Mesh(tris(pos, col), poolMat); m.renderOrder = 1; m.visible = false; group.add(m);
    poolMat.side = THREE.DoubleSide;
    return m;
  })();
  const haloMat = new THREE.PointsMaterial({ map: dot, color: '#ffb450', size: 2.3, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const haloPts = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(halos.flat(), 3)), haloMat);
  haloPts.visible = false; group.add(haloPts);

  // One band of mist standing between the near wood and the tall trees behind it
  const mistMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, side: THREE.BackSide, depthWrite: false, fog: false });
  {
    const g = new THREE.CylinderGeometry(50.5, 50.5, 9, 40, 2, true), p = g.attributes.position, col = [];
    for (let i = 0; i < p.count; i++) { const top = p.getY(i) > 1, mid = Math.abs(p.getY(i)) < 1; if (!top) p.setY(i, mid ? 0.8 + Math.sin(i * 1.7) * 1.2 : -4.5); col.push(1, 1, 1, top ? 0 : mid ? 0.6 : 1); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4)); g.deleteAttribute('uv');
    const m = new THREE.Mesh(g.translate(0, 4.6, 0), mistMat); m.renderOrder = 1; group.add(m);
  }

  // Fireflies
  const FLIES = 46, flyHome = [], flyPos = new Float32Array(FLIES * 3), flyCol = new Float32Array(FLIES * 3);
  for (let i = 0; i < FLIES; i++) { const a = rand() * TAU, r = 3 + rand() * 13, x = Math.cos(a) * r, z = Math.sin(a) * r; flyHome.push([x, Math.max(heightAt(x, z), WATER) + 0.6 + rand() * 2.4, z, rand() * 9, 0.4 + rand() * 0.6]); }
  const flyGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(flyPos, 3)).setAttribute('color', new THREE.BufferAttribute(flyCol, 3));
  const flyMat = new THREE.PointsMaterial({ map: dot, vertexColors: true, size: 0.62, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const flies = new THREE.Points(flyGeo, flyMat); flies.frustumCulled = false; flies.visible = false; group.add(flies);

  // ---------------------------------------------------------- falling leaves: one instanced mesh, always some in the air
  const AIR = 34, LEAVES = 130, leafMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const leafGeo = tris([0, 0, 1.5, 0.75, 0.22, 0.1, 0, 0, -1.2, 0, 0, 1.5, 0, 0, -1.2, -0.75, 0.22, 0.1], Array(18).fill(1));
  const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, LEAVES);
  leafMesh.frustumCulled = false; group.add(leafMesh);
  const LEAF = ['crimson', 'orange', 'gold', 'amber'].flatMap((p) => PAL[p].slice(0, 2)).map(C);
  const fall = Array.from({ length: LEAVES }, (_, i) => { leafMesh.setColorAt(i, LEAF[i % LEAF.length]); return { live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, a: 0, s: 0.12, ph: i, down: 0, air: i < AIR }; });
  const DROP = trees.filter((t) => !/pine/.test(t.name));
  function fromTree(l, high) { const t = DROP[Math.floor(Math.random() * DROP.length)], a = Math.random() * TAU, r = Math.random() * t.h * 0.36; Object.assign(l, { live: true, x: t.x + Math.cos(a) * r, z: t.z + Math.sin(a) * r, y: t.y + t.h * (high ? 0.45 + Math.random() * 0.2 : Math.random() * 0.6), vx: 0, vy: 0, vz: 0, down: 0, s: 0.11 + Math.random() * 0.06 }); }
  let nextLeaf = AIR;
  function toss(n, x, y, z, wide, up) { for (let i = 0; i < n; i++) { const l = fall[nextLeaf]; nextLeaf = nextLeaf + 1 >= LEAVES ? AIR : nextLeaf + 1; const a = Math.random() * TAU, r = Math.random() * wide; Object.assign(l, { live: true, x: x + Math.cos(a) * r, y: y + (Math.random() - 0.5) * wide * 0.6, z: z + Math.sin(a) * r, vx: Math.cos(a) * (0.5 + up * 0.25), vy: up * (0.5 + Math.random() * 0.6), vz: Math.sin(a) * (0.5 + up * 0.25), down: 0, s: 0.12 + Math.random() * 0.07 }); } }
  for (let i = 0; i < AIR; i++) fromTree(fall[i], false);
  function stepLeaves(dt, t) {
    fall.forEach((l, i) => {
      if (l.live && !l.down) {
        const f = Math.exp(-dt * 1.6), sway = Math.sin(t * 2.1 + l.ph * 1.7);
        l.vx *= f; l.vz *= f; l.vy = l.vy * f - dt * 1.5;
        l.x += (l.vx + sway * 0.55 + 0.18) * dt; l.z += (l.vz + Math.cos(t * 1.7 + l.ph) * 0.45) * dt; l.y += l.vy * dt;
        l.a += dt * 2.2;
        if (l.y < 3.2) { const floor = Math.max(heightAt(l.x, l.z), WATER) + 0.06; if (l.y < floor) { l.y = floor; l.down = 0.001; } }
      } else if (l.live) { l.down += dt; if (l.down > 3) { if (l.air) fromTree(l, true); else l.live = false; } }
      o3.position.set(l.x, l.y, l.z);
      if (l.down) o3.rotation.set(0, l.ph, 0); else o3.rotation.set(Math.sin(l.a + l.ph) * 0.9, l.ph + l.a * 0.6, Math.cos(l.a * 1.3 + l.ph) * 0.9);
      o3.scale.setScalar(l.live ? Math.max(l.s * smoothstep(3, 2.2, l.down), TINY) : TINY);
      o3.updateMatrix(); leafMesh.setMatrixAt(i, o3.matrix);
    });
    leafMesh.instanceMatrix.needsUpdate = true;
  }

  // Rings on the water
  const rings = [0, 1, 2].map(() => { const m = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#dff4f4', transparent: true, depthWrite: false, side: THREE.DoubleSide })); m.visible = false; m.userData.age = 9; group.add(m); return m; });
  let nextRing = 0;
  const ripple = (x, z) => { const m = rings[nextRing++ % 3]; m.position.set(x, WATER + 0.07, z); m.userData.age = 0; };

  // ---------------------------------------------------------- effects
  const fx = makeParticles(group, 220);
  const sched = makeScheduler();
  const GLOW = ['#aef7e0', '#fff3b0', '#7de8d0', '#ffffff'], SPARK = ['#ffb03a', '#ffd86a', '#ff7a24'];
  const splash = (x, z, n = 14) => { fx.emit(n, x, WATER + 0.1, z, { color: ['#ffffff', '#cfeef2', '#9fd6de'], speed: 1.5, up: 3.6, size: 0.08, life: 0.7 }); ripple(x, z); audio.play('plip', { x, y: WATER, z }); };
  const twinkle = (x, y, z, n = 14, s = 2.2) => fx.emit(n, x, y, z, { color: GLOW, speed: s, size: 0.06, life: 1.1, g: -0.4, drag: 1, sphere: true });
  const turnTo = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
  const state = { flare: 0, glow: 0, lamps: 0, cosy: 0, rush: 0 };

  // Send an animal along a loop of points on the ground, hopping, and settle it back exactly where it was
  function trip(key, o, pts, secs, hops, high, { each, tilt = 0.25, start } = {}) {
    if (sched.has(key)) return false;
    const u = o.userData, line = curve2([[u.x, u.z], ...pts, [u.x, u.z]]);
    line.arcLengthDivisions = 120;
    if (start) start();
    return sched.play(key, secs, (k, t) => {
      const e = smoothstep(0, 1, k) * 0.35 + clamp01((k - 0.06) / 0.88) * 0.65, on = smoothstep(0, 0.07, k) * smoothstep(1, 0.93, k), s = Math.sin(e * hops * Math.PI);
      line.getPointAt(clamp01(e), v1); line.getTangentAt(clamp01(e), v2);
      o.position.set(v1.x, heightAt(v1.x, v1.z) * on + u.y * (1 - on) + Math.abs(s) * high * on, v1.z);
      const way = Math.atan2(v2.x, v2.z);
      o.rotation.y = k < 0.5 ? turnTo(u.ry, way, smoothstep(0, 0.07, k)) : turnTo(u.ry, way, smoothstep(1, 0.93, k));
      o.rotation.x = -Math.cos(e * hops * Math.PI) * Math.sign(s || 1) * tilt * on;
      if (each) each(k, t, on, s);
    }, () => { o.position.set(u.x, u.y, u.z); o.rotation.set(0, u.ry, 0); if (each) each(1, secs, 0, 0); });
  }
  const jump = (key, o, h = 0.5, n = 2, secs = 1.1) => sched.play(key, secs, (k) => { o.position.y = o.userData.y + Math.abs(Math.sin(k * Math.PI * n)) * h * (1 - k * 0.35); }, () => { o.position.y = o.userData.y; });

  // ---------------------------------------------------------- what taps do
  function shakeTree(t) {
    t.shake = t === oak ? 0.05 : 0.12;
    audio.play('rustle', { x: t.x, y: 4, z: t.z }, 1, t === oak ? 0.8 : 1);
    if (/pine/.test(t.name)) { fx.emit(5, t.x, t.y + t.h * 0.6, t.z, { color: ['#8a5a30', '#6d4526'], speed: 1.6, up: 1, size: 0.15, life: 1.3, g: 7, jitter: 1.4 }); audio.play('knock', { x: t.x, z: t.z }, 0.5); } else toss(t === oak ? 40 : 24, t.x, t.y + t.h * 0.66, t.z, t.h * 0.34, 0.6);
    if (t.name === 'tree2' || t === oak) fx.emit(5, t.x, t.y + t.h * 0.5, t.z, { color: ['#9a6428', '#7a4b1c'], speed: 1.6, size: 0.12, life: 1.4, g: 8, jitter: 3 }); // acorns
  }
  const herd = () => [['stag', stag, 0.7], ['fox', fox, 0.6], ['rabbit0', rabbits[0], 0.8], ['rabbit1', rabbits[1], 0.8], ['hedgehog', hedgehog, 0.35], ['badger', badger, 0.35], ['squirrel', squirrel, 0.6]];
  function campfire() { // the big moment: the fire roars, sparks wind up into the sky and everyone jumps for joy
    if (sched.has('campfire')) return;
    audio.play('fr_roar', fire.position); audio.play('crackle', fire.position); audio.play('fr_magic', null, 0.7);
    let n = 0, m = 0;
    sched.play('campfire', 5.4, (k, t) => {
      state.flare = smoothstep(0, 0.08, k) * smoothstep(1, 0.6, k);
      while (n < t * 34 && k < 0.8) { const a = n * 0.55, q = (n % 60) / 60, r = 0.35 + q * 1.5; n++; fx.emit(1, FIRE.x + Math.cos(a) * r, fire.position.y + 0.8 + q * 5.5, FIRE.z + Math.sin(a) * r, { color: SPARK, speed: 0.4, up: 1.8, size: 0.075, life: 1.5, g: -0.8, drag: 0.5 }); }
      while (m < 7 && t > 0.9 + m * 0.32) { const [key, o, h] = herd()[m++]; jump(key, o, h, 3, 1.5); }
    }, () => { state.flare = 0; });
  }
  function fairyRing() {
    if (sched.has('mushrooms0')) return;
    audio.play('fr_fairy', mush0.position); audio.play('spores', mush0.position, 0.6);
    let n = 0;
    sched.play('mushrooms0', 5, (k, t) => {
      state.glow = Math.max(state.glow, smoothstep(0, 0.12, k) * smoothstep(1, 0.75, k));
      mush0.scale.set(1, 1 + Math.sin(t * 9) * 0.16 * (1 - k), 1);
      while (n < t * 26 && k < 0.86) { const a = n * 0.31, f = n % 3, r = RING.r * (1 - f * 0.28 * Math.sin(k * Math.PI)); n++; fx.emit(1, RING.x + Math.cos(a + f * 2.1) * r, ringY + 0.7 + f * 0.75 + k * 1.6, RING.z + Math.sin(a + f * 2.1) * r, { color: GLOW, speed: 0.12, up: 0.35, size: 0.08, life: 1, g: -0.3 }); }
    }, () => { mush0.scale.setScalar(1); state.glow = 0; twinkle(RING.x, ringY + 2.2, RING.z, 26, 3.4); });
  }
  function bigCaps() {
    if (sched.has('mushrooms1')) return;
    audio.play('fr_boing', mush1.position); audio.play('spores', mush1.position);
    fx.emit(22, M1[0], mush1.position.y + 1.1, M1[1], { color: ['#ffeec2', '#aef7e0', '#ffd9a0'], speed: 0.8, up: 1.8, size: 0.07, life: 1.7, g: 0.4, drag: 1, jitter: 0.8 });
    sched.play('mushrooms1', 1.5, (k) => { const s = 1 - Math.sin(k * TAU * 2.5) * 0.3 * (1 - k); mush1.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s)); state.glow = Math.max(state.glow, Math.sin(k * Math.PI) * 0.7); }, () => { mush1.scale.setScalar(1); state.glow = 0; });
  }
  function runStag() {
    const u = stag.userData;
    if (!trip('stag', stag, [[1.6, -0.4], [-1.2, 1.0], [-2.6, -2.0], [-4.2, -6.4], [-1.4, -9.2], [2.6, -7.4], [6.2, -3.0]], 6.2, 11, 0.95, {
      tilt: 0.2, each: (k, t, on, s) => { u.legs[0].rotation.x = -s * 0.75 * on; u.legs[1].rotation.x = s * 0.75 * on; u.head.rotation.x = -0.12 * on; },
    })) return;
    audio.play('fr_stag', stag.position); audio.play('hoof', stag.position);
    toss(8, stag.position.x, stag.position.y + 0.2, stag.position.z, 0.8, 1.6);
  }
  function foxPounce() { // creep, spring, vanish into the leaf pile, burst out and trot home
    if (sched.has('fox') || sched.has('fr_leaves')) return;
    audio.play('fr_yip', fox.position);
    const u = fox.userData, px = PILE.x - 0.1, pz = PILE.z, py = heightAt(px, pz), tail = u.tail;
    let hit = 0;
    sched.play('fox', 4.4, (k, t) => {
      const j = clamp01((k - 0.12) / 0.16), back = smoothstep(0.55, 0.92, k), mv = j - back;
      fox.position.set(lerp(u.x, px, mv), lerp(u.y, py, mv) + Math.sin(j * Math.PI) * 1.9 * (k < 0.3 ? 1 : 0) - smoothstep(0.26, 0.31, k) * 0.75 * smoothstep(0.52, 0.46, k) + Math.abs(Math.sin(back * Math.PI * 4)) * 0.2, lerp(u.z, pz, mv));
      fox.rotation.x = k < 0.12 ? Math.sin(k / 0.12 * Math.PI) * 0.18 : k < 0.3 ? lerp(-0.7, 0.9, j) : 0.9 * smoothstep(0.52, 0.42, k);
      fox.rotation.y = turnTo(u.ry, u.ry + Math.PI, smoothstep(0.5, 0.57, k)); if (k > 0.88) fox.rotation.y = lerp(u.ry + Math.PI, u.ry + TAU, smoothstep(0.88, 0.98, k));
      tail.rotation.y = Math.sin(t * (k > 0.3 && k < 0.5 ? 22 : 9)) * 0.6 * smoothstep(1, 0.9, k);
      if (!hit && k > 0.28) { hit = 1; toss(34, px, py + 0.7, pz, 0.9, 4.2); audio.play('fr_leafy', pile.position); }
      if (hit === 1 && k > 0.47) { hit = 2; toss(16, px, py + 0.7, pz, 0.7, 3); audio.play('rustle', pile.position, 0.8); }
      const sq = k > 0.28 ? Math.sin((k - 0.28) * 60) * 0.14 * Math.exp(-(k - 0.28) * 14) : 0; pile.scale.set(1 + sq, 1 - sq * 1.4, 1 + sq);
    }, () => { fox.position.set(u.x, u.y, u.z); fox.rotation.set(0, u.ry, 0); tail.rotation.y = 0; pile.scale.setScalar(1); });
  }
  function kickLeaves() {
    if (!sched.play('fr_leaves', 1.6, (k) => { const s = 1 - Math.sin(k * TAU * 2) * 0.16 * (1 - k); pile.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s)); }, () => pile.scale.setScalar(1))) return;
    audio.play('fr_leafy', pile.position); toss(46, PILE.x, pile.position.y + 0.7, PILE.z, 1.1, 5);
  }
  function runSquirrel() { // down the stump, round and up the oak, drop an acorn, and back again
    if (sched.has('squirrel')) return;
    audio.play('fr_chatter', squirrel.position);
    const u = squirrel.userData; let dropped = false;
    const spot = (q, out) => { // q 0..1 dash to the trunk, 1..2 spiral up
      const a0 = Math.atan2(u.z - OAK.z, u.x - OAK.x);
      if (q < 1) { const R = lerp(Math.hypot(u.x - OAK.x, u.z - OAK.z), 1.25, q); out.set(OAK.x + Math.cos(a0) * R, lerp(u.y, oakY + 0.5, smoothstep(0, 0.4, q)) + Math.abs(Math.sin(q * 9)) * 0.3 * (1 - q), OAK.z + Math.sin(a0) * R); } else { const a = a0 - (q - 1) * 4.6, R = lerp(1.2, 0.98, q - 1); out.set(OAK.x + Math.cos(a) * R, oakY + 0.5 + (q - 1) * 4.6, OAK.z + Math.sin(a) * R); }
      return out;
    };
    sched.play('squirrel', 5.2, (k, t) => {
      const up = smoothstep(0.02, 0.44, k) * 2, down = smoothstep(0.56, 0.98, k) * 2, q = up - down;
      spot(q, v1); spot(q + (k < 0.5 ? 0.03 : -0.03), v2);
      squirrel.position.copy(v1); v2.sub(v1);
      const flat = Math.hypot(v2.x, v2.z), climb = smoothstep(0.9, 1.1, q), on = smoothstep(0, 0.04, k) * smoothstep(1, 0.96, k);
      squirrel.rotation.y = turnTo(u.ry, Math.atan2(v2.x, v2.z), flat > 1e-5 ? on : 0); squirrel.rotation.x = (k < 0.5 ? -1 : 1) * climb * 0.95; squirrel.rotation.z = Math.sin(t * 24) * 0.06 * on;
      if (!dropped && k > 0.5) { dropped = true; fx.emit(6, v1.x + 0.5, v1.y, v1.z + 0.5, { color: ['#9a6428', '#7a4b1c'], speed: 1.4, up: 1.5, size: 0.12, life: 1.3, g: 9 }); toss(10, v1.x, v1.y + 1, v1.z, 1, 1); audio.play('knock', v1, 0.7, 1.2); }
    }, () => { squirrel.position.set(u.x, u.y, u.z); squirrel.rotation.set(0, u.ry, 0); });
  }
  function rollHedgehog() {
    const body = hedgehog.userData.body;
    if (!trip('hedgehog', hedgehog, [[-4.6, 11.8], [-3.2, 12.6], [-2.4, 11.0], [-3.4, 9.4], [-4.9, 9.4]], 4.6, 1, 0, { tilt: 0, each: (k, t, on) => {
      const roll = smoothstep(0.1, 0.88, k); // tuck in, roll like a ball, uncurl
      body.rotation.x = roll * TAU * 5; body.position.y = 0.36 - Math.cos(roll * TAU * 5) * 0.36; body.position.z = -Math.sin(roll * TAU * 5) * 0.36 * on;
      const s = 1 - 0.12 * on; body.scale.set(1, 1, s); if (!on) { body.rotation.x = 0; body.position.set(0, 0, 0); body.scale.setScalar(1); }
    } })) return;
    audio.play('fr_snuffle', hedgehog.position); toss(8, HOG.x, hedgehog.position.y + 0.2, HOG.z, 0.6, 1.4);
  }
  function hopRabbits() { // down one hole, up out of the other, and home
    if (sched.has('rabbit0') || sched.has('rabbit1')) return;
    audio.play('fr_hop', rabbits[0].position);
    rabbits.forEach((o, i) => {
      const u = o.userData, A = HOLES[i ? 0 : 1], B = HOLES[i ? 1 : 0], mouth = ([x, z, ry]) => [x + Math.sin(ry) * 0.75, z + Math.cos(ry) * 0.75], a = mouth(A), b = mouth(B); let puffed = false;
      sched.play('rabbit' + i, 4.2 + i * 0.4, (k) => {
        const go = clamp01(k / 0.36), home = clamp01((k - 0.52) / 0.46), under = k > 0.36 && k < 0.52, f = k < 0.45 ? go : 1 - home, m = k < 0.45 ? a : b, n = 4;
        const x = lerp(u.x, m[0], f), z = lerp(u.z, m[1], f), s = smoothstep(0, 0.12, 1 - f) * 0.999 + 0.001;
        o.position.set(x, heightAt(x, z) + Math.abs(Math.sin(f * Math.PI * n)) * 0.55, z);
        const way = Math.atan2(m[0] - u.x, m[1] - u.z) + (k < 0.45 ? 0 : Math.PI);
        o.rotation.y = k < 0.45 ? turnTo(u.ry, way, smoothstep(0, 0.06, k)) : turnTo(u.ry, way, smoothstep(1, 0.93, k));
        o.scale.setScalar(under ? TINY : 1.2 * s);
        if (!puffed && k > 0.35) { puffed = true; fx.emit(8, a[0], heightAt(...a) + 0.2, a[1], { color: ['#a07c50', '#8a6842'], speed: 1.2, up: 2, size: 0.08, life: 0.6 }); }
      }, () => { o.position.set(u.x, u.y, u.z); o.rotation.set(0, u.ry, 0); o.scale.setScalar(1.2); });
    });
  }
  function digBadger() { // turns to the sett and digs, earth flying, then shuffles back
    const u = badger.userData; let n = 0;
    if (!sched.play('badger', 4, (k, t) => {
      const e = smoothstep(0, 0.16, k) * smoothstep(1, 0.84, k), dig = smoothstep(0.16, 0.24, k) * smoothstep(0.8, 0.72, k), dx = SETT.x + 0.8 - u.x, dz = SETT.z + 1.2 - u.z;
      badger.position.set(u.x + dx * 0.55 * e, u.y + Math.abs(Math.sin(t * 9)) * 0.06 * e, u.z + dz * 0.55 * e);
      badger.rotation.set(dig * (0.3 + Math.sin(t * 20) * 0.08), turnTo(u.ry, Math.atan2(dx, dz), e), Math.sin(t * 9) * 0.07 * e);
      while (dig > 0.6 && n < (t - 0.8) * 16) { n++; fx.emit(2, badger.position.x + 0.4, u.y + 0.35, badger.position.z + 0.5, { color: ['#7d5a36', '#9a7448', '#5f4328'], speed: 1.5, up: 4, size: 0.1, life: 0.8 }); }
    }, () => { badger.position.set(u.x, u.y, u.z); badger.rotation.set(0, u.ry, 0); })) return;
    audio.play('fr_dig', badger.position);
  }
  const owlPath = new THREE.CatmullRomCurve3([owlAt.toArray(), [-7.6, 4.6, 1.4], [-3.5, 6.6, 6.4], [3.5, 7.0, 8.5], [8.6, 6.8, 3.4], [7.6, 7.4, -4.6], [2.0, 6.6, 0.8], [-5.0, 5.6, 1.6]].map((p) => (Array.isArray(p) ? new THREE.Vector3(...p) : p)), true, 'centripetal');
  function flyOwl() {
    if (sched.has('owl')) return;
    audio.play('fr_hoot', owl.position); audio.play('fr_flap', owl.position, 0.6);
    const { head, wings } = owl.userData;
    sched.play('owl', 8, (k, t) => {
      const f = smoothstep(0, 1, clamp01((k - 0.09) / 0.88)), e = smoothstep(0.08, 0.14, k) * smoothstep(1, 0.95, k), u = f % 1;
      owlPath.getPointAt(u, v1); owlPath.getTangentAt(u, v2);
      owl.position.copy(v1); owl.position.y += Math.sin(t * 9) * 0.07 * e;
      const way = Math.atan2(v2.x, v2.z); owlPath.getTangentAt((u + 0.02) % 1, v1);
      const bank = Math.atan2(Math.sin(Math.atan2(v1.x, v1.z) - way), Math.cos(Math.atan2(v1.x, v1.z) - way));
      owl.rotation.set(e * 0.75, turnTo(SNAG.ry, way, e), -bank * 3 * e);
      head.rotation.set(-e * 0.7, k < 0.09 ? Math.sin(k / 0.09 * TAU) * 0.9 : 0, 0);
      wings.forEach((w, i) => { w.visible = e > 0.02; w.scale.setScalar(Math.max(e, TINY)); w.rotation.z = (i ? 1 : -1) * Math.sin(t * 11) * 0.62; });
    }, () => { owl.position.copy(owlAt); owl.rotation.set(0, SNAG.ry, 0); head.rotation.set(0, 0, 0); wings.forEach((w) => { w.visible = false; w.rotation.z = 0; }); });
  }
  function diveDucks() {
    if (sched.has('ducks')) return;
    audio.play('fr_quack', ducks[0].position);
    ducks.forEach((d) => splash(d.position.x, d.position.z, 9));
    sched.play('ducks', 2.6, (k) => { duckHead.dive = smoothstep(0, 0.16, k) * smoothstep(1, 0.8, k); }, () => { duckHead.dive = 0; ducks.forEach((d) => ripple(d.position.x, d.position.z)); });
  }
  function leapFrog() { // over to the far lily pad with a splash between, and back again
    if (sched.has('pond')) return;
    audio.play('ribbit', frog.position);
    let n = 0;
    sched.play('pond', 3.4, (k) => {
      const out = clamp01(k / 0.38), back = clamp01((k - 0.6) / 0.38), f = smoothstep(0, 1, out) - smoothstep(0, 1, back), arc = Math.sin((k < 0.5 ? out : back) * Math.PI);
      frog.position.set(lerp(FROG.x, FROG2.x, f), FROG.y + arc * 1.7, lerp(FROG.z, FROG2.z, f));
      const way = Math.atan2(FROG2.x - FROG.x, FROG2.z - FROG.z);
      frog.rotation.y = k < 0.5 ? turnTo(0.5, way, smoothstep(0, 0.06, k)) : k < 0.94 ? way + Math.PI * smoothstep(0.5, 0.58, k) : turnTo(0.5, way + Math.PI, smoothstep(1, 0.94, k));
      frog.rotation.x = -Math.cos((k < 0.5 ? out : back) * Math.PI) * 0.5 * (arc > 0.01 ? 1 : 0);
      if (n < 1 && k > 0.37) { n = 1; splash(FROG2.x, FROG2.z, 12); } if (n < 2 && k > 0.96) { n = 2; splash(FROG.x, FROG.z, 12); }
    }, () => { frog.position.set(FROG.x, FROG.y, FROG.z); frog.rotation.set(0, 0.5, 0); });
  }
  function streamRush() {
    if (!sched.play('stream', 3, (k) => {
      state.rush = Math.sin(k * Math.PI);
      if (Math.random() < 0.7) { const f = FALLS[Math.floor(Math.random() * 4)]; fx.emit(2, f.x + f.dx * 0.5, f.end + 0.1, f.z + f.dz * 0.5, { color: ['#ffffff', '#cfeef2'], speed: 0.9, up: 2.4, size: 0.07, life: 0.6, jitter: 1 }); }
    }, () => { state.rush = 0; })) return;
    audio.play('fr_gurgle', { x: 9, y: 1, z: -3 });
  }
  function robin(b) {
    b.userData.shake = 0.16; audio.play('tweet', b.position); audio.play('rustle', b.position, 0.6);
    toss(10, b.position.x, b.position.y + 0.9, b.position.z, 0.8, 1.6);
    const { x, y, z } = b.position, a0 = Math.atan2(-z, -x);
    bird.visible = true;
    if (!sched.play('bird', 4.4, (k, t) => { // up, round over the clearing and away
      const a = a0 + k * 4.2, r = 2 + k * 11, X = x + Math.cos(a) * r - Math.cos(a0) * 2, Z = z + Math.sin(a) * r - Math.sin(a0) * 2;
      const dx = Math.cos(a) * 11 - Math.sin(a) * 4.2 * r, dz = Math.sin(a) * 11 + Math.cos(a) * 4.2 * r;
      bird.position.set(X, y + 0.8 + k * 8.5 + Math.sin(t * 5) * 0.2, Z); bird.rotation.set(-0.35, Math.atan2(dx, dz), -0.35);
      birdWings.forEach((w, i) => { w.rotation.z = (i ? 1 : -1) * Math.sin(t * 30) * 0.95; });
      bird.scale.setScalar(Math.max(1.35 * smoothstep(0, 0.06, k) * smoothstep(1, 0.88, k), TINY));
    }, () => { bird.visible = false; })) return;
  }
  function knockLog() {
    if (sched.has('log')) return;
    audio.play('knock', log.position); audio.play('fr_squeak', log.position);
    mouse.visible = true;
    const a = onLog(2.0, 0), b = onLog(3.0, 1.5), c = onLog(0, 2.3), d = onLog(-3.0, 1.4), e = onLog(-2.0, 0), line = curve2([a, b, c, d, e]);
    sched.play('log', 3.4, (k, t) => { // a mouse shoots out of one end and round into the other
      const f = clamp01((k - 0.08) / 0.84); line.getPointAt(f, v1); line.getTangentAt(f, v2);
      mouse.position.set(v1.x, heightAt(v1.x, v1.z) + Math.abs(Math.sin(t * 16)) * 0.1, v1.z); mouse.rotation.y = Math.atan2(v2.x, v2.z);
      mouse.scale.setScalar(Math.max(1.35 * smoothstep(0, 0.07, f) * smoothstep(1, 0.93, f), TINY));
      log.rotation.x = Math.sin(t * 13) * 0.07 * Math.max(0, 1 - k * 3);
    }, () => { mouse.visible = false; log.rotation.x = 0; });
  }
  function wakeStone() {
    if (sched.has('rock')) return;
    audio.play('fr_rune', stone.position); audio.play('knock', stone.position, 0.8, 0.6);
    const rune = stone.userData.rune; rune.visible = true; let n = 0;
    sched.play('rock', 4, (k, t) => {
      runeMat.opacity = smoothstep(0, 0.15, k) * smoothstep(1, 0.7, k) * (0.8 + 0.2 * Math.sin(t * 9));
      stone.rotation.z = Math.sin(t * 22) * 0.02 * Math.max(0, 1 - k * 4);
      while (n < t * 9 && k < 0.8) { n++; wp.set(Math.sin(n * 2.4) * 0.8, 0.4 + (n % 7) * 0.32, 0.6).applyMatrix4(stone.matrixWorld); fx.emit(1, wp.x, wp.y, wp.z, { color: GLOW, speed: 0.2, up: 0.8, size: 0.07, life: 1.3, g: -0.3 }); }
    }, () => { rune.visible = false; runeMat.opacity = 0; stone.rotation.z = 0; });
  }
  function visitTreehouse() { // the bucket goes up, and the raccoon who lives there pops out to wave
    if (sched.has('treehouse')) return;
    const x0 = OAK.x + HUT.x - 0.45, z0 = OAK.z + HF, y0 = oakY + DECK, by = heightAt(OAK.x - 0.75, OAK.z + 2.35) + BUCKET_Y;
    audio.play('fr_door', { x: x0, y: y0, z: z0 }); raccoon.visible = true;
    sched.play('treehouse', 5, (k, t) => {
      const e = smoothstep(0.06, 0.18, k) * smoothstep(0.94, 0.82, k); state.cosy = e;
      raccoon.position.set(x0 - e * 0.25, y0 + Math.abs(Math.sin(t * 7)) * 0.14 * e, z0 + e * 0.62); raccoon.rotation.set(0, Math.sin(t * 5) * 0.2, Math.sin(t * 9) * 0.12); raccoon.scale.setScalar(Math.max(1.15 * smoothstep(0, 0.5, e), TINY));
      const l = smoothstep(0.1, 0.42, k) * smoothstep(0.96, 0.62, k); bucket.position.y = by + l * 3.1; bucket.scale.y = 1; bucket.rotation.z = Math.sin(t * 6) * 0.1 * Math.sin(k * Math.PI);
    }, () => { raccoon.visible = false; state.cosy = 0; bucket.position.y = by; bucket.rotation.z = 0; });
  }
  function pushSwing() {
    if (!sched.play('swing', 6, (k) => { swing.rotation.x = Math.sin(k * TAU * 2.6) * 0.62 * (1 - k) ** 1.2 * smoothstep(0, 0.06, k); }, () => { swing.rotation.x = 0; })) return;
    audio.play('fr_creak', swing.position); toss(6, swing.position.x, swing.position.y, swing.position.z, 1.2, 0.5);
  }
  function shakeTent() {
    if (sched.has('tent')) return;
    audio.play('fr_yawn', tent.position); bear.visible = true;
    sched.play('tent', 4.6, (k, t) => {
      const w = Math.max(0, 1 - k * 5), e = smoothstep(0.12, 0.28, k) * smoothstep(0.96, 0.8, k);
      tent.rotation.z = Math.sin(t * 26) * 0.035 * w; tent.scale.y = 1 + Math.sin(t * 19) * 0.03 * w;
      bear.position.set(0.1, Math.abs(Math.sin(t * 5)) * 0.06 * e, lerp(-0.6, 1.95, e)); bear.scale.setScalar(Math.max(smoothstep(0, 0.35, e), TINY)); bear.rotation.set(0, Math.sin(t * 2.2) * 0.35, Math.sin(t * 5) * 0.08);
    }, () => { tent.rotation.z = 0; tent.scale.y = 1; bear.visible = false; });
  }
  function flashLanterns(i) {
    const p = lampAt[i]; audio.play('fr_lamp', p); twinkle(p.x, p.y, p.z, 14, 1.6);
    sched.play('lanterns', 2.4, (k) => { state.lamps = hold(k, 0.15, 0.6); }, () => { state.lamps = 0; });
  }
  function startle(point) { // rooks lift from the far trees
    if (sched.has('flock')) return;
    const a = point ? Math.atan2(point.z, point.x) : 0, x = Math.cos(a) * 42, z = Math.sin(a) * 42, y = heightAt(x, z) + 9; flock.visible = true;
    audio.play('fr_caw', { x, y, z }); toss(24, x * 0.97, y, z * 0.97, 5, 1);
    sched.play('flock', 6, (k, t) => {
      for (let i = 0; i < FLOCK; i++) {
        const q = clamp01(k * 1.15 - i * 0.012), b = a + q * 0.95 + Math.sin(i * 5) * 0.06, r = 42 + Math.sin(i * 3) * 4 + q * 8;
        o3.position.set(Math.cos(b) * r, y + q * 15 + Math.sin(i * 9) * 2.4 * q + Math.sin(t * 3 + i) * 0.3, Math.sin(b) * r); o3.rotation.set(0, Math.atan2(-Math.sin(b), Math.cos(b)), 0);
        o3.scale.set(1.9, 1, 1.9).multiplyScalar(Math.max(smoothstep(0, 0.05, q) * smoothstep(1, 0.85, k), TINY)); o3.scale.x *= 0.45 + 0.55 * Math.abs(Math.cos(t * 9 + i * 1.3));
        o3.updateMatrix(); flock.setMatrixAt(i, o3.matrix);
      }
      flock.instanceMatrix.needsUpdate = true;
    }, () => { flock.visible = false; });
  }

  // ---------------------------------------------------------- taps: invisible proxies, cheap to test and easy to hit
  const items = [], proxies = [];
  function target(name, act, parent, geom, { small = false, x = 0, y = 0, z = 0 } = {}) {
    const m = new THREE.Mesh(geom, proxyMat);
    m.visible = false; m.position.set(x, y, z); parent.add(m); // the raycaster still sees it
    m.userData.item = { name, act, small, obj: m }; items.push(m.userData.item); proxies.push(m);
  }
  const B = (x, y, z) => new THREE.BoxGeometry(x, y, z), S = (r) => new THREE.IcosahedronGeometry(r, 1), T = (r, h) => new THREE.CylinderGeometry(r, r, h, 7);
  for (const t of trees) if (t !== oak) { target(t.name, () => shakeTree(t), group, S(t.h * (/pine/.test(t.name) ? 0.26 : 0.33)), { x: t.x, y: t.y + t.h * (/pine/.test(t.name) ? 0.5 : 0.68), z: t.z }); target(t.name, () => shakeTree(t), group, T(0.4, t.h * 0.6), { x: t.x, y: t.y + t.h * 0.3, z: t.z }); }
  for (const [x, y, z, s] of CROWN) target('fr_oak', () => shakeTree(oak), group, S(s * 0.92), { x: OAK.x + x, y: oakY + y, z: OAK.z + z });
  target('fr_oak', () => shakeTree(oak), group, T(1.0, 6), { x: OAK.x, y: oakY + 3, z: OAK.z });
  target('fr_treehouse', visitTreehouse, group, B(4.3, 3.0, 3.4), { x: OAK.x + 1.8, y: oakY + DECK + 1.35, z: OAK.z + 1.05 });
  target('fr_treehouse', visitTreehouse, group, B(1, DECK, 0.7), { x: OAK.x + 2.8, y: oakY + DECK / 2, z: OAK.z + 3.2 });
  target('fr_treehouse', visitTreehouse, bucket, S(0.42), { small: true, y: 0.05 });
  target('fr_swing', pushSwing, swing, B(1.1, 1.3, 0.9), { small: true, y: -4.5 });
  target('fr_swing', pushSwing, swing, B(0.9, 4, 0.3), { y: -2 });
  target('campfire', campfire, group, new THREE.ConeGeometry(1.25, 2.6, 7), { small: true, x: FIRE.x, y: fire.position.y + 1.1, z: FIRE.z });
  target('fr_tent', shakeTent, tent, new THREE.ConeGeometry(2.0, 2.6, 4).rotateY(Math.PI / 4).scale(1.1, 1, 1.35), { y: 1.25, z: -0.1 });
  target('fr_leaves', kickLeaves, group, S(1.15), { x: PILE.x, y: pile.position.y + 0.2, z: PILE.z });
  target('deer', runStag, stag, B(1.1, 2.4, 2.4), { small: true, y: 1.3, z: 0.1 }); target('deer', runStag, stag, B(1.5, 1.8, 1.2), { small: true, y: 3.3, z: 1.2 });
  target('fr_fox', foxPounce, fox, B(0.8, 1.5, 2.0), { small: true, y: 0.75 });
  target('fr_squirrel', runSquirrel, squirrel, B(0.7, 1.15, 0.9), { small: true, y: 0.5 });
  target('fr_hedgehog', rollHedgehog, hedgehog, B(1.0, 0.95, 1.4), { small: true, y: 0.45 });
  rabbits.forEach((o) => target('fr_rabbit', hopRabbits, o, B(0.8, 1.2, 1.0), { small: true, y: 0.6 }));
  target('fr_badger', digBadger, badger, B(1.0, 1.1, 2.0), { small: true, y: 0.55, z: 0.1 });
  target('fr_badger', digBadger, group, S(1.35), { x: SETT.x, y: heightAt(SETT.x, SETT.z) + 0.2, z: SETT.z });
  target('fr_owl', flyOwl, owl, B(1.0, 1.7, 0.9), { small: true, y: 0.75 });
  target('fr_owl', flyOwl, group, T(1.0, 5.6), { x: SNAG.x, y: heightAt(SNAG.x, SNAG.z) + 2.6, z: SNAG.z });
  ducks.forEach((d) => target('fr_ducks', diveDucks, d, B(0.95, 1.0, d === ducks[0] ? 1.4 : 3.2), { small: true, y: 0.35, z: d === ducks[0] ? 0 : -0.8 }));
  target('pond', leapFrog, frog, S(0.45), { small: true, y: 0.2 });
  target('pond', leapFrog, group, new THREE.CylinderGeometry(POND.r * 1.02, POND.r * 1.02, 0.1, 20), { x: POND.x, y: WATER + 0.02, z: POND.z });
  for (let i = 3; i < flow.length - 4; i += 4) target('fr_stream', streamRush, group, S(1.05), { x: flow[i].x, y: streamLevel(i / (flow.length - 1)) - 0.3, z: flow[i].z });
  target('mushrooms0', fairyRing, group, new THREE.CylinderGeometry(RING.r + 0.4, RING.r + 0.4, 0.8, 12), { small: true, x: RING.x, y: ringY + 0.4, z: RING.z });
  target('mushrooms1', bigCaps, group, B(1.9, 1.5, 1.5), { small: true, x: M1[0], y: mush1.position.y + 0.7, z: M1[1] + 0.2 });
  bushes.forEach((b) => target(b.userData.name, () => robin(b), group, S(1.25), { x: b.position.x, y: b.position.y + 0.6, z: b.position.z }));
  target('log', knockLog, log, B(3.6, 1.5, 1.3), { y: 0.65 });
  target('rock', wakeStone, stone, B(1.6, 2.7, 1.1), { small: true, y: 1.2 });
  lampAt.forEach((p, i) => { target('fr_lantern', () => flashLanterns(i), group, B(0.7, 1.0, 0.7), { small: true, x: p.x, y: p.y, z: p.z }); });
  target('fr_birds', startle, group, new THREE.CylinderGeometry(43, 43, 16, 24, 1, true), { y: 8 });

  const ray = new THREE.Raycaster(), onScreen = (v) => [(v.x + 1) / 2 * window.innerWidth, (1 - v.y) / 2 * window.innerHeight];
  function tap(px, py) {
    camera.updateMatrixWorld(); group.updateMatrixWorld();
    ray.setFromCamera({ x: (px / window.innerWidth) * 2 - 1, y: 1 - (py / window.innerHeight) * 2 }, camera);
    const hit = ray.intersectObjects(proxies, false).find((h) => h.object.userData.item.name !== 'fr_birds' || h.distance > 45), land = ray.intersectObject(ground, false)[0];
    let item = hit && hit.object.userData.item;
    if (land && hit && land.distance < hit.distance - 0.4) item = null;
    if (sunDisc.visible && (!item || item.name === 'fr_birds')) {
      sunDisc.getWorldPosition(wp).project(camera); const [x, y] = onScreen(wp);
      if (wp.z < 1 && Math.hypot(x - px, y - py) < 46) { ctx.touched(); cycleTime(); return 'sun'; }
    }
    if (!item || !item.small) { // forgive a near miss on anything small, more so on open ground
      let best = !item || item.name === 'fr_birds' || item.name === 'pond' ? 40 : 18;
      const wall = Math.min(hit ? hit.distance : 1e9, land ? land.distance : 1e9);
      for (const it of items) {
        if (!it.small) continue;
        it.obj.getWorldPosition(wp);
        if (wall < wp.distanceTo(camera.position) - 2.5) continue; // hidden behind something
        wp.project(camera);
        const [x, y] = onScreen(wp), d = Math.hypot(x - px, y - py);
        if (wp.z < 1 && d < best) { best = d; item = it; }
      }
    }
    if (item) { ctx.touched(); item.act(hit && hit.point); return item.name; }
    if (land && land.distance < 75) {
      ctx.touched(); toss(12, land.point.x, land.point.y + 0.2, land.point.z, 0.7, 2.6); audio.play('fr_leafy', land.point, 0.6);
      return 'ground';
    }
    return '';
  }

  // ---------------------------------------------------------- lifecycle
  const L = { lamp: 0, fire: 1, caps: 0, fly: 0, glass: C('#ffe2a0') };
  let stirring = true, smokeIn = 0, hootIn = 9, chirpIn = 5;
  const waterPos = water.geometry.attributes.position;
  return {
    group, presets: PRESETS,
    camera: { pos: [1.5, 11, 27.5], target: [0, 5, 0], minDistance: 17, maxDistance: 34, maxPolarAngle: 1.4 },
    fog: { near: PRESETS.day.fogN, far: PRESETS.day.fogF, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['birdsong', 'fr_brook', 'fr_embers'],
    joins: ['tree0', 'tree1', 'tree2', 'tree3', 'tree4', 'pine0', 'pine1', 'campfire', 'pond', 'mushrooms0', 'mushrooms1', 'deer', 'bush0', 'bush1', 'log', 'rock', 'sun', 'ground',
      'fr_oak', 'fr_treehouse', 'fr_swing', 'fr_owl', 'fr_tent', 'fr_fox', 'fr_squirrel', 'fr_hedgehog', 'fr_rabbit', 'fr_badger', 'fr_ducks', 'fr_stream', 'fr_lantern', 'fr_leaves', 'fr_birds'],

    onLighting(cur) {
      const n = cur.nums, c = cur.colors;
      propMat.color.copy(c.warm).multiplyScalar(n.gain); leafMat.color.copy(propMat.color); capMat.color.copy(propMat.color);
      waterMat.color.copy(c.water); waterMat.emissive.copy(c.sheen);
      foamMat.color.copy(c.foam);
      mistMat.color.copy(c.horizon); mistMat.opacity = n.mist;
      L.glass.copy(c.glass); L.lamp = n.lamp; L.fire = n.fire; L.caps = n.caps; L.fly = n.fly;
      if (scene.fog) { scene.fog.near = n.fogN; scene.fog.far = n.fogF; } // the wood closes in at sunset
    },
    onTime(name) { audio.setBeds(name === 'night' ? ['crickets', 'fr_brook', 'fr_embers'] : name === 'sunset' ? ['birdsong', 'fr_brook', 'fr_embers'] : ['birdsong', 'fr_brook']); },
    busy: () => sched.busy(),
    tap,
    debug: { cast, items, sched, stag, fox, squirrel, hedgehog, rabbits, badger, owl, ducks, frog, swing, bucket, tent, pile, log, stone, mush0, mush1, bear, raccoon, mouse, bird, flock, state, heightAt },

    update(dt, t) {
      sched.update(dt);
      // water
      for (const [i, x, z] of pondVerts) waterPos.setY(i, WATER + 0.035 * Math.sin(x * 1.3 + t * 1.2) + 0.03 * Math.sin(z * 1.6 - t * 1.5));
      waterPos.needsUpdate = true;
      pour(t); drift(t); swim(t);
      for (const m of rings) { const u = m.userData; if (u.age < 1.6) { u.age += dt; const k = clamp01(u.age / 1.6); m.visible = k < 1; m.scale.setScalar(0.2 + k * 1.5); m.material.opacity = 0.65 * (1 - k); } }

      // trees and bushes sway
      for (const r of trees) { r.shake *= Math.exp(-2.2 * dt); r.crown.rotation.z = Math.sin(t * 0.9 + r.phase) * (r === oak ? 0.006 : 0.016) + Math.sin(t * 19) * r.shake; r.crown.rotation.x = Math.cos(t * 0.75 + r.phase) * (r === oak ? 0.005 : 0.014) + Math.cos(t * 16) * r.shake * 0.7; }
      for (const b of bushes) { const u = b.userData; u.shake *= Math.exp(-3 * dt); b.rotation.z = Math.sin(t * 27) * u.shake; }
      stepLeaves(dt, t);

      // fire
      const f = state.flare, lick = 0.5 + 0.5 * Math.sin(t * 11);
      flames.scale.set(1 + f * 0.5, 0.95 + 0.12 * lick + f * 1.2, 1 + f * 0.5); flames.rotation.y = Math.sin(t * 2.1) * 0.3;
      const fp = flames.geometry.attributes.position;
      for (let i = 0; i < fp.count; i++) { const x = flameRest[i * 3], y = flameRest[i * 3 + 1], z = flameRest[i * 3 + 2]; fp.setXYZ(i, x + Math.sin(t * 9 - y * 5 + z * 6) * 0.13 * y, y * (0.9 + 0.22 * Math.sin(t * 12 + x * 9 + z * 7)), z + Math.cos(t * 8 - y * 4 + x * 6) * 0.13 * y); }
      fp.needsUpdate = true;
      const flick = 0.9 + 0.07 * Math.sin(t * 17) + 0.05 * Math.sin(t * 29 + 1);
      fireLight.intensity = L.fire * flick * (1 + f * 1.4);
      fireHalo.visible = L.lamp > 0.02 || f > 0.02; fireHalo.material.opacity = Math.min(1, (0.1 + L.lamp * 0.6) * flick + f * 0.4); fireHalo.scale.setScalar(4.6 + f * 4);
      if ((smokeIn -= dt) <= 0) { smokeIn = 0.3; fx.emit(1, FIRE.x, fire.position.y + 2.2, FIRE.z, { color: ['#b9b2aa', '#cfc8be'], speed: 0.15, up: 1.2, size: 0.13, life: 2, g: -0.3, drag: 0.3, jitter: 0.2 }); if (L.lamp > 0.2) fx.emit(1, FIRE.x, fire.position.y + 1, FIRE.z, { color: SPARK, speed: 0.4, up: 2, size: 0.05, life: 1.6, g: -0.5, drag: 0.3, jitter: 0.5 }); }

      // lamps, mushrooms, fireflies
      glassMat.color.copy(L.glass).multiplyScalar((0.97 + 0.03 * Math.sin(t * 7)) * (1 + 0.45 * state.lamps + 0.3 * state.cosy));
      const lamp = Math.min(1, L.lamp + 0.5 * state.lamps); poolMesh.visible = haloPts.visible = lamp > 0.02; poolMat.opacity = lamp * (0.96 + 0.04 * flick); haloMat.opacity = lamp * 0.8;
      capMat.emissiveIntensity = Math.min(1.1, L.caps * (0.75 + 0.25 * Math.sin(t * 1.4)) + state.glow * 0.7);
      flies.visible = L.fly > 0.03;
      if (flies.visible) {
        flyHome.forEach(([x, y, z, ph, sp], i) => {
          flyPos[i * 3] = x + Math.sin(t * sp + ph) * 1.3; flyPos[i * 3 + 1] = y + Math.sin(t * sp * 1.7 + ph * 2) * 0.5; flyPos[i * 3 + 2] = z + Math.cos(t * sp * 0.8 + ph) * 1.3;
          const b = L.fly * Math.max(0, Math.sin(t * 1.3 * sp + ph * 3)) ** 0.7; flyCol[i * 3] = 0.85 * b; flyCol[i * 3 + 1] = b; flyCol[i * 3 + 2] = 0.35 * b;
        });
        flyGeo.attributes.position.needsUpdate = true; flyGeo.attributes.color.needsUpdate = true;
      }

      // small signs of life
      if (!sched.has('stag')) { const h = stag.userData.head; h.rotation.y = Math.sin(t * 0.5) * 0.35; h.rotation.x = Math.sin(t * 0.33) * 0.08; }
      if (!sched.has('fox')) fox.userData.tail.rotation.y = Math.sin(t * 1.9) * 0.35;
      if (!sched.has('owl')) owl.userData.head.rotation.y = Math.sin(t * 0.45) * 1.1 * smoothstep(0.1, 0.6, Math.abs(Math.sin(t * 0.45)));
      if (!sched.has('swing')) swing.rotation.x = Math.sin(t * 1.1) * 0.03;
      if (sched.busy() || stirring) movePuppets();
      stirring = sched.busy();
      if (ctx.preset() === 'night') { if ((hootIn -= dt) <= 0) { hootIn = 16 + Math.random() * 16; audio.play('fr_hoot', owl.position, 0.5); } } else if ((chirpIn -= dt) <= 0) { chirpIn = 8 + Math.random() * 10; const a = Math.random() * TAU; audio.play('tweet', { x: Math.cos(a) * 16, y: 6, z: Math.sin(a) * 16 }, 0.4); }
      fx.step(dt);
    },

    dispose() {
      if (fogWas && scene.fog) [scene.fog.near, scene.fog.far] = fogWas;
      sched.active.clear(); fx.dispose();
      for (const m of [flecks, flock, leafMesh]) m.dispose();
      disposeObject(group);
      for (const m of [propMat, capMat, waterMat, foamMat, glassMat, flameMat, runeMat, proxyMat, poolMat, haloMat, mistMat, flyMat, leafMat]) m.dispose();
      dot.dispose();
    },
  };
}

// ------------------------------------------------------------------ sounds
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const chimeBar = (s, at, n, vol, dur = 1.1) => { s.tone({ at, dur, f: hz(n), vol, attack: 0.003 }); s.tone({ at, dur: dur * 0.4, f: hz(n) * 2.76, vol: vol * 0.25, attack: 0.001 }); };
const SOUNDS = {
  crackle: [1.4, 0.5, 0.1, (s) => { for (let i = 0; i < 10; i++) { const at = Math.random() * 1.2; s.noise({ at, dur: 0.03 + Math.random() * 0.05, f: 1600 + Math.random() * 2800, q: 1.2, vol: 0.5 * (1 - i / 14) }); } s.noise({ dur: 1.3, type: 'lowpass', f: 300, vol: 0.25, env: [[0.1, 0.8], [1.3, 0]] }); }],
  ribbit: [0.5, 0.5, 0.1, (s) => { s.tone({ dur: 0.13, type: 'sawtooth', f: [[0, 170], [0.11, 115]], low: 700, vol: 0.8 }); s.tone({ at: 0.18, dur: 0.15, type: 'sawtooth', f: [[0, 160], [0.13, 105]], low: 700, vol: 0.8 }); }],
  tweet: [0.6, 0.4, 0.12, (s) => [0, 0.14, 0.27, 0.38].forEach((at, i) => s.tone({ at, dur: 0.09, f: [[0, 2600 + i * 180], [0.07, 3500 + i * 150]], vol: 0.5 }))],
  spores: [0.5, 0.4, 0.1, (s) => s.noise({ dur: 0.45, type: 'highpass', f: [[0, 2400], [0.4, 4200]], vol: 0.6, attack: 0.06 })],
  hoof: [1.5, 0.5, 0.06, (s) => { for (let i = 0; i < 9; i++) { const at = i * 0.16 + (i % 2) * 0.03; s.tone({ at, dur: 0.09, f: [[0, 150], [0.07, 85]], vol: 0.7 }); s.noise({ at, dur: 0.06, f: 1100, vol: 0.3 }); } }],
  birdsong: [8, 0.11, 0, (s) => { for (let at = 0.3; at < 6.8; at += 0.9 + Math.random() * 1.1) { const base = 2500 + Math.random() * 1400; [0, 0.11, 0.21].forEach((o, i) => s.tone({ at: at + o, dur: 0.08, f: [[0, base], [0.07, base * (1.1 + i * 0.1)]], vol: 0.5 })); } }],
  fr_brook: [9, 0.1, 0, (s) => { s.noise({ dur: 9, f: 900, q: 0.6, vol: 0.4, env: [[0, 1], [9, 1]], flutter: [3, 0.2] }); s.noise({ dur: 9, type: 'lowpass', f: 380, vol: 0.4, env: [[0, 1], [9, 1]] }); for (let i = 0; i < 60; i++) { const f = 420 + Math.random() * 900; s.tone({ at: Math.random() * 8.7, dur: 0.1, f: [[0, f], [0.08, f * 1.5]], vol: 0.16 }); } }],
  fr_embers: [7, 0.09, 0, (s) => { s.noise({ dur: 7, type: 'lowpass', f: 260, vol: 0.5, env: [[0, 1], [7, 1]], flutter: [5, 0.3] }); for (let i = 0; i < 44; i++) s.noise({ at: Math.random() * 6.8, dur: 0.02 + Math.random() * 0.04, f: 1500 + Math.random() * 3000, q: 1.5, vol: 0.3 + Math.random() * 0.5, attack: 0.001 }); }],
  fr_roar: [3, 0.65, 0, (s) => { s.noise({ dur: 2.9, type: 'lowpass', f: [[0, 250], [0.4, 1300], [2.8, 300]], vol: 1, env: [[0.3, 1], [1.4, 0.6], [2.9, 0]], flutter: [11, 0.3] }); s.tone({ dur: 0.8, f: [[0, 70], [0.7, 130]], vol: 0.5 }); }],
  fr_magic: [4.6, 0.4, 0, (s) => [62, 66, 69, 74, 78, 81, 86, 81, 78, 85, 88, 90].forEach((n, i) => chimeBar(s, 0.4 + i * 0.26, n, 0.5, 1.3))],
  fr_fairy: [4.8, 0.5, 0, (s) => { [74, 78, 81, 86, 90, 86, 88, 93, 90, 86, 81, 86, 90, 98].forEach((n, i) => chimeBar(s, i * 0.24, n, 0.5, 1.2)); [62, 69, 67, 62].forEach((n, i) => s.tone({ at: i * 0.96, dur: 1.4, type: 'triangle', f: hz(n), vol: 0.22, attack: 0.1 })); }],
  fr_boing: [0.8, 0.5, 0.06, (s) => s.tone({ dur: 0.7, type: 'triangle', f: [[0, 130], [0.1, 380], [0.22, 190], [0.38, 290], [0.68, 160]], vib: [13, 18], vol: 0.9 })],
  fr_stag: [1.5, 0.5, 0.05, (s) => { s.tone({ dur: 1.1, type: 'sawtooth', f: [[0, 95], [0.3, 165], [1.0, 105]], low: 620, vib: [19, 9], vol: 0.8, env: [[0.12, 1], [0.8, 0.7], [1.1, 0]] }); s.noise({ dur: 1, f: 420, q: 1.2, vol: 0.3, attack: 0.15 }); }],
  fr_yip: [0.8, 0.5, 0.06, (s) => [0, 0.2, 0.42].forEach((at, i) => { s.tone({ at, dur: 0.14, type: 'sawtooth', f: [[0, 620], [0.05, 1050 + i * 90], [0.13, 560]], low: 2300, vol: 0.6 }); s.noise({ at, dur: 0.08, f: 1500, vol: 0.2 }); })],
  fr_leafy: [0.9, 0.55, 0.12, (s) => { for (let i = 0; i < 16; i++) s.noise({ at: Math.random() * 0.55, dur: 0.05 + Math.random() * 0.12, f: 2400 + Math.random() * 3600, q: 1, vol: 0.6, attack: 0.01 }); }],
  fr_chatter: [1.3, 0.42, 0.06, (s) => { for (let i = 0; i < 12; i++) s.tone({ at: i * 0.085 + (i > 6 ? 0.12 : 0), dur: 0.055, type: 'square', f: [[0, 1500 + (i % 3) * 240], [0.05, 950]], low: 3200, vol: 0.45 }); }],
  fr_snuffle: [1.7, 0.45, 0.06, (s) => { for (let i = 0; i < 7; i++) s.noise({ at: i * 0.13, dur: 0.09, f: i % 2 ? 900 : 1300, q: 2.5, vol: 0.8, attack: 0.02 }); s.noise({ at: 0.9, dur: 0.7, type: 'lowpass', f: 700, vol: 0.6, flutter: [12, 0.5], attack: 0.1 }); }],
  fr_hop: [1.4, 0.5, 0.05, (s) => { [0, 0.3, 0.6, 0.9].forEach((at, i) => { s.tone({ at, dur: 0.16, type: 'triangle', f: [[0, 240 + i * 45], [0.12, 480 + i * 60]], vol: 0.7 }); s.noise({ at: at + 0.18, dur: 0.06, f: 700, vol: 0.4 }); }); }],
  fr_dig: [3, 0.5, 0.04, (s) => { for (let i = 0; i < 13; i++) s.noise({ at: 0.55 + i * 0.16, dur: 0.12, f: i % 2 ? 1100 : 800, q: 0.9, vol: 0.7, attack: 0.02 }); [0, 0.24].forEach((at) => s.tone({ at, dur: 0.16, type: 'sawtooth', f: [[0, 210], [0.14, 130]], low: 650, vol: 0.6 })); }],
  fr_hoot: [2.2, 0.55, 0.03, (s) => [[0, 0.32], [0.55, 0.16], [0.78, 0.16], [1.05, 0.75]].forEach(([at, d]) => { s.tone({ at, dur: d, f: [[0, 335], [d * 0.4, 372], [d, 325]], vol: 0.9, env: [[0.05, 1], [d * 0.7, 0.8], [d, 0]], vib: [7, 4] }); s.noise({ at, dur: d, f: 370, q: 6, vol: 0.4, env: [[0.05, 1], [d, 0]] }); })],
  fr_flap: [1.6, 0.4, 0.05, (s) => { for (let i = 0; i < 7; i++) s.noise({ at: 0.3 + i * 0.18, dur: 0.15, type: 'lowpass', f: 650, vol: 0.8 * (1 - i / 9), attack: 0.05 }); }],
  fr_quack: [1.1, 0.5, 0.06, (s) => [0, 0.24, 0.45, 0.63].forEach((at, i) => s.tone({ at, dur: 0.17, type: 'sawtooth', f: [[0, 520 - i * 25], [0.15, 340]], low: 1900, vol: 0.7 * (1 - i * 0.15), env: [[0.02, 1], [0.11, 0.8], [0.17, 0]] }))],
  fr_gurgle: [3, 0.55, 0.03, (s) => { s.noise({ dur: 2.9, f: [[0, 700], [1.2, 1700], [2.8, 700]], q: 0.6, vol: 0.7, env: [[0.8, 1], [1.8, 0.8], [2.9, 0]] }); for (let i = 0; i < 34; i++) { const f = 300 + Math.random() * 800; s.tone({ at: Math.random() * 2.6, dur: 0.1, f: [[0, f], [0.09, f * 1.8]], vol: 0.35 }); } }],
  fr_squeak: [0.9, 0.4, 0.06, (s) => [0.1, 0.24, 0.5, 0.62].forEach((at, i) => s.tone({ at, dur: 0.08, f: [[0, 2700 + i * 160], [0.04, 3500], [0.08, 2600]], vol: 0.6 }))],
  fr_rune: [4, 0.5, 0, (s) => { [38, 45, 50, 57].forEach((n, i) => s.tone({ at: i * 0.15, dur: 3.4, type: 'triangle', f: hz(n), vol: 0.35, vib: [4, 1.2], env: [[0.5, 1], [2, 0.7], [3.3, 0]] })); [74, 81, 86, 93].forEach((n, i) => chimeBar(s, 0.5 + i * 0.4, n, 0.35, 1.8)); }],
  fr_door: [2.4, 0.5, 0, (s) => { s.tone({ dur: 0.5, type: 'sawtooth', f: [[0, 170], [0.25, 260], [0.48, 210]], low: 800, vib: [21, 22], vol: 0.35, attack: 0.05 }); for (let i = 0; i < 6; i++) s.tone({ at: 0.6 + i * 0.2, dur: 0.08, type: 'square', f: 720 + (i % 2) * 130, low: 1600, vol: 0.25 }); [[0.85, 700], [1.08, 900], [1.3, 760]].forEach(([at, f]) => s.tone({ at, dur: 0.17, type: 'triangle', f: [[0, f], [0.08, f * 1.35], [0.16, f]], vib: [24, 60], vol: 0.6 })); }],
  fr_creak: [3.2, 0.4, 0.05, (s) => [0, 1.05, 2.1].forEach((at, i) => { s.tone({ at, dur: 0.45, type: 'sawtooth', f: [[0, 190], [0.2, 290], [0.44, 230]], low: 900, vib: [27, 26], vol: 0.45 * (1 - i * 0.25), attack: 0.08 }); s.noise({ at: at + 0.35, dur: 0.6, f: [[0, 500], [0.3, 1200], [0.6, 500]], vol: 0.35, attack: 0.2 }); })],
  fr_yawn: [2.3, 0.6, 0.03, (s) => { s.noise({ dur: 0.4, type: 'highpass', f: 1500, vol: 0.4, flutter: [18, 0.6] }); s.tone({ at: 0.6, dur: 1.5, type: 'sawtooth', f: [[0, 120], [0.6, 215], [1.45, 95]], low: 640, vib: [5, 5], vol: 0.8, env: [[0.3, 0.8], [0.9, 1], [1.5, 0]] }); s.noise({ at: 0.6, dur: 1.4, f: 700, q: 1, vol: 0.25, attack: 0.4 }); }],
  fr_lamp: [1.3, 0.42, 0.02, (s) => [81, 85, 88, 93].forEach((n, i) => chimeBar(s, i * 0.1, n, 0.5, 0.8))],
  fr_caw: [2.4, 0.4, 0.06, (s) => { [[0, 620], [0.36, 560], [0.9, 680], [1.2, 600], [1.65, 540]].forEach(([at, f]) => { s.tone({ at, dur: 0.24, type: 'sawtooth', f: [[0, f * 0.8], [0.08, f], [0.23, f * 0.75]], low: 2100, vib: [48, 50], vol: 0.6 }); s.noise({ at, dur: 0.2, f: 1300, q: 1.2, vol: 0.3 }); }); for (let i = 0; i < 8; i++) s.noise({ at: 0.2 + i * 0.14, dur: 0.1, type: 'lowpass', f: 900, vol: 0.4, attack: 0.03 }); }],
};
