// A tropical jungle clearing. A waterfall drops off mossy rocks into a pool, a river winds away
// under a rope bridge, and a troop of monkeys lives in the two great trees. Tapping the monkey
// that swings from vine to vine sets off a romp through the whole troop.
//
// Built for a weak GPU: plants, rocks and ruins are merged; the troop is six instanced meshes
// (one per body part) however many monkeys there are; leaves are solid; taps test invisible
// proxies. Every animal's pose is worked out afresh each frame from the clock plus the progress
// of its own reaction (`P`), so when a reaction ends the animal is exactly back in its place.
//
// Extra preset keys: `water`, `fall` (colours), `warm`/`gain` (tint on plants and rocks),
// `fur`/`animal` (tint on animals), `glowI` (mushrooms), `night` (eyes and fireflies).
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh, flatMat, mergeGeometries,
  blob, box, tube, cone, makeParticles, makeScheduler, disposeObject, clamp01, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#2f93d6', horizon: '#d3efdc', el: 50, az: 58, sun: '#fff0c4', sunI: 2.55, disc: '#fff7d6',
    hemiSky: '#e2f6e4', hemiGround: '#7f9a55', hemiI: 1.3, stars: 0, glow: 0.35,
    water: '#2fb3a6', fall: '#ffffff', warm: '#ffffff', gain: 1, fur: '#ffffff', animal: 1.05, glowI: 0.75, night: 0,
  },
  sunset: {
    top: '#6a4f94', horizon: '#ffb35a', el: 24, discEl: 7.5, az: -61, sun: '#ffb055', sunI: 2.7, disc: '#fff0b0',
    hemiSky: '#ffd49a', hemiGround: '#9a8450', hemiI: 1.9, stars: 0.05, glow: 1.0,
    water: '#8fd0c0', fall: '#ffe6bd', warm: '#fff0d0', gain: 1.15, fur: '#fff4e4', animal: 1.4, glowI: 0.9, night: 0,
  },
  night: {
    top: '#04102c', horizon: '#17495c', el: 42, discEl: 8, az: -119, sun: '#a5d4ff', sunI: 1.4, disc: '#eef6ff',
    hemiSky: '#5a98c4', hemiGround: '#2a5e56', hemiI: 2.0, stars: 1, glow: 0.2,
    water: '#2f7f9a', fall: '#a9d8ee', warm: '#cfeeff', gain: 1.95, fur: '#ffdcb4', animal: 2.8, glowI: 1.25, night: 1,
  },
};

