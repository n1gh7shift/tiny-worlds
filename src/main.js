import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createBall, BALL_R } from './ball.js';
import { createAudio } from './audio.js';
import { createSurprises } from './surprises.js';
import { timeOfDay, timeText, dateText } from './daytime.js';
import { createPlane } from './plane.js';
import { press as sendPress, sendVolume } from './joins.js';
import { initCrestron } from './crestron.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// Panels have no devtools: put any error on screen.
function showError(msg) {
  const el = $('error');
  el.textContent = msg;
  el.style.display = 'block';
}
window.addEventListener('error', (e) => showError('Error: ' + e.message));

// ---------------------------------------------------------------- helpers
const C = (hex) => new THREE.Color(hex);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
function hash(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

// Island height field (metres; water level = 0).
function heightAt(x, z) {
  const r = Math.hypot(x, z);
  const a = Math.atan2(z, x);
  const R = 15 + 2.5 * Math.sin(a * 2 + 0.5) + 1.5 * Math.sin(a * 3 + 1.7);
  const t = smoothstep(3.5, R, r);
  let h = lerp(1.6, -1.0, t);
  h += (vnoise(x * 0.25, z * 0.25) - 0.5) * 0.3 * (1 - t);
  h += (vnoise(x * 0.12 + 10, z * 0.12) - 0.5) * 0.5 * (1 - t);
  if (r > R) h -= (r - R) * 0.06;
  return Math.max(h, -1.6);
}

// Waves: keep JS and GLSL versions identical (boat bobs on the JS one).
const WAVE_GLSL = `
float waveH(vec2 p, float t) {
  return 0.16 * sin(dot(p, vec2(0.32, 0.12)) + t * 1.1)
       + 0.11 * sin(dot(p, vec2(-0.18, 0.41)) + t * 1.45 + 1.3)
       + 0.05 * sin(dot(p, vec2(0.7, 0.55)) + t * 2.3 + 0.4);
}`;
const waveH = (x, z, t) =>
  0.16 * Math.sin(x * 0.32 + z * 0.12 + t * 1.1) +
  0.11 * Math.sin(x * -0.18 + z * 0.41 + t * 1.45 + 1.3) +
  0.05 * Math.sin(x * 0.7 + z * 0.55 + t * 2.3 + 0.4);

// Non-indexed geometry, no UVs, optional single colour.
function prep(geom, color) {
  const g = geom.index ? geom.toNonIndexed() : geom;
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (color) paint(g, () => color);
  return g;
}
// Colour each triangle: fn(centroid, faceIndex) -> THREE.Color
function paint(g, fn) {
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    c.set(
      (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3,
      (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3,
      (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3,
    );
    const color = fn(c, i / 3);
    for (let k = 0; k < 3; k++) {
      col[(i + k) * 3] = color.r;
      col[(i + k) * 3 + 1] = color.g;
      col[(i + k) * 3 + 2] = color.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const jitter = (color, amt = 0.05) => color.clone().multiplyScalar(1 + (rand() - 0.5) * 2 * amt);

const flatMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const flatMat2 = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
const cloudMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false });
function mesh(geom, mat = flatMat, cast = true, receive = false) {
  const m = new THREE.Mesh(geom, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

// ---------------------------------------------------------------- scene parts
function makeIsland() {
  const g = new THREE.PlaneGeometry(52, 52, 64, 64);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
  const ng = prep(g);
  const dry = C('#efd9a6'), mid = C('#e4c98f'), wet = C('#c9a46a'), deep = C('#a98c58');
  const grass = C('#9fb25c');
  paint(ng, (c) => {
    const h = c.y;
    let col;
    if (h < -0.05) col = deep.clone().lerp(C('#7d6a48'), smoothstep(-0.05, -1.4, h));
    else if (h < 0.28) col = wet;
    else if (h < 0.9) col = mid;
    else col = dry;
    if (h > 1.45 && vnoise(c.x * 0.4, c.z * 0.4) > 0.55) col = grass;
    return jitter(col, 0.035);
  });
  ng.computeVertexNormals();
  return mesh(ng, flatMat, false, true);
}

// Island height baked to a small texture, so the water shader needs one lookup per pixel.
const HMAP_SIZE = 52;
function makeHeightMap() {
  const N = 128, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const h = heightAt(((i + 0.5) / N - 0.5) * HMAP_SIZE, ((j + 0.5) / N - 0.5) * HMAP_SIZE);
    data[(j * N + i) * 4] = Math.round(Math.min(Math.max((h + 1.6) / 4, 0), 1) * 255);
  }
  const t = new THREE.DataTexture(data, N, N);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

function makeWater(uTime) {
  // One sheet out to the horizon, with the grid packed tightly around the island.
  const g = new THREE.PlaneGeometry(2, 2, 128, 128);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const grade = (u) => Math.sign(u) * Math.pow(Math.abs(u), 2.5) * 600;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, grade(p.getX(i)), 0, grade(p.getZ(i)));
  const mat = new THREE.MeshLambertMaterial({ color: '#169fb5', flatShading: true, transparent: true });
  const uHeight = { value: makeHeightMap() };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.uniforms.uHeight = uHeight;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying float vWaveH;\nvarying vec2 vXZ;\n${WAVE_GLSL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wPos = modelMatrix * vec4(transformed, 1.0);
        float wh = waveH(wPos.xz, uTime) * (1.0 - smoothstep(60.0, 180.0, length(wPos.xz)));
        transformed.y += wh;
        vWaveH = wh;
        vXZ = wPos.xz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vWaveH;\nvarying vec2 vXZ;\nuniform sampler2D uHeight;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= 1.0 + vWaveH * 0.6;
        float h = texture2D(uHeight, vXZ / ${HMAP_SIZE.toFixed(1)} + 0.5).r * 4.0 - 1.6;
        float shallow = 1.0 - smoothstep(0.0, 0.95, -h);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.5 + 0.04, shallow);
        diffuseColor.a = mix(1.0, 0.6, shallow);
        float foam = 1.0 - smoothstep(0.16, 0.3, vWaveH - h);
        diffuseColor = mix(diffuseColor, vec4(0.95, 0.98, 1.0, 0.9), foam * 0.8);`);
    // The sea takes no shadows. Leaving three's shadow code in turned it white on the TSW-1060 (Mali-450).
    sh.vertexShader = '#undef USE_SHADOWMAP\n' + sh.vertexShader;
    sh.fragmentShader = '#undef USE_SHADOWMAP\n' + sh.fragmentShader;
  };
  mat.customProgramCacheKey = () => 'beach-water';
  const m = new THREE.Mesh(g, mat);
  return m;
}

function frondGeometry(L, color) {
  const S = 12;
  const pt = (i, side) => {
    const s = i / S;
    const serr = i % 2 ? 0.55 : 1; // zig-zag edge = leaflets
    const w = 0.55 * Math.pow(Math.sin(Math.PI * s), 0.6) * serr;
    const y = (0.9 * s - 1.9 * s * s) * (L / 2.6);
    return [s * L, y - Math.abs(side) * w * 0.35, side * w];
  };
  const pos = [];
  for (let i = 0; i < S; i++) {
    const c0 = pt(i, 0), c1 = pt(i + 1, 0);
    const l0 = pt(i, -1), l1 = pt(i + 1, -1), r0 = pt(i, 1), r1 = pt(i + 1, 1);
    pos.push(...c0, ...l0, ...l1, ...c0, ...l1, ...c1, ...c0, ...c1, ...r1, ...c0, ...r1, ...r0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return paint(g, () => jitter(color, 0.08));
}

function makePalm(height, lean, phase) {
  const group = new THREE.Group();
  const N = 9, pts = [];
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    pts.push(new THREE.Vector3(lean * s * s * height * 0.35, s * height, 0));
  }
  const up = new THREE.Vector3(0, 1, 0);
  const parts = [];
  for (let i = 0; i < N; i++) {
    const a = pts[i], b = pts[i + 1];
    const dir = b.clone().sub(a);
    const len = dir.length();
    dir.normalize();
    const rB = lerp(0.3, 0.16, i / N), rT = lerp(0.3, 0.16, (i + 1) / N);
    const g = prep(new THREE.CylinderGeometry(rT * 0.9, rB, len * 1.06, 7), i % 2 ? C('#8a6a45') : C('#a3805a'));
    g.applyMatrix4(new THREE.Matrix4().compose(
      a.clone().add(b).multiplyScalar(0.5),
      new THREE.Quaternion().setFromUnitVectors(up, dir),
      new THREE.Vector3(1, 1, 1)));
    parts.push(g);
  }
  group.add(mesh(mergeGeometries(parts)));

  const crown = new THREE.Group();
  crown.position.copy(pts[N]);
  const fronds = [];
  const count = 9;
  for (let i = 0; i < count; i++) {
    const g = frondGeometry(2.6 + rand() * 0.9, i % 2 ? C('#3d8c36') : C('#53a646'));
    g.rotateZ(-0.1 + rand() * 0.35);
    g.rotateY((i / count) * Math.PI * 2 + rand() * 0.3);
    fronds.push(g);
  }
  crown.add(mesh(mergeGeometries(fronds), flatMat2));
  const nuts = [];
  for (let i = 0; i < 3; i++) {
    const g = prep(new THREE.IcosahedronGeometry(0.17, 0), C('#5a3d22'));
    const a = (i / 3) * Math.PI * 2;
    g.translate(Math.cos(a) * 0.2, -0.18, Math.sin(a) * 0.2);
    nuts.push(g);
  }
  crown.add(mesh(mergeGeometries(nuts)));
  group.add(crown);
  group.userData = { crown, phase };
  return group;
}

function makeUmbrella() {
  const pole = prep(new THREE.CylinderGeometry(0.045, 0.045, 2.9, 6), C('#e9e6df'));
  pole.translate(0, 1.15, 0);
  const canopy = prep(new THREE.ConeGeometry(1.9, 0.65, 12, 1, true));
  canopy.translate(0, -0.325, 0); // tip at the origin, so it can fold shut
  paint(canopy, (c) => {
    const band = Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / (Math.PI * 2)) * 12);
    return band % 2 ? C('#e8433a') : C('#f7f3ea');
  });
  const top = prep(new THREE.SphereGeometry(0.09, 6, 4), C('#e8433a'));
  top.translate(0, 2.8, 0);
  const g = new THREE.Group();
  const canopyMesh = mesh(canopy, flatMat2);
  canopyMesh.position.y = 2.775;
  g.add(mesh(mergeGeometries([pole, top])), canopyMesh);
  g.userData.canopy = canopyMesh;
  g.rotation.z = 0.14;
  return g;
}

function makeTowel(x, z, rot) {
  const g = prep(new THREE.PlaneGeometry(1.1, 2.1, 4, 7));
  g.rotateX(-Math.PI / 2);
  const cols = [C('#2b7bd6'), C('#fbfbf7'), C('#f2b134')];
  paint(g, (c) => cols[Math.floor((c.z + 1.05) / 0.3) % 3]);
  g.rotateY(rot);
  const p = g.attributes.position, y0 = heightAt(x, z);
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(x + p.getX(i), z + p.getZ(i)) + 0.04 - y0);
  g.computeVertexNormals();
  const m = mesh(g, flatMat2, true, true);
  m.position.set(x, y0, z);
  m.userData.rot = rot;
  return m;
}

function makeBall() {
  const g = prep(new THREE.SphereGeometry(0.38, 16, 10));
  const cols = ['#e53935', '#fafafa', '#1e63d6', '#fbc02d', '#fafafa', '#2e9d4a'].map(C);
  paint(g, (c) => {
    if (Math.abs(c.y) > 0.33) return cols[1];
    return cols[Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / (Math.PI * 2)) * 6) % 6];
  });
  return mesh(g);
}

function makeSandcastle() {
  const sand = C('#d6b679');
  const parts = [];
  const add = (g, x, y, z, col = sand) => {
    const pg = prep(g, jitter(col, 0.04));
    pg.translate(x, y, z);
    parts.push(pg);
  };
  add(new THREE.BoxGeometry(1.7, 0.4, 1.7), 0, 0.0, 0);
  add(new THREE.BoxGeometry(0.75, 1.0, 0.75), 0, 0.7, 0);
  for (const [x, z] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
    add(new THREE.CylinderGeometry(0.22, 0.27, 0.85, 8), x, 0.62, z);
    add(new THREE.ConeGeometry(0.27, 0.35, 8), x, 1.22, z);
  }
  add(new THREE.CylinderGeometry(0.015, 0.015, 0.7, 4), 0, 1.55, 0, C('#6b4b2a'));
  const flag = new THREE.BufferGeometry();
  flag.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.9, 0, 0, 1.65, 0, 0.38, 1.78, 0], 3));
  flag.computeVertexNormals();
  parts.push(paint(flag, () => C('#e53935')));
  return mesh(mergeGeometries(parts), flatMat2, true, true);
}

function makeRock(size) {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 0.75 + 0.5 * hash(Math.round(x * 100), Math.round(y * 100) + Math.round(z * 100) * 7);
    p.setXYZ(i, x * k, y * k * 0.7, z * k);
  }
  const ng = prep(g);
  ng.scale(size, size, size);
  ng.computeVertexNormals();
  const grey = C('#8c8a85');
  paint(ng, () => jitter(grey, 0.12));
  return mesh(ng, flatMat, true, true);
}

function makeCloud() {
  const parts = [];
  const n = 4 + Math.floor(rand() * 3);
  for (let i = 0; i < n; i++) {
    const r = 2.2 + rand() * 2.2;
    const g = prep(new THREE.IcosahedronGeometry(r, 1), C('#ffffff'));
    g.translate((i - n / 2) * 2.6 + rand(), rand() * 1.2, (rand() - 0.5) * 3);
    parts.push(g);
  }
  const g = mergeGeometries(parts);
  g.scale(1, 0.55, 1);
  return mesh(g, cloudMat, false, false);
}

function makeBoat() {
  const hull = new THREE.BoxGeometry(2.8, 0.6, 1.1, 2, 1, 1);
  const p = hull.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (x > 1) { z *= 0.08; y += 0.12; }
    if (y < 0) z *= 0.55;
    p.setXYZ(i, x, y, z);
  }
  const hg = prep(hull);
  paint(hg, (c) => (c.y > 0.05 ? C('#f4f1ea') : C('#24406b')));
  hg.translate(0, 0.2, 0);
  const mast = prep(new THREE.CylinderGeometry(0.04, 0.05, 3.4, 5), C('#d9d4c8'));
  mast.translate(-0.15, 2.1, 0);
  const sail = new THREE.BufferGeometry();
  sail.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.2, 3.6, 0, -0.2, 0.75, 0, -1.4, 0.8, 0, // main
    -0.08, 3.5, 0, 1.3, 0.6, 0, -0.08, 0.8, 0, // jib
  ], 3));
  sail.computeVertexNormals();
  paint(sail, (c, i) => (i === 0 ? C('#fffdf6') : C('#f0b43c')));
  const g = new THREE.Group();
  g.add(mesh(mergeGeometries([hg, mast, sail]), flatMat2));
  return g;
}

function makeStars() {
  const pos = [];
  for (let i = 0; i < 600; i++) {
    const y = 0.05 + rand() * 0.95;
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    pos.push(Math.cos(a) * r * 450, y * 450, Math.sin(a) * r * 450);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color: '#ffffff', size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  return new THREE.Points(g, mat);
}

function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: C('#2f7fd1') }, uHorizon: { value: C('#bfe2f2') },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: C('#ffffff') },
      uGlow: { value: 0.3 },
    },
    vertexShader: `varying vec3 vDir;
      void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uGlow;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = mix(uHorizon, uTop, pow(max(d.y, 0.0), 0.55));
        float s = max(dot(d, uSunDir), 0.0);
        col += uSunColor * uGlow * (pow(s, 6.0) * 0.35 + pow(s, 60.0) * 0.6);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(500, 32, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), mat);
}

// ---------------------------------------------------------------- lighting presets
const PRESETS = {
  day: { top: '#2f7fd1', horizon: '#bfe2f2', el: 52, az: 35, sun: '#fff1dc', sunI: 2.6, disc: '#fff6d0',
    hemiSky: '#d6ecff', hemiGround: '#e3c995', hemiI: 1.1, water: '#169fb5', stars: 0, glow: 0.35 },
  sunset: { top: '#283a72', horizon: '#ff9259', el: 14, discEl: 5, az: -122, sun: '#ffb87a', sunI: 2.4, disc: '#ffd27a',
    hemiSky: '#ffbf9a', hemiGround: '#6a4a3c', hemiI: 1.3, water: '#4f83a8', stars: 0.15, glow: 1.0 },
  night: { top: '#03081c', horizon: '#14244a', el: 38, discEl: 8, az: -150, sun: '#9fb6ff', sunI: 1.1, disc: '#e6ecff',
    hemiSky: '#3a4a7a', hemiGround: '#1a1a2a', hemiI: 1.3, water: '#12405f', stars: 1, glow: 0.15 },
};
const COLOR_KEYS = ['top', 'horizon', 'sun', 'disc', 'hemiSky', 'hemiGround', 'water'];
const NUM_KEYS = ['sunI', 'hemiI', 'stars', 'glow'];
function resolvePreset(p) {
  const o = {};
  for (const k of COLOR_KEYS) o[k] = C(p[k]);
  for (const k of NUM_KEYS) o[k] = p[k];
  const el = THREE.MathUtils.degToRad(p.el), az = THREE.MathUtils.degToRad(p.az);
  const discEl = THREE.MathUtils.degToRad(p.discEl === undefined ? p.el : p.discEl);
  o.dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  o.discDir = new THREE.Vector3(Math.cos(discEl) * Math.cos(az), Math.sin(discEl), Math.cos(discEl) * Math.sin(az));
  return o;
}

// ---------------------------------------------------------------- app
function init() {
  const canvas = $('scene');
  let renderer;
  if (params.has('webgl1')) {
    // Test the WebGL 1 path the way an older panel browser would run it.
    const context = canvas.getContext('webgl', { antialias: true });
    if (!context) throw new Error('WebGL 1 is not available');
    renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true });
  } else {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  }
  // Start low and let adaptResolution() find what the GPU can sustain.
  const maxRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  let ratio = Math.min(maxRatio, 1);
  let ceiling = maxRatio;
  renderer.setPixelRatio(ratio);
  function adaptResolution(rate) {
    let next = ratio;
    if (rate < 27) { ceiling = ratio * 0.95; next = Math.max(ratio * 0.85, 0.6); }
    else if (rate > 50) next = Math.min(ratio * 1.12, ceiling);
    if (Math.abs(next - ratio) < 0.02) return;
    ratio = next;
    renderer.setPixelRatio(ratio);
  }
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const glVersion = renderer.capabilities.isWebGL2 ? 'WebGL 2' : 'WebGL 1';

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#bfe2f2', 70, 480);

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 1200);
  const HOME_POS = new THREE.Vector3(20, 8.5, 20);
  const HOME_TARGET = new THREE.Vector3(0, 2.4, 0);
  camera.position.copy(HOME_POS);

  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(HOME_TARGET);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = 10;
  controls.maxDistance = 70;
  controls.maxPolarAngle = Math.PI / 2 - 0.06;
  controls.rotateSpeed = 0.7;
  controls.autoRotateSpeed = 0.6;
  controls.update();

  // Sky, sun, stars
  const sky = makeSky();
  scene.add(sky);
  const stars = makeStars();
  scene.add(stars);
  const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(12, 16, 8), new THREE.MeshBasicMaterial({ color: '#fff6d0', fog: false }));
  scene.add(sunDisc);

  // Lights
  const hemi = new THREE.HemisphereLight('#d6ecff', '#e3c995', 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1dc', 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 120 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  // Ground and water
  const island = makeIsland();
  scene.add(island);
  const uTime = { value: 0 };
  const water = makeWater(uTime);
  scene.add(water);

  // Props
  const place = (obj, x, z, yOff = 0) => {
    obj.position.set(x, heightAt(x, z) + yOff, z);
    scene.add(obj);
    return obj;
  };
  const palms = [];
  const obstacles = []; // things the ball bumps into
  for (const [x, z, h, lean] of [[-4.5, 3.2, 6.2, 1], [-6.2, -1.8, 5.4, 1.2], [3.2, 5.4, 6.6, 0.9], [5.6, -4.2, 5.2, 1.3]]) {
    const palm = makePalm(h, lean, rand() * 6);
    palm.rotation.y = -Math.atan2(z, x); // lean away from the island centre
    place(palm, x, z, -0.1);
    palms.push(palm);
    const y0 = palm.position.y, a = Math.atan2(z, x);
    const bend = (k) => { const d = lean * k * k * h * 0.35; return [Math.cos(a) * d, Math.sin(a) * d]; };
    obstacles.push({ x, z, y0, y1: y0 + h, r: 0.25, bend });
  }
  const umb = place(makeUmbrella(), 0.6, -0.6, -0.25);
  umb.rotation.y = 0.6;
  const towel = makeTowel(1.8, -1.1, 0.35);
  scene.add(towel);
  const rocks = [];
  const poleY = heightAt(0.6, -0.6);
  obstacles.push({ x: 0.6, z: -0.6, y0: poleY, y1: poleY + 2.3, r: 0.06 });
  const castle = place(makeSandcastle(), 8.2, 3.0, 0.1);
  castle.rotation.y = -0.4;
  const castleObstacle = { x: 8.2, z: 3.0, y0: castle.position.y, y1: castle.position.y + 1.2, r: 1.05 };
  obstacles.push(castleObstacle);
  for (const [a, s] of [[-0.55, 1.3], [-0.38, 0.7], [1.15, 0.9], [1.3, 0.5], [2.5, 1.1], [3.4, 1.5], [4.6, 1.0]]) {
    let d = 5;
    while (heightAt(Math.cos(a) * d, Math.sin(a) * d) > -0.1) d += 0.1;
    const r = place(makeRock(s), Math.cos(a) * d, Math.sin(a) * d, s * 0.2);
    r.rotation.y = rand() * Math.PI;
    rocks.push({ obj: r, a, s });
    obstacles.push({ x: r.position.x, z: r.position.z, y0: r.position.y - s * 0.6, y1: r.position.y + s * 0.4, r: s * 0.85 });
  }

  const audio = createAudio(camera);
  const ballMesh = makeBall();
  ballMesh.scale.setScalar(BALL_R / 0.38);
  scene.add(ballMesh);
  const ball = createBall({ heightAt, waveH, obstacles, x: -1.4, z: 1.6,
    onHit: (what, speed) => audio.play(what === 'water' ? 'splash' : 'bounce', ball.state, Math.min(speed / 6, 1), what === 'thing' ? 1.2 : 1) });
  const spinAxis = new THREE.Vector3(), spinQ = new THREE.Quaternion();
  function moveBall(dt, t) {
    ball.update(dt, t);
    const b = ball.state;
    ballMesh.position.set(b.x, b.y, b.z);
    const speed = Math.hypot(b.vx, b.vz);
    if (b.moving && speed > 0.01) { // roll about the axis across the direction of travel
      spinAxis.set(b.vz / speed, 0, -b.vx / speed);
      ballMesh.quaternion.premultiply(spinQ.setFromAxisAngle(spinAxis, (speed * dt) / BALL_R * (b.floating ? 0.3 : 1)));
    }
  }

  const clouds = new THREE.Group();
  for (let i = 0; i < 9; i++) {
    const c = makeCloud();
    const a = (i / 9) * Math.PI * 2 + rand() * 0.4;
    const r = 120 + rand() * 50;
    c.position.set(Math.cos(a) * r, 22 + rand() * 14, Math.sin(a) * r);
    c.rotation.y = -a + Math.PI / 2;
    clouds.add(c);
  }
  scene.add(clouds);

  const boat = makeBoat();
  scene.add(boat);

  // ---------------------------------------------------------- time of day
  let scheduled = timeOfDay(new Date()); // what the clock says; a button can differ until this next changes
  const cur = resolvePreset(PRESETS[scheduled]);
  let target = resolvePreset(PRESETS[scheduled]);
  function applyLighting() {
    sky.material.uniforms.uTop.value.copy(cur.top);
    sky.material.uniforms.uHorizon.value.copy(cur.horizon);
    sky.material.uniforms.uSunDir.value.copy(cur.discDir);
    sky.material.uniforms.uSunColor.value.copy(cur.sun);
    sky.material.uniforms.uGlow.value = cur.glow;
    scene.fog.color.copy(cur.horizon);
    sun.color.copy(cur.sun);
    sun.intensity = cur.sunI;
    sun.position.copy(cur.dir).multiplyScalar(50);
    sunDisc.position.copy(cur.discDir).multiplyScalar(440);
    sunDisc.material.color.copy(cur.disc);
    hemi.color.copy(cur.hemiSky);
    hemi.groundColor.copy(cur.hemiGround);
    hemi.intensity = cur.hemiI;
    water.material.color.copy(cur.water);
    stars.material.opacity = cur.stars;
    stars.visible = cur.stars > 0.01;
  }
  function stepLighting(dt) {
    const k = 1 - Math.exp(-dt * 2.2);
    for (const key of COLOR_KEYS) cur[key].lerp(target[key], k);
    for (const key of NUM_KEYS) cur[key] = lerp(cur[key], target[key], k);
    cur.dir.lerp(target.dir, k).normalize();
    cur.discDir.lerp(target.discDir, k).normalize();
    applyLighting();
  }
  applyLighting();

  // ---------------------------------------------------------- UI
  let autoSpin = true;
  let lastTouch = -1e9;
  let tween = null;
  const hint = $('hint');
  controls.addEventListener('start', () => {
    controls.autoRotate = false;
    lastTouch = performance.now();
    tween = null;
    hint.classList.add('hidden');
  });
  controls.addEventListener('end', () => { lastTouch = performance.now(); });

  // Tap the ball to kick it away; swipe across it to send it the way you swiped.
  const proj = new THREE.Vector3(), fwd = new THREE.Vector3();
  let grab = null;
  function ballOnScreen() {
    proj.copy(ballMesh.position).project(camera);
    const dist = camera.position.distanceTo(ballMesh.position);
    const r = (BALL_R / dist / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * (window.innerHeight / 2);
    return { x: ((proj.x + 1) / 2) * window.innerWidth, y: ((1 - proj.y) / 2) * window.innerHeight, r, ahead: proj.z < 1 };
  }
  function kickBall(right, away, speed, lift, how) {
    sendPress('ball:' + how);
    camera.getWorldDirection(fwd).setY(0).normalize();
    const l = Math.hypot(right, away) || 1;
    const a = (away / l) * speed, r = (right / l) * speed;
    ball.kick(fwd.x * a - fwd.z * r, lift, fwd.z * a + fwd.x * r);
    audio.play('kick', ball.state, Math.min(0.6 + speed / 20, 1));
    grab = null;
    lastTouch = performance.now();
    hint.classList.add('hidden');
  }
  // Capture phase on window: a touch on the ball must not also start a camera drag.
  window.addEventListener('pointerdown', (e) => {
    if (e.target !== canvas || !e.isPrimary) return;
    const p = ballOnScreen();
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.ahead || Math.hypot(dx, dy) > Math.max(p.r * 1.3, 44)) return; // finger-sized target
    // Squarely on something else, or on something in front of the ball: let that react instead.
    const other = surprises.under(e.clientX, e.clientY);
    if (other && (Math.hypot(dx, dy) > p.r * 1.15 || other.distance < camera.position.distanceTo(ballMesh.position) - BALL_R)) return;
    e.stopPropagation();
    controls.autoRotate = false;
    lastTouch = performance.now();
    grab = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), side: dx / Math.max(p.r, 22) };
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (!grab || e.pointerId !== grab.id) return;
    const dx = e.clientX - grab.x, dy = e.clientY - grab.y, d = Math.hypot(dx, dy);
    if (d < 40) return;
    const pace = d / Math.max(performance.now() - grab.at, 16); // px per ms
    const speed = Math.min(Math.max(pace * 6, 3.5), 9);
    kickBall(dx, -dy, speed, speed * 0.45, 'swipe');
  }, true);
  window.addEventListener('pointerup', (e) => {
    if (!grab || e.pointerId !== grab.id) return;
    // Hit it on one side and it goes off to the other.
    kickBall(-Math.min(Math.max(grab.side, -1), 1) * 0.8, 1, 3, 4.2, 'tap');
  }, true);
  window.addEventListener('pointercancel', () => { grab = null; }, true);

  const timeButtons = document.querySelectorAll('[data-time]');
  function setTime(name) {
    target = resolvePreset(PRESETS[name]);
    audio.setTime(name);
    timeButtons.forEach((b) => b.classList.toggle('on', b.dataset.time === name));
  }
  timeButtons.forEach((b) => b.addEventListener('click', () => { sendPress('btn:' + b.dataset.time); setTime(b.dataset.time); }));

  setTime(scheduled);
  function tickClock() {
    const d = new Date(), due = timeOfDay(d);
    $('time').textContent = timeText(d);
    $('date').textContent = dateText(d);
    if (due !== scheduled) { scheduled = due; setTime(due); }
    // Pixel shift: once a minute everything that never moves drifts a few pixels, over a 63-minute round trip
    const m = Math.floor(d.getTime() / 60000), hud = $('hud').style;
    hud.setProperty('--sx', (8 * Math.sin((m * 2 * Math.PI) / 9)).toFixed(1) + 'px');
    hud.setProperty('--sy', (8 * Math.sin((m * 2 * Math.PI) / 7)).toFixed(1) + 'px');
  }
  tickClock();
  setInterval(tickClock, 1000);
  const plane = createPlane({
    canvas: $('plane'), hit: $('planeHit'),
    text: () => { const d = new Date(); return [timeText(d), dateText(d)]; },
    look: () => document.querySelector('[data-time].on').dataset.time,
    onFly: () => audio.play('plane', null),
    onCatch: () => { sendPress('plane'); audio.play('loop', null); },
  });
  if (PLANE_CHECK) { $('stats').classList.add('open'); setInterval(() => { if (plane.state().x > 450 && plane.state().x < 850 && !plane.state().loops) plane.loop(); }, 200); }

  $('btnInfo').addEventListener('click', () => { sendPress('btn:info'); $('stats').classList.toggle('open'); });

  // Bottom menu: swipe up from the bottom edge (or tap the arrow). Swipe down, touch elsewhere or 8 s closes it.
  const menu = $('menu');
  let menuTimer = 0, swipe = null;
  function openMenu(open) {
    if (open && !menu.classList.contains('open')) sendPress('menu:open');
    menu.classList.toggle('open', open);
    clearTimeout(menuTimer);
    if (open) menuTimer = setTimeout(openMenu, 8000, false);
  }
  window.addEventListener('pointerdown', (e) => {
    if (!menu.contains(e.target)) { openMenu(false); return; }
    if (menu.classList.contains('open')) openMenu(true); // still in use
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, handle: $('handle').contains(e.target) };
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const up = swipe.y - e.clientY;
    if (Math.abs(up) < 30 || Math.abs(up) < Math.abs(e.clientX - swipe.x)) return;
    swipe = null;
    openMenu(up > 0);
  }, true);
  window.addEventListener('pointerup', (e) => {
    if (swipe && e.pointerId === swipe.id && swipe.handle && Math.abs(e.clientX - window.innerWidth / 2) < 100
      && Math.hypot(e.clientX - swipe.x, e.clientY - swipe.y) < 14) openMenu(!menu.classList.contains('open'));
    swipe = null;
  }, true);
  window.addEventListener('pointercancel', () => { swipe = null; }, true);

  // Everything else reacts to a tap: a short press that does not turn into a drag or a pinch.
  const surprises = createSurprises({
    scene, camera, C, prep, paint, mesh, flatMat, flatMat2, heightAt, waveH, createBall, obstacles, ball,
    palms, boat, towel, castle, castleObstacle, umbrella: umb, rocks, clouds: clouds.children.slice(), sunDisc, island, sfx: audio.play,
    cycleTime: () => {
      const order = ['day', 'sunset', 'night'];
      const on = [...timeButtons].find((b) => b.classList.contains('on')).dataset.time;
      audio.play('chime', null);
      setTime(order[(order.indexOf(on) + 1) % 3]);
    },
  });
  renderer.compile(scene, camera); // hidden actors too, so the first tap does not stutter
  let press = null;
  canvas.addEventListener('pointerdown', (e) => { press = e.isPrimary ? { x: e.clientX, y: e.clientY, at: performance.now() } : null; });
  canvas.addEventListener('pointerup', (e) => {
    if (press && e.isPrimary && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 14 && performance.now() - press.at < 500) sendPress(surprises.tap(e.clientX, e.clientY));
    press = null;
  });

  const btnSpin = $('btnSpin');
  btnSpin.addEventListener('click', () => {
    sendPress('btn:spin');
    autoSpin = !autoSpin;
    btnSpin.classList.toggle('on', autoSpin);
    if (!autoSpin) controls.autoRotate = false;
    lastTouch = -1e9;
  });
  const btnShadow = $('btnShadow');
  btnShadow.addEventListener('click', () => {
    sendPress('btn:shadows');
    sun.castShadow = !sun.castShadow;
    btnShadow.classList.toggle('on', sun.castShadow);
  });
  // Sound drawer: icon opens it; it closes on the icon, on a touch elsewhere, or after 6 s.
  const drawer = $('sound'), slider = $('volume'), btnMute = $('btnMute');
  let volume = 10, muted = false, closing = 0;
  try { ({ volume, muted } = { volume, muted, ...JSON.parse(localStorage.getItem('beach-volume')) }); } catch (e) { /* storage not available */ }
  function openDrawer(open) {
    drawer.classList.toggle('open', open);
    $('btnSound').setAttribute('aria-expanded', open);
    clearTimeout(closing);
    if (open) closing = setTimeout(openDrawer, 6000, false);
  }
  function setSound(v, m) {
    volume = v; muted = m;
    const off = muted || volume === 0;
    slider.value = volume;
    slider.style.setProperty('--v', volume + '%');
    $('volumeText').textContent = volume + '%';
    btnMute.textContent = muted ? 'Unmute' : 'Mute';
    btnMute.classList.toggle('on', muted);
    drawer.classList.toggle('muted', off);
    drawer.classList.toggle('low', volume < 40);
    audio.setVolume(off ? 0 : volume / 100);
    try { localStorage.setItem('beach-volume', JSON.stringify({ volume, muted })); } catch (e) { /* storage not available */ }
  }
  setSound(volume, muted);
  $('btnSound').addEventListener('click', () => { sendPress('btn:sound'); openDrawer(!drawer.classList.contains('open')); });
  slider.addEventListener('input', () => { setSound(+slider.value, false); openDrawer(true); }); // moving it also unmutes
  slider.addEventListener('change', () => { sendVolume(volume); audio.play('plip', null); }); // let them hear the new level
  btnMute.addEventListener('click', () => { sendPress('btn:mute'); setSound(volume || 10, !(muted || volume === 0)); openDrawer(true); });
  window.addEventListener('pointerdown', (e) => { if (!drawer.contains(e.target)) openDrawer(false); }, true);
  $('btnReset').addEventListener('click', () => {
    sendPress('btn:reset');
    ball.reset();
    tween = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone() };
  });

  let link = '';
  initCrestron((s) => { link = s; });

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  // ---------------------------------------------------------- loop
  const stats = $('stats');
  const clock = new THREE.Clock();
  let frames = 0, fpsTime = 0, fps = 0, tick = 0, measured = 0;
  window.__beach = { plane, surprises, audio, controls, THREE_Vector3: THREE.Vector3, sim, ball: ball.state, ballOnScreen, obstacles, heightAt, getFps: () => fps, camera, home: HOME_POS, info: renderer.info, setTime, glVersion, gpu };

  // Test hook: many random kicks on a spare ball, reporting anything impossible.
  function sim(n) {
    const o = { kicks: n, bad: 0, buried: 0, insideObstacle: 0, settled: 0, wet: 0, maxHeight: 0, farthest: 0 };
    const spare = createBall({ heightAt, waveH, obstacles, x: -1.4, z: 1.6 });
    const b = spare.state;
    let time = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 8;
      if (i % 5 === 0) spare.reset();
      spare.kick(Math.cos(a) * v, v * 0.6, Math.sin(a) * v);
      let wet = false;
      for (let k = 0; k < 900 && b.moving; k++) {
        time += 1 / 30;
        spare.update(1 / 30, time);
        wet = wet || b.floating;
        if (!Number.isFinite(b.x + b.y + b.z)) { o.bad++; break; }
        if (b.y - BALL_R < heightAt(b.x, b.z) - 0.05) o.buried++;
        for (const q of obstacles) {
          if (b.y < q.y0 || b.y > q.y1) continue;
          const [ox, oz] = q.bend ? q.bend((b.y - q.y0) / (q.y1 - q.y0)) : [0, 0];
          if (Math.hypot(b.x - q.x - ox, b.z - q.z - oz) < q.r + BALL_R * 0.6) o.insideObstacle++;
        }
        o.maxHeight = Math.max(o.maxHeight, b.y);
        o.farthest = Math.max(o.farthest, Math.hypot(b.x, b.z));
      }
      if (!b.moving) o.settled++;
      if (wet) o.wet++;
    }
    return o;
  }

  function frame() {
    requestAnimationFrame(frame);
    const rawDt = clock.getDelta();
    const dt = Math.min(rawDt, 0.1);
    const t = clock.elapsedTime;
    uTime.value = t;

    if (autoSpin && !controls.autoRotate && !tween && performance.now() - lastTouch > 5000) controls.autoRotate = true;
    if (tween) {
      tween.t = Math.min(tween.t + dt / 1.2, 1);
      const e = tween.t * tween.t * (3 - 2 * tween.t);
      camera.position.lerpVectors(tween.fromPos, HOME_POS, e);
      controls.target.lerpVectors(tween.fromTarget, HOME_TARGET, e);
      if (tween.t >= 1) { tween = null; lastTouch = performance.now(); }
    }
    controls.update();

    stepLighting(dt);
    for (const p of palms) {
      const { crown, phase } = p.userData;
      const shake = p.userData.shake || 0;
      crown.rotation.z = Math.sin(t * 1.1 + phase) * 0.05 + Math.sin(t * 24) * shake;
      crown.rotation.x = Math.sin(t * 0.8 + phase * 1.3) * 0.035 + Math.cos(t * 19) * shake;
    }
    moveBall(dt, t);
    surprises.update(dt, t);
    audio.update(dt);
    plane.update(dt);
    if (surprises.busy()) lastTouch = Math.max(lastTouch, performance.now() - 3000); // hold the view while things happen
    clouds.rotation.y = t * 0.004;

    // Boat sails a slow circle and rides the waves.
    const ba = t * 0.025 + 3.5;
    const bx = Math.cos(ba) * 34, bz = Math.sin(ba) * 34;
    const e = 0.8;
    boat.position.set(bx, waveH(bx, bz, t) - 0.1, bz);
    boat.rotation.set(0, -ba - Math.PI / 2, 0); // bow (+x) along the direction of travel
    const tx = -Math.sin(ba), tz = Math.cos(ba); // heading (tangent)
    const pitch = (waveH(bx + tx * e, bz + tz * e, t) - waveH(bx - tx * e, bz - tz * e, t)) / (2 * e);
    const roll = (waveH(bx + tz * e, bz - tx * e, t) - waveH(bx - tz * e, bz + tx * e, t)) / (2 * e);
    boat.rotateZ(Math.atan(pitch));
    boat.rotateX(Math.atan(roll));

    // Resizing blanks the canvas, so only do it immediately before drawing.
    if (measured) { adaptResolution(measured); measured = 0; }
    if (tick++ % (ball.state.moving || surprises.busy() ? 2 : 4) === 0) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);

    frames++;
    fpsTime += rawDt; // unclamped, so very low rates read correctly
    if (fpsTime >= 1) {
      fps = Math.round(frames / fpsTime);
      frames = 0;
      if (t > 3) measured = fps; // skip start-up hitches
      fpsTime = 0;
      stats.textContent = `${fps} fps · ${canvas.width}×${canvas.height} · ${glVersion} · ${audio.state()}${link ? ' · ' + link : ''} · ${gpu}`;
    }
  }
  frame();
}

try {
  init();
} catch (e) {
  showError('3D could not start: ' + (e && e.message ? e.message : e));
}
