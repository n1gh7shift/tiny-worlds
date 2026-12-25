// A snowy alpine wonderland. Rolling snow hills around a frozen lake, a glowing log cabin,
// snow-capped firs, a hero snowman, icicles, rocks, a little fence — and always-on falling
// snow, with a night aurora. Built entirely from three.js geometry, flat-shaded and low-poly
// to match the beach. Extra preset keys: `water` (ice tint), `cabinGlow` (window glow),
// `auroraI` (aurora brightness) — all read back in onLighting().
import * as THREE from 'three';
import {
  C, lerp, smoothstep, hash, vnoise, makeRand, prep, paint, jitter, mesh,
  flatMat, flatMat2, mergeGeometries, blob, box, tube, cone, model, bubble,
  makeParticles, makeScheduler, disposeObject, faceCamera, pop, hold, clamp01, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#3f93d8', horizon: '#d8ecf8', el: 46, az: 40, sun: '#fff4e0', sunI: 2.5, disc: '#fff7db',
    hemiSky: '#dcecff', hemiGround: '#c6d6e6', hemiI: 1.2, stars: 0, glow: 0.3,
    water: '#cdeef8', cabinGlow: '#6a5a3c', auroraI: 0,
  },
  sunset: {
    top: '#2b3f78', horizon: '#ff9e6b', el: 11, discEl: 4, az: -120, sun: '#ffac73', sunI: 2.35, disc: '#ffd089',
    hemiSky: '#ffc6a2', hemiGround: '#7d6a86', hemiI: 1.25, stars: 0.12, glow: 1.0,
    water: '#e6c3d0', cabinGlow: '#c89a5c', auroraI: 0,
  },
  night: {
    top: '#040a1e', horizon: '#13244c', el: 34, discEl: 10, az: -150, sun: '#9fb6ff', sunI: 0.95, disc: '#eef2ff',
    hemiSky: '#33477a', hemiGround: '#1a2238', hemiI: 1.05, stars: 1, glow: 0.15,
    water: '#294a70', cabinGlow: '#ffd27a', auroraI: 0.82,
  },
};

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(31);
  const jit = (color, amt = 0.05) => jitter(color, amt, rand);

  // ---------------------------------------------------------- terrain + frozen lake
  const LAKE = { x: 8.5, z: 2.0, r: 5.6, y: -0.18 };
  function hills(x, z) {
    let h = (vnoise(x * 0.075 + 5, z * 0.075 + 9) - 0.5) * 2.6;
    h += (vnoise(x * 0.17 + 30, z * 0.17 + 2) - 0.5) * 0.85;
    h += (vnoise(x * 0.46 + 60, z * 0.46) - 0.5) * 0.16;
    return h + 0.2;
  }
  function heightAt(x, z) {
    let h = hills(x, z);
    const d = Math.hypot(x - LAKE.x, z - LAKE.z);
    const t = smoothstep(LAKE.r + 2.6, LAKE.r - 1.2, d); // 1 in the lake basin, 0 on the hills
    h = lerp(h, LAKE.y - 0.45, t);
    return h;
  }
  const onLake = (x, z) => Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r - 0.3;

  function makeTerrain() {
    const g = new THREE.PlaneGeometry(64, 64, 72, 72);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
    const ng = prep(g);
    const snow = C('#eef4fb'), bright = C('#ffffff'), shade = C('#cbdcf1'), deep = C('#aec6e6');
    paint(ng, (c) => {
      const d = Math.hypot(c.x - LAKE.x, c.z - LAKE.z);
      let col;
      if (c.y < LAKE.y + 0.1 && d < LAKE.r + 1) col = deep;          // under-ice basin, shows at the shore
      else if (c.y < -0.05) col = shade;                             // hollows read slightly blue
      else col = snow.clone().lerp(bright, smoothstep(0.4, 2.6, c.y));
      // a sprinkle of sparkle on the drifts
      if (c.y > 0.2 && hash(Math.round(c.x * 7), Math.round(c.z * 7)) > 0.93) col = bright;
      return jit(col, 0.03);
    });
    ng.computeVertexNormals();
    return mesh(ng, flatMat, false, true);
  }

  // Pale, slightly reflective ice. Its colour is driven by `water` via onLighting().
  const iceMat = new THREE.MeshLambertMaterial({ color: '#cdeef8', flatShading: true, transparent: true, opacity: 0.82 });
  function makeLake() {
    const g = new THREE.CircleGeometry(LAKE.r, 40);
    g.rotateX(-Math.PI / 2);
    const ng = prep(g);
    // faint radial cracks: tint a few wedges a touch darker, plus gentle vertex noise
    const base = C('#dff4fb');
    paint(ng, (c) => {
      const a = Math.atan2(c.z - LAKE.z, c.x - LAKE.x);
      const crack = (Math.sin(a * 9) > 0.86 || Math.sin(a * 5 + 1.7) > 0.9) ? 0.82 : 1;
      return base.clone().multiplyScalar(crack * (0.96 + vnoise(c.x * 1.2, c.z * 1.2) * 0.08));
    });
    const m = new THREE.Mesh(ng, iceMat);
    m.position.set(LAKE.x, LAKE.y + 0.03, LAKE.z);
    m.receiveShadow = true;
    return m;
  }

  // ---------------------------------------------------------- props
  function makePine(h) {
    const parts = [];
    parts.push(tube('#6a4a30', 0.14, 0.17, 0.7, 0, 0.35, 0)); // trunk
    const tiers = 3;
    for (let i = 0; i < tiers; i++) {
      const f = i / tiers;
      const r = lerp(1.25, 0.5, f) * (h / 3.4);
      const ch = lerp(1.5, 1.0, f) * (h / 3.4);
      const y = 0.7 + f * h * 0.78;
      const g = prep(new THREE.ConeGeometry(r, ch, 8), C('#2f6b43'));
      g.translate(0, y + ch / 2, 0);
      // snow dusting on the upper surface of each tier
      paint(g, (c) => {
        const top = (c.y - (y)) / ch;
        const green = i % 2 ? C('#357a4b') : C('#2f6b43');
        return top > 0.52 ? green.clone().lerp(C('#f4f9ff'), smoothstep(0.52, 0.95, top)) : jit(green, 0.06);
      });
      parts.push(g);
    }
    const m = model(...parts);
    m.castShadow = true;
    m.userData.shake = 0;
    return m;
  }

  function makeRock(size) {
    const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = 0.72 + 0.55 * hash(Math.round(x * 90), Math.round(y * 90) + Math.round(z * 90) * 7);
      p.setXYZ(i, x * k, y * k * 0.7, z * k);
    }
    const ng = prep(g);
    ng.scale(size, size, size);
    ng.computeVertexNormals();
    const grey = C('#8d8b86');
    paint(ng, (c) => (c.y > size * 0.28 ? C('#f2f7ff') : jit(grey, 0.12))); // snow cap on top
    return mesh(ng, flatMat, true, true);
  }

  function makeSnowPile() {
    const parts = [];
    for (const [x, y, z, r] of [[0, 0.35, 0, 0.55], [0.5, 0.28, 0.2, 0.42], [-0.45, 0.26, 0.15, 0.4], [0.1, 0.3, -0.5, 0.45], [0.2, 0.62, -0.05, 0.4]]) {
      parts.push(blob('#f4f9ff', r, r * 0.9, r, x, y, z));
    }
    const m = model(...parts);
    m.castShadow = true;
    return m;
  }

  // Cabin: log body, snowy gabled roof, chimney, glowing windows, a door.
  const windowMat = new THREE.MeshBasicMaterial({ color: '#6a5a3c', fog: true });
  function makeCabin() {
    const g = new THREE.Group();
    const W = 3.4, D = 2.8, Hh = 1.9;
    // log body (stacked-log striping via vertex colour bands)
    const bodyG = prep(new THREE.BoxGeometry(W, Hh, D, 1, 5, 1));
    paint(bodyG, (c) => {
      const band = Math.floor((c.y + Hh / 2) / (Hh / 5));
      return jit(band % 2 ? C('#6e4a2f') : C('#5c3d26'), 0.05);
    });
    bodyG.translate(0, Hh / 2, 0);
    const bodyM = mesh(bodyG, flatMat, true, true);
    g.add(bodyM);
    // gabled roof: two slanted boxes under a white snow cap
    const roof = new THREE.Group();
    const span = W * 0.62;
    for (const s of [-1, 1]) {
      const r = prep(new THREE.BoxGeometry(span, 0.18, D + 0.8), C('#43301f'));
      r.translate(s * span / 2 * Math.cos(0.72), 0, 0);
      const slab = mesh(r, flatMat, true, false);
      slab.position.y = Hh + 0.62;
      slab.rotation.z = -s * 0.72;
      roof.add(slab);
      const sn = prep(new THREE.BoxGeometry(span, 0.16, D + 0.84), C('#f6faff'));
      sn.translate(s * span / 2 * Math.cos(0.72), 0.18, 0);
      const snM = mesh(sn, flatMat, true, false);
      snM.position.y = Hh + 0.62;
      snM.rotation.z = -s * 0.72;
      roof.add(snM);
    }
    g.add(roof);
    // chimney (+ snow cap)
    const chim = model(box('#55473a', 0.5, 1.1, 0.5, 0, 0, 0), box('#f6faff', 0.56, 0.14, 0.56, 0, 0.6, 0));
    chim.position.set(-W / 2 + 0.6, Hh + 0.9, -0.5);
    g.add(chim);
    const chimneyTop = new THREE.Vector3(-W / 2 + 0.6, Hh + 1.55, -0.5);
    // door
    const door = prep(new THREE.BoxGeometry(0.8, 1.3, 0.1), C('#3c2a1a'));
    door.translate(0, 0.65, D / 2 + 0.02);
    g.add(mesh(door, flatMat, false, false));
    // glowing windows (unlit material so they read as lit from within)
    const wins = [];
    for (const wx of [-1.05, 1.05]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.72, 0.08), windowMat);
      w.position.set(wx, 1.05, D / 2 + 0.03);
      g.add(w);
      // frame
      const fr = prep(new THREE.BoxGeometry(0.9, 0.9, 0.06), C('#2a1d12'));
      fr.translate(wx, 1.05, D / 2 + 0.005);
      g.add(mesh(fr, flatMat, false, false));
      wins.push(w);
    }
    g.userData.chimneyTop = chimneyTop;
    return g;
  }

  // Snowman hero: stacked balls, coal, carrot nose, scarf, top hat, stick arms that wave.
  function makeSnowman() {
    const g = new THREE.Group();
    const body = [];
    body.push(blob('#f3f8ff', 0.92, 0.9, 0.92, 0, 0.9, 0));
    body.push(blob('#f6faff', 0.66, 0.65, 0.66, 0, 2.0, 0));
    g.add(model(...body));
    const head = new THREE.Group();
    head.position.set(0, 2.9, 0);
    const hparts = [blob('#f8fcff', 0.46, 0.46, 0.46, 0, 0, 0)];
    hparts.push(blob('#1b1b1b', 0.06, 0.07, 0.04, -0.17, 0.12, 0.4)); // eyes
    hparts.push(blob('#1b1b1b', 0.06, 0.07, 0.04, 0.17, 0.12, 0.4));
    // carrot nose
    const nose = prep(new THREE.ConeGeometry(0.1, 0.5, 7), C('#ef7d22'));
    nose.rotateX(Math.PI / 2);
    nose.translate(0, 0.0, 0.55);
    hparts.push(nose);
    // coal smile
    for (let i = 0; i < 5; i++) { const a = (i / 4 - 0.5) * 1.3; hparts.push(blob('#1b1b1b', 0.04, 0.05, 0.03, Math.sin(a) * 0.22, -0.16 - Math.cos(a) * 0.04, 0.42)); }
    head.add(model(...hparts));
    // top hat (a sub-group so it can tip)
    const hat = new THREE.Group();
    hat.position.set(0, 0.44, 0);
    hat.add(model(
      tube('#171717', 0.5, 0.5, 0.06, 0, 0, 0),     // brim
      tube('#171717', 0.34, 0.34, 0.6, 0, 0.33, 0), // crown
      tube('#b3324a', 0.345, 0.345, 0.12, 0, 0.1, 0), // red band
    ));
    head.add(hat);
    g.add(head);
    // coal buttons
    const btn = [];
    for (const by of [1.7, 2.05, 2.35]) btn.push(blob('#1b1b1b', 0.07, 0.08, 0.05, 0, by, 0.63));
    g.add(model(...btn));
    // scarf
    const scarf = model(
      tube('#b3324a', 0.5, 0.52, 0.28, 0, 2.48, 0),
      box('#b3324a', 0.26, 0.7, 0.14, 0.18, 2.1, 0.5),
    );
    g.add(scarf);
    // stick arms (groups pivot at the shoulders)
    const arms = [-1, 1].map((s) => {
      const a = new THREE.Group();
      a.position.set(s * 0.6, 2.05, 0);
      a.add(model(
        tube('#6b4b2a', 0.045, 0.05, 1.15, s * 0.58, 0, 0).rotateZ(Math.PI / 2),
        tube('#6b4b2a', 0.03, 0.03, 0.4, s * 1.0, 0.18, 0).rotateZ(s * 0.9), // twig
        tube('#6b4b2a', 0.03, 0.03, 0.35, s * 0.95, -0.16, 0).rotateZ(-s * 0.8),
      ));
      a.rotation.z = s * -0.35;
      g.add(a);
      return a;
    });
    const brr = bubble('Brr!');
    brr.visible = false;
    brr.position.set(0, 4.2, 0);
    g.add(brr);
    g.userData = { head, hat, arms, brr, hatY: hat.position.y };
    return g;
  }

  // The detailed terrain is only ±32; the host's sky is a dome that stops just below the
  // horizon, so beyond the terrain edge the bare (black) clear colour shows. A cheap low-res
  // snowfield ring carries the rolling hills out to the horizon and closes that gap.
  function makeOuterField() {
    const g = new THREE.RingGeometry(26, 220, 56, 12);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)) - 0.12);
    const ng = prep(g);
    const snow = C('#eef4fb'), bright = C('#ffffff');
    paint(ng, (c) => jit(snow.clone().lerp(bright, smoothstep(0.4, 2.6, c.y)), 0.02));
    ng.computeVertexNormals();
    return mesh(ng, flatMat, false, false);
  }

  // ---------------------------------------------------------- assemble
  group.add(makeTerrain());
  group.add(makeOuterField());
  const lake = makeLake();
  group.add(lake);

  const place = (obj, x, z, yOff = 0) => { obj.position.set(x, heightAt(x, z) + yOff, z); group.add(obj); return obj; };

  // cabin on a low rise, turned to face the middle
  const cabin = makeCabin();
  place(cabin, -9, -5.5, 0);
  cabin.rotation.y = -0.7; // turn the front toward the middle of the scene

  // icicles hang under the cabin's front eave (own group, shares the cabin transform)
  const icicles = [];
  const iceGroup = new THREE.Group();
  iceGroup.position.copy(cabin.position);
  iceGroup.rotation.copy(cabin.rotation);
  for (let i = 0; i < 5; i++) {
    const len = 0.5 + rand() * 0.45;
    const ic = prep(new THREE.ConeGeometry(0.11, len, 6), C('#d2effa'));
    ic.rotateX(Math.PI); // point down
    const m = new THREE.Mesh(ic, new THREE.MeshLambertMaterial({ color: '#d2effa', flatShading: true, transparent: true, opacity: 0.9 }));
    const lx = -1.4 + i * 0.7;
    const baseY = 1.9 + 0.62 - 0.05;
    m.position.set(lx, baseY, 2.8 / 2 + 0.55);
    m.castShadow = true;
    iceGroup.add(m);
    icicles.push({ mesh: m, baseY, len, dropped: false });
  }
  group.add(iceGroup);

  // hero snowman, front and centre, turned toward the camera
  const snowman = makeSnowman();
  place(snowman, -2.2, 3.2, 0);
  snowman.rotation.y = faceCamera(camera, -2.2, 3.2);

  // pines
  const pines = [];
  for (const [x, z, h] of [[6, -7, 3.8], [10, -4, 3.2], [-3, -8, 4.1], [2.5, -5.5, 3.4], [13, -8, 3.0]]) {
    const t = makePine(h);
    place(t, x, z, -0.05);
    t.rotation.y = rand() * TAU;
    pines.push(t);
  }

  // rocks (with snow caps) around the lake shore and scattered
  const rocks = [];
  for (const [x, z, s] of [[3.5, 0.5, 0.8], [13.5, 4, 1.1], [5, 7, 0.7], [-5, 2, 0.95]]) {
    const r = place(makeRock(s), x, z, s * 0.25);
    r.rotation.y = rand() * TAU;
    rocks.push({ obj: r, x, z, y: r.position.y, s });
  }

  // snowball pile
  const snowPile = place(makeSnowPile(), 4.5, 5.2, 0);

  // little fence run near the front
  const fence = new THREE.Group();
  const fenceParts = [];
  const FX = -6, FZ = 8, FN = 6, FGAP = 1.25;
  for (let i = 0; i < FN; i++) {
    const px = FX + i * FGAP;
    const y0 = heightAt(px, FZ);
    fenceParts.push(box('#6b4a2e', 0.12, 1.0, 0.12, px - FX, y0 + 0.5, 0));
    fenceParts.push(box('#f6faff', 0.16, 0.1, 0.16, px - FX, y0 + 1.02, 0)); // snow cap
  }
  // two rails
  const railY0 = heightAt(FX, FZ) + 0.75, railY1 = heightAt(FX, FZ) + 0.4;
  fenceParts.push(box('#5c3d26', (FN - 1) * FGAP + 0.1, 0.09, 0.09, (FN - 1) * FGAP / 2, railY0, 0));
  fenceParts.push(box('#5c3d26', (FN - 1) * FGAP + 0.1, 0.09, 0.09, (FN - 1) * FGAP / 2, railY1, 0));
  fence.add(model(...fenceParts));
  fence.position.set(FX, 0, FZ);
  fence.children[0].castShadow = true;
  group.add(fence);

  // distant forest ring + snowy mountains, merged for cheapness (non-tappable backdrop)
  const far = [];
  for (let i = 0; i < 26; i++) {
    const a = rand() * TAU, r = 42 + rand() * 24;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = 4 + rand() * 4;
    far.push(cone('#2a5e3c', 1.3 + rand(), h, 7, x, h / 2 + heightAt(x, z) - 0.4, z));
  }
  group.add(mesh(mergeGeometries(far), flatMat, false, false));
  const mnt = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.4, r = 95 + rand() * 25;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = 26 + rand() * 16, rr = 16 + rand() * 8;
    const g = prep(new THREE.ConeGeometry(rr, h, 7), C('#cfe0ef'));
    g.translate(x, h / 2 - 4, z);
    paint(g, (c) => (c.y > h * 0.35 - 4 ? C('#f4f9ff') : jit(C('#9fb4cf'), 0.05)));
    mnt.push(g);
  }
  group.add(mesh(mergeGeometries(mnt), flatMat, false, false));

  // ---------------------------------------------------------- aurora (night curtain)
  let auroraMat;
  function makeAurora() {
    const cols = 56, rows = 5, R = 165, y0 = 16, y1 = 72;
    const a0 = 1.9, a1 = 5.1; // sweep across the northern sky
    const pos = [], colr = [];
    const top = C('#8a4bd1'), midc = C('#2ad6a0'), botc = C('#2a8fd6');
    const vtx = (ci, ri) => {
      const a = lerp(a0, a1, ci / cols), y = lerp(y0, y1, ri / rows);
      return [Math.cos(a) * R, y, Math.sin(a) * R];
    };
    const colAt = (ri) => (ri / rows < 0.4 ? botc.clone().lerp(midc, ri / rows / 0.4) : midc.clone().lerp(top, (ri / rows - 0.4) / 0.6));
    for (let ci = 0; ci < cols; ci++) for (let ri = 0; ri < rows; ri++) {
      const a = vtx(ci, ri), b = vtx(ci + 1, ri), c = vtx(ci + 1, ri + 1), d = vtx(ci, ri + 1);
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      const lo = colAt(ri), hi = colAt(ri + 1);
      for (const k of [lo, lo, hi, lo, hi, hi]) colr.push(k.r, k.g, k.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    g.computeVertexNormals();
    auroraMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const m = new THREE.Mesh(g, auroraMat);
    m.frustumCulled = false;
    m.renderOrder = -1;
    m.visible = false;
    return m;
  }
  const aurora = makeAurora();
  const auroraBase = aurora.geometry.attributes.position.array.slice();
  group.add(aurora);

  // ---------------------------------------------------------- particles
  const snowSys = makeParticles(group, 320); // always-on falling snow
  const fx = makeParticles(group, 240);      // tap effects
  let now = 0, glowBoost = 0, smokeIn = 0;

  const snowPuff = (x, y, z, n = 14, big = 1) => fx.emit(n, x, y, z,
    { color: ['#ffffff', '#eaf4ff', '#cfe6fb'], speed: 1.5 * big, up: 3 * big, size: 0.11 * big, life: 0.8, g: 5, drag: 0.6, jitter: 0.5 });
  const sparkle = (x, y, z, n = 16) => fx.emit(n, x, y, z,
    { color: ['#ffffff', '#bfeefc', '#8fd6f0'], speed: 2.2, up: 2.5, size: 0.08, life: 0.9, g: 2, sphere: true });

  // ---------------------------------------------------------- scheduler + animations
  const sched = makeScheduler();

  function waveSnowman() {
    if (sched.has('snowman')) return;
    const u = snowman.userData;
    audio.play('brr', snowman.position);
    sched.play('snowman', 3.6, (k, t) => {
      const s = hold(k, 0.12, 0.84);
      snowman.position.x = -2.2 + Math.sin(t * 34) * 0.03 * s; // shiver
      u.head.rotation.z = Math.sin(t * 6) * 0.12 * s;
      u.arms[1].rotation.z = -0.35 + (1.5 + Math.sin(t * 12) * 0.55) * s; // right arm waves
      u.arms[0].rotation.z = -0.35 - 0.1 * s;
      const tip = Math.abs(Math.sin(t * 2.4)) * s;
      u.hat.rotation.z = 0.5 * tip;
      u.hat.position.y = u.hatY + 0.16 * tip;
      u.brr.visible = true;
      u.brr.scale.set(Math.max(3.2 * s, TINY), Math.max(1.6 * s, TINY), 1);
    }, () => {
      u.head.rotation.z = 0; u.arms[0].rotation.z = -0.35; u.arms[1].rotation.z = -0.35;
      u.hat.rotation.z = 0; u.hat.position.y = u.hatY; u.brr.visible = false;
      snowman.position.x = -2.2;
    });
  }

  function shakePine(i) {
    const t = pines[i];
    t.userData.shake = 0.14;
    const wp = t.position;
    audio.play('crunch', wp, 0.7, 0.8);
    snowPuff(wp.x, wp.y + 2.4, wp.z, 18, 1.2);
    fx.emit(10, wp.x, wp.y + 2.6, wp.z, { color: ['#2f6b43', '#357a4b'], speed: 1, up: 0.4, size: 0.1, life: 1.4, g: 3, drag: 0.5, jitter: 1.4 });
  }

  function rattleRock(i) {
    const r = rocks[i];
    if (sched.has('rock' + i)) return;
    audio.play('crunch', r.obj.position, 0.6, 1.1);
    snowPuff(r.obj.position.x, r.y + r.s * 0.4, r.obj.position.z, 12, 1);
    sched.play('rock' + i, 0.7, (k, t) => {
      r.obj.position.y = r.y + Math.sin(k * Math.PI) * 0.18;
      r.obj.rotation.z = Math.sin(t * 34) * 0.06 * (1 - k);
    }, () => { r.obj.position.y = r.y; r.obj.rotation.z = 0; });
  }

  function poofPile() {
    if (sched.has('pile')) return;
    const p = snowPile.position;
    audio.play('thump', p, 0.8);
    snowPuff(p.x, p.y + 0.6, p.z, 26, 1.7);
    sched.play('pile', 1.2, (k) => {
      const s = 1 - 0.5 * Math.sin(clamp01(k / 0.3) * Math.PI) * (1 - smoothstep(0.3, 1, k));
      snowPile.scale.set(1, Math.max(s, TINY), 1);
    }, () => snowPile.scale.set(1, 1, 1));
  }

  function tapLake(x, z) {
    audio.play('iceCrack', { x, y: LAKE.y, z });
    sparkle(x, LAKE.y + 0.1, z, 22);
    fx.emit(14, x, LAKE.y + 0.05, z, { color: ['#ffffff', '#dff4fb'], speed: 3.2, up: 0.4, size: 0.07, life: 0.6, g: 1, flat: true, jitter: 0.3 });
    if (!sched.has('lake')) sched.play('lake', 0.5, (k) => { iceMat.opacity = 0.82 + Math.sin(k * Math.PI) * 0.12; }, () => { iceMat.opacity = 0.82; });
  }

  function tapCabin() {
    audio.play('chime', null, 0.6);
    glowBoost = 0.9; // windows flare, then settle (decays in update)
    const top = cabin.userData.chimneyTop ? cabin.localToWorld(cabin.userData.chimneyTop.clone()) : cabin.position;
    fx.emit(14, top.x, top.y, top.z, { color: ['#d8d8d8', '#bfbfbf', '#eaeaea'], speed: 0.5, up: 2.2, size: 0.22, life: 2.2, g: -0.4, drag: 0.5, jitter: 0.4 });
  }

  function dropIcicle(i) {
    const key = 'icicle' + i;
    if (sched.has(key)) return;
    // pick the tapped one if still up, else any up one
    let pick = icicles[i] && !icicles[i].dropped ? i : icicles.findIndex((c) => !c.dropped);
    if (pick < 0) { audio.play('chime', iceGroup.position, 0.5); return; }
    const ic = icicles[pick];
    ic.dropped = true;
    audio.play('chime', iceGroup.position, 0.7, 1.4);
    const fall = 3.2;
    sched.play('icicle' + pick, 2.8, (k, t) => {
      const m = ic.mesh;
      if (t < 0.55) {
        const f = t / 0.55;
        m.position.y = ic.baseY - f * f * fall;
        m.rotation.z = f * 0.6;
      } else if (t < 0.62) {
        if (m.visible) {
          const wp = iceGroup.localToWorld(new THREE.Vector3(m.position.x, ic.baseY - fall, m.position.z));
          audio.play('plip', wp, 0.6, 1.5);
          sparkle(wp.x, wp.y + 0.1, wp.z, 14);
          m.visible = false;
        }
      } else {
        const gr = clamp01((t - 1.6) / 1.1);
        m.visible = true; m.position.y = ic.baseY; m.rotation.z = 0;
        m.scale.set(1, Math.max(pop(gr), TINY), 1);
      }
    }, () => { ic.mesh.scale.set(1, 1, 1); ic.mesh.position.y = ic.baseY; ic.mesh.rotation.z = 0; ic.mesh.visible = true; ic.dropped = false; });
  }

  function creakFence() {
    if (sched.has('fence')) return;
    audio.play('creak', fence.position, 0.6);
    const y0 = heightAt(FX, FZ);
    snowPuff(FX + 2.5, y0 + 1.0, FZ, 12, 0.9);
    sched.play('fence', 0.9, (k, t) => { fence.rotation.z = Math.sin(t * 20) * 0.03 * (1 - k); }, () => { fence.rotation.z = 0; });
  }

  // ---------------------------------------------------------- tap raycasting (surprises pattern)
  const items = [];
  const addItem = (name, obj, act) => { obj.userData.item = { name, act, obj }; items.push(obj.userData.item); };
  pines.forEach((t, i) => addItem('tree' + i, t, () => shakePine(i)));
  rocks.forEach((r, i) => addItem('rock' + i, r.obj, () => rattleRock(i)));
  addItem('snowman', snowman, waveSnowman);
  addItem('snowball', snowPile, poofPile);
  addItem('cabin', cabin, tapCabin);
  addItem('fence', fence, creakFence);
  icicles.forEach((c, i) => addItem('icicle', c.mesh, () => dropIcicle(i)));
  addItem('sun', sunDisc, cycleTime);
  lake.userData.item = { name: 'lake', obj: lake, act: null };
  items.push(lake.userData.item);

  const ray = new THREE.Raycaster(), wp = new THREE.Vector3();
  const terrain = group.children[0];
  const targets = [terrain, lake, ...items.filter((i) => i.obj && i.obj !== lake).map((i) => i.obj)];
  let last = '';
  function exact(px, py) {
    ray.setFromCamera({ x: (px / window.innerWidth) * 2 - 1, y: 1 - (py / window.innerHeight) * 2 }, camera);
    const hit = ray.intersectObjects(targets, true).find((q) => q.object.visible);
    let item = null;
    for (let o = hit && hit.object; o && !item; o = o.parent) item = o.userData.item;
    return { hit, item };
  }
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    let { hit, item } = exact(px, py);
    if (!item || item === lake.userData.item) {
      // nearest tappable within a fingertip (skip the lake sheet; it's handled by point)
      let best = 44, near = null;
      for (const it of items) {
        if (!it.obj || it.name === 'lake' || it.name === 'icicle') continue;
        it.obj.getWorldPosition(wp);
        if (it.name === 'snowman' || it.name === 'cabin') wp.y += 1.6;
        const away = wp.distanceTo(camera.position);
        wp.project(camera);
        if (wp.z >= 1) continue;
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py);
        if (hit && it.name !== 'sun' && hit.distance < away - 3) continue;
        if (d < best) { best = d; near = it; }
      }
      if (near) item = near;
    }
    if (item && item.act) { last = item.name; ctx.touched(); item.act(); return last; }
    // lake tap by point
    if (hit && (item === lake.userData.item || onLake(hit.point.x, hit.point.z)) && hit.point.y < LAKE.y + 0.5) {
      last = 'lake'; ctx.touched(); tapLake(hit.point.x, hit.point.z); return last;
    }
    if (hit && hit.object === terrain) {
      last = 'snow'; ctx.touched();
      snowPuff(hit.point.x, hit.point.y + 0.1, hit.point.z, 14, 1);
      audio.play('crunch', hit.point, 0.5, 1 + Math.random() * 0.2);
      return last;
    }
    return (last = '');
  }

  // ---------------------------------------------------------- sounds
  const SOUNDS = {
    wind: [8, 0.16, 0, (s) => {
      s.noise({ dur: 8, type: 'lowpass', f: [[0, 260], [2.5, 520], [5, 300], [8, 260]], q: 0.7, vol: 1, env: [[0, 0.7], [2.5, 1], [5, 0.65], [8, 0.7]] });
      s.noise({ dur: 8, type: 'bandpass', f: [[0, 600], [3, 1200], [6, 700], [8, 600]], q: 0.8, vol: 0.3, env: [[0, 0.4], [3, 0.8], [8, 0.4]] });
    }],
    crunch: [0.3, 0.55, 0.14, (s) => { s.noise({ dur: 0.18, type: 'highpass', f: 2600, q: 1.2, vol: 0.9 }); s.noise({ dur: 0.1, type: 'lowpass', f: 700, vol: 0.5 }); }],
    thump: [0.4, 0.6, 0.1, (s) => { s.tone({ dur: 0.22, f: [[0, 150], [0.18, 60]], vol: 0.9 }); s.noise({ dur: 0.22, type: 'lowpass', f: 1200, vol: 0.5 }); }],
    brr: [0.9, 0.5, 0.05, (s) => { s.tone({ dur: 0.85, type: 'triangle', f: [[0, 230], [0.85, 210]], vol: 0.55, vib: [12, 14] }); s.tone({ at: 0.1, dur: 0.6, f: 320, vol: 0.2, vib: [11, 10] }); }],
    iceCrack: [0.6, 0.6, 0.12, (s) => { s.tone({ dur: 0.18, f: [[0, 900], [0.15, 1700]], vol: 0.6, attack: 0.001 }); s.noise({ dur: 0.3, type: 'highpass', f: 3200, q: 1.5, vol: 0.7 }); s.tone({ at: 0.05, dur: 0.3, f: [[0, 160], [0.28, 70]], vol: 0.5 }); }],
    creak: [0.7, 0.45, 0.1, (s) => { s.tone({ dur: 0.6, type: 'sawtooth', f: [[0, 120], [0.6, 95]], low: 500, vol: 0.4, vib: [7, 8] }); }],
  };

  // ---------------------------------------------------------- lifecycle
  return {
    group, presets: PRESETS,
    camera: { pos: [19, 10, 20], target: [-1, 2.6, 1], minDistance: 9, maxDistance: 60, maxPolarAngle: Math.PI / 2 - 0.06 },
    fog: { near: 75, far: 460, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['wind'],
    joins: ['snowman', 'cabin', 'lake', 'snowball', 'fence', 'icicle', 'sun', 'snow',
      'tree0', 'tree1', 'tree2', 'tree3', 'tree4', 'rock0', 'rock1', 'rock2', 'rock3'],

    onLighting(cur) {
      iceMat.color.copy(cur.colors.water);
      windowMat.color.copy(cur.colors.cabinGlow).multiplyScalar(1 + glowBoost);
      const ai = cur.nums.auroraI ?? 0;
      auroraMat.opacity = ai;
      aurora.visible = ai > 0.02;
    },
    onTime() { audio.setBeds(['wind']); },
    busy: () => sched.busy(),
    reset() {
      const u = snowman.userData;
      u.head.rotation.z = 0; u.arms[0].rotation.z = -0.35; u.arms[1].rotation.z = -0.35;
      u.hat.rotation.z = 0; u.hat.position.y = u.hatY; u.brr.visible = false;
      snowman.position.x = -2.2;
    },
    tap,

    update(dt, t) {
      now = t;
      glowBoost *= Math.exp(-dt * 2.0);
      sched.update(dt);
      // gentle sway + settling shake on the pines
      for (const p of pines) {
        const sh = p.userData.shake || 0;
        p.rotation.x = Math.sin(t * 1.1 + p.position.x) * 0.02 + Math.cos(t * 26) * sh;
        p.rotation.z = Math.cos(t * 0.9 + p.position.z) * 0.02 + Math.sin(t * 23) * sh;
        p.userData.shake = sh * Math.exp(-3 * dt);
      }
      // always-on falling snow across the scene
      for (let i = 0; i < 5; i++) {
        const x = -22 + rand() * 44, z = -22 + rand() * 44;
        snowSys.emit(1, x, 11 + rand() * 4, z, { color: ['#ffffff', '#eaf4ff', '#dfefff'], speed: 0.5, up: -0.5, size: 0.085, life: 9, g: 0.35, drag: 0.4, jitter: 2 });
      }
      snowSys.step(dt);
      fx.step(dt);
      // aurora curtain waves gently when it's up
      if (aurora.visible) {
        const p = aurora.geometry.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const bx = auroraBase[i * 3], by = auroraBase[i * 3 + 1], bz = auroraBase[i * 3 + 2];
          const f = (by - 52) / 52;
          p.setX(i, bx + Math.sin(by * 0.06 + t * 0.5 + bx * 0.01) * 5 * f);
          p.setZ(i, bz + Math.cos(by * 0.05 + t * 0.45 + bz * 0.01) * 5 * f);
        }
        p.needsUpdate = true;
      }
      // chimney smoke
      if ((smokeIn -= dt) <= 0) {
        smokeIn = 0.5 + rand() * 0.4;
        const top = cabin.userData.chimneyTop ? cabin.localToWorld(cabin.userData.chimneyTop.clone()) : cabin.position;
        fx.emit(1, top.x, top.y, top.z, { color: ['#c9c9c9', '#b4b4b4', '#dcdcdc'], speed: 0.25, up: 1.6, size: 0.26, life: 3.0, g: -0.25, drag: 0.4, jitter: 0.3 });
      }
    },

    dispose() {
      snowSys.dispose(); fx.dispose();
      disposeObject(group);
      iceMat.dispose(); windowMat.dispose(); if (auroraMat) auroraMat.dispose();
    },
  };
}
