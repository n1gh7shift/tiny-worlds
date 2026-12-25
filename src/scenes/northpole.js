// Santa's village at the North Pole. A giant decorated tree with a toy train round it, the
// striped pole, a workshop with a clock and marching toys, two elf cottages, a reindeer stable,
// strings of lights, and a sleigh that takes off, circles the village and lands where it began.
//
// Built for a weak GPU: everything that never moves is one merged mesh, one polar ground mesh
// runs from the plaza to the horizon (so there is no seam), bulbs are merged by twinkle group,
// lamplight on the snow is one additive decal mesh, and taps test invisible proxy shapes.
//
// Extra preset keys: `window` (window/lamp colour), `lights` (bulb brightness), `lamp` (strength
// of the light pools), `warm`/`gain` (tint on village props, as if lit by the lamps), `auroraI`.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh, flatMat, mergeGeometries,
  blob, box, tube, cone, makeParticles, makeScheduler, disposeObject, faceCamera, pop, hold, clamp01, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#2f86d6', horizon: '#cfe6f5', el: 40, az: 52, sun: '#fff0d8', sunI: 2.45, disc: '#fff7db',
    hemiSky: '#dcebfd', hemiGround: '#bccbe0', hemiI: 1.4, stars: 0, glow: 0.3,
    window: '#ffd98a', warm: '#ffffff', gain: 1, lights: 0.9, lamp: 0, auroraI: 0,
  },
  sunset: {
    top: '#4a4596', horizon: '#ffab86', el: 17, discEl: 5, az: -64, sun: '#ffb26a', sunI: 2.3, disc: '#ffe0a0',
    hemiSky: '#f7b3c4', hemiGround: '#a07a9c', hemiI: 1.45, stars: 0.1, glow: 0.8,
    window: '#ffd479', warm: '#fff0dc', gain: 1.25, lights: 1.05, lamp: 0.4, auroraI: 0,
  },
  night: {
    top: '#050b2a', horizon: '#1c2f66', el: 44, discEl: 8.5, az: -113, sun: '#a9bcff', sunI: 1.0, disc: '#f1f4ff',
    hemiSky: '#4a63ad', hemiGround: '#2c3764', hemiI: 1.65, stars: 1, glow: 0.18,
    window: '#ffcf70', warm: '#ffe2b8', gain: 3.1, lights: 1.2, lamp: 0.7, auroraI: 0.6,
  },
};

