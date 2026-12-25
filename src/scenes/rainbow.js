// A glowing rainbow race track floating in space. Six toy karts (fox, robot, frog, astronaut,
// penguin, bunny) race a banked figure-of-eight that crosses over itself, changing lanes to
// overtake. Tap a kart for a jump, a spin and a rainbow trail; tap the arch for a 3-2-1 launch.
//
// Kept cheap for the panel's GPU: the whole track is one unlit draw whose shimmer is only a
// scrolling texture offset, and the wheels, kart shadows, floating stars and crowd are one
// instanced draw each. Nothing casts a shadow, because nothing here has ground to land one on.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, makeRand, prep, paint, jitter, mesh,
  flatMat, mergeGeometries, blob, box, tube, cone,
  bubble, hidden, makeParticles, makeScheduler, disposeObject, TAU, TINY,
} from '../kit.js';

// Extra keys: bottom (sky below), nebA/nebB (nebula tints), nebI (how strong),
// track (track tint), under (kart underglow: 0 = dark contact shadow, 1 = neon).
const PRESETS = {
  day: {
    top: '#6d9cf2', horizon: '#ffcfe6', el: 52, az: 60, discEl: 9, sun: '#fff3e0', sunI: 2.3, disc: '#fff8d8', discShow: 1,
    hemiSky: '#ffffff', hemiGround: '#c9b6ee', hemiI: 1.5, stars: 1, glow: 0.2,
    bottom: '#8fc4f4', nebA: '#fff0c8', nebB: '#b99cf5', nebI: 0.75, track: '#f6f6f6', under: 0,
  },
  sunset: {
    top: '#25104f', horizon: '#d8509a', el: 30, az: -40, discEl: 5, sun: '#ffb48a', sunI: 2.2, disc: '#ffd9a0', discShow: 1,
    hemiSky: '#ffd0ea', hemiGround: '#a878e0', hemiI: 2.1, stars: 1, glow: 0.35,
    bottom: '#32135f', nebA: '#ff6fb0', nebB: '#6a35d8', nebI: 0.7, track: '#ffeef8', under: 0.55,
  },
  night: {
    top: '#010106', horizon: '#070718', el: 48, az: 30, discEl: 8, sun: '#d6dcff', sunI: 0.9, disc: '#e6ecff', discShow: 1,
    hemiSky: '#dedcff', hemiGround: '#a08cdc', hemiI: 1.8, stars: 1, glow: 0.05,
    bottom: '#010104', nebA: '#1b0f3c', nebB: '#04202e', nebI: 0.6, track: '#ffffff', under: 1,
  },
};

