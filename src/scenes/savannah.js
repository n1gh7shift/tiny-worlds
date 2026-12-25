// African savannah round a waterhole: elephants drinking, zebras and wildebeest that stampede,
// giraffes at an acacia, lions on a kopje, hippos, flamingos, meerkats and more.
//
// Built for a weak GPU. Every animal is a small skeleton of plain Object3Ds (`rig`, which is never
// rendered); each kind of body part is ONE InstancedMesh that copies its matrices from the skeleton,
// so five zebras cost three draw calls and every tail in the scene shares one. All scenery that
// never moves is one merged mesh, and one polar ground mesh runs from the waterhole to the horizon.
// Each pose is worked out afresh every frame from idle motion plus "action" amounts that taps ease
// from 0 to 1 and back, so everything always returns exactly to rest.
//
// Extra preset keys: `water`, `sheen` (waterhole colour / glow), `cloud`, `eye`, `bigSun` (0..1),
// `fire` (campfire, 0..1), `fx` (tint on dust and spray), `glint` (eye size), `milky`,
// `mist` (moonlit haze added to the ground and scenery, so gold turns blue at night).
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh, mergeGeometries,
  makeParticles, makeScheduler, disposeObject, clamp01, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#1f6fd0', horizon: '#d3e6ea', el: 50, az: 52, sun: '#fff0cf', sunI: 2.75, disc: '#fff6d0',
    hemiSky: '#dbeaf6', hemiGround: '#d8a95a', hemiI: 1.25, stars: 0, glow: 0.35,
    water: '#3f93a8', sheen: '#0a2a34', cloud: '#ffffff', cloudGlow: '#4a5a66', eye: '#17100c', fx: '#ffffff',
    bigSun: 0, fire: 0, glint: 1, milky: 0, mist: '#000000',
  },
  sunset: {
    top: '#43215f', horizon: '#ff7d2e', el: 13, discEl: 4, az: -96, sun: '#ff9a48', sunI: 3.0, disc: '#ffe48c',
    hemiSky: '#e08a78', hemiGround: '#6e3440', hemiI: 0.95, stars: 0.12, glow: 0.85,
    water: '#a8583e', sheen: '#7a2f16', cloud: '#c8586a', cloudGlow: '#8a2f30', eye: '#1a0d0a', fx: '#ffb27a',
    bigSun: 1, fire: 0.75, glint: 1, milky: 0, mist: '#000000',
  },
  night: {
    top: '#050a28', horizon: '#23417c', el: 48, discEl: 14, az: -72, sun: '#8fb2ff', sunI: 1.5, disc: '#f2f5ff',
    hemiSky: '#4a70dc', hemiGround: '#34428a', hemiI: 1.8, stars: 1, glow: 0.2,
    water: '#3a62a0', sheen: '#101f48', cloud: '#2c3f74', cloudGlow: '#0a1230', eye: '#ffe98f', fx: '#7f93c8',
    bigSun: 0, fire: 1, glint: 1.35, milky: 0.9, mist: '#0b1a4a',
  },
};

