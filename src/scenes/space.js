// Moonbase: a working lunar colony under a rising Earth. Linked domes and a greenhouse, a launch
// pad with a rocket that flies round the Earth and lands again, a mining rig, solar rows, a rover
// going its rounds, an old lander, a crew with too much time on their hands, and two locals.
//
// Built for a weak GPU: all scenery that never moves is one mesh (plus one of small stuff without
// shadows), ground, craters and mountains are another, lamplight is one additive decal mesh, and
// taps test invisible proxy shapes. Only stock materials: the Earth's night side is a shell with
// per-vertex alpha, and its city lights are points coloured on the CPU.
//
// Extra preset keys: ground (regolith tint), warm/gain (tint on everything built), window, lamp
// (strength of the light pools), sky (extra stars), eX/eY/eZ (where the Earth's sun is), eGain.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh, mergeGeometries,
  blob, box, cone, makeParticles, makeScheduler, disposeObject, faceCamera, pop, hold, clamp01, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#02040f', horizon: '#12265a', el: 44, az: 38, sun: '#fffaf0', sunI: 3.0, disc: '#fffdf2', discShow: 1,
    hemiSky: '#aebfe8', hemiGround: '#8a8a96', hemiI: 0.95, stars: 0.75, glow: 0.12,
    ground: '#ffffff', warm: '#ffffff', gain: 1, window: '#ffdc8c', lamp: 0, sky: 0.55, eX: 0.35, eY: 0.32, eZ: 0.88, eGain: 1,
  },
  sunset: {
    top: '#090530', horizon: '#a8487a', el: 17, discEl: 11, az: 14, sun: '#ffb85c', sunI: 3.9, disc: '#ffe0a0', discShow: 1,
    hemiSky: '#7a86e0', hemiGround: '#6e5a9c', hemiI: 1.4, stars: 0.8, glow: 0.8,
    ground: '#fff2e2', warm: '#fff4e6', gain: 1.15, window: '#ffd070', lamp: 0.45, sky: 0.8, eX: 0.8, eY: 0.25, eZ: 0.55, eGain: 1,
  },
  night: {
    top: '#010312', horizon: '#142a62', el: 46, discEl: 8, az: -18, sun: '#8fb6ff', sunI: 1.5, disc: '#9fb6ff', discShow: 0,
    hemiSky: '#4e70c8', hemiGround: '#2a3468', hemiI: 1.6, stars: 1, glow: 0.05,
    ground: '#eef2ff', warm: '#ffe8cc', gain: 2.05, window: '#ffc860', lamp: 0.75, sky: 1, eX: 0.93, eY: 0.3, eZ: 0.2, eGain: 1.05,
  },
};

const WHITE = '#eef1f6', GREY = '#a9afbc', STEEL = '#6d7484', DARK = '#2b3040', ORANGE = '#f2762e', NAVY = '#2c4a86', GOLD = '#e8b23c', RED = '#dc3f36';
const DUST = { day: ['#c9cbd2', '#a9abb4', '#e2e3e8'], sunset: ['#e0a08c', '#b87684', '#f4c4a4'], night: ['#6f86c4', '#566aa6', '#8fa4dc'] };
const FIRE = ['#fff6c8', '#ffd35a', '#ff9a34', '#ff6424'];

