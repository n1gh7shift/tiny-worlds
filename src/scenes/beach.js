// The original beach, as a scene module. Builds the island, sea, palms, props and ball, and
// wires the beach's tap "surprises". Reuses surprises.js / ball.js / wave.js unchanged.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, hash, vnoise, makeRand, prep, paint, jitter, mesh,
  flatMat, flatMat2, cloudMat, mergeGeometries, disposeObject,
} from '../kit.js';
import { createBall, BALL_R } from '../ball.js';
import { createSurprises } from '../surprises.js';

// Lighting presets (day / sunset / night). 'water' is a beach-specific colour read in onLighting().
const PRESETS = {
  day: { top: '#2f7fd1', horizon: '#bfe2f2', el: 52, az: 35, sun: '#fff1dc', sunI: 2.6, disc: '#fff6d0',
    hemiSky: '#d6ecff', hemiGround: '#e3c995', hemiI: 1.1, water: '#169fb5', stars: 0, glow: 0.35 },
  sunset: { top: '#283a72', horizon: '#ff9259', el: 14, discEl: 5, az: -122, sun: '#ffb87a', sunI: 2.4, disc: '#ffd27a',
    hemiSky: '#ffbf9a', hemiGround: '#6a4a3c', hemiI: 1.3, water: '#4f83a8', stars: 0.15, glow: 1.0 },
  night: { top: '#03081c', horizon: '#14244a', el: 38, discEl: 8, az: -150, sun: '#9fb6ff', sunI: 1.1, disc: '#e6ecff',
    hemiSky: '#3a4a7a', hemiGround: '#1a1a2a', hemiI: 1.3, water: '#12405f', stars: 1, glow: 0.15 },
};