const W = { x: -1, z: 1.5 };        // waterhole centre
const WATER_Y = -0.28;
const LOOP = { rx: 9.8, rz: 8.6 };  // the stampede's game trail round it
const RAD = Math.PI / 180;

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(4711);
  const jit = (color, amt = 0.05) => jitter(color, amt, rand);
  const wp = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

  // ---------------------------------------------------------- materials (our own; separate ones for
  // plain, instanced and instance-coloured meshes, so three never has to swap a material's program)
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const groundMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), propMat = lam(), instMat = lam(), tintMat = lam(), cloudsMat = lam({ fog: false });
  const waterMat = new THREE.MeshLambertMaterial({ color: '#3f93a8', flatShading: true });
  const eyeMat = new THREE.MeshBasicMaterial({ color: '#17100c' });
  const fireMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const sunMat = new THREE.MeshBasicMaterial({ color: '#ffe48c', fog: false, side: THREE.DoubleSide });
  const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // ---------------------------------------------------------- modelling helpers. Animals face +z.
  const bit = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z); // 20 triangles
  const gem = (color, sx, sy, sz, x, y, z) => prep(new THREE.OctahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);  // 8 triangles
  const slab = (color, sx, sy, sz, x, y, z, rx = 0) => prep(new THREE.BoxGeometry(sx, sy, sz), C(color)).rotateX(rx).translate(x, y, z);
  function rod(color, r0, r1, a, b, sides = 5, open = true) { // tapered stick from a (radius r0) to b (radius r1)
    const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b).sub(p), len = q.length();
    const g = prep(new THREE.CylinderGeometry(r1, r0, len, sides, 1, open), C(color)).translate(0, len / 2, 0);
    return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, q.normalize())).translate(...a);
  }
  // Skin stretched over oval rings [z, y, halfWidth, halfHeight]; colour is a hex or fn(ring, side, upness -1..1)
  function loft(pts, sides, color, amt = 0.035) {
    const n = pts.length, ring = [], pos = [], cols = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)], [z, y, w, h] = pts[i];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, tz = (b[0] - a[0]) / len, ty = (b[1] - a[1]) / len;
      ring.push(Array.from({ length: sides }, (_, j) => {
        const an = ((j + 0.5) / sides) * TAU, q = Math.sin(an) * h;
        return [Math.cos(an) * w, y + tz * q, z - ty * q];
      }));
    }
    const tri = (a, b, c, col) => { pos.push(...a, ...b, ...c); cols.push(col); };
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides, a = ring[i][j], b = ring[i][k], c = ring[i + 1][j], d = ring[i + 1][k];
      const col = jit(C(typeof color === 'function' ? color(i, j, Math.sin(((j + 1) / sides) * TAU)) : color), amt);
      tri(a, b, c, col); tri(b, d, c, col);
    }
    for (const [i, flip] of [[0, true], [n - 1, false]]) {
      const c = [0, pts[i][1], pts[i][0]], col = C(typeof color === 'function' ? color(Math.min(i, n - 2), 0, 0) : color);
      for (let j = 0; j < sides; j++) { const a = ring[i][j], b = ring[i][(j + 1) % sides]; if (flip) tri(c, b, a, col); else tri(c, a, b, col); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return paint(g, (c, i) => cols[i]);
  }
  function fine(pts, n) { // resample ring list smoothly to n + 1 rings, for stripes and patches
    const a = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], 0)));
    const b = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[2], p[3], 0)));
    return Array.from({ length: n + 1 }, (_, i) => { const p = a.getPoint(i / n), q = b.getPoint(i / n); return [p.x, p.y, q.x, q.y]; });
  }
  const both = (fn) => [fn(-1), fn(1)].flat(); // the same thing on the left and the right

  // ---------------------------------------------------------- ground
  // How far out from the water's edge: 1 = the shoreline
  function lake(x, z) {
    const dx = (x - W.x) / 1.14, dz = z - W.z, a = Math.atan2(dz, dx);
    return Math.hypot(dx, dz) / (4.15 + 0.35 * Math.sin(2 * a + 0.6) + 0.28 * Math.sin(3 * a + 2));
  }
  function heightAt(x, z) {
    const d = Math.hypot(x - W.x, z - W.z);
    let h = (vnoise(x * 0.13 + 3, z * 0.13 + 8) - 0.45) * 1.0 * smoothstep(9, 20, d) * (1 - smoothstep(45, 75, d));
    if (d < 9) h -= 1.05 * (1 - smoothstep(0.62, 1.3, lake(x, z)));
    return h;
  }
  const trail = (x, z) => Math.abs(Math.hypot((x - W.x) / LOOP.rx, (z - W.z) / LOOP.rz) - 1) * 9;
  function makeGround() {
    const seg = 56, radii = [0, 1.2, 2.4, 3.3, 3.9, 4.4, 4.9, 5.5, 6.3, 7.2, 8.2, 9.2, 10.3, 11.6, 13, 14.8, 17, 19.5, 22.5, 26, 31, 38, 48, 62, 82, 110, 150, 210, 300, 440];
    const pos = [], v = (ri, ai) => { const a = ((ai + (ri % 2) * 0.5) / seg) * TAU, r = radii[ri], x = W.x + Math.cos(a) * r, z = W.z + Math.sin(a) * r; return [x, heightAt(x, z), z]; };
    for (let ri = 0; ri < radii.length - 1; ri++) for (let ai = 0; ai < seg; ai++) {
      const a = v(ri, ai), b = v(ri, ai + 1), c = v(ri + 1, ai), d = v(ri + 1, ai + 1);
      if (ri % 2) { pos.push(...a, ...b, ...d, ...a, ...d, ...c); } else { if (ri) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const gold = C('#dda63c'), straw = C('#ecc566'), dry = C('#c98f38'), olive = C('#a99c44'), dirt = C('#c08a55'), mud = C('#7d5937'), wet = C('#54402c');
    paint(g, (c) => {
      const d = lake(c.x, c.z), n = vnoise(c.x * 0.16 + 5, c.z * 0.16 + 9), m = vnoise(c.x * 0.45 + 30, c.z * 0.45);
      const col = gold.clone().lerp(straw, smoothstep(0.35, 0.75, n)).lerp(dry, 0.7 * smoothstep(0.6, 0.85, m));
      if (vnoise(c.x * 0.07 + 60, c.z * 0.07 + 2) > 0.62) col.lerp(olive, 0.55);
      col.lerp(dirt, 0.65 * (1 - smoothstep(0.7, 1.9, trail(c.x, c.z))));
      if (d < 2.2) col.lerp(mud, 1 - smoothstep(1.1, 1.75, d));
      if (d < 1.2) col.lerp(wet, 1 - smoothstep(0.95, 1.12, d));
      return jit(col, Math.hypot(c.x, c.z) < 40 ? 0.035 : 0.02);
    });
    g.computeVertexNormals();
    return mesh(g, groundMat, false, true);
  }
  const ground = makeGround();
  group.add(ground);

  const water = (() => {
    const pos = [], n = 26, rs = [0, 0.35, 0.68, 1.06];
    const v = (ri, ai) => {
      const a = ((ai + (ri % 2) * 0.5) / n) * TAU, r = rs[ri] * (4.15 + 0.35 * Math.sin(2 * a + 0.6) + 0.28 * Math.sin(3 * a + 2));
      return [Math.cos(a) * r * 1.14, 0, Math.sin(a) * r];
    };
    for (let ri = 0; ri < rs.length - 1; ri++) for (let ai = 0; ai < n; ai++) {
      const a = v(ri, ai), b = v(ri, ai + 1), c = v(ri + 1, ai), d = v(ri + 1, ai + 1);
      if (ri % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else { if (ri) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, waterMat);
    m.position.set(W.x, WATER_Y, W.z);
    m.receiveShadow = true;
    group.add(m);
    return m;
  })();

  // ---------------------------------------------------------- static scenery, merged into one mesh (plus far scenery)
  const solids = [], far = [];
  const put = (list, geoms, x, z, ry = 0, s = 1, y = heightAt(x, z)) => { for (const g of geoms) list.push(g.scale(s, s, s).rotateY(ry).translate(x, y, z)); };

  function boulder(color, sx, sy, sz, x, y, z, ry = 0) { // flat-topped rounded rock
    const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i), b = p.getY(i), c = p.getZ(i), k = 0.86 + 0.32 * vnoise(a * 2.1 + x + 20, c * 2.1 + b * 2 + z + 20);
      p.setXYZ(i, a * k, Math.min(b * 1.1, 0.72), c * k);
    }
    const o = prep(g).scale(sx, sy, sz).rotateY(ry).translate(x, y, z);
    o.computeVertexNormals();
    return paint(o, (c) => jit(C(color).lerp(C('#e3b27c'), c.y > y + sy * 0.6 ? 0.5 : 0), 0.08));
  }
  // The kopje. ROCK tops are where the lions stand.
  const KOPJE = { x: 14.4, z: -2.6 };
  solids.push(
    boulder('#b07a52', 3.1, 3.3, 2.5, KOPJE.x + 0.4, 0.1, KOPJE.z - 0.5, 0.3), boulder('#a06c4a', 2.3, 1.75, 1.9, KOPJE.x - 2.0, 0, KOPJE.z + 1.5, -0.2),
    boulder('#96644a', 1.7, 2.5, 1.7, KOPJE.x + 3.0, 0, KOPJE.z + 0.9, 1), boulder('#a8734e', 1.2, 0.9, 1.1, KOPJE.x + 1.0, 0, KOPJE.z + 3.1, 0.5),
    boulder('#a8734e', 0.7, 0.6, 0.6, KOPJE.x - 3.9, 0, KOPJE.z + 2.9, 0.5), boulder('#9a6848', 1.6, 1.8, 1.5, KOPJE.x - 1.6, 0, KOPJE.z - 2.2, 2),
    boulder('#b07a52', 1.9, 0.75, 1.5, -13.6, 0, 1.3, 0.4), // the cheetah's lookout
    boulder('#a06c4a', 0.8, 0.6, 0.7, -11.9, 0, 3.4, 0.4), boulder('#a06c4a', 0.9, 0.5, 0.8, 4.6, 0, 13.4, 0.4),
  );
  const LION_Y = 0.1 + 3.3 * 0.72, LEDGE_Y = 1.75 * 0.72, LOOKOUT_Y = 0.75 * 0.72;

  // Termite mounds
  const MOUNDS = [[-7.6, -13.2, 1.15], [7.0, -10.2, 0.95], [16.6, 4.6, 0.8]];
  for (const [x, z, s] of MOUNDS) {
    const g = [];
    for (const [dx, dz, h, r] of [[0, 0, 3.1, 0.75], [0.6, 0.25, 2.0, 0.5], [-0.5, 0.35, 1.5, 0.5], [0.1, -0.5, 1.9, 0.45]]) {
      const c = new THREE.CylinderGeometry(r * 0.16, r, h, 6, 4, true), p = c.attributes.position;
      for (let i = 0; i < p.count; i++) { const k = 0.8 + 0.5 * vnoise(p.getX(i) * 3 + 9, p.getY(i) * 2.2 + p.getZ(i) * 2 + 20); p.setX(i, p.getX(i) * k + dx); p.setZ(i, p.getZ(i) * k + dz); }
      g.push(paint(prep(c).translate(0, h / 2 - 0.1, 0), () => jit(C('#b5613a'), 0.1)));
    }
    put(solids, g, x, z, x, s);
  }

  // Acacias: trunks are static, the flat canopies are instanced so they can shake
  // kept whole inside the shadow map (+-20), or a low sun draws a stray line from the clipped edge
  const ACACIAS = [[-14.4, -10.6, 1.22, 0.4], [1.0, -15.5, 1.0, 1.9], [15.9, -12.2, 0.92, 3.3], [-16.6, 13.2, 0.85, 5], [16.8, 13.8, 0.72, 0.9]];
  const PADS = [[0, 5.3, 0, 2.5], [1.9, 4.75, 0.9, 1.7], [-1.8, 4.9, -0.7, 1.75], [0.5, 4.6, -1.9, 1.5], [-0.8, 4.55, 1.8, 1.45]];
  function acaciaWood() {
    const c = '#6b4a34', fork = [0.15, 2.1, 0];
    return [rod(c, 0.36, 0.22, [0, -0.2, 0], fork, 6), ...PADS.map(([x, y, z]) => rod(c, 0.17, 0.07, fork, [x * 0.75, y - 0.2, z * 0.75], 4)),
      rod(c, 0.5, 0.24, [0, -0.15, 0], [0, 0.6, 0], 6)];
  }
  function pad(r, x, y, z, sides = 9) { // flat-bottomed cushion of leaves
    const h = r * 0.24, rings = [[r * 0.72, -h * 0.55], [r, 0], [r * 0.6, h * 0.8]], pos = [], up = [];
    const at = (i, j) => { const a = ((j + i * 0.5) / sides) * TAU, k = rings[i][0] * (0.88 + 0.24 * vnoise(j % sides * 1.7 + x * 3 + 50, i * 2 + z + 50)); return [x + Math.cos(a) * k, y + rings[i][1], z + Math.sin(a) * k]; };
    const tri = (a, b, c, u) => { pos.push(...a, ...b, ...c); up.push(u); };
    for (let j = 0; j < sides; j++) {
      for (let i = 0; i < 2; i++) { tri(at(i, j), at(i + 1, j), at(i, j + 1), i); tri(at(i, j + 1), at(i + 1, j), at(i + 1, j + 1), i); }
      tri(at(2, j), [x, y + h, z], at(2, j + 1), 2); tri(at(0, j + 1), [x, y - h * 0.3, z], at(0, j), 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return paint(g, (c, i) => jit(C(['#4f6a2c', '#6f8d38', '#8fa945'][up[i]]), 0.09));
  }
  const canopyGeom = mergeGeometries(PADS.map(([x, y, z, r]) => pad(r, x, y, z)));
  for (const [x, z, s, ry] of ACACIAS) put(solids, acaciaWood(), x, z, ry, s);

  // Baobab
  const BAOBAB = { x: 9.6, z: -14.2, h: 7 };
  {
    const c = (i) => (i % 2 ? '#a98a78' : '#9c7d6c');
    const g = [prep(new THREE.CylinderGeometry(1.15, 1.75, 4.6, 9, 4, true)).translate(0, 2.2, 0)];
    const p = g[0].attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 1 + 0.14 * Math.sin(p.getY(i) * 1.6) + 0.14 * vnoise(p.getX(i) + 9, p.getZ(i) * 1.3 + 9); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
    paint(g[0], (q, i) => jit(C(c(i >> 1)), 0.05));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + 0.3, r = 1.7 + (i % 3) * 0.5, tip = [Math.cos(a) * r * 1.35, 6.1 + (i % 3) * 0.5, Math.sin(a) * r * 1.35], elbow = [Math.cos(a) * r, 5.1, Math.sin(a) * r];
      g.push(rod(c(i), 0.6, 0.27, [Math.cos(a) * 0.5, 4.0, Math.sin(a) * 0.5], elbow, 5), rod(c(i), 0.27, 0.08, elbow, tip, 4), rod(c(i), 0.16, 0.05, elbow, [tip[0] * 1.35, 5.7, tip[2] * 1.35], 3),
        bit('#7f9a3f', 0.75, 0.32, 0.75, tip[0], tip[1] + 0.1, tip[2]), gem('#93ab4c', 0.6, 0.3, 0.6, tip[0] * 1.35, 5.8, tip[2] * 1.35));
      const b = a + 0.4; g.push(rod(c(i + 1), 0.42, 0.1, [Math.cos(b) * 1.35, 0.75, Math.sin(b) * 1.35], [Math.cos(b) * 2.6, -0.1, Math.sin(b) * 2.6], 4)); // roots
    }
    g.push(rod('#a98a78', 1.2, 0.5, [0, 4.45, 0], [0, 5.3, 0], 8, false));
    put(solids, g, BAOBAB.x, BAOBAB.z, 0.4, 1);
  }

  // Meerkat burrows, campfire stones and logs
  const MEERKATS = [[-7.0, 13.1], [-5.3, 14.2], [-3.6, 13.0], [-1.9, 14.1], [-0.3, 13.1]];
  for (const [x, z] of MEERKATS) {
    const y = heightAt(x, z);
    solids.push(prep(new THREE.CylinderGeometry(0.42, 0.85, 0.42, 8, 1, true), jit(C('#b57f4c'), 0.05)).translate(x, y + 0.16, z), prep(new THREE.CircleGeometry(0.44, 8), C('#4a2f1e')).rotateX(-Math.PI / 2).translate(x, y + 0.33, z));
  }
  const FIRE = { x: -10.4, z: 11.5 };
  FIRE.y = heightAt(FIRE.x, FIRE.z);
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; solids.push(bit('#8b7d74', 0.27, 0.2, 0.24, FIRE.x + Math.cos(a) * 0.95, FIRE.y + 0.1, FIRE.z + Math.sin(a) * 0.95)); }
  for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.4; solids.push(rod('#5d3d27', 0.12, 0.1, [FIRE.x + Math.cos(a) * 0.75, FIRE.y + 0.1, FIRE.z + Math.sin(a) * 0.75], [FIRE.x - Math.cos(a) * 0.1, FIRE.y + 0.75, FIRE.z - Math.sin(a) * 0.1], 5, false)); }

  // Reeds round the bank, leaving gaps where the animals drink
  const blade = (list, color, x, y, z, h, lean, a, w) => {
    const g = new THREE.BufferGeometry(), c = Math.cos(a), s = Math.sin(a);
    g.setAttribute('position', new THREE.Float32BufferAttribute([x - c * w, y, z - s * w, x + c * w, y, z + s * w, x + s * lean, y + h, z - c * lean], 3));
    g.computeVertexNormals();
    list.push(paint(g, () => color));
  };
  for (let i = 0; i < 16; i++) {
    const a = [0.15, 0.3, 0.6, 0.72, 1.8, 1.95, 2.1, 4.5, 4.65, 4.8, 5.75, 5.9, 6.05, 2.25, 0.45, 5.6][i], x0 = W.x + Math.cos(a) * 5.0, z0 = W.z + Math.sin(a) * 4.35;
    for (let k = 0; k < 8; k++) blade(solids, jit(C('#7d9440'), 0.16), x0 + (rand() - 0.5) * 0.8, -0.35, z0 + (rand() - 0.5) * 0.7, 1.1 + rand() * 0.8, (rand() - 0.5) * 0.5, rand() * 3, 0.06);
    if (i % 2) { const h = 1.3 + rand() * 0.4; solids.push(rod('#7d9440', 0.02, 0.02, [x0, -0.3, z0], [x0, h, z0], 3), rod('#6e4225', 0.07, 0.07, [x0, h, z0], [x0, h + 0.35, z0], 5)); }
  }

  // Far scenery: hills, a snow-capped mountain and lone acacias, all softened by the fog
  function ridge(x, z, r, h, colors, snow = 0) {
    const g = new THREE.CylinderGeometry(r * (snow ? 0.2 : 0.3), r, h, snow ? 20 : 11, snow ? 8 : 4, true), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / h + 0.5, an = Math.atan2(p.getZ(i), Math.abs(p.getX(i)) < 1e-6 ? 0 : p.getX(i)), k = (snow ? 1 - 0.3 * Math.sin(y * Math.PI) : 1 + 0.25 * Math.sin(y * Math.PI)) * (0.86 + 0.3 * vnoise(Math.cos(an) * 2.2 + x, Math.sin(an) * 2.2 + y * 2 + 40));
      p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k * 0.8); p.setY(i, y * h - 1.2);
    }
    const o = prep(g), cap = prep(new THREE.ConeGeometry(r * (snow ? 0.21 : 0.31), h * 0.09, snow ? 20 : 11, 1, true)).scale(1, 1, 0.8).translate(0, h * 1.03 - 1.2, 0);
    for (const q of [o, cap]) { paint(q, (c) => (snow && c.y > h * (snow + 0.1 * Math.sin(Math.atan2(c.z, c.x) * 7) + 0.06 * Math.sin(Math.atan2(c.z, c.x) * 3)) ? C('#fdfdff') : jit(C(colors[0]).lerp(C(colors[1]), clamp01(c.y / h)), 0.06))); q.translate(x, 0, z); far.push(q); }
  }
  ridge(112, -258, 125, 50, ['#7d86a0', '#5d6b96'], 0.66);
  for (const [a, d, r, h] of [[-122, 215, 46, 13], [-108, 235, 40, 9], [-96, 225, 52, 11], [-58, 200, 48, 12], [-35, 190, 44, 16], [-5, 210, 60, 14], [35, 200, 55, 18], [70, 220, 60, 12], [110, 205, 62, 20], [150, 200, 48, 13], [185, 215, 56, 17], [215, 205, 44, 12]])
    ridge(Math.cos(a * RAD) * d, Math.sin(a * RAD) * d, r, h, ['#b5964e', '#8f8a5a']);
  function farTree(x, z, s) {
    const c = '#5a4030', g = [rod(c, 0.32, 0.18, [0, -0.3, 0], [0.1, 2.4, 0], 4), rod(c, 0.16, 0.08, [0.1, 2.4, 0], [1.7, 4.4, 0], 3), rod(c, 0.16, 0.08, [0.1, 2.4, 0], [-1.6, 4.7, 0.3], 3), pad(2.9, -0.5, 5.2, 0, 8), pad(1.9, 1.9, 4.6, -0.3, 6)];
    put(far, g, x, z, x * 1.3, s);
  }
  for (const [x, z, s] of [[-12, -46, 1.35], [-31, -38, 1.0], [23, -44, 1.05], [40, -52, 1.2], [6, -70, 1.1], [-48, -62, 1.3], [-26, -84, 1.2], [58, -80, 1.4], [52, -8, 1.2], [60, 28, 1.3], [28, 52, 1.2], [-18, 60, 1.2], [-52, 36, 1.3], [-55, -12, 1.1], [2, 82, 1.4], [-75, 5, 1.4]]) farTree(x, z, s);

  // Grass: clumps of solid blades, kept off the water, the trail and the animals' feet
  const grass = [];
  for (let i = 0; i < 540; i++) {
    const a = rand() * TAU, r = 6 + Math.pow(rand(), 0.8) * 34, x = W.x + Math.cos(a) * r, z = W.z + Math.sin(a) * r;
    if (lake(x, z) < 1.5 || trail(x, z) < 1.7 || Math.hypot(x - KOPJE.x, z - KOPJE.z) < 4 || Math.hypot(x - FIRE.x, z - FIRE.z) < 1.8) continue;
    const y = heightAt(x, z) - 0.05, h = (0.4 + rand() * 0.45) * (r > 20 ? 1.35 : 1), col = C(['#f0cf74', '#dcae48', '#c8953a', '#b9a24a'][i % 4]);
    for (let k = 0; k < 4; k++) blade(grass, jit(col, 0.1), x + (rand() - 0.5) * 0.5, y, z + (rand() - 0.5) * 0.5, h * (0.6 + rand() * 0.6), (rand() - 0.5) * 0.5, rand() * 3.1, 0.055 * (r > 20 ? 1.4 : 1));
  }

  const scenery = mesh(mergeGeometries(solids), propMat, true, true);
  group.add(scenery, mesh(mergeGeometries([...far, ...grass]), propMat, false, true));

  // Clouds
  const clouds = (() => {
    const g = [];
    for (const [a, d, y, s] of [[-128, 260, 50, 0.9], [-103, 330, 62, 1.0], [-48, 260, 56, 0.9], [-15, 270, 66, 1.2], [25, 260, 54, 1.0], [75, 280, 70, 1.3], [130, 260, 56, 1.0], [180, 270, 68, 1.2]])
      for (const [dx, dy, r, h] of [[0, 0, 22, 7], [-19, -1.5, 14, 4.5], [15, 1.5, 15, 6.5]]) {
        const b = new THREE.IcosahedronGeometry(1, 1), p = b.attributes.position;
        for (let i = 0; i < p.count; i++) p.setY(i, Math.max(p.getY(i), -0.25));
        g.push(prep(b, C('#ffffff')).scale(r * s, h * s, r * 0.6 * s).translate(dx * s, y + dy * s, -d).rotateY(-(a + 90) * RAD));
      }
    const m = mesh(mergeGeometries(g), cloudsMat, false, false);
    group.add(m);
    return m;
  })();

  // The huge setting sun, a disc just behind the host's own sun
  const bigSun = new THREE.Mesh(new THREE.CircleGeometry(40, 40), sunMat);
  bigSun.visible = false;
  group.add(bigSun);

  // Milky Way: extra stars in a band
  const milkyMat = new THREE.PointsMaterial({ vertexColors: true, size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  const milky = (() => {
    const pos = [], col = [], axis = new THREE.Vector3(0.75, 0.6, 0.12).normalize(), u = new THREE.Vector3().crossVectors(axis, UP).normalize(), v = new THREE.Vector3().crossVectors(axis, u);
    for (let i = 0; i < 2200; i++) {
      const a = rand() * TAU, off = (rand() + rand() + rand() - 1.5) * 0.26;
      wp.set(0, 0, 0).addScaledVector(u, Math.cos(a)).addScaledVector(v, Math.sin(a)).addScaledVector(axis, off).normalize();
      if (wp.y < 0.04) continue;
      pos.push(wp.x * 440, wp.y * 440, wp.z * 440);
      const b = 0.35 + rand() * 0.65, c = C(['#ffffff', '#cfdcff', '#ffe9c8', '#d9c8ff'][i % 4]).multiplyScalar(b); col.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.Points(g, milkyMat);
    m.visible = false; group.add(m);
    return m;
  })();

  // Fireflies over the reeds and grass
  const FLIES = 46, flyPos = new Float32Array(FLIES * 3), flySeed = Array.from({ length: FLIES }, () => { const a = rand() * TAU, r = 4.5 + rand() * 11; return [W.x + Math.cos(a) * r, 0.7 + rand() * 1.5, W.z + Math.sin(a) * r, rand() * 9]; });
  const flyMat = new THREE.PointsMaterial({ color: '#e6ff7a', size: 3.4, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  const flies = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(flyPos, 3)), flyMat);
  flies.frustumCulled = false; flies.visible = false;
  group.add(flies);

  // Flames
  const flames = new THREE.Mesh(mergeGeometries([
    prep(new THREE.ConeGeometry(0.5, 1.6, 6, 1, true), C('#ff6a1c')).translate(0, 0.8, 0), prep(new THREE.ConeGeometry(0.3, 1.1, 5, 1, true), C('#ff8f24')).translate(0.33, 0.5, 0.12),
    prep(new THREE.ConeGeometry(0.3, 1.0, 5, 1, true), C('#ff7a1c')).translate(-0.32, 0.45, 0.08), prep(new THREE.ConeGeometry(0.24, 0.95, 5, 1, true), C('#ffe27a')).translate(0.05, 0.42, 0.36),
  ]), fireMat);
  flames.position.set(FIRE.x, FIRE.y + 0.15, FIRE.z);
  group.add(flames);

  // ---------------------------------------------------------- the skeletons and their instanced parts
  const rig = new THREE.Object3D(); // never added to the scene, so three does not walk it twice
  const node = (parent, x = 0, y = 0, z = 0, ry = 0, s = 1) => { const o = new THREE.Object3D(); o.rotation.order = 'YXZ'; o.position.set(x, y, z); o.rotation.y = ry; o.scale.setScalar(s); parent.add(o); return o; };
  const batches = [];
  function batch(geoms, nodes, { cast = true, colors = null, mat = colors ? tintMat : instMat } = {}) {
    const m = new THREE.InstancedMesh(Array.isArray(geoms) ? mergeGeometries(geoms) : geoms, mat, nodes.length);
    m.frustumCulled = false; m.castShadow = cast;
    m.instanceMatrix.array.fill(0);
    if (colors) colors.forEach((c, i) => m.setColorAt(i, C(c)));
    group.add(m);
    batches.push({ m, nodes });
    return m;
  }
  function pushBatches(from, step) {
    rig.updateMatrixWorld();
    for (let b = from; b < batches.length; b += step) {
      const { m, nodes } = batches[b], arr = m.instanceMatrix.array;
      let dirty = false;
      for (let i = 0; i < nodes.length; i++) {
        const e = nodes[i].matrixWorld.elements, o = i * 16;
        for (let k = 0; k < 16; k++) if (Math.abs(arr[o + k] - e[k]) > 1e-4) { arr[o + k] = e[k]; dirty = true; }
      }
      if (dirty) m.instanceMatrix.needsUpdate = true;
    }
  }
  const homes = [];
  function stand(x, z, ry, s, y = heightAt(x, z)) { // an animal's root, remembering where it lives
    const o = node(rig, x, y, z, ry, s);
    o.userData.home = { x, y, z, ry };
    homes.push(o);
    return o;
  }
  const goHome = (o) => { const h = o.userData.home; o.position.set(h.x, h.y, h.z); o.rotation.set(0, h.ry, 0); };
  const tails = [], tailCol = [], eyes = [], wings = [], wingCol = [], legs = [], legCol = [];
  const addTail = (parent, y, z, color, sx, len) => { const o = node(parent, 0, y, z); o.scale.set(sx, len, sx); o.userData.phase = tails.length * 1.7; tails.push(o); tailCol.push(color); return o; };
  let blinkNo = 0;
  function addEyes(parent, x, y, z, r) { const ph = blinkNo++; for (const sd of [-1, 1]) { const o = node(parent, sd * x, y, z); o.userData.r = r; o.userData.phase = ph; eyes.push(o); } }
  const addLeg = (parent, x, y, z, color, w, len) => { const o = node(parent, x, y, z); o.scale.set(w, len, w); legs.push(o); legCol.push(color); return o; };

  // ---- elephants
  const G1 = '#968f9b', G2 = '#7f7886', IV = '#fff4dc';
  const ELE = [[-3.6, -4.1, 0.5, 1.2], [-7.6, 0.6, 1.5, 0.98], [-6.2, 4.9, 2.2, 0.56]];
  const elephants = ELE.map(([x, z, ry, s], i) => {
    const root = stand(x, z, ry, s), body = node(root), head = node(body, 0, 2.95, 1.55, 0, i === 2 ? 1.22 : 1);
    const ears = [-1, 1].map((sd) => { const o = node(head, sd * 0.55, 0.35, 0.05); o.scale.x = sd; return o; });
    const trunk = []; let p = head;
    for (let k = 0; k < 6; k++) { p = k ? node(p, 0, -0.52, 0, 0, 0.87) : node(p, 0, -0.32, 0.72); trunk.push(p); }
    const tip = node(p, 0, -0.55, 0);
    addTail(body, 2.45, -1.75, G2, 1.5, 1.25);
    addEyes(head, 0.56, 0.28, 0.55, 0.085);
    return { root, body, head, ears, trunk, tip, lift: 0, flap: 0, hop: 0 };
  });
  batch([
    loft([[-1.8, 2.1, 0.3, 0.4], [-1.55, 2.2, 0.85, 0.92], [-0.8, 2.35, 1.14, 1.2], [0.2, 2.35, 1.12, 1.12], [1.0, 2.45, 0.9, 1.0], [1.5, 2.65, 0.55, 0.68]], 9, (i, j, u) => (u < -0.5 ? G2 : G1)),
    ...both((x) => [-1.1, 0.9].flatMap((z) => [rod(G2, 0.4, 0.44, [x * 0.6, 0, z], [x * 0.58, 1.9, z], 7), ...[-0.18, 0, 0.18].map((d) => gem('#e6d9cb', 0.09, 0.09, 0.07, x * 0.6 + d, 0.09, z + 0.36))])),
  ], elephants.map((e) => e.body));
  batch([
    loft([[-0.55, 0.05, 0.42, 0.5], [-0.15, 0.18, 0.7, 0.84], [0.3, 0.1, 0.66, 0.78], [0.68, -0.12, 0.42, 0.52], [0.84, -0.26, 0.28, 0.32]], 8, (i, j, u) => (u < -0.5 ? G2 : G1)),
    ...both((x) => [rod(IV, 0.11, 0.09, [x * 0.34, -0.42, 0.55], [x * 0.46, -0.95, 0.95], 5), rod(IV, 0.09, 0.02, [x * 0.46, -0.95, 0.95], [x * 0.42, -1.05, 1.5], 5)]),
  ], elephants.map((e) => e.head));
  batch((() => { // one ear, a flat fan with a pinkish lining; the left one is mirrored
    const rim = [[0, 0.45], [0.45, 0.62], [0.95, 0.5], [1.2, 0.1], [1.1, -0.45], [0.75, -0.95], [0.4, -0.75], [0, -0.35]], pos = [];
    for (let i = 0; i < rim.length; i++) { const a = rim[i], b = rim[(i + 1) % rim.length]; for (const [z, d] of [[0, 0], [0.05, 0]]) pos.push(0.5, -0.1, z + 0.08, a[0], a[1], z + d - a[0] * 0.18, b[0], b[1], z + d - b[0] * 0.18); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return paint(g, (c, i) => jit(C(i % 2 ? '#b58f98' : G1), 0.04));
  })(), elephants.flatMap((e) => e.ears));
  batch([rod(G1, 0.3, 0.255, [0, 0.06, 0], [0, -0.58, 0], 7, false)], elephants.flatMap((e) => e.trunk));

  // ---- giraffes
  const GOLD = '#f0bd62', PATCH = '#a65d2a';
  const patches = (i, j) => ((i * 7 + j * 5 + ((i * j) % 3)) % 3 === 0 ? GOLD : (i + j) % 4 === 0 ? GOLD : PATCH);
  const giraffes = [[-10.6, -10.9, -1.25, 1.0], [-15.6, -5.6, 1.25, 0.84]].map(([x, z, ry, s]) => {
    const root = stand(x, z, ry, s), body = node(root), neck = node(body, 0, 3.75, 0.85), head = node(neck, 0, 2.95, 0.45);
    addTail(body, 3.35, -1.05, GOLD, 0.9, 1.3);
    addEyes(head, 0.24, 0.12, 0.2, 0.07);
    return { root, body, neck, head, bow: 0, reach: 0 };
  });
  batch([
    loft(fine([[-1.1, 3.05, 0.25, 0.3], [-0.8, 3.15, 0.52, 0.56], [0, 3.35, 0.6, 0.7], [0.7, 3.6, 0.52, 0.7], [1.1, 3.85, 0.3, 0.42]], 8), 9, (i, j, u) => (u < -0.7 ? '#fbe3b0' : patches(i, j))),
    ...both((x) => [-0.75, 0.72].flatMap((z) => [rod(GOLD, 0.115, 0.2, [x * 0.33, 0.1, z], [x * 0.33, 3.0, z], 6), rod(PATCH, 0.155, 0.17, [x * 0.33, 1.5, z], [x * 0.33, 1.95, z], 6), rod(PATCH, 0.18, 0.2, [x * 0.33, 2.3, z], [x * 0.33, 2.75, z], 6), rod('#5a3c22', 0.15, 0.12, [x * 0.33, 0, z], [x * 0.33, 0.22, z], 6)])),
  ], giraffes.map((g) => g.body));
  batch([
    loft(fine([[-0.05, -0.35, 0.34, 0.45], [0.14, 0.5, 0.28, 0.33], [0.27, 1.3, 0.22, 0.26], [0.37, 2.1, 0.19, 0.22], [0.45, 2.95, 0.17, 0.2]], 9), 7, patches),
    rod('#8a4a1f', 0.09, 0.06, [0, 0.35, -0.24], [0, 2.95, 0.23], 4),
  ], giraffes.map((g) => g.neck));
  batch([
    loft([[-0.24, 0.02, 0.15, 0.18], [0.08, 0.04, 0.23, 0.25], [0.5, -0.1, 0.16, 0.17], [0.8, -0.2, 0.15, 0.14]], 7, (i) => (i > 1 ? '#fbe3b0' : GOLD)),
    ...both((x) => [rod(GOLD, 0.045, 0.04, [x * 0.1, 0.22, 0], [x * 0.13, 0.55, -0.06], 4), gem('#4a2a18', 0.08, 0.08, 0.08, x * 0.13, 0.58, -0.06), rod(GOLD, 0.09, 0.02, [x * 0.2, 0.14, -0.05], [x * 0.52, 0.24, -0.12], 4), gem('#6b3d22', 0.03, 0.03, 0.03, x * 0.08, -0.14, 0.82)]),
  ], giraffes.map((g) => g.head));

  // ---- the running herd: zebras (with a foal) in front, wildebeest behind
  const BK = '#201a1c', WH = '#faf5ea';
  // [angle round the loop (deg), distance out from the trail, heading, size]; order = running order
  const HERD = [
    ['zebra', 98, 0.9, 1.4, 1.16], ['zebra', 66, -0.4, 1.75, 1.12], ['zebra', 45, 0.6, -1.95, 1.2], ['zebra', 14, 0.2, -0.6, 1.12], ['foal', 64, 2.6, 1.9, 0.68],
    ['gnu', -32, 0.5, 2.6, 1.1], ['gnu', -50, -0.5, -1.4, 1.18], ['gnu', -68, 0.7, 1.7, 1.05], ['gnu', -88, -0.2, -1.8, 1.14],
  ];
  function loopAt(th, lat, out) { return out.set(W.x + (LOOP.rx + lat) * Math.cos(th), 0, W.z + (LOOP.rz + lat) * Math.sin(th)); }
  const herd = HERD.map(([kind, deg, lat, ry, s], i) => {
    loopAt(deg * RAD, lat, wp);
    const gnu = kind === 'gnu', root = stand(wp.x, wp.z, ry, s), body = node(root), neck = node(body, 0, gnu ? 1.62 : 1.55, gnu ? 0.8 : 0.72);
    const lg = [[-0.24, -0.72], [0.24, -0.72], [-0.24, 0.66], [0.24, 0.66]].map(([x, z]) => (gnu ? addLeg(body, x, 1.25, z, '#5a4e48', 0.92, 1.25) : node(body, x, 1.25, z)));
    if (gnu) { addTail(body, 1.55, -0.98, '#4a3f3a', 1.2, 1.1); addEyes(neck, 0.2, 0.02, 0.5, 0.06); } else { addTail(body, 1.6, -0.98, WH, 1, 0.95); addEyes(neck, 0.185, 0.93, 0.66, 0.06); }
    return { kind, root, body, neck, legs: lg, th: deg * RAD, lat, i, gait: 0, phase: i * 1.3, graze: 1, hop: 0 };
  });
  const zebras = herd.filter((h) => h.kind !== 'gnu'), gnus = herd.filter((h) => h.kind === 'gnu');
  batch([
    loft(fine([[-1.02, 1.42, 0.2, 0.26], [-0.86, 1.42, 0.41, 0.44], [-0.25, 1.36, 0.46, 0.46], [0.4, 1.42, 0.44, 0.47], [0.95, 1.62, 0.28, 0.42]], 17), 9, (i, j, u) => (u < -0.85 ? WH : i % 2 ? WH : BK), 0),
  ], zebras.map((h) => h.body));
  batch((() => {
    const nk = fine([[-0.08, -0.2, 0.27, 0.38], [0.2, 0.32, 0.21, 0.3], [0.46, 0.86, 0.17, 0.24]], 9), g = [
      loft(nk, 8, (i) => (i % 2 ? WH : BK), 0),
      loft(fine([[0.3, 0.92, 0.15, 0.19], [0.55, 0.92, 0.2, 0.23], [0.88, 0.7, 0.145, 0.165], [1.12, 0.53, 0.125, 0.13]], 7), 8, (i) => (i > 4 ? '#3a2e2e' : i % 2 ? BK : WH), 0),
      ...both((x) => [rod(WH, 0.075, 0.05, [x * 0.12, 1.08, 0.38], [x * 0.17, 1.28, 0.34], 4), rod(BK, 0.055, 0.01, [x * 0.17, 1.28, 0.34], [x * 0.19, 1.4, 0.32], 4)]),
    ];
    // upright brush of a mane, striped to match
    for (let i = 0; i < 9; i++) { const f = i / 8, z = lerp(-0.4, 0.34, f), y = lerp(0.1, 1.13, f); g.push(slab(i % 2 ? WH : BK, 0.09, 0.3, 0.17, 0, y + 0.07, z - 0.07, -0.95)); }
    g.push(slab(BK, 0.09, 0.22, 0.1, 0, 1.2, 0.46, 0.2));
    return g;
  })(), zebras.map((h) => h.neck));
  batch((() => { // leg: hangs down from the hip, one unit long, banded
    const g = prep(new THREE.CylinderGeometry(0.16, 0.075, 1.3, 5, 7, true)).translate(0, -0.62, 0);
    return [paint(g, (c) => { const b = Math.floor((-c.y + 0.03) / 1.3 * 7); return C(b >= 6 ? '#3a2e2e' : b % 2 ? BK : WH); }), slab('#2a2020', 0.17, 0.12, 0.2, 0, -1.19, 0.02)];
  })(), zebras.flatMap((h) => h.legs));
  const GN = '#927f73', GN2 = '#584a44', FACE = '#2b2423';
  batch([
    loft(fine([[-1.02, 1.3, 0.2, 0.26], [-0.8, 1.36, 0.37, 0.4], [-0.1, 1.42, 0.43, 0.5], [0.5, 1.6, 0.44, 0.6], [0.95, 1.62, 0.3, 0.46]], 8), 8, (i, j, u) => (u > 0.8 ? GN2 : i > 3 && i % 2 ? GN2 : GN)),
  ], gnus.map((h) => h.body));
  batch([
    loft([[-0.12, 0, 0.27, 0.38], [0.25, 0.04, 0.2, 0.3], [0.55, -0.08, 0.2, 0.24], [0.95, -0.46, 0.135, 0.16], [1.12, -0.64, 0.155, 0.13]], 7, (i) => (i > 1 ? FACE : GN)),
    slab(FACE, 0.08, 0.3, 0.75, 0, 0.32, 0, 0.05), slab('#d8c39a', 0.1, 0.42, 0.5, 0, -0.42, 0.3, 0.5), // mane, beard
    ...both((x) => [rod('#3b3230', 0.085, 0.07, [x * 0.08, 0.16, 0.5], [x * 0.42, 0.04, 0.55], 5), rod('#4b413c', 0.07, 0.055, [x * 0.42, 0.04, 0.55], [x * 0.56, 0.24, 0.55], 5), rod('#6b5e55', 0.055, 0.01, [x * 0.56, 0.24, 0.55], [x * 0.4, 0.52, 0.52], 4), rod(GN, 0.07, 0.01, [x * 0.16, -0.02, 0.4], [x * 0.46, -0.14, 0.34], 4)]),
  ], gnus.map((h) => h.neck));

  // ---- rhino
  const RH = '#8d8f98', RH2 = '#74767f';
  const rhino = (() => { const root = stand(13.2, 8.2, -1.15, 1.18), body = node(root), head = node(body, 0, 1.45, 1.35); addTail(body, 1.75, -1.6, RH2, 1.1, 0.6); addEyes(head, 0.4, 0.12, 0.45, 0.065); return { root, body, head, low: 0, paw: 0 }; })();
  batch([
    loft([[-1.65, 1.4, 0.3, 0.36], [-1.35, 1.45, 0.8, 0.82], [-0.5, 1.42, 0.98, 0.95], [0.4, 1.5, 0.94, 0.98], [1.05, 1.62, 0.7, 0.84], [1.45, 1.5, 0.48, 0.6]], 9, (i, j, u) => (i === 1 || i === 3 || u < -0.5 ? RH2 : RH)),
    ...both((x) => [-1.0, 0.85].flatMap((z) => [rod(RH2, 0.29, 0.34, [x * 0.52, 0, z], [x * 0.52, 1.1, z], 6), gem('#cfc6be', 0.2, 0.09, 0.09, x * 0.52, 0.08, z + 0.25)])),
  ], [rhino.body]);
  batch([
    loft([[-0.22, 0.02, 0.42, 0.52], [0.3, -0.08, 0.41, 0.45], [0.8, -0.34, 0.33, 0.33], [1.2, -0.46, 0.34, 0.27]], 8, (i, j, u) => (u < -0.5 ? RH2 : RH)),
    rod('#e9dcc4', 0.2, 0.12, [0, -0.25, 1.02], [0, 0.3, 1.28], 6), rod('#f6ecd8', 0.12, 0.01, [0, 0.3, 1.28], [0, 0.86, 1.3], 6), rod('#e9dcc4', 0.15, 0.01, [0, 0.0, 0.66], [0, 0.48, 0.74], 6),
    ...both((x) => [rod(RH, 0.13, 0.05, [x * 0.26, 0.3, 0.02], [x * 0.38, 0.66, -0.02], 5), gem('#4a4a52', 0.05, 0.05, 0.05, x * 0.2, -0.42, 1.2)]),
  ], [rhino.head]);

  // ---- hippos: only back and head show, until one yawns. A baby rides on the second.
  const HP = '#8d7080', HP2 = '#c99096', PINK = '#ee9a9a';
  const hippos = [[0.5, 2.7, 0.2, 1.12], [-1.8, -0.4, 1.9, 0.95], [0, 0, 0, 0.42]].map(([x, z, ry, s], i, all) => {
    const root = stand(x, z, ry, s, WATER_Y - 0.4 * s), body = node(root), head = node(body, 0, 0.3, 1.15), jaw = node(head, 0, -0.16, 0.1);
    addEyes(head, 0.33, 0.52, 0.28, 0.085);
    return { root, body, head, jaw, rise: 0, yawn: 0 };
  });
  { const b = hippos[2].root; hippos[1].body.add(b); b.position.set(0, 0.92, -0.2); b.userData.home = { x: 0, y: 0.92, z: -0.2, ry: 0 }; }
  batch([loft([[-1.55, 0, 0.4, 0.4], [-1.15, 0.12, 0.84, 0.76], [0, 0.16, 1.0, 0.86], [0.9, 0.12, 0.8, 0.72], [1.25, 0.1, 0.58, 0.56]], 9, (i, j, u) => (u < -0.3 ? HP2 : HP)), rod(HP, 0.1, 0.05, [0, 0.35, -1.45], [0, 0.1, -1.75], 4)], hippos.map((h) => h.body));
  batch([
    loft([[-0.25, 0.1, 0.5, 0.44], [0.25, 0.16, 0.48, 0.4], [0.7, 0.08, 0.42, 0.28], [1.15, 0.12, 0.58, 0.32], [1.45, 0.04, 0.5, 0.25]], 9, (i, j, u) => (u < -0.6 ? PINK : i > 1 ? HP2 : HP)),
    ...both((x) => [gem(HP, 0.14, 0.16, 0.14, x * 0.3, 0.5, 0.2), rod(HP2, 0.1, 0.06, [x * 0.34, 0.46, -0.08], [x * 0.44, 0.72, -0.1], 5), gem('#4f3a42', 0.07, 0.05, 0.07, x * 0.22, 0.43, 1.18), rod(IV, 0.06, 0.03, [x * 0.24, -0.06, 1.3], [x * 0.24, -0.22, 1.3], 4)]),
  ], hippos.map((h) => h.head));
  batch([
    loft([[-0.05, -0.12, 0.4, 0.14], [0.6, -0.14, 0.4, 0.15], [1.05, -0.12, 0.52, 0.17], [1.32, -0.1, 0.42, 0.13]], 8, (i, j, u) => (u > 0.4 ? PINK : HP2)),
    ...both((x) => [rod(IV, 0.085, 0.03, [x * 0.33, -0.02, 1.1], [x * 0.37, 0.34, 1.18], 5), rod(IV, 0.05, 0.02, [x * 0.12, -0.02, 1.2], [x * 0.12, 0.14, 1.24], 4)]),
  ], hippos.map((h) => h.jaw));

  // ---- lions
  const TAN = '#dda24c', TAN2 = '#f3d199', MANE = '#7a3d18', MANE2 = '#9c5522';
  const lion = (() => { const root = stand(KOPJE.x - 0.5, KOPJE.z - 0.2, -0.85, 1.32, LION_Y - 0.03), body = node(root), head = node(body, 0, 1.72, 0.98); addTail(body, 1.2, -0.95, TAN, 1.1, 1.05); addEyes(head, 0.15, 0.12, 0.36, 0.055); return { root, body, head, roar: 0 }; })();
  batch([
    loft([[-1.0, 1.05, 0.2, 0.26], [-0.78, 1.1, 0.36, 0.38], [0, 1.08, 0.35, 0.36], [0.6, 1.2, 0.41, 0.48], [0.95, 1.4, 0.3, 0.38]], 8, (i, j, u) => (u < -0.6 ? TAN2 : TAN)),
    bit(MANE, 0.42, 0.55, 0.38, 0, 1.28, 0.86),
    ...both((x) => [-0.7, 0.62].flatMap((z) => [rod(TAN, 0.12, 0.18, [x * 0.24, 0.1, z], [x * 0.24, 1.05, z], 6), slab(TAN2, 0.26, 0.15, 0.36, x * 0.24, 0.075, z + 0.07)])),
  ], [lion.body]);
  batch((() => {
    const g = [prep(new THREE.IcosahedronGeometry(1, 1), C(MANE)).scale(0.62, 0.66, 0.4).translate(0, 0, -0.1)];
    for (let k = 0; k < 15; k++) { const a = (k / 15) * TAU, r = k % 2 ? 0.86 : 0.78; g.push(rod(k % 2 ? MANE2 : MANE, 0.21, 0.02, [Math.cos(a) * 0.42, Math.sin(a) * 0.45, 0.02], [Math.cos(a) * r, Math.sin(a) * r * 1.04, -0.08], 4)); }
    g.push(prep(new THREE.IcosahedronGeometry(1, 1), C(TAN)).scale(0.36, 0.37, 0.27).translate(0, 0.03, 0.2), bit(TAN2, 0.2, 0.15, 0.16, 0, -0.12, 0.42), bit(TAN2, 0.13, 0.13, 0.1, 0, -0.27, 0.35), gem('#3a2018', 0.085, 0.06, 0.05, 0, -0.03, 0.57),
      ...both((x) => [bit(TAN, 0.13, 0.13, 0.07, x * 0.34, 0.38, 0.14), gem('#6b3d22', 0.07, 0.07, 0.05, x * 0.34, 0.37, 0.2)]));
    return g;
  })(), [lion.head]);
  const lioness = (() => { const root = stand(KOPJE.x - 2.2, KOPJE.z + 1.35, -0.5, 1.18, LEDGE_Y - 0.03), head = node(root, 0, 0.98, 0.92, 0, 1); addTail(root, 0.45, -1.0, TAN, 1, 0.75).userData.lying = true; return { root, body: root, head, up: 0 }; })();
  const cub = (() => { const root = stand(KOPJE.x - 2.1, KOPJE.z + 5.0, -0.5, 1), body = node(root), head = node(body, 0, 0.74, 0.42, 0, 0.92); addTail(body, 0.62, -0.42, TAN, 0.75, 0.5); return { root, body, head }; })();
  addEyes(lioness.head, 0.15, 0.1, 0.27, 0.052); addEyes(cub.head, 0.15, 0.1, 0.27, 0.062);
  batch([
    loft([[-1.05, 0.34, 0.22, 0.26], [-0.8, 0.42, 0.42, 0.42], [0, 0.45, 0.36, 0.38], [0.5, 0.58, 0.36, 0.44], [0.85, 0.82, 0.24, 0.32]], 8, (i, j, u) => (u < -0.6 ? TAN2 : TAN)),
    ...both((x) => [bit(TAN, 0.16, 0.3, 0.38, x * 0.4, 0.3, -0.62), rod(TAN, 0.13, 0.12, [x * 0.25, 0.22, 0.55], [x * 0.26, 0.12, 1.35], 5, false), slab(TAN2, 0.24, 0.16, 0.26, x * 0.26, 0.09, 1.42), slab(TAN2, 0.2, 0.13, 0.32, x * 0.48, 0.08, -0.36)]),
  ], [lioness.root]);
  batch([
    loft([[-0.45, 0.5, 0.14, 0.16], [-0.25, 0.5, 0.22, 0.22], [0.2, 0.52, 0.2, 0.22], [0.42, 0.62, 0.14, 0.18]], 7, (i, j, u) => (u < -0.6 ? TAN2 : TAN)),
    ...both((x) => [-0.28, 0.24].flatMap((z) => [rod(TAN, 0.085, 0.1, [x * 0.14, 0.05, z], [x * 0.14, 0.45, z], 5), slab(TAN2, 0.16, 0.1, 0.2, x * 0.14, 0.05, z + 0.04)])),
  ], [cub.body]);
  batch([ // a maneless cat's head, shared by the lioness and the cub
    prep(new THREE.IcosahedronGeometry(1, 1), C(TAN)).scale(0.33, 0.32, 0.29), bit(TAN2, 0.18, 0.13, 0.15, 0, -0.11, 0.26), gem('#3a2018', 0.07, 0.05, 0.045, 0, -0.04, 0.41), bit(TAN2, 0.11, 0.09, 0.09, 0, -0.21, 0.2),
    ...both((x) => [bit(TAN, 0.12, 0.13, 0.06, x * 0.24, 0.29, -0.02), gem('#6b3d22', 0.065, 0.07, 0.04, x * 0.24, 0.29, 0.04)]),
  ], [lioness.head, cub.head]);

  // ---- cheetah
  const CH = '#ecb04e';
  const cheetah = (() => {
    const root = stand(-13.7, 1.3, 1.15, 1.18, LOOKOUT_Y - 0.02), body = node(root), tail = addTail(body, 1.45, -0.98, CH, 1.05, 1.15);
    const lg = [[-0.18, -0.75], [0.18, -0.75], [-0.18, 0.62], [0.18, 0.62]].map(([x, z]) => addLeg(body, x, 1.25, z, CH, 0.72, 1.25));
    addEyes(body, 0.12, 2.03, 1.27, 0.045);
    return { root, body, tail, legs: lg, gait: 0, phase: 0 };
  })();
  batch((() => {
    const trunkPts = fine([[-1.0, 1.42, 0.14, 0.18], [-0.8, 1.42, 0.27, 0.3], [-0.1, 1.45, 0.24, 0.25], [0.5, 1.42, 0.27, 0.36], [0.82, 1.62, 0.17, 0.26], [1.02, 1.9, 0.13, 0.17]], 10), g = [loft(trunkPts, 8, (i, j, u) => (u < -0.6 ? '#fdf0cf' : CH))];
    for (let k = 0; k < 54; k++) { // spots: little dark studs set into the coat
      const f = 0.4 + (k / 54) * 8.4, i = Math.floor(f), q = f - i, p = trunkPts[i].map((v, n) => lerp(v, trunkPts[i + 1][n], q)), a = -0.35 + ((k * 2.4) % (Math.PI + 0.7));
      g.push(gem('#33211a', 0.05, 0.05, 0.055, Math.cos(a) * p[2] * 0.96, p[1] + Math.sin(a) * p[3] * 0.96, p[0]));
    }
    g.push(prep(new THREE.IcosahedronGeometry(1, 1), C(CH)).scale(0.22, 0.21, 0.23).translate(0, 2.0, 1.1), bit('#fdf0cf', 0.12, 0.09, 0.12, 0, 1.92, 1.31), gem('#33211a', 0.05, 0.035, 0.035, 0, 1.96, 1.43),
      ...both((x) => [bit(CH, 0.08, 0.09, 0.05, x * 0.17, 2.19, 1.04), rod('#33211a', 0.022, 0.018, [x * 0.1, 2.0, 1.31], [x * 0.085, 1.87, 1.4], 3)]));
    return g;
  })(), [cheetah.body]);

  // ---- ostrich
  const ostrich = (() => {
    const root = stand(-14.2, 7.6, 1.3, 1.18), body = node(root), neck = node(body, 0, 1.95, 0.62);
    const lg = [-1, 1].map((x) => addLeg(root, x * 0.24, 1.5, 0, '#e8a08c', 0.75, 1.5));
    addEyes(neck, 0.12, 1.62, 0.32, 0.06);
    return { root, body, neck, legs: lg, gait: 0, hide: 0, phase: 0 };
  })();
  batch([
    loft([[-0.85, 1.85, 0.3, 0.3], [-0.45, 1.85, 0.6, 0.55], [0.2, 1.85, 0.62, 0.58], [0.65, 1.9, 0.34, 0.36]], 8, '#2a2528'), bit('#fffaf0', 0.42, 0.42, 0.4, 0, 2.05, -0.95), bit('#fffaf0', 0.28, 0.28, 0.3, 0, 2.4, -0.85),
    ...both((x) => [bit('#3a3337', 0.16, 0.42, 0.55, x * 0.58, 1.9, -0.1), bit('#fffaf0', 0.13, 0.2, 0.25, x * 0.62, 1.7, -0.6)]),
  ], [ostrich.body]);
  batch([
    loft([[-0.02, -0.15, 0.16, 0.2], [0.12, 0.4, 0.1, 0.11], [0.17, 1.0, 0.085, 0.09], [0.18, 1.5, 0.085, 0.09]], 6, (i) => (i ? '#f0b8a2' : '#fffaf0')), bit('#f0b8a2', 0.16, 0.15, 0.2, 0, 1.6, 0.26), slab('#e08a4a', 0.16, 0.07, 0.3, 0, 1.55, 0.52, 0.1),
    slab('#2a2528', 0.02, 0.12, 0.16, 0, 1.78, 0.22),
  ], [ostrich.neck]);

  // ---- flamingos in the shallows
  const FP = '#ff8fa3', FP2 = '#ffb3bf';
  const flamingos = [[2.5, -1.0, 0.5], [3.7, 0.2, -0.9], [1.6, -2.2, 1.4], [3.0, 1.2, -2.2], [0.2, -1.8, -0.6], [4.1, 2.0, -1.2], [2.9, -2.3, 2.4]].map(([x, z, ry], i) => {
    const root = stand(x, z, ry, 1.2 + (i % 3) * 0.1, WATER_Y - 0.12), body = node(root);
    const w = [-1, 1].map((sd) => { const o = node(body, sd * 0.13, 1.25, 0.02); o.scale.set(sd * 0.62, 0.62, 0.85); wings.push(o); wingCol.push(FP2); return o; });
    return { root, body, wings: w, fly: 0, i };
  });
  batch([
    loft([[-0.52, 1.18, 0.05, 0.06], [-0.2, 1.18, 0.2, 0.19], [0.15, 1.16, 0.22, 0.2], [0.36, 1.25, 0.1, 0.12]], 6, FP),
    loft([[0.28, 1.2, 0.08, 0.1], [0.5, 1.36, 0.065, 0.07], [0.5, 1.6, 0.055, 0.055], [0.36, 1.84, 0.055, 0.055], [0.42, 2.06, 0.055, 0.055], [0.6, 2.1, 0.09, 0.09], [0.72, 2.06, 0.06, 0.07]], 5, FP2),
    rod(IV, 0.055, 0.05, [0, 2.06, 0.7], [0, 1.96, 0.85], 4), rod('#2a2024', 0.05, 0.01, [0, 1.96, 0.85], [0, 1.8, 0.87], 4),
    rod('#f0627c', 0.028, 0.03, [0.07, 0, 0], [0.07, 1.02, 0], 3), rod('#f0627c', 0.03, 0.028, [-0.07, 1.02, 0], [-0.07, 0.62, 0.14], 3), rod('#f0627c', 0.028, 0.024, [-0.07, 0.62, 0.14], [-0.05, 0.62, -0.28], 3),
  ], flamingos.map((f) => f.body));

  // ---- a pair of fish eagles overhead
  const eagles = [0, 1].map((i) => {
    const root = node(rig, 0, 10, 0, 0, i ? 0.95 : 1.15), w = [-1, 1].map((sd) => { const o = node(root, sd * 0.14, 0.05, 0.05); o.scale.set(sd * 1.75, 1, 1.75); wings.push(o); wingCol.push('#5b3a28'); return o; });
    return { root, wings: w, a0: i * 2.6, dive: 0 };
  });
  batch([
    loft([[-0.55, 0, 0.09, 0.08], [-0.1, 0, 0.21, 0.2], [0.35, 0.03, 0.18, 0.18], [0.62, 0.08, 0.11, 0.12]], 6, '#5b3a28'), bit('#fffaf0', 0.15, 0.15, 0.17, 0, 0.12, 0.68), rod('#ffc23c', 0.07, 0.01, [0, 0.1, 0.82], [0, 0.0, 1.02], 4),
    slab('#fffaf0', 0.42, 0.03, 0.42, 0, 0, -0.72),
  ], eagles.map((e) => e.root), { cast: false });

  // ---- warthogs: a parent with two piglets trotting behind, tails up like aerials
  const WG = '#9a7a68', WG2 = '#5c4238';
  const warthogs = [[6.3, 13.9, 1.05], [5.0, 14.6, 0.58], [4.0, 14.0, 0.52]].map(([x, z, s], i) => { const root = stand(x, z, 1.4 - i * 0.15, s), body = node(root); addEyes(body, 0.2, 1.04, 0.86, 0.05); return { root, body, trot: 0, i }; });
  batch([
    loft([[-0.8, 0.8, 0.2, 0.24], [-0.6, 0.84, 0.34, 0.35], [0.15, 0.88, 0.36, 0.38], [0.6, 0.9, 0.32, 0.36], [0.95, 0.82, 0.24, 0.26], [1.3, 0.62, 0.17, 0.16], [1.46, 0.56, 0.19, 0.15]], 7, (i) => (i > 4 ? WG2 : WG)),
    ...[0, 1, 2, 3, 4].map((k) => slab('#4a3026', 0.1, 0.3, 0.2, 0, 1.3 - Math.abs(k - 3) * 0.02, -0.35 + k * 0.24, -0.35)),
    ...both((x) => [rod(IV, 0.07, 0.05, [x * 0.14, 0.58, 1.28], [x * 0.38, 0.62, 1.38], 4), rod(IV, 0.05, 0.01, [x * 0.38, 0.62, 1.38], [x * 0.34, 0.92, 1.42], 4), rod(WG, 0.09, 0.02, [x * 0.2, 1.08, 0.66], [x * 0.36, 1.36, 0.6], 4), gem(WG2, 0.07, 0.07, 0.07, x * 0.25, 0.82, 1.02),
      ...[-0.5, 0.42].map((z) => rod(WG2, 0.075, 0.11, [x * 0.2, 0, z], [x * 0.2, 0.65, z], 5))]),
    rod(WG2, 0.035, 0.025, [0, 1.0, -0.76], [0, 1.65, -0.88], 4), gem('#3a261e', 0.08, 0.15, 0.08, 0, 1.75, -0.9),
  ], warthogs.map((w) => w.body));

  // ---- meerkats, up to their waists in their burrows
  const MK = '#c99f6a', MK2 = '#ecd2a4';
  const meerkats = MEERKATS.map(([x, z], i) => { const root = stand(x, z, 0.1 + (i - 2) * 0.12, 1.3), body = node(root), head = node(body, 0, 1.06, 0.02); addEyes(head, 0.085, 0.03, 0.17, 0.042); return { root, body, head, up: 0, i }; });
  batch([
    loft([[0, 0, 0.2, 0.18], [0, 0.3, 0.23, 0.2], [0, 0.7, 0.17, 0.15], [0.01, 0.98, 0.12, 0.12]], 7, (i, j, u) => (u < -0.3 ? MK2 : MK)),
    ...both((x) => [rod(MK, 0.05, 0.04, [x * 0.15, 0.8, 0.06], [x * 0.09, 0.56, 0.23], 4), gem('#6b4a30', 0.045, 0.05, 0.05, x * 0.08, 0.53, 0.24), bit(MK, 0.09, 0.07, 0.15, x * 0.13, 0.05, 0.12)]),
  ], meerkats.map((m) => m.body), { cast: false });
  batch([bit(MK, 0.17, 0.16, 0.17, 0, 0.02, 0), rod(MK2, 0.1, 0.04, [0, -0.02, 0.1], [0, -0.05, 0.3], 5), gem('#3a261e', 0.04, 0.035, 0.03, 0, -0.04, 0.31), ...both((x) => [gem('#4d3322', 0.07, 0.065, 0.05, x * 0.085, 0.03, 0.125), gem('#4d3322', 0.05, 0.05, 0.03, x * 0.16, 0.09, -0.02)])], meerkats.map((m) => m.head), { cast: false });

  // ---- shared parts: canopies, tails, plain legs, wings, eyes, birds
  const canopies = ACACIAS.map(([x, z, s, ry], i) => { const o = node(rig, x, heightAt(x, z), z, ry, s); o.userData = { shake: 0, phase: i * 1.7 }; return o; });
  batch(canopyGeom, canopies);
  batch([rod('#ffffff', 0.05, 0.03, [0, 0, 0], [0, -0.78, 0], 4), gem('#5a4a44', 0.085, 0.17, 0.085, 0, -0.9, 0)], tails, { cast: false, colors: tailCol });
  batch([rod('#ffffff', 0.17, 0.1, [0, 0.05, 0], [0, -0.45, 0], 5), rod('#ffffff', 0.1, 0.075, [0, -0.45, 0], [0, -0.92, 0], 5), slab('#5a5048', 0.2, 0.1, 0.27, 0, -0.95, 0.05)], legs, { colors: legCol });
  batch((() => {
    const pos = [], q = (a, b, c, d) => pos.push(...a, ...b, ...c, ...b, ...d, ...c);
    q([0, 0, 0.26], [0.5, 0.05, 0.3], [0, 0, -0.26], [0.5, 0.05, -0.24]); q([0.5, 0.05, 0.3], [1, 0.02, 0.1], [0.5, 0.05, -0.24], [1, 0.02, -0.22]); q([1, 0.02, 0.1], [1.32, 0, -0.1], [1, 0.02, -0.22], [1.25, 0, -0.3]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return paint(g, (c, i) => C(i > 3 ? '#4a3a3c' : i > 1 ? '#e8dcdc' : '#ffffff'));
  })(), wings, { cast: false, colors: wingCol });
  batch(new THREE.OctahedronGeometry(1, 0), eyes, { cast: false, mat: eyeMat });
  const birds = Array.from({ length: 9 }, () => node(rig, 0, -20, 0, 0, TINY));
  const birdMesh = batch((() => {
    const pos = [0, 0, 0.35, 0.1, 0, -0.1, -0.1, 0, -0.1, 0, 0, -0.1, 0.12, 0, -0.38, -0.12, 0, -0.38];
    for (const s of [-1, 1]) pos.push(0, 0, 0.18, s * 0.6, 0.4, 0, 0, 0, -0.15);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return paint(g, (c, i) => C(i < 2 ? '#ffd23c' : '#3f9fe0'));
  })(), birds, { cast: false });
  birdMesh.visible = false;
  const fish = mesh(mergeGeometries([loft([[-0.4, 0, 0.03, 0.08], [0, 0, 0.1, 0.17], [0.38, 0, 0.03, 0.05]], 6, '#c8d6e0'), slab('#7fa0b8', 0.03, 0.3, 0.18, 0, 0, -0.48)]), propMat, false);
  fish.visible = false; fish.rotation.order = 'YXZ';
  group.add(fish);

  // ---- a small far-off herd drifting along the horizon (it turns about the waterhole)
  const drift = (() => {
    const c = '#7a5c46', g = [slab(c, 0.55, 0.62, 1.7, 0, 1.4, 0), slab(c, 0.28, 0.36, 0.8, 0, 1.45, 1.1, 0.5), rod(c, 0.05, 0.02, [0, 1.6, -0.85], [0, 0.8, -1.05], 3), ...both((x) => [-0.6, 0.6].map((z) => rod(c, 0.09, 0.13, [x * 0.2, 0, z], [x * 0.2, 1.3, z], 3)))];
    const m = new THREE.InstancedMesh(mergeGeometries(g), instMat, 18), o = new THREE.Object3D();
    for (let i = 0; i < 18; i++) {
      const cl = [-1.95, -1.45, 0.4, 2.6][i % 4], a = cl + (rand() - 0.5) * 0.5, r = 78 + rand() * 9;
      o.position.set(Math.cos(a) * r, 0, Math.sin(a) * r); o.rotation.y = -a + Math.PI; o.scale.setScalar(0.85 + rand() * 0.35); o.updateMatrix(); m.setMatrixAt(i, o.matrix);
    }
    m.position.set(W.x, 0, W.z); m.frustumCulled = false; group.add(m);
    return m;
  })();

  // ---------------------------------------------------------- effects
  const fx = makeParticles(group, 330);
  const sched = makeScheduler();
  const DUST = ['#e2b877', '#cf9f60', '#f0cd92'], WET = ['#ffffff', '#cfeaf2', '#8fcbdc'], LEAF = ['#8fa945', '#6f8d38', '#c8b04c'];
  const dust = (x, z, n = 10, big = 1, y = heightAt(x, z)) => fx.emit(n, x, y + 0.12, z, { color: DUST, speed: 1.3 * big, up: 1.9 * big, size: 0.13 * big, life: 0.9, g: 2.2, drag: 1.2, jitter: 0.5 });
  const spray = (p, n = 14, up = 4) => fx.emit(n, p.x, p.y, p.z, { color: WET, speed: 1.7, up, size: 0.1, life: 0.9, g: 9, jitter: 0.2 });
  const leaves = (x, y, z, n, wide) => fx.emit(n, x, y, z, { color: LEAF, speed: 1.1, up: 0.5, size: 0.13, life: 2.6, g: 1.4, drag: 0.9, jitter: wide });
  const bump = (k, a, b) => smoothstep(0, a, k) * (1 - smoothstep(b, 1, k)); // 0 -> 1 -> 0
  const ease = (k, a, b) => { // steady travel 0 -> 1 with a run-up of length a and a slow-down of length b
    const V = 1 / (1 - a / 2 - b / 2);
    return k < a ? (V * k * k) / (2 * a) : k > 1 - b ? 1 - (V * (1 - k) * (1 - k)) / (2 * b) : V * (k - a / 2);
  };
  const turn = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const at = (n) => n.getWorldPosition(new THREE.Vector3());

  // ---------------------------------------------------------- what taps do
  // One animal's place on the trail: from home, out on to the loop, round it, and home again
  function run(r, k, laps, thRun, latRun, a, b) {
    const h = r.root.userData.home, e = bump(k, a, 1 - b), s = ease(k, a, b) * laps * TAU, th = lerp(r.th, thRun, e) + s, lat = lerp(r.lat, latRun, e);
    loopAt(th, lat, r.root.position);
    r.root.position.y = lerp(h.y, heightAt(r.root.position.x, r.root.position.z), smoothstep(0, 0.05, k) * (1 - smoothstep(0.95, 1, k)));
    const along = (a) => Math.atan2(-(LOOP.rx + lat) * Math.sin(a), (LOOP.rz + lat) * Math.cos(a)), go0 = along(r.th);
    // measured from the heading at home, so it never flips the long way round while easing in or out
    r.root.rotation.y = h.ry + (turn(h.ry, go0) + turn(go0, along(th))) * smoothstep(0, 0.07, k) * (1 - smoothstep(0.93, 1, k));
    r.gait = bump(k, a * 0.6, 1 - b * 0.5);
  }
  function stampede() {
    if (sched.has('stampede')) { audio.play('sv_zebra', null, 0.6); return; }
    if (sched.has('cheetah') || sched.has('foal')) { audio.play('sv_zebra', null, 0.7); return; }
    audio.play('sv_zebra', herd[0].root.position); audio.play('sv_stampede', null);
    const mean = herd.reduce((q, h) => q + h.th, 0) / herd.length;
    let next = 0;
    sched.play('stampede', 13, (k, t) => {
      herd.forEach((h, i) => run(h, k, 2, mean + 0.35 + (4 - i) * 0.19, (i % 2 ? 0.95 : -0.85) + Math.sin(t * 1.4 + i) * 0.25, 0.2, 0.22));
      if (t > next && k > 0.04 && k < 0.95) { next = t + 0.045; const h = herd[Math.floor(Math.random() * 9)].root.position; dust(h.x, h.z, 6, 2.3); }
      for (const o of canopies) o.userData.shake = Math.max(o.userData.shake, 0.012 * bump(k, 0.2, 0.8)); // the ground trembles
    }, () => herd.forEach((h) => { goHome(h.root); h.gait = 0; }));
  }
  function foalHop() {
    const f = herd[4];
    if (sched.has('stampede')) { audio.play('sv_zebra', f.root.position, 0.6, 1.4); return; }
    if (sched.has('foal')) return;
    audio.play('sv_zebra', f.root.position, 0.8, 1.45);
    const h = f.root.userData.home;
    sched.play('foal', 3.2, (k, t) => { // a skipping circle, kicking up its heels
      const s = smoothstep(0, 1, k) * TAU, R = 1.35;
      f.root.position.x = h.x + Math.sin(h.ry) * Math.sin(s) * R + Math.cos(h.ry) * (1 - Math.cos(s)) * R;
      f.root.position.z = h.z + Math.cos(h.ry) * Math.sin(s) * R - Math.sin(h.ry) * (1 - Math.cos(s)) * R;
      f.root.rotation.y = h.ry + s;
      f.gait = bump(k, 0.1, 0.9); f.hop = Math.abs(Math.sin(t * 5.5)) * 0.55 * f.gait;
      if (Math.random() < 0.12) dust(f.root.position.x, f.root.position.z, 2, 0.8);
    }, () => { goHome(f.root); f.gait = f.hop = 0; });
  }
  function dashCheetah() {
    if (sched.has('cheetah') || sched.has('stampede')) { audio.play('sv_chirp', cheetah.root.position); return; }
    audio.play('sv_chirp', cheetah.root.position); audio.play('sv_dash', null);
    const h = cheetah.root.userData.home;
    cheetah.th = Math.atan2((h.z - W.z), (h.x - W.x)); cheetah.lat = Math.hypot(h.x - W.x, h.z - W.z) - LOOP.rx;
    let next = 0;
    sched.play('cheetah', 6, (k, t) => {
      run(cheetah, k, 1, cheetah.th, 0, 0.18, 0.24);
      // loopAt is only near enough to home for a true ellipse: slide the last little bit
      const e = 1 - bump(k, 0.12, 0.88); loopAt(cheetah.th, cheetah.lat, wp);
      cheetah.root.position.x += (h.x - wp.x) * e; cheetah.root.position.z += (h.z - wp.z) * e;
      if (t > next && k > 0.08 && k < 0.9) { next = t + 0.05; dust(cheetah.root.position.x, cheetah.root.position.z, 2, 1.1); }
    }, () => { goHome(cheetah.root); cheetah.gait = 0; });
  }
  function roar() {
    if (sched.has('lion')) return;
    audio.play('sv_roar', lion.root.position);
    let n = 0;
    sched.play('lion', 3.4, (k, t) => {
      lion.roar = bump(k, 0.14, 0.72);
      if (t > n * 0.12 + 0.3 && n < 14) { n++; lion.head.localToWorld(wp.set(0, -0.1, 0.8)); fx.emit(2, wp.x, wp.y, wp.z, { color: ['#fff3cf', '#ffd98a'], speed: 2.2, up: 1.2, size: 0.09, life: 0.7, g: 0.5, drag: 1 }); }
      for (const o of canopies) o.userData.shake = Math.max(o.userData.shake, 0.02 * lion.roar);
    }, () => { lion.roar = 0; });
    if (!sched.has('birds')) scatter(KOPJE.x + 2.5, 3.2, KOPJE.z - 1.5);
  }
  function lionessYawn() {
    if (sched.has('lioness')) return;
    audio.play('sv_purr', lioness.root.position);
    sched.play('lioness', 2.8, (k) => { lioness.up = bump(k, 0.25, 0.7); }, () => { lioness.up = 0; });
  }
  function pounce() {
    if (sched.has('cub')) return;
    audio.play('sv_mew', cub.root.position);
    const h = cub.root.userData.home;
    let landed = 0;
    sched.play('cub', 3, (k, t) => { // wiggle, leap, tumble round, leap back
      const wig = bump(clamp01(k / 0.22), 0.3, 0.8), j1 = clamp01((k - 0.22) / 0.2), j2 = clamp01((k - 0.68) / 0.24), d = smoothstep(0, 1, j1) - smoothstep(0, 1, j2), dx = -1.9, dz = 0.9, out = Math.atan2(dx, dz);
      cub.root.position.set(h.x + dx * d, h.y + (Math.sin(j1 * Math.PI) + Math.sin(j2 * Math.PI)) * 1.15, h.z + dz * d);
      const spin = smoothstep(0.42, 0.66, k); // chases its own tail once between leaps
      cub.root.rotation.y = h.ry + turn(h.ry, out) * smoothstep(0, 0.12, k) + spin * (TAU + Math.PI) + turn(out + Math.PI, h.ry) * smoothstep(0.92, 1, k);
      cub.body.rotation.z = Math.sin(t * 22) * 0.12 * wig; cub.body.rotation.x = -Math.cos(j1 * Math.PI) * 0.35 * (j1 > 0 && j1 < 1 ? 1 : 0) - Math.cos(j2 * Math.PI) * 0.35 * (j2 > 0 && j2 < 1 ? 1 : 0);
      if (landed < 1 && j1 >= 1) { landed = 1; dust(cub.root.position.x, cub.root.position.z, 9, 0.9); }
      if (landed < 2 && j2 >= 1) { landed = 2; dust(h.x, h.z, 7, 0.8); }
    }, () => { goHome(cub.root); cub.body.rotation.set(0, 0, 0); });
  }
  function trumpet(i) {
    const e = elephants[i];
    if (sched.has('ele' + i)) return;
    audio.play('sv_trumpet', e.root.position, 1, [0.92, 1.05, 1.55][i]); audio.play('sv_spray', e.root.position, 0.8);
    let next = 0;
    sched.play('ele' + i, 3.8, (k, t) => {
      e.lift = bump(k, 0.18, 0.78); e.flap = bump(k, 0.1, 0.85);
      if (i === 2) e.hop = Math.abs(Math.sin(t * 6)) * 0.35 * e.flap;
      if (k > 0.2 && k < 0.76 && t > next) { next = t + 0.05; spray(e.tip.getWorldPosition(wp), 3, 4.6 - i); }
    }, () => { e.lift = e.flap = e.hop = 0; });
  }
  function giraffeAct(i) {
    const g = giraffes[i], key = 'giraffe' + i;
    if (sched.has(key)) return;
    g.turn = !g.turn;
    if (g.turn === (i === 0)) { // up into the leaves
      audio.play('sv_munch', at(g.head));
      const c = canopies[0].userData;
      sched.play(key, 3.4, (k) => { g.reach = bump(k, 0.25, 0.75); if (k > 0.3 && k < 0.7) { c.shake = 0.05; if (Math.random() < 0.3) { g.head.getWorldPosition(wp); leaves(wp.x, wp.y + 0.4, wp.z, 2, 0.8); } } }, () => { g.reach = 0; });
    } else { // all the way down to the grass
      audio.play('sv_bow', at(g.head));
      let puffed = false;
      sched.play(key, 4.6, (k) => { g.bow = bump(k, 0.3, 0.68); if (k > 0.33 && !puffed) { puffed = true; g.head.getWorldPosition(wp); leaves(wp.x, wp.y, wp.z, 8, 0.6); } }, () => { g.bow = 0; });
    }
  }
  function rhinoPaw() {
    if (sched.has('rhino')) return;
    audio.play('sv_snort', rhino.root.position);
    const h = rhino.root.userData.home;
    let puffs = 0;
    sched.play('rhino', 3.8, (k, t) => { // snort, scrape, mock charge at nothing in particular, back up
      rhino.low = bump(k, 0.12, 0.85);
      rhino.paw = bump(clamp01(k / 0.45), 0.2, 0.85);
      const d = (smoothstep(0.45, 0.6, k) - smoothstep(0.72, 1, k)) * 1.9;
      rhino.root.position.set(h.x + Math.sin(h.ry) * d, h.y + Math.abs(Math.sin(t * 9)) * 0.1 * bump(clamp01((k - 0.45) / 0.55), 0.1, 0.9), h.z + Math.cos(h.ry) * d);
      if (t > puffs * 0.28 + 0.2 && k < 0.62) { puffs++; dust(rhino.root.position.x + Math.sin(h.ry) * 1.1, rhino.root.position.z + Math.cos(h.ry) * 1.1, 6, 1.3); rhino.head.localToWorld(wp.set(0, -0.4, 1.4)); fx.emit(3, wp.x, wp.y, wp.z, { color: ['#ffffff', '#efe2d0'], speed: 1.2, up: 0.6, size: 0.1, life: 0.6, g: -0.5, drag: 1.5 }); }
    }, () => { goHome(rhino.root); rhino.low = rhino.paw = 0; });
  }
  function hippoAct(i) {
    const h = hippos[i], key = 'hippo' + i;
    if (sched.has(key)) return;
    const p = at(h.root); p.y = WATER_Y + 0.1;
    audio.play(i ? 'sv_bubbles' : 'sv_yawn', p); spray(p, 14, 3.5);
    if (!i) sched.play(key, 4.2, (k) => { h.rise = bump(k, 0.16, 0.86) * 0.55; h.yawn = bump(clamp01((k - 0.12) / 0.75), 0.25, 0.72); if (k > 0.94 && h.rise > 0.05 && Math.random() < 0.3) spray(p, 3, 2); }, () => { h.rise = h.yawn = 0; });
    else { // sinks in a cloud of bubbles until only the baby is left, then surfaces with a snort
      let blown = false;
      sched.play(key, 4.2, (k) => {
        h.rise = -0.72 * bump(k, 0.25, 0.7);
        if (k > 0.2 && k < 0.72 && Math.random() < 0.4) fx.emit(1, p.x + (Math.random() - 0.5) * 1.6, WATER_Y + 0.05, p.z + (Math.random() - 0.5) * 1.6, { color: WET, speed: 0.2, up: 0.9, size: 0.12, life: 0.5, g: 0 });
        if (k > 0.82 && !blown) { blown = true; h.head.localToWorld(wp.set(0, 0.5, 1.2)); spray(wp, 16, 5); }
      }, () => { h.rise = 0; });
    }
  }
  function meerkatTune() {
    if (sched.has('meerkats')) return;
    audio.play('sv_meerkats', meerkats[2].root.position);
    const order = [0, 1, 2, 3, 4, 2, 0, 4, 1, 3]; // notes 0.24 s apart, as in the sound
    let n = -1;
    sched.play('meerkats', 4.4, (k, t) => {
      meerkats.forEach((m, i) => {
        const duck = smoothstep(0, 0.2, t), back = smoothstep(3.7, 4.4, t);
        let u = 0;
        order.forEach((o, q) => { if (o === i) { const d = (t - 0.35 - q * 0.24) / 0.42; if (d > 0 && d < 1) u = Math.max(u, Math.sin(d * Math.PI)); } });
        const all = bump(clamp01((t - 2.85) / 0.9), 0.15, 0.8);
        m.up = lerp(lerp(0, -0.75, duck) * (1 - back), 0.6, Math.max(u, all));
      });
      const q = Math.floor((t - 0.35) / 0.24);
      if (q > n && q < 10 && q >= 0) { n = q; const [x, z] = MEERKATS[order[q]]; dust(x, z, 4, 0.7, heightAt(x, z) + 0.3); }
    }, () => meerkats.forEach((m) => { m.up = 0; }));
  }
  let ostrichTurn = false;
  function ostrichAct() {
    if (sched.has('ostrich')) return;
    const o = ostrich, h = o.root.userData.home;
    ostrichTurn = !ostrichTurn;
    if (ostrichTurn) { // head in the sand
      audio.play('sv_boom', h);
      let puffed = false;
      sched.play('ostrich', 3.8, (k) => { o.hide = bump(k, 0.16, 0.8); if (k > 0.14 && !puffed) { puffed = true; const x = h.x + Math.sin(h.ry) * 1.9, z = h.z + Math.cos(h.ry) * 1.9; dust(x, z, 14, 1); } }, () => { o.hide = 0; });
    } else {
      audio.play('sv_patter', h);
      const R = 2.6;
      let next = 0;
      sched.play('ostrich', 4.2, (k, t) => {
        const s = ease(k, 0.2, 0.25) * TAU;
        o.root.position.x = h.x + Math.sin(h.ry) * Math.sin(s) * R + Math.cos(h.ry) * (1 - Math.cos(s)) * R;
        o.root.position.z = h.z + Math.cos(h.ry) * Math.sin(s) * R - Math.sin(h.ry) * (1 - Math.cos(s)) * R;
        o.root.position.y = heightAt(o.root.position.x, o.root.position.z);
        o.root.rotation.y = h.ry + s; o.gait = bump(k, 0.12, 0.88);
        if (t > next) { next = t + 0.12; dust(o.root.position.x, o.root.position.z, 2, 0.9); }
      }, () => { goHome(o.root); o.gait = 0; });
    }
  }
  function flamingosFly() {
    if (sched.has('flamingos')) return;
    audio.play('sv_flamingo', flamingos[0].root.position);
    spray({ x: 2.8, y: WATER_Y + 0.1, z: -0.8 }, 26, 4);
    const D = 8.5, splashed = {};
    sched.play('flamingos', D, (k, t) => flamingos.forEach((f, i) => { // each flies its own circle round the waterhole, back to its own spot
      const h = f.root.userData.home, q = clamp01((t - i * 0.13) / (D - 1)), up = bump(q, 0.22, 0.76), s = ease(q, 0.2, 0.2) * TAU;
      const r0 = Math.hypot(h.x - W.x, h.z - W.z), a0 = Math.atan2(h.z - W.z, h.x - W.x), r = r0 + up * (5.2 - i * 0.12), a = a0 + s;
      f.root.position.set(W.x + Math.cos(a) * r, h.y + up * (6.2 + (i % 3) * 0.55), W.z + Math.sin(a) * r);
      f.root.rotation.y = h.ry + (turn(h.ry, -a0) + turn(0, a0 - a)) * bump(q, 0.1, 0.9);
      f.fly = bump(q, 0.07, 0.93);
      if (q >= 1 && !splashed[i]) { splashed[i] = 1; spray({ x: h.x, y: WATER_Y + 0.1, z: h.z }, 6, 2.4); }
    }), () => flamingos.forEach((f) => { goHome(f.root); f.fly = 0; }));
  }
  function eagleDive(i) {
    if (sched.has('eagle' + i)) return;
    audio.play('sv_eagle', eagles[i].root.position);
    let wet = false;
    sched.play('eagle' + i, 5, (k) => { eagles[i].dive = Math.pow(Math.sin(k * Math.PI), 2); if (k > 0.5 && !wet) { wet = true; const p = eagles[i].root.position; spray({ x: p.x, y: WATER_Y + 0.1, z: p.z }, 18, 4); audio.play('sv_splash', p, 0.7); } }, () => { eagles[i].dive = 0; });
  }
  function trot() {
    if (sched.has('warthogs')) return;
    audio.play('sv_oink', warthogs[0].root.position);
    let next = 0;
    sched.play('warthogs', 4.4, (k, t) => {
      const s = ease(k, 0.18, 0.22) * TAU, R = 1.7;
      for (const w of warthogs) { // all on the same circle, so the family stays in line
        const h = w.root.userData.home, c = 1.4;
        w.root.position.x = h.x + Math.sin(c) * Math.sin(s) * R - Math.cos(c) * (1 - Math.cos(s)) * R;
        w.root.position.z = h.z + Math.cos(c) * Math.sin(s) * R + Math.sin(c) * (1 - Math.cos(s)) * R;
        w.root.position.y = heightAt(w.root.position.x, w.root.position.z);
        w.root.rotation.y = h.ry - s; w.trot = bump(k, 0.1, 0.9);
      }
      if (t > next) { next = t + 0.1; const p = warthogs[Math.floor(Math.random() * 3)].root.position; dust(p.x, p.z, 2, 0.7); }
    }, () => warthogs.forEach((w) => { goHome(w.root); w.trot = 0; }));
  }
  function scatter(x, y, z) { // a flock bursts out and wheels away
    birdMesh.visible = true;
    sched.play('birds', 3.6, (k, t) => birds.forEach((b, i) => {
      const a = (i / birds.length) * TAU + t * 0.5, r = 0.8 + k * (9 + (i % 3) * 2);
      b.position.set(x + Math.cos(a) * r, y + Math.sqrt(k) * 6 + (i % 4) * 0.4, z + Math.sin(a) * r);
      b.rotation.y = -a + 0.3; const s = Math.max(1.05 * bump(k, 0.06, 0.8), TINY); b.scale.set(s, s * Math.sin(t * 17 + i) * 1.3 + TINY, s);
    }), () => { birds.forEach((b) => b.position.set(0, -20, 0)); birdMesh.visible = false; });
  }
  function shakeBaobab() {
    audio.play('sv_flock', { x: BAOBAB.x, y: 6, z: BAOBAB.z });
    leaves(BAOBAB.x, 6, BAOBAB.z, 22, 4.5);
    if (!sched.has('birds')) scatter(BAOBAB.x, 5.6, BAOBAB.z);
  }
  function shakeAcacia(i) {
    const [x, z, s] = ACACIAS[i];
    canopies[i].userData.shake = 0.14;
    audio.play('sv_leaves', { x, y: 5, z });
    leaves(x, 5 * s, z, 22, 4 * s);
  }
  function dustDevil(i) {
    if (sched.has('devil')) return;
    audio.play('sv_devil', null);
    const [x, z] = MOUNDS[i], a0 = Math.atan2(z - W.z, x - W.x), r0 = Math.hypot(x - W.x, z - W.z);
    let turnNo = 0;
    sched.play('devil', 6, (k, t) => { // born at the mound, wanders round the plain and blows itself out
      const a = a0 + k * 2.6 * (i ? -1 : 1), r = r0 + 0.8 * Math.sin(t * 2), cx = W.x + Math.cos(a) * r, cz = W.z + Math.sin(a) * r, e = bump(k, 0.12, 0.85);
      for (let q = 0; q < 4; q++) { const y = ((turnNo * 0.37) % 1) * 5 * e, w = 0.25 + y * 0.28, b = turnNo++ * 1.1 + t * 9; fx.emit(1, cx + Math.cos(b) * w, y + 0.1, cz + Math.sin(b) * w, { color: DUST, speed: 0.5, up: 1.1, size: 0.2, life: 0.75, g: 0, jitter: 0.15 }); }
    });
  }
  function splashAt(p) {
    audio.play('sv_splash', p);
    spray({ x: p.x, y: WATER_Y + 0.1, z: p.z }, 20, 4.5);
    if (sched.has('fish')) return;
    const a = Math.atan2(W.z - p.z, W.x - p.x), dir = Math.random() < 0.5 ? 1 : -1;
    fish.visible = true;
    sched.play('fish', 1.1, (k) => { const d = (k - 0.5) * 2.2 * dir; fish.position.set(p.x + Math.cos(a + 1.2) * d * 0.5, WATER_Y - 0.3 + Math.sin(k * Math.PI) * 1.7, p.z + Math.sin(a + 1.2) * d * 0.5); fish.rotation.set((k - 0.5) * 2.4, Math.atan2(Math.cos(a + 1.2) * dir, Math.sin(a + 1.2) * dir), 0); },
      () => { fish.visible = false; spray({ x: fish.position.x, y: WATER_Y + 0.1, z: fish.position.z }, 6, 2); });
  }
  let flare = 0;
  function stokeFire() {
    audio.play('sv_fire', FIRE);
    fx.emit(34, FIRE.x, FIRE.y + 0.7, FIRE.z, { color: [C('#ff8a2b').multiplyScalar(2), C('#ffd24a').multiplyScalar(2), C('#ff5a1f').multiplyScalar(2)], speed: 1.3, up: 5.2, size: 0.08, life: 1.3, g: 0.6, drag: 0.7, jitter: 0.5 });
    if (!sched.has('fire')) sched.play('fire', 4, (k) => { flare = bump(k, 0.06, 0.7); }, () => { flare = 0; });
  }

  // ---------------------------------------------------------- taps: invisible proxies on the skeletons
  const items = [], proxies = [];
  function target(name, act, parent, geom, { small = false, x = 0, y = 0, z = 0 } = {}) {
    const m = new THREE.Mesh(geom, proxyMat);
    m.position.set(x, y, z); parent.add(m);
    m.userData.item = { name, act, small, obj: m };
    items.push(m.userData.item); proxies.push(m);
  }
  const B = (x, y, z) => new THREE.BoxGeometry(x, y, z), S = { small: true };
  target('sv_lion', roar, lion.root, B(1.5, 2.6, 2.6), { ...S, y: 1.35, z: 0.2 });
  target('sv_lioness', lionessYawn, lioness.root, B(1.1, 1.4, 2.7), { ...S, y: 0.65, z: 0.2 });
  target('sv_cub', pounce, cub.root, B(0.8, 1.2, 1.3), { ...S, y: 0.6 });
  elephants.forEach((e, i) => target(['sv_elephant0', 'sv_elephant1', 'sv_calf'][i], () => trumpet(i), e.root, B(2.4, 3.6, 4.6), { ...S, y: 1.9, z: 0.5 }));
  giraffes.forEach((g, i) => { target('sv_giraffe' + i, () => giraffeAct(i), g.body, B(1.3, 4.2, 2.6), { ...S, y: 2.1 }); target('sv_giraffe' + i, () => giraffeAct(i), g.neck, B(0.9, 3.7, 1.3), { ...S, y: 1.7, z: 0.35 }); });
  herd.forEach((h, i) => { // body and neck apart, so the space above a zebra's back stays free
    const name = h.kind === 'gnu' ? 'sv_wildebeest' : i === 4 ? 'sv_foal' : 'sv_zebra' + i, act = i === 4 ? foalHop : stampede;
    target(name, act, h.root, B(1.05, 2.0, 2.3), { ...S, y: 1.0, z: -0.05 }); target(name, act, h.neck, B(0.55, 1.5, 1.4), { ...S, y: h.kind === 'gnu' ? 0 : 0.55, z: 0.5 });
  });
  target('sv_rhino', rhinoPaw, rhino.root, B(1.9, 2.4, 3.4), { ...S, y: 1.2, z: 0.1 });
  hippos.slice(0, 2).forEach((h, i) => target('sv_hippo' + i, () => hippoAct(i), h.body, B(1.9, 1.3, 4.0), { ...S, y: 0.4, z: 0.7 }));
  meerkats.forEach((m) => target('sv_meerkats', meerkatTune, m.root, B(0.95, 1.4, 0.95), { ...S, y: 0.6 }));
  target('sv_cheetah', dashCheetah, cheetah.root, B(0.9, 2.3, 3.0), { ...S, y: 1.2 });
  target('sv_ostrich', ostrichAct, ostrich.root, B(1.4, 3.7, 2.3), { ...S, y: 1.85 });
  flamingos.forEach((f) => target('sv_flamingos', flamingosFly, f.root, B(0.7, 2.2, 1.2), { ...S, y: 1.1, z: 0.1 }));
  eagles.forEach((e, i) => target('sv_eagle', () => eagleDive(i), e.root, B(4.4, 0.9, 2.2), S));
  warthogs.forEach((w) => target('sv_warthogs', trot, w.root, B(0.9, 1.8, 2.5), { ...S, y: 0.9, z: 0.3 }));
  target('sv_baobab', shakeBaobab, rig, new THREE.CylinderGeometry(3.6, 1.9, 7, 8), { x: BAOBAB.x, y: 3.5, z: BAOBAB.z });
  ACACIAS.forEach(([x, z, s], i) => { target('sv_acacia', () => shakeAcacia(i), rig, new THREE.CylinderGeometry(3.4 * s, 3.4 * s, 1.5 * s, 10), { x, y: 5.1 * s, z }); target('sv_acacia', () => shakeAcacia(i), rig, new THREE.CylinderGeometry(0.5, 0.5, 4.5 * s, 6), { x, y: 2.2 * s, z }); });
  MOUNDS.forEach(([x, z, s], i) => target('sv_termite', () => dustDevil(i), rig, B(2 * s, 3.2 * s, 1.8 * s), { ...S, x, y: 1.5 * s, z }));
  target('sv_fire', stokeFire, rig, B(2, 1.8, 2), { ...S, x: FIRE.x, y: FIRE.y + 0.7, z: FIRE.z });

  const ray = new THREE.Raycaster();
  const px2 = (p, px, py) => { p.project(camera); return p.z >= 1 ? 1e9 : Math.hypot((p.x + 1) / 2 * window.innerWidth - px, (1 - p.y) / 2 * window.innerHeight - py); };
  function tap(px, py) {
    camera.updateMatrixWorld(); rig.updateMatrixWorld(); group.updateMatrixWorld();
    ray.setFromCamera({ x: (px / window.innerWidth) * 2 - 1, y: 1 - (py / window.innerHeight) * 2 }, camera);
    const hit = ray.intersectObjects(proxies, false)[0], land = ray.intersectObject(ground, false)[0];
    let item = hit && (!land || hit.distance < land.distance + 0.5) ? hit.object.userData.item : null;
    if (!item && !land && sunDisc.visible) { // the sun, before near misses, so the big one is easy to hit
      const tall = window.innerHeight / 2 / Math.tan(camera.fov * RAD / 2), r = bigSun.visible ? Math.max(60, tall * 40 / 445) : 60;
      if (px2(sunDisc.getWorldPosition(wp), px, py) < r) { ctx.touched(); cycleTime(); return 'sun'; }
    }
    const wet = land && lake(land.point.x, land.point.z) < 1.02;
    if (!item || !item.small) { // forgive a near miss on an animal, less so over open water
      let best = item ? 22 : wet ? 26 : 50;
      const wall = Math.min(item ? hit.distance : 1e9, land ? land.distance : 1e9);
      for (const it of items) {
        if (!it.small) continue;
        it.obj.getWorldPosition(wp);
        if (wall < wp.distanceTo(camera.position) - 3) continue;
        const d = px2(wp, px, py);
        if (d < best) { best = d; item = it; }
      }
    }
    if (item) { ctx.touched(); item.act(); return item.name; }
    if (land && land.distance < 160) {
      ctx.touched();
      if (wet) { splashAt(land.point); return 'sv_water'; }
      dust(land.point.x, land.point.z, 16, 1.4); audio.play('sv_puff', land.point, 0.7);
      return 'sv_ground';
    }
    return '';
  }

  // ---------------------------------------------------------- sounds
  const N = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const many = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
  const wood = (s, t, n, vol = 0.6, dur = 0.4) => { s.tone({ at: t, dur, f: N(n), vol, attack: 0.002 }); s.tone({ at: t, dur: dur * 0.3, f: N(n) * 3.93, vol: vol * 0.3, attack: 0.001 }); }; // marimba
  const growl = (s, t, dur, pts, vol, env) => { for (const [m, v] of [[1, 1], [1.5, 0.45], [2.03, 0.5]]) s.tone({ at: t, dur, type: 'sawtooth', f: pts.map(([q, f]) => [q, f * m]), low: 900, vib: [27 + m * 3, 9], vol: vol * v, env }); s.noise({ at: t, dur, f: pts.map(([q, f]) => [q, f * 5]), q: 0.8, vol: vol * 0.9, env, flutter: [29, 0.5] }); };
  const SOUNDS = {
    sv_plain: [13, 0.1, 0, (s) => { // dry wind, insects and far-off doves; the birds keep clear of the loop join
      s.noise({ dur: 13, type: 'lowpass', f: [[0, 340], [4, 620], [8.5, 380], [13, 340]], vol: 0.8, env: [[0, 0.7], [4, 1], [8.5, 0.65], [13, 0.7]] });
      s.noise({ dur: 13, type: 'bandpass', f: 5200, q: 9, vol: 0.22, env: [[0, 0.5], [5, 0.9], [9, 0.4], [13, 0.5]], flutter: [17, 0.5] });
      for (const [t, k] of [[2, 1], [6.4, 0.8], [9.6, 1.05]]) [0, 0.34, 0.58, 0.78, 0.98, 1.2].forEach((o, i) => s.tone({ at: t + o, dur: 0.22, f: [[0, 500 * k], [0.1, 540 * k], [0.2, 470 * k]], vol: 0.26 * (1 - i * 0.1), env: [[0.05, 1], [0.14, 0.7], [0.21, 0]] }));
      for (const t of [4.6, 8.4]) [0, 0.13, 0.3].forEach((o, i) => s.tone({ at: t + o, dur: 0.1, f: [[0, 2500 + i * 250], [0.08, 3300]], vol: 0.1 }));
    }],
    sv_night: [11, 0.1, 0, (s) => { // crickets, reed frogs and a low wind
      s.noise({ dur: 11, type: 'lowpass', f: 260, vol: 0.55, env: [[0, 1], [11, 1]] });
      for (let t = 0.1; t < 10.6; t += 0.62) many(4, (i) => s.tone({ at: t + i * 0.045, dur: 0.035, f: 4200, vol: 0.28 }));
      for (let t = 0.4; t < 10.6; t += 0.93) many(3, (i) => s.tone({ at: t + i * 0.055, dur: 0.04, f: 3450, vol: 0.17 }));
      for (const t of [1.6, 2.2, 2.75, 5.2, 5.75, 8.1, 8.6, 9.2]) s.tone({ at: t, dur: 0.09, f: [[0, 1450], [0.08, 1750]], vol: 0.24 });
      for (const t of [3.6, 7.0]) s.tone({ at: t, dur: 0.85, f: [[0, 260], [0.5, 330], [0.8, 560]], vol: 0.13, env: [[0.2, 0.7], [0.6, 1], [0.84, 0]] });
    }],
    sv_roar: [3.2, 1, 0.03, (s) => { growl(s, 0.05, 2, [[0, 95], [0.5, 150], [1.4, 120], [1.95, 62]], 0.5, [[0.3, 0.8], [0.7, 1], [1.4, 0.7], [1.98, 0]]); growl(s, 2.1, 0.4, [[0, 95], [0.38, 60]], 0.3, [[0.06, 1], [0.38, 0]]); growl(s, 2.6, 0.4, [[0, 88], [0.38, 55]], 0.22, [[0.06, 1], [0.38, 0]]); }],
    sv_purr: [2.6, 0.5, 0.04, (s) => { s.noise({ dur: 2.5, type: 'lowpass', f: 340, vol: 0.8, flutter: [24, 0.9], env: [[0.4, 1], [1.8, 0.8], [2.45, 0]] }); s.tone({ at: 0.5, dur: 1, type: 'sawtooth', f: [[0, 170], [0.4, 240], [0.95, 120]], low: 700, vol: 0.4, env: [[0.2, 1], [0.6, 0.7], [0.98, 0]] }); }],
    sv_mew: [1.3, 0.45, 0.06, (s) => { for (const [t, f] of [[0, 620], [0.75, 760]]) s.tone({ at: t, dur: 0.4, type: 'triangle', f: [[0, f], [0.12, f * 1.45], [0.38, f * 0.85]], vib: [15, 24], vol: 0.8, env: [[0.06, 1], [0.2, 0.8], [0.39, 0]] }); }],
    sv_trumpet: [1.7, 0.7, 0.03, (s) => { for (const [m, v] of [[1, 1], [2, 0.6], [3.02, 0.45]]) s.tone({ at: 0.05, dur: 1.45, type: 'sawtooth', f: [[0, 260 * m], [0.18, 430 * m], [0.6, 520 * m], [0.95, 470 * m], [1.4, 300 * m]], low: 2600, vib: [21, 16 * m], vol: 0.35 * v, env: [[0.06, 0.9], [0.6, 1], [1.1, 0.7], [1.44, 0]] }); s.noise({ dur: 1.2, f: 1800, q: 0.7, vol: 0.22 }); }],
    sv_spray: [3, 0.4, 0.05, (s) => { s.noise({ at: 0.7, dur: 2.1, f: [[0, 1400], [0.4, 3200], [2, 2200]], q: 0.5, vol: 0.8, env: [[0.2, 1], [1.4, 0.7], [2.05, 0]], flutter: [12, 0.2] }); many(24, (i, r) => s.tone({ at: 1 + r * 1.8, dur: 0.07, f: [[0, 600 + r * 700], [0.06, 1500 + r * 900]], vol: 0.14 })); }],
    sv_zebra: [1.5, 0.5, 0.04, (s) => { for (let i = 0; i < 5; i++) { const t = i * 0.26; s.tone({ at: t, dur: 0.12, type: 'sawtooth', f: [[0, 520], [0.05, 860], [0.11, 640]], low: 2400, vol: 0.55 - i * 0.05 }); s.tone({ at: t + 0.13, dur: 0.1, type: 'sawtooth', f: [[0, 380], [0.09, 300]], low: 1500, vol: 0.35 - i * 0.04 }); } }],
    sv_stampede: [12.8, 0.95, 0, (s) => { // hooves by the hundred over a rumble that swells and dies away
      const env = [[0, 0], [1.8, 0.7], [4, 1], [9.5, 0.95], [12, 0.15], [12.7, 0]], lvl = (t) => smoothstep(0, 2, t) * (1 - smoothstep(9.6, 12.4, t));
      s.noise({ dur: 12.7, type: 'lowpass', f: 95, vol: 1, env, flutter: [11, 0.35] }); s.noise({ dur: 12.7, type: 'lowpass', f: 260, vol: 0.5, env, flutter: [8.6, 0.5] });
      for (let t = 0.3; t < 12.2; t += 0.062) { const f = 62 + Math.random() * 60, v = lvl(t); s.tone({ at: t + Math.random() * 0.03, dur: 0.11, f: [[0, f * 1.8], [0.08, f]], vol: 0.5 * v + 0.01 }); if (Math.random() < 0.45) s.noise({ at: t, dur: 0.05, f: 500 + Math.random() * 700, vol: 0.28 * v + 0.005 }); }
    }],
    sv_dash: [5.8, 0.6, 0, (s) => { s.noise({ dur: 5.7, f: [[0, 500], [1.4, 1900], [3.6, 2200], [5.6, 500]], q: 0.8, vol: 0.6, env: [[1, 0.8], [3.8, 1], [5.6, 0]] }); for (let t = 0.3; t < 5.3; t += 0.13) s.tone({ at: t, dur: 0.07, f: [[0, 190], [0.06, 85]], vol: 0.6 * smoothstep(0, 1.2, t) * (1 - smoothstep(4.2, 5.4, t)) + 0.01 }); }],
    sv_chirp: [0.6, 0.45, 0.06, (s) => [0, 0.2].forEach((t) => s.tone({ at: t, dur: 0.15, type: 'triangle', f: [[0, 1500], [0.05, 2300], [0.14, 1300]], vol: 0.8 }))],
    sv_munch: [2.4, 0.5, 0.05, (s) => { many(9, (i) => s.noise({ at: 0.6 + i * 0.17, dur: 0.1, f: i % 2 ? 1700 : 2500, q: 1.2, vol: 0.7, attack: 0.02 })); s.tone({ at: 0.1, dur: 0.7, f: [[0, 105], [0.6, 135]], vol: 0.5, vib: [6, 4], env: [[0.2, 1], [0.68, 0]] }); }],
    sv_bow: [3.4, 0.4, 0, (s) => { [76, 72, 69, 64, 60, 57].forEach((n, i) => wood(s, 0.1 + i * 0.17, n, 0.6)); [57, 60, 64, 69, 72, 76].forEach((n, i) => wood(s, 2.3 + i * 0.13, n, 0.5)); }],
    sv_snort: [3, 0.65, 0.04, (s) => { for (const t of [0, 0.5]) s.noise({ at: t, dur: 0.35, f: [[0, 700], [0.3, 380]], q: 0.8, vol: 1, attack: 0.03, flutter: [34, 0.4] }); for (const t of [0.9, 1.25, 1.6]) s.noise({ at: t, dur: 0.25, f: 1300, q: 0.9, vol: 0.45, attack: 0.08 }); for (let i = 0; i < 5; i++) s.tone({ at: 1.9 + i * 0.17, dur: 0.16, f: [[0, 120], [0.12, 48]], vol: 0.9 }); }],
    sv_yawn: [3.8, 0.75, 0.03, (s) => { s.noise({ dur: 0.6, f: [[0, 2000], [0.5, 700]], q: 0.6, vol: 0.5 }); for (const [m, v] of [[1, 1], [2, 0.4]]) s.tone({ at: 0.5, dur: 2, type: 'sawtooth', f: [[0, 85 * m], [0.8, 150 * m], [1.9, 62 * m]], low: 650, vib: [5, 5], vol: 0.6 * v, env: [[0.5, 0.9], [1.2, 1], [1.95, 0]] }); for (let i = 0; i < 4; i++) s.tone({ at: 2.7 + i * 0.2, dur: 0.17, type: 'sawtooth', f: [[0, 120], [0.14, 80]], low: 500, vol: 0.6 - i * 0.1 }); }],
    sv_bubbles: [4, 0.55, 0.04, (s) => { many(38, (i, r) => { const f = 150 + Math.random() * 420; s.tone({ at: 0.2 + r * 2.8, dur: 0.1, f: [[0, f], [0.09, f * 2]], vol: 0.4 }); }); s.noise({ at: 3.35, dur: 0.5, f: [[0, 900], [0.4, 2600]], q: 0.6, vol: 1 }); }],
    sv_meerkats: [4.2, 0.5, 0, (s) => { [72, 74, 76, 79, 81, 76, 72, 81, 74, 79].forEach((n, i) => { wood(s, 0.35 + i * 0.24, n, 0.7, 0.35); s.tone({ at: 0.37 + i * 0.24, dur: 0.07, f: [[0, N(n) * 2], [0.06, N(n) * 2.6]], vol: 0.2 }); }); [72, 76, 79, 84].forEach((n) => wood(s, 2.95, n, 0.5, 0.9)); }],
    sv_boom: [3.2, 0.65, 0.03, (s) => { for (const [t, d] of [[0, 0.3], [0.4, 0.3]]) s.tone({ at: t, dur: d, f: [[0, 105], [d, 85]], vol: 0.9, env: [[0.06, 1], [d * 0.7, 0.8], [d, 0]] }); s.noise({ at: 0.6, dur: 0.3, f: 1900, q: 0.8, vol: 0.5 }); s.tone({ at: 2.75, dur: 0.18, f: [[0, 320], [0.15, 900]], vol: 0.5 }); }],
    sv_patter: [4, 0.55, 0.03, (s) => { for (let t = 0.1; t < 3.9; t += 0.15) { const v = smoothstep(0, 0.6, t) * (1 - smoothstep(3.1, 4, t)); s.tone({ at: t, dur: 0.08, f: [[0, 230], [0.07, 120]], vol: 0.7 * v + 0.01 }); s.noise({ at: t, dur: 0.05, f: 1400, vol: 0.3 * v + 0.01 }); } }],
    sv_flamingo: [5, 0.45, 0, (s) => { many(13, (i, r) => { const t = i * 0.13 + r * 0.1; for (const m of [1, 1.5]) s.tone({ at: t, dur: 0.13, type: 'sawtooth', f: [[0, (400 + r * 160) * m], [0.12, (340 + r * 120) * m]], low: 1700, vol: 0.28 }); }); for (let i = 0; i < 26; i++) s.noise({ at: 0.15 + i * 0.17, dur: 0.12, f: 900, q: 0.7, vol: 0.4 * (1 - i / 30), attack: 0.04 }); }],
    sv_eagle: [1.9, 0.4, 0.04, (s) => { [0, 0.42, 0.66, 0.88, 1.08].forEach((t, i) => s.tone({ at: t, dur: i ? 0.2 : 0.38, type: 'triangle', f: [[0, 1700], [0.06, 2500 - i * 90], [i ? 0.19 : 0.36, 1500]], vib: [30, 60], vol: 0.8 - i * 0.08, env: [[0.03, 1], [i ? 0.12 : 0.26, 0.7], [i ? 0.2 : 0.38, 0]] })); }],
    sv_oink: [3.6, 0.55, 0.04, (s) => { for (const [t, f] of [[0, 130], [0.24, 150], [0.7, 260], [0.92, 280], [1.5, 135], [2.1, 270]]) { s.tone({ at: t, dur: 0.16, type: 'sawtooth', f: [[0, f], [0.07, f * 1.4], [0.15, f * 0.9]], low: 1100, vib: [38, 24], vol: 0.6 }); s.noise({ at: t, dur: 0.14, f: 700, vol: 0.35 }); } for (let t = 0.3; t < 3.4; t += 0.11) s.tone({ at: t, dur: 0.05, f: [[0, 260], [0.04, 150]], vol: 0.2 }); }],
    sv_flock: [2.6, 0.5, 0.04, (s) => { many(30, (i, r) => s.noise({ at: i * 0.06, dur: 0.07, f: 1200 + r * 900, q: 0.8, vol: 0.6 * (1 - i / 34), attack: 0.02 })); many(16, (i, r) => { const f = 2200 + r * 1500; s.tone({ at: 0.1 + i * 0.13, dur: 0.08, f: [[0, f], [0.07, f * 1.35]], vol: 0.3 }); }); }],
    sv_leaves: [1.3, 0.55, 0.1, (s) => many(14, (i) => s.noise({ at: i * 0.07 + Math.random() * 0.03, dur: 0.17, f: 2800 + Math.random() * 2600, q: 0.8, vol: 0.75 * (1 - i / 16), attack: 0.03 }))],
    sv_devil: [6, 0.6, 0, (s) => { s.noise({ dur: 5.9, f: [[0, 350], [1.5, 1300], [3, 800], [4.4, 1500], [5.8, 300]], q: 2.2, vol: 0.9, env: [[1, 1], [4.6, 0.8], [5.8, 0]], flutter: [5, 0.35] }); s.noise({ dur: 5.9, type: 'highpass', f: 3800, vol: 0.2, env: [[1.2, 1], [4.4, 0.8], [5.8, 0]], flutter: [9, 0.4] }); }],
    sv_splash: [1, 0.6, 0.1, (s) => { s.noise({ dur: 0.75, f: [[0, 2500], [0.7, 700]], q: 0.6, vol: 1 }); s.noise({ dur: 0.25, type: 'lowpass', f: 420, vol: 0.9 }); many(8, (i, r) => s.tone({ at: 0.12 + r * 0.6, dur: 0.09, f: [[0, 400 + r * 600], [0.08, 900 + r * 900]], vol: 0.3 })); }],
    sv_fire: [2.4, 0.55, 0.05, (s) => { s.noise({ dur: 0.9, f: [[0, 300], [0.25, 1100], [0.8, 400]], q: 0.7, vol: 0.8, attack: 0.1 }); many(20, (i, r) => s.noise({ at: 0.2 + r * 2, dur: 0.02 + Math.random() * 0.03, f: 1800 + Math.random() * 2600, q: 1.5, vol: 0.7 * (1.2 - r), attack: 0.001 })); }],
    sv_puff: [0.45, 0.5, 0.14, (s) => { s.noise({ dur: 0.4, f: [[0, 1500], [0.35, 600]], q: 0.7, vol: 0.8, attack: 0.03 }); s.tone({ dur: 0.15, f: [[0, 140], [0.12, 60]], vol: 0.6 }); }],
  };

  // ---------------------------------------------------------- poses: idle motion plus whatever is being acted
  const waterBase = water.geometry.attributes.position.array.slice();
  const nod = (t, ph) => smoothstep(-0.35, 0.35, Math.sin(t * 0.33 + ph)); // slowly alternates between two positions
  let fireLevel = 0, flyLevel = 0, glint = 1;
  const grazers = (r, t, dt) => {
    r.phase += dt * 13.5 * r.gait;
    const g = r.gait, gnu = r.kind === 'gnu', eat = nod(t, r.i * 2.1) * (1 - g), bob = Math.sin(r.phase);
    r.body.position.y = Math.abs(bob) * 0.24 * g + r.hop;
    r.body.rotation.x = Math.cos(r.phase) * 0.11 * g;
    r.neck.rotation.x = gnu ? 0.05 + eat * 0.62 + Math.sin(r.phase + 1) * 0.12 * g : lerp(0.0, 1.62, eat) + (0.35 + Math.sin(r.phase + 1) * 0.12) * g + Math.sin(t * 2.6 + r.i) * 0.05 * eat;
    r.neck.rotation.y = Math.sin(t * 0.5 + r.i * 1.9) * 0.22 * (1 - eat) * (1 - g);
    r.legs.forEach((l, i) => { l.rotation.x = Math.sin(r.phase + (i < 2 ? 0 : 2.4) + (i % 2) * 0.5) * 0.85 * g; });
  };
  function pose(t, dt) {
    for (const h of herd) grazers(h, t, dt);
    elephants.forEach((e, i) => {
      const L = e.lift;
      e.body.position.y = e.hop;
      e.head.rotation.x = lerp(0.12 + Math.sin(t * 0.6 + i) * 0.05, -0.32, L);
      e.head.rotation.z = Math.sin(t * 0.45 + i * 2) * 0.03;
      const flap = Math.sin(t * (1.5 + i * 0.2) + i) * 0.16 * (1 - e.flap) + Math.sin(t * 13) * 0.3 * e.flap;
      e.ears[0].rotation.y = -0.5 - flap + e.flap * 0.35; e.ears[1].rotation.y = 0.5 + flap - e.flap * 0.35;
      e.trunk.forEach((n, k) => { n.rotation.x = lerp([-0.42, 0.06, 0.12, 0.05, -0.12, -0.3][k] + Math.sin(t * 0.9 - k * 0.6 + i * 2) * 0.07, [-1.5, -0.28, -0.32, -0.3, -0.18, 0.1][k] + Math.sin(t * 5 - k) * 0.05, L); });
    });
    giraffes.forEach((g, i) => {
      const sway = Math.sin(t * 0.5 + i * 2.2);
      g.body.rotation.x = g.bow * 0.13;
      g.neck.rotation.x = 0.16 + sway * 0.05 + g.bow * 2.12 - g.reach * 0.14;
      g.neck.rotation.z = sway * 0.03;
      g.head.rotation.x = 0.18 + Math.sin(t * 0.8 + i) * 0.08 - g.bow * 0.95 - g.reach * (0.75 - Math.sin(t * 9) * 0.12);
      g.head.rotation.y = Math.sin(t * 0.37 + i * 3) * 0.35 * (1 - g.bow);
    });
    rhino.head.rotation.x = 0.15 + nod(t, 4) * 0.3 * (1 - rhino.low) + rhino.low * 0.42; rhino.head.rotation.y = Math.sin(t * 0.4) * 0.15 * (1 - rhino.low);
    rhino.body.rotation.z = Math.sin(t * 13) * 0.035 * rhino.paw; rhino.body.rotation.x = rhino.low * 0.05;
    hippos.forEach((h, i) => {
      h.body.position.y = Math.sin(t * 0.9 + i * 2) * 0.05 + h.rise;
      h.body.rotation.x = -h.yawn * 0.12;
      h.head.rotation.x = Math.sin(t * 0.7 + i) * 0.04 - h.yawn * 0.62; h.jaw.rotation.x = h.yawn * 0.98;
    });
    lion.head.rotation.set(-lion.roar * 0.38, Math.sin(t * 0.4) * 0.3 * (1 - lion.roar), Math.sin(t * 24) * 0.17 * lion.roar);
    lion.body.scale.setScalar(1 + lion.roar * 0.05 + Math.sin(t * 1.4) * 0.008);
    lioness.head.position.y = 0.98 + lioness.up * 0.12;
    lioness.head.rotation.set(-lioness.up * 0.65, Math.sin(t * 0.33 + 2) * 0.45 * (1 - lioness.up), lioness.up * 0.25 + Math.sin(t * 0.33) * 0.05);
    cub.head.rotation.set(Math.sin(t * 1.3) * 0.1, Math.sin(t * 0.9) * 0.4, Math.sin(t * 0.7) * 0.18);
    cheetah.phase += dt * 17 * cheetah.gait;
    cheetah.body.position.y = Math.abs(Math.sin(cheetah.phase)) * 0.2 * cheetah.gait; cheetah.body.rotation.x = Math.cos(cheetah.phase) * 0.16 * cheetah.gait;
    cheetah.legs.forEach((l, i) => { l.rotation.x = Math.sin(cheetah.phase + (i < 2 ? 0 : 2.8) + (i % 2) * 0.35) * 1.05 * cheetah.gait; });
    const o = ostrich;
    o.phase += dt * 15 * o.gait;
    o.body.rotation.x = o.hide * 0.42; o.body.position.y = Math.abs(Math.sin(o.phase)) * 0.12 * o.gait; o.body.rotation.z = Math.sin(t * 9) * 0.06 * o.hide;
    o.neck.rotation.x = Math.sin(t * 0.8) * 0.06 + o.hide * 2.15 + o.gait * 0.3; o.neck.rotation.y = Math.sin(t * 0.55) * 0.55 * (1 - o.hide) * (1 - o.gait);
    o.legs.forEach((l, i) => { l.rotation.x = Math.sin(o.phase + i * Math.PI) * 0.85 * o.gait; });
    flamingos.forEach((f, i) => {
      const y = f.fly;
      f.body.position.y = Math.sin(t * 14 + i) * 0.06 * y; f.body.rotation.x = Math.sin(t * 0.8 + i * 1.7) * 0.05 * (1 - y) + y * 0.75;
      f.wings.forEach((w, k) => { w.rotation.z = (k ? 1 : -1) * lerp(-1.42, Math.sin(t * 14 + i) * 0.75, y); });
    });
    eagles.forEach((e, i) => {
      const a = e.a0 + t * 0.24, r = lerp(10.5 - i * 2.5, 3.2, e.dive), y = lerp(10.4 + i * 1.6 + Math.sin(t * 0.5 + i) * 0.5, 0.7, e.dive);
      e.root.position.set(W.x + Math.cos(a) * r, y, W.z + Math.sin(a) * r);
      e.root.rotation.set(0, -a, -0.28); // YXZ: facing along the circle, banked into the turn
      const flap = Math.sin(t * (e.dive > 0.02 ? 9 : 2.1) + i) * (e.dive > 0.02 ? 0.45 : 0.1);
      e.wings[0].rotation.z = -0.12 - flap; e.wings[1].rotation.z = 0.12 + flap;
    });
    warthogs.forEach((w, i) => { w.body.position.y = Math.abs(Math.sin(t * 13 + i * 2)) * 0.13 * w.trot; w.body.rotation.x = nod(t, i * 1.4 + 1) * 0.16 * (1 - w.trot); });
    meerkats.forEach((m, i) => { m.body.position.y = -0.24 + Math.sin(t * 1.1 + i * 1.9) * 0.04 + m.up; m.head.rotation.y = Math.sin(Math.sin(t * 0.8 + i * 2.3) * 2.6) * 0.75; m.head.rotation.x = Math.sin(t * 0.6 + i) * 0.1; });
    canopies.forEach((c) => {
      const u = c.userData; u.shake *= Math.exp(-2.2 * dt); if (u.shake < 1e-4) u.shake = 0;
      c.rotation.z = Math.sin(t * 0.8 + u.phase) * 0.012 + Math.sin(t * 24) * u.shake; c.rotation.x = Math.cos(t * 0.7 + u.phase) * 0.012 + Math.cos(t * 21) * u.shake;
    });
    tails.forEach((n) => { const p = n.userData.phase, flick = smoothstep(0.55, 0.95, Math.sin(t * 0.9 + p * 2.3)); n.rotation.z = Math.sin(t * 1.3 + p) * 0.12 + Math.sin(t * 11 + p) * 0.5 * flick; n.rotation.x = (n.userData.lying ? 1.25 : 0.28) + Math.sin(t * 0.7 + p) * 0.08; });
    for (const h of herd) if (h.gait) tails[h.i + 5].rotation.x = lerp(0.28, 1.2, h.gait);
    cheetah.tail.rotation.x = 0.6 + cheetah.gait * 0.7;
    for (const n of eyes) { const u = n.userData, b = (t * 0.27 + u.phase * 0.37) % 1 > 0.965 ? 0.12 : 1, r = u.r * glint; n.scale.set(r, r * b, r); }
  }

  // ---------------------------------------------------------- lifecycle
  let frame = 0;
  pose(0, 0); pushBatches(0, 1);
  return {
    group, presets: PRESETS,
    camera: { pos: [2.5, 8.6, 29.5], target: [0, 3.1, 0], minDistance: 11, maxDistance: 40, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 60, far: 430, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['sv_plain', 'sv_night'],
    joins: ['sv_lion', 'sv_lioness', 'sv_cub', 'sv_elephant0', 'sv_elephant1', 'sv_calf', 'sv_giraffe0', 'sv_giraffe1', 'sv_zebra0', 'sv_zebra1', 'sv_zebra2', 'sv_zebra3', 'sv_foal',
      'sv_wildebeest', 'sv_rhino', 'sv_hippo0', 'sv_hippo1', 'sv_meerkats', 'sv_cheetah', 'sv_ostrich', 'sv_flamingos', 'sv_eagle', 'sv_warthogs', 'sv_baobab', 'sv_acacia', 'sv_termite', 'sv_fire', 'sv_water', 'sv_ground', 'sun'],

    onLighting(cur) {
      const c = cur.colors, n = cur.nums;
      waterMat.color.copy(c.water); waterMat.emissive.copy(c.sheen);
      cloudsMat.color.copy(c.cloud); cloudsMat.emissive.copy(c.cloudGlow);
      eyeMat.color.copy(c.eye);
      groundMat.emissive.copy(c.mist); propMat.emissive.copy(c.mist).multiplyScalar(0.6);
      fx.mesh.material.color.copy(c.fx);
      fireLevel = n.fire; glint = n.glint;
      bigSun.visible = n.bigSun > 0.02;
      if (bigSun.visible) { bigSun.position.copy(cur.discDir).multiplyScalar(445); bigSun.lookAt(0, 0, 0); bigSun.scale.setScalar(Math.max(n.bigSun, TINY)); sunMat.color.copy(c.disc); }
      milky.visible = n.milky > 0.02; milkyMat.opacity = n.milky;
      flyLevel = n.milky; flies.visible = n.milky > 0.05;
    },
    onTime(name) { audio.setBeds(name === 'night' ? ['sv_night'] : ['sv_plain']); },
    busy: () => sched.busy(),
    tap,

    update(dt, t) {
      sched.update(dt);
      pose(t, dt);
      // at rest each batch refreshes every other frame, which halves the uploads
      if (sched.busy()) pushBatches(0, 1); else pushBatches(frame & 1, 2);
      frame++;

      const p = water.geometry.attributes.position;
      if (frame % 2) { for (let i = 0; i < p.count; i++) { const x = waterBase[i * 3], z = waterBase[i * 3 + 2]; p.array[i * 3 + 1] = 0.045 * Math.sin(x * 1.3 + t * 1.4) + 0.04 * Math.sin(z * 1.6 - t * 1.8 + x * 0.4); } p.needsUpdate = true; }

      const lit = Math.max(fireLevel, flare);
      flames.visible = lit > 0.05;
      if (flames.visible) {
        const k = lit * (1 + flare * 0.35);
        flames.scale.set(k * (0.92 + 0.1 * Math.sin(t * 17)), Math.max(k * (1 + 0.2 * Math.sin(t * 19) + 0.12 * Math.sin(t * 31)), TINY), k * (0.92 + 0.1 * Math.cos(t * 23)));
        flames.rotation.y = Math.sin(t * 5) * 0.25;
        if (Math.random() < dt * 5) fx.emit(1, FIRE.x, FIRE.y + 1, FIRE.z, { color: C('#ffa83c').multiplyScalar(2), speed: 0.4, up: 2.4, size: 0.05, life: 1.2, g: -0.4, jitter: 0.4 });
      }
      if (flies.visible) {
        flyMat.opacity = flyLevel * 0.95;
        for (let i = 0; i < FLIES; i++) { const [x, y, z, s] = flySeed[i], on = Math.sin(t * 1.3 + s * 5) > -0.35; flyPos[i * 3] = x + Math.sin(t * 0.5 + s) * 1.1; flyPos[i * 3 + 1] = on ? y + Math.sin(t * 0.9 + s * 2) * 0.35 : -50; flyPos[i * 3 + 2] = z + Math.cos(t * 0.4 + s * 3) * 1.1; }
        flies.geometry.attributes.position.needsUpdate = true;
      }
      drift.rotation.y = t * 0.004;
      clouds.rotation.y = t * 0.002;
      fx.step(dt);
    },

    // for tests
    debug: { items, homes, herd, sched, rig, camera },

    dispose() {
      sched.active.clear();
      fx.dispose();
      for (const { m } of batches) m.dispose();
      drift.dispose();
      disposeObject(group);
      for (const p of proxies) p.geometry.dispose();
      for (const m of [groundMat, propMat, instMat, tintMat, cloudsMat, waterMat, eyeMat, fireMat, sunMat, proxyMat, milkyMat, flyMat]) m.dispose();
    },
  };
}
