// The breaker that takes out the sandcastle, and the blocks the castle breaks into.
// "along" = distance from the island centre on the castle's bearing; "lat" = distance to the side of it.
import * as THREE from 'three';

const clamp01 = (k) => Math.min(Math.max(k, 0), 1);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// Cross-sections, sea side first: [metres towards the beach, height as a share of the crest]
const SWELL = [[-5, 0], [-3.8, 0.12], [-2.7, 0.36], [-1.7, 0.68], [-0.8, 0.93], [0, 1], [0.8, 0.93], [1.5, 0.72], [2.1, 0.45], [2.7, 0.2], [3.3, 0.06], [3.9, 0]];
const BREAKER = [[-5, 0], [-3.6, 0.16], [-2.4, 0.42], [-1.3, 0.74], [-0.4, 0.96], [0.4, 1], [1.1, 0.9], [1.55, 0.66], [1.15, 0.7], [0.6, 0.5], [0.6, 0.2], [1.2, 0]];
const WASH = [[-6, 0], [-4.6, 0.03], [-3.4, 0.05], [-2.2, 0.06], [-1.1, 0.07], [0, 0.08], [0.7, 0.085], [1.2, 0.09], [1.6, 0.08], [1.9, 0.055], [2.1, 0.025], [2.2, 0]];

const CREST = 3.2, HALF_WIDTH = 5.2, COLS = 16, ROWS = SWELL.length - 1;
// Motion: speeds up as it nears the shore, is slowed by the slope, then gravity drains it back.
const START = 20, HIT = 8.7, T_HIT = 2.3, EASE = 1.5;
const V_HIT = ((START - HIT) * EASE) / T_HIT, UP_DECEL = 8.5, BACK_ACCEL = 2.4;
const T_TOP = T_HIT + V_HIT / UP_DECEL, TOP = HIT - (V_HIT * V_HIT) / (2 * UP_DECEL);
export const WAVE_TIME = T_TOP + 3;

const position = (t) => {
  if (t < T_HIT) return START - (START - HIT) * Math.pow(t / T_HIT, EASE);
  if (t < T_TOP) { const s = t - T_HIT; return HIT - V_HIT * s + 0.5 * UP_DECEL * s * s; }
  const s = t - T_TOP;
  return TOP + 0.5 * BACK_ACCEL * s * s;
};
// Speed of the water towards the island (negative = draining away)
const inflow = (t) => {
  if (t < T_HIT) return ((START - HIT) * EASE * Math.pow(t / T_HIT, EASE - 1)) / T_HIT;
  return t < T_TOP ? V_HIT - UP_DECEL * (t - T_HIT) : -BACK_ACCEL * (t - T_TOP);
};

