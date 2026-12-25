// An underwater coral reef, as a scene module. We are BELOW the surface: the shared sky dome is
// the water body (lighter sunlit top, murkier depths), heavy blue-green fog is the murk, the sun
// disc is hidden and a soft overhead light + a shimmering "caustic" light stand in for sunlight
// filtering down. A lush coral backdrop, always-on rising bubbles, and ~11 tappable creatures.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh,
  flatMat, flatMat2, mergeGeometries, blob, box, tube, model,
  makeParticles, makeScheduler, disposeObject, faceCamera, pop, clamp01, TAU, TINY,
} from '../kit.js';

// Lighting presets. Extra keys read back in onLighting(): 'murk' (fog colour), 'causI' (caustic
// light strength), 'bioI' (bioluminescence 0..1), 'pearlI' (pearl glow brightness).
const PRESETS = {
  day: {
    top: '#5fd0df', horizon: '#157e93', murk: '#1b8ea3',
    el: 72, az: 32, sun: '#d9f6ff', sunI: 1.7, disc: '#ffffff', discShow: 0,
    hemiSky: '#9fe8f2', hemiGround: '#2a6f6a', hemiI: 1.25, stars: 0, glow: 0,
    causI: 0.55, bioI: 0, pearlI: 0.0,
  },
  sunset: {
    top: '#3f99a3', horizon: '#235059', murk: '#2c6670',
    el: 34, az: -110, sun: '#ffd7ac', sunI: 1.15, disc: '#ffd7ac', discShow: 0,
    hemiSky: '#8fc0b8', hemiGround: '#3a4a46', hemiI: 0.95, stars: 0, glow: 0,
    causI: 0.4, bioI: 0.14, pearlI: 0.3,
  },
  night: {
    top: '#06303c', horizon: '#021019', murk: '#04222c',
    el: 54, az: -150, sun: '#8fb6ff', sunI: 0.5, disc: '#cfe0ff', discShow: 0,
    hemiSky: '#143048', hemiGround: '#02121a', hemiI: 0.62, stars: 0, glow: 0,
    causI: 0.14, bioI: 1, pearlI: 1,
  },
};

const CORAL_COLS = ['#ff6f91', '#ff9a52', '#ffcf4a', '#c86adf', '#7a6ff0', '#ff5a7a', '#ffa0c4', '#4ad6c0'];
const GLOW_COLS = ['#5affd0', '#6fd8ff', '#b088ff', '#ff8ad0', '#9affc0'];
const MOUNDS = [[-11, -6, 6, 2.6], [12, -8, 6.5, 2.4], [-9, 11, 5.5, 2.2], [13, 9, 5, 2.0]];

