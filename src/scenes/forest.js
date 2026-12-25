// Autumn forest / meadow with a pond, as a scene module. Rolling golden hills, a reflecting
// pond, deciduous trees in autumn colour plus a couple of evergreens, always-on falling
// leaves, fireflies at night and a campfire you can light. Built entirely from three.js
// geometry, flat-shaded and low-poly, to the SCENE_API contract. Creates no shared-file edits.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh,
  flatMat, flatMat2, mergeGeometries, makeParticles, makeScheduler,
  disposeObject, faceCamera, pop, hold, clamp01, TAU, TINY,
} from '../kit.js';

// 'water' tints the pond; 'fireGlow' drives the campfire ember glow (bright at night) — both
// read back in onLighting(). All standard keys set for all three times so every value cross-fades.
const PRESETS = {
  day: { top: '#3f86c9', horizon: '#cfe6d2', el: 56, az: 40, sun: '#fff3d6', sunI: 2.5, disc: '#fff6d0',
    hemiSky: '#dcecd6', hemiGround: '#b79a53', hemiI: 1.15, water: '#3f7f86', stars: 0, glow: 0.35, fireGlow: 0.12 },
  sunset: { top: '#36306e', horizon: '#ff9b4d', el: 11, discEl: 4, az: -118, sun: '#ffb06a', sunI: 2.5, disc: '#ffcf72',
    hemiSky: '#ffc59a', hemiGround: '#5a3f2c', hemiI: 1.3, water: '#5f7d88', stars: 0.18, glow: 1.0, fireGlow: 0.55 },
  night: { top: '#04091e', horizon: '#10243a', el: 34, discEl: 9, az: -150, sun: '#9fb8ff', sunI: 0.95, disc: '#e6ecff',
    hemiSky: '#2f3e68', hemiGround: '#14201e', hemiI: 1.15, water: '#123244', stars: 1, glow: 0.14, fireGlow: 1.35 },
};