const RED = '#d0283a', GREEN = '#1f8a4c', GOLD = '#f4bf3a', WHITE = '#f7fbff', SNOW = '#f3f8ff', WOOD = '#8a5a34', DARK = '#2b2430';
const BULBS = ['#ff4a4a', '#ffd23c', '#4fe07a', '#4fb4ff', '#ff7ad0'];

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(1225);
  const jit = (color, amt = 0.05) => jitter(color, amt, rand);
  const wp = new THREE.Vector3(), wq = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

  // ---------------------------------------------------------- materials (our own, so we may tint them)
  const propMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const winMat = new THREE.MeshBasicMaterial({ color: '#ffd98a' });
  const treeLights = [0, 1, 2, 3].map(() => new THREE.MeshBasicMaterial({ vertexColors: true }));
  const townLights = [0, 1, 2].map(() => new THREE.MeshBasicMaterial({ vertexColors: true }));
  const starMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false });
  const noseMat = new THREE.MeshBasicMaterial({ color: '#ff2a2a' });
  const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // Soft round dot, shared by the lamp halos, the star's halo and the snowflakes
  const dot = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,0.45)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  })();

  // ---------------------------------------------------------- geometry helpers
  const bit = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z); // 20 triangles
  const gem = (color, r, x, y, z) => prep(new THREE.OctahedronGeometry(r, 0), C(color)).translate(x, y, z); // 8 triangles
  const card = (color, w, h, x, y, z) => prep(new THREE.PlaneGeometry(w, h), C(color)).translate(x, y, z); // 2 triangles
  const part = (...g) => { const m = mesh(mergeGeometries(g), propMat); return m; };
  const spun = (g, rx, ry, rz) => { if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz); return g; };
  // Candy-striped post: colour alternate columns, then twist, so the stripes run true
  function candy(r, h, x, y, z, twist = 5, sides = 8, a = RED, b = WHITE, n = Math.max(3, Math.round(h * 1.5))) {
    const g = prep(new THREE.CylinderGeometry(r, r, h, sides, n, true));
    const ca = C(a), cb = C(b);
    paint(g, (c, i) => ((i >> 1) % sides % 2 ? ca : cb));
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const w = ((p.getY(i) + h / 2) / h) * twist, s = Math.sin(w), k = Math.cos(w), px = p.getX(i), pz = p.getZ(i);
      p.setX(i, px * k + pz * s); p.setZ(i, pz * k - px * s);
    }
    return g.translate(x, y + h / 2, z);
  }
  const wire = (pts, r, color, segs, closed = false, sides = 3) => prep(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, closed), segs, r, sides, closed), C(color));

  const solids = [], trims = [], glows = [], pools = [], halos = []; // all the static scenery is collected here, then merged (trims: small stuff that casts no shadow)
  const townBulbs = [[], [], []];
  let bulbNo = 0;
  const addBulb = (x, y, z, r = 0.11) => { townBulbs[bulbNo % 3].push(gem(BULBS[bulbNo % 5], r, x, y, z)); bulbNo++; };
  const bake = (geoms, obj) => { obj.updateMatrix(); for (const g of geoms) g.applyMatrix4(obj.matrix); return geoms; };
  const pool = (x, z, r, color, k = 1) => pools.push([x, z, r, C(color).multiplyScalar(k)]);

  // ---------------------------------------------------------- ground: one polar mesh, plaza to horizon
  function heightAt(x, z) {
    const r = Math.hypot(x, z), f = smoothstep(16, 27, r);
    if (!f) return 0;
    const far = 1 + smoothstep(50, 150, r) * 2;
    return f * ((vnoise(x * 0.09 + 7, z * 0.09 + 3) * 1.7 + vnoise(x * 0.22 + 40, z * 0.22) * 0.5) * far - 0.5);
  }
  function makeGround() {
    const seg = 50, radii = [0];
    for (let r = 1.6; r < 28; r += 2.05) radii.push(r);
    for (let r = 31; r < 420; r *= 1.34) radii.push(r);
    radii.push(430);
    const pos = [], v = (ri, ai) => { const a = ((ai + (ri % 2) * 0.5) / seg) * TAU, r = radii[ri], x = Math.cos(a) * r, z = Math.sin(a) * r; return [x, heightAt(x, z), z]; };
    for (let ri = 0; ri < radii.length - 1; ri++) for (let ai = 0; ai < seg; ai++) {
      const a = v(ri, ai), b = v(ri, ai + 1), c = v(ri + 1, ai), d = v(ri + 1, ai + 1);
      if (ri % 2) { if (ri) pos.push(...a, ...b, ...d); pos.push(...a, ...d, ...c); } else { if (ri) pos.push(...a, ...b, ...c); pos.push(...b, ...d, ...c); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const snow = C('#e9f0f8'), bright = C('#f8fbff'), trod = C('#d6e1ee');
    paint(g, (c) => {
      const r = Math.hypot(c.x, c.z);
      const col = snow.clone().lerp(bright, vnoise(c.x * 0.4 + 9, c.z * 0.4 + 2));
      if (r < 7) col.lerp(trod, 0.75 * (1 - smoothstep(4.6, 7, r))); // trodden plaza round the tree
      return jit(col, r < 30 ? 0.022 : 0.012);
    });
    g.computeVertexNormals();
    return mesh(g, flatMat, false, true);
  }
  const ground = makeGround();
  group.add(ground);

  // ---------------------------------------------------------- the tree
  const TIERS = [[1.0, 3.1, 2.9], [2.5, 2.65, 2.6], [3.95, 2.15, 2.4], [5.3, 1.65, 2.2], [6.6, 1.15, 2.1]]; // base y, radius, height
  const TREE_TOP = 8.65;
  const treeR = (y) => Math.max(0, ...TIERS.map(([b, r, h]) => (y >= b && y <= b + h ? r * (1 - (y - b) / h) : 0)));
  const treeBulbs = [[], [], [], []];
  solids.push(tube('#6a4630', 0.42, 0.55, 1.3, 0, 0.65, 0));
  TIERS.forEach(([y, r, h], i) => {
    const g = prep(new THREE.ConeGeometry(r, h, 14, 4, true)).rotateY(i * 0.4).translate(0, y + h / 2, 0);
    const a = C(i % 2 ? '#1f7d46' : '#1a7040'), sn = C('#eaf4fb');
    paint(g, (c) => (c.y < y + h * (0.1 + 0.3 * vnoise(c.x * 1.9 + i * 9, c.z * 1.9 + 5)) && rand() > 0.25 ? sn : jit(a, 0.13)));
    solids.push(g);
    const pts = [], n = 28, waves = 7;
    for (let k = 0; k < n; k++) { // garland swags just above the rim
      const an = (k / n) * TAU, yy = y + 0.3 + 0.28 * Math.abs(Math.cos(an * waves / 2)), rr = r * (1 - (yy - y) / h) + 0.05;
      pts.push(new THREE.Vector3(Math.cos(an) * rr, yy, Math.sin(an) * rr));
    }
    trims.push(wire(pts, 0.065, i % 2 ? '#e8edf5' : GOLD, 28, true));
    const m = Math.round(r * 3.4); // baubles hang from the rim
    for (let k = 0; k < m; k++) {
      const an = (k / m) * TAU + i, s = 0.17 + (k % 3) * 0.03;
      trims.push(bit([RED, GOLD, '#3f8fe0', '#c84fd0', WHITE][(k + i) % 5], s, s, s, Math.cos(an) * r * 0.97, y - 0.06, Math.sin(an) * r * 0.97));
    }
  });
  for (let i = 0; i < 92; i++) { // lights wind up the tree in one long spiral
    const f = i / 92, y = lerp(1.45, 8.2, 1 - Math.pow(1 - f, 1.35)), a = i * 0.61, r = treeR(y) + 0.09;
    treeBulbs[i % 4].push(gem(BULBS[i % 5], 0.115, Math.cos(a) * r, y, Math.sin(a) * r));
  }
  pool(0, 0, 7.4, '#ffb45c', 0.55);

  const star = (() => { // faceted five-point star
    const pos = [], pt = (k) => { const a = (k / 10) * TAU + Math.PI / 2, r = k % 2 ? 0.36 : 0.86; return [Math.cos(a) * r, Math.sin(a) * r, 0]; };
    for (let k = 0; k < 10; k++) { pos.push(...pt(k), ...pt(k + 1), 0, 0, 0.24, ...pt(k + 1), ...pt(k), 0, 0, -0.24); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    paint(g, (c, i) => C(((i >> 1) + i) % 2 ? '#ffe676' : '#ffc42e'));
    const m = new THREE.Mesh(g, starMat);
    m.position.set(0, TREE_TOP + 0.55, 0);
    group.add(m);
    return m;
  })();
  const starHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: '#ffc850', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
  starHalo.position.copy(star.position); starHalo.scale.setScalar(4);
  group.add(starHalo);

  // ---------------------------------------------------------- buildings
  // Gable-fronted house facing +z, in its own space. Returns solid + glowing parts.
  function house({ W, D, H, rise, over = 0.45, wall, roof, roof2, chimney = 1, wins = [], sideWins = [], backWins = [], doorW = 0 }) {
    const s = [], t = [], glow = [];
    const wc = C(wall), beam = '#f6ead6';
    s.push(box(wall, W, H, D, 0, H / 2, 0));
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-W / 2, H, D / 2, W / 2, H, D / 2, 0, H + rise, D / 2, W / 2, H, -D / 2, -W / 2, H, -D / 2, 0, H + rise, -D / 2], 3));
    tri.computeVertexNormals();
    s.push(paint(tri, () => wc.clone().multiplyScalar(1.06)));
    for (const x of [-1, 1]) for (const z of [-1, 1]) s.push(box(beam, 0.2, H, 0.2, x * W / 2, H / 2, z * D / 2)); // corner posts
    s.push(box(beam, W + 0.1, 0.16, 0.12, 0, H, D / 2 + 0.03), box(SNOW, W + 0.5, 0.2, D + 0.5, 0, 0.08, 0));
    const ang = Math.atan2(rise, W / 2), L = (W / 2 + over) / Math.cos(ang), DD = D + over * 2, ca = C(roof), cb = C(roof2);
    for (const sd of [-1, 1]) {
      const lay = (len, th, dz, z, lift, paintFn, segs = 1) => { // a slab lying on the slope, measured from the ridge
        const g = prep(new THREE.BoxGeometry(len, th, dz, segs, 1, 1));
        paint(g, paintFn);
        g.translate(len / 2, lift + th / 2, 0).rotateZ(-ang);
        if (sd < 0) g.rotateY(Math.PI);
        return g.translate(0, H + rise, sd < 0 ? z : z);
      };
      s.push(lay(L, 0.16, DD, 0, 0, (c) => (Math.floor(((c.x + L / 2) / L) * 6) % 2 ? ca : cb), 6));
      const strips = 5;
      for (let i = 0; i < strips; i++) s.push(lay(L * (0.5 + rand() * 0.28), 0.17, DD / strips + 0.02, -DD / 2 + (i + 0.5) * DD / strips, 0.15, () => C(SNOW)));
      t.push(lay(L, 0.24, 0.14, D / 2 + over, -0.04, (c) => (Math.floor(((c.x + L / 2) / L) * 9) % 2 ? C(RED) : C(WHITE)), 9)); // candy trim
    }
    if (chimney) {
      const cx = -W * 0.27, cy = H + rise * 0.5;
      s.push(box('#a8564a', 0.6, 1.9, 0.6, cx, cy + 0.6, -D * 0.2), box('#7d3b34', 0.74, 0.16, 0.74, cx, cy + 1.5, -D * 0.2), box(SNOW, 0.7, 0.14, 0.7, cx, cy + 1.65, -D * 0.2));
    }
    const win = (x, y, z, ry, w = 0.8, h = 0.9) => {
      const put = (g) => g.rotateY(ry).translate(x, y, z);
      glow.push(put(card('#ffffff', w, h, 0, 0, 0.05)));
      t.push(put(box(beam, w + 0.2, 0.1, 0.1, 0, h / 2 + 0.04, 0.05)), put(box(SNOW, w + 0.3, 0.13, 0.22, 0, -h / 2 - 0.05, 0.08)),
        put(card(beam, 0.07, h, 0, 0, 0.08)), put(card(beam, w, 0.07, 0, 0, 0.08)),
        put(card(GREEN, 0.2, h, -w / 2 - 0.12, 0, 0.07)), put(card(GREEN, 0.2, h, w / 2 + 0.12, 0, 0.07)));
    };
    for (const [x, y] of wins) win(x, y, D / 2, 0);
    for (const [z, y, sd] of sideWins) win(sd * W / 2, y, z, sd * Math.PI / 2);
    for (const [x, y] of backWins) win(x, y, -D / 2, Math.PI);
    if (backWins.length) s.push(box(beam, W + 0.1, 0.16, 0.12, 0, H, -D / 2 - 0.03));
    if (doorW) {
      s.push(box('#5b3420', doorW, 1.45, 0.1, 0, 0.75, D / 2 + 0.03), bit(GOLD, 0.06, 0.06, 0.06, doorW * 0.3, 0.75, D / 2 + 0.12));
      const wr = prep(new THREE.TorusGeometry(0.2, 0.075, 4, 8), C('#1b7a40')); // wreath
      s.push(wr.translate(0, 1.12, D / 2 + 0.12), bit(RED, 0.09, 0.07, 0.05, 0, 0.92, D / 2 + 0.18));
    }
    return { s, t, glow };
  }
  // Coloured bulbs down both slopes of the front gable
  function gableLights(obj, W, D, H, rise, over, n) {
    for (const sd of [-1, 1]) for (let i = 0; i <= n; i++) {
      const f = i / n; if (sd > 0 && !i) continue;
      wp.set(sd * f * (W / 2 + over), H + rise - f * (rise / (W / 2)) * (W / 2 + over) - 0.1, D / 2 + over + 0.13).applyMatrix4(obj.matrix);
      addBulb(wp.x, wp.y, wp.z, 0.12);
    }
  }
  const site = (x, z, ry) => { const o = new THREE.Group(); o.position.set(x, 0, z); o.rotation.y = ry; o.updateMatrix(); o.updateMatrixWorld(); group.add(o); return o; };
  const world = (obj, x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(obj.matrix);

  // Santa's workshop
  const SHOP = { W: 7.2, D: 5, H: 3.1, rise: 3 };
  const shop = site(-10.2, -6.6, 0.52);
  {
    const { W, D, H, rise } = SHOP, F = D / 2;
    const h = house({ ...SHOP, wall: '#c8453f', roof: '#2f9e63', roof2: '#26854f', wins: [[-2.5, 1.6], [2.5, 1.6]], sideWins: [[-1.2, 1.6, 1], [1.2, 1.6, 1], [-1.2, 1.6, -1], [1.2, 1.6, -1]], backWins: [[-2.1, 1.6], [0, 1.6], [2.1, 1.6], [0, 4.3]] });
    h.glow.push(box('#ffffff', 2.0, 2.15, 0.04, 0, 1.12, F + 0.03));                                   // the lit room behind the doors
    h.s.push(box('#f6ead6', 0.2, 2.4, 0.22, -1.1, 1.2, F + 0.1), box('#f6ead6', 0.2, 2.4, 0.22, 1.1, 1.2, F + 0.1), box('#f6ead6', 2.5, 0.22, 0.24, 0, 2.38, F + 0.1), box(SNOW, 2.7, 0.14, 0.36, 0, 2.54, F + 0.14));
    const dial = prep(new THREE.CylinderGeometry(0.78, 0.78, 0.14, 16), C(GOLD)).rotateX(Math.PI / 2).translate(0, 4.35, F + 0.08);
    const face = prep(new THREE.CylinderGeometry(0.66, 0.66, 0.06, 16), C('#fffaf0')).rotateX(Math.PI / 2).translate(0, 4.35, F + 0.17);
    h.s.push(dial, face);
    for (let i = 0; i < 12; i++) h.t.push(box(DARK, 0.05, i % 3 ? 0.09 : 0.17, 0.03, 0, 0.54, 0).rotateZ((i / 12) * TAU).translate(0, 4.35, F + 0.2));
    const cy = H + rise; // bell cupola on the ridge
    h.s.push(box('#f6ead6', 1.1, 0.7, 1.1, 0, cy + 0.15, 0));
    for (const x of [-1, 1]) for (const z of [-1, 1]) h.s.push(box('#f6ead6', 0.12, 0.8, 0.12, x * 0.45, cy + 0.85, z * 0.45));
    h.s.push(prep(new THREE.ConeGeometry(0.95, 0.9, 4), C('#c8453f')).rotateY(Math.PI / 4).translate(0, cy + 1.65, 0), prep(new THREE.ConeGeometry(0.55, 0.52, 4), C(SNOW)).rotateY(Math.PI / 4).translate(0, cy + 1.88, 0), bit(GOLD, 0.13, 0.13, 0.13, 0, cy + 2.2, 0));
    solids.push(...bake(h.s, shop)); trims.push(...bake(h.t, shop)); glows.push(...bake(h.glow, shop));
    gableLights(shop, W, D, H, rise, 0.45, 9);
    const p = world(shop, 0, 0, F + 1.9); pool(p.x, p.z, 3.4, '#ffb45c', 0.8);
  }
  const doors = [-1, 1].map((sd) => {
    const g = new THREE.Group();
    g.position.set(sd * 1.0, 0, SHOP.D / 2 + 0.09);
    const m = part(box('#2c7d4b', 0.98, 2.1, 0.09, -sd * 0.49, 1.08, 0), box('#f6ead6', 0.7, 0.08, 0.03, -sd * 0.49, 1.5, 0.06), box('#f6ead6', 0.7, 0.08, 0.03, -sd * 0.49, 0.6, 0.06), bit(GOLD, 0.07, 0.07, 0.07, -sd * 0.84, 1.05, 0.08));
    m.castShadow = false;
    g.add(m); shop.add(g);
    return g;
  });
  const hands = [[0.4, 0.09], [0.56, 0.06]].map(([len, w]) => {
    const m = part(box(DARK, w, len, 0.03, 0, len / 2 - 0.05, 0));
    m.castShadow = false;
    m.position.set(0, 4.35, SHOP.D / 2 + 0.24 + (w < 0.08 ? 0.04 : 0));
    shop.add(m);
    return m;
  });
  const shopBell = part(prep(new THREE.CylinderGeometry(0.12, 0.3, 0.42, 8), C(GOLD)).translate(0, -0.25, 0), bit('#a87818', 0.08, 0.08, 0.08, 0, -0.5, 0));
  shopBell.castShadow = false;
  shopBell.position.set(0, SHOP.H + SHOP.rise + 1.2, 0);
  shop.add(shopBell);

  // Two elf cottages
  const cottages = [
    { at: [-15.2, 3.6, 1.12], o: { W: 4, D: 3.4, H: 2, rise: 1.9, wall: '#f0c257', roof: '#3c74c4', roof2: '#3263aa', wins: [[-1.25, 1.1], [1.25, 1.1]], sideWins: [[0, 1.1, 1], [0, 1.1, -1]], backWins: [[-0.9, 1.1], [0.9, 1.1]], doorW: 0.85 } },
    { at: [2.6, -14.2, -0.12], o: { W: 4.2, D: 3.6, H: 2.1, rise: 2.2, wall: '#6fc3b8', roof: '#b0489a', roof2: '#973b84', wins: [[-1.3, 1.15], [1.3, 1.15]], sideWins: [[0, 1.15, 1], [0, 1.15, -1]], backWins: [[-0.95, 1.15], [0.95, 1.15]], doorW: 0.85 } },
  ].map(({ at, o }) => {
    const obj = site(...at), h = house(o);
    solids.push(...bake(h.s, obj)); trims.push(...bake(h.t, obj)); glows.push(...bake(h.glow, obj));
    gableLights(obj, o.W, o.D, o.H, o.rise, 0.45, 5);
    const p = world(obj, 0, 0, o.D / 2 + 1.1); pool(p.x, p.z, 2.6, '#ffb45c', 0.65);
    return { obj, o, smoke: world(obj, -o.W * 0.27, o.H + o.rise * 0.5 + 1.8, -o.D * 0.2) };
  });
  const shopSmoke = world(shop, -SHOP.W * 0.27, SHOP.H + SHOP.rise * 0.5 + 1.8, -SHOP.D * 0.2);

  // Reindeer stable: open front, lean-to roof, hay
  const stable = site(11.6, -5.8, -0.55);
  {
    const s = [], W = 6, D = 3.4, plank = (c) => jit(C(c), 0.08);
    const back = prep(new THREE.BoxGeometry(W, 2.3, 0.14, 10, 1, 1)); paint(back, (c) => plank(Math.floor((c.x + 3) / 0.6) % 2 ? '#8f5b36' : '#7d4e2d'));
    s.push(back.translate(0, 1.15, -D / 2));
    for (const x of [-1, 1]) s.push(box('#7d4e2d', 0.14, 2.4, D, x * W / 2, 1.2, 0));
    for (const x of [-W / 2, 0, W / 2]) s.push(candy(0.13, 2.9, x, 0, D / 2, 4, 6));
    const slope = 0.17, rf = prep(new THREE.BoxGeometry(W + 0.9, 0.18, D + 1.1, 1, 1, 5));
    paint(rf, (c) => (Math.floor(((c.z + 2.25) / 4.5) * 5) % 2 ? C('#c8453f') : C('#ac3833')));
    s.push(rf.rotateX(slope).translate(0, 2.75, 0));
    for (let i = 0; i < 6; i++) { const dz = D * (0.72 + rand() * 0.3); s.push(box(SNOW, (W + 0.9) / 6 + 0.02, 0.2, dz, -W / 2 - 0.45 + (i + 0.5) * (W + 0.9) / 6, 0.19, -(D + 1.1 - dz) / 2).rotateX(slope).translate(0, 2.75, 0)); }
    s.push(box('#e0b04a', 0.9, 0.55, 0.7, -1.4, 0.28, -1.1), box('#d3a23e', 0.9, 0.55, 0.7, 1.5, 0.28, -1.1), box('#e8bd5a', 0.8, 0.5, 0.6, 1.4, 0.8, -1.15));
    for (const [x, z] of [[-1.5, 0.4], [1.5, 0.3], [0, -0.6]]) s.push(prep(new THREE.ConeGeometry(0.95, 0.14, 7), C('#d9ae52')).translate(x, 0.07, z));
    s.push(box(WOOD, 1.5, 0.35, 0.5, 0, 0.45, 0.75), box('#ffe08a', 1.3, 0.1, 0.36, 0, 0.62, 0.75)); // feed trough
    solids.push(...bake(s, stable));
    glows.push(...bake([bit('#ffffff', 0.15, 0.2, 0.15, 0, 2.2, 1.5)], stable));
    const p = world(stable, 0, 0, 0.8); pool(p.x, p.z, 3.6, '#ffb45c', 0.75);
    for (let i = 0; i <= 12; i++) { wp.set(-3.4 + i * 0.567, 2.32, 2.28).applyMatrix4(stable.matrix); addBulb(wp.x, wp.y, wp.z, 0.12); }
  }

  // Lamp posts and strings of lights between them and the buildings
  const LAMPS = [[-5.9, 4.0], [5.9, 3.4], [6.0, -4.6], [-4.7, -7.4], [14.0, 0.6], [-11.6, 6.6], [-0.8, -10.6]];
  const LAMP_H = 3.7;
  for (const [x, z] of LAMPS) {
    solids.push(candy(0.1, LAMP_H - 0.3, x, 0, z, 7, 6), tube(DARK, 0.2, 0.28, 0.3, x, 0.12, z), tube(DARK, 0.26, 0.16, 0.1, x, LAMP_H - 0.3, z),
      cone(DARK, 0.38, 0.32, 6, x, LAMP_H + 0.42, z), cone(SNOW, 0.32, 0.26, 6, x, LAMP_H + 0.53, z), bit(RED, 0.16, 0.1, 0.12, x, LAMP_H - 0.62, z + 0.1));
    glows.push(prep(new THREE.CylinderGeometry(0.24, 0.17, 0.5, 6), C('#ffffff')).translate(x, LAMP_H, z));
    halos.push([x, LAMP_H, z]);
    pool(x, z, 2.7, '#ffa850', 0.72);
  }
  const lampTop = (i) => new THREE.Vector3(LAMPS[i][0], LAMP_H + 0.2, LAMPS[i][1]);
  function string(a, b, sag = 0.8) {
    const len = a.distanceTo(b), n = Math.round(len / 0.75), pts = [];
    for (let i = 0; i <= 8; i++) { const f = i / 8; pts.push(a.clone().lerp(b, f)); pts[i].y -= sag * 4 * f * (1 - f); }
    trims.push(wire(pts, 0.022, '#26402f', 8));
    for (let i = 1; i < n; i++) { const f = i / n; wp.copy(a).lerp(b, f); addBulb(wp.x, wp.y - sag * 4 * f * (1 - f) - 0.12, wp.z); }
  }
  string(lampTop(0), lampTop(1), 1.0);
  string(lampTop(1), lampTop(2));
  string(lampTop(2), lampTop(6));
  string(lampTop(6), lampTop(3), 0.5);
  string(lampTop(3), world(shop, SHOP.W / 2 + 0.3, 2.95, SHOP.D / 2 + 0.3), 0.3);
  string(lampTop(0), world(shop, SHOP.W / 2 + 0.3, 2.9, SHOP.D / 2 + 0.3));
  string(lampTop(0), lampTop(5), 0.7);
  string(lampTop(1), lampTop(4));
  string(lampTop(2), world(stable, -3.3, 2.7, 1.9), 0.4);

  // Snow drifts against things, small firs round the edge of the village, candy-cane fence
  for (const [x, z, s] of [[-6.6, -9.6, 1.2], [7.4, -8.8, 1.3], [-14.6, -1.4, 1.1], [16, -2.6, 1.3], [-9.4, 9.8, 1.0], [13.4, 9.4, 1.1], [-1.9, -16.2, 1.2], [6.4, -13.4, 1.0], [2.4, 13.4, 0.9]]) {
    solids.push(blob(SNOW, 1.5 * s, 0.55 * s, 1.1 * s, x, 0.05, z), bit('#e6eff9', 0.8 * s, 0.4 * s, 0.7 * s, x + 1.2 * s, 0.05, z + 0.4));
  }
  function fir(list, x, z, h, tiers = 3) {
    const y0 = heightAt(x, z) - 0.1;
    for (let i = 0; i < tiers; i++) {
      const f = i / tiers, r = h * lerp(0.36, 0.17, f), ch = h * 0.46;
      const g = prep(new THREE.ConeGeometry(r, ch, 7, 2, true)).rotateY(i + x).translate(x, y0 + h * (0.12 + f * 0.62) + ch / 2, z), base = y0 + h * (0.12 + f * 0.62);
      const col = jit(C(i % 2 ? '#2c7550' : '#256747'), 0.1), sn = C('#e9f2fb');
      list.push(paint(g, (c) => (c.y > base + ch * 0.45 ? sn : col)));
    }
    list.push(prep(new THREE.CylinderGeometry(h * 0.04, h * 0.05, h * 0.16, 4, 1, true), C('#5e4130')).translate(x, y0 + h * 0.06, z));
  }
  for (const [x, z, h] of [[-7.6, -13.4, 3.6], [-10.8, -13.8, 4.4], [8.4, -13.6, 4.2], [12, -12.4, 3.4], [17.6, -7.4, 4.0], [-17.8, -3.6, 4.2], [-18, 8.6, 3.2], [18.6, 3.2, 3.0], [-4.6, -17.6, 3.8]]) fir(solids, x, z, h);
  for (let i = 0; i < 9; i++) { // little candy canes along the front path
    const x = -10.4 + i * 2.6, z = 14.6 - Math.abs(x) * 0.12;
    solids.push(candy(0.07, 0.8, x, 0, z, 3, 4));
    for (let k = 0; k < 4; k++) { const a = Math.PI - (k + 0.5) * Math.PI / 4; solids.push(box(k % 2 ? RED : WHITE, 0.14, 0.14, 0.13, 0, 0, 0).rotateZ(a - Math.PI / 2).translate(x + 0.2 + Math.cos(a) * 0.2, 0.8 + Math.sin(a) * 0.2, z)); }
  }

  // ---------------------------------------------------------- the pole and its sign
  const POLE = { x: -4.3, z: 5.7, h: 4.6 };
  solids.push(tube(SNOW, 0.75, 1.15, 0.45, POLE.x, 0.2, POLE.z), tube(GOLD, 0.45, 0.5, 0.14, POLE.x, 0.48, POLE.z));
  const pole = part(candy(0.27, POLE.h, 0, 0, 0, 9, 8, RED, WHITE, 16), blob(GOLD, 0.52, 0.52, 0.52, 0, POLE.h + 0.42, 0), tube(GOLD, 0.34, 0.34, 0.12, 0, POLE.h, 0));
  pole.position.set(POLE.x, 0.5, POLE.z);
  group.add(pole);
  halos.push([POLE.x, POLE.h + 0.92, POLE.z]);
  const SIGN = { x: POLE.x - 2.15, z: POLE.z + 0.55, ry: 0.12 };
  solids.push(...bake([box(WOOD, 0.13, 1.7, 0.13, -0.75, 0.85, 0), box(WOOD, 0.13, 1.7, 0.13, 0.75, 0.85, 0), box('#a36c40', 2.3, 0.72, 0.1, 0, 1.45, 0.08), box(SNOW, 2.4, 0.13, 0.24, 0, 1.87, 0.08)],
    new THREE.Object3D().translateX(SIGN.x).translateZ(SIGN.z).rotateY(SIGN.ry)));

  // All lettering shares one texture and (bar the holiday banner) one mesh
  const signTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 512;
    const g = cv.getContext('2d');
    g.textAlign = 'center'; g.textBaseline = 'middle';
    [['NORTH POLE', '#a36c40', '#fff6e0', 74], ["SANTA'S WORKSHOP", '#2c7d4b', '#ffe9a8', 50], ['REINDEER', '#a36c40', '#fff6e0', 80], ['Merry Christmas!', '#c42638', '#ffffff', 60]].forEach(([text, bg, fg, px], i) => {
      g.fillStyle = bg; g.fillRect(0, i * 128, 512, 128);
      g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(9, i * 128 + 9, 494, 110);
      g.fillStyle = fg; g.font = `bold ${px}px Georgia, serif`; g.fillText(text, 256, i * 128 + 67, 470);
    });
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const signMat = new THREE.MeshLambertMaterial({ map: signTex });
  const plate = (row, w, h) => { // a quad showing one row of the lettering
    const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
    for (let i = 0; i < 4; i++) uv.setY(i, 1 - (row + (uv.getY(i) > 0.5 ? 0.02 : 0.98)) / 4);
    return g;
  };
  const signs = new THREE.Mesh(mergeGeometries([
    plate(0, 2.15, 0.6).translate(0, 1.45, 0.14).rotateY(SIGN.ry).translate(SIGN.x, 0, SIGN.z),
    plate(1, 3.0, 0.6).translate(0, 3.08, SHOP.D / 2 + 0.14).applyMatrix4(shop.matrix),
    plate(2, 1.7, 0.42).translate(0, 2.62, 2.42).applyMatrix4(stable.matrix),
  ]), signMat);
  group.add(signs);
  const banner = new THREE.Mesh(mergeGeometries([plate(3, 5.4, 1.2), plate(3, 5.4, 1.2).rotateY(Math.PI).translate(0, 0, -0.06)]), signMat); // shown 24-26 December
  banner.position.set(0, 4.05, 0.5);
  stable.add(banner);
  const isChristmas = () => { const d = new Date(); return d.getMonth() === 11 && d.getDate() >= 24 && d.getDate() <= 26; };

  // ---------------------------------------------------------- railway round the tree
  const RAIL = 4.35;
  for (const r of [RAIL - 0.24, RAIL + 0.24]) trims.push(prep(new THREE.RingGeometry(r - 0.04, r + 0.04, 40), C('#6d7683')).rotateX(-Math.PI / 2).translate(0, 0.1, 0));
  for (let i = 0; i < 26; i++) trims.push(box('#7a4f30', 0.8, 0.07, 0.22, RAIL, 0.035, 0).rotateY((i / 26) * TAU));
  const wheel = (x, y, z, r) => prep(new THREE.CylinderGeometry(r, r, 0.07, 8), C(DARK)).rotateZ(Math.PI / 2).translate(x, y, z);
  const wheels = (r, zs) => zs.flatMap((z) => [wheel(-0.27, r + 0.1, z, r), wheel(0.27, r + 0.1, z, r)]);
  const cars = [
    part(box('#b7202f', 0.5, 0.16, 1.15, 0, 0.36, 0), prep(new THREE.CylinderGeometry(0.22, 0.22, 0.7, 8), C(GREEN)).rotateX(Math.PI / 2).translate(0, 0.64, 0.18), box(RED, 0.52, 0.62, 0.42, 0, 0.72, -0.36), box(GOLD, 0.62, 0.08, 0.54, 0, 1.06, -0.36),
      tube(DARK, 0.13, 0.08, 0.32, 0, 0.98, 0.36), prep(new THREE.CylinderGeometry(0.235, 0.235, 0.06, 8), C(GOLD)).rotateX(Math.PI / 2).translate(0, 0.64, 0.52), bit(GOLD, 0.08, 0.1, 0.08, 0, 0.9, 0.08), cone(GOLD, 0.26, 0.24, 4, 0, 0.3, 0.68), ...wheels(0.14, [-0.36, 0.02, 0.38])),
    part(box('#2f7fd0', 0.56, 0.36, 0.86, 0, 0.5, 0), box(GOLD, 0.6, 0.05, 0.9, 0, 0.69, 0), box(RED, 0.26, 0.26, 0.26, -0.1, 0.8, 0.2), box('#8b52c8', 0.24, 0.3, 0.24, 0.12, 0.82, -0.1), bit('#ffd23c', 0.15, 0.15, 0.15, -0.1, 0.8, -0.24), ...wheels(0.12, [-0.26, 0.26])),
    part(box('#f0a62c', 0.56, 0.36, 0.86, 0, 0.5, 0), box(RED, 0.6, 0.05, 0.9, 0, 0.69, 0), blob('#a8703c', 0.18, 0.2, 0.17, 0, 0.84, 0), bit('#a8703c', 0.15, 0.15, 0.15, 0, 1.1, 0.02), bit('#a8703c', 0.06, 0.06, 0.05, -0.12, 1.22, 0), bit('#a8703c', 0.06, 0.06, 0.05, 0.12, 1.22, 0), bit('#3a2412', 0.04, 0.03, 0.03, 0, 1.09, 0.17), ...wheels(0.12, [-0.26, 0.26])),
    part(box(GREEN, 0.56, 0.36, 0.86, 0, 0.5, 0), box(WHITE, 0.6, 0.05, 0.9, 0, 0.69, 0), candy(0.06, 0.5, -0.12, 0.65, 0.15, 3, 6), candy(0.06, 0.46, 0.12, 0.65, 0.05, 3, 6), box('#ff7ad0', 0.28, 0.24, 0.28, 0, 0.8, -0.22), ...wheels(0.12, [-0.26, 0.26])),
  ];
  cars.forEach((c) => group.add(c));
  const CAR_GAP = [0, 1.22, 2.3, 3.38];
  let trainA = 0.6, trainBoost = 0, puffIn = 0;
  function setTrain() {
    cars.forEach((c, i) => { const a = trainA - CAR_GAP[i] / RAIL; c.position.set(Math.cos(a) * RAIL, 0, Math.sin(a) * RAIL); c.rotation.y = -a; });
  }
  setTrain();

  // ---------------------------------------------------------- toys (hidden until something pops)
  const TOYS = [
    () => part(blob('#b9793f', 0.24, 0.27, 0.22, 0, 0.27, 0), blob('#b9793f', 0.2, 0.19, 0.18, 0, 0.66, 0), bit('#b9793f', 0.08, 0.08, 0.06, -0.16, 0.82, 0), bit('#b9793f', 0.08, 0.08, 0.06, 0.16, 0.82, 0), bit('#efd3a4', 0.1, 0.08, 0.08, 0, 0.61, 0.15), bit(DARK, 0.03, 0.03, 0.03, -0.07, 0.71, 0.17), bit(DARK, 0.03, 0.03, 0.03, 0.07, 0.71, 0.17), bit(DARK, 0.035, 0.03, 0.03, 0, 0.64, 0.23), box(RED, 0.26, 0.08, 0.1, 0, 0.47, 0.17), bit('#a86a34', 0.09, 0.09, 0.13, -0.15, 0.08, 0.18), bit('#a86a34', 0.09, 0.09, 0.13, 0.15, 0.08, 0.18)),
    () => part(tube(DARK, 0.13, 0.15, 0.2, 0, 0.1, 0), tube('#2456b8', 0.14, 0.14, 0.2, 0, 0.3, 0), tube(RED, 0.18, 0.15, 0.34, 0, 0.55, 0), box(WHITE, 0.07, 0.34, 0.04, 0, 0.55, 0.16), bit('#f2c6a0', 0.13, 0.13, 0.13, 0, 0.82, 0), tube(DARK, 0.15, 0.13, 0.28, 0, 1.03, 0), box(GOLD, 0.1, 0.06, 0.05, 0, 0.98, 0.14), box(RED, 0.07, 0.3, 0.09, -0.22, 0.55, 0), box(RED, 0.07, 0.3, 0.09, 0.22, 0.55, 0)),
    () => part(box('#7fa6c8', 0.38, 0.36, 0.26, 0, 0.42, 0), box('#9fc2de', 0.28, 0.24, 0.24, 0, 0.76, 0), bit('#ffe04a', 0.045, 0.045, 0.03, -0.07, 0.78, 0.13), bit('#ffe04a', 0.045, 0.045, 0.03, 0.07, 0.78, 0.13), tube(RED, 0.02, 0.02, 0.16, 0, 0.95, 0), bit(RED, 0.05, 0.05, 0.05, 0, 1.05, 0), box('#51718c', 0.12, 0.24, 0.16, -0.1, 0.12, 0), box('#51718c', 0.12, 0.24, 0.16, 0.1, 0.12, 0), box('#51718c', 0.09, 0.3, 0.1, -0.25, 0.42, 0), box('#51718c', 0.09, 0.3, 0.1, 0.25, 0.42, 0), box(GOLD, 0.16, 0.12, 0.03, 0, 0.42, 0.14)),
    () => part(blob('#ffd23c', 0.25, 0.2, 0.32, 0, 0.24, 0), blob('#ffd23c', 0.16, 0.16, 0.16, 0, 0.54, 0.16), cone('#ff8a2a', 0.08, 0.18, 5, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 0.52, 0.36), bit(DARK, 0.03, 0.03, 0.03, -0.09, 0.6, 0.28), bit(DARK, 0.03, 0.03, 0.03, 0.09, 0.6, 0.28), bit('#f5b92a', 0.06, 0.11, 0.18, -0.24, 0.28, -0.04), bit('#f5b92a', 0.06, 0.11, 0.18, 0.24, 0.28, -0.04)),
    () => part(tube(WHITE, 0.16, 0.18, 0.5, 0, 0.42, 0), cone(RED, 0.17, 0.3, 7, 0, 0.82, 0), bit('#4fb4ff', 0.07, 0.07, 0.04, 0, 0.5, 0.16), ...[0, 1, 2].map((k) => box(RED, 0.05, 0.28, 0.2, 0, 0.18, 0.2).rotateY((k / 3) * TAU + 0.5)), cone('#ffb02e', 0.11, 0.2, 6, 0, 0, 0).rotateX(Math.PI).translate(0, 0.1, 0)),
    () => part(cone('#8b52c8', 0.3, 0.32, 10, 0, 0, 0).rotateX(Math.PI).translate(0, 0.2, 0), tube(GOLD, 0.31, 0.31, 0.08, 0, 0.4, 0), cone('#ff5a7a', 0.3, 0.22, 10, 0, 0.55, 0), tube(WHITE, 0.03, 0.03, 0.3, 0, 0.75, 0), bit(GOLD, 0.06, 0.06, 0.06, 0, 0.92, 0)),
  ];
  const hide = (m, parent) => { m.visible = false; m.castShadow = false; parent.add(m); return m; };

  // Presents under the tree: the box is static scenery, only the lid and the toy move
  const PRESENTS = [[-2.7, 1.9, 0.95, RED, GOLD], [-1.05, 3.15, 0.8, '#2f7fd0', WHITE], [0.75, 3.05, 1.0, GREEN, RED], [2.5, 2.2, 0.85, '#8b52c8', GOLD], [3.0, -1.4, 0.95, '#f0a62c', RED], [-2.3, -2.4, 0.9, '#ff6fae', WHITE]];
  const presents = PRESENTS.map(([x, z, s, col, rib], i) => {
    const ry = (rand() - 0.5) * 0.7, h = s * (0.62 + (i % 3) * 0.12), o = new THREE.Object3D();
    o.position.set(x, 0, z); o.rotation.y = ry;
    solids.push(...bake([box(col, s, h, s, 0, h / 2, 0), box(rib, s + 0.02, h, s * 0.16, 0, h / 2, 0), box(rib, s * 0.16, h, s + 0.02, 0, h / 2, 0)], o));
    const lidCol = '#' + C(col).multiplyScalar(0.85).getHexString(), w = s * 1.08;
    const lid = part(box(lidCol, w, 0.17, w, 0, 0.085, 0), box(rib, w + 0.02, 0.18, s * 0.16, 0, 0.09, 0), box(rib, s * 0.16, 0.18, w + 0.02, 0, 0.09, 0),
      spun(bit(rib, s * 0.19, 0.08, 0.1, s * 0.16, 0, 0), 0, 0, 0.5).translate(0, 0.2, 0), spun(bit(rib, s * 0.19, 0.08, 0.1, -s * 0.16, 0, 0), 0, 0, -0.5).translate(0, 0.2, 0));
    lid.position.set(x, h, z); lid.rotation.y = ry; lid.castShadow = false;
    group.add(lid);
    return { lid, toy: hide(TOYS[i](), group), x, z, h, s, ry };
  });

  // ---------------------------------------------------------- Santa
  const SANTA = { x: 0.2, z: 9.6, ry: 0.1 };
  const santa = new THREE.Group();
  santa.position.set(SANTA.x, 0, SANTA.z); santa.rotation.y = SANTA.ry;
  santa.add(part(
    box(DARK, 0.3, 0.42, 0.44, -0.24, 0.21, 0.05), box(DARK, 0.3, 0.42, 0.44, 0.24, 0.21, 0.05), blob(RED, 0.68, 0.7, 0.6, 0, 0.98, 0),
    tube(WHITE, 0.6, 0.64, 0.17, 0, 0.5, 0), tube(DARK, 0.7, 0.7, 0.14, 0, 0.98, 0).scale(1, 1, 0.9), box(GOLD, 0.24, 0.2, 0.08, 0, 0.98, 0.62),
    box(WHITE, 0.16, 0.44, 0.08, 0, 1.36, 0.5), blob('#f4c4a2', 0.34, 0.33, 0.31, 0, 1.84, 0.04),
    blob(WHITE, 0.33, 0.36, 0.2, 0, 1.58, 0.24), bit(WHITE, 0.2, 0.07, 0.08, 0, 1.76, 0.37), bit('#ee8f7a', 0.075, 0.07, 0.07, 0, 1.85, 0.38),
    bit(DARK, 0.04, 0.05, 0.03, -0.12, 1.94, 0.33), bit(DARK, 0.04, 0.05, 0.03, 0.12, 1.94, 0.33), bit(WHITE, 0.09, 0.03, 0.04, -0.13, 2.03, 0.33), bit(WHITE, 0.09, 0.03, 0.04, 0.13, 2.03, 0.33),
    tube(WHITE, 0.36, 0.38, 0.15, 0, 2.1, 0), spun(cone(RED, 0.33, 0.6, 8, 0, 0.3, 0), 0, 0, -0.35).translate(0, 2.12, 0), bit(WHITE, 0.12, 0.12, 0.12, 0.22, 2.68, 0),
    spun(tube(RED, 0.17, 0.2, 0.62, 0, -0.28, 0), 0, 0, -0.5).translate(-0.55, 1.42, 0), bit(WHITE, 0.17, 0.12, 0.17, -0.83, 0.94, 0), bit(GREEN, 0.14, 0.14, 0.14, -0.88, 0.82, 0.02),
  ));
  const santaArm = part(tube(RED, 0.2, 0.17, 0.6, 0, -0.28, 0), bit(WHITE, 0.18, 0.12, 0.18, 0, -0.58, 0), bit(GREEN, 0.15, 0.16, 0.15, 0, -0.74, 0));
  santaArm.position.set(0.52, 1.44, 0); santaArm.rotation.z = 0.5;
  santa.add(santaArm);
  group.add(santa);
  function speech(lines) { // like the kit's bubble, but wide enough for two lines
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
    const g = cv.getContext('2d');
    g.fillStyle = '#ffffff';
    g.beginPath(); g.ellipse(128, 54, 124, 52, 0, 0, TAU); g.fill();
    g.beginPath(); g.moveTo(104, 96); g.lineTo(122, 127); g.lineTo(144, 98); g.fill();
    g.fillStyle = '#b3202f'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold ${lines.length > 1 ? 38 : 46}px sans-serif`;
    lines.forEach((l, i) => g.fillText(l, 128, 56 + (i - (lines.length - 1) / 2) * 40, 212));
    const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, fog: false, depthWrite: false }));
    s.renderOrder = 3; s.visible = false; s.position.set(0, 3.75, 0);
    return s;
  }
  const hoho = speech(['Ho ho ho!']), merry = speech(['Merry', 'Christmas!']);
  santa.add(hoho, merry);

  // ---------------------------------------------------------- elves
  function makeElf(coat, hat, armsUp) {
    const g = [box('#6b3f22', 0.15, 0.14, 0.32, -0.12, 0.07, 0.05), box('#6b3f22', 0.15, 0.14, 0.32, 0.12, 0.07, 0.05), tube(WHITE, 0.07, 0.07, 0.3, -0.12, 0.26, 0), tube(RED, 0.07, 0.07, 0.3, 0.12, 0.26, 0),
      cone(coat, 0.36, 0.78, 8, 0, 0.72, 0), tube(DARK, 0.265, 0.285, 0.07, 0, 0.58, 0), bit(GOLD, 0.06, 0.06, 0.03, 0, 0.58, 0.28), tube(WHITE, 0.17, 0.2, 0.08, 0, 0.99, 0),
      blob('#f6cba6', 0.24, 0.23, 0.22, 0, 1.2, 0), bit('#f0a98c', 0.04, 0.04, 0.05, 0, 1.18, 0.23), bit(DARK, 0.03, 0.045, 0.02, -0.09, 1.25, 0.2), bit(DARK, 0.03, 0.045, 0.02, 0.09, 1.25, 0.2),
      spun(cone('#f6cba6', 0.07, 0.24, 4, 0, 0, 0), 0, 0, 1.25).translate(-0.3, 1.24, 0), spun(cone('#f6cba6', 0.07, 0.24, 4, 0, 0, 0), 0, 0, -1.25).translate(0.3, 1.24, 0),
      tube(WHITE, 0.23, 0.245, 0.09, 0, 1.36, 0), cone(hat, 0.22, 0.52, 7, 0, 1.65, 0), bit(GOLD, 0.07, 0.07, 0.07, 0, 1.93, 0)];
    for (const sd of armsUp ? [-1, 1] : [-1]) g.push(spun(tube(coat, 0.07, 0.08, 0.42, 0, armsUp ? 0.2 : -0.2, 0), 0, 0, armsUp ? -sd * 0.8 : sd * 0.6).translate(sd * 0.17, 0.9, 0), bit('#f6cba6', 0.07, 0.07, 0.07, sd * (armsUp ? 0.48 : 0.42), armsUp ? 1.2 : 0.56, 0));
    return part(...g);
  }
  const ELVES = [[-7.1, 1.55, 0.55], [-8.2, -0.9, 0.7], [-1.3, 5.7, 0.1]]; // hammering at the bench, dancing by the workshop, dancing by the tree
  const elves = ELVES.map(([x, z, ry], i) => {
    const o = new THREE.Group();
    o.add(makeElf([GREEN, RED, '#2f7fd0'][i], [RED, GREEN, GOLD][i], i > 0));
    o.position.set(x, 0, z); o.rotation.y = ry; group.add(o);
    return o;
  });
  const hammer = part(tube(GREEN, 0.07, 0.08, 0.36, 0, 0, 0.18).rotateX(0).applyMatrix4(new THREE.Matrix4().makeTranslation(0, -0.18, -0.18)).rotateX(-Math.PI / 2), bit('#f6cba6', 0.07, 0.07, 0.07, 0, 0, 0.38), tube(WOOD, 0.03, 0.03, 0.42, 0, 0.14, 0.4), box('#8a93a0', 0.13, 0.13, 0.28, 0, 0.36, 0.42));
  hammer.position.set(0.2, 0.92, 0.02); hammer.castShadow = false; hammer.rotation.x = -0.5;
  elves[0].add(hammer);
  { // the elf's bench with a half-made toy
    const o = new THREE.Object3D(); o.position.copy(elves[0].position); o.rotation.y = ELVES[0][2]; o.translateZ(0.85);
    solids.push(...bake([box('#a36c40', 1.7, 0.12, 0.7, 0.1, 0.62, 0), box(WOOD, 0.12, 0.6, 0.55, -0.62, 0.3, 0), box(WOOD, 0.12, 0.6, 0.55, 0.82, 0.3, 0), box('#4fb4ff', 0.34, 0.26, 0.26, 0.2, 0.8, 0), box(RED, 0.2, 0.2, 0.2, -0.4, 0.78, 0.05), box(GOLD, 0.2, 0.2, 0.2, 0.62, 0.78, 0), box(GREEN, 0.18, 0.18, 0.18, 0.62, 0.97, 0)], o));
  }

  // ---------------------------------------------------------- reindeer and sleigh
  function deerParts(nose) {
    const c = '#96623c', d = '#7a4c2c', l = '#c99c70', a = '#e4cba4', g = [
      blob(c, 0.32, 0.35, 0.66, 0, 1.0, 0), bit(l, 0.24, 0.27, 0.24, 0, 0.98, 0.5), spun(tube(c, 0.14, 0.21, 0.72, 0, 0, 0), 0.5, 0, 0).translate(0, 1.38, 0.62),
      bit(c, 0.19, 0.2, 0.29, 0, 1.74, 0.86), bit(l, 0.125, 0.12, 0.16, 0, 1.68, 1.1), gem(DARK, 0.045, -0.15, 1.8, 0.96), gem(DARK, 0.045, 0.15, 1.8, 0.96),
      bit(WHITE, 0.12, 0.12, 0.13, 0, 1.17, -0.66), spun(tube(RED, 0.215, 0.235, 0.12, 0, 0, 0), 0.5, 0, 0).translate(0, 1.27, 0.57), bit(GOLD, 0.08, 0.08, 0.08, 0, 1.12, 0.77),
      box(RED, 0.66, 0.46, 0.36, 0, 1.15, -0.05)];
    for (const x of [-1, 1]) {
      g.push(spun(gem(c, 0.12, 0, 0, 0).scale(1, 0.45, 0.6), 0, 0, x * 0.3).translate(x * 0.24, 1.86, 0.74));
      for (const z of [-0.42, 0.44]) g.push(box(d, 0.12, 0.72, 0.13, x * 0.18, 0.42, z), box(DARK, 0.14, 0.12, 0.16, x * 0.18, 0.06, z));
      const rod = (len, x0, y0, z0, rx, rz) => spun(box(a, 0.05, len, 0.05, 0, len / 2, 0), rx, 0, rz).translate(x0, y0, z0); // antlers
      g.push(rod(0.5, x * 0.08, 1.86, 0.78, -0.35, -x * 0.65), rod(0.42, x * 0.36, 2.22, 0.63, 0.1, -x * 0.05), rod(0.26, x * 0.22, 2.05, 0.7, 0.85, -x * 0.2), rod(0.24, x * 0.36, 2.28, 0.63, 0.7, -x * 0.7));
    }
    if (!nose) g.push(bit(DARK, 0.055, 0.05, 0.045, 0, 1.72, 1.25));
    return g;
  }
  const NDEER = 6; // 0-3 pull the sleigh, 4-5 live in the stable
  const deerMesh = new THREE.InstancedMesh(mergeGeometries(deerParts(false)), propMat, NDEER);
  deerMesh.castShadow = true; deerMesh.frustumCulled = false;
  group.add(deerMesh);
  const deer = Array.from({ length: NDEER }, () => { const o = new THREE.Object3D(); o.rotation.order = 'YXZ'; group.add(o); return { o, hop: 0, nod: 0 }; });
  const leader = new THREE.Group(); leader.rotation.order = 'YXZ';
  const leaderBody = part(...deerParts(true)); leader.add(leaderBody);
  const nose = new THREE.Mesh(new THREE.IcosahedronGeometry(0.105, 1), noseMat); nose.position.set(0, 1.73, 1.27); leaderBody.add(nose);
  const noseHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: '#ff3a2a', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
  noseHalo.position.copy(nose.position); noseHalo.position.z += 0.1; leaderBody.add(noseHalo);
  group.add(leader);
  [[-1.5, 0.35, -0.25], [1.5, 0.25, 0.3]].forEach(([x, z, r], i) => { const o = deer[4 + i].o; o.position.copy(world(stable, x, 0, z - 0.2)); o.rotation.y = stable.rotation.y + r; });
  let deerDirty = true;
  const m4 = new THREE.Matrix4(), hopM = new THREE.Matrix4();
  function placeDeer() {
    deer.forEach((d, i) => { d.o.updateMatrix(); m4.copy(d.o.matrix); if (d.hop || d.nod) m4.multiply(hopM.makeRotationX(d.nod).setPosition(0, d.hop, 0)); deerMesh.setMatrixAt(i, m4); });
    deerMesh.instanceMatrix.needsUpdate = true;
    deerDirty = false;
  }

  const sleigh = new THREE.Group(); sleigh.rotation.order = 'YXZ';
  {
    const sh = new THREE.Shape(); // side view: x = forward, y = up
    [[-1.25, 0.45], [0.75, 0.42], [1.05, 0.62], [1.2, 1.1], [1.02, 1.22], [0.8, 0.95], [0.25, 0.86], [-0.5, 0.95], [-1.0, 1.4], [-1.4, 1.6], [-1.48, 1.45]].forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y)));
    const hull = prep(new THREE.ExtrudeGeometry(sh, { depth: 1.35, bevelEnabled: false }), C(RED)).rotateY(-Math.PI / 2).translate(0.675, 0, 0);
    const runner = (x) => wire([[-1.5, 0.1], [0, 0.08], [1.1, 0.1], [1.65, 0.36], [1.62, 0.78], [1.4, 0.82]].map(([z, y]) => new THREE.Vector3(x, y, z)), 0.06, GOLD, 10, false, 3);
    const trim = (x) => wire([[-1.42, 1.6], [-1.0, 1.42], [-0.5, 0.98], [0.25, 0.89], [0.8, 0.98], [1.04, 1.24], [1.2, 1.12]].map(([z, y]) => new THREE.Vector3(x, y, z)), 0.055, GOLD, 9, false, 3);
    const legs = []; for (const x of [-0.6, 0.6]) for (const z of [-0.9, 0.6]) legs.push(box(GOLD, 0.06, 0.42, 0.06, x, 0.27, z));
    sleigh.add(part(hull, runner(-0.6), runner(0.6), trim(-0.68), trim(0.68), ...legs, box('#7b1420', 1.2, 0.2, 0.5, 0, 1.0, 0.28),
      blob('#9a6a3a', 0.6, 0.62, 0.52, 0, 1.5, -0.6), tube('#e8c15a', 0.2, 0.24, 0.1, 0, 2.1, -0.6), bit('#9a6a3a', 0.26, 0.16, 0.24, 0, 2.22, -0.6),
      box('#2f7fd0', 0.42, 0.4, 0.42, -0.42, 1.3, 0.02), box(GOLD, 0.43, 0.41, 0.09, -0.42, 1.3, 0.02), box(GREEN, 0.36, 0.5, 0.36, 0.42, 1.34, -0.05), box(RED, 0.37, 0.51, 0.08, 0.42, 1.34, -0.05), box('#8b52c8', 0.34, 0.3, 0.34, 0.02, 1.25, 0.2), candy(0.05, 0.6, 0.35, 1.5, -0.5, 3, 6)));
    group.add(sleigh);
  }

  // Flight path: a closed loop whose first stretch is flat snow. Sleigh and reindeer all follow the
  // same line at fixed gaps, so the team climbs off the ground in turn and lands on its own marks.
  const HOME = { x: 4.6, z: 6.9 };
  const path = new THREE.CatmullRomCurve3([[HOME.x, 0, HOME.z], [6.8, 0, HOME.z], [9, 0, HOME.z], [11.2, 0, HOME.z], [13.2, 0.35, 6.7], [16.6, 2.6, 4.6], [19, 5.6, -0.5], [17, 8.6, -9.5], [8, 10.6, -16], [-4, 11.2, -17], [-15, 10.8, -11], [-18.6, 9.8, -1], [-15.5, 8.6, 6.5], [-9, 6.9, 9.6], [-3.8, 4.1, 8.5], [0, 1.6, HOME.z], [2.4, 0.15, HOME.z]].map((p) => new THREE.Vector3(...p)), true, 'centripetal');
  path.arcLengthDivisions = 500;
  const PATH_L = path.getLength();
  const TEAM = [[sleigh, 0, 0], [deer[0].o, 2.7, -0.5], [deer[1].o, 2.7, 0.5], [deer[2].o, 4.5, -0.5], [deer[3].o, 4.5, 0.5], [leader, 6.3, 0]];
  const reinGeo = new THREE.BufferGeometry();
  const reinPos = new Float32Array(2 * 3 * 2 * 3); // 2 sides x 3 spans x 2 ends
  reinGeo.setAttribute('position', new THREE.BufferAttribute(reinPos, 3));
  const reins = new THREE.LineSegments(reinGeo, new THREE.LineBasicMaterial({ color: '#7a3a20' }));
  reins.frustumCulled = false;
  group.add(reins);
  const tan = new THREE.Vector3(), tan2 = new THREE.Vector3();
  function setTeam(dist, t) {
    for (const [o, gap, side] of TEAM) {
      const u = (((dist + gap) / PATH_L) % 1 + 1) % 1;
      path.getPointAt(u, o.position); path.getTangentAt(u, tan); path.getTangentAt((u + 0.012) % 1, tan2);
      const y = Math.max(o.position.y, 0), up = clamp01(y / 1.5), ry = Math.atan2(tan.x, tan.z);
      const turn = Math.atan2(Math.sin(Math.atan2(tan2.x, tan2.z) - ry), Math.cos(Math.atan2(tan2.x, tan2.z) - ry));
      o.position.x -= Math.cos(ry) * side; o.position.z += Math.sin(ry) * side; // pairs run abreast
      o.position.y = y + (o === sleigh ? Math.sin(t * 2.2) * 0.08 : Math.sin(t * 9 + gap + side) * 0.12) * up;
      o.rotation.set((-Math.asin(tan.y) + (o === sleigh ? 0 : Math.sin(t * 9 + gap + side + 1) * 0.12)) * up, ry, -turn * 1.6 * up);
      o.updateMatrix();
    }
    let k = 0;
    for (const sd of [-1, 1]) {
      const pts = [[sleigh, sd * 0.45, 0.95, 1.15], [deer[sd < 0 ? 0 : 1].o, 0, 1.3, 0.5], [deer[sd < 0 ? 2 : 3].o, 0, 1.3, 0.5], [leader, sd * 0.2, 1.3, 0.5]].map(([o, x, y, z]) => new THREE.Vector3(x, y, z).applyMatrix4(o.matrix));
      for (let i = 0; i < 3; i++) for (const p of [pts[i], pts[i + 1]]) { reinPos[k++] = p.x; reinPos[k++] = p.y; reinPos[k++] = p.z; }
    }
    reinGeo.attributes.position.needsUpdate = true;
    deerDirty = true;
  }
  setTeam(0, 0);

  // ---------------------------------------------------------- penguins on a frozen pond
  const POND = { x: -5.4, z: 11.2, r: 2.5 };
  trims.push(prep(new THREE.CircleGeometry(POND.r, 16), C('#a4d6ee')).rotateX(-Math.PI / 2).translate(POND.x, 0.05, POND.z), prep(new THREE.RingGeometry(POND.r - 0.02, POND.r + 0.4, 16), C(SNOW)).rotateX(-Math.PI / 2).translate(POND.x, 0.07, POND.z));
  for (let i = 0; i < 4; i++) trims.push(prep(new THREE.PlaneGeometry(0.05, 1.1), C('#d9f1fb')).rotateX(-Math.PI / 2).rotateY(0.6 + i * 0.7).translate(POND.x - 1.1 + i * 0.75, 0.06, POND.z + (i % 2 ? 0.6 : -0.5)));
  const PENG = [[-1.35, 0.5, 0.5], [1.2, -0.7, -0.35]];
  const penguins = PENG.map(([x, z, ry], i) => {
    const o = new THREE.Group(); o.rotation.order = 'YXZ';
    const c = '#2c3550';
    o.add(part(blob(c, 0.3, 0.43, 0.28, 0, 0.5, 0), blob('#f8fbff', 0.23, 0.36, 0.2, 0, 0.46, 0.11), blob(c, 0.21, 0.2, 0.2, 0, 1.02, 0.02), bit('#f8fbff', 0.13, 0.1, 0.08, 0, 1.02, 0.15), cone('#ff9a2e', 0.06, 0.17, 4, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 1.0, 0.27),
      bit(DARK, 0.03, 0.035, 0.02, -0.08, 1.07, 0.2), bit(DARK, 0.03, 0.035, 0.02, 0.08, 1.07, 0.2), bit('#ff9a2e', 0.1, 0.05, 0.15, -0.12, 0.05, 0.12), bit('#ff9a2e', 0.1, 0.05, 0.15, 0.12, 0.05, 0.12),
      spun(bit(c, 0.05, 0.26, 0.1, 0, -0.16, 0), 0, 0, -0.45).translate(-0.27, 0.72, 0), spun(bit(c, 0.05, 0.26, 0.1, 0, -0.16, 0), 0, 0, 0.45).translate(0.27, 0.72, 0),
      tube(i ? GREEN : RED, 0.22, 0.24, 0.11, 0, 0.84, 0.01), box(i ? GREEN : RED, 0.1, 0.32, 0.06, 0.14, 0.68, 0.25)));
    o.position.set(POND.x + x, 0.06, POND.z + z); o.rotation.y = ry; group.add(o);
    return o;
  });

  // ---------------------------------------------------------- merge the static scenery
  const scenery = mesh(mergeGeometries(solids), propMat, true, true);
  group.add(scenery);
  group.add(mesh(mergeGeometries(trims), propMat, false, true));
  const windows = new THREE.Mesh(mergeGeometries(glows), winMat);
  group.add(windows);
  treeBulbs.forEach((g, i) => group.add(new THREE.Mesh(mergeGeometries(g), treeLights[i])));
  townBulbs.forEach((g, i) => group.add(new THREE.Mesh(mergeGeometries(g), townLights[i])));

  // Lamplight on the snow: discs fading to black at the rim, added to what is under them
  const poolMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const poolMesh = (() => {
    const pos = [], col = [], n = 18;
    for (const [x, z, r, c] of pools) for (let i = 0; i < n; i++) {
      const p = (k, rr) => [x + Math.cos((k / n) * TAU) * rr, 0.045, z + Math.sin((k / n) * TAU) * rr];
      const a = p(i, r * 0.5), b = p(i + 1, r * 0.5), e = p(i, r), f = p(i + 1, r), m = c.clone().multiplyScalar(0.36);
      pos.push(x, 0.045, z, ...b, ...a, ...a, ...b, ...f, ...a, ...f, ...e);
      col.push(c.r, c.g, c.b, m.r, m.g, m.b, m.r, m.g, m.b, m.r, m.g, m.b, m.r, m.g, m.b, 0, 0, 0, m.r, m.g, m.b, 0, 0, 0, 0, 0, 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, poolMat); m.visible = false; m.renderOrder = 1;
    group.add(m);
    return m;
  })();
  const haloMat = new THREE.PointsMaterial({ map: dot, color: '#ffb850', size: 2.6, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const haloPts = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(halos.flat(), 3)), haloMat);
  haloPts.visible = false;
  group.add(haloPts);

  // Far firs and ice peaks: one mesh, no shadows
  {
    const far = [];
    for (let i = 0; i < 36; i++) { const a = rand() * TAU, r = 48 + rand() * 38; fir(far, Math.cos(a) * r, Math.sin(a) * r, 5 + rand() * 4, 2); }
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * TAU + rand() * 0.3, r = 135 + rand() * 45, h = 17 + rand() * 20, x = Math.cos(a) * r, z = Math.sin(a) * r;
      for (const [q, dx, dz] of [[1, 0, 0], [0.62, h * 0.6, h * 0.25], [0.45, -h * 0.55, h * 0.3]]) { // a peak and its shoulders
        const hh = h * q, geo = new THREE.ConeGeometry(hh * (0.8 + rand() * 0.3), hh, 7, 3, true), v = geo.attributes.position;
        for (let j = 0; j < v.count; j++) { // knock the straight edges about (the same way for shared corners)
          const ax = v.getX(j), ay = v.getY(j), az = v.getZ(j), w = 0.78 + 0.5 * vnoise(Math.atan2(az, Math.abs(ax) < 1e-6 ? 0 : ax) * 3 + i * 7 + 30, ay * 0.35 + 50);
          v.setX(j, ax * w); v.setZ(j, az * w);
        }
        const g = prep(geo).rotateY(rand() * 3).translate(x + dx, hh / 2 - 1.5, z + dz);
        far.push(paint(g, (c) => (c.y > hh * (0.34 + 0.3 * rand()) ? C('#f4f9ff') : jit(C('#a9c4e2'), 0.08))));
      }
    }
    group.add(mesh(mergeGeometries(far), flatMat, false, false));
  }

  // ---------------------------------------------------------- aurora: three ribbons, fading out at the ends
  const auroraMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const aurora = (() => {
    const pos = [], col = [], idx = [], cols = 44;
    const rows = [[0, '#000000', 0], [0.12, '#37f0a0', 0.75], [0.42, '#1fb0a0', 0.42], [0.75, '#6a48d8', 0.26], [1, '#000000', 0]];
    for (const [a0, a1, R, y0, hgt] of [[3.3, 5.8, 300, 26, 88], [5.15, 7.8, 330, 30, 76], [1.0, 3.8, 320, 24, 92]]) {
      const base = pos.length / 3;
      for (let i = 0; i <= cols; i++) {
        const f = i / cols, a = lerp(a0, a1, f), end = smoothstep(0, 0.3, f) * (1 - smoothstep(0.7, 1, f)), ray = 0.55 + 0.45 * vnoise(i * 0.8, R), r = R + Math.sin(f * 9) * 22;
        for (const [k, c, s] of rows) {
          pos.push(Math.cos(a) * r, y0 + Math.sin(f * 7 + R) * 8 + k * hgt * (0.65 + 0.35 * ray), Math.sin(a) * r);
          const cc = C(c).multiplyScalar(s * end * ray); col.push(cc.r, cc.g, cc.b);
        }
      }
      const n = rows.length;
      for (let i = 0; i < cols; i++) for (let j = 0; j < n - 1; j++) { const p = base + i * n + j; idx.push(p, p + n, p + 1, p + 1, p + n, p + n + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    const m = new THREE.Mesh(g, auroraMat); m.frustumCulled = false; m.renderOrder = -1; m.visible = false;
    group.add(m);
    return m;
  })();
  const auroraY = aurora.geometry.attributes.position.array.slice();

  // ---------------------------------------------------------- falling snow (points that wrap round)
  const FLAKES = 260, flakes = new Float32Array(FLAKES * 3);
  for (let i = 0; i < FLAKES; i++) { flakes[i * 3] = rand() * 50 - 25; flakes[i * 3 + 1] = rand() * 16; flakes[i * 3 + 2] = rand() * 50 - 25; }
  const flakeGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(flakes, 3));
  const snowfall = new THREE.Points(flakeGeo, new THREE.PointsMaterial({ map: dot, color: '#ffffff', size: 0.3, transparent: true, depthWrite: false, fog: false }));
  snowfall.frustumCulled = false; snowfall.renderOrder = 2;
  group.add(snowfall);

  // ---------------------------------------------------------- effects
  const fx = makeParticles(group, 260);
  const sched = makeScheduler();
  const GLITTER = ['#ffe27a', '#ffffff', '#ffc43c', '#fff3c4'], PARTY = [...BULBS, '#ffffff'];
  const puff = (x, y, z, n = 14, big = 1) => fx.emit(n, x, y, z, { color: ['#ffffff', '#eaf4ff', '#cfe2f6'], speed: 1.5 * big, up: 2.8 * big, size: 0.11 * big, life: 0.8, g: 5, drag: 0.6, jitter: 0.4 });
  const glitter = (p, n = 20, speed = 3) => fx.emit(n, p.x, p.y, p.z, { color: GLITTER, speed, size: 0.09, life: 1, g: 1.5, drag: 1, sphere: true });
  const smoke = (p, n = 1) => fx.emit(n, p.x, p.y, p.z, { color: ['#e4e6ee', '#cfd3de', '#f3f4f8'], speed: 0.25, up: 1.2, size: 0.24, life: 2.4, g: -0.3, drag: 0.4, jitter: 0.25 });
  let race = 0, townRace = 0, noseBoost = 0, starBoost = 0, windowBoost = 0, smokeIn = 0, trail = 0, clockSpin = 0;

  // ---------------------------------------------------------- what taps do
  function flySleigh() {
    if (sched.has('sleigh')) { audio.play('np_bells', sleigh.position, 0.7, 1.1); return; }
    audio.play('np_bells', sleigh.position); audio.play('np_takeoff', null, 0.8);
    puff(sleigh.position.x, 0.2, sleigh.position.z, 18, 1.3);
    for (const d of deer) { d.hop = 0; d.nod = 0; }
    let rung = 0, landed = false;
    sched.play('sleigh', 15, (k, t) => {
      // speed ramps up over the first fifth and down over the last quarter
      const a = 0.2, b = 0.26, V = 1 / (1 - a / 2 - b / 2);
      const s = k < a ? V * k * k / (2 * a) : k > 1 - b ? 1 - V * (1 - k) * (1 - k) / (2 * b) : V * (k - a / 2);
      setTeam(s * PATH_L, t);
      noseBoost = Math.max(noseBoost, Math.min(t, 1));
      if (t > rung + 1.75 && k < 0.92) { rung = t; audio.play('np_bells', sleigh.position, 0.8); }
      if ((trail += 1) % 2 === 0 && k > 0.06 && k < 0.95) {
        wp.set((Math.random() - 0.5) * 1.2, 0.3, -1.5).applyMatrix4(sleigh.matrix);
        fx.emit(2, wp.x, wp.y, wp.z, { color: GLITTER, speed: 0.5, up: 0.3, size: 0.13, life: 1.7, g: 0.7, drag: 0.6, jitter: 0.5 });
      }
      if (!landed && k > 0.94) { landed = true; audio.play('np_puff', sleigh.position); puff(HOME.x + 0.5, 0.2, HOME.z, 24, 1.5); }
    }, () => setTeam(0, 0));
  }

  function lightTree() {
    if (sched.has('tree')) return;
    audio.play('np_tree', null);
    glitter(star.position, 40, 5);
    let n = 0;
    sched.play('tree', 4, (k, t) => {
      race = 1 - smoothstep(0.85, 1, k);
      starBoost = hold(k, 0.15, 0.7);
      star.scale.setScalar(1 + 0.55 * starBoost);
      if (t > n * 0.35 + 0.2 && n < 9) { const y = 1.6 + n * 0.75, a = n * 2.1; n++; fx.emit(5, Math.cos(a) * treeR(y), y, Math.sin(a) * treeR(y), { color: PARTY, speed: 2, up: 1.5, size: 0.1, life: 1, g: 3 }); }
    }, () => { race = 0; starBoost = 0; star.scale.setScalar(1); });
  }

  function waveSanta() {
    if (sched.has('santa')) return;
    audio.play('np_hoho', santa.position);
    const say = isChristmas() ? merry : hoho;
    const turn = Math.atan2(Math.sin(faceCamera(camera, SANTA.x, SANTA.z) - SANTA.ry), Math.cos(faceCamera(camera, SANTA.x, SANTA.z) - SANTA.ry));
    sched.play('santa', 3.8, (k, t) => {
      const s = hold(k, 0.12, 0.82), e = smoothstep(0, 0.12, k) * (1 - smoothstep(0.84, 1, k));
      santa.rotation.y = SANTA.ry + turn * e;
      santa.position.y = Math.abs(Math.sin(t * 7)) * 0.07 * e; // belly laugh
      santaArm.rotation.z = lerp(0.5, 2.6 + Math.sin(t * 11) * 0.3, e);
      say.visible = true;
      say.scale.set(Math.max(3.6 * s, TINY), Math.max(1.8 * s, TINY), 1);
    }, () => { santa.rotation.y = SANTA.ry; santa.position.y = 0; santaArm.rotation.z = 0.5; say.visible = false; });
  }

  function openPresent(i) {
    const p = presents[i];
    if (sched.has('present' + i)) return;
    audio.play('np_pop', p.lid.position, 1, 0.9 + i * 0.06);
    fx.emit(22, p.x, p.h + 0.2, p.z, { color: PARTY, speed: 2, up: 5.5, size: 0.09, life: 1.1, g: 8 });
    p.toy.visible = true;
    p.toy.position.set(p.x, p.h, p.z);
    sched.play('present' + i, 4.2, (k, t) => {
      const e = smoothstep(0, 0.08, k) * (1 - smoothstep(0.86, 0.97, k)), s = hold(k, 0.16, 0.72);
      p.lid.position.y = p.h + e * 0.55; p.lid.position.x = p.x - e * p.s * 0.75; p.lid.rotation.z = e * 0.95;
      p.toy.scale.setScalar(Math.max(s * 1.25, TINY));
      p.toy.position.y = p.h - 0.15 + s * 0.35 + Math.abs(Math.sin(t * 5)) * 0.25 * s;
      p.toy.rotation.y = t * 3;
    }, () => { p.lid.position.set(p.x, p.h, p.z); p.lid.rotation.z = 0; p.toy.visible = false; });
  }

  function elfAct(i) {
    const o = elves[i], [x, z, ry] = ELVES[i];
    if (sched.has('elf' + i)) return;
    if (!i) {
      audio.play('np_hammer', o.position);
      let hits = 0;
      sched.play('elf0', 2.6, (k, t) => {
        const w = (t / 0.32) % 1; // one blow every 0.32 s, in step with the sound
        hammer.rotation.x = k > 0.94 ? lerp(-0.9, -0.5, (k - 0.94) / 0.06) : lerp(-1.5, 0.1, w < 0.75 ? Math.pow(w / 0.75, 3) : 1 - (w - 0.75) * 4);
        const n = Math.floor(t / 0.32 + 0.25);
        if (n > hits && k < 0.92) { hits = n; wp.set(0.25, 0.95, 0.85).applyMatrix4(o.matrixWorld); fx.emit(5, wp.x, wp.y, wp.z, { color: GLITTER, speed: 1.6, up: 2, size: 0.06, life: 0.5, g: 6 }); }
      }, () => { hammer.rotation.x = -0.5; });
      return;
    }
    audio.play('np_jig', o.position, 1, i > 1 ? 1.12 : 1);
    sched.play('elf' + i, 3.2, (k, t) => {
      const e = smoothstep(0, 0.06, k) * (1 - smoothstep(0.92, 1, k));
      o.position.y = Math.abs(Math.sin(t * 9.8)) * 0.38 * e;
      o.position.x = x + Math.sin(t * 4.9) * 0.35 * e;
      o.rotation.y = ry + smoothstep(0.3, 0.75, k) * TAU * 2;
      o.rotation.z = Math.sin(t * 9.8) * 0.18 * e;
    }, () => { o.position.set(x, 0, z); o.rotation.set(0, ry, 0); });
  }

  function hopDeer(i) {
    const d = deer[i];
    if ((i < 4 && sched.has('sleigh')) || sched.has('deer' + i)) { audio.play('np_bells', d.o.position, 0.5, 1.3); return; }
    audio.play('np_bells', d.o.position, 0.6, 1.25);
    puff(d.o.position.x, 0.1, d.o.position.z, 10, 0.8);
    sched.play('deer' + i, 1.5, (k) => {
      if (i < 4 && sched.has('sleigh')) { d.hop = d.nod = 0; return; }
      d.hop = Math.abs(Math.sin(k * Math.PI * 2)) * 0.6 * (1 - k * 0.4); d.nod = Math.sin(k * Math.PI * 4) * 0.13 * (1 - k); deerDirty = true;
    }, () => { d.hop = d.nod = 0; deerDirty = true; });
  }
  function hopLeader() {
    noseBoost = 1.6;
    if (sched.has('sleigh') || sched.has('leader')) { audio.play('np_nose', leader.position); return; }
    audio.play('np_nose', leader.position);
    leaderBody.localToWorld(wp.copy(nose.position));
    fx.emit(16, wp.x, wp.y, wp.z, { color: ['#ff4a3a', '#ff8a6a', '#ffd0b0'], speed: 1.8, size: 0.08, life: 0.9, g: 1, sphere: true });
    sched.play('leader', 1.8, (k) => {
      noseBoost = 1.6 * (1 - smoothstep(0.7, 1, k));
      leaderBody.position.y = Math.abs(Math.sin(k * Math.PI * 2)) * 0.65 * (1 - k * 0.4);
      leaderBody.rotation.x = Math.sin(k * Math.PI * 4) * 0.13 * (1 - k);
    }, () => { leaderBody.position.y = 0; leaderBody.rotation.x = 0; });
  }

  const marchers = [1, 0, 2, 3].map((k) => hide(TOYS[k](), shop));
  function openWorkshop() {
    if (sched.has('workshop')) return;
    audio.play('np_march', shop.position);
    const F = SHOP.D / 2;
    sched.play('workshop', 8.4, (k, t) => {
      const e = smoothstep(0, 0.07, k) * (1 - smoothstep(0.94, 1, k));
      doors[0].rotation.y = -1.9 * e; doors[1].rotation.y = 1.9 * e;
      windowBoost = 0.35 * e;
      marchers.forEach((m, i) => { // out of the door, round a loop on the snow, and back in
        const f = clamp01((t - 0.5 - i * 0.55) / 5.7);
        m.visible = f > 0 && f < 1;
        const at = (q) => [Math.sin(q * TAU) * 1.7, F - 0.25 + Math.sin(q * Math.PI) * 3.9];
        const [x, z] = at(f), [x2, z2] = at(Math.min(f + 0.01, 1)), step = t * 10 + i;
        m.position.set(x, Math.abs(Math.sin(step)) * 0.13, z);
        if (f < 0.99) m.rotation.y = Math.atan2(x2 - x, z2 - z);
        m.rotation.z = Math.sin(step) * 0.14;
        m.scale.setScalar(Math.max(1.15 * smoothstep(0, 0.05, f) * (1 - smoothstep(0.95, 1, f)), TINY));
      });
    }, () => { doors[0].rotation.y = doors[1].rotation.y = 0; windowBoost = 0; marchers.forEach((m) => { m.visible = false; }); });
  }

  function spinPole() {
    if (sched.has('pole')) return;
    audio.play('np_shimmer', pole.position);
    let n = 0;
    sched.play('pole', 3, (k, t) => {
      pole.rotation.y = smoothstep(0, 1, k) * TAU * 5;
      pole.scale.y = 1 + Math.sin(k * Math.PI) * 0.06;
      while (n < t * 14) { const y = 0.6 + ((n * 0.37) % 5), a = n * 0.9; n++; fx.emit(1, POLE.x + Math.cos(a) * 0.5, y, POLE.z + Math.sin(a) * 0.5, { color: GLITTER, speed: 0.7, up: 0.8, size: 0.1, life: 0.9, g: 0.5 }); }
    }, () => { pole.rotation.y = 0; pole.scale.y = 1; wp.set(POLE.x, POLE.h + 0.9, POLE.z); glitter(wp, 18, 2.6); });
  }

  function tootTrain() {
    if (sched.has('train')) return;
    audio.play('np_toot', cars[0].position);
    sched.play('train', 5, (k) => { trainBoost = smoothstep(0, 0.12, k) * (1 - smoothstep(0.7, 1, k)); }, () => { trainBoost = 0; });
  }

  function slidePenguin(i) {
    const o = penguins[i], [px, pz, ry] = PENG[i];
    if (sched.has('penguin' + i)) return;
    audio.play('np_slide', o.position, 1, i ? 1.15 : 1);
    const r0 = Math.hypot(px, pz), a0 = Math.atan2(pz, px), dir = i ? -1 : 1;
    let n = 0;
    sched.play('penguin' + i, 3.6, (k) => { // flop down, one lap of the pond on its tummy, stand up at home
      const f = smoothstep(0.08, 0.9, k), a = a0 + dir * f * TAU, down = smoothstep(0, 0.12, k) * (1 - smoothstep(0.86, 1, k)), r = r0 + Math.sin(f * Math.PI) * 0.45;
      o.position.set(POND.x + Math.cos(a) * r, 0.06 + down * 0.22 + Math.sin(clamp01(k / 0.12) * Math.PI) * 0.3, POND.z + Math.sin(a) * r);
      const along = Math.atan2(-Math.sin(a) * dir, Math.cos(a) * dir), d = Math.atan2(Math.sin(along - ry), Math.cos(along - ry));
      o.rotation.set(down * 1.45, ry + d * down, 0);
      if (k > 0.15 && k < 0.85 && k * 22 > n) { n = k * 22 + 1; fx.emit(2, o.position.x, 0.15, o.position.z, { color: ['#ffffff', '#dff4fb'], speed: 0.8, up: 1, size: 0.07, life: 0.5, g: 4 }); }
    }, () => { o.position.set(POND.x + px, 0.06, POND.z + pz); o.rotation.set(0, ry, 0); });
  }

  function chimeClock() {
    if (sched.has('clock')) return;
    audio.play('np_clock', shop.position);
    const p = world(shop, 0, 4.35, SHOP.D / 2 + 0.5); glitter(p, 20, 2.4);
    sched.play('clock', 3.6, (k, t) => { clockSpin = smoothstep(0, 0.9, k) * TAU; shopBell.rotation.x = Math.sin(t * 7) * 0.6 * (1 - k); }, () => { clockSpin = 0; shopBell.rotation.x = 0; });
  }

  function visitCottage(i) {
    if (sched.has('cottage' + i)) return;
    const c = cottages[i];
    audio.play('np_knock', c.obj.position, 1, i ? 1.1 : 1);
    let n = 0;
    sched.play('cottage' + i, 2.4, (k, t) => {
      windowBoost = Math.max(windowBoost, 0.5 * Math.abs(Math.sin(k * Math.PI * 3)));
      if (t > n * 0.3 && n < 7) { n++; fx.emit(3, c.smoke.x, c.smoke.y, c.smoke.z, { color: n % 2 ? ['#ff8fb4', '#ff6f9c'] : ['#ffffff', '#ffe2ec'], speed: 0.4, up: 2.2, size: 0.24, life: 1.9, g: -0.3, drag: 0.5, jitter: 0.2 }); }
    }, () => { windowBoost = 0; });
  }

  function wakeStable() {
    audio.play('np_neigh', stable.position);
    const p = world(stable, 0, 0.7, 0.4);
    fx.emit(18, p.x, p.y, p.z, { color: ['#e8bd5a', '#f4d68a', '#d3a23e'], speed: 1.8, up: 3.4, size: 0.08, life: 1, g: 5, jitter: 2 });
    hopDeer(4); hopDeer(5);
  }

  function flashLamps(i) {
    audio.play('np_lights', { x: LAMPS[i][0], z: LAMPS[i][1] });
    fx.emit(12, LAMPS[i][0], LAMP_H, LAMPS[i][1], { color: GLITTER, speed: 1.6, size: 0.08, life: 0.9, g: 1, sphere: true });
    if (!sched.has('lamps')) sched.play('lamps', 3, (k) => { townRace = 1 - smoothstep(0.85, 1, k); }, () => { townRace = 0; });
  }

  // ---------------------------------------------------------- taps: invisible proxies, cheap to test and easy to hit
  const items = [], proxies = [];
  function target(name, act, parent, geom, { small = false, x = 0, y = 0, z = 0 } = {}) {
    const m = new THREE.Mesh(geom, proxyMat);
    m.visible = false; // the raycaster still sees it
    m.position.set(x, y, z);
    parent.add(m);
    m.userData.item = { name, act, small, obj: m };
    items.push(m.userData.item); proxies.push(m);
  }
  const B = (x, y, z) => new THREE.BoxGeometry(x, y, z), S = (r) => new THREE.IcosahedronGeometry(r, 1);
  target('np_tree', lightTree, group, new THREE.ConeGeometry(3.2, 9.2, 10), { y: 5.3 });
  target('np_tree', lightTree, group, S(0.95), { y: TREE_TOP + 0.5 });
  presents.forEach((p, i) => target('np_present' + i, () => openPresent(i), group, B(p.s * 1.15, p.h + 0.4, p.s * 1.15), { small: true, x: p.x, y: (p.h + 0.4) / 2, z: p.z }));
  target('np_santa', waveSanta, santa, B(1.6, 2.8, 1.2), { small: true, y: 1.4 });
  elves.forEach((o, i) => target('np_elf' + i, () => elfAct(i), o, B(0.95, 2.0, 0.8), { small: true, y: 1 }));
  target('np_sleigh', flySleigh, sleigh, B(1.6, 2.1, 3.1), { small: true, y: 1.1 });
  deer.forEach((d, i) => target('np_deer', () => hopDeer(i), d.o, B(0.75, 2.2, 1.7), { small: true, y: 1.2, z: 0.2 }));
  target('np_rednose', hopLeader, leader, B(0.85, 2.3, 1.9), { small: true, y: 1.2, z: 0.3 });
  cars.forEach((c) => target('np_train', tootTrain, c, B(0.8, 1.25, 1.15), { small: true, y: 0.62 }));
  penguins.forEach((o, i) => target('np_penguin' + i, () => slidePenguin(i), o, S(0.62), { small: true, y: 0.6 }));
  target('np_pole', spinPole, group, B(1.15, 5.9, 1.15), { x: POLE.x, y: 2.95, z: POLE.z });
  target('np_pole', spinPole, group, B(2.4, 1.9, 0.4), { x: SIGN.x, y: 1, z: SIGN.z });
  target('np_workshop', openWorkshop, shop, B(SHOP.W, SHOP.H, SHOP.D), { y: SHOP.H / 2 });
  target('np_workshop', openWorkshop, shop, new THREE.CylinderGeometry(0.3, SHOP.W * 0.7, SHOP.rise + 0.2, 4).rotateY(Math.PI / 4).scale(1.08, 1, 0.86), { y: SHOP.H + SHOP.rise / 2 });
  target('np_clock', chimeClock, shop, new THREE.CylinderGeometry(0.95, 0.95, 0.7, 10).rotateX(Math.PI / 2), { small: true, y: 4.35, z: SHOP.D / 2 + 0.2 });
  target('np_clock', chimeClock, shop, B(1.3, 2.2, 1.3), { y: SHOP.H + SHOP.rise + 1.2 });
  cottages.forEach((c, i) => {
    target('np_cottage' + i, () => visitCottage(i), c.obj, B(c.o.W, c.o.H, c.o.D), { y: c.o.H / 2 });
    target('np_cottage' + i, () => visitCottage(i), c.obj, new THREE.ConeGeometry(c.o.W * 0.72, c.o.rise + 0.3, 4).rotateY(Math.PI / 4), { y: c.o.H + c.o.rise / 2 });
  });
  target('np_stable', wakeStable, stable, B(6.8, 0.6, 4.4), { y: 2.75 });
  target('np_stable', wakeStable, stable, B(6, 2.4, 0.3), { y: 1.2, z: -1.6 });
  LAMPS.forEach(([x, z], i) => target('np_lamp', () => flashLamps(i), group, B(0.7, 1.2, 0.7), { small: true, x, y: LAMP_H, z }));
  LAMPS.forEach(([x, z], i) => target('np_lamp', () => flashLamps(i), group, B(0.4, LAMP_H, 0.4), { x, y: LAMP_H / 2, z }));

  const ray = new THREE.Raycaster();
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    camera.updateMatrixWorld(); group.updateMatrixWorld();
    ray.setFromCamera({ x: (px / w) * 2 - 1, y: 1 - (py / h) * 2 }, camera);
    const hit = ray.intersectObjects(proxies, false)[0];
    let item = hit && hit.object.userData.item;
    const land = ray.intersectObject(ground, false)[0];
    if (land && hit && land.distance < hit.distance) item = null;
    if (!item || !item.small) { // forgive a near miss on anything small, more so on open snow than on a big building
      let best = item ? 24 : 50;
      const wall = Math.min(hit ? hit.distance : 1e9, land ? land.distance : 1e9);
      for (const it of items) {
        if (!it.small) continue;
        it.obj.getWorldPosition(wp);
        const away = wp.distanceTo(camera.position);
        if (wall < away - 2.5) continue; // hidden behind something
        wp.project(camera);
        if (wp.z >= 1) continue;
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py);
        if (d < best) { best = d; item = it; }
      }
    }
    if (!item && !land && sunDisc.visible) {
      sunDisc.getWorldPosition(wp).project(camera);
      if (wp.z < 1 && Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py) < 60) { ctx.touched(); cycleTime(); return 'sun'; }
    }
    if (item) { ctx.touched(); item.act(); return item.name; }
    if (land && land.distance < 150) {
      ctx.touched();
      puff(land.point.x, land.point.y + 0.1, land.point.z, 16, 1.1);
      audio.play('np_puff', land.point, 0.7);
      return 'np_snow';
    }
    return '';
  }

  // ---------------------------------------------------------- sounds
  const N = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const bell = (s, at, f, vol, dur) => [[1, 1], [2.0, 0.5], [2.76, 0.4], [5.4, 0.18]].forEach(([m, v]) => f * m < 12000 && s.tone({ at, dur: dur / Math.sqrt(m), f: f * m, vol: vol * v, attack: 0.002 }));
  const jingle = (s, at, vol) => { for (const f of [3150, 4200, 5380, 6400]) s.tone({ at, dur: 0.16, f, vol: vol * 0.3, attack: 0.002 }); s.noise({ at, dur: 0.09, type: 'highpass', f: 6500, vol: vol * 0.5 }); };
  const box1 = (s, at, n, vol, dur = 1.1) => { s.tone({ at, dur, f: N(n), vol, attack: 0.003 }); s.tone({ at, dur: dur * 0.4, f: N(n) * 3.99, vol: vol * 0.22, attack: 0.001 }); };
  const tune = (notes, beat, fn) => { let b = 0; for (const [n, d] of notes) { if (n) fn(b * beat, n, d * beat); b += d; } };
  // "Deck the Halls" (Welsh, 16th century; public domain): first, third and last lines
  const DECK = [
    [84, 1.5], [82, 0.5], [81, 1], [79, 1], [77, 1], [79, 1], [81, 1], [77, 1], [79, 0.5], [81, 0.5], [82, 0.5], [79, 0.5], [81, 1.5], [79, 0.5], [77, 1], [76, 1], [77, 2],
    [79, 1.5], [81, 0.5], [82, 1], [79, 1], [81, 1.5], [82, 0.5], [84, 1], [79, 1], [81, 0.5], [83, 0.5], [84, 1], [86, 0.5], [88, 0.5], [89, 1], [88, 1], [86, 1], [84, 2],
    [84, 1.5], [82, 0.5], [81, 1], [79, 1], [77, 1], [79, 1], [81, 1], [77, 1], [86, 0.5], [86, 0.5], [86, 0.5], [86, 0.5], [84, 1.5], [82, 0.5], [81, 1], [79, 1], [77, 2],
  ];
  const BASS = [65, 72, 65, 72, 60, 65, 60, 65, 60, 67, 65, 72, 65, 60, 67, 60, 65, 72, 65, 72, 70, 65, 60, 65];
  const SOUNDS = {
    np_wind: [11, 0.13, 0, (s) => { // soft wind with distant sleigh bells; the bells keep clear of the loop join
      s.noise({ dur: 11, type: 'lowpass', f: [[0, 280], [3, 520], [6.5, 320], [11, 280]], q: 0.7, vol: 1, env: [[0, 0.7], [3, 1], [6.5, 0.65], [11, 0.7]] });
      s.noise({ dur: 11, type: 'bandpass', f: [[0, 700], [4, 1300], [8, 800], [11, 700]], q: 0.8, vol: 0.25, env: [[0, 0.4], [4, 0.8], [11, 0.4]] });
      for (let i = 0; i < 14; i++) jingle(s, 1.6 + i * 0.5, 0.16 * Math.sin(((i + 1) / 15) * Math.PI) * (i % 2 ? 0.6 : 1));
    }],
    np_carol: [24, 0.13, 0, (s) => { // music box; starts after the first second and dies away before the join
      tune(DECK, 0.44, (at, n, d) => box1(s, 1.05 + at, n, 0.6, 0.9 + d));
      BASS.forEach((n, i) => box1(s, 1.05 + i * 0.88, n, 0.26, 1.2));
    }],
    np_bells: [1.7, 0.5, 0.04, (s) => { [0, 0.2, 0.4, 0.5, 0.6, 0.8, 1.0, 1.2, 1.3].forEach((t, i) => jingle(s, t, i % 3 ? 0.6 : 1)); }],
    np_takeoff: [2.6, 0.55, 0, (s) => { s.noise({ dur: 2.4, f: [[0, 400], [1.4, 2600], [2.4, 1400]], q: 0.9, vol: 0.7, env: [[0.9, 1], [2.3, 0]] }); [65, 69, 72, 77, 81, 84, 89].forEach((n, i) => bell(s, 0.3 + i * 0.16, N(n), 0.3, 1)); }],
    np_hoho: [1.9, 0.75, 0.03, (s) => { for (const [at, f] of [[0, 150], [0.45, 140], [0.9, 122]]) { for (const [m, v] of [[1, 0.8], [2, 0.5], [3, 0.5], [4, 0.2]]) s.tone({ at, dur: 0.42, type: 'triangle', f: [[0, f * m * 1.12], [0.1, f * m * 1.18], [0.38, f * m * 0.85]], vol: v * 0.5, env: [[0.07, 1], [0.24, 0.75], [0.4, 0]] }); s.noise({ at, dur: 0.09, f: 900, vol: 0.35 }); } }],
    np_pop: [1.2, 0.65, 0, (s) => { s.tone({ dur: 0.12, f: [[0, 300], [0.1, 1100]], vol: 0.9 }); s.noise({ dur: 0.08, f: 2200, vol: 0.5 }); [77, 81, 84, 89].forEach((n, i) => bell(s, 0.12 + i * 0.09, N(n), 0.35, 0.6)); }],
    np_hammer: [2.7, 0.55, 0, (s) => { for (let i = 0; i < 7; i++) { const at = 0.24 + i * 0.32; s.tone({ at, dur: 0.1, f: [[0, 760], [0.08, 520]], vol: 0.8, attack: 0.001 }); s.tone({ at, dur: 0.14, f: 2100, vol: 0.25, attack: 0.001 }); s.noise({ at, dur: 0.04, f: 1800, vol: 0.5 }); } }],
    np_jig: [3.2, 0.5, 0, (s) => { // a small jig of our own
      [79, 83, 86, 83, 79, 74, 76, 79, 83, 81, 78, 74, 76, 78, 79, 0].forEach((n, i) => { if (n) s.tone({ at: i * 0.19, dur: 0.24, type: 'triangle', f: N(n), vol: 0.7 }); if (i % 3 === 0) jingle(s, i * 0.19, 0.5); });
    }],
    np_nose: [0.9, 0.5, 0.04, (s) => { s.tone({ dur: 0.7, f: [[0, 620], [0.15, 1240], [0.6, 930]], vol: 0.6, vib: [14, 40] }); bell(s, 0.05, 1860, 0.3, 0.7); }],
    np_neigh: [1.1, 0.4, 0.06, (s) => { s.tone({ dur: 0.35, type: 'sawtooth', f: [[0, 240], [0.1, 330], [0.33, 190]], low: 900, vol: 0.6, vib: [22, 24] }); s.noise({ at: 0.4, dur: 0.4, f: 900, q: 0.8, vol: 0.5, flutter: [30, 0.6] }); }],
    np_march: [7.4, 0.5, 0, (s) => { // doors creak, then a toy fife and drum
      s.tone({ dur: 0.45, type: 'sawtooth', f: [[0, 130], [0.4, 190]], low: 600, vol: 0.25, vib: [9, 10] });
      for (let i = 0; i < 26; i++) { const at = 0.6 + i * 0.25; s.noise({ at, dur: 0.07, type: 'highpass', f: 2200, vol: i % 4 ? 0.2 : 0.45 }); if (i % 2 === 0) s.tone({ at, dur: 0.14, f: [[0, 160], [0.1, 85]], vol: 0.6 }); }
      [77, 0, 77, 81, 84, 0, 81, 0, 82, 81, 79, 82, 81, 0, 77, 0, 79, 0, 79, 82, 81, 79, 77, 0].forEach((n, i) => { if (n) s.tone({ at: 0.85 + i * 0.25, dur: 0.24, type: 'square', low: 2200, f: N(n), vol: 0.26 }); });
    }],
    np_shimmer: [3, 0.45, 0, (s) => { for (let i = 0; i < 22; i++) bell(s, i * 0.11, N([77, 81, 84, 88, 89, 93, 96][i % 7] + (i > 14 ? 12 : 0)), 0.22, 0.6); }],
    np_toot: [2.6, 0.6, 0.02, (s) => { for (const [at, d] of [[0, 0.22], [0.32, 0.6]]) { for (const f of [622, 740, 932]) s.tone({ at, dur: d + 0.1, type: 'triangle', f, vol: 0.4, env: [[0.03, 1], [d, 0.9], [d + 0.08, 0]] }); s.noise({ at, dur: d, f: 2400, q: 0.7, vol: 0.25 }); } for (let i = 0; i < 9; i++) s.noise({ at: 1.05 + i * 0.16, dur: 0.1, f: 800, q: 0.8, vol: 0.5 * (1 - i / 12) }); }],
    np_slide: [2.8, 0.5, 0.04, (s) => { s.tone({ dur: 0.16, type: 'square', low: 1500, f: [[0, 420], [0.06, 560], [0.15, 330]], vol: 0.5 }); s.noise({ at: 0.3, dur: 2.2, f: [[0, 1500], [1, 3200], [2.2, 900]], q: 1.4, vol: 0.55, env: [[0.3, 1], [1.4, 0.7], [2.2, 0]] }); s.tone({ at: 0.35, dur: 0.9, f: [[0, 500], [0.85, 1300]], vol: 0.25 }); s.tone({ at: 2.5, dur: 0.16, type: 'square', low: 1500, f: [[0, 460], [0.15, 600]], vol: 0.4 }); }],
    np_clock: [4, 0.55, 0, (s) => { [69, 65, 67, 60].forEach((n, i) => bell(s, i * 0.5, N(n), 0.6, 2)); bell(s, 2.1, N(53), 0.7, 1.8); }],
    np_knock: [1.6, 0.55, 0.03, (s) => { for (const at of [0, 0.16, 0.32]) { s.tone({ at, dur: 0.1, f: [[0, 260], [0.08, 170]], vol: 0.9, attack: 0.001 }); s.noise({ at, dur: 0.04, f: 900, vol: 0.4 }); } [72, 77, 81].forEach((n, i) => box1(s, 0.6 + i * 0.13, n, 0.5, 0.7)); }],
    np_lights: [1.2, 0.45, 0.03, (s) => { [84, 88, 91, 96, 91, 96].forEach((n, i) => box1(s, i * 0.1, n, 0.5, 0.5)); }],
    np_tree: [3.4, 0.55, 0, (s) => { [65, 69, 72, 77, 81, 84, 89, 93].forEach((n, i) => bell(s, i * 0.12, N(n), 0.35, 1)); [77, 81, 84, 89].forEach((n) => bell(s, 1.1, N(n), 0.35, 2)); for (let i = 0; i < 8; i++) jingle(s, 1.1 + i * 0.22, 0.3); }],
    np_puff: [0.35, 0.5, 0.14, (s) => { s.noise({ dur: 0.2, type: 'highpass', f: 2600, q: 1.2, vol: 0.8 }); s.noise({ dur: 0.14, type: 'lowpass', f: 600, vol: 0.6 }); }],
  };

  // ---------------------------------------------------------- lifecycle
  const L = { lights: 1, lamp: 0 };
  const twinkle = (mats, t, racing, k) => mats.forEach((m, i) => {
    const n = mats.length, calm = 0.72 + 0.28 * Math.sin(t * 1.7 + (i / n) * TAU), fast = Math.floor(t * 11) % n === i ? 1.35 : 0.3;
    m.color.setScalar(L.lights * lerp(calm, fast, racing) * k);
  });
  let lastSecond = -1;
  return {
    group, presets: PRESETS,
    camera: { pos: [3.5, 9.6, 28], target: [0, 3.9, 0], minDistance: 11, maxDistance: 46, maxPolarAngle: Math.PI / 2 - 0.06 },
    fog: { near: 60, far: 270, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['np_wind', 'np_carol'],
    joins: ['np_tree', 'np_sleigh', 'np_santa', 'np_present0', 'np_present1', 'np_present2', 'np_present3', 'np_present4', 'np_present5',
      'np_elf0', 'np_elf1', 'np_elf2', 'np_rednose', 'np_deer', 'np_workshop', 'np_clock', 'np_pole', 'np_train', 'np_penguin0', 'np_penguin1',
      'np_stable', 'np_cottage0', 'np_cottage1', 'np_lamp', 'np_snow', 'sun'],

    onLighting(cur) {
      const { gain, lights, lamp, auroraI } = cur.nums;
      L.lights = lights; L.lamp = lamp;
      propMat.color.copy(cur.colors.warm).multiplyScalar(gain);
      signMat.color.copy(propMat.color);
      winMat.color.copy(cur.colors.window).multiplyScalar(1 + windowBoost);
      poolMat.opacity = lamp; poolMesh.visible = lamp > 0.02;
      haloMat.opacity = lamp * 0.75; haloPts.visible = lamp > 0.02;
      aurora.visible = auroraI > 0.02;
      auroraMat.opacity = auroraI;
    },
    onTime(name) { audio.setBeds(name === 'day' ? ['np_wind'] : ['np_wind', 'np_carol']); },
    busy: () => sched.busy(),
    reset() { if (sched.active.delete('sleigh')) setTeam(0, 0); },
    tap,

    update(dt, t) {
      noseBoost *= Math.exp(-dt * 1.5);
      sched.update(dt);
      if (deerDirty) placeDeer();

      // lights
      twinkle(treeLights, t, race, 1);
      twinkle(townLights, t + 2, townRace, 1);
      star.rotation.y = t * 0.7;
      starHalo.material.opacity = 0.12 + 0.6 * L.lamp + 0.45 * starBoost;
      starHalo.scale.setScalar(3.6 + Math.sin(t * 2) * 0.25 + starBoost * 3);
      const glow = 0.75 + 0.25 * Math.sin(t * 3);
      noseMat.color.setRGB(1, 0.1 + noseBoost * 0.3, 0.08 + noseBoost * 0.25);
      noseHalo.material.opacity = Math.min(1, (0.12 + L.lamp * 0.6) * glow + noseBoost * 0.6);
      noseHalo.scale.setScalar(0.7 + noseBoost * 1.1);
      nose.scale.setScalar(1 + Math.min(noseBoost, 1.6) * 0.35);

      // train
      trainA += dt * (0.22 + trainBoost * 1.25);
      setTrain();
      if ((puffIn -= dt * (1 + trainBoost * 5)) <= 0) { puffIn = 0.8; const a = trainA + 0.08; wp.set(Math.cos(a) * RAIL, 1.2, Math.sin(a) * RAIL); fx.emit(1, wp.x, wp.y, wp.z, { color: ['#ffffff', '#e6eaf2'], speed: 0.15, up: 1, size: 0.17, life: 1.2, g: -0.2, drag: 0.6 }); }

      // small signs of life: elves bob, penguins waddle, everyone else saves the panel some work
      elves.forEach((o, i) => { if (!sched.has('elf' + i)) o.rotation.z = Math.sin(t * 2.4 + i * 2) * 0.04; });
      penguins.forEach((o, i) => { if (!sched.has('penguin' + i)) o.rotation.z = Math.sin(t * 3.1 + i * 2) * 0.07; });

      // clock shows the real time; the banner comes out for Christmas
      const now = new Date(), sec = Math.floor(now.getTime() / 1000);
      if (sec !== lastSecond || clockSpin) {
        lastSecond = sec;
        const mins = now.getMinutes() + now.getSeconds() / 60;
        hands[0].rotation.z = -((now.getHours() % 12 + mins / 60) / 12) * TAU - clockSpin;
        hands[1].rotation.z = -(mins / 60) * TAU - clockSpin * 6;
        banner.visible = isChristmas();
      }

      if ((smokeIn -= dt) <= 0) { smokeIn = 0.45; smoke([shopSmoke, cottages[0].smoke, shopSmoke, cottages[1].smoke][sec % 4]); }

      for (let i = 0; i < FLAKES; i++) {
        const k = i * 3;
        flakes[k] += Math.sin(t * 0.8 + i) * 0.35 * dt;
        flakes[k + 1] -= (0.9 + (i % 7) * 0.12) * dt;
        if (flakes[k + 1] < 0) flakes[k + 1] += 16;
      }
      flakeGeo.attributes.position.needsUpdate = true;
      fx.step(dt);

      if (aurora.visible) { // 675 points, only their heights move
        const p = aurora.geometry.attributes.position.array;
        for (let i = 0; i < p.length; i += 3) p[i + 1] = auroraY[i + 1] + Math.sin(t * 0.5 + auroraY[i] * 0.018 + auroraY[i + 2] * 0.013) * 7;
        aurora.geometry.attributes.position.needsUpdate = true;
        aurora.rotation.y = Math.sin(t * 0.05) * 0.12;
      }
    },

    // for tests
    debug: { items, sleigh, leader, deer, cars, elves, penguins, presents, santa, santaArm, hammer, pole, doors, star, shopBell, hands, marchers, banner, sched, setTeam, PATH_L },

    dispose() {
      sched.active.clear();
      fx.dispose();
      deerMesh.dispose();
      disposeObject(group);
      for (const m of [propMat, winMat, signMat, starMat, noseMat, proxyMat, poolMat, haloMat, auroraMat, ...treeLights, ...townLights]) m.dispose();
      dot.dispose(); signTex.dispose();
    },
  };
}
