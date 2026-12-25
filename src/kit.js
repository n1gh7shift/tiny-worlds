// Shared toolkit for every scene: colour/noise helpers, flat-shaded material helpers,
// a one-draw-call particle system and a tiny animation scheduler. The beach keeps its
// own private copies (in surprises.js) so it stays byte-for-byte what it was; new scenes
// build on these.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const TAU = Math.PI * 2;
export const C = (hex) => new THREE.Color(hex);
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp01 = (k) => Math.min(Math.max(k, 0), 1);
export const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const smooth = smoothstep;

export function hash(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
export function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}
// Deterministic RNG, so a scene looks the same every boot. Each scene makes its own.
export function makeRand(seed = 1) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

// Easings for scripted animations.
export const pop = (k) => { k = clamp01(k); return k === 0 || k === 1 ? k : 1 + Math.pow(2, -9 * k) * Math.sin((k * 9 - 0.75) * (TAU / 3)); };
export const hold = (k, a, b) => pop(k / a) * (1 - smooth(b, 1, k)); // in at a, hold, out from b
export const TINY = 0.001; // never scale to exactly 0: it breaks normals

// ---- flat-shaded materials, shared across scenes (vertex-coloured, low-poly look)
export const flatMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
export const flatMat2 = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
export const cloudMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false });

export function mesh(geom, mat = flatMat, cast = true, receive = false) {
  const m = new THREE.Mesh(geom, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

// Non-indexed geometry, no UVs, optional single flat colour.
export function prep(geom, color) {
  const g = geom.index ? geom.toNonIndexed() : geom;
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (color) paint(g, () => color);
  return g;
}
// Colour each triangle: fn(centroid, faceIndex) -> THREE.Color
export function paint(g, fn) {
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
// Multiply a colour by a small random amount, for natural variation. Pass an rng for determinism.
export const jitter = (color, amt = 0.05, rnd = Math.random) => color.clone().multiplyScalar(1 + (rnd() - 0.5) * 2 * amt);

// ---- quick model-building blocks (merge several into one mesh with model(...))
export const blob = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 1), C(color)).scale(sx, sy, sz).translate(x, y, z);
export const box = (color, sx, sy, sz, x, y, z) => prep(new THREE.BoxGeometry(sx, sy, sz), C(color)).translate(x, y, z);
export const tube = (color, r1, r0, h, x, y, z) => prep(new THREE.CylinderGeometry(r1, r0, h, 7), C(color)).translate(x, y, z);
export const cone = (color, r, h, seg, x, y, z) => prep(new THREE.ConeGeometry(r, h, seg), C(color)).translate(x, y, z);
export const model = (...g) => mesh(mergeGeometries(g), flatMat2);
export { mergeGeometries };
export function hidden(obj, parent) { obj.visible = false; if (parent) parent.add(obj); return obj; }

// ---- a pixels-on-a-card speech bubble sprite
export function bubble(text, fg = '#0b2235', bg = '#ffffff') {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const g = cv.getContext('2d');
  g.fillStyle = bg;
  g.beginPath(); g.ellipse(128, 52, 120, 48, 0, 0, TAU); g.fill();
  g.beginPath(); g.moveTo(100, 90); g.lineTo(118, 126); g.lineTo(142, 92); g.fill();
  g.fillStyle = fg;
  g.font = 'bold 48px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 54);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, fog: false, depthWrite: false }));
  s.renderOrder = 1;
  s.scale.set(3.2, 1.6, 1);
  return s;
}

// ---- a one-draw-call instanced particle system
export function makeParticles(scene, max = 240) {
  const pMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), max);
  pMesh.frustumCulled = false;
  pMesh.setColorAt(0, C('#ffffff'));
  scene.add(pMesh);
  const parts = [];
  const mat4 = new THREE.Matrix4();
  // o: { color(hex|[hex]), speed, up, size, life, g?, drag?, jitter?, flat?, sphere? }
  function emit(n, x, y, z, o) {
    for (let i = 0; i < n; i++) {
      if (parts.length >= max) parts.shift();
      const a = Math.random() * TAU, s = o.speed * (0.4 + Math.random() * 0.6), j = o.jitter || 0;
      const col = Array.isArray(o.color) ? o.color[Math.floor(Math.random() * o.color.length)] : o.color;
      let vx = Math.cos(a) * s, vz = Math.sin(a) * s, vy = (o.up || 0) * (0.6 + Math.random() * 0.4);
      if (o.sphere) { const u = Math.random() * 2 - 1, q = Math.sqrt(1 - u * u); vx = Math.cos(a) * q * o.speed; vz = Math.sin(a) * q * o.speed; vy = u * o.speed; }
      parts.push({
        x: x + (Math.random() - 0.5) * j, y: y + (Math.random() - 0.5) * j * (o.flat ? 0 : 1), z: z + (Math.random() - 0.5) * j,
        vx, vy, vz, g: o.g === undefined ? 9 : o.g, drag: o.drag || 0, size: o.size * (0.6 + Math.random() * 0.8),
        age: 0, life: o.life * (0.7 + Math.random() * 0.6), color: C(col),
      });
    }
  }
  function step(dt) {
    let n = 0;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.age += dt;
      if (p.age >= p.life) { parts.splice(i, 1); continue; }
      const f = Math.exp(-p.drag * dt);
      p.vy -= p.g * dt; p.vx *= f; p.vy *= f; p.vz *= f;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const s = p.size * (1 - (p.age / p.life) ** 2);
      mat4.makeScale(s, s, s).setPosition(p.x, p.y, p.z);
      pMesh.setMatrixAt(n, mat4);
      pMesh.setColorAt(n, p.color);
      n++;
    }
    pMesh.count = n;
    if (n) { pMesh.instanceMatrix.needsUpdate = true; pMesh.instanceColor.needsUpdate = true; }
  }
  function dispose() { scene.remove(pMesh); pMesh.geometry.dispose(); pMesh.material.dispose(); }
  return { emit, step, mesh: pMesh, count: () => parts.length, dispose };
}

// ---- a tiny scripted-animation scheduler. play(key, seconds, fn(k,t), done?)
export function makeScheduler() {
  const active = new Map();
  function play(key, dur, fn, done) {
    if (active.has(key)) return false;
    active.set(key, { t: 0, dur, fn, done });
    return true;
  }
  function update(dt) {
    for (const [key, a] of active) {
      a.t = Math.min(a.t + dt, a.dur);
      a.fn(a.t / a.dur, a.t);
      if (a.t >= a.dur) { active.delete(key); if (a.done) a.done(); }
    }
  }
  return { play, update, active, has: (k) => active.has(k), busy: () => active.size > 0, keys: () => [...active.keys()] };
}

// ---- dispose everything under a group (geometries, materials, textures) when a scene unloads
export function disposeObject(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const k in m) { const v = m[k]; if (v && v.isTexture) v.dispose(); }
      m.dispose();
    }
  });
}

// Which way to turn to face the camera (yaw), for billboarded characters.
export const faceCamera = (camera, x, z) => Math.atan2(camera.position.x - x, camera.position.z - z);
