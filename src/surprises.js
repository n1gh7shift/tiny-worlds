// Everything that happens when you tap something other than the ball.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BALL_R } from './ball.js';
import { createWave, WAVE_TIME } from './wave.js';

export const COCONUT_CHANCE = 0.35; // per tap on a tree
const TAU = Math.PI * 2;

const clamp01 = (k) => Math.min(Math.max(k, 0), 1);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
// 0 -> 1 with a springy overshoot
const pop = (k) => { k = clamp01(k); return k === 0 || k === 1 ? k : 1 + Math.pow(2, -9 * k) * Math.sin((k * 9 - 0.75) * (TAU / 3)); };
// in at `a`, hold, out from `b`
const hold = (k, a, b) => pop(k / a) * (1 - smooth(b, 1, k));
const TINY = 0.001; // never scale to exactly 0: it breaks normals

export function createSurprises(kit) {
  const { scene, camera, C, prep, mesh, flatMat, flatMat2, heightAt, waveH, createBall, obstacles, ball, cycleTime, sfx } = kit; // sfx(name, position, volume, pitch)
  const { palms, boat, towel, castle, castleObstacle, umbrella, rocks, clouds, sunDisc } = kit;
  let now = 0;

  // ------------------------------------------------------------ animations
  const active = new Map();
  const rockAt = (i) => () => rocks[i].obj.position;
  const OPENING = { // sounds that simply start with their animation
    boat: ['boat', () => boat.position], towel: ['carpet'], umbrella: ['umbrella', () => umbrella.position], cloud: ['rain'],
    rock0: ['turtle', rockAt(0)], rock2: ['geyser', rockAt(2)], rock3: ['fuse', rockAt(3)], rock4: ['juggle', rockAt(4)], rock5: ['crab', rockAt(5)],
  };
  function play(key, dur, fn, done) {
    if (active.has(key)) return false;
    active.set(key, { t: 0, dur, fn, done });
    const [sound, pos] = OPENING[key.replace(/\d+$/, (d) => (key.startsWith('cloud') ? '' : d))] || [];
    if (sound) sfx(sound, pos ? pos() : null);
    return true;
  }

  // ------------------------------------------------------------ particles: one draw call for all
  const MAX = 220;
  const pMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), MAX);
  pMesh.frustumCulled = false;
  pMesh.setColorAt(0, C('#ffffff')); // allocates the colour buffer
  scene.add(pMesh);
  const parts = [];
  const mat4 = new THREE.Matrix4();
  function emit(n, x, y, z, o) {
    for (let i = 0; i < n; i++) {
      if (parts.length >= MAX) parts.shift();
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
  function stepParticles(dt) {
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
  const splash = (x, z, n = 18, big = 1) => { sfx('splash', { x, z }, Math.min(0.3 + n / 40, 1), 1.3 - big * 0.3); drops(x, z, n, big); };
  const drops = (x, z, n, big) => emit(n, x, waveH(x, z, now) + 0.1, z,
    { color: ['#ffffff', '#cfeff5', '#8fd6e2'], speed: 2 * big, up: 5 * big, size: 0.13 * big, life: 0.8 });
  const sandPuff = (x, z, n = 12, big = 1) => emit(n, x, heightAt(x, z) + 0.1, z,
    { color: ['#efd9a6', '#d6b679', '#e4c98f'], speed: 1.6 * big, up: 3 * big, size: 0.1 * big, life: 0.6 });

  // ------------------------------------------------------------ model helpers
  const blob = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 1), C(color)).scale(sx, sy, sz).translate(x, y, z);
  const box = (color, sx, sy, sz, x, y, z) => prep(new THREE.BoxGeometry(sx, sy, sz), C(color)).translate(x, y, z);
  const tube = (color, r1, r0, h, x, y, z) => prep(new THREE.CylinderGeometry(r1, r0, h, 7), C(color)).translate(x, y, z);
  const model = (...g) => mesh(mergeGeometries(g), flatMat2);
  function hidden(obj, parent = scene) { obj.visible = false; parent.add(obj); return obj; }
  const faceCamera = (x, z) => Math.atan2(camera.position.x - x, camera.position.z - z);

  // Pixels-on-a-card speech bubble
  function bubble(text) {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 128;
    const g = cv.getContext('2d');
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.ellipse(128, 52, 120, 48, 0, 0, TAU);
    g.fill();
    g.beginPath(); // separate shape, or the overlap with the oval becomes a hole
    g.moveTo(100, 90); g.lineTo(118, 126); g.lineTo(142, 92);
    g.fill();
    g.fillStyle = '#0b2235';
    g.font = 'bold 48px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 128, 54);
    const map = new THREE.CanvasTexture(cv);
    map.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, fog: false, depthWrite: false }));
    s.renderOrder = 1; // after the sea, or its clear corners would punch a box in the water
    s.scale.set(3.2, 1.6, 1);
    return s;
  }

  // ------------------------------------------------------------ trees and coconuts
  const nuts = [];
  for (let i = 0; i < 6; i++) nuts.push({ mesh: hidden(model(blob('#5a3d22', 0.24, 0.26, 0.24, 0, 0, 0), blob('#3d2814', 0.07, 0.07, 0.07, 0, 0.2, 0.1))), body: null, age: 0 });
  const wp = new THREE.Vector3(), axis = new THREE.Vector3(), quat = new THREE.Quaternion();
  function dropCoconut(i) {
    const nut = nuts.find((n) => !n.body);
    if (!nut) return;
    const p = palms[i];
    p.userData.crown.getWorldPosition(wp);
    // Fall on the side facing the middle of the island, clear of the trunk.
    const a = Math.atan2(-wp.z, -wp.x) + (Math.random() - 0.5) * 1.6;
    nut.body = createBall({ heightAt, waveH, obstacles, x: 0, z: 0, radius: 0.25,
      onHit: (what, speed) => sfx({ sand: 'thud', thing: 'knock', water: 'splash' }[what], nut.body.state, Math.min(speed / 7, 1)) });
    sfx('drop', wp);
    Object.assign(nut.body.state, { x: wp.x + Math.cos(a) * 0.75, y: wp.y - 0.3, z: wp.z + Math.sin(a) * 0.75 });
    nut.body.kick(Math.cos(a) * 0.8, 0, Math.sin(a) * 0.8);
    nut.age = 0;
    nut.mesh.visible = true;
    nut.mesh.scale.setScalar(1);
  }
  function stepNuts(dt) {
    for (const n of nuts) {
      if (!n.body) continue;
      n.age += dt;
      n.body.update(dt, now);
      const b = n.body.state, v = Math.hypot(b.vx, b.vz);
      n.mesh.position.set(b.x, b.y, b.z);
      if (b.moving && v > 0.01) n.mesh.quaternion.premultiply(quat.setFromAxisAngle(axis.set(b.vz / v, 0, -b.vx / v), (v * dt) / 0.25));
      n.mesh.scale.setScalar(Math.max(1 - smooth(13, 14, n.age), TINY));
      if (n.age > 14) { n.body = null; n.mesh.visible = false; }
    }
  }
  function rustle(i, force) {
    const u = palms[i].userData;
    u.shake = 0.16;
    u.crown.getWorldPosition(wp);
    sfx('rustle', wp);
    emit(10, wp.x, wp.y - 0.4, wp.z, { color: ['#53a646', '#3d8c36', '#8fbf4a'], speed: 1.4, up: 0.5, size: 0.13, life: 1.8, g: 1.6, drag: 0.6, jitter: 2.6 });
    if (force || Math.random() < COCONUT_CHANCE) dropCoconut(i);
  }

  // ------------------------------------------------------------ boat: a sailor pops up to say hello
  const sailor = hidden(new THREE.Group(), boat);
  sailor.position.set(-0.75, 0.45, 0);
  sailor.add(model(
    box('#ffffff', 0.5, 0.35, 0.32, 0, 0.18, 0), box('#24406b', 0.52, 0.12, 0.34, 0, 0.4, 0), box('#ffffff', 0.5, 0.18, 0.32, 0, 0.55, 0),
    blob('#e8b48c', 0.24, 0.26, 0.24, 0, 0.88, 0), blob('#222222', 0.035, 0.045, 0.03, -0.09, 0.93, 0.22), blob('#222222', 0.035, 0.045, 0.03, 0.09, 0.93, 0.22),
    blob('#d9534a', 0.08, 0.025, 0.03, 0, 0.8, 0.22), tube('#ffffff', 0.27, 0.22, 0.13, 0, 1.13, 0), box('#24406b', 0.4, 0.04, 0.2, 0, 1.08, 0.2)));
  const arms = [-1, 1].map((side) => {
    const g = new THREE.Group();
    g.position.set(side * 0.27, 0.6, 0);
    g.add(model(tube('#ffffff', 0.07, 0.08, 0.4, 0, 0.2, 0), blob('#e8b48c', 0.09, 0.09, 0.09, 0, 0.46, 0)));
    sailor.add(g);
    return g;
  });
  const ahoy = hidden(bubble('Ahoy!'), boat);
  function hail() {
    play('boat', 6, (k, t) => {
      const s = hold(k, 0.1, 0.9);
      sailor.visible = ahoy.visible = true;
      wp.copy(camera.position); boat.worldToLocal(wp);
      sailor.rotation.y = Math.atan2(wp.x + 0.75, wp.z);
      sailor.scale.setScalar(Math.max(2.3 * s, TINY));
      sailor.position.y = 0.45 + Math.abs(Math.sin(t * 5)) * 0.18 * s;
      arms[0].rotation.z = 0.7 + Math.sin(t * 11) * 0.45;
      arms[1].rotation.z = -0.7 + Math.sin(t * 11) * 0.45;
      ahoy.position.set(-0.75, 5, 0);
      ahoy.scale.set(Math.max(4 * s, TINY), Math.max(2 * s, TINY), 1);
    }, () => { sailor.visible = ahoy.visible = false; });
  }

  // ------------------------------------------------------------ towel: magic carpet
  const tHome = towel.position.clone();
  const tPos = towel.geometry.attributes.position, tBase = tPos.array.slice();
  const a0 = Math.atan2(tHome.z, tHome.x), r0 = Math.hypot(tHome.x, tHome.z);
  let yaw0 = -a0 - towel.userData.rot;
  yaw0 -= Math.round(yaw0 / TAU) * TAU;
  towel.rotation.order = 'YXZ';
  function ripple(amount) {
    for (let i = 0; i < tPos.count; i++) {
      const x = tBase[i * 3], y = tBase[i * 3 + 1], z = tBase[i * 3 + 2];
      tPos.setY(i, y + amount * Math.sin(z * 3.2 - now * 9 + x) * 0.13);
    }
    tPos.needsUpdate = true;
  }
  function flyCarpet() {
    const ok = play('towel', 11, (k, t) => {
      const s = smooth(0.06, 0.24, k) * (1 - smooth(0.78, 0.95, k)); // out on the big circle
      const lift = smooth(0, 0.16, k) * (1 - smooth(0.82, 1, k));
      const turn = smooth(0.06, 0.95, k) * TAU * 2;
      const a = a0 + turn, r = lerp(r0, 11.2, s);
      towel.position.set(Math.cos(a) * r, tHome.y + lift * (3.0 + Math.sin(t * 1.7) * 0.6), Math.sin(a) * r);
      towel.rotation.set(-0.15 * s + Math.sin(t * 2.3) * 0.08 * lift, -turn + yaw0 * lift, 0.4 * s);
      ripple(lift);
      if (lift > 0.3 && Math.random() < 0.6) emit(1, towel.position.x, towel.position.y - 0.1, towel.position.z,
        { color: ['#ffe27a', '#fff6c9', '#ffb0e0'], speed: 0.4, size: 0.12, life: 1.1, g: 0.8, jitter: 1 });
    }, () => { towel.position.copy(tHome); towel.rotation.set(0, 0, 0); ripple(0); sandPuff(tHome.x, tHome.z); sfx('sand', tHome); });
    if (ok) sandPuff(tHome.x, tHome.z);
  }

  // ------------------------------------------------------------ sandcastle: bigger, bigger, wave, start again
  const SAND = '#d6b679', SAND2 = '#c9a768';
  const tower = (x, z, h, r) => [tube(SAND, r * 0.85, r, h, x, h / 2, z), prep(new THREE.ConeGeometry(r * 1.05, r * 1.4, 7), C(SAND2)).translate(x, h + r * 0.7, z)];
  const wings = hidden(model(...tower(-1.2, 0, 1.0, 0.26), ...tower(1.2, 0, 1.0, 0.26), ...tower(0, -1.2, 1.0, 0.26), ...tower(0, 1.2, 1.0, 0.26)), castle);
  const flag = prep(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 3.55, 0, 0, 3.15, 0, 0.6, 3.35, 0], 3)).setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3)), C('#e53935'));
  const spire = hidden(model(...tower(0, 0, 2.5, 0.34), tube('#6b4b2a', 0.02, 0.02, 0.8, 0, 3.2, 0), flag,
    ...tower(-0.95, -0.95, 1.5, 0.24), ...tower(0.95, -0.95, 1.5, 0.24), ...tower(-0.95, 0.95, 1.5, 0.24), ...tower(0.95, 0.95, 1.5, 0.24)), castle);
  const SIZES = [1, 1.2, 1.4];
  let stage = 0;
  const cx = castle.position.x, cz = castle.position.z, ca = Math.atan2(cz, cx);

  const wave = createWave({ scene, heightAt, bearing: ca, C, castle });

  function setCastle(size, squash = 1) {
    castle.scale.set(size, Math.max(size * squash, TINY), size);
    const h = castle.scale.y * (stage === 2 ? 3 : 1.3);
    castleObstacle.y1 = castleObstacle.y0 + Math.max(h, 0.1);
    castleObstacle.r = 1.05 * size * (squash < 0.2 ? 0.05 : 1);
  }
  function tapCastle() {
    if (active.has('castle')) return;
    if (stage < 2) {
      const from = SIZES[stage], to = SIZES[++stage], extra = stage === 1 ? wings : spire;
      extra.visible = true;
      sandPuff(cx, cz, 24, 1.4);
      sfx('build' + stage, castle.position);
      play('castle', 0.9, (k) => { setCastle(lerp(from, to, pop(k))); extra.scale.set(1, Math.max(pop(k), TINY), 1); });
      return;
    }
    const REBUILD = WAVE_TIME + 0.3, END = REBUILD + 2;
    let hit = false, crashed = false, built = false, prev = 0;
    const cosA = Math.cos(ca), sinA = Math.sin(ca), reach = Math.hypot(cx, cz);
    sfx('wave', castle.position);
    play('castle', END, (k, t) => {
      const dt = t - prev;
      prev = t;
      if (t < REBUILD) {
        wave.update(t, dt);
        const { height, breaking, lat } = wave.crest(), d = wave.front();
        // Spray torn off the lip, then foam along the leading edge of the wash
        if (breaking > 0.5) spray(3, d - 1, height + 0.2, lat, 1.6, 2.2);
        else if (hit && t < WAVE_TIME - 1.2 && Math.random() < 0.6) spray(2, d - 1.9, 0.25, lat, 0.7, 1.2);
        if (!hit && wave.reached(reach + 1.9)) { // swap the solid castle for blocks as the water arrives
          hit = true;
          wave.shatter();
          castle.visible = false;
          castleObstacle.y1 = castleObstacle.y0 + 0.05;
          castleObstacle.r = 0.05;
        }
        if (hit && !crashed && wave.reached(reach + 0.6)) {
          crashed = true;
          sfx('crumble', castle.position);
          emit(45, cx, 1.4, cz, { color: ['#ffffff', '#e6f8fa', '#8fd6e2'], speed: 4.5, up: 8.5, size: 0.2, life: 1.1, jitter: 2 });
          sandPuff(cx, cz, 25, 2);
        }
        if (hit) wave.stepRubble(dt);
        // Anything loose on the beach goes with it
        if (wave.carry(ball.state, BALL_R, dt, 4)) ball.state.moving = true;
        for (const n of nuts) if (n.body && wave.carry(n.body.state, 0.25, dt, 4)) n.body.state.moving = true;
        return;
      }
      if (!built) {
        built = true;
        sfx('rebuild', castle.position);
        wave.clear();
        stage = 0;
        wings.visible = spire.visible = false;
        castle.visible = true;
        sandPuff(cx, cz, 30, 1.3);
      }
      // Sand is thrown up as it is rebuilt from the bottom
      const b = clamp01((t - REBUILD) / 1.6);
      if (b < 0.6 && Math.random() < 0.5) sandPuff(cx + (Math.random() - 0.5) * 2, cz + (Math.random() - 0.5) * 2, 3, 1.1);
      setCastle(1, b < 0.7 ? 0.9 * smooth(0, 0.7, b) + Math.sin(b * 60) * 0.02 : 0.9 + 0.1 * pop((b - 0.7) / 0.3));
    }, () => { wave.clear(); castle.visible = true; setCastle(1); });
    function spray(n, d, y, lat, speed, up) {
      for (let i = 0; i < n; i++) {
        const u = (Math.random() * 2 - 1) * 0.85, a = d + u * u * 1.6;
        const x = cosA * a - sinA * u * lat, z = sinA * a + cosA * u * lat;
        emit(1, x, Math.max(heightAt(x, z), 0) + y * (1 - u * u * 0.5), z, { color: ['#ffffff', '#e6f8fa'], speed, up, size: 0.15, life: 0.7 });
      }
    }
  }

  // ------------------------------------------------------------ rocks
  const R = rocks.map(({ obj, a, s }) => ({ obj, s, a, x: obj.position.x, y: obj.position.y, z: obj.position.z, ry: obj.rotation.y, ix: -Math.cos(a), iz: -Math.sin(a) }));
  const restore = (r) => { r.obj.position.set(r.x, r.y, r.z); r.obj.rotation.set(0, r.ry, 0); r.obj.scale.setScalar(1); r.obj.visible = true; };
  const rattle = (r, t, amt) => { r.obj.rotation.x = Math.sin(t * 38) * amt; r.obj.rotation.z = Math.cos(t * 31) * amt; };

  // 0: not a rock at all, but a turtle having a nap
  const turtle = hidden(new THREE.Group());
  const tHead = new THREE.Group();
  tHead.add(model(tube('#5f9e4a', 0.16, 0.2, 0.5, 0, 0.1, 0).rotateX(0.9), blob('#6fb356', 0.3, 0.26, 0.34, 0, 0.35, 0.4),
    blob('#ffffff', 0.09, 0.1, 0.07, -0.16, 0.48, 0.62), blob('#ffffff', 0.09, 0.1, 0.07, 0.16, 0.48, 0.62),
    blob('#1b1b1b', 0.045, 0.06, 0.04, -0.17, 0.48, 0.69), blob('#1b1b1b', 0.045, 0.06, 0.04, 0.17, 0.48, 0.69)));
  tHead.position.set(0, 0.1, 1.05);
  turtle.add(tHead);
  const flippers = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([sx, sz]) => {
    const g = new THREE.Group();
    g.position.set(sx * 0.75, -0.1, sz * 0.65);
    g.add(model(blob('#5f9e4a', 0.5, 0.1, 0.24, sx * 0.4, 0, 0)));
    g.rotation.y = -sx * sz * 0.5;
    turtle.add(g);
    return g;
  });
  function wakeTurtle(r) {
    play('rock0', 6.5, (k, t) => {
      const s = hold(k, 0.14, 0.88);
      turtle.visible = true;
      if (t < 0.02) turtle.rotation.y = faceCamera(r.x, r.z);
      const step = Math.sin(t * 7) * s;
      turtle.position.set(r.x, r.y + 0.3 * s, r.z);
      turtle.scale.setScalar(Math.max(s * 1.15, TINY));
      tHead.rotation.set(Math.sin(t * 2) * 0.12, Math.sin(t * 1.6) * 0.6, 0);
      flippers.forEach((f, i) => { f.rotation.z = (i % 2 ? -1 : 1) * 0.25 + (i === 0 || i === 3 ? step : -step) * 0.35; });
      r.obj.position.y = r.y + 0.45 * s;
      r.obj.rotation.z = step * 0.07;
    }, () => { turtle.visible = false; restore(r); });
  }

  // 1: skims itself out to sea, then drops back out of the sky
  function skipStone(r) {
    let last = 0, landed = false, falling = false;
    splash(r.x, r.z, 10);
    play('rock1', 5, (k, t) => {
      const ox = -r.ix, oz = -r.iz;
      if (t < 2.6) {
        const hops = 5, q = t / 2.6 * hops, n = Math.floor(q), f = q - n;
        const d = q * 3.4;
        r.obj.position.set(r.x + ox * d, lerp(r.y, 0.1, Math.min(q, 1)) + Math.sin(f * Math.PI) * (2.2 - n * 0.4), r.z + oz * d);
        r.obj.rotation.y = r.ry + t * 14;
        if (n !== last) { last = n; sfx('plip', r.obj.position, 1, 0.9 + n * 0.12); splash(r.obj.position.x, r.obj.position.z, 14); }
      } else if (t < 3.6) {
        if (last !== 9) { last = 9; splash(r.obj.position.x, r.obj.position.z, 24, 1.3); }
        r.obj.visible = false;
      } else {
        r.obj.visible = true;
        if (!falling) { falling = true; sfx('whistle', r); }
        const f = clamp01((t - 3.6) / 0.7);
        r.obj.position.set(r.x, r.y + 13 * (1 - f * f), r.z);
        if (f === 1 && !landed) { landed = true; sfx('thud', r, 1, 0.7); splash(r.x, r.z, 22, 1.2); sandPuff(r.x, r.z, 10); }
        if (f === 1) r.obj.scale.set(1.2 - 0.2 * pop((t - 4.3) / 0.6), 0.7 + 0.3 * pop((t - 4.3) / 0.6), 1.2 - 0.2 * pop((t - 4.3) / 0.6));
      }
    }, () => restore(r));
  }

  // 2: it was plugging a geyser
  function geyser(r) {
    play('rock2', 5.5, (k, t) => {
      if (t < 0.9) { rattle(r, t, 0.1 * t); return; }
      const up = pop((t - 0.9) / 0.9) * (1 - smooth(3.9, 4.5, t));
      r.obj.position.y = r.y + up * (4.6 + Math.sin(t * 6) * 0.35);
      r.obj.rotation.set(0, r.ry + (t - 0.9) * 3 * (t < 4.2 ? 1 : 0), Math.sin(t * 5) * 0.2 * up);
      if (t < 4) emit(4, r.x, 0.1, r.z, { color: ['#ffffff', '#d9f4f8', '#8fd6e2'], speed: 0.7, up: 10.5, size: 0.2, life: 0.95, jitter: 0.4 });
    }, () => { restore(r); splash(r.x, r.z, 16); });
  }

  // 3: a firework
  const SHOWS = [['#ff5a5a', '#ffd27a'], ['#6ad1ff', '#ffffff'], ['#8dff8a', '#fff27a'], ['#ff8af0', '#b48aff']];
  function firework(r) {
    let burst = 0;
    play('rock3', 5, (k, t) => {
      const top = 11;
      if (t < 0.7) { rattle(r, t, 0.15); emit(1, r.x, r.y, r.z, { color: '#ffb347', speed: 1.2, up: 1, size: 0.1, life: 0.4 }); return; }
      if (t < 1.9) {
        const f = (t - 0.7) / 1.2;
        r.obj.position.y = r.y + (top - r.y) * f * f;
        r.obj.rotation.y = r.ry + t * 20;
        emit(2, r.x, r.obj.position.y - 0.4, r.z, { color: ['#ffb347', '#ffe27a', '#dddddd'], speed: 0.5, up: -1, size: 0.14, life: 0.6, g: 0 });
        return;
      }
      r.obj.visible = false;
      const n = Math.min(Math.floor((t - 1.9) / 0.45) + 1, 4);
      if (n > burst) {
        const a = burst * 2.1, d = burst ? 2.6 : 0;
        emit(42, r.x + Math.cos(a) * d, top + (burst % 2), r.z + Math.sin(a) * d, { sphere: true, color: SHOWS[burst], speed: 6, size: 0.2, life: 1.3, g: 2.5, drag: 1.4 });
        sfx('bang', { x: r.x + Math.cos(a) * d, y: top, z: r.z + Math.sin(a) * d }, 1 - burst * 0.08);
        burst = n;
      }
      if (t > 4.2) { r.obj.visible = true; r.obj.position.y = r.y; r.obj.rotation.y = r.ry; r.obj.scale.setScalar(Math.max(pop((t - 4.2) / 0.8), TINY)); }
    }, () => restore(r));
  }

  // 4: an octopus juggles it
  const octo = hidden(new THREE.Group());
  octo.add(model(blob('#8e4fc4', 0.75, 0.8, 0.75, 0, 0.3, 0), blob('#ffffff', 0.17, 0.2, 0.12, -0.28, 0.5, 0.62), blob('#ffffff', 0.17, 0.2, 0.12, 0.28, 0.5, 0.62),
    blob('#1b1b1b', 0.08, 0.11, 0.07, -0.28, 0.5, 0.73), blob('#1b1b1b', 0.08, 0.11, 0.07, 0.28, 0.5, 0.73)));
  const tentacles = [];
  for (let i = 0; i < 6; i++) {
    const segs = [];
    for (let j = 0; j < 6; j++) {
      const f = j / 6;
      segs.push(prep(new THREE.CylinderGeometry(0.2 * (1 - f) + 0.02, 0.2 * (1 - f) + 0.06, 0.5, 6), C(j % 2 ? '#a566d8' : '#8e4fc4'))
        .rotateZ(-0.5 + f * 1.3).translate(0.3 + Math.sin(f * 2.6) * 0.75, 0.2 + j * 0.42, 0));
    }
    const holder = new THREE.Group(), arm = new THREE.Group();
    holder.rotation.y = (i + 0.5) / 6 * TAU;
    arm.position.x = 0.7;
    arm.add(model(...segs));
    holder.add(arm); octo.add(holder); tentacles.push(arm);
  }
  function juggle(r) {
    splash(r.x, r.z, 20);
    play('rock4', 7, (k, t) => {
      const s = hold(k, 0.13, 0.88);
      octo.visible = true;
      if (t < 0.02) octo.rotation.y = faceCamera(r.x, r.z);
      octo.position.set(r.x, -0.1 - (1 - clamp01(s)) * 1.2, r.z);
      octo.scale.setScalar(Math.max(s, TINY));
      tentacles.forEach((a, i) => { a.rotation.z = Math.sin(t * 5 + i * 1.05) * 0.28; a.rotation.x = Math.cos(t * 4 + i) * 0.2; });
      r.obj.position.y = r.y + s * (2.9 + Math.abs(Math.sin(t * 3.2)) * 1.5);
      r.obj.rotation.set(t * 2 * s, r.ry + t * s, 0);
    }, () => { octo.visible = false; restore(r); splash(r.x, r.z, 20); });
  }

  // 5: the big one hides a crab
  const crab = hidden(new THREE.Group());
  crab.add(model(blob('#e2492f', 0.62, 0.32, 0.45, 0, 0.42, 0), tube('#e2492f', 0.04, 0.05, 0.3, -0.18, 0.8, 0.25), tube('#e2492f', 0.04, 0.05, 0.3, 0.18, 0.8, 0.25),
    blob('#ffffff', 0.11, 0.11, 0.11, -0.18, 0.98, 0.25), blob('#ffffff', 0.11, 0.11, 0.11, 0.18, 0.98, 0.25),
    blob('#1b1b1b', 0.055, 0.06, 0.05, -0.18, 0.99, 0.34), blob('#1b1b1b', 0.055, 0.06, 0.05, 0.18, 0.99, 0.34)));
  const claws = [-1, 1].map((sx) => {
    const g = new THREE.Group();
    g.position.set(sx * 0.55, 0.5, 0.25);
    g.add(model(tube('#d13f27', 0.07, 0.09, 0.5, 0, 0.22, 0), blob('#f0593c', 0.22, 0.14, 0.14, sx * -0.05, 0.55, 0), blob('#f0593c', 0.08, 0.24, 0.1, sx * 0.14, 0.72, 0), blob('#f0593c', 0.07, 0.2, 0.09, sx * -0.16, 0.7, 0)));
    crab.add(g);
    return g;
  });
  const legs = [];
  for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    g.position.set(sx * 0.48, 0.38, -0.25 + i * 0.22);
    g.add(model(box('#d13f27', 0.5, 0.08, 0.08, sx * 0.22, 0.03, 0), box('#d13f27', 0.07, 0.42, 0.07, sx * 0.46, -0.17, 0)));
    crab.add(g);
    legs.push(g);
  }
  function crabWalk(r) {
    const tx = -r.iz, tz = r.ix; // along the shore
    let side = 1;
    play('rock5', 9, (k, t) => {
      const out = smooth(0.4, 1.6, t) * (1 - smooth(7.2, 8.4, t));
      const along = Math.sin(smooth(1.6, 7.2, t) * TAU * 1.5) * 1.7 * out;
      const d = 0.2 + out * 2.9;
      const x = r.x + r.ix * d + tx * along, z = r.z + r.iz * d + tz * along;
      crab.visible = true;
      crab.position.set(x, heightAt(x, z) + Math.abs(Math.sin(t * 16)) * 0.06, z);
      crab.rotation.y = faceCamera(x, z);
      crab.scale.setScalar(1.05 * Math.max(smooth(0.2, 0.7, t) * (1 - smooth(8.2, 8.7, t)), TINY));
      side = Math.sin(t * 9);
      claws[0].rotation.z = 0.35 + side * 0.3;
      claws[1].rotation.z = -0.35 + side * 0.3;
      legs.forEach((l, i) => { l.rotation.z = Math.sin(t * 22 + i * 2) * 0.28; });
      const lift = smooth(0, 0.4, t) * (1 - smooth(1.4, 1.9, t)) + smooth(6.9, 7.3, t) * (1 - smooth(8.5, 9, t));
      r.obj.position.y = r.y + lift * 0.55;
      r.obj.rotation.z = lift * 0.22 + Math.sin(t * 30) * 0.03 * lift;
      if (out > 0.5 && Math.random() < 0.15) sandPuff(x, z, 1, 0.7);
    }, () => { crab.visible = false; restore(r); });
  }

  // 6: a dolphin thinks it is a hurdle
  const dolphin = hidden(new THREE.Group());
  dolphin.add(model(blob('#5b87a8', 1.15, 0.36, 0.34, 0, 0, 0), blob('#d5e6ee', 0.95, 0.25, 0.28, 0.08, -0.13, 0), blob('#5b87a8', 0.34, 0.11, 0.13, 1.2, -0.05, 0),
    prep(new THREE.ConeGeometry(0.22, 0.55, 4), C('#4a7391')).scale(1, 1, 0.3).rotateZ(0.5).translate(-0.15, 0.5, 0),
    blob('#4a7391', 0.25, 0.05, 0.6, -1.25, 0.05, 0), blob('#5b87a8', 0.4, 0.13, 0.1, -0.95, 0.03, 0),
    blob('#1b1b1b', 0.05, 0.05, 0.03, 0.85, 0.08, 0.24), blob('#1b1b1b', 0.05, 0.05, 0.03, 0.85, 0.08, -0.24)));
  dolphin.scale.setScalar(1.25);
  function hurdle(r) {
    const tx = -r.iz, tz = r.ix;
    const ox = r.x - r.ix * 1.6, oz = r.z - r.iz * 1.6; // just to seaward of the rock
    let phase = -1;
    play('rock6', 4.4, (k, t) => {
      const leap = t < 2.2 ? 0 : 1, f = (t - leap * 2.2) / 1.7, dir = leap ? -1 : 1;
      if (f >= 1) { if (phase === leap * 2) { phase++; splash(dolphin.position.x, dolphin.position.z, 24, 1.3); } dolphin.visible = false; return; }
      const s = (f * 2 - 1) * 4.6 * dir;
      dolphin.visible = true;
      dolphin.position.set(ox + tx * s, -0.9 + Math.sin(f * Math.PI) * 4.4, oz + tz * s);
      dolphin.rotation.set(0, Math.atan2(-tz * dir, tx * dir), Math.cos(f * Math.PI) * 1.05, 'YXZ');
      if (phase < leap * 2) { phase = leap * 2; sfx('dolphin', dolphin.position); splash(dolphin.position.x, dolphin.position.z, 24, 1.3); }
      rattle(r, t, 0.04);
    }, () => { dolphin.visible = false; restore(r); });
  }
  const rockActs = [wakeTurtle, skipStone, geyser, firework, juggle, crabWalk, hurdle];

  // ------------------------------------------------------------ umbrella, clouds, sun, sea, sand
  const canopy = umbrella.userData.canopy;
  function twirl() {
    play('umbrella', 2.6, (k) => {
      const shut = smooth(0, 0.25, k) * (1 - pop((k - 0.45) / 0.4) * (k > 0.45 ? 1 : 0));
      canopy.scale.set(1 - 0.82 * shut, 1 + 2 * shut, 1 - 0.82 * shut);
      canopy.rotation.y = smooth(0.3, 1, k) * TAU * 3;
    }, () => { canopy.scale.set(1, 1, 1); canopy.rotation.y = 0; });
  }
  function rain(i) {
    const c = clouds[i], sx = 1;
    play('cloud' + i, 4, (k, t) => {
      const s = hold(k, 0.15, 0.85);
      c.scale.set(sx + 0.25 * s, 1 + 0.5 * s + Math.sin(t * 9) * 0.05 * s, 1 + 0.25 * s);
      c.getWorldPosition(wp);
      if (k < 0.8) emit(2, wp.x, wp.y - 1.5, wp.z, { color: ['#8fd0ff', '#cfe9ff'], speed: 0.2, up: -10, size: 0.45, life: 1.5, g: 9, jitter: 9, flat: true });
    }, () => c.scale.setScalar(1));
  }
  const fish = hidden(model(blob('#ff8a2b', 0.42, 0.24, 0.13, 0, 0, 0), blob('#ffffff', 0.09, 0.22, 0.135, 0.1, 0, 0),
    prep(new THREE.ConeGeometry(0.24, 0.34, 4), C('#ff6a1a')).scale(1, 1, 0.3).rotateZ(-Math.PI / 2).translate(-0.5, 0, 0),
    blob('#1b1b1b', 0.045, 0.045, 0.03, 0.29, 0.06, 0.1), blob('#1b1b1b', 0.045, 0.045, 0.03, 0.29, 0.06, -0.1)));
  function leapFish(x, z) {
    if (active.has('fish')) { splash(x, z, 8); return; }
    const far = Math.min(Math.max(camera.position.distanceTo(wp.set(x, 0, z)) / 22, 1), 2.5); // still visible further out
    const yaw = faceCamera(x, z), dx = Math.cos(yaw), dz = -Math.sin(yaw); // side-on to the viewer
    splash(x, z, 12);
    sfx('plip', { x, z });
    fish.scale.setScalar(1.3 * far);
    play('fish', 1.1, (k) => {
      fish.visible = true;
      const s = (k - 0.1) * 2.2 * far;
      fish.position.set(x + dx * s, -0.4 + Math.sin(k * Math.PI) * 2.4 * far, z + dz * s);
      fish.rotation.set(0, yaw, Math.cos(k * Math.PI) * 1.1, 'YXZ');
    }, () => { fish.visible = false; splash(fish.position.x, fish.position.z, 12); });
  }

  // ------------------------------------------------------------ what was tapped?
  const items = [];
  const add = (name, obj, act) => { obj.userData.item = { name, act, obj }; items.push(obj.userData.item); };
  palms.forEach((p, i) => add('palm' + i, p, () => rustle(i)));
  add('boat', boat, hail);
  add('towel', towel, flyCarpet);
  add('castle', castle, tapCastle);
  add('umbrella', umbrella, twirl);
  R.forEach((r, i) => add('rock' + i, r.obj, () => rockActs[i](r)));
  clouds.forEach((c, i) => add('cloud' + i, c, () => rain(i)));
  add('sun', sunDisc, cycleTime);

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const targets = [kit.island, ...items.map((i) => i.obj)];
  let last = '';
  function exact(px, py) {
    ray.setFromCamera(ndc.set((px / window.innerWidth) * 2 - 1, 1 - (py / window.innerHeight) * 2), camera);
    const hit = ray.intersectObjects(targets, true).find((q) => q.object.visible);
    let item = null;
    for (let o = hit && hit.object; o && !item; o = o.parent) item = o.userData.item;
    return { hit, item };
  }
  // Exactly what is under the finger, or failing that the nearest thing within a fingertip.
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    let { hit, item } = exact(px, py);
    if (!item) {
      let best = 44;
      for (const it of items) {
        if (it.name.startsWith('palm')) continue; // big enough already
        it.obj.getWorldPosition(wp);
        if (it.name === 'boat') wp.y += 1.5;
        const away = wp.distanceTo(camera.position);
        if (hit && it.name !== 'sun' && hit.distance < away - 3) continue; // behind the island
        wp.project(camera);
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py);
        if (wp.z < 1 && d < best) { best = d; item = it; }
      }
    }
    if (item) { last = item.name; item.act(); return last; }
    if (hit && hit.point.y > 0) { last = 'sand'; sandPuff(hit.point.x, hit.point.z, 14); sfx('sand', hit.point); return last; }
    const { origin: o, direction: v } = ray.ray;
    if (v.y < -0.01) {
      const k = -o.y / v.y, x = o.x + v.x * k, z = o.z + v.z * k;
      if (Math.hypot(x, z) < 70) { last = 'sea'; leapFish(x, z); return last; }
    }
    return (last = '');
  }

  function update(dt, t) {
    now = t;
    for (const [key, a] of active) {
      a.t = Math.min(a.t + dt, a.dur);
      a.fn(a.t / a.dur, a.t);
      if (a.t >= a.dur) { active.delete(key); if (a.done) a.done(); }
    }
    for (const p of palms) p.userData.shake = (p.userData.shake || 0) * Math.exp(-2.2 * dt);
    stepNuts(dt);
    stepParticles(dt);
  }

  return {
    tap, update, items, under: (px, py) => { const { hit, item } = exact(px, py); return item && { name: item.name, distance: hit.distance }; }, dropCoconut,
    busy: () => active.size > 0 || nuts.some((n) => n.body),
    animating: () => [...active.keys()],
    coconuts: () => nuts.filter((n) => n.body).length,
    stage: () => stage, wave,
    last: () => last,
  };
}