const DARK = '#241c1a', WHITE = '#fbf8ee', BANANA = '#ffd92e', BARK = '#8a6a4a', VINE = '#5d8a35';
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const Y = V(0, 1, 0), DOWN = V(0, -1, 0), X = V(1, 0, 0), Z = V(0, 0, 1);
const env = (k, a, b) => smoothstep(0, a, k) * (1 - smoothstep(b, 1, k)); // up by a, down from b, 0 at both ends

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(4711);
  const jit = (color, amt = 0.06) => jitter(typeof color === 'string' ? C(color) : color, amt, rand);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const wp = V(0, 0, 0), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), m4 = new THREE.Matrix4(), m5 = new THREE.Matrix4();

  // ---------------------------------------------------------- materials (our own, so we may tint them)
  const lam = (o) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const plantMat = lam(), animalMat = lam(), waterMat = lam({ side: THREE.FrontSide });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const templeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const eyeMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // ---------------------------------------------------------- geometry helpers
  const bit = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z); // 20 triangles
  const gem = (color, r, x, y, z) => prep(new THREE.OctahedronGeometry(r, 0), C(color)).translate(x, y, z); // 8 triangles
  const spun = (g, rx, ry, rz) => { if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz); return g; };
  const part = (...g) => mesh(mergeGeometries(g), animalMat);
  const wire = (pts, r, color, segs, sides = 4) => prep(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), segs, r, sides, false), C(color));
  // A rod between two points
  function rod(color, a, b, r0, r1, sides = 6) {
    const d = b.clone().sub(a), len = d.length();
    return prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, true), C(color)).translate(0, len / 2, 0)
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, d.normalize())).translate(a.x, a.y, a.z);
  }
  const solids = [], trims = [], glows = []; // static scenery: solids cast shadows, trims do not
  const bake = (geoms, obj) => { obj.updateMatrix(); for (const g of geoms) g.applyMatrix4(obj.matrix); return geoms; };

  // A solid leaf growing along +z: rises at `up` radians, then droops. Two-tone about its midrib.
  function leaf(len, w, color, up = 0.9, droop = 1.7, segs = 3, fold = 0.16) {
    const pos = [], col = [], a = jit(color, 0.08), b = a.clone().multiplyScalar(0.8), pts = [];
    let y = 0, z = 0;
    for (let i = 0; i <= segs; i++) {
      const f = i / segs, ww = i === segs ? 0 : w * (i ? Math.sin(Math.PI * Math.pow(0.12 + f * 0.88, 0.8)) : 0.18);
      pts.push([y, z, ww]);
      const an = up - droop * (f + 0.5 / segs); y += Math.sin(an) * len / segs; z += Math.cos(an) * len / segs;
    }
    for (let i = 0; i < segs; i++) for (const sd of [-1, 1]) {
      const [y0, z0, w0] = pts[i], [y1, z1, w1] = pts[i + 1], c = sd < 0 ? a : b, n = w1 ? 2 : 1;
      const A = [0, y0, z0], B = [sd * w0, y0 + w0 * fold, z0], D = [0, y1, z1], E = [sd * w1, y1 + w1 * fold, z1];
      if (w1) pos.push(...A, ...B, ...E, ...A, ...E, ...D); else pos.push(...A, ...B, ...D);
      for (let k = 0; k < n * 3; k++) col.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  }
  // A lumpy boulder with moss wherever it faces up
  function rock(x, y, z, sx, sy, sz, moss = 0.35, tone = '#7d7f74') {
    const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i), b = p.getY(i), c = p.getZ(i), k = 0.8 + 0.42 * vnoise(a * 2.1 + x + 9, c * 2.1 + b * 1.7 + z + 30);
      p.setXYZ(i, a * k * sx, b * k * sy, c * k * sz);
    }
    const ng = prep(g); ng.computeVertexNormals();
    const n = ng.attributes.normal, green = C('#6fa83a'), stone = C(tone);
    return paint(ng, (c, i) => (n.getY(i * 3) > moss ? jit(green, 0.14) : jit(stone, 0.12))).translate(x, y, z);
  }

  // ---------------------------------------------------------- river and ground
  const WATER_Y = -0.3;
  const RIVER = [[0, -6.4, 3.4], [0.1, -3.6, 3.5], [1.1, 0, 2.2], [3, 3.9, 2.0], [7.2, 7.3, 2.2], [11, 9.0, 2.6], [17, 10.6, 2.4], [25, 12.4, 2.5], [38, 13, 3]]; // x, z, half width
  function riverAt(x, z) { // distance to the river in half widths: below 1 is water
    let best = 1e9;
    for (let i = 0; i < RIVER.length - 1; i++) {
      const [ax, az, aw] = RIVER[i], [bx, bz, bw] = RIVER[i + 1], dx = bx - ax, dz = bz - az;
      const f = clamp01(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
      best = Math.min(best, Math.hypot(x - ax - dx * f, z - az - dz * f) / lerp(aw, bw, f));
    }
    return best;
  }
  function heightAt(x, z) {
    const r = Math.hypot(x, z);
    let h = 0.12 + vnoise(x * 0.16 + 3, z * 0.16 + 8) * 0.4;
    h += smoothstep(17, 40, r) * (vnoise(x * 0.09 + 20, z * 0.09) * 2.4) + smoothstep(45, 120, r) * 4;
    return lerp(-1.3, h, smoothstep(0.62, 1.3, riverAt(x, z)));
  }
  const ground = (() => { // one polar mesh from the clearing to the horizon, so there is no seam
    const seg = 50, radii = [0];
    for (let r = 1.2; r < 20; r += 1.65) radii.push(r);
    for (let r = 21.5; r < 230; r *= 1.2) radii.push(r);
    radii.push(260);
    const pos = [], v = (ri, ai) => { const a = ((ai + (ri % 2) * 0.5) / seg) * TAU, r = radii[ri], x = Math.cos(a) * r, z = Math.sin(a) * r; return [x, heightAt(x, z), z]; };
    for (let ri = 0; ri < radii.length - 1; ri++) for (let ai = 0; ai < seg; ai++) {
      const a = v(ri, ai), b = v(ri, ai + 1), c = v(ri + 1, ai), d = v(ri + 1, ai + 1);
      if (ri % 2) { pos.push(...a, ...b, ...d); pos.push(...a, ...d, ...c); } else { if (ri) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const lawn = C('#93c24c'), sunny = C('#b5d35c'), trod = C('#cdb878'), deep = C('#4b9a45'), wood = C('#2f7c42'), mud = C('#a88f5c');
    paint(g, (c) => {
      const r = Math.hypot(c.x, c.z), n = vnoise(c.x * 0.3 + 4, c.z * 0.3 + 2), rv = riverAt(c.x, c.z);
      const col = lawn.clone().lerp(sunny, smoothstep(0.35, 0.75, n));
      col.lerp(trod, 0.75 * smoothstep(0.55, 0.8, vnoise(c.x * 0.22 + 40, c.z * 0.22 + 11)) * (1 - smoothstep(10, 15, r)));
      col.lerp(deep, smoothstep(12, 19, r + n * 5)).lerp(wood, smoothstep(26, 50, r));
      if (rv < 1.3) col.lerp(mud, 1 - smoothstep(1.02, 1.3, rv));
      return jit(col, 0.05);
    });
    g.computeVertexNormals();
    return mesh(g, plantMat, false, true);
  })();
  group.add(ground);

  const riverCurve = new THREE.CatmullRomCurve3(RIVER.map(([x, z, w]) => V(x, w, z)), false, 'centripetal'); // half width rides along in y
  const water = (() => {
    const N = 34, W = 4, pos = [], col = [], idx = [], p = V(0, 0, 0), t = V(0, 0, 0), pale = C('#d8fff2'), mid = C('#ffffff').multiplyScalar(0.92), edge = C('#ffffff').multiplyScalar(0.68);
    for (let i = 0; i <= N; i++) {
      const u = i / N; riverCurve.getPointAt(u, p); riverCurve.getTangentAt(u, t); t.y = 0; t.normalize();
      for (let j = 0; j <= W; j++) {
        const s = (j / W) * 2 - 1, w = p.y * 1.22 * s;
        pos.push(p.x - t.z * w, 0, p.z + t.x * w);
        const c = mid.clone().lerp(edge, s * s).lerp(pale, i < 3 ? 0.5 : 0).multiplyScalar(0.93 + rand() * 0.14);
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < W; j++) { const a = i * (W + 1) + j, b = a + W + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    g.computeVertexNormals();
    if (g.attributes.normal.getY(8) < 0) { for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]; g.setIndex(idx); g.computeVertexNormals(); }
    const m = new THREE.Mesh(g, waterMat); m.position.y = WATER_Y;
    group.add(m);
    return m;
  })();

  // ---------------------------------------------------------- waterfall over mossy rocks
  const LIP = 5.5;
  solids.push(
    rock(0, 1.9, -9.6, 3.4, 3.9, 2.5), rock(-3.7, 1.4, -9.2, 2.5, 3.7, 2.4), rock(3.7, 1.5, -9.3, 2.5, 3.9, 2.4),
    rock(-5.6, 0.7, -8.0, 1.8, 2.2, 1.7, 0.4, '#8b8a7a'), rock(5.4, 0.8, -8.0, 1.9, 2.2, 1.7, 0.4, '#8b8a7a'), rock(-2.9, 0.5, -7.3, 1.2, 1.9, 1.1, 0.4, '#8b8a7a'), rock(2.9, 0.4, -7.3, 1.2, 1.7, 1.1, 0.4, '#8b8a7a'),
    rock(-1.9, 5.0, -8.8, 1.0, 0.9, 1.1, 0.2), rock(2.0, 5.1, -8.8, 1.1, 1.0, 1.1, 0.2),
    rock(-3.7, -0.1, -5.6, 0.9, 0.8, 0.8), rock(3.8, -0.1, -5.2, 0.9, 0.9, 0.8), rock(-3.9, 0, -3.1, 0.7, 0.6, 0.7), rock(-1.4, 0.4, -11.9, 1.8, 1.7, 1.2, 0.35, '#8b8a7a'), rock(3.4, 0.3, -11.5, 1.6, 1.5, 1.2, 0.35, '#8b8a7a'));
  const fallTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 128;
    const g = cv.getContext('2d');
    g.fillStyle = '#a5dfea'; g.fillRect(0, 0, 64, 128);
    for (let i = 0; i < 46; i++) { // each streak is drawn twice so the texture tiles from top to bottom
      const x = rand() * 64, y = rand() * 128, h = 20 + rand() * 60, w = 1.5 + rand() * 5;
      g.fillStyle = ['#ffffff', '#e4f9fb', '#c9eff4', '#7fc9da'][i % 4];
      g.fillRect(x, y, w, h); g.fillRect(x, y - 128, w, h);
    }
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  })();
  const fallMat = new THREE.MeshBasicMaterial({ map: fallTex, side: THREE.DoubleSide });
  const falls = (() => {
    const line = [[LIP, -9.4, 1.25], [LIP - 0.05, -7.4, 1.35], [LIP - 0.5, -6.85, 1.45], [3.2, -6.45, 1.6], [1.4, -6.2, 1.75], [-0.4, -6.05, 1.95]], pos = [], uv = [], idx = [];
    let d = 0;
    line.forEach(([y, z, w], i) => {
      if (i) d += Math.hypot(y - line[i - 1][0], z - line[i - 1][1]);
      for (let j = 0; j <= 4; j++) { const s = j / 2 - 1; pos.push(s * w, y, z - (s * s) * 0.35); uv.push(j / 4, -d / 6); }
    });
    for (let i = 0; i < line.length - 1; i++) for (let j = 0; j < 4; j++) { const a = i * 5 + j; idx.push(a, a + 5, a + 1, a + 1, a + 5, a + 6); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    const m = new THREE.Mesh(g, fallMat); group.add(m);
    return m;
  })();
  const rainbowMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const rainbow = (() => {
    const g = [];
    ['#ff5a5a', '#ffa03c', '#ffe94a', '#5fe07a', '#4fb4ff', '#9a6cff'].forEach((c, i) => g.push(prep(new THREE.RingGeometry(5.9 - i * 0.24, 6.15 - i * 0.24, 26, 1, 0, Math.PI), C(c))));
    const m = new THREE.Mesh(mergeGeometries(g), rainbowMat); m.position.set(0, -0.2, -4.6); m.visible = false; m.renderOrder = 2;
    group.add(m);
    return m;
  })();
  // Froth: lumps churning under the fall, streaks drifting down the river
  const FOAM = 22, foam = new THREE.InstancedMesh(prep(new THREE.IcosahedronGeometry(1, 0), C('#f4fffb')), plantMat, FOAM);
  foam.frustumCulled = false; group.add(foam);
  const foamAt = Array.from({ length: FOAM }, (_, i) => ({ u: rand(), side: rand() * 1.3 - 0.65, s: 0.7 + rand() * 0.6, churn: i < 9 }));

  // ---------------------------------------------------------- the two great trees
  const TREES = [[-6.2, -4.4], [6.2, -4.4]];
  function trunk(x, z, h, r) { // flares into buttress roots at the foot
    const S = 15, ys = [-0.4, 0.5, 1.4, 2.8, 5.5, h], pos = [], p = (yi, a) => {
      const y = ys[yi], an = (a / S) * TAU, fin = a % 3 === 0 ? 1 : 0.25, rr = r * lerp(1, 0.72, clamp01(y / h)) + 1.75 * fin * Math.exp(-Math.max(y + 0.3, 0) * 0.85);
      return [x + Math.cos(an) * rr, y, z + Math.sin(an) * rr];
    };
    for (let i = 0; i < ys.length - 1; i++) for (let a = 0; a < S; a++) { const A = p(i, a), B = p(i, a + 1), D = p(i + 1, a), E = p(i + 1, a + 1); pos.push(...A, ...D, ...B, ...B, ...D, ...E); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return paint(g, (c) => (c.y < 2.6 && vnoise(c.x * 2, c.z * 2 + c.y) > 0.62 ? jit('#7fa545', 0.1) : jit(BARK, 0.09)));
  }
  const LIANA1 = { y: 9.0, z: -2.4 }, LIANA2 = { y: 9.2, z: 2.0 }, VX = [-5.1, -1.7, 1.7, 5.1];
  const HANG = V(-9.6, 8.5, -0.7), SLOTH = V(9.6, 8.4, -1.9);
  TREES.forEach(([x, z], i) => {
    const s = i ? 1 : -1;
    solids.push(trunk(x, z, 10.6, 0.95), rod(BARK, V(x, 7.4, z), V(s * 5.4, 9.1, LIANA1.z), 0.36, 0.2), rod(BARK, V(s * 5.4, 9.1, LIANA1.z), V(s * 5.0, LIANA2.y, LIANA2.z + 0.2), 0.2, 0.12));
  });
  solids.push(rod(BARK, V(-6.2, 7.2, -4.4), V(-8.6, 8.35, -1.9), 0.36, 0.24), rod(BARK, V(-8.6, 8.35, -1.9), V(-10.7, 8.65, 0.5), 0.24, 0.11),
    rod(BARK, V(6.2, 6.8, -4.4), V(8.0, 8.1, -2.4), 0.36, 0.24), rod(BARK, V(8.0, 8.1, -2.4), V(12.0, 8.7, -1.3), 0.24, 0.1));
  // lianas between them, which the swinging vines hang from
  trims.push(wire([V(-5.4, 9.1, LIANA1.z), V(-3.4, 9.0, LIANA1.z), V(0, 8.95, LIANA1.z), V(3.4, 9.0, LIANA1.z), V(5.4, 9.1, LIANA1.z)], 0.12, VINE, 12, 5),
    wire([V(-5, 9.2, LIANA2.z), V(-2, 9.2, LIANA2.z), V(2, 9.2, LIANA2.z), V(5, 9.2, LIANA2.z)], 0.09, '#6f9a3c', 10, 4));
  const GREENS = ['#2f8a3e', '#3f9f42', '#58b04a', '#278048', '#74b83e'];
  const canopies = TREES.map(([x, z], i) => {
    const g = [], s = i ? 1 : -1;
    for (const [dx, y, dz, r, h] of [[0, 11.7, 0, 3.5, 1.7], [s * 2.4, 10.7, 0.8, 2.6, 1.25], [-s * 2.0, 10.9, 0.6, 2.4, 1.2], [0.4, 10.6, -2.2, 2.6, 1.2], [s * 0.6, 10.5, 2.3, 2.3, 1.05]]) {
      const b = new THREE.IcosahedronGeometry(1, 1), p = b.attributes.position;
      for (let k = 0; k < p.count; k++) { const w = 0.84 + 0.38 * vnoise(p.getX(k) * 2.6 + y * 3, p.getZ(k) * 2.6 + r + p.getY(k)); p.setXYZ(k, p.getX(k) * w * r, p.getY(k) * w * h, p.getZ(k) * w * r); }
      const base = C(pick(GREENS)).multiplyScalar(1.25);
      g.push(paint(prep(b), (c) => jit(base.clone().lerp(C('#a6d24a'), 0.35 * smoothstep(0, h, c.y)), 0.1)).translate(dx, y, dz));
    }
    for (let k = 0; k < 15; k++) { const a = (k / 15) * TAU + rand() * 0.2, r = 2.9 + rand() * 1.0; g.push(leaf(1.5 + rand() * 0.7, 0.36, pick(GREENS), 0.1, 1.7, 2).rotateY(Math.PI / 2 - a).translate(Math.cos(a) * r, 10.4 + rand() * 0.5, Math.sin(a) * r)); }
    const m = mesh(mergeGeometries(g), plantMat, true, false);
    m.position.set(x, 0, z); group.add(m);
    return m;
  });
  const tuft = (x, y, z, n, len, w, cols = GREENS, list = trims, up = 0.7, droop = 1.6) => { const a0 = rand() * TAU; for (let i = 0; i < n; i++) list.push(leaf(len * (0.8 + rand() * 0.4), w, pick(cols), up, droop, 2).rotateY(a0 + (i / n) * TAU + rand() * 0.3).translate(x, y, z)); };
  tuft(-10.8, 8.6, 0.6, 7, 1.0, 0.26); tuft(12.1, 8.7, -1.3, 7, 1.0, 0.26); tuft(-5, 9.2, 2.1, 6, 0.9, 0.24); tuft(5, 9.2, 2.1, 6, 0.9, 0.24);
  // hanging vines that never move
  for (const [x, y, z, l] of [[-8.2, 10, -5.6, 5.4], [-4.4, 10, -6.8, 4.4], [-8.8, 10, -3.4, 3.2], [8.6, 10, -6, 5.2], [4.2, 10, -6.9, 4.8], [7.6, 10, -7.6, 4], [-6.6, 10, -8, 5], [-3.6, 4.6, -7.2, 2.6], [3.6, 4.8, -7.2, 2.8], [-2.8, 4.4, -11.5, 3.2], [0.4, 4.8, -11.9, 3.0], [2.6, 4.4, -11.6, 3.2]]) {
    trims.push(wire([V(x, y, z), V(x + 0.12, y - l * 0.5, z + 0.1), V(x - 0.05, y - l, z)], 0.055, VINE, 4, 3));
    for (let i = 1; i < 5; i++) trims.push(leaf(0.5, 0.17, pick(GREENS), -0.2, 1, 2).rotateY(i * 2.2).translate(x, y - l * i / 5, z));
  }

  // ---------------------------------------------------------- overgrown temple
  const temple = new THREE.Object3D();
  temple.position.set(12.0, 0.1, 1.0); temple.rotation.y = -0.42; temple.updateMatrix();
  const TOP_Y = 3.75;
  {
    const s = [], t = [], stone = ['#b3aa8c', '#a59c80', '#bdb498'];
    const tier = (w, h, d, y) => { const g = prep(new THREE.BoxGeometry(w, h, d, 5, 2, 5)); g.computeVertexNormals(); const n = g.attributes.normal; paint(g, (c, i) => (n.getY(i * 3) > 0.5 && vnoise(c.x * 0.9 + 7, c.z * 0.9 + y) > 0.42 ? jit('#7fae45', 0.1) : jit(stone[(i >> 1) % 3], 0.05))); s.push(g.translate(0, y + h / 2, 0)); };
    tier(6.6, 1.35, 6.0, -0.1); tier(5.0, 1.25, 4.5, 1.25); tier(3.4, 1.25, 3.0, 2.5);
    s.push(box('#a59c80', 0.5, 2.3, 0.8, -1.15, 1.1, 3.1), box('#a59c80', 0.5, 2.3, 0.8, 1.15, 1.1, 3.1), box('#bdb498', 3.3, 0.5, 1.0, 0, 2.45, 3.05)); // portal
    s.push(box('#c3ba9e', 1.9, 1.5, 0.7, 0, 3.4, 2.6), box('#a59c80', 2.3, 0.3, 0.8, 0, 4.2, 2.6), box('#8f866c', 0.36, 0.5, 0.24, 0, 3.35, 3.0), box('#5c553f', 0.9, 0.16, 0.06, 0, 2.95, 2.96)); // idol's face
    t.push(box('#5c553f', 0.52, 0.32, 0.04, -0.48, 3.65, 2.96), box('#5c553f', 0.52, 0.32, 0.04, 0.48, 3.65, 2.96), box('#2a2418', 1.8, 2.1, 0.04, 0, 1.0, 3.01));
    for (const x of [-2.6, 2.6]) s.push(tube('#b3aa8c', 0.36, 0.42, 2.3, x, 1.1, 3.8), box('#bdb498', 1.0, 0.25, 1.0, x, 2.3, 3.8)); // broken columns
    s.push(box('#a59c80', 0.8, 0.6, 0.8, -3.9, 0.2, 2.6).rotateY(0.3), box('#b3aa8c', 0.6, 0.5, 0.7, 1.6, 0.2, 5.3));
    for (let i = 0; i < 12; i++) { // creepers over the steps
      const f = i % 4, a = f * Math.PI / 2, w = [3.33, 2.53][i % 2], y = [1.25, 2.5][i % 2], o = (rand() - 0.5) * 4 * (i % 2 ? 0.8 : 1.1);
      if (f === 0 && Math.abs(o) < 1.9) continue;
      t.push(box(pick(GREENS), 0.3 + rand() * 0.5, 0.7 + rand() * 0.5, 0.1, o, y - 0.35, w * (f % 2 ? 1 : 0.91)).rotateY(a));
    }
    solids.push(...bake(s, temple)); trims.push(...bake(t, temple));
    for (const [x, y, z] of [[2.8, 1.2, 1.4], [-2.8, 1.2, 1.6], [2.1, 2.5, -1.8], [-2.2, 2.5, 1.7], [-1.2, 1.2, -2.8]]) { wp.set(x, y, z).applyMatrix4(temple.matrix); tuft(wp.x, wp.y + 0.1, wp.z, 6, 0.8, 0.17); }
  }
  const tw = (x, y, z) => V(x, y, z).applyMatrix4(temple.matrix);
  const templeGlow = new THREE.Mesh(mergeGeometries([box('#ffe07a', 0.34, 0.18, 0.05, -0.48, 3.65, 2.99), box('#ffe07a', 0.34, 0.18, 0.05, 0.48, 3.65, 2.99), box('#c9661a', 1.75, 2.0, 0.03, 0, 1.05, 3.05)]).applyMatrix4(temple.matrix), templeMat);
  group.add(templeGlow);
  const door = mesh(mergeGeometries([box('#8f866c', 1.8, 2.15, 0.16, 0, 1.05, 3.2), box('#a59c80', 1.2, 0.14, 0.06, 0, 1.6, 3.3), box('#a59c80', 1.2, 0.14, 0.06, 0, 0.5, 3.3), box('#a59c80', 0.14, 1.1, 0.06, 0, 1.05, 3.3)]).applyMatrix4(temple.matrix), plantMat, false, false);
  group.add(door);
  const idol = new THREE.Mesh(mergeGeometries([ // a golden banana on a stand
    prep(new THREE.TorusGeometry(0.42, 0.15, 5, 7, 2.6), C('#ffd23c')).rotateZ(-2.9).translate(0, 0.95, 0), tube('#d99a1e', 0.26, 0.34, 0.24, 0, 0.12, 0), tube('#ffb52e', 0.08, 0.12, 0.3, 0, 0.36, 0)]), templeMat);
  idol.visible = false; group.add(idol);

  // ---------------------------------------------------------- rope bridge
  const BR = { a: V(2.7, 0.55, 8.6), b: V(7.5, 0.55, 2.6) };
  const bridge = (() => {
    const o = new THREE.Group(), g = [], L = BR.a.distanceTo(BR.b), n = 15, sag = (x) => -0.5 * (1 - (2 * x / L) ** 2);
    o.position.copy(BR.a).lerp(BR.b, 0.5); o.rotation.y = -Math.atan2(BR.b.z - BR.a.z, BR.b.x - BR.a.x);
    for (let i = 0; i < n; i++) { const x = -L / 2 + (i + 0.5) * L / n; g.push(box(i % 2 ? '#b98a55' : '#a87a48', L / n - 0.1, 0.09, 1.25, x, sag(x) + 0.35, 0)); }
    for (const z of [-0.65, 0.65]) {
      const at = (h, k) => { const p = []; for (let i = 0; i <= 6; i++) { const x = -L / 2 + i * L / 6; p.push(V(x, sag(x) * k + h, z)); } return p; };
      g.push(wire(at(1.55, 1.2), 0.05, '#d9b878', 8, 3), wire(at(0.36, 1), 0.05, '#c9a565', 8, 3));
      for (let i = 1; i < 8; i++) { const x = -L / 2 + i * L / 8; g.push(rod('#c9a565', V(x, sag(x) + 0.36, z), V(x, sag(x) * 1.2 + 1.55, z), 0.025, 0.025, 3)); }
    }
    o.add(mesh(mergeGeometries(g), plantMat)); group.add(o); o.updateMatrix();
    for (const x of [-L / 2 - 0.1, L / 2 + 0.1]) for (const z of [-0.7, 0.7]) solids.push(...bake([tube('#7d5a38', 0.13, 0.16, 2.6, x, 0.75, z), tube('#d9b878', 0.18, 0.18, 0.2, x, 1.55, z)], o));
    return o;
  })();
  const PERCH = V(-BR.a.distanceTo(BR.b) / 2 - 0.1, 2.05, 0.7).applyMatrix4(bridge.matrix); // the toucan's post

  // ---------------------------------------------------------- plants
  const clear = (x, z, r) => { // keep plants off the river, the animals and the props
    if (riverAt(x, z) < 1.25) return false;
    for (const [a, b, c] of [[12, 1, 5], [-12, 0.5, 3.6], [-5.6, 8.6, 2.7], [-8, 4, 2], [-1.4, 5.8, 1.7], [7.9, -0.6, 1.8], [-10.8, 9.4, 1.6], [2.7, 8.6, 1.4], [7.5, 2.6, 1.6], [0, -9.5, 5.4], [-6.2, -4.4, 1.9], [6.2, -4.4, 1.9]]) if (Math.hypot(x - a, z - b) < c + r) return false;
    return true;
  };
  function banana(x, z, h) {
    const y = heightAt(x, z), n = 8, a0 = rand() * TAU;
    solids.push(prep(new THREE.CylinderGeometry(0.17, 0.3, h, 6, 1, true), jit('#9ab552', 0.06)).translate(x, y + h / 2, z));
    for (let i = 0; i < n; i++) (i % 2 ? solids : trims).push(leaf(2.4 + rand() * 0.7, 0.5, ['#4cae3c', '#6cc244', '#3a9a44'][i % 3], 1.15 - (i % 2) * 0.35, 1.9, 4, 0.22).rotateY(a0 + (i / n) * TAU).translate(x, y + h - 0.1, z));
    for (let i = 0; i < 8; i++) { const a = (i / 4) * TAU + (i > 3 ? 0.8 : 0), yy = y + h - 0.45 - (i > 3 ? 0.3 : 0); trims.push(gem(i % 3 ? BANANA : '#e8c02a', 1, 0, 0, 0).scale(0.12, 0.27, 0.12).rotateX(0.5).rotateY(a).translate(x + Math.sin(a) * 0.3, yy, z + Math.cos(a) * 0.3)); }
  }
  const BANANAS = [[-15.2, -4.2, 3.2], [-11.2, -8.2, 3.6], [11.4, -7.6, 3.6], [15.6, -4.6, 3.0], [-15.6, 5.4, 2.6], [15.8, 6.4, 2.4], [-6.6, -14, 3.0], [6.8, -14.2, 3.2]];
  BANANAS.forEach((b) => banana(...b));
  const fern = (x, z, s) => { const n = 6, a0 = rand() * TAU, y = heightAt(x, z) - 0.05, c = pick(['#58b548', '#7cc94c', '#3f9f48', '#8ed052']); for (let i = 0; i < n; i++) trims.push(leaf(s * (0.9 + rand() * 0.3), s * 0.15, c, 1.05, 1.9, 2, 0).rotateY(a0 + (i / n) * TAU).translate(x, y, z)); };
  const broad = (x, z, s) => { const n = 5, a0 = rand() * TAU, y = heightAt(x, z) - 0.05, c = pick(['#2f9250', '#3aa04a', '#1f8456', '#59ad3c']); for (let i = 0; i < n; i++) trims.push(leaf(s * (0.9 + rand() * 0.4), s * 0.36, c, 1.15, 1.9, 2, 0.25).rotateY(a0 + (i / n) * TAU).translate(x, y, z)); };
  const bush = (list, x, z, s, c = pick(GREENS)) => { const y = heightAt(x, z), k = C(c); list.push(paint(prep(new THREE.IcosahedronGeometry(1, 0)), (q) => jit(k, 0.12).lerp(C('#a6d24a'), 0.25 * clamp01(q.y))).scale(s, s * 0.72, s).rotateY(rand() * 6).translate(x, y + s * 0.3, z)); };
  const scatter = (n, r0, r1, room, fn) => { for (let i = 0, k = 0; i < n && k < n * 8; k++) { const a = rand() * TAU, r = Math.sqrt(lerp(r0 * r0, r1 * r1, rand())), x = Math.cos(a) * r, z = Math.sin(a) * r; if (clear(x, z, room)) { fn(x, z); i++; } } };
  scatter(29, 9, 20, 0.6, (x, z) => fern(x, z, 0.9 + rand() * 0.6));
  scatter(23, 11, 22, 0.8, (x, z) => broad(x, z, 1.0 + rand() * 0.6));
  scatter(19, 20, 38, 0.5, (x, z) => fern(x, z, 1.3 + rand() * 0.8));
  scatter(15, 20, 38, 0.5, (x, z) => broad(x, z, 1.5 + rand() * 0.8));
  scatter(16, 19, 36, 0.5, (x, z) => bush(trims, x, z, 0.8 + rand() * 0.6));
  for (const [x, z, s] of [[-13.6, -8.6, 1.5], [-8.6, -10.8, 1.5], [8.6, -10.6, 1.5], [14.6, -8, 1.4], [-16.8, 0.6, 1.2], [17.4, 1.6, 1.2], [-2.4, -14.6, 1.3], [2.8, -14.8, 1.4]]) bush(solids, x, z, s);
  for (const [x, z] of [[-3.6, -1.4], [-3.0, 1.6], [4.6, 0.6], [9.8, 5.9], [0.2, 4.6], [13.6, 12.6], [5.4, 9.6]]) { const y = heightAt(x, z); for (let i = 0; i < 5; i++) trims.push(leaf(1.3 + rand() * 0.5, 0.07, pick(['#a3cf52', '#7dbb4a']), 1.4, 0.7, 2, 0).rotateY(rand() * TAU).translate(x + rand() * 0.4, y - 0.1, z + rand() * 0.4)); } // reeds
  for (const [x, y, z, l] of [[-5.3, 2.6, -8, 1.1], [5.3, 2.7, -8, 1.1], [-4, 4.7, -9.2, 1.3], [4, 5.0, -9.3, 1.3], [0, 5.3, -10.6, 1.4], [-2, 3.4, -11.6, 1.2], [1.4, 2.8, -12, 1.2], [4.2, 3, -11.3, 1.2], [-4.6, 2.6, -11, 1.2]]) tuft(x, y, z, 7, l, 0.22);
  const PADS = [[2.0, 1.5, 0.95], [0.5, -0.9, 0.6], [2.9, 2.9, 0.55], [-1.6, -3.6, 0.65], [2.0, -3.3, 0.55], [14.4, 9.4, 0.7]];
  for (const [x, z, r] of PADS) trims.push(prep(new THREE.CylinderGeometry(r, r * 0.92, 0.07, 9), jit('#7fc04a', 0.05)).translate(x, WATER_Y + 0.07, z));
  trims.push(...[0, 1, 2, 3, 4, 5].map((i) => leaf(0.34, 0.12, '#ff9ed0', 1.1, 0.7, 2).rotateY(i * TAU / 6).translate(0.5, WATER_Y + 0.12, -0.9)));

  // Outer jungle: a ring of tall trees and palms beyond the furthest the camera can go
  {
    const far = [];
    for (let i = 0; i < 41; i++) {
      const a = (i / 41) * TAU + rand() * 0.07, r = 43 + (i % 3) * 6 + rand() * 4, x = Math.cos(a) * r, z = Math.sin(a) * r, y = heightAt(x, z) - 0.5, h = 8 + rand() * 6 + (i % 3) * 1.6, palm = i % 4 === 1;
      far.push(prep(new THREE.CylinderGeometry(palm ? 0.2 : 0.4, palm ? 0.35 : 0.7, h, 5, 1, true), jit(palm ? '#a08a62' : '#86694a', 0.1)).translate(x, y + h / 2, z));
      if (palm) for (let k = 0; k < 8; k++) far.push(leaf(4.2 + rand(), 0.55, pick(['#5fb548', '#48a048', '#7cc050']), 0.6, 1.7, 2).rotateY(k * TAU / 8 + a).translate(x, y + h, z));
      else for (const [dy, s, d] of [[0, 1, 0], [-1.3, 0.72, 2.6]]) { const c = C(pick(GREENS)); far.push(paint(prep(s === 1 ? new THREE.SphereGeometry(1, 7, 4) : new THREE.IcosahedronGeometry(1, 0)), (q) => jit(c, 0.1).lerp(C('#a6d24a'), 0.3 * clamp01(q.y))).scale(4.2 * s, 2.3 * s, 4.2 * s).rotateY(i).translate(x + Math.cos(a * 7) * d, y + h + dy, z + Math.sin(a * 7) * d)); }
    }
    for (let i = 0; i < 30; i++) { const a = (i / 30) * TAU + rand() * 0.1, r = 39.5 + rand() * 4, s = 2 + rand() * 1.4, x = Math.cos(a) * r, z = Math.sin(a) * r; far.push(prep(new THREE.IcosahedronGeometry(1, 0), jit(pick(GREENS), 0.12)).scale(s, s * 0.8, s).rotateY(i).translate(x, heightAt(x, z) + 0.4, z)); }
    // misty hills, three ridges deep, their edges lumpy with treetops
    for (const [r, h0, hv, c, n] of [[78, 7, 9, '#2f8a4c', 66], [118, 13, 15, '#2c7f50', 62], [165, 20, 24, '#2f7a5c', 54]]) {
      const pos = [], top = (i) => { const a = ((i % n) / n) * TAU; return h0 + hv * vnoise(Math.cos(a) * 2.6 + r, Math.sin(a) * 2.6 + 9) + (r / 60) * (i % 2 ? 1.1 : 0) + 1.6 * vnoise(i % n, r); };
      const at = (i, y, rr) => { const a = (i / n) * TAU; return [Math.cos(a) * rr, y, Math.sin(a) * rr]; };
      for (let i = 0; i < n; i++) {
        const t0 = top(i), t1 = top(i + 1), A = at(i, -4, r), B = at(i + 1, -4, r), D = at(i, t0 * 0.55, r + 4), E = at(i + 1, t1 * 0.55, r + 4), F = at(i, t0, r + 12), G = at(i + 1, t1, r + 12);
        pos.push(...A, ...B, ...D, ...B, ...E, ...D, ...D, ...E, ...F, ...E, ...G, ...F);
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      far.push(paint(g, () => jit(c, 0.12)));
    }
    group.add(mesh(mergeGeometries(far), plantMat, false, false));
  }

  // ---------------------------------------------------------- flowers and butterflies
  const BEDS = [[-9.2, 12.2, '#ff4f8b'], [-1.6, 10.6, '#ff8a2b'], [12.6, 14.2, '#d455ff'], [-14.6, 8.6, '#ff5a4a'], [16.4, 9.2, '#ff6fb4'], [-9.4, -12.8, '#ffb02e'], [10, -13, '#ff4f8b']];
  const PER = 7, flowerAt = [];
  const petal = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -0.17, 0.2, 0.24, 0, 0.17, 0.45, 0, 0, 0, 0, 0.17, 0.45, 0.17, 0.2, 0.24], 3)); g.computeVertexNormals(); return paint(g, (c, i) => C('#ffffff').multiplyScalar(i ? 0.82 : 1)); };
  const petals = [0, 1, 2, 3, 4, 5].map((i) => petal().rotateY(i * TAU / 6));
  petals.push(paint(prep(new THREE.OctahedronGeometry(0.13, 0)), () => C('#fff27a').multiplyScalar(1.7)).translate(0, 0.12, 0));
  const flowers = new THREE.InstancedMesh(mergeGeometries(petals), animalMat, BEDS.length * PER);
  BEDS.forEach(([x, z, c], b) => {
    for (let i = 0; i < PER; i++) {
      const a = (i / PER) * TAU, r = i ? 0.55 + rand() * 0.5 : 0, fx = x + Math.cos(a) * r, fz = z + Math.sin(a) * r, y = heightAt(fx, fz), h = 0.5 + rand() * 0.5 + (i ? 0 : 0.3);
      trims.push(rod('#4f9a3c', V(fx, y - 0.1, fz), V(fx, y + h, fz), 0.035, 0.03, 3), leaf(0.6, 0.16, pick(GREENS), 0.9, 1.4, 2).rotateY(a).translate(fx, y, fz));
      flowers.setColorAt(flowerAt.length, jit(C(c), 0.12).lerp(C('#ffffff'), i % 3 === 0 ? 0.35 : 0));
      flowerAt.push({ x: fx, y: y + h, z: fz, bed: b, ry: rand() * 6, tx: (rand() - 0.5) * 0.7, tz: 0.35 + rand() * 0.4 });
    }
  });
  flowers.frustumCulled = false; group.add(flowers);
  const wing = (sx) => { const g = new THREE.BufferGeometry(); const p = [0, 0, -0.1, sx * 0.55, 0.42, 0.42, sx * 0.05, 0, 0.12, 0, 0, -0.1, sx * 0.6, 0.45, -0.12, sx * 0.55, 0.42, 0.42, 0, 0, 0, sx * 0.4, 0.3, -0.5, sx * 0.6, 0.45, -0.12]; g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); return paint(g, (c, i) => C('#ffffff').multiplyScalar([1, 1.25, 0.75][i])); };
  const FLIES = 9, FLYC = ['#2f8bff', '#ff8a1e', '#ff5fa8', '#ffe04a', '#38d0ff', '#c46bff', '#2f8bff', '#ffffff', '#ff8a1e'];
  const flies = new THREE.InstancedMesh(mergeGeometries([wing(-1), wing(1), box('#332a30', 0.07, 0.07, 0.5, 0, 0, 0)]), animalMat, FLIES);
  FLYC.forEach((c, i) => flies.setColorAt(i, C(c)));
  flies.frustumCulled = false; group.add(flies);
  const flyObj = FLYC.map((c, i) => { const o = new THREE.Object3D(); o.rotation.order = 'YXZ'; o.userData = { bed: i % BEDS.length, ph: i * 1.7, s: 0.75 + (i % 3) * 0.15 }; group.add(o); return o; });

  // ---------------------------------------------------------- glowing mushrooms, eyes in the bushes, fireflies
  const SHROOMS = [[-7.6, -1.6], [8.6, -7.4], [-13.4, 12.2], [1.8, 14.4], [-1.2, -13.6]];
  for (const [x, z] of SHROOMS) for (let i = 0; i < 6; i++) {
    const a = i * 1.1, r = i ? 0.35 + rand() * 0.45 : 0, s = (i ? 0.6 : 1.1) + rand() * 0.4, mx = x + Math.cos(a) * r, mz = z + Math.sin(a) * r, y = heightAt(mx, mz);
    glows.push(prep(new THREE.CylinderGeometry(0.06 * s, 0.09 * s, 0.6 * s, 5, 1, true), C('#9fe6d8')).translate(mx, y + 0.28 * s, mz), paint(prep(new THREE.ConeGeometry(0.34 * s, 0.34 * s, 7)), (c) => C(i % 2 ? '#35e0c8' : '#7a8cff').multiplyScalar(c.y > 0 ? 1.1 : 0.8)).translate(mx, y + 0.68 * s, mz));
  }
  group.add(new THREE.Mesh(mergeGeometries(glows), glowMat));
  const EYES = [[-13.6, 1.35, -7.3], [-8.4, 1.4, -9.5], [8.9, 1.35, -9.3], [14.8, 1.3, -6.8], [-16.6, 1.1, 1.6], [17.2, 1.1, 2.6], [-2.4, 1.2, -15.8], [3, 1.25, -16.1], [-20, 1.7, -12], [20, 1.8, -13], [-22, 1.5, 9], [21, 1.4, 17]];
  const eyes = new THREE.InstancedMesh(mergeGeometries([...[-1, 1].flatMap((e) => [prep(new THREE.CircleGeometry(1, 8), C('#fff27a')).scale(0.17, 0.2, 1).translate(e * 0.22, 0, 0), prep(new THREE.CircleGeometry(1, 6), C('#0a1418')).scale(0.07, 0.12, 1).translate(e * 0.2, 0, 0.03)])]), eyeMat, EYES.length);
  eyes.frustumCulled = false; group.add(eyes);
  const dot = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 32;
    const g = cv.getContext('2d'), r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.3, 'rgba(255,255,255,0.6)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(cv);
  })();
  const BUGS = 46, bugPos = new Float32Array(BUGS * 3), bugHome = Array.from({ length: BUGS }, () => { const a = rand() * TAU, r = 5 + rand() * 14; return [Math.cos(a) * r, 0.8 + rand() * 4.5, Math.sin(a) * r, rand() * 6]; });
  const bugs = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(bugPos, 3)), new THREE.PointsMaterial({ map: dot, color: '#e6ff7a', size: 0.55, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  bugs.frustumCulled = false; group.add(bugs);

  // ---------------------------------------------------------- the troop: six instanced meshes, one per body part
  // Monkeys: 0 swinger, 1 hangs by its tail, 2 banana eater, 3 mother, 4 cheeky one on the temple, 5 the baby
  const N = 6;
  const FUR = ['#a3562a', '#6f668c', '#e0983a', '#9a93a6', '#c8502c', '#c2b8c8'], SKIN = ['#ffd9ae', '#f6e3c8', '#ffe2c0', '#ffc9bd', '#ffe0b8', '#ffd6c8'];
  const F = '#ffffff', FL = C('#ffffff').multiplyScalar(1.75), DK = '#5a4a48';
  const light = (g) => paint(g, () => FL);
  const limbGeo = (len, r, end) => [prep(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(V(0, 0.05, 0), V(0, -len * 0.5, -0.1), V(0, -len, 0)), 4, r, 5, false), C(F)), end];
  const tailCurve = (() => {
    const p = [V(0, 0, 0), V(0, 0.08, -0.3), V(0, 0.45, -0.62), V(0, 0.95, -0.62), V(0, 1.4, -0.48)];
    for (let i = 1; i <= 8; i++) { const a = i * 0.72, r = 0.36 - i * 0.026; p.push(V(0, 1.66 + Math.sin(Math.PI - a) * r - 0.05, -0.16 + Math.cos(Math.PI - a) * r)); }
    return prep(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p), 16, 0.08, 4, false), C(F));
  })();
  const inst = (geoms) => { const m = new THREE.InstancedMesh(mergeGeometries(geoms), animalMat, geoms.n); m.castShadow = true; m.frustumCulled = false; group.add(m); return m; };
  const many = (n, ...g) => inst(Object.assign(g, { n }));
  const troop = {
    torso: many(N, blob(F, 0.43, 0.58, 0.37, 0, 0.5, 0), light(bit(F, 0.33, 0.47, 0.22, 0, 0.46, 0.21))),
    head: many(N, blob(F, 0.5, 0.46, 0.44, 0, 0.3, 0), bit(F, 0.22, 0.24, 0.1, -0.55, 0.34, 0), bit(F, 0.22, 0.24, 0.1, 0.55, 0.34, 0), cone(F, 0.13, 0.3, 5, 0, 0.82, 0), cone(F, 0.1, 0.24, 5, 0, 0, 0).rotateZ(0.6).translate(-0.12, 0.78, 0), cone(F, 0.1, 0.24, 5, 0, 0, 0).rotateZ(-0.6).translate(0.12, 0.78, 0)),
    face: many(N, bit(F, 0.24, 0.25, 0.15, -0.17, 0.38, 0.33), bit(F, 0.24, 0.25, 0.15, 0.17, 0.38, 0.33), bit(F, 0.35, 0.25, 0.24, 0, 0.13, 0.37), bit('#ffc9c0', 0.13, 0.15, 0.05, -0.57, 0.34, 0.08), bit('#ffc9c0', 0.13, 0.15, 0.05, 0.57, 0.34, 0.08),
      bit(DARK, 0.085, 0.115, 0.05, -0.17, 0.38, 0.47), bit(DARK, 0.085, 0.115, 0.05, 0.17, 0.38, 0.47), gem('#ffffff', 0.035, -0.14, 0.43, 0.52), gem('#ffffff', 0.035, 0.2, 0.43, 0.52), bit('#6a4038', 0.075, 0.05, 0.05, 0, 0.24, 0.585),
      ...[-0.13, 0, 0.13].map((x) => box('#8a3a38', 0.16, 0.045, 0.04, 0, 0, 0).rotateZ(x * 4.5).translate(x, 0.05 + Math.abs(x) * 0.3, 0.59 - Math.abs(x) * 0.25))),
    arm: many(N * 2, ...limbGeo(1.0, 0.12, bit(DK, 0.17, 0.19, 0.13, 0, -1.08, 0))),
    leg: many(N * 2, ...limbGeo(0.82, 0.14, bit(DK, 0.16, 0.12, 0.27, 0, -0.88, 0.1))),
    tail: many(N, tailCurve),
  };
  const monkeys = FUR.map((fur, i) => {
    const o = (p, x, y, z) => { const n = new THREE.Object3D(); n.position.set(x, y, z); p.add(n); return n; };
    const root = o(group, 0, 0, 0); // the hips
    const limb = (x, y, z) => { const n = o(root, x, y, z); n.dir = V(0, -1, 0); n.len = 1; return n; };
    const m = { i, root, head: o(root, 0, 0.98, 0.03), armL: limb(-0.36, 0.86, 0), armR: limb(0.36, 0.86, 0), legL: limb(-0.24, 0.1, 0.02), legR: limb(0.24, 0.1, 0.02), tail: o(root, 0, 0.1, -0.28), s: i === 5 ? 0.72 : [1.35, 1.35, 1.35, 1.55, 1.35][i] };
    root.scale.setScalar(m.s);
    for (const k of ['torso', 'head', 'tail']) troop[k].setColorAt(i, C(fur));
    troop.face.setColorAt(i, C(SKIN[i]));
    for (const k of ['arm', 'leg']) for (const j of [0, 1]) troop[k].setColorAt(i * 2 + j, C(fur));
    return m;
  });
  const aim = V(0, 0, 0);
  function limb(n, x, y, z, len = 1, w = 1) { n.dir.lerp(aim.set(x, y, z).normalize(), w); n.len = lerp(n.len, len, w); }
  function commit(m) {
    for (const n of [m.armL, m.armR, m.legL, m.legR]) { aim.copy(n.dir); if (aim.lengthSq() < 0.01) aim.set(0, -1, 0); n.quaternion.setFromUnitVectors(DOWN, aim.normalize()); n.scale.set(1, n.len, 1); }
    m.root.updateMatrixWorld(true);
    const i = m.i;
    troop.torso.setMatrixAt(i, m.root.matrixWorld); troop.head.setMatrixAt(i, m.head.matrixWorld); troop.face.setMatrixAt(i, m.head.matrixWorld); troop.tail.setMatrixAt(i, m.tail.matrixWorld);
    troop.arm.setMatrixAt(i * 2, m.armL.matrixWorld); troop.arm.setMatrixAt(i * 2 + 1, m.armR.matrixWorld);
    troop.leg.setMatrixAt(i * 2, m.legL.matrixWorld); troop.leg.setMatrixAt(i * 2 + 1, m.legR.matrixWorld);
  }
  const handOf = (m, right, out = wp) => (right ? m.armR : m.armL).localToWorld(out.set(0, -1.08, 0));

  // vines the monkeys swing on: 0-3 always there, 4-7 drop down for the romp
  const vineGeo = [prep(new THREE.CylinderGeometry(0.055, 0.045, 1, 4, 1, true), C(VINE)).translate(0, -0.5, 0)];
  for (let i = 0; i < 4; i++) vineGeo.push(box(GREENS[i], 0.34, 0.03, 0.16, 0.18, 0, 0).rotateY(i * 2.1).translate(0, -0.15 - i * 0.22, 0));
  const vines = new THREE.InstancedMesh(mergeGeometries(vineGeo), plantMat, 8);
  vines.frustumCulled = false; group.add(vines);

  // bananas: 0 is the one being eaten, the rest get thrown about
  const NB = 15, bananaGeo = prep(new THREE.TorusGeometry(0.34, 0.11, 4, 5, 2.2), null);
  paint(bananaGeo, (c) => (Math.atan2(c.y, c.x) < 0.25 || Math.atan2(c.y, c.x) > 1.95 ? C('#7a5a22') : jit(BANANA, 0.05))).rotateZ(Math.PI / 2 - 1.1).translate(0, -0.3, 0);
  const bananas = new THREE.InstancedMesh(bananaGeo, animalMat, NB);
  bananas.frustumCulled = false; group.add(bananas);
  const flying = Array.from({ length: NB }, () => ({ age: 9, p: V(0, 0, 0), v: V(0, 0, 0), spin: 0 }));
  let nextB = 1;
  function throwBanana(from, vx, vy, vz) { const b = flying[nextB]; nextB = (nextB % (NB - 1)) + 1; b.age = 0; b.p.copy(from); b.v.set(vx, vy, vz); b.spin = 6 + Math.random() * 6; }

  // ---------------------------------------------------------- shared chain links: elephant's trunk and snake's neck
  const TL = 9, SL = 10;
  const links = new THREE.InstancedMesh(prep(new THREE.CylinderGeometry(0.9, 1, 1.3, 7, 1), C('#ffffff')).translate(0, 0.5, 0), animalMat, TL + SL);
  links.castShadow = true; links.frustumCulled = false; group.add(links);
  for (let i = 0; i < TL; i++) links.setColorAt(i, C(i % 2 ? '#9aa3b4' : '#8d96a8'));
  for (let i = 0; i < SL; i++) links.setColorAt(TL + i, C(i % 3 === 1 ? '#7a2fd0' : '#ffd23c'));

  // ---------------------------------------------------------- elephant (all animals face +z in their own space)
  const place = (o, x, z, ry, dy = 0) => { o.rotation.order = 'YXZ'; o.position.set(x, heightAt(x, z) + dy, z); o.rotation.y = ry; group.add(o); o.userData.home = { x, y: o.position.y, z, ry }; return o; };
  const GREY = '#8d96a8', GREY2 = '#7c8598';
  const elephant = place(new THREE.Group(), -12, 0.6, 0.72, -0.05);
  {
    const g = [blob(GREY, 1.35, 1.3, 1.95, 0, 2.45, -0.3), blob(GREY, 1.05, 1.05, 1.0, 0, 2.7, 1.0), wire([V(0, 2.9, -2.1), V(0, 2.4, -2.5), V(0, 1.5, -2.5)], 0.07, GREY2, 4, 4), bit('#4a4e5c', 0.13, 0.24, 0.13, 0, 1.4, -2.5)];
    for (const x of [-0.72, 0.72]) for (const z of [-1.45, 0.95]) { g.push(prep(new THREE.CylinderGeometry(0.42, 0.46, 1.8, 8), C(GREY2)).translate(x, 0.9, z)); for (const t of [-0.22, 0, 0.22]) g.push(bit('#e8e2d2', 0.1, 0.1, 0.08, x + t, 0.12, z + 0.44 - Math.abs(t) * 0.4)); }
    elephant.add(part(...g));
  }
  const eHead = new THREE.Group(); eHead.position.set(0, 3.25, 1.6); elephant.add(eHead);
  eHead.add(part(blob(GREY, 0.95, 1.0, 0.9, 0, 0.1, 0.3), bit(GREY, 0.6, 0.45, 0.45, 0, 0.75, 0.35), bit(GREY2, 0.42, 0.45, 0.4, 0, -0.35, 0.9),
    ...[-1, 1].flatMap((s) => [bit(WHITE, 0.17, 0.2, 0.1, s * 0.56, 0.3, 1.02), bit(DARK, 0.1, 0.13, 0.07, s * 0.55, 0.3, 1.12), wire([V(s * 0.42, -0.35, 0.95), V(s * 0.52, -0.85, 1.35), V(s * 0.45, -0.8, 1.95)], 0.11, '#fff6e0', 5, 5), bit('#ff9fb0', 0.14, 0.09, 0.06, s * 0.66, -0.02, 1.03)])));
  const ears = part(...[-1, 1].flatMap((s) => [blob(GREY2, 0.95, 1.1, 0.1, 0, 0, 0).translate(s * 0.85, 0, 0).rotateY(s * 0.55).translate(s * 0.72, 0.15, 0.25), blob('#d9a0ac', 0.68, 0.8, 0.07, 0, 0, 0).translate(s * 0.85, 0, 0.07).rotateY(s * 0.55).translate(s * 0.72, 0.15, 0.25)]));
  eHead.add(ears);
  const trunkTip = V(0, 0, 0);
  function poseTrunk(raise, t) {
    m4.copy(eHead.matrixWorld).multiply(m5.makeTranslation(0, -0.25, 1.05)).multiply(m5.makeRotationX(lerp(2.45, 1.7, raise)));
    const sway = Math.sin(t * 0.9) * 0.05 * (1 - raise);
    for (let i = 0; i < TL; i++) {
      const f = i / (TL - 1), r = lerp(0.36, 0.15, f), len = 0.33;
      const bend = lerp(f < 0.45 ? 0.14 : -0.28, -0.24, raise);
      m4.multiply(m5.makeRotationX(bend + Math.sin(t * 6 - i) * 0.03 * raise)).multiply(m5.makeRotationZ(sway));
      links.setMatrixAt(i, m5.copy(m4).scale(aim.set(r, len, r)));
      m4.multiply(m5.makeTranslation(0, len, 0));
    }
    trunkTip.setFromMatrixPosition(m4);
  }

  // ---------------------------------------------------------- tiger on its rock
  const ORANGE = '#ff9a2e', STRIPE = '#3a2420', CREAM = '#fff3dc';
  solids.push(rock(-5.6, 0.0, 8.4, 2.2, 0.95, 1.8, 0.75, '#a3a08c'));
  const tiger = place(new THREE.Group(), -5.6, 8.4, 0.45, 0.55);
  const tBody = new THREE.Group(); tiger.add(tBody);
  {
    const barrel = prep(new THREE.SphereGeometry(1, 9, 13)).rotateX(Math.PI / 2);
    paint(barrel, (c) => (c.y < -0.35 ? C(CREAM) : Math.floor((c.z + 1) * 6.5) % 2 && Math.abs(c.x) + c.y > 0.25 ? C(STRIPE) : C(ORANGE)));
    const g = [barrel.scale(0.62, 0.6, 1.3).translate(0, 0.68, -0.2)];
    for (const s of [-1, 1]) g.push(blob(ORANGE, 0.34, 0.5, 0.55, s * 0.5, 0.5, -0.95), bit(CREAM, 0.2, 0.16, 0.34, s * 0.62, 0.15, -0.45), spun(tube(ORANGE, 0.19, 0.17, 1.15, 0, 0, 0), Math.PI / 2, 0, 0).translate(s * 0.36, 0.22, 1.0), box(STRIPE, 0.36, 0.2, 0.09, s * 0.36, 0.32, 0.8), box(STRIPE, 0.36, 0.2, 0.09, s * 0.36, 0.32, 1.12), bit(CREAM, 0.22, 0.17, 0.24, s * 0.36, 0.17, 1.62));
    tBody.add(part(...g));
  }
  const tHead = new THREE.Group(); tHead.position.set(0, 1.2, 0.95); tBody.add(tHead);
  tHead.add(part(blob(ORANGE, 0.62, 0.56, 0.52, 0, 0.12, 0.1), bit(CREAM, 0.24, 0.2, 0.2, -0.16, -0.08, 0.58), bit(CREAM, 0.24, 0.2, 0.2, 0.16, -0.08, 0.58), bit('#ff7a8a', 0.11, 0.08, 0.08, 0, 0.07, 0.75),
    ...[-1, 1].flatMap((s) => [bit(ORANGE, 0.2, 0.22, 0.1, s * 0.43, 0.6, 0), bit(CREAM, 0.12, 0.13, 0.06, s * 0.43, 0.6, 0.08), bit(CREAM, 0.26, 0.24, 0.12, s * 0.5, -0.1, 0.32), bit(WHITE, 0.13, 0.13, 0.06, s * 0.25, 0.24, 0.55), bit(DARK, 0.08, 0.11, 0.05, s * 0.25, 0.24, 0.61), box(STRIPE, 0.26, 0.07, 0.05, 0, 0, 0).rotateZ(s * 0.3).translate(s * 0.52, 0.12, 0.45), box(STRIPE, 0.22, 0.07, 0.05, 0, 0, 0).rotateZ(-s * 0.35).translate(s * 0.15, 0.56, 0.42)]), box(STRIPE, 0.08, 0.2, 0.05, 0, 0.52, 0.5)));
  const tJaw = part(bit('#8a2f3a', 0.2, 0.12, 0.16, 0, 0.03, 0.18), bit(CREAM, 0.23, 0.12, 0.2, 0, -0.05, 0.2), bit('#ff8a94', 0.11, 0.05, 0.14, 0, 0.12, 0.22)); tJaw.position.set(0, -0.18, 0.36); tHead.add(tJaw);
  const tTail = (() => { const g = prep(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(0, 0, 0), V(0.2, 0.1, -0.6), V(0.75, 0.3, -1.0), V(1.0, 0.9, -1.0), V(0.85, 1.3, -1.1)]), 12, 0.11, 5, false)); paint(g, (c, i) => C(Math.floor(i / 10) % 3 === 2 ? STRIPE : ORANGE)); const m = part(g); m.position.set(0, 0.6, -1.35); tBody.add(m); return m; })();

  // ---------------------------------------------------------- gorilla
  const GOR = '#3d4252', GOR2 = '#2c303d', GSK = '#77717c';
  const gorilla = place(new THREE.Group(), -8.1, 3.9, 0.35);
  const gBody = new THREE.Group(); gorilla.add(gBody);
  gBody.add(part(blob(GOR, 1.0, 1.05, 0.8, 0, 1.15, 0), blob(GOR, 1.15, 0.75, 0.75, 0, 1.85, 0.05), bit('#a7acba', 0.8, 0.7, 0.3, 0, 1.3, -0.62), blob(GSK, 0.68, 0.42, 0.3, 0, 1.85, 0.6),
    blob(GOR, 0.56, 0.6, 0.55, 0, 2.75, 0.2), cone(GOR, 0.36, 0.5, 7, 0, 3.3, 0.1), blob(GSK, 0.42, 0.4, 0.22, 0, 2.66, 0.62), bit(GSK, 0.34, 0.24, 0.24, 0, 2.45, 0.72), box(GOR2, 0.72, 0.13, 0.2, 0, 2.95, 0.72),
    ...[-1, 1].flatMap((s) => [bit(GOR, 0.45, 0.43, 0.75, s * 0.72, 0.42, 0.55), bit(GSK, 0.25, 0.32, 0.18, s * 0.78, 0.36, 1.2), bit(WHITE, 0.1, 0.1, 0.05, s * 0.18, 2.78, 0.82), bit(DARK, 0.065, 0.075, 0.05, s * 0.18, 2.78, 0.87), bit(DARK, 0.06, 0.05, 0.04, s * 0.09, 2.56, 0.95), bit(GSK, 0.1, 0.14, 0.08, s * 0.58, 2.75, 0.2)]), box('#4a3a40', 0.4, 0.05, 0.05, 0, 2.38, 0.94)));
  const gArms = [-1, 1].map((s) => { const m = part(bit(GOR, 0.42, 0.44, 0.42, 0, 0, 0), spun(tube(GOR, 0.33, 0.28, 1.0, 0, -0.5, 0), 0, 0, 0), bit(GOR2, 0.34, 0.5, 0.34, 0, -1.15, 0.08), bit(GSK, 0.27, 0.25, 0.25, 0, -1.62, 0.14)); m.position.set(s * 1.1, 2.1, 0.1); gBody.add(m); return m; });

  // ---------------------------------------------------------- sloth
  const sloth = new THREE.Group(); sloth.position.copy(SLOTH); sloth.rotation.set(0, -0.25, 0.12); sloth.scale.setScalar(1.3); group.add(sloth);
  const SF = '#b59a74', SL2 = '#f2e2c4', sLimb = (x0, x1) => rod(SF, V(x0, -0.75, 0.05), V(x1, 0.12, 0.05), 0.17, 0.13);
  sloth.add(part(blob(SF, 0.82, 0.48, 0.46, 0.1, -1.0, 0), bit(SL2, 0.5, 0.25, 0.3, 0.1, -1.1, 0.24), sLimb(0.6, 0.8), sLimb(0.25, 0.35), ...[0.8, 0.35, -0.75].map((x) => bit('#5a4a3a', 0.12, 0.13, 0.22, x, 0.2, 0.05)), sLimb(-0.5, -0.75),
    blob(SF, 0.46, 0.43, 0.4, -0.95, -1.0, 0.2), blob(SL2, 0.36, 0.33, 0.2, -0.95, -1.0, 0.46), ...[-1, 1].flatMap((s) => [bit('#5a4632', 0.15, 0.09, 0.06, 0, 0, 0).rotateZ(-s * 0.5).translate(-0.95 + s * 0.17, -0.95, 0.64), bit(DARK, 0.055, 0.06, 0.04, -0.95 + s * 0.15, -0.94, 0.7), bit('#ffffff', 0.02, 0.02, 0.02, -0.93 + s * 0.15, -0.91, 0.74)]), bit('#4a382c', 0.08, 0.06, 0.05, -0.95, -1.05, 0.68), box('#6a4a3a', 0.24, 0.035, 0.04, -0.95, -1.16, 0.65), box('#6a4a3a', 0.04, 0.06, 0.04, -1.08, -1.14, 0.64), box('#6a4a3a', 0.04, 0.06, 0.04, -0.82, -1.14, 0.64)));
  const sArm = part(rod(SF, V(0, 0, 0), V(0, 0.95, 0), 0.17, 0.13), ...[-0.09, 0, 0.09].map((x) => cone('#fff0cc', 0.045, 0.3, 4, x, 1.12, 0)), bit('#5a4a3a', 0.15, 0.14, 0.15, 0, 0.93, 0)); sArm.position.set(-0.45, -0.85, 0.3); sloth.add(sArm);

  // ---------------------------------------------------------- snake: a coil on the ground, a jointed neck, a head
  const SNAKE = V(-10.8, heightAt(-10.8, 9.4), 9.4), snake = new THREE.Object3D(); snake.position.copy(SNAKE); snake.rotation.y = 0.45; snake.scale.setScalar(1.1); group.add(snake); snake.updateMatrixWorld(true);
  {
    const p = []; for (let i = 0; i <= 30; i++) { const a = i * 0.56, r = lerp(1.15, 0.25, i / 30); p.push(V(Math.cos(a) * r, 0.2 + (i / 30) * 0.62, Math.sin(a) * r)); }
    const g = prep(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p), 38, 0.23, 5, false)); paint(g, (c, i) => C(Math.floor(i / 20) % 3 === 1 ? '#7a2fd0' : '#ffd23c'));
    snake.add(part(g));
  }
  const sHead = part(blob('#ffd23c', 0.34, 0.24, 0.45, 0, 0.05, 0.22), ...[-1, 1].flatMap((s) => [bit(WHITE, 0.13, 0.14, 0.11, s * 0.2, 0.26, 0.3), bit(DARK, 0.065, 0.09, 0.05, s * 0.21, 0.27, 0.4), bit('#ff8a94', 0.07, 0.05, 0.05, s * 0.24, 0.02, 0.5)]), bit('#7a2fd0', 0.2, 0.07, 0.25, 0, 0.26, 0.02), box('#ff3a5a', 0.05, 0.02, 0.3, 0, -0.03, 0.75), box('#ff3a5a', 0.03, 0.02, 0.14, 0, 0, 0).rotateY(0.5).translate(0.04, -0.03, 0.94) && box('#ff3a5a', 0.13, 0.02, 0.04, 0, -0.03, 0.92)); group.add(sHead);
  function poseSnake(rise, t) {
    m4.copy(snake.matrixWorld).multiply(m5.makeTranslation(0, 0.62, 0));
    const len = lerp(0.15, 0.27, rise), w = lerp(1.1, 2.6, rise);
    for (let i = 0; i < SL; i++) {
      const f = i / (SL - 1);
      m4.multiply(m5.makeRotationZ(Math.sin(t * w - f * 3) * lerp(0.05, 0.16, rise))).multiply(m5.makeRotationX(Math.cos(f * Math.PI * 1.6 + 0.4) * 0.2));
      const r = lerp(0.23, 0.17, f);
      links.setMatrixAt(TL + i, m5.copy(m4).scale(aim.set(r, len, r)));
      m4.multiply(m5.makeTranslation(0, len, 0));
    }
    sHead.position.setFromMatrixPosition(m4);
    sHead.rotation.set(0.08, snake.rotation.y + Math.sin(t * w - 3) * 0.25, Math.sin(t * w - 2.5) * 0.12); sHead.scale.setScalar(1.15);
  }

  // ---------------------------------------------------------- crocodile
  const CG = '#7fae3a', CG2 = '#5f8f34', CB = '#e6dfa0';
  const croc = new THREE.Group(); croc.rotation.order = 'YXZ'; croc.userData.home = { x: 10.6, y: WATER_Y, z: 8.9, ry: -1.0 }; croc.scale.setScalar(1.12); group.add(croc);
  const teeth = (y, dir) => [-1, 1].flatMap((s) => [0.35, 0.7, 1.05, 1.35].map((z) => cone('#ffffff', 0.06, 0.16, 4, 0, 0, 0).rotateX(dir > 0 ? 0 : Math.PI).translate(s * (0.36 - z * 0.08), y, z)));
  croc.add(part(blob(CG, 0.72, 0.42, 1.35, 0, 0.18, -0.4), wire([V(0, 0.2, -1.4), V(0.1, 0.18, -2.1), V(0.45, 0.12, -2.7), V(0.9, 0.05, -3.1)], 0.24, CG, 6, 6), box(CB, 0.72, 0.16, 1.5, 0, 0.1, 1.45), box('#ff9aa0', 0.5, 0.04, 1.3, 0, 0.2, 1.4), ...teeth(0.24, 1).map((g) => g.translate(0, 0, 0.75)),
    ...[0, 1, 2, 3, 4, 5, 6].flatMap((i) => [cone(CG2, 0.13, 0.26, 4, -0.22, 0.6 - Math.abs(i - 2) * 0.05, 0.4 - i * 0.36), cone(CG2, 0.13, 0.26, 4, 0.22, 0.6 - Math.abs(i - 2) * 0.05, 0.4 - i * 0.36)]), ...[-1, 1].map((s) => bit(CG2, 0.3, 0.14, 0.22, s * 0.78, 0.08, 0.35))));
  const cJaw = part(blob(CG, 0.5, 0.26, 0.5, 0, 0.12, 0.1), box(CG, 0.74, 0.2, 1.45, 0, 0.12, 0.75), bit(CG, 0.32, 0.2, 0.24, 0, 0.2, 1.42), ...teeth(-0.02, -1), ...[-1, 1].flatMap((s) => [bit(CG, 0.2, 0.2, 0.2, s * 0.26, 0.4, 0.2), bit('#fff6a0', 0.12, 0.13, 0.08, s * 0.27, 0.43, 0.35), bit(DARK, 0.05, 0.1, 0.04, s * 0.27, 0.43, 0.42), bit(DARK, 0.05, 0.04, 0.04, s * 0.12, 0.38, 1.52)]));
  cJaw.position.set(0, 0.24, 0.72); croc.add(cJaw);

  // ---------------------------------------------------------- frog on its lily pad
  const FROG = V(PADS[0][0], WATER_Y + 0.12, PADS[0][1]);
  const frog = new THREE.Group(); frog.rotation.order = 'YXZ'; group.add(frog);
  frog.add(part(blob('#4be03c', 0.36, 0.3, 0.45, 0, 0.34, 0), bit('#fff6c8', 0.26, 0.17, 0.2, 0, 0.24, 0.28), ...[-1, 1].flatMap((s) => [bit('#4be03c', 0.17, 0.17, 0.16, s * 0.24, 0.62, 0.22), bit('#ff3a2a', 0.13, 0.14, 0.07, s * 0.26, 0.64, 0.33), bit(DARK, 0.035, 0.1, 0.04, s * 0.26, 0.64, 0.39), bit('#2f8bff', 0.1, 0.14, 0.26, s * 0.36, 0.28, -0.08), bit('#35c43a', 0.14, 0.13, 0.3, s * 0.44, 0.16, -0.18), bit('#ff8a1e', 0.15, 0.05, 0.15, s * 0.5, 0.05, 0.1), bit('#ff8a1e', 0.12, 0.05, 0.13, s * 0.26, 0.05, 0.42)]), box('#1f7a2a', 0.42, 0.03, 0.03, 0, 0.35, 0.46)));
  frog.scale.setScalar(1.25);

  // ---------------------------------------------------------- toucan and two macaws
  const bill = (cols, r, len, y, z) => { const g = prep(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(V(0, y, z), V(0, y + r * 1.1, z + len * 0.6), V(0, y - r * 1.4, z + len)), 5, r, 6, false)), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const f = clamp01((p.getZ(i) - z) / len), k = 1 - 0.75 * f * f; p.setX(i, p.getX(i) * k * 0.8); const mid = y + r * 0.8 * Math.sin(f * 2.6) - f * f * r * 1.6; p.setY(i, mid + (p.getY(i) - mid) * k); } return paint(g, (c) => C(cols[Math.min(cols.length - 1, Math.floor(((c.z - z) / len) * cols.length))])); };
  const wings = (a, b, len) => part(...[-1, 1].map((s) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.35, s * len * 0.55, 0.3, 0.3, 0, 0, -0.35, s * len * 0.55, 0.3, 0.3, s * len * 0.5, 0.28, -0.45, 0, 0, -0.35, s * len * 0.55, 0.3, 0.3, s * len, 0.5, -0.2, s * len * 0.5, 0.28, -0.45], 3)); g.computeVertexNormals(); return paint(g, (c, i) => C([a, b, b][i])); }));
  function bird(body, w1, w2, pos, ry, s, len) {
    const o = new THREE.Group(); o.rotation.order = 'YXZ'; o.add(part(...body)); const w = wings(w1, w2, len); w.position.set(0, 0.72, 0); o.add(w);
    o.scale.setScalar(s); o.userData = { home: pos, ry, w }; group.add(o); return o;
  }
  const macaw = (c, c2, c3, c4) => [blob(c, 0.3, 0.45, 0.3, 0, 0.55, 0), blob(c, 0.27, 0.26, 0.27, 0, 1.08, 0.06), bit('#fffaf0', 0.2, 0.17, 0.14, 0, 1.06, 0.22), cone('#fff0d0', 0.14, 0.34, 5, 0, 0, 0).rotateX(2.3).translate(0, 0.98, 0.42), cone('#2c2a30', 0.09, 0.16, 5, 0, 0, 0).rotateX(2.6).translate(0, 0.86, 0.46), ...[-1, 1].flatMap((s) => [bit(DARK, 0.05, 0.05, 0.04, s * 0.16, 1.13, 0.28), bit(c2, 0.1, 0.32, 0.2, s * 0.28, 0.6, -0.08)]), spun(box(c3, 0.2, 1.0, 0.06, 0, -0.5, 0), 0.45, 0, 0).translate(0, 0.35, -0.2), spun(box(c4, 0.09, 1.25, 0.08, 0, -0.6, 0), 0.45, 0, 0).translate(0, 0.35, -0.22), box('#4a4650', 0.3, 0.1, 0.16, 0, 0.1, 0.06)];
  const birds = [
    bird([blob('#2b2a38', 0.36, 0.5, 0.36, 0, 0.55, 0), blob('#2b2a38', 0.31, 0.3, 0.3, 0, 1.1, 0.06), blob('#fff3b0', 0.25, 0.32, 0.18, 0, 0.9, 0.2), bit('#ff4a3a', 0.2, 0.09, 0.12, 0, 0.55, 0.3), bill(['#ffd92e', '#ffb02e', '#ff8a1e', '#ff6a1e', '#2b2a38'], 0.2, 1.0, 1.1, 0.26), ...[-1, 1].flatMap((s) => [bit('#38b8ff', 0.05, 0.12, 0.12, s * 0.27, 1.17, 0.18), bit(DARK, 0.04, 0.06, 0.06, s * 0.31, 1.18, 0.2), bit('#1d1c28', 0.1, 0.34, 0.24, s * 0.33, 0.55, -0.06)]), spun(box('#1d1c28', 0.26, 0.62, 0.08, 0, -0.3, 0), 0.5, 0, 0).translate(0, 0.3, -0.24), box('#38b8ff', 0.34, 0.1, 0.18, 0, 0.09, 0.06)], '#2b2a38', '#3c3a4c', PERCH, 0.3, 1.25, 1.2),
    bird(macaw('#f0342c', '#ffd23c', '#2f6fe0', '#f0342c'), '#ffd23c', '#2f6fe0', V(-1.9, 5.75, -8.6), 0.3, 1.25, 1.4),
    bird(macaw('#2f7fe8', '#1f5fc0', '#2f7fe8', '#ffc42e'), '#2f7fe8', '#1f4fb0', V(2.0, 5.95, -8.6), -0.3, 1.25, 1.4),
  ];

  // seats
  const EAT = V(-1.4, 0, 5.8), MUM = V(7.9, 0, -0.6), CHEEK = tw(0, TOP_Y, 0);
  solids.push(prep(new THREE.CylinderGeometry(0.62, 0.78, 1.0, 9), C('#9a7448')).translate(EAT.x, heightAt(EAT.x, EAT.z) + 0.4, EAT.z), prep(new THREE.CylinderGeometry(0.55, 0.55, 0.04, 9), C('#e0bc84')).translate(EAT.x, heightAt(EAT.x, EAT.z) + 0.92, EAT.z), rock(MUM.x, heightAt(MUM.x, MUM.z), MUM.z, 1.6, 1.0, 1.4, 0.4, '#8b8a7a'));
  EAT.y = heightAt(EAT.x, EAT.z) + 1.45; MUM.y = heightAt(MUM.x, MUM.z) + 1.3;
  for (let i = 0; i < 4; i++) trims.push(spun(bananaGeo.clone(), 1.5, i * 1.7, 0).translate(EAT.x - 1.1 + rand() * 0.6, heightAt(EAT.x, EAT.z) + 0.08, EAT.z + 0.6 + rand() * 0.6));

  // ---------------------------------------------------------- merge the static scenery
  group.add(mesh(mergeGeometries(solids), plantMat, true, true), mesh(mergeGeometries(trims), plantMat, false, true));

  // ---------------------------------------------------------- effects
  const fx = makeParticles(group, 260), sched = makeScheduler(), P = {}; // P[key]: progress 0..1 of a running reaction
  const LEAVES = ['#6cc244', '#3f9f42', '#a6d24a', '#e0c23c'], PARTY = ['#ff4f8b', '#ffd23c', '#4fe07a', '#4fb4ff', '#ff8a2b'], GOLD = ['#ffe27a', '#ffffff', '#ffc43c'];
  const splash = (x, z, n = 14, big = 1) => fx.emit(n, x, WATER_Y + 0.1, z, { color: ['#ffffff', '#d8fbf6', '#8fe0d8'], speed: 1.6 * big, up: 4 * big, size: 0.12 * big, life: 0.8, jitter: 0.5 });
  const leaves = (x, y, z, n = 18, j = 3) => fx.emit(n, x, y, z, { color: LEAVES, speed: 1, up: 0.5, size: 0.17, life: 2.6, g: 1.7, drag: 0.8, jitter: j });
  const puff = (x, y, z, n = 10, big = 1) => fx.emit(n, x, y, z, { color: ['#c9b47a', '#a9c25a', '#e0d09a'], speed: 1.4 * big, up: 2 * big, size: 0.11 * big, life: 0.6 });
  const sparkle = (p, n = 18, cols = GOLD, speed = 2.6) => fx.emit(n, p.x, p.y, p.z, { color: cols, speed, size: 0.1, life: 1, g: 1.2, drag: 1, sphere: true });
  // Start a reaction unless it is already running. `beats`: [time in seconds, what happens] in order
  function act(key, secs, beats = [], done) {
    let n = 0;
    return sched.play(key, secs, (k, t) => { P[key] = k; while (n < beats.length && t >= beats[n][0]) beats[n++][1](); }, () => { delete P[key]; if (done) done(); });
  }

  // ---------------------------------------------------------- monkey poses
  const SWING = 1.5, L1 = 4.1, AMP = Math.asin((VX[1] - VX[0]) / 2 / L1); // vines meet exactly at the ends of their swings
  let swingPhase = 0.2;
  const HANGLEN = 1.93; // hips to hand when hanging from one arm, before scaling
  const hangFrom = (m, tip, q) => { m.root.quaternion.copy(q); m.root.position.set(0, -HANGLEN * m.s, 0).applyQuaternion(q).add(tip); };
  const yawQ = (a) => q2.setFromAxisAngle(Y, a);
  const vineTip = V(0, 0, 0);

  const HOME = [
    (m, t) => { // swings vine to vine, along and back; the grabbing arm alternates
      const n = Math.floor(swingPhase) % 8, p = swingPhase - Math.floor(swingPhase), v = n < 4 ? n : 7 - n, dir = n < 4 ? 1 : -1;
      const th = -AMP * dir * Math.cos(Math.PI * p);
      vineTip.set(VX[v] + Math.sin(th) * L1, LIANA1.y - Math.cos(th) * L1, LIANA1.z);
      q1.setFromAxisAngle(Z, th).multiply(yawQ(dir * lerp(0.55, 0.75, Math.sin(p * Math.PI))));
      hangFrom(m, vineTip, q1);
      const turn = n === 3 || n === 7, reach = turn ? 0 : smoothstep(0.62, 0.98, p), let_go = n === 4 || n === 0 ? 1 : smoothstep(0, 0.4, p);
      const right = n < 4 ? n % 2 === 0 : n % 2 === 1, a = right ? m.armR : m.armL, b = right ? m.armL : m.armR, sa = right ? 1 : -1;
      limb(a, -sa * 0.32, 1, 0.05, 1.04);
      const free = V(-sa * 0.75, 0.05 + Math.sin(t * 5) * 0.12, 0.6).normalize(), up = V(sa * 0.32, 1, 0.05).normalize();
      free.lerp(up, Math.max(reach, 1 - let_go)); limb(b, free.x, free.y, free.z, 1.02);
      const kick = Math.sin(Math.PI * p) * 0.6;
      limb(m.legL, -0.35, -1, 0.35 + kick); limb(m.legR, 0.35, -1, 0.75 - kick * 0.5);
      m.head.rotation.set(-0.15, -dir * 0.35, Math.sin(p * TAU) * 0.08); m.tail.rotation.set(-0.5 + Math.sin(p * TAU) * 0.25, 0, 0);
    },
    (m, t) => { // hangs by its tail, swaying
      const k = P.jg_monkey1, e = k === undefined ? 0 : env(k, 0.12, 0.85), a = Math.sin(t * 1.3) * 0.13 + e * Math.sin((k || 0) * TAU * 3) * 0.75;
      q1.setFromAxisAngle(Z, a).multiply(q2.setFromAxisAngle(Y, 0.35 + (k === undefined ? 0 : smoothstep(0.1, 0.9, k) * TAU * 3))).multiply(q2.setFromAxisAngle(Z, Math.PI));
      m.root.quaternion.copy(q1); m.root.position.set(0, -1.72 * m.s, 0).applyQuaternion(yawQ(0)).applyAxisAngle(Z, a).add(HANG);
      const w = Math.sin(t * 2.1) * 0.15;
      limb(m.armL, -0.7 - e * 0.5, 0.9 + w, 0.35); limb(m.armR, 0.7 + e * 0.5, 0.9 - w, 0.35);
      limb(m.legL, -0.75, -0.55, 0.7, 0.85); limb(m.legR, 0.75, -0.55, 0.7, 0.85);
      m.head.rotation.set(-0.2, Math.sin(t * 0.8) * 0.35, Math.sin(t * 1.3) * 0.1); m.tail.rotation.set(Math.PI + 0.02, 0, 0); // the tail runs up to the branch
    },
    (m, t) => { // sits on a stump, eating
      const k = P.jg_monkey2, e = k === undefined ? 0 : env(k, 0.1, 0.9), j = k === undefined ? 0 : clamp01((k - 0.3) / 0.45), hop = Math.sin(j * Math.PI);
      const munch = Math.sin(t * 1.1) > -0.2 ? 1 : 0.35;
      q1.setFromAxisAngle(Y, 0.18).multiply(q2.setFromAxisAngle(X, -smoothstep(0, 1, j) * TAU));
      m.root.quaternion.copy(q1); m.root.position.set(EAT.x, EAT.y + hop * 3.0 + Math.abs(Math.sin(t * 2.2)) * 0.03, EAT.z);
      sit(m, t);
      limb(m.armR, -0.16, 0.12 + Math.sin(t * 7) * 0.05 * munch, 0.75, 0.62);
      limb(m.armR, 0.7, 1, 0.3, 1, e); limb(m.armL, -0.7, 1, 0.3, 1, e);
      m.head.rotation.set(0.05 + Math.sin(t * 7) * 0.05 * munch, Math.sin(t * 0.6) * 0.18, 0.06);
    },
    (m, t) => { // mother: rocks gently, looks round at the baby
      const k = P.jg_monkey3, e = k === undefined ? 0 : env(k, 0.1, 0.9);
      m.root.quaternion.copy(q1.setFromAxisAngle(Y, -0.12)).multiply(q2.setFromAxisAngle(Z, Math.sin(t * 1.4) * 0.05)); m.root.position.copy(MUM);
      sit(m, t);
      limb(m.armR, 0.55, 0.75, 0.25, 0.75); limb(m.armR, 0.4, 1, 0.3, 1, e); limb(m.armL, -0.45, 1, 0.35, 1, e);
      m.head.rotation.set(-0.05 - e * 0.5, 0.3 + Math.sin(t * 0.7) * 0.25, -0.08);
    },
    (m, t) => { // cheeky one: jigs on top of the temple
      const k = P.jg_monkey4, e = k === undefined ? 0 : env(k, 0.08, 0.92), b = t * lerp(3, 9, 0) + 0, d = k === undefined ? 0 : k * 26;
      m.root.position.set(CHEEK.x + Math.sin(d) * 0.35 * e, CHEEK.y + 0.92 * m.s + Math.abs(Math.sin(b)) * 0.1 + Math.abs(Math.sin(d)) * 0.7 * e, CHEEK.z);
      m.root.quaternion.copy(q1.setFromAxisAngle(Y, -0.3 + (k === undefined ? 0 : smoothstep(0.35, 0.75, k) * TAU * 2))).multiply(q2.setFromAxisAngle(Z, Math.sin(b) * 0.09 + Math.sin(d) * 0.2 * e));
      const s = Math.sin(b);
      limb(m.armL, -0.9, 0.35 + s * 0.6, 0.35); limb(m.armR, 0.9, 0.35 - s * 0.6, 0.35);
      limb(m.armL, -0.6, 1 + Math.sin(d) * 0.6, 0.3, 1, e); limb(m.armR, 0.6, 1 - Math.sin(d) * 0.6, 0.3, 1, e);
      limb(m.legL, -0.3, -1, 0.08 + Math.max(0, Math.sin(d)) * e); limb(m.legR, 0.3, -1, 0.08 + Math.max(0, -Math.sin(d)) * e);
      m.head.rotation.set(0, Math.sin(t * 1.1) * 0.25, Math.sin(b + 1) * 0.14); m.tail.rotation.set(0.1, Math.sin(b) * 0.25, 0);
    },
  ];
  function sit(m, t) {
    limb(m.legL, -0.5, -0.35, 0.85, 0.9); limb(m.legR, 0.5, -0.35, 0.85, 0.9);
    limb(m.armL, -0.35, -0.85, 0.6, 0.85); limb(m.armR, 0.35, -0.85, 0.6, 0.85);
    m.tail.rotation.set(-0.15, Math.sin(t * 1.2 + m.i) * 0.3, Math.sin(t * 0.9 + m.i) * 0.12);
  }

  // The romp: 1-4 leap onto their own vines, swing across the clearing in a wave, and somersault home
  const ROMP = 9.6, L2 = 4.6, HALF = 1.1, SWINGS = 5, LEAP = 0.95, RAMP = 0.72;
  const RVX = [0, -4.3, -1.45, 4.3, 1.45], rdir = V(0.45, 0, 0.89).normalize(), hp = V(0, 0, 0), hq = new THREE.Quaternion(), vq = new THREE.Quaternion(), vd = V(0, 0, 0);
  const rompAt = (i) => (P.romp === undefined ? -1 : P.romp * ROMP - 0.35 - (i - 1) * 0.28); // each sets off a little after the last
  const rompAngle = (u) => RAMP * Math.cos(Math.PI * Math.min(Math.max(u - LEAP, 0), SWINGS * HALF) / HALF);
  function rompQ(i, th, out) { vd.copy(rdir).multiplyScalar(Math.sin(th)); vd.y = -Math.cos(th); return out.setFromUnitVectors(DOWN, vd); }
  function rompPose(m, t) {
    const u = rompAt(m.i), end = LEAP + SWINGS * HALF;
    if (u <= 0 || u >= end + LEAP) return;
    hp.copy(m.root.position); hq.copy(m.root.quaternion);
    const w = u < LEAP ? u / LEAP : u < end ? 1 : 1 - (u - end) / LEAP, s = smoothstep(0, 1, w), th = rompAngle(u);
    rompQ(m.i, th, vq); vineTip.set(RVX[m.i], LIANA2.y, LIANA2.z).addScaledVector(vd, L2);
    q1.copy(vq).multiply(yawQ(0.3));
    hangFrom(m, vineTip, q1);
    m.root.position.lerpVectors(hp, m.root.position.clone(), s); m.root.position.y += Math.sin(w * Math.PI) * (w < 1 ? 1.6 : 0);
    m.root.quaternion.copy(hq).slerp(q1, s);
    if (w < 1) m.root.quaternion.multiply(q2.setFromAxisAngle(X, (u < LEAP ? 1 : -1) * smoothstep(0, 1, w) * TAU)); // a somersault each way
    const f = Math.sin(t * 9 + m.i);
    limb(m.armR, -0.32, 1, 0.05, 1.04, s); limb(m.armL, -0.9, 0.5 + f * 0.5, 0.3, 1, s);
    limb(m.legL, -0.5, -0.8, 0.6 + f * 0.4, 1, s); limb(m.legR, 0.5, -0.8, 0.6 - f * 0.4, 1, s);
    m.head.rotation.set(-0.1 * s, m.head.rotation.y * (1 - s), f * 0.12 * s); m.tail.rotation.x = lerp(m.tail.rotation.x, -0.4, m.i === 1 ? s * 0 : s);
    if (m.i === 1) m.tail.rotation.x = lerp(Math.PI, 0, smoothstep(0.2, 1, w));
  }
  function poseBaby(m, t) { // rides on its mother's shoulder; gets tossed up and caught
    const mum = monkeys[3], k = P.jg_monkey3, j = k === undefined ? 0 : clamp01((k - 0.12) / 0.74), h = Math.abs(Math.sin(j * Math.PI * 3)) * 2.1 * (j > 0 && j < 1 ? 1 : 0);
    const e = k === undefined ? 0 : env(k, 0.12, 0.86);
    m.root.position.set(lerp(0.5, 0.1, e), lerp(1.12, 1.65, e) + h, lerp(0.02, 0.25, e)); mum.root.localToWorld(m.root.position);
    m.root.quaternion.copy(mum.root.quaternion).multiply(q2.setFromAxisAngle(Y, k === undefined ? 0 : smoothstep(0.12, 0.86, k) * TAU * 3));
    sit(m, t);
    limb(m.armL, -0.9, 0.15, 0.2, 0.9); limb(m.armR, 0.8, 0.7 + Math.sin(t * 6) * 0.35 * (Math.sin(t * 0.7) > 0.3 ? 1 : 0.2), 0.3, 0.95); limb(m.armL, -0.8, 1, 0.2, 1, e);
    m.head.rotation.set(0, Math.sin(t * 0.9 + 1) * 0.3, Math.sin(t * 1.7) * 0.1);
  }
  const swingVine = V(0, 0, 0), one = V(1, 1, 1);
  function poseVines() {
    const sgn = Math.cos(Math.PI * swingPhase);
    for (let i = 0; i < 4; i++) { q1.setFromAxisAngle(Z, -AMP * (i % 2 ? -1 : 1) * sgn); vines.setMatrixAt(i, m4.compose(swingVine.set(VX[i], LIANA1.y, LIANA1.z), q1, one.set(1, L1 + 1.1, 1))); }
    for (let i = 1; i < 5; i++) {
      const u = rompAt(i), k = P.romp, drop = k === undefined ? 0 : smoothstep(0, 0.07, k) * (1 - smoothstep(0.93, 1, k));
      rompQ(i, u < 0 ? RAMP * smoothstep(-0.6, 0, u) : rompAngle(u), q1);
      vines.setMatrixAt(3 + i, m4.compose(swingVine.set(RVX[i], LIANA2.y, LIANA2.z), q1, one.set(drop > 0 ? 1 : TINY, Math.max(drop * (L2 + 0.9), TINY), drop > 0 ? 1 : TINY)));
    }
    one.set(1, 1, 1); vines.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------- what taps do
  const lob = (m, power = 5) => { handOf(m, true); const a = Math.random() * TAU; throwBanana(wp, Math.cos(a) * power * 0.7, 4 + Math.random() * 2, Math.sin(a) * power * 0.7 + 1); };
  function romp() {
    if (P.romp !== undefined) { audio.play('jg_whoop', monkeys[0].root.position); lob(monkeys[0]); return; }
    for (const i of [1, 2, 3, 4]) { sched.active.delete('jg_monkey' + i); delete P['jg_monkey' + i]; }
    audio.play('jg_romp', null);
    const beats = [[0.2, () => audio.play('jg_chatter', monkeys[4].root.position)]];
    for (let i = 0; i < 17; i++) beats.push([1.5 + i * 0.36, () => { lob(monkeys[i % 5], 6); if (i % 3 === 0) audio.play('jg_whoop', monkeys[i % 5].root.position, 0.8, 0.9 + (i % 5) * 0.09); }]);
    beats.push([2.2, () => beatChest()], [3, () => fly(1)], [3.5, () => fly(2)], [8.2, () => { for (const i of [2, 3, 4]) sparkle(monkeys[i].root.position, 10, PARTY); }], [8.8, () => audio.play('jg_chatter', null, 0.8, 1.1)]);
    act('romp', ROMP, beats);
  }
  const resting = (i, then) => { if (P.romp !== undefined) { audio.play('jg_whoop', monkeys[i].root.position); lob(monkeys[i]); } else then(); }; // mid-romp they just throw things
  const monkeyActs = [
    romp,
    () => resting(1, () => act('jg_monkey1', 3.2, [[0, () => audio.play('jg_whoop', HANG)], [0.9, () => leaves(HANG.x, HANG.y, HANG.z, 10, 1.5)], [1.8, () => audio.play('jg_chatter', HANG, 1, 1.15)]])),
    () => resting(2, () => act('jg_monkey2', 2.6, [[0, () => audio.play('jg_munch', EAT)], [0.35, () => { handOf(monkeys[2], true); const d = aim.copy(camera.position).sub(wp).normalize(); throwBanana(wp, d.x * 6, 6.5, d.z * 6); audio.play('jg_whoop', EAT); }], [1.95, () => puff(EAT.x, EAT.y - 0.4, EAT.z)]])),
    () => resting(3, () => act('jg_monkey3', 3.4, [[0.2, () => audio.play('jg_giggle', MUM)], [0.8, () => sparkle(wp.set(MUM.x, MUM.y + 3.4, MUM.z), 12, ['#ff6f9c', '#ff9fbe', '#ffffff'])], [1.7, () => sparkle(wp.set(MUM.x, MUM.y + 3.4, MUM.z), 12, ['#ff6f9c', '#ff9fbe', '#ffffff'])]])),
    () => resting(4, () => act('jg_monkey4', 3.6, [[0, () => audio.play('jg_dance', CHEEK)], [0.6, () => puff(CHEEK.x, CHEEK.y, CHEEK.z, 8)], [2.2, () => { handOf(monkeys[4], true); throwBanana(wp, -3, 6, 4); }], [3.1, () => sparkle(monkeys[4].root.position, 14, PARTY)]])),
  ];
  function beatChest() { if (act('jg_gorilla', 3, [[2.5, () => puff(gorilla.position.x, 0.4, gorilla.position.z, 14, 1.2)]])) audio.play('jg_beat', gorilla.position); }
  function spray() {
    const beats = [[0.15, () => audio.play('jg_trumpet', elephant.position)], [1.0, () => audio.play('jg_spray', trunkTip)]];
    for (let i = 0; i < 22; i++) beats.push([1.05 + i * 0.075, () => fx.emit(6, trunkTip.x, trunkTip.y, trunkTip.z, { color: ['#ffffff', '#bff2ff', '#6fd4f0'], speed: 2.2, up: 6.5, size: 0.13, life: 1.1, g: 9, jitter: 0.2 })]);
    act('jg_elephant', 3.8, beats);
  }
  const roar = () => act('jg_tiger', 3.4, [[0.9, () => audio.play('jg_roar', tiger.position)], [1.2, () => { tJaw.localToWorld(wp.set(0, 0, 0.5)); fx.emit(12, wp.x, wp.y, wp.z, { color: ['#ffffff', '#ffe9c0'], speed: 1.6, up: 1, size: 0.09, life: 0.9, g: -0.4, drag: 1 }); }]]);
  const waveSloth = () => act('jg_sloth', 7, [[0.1, () => audio.play('jg_sloth', SLOTH)], [4.4, () => sparkle(wp.set(SLOTH.x - 1, SLOTH.y - 1, SLOTH.z + 0.6), 8, ['#ffd0e0', '#ffffff'], 1.2)]]);
  const charm = () => act('jg_snake', 4.6, [[0, () => audio.play('jg_snake', SNAKE)], [3.9, () => puff(SNAKE.x, SNAKE.y + 0.2, SNAKE.z, 6)]]);
  const snap = () => act('jg_croc', 2.6, [0.5, 1.0, 1.5].map((at, i) => [at, () => { if (!i) audio.play('jg_snap', croc.position); cJaw.getWorldPosition(wp); splash(wp.x - 1, wp.z + 0.4, 8); }]));
  const leap = () => act('jg_frog', 1.9, [[0, () => audio.play('jg_frog', FROG)], [0.92, () => { splash(FROG.x + 0.1, FROG.z - 2.2, 16, 1.1); audio.play('plip', FROG); }], [1.8, () => audio.play('plip', FROG, 0.6)]]);
  const BIRDJ = ['jg_toucan', 'jg_macaw0', 'jg_macaw1'];
  function fly(i) { const b = birds[i].userData.home; if (act(BIRDJ[i], i ? 5 : 5.4, [[0.2, () => fx.emit(6, b.x, b.y + 0.6, b.z, { color: i ? (i > 1 ? '#2f7fe8' : '#f0342c') : '#3c3a4c', speed: 0.8, up: 0.6, size: 0.12, life: 1.8, g: 1, drag: 1 })]])) audio.play(i ? 'jg_macaw' : 'jg_toucan', b); }
  function surge() { const beats = []; for (let i = 0; i < 20; i++) beats.push([0.2 + i * 0.17, () => splash((Math.random() - 0.5) * 3.4, -5.4, 7, 1.6)]); if (act('jg_falls', 5.2, beats)) audio.play('jg_falls', falls.position); }
  function openTemple() { const p = tw(0, 1.2, 3.9); act('jg_temple', 6, [[0, () => audio.play('jg_temple', p)], [0.3, () => puff(p.x, 0.3, p.z, 16)], [1.8, () => sparkle(p, 26)], [3.0, () => sparkle(p, 20)]]); }
  function bloom(b) { const [x, z, c] = BEDS[b]; if (!act('bed' + b, 3.2, [[0.3, () => sparkle(wp.set(x, 1.4, z), 18, [c, '#ffffff', '#ffe27a'], 2)]])) return; audio.play('jg_bloom', { x, z }); if (!P.swarm && sched.play('swarm', 5, (k) => { P.swarm = k; swarmBed = b; }, () => { delete P.swarm; })) swarmBed = b; }
  let swarmBed = 0;
  function shakeTree(i) { const [x, z] = TREES[i]; if (!act('jg_tree' + i, 1.8, [[0.5, () => { leaves(x, 9.4, z + 2, 12, 5); for (let k = 0; k < 3; k++) fx.emit(1, x + (k - 1) * 1.6, 9.2, z + 2.6, { color: ['#ff7a3a', '#ffb02e'], speed: 0.4, up: 0, size: 0.34, life: 1.6, g: 9 }); }], [1.4, () => audio.play('thud', { x, z }, 0.7)]])) return; audio.play('rustle', { x, y: 9, z }); leaves(x, 9.6, z + 1, 22, 6); }
  function shakeBananas([x, z, h]) { audio.play('rustle', { x, z }); const y = heightAt(x, z) + h; leaves(x, y, z, 6, 1.6); for (let i = 0; i < 4; i++) throwBanana(wp.set(x, y - 0.4, z), (Math.random() - 0.5) * 4, 2 + Math.random() * 2, (Math.random() - 0.5) * 4); act('shake', 0.8); }
  function peek(i) { const [x, y, z] = EYES[i]; act('peek' + i, 1.6); audio.play('rustle', { x, z }, 0.7); audio.play('jg_giggle', { x, z }, 0.7, 1.25); leaves(x, y, z, 10, 1.6); }
  function glowUp([x, z]) { act('jg_mushroom', 2.4); audio.play('jg_shroom', { x, z }); fx.emit(18, x, 0.9, z, { color: ['#35e0c8', '#9fffe8', '#a0aaff'], speed: 0.7, up: 1.6, size: 0.1, life: 1.8, g: -0.2, drag: 0.8, jitter: 0.8 }); }
  const rock_ = () => { if (act('jg_bridge', 2.2)) audio.play('jg_creak', bridge.position); };

  // ---------------------------------------------------------- taps: invisible proxies, cheap to test and easy to hit
  const items = [], proxies = [];
  function target(name, fn, parent, geom, { small = false, x = 0, y = 0, z = 0 } = {}) {
    const m = new THREE.Mesh(geom, proxyMat);
    m.visible = false; m.position.set(x, y, z); parent.add(m); // the raycaster still sees it
    m.userData.item = { name, act: fn, small, obj: m }; items.push(m.userData.item); proxies.push(m);
  }
  const B = (x, y, z) => new THREE.BoxGeometry(x, y, z), S = (r) => new THREE.IcosahedronGeometry(r, 1), sm = (x, y, z) => ({ small: true, x, y, z });
  monkeys.forEach((m, i) => target('jg_monkey' + (i === 5 ? 3 : i), monkeyActs[i === 5 ? 3 : i], m.root, S(1.15), sm(0, 0.7, 0)));
  target('jg_elephant', spray, elephant, B(2.8, 3.9, 4.4), { y: 2, z: -0.2 }); target('jg_elephant', spray, eHead, B(3.4, 2.6, 1.8), sm(0, 0, 0.4));
  target('jg_tiger', roar, tiger, B(1.7, 1.9, 3.4), sm(0, 0.9, 0.1)); target('jg_gorilla', beatChest, gorilla, B(2.8, 3.6, 2), sm(0, 1.8, 0.2));
  target('jg_sloth', waveSloth, sloth, B(2.8, 1.9, 1.2), sm(-0.2, -0.7, 0.1)); target('jg_snake', charm, snake, B(2.4, 2.2, 2.4), sm(0, 1, 0));
  target('jg_croc', snap, croc, B(1.9, 1.1, 5.2), sm(0, 0.3, -0.2)); target('jg_frog', leap, frog, S(0.85), sm(0, 0.35, 0));
  birds.forEach((b, i) => target(BIRDJ[i], () => fly(i), b, S(0.85), sm(0, 0.7, 0.1)));
  flyObj.forEach((o, i) => target('jg_butterfly', () => { sparkle(o.position, 10, [FLYC[i], '#ffffff'], 1.6); audio.play('jg_flutter', o.position); act('flit' + i, 1.6); }, o, S(0.5), { small: true }));
  target('jg_falls', surge, group, B(4.2, 6, 1.6), { y: 2.7, z: -6.6 }); target('jg_falls', surge, group, B(10.5, 4.8, 4.2), { y: 2.4, z: -9.8 });
  target('jg_temple', openTemple, temple, B(6.8, 1.6, 6.2), { y: 0.6 }); target('jg_temple', openTemple, temple, B(5, 2.8, 4.6), { y: 2.4 }); target('jg_temple', openTemple, temple, B(2.9, 4.4, 1.2), { y: 2.1, z: 3.0 });
  group.add(temple); temple.updateMatrix();
  BEDS.forEach(([x, z], i) => target('jg_flowers', () => bloom(i), group, B(2.4, 1.6, 2.4), sm(x, 0.9, z)));
  TREES.forEach(([x, z], i) => { target('jg_tree' + i, () => shakeTree(i), group, new THREE.CylinderGeometry(0.95, 1.6, 9.6, 8), { x, y: 4.8, z }); target('jg_tree' + i, () => shakeTree(i), group, S(1).scale(4.4, 1.9, 4.2), { x, y: 11.1, z }); });
  BANANAS.forEach((b) => target('jg_bananas', () => shakeBananas(b), group, B(2.6, b[2] + 0.8, 2.6), { x: b[0], y: b[2] / 2 + 0.4, z: b[1] }));
  EYES.forEach((e, i) => target('jg_bush', () => peek(i), group, S(1.3), { x: e[0], y: e[1] - 0.3, z: e[2] - 0.5 }));
  SHROOMS.forEach((s) => target('jg_mushroom', () => glowUp(s), group, B(1.8, 1.5, 1.8), sm(s[0], 0.7, s[1])));
  target('jg_bridge', rock_, bridge, B(BR.a.distanceTo(BR.b), 1.5, 1.4), { y: 0.7 });

  const ray = new THREE.Raycaster();
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    camera.updateMatrixWorld(); group.updateMatrixWorld();
    ray.setFromCamera({ x: (px / w) * 2 - 1, y: 1 - (py / h) * 2 }, camera);
    const hits = ray.intersectObjects(proxies, false);
    let hit = hits[0];
    const land = ray.intersectObject(ground, false)[0], wet = ray.intersectObject(water, false)[0];
    const near = Math.min(land ? land.distance : 1e9, wet ? wet.distance : 1e9);
    // an animal right behind the face of a big prop's box still wins
    const animal = hits.find((q) => q.object.userData.item.small);
    if (animal && animal.distance < hit.distance + 1.6) hit = animal;
    if (hit && near < hit.distance) hit = null;
    let item = hit && hit.object.userData.item;
    if (!item || !item.small) { // forgive a near miss on anything small
      let best = item ? 26 : 50;
      const wall = Math.min(hit ? hit.distance : 1e9, near);
      for (const it of items) {
        if (!it.small) continue;
        it.obj.getWorldPosition(wp);
        if (wall < wp.distanceTo(camera.position) - 2.5) continue; // hidden behind something
        wp.project(camera);
        if (wp.z >= 1) continue;
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py);
        if (d < best) { best = d; item = it; }
      }
    }
    if (!item && near > 1e8 && sunDisc.visible) {
      sunDisc.getWorldPosition(wp).project(camera);
      if (wp.z < 1 && Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py) < 60) { ctx.touched(); cycleTime(); return 'sun'; }
    }
    if (item) { ctx.touched(); item.act(); return item.name; }
    if (wet && wet.distance <= near) { ctx.touched(); splash(wet.point.x, wet.point.z, 16, 1.1); audio.play('splash', wet.point, 0.6); return 'jg_river'; }
    if (land && land.distance < 110) { ctx.touched(); puff(land.point.x, land.point.y + 0.1, land.point.z, 14, 1.1); audio.play('sand', land.point, 0.7); return 'jg_ground'; }
    return '';
  }

  // ---------------------------------------------------------- sounds
  const NT = (n) => 440 * Math.pow(2, (n - 69) / 12), R = Math.random;
  const pluck = (s, at, n, vol = 0.5, dur = 0.45) => { s.tone({ at, dur, type: 'triangle', f: NT(n), vol, attack: 0.002 }); s.tone({ at, dur: dur * 0.4, f: NT(n) * 4, vol: vol * 0.2, attack: 0.001 }); }; // marimba
  const drum = (s, at, f, vol = 0.8) => { s.tone({ at, dur: 0.2, f: [[0, f * 1.5], [0.05, f], [0.18, f * 0.8]], vol, attack: 0.002 }); s.noise({ at, dur: 0.04, f: f * 6, vol: vol * 0.3 }); };
  const hoot = (s, at, f, vol = 0.7, d = 0.22) => { s.tone({ at, dur: d, type: 'triangle', f: [[0, f], [d * 0.45, f * 1.75], [d * 0.95, f * 1.2]], vol, env: [[0.03, 0.8], [d * 0.6, 1], [d, 0]] }); s.noise({ at, dur: d, f: f * 2, q: 3, vol: vol * 0.25 }); };
  const chirp = (s, at, a, b, d, vol) => s.tone({ at, dur: d, f: [[0, a], [d * 0.9, b]], vol, attack: 0.012 });
  const SOUNDS = {
    jg_day: [13, 0.15, 0, (s) => { // falling water, insects, birds calling to each other
      s.noise({ dur: 13, type: 'lowpass', f: 900, q: 0.4, vol: 0.5, env: [[0, 1], [13, 1]] });
      s.noise({ dur: 13, type: 'highpass', f: 5200, q: 0.6, vol: 0.1, env: [[0, 1], [4, 0.5], [8, 1], [13, 1]], flutter: [17, 0.5] });
      for (let at = 1.2; at < 11.4; at += 1.1 + R() * 0.9) { const k = Math.floor(R() * 4), f = 1500 + R() * 1300, v = 0.1 + R() * 0.13; if (k === 0) for (let i = 0; i < 4; i++) chirp(s, at + i * 0.13, f, f * 1.3, 0.1, v); else if (k === 1) { chirp(s, at, f * 0.7, f * 1.2, 0.35, v); chirp(s, at + 0.42, f * 1.1, f * 0.75, 0.3, v); } else if (k === 2) for (let i = 0; i < 7; i++) chirp(s, at + i * 0.065, f * 1.3, f * 1.15, 0.05, v * 0.8); else hoot(s, at, 380, v * 0.8, 0.3); }
    }],
    jg_night: [12, 0.14, 0, (s) => { // crickets, tree frogs, a far-off owl, softer water
      s.noise({ dur: 12, type: 'lowpass', f: 600, q: 0.4, vol: 0.4, env: [[0, 1], [12, 1]] });
      for (let at = 0.1; at < 11.8; at += 0.5) for (let i = 0; i < 3; i++) s.tone({ at: at + i * 0.05, dur: 0.035, f: 4100, vol: 0.12 });
      for (let at = 1.1; at < 11; at += 1.35) { s.tone({ at, dur: 0.12, type: 'square', low: 1500, f: [[0, 620], [0.1, 880]], vol: 0.16 }); s.tone({ at: at + 0.62, dur: 0.12, type: 'square', low: 1300, f: [[0, 470], [0.1, 690]], vol: 0.12 }); }
      for (const at of [3.2, 8.4]) { s.tone({ at, dur: 0.4, f: 390, vol: 0.24, env: [[0.08, 1], [0.3, 0.7], [0.4, 0]] }); s.tone({ at: at + 0.55, dur: 0.7, f: [[0, 400], [0.65, 350]], vol: 0.24, vib: [6, 8], env: [[0.1, 1], [0.5, 0.7], [0.7, 0]] }); }
    }],
    jg_whoop: [0.75, 0.55, 0.08, (s) => { hoot(s, 0, 420); hoot(s, 0.2, 500); hoot(s, 0.4, 620, 0.8, 0.3); }],
    jg_chatter: [1.3, 0.5, 0.08, (s) => { for (let i = 0; i < 11; i++) hoot(s, i * 0.1 + R() * 0.02, 650 + (i % 3) * 140 + R() * 90, 0.55, 0.1); }],
    jg_giggle: [1.0, 0.45, 0.06, (s) => { for (let i = 0; i < 7; i++) chirp(s, i * 0.12, 1150 - i * 45, 1500 - i * 60, 0.09, 0.6); }],
    jg_romp: [9.2, 0.6, 0, (s) => { // jungle drums, a bouncing marimba tune of our own, whoops
      for (let i = 0; i < 44; i++) { const at = i * 0.2; drum(s, at, [92, 150, 120, 150, 92, 92, 150, 190][i % 8], i % 4 ? 0.4 : 0.8); if (i % 2) s.noise({ at, dur: 0.05, type: 'highpass', f: 5000, vol: 0.18 }); }
      [67, 0, 71, 74, 0, 76, 74, 71, 67, 0, 71, 74, 79, 0, 76, 0, 72, 0, 76, 79, 0, 81, 79, 76, 74, 71, 69, 71, 67, 0, 67, 0, 79, 0, 83, 79, 81, 79, 76, 74, 79].forEach((n, i) => n && pluck(s, 0.4 + i * 0.2, n, 0.5));
      [0.1, 0.35, 2.6, 5, 7.6, 7.9].forEach((at, i) => hoot(s, at, 400 + i * 45, 0.5, 0.26));
    }],
    jg_munch: [0.7, 0.5, 0.08, (s) => { for (const at of [0, 0.18, 0.36]) s.noise({ at, dur: 0.12, f: 700, q: 1.5, vol: 0.8, attack: 0.02 }); }],
    jg_dance: [3.3, 0.5, 0, (s) => { [72, 76, 79, 76, 77, 74, 72, 0, 79, 81, 79, 76, 74, 76, 72, 0].forEach((n, i) => { if (n) pluck(s, i * 0.19, n, 0.6, 0.35); if (i % 2 === 0) drum(s, i * 0.19, 140, 0.4); }); }],
    jg_beat: [3, 0.65, 0.03, (s) => { for (let i = 0; i < 12; i++) drum(s, 0.45 + i * 0.13, i % 2 ? 105 : 125, 0.9); [0, 2.1].forEach((at) => s.tone({ at, dur: 0.6, type: 'sawtooth', low: 480, f: [[0, 105], [0.25, 165], [0.55, 95]], vol: 0.6, env: [[0.08, 1], [0.4, 0.7], [0.6, 0]] })); }],
    jg_trumpet: [1.6, 0.5, 0.04, (s) => { for (const [m, v] of [[1, 0.6], [2, 0.4], [3, 0.3]]) s.tone({ dur: 1.4, type: 'sawtooth', low: 2600, f: [[0, 330 * m], [0.15, 620 * m], [0.75, 680 * m], [1.35, 420 * m]], vib: [26, 22], vol: v * 0.5, env: [[0.08, 0.9], [0.8, 1], [1.4, 0]] }); }],
    jg_spray: [2.0, 0.5, 0.05, (s) => { s.noise({ dur: 1.9, f: [[0, 1200], [0.4, 3200], [1.8, 1800]], q: 0.5, vol: 0.9, env: [[0.15, 1], [1.3, 0.8], [1.9, 0]] }); for (let i = 0; i < 16; i++) chirp(s, 0.5 + R() * 1.3, 500 + R() * 500, 1200 + R() * 600, 0.08, 0.2); }],
    jg_roar: [1.9, 0.55, 0.04, (s) => { s.tone({ dur: 1.6, type: 'sawtooth', low: 720, f: [[0, 95], [0.35, 170], [1.0, 140], [1.55, 80]], vib: [19, 14], vol: 0.8, env: [[0.2, 1], [0.9, 0.8], [1.6, 0]] }); s.noise({ dur: 1.5, f: [[0, 400], [0.4, 900], [1.4, 350]], q: 0.9, vol: 0.5, env: [[0.2, 1], [0.9, 0.7], [1.5, 0]], flutter: [23, 0.5] }); chirp(s, 1.62, 520, 800, 0.18, 0.4); }],
    jg_sloth: [6, 0.4, 0, (s) => { s.tone({ at: 0.2, dur: 1.6, type: 'triangle', f: [[0, 210], [0.7, 300], [1.5, 170]], vib: [5, 5], vol: 0.6, env: [[0.4, 1], [1.1, 0.7], [1.6, 0]] }); [60, 64, 67, 72].forEach((n, i) => pluck(s, 2.2 + i * 0.75, n, 0.5, 1.2)); }],
    jg_snake: [4.4, 0.4, 0, (s) => { [74, 75, 78, 79, 78, 75, 74, 0, 79, 81, 82, 81, 79, 78, 75, 74].forEach((n, i) => n && s.tone({ at: 0.1 + i * 0.25, dur: 0.3, type: 'square', low: 1900, f: NT(n), vib: [7, 10], vol: 0.35, env: [[0.04, 1], [0.2, 0.7], [0.3, 0]] })); for (let i = 0; i < 9; i++) s.noise({ at: 0.1 + i * 0.47, dur: 0.2, type: 'highpass', f: 5500, vol: 0.16 }); }],
    jg_snap: [1.4, 0.65, 0.05, (s) => { for (const at of [0, 0.5, 1.0]) { s.tone({ at, dur: 0.12, f: [[0, 420], [0.1, 180]], vol: 0.9, attack: 0.001 }); s.noise({ at, dur: 0.07, f: 1500, q: 1.5, vol: 0.8, attack: 0.001 }); } }],
    jg_frog: [0.6, 0.55, 0.08, (s) => { for (const [at, f] of [[0, 300], [0.17, 380]]) s.tone({ at, dur: 0.2, type: 'square', low: 1700, f: [[0, f], [0.14, f * 1.9]], vib: [40, 40], vol: 0.6 }); }],
    jg_toucan: [1.5, 0.45, 0.06, (s) => { for (let i = 0; i < 5; i++) s.tone({ at: i * 0.26, dur: 0.2, type: 'sawtooth', low: 1700, f: [[0, 520], [0.07, 760], [0.18, 470]], vol: 0.6, env: [[0.02, 1], [0.12, 0.7], [0.2, 0]] }); }],
    jg_macaw: [1.4, 0.35, 0.1, (s) => { for (const [at, f] of [[0, 900], [0.35, 1050], [0.62, 820], [1, 1150]]) { s.tone({ at, dur: 0.24, type: 'sawtooth', low: 3000, f: [[0, f], [0.08, f * 1.5], [0.22, f * 0.8]], vib: [44, 90], vol: 0.5, env: [[0.03, 1], [0.15, 0.7], [0.24, 0]] }); } }],
    jg_falls: [5, 0.7, 0, (s) => { s.noise({ dur: 4.9, type: 'lowpass', f: [[0, 400], [0.8, 1800], [3, 1500], [4.8, 400]], vol: 1, env: [[0.7, 1], [3, 0.8], [4.9, 0]] }); s.noise({ dur: 4.6, f: 3000, q: 0.4, vol: 0.4, env: [[0.8, 1], [3, 0.7], [4.6, 0]] }); [72, 76, 79, 83, 84, 88, 91].forEach((n, i) => pluck(s, 1 + i * 0.22, n, 0.5, 1)); }],
    jg_temple: [5.6, 0.65, 0, (s) => { s.noise({ dur: 1.5, type: 'lowpass', f: 240, vol: 1, env: [[0.15, 1], [1.2, 0.9], [1.5, 0]], flutter: [14, 0.5] }); [57, 60, 64, 69, 72, 76, 81].forEach((n, i) => { s.tone({ at: 1.5 + i * 0.13, dur: 2.2, f: NT(n), vol: 0.32, attack: 0.03 }); s.tone({ at: 1.5 + i * 0.13, dur: 1.2, f: NT(n) * 2.76, vol: 0.08 }); }); s.noise({ at: 4.5, dur: 1, type: 'lowpass', f: 240, vol: 0.8, env: [[0.1, 1], [0.8, 0.8], [1, 0]], flutter: [14, 0.5] }); }],
    jg_bloom: [1.4, 0.45, 0.04, (s) => [76, 79, 83, 86, 88, 91].forEach((n, i) => pluck(s, i * 0.09, n, 0.5, 0.8))],
    jg_flutter: [0.7, 0.35, 0.1, (s) => { for (let i = 0; i < 6; i++) chirp(s, i * 0.08, 1900 + i * 160, 2300 + i * 160, 0.07, 0.4); }],
    jg_shroom: [1.6, 0.45, 0.04, (s) => [60, 67, 72, 79, 84].forEach((n, i) => s.tone({ at: i * 0.12, dur: 0.9, f: [[0, NT(n) * 0.97], [0.1, NT(n)]], vib: [5, 6], vol: 0.4, attack: 0.03 }))],
    jg_creak: [1.8, 0.45, 0.08, (s) => { for (const [at, a, b] of [[0, 190, 260], [0.55, 250, 180], [1.1, 180, 230]]) s.tone({ at, dur: 0.42, type: 'sawtooth', low: 900, f: [[0, a], [0.4, b]], vib: [31, 24], vol: 0.45, env: [[0.08, 1], [0.3, 0.6], [0.42, 0]] }); [0.1, 0.65, 1.2].forEach((at) => drum(s, at, 230, 0.35)); }],
  };

  // ---------------------------------------------------------- per-frame
  const LK = { glowI: 1, night: 0 }, col = new THREE.Color(), bp = V(0, 0, 0), bn = V(0, 0, 0), eu = new THREE.Euler();
  const waterBase = water.geometry.attributes.position.array.slice();
  let callIn = 6;
  const lapPoint = (h, k, out) => { // once round the clearing outside the trees, over everything's head
    const f = smoothstep(0, 1, k), a = Math.atan2(h.z, h.x) + f * TAU, o = env(k, 0.18, 0.82), r = lerp(Math.hypot(h.x, h.z), 13.6, o);
    return out.set(Math.cos(a) * r, lerp(h.y, 7.8 + Math.sin(k * 14) * 0.5, o), Math.sin(a) * r);
  };
  function animals(t) {
    const br = Math.sin(t * 1.6);
    { // elephant
      const k = P.jg_elephant, e = k === undefined ? 0 : env(k, 0.18, 0.84);
      eHead.rotation.set(-0.32 * e + Math.sin(t * 0.8) * 0.04, Math.sin(t * 0.5) * 0.12 * (1 - e), 0);
      ears.scale.z = 1 + Math.sin(t * 2.3) * 0.35 + e * Math.sin(t * 13) * 0.5;
      elephant.scale.y = 1 + br * 0.008; elephant.updateMatrixWorld(true); poseTrunk(e, t);
    }
    { // tiger: bow and stretch, then up tall for a roar, then settle
      const k = P.jg_tiger, bow = k === undefined ? 0 : smoothstep(0, 0.1, k) * (1 - smoothstep(0.17, 0.27, k)), up = k === undefined ? 0 : smoothstep(0.17, 0.28, k) * (1 - smoothstep(0.75, 1, k)), open = k === undefined ? 0 : smoothstep(0.24, 0.32, k) * (1 - smoothstep(0.62, 0.74, k));
      tBody.rotation.x = bow * 0.24 - up * 0.1; tBody.position.y = bow * 0.2 + up * 0.03; tBody.scale.set(1, 1 + br * 0.015, 1 + bow * 0.1);
      tHead.position.y = 1.2 + up * 0.32; tHead.rotation.set(-0.1 - open * 0.14 + bow * 0.1, Math.sin(t * 0.55) * 0.22 * (1 - open), Math.sin(t * 25) * 0.02 * open);
      tJaw.rotation.x = open * 0.6; tJaw.position.y = -0.18 - open * 0.12;
      tTail.rotation.set(0, Math.sin(t * 1.5) * 0.3 - 0.1, Math.sin(t * 1.1) * 0.12);
    }
    { // gorilla
      const k = P.jg_gorilla, e = k === undefined ? 0 : env(k, 0.14, 0.86), b = k === undefined ? 0 : Math.sin(k * 3 * TAU / 0.26);
      gBody.position.y = e * 0.18; gBody.rotation.set(-0.12 * e, Math.sin(t * 0.45) * 0.12 * (1 - e), 0); gBody.scale.set(1, 1 + br * 0.012 + e * 0.05, 1);
      gArms.forEach((a, i) => { const s = i ? 1 : -1; a.rotation.set(lerp(-0.42 + Math.sin(t * 0.9 + i) * 0.03, -1.25 + s * b * 0.32, e), 0, lerp(s * 0.12, -s * 0.72, e)); a.scale.y = lerp(1, 0.78, e); });
    }
    { // sloth: everything in slow motion
      const k = P.jg_sloth, e = k === undefined ? 0 : env(k, 0.25, 0.75);
      sloth.rotation.z = 0.12 + Math.sin(t * 0.5) * 0.05; sArm.rotation.set(lerp(-0.1, 0.35, e), 0, lerp(-0.28, 0.85 + (k === undefined ? 0 : Math.sin(k * TAU * 2.5) * 0.4), e));
    }
    { const k = P.jg_snake; poseSnake(k === undefined ? 0 : env(k, 0.2, 0.82), t); }
    { // crocodile
      const k = P.jg_croc, h = croc.userData.home, tt = k === undefined ? 0 : k * 2.6, e = k === undefined ? 0 : env(k, 0.1, 0.88);
      croc.position.set(h.x + Math.sin(t * 0.4) * 0.15 - e * 0.35, h.y + Math.sin(t * 1.1) * 0.05 + e * 0.15, h.z + e * 0.2); croc.rotation.set(-0.06 * e, h.ry + Math.sin(t * 0.55) * 0.05, 0);
      cJaw.rotation.x = -(0.1 + Math.max(0, Math.sin(t * 0.7)) * 0.12) * (1 - e) - e * 0.85 * Math.abs(Math.sin(Math.PI * tt * 2)); // shut on each half second, with the snap
    }
    { // frog: into the river and back
      const k = P.jg_frog, breathe = Math.sin(t * 3) * 0.03;
      let x = FROG.x, y = FROG.y + Math.sin(t * 1.3 + 1) * 0.02, z = FROG.z, ry = 0.35, sy = 1 + breathe;
      if (k !== undefined) {
        const f = k < 0.5 ? k * 2 : (k - 0.5) * 2, out = k < 0.5 ? f : 1 - f; // two hops
        x += out * 0.1; z -= out * 2.2; y += Math.sin(f * Math.PI) * 2.3 - (k > 0.46 && k < 0.54 ? 0.8 : 0); sy = 1 + Math.sin(f * Math.PI) * 0.25;
        ry = 0.35 + smoothstep(0.02, 0.12, k) * 2.7 + smoothstep(0.46, 0.54, k) * (TAU / 2 + 0.44) ; frog.rotation.x = -Math.cos(f * Math.PI) * 0.5 * Math.sin(f * Math.PI);
      } else frog.rotation.x = 0;
      frog.position.set(x, y, z); frog.rotation.y = ry; frog.scale.set(1.25 * (1 - breathe * 0.5), 1.25 * sy, 1.25);
    }
    birds.forEach((b, i) => { // birds
      const { home, ry, w } = b.userData, k = P[BIRDJ[i]];
      if (k === undefined) { b.position.copy(home); b.rotation.set(Math.max(0, Math.sin(t * 0.9 + i * 2)) * 0.16, ry + Math.sin(t * 0.5 + i) * 0.35, Math.sin(t * 1.3 + i) * 0.04); w.scale.set(0.12, 0.3, 0.8); return; }
      lapPoint(home, k, bp); lapPoint(home, Math.min(k + 0.01, 1), bn); const e = env(k, 0.08, 0.93), spread = smoothstep(0, 0.05, k) * (1 - smoothstep(0.96, 1, k));
      b.position.copy(bp);
      const yaw = bn.distanceToSquared(bp) > 1e-7 ? Math.atan2(bn.x - bp.x, bn.z - bp.z) : ry, d = Math.atan2(Math.sin(yaw - ry), Math.cos(yaw - ry));
      b.rotation.set(0.75 * e, ry + d * e, -0.2 * e); w.scale.set(lerp(0.12, 1.3, spread), lerp(0.3, Math.sin(t * 17 + i) * 1.6, spread), lerp(0.8, 1.2, spread));
    });
    links.instanceMatrix.needsUpdate = true;
  }

  return {
    group, presets: PRESETS,
    camera: { pos: [1.5, 9.4, 29], target: [0, 4.3, 0], minDistance: 17.5, maxDistance: 35, maxPolarAngle: Math.PI / 2 - 0.06 },
    fog: { near: 34, far: 200, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['jg_day', 'jg_night'],
    joins: ['jg_monkey0', 'jg_monkey1', 'jg_monkey2', 'jg_monkey3', 'jg_monkey4', 'jg_gorilla', 'jg_elephant', 'jg_tiger', 'jg_sloth', 'jg_snake', 'jg_croc', 'jg_frog',
      'jg_toucan', 'jg_macaw0', 'jg_macaw1', 'jg_butterfly', 'jg_falls', 'jg_temple', 'jg_flowers', 'jg_tree0', 'jg_tree1', 'jg_bananas', 'jg_bush', 'jg_mushroom', 'jg_bridge', 'jg_river', 'jg_ground', 'sun'],

    onLighting(cur) {
      const { gain, animal, glowI, night } = cur.nums;
      plantMat.color.copy(cur.colors.warm).multiplyScalar(gain); animalMat.color.copy(cur.colors.fur).multiplyScalar(animal);
      waterMat.color.copy(cur.colors.water).multiplyScalar(gain); fallMat.color.copy(cur.colors.fall);
      LK.glowI = glowI; LK.night = night;
      eyes.visible = bugs.visible = night > 0.05; bugs.material.opacity = night;
    },
    onTime(name) { audio.setBeds(name === 'night' ? ['jg_night'] : ['jg_day']); },
    busy: () => sched.busy(),
    reset() { sched.active.clear(); for (const k in P) delete P[k]; },
    tap,

    update(dt, t) {
      sched.update(dt);

      // the troop
      const e = P.romp === undefined ? 0 : env(P.romp, 0.08, 0.9);
      swingPhase = (swingPhase + dt / SWING * (1 + 0.8 * e)) % 8;
      for (let i = 0; i < 5; i++) { const m = monkeys[i]; HOME[i](m, t); if (i) rompPose(m, t); commit(m); }
      poseBaby(monkeys[5], t); commit(monkeys[5]);
      for (const k in troop) troop[k].instanceMatrix.needsUpdate = true;
      poseVines();

      // bananas: the one in hand, and any in the air
      const b0 = flying[0], bite = P.jg_monkey2, held = (bite !== undefined && bite > 0.13 ? smoothstep(0.88, 1, bite) : 1) * (rompAt(2) > 0 && rompAt(2) < LEAP * 2 + SWINGS * HALF ? 0 : 1);
      handOf(monkeys[2], true, b0.p); m4.compose(b0.p, q1.copy(monkeys[2].root.quaternion).multiply(q2.setFromAxisAngle(Z, 0.5)), one.setScalar(Math.max(1.1 * held, TINY))); bananas.setMatrixAt(0, m4);
      for (let i = 1; i < NB; i++) {
        const b = flying[i]; b.age += dt;
        const s = b.age < 2.6 ? 1.15 * (1 - smoothstep(2, 2.6, b.age)) : 0;
        if (s) { b.v.y -= 11 * dt; b.p.addScaledVector(b.v, dt); const g = Math.max(heightAt(b.p.x, b.p.z), WATER_Y) + 0.15; if (b.p.y < g) { b.p.y = g; b.v.y = Math.abs(b.v.y) * 0.45; b.v.x *= 0.6; b.v.z *= 0.6; b.spin *= 0.5; } }
        bananas.setMatrixAt(i, m4.compose(b.p, q1.setFromEuler(eu.set(b.age * b.spin, i, b.age * b.spin * 0.7)), one.setScalar(Math.max(s, TINY))));
      }
      bananas.instanceMatrix.needsUpdate = true;

      animals(t);

      // water
      const sg = P.jg_falls === undefined ? 0 : env(P.jg_falls, 0.12, 0.75), wv = water.geometry.attributes.position.array;
      for (let i = 0; i < wv.length; i += 3) wv[i + 1] = 0.05 * Math.sin(waterBase[i] * 1.3 + t * 1.9) + 0.04 * Math.sin(waterBase[i + 2] * 1.6 - t * 2.3) + sg * 0.1 * Math.sin(waterBase[i + 2] * 1.1 - t * 6);
      water.geometry.attributes.position.needsUpdate = true;
      fallTex.offset.y = (fallTex.offset.y + dt * (0.5 + sg * 0.7)) % 1;
      falls.scale.x = 1 + sg * 0.3; falls.position.z = sg * 0.3;
      rainbow.visible = sg > 0.01; rainbowMat.opacity = sg * 0.7;
      foamAt.forEach((f, i) => {
        if (f.churn) { const a = i * 2.4 + t * 0.4, s = (0.42 + 0.16 * Math.sin(t * 5 + i * 2)) * (1 + sg * 0.6); m4.makeScale(s, s * 0.55, s).setPosition(Math.sin(a) * 1.9, WATER_Y + 0.02, -5.8 + Math.cos(a) * 0.55 + (i % 3) * 0.2); } else {
          f.u = (f.u + dt * 0.022 * (1 + sg)) % 1; const u = 0.05 + f.u * 0.8, s = 0.24 * f.s * env(f.u, 0.06, 0.9) + TINY; riverCurve.getPointAt(u, bp); riverCurve.getTangentAt(u, bn);
          m4.makeRotationY(Math.atan2(bn.x, bn.z)).scale(aim.set(s * 0.8, s * 0.2, s * 2.6)).setPosition(bp.x + f.side * bp.y * bn.z, WATER_Y + 0.05, bp.z - f.side * bp.y * bn.x);
        }
        foam.setMatrixAt(i, m4);
      });
      foam.instanceMatrix.needsUpdate = true;
      if (Math.random() < dt * 12) fx.emit(1, (Math.random() - 0.5) * 3, WATER_Y + 0.2, -5.6, { color: ['#ffffff', '#d8fbf6'], speed: 0.8, up: 2.4, size: 0.12, life: 0.7, g: 6 });

      // trees, bridge, temple
      canopies.forEach((c, i) => { const k = P['jg_tree' + i], s = k === undefined ? 0 : Math.sin(k * 40) * 0.035 * (1 - k); c.rotation.z = s; c.rotation.x = s * 0.6; });
      { const k = P.jg_bridge, s = k === undefined ? 0 : Math.sin(k * TAU * 4) * (1 - k) * smoothstep(0, 0.05, k); bridge.rotation.x = s * 0.16; bridge.scale.y = 1 + s * 0.12; }
      const tk = P.jg_temple, to = tk === undefined ? 0 : smoothstep(0, 0.22, tk) * (1 - smoothstep(0.78, 0.98, tk));
      door.position.y = -2.25 * to;
      templeMat.color.setScalar(0.55 + LK.night * 0.35 + 0.1 * Math.sin(t * 2) + to * 0.45);
      idol.visible = to > 0.05;
      if (idol.visible) { wp.set(0, 0.25 + smoothstep(0.2, 0.4, tk) * 0.2, lerp(3.1, 4.3, smoothstep(0.18, 0.36, tk) * (1 - smoothstep(0.66, 0.8, tk)))).applyMatrix4(temple.matrix); idol.position.copy(wp); idol.rotation.y = t * 2.4; idol.scale.setScalar(Math.max(1.3 * to, TINY)); }

      // flowers sway, and open wide when tapped
      flowerAt.forEach((f, i) => {
        const k = P['bed' + f.bed], e = k === undefined ? 0 : env(k, 0.15, 0.8), s = 0.95 + e * 0.9 + (k === undefined ? 0 : Math.sin(k * 30) * 0.08 * e);
        flowers.setMatrixAt(i, m4.compose(wp.set(f.x, f.y + e * 0.15, f.z), q1.setFromEuler(eu.set(f.tz + Math.sin(t * 1.4 + i) * 0.06, f.ry * 0 + Math.sin(i) * 0.6, f.tx)), one.setScalar(s)));
      });
      flowers.instanceMatrix.needsUpdate = true;
      flyObj.forEach((o, i) => {
        const { bed, ph, s } = o.userData, [x, z] = BEDS[bed], [sx, sz] = BEDS[swarmBed], w = P.swarm === undefined ? 0 : env(P.swarm, 0.25, 0.7), q = t * 0.5 + ph, fl = P['flit' + i] === undefined ? 0 : env(P['flit' + i], 0.3, 0.7);
        const r = lerp(1.7, 1.2, w), a = q + w * i * 0.7;
        bp.set(lerp(x, sx, w) + Math.cos(a) * r, 1.9 + Math.sin(q * 2.3) * 0.5 + w * 0.6 + fl * 1.8, lerp(z, sz, w) + Math.sin(a * 1.3) * r);
        o.rotation.set(0.35, Math.atan2(bp.x - o.position.x, bp.z - o.position.z) || 0, 0); o.position.copy(bp); o.scale.setScalar(s); o.updateMatrix();
        flies.setMatrixAt(i, m4.copy(o.matrix).scale(aim.set(1, Math.sin(t * 11 + ph) * 1.15 + 0.25, 1)));
      });
      flies.instanceMatrix.needsUpdate = true;

      // things that glow
      const mk = P.jg_mushroom;
      glowMat.color.setScalar(LK.glowI * (0.92 + 0.08 * Math.sin(t * 1.7)) * (1 + (mk === undefined ? 0 : env(mk, 0.1, 0.6) * 0.7)));
      if (eyes.visible) EYES.forEach(([x, y, z], i) => {
        const c = (t * 0.7 + i * 1.37) % 4.3, k = P['peek' + i], wide = k === undefined ? 0 : env(k, 0.1, 0.8), lid = c < 0.12 ? 0.08 : c > 3.3 && i % 2 ? 0.05 : 1; // blink; half of them hide for a while
        m4.makeRotationY(Math.atan2(camera.position.x - x, camera.position.z - z)).scale(aim.set(LK.night * (1 + wide * 0.4), LK.night * Math.max(lid, wide) * (1 + wide * 0.5), 1));
        const d = Math.hypot(camera.position.x - x, camera.position.z - z) || 1; m4.setPosition(x + (camera.position.x - x) / d * 0.9, y + wide * 0.35, z + (camera.position.z - z) / d * 0.9); eyes.setMatrixAt(i, m4);
      });
      eyes.instanceMatrix.needsUpdate = true;
      if (bugs.visible) { bugHome.forEach(([x, y, z, p], i) => { bugPos[i * 3] = x + Math.sin(t * 0.5 + p) * 1.4; bugPos[i * 3 + 1] = y + Math.sin(t * 0.9 + p * 3) * 0.6 - (Math.sin(t * 1.3 + p * 5) > 0.55 ? 50 : 0); bugPos[i * 3 + 2] = z + Math.cos(t * 0.4 + p * 2) * 1.4; }); bugs.geometry.attributes.position.needsUpdate = true; } // out of sight = flashed off

      if ((callIn -= dt) <= 0) { callIn = 9 + Math.random() * 12; const m = monkeys[Math.floor(Math.random() * 5)]; if (LK.night < 0.5) audio.play(Math.random() < 0.5 ? 'jg_whoop' : 'jg_chatter', m.root.position, 0.3); }
      fx.step(dt);
    },

    // for tests
    debug: { items, monkeys, P, sched, group, elephant, tiger, gorilla, sloth, snake, croc, frog, birds, troop, flyObj, heads: { sHead, eHead, tHead, tJaw, cJaw, sArm, door, bridge } },

    dispose() {
      sched.active.clear();
      fx.dispose();
      for (const m of [...Object.values(troop), vines, bananas, links, foam, flowers, flies, eyes]) m.dispose();
      disposeObject(group);
      for (const m of [plantMat, animalMat, waterMat, glowMat, templeMat, eyeMat, proxyMat, fallMat, rainbowMat]) m.dispose();
      fallTex.dispose(); dot.dispose(); col.set(0);
    },
  };
}
