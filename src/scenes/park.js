// A busy theme park. The star is a roller coaster with a chain lift, a steep drop, a vertical loop,
// a camel-back hill and banked turns; around it are a carousel, drop tower, pirate ship, chair
// swings, a flower-shaped wheel, spinning teacups, stalls, a crowd and a hot-air balloon.
//
// Kept cheap for the panel's GPU: static things are merged, people and seats are instanced, and
// every light in the park is plain geometry whose chase is one scrolling texture offset.
// Layout: +x is right and +z is towards the home camera.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, vnoise, makeRand, prep, paint, jitter, mesh, box, tube, cone,
  mergeGeometries, makeParticles, makeScheduler, disposeObject, TAU, TINY,
} from '../kit.js';

// Extra keys: led (brightness of every light), rideR,G,B/groundI/pathR,G,B (multipliers that lift the
// paint, grass and paths out of the dark), cloud (cloud tint), pool (light on the ground
// under the lamps), balloon (glow of the hot-air balloon).
const PRESETS = {
  day: { top: '#2f8fe6', horizon: '#cfeaf8', el: 50, az: 52, sun: '#fff4de', sunI: 2.5, disc: '#fff6d0',
    hemiSky: '#e4f3ff', hemiGround: '#bfcf98', hemiI: 1.15, stars: 0, glow: 0.25,
    led: 0.95, rideR: 1, rideG: 1, rideB: 1, groundI: 1, pathR: 1, pathG: 1, pathB: 1, cloud: '#ffffff', balloon: 1.05, pool: 0 },
  sunset: { top: '#6a4fb4', horizon: '#ffb45e', el: 24, discEl: 5.5, az: -104, sun: '#ffb070', sunI: 2.3, disc: '#ffe59a',
    hemiSky: '#ffd2a8', hemiGround: '#a8764a', hemiI: 1.9, stars: 0.1, glow: 0.75,
    led: 1.35, rideR: 1.1, rideG: 1.12, rideB: 1.15, groundI: 1, pathR: 1.15, pathG: 1.05, pathB: 0.95, cloud: '#ffb9a0', balloon: 1.5, pool: 0.12 },
  night: { top: '#050a2c', horizon: '#26357f', el: 46, discEl: 8, az: -70, sun: '#a9bcff', sunI: 1.0, disc: '#f4f1e2',
    hemiSky: '#7c8ee0', hemiGround: '#3a3f86', hemiI: 1.55, stars: 1, glow: 0.1,
    led: 1.75, rideR: 3.3, rideG: 2.55, rideB: 1.5, groundI: 1.15, pathR: 3.2, pathG: 2.1, pathB: 1.05, cloud: '#5a68b4', balloon: 4, pool: 0.27 },
};

const RED = '#e8263f', YEL = '#ffcf33', TEAL = '#1fb9b4', BLUE = '#2f7fe0', PINK = '#ff5fa2', PURP = '#8a4fe0', CREAM = '#fff4dc', LIME = '#7ed348', ORANGE = '#ff8a2a';
const PARTY = [RED, YEL, TEAL, BLUE, PINK, PURP, LIME, ORANGE];
const GLOW = ['#ff3b5c', '#ffb52e', '#ffe94a', '#4dff7c', '#3fd8ff', '#6d86ff', '#d565ff', '#ff62b8'];
const CONFETTI = [...GLOW, '#ffffff'];

