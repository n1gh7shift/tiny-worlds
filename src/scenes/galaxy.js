// Deep space: a grand spiral galaxy turning behind a toy solar system. The eight planets in
// their real order (sizes and distances squashed to fit), Pluto, the Sun, an asteroid belt, a black hole that swallows a planet and spits it back, a comet, a pulsar,
// a flying saucer and a nebula all react to a tap; empty sky gives a shooting star.
//
// Kept cheap for a Mali-450: the galaxy is two Points objects and one textured disc turned as
// whole objects, nothing casts shadows, and there is never more than a couple of blended layers.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mergeGeometries,
  blob, box, tube, makeParticles, makeScheduler, disposeObject, faceCamera, clamp01, TAU, TINY,
} from '../kit.js';

// Extra keys: skyTop/skyLow (dome gradient), nebA/nebB (cloud colours on the dome), nebTint
// (the nebula itself), line (orbit lines), galI (galaxy brightness), starI (light from the star).
const PRESETS = {
  day: {
    top: '#06245c', horizon: '#0a4a6e', el: 40, az: 60, sun: '#d8ecff', sunI: 0.9, disc: '#ffffff', discShow: 0,
    hemiSky: '#8fb8ff', hemiGround: '#2a5a78', hemiI: 0.95, stars: 1, glow: 0,
    skyTop: '#04184a', skyLow: '#04304e', nebA: '#0a6f80', nebB: '#2f55d8', nebTint: '#a8f4ff', line: '#6fd0ff', galI: 1, starI: 2.6,
  },
  sunset: {
    top: '#1c0830', horizon: '#4a1236', el: 30, az: 75, sun: '#ffc9a0', sunI: 0.9, disc: '#ffcc82', discShow: 0,
    hemiSky: '#ff9ac0', hemiGround: '#6a2a3a', hemiI: 0.85, stars: 1, glow: 0,
    skyTop: '#1d0733', skyLow: '#3d0c30', nebA: '#c92272', nebB: '#e07a1e', nebTint: '#ffb48a', line: '#ff9a8a', galI: 1, starI: 2.6,
  },
  night: {
    top: '#010207', horizon: '#03040c', el: 35, az: 60, sun: '#8ea6e0', sunI: 0.45, disc: '#9fb6ff', discShow: 0,
    hemiSky: '#5a6ab0', hemiGround: '#1c1c38', hemiI: 0.7, stars: 1, glow: 0,
    skyTop: '#010207', skyLow: '#02030b', nebA: '#0d0a2c', nebB: '#06142c', nebTint: '#c0a0ff', line: '#4a62b0', galI: 1.45, starI: 2.9,
  },
};

const GAL_R = 88;         // galaxy radius
const WIND = 2.6;         // how tightly the arms wind: angle = WIND * ln(r)
const BH_R = 2.2;
const BH_POS = new THREE.Vector3(-20, 9, -11);
const Y = new THREE.Vector3(0, 1, 0);