export function create(ctx) {
  const { camera, controls, audio, sendPress, sunDisc, cycleTime } = ctx;
  const canvasEl = ctx.renderer.domElement;
  const group = new THREE.Group();
  const rand = makeRand(7);
  for (let i = 0; i < 1200; i++) rand(); // the stars used to draw these first; skip them so the layout is unchanged
  const jit = (color, amt = 0.05) => jitter(color, amt, rand);
  const uTime = { value: 0 };

  // ---------------------------------------------------------- terrain + water fields
  function heightAt(x, z) {
    const r = Math.hypot(x, z), a = Math.atan2(z, x);
    const R = 15 + 2.5 * Math.sin(a * 2 + 0.5) + 1.5 * Math.sin(a * 3 + 1.7);
    const t = smoothstep(3.5, R, r);
    let h = lerp(1.6, -1.0, t);
    h += (vnoise(x * 0.25, z * 0.25) - 0.5) * 0.3 * (1 - t);
    h += (vnoise(x * 0.12 + 10, z * 0.12) - 0.5) * 0.5 * (1 - t);
    if (r > R) h -= (r - R) * 0.06;
    return Math.max(h, -1.6);
  }
  const WAVE_GLSL = `
  float waveH(vec2 p, float t) {
    return 0.16 * sin(dot(p, vec2(0.32, 0.12)) + t * 1.1)
         + 0.11 * sin(dot(p, vec2(-0.18, 0.41)) + t * 1.45 + 1.3)
         + 0.05 * sin(dot(p, vec2(0.7, 0.55)) + t * 2.3 + 0.4);
  }`;
  const waveH = (x, z, t) =>
    0.16 * Math.sin(x * 0.32 + z * 0.12 + t * 1.1) +
    0.11 * Math.sin(x * -0.18 + z * 0.41 + t * 1.45 + 1.3) +
    0.05 * Math.sin(x * 0.7 + z * 0.55 + t * 2.3 + 0.4);

  function makeIsland() {
    const g = new THREE.PlaneGeometry(52, 52, 64, 64);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
    const ng = prep(g);
    const dry = C('#efd9a6'), mid = C('#e4c98f'), wet = C('#c9a46a'), deep = C('#a98c58'), grass = C('#9fb25c');
    paint(ng, (c) => {
      const h = c.y;
      let col;
      if (h < -0.05) col = deep.clone().lerp(C('#7d6a48'), smoothstep(-0.05, -1.4, h));
      else if (h < 0.28) col = wet;
      else if (h < 0.9) col = mid;
      else col = dry;
      if (h > 1.45 && vnoise(c.x * 0.4, c.z * 0.4) > 0.55) col = grass;
      return jit(col, 0.035);
    });
    ng.computeVertexNormals();
    return mesh(ng, flatMat, false, true);
  }

  const HMAP_SIZE = 52;
  function makeHeightMap() {
    const N = 128, data = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const h = heightAt(((i + 0.5) / N - 0.5) * HMAP_SIZE, ((j + 0.5) / N - 0.5) * HMAP_SIZE);
      data[(j * N + i) * 4] = Math.round(Math.min(Math.max((h + 1.6) / 4, 0), 1) * 255);
    }
    const t = new THREE.DataTexture(data, N, N);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }

  function makeWater() {
    const g = new THREE.PlaneGeometry(2, 2, 128, 128);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    const grade = (u) => Math.sign(u) * Math.pow(Math.abs(u), 2.5) * 600;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, grade(p.getX(i)), 0, grade(p.getZ(i)));
    const mat = new THREE.MeshLambertMaterial({ color: '#169fb5', flatShading: true, transparent: true });
    const uHeight = { value: makeHeightMap() };
    mat.addEventListener('dispose', () => uHeight.value.dispose()); // disposeObject can't see inside the shader
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.uniforms.uHeight = uHeight;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying float vWaveH;\nvarying vec2 vXZ;\n${WAVE_GLSL}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec4 wPos = modelMatrix * vec4(transformed, 1.0);
          float wh = waveH(wPos.xz, uTime) * (1.0 - smoothstep(60.0, 180.0, length(wPos.xz)));
          transformed.y += wh;
          vWaveH = wh;
          vXZ = wPos.xz;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vWaveH;\nvarying vec2 vXZ;\nuniform sampler2D uHeight;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb *= 1.0 + vWaveH * 0.6;
          float h = texture2D(uHeight, vXZ / ${HMAP_SIZE.toFixed(1)} + 0.5).r * 4.0 - 1.6;
          float shallow = 1.0 - smoothstep(0.0, 0.95, -h);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.5 + 0.04, shallow);
          diffuseColor.a = mix(1.0, 0.6, shallow);
          float foam = 1.0 - smoothstep(0.16, 0.3, vWaveH - h);
          diffuseColor = mix(diffuseColor, vec4(0.95, 0.98, 1.0, 0.9), foam * 0.8);`);
      sh.vertexShader = '#undef USE_SHADOWMAP\n' + sh.vertexShader;
      sh.fragmentShader = '#undef USE_SHADOWMAP\n' + sh.fragmentShader;
    };
    mat.customProgramCacheKey = () => 'beach-water';
    return new THREE.Mesh(g, mat);
  }

  // ---------------------------------------------------------- props
  function frondGeometry(L, color) {
    const S = 12;
    const pt = (i, side) => {
      const s = i / S, serr = i % 2 ? 0.55 : 1;
      const w = 0.55 * Math.pow(Math.sin(Math.PI * s), 0.6) * serr;
      const y = (0.9 * s - 1.9 * s * s) * (L / 2.6);
      return [s * L, y - Math.abs(side) * w * 0.35, side * w];
    };
    const pos = [];
    for (let i = 0; i < S; i++) {
      const c0 = pt(i, 0), c1 = pt(i + 1, 0);
      const l0 = pt(i, -1), l1 = pt(i + 1, -1), r0 = pt(i, 1), r1 = pt(i + 1, 1);
      pos.push(...c0, ...l0, ...l1, ...c0, ...l1, ...c1, ...c0, ...c1, ...r1, ...c0, ...r1, ...r0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return paint(g, () => jit(color, 0.08));
  }
  function makePalm(height, lean, phase) {
    const grp = new THREE.Group();
    const N = 9, pts = [];
    for (let i = 0; i <= N; i++) { const s = i / N; pts.push(new THREE.Vector3(lean * s * s * height * 0.35, s * height, 0)); }
    const up = new THREE.Vector3(0, 1, 0), partsT = [];
    for (let i = 0; i < N; i++) {
      const a = pts[i], b = pts[i + 1], dir = b.clone().sub(a), len = dir.length();
      dir.normalize();
      const rB = lerp(0.3, 0.16, i / N), rT = lerp(0.3, 0.16, (i + 1) / N);
      const g = prep(new THREE.CylinderGeometry(rT * 0.9, rB, len * 1.06, 7), i % 2 ? C('#8a6a45') : C('#a3805a'));
      g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(up, dir), new THREE.Vector3(1, 1, 1)));
      partsT.push(g);
    }
    grp.add(mesh(mergeGeometries(partsT)));
    const crown = new THREE.Group();
    crown.position.copy(pts[N]);
    const fronds = [], count = 9;
    for (let i = 0; i < count; i++) {
      const g = frondGeometry(2.6 + rand() * 0.9, i % 2 ? C('#3d8c36') : C('#53a646'));
      g.rotateZ(-0.1 + rand() * 0.35);
      g.rotateY((i / count) * Math.PI * 2 + rand() * 0.3);
      fronds.push(g);
    }
    crown.add(mesh(mergeGeometries(fronds), flatMat2));
    const nutsG = [];
    for (let i = 0; i < 3; i++) {
      const g = prep(new THREE.IcosahedronGeometry(0.17, 0), C('#5a3d22'));
      const a = (i / 3) * Math.PI * 2;
      g.translate(Math.cos(a) * 0.2, -0.18, Math.sin(a) * 0.2);
      nutsG.push(g);
    }
    crown.add(mesh(mergeGeometries(nutsG)));
    grp.add(crown);
    grp.userData = { crown, phase };
    return grp;
  }
  function makeUmbrella() {
    const pole = prep(new THREE.CylinderGeometry(0.045, 0.045, 2.9, 6), C('#e9e6df'));
    pole.translate(0, 1.15, 0);
    const canopy = prep(new THREE.ConeGeometry(1.9, 0.65, 12, 1, true));
    canopy.translate(0, -0.325, 0);
    paint(canopy, (c) => {
      const band = Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / (Math.PI * 2)) * 12);
      return band % 2 ? C('#e8433a') : C('#f7f3ea');
    });
    const top = prep(new THREE.SphereGeometry(0.09, 6, 4), C('#e8433a'));
    top.translate(0, 2.8, 0);
    const g = new THREE.Group();
    const canopyMesh = mesh(canopy, flatMat2);
    canopyMesh.position.y = 2.775;
    g.add(mesh(mergeGeometries([pole, top])), canopyMesh);
    g.userData.canopy = canopyMesh;
    g.rotation.z = 0.14;
    return g;
  }
  function makeTowel(x, z, rot) {
    const g = prep(new THREE.PlaneGeometry(1.1, 2.1, 4, 7));
    g.rotateX(-Math.PI / 2);
    const cols = [C('#2b7bd6'), C('#fbfbf7'), C('#f2b134')];
    paint(g, (c) => cols[Math.floor((c.z + 1.05) / 0.3) % 3]);
    g.rotateY(rot);
    const p = g.attributes.position, y0 = heightAt(x, z);
    for (let i = 0; i < p.count; i++) p.setY(i, heightAt(x + p.getX(i), z + p.getZ(i)) + 0.04 - y0);
    g.computeVertexNormals();
    const m = mesh(g, flatMat2, true, true);
    m.position.set(x, y0, z);
    m.userData.rot = rot;
    return m;
  }
  function makeBall() {
    const g = prep(new THREE.SphereGeometry(0.38, 16, 10));
    const cols = ['#e53935', '#fafafa', '#1e63d6', '#fbc02d', '#fafafa', '#2e9d4a'].map(C);
    paint(g, (c) => {
      if (Math.abs(c.y) > 0.33) return cols[1];
      return cols[Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / (Math.PI * 2)) * 6) % 6];
    });
    return mesh(g);
  }
  function makeSandcastle() {
    const sand = C('#d6b679'), parts = [];
    const add = (g, x, y, z, col = sand) => { const pg = prep(g, jit(col, 0.04)); pg.translate(x, y, z); parts.push(pg); };
    add(new THREE.BoxGeometry(1.7, 0.4, 1.7), 0, 0.0, 0);
    add(new THREE.BoxGeometry(0.75, 1.0, 0.75), 0, 0.7, 0);
    for (const [x, z] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
      add(new THREE.CylinderGeometry(0.22, 0.27, 0.85, 8), x, 0.62, z);
      add(new THREE.ConeGeometry(0.27, 0.35, 8), x, 1.22, z);
    }
    add(new THREE.CylinderGeometry(0.015, 0.015, 0.7, 4), 0, 1.55, 0, C('#6b4b2a'));
    const flag = new THREE.BufferGeometry();
    flag.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.9, 0, 0, 1.65, 0, 0.38, 1.78, 0], 3));
    flag.computeVertexNormals();
    parts.push(paint(flag, () => C('#e53935')));
    return mesh(mergeGeometries(parts), flatMat2, true, true);
  }
  function makeRock(size) {
    const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = 0.75 + 0.5 * hash(Math.round(x * 100), Math.round(y * 100) + Math.round(z * 100) * 7);
      p.setXYZ(i, x * k, y * k * 0.7, z * k);
    }
    const ng = prep(g);
    ng.scale(size, size, size);
    ng.computeVertexNormals();
    const grey = C('#8c8a85');
    paint(ng, () => jit(grey, 0.12));
    return mesh(ng, flatMat, true, true);
  }
  function makeCloud() {
    const parts = [], n = 4 + Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) {
      const r = 2.2 + rand() * 2.2;
      const g = prep(new THREE.IcosahedronGeometry(r, 1), C('#ffffff'));
      g.translate((i - n / 2) * 2.6 + rand(), rand() * 1.2, (rand() - 0.5) * 3);
      parts.push(g);
    }
    const g = mergeGeometries(parts);
    g.scale(1, 0.55, 1);
    return mesh(g, cloudMat, false, false);
  }
  function makeBoat() {
    const hull = new THREE.BoxGeometry(2.8, 0.6, 1.1, 2, 1, 1), p = hull.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (x > 1) { z *= 0.08; y += 0.12; }
      if (y < 0) z *= 0.55;
      p.setXYZ(i, x, y, z);
    }
    const hg = prep(hull);
    paint(hg, (c) => (c.y > 0.05 ? C('#f4f1ea') : C('#24406b')));
    hg.translate(0, 0.2, 0);
    const mast = prep(new THREE.CylinderGeometry(0.04, 0.05, 3.4, 5), C('#d9d4c8'));
    mast.translate(-0.15, 2.1, 0);
    const sail = new THREE.BufferGeometry();
    sail.setAttribute('position', new THREE.Float32BufferAttribute([
      -0.2, 3.6, 0, -0.2, 0.75, 0, -1.4, 0.8, 0,
      -0.08, 3.5, 0, 1.3, 0.6, 0, -0.08, 0.8, 0,
    ], 3));
    sail.computeVertexNormals();
    paint(sail, (c, i) => (i === 0 ? C('#fffdf6') : C('#f0b43c')));
    const g = new THREE.Group();
    g.add(mesh(mergeGeometries([hg, mast, sail]), flatMat2));
    return g;
  }

  // ---------------------------------------------------------- assemble
  const island = makeIsland();
  group.add(island);
  const water = makeWater();
  group.add(water);

  const place = (obj, x, z, yOff = 0) => { obj.position.set(x, heightAt(x, z) + yOff, z); group.add(obj); return obj; };
  const palms = [], obstacles = [];
  for (const [x, z, h, lean] of [[-4.5, 3.2, 6.2, 1], [-6.2, -1.8, 5.4, 1.2], [3.2, 5.4, 6.6, 0.9], [5.6, -4.2, 5.2, 1.3]]) {
    const palm = makePalm(h, lean, rand() * 6);
    palm.rotation.y = -Math.atan2(z, x);
    place(palm, x, z, -0.1);
    palms.push(palm);
    const y0 = palm.position.y, a = Math.atan2(z, x);
    const bend = (k) => { const d = lean * k * k * h * 0.35; return [Math.cos(a) * d, Math.sin(a) * d]; };
    obstacles.push({ x, z, y0, y1: y0 + h, r: 0.25, bend });
  }
  const umb = place(makeUmbrella(), 0.6, -0.6, -0.25);
  umb.rotation.y = 0.6;
  const towel = makeTowel(1.8, -1.1, 0.35);
  group.add(towel);
  const poleY = heightAt(0.6, -0.6);
  obstacles.push({ x: 0.6, z: -0.6, y0: poleY, y1: poleY + 2.3, r: 0.06 });
  const castle = place(makeSandcastle(), 8.2, 3.0, 0.1);
  castle.rotation.y = -0.4;
  const castleObstacle = { x: 8.2, z: 3.0, y0: castle.position.y, y1: castle.position.y + 1.2, r: 1.05 };
  obstacles.push(castleObstacle);
  const rocks = [];
  for (const [a, s] of [[-0.55, 1.3], [-0.38, 0.7], [1.15, 0.9], [1.3, 0.5], [2.5, 1.1], [3.4, 1.5], [4.6, 1.0]]) {
    let d = 5;
    while (heightAt(Math.cos(a) * d, Math.sin(a) * d) > -0.1) d += 0.1;
    const r = place(makeRock(s), Math.cos(a) * d, Math.sin(a) * d, s * 0.2);
    r.rotation.y = rand() * Math.PI;
    rocks.push({ obj: r, a, s });
    obstacles.push({ x: r.position.x, z: r.position.z, y0: r.position.y - s * 0.6, y1: r.position.y + s * 0.4, r: s * 0.85 });
  }

  const ballMesh = makeBall();
  ballMesh.scale.setScalar(BALL_R / 0.38);
  group.add(ballMesh);
  const ball = createBall({ heightAt, waveH, obstacles, x: -1.4, z: 1.6,
    onHit: (what, speed) => audio.play(what === 'water' ? 'splash' : 'bounce', ball.state, Math.min(speed / 6, 1), what === 'thing' ? 1.2 : 1) });
  const spinAxis = new THREE.Vector3(), spinQ = new THREE.Quaternion();
  function moveBall(dt, t) {
    ball.update(dt, t);
    const b = ball.state;
    ballMesh.position.set(b.x, b.y, b.z);
    const speed = Math.hypot(b.vx, b.vz);
    if (b.moving && speed > 0.01) {
      spinAxis.set(b.vz / speed, 0, -b.vx / speed);
      ballMesh.quaternion.premultiply(spinQ.setFromAxisAngle(spinAxis, (speed * dt) / BALL_R * (b.floating ? 0.3 : 1)));
    }
  }

  const cloudsGroup = new THREE.Group();
  for (let i = 0; i < 9; i++) {
    const c = makeCloud();
    const a = (i / 9) * Math.PI * 2 + rand() * 0.4, r = 120 + rand() * 50;
    c.position.set(Math.cos(a) * r, 22 + rand() * 14, Math.sin(a) * r);
    c.rotation.y = -a + Math.PI / 2;
    cloudsGroup.add(c);
  }
  group.add(cloudsGroup);
  const boat = makeBoat();
  group.add(boat);

  // ---------------------------------------------------------- surprises (tap interactions)
  const surprises = createSurprises({
    scene: group, camera, C, prep, paint, mesh, flatMat, flatMat2, heightAt, waveH, createBall, obstacles, ball,
    palms, boat, towel, castle, castleObstacle, umbrella: umb, rocks, clouds: cloudsGroup.children.slice(), sunDisc, island, sfx: audio.play,
    cycleTime,
  });

  // ---------------------------------------------------------- ball dragging (hero object)
  const proj = new THREE.Vector3(), fwd = new THREE.Vector3();
  let grab = null;
  function ballOnScreen() {
    proj.copy(ballMesh.position).project(camera);
    const dist = camera.position.distanceTo(ballMesh.position);
    const r = (BALL_R / dist / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * (window.innerHeight / 2);
    return { x: ((proj.x + 1) / 2) * window.innerWidth, y: ((1 - proj.y) / 2) * window.innerHeight, r, ahead: proj.z < 1 };
  }
  function kickBall(right, away, speed, lift, how) {
    sendPress('ball:' + how);
    camera.getWorldDirection(fwd).setY(0).normalize();
    const l = Math.hypot(right, away) || 1;
    const a = (away / l) * speed, r = (right / l) * speed;
    ball.kick(fwd.x * a - fwd.z * r, lift, fwd.z * a + fwd.x * r);
    audio.play('kick', ball.state, Math.min(0.6 + speed / 20, 1));
    grab = null;
    ctx.touched();
  }

  // Test hook: many random kicks on a spare ball, reporting anything impossible.
  function sim(n) {
    const o = { kicks: n, bad: 0, buried: 0, insideObstacle: 0, settled: 0, wet: 0, maxHeight: 0, farthest: 0 };
    const spare = createBall({ heightAt, waveH, obstacles, x: -1.4, z: 1.6 });
    const b = spare.state;
    let time = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 8;
      if (i % 5 === 0) spare.reset();
      spare.kick(Math.cos(a) * v, v * 0.6, Math.sin(a) * v);
      let wet = false;
      for (let k = 0; k < 900 && b.moving; k++) {
        time += 1 / 30;
        spare.update(1 / 30, time);
        wet = wet || b.floating;
        if (!Number.isFinite(b.x + b.y + b.z)) { o.bad++; break; }
        if (b.y - BALL_R < heightAt(b.x, b.z) - 0.05) o.buried++;
        for (const q of obstacles) {
          if (b.y < q.y0 || b.y > q.y1) continue;
          const [ox, oz] = q.bend ? q.bend((b.y - q.y0) / (q.y1 - q.y0)) : [0, 0];
          if (Math.hypot(b.x - q.x - ox, b.z - q.z - oz) < q.r + BALL_R * 0.6) o.insideObstacle++;
        }
        o.maxHeight = Math.max(o.maxHeight, b.y);
        o.farthest = Math.max(o.farthest, Math.hypot(b.x, b.z));
      }
      if (!b.moving) o.settled++;
      if (wet) o.wet++;
    }
    return o;
  }

  // ---------------------------------------------------------- ambient gulls
  let gullIn = 6;

  return {
    group, presets: PRESETS,
    camera: { pos: [20, 8.5, 20], target: [0, 2.4, 0], minDistance: 10, maxDistance: 70, maxPolarAngle: Math.PI / 2 - 0.06 },
    fog: { near: 70, far: 480, color: 'horizon' },
    joins: ['boat', 'towel', 'castle', 'umbrella', 'sun', 'sea', 'sand', 'ball:tap', 'ball:swipe',
      'palm0', 'palm1', 'palm2', 'palm3', 'rock0', 'rock1', 'rock2', 'rock3', 'rock4', 'rock5', 'rock6',
      'cloud0', 'cloud1', 'cloud2', 'cloud3', 'cloud4', 'cloud5', 'cloud6', 'cloud7', 'cloud8'],

    onLighting(cur) { water.material.color.copy(cur.colors.water); },
    onTime(name) { audio.setBeds(name === 'night' ? ['sea', 'crickets'] : ['sea']); },
    debug: { surprises, ball: ball.state, ballOnScreen, obstacles, heightAt, sim }, // for the tests
    busy: () => surprises.busy(),
    reset() { ball.reset(); },
    tap: (px, py) => surprises.tap(px, py),

    pointerDown(e) {
      if (e.target !== canvasEl || !e.isPrimary) return false;
      const p = ballOnScreen();
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (!p.ahead || Math.hypot(dx, dy) > Math.max(p.r * 1.3, 44)) return false;
      const other = surprises.under(e.clientX, e.clientY);
      if (other && (Math.hypot(dx, dy) > p.r * 1.15 || other.distance < camera.position.distanceTo(ballMesh.position) - BALL_R)) return false;
      controls.autoRotate = false;
      ctx.touched();
      grab = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), side: dx / Math.max(p.r, 22) };
      return true;
    },
    pointerMove(e) {
      if (!grab || e.pointerId !== grab.id) return;
      const dx = e.clientX - grab.x, dy = e.clientY - grab.y, d = Math.hypot(dx, dy);
      if (d < 40) return;
      const pace = d / Math.max(performance.now() - grab.at, 16);
      const speed = Math.min(Math.max(pace * 6, 3.5), 9);
      kickBall(dx, -dy, speed, speed * 0.45, 'swipe');
    },
    pointerUp(e) {
      if (!grab || e.pointerId !== grab.id) return;
      kickBall(-Math.min(Math.max(grab.side, -1), 1) * 0.8, 1, 3, 4.2, 'tap');
    },
    pointerCancel() { grab = null; },

    update(dt, t) {
      uTime.value = t;
      for (const p of palms) {
        const { crown, phase } = p.userData, shake = p.userData.shake || 0;
        crown.rotation.z = Math.sin(t * 1.1 + phase) * 0.05 + Math.sin(t * 24) * shake;
        crown.rotation.x = Math.sin(t * 0.8 + phase * 1.3) * 0.035 + Math.cos(t * 19) * shake;
      }
      moveBall(dt, t);
      surprises.update(dt, t);
      cloudsGroup.rotation.y = t * 0.004;

      const ba = t * 0.025 + 3.5, bx = Math.cos(ba) * 34, bz = Math.sin(ba) * 34, e = 0.8;
      boat.position.set(bx, waveH(bx, bz, t) - 0.1, bz);
      boat.rotation.set(0, -ba - Math.PI / 2, 0);
      const tx = -Math.sin(ba), tz = Math.cos(ba);
      const pitch = (waveH(bx + tx * e, bz + tz * e, t) - waveH(bx - tx * e, bz - tz * e, t)) / (2 * e);
      const roll = (waveH(bx + tz * e, bz - tx * e, t) - waveH(bx - tz * e, bz + tx * e, t)) / (2 * e);
      boat.rotateZ(Math.atan(pitch));
      boat.rotateX(Math.atan(roll));

      // ambient gulls, by day
      if ((gullIn -= dt) <= 0) {
        gullIn = 9 + Math.random() * 14;
        if (ctx.preset() !== 'night') { const a = Math.random() * 6.28; audio.play('gull', { x: Math.cos(a) * 30, y: 12, z: Math.sin(a) * 30 }, 0.6 + Math.random() * 0.4); }
      }
    },

    dispose() { disposeObject(group); },
  };
}