export function createWave({ scene, heightAt, bearing, C, castle }) {
  const cos = Math.cos(bearing), sin = Math.sin(bearing);
  const along = (x, z) => x * cos + z * sin;
  const across = (x, z) => -x * sin + z * cos;

  // ------------------------------------------------------------ the water
  const geom = new THREE.BufferGeometry();
  const pos = new Float32Array(COLS * ROWS * 18), col = new Float32Array(COLS * ROWS * 18);
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).fill(0.577), 3));
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, transparent: true, emissive: '#0e3a42' });
  const water = new THREE.Mesh(geom, mat);
  water.frustumCulled = false;
  water.visible = false;
  water.renderOrder = 1; // over the sea
  scene.add(water);

  const DEEP = C('#168fa5'), FACE = C('#2fb8c9'), FOAM = C('#ffffff'), tint = C('#ffffff');
  const grid = [];
  for (let i = 0; i <= COLS; i++) { grid.push([]); for (let j = 0; j <= ROWS; j++) grid[i].push([0, 0, 0, 0, 0, 0]); }
  let time = 0, front = START, height = 0, curl = 0, spread = 0;

  const edge = (u) => Math.pow(Math.max(1 - u * u, 0), 0.6);
  function shape(t) {
    time = t;
    front = position(t);
    curl = smooth(0.9, T_HIT - 0.15, t);
    spread = smooth(T_HIT + 0.05, T_HIT + 0.65, t);
    height = CREST * smooth(0, 1.5, t) * (1 - 0.75 * smooth(T_TOP + 0.5, WAVE_TIME, t));
    mat.opacity = 0.96 * smooth(0, 0.4, t) * (1 - smooth(WAVE_TIME - 1.9, WAVE_TIME - 0.3, t));
    for (let i = 0; i <= COLS; i++) {
      const u = (i / COLS) * 2 - 1, e = edge(u);
      const lag = u * u * 1.6 + Math.sin(u * 7 + t * 2) * 0.18; // bowed, slightly ragged front
      const lat = u * HALF_WIDTH * (1 + spread * 0.15);
      for (let j = 0; j <= ROWS; j++) {
        const x = lerp(lerp(SWELL[j][0], BREAKER[j][0], curl), WASH[j][0], spread);
        const y = lerp(lerp(SWELL[j][1], BREAKER[j][1], curl), WASH[j][1], spread);
        const a = front - x + lag;
        const px = cos * a - sin * lat, pz = sin * a + cos * lat;
        const chop = spread * 0.03 * Math.sin(j * 2.1 + i * 1.7 + t * 9);
        const rim = j === 0 || j === ROWS || e === 0;
        grid[i][j] = [px, Math.max(-0.05, heightAt(px, pz)) + (rim ? -0.12 : 0.05 + (y * height + chop) * e), pz, 0, 0, 0];
        // Colour per corner so foam blends: white lip on the breaker, drifting lace on the wash
        const lip = smooth(3.5, 5.5, j) * (1 - smooth(7.2, 8.6, j));
        const lace = 0.5 + 0.5 * Math.sin(i * 1.1 + j * 0.8 + t * 1.3) * Math.sin(i * 0.6 - j * 1.2 - t * 0.9);
        tint.copy(DEEP).lerp(FACE, smooth(6, 9, j)).lerp(FOAM, Math.max(lip * curl * (1 - spread), spread * Math.max(0.25 + 0.55 * lace, smooth(7, 9, j) * 0.95)));
        grid[i][j][3] = tint.r; grid[i][j][4] = tint.g; grid[i][j][5] = tint.b;
      }
    }
    let n = 0;
    for (let i = 0; i < COLS; i++) for (let j = 0; j < ROWS; j++) {
      const a = grid[i][j], b = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
      for (const v of [a, b, c, a, c, d]) {
        pos[n] = v[0]; pos[n + 1] = v[1]; pos[n + 2] = v[2];
        col[n] = v[3]; col[n + 1] = v[4]; col[n + 2] = v[5];
        n += 3;
      }
    }
    geom.attributes.position.needsUpdate = true;
    geom.attributes.color.needsUpdate = true;
  }

  // Height of the water surface over a spot, or null if the wave is not there.
  function surfaceAt(x, z) {
    if (!water.visible) return null;
    const u = across(x, z) / HALF_WIDTH;
    if (Math.abs(u) >= 1) return null;
    const f = front + u * u * 1.6 - along(x, z); // + = already behind the front
    const lead = lerp(1.5, 2, spread);
    if (f > lead || f < -5) return null;
    const share = lerp(f > 0.4 ? 1 : 1 - (0.4 - f) / 5.4, 0.12, spread);
    return Math.max(0, heightAt(x, z)) + share * height * edge(u);
  }
  // Drag a loose body along with the water. `grip` = how firmly the water holds it.
  function carry(b, radius, dt, grip, lift = 1) {
    const s = surfaceAt(b.x, b.z);
    if (s === null || b.y - radius > s) return false;
    const v = inflow(time), k = 1 - Math.exp(-grip * dt);
    b.vx += (-cos * v - b.vx) * k;
    b.vz += (-sin * v - b.vz) * k;
    b.vy += (Math.min(s - b.y, 1) * 14 + 6) * lift * dt; // buoyancy
    return true;
  }

  // ------------------------------------------------------------ the rubble
  const sandMat = new THREE.MeshLambertMaterial({ flatShading: true });
  const kinds = {
    box: new THREE.BoxGeometry(1, 1, 1),
    drum: new THREE.CylinderGeometry(0.93, 1, 1, 7),
    cone: new THREE.ConeGeometry(1, 1, 7),
  };
  // The full-size castle as blocks: [kind, x, y, z, sx, sy, sz, index of the block below it]
  const plan = [];
  const block = (...b) => plan.push(b) - 1;
  const T = 1.7 / 3;
  const base = [];
  for (let i = 0; i < 9; i++) base.push(block('box', (i % 3 - 1) * T, 0, (Math.floor(i / 3) - 1) * T, T, 0.4, T, -1));
  for (let i = 0; i < 4; i++) {
    const x = (i % 2 - 0.5) * 0.375, z = (Math.floor(i / 2) - 0.5) * 0.375;
    block('box', x, 0.95, z, 0.375, 0.5, 0.375, block('box', x, 0.45, z, 0.375, 0.5, 0.375, base[4]));
  }
  function tower(x, z, y0, h, r, n, under) {
    let below = under;
    for (let i = 0; i < n; i++) below = block('drum', x, y0 + (h * (i + 0.5)) / n, z, r, h / n, r, below);
    return block('cone', x, y0 + h + r * 0.7, z, r * 1.05, r * 1.4, r * 1.05, below);
  }
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    tower(x * 0.7, z * 0.7, 0.2, 0.85, 0.25, 2, base[4 + x + z * 3]);
    tower(x * 0.95, z * 0.95, 0, 1.5, 0.24, 3, -1);
  }
  for (const [x, z] of [[-1.2, 0], [1.2, 0], [0, -1.2], [0, 1.2]]) tower(x, z, 0, 1, 0.26, 2, -1);
  const tip = tower(0, 0, 0.9, 1.6, 0.34, 4, base[4]);
  block('box', 0.3, 3.35, 0, 0.6, 0.36, 0.03, tip); // the flag

  const inst = {};
  for (const k in kinds) {
    inst[k] = new THREE.InstancedMesh(kinds[k], sandMat, plan.filter((p) => p[0] === k).length);
    inst[k].castShadow = true;
    inst[k].frustumCulled = false;
    inst[k].visible = false;
    inst[k].setColorAt(0, C('#ffffff'));
    scene.add(inst[k]);
  }
  const chunks = plan.map((p, i) => ({
    p, slot: plan.slice(0, i).filter((q) => q[0] === p[0]).length, q: new THREE.Quaternion(), spin: new THREE.Vector3(),
    color: i === plan.length - 1 ? C('#e53935') : C('#d6b679').multiplyScalar(0.92 + ((i * 37) % 17) / 100),
  }));
  chunks.forEach((c) => inst[c.p[0]].setColorAt(c.slot, c.color));

  const m4 = new THREE.Matrix4(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), dq = new THREE.Quaternion(), axis = new THREE.Vector3();
  const showRubble = (on) => { for (const k in inst) inst[k].visible = on; };
  function draw() {
    for (const c of chunks) {
      const s = Math.max(c.life, 0.001);
      m4.compose(v3.set(c.x, c.y, c.z), c.q, s3.set(c.p[4], c.p[5], c.p[6]).multiplyScalar(c.scale * s));
      inst[c.p[0]].setMatrixAt(c.slot, m4);
    }
    for (const k in inst) inst[k].instanceMatrix.needsUpdate = true;
  }
  // Put the blocks exactly where the solid castle was.
  function shatter() {
    castle.updateMatrixWorld();
    const size = castle.scale.x;
    for (const c of chunks) {
      v3.set(c.p[1], c.p[2], c.p[3]).applyMatrix4(castle.matrixWorld);
      Object.assign(c, { x: v3.x, y: v3.y, z: v3.z, vx: 0, vy: 0, vz: 0, scale: size, life: 1, loose: false, wait: 0, r: Math.min(c.p[4], c.p[5]) * size * 0.5 });
      c.q.copy(castle.quaternion);
      c.spin.set(0, 0, 0);
    }
    showRubble(true);
    draw();
  }
  function step(dt) {
    for (const c of chunks) {
      if (c.life <= 0) continue;
      const surface = surfaceAt(c.x, c.z);
      const wet = surface !== null && c.y - c.r < surface;
      if (!c.loose) {
        // Knocked out by the water, or left with nothing underneath.
        const below = c.p[7] >= 0 && chunks[c.p[7]];
        if (below && below.loose) c.wait += dt;
        if (!wet && c.wait < 0.09) continue;
        c.loose = true;
        const kick = wet ? 0.15 + Math.random() * 0.3 : 0.05, v = inflow(time) * kick;
        c.vx = -cos * v + (Math.random() - 0.5) * 4;
        c.vz = -sin * v + (Math.random() - 0.5) * 4;
        c.vy = wet ? Math.random() * 2.2 : 0;
        // Tumble over in the direction the water is going
        c.spin.set(-sin, 0, cos).multiplyScalar(2 + Math.random() * 5).add(v3.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(4));
      }
      c.vy -= 9.8 * dt;
      if (wet) {
        carry(c, c.r, dt, inflow(time) > 0 ? 1.1 : 4, 0.35); // heavy: slow to pick up, easily dragged back
        c.vy *= Math.exp(-3 * dt);
        if (time > T_HIT + 0.5) c.life -= dt * (0.14 + (c.slot % 5) * 0.05); // sand dissolves
      }
      c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
      const g = heightAt(c.x, c.z) + c.r * c.life;
      if (c.y < g) {
        c.y = g;
        if (c.vy < 0) c.vy *= -0.25;
        const f = Math.exp(-(wet ? 1.2 : 7) * dt);
        c.vx *= f; c.vz *= f;
        c.spin.multiplyScalar(Math.exp(-(wet ? 2 : 9) * dt));
        if (!wet && time > T_TOP + 0.8) c.life -= dt * 0.9; // stranded lumps crumble
      }
      if (c.y < -0.6) c.life -= dt * 1.5;
      if (time > WAVE_TIME - 0.9) c.life -= dt * 1.1; // the last lumps melt before the rebuild
      const w = c.spin.length();
      if (w > 0.01) c.q.premultiply(dq.setFromAxisAngle(axis.copy(c.spin).divideScalar(w), w * dt));
    }
    draw();
  }

  return {
    // Advance to time t (seconds since the start).
    update(t, dt) {
      water.visible = t < WAVE_TIME;
      if (water.visible) shape(t);
      else time = t;
    },
    stepRubble(dt) { for (let left = dt; left > 0; left -= 1 / 60) step(Math.min(left, 1 / 60)); },
    shatter,
    clear() { water.visible = false; showRubble(false); },
    // Is the front about to touch something this far from the castle centre?
    reached: (dist) => front - 1.6 < dist,
    carry, surfaceAt,
    front: () => front,
    rubble: () => chunks.map(({ x, y, z, life, loose }) => ({ x, y, z, life, loose })),
    crest: () => ({ height: height * lerp(1, 0.12, spread), breaking: curl * (1 - spread), lat: HALF_WIDTH }),
  };
}