const BANDS = ['#ff3348', '#ff8a1f', '#ffe135', '#3fdc55', '#27c8f5', '#4a63ff', '#b44cff'];
const CONFETTI = [...BANDS, '#ffffff'];

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(77);
  const jit = (color, amt = 0.06) => jitter(color, amt, rand);
  const sched = makeScheduler();
  const parts = makeParticles(group, 280);
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const mod = (a, n) => ((a % n) + n) % n;
  const mat4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), one = V(1, 1, 1);

  // ---------------------------------------------------------------- the track's centre line
  // Sampled once into arrays: position p, tangent t, side s (points left), up u. The frame is
  // built from world-up at every sample and then banked, so it can never twist or jump at the seam.
  const HALF = 2.85, N = 256;
  // Each end is a round loop, so every lane has a sane turning circle; the heights make the ride.
  const loopEnd = (heights, side) => heights.map((y, i) => {
    const a = [-128, -80, -27, 27, 80, 128][i] * Math.PI / 180;
    return V(side * (9.2 + Math.cos(a) * 8.4), y, Math.sin(a) * 8.4);
  });
  // A few rounds of neighbour averaging take the pinches out, so no lane has a sudden hairpin.
  let spine = new THREE.CatmullRomCurve3([
    V(0, 6.6, 0), ...loopEnd([5.3, 3.2, 1, 1.4, 1.7, 0.9], 1), V(0, 0, 0), ...loopEnd([0.7, 2, 3.6, 4.3, 5, 6.1], -1),
  ], true, 'centripetal').getSpacedPoints(60).slice(0, 60);
  for (let n = 0; n < 6; n++) spine = spine.map((p, i) => p.clone().multiplyScalar(0.5).addScaledVector(spine[(i + 1) % 60], 0.25).addScaledVector(spine[(i + 59) % 60], 0.25));
  const curve = new THREE.CatmullRomCurve3(spine, true, 'centripetal');
  curve.arcLengthDivisions = 800;
  const LEN = curve.getLength();
  const track = { p: [], t: [], s: [], u: [], k: [] };
  {
    const UP = V(0, 1, 0), raw = [];
    for (let i = 0; i < N; i++) { track.p.push(curve.getPointAt(i / N)); track.t.push(curve.getTangentAt(i / N).normalize()); }
    for (let i = 0; i < N; i++) {
      const s0 = V().crossVectors(UP, track.t[i]).normalize();
      raw.push(V().subVectors(track.t[(i + 1) % N], track.t[(i + N - 1) % N]).dot(s0) / (2 * LEN / N));
    }
    for (let i = 0; i < N; i++) {
      let k = 0;
      for (let j = -9; j <= 9; j++) k += raw[mod(i + j, N)] / 19;
      const bank = Math.max(-0.42, Math.min(0.42, k * 3.4));
      const s0 = V().crossVectors(UP, track.t[i]).normalize(), u0 = V().crossVectors(track.t[i], s0);
      track.k.push(k);
      track.u.push(u0.clone().multiplyScalar(Math.cos(bank)).addScaledVector(s0, Math.sin(bank)));
      track.s.push(V().crossVectors(track.u[i], track.t[i]).normalize());
    }
  }
  const frame = () => ({ p: V(), t: V(), s: V(), u: V(), k: 0 });
  function trackAt(dist, o) {
    const f = mod(dist, LEN) / LEN * N, i = Math.floor(f) % N, j = (i + 1) % N, a = f - Math.floor(f);
    for (const key of ['p', 't', 's', 'u']) o[key].lerpVectors(track[key][i], track[key][j], a);
    o.k = lerp(track.k[i], track.k[j], a);
    return o;
  }
  const at = (o, off, h, v) => v.copy(o.p).addScaledVector(o.s, off).addScaledVector(o.u, h);
  // where along the lap is the point nearest to v (used for taps and to place things)
  function nearestDist(v) {
    let best = 1e9, bi = 0;
    for (let i = 0; i < N; i++) { const d = v.distanceToSquared(track.p[i]); if (d < best) { best = d; bi = i; } }
    return bi / N * LEN;
  }

  // ---------------------------------------------------------------- track mesh (one draw call)
  // The texture holds the seven bands plus an eighth pale column for the rails. It stores linear
  // values itself, because sRGB textures lose their mipmaps on WebGL 1.
  function makeTrackTexture() {
    const W = 128, H = 64, data = new Uint8Array(W * H * 4), cols = [...BANDS, '#f4f2ff'].map(C);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const b = Math.floor(x / 16), rail = b === 7, c = cols[b];
      const wave = 0.5 + 0.5 * Math.sin((y / H + (rail ? 0 : x / 112 * 0.5)) * TAU);
      let k = rail ? (y % 32 < 16 ? 1 : 0.42) : 0.7 + 0.3 * wave, w = rail ? 0 : wave * wave * wave * 0.22;
      if (!rail && x % 16 === 0 && b > 0) w = Math.max(w, 0.35);              // thin light seam between bands
      const i = (y * W + x) * 4;
      data[i] = 255 * lerp(c.r * k, 1, w); data[i + 1] = 255 * lerp(c.g * k, 1, w); data[i + 2] = 255 * lerp(c.b * k, 1, w); data[i + 3] = 255;
    }
    const t = new THREE.DataTexture(data, W, H);
    t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.needsUpdate = true;
    return t;
  }
  const SEG = 180, REPEAT = 12;
  const trackMat = new THREE.MeshBasicMaterial({ map: makeTrackTexture(), vertexColors: true, side: THREE.DoubleSide, fog: false });
  // cross-section strips: [offset, height, u] -> [offset, height, u], brightness
  const E = 0.32, RAIL = 0.94;
  const STRIPS = [
    // the road itself is split four ways: on a twisting bank one wide strip would fold visibly
    ...[0, 1, 2, 3].map((i) => [i, i + 1].map((j) => [HALF * (1 - j / 2), 0, 0.004 + 0.867 * j / 4]).concat(1)),
    [[-HALF, 0, RAIL], [-HALF - E, 0.5, RAIL], 1],
    [[-HALF - E, 0.5, RAIL], [-HALF - E, -0.35, RAIL], 0.8],
    [[-HALF - E, -0.35, 0.871], [HALF + E, -0.35, 0.004], 0.4],
    [[HALF + E, -0.35, RAIL], [HALF + E, 0.5, RAIL], 0.8],
    [[HALF + E, 0.5, RAIL], [HALF, 0, RAIL], 1],
  ];
  const trackGeo = new THREE.BufferGeometry();
  const baseGlow = [], ringOf = [];
  {
    const pos = [], uv = [], col = [], idx = [], o = frame(), v = V();
    for (const [a, b, glow] of STRIPS) {
      const base = pos.length / 3;
      for (let i = 0; i <= SEG; i++) {
        trackAt(i / SEG * LEN, o);
        for (const e of [a, b]) { at(o, e[0], e[1], v); pos.push(v.x, v.y, v.z); uv.push(e[2], i / SEG * REPEAT); col.push(glow, glow, glow); baseGlow.push(glow); ringOf.push(i); }
        if (i < SEG) { const q = base + i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      }
    }
    trackGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    trackGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    trackGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    trackGeo.setIndex(idx);
  }
  const trackMesh = new THREE.Mesh(trackGeo, trackMat);
  group.add(trackMesh);

  // A ring of light running both ways round the track from where it was touched.
  const pulses = [];
  function stepPulses(dt) {
    if (!pulses.length) return;
    for (let i = pulses.length - 1; i >= 0; i--) if ((pulses[i].t += dt / 2.4) >= 1) pulses.splice(i, 1);
    const c = trackGeo.attributes.color, ring = new Float32Array(SEG + 1);
    for (const p of pulses) for (let i = 0; i <= SEG; i++) {
      const d = Math.abs(mod(i / SEG * LEN - p.s + LEN / 2, LEN) - LEN / 2) - p.t * LEN / 2;
      ring[i] += Math.exp(-d * d / 5) * (1.6 - p.t);
    }
    for (let i = 0; i < c.count; i++) {
      const dim = pulses.length ? 0.72 : 1, g = baseGlow[i] * (dim + ring[ringOf[i]] * 1.5);
      c.setXYZ(i, g, g, g);
    }
    c.needsUpdate = true;
  }

  // Flat shapes painted on the road follow its curve: build them from (distance, offset) corners.
  function roadQuads(list) { // [[s0,o0],[s1,o1],[s2,o2],[s3,o3],color]
    const pos = [], col = [], o = frame(), v = V();
    for (const q of list) for (const i of [0, 1, 2, 0, 2, 3]) { at(trackAt(q[i][0], o), q[i][1], 0.05, v); pos.push(v.x, v.y, v.z); col.push(q[4].r, q[4].g, q[4].b); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  }
  const paintMat = () => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false });

  // ---------------------------------------------------------------- start arch + chequered line
  const START = nearestDist(V(9.2, 1.6, 8.4));
  const startF = trackAt(START, frame());
  {
    const q = [], w = HALF * 2 / 8;
    for (let r = 0; r < 3; r++) for (let i = 0; i < 8; i++) {
      const s = START + (r - 1.5) * 0.55, o = -HALF + i * w;
      q.push([[s, o], [s + 0.55, o], [s + 0.55, o + w], [s, o + w], C((i + r) % 2 ? '#ffffff' : '#14142a')]);
    }
    group.add(new THREE.Mesh(roadQuads(q), paintMat()));
  }
  const arch = new THREE.Group();
  arch.position.copy(startF.p);
  arch.rotation.y = Math.atan2(startF.t.x, startF.t.z);
  group.add(arch);
  const lampGeo = mergeGeometries([-1.7, 0, 1.7].map((x) => prep(new THREE.IcosahedronGeometry(0.48, 1), C('#333344')).translate(x, 5.1, 0)));
  {
    const X = HALF + 0.75, bits = [];
    for (const sx of [-1, 1]) {
      for (let i = 1; i < 8; i++) bits.push(box(i % 2 ? '#ffffff' : BANDS[i - 1], 0.55, 1.05, 0.55, sx * X, -1.3 + i * 1.05, 0));
      bits.push(cone('#ffd84a', 0.55, 1, 4, sx * X, 7.08, 0));
    }
    const beam = new THREE.BoxGeometry(X * 2 - 0.55, 1.1, 0.5, 12, 2, 1).translate(0, 5.98, 0);
    bits.push(paint(prep(beam), (c) => ((Math.floor(c.x / ((X * 2 - 0.55) / 12) + 50) + Math.floor((c.y - 5.43) / 0.55)) % 2 ? C('#ffffff') : C('#1a1a36'))));
    arch.add(mesh(mergeGeometries(bits), flatMat, false), new THREE.Mesh(lampGeo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  }
  function setLamps(a, b, c) {
    const attr = lampGeo.attributes.color, per = attr.count / 3;
    [a, b, c].forEach((hex, l) => { const col = C(hex); for (let i = 0; i < per; i++) attr.setXYZ(l * per + i, col.r, col.g, col.b); });
    attr.needsUpdate = true;
  }
  const OFF = '#3a3a55';
  setLamps('#3fdc55', '#3fdc55', '#3fdc55');
  const calls = ['3', '2', '1', 'GO!'].map((t) => {
    const b = hidden(bubble(t, '#1a1a36', '#ffffff'), group);
    b.position.copy(startF.p); b.position.y += 9; b.scale.set(5, 2.5, 1);
    return b;
  });

  // ---------------------------------------------------------------- boost pads
  const pads = [V(16, 0.5, -0.4), V(-9.5, 2, -8), V(-15.5, 4.4, 4)].map((v, i) => {
    const s = nearestDist(v), q = [];
    for (let a = 0; a < 7; a++) { const b = s - 1.75 + a * 0.5; q.push([[b, -1.5], [b + 0.5, -1.5], [b + 0.5, 1.5], [b, 1.5], C('#241c55')]); }
    const m = new THREE.Mesh(roadQuads(q), paintMat()), arrows = [];
    for (let a = 0; a < 3; a++) for (const d of [-1, 1]) {
      const b = s - 1.35 + a * 0.95;
      arrows.push([[b, d * 1.25], [b + 0.5, d * 1.25], [b + 1.15, 0], [b + 0.65, 0], C('#ffffff')]);
    }
    const g = roadQuads(arrows), p = g.attributes.position, f = trackAt(s, frame());
    for (let k = 0; k < p.count; k++) p.setXYZ(k, p.getX(k) + f.u.x * 0.08, p.getY(k) + f.u.y * 0.08, p.getZ(k) + f.u.z * 0.08);
    const chev = new THREE.Mesh(g, paintMat());
    group.add(m, chev);
    return { i, s, chev, pos: f.p.clone(), up: f.u.clone(), charged: 0, flash: 0 };
  });

  // ---------------------------------------------------------------- karts and drivers
  // Built facing +z with y up. Everything that isn't a wheel is one merged mesh per kart.
  const eyes = (y, z, gap = 0.17, r = 0.075) => [-1, 1].map((d) => blob('#16161e', r, r * 1.2, r, d * gap, y, z));
  const DRIVERS = {
    fox: () => [
      blob('#f07a2a', 0.45, 0.42, 0.42, 0, 1.55, -0.1), blob('#fff3e4', 0.27, 0.2, 0.3, 0, 1.43, 0.2), blob('#22222a', 0.08, 0.07, 0.07, 0, 1.48, 0.5),
      cone('#f07a2a', 0.18, 0.45, 4, -0.27, 2.05, -0.1), cone('#f07a2a', 0.18, 0.45, 4, 0.27, 2.05, -0.1), ...eyes(1.65, 0.27),
      blob('#f07a2a', 0.36, 0.4, 0.3, 0, 0.98, -0.2)],
    robot: () => [
      box('#c8d2de', 0.8, 0.62, 0.66, 0, 1.55, -0.1), box('#16324a', 0.64, 0.3, 0.06, 0, 1.6, 0.25), box('#58f0ff', 0.14, 0.14, 0.05, -0.16, 1.6, 0.29), box('#58f0ff', 0.14, 0.14, 0.05, 0.16, 1.6, 0.29),
      tube('#8a94a4', 0.035, 0.035, 0.32, 0, 2.0, -0.1), blob('#ff4a5a', 0.11, 0.11, 0.11, 0, 2.2, -0.1), box('#8a94a4', 0.6, 0.5, 0.42, 0, 1.0, -0.2)],
    frog: () => [
      blob('#62cf45', 0.5, 0.36, 0.42, 0, 1.47, -0.08), blob('#d5f2a0', 0.38, 0.15, 0.32, 0, 1.33, 0.1),
      ...[-1, 1].flatMap((d) => [blob('#62cf45', 0.19, 0.2, 0.19, d * 0.27, 1.83, 0), blob('#ffffff', 0.13, 0.14, 0.09, d * 0.27, 1.86, 0.13), blob('#16161e', 0.06, 0.08, 0.05, d * 0.27, 1.86, 0.21)]),
      blob('#4fb336', 0.36, 0.38, 0.3, 0, 0.98, -0.2)],
    astronaut: () => [
      blob('#f4f6fa', 0.48, 0.46, 0.46, 0, 1.56, -0.12), blob('#f2ad2c', 0.36, 0.29, 0.26, 0, 1.56, 0.16), box('#c4cad6', 0.6, 0.6, 0.24, 0, 1.05, -0.45), blob('#f4f6fa', 0.38, 0.4, 0.32, 0, 0.98, -0.15)],
    penguin: () => [
      blob('#262b48', 0.44, 0.46, 0.42, 0, 1.55, -0.1), blob('#ffffff', 0.32, 0.31, 0.22, 0, 1.5, 0.16), cone('#ffb02e', 0.14, 0.32, 5, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 1.45, 0.45), ...eyes(1.62, 0.34, 0.14, 0.06),
      blob('#262b48', 0.4, 0.42, 0.32, 0, 0.98, -0.2), blob('#ffffff', 0.27, 0.32, 0.2, 0, 0.98, 0)],
    bunny: () => [
      blob('#fbeaf2', 0.43, 0.4, 0.41, 0, 1.52, -0.1), blob('#fbeaf2', 0.11, 0.42, 0.09, -0.19, 2.15, -0.14), blob('#fbeaf2', 0.11, 0.42, 0.09, 0.19, 2.15, -0.14),
      box('#ff9ec4', 0.09, 0.5, 0.04, -0.19, 2.15, -0.04), box('#ff9ec4', 0.09, 0.5, 0.04, 0.19, 2.15, -0.04), blob('#ff7fae', 0.08, 0.06, 0.06, 0, 1.49, 0.31), ...eyes(1.6, 0.25),
      blob('#fbeaf2', 0.35, 0.38, 0.3, 0, 0.98, -0.2)],
  };
  const DIMS = [['fox', '#1f7ae8', 7.6], ['robot', '#e8283c', 8.1], ['frog', '#ffcc1c', 7.2], ['astronaut', '#7a3df0', 8.4], ['penguin', '#ff4fa8', 7.8], ['bunny', '#16b886', 7.4]];
  function makeKart(driver, color) {
    const dark = '#2a2c3e';
    return mesh(mergeGeometries([
      box(dark, 1.0, 0.16, 2.0, 0, 0.32, 0), box(color, 0.72, 0.3, 0.75, 0, 0.5, 0.72), box(color, 0.5, 0.2, 0.4, 0, 0.44, 1.2),
      box('#ffffff', 0.2, 0.03, 0.72, 0, 0.67, 0.72), box('#ffffff', 1.2, 0.16, 0.16, 0, 0.36, 1.4),
      box(color, 0.28, 0.32, 0.85, -0.55, 0.52, -0.05), box(color, 0.28, 0.32, 0.85, 0.55, 0.52, -0.05),
      box(color, 0.8, 0.62, 0.16, 0, 0.9, -0.55), box('#8d93a8', 0.7, 0.34, 0.42, 0, 0.6, -0.88),
      box(color, 1.35, 0.08, 0.36, 0, 1.12, -1.12), box('#ffffff', 0.08, 0.3, 0.42, -0.68, 1.16, -1.12), box('#ffffff', 0.08, 0.3, 0.42, 0.68, 1.16, -1.12),
      box(dark, 0.08, 0.42, 0.1, -0.35, 0.9, -1.08), box(dark, 0.08, 0.42, 0.1, 0.35, 0.9, -1.08),
      tube('#d9dcea', 0.1, 0.13, 0.4, 0, 0, 0).rotateX(Math.PI / 2).translate(-0.24, 0.6, -1.22), tube('#d9dcea', 0.1, 0.13, 0.4, 0, 0, 0).rotateX(Math.PI / 2).translate(0.24, 0.6, -1.22),
      box(dark, 0.42, 0.07, 0.3, 0, 0.98, 0.3).rotateX(0.15),
      ...DRIVERS[driver](),
    ]), flatMat, false);
  }
  const NK = DIMS.length, LANE = 1.78;
  const karts = DIMS.map(([driver, color, base], i) => {
    const obj = makeKart(driver, color);
    obj.scale.setScalar(0.94);
    group.add(obj);
    return {
      i, obj, color, tint: C(color), base, s: START + 4 + i * (LEN / NK) * 0.82, v: base, off: ((i % 3) - 1) * LANE, lane: ((i % 3) - 1) * LANE,
      phase: rand() * TAU, boost: 0, kick: 0, h: 0, spin: 0, pitch: 0, steer: 0, roll: 0, wheel: 0, trail: 0, hist: [], think: rand(), laps: 0,
    };
  });

  // 24 wheels in one draw; the caps are two-tone so you can see them turn
  const wheelGeo = prep(new THREE.CylinderGeometry(0.34, 0.34, 0.26, 10).rotateZ(Math.PI / 2));
  paint(wheelGeo, (c) => (Math.abs(c.x) > 0.12 ? (Math.floor((Math.atan2(c.z, c.y) + Math.PI) / TAU * 5) % 2 ? C('#f5f5ff') : C('#8c90a8')) : C('#1d1e2a')));
  const wheels = new THREE.InstancedMesh(wheelGeo, flatMat, NK * 4);
  wheels.frustumCulled = false;
  group.add(wheels);
  const WHEEL_AT = [V(-0.62, 0.34, 0.82), V(0.62, 0.34, 0.82), V(-0.64, 0.34, -0.8), V(0.64, 0.34, -0.8)];

  // soft disc on the road under each kart: a shadow by day, neon underglow at night
  const discs = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false, fog: false }), NK);
  discs.frustumCulled = false;
  karts.forEach((k, i) => discs.setColorAt(i, C('#000000')));
  group.add(discs);

  // ---------------------------------------------------------------- rainbow trails (one mesh, a slot per kart)
  const ROWS = 15, STEP = 0.55;
  const trailGeo = new THREE.BufferGeometry();
  {
    const col = [], idx = [];
    for (let k = 0; k < NK; k++) for (let b = 0; b < 7; b++) {
      const c = C(BANDS[b]), base = col.length / 3;
      for (let r = 0; r < ROWS; r++) {
        col.push(c.r, c.g, c.b, c.r, c.g, c.b);
        if (r < ROWS - 1) { const q = base + r * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      }
    }
    trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(col.length), 3));
    trailGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    trailGeo.setIndex(idx);
  }
  const trails = new THREE.Mesh(trailGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
  trails.frustumCulled = false;
  trails.visible = false;
  group.add(trails);
  const tf = frame();
  function stepTrails() {
    const live = karts.some((k) => k.trail > 0);
    if (!live && !trails.visible) return;
    trails.visible = live;
    if (!live) return;
    const a = trailGeo.attributes.position.array;
    let w = 0;
    for (const k of karts) {
      const start = w;
      if (k.trail <= 0) { a.fill(0, start, start + 7 * ROWS * 6); w = start + 7 * ROWS * 6; continue; }
      let hi = k.hist.length - 1;
      for (let r = 0; r < ROWS; r++) {
        const want = k.s - 1.1 - r * STEP;
        while (hi > 0 && k.hist[hi].s > want) hi--;
        const e = k.hist[hi], n = k.hist[Math.min(hi + 1, k.hist.length - 1)];
        const f = n.s > e.s ? clamp01((want - e.s) / (n.s - e.s)) : 0;
        const s = Math.max(want, k.hist[0].s), off = lerp(e.off, n.off, f), h = lerp(e.h, n.h, f);
        const rad = 0.72 * Math.pow(1 - r / (ROWS - 1), 0.6) * Math.min(k.trail * 2, 1);
        trackAt(s, tf);
        for (let b = 0; b < 7; b++) for (let q = 0; q < 2; q++) {
          const phi = Math.PI * (b + q) / 7, x = off + Math.cos(phi) * rad, y = h + 0.12 + Math.sin(phi) * rad * 1.35;
          const o = start + (b * ROWS * 2 + r * 2 + q) * 3;
          a[o] = tf.p.x + tf.s.x * x + tf.u.x * y; a[o + 1] = tf.p.y + tf.s.y * x + tf.u.y * y; a[o + 2] = tf.p.z + tf.s.z * x + tf.u.z * y;
        }
      }
      w = start + 7 * ROWS * 6;
    }
    trailGeo.attributes.position.needsUpdate = true;
  }

  // ---------------------------------------------------------------- racing
  // Two rules make contact impossible: a kart may only advance to within GAP of anyone it overlaps
  // sideways, and may only slide sideways if that would not put it next to someone within GAP.
  const GAP = 3.8, WIDE = 1.65; // measured along the centre line; on the inside of a bend it is a quarter less
  const ahead = (a, b) => mod(b.s - a.s + LEN / 2, LEN) - LEN / 2; // signed distance from a to b
  let pace = 1; // the 3-2-1 slows the field down before the launch
  function laneClear(k, lane) {
    for (const o of karts) {
      if (o === k || (Math.abs(o.off - lane) >= WIDE && Math.abs(o.lane - lane) >= WIDE)) continue;
      const d = ahead(k, o);
      if (d < 5 && d > -4.2 - Math.max(0, o.v - k.v) * 0.7) return false;
    }
    return true;
  }
  function race(k, dt, t) {
    const boosting = k.boost > 0;
    k.boost = Math.max(0, k.boost - dt);
    k.kick = Math.max(0, k.kick - dt);
    const want = (boosting ? 17 : k.kick > 0 ? 11.5 : k.base * (1 + 0.3 * Math.sin(t * (0.42 + k.i * 0.05) + k.phase))) * pace;
    k.v += (want - k.v) * (1 - Math.exp(-dt * (boosting ? 5 : 2)));

    // someone slower in front of us? move over, trying the neighbouring lanes
    k.think -= dt;
    if (k.think <= 0 && Math.abs(k.off - k.lane) < 0.1) {
      k.think = 0.25;
      let slow = false;
      for (const o of karts) if (o !== k && Math.abs(o.off - k.lane) < WIDE) { const d = ahead(k, o); if (d > 0 && d < 5.2 + k.v * 0.35 && o.v < want + 0.2) slow = true; }
      if (slow) {
        const options = [k.lane + LANE, k.lane - LANE].filter((l) => Math.abs(l) < LANE + 0.1 && laneClear(k, l));
        if (options.length) k.lane = options[Math.floor(Math.random() * options.length)];
      }
    }
    // sideways
    const move = Math.sign(k.lane - k.off) * Math.min(Math.abs(k.lane - k.off), (boosting ? 6 : 3) * dt), next = k.off + move;
    let blocked = false;
    for (const o of karts) if (o !== k && Math.abs(ahead(k, o)) < GAP && Math.abs(next - o.off) < WIDE && Math.abs(next - o.off) < Math.abs(k.off - o.off)) blocked = true;
    if (!blocked) k.off = next;
    else k.lane = Math.max(-1, Math.min(1, Math.round(k.off / LANE))) * LANE;
    // forwards
    let step = k.v * dt;
    for (const o of karts) {
      if (o === k || Math.abs(o.off - k.off) >= WIDE) continue;
      const d = ahead(k, o);
      if (d > 0 && d - step < GAP) { step = Math.max(0, d - GAP); k.v = Math.min(k.v, Math.max(o.v, 0.5)); }
    }
    const before = k.s;
    k.s += step;
    k.wheel += step / 0.34;
    for (const p of pads) if (Math.floor((before - p.s) / LEN) !== Math.floor((k.s - p.s) / LEN) && Math.abs(k.off) < 2) {
      if (p.charged > 0) { p.charged = 0; boostKart(k.i); } else { k.kick = 0.9; p.flash = Math.max(p.flash, 0.5); }
    }
    const steer = blocked ? 0 : move / Math.max(dt, 1e-3);
    k.steer += (steer - k.steer) * (1 - Math.exp(-dt * 8));
  }

  const kf = frame(), up = V(), wp = V(), eul = new THREE.Euler(), wm = new THREE.Matrix4(), wq = new THREE.Quaternion();
  function placeKart(k, dt) {
    trackAt(k.s, kf);
    at(kf, k.off, k.h + 0.02, k.obj.position);
    mat4.makeBasis(kf.s, kf.u, kf.t);
    k.obj.quaternion.setFromRotationMatrix(mat4);
    // lean the body into the corner, nose towards where we are steering
    k.roll += (Math.max(-0.16, Math.min(0.16, -kf.k * 1.1 - k.steer * 0.03)) - k.roll) * (1 - Math.exp(-dt * 6));
    k.obj.quaternion.multiply(quat.setFromEuler(eul.set(k.pitch, k.steer * 0.07 + kf.k * 0.5 + k.spin, k.roll)));
    k.obj.updateMatrix();
    for (let i = 0; i < 4; i++) {
      eul.set(k.wheel, i < 2 ? k.steer * 0.09 + kf.k * 1.6 : 0, 0, 'YXZ');
      wm.compose(WHEEL_AT[i], wq.setFromEuler(eul), one).premultiply(k.obj.matrix);
      wheels.setMatrixAt(k.i * 4 + i, wm);
    }
    eul.order = 'XYZ';
    const sc = 1 - k.h * 0.15;
    mat4.makeBasis(kf.s, kf.u, kf.t).scale(up.set(1.05 * sc, 1, 1.75 * sc)).setPosition(at(kf, k.off, 0.09, wp));
    discs.setMatrixAt(k.i, mat4);
  }

  function boostKart(i, quiet) {
    const k = karts[i];
    k.boost = 2.4;
    if (!quiet) audio.play('rr_boost', k.obj.position, 0.9, 1 + (i - 2.5) * 0.04);
    if (!sched.has('kart' + i)) k.hist.length = 0;
    // Spin only while well above any neighbour, and not at all if one of them is in the air too.
    const twirl = !quiet && !karts.some((o) => o !== k && o.h > 0 && Math.abs(ahead(k, o)) < 6);
    sched.play('kart' + i, 3, (kk, t) => {
      const j = clamp01(t / 1.05);
      k.h = Math.sin(j * Math.PI) * (twirl ? 2.5 : 1.5);
      k.spin = twirl ? smoothstep(0.25, 0.75, j) * TAU * (i % 2 ? 1 : -1) : 0;
      k.pitch = j < 1 ? -Math.sin(j * TAU) * 0.3 : 0;
      k.trail = t < 2.3 ? Math.min(t * 4, 1) : Math.max(1 - (t - 2.3) / 0.7, 0);
      if (Math.random() < 0.45) parts.emit(1, k.obj.position.x, k.obj.position.y + 0.4, k.obj.position.z, { color: CONFETTI, speed: 1.6, up: 2, size: 0.15, life: 0.8, g: 3, jitter: 0.8 });
    }, () => { k.h = k.spin = k.pitch = k.trail = 0; });
  }

  // ---------------------------------------------------------------- floating islands: grandstand + fireworks
  function island(r, h, top) {
    const g = new THREE.CylinderGeometry(r, r * 0.18, h, 9, 3).translate(0, -h / 2, 0), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), a = Math.atan2(p.getZ(i), p.getX(i));
      if (y < -0.1 && y > -h + 0.1) { const f = 1 + 0.16 * Math.sin(a * 3 + y * 2); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); }
    }
    return paint(prep(g), (c) => jit(C(c.y > -0.05 ? top : c.y > -h * 0.35 ? '#a98be0' : '#7f63c0'), 0.1));
  }
  const stand = new THREE.Group();
  stand.position.set(0.5, 1.2, -15.8);
  {
    const bits = [island(4.6, 4.4, '#8fe6b4')];
    for (let r = 0; r < 3; r++) bits.push(box(['#ff7eb6', '#ffd95e', '#6fd3ff'][r], 6.4, 0.65 * (r + 1), 1.05, 0, 0.325 * (r + 1), 0.8 - r * 1.05));
    for (const x of [-3.1, 3.1]) bits.push(tube('#ffffff', 0.08, 0.08, 4.6, x, 2.3, -1.9), box('#ff4b6b', 1.1, 0.6, 0.06, x + 0.6, 4.25, -1.9));
    bits.push(box('#ffffff', 6.8, 0.16, 1.6, 0, 3.75, -1.7));
    stand.add(mesh(mergeGeometries(bits), flatMat, false));
  }
  group.add(stand);
  const CROWD = 21;
  const fanGeo = mergeGeometries([prep(new THREE.ConeGeometry(0.27, 0.62, 5), C('#ffffff')).translate(0, 0.31, 0), prep(new THREE.IcosahedronGeometry(0.22, 0), C('#ffe3c8')).translate(0, 0.74, 0)]);
  const crowd = new THREE.InstancedMesh(fanGeo, flatMat, CROWD);
  crowd.frustumCulled = false;
  const fans = [];
  for (let i = 0; i < CROWD; i++) {
    const r = Math.floor(i / 7);
    fans.push({ x: -2.6 + (i % 7) * 0.87, y: 0.65 * (r + 1), z: 0.85 - r * 1.05, ph: rand() * TAU });
    crowd.setColorAt(i, C(BANDS[Math.floor(rand() * 7)]).lerp(C('#ffffff'), 0.25));
  }
  function placeCrowd(t, hype) {
    fans.forEach((f, i) => crowd.setMatrixAt(i, mat4.makeTranslation(f.x, f.y + Math.abs(Math.sin(t * 9 + f.ph)) * 0.75 * hype, f.z)));
    crowd.instanceMatrix.needsUpdate = true;
  }
  placeCrowd(0, 0);
  stand.add(crowd);

  const launcher = new THREE.Group();
  launcher.position.set(-1, 0.6, 14.6);
  launcher.add(mesh(mergeGeometries([
    island(2.5, 3, '#ffc7e2'),
    ...[0, 1, 2, 3, 4].map((i) => { const a = i / 5 * TAU; return tube(BANDS[i], 0.27, 0.27, 1.2, 0, 0.6, 0).rotateX(0.22).rotateY(a).translate(Math.sin(a) * 0.85, 0, Math.cos(a) * 0.85); }),
    cone('#ffffff', 0.32, 1.7, 6, 0, 0.85, 0),
  ]), flatMat, false));
  group.add(launcher);

  // ---------------------------------------------------------------- planets
  const planetMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false, emissive: C('#3a2a66'), emissiveIntensity: 0.35, side: THREE.DoubleSide });
  function makePlanet(r, cols, ring) {
    const g = prep(new THREE.IcosahedronGeometry(r, 3));
    paint(g, (c) => jit(C(cols[Math.floor((c.y / r * 0.5 + 0.5) * 6.99 + Math.sin(c.x / r * 3) * 0.35 + 7) % cols.length]), 0.05));
    const bits = [g];
    if (ring) for (let k = 0; k < 3; k++) bits.push(paint(prep(new THREE.RingGeometry(r * (1.4 + k * 0.24), r * (1.6 + k * 0.24), 30).rotateX(-Math.PI / 2)), () => jit(C(ring[k]), 0.06)));
    return mesh(mergeGeometries(bits), planetMat, false);
  }
  const planets = [
    { r: 9, pos: [-60, -5, -24], tilt: [0.28, 0.38], cols: ['#ff9d6e', '#ffc58a', '#ff7f8f', '#ffd9a8'], ring: ['#ffe9b8', '#ff9ec8', '#b59cff'] },
    { r: 7, pos: [-8, -6, -60], tilt: [0.2, -0.3], cols: ['#58d6c9', '#3aa6e8', '#8af0d0', '#4a7df0'], ring: null },
    { r: 6.5, pos: [46, 12, 40], tilt: [-0.35, 0.3], cols: ['#c58cff', '#8f6bff', '#ff9ee8', '#a37dff'], ring: ['#8ff0ff', '#ffffff', '#ffa8dc'] },
  ].map((d, i) => {
    const obj = makePlanet(d.r, d.cols, d.ring);
    obj.position.set(...d.pos);
    obj.rotation.set(d.tilt[0], 0, d.tilt[1]);
    group.add(obj);
    return { ...d, i, obj, spin: 0.05 };
  });

  // ---------------------------------------------------------------- floating stars, crystals, comet
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = i / 10 * TAU + Math.PI / 2, r = i % 2 ? 0.46 : 1; starShape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  const starGeo = prep(new THREE.ExtrudeGeometry(starShape, { depth: 0.4, bevelEnabled: false, steps: 1 }).translate(0, 0, -0.2));
  paint(starGeo, (c) => C(Math.abs(c.z) > 0.15 ? '#ffffff' : '#b9a4d8'));
  const STARS = [[9.5, 5.5, 0, 0], [-9.5, 7.6, 0, 2], [0, 9.6, -7, 1], [4, 6.4, 12.4, 4], [-19, 9, -9, 3], [19, 7, -11, 6]];
  const stars = new THREE.InstancedMesh(starGeo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), STARS.length);
  stars.frustumCulled = false;
  const starBits = STARS.map(([x, y, z, c], i) => { stars.setColorAt(i, C(BANDS[c]).lerp(C('#ffffff'), 0.15)); return { i, home: V(x, y, z), pos: V(x, y, z), spin: rand() * TAU, size: 1.05, hop: 0, extra: 0, color: BANDS[c] }; });
  group.add(stars);

  {
    const bits = [];
    for (let i = 0; i < 16; i++) {
      const a = rand() * TAU, r = 21 + rand() * 13, s = 0.5 + rand() * 0.9, col = C(BANDS[i % 7]).lerp(C('#ffffff'), 0.35);
      const g = prep(new THREE.OctahedronGeometry(1, 0));
      paint(g, () => jit(col, 0.22));
      bits.push(g.scale(s * 0.55, s * 1.3, s * 0.55).rotateZ((rand() - 0.5) * 1.4).rotateY(rand() * TAU).translate(Math.cos(a) * r, -9 + rand() * 13, Math.sin(a) * r));
    }
    group.add(new THREE.Mesh(mergeGeometries(bits), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  }

  const comet = new THREE.Group();
  const cometTail = paint(prep(new THREE.ConeGeometry(1.15, 11, 7, 4, true).rotateX(-Math.PI / 2).translate(0, 0, -5.4)), (c) => C('#e8fbff').lerp(C('#7a5cff'), clamp01(-c.z / 9)));
  comet.add(new THREE.Mesh(mergeGeometries([prep(new THREE.IcosahedronGeometry(1.35, 1), C('#ffffff')), cometTail]), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  group.add(comet);
  let cometA = 3.7, cometV = 0.16;
  const cometLook = V();
  function placeComet() {
    const p = (a, v) => v.set(Math.cos(a) * 50, 3 + Math.sin(a * 2) * 5, Math.sin(a) * 50);
    comet.position.copy(p(cometA, cometLook));
    comet.lookAt(p(cometA + 0.05, cometLook));
  }

  // ---------------------------------------------------------------- sky
  // The host's sky stops just below the horizon, and this scene looks down into open space, so it
  // brings a full sphere (inside the host sky, outside its stars and sun) with the nebula baked in
  // as vertex colours. They are only rewritten while the time of day is cross-fading.
  const skyGeo = new THREE.SphereGeometry(488, 40, 24);
  const skyMesh = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
  skyMesh.renderOrder = -1;
  const skyDirs = [], nebs = [];
  {
    const p = skyGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const d = V().fromBufferAttribute(p, i).normalize();
      skyDirs.push(d);
      const wob = Math.sin(d.x * 4.1 + d.y * 2.3) + Math.sin(d.z * 3.7 - d.y * 4.4 + 1);
      nebs.push([smoothstep(0.1, 1.5, Math.sin(d.x * 5 + wob) + Math.cos(d.z * 4.3 + d.y * 3 + wob * 0.7)), smoothstep(0.1, 1.5, Math.sin(d.z * 5.2 - wob + 2) + Math.cos(d.x * 3.9 - d.y * 4 + 1))]);
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3), 3));
  }
  group.add(skyMesh);
  let skyKey = '';
  const col = new THREE.Color();
  function paintSky(cur) {
    const c = cur.colors, key = [c.top, c.horizon, c.bottom, c.nebA].map((x) => x.getHexString()).join() + cur.discDir.x.toFixed(2) + cur.discDir.y.toFixed(2);
    if (key === skyKey) return;
    skyKey = key;
    const a = skyGeo.attributes.color;
    for (let i = 0; i < skyDirs.length; i++) {
      const d = skyDirs[i];
      col.copy(c.horizon).lerp(d.y > 0 ? c.top : c.bottom, d.y > 0 ? Math.pow(d.y, 0.55) : smoothstep(0, 0.75, -d.y));
      col.lerp(c.nebA, nebs[i][0] * cur.nums.nebI).lerp(c.nebB, nebs[i][1] * cur.nums.nebI);
      const s = Math.max(d.dot(cur.discDir), 0), g = cur.nums.glow * (Math.pow(s, 6) * 0.35 + Math.pow(s, 60) * 0.6);
      a.setXYZ(i, col.r + c.sun.r * g, col.g + c.sun.g * g, col.b + c.sun.b * g);
    }
    a.needsUpdate = true;
  }
  // stars below the horizon (the host only has them above), and a few big coloured ones all round
  function pointCloud(n, size, yLo, yHi, tint) {
    const pos = [], cl = [];
    for (let i = 0; i < n; i++) {
      const y = lerp(yLo, yHi, rand()), a = rand() * TAU, r = Math.sqrt(1 - y * y), c = tint ? C(BANDS[i % 7]).lerp(C('#ffffff'), 0.55) : C('#ffffff');
      pos.push(Math.cos(a) * r * 455, y * 455, Math.sin(a) * r * 455); cl.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true, fog: false }));
    group.add(pts);
  }
  pointCloud(520, 1.6, -0.95, 0.05, false);
  pointCloud(110, 3, -0.8, 0.9, true);

  // ---------------------------------------------------------------- tap reactions
  function startRace() {
    if (sched.has('arch')) return;
    let last = -1;
    sched.play('arch', 5, (k, t) => {
      const n = Math.min(Math.floor(t / 0.8), 3);
      pace = n < 3 ? lerp(pace, 0.3, 0.08) : 1;
      if (n !== last) {
        last = n;
        calls.forEach((b, i) => { b.visible = i === n; });
        if (n < 3) { setLamps(...[0, 1, 2].map((i) => (i <= n ? '#ff3348' : OFF))); audio.play('rr_beep', arch.position, 0.9); }
        else {
          setLamps('#4dff6a', '#4dff6a', '#4dff6a');
          audio.play('rr_go', arch.position, 1); audio.play('rr_boost', null, 0.8);
          pulses.push({ s: START, t: 0 });
          karts.forEach((q) => boostKart(q.i, true));
          parts.emit(40, arch.position.x, arch.position.y + 6.5, arch.position.z, { color: CONFETTI, speed: 5, up: 5, size: 0.24, life: 1.6, g: 5, drag: 0.6, jitter: 3 });
        }
      }
      const age = t - n * 0.8, s = Math.min(age * 7, 1) * (n === 3 ? 1 - smoothstep(1.2, 1.6, age) : 1);
      calls[n].scale.set(Math.max(5 * s, TINY), Math.max(2.5 * s, TINY), 1);
    }, () => { calls.forEach((b) => { b.visible = false; }); setLamps('#3fdc55', '#3fdc55', '#3fdc55'); });
  }
  function tapPad(p) {
    p.charged = 6; p.flash = 1.6;
    audio.play('rr_pad', p.pos, 0.9, 1 + p.i * 0.12);
    parts.emit(26, p.pos.x + p.up.x * 0.4, p.pos.y + p.up.y * 0.4, p.pos.z + p.up.z * 0.4, { color: ['#58f0ff', '#ffffff', '#ffe135'], speed: 2.5, up: 6, size: 0.18, life: 1, g: 6, jitter: 1.8 });
    sched.play('pad' + p.i, 1.5, () => {});
  }
  function tapPlanet(p) {
    audio.play('rr_planet', p.obj.position, 1, 1 + p.i * 0.18);
    const [cx, cy, cz] = p.pos;
    parts.emit(26, cx, cy, cz, { color: p.ring || p.cols, speed: p.r * 1.7, size: 0.8, life: 1.8, g: 0, drag: 0.3, jitter: p.r * 1.6, sphere: true });
    sched.play('planet' + p.i, 2.6, (k) => {
      const w = Math.sin(k * Math.PI);
      p.spin = 0.05 + w * 5;
      p.obj.rotation.x = p.tilt[0] + Math.sin(k * 14) * 0.3 * (1 - k);
      p.obj.scale.setScalar(1 + Math.sin(k * Math.PI * 5) * 0.14 * (1 - k));
    }, () => { p.spin = 0.05; p.obj.scale.setScalar(1); });
  }
  const SCALE = [1, 1.125, 1.25, 1.5, 1.6667, 2]; // each star is a note of a pentatonic scale
  function tapStar(b) {
    audio.play('rr_star', b.pos, 0.9, SCALE[b.i]);
    parts.emit(24, b.pos.x, b.pos.y, b.pos.z, { color: [b.color, '#ffffff'], speed: 5, size: 0.2, life: 0.9, g: 2, drag: 1.2, sphere: true });
    sched.play('star' + b.i, 1.6, (k) => { b.extra = smoothstep(0, 1, k) * TAU * 3; b.hop = Math.sin(k * Math.PI) * 1.6; b.size = 1.05 * (1 + Math.sin(k * Math.PI) * 0.7); }, () => { b.extra = b.hop = 0; b.size = 1.05; });
  }
  function tapComet() {
    audio.play('rr_comet', comet.position, 1);
    sched.play('comet', 2.6, (k) => {
      cometV = 0.16 + Math.sin(k * Math.PI) * 0.75;
      comet.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.6);
      parts.emit(2, comet.position.x, comet.position.y, comet.position.z, { color: CONFETTI, speed: 3, size: 0.5, life: 1.4, g: 0, jitter: 2, sphere: true });
    }, () => { cometV = 0.16; comet.scale.setScalar(1); });
  }
  let hype = 0;
  function cheer() {
    audio.play('rr_cheer', stand.position, 1);
    sched.play('stand', 3.4, (k, t) => {
      hype = 1 - smoothstep(0.75, 1, k);
      placeCrowd(t, hype);
      if (Math.random() < 0.4 * hype) parts.emit(2, stand.position.x + (Math.random() - 0.5) * 6, stand.position.y + 2.6, stand.position.z, { color: CONFETTI, speed: 1.5, up: 7, size: 0.17, life: 1.5, g: 6, drag: 0.4 });
    }, () => placeCrowd(0, 0));
  }
  function fireworks() {
    if (sched.has('fire')) return;
    const shells = [0, 1, 2, 3, 4].map((i) => ({ at: i * 0.55, x: -1 + (i - 2) * 3.4, y: 11 + (i * 7 % 5), z: 14.6 - (i % 3) * 3, color: BANDS[(i * 3) % 7], state: 0 }));
    const from = launcher.position;
    sched.play('fire', 4.2, (k, t) => {
      for (const s of shells) {
        const f = (t - s.at) / 0.8;
        if (f < 0 || s.state === 2) continue;
        if (!s.state) { s.state = 1; audio.play('rr_fizz', from, 0.7, 1 + Math.random() * 0.2); }
        const e = 1 - (1 - f) * (1 - f);
        if (f < 1) parts.emit(1, lerp(from.x, s.x, e), lerp(from.y + 1.4, s.y, e), lerp(from.z, s.z, e), { color: ['#fff3b0', s.color], speed: 0.3, size: 0.2, life: 0.5, g: 2 });
        else {
          s.state = 2;
          audio.play('rr_bang', s, 0.9);
          parts.emit(34, s.x, s.y, s.z, { color: [s.color, s.color, '#ffffff'], speed: 6.5, size: 0.27, life: 1.3, g: 2.5, drag: 1.1, sphere: true });
        }
      }
    });
  }
  function pulseTrack(point) {
    if (pulses.length > 2) pulses.shift();
    const s = nearestDist(point);
    pulses.push({ s, t: 0 });
    audio.play('rr_pulse', point, 0.8, 0.9 + s / LEN * 0.4);
    parts.emit(12, point.x, point.y + 0.2, point.z, { color: CONFETTI, speed: 2.4, up: 3.5, size: 0.15, life: 0.8, g: 6 });
    if (!sched.has('pulse')) sched.play('pulse', 2.4, () => {});
  }

  // ---------------------------------------------------------------- picking
  // Small and moving things are matched on screen distance, so they forgive a fingertip; solid
  // scenery is raycast. A direct hit on a pad beats a kart that is merely nearby.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), sp = V();
  const solids = [arch, stand, launcher, trackMesh];
  function away(pos, px, py, lift = 0) { // pixels between the tap and a world point
    sp.copy(pos); sp.y += lift;
    sp.project(camera);
    if (sp.z > 1) return 1e9;
    return Math.hypot((sp.x + 1) / 2 * window.innerWidth - px, (1 - sp.y) / 2 * window.innerHeight - py);
  }
  function tap(px, py) {
    ray.setFromCamera(ndc.set((px / window.innerWidth) * 2 - 1, 1 - (py / window.innerHeight) * 2), camera);
    const hit = ray.intersectObjects(solids, true)[0];
    let on = hit && hit.object;
    while (on && !solids.includes(on)) on = on.parent;
    let pad = null;
    if (on === trackMesh) for (const p of pads) if (hit.point.distanceTo(p.pos) < 2) pad = p;

    const pxPer = (pos) => window.innerHeight / (2 * Math.tan(camera.fov * Math.PI / 360) * camera.position.distanceTo(pos)); // pixels per unit there
    let best = 1, act = null, name = '';
    const offer = (score, n, fn) => { if (score < best) { best = score; name = n; act = fn; } };
    for (const k of karts) offer(away(k.obj.position, px, py, 0.9) / (pad || (on && on !== trackMesh) ? 30 : Math.max(50, pxPer(k.obj.position) * 1.3)), 'kart' + k.i, () => boostKart(k.i));
    for (const b of starBits) offer(away(b.pos, px, py) / Math.max(on ? 32 : 46, pxPer(b.pos) * 1.1), 'rr_star' + b.i, () => tapStar(b));
    if (act) { act(); return name; }
    if (pad) { tapPad(pad); return 'rr_pad' + pad.i; }
    if (on === arch) { startRace(); return 'rr_arch'; }
    if (on === stand) { cheer(); return 'rr_stand'; }
    if (on === launcher) { fireworks(); return 'rr_fire'; }
    if (on === trackMesh) { pulseTrack(hit.point); return 'rr_track'; }

    offer(away(comet.position, px, py) / 50, 'rr_comet', tapComet);
    for (const p of planets) offer(away(p.obj.position, px, py) / Math.max(44, pxPer(p.obj.position) * p.r * 1.15), 'rr_planet' + p.i, () => tapPlanet(p));
    if (sunDisc.visible) offer(away(sunDisc.position, px, py) / 46, 'sun', cycleTime);
    offer(away(arch.position, px, py, 5.8) / 60, 'rr_arch', startRace);
    offer(away(stand.position, px, py, 1.5) / 60, 'rr_stand', cheer);
    offer(away(launcher.position, px, py, 0.6) / 50, 'rr_fire', fireworks);
    if (act) act();
    return act ? name : '';
  }

  // ---------------------------------------------------------------- per frame
  let sparkIn = 0, sparkAt = 0;
  function update(dt, t) {
    sched.update(dt);
    if (!sched.has('arch')) pace = 1;
    trackMat.map.offset.y = mod(trackMat.map.offset.y - dt * 0.35, 1);
    stepPulses(dt);

    for (const k of karts) race(k, dt, t);
    for (const k of karts) {
      placeKart(k, dt);
      if (k.trail > 0) {
        k.hist.push({ s: k.s, off: k.off, h: k.h });
        while (k.hist.length > 2 && k.hist[1].s < k.s - 1.1 - ROWS * STEP) k.hist.shift();
      }
    }
    wheels.instanceMatrix.needsUpdate = discs.instanceMatrix.needsUpdate = true;
    stepTrails();
    if ((sparkIn -= dt) <= 0) { // exhaust: one spark at a time, each kart in turn
      sparkIn = 0.035;
      const k = karts[sparkAt++ % NK], q = wp.set(sparkAt % 4 < 2 ? 0.24 : -0.24, 0.6, -1.45).applyMatrix4(k.obj.matrix);
      parts.emit(1, q.x, q.y, q.z, { color: ['#ffe58a', '#ff9a3d', '#ffffff'], speed: 0.6, up: 0.7, size: 0.13, life: 0.45, g: 1 });
    }

    for (const p of pads) {
      p.charged = Math.max(0, p.charged - dt); p.flash = Math.max(0, p.flash - dt);
      const lit = p.charged > 0 || p.flash > 0;
      const g = lit ? 0.7 + 0.3 * Math.sin(t * 24) : 0.75 + 0.25 * Math.sin(t * 5 + p.i * 2);
      p.chev.material.color.setRGB(g * (lit ? 1 : 0.2), g, g * (lit ? 0.35 : 1));
    }
    for (const b of starBits) {
      b.spin += dt * 0.9;
      b.pos.copy(b.home); b.pos.y += Math.sin(t * 1.1 + b.i * 1.7) * 0.35 + b.hop;
      stars.setMatrixAt(b.i, mat4.compose(b.pos, quat.setFromEuler(eul.set(0, b.spin + b.extra, 0)), up.setScalar(b.size)));
    }
    stars.instanceMatrix.needsUpdate = true;
    for (const p of planets) p.obj.rotation.y += dt * p.spin;
    cometA += dt * cometV;
    placeComet();
    parts.step(dt);
  }

  function reset() {
    pace = 1;
    for (const k of karts) k.boost = k.kick = 0;
    for (const p of pads) p.charged = p.flash = 0;
  }

  // ---------------------------------------------------------------- sounds
  const n2f = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const pluck = (s, t0, n, vol, dur, type = 'triangle') => { s.tone({ at: t0, dur, type, f: n2f(n), low: 2400, vol }); };
  // Eight bars at 120 bpm. The engine blends second 16-17 into second 0-1, so the notes of the
  // very first beat are written at the end instead, where the blend starts at full level.
  function bed(s) {
    const BEAT = 0.5, note = (t0, n, vol, dur, type) => pluck(s, t0 < 0.45 ? t0 + 16 : t0, n, vol, dur, type);
    const chords = [[41, 65, 69, 72], [43, 67, 71, 74], [40, 64, 67, 71], [45, 64, 69, 72], [41, 65, 69, 76], [43, 67, 71, 74], [36, 64, 67, 72], [43, 62, 67, 71]];
    chords.forEach(([b, ...c], bar) => {
      const t0 = bar * 4 * BEAT;
      [0, 1.5, 2, 3, 3.5].forEach((q, i) => note(t0 + q * BEAT, i === 3 ? b + 12 : b, 0.6, 0.32));
      for (let i = 0; i < 8; i++) note(t0 + i * BEAT / 2, c[[0, 1, 2, 1, 0, 2, 1, 2][i]] + (i === 5 ? 12 : 0), 0.22, 0.28);
      for (let q = 0; q < 4; q++) s.noise({ at: t0 + (q + 0.5) * BEAT, dur: 0.05, type: 'highpass', f: 6000, vol: 0.12, attack: 0.001 });
    });
    [[2, 84, 1], [3, 81, 1], [4, 79, 2], [7, 83, 1], [8, 79, 1.5], [10, 76, 1], [12, 81, 2], [15, 84, 1], [16, 88, 1], [17.5, 84, 1], [19, 81, 1], [20, 83, 1.5], [22, 79, 1], [24, 84, 2], [27, 79, 1], [28, 81, 1], [29, 83, 2]]
      .forEach(([q, n, d]) => s.tone({ at: q * BEAT, dur: d * BEAT * 1.2, type: 'square', f: n2f(n), low: 1700, vib: [5.5, 5], vol: 0.13, attack: 0.02 }));
  }

  return {
    group, presets: PRESETS,
    camera: { pos: [20.5, 15, 24], target: [0, 1.4, 0], minDistance: 12, maxDistance: 42, maxPolarAngle: 1.95 },
    fog: { near: 90, far: 480, color: 'horizon' },
    sounds: {
      rr_bed: [17, 0.1, 0, bed],
      rr_boost: [1.4, 0.6, 0.03, (s) => {
        s.noise({ dur: 1.2, f: [[0, 500], [0.35, 3800], [1.1, 900]], q: 0.8, vol: 0.6, env: [[0.12, 1], [0.5, 0.6], [1.2, 0]] });
        s.tone({ dur: 0.9, type: 'sawtooth', f: [[0, 130], [0.4, 420], [0.85, 300]], low: 1300, vol: 0.4, env: [[0.08, 0.9], [0.5, 0.6], [0.9, 0]] });
        [72, 76, 79, 83, 86, 91].forEach((n, i) => pluck(s, 0.05 + i * 0.07, n, 0.4, 0.4));
      }],
      rr_beep: [0.35, 0.5, 0, (s) => { s.tone({ dur: 0.3, type: 'square', f: 440, low: 1800, vol: 0.5 }); s.tone({ dur: 0.25, f: 880, vol: 0.3 }); }],
      rr_go: [1.2, 0.6, 0, (s) => [69, 76, 81, 85].forEach((n) => s.tone({ dur: 1.1, type: 'square', f: n2f(n), low: 2600, vol: 0.28, env: [[0.01, 1], [0.6, 0.7], [1.1, 0]] }))],
      rr_pad: [0.7, 0.5, 0, (s) => { s.tone({ dur: 0.5, type: 'triangle', f: [[0, 260], [0.45, 1250]], vol: 0.7 }); [0, 0.1, 0.2].forEach((a, i) => s.tone({ at: a, dur: 0.25, f: 700 * (1 + i * 0.34), vol: 0.35 })); }],
      rr_star: [1.5, 0.45, 0, (s) => [[1, 1], [2, 0.4], [2.76, 0.35], [5.4, 0.15]].forEach(([m, v]) => s.tone({ dur: 1.4 / Math.sqrt(m), f: 784 * m, vol: v * 0.6, attack: 0.002 }))],
      rr_planet: [1.9, 0.6, 0.02, (s) => { s.tone({ dur: 1.8, f: [[0, 110], [0.5, 230], [1.7, 90]], vib: [7, 22], vol: 0.8, env: [[0.06, 1], [1, 0.7], [1.8, 0]] }); s.tone({ dur: 1.6, type: 'triangle', f: [[0, 330], [0.5, 690], [1.5, 270]], vib: [7, 50], vol: 0.25, env: [[0.06, 1], [1.6, 0]] }); }],
      rr_comet: [2.2, 0.5, 0.03, (s) => { s.noise({ dur: 2.1, f: [[0, 5200], [2, 700]], q: 1.4, vol: 0.5, env: [[0.3, 1], [2.1, 0]] }); for (let i = 0; i < 12; i++) s.tone({ at: i * 0.13, dur: 0.3, f: n2f(100 - i * 2 - (i % 3)), vol: 0.25 }); }],
      rr_cheer: [3.4, 0.6, 0.03, (s) => {
        s.noise({ dur: 3.3, f: [[0, 700], [0.5, 1300], [3.2, 850]], q: 0.7, vol: 0.9, env: [[0.35, 1], [2, 0.7], [3.3, 0]], flutter: [11, 0.25] });
        for (let i = 0; i < 9; i++) { const f = 280 + (i * 97) % 330, a = (i * 0.29) % 1.7; s.tone({ at: a, dur: 0.8, type: 'sawtooth', f: [[0, f], [0.3, f * 1.5], [0.75, f * 1.2]], low: 1300, vol: 0.12, vib: [6, 8], env: [[0.12, 1], [0.5, 0.8], [0.8, 0]] }); }
        [0.5, 1.6].forEach((a) => s.tone({ at: a, dur: 0.5, f: [[0, 1700], [0.15, 2600], [0.45, 1900]], vol: 0.18 }));
      }],
      rr_fizz: [0.85, 0.35, 0.08, (s) => { s.tone({ dur: 0.8, f: [[0, 600], [0.78, 2500]], vib: [16, 60], vol: 0.6, env: [[0.08, 0.8], [0.8, 0]] }); s.noise({ dur: 0.8, f: 3400, vol: 0.4, env: [[0.05, 1], [0.8, 0]] }); }],
      rr_bang: [1.4, 0.75, 0.12, (s) => { s.tone({ dur: 0.45, f: [[0, 160], [0.4, 42]], attack: 0.002 }); s.noise({ dur: 0.6, type: 'lowpass', f: [[0, 3200], [0.5, 300]], vol: 0.9, attack: 0.002 }); for (let i = 0; i < 18; i++) s.noise({ at: 0.25 + i * 0.055, dur: 0.03, type: 'highpass', f: 4200, vol: 0.3 * (1 - i / 20), attack: 0.001 }); }],
      rr_pulse: [1.3, 0.45, 0, (s) => [60, 62, 64, 67, 69, 72, 76].forEach((n, i) => pluck(s, i * 0.08, n + 7, 0.5, 0.5))],
    },
    loopNames: ['rr_bed'],
    joins: [...karts.map((k) => 'kart' + k.i), 'rr_arch', ...pads.map((p) => 'rr_pad' + p.i), ...planets.map((p) => 'rr_planet' + p.i), ...starBits.map((b) => 'rr_star' + b.i), 'rr_comet', 'rr_stand', 'rr_fire', 'rr_track', 'sun'],

    onLighting(cur) {
      paintSky(cur);
      trackMat.color.copy(cur.colors.track);
      karts.forEach((k, i) => discs.setColorAt(i, col.copy(k.tint).multiplyScalar(cur.nums.under * 1.3)));
      discs.instanceColor.needsUpdate = true;
      discs.material.opacity = 0.4 + 0.45 * cur.nums.under;
    },
    onTime() { audio.setBeds(['rr_bed']); },
    busy: () => sched.busy(),
    reset, tap, update,
    debug: { karts, pads, planets, starBits, comet, arch, stand, launcher, track, LEN, trackAt, ahead },

    dispose() {
      parts.dispose();
      for (const m of [wheels, discs, stars, crowd]) m.dispose();
      disposeObject(group);
    },
  };
}