export function create(ctx) {
  const { camera, audio } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(23);
  const jit = (color, amt = 0.06) => jitter(color, amt, rand);
  const sched = makeScheduler();
  const wp = new THREE.Vector3();

  // ---------------------------------------------------------- caustic + glow bookkeeping
  const glows = [];                 // bioluminescent materials (opacity driven by bioI)
  let causBase = 0.5, bioNow = 0, pearlNow = 0;
  const glowMesh = (geom) => {
    const m = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, fog: true, depthWrite: false }));
    m.renderOrder = 2;
    glows.push(m.material);
    return m;
  };
  // A soft shimmering sun from above (scenes may add lights to their own group).
  const caustic = new THREE.DirectionalLight('#dff8ff', 0.5);
  caustic.position.set(6, 30, 4);
  group.add(caustic, caustic.target);

  // ---------------------------------------------------------- seabed
  function heightAt(x, z) {
    const r = Math.hypot(x, z);
    let h = -1.5;
    h += (vnoise(x * 0.16 + 3, z * 0.16) - 0.5) * 0.7;          // gentle dunes
    h += (vnoise(x * 0.4, z * 0.4 + 9) - 0.5) * 0.25;           // fine ripples
    const ring = smoothstep(6.5, 11, r) * (1 - smoothstep(15, 21, r));
    h += ring * (1.6 + vnoise(x * 0.3 + 5, z * 0.3) * 1.9);     // ring of coral mounds
    for (const [mx, mz, mr, mh] of MOUNDS) {                    // hero mounds
      const d = Math.hypot(x - mx, z - mz);
      h += Math.max(0, 1 - d / mr) ** 2 * mh;
    }
    if (r > 17) h += (r - 17) ** 1.5 * 0.085;                   // distant reef walls rise into the murk
    return h;
  }
  const floorY = (x, z) => heightAt(x, z);

  function makeSeabed() {
    const g = new THREE.PlaneGeometry(74, 74, 68, 68);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
    const ng = prep(g);
    const sand = C('#d9c89a'), sand2 = C('#c8b584'), dark = C('#9c8a60'), algae = C('#6f8a5a'), wall = C('#5c7a62');
    paint(ng, (c) => {
      let col = c.y > 0.4 ? sand2 : sand;
      if (c.y < -1.2) col = dark.clone().lerp(sand, 0.3);
      if (c.y > 1.2 && vnoise(c.x * 0.5, c.z * 0.5) > 0.6) col = algae;
      if (Math.hypot(c.x, c.z) > 19) col = wall.clone().lerp(algae, vnoise(c.x * 0.3, c.z * 0.3)); // mossy reef walls
      return jit(col, 0.05);
    });
    ng.computeVertexNormals();
    return mesh(ng, flatMat, false, true);
  }

  // ---------------------------------------------------------- water surface (far above)
  function makeSurface() {
    const g = new THREE.PlaneGeometry(90, 90, 14, 14);
    g.rotateX(-Math.PI / 2);
    const ng = prep(g, C('#bff3fb'));
    const m = new THREE.Mesh(ng, new THREE.MeshBasicMaterial({ color: '#bdf0f8', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, fog: true }));
    m.position.y = 13.5;
    m.renderOrder = -1;
    return m;
  }

  // ---------------------------------------------------------- coral backdrop builders
  function brainCoral(scale, col) {
    const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = 1 + 0.17 * Math.sin(x * 11 + z * 4) * Math.sin(y * 9);
      p.setXYZ(i, x * k, y * k * 0.7, z * k);
    }
    const ng = prep(g);
    ng.scale(scale, scale, scale);
    ng.computeVertexNormals();
    paint(ng, () => jit(col, 0.1));
    return ng;
  }
  function seaFan(scale, col) {
    const pos = [], ribs = 9;
    for (let r = 0; r < ribs; r++) {
      const a = -0.9 + (r / (ribs - 1)) * 1.8, len = 1 - Math.abs(a) * 0.35, steps = 5;
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps, t1 = (s + 1) / steps;
        const w0 = 0.09 * (1 - t0) + 0.02, w1 = 0.09 * (1 - t1) + 0.02;
        const bend = a + Math.sin(t0 * 3) * 0.1;
        const x0 = Math.sin(bend) * t0 * len, y0 = t0 * len * 1.5;
        const x1 = Math.sin(a) * t1 * len, y1 = t1 * len * 1.5;
        pos.push(x0 - w0, y0, 0, x0 + w0, y0, 0, x1 + w1, y1, 0, x0 - w0, y0, 0, x1 + w1, y1, 0, x1 - w1, y1, 0);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    g.scale(scale, scale, scale);
    paint(g, (c) => jit(col, 0.12).lerp(C('#ffffff'), clamp01(c.y) * 0.06));
    return g;
  }
  function tubeSponge(scale, col) {
    const parts = [], n = 3 + Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) {
      const h = (0.8 + rand() * 0.9) * scale, r = (0.12 + rand() * 0.08) * scale;
      const t = prep(new THREE.CylinderGeometry(r, r * 0.8, h, 7, 1, true), col);
      t.translate((rand() - 0.5) * 0.5 * scale, h / 2, (rand() - 0.5) * 0.5 * scale);
      parts.push(t);
    }
    const g = mergeGeometries(parts);
    paint(g, (c) => jit(col, 0.1).lerp(C('#2a0d10'), clamp01(1 - c.y) * 0.25));
    return g;
  }
  function staghorn(scale, col) {
    const parts = [];
    function branch(x, y, z, dir, len, r, depth) {
      const up = new THREE.Vector3(0, 1, 0);
      for (let s = 0; s < 3; s++) {
        const seg = prep(new THREE.CylinderGeometry(r * 0.8, r, len / 3 * 1.08, 6), col);
        const q = new THREE.Quaternion().setFromUnitVectors(up, dir.clone().normalize());
        const mid = new THREE.Vector3(x, y, z).add(dir.clone().multiplyScalar(len / 3 * (s + 0.5)));
        seg.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
        parts.push(seg);
      }
      const ex = x + dir.x * len, ey = y + dir.y * len, ez = z + dir.z * len;
      if (depth > 0) for (let b = 0; b < 2; b++) {
        const nd = dir.clone().add(new THREE.Vector3((rand() - 0.5) * 1.2, 0.5 + rand() * 0.4, (rand() - 0.5) * 1.2)).normalize();
        branch(ex, ey, ez, nd, len * 0.72, r * 0.7, depth - 1);
      }
    }
    branch(0, 0, 0, new THREE.Vector3((rand() - 0.5) * 0.3, 1, (rand() - 0.5) * 0.3), 0.9, 0.11, 2);
    const g = mergeGeometries(parts);
    g.scale(scale, scale, scale);
    paint(g, (c) => jit(col, 0.08).lerp(C('#ffffff'), clamp01(c.y) * 0.12));
    return g;
  }

  function buildReef() {
    const geoms = [];
    const spots = [];
    for (let i = 0; i < 48; i++) { const a = rand() * TAU, r = 8 + rand() * 11; spots.push([Math.cos(a) * r, Math.sin(a) * r]); }
    for (let i = 0; i < 44; i++) { const a = rand() * TAU, r = 19 + rand() * 12; spots.push([Math.cos(a) * r, Math.sin(a) * r]); } // lush walls
    for (const [mx, mz, mr] of MOUNDS) for (let i = 0; i < 7; i++) { const a = rand() * TAU, r = rand() * mr * 0.8; spots.push([mx + Math.cos(a) * r, mz + Math.sin(a) * r]); }
    // never bury an interactive prop in coral
    const keep = [[6.5, 3.5, 3.2], [-9.5, -4.5, 2.6], [-3.5, 6.5, 2.6], [11.5, 8, 2.6], [-12.5, -7, 2.6], [4.5, -6.5, 2.6], [2.5, 7.5, 2.2], [-6.5, 2.5, 2.2], [8.5, -2.5, 2.2], [0, -2, 3.5]];
    for (const [x, z] of spots) {
      if (Math.hypot(x, z) < 6) continue;
      if (keep.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr)) continue;
      const col = C(CORAL_COLS[Math.floor(rand() * CORAL_COLS.length)]);
      const kind = rand(), sc = 0.7 + rand() * 0.8, rot = rand() * TAU;
      let geom, yoff = 0;
      if (kind < 0.26) { geom = brainCoral(sc * 0.62, col); yoff = sc * 0.3; }
      else if (kind < 0.54) { geom = seaFan(sc * 1.55, col); }
      else if (kind < 0.78) { geom = tubeSponge(sc, col); }
      else { geom = staghorn(sc, col); }
      geom.rotateY(rot);
      geom.translate(x, floorY(x, z) + yoff, z);
      geoms.push(geom);
    }
    group.add(mesh(mergeGeometries(geoms), flatMat2, true, true));
    // bioluminescent accents nestled through the reef
    const litGeoms = [];
    for (let i = 0; i < 28; i++) {
      const a = rand() * TAU, r = 7 + rand() * 12, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const b = prep(new THREE.IcosahedronGeometry(0.14 + rand() * 0.16, 0), C(GLOW_COLS[Math.floor(rand() * GLOW_COLS.length)]));
      b.translate(x, floorY(x, z) + 0.4 + rand() * 1.6, z);
      litGeoms.push(b);
    }
    group.add(glowMesh(mergeGeometries(litGeoms)));
  }

  // ---------------------------------------------------------- particles
  const P = makeParticles(group, 300);
  const ventList = [];
  for (let i = 0; i < 6; i++) { const a = rand() * TAU, r = 5 + rand() * 12; ventList.push([Math.cos(a) * r, Math.sin(a) * r]); }
  const bubbleBurst = (x, y, z, n) => P.emit(n, x, y, z, { color: ['#cfeffa', '#ffffff', '#a9e4ef'], speed: 0.5, up: 1.6, size: 0.1, life: 2.6, g: -0.9, drag: 0.35, jitter: 0.5 });
  const sandPuff = (x, z, n = 10) => P.emit(n, x, floorY(x, z) + 0.1, z, { color: ['#e8dcc0', '#d8c8a0', '#f0e8d0'], speed: 1.2, up: 1.8, size: 0.1, life: 0.8, g: 4, drag: 1 });
  const ink = (x, y, z) => P.emit(26, x, y, z, { color: ['#1a1030', '#241a3a', '#0a0618'], speed: 1.4, up: 0.4, size: 0.34, life: 1.8, g: -0.3, drag: 1.2, jitter: 0.6, sphere: true });
  let bubbleTimer = 0, planktonTimer = 0;

  // ---------------------------------------------------------- creatures & props (interactive)
  const items = [];
  const add = (name, obj, act, grabY = 0) => { obj.userData.item = { name, obj, act, grabY }; items.push(obj.userData.item); group.add(obj); return obj; };

  // -- HERO: treasure chest ------------------------------------------------
  function makeChest() {
    const g = new THREE.Group();
    const wood = '#7a4a24', wood2 = '#5f3a1c', gold = '#ffcf4a';
    g.add(model(
      box(wood, 1.8, 0.9, 1.1, 0, 0.45, 0), box(gold, 1.9, 0.12, 1.2, 0, 0.2, 0),
      box(gold, 1.9, 0.12, 1.2, 0, 0.78, 0), box(wood2, 0.12, 0.9, 1.15, 0, 0.45, 0),
    ));
    const lid = new THREE.Group();
    lid.position.set(0, 0.9, -0.55);
    const lidGeom = new THREE.CylinderGeometry(0.55, 0.55, 1.8, 10, 1, false, 0, Math.PI);
    lidGeom.rotateZ(Math.PI / 2);
    const lm = prep(lidGeom, C(wood));
    lm.translate(0, 0, 0.55);
    paint(lm, (c) => (Math.abs(c.y) > 0.4 || Math.abs(c.z - 0.55) > 0.46 ? C(gold) : jit(C(wood), 0.08)));
    lid.add(mesh(lm, flatMat2, true, false));
    g.add(lid);
    g.add(model(
      box(gold, 1.5, 0.3, 0.85, 0, 0.95, 0), blob(gold, 0.25, 0.18, 0.25, -0.4, 1.05, 0.2),
      blob('#ff5a7a', 0.14, 0.14, 0.14, 0.3, 1.08, -0.1), blob('#6fd8ff', 0.14, 0.14, 0.14, 0.1, 1.06, 0.25),
    ));
    const shine = glowMesh(prep(new THREE.IcosahedronGeometry(0.55, 1), C('#fff0b0')));
    shine.position.set(0, 1.1, 0);
    shine.material.userData.special = true; // driven by the open animation, not bioI
    g.add(shine);
    g.userData = { lid, shine };
    return g;
  }
  const chest = makeChest();
  const CHEST = [6.5, 3.5];
  chest.position.set(CHEST[0], floorY(CHEST[0], CHEST[1]) + 0.05, CHEST[1]);
  chest.rotation.y = -0.5;
  add('chest', chest, openChest, 1.2);
  function openChest() {
    if (sched.has('chest')) return;
    audio.play('rf_creak', chest.position);
    sched.play('chest', 4.2, (k, t) => {
      const open = t < 3.3 ? smoothstep(0, 0.5, t) : smoothstep(0, 0.6, 3.9 - t);
      chest.userData.lid.rotation.x = -open * 1.25;
      chest.userData.shine.material.opacity = open * 0.9;
      chest.getWorldPosition(wp);
      if (t > 0.35 && t < 1.0) {
        P.emit(2, wp.x, wp.y + 1.3, wp.z, { color: ['#ffe27a', '#ffd24a', '#fff3c0'], speed: 1.6, up: 5.5, size: 0.14, life: 1.5, g: 7, drag: 0.3, jitter: 0.7 });
        bubbleBurst(wp.x, wp.y + 1.1, wp.z, 2);
      }
      if (Math.abs(t - 0.4) < 0.03) { audio.play('chime', chest.position); audio.play('blub', chest.position, 0.8); }
    }, () => { chest.userData.shine.material.opacity = 0; });
  }

  // -- octopus tucked in a crevice ----------------------------------------
  function makeOcto() {
    const g = new THREE.Group();
    g.add(model(
      blob('#b84a9a', 0.55, 0.62, 0.55, 0, 0.45, 0),
      blob('#ffffff', 0.12, 0.15, 0.09, -0.2, 0.62, 0.42), blob('#ffffff', 0.12, 0.15, 0.09, 0.2, 0.62, 0.42),
      blob('#1b1b1b', 0.055, 0.08, 0.05, -0.2, 0.62, 0.5), blob('#1b1b1b', 0.055, 0.08, 0.05, 0.2, 0.62, 0.5),
    ));
    const arms = [];
    for (let i = 0; i < 6; i++) {
      const segs = [];
      for (let j = 0; j < 5; j++) {
        const f = j / 5;
        segs.push(prep(new THREE.CylinderGeometry(0.14 * (1 - f) + 0.02, 0.14 * (1 - f) + 0.05, 0.32, 6), C(j % 2 ? '#c866ac' : '#b84a9a'))
          .rotateZ(-0.4 + f * 1.0).translate(0.22 + Math.sin(f * 2.4) * 0.5, 0.1 + j * 0.26, 0));
      }
      const holder = new THREE.Group(), arm = new THREE.Group();
      holder.rotation.y = (i + 0.5) / 6 * TAU;
      arm.position.x = 0.42;
      arm.add(model(...segs));
      holder.add(arm); g.add(holder); arms.push(arm);
    }
    g.userData = { arms };
    return g;
  }
  const octo = makeOcto();
  const OCTO = [-9.5, -4.5];
  octo.position.set(OCTO[0], floorY(OCTO[0], OCTO[1]) + 0.1, OCTO[1]);
  octo.scale.setScalar(0.9);
  add('octopus', octo, pokeOcto, 0.6);
  const octoHome = octo.position.clone();
  function pokeOcto() {
    if (sched.has('octopus')) return;
    sched.play('octopus', 4.4, (k, t) => {
      octo.userData.arms.forEach((a, i) => { a.rotation.z = Math.sin(t * 7 + i * 1.05) * 0.5; a.rotation.x = Math.cos(t * 6 + i) * 0.35; });
      if (t < 1.2) { octo.rotation.y = faceCamera(camera, octo.position.x, octo.position.z); return; }
      if (Math.abs(t - 1.2) < 0.05) { audio.play('ink', octo.position); octo.getWorldPosition(wp); ink(wp.x, wp.y + 0.5, wp.z); }
      const f = clamp01((t - 1.2) / 1.6);
      const dir = new THREE.Vector3(octoHome.x, 0, octoHome.z).normalize();
      const jet = Math.sin(f * Math.PI) * 3.2;
      octo.position.set(octoHome.x + dir.x * jet, octoHome.y + Math.sin(f * Math.PI) * 1.4, octoHome.z + dir.z * jet);
      octo.scale.setScalar(0.9 * (1 - 0.25 * Math.sin(f * Math.PI)));
    }, () => { octo.position.copy(octoHome); octo.scale.setScalar(0.9); });
  }

  // -- giant clam with a glowing pearl ------------------------------------
  function clamShell() {
    const s = new THREE.SphereGeometry(0.8, 12, 6, 0, TAU, 0, Math.PI / 2), p = s.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const rib = 1 + 0.08 * Math.sin(Math.atan2(z, x) * 9) * (1 - y / 0.8);
      p.setXYZ(i, x * rib, y, z * rib);
    }
    const ng = prep(s);
    ng.scale(1, 0.55, 1);
    ng.computeVertexNormals();
    paint(ng, (c) => jit(C('#e8d2e0'), 0.08).lerp(C('#b86fa0'), clamp01(1 - c.y * 2) * 0.5));
    return ng;
  }
  function makeClam() {
    const g = new THREE.Group();
    g.add(mesh(clamShell(), flatMat2, true, true));
    const top = new THREE.Group();
    const tg = clamShell();
    tg.rotateX(Math.PI);
    tg.translate(0, 0.44, 0);
    top.add(mesh(tg, flatMat2, true, false));
    g.add(top);
    const lip = prep(new THREE.TorusGeometry(0.72, 0.09, 6, 16), C('#7a3a60'));
    lip.rotateX(Math.PI / 2);
    lip.scale(1, 1, 0.55);
    lip.translate(0, 0.22, 0);
    g.add(mesh(lip, flatMat, true, false));
    const pearl = glowMesh(prep(new THREE.IcosahedronGeometry(0.26, 1), C('#fbfbff')));
    pearl.position.set(0, 0.26, 0);
    pearl.material.userData.special = true;
    g.add(pearl);
    const solidPearl = mesh(prep(new THREE.IcosahedronGeometry(0.24, 1), C('#eef4ff')), flatMat, false, false);
    solidPearl.position.set(0, 0.26, 0);
    g.add(solidPearl);
    g.userData = { top, pearl, solidPearl };
    return g;
  }
  const clam = makeClam();
  const CLAM = [-3.5, 6.5];
  clam.position.set(CLAM[0], floorY(CLAM[0], CLAM[1]) + 0.35, CLAM[1]);
  clam.rotation.y = 0.8;
  add('clam', clam, openClam, 0.4);
  function openClam() {
    if (sched.has('clam')) return;
    audio.play('rf_creak', clam.position, 0.7, 1.3);
    sched.play('clam', 3.6, (k, t) => {
      const open = t < 2.7 ? smoothstep(0, 0.6, t) : smoothstep(0, 0.5, 3.3 - t);
      clam.userData.top.rotation.x = -open * 0.9;
      clam.userData.pearl.material.opacity = Math.max(open * 0.9, pearlNow * 0.9);
      clam.userData.solidPearl.position.y = 0.26 + open * 0.12;
      if (Math.abs(t - 0.5) < 0.03) audio.play('chime', clam.position, 0.6, 1.4);
    }, () => { clam.userData.solidPearl.position.y = 0.26; });
  }

  // -- anemones (wave / retract) ------------------------------------------
  function makeAnemone(col) {
    const g = new THREE.Group();
    g.add(model(blob(col, 0.4, 0.32, 0.4, 0, 0.16, 0)));
    const tentacles = [], tip = C(col).lerp(C('#ffffff'), 0.4);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU, rr = 0.1 + (i % 3) * 0.08;
      const seg = prep(new THREE.CylinderGeometry(0.02, 0.05, 0.6, 5), C(col));
      paint(seg, (c) => (c.y > 0.15 ? tip : C(col)));
      const t = new THREE.Group();
      t.position.set(Math.cos(a) * rr, 0.28, Math.sin(a) * rr);
      const tm = mesh(seg, flatMat, false, false);
      tm.position.y = 0.3;
      t.add(tm);
      t.rotation.z = -Math.cos(a) * 0.5;
      t.rotation.x = Math.sin(a) * 0.5;
      t.userData.base = { x: t.rotation.x, z: t.rotation.z };
      g.add(t); tentacles.push(t);
    }
    g.userData = { tentacles };
    return g;
  }
  const anemones = [];
  const ANEM = [[2.5, 7.5, '#ff5a7a'], [-6.5, 2.5, '#ffa52a'], [8.5, -2.5, '#b06fff']];
  ANEM.forEach(([x, z, col], i) => {
    const a = makeAnemone(col);
    a.position.set(x, floorY(x, z) + 0.1, z);
    a.scale.setScalar(0.9 + rand() * 0.3);
    add('anemone' + i, a, () => waveAnemone(i), 0.4);
    anemones.push(a);
  });
  function waveAnemone(i) {
    const key = 'anemone' + i;
    if (sched.has(key)) return;
    audio.play('blub', anemones[i].position, 0.6, 1.2);
    sched.play(key, 1.8, (k) => {
      const retract = Math.sin(k * Math.PI);
      anemones[i].userData.tentacles.forEach((t) => {
        t.scale.setScalar(Math.max(1 - retract * 0.8, TINY));
        t.rotation.x = t.userData.base.x * (1 - retract * 1.6);
        t.rotation.z = t.userData.base.z * (1 - retract * 1.6);
      });
    }, () => anemones[i].userData.tentacles.forEach((t) => { t.scale.setScalar(1); t.rotation.x = t.userData.base.x; t.rotation.z = t.userData.base.z; }));
  }

  // -- sea turtle gliding by (tap -> barrel roll) -------------------------
  function makeTurtle() {
    const g = new THREE.Group();
    const shell = new THREE.IcosahedronGeometry(0.8, 1), p = shell.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * 0.5);
    const sg = prep(shell);
    paint(sg, (c) => (c.y > 0.08 ? jit(C('#4f7a3a'), 0.12) : C('#6b5a3a')));
    g.add(mesh(sg, flatMat, true, false));
    const head = new THREE.Group();
    head.add(model(tube('#5f9e4a', 0.14, 0.17, 0.45, 0, 0.1, 0).rotateX(1.2), blob('#6fb356', 0.22, 0.2, 0.26, 0, 0.3, 0.38),
      blob('#1b1b1b', 0.04, 0.05, 0.035, -0.1, 0.36, 0.56), blob('#1b1b1b', 0.04, 0.05, 0.035, 0.1, 0.36, 0.56)));
    head.position.set(0, 0, 0.7);
    g.add(head);
    const flippers = [[-1, 0.6], [1, 0.6], [-1, -0.55], [1, -0.55]].map(([sx, sz]) => {
      const f = new THREE.Group();
      f.position.set(sx * 0.6, 0, sz);
      const fin = prep(new THREE.BoxGeometry(0.7, 0.08, 0.3), C('#4f7a3a'));
      fin.translate(sx * 0.35, 0, 0);
      f.add(mesh(fin, flatMat, true, false));
      g.add(f);
      return f;
    });
    g.userData = { flippers, head };
    return g;
  }
  const turtle = makeTurtle();
  turtle.scale.setScalar(1.1);
  group.add(turtle);
  turtle.userData.item = { name: 'turtle', obj: turtle, act: loopTurtle, grabY: 0 };
  items.push(turtle.userData.item);
  let turtleAng = 0;
  function turtlePose(t) {
    const R = 13, x = Math.cos(turtleAng) * R, z = Math.sin(turtleAng) * R, y = 7.5 + Math.sin(turtleAng * 1.3) * 1.4;
    turtle.position.set(x, y, z);
    turtle.rotation.set(0, -turtleAng + Math.PI / 2, 0, 'YXZ');
    if (sched.has('turtle')) turtle.rotateZ((sched.active.get('turtle').t / sched.active.get('turtle').dur) * TAU);
    turtle.userData.flippers.forEach((f, i) => { f.rotation.z = Math.sin(t * 2.2 + (i % 2) * Math.PI) * 0.5; });
    turtle.userData.head.rotation.y = Math.sin(t * 0.7) * 0.3;
  }
  function loopTurtle() {
    if (sched.has('turtle')) return;
    audio.play('blub', turtle.position, 0.5, 0.8);
    sched.play('turtle', 2.0, () => {});
  }

  // -- starfish on a mound (tap -> flips) ---------------------------------
  function makeStarfish(col) {
    const parts = [blob(col, 0.25, 0.12, 0.25, 0, 0, 0)];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      const arm = prep(new THREE.ConeGeometry(0.16, 0.7, 6), C(col));
      arm.rotateZ(-Math.PI / 2);
      arm.rotateY(-a);
      arm.translate(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42);
      parts.push(arm);
    }
    const g = mergeGeometries(parts);
    g.scale(1, 0.5, 1);
    paint(g, (c) => jit(C(col), 0.1).lerp(C('#ffffff'), clamp01(c.y * 4) * 0.3));
    const grp = new THREE.Group();
    grp.add(mesh(g, flatMat, true, false));
    return grp;
  }
  const starfish = makeStarfish('#ff7a3a');
  const STAR = [11.5, 8];
  starfish.position.set(STAR[0], floorY(STAR[0], STAR[1]) + 1.9, STAR[1]);
  starfish.rotation.y = rand() * TAU;
  add('starfish', starfish, flipStar, 0.3);
  function flipStar() {
    if (sched.has('starfish')) return;
    audio.play('blub', starfish.position, 0.5, 1.5);
    const y0 = starfish.position.y;
    sched.play('starfish', 2.4, (k) => {
      starfish.rotation.z = -pop(clamp01(k * 1.2)) * Math.PI;
      starfish.position.y = y0 + Math.sin(k * Math.PI) * 0.6;
    }, () => { starfish.rotation.z = 0; });
  }

  // -- moray eel poking from a hole ---------------------------------------
  function makeEel() {
    const parts = [], N = 7;
    for (let i = 0; i < N; i++) {
      const f = i / N, r = 0.18 * (1 - f * 0.5);
      const seg = prep(new THREE.SphereGeometry(r, 7, 5), C('#5a7a3a'));
      seg.translate(0, i * 0.3, Math.sin(f * 3) * 0.25);
      parts.push(seg);
    }
    parts.push(blob('#6f8a4a', 0.22, 0.2, 0.26, 0, N * 0.3, 0.1));
    const g = mergeGeometries(parts);
    paint(g, (c) => jit(C('#5a7a3a'), 0.1).lerp(C('#c8d86a'), clamp01((c.x + 0.2) / 0.4) * 0.3));
    const grp = new THREE.Group();
    grp.add(mesh(g, flatMat, true, false));
    grp.add(model(blob('#1b1b1b', 0.04, 0.05, 0.04, -0.1, N * 0.3 + 0.05, 0.28), blob('#1b1b1b', 0.04, 0.05, 0.04, 0.1, N * 0.3 + 0.05, 0.28)));
    return grp;
  }
  const eel = makeEel();
  const EEL = [-12.5, -7];
  eel.position.set(EEL[0], floorY(EEL[0], EEL[1]) - 0.3, EEL[1]);
  eel.rotation.y = -Math.atan2(EEL[1], EEL[0]) + Math.PI / 2;
  eel.scale.set(1, 0.4, 1);
  add('eel', eel, dartEel, 1.0);
  function dartEel() {
    if (sched.has('eel')) return;
    audio.play('blub', eel.position, 0.6, 0.7);
    sched.play('eel', 2.6, (k, t) => {
      const out = Math.sin(clamp01(k * 1.1) * Math.PI);
      eel.scale.y = 0.4 + out * 0.9;
      eel.children[0].rotation.x = Math.sin(t * 6) * 0.15 * out;
      if (Math.abs(t - 1.0) < 0.04) { eel.getWorldPosition(wp); bubbleBurst(wp.x, wp.y + 1.5, wp.z, 3); }
    }, () => { eel.scale.y = 0.4; eel.children[0].rotation.x = 0; });
  }

  // -- amphora (sunken, toppled) ------------------------------------------
  function makeAmphora() {
    const clay = '#b5603a';
    const g = model(
      blob(clay, 0.4, 0.55, 0.4, 0, 0.6, 0), tube(clay, 0.16, 0.26, 0.4, 0, 1.1, 0), tube(clay, 0.19, 0.12, 0.25, 0, 0.12, 0),
      prep(new THREE.TorusGeometry(0.28, 0.05, 5, 8), C(clay)).rotateY(Math.PI / 2).translate(0.28, 0.95, 0),
      prep(new THREE.TorusGeometry(0.28, 0.05, 5, 8), C(clay)).rotateY(Math.PI / 2).translate(-0.28, 0.95, 0),
    );
    g.geometry = paint(g.geometry, (c) => jit(C(clay), 0.1).lerp(C('#4f6a3a'), clamp01((0.3 - c.y) * 2) * 0.4));
    const grp = new THREE.Group();
    grp.add(g);
    return grp;
  }
  const amphora = makeAmphora();
  const AMPH = [4.5, -6.5];
  amphora.position.set(AMPH[0], floorY(AMPH[0], AMPH[1]) + 0.1, AMPH[1]);
  amphora.rotation.set(0.35, 1.2, 0.18);
  add('amphora', amphora, tapAmphora, 0.6);
  function tapAmphora() {
    if (sched.has('amphora')) return;
    amphora.getWorldPosition(wp);
    sandPuff(wp.x, wp.z, 10);
    audio.play('blub', amphora.position, 0.7, 0.9);
    bubbleBurst(wp.x, wp.y + 1.2, wp.z, 6);
    const r0 = amphora.rotation.z;
    sched.play('amphora', 1.2, (k) => { amphora.rotation.z = r0 + Math.sin(k * Math.PI * 3) * 0.08 * (1 - k); }, () => { amphora.rotation.z = r0; });
  }

  // -- school of fish -----------------------------------------------------
  function makeFish(col) {
    return model(
      blob(col, 0.28, 0.17, 0.1, 0, 0, 0), blob('#ffffff', 0.07, 0.14, 0.09, 0.06, 0, 0),
      prep(new THREE.ConeGeometry(0.15, 0.22, 4), C(col)).scale(1, 1, 0.3).rotateZ(Math.PI / 2).translate(-0.32, 0, 0),
      blob('#1b1b1b', 0.03, 0.03, 0.02, 0.2, 0.04, 0.07), blob('#1b1b1b', 0.03, 0.03, 0.02, 0.2, 0.04, -0.07),
    );
  }
  const school = new THREE.Group();
  const SCHOOL = [0, -2];
  const fishList = [];
  for (let i = 0; i < 9; i++) {
    const f = makeFish('#ffcf4a');
    f.userData = { phase: (i / 9) * TAU, rr: 1.6 + (i % 3) * 0.5, yoff: (rand() - 0.5) * 1.2, scatter: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize() };
    school.add(f);
    fishList.push(f);
  }
  group.add(school);
  school.userData.item = { name: 'fish', obj: school, act: scatterFish, grabY: 0 };
  items.push(school.userData.item);
  let scatterAmt = 0;
  function scatterFish() {
    if (sched.has('fish')) return;
    audio.play('blub', school.position, 0.6, 1.6);
    sched.play('fish', 2.2, (k) => { scatterAmt = Math.sin(k * Math.PI); }, () => { scatterAmt = 0; });
  }
  function schoolPose(t) {
    const cx = SCHOOL[0], cz = SCHOOL[1], drift = Math.cos(t * 0.18) * 4, drz = Math.sin(t * 0.22) * 4;
    for (const f of fishList) {
      const a = t * 0.9 + f.userData.phase, sc = f.userData.scatter;
      const x = cx + drift + Math.cos(a) * f.userData.rr * 1.6 + sc.x * scatterAmt * 3.5;
      const y = 3.2 + f.userData.yoff + Math.sin(a * 1.5) * 0.4 + sc.y * scatterAmt * 2.5;
      const z = cz + drz + Math.sin(a) * f.userData.rr + sc.z * scatterAmt * 3.5;
      const dx = x - f.position.x, dz = z - f.position.z;
      f.position.set(x, y, z);
      if (dx * dx + dz * dz > 1e-5) f.rotation.y = Math.atan2(dx, dz);
    }
  }

  // ---------------------------------------------------------- assemble
  const seabed = makeSeabed();
  group.add(seabed);
  const surface = makeSurface();
  group.add(surface);
  buildReef();

  // ---------------------------------------------------------- tap picking
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function exact(px, py) {
    ray.setFromCamera(ndc.set((px / window.innerWidth) * 2 - 1, 1 - (py / window.innerHeight) * 2), camera);
    const objs = [seabed, ...items.map((i) => i.obj)];
    const hit = ray.intersectObjects(objs, true).find((q) => q.object.visible);
    let item = null;
    for (let o = hit && hit.object; o && !item; o = o.parent) item = o.userData.item;
    return { hit, item };
  }
  let last = '';
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    let { hit, item } = exact(px, py);
    if (!item) {
      let best = 46;
      for (const it of items) {
        const obj = it.obj;
        if (!obj.visible) continue;
        obj.getWorldPosition(wp);
        wp.y += it.grabY || 0;
        const away = wp.distanceTo(camera.position);
        if (hit && hit.distance < away - 3) continue;
        wp.project(camera);
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py);
        if (wp.z < 1 && d < best) { best = d; item = it; }
      }
    }
    if (item) { last = item.name; item.act(); return last; }
    if (hit) { last = 'sand'; sandPuff(hit.point.x, hit.point.z, 12); audio.play('blub', hit.point, 0.6, 1.1); return last; }
    const { origin: o, direction: v } = ray.ray;
    const x = o.x + v.x * 60, y = o.y + v.y * 60, z = o.z + v.z * 60;
    last = 'current';
    bubbleBurst(x, Math.max(y, 0), z, 8);
    audio.play('blub', { x, y, z }, 0.5, 1.3);
    return last;
  }

  // ---------------------------------------------------------- ambient whale timer
  let whaleIn = 12 + Math.random() * 10;

  return {
    group, presets: PRESETS,
    camera: { pos: [17, 7.5, 17], target: [0, 3, 0], minDistance: 9, maxDistance: 44, maxPolarAngle: Math.PI / 2 - 0.04 },
    fog: { near: 9, far: 58, color: 'murk' },
    sounds: {
      rumble: [13, 0.14, 0, (s) => {
        s.noise({ dur: 13, type: 'lowpass', f: 180, vol: 0.5, env: [[0, 1], [13, 1]] });
        s.noise({ at: 0.5, dur: 6, type: 'lowpass', f: [[0, 110], [3, 260], [6, 110]], q: 0.6, vol: 0.4, env: [[2, 1], [5, 0.6], [6, 0]] });
      }],
      whale: [3.4, 0.4, 0.05, (s) => s.tone({ dur: 3.2, type: 'sine', f: [[0, 90], [0.7, 210], [1.7, 165], [3.1, 80]], vib: [5, 7], vol: 0.9, env: [[0.3, 0.9], [2.5, 0.7], [3.1, 0]] })],
      rf_creak: [0.9, 0.5, 0.1, (s) => { s.tone({ dur: 0.8, type: 'sawtooth', f: [[0, 130], [0.75, 72]], low: 520, vib: [14, 11], vol: 0.7, env: [[0.1, 0.8], [0.7, 0.5], [0.8, 0]] }); s.noise({ dur: 0.8, f: 640, q: 2, vol: 0.3, attack: 0.1 }); }],
      blub: [0.32, 0.5, 0.15, (s) => { s.tone({ dur: 0.2, f: [[0, 300], [0.18, 540]], vol: 0.7 }); s.tone({ at: 0.06, dur: 0.1, f: [[0, 500], [0.08, 900]], vol: 0.3 }); }],
      ink: [0.9, 0.5, 0.05, (s) => s.noise({ dur: 0.8, type: 'lowpass', f: [[0, 950], [0.7, 200]], vol: 0.85, env: [[0.05, 1], [0.8, 0]] })],
    },
    loopNames: ['rumble'],
    joins: ['chest', 'octopus', 'clam', 'anemone0', 'anemone1', 'anemone2', 'turtle', 'starfish', 'eel', 'amphora', 'fish', 'sand', 'current'],

    onLighting(cur) {
      causBase = cur.nums.causI ?? 0.5;
      caustic.color.copy(cur.colors.sun);
      bioNow = cur.nums.bioI ?? 0;
      pearlNow = cur.nums.pearlI ?? 0;
      for (const m of glows) if (!m.userData.special) m.opacity = bioNow; // the reef accents
    },
    onTime() { audio.setBeds(['rumble']); },
    busy: () => sched.busy(),
    reset() {
      chest.userData.lid.rotation.x = 0; chest.userData.shine.material.opacity = 0;
      clam.userData.top.rotation.x = 0;
      scatterAmt = 0; octo.position.copy(octoHome); octo.scale.setScalar(0.9);
      starfish.rotation.z = 0;
    },
    tap,

    update(dt, t) {
      sched.update(dt);

      // shimmering caustic light from the surface
      caustic.intensity = causBase * (1 + 0.28 * Math.sin(t * 1.6) + 0.14 * Math.sin(t * 3.3 + 1));
      caustic.position.set(Math.sin(t * 0.3) * 8, 30, Math.cos(t * 0.23) * 8);

      // the surface wobbles like water seen from below
      const sg = surface.geometry.attributes.position;
      for (let i = 0; i < sg.count; i++) sg.setY(i, Math.sin(sg.getX(i) * 0.3 + t * 0.9) * 0.4 + Math.cos(sg.getZ(i) * 0.25 + t * 0.7) * 0.4);
      sg.needsUpdate = true;

      // idle sways
      for (const a of anemones) if (!sched.has(a.userData.item.name)) a.userData.tentacles.forEach((tt, i) => { tt.rotation.y = Math.sin(t * 1.4 + i) * 0.12; });
      if (!sched.has('octopus')) octo.userData.arms.forEach((a, i) => { a.rotation.z = Math.sin(t * 1.5 + i) * 0.12; });

      if (!sched.has('turtle')) turtleAng += dt * 0.12;
      turtlePose(t);

      schoolPose(t);

      // the clam's pearl glows at night even when closed
      if (!sched.has('clam')) clam.userData.pearl.material.opacity = pearlNow * 0.9;

      // always-on rising bubbles from vents
      if ((bubbleTimer -= dt) <= 0) {
        bubbleTimer = 0.18 + Math.random() * 0.22;
        const [vx, vz] = ventList[Math.floor(Math.random() * ventList.length)];
        P.emit(1 + Math.floor(Math.random() * 2), vx, floorY(vx, vz) + 0.2, vz, { color: ['#cfeffa', '#ffffff', '#a9e4ef'], speed: 0.22, up: 1.0, size: 0.07 + Math.random() * 0.05, life: 3.4, g: -0.7, drag: 0.4, jitter: 0.4 });
      }
      // drifting glowing plankton at night
      if (bioNow > 0.5 && (planktonTimer -= dt) <= 0) {
        planktonTimer = 0.25;
        P.emit(1, (Math.random() - 0.5) * 36, 1 + Math.random() * 9, (Math.random() - 0.5) * 36, { color: GLOW_COLS, speed: 0.12, up: 0.05, size: 0.06 + Math.random() * 0.04, life: 6, g: -0.02, drag: 0.1, jitter: 1.5 });
      }
      P.step(dt);

      // occasional distant whale song
      if ((whaleIn -= dt) <= 0) {
        whaleIn = 16 + Math.random() * 16;
        const a = Math.random() * TAU;
        audio.play('whale', { x: Math.cos(a) * 36, y: 8, z: Math.sin(a) * 36 }, 0.7 + Math.random() * 0.3);
      }
    },

    dispose() { P.dispose(); disposeObject(group); audio.setBeds([]); },
  };
}
