// A little lunar colony. A cratered moon surface under a star field, a big rotating Earth
// hanging in the sky, and a base full of tappable things: a rocket that counts down and
// launches, a domed habitat with glowing windows, a rover that drives a dusty loop, a
// tracking dish, tilting solar panels, a hopping astronaut, a flag, and aliens that pop out
// of the craters. Self-contained: builds everything from three.js geometry, like the beach.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh,
  flatMat, flatMat2, mergeGeometries, blob, box, tube, cone, model, hidden,
  bubble, makeParticles, makeScheduler, disposeObject, faceCamera, pop, hold, clamp01, TAU, TINY,
} from '../kit.js';

// Lighting presets. Every preset shares the same key set (the host cross-fades key by key).
// Extra keys: ground (regolith tint), earthGlow / habGlow (self-lit intensities).
const PRESETS = {
  day: {
    top: '#01030a', horizon: '#0b1734', el: 58, az: 40, sun: '#ffffff', sunI: 3.3, disc: '#fffdf2', discShow: 1,
    hemiSky: '#38466a', hemiGround: '#2a2a32', hemiI: 0.33, stars: 1, glow: 0.12,
    ground: '#cfd2da', earthGlow: 0.3, habGlow: 0.35,
  },
  sunset: {
    top: '#040310', horizon: '#45255c', el: 9, discEl: 4, az: -118, sun: '#ffcf9a', sunI: 2.5, disc: '#ffcc82', discShow: 1,
    hemiSky: '#6e4a62', hemiGround: '#3a2a2e', hemiI: 0.55, stars: 1, glow: 0.55,
    ground: '#e4b89a', earthGlow: 0.5, habGlow: 0.7,
  },
  night: {
    top: '#010205', horizon: '#060b1e', el: 34, discEl: 8, az: -150, sun: '#7e8ec4', sunI: 0.55, disc: '#9fb6ff', discShow: 0,
    hemiSky: '#2c3c64', hemiGround: '#14141f', hemiI: 0.62, stars: 1, glow: 0.05,
    ground: '#7c829a', earthGlow: 1.25, habGlow: 1.6,
  },
};

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(42);
  const jit = (color, amt = 0.06) => jitter(color, amt, rand);
  const sched = makeScheduler();
  const parts = makeParticles(group, 260);
  let now = 0;

  // ---------------------------------------------------------------- terrain (cratered regolith)
  // A handful of craters. The last two are "alien" craters and are tappable.
  const CRATERS = [
    { x: -9, z: -6, r: 3.6, depth: 0.55, rim: 0.3 },
    { x: 11, z: 4, r: 2.8, depth: 0.42, rim: 0.26 },
    { x: 4, z: -13, r: 4.3, depth: 0.7, rim: 0.34 },
    { x: -14, z: 8, r: 2.4, depth: 0.36, rim: 0.22 },
    { x: 15, z: -10, r: 3.0, depth: 0.46, rim: 0.26 },
  ];
  const ALIENS = [
    { x: -5.5, z: 6.5, r: 1.5, depth: 0.42, rim: 0.2 },
    { x: 8.5, z: 9.5, r: 1.6, depth: 0.44, rim: 0.2 },
  ];
  const ALL_CRATERS = [...CRATERS, ...ALIENS];

  function heightAt(x, z) {
    let h = (vnoise(x * 0.11 + 5, z * 0.11) - 0.5) * 0.7 + (vnoise(x * 0.33, z * 0.33 + 9) - 0.5) * 0.22;
    for (const c of ALL_CRATERS) {
      const d = Math.hypot(x - c.x, z - c.z);
      if (d > c.r * 1.8) continue;
      h += Math.exp(-((d - c.r) ** 2) / (c.r * c.r * 0.14)) * c.rim;      // raised rim ring
      h -= c.depth * (1 - smoothstep(0, c.r, d));                         // depressed floor
    }
    return h;
  }

  const regolithMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  function makeGround() {
    const g = new THREE.PlaneGeometry(104, 104, 80, 80);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
    const ng = prep(g);
    const base = C('#b7b6b0'), dark = C('#8f8e88'), floor = C('#9a988f'), pale = C('#c7c6bf');
    paint(ng, (c) => {
      let col = base;
      // dust streaks + subtle large-scale mottling
      const n = vnoise(c.x * 0.18 + 2, c.z * 0.18);
      if (n > 0.62) col = pale; else if (n < 0.38) col = dark;
      // darker inside crater floors
      for (const cr of ALL_CRATERS) {
        const d = Math.hypot(c.x - cr.x, c.z - cr.z);
        if (d < cr.r * 0.85) { col = floor.clone().lerp(dark, 1 - smoothstep(0, cr.r * 0.85, d)); break; }
      }
      return jit(col, 0.05);
    });
    ng.computeVertexNormals();
    return mesh(ng, regolithMat, false, true);
  }
  const groundMesh = makeGround();
  group.add(groundMesh);

  // ---------------------------------------------------------------- Earth (showpiece)
  const earthMat = new THREE.MeshLambertMaterial({
    vertexColors: true, flatShading: true, fog: false, emissive: C('#1d4a86'), emissiveIntensity: 0.3,
  });
  function makeEarth() {
    const g = prep(new THREE.SphereGeometry(1, 30, 20));
    const ocean = C('#1c57aa'), deep = C('#133f80'), land = C('#3f8a43'), land2 = C('#6a7a3a'),
      sand = C('#b79a5e'), ice = C('#eef4fb'), cloud = C('#f4f8ff');
    paint(g, (c) => {
      const n = c.clone().normalize();
      // continents from layered noise sampled on the sphere surface
      const m = vnoise(n.x * 2.3 + 10, n.z * 2.3) * 0.6 + vnoise(n.y * 2.1 + n.x * 1.3, n.z * 1.7 + 4) * 0.4;
      let col;
      if (Math.abs(n.y) > 0.82) col = ice;                                   // polar caps
      else if (m > 0.58) col = (m > 0.7 ? land2 : land).clone().lerp(sand, Math.max(0, (m - 0.66) * 3));
      else col = ocean.clone().lerp(deep, smoothstep(0.5, 0.2, m));
      // cloud swirls over everything
      const cl = vnoise(n.x * 3.1 + 30, n.z * 3.1 + n.y * 2.0);
      if (cl > 0.66 && Math.abs(n.y) < 0.8) col = cloud.clone().lerp(col, smoothstep(0.66, 0.82, cl) * 0.2);
      return jit(col, 0.05);
    });
    g.computeVertexNormals();
    const m = mesh(g, earthMat, false, false);
    m.scale.setScalar(6.2);
    m.position.set(-24, 13, -24);
    m.rotation.z = 0.41; // axial tilt
    return m;
  }
  const earth = makeEarth();
  group.add(earth);

  // ---------------------------------------------------------------- helpers for placing props
  const place = (obj, x, z, yOff = 0) => { obj.position.set(x, heightAt(x, z) + yOff, z); group.add(obj); return obj; };
  const items = [];
  const addItem = (name, obj, act) => { obj.userData.item = { name, act }; items.push({ name, obj, act }); };

  // ---------------------------------------------------------------- launch pad + rocket (HERO)
  function makePad() {
    const g = new THREE.Group();
    g.add(model(
      tube('#4a4e58', 2.0, 2.3, 0.3, 0, 0.15, 0),
      tube('#6a6e78', 1.6, 1.6, 0.12, 0, 0.36, 0),
      box('#33363d', 0.25, 0.9, 0.25, 1.5, 0.6, 1.5),
      box('#33363d', 0.25, 0.9, 0.25, -1.5, 0.6, 1.5),
      box('#33363d', 0.25, 0.9, 0.25, 1.5, 0.6, -1.5),
      box('#33363d', 0.25, 0.9, 0.25, -1.5, 0.6, -1.5),
    ));
    // a service gantry
    const gantry = model(
      box('#565a63', 0.18, 4.2, 0.18, 2.0, 2.1, 0),
      box('#565a63', 0.18, 0.18, 1.2, 2.0, 1.2, 0),
      box('#565a63', 0.18, 0.18, 1.2, 2.0, 3.0, 0),
    );
    g.add(gantry);
    return g;
  }
  function makeRocket() {
    const g = new THREE.Group();
    const bodyCol = '#eef0f3';
    g.add(model(
      tube(bodyCol, 0.55, 0.62, 2.6, 0, 1.3, 0),          // main stage
      tube('#dfe2e6', 0.5, 0.55, 0.7, 0, 2.95, 0),         // upper stage
      cone('#e2473a', 0.5, 1.0, 10, 0, 3.8, 0),            // nose cone
      box('#2b3a5c', 0.25, 0.25, 0.1, 0, 2.0, 0.6),        // window band (front)
    ));
    // blue window porthole
    const win = prep(new THREE.CircleGeometry(0.18, 10), C('#6fc4ff'));
    win.rotateX(0); win.translate(0, 2.0, 0.61);
    g.add(mesh(win, flatMat2, false, false));
    // fins
    const fins = [];
    for (let i = 0; i < 3; i++) {
      const fin = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([
        0, 0.1, 0.6, 0, 1.1, 0.6, 0.0, 0.1, 1.35,
      ], 3));
      fin.computeVertexNormals();
      const fg = prep(fin, C('#c23a2f'));
      fg.rotateY((i / 3) * TAU);
      fins.push(fg);
    }
    g.add(mesh(mergeGeometries(fins), flatMat2));
    // engine bell
    g.add(model(cone('#4a4e58', 0.45, 0.5, 10, 0, 0.25, 0)));
    // flame (hidden until thrust): a self-lit cone pointing down out of the nozzle
    const flameGeo = prep(new THREE.ConeGeometry(0.4, 1.8, 10));
    flameGeo.rotateX(Math.PI);
    paint(flameGeo, (c) => (c.y < -0.3 ? C('#ff6a2a') : C('#ffe08a'))); // hotter toward the exhaust tip
    const flame = new THREE.Mesh(flameGeo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, transparent: true, opacity: 0.95 }));
    flame.position.y = -0.4;
    flame.visible = false;
    g.add(flame);
    g.userData.flame = flame;
    return g;
  }
  const PAD = { x: 9, z: -4 };
  const pad = place(makePad(), PAD.x, PAD.z, 0);
  const rocket = makeRocket();
  const rocketHome = new THREE.Vector3(PAD.x, heightAt(PAD.x, PAD.z) + 0.36, PAD.z);
  rocket.position.copy(rocketHome);
  group.add(rocket);
  const flame = rocket.userData.flame;
  const bubbles = ['3', '2', '1', 'Liftoff!'].map((t) => hidden(bubble(t, '#0b2235', '#ffffff'), group));
  function launch() {
    if (sched.has('rocket')) return;
    audio.play('beep', rocket.position, 0.8, 1.2);
    let lastN = -1, ignited = false;
    sched.play('rocket', 11, (k, t) => {
      // countdown 0..3
      if (t < 3.2) {
        const n = Math.min(Math.floor(t), 3);
        if (n !== lastN) { lastN = n; if (n < 3) audio.play('beep', rocket.position, 0.7, 1 + n * 0.12); }
        bubbles.forEach((b, i) => { b.visible = i === n; });
        bubbles[n].position.set(rocketHome.x, rocketHome.y + 5.4, rocketHome.z);
        rocket.position.copy(rocketHome);
        rocket.position.x += Math.sin(t * 40) * 0.015 * t; // building vibration
        flame.visible = false;
        return;
      }
      if (!ignited) { ignited = true; audio.play('rumble', rocket.position, 1); bubbles.forEach((b) => (b.visible = false)); }
      const f = clamp01((t - 3.2) / 6.0);
      const climb = f * f * 56;                           // accelerating climb
      rocket.position.set(rocketHome.x, rocketHome.y + climb, rocketHome.z);
      rocket.rotation.z = -f * 0.25;                       // lean into the sky
      // flame flicker
      flame.visible = true;
      flame.scale.set(0.8 + Math.random() * 0.4, 1 + Math.random() * 0.6, 0.8 + Math.random() * 0.4);
      // exhaust + smoke at the nozzle
      const ex = rocket.position.y - 1.0;
      if (t < 8.6) {
        parts.emit(3, rocket.position.x, ex, rocket.position.z, { color: ['#fff3b0', '#ffb24a', '#ff6a2a'], speed: 1.2, up: -3, size: 0.3, life: 0.5, g: -2, jitter: 0.3 });
        if (f < 0.5) parts.emit(2, rocket.position.x, rocketHome.y - 0.1, rocket.position.z, { color: ['#c9c7c0', '#9a988e', '#e2e0d8'], speed: 3.5 * (1 - f), up: 0.6, size: 0.5, life: 1.4, g: -0.4, drag: 1.2, jitter: 1.2 });
      }
    }, () => { rocket.position.copy(rocketHome); rocket.rotation.z = 0; flame.visible = false; bubbles.forEach((b) => (b.visible = false)); });
  }
  addItem('rocket', rocket, launch);

  // ---------------------------------------------------------------- domed habitat (glowing)
  const winMat = new THREE.MeshLambertMaterial({ color: '#2a2f3a', emissive: C('#ffd36a'), emissiveIntensity: 0.4, flatShading: true });
  const lightMat = new THREE.MeshBasicMaterial({ color: '#fff0b8', fog: false });
  function makeHabitat() {
    const g = new THREE.Group();
    // dome
    const dome = prep(new THREE.SphereGeometry(2.1, 16, 10, 0, TAU, 0, Math.PI / 2));
    paint(dome, (c) => jit(C('#d7d9de'), 0.05));
    dome.computeVertexNormals();
    g.add(mesh(dome, flatMat, true, false));
    // base ring
    g.add(model(tube('#b4b7bd', 2.15, 2.25, 0.5, 0, 0.25, 0)));
    // an airlock tunnel
    g.add(model(tube('#c6c8cd', 0.6, 0.6, 1.8, 2.3, 0.7, 0).rotateZ(Math.PI / 2)));
    g.add(model(tube('#9fa2a8', 0.68, 0.68, 0.25, 3.2, 0.7, 0).rotateZ(Math.PI / 2)));
    // glowing windows around the base
    const wins = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + 0.2;
      if (Math.abs(a - 0) < 0.4) continue; // skip where the tunnel is
      wins.push(prep(new THREE.BoxGeometry(0.32, 0.5, 0.12)).translate(Math.cos(a) * 2.15, 0.62, Math.sin(a) * 2.15));
    }
    g.add(new THREE.Mesh(mergeGeometries(wins), winMat));
    // a beacon light on top
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), lightMat);
    beacon.position.set(0, 2.25, 0);
    g.add(beacon);
    g.userData.beacon = beacon;
    return g;
  }
  const habitat = place(makeHabitat(), -8, -2, 0.1);
  habitat.rotation.y = 0.6;
  function pokeHabitat() {
    if (sched.has('hab')) return;
    audio.play('ping', habitat.position, 0.7, 0.8);
    sched.play('hab', 1.6, (k) => {
      // ripple the window glow brighter and back
      const b = 1 + Math.sin(k * Math.PI) * 1.6;
      winMat.emissiveIntensity = baseHabGlow * b;
      habitat.userData.beacon.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.6);
    }, () => { winMat.emissiveIntensity = baseHabGlow; habitat.userData.beacon.scale.setScalar(1); });
  }
  addItem('habitat', habitat, pokeHabitat);

  // ---------------------------------------------------------------- rover
  function makeRover() {
    const g = new THREE.Group();
    const body = model(
      box('#d9dbe0', 1.3, 0.35, 0.8, 0, 0.5, 0),
      box('#c2c4ca', 0.9, 0.28, 0.7, 0.1, 0.78, 0),
      box('#2b3a5c', 0.5, 0.22, 0.6, 0.35, 0.82, 0),          // windshield
      tube('#9fa2a8', 0.03, 0.03, 0.5, -0.5, 0.95, 0),        // mast
    );
    g.add(body);
    // small dish on the mast
    g.add(model(cone('#e8eaee', 0.22, 0.14, 10, -0.5, 1.22, 0).rotateX(-0.5)));
    // wheels
    const wheels = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 0, 1]) {
      const w = prep(new THREE.CylinderGeometry(0.26, 0.26, 0.16, 10), C('#2a2c30'));
      w.rotateX(Math.PI / 2);
      w.translate(sx * 0.52, 0.26, sz * 0.42);
      wheels.push(w);
    }
    g.add(mesh(mergeGeometries(wheels), flatMat));
    return g;
  }
  const ROVER = { x: 2, z: 7 };
  const rover = place(makeRover(), ROVER.x, ROVER.z, 0);
  const roverHome = rover.position.clone();
  rover.rotation.y = -0.4;
  function driveRover() {
    if (sched.has('rover')) return;
    audio.play('motor', rover.position, 0.8);
    sched.play('rover', 8, (k, t) => {
      // a gentle loop out across the regolith and back
      const a = smoothstep(0.05, 0.95, k) * TAU;
      const cx = ROVER.x + 4, cz = ROVER.z + 1, R = 4.2;
      const x = cx + Math.cos(a + Math.PI) * R, z = cz + Math.sin(a + Math.PI) * R;
      const y = heightAt(x, z);
      rover.position.set(x, y, z);
      // face travel direction
      const dx = -Math.sin(a + Math.PI), dz = Math.cos(a + Math.PI);
      rover.rotation.y = Math.atan2(dx, dz);
      rover.rotation.z = Math.sin(t * 13) * 0.03; // bump
      if (Math.random() < 0.5) parts.emit(1, x - dx * 0.5, y + 0.1, z - dz * 0.5, { color: ['#b7b6b0', '#9a988e', '#c7c6bf'], speed: 0.8, up: 0.8, size: 0.14, life: 1.0, g: 0.6, drag: 0.8, jitter: 0.5 });
    }, () => { rover.position.copy(roverHome); rover.rotation.set(0, -0.4, 0); });
  }
  addItem('rover', rover, driveRover);

  // ---------------------------------------------------------------- tracking dish / antenna
  function makeDish() {
    const g = new THREE.Group();
    // tripod base
    g.add(model(
      box('#565a63', 0.14, 1.6, 0.14, 0, 0.8, 0),
      tube('#4a4e58', 0.5, 0.6, 0.2, 0, 0.1, 0),
    ));
    const head = new THREE.Group();
    head.position.set(0, 1.7, 0);
    // parabolic dish from an open cone
    const dish = prep(new THREE.ConeGeometry(1.1, 0.5, 16, 1, true));
    paint(dish, (c) => jit(C('#e6e8ec'), 0.04));
    dish.computeVertexNormals();
    const dm = mesh(dish, flatMat2);
    dm.rotation.x = -Math.PI / 2 + 0.5;
    dm.position.y = 0.3;
    head.add(dm);
    // feed horn
    head.add(model(tube('#9fa2a8', 0.04, 0.04, 0.5, 0, 0.55, 0.3).rotateX(0.5)));
    // blinking status light
    const blink = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 5), new THREE.MeshBasicMaterial({ color: '#ff5a4a', fog: false }));
    blink.position.set(0.3, 0.1, 0);
    head.add(blink);
    g.add(head);
    g.userData = { head, blink };
    return g;
  }
  const dish = place(makeDish(), 13, 6, 0);
  function pingDish() {
    if (sched.has('dish')) return;
    audio.play('ping', dish.position, 0.9, 1);
    const h = dish.userData.head, y0 = h.rotation.y;
    sched.play('dish', 2.6, (k, t) => {
      h.rotation.y = y0 + smoothstep(0, 1, k) * TAU * 1.5;
      h.rotation.x = Math.sin(k * Math.PI) * 0.3;
      dish.userData.blink.visible = Math.sin(t * 16) > 0;
      if (Math.abs(t - 1.3) < 0.03) audio.play('ping', dish.position, 0.7, 1.4);
    }, () => { h.rotation.set(0, y0, 0); dish.userData.blink.visible = true; });
  }
  addItem('dish', dish, pingDish);

  // ---------------------------------------------------------------- solar panels
  function makeSolar() {
    const g = new THREE.Group();
    g.add(model(box('#565a63', 0.12, 1.3, 0.12, 0, 0.65, 0), tube('#4a4e58', 0.3, 0.38, 0.16, 0, 0.08, 0)));
    const wing = new THREE.Group();
    wing.position.y = 1.3;
    for (const sx of [-1, 1]) {
      const panel = prep(new THREE.BoxGeometry(1.4, 0.06, 1.0));
      paint(panel, (c) => {
        if (c.y > 0.02) {
          const cell = (Math.floor((c.x + 10) / 0.35) + Math.floor((c.z + 10) / 0.35)) % 2;
          return cell ? C('#1d3f7a') : C('#2b5aa8');
        }
        return C('#9a9ca2');
      });
      panel.translate(sx * 0.95, 0, 0);
      wing.add(mesh(panel, flatMat2));
    }
    g.add(wing);
    g.userData.wing = wing;
    return g;
  }
  const solar = place(makeSolar(), -2, -9, 0);
  let solarTilted = false;
  function tiltSolar() {
    if (sched.has('solar')) return;
    audio.play('servo', solar.position, 0.7);
    const w = solar.userData.wing, from = w.rotation.x, to = solarTilted ? 0 : -0.7;
    solarTilted = !solarTilted;
    sched.play('solar', 1.2, (k) => {
      w.rotation.x = lerp(from, to, smoothstep(0, 1, k));
      w.rotation.y = Math.sin(k * Math.PI) * 0.25;
    }, () => { w.rotation.set(to, 0, 0); });
  }
  addItem('solar', solar, tiltSolar);

  // ---------------------------------------------------------------- flag + astronaut
  function makeFlag() {
    const g = new THREE.Group();
    g.add(model(tube('#d4d6da', 0.03, 0.03, 2.2, 0, 1.1, 0)));
    const cloth = new THREE.PlaneGeometry(1.1, 0.7, 6, 3);
    cloth.translate(0.55, 1.85, 0);
    paint(cloth, (c) => (Math.floor((c.x) / 0.18) % 2 ? C('#d63a2f') : C('#e8e8ea')));
    const cm = mesh(cloth, flatMat2, true, false);
    g.add(cm);
    g.userData = { cloth: cm, base: cloth.attributes.position.array.slice() };
    return g;
  }
  const flag = place(makeFlag(), 3.5, 2.5, 0);
  function waveFlag(force = 1) {
    const cm = flag.userData.cloth, p = cm.geometry.attributes.position, base = flag.userData.base;
    if (!sched.has('flag')) audio.play('servo', flag.position, 0.4, 1.4);
    sched.play('flag', 2.4, (k, t) => {
      const amp = Math.sin(k * Math.PI) * 0.22 * force;
      for (let i = 0; i < p.count; i++) {
        const x = base[i * 3];
        p.setZ(i, Math.sin(x * 5 - t * 9) * amp * (x / 1.1));
      }
      p.needsUpdate = true;
    }, () => { for (let i = 0; i < p.count; i++) p.setZ(i, 0); p.needsUpdate = true; });
  }
  addItem('flag', flag, () => waveFlag(1));

  function makeAstronaut() {
    const g = new THREE.Group();
    g.add(model(
      box('#f2f3f5', 0.42, 0.55, 0.3, 0, 0.75, 0),          // torso
      tube('#e8e9eb', 0.2, 0.22, 0.4, 0, 0.3, 0),           // hips/legs base
      box('#e8e9eb', 0.16, 0.5, 0.18, -0.12, 0.05, 0),      // leg
      box('#e8e9eb', 0.16, 0.5, 0.18, 0.12, 0.05, 0),       // leg
      box('#c9cace', 0.5, 0.42, 0.28, 0, 1.0, -0.12),       // backpack
    ));
    // helmet
    const helm = model(blob('#f6f7f9', 0.26, 0.28, 0.26, 0, 1.15, 0));
    g.add(helm);
    // gold visor
    const visor = prep(new THREE.SphereGeometry(0.2, 10, 8), C('#d9a62a'));
    const vm = new THREE.Mesh(visor, new THREE.MeshLambertMaterial({ color: '#d9a62a', emissive: C('#6a4a0a'), emissiveIntensity: 0.4, flatShading: true }));
    vm.position.set(0, 1.15, 0.14);
    vm.scale.set(1, 0.8, 0.6);
    g.add(vm);
    // arms (the right one waves)
    const arm = new THREE.Group();
    arm.position.set(0.26, 0.95, 0);
    arm.add(model(tube('#f2f3f5', 0.08, 0.09, 0.5, 0, -0.2, 0), blob('#e8e9eb', 0.1, 0.1, 0.1, 0, -0.45, 0)));
    g.add(arm);
    const armL = new THREE.Group();
    armL.position.set(-0.26, 0.95, 0);
    armL.add(model(tube('#f2f3f5', 0.08, 0.09, 0.5, 0, -0.2, 0), blob('#e8e9eb', 0.1, 0.1, 0.1, 0, -0.45, 0)));
    g.add(armL);
    g.userData = { arm, armL };
    return g;
  }
  const ASTRO = { x: 5, z: 3 };
  const astronaut = place(makeAstronaut(), ASTRO.x, ASTRO.z, 0);
  const astroHome = astronaut.position.clone();
  astronaut.rotation.y = -1.0;
  function hopAstronaut() {
    if (sched.has('astro')) return;
    audio.play('beep', astronaut.position, 0.5, 1.5);
    const a = astronaut.userData;
    sched.play('astro', 4.5, (k, t) => {
      astronaut.rotation.y = faceCamera(camera, astronaut.position.x, astronaut.position.z);
      // three slow low-gravity hops toward the flag, then wave
      if (k < 0.7) {
        const seg = (k / 0.7) * 3, n = Math.floor(seg), f = seg - n;
        const from = n, to = Math.min(n + 1, 3);
        const t0 = lerp(0, 1, from / 3), t1 = lerp(0, 1, to / 3);
        const tx = lerp(ASTRO.x, flag.position.x - 1, lerp(t0, t1, f));
        const tz = lerp(ASTRO.z, flag.position.z + 0.5, lerp(t0, t1, f));
        const y = heightAt(tx, tz) + Math.sin(f * Math.PI) * 1.3; // floaty arc
        astronaut.position.set(tx, y, tz);
        a.arm.rotation.z = -0.3; a.armL.rotation.z = 0.3;
        if (f < 0.05 && n < 3) { /* touchdown dust */ parts.emit(6, tx, heightAt(tx, tz) + 0.1, tz, { color: ['#b7b6b0', '#c7c6bf'], speed: 1.2, up: 1.4, size: 0.12, life: 0.8, g: 0.8, jitter: 0.4 }); }
      } else {
        // plant and wave
        a.arm.rotation.z = -2.3 + Math.sin(t * 10) * 0.5;
        waveFlag(1.3);
      }
    }, () => { astronaut.position.copy(astroHome); astronaut.rotation.y = -1.0; a.arm.rotation.z = 0; a.armL.rotation.z = 0; });
  }
  addItem('astronaut', astronaut, hopAstronaut);

  // ---------------------------------------------------------------- aliens in the craters
  function makeAlien() {
    const g = new THREE.Group();
    g.add(model(
      blob('#7fd85a', 0.32, 0.4, 0.3, 0, 0.5, 0),            // head/body
      blob('#6ac348', 0.2, 0.22, 0.2, 0, 0.12, 0),           // base
      tube('#5fb33f', 0.03, 0.03, 0.3, -0.18, 0.95, 0),      // antenna
      tube('#5fb33f', 0.03, 0.03, 0.3, 0.18, 0.95, 0),
      blob('#ffe84a', 0.05, 0.05, 0.05, -0.18, 1.12, 0),     // antenna tips
      blob('#ffe84a', 0.05, 0.05, 0.05, 0.18, 1.12, 0),
      blob('#ffffff', 0.13, 0.15, 0.1, 0, 0.56, 0.22),       // one big eye
      blob('#111318', 0.06, 0.08, 0.05, 0, 0.56, 0.3),       // pupil
    ));
    // a waving arm
    const arm = new THREE.Group();
    arm.position.set(0.28, 0.5, 0);
    arm.add(model(tube('#6ac348', 0.04, 0.05, 0.35, 0, 0.12, 0), blob('#6ac348', 0.07, 0.07, 0.07, 0, 0.3, 0)));
    g.add(arm);
    g.userData = { arm };
    return g;
  }
  const alienMeshes = ALIENS.map((cr) => {
    const al = makeAlien();
    al.position.set(cr.x, heightAt(cr.x, cr.z) - 1.2, cr.z);
    al.visible = false;
    group.add(al);
    return al;
  });
  function popAlien(i) {
    if (sched.has('alien' + i)) return;
    const cr = ALIENS[i], al = alienMeshes[i];
    const bub = hidden(bubble('Hi!', '#0b2235', '#c8ffb0'), group);
    const y0 = heightAt(cr.x, cr.z);
    audio.play('alien', { x: cr.x, z: cr.z }, 0.9);
    sched.play('alien' + i, 4, (k, t) => {
      const s = hold(k, 0.14, 0.86);
      al.visible = bub.visible = s > 0.01;
      if (t < 0.05) al.rotation.y = faceCamera(camera, cr.x, cr.z);
      al.position.set(cr.x, y0 - 1.2 + 1.5 * s, cr.z);
      al.scale.setScalar(Math.max(s, TINY));
      al.userData.arm.rotation.z = -0.6 + Math.sin(t * 11) * 0.7;
      bub.position.set(cr.x, y0 + 1.9 * s, cr.z);
      bub.scale.set(Math.max(2.2 * s, TINY), Math.max(1.1 * s, TINY), 1);
      if (Math.random() < 0.3) parts.emit(1, cr.x + (Math.random() - 0.5) * 1.2, y0 + 0.1, cr.z + (Math.random() - 0.5) * 1.2, { color: ['#b7b6b0', '#c7c6bf'], speed: 0.4, up: 0.6, size: 0.1, life: 0.9, g: 0.4, jitter: 0.3 });
    }, () => { al.visible = false; al.scale.setScalar(1); bub.visible = false; group.remove(bub); bub.material.map.dispose(); bub.material.dispose(); });
  }

  // ---------------------------------------------------------------- Earth tap
  let earthSpin = 0.03;
  function spinEarth() {
    audio.play('chime', null, 0.6);
    if (sched.has('earth')) return;
    sched.play('earth', 2.5, (k) => { earthSpin = 0.03 + Math.sin(k * Math.PI) * 0.9; }, () => { earthSpin = 0.03; });
  }
  addItem('earth', earth, spinEarth);

  // sun disc cycles the time of day
  addItem('sun', sunDisc, cycleTime);

  // ---------------------------------------------------------------- tap raycasting
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), wp = new THREE.Vector3();
  const targets = [groundMesh, ...items.map((i) => i.obj)];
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
      let best = 46;
      for (const it of items) {
        it.obj.getWorldPosition(wp);
        wp.y += 1.0;
        const away = wp.distanceTo(camera.position);
        if (hit && it.name !== 'sun' && it.name !== 'earth' && hit.distance < away - 3) continue;
        wp.project(camera);
        if (wp.z > 1) continue;
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py);
        if (d < best) { best = d; item = it.obj.userData.item; }
      }
    }
    if (item) { item.act(); return item.name; }
    // ground: alien crater, else a dust puff
    if (hit && hit.object === groundMesh) {
      for (let i = 0; i < ALIENS.length; i++) {
        const cr = ALIENS[i];
        if (Math.hypot(hit.point.x - cr.x, hit.point.z - cr.z) < cr.r + 0.6) { popAlien(i); return 'alien' + i; }
      }
      parts.emit(12, hit.point.x, hit.point.y + 0.1, hit.point.z, { color: ['#b7b6b0', '#9a988e', '#c7c6bf'], speed: 1.4, up: 2.2, size: 0.12, life: 0.7, g: 1.2, jitter: 0.5 });
      audio.play('plip', hit.point, 0.5, 0.7);
      return 'regolith';
    }
    return '';
  }

  // ---------------------------------------------------------------- lighting hookup
  let baseHabGlow = 0.4;
  function onLighting(cur) {
    regolithMat.color.copy(cur.colors.ground);
    earthMat.emissiveIntensity = cur.nums.earthGlow;
    baseHabGlow = cur.nums.habGlow;
    if (!sched.has('hab')) winMat.emissiveIntensity = baseHabGlow;
    lightMat.color.copy(cur.colors.disc).lerp(C('#fff0b8'), 0.4);
  }

  // ---------------------------------------------------------------- ambient floating dust
  let dustIn = 1.5;

  return {
    group, presets: PRESETS,
    camera: { pos: [19, 10, 19], target: [0, 2.2, 0], minDistance: 9, maxDistance: 60, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 45, far: 155, color: 'horizon' },
    joins: ['rocket', 'habitat', 'rover', 'dish', 'solar', 'flag', 'astronaut', 'earth', 'alien0', 'alien1', 'sun', 'regolith'],
    sounds: {
      hum: [12, 0.14, 0, (s) => { s.tone({ dur: 12, type: 'sawtooth', f: 46, low: 220, vol: 0.5, env: [[0, 1], [12, 1]] }); s.tone({ dur: 12, type: 'sine', f: 69, vol: 0.3, env: [[0, 1], [12, 1]] }); s.noise({ dur: 12, type: 'lowpass', f: 180, vol: 0.18, env: [[0, 1], [12, 1]] }); }],
      beep: [0.2, 0.5, 0.02, (s) => s.tone({ dur: 0.16, type: 'square', f: 880, low: 2000, vol: 0.5 })],
      ping: [0.9, 0.5, 0.03, (s) => { s.tone({ dur: 0.8, type: 'sine', f: [[0, 1400], [0.1, 1800], [0.8, 1600]], vol: 0.5, env: [[0.02, 1], [0.3, 0.4], [0.8, 0]] }); s.tone({ at: 0.04, dur: 0.4, f: 2400, vol: 0.2 }); }],
      rumble: [3.4, 0.9, 0, (s) => { s.noise({ dur: 3.3, type: 'lowpass', f: [[0, 90], [0.4, 220], [3, 140]], vol: 1, env: [[0.3, 1], [2.4, 0.9], [3.3, 0]] }); s.tone({ dur: 3.3, type: 'sawtooth', f: [[0, 55], [0.5, 70], [3, 48]], low: 400, vol: 0.6, env: [[0.3, 1], [2.6, 0.8], [3.3, 0]] }); }],
      motor: [1.2, 0.4, 0.04, (s) => s.tone({ dur: 1.1, type: 'square', f: [[0, 120], [0.3, 180], [1.1, 130]], low: 700, vol: 0.4, vib: [12, 8], env: [[0.1, 0.8], [1, 0.6], [1.1, 0]] })],
      servo: [0.5, 0.4, 0.05, (s) => s.tone({ dur: 0.45, type: 'sawtooth', f: [[0, 300], [0.4, 520]], low: 1400, vol: 0.4, vib: [40, 30] })],
      alien: [1.3, 0.55, 0.05, (s) => { s.tone({ dur: 1.2, type: 'sine', f: [[0, 500], [0.3, 1300], [0.6, 700], [1.2, 1500]], vol: 0.6, vib: [14, 120], env: [[0.05, 0.9], [1.2, 0]] }); s.tone({ at: 0.1, dur: 0.9, type: 'triangle', f: [[0, 700], [0.9, 1100]], vol: 0.25, vib: [9, 60] }); }],
    },
    loopNames: ['hum'],

    onLighting,
    onTime() { audio.setBeds(['hum']); },
    busy: () => sched.busy(),
    reset() {
      rocket.position.copy(rocketHome); rocket.rotation.z = 0; flame.visible = false;
      bubbles.forEach((b) => (b.visible = false));
      rover.position.copy(roverHome); rover.rotation.set(0, -0.4, 0);
    },
    tap,

    update(dt, t) {
      now = t;
      sched.update(dt);
      parts.step(dt);
      earth.rotation.y += dt * earthSpin;
      // dish idle blink
      if (!sched.has('dish')) dish.userData.blink.visible = Math.sin(t * 2.5) > -0.3;
      // habitat beacon slow pulse
      habitat.userData.beacon.material.color.setScalar(0.8 + Math.sin(t * 2) * 0.2);
      // ambient low-gravity floating dust motes drifting up
      if ((dustIn -= dt) <= 0) {
        dustIn = 0.5 + Math.random() * 1.2;
        const x = (Math.random() - 0.5) * 36, z = (Math.random() - 0.5) * 36;
        parts.emit(1, x, heightAt(x, z) + 0.2 + Math.random() * 1.5, z, { color: ['#b7b6b0', '#c7c6bf', '#9a988e'], speed: 0.15, up: 0.5, size: 0.08, life: 3.5, g: -0.05, drag: 0.4, jitter: 0.4 });
      }
    },

    dispose() {
      parts.dispose();
      disposeObject(group);
      regolithMat.dispose(); earthMat.dispose(); winMat.dispose(); lightMat.dispose();
    },
  };
}