export function create(ctx) {
  const { camera, audio } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(77);
  const gauss = () => (rand() + rand() + rand() - 1.5) / 0.75;   // roughly -2..2
  const jit = (color, amt = 0.07) => jitter(color, amt, rand);
  const sched = makeScheduler();
  const parts = makeParticles(group, 220);
  let quiet = false; // true while reset() fast-forwards the animations
  const sfx = (name, pos, vol, rate) => { if (!quiet) audio.play(name, pos, vol, rate); };
  const puff = (n, p, o) => { if (!quiet) parts.emit(n, p.x, p.y, p.z, { g: 0, sphere: true, ...o }); };

  // ---------------------------------------------------------------- materials and helpers
  const litMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false });
  const litMat2 = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false, side: THREE.DoubleSide });
  const plain = (o = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, ...o });
  const glowing = (o = {}) => plain({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, ...o });
  const add = (parent, geom, mat) => { const m = new THREE.Mesh(geom, mat); parent.add(m); return m; };
  const merge = (...g) => mergeGeometries(g);
  // Smooth per-vertex colours (kit's paint is per triangle)
  const tint = (g, fn) => {
    const p = g.attributes.position, col = new Float32Array(p.count * 3), v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) fn(v.fromBufferAttribute(p, i)).toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  };
  function texture(size, draw) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d'), img = g.createImageData(size, size);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const rgb = draw(((i + 0.5) / size) * 2 - 1, 1 - ((j + 0.5) / size) * 2), o = (j * size + i) * 4;
      for (let k = 0; k < 3; k++) img.data[o + k] = rgb[k];
      img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  const mixRgb = (a, b, k, s) => [0, 1, 2].map((i) => lerp(a[i], b[i], k) * s);
  function points(parent, pos, col, size) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({
      size, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    parent.add(p);
    return p;
  }
  // A cone of light along +y, bright at the tip (y = 0) and gone at y = 1
  const beamGeo = (hex, r0, r1) => {
    const c = C(hex);
    return tint(new THREE.CylinderGeometry(r1, r0, 1, 10, 6, true).translate(0, 0.5, 0), (v) => c.clone().multiplyScalar((1 - clamp01(v.y)) ** 3));
  };
  const softDot = texture(64, (x, y) => { const k = Math.max(1 - Math.hypot(x, y), 0); const s = 255 * (k * k * 0.75 + k ** 6 * 0.25); return [s, s, s]; });
  const glowSprite = (parent, hex, size) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDot, color: hex, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    s.scale.set(size, size, 1);
    parent.add(s);
    return s;
  };

  // ---------------------------------------------------------------- the enclosing sky
  // Drawn first WITH depth, so the host's dome (a costlier shader, just outside) is rejected.
  const domeGeo = new THREE.SphereGeometry(480, 48, 28);
  const domeW = [];
  {
    const p = domeGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / 480, y = p.getY(i) / 480, z = p.getZ(i) / 480;
      // warped sines rather than grid noise: seamless round the sphere, with no straight edges
      const n = (o) => {
        const u = x + 0.35 * Math.sin(z * 3.1 + o), v = y + 0.35 * Math.sin(x * 2.7 + o * 2), w = z + 0.35 * Math.sin(y * 3.4 + o * 3);
        return 0.5 + 0.28 * Math.sin(u * 3.2 + o) * Math.cos(w * 2.6 - o) + 0.22 * Math.sin(v * 4.1 + u * 1.7 + o * 1.3) + 0.1 * Math.sin(w * 7.3 + v * 5.2 + o);
      };
      domeW.push([y * 0.5 + 0.5, smoothstep(0.45, 0.95, n(1)), smoothstep(0.45, 0.95, n(4.4))]);
    }
    domeGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3), 3));
  }
  const dome = add(group, domeGeo, plain({ side: THREE.BackSide }));
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  let domeKey = '';
  function colourDome(c) {
    const key = [c.skyTop, c.skyLow, c.nebA, c.nebB].map((q) => q.toArray().map((v) => Math.round(v * 700)).join()).join();
    if (key === domeKey) return; // only while the look is cross-fading
    domeKey = key;
    const a = domeGeo.attributes.color.array;
    domeW.forEach(([h, wa, wb], i) => ['r', 'g', 'b'].forEach((k, j) => {
      a[i * 3 + j] = lerp(c.skyLow[k], c.skyTop[k], h) + c.nebA[k] * wa * 0.42 + c.nebB[k] * wb * 0.42;
    }));
    domeGeo.attributes.color.needsUpdate = true;
  }
  { // the host's stars stop at the horizon: fill in below, plus a few big coloured ones all round
    const pos = [], col = [], big = [], bigCol = [], tones = ['#ffffff', '#bcd4ff', '#ffe2b8', '#ffc0d0'].map(C);
    const put = (p, c, y, k) => {
      const a = rand() * TAU, r = Math.sqrt(1 - y * y) * 450;
      p.push(Math.cos(a) * r, y * 450, Math.sin(a) * r);
      const t = tones[Math.floor(rand() * 4)]; c.push(t.r * k, t.g * k, t.b * k);
    };
    for (let i = 0; i < 380; i++) put(pos, col, 0.05 - rand() * 1.04, 0.3 + rand() * 0.6);
    for (let i = 0; i < 70; i++) put(big, bigCol, rand() * 1.96 - 0.98, 0.8);
    points(group, pos, col, 1.6);
    points(group, big, bigCol, 3);
  }

  // ---------------------------------------------------------------- the galaxy
  const galaxy = new THREE.Group();
  galaxy.position.set(22, -14, -190);
  galaxy.rotation.set(-0.92, 0, 0.3, 'ZXY');
  group.add(galaxy);
  const disc = new THREE.Group(); // lies in its own XY plane, spins on z
  galaxy.add(disc);
  const haze = add(disc, new THREE.PlaneGeometry(GAL_R * 2, GAL_R * 2), new THREE.MeshBasicMaterial({
    fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    map: texture(256, (x, y) => {
      const r = Math.hypot(x, y);
      if (r >= 1) return [0, 0, 0];
      const ph = 2 * (Math.atan2(y, x) - WIND * Math.log(Math.max(r, 0.03) / 0.08));
      const n = vnoise(x * 9 + 20, y * 9 + 20) * 0.6 + vnoise(x * 23 + 50, y * 23 + 50) * 0.4;
      const arm = (0.5 + 0.5 * Math.cos(ph)) ** 1.7;
      const lane = smoothstep(0.45, 0.95, Math.cos(ph + 1.25)) * smoothstep(0.07, 0.18, r); // dust on the inner edge
      const edge = 1 - smoothstep(0.62, 1, r);
      const light = Math.exp(-r * 1.7) * edge * (0.1 + 1.1 * arm) * (0.45 + n) * (1 - 0.85 * lane);
      const bulge = Math.exp(-((r / 0.13) ** 2));
      const cool = mixRgb([70, 120, 255], [255, 70, 170], smoothstep(0.52, 0.72, n) * 0.85, 1);
      const arms = mixRgb([255, 190, 120], cool, smoothstep(0.08, 0.34, r), light * 0.95);
      return arms.map((v, i) => Math.min(v + [255, 196, 120][i] * bulge * 0.6, 255));
    }),
  }));
  const galPoints = [];
  {
    const warm = C('#ffd49a'), blue = C('#7fb2ff'), white = C('#e6f0ff'), pink = C('#ff66ac');
    const make = (n, size, bright, spread) => {
      const pos = [], col = [];
      for (let i = 0; i < n; i++) {
        const kind = rand();
        let r, a, z, c;
        if (kind < 0.08) { // the bulge
          r = Math.abs(gauss()) * 0.075; a = rand() * TAU; z = gauss() * 0.03; c = warm;
        } else {
          r = 0.07 + 0.9 * rand() ** 1.25;
          const minor = kind > 0.8 ? TAU / 4 : 0; // faint arms between the two grand ones
          a = kind > 0.92 ? rand() * TAU : WIND * Math.log(r / 0.08) + (rand() < 0.5 ? 0 : Math.PI) + minor + gauss() * spread;
          z = gauss() * 0.012;
          c = rand() < 0.16 ? pink : rand() < 0.35 ? white : blue;
          c = warm.clone().lerp(c, smoothstep(0.1, 0.32, r));
        }
        const k = bright * (0.35 + rand() * 0.65) * (1 - smoothstep(0.55, 1, r) * 0.6);
        pos.push(Math.cos(a) * r * GAL_R, Math.sin(a) * r * GAL_R, z * GAL_R);
        col.push(c.r * k, c.g * k, c.b * k);
      }
      galPoints.push(points(disc, pos, col, size));
    };
    make(3500, 1.5, 0.75, 0.24);
    make(650, 2.8, 1, 0.17);
  }
  const core = glowSprite(galaxy, '#ffc070', 44);
  const waveRing = add(galaxy, tint(new THREE.RingGeometry(0.8, 1, 64, 4), (v) => C('#5a8ae0').multiplyScalar(Math.sin(clamp01((v.length() - 0.8) / 0.2) * Math.PI) ** 2)), glowing());
  waveRing.visible = false;
  let galI = 1, galBoost = 0;

  { // a small, far-off neighbour on the other side of the sky
    const pos = [], col = [], a0 = C('#ffcf9a'), a1 = C('#b48aff');
    for (let i = 0; i < 420; i++) {
      const r = rand() ** 1.4, a = 2.2 * Math.log(r + 0.12) + (i % 2) * Math.PI + gauss() * 0.22, c = a0.clone().lerp(a1, r).multiplyScalar(0.5 + rand() * 0.4);
      pos.push(Math.cos(a) * r * 26, Math.sin(a) * r * 26, gauss() * 0.5); col.push(c.r, c.g, c.b);
    }
    const p = points(group, pos, col, 1.8);
    p.position.set(70, 30, 230); p.rotation.set(0.9, 0.4, 0);
  }

  // ---------------------------------------------------------------- the nebula
  const nebula = new THREE.Group();
  nebula.position.set(-165, -4, -112);
  nebula.lookAt(0, 0, 0);
  group.add(nebula);
  const nebMat = new THREE.MeshBasicMaterial({
    fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    map: texture(128, (x, y) => {
      const f = (s, o) => vnoise(x * s + o, y * s + o) * 0.6 + vnoise(x * s * 2.4 + o, y * s * 2.4 - o) * 0.4;
      const r = Math.hypot(x, y * 1.15) + (f(3, 9) - 0.5) * 0.7;
      const body = 1 - smoothstep(0.25, 0.92, r), veins = 1 - 0.8 * smoothstep(0.5, 0.75, f(4.5, 30));
      const rim = 1 - smoothstep(0.8, 1, Math.max(Math.abs(x), Math.abs(y)));
      return mixRgb([255, 80, 170], [60, 220, 235], smoothstep(0.35, 0.65, f(2.2, 60)), body * veins * rim * 0.8);
    }),
  });
  add(nebula, new THREE.PlaneGeometry(100, 84), nebMat);
  let nebPoints;
  {
    const pos = [], col = [], tones = ['#ffffff', '#ffb0dc', '#a0f4ff'].map(C);
    for (let i = 0; i < 240; i++) { const c = tones[i % 3], k = 0.3 + rand() * 0.7; pos.push(gauss() * 17, gauss() * 14, gauss() * 4); col.push(c.r * k, c.g * k, c.b * k); }
    nebPoints = points(nebula, pos, col, 2.2);
  }
  const nebTint = C('#ffffff');
  let nebBoost = 0;

  // ---------------------------------------------------------------- the star
  const star = new THREE.Group();
  group.add(star);
  const starBall = add(star, paint(prep(new THREE.IcosahedronGeometry(2.1, 2)), () => jit(C(rand() < 0.3 ? '#ffb02e' : rand() < 0.5 ? '#ffe680' : '#ffcb48'), 0.06)), plain());
  const corona = glowSprite(star, '#ffa53a', 11);
  const starLight = new THREE.PointLight('#fff0d0', 2.6, 0, 0); // no distance falloff: outer planets stay lit
  star.add(starLight);
  const arcs = add(star, merge(...[0, 1, 2, 3, 4].map((i) => {
    const a = (i / 5) * TAU;
    return prep(new THREE.TorusGeometry(1, 0.11, 4, 10, Math.PI), C(i % 2 ? '#ff7a2a' : '#ffd060')).rotateY(i * 1.3).translate(0, 1.9, 0).rotateZ(a);
  })), plain());
  arcs.visible = false;
  let starI = 2.6, starBoost = 0;

  // ---------------------------------------------------------------- planets
  // holder (position on the orbit) > tilt > body (spins)
  const planets = [];
  function planet(orbit, angle, speed, r, tiltZ, spin, reach = r) {
    const holder = new THREE.Group(), tilt = new THREE.Group(), body = new THREE.Group();
    tilt.rotation.z = tiltZ; tilt.add(body); holder.add(tilt); group.add(holder);
    const p = { i: planets.length, orbit, angle: -angle, speed, r, reach, spin, spinUp: 0, lean: 0, holder, tilt, body, home: new THREE.Vector3(), captured: false };
    planets.push(p);
    return p;
  }
  const sphere = (r, d = 2) => prep(new THREE.IcosahedronGeometry(r, d));

  // 0 - Mercury: small, grey and cratered
  const mercury = planet(3.7, 0.5, 0.16, 0.5, 0, 0.1);
  add(mercury.body, paint(sphere(0.5, 2), (c) => {
    const n = vnoise(c.x * 6 + 30, c.z * 6 + c.y * 5 + 30);
    return jit(C(n > 0.62 ? '#8a817a' : n > 0.36 ? '#bdb3aa' : '#e6ddd2'), 0.08);
  }), litMat);

  // 1 - Venus: golden cloud, with the glowing faces split off into an unlit mesh. It spins backwards.
  const venus = planet(5.4, 2.75, 0.115, 1.0, 0.05, -0.12);
  const magmaMat = plain();
  {
    const g = sphere(1.0, 2), p = g.attributes.position.array, crust = [], hot = [];
    for (let i = 0; i < p.length; i += 9) {
      const x = (p[i] + p[i + 3] + p[i + 6]) / 3, y = (p[i + 1] + p[i + 4] + p[i + 7]) / 3, z = (p[i + 2] + p[i + 5] + p[i + 8]) / 3;
      const crack = Math.abs(vnoise(x * 2.4 + y + 8, z * 2.4 - y * 1.3 + 8) - 0.5) < 0.035;
      (crack ? hot : crust).push(...p.slice(i, i + 9));
    }
    const part = (a, fn) => { const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); q.computeVertexNormals(); return paint(q, fn); };
    add(venus.body, part(crust, (c) => jit(C(['#f3dca0', '#e2b562', '#edcb84'][Math.floor((c.y + c.x * 0.35 + 2) * 3.2) % 3]), 0.05)), litMat);
    add(venus.body, part(hot, () => jit(C(rand() < 0.4 ? '#ffb43a' : '#ff7a28'), 0.08)), magmaMat);
    g.dispose();
  }

  // 2 - Earth, with clouds, the Moon and something living in the sea
  const ocean = planet(8.2, 0.12, 0.085, 1.1, 0.41, 0.2);
  add(ocean.body, paint(sphere(1.1, 2), (c) => {
    const n = vnoise(c.x * 1.8 + c.y * 1.2 + 20, c.z * 1.8 - c.y * 1.2 + 20);
    return jit(C(Math.abs(c.y) > 0.95 ? '#f2fbff' : n > 0.62 ? '#4fb35a' : n > 0.57 ? '#ecd694' : n > 0.4 ? '#2a92dc' : '#1b6cc4'), 0.05);
  }), litMat);
  const clouds = add(ocean.tilt, merge(...[0, 1, 2, 3, 4, 5].map((i) => blob('#ffffff', 0.4, 0.09, 0.2, 0, 1.45, 0).rotateX(0.7 + rand() * 1.2).rotateY((i / 6) * TAU + rand()))), litMat);
  clouds.scale.setScalar(0.815);
  const whaleRig = new THREE.Group();
  ocean.holder.add(whaleRig);
  const whale = add(whaleRig, merge(
    blob('#35549a', 0.42, 0.24, 0.24, 0, 0, 0), blob('#dcecff', 0.34, 0.14, 0.2, 0.05, -0.1, 0),
    box('#35549a', 0.3, 0.09, 0.1, -0.48, 0.07, 0), box('#35549a', 0.16, 0.05, 0.5, -0.64, 0.12, 0),
    box('#ffffff', 0.06, 0.07, 0.42, 0.24, 0.04, 0), box('#101828', 0.045, 0.05, 0.44, 0.26, 0.04, 0),
  ), litMat);
  whale.visible = false;

  const moonRig = new THREE.Group();
  moonRig.rotation.set(0.35, 0, 0.3);
  ocean.holder.add(moonRig);
  const moon = add(moonRig, paint(sphere(0.3, 1), () => jit(C('#d8dce8'), 0.14)), litMat);
  let moonA = 0, moonFast = 0;

  // 3 - Mars: rust red with ice caps, and a dust storm that wraps right round it
  const mars = planet(10.9, 3.7, 0.065, 0.74, 0.44, 0.3);
  add(mars.body, paint(sphere(0.74, 2), (c) => {
    const n = vnoise(c.x * 3 + c.y + 40, c.z * 3 - c.y + 40);
    return jit(C(Math.abs(c.y) > 0.655 ? '#fff4ee' : n > 0.6 ? '#8f3520' : n > 0.36 ? '#cc5630' : '#e88654'), 0.06);
  }), litMat);
  const dust = add(mars.tilt, merge(...Array.from({ length: 16 }, (_, i) => {
    const s = 0.2 + rand() * 0.16;
    return blob(['#e8a070', '#d07848', '#f4c090'][i % 3], s * 1.5, s * 0.7, s, 0, (rand() - 0.5) * 0.9, 0.95).rotateY((i / 16) * TAU + rand() * 0.3);
  })), plain());
  dust.visible = false;

  // 4 - Jupiter: the biggest, banded, with its red storm
  const giant = planet(16.6, 5.95, 0.036, 2.35, 0.05, 0.28);
  {
    const bands = ['#f3d3a0', '#d98d52', '#f7e4c0', '#b8643c', '#eebb80', '#cf7f4a', '#f6dcb4', '#a8583a'];
    add(giant.body, paint(prep(new THREE.SphereGeometry(2.35, 20, 14)), (c) => {
      if (Math.hypot(c.x / 0.85, (c.y + 0.75) / 0.5) < 1 && c.z > 0) return jit(C('#e2432e'), 0.05);
      return jit(C(bands[Math.floor((Math.acos(c.y / c.length()) / Math.PI) * 14) % 8]), 0.035);
    }), litMat);
  }
  const bolts = add(giant.holder, merge(...[0, 1, 2, 3].map((i) => {
    const z = [];
    let x = 0, y = 2.4;
    for (let k = 0; k < 4; k++) { // a zigzag ribbon standing off the surface
      const nx = (k % 2 ? 0.28 : -0.28) * (1 - k / 5), ny = y + 0.42, w = 0.11 * (1 - k / 4.5);
      z.push(x - w, y, 0, x + w, y, 0, nx + w, ny, 0, x - w, y, 0, nx + w, ny, 0, nx - w, ny, 0);
      x = nx; y = ny;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(z, 3)); g.computeVertexNormals();
    return prep(g, C(i % 2 ? '#fff27a' : '#bfe8ff')).rotateZ((i / 4) * TAU + 0.5);
  })), plain({ side: THREE.DoubleSide }));
  bolts.visible = false;

  // 5 - Saturn; three separate rings so they can fly apart
  const ringed = planet(22.3, 2.85, 0.026, 1.9, 0.47, 0.25, 3);
  {
    const bands = ['#e6cc92', '#f6e6ba', '#d9b676', '#efd7a0', '#caa566', '#f2deaa'];
    add(ringed.body, paint(prep(new THREE.SphereGeometry(1.9, 20, 12)), (c) => jit(C(bands[Math.floor((Math.acos(c.y / c.length()) / Math.PI) * 12) % 6]), 0.03)), litMat);
  }
  const rings = [[2.25, 2.6, '#b8a07c'], [2.66, 3.12, '#f6e2b4'], [3.24, 3.5, '#d8bc8c']].map(([a, b, hex]) => {
    const g = prep(new THREE.RingGeometry(a, b, 40, 1)).rotateX(-Math.PI / 2);
    return add(ringed.tilt, paint(g, () => jit(C(hex).multiplyScalar(0.85), 0.12)), plain({ side: THREE.DoubleSide }));
  });

  // 6 - Uranus: an ice giant lying on its side, ring and all. Every face is a wedge reaching
  // towards the centre, so it can burst apart
  const ice = planet(27.4, 0.1, 0.019, 1.45, 1.71, 0.22, 1.9);
  const iceGeo = (() => {
    const p = sphere(1.45, 2).attributes.position.array, out = [];
    for (let i = 0; i < p.length; i += 9) {
      const [a, b, c] = [0, 3, 6].map((k) => [p[i + k], p[i + k + 1], p[i + k + 2]]), o = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) * 0.13);
      out.push(...a, ...b, ...c, ...a, ...o, ...b, ...b, ...o, ...c, ...c, ...o, ...a);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    g.computeVertexNormals();
    let tone;
    return paint(g, (c, i) => { if (i % 4 === 0) tone = jit(C(Math.abs(c.y) > 1 ? '#c8f6f4' : rand() < 0.5 ? '#8fe0e2' : '#a2e9e8'), 0.035); return i % 4 ? C('#4fb4cc') : tone; });
  })();
  add(ice.body, iceGeo, litMat2);
  add(ice.tilt, prep(new THREE.RingGeometry(2.0, 2.12, 40, 1), C('#9fc4cc')).rotateX(-Math.PI / 2), plain({ side: THREE.DoubleSide }));
  const iceHome = iceGeo.attributes.position.array.slice();
  const iceDirs = [];
  for (let i = 0; i < iceHome.length; i += 36) { const d = new THREE.Vector3(iceHome[i] + iceHome[i + 3] + iceHome[i + 6], iceHome[i + 1] + iceHome[i + 4] + iceHome[i + 7], iceHome[i + 2] + iceHome[i + 5] + iceHome[i + 8]).normalize(); iceDirs.push([d, 0.6 + rand() * 0.8]); }
  function burstIce(k) { // 0 = whole
    const a = iceGeo.attributes.position.array;
    iceDirs.forEach(([d, s], f) => {
      const x = d.x * s * k * 2.2, y = d.y * s * k * 2.2, z = d.z * s * k * 2.2;
      for (let v = f * 36; v < f * 36 + 36; v += 3) { a[v] = iceHome[v] + x; a[v + 1] = iceHome[v + 1] + y; a[v + 2] = iceHome[v + 2] + z; }
    });
    iceGeo.attributes.position.needsUpdate = true;
  }
  const iceHeart = add(ice.holder, prep(new THREE.IcosahedronGeometry(0.5, 0), C('#7ff0ff')), plain());
  iceHeart.visible = false;

  // 7 - Neptune: deep blue, with a dark spot and the fastest winds of all
  const neptune = planet(31.3, 3.95, 0.014, 1.4, 0.49, 0.26);
  add(neptune.body, paint(sphere(1.4, 2), (c) => {
    if (Math.hypot(c.x / 0.55, (c.y + 0.35) / 0.3) < 1 && c.z > 0) return jit(C('#14287c'), 0.04);
    const n = vnoise(c.x * 1.1 + 60, c.y * 5 + 60);
    return jit(C(n > 0.72 ? '#a9c8ff' : n > 0.45 ? '#3f74f0' : '#2a51cc'), 0.05);
  }), litMat);
  const winds = add(neptune.tilt, merge(...Array.from({ length: 9 }, (_, i) => {
    const y = (i / 8 - 0.5) * 2.3, r = Math.sqrt(Math.max(1.62 ** 2 - y * y, 0.2));
    return prep(new THREE.TorusGeometry(r, 0.045, 3, 14, 1.5 + rand() * 1.6), C(i % 3 ? '#dfeaff' : '#8fb4ff')).rotateX(Math.PI / 2).rotateY(rand() * TAU).translate(0, y, 0);
  })), plain());
  winds.visible = false;

  // Pluto: a dwarf planet, tiny, on a tilted orbit, with its pale heart on one side
  const pluto = planet(35, 5.5, 0.011, 0.46, 0.2, -0.1);
  pluto.lean = 0.297; // 17 degrees
  add(pluto.body, paint(sphere(0.46, 3), (c) => {
    const n = vnoise(c.x * 6 + 70, c.z * 6 + c.y * 6 + 70);
    return jit(C(n > 0.6 ? '#8a4c34' : n > 0.38 ? '#c08a62' : '#d8b288'), 0.05);
  }), litMat);
  { // the heart: laid on the surface, and unlit so it shows on the shady side too
    const at = (k, i) => {
      const a = (i / 32) * TAU, x = Math.sin(a) ** 3 * 0.27 * k, y = ((13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 16) * 0.27 * k;
      return [x, y, Math.sqrt(0.482 ** 2 - x * x - y * y)];
    };
    const pos = [];
    for (let r = 0; r < 4; r++) for (let i = 0; i < 32; i++) { const [a, b, c, d] = [at(r / 4, i), at((r + 1) / 4, i), at((r + 1) / 4, i + 1), at(r / 4, i + 1)]; pos.push(...a, ...c, ...b, ...a, ...d, ...c); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    add(pluto.body, prep(g, C('#ffe9d2')), plain());
  }
  // anticlockwise seen from above, as the real ones go
  const along = (p, a, v) => v.set(Math.cos(a) * p.orbit, Math.sin(a) * Math.sin(p.lean) * p.orbit, -Math.sin(a) * Math.cos(p.lean) * p.orbit);

  // orbit lines: one draw call
  const lineMat = new THREE.LineBasicMaterial({ fog: false, transparent: true, opacity: 0.55, depthWrite: false });
  {
    const pos = [];
    for (const p of planets) for (let i = 0; i < 96; i++) for (const k of [i, i + 1]) { pos.push(...along(p, (k / 96) * TAU, new THREE.Vector3())); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    group.add(new THREE.LineSegments(g, lineMat));
  }

  // asteroid belt: merged, turned as one object
  const BELT = [12.3, 13.7]; // between Mars and Jupiter
  const belt = add(group, merge(...Array.from({ length: 110 }, () => {
    const a = rand() * TAU, r = lerp(BELT[0], BELT[1], rand()), s = 0.09 + rand() ** 3 * 0.3;
    return prep(new THREE.IcosahedronGeometry(1, 0), jit(C(rand() < 0.5 ? '#a08c80' : '#c4aa90'), 0.15))
      .scale(s * (0.7 + rand() * 0.6), s * (0.7 + rand() * 0.5), s).rotateX(rand() * 3).rotateY(rand() * 3)
      .translate(Math.cos(a) * r, (rand() - 0.5) * 0.8, Math.sin(a) * r);
  })), litMat);
  let beltFast = 0;

  // ---------------------------------------------------------------- black hole
  const hole = new THREE.Group();
  hole.position.copy(BH_POS);
  group.add(hole);
  add(hole, new THREE.IcosahedronGeometry(BH_R, 3), new THREE.MeshBasicMaterial({ color: '#000000', fog: false }));
  const accTilt = new THREE.Group();
  accTilt.rotation.set(-Math.PI / 2 + 0.22, 0.2, 0);
  hole.add(accTilt);
  const accretion = add(accTilt, tint(new THREE.RingGeometry(2.6, 6, 56, 5), (v) => {
    const k = clamp01((v.length() - 2.6) / 3.4), n = 0.45 + vnoise(v.x * 1.1 + 30, v.y * 1.1 + 30) * 0.95;
    const c = k < 0.35 ? C('#fff2c0').lerp(C('#ff9a2e'), k / 0.35) : C('#ff9a2e').lerp(C('#c2246a'), (k - 0.35) / 0.65);
    return c.multiplyScalar(n * (1 - k) ** 0.9);
  }), glowing());
  // the far side of the disc, bent up and over by gravity: a ring that always faces the viewer
  const halo = add(hole, tint(new THREE.RingGeometry(BH_R * 0.72, 3.3, 44, 5), (v) => C('#ffb45a').multiplyScalar((1 - clamp01((v.length() - BH_R) / 1.05)) ** 1.5)), glowing());
  const jets = new THREE.Group();
  jets.add(new THREE.Mesh(beamGeo('#9fd4ff', 0.15, 1.5), glowing()));
  { const j = jets.children[0].clone(); j.rotation.x = Math.PI; jets.add(j); }
  jets.rotation.set(0.22, 0, 0.2);
  jets.visible = false;
  hole.add(jets);
  let accFast = 0;

  // ---------------------------------------------------------------- comet, pulsar, saucer, shooting stars
  const comet = new THREE.Group();
  group.add(comet);
  add(comet, paint(prep(new THREE.IcosahedronGeometry(0.55, 1)), () => jit(C('#dff8ff'), 0.12)), plain());
  const tail = add(comet, beamGeo('#62d4ff', 0.5, 1.3), glowing());
  let cometA = 2.3;
  const cometAt = (a, v) => v.set(Math.cos(a) * 31, 9 + Math.sin(a + 0.6) * 5, Math.sin(a) * 20);

  const pulsar = new THREE.Group();
  pulsar.position.set(25, 13, -15);
  pulsar.rotation.z = 0.35;
  group.add(pulsar);
  const pulsarBall = add(pulsar, prep(new THREE.IcosahedronGeometry(0.75, 1), C('#d8f0ff')), plain());
  const pulsarBeams = new THREE.Group();
  pulsarBeams.add(new THREE.Mesh(merge(beamGeo('#8ab8ff', 0.1, 0.9), beamGeo('#8ab8ff', 0.1, 0.9).rotateX(Math.PI)), glowing()));
  pulsarBeams.children[0].rotation.z = 1.1;
  pulsar.add(pulsarBeams);
  let pulsarFast = 0;

  const ufo = new THREE.Group();
  group.add(ufo);
  const saucer = new THREE.Group();
  ufo.add(saucer);
  add(saucer, merge(
    tube('#c8d0e0', 0.55, 1.5, 0.35, 0, 0.12, 0), tube('#7a86a4', 1.5, 0.6, 0.3, 0, -0.2, 0),
    ...[0, 1, 2, 3, 4, 5, 6].map((i) => blob(i % 2 ? '#ffe05a' : '#ff5a8a', 0.13, 0.13, 0.13, Math.cos((i / 7) * TAU) * 1.32, 0.06, Math.sin((i / 7) * TAU) * 1.32)),
    blob('#7aea6a', 0.24, 0.3, 0.24, 0, 0.5, 0), blob('#101820', 0.07, 0.1, 0.05, -0.1, 0.56, 0.2), blob('#101820', 0.07, 0.1, 0.05, 0.1, 0.56, 0.2),
  ), litMat);
  add(saucer, prep(new THREE.SphereGeometry(0.62, 10, 5, 0, TAU, 0, Math.PI / 2), C('#8fe8ff')).translate(0, 0.26, 0), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false, transparent: true, opacity: 0.35, depthWrite: false }));
  const beam = add(ufo, beamGeo('#6affc8', 0.35, 1.6).rotateX(Math.PI), glowing());
  beam.visible = false;
  const cow = add(ufo, merge(
    box('#ffffff', 0.8, 0.42, 0.4, 0, 0, 0), box('#2a2a34', 0.26, 0.44, 0.42, -0.12, 0.005, 0), box('#ffffff', 0.3, 0.3, 0.3, 0.52, 0.2, 0),
    box('#ffb0b8', 0.12, 0.16, 0.28, 0.7, 0.13, 0), box('#2a2a34', 0.08, 0.1, 0.44, 0.45, 0.36, 0),
    ...[[-0.3, -0.13], [-0.3, 0.13], [0.3, -0.13], [0.3, 0.13]].map(([x, z]) => box('#e8e8ee', 0.1, 0.32, 0.1, x, -0.34, z)),
  ), litMat);
  cow.visible = false;

  const streaks = [0, 1, 2].map(() => {
    const g = new THREE.BufferGeometry(); // travels along +x; the tail fades out behind
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.5, 0, -26, 0, 0, 0, -0.5, 0, 0, 0.5, 0, 0, -0.5, 0, 1.2, 0, 0], 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
    const m = add(group, g, glowing());
    m.visible = false; m.frustumCulled = false;
    return m;
  });

  // ---------------------------------------------------------------- reactions
  const items = [];
  const item = (name, obj, r, act) => items.push({ name, obj, r, act });
  const bump = (k) => Math.sin(clamp01(k) * Math.PI);
  const there = new THREE.Vector3(), v1 = new THREE.Vector3(), q1 = new THREE.Quaternion(), qId = new THREE.Quaternion(), m4 = new THREE.Matrix4();

  // each planet has its own trick; none while the black hole has hold of it
  const trick = (p, sound, dur, fn, done) => () => {
    if (p.captured || !sched.play('p' + p.i, dur, fn, done)) return;
    sfx(sound, p.home, 0.9);
  };
  let lap = 0;
  const mercuryTrick = trick(mercury, 'gx_zip', 3, (k) => { // the fastest planet: three laps of the Sun in one go
    mercury.angle = lap + smoothstep(0, 1, k) * TAU * 3;
    mercury.spinUp = bump(k) * 10;
    mercury.holder.scale.setScalar(1 + bump(k) * 0.5);
    puff(2, mercury.home, { color: ['#ffffff', '#ffe6a0', '#cfc6bc'], speed: 0.3, size: 0.16, life: 0.8, jitter: 0.3 });
  }, () => { mercury.angle %= TAU; mercury.spinUp = 0; mercury.holder.scale.setScalar(1); });
  item('gx_mercury', mercury.holder, mercury.r, () => { if (!sched.has('p' + mercury.i)) lap = mercury.angle; mercuryTrick(); });

  item('gx_venus', venus.holder, venus.r, trick(venus, 'gx_lava', 3, (k, t) => {
    const b = bump(k);
    magmaMat.color.setRGB(1 + b, 1 + b * 0.8, 1 + b * 0.5);
    venus.holder.scale.setScalar(1 + b * 0.22 + Math.sin(t * 34) * 0.03 * b);
    if (k < 0.75) puff(2, v1.copy(venus.home).addScaledVector(Y, 0.9), { sphere: false, color: ['#ffd23a', '#ff7a1e', '#ff3a1a'], speed: 1.9, up: 6, g: 6, size: 0.17, life: 1.1, jitter: 0.4 });
  }, () => { magmaMat.color.setRGB(1, 1, 1); venus.holder.scale.setScalar(1); }));

  let wet = 0;
  const oceanTrick = trick(ocean, 'gx_splash', 3.4, (k) => {
    ocean.spinUp = bump(k) * 5;
    whaleRig.rotation.y = faceCamera(camera, ocean.home.x, ocean.home.z);
    const a = lerp(-1.25, 1.25, k), h = 0.85 + Math.cos(a * 1.2) * 1.1; // out one side and in at the other
    whale.visible = k < 1;
    whale.scale.setScalar(1.25);
    whale.position.set(Math.sin(a) * h, Math.cos(a) * h, 0.35);
    whale.rotation.z = -a * 1.35;
    const stage = k > 0.84 ? 2 : k > 0.02 ? 1 : 0;
    if (stage > wet) {
      wet = stage;
      if (stage === 2) sfx('gx_splash', ocean.home, 0.6, 1.2);
      puff(18, v1.copy(whale.position).applyAxisAngle(Y, whaleRig.rotation.y).add(ocean.home), { color: ['#ffffff', '#9fe0ff', '#4fb0f0'], speed: 2.4, size: 0.13, life: 0.9, drag: 1 });
    }
  }, () => { whale.visible = false; ocean.spinUp = 0; });
  item('gx_earth', ocean.holder, ocean.r, () => { if (!sched.has('p' + ocean.i)) wet = 0; oceanTrick(); });

  item('gx_moon', moon, 0.3, () => {
    if (ocean.captured || !sched.play('moon', 3.6, (k) => {
      moonFast = bump(k) * 13;
      moon.scale.setScalar(1 + bump(k) * 0.7);
      moon.getWorldPosition(v1);
      puff(1, v1, { color: ['#ffffff', '#d8dce8', '#a8c4ff'], speed: 0.2, size: 0.17, life: 0.9 });
    }, () => { moonFast = 0; moon.scale.setScalar(1); })) return;
    sfx('gx_moon', ocean.home, 0.9);
  });

  item('gx_mars', mars.holder, mars.r, trick(mars, 'gx_dust', 3.6, (k, t) => {
    const b = bump(k);
    mars.spinUp = b * 4;
    dust.visible = k < 1;
    dust.scale.setScalar(Math.max(b * 1.15, TINY));
    dust.rotation.y = t * 4.5;
    mars.holder.scale.setScalar(1 + b * 0.25);
    if (k < 0.8) puff(1, mars.home, { color: ['#e8a070', '#d07848', '#f4c090'], speed: 1.6, size: 0.17, life: 1, jitter: 1.4, drag: 1 });
  }, () => { mars.spinUp = 0; dust.visible = false; dust.rotation.y = 0; mars.holder.scale.setScalar(1); }));

  item('gx_jupiter', giant.holder, giant.r, trick(giant, 'gx_storm', 3.4, (k, t) => {
    const b = bump(k);
    giant.spinUp = b * 9;
    giant.holder.scale.set(1 + b * 0.12, 1 - b * 0.12, 1 + b * 0.12);
    bolts.visible = k < 1 && Math.sin(t * 23) + Math.sin(t * 37) > 0.5;
    bolts.rotation.set(0, faceCamera(camera, giant.home.x, giant.home.z), Math.floor(t * 6) * 1.9);
    if (Math.random() < 0.5) puff(1, giant.home, { color: ['#fff27a', '#ffffff', '#f3b070'], speed: 5, size: 0.16, life: 0.9, jitter: 3 });
  }, () => { giant.spinUp = 0; giant.holder.scale.setScalar(1); bolts.visible = false; bolts.rotation.set(0, 0, 0); }));

  item('gx_saturn', ringed.holder, ringed.reach, trick(ringed, 'gx_rings', 4, (k) => {
    rings.forEach((m, i) => {
      const b = bump(clamp01((k - i * 0.07) / 0.82)), turn = smoothstep(i * 0.07, 0.82 + i * 0.07, k) * TAU;
      m.scale.setScalar(1 + b * (0.35 + i * 0.3));
      m.rotation.set(turn, 0, turn * (i % 2 ? -1 : 1));
      m.position.y = b * (i - 1) * 1.4;
    });
    if (k < 0.8) puff(1, ringed.home, { color: ['#fff0c8', '#f0a890', '#c8b0ff'], speed: 3, size: 0.13, life: 1, jitter: 6 });
  }, () => rings.forEach((m) => { m.scale.setScalar(1); m.rotation.set(0, 0, 0); m.position.y = 0; })));

  let iceChimed = false;
  const iceTrick = trick(ice, 'gx_ice', 3.6, (k, t) => {
    burstIce(k < 0.1 ? 0 : (1 - (1 - clamp01((k - 0.1) / 0.3)) ** 3) * (1 - smoothstep(0.5, 0.95, k)));
    ice.holder.scale.setScalar(k < 0.1 ? 1 + Math.sin(t * 60) * 0.05 : 1);
    ice.spinUp = bump(k) * 3;
    iceHeart.visible = k > 0.1 && k < 0.95;
    iceHeart.scale.setScalar(1 + Math.sin(t * 9) * 0.25);
    if (k > 0.1 && k < 0.2) puff(4, ice.home, { color: ['#ffffff', '#a8e6ff', '#7ff0ff'], speed: 5, size: 0.13, life: 1.1, drag: 1 });
    if (k > 0.93 && !iceChimed) { iceChimed = true; sfx('chime', ice.home, 0.6, 1.4); }
  }, () => { burstIce(0); ice.spinUp = 0; iceHeart.visible = false; ice.holder.scale.setScalar(1); });
  item('gx_uranus', ice.holder, ice.r, () => { if (!sched.has('p' + ice.i)) iceChimed = false; iceTrick(); });

  item('gx_neptune', neptune.holder, neptune.r, trick(neptune, 'gx_wind', 3.8, (k, t) => {
    const b = bump(k);
    neptune.spinUp = b * 12;
    winds.visible = k < 1;
    winds.scale.set(1 + b * 0.35, 1 + b * 0.1, 1 + b * 0.35);
    winds.rotation.y = t * 7;
    neptune.holder.scale.setScalar(1 + b * 0.1);
    if (k < 0.8) puff(1, v1.copy(neptune.home).addScaledVector(Y, 1.2), { sphere: false, color: ['#ffffff', '#bfe8ff', '#8fb4ff'], speed: 1.6, up: 2, g: 5, size: 0.14, life: 1.2, jitter: 1.8 }); // diamond rain
  }, () => { neptune.spinUp = 0; winds.visible = false; winds.rotation.y = 0; neptune.holder.scale.setScalar(1); }));

  item('gx_pluto', pluto.holder, pluto.r, trick(pluto, 'gx_puff', 4.2, (k, t) => { // puffs itself up to planet size, very proud, then goes down like a balloon
    const up = smoothstep(0, 0.32, k), down = smoothstep(0.62, 0.95, k), size = 1 + 3.6 * up * (1 - down);
    const wob = Math.sin(t * 30) * 0.07 * bump((k - 0.6) / 0.38), turn = faceCamera(camera, pluto.home.x, pluto.home.z) - pluto.body.rotation.y;
    pluto.body.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.12; // shows off its heart
    pluto.holder.scale.set(size * (1 + wob), size * (1 - wob), size * (1 + wob));
    pluto.tilt.rotation.z = 0.2 + Math.sin(t * 9) * 0.12 * bump((k - 0.3) / 0.35);
    if (k > 0.3 && k < 0.5) puff(1, pluto.home, { color: ['#ff7aa8', '#ffc0d4', '#fff4e4'], speed: 3.5, size: 0.17, life: 1.1, jitter: 1.5, drag: 1 });
    if (k > 0.62 && k < 0.95) puff(1, pluto.home, { color: ['#ffffff', '#dcb890'], speed: 2.5, size: 0.13, life: 0.6 });
  }, () => { pluto.holder.scale.setScalar(1); pluto.tilt.rotation.z = 0.2; }));

  item('gx_star', star, 2.1, () => {
    if (!sched.play('star', 3, (k, t) => {
      const b = bump(k);
      starBoost = b;
      starBall.scale.setScalar(1 + b * 0.18 + Math.sin(t * 20) * 0.02 * b);
      corona.scale.setScalar(11 * (1 + b * 0.75));
      arcs.visible = k < 1;
      arcs.scale.setScalar(0.5 + b * 1.05);
      arcs.rotation.set(t * 0.5, t * 0.9, 0);
      if (k < 0.6) puff(2, star.position, { color: ['#fff0a0', '#ffb02e', '#ff6a2a'], speed: 7, size: 0.2, life: 1, drag: 0.6 });
    }, () => { starBoost = 0; starBall.scale.setScalar(1); corona.scale.setScalar(11); arcs.visible = false; })) return;
    sfx('gx_flare', star.position, 1);
  });

  // HERO: the nearest free planet spirals in, the hole flares, and out it pops again
  item('gx_blackhole', hole, 3.4, () => {
    if (sched.has('hole')) return;
    const prey = planets.filter((p) => !sched.has('p' + p.i)).sort((a, b) => a.home.distanceTo(BH_POS) - b.home.distanceTo(BH_POS))[0];
    const from = prey ? prey.home.clone().sub(BH_POS) : new THREE.Vector3();
    const r0 = Math.hypot(from.x, from.z), a0 = Math.atan2(from.z, from.x);
    let stage = 0;
    if (prey) prey.captured = true;
    sfx('gx_swallow', BH_POS, 1);
    sched.play('hole', 8.4, (k, t) => {
      const fall = clamp01(t / 4.2), flare = t < 4.2 ? fall * 0.35 : 1 - smoothstep(4.6, 8.2, t);
      accFast = t < 4.2 ? fall * 6 : flare * 9;
      accretion.scale.setScalar(1 + flare * 0.35);
      halo.scale.setScalar(1 + flare * 0.3);
      halo.material.color.setScalar(1 + flare * 1.4);
      accretion.material.color.setScalar(1 + flare);
      jets.visible = t > 4.2 && t < 7.2;
      const j = Math.max(bump((t - 4.2) / 3), TINY);
      jets.scale.set(j, 15 * j, j);
      if (t < 4.2) { // falling in: stretched towards the hole, three turns, ever faster
        const e = fall ** 1.7, r = r0 * (1 - e), a = a0 + fall ** 2.6 * TAU * 2.75;
        there.set(Math.cos(a) * r, from.y * (1 - e) ** 1.4, Math.sin(a) * r).add(BH_POS);
        if (prey) {
          const h = prey.holder, s = Math.max(1 - fall ** 3, TINY);
          h.position.copy(there);
          m4.lookAt(BH_POS, there, Y); q1.setFromRotationMatrix(m4);
          h.quaternion.copy(qId).slerp(q1, smoothstep(0, 0.5, fall));
          h.scale.set(s * (1 - fall * 0.45), s * (1 - fall * 0.45), s * (1 + fall * 1.3));
        }
        if (Math.random() < 0.7) puff(1, there, { color: ['#ffd08a', '#ff8a3a', '#ff5aa0'], speed: 0.6, size: 0.2, life: 0.9, jitter: 0.8 });
        return;
      }
      if (stage === 0) { stage = 1; sfx('gx_spit', BH_POS, 1); if (prey) prey.holder.visible = false; puff(40, BH_POS, { color: ['#ffffff', '#ffd08a', '#ff8a3a', '#9fd4ff'], speed: 9, size: 0.26, life: 1.3, drag: 0.7 }); }
      if (t < 5.4 || !prey) return;
      if (stage === 1) { stage = 2; prey.holder.visible = true; prey.holder.quaternion.identity(); sfx('plip', BH_POS, 1, 0.7); }
      const e = smoothstep(5.4, 8.2, t), back = 1 - (1 - clamp01((t - 5.4) / 2.8)) ** 2.4;
      prey.holder.position.lerpVectors(BH_POS, prey.home, back);
      prey.holder.position.y += bump(back) * 4;
      prey.holder.scale.setScalar(Math.max(smoothstep(0, 0.45, back) * (1 + Math.sin(e * 22) * 0.16 * (1 - e)), TINY));
      prey.spinUp = (1 - e) * 14;
      if (Math.random() < 0.6 && e < 0.8) puff(1, prey.holder.position, { color: ['#ffffff', '#9fd4ff', '#ffd08a'], speed: 0.6, size: 0.18, life: 0.8, jitter: 1 });
    }, () => {
      accFast = 0; accretion.scale.setScalar(1); halo.scale.setScalar(1);
      halo.material.color.setScalar(1); accretion.material.color.setScalar(1); jets.visible = false;
      if (prey) { prey.captured = false; prey.spinUp = 0; prey.holder.visible = true; prey.holder.scale.setScalar(1); prey.holder.quaternion.identity(); prey.holder.position.copy(prey.home); }
    });
  });

  item('gx_comet', comet, 0.8, () => {
    const a0 = cometA;
    if (!sched.play('comet', 5, (k) => {
      cometA = a0 + smoothstep(0, 1, k) * TAU; // one whole extra lap
      tail.scale.set(1 + bump(k) * 0.8, 11 + bump(k) * 8, 1 + bump(k) * 0.8);
      comet.position.copy(cometAt(cometA, v1));
      puff(2, comet.position, { color: ['#ffffff', '#62d4ff', '#a8f0ff'], speed: 0.8, size: 0.2, life: 1.2, jitter: 0.6 });
    }, () => { cometA %= TAU; tail.scale.set(1, 11, 1); })) return;
    sfx('gx_whoosh', comet.position, 1);
  });

  item('gx_ufo', ufo, 1.5, () => {
    if (!sched.play('ufo', 5, (k, t) => {
      const on = smoothstep(0, 0.12, k) * (1 - smoothstep(0.86, 0.97, k));
      beam.visible = cow.visible = on > 0.01;
      beam.scale.set(Math.max(on, TINY), Math.max(on * 5.5, TINY), Math.max(on, TINY));
      cow.position.y = -0.4 - 3.4 * bump(clamp01((k - 0.08) / 0.8)); // the cow is lent, not given
      cow.rotation.set(Math.sin(t * 2) * 0.4, t * 2.4, Math.sin(t * 3) * 0.5);
      cow.scale.setScalar(Math.max(smoothstep(0.08, 0.25, k) * (1 - smoothstep(0.74, 0.88, k)) * 1.25, TINY));
      saucer.rotation.z = Math.sin(t * 9) * 0.16 * bump(k);
      if (Math.random() < 0.35) puff(1, v1.copy(ufo.position).addScaledVector(Y, -2.5), { color: ['#6affc8', '#ffffff'], speed: 0.6, size: 0.1, life: 0.8, jitter: 2.2 });
    }, () => { beam.visible = cow.visible = false; saucer.rotation.z = 0; })) return;
    sfx('gx_ufo', ufo.position, 0.9);
  });

  item('gx_pulsar', pulsar, 0.9, () => {
    if (!sched.play('pulsar', 3.6, (k, t) => {
      const b = bump(k);
      pulsarFast = b * 15;
      pulsarBeams.scale.setScalar(1 + b * 0.9);
      pulsarBall.scale.setScalar(1 + b * (0.35 + 0.25 * Math.sin(t * 26)));
      if (Math.random() < 0.5) puff(1, pulsar.position, { color: ['#ffffff', '#8ab8ff', '#c0a0ff'], speed: 6, size: 0.15, life: 1 });
    }, () => { pulsarFast = 0; pulsarBeams.scale.setScalar(1); pulsarBall.scale.setScalar(1); })) return;
    sfx('gx_pulsar', pulsar.position, 0.9);
  });

  function coreWave() {
    if (!sched.play('core', 3.4, (k) => {
      galBoost = k < 0.12 ? k / 0.12 : (1 - (k - 0.12) / 0.88) ** 1.5;
      waveRing.visible = k < 1;
      waveRing.scale.setScalar(Math.max((1 - (1 - k) ** 1.6) * GAL_R, TINY));
      waveRing.material.color.setScalar(1 - k);
    }, () => { galBoost = 0; waveRing.visible = false; })) return;
    sfx('gx_wave', null, 0.9);
  }
  function nebulaFlash() {
    if (!sched.play('nebula', 3, (k, t) => {
      nebBoost = bump(k) * (0.7 + 0.5 * Math.sin(t * 19) * Math.sin(t * 7));
      if (Math.random() < 0.35 && k < 0.8) puff(1, nebula.position, { color: ['#ffffff', '#ffb0dc', '#a0f4ff'], speed: 6, size: 1.1, life: 1.2, jitter: 50 });
    }, () => { nebBoost = 0; })) return;
    sfx('gx_nebula', null, 0.9);
  }
  function beltRush(p) {
    puff(12, p, { color: ['#a08c80', '#c4aa90', '#ffe0b0'], speed: 3, size: 0.15, life: 0.9, drag: 1 });
    if (!sched.play('belt', 2.8, (k, t) => {
      beltFast = bump(k) * 1.5;
      belt.scale.setScalar(1 + bump(k) * 0.08);
      belt.rotation.x = Math.sin(t * 7) * 0.09 * bump(k); belt.rotation.z = Math.cos(t * 7) * 0.09 * bump(k); // wobbles like a dropped coin
    }, () => { beltFast = 0; belt.scale.setScalar(1); belt.rotation.x = belt.rotation.z = 0; })) return;
    sfx('gx_rocks', p, 0.9);
  }
  const ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
  function shootingStar(o, d) {
    const i = streaks.findIndex((s, n) => !sched.has('streak' + n));
    if (i < 0) return;
    const m = streaks[i], mid = o.clone().addScaledVector(d, 130), a = -0.35 - Math.random() * 0.5, side = Math.random() < 0.5 ? -1 : 1;
    az.copy(d).negate();
    ax.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(Math.cos(a) * side).addScaledVector(ay.setFromMatrixColumn(camera.matrixWorld, 1), Math.sin(a));
    ay.crossVectors(az, ax).normalize(); ax.crossVectors(ay, az).normalize();
    m.quaternion.setFromRotationMatrix(m4.makeBasis(ax, ay, az));
    const dir = ax.clone();
    sfx('gx_meteor', null, 0.8);
    sched.play('streak' + i, 1.1, (k) => {
      m.visible = k < 1;
      m.position.copy(mid).addScaledVector(dir, lerp(-30, 42, k));
      m.scale.set(Math.max(bump(k), TINY), 0.4 + bump(k), 1);
      if (Math.random() < 0.6) puff(1, m.position, { color: ['#ffffff', '#ffe6a0', '#a8d8ff'], speed: 1.5, size: 0.45, life: 0.7 });
    }, () => { m.visible = false; });
  }

  // ---------------------------------------------------------------- tapping
  // Spheres rather than triangles: cheap, and forgiving for things that move.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), wp = new THREE.Vector3(), ball = new THREE.Sphere(), plane = new THREE.Plane();
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    ray.setFromCamera(ndc.set((px / w) * 2 - 1, 1 - (py / h) * 2), camera);
    const perUnit = h / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)); // pixels per unit at distance 1
    let hit = null, hitAt = Infinity, near = null, best = 50;
    for (const it of items) {
      it.obj.getWorldPosition(wp);
      const away = wp.distanceTo(camera.position), at = ray.ray.intersectSphere(ball.set(wp, it.r), v1);
      if (at) { const d = at.distanceTo(camera.position); if (d < hitAt) { hitAt = d; hit = it; } continue; }
      wp.project(camera);
      if (wp.z > 1) continue;
      const d = Math.hypot(((wp.x + 1) / 2) * w - px, ((1 - wp.y) / 2) * h - py);
      const gap = Math.min(d, Math.max(d - (it.r * perUnit) / away, 0) * 2); // from the centre, or twice from the rim
      if (gap < best) { best = gap; near = it; }
    }
    const it = hit || near;
    if (it) { it.act(); return it.name; }

    const { origin, direction } = ray.ray;
    let p = ray.ray.intersectPlane(plane.set(Y, 0), wp);
    if (p) { const r = Math.hypot(p.x, p.z); if (r > BELT[0] - 0.4 && r < BELT[1] + 0.4) { beltRush(p.clone()); return 'gx_belt'; } }
    v1.set(0, 0, 1).applyQuaternion(galaxy.quaternion);
    p = ray.ray.intersectPlane(plane.setFromNormalAndCoplanarPoint(v1, galaxy.position), wp);
    if (p && p.distanceTo(galaxy.position) < GAL_R * 0.62) { coreWave(); return 'gx_core'; }
    if (ray.ray.distanceToPoint(nebula.position) < 34 && v1.copy(nebula.position).sub(origin).dot(direction) > 0) { nebulaFlash(); return 'gx_nebula'; }
    shootingStar(origin, direction);
    return 'gx_meteor';
  }

  // ---------------------------------------------------------------- per frame
  function update(dt, t) {
    for (const p of planets) {
      p.angle += p.speed * dt;
      along(p, p.angle, p.home);
      if (!p.captured) p.holder.position.copy(p.home);
      p.body.rotation.y += (p.spin + p.spinUp) * dt;
    }
    clouds.rotation.y -= (0.12 + ocean.spinUp) * dt;
    moonA += (0.9 + moonFast) * dt;
    moon.position.set(Math.cos(moonA) * 1.75, 0, -Math.sin(moonA) * 1.75);
    belt.rotation.y += (0.03 + beltFast) * dt;
    disc.rotation.z -= 0.012 * dt * (1 + galBoost * 6);
    starBall.rotation.y += 0.12 * dt;
    accretion.rotation.z += (0.7 + accFast) * dt;
    pulsarBeams.rotation.y += (1.4 + pulsarFast) * dt;
    if (!sched.has('comet')) cometA += 0.05 * dt;
    comet.position.copy(cometAt(cometA, v1));
    ufo.position.set(11 + Math.sin(t * 0.31) * 3, 6.6 + Math.sin(t * 0.9) * 0.5, 11 + Math.cos(t * 0.23) * 2.5);
    saucer.rotation.y += 0.9 * dt;

    sched.update(dt);
    parts.step(dt);

    comet.quaternion.setFromUnitVectors(Y, v1.copy(comet.position).normalize()); // tail streams away from the star
    halo.lookAt(camera.position);
    const g = galI * (1 + galBoost * 0.9);
    haze.material.color.setScalar(g);
    core.material.color.set('#ffc070').multiplyScalar(g * 0.5);
    core.scale.setScalar(44 * (1 + galBoost * 0.5));
    for (const p of galPoints) p.material.color.setScalar(g);
    nebMat.color.copy(nebTint).multiplyScalar(0.8 + nebBoost * 1.6);
    nebPoints.material.color.setScalar(1 + nebBoost * 2);
    starLight.intensity = starI * (1 + starBoost * 0.8);
  }
  tail.scale.set(1, 11, 1);
  pulsarBeams.children[0].scale.set(1, 7, 1);
  update(0, 0); // everything in place before the first tap or frame

  const note = (n) => 440 * 2 ** ((n - 69) / 12);
  const bellish = (s, at, n, vol, dur) => { s.tone({ at, dur, f: note(n), vol }); s.tone({ at, dur: dur * 0.6, f: note(n) * 2.76, vol: vol * 0.25 }); };
  const PAD = 16;

  return {
    group, presets: PRESETS,
    camera: { pos: [0, 14, 43], target: [0, 2, 0], minDistance: 14, maxDistance: 75, maxPolarAngle: Math.PI - 0.3 },
    fog: { near: 600, far: 1200, color: 'horizon' },
    joins: ['gx_mercury', 'gx_venus', 'gx_earth', 'gx_moon', 'gx_mars', 'gx_jupiter', 'gx_saturn', 'gx_uranus', 'gx_neptune', 'gx_pluto', 'gx_star', 'gx_blackhole', 'gx_comet', 'gx_ufo', 'gx_pulsar', 'gx_core', 'gx_nebula', 'gx_belt', 'gx_meteor'],
    loopNames: ['gx_pad'],
    sounds: {
      gx_pad: [PAD, 0.1, 0, (s) => {
        // A quarter cycle over at the loop point, so the host's one-second blend stays level
        const f = (n) => (Math.round(note(n) * (PAD - 1)) + 0.25) / (PAD - 1);
        [[38, 0.6], [45, 0.42], [50, 0.25]].forEach(([n, vol]) => s.tone({ dur: PAD, f: f(n), vol, env: [[0, 1], [PAD, 1]] }));
        [[57, 0], [62, 2.5], [66, 5], [64, 7.5], [69, 9]].forEach(([n, at]) => s.tone({ at: at + 0.6, dur: 5.5, type: 'triangle', f: note(n), low: 900, vol: 0.2, vib: [0.4, 1.2], env: [[2.4, 1], [3.4, 0.9], [5.4, 0]] }));
        s.noise({ dur: PAD, type: 'lowpass', f: 260, vol: 0.12, env: [[0, 1], [PAD, 1]] });
      }],
      gx_swallow: [4.4, 0.9, 0, (s) => {
        s.tone({ dur: 4.3, type: 'sawtooth', f: [[0, 260], [4.2, 32]], low: 700, vib: [7, 9], vol: 0.6, env: [[0.3, 0.4], [3.6, 1], [4.3, 0]] });
        s.noise({ dur: 4.3, f: [[0, 2200], [4.2, 120]], q: 1.4, vol: 0.8, env: [[0.5, 0.3], [3.8, 1], [4.3, 0]], flutter: [11, 0.4] });
      }],
      gx_spit: [2.4, 1, 0, (s) => {
        s.tone({ dur: 0.9, f: [[0, 130], [0.8, 32]], vol: 1, attack: 0.002 });
        s.noise({ dur: 1.4, type: 'lowpass', f: [[0, 3400], [1.3, 180]], vol: 0.8, attack: 0.002 });
        s.tone({ at: 1.15, dur: 0.5, f: [[0, 180], [0.4, 900]], vol: 0.6 }); // pop!
        [74, 78, 81, 86].forEach((n, i) => bellish(s, 1.4 + i * 0.09, n, 0.25, 0.7));
      }],
      gx_zip: [3, 0.55, 0.03, (s) => {
        s.tone({ dur: 2.9, type: 'triangle', f: [[0, 220], [1.5, 1100], [2.8, 260]], vib: [12, 25], vol: 0.45, env: [[0.3, 0.6], [1.5, 1], [2.9, 0]] });
        [0.55, 1.2, 1.75].forEach((at) => s.noise({ at, dur: 0.55, f: [[0, 700], [0.25, 3200], [0.5, 700]], q: 1.4, vol: 0.7, env: [[0.25, 1], [0.55, 0]] }));
      }],
      gx_dust: [3.6, 0.6, 0.05, (s) => {
        s.noise({ dur: 3.5, f: [[0, 260], [1.6, 1100], [3.4, 240]], q: 1.1, vol: 0.9, env: [[1, 1], [2.4, 0.8], [3.5, 0]], flutter: [7, 0.4] });
        [62, 65, 69, 65].forEach((n, i) => s.tone({ at: 0.5 + i * 0.5, dur: 0.6, type: 'triangle', f: note(n), vib: [6, 8], vol: 0.25 }));
      }],
      gx_puff: [4.2, 0.55, 0.03, (s) => {
        s.tone({ dur: 1.4, type: 'triangle', f: [[0, 150], [1.3, 640]], vib: [9, 12], vol: 0.5, env: [[0.2, 0.7], [1.2, 1], [1.4, 0]] });
        [69, 73, 76, 81].forEach((n, i) => bellish(s, 1.4 + i * 0.13, n, 0.3, 0.9));
        s.tone({ at: 2.6, dur: 1.4, type: 'sawtooth', f: [[0, 420], [0.7, 240], [1.35, 90]], low: 900, vib: [24, 60], vol: 0.4, env: [[0.05, 1], [1.1, 0.7], [1.4, 0]] });
        s.noise({ at: 2.6, dur: 1.4, f: [[0, 1800], [1.3, 500]], q: 1, vol: 0.35, env: [[0.05, 1], [1.4, 0]], flutter: [24, 0.5] });
      }],
      gx_wind: [3.8, 0.55, 0.04, (s) => {
        s.noise({ dur: 3.7, f: [[0, 500], [1.2, 2000], [2, 1100], [2.7, 2300], [3.6, 400]], q: 3, vol: 1, env: [[0.8, 1], [2.8, 0.9], [3.7, 0]] });
        for (let i = 0; i < 14; i++) bellish(s, 0.8 + i * 0.16, [81, 85, 88, 93][i % 4], 0.12, 0.4);
      }],
      gx_lava: [3, 0.8, 0.06, (s) => {
        s.tone({ dur: 2.9, type: 'sawtooth', f: [[0, 48], [0.6, 72], [2.8, 40]], low: 300, vib: [11, 6], vol: 0.8, env: [[0.2, 1], [2, 0.7], [2.9, 0]] });
        s.noise({ dur: 2.8, type: 'lowpass', f: [[0, 300], [0.4, 1200], [2.6, 200]], vol: 0.7, env: [[0.15, 1], [2.8, 0]], flutter: [17, 0.4] });
        for (let i = 0; i < 12; i++) { const f = 120 + Math.random() * 200; s.tone({ at: 0.2 + Math.random() * 2, dur: 0.12, f: [[0, f], [0.1, f * 2]], vol: 0.35 }); }
      }],
      gx_splash: [2, 0.65, 0.08, (s) => {
        s.noise({ dur: 0.8, f: [[0, 2600], [0.7, 600]], q: 0.6, vol: 1 });
        s.tone({ at: 0.35, dur: 1.4, type: 'triangle', f: [[0, 210], [0.5, 420], [0.9, 300], [1.35, 520]], vib: [5, 14], vol: 0.5, env: [[0.2, 1], [1, 0.8], [1.4, 0]] }); // whale song
      }],
      gx_moon: [3.4, 0.5, 0.03, (s) => {
        s.tone({ dur: 3.3, f: [[0, 260], [1.6, 1250], [3.2, 260]], vib: [9, 30], vol: 0.5, env: [[0.3, 0.7], [1.7, 1], [3.3, 0]] });
        [62, 66, 69, 74, 78, 74, 69, 66].forEach((n, i) => bellish(s, 0.3 + i * 0.3, n + 12, 0.2, 0.5));
      }],
      gx_storm: [3.4, 0.85, 0.05, (s) => {
        s.noise({ dur: 3.3, f: [[0, 300], [1.4, 900], [3.2, 250]], q: 0.8, vol: 0.6, env: [[0.8, 1], [2.2, 0.8], [3.3, 0]], flutter: [6, 0.3] });
        [0.25, 1, 1.9].forEach((at) => { s.noise({ at, dur: 0.12, type: 'highpass', f: 2600, vol: 0.8, attack: 0.001 }); s.noise({ at: at + 0.05, dur: 1.1, type: 'lowpass', f: [[0, 500], [1, 80]], vol: 1, attack: 0.01 }); });
      }],
      gx_rings: [3.8, 0.55, 0.02, (s) => {
        [57, 64, 69].forEach((n, i) => s.tone({ at: i * 0.22, dur: 3, f: [[0, note(n)], [1.4, note(n + 12)], [2.9, note(n)]], vib: [5, 6], vol: 0.3, env: [[0.4, 1], [2, 0.8], [3, 0]] }));
        [81, 85, 88].forEach((n, i) => bellish(s, 3 + i * 0.07, n, 0.3, 0.6));
      }],
      gx_ice: [2, 0.65, 0.05, (s) => {
        s.noise({ at: 0.3, dur: 0.25, type: 'highpass', f: 3000, vol: 0.9, attack: 0.001 });
        for (let i = 0; i < 22; i++) s.tone({ at: 0.32 + Math.random() ** 2 * 1.3, dur: 0.25, f: 1800 + Math.random() * 3600, vol: 0.22, attack: 0.001 });
      }],
      gx_flare: [3, 0.8, 0.03, (s) => {
        s.noise({ dur: 2.9, f: [[0, 300], [0.8, 1800], [2.8, 300]], q: 0.6, vol: 0.9, env: [[0.6, 1], [2.9, 0]], flutter: [13, 0.35] });
        [50, 57, 62].forEach((n) => s.tone({ dur: 2.8, type: 'sawtooth', f: note(n), low: 1000, vol: 0.22, env: [[0.7, 1], [2.8, 0]] }));
      }],
      gx_whoosh: [4.6, 0.65, 0.04, (s) => {
        s.noise({ dur: 4.5, f: [[0, 400], [2.2, 3200], [4.4, 400]], q: 1.3, vol: 1, env: [[2, 1], [4.5, 0]] });
        for (let i = 0; i < 16; i++) s.tone({ at: 0.6 + Math.random() * 3.2, dur: 0.3, f: 2200 + Math.random() * 2600, vol: 0.1 });
      }],
      gx_ufo: [4.8, 0.5, 0.03, (s) => {
        s.tone({ dur: 4.7, type: 'triangle', f: [[0, 320], [0.8, 620], [3.8, 620], [4.6, 300]], vib: [6, 70], vol: 0.6, env: [[0.3, 1], [4, 0.8], [4.7, 0]] });
        s.tone({ at: 1.7, dur: 0.9, type: 'sawtooth', f: [[0, 170], [0.3, 230], [0.85, 140]], low: 700, vib: [6, 5], vol: 0.7, env: [[0.12, 1], [0.6, 0.8], [0.9, 0]] }); // moo
      }],
      gx_pulsar: [3.6, 0.55, 0, (s) => {
        for (let t = 0, gap = 0.34; t < 3.4; t += gap) { s.tone({ at: t, dur: 0.05, f: 1500, vol: 0.6, attack: 0.001 }); s.tone({ at: t, dur: 0.09, f: 190, vol: 0.8, attack: 0.001 }); gap = t < 1.7 ? Math.max(gap * 0.84, 0.06) : Math.min(gap * 1.14, 0.34); }
      }],
      gx_wave: [3.8, 0.7, 0, (s) => {
        s.tone({ dur: 3.4, f: [[0, 45], [0.4, 90], [3.2, 40]], vol: 0.9, env: [[0.15, 1], [3.4, 0]] });
        [62, 66, 69, 73, 76, 81].forEach((n, i) => bellish(s, 0.1 + i * 0.16, n, 0.3, 2));
      }],
      gx_nebula: [3, 0.55, 0.03, (s) => {
        [66, 69, 73, 76].forEach((n, i) => s.tone({ at: i * 0.12, dur: 2.5, type: 'triangle', f: note(n), low: 1800, vib: [4, 5], vol: 0.25, env: [[0.5, 1], [2.5, 0]] }));
        s.noise({ dur: 2.6, type: 'highpass', f: 3500, vol: 0.2, env: [[0.4, 1], [2.6, 0]], flutter: [15, 0.6] });
      }],
      gx_rocks: [2.2, 0.65, 0.08, (s) => { for (let i = 0; i < 22; i++) { const at = Math.random() * 1.8, f = 240 + Math.random() * 520; s.tone({ at, dur: 0.1, f: [[0, f], [0.08, f * 0.7]], vol: 0.5, attack: 0.001 }); s.noise({ at, dur: 0.05, f: 1600, vol: 0.4, attack: 0.001 }); } }],
      gx_meteor: [1.4, 0.45, 0.1, (s) => { s.tone({ dur: 1.1, f: [[0, 2600], [1, 700]], vol: 0.4, env: [[0.08, 1], [1.1, 0]] }); s.noise({ dur: 1.1, f: [[0, 5000], [1, 1200]], q: 1, vol: 0.5, env: [[0.2, 1], [1.1, 0]] }); bellish(s, 0.5, 90, 0.2, 0.8); }],
    },

    onLighting(cur) {
      colourDome(cur.colors);
      lineMat.color.copy(cur.colors.line);
      nebTint.copy(cur.colors.nebTint);
      galI = cur.nums.galI; starI = cur.nums.starI;
    },
    onTime() { audio.setBeds(['gx_pad']); },
    busy: () => sched.busy(),
    reset() { quiet = true; sched.update(1000); quiet = false; }, // run every animation to its end state
    tap, update,
    debug: { items, planets, sched, galaxy, nebula, streaks, hole, rings, iceGeo, iceHome, belt },

    dispose() {
      parts.dispose();
      disposeObject(group); // every material and texture here is this scene's own
      softDot.dispose();
      audio.setBeds([]);
    },
  };
}