const CAROUSEL = [0, 3.4], TOWER = [-7.6, -9.7], SHIP = [11.6, 2.6], SWINGS = [-8.3, 1.2], WHEEL = [-16.3, -0.6];
const CUPS = [-8.7, 8.7], POPCORN = [5.9, 8.6], ICE = [10.6, 9.2], SELLER = [-4.7, 11.6], STRIKER = [6.1, -0.2], ARCH = [0, 12.2], SKYBALLOON = [3.5, 14.5, -29];

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(4321);
  const jit = (c, amt = 0.05) => jitter(c, amt, rand);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const sched = makeScheduler();
  const parts = makeParticles(group, 280);
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const mod = (a, n) => ((a % n) + n) % n;
  const UP = V(0, 1, 0), ONE = V(1, 1, 1);
  const mat4 = new THREE.Matrix4(), mat4b = new THREE.Matrix4(), quat = new THREE.Quaternion(), eul = new THREE.Euler(), tmp = V(), tmp2 = V();
  const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
  const swell = (k, a, b) => smoothstep(0, a, k) * smoothstep(1, b, k); // up by a, down from b

  // ---------------------------------------------------------------- materials
  const lambert = (o) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...o });
  const rideMat = lambert(), thinMat = lambert({ side: THREE.DoubleSide, shadowSide: THREE.BackSide }); // BackSide keeps shadows from speckling
  const groundMat = lambert(), pathMat = lambert(), farMat = lambert(), cloudMat = lambert({ fog: false }), skyMat = lambert({ side: THREE.DoubleSide });

  // One tiny texture gives every light its chase: the lower half is a travelling pulse, the upper
  // half is always on. Values are stored linear, because sRGB textures lose mipmaps on WebGL 1.
  function makeLed(speed) {
    const W = 16, H = 4, data = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = y > 1 ? 1 : 0.3 + 0.7 * smoothstep(0.42, 0.22, Math.abs((x + 0.5) / W - 0.5));
      data.fill(255 * v, (y * W + x) * 4, (y * W + x) * 4 + 3); data[(y * W + x) * 4 + 3] = 255;
    }
    const map = new THREE.DataTexture(data, W, H);
    map.wrapS = THREE.RepeatWrapping; map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true; map.needsUpdate = true;
    return { mat: new THREE.MeshBasicMaterial({ map, vertexColors: true, side: THREE.DoubleSide }), map, speed, boost: 0 };
  }
  const leds = { all: makeLed(0.55), coaster: makeLed(0.7), wheel: makeLed(0.6) };
  // Collects bulbs (octahedra) and strips (ribbons) into one geometry.
  function lights() {
    const pos = [], uv = [], col = [];
    const push = (p, u, v, c) => { pos.push(p.x, p.y, p.z); uv.push(u, v); col.push(c.r, c.g, c.b); };
    const O = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]].map((a) => V(...a));
    const F = [[0, 1, 2], [1, 3, 2], [3, 4, 2], [4, 0, 2], [1, 0, 5], [3, 1, 5], [4, 3, 5], [0, 4, 5]];
    const L = {
      bulb(x, y, z, color, phase = null, r = 0.13) { // phase null = steady
        const c = C(color);
        for (const f of F) for (const i of f) push(tmp.copy(O[i]).multiplyScalar(r).add(tmp2.set(x, y, z)), phase === null ? 0 : phase, phase === null ? 0.75 : 0.25, c);
        return L;
      },
      // a, b: the two edges of a ribbon, as point lists; colorAt(i); per = pulses along its length
      strip(a, b, colorAt, per) {
        const n = a.length - 1;
        for (let i = 0; i < n; i++) {
          const c = C(colorAt(i)), u0 = per ? i / n * per : 0, u1 = per ? (i + 1) / n * per : 0, v = per ? 0.25 : 0.75;
          push(a[i], u0, v, c); push(b[i], u0, v, c); push(b[i + 1], u1, v, c); push(a[i], u0, v, c); push(b[i + 1], u1, v, c); push(a[i + 1], u1, v, c);
        }
        return L;
      },
      // a straight ribbon from p to q, w wide in direction side
      line(p, q, side, w, color, per) { const o = side.clone().multiplyScalar(w / 2); return L.strip([p.clone().add(o), q.clone().add(o)], [p.clone().sub(o), q.clone().sub(o)], () => color, per); },
      done() {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        return g;
      },
    };
    return L;
  }
  // an upright ribbon round a circle
  const hoop = (L, r, y, color, per, w = 0.1, n = 28) => {
    const ring = (h) => Array.from({ length: n + 1 }, (_, i) => V(Math.sin(i / n * TAU) * r, h, Math.cos(i / n * TAU) * r));
    L.strip(ring(y + w / 2), ring(y - w / 2), () => color, per);
  };
  const glow = lights(); // every light that stands still
  const pools = [];
  const still = [], low = []; // merged scenery; `low` hugs the ground, so it skips the shadow pass

  // ---------------------------------------------------------------- geometry helpers
  const strut = (color, a, b, r, seg = 5, r2 = r) => { // a rod between two points
    const d = tmp.subVectors(b, a), len = d.length(), g = new THREE.CylinderGeometry(r2, r, len, seg, 1, true).translate(0, len / 2, 0);
    return prep(g, C(color)).applyQuaternion(quat.setFromUnitVectors(UP, d.normalize())).translate(a.x, a.y, a.z);
  };
  const ball = (color, r, x, y, z) => prep(new THREE.IcosahedronGeometry(r, 0), C(color)).translate(x, y, z);
  const lathe = (color, pts, seg) => prep(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), seg), C(color));
  // a surface of revolution whose slices alternate in colour
  const striped = (cols, pts, seg) => {
    const g = prep(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), seg)), cc = cols.map(C);
    return paint(g, (c) => cc[Math.floor(mod(Math.atan2(c.x, c.z), TAU) / TAU * seg) % cc.length]);
  };
  const tris = (color, pts) => { const g = new THREE.BufferGeometry().setFromPoints(pts); g.computeVertexNormals(); return prep(g, C(color)); };
  const flag = (color, x, y, z, h = 0.9) => [tube('#f4f4f8', 0.035, 0.035, h, x, y + h / 2, z),
    tris(color, [V(0, 0, 0), V(0, -0.4, 0), V(0.75, -0.2, 0.08)]).translate(x, y + h, z)];
  const instanced = (geo, mat, n, cast, parent = group) => {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.frustumCulled = false; m.castShadow = cast;
    parent.add(m);
    return m;
  };
  const rideAt = ([x, z], yaw = 0, y = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = yaw; group.add(g); return g; };
  const place = (geo, [x, z], yaw = 0) => { still.push(geo.rotateY(yaw).translate(x, 0, z)); };

  // ---------------------------------------------------------------- ground, out to the fog
  const heightAt = (x, z) => {
    const R = Math.hypot(x, z);
    return smoothstep(42, 95, R) * (vnoise(x * 0.021 + 7, z * 0.021 + 3) * 9 - 2.5) * smoothstep(420, 230, R);
  };
  {
    const radii = [0, 3, 6, 9, 12, 15, 18, 21, 24, 28, 34, 42, 52, 64, 78, 96, 120, 155, 205, 275, 360, 470], N = 40, pos = [];
    const at = (i, j) => { const r = radii[i], a = (mod(j, N) + (i % 2) * 0.5) / N * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r; return [x, heightAt(x, z), z]; };
    for (let i = 0; i < radii.length - 1; i++) for (let j = 0; j < N; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1);
      if (i === 0) { pos.push(...a, ...d, ...c); continue; }
      if (i % 2) pos.push(...a, ...b, ...d, ...a, ...d, ...c); else pos.push(...a, ...b, ...c, ...b, ...d, ...c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const A = C('#6fbf4b'), B = C('#8fd15c'), D = C('#5aa845');
    paint(g, (c) => { const n = vnoise(c.x * 0.11 + 5, c.z * 0.11), k = Math.hypot(c.x, c.z) > 45 ? vnoise(c.x * 0.03, c.z * 0.03 + 9) : n; return jit(k < 0.42 ? A : k < 0.68 ? B : D, 0.035); });
    group.add(mesh(g, groundMat, false, true));
  }

  // ---------------------------------------------------------------- paths
  {
    const bits = [], edge = '#c99f6b', top = '#efdcb6';
    const disc = (r, x, z) => bits.push(prep(new THREE.CircleGeometry(r + 0.22, 30), C(edge)).rotateX(-Math.PI / 2).translate(x, 0.03, z), prep(new THREE.CircleGeometry(r, 30), C(top)).rotateX(-Math.PI / 2).translate(x, 0.07, z));
    const strip = (x0, z0, x1, z1, w) => {
      const len = Math.hypot(x1 - x0, z1 - z0), yaw = Math.atan2(x1 - x0, z1 - z0);
      for (const [ww, y, c] of [[w + 0.44, 0.03, edge], [w, 0.07, top]]) bits.push(prep(new THREE.PlaneGeometry(ww, len), C(c)).rotateX(-Math.PI / 2).rotateY(yaw).translate((x0 + x1) / 2, y, (z0 + z1) / 2));
    };
    disc(5.5, ...CAROUSEL); disc(3.1, ...CUPS); disc(2.5, ...SWINGS); disc(1.9, ...TOWER);
    strip(0, 7, 0, 17.5, 3.2); strip(-4, 5.4, -17, 5.0, 1.8); strip(4, 6.4, 17, 6.2, 1.8); strip(-16.3, 5, -16.3, 1, 1.6);
    strip(0, 11, 11.5, 11.2, 1.8); strip(0, 11.2, -8, 11.8, 1.6);
    group.add(mesh(mergeGeometries(bits), pathMat, false, true));
  }

  // ================================================================ THE COASTER
  // The centre line is sampled once into position p, tangent t, side s and up u. Ordinary track
  // takes its side from world-up and is then banked; inside the loop, where world-up would flip
  // the train over, the side stays the way it was when the loop began. Both agree at the bottom.
  const LOOP_X = -1.6, LOOP_R = 3.9, LOW = 1.05, N = 520;
  const LOOP_IN = V(LOOP_X, LOW, -3.1), LOOP_OUT = V(LOOP_X, LOW, -5.3);
  const track = { p: [], t: [], s: [], u: [] };
  let LEN = 0, loopA = 0, loopB = 0;
  {
    const pts = [[-9.5, 1.25, -14], [-7, 1.25, -14], [-4.5, 1.25, -14], [-2, 1.3, -14], [0, 1.9, -14], [2, 3.7, -14], [4.4, 6, -14], [6.8, 8.3, -14], [9.2, 10.6, -14], [11, 11.9, -14]].map((a) => V(...a));
    for (let i = 0; i <= 8; i++) { const a = lerp(-90, 90, i / 8) * Math.PI / 180; pts.push(V(12.3 + Math.cos(a) * 5, lerp(12.2, 11.4, i / 8), -8.8 + Math.sin(a) * 5)); }
    pts.push(...[[10.8, 11, -3.75], [9.6, 9.4, -3.7], [8.5, 7.1, -3.6], [7.4, 4.8, -3.5], [6.2, 2.8, -3.4], [4.6, 1.45, -3.2], [2.8, LOW, -3.1], [0.6, LOW, -3.1]].map((a) => V(...a)));
    for (let i = 0; i <= 20; i++) { const a = i / 20 * TAU; pts.push(V(LOOP_X - Math.sin(a) * LOOP_R, LOW + LOOP_R * (1 - Math.cos(a)), lerp(-3.1, -5.3, smoothstep(0, 1, i / 20)))); }
    pts.push(...[[-3.8, LOW, -5.3], [-5.6, 1.5, -5.3], [-7.2, 2.65, -5.25], [-8.8, 3.6, -5.2], [-10.4, 3.7, -5.2], [-12, 3.2, -5.2]].map((a) => V(...a)));
    for (let i = 1; i <= 8; i++) { const a = lerp(90, 270, i / 8) * Math.PI / 180; pts.push(V(-12 + Math.cos(a) * 4.4, 3.2 - 1.9 * smoothstep(0, 1, i / 8), -9.6 + Math.sin(a) * 4.4)); }
    // resample evenly, then average neighbours a few times so no joint has a kink
    const M = 150;
    let line = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    line.arcLengthDivisions = 1500;
    let sp = line.getSpacedPoints(M).slice(0, M);
    for (let n = 0; n < 4; n++) sp = sp.map((p, i) => p.clone().multiplyScalar(0.5).addScaledVector(sp[(i + 1) % M], 0.25).addScaledVector(sp[(i + M - 1) % M], 0.25));
    line = new THREE.CatmullRomCurve3(sp, true, 'centripetal');
    line.arcLengthDivisions = 2000;
    LEN = line.getLength();
    for (let i = 0; i < N; i++) { track.p.push(line.getPointAt(i / N)); track.t.push(line.getTangentAt(i / N).normalize()); }
  }
  const nearest = (v) => { let best = 1e9, bi = 0; track.p.forEach((p, i) => { const d = p.distanceToSquared(v); if (d < best) { best = d; bi = i; } }); return bi; };
  {
    loopA = nearest(LOOP_IN); loopB = nearest(LOOP_OUT);
    const flat = [], raw = [];
    for (let i = 0; i < N; i++) {
      const t = track.t[i], inLoop = i > loopA && i < loopB;
      flat.push(inLoop ? V(0, 0, 1).addScaledVector(t, -t.z).normalize() : V().crossVectors(UP, t).normalize());
      raw.push(inLoop ? 0 : tmp.subVectors(track.t[(i + 1) % N], track.t[(i + N - 1) % N]).dot(flat[i]) / (2 * LEN / N));
    }
    for (let i = 0; i < N; i++) {
      let k = 0;
      for (let j = -9; j <= 9; j++) k += raw[mod(i + j, N)] / 19;
      const bank = Math.max(-0.8, Math.min(0.8, k * 3.8)) * smoothstep(0, 14, i <= loopA ? loopA - i : i >= loopB ? i - loopB : 0);
      const u0 = V().crossVectors(track.t[i], flat[i]);
      track.u.push(u0.multiplyScalar(Math.cos(bank)).addScaledVector(flat[i], Math.sin(bank)).normalize());
      track.s.push(V().crossVectors(track.u[i], track.t[i]).normalize());
    }
  }
  const frame = () => ({ p: V(), t: V(), s: V(), u: V() });
  function trackAt(dist, o) {
    const f = mod(dist, LEN) / LEN * N, i = Math.floor(f) % N, j = (i + 1) % N, a = f - Math.floor(f);
    for (const k in o) o[k].lerpVectors(track[k][i], track[k][j], a);
    return o;
  }
  const onTrack = (o, side, h) => V().copy(o.p).addScaledVector(o.s, side).addScaledVector(o.u, h);
  const distAt = (x, y, z) => nearest(V(x, y, z)) / N * LEN;
  const S_STOP = distAt(-4.2, 1.25, -14), S_TOP = (() => { let b = 0; track.p.forEach((p, i) => { if (p.y > track.p[b].y) b = i; }); return b / N * LEN; })();
  const TOP_Y = track.p[Math.round(S_TOP / LEN * N) % N].y, S_LIFT = distAt(-1, 1.5, -14);

  const coaster = new THREE.Group();
  group.add(coaster);
  const legs = []; // [a, b, radius], kept for the clearance test
  {
    const SEG = 200, pos = [], col = [], o = frame(), rings = [];
    // each profile runs anticlockwise seen with the train coming towards you, so faces point outwards
    const PROFILES = [
      [[[0.36, -0.1], [0.5, -0.1], [0.43, 0.04]], C('#ff3148')], [[[-0.5, -0.1], [-0.36, -0.1], [-0.43, 0.04]], C('#ff3148')],
      [[[-0.12, -0.42], [0.12, -0.42], [0.12, -0.2], [-0.12, -0.2]], C('#c21a3c')],
    ];
    for (let i = 0; i <= SEG; i++) { trackAt(i / SEG * LEN, o); rings.push(PROFILES.map(([pr]) => pr.map(([a, b]) => onTrack(o, a, b)))); }
    const put = (c, ...v) => { for (const p of v) { pos.push(p.x, p.y, p.z); col.push(c.r, c.g, c.b); } };
    for (let i = 0; i < SEG; i++) PROFILES.forEach(([pr, c], k) => pr.forEach((_, a) => {
      const b = (a + 1) % pr.length, A = rings[i][k], B = rings[i + 1][k];
      put(c, A[a], A[b], B[b], A[a], B[b], B[a]);
    }));
    const TIES = 130, yel = C('#ffd23f'), dark = C('#e0a020');
    for (let i = 0; i < TIES; i++) { // a flat V under the rails: top and underside
      trackAt((i + 0.5) / TIES * LEN, o);
      const e = o.t.clone().multiplyScalar(0.07);
      for (const d of [-1, 1]) {
        const a = onTrack(o, d * 0.42, -0.08), b = onTrack(o, 0, -0.24), q = [a.clone().sub(e), a.clone().add(e), b.clone().add(e), b.clone().sub(e)];
        const top = d > 0 ? [0, 3, 2, 1] : [0, 1, 2, 3], w = top.map((n) => q[n]);
        put(yel, w[0], w[1], w[2], w[0], w[2], w[3]); put(dark, w[2], w[1], w[0], w[3], w[2], w[0]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();

    // Supports. A leg is only built where it stays clear of every other piece of track and its train.
    const body = [g], white = '#f3f6fc';
    const clear = (a, b, from) => {
      for (let k = 0; k <= 14; k++) {
        tmp.lerpVectors(a, b, k / 14);
        for (let j = 0; j < N; j += 2) {
          if (Math.abs(mod(j / N * LEN - from + LEN / 2, LEN) - LEN / 2) < 2.4) continue;
          if (tmp2.copy(track.p[j]).addScaledVector(track.u[j], 0.6).distanceTo(tmp) < 1.35) return false;
        }
      }
      return true;
    };
    const leg = (a, b, r) => { legs.push([a.clone(), b.clone(), r]); body.push(strut(white, a, b, r, 5, r * 0.8), prep(new THREE.CylinderGeometry(r * 1.9, r * 2.2, 0.24, 5), C(BLUE)).translate(a.x, 0.12, a.z)); };
    const count = Math.round(LEN / 3.4);
    for (let i = 0; i < count; i++) {
      const s = i / count * LEN, k = s / LEN * N;
      if (k > loopA - 6 && k < loopB + 6) continue;
      trackAt(s, o);
      const top = onTrack(o, 0, -0.36);
      if (top.y < 0.5) continue;
      if (top.y > 5) {
        const side = V(o.s.x, 0, o.s.z).normalize(), feet = [-1, 1].map((d) => V(top.x, 0, top.z).addScaledVector(side, d * (0.5 + top.y * 0.12)));
        if (feet.every((f) => clear(f, top, s))) {
          feet.forEach((f) => leg(f, top, 0.13));
          for (const h of [0.35, 0.68]) body.push(strut(white, V().lerpVectors(feet[0], top, h), V().lerpVectors(feet[1], top, h), 0.06, 4));
          continue;
        }
      }
      const foot = V(top.x, 0, top.z);
      if (clear(foot, top, s)) leg(foot, top, 0.13);
    }
    // the loop leans on two struts that stay outside it, so nothing stands in front of the ring
    for (const [q, d] of [[0.33, -1], [0.67, 1]]) {
      trackAt(lerp(loopA, loopB, q) / N * LEN, o);
      const top = onTrack(o, 0, -0.36), foot = V(LOOP_X + d * (LOOP_R + 2.4), 0, top.z);
      leg(foot, top, 0.17);
      trackAt(lerp(loopA, loopB, d < 0 ? 0.22 : 0.78) / N * LEN, o);
      const mid = onTrack(o, 0, -0.36), on = V().lerpVectors(foot, top, mid.y / top.y);
      body.push(strut(white, on, mid, 0.09, 4));
    }
    coaster.add(mesh(mergeGeometries(body), rideMat, true, false));

    // light ribbons down both sides of the track
    const L = lights(), n = 192;
    for (const d of [-1, 1]) {
      const a = [], b = [];
      for (let i = 0; i <= n; i++) { trackAt(i / n * LEN, o); a.push(onTrack(o, d * 0.53, 0.05)); b.push(onTrack(o, d * 0.56, -0.13)); }
      L.strip(a, b, (i) => GLOW[Math.floor(i / n * 24) % 8], 64);
    }
    coaster.add(new THREE.Mesh(L.done(), leds.coaster.mat));
  }

  // --- station, at the back
  {
    const X = -7.6, Z = -14, W = 8.4;
    for (const d of [-1, 1]) {
      still.push(box('#e9d3a6', W, 1.1, 1.7, X, 0.55, Z + d * 1.8), box(BLUE, W, 0.18, 1.8, X, 1.14, Z + d * 1.8));
      for (const x of [-3.8, 0, 3.8]) still.push(tube(CREAM, 0.1, 0.1, 2.9, X + x, 2.6, Z + d * 2.3));
      for (let i = 0; i < 8; i++) still.push(box(i % 2 ? CREAM : RED, W / 8 + 0.1, 0.12, 2.9, 0, 0, 0).rotateX(d * 0.38).translate(X + (i - 3.5) * (W / 8 + 0.1), 4.45, Z + d * 1.3));
      for (let i = 0; i < 13; i++) glow.bulb(X - 4.4 + i * 0.735, 3.85, Z + d * 2.72, GLOW[i % 8], i / 3, 0.12);
    }
    still.push(box(YEL, W + 1.2, 0.2, 0.3, X, 5.02, Z), ...flag(PINK, X - 4.5, 5, Z), ...flag(TEAL, X + 4.5, 5, Z));
  }

  // --- the train
  const CARS = 5, GAP = 1.55, CAR_LEN = 1.36;
  const carGeo = mergeGeometries([
    box('#ffffff', 0.96, 0.3, CAR_LEN, 0, 0.27, 0), box('#ffffff', 0.12, 0.26, 1.0, -0.44, 0.52, -0.12), box('#ffffff', 0.12, 0.26, 1.0, 0.44, 0.52, -0.12),
    box('#ffffff', 0.96, 0.34, 0.2, 0, 0.55, 0.54).rotateX(0), box('#ffffff', 0.96, 0.66, 0.16, 0, 0.72, -0.6), box('#33364a', 0.74, 0.06, 0.9, 0, 0.44, -0.05),
    box('#b9bccb', 0.8, 0.07, 0.07, 0, 0.72, 0.3), box('#2a2c3c', 1.04, 0.16, 0.3, 0, 0.08, 0.42), box('#2a2c3c', 1.04, 0.16, 0.3, 0, 0.08, -0.42), box('#2a2c3c', 0.14, 0.1, 0.4, 0, 0.18, -0.85),
  ]);
  const cars = instanced(carGeo, rideMat, CARS, true, coaster);
  [YEL, PINK, TEAL, ORANGE, PURP].forEach((c, i) => cars.setColorAt(i, C(c)));
  const nose = mesh(mergeGeometries([
    prep(new THREE.ConeGeometry(0.44, 0.75, 6), C(RED)).rotateX(Math.PI / 2).scale(1.05, 0.62, 1).translate(0, 0.36, 1.03),
    ball('#ffffff', 0.13, -0.3, 0.55, 0.72), ball('#ffffff', 0.13, 0.3, 0.55, 0.72), box('#ffffff', 0.1, 0.32, 0.5, 0, 0.62, 0.86),
  ]), rideMat, false);
  nose.matrixAutoUpdate = false;
  coaster.add(nose);
  const train = { s: S_STOP, v: 0, wait: 1.5, boost: 0, arms: 0, mats: Array.from({ length: CARS }, () => new THREE.Matrix4()), pos: Array.from({ length: CARS }, () => V()), centre: V() };
  const tf = frame();
  function stepTrain(dt) {
    const T = train, centreS = mod(T.s - 2 * GAP, LEN), b = T.boost;
    trackAt(centreS, tf);
    const toStop = mod(S_STOP - T.s, LEN);
    let want;
    if (T.wait > 0) { // in the station
      T.wait -= dt * (b > 0.02 ? 20 : 1); want = 0;
      if (T.wait <= 0) T.wait = 0;
    } else if (centreS < S_TOP && T.s > S_STOP - 0.01 && T.s < LEN) want = lerp(T.s < S_LIFT + 1 ? 2 : 2.7, 9, b); // out of the station and up the chain
    else want = Math.sqrt(7 + 2 * 4.3 * Math.max(TOP_Y - tf.p.y, 0)) * (1 + 0.55 * b); // rolling free: speed comes from the height lost
    let v = T.v + (want - T.v) * ease(want < T.v ? 7 : 5, dt);
    const stopping = T.wait <= 0 && b < 0.3 && toStop < 14 && toStop > 1e-4;
    if (stopping) v = Math.min(v, Math.sqrt(2 * 4.6 * toStop) + 0.12);
    if (T.wait > 0) v = 0;
    let step = v * dt;
    if (stopping && step >= toStop) { step = toStop; v = 0; T.wait = 3.2; }
    T.v = v;
    T.s = mod(T.s + step, LEN);
    if (T.wait > 0) T.s = S_STOP;
    const free = centreS > S_TOP - 1 && centreS < LEN - 8;
    T.arms += ((b > 0.1 ? 1 : free ? 0.75 : 0) - T.arms) * ease(4, dt);
    for (let i = 0; i < CARS; i++) {
      trackAt(T.s - i * GAP, tf);
      // rebuild a true right-angled frame from the blended one, so cars never shear
      tf.t.normalize(); tf.s.crossVectors(tf.u, tf.t).normalize(); tf.u.crossVectors(tf.t, tf.s);
      T.mats[i].makeBasis(tf.s, tf.u, tf.t).setPosition(tmp.copy(tf.p).addScaledVector(tf.u, 0.04));
      cars.setMatrixAt(i, T.mats[i]);
      T.pos[i].copy(tf.p).addScaledVector(tf.u, 0.6);
    }
    nose.matrix.copy(T.mats[0]); nose.matrixWorldNeedsUpdate = true;
    cars.instanceMatrix.needsUpdate = true;
  }

  // ================================================================ OTHER RIDES
  // Each has a `go` value that swells from 0 to 1 and back when tapped; speeds are built from it,
  // so a ride always eases up and eases down.

  // --- carousel
  const carousel = rideAt(CAROUSEL), CR = 2.95, HORSES = 8;
  still.push(lathe('#d8475f', [[CR + 0.35, 0], [CR + 0.35, 0.3], [0, 0.3]], 20).translate(CAROUSEL[0], 0, CAROUSEL[1]));
  const horses = (() => {
    carousel.add(mesh(mergeGeometries([
      striped(['#f7dfb0', '#e8c27a'], [[CR + 0.15, 0.32], [CR + 0.15, 0.46], [0, 0.46]], 16),
      striped([CREAM, TEAL], [[0.85, 0.4], [0.75, 3.6]], 8), striped([YEL, PINK], [[0.9, 1.3], [0.9, 2.1]], 8),
      striped([RED, CREAM], [[CR + 0.3, 3.55], [CR + 0.3, 3.95], [CR * 0.55, 4.5], [0, 5.05]], 16),
      ball(YEL, 0.26, 0, 5.2, 0), ...flag(BLUE, 0, 5.3, 0, 0.8),
    ]), thinMat));
    const L = lights();
    for (let i = 0; i < 24; i++) { const a = i / 24 * TAU; L.bulb(Math.sin(a) * (CR + 0.36), 3.75, Math.cos(a) * (CR + 0.38), GLOW[i % 8], i / 3, 0.13); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, d = V(Math.sin(a), 0, Math.cos(a)); L.strip([d.clone().multiplyScalar(CR + 0.32).setY(3.98), d.clone().multiplyScalar(CR * 0.55).setY(4.54), V(0, 5.1, 0)], [d.clone().multiplyScalar(CR + 0.32).setY(3.98).add(V(d.z * 0.13, 0, -d.x * 0.13)), d.clone().multiplyScalar(CR * 0.55).setY(4.54).add(V(d.z * 0.1, 0, -d.x * 0.1)), V(0, 5.1, 0)], () => '#ffe07a', 1); }
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; L.bulb(Math.sin(a) * 0.95, 2.35, Math.cos(a) * 0.95, '#ffe9a8', null, 0.13); }
    hoop(L, CR + 0.33, 3.53, '#ffe94a', 9); hoop(L, CR + 0.33, 3.96, '#ff62b8', 9); hoop(L, CR + 0.18, 0.46, '#3fd8ff', 9);
    carousel.add(new THREE.Mesh(L.done(), leds.all.mat));
    const w = '#ffffff', gold = '#ffd98a', horse = mergeGeometries([
      box(gold, 0.06, 3.1, 0.06, 0, 1.1, 0), prep(new THREE.SphereGeometry(1, 6, 4), C(w)).scale(0.2, 0.23, 0.46), box(w, 0.17, 0.5, 0.2, 0, 0, 0).rotateX(0.5).translate(0, 0.36, 0.42),
      box(w, 0.16, 0.18, 0.38, 0, 0, 0).rotateX(0.35).translate(0, 0.58, 0.62), box('#c98a5a', 0.06, 0.46, 0.12, 0, 0, 0).rotateX(0.5).translate(0, 0.42, 0.29), box(RED, 0.42, 0.1, 0.32, 0, 0.2, -0.04),
      ...[[-0.11, 0.3, -0.7], [0.11, 0.3, -0.35], [-0.11, -0.3, 0.6], [0.11, -0.3, 0.3]].map(([x, z, r]) => box(w, 0.08, 0.46, 0.09, 0, -0.2, 0).rotateX(r).translate(x, -0.12, z)),
      box('#c98a5a', 0.08, 0.36, 0.08, 0, -0.12, 0).rotateX(0.5).translate(0, 0.08, -0.5),
    ]);
    const m = instanced(horse, rideMat, HORSES, true, carousel);
    ['#ffffff', '#ffd9ea', '#cfeaff', '#ffeebb', '#ffffff', '#d9ffd8', '#ead6ff', '#ffd2b8'].forEach((c, i) => m.setColorAt(i, C(c)));
    return m;
  })();
  const car = { a: 0, bob: 0, go: 0 };

  // --- drop tower
  const TOWER_H = 11.4, CAR_LO = 1.0, CAR_HI = 9.9;
  {
    const [x, z] = TOWER, bits = [];
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) bits.push(box('#eef2fb', 0.16, TOWER_H, 0.16, a * 0.42, TOWER_H / 2, b * 0.42));
    for (let i = 0; i < 10; i++) for (let f = 0; f < 4; f++) bits.push(box(i % 2 ? PURP : TEAL, 0.76, 0.09, 0.09, 0, 0, 0).rotateZ(i % 2 ? 0.85 : -0.85).translate(0, 0.75 + i * 1.05, 0.42).rotateY(f * Math.PI / 2));
    bits.push(box(PURP, 1.5, 0.3, 1.5, 0, TOWER_H, 0), lathe(YEL, [[0.8, 0], [0.55, 0.7], [0, 1.3]], 6).translate(0, TOWER_H + 0.15, 0), lathe('#5b3bb0', [[1.75, 0], [1.75, 0.35], [0, 0.35]], 10), ...flag(RED, 0, TOWER_H + 1.3, 0));
    still.push(mergeGeometries(bits).translate(x, 0, z));
    for (const [a, b, i] of [[-1, 1, 0], [1, 1, 1], [1, -1, 2], [-1, -1, 3]]) {
      const n = 13, out = V(a, 0, b).normalize(), side = V(-out.z, 0, out.x), e = [], f = [];
      for (let k = 0; k <= n; k++) { const p = V(x + a * 0.53, 0.5 + k * (TOWER_H - 0.7) / n, z + b * 0.53); e.push(p.clone().addScaledVector(side, 0.08)); f.push(p.addScaledVector(side, -0.08)); }
      glow.strip(e, f, (k) => GLOW[(k + i * 2) % 8], 5);
    }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; glow.bulb(x + Math.cos(a) * 0.95, TOWER_H + 0.3, z + Math.sin(a) * 0.95, '#ffe07a', i / 4, 0.14); }
  }
  const towerCar = rideAt(TOWER, 0, CAR_LO);
  {
    const bits = [striped([PINK, YEL], [[0.72, 0], [1.05, 0], [1.05, 0.3], [0.72, 0.3]], 12)], shirts = [RED, YEL, TEAL, BLUE, LIME, ORANGE, PURP, CREAM];
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) / 8 * TAU, one = mergeGeometries([box('#3b2d7a', 0.5, 0.75, 0.12, 0, 0.7, 0.98), box(shirts[i], 0.3, 0.45, 0.24, 0, 0.55, 1.16), ball(['#ffd7b0', '#c98d5e', '#8a5a3a', '#f0bd8c'][i % 4], 0.17, 0, 0.93, 1.16), box('#2b3a66', 0.26, 0.36, 0.12, 0, 0.16, 1.24)]);
      bits.push(one.rotateY(a));
    }
    towerCar.add(mesh(mergeGeometries(bits), thinMat));
    const L = lights();
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; L.bulb(Math.sin(a) * 1.08, 0.12, Math.cos(a) * 1.08, GLOW[i % 8], i / 3, 0.1); }
    towerCar.add(new THREE.Mesh(L.done(), leds.all.mat));
  }
  const tower = { phase: 2, y: CAR_LO, script: 0, mix: 0 };

  // --- pirate ship
  const ship = rideAt(SHIP, 0, 5.5), ARM = 3.75, SHIP_SEATS = [];
  {
    const [x, z] = SHIP;
    for (const d of [-1, 1]) {
      for (const e of [-1, 1]) {
        const a = V(x + e * 2.3, 0, z + d * 1.35), b = V(x, 5.5, z + d * 1.15);
        still.push(strut('#7b4fd6', a, b, 0.15, 6), box('#4a3a8a', 0.8, 0.2, 0.7, a.x, 0.1, a.z));
        const o = V(0, 0, d * 0.19);
        glow.line(a.clone().add(o).setY(0.4), b.clone().add(o), V(1, 0, 0), 0.13, e > 0 ? '#ff62b8' : '#3fd8ff', 5);
      }
      still.push(ball(YEL, 0.32, x, 5.5, z + d * 1.3));
      glow.bulb(x, 5.5, z + d * 1.62, '#ffe94a', null, 0.17);
    }
    still.push(strut('#cfd4e4', V(x, 5.5, z - 1.35), V(x, 5.5, z + 1.35), 0.12, 6), box('#b9854a', 5.4, 0.25, 2.2, x, 0.13, z));
    // hull: a crescent, extruded; origin at the pivot
    const sh = new THREE.Shape(), rim = (k) => [k * 2.5, -ARM + 0.95 * k * k], keel = (k) => [k * 2.2, -ARM - 1.0 + 1.25 * k * k];
    for (let i = 0; i <= 8; i++) { const [a, b] = keel(i / 4 - 1); sh[i ? 'lineTo' : 'moveTo'](a, b); }
    for (let i = 8; i >= 0; i--) sh.lineTo(...rim(i / 4 - 1));
    const hull = prep(new THREE.ExtrudeGeometry(sh, { depth: 1.3, bevelEnabled: false }).translate(0, 0, -0.65));
    paint(hull, (c) => { const k = c.x / 2.4; return C(Math.abs(c.z) < 0.64 ? '#a8683a' : c.y > -ARM - 0.3 + k * k ? YEL : '#c23a2e'); });
    const bits = [hull];
    for (const e of [-1, 1]) for (const d of [-0.68, 0.68]) bits.push(strut('#e6e9f2', V(e * 1.7, -ARM + 0.35, d), V(0, 0, d), 0.07, 5));
    bits.push(strut('#8a5a30', V(2.4, -ARM + 0.8, 0), V(3.2, -ARM + 1.7, 0), 0.13, 5, 0.06), ball(YEL, 0.24, 3.25, -ARM + 1.78, 0)); // bowsprit
    bits.push(box('#a8683a', 0.5, 0.8, 1.2, -2.35, -ARM + 1.2, 0), box(YEL, 0.6, 0.12, 1.4, -2.35, -ARM + 1.62, 0)); // stern castle
    bits.push(strut('#8a5a30', V(0, -ARM, 0), V(0, -0.35, 0), 0.07, 5));
    bits.push(tris('#fff6e6', [V(-0.95, -2.35, 0), V(0.95, -2.35, 0), V(0.75, -0.95, 0.25), V(-0.95, -2.35, 0), V(0.75, -0.95, 0.25), V(-0.75, -0.95, 0.25)]), box(RED, 1.7, 0.22, 0.05, 0, -1.65, 0.16));
    ship.add(mesh(mergeGeometries(bits), thinMat));
    const L = lights();
    for (const d of [-0.68, 0.68]) {
      const a = [], b = [];
      for (let i = 0; i <= 8; i++) { const [px, py] = rim(i / 4 - 1), [qx, qy] = keel(i / 4 - 1); a.push(V(px, py, d)); b.push(V(px, py - 0.13, d)); if (i % 2 === 0) L.bulb(lerp(px, qx, 0.55), lerp(py, qy, 0.55), d, '#ffe9a8', i / 6, 0.1); }
      L.strip(a, b, (i) => GLOW[i % 8], 3);
      for (const e of [-1, 1]) L.line(V(e * 1.6, -ARM + 0.6, d * 1.13), V(0, -0.2, d * 1.13), V(1, 0, 0), 0.08, '#4dff7c', 4);
    }
    ship.add(new THREE.Mesh(L.done(), leds.all.mat));
    for (const k of [-0.72, -0.4, 0.4, 0.72]) for (const d of [-0.3, 0.3]) SHIP_SEATS.push(new THREE.Matrix4().makeRotationY(k > 0 ? -Math.PI / 2 : Math.PI / 2).setPosition(k * 2.5, -ARM + 0.95 * k * k - 0.38, d));
  }
  const boat = { phase: 0, amp: 0.42, go: 0 };

  // --- chair swings
  const SWN = 10, CHAIN = 2.5, SW_Y = 5.5;
  const swings = rideAt(SWINGS, 0, SW_Y);
  {
    const [x, z] = SWINGS;
    still.push(striped([BLUE, CREAM], [[1.1, 0], [1.1, 0.5], [0.45, 0.9], [0.34, SW_Y - 0.2]], 10).translate(x, 0, z));
    for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; glow.line(V(x + Math.sin(a) * 0.48, 1, z + Math.cos(a) * 0.48), V(x + Math.sin(a) * 0.38, SW_Y - 0.3, z + Math.cos(a) * 0.38), V(Math.cos(a), 0, -Math.sin(a)), 0.1, GLOW[(i * 3) % 8], 4); }
    swings.add(mesh(mergeGeometries([
      striped([ORANGE, CREAM], [[0.4, -0.35], [2.0, 0], [2.1, 0.32], [1.1, 0.85], [0.35, 1.05], [0, 1.6]], 20), ball(RED, 0.22, 0, 1.7, 0),
    ]), thinMat));
    const L = lights();
    for (let i = 0; i < 20; i++) { const a = i / 20 * TAU; L.bulb(Math.sin(a) * 2.13, 0.16, Math.cos(a) * 2.13, GLOW[i % 8], i / 4, 0.12); }
    for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; L.bulb(Math.sin(a) * 1.12, 0.92, Math.cos(a) * 1.12, '#ffe07a', i / 5, 0.1); }
    hoop(L, 2.09, 0, '#3fd8ff', 7); hoop(L, 2.13, 0.33, '#ff62b8', 7);
    swings.add(new THREE.Mesh(L.done(), leds.all.mat));
  }
  const seatGeo = mergeGeometries([ // hangs from its origin
    ...[-0.2, 0.2].map((x) => strut('#dfe3ee', V(x, -CHAIN, 0), V(x * 0.4, 0, 0), 0.022, 3)), box('#ffffff', 0.46, 0.08, 0.4, 0, -CHAIN, 0), box('#ffffff', 0.46, 0.4, 0.07, 0, -CHAIN + 0.2, -0.2),
  ]);
  const seats = instanced(seatGeo, rideMat, SWN, false);
  for (let i = 0; i < SWN; i++) seats.setColorAt(i, C(PARTY[i % 8]));
  const seatMats = Array.from({ length: SWN }, () => new THREE.Matrix4());
  const sw = { a: 0, tilt: 0.3, go: 0 };

  // --- the wheel: a big glowing flower
  const WHEEL_R = 3.0, WHEEL_Y = 4.25, CABINS = 8;
  const wheelBase = rideAt(WHEEL, 0.36), wheel = new THREE.Group();
  wheel.position.y = WHEEL_Y;
  wheelBase.add(wheel);
  {
    const bits = [];
    for (const d of [-1, 1]) for (const e of [-1, 1]) bits.push(strut(CREAM, V(e * 1.7, 0, d * 0.95), V(0, WHEEL_Y, d * 0.55), 0.13, 5));
    bits.push(strut('#c8cede', V(0, WHEEL_Y, -0.7), V(0, WHEEL_Y, 0.7), 0.15, 6), box(TEAL, 4.2, 0.24, 2.4, 0, 0.12, 0));
    place(mergeGeometries(bits), WHEEL, 0.36);
    const w = [], L = lights();
    for (const d of [-0.34, 0.34]) {
      w.push(prep(new THREE.TorusGeometry(WHEEL_R, 0.07, 3, 32), C(PINK)).translate(0, 0, d));
      for (let i = 0; i < CABINS; i++) { const a = i / CABINS * TAU; w.push(strut('#ffffff', V(0, 0, d), V(Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, d), 0.045, 3)); }
      // petals: one lobe between each pair of spokes
      const a = [], b = [], n = CABINS * 8;
      for (let i = 0; i <= n; i++) { const q = i / n * TAU, r = 1.15 + 1.35 * Math.abs(Math.sin(q * CABINS / 2)); a.push(V(Math.cos(q) * r, Math.sin(q) * r, d * 1.2)); b.push(V(Math.cos(q) * (r - 0.13), Math.sin(q) * (r - 0.13), d * 1.2)); }
      L.strip(a, b, (i) => GLOW[Math.floor(i / 8) % 8], 16);
      const c = [], e = [];
      for (let i = 0; i <= 40; i++) { const q = i / 40 * TAU; c.push(V(Math.cos(q) * (WHEEL_R + 0.2), Math.sin(q) * (WHEEL_R + 0.2), d)); e.push(V(Math.cos(q) * (WHEEL_R + 0.07), Math.sin(q) * (WHEEL_R + 0.07), d)); }
      L.strip(c, e, (i) => (i % 10 < 5 ? '#ffe94a' : '#ff62b8'), 12);
      w.push(prep(new THREE.CylinderGeometry(0.62, 0.62, 0.12, 10), C(YEL)).rotateX(Math.PI / 2).translate(0, 0, d * 1.25));
    }
    for (let i = 0; i < CABINS; i++) { const a = i / CABINS * TAU; w.push(strut('#c8cede', V(Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, -0.36), V(Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, 0.36), 0.05, 4)); }
    wheel.add(mesh(mergeGeometries(w), rideMat), new THREE.Mesh(L.done(), leds.wheel.mat));
  }
  const cabins = instanced(mergeGeometries([ // parasol over a round tub, hung from its origin
    lathe('#ffffff', [[0.2, -1.1], [0.42, -0.9], [0.46, -0.55], [0.38, -0.55], [0.3, -0.85]], 8), striped(['#ffffff', '#fff0b8'], [[0.52, -0.12], [0, 0.18]], 8), tube('#dddddd', 0.03, 0.03, 0.9, 0, -0.45, 0),
  ]), thinMat, CABINS, true, wheel);
  for (let i = 0; i < CABINS; i++) cabins.setColorAt(i, C(PARTY[i]));
  const flower = { a: 0, go: 0 };

  // --- teacups
  const CUPN = 5, cupsRide = rideAt(CUPS);
  { const L = lights(); hoop(L, 2.62, 0.33, '#ff62b8', 9); cupsRide.add(new THREE.Mesh(L.done(), leds.all.mat)); }
  still.push(lathe('#7a4fd0', [[2.75, 0], [2.75, 0.22], [0, 0.22]], 20).translate(CUPS[0], 0, CUPS[1]));
  for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; glow.bulb(CUPS[0] + Math.sin(a) * 2.8, 0.22, CUPS[1] + Math.cos(a) * 2.8, GLOW[i % 8], i / 4, 0.12); }
  cupsRide.add(mesh(mergeGeometries([
    striped(['#bfeee6', '#8fdcd2'], [[2.6, 0.22], [2.6, 0.34], [0, 0.34]], 20),
    lathe('#fff6ee', [[0.4, 0.34], [0.66, 0.65], [0.62, 1.05], [0.34, 1.3], [0, 1.36]], 9), ball(PINK, 0.13, 0, 1.46, 0), // teapot
    strut('#fff6ee', V(0.5, 0.65, 0), V(1.0, 1.15, 0), 0.13, 5, 0.07), prep(new THREE.TorusGeometry(0.27, 0.06, 4, 8), C(PINK)).translate(-0.68, 0.85, 0),
    striped([PINK, '#fff6ee'], [[0.67, 0.78], [0.68, 0.9]], 9),
  ]), thinMat));
  const cups = instanced(mergeGeometries([
    lathe('#ffffff', [[0.82, 0.02], [0.8, 0.08], [0.4, 0.08]], 10), lathe('#ffffff', [[0.36, 0.08], [0.58, 0.32], [0.66, 0.74], [0.6, 0.74], [0.5, 0.36], [0, 0.3]], 10),
    prep(new THREE.TorusGeometry(0.2, 0.05, 4, 7), C('#fff2cc')).translate(0.74, 0.45, 0), lathe('#fff2cc', [[0.09, 0.3], [0.09, 0.62], [0.24, 0.66], [0, 0.68]], 6),
  ]), thinMat, CUPN, true, cupsRide);
  [PINK, YEL, '#5fc4ff', LIME, ORANGE].forEach((c, i) => cups.setColorAt(i, C(c)));
  const cupMats = Array.from({ length: CUPN }, () => new THREE.Matrix4());
  const tea = { a: 0, spin: 0, go: 0 };

  // ================================================================ STALLS AND SMALL THINGS
  function stall([x, z], yaw, a, b, topper) {
    const g = [box(a, 2.6, 1.0, 0.25, 0, 0.5, 0.75), box(CREAM, 2.8, 0.1, 0.5, 0, 1.04, 0.78), box(b, 2.6, 2.4, 0.14, 0, 1.2, -0.85), box(b, 0.14, 1.0, 1.6, -1.25, 0.5, 0), box(b, 0.14, 1.0, 1.6, 1.25, 0.5, 0)];
    for (const s of [-1, 1]) g.push(tube(CREAM, 0.06, 0.06, 1.5, s * 1.25, 1.75, 0.8));
    for (let i = 0; i < 8; i++) g.push(box(i % 2 ? CREAM : a, 0.38, 0.09, 2.3, 0, 0, 0).rotateX(0.3).translate((i - 3.5) * 0.38, 2.62, 0.15), box(i % 2 ? CREAM : a, 0.38, 0.32, 0.07, (i - 3.5) * 0.38, 2.14, 1.24));
    g.push(...topper);
    place(mergeGeometries(g), [x, z], yaw);
    const at = (px, py, pz) => V(px, py, pz).applyAxisAngle(UP, yaw).add(tmp.set(x, 0, z));
    for (let i = 0; i < 9; i++) { const p = at((i - 4) * 0.37, 1.95, 1.3); glow.bulb(p.x, p.y, p.z, GLOW[i % 8], i / 3, 0.09); }
    glow.strip([at(-1.15, 2.05, -0.76), at(1.15, 2.05, -0.76)], [at(-1.15, 1.15, -0.76), at(1.15, 1.15, -0.76)], () => '#ffd98a', 0); // lit back wall
    glow.strip([at(-1.55, 2.33, 1.3), at(1.55, 2.33, 1.3)], [at(-1.55, 2.24, 1.3), at(1.55, 2.24, 1.3)], () => '#ff62b8', 4);
  }
  const POP_YAW = -0.32, ICE_YAW = -0.4;
  stall(POPCORN, POP_YAW, RED, '#f6b43a', [ // a giant popcorn tub on the roof
    striped([RED, '#ffffff'], [[0.42, 2.85], [0.62, 3.75]], 10), ...Array.from({ length: 9 }, (_, i) => ball(i % 3 ? '#fff3c4' : '#ffe08a', 0.24, Math.sin(i * 2.4) * (i ? 0.38 : 0), 3.85 + (i ? 0 : 0.2), Math.cos(i * 2.4) * (i ? 0.38 : 0))),
  ]);
  stall(ICE, ICE_YAW, '#ff8fbe', '#7fd8d2', []);
  const cornet = rideAt(ICE, ICE_YAW, 2.85);
  cornet.add(mesh(mergeGeometries([
    cone('#e0a558', 0.42, 1.15, 7, 0, 0, 0).rotateX(Math.PI).translate(0, 0.6, 0), ball('#ffc2dc', 0.46, 0, 1.3, 0), ball('#fff6e8', 0.38, 0, 1.78, 0), ball('#9fe6cf', 0.29, 0, 2.14, 0), ball(RED, 0.12, 0, 2.44, 0),
  ]), rideMat));
  const popAt = V(POPCORN[0], 3.9, POPCORN[1]);

  // --- high striker
  const PUCK_LO = 0.55, PUCK_HI = 4.35;
  const puck = rideAt(STRIKER, 0, PUCK_LO);
  puck.add(mesh(box('#ffffff', 0.34, 0.2, 0.2, 0, 0, 0.22), rideMat, false));
  {
    const [x, z] = STRIKER, bits = [box('#6a4ad0', 1.2, 0.3, 1.1, 0, 0.15, 0.2), box('#4a3a9a', 0.62, 4.2, 0.18, 0, 2.3, 0), box(YEL, 0.16, 0.12, 0.5, 0, 0.38, 0.55), prep(new THREE.CylinderGeometry(0.3, 0.3, 0.1, 8), C(RED)).translate(0, 0.36, 0.62)];
    for (let i = 0; i < 8; i++) bits.push(box(GLOW[7 - i], 0.52, 0.32, 0.05, 0, 0.85 + i * 0.44, 0.1));
    bits.push(lathe('#ffd23f', [[0.42, 0], [0.36, 0.22], [0.2, 0.42], [0, 0.5]], 8).translate(0, 4.5, 0.12), ...flag(PINK, 0, 4.95, 0, 0.7));
    still.push(mergeGeometries(bits).translate(x, 0, z));
    for (const e of [-1, 1]) for (let i = 0; i < 9; i++) glow.bulb(x + e * 0.38, 0.6 + i * 0.46, z + 0.06, GLOW[i % 8], -i / 4, 0.09);
  }

  // --- entrance arch
  const ARCH_X = 2.5;
  {
    const [x, z] = ARCH, bits = [];
    for (const s of [-1, 1]) {
      for (let i = 0; i < 6; i++) bits.push(box(i % 2 ? CREAM : BLUE, 0.6, 0.56, 0.6, s * ARCH_X, 0.28 + i * 0.56, 0));
      bits.push(box(YEL, 0.8, 0.14, 0.8, s * ARCH_X, 3.42, 0), cone(RED, 0.5, 0.95, 8, s * ARCH_X, 3.96, 0), ...flag(s > 0 ? TEAL : PINK, s * ARCH_X, 4.35, 0, 0.8));
    }
    const n = 12, r = ARCH_X - 0.1, arc = (k, q) => V(-Math.cos(k * Math.PI) * q, 3.1 + Math.sin(k * Math.PI) * q * 0.42, 0);
    for (let i = 0; i < n; i++) bits.push(strut(i % 2 ? CREAM : RED, arc(i / n, r), arc((i + 1) / n, r), 0.17, 4));
    still.push(mergeGeometries(bits).translate(x, 0, z));
    for (const d of [-0.24, 0.24]) for (let i = 0; i <= 14; i++) { const p = arc(i / 14, r + 0.02); glow.bulb(x + p.x, p.y, z + d, GLOW[i % 8], i / 3, 0.11); }
  }
  const sign = (() => { // the park's name
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
    const g = cv.getContext('2d');
    g.fillStyle = '#5a2fc0'; g.fillRect(0, 0, 256, 64);
    g.strokeStyle = '#ffd23f'; g.lineWidth = 6; g.strokeRect(4, 4, 248, 56);
    g.fillStyle = '#ffffff'; g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('FUN PARK', 128, 34);
    const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.generateMipmaps = false; map.minFilter = THREE.LinearFilter;
    const front = new THREE.PlaneGeometry(2.7, 0.68), geo = mergeGeometries([front.clone().translate(0, 0, 0.12), front.rotateY(Math.PI).translate(0, 0, -0.12)]);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map }));
    m.position.set(ARCH[0], 3.32, ARCH[1]);
    group.add(m);
    still.push(box('#ffd23f', 2.78, 0.76, 0.2, ARCH[0], 3.32, ARCH[1]));
    return m;
  })();

  // --- balloon seller's bunch
  const BUNCH = 8, bunch = instanced(mergeGeometries([
    prep(new THREE.SphereGeometry(0.34, 7, 5), C('#ffffff')).scale(1, 1.18, 1), cone('#ffffff', 0.08, 0.12, 4, 0, -0.42, 0), box('#e8e8f0', 0.018, 1.1, 0.018, 0, -0.95, 0),
  ]), rideMat, BUNCH, true);
  const hold = V(SELLER[0] + 0.34, 1.0, SELLER[1] + 0.1);
  const balloons = Array.from({ length: BUNCH }, (_, i) => {
    const a = i * 2.4, r = i ? 0.42 + (i % 2) * 0.2 : 0;
    bunch.setColorAt(i, C(PARTY[i]));
    return { home: V(hold.x + Math.sin(a) * r, 2.7 + (i % 3) * 0.33 + (i ? 0 : 0.6), hold.z + Math.cos(a) * r), away: V(), size: 1, ph: rand() * TAU };
  });

  // --- hot-air balloon
  const sky = new THREE.Group();
  sky.position.set(...SKYBALLOON);
  group.add(sky);
  const flame = new THREE.Mesh(mergeGeometries([cone('#ffb02e', 0.34, 1.5, 6, 0, 0.75, 0), cone('#fff3b0', 0.18, 0.9, 5, 0, 0.45, 0.02)]), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
  flame.position.y = -3.4; flame.visible = false;
  sky.add(mesh(mergeGeometries([
    striped([RED, YEL, CREAM, TEAL], [[0.7, -2.9], [1.6, -1.9], [2.75, -0.2], [3.0, 1.0], [2.6, 2.3], [1.5, 3.3], [0, 3.7]], 16),
    box('#a8703c', 1.05, 0.75, 1.05, 0, -4.35, 0), box('#7a4c28', 1.2, 0.14, 1.2, 0, -3.95, 0), ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => strut('#7a5a3a', V(a * 0.5, -3.95, b * 0.5), V(a * 0.52, -2.85, b * 0.52), 0.035, 3)),
  ]), skyMat, false), flame);
  const air = { lift: 0, glow: 0 };

  // ================================================================ TREES, LAMPS, FLAGS, BENCHES
  const tree = (list, x, z, s, kind, y = 0) => {
    const g = [prep(new THREE.CylinderGeometry(0.1, 0.16, 1, 5, 1, true), C('#8a5a34')).translate(0, 0.5, 0)];
    if (kind) for (const [r, h, yy] of [[0.95, 1.5, 1.4], [0.68, 1.25, 2.2]]) g.push(prep(new THREE.ConeGeometry(r, h, 7), jit(C('#3f9a4c'), 0.12)).translate(0, yy, 0));
    else for (const [r, a, yy, b] of [[0.9, 0, 1.65, 0], [0.62, 0.5, 2.25, 0.2]]) g.push(paint(prep(new THREE.IcosahedronGeometry(r, 0)), (c) => jit(C(c.y > 0 ? '#67bb48' : '#4b9c3e'), 0.07)).rotateY(rand() * 6).translate(a, yy, b));
    list.push(mergeGeometries(g).scale(s, s, s).rotateY(rand() * 6).translate(x, y, z));
  };
  [[4.5, -7.6, 1.2, 0], [7.4, -9.6, 1.4, 1], [10.6, -8.4, 1.2, 0], [2.4, -10, 1.3, 1], [-3.4, -9.2, 1.2, 0], [-10.8, -11.2, 1.0, 1], [-12.9, -8.4, 0.9, 0], [13.6, -7.4, 1.1, 1], [-12.6, 3.0, 0.8, 0], [15.4, 8.6, 1.1, 0], [17.3, 4.4, 1.1, 1],
    [-13.8, 8.0, 1.0, 1], [-14.6, 10.2, 1.1, 0], [16.6, 0.4, 1.1, 0], [13.6, 12.2, 1.0, 1], [0.2, -8.4, 0.9, 0]].forEach((t) => tree(still, ...t));
  for (let i = 0; i < 18; i++) { const a = (i + 0.5) / 18 * TAU + Math.PI / 2, r = 22.5 + (i % 3) * 0.7; if (Math.abs(Math.cos(a) * r) > 4 || Math.sin(a) < 0) tree(still, Math.cos(a) * r, Math.sin(a) * r, 0.85 + rand() * 0.4, i % 3 === 0); }
  for (let i = 0; i < 40; i++) { const a = i / 40 * TAU, a0 = a - Math.PI / 2; if (Math.abs(Math.sin(a) * 21) < 3 && Math.cos(a) > 0) continue; low.push(box(i % 2 ? '#4f9f42' : '#5bb04a', 3.2, 0.7, 0.6, 0, 0.35, 21).rotateY(a0 + Math.PI / 2)); }
  const far = [];
  for (let i = 0; i < 32; i++) { const a = rand() * TAU, r = 52 + rand() * 50, x = Math.cos(a) * r, z = Math.sin(a) * r; tree(far, x, z, 2.4 + rand() * 2, rand() < 0.5, heightAt(x, z) - 0.6); }
  group.add(mesh(mergeGeometries(far), farMat, false));
  const clouds = mesh(mergeGeometries(Array.from({ length: 5 }, (_, i) => {
    const a = i / 5 * TAU + 0.35, r = 150 + rand() * 40, bits = [];
    for (let k = 0; k < 4; k++) bits.push(prep(new THREE.IcosahedronGeometry(5 + rand() * 4, 1), jit(C('#ffffff'), 0.03)).translate((k - 1.5) * 7.5, rand() * 2.5, rand() * 4));
    return mergeGeometries(bits).scale(1, 0.55, 1).rotateY(Math.PI / 2 - a).translate(Math.cos(a) * r, 24 + rand() * 16, Math.sin(a) * r);
  })), cloudMat, false);
  group.add(clouds);

  // flower beds, benches
  for (const [x, z] of [[-2.6, 13.6], [2.6, 13.4], [3.2, 9.9], [13.6, 5.0], [-12.8, 6.6], [4.6, -1.2], [-4.0, -1.1]]) {
    low.push(prep(new THREE.CylinderGeometry(0.75, 0.8, 0.2, 8), C('#7a5638')).translate(x, 0.1, z));
    for (let i = 0; i < 6; i++) low.push(ball(pick(PARTY), 0.19, x + Math.sin(i * 1.26) * (i ? 0.45 : 0), 0.33, z + Math.cos(i * 1.26) * (i ? 0.45 : 0)));
  }
  for (const [x, z, yaw] of [[-12.4, 4.0, 0], [8.6, 5.0, 0], [14.6, 7.5, Math.PI], [-2.3, 10.6, Math.PI / 2]]) place(mergeGeometries([box('#b8763c', 1.3, 0.08, 0.4, 0, 0.42, 0), box('#b8763c', 1.3, 0.35, 0.07, 0, 0.72, -0.2), box('#3a4260', 0.1, 0.42, 0.36, -0.5, 0.21, 0), box('#3a4260', 0.1, 0.42, 0.36, 0.5, 0.21, 0)]), [x, z], yaw);

  // lamp posts carrying strings of lights round the plaza and along the entrance
  {
    const wire = (a, b) => still.push(tris('#3a3f5c', [a, b, V(b.x, b.y - 0.045, b.z), a, V(b.x, b.y - 0.045, b.z), V(a.x, a.y - 0.045, a.z)]));
    let n = 0;
    const post = (x, z, h = 3.3) => { still.push(prep(new THREE.CylinderGeometry(0.06, 0.1, h, 5), C('#3c4a78')).translate(x, h / 2, z)); glow.bulb(x, h + 0.2, z, '#ffe6a6', null, 0.27); pools.push([x, z, 1.9, '#ffb84a']); return V(x, h - 0.1, z); };
    const string = (a, b, k = 7, sag = 0.5) => { let q = a; for (let i = 1; i <= k; i++) { const f = i / k, p = V().lerpVectors(a, b, f); p.y -= sag * 4 * f * (1 - f); wire(q, p); if (i < k) glow.bulb(p.x, p.y - 0.13, p.z, GLOW[n++ % 8], n / 3, 0.11); q = p; } };
    const ring = [0, 1, 2, 3, 4, 5, 6].map((i) => { const a = lerp(0.42, TAU - 0.42, i / 6); return post(CAROUSEL[0] + Math.sin(a) * 5.75, CAROUSEL[1] + Math.cos(a) * 5.75); });
    ring.forEach((p, i) => { if (i) string(ring[i - 1], p, 8); });
    string(ring[0], V(ARCH_X, 3.3, ARCH[1]), 5, 0.3); string(ring[6], V(-ARCH_X, 3.3, ARCH[1]), 5, 0.3);
    const west = [post(-13.2, 6.4), post(-17.6, 6.0)], east = [post(9.4, 7.3), post(14.6, 5.0)];
    string(west[0], west[1]); string(east[0], east[1]);
    post(8.2, 12.4);
  }
  group.add(mesh(mergeGeometries(still), thinMat, true, true), mesh(mergeGeometries(low), rideMat, false, false));
  group.add(new THREE.Mesh(glow.done(), leds.all.mat));
  // warm light on the ground: small discs that fade to nothing at the edge, added after dark
  pools.push([...CAROUSEL, 5.4, '#ff9a4a'], [...POPCORN, 2.6, '#ffb84a'], [...ICE, 2.6, '#ff8fbe'], [WHEEL[0], WHEEL[1] + 1, 3, '#ff62b8'], [...SHIP, 3.4, '#6d86ff'], [...SWINGS, 3.2, '#3fd8ff'], [...TOWER, 2.6, '#b565ff']);
  const poolMesh = new THREE.Mesh(mergeGeometries(pools.map(([x, z, r, c]) => {
    const g = new THREE.CircleGeometry(r, 12).toNonIndexed(), n = g.attributes.position.count, col = new Float32Array(n * 3), k = C(c);
    g.deleteAttribute('uv');
    for (let i = 0; i < n; i++) if (Math.hypot(g.attributes.position.getX(i), g.attributes.position.getY(i)) < 0.01) col.set([k.r, k.g, k.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g.rotateX(-Math.PI / 2).translate(x, 0.1, z);
  })), new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
  group.add(poolMesh);

  // ================================================================ PEOPLE: crowd and riders, three draws in all
  const WALKERS = 26, RIDERS = CARS * 2, HORSE_RIDERS = 4, PEOPLE = WALKERS + RIDERS + SHIP_SEATS.length + SWN + HORSE_RIDERS + CUPN;
  const bodies = instanced(prep(new THREE.CylinderGeometry(0.13, 0.25, 0.72, 6), C('#ffffff')).translate(0, 0.36, 0), rideMat, PEOPLE, true);
  const heads = instanced(paint(prep(new THREE.IcosahedronGeometry(0.2, 0).rotateX(0.35)), (c) => C(c.y > 0.05 && c.z < 0.1 ? '#6a4632' : '#ffffff')).translate(0, 0.91, 0), rideMat, PEOPLE, false);
  const arms = instanced(mergeGeometries([-1, 1].map((d) => prep(new THREE.BoxGeometry(0.09, 0.46, 0.09), C('#ffffff')).translate(0, 0.2, 0).rotateZ(-d * 0.22).translate(d * 0.17, 0, 0))), rideMat, PEOPLE, false);
  const SKIN = ['#ffd9b5', '#f0bf92', '#c88f62', '#8d5d3d', '#ffcfa4'];
  for (let i = 0; i < PEOPLE; i++) { const c = C(PARTY[(i * 5 + (i >> 3)) % 8]).lerp(C('#ffffff'), 0.12); bodies.setColorAt(i, c); arms.setColorAt(i, c); heads.setColorAt(i, C(SKIN[(i * 7 + (i >> 2)) % 5])); }
  // m: where the feet are; lift: 0 arms hanging, 1 straight up
  function person(i, m, lift) {
    bodies.setMatrixAt(i, m); heads.setMatrixAt(i, m);
    mat4b.makeRotationX(lerp(Math.PI, 0.12, lift)).setPosition(0, 0.62, 0);
    arms.setMatrixAt(i, mat4b.premultiply(m));
  }
  const walkers = [];
  {
    const ring = (n, r, dir) => { for (let i = 0; i < n; i++) walkers.push({ ring: [...CAROUSEL, r], u: i / n * TAU + rand() * 0.5, v: dir * (0.55 + 0.05 * r) / r }); };
    ring(4, 4.05, 1); ring(4, 4.65, -1); ring(3, 5.2, 1);
    // to and fro along the paths: ends, sideways offset, start, speed
    for (const [ax, az, bx, bz, off, u] of [[0, 16.6, 0, 9.6, -0.95, 0.1], [0, 16.8, 0, 9.4, 0.95, 0.6], [0, 15.8, 0, 9.8, 0.25, 0.85], [-6, 5.3, -15.5, 5.05, 0.35, 0.3], [-6.5, 5.3, -16, 5.05, -0.4, 0.8], [6, 6.4, 16, 6.2, 0.4, 0.5], [6, 6.4, 16.2, 6.2, -0.4, 0.05], [2.4, 11.0, 11, 11.2, 0.35, 0.45]]) walkers.push({ line: [ax, az, bx, bz], off, u, v: 0.8 / Math.hypot(bx - ax, bz - az) });
    // standing at stalls, the striker, and the balloon seller
    for (const [x, z, yaw] of [[5.0, 10.4, Math.PI - 0.32], [5.9, 10.8, Math.PI - 0.2], [9.6, 11.3, Math.PI - 0.4], [5.5, 1.0, 2.6], [-3.6, 10.7, -0.9], [-6.2, 11.9, 1.7]]) walkers.push({ at: [x, z], yaw });
    walkers.push({ at: SELLER, yaw: 0.35 });
    walkers.forEach((w) => { w.ph = rand() * TAU; w.size = 0.86 + rand() * 0.32; w.pos = V(); w.face = 0; });
  }
  let cheer = 0;
  function stepPeople(dt, t) {
    let i = 0;
    for (const w of walkers) {
      const pace = 1 - cheer;
      let x, z, yaw, step = 0;
      if (w.ring) { w.u += w.v * dt * pace; x = w.ring[0] + Math.sin(w.u) * w.ring[2]; z = w.ring[1] + Math.cos(w.u) * w.ring[2]; yaw = w.u + (w.v > 0 ? 1 : -1) * Math.PI / 2; step = 1; }
      else if (w.line) {
        w.u = mod(w.u + w.v * dt * pace / 2, 1);
        const [ax, az, bx, bz] = w.line, k = 0.5 - 0.5 * Math.cos(w.u * TAU), L = Math.hypot(bx - ax, bz - az), side = w.off * Math.cos(w.u * TAU + 0.6);
        x = lerp(ax, bx, k) + (bz - az) / L * side; z = lerp(az, bz, k) - (bx - ax) / L * side;
        yaw = Math.atan2(bx - ax, bz - az) + (w.u < 0.5 ? 0 : Math.PI); step = Math.abs(Math.sin(w.u * TAU));
      } else { [x, z] = w.at; yaw = w.yaw + Math.sin(t * 0.5 + w.ph) * 0.25; }
      const look = cheer > 0.02 ? Math.atan2(camera.position.x - x, camera.position.z - z) : yaw;
      const turn = mod((cheer > 0.02 ? look : yaw) - w.face + Math.PI, TAU) - Math.PI;
      w.face += turn * ease(cheer > 0.02 ? 9 : 5, dt);
      const y = 0.07 + Math.abs(Math.sin(t * 5.5 + w.ph)) * 0.06 * step * pace + Math.abs(Math.sin(t * 8 + w.ph)) * 0.55 * cheer;
      w.pos.set(x, y, z);
      quat.setFromEuler(eul.set(0, w.face, Math.sin(t * 5.5 + w.ph) * 0.06 * step * pace));
      const seller = w.at === SELLER;
      person(i++, mat4.compose(w.pos, quat, tmp.setScalar(seller ? 1.2 : w.size)), Math.max(seller ? 0.55 : 0.06, cheer * (0.82 + 0.18 * Math.sin(t * 13 + w.ph))));
    }
    for (let c = 0; c < CARS; c++) for (const d of [-1, 1]) {
      mat4.makeTranslation(d * 0.21, 0.36, -0.2).premultiply(train.mats[c]);
      const own = train.boost > 0.1 || (c + (d > 0 ? 1 : 0)) % 2 ? train.arms : train.arms * 0.2;
      person(i++, mat4, clamp01(own * (0.92 + 0.08 * Math.sin(t * 17 + i))));
    }
    ship.updateMatrixWorld();
    for (const m of SHIP_SEATS) person(i++, mat4.multiplyMatrices(ship.matrixWorld, m), clamp01((boat.amp - 0.5) * 1.3));
    for (let s = 0; s < SWN; s++) person(i++, mat4.makeTranslation(0, -CHAIN - 0.08, 0.02).premultiply(seatMats[s]), 0.55 + 0.4 * sw.go);
    carousel.updateMatrixWorld();
    for (let h = 0; h < HORSE_RIDERS; h++) { horses.getMatrixAt(h * 2 + 1, mat4); person(i++, mat4.premultiply(carousel.matrixWorld).multiply(mat4b.makeTranslation(0, 0.12, -0.04)), 0.3 + 0.6 * car.go); }
    cupsRide.updateMatrixWorld();
    for (let c = 0; c < CUPN; c++) person(i++, mat4.multiplyMatrices(cupsRide.matrixWorld, cupMats[c]).multiply(mat4b.makeTranslation(0, 0.2, -0.33)), 0.1 + 0.85 * tea.go);
    bodies.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = arms.instanceMatrix.needsUpdate = true;
  }

  // ================================================================ TAP REACTIONS
  const spark = (p, n, color = CONFETTI, speed = 4, size = 0.16) => parts.emit(n, p.x, p.y, p.z, { color, speed, size, life: 1, g: 4, drag: 1, sphere: true });
  const over = ([x, z], y) => V(x, y, z);

  function launch() { // HERO
    if (!sched.play('coaster', 10, (k, t) => {
      train.boost = swell(k, 0.05, 0.86);
      leds.coaster.boost = train.boost * (0.6 + 0.4 * Math.sin(t * 22));
      if (train.boost > 0.2 && train.v > 3) for (const c of [0, CARS - 1]) {
        const p = tmp2.setFromMatrixPosition(train.mats[c]);
        if (Math.random() < 0.6) parts.emit(2, p.x, p.y, p.z, { color: ['#fff3b0', '#ffb02e', '#ffffff', '#ff6a3d'], speed: 2.6, up: 1.6, size: 0.12, life: 0.55, g: 7, jitter: 0.5 });
      }
    }, () => { train.boost = leds.coaster.boost = 0; })) return;
    audio.play('pk_coaster', train.pos[2]);
    spark(train.pos[0], 24, ['#fff3b0', '#ffb02e', '#ffffff'], 5);
  }
  const ride = (key, secs, o, sound, pos, fx, a = 0.15, b = 0.6) => {
    if (!sched.play(key, secs, (k, t) => { o.go = swell(k, a, b); if (fx) fx(k, t); }, () => { o.go = 0; })) return;
    audio.play(sound, pos);
  };
  const spinCarousel = () => ride('carousel', 7, car, 'pk_carousel', over(CAROUSEL, 3), () => {
    if (Math.random() < 0.3 * car.go) { const a = Math.random() * TAU; parts.emit(1, CAROUSEL[0] + Math.sin(a) * 3.2, 3.6, CAROUSEL[1] + Math.cos(a) * 3.2, { color: CONFETTI, speed: 1.2, up: 2.2, size: 0.14, life: 1.1, g: 3 }); }
  });
  function plunge() {
    let boomed = false;
    const from = tower.y;
    if (!sched.play('tower', 6.4, (k, t) => {
      const climb = smoothstep(0, 2.4, t), f = Math.max(t - 3.0, 0);
      let y = lerp(from, CAR_HI, climb);
      if (f > 0) {
        const fall = CAR_HI - 8.5 * f * f, hit = Math.sqrt((CAR_HI - CAR_LO) / 8.5), after = f - hit;
        y = after < 0 ? fall : CAR_LO + Math.abs(Math.sin(after * 4.2)) * 2.6 * Math.exp(-after * 2.2);
        if (after >= 0 && !boomed) { boomed = true; parts.emit(30, TOWER[0], 0.6, TOWER[1], { color: ['#ffffff', '#d8e8ff', '#ffe07a'], speed: 5, up: 2.5, size: 0.24, life: 0.9, g: 3, drag: 1.6, jitter: 1.5 }); }
      }
      tower.script = y; tower.mix = 1 - smoothstep(0.82, 1, k);
    }, () => { tower.mix = 0; })) return;
    audio.play('pk_tower', over(TOWER, 6));
  }
  const swingShip = () => ride('ship', 9, boat, 'pk_ship', over(SHIP, 4), () => {
    if (boat.amp > 1 && Math.random() < 0.25) parts.emit(1, SHIP[0] + Math.sin(ship.rotation.z) * 4, 5.5 - Math.cos(ship.rotation.z) * 4, SHIP[1], { color: ['#bfe8ff', '#ffffff', '#6fd0ff'], speed: 1.5, up: 2, size: 0.16, life: 0.9, g: 6, jitter: 1.4 });
  }, 0.1, 0.6);
  const flySwings = () => ride('swings', 8, sw, 'pk_swings', over(SWINGS, 4), () => {
    if (Math.random() < 0.3 * sw.go) { const p = tmp2.setFromMatrixPosition(seatMats[Math.floor(Math.random() * SWN)]); parts.emit(1, p.x, p.y - 1, p.z, { color: CONFETTI, speed: 1, size: 0.13, life: 1, g: 2 }); }
  }, 0.2, 0.6);
  const spinWheel = () => { ride('wheel', 7, flower, 'pk_wheel', over(WHEEL, 4), () => { leds.wheel.boost = flower.go; }, 0.2, 0.6); if (flower.go < 0.05) spark(over(WHEEL, WHEEL_Y), 18, GLOW, 5); };
  const whirl = () => ride('teacups', 6.5, tea, 'pk_teacups', over(CUPS, 1), () => {
    if (Math.random() < 0.4 * tea.go) { const a = Math.random() * TAU; parts.emit(1, CUPS[0] + Math.sin(a) * 1.7, 1.2, CUPS[1] + Math.cos(a) * 1.7, { color: ['#ffffff', '#ffd9ea', '#bfeee6', YEL], speed: 2, up: 2.4, size: 0.13, life: 0.9, g: 5 }); }
  });
  function erupt() {
    if (!sched.play('popcorn', 3.2, (k, t) => {
      if (k < 0.75 && Math.random() < 0.9) parts.emit(3, popAt.x, popAt.y, popAt.z, { color: ['#fff6d0', '#ffffff', '#ffe08a'], speed: 2.6, up: 7.5, size: 0.17, life: 1.5, g: 9, jitter: 0.5 });
    })) return;
    audio.play('pk_popcorn', popAt);
  }
  function scoop() {
    if (!sched.play('icecream', 2.4, (k) => {
      const w = Math.sin(k * Math.PI), s = 1 + 0.55 * w + 0.08 * Math.sin(k * 30) * w;
      cornet.scale.set(s, s * (1 + 0.12 * Math.sin(k * 30) * w), s); cornet.rotation.y = ICE_YAW + smoothstep(0, 1, k) * TAU * 2;
    }, () => { cornet.scale.setScalar(1); cornet.rotation.y = ICE_YAW; })) return;
    audio.play('pk_icecream', cornet.position);
    spark(V(ICE[0], 4.6, ICE[1]), 18, ['#ffc2dc', '#fff6e8', '#9fe6cf', RED], 3);
  }
  function release() {
    if (!sched.play('balloons', 7, (k, t) => {
      balloons.forEach((b, i) => {
        const f = Math.max(t - i * 0.14, 0), back = smoothstep(0.72 + i * 0.02, 0.84 + i * 0.02, k);
        if (back > 0) { b.away.set(0, 0, 0); b.size = Math.max(back * (1 + 0.25 * Math.sin(back * Math.PI)), TINY); return; }
        b.away.set(Math.sin(f * 1.3 + b.ph) * 0.35 * f + f * 0.4, f * f * 0.35 + f * 2.1, Math.cos(f * 1.1 + b.ph) * 0.3 * f);
        b.size = Math.max(1 - smoothstep(3.6, 4.6, f), TINY);
      });
    }, () => balloons.forEach((b) => { b.away.set(0, 0, 0); b.size = 1; }))) return;
    audio.play('pk_balloons', hold);
  }
  function strike() {
    let rang = false;
    if (!sched.play('striker', 2.4, (k, t) => {
      const up = clamp01(t / 0.55), down = clamp01((t - 0.75) / 1.1);
      puck.position.y = lerp(PUCK_LO, PUCK_HI, (1 - (1 - up) ** 2) * (1 - down * down));
      if (up >= 1 && !rang) { rang = true; spark(over(STRIKER, 4.7), 34, ['#ffe94a', '#ffffff', '#ffb52e'], 5.5); }
    }, () => { puck.position.y = PUCK_LO; })) return;
    audio.play('pk_striker', over(STRIKER, 3));
  }
  function fireworks() {
    const shells = Array.from({ length: 7 }, (_, i) => ({ at: i * 0.42, x: (i - 3) * 3.4 + (Math.random() - 0.5) * 2, y: 9.5 + (i * 5 % 4) * 1.3, z: 4 - (i % 3) * 4, color: GLOW[(i * 3) % 8], state: 0, from: i % 2 ? ARCH_X : -ARCH_X }));
    if (!sched.play('arch', 4.6, (k, t) => {
      for (const s of shells) {
        const f = (t - s.at) / 0.75;
        if (f < 0 || s.state === 2) continue;
        if (!s.state) { s.state = 1; audio.play('pk_fizz', s, 0.6); }
        const e = 1 - (1 - f) ** 2;
        if (f < 1) parts.emit(1, lerp(s.from, s.x, e), lerp(4.4, s.y, e), lerp(ARCH[1], s.z, e), { color: ['#fff3b0', s.color], speed: 0.3, size: 0.18, life: 0.45, g: 2 });
        else { s.state = 2; audio.play('pk_bang', s, 0.8); parts.emit(36, s.x, s.y, s.z, { color: [s.color, s.color, '#ffffff'], speed: 6, size: 0.24, life: 1.3, g: 2.5, drag: 1.1, sphere: true }); }
      }
    })) return;
    audio.play('pk_fanfare', over(ARCH, 3));
  }
  function burn() {
    if (!sched.play('hotair', 6, (k, t) => {
      const on = (k < 0.28 || (k > 0.36 && k < 0.58)) ? 1 : 0;
      flame.visible = on > 0;
      flame.scale.set(1 + 0.15 * Math.sin(t * 41), 1.5 + 0.4 * Math.sin(t * 33), 1);
      air.glow = lerp(air.glow, on, 0.25); air.lift = swell(k, 0.5, 0.6) * 2.6;
    }, () => { flame.visible = false; air.glow = air.lift = 0; })) return;
    audio.play('pk_burner', sky.position);
  }
  function wave() {
    if (!sched.play('crowd', 3.6, (k) => {
      cheer = swell(k, 0.08, 0.8);
      if (Math.random() < 0.35 * cheer) { const w = walkers[Math.floor(Math.random() * walkers.length)].pos; parts.emit(2, w.x, w.y + 1.3, w.z, { color: CONFETTI, speed: 1.2, up: 4, size: 0.13, life: 1.1, g: 6 }); }
    }, () => { cheer = 0; })) return;
    audio.play('pk_crowd', null);
  }
  function confetti(p) {
    audio.play('pk_ground', p, 0.8);
    parts.emit(22, p.x, 0.15, p.z, { color: CONFETTI, speed: 2.4, up: 6, size: 0.14, life: 1.3, g: 7, drag: 0.5, jitter: 0.4 });
  }

  // ---------------------------------------------------------------- picking
  // Rides are picked by simple invisible solids, which forgive a fingertip and stay cheap to test;
  // small, thin or moving things are matched by distance on screen.
  const items = [], hidden = new THREE.MeshBasicMaterial();
  const solid = (name, act, geo, x, y, z, reach = 40) => {
    const m = new THREE.Mesh(geo, hidden);
    m.visible = false; m.position.set(x, y, z); m.userData.item = { name, act, obj: m, reach };
    group.add(m); items.push(m.userData.item);
    return m;
  };
  const cyl = (r, h, r2 = r) => new THREE.CylinderGeometry(r, r2, h, 10);
  solid('pk_carousel', spinCarousel, cyl(3.3, 4.8), CAROUSEL[0], 2.4, CAROUSEL[1]);
  solid('pk_tower', plunge, cyl(1.15, 13), TOWER[0], 6.5, TOWER[1]);
  solid('pk_ship', swingShip, new THREE.BoxGeometry(5.6, 5.8, 2.8), SHIP[0], 2.9, SHIP[1]);
  solid('pk_swings', flySwings, cyl(2.9, 5, 2.4), SWINGS[0], 4.6, SWINGS[1]);
  solid('pk_wheel', spinWheel, cyl(3.5, 1.4).rotateX(Math.PI / 2).rotateY(0.36), WHEEL[0], WHEEL_Y, WHEEL[1]);
  solid('pk_teacups', whirl, cyl(2.8, 1.5), CUPS[0], 0.75, CUPS[1]);
  solid('pk_popcorn', erupt, new THREE.BoxGeometry(2.9, 2.9, 2.2).rotateY(POP_YAW), POPCORN[0], 1.45, POPCORN[1]);
  solid('pk_popcorn', erupt, cyl(0.85, 1.6), POPCORN[0], 3.5, POPCORN[1]);
  solid('pk_icecream', scoop, new THREE.BoxGeometry(2.9, 2.9, 2.2).rotateY(ICE_YAW), ICE[0], 1.45, ICE[1]);
  solid('pk_icecream', scoop, cyl(0.6, 2.6), ICE[0], 4.1, ICE[1]);
  solid('pk_balloons', release, cyl(0.95, 3.6), hold.x, 2.2, hold.z);
  solid('pk_striker', strike, new THREE.BoxGeometry(1.2, 5.6, 1), STRIKER[0], 2.8, STRIKER[1]);
  for (const s of [-1, 1]) solid('pk_arch', fireworks, new THREE.BoxGeometry(1, 4.6, 1), ARCH[0] + s * ARCH_X, 2.3, ARCH[1]);
  solid('pk_arch', fireworks, new THREE.BoxGeometry(5, 1.7, 0.9), ARCH[0], 3.6, ARCH[1]);
  solid('pk_coaster', launch, new THREE.BoxGeometry(9.6, 5.2, 5.6), -7.6, 2.6, -14);
  const airHit = solid('pk_hotair', burn, new THREE.SphereGeometry(4.2, 8, 6), ...SKYBALLOON, 50);

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), sp = V(), solids = items.map((i) => i.obj);
  function away(pos, px, py) { // pixels between the tap and a world point
    sp.copy(pos).project(camera);
    return sp.z > 1 ? 1e9 : Math.hypot((sp.x + 1) / 2 * window.innerWidth - px, (1 - sp.y) / 2 * window.innerHeight - py);
  }
  function tap(px, py) {
    airHit.position.copy(sky.position); airHit.updateMatrixWorld();
    ray.setFromCamera(ndc.set((px / window.innerWidth) * 2 - 1, 1 - (py / window.innerHeight) * 2), camera);
    const hit = ray.intersectObjects(solids, false)[0], it = hit && hit.object.userData.item, reach = hit ? hit.distance : 1e9;
    const from = (p) => p.distanceTo(camera.position);
    let best = 1, act = null, name = '';
    const offer = (score, n, fn) => { if (score < best) { best = score; name = n; act = fn; } };
    // the train and the people win over whatever they are in front of
    for (const p of train.pos) if (from(p) < reach) offer(away(p, px, py) / 46, 'pk_coaster', launch);
    for (const w of walkers) { sp.copy(w.pos).y += 0.6; const p = sp.clone(); if (w.at !== SELLER && from(p) < reach) offer(away(p, px, py) / (it ? 20 : 30), 'pk_crowd', wave); }
    if (!act && it) { name = it.name; act = it.act; }
    if (!act) for (let i = 0; i < N; i += 3) offer(away(track.p[i], px, py) / 26, 'pk_coaster', launch);
    if (!act) for (const q of items) offer(away(q.obj.position, px, py) / q.reach, q.name, q.act);
    if (!act && sunDisc.visible) offer(away(sunDisc.position, px, py) / 46, 'sun', cycleTime);
    if (!act && ray.ray.direction.y < -0.01) {
      const p = V().copy(ray.ray.origin).addScaledVector(ray.ray.direction, -ray.ray.origin.y / ray.ray.direction.y);
      if (Math.hypot(p.x, p.z) < 60) { name = 'pk_ground'; act = () => confetti(p); }
    }
    if (act) act();
    return name;
  }

  // ================================================================ EVERY FRAME
  let ledI = 1, balloonI = 1;
  function update(dt, t) {
    sched.update(dt);
    for (const k in leds) { const l = leds[k]; l.map.offset.x = mod(l.map.offset.x - dt * l.speed * (1 + 3.5 * l.boost), 1); l.mat.color.setScalar(ledI * (1 + 0.7 * Math.max(l.boost, 0))); }

    stepTrain(dt);

    car.a += dt * (0.42 + 1.9 * car.go); car.bob += dt * (2 + 4 * car.go);
    carousel.rotation.y = car.a;
    for (let i = 0; i < HORSES; i++) {
      const a = i / HORSES * TAU;
      quat.setFromAxisAngle(UP, a + Math.PI / 2);
      horses.setMatrixAt(i, mat4.compose(tmp.set(Math.sin(a) * 2.15, 1.45 + Math.sin(car.bob + i * Math.PI * 0.75) * 0.3, Math.cos(a) * 2.15), quat, ONE));
    }
    horses.instanceMatrix.needsUpdate = true;

    tower.phase += dt * 0.42;
    { const idle = lerp(CAR_LO, 7.5, 0.5 - 0.5 * Math.cos(tower.phase)); tower.y = lerp(idle, tower.script, tower.mix); if (tower.mix > 0 && tower.script > tower.y) tower.y = lerp(idle, tower.script, tower.mix); towerCar.position.y = tower.y; }

    boat.amp += (0.42 + 0.9 * boat.go - boat.amp) * ease(0.9, dt);
    boat.phase += dt * 1.75;
    ship.rotation.z = Math.sin(boat.phase) * boat.amp;

    const spin = 0.6 + 1.5 * sw.go;
    sw.a -= dt * spin;
    sw.tilt += (0.3 + 0.62 * sw.go - sw.tilt) * ease(1.6, dt);
    swings.rotation.y = sw.a;
    for (let i = 0; i < SWN; i++) { // chairs lean outwards from the rim, facing the way they fly
      const a = sw.a + i / SWN * TAU;
      quat.setFromEuler(eul.set(0, a - Math.PI / 2, 0, 'YXZ')).multiply(tmpQ.setFromAxisAngle(FWD, sw.tilt + Math.sin(t * 1.7 + i * 2) * 0.03));
      seats.setMatrixAt(i, seatMats[i].compose(tmp.set(SWINGS[0] + Math.sin(a) * 1.85, SW_Y, SWINGS[1] + Math.cos(a) * 1.85), quat, ONE));
    }
    seats.instanceMatrix.needsUpdate = true;

    flower.a -= dt * (0.2 + 1.35 * flower.go);
    wheel.rotation.z = flower.a;
    for (let i = 0; i < CABINS; i++) {
      const a = i / CABINS * TAU;
      quat.setFromAxisAngle(FWD, -flower.a + Math.sin(t * 1.4 + i) * (0.05 + 0.22 * flower.go));
      cabins.setMatrixAt(i, mat4.compose(tmp.set(Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, 0), quat, ONE));
    }
    cabins.instanceMatrix.needsUpdate = true;

    tea.a += dt * (0.35 + 1.3 * tea.go); tea.spin -= dt * (0.9 + 6 * tea.go);
    cupsRide.rotation.y = tea.a;
    for (let i = 0; i < CUPN; i++) {
      const a = i / CUPN * TAU;
      quat.setFromAxisAngle(UP, tea.spin * (i % 2 ? 1 : -0.85) + i);
      cups.setMatrixAt(i, cupMats[i].compose(tmp.set(Math.sin(a) * 1.68, 0.33, Math.cos(a) * 1.68), quat, ONE));
    }
    cups.instanceMatrix.needsUpdate = true;

    balloons.forEach((b, i) => {
      quat.setFromEuler(eul.set(Math.sin(t * 1.3 + b.ph) * 0.07, 0, Math.cos(t * 1.1 + b.ph) * 0.09, 'XYZ'));
      bunch.setMatrixAt(i, mat4.compose(tmp.copy(b.home).add(b.away).add(tmp2.set(0, Math.sin(t * 1.6 + b.ph) * 0.05, 0)), quat, tmp2.setScalar(b.size)));
    });
    bunch.instanceMatrix.needsUpdate = true;

    sky.position.set(SKYBALLOON[0] + Math.sin(t * 0.13) * 2.2, SKYBALLOON[1] + Math.sin(t * 0.4) * 0.5 + air.lift, SKYBALLOON[2]);
    sky.rotation.y = t * 0.08;
    { const b = balloonI * (1 + 0.9 * air.glow), warm = clamp01((b - 1) / 2); skyMat.color.setRGB(b * (1 + 0.4 * warm), b, b * (1 - 0.45 * warm)); } // lit from inside by its burner
    clouds.rotation.y = t * 0.003;

    stepPeople(dt, t);
    parts.step(dt);
  }
  const FWD = V(0, 0, 1), tmpQ = new THREE.Quaternion();
  update(0, 0);

  return {
    group, presets: PRESETS,
    camera: { pos: [0, 10.8, 30.5], target: [0, 4.4, -1.5], minDistance: 13, maxDistance: 42, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 60, far: 340, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['pk_bed'],
    joins: ['pk_coaster', 'pk_carousel', 'pk_tower', 'pk_ship', 'pk_swings', 'pk_wheel', 'pk_teacups', 'pk_popcorn', 'pk_icecream', 'pk_balloons', 'pk_striker', 'pk_arch', 'pk_hotair', 'pk_crowd', 'pk_ground', 'sun'],
    onLighting(cur) {
      const n = cur.nums;
      ledI = n.led; balloonI = n.balloon;
      rideMat.color.setRGB(n.rideR, n.rideG, n.rideB); thinMat.color.copy(rideMat.color); farMat.color.setScalar(n.groundI);
      poolMesh.material.color.setScalar(n.pool); poolMesh.visible = n.pool > 0.02;
      groundMat.color.setScalar(n.groundI); pathMat.color.setRGB(n.pathR, n.pathG, n.pathB);
      cloudMat.color.copy(cur.colors.cloud); cloudMat.emissive.copy(cur.colors.cloud).multiplyScalar(0.3);
    },
    onTime() { audio.setBeds(['pk_bed']); },
    busy: () => sched.busy(),
    tap, update,
    debug: { train, track, trackAt, frame, legs, LEN, N, items, walkers, sched, car, tower, boat, sw, flower, tea, puck, cornet, balloons, sky, air, flame, leds, loopA, loopB, S_STOP, S_TOP, sign, cheer: () => cheer, wheel, ship, S_LIFT, CARS, GAP },
    dispose() {
      parts.dispose();
      group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
      hidden.dispose();
      for (const k in leds) leds[k].map.dispose();
      disposeObject(group);
    },
  };
}

// ================================================================== SOUNDS
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
// one organ pipe: a reedy square under a sweet octave, with a breath of air at the start
const pipe = (s, at, n, dur, vol = 0.4) => {
  s.tone({ at, dur, type: 'square', f: hz(n), low: 1500, vol: vol * 0.45, vib: [5.5, 2.5], env: [[0.02, 1], [dur * 0.75, 0.8], [dur, 0]] });
  s.tone({ at, dur, f: hz(n + 12), vol: vol * 0.4, env: [[0.03, 1], [dur * 0.7, 0.7], [dur, 0]] });
};
const scream = (s, at, dur, f, vol) => s.tone({ at, dur, type: 'sawtooth', f: [[0, f], [dur * 0.25, f * 1.55], [dur * 0.95, f * 1.1]], low: 2300, vib: [7, 16], vol, env: [[0.1, 1], [dur * 0.7, 0.7], [dur, 0]] });
const crowd = (s, dur, vol) => s.noise({ dur, f: [[0, 700], [dur * 0.2, 1350], [dur * 0.95, 850]], q: 0.7, vol, env: [[dur * 0.12, 1], [dur * 0.6, 0.7], [dur, 0]], flutter: [11, 0.25] });
const SOUNDS = {
  // A quiet fairground-organ waltz: 24 bars of three 0.3 s beats. The first second is left empty,
  // because that is where the engine blends the end of the loop back in.
  pk_bed: [22.6, 0.1, 0, (s) => {
    const T = 0.3, G = [43, 59, 62], D = [38, 57, 60], Cc = [36, 60, 64], A = [45, 57, 61], E = [40, 59, 64];
    [G, G, D, D, D, D, G, G, G, E, Cc, Cc, A, A, D, D, Cc, Cc, G, E, A, D, G, G].forEach(([b, x, y], i) => {
      const at = 1 + i * 3 * T;
      s.tone({ at, dur: 0.36, type: 'triangle', f: hz(b), vol: 0.6 });
      for (const k of [1, 2]) if (at + k * T < 21.7) { pipe(s, at + k * T, x, 0.16, 0.2); pipe(s, at + k * T, y, 0.16, 0.2); s.noise({ at: at + k * T, dur: 0.04, type: 'highpass', f: 6000, vol: 0.09, attack: 0.001 }); }
    });
    [[0, 74, 1], [1, 71, 1], [2, 74, 1], [3, 79, 2], [5, 78, 1], [6, 76, 1], [7, 75, 1], [8, 76, 1], [9, 81, 3], [12, 78, 1], [13, 76, 1], [14, 74, 1], [15, 72, 2], [17, 69, 1], [18, 71, 1], [19, 73, 1], [20, 74, 1], [21, 71, 3],
      [24, 74, 1], [25, 71, 1], [26, 74, 1], [27, 83, 2], [29, 81, 1], [30, 79, 1], [31, 78, 1], [32, 79, 1], [33, 84, 3], [36, 85, 1], [37, 81, 1], [38, 79, 1], [39, 76, 2], [41, 73, 1], [42, 74, 1], [43, 76, 1], [44, 78, 1], [45, 81, 3],
      [48, 84, 2], [50, 83, 1], [51, 81, 1], [52, 79, 1], [53, 76, 1], [54, 83, 2], [56, 81, 1], [57, 79, 1], [58, 78, 1], [59, 76, 1], [60, 73, 1], [61, 76, 1], [62, 79, 1], [63, 78, 1], [64, 72, 1], [65, 69, 1], [66, 71, 1], [67, 74, 1], [68, 67, 2]]
      .forEach(([k, n, d]) => pipe(s, 1 + k * T, n, d * T * 0.92, 0.38));
  }],
  pk_coaster: [7.5, 0.75, 0.02, (s) => {
    for (let i = 0; i < 16; i++) s.noise({ at: i * 0.075, dur: 0.045, f: 1500 + i * 60, q: 4, vol: 0.6, attack: 0.001 }); // chain
    s.noise({ at: 0.7, dur: 6.6, type: 'lowpass', f: [[0, 200], [1.6, 900], [4, 700], [6.5, 180]], vol: 0.8, env: [[0.8, 0.8], [4.4, 0.9], [6.6, 0]], flutter: [15, 0.4] });
    s.noise({ at: 0.9, dur: 6, f: [[0, 600], [1.4, 2600], [3.2, 1300], [4.2, 2400], [5.9, 500]], q: 0.9, vol: 0.4, env: [[1, 1], [4, 0.7], [6, 0]] });
    [[1.5, 1.9, 560], [1.65, 1.6, 720], [1.9, 1.7, 480], [3.9, 1.5, 640], [4.0, 1.6, 820], [4.25, 1.3, 520]].forEach(([at, d, f]) => scream(s, at, d, f, 0.16));
  }],
  pk_carousel: [5.6, 0.5, 0, (s) => {
    [67, 71, 74, 79, 78, 76, 74, 76, 71, 72, 74, 76, 78, 81, 79, 83, 81, 79, 78, 81, 74, 79, 83, 86, 91].forEach((n, i) => pipe(s, i * 0.2, n, i === 24 ? 0.7 : 0.19, 0.55));
    for (let i = 0; i < 8; i++) { s.tone({ at: i * 0.6, dur: 0.25, type: 'triangle', f: hz([43, 38, 40, 43, 36, 38, 38, 43][i]), vol: 0.7 }); for (const k of [0.2, 0.4]) s.noise({ at: i * 0.6 + k, dur: 0.05, type: 'highpass', f: 5000, vol: 0.2, attack: 0.001 }); }
  }],
  pk_tower: [5.6, 0.7, 0, (s) => {
    s.tone({ dur: 2.6, type: 'sawtooth', f: [[0, 90], [2.5, 310]], low: 800, vol: 0.35, env: [[0.2, 1], [2.3, 0.9], [2.6, 0]] });
    for (let i = 0; i < 10; i++) s.tone({ at: i * 0.25, dur: 0.07, f: 700 + i * 60, vol: 0.3 });
    scream(s, 3.0, 1.3, 760, 0.22); scream(s, 3.05, 1.2, 580, 0.2);
    s.noise({ at: 3.0, dur: 1.2, f: [[0, 700], [1.1, 3400]], q: 1, vol: 0.5, env: [[0.6, 0.8], [1.1, 1], [1.2, 0]] });
    s.tone({ at: 4.1, dur: 0.6, f: [[0, 130], [0.5, 40]], vol: 0.9 }); s.noise({ at: 4.1, dur: 1.2, type: 'highpass', f: 2500, vol: 0.45, attack: 0.01 });
  }],
  pk_ship: [6.5, 0.6, 0.02, (s) => {
    [0, 1.8, 3.6].forEach((at, i) => { s.noise({ at, dur: 1.7, f: [[0, 350], [0.8, 1300], [1.6, 350]], q: 1.1, vol: 0.7, env: [[0.8, 1], [1.7, 0]] }); scream(s, at + 0.7, 1.0, 500 + i * 90, 0.14); s.tone({ at: at + 0.1, dur: 0.5, type: 'sawtooth', f: [[0, 170], [0.25, 230], [0.48, 160]], low: 600, vol: 0.22, attack: 0.08 }); });
    [62, 62, 65, 69, 67, 65, 67, 69, 62].forEach((n, i) => pipe(s, i * 0.24, n, 0.23, 0.4));
  }],
  pk_swings: [6, 0.5, 0, (s) => {
    s.noise({ dur: 5.9, f: [[0, 400], [2, 1500], [4, 1300], [5.8, 350]], q: 1.2, vol: 0.55, env: [[1.6, 1], [4, 0.8], [5.9, 0]], flutter: [2.6, 0.4] });
    [72, 76, 79, 84, 83, 79, 81, 77, 74, 79, 76, 72].forEach((n, i) => pipe(s, 0.2 + i * 0.36, n, 0.34, 0.35));
  }],
  pk_wheel: [4.6, 0.5, 0, (s) => { for (let i = 0; i < 26; i++) { const at = i * 0.16; s.tone({ at, dur: 0.35, f: hz([60, 64, 67, 72, 76, 79, 84, 79][i % 8] + (i > 15 ? 5 : 0)), vol: 0.5, attack: 0.002 }); s.tone({ at, dur: 0.15, f: hz([60, 64, 67, 72, 76, 79, 84, 79][i % 8] + 24), vol: 0.15, attack: 0.002 }); } }],
  pk_teacups: [4.6, 0.5, 0.02, (s) => {
    for (let i = 0; i < 20; i++) [1, 2.7, 4.6].forEach((m, k) => s.tone({ at: i * 0.2, dur: 0.22 / m, f: (1500 + (i * 370) % 700) * m, vol: 0.3 / (k + 1), attack: 0.001 }));
    s.tone({ dur: 4.4, type: 'triangle', f: [[0, 330], [1.6, 780], [3, 700], [4.3, 300]], vib: [6, 40], vol: 0.3, env: [[0.4, 1], [3, 0.8], [4.4, 0]] });
  }],
  pk_popcorn: [2.8, 0.6, 0.03, (s) => { for (let i = 0; i < 46; i++) { const at = Math.random() ** 1.2 * 2.5, f = 420 + Math.random() * 700; s.tone({ at, dur: 0.06, f: [[0, f], [0.05, f * 1.8]], vol: 0.55, attack: 0.001 }); s.noise({ at, dur: 0.03, f: 2600, vol: 0.4, attack: 0.001 }); } }],
  pk_icecream: [2.2, 0.5, 0, (s) => [79, 83, 86, 83, 88, 86, 91].forEach((n, i) => { s.tone({ at: i * 0.17, dur: 0.6, f: hz(n), vol: 0.6, attack: 0.002 }); s.tone({ at: i * 0.17, dur: 0.25, f: hz(n) * 3.01, vol: 0.14, attack: 0.001 }); })],
  pk_balloons: [2.8, 0.5, 0.03, (s) => { for (let i = 0; i < 8; i++) s.tone({ at: i * 0.14, dur: 0.5, f: [[0, 420 + i * 50], [0.45, 900 + i * 80]], vol: 0.35, attack: 0.03 }); s.noise({ dur: 2.6, f: [[0, 900], [2.5, 3800]], q: 1.4, vol: 0.3, env: [[0.5, 1], [2.6, 0]] }); s.tone({ at: 0.2, dur: 1, type: 'sawtooth', f: [[0, 420], [0.3, 640], [0.95, 380]], low: 1400, vib: [6, 10], vol: 0.12, attack: 0.1 }); }],
  pk_striker: [2.6, 0.65, 0, (s) => {
    s.tone({ dur: 0.2, f: [[0, 190], [0.15, 60]], attack: 0.002 }); s.noise({ dur: 0.08, f: 1200, vol: 0.6, attack: 0.001 });
    s.tone({ at: 0.04, dur: 0.52, f: [[0, 260], [0.5, 1500]], vol: 0.4 });
    [1, 2.0, 2.76, 5.4].forEach((m, i) => s.tone({ at: 0.56, dur: 1.9 / Math.sqrt(m), f: 1046 * m, vol: 0.7 / (i + 1), attack: 0.001 }));
  }],
  pk_fanfare: [1.9, 0.5, 0, (s) => [[0, 67], [0.14, 67], [0.28, 67], [0.42, 72], [0.7, 71], [0.84, 74], [0.98, 79]].forEach(([at, n], i) => [0, 4, 7].forEach((k) => pipe(s, at, n + k, i === 6 ? 0.85 : 0.18, 0.35)))],
  pk_fizz: [0.8, 0.35, 0.08, (s) => { s.tone({ dur: 0.75, f: [[0, 600], [0.72, 2500]], vib: [16, 60], vol: 0.6, env: [[0.08, 0.8], [0.75, 0]] }); s.noise({ dur: 0.75, f: 3400, vol: 0.4, env: [[0.05, 1], [0.75, 0]] }); }],
  pk_bang: [1.4, 0.7, 0.12, (s) => { s.tone({ dur: 0.45, f: [[0, 160], [0.4, 42]], attack: 0.002 }); s.noise({ dur: 0.6, type: 'lowpass', f: [[0, 3200], [0.5, 300]], vol: 0.9, attack: 0.002 }); for (let i = 0; i < 18; i++) s.noise({ at: 0.25 + i * 0.055, dur: 0.03, type: 'highpass', f: 4200, vol: 0.3 * (1 - i / 20), attack: 0.001 }); }],
  pk_burner: [3.7, 0.65, 0.03, (s) => [[0, 1.7], [2.15, 1.35]].forEach(([at, d]) => { s.noise({ at, dur: d, type: 'lowpass', f: 1500, vol: 0.9, env: [[0.06, 1], [d - 0.2, 0.9], [d, 0]], flutter: [19, 0.2] }); s.noise({ at, dur: d, f: 420, q: 1.5, vol: 0.7, env: [[0.06, 1], [d - 0.2, 0.9], [d, 0]] }); })],
  pk_crowd: [3.4, 0.6, 0.03, (s) => { crowd(s, 3.3, 0.9); for (let i = 0; i < 9; i++) scream(s, (i * 0.29) % 1.7, 0.8, 270 + (i * 97) % 330, 0.09); s.tone({ at: 0.7, dur: 0.5, f: [[0, 1700], [0.15, 2600], [0.45, 1900]], vol: 0.18 }); }],
  pk_ground: [0.7, 0.45, 0.1, (s) => { s.tone({ dur: 0.1, f: [[0, 260], [0.07, 880]], vol: 0.8, attack: 0.002 }); s.noise({ dur: 0.08, f: 1500, vol: 0.5, attack: 0.001 }); [84, 88, 91, 96].forEach((n, i) => s.tone({ at: 0.08 + i * 0.06, dur: 0.3, f: hz(n), vol: 0.25, attack: 0.002 })); }],
};