// Coastlines as rough [lon, lat] outlines: enough for the continents to be recognisable
const LAND = [
  [-168, 66, -156, 71, -125, 70, -95, 72, -82, 68, -95, 60, -80, 52, -78, 62, -65, 60, -55, 52, -66, 45, -75, 38, -81, 30, -80, 25, -84, 30, -97, 27, -97, 20, -90, 21, -87, 16, -83, 10, -78, 8, -85, 11, -95, 16, -105, 20, -112, 30, -118, 34, -124, 42, -125, 49, -135, 58, -150, 60, -165, 55, -160, 60],
  [-55, 82, -25, 82, -20, 72, -43, 60, -53, 67, -58, 75],
  [-78, 8, -62, 10, -50, 1, -35, -6, -39, -17, -48, -27, -57, -37, -65, -45, -69, -54, -74, -50, -71, -30, -76, -14, -81, -5],
  [-16, 15, -17, 21, -6, 35, 10, 37, 20, 32, 32, 31, 37, 20, 43, 11, 51, 11, 40, -5, 40, -16, 33, -27, 26, -34, 18, -34, 12, -18, 13, -5, 9, 4, -5, 5],
  [-9, 37, -9, 43, -2, 44, -4, 48, 8, 54, 20, 55, 28, 60, 22, 64, 18, 61, 12, 56, 5, 60, 14, 68, 28, 71, 45, 67, 70, 72, 105, 77, 140, 73, 178, 68, 170, 60, 162, 58, 156, 51, 155, 60, 140, 55, 135, 45, 128, 38, 126, 34, 122, 39, 118, 38, 122, 30, 115, 22, 108, 20, 108, 11, 103, 11, 100, 14, 103, 2, 99, 8, 97, 17, 90, 22, 80, 13, 77, 8, 73, 18, 66, 25, 57, 26, 50, 30, 56, 25, 59, 22, 52, 16, 43, 13, 38, 22, 34, 28, 35, 36, 27, 37, 23, 37, 18, 41, 13, 45, 17, 40, 12, 43, 8, 44, 3, 42, 0, 38, -5, 36],
  [-6, 50, 2, 52, -2, 58, -7, 58], [130, 31, 137, 34, 142, 37, 145, 44, 140, 43, 136, 37], [95, 6, 106, -5, 103, -6, 96, 1], [109, 1, 117, 7, 119, 0, 114, -5],
  [105, -5, 115, -7, 115, -10, 105, -8], [130, 0, 146, -4, 151, -11, 141, -10, 133, -5], [119, 19, 127, 8, 122, 6, 119, 13],
  [113, -22, 122, -17, 130, -11, 136, -11, 136, -17, 140, -17, 142, -10, 146, -19, 154, -26, 151, -35, 146, -39, 139, -37, 135, -34, 129, -32, 118, -36, 114, -34],
  [144, -40, 149, -40, 147, -44], [173, -34, 179, -38, 174, -42, 167, -47, 170, -43, 173, -39], [43, -16, 51, -14, 48, -26, 43, -24],
];
const CITIES = [151, -34, 145, -38, 153, -27, 116, -32, 139, -35, 174, -37, 140, 36, 135, 35, 127, 37, 121, 31, 114, 23, 116, 40, 106, 30, 121, 14, 107, -6, 101, 14, 104, 1, 88, 23, 77, 28, 73, 19, 80, 13, 78, 17, 67, 25, 55, 25,
  51, 35, 29, 41, 31, 30, 37, 56, 13, 52, 2, 49, 0, 51, -4, 40, 12, 42, 21, 52, 18, 59, 3, 7, 28, -26, 18, -34, 37, -1, -74, 41, -71, 42, -77, 39, -84, 34, -80, 26, -88, 42, -97, 33, -95, 30, -118, 34, -122, 38, -122, 48, -99, 19, -47, -23, -43, -23, -58, -34, -77, -12, -74, 5];

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(1969);
  const jit = (color, amt = 0.05) => jitter(color, amt, rand);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const wp = V(0, 0, 0), wq = V(0, 0, 0), UP = V(0, 1, 0), tq = new THREE.Quaternion(), tq2 = new THREE.Quaternion();
  let look = ctx.preset(), quiet = false; // quiet: reset() is running every animation to its end
  const sfx = (name, pos, vol, rate) => { if (!quiet) audio.play(name, pos, vol, rate); };

  // ---------------------------------------------------------- materials (all our own)
  const lit = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const plain = (o = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, ...o });
  const adds = (o = {}) => plain({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, ...o });
  const groundMat = lit(), propMat = lit({ shadowSide: THREE.BackSide }), plantMat = lit(), winMat = plain();
  const glassMat = lit({ transparent: true, opacity: 0.2, depthWrite: false, side: THREE.FrontSide });
  const redMat = plain(), chaseMats = [plain(), plain()], proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  const canvasTex = (w, h, draw) => {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    draw(cv.getContext('2d'));
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const radial = (stops) => canvasTex(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [k, a] of stops) r.addColorStop(k, `rgba(255,255,255,${a})`);
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  });
  const dot = radial([[0, 1], [0.3, 0.45], [1, 0]]);
  const airTex = radial([[0, 0.05], [0.5, 0.1], [0.66, 0.34], [0.715, 0.8], [0.74, 0.5], [0.82, 0.18], [1, 0]]); // the Earth's edge is at 0.72

  // ---------------------------------------------------------- geometry helpers
  const bit = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const gem = (color, r, x, y, z) => prep(new THREE.OctahedronGeometry(r, 0), C(color)).translate(x, y, z);
  const cyl = (color, r1, r0, h, seg, x, y, z, open = false) => prep(new THREE.CylinderGeometry(r1, r0, h, seg, 1, open), C(color)).translate(x, y, z);
  const part = (g, cast = true, mat = propMat) => mesh(mergeGeometries(g), mat, cast, false);
  function strut(color, a, b, w = 0.1) { // a square bar between two points
    wp.set(...b).sub(wq.set(...a));
    const len = wp.length(), g = prep(new THREE.BoxGeometry(w, len, w), C(color));
    g.applyQuaternion(tq.setFromUnitVectors(UP, wp.divideScalar(len)));
    return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  }
  function sheet() { // hand-made faces
    const pos = [], col = [];
    const tri = (a, b, c, k) => { pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) col.push(k.r, k.g, k.b); };
    return {
      tri, quad: (a, b, c, d, k) => { tri(a, b, c, k); tri(a, c, d, k); }, size: () => pos.length,
      geom() {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        g.computeVertexNormals();
        return g;
      },
    };
  }
  // Turn every face to look away from a point (shadows need honest normals)
  function outward(g, cx, cy, cz) {
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i += 9) {
      if ((p[i] - cx) * n[i] + (p[i + 1] - cy) * n[i + 1] + (p[i + 2] - cz) * n[i + 2] >= 0) continue;
      for (let k = 0; k < 3; k++) { const v = p[i + k]; p[i + k] = p[i + 3 + k]; p[i + 3 + k] = v; }
      for (let k = 0; k < 9; k++) n[i + k] *= -1;
    }
    return g;
  }
  const solids = [], trims = [], glows = [], reds = [], chase = [[], []], pools = [], halos = [], lands = []; // static scenery, merged further down
  const at = (x, z, ry = 0, y = 0) => { const o = new THREE.Object3D(); o.position.set(x, y, z); o.rotation.y = ry; o.updateMatrix(); return o; };
  const bake = (geoms, obj) => { for (const g of geoms) g.applyMatrix4(obj.matrix); return geoms; };
  const world = (obj, x, y, z) => V(x, y, z).applyMatrix4(obj.matrix);
  const pool = (x, z, r, color, k = 1) => pools.push([x, z, r, C(color).multiplyScalar(k)]);

  // ---------------------------------------------------------- ground
  const ALIEN = [{ x: -4.2, z: 11.2, r: 1.75, d: 0.5, h: 0.32 }, { x: 10.8, z: 11.2, r: 1.7, d: 0.5, h: 0.32 }];
  const CRATERS = [...ALIEN,
    { x: -20, z: 4, r: 3.0, d: 0.8, h: 0.55 }, { x: 20.5, z: -1.5, r: 2.6, d: 0.7, h: 0.5 }, { x: -9, z: -16.5, r: 2.4, d: 0.6, h: 0.45 }, { x: 9, z: -20, r: 4.0, d: 1.0, h: 0.7 },
    { x: -24, z: -13, r: 4.6, d: 1.2, h: 0.85 }, { x: 24, z: -17, r: 5.0, d: 1.3, h: 0.9 }, { x: -9, z: -30, r: 6.0, d: 1.5, h: 1.1 }, { x: 22, z: -39, r: 8, d: 1.8, h: 1.4 }, { x: -34, z: -38, r: 9, d: 2, h: 1.6 },
    { x: -14, z: 21, r: 3.4, d: 0.8, h: 0.5 }, { x: 6, z: 24, r: 4.2, d: 0.9, h: 0.6 }, { x: 25, z: 13, r: 4.4, d: 1.1, h: 0.75 }, { x: -31, z: 14, r: 6, d: 1.4, h: 1.0 }, { x: 40, z: 32, r: 9, d: 1.8, h: 1.3 }, { x: -22, z: 42, r: 9, d: 1.8, h: 1.3 },
  ];
  function plainH(x, z) { // the land before the craters: level where the base stands
    const r = Math.hypot(x, z), f = smoothstep(16, 36, r);
    if (!f) return 0;
    return f * ((vnoise(x * 0.06 + 7, z * 0.06 + 3) - 0.3) * 3 * (1 + 2.4 * smoothstep(50, 140, r)) + (vnoise(x * 0.17 + 40, z * 0.17) - 0.5) * 0.9);
  }
  const prof = (c, q) => (q >= 1.6 ? 0 : q >= 1 ? c.h * (1 - (q - 1) / 0.6) ** 2 : lerp(-c.d, c.h, smoothstep(0.45, 1, q)));
  function heightAt(x, z) {
    let h = plainH(x, z);
    for (const c of CRATERS) { const q = Math.hypot(x - c.x, z - c.z) / c.r; if (q < 1.6) h += prof(c, q); }
    return h;
  }
  const near = CRATERS.map((c) => [c, c.r * 2.6]);
  const REG = ['#b4b6be', '#c6c8cf', '#a3a5af', '#dcdde2'].map(C);
  const EARTH = V(49, 29.4, -114), ER = 15, earthDir = Math.atan2(-107, 46); // where the Earth hangs, seen from the base
  { // one polar mesh from the plaza to beyond the horizon
    const seg = 48, radii = [0];
    for (let r = 1.2; r < 24; r += 1.2) radii.push(r);
    for (let r = 25.5; r < 420; r *= 1.24) radii.push(r);
    radii.push(440);
    const vert = (ri, ai) => {
      const a = ((ai + (ri % 2) * 0.5) / seg) * TAU, r = radii[ri], x = Math.cos(a) * r, z = Math.sin(a) * r;
      let y = plainH(x, z);
      for (const c of CRATERS) { const q = Math.hypot(x - c.x, z - c.z) / c.r; if (q < 1.04) y -= (c.d + 1.3) * (1 - smoothstep(0.72, 1.04, q)); } // make room for the crater's own mesh
      return [x, y, z];
    };
    const s = sheet(), k = C('#ffffff');
    for (let ri = 0; ri < radii.length - 1; ri++) for (let ai = 0; ai < seg; ai++) {
      const a = vert(ri, ai), b = vert(ri, ai + 1), c = vert(ri + 1, ai), d = vert(ri + 1, ai + 1);
      if (ri % 2) { if (ri) s.tri(a, b, d, k); s.tri(a, d, c, k); } else { if (ri) s.tri(a, b, c, k); s.tri(b, d, c, k); }
    }
    lands.push(paint(s.geom(), (c) => {
      const col = REG[0].clone().lerp(REG[1], vnoise(c.x * 0.16 + 9, c.z * 0.16 + 2));
      for (const [cr, reach] of near) { // bright rays thrown out by the bigger impacts
        const dx = c.x - cr.x, dz = c.z - cr.z, dd = Math.hypot(dx, dz);
        if (dd < reach) col.lerp(REG[3], 0.5 * (1 - dd / reach) * (0.4 + 0.6 * vnoise(Math.atan2(dz, dx) * 4 + 20, cr.x)));
      }
      return jit(col, 0.028);
    }));
  }
  for (const c of CRATERS) { // each crater has its own rings, so rims are crisp however coarse the ground is
    const seg = c.r > 5 ? 16 : 14, qs = [0, 0.3, 0.52, 0.74, 0.9, 1, 1.2, 1.6], s = sheet();
    const v = (i, j) => {
      const a = ((j % seg) / seg) * TAU, wob = 1 + (vnoise((j % seg) * 0.9 + c.x, 3) - 0.5) * 0.16 * smoothstep(0.3, 0.8, qs[i]), q = qs[i];
      const x = c.x + Math.cos(a) * q * c.r * wob, z = c.z + Math.sin(a) * q * c.r * wob;
      let y = plainH(x, z) + prof(c, q) + (q > 0.8 && q < 1.2 ? (vnoise((j % seg) * 1.3 + c.z, 8) - 0.5) * c.h * 0.5 : 0);
      if (i === 0) y += c.r > 3.5 ? c.d * 0.45 : 0; // the big ones have a central peak
      if (q === 1.6) y -= 0.12;
      return [x, y, z];
    };
    for (let i = 0; i < qs.length - 1; i++) for (let j = 0; j < seg; j++) {
      const col = jit(qs[i] < 0.5 ? REG[2] : qs[i] < 0.88 ? REG[0] : qs[i] < 1.2 ? REG[3] : REG[1], 0.035);
      if (i) s.tri(v(i, j), v(i, j + 1), v(i + 1, j + 1), col);
      s.tri(v(i, j), v(i + 1, j + 1), v(i + 1, j), col);
    }
    lands.push(s.geom());
  }
  function ridge(r0, r1, r2, n, tall, seed, floor) { // a jagged range right round the horizon, low under the Earth
    const s = sheet(), crest = [];
    for (let j = 0; j < n; j++) {
      const a = (j / n) * TAU, off = Math.abs(Math.atan2(Math.sin(a - earthDir), Math.cos(a - earthDir)));
      const peak = vnoise(j * 0.21 + seed, 5) * 0.55 + (1 - Math.abs(2 * vnoise(j * 0.47 + seed, 9) - 1)) ** 2 * 0.6;
      crest.push(tall * lerp(floor, 1, smoothstep(0.17, 0.42, off)) * (0.25 + peak) * (j % 2 ? 0.34 + rand() * 0.3 : 0.75 + rand() * 0.75));
    }
    const rows = [[r0, 0], [lerp(r0, r1, 0.4), 0.3], [lerp(r0, r1, 0.75), 0.66], [r1, 1], [r2, 0]];
    const v = (i, jj) => {
      const j = jj % n, a = ((j + (i % 2) * 0.5) / n) * TAU, h = i % 2 ? (crest[j] + crest[(j + 1) % n]) / 2 : crest[j];
      const r = rows[i][0] * (1 + (vnoise(j * 0.7 + seed * 3, i * 3) - 0.5) * 0.09), k = rows[i][1];
      return [Math.cos(a) * r, k ? h * k * (i === 3 ? 1 : 0.75 + 0.5 * vnoise(j * 1.7 + seed, i * 7)) : -3, Math.sin(a) * r];
    };
    for (let i = 0; i < 4; i++) for (let j = 0; j < n; j++) {
      const a = v(i, j), b = v(i, j + 1), c = v(i + 1, j), d = v(i + 1, j + 1), tone = () => jit(REG[i > 1 ? 3 : 1], 0.07);
      if (i % 2) { s.tri(a, b, d, tone()); s.tri(a, d, c, tone()); } else { s.tri(a, b, c, tone()); s.tri(b, d, c, tone()); }
    }
    lands.push(s.geom());
  }
  ridge(88, 106, 120, 70, 14, 11, 0.25);
  ridge(145, 172, 200, 62, 38, 47, 0.16);

  const rock = (x, z, s, list = solids) => {
    const g = prep(new THREE.IcosahedronGeometry(1, s > 0.7 && list === solids ? 1 : 0)), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const px = p.getX(i), py = p.getY(i), pz = p.getZ(i), k = 0.72 + 0.55 * vnoise(px * 1.6 + x + 40, pz * 1.6 + py * 1.3 + z + 40); p.setXYZ(i, px * k, py * k, pz * k); }
    g.rotateY(rand() * 6).scale(s * (0.9 + rand() * 0.4), s * (0.6 + rand() * 0.35), s).translate(x, heightAt(x, z) + s * 0.18, z);
    list.push(paint(g, () => jit(C('#aeb0b9'), 0.09)));
  };
  for (const [x, z, s] of [[-16.6, 5.6, 0.9], [-17.6, 6.7, 0.5], [16.8, 8.6, 1.1], [18, 7.2, 0.55], [-7.2, 13.2, 0.5], [13.4, 12.8, 0.6], [-11.4, -13.4, 1.0], [-3.4, -15.2, 0.7], [16.6, -14.6, 1.3], [18.4, -13.2, 0.6], [-18.4, -6.4, 1.1], [3.6, 14.8, 0.35], [15.2, 11.2, 0.4], [-6.4, 9.6, 0.3], [-1.9, 13.6, 0.3], [-19.5, -1.5, 0.45]]) rock(x, z, s);
  for (let i = 0; i < 22; i++) { const a = rand() * TAU, r = 25 + rand() * 38; rock(Math.cos(a) * r, Math.sin(a) * r, 0.5 + rand() ** 2 * 2, lands); }

  // ---------------------------------------------------------- domes and tunnels
  // A panelled dome. Window cells are truly inset: frame, reveal, then a glowing pane set back.
  function shell(R, seg, rows, y0, isWin, tones, squash = 1) {
    const s = sheet(), w = sheet(), pane = C('#ffffff'), frame = C(STEEL), dark = C(DARK), cols = tones.map(C);
    const v = (i, j, k = 1) => { const f = (i / rows) * Math.PI / 2, a = (j / seg) * TAU; return [Math.cos(f) * Math.cos(a) * R * k, y0 + Math.sin(f) * R * k * squash, Math.cos(f) * Math.sin(a) * R * k]; };
    for (let i = 0; i < rows; i++) for (let j = 0; j < seg; j++) {
      if (!isWin(i, j)) { if (i === rows - 1) s.tri(v(i, j), v(i, j + 1), v(i + 1, j), jit(cols[(i + j) % cols.length], 0.025)); else s.quad(v(i, j), v(i, j + 1), v(i + 1, j + 1), v(i + 1, j), jit(cols[(i + j) % cols.length], 0.025)); continue; }
      const o = [v(i, j), v(i, j + 1), v(i + 1, j + 1), v(i + 1, j)], u = [[0.15, 0.17], [0.85, 0.17], [0.85, 0.83], [0.15, 0.83]];
      const inn = u.map(([a, b]) => v(i + b, j + a, 1.012)), deep = u.map(([a, b]) => v(i + b, j + a, 0.965));
      for (let e = 0; e < 4; e++) { const f = (e + 1) % 4; s.quad(o[e], o[f], inn[f], inn[e], frame); s.quad(inn[e], inn[f], deep[f], deep[e], dark); }
      w.quad(...deep, pane);
    }
    return { s: [outward(s.geom(), 0, y0, 0)], g: w.size() ? [w.geom()] : [] };
  }
  function tunnel(ax, az, ra, bx, bz, rb, r = 0.95) {
    const d = Math.hypot(bx - ax, bz - az), L = d - ra - rb + 0.9, o = at(ax, az, Math.atan2(bx - ax, bz - az)), z0 = ra - 0.45, y = 0.72, s = [], g = [];
    s.push(prep(new THREE.CylinderGeometry(r, r, L, 10, 1, true), C(WHITE)).rotateX(Math.PI / 2).translate(0, y, z0 + L / 2));
    const n = Math.max(2, Math.round(L / 1.3));
    for (let i = 0; i <= n; i++) s.push(prep(new THREE.CylinderGeometry(r + 0.09, r + 0.09, 0.2, 10, 1), C(i % 2 ? GREY : ORANGE)).rotateX(Math.PI / 2).translate(0, y, z0 + (i / n) * L));
    for (let i = 0; i < n; i++) for (const sd of [-1, 1]) {
      const z = z0 + ((i + 0.5) / n) * L;
      s.push(box(DARK, 0.1, 0.44, 0.6, sd * (r - 0.01), y + 0.12, z)); g.push(box('#ffffff', 0.05, 0.3, 0.46, sd * (r + 0.03), y + 0.12, z));
    }
    solids.push(...bake(s, o)); glows.push(...bake(g, o));
  }

  const HAB = { x: -6.6, z: -6, R: 4.2, ry: 0.22 }, GREEN = { x: -14.2, z: -0.6, R: 3.5 }, OBS = { x: -15.6, z: -10.4, R: 2.3 }, LAB = { x: 1.2, z: -11.6 };
  const PAD = { x: 8.4, z: -6, y: 0.62 };

  // Command dome, with an airlock at the front
  const hab = at(HAB.x, HAB.z, HAB.ry);
  {
    const R = HAB.R, y0 = 0.9, sh = shell(R, 16, 5, y0, (i, j) => (i === 1 && j !== 3 && j !== 4) || (i === 3 && j % 2 === 0), [WHITE, '#dfe4ec']);
    const s = [...sh.s, cyl('#cfd5df', R + 0.06, R + 0.2, y0, 16, 0, y0 / 2, 0, true), cyl(ORANGE, R + 0.12, R + 0.12, 0.16, 16, 0, y0, 0, true), cyl(STEEL, R + 0.3, R + 0.45, 0.2, 16, 0, 0.1, 0)], g = [...sh.g];
    s.push(cyl(STEEL, 0.95, 1.1, 0.35, 10, 0, y0 + R, 0), cyl(ORANGE, 0.7, 0.98, 0.3, 10, 0, y0 + R + 0.72, 0)); g.push(cyl('#ffffff', 0.82, 0.82, 0.32, 10, 0, y0 + R + 0.42, 0, true)); // lookout on top
    trims.push(...bake([strut(STEEL, [0, y0 + R + 0.8, 0], [0, y0 + R + 2.6, 0], 0.07), strut(STEEL, [-0.45, y0 + R + 1.7, 0], [0.45, y0 + R + 1.7, 0], 0.05), strut(STEEL, [-0.3, y0 + R + 2.1, 0], [0.3, y0 + R + 2.1, 0], 0.05)], hab));
    reds.push(...bake([gem('#ffffff', 0.2, 0, y0 + R + 2.7, 0)], hab));
    // airlock
    const z = R + 1.35;
    s.push(prep(new THREE.CylinderGeometry(1.35, 1.35, 2.2, 12, 1), C('#d7dce5')).rotateX(Math.PI / 2).translate(0, 1.15, z - 1.2), prep(new THREE.CylinderGeometry(1.46, 1.46, 0.24, 12, 1), C(ORANGE)).rotateX(Math.PI / 2).translate(0, 1.15, z - 0.12), box(DARK, 1.5, 2.0, 0.1, 0, 1.12, z + 0.02));
    s.push(box(STEEL, 2.4, 0.14, 1.4, 0, 0.07, z + 0.7));
    g.push(box('#ffffff', 1.24, 1.8, 0.04, 0, 1.12, z + 0.08), box('#9fffd0', 0.12, 0.3, 0.05, 1.0, 1.5, z + 0.03));
    s.push(box(STEEL, 0.1, 1.2, 0.1, -1.1, 2.7, z - 0.7), box(STEEL, 0.1, 1.2, 0.1, 1.1, 2.7, z - 0.7), box(DARK, 3.5, 0.78, 0.12, 0, 3.35, z - 0.62));
    solids.push(...bake(s, hab)); glows.push(...bake(g, hab));
    const p = world(hab, 0, 0, z + 1.9); pool(p.x, p.z, 3.2, '#ffb45c', 0.85);
    for (let i = 0; i < 5; i++) { const q = world(hab, Math.cos(i * 1.25 + 2.3) * 5.4, 0, Math.sin(i * 1.25 + 2.3) * 5.4); pool(q.x, q.z, 2, '#ffb45c', 0.3); }
  }
  const door = part([box(ORANGE, 1.26, 1.84, 0.1, 0, 0, 0), box(WHITE, 0.9, 0.12, 0.06, 0, 0.45, 0.05), box(WHITE, 0.9, 0.12, 0.06, 0, -0.45, 0.05), box(DARK, 0.4, 0.3, 0.06, 0, 0.1, 0.05)], false);
  door.position.copy(world(hab, 0, 1.12, HAB.R + 1.46)); door.rotation.y = HAB.ry;
  group.add(door);

  tunnel(HAB.x, HAB.z, HAB.R, GREEN.x, GREEN.z, GREEN.R);
  tunnel(HAB.x, HAB.z, HAB.R, OBS.x, OBS.z, OBS.R);
  tunnel(HAB.x, HAB.z, HAB.R, LAB.x - 2.6, LAB.z + 0.4, 0.9, 0.85);

  // Greenhouse: glass over ribs, with a proper garden inside
  const plants = new THREE.Group(); plants.position.set(GREEN.x, 0.5, GREEN.z);
  {
    const { x, z, R } = GREEN, y0 = 0.7, o = at(x, z), seg = 10, s = [cyl(WHITE, R + 0.05, R + 0.2, y0, 20, 0, y0 / 2, 0), cyl('#3fae6a', R + 0.12, R + 0.12, 0.16, 20, 0, y0, 0, true)], t = [];
    const v = (f, a) => [Math.cos(f) * Math.cos(a) * R, y0 + Math.sin(f) * R, Math.cos(f) * Math.sin(a) * R];
    for (let j = 0; j < seg; j++) for (let i = 0; i < 4; i++) {
      const a = (j / seg) * TAU, b = ((j + 1) / seg) * TAU, f = (i / 4) * Math.PI / 2, f2 = ((i + 1) / 4) * Math.PI / 2;
      t.push(strut(WHITE, v(f, a), v(f2, a), 0.09)); if (i === 1 || i === 2) t.push(strut(WHITE, v(f, a), v(f, b), 0.08));
    }
    for (let i = 0; i < 5; i++) { const a = i * TAU / 5 + 0.3; t.push(strut(STEEL, [Math.cos(a) * 1.9, 2.75, Math.sin(a) * 1.9], [Math.cos(a) * 1.9, 3.35, Math.sin(a) * 1.9], 0.03)); glows.push(...bake([box('#ff9ae8', 0.75, 0.09, 0.2, 1.9, 2.7, 0).rotateY(-a)], o)); }
    t.push(cyl(WHITE, 0.4, 0.5, 0.2, 8, 0, y0 + R, 0)); reds.push(...bake([gem('#ffffff', 0.14, 0, y0 + R + 0.25, 0)], o));
    solids.push(...bake(s, o)); trims.push(...bake(t, o));
    const glass = new THREE.Mesh(paint(prep(new THREE.SphereGeometry(R, 20, 6, 0, TAU, 0, Math.PI / 2)), () => jit(C('#a8f0e0'), 0.1)), glassMat);
    glass.position.set(x, y0, z); glass.renderOrder = 2; group.add(glass);
    const g = [cyl('#6b4a34', R - 0.15, R - 0.15, 0.3, 16, 0, 0.12, 0), cyl('#8a5f40', 0.34, 0.2, 1.0, 6, 0, 0.7, 0), cyl('#8a5f40', 0.2, 0.15, 1.1, 5, 0, 1.4, 0)];
    g.push(blob('#4fb84a', 1.0, 0.75, 1.0, 0, 2.3, 0), blob('#6bd05a', 0.7, 0.55, 0.7, 0.5, 2.7, 0.2), blob('#3f9e42', 0.7, 0.5, 0.65, -0.6, 2.05, 0.3)); // the orange tree
    for (let i = 0; i < 12; i++) { const a = i * 2.4, r = 0.75 + (i % 3) * 0.12; g.push(gem('#ff9a2a', 0.14, Math.cos(a) * r, 1.9 + (i % 5) * 0.2, Math.sin(a) * r)); }
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU, r = 2.35 + (i % 2) * 0.45, px = Math.cos(a) * r, pz = Math.sin(a) * r, k = i % 6;
      if (k === 0) g.push(strut('#4fae3e', [px, 0.2, pz], [px, 1.5, pz], 0.07), cyl('#ffd23a', 0.32, 0.32, 0.07, 8, 0, 0, 0).rotateX(1.2).rotateY(Math.PI / 2 - a).translate(px, 1.55, pz), bit('#6a3f1e', 0.15, 0.15, 0.1, px * 1.03, 1.57, pz * 1.03));
      else if (k === 3) g.push(cone('#57c24a', 0.28, 0.9, 5, px, 0.7, pz), gem('#e8402e', 0.13, px * 1.08, 0.65, pz * 1.08), gem('#e8402e', 0.12, px * 1.05, 0.95, pz));
      else if (k % 2) g.push(bit('#8be05a', 0.3, 0.22, 0.3, px, 0.38, pz)); else g.push(bit('#ff8a2a', 0.26, 0.2, 0.26, px, 0.38, pz), gem('#3f9e42', 0.1, px, 0.6, pz));
    }
    const pm = mesh(mergeGeometries(g), plantMat, false, false); plants.add(pm); group.add(plants);
    pool(x, z + 0.4, 6, '#58ff9a', 0.34);
  }

  // Observatory: the whole cap turns
  {
    const o = at(OBS.x, OBS.z);
    solids.push(...bake([cyl('#cfd5df', OBS.R + 0.05, OBS.R + 0.2, 1.5, 14, 0, 0.75, 0), cyl(NAVY, OBS.R + 0.12, OBS.R + 0.12, 0.2, 14, 0, 1.5, 0)], o));
    for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU + 0.5; glows.push(...bake([box('#ffffff', 0.06, 0.42, 0.55, OBS.R + 0.13, 0.85, 0).rotateY(-a)], o)); }
  }
  const obs = part([...shell(OBS.R, 14, 5, 0, () => false, ['#dfe4ec', '#cdd4e0']).s, box(DARK, 0.75, 0.12, 2.3, 0, 1.75, 1.15).rotateX(0.62).translate(0, 0.35, -0.55),
    cyl(NAVY, 0.3, 0.34, 2.4, 10, 0, 0, 0).rotateX(0.95).translate(0, 1.7, 1.5), cyl(GOLD, 0.37, 0.37, 0.16, 10, 0, 1.1, 0).rotateX(0.95).translate(0, 1.7, 1.5)]);
  obs.position.set(OBS.x, 1.6, OBS.z); group.add(obs);

  // Laboratory module: a big can on legs with portholes
  const lab = at(LAB.x, LAB.z, -0.05);
  {
    const s = [], g = [], t = [], r = 1.65, y = 2.0, L = 6.4;
    s.push(prep(new THREE.CylinderGeometry(r, r, L, 14, 4, true), C(WHITE)).rotateZ(Math.PI / 2).translate(0, y, 0));
    for (const sd of [-1, 1]) s.push(prep(new THREE.CylinderGeometry(0.8, r, 0.6, 14, 1), C('#d3d9e3')).rotateZ(-sd * Math.PI / 2).translate(sd * (L / 2 + 0.3), y, 0));
    for (const x of [-3.2, -1.1, 1.1, 3.2]) s.push(prep(new THREE.CylinderGeometry(r + 0.08, r + 0.08, 0.22, 14, 1), C(Math.abs(x) > 2 ? NAVY : GREY)).rotateZ(Math.PI / 2).translate(x, y, 0));
    for (const x of [-2.6, 2.6]) for (const z of [-1, 1]) s.push(strut(STEEL, [x, 0.9, z * 0.9], [x, 0, z * 1.5], 0.18), cyl(DARK, 0.3, 0.36, 0.12, 7, x, 0.06, z * 1.5));
    for (const x of [-2.15, 0, 2.15]) for (const sd of [-1, 1]) {
      const put = (q) => q.rotateX(-0.2).translate(x, y + 0.3, r).rotateY(sd < 0 ? Math.PI : 0);
      t.push(put(prep(new THREE.TorusGeometry(0.46, 0.09, 3, 10), C(STEEL)))); g.push(put(cyl('#bff0ff', 0.44, 0.44, 0.06, 12, 0, 0, 0).rotateX(Math.PI / 2)));
    }
    s.push(box(GREY, 2.2, 0.35, 1.1, -1.4, y + r + 0.1, 0), cyl(STEEL, 0.45, 0.5, 0.5, 8, 1.6, y + r + 0.15, 0)); // roof plant
    reds.push(...bake([gem('#ffffff', 0.13, 1.6, y + r + 0.55, 0)], lab));
    solids.push(...bake(s, lab)); trims.push(...bake(t, lab)); glows.push(...bake(g, lab));
    pool(LAB.x, LAB.z + 2.6, 3, '#8fd8ff', 0.4);
  }

  // Tracking dish on a lattice mast behind the lab
  const DISH = { x: -1.6, z: -17, y: 5.4 };
  {
    const o = at(DISH.x, DISH.z), s = [cyl(STEEL, 1.7, 2.0, 0.3, 8, 0, 0.15, 0), cyl(GREY, 0.7, 0.7, 0.5, 8, 0, 5.05, 0)], c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const [x, z] = c[i], [x2, z2] = c[(i + 1) % 4];
      s.push(strut(WHITE, [x * 1.15, 0.2, z * 1.15], [x * 0.5, 4.9, z * 0.5], 0.16), strut(GREY, [x * 1.1, 0.5, z * 1.1], [x2 * 0.8, 2.6, z2 * 0.8], 0.08), strut(GREY, [x * 0.8, 2.6, z * 0.8], [x2 * 0.55, 4.7, z2 * 0.55], 0.08), strut(GREY, [x * 0.8, 2.6, z * 0.8], [x2 * 0.8, 2.6, z2 * 0.8], 0.08));
    }
    solids.push(...bake(s, o));
  }
  const dish = new THREE.Group(); dish.rotation.order = 'YXZ'; dish.position.set(DISH.x, DISH.y, DISH.z);
  const DISH_REST = [0.5, 0.62]; // yaw, tilt from straight up
  {
    const prof2 = [0, 0.7, 1.4, 2.05, 2.7].map((r) => new THREE.Vector2(r, r * r * 0.13)), bowl = prep(new THREE.LatheGeometry(prof2, 18));
    paint(bowl, (c, i) => jit(C((i >> 1) % 2 ? '#e8ecf3' : '#d6dce6'), 0.02));
    const s = [bowl, prep(new THREE.TorusGeometry(2.7, 0.07, 4, 18), C(ORANGE)).rotateX(Math.PI / 2).translate(0, 0.95, 0), cyl(STEEL, 0.5, 0.35, 0.7, 8, 0, -0.25, 0), bit(RED, 0.2, 0.2, 0.2, 0, 2.35, 0)];
    for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; s.push(strut(STEEL, [Math.cos(a) * 1.8, 0.45, Math.sin(a) * 1.8], [0, 2.3, 0], 0.07)); }
    dish.add(part(s)); dish.rotation.set(DISH_REST[1], DISH_REST[0], 0); group.add(dish);
  }
  const rings = new THREE.Mesh(mergeGeometries([0, 1, 2].map((i) => prep(new THREE.TorusGeometry(1, 0.05, 4, 20), C('#7fe8ff')).rotateX(Math.PI / 2).translate(0, i * 1.4, 0))), adds());
  rings.visible = false; dish.add(rings);

  // ---------------------------------------------------------- launch pad, gantry, tanks
  {
    const o = at(PAD.x, PAD.z), s = [cyl('#7b8290', 4.7, 5.1, 0.5, 16, 0, 0.25, 0), cyl('#5c6371', 1.5, 1.7, 0.16, 12, 0, 0.55, 0)], t = [];
    const band = sheet(), y = 0.515, p = (r, a) => [Math.cos(a) * r, y, Math.sin(a) * r], yel = C('#f4c02e'), blk = C('#2c303a'), wht = C('#f2f4f8');
    for (let i = 0; i < 32; i++) { const a = (i / 32) * TAU, b = ((i + 1) / 32) * TAU, sk = 0.1; band.quad(p(4.65, a + sk), p(4.65, b + sk), p(4.1, b), p(4.1, a), i % 2 ? yel : blk); band.quad(p(2.9, a), p(2.9, b), p(2.65, b), p(2.65, a), wht); }
    for (let i = 0; i < 4; i++) { const a = i * TAU / 4 + TAU / 8, d = 0.05; band.quad(p(3.8, a - d), p(3.8, a + d), p(3.05, a + d), p(3.05, a - d), wht); }
    t.push(band.geom());
    for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; t.push(cyl(DARK, 0.13, 0.17, 0.2, 6, Math.cos(a) * 4.9, 0.55, Math.sin(a) * 4.9)); chase[i % 2].push(...bake([gem(i % 2 ? '#ff9a3a' : '#7fe0ff', 0.15, Math.cos(a) * 4.9, 0.74, Math.sin(a) * 4.9)], o)); }
    s.push(box('#7b8290', 1.7, 0.36, 1.9, -5.2, 0.18, 1.2).rotateY(0.0)); // ramp
    // gantry
    const G = 3.1, W = 0.62, H = 10.4, post = [[G - W, -W], [G + W, -W], [G + W, W], [G - W, W]];
    for (let i = 0; i < 4; i++) {
      const [x, z] = post[i], [x2, z2] = post[(i + 1) % 4];
      s.push(strut(RED, [x, 0.5, z], [x, H, z], 0.17));
      for (let k = 0; k < 4; k++) { const a = 0.6 + k * 2.45; s.push(strut('#c23a30', [x, a, z], [x2, a + 2.35, z2], 0.08), strut(WHITE, [x, a + 2.35, z], [x2, a + 2.35, z2], 0.1)); }
    }
    s.push(box(STEEL, 1.6, 0.14, 1.6, G, H, 0), strut(STEEL, [G, H, 0], [G, H + 1.7, 0], 0.09), box(STEEL, 0.7, 0.9, 0.7, G, 5.4, 0));
    reds.push(...bake([gem('#ffffff', 0.24, G, H + 1.8, 0), gem('#ffffff', 0.14, G - W, H + 0.2, W), gem('#ffffff', 0.14, G + W, H + 0.2, W)], o));
    glows.push(...bake([2.9, 5.35, 7.8].map((h) => box('#ffffff', 0.12, 0.2, 0.5, G - W - 0.1, h + 0.3, W)), o));
    solids.push(...bake(s, o)); trims.push(...bake(t, o));
    pool(PAD.x, PAD.z, 6.2, '#ffc27a', 0.75);
  }
  const arms = [3.2, 6.9].map((y, i) => { // access arms that swing clear before launch
    const m = part([box('#e8ebf2', 2.0, 0.34, 0.5, -1.0, 0, 0), box(ORANGE, 0.3, 0.6, 0.7, -1.9, 0.05, 0), strut(RED, [0, 0.9, 0], [-1.6, 0.2, 0], 0.08)]);
    m.position.set(PAD.x + 2.45, y, PAD.z + (i ? 0.1 : -0.1)); group.add(m);
    return m;
  });
  const TANKS = at(16.6, -9.4);
  {
    const s = [], t = [];
    for (const [x, z, c] of [[0, 0, '#4fb4e8'], [2.9, 2.6, ORANGE]]) {
      s.push(prep(new THREE.IcosahedronGeometry(1.45, 1), C(WHITE)).translate(x, 2.2, z), cyl(c, 1.5, 1.5, 0.3, 14, x, 2.2, z));
      for (let i = 0; i < 4; i++) { const a = i * TAU / 4 + 0.4; s.push(strut(STEEL, [x + Math.cos(a) * 1.3, 1.9, z + Math.sin(a) * 1.3], [x + Math.cos(a) * 1.45, 0, z + Math.sin(a) * 1.45], 0.13)); }
      t.push(strut(GREY, [x, 0.8, z], [x, 0.25, z], 0.2));
    }
    t.push(strut(GREY, [0, 0.25, 0], [-3.6, 0.25, 1.9], 0.2), strut(GREY, [2.9, 0.25, 2.6], [-3.4, 0.25, 2.8], 0.2));
    solids.push(...bake(s, TANKS)); trims.push(...bake(t, TANKS));
  }

  // The rocket: one merged body standing on its fins, windows, and a flame that is only there when lit
  const rocket = new THREE.Group(), ROCKET_Y = PAD.y;
  {
    const pr = [[0.5, 1.0], [0.82, 1.15], [1.02, 2.2], [1.1, 3.6], [1.06, 5.0], [0.94, 6.2], [0.74, 7.2], [0.46, 8.1], [0.16, 8.75], [0, 8.95]].map(([r, y]) => new THREE.Vector2(r, y));
    const body = prep(new THREE.LatheGeometry(pr, 14));
    paint(body, (c) => C(c.y > 7.2 ? ORANGE : c.y > 6.2 ? WHITE : c.y > 5 ? '#e4e8f0' : c.y > 3.6 ? WHITE : c.y > 2.2 ? '#e4e8f0' : c.y > 1.2 ? NAVY : DARK));
    const s = [body, cyl(ORANGE, 1.11, 1.13, 0.22, 14, 0, 3.6, 0, true), cyl(NAVY, 0.97, 1.0, 0.2, 14, 0, 6.1, 0, true), cyl('#4a5162', 0.42, 0.68, 0.7, 12, 0, 0.72, 0, true), strut(GREY, [0, 8.9, 0], [0, 9.7, 0], 0.06)];
    for (let i = 0; i < 4; i++) { // swept fins that double as legs
      const fin = new THREE.Shape(); [[0.8, 3.1], [1.35, 2.2], [2.0, 0.9], [2.05, 0], [1.72, 0], [1.55, 0.75], [0.85, 1.2]].forEach(([x, y], k) => (k ? fin.lineTo(x, y) : fin.moveTo(x, y)));
      s.push(paint(prep(new THREE.ExtrudeGeometry(fin, { depth: 0.14, bevelEnabled: false })), (c) => C(c.y < 0.75 ? WHITE : ORANGE)).translate(0, 0, -0.07).rotateY(i * TAU / 4 + TAU / 8));
    }
    for (const sd of [-1, 1]) s.push(cyl(WHITE, 0.36, 0.38, 3.0, 9, sd * 1.36, 2.9, 0), cone(ORANGE, 0.36, 0.8, 9, sd * 1.36, 4.8, 0), cyl(DARK, 0.22, 0.34, 0.35, 8, sd * 1.36, 1.25, 0), cyl(NAVY, 0.4, 0.4, 0.16, 9, sd * 1.36, 3.8, 0)); // boosters
    const g = [];
    for (const [y, r, q] of [[5.65, 0.34, 1.02], [4.5, 0.26, 1.1]]) for (const back of [0, Math.PI]) {
      s.push(prep(new THREE.TorusGeometry(r + 0.05, 0.08, 3, 10), C(GOLD)).translate(0, y, q).rotateY(back)); g.push(cyl('#ffffff', r, r, 0.06, 12, 0, 0, 0).rotateX(Math.PI / 2).translate(0, y, q).rotateY(back));
    }
    rocket.add(part(s), new THREE.Mesh(mergeGeometries(g), winMat));
  }
  const flame = new THREE.Mesh(mergeGeometries([paint(prep(new THREE.ConeGeometry(0.62, 4.2, 10, 3)), (c) => C(c.y > 0.9 ? '#ff7a24' : c.y > -0.6 ? '#ffb43a' : '#fff0b0')).rotateX(Math.PI).translate(0, -2.1, 0),
    ...[-1, 1].map((sd) => paint(prep(new THREE.ConeGeometry(0.28, 2.2, 7, 2)), (c) => C(c.y > 0 ? '#ff8a2a' : '#ffe89a')).rotateX(Math.PI).translate(sd * 1.36, -0.75, 0))]), plain({ fog: false }));
  flame.position.y = 0.6; flame.visible = false; rocket.add(flame);
  const glare = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: '#ffb45a', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
  glare.position.y = -0.6; glare.visible = false; rocket.add(glare);
  rocket.position.set(PAD.x, ROCKET_Y, PAD.z); group.add(rocket);

  // ---------------------------------------------------------- solar rows
  const SOLAR = [[-10.4, 5.4], [-11.2, 8.6]], TILT = 0.62;
  const solar = SOLAR.map(([x, z]) => {
    const s = sheet(), cells = ['#2b62c4', '#3474d8', '#2452a8'].map(C), fr = [], n = 3, W = 2.1, D = 1.7;
    for (let k = 0; k < n; k++) {
      const cx = (k - 1) * (W + 0.18);
      fr.push(box('#dfe4ee', W, 0.08, D, cx, 0, 0));
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { const x0 = cx - W / 2 + 0.07 + i * 0.495, z0 = -D / 2 + 0.07 + j * 0.525; s.quad([x0, 0.055, z0], [x0, 0.055, z0 + 0.48], [x0 + 0.45, 0.055, z0 + 0.48], [x0 + 0.45, 0.055, z0], jit(cells[(i + j * 2 + k) % 3], 0.05)); }
    }
    const m = part([...fr, s.geom(), strut(STEEL, [-3.5, -0.08, 0], [3.5, -0.08, 0], 0.12)]);
    m.position.set(x, 1.3, z); m.rotation.x = TILT; group.add(m);
    for (const px of [-2.3, 0, 2.3]) solids.push(strut(STEEL, [x + px, 0, z], [x + px, 1.25, z], 0.14), cyl(GREY, 0.3, 0.4, 0.14, 7, x + px, 0.07, z));
    return m;
  });

  // ---------------------------------------------------------- mining rig, conveyor and crystals
  const RIG = at(13.6, 3.6, -0.25), CRYSTAL = ['#6ff0ff', '#4fc8f0', '#c8a0ff'];
  {
    const s = [box('#e8b02e', 3.0, 0.3, 3.0, 0, 0.55, 0), box(DARK, 1.0, 0.1, 1.0, 0, 0.72, 0), box('#e8b02e', 1.1, 1.1, 0.9, -0.9, 1.25, -0.9), box(STEEL, 0.5, 0.5, 0.95, -0.9, 1.4, -0.86)], c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const [x, z] = c[i], [x2, z2] = c[(i + 1) % 4], w = (y) => lerp(1.25, 0.35, (y - 0.6) / 5);
      s.push(strut(STEEL, [x * 1.4, 0.5, z * 1.4], [x * 1.8, 0, z * 1.8], 0.2), strut('#f0bc3a', [x * w(0.6), 0.6, z * w(0.6)], [x * w(5.6), 5.6, z * w(5.6)], 0.15));
      for (const [y, y2] of [[0.7, 2.6], [2.6, 4.3], [4.3, 5.5]]) s.push(strut(DARK, [x * w(y), y, z * w(y)], [x2 * w(y2), y2, z2 * w(y2)], 0.07), strut('#f0bc3a', [x * w(y2), y2, z * w(y2)], [x2 * w(y2), y2, z2 * w(y2)], 0.09));
    }
    s.push(box(RED, 0.95, 0.35, 0.95, 0, 5.75, 0));
    reds.push(...bake([gem('#ffffff', 0.18, 0, 6.15, 0)], RIG));
    // conveyor from the drill to a cart
    s.push(strut(DARK, [-1.2, 0.5, 1.6], [-3.9, 2.0, 2.6], 0.5), strut(STEEL, [-3.5, 1.7, 2.45], [-3.5, 0, 2.45], 0.12), strut(STEEL, [-2.3, 1.0, 2.0], [-2.3, 0, 2.0], 0.12));
    s.push(box(ORANGE, 1.3, 0.75, 1.5, -4.6, 0.75, 2.85), box(DARK, 1.1, 0.1, 1.3, -4.6, 1.13, 2.85)); for (const x of [-1, 1]) for (const z of [-1, 1]) s.push(cyl(DARK, 0.26, 0.26, 0.16, 8, 0, 0, 0).rotateZ(Math.PI / 2).translate(-4.6 + x * 0.6, 0.26, 2.85 + z * 0.55));
    for (let i = 0; i < 6; i++) s.push(bit(i % 3 ? '#9a9ca8' : '#8f86b8', 0.25, 0.22, 0.25, -4.6 + (i % 3 - 1) * 0.34, 1.25 + (i % 2) * 0.14, 2.6 + Math.floor(i / 3) * 0.5));
    solids.push(...bake(s, RIG));
    const g = []; // a seam of glowing crystals beside the rig
    for (const [x, z, h, rz] of [[2.3, 1.7, 1.5, -0.15], [2.75, 1.3, 1.0, -0.45], [1.9, 2.15, 0.9, 0.2], [2.7, 2.1, 0.75, -0.35], [2.1, 1.2, 0.6, 0.1], [-4.6, 2.7, 0, 0]]) if (h) g.push(cyl(CRYSTAL[g.length % 3], 0.05, 0.2, h * 0.35, 5, 0, h * 0.82, 0).rotateZ(rz).translate(x, 0, z), cyl(CRYSTAL[g.length % 3], 0.2, 0.15, h * 0.65, 5, 0, h * 0.32, 0).rotateZ(rz).translate(x, 0, z));
    solids.push(...bake(g, RIG));
    const p = world(RIG, 2.3, 0, 1.7), q = world(RIG, 0, 0, 0.4); pool(p.x, p.z, 2.2, '#58d8ff', 0.7); pool(q.x, q.z, 3.6, '#ffb45c', 0.55);
  }
  const drill = part([cyl(GREY, 0.17, 0.17, 4.6, 6, 0, 0.4, 0), ...[0, 1, 2, 3, 4, 5].map((i) => cyl(i % 2 ? STEEL : WHITE, 0.34, 0.24, 0.2, 5, 0, -1.7 + i * 0.32, 0).rotateY(i)), box(ORANGE, 0.8, 0.45, 0.6, 0, 2.6, 0)]);
  drill.position.copy(world(RIG, 0, 2.5, 0)); group.add(drill);
  const LUMPS = 6, lumps = new THREE.InstancedMesh(prep(new THREE.IcosahedronGeometry(0.2, 0), C('#a9abb8')), propMat, LUMPS); lumps.frustumCulled = false; group.add(lumps);
  const belt0 = world(RIG, -1.2, 0.95, 1.6), belt1 = world(RIG, -4.1, 2.5, 2.68);

  // ---------------------------------------------------------- the old lander, and the flag beside it
  const LANDER = at(6.4, 8.2, 0.35);
  {
    const s = [], foil = ['#e8b23c', '#f4c858', '#d49a2c'], drum = prep(new THREE.CylinderGeometry(1.25, 1.25, 0.85, 8), C(GOLD));
    paint(drum, () => jit(C(foil[Math.floor(rand() * 3)]), 0.05)); s.push(drum.translate(0, 1.3, 0), cyl(DARK, 1.0, 1.25, 0.12, 8, 0, 0.84, 0), cyl(STEEL, 0.3, 0.55, 0.5, 8, 0, 0.6, 0));
    for (let i = 0; i < 4; i++) {
      const a = i * TAU / 4, x = Math.cos(a), z = Math.sin(a), pt = (r, y, sd = 0) => [x * r - z * sd, y, z * r + x * sd];
      s.push(strut(GOLD, pt(1.15, 1.6), pt(2.0, 0.1), 0.12), strut(GOLD, pt(1.1, 0.95, 0.5), pt(1.75, 0.55), 0.07), strut(GOLD, pt(1.1, 0.95, -0.5), pt(1.75, 0.55), 0.07), cyl('#f4c858', 0.36, 0.28, 0.1, 8, x * 2.0, 0.07, z * 2.0));
    }
    for (let k = 0; k < 5; k++) s.push(box(GREY, 0.07, 0.05, 0.42, 1.38 + k * 0.13, 1.35 - k * 0.24, 0).rotateY(-Math.PI / 2));
    solids.push(...bake(s, LANDER)); pool(LANDER.position.x, LANDER.position.z, 3.2, '#ffc27a', 0.5);
  }
  const ascent = part([ // the half that can still fly
    prep(new THREE.DodecahedronGeometry(0.98, 0), C('#d3d8e2')).scale(1, 0.82, 0.9).translate(0, 0.72, 0), box('#b9c0ce', 0.9, 0.7, 0.4, 0, 0.6, 0.72), box(DARK, 0.42, 0.5, 0.05, 0, 0.5, 0.94), box(GOLD, 0.5, 0.6, 0.7, -0.95, 0.6, 0), box(GOLD, 0.5, 0.6, 0.7, 0.95, 0.6, 0),
    gem('#22304e', 0.24, -0.34, 1.05, 0.66), gem('#22304e', 0.24, 0.34, 1.05, 0.66), cyl(STEEL, 0.3, 0.36, 0.22, 8, 0, 1.55, 0), strut(STEEL, [0.4, 1.4, -0.2], [0.75, 2.05, -0.2], 0.06), cone(WHITE, 0.34, 0.2, 8, 0, 0, 0).rotateX(-0.7).translate(0.78, 2.1, -0.1),
    ...[-1, 1].map((x) => cyl(DARK, 0.06, 0.13, 0.2, 6, x * 1.05, 0.2, 0.3)), cyl(STEEL, 0.22, 0.34, 0.24, 8, 0, 0.0, 0)]);
  ascent.position.set(6.4, 1.74, 8.2); ascent.rotation.y = 0.35; group.add(ascent);

  const signTex = canvasTex(512, 512, (g) => {
    const plate = (y, h, bg) => { g.fillStyle = bg; g.fillRect(0, y, 512, h); };
    g.textAlign = 'center'; g.textBaseline = 'middle';
    plate(0, 112, '#24355e'); g.strokeStyle = '#f2762e'; g.lineWidth = 7; g.strokeRect(9, 9, 494, 94); g.fillStyle = '#ffffff'; g.font = 'bold 72px sans-serif'; g.fillText('MOONBASE', 256, 60, 460);
    plate(112, 144, '#f4f6fa'); g.strokeStyle = '#24355e'; g.strokeRect(9, 121, 494, 126); g.fillStyle = '#24355e'; g.font = 'bold 44px sans-serif'; g.fillText('WELCOME TO THE MOON', 256, 164, 465); g.fillStyle = '#d8561a'; g.font = 'bold 36px sans-serif'; g.fillText('please wipe your boots', 256, 213, 465);
    // the colony's flag: Earth over the Moon's horizon, and one star
    plate(256, 256, '#1f3f8c'); g.fillStyle = '#e9edf5'; g.beginPath(); g.arc(256, 620, 250, 0, TAU); g.fill(); g.fillStyle = '#5ac8f0'; g.beginPath(); g.arc(290, 336, 48, 0, TAU); g.fill(); g.fillStyle = '#55bf6a'; g.beginPath(); g.ellipse(278, 326, 22, 13, 0.5, 0, TAU); g.ellipse(306, 354, 14, 9, -0.4, 0, TAU); g.fill();
    g.fillStyle = '#ffd23a'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, r = i % 2 ? 17 : 42; g.lineTo(108 + Math.cos(a) * r, 326 + Math.sin(a) * r); } g.fill(); g.strokeStyle = '#f2762e'; g.lineWidth = 14; g.strokeRect(7, 263, 498, 242);
  });
  const signMat = new THREE.MeshLambertMaterial({ map: signTex, side: THREE.DoubleSide });
  const plate = (y0, y1, w, h, sx = 1, sy = 1) => { const g = new THREE.PlaneGeometry(w, h, sx, sy), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - lerp(y1, y0, uv.getY(i)) / 512); return g; };
  const NOTICE = at(-7.6, 11.6, 0.3);
  solids.push(...bake([box(STEEL, 0.12, 1.5, 0.12, -1.1, 0.75, -0.06), box(STEEL, 0.12, 1.5, 0.12, 1.1, 0.75, -0.06), box(DARK, 3.0, 0.95, 0.1, 0, 1.45, 0)], NOTICE));
  group.add(new THREE.Mesh(mergeGeometries([plate(0, 112, 3.35, 0.68).translate(0, 3.35, HAB.R + 0.8).applyMatrix4(hab.matrix), plate(112, 256, 2.9, 0.85).translate(0, 1.45, 0.07).applyMatrix4(NOTICE.matrix)]), signMat));
  const FLAG = { x: 2.7, z: 8.4, ry: 0.12 };
  solids.push(cyl(WHITE, 0.05, 0.05, 3.3, 6, FLAG.x, 1.65, FLAG.z), bit(GOLD, 0.1, 0.1, 0.1, FLAG.x, 3.36, FLAG.z), strut(WHITE, [FLAG.x, 3.22, FLAG.z], [FLAG.x + 2.0 * Math.cos(FLAG.ry), 3.22, FLAG.z - 2.0 * Math.sin(FLAG.ry)], 0.05));
  const flagGeo = plate(256, 512, 1.9, 1.05, 9, 3).translate(1.0, 2.66, 0), flagRest = flagGeo.attributes.position.array.slice();
  for (let i = 0; i < flagRest.length; i += 3) flagRest[i + 2] = Math.sin(flagRest[i] * 5.2) * 0.07 * Math.min(flagRest[i], 1); // no wind here: the creases it came with
  const flag = mesh(flagGeo, signMat); flag.position.set(FLAG.x, 0, FLAG.z); flag.rotation.y = FLAG.ry; group.add(flag);
  function setFlag(amp, t) {
    const p = flagGeo.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) p[i + 2] = flagRest[i + 2] + Math.sin(flagRest[i] * 4.5 - t * 11) * amp * flagRest[i] * 0.5;
    flagGeo.attributes.position.needsUpdate = true; flagGeo.computeVertexNormals();
  }
  setFlag(0, 0);

  // ---------------------------------------------------------- lamps, floodlights, paths
  const TOWERS = [[2.2, -9.2], [13.8, -1.8], [13.4, -11.6]], TOWER_H = 6.4, LAMPS = [[-10.1, 2.3], [-1.3, 8.0], [10.9, 0.6], [3.7, 5.2], [-16.8, -4.6]], LAMP_H = 2.6;
  const beams = [];
  TOWERS.forEach(([x, z]) => {
    const o = at(x, z, Math.atan2(PAD.x - x, PAD.z - z));
    solids.push(...bake([strut(STEEL, [-0.5, 0, 0], [0, TOWER_H, 0], 0.13), strut(STEEL, [0.5, 0, 0], [0, TOWER_H, 0], 0.13), strut(STEEL, [0, 0, -0.7], [0, TOWER_H, 0], 0.13), strut(GREY, [-0.3, 2.6, 0], [0.3, 2.6, 0], 0.08), box(DARK, 1.7, 0.75, 0.3, 0, 0, 0).rotateX(0.5).translate(0, TOWER_H, 0.15)], o));
    glows.push(...bake([-0.55, 0, 0.55].map((q) => box('#fff6dc', 0.46, 0.55, 0.06, q, 0, 0.17).rotateX(0.5).translate(0, TOWER_H, 0.15)), o));
    const p = world(o, 0, TOWER_H, 0.4); halos.push([p.x, p.y, p.z]);
    wp.set(PAD.x, 0.6, PAD.z).sub(p); const len = wp.length() * 0.8; // a soft shaft of light towards the pad
    const g = new THREE.CylinderGeometry(0.3, 2.1, len, 9, 3, true).toNonIndexed().translate(0, -len / 2, 0); g.deleteAttribute('uv');
    const v = g.attributes.position, col = []; for (let i = 0; i < v.count; i++) { const k = (1 - clamp01(-v.getY(i) / len)) ** 1.7 * 0.15; col.push(k, k * 0.8, k * 0.5); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    beams.push(g.applyQuaternion(tq.setFromUnitVectors(V(0, -1, 0), wp.normalize())).translate(p.x, p.y, p.z));
  });
  LAMPS.forEach(([x, z]) => {
    solids.push(cyl(STEEL, 0.07, 0.1, LAMP_H, 6, x, LAMP_H / 2, z), cyl(DARK, 0.26, 0.34, 0.2, 7, x, 0.1, z), cyl(ORANGE, 0.34, 0.22, 0.14, 8, x, LAMP_H + 0.36, z));
    glows.push(blob('#ffffff', 0.24, 0.2, 0.24, x, LAMP_H + 0.12, z)); halos.push([x, LAMP_H + 0.12, z]); pool(x, z, 2.9, '#ffb45c', 0.8);
  });
  const prints = [], tread = C('#8a8c97'), pave = C('#d3d6de'), pave2 = C('#c4c8d2');
  { // paved walk from the airlock to the pad, with a light at every other slab
    const a = world(hab, 0, 0, HAB.R + 2.1), b = V(PAD.x - 5.9, 0, PAD.z + 1.2), n = 13, g = sheet(); wq.copy(b).sub(a); const len = wq.length(); wq.divideScalar(len); const sx = -wq.z * 0.72, sz = wq.x * 0.72;
    for (let i = 0; i < n; i++) {
      const p = (f, sd) => [lerp(a.x, b.x, f) + sx * sd, 0.05, lerp(a.z, b.z, f) + sz * sd], f0 = (i + 0.05) / n, f1 = (i + 0.95) / n;
      g.quad(p(f0, -1), p(f0, 1), p(f1, 1), p(f1, -1), i % 2 ? pave : pave2);
      if (i % 3 === 0) for (const sd of [-1.35, 1.35]) { const q = p((i + 0.5) / n, sd); trims.push(cyl(DARK, 0.09, 0.11, 0.34, 5, q[0], 0.17, q[2])); chase[1].push(gem('#7fe0ff', 0.13, q[0], 0.42, q[2])); }
    }
    prints.push(g.geom());
  }
  const steps = (pts) => { // boot prints along a line
    const c = new THREE.CatmullRomCurve3(pts.map(([x, z]) => V(x, 0, z))), n = Math.round(c.getLength() / 0.42), g = sheet();
    for (let i = 0; i <= n; i++) { const p = c.getPointAt(i / n), t = c.getTangentAt(i / n), sd = i % 2 ? 0.17 : -0.17, q = (u, v) => [p.x + t.x * u - t.z * (v + sd), 0.045, p.z + t.z * u + t.x * (v + sd)]; g.quad(q(-0.15, -0.075), q(-0.15, 0.075), q(0.17, 0.085), q(0.17, -0.085), tread); }
    prints.push(g.geom());
  };
  steps([[-4.4, 1.3], [-2.6, 4.2], [0.2, 7.2], [1.7, 9.4]]); steps([[1.9, 9.8], [3.6, 10], [5.2, 10.3], [6.9, 10.6]]); steps([[-3.2, 3.6], [-5.6, 5.2], [-6.6, 7.4]]); steps([[-5.2, 1.6], [-8.4, 3.4], [-10.6, 3.6]]);

  // ---------------------------------------------------------- rover and its beaten track
  const track = new THREE.CatmullRomCurve3([[3, 1.4], [6.6, 1.0], [9.0, 2.6], [9.6, 6.2], [7.9, 10.8], [4.8, 12.4], [1.4, 12.1], [-0.2, 9.8], [0.2, 6.2], [1.1, 3.1]].map(([x, z]) => V(x, 0, z)), true, 'centripetal');
  const TRACK_L = track.getLength();
  {
    const n = 170, g = sheet(), dark = C('#83858f'), pale = C('#a0a2ac');
    for (let i = 0; i < n; i++) for (const sd of [-0.66, 0.66]) {
      const e = [i / n, ((i + 0.72) / n) % 1].map((u) => { const p = track.getPointAt(u), t = track.getTangentAt(u); return [-0.14, 0.14].map((w) => [p.x - t.z * (sd + w), 0.05, p.z + t.x * (sd + w)]); });
      g.quad(e[0][0], e[0][1], e[1][1], e[1][0], i % 2 ? dark : pale);
    }
    prints.push(g.geom());
  }
  // A chunky crew member, about 1.8 tall. skip: how many arms to leave out because they move
  function crew(trim, skip = 0) {
    const g = [box('#c9ced9', 0.3, 0.2, 0.42, -0.2, 0.1, 0.04), box('#c9ced9', 0.3, 0.2, 0.42, 0.2, 0.1, 0.04), cyl(WHITE, 0.17, 0.16, 0.45, 7, -0.19, 0.4, 0), cyl(WHITE, 0.17, 0.16, 0.45, 7, 0.19, 0.4, 0), cyl(trim, 0.185, 0.185, 0.08, 7, -0.19, 0.42, 0), cyl(trim, 0.185, 0.185, 0.08, 7, 0.19, 0.42, 0),
      blob(WHITE, 0.4, 0.42, 0.32, 0, 0.92, 0), box(trim, 0.68, 0.09, 0.5, 0, 0.67, 0), box('#c3c9d6', 0.62, 0.74, 0.3, 0, 1.0, -0.34), box(trim, 0.4, 0.12, 0.32, 0, 1.24, -0.34), box('#b9c0ce', 0.34, 0.22, 0.1, 0, 0.95, 0.31), box(RED, 0.08, 0.08, 0.04, -0.09, 0.97, 0.37), box('#4fd07a', 0.08, 0.08, 0.04, 0.05, 0.97, 0.37),
      blob(WHITE, 0.39, 0.38, 0.38, 0, 1.5, 0), blob('#f0a828', 0.31, 0.25, 0.2, 0, 1.51, 0.22), bit('#fff2c0', 0.09, 0.055, 0.03, -0.12, 1.6, 0.4), cyl(trim, 0.31, 0.34, 0.1, 9, 0, 1.2, 0)];
    if (skip < 2) g.push(...arm(trim).map((q) => q.rotateZ(-0.35).translate(-0.4, 1.12, 0)));
    if (skip < 1) g.push(...arm(trim).map((q) => q.rotateZ(0.35).translate(0.4, 1.12, 0)));
    return g;
  }
  const arm = (trim, extra = []) => [cyl(WHITE, 0.13, 0.12, 0.5, 7, 0, -0.22, 0), cyl(trim, 0.14, 0.14, 0.08, 7, 0, -0.2, 0), bit('#c9ced9', 0.14, 0.14, 0.14, 0, -0.52, 0), ...extra];

  const rover = new THREE.Group(); rover.rotation.order = 'YXZ';
  const roverBody = new THREE.Group(); rover.add(roverBody);
  {
    const s = [box(WHITE, 1.15, 0.2, 2.5, 0, 0.62, 0), box(ORANGE, 1.19, 0.08, 2.54, 0, 0.62, 0), box(DARK, 0.9, 0.3, 0.5, 0, 0.85, 1.0), box('#c9ced9', 1.05, 0.5, 0.7, 0, 0.95, -0.85), box(NAVY, 0.9, 0.05, 0.6, 0, 1.24, -0.85), strut(STEEL, [-0.5, 0.7, 0.55], [-0.5, 1.9, -0.35], 0.07), strut(STEEL, [0.5, 0.7, 0.55], [0.5, 1.9, -0.35], 0.07), strut(STEEL, [-0.5, 1.9, -0.35], [0.5, 1.9, -0.35], 0.07),
      strut(STEEL, [0.45, 1.2, -1.0], [0.45, 2.4, -1.0], 0.05), cone('#e8ecf3', 0.42, 0.22, 10, 0, 0, 0).rotateX(-0.6).translate(0.45, 2.45, -1.0), strut(DARK, [0, 1.0, 0.9], [0, 1.22, 0.62], 0.05)];
    for (const x of [-1, 1]) s.push(box(GREY, 0.42, 0.07, 0.8, x * 0.72, 0.98, 0.85), box(GREY, 0.42, 0.07, 0.8, x * 0.72, 0.98, -0.85), strut(STEEL, [x * 0.4, 0.55, 0.85], [x * 0.7, 0.42, 0.85], 0.1), strut(STEEL, [x * 0.4, 0.55, -0.85], [x * 0.7, 0.42, -0.85], 0.1));
    s.push(...crew('#4fb4e8').map((g) => g.scale(0.92, 0.92, 0.92).translate(0, 0.22, 0.12)));
    roverBody.add(part(s));
    roverBody.add(new THREE.Mesh(mergeGeometries([-0.4, 0.4].map((x) => cyl('#ffffff', 0.13, 0.13, 0.08, 8, 0, 0, 0).rotateX(Math.PI / 2).translate(x, 0.88, 1.27))), winMat));
  }
  const wheelGeo = mergeGeometries([cyl(DARK, 0.42, 0.42, 0.3, 10, 0, 0, 0), cyl(GOLD, 0.25, 0.25, 0.33, 6, 0, 0, 0), box(DARK, 0.62, 0.35, 0.09, 0, 0, 0)]).rotateZ(Math.PI / 2);
  const wheels = new THREE.InstancedMesh(wheelGeo, propMat, 4); wheels.frustumCulled = false; wheels.castShadow = true; rover.add(wheels);
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), one = V(1, 1, 1);
  const setWheels = (roll) => { [[-0.72, 0.85], [0.72, 0.85], [-0.72, -0.85], [0.72, -0.85]].forEach(([x, z], i) => wheels.setMatrixAt(i, m4.compose(wp.set(x, 0.42, z), q4.setFromAxisAngle(wq.set(1, 0, 0), roll), one))); wheels.instanceMatrix.needsUpdate = true; };
  const headGeo = (() => { const s = sheet(), k = C('#000000'); for (const sd of [-1, 1]) s.quad([0, 0.07, 1.4], [sd * 0.75, 0.07, 1.5], [sd * 2.1, 0.07, 6], [0, 0.07, 6.4], k); // two halves, bright down the middle
    const g = s.geom(), c = g.attributes.color, p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = p.getZ(i) < 1.45 ? 0.8 : 0; c.setXYZ(i, v, v * 0.88, v * 0.6); } return g; })();
  const headMat = adds(), head = new THREE.Mesh(headGeo, headMat); rover.add(head);
  group.add(rover);
  let roverU = 0.83, roverBoost = 0, roverRoll = 0;
  function setRover() {
    track.getPointAt(roverU % 1, rover.position); track.getTangentAt(roverU % 1, wp); rover.rotation.y = Math.atan2(wp.x, wp.z);
    setWheels(roverRoll);
  }
  setRover();

  // ---------------------------------------------------------- the crew
  const figure = (x, z, ry, geoms, y = 0) => { const o = new THREE.Group(); o.rotation.order = 'YXZ'; o.position.set(x, y, z); o.rotation.y = ry; o.add(part(geoms)); group.add(o); return o; };
  const limb = (parent, x, geoms, rz = 0) => { const m = part(geoms); m.position.set(x, 1.12, 0); m.rotation.order = 'ZXY'; m.rotation.z = rz; parent.add(m); return m; };
  const ASTRO = { x: 1.5, z: 9.9, ry: -0.08 }, GOLF = { x: -2.9, z: 4.4, ry: 1.35 }, MARSHAL = { x: 3.1, z: -0.7, ry: 0.35 };
  const astro = figure(ASTRO.x, ASTRO.z, ASTRO.ry, crew(ORANGE, 1)), astroArm = limb(astro, 0.4, arm(ORANGE), 0.35);
  const golfer = figure(GOLF.x, GOLF.z, GOLF.ry, crew('#4fd07a', 2)), club = new THREE.Group();
  club.position.set(0, 1.12, 0.15); club.add(part([...arm('#4fd07a').map((g) => g.rotateZ(0.55).translate(-0.4, 0, 0)), ...arm('#4fd07a').map((g) => g.rotateZ(-0.55).translate(0.4, 0, 0)), strut(DARK, [0, -0.42, 0.05], [0, -1.12, 0.28], 0.05), box(WHITE, 0.24, 0.12, 0.1, 0.06, -1.14, 0.3)])); club.rotation.x = -0.35; golfer.add(club);
  const wand = () => [cyl(DARK, 0.05, 0.05, 0.16, 6, 0, -0.62, 0), cyl('#ff8a2a', 0.075, 0.06, 0.5, 6, 0, -0.92, 0)];
  const marshal = figure(MARSHAL.x, MARSHAL.z, MARSHAL.ry, crew('#f4d02e', 2)), marshalArms = [-1, 1].map((sd) => limb(marshal, sd * 0.4, arm('#f4d02e', wand()), sd * 2.2));
  // gardener, inside the greenhouse; part of the garden so it gets the grow lights
  plants.add(mesh(mergeGeometries(crew('#4fd07a').map((g) => g.scale(0.9, 0.9, 0.9).rotateY(0.3).translate(1.1, 0.22, 1.5))), plantMat, false));
  const jet = figure(0, 0, 0, [...crew('#c86ae8'), cyl(GREY, 0.14, 0.17, 0.8, 7, -0.22, 0.95, -0.55), cyl(GREY, 0.14, 0.17, 0.8, 7, 0.22, 0.95, -0.55), cone(RED, 0.14, 0.24, 7, -0.22, 1.47, -0.55), cone(RED, 0.14, 0.24, 7, 0.22, 1.47, -0.55)]);
  const jetFlame = new THREE.Mesh(mergeGeometries([-1, 1].map((sd) => paint(prep(new THREE.ConeGeometry(0.12, 0.7, 6, 2)), (c) => C(c.y > 0 ? '#4fb4ff' : '#e8f8ff')).rotateX(Math.PI).translate(sd * 0.22, 0.2, -0.55))), plain()); jet.add(jetFlame);
  const JET = { R: 6.6, a: 2.15, y: 7.3 };
  const TEE = V(GOLF.x + 0.62, 0.13, GOLF.z - 0.02), HOLE = ALIEN[0];
  const ball = new THREE.Mesh(gem('#ffffff', 0.13, 0, 0, 0), plain()); ball.position.copy(TEE); group.add(ball);
  trims.push(strut(WHITE, [HOLE.x + 0.55, -0.5, HOLE.z - 0.3], [HOLE.x + 0.55, 1.75, HOLE.z - 0.3], 0.05)); { const s = sheet(); s.tri([HOLE.x + 0.57, 1.75, HOLE.z - 0.3], [HOLE.x + 0.57, 1.25, HOLE.z - 0.3], [HOLE.x + 1.35, 1.5, HOLE.z - 0.3], C(RED)); trims.push(s.geom()); }

  function say(text, w = 2.6, bg = '#ffffff') { // a speech bubble
    const map = canvasTex(256, 128, (g) => {
      g.fillStyle = bg; g.beginPath(); g.ellipse(128, 54, 124, 52, 0, 0, TAU); g.fill(); g.beginPath(); g.moveTo(104, 96); g.lineTo(122, 127); g.lineTo(144, 98); g.fill();
      g.fillStyle = '#14264a'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `bold ${text.length < 3 ? 84 : 46}px sans-serif`; g.fillText(text, 128, 57, 208);
    });
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, fog: false, depthWrite: false, transparent: true }));
    s.renderOrder = 4; s.visible = false; s.userData.w = w; group.add(s);
    return s;
  }
  const showSay = (s, k, x, y, z) => { s.visible = k > 0.01; s.position.set(x, y, z); s.scale.set(Math.max(s.userData.w * k, TINY), Math.max(s.userData.w * 0.5 * k, TINY), 1); };
  const counts = ['3', '2', '1', 'Lift-off!'].map((t, i) => say(t, i < 3 ? 3.4 : 4.6)), hiSay = say('Hello!'), alienSays = [say('Hi!', 2.2, '#c8ffb0'), say('Boo!', 2.2, '#e4c8ff')], holeSay = say('Nice shot!', 2.9, '#c8ffb0');

  // The locals: one green, one violet, asleep under their craters
  const aliens = [['#7fe05a', '#5cbc3c'], ['#b98af0', '#9464d4']].map(([a, b], i) => {
    const o = new THREE.Group(), n = i ? 1 : 3, g = [blob(a, 0.5, 0.56, 0.46, 0, 0.62, 0), blob(b, 0.4, 0.22, 0.38, 0, 0.16, 0), bit(b, 0.1, 0.1, 0.1, -0.2, 0.9, 0.36), bit(b, 0.08, 0.08, 0.08, 0.27, 0.42, 0.34), box('#26304a', 0.26, 0.05, 0.04, 0, 0.42, 0.45)];
    for (let k = 0; k < n; k++) { const x = (k - (n - 1) / 2) * 0.32, r = i ? 0.24 : 0.15, y = i ? 0.8 : 0.78 + (k === 1 ? 0.12 : 0); g.push(blob('#ffffff', r, r, r * 0.7, x, y, 0.4), blob('#1a2036', r * 0.5, r * 0.55, r * 0.4, x, y, 0.4 + r * 0.5)); }
    for (const sd of [-1, 1]) g.push(strut(b, [sd * 0.18, 1.1, 0], [sd * 0.34, 1.5, 0], 0.06), gem('#ffe84a', 0.11, sd * 0.35, 1.56, 0));
    o.add(part(g, false)); const h = part([cyl(b, 0.07, 0.09, 0.5, 6, 0, 0.22, 0), bit(a, 0.14, 0.14, 0.14, 0, 0.5, 0)], false); h.position.set(0.42, 0.62, 0); o.add(h); o.userData.arm = h; o.visible = false; group.add(o);
    return o;
  });

  // ---------------------------------------------------------- the Earth
  const earth = new THREE.Group(), globe = new THREE.Group();
  earth.position.copy(EARTH); earth.rotation.z = -0.3; earth.scale.setScalar(ER); earth.add(globe); group.add(earth);
  const earthMat = plain({ fog: false, side: THREE.FrontSide }), DEG = Math.PI / 180;
  const boxes = LAND.map((p) => [0, 1].map((k) => { const q = p.filter((v, i) => i % 2 === k); return [Math.min(...q), Math.max(...q)]; }));
  function isLand(lon, lat) {
    return LAND.some((p, n) => {
      const [[x0, x1], [y0, y1]] = boxes[n]; if (lon < x0 || lon > x1 || lat < y0 || lat > y1) return false;
      let inside = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > lat) !== (p[j + 1] > lat) && lon < ((p[j] - p[i]) * (lat - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
      return inside;
    });
  }
  {
    const e = paint(prep(new THREE.IcosahedronGeometry(1, 12)), (c) => {
      c.normalize(); const lat = Math.asin(c.y) / DEG, lon = Math.atan2(-c.z, c.x) / DEG, n = vnoise(c.x * 5 + c.y * 3 + 20, c.z * 5 - c.y * 2 + 20);
      if (lat < -71 + n * 6 || lat > 80 - n * 5) return jit(C('#f2f8ff'), 0.03);
      if (!isLand(lon, lat)) return jit(C('#1f63c0').lerp(C('#2f8ad8'), n * 0.8), 0.05);
      const sand = (lon > -17 && lon < 58 && lat > 15 && lat < 31) || (lon > 118 && lon < 143 && lat > -31 && lat < -19) || (lon > 60 && lon < 112 && lat > 36 && lat < 47);
      return jit(C(sand ? '#dcb878' : lat > 62 ? '#a8bc9c' : Math.abs(lat) < 13 ? '#2f9a48' : n > 0.55 ? '#6cb04c' : '#4aa450'), 0.07);
    });
    globe.add(new THREE.Mesh(e, earthMat));
    const src = prep(new THREE.IcosahedronGeometry(1.011, 12)).attributes.position.array, s = sheet(); // cloud: only the faces that have any
    for (let i = 0; i < src.length; i += 9) {
      const x = (src[i] + src[i + 3] + src[i + 6]) / 3, y = (src[i + 1] + src[i + 4] + src[i + 7]) / 3, z = (src[i + 2] + src[i + 5] + src[i + 8]) / 3;
      const n = vnoise(x * 2.6 + z * 1.3 + y * 2 + 30, y * 6.5 + x + 30) * 0.62 + vnoise(z * 4.4 - y + 60, y * 9 + x * 2.6 + 60) * 0.38;
      if (n + rand() * 0.05 > 0.685) s.tri([...src.slice(i, i + 3)], [...src.slice(i + 3, i + 6)], [...src.slice(i + 6, i + 9)], jit(C('#f4f9ff'), 0.04));
    }
    const clouds = new THREE.Mesh(s.geom(), earthMat); clouds.name = 'clouds'; earth.add(clouds);
  }
  const clouds = earth.getObjectByName('clouds');
  const shadeGeo = new THREE.SphereGeometry(1.022, 28, 16), shadeN = shadeGeo.attributes.position;
  shadeGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(shadeN.count * 4), 4));
  const shade = new THREE.Mesh(shadeGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false }));
  shade.renderOrder = 1; group.add(shade); shade.position.copy(EARTH); shade.scale.setScalar(ER);
  const eSun = V(0, 0, 1), shaded = V(9, 9, 9);
  function shadeEarth() { // the night side; only recomputed while the light is changing
    if (shaded.distanceToSquared(eSun) < 1e-6) return;
    shaded.copy(eSun);
    const a = shadeGeo.attributes.color.array, night = C('#03081e'), dusk = C('#4a1e2a');
    for (let i = 0; i < shadeN.count; i++) {
      const d = wp.fromBufferAttribute(shadeN, i).normalize().dot(eSun), k = 1 - smoothstep(-0.2, 0.34, d), c = night.clone().lerp(dusk, Math.exp(-((d - 0.06) ** 2) / 0.012) * 0.6);
      a.set([c.r, c.g, c.b, Math.max(k * 0.86, 0.3 * (1 - smoothstep(0.2, 0.95, d)))], i * 4);
    }
    shadeGeo.attributes.color.needsUpdate = true;
  }
  const cityGeo = new THREE.BufferGeometry(), cityPos = [], cityK = [];
  for (let i = 0; i < CITIES.length; i += 2) for (let k = 0; k < 5; k++) {
    const lon = (CITIES[i] + (k ? (rand() - 0.5) * 9 : 0)) * DEG, lat = (CITIES[i + 1] + (k ? (rand() - 0.5) * 7 : 0)) * DEG;
    if (k && !isLand(lon / DEG, lat / DEG)) continue;
    cityPos.push(Math.cos(lat) * Math.cos(lon) * 1.03, Math.sin(lat) * 1.03, -Math.cos(lat) * Math.sin(lon) * 1.03); cityK.push(k ? 0.35 + rand() * 0.4 : 1);
  }
  cityGeo.setAttribute('position', new THREE.Float32BufferAttribute(cityPos, 3)); cityGeo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(cityPos.length), 3));
  const cities = new THREE.Points(cityGeo, new THREE.PointsMaterial({ size: 2.4, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  cities.renderOrder = 2; globe.add(cities);
  let cityBoost = 0;
  function lightCities() {
    tq.copy(earth.quaternion).multiply(globe.quaternion).invert(); wp.copy(eSun).applyQuaternion(tq); wq.copy(camera.position).sub(EARTH).normalize().applyQuaternion(tq);
    const a = cityGeo.attributes.color.array;
    cityK.forEach((k, i) => { const d = (cityPos[i * 3] * wp.x + cityPos[i * 3 + 1] * wp.y + cityPos[i * 3 + 2] * wp.z), f = cityPos[i * 3] * wq.x + cityPos[i * 3 + 1] * wq.y + cityPos[i * 3 + 2] * wq.z, v = k * (1 - smoothstep(-0.12, 0.12, d)) * smoothstep(0.15, 0.4, f) * (1 + cityBoost); // none past the edge of the disc
      a[i * 3] = v; a[i * 3 + 1] = v * 0.55; a[i * 3 + 2] = v * 0.14; });
    cityGeo.attributes.color.needsUpdate = true;
  }
  const air = new THREE.Sprite(new THREE.SpriteMaterial({ map: airTex, color: '#5a9cff', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false })); air.renderOrder = 3; group.add(air);
  function setAir() { // sits just in front of the globe, sized so its bright ring lands on the edge
    wp.copy(camera.position).sub(EARTH); const d = wp.length(), k = ER * 1.05;
    air.position.copy(EARTH).addScaledVector(wp, k / d); air.scale.setScalar((2 / 0.72) * ER * (d - k) / Math.sqrt(d * d - ER * ER));
  }
  globe.rotation.y = -114 * DEG - 128 * DEG; // Australia and Asia to the front
  let spinUp = 0;

  // ---------------------------------------------------------- stars, satellites, shooting star
  const stars = (() => {
    const pos = [], col = [], tones = ['#ffffff', '#bcd4ff', '#ffe2b8', '#ffc8d8'].map(C);
    const put = (x, y, z, k) => { const l = Math.hypot(x, y, z); if (y / l < -0.02) return; const c = tones[Math.floor(rand() * 4)]; pos.push(x / l * 455, y / l * 455, z / l * 455); col.push(c.r * k, c.g * k, c.b * k); };
    for (let i = 0; i < 900; i++) { const y = rand(), a = rand() * TAU, r = Math.sqrt(1 - y * y); put(Math.cos(a) * r, y, Math.sin(a) * r, 0.45 + rand() ** 2 * 0.8); }
    const n = V(0.6, 0.78, 0.16).normalize(), u = V(0.78, -0.6, 0).normalize(), w = V(0, 0, 0).crossVectors(n, u); // the Milky Way: a band round the sky
    for (let i = 0; i < 2600; i++) { const a = rand() * TAU, s = (rand() + rand() + rand() - 1.5) * 0.3 * (0.6 + vnoise(a * 3, 4)); put(u.x * Math.cos(a) + w.x * Math.sin(a) + n.x * s, u.y * Math.cos(a) + w.y * Math.sin(a) + n.y * s, u.z * Math.cos(a) + w.z * Math.sin(a) + n.z * s, 0.28 + rand() ** 3 * 0.7); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.8, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); group.add(p);
    return p;
  })();
  const satGeo = mergeGeometries([box(GOLD, 0.9, 0.9, 1.3, 0, 0, 0), box(WHITE, 0.94, 0.2, 1.34, 0, 0, 0), ...[-1, 1].flatMap((sd) => [strut(GREY, [sd * 0.4, 0, 0], [sd * 1.0, 0, 0], 0.1), ...[0, 1, 2].map((k) => box(k % 2 ? '#3474d8' : '#2b62c4', 0.74, 0.06, 1.1, sd * (1.35 + k * 0.8), 0, 0))]), cone(WHITE, 0.45, 0.25, 9, 0, -0.62, 0.2), strut(STEEL, [0, 0.4, -0.5], [0, 1.1, -0.8], 0.06)]);
  const SATS = [{ r: 58, y: 23.5, a: 4.25, v: 0.045, s: 1.25 }, { r: 74, y: 40, a: 1.2, v: -0.035, s: 1.5 }];
  const satMat = lit({ fog: false }), sats = SATS.map((o) => { const m = new THREE.Mesh(satGeo, satMat); m.rotation.order = 'YXZ'; m.scale.setScalar(o.s); group.add(m); return m; });
  const satSpin = [0, 0];
  const setSats = () => sats.forEach((m, i) => { const o = SATS[i]; m.position.set(Math.cos(o.a) * o.r, o.y, Math.sin(o.a) * o.r); m.rotation.set(0.35 + satSpin[i], -o.a, 0.25); });
  const laser = new THREE.Mesh(mergeGeometries([0.12, 0.3].map((w, i) => prep(new THREE.BoxGeometry(w, 1, w), C(i ? '#0c5a2c' : '#8affa8')).translate(0, 0.5, 0))), adds()); laser.visible = false; laser.frustumCulled = false; group.add(laser);
  const streak = (() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.5, 0, -26, 0, 0, 0, -0.5, 0, 0, 0.5, 0, 0, -0.5, 0, 1.2, 0, 0], 3)); g.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 3)); const m = new THREE.Mesh(g, adds()); m.visible = false; m.frustumCulled = false; group.add(m); return m; })();

  // ---------------------------------------------------------- merge everything that never moves
  const ground = mesh(outward(mergeGeometries(lands), 0, -1e6, 0), groundMat, false, true);
  group.add(ground, mesh(outward(mergeGeometries(prints), 0, -1e6, 0), groundMat, false, true));
  group.add(mesh(mergeGeometries(solids), propMat, true, true), mesh(mergeGeometries(trims), propMat, false, true));
  group.add(new THREE.Mesh(mergeGeometries(glows), winMat), new THREE.Mesh(mergeGeometries(reds), redMat), ...chase.map((g, i) => new THREE.Mesh(mergeGeometries(g), chaseMats[i])));

  const disc = (list) => { // light falling on the ground: discs that fade to black, added to what is under them
    const pos = [], col = [], n = 14;
    for (const [x, z, r, c, y = 0.075] of list) for (let i = 0; i < n; i++) {
      const p = (k, rr) => [x + Math.cos((k / n) * TAU) * rr, y, z + Math.sin((k / n) * TAU) * rr], a = p(i, r * 0.5), b = p(i + 1, r * 0.5), e = p(i, r), f = p(i + 1, r), m = [c.r * 0.36, c.g * 0.36, c.b * 0.36];
      pos.push(x, y, z, ...b, ...a, ...a, ...b, ...f, ...a, ...f, ...e); col.push(c.r, c.g, c.b, ...m, ...m, ...m, ...m, 0, 0, 0, ...m, 0, 0, 0, 0, 0, 0);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  };
  const poolMat = adds({ opacity: 0 }), poolMesh = new THREE.Mesh(disc(pools.map((p) => (p[0] === PAD.x ? [...p, 0.57] : p))), poolMat); poolMesh.renderOrder = 1; group.add(poolMesh);
  const beamMat = adds({ opacity: 0 }), beamMesh = new THREE.Mesh(mergeGeometries(beams), beamMat); beamMesh.renderOrder = 2; group.add(beamMesh);
  const haloMat = new THREE.PointsMaterial({ map: dot, color: '#ffc06a', size: 2.4, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const haloPts = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(halos.flat(), 3)), haloMat); haloPts.renderOrder = 2; group.add(haloPts);
  const blast = new THREE.Mesh(disc([[0, 0, 1, C('#ffa040'), 0]]), adds()); blast.position.set(PAD.x, 0.6, PAD.z); blast.renderOrder = 2; blast.visible = false; group.add(blast); // glow of the engines
  const wave = new THREE.Mesh(prep(new THREE.RingGeometry(0.86, 1, 40), C('#ffd8a0')).rotateX(-Math.PI / 2), adds()); wave.position.set(PAD.x, 0.7, PAD.z); wave.visible = false; group.add(wave);

  // ---------------------------------------------------------- effects
  const fx = makeParticles(group, 420), sched = makeScheduler();
  const emit = (n, x, y, z, o) => { if (!quiet) fx.emit(n, x, y, z, o); };
  const dust = (x, y, z, n = 12, big = 1) => emit(n, x, y, z, { color: DUST[look], speed: 1.6 * big, up: 2.6 * big, size: 0.12 * big, life: 1.3, g: 2.2, drag: 0.4, jitter: 0.5 });
  const SPARK = ['#ffffff', '#ffe27a', '#8fe8ff'], PARTY = ['#ff5a5a', '#ffd23c', '#4fe07a', '#4fb4ff', '#ff7ad0', '#ffffff'];
  const spark = (p, n = 16, o = {}) => emit(n, p.x, p.y, p.z, { color: SPARK, speed: 2.4, size: 0.09, life: 1, g: 0.6, drag: 0.8, sphere: true, ...o });
  const TRAIL = 300, trailP = new Float32Array(TRAIL * 3), trailC = new Float32Array(TRAIL * 3), trailAge = new Float32Array(TRAIL).fill(99); // the rocket's light trail
  const trailGeo = new THREE.BufferGeometry(); trailGeo.setAttribute('position', new THREE.BufferAttribute(trailP, 3)); trailGeo.setAttribute('color', new THREE.BufferAttribute(trailC, 3));
  const trail = new THREE.Points(trailGeo, new THREE.PointsMaterial({ map: dot, size: 3.6, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); trail.frustumCulled = false; trail.visible = false; trail.renderOrder = 3; group.add(trail);
  let trailN = 0, trailLast = V(0, 0, 0);
  function stepTrail(dt) {
    if (!trail.visible) return;
    let live = false;
    for (let i = 0; i < TRAIL; i++) {
      const k = clamp01(1 - (trailAge[i] += dt) / 5.5); if (k > 0) live = true;
      trailC[i * 3] = k * k * 0.95; trailC[i * 3 + 1] = k * k * k * 0.75 + k * 0.08; trailC[i * 3 + 2] = k ** 5 * 0.6 + k * 0.22;
    }
    trailGeo.attributes.color.needsUpdate = true; trail.visible = live;
  }

  // Exhaust that rolls out over the pad: solid, lit puffs that swell and then melt away. Nothing is drawn when idle.
  const SMOKE = 90, smokeMat = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }), smoke = new THREE.InstancedMesh(prep(new THREE.IcosahedronGeometry(1, 1)), smokeMat, SMOKE), puffs = [];
  smoke.frustumCulled = false; smoke.visible = false; group.add(smoke);
  function billow(n, speed, size) {
    if (quiet) return;
    for (let i = 0; i < n; i++) {
      if (puffs.length >= SMOKE) puffs.shift();
      const a = Math.random() * TAU, v = speed * (0.45 + Math.random() * 0.55);
      puffs.push({ x: PAD.x + Math.cos(a) * 1.6, y: 0.7 + Math.random() * 0.5, z: PAD.z + Math.sin(a) * 1.6, vx: Math.cos(a) * v, vz: Math.sin(a) * v, vy: 0.3 + Math.random() * 0.9, s: size * (0.6 + Math.random() * 0.7), r: a * 7, age: 0, life: 2.6 + Math.random() * 1.6 });
    }
  }
  function stepSmoke(dt) {
    smoke.visible = puffs.length > 0; if (!smoke.visible) return;
    for (let i = puffs.length - 1; i >= 0; i--) { const p = puffs[i], f = Math.exp(-0.95 * dt); if ((p.age += dt) >= p.life) { puffs.splice(i, 1); continue; } p.vx *= f; p.vz *= f; p.x += p.vx * dt; p.z += p.vz * dt; p.y += p.vy * dt; }
    puffs.forEach((p, i) => { const k = p.age / p.life; smoke.setMatrixAt(i, m4.compose(wp.set(p.x, p.y, p.z), q4.setFromAxisAngle(UP, p.r + k), wq.setScalar(Math.max(p.s * (0.45 + 1.3 * Math.sqrt(k)) * (1 - smoothstep(0.55, 1, k)), TINY)))); });
    smoke.count = puffs.length; smoke.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------- HERO: the launch
  // Countdown, lift-off, out to the Earth, once round behind it, and back to land on the same spot.
  const T = { ign: 3.3, off: 4.7, down: 22.6, end: 24.6 };
  const ev = V(1.2, 0, 30).sub(EARTH).setY(0).normalize(), er = V(ev.z, 0, -ev.x); // towards the viewer, and to the viewer's right
  const flight = (() => {
    const e = (r, v, y) => EARTH.clone().addScaledVector(er, r).addScaledVector(ev, v).add(V(0, y, 0)), x = PAD.x, z = PAD.z, y = ROCKET_Y, q = ER * 1.42;
    return new THREE.CatmullRomCurve3([V(x, y, z), V(x, y + 5, z), V(x + 0.2, y + 10, z - 0.6), V(x + 3, y + 15, z - 11), V(x + 10, y + 19, z - 36), e(-q * 0.95, q * 0.9, -5), e(0, q, -3), e(q * 0.98, q * 0.3, 3), e(q * 0.5, -q, 6), e(-q * 0.6, -q * 0.9, 7), e(-q * 1.15, 0, 8), V(x + 12, y + 30, z - 40), V(x + 2, y + 27, z - 10), V(x, y + 19, z), V(x, y + 9, z), V(x, y + 3, z), V(x, y, z)], false, 'centripetal');
  })();
  flight.arcLengthDivisions = 600;
  const paceT = [], PACE = [[0, 0.4], [1.2, 3], [2.6, 8.5], [4.2, 24], [5.6, 44], [7, 46], [9.6, 36], [11.4, 42], [13, 36], [14.4, 14], [16, 5], [17.2, 1.9], [17.9, 0.5]]; // seconds after lift-off, speed
  {
    let s = 0; const n = 360, dur = T.down - T.off;
    for (let i = 0; i <= n; i++) { const t = (i / n) * dur; let k = 1; while (k < PACE.length - 1 && PACE[k][0] < t) k++; const [t0, v0] = PACE[k - 1], [t1, v1] = PACE[k]; paceT.push(s); s += lerp(v0, v1, clamp01((t - t0) / (t1 - t0))) * (dur / n); }
    const total = paceT[n]; paceT.forEach((v, i) => { paceT[i] = v / total; });
  }
  const pace = (k) => { const f = clamp01(k) * 360, i = Math.min(Math.floor(f), 359); return lerp(paceT[i], paceT[i + 1], f - i); };
  const rest = () => { rocket.position.set(PAD.x, ROCKET_Y, PAD.z); rocket.quaternion.identity(); rocket.scale.setScalar(1); flame.visible = glare.visible = blast.visible = wave.visible = false; propMat.emissive.setScalar(0); smokeMat.emissive.setScalar(0); group.position.set(0, 0, 0); arms.forEach((a) => { a.rotation.y = 0; }); counts.forEach((c) => { c.visible = false; }); marshalBusy = false; };
  let marshalBusy = false;
  const setArms = (k) => arms.forEach((a, i) => { a.rotation.y = -1.75 * smoothstep(i * 0.25, 0.75 + i * 0.25, k); });
  function burn(k, long = 1) { // the engines, at strength k
    flame.visible = glare.visible = k > 0.02;
    flame.scale.set(k * (0.92 + Math.random() * 0.16), k * long * (0.85 + Math.random() * 0.35), k * (0.92 + Math.random() * 0.16));
    glare.scale.setScalar(Math.max(k * (7 + Math.random() * 1.2), TINY)); glare.material.opacity = 0.75 * k;
  }
  function firelight(k) { // what the engines light up
    blast.visible = k > 0.01; blast.scale.setScalar(6 + 12 * k); blast.material.color.setScalar(k * (0.8 + Math.random() * 0.3));
    propMat.emissive.setRGB(0.09 * k, 0.035 * k, 0.006 * k); smokeMat.emissive.setRGB(0.5 * k, 0.2 * k, 0.04 * k);
  }
  function launch() {
    if (sched.has('rocket')) { sfx('sp_radio', rocket.position, 0.7); return; }
    let said = -1, stage = 0;
    marshalBusy = true;
    sched.play('rocket', T.end, (k, t) => {
      const n = t < 3 ? Math.floor(t) : t < 6.4 ? 3 : 4;
      if (n !== said) { said = n; if (n < 3) sfx('sp_count', rocket.position, 1, 1); }
      counts.forEach((c, i) => showSay(c, i === n ? (i < 3 ? pop(clamp01((t - i) / 0.35)) * (1 - smoothstep(0.8, 1, t - i)) : hold(clamp01((t - 3) / 3.4), 0.12, 0.8)) : 0, PAD.x - 3.6, 11.8, PAD.z + 1));
      setArms(t < 20.5 ? smoothstep(0.8, 3, t) : 1 - smoothstep(T.down + 0.2, T.end - 0.2, t));
      if (t < T.ign) { if (Math.random() < 0.5) emit(1, PAD.x + (Math.random() - 0.5) * 2, 1.2 + Math.random() * 6, PAD.z + 1, { color: ['#ffffff', '#dff0ff'], speed: 1.4, up: 0.2, size: 0.22, life: 1, g: 0.4, drag: 1 }); return; }
      if (stage === 0) { stage = 1; sfx('sp_launch', null, 1); }
      if (t < T.off) { // held down while the engines build
        const f = (t - T.ign) / (T.off - T.ign);
        burn(f * 0.8, 0.5); firelight(f); rocket.position.x = PAD.x + (Math.random() - 0.5) * 0.06 * f; group.position.y = (Math.random() - 0.5) * 0.05 * f;
        billow(1, 4 + 7 * f, 0.9); emit(3, PAD.x, 0.9, PAD.z, { color: FIRE, speed: 6 * f + 2, up: 1.5, size: 0.3, life: 0.7, g: 0, drag: 1.1, jitter: 1.2 });
        return;
      }
      if (stage === 1) { stage = 2; wave.visible = true; }
      const tau = t - T.off, dur = T.down - T.off;
      if (t < T.down) {
        const u = pace(tau / dur); flight.getPointAt(u, rocket.position); flight.getTangentAt(Math.min(u, 0.9999), wp);
        const away = Math.hypot(rocket.position.x - PAD.x, rocket.position.z - PAD.z), turn = smoothstep(11.2, 13.4, tau);
        tq.setFromUnitVectors(UP, wp); if (turn) tq.slerp(tq2.identity(), turn); // it comes home tail first
        rocket.quaternion.copy(tq);
        rocket.scale.setScalar(1 - 0.72 * smoothstep(12, 95, away));
        const low = 1 - smoothstep(3, 16, rocket.position.y);
        burn(tau < 7.5 ? 1 : tau < 13.2 ? 0.55 : lerp(0.55, 0.9, smoothstep(13.2, 14.5, tau)), tau < 7.5 ? 1.25 : 0.75);
        firelight(low * (tau < 6 ? 1 : 0.6));
        group.position.y = tau < 3.2 ? (Math.random() - 0.5) * 0.07 * (1 - tau / 3.2) : 0; // the ground shakes
        wave.visible = tau < 1.3; wave.scale.setScalar(1 + tau * 14); wave.material.color.setScalar(clamp01(1 - tau / 1.3) * 0.7);
        const y = rocket.position.y;
        if (tau < 3.4) { // billows roll out over the pad, fire under the bells
          if (Math.random() < 0.75) billow(1, 12 * (1 - tau / 5), 1.25); if (tau < 1.8) emit(3, PAD.x, 1, PAD.z, { color: FIRE, speed: 9, up: 2, size: 0.32, life: 0.8, g: 0, drag: 1.4, jitter: 1.4 });
          emit(3, rocket.position.x, y - 2.6, rocket.position.z, { color: FIRE, speed: 1.3, up: -5, size: 0.36, life: 0.55, g: 0, jitter: 0.7 });
        } else if (low > 0.02 && tau > 12) {
          if (y < 9 && Math.random() < 0.4) billow(1, 8 * low, 0.75);
          emit(1, rocket.position.x, y - 2, rocket.position.z, { color: FIRE, speed: 0.8, up: -4, size: 0.26, life: 0.4, g: 0, jitter: 0.5 });
        }
        if (y > 8 && tau < 15 && !quiet) { // lay the trail, evenly however fast it is going
          const gap = trailLast.distanceTo(rocket.position), step = lerp(1.5, 0.5, smoothstep(20, 100, away)), n = trail.visible && gap < 12 ? Math.floor(gap / step) : 1; wq.copy(trailLast);
          for (let j = 1; j <= n; j++) { const i = trailN++ % TRAIL; trailLast.lerpVectors(wq, rocket.position, j / n).toArray(trailP, i * 3); trailAge[i] = 0; }
          trailGeo.attributes.position.needsUpdate = trail.visible = true;
        }
        if (stage === 2 && tau > 6.6) { stage = 3; sfx('sp_flyby', null, 1); }
        if (stage === 3 && tau > 13.6) { stage = 4; sfx('sp_land', null, 1); }
        return;
      }
      if (stage < 5) { stage = 5; rocket.position.set(PAD.x, ROCKET_Y, PAD.z); rocket.quaternion.identity(); rocket.scale.setScalar(1); burn(0); firelight(0); group.position.y = 0; sfx('sp_docked', rocket.position, 1); dust(PAD.x, 0.8, PAD.z, 26, 1.8); for (const x of [-3, 0, 3]) emit(12, PAD.x + x, 1.2, PAD.z + 3, { color: PARTY, speed: 2.5, up: 8, size: 0.13, life: 1.8, g: 5 }); }
    }, rest);
  }

  // ---------------------------------------------------------- everything else a tap can start
  const ease = (k, a, b) => smoothstep(0, a, k) * (1 - smoothstep(b, 1, k)); // 0 at both ends exactly
  let disco = 0, drillFast = 0, lampFlash = 0, jetFast = 0, armWave = 0;
  function party() { // the whole base has a dance
    if (!sched.play('hab', 5.4, (k, t) => {
      disco = ease(k, 0.06, 0.9);
      door.position.y = 1.12 - 1.92 * ease(k, 0.12, 0.86); // down into the step
      if (Math.random() < 0.35 && k > 0.1 && k < 0.8) { const p = world(hab, 0, 1.4, HAB.R + 1.9); emit(2, p.x, p.y, p.z, { color: PARTY, speed: 1.8, up: 4, size: 0.1, life: 1.4, g: 3 }); }
    }, () => { disco = 0; door.position.y = 1.12; })) return;
    sfx('sp_disco', door.position);
  }
  function garden() {
    if (!sched.play('garden', 4, (k, t) => {
      const e = ease(k, 0.2, 0.75); plants.scale.set(1 + 0.04 * e * Math.sin(t * 9), 1 + (0.16 + 0.06 * Math.sin(t * 9 + 1)) * e, 1 + 0.04 * e * Math.sin(t * 9)); plants.rotation.y = Math.sin(t * 4.5) * 0.12 * e;
      if (k < 0.8 && Math.random() < 0.6) emit(1, GREEN.x + (Math.random() - 0.5) * 3, 3.2, GREEN.z + (Math.random() - 0.5) * 3, { color: ['#8fe8ff', '#ffffff', '#ffb0d8', '#ffe27a'], speed: 0.5, up: 0.4, size: 0.09, life: 1.2, g: 1.2 });
    }, () => { plants.scale.setScalar(1); plants.rotation.y = 0; })) return;
    sfx('sp_garden', plants.position);
  }
  function stargaze() { // turn to the Earth and bounce a laser off it, as real observatories do with the Moon
    const yaw = Math.atan2(EARTH.x - OBS.x, EARTH.z - OBS.z); let pinged = false;
    if (!sched.play('obs', 4.4, (k) => {
      const e = ease(k, 0.3, 0.72); obs.rotation.y = yaw * e;
      const on = k > 0.32 && k < 0.7; laser.visible = on;
      if (!on) return;
      const f = (k - 0.32) / 0.38, a = wq.set(Math.sin(yaw) * 2.4, 1.6 + 2.4, Math.cos(yaw) * 2.4).add(V(OBS.x, 0, OBS.z)); wp.copy(EARTH).sub(a); const len = wp.length() - ER * 0.9;
      laser.position.copy(a); laser.quaternion.setFromUnitVectors(UP, wp.normalize()); laser.scale.set(1, len * smoothstep(0, 0.25, f), 1); laser.material.color.setScalar(0.7 + 0.3 * Math.sin(f * 60));
      if (!pinged && f > 0.25) { pinged = true; wp.multiplyScalar(len).add(a); spark(wp, 26, { color: ['#8affa8', '#ffffff'], speed: 9, size: 0.8 }); }
    }, () => { obs.rotation.y = 0; laser.visible = false; })) return;
    sfx('sp_laser', obs.position);
  }
  function labTest() {
    const p = world(lab, 1.6, 4.4, 0);
    if (!sched.play('lab', 2.6, (k, t) => { if (k < 0.75) emit(1, p.x, p.y, p.z, { color: Math.floor(t * 3) % 2 ? ['#8affa8', '#c8ffb0'] : ['#ff9af0', '#ffd0f8'], speed: 0.6, up: 2.8, size: 0.26, life: 1.7, g: -0.3, drag: 0.5, jitter: 0.2 }); })) return;
    sfx('sp_lab', p);
  }
  function callDish() {
    if (!sched.play('dish', 4.6, (k) => {
      const e = ease(k, 0.2, 0.8); dish.rotation.y = DISH_REST[0] + smoothstep(0.02, 0.95, k) * TAU; dish.rotation.x = DISH_REST[1] - 0.25 * e;
      const f = (k * 4.6 * 1.1) % 1; rings.visible = k > 0.12 && k < 0.9; rings.position.y = 1.6 + f * 1.4; rings.scale.setScalar(0.9); rings.material.color.setScalar(e);
    }, () => { dish.rotation.set(DISH_REST[1], DISH_REST[0], 0); rings.visible = false; })) return;
    sfx('sp_ping', dish.position);
  }
  function flipSolar() {
    if (!sched.play('solar', 3.4, (k) => solar.forEach((m, i) => { const f = clamp01((k - i * 0.16) / 0.82); m.rotation.x = TILT + smoothstep(0, 1, f) * TAU; if (f > 0.4 && f < 0.6 && Math.random() < 0.5) emit(1, m.position.x + (Math.random() - 0.5) * 6, 1.7, m.position.z, { color: SPARK, speed: 0.5, up: 1.4, size: 0.1, life: 0.7, g: 0 }); }), () => solar.forEach((m) => { m.rotation.x = TILT; }))) return;
    sfx('sp_servo', solar[0].position);
  }
  function runDrill() {
    const g = world(RIG, 0, 0.3, 0), c = world(RIG, 2.3, 1.2, 1.7);
    if (!sched.play('drill', 4, (k, t) => {
      drillFast = ease(k, 0.12, 0.8); drill.position.x = g.x + Math.sin(t * 47) * 0.04 * drillFast; drill.position.z = g.z + Math.cos(t * 53) * 0.04 * drillFast;
      if (k < 0.8) { emit(1, g.x + (Math.random() - 0.5) * 1.5, 0.3, g.z + (Math.random() - 0.5) * 1.5, { color: DUST[look], speed: 2.6, up: 3, size: 0.17, life: 1.3, g: 2, drag: 0.4 }); if (Math.random() < 0.35) emit(1, c.x, c.y, c.z, { color: CRYSTAL, speed: 1.4, up: 5, size: 0.15, life: 1.6, g: 3.4 }); }
    }, () => { drillFast = 0; drill.position.x = g.x; drill.position.z = g.z; })) return;
    sfx('sp_drill', g);
  }
  function hopLander() {
    let down = false;
    if (!sched.play('lander', 5, (k, t) => {
      const e = ease(k, 0.42, 0.55); ascent.position.y = 1.74 + e * 3.2; ascent.rotation.set(Math.sin(t * 2.3) * 0.12 * e, 0.35 + smoothstep(0.1, 0.9, k) * TAU, Math.sin(t * 1.9 + 1) * 0.12 * e);
      if (k < 0.93 && k > 0.02) emit(2, 6.4, ascent.position.y - 0.2, 8.2, { color: ['#fff0b0', '#ffb04a', '#ff7a2a'], speed: 0.7, up: -3.4, size: 0.17, life: 0.45, g: 0, jitter: 0.25 });
      if (!down && k > 0.95) { down = true; dust(6.4, 0.3, 8.2, 18, 1.2); }
    }, () => { ascent.position.y = 1.74; ascent.rotation.set(0, 0.35, 0); })) return;
    sfx('sp_hop', ascent.position); dust(6.4, 0.3, 8.2, 14, 1.1);
  }
  function vent() {
    const p = world(TANKS, 1.4, 3.6, 1.2);
    if (!sched.play('tanks', 2.4, (k) => { if (k < 0.8) for (const [x, z] of [[0, 0], [2.9, 2.6]]) { wp.set(x, 3.7, z).applyMatrix4(TANKS.matrix); emit(1, wp.x, wp.y, wp.z, { color: ['#ffffff', '#cfeaff'], speed: 1.6, up: 5, size: 0.4, life: 1.5, g: 0.6, drag: 1.1, jitter: 0.3 }); } })) return;
    sfx('sp_vent', p);
  }
  function flash() { if (!sched.play('lights', 3, (k) => { lampFlash = ease(k, 0.05, 0.85); }, () => { lampFlash = 0; })) return; sfx('sp_lights', wp.set(PAD.x, 4, PAD.z)); TOWERS.forEach(([x, z]) => spark(wp.set(x, TOWER_H, z), 8)); }
  function flapFlag() { if (!sched.play('flag', 2.8, (k, t) => setFlag(0.34 * Math.sin(k * Math.PI), t), () => setFlag(0, 0))) return; sfx('sp_flag', flag.position); }
  function flipAstro() { // a slow triple somersault, as you would
    const turn = faceCamera(camera, ASTRO.x, ASTRO.z) - ASTRO.ry, d = Math.atan2(Math.sin(turn), Math.cos(turn)); let down = false;
    if (!sched.play('astro', 5, (k, t) => {
      const j = clamp01(k / 0.52), h = 4 * j * (1 - j) * 3.4, e = ease(k, 0.1, 0.92), w = smoothstep(0.56, 0.64, k) * (1 - smoothstep(0.92, 1, k));
      astro.position.y = h; astro.rotation.y = ASTRO.ry + d * e; const a = -smoothstep(0.08, 0.92, j) * TAU * 2; // turn about the waist, not the boots
      astro.children[0].rotation.x = 0; astro.rotation.x = a; astro.position.y = h + 0.9 * (1 - Math.cos(a)); wp.set(0, 0, -0.9 * Math.sin(a)).applyAxisAngle(UP, astro.rotation.y); astro.position.x = ASTRO.x + wp.x; astro.position.z = ASTRO.z + wp.z;
      astroArm.rotation.z = lerp(0.35, 2.6 + Math.sin(t * 11) * 0.35, w); showSay(hiSay, w, ASTRO.x, 3, ASTRO.z);
      if (!down && j >= 1) { down = true; dust(ASTRO.x, 0.1, ASTRO.z, 16); }
    }, () => { astro.position.set(ASTRO.x, 0, ASTRO.z); astro.rotation.set(0, ASTRO.ry, 0); astroArm.rotation.z = 0.35; hiSay.visible = false; })) return;
    dust(ASTRO.x, 0.1, ASTRO.z, 14); sfx('sp_flip', astro.position); if (Math.random() < 0.5) flapFlag();
  }
  function popAlien(i, talk = alienSays[i]) {
    if (sched.has('alien' + i)) return;
    const c = ALIEN[i], o = aliens[i], x = c.x - (i ? 0 : 0.35), y = -c.d;
    if (!sched.play('alien' + i, 4.4, (k, t) => {
      const s = hold(k, 0.14, 0.86), e = ease(k, 0.12, 0.88); o.visible = k < 1; o.position.set(x, y + 0.02 + Math.abs(Math.sin(t * 5.5)) * 0.35 * e, c.z); o.rotation.y = faceCamera(camera, x, c.z) + Math.sin(t * 3) * 0.25 * e; o.scale.setScalar(Math.max(s * 1.25, TINY));
      o.userData.arm.rotation.z = -0.6 + Math.sin(t * 11) * 0.6; showSay(talk, e, x, y + 3.1, c.z);
    }, () => { o.visible = talk.visible = false; o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.setScalar(1); })) return;
    dust(c.x, y + 0.2, c.z, 18); sfx('sp_alien', o.position, 1, i ? 0.8 : 1);
  }
  function teeOff() {
    let stage = 0;
    if (!sched.play('golf', 5.6, (k, t) => { // back, through, and wait to see where it went
      const sw = t < 0.8 ? lerp(-0.35, 1.7, smoothstep(0, 0.8, t)) : t < 1.02 ? lerp(1.7, -0.35, (t - 0.8) / 0.22) : lerp(-0.35, -2.4, smoothstep(1.02, 1.3, t)) + 2.05 * smoothstep(3.6, 4.6, t);
      club.rotation.x = -0.35 ; club.rotation.z = -(sw + 0.35);
      if (stage === 0 && t > 1.0) { stage = 1; sfx('sp_golf', golfer.position); emit(8, TEE.x, 0.1, TEE.z, { color: DUST[look], speed: 1.4, up: 1.6, size: 0.08, life: 0.7, g: 2 }); }
      const f = clamp01((t - 1.0) / 2.5);
      if (f < 1) { ball.position.lerpVectors(TEE, wp.set(HOLE.x + 0.55, -0.35, HOLE.z - 0.3), f); ball.position.y += 4 * f * (1 - f) * 6.5; if (f > 0) emit(1, ball.position.x, ball.position.y, ball.position.z, { color: SPARK, speed: 0.1, size: 0.09, life: 0.6, g: 0 }); }
      ball.scale.setScalar(f < 1 ? 1 : t < 5 ? TINY : Math.max(smoothstep(5, 5.6, t), TINY)); if (f >= 1 && t > 4.9) ball.position.copy(TEE);
      if (stage === 1 && f >= 1) { stage = 2; if (!quiet) popAlien(0, holeSay); }
    }, () => { club.rotation.set(-0.35, 0, 0); ball.position.copy(TEE); ball.scale.setScalar(1); })) return;
    sfx('sp_beep', golfer.position, 0.6);
  }
  function lapJet() {
    if (!sched.play('jet', 5.6, (k) => { jetFast = k; emit(1, jet.position.x, jet.position.y, jet.position.z, { color: ['#8fd8ff', '#ffffff', '#c8a0ff'], speed: 0.4, up: -1.4, size: 0.14, life: 0.9, g: 0, jitter: 0.3 }); }, () => { jetFast = 0; })) return;
    sfx('sp_jet', jet.position);
  }
  function wave2() { if (!sched.play('marshal', 3, (k) => { armWave = ease(k, 0.1, 0.9); }, () => { armWave = 0; })) return; sfx('sp_radio', marshal.position); }
  function zoomRover() { if (!sched.play('rover', 5, (k) => { roverBoost = ease(k, 0.12, 0.7); }, () => { roverBoost = 0; })) return; sfx('sp_motor', rover.position); }
  function rollSat(i) { if (!sched.play('sat' + i, 3, (k) => { satSpin[i] = smoothstep(0, 1, k) * TAU * 2; if (Math.random() < 0.4) spark(sats[i].position, 1, { speed: 3, size: 0.28 }); }, () => { satSpin[i] = 0; })) return; sfx('sp_sat', null); spark(sats[i].position, 18, { speed: 6, size: 0.35 }); }
  function wakeEarth() { if (!sched.play('earth', 4, (k) => { spinUp = ease(k, 0.3, 0.6); cityBoost = spinUp * 1.4; if (Math.random() < 0.5 && k < 0.8) { const a = Math.random() * TAU; emit(1, EARTH.x + er.x * Math.cos(a) * ER * 1.12, EARTH.y + Math.sin(a) * ER * 1.12, EARTH.z + er.z * Math.cos(a) * ER * 1.12, { color: ['#ffffff', '#8fd8ff', '#a8ffc8'], speed: 2, size: 0.55, life: 1.2, g: 0, sphere: true }); } }, () => { spinUp = cityBoost = 0; })) return; sfx('sp_earth', null); }
  const ax = V(0, 0, 0), ay = V(0, 0, 0), az = V(0, 0, 0);
  function shoot(o, d) {
    if (sched.has('meteor')) return;
    const mid = o.clone().addScaledVector(d, 210), a = -0.35 - Math.random() * 0.4, side = Math.random() < 0.5 ? -1 : 1;
    az.copy(d).negate(); ax.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(Math.cos(a) * side).addScaledVector(ay.setFromMatrixColumn(camera.matrixWorld, 1), Math.sin(a)); ay.crossVectors(az, ax).normalize(); ax.crossVectors(ay, az).normalize();
    streak.quaternion.setFromRotationMatrix(m4.makeBasis(ax, ay, az)); const dir = ax.clone();
    sched.play('meteor', 1.2, (k) => { streak.visible = k < 1; streak.position.copy(mid).addScaledVector(dir, lerp(-46, 60, k)); streak.scale.set(Math.max(Math.sin(k * Math.PI) * 1.5, TINY), 0.8 + Math.sin(k * Math.PI), 1); }, () => { streak.visible = false; });
    sfx('sp_meteor', null);
  }

  // ---------------------------------------------------------- taps: invisible proxies, cheap to test and easy to hit
  const items = [], proxies = [];
  function target(name, act, parent, geom, { small = false, far = false, x = 0, y = 0, z = 0, ry = 0 } = {}) {
    const m = new THREE.Mesh(geom, proxyMat); m.visible = false; m.position.set(x, y, z); m.rotation.y = ry; parent.add(m); // the raycaster still sees it
    m.userData.item = { name, act, small, far, obj: m }; items.push(m.userData.item); proxies.push(m);
  }
  const B = (x, y, z) => new THREE.BoxGeometry(x, y, z), S = (r) => new THREE.IcosahedronGeometry(r, 1), Y = (r, h) => new THREE.CylinderGeometry(r, r, h, 10);
  const half = (r) => new THREE.SphereGeometry(r, 12, 6, 0, TAU, 0, Math.PI / 2);
  target('rocket', launch, rocket, Y(1.7, 9.4), { y: 4.6 });
  target('rocket', launch, group, B(1.6, 11, 1.6), { x: PAD.x + 3.1, y: 5.8, z: PAD.z });
  target('rocket', launch, group, Y(5, 0.6), { x: PAD.x, y: 0.3, z: PAD.z });
  target('habitat', party, group, half(HAB.R + 0.1), { x: HAB.x, y: 0.9, z: HAB.z });
  target('habitat', party, group, B(3, 3.8, 2.4), { x: door.position.x - 0.2, y: 1.9, z: door.position.z - 0.8, ry: HAB.ry });
  target('sp_greenhouse', garden, group, half(GREEN.R + 0.1), { x: GREEN.x, y: 0.6, z: GREEN.z });
  target('sp_observatory', stargaze, group, half(OBS.R + 0.2), { x: OBS.x, y: 1.5, z: OBS.z }); target('sp_observatory', stargaze, group, Y(OBS.R, 1.6), { x: OBS.x, y: 0.8, z: OBS.z });
  target('sp_lab', labTest, group, B(7, 3.6, 3.3), { x: LAB.x, y: 2, z: LAB.z });
  target('dish', callDish, dish, Y(2.7, 1.6), { y: 0.7 }); target('dish', callDish, group, B(2.2, 4.8, 2.2), { x: DISH.x, y: 2.4, z: DISH.z });
  target('solar', flipSolar, group, B(7, 1.6, 1.8), { x: SOLAR[0][0], y: 1.2, z: SOLAR[0][1] }); target('solar', flipSolar, group, B(7, 1.6, 1.8), { x: SOLAR[1][0], y: 1.2, z: SOLAR[1][1] });
  target('sp_drill', runDrill, group, B(3.4, 6, 3.4), { x: RIG.position.x, y: 3, z: RIG.position.z, ry: -0.25 }); { const p = world(RIG, -3.6, 1.1, 2.5), q = world(RIG, 2.4, 0.6, 1.7); target('sp_drill', runDrill, group, B(3.6, 2.2, 1.6), { x: p.x, y: p.y, z: p.z }); target('sp_drill', runDrill, group, S(1), { x: q.x, y: q.y, z: q.z }); }
  target('sp_lander', hopLander, ascent, B(2.6, 2.4, 2), { y: 0.9 }); target('sp_lander', hopLander, group, B(3, 1.8, 3), { x: 6.4, y: 0.9, z: 8.2 });
  target('sp_tanks', vent, group, S(1.7), { x: 16.6, y: 2.1, z: -9.4 }); target('sp_tanks', vent, group, S(1.7), { x: 19.5, y: 2.1, z: -6.8 });
  target('flag', flapFlag, group, B(2.1, 1.2, 0.5), { small: true, x: FLAG.x + 1, y: 2.66, z: FLAG.z }); target('flag', flapFlag, group, B(0.4, 2.2, 0.4), { x: FLAG.x, y: 1.1, z: FLAG.z });
  target('astronaut', flipAstro, astro, B(1.2, 2, 0.9), { small: true, y: 1 });
  target('sp_golf', teeOff, golfer, B(1.2, 2, 1.1), { small: true, y: 1 });
  target('sp_marshal', wave2, marshal, B(1.6, 2.4, 0.9), { small: true, y: 1.2 });
  target('sp_jetpack', lapJet, jet, B(1.3, 2.2, 1.3), { small: true, y: 0.9 });
  target('rover', zoomRover, rover, B(1.9, 2.4, 2.8), { small: true, y: 1.1 });
  ALIEN.forEach((c, i) => { target('alien' + i, () => popAlien(i), group, Y(c.r * 0.95, 0.3), { small: true, x: c.x, y: 0.1, z: c.z }); target('alien' + i, () => popAlien(i), aliens[i], B(1.2, 1.7, 1), { y: 0.8 }); });
  TOWERS.forEach(([x, z]) => target('sp_light', flash, group, B(2, 1.3, 1.2), { small: true, x, y: TOWER_H, z })); LAMPS.forEach(([x, z]) => target('sp_light', flash, group, B(0.8, 1, 0.8), { small: true, x, y: LAMP_H, z }));
  target('earth', wakeEarth, group, S(ER * 1.02), { far: true, x: EARTH.x, y: EARTH.y, z: EARTH.z });
  sats.forEach((m, i) => target('sp_satellite', () => rollSat(i), m, B(6, 2, 2.4), { small: true, far: true }));

  const ray = new THREE.Raycaster();
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    camera.updateMatrixWorld(); group.updateMatrixWorld();
    ray.setFromCamera({ x: (px / w) * 2 - 1, y: 1 - (py / h) * 2 }, camera);
    const shown = (o) => { for (let q = o.parent; q; q = q.parent) if (!q.visible) return false; return true; };
    const hit = ray.intersectObjects(proxies, false).find((q) => shown(q.object)), land = ray.intersectObject(ground, false)[0];
    let item = hit && hit.object.userData.item;
    if (land && hit && land.distance < hit.distance - 0.4) item = null;
    if (!item || !item.small) { // forgive a near miss on anything small, more so on open ground than on a building
      let best = item ? 22 : 46; const wall = Math.min(hit ? hit.distance : 1e9, land ? land.distance : 1e9);
      for (const it of items) {
        if (!it.small || !shown(it.obj)) continue;
        it.obj.getWorldPosition(wp); if (wall < wp.distanceTo(camera.position) - 2.5) continue; // hidden behind something
        wp.project(camera); if (wp.z >= 1) continue;
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py); if (d < best) { best = d; item = it; }
      }
    }
    if (!item && !land && sunDisc.visible) { sunDisc.getWorldPosition(wp).project(camera); if (wp.z < 1 && Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py) < 60) { ctx.touched(); cycleTime(); return 'sun'; } }
    ctx.touched();
    if (item) { item.act(); return item.name; }
    if (land) {
      if (land.distance < 90) { dust(land.point.x, land.point.y + 0.1, land.point.z, 18, 1.2); sfx('sp_dust', land.point); }
      return 'regolith';
    }
    shoot(ray.ray.origin, ray.ray.direction); return 'sp_meteor';
  }

  // ---------------------------------------------------------- sounds
  const N = (n) => 440 * 2 ** ((n - 69) / 12);
  const chimeAt = (s, at0, n, vol, dur = 0.8) => { s.tone({ at: at0, dur, f: N(n), vol, attack: 0.003 }); s.tone({ at: at0, dur: dur * 0.5, f: N(n) * 2.76, vol: vol * 0.22, attack: 0.002 }); };
  const blip = (s, at0, f, vol = 0.4, dur = 0.09) => s.tone({ at: at0, dur, type: 'square', f, low: 2600, vol });
  const babble = (s, at0, n, vol) => { for (let i = 0; i < n; i++) s.noise({ at: at0 + i * 0.11, dur: 0.1, f: 700 + Math.random() * 1100, q: 3, vol }); }; // a voice over the radio
  const SOUNDS = {
    sp_air: [14, 0.12, 0, (s) => { // life support, with a little radio traffic well clear of the loop join
      s.noise({ dur: 14, type: 'lowpass', f: 240, vol: 0.7, env: [[0, 1], [14, 1]] }); s.noise({ dur: 14, f: 900, q: 0.7, vol: 0.1, env: [[0, 1], [14, 1]] });
      [3.2, 3.36, 8.4, 8.56, 8.72].forEach((t, i) => blip(s, t, i % 2 ? 1320 : 990, 0.07)); babble(s, 4, 9, 0.12); babble(s, 9.2, 7, 0.1);
    }],
    sp_dream: [20, 0.12, 0, (s) => { // slow chords; each one dies away before the join
      [[45, 57, 64, 69], [41, 53, 60, 69], [48, 55, 64, 67], [43, 55, 62, 67]].forEach((ch, i) => ch.forEach((n, j) => s.tone({ at: 0.8 + i * 4.4, dur: 5.2, type: 'triangle', f: N(n), low: 1000, vib: [0.5, 0.8], vol: j ? 0.26 : 0.4, env: [[1.6, 1], [3.6, 0.8], [5.2, 0]] })));
      [76, 81, 79, 84, 83, 79, 86, 83].forEach((n, i) => chimeAt(s, 2 + i * 2.1, n, 0.16, 2)); s.noise({ dur: 20, type: 'lowpass', f: 220, vol: 0.2, env: [[0, 1], [20, 1]] });
    }],
    sp_count: [0.5, 0.6, 0, (s) => { blip(s, 0, 880, 0.6, 0.22); s.tone({ dur: 0.4, f: 440, vol: 0.5 }); }],
    sp_launch: [8.5, 1, 0, (s) => {
      s.noise({ dur: 8.4, type: 'lowpass', f: [[0, 90], [1.4, 480], [3.5, 700], [8.2, 110]], vol: 1, env: [[0.3, 0.5], [1.4, 1], [4, 0.85], [8.4, 0]], flutter: [19, 0.25] });
      s.noise({ at: 0.4, dur: 7, f: [[0, 900], [2, 2400], [6.8, 500]], q: 0.5, vol: 0.5, env: [[1, 1], [3, 0.7], [7, 0]], flutter: [27, 0.5] }); // crackle
      s.tone({ dur: 7.5, type: 'sawtooth', f: [[0, 34], [1.5, 52], [7.4, 30]], low: 240, vol: 0.6, vib: [13, 5], env: [[1.2, 1], [4, 0.7], [7.5, 0]] });
      [57, 64, 69, 73].forEach((n, i) => s.tone({ at: 1.4 + i * 0.35, dur: 4.6 - i * 0.35, type: 'sawtooth', f: N(n), low: 1300, vol: 0.13, env: [[0.4, 1], [2.6, 0.9], [4.6 - i * 0.35, 0]] })); // fanfare under the roar
    }],
    sp_flyby: [6, 0.55, 0, (s) => { [69, 73, 76, 81, 85, 88, 85, 81, 76].forEach((n, i) => chimeAt(s, i * 0.42, n, 0.4, 1.8)); s.noise({ dur: 5.6, f: [[0, 400], [2.8, 1500], [5.5, 300]], q: 1.4, vol: 0.25, env: [[2.6, 1], [5.6, 0]] }); }],
    sp_land: [4.6, 0.8, 0, (s) => { s.noise({ dur: 4.5, type: 'lowpass', f: [[0, 160], [3, 620], [4.4, 120]], vol: 1, env: [[1, 0.4], [3.4, 1], [4.2, 0.6], [4.5, 0]], flutter: [21, 0.3] }); s.tone({ dur: 4.4, type: 'sawtooth', f: [[0, 60], [4.3, 34]], low: 260, vol: 0.4, env: [[2, 1], [4.4, 0]] }); }],
    sp_docked: [2, 0.65, 0, (s) => { s.tone({ dur: 0.35, f: [[0, 120], [0.3, 45]], vol: 1, attack: 0.002 }); s.noise({ dur: 0.9, type: 'highpass', f: 2600, vol: 0.25 }); [69, 73, 76, 81].forEach((n, i) => chimeAt(s, 0.35 + i * 0.13, n, 0.45, 1)); }],
    sp_disco: [5.2, 0.6, 0, (s) => { for (let i = 0; i < 20; i++) { const t = i * 0.25; if (i % 2 === 0) s.tone({ at: t, dur: 0.18, f: [[0, 150], [0.15, 46]], vol: 0.9, attack: 0.002 }); s.noise({ at: t + 0.125, dur: 0.05, type: 'highpass', f: 6000, vol: 0.25 }); s.tone({ at: t, dur: 0.2, type: 'sawtooth', f: N([45, 57, 45, 57, 41, 53, 43, 55][i % 8]), low: 800, vol: 0.4 }); } [81, 0, 84, 81, 0, 79, 81, 0, 76, 0, 79, 81, 84, 0, 86, 84, 88, 0, 81, 0].forEach((n, i) => { if (n) s.tone({ at: i * 0.25, dur: 0.22, type: 'square', f: N(n), low: 2400, vol: 0.2 }); }); }],
    sp_garden: [3, 0.5, 0.02, (s) => { [72, 76, 79, 84, 83, 79, 81, 88].forEach((n, i) => chimeAt(s, i * 0.24, n, 0.4, 0.8)); s.noise({ dur: 2.6, type: 'highpass', f: 4200, vol: 0.12, env: [[0.4, 1], [2.6, 0]], flutter: [14, 0.6] }); }],
    sp_laser: [3.6, 0.5, 0, (s) => { s.tone({ dur: 1.3, type: 'sawtooth', f: [[0, 90], [1.2, 190]], low: 600, vol: 0.4, env: [[0.2, 1], [1.1, 0.8], [1.3, 0]] }); s.tone({ at: 1.4, dur: 1.6, type: 'sawtooth', f: 660, low: 2200, vib: [31, 24], vol: 0.35, env: [[0.03, 1], [1.4, 0.8], [1.6, 0]] }); [88, 93].forEach((n, i) => chimeAt(s, 1.9 + i * 0.2, n, 0.35, 1)); }],
    sp_lab: [2.6, 0.5, 0.04, (s) => { for (let i = 0; i < 18; i++) { const f = 260 + Math.random() * 700; s.tone({ at: Math.random() * 2, dur: 0.12, f: [[0, f], [0.1, f * 2.1]], vol: 0.4 }); } s.tone({ at: 0.2, dur: 1.9, type: 'triangle', f: [[0, 200], [1.7, 880]], vib: [8, 30], vol: 0.25, env: [[0.4, 1], [1.9, 0]] }); }],
    sp_ping: [4.2, 0.5, 0.01, (s) => { for (let i = 0; i < 4; i++) { s.tone({ at: i * 0.95, dur: 0.9, f: 1480, vol: 0.55 / (1 + i * 0.4) }); s.tone({ at: i * 0.95 + 0.22, dur: 0.6, f: 1480, vol: 0.18 }); } }],
    sp_servo: [3.2, 0.4, 0.03, (s) => { s.tone({ dur: 3, type: 'sawtooth', f: [[0, 130], [0.6, 290], [2.4, 290], [2.9, 120]], low: 1200, vib: [38, 14], vol: 0.45, env: [[0.2, 1], [2.6, 0.8], [3, 0]] }); chimeAt(s, 2.6, 88, 0.3, 0.6); }],
    sp_drill: [3.8, 0.6, 0.03, (s) => { s.tone({ dur: 3.7, type: 'square', f: [[0, 40], [0.6, 105], [3, 105], [3.6, 40]], low: 700, vib: [17, 12], vol: 0.6, env: [[0.3, 1], [3, 0.9], [3.7, 0]] }); s.noise({ dur: 3.6, f: 1500, q: 0.8, vol: 0.5, env: [[0.5, 1], [3, 0.8], [3.6, 0]], flutter: [23, 0.6] }); [84, 91, 88].forEach((n, i) => chimeAt(s, 0.9 + i * 0.7, n, 0.25, 0.7)); }],
    sp_hop: [4.8, 0.6, 0.02, (s) => { s.noise({ dur: 4.6, type: 'lowpass', f: [[0, 300], [1.2, 900], [4.4, 260]], vol: 0.9, env: [[0.2, 1], [4.2, 0.6], [4.6, 0]], flutter: [16, 0.3] }); s.tone({ dur: 4.4, f: [[0, 220], [2.2, 520], [4.3, 180]], vib: [5, 9], vol: 0.25, env: [[0.4, 1], [4.4, 0]] }); s.tone({ at: 4.45, dur: 0.25, f: [[0, 140], [0.2, 55]], vol: 0.8 }); }],
    sp_vent: [2.4, 0.5, 0.06, (s) => s.noise({ dur: 2.3, type: 'highpass', f: [[0, 1400], [0.3, 3600], [2.2, 1800]], vol: 0.9, env: [[0.06, 1], [1.3, 0.6], [2.3, 0]] })],
    sp_lights: [1.6, 0.45, 0.02, (s) => { [0, 0.18, 0.36].forEach((t) => { s.tone({ at: t, dur: 0.07, f: 170, vol: 0.9, attack: 0.001 }); s.noise({ at: t, dur: 0.04, f: 2400, vol: 0.5 }); }); s.tone({ at: 0.4, dur: 1.1, type: 'sawtooth', f: 100, low: 500, vol: 0.25 }); }],
    sp_flag: [2.4, 0.4, 0.04, (s) => { for (let i = 0; i < 9; i++) s.noise({ at: i * 0.22, dur: 0.18, f: 600 + (i % 3) * 200, q: 0.9, vol: 0.7 * (1 - i / 12), attack: 0.03 }); [69, 76, 81].forEach((n, i) => chimeAt(s, i * 0.14, n, 0.35, 0.9)); }],
    sp_flip: [3.2, 0.5, 0.03, (s) => { s.tone({ dur: 2.5, f: [[0, 240], [1.2, 920], [2.4, 260]], vib: [4, 14], vol: 0.45, env: [[0.1, 0.8], [1.4, 1], [2.5, 0]] }); s.noise({ at: 2.55, dur: 0.25, type: 'lowpass', f: 500, vol: 0.7 }); blip(s, 2.8, 1050, 0.35); blip(s, 2.94, 1400, 0.35); }],
    sp_golf: [3, 0.6, 0.02, (s) => { s.tone({ dur: 0.09, f: [[0, 1500], [0.08, 900]], vol: 0.9, attack: 0.001 }); s.noise({ dur: 0.05, f: 3200, vol: 0.6 }); s.tone({ at: 0.1, dur: 2.3, f: [[0, 700], [1.1, 1700], [2.2, 500]], vol: 0.18, env: [[0.3, 1], [2.3, 0]] }); [76, 81, 85, 88].forEach((n, i) => chimeAt(s, 2.4 + i * 0.07, n, 0.35, 0.5)); }],
    sp_alien: [1.6, 0.55, 0.05, (s) => { s.tone({ dur: 0.14, f: [[0, 220], [0.12, 900]], vol: 0.7 }); s.tone({ at: 0.18, dur: 1.2, f: [[0, 520], [0.25, 1250], [0.5, 760], [0.8, 1400], [1.15, 980]], vib: [15, 90], vol: 0.5, env: [[0.05, 1], [1, 0.8], [1.2, 0]] }); }],
    sp_jet: [5.4, 0.5, 0.02, (s) => { s.noise({ dur: 5.2, f: [[0, 700], [1.4, 2200], [3.8, 1800], [5, 600]], q: 0.9, vol: 0.8, env: [[0.4, 1], [4, 0.8], [5.2, 0]], flutter: [24, 0.4] }); s.tone({ at: 0.4, dur: 4, f: [[0, 330], [2, 660], [3.9, 330]], vib: [6, 14], vol: 0.2, env: [[0.5, 1], [4, 0]] }); }],
    sp_radio: [1.5, 0.45, 0.05, (s) => { blip(s, 0, 1300, 0.3, 0.06); babble(s, 0.12, 8, 0.7); blip(s, 1.1, 1750, 0.4, 0.16); }],
    sp_motor: [4.8, 0.45, 0.03, (s) => { s.tone({ dur: 4.6, type: 'sawtooth', f: [[0, 80], [0.9, 210], [3.2, 210], [4.5, 80]], low: 900, vib: [11, 7], vol: 0.6, env: [[0.2, 1], [3.6, 0.8], [4.6, 0]] }); blip(s, 0.05, 520, 0.5, 0.16); blip(s, 0.28, 520, 0.5, 0.26); }],
    sp_sat: [2, 0.45, 0, (s) => { for (const [t, d] of [[0, 0.08], [0.16, 0.08], [0.32, 0.08], [0.56, 0.22], [0.86, 0.22], [1.16, 0.22], [1.46, 0.08], [1.6, 0.08], [1.74, 0.08]]) s.tone({ at: t, dur: d, f: 1180, vol: 0.5, env: [[0.01, 1], [d - 0.01, 1], [d, 0]] }); }],
    sp_earth: [4, 0.5, 0, (s) => { [57, 64, 69, 73].forEach((n) => s.tone({ dur: 3.8, type: 'triangle', f: N(n), low: 1400, vib: [4, 3], vol: 0.25, env: [[0.9, 1], [3.8, 0]] })); [81, 85, 88, 93, 88, 85].forEach((n, i) => chimeAt(s, 0.4 + i * 0.35, n, 0.3, 1.2)); }],
    sp_dust: [0.6, 0.45, 0.12, (s) => { s.noise({ dur: 0.5, type: 'lowpass', f: [[0, 900], [0.45, 200]], vol: 0.9 }); s.noise({ dur: 0.3, f: 2600, q: 1.2, vol: 0.25 }); }],
    sp_beep: [0.3, 0.4, 0.03, (s) => { blip(s, 0, 1050, 0.5); blip(s, 0.12, 1400, 0.5); }],
    sp_meteor: [1.4, 0.4, 0.08, (s) => { s.tone({ dur: 1.1, f: [[0, 2400], [1, 620]], vol: 0.4, env: [[0.08, 1], [1.1, 0]] }); s.noise({ dur: 1.1, f: [[0, 4600], [1, 1100]], q: 1, vol: 0.4, env: [[0.2, 1], [1.1, 0]] }); chimeAt(s, 0.5, 93, 0.2, 0.8); }],
  };

  // ---------------------------------------------------------- per frame
  const L = { lamp: 0, window: C('#ffdc8c'), gain: 1, warm: C('#ffffff') }, hue = C('#ffffff');
  let frame = 0, ventIn = 2, dustIn = 1, spun4 = 0;
  function update(dt, t) {
    sched.update(dt);
    // lights
    winMat.color.copy(L.window); if (disco) winMat.color.lerp(hue.setHSL((Math.floor(t * 5) * 0.27) % 1, 1, 0.6), disco);
    const bright = L.lamp + lampFlash * (0.5 + 0.4 * Math.sin(t * 22));
    poolMat.opacity = Math.min(bright, 1); poolMesh.visible = bright > 0.02; beamMat.opacity = Math.min(bright * 1.1, 1); beamMesh.visible = bright > 0.02;
    haloMat.opacity = Math.min(0.75 * bright, 1); haloPts.visible = bright > 0.02;
    headMat.color.setScalar(L.lamp); head.visible = L.lamp > 0.02;
    const hot = sched.has('rocket'), beat = hot ? 0.5 + 0.5 * Math.sin(t * 13) : Math.max(0, Math.sin(t * 2.6)) ** 2;
    redMat.color.setRGB(0.35 + 0.65 * beat, 0.06 + 0.12 * beat, 0.06 + 0.08 * beat);
    chaseMats.forEach((m, i) => { const s = Math.sin(t * (hot ? 12 : 2.2) + i * Math.PI); m.color.setScalar(0.45 + 0.55 * (0.5 + 0.5 * s)); });

    // Earth
    clouds.rotation.y += dt * (0.02 + spinUp * 1.7); globe.rotation.y += dt * (0.008 + spinUp * 1.5);
    setAir(); if (frame++ % 5 === 0) { shadeEarth(); lightCities(); }

    // machinery
    roverU = (roverU + dt * (0.85 + roverBoost * 5.6) / TRACK_L) % 1; roverRoll += dt * (0.85 + roverBoost * 5.6) / 0.42; setRover();
    roverBody.rotation.x = -0.1 * roverBoost + Math.sin(t * 7) * 0.012 * (1 + 3 * roverBoost); roverBody.position.y = Math.sin(t * 9) * 0.015 * (1 + 3 * roverBoost); // it bounces on its springs
    if (roverBoost > 0.1 && Math.random() < 0.7) { wp.set((Math.random() - 0.5) * 1.5, 0.15, -1.2).applyQuaternion(rover.quaternion).add(rover.position); emit(1, wp.x, wp.y, wp.z, { color: DUST[look], speed: 0.8, up: 2.2, size: 0.17, life: 1.2, g: 1.8, drag: 0.3 }); }
    drill.rotation.y += dt * (1.5 + drillFast * 22); drill.position.y = 2.5 + Math.sin(t * 0.8) * 0.28;
    spun4 = (spun4 + dt * (0.16 + drillFast * 0.6)) % 1;
    for (let i = 0; i < LUMPS; i++) { const f = (i / LUMPS + spun4) % 1; lumps.setMatrixAt(i, m4.compose(wp.lerpVectors(belt0, belt1, f), q4.setFromAxisAngle(UP, i * 1.7), wq.setScalar(Math.max(0.6 + (i % 3) * 0.25, 0.1) * smoothstep(0, 0.08, f)))); } lumps.instanceMatrix.needsUpdate = true;
    if (!sched.has('dish')) dish.rotation.y = DISH_REST[0];
    SATS.forEach((o) => { o.a += o.v * dt; }); setSats();

    // crew
    const k = jetFast, e = k ? smoothstep(0, 0.1, k) * (1 - smoothstep(0.9, 1, k)) : 0, a = JET.a - smoothstep(0, 1, k) * TAU;
    jet.position.set(PAD.x + Math.cos(a) * JET.R, JET.y + Math.sin(t * 1.3) * 0.35 + Math.sin(k * Math.PI) ** 2 * 4.6, PAD.z + Math.sin(a) * JET.R + Math.sin(t * 0.7) * 0.3 * (1 - e));
    const idle = -0.35 + Math.sin(t * 0.5) * 0.4, dy = Math.atan2(Math.sin(a), -Math.cos(a)) + Math.PI / 2; jet.rotation.set(0.12 + 0.75 * e, idle + Math.atan2(Math.sin(dy - idle), Math.cos(dy - idle)) * e, Math.sin(t * 0.9) * 0.08);
    jetFlame.scale.set(1, 0.7 + Math.random() * 0.5 + e * 1.3, 1);
    const w = marshalBusy ? 1 : armWave, s2 = Math.sin(t * lerp(1.6, 7, w > 0.5 ? 1 : 0)); marshalArms[0].rotation.z = -2.15 + s2 * lerp(0.12, 0.55, w); marshalArms[1].rotation.z = 2.15 - s2 * lerp(0.12, 0.55, w);
    if (!sched.has('astro')) astroArm.rotation.z = 0.35 + Math.max(0, Math.sin(t * 0.45) - 0.55) * (4.4 + Math.sin(t * 8) * 0.8); // now and then, a wave to whoever is watching

    if (!hot && (ventIn -= dt) <= 0) { ventIn = 0.35; emit(1, PAD.x - 1.2, 1.6 + Math.random() * 3.4, PAD.z + 0.6, { color: look === 'night' ? ['#b8c8f0', '#90a4d8'] : ['#ffffff', '#e4ecf8'], speed: 0.8, up: -0.4, size: 0.18, life: 1.5, g: 0.1, drag: 0.8, jitter: 0.2 }); }
    if ((dustIn -= dt) <= 0) { dustIn = 0.5; const g = RIG.position; emit(1, g.x + (Math.random() - 0.5), 0.3, g.z + (Math.random() - 0.5), { color: DUST[look], speed: 0.9, up: 1, size: 0.12, life: 1.2, g: 0.7 }); }
    fx.step(dt); stepTrail(dt); stepSmoke(dt);
  }
  setSats(); lightCities();

  return {
    group, presets: PRESETS,
    camera: { pos: [1.2, 9.4, 30], target: [0.2, 5.3, 0], minDistance: 12, maxDistance: 48, maxPolarAngle: Math.PI / 2 - 0.06 },
    fog: { near: 95, far: 480, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['sp_air', 'sp_dream'],
    joins: ['rocket', 'habitat', 'rover', 'dish', 'solar', 'flag', 'astronaut', 'earth', 'alien0', 'alien1', 'sun', 'regolith',
      'sp_greenhouse', 'sp_observatory', 'sp_lab', 'sp_lander', 'sp_drill', 'sp_tanks', 'sp_golf', 'sp_jetpack', 'sp_marshal', 'sp_light', 'sp_satellite', 'sp_meteor'],

    onLighting(cur) {
      const { gain, lamp, sky, eX, eY, eZ, eGain } = cur.nums;
      L.lamp = lamp; L.window.copy(cur.colors.window);
      groundMat.color.copy(cur.colors.ground);
      propMat.color.copy(cur.colors.warm).multiplyScalar(gain); signMat.color.copy(propMat.color); satMat.color.setScalar(gain); smokeMat.color.setScalar(Math.min(gain, 1.35));
      plantMat.color.copy(propMat.color).multiplyScalar(1 + lamp * 1.5); // grow lights
      glassMat.opacity = 0.2 + lamp * 0.05; stars.material.opacity = sky;
      eSun.set(eX, eY, eZ).normalize(); earthMat.color.setScalar(eGain);
    },
    onTime(name) { look = name; audio.setBeds(name === 'day' ? ['sp_air'] : ['sp_air', 'sp_dream']); },
    busy: () => sched.busy(),
    reset() { quiet = true; sched.update(1000); quiet = false; }, // run every animation to its end state
    tap, update,

    // for tests
    debug: { items, sched, rocket, rover, dish, solar, door, obs, plants, ascent, astro, astroArm, golfer, club, ball, jet, drill, aliens, arms, flight, trail, T, still: [rocket, dish, ...solar, door, obs, plants, ascent, astro, golfer, club, ball, ...arms, ...aliens, group] },

    dispose() {
      sched.active.clear(); audio.setBeds([]);
      fx.dispose(); lumps.dispose(); wheels.dispose(); smoke.dispose();
      disposeObject(group); // every material here is this scene's own
      for (const m of [groundMat, propMat, plantMat, winMat, glassMat, redMat, ...chaseMats, proxyMat, earthMat, satMat, signMat, poolMat, beamMat, haloMat, headMat]) m.dispose();
      dot.dispose(); airTex.dispose(); signTex.dispose();
    },
  };
}