const POND = { x: 7, z: 5.5, r: 4.2 };
const WATER_Y = -0.2;

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(31);
  const jit = (color, amt = 0.05) => jitter(color, amt, rand);
  const sched = makeScheduler();
  const parts = makeParticles(group, 340);

  // ---------------------------------------------------------- terrain + pond
  function hills(x, z) {
    return 1.25 * (vnoise(x * 0.10 + 11, z * 0.10 + 4) - 0.5)
         + 0.70 * (vnoise(x * 0.26 + 2, z * 0.26 + 7) - 0.5)
         + 0.30 * (vnoise(x * 0.62, z * 0.62) - 0.5);
  }
  function heightAt(x, z) {
    let h = 0.65 + hills(x, z);
    const d = Math.hypot(x - POND.x, z - POND.z);
    const bowl = smoothstep(POND.r + 2.6, 0, d);     // 1 toward the pond centre
    h = lerp(h, -1.45, 0.92 * bowl);
    const r = Math.hypot(x, z);
    h = lerp(h, -0.2, smoothstep(18, 27, r));         // sink the rim so the far meadow takes over
    return h;
  }
  // A big, coarse meadow that rolls out to the fog so the fine plane's edge is never seen.
  function farHeight(x, z) {
    const r = Math.hypot(x, z);
    const roll = vnoise(x * 0.045 + 50, z * 0.045 + 20) - 0.5;
    let h = -0.28 + smoothstep(28, 90, r) * (0.3 + roll * 1.2);
    h += smoothstep(80, 240, r) * (2.0 + (vnoise(x * 0.016, z * 0.016) - 0.5) * 4.0);
    return h;
  }
  const COL = {
    grass: C('#6f8a39'), gold: C('#c7a12e'), olive: C('#869138'), dry: C('#b98c33'),
    dirt: C('#8a6a42'), bed: C('#5c4428'), moss: C('#4f6b2f'),
  };
  function makeGround() {
    const g = new THREE.PlaneGeometry(56, 56, 72, 72);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
    const ng = prep(g);
    paint(ng, (c) => {
      const h = c.y, d = Math.hypot(c.x - POND.x, c.z - POND.z);
      let col;
      if (d < POND.r + 2.5 && h < WATER_Y + 0.2) col = COL.bed.clone().lerp(C('#4a371f'), smoothstep(WATER_Y + 0.15, -1.3, h));
      else {
        const n = vnoise(c.x * 0.33 + 5, c.z * 0.33);
        col = COL.grass.clone().lerp(COL.gold, smoothstep(0.34, 0.74, n));
        if (n < 0.28) col = COL.olive;
        if (h > 1.9 && n > 0.62) col = COL.dry;
        if (vnoise(c.x * 0.8 + 20, c.z * 0.8) > 0.74) col = COL.moss;
      }
      if (d < POND.r + 1.2 && h < WATER_Y + 0.7) col = col.clone().lerp(COL.dirt, 0.55); // muddy shore
      return jit(col, 0.05);
    });
    ng.computeVertexNormals();
    return mesh(ng, flatMat, false, true);
  }

  function makeWater() {
    const W = 2 * (POND.r + 2.0);
    const g = new THREE.PlaneGeometry(W, W, 22, 22);
    g.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshLambertMaterial({ color: PRESETS.day.water, flatShading: true, transparent: true, opacity: 0.86 });
    const m = new THREE.Mesh(g, mat);
    m.position.set(POND.x, WATER_Y, POND.z);
    m.receiveShadow = false;
    m.userData.base = g.attributes.position.array.slice();
    return m;
  }
  function rippleWater(t) {
    const p = water.geometry.attributes.position, b = water.userData.base;
    for (let i = 0; i < p.count; i++) {
      const x = b[i * 3], z = b[i * 3 + 2];
      const y = 0.035 * Math.sin(x * 0.9 + t * 1.3) + 0.028 * Math.sin(z * 1.1 - t * 1.7 + 1.2)
              + 0.018 * Math.sin((x + z) * 0.7 + t * 2.4);
      p.setY(i, y);
    }
    p.needsUpdate = true;
  }

  function makeFarGround() {
    const g = new THREE.PlaneGeometry(760, 760, 56, 56);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, farHeight(p.getX(i), p.getZ(i)));
    const ng = prep(g);
    paint(ng, (c) => {
      const n = vnoise(c.x * 0.05 + 3, c.z * 0.05);
      let col = COL.grass.clone().lerp(COL.gold, smoothstep(0.35, 0.72, n));
      if (n < 0.3) col = COL.olive;
      return jit(col, 0.04);
    });
    ng.computeVertexNormals();
    return mesh(ng, flatMat, false, false);
  }

  const farGround = makeFarGround();
  group.add(farGround);
  const ground = makeGround();
  group.add(ground);
  const water = makeWater();
  group.add(water);

  const place = (obj, x, z, yOff = 0) => { obj.position.set(x, heightAt(x, z) + yOff, z); group.add(obj); return obj; };

  // ---------------------------------------------------------- trees
  function makeTree(h, pal) {
    const grp = new THREE.Group();
    const trunkCol = C('#6e4a2b'), segs = [], N = 4;
    for (let i = 0; i < N; i++) {
      const r0 = lerp(0.3, 0.12, i / N), r1 = lerp(0.3, 0.12, (i + 1) / N);
      const seg = prep(new THREE.CylinderGeometry(r1, r0, h / N * 1.06, 6), jit(trunkCol, 0.06));
      seg.translate((rand() - 0.5) * 0.08 * i, h / N * (i + 0.5), (rand() - 0.5) * 0.08 * i);
      segs.push(seg);
    }
    grp.add(mesh(mergeGeometries(segs)));
    const canopy = new THREE.Group();
    canopy.position.y = h + 0.1;
    const blobs = [], n = 5;
    for (let i = 0; i < n; i++) {
      const col = C(pal[Math.floor(rand() * pal.length)]);
      const b = prep(new THREE.IcosahedronGeometry(1, 1), jit(col, 0.08));
      const s = 0.85 + rand() * 0.7;
      b.scale(s, s * 0.92, s);
      b.translate((rand() - 0.5) * 1.5, (rand() - 0.35) * 1.1, (rand() - 0.5) * 1.5);
      blobs.push(b);
    }
    canopy.add(mesh(mergeGeometries(blobs), flatMat));
    grp.add(canopy);
    grp.userData = { canopy, phase: rand() * 6, shake: 0, h };
    return grp;
  }
  function makePine(h) {
    const grp = new THREE.Group();
    const trunk = prep(new THREE.CylinderGeometry(0.12, 0.22, h * 0.5, 6), C('#5c3f26'));
    trunk.translate(0, h * 0.25, 0);
    grp.add(mesh(trunk));
    const canopy = new THREE.Group(), tiers = 4, cones = [];
    for (let i = 0; i < tiers; i++) {
      const f = i / tiers, r = lerp(1.5, 0.45, f), ch = lerp(1.5, 0.85, f);
      const c = prep(new THREE.ConeGeometry(r, ch, 8), jit(C(i % 2 ? '#2f5a2f' : '#386c37'), 0.06));
      c.translate(0, h * 0.45 + f * h * 0.5 + ch * 0.12, 0);
      cones.push(c);
    }
    canopy.add(mesh(mergeGeometries(cones)));
    grp.add(canopy);
    grp.userData = { canopy, phase: rand() * 6, shake: 0, h };
    return grp;
  }

  const PALS = [
    ['#c0431f', '#d4591f', '#e07a25'],                   // crimson
    ['#e8b23a', '#d99320', '#c7a12e', '#eac24a'],        // gold
    ['#c0431f', '#e8b23a', '#6f8a39', '#d97d20'],        // mixed turning
    ['#6f8a39', '#8a9336', '#c7a12e', '#d97d20'],        // green-into-gold
    ['#d4591f', '#e8b23a', '#b5602a'],                   // amber
  ];
  const trees = [];
  const DECID = [[-8, -1, 5.2], [-5, 5, 4.6], [-2, -7, 5.6], [4, -6, 5.0], [9, -5, 5.4]];
  DECID.forEach(([x, z, h], i) => {
    const t = makeTree(h, PALS[i]);
    t.rotation.y = rand() * TAU;
    place(t, x, z, -0.05);
    t.userData.name = 'tree' + i;
    trees.push(t);
  });
  const PINE = [[-10, 2, 6.2], [12, 2, 5.6]];
  PINE.forEach(([x, z, h], i) => {
    const t = makePine(h);
    place(t, x, z, -0.05);
    t.userData.name = 'pine' + i;
    trees.push(t);
  });

  // ---------------------------------------------------------- campfire (HERO)
  const emberMat = new THREE.MeshLambertMaterial({ color: '#2a0f06', emissive: C('#ff5a12'), emissiveIntensity: 0.3, flatShading: true });
  const flameOut = new THREE.MeshLambertMaterial({ color: '#ff6a18', emissive: C('#ff6a18'), emissiveIntensity: 1, flatShading: true, transparent: true, opacity: 0.92 });
  const flameIn = new THREE.MeshLambertMaterial({ color: '#ffd24a', emissive: C('#ffd24a'), emissiveIntensity: 1, flatShading: true, transparent: true, opacity: 0.95 });
  const fire = new THREE.Group();
  {
    const ringStones = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU, s = prep(new THREE.IcosahedronGeometry(0.26, 0), jit(C('#8c8a85'), 0.12));
      s.scale(1, 0.7, 1); s.translate(Math.cos(a) * 0.95, 0.12, Math.sin(a) * 0.95);
      ringStones.push(s);
    }
    fire.add(mesh(mergeGeometries(ringStones)));
    const logs = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + 0.4;
      const l = prep(new THREE.CylinderGeometry(0.1, 0.13, 1.5, 6), jit(C('#5a3f28'), 0.08));
      l.rotateZ(0.95); l.rotateY(a); l.translate(Math.cos(a) * 0.28, 0.42, Math.sin(a) * 0.28);
      logs.push(l);
    }
    fire.add(mesh(mergeGeometries(logs)));
    const coals = prep(new THREE.IcosahedronGeometry(0.42, 0), null);
    coals.scale(1, 0.32, 1); coals.translate(0, 0.12, 0);
    fire.add(new THREE.Mesh(coals, emberMat));
  }
  const flames = new THREE.Group();
  flames.position.y = 0.25;
  const fOuter = new THREE.Mesh(prep(new THREE.ConeGeometry(0.5, 1.5, 7)), flameOut);
  fOuter.position.y = 0.75;
  const fInner = new THREE.Mesh(prep(new THREE.ConeGeometry(0.28, 1.0, 6)), flameIn);
  fInner.position.y = 0.55;
  flames.add(fOuter, fInner);
  flames.visible = false;
  fire.add(flames);
  const fireLight = new THREE.PointLight('#ff8a3a', 0, 15, 2);
  fireLight.position.y = 1.2;
  fire.add(fireLight);
  place(fire, 0, -2.2, 0.05);
  fire.userData = { lit: false, emberBase: 0 };

  // ---------------------------------------------------------- mushrooms, bushes, log, rock, deer, frog, bird
  function makeMushroomCluster() {
    const grp = new THREE.Group();
    const caps = ['#c23a2b', '#d4452f', '#b85a1f', '#c98a2a'];
    const n = 3 + Math.floor(rand() * 2);
    for (let i = 0; i < n; i++) {
      const sh = 0.5 + rand() * 0.8, dx = (rand() - 0.5) * 1.0, dz = (rand() - 0.5) * 1.0;
      const stem = prep(new THREE.CylinderGeometry(0.07 * sh, 0.1 * sh, 0.5 * sh, 6), C('#efe6cf'));
      stem.translate(dx, 0.25 * sh, dz);
      const cap = prep(new THREE.SphereGeometry(0.26 * sh, 8, 5, 0, TAU, 0, Math.PI / 2), jit(C(caps[Math.floor(rand() * caps.length)]), 0.06));
      cap.scale(1, 0.7, 1); cap.translate(dx, 0.5 * sh, dz);
      grp.add(mesh(mergeGeometries([stem, cap]), flatMat2));
    }
    return grp;
  }
  function makeBush() {
    const grp = new THREE.Group(), blobs = [];
    for (let i = 0; i < 4; i++) {
      const b = prep(new THREE.IcosahedronGeometry(1, 1), jit(C('#3f5f2c'), 0.08));
      const s = 0.55 + rand() * 0.4;
      b.scale(s, s * 0.85, s); b.translate((rand() - 0.5) * 1.1, 0.4 + rand() * 0.3, (rand() - 0.5) * 1.1);
      blobs.push(b);
    }
    grp.add(mesh(mergeGeometries(blobs), flatMat));
    const berries = [];
    for (let i = 0; i < 10; i++) {
      const b = prep(new THREE.IcosahedronGeometry(0.07, 0), C('#c6283a'));
      b.translate((rand() - 0.5) * 1.5, 0.35 + rand() * 0.6, (rand() - 0.5) * 1.5);
      berries.push(b);
    }
    grp.add(mesh(mergeGeometries(berries)));
    return grp;
  }
  function makeLog() {
    const grp = new THREE.Group();
    const body = prep(new THREE.CylinderGeometry(0.4, 0.42, 2.4, 9), jit(C('#6b4a2c'), 0.05));
    body.rotateZ(Math.PI / 2); body.translate(0, 0.4, 0);
    grp.add(mesh(body));
    for (const sx of [-1, 1]) {
      const ring = prep(new THREE.CylinderGeometry(0.4, 0.4, 0.02, 9), C('#c7a06a'));
      ring.rotateZ(Math.PI / 2); ring.translate(sx * 1.2, 0.4, 0);
      grp.add(mesh(ring));
    }
    const moss = prep(new THREE.IcosahedronGeometry(0.42, 1), jit(C('#4f6b2f'), 0.1));
    moss.scale(0.9, 0.3, 0.5); moss.translate(0.2, 0.68, 0.1);
    grp.add(mesh(moss));
    return grp;
  }
  function makeRock() {
    const g = new THREE.IcosahedronGeometry(0.9, 0), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.75 + 0.5 * vnoise(x * 7, z * 7 + y * 3);
      p.setXYZ(i, x * k, y * k * 0.78, z * k);
    }
    const ng = prep(g); ng.computeVertexNormals();
    paint(ng, () => jit(C('#8f8d86'), 0.12));
    return mesh(ng, flatMat, true, true);
  }

  const mushrooms = [];
  [[-4, -3], [2, 3.5]].forEach(([x, z], i) => {
    const m = makeMushroomCluster();
    place(m, x, z, 0);
    m.userData.name = 'mushrooms' + i;
    mushrooms.push(m);
  });
  const bushes = [];
  [[-6, -4.5], [5, -8]].forEach(([x, z], i) => {
    const b = makeBush();
    place(b, x, z, 0);
    b.userData.name = 'bush' + i;
    bushes.push(b);
  });
  const log = place(makeLog(), 1, -5, 0);
  log.rotation.y = 0.6;
  log.userData.name = 'log';
  const rock = place(makeRock(), -2, 4, 0.2);
  rock.rotation.y = rand() * TAU;
  rock.userData.name = 'rock';

  // deer
  function makeDeer() {
    const grp = new THREE.Group(), tan = C('#9b6a3c'), tan2 = C('#8a5c33'), white = C('#efe3d0');
    const body = prep(new THREE.IcosahedronGeometry(1, 1), jit(tan, 0.04)); body.scale(0.95, 0.55, 0.5); body.translate(0, 1.1, 0);
    const neck = prep(new THREE.CylinderGeometry(0.2, 0.3, 0.9, 7), tan); neck.rotateZ(-0.7); neck.translate(0.75, 1.5, 0);
    const head = prep(new THREE.IcosahedronGeometry(0.32, 0), tan); head.scale(1.2, 0.85, 0.8); head.translate(1.25, 1.85, 0);
    const snout = prep(new THREE.CylinderGeometry(0.1, 0.16, 0.35, 6), tan2); snout.rotateZ(-1.9); snout.translate(1.55, 1.78, 0);
    const tail = prep(new THREE.IcosahedronGeometry(0.14, 0), white); tail.translate(-0.95, 1.2, 0);
    const parts = [body, neck, head, snout, tail];
    for (const sx of [-1, 1]) {
      const ear = prep(new THREE.ConeGeometry(0.1, 0.3, 5), tan2); ear.rotateX(sx * 0.5); ear.translate(1.15, 2.1, sx * 0.18); parts.push(ear);
      for (const [ax, suf] of [[0.1, ''], [-0.25, '2']]) {
        const antler = prep(new THREE.CylinderGeometry(0.02, 0.04, 0.5, 4), C('#caa877'));
        antler.rotateZ(sx * 0.3); antler.rotateX(sx * 0.3); antler.translate(1.2 + ax, 2.35, sx * 0.12);
        parts.push(antler);
      }
    }
    grp.add(mesh(mergeGeometries(parts), flatMat));
    const legs = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Group(); leg.position.set(sx * 0.5, 1.0, sz * 0.32);
      const g = prep(new THREE.CylinderGeometry(0.08, 0.06, 1.0, 5), tan2); g.translate(0, -0.5, 0);
      leg.add(mesh(g)); grp.add(leg); legs.push(leg);
    }
    grp.scale.setScalar(0.85);
    grp.userData = { legs };
    return grp;
  }
  const deer = makeDeer();
  const deerHome = new THREE.Vector3(-10, 0, 6);
  deerHome.y = heightAt(deerHome.x, deerHome.z);
  deer.position.copy(deerHome);
  deer.rotation.y = -0.4;
  deer.userData.name = 'deer';
  group.add(deer);

  // frog on the shore
  function makeFrog() {
    const grp = new THREE.Group(), gr = C('#4f9d3f'), gr2 = C('#3f8030');
    const body = prep(new THREE.IcosahedronGeometry(0.3, 1), jit(gr, 0.05)); body.scale(1, 0.7, 1.1); body.translate(0, 0.2, 0);
    const parts = [body];
    for (const sx of [-1, 1]) {
      const eye = prep(new THREE.IcosahedronGeometry(0.1, 0), gr); eye.translate(sx * 0.12, 0.38, 0.18); parts.push(eye);
      const pup = prep(new THREE.IcosahedronGeometry(0.05, 0), C('#111111')); pup.translate(sx * 0.12, 0.4, 0.25); parts.push(pup);
      const leg = prep(new THREE.CylinderGeometry(0.05, 0.05, 0.35, 5), gr2); leg.rotateX(0.9); leg.translate(sx * 0.22, 0.1, -0.1); parts.push(leg);
    }
    grp.add(mesh(mergeGeometries(parts), flatMat2));
    return grp;
  }
  const frog = makeFrog();
  const frogHome = new THREE.Vector3(POND.x - POND.r - 0.2, 0, POND.z - 1.2);
  frogHome.y = heightAt(frogHome.x, frogHome.z) + 0.05;
  frog.position.copy(frogHome);
  group.add(frog);

  // a bird that bursts from a bush
  function makeBird() {
    const grp = new THREE.Group(), body = prep(new THREE.IcosahedronGeometry(0.16, 0), C('#c85a2a'));
    body.scale(1.3, 1, 1); const head = prep(new THREE.IcosahedronGeometry(0.1, 0), C('#d46a30')); head.translate(0.18, 0.08, 0);
    const beak = prep(new THREE.ConeGeometry(0.04, 0.12, 4), C('#e8b23a')); beak.rotateZ(-Math.PI / 2); beak.translate(0.32, 0.08, 0);
    grp.add(mesh(mergeGeometries([body, head, beak]), flatMat));
    const wings = [-1, 1].map((sz) => {
      const w = new THREE.Group();
      const g = prep(new THREE.ConeGeometry(0.1, 0.5, 4), C('#a84a22')); g.scale(1, 1, 0.3); g.rotateX(sz * Math.PI / 2); g.translate(0, 0, sz * 0.25);
      w.add(mesh(g)); grp.add(w); return w;
    });
    grp.userData = { wings }; grp.visible = false;
    return grp;
  }
  const bird = makeBird();
  group.add(bird);

  // ---------------------------------------------------------- particle helpers
  const LEAF_COLS = ['#c0431f', '#d97d20', '#e8b23a', '#b5602a', '#8a6a2a'];
  const now = { t: 0 };
  const leafBurst = (x, y, z, n = 12) => parts.emit(n, x, y, z,
    { color: LEAF_COLS, speed: 1.2, up: 0.4, size: 0.14, life: 2.6, g: 1.2, drag: 0.8, jitter: 1.4 });
  const dust = (x, z, n = 10, big = 1) => parts.emit(n, x, heightAt(x, z) + 0.1, z,
    { color: ['#8a6a42', '#a9875a', '#6f5a38'], speed: 1.4 * big, up: 2.2 * big, size: 0.1 * big, life: 0.6 });
  const spores = (x, y, z) => parts.emit(14, x, y, z,
    { color: ['#e8e0c0', '#d8cfa8', '#fff4d0'], speed: 0.6, up: 1.2, size: 0.09, life: 1.6, g: 0.6, drag: 1, jitter: 0.5 });
  const splash = (x, z, n = 12) => { parts.emit(n, x, WATER_Y + 0.1, z, { color: ['#ffffff', '#cfeff5', '#8fd6e2'], speed: 1.6, up: 3.5, size: 0.11, life: 0.8 }); audio.play('plip', { x, z }); };

  // ---------------------------------------------------------- interactions
  function rustle(t) {
    t.userData.shake = 0.18;
    const wp = new THREE.Vector3(); t.userData.canopy.getWorldPosition(wp);
    audio.play('rustle', wp);
    leafBurst(wp.x, wp.y, wp.z, 16);
  }
  function tapMushrooms(m) {
    const key = m.userData.name;
    if (sched.has(key)) return;
    const wp = new THREE.Vector3(); m.getWorldPosition(wp);
    spores(wp.x, wp.y + 0.5, wp.z);
    audio.play('spores', wp);
    sched.play(key, 0.9, (k) => { const s = 1 + 0.25 * pop(k) * (1 - k); m.scale.setScalar(s); }, () => m.scale.setScalar(1));
  }
  function tapBush(b) {
    if (sched.has('bird')) { const wp = new THREE.Vector3(); b.getWorldPosition(wp); leafBurst(wp.x, wp.y + 0.5, wp.z, 6); return; }
    const wp = new THREE.Vector3(); b.getWorldPosition(wp);
    audio.play('tweet', wp);
    b.userData.shake = 0.14;
    bird.visible = true;
    bird.position.set(wp.x, wp.y + 0.6, wp.z);
    const yaw = faceCamera(camera, wp.x, wp.z) + Math.PI, dx = Math.sin(yaw), dz = Math.cos(yaw);
    sched.play('bird', 3.2, (k, tt) => {
      const d = k * 16;
      bird.position.set(wp.x + dx * d, wp.y + 0.6 + k * 7 + Math.sin(tt * 3) * 0.3, wp.z + dz * d);
      bird.rotation.set(0, Math.atan2(dx, dz) + Math.PI / 2, Math.sin(tt * 18) * 0.3, 'YXZ');
      bird.userData.wings.forEach((w, i) => { w.rotation.x = Math.sin(tt * 26 + i * Math.PI) * 0.9; });
      bird.scale.setScalar(Math.max(1 - smoothstep(0.75, 1, k), TINY));
    }, () => { bird.visible = false; bird.scale.setScalar(1); });
  }
  function tapLog() {
    if (sched.has('log')) return;
    const p = log.position;
    audio.play('knock', p);
    parts.emit(8, p.x, p.y + 0.6, p.z, { color: ['#ffb0e0', '#ffd24a', '#8fd6ff'], speed: 1.4, up: 2.2, size: 0.1, life: 1.8, g: 0.3, drag: 0.6, jitter: 1.2 });
    sched.play('log', 0.7, (k) => { log.rotation.z = Math.sin(k * TAU * 2) * 0.08 * (1 - k); }, () => { log.rotation.z = 0; });
  }
  function tapRock() {
    if (sched.has('rock')) return;
    const p = rock.position;
    audio.play('knock', p, 1, 0.7);
    dust(p.x, p.z, 10);
    sched.play('rock', 0.6, (k) => { rock.rotation.x = Math.sin(k * TAU * 2.5) * 0.06 * (1 - k); }, () => { rock.rotation.x = 0; });
  }
  function toggleFire() {
    fire.userData.lit = !fire.userData.lit;
    flames.visible = fire.userData.lit;
    const p = fire.position;
    if (fire.userData.lit) {
      audio.play('crackle', p);
      parts.emit(16, p.x, p.y + 0.3, p.z, { color: ['#ff8a2b', '#ffd24a', '#ff5a1f'], speed: 2.2, up: 4, size: 0.12, life: 0.7 });
    } else {
      parts.emit(20, p.x, p.y + 0.6, p.z, { color: ['#6a6a6a', '#808080', '#9a9a9a'], speed: 1.4, up: 2.8, size: 0.16, life: 1.4, g: -0.6, drag: 0.8 });
      audio.play('spores', p, 0.6, 0.6);
    }
  }
  function frogLeap() {
    if (sched.has('frog')) { splash(POND.x - 1.5, POND.z, 8); return; }
    audio.play('ribbit', frogHome);
    const tx = (frogHome.x + POND.x) / 2, tz = (frogHome.z + POND.z) / 2;
    let plopped = false;
    sched.play('frog', 1.5, (k) => {
      const out = Math.sin(k * Math.PI);
      const x = lerp(frogHome.x, tx, out), z = lerp(frogHome.z, tz, out);
      const y = lerp(frogHome.y, WATER_Y + 0.05, out) + Math.sin(k * Math.PI) * 1.3;
      frog.position.set(x, y, z);
      frog.rotation.x = -Math.cos(k * Math.PI) * 0.5;
      if (k > 0.5 && !plopped) { plopped = true; splash(x, z, 14); }
    }, () => { frog.position.copy(frogHome); frog.rotation.x = 0; });
  }
  function boundDeer() {
    if (sched.has('deer')) return;
    audio.play('hoof', deer.position);
    const baseYaw = Math.atan2(16, -5);
    sched.play('deer', 4.0, (k, tt) => {
      const travel = Math.sin(k * Math.PI);
      const x = deerHome.x + travel * 16, z = deerHome.z + travel * -5;
      const hop = Math.abs(Math.sin(k * Math.PI * 7)) * 0.7 * Math.sin(k * Math.PI);
      deer.position.set(x, heightAt(x, z) + hop, z);
      deer.rotation.y = k < 0.5 ? baseYaw : baseYaw + Math.PI;
      deer.rotation.z = -hop * 0.2;
      deer.userData.legs.forEach((l, i) => { l.rotation.x = Math.sin(tt * 16 + i * Math.PI) * 0.6; });
      if (hop > 0.5 && Math.random() < 0.3) dust(x, z, 2, 0.6);
    }, () => { deer.position.copy(deerHome); deer.rotation.set(0, -0.4, 0); deer.userData.legs.forEach((l) => (l.rotation.x = 0)); });
  }

  // ---------------------------------------------------------- tap raycasting
  const tapItems = [];
  const addItem = (name, obj, act) => { obj.userData.item = { name, act, obj }; tapItems.push(obj.userData.item); };
  trees.forEach((t) => addItem(t.userData.name, t, () => rustle(t)));
  mushrooms.forEach((m) => addItem(m.userData.name, m, () => tapMushrooms(m)));
  bushes.forEach((b) => addItem(b.userData.name, b, () => tapBush(b)));
  addItem('log', log, tapLog);
  addItem('rock', rock, tapRock);
  addItem('campfire', fire, toggleFire);
  addItem('deer', deer, boundDeer);
  addItem('pond', water, frogLeap);
  addItem('pond', frog, frogLeap);
  addItem('sun', sunDisc, cycleTime);

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), wp = new THREE.Vector3();
  const targets = [ground, ...tapItems.map((i) => i.obj)];
  function exact(px, py) {
    ray.setFromCamera(ndc.set((px / window.innerWidth) * 2 - 1, 1 - (py / window.innerHeight) * 2), camera);
    const hit = ray.intersectObjects(targets, true).find((q) => q.object.visible);
    let item = null;
    for (let o = hit && hit.object; o && !item; o = o.parent) item = o.userData.item;
    return { hit, item };
  }
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    let { hit, item } = exact(px, py);
    if (!item) {
      let best = 44;
      for (const it of tapItems) {
        it.obj.getWorldPosition(wp);
        if (it.name === 'campfire') wp.y += 0.8;
        else if (it.name.startsWith('tree') || it.name.startsWith('pine')) wp.y += 2.2;
        const away = wp.distanceTo(camera.position);
        if (hit && it.name !== 'sun' && hit.distance < away - 3) continue;
        wp.project(camera);
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py);
        if (wp.z < 1 && d < best) { best = d; item = it; }
      }
    }
    if (item) { item.act(); return item.name; }
    if (hit && hit.object === ground) { dust(hit.point.x, hit.point.z, 10); audio.play('sand', hit.point, 0.6); return 'ground'; }
    return '';
  }

  // ---------------------------------------------------------- ambient emitters
  let leafT = 0, fireflyT = 0, birdT = 5;

  return {
    group, presets: PRESETS,
    camera: { pos: [19, 10, 19], target: [0, 2.2, 0], minDistance: 9, maxDistance: 60, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 60, far: 420, color: 'horizon' },
    sounds: {
      crackle: [1.4, 0.5, 0.1, (s) => { for (let i = 0; i < 10; i++) { const at = Math.random() * 1.2; s.noise({ at, dur: 0.03 + Math.random() * 0.05, f: 1600 + Math.random() * 2800, q: 1.2, vol: 0.5 * (1 - i / 14) }); } s.noise({ dur: 1.3, type: 'lowpass', f: 300, vol: 0.25, env: [[0.1, 0.8], [1.3, 0]] }); }],
      ribbit: [0.5, 0.5, 0.1, (s) => { s.tone({ dur: 0.13, type: 'sawtooth', f: [[0, 170], [0.11, 115]], low: 700, vol: 0.8 }); s.tone({ at: 0.18, dur: 0.15, type: 'sawtooth', f: [[0, 160], [0.13, 105]], low: 700, vol: 0.8 }); }],
      tweet: [0.6, 0.4, 0.12, (s) => [0, 0.14, 0.27, 0.38].forEach((at, i) => s.tone({ at, dur: 0.09, f: [[0, 2600 + i * 180], [0.07, 3500 + i * 150]], vol: 0.5 }))],
      spores: [0.5, 0.4, 0.1, (s) => s.noise({ dur: 0.45, type: 'highpass', f: [[0, 2400], [0.4, 4200]], vol: 0.6, attack: 0.06 })],
      hoof: [0.4, 0.5, 0.1, (s) => [0, 0.12, 0.24].forEach((at) => { s.tone({ at, dur: 0.09, f: [[0, 150], [0.07, 85]], vol: 0.7 }); s.noise({ at, dur: 0.06, f: 1100, vol: 0.3 }); })],
      birdsong: [8, 0.11, 0, (s) => { for (let at = 0.3; at < 7.2; at += 0.9 + Math.random() * 1.1) { const base = 2500 + Math.random() * 1400; [0, 0.11, 0.21].forEach((o, i) => s.tone({ at: at + o, dur: 0.08, f: [[0, base], [0.07, base * (1.1 + i * 0.1)]], vol: 0.5 })); } }],
    },
    loopNames: ['birdsong'],
    joins: ['tree0', 'tree1', 'tree2', 'tree3', 'tree4', 'pine0', 'pine1', 'campfire', 'pond',
      'mushrooms0', 'mushrooms1', 'deer', 'bush0', 'bush1', 'log', 'rock', 'sun', 'ground'],

    onLighting(cur) {
      water.material.color.copy(cur.colors.water);
      const g = cur.nums.fireGlow;
      fire.userData.emberBase = g * 0.9 + (fire.userData.lit ? 2.0 : 0);
      emberMat.emissiveIntensity = 0.15 + g * 0.8 + (fire.userData.lit ? 0.7 : 0);
    },
    onTime(name) { audio.setBeds(name === 'night' ? ['crickets'] : ['birdsong']); },
    busy: () => sched.busy(),
    reset() { if (fire.userData.lit) toggleFire(); },
    tap,

    update(dt, t) {
      now.t = t;
      sched.update(dt);
      rippleWater(t);

      // tree sway + shake decay
      for (const tr of trees) {
        const u = tr.userData;
        u.shake *= Math.exp(-2.4 * dt);
        u.canopy.rotation.z = Math.sin(t * 1.0 + u.phase) * 0.05 + Math.sin(t * 25) * u.shake;
        u.canopy.rotation.x = Math.cos(t * 0.85 + u.phase) * 0.04 + Math.cos(t * 21) * u.shake;
      }
      for (const b of bushes) { if (b.userData.shake) { b.userData.shake *= Math.exp(-3 * dt); b.rotation.z = Math.sin(t * 30) * b.userData.shake; } }

      // campfire flicker + light + smoke/embers while lit
      const flick = 1 + 0.22 * Math.sin(t * 19) + 0.14 * Math.sin(t * 31 + 1.3);
      fireLight.intensity = fire.userData.emberBase * flick;
      if (fire.userData.lit) {
        flames.scale.set(0.9 + 0.12 * Math.sin(t * 17), flick, 0.9 + 0.12 * Math.cos(t * 23));
        flames.rotation.y = Math.sin(t * 6) * 0.2;
        const p = fire.position;
        if (Math.random() < 0.6) parts.emit(1, p.x + (Math.random() - 0.5) * 0.3, p.y + 1.1, p.z + (Math.random() - 0.5) * 0.3, { color: ['#6a6a6a', '#8a8a8a'], speed: 0.2, up: 2.2, size: 0.18, life: 1.6, g: -0.3, drag: 0.5 });
        if (Math.random() < 0.5) parts.emit(1, p.x, p.y + 0.6, p.z, { color: ['#ff8a2b', '#ffd24a'], speed: 0.4, up: 3.5, size: 0.06, life: 0.9, g: -1, jitter: 0.3 });
      }

      // always-on falling leaves, drifting down from the canopy layer
      leafT -= dt;
      while (leafT <= 0) {
        leafT += 0.16;
        const x = (rand() - 0.5) * 34, z = (rand() - 0.5) * 34;
        parts.emit(1, x, 7 + rand() * 3, z, { color: LEAF_COLS, speed: 0.5, up: 0, size: 0.13, life: 6, g: 0.5, drag: 1.4, jitter: 1 });
      }

      // fireflies at night, drifting among the trees
      if (ctx.preset() === 'night') {
        fireflyT -= dt;
        while (fireflyT <= 0) {
          fireflyT += 0.12;
          const x = (rand() - 0.5) * 24, z = (rand() - 0.5) * 24;
          parts.emit(1, x, 0.6 + rand() * 2.2, z, { color: ['#dfff7a', '#c8ff6a', '#fff2a0'], speed: 0.35, up: 0.3, size: 0.07, life: 3.2, g: 0, drag: 0.4, jitter: 0.5 });
        }
      }

      // occasional daytime chirp
      birdT -= dt;
      if (birdT <= 0) {
        birdT = 7 + Math.random() * 10;
        if (ctx.preset() !== 'night') { const a = Math.random() * TAU; audio.play('tweet', { x: Math.cos(a) * 16, y: 6, z: Math.sin(a) * 16 }, 0.5); }
      }

      parts.step(dt);
    },

    dispose() {
      disposeObject(group);
      parts.dispose();
      flameOut.dispose(); flameIn.dispose(); emberMat.dispose();
    },
  };
}
