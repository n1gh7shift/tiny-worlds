// A tiny toy city on a block: skyscrapers and shops with window grids that light up, a ring
// road with little cars and traffic lights, a park, a plaza fountain, neon signs, street lamps,
// a food cart and a hero ferris wheel. Dark by day's glass, warm at sunset, a blaze of neon and
// lit windows at night. Flat-shaded, vertex-coloured low-poly like the beach. Builds everything
// from three.js geometry; reads an extra `win`/`lamp` lighting key to drive the glow.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, makeRand, prep, paint, jitter, mesh,
  flatMat, flatMat2, mergeGeometries, box, tube, cone, model, blob,
  makeParticles, makeScheduler, disposeObject, pop, hold, TAU, TINY,
} from '../kit.js';

// Lighting presets. Extra keys read in onLighting(): win (building-window brightness/tint),
// lamp (street/neon/car-light brightness), water (fountain pool colour).
const PRESETS = {
  day: {
    top: '#2d7fd6', horizon: '#cfe6f5', el: 60, az: 38, sun: '#fff4e2', sunI: 2.7, disc: '#fff6d0',
    hemiSky: '#dceefc', hemiGround: '#b7b2ab', hemiI: 1.05, stars: 0, glow: 0.3,
    win: '#3b4452', lamp: '#44474e', water: '#3fa8c6',
  },
  sunset: {
    top: '#2d356e', horizon: '#ff8a46', el: 9, discEl: 3.5, az: -122, sun: '#ffac5e', sunI: 2.2, disc: '#ffcd77',
    hemiSky: '#ffb288', hemiGround: '#574640', hemiI: 1.2, stars: 0.22, glow: 1.05,
    win: '#caa05e', lamp: '#8f6e42', water: '#5c7fa0',
  },
  night: {
    top: '#02061a', horizon: '#0f1b3c', el: 33, discEl: 6, az: -150, sun: '#8ea4ff', sunI: 0.55, disc: '#e8ecff',
    hemiSky: '#222c52', hemiGround: '#0d0e16', hemiI: 0.6, stars: 1, glow: 0.12,
    win: '#ffeec2', lamp: '#ffffff', water: '#0f3450',
  },
};

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(41);
  const jit = (color, amt = 0.05) => jitter(color, amt, rand);
  let lastCur = null; // most recent interpolated lighting, for flash overrides in update()

  // ---- emissive (unlit) materials. Vertex colour carries the hue; material.color is the
  //      time-of-day brightness, set every frame in onLighting() and nudged by flashes in update().
  const unlit = (opts = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, ...opts });
  // flat emissive quads are built facing inward, so render both sides
  const winMat = unlit({ side: THREE.DoubleSide });    // building windows
  const carMat = unlit({ side: THREE.DoubleSide });    // car head/tail lights
  const streetMat = unlit();                           // street-lamp + fountain glow (closed solids)
  const ferrisMat = unlit({ side: THREE.DoubleSide }); // ferris-wheel rim bulbs
  const neonMat = unlit({ side: THREE.DoubleSide });   // shop neon signs

  // ---------------------------------------------------------- small geometry helpers
  // push one quad (two triangles) as six flat-coloured verts into pos/col arrays.
  function pushQuad(pos, col, c, u, v, color) {
    const a = [c[0] - u[0] - v[0], c[1] - u[1] - v[1], c[2] - u[2] - v[2]];
    const b = [c[0] + u[0] - v[0], c[1] + u[1] - v[1], c[2] + u[2] - v[2]];
    const d = [c[0] + u[0] + v[0], c[1] + u[1] + v[1], c[2] + u[2] + v[2]];
    const e = [c[0] - u[0] + v[0], c[1] - u[1] + v[1], c[2] - u[2] + v[2]];
    pos.push(...a, ...b, ...d, ...a, ...d, ...e);
    for (let k = 0; k < 6; k++) col.push(color.r, color.g, color.b);
  }
  function geomFrom(pos, col) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  }
  // a cylinder strut spanning two points (for ferris legs / spokes)
  const up = new THREE.Vector3(0, 1, 0), dirV = new THREE.Vector3();
  function strut(ax, ay, az, bx, by, bz, r, color, seg = 6) {
    dirV.set(bx - ax, by - ay, bz - az);
    const len = dirV.length();
    const g = prep(new THREE.CylinderGeometry(r, r, len, seg), C(color));
    g.translate(0, len / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dirV.normalize()));
    g.translate(ax, ay, az);
    return g;
  }

  // ---------------------------------------------------------- ground, roads, sidewalks, plaza
  function makeGround() {
    const g = new THREE.PlaneGeometry(220, 220, 20, 20);
    g.rotateX(-Math.PI / 2);
    const ng = prep(g);
    const base = C('#4a4f57');
    paint(ng, () => jit(base, 0.05));
    ng.computeVertexNormals();
    return mesh(ng, flatMat, false, true);
  }

  const RING = 15;        // road centreline half-size
  const ROADW = 3.2;      // road width
  function makeRoads() {
    const asphalt = C('#33363c');
    const parts = [];
    const span = RING * 2 + ROADW;
    const lane = (sx, sy, sz, x, z) => { const b = prep(new THREE.BoxGeometry(sx, sy, sz), jit(asphalt, 0.04)); b.translate(x, 0.03, z); parts.push(b); };
    lane(span, 0.06, ROADW, 0, RING); lane(span, 0.06, ROADW, 0, -RING);
    lane(ROADW, 0.06, span, RING, 0); lane(ROADW, 0.06, span, -RING, 0);
    const road = mesh(mergeGeometries(parts), flatMat, false, true);
    // dashed centre line
    const dpos = [], dcol = [], dash = C('#e9c74e');
    const dashHalf = [0.55, 0.08, 0.001], step = 2.6;
    for (let d = -RING + 1; d <= RING - 1; d += step) {
      pushQuad(dpos, dcol, [d, 0.07, RING], [dashHalf[0], 0, 0], [0, 0, 0.12], dash);
      pushQuad(dpos, dcol, [d, 0.07, -RING], [dashHalf[0], 0, 0], [0, 0, 0.12], dash);
      pushQuad(dpos, dcol, [RING, 0.07, d], [0, 0, dashHalf[0]], [0.12, 0, 0], dash);
      pushQuad(dpos, dcol, [-RING, 0.07, d], [0, 0, dashHalf[0]], [0.12, 0, 0], dash);
    }
    const dashes = new THREE.Mesh(geomFrom(dpos, dcol), flatMat2);
    dashes.castShadow = false;
    return [road, dashes];
  }
  function makeSidewalks() {
    const curb = C('#767b83');
    const parts = [];
    const inner = RING - ROADW / 2, w = 1.4, c = inner - w / 2, span = inner * 2;
    const walk = (sx, sz, x, z) => { const b = prep(new THREE.BoxGeometry(sx, 0.16, sz), jit(curb, 0.05)); b.translate(x, 0.08, z); parts.push(b); };
    walk(span, w, 0, c); walk(span, w, 0, -c);
    walk(w, span, c, 0); walk(w, span, -c, 0);
    return mesh(mergeGeometries(parts), flatMat, false, true);
  }
  function makePlaza() {
    const g = prep(new THREE.CylinderGeometry(6.2, 6.2, 0.14, 28), C('#8d9199'));
    g.translate(0, 0.07, 2);
    paint(g, (c) => jit(C('#8d9199'), 0.05));
    return mesh(g, flatMat, false, true);
  }
  function makePark() {
    const g = prep(new THREE.BoxGeometry(7.5, 0.14, 7.5), C('#5a8a46'));
    g.translate(9, 0.08, 9);
    paint(g, () => jit(C('#5a8a46'), 0.08));
    return mesh(g, flatMat, false, true);
  }

  // ---------------------------------------------------------- buildings + windows
  const WIN_WARM = ['#ffe6a8', '#ffdf96', '#ffeecb', '#ffd98a'];
  const WIN_COOL = ['#bcd4ff', '#d4e4ff'];
  const WIN_DEAD = '#1b1e26';
  const winPos = [], winCol = [];
  function addWindows(x, z, w, d, h) {
    const m = 0.7, sp = 1.55, winU = 0.34, winV = 0.46, eps = 0.03;
    const faces = [
      { n: [1, 0, 0], ca: [x + w / 2 + eps, 0, z], uax: [0, 0, 1], span: d },
      { n: [-1, 0, 0], ca: [x - w / 2 - eps, 0, z], uax: [0, 0, 1], span: d },
      { n: [0, 0, 1], ca: [x, 0, z + d / 2 + eps], uax: [1, 0, 0], span: w },
      { n: [0, 0, -1], ca: [x, 0, z - d / 2 - eps], uax: [1, 0, 0], span: w },
    ];
    for (const f of faces) {
      const avail = f.span - 2 * m, cols = Math.max(1, Math.round(avail / sp));
      const rows = Math.max(1, Math.floor((h - 1.2) / sp));
      for (let r = 0; r < rows; r++) {
        const y = 1.1 + r * sp;
        if (y > h - 0.6) break;
        for (let cI = 0; cI < cols; cI++) {
          const off = cols === 1 ? 0 : (cI / (cols - 1) - 0.5) * avail;
          const cx = f.ca[0] + f.uax[0] * off, cz = f.ca[2] + f.uax[2] * off;
          const roll = rand();
          const col = roll < 0.12 ? C(WIN_DEAD)
            : roll < 0.3 ? jit(C(WIN_COOL[(Math.random() * WIN_COOL.length) | 0]), 0.1)
              : jit(C(WIN_WARM[(Math.random() * WIN_WARM.length) | 0]), 0.14);
          pushQuad(winPos, winCol, [cx, y, cz],
            [f.uax[0] * winU, 0, f.uax[2] * winU], [0, winV, 0], col);
        }
      }
    }
  }

  // x, z, w, d, h, body colour, hasNeon
  const BUILDINGS = [
    [-10.5, -11, 4.6, 4.6, 14.5, '#6d7d93', 0],
    [-4.2, -11.6, 4.0, 4.0, 10.5, '#8a6f58', 0],
    [3.0, -11, 4.8, 4.8, 17.0, '#59687c', 0],
    [10.2, -10.2, 5.0, 4.2, 11.5, '#79896a', 0],
    [-11.4, -3.5, 4.2, 5.2, 12.5, '#997e68', 0],
    [-11.6, 4.8, 4.0, 4.4, 8.5, '#687889', 0],
    [11.0, 2.2, 3.6, 4.2, 6.0, '#b06a5a', 1],
    [11.2, 9.2, 4.2, 3.6, 5.2, '#4f8a78', 1],
  ];
  const buildings = [];
  const neonSigns = [];
  function makeBuildings() {
    BUILDINGS.forEach(([x, z, w, d, h, colHex, hasNeon], i) => {
      const bcol = C(colHex);
      const body = prep(new THREE.BoxGeometry(w, h, d));
      body.translate(0, h / 2, 0);
      paint(body, (c) => jit(bcol, 0.06).multiplyScalar(0.8 + 0.2 * clamp01(c.y / h)));
      // a parapet / rooftop cap for silhouette
      const cap = prep(new THREE.BoxGeometry(w * 0.9, 0.5, d * 0.9), jit(bcol, 0.04).multiplyScalar(0.85));
      cap.translate(0, h + 0.25, 0);
      const bits = [body, cap];
      if (rand() > 0.4) { // rooftop box (water tank / plant room)
        const rb = prep(new THREE.BoxGeometry(w * 0.3, 0.9, d * 0.3), C('#5a5f66'));
        rb.translate((rand() - 0.5) * w * 0.3, h + 0.95, (rand() - 0.5) * d * 0.3);
        bits.push(rb);
      }
      const m = mesh(mergeGeometries(bits), flatMat, true, true);
      m.position.set(x, 0, z);
      m.userData.item = { name: 'bldg' + i, obj: m, act: () => flashBuilding(i) };
      m.userData.homeY = 0;
      group.add(m);
      buildings.push(m);
      addWindows(x, z, w, d, h);
      if (hasNeon) makeNeon(x, z + d / 2 + 0.06, h, neonSigns.length);
    });
    const windows = new THREE.Mesh(geomFrom(winPos, winCol), winMat);
    group.add(windows);
  }

  // neon sign on a +z (camera-facing) building face: a bright border frame with an inner squiggle
  const NEON_HUES = [['#ff3b6b', '#ffdf3b'], ['#2bd9ff', '#8a5bff'], ['#39ff88', '#ff8a3b']];
  function makeNeon(x, fz, h, idx) {
    const g = new THREE.Group();
    g.position.set(x, h * 0.6, fz);
    const hue = NEON_HUES[idx % NEON_HUES.length];
    const pos = [], col = [];
    // bars live in the x-y plane (quads face +z after the fix)
    const bar = (cx, cy, hx, hy, c) => pushQuad(pos, col, [cx, cy, 0], [hx, 0, 0], [0, hy, 0], C(c));
    const W = 1.35, H = 1.5, t = 0.11;
    bar(0, H, W, t, hue[0]); bar(0, -H, W, t, hue[0]);     // top/bottom
    bar(-W, 0, t, H, hue[0]); bar(W, 0, t, H, hue[0]);     // sides
    bar(-0.45, 0.4, 0.5, t, hue[1]); bar(0.35, 0.1, 0.1, 0.55, hue[1]); // inner glyph
    bar(-0.1, -0.5, 0.55, t, hue[1]);
    g.add(new THREE.Mesh(geomFrom(pos, col), neonMat));
    g.userData = { hue, flick: 1, jolt: 0 };
    g.userData.item = { name: 'neon' + idx, obj: g, act: () => flickerNeon(idx) };
    group.add(g);
    neonSigns.push(g);
  }

  // ---------------------------------------------------------- park trees + food cart
  const trees = [];
  function makeTree(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const trunk = tube('#6b4a2c', 0.16, 0.22, 1.3, 0, 0.65, 0);
    const foliage = new THREE.Group();
    const leaf = C('#3f8a3e');
    const blobs = [];
    for (let i = 0; i < 3; i++) {
      const r = 0.95 - i * 0.18;
      const b = prep(new THREE.IcosahedronGeometry(r, 0), jit(leaf, 0.12));
      b.translate((rand() - 0.5) * 0.3, 1.5 + i * 0.7, (rand() - 0.5) * 0.3);
      blobs.push(b);
    }
    foliage.add(mesh(mergeGeometries(blobs), flatMat, true, false));
    g.add(mesh(trunk, flatMat, true, false), foliage);
    g.userData.item = { name: 'tree' + trees.length, obj: g, act: () => shakeTree(trees.length) };
    g.userData.foliage = foliage;
    g.userData.shake = 0;
    group.add(g);
    trees.push(g);
  }
  let cart;
  function makeCart(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const body = model(
      box('#d64b3a', 1.5, 0.8, 0.9, 0, 0.9, 0),
      box('#f2d9a0', 1.55, 0.12, 0.95, 0, 1.35, 0),
      tube('#9a9a9a', 0.04, 0.04, 0.9, 0.6, 1.9, 0),
    );
    // striped canopy
    const can = prep(new THREE.BoxGeometry(1.7, 0.1, 1.1), C('#ffffff'));
    can.translate(0, 2.35, 0);
    paint(can, (c) => (Math.floor((c.x + 0.85) / 0.28) % 2 ? C('#d64b3a') : C('#f7f3ea')));
    // wheels
    const wheels = model(
      tube('#2a2a2a', 0.26, 0.26, 0.12, -0.5, 0.26, 0.5).rotateX(Math.PI / 2),
      tube('#2a2a2a', 0.26, 0.26, 0.12, 0.5, 0.26, 0.5).rotateX(Math.PI / 2),
    );
    g.add(body, mesh(can, flatMat2, true, false), wheels);
    g.userData.item = { name: 'cart', obj: g, act: () => steamCart() };
    g.userData.steamAt = new THREE.Vector3(x - 0.6, 1.95, z);
    group.add(g);
    cart = g;
  }

  // ---------------------------------------------------------- street lamps
  const lamps = [];
  function makeLamp(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const pole = model(
      tube('#3a3e45', 0.08, 0.11, 4.0, 0, 2.0, 0),
      box('#3a3e45', 0.6, 0.1, 0.1, 0.28, 3.95, 0),
    );
    const bulbGeom = prep(new THREE.IcosahedronGeometry(0.17, 0), C('#ffe39c'));
    bulbGeom.translate(0.55, 3.88, 0);
    const bulb = new THREE.Mesh(bulbGeom, streetMat);
    g.add(pole, bulb);
    g.userData.item = { name: 'lamp' + lamps.length, obj: g, act: () => blinkLamps() };
    group.add(g);
    lamps.push(g);
  }

  // ---------------------------------------------------------- traffic lights
  const trafficLights = [];
  const TL_PHASES = ['green', 'amber', 'red'];
  const TL_DUR = { green: 5.5, amber: 1.6, red: 5.5 };
  const TL_COL = { red: '#ff3426', amber: '#ffb52b', green: '#45e05a' };
  const dim = (hex) => C(hex).multiplyScalar(0.06);
  function makeTrafficLight(x, z, ry) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    g.add(mesh(model(
      tube('#2d3036', 0.09, 0.11, 3.2, 0, 1.6, 0),
      box('#23262b', 0.5, 1.4, 0.4, 0, 3.0, 0),
    ).geometry, flatMat, true, false));
    const mats = {};
    ['red', 'amber', 'green'].forEach((k, i) => {
      const bg = prep(new THREE.SphereGeometry(0.17, 10, 6), C('#ffffff'));
      bg.translate(0, 3.4 - i * 0.4, 0.22);
      const mat = new THREE.MeshBasicMaterial({ color: dim(TL_COL[k]) });
      g.add(new THREE.Mesh(bg, mat));
      mats[k] = mat;
    });
    g.userData = Object.assign(g.userData, { mats, phase: Math.floor(rand() * 3), t: rand() * 3 });
    g.userData.item = { name: 'light' + trafficLights.length, obj: g, act: () => cycleTraffic(trafficLights.indexOf(g)) };
    group.add(g);
    trafficLights.push(g);
  }
  function applyTraffic(tl) {
    const ph = TL_PHASES[tl.userData.phase];
    for (const k of TL_PHASES) tl.userData.mats[k].color.copy(k === ph ? C(TL_COL[k]) : dim(TL_COL[k]));
  }

  // ---------------------------------------------------------- cars on the ring road
  const PER = 4 * (RING * 2 + ROADW); // loop perimeter (approx, corners simplified)
  const side = RING * 2 + ROADW;
  function ringPoint(dd, laneOff) {
    let d = ((dd % PER) + PER) % PER;
    let x, z, hx, hz;
    if (d < side) { const f = d / side; x = -side / 2 + f * side; z = RING; hx = 1; hz = 0; }
    else if (d < 2 * side) { const f = (d - side) / side; x = RING; z = side / 2 - f * side; hx = 0; hz = -1; }
    else if (d < 3 * side) { const f = (d - 2 * side) / side; x = side / 2 - f * side; z = -RING; hx = -1; hz = 0; }
    else { const f = (d - 3 * side) / side; x = -RING; z = -side / 2 + f * side; hx = 0; hz = 1; }
    // right-hand lane offset (inward)
    const rx = hz, rz = -hx;
    return { x: x + rx * laneOff, z: z + rz * laneOff, hx, hz };
  }
  const cars = [];
  const CAR_COLS = ['#e24b3a', '#2f6fd0', '#f2b134', '#39a06a', '#b05ad0'];
  function makeCar(i) {
    const g = new THREE.Group();
    const col = CAR_COLS[i % CAR_COLS.length];
    const body = mesh(mergeGeometries([
      prep(new THREE.BoxGeometry(2.0, 0.5, 0.95), jit(C(col), 0.05)).translate(0, 0.42, 0),
      prep(new THREE.BoxGeometry(1.1, 0.5, 0.86), jit(C(col), 0.05).multiplyScalar(1.05)).translate(-0.05, 0.85, 0),
    ]), flatMat, true, false);
    // windshield band
    const glass = prep(new THREE.BoxGeometry(1.12, 0.3, 0.88), C('#223040'));
    glass.translate(-0.05, 0.9, 0);
    const wheels = model(
      tube('#1c1c1c', 0.22, 0.22, 0.1, 0.6, 0.22, 0.48).rotateX(Math.PI / 2),
      tube('#1c1c1c', 0.22, 0.22, 0.1, -0.6, 0.22, 0.48).rotateX(Math.PI / 2),
      tube('#1c1c1c', 0.22, 0.22, 0.1, 0.6, 0.22, -0.48).rotateX(Math.PI / 2),
      tube('#1c1c1c', 0.22, 0.22, 0.1, -0.6, 0.22, -0.48).rotateX(Math.PI / 2),
    );
    // head/tail lights (unlit, carMat): white at +x front, red at -x rear
    const lp = [], lc = [];
    const white = C('#fff6e0'), red = C('#ff2a1a');
    for (const sz of [0.3, -0.3]) {
      pushQuad(lp, lc, [1.01, 0.42, sz], [0, 0, 0.1], [0, 0.1, 0], white);
      pushQuad(lp, lc, [-1.01, 0.42, sz], [0, 0, 0.12], [0, 0.11, 0], red);
    }
    g.add(body, mesh(glass, flatMat, false, false), wheels, new THREE.Mesh(geomFrom(lp, lc), carMat));
    g.userData = { d: (i / 5) * PER + rand() * 8, speed: 3.6 + rand() * 1.2, boost: 0, lane: 0.85, item: null };
    g.userData.item = { name: 'car' + i, obj: g, act: () => honkCar(i) };
    group.add(g);
    cars.push(g);
  }

  // ---------------------------------------------------------- ferris wheel (hero)
  let ferris, wheel, ferrisSpeed = 0.28, ferrisSpin = 0.28, ferrisFlash = 0;
  const cabins = [];
  const FCOLS = ['#e24b5a', '#f2b134', '#39a0c0', '#5ab06a', '#c05ad0', '#e2794b', '#4f6fd0', '#d04f7a'];
  function makeFerris(fx, fz) {
    const g = new THREE.Group();
    g.position.set(fx, 0, fz);
    const hubY = 6.4, R = 4.4, N = 8;
    // legs (A-frame in z, meeting at hub) + base pads
    const legs = [
      strut(-0.2, 0, 2.3, 0, hubY, 0, 0.16, '#9aa0a8'),
      strut(0.2, 0, -2.3, 0, hubY, 0, 0.16, '#9aa0a8'),
      strut(-0.2, 0, -2.3, 0, hubY, 0, 0.16, '#9aa0a8'),
      strut(0.2, 0, 2.3, 0, hubY, 0, 0.16, '#9aa0a8'),
      box('#5a5f66', 1.2, 0.3, 0.8, 0, 0.15, 2.3),
      box('#5a5f66', 1.2, 0.3, 0.8, 0, 0.15, -2.3),
    ];
    g.add(mesh(mergeGeometries(legs), flatMat, true, true));
    g.add(mesh(prep(new THREE.CylinderGeometry(0.4, 0.4, 1.0, 10).rotateX(Math.PI / 2), C('#b8bec4')).translate(0, hubY, 0), flatMat, true, false));

    wheel = new THREE.Group();
    wheel.position.set(0, hubY, 0);
    g.add(wheel);
    // double rim
    const rims = [
      prep(new THREE.TorusGeometry(R, 0.12, 5, 28), C('#c7ced3')).translate(0, 0, 0.35),
      prep(new THREE.TorusGeometry(R, 0.12, 5, 28), C('#c7ced3')).translate(0, 0, -0.35),
    ];
    // spokes
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      rims.push(strut(0, 0, 0, Math.cos(a) * R, Math.sin(a) * R, 0.35, 0.05, '#aeb4ba', 5));
      rims.push(strut(0, 0, 0, Math.cos(a) * R, Math.sin(a) * R, -0.35, 0.05, '#aeb4ba', 5));
    }
    wheel.add(mesh(mergeGeometries(rims), flatMat, true, false));

    // rim bulbs (emissive, festive) — one merged mesh so flashing is one material
    const bp = [], bc = [], NB = 16;
    for (let i = 0; i < NB; i++) {
      const a = (i / NB) * TAU, bx = Math.cos(a) * R, by = Math.sin(a) * R;
      const c = C(FCOLS[i % FCOLS.length]);
      // little octahedron billboard-ish: just a quad in the wheel plane
      pushQuad(bp, bc, [bx, by, 0.5], [0.13, 0, 0], [0, 0.13, 0], c);
      pushQuad(bp, bc, [bx, by, -0.5], [0.13, 0, 0], [0, 0.13, 0], c);
    }
    wheel.add(new THREE.Mesh(geomFrom(bp, bc), ferrisMat));

    // cabins hanging at each rim point, kept upright
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      const holder = new THREE.Group();
      holder.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
      holder.userData.base = a;
      const gond = model(
        box(FCOLS[i % FCOLS.length], 0.9, 0.2, 1.3, 0, -0.55, 0),
        box(FCOLS[i % FCOLS.length], 0.85, 0.7, 1.2, 0, -0.95, 0),
        box('#2a3340', 0.82, 0.35, 1.1, 0, -1.05, 0),
        cone(FCOLS[(i + 1) % FCOLS.length], 0.7, 0.4, 4, 0, -0.35, 0),
      );
      holder.add(gond);
      wheel.add(holder);
      cabins.push(holder);
    }
    g.userData.item = { name: 'ferris', obj: g, act: () => spinFerris() };
    group.add(g);
    ferris = g;
  }

  // ---------------------------------------------------------- fountain
  let fountain, fountainGlow;
  const jetBase = new THREE.Vector3();
  function makeFountain(fx, fz) {
    const g = new THREE.Group();
    g.position.set(fx, 0, fz);
    const basin = mesh(mergeGeometries([
      prep(new THREE.CylinderGeometry(2.2, 2.3, 0.6, 24), C('#9ba1a9')).translate(0, 0.3, 0),
      prep(new THREE.TorusGeometry(2.2, 0.18, 6, 24).rotateX(Math.PI / 2), C('#b4bac1')).translate(0, 0.6, 0),
      prep(new THREE.CylinderGeometry(0.5, 0.7, 1.4, 12), C('#a9afb6')).translate(0, 1.0, 0),
      prep(new THREE.CylinderGeometry(0.9, 0.5, 0.2, 14), C('#b4bac1')).translate(0, 1.7, 0),
    ]), flatMat, true, true);
    // water pool (reads 'water' preset colour) — unlit so it stays bright/tinted
    const pool = prep(new THREE.CylinderGeometry(2.08, 2.08, 0.1, 24), C('#3fa8c6'));
    pool.translate(0, 0.56, 0);
    fountain = new THREE.Mesh(pool, new THREE.MeshLambertMaterial({ color: '#3fa8c6', flatShading: true }));
    fountain.receiveShadow = true;
    // glow ring at the rim (night)
    const glowGeom = prep(new THREE.TorusGeometry(2.2, 0.07, 5, 24).rotateX(Math.PI / 2), C('#8fd8ff'));
    glowGeom.translate(0, 0.72, 0);
    fountainGlow = new THREE.Mesh(glowGeom, streetMat);
    g.add(basin, fountain, fountainGlow);
    g.userData.item = { name: 'fountain', obj: g, act: () => splashFountain() };
    jetBase.set(fx, 1.85, fz);
    group.add(g);
  }

  // ---------------------------------------------------------- particles
  const particles = makeParticles(group, 260);

  // ---------------------------------------------------------- scheduled animations
  const sched = makeScheduler();

  function flashBuilding(i) {
    ctx.touched();
    audio.play('chime', buildings[i].position);
    buildings[i].userData.pulse = 1;         // bounce the tapped tower
    buildings[i].userData.pulseT = 0;
    winFlash = 1;                            // skyline window shimmer
    return 'bldg' + i;
  }
  let winFlash = 0;

  function shakeTree(i) {
    ctx.touched();
    trees[i].userData.shake = 0.5;
    audio.play('rustle', trees[i].position);
    return 'tree' + i;
  }

  function honkCar(i) {
    ctx.touched();
    cars[i].userData.boost = 1.0;
    audio.play('honk', cars[i].position);
    return 'car' + i;
  }

  function cycleTraffic(i) {
    if (i < 0) return '';
    ctx.touched();
    const tl = trafficLights[i];
    tl.userData.phase = (tl.userData.phase + 1) % 3;
    tl.userData.t = 0;
    applyTraffic(tl);
    audio.play('beep', tl.position);
    return 'light' + i;
  }

  function blinkLamps() {
    ctx.touched();
    lampBlink = 1;
    audio.play('flick', null);
    return 'lamp';
  }
  let lampBlink = 0;

  function flickerNeon(i) {
    ctx.touched();
    const s = neonSigns[i];
    s.userData.hue = [s.userData.hue[1], s.userData.hue[0]]; // swap the two hues
    s.userData.jolt = 0.8;
    recolorNeon(s);
    audio.play('flick', s.position);
    return 'neon' + i;
  }
  function recolorNeon(s) {
    const g = s.children[0].geometry, col = g.attributes.color;
    // first 4 bars use hue[0] (border), rest hue[1]
    const h0 = C(s.userData.hue[0]), h1 = C(s.userData.hue[1]);
    for (let v = 0; v < col.count; v++) {
      const barIdx = Math.floor(v / 6); // 6 verts per bar
      const c = barIdx < 4 ? h0 : h1;
      col.setXYZ(v, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  function steamCart() {
    ctx.touched();
    audio.play('flick', cart.position, 0.6);
    sched.play('cart', 1.4, () => {
      const p = cart.userData.steamAt;
      particles.emit(2, p.x, p.y, p.z, { color: ['#f2f2f2', '#d8d8d8', '#c4c4c4'], speed: 0.3, up: 2.2, size: 0.18, life: 1.4, g: -0.6, drag: 0.5, jitter: 0.3 });
    });
    return 'cart';
  }

  function splashFountain() {
    ctx.touched();
    audio.play('splash', jetBase, 0.8, 1.1);
    sched.play('fountain', 1.8, (k) => {
      const s = 1 - smoothstep(0.6, 1, k);
      particles.emit(4, jetBase.x, jetBase.y, jetBase.z, { color: ['#ffffff', '#cfeff8', '#9fe0ef'], speed: 1.2 * s + 0.4, up: 7 * s + 1.5, size: 0.16, life: 1.0, g: 11, drag: 0.1, jitter: 0.5 });
    });
    return 'fountain';
  }

  function spinFerris() {
    ctx.touched();
    ferrisSpeed = 1.9;
    ferrisFlash = 1;
    audio.play('chime', ferris.position, 0.8, 1.3);
    return 'ferris';
  }

  // ---------------------------------------------------------- assemble world
  group.add(makeGround());
  const [road, dashes] = makeRoads();
  group.add(road, dashes);
  group.add(makeSidewalks());
  group.add(makePlaza());
  group.add(makePark());
  makeBuildings();
  makeFountain(0, 2);
  makeFerris(-8, 8);
  makeCart(3.4, 6);
  [[7.2, 7.4], [11.2, 8.2], [8.0, 11.2], [11.6, 11.4]].forEach(([x, z]) => makeTree(x, z));
  [[12.6, 12.6], [12.6, -3], [-3, 12.6], [-12.6, 4.5], [5.5, -12.6], [-12.6, -8]].forEach(([x, z]) => makeLamp(x, z));
  makeTrafficLight(12.4, 13.0, -Math.PI / 2);
  makeTrafficLight(-13.0, -12.4, Math.PI);
  for (let i = 0; i < 4; i++) makeCar(i);

  // shared sun disc cycles the time of day
  sunDisc.userData.item = { name: 'sun', obj: sunDisc, act: cycleTime };

  // ---------------------------------------------------------- tap raycasting
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), wp = new THREE.Vector3();
  const items = [
    ...buildings.map((b) => b.userData.item),
    ferris.userData.item,
    ...trees.map((t) => t.userData.item),
    ...cars.map((c) => c.userData.item),
    ...lamps.map((l) => l.userData.item),
    ...trafficLights.map((t) => t.userData.item),
    ...neonSigns.map((n) => n.userData.item),
    cart.userData.item,
    group.children.find((c) => c.userData.item && c.userData.item.name === 'fountain')?.userData.item,
    sunDisc.userData.item,
  ].filter(Boolean);
  const ground = group.children[0];
  const targets = [ground, ...items.map((i) => i.obj)];

  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    ndc.set((px / w) * 2 - 1, 1 - (py / h) * 2);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(targets, true).find((q) => q.object.visible);
    let item = null;
    for (let o = hit && hit.object; o && !item; o = o.parent) item = o.userData.item;
    if (!item) {
      // nearest small thing within a fingertip
      let best = 46;
      for (const it of items) {
        if (it.name.startsWith('bldg') || it.name === 'ferris' || it.name === 'sun') continue;
        it.obj.getWorldPosition(wp); wp.y += 1.0;
        wp.project(camera);
        if (wp.z >= 1) continue;
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py);
        if (d < best) { best = d; item = it; }
      }
    }
    if (item) return item.act() || item.name;
    if (hit && hit.object === ground) {
      particles.emit(8, hit.point.x, 0.2, hit.point.z, { color: ['#9a9a9a', '#b0b0b0', '#808080'], speed: 1.0, up: 1.5, size: 0.08, life: 0.5, g: 6, jitter: 0.3 });
      audio.play('plip', hit.point, 0.4);
      return 'street';
    }
    return '';
  }

  // ---------------------------------------------------------- per-frame
  const carFwd = new THREE.Vector3();
  function update(dt, t) {
    sched.update(dt);
    particles.step(dt);

    // ferris wheel
    ferrisSpeed = lerp(ferrisSpeed, ferrisSpin, 1 - Math.exp(-dt * 0.8));
    wheel.rotation.z += ferrisSpeed * dt;
    for (const cab of cabins) cab.rotation.z = -wheel.rotation.z; // keep gondolas upright

    // cars
    for (const c of cars) {
      const u = c.userData;
      u.boost = Math.max(0, u.boost - dt * 0.8);
      u.d += (u.speed + u.boost * 6) * dt;
      const p = ringPoint(u.d, u.lane);
      c.position.set(p.x, 0, p.z);
      c.rotation.y = Math.atan2(-p.hz, p.hx);
    }

    // traffic lights
    for (const tl of trafficLights) {
      tl.userData.t += dt;
      const ph = TL_PHASES[tl.userData.phase];
      if (tl.userData.t >= TL_DUR[ph]) { tl.userData.t = 0; tl.userData.phase = (tl.userData.phase + 1) % 3; }
      applyTraffic(tl);
    }

    // trees sway + shake
    for (const tr of trees) {
      tr.userData.shake *= Math.exp(-3.2 * dt);
      const f = tr.userData.foliage;
      f.rotation.z = Math.sin(t * 1.3 + tr.position.x) * 0.03 + Math.sin(t * 26) * tr.userData.shake;
      f.rotation.x = Math.cos(t * 1.0 + tr.position.z) * 0.025;
    }

    // building bounce
    for (const b of buildings) {
      if (b.userData.pulse > 0) {
        b.userData.pulseT += dt;
        const k = b.userData.pulseT / 0.5;
        if (k >= 1) { b.userData.pulse = 0; b.scale.set(1, 1, 1); }
        else { const s = 1 + Math.sin(k * Math.PI) * 0.04; b.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s)); }
      }
    }

    // idle fountain dribble
    if (ctx.preset() !== 'day' || Math.random() < 0.5) {
      if (Math.random() < 0.6) particles.emit(1, jetBase.x, jetBase.y, jetBase.z, { color: ['#cfeff8', '#9fe0ef'], speed: 0.3, up: 2.4, size: 0.1, life: 0.8, g: 11, jitter: 0.2 });
    }

    // ---- flash overrides (applied after onLighting set the base this frame)
    if (lastCur) {
      if (winFlash > 0) { winFlash = Math.max(0, winFlash - dt * 1.6); winMat.color.copy(lastCur.colors.win).lerp(C('#fff7df'), winFlash * 0.85); }
      if (ferrisFlash > 0) {
        ferrisFlash = Math.max(0, ferrisFlash - dt * 0.5);
        const fl = 0.55 + 0.45 * Math.sin(t * 22);
        ferrisMat.color.copy(lastCur.colors.lamp).lerp(C('#ffffff'), ferrisFlash * fl);
      }
      if (lampBlink > 0) {
        lampBlink = Math.max(0, lampBlink - dt * 1.4);
        const fl = Math.abs(Math.sin(t * 30));
        streetMat.color.copy(lastCur.colors.lamp).multiplyScalar(0.3 + 0.7 * fl);
      }
    }

    // neon flicker: signs share one material, so drive a single global brightness. Always a
    // little alive by day, blazing at night; an occasional dropout for the flicker; jolt on tap.
    const nightAmt = lastCur ? clamp01(lastCur.colors.lamp.r) : 0;
    let jolt = 0;
    for (const s of neonSigns) { s.userData.jolt = Math.max(0, s.userData.jolt - dt * 2); jolt = Math.max(jolt, s.userData.jolt); }
    const base = 0.3 + 0.7 * nightAmt;
    const dropout = Math.random() < 0.05 ? 0.45 : 1.0;
    neonMat.color.setScalar(clamp01(base * dropout + jolt * 0.4));
  }

  return {
    group,
    presets: PRESETS,
    camera: { pos: [23, 12.5, 23], target: [0, 3.5, 0], minDistance: 12, maxDistance: 62, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 55, far: 420, color: 'horizon' },
    sounds: {
      honk: [0.45, 0.6, 0.08, (s) => {
        s.tone({ dur: 0.36, type: 'square', f: [[0, 330], [0.02, 392], [0.34, 372]], low: 1500, vol: 0.5 });
        s.tone({ dur: 0.36, type: 'square', f: [[0, 247], [0.02, 294]], low: 1200, vol: 0.3 });
      }],
      beep: [0.2, 0.45, 0.04, (s) => s.tone({ dur: 0.15, type: 'square', f: 680, low: 2200, vol: 0.5 })],
      flick: [0.3, 0.4, 0.1, (s) => {
        s.noise({ dur: 0.1, type: 'highpass', f: 3200, vol: 0.5, attack: 0.001 });
        s.tone({ dur: 0.12, f: [[0, 920], [0.1, 420]], vol: 0.3 });
      }],
      cityhum: [11, 0.12, 0, (s) => {
        s.noise({ dur: 11, type: 'lowpass', f: 150, vol: 0.6, env: [[0, 1], [11, 1]] });
        [[0.5, 4], [5, 4.6]].forEach(([at, d]) => s.noise({ at, dur: d, type: 'bandpass', f: [[0, 500], [d * 0.5, 950], [d, 520]], q: 0.6, vol: 0.4, env: [[d * 0.4, 1], [d * 0.6, 0.65], [d, 0]] }));
      }],
    },
    loopNames: ['cityhum'],
    joins: [
      'ferris', 'fountain', 'cart', 'sun', 'street', 'lamp',
      ...buildings.map((_, i) => 'bldg' + i),
      ...trees.map((_, i) => 'tree' + i),
      ...cars.map((_, i) => 'car' + i),
      ...trafficLights.map((_, i) => 'light' + i),
      ...neonSigns.map((_, i) => 'neon' + i),
    ],

    onLighting(cur) {
      lastCur = cur;
      winMat.color.copy(cur.colors.win);
      carMat.color.copy(cur.colors.lamp);
      streetMat.color.copy(cur.colors.lamp);
      ferrisMat.color.copy(cur.colors.lamp);
      fountain.material.color.copy(cur.colors.water);
    },
    onTime(name) { audio.setBeds(name === 'night' ? ['cityhum', 'crickets'] : ['cityhum']); },
    busy: () => sched.busy(),
    reset() { ferrisSpeed = ferrisSpin; ferrisFlash = 0; },
    tap,
    update,
    dispose() { disposeObject(group); },
  };
}
