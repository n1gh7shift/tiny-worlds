// A quiet alpine valley in deep snow. A timber chalet with a balcony and a smoking chimney looks over
// a frozen lake; a skater glides round the cleared rink, a child sledges down the hill and walks back
// up, a gondola climbs the far slope, and firs heavy with snow close the valley in below the peaks.
//
// Built for a weak GPU: everything still is merged, firs, rocks, icicles, gondolas and bridge planks
// are instanced, one polar ground mesh runs from the chalet to the horizon (so there is no seam), and
// taps test invisible proxy shapes. The middle of the valley is exactly flat, so paths, ice, footprints
// and lamplight can lie on it as thin decals.
//
// Extra preset keys: `ice` (tint of all the ice), `iceGain`, `warm`/`gain` (tint on props), `wood`/
// `woodGain` (tint on the chalet, as if lit by its own lamps), `window`, `lamp` (strength of the
// lamplight), `peak` (tint on the mountains), `auroraI`.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, vnoise, makeRand, prep, paint, jitter, mesh, mergeGeometries, blob, box, tube, cone,
  bubble, makeParticles, makeScheduler, disposeObject, faceCamera, pop, hold, clamp01, TAU, TINY,
} from '../kit.js';

const PRESETS = {
  day: {
    top: '#2c7fd6', horizon: '#d3e8f7', el: 37, discEl: 16, az: 50, sun: '#fff0d6', sunI: 2.75, disc: '#fff7db',
    hemiSky: '#d6e6ff', hemiGround: '#c3cfe6', hemiI: 1.45, stars: 0, glow: 0.3,
    ice: '#ffffff', iceGain: 1.05, warm: '#ffffff', gain: 1, wood: '#ffffff', woodGain: 1.15, window: '#ffdf9a', lamp: 0, peak: '#ffffff', auroraI: 0,
  },
  sunset: {
    top: '#4b56a8', horizon: '#ffbfb0', el: 17, discEl: 13, az: 158, sun: '#ff9d6e', sunI: 3.0, disc: '#ffe0a8',
    hemiSky: '#b9b4ee', hemiGround: '#b48bb0', hemiI: 1.5, stars: 0.15, glow: 0.7,
    ice: '#f3dcf4', iceGain: 1.15, warm: '#ffffff', gain: 1.1, wood: '#ffe2c0', woodGain: 1.5, window: '#ffcf74', lamp: 0.5, peak: '#ffd9d2', auroraI: 0,
  },
  night: {
    top: '#050a26', horizon: '#1e3368', el: 40, discEl: 9, az: -101, sun: '#a9c0ff', sunI: 1.15, disc: '#f3f6ff',
    hemiSky: '#4b66b4', hemiGround: '#2c3868', hemiI: 1.6, stars: 1, glow: 0.1,
    ice: '#ffeade', iceGain: 1.9, warm: '#fff0dc', gain: 1.75, wood: '#ffc98e', woodGain: 5.5, window: '#ffcb66', lamp: 0.85, peak: '#dfe8ff', auroraI: 0.85,
  },
};

const SNOW = '#f3f8ff', SNOW2 = '#e2ecf8', DARK = '#2b2a33', RED = '#c8323c', LOG = '#8a5a36', BARK = '#5f4230', GOLD = '#f0b63c';

// Triangles with a colour each
function sink() {
  const pos = [], col = [];
  const tri = (a, b, c, k) => { pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) col.push(k.r, k.g, k.b); };
  return {
    tri, quad: (a, b, c, d, k, k2 = k) => { tri(a, b, c, k); tri(a, c, d, k2); },
    done() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.computeVertexNormals();
      return g;
    },
  };
}

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(2409);
  const jit = (color, amt = 0.05) => jitter(color, amt, rand);
  const wp = new THREE.Vector3(), wq = new THREE.Vector3(), dummy = new THREE.Object3D();
  const sched = makeScheduler();

  // ---------------------------------------------------------- materials (our own, so they can be tinted)
  const lam = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, ...o });
  const groundMat = lam({ side: THREE.FrontSide }), propMat = lam(), woodMat = lam(), iceMat = lam(), fallMat = lam(), farMat = lam();
  const winMat = new THREE.MeshBasicMaterial({ color: '#ffd98a' });
  const flameMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const proxyMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const dot = (() => { // soft round dot for halos and snowflakes
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,0.45)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  })();

  // ---------------------------------------------------------- geometry helpers
  const bit = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z); // 20 triangles
  const gem = (color, r, x, y, z) => prep(new THREE.OctahedronGeometry(r, 0), C(color)).translate(x, y, z);
  const card = (color, w, h, x, y, z) => prep(new THREE.PlaneGeometry(w, h), C(color)).translate(x, y, z);
  const spun = (g, rx, ry, rz) => { if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz); return g; };
  const limb = (color, r, len, x, y, z, rx = 0, rz = 0) => spun(prep(new THREE.CylinderGeometry(r, r * 0.85, len, 5), C(color)).translate(0, -len / 2, 0), rx, 0, rz).translate(x, y, z); // hangs from x,y,z
  const part = (...g) => mesh(mergeGeometries(g), propMat);
  const bake = (geoms, obj) => { obj.updateMatrix(); for (const g of geoms) g.applyMatrix4(obj.matrix); return geoms; };
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

  // Still scenery is collected here and merged at the end (trims cast no shadow)
  const solids = [], trims = [], wood = [], glows = [], ices = [], pools = [], halos = [];
  const pool = (x, z, rx, rz, ry, color, a) => pools.push([x, z, rx, rz, ry, C(color), a]);

  // Drop the triangles nobody can see, under the snow
  function trimBelow(g, y0 = -0.02) {
    const out = new THREE.BufferGeometry(), keep = [], p = g.attributes.position;
    for (let i = 0; i < p.count; i += 3) if (Math.max(p.getY(i), p.getY(i + 1), p.getY(i + 2)) > y0) keep.push(i, i + 1, i + 2);
    for (const k of ['position', 'normal', 'color']) { const a = g.attributes[k]; out.setAttribute(k, new THREE.Float32BufferAttribute(keep.flatMap((i) => [a.getX(i), a.getY(i), a.getZ(i)]), 3)); }
    return out;
  }
  const mound = (...a) => trimBelow(blob(...a), 0.06);

  // A knocked-about boulder with snow lying on whatever faces up
  function boulder(sx, sy, sz, x, y, z, seed, tone = '#8a93a6', snowAt = 0.42, detail = 1) {
    const geo = new THREE.IcosahedronGeometry(1, detail), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i), b = p.getY(i), c = p.getZ(i), k = 0.76 + 0.46 * vnoise(a * 1.7 + seed * 7.3 + 20, b * 1.7 + c * 2.3 + seed * 3.1 + 20);
      p.setXYZ(i, a * k * sx, b * k * sy, c * k * sz);
    }
    const g = prep(geo);
    g.computeVertexNormals();
    const n = g.attributes.normal;
    return paint(g, (c, i) => (n.getY(i * 3) > snowAt ? jit(C(SNOW), 0.02) : jit(C(tone), 0.13))).translate(x, y, z);
  }

  // ---------------------------------------------------------- ground: one polar mesh out to the horizon
  const HILL = { x: -18, z: -9.6, h: 4.6, r: 8.5 };
  function heightAt(x, z) {
    const r = Math.hypot(x, z) || 1;
    let h = HILL.h * smoothstep(HILL.r, 0.6, Math.hypot(x - HILL.x, z - HILL.z));
    const f = smoothstep(17, 28, r), up = smoothstep(34, 150, r);
    if (f) h += f * (vnoise(x * 0.09 + 7, z * 0.09 + 3) * 1.7 + vnoise(x * 0.22 + 40, z * 0.22) * 0.5 - 0.45);
    if (up) h += up * (4 + 17 * (x / r) ** 2 + (vnoise(x * 0.028 + 11, z * 0.028 + 5) - 0.35) * 17); // valley sides, open to the back
    return h;
  }
  const ground = (() => {
    const N = 52, radii = [0], s = sink();
    for (let r = 1.7; r < 25; r += 1.55) radii.push(r);
    while (radii[radii.length - 1] < 430) radii.push(radii[radii.length - 1] * 1.2 + 0.3);
    const grid = radii.map((r, i) => Array.from({ length: N }, (_, j) => {
      const loose = r > 0 && r < 400 ? 0.24 : 0, step = r - (radii[i - 1] || 0);
      const rr = r + (rand() - 0.5) * step * loose, a = ((j + (i % 2) * 0.5 + (rand() - 0.5) * loose) / N) * TAU, x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      return [x, heightAt(x, z), z];
    }));
    const snow = C('#e6eef8'), bright = C('#fbfdff'), hollow = C('#ccdbf0'), woods = C('#c4d3e6');
    const shade = (a, b, c) => {
      const x = (a[0] + b[0] + c[0]) / 3, z = (a[2] + b[2] + c[2]) / 3, r = Math.hypot(x, z), n = vnoise(x * 0.21 + 9, z * 0.21 + 2);
      const col = (n < 0.42 ? hollow.clone().lerp(snow, n / 0.42) : snow.clone().lerp(bright, (n - 0.42) / 0.45));
      if (r > 45) col.lerp(woods, 0.55 * smoothstep(0.4, 0.75, vnoise(x * 0.035 + 3, z * 0.035 + 8)));
      return jit(col, r < 30 ? 0.02 : 0.014);
    };
    const tri = (a, b, c) => { if (a !== b && b !== c && a !== c) s.tri(a, b, c, shade(a, b, c)); };
    const thin = (row, r) => (r < 5 ? row.map((_, j) => row[j - (j % 4)]) : row);
    const rows = grid.map((row, i) => thin(row, radii[i]));
    for (let i = 0; i < radii.length - 1; i++) for (let j = 0; j < N; j++) {
      const k = (j + 1) % N, A = rows[i], B = rows[i + 1];
      if (!i) { tri(A[0], B[k], B[j]); continue; }
      if (i % 2) { tri(A[j], A[k], B[k]); tri(A[j], B[k], B[j]); } else { tri(A[j], A[k], B[j]); tri(A[k], B[k], B[j]); }
    }
    return mesh(s.done(), groundMat, false, true);
  })();
  group.add(ground);

  // ---------------------------------------------------------- firs, one unit high: snow lies on the shoulders, green shows at the tips
  function firGeom(tiers, n, seed, trunk = 5) {
    const s = sink(), rnd = makeRand(seed), greens = [C('#2f6f4e'), C('#285f45'), C('#397d58')], sn = C(SNOW), sn2 = C('#dbe8f6');
    for (let i = 0; i < tiers; i++) {
      const f = tiers > 1 ? i / (tiers - 1) : 0, r = tiers > 2 ? lerp(0.3, 0.145, f) : lerp(0.27, 0.19, f), y0 = tiers > 2 ? lerp(0.13, 0.7, f) : lerp(0.12, 0.46, f), h = tiers > 2 ? lerp(0.36, 0.3, f) : 0.54;
      const ring = Array.from({ length: n }, (_, j) => {
        const a = ((j + i * 0.5) / n) * TAU, tip = j % 2 === 0, rm = r * (0.56 + rnd() * 0.16), ro = r * (tip ? 1.1 : 0.84) * (0.93 + rnd() * 0.14);
        return [[Math.cos(a) * rm, y0 + h * (0.4 + rnd() * 0.08), Math.sin(a) * rm], [Math.cos(a) * ro, y0 + (tip ? -0.035 : 0.03), Math.sin(a) * ro]];
      });
      for (let j = 0; j < n; j++) {
        const [m0, o0] = ring[j], [m1, o1] = ring[(j + 1) % n], g = greens[Math.floor(rnd() * 3)];
        s.tri([0, y0 + h, 0], m1, m0, rnd() > 0.3 ? sn : sn2);
        s.tri(m0, m1, o0, rnd() < 0.55 ? sn2 : g);
        s.tri(o0, m1, o1, rnd() < 0.16 ? sn : greens[Math.floor(rnd() * 3)]);
      }
    }
    return trunk ? mergeGeometries([s.done(), prep(new THREE.CylinderGeometry(0.026, 0.036, 0.2, trunk, 1, true), C(BARK)).translate(0, 0.08, 0)]) : s.done();
  }
  function instanced(geom, mat, list, cast) { // list: [x, y, z, ry, sx, sy, sz, tint]
    const m = new THREE.InstancedMesh(geom, mat, list.length);
    list.forEach(([x, y, z, ry, sx, sy, sz, tint = 1], i) => {
      dummy.position.set(x, y, z); dummy.rotation.set(0, ry, 0); dummy.scale.set(sx, sy, sz); dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, C('#ffffff').multiplyScalar(tint));
    });
    m.frustumCulled = false; m.castShadow = cast;
    group.add(m);
    return m;
  }

  // ---------------------------------------------------------- the chalet (front is +z)
  const CH = { x: -5.4, z: -4.9, ry: -0.28, W: 8.6, D: 6.4, h1: 1.8, h2: 2.4, rise: 3.0, over: 1.15 };
  const chalet = new THREE.Group();
  chalet.position.set(CH.x, 0, CH.z); chalet.rotation.y = CH.ry; chalet.updateMatrix(); chalet.updateMatrixWorld();
  group.add(chalet);
  const atChalet = (x, y, z) => V3(x, y, z).applyMatrix4(chalet.matrix);
  const EAVE = CH.h1 + CH.h2, RIDGE = EAVE + CH.rise, SLOPE = Math.atan2(CH.rise, CH.W / 2);
  {
    const { W, D, h1, h2, rise, over } = CH, F = D / 2, w = [], s = [], t = [], glow = [];
    const walls = (ww, dd, y0, hh, nx, ny, nz, fn) => { // four walls, no lid or floor
      const k = sink();
      const wall = (n, len, put) => { for (let i = 0; i < n; i++) for (let j = 0; j < ny; j++) { const a = (i / n - 0.5) * len, b = ((i + 1) / n - 0.5) * len, c = y0 + (j / ny) * hh, d = y0 + ((j + 1) / ny) * hh; k.quad(put(a, c), put(b, c), put(b, d), put(a, d), fn(i, j)); } };
      wall(nx, ww, (u, y) => [u, y, dd / 2]); wall(nx, ww, (u, y) => [-u, y, -dd / 2]);
      wall(nz, dd, (u, y) => [ww / 2, y, -u]); wall(nz, dd, (u, y) => [-ww / 2, y, u]);
      return k.done();
    };
    const stone = ['#a7a09a', '#948d88', '#b7b0a6', '#8a8688'].map(C), plank = [C('#9a5f35'), C('#85502c')];
    w.push(walls(W, D, 0, h1, 9, 4, 6, () => jit(stone[Math.floor(rand() * 4)], 0.06)));
    w.push(walls(W + 0.3, D + 0.3, h1, h2, 1, 7, 1, (i, j) => jit(plank[j % 2], 0.04)));
    { // boarded gables
      const k = sink(), rows = 7, hw = W / 2 + 0.15, top = rise + 0.1;
      for (const z of [F + 0.15, -F - 0.15]) for (let j = 0; j < rows; j++) {
        const a = j / rows, b = (j + 1) / rows, col = jit(plank[(j + 1) % 2], 0.04);
        k.quad([-hw * (1 - a), EAVE + a * top, z], [hw * (1 - a), EAVE + a * top, z], [hw * (1 - b), EAVE + b * top, z], [-hw * (1 - b), EAVE + b * top, z], col);
      }
      w.push(k.done());
    }
    w.push(box('#6b3f22', W + 0.5, 0.2, D + 0.5, 0, h1, 0), box('#6b3f22', W + 0.42, 0.14, 0.14, 0, EAVE, F + 0.18));
    for (const x of [-1, 1]) for (const z of [-1, 1]) w.push(box('#6b3f22', 0.26, h2, 0.26, x * (W / 2 + 0.12), h1 + h2 / 2, z * (F + 0.12)));

    // roof: boards, then a deep quilt of snow with a rolled edge
    const L = (W / 2 + over) / Math.cos(SLOPE), DD = D + over * 2;
    for (const sd of [-1, 1]) {
      const lay = (len, th, dz, z, lift, color, from = 0) => { const g = box(color, len, th, dz, from + len / 2, lift + th / 2, 0).rotateZ(-SLOPE); if (sd < 0) g.rotateY(Math.PI); return g.translate(0, RIDGE, z); };
      w.push(lay(L, 0.18, DD, 0, 0, '#5d3820'));
      for (const z of [-1, 1]) w.push(lay(L + 0.05, 0.42, 0.14, z * (DD / 2), -0.16, '#7c4826'));
      const strips = 7;
      for (let i = 0; i < strips; i++) s.push(lay(L * (0.94 + rand() * 0.07), 0.4 + rand() * 0.05, DD / strips + 0.01, -DD / 2 + (i + 0.5) * DD / strips, 0.17, i % 2 ? SNOW : '#eff5fd'));
      const roll = prep(new THREE.CylinderGeometry(0.27, 0.27, DD - 0.1, 6), C(SNOW)).rotateX(Math.PI / 2).translate(L * 0.97, 0.36, 0).rotateZ(-SLOPE);
      if (sd < 0) roll.rotateY(Math.PI);
      s.push(roll.translate(0, RIDGE, 0));
      for (const k of [0.45, 0.86]) w.push(box('#6b3f22', 0.24, 0.24, over + 0.1, sd * k * W / 2, RIDGE - k * rise - 0.2, F + over / 2)); // purlin ends
    }
    s.push(prep(new THREE.CylinderGeometry(0.42, 0.42, DD - 0.04, 6), C(SNOW)).rotateX(Math.PI / 2).translate(0, RIDGE + 0.26, 0));
    w.push(box('#6b3f22', 0.26, 0.26, over + 0.1, 0, RIDGE - 0.28, F + over / 2));

    // stone chimney
    for (let i = 0; i < 6; i++) w.push(box('#' + jit(stone[i % 4], 0.05).getHexString(), 1.02 - (i % 2) * 0.07, 0.52, 0.94 - (i % 2) * 0.07, 2.35, RIDGE - 1.9 + i * 0.52, -1.0));
    w.push(box('#7d7772', 1.24, 0.16, 1.16, 2.35, RIDGE + 1.2, -1.0), box('#7d7772', 0.5, 0.4, 0.5, 2.35, RIDGE + 1.45, -1.0));
    s.push(box(SNOW, 1.16, 0.18, 0.3, 2.35, RIDGE + 1.36, -0.62), box(SNOW, 0.32, 0.18, 1.08, 1.92, RIDGE + 1.36, -1.0), box(SNOW, 1.3, 0.3, 0.3, 2.3, RIDGE - 0.9, -0.42));

    // windows with shutters, snow on the sills
    const win = (x, y, z, ry, ww, hh, shut = '#3d7a63') => {
      const put = (g) => g.rotateY(ry).translate(x, y, z), fr = '#f1e3c8';
      glow.push(put(card('#ffffff', ww, hh, 0, 0, 0.05)));
      w.push(put(box(fr, ww + 0.2, 0.1, 0.12, 0, hh / 2 + 0.05, 0.05)), put(box(fr, 0.09, hh, 0.12, -ww / 2 - 0.04, 0, 0.05)), put(box(fr, 0.09, hh, 0.12, ww / 2 + 0.04, 0, 0.05)),
        put(card(fr, 0.07, hh, 0, 0, 0.08)), put(card(fr, ww, 0.07, 0, 0.08, 0.08)));
      if (shut) for (const q of [-1, 1]) { const sx = q * (ww / 2 + 0.09 + ww * 0.24); w.push(put(box(shut, ww * 0.46, hh + 0.08, 0.07, sx, 0, 0.05)), put(gem('#f1e3c8', 0.09, sx, 0.05, 0.09))); }
      t.push(put(box(SNOW, ww + 0.36, 0.14, 0.26, 0, -hh / 2 - 0.05, 0.12)));
    };
    const U = F + 0.15, R = W / 2 + 0.15;
    win(-2.75, h1 + 1.42, U, 0, 1.05, 1.05); win(2.75, h1 + 1.42, U, 0, 1.05, 1.05);
    win(-2.7, 0.98, F, 0, 1.05, 0.8, '#a8433a'); win(2.7, 0.98, F, 0, 1.05, 0.8, '#a8433a');
    win(-1.45, EAVE + 0.75, U, 0, 0.7, 0.75); win(1.45, EAVE + 0.75, U, 0, 0.7, 0.75);
    for (const q of [-1, 1]) { win(q * R, h1 + 1.35, 1.7, q * Math.PI / 2, 1, 1); win(q * R, h1 + 1.35, -1.6, q * Math.PI / 2, 1, 1); win(q * W / 2, 0.98, 1.9, q * Math.PI / 2, 0.9, 0.75, null); }
    win(-2.4, h1 + 1.4, -U, Math.PI, 1, 1); win(0, h1 + 1.4, -U, Math.PI, 1, 1); win(2.4, h1 + 1.4, -U, Math.PI, 1, 1); win(0, EAVE + 0.95, -U, Math.PI, 0.8, 0.8);
    // glazed balcony door
    glow.push(card('#ffffff', 1.1, 1.75, 0, h1 + 1.05, U + 0.05));
    w.push(box('#f1e3c8', 0.1, 1.85, 0.12, -0.6, h1 + 1.05, U + 0.05), box('#f1e3c8', 0.1, 1.85, 0.12, 0.6, h1 + 1.05, U + 0.05), box('#f1e3c8', 1.3, 0.1, 0.12, 0, h1 + 1.98, U + 0.05), box('#f1e3c8', 0.08, 1.8, 0.08, 0, h1 + 1.05, U + 0.07), card('#f1e3c8', 1.1, 0.08, 0, h1 + 1.3, U + 0.1));
    // front door, steps, lamp
    w.push(box('#35664f', 1.15, 1.5, 0.12, 0, 0.82, F + 0.04), box('#f1e3c8', 1.4, 0.12, 0.16, 0, 1.6, F + 0.05), box('#f1e3c8', 0.12, 1.55, 0.16, -0.64, 0.8, F + 0.05), box('#f1e3c8', 0.12, 1.55, 0.16, 0.64, 0.8, F + 0.05), bit(GOLD, 0.06, 0.06, 0.06, 0.4, 0.8, F + 0.14), box('#8d8781', 2.0, 0.16, 1.0, 0, 0.08, F + 0.5));
    glow.push(card('#ffffff', 0.5, 0.4, 0, 1.2, F + 0.115));
    // balcony: pierced boards, posts up to the roof, window boxes
    const bz = F + 1.32;
    w.push(box('#7c4826', W + 0.6, 0.16, 1.4, 0, h1 + 0.06, F + 0.7), box('#5d3820', W + 0.7, 0.13, 0.16, 0, h1 + 1.0, bz), box('#5d3820', W + 0.7, 0.12, 0.14, 0, h1 + 0.28, bz));
    for (let i = 0; i < 21; i++) { const x = (i / 20 - 0.5) * (W + 0.35); w.push(box(i % 2 ? '#a86a3c' : '#935a32', 0.3, 0.66, 0.06, x, h1 + 0.62, bz)); }
    for (const q of [-1, 1]) {
      w.push(box('#6b3f22', 0.2, EAVE - h1 - 0.1, 0.2, q * (W / 2 + 0.25), h1 + (EAVE - h1) / 2, bz), box('#935a32', 0.07, 0.66, 1.2, q * (W / 2 + 0.28), h1 + 0.62, F + 0.72), box('#5d3820', 0.14, 0.13, 1.3, q * (W / 2 + 0.28), h1 + 1.0, F + 0.7));
      for (const x of [3.6, 1.25]) w.push(spun(box('#6b3f22', 0.18, 1.35, 0.18, 0, 0, 0), 0.8, 0, 0).translate(q * x, h1 - 0.5, F + 0.52));
      s.push(box(SNOW, 0.24, 0.14, 1.2, q * (W / 2 + 0.28), h1 + 1.13, F + 0.72));
    }
    s.push(box(SNOW, W + 0.75, 0.15, 0.27, 0, h1 + 1.13, bz));
    for (const x of [-2.75, 0, 2.75]) {
      t.push(box('#7c4826', 1.5, 0.24, 0.26, x, h1 + 0.92, bz + 0.2));
      for (let i = 0; i < 5; i++) t.push(gem(i % 2 ? '#2f7a4c' : '#3b8b58', 0.21, x - 0.6 + i * 0.3, h1 + 1.08, bz + 0.22), gem(RED, 0.08, x - 0.5 + i * 0.27, h1 + 1.18, bz + 0.34));
    }
    // little cuckoo-clock house high in the gable
    w.push(box('#5d3820', 0.86, 0.8, 0.24, 0, RIDGE - 1.12, U + 0.1), spun(box('#7c4826', 0.74, 0.1, 0.4, 0, 0, 0), 0, 0, 0.62).translate(-0.27, RIDGE - 0.58, U + 0.16), spun(box('#7c4826', 0.74, 0.1, 0.4, 0, 0, 0), 0, 0, -0.62).translate(0.27, RIDGE - 0.58, U + 0.16), card('#2a1a12', 0.5, 0.5, 0, RIDGE - 1.1, U + 0.225));
    // logs stacked along the sunny side, snow on top
    for (let j = 0; j < 4; j++) for (let i = 0; i < 9 - (j % 2); i++) {
      const z = -2.6 + i * 0.36 + (j % 2) * 0.18, y = 0.2 + j * 0.31, x = W / 2 + 0.42;
      w.push(prep(new THREE.CylinderGeometry(0.18, 0.18, 0.78, 6, 1, true), jit(C(BARK), 0.12)).rotateZ(Math.PI / 2).translate(x, y, z), prep(new THREE.CircleGeometry(0.175, 6), jit(C('#d9ab74'), 0.1)).rotateY(Math.PI / 2).translate(x + 0.391, y, z));
    }
    s.push(box(SNOW, 0.95, 0.2, 3.25, W / 2 + 0.44, 1.42, -1.16));
    // drifts blown against the walls
    for (const [x, z, a, b] of [[-W / 2 - 0.4, 1.4, 0.9, 2.2], [-W / 2 - 0.2, -2.2, 1.1, 1.8], [-3.2, -F - 0.4, 2.2, 0.9], [2.4, -F - 0.4, 2.4, 1.0], [-3.9, F + 0.5, 1.3, 0.7], [3.8, F + 0.4, 1.2, 0.7]]) s.push(mound(SNOW, a, 0.55, b, x, 0.02, z));

    wood.push(...bake(w, chalet)); solids.push(...bake(s, chalet)); trims.push(...bake(t, chalet)); glows.push(...bake(glow, chalet));
    for (const [x, z, rx, rz, a] of [[0, F + 2.6, 1.9, 2.6, 0.7], [-2.8, F + 2.9, 1.8, 2.3, 0.6], [2.8, F + 2.9, 1.8, 2.3, 0.6], [W / 2 + 2.3, 1.6, 2.4, 1.7, 0.55], [W / 2 + 2.3, -1.6, 2.2, 1.5, 0.35], [-W / 2 - 2.2, 1.6, 2.2, 1.6, 0.4], [0, -F - 2.2, 3.4, 1.9, 0.4]]) { const p = atChalet(x, 0, z); pool(p.x, p.z, rx, rz, CH.ry, '#ffa648', a); }
    const lampAt = atChalet(0, 1.35, F + 0.4); halos.push([lampAt.x, lampAt.y, lampAt.z]);
  }
  const smokeAt = atChalet(2.35, RIDGE + 1.8, -1.0);
  const cuckooDoor = mesh(mergeGeometries([box('#c98b4a', 0.5, 0.5, 0.05, 0.25, 0, 0), gem(RED, 0.09, 0.25, 0, 0.04)]), woodMat, false);
  cuckooDoor.position.set(-0.25, RIDGE - 1.1, CH.D / 2 + 0.41);
  chalet.add(cuckooDoor);
  const cuckoo = part(bit('#4f8fc8', 0.2, 0.18, 0.28, 0, 0, 0), bit('#5fa0d8', 0.15, 0.15, 0.15, 0, 0.18, 0.2), cone('#ffb02e', 0.06, 0.2, 4, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 0.17, 0.42), gem(DARK, 0.04, -0.09, 0.24, 0.3), gem(DARK, 0.04, 0.09, 0.24, 0.3), box('#c98b4a', 0.12, 0.06, 0.9, 0, -0.18, -0.2));
  cuckoo.visible = false; cuckoo.castShadow = false;
  chalet.add(cuckoo);

  // Icicles under the sunny eave (they can drop, and grow back)
  const ICE_N = 11, eaveX = CH.W / 2 + CH.over - 0.06, eaveY = RIDGE - Math.tan(SLOPE) * (CH.W / 2 + CH.over) - 0.02;
  const icicleMesh = new THREE.InstancedMesh(prep(new THREE.ConeGeometry(0.1, 1, 5), C('#cdeefc')).rotateX(Math.PI).translate(0, -0.5, 0), iceMat, ICE_N);
  icicleMesh.frustumCulled = false;
  const icicles = Array.from({ length: ICE_N }, (_, i) => ({ z: (i / (ICE_N - 1) - 0.5) * (CH.D + 1.7), len: 0.55 + rand() * 0.75, y: 0, tilt: 0, s: 1, busy: false }));
  chalet.add(icicleMesh);
  function placeIcicles() {
    icicles.forEach((c, i) => { dummy.position.set(eaveX, eaveY + c.y, c.z); dummy.rotation.set(0, 0, c.tilt); dummy.scale.set(Math.max(c.s, TINY), Math.max(c.len * c.s, TINY), Math.max(c.s, TINY)); dummy.updateMatrix(); icicleMesh.setMatrixAt(i, dummy.matrix); });
    icicleMesh.instanceMatrix.needsUpdate = true;
  }
  placeIcicles();

  // ---------------------------------------------------------- frozen lake: a swept rink inside ploughed-up snow
  const LAKE = { x: 8.3, z: 4.5, rx: 5.9, rz: 4.7, y: 0.06 };
  const rim = (a, k = 1, add = 0) => { const w = 1 + 0.05 * Math.sin(a * 3 + 1) + 0.03 * Math.sin(a * 5); return [LAKE.x + Math.cos(a) * (LAKE.rx * w * k + add), LAKE.z + Math.sin(a) * (LAKE.rz * w * k + add)]; };
  const lakeShape = (() => {
    const n = 32, s = sink(), bank = sink(), tones = [C('#a9dcf2'), C('#b9e4f6'), C('#9cd2ec')], edge = [C('#86c3e4'), C('#94cde9')], sn = C(SNOW), sn2 = C(SNOW2);
    const ks = [0, 0.34, 0.66, 0.88, 1.06], P = (i, j) => { const [x, z] = rim(((j + (i % 2) * 0.5) / n) * TAU, ks[i]); return [x, LAKE.y, z]; };
    for (let i = 0; i < 4; i++) for (let j = 0; j < n; j++) {
      const pick = () => jit(i === 3 ? edge[Math.floor(rand() * 2)] : tones[Math.floor(rand() * 3)], 0.025);
      const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j), d = P(i + 1, j + 1);
      if (!i) { if (j % 2 === 0) s.tri([LAKE.x, LAKE.y, LAKE.z], P(1, j + 2), P(1, j), pick()); if (j % 2 === 0) s.tri(P(1, j), P(1, j + 2), P(1, j + 1), pick()); continue; }
      if (i % 2) { s.tri(a, b, d, pick()); s.tri(a, d, c, pick()); } else { s.tri(a, b, c, pick()); s.tri(b, d, c, pick()); }
    }
    const hgt = Array.from({ length: n }, () => 0.3 + rand() * 0.28), wide = Array.from({ length: n }, () => 1.0 + rand() * 0.6);
    for (let j = 0; j < n; j++) { // the bank
      const k = (j + 1) % n, at = (q, add, y) => { const [x, z] = rim((q / n) * TAU, 1, add); return [x, y, z]; };
      const A = [at(j, 0, 0.02), at(j, 0.42, hgt[j]), at(j, wide[j], 0.0)], B = [at(k, 0, 0.02), at(k, 0.42, hgt[k]), at(k, wide[k], 0.0)];
      bank.quad(A[0], B[0], B[1], A[1], j % 3 ? sn2 : sn); bank.quad(A[1], B[1], B[2], A[2], sn, j % 2 ? sn : sn2);
    }
    ices.push(s.done()); trims.push(bank.done());
    // scratches from the skates, and a few long cracks
    const line = (pts, w, color) => { const q = sink(), k = C(color); for (let i = 0; i < pts.length - 1; i++) { const [a, b] = pts[i], [c, d] = pts[i + 1], l = Math.hypot(c - a, d - b) || 1, ox = (-(d - b) / l) * w, oz = ((c - a) / l) * w; q.quad([a - ox, LAKE.y + 0.025, b - oz], [c - ox, LAKE.y + 0.025, d - oz], [c + ox, LAKE.y + 0.025, d + oz], [a + ox, LAKE.y + 0.025, b + oz], k); } return q.done(); };
    for (const [kx, kz, off] of [[3.6, 2.7, 0], [3.35, 2.45, 0.25], [3.8, 2.95, 0.1]]) ices.push(line(Array.from({ length: 41 }, (_, i) => { const u = (i / 40) * TAU; return [LAKE.x + 0.4 + kx * Math.sin(u) + off, LAKE.z + kz * Math.sin(u) * Math.cos(u) * 1.15]; }), 0.03, '#eafaff'));
    for (const pts of [[[3.6, 1.9], [4.7, 2.6], [5.4, 2.4], [6.6, 3.3], [7.2, 3.2]], [[5.4, 2.4], [5.9, 1.5]], [[13.2, 6.2], [12.2, 6.6], [11.5, 7.4], [10.2, 7.7], [9.6, 8.4]], [[11.5, 7.4], [11.9, 8.1]], [[12.9, 2.6], [12.0, 2.9], [11.6, 2.2]]]) ices.push(line(pts, 0.045, '#5fa9d2'));
    for (let i = 0; i < 7; i++) { const a = rand() * TAU, k = 0.8 + rand() * 0.12, [x, z] = rim(a, k); trims.push(prep(new THREE.CircleGeometry(0.4 + rand() * 0.4, 6), C('#eef6fd')).rotateX(-Math.PI / 2).scale(1.4, 1, 0.8).translate(x, LAKE.y + 0.03, z)); } // skiffs of snow
    return Array.from({ length: 24 }, (_, i) => rim((i / 24) * TAU));
  })();

  // Jetty on the near shore, with a bench to lace your skates on
  {
    const g = [], x0 = 1.0, z0 = 5.2;
    for (let i = 0; i < 11; i++) g.push(box(i % 2 ? '#9a6a40' : '#87592f', 0.31, 0.1, 1.35, x0 + i * 0.33, 0.5, z0));
    for (const x of [1.7, 3.0, 4.3]) for (const q of [-1, 1]) g.push(prep(new THREE.CylinderGeometry(0.1, 0.12, 1.1, 5), C(BARK)).translate(x, 0.45, z0 + q * 0.7), cone(SNOW, 0.15, 0.16, 5, x, 1.07, z0 + q * 0.7));
    for (const [x, z, a, b] of [[1.6, 4.85, 0.8, 0.3], [3.6, 5.6, 0.6, 0.25]]) g.push(blob(SNOW, a, 0.1, b, x, 0.56, z));
    g.push(box(LOG, 1.1, 0.1, 0.36, 2.35, 0.95, z0 - 0.42), box(BARK, 0.1, 0.42, 0.3, 1.95, 0.75, z0 - 0.42), box(BARK, 0.1, 0.42, 0.3, 2.75, 0.75, z0 - 0.42), box(SNOW, 0.5, 0.09, 0.34, 2.1, 1.03, z0 - 0.42));
    solids.push(...g);
  }

  // ---------------------------------------------------------- waterfall, stream and bridge
  const FALL = { x: 11.0, z: -10.8 };
  {
    const at = (dx, dy, dz, sx, sy, sz, k, tone) => solids.push(trimBelow(boulder(sx, sy, sz, FALL.x + dx, dy, FALL.z + dz, k, tone)));
    at(0, 2.3, -1.1, 4.6, 3.7, 2.3, 1, '#7f8aa0'); at(-3.1, 1.5, 0.1, 2.2, 2.9, 2.0, 2, '#8d97ab'); at(3.2, 1.7, -0.1, 2.4, 3.2, 2.1, 3, '#838ea4');
    at(-2.1, 4.1, -1.3, 1.9, 1.6, 1.6, 4, '#8d97ab'); at(2.2, 4.4, -1.4, 2.1, 1.8, 1.7, 5, '#7f8aa0'); at(-4.6, 0.6, 1.2, 1.3, 1.1, 1.1, 6); at(4.9, 0.7, 1.0, 1.5, 1.3, 1.3, 7);
  }
  const falls = (() => {
    const g = [], s = sink(), cols = 9, rows = 6, tone = ['#d8f4ff', '#a9dcf2', '#c2ebfb', '#8fcbe8', '#e8faff'].map(C);
    const path = [[-1.5, 4.95], [-0.35, 4.8], [0.55, 3.7], [0.85, 2.3], [1.15, 1.0], [1.75, 0.25], [2.5, 0.06]];
    const P = (i, j) => { const u = i / cols - 0.5, w = 2.9 + j * 0.14, bump = i % 2 ? 0.26 : -0.05; return [u * w, path[j][1], path[j][0] + bump * (j > 0 && j < rows ? 1 : 0.2) - u * u * 1.2]; };
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) s.quad(P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), jit(tone[(i * 2 + (j >> 1)) % 5], 0.03), jit(tone[(i * 2 + 1 + (j >> 1)) % 5], 0.03));
    g.push(s.done());
    for (let i = 0; i < 9; i++) { const x = (i / 8 - 0.5) * 3.3, l = 1.1 + rand() * 1.9; g.push(prep(new THREE.ConeGeometry(0.17 + rand() * 0.1, l, 5), jit(tone[i % 5], 0.03)).rotateX(Math.PI).translate(x, 4.5 - l / 2, 0.75 - x * x * 0.12)); }
    for (const [x, z, r] of [[-1.3, 1.9, 0.6], [-0.4, 2.3, 0.5], [0.6, 2.2, 0.65], [1.4, 1.8, 0.55]]) g.push(bit('#d8f4ff', r, r * 0.75, r * 0.8, x, 0.15, z));
    const m = mesh(mergeGeometries(g), fallMat, false, true);
    m.position.set(FALL.x, 0, FALL.z + 0.7);
    group.add(m);
    return m;
  })();

  // Thin strip lying on the flat, along a curve
  function strip(pts, w, y, pick, segs, rough = 0.1) {
    const cv = new THREE.CatmullRomCurve3(pts.map(([x, z]) => V3(x, 0, z))), s = sink();
    let prev = null;
    for (let i = 0; i <= segs; i++) {
      const p = cv.getPoint(i / segs), t = cv.getTangent(i / segs), k = w * (1 + (rand() - 0.5) * 2 * rough), m = (rand() - 0.5) * w * 0.4;
      const row = [[p.x - t.z * -k, y, p.z + t.x * -k], [p.x - t.z * m, y, p.z + t.x * m], [p.x - t.z * k, y, p.z + t.x * k]];
      if (prev) for (const q of [0, 1]) s.quad(prev[q], prev[q + 1], row[q + 1], row[q], pick(), pick());
      prev = row;
    }
    return { geo: s.done(), cv };
  }
  const iceTones = ['#a9dcf2', '#b9e4f6', '#8fcbe8', '#cdeefa'].map(C);
  const stream = strip([[11.0, -8.0], [9.9, -6.4], [9.0, -4.6], [9.7, -2.6], [9.2, -0.2]], 0.95, 0.05, () => jit(iceTones[Math.floor(rand() * 4)], 0.03), 14);
  ices.push(stream.geo);
  for (let i = 0; i < 13; i++) for (const q of [-1, 1]) { // rounded snowy banks, open where the bridge stands
    const p = stream.cv.getPoint(i / 13), t = stream.cv.getTangent(i / 13), k = 1.25 + rand() * 0.25;
    if (Math.abs(p.z + 4.5) < 1.1) continue;
    solids.push(bit(i % 2 ? SNOW : '#eaf2fc', 0.75, 0.34, 0.8, p.x - t.z * q * k, 0.04, p.z + t.x * q * k));
  }
  const BRIDGE = { x: 9.1, z: -4.5, n: 13, len: 4.4 };
  const bridgeY = (k) => 0.95 - 3.1 * (k - 0.5) ** 2; // k: 0..1 across
  const planks = new THREE.InstancedMesh(mergeGeometries([box('#a06d42', 0.31, 0.11, 1.5, 0, 0, 0), box(SNOW, 0.29, 0.08, 0.42, 0, 0.08, 0.5), box(SNOW, 0.29, 0.06, 0.3, 0, 0.07, -0.56)]), propMat, BRIDGE.n);
  planks.castShadow = planks.receiveShadow = true; planks.frustumCulled = false;
  group.add(planks);
  function placePlanks(lift = () => 0) {
    for (let i = 0; i < BRIDGE.n; i++) {
      const k = i / (BRIDGE.n - 1);
      dummy.position.set(BRIDGE.x + (k - 0.5) * BRIDGE.len, bridgeY(k) + lift(i), BRIDGE.z); dummy.rotation.set(0, 0, Math.atan(-6.2 * (k - 0.5) / BRIDGE.len)); dummy.scale.setScalar(1); dummy.updateMatrix(); planks.setMatrixAt(i, dummy.matrix);
    }
    planks.instanceMatrix.needsUpdate = true;
  }
  placePlanks();
  for (const q of [-1, 1]) {
    for (let i = 0; i < 5; i++) { const k = i / 4, x = BRIDGE.x + (k - 0.5) * BRIDGE.len; solids.push(box(BARK, 0.13, 0.95, 0.13, x, bridgeY(k) + 0.42, BRIDGE.z + q * 0.76), cone(SNOW, 0.13, 0.14, 4, x, bridgeY(k) + 0.95, BRIDGE.z + q * 0.76)); }
    for (let i = 0; i < 8; i++) { const a = i / 8, b = (i + 1) / 8, y0 = bridgeY(a), y1 = bridgeY(b), dx = BRIDGE.len / 8, an = Math.atan2(y1 - y0, dx), l = Math.hypot(dx, y1 - y0) + 0.02, x = BRIDGE.x + ((a + b) / 2 - 0.5) * BRIDGE.len; solids.push(spun(box(LOG, l, 0.1, 0.1, 0, 0, 0), 0, 0, an).translate(x, (y0 + y1) / 2 + 0.74, BRIDGE.z + q * 0.76), spun(box(SNOW, l, 0.08, 0.14, 0, 0, 0), 0, 0, an).translate(x, (y0 + y1) / 2 + 0.83, BRIDGE.z + q * 0.76), spun(box(BARK, l, 0.16, 0.12, 0, 0, 0), 0, 0, an).translate(x, (y0 + y1) / 2 - 0.12, BRIDGE.z + q * 0.7)); }
  }

  // ---------------------------------------------------------- trodden paths, footprints, lanterns, drifts
  const trod = ['#c3d2e6', '#ccdaeb', '#bccde3'].map(C), step = () => jit(trod[Math.floor(rand() * 3)], 0.02);
  const PATH = [[-6.9, -0.4], [-5.6, 1.4], [-2.6, 2.5], [-0.6, 4.6], [-0.5, 7.6], [-1.3, 11], [-1.0, 15], [0.5, 19]];
  trims.push(strip(PATH, 0.72, 0.035, step, 32, 0.16).geo, strip([[-3.2, 2.2], [-0.4, 0.6], [3.2, -1.6], [6.6, -4.3]], 0.55, 0.04, step, 16, 0.18).geo, strip([[11.4, -4.5], [13.4, -4.2], [15.2, -5.4], [17, -7]], 0.5, 0.04, step, 8, 0.2).geo, strip([[-0.4, 5.3], [1.1, 5.2]], 0.62, 0.045, step, 3, 0.1).geo);
  const print = (x, z, a, w, l) => trims.push(prep(new THREE.CircleGeometry(1, 5), C('#a9bedb')).rotateX(-Math.PI / 2).scale(w, 1, l).rotateY(a).translate(x, 0.045, z));
  const trail = (pts, n, fn) => { const cv = new THREE.CatmullRomCurve3(pts.map(([x, z]) => V3(x, 0, z))); for (let i = 0; i < n; i++) { const p = cv.getPoint(i / n), t = cv.getTangent(i / n); fn(p, t, Math.atan2(t.x, t.z), i); } };
  const boots = (p, t, a, i) => { const q = (i % 2 ? 1 : -1) * 0.15; print(p.x - t.z * q, p.z + t.x * q, a, 0.09, 0.17); };
  trail([[-4.6, 6.6], [-6.0, 7.4], [-7.4, 7.4]], 9, boots); trail([[-8.6, 7.4], [-9.8, 8.4]], 5, boots); trail([[13.4, -4.0], [15.0, -2.2], [15.8, 0]], 11, boots);
  const paws = (p, t, a, i) => { print(p.x - t.z * (i % 2 ? 0.07 : -0.07), p.z + t.x * (i % 2 ? 0.07 : -0.07), a, 0.06, 0.08); };
  trail([[3.4, 11.4], [5.6, 11.2], [8.2, 12.4], [12.5, 11.8], [16, 13]], 36, paws);
  trail([[-5.4, 10.4], [-8.2, 10.6], [-10.5, 11.6], [-14, 10.6]], 13, (p, t, a) => { for (const [f, q, l] of [[0, 0.11, 0.13], [0, -0.11, 0.13], [-0.32, 0.03, 0.07], [-0.5, -0.03, 0.07]]) print(p.x + t.x * f - t.z * q, p.z + t.z * f + t.x * q, a, 0.055, l); });

  const LANTERNS = [[-8.6, 0.7, 1], [-2.6, 0.9, 1], [1.0, 2.6, -1], [1.3, 8.8, -1], [2.9, -3.0, 1], [6.6, -2.5, 1], [4.6, 5.95, 1]], LAN_H = 1.72;
  for (const [x, z, q] of LANTERNS) {
    solids.push(box(LOG, 0.13, 2.15, 0.13, x, 1.07, z), box(LOG, 0.6, 0.09, 0.09, x + q * 0.24, 2.09, z), cone(SNOW, 0.16, 0.2, 5, x, 2.24, z), box(SNOW, 0.42, 0.08, 0.14, x + q * 0.33, 2.17, z), bit(SNOW, 0.4, 0.2, 0.36, x, 0.03, z));
    const lx = x + q * 0.46;
    trims.push(prep(new THREE.ConeGeometry(0.2, 0.17, 4), C(DARK)).translate(lx, LAN_H + 0.24, z), box(DARK, 0.28, 0.05, 0.28, lx, LAN_H - 0.2, z), box(DARK, 0.03, 0.14, 0.03, lx, LAN_H + 0.36, z));
    glows.push(prep(new THREE.CylinderGeometry(0.14, 0.12, 0.33, 4), C('#ffffff')).translate(lx, LAN_H, z));
    halos.push([lx, LAN_H, z]);
    pool(lx, z, 2.3, 2.3, 0, '#ffa040', 0.75);
  }

  for (const [x, z, s] of [[-12.2, 0.6, 1.0], [-13.6, 9.6, 1.2], [-3.4, 12.8, 0.9], [6.2, 12.2, 0.9], [14.8, 8.6, 1.3], [-0.6, -8.0, 1.0], [16.4, -8.2, 1.4], [6.4, -9.6, 1.0], [-10.5, -11.8, 1.3], [2.6, 0.2, 0.7], [15.2, -1.2, 0.8], [-7.6, 12.6, 0.8]]) {
    solids.push(mound(SNOW, 1.6 * s, 0.5 * s, 1.1 * s, x, 0.02, z), bit('#e6eff9', 0.9 * s, 0.38 * s, 0.75 * s, x + 1.2 * s, 0.03, z + 0.4 * s));
  }

  // Fire pit with log seats
  const FIRE = { x: -4.2, z: 5.3 };
  for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; solids.push(bit(i % 2 ? '#8f8b8c' : '#7a777c', 0.24, 0.2, 0.22, FIRE.x + Math.cos(a) * 0.78, 0.12, FIRE.z + Math.sin(a) * 0.78)); }
  trims.push(prep(new THREE.CircleGeometry(1.45, 12), C('#a99f9c')).rotateX(-Math.PI / 2).translate(FIRE.x, 0.05, FIRE.z), prep(new THREE.CircleGeometry(0.72, 9), C('#3c3130')).rotateX(-Math.PI / 2).translate(FIRE.x, 0.07, FIRE.z));
  for (const a of [0.2, 1.3, 2.4]) solids.push(prep(new THREE.CylinderGeometry(0.1, 0.1, 1.1, 5), C('#4d3426')).rotateZ(Math.PI / 2 - 0.35).rotateY(a).translate(FIRE.x, 0.25, FIRE.z));
  for (const a of [0.35, 2.5, 4.35]) {
    const o = new THREE.Object3D(); o.position.set(FIRE.x + Math.cos(a) * 1.95, 0, FIRE.z + Math.sin(a) * 1.95); o.rotation.y = -a + Math.PI / 2;
    solids.push(...bake([prep(new THREE.CylinderGeometry(0.27, 0.27, 1.7, 7), C(LOG)).rotateZ(Math.PI / 2).translate(0, 0.27, 0), box(SNOW, 0.8, 0.09, 0.32, 0.35, 0.54, 0)], o));
  }
  const flames = new THREE.Mesh(mergeGeometries([cone('#ff6a1e', 0.36, 1.0, 6, 0, 0.5, 0), cone('#ff8a24', 0.22, 0.8, 5, 0.24, 0.4, 0.1), cone('#ff8a24', 0.22, 0.75, 5, -0.22, 0.37, -0.08), cone('#ffd23c', 0.2, 0.62, 5, 0.02, 0.32, 0.26), cone('#ffd23c', 0.15, 0.5, 5, -0.12, 0.26, 0.24)]), flameMat);
  flames.position.set(FIRE.x, 0.16, FIRE.z);
  group.add(flames);
  halos.push([FIRE.x, 0.7, FIRE.z]);
  pool(FIRE.x, FIRE.z, 3.6, 3.4, 0, '#ff8a30', 0.95);

  // ---------------------------------------------------------- forest
  const RUN = new THREE.CatmullRomCurve3([[-18.2, -9.8], [-16.4, -7.4], [-14.0, -5.6], [-13.4, -3.2], [-15.0, -1.0], [-14.6, 1.2], [-12.4, 2.4], [-10.6, 2.5]].map(([x, z]) => V3(x, heightAt(x, z) + 0.2, z)));
  const TREES = [[0.9, -10.4, 7.4], [16.2, -2.4, 6.6], [-11.2, -9.8, 7.2], [5.2, -12.6, 6.8], [16.6, 5.4, 5.8]];
  const TREE_KIND = [firGeom(5, 10, 11), firGeom(5, 10, 23)];
  const trees = TREES.map(([x, z, h], i) => {
    const m = new THREE.Mesh(TREE_KIND[i % 2], propMat);
    m.castShadow = true;
    m.position.set(x, heightAt(x, z) - 0.05, z); m.scale.setScalar(h); m.rotation.y = i * 1.3;
    group.add(m);
    return m;
  });
  {
    const keep = [[CH.x, CH.z, 7.4], [LAKE.x, LAKE.z, 8.4], [FALL.x, FALL.z, 4.9], [FALL.x, FALL.z + 5, 3.6], [4.6, -6.4, 2.4], [-9, 5.6, 5.6], [-3, 5, 4], [14, -5.6, 3.3], ...TREES.map(([x, z]) => [x, z, 1.9]), ...Array.from({ length: 14 }, (_, i) => { const p = RUN.getPoint(i / 13); return [p.x, p.z, 2.0]; })];
    const near = [[-17.6, 3.6, 0, 5.4], [-19.4, 0.6, 0, 6.2], [-15.9, 6.6, 0, 4.4], [FALL.x - 2.6, FALL.z - 1.7, 5.1, 3.0], [FALL.x + 2.8, FALL.z - 1.8, 5.6, 3.4], [FALL.x + 0.4, FALL.z - 2.6, 5.0, 3.8]].map(([x, z, y, h]) => [x, y, z, rand() * 6, h * 1.1, h, h * 1.1, 0.95]);
    for (let tries = 0; near.length < 48 && tries < 4000; tries++) {
      const a = rand() * TAU, r = 12.5 + rand() * 9.5, x = Math.cos(a) * r, z = Math.sin(a) * r;
      if ((z > 9.5 && Math.abs(x) < 16) || keep.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr) || near.some((n) => Math.hypot(x - n[0], z - n[2]) < 1.8)) continue;
      const h = r > 17 ? 2.5 + rand() * 1.5 : 3.8 + rand() * 2.8; // low where the camera passes over
      near.push([x, heightAt(x, z) - 0.08, z, rand() * 6, h * (0.95 + rand() * 0.25), h, h * (0.95 + rand() * 0.25), 0.88 + rand() * 0.16]);
    }
    for (let i = 0; i < 18; i++) { const a = rand() * TAU, r = 23.5 + rand() * 13, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 1.5 + rand() * 1.6; if (z > 9 && Math.abs(x) < 14) continue; near.push([x, heightAt(x, z) - 0.08, z, rand() * 6, h * 1.2, h, h * 1.2, 0.95]); } // saplings where the camera flies over
    instanced(firGeom(4, 6, 5, 3), propMat, near, true);
  }

  // Gondola line up the far slope
  const LIFT = (() => {
    const A = V3(13, 0, -42), B = V3(74, 0, -104), n = 5, tops = [], pyl = [];
    const side = V3(-(B.z - A.z), 0, B.x - A.x).normalize().multiplyScalar(1.7);
    for (let i = 0; i <= n; i++) {
      const p = A.clone().lerp(B, i / n), g = heightAt(p.x, p.z);
      tops.push(V3(p.x, Math.max(g + (i && i < n ? 9 : 4.4), i ? tops[i - 1].y + 1 : 0), p.z));
      const ry = Math.atan2(B.x - A.x, B.z - A.z), o = new THREE.Object3D(); o.position.set(p.x, g, p.z); o.rotation.y = ry;
      const y = tops[i].y - g;
      if (i && i < n) pyl.push(...bake([tube('#7b8798', 0.2, 0.34, y + 0.3, 0, y / 2, 0), box('#5f6b7c', 4.0, 0.3, 0.3, 0, y + 0.2, 0)], o));
      else pyl.push(...bake([box('#a5673c', 5.6, 3.2, 4.4, 0, 1.4, 0), box('#5d3820', 6.4, 0.3, 5.4, 0, 4.9, 0), box(SNOW, 6.3, 0.6, 5.3, 0, 5.3, 0), box('#5d3820', 0.3, 2, 0.3, -2.4, 3.9, 0), box('#5d3820', 0.3, 2, 0.3, 2.4, 3.9, 0)], o));
    }
    const wires = sink(), k = C('#4a5568');
    for (const q of [-1, 1]) for (let i = 0; i < n; i++) { const a = tops[i].clone().addScaledVector(side, q), b = tops[i + 1].clone().addScaledVector(side, q); wires.quad([a.x, a.y, a.z], [b.x, b.y, b.z], [b.x, b.y + 0.14, b.z], [a.x, a.y + 0.14, a.z], k); }
    const seg = tops.slice(1).map((p, i) => p.distanceTo(tops[i])), len = seg.reduce((a, b) => a + b);
    const at = (d, out) => { let i = 0; while (i < n - 1 && d > seg[i]) { d -= seg[i]; i++; } return out.copy(tops[i]).lerp(tops[i + 1], clamp01(d / seg[i])); };
    return { tops, side, len, at, yaw: Math.atan2(B.x - A.x, B.z - A.z), geoms: [...pyl, wires.done()] };
  })();
  const CARS = 11;
  const cars = new THREE.InstancedMesh(mergeGeometries([box('#d8433c', 1.9, 1.0, 1.7, 0, -2.9, 0), box('#fff2d2', 1.94, 0.75, 1.74, 0, -2.05, 0), box('#d8433c', 2.0, 0.2, 1.8, 0, -1.6, 0), box(SNOW, 1.9, 0.22, 1.7, 0, -1.42, 0), box('#4a5568', 0.14, 1.5, 0.14, 0, -0.7, 0)]), propMat, CARS);
  cars.frustumCulled = false;
  group.add(cars);
  const lift = { s: 0, boost: 0, swing: 0 };
  function placeCars(t) {
    const loop = LIFT.len * 2;
    for (let i = 0; i < CARS; i++) {
      const d = (lift.s + (i / CARS) * loop) % loop, up = d < LIFT.len;
      LIFT.at(up ? d : loop - d, dummy.position).addScaledVector(LIFT.side, up ? 1 : -1);
      dummy.rotation.set(0, LIFT.yaw, Math.sin(t * 1.3 + i) * 0.04 + Math.sin(t * 5 + i) * 0.22 * lift.swing); dummy.scale.setScalar(1); dummy.updateMatrix(); cars.setMatrixAt(i, dummy.matrix);
    }
    cars.instanceMatrix.needsUpdate = true;
  }

  { // the woods on the valley sides, in clumps
    const list = [], corridor = (x, z) => { const [a, b] = [LIFT.tops[0], LIFT.tops[LIFT.tops.length - 1]], dx = b.x - a.x, dz = b.z - a.z, k = clamp01(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)); return Math.hypot(x - a.x - dx * k, z - a.z - dz * k); };
    for (let tries = 0; list.length < 205 && tries < 6000; tries++) {
      const a = rand() * TAU, r = 41 + Math.pow(rand(), 1.9) * 95, x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (vnoise(x * 0.05 + 21, z * 0.05 + 6) < 0.44 || corridor(x, z) < 6) continue;
      const h = 4.6 + rand() * 4.4;
      list.push([x, heightAt(x, z) - 0.4 - h * 0.05, z, rand() * 6, h * 1.25, h, h * 1.25, 0.82 + rand() * 0.2]);
    }
    instanced(firGeom(2, 5, 9, 0), propMat, list, false);
  }

  // ---------------------------------------------------------- mountains: ridged, faceted, two ranges deep
  const peaks = [];
  {
    const far = [...LIFT.geoms], rockA = C('#7f93b6'), rockB = C('#94a7c6'), sn = C('#f6faff'), sn2 = C('#dce8f7');
    const peak = (x, z, h, R, seed, line = 0.42) => {
      const s = sink(), n = 10, base = Math.min(heightAt(x, z), 14) - 6, lv = [[1, 0], [0.74, 0.2], [0.5, 0.44], [0.27, 0.7], [0.1, 0.9]], rnd = makeRand(seed * 97 + 5);
      const lean = [(rnd() - 0.5) * R * 0.3, (rnd() - 0.5) * R * 0.2], rows = lv.map(([k, y], i) => Array.from({ length: n }, (_, j) => {
        const a = ((j + (rnd() - 0.5) * 0.35) / n) * TAU, ridge = j % 2 ? 0.8 : 1.14, q = R * k * lerp(ridge, 1, i / 6) * (0.86 + rnd() * 0.28);
        return [x + Math.cos(a) * q + lean[0] * y, base + (h + 6) * (y + (i ? (rnd() - 0.5) * 0.08 : 0) + (j % 2 ? -0.03 : 0.02)), z + Math.sin(a) * q + lean[1] * y];
      }));
      const top = [x + lean[0], base + h + 6, z + lean[1]];
      const tone = (a, b, c, j) => { const t = ((a[1] + b[1] + c[1]) / 3 - base) / (h + 6), flank = j % 2 ? 0.2 : -0.06; return t > line + flank + (rnd() - 0.5) * 0.22 ? (rnd() > 0.35 ? sn : sn2) : jitter(rnd() > 0.5 ? rockA : rockB, 0.07, rnd); };
      for (let j = 0; j < n; j++) {
        const k = (j + 1) % n;
        for (let i = 0; i < lv.length - 1; i++) { const a = rows[i][j], b = rows[i][k], c = rows[i + 1][k], d = rows[i + 1][j]; s.tri(a, c, b, tone(a, b, c, j)); s.tri(a, d, c, tone(a, c, d, j)); }
        s.tri(rows[4][j], top, rows[4][k], rnd() > 0.25 ? sn : sn2);
      }
      far.push(s.done());
      peaks.push({ x, z, h: base + h + 6, R });
    };
    const ring = (n, r0, r1, h0, h1, off, wide) => { for (let i = 0; i < n; i++) { const a = ((i + off + rand() * 0.35) / n) * TAU, r = lerp(r0, r1, rand()), h = lerp(h0, h1, rand()), x = Math.cos(a) * r, z = Math.sin(a) * r; if (z < -120 && Math.abs(x + 4) < 62) continue; peak(x, z, h, h * wide * (0.85 + rand() * 0.3), i + n * 10); } };
    peak(-4, -236, 50, 60, 3, 0.36); peak(-58, -222, 41, 46, 4); peak(46, -214, 44, 44, 6); peak(24, -176, 25, 34, 7, 0.5); peak(-34, -172, 27, 36, 8, 0.48); // the view from home
    ring(12, 205, 245, 34, 50, 0.1, 1.1);
    ring(13, 158, 180, 20, 31, 0.4, 1.35);
    group.add(mesh(mergeGeometries(far), farMat, false, false));
  }

  // ---------------------------------------------------------- rocks by the water
  const ROCKS = [[15.6, 1.8, 1.25], [2.6, 10.2, 0.9], [12.6, 10.4, 1.05], [5.9, -5.7, 1.1]];
  const rockMesh = new THREE.InstancedMesh(boulder(1, 0.85, 1, 0, 0, 0, 12, '#8d94a4', 0.4), propMat, 4);
  rockMesh.castShadow = rockMesh.receiveShadow = true; rockMesh.frustumCulled = false;
  group.add(rockMesh);
  const rocks = ROCKS.map(([x, z, s], i) => { const o = new THREE.Object3D(); o.position.set(x, s * 0.35, z); o.rotation.y = i * 1.7; o.scale.setScalar(s); group.add(o); return { o, x, z, s, y: s * 0.35 }; });
  const placeRocks = () => { rocks.forEach((r, i) => { r.o.updateMatrix(); rockMesh.setMatrixAt(i, r.o.matrix); }); rockMesh.instanceMatrix.needsUpdate = true; };
  placeRocks();

  // ---------------------------------------------------------- snowman and snowballs
  const SM = { x: -8.2, z: 6.2, ry: 0.34 };
  const snowman = new THREE.Group();
  snowman.position.set(SM.x, 0, SM.z); snowman.rotation.y = SM.ry;
  snowman.add(part(blob('#f3f8ff', 1.02, 0.95, 1.0, 0, 0.82, 0), blob('#f8fbff', 0.74, 0.7, 0.72, 0, 2.0, 0), bit(DARK, 0.08, 0.08, 0.06, 0, 2.28, 0.68), bit(DARK, 0.08, 0.08, 0.06, 0, 1.98, 0.73), bit(DARK, 0.08, 0.08, 0.06, 0, 1.68, 0.68),
    tube(RED, 0.5, 0.58, 0.24, 0, 2.56, 0), spun(box(RED, 0.26, 0.85, 0.1, 0, -0.42, 0), -0.12, 0, 0.12).translate(0.3, 2.5, 0.6), spun(box('#f4d9a0', 0.27, 0.12, 0.11, 0, -0.55, 0), -0.12, 0, 0.12).translate(0.3, 2.5, 0.6), spun(box('#f4d9a0', 0.27, 0.12, 0.11, 0, -0.78, 0), -0.12, 0, 0.12).translate(0.3, 2.5, 0.6)));
  const head = new THREE.Group(); head.position.set(0, 2.66, 0);
  {
    const g = [blob('#fbfdff', 0.54, 0.52, 0.53, 0, 0.42, 0), cone('#f07c22', 0.1, 0.62, 6, 0, 0, 0).rotateX(Math.PI / 2 + 0.08).translate(0, 0.4, 0.78), bit(DARK, 0.075, 0.09, 0.05, -0.19, 0.56, 0.47), bit(DARK, 0.075, 0.09, 0.05, 0.19, 0.56, 0.47), bit('#f3b0a6', 0.1, 0.07, 0.04, -0.32, 0.36, 0.42), bit('#f3b0a6', 0.1, 0.07, 0.04, 0.32, 0.36, 0.42)];
    for (let i = 0; i < 5; i++) { const a = (i / 4 - 0.5) * 1.5; g.push(gem(DARK, 0.045, Math.sin(a) * 0.27, 0.27 - Math.cos(a) * 0.1, 0.5)); }
    head.add(part(...g));
  }
  const hat = part(tube('#3b3442', 0.62, 0.62, 0.08, 0, 0, 0), tube('#453d4d', 0.44, 0.4, 0.62, 0, 0.34, 0), tube('#3d7a63', 0.425, 0.42, 0.14, 0, 0.12, 0), bit(SNOW, 0.4, 0.1, 0.4, 0, 0.66, 0), spun(bit('#3b8b58', 0.07, 0.24, 0.05, 0, 0.2, 0), 0, 0, -0.4).translate(0.4, 0.12, 0.12), bit(RED, 0.07, 0.07, 0.07, 0.43, 0.12, 0.2));
  const HAT_Y = 0.86;
  hat.position.y = HAT_Y; hat.rotation.z = -0.12;
  head.add(hat); snowman.add(head);
  const arms = [-1, 1].map((q) => { // twigs; the left one leans on a broom
    const a = part(limb(BARK, 0.055, 1.05, 0, 0, 0, 0, q * 1.57), limb(BARK, 0.035, 0.34, q * 0.85, 0, 0, 0, q * 2.4), limb(BARK, 0.035, 0.3, q * 0.85, 0, 0, 0, q * 0.8), ...(q < 0 ? [box('#a87a48', 0.07, 2.5, 0.07, -0.95, -0.1, 0.08), cone('#d9ad5c', 0.34, 0.75, 6, -0.95, -1.35, 0.08), box(RED, 0.24, 0.08, 0.24, -0.95, -1.02, 0.08)] : []));
    a.position.set(q * 0.62, 2.12, 0.05);
    snowman.add(a);
    return a;
  });
  const ARM_REST = [0.05, 0.45];
  arms[0].rotation.z = ARM_REST[0]; arms[1].rotation.z = ARM_REST[1];
  const brr = bubble('Brrr!', '#2b5f96'); brr.visible = false; brr.position.set(0.4, 5.1, 0); snowman.add(brr);
  group.add(snowman);

  const PILE = { x: -11.0, z: 7.8 };
  const pile = part(...[[-0.62, 0], [0, 0.1], [0.62, 0], [-0.3, 0.6], [0.34, 0.58], [-0.3, -0.5], [0.34, -0.48]].map(([x, z], i) => bit(i % 2 ? SNOW : '#e6eff9', 0.36, 0.36, 0.36, x, 0.3, z)), ...[[-0.3, 0.05], [0.32, 0.05], [0, 0.42], [0, -0.34]].map(([x, z]) => bit('#fbfdff', 0.34, 0.34, 0.34, x, 0.82, z)), bit('#fbfdff', 0.33, 0.33, 0.33, 0, 1.3, 0.05));
  pile.position.set(PILE.x, 0, PILE.z);
  group.add(pile);
  const ball = part(bit('#ffffff', 0.27, 0.27, 0.27, 0, 0, 0)); ball.visible = false; group.add(ball);

  // Split-rail fence with a robin on it
  const FENCE = { x: -14.8, z: 4.4, ry: -0.05, n: 5, gap: 1.35 };
  const fence = new THREE.Group();
  fence.position.set(FENCE.x, 0, FENCE.z); fence.rotation.y = FENCE.ry;
  {
    const g = [];
    for (let i = 0; i < FENCE.n; i++) { const x = i * FENCE.gap; g.push(spun(prep(new THREE.CylinderGeometry(0.11, 0.13, 1.45, 5), C(BARK)), 0, i, (i % 2 - 0.5) * 0.08).translate(x, 0.65, 0), cone(SNOW, 0.19, 0.24, 5, x, 1.45, 0), bit(SNOW, 0.42, 0.2, 0.36, x, 0, 0.05)); }
    for (let i = 0; i < FENCE.n - 1; i++) for (const y of [0.55, 1.05]) { const tilt = ((i + (y > 1 ? 1 : 0)) % 2 - 0.5) * 0.09, x = (i + 0.5) * FENCE.gap; g.push(spun(box(LOG, FENCE.gap + 0.24, 0.12, 0.1, 0, 0, 0), 0, 0, tilt).translate(x, y, 0.06), spun(box(SNOW, FENCE.gap - 0.2, 0.09, 0.15, 0, 0.09, 0), 0, 0, tilt).translate(x, y, 0.06)); }
    fence.add(part(...g));
  }
  group.add(fence);
  const robin = part(bit('#7d5a3c', 0.17, 0.17, 0.22, 0, 0.2, 0), bit('#e2592c', 0.13, 0.14, 0.12, 0, 0.2, 0.12), bit('#7d5a3c', 0.12, 0.12, 0.12, 0, 0.4, 0.08), cone('#e0a030', 0.035, 0.12, 4, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 0.39, 0.23), gem(DARK, 0.028, -0.07, 0.43, 0.16), gem(DARK, 0.028, 0.07, 0.43, 0.16), spun(box('#6a4a30', 0.1, 0.04, 0.26, 0, 0, -0.12), 0.35, 0, 0).translate(0, 0.2, -0.14), bit('#6a4a30', 0.05, 0.11, 0.15, -0.16, 0.22, -0.02), bit('#6a4a30', 0.05, 0.11, 0.15, 0.16, 0.22, -0.02));
  const ROBIN = [FENCE.gap * 2.5, 1.2, 0.06];
  robin.position.set(...ROBIN); robin.rotation.y = 0.5; robin.castShadow = false;
  fence.add(robin);

  // ---------------------------------------------------------- people
  const person = (coat, hatC, trim) => [cone(coat, 0.36, 0.85, 7, 0, 0.92, 0), tube(trim, 0.17, 0.2, 0.12, 0, 1.22, 0), blob('#f4c9a6', 0.22, 0.22, 0.21, 0, 1.44, 0), gem(DARK, 0.035, -0.08, 1.47, 0.2), gem(DARK, 0.035, 0.08, 1.47, 0.2), bit('#ee9f86', 0.04, 0.035, 0.04, 0, 1.41, 0.21), tube(hatC, 0.17, 0.235, 0.2, 0, 1.62, 0), tube(trim, 0.245, 0.245, 0.08, 0, 1.54, 0), bit(trim, 0.09, 0.09, 0.09, 0, 1.78, 0)];
  const skater = part(...person('#1f8f96', '#e8a62c', '#fff1d8'), limb('#3a4668', 0.09, 0.62, -0.1, 0.62, 0), limb('#3a4668', 0.09, 0.62, 0.12, 0.66, -0.05, 1.15), box('#fff1d8', 0.15, 0.13, 0.32, -0.1, 0.1, 0.04), spun(box('#fff1d8', 0.15, 0.13, 0.3, 0, 0, 0), 1.0, 0, 0).translate(0.12, 0.38, -0.66), box('#8d99aa', 0.03, 0.06, 0.4, -0.1, 0.03, 0.04),
    limb('#1f8f96', 0.085, 0.6, -0.16, 1.14, 0, 0, -1.25), limb('#1f8f96', 0.085, 0.6, 0.16, 1.14, 0, 0, 1.25), bit('#e8a62c', 0.09, 0.09, 0.09, -0.75, 0.94, 0), bit('#e8a62c', 0.09, 0.09, 0.09, 0.75, 0.94, 0), spun(box('#e8a62c', 0.16, 0.08, 0.75, 0, 0, -0.38), 0.25, 0.25, 0).translate(0.05, 1.22, -0.14));
  skater.rotation.order = 'YXZ'; group.add(skater);
  const skate = { u: 0.6, spin: 0, hop: 0 };
  function placeSkater(dt) {
    const u = skate.u, dx = 3.6 * Math.cos(u), dz = 3.1 * Math.cos(2 * u), v = Math.hypot(dx, dz) || 1;
    skate.u = (u + (dt * 1.7) / v) % TAU;
    const ddx = -3.6 * Math.sin(u), ddz = -6.2 * Math.sin(2 * u), bend = (dx * ddz - dz * ddx) / (v * v * v);
    skater.position.set(LAKE.x + 0.4 + 3.6 * Math.sin(u), LAKE.y + skate.hop, LAKE.z + 3.1 * Math.sin(u) * Math.cos(u));
    skater.rotation.set(0.1, Math.atan2(dx, dz) + skate.spin, clamp01(Math.abs(bend) * 0.8) * 0.3 * Math.sign(bend) * (1 - clamp01(skate.hop * 3)));
  }

  // Sledge run: a banked groove down the hill, and a child who never tires of it
  {
    const s = sink(), n = 34, prof = [[-1.15, -0.32], [-0.72, 0.24], [-0.45, 0], [0.45, 0], [0.72, 0.24], [1.15, -0.32]], cols = [C(SNOW), C(SNOW2), C('#c6d8ec'), C(SNOW2), C(SNOW)];
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const p = RUN.getPointAt(i / n), t = RUN.getTangentAt(i / n), l = Math.hypot(t.x, t.z), nx = -t.z / l, nz = t.x / l, e = smoothstep(0, 0.06, i / n) * (1 - smoothstep(0.93, 1, i / n));
      const row = prof.map(([o, y]) => [p.x + nx * o, p.y - 0.08 + (y > 0 ? y * e : y), p.z + nz * o]);
      if (prev) for (let k = 0; k < 5; k++) s.quad(prev[k], prev[k + 1], row[k + 1], row[k], jit(cols[k], 0.02));
      prev = row;
    }
    trims.push(s.done());
  }
  const sledge = part(box('#c0702f', 0.62, 0.07, 1.25, 0, 0.3, 0), box('#a85c22', 0.07, 0.12, 1.4, -0.27, 0.1, 0.04), box('#a85c22', 0.07, 0.12, 1.4, 0.27, 0.1, 0.04), box('#a85c22', 0.06, 0.2, 0.06, -0.27, 0.2, 0.35), box('#a85c22', 0.06, 0.2, 0.06, 0.27, 0.2, 0.35), box('#a85c22', 0.06, 0.2, 0.06, -0.27, 0.2, -0.35), box('#a85c22', 0.06, 0.2, 0.06, 0.27, 0.2, -0.35), spun(box('#a85c22', 0.6, 0.06, 0.34, 0, 0, 0), -0.8, 0, 0).translate(0, 0.32, 0.74));
  const armsUp = [limb('#d8433c', 0.08, 0.5, -0.17, 1.12, 0, 0, -2.4), limb('#d8433c', 0.08, 0.5, 0.17, 1.12, 0, 0, 2.4)];
  const rider = part(...person('#d8433c', '#3f74c8', '#ffe9b0'), ...armsUp, limb('#33456e', 0.1, 0.5, -0.13, 0.62, 0.1, -1.4), limb('#33456e', 0.1, 0.5, 0.13, 0.62, 0.1, -1.4), box('#4d3426', 0.16, 0.24, 0.15, -0.13, 0.6, 0.66), box('#4d3426', 0.16, 0.24, 0.15, 0.13, 0.6, 0.66));
  rider.position.set(0, -0.12, -0.18); rider.scale.setScalar(0.92); sledge.add(rider);
  const walker = part(...person('#d8433c', '#3f74c8', '#ffe9b0'), limb('#d8433c', 0.08, 0.5, -0.17, 1.12, 0, 0.7, -0.3), limb('#d8433c', 0.08, 0.5, 0.17, 1.12, 0, -0.4, 0.4), limb('#33456e', 0.1, 0.5, -0.12, 0.58, 0, 0.25), limb('#33456e', 0.1, 0.5, 0.12, 0.58, 0, -0.25), box('#4d3426', 0.16, 0.14, 0.26, -0.12, 0.07, -0.1), box('#4d3426', 0.16, 0.14, 0.26, 0.12, 0.07, 0.16));
  walker.scale.setScalar(0.92);
  group.add(sledge, walker);
  const SL = { down: 4.4, rest: 1.2, up: 17, wait: 1.4 }, SL_ALL = SL.down + SL.rest + SL.up + SL.wait;
  const slide = { t: 1.2, boost: 0, cheer: 0 };
  function placeSledge(t) {
    const c = slide.t, going = c < SL.down || c > SL_ALL - SL.wait * 0.6;
    let u;
    if (c < SL.down) { const k = c / SL.down; u = 0.03 + 0.93 * (k < 0.7 ? (k * k) / 0.91 : 1 - ((1 - k) * (1 - k)) / 0.39); u = Math.min(u, 0.96); }
    else if (c < SL.down + SL.rest) u = 0.96;
    else if (c < SL.down + SL.rest + SL.up) u = lerp(0.96, 0.03, (c - SL.down - SL.rest) / SL.up);
    else u = 0.03;
    const walking = !going && c >= SL.down + SL.rest * 0.5;
    RUN.getPointAt(clamp01(u), wp); RUN.getTangentAt(clamp01(u), wq);
    sledge.position.copy(wp); sledge.position.y += slide.cheer * Math.abs(Math.sin(t * 9)) * 0.16;
    if (walking && c < SL.down + SL.rest + SL.up) wq.multiplyScalar(-1);
    sledge.lookAt(wq.add(sledge.position));
    rider.visible = !walking; walker.visible = walking;
    if (walking) {
      RUN.getPointAt(clamp01(u - 0.055), wp);
      const move = c > SL.down + SL.rest && c < SL.down + SL.rest + SL.up ? 1 : 0;
      walker.position.set(wp.x, wp.y - 0.08 + Math.abs(Math.sin(t * 5)) * 0.07 * move + slide.cheer * Math.abs(Math.sin(t * 9)) * 0.3, wp.z);
      RUN.getTangentAt(clamp01(u - 0.055), wq); walker.rotation.set(0, Math.atan2(-wq.x, -wq.z), Math.sin(t * 5) * 0.07 * move);
    }
  }

  // ---------------------------------------------------------- animals
  const FOX = { x: 3.9, z: 11.2, ry: -0.95 };
  const fox = new THREE.Group(); fox.rotation.order = 'YXZ';
  {
    const o = '#dd6f2a', d = '#4a2c20', w = '#fff3e4', g = [blob(o, 0.24, 0.26, 0.5, 0, 0.55, 0), bit(w, 0.17, 0.2, 0.2, 0, 0.5, 0.36), spun(tube(o, 0.14, 0.18, 0.3, 0, 0, 0), 0.6, 0, 0).translate(0, 0.78, 0.42), bit(o, 0.23, 0.19, 0.22, 0, 0.98, 0.56), cone(w, 0.12, 0.34, 5, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 0.92, 0.82), gem(DARK, 0.05, 0, 0.93, 1.0), gem(DARK, 0.035, -0.11, 1.03, 0.73), gem(DARK, 0.035, 0.11, 1.03, 0.73)];
    for (const q of [-1, 1]) { g.push(cone(o, 0.1, 0.26, 4, q * 0.14, 1.22, 0.5), cone(d, 0.06, 0.14, 4, q * 0.14, 1.3, 0.51)); for (const z of [-0.3, 0.32]) g.push(box(d, 0.1, 0.4, 0.11, q * 0.13, 0.2, z)); }
    fox.add(part(...g));
  }
  const foxTail = part(spun(bit('#dd6f2a', 0.15, 0.15, 0.42, 0, 0, -0.36), 0.3, 0, 0), spun(bit('#fff3e4', 0.11, 0.11, 0.18, 0, 0, -0.76), 0.3, 0, 0));
  foxTail.position.set(0, 0.62, -0.42); fox.add(foxTail);
  fox.position.set(FOX.x, 0, FOX.z); fox.rotation.y = FOX.ry; group.add(fox);

  const HARE = { x: -5.6, z: 10.4, ry: 0.5 };
  const hare = part(blob('#a58a70', 0.25, 0.26, 0.36, 0, 0.3, 0), bit('#a58a70', 0.17, 0.17, 0.18, 0, 0.6, 0.3), bit('#f6efe6', 0.13, 0.1, 0.09, 0, 0.55, 0.42), gem('#d98a86', 0.035, 0, 0.58, 0.51), gem(DARK, 0.035, -0.12, 0.66, 0.4), gem(DARK, 0.035, 0.12, 0.66, 0.4), spun(bit('#a58a70', 0.055, 0.25, 0.04, 0, 0.22, 0), -0.2, 0, 0.14).translate(-0.07, 0.7, 0.24), spun(bit('#a58a70', 0.055, 0.25, 0.04, 0, 0.22, 0), -0.2, 0, -0.14).translate(0.07, 0.7, 0.24), bit('#ffffff', 0.11, 0.11, 0.1, 0, 0.32, -0.37), bit('#957a62', 0.09, 0.09, 0.2, -0.15, 0.08, 0.02), bit('#957a62', 0.09, 0.09, 0.2, 0.15, 0.08, 0.02), bit('#957a62', 0.06, 0.08, 0.09, -0.09, 0.08, 0.3), bit('#957a62', 0.06, 0.08, 0.09, 0.09, 0.08, 0.3));
  hare.scale.setScalar(1.15); hare.rotation.order = 'YXZ'; hare.position.set(HARE.x, 0, HARE.z); hare.rotation.y = HARE.ry; group.add(hare);

  const OWL = { x: 4.3, z: -4.5, y: 2.35 };
  solids.push(prep(new THREE.CylinderGeometry(0.24, 0.36, 2.3, 6), C('#6a5140')).translate(OWL.x, 1.12, OWL.z), spun(limb('#6a5140', 0.1, 1.2, 0, 0, 0, 0, 2.1), 0, 0.3, 0).translate(OWL.x + 0.1, 1.5, OWL.z), spun(limb('#6a5140', 0.08, 0.8, 0, 0, 0, 0, -2.2), 0, 0.2, 0).translate(OWL.x - 0.1, 1.1, OWL.z), bit(SNOW, 0.4, 0.09, 0.14, OWL.x + 0.72, 1.98, OWL.z - 0.2), bit(SNOW, 0.62, 0.28, 0.55, OWL.x, 0.02, OWL.z));
  const owl = new THREE.Group(); owl.position.set(OWL.x, OWL.y - 0.08, OWL.z); owl.rotation.y = 0.05;
  const owlBody = part(blob('#8a6844', 0.31, 0.42, 0.28, 0, 0.42, 0), bit('#e8d3ae', 0.21, 0.3, 0.14, 0, 0.38, 0.18), bit('#6f5136', 0.09, 0.32, 0.2, -0.29, 0.42, -0.02), bit('#6f5136', 0.09, 0.32, 0.2, 0.29, 0.42, -0.02), bit(GOLD, 0.09, 0.05, 0.1, -0.1, 0.03, 0.16), bit(GOLD, 0.09, 0.05, 0.1, 0.1, 0.03, 0.16));
  const owlHead = part(blob('#8a6844', 0.31, 0.27, 0.27, 0, 0.16, 0), ...[-1, 1].flatMap((q) => [prep(new THREE.CircleGeometry(0.135, 8), C('#f3e2c2')).translate(q * 0.13, 0.18, 0.27), prep(new THREE.CircleGeometry(0.085, 8), C('#ffc62e')).translate(q * 0.13, 0.18, 0.285), prep(new THREE.CircleGeometry(0.045, 6), C('#15131a')).translate(q * 0.13, 0.18, 0.3), cone('#6f5136', 0.07, 0.2, 4, q * 0.2, 0.42, 0.04)]), cone(GOLD, 0.05, 0.13, 4, 0, 0, 0).rotateX(Math.PI * 0.8).translate(0, 0.09, 0.3));
  owlHead.position.y = 0.74;
  owl.add(owlBody, owlHead); group.add(owl);

  const STAG = { x: 14.7, z: -5.3, ry: -0.75 }, DOE = { x: 12.9, z: -6.9, ry: -0.35 };
  const deerBody = (c) => { const g = [blob(c, 0.36, 0.4, 0.76, 0, 1.22, 0), bit('#cda57c', 0.26, 0.28, 0.34, 0, 1.1, 0.42), bit('#fff6ea', 0.14, 0.15, 0.12, 0, 1.34, -0.72)]; for (const q of [-1, 1]) for (const z of [-0.48, 0.48]) g.push(box('#6e4a30', 0.12, 0.92, 0.14, q * 0.2, 0.5, z), box(DARK, 0.14, 0.12, 0.17, q * 0.2, 0.06, z)); return g; };
  const deerHead = (c, antlers) => { // origin at the shoulder
    const g = [spun(tube(c, 0.14, 0.24, 0.85, 0, 0.36, 0), 0.62, 0, 0), bit(c, 0.18, 0.18, 0.28, 0, 0.78, 0.6), bit('#cda57c', 0.12, 0.11, 0.17, 0, 0.72, 0.85), gem(DARK, 0.055, 0, 0.75, 1.01), gem(DARK, 0.04, -0.15, 0.84, 0.7), gem(DARK, 0.04, 0.15, 0.84, 0.7)];
    for (const q of [-1, 1]) {
      g.push(spun(gem(c, 0.15, 0, 0, 0).scale(1, 0.45, 0.55), 0, 0, q * 0.35).translate(q * 0.28, 0.93, 0.5));
      if (antlers) { const rod = (len, x, y, z, rx, rz) => g.push(spun(box('#e6d2ae', 0.055, len, 0.055, 0, len / 2, 0), rx, 0, rz).translate(x, y, z)); rod(0.55, q * 0.09, 0.92, 0.5, -0.3, -q * 0.7); rod(0.5, q * 0.43, 1.32, 0.36, 0.05, -q * 0.05); rod(0.32, q * 0.27, 1.13, 0.43, 0.85, -q * 0.1); rod(0.3, q * 0.43, 1.45, 0.36, 0.75, -q * 0.6); }
    }
    return g;
  };
  const stag = new THREE.Group(); stag.add(part(...deerBody('#96673f')));
  const stagHead = part(...deerHead('#96673f', true)); stagHead.position.set(0, 1.38, 0.5); stag.add(stagHead);
  stag.position.set(STAG.x, 0, STAG.z); stag.rotation.y = STAG.ry;
  const doe = part(...deerBody('#a87a50'), ...bake(deerHead('#a87a50', false), new THREE.Object3D().translateY(1.36).translateZ(0.5)));
  doe.scale.setScalar(0.86); doe.position.set(DOE.x, 0, DOE.z); doe.rotation.y = DOE.ry;
  group.add(stag, doe);

  // Chopping block beside the log pile
  const CHOP = { x: 0.9, z: -1.7 };
  solids.push(prep(new THREE.CylinderGeometry(0.42, 0.46, 0.62, 8), C('#7a5436')).translate(CHOP.x, 0.31, CHOP.z), prep(new THREE.CircleGeometry(0.4, 8), C('#d9ab74')).rotateX(-Math.PI / 2).translate(CHOP.x, 0.63, CHOP.z), ...[[0.8, 0.3, 0.4], [-0.75, 0.45, 1.3], [0.65, -0.5, 2.2]].map(([x, z, a]) => prep(new THREE.CylinderGeometry(0.15, 0.15, 0.6, 5), C(LOG)).rotateZ(Math.PI / 2).rotateY(a).translate(CHOP.x + x, 0.13, CHOP.z + z)));
  const halves = new THREE.InstancedMesh(mergeGeometries([prep(new THREE.CylinderGeometry(0.2, 0.2, 0.62, 6, 1, false, 0, Math.PI), C(LOG)), prep(new THREE.PlaneGeometry(0.4, 0.62), C('#e0b57e')).rotateY(-Math.PI / 2)]), propMat, 2);
  halves.castShadow = true; halves.frustumCulled = false; group.add(halves);
  function placeHalves(open = 0, s = 1) {
    for (const i of [0, 1]) { const q = i ? -1 : 1; dummy.position.set(CHOP.x + q * open * 0.62, lerp(0.94, 0.24, open * open) + Math.sin(open * Math.PI) * 0.35, CHOP.z); dummy.rotation.set(0, i ? Math.PI : 0, (i ? 1 : -1) * open * 1.5 * q); dummy.scale.setScalar(Math.max(s, TINY)); dummy.updateMatrix(); halves.setMatrixAt(i, dummy.matrix); }
    halves.instanceMatrix.needsUpdate = true;
  }
  placeHalves();
  const axe = part(box('#c08a50', 0.07, 1.15, 0.07, 0, 0.55, 0), box('#8d99aa', 0.09, 0.26, 0.42, 0, 1.05, 0.14), box('#dfe7ef', 0.05, 0.3, 0.08, 0, 1.05, 0.38));
  const AXE = { x: CHOP.x, y: 0.55, z: CHOP.z - 0.9, rx: -0.45 };
  axe.position.set(AXE.x, 0.05, AXE.z + 0.36); axe.rotation.x = AXE.rx; group.add(axe);

  // ---------------------------------------------------------- merge what never moves
  group.add(mesh(mergeGeometries(solids), propMat, true, true), mesh(mergeGeometries(trims), propMat, false, true), mesh(mergeGeometries(wood), woodMat, true, true), new THREE.Mesh(mergeGeometries(glows), winMat));
  const ice = mesh(mergeGeometries(ices), iceMat, false, true);
  group.add(ice);

  // Fades are kept in vertex alpha: that way they are even to the eye, with no hard rim
  function glowMesh(pos, col, order) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide, forceSinglePass: true }));
    m.visible = false; m.renderOrder = order; group.add(m);
    return m;
  }
  const lampPools = (() => {
    const pos = [], col = [], n = 13;
    for (const [x, z, rx, rz, ry, c, a] of pools) for (let i = 0; i < n; i++) {
      const p = (k, r) => { const u = Math.cos((k / n) * TAU) * rx * r, v = Math.sin((k / n) * TAU) * rz * r; return [x + u * Math.cos(ry) + v * Math.sin(ry), 0.1, z - u * Math.sin(ry) + v * Math.cos(ry)]; };
      const A = p(i, 0.45), B = p(i + 1, 0.45), D = p(i, 1), E = p(i + 1, 1), mid = a * 0.42;
      pos.push(x, 0.1, z, ...B, ...A, ...A, ...B, ...E, ...A, ...E, ...D);
      for (const k of [a, mid, mid, mid, mid, 0, mid, 0, 0]) col.push(c.r, c.g, c.b, k);
    }
    return glowMesh(pos, col, 1);
  })();
  const haloMat = new THREE.PointsMaterial({ map: dot, color: '#ffae4a', size: 2.3, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const haloPts = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(halos.flat(), 3)), haloMat);
  haloPts.visible = false; group.add(haloPts);

  // ---------------------------------------------------------- aurora: curtains that drift, folded over each other
  const AUR = { cols: 34, rows: [[0, 0], [0.07, 0.22], [0.17, 0.75], [0.3, 0.8], [0.52, 0.42], [0.78, 0.14], [1, 0]] };
  const CURTAINS = [ // from, to (radians), radius, foot, height, strength, foot colour, crown colour
    [3.55, 6.05, 330, 28, 62, 1.0, '#4dffb0', '#3f7dff'], [4.1, 5.75, 300, 44, 70, 0.55, '#35e8d0', '#9a5cff'], [5.7, 8.3, 340, 28, 74, 0.62, '#4dffb0', '#8a5cff'], [1.4, 4.0, 335, 30, 70, 0.95, '#45f0c0', '#5f6dff'],
  ];
  const aurora = (() => {
    const pos = [], col = [], idx = [], R = AUR.rows.length;
    CURTAINS.forEach(([a0, a1, r0, y0, hgt, , lo, hi], c) => {
      const base = pos.length / 3, A = C(lo), B = C(hi);
      for (let i = 0; i <= AUR.cols; i++) {
        const f = i / AUR.cols, a = lerp(a0, a1, f), r = r0 + Math.sin(f * 11 + c * 2) * 16;
        for (const [k] of AUR.rows) { pos.push(Math.cos(a) * r, y0 + Math.sin(f * 6 + c * 1.9) * 9 + k * hgt, Math.sin(a) * r); const q = A.clone().lerp(B, smoothstep(0.25, 0.85, k)); col.push(q.r, q.g, q.b, 0); }
      }
      for (let i = 0; i < AUR.cols; i++) for (let j = 0; j < R - 1; j++) { const p = base + i * R + j; idx.push(p, p + R, p + 1, p + 1, p + R, p + R + 1); }
    });
    const m = glowMesh(pos, col, -1);
    m.geometry.setIndex(idx); m.frustumCulled = false;
    return m;
  })();
  const auroraY = aurora.geometry.attributes.position.array.slice();
  let auroraBoost = 0;
  function waveAurora(t) {
    const p = aurora.geometry.attributes.position, q = aurora.geometry.attributes.color, R = AUR.rows.length;
    let v = 0;
    CURTAINS.forEach(([, , , , , str], c) => {
      for (let i = 0; i <= AUR.cols; i++) {
        const f = i / AUR.cols, ends = smoothstep(0, 0.32, f) * (1 - smoothstep(0.68, 1, f));
        const rays = 0.35 + 0.65 * vnoise(i * 0.8 + t * 0.22 + c * 30, c * 9 + t * 0.05), breath = 0.8 + 0.2 * Math.sin(t * 0.25 + f * 5 + c * 2);
        const sway = Math.sin(t * 0.32 + f * 8 + c) * 6 + Math.sin(t * 0.17 - f * 15) * 3;
        for (let j = 0; j < R; j++, v++) { p.array[v * 3 + 1] = auroraY[v * 3 + 1] + sway + AUR.rows[j][0] * 24 * (rays - 0.7); q.array[v * 4 + 3] = Math.min(1, AUR.rows[j][1] * str * ends * rays * breath * (1 + auroraBoost)); }
      }
    });
    p.needsUpdate = q.needsUpdate = true;
  }

  // ---------------------------------------------------------- falling snow (points that wrap round)
  const FLAKES = 280, flakes = new Float32Array(FLAKES * 3);
  for (let i = 0; i < FLAKES; i++) { flakes[i * 3] = rand() * 44 - 22; flakes[i * 3 + 1] = rand() * 17; flakes[i * 3 + 2] = rand() * 44 - 22; }
  const flakeGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(flakes, 3));
  const snowfall = new THREE.Points(flakeGeo, new THREE.PointsMaterial({ map: dot, color: '#ffffff', size: 0.27, transparent: true, depthWrite: false, fog: false }));
  snowfall.frustumCulled = false; snowfall.renderOrder = 2; group.add(snowfall);

  // ---------------------------------------------------------- effects
  const fx = makeParticles(group, 260);
  const WHITE = ['#ffffff', '#eaf4ff', '#cfe2f6'], GLINT = ['#ffffff', '#bfeefc', '#8fd6f0'], EMBER = ['#ffd23c', '#ff8a24', '#ff5a1e'];
  const puff = (x, y, z, n = 14, big = 1) => fx.emit(n, x, y, z, { color: WHITE, speed: 1.5 * big, up: 2.8 * big, size: 0.11 * big, life: 0.8, g: 5, drag: 0.6, jitter: 0.5 });
  const sparkle = (x, y, z, n = 16, speed = 2.2) => fx.emit(n, x, y, z, { color: GLINT, speed, size: 0.08, life: 0.9, g: 1.5, drag: 0.6, sphere: true });
  const smoke = (n = 1, up = 1.2, size = 0.3) => fx.emit(n, smokeAt.x, smokeAt.y, smokeAt.z, { color: ctx.preset() === 'night' ? ['#5f6c98', '#6d79a4', '#7d89b2'] : ['#dfe3ec', '#c9cfdc', '#f0f2f7'], speed: 0.25, up, size, life: 3.2, g: -0.25, drag: 0.4, jitter: 0.25 });
  let windowBoost = 0, lampBoost = 0, fireBoost = 0, fallBoost = 0, smokeIn = 0, glintIn = 0, emberIn = 0;

  const ease = (k, a = 0.12, b = 0.85) => smoothstep(0, a, k) * (1 - smoothstep(b, 1, k));

  function waveSnowman() {
    if (sched.has('snowman')) return;
    audio.play('brr', snowman.position);
    const d = faceCamera(camera, SM.x, SM.z) - SM.ry, turn = Math.atan2(Math.sin(d), Math.cos(d));
    sched.play('snowman', 3.8, (k, t) => {
      const e = ease(k), s = hold(k, 0.12, 0.82);
      snowman.rotation.y = SM.ry + turn * e; snowman.position.x = SM.x + Math.sin(t * 34) * 0.03 * e;
      head.rotation.z = Math.sin(t * 6) * 0.12 * e;
      arms[1].rotation.z = ARM_REST[1] + (0.55 + Math.sin(t * 12) * 0.45) * e;
      const tip = Math.abs(Math.sin(t * 2.4)) * e;
      hat.rotation.z = -0.12 + 0.5 * tip; hat.position.y = HAT_Y + 0.2 * tip;
      brr.visible = true; brr.scale.set(Math.max(3.2 * s, TINY), Math.max(1.6 * s, TINY), 1);
    }, () => { snowman.rotation.y = SM.ry; snowman.position.x = SM.x; head.rotation.z = 0; arms[1].rotation.z = ARM_REST[1]; hat.rotation.z = -0.12; hat.position.y = HAT_Y; brr.visible = false; });
  }

  function throwSnowball() {
    if (sched.has('pile')) return;
    audio.play('wn_throw', pile.position);
    puff(PILE.x, 1.3, PILE.z, 8, 0.8);
    const from = V3(PILE.x, 1.4, PILE.z), to = V3(SM.x - 0.35, 2.2, SM.z + 0.55);
    let hit = false;
    sched.play('pile', 1.9, (k) => {
      const f = k / 0.36;
      if (f < 1) { ball.visible = true; ball.position.lerpVectors(from, to, f); ball.position.y += Math.sin(f * Math.PI) * 1.9; ball.rotation.x = f * 9; }
      else if (!hit) { hit = true; ball.visible = false; audio.play('thump', to, 0.9); puff(to.x, to.y, to.z, 24, 1.3); }
      pile.scale.y = 1 - 0.22 * Math.sin(clamp01(k / 0.25) * Math.PI);
      if (hit && !sched.has('snowman')) { const q = (k - 0.36) / 0.64; snowman.rotation.z = -Math.sin(q * TAU * 2.5) * 0.09 * (1 - q); head.rotation.x = Math.sin(q * TAU * 2) * 0.14 * (1 - q); }
    }, () => { ball.visible = false; pile.scale.y = 1; snowman.rotation.z = 0; head.rotation.x = 0; });
  }

  function shakeTree(i) {
    const m = trees[i], [x, z, h] = TREES[i];
    if (sched.has('tree' + i)) return;
    audio.play('wn_shed', m.position, 0.9, 1.15 - i * 0.06);
    let n = 0;
    sched.play('tree' + i, 2.2, (k, t) => {
      const q = (1 - k) ** 2;
      m.rotation.x = Math.cos(t * 21) * 0.055 * q * smoothstep(0, 0.05, k); m.rotation.z = Math.sin(t * 18) * 0.055 * q;
      const s = 1 + 0.05 * Math.sin(k * Math.PI) * Math.sin(t * 14) * q; m.scale.set(h * s, h / s, h * s);
      while (n < 9 && t > n * 0.08) { const f = 0.85 - n * 0.075, r = h * 0.3 * (1 - f); fx.emit(6, x, m.position.y + h * f, z, { color: WHITE, speed: 0.6 + r, up: 0.6, size: 0.15, life: 1.4, g: 4, drag: 0.5, jitter: r * 1.6 }); n++; }
    }, () => { m.rotation.x = m.rotation.z = 0; m.scale.setScalar(h); });
  }

  function rattleRock(i) {
    const r = rocks[i];
    if (sched.has('rock' + i)) return;
    audio.play('crunch', r.o.position, 0.8, 0.8 + i * 0.08);
    puff(r.x, r.y + r.s * 0.8, r.z, 14, 1.1);
    sched.play('rock' + i, 0.9, (k, t) => { r.o.position.y = r.y + Math.sin(k * Math.PI) * 0.28; r.o.rotation.z = Math.sin(t * 30) * 0.08 * (1 - k); placeRocks(); }, () => { r.o.position.y = r.y; r.o.rotation.z = 0; placeRocks(); });
  }

  const fish = new THREE.Mesh((() => { const s = sink(), k = C('#2f78a8'); s.tri([0, 0, 0.55], [0.2, 0, 0.1], [-0.2, 0, 0.1], k); s.tri([-0.2, 0, 0.1], [0.2, 0, 0.1], [0, 0, -0.4], k); s.tri([0, 0, -0.3], [0.2, 0, -0.68], [-0.2, 0, -0.68], k); return s.done(); })(), iceMat);
  fish.visible = false; group.add(fish);
  function tapLake(p) {
    audio.play('iceCrack', p); sparkle(p.x, LAKE.y + 0.1, p.z, 18);
    fx.emit(14, p.x, LAKE.y + 0.08, p.z, { color: ['#ffffff', '#dff4fb'], speed: 3.4, size: 0.07, life: 0.6, g: 0.4, flat: true, jitter: 0.3 });
    const cx = lerp(p.x, LAKE.x + 0.6, 0.5), cz = lerp(p.z, LAKE.z, 0.5), a0 = rand() * TAU; // a fish comes to look, under the ice
    sched.play('lake', 3.2, (k) => { const a = a0 + k * 5; fish.visible = true; fish.position.set(cx + Math.cos(a) * 1.5, LAKE.y + 0.018, cz + Math.sin(a) * 1.1); fish.rotation.y = Math.atan2(-Math.sin(a) * 1.5, Math.cos(a) * 1.1) + Math.sin(k * 60) * 0.2; fish.scale.setScalar(Math.max(1.25 * ease(k, 0.15, 0.8), TINY)); }, () => { fish.visible = false; });
  }

  function openCabin() {
    if (sched.has('cabin')) return;
    audio.play('wn_cuckoo', chalet.position);
    let n = 0;
    sched.play('cabin', 4, (k, t) => {
      const e = ease(k, 0.08, 0.9), beat = clamp01(1 - Math.abs(((t - 0.4) % 0.95) / 0.95 - 0.4) * 2.4) * (t > 0.4 && t < 3.25 ? 1 : 0);
      cuckooDoor.rotation.y = -2.2 * e;
      cuckoo.visible = beat > 0.02 || (t > 0.4 && t < 3.25); cuckoo.position.set(0, RIDGE - 1.14, CH.D / 2 + 0.1 + beat * 0.65); cuckoo.rotation.x = Math.sin(beat * Math.PI) * 0.25;
      windowBoost = 0.4 * e;
      while (n < 12 && t > 0.3 + n * 0.22) { n++; smoke(3, 2.4, 0.34); }
    }, () => { cuckooDoor.rotation.y = 0; cuckoo.visible = false; windowBoost = 0; });
  }

  function dropIcicle() {
    let i = Math.floor(Math.random() * ICE_N);
    for (let q = 0; q < ICE_N && icicles[i].busy; q++) i = (i + 1) % ICE_N;
    const c = icicles[i];
    if (c.busy) return;
    c.busy = true;
    audio.play('chime', chalet.position, 0.7, 1.4);
    let hit = false;
    sched.play('icicle' + i, 2.8, (k, t) => {
      const f = t / 0.62, fall = eaveY - c.len;
      if (f < 1) { c.y = -f * f * fall; c.tilt = f * 0.3; } else {
        if (!hit) { hit = true; wp.set(eaveX, 0.2, c.z).applyMatrix4(chalet.matrix); audio.play('plip', wp, 0.6, 1.5); sparkle(wp.x, wp.y, wp.z, 16); puff(wp.x, wp.y, wp.z, 8, 0.7); }
        c.y = 0; c.tilt = 0; c.s = pop(clamp01((t - 1.5) / 1.2));
      }
      placeIcicles();
    }, () => { c.y = 0; c.tilt = 0; c.s = 1; c.busy = false; placeIcicles(); });
  }

  function creakFence() {
    if (sched.has('fence')) return;
    audio.play('creak', fence.position, 0.7); audio.play('wn_robin', fence.position);
    for (let i = 0; i < 4; i++) puff(FENCE.x + (i + 0.5) * FENCE.gap, 1.1, FENCE.z, 5, 0.7);
    sched.play('fence', 3.2, (k, t) => {
      fence.rotation.z = Math.sin(t * 20) * 0.02 * (1 - clamp01(t / 0.9)); fence.rotation.x = Math.sin(t * 17) * 0.05 * (1 - clamp01(t / 0.9));
      const f = smoothstep(0.04, 0.96, k), a = f * TAU, up = Math.sin(f * Math.PI); // the robin flies a loop and lands where it was
      robin.position.set(ROBIN[0] + Math.sin(a) * 2.1, ROBIN[1] + up * 2.4, ROBIN[2] + (1 - Math.cos(a)) * 1.2);
      robin.rotation.y = 0.5 + a; robin.rotation.z = Math.sin(t * 40) * 0.35 * clamp01(up * 4);
    }, () => { fence.rotation.set(0, FENCE.ry, 0); robin.position.set(...ROBIN); robin.rotation.set(0, 0.5, 0); });
  }

  function spinSkater() {
    if (sched.has('skater')) return;
    audio.play('wn_skate', skater.position);
    sched.play('skater', 3, (k) => {
      skate.spin = TAU * 5 * smoothstep(0.05, 0.95, k); skate.hop = Math.sin(clamp01((k - 0.3) / 0.35) * Math.PI) * 1.25;
      if (Math.random() < 0.6) fx.emit(1, skater.position.x, skater.position.y + 0.1, skater.position.z, { color: GLINT, speed: 1.6, up: 1.4, size: 0.08, life: 0.7, g: 3 });
    }, () => { skate.spin = 0; skate.hop = 0; });
  }

  function cheerSledge() {
    if (sched.has('sledge')) return;
    audio.play('wn_whee', sledge.position);
    puff(sledge.position.x, sledge.position.y + 0.2, sledge.position.z, 18, 1.1);
    sched.play('sledge', 3.2, (k) => { slide.cheer = ease(k); slide.boost = ease(k); if (Math.random() < 0.5) puff(sledge.position.x, sledge.position.y + 0.1, sledge.position.z, 2, 0.8); }, () => { slide.cheer = slide.boost = 0; });
  }

  function ringLift() {
    if (sched.has('lift')) return;
    audio.play('wn_lift', null);
    sched.play('lift', 4, (k) => { lift.boost = ease(k); lift.swing = ease(k, 0.2, 0.5); }, () => { lift.boost = lift.swing = 0; });
  }

  function pounce() { // foxes hunt by diving head first into the snow
    if (sched.has('fox')) return;
    audio.play('wn_fox', fox.position);
    let dived = false, out = false;
    const fwd = V3(Math.sin(FOX.ry), 0, Math.cos(FOX.ry));
    sched.play('fox', 3.8, (k, t) => {
      const go = smoothstep(0.1, 0.32, k), back = smoothstep(0.72, 0.92, k), d = 1.5 * go * (1 - back);
      const y = Math.sin(clamp01((k - 0.1) / 0.22) * Math.PI) * 1.7 + Math.sin(clamp01((k - 0.72) / 0.2) * Math.PI) * 0.7, sunk = smoothstep(0.24, 0.34, k) * (1 - smoothstep(0.7, 0.8, k));
      fox.position.set(FOX.x + fwd.x * d, y - 0.12 * Math.sin(clamp01(k / 0.1) * Math.PI) + sunk * 0.22, FOX.z + fwd.z * d);
      fox.rotation.x = (-0.5 * Math.sin(clamp01((k - 0.1) / 0.12) * Math.PI) + 1.75 * sunk);
      foxTail.rotation.y = Math.sin(t * 16) * 0.5 * sunk; foxTail.rotation.x = -0.5 * sunk;
      if (!dived && k > 0.31) { dived = true; audio.play('crunch', fox.position); puff(fox.position.x + fwd.x * 0.6, 0.15, fox.position.z + fwd.z * 0.6, 26, 1.4); }
      if (!out && k > 0.72) { out = true; puff(fox.position.x + fwd.x * 0.6, 0.15, fox.position.z + fwd.z * 0.6, 14, 1); }
    }, () => { fox.position.set(FOX.x, 0, FOX.z); fox.rotation.set(0, FOX.ry, 0); foxTail.rotation.set(0, 0, 0); });
  }

  function hopHare() {
    if (sched.has('hare')) return;
    audio.play('wn_hop', hare.position);
    let last = 0;
    sched.play('hare', 3.2, (k) => { // six hops round a little ring, back to its own spot
      const f = k * 6, n = Math.floor(f), q = f - n, a = (k * TAU), r = 1.15;
      hare.position.set(HARE.x + Math.sin(a) * r, Math.sin(q * Math.PI) * 0.6, HARE.z + (1 - Math.cos(a)) * r * -0.9);
      hare.rotation.set(-Math.cos(q * Math.PI) * 0.35 * ease(k, 0.05, 0.95), HARE.ry + smoothstep(0, 1, k) * TAU, 0);
      if (n > last && n < 6) { last = n; puff(hare.position.x, 0.05, hare.position.z, 5, 0.7); }
    }, () => { hare.position.set(HARE.x, 0, HARE.z); hare.rotation.set(0, HARE.ry, 0); });
  }

  function hoot() {
    if (sched.has('owl')) return;
    audio.play('wn_owl', owl.position);
    sched.play('owl', 3, (k, t) => { owlHead.rotation.y = TAU * smoothstep(0.1, 0.55, k); const p = Math.abs(Math.sin(t * 5)) * ease(k); owlBody.scale.set(1 + 0.12 * p, 1 + 0.05 * p, 1 + 0.12 * p); owlHead.position.y = 0.74 + 0.05 * p; }, () => { owlHead.rotation.y = 0; owlBody.scale.setScalar(1); owlHead.position.y = 0.74; });
  }

  let graze = 1;
  function startleDeer() {
    if (sched.has('deer')) return;
    audio.play('wn_deer', stag.position);
    puff(STAG.x, 0.1, STAG.z, 10); puff(DOE.x, 0.1, DOE.z, 8);
    sched.play('deer', 2.6, (k) => {
      graze = 1 - ease(k, 0.08, 0.8);
      const hop = (o, p, f) => { const q = clamp01(f), y = Math.abs(Math.sin(q * TAU)) * 0.95 * (1 - q * 0.3); o.position.y = y; o.rotation.x = -Math.sin(q * TAU * 2) * 0.16 * (1 - q); };
      hop(stag, STAG, k / 0.75); hop(doe, DOE, (k - 0.12) / 0.7);
    }, () => { graze = 1; stag.position.y = doe.position.y = 0; stag.rotation.x = doe.rotation.x = 0; });
  }

  function ringFalls() {
    if (sched.has('falls')) return;
    audio.play('wn_falls', falls.position);
    let n = 0;
    sched.play('falls', 3, (k, t) => { fallBoost = 0.7 * ease(k, 0.15, 0.4); while (n < 16 && t > n * 0.13) { n++; const y = 4.8 - (n / 16) * 4.6; sparkle(FALL.x + (rand() - 0.5) * 2.6, y, FALL.z + 2.2 + (4.8 - y) * 0.25, 5, 1.4); } }, () => { fallBoost = 0; });
  }

  function playBridge() { // the planks ripple like a xylophone
    if (sched.has('bridge')) return;
    audio.play('wn_bridge', planks.position.set(0, 0, 0) && V3(BRIDGE.x, 1, BRIDGE.z));
    sched.play('bridge', 2.2, (k, t) => placePlanks((i) => Math.sin(clamp01((t - i * 0.11) / 0.45) * Math.PI) * 0.42), () => placePlanks());
    fx.emit(20, BRIDGE.x, 1.2, BRIDGE.z, { color: WHITE, speed: 0.8, up: 2, size: 0.1, life: 0.9, g: 5, jitter: 2.4, flat: true });
  }

  function flareLanterns(i) {
    const [x, z, q] = LANTERNS[i];
    audio.play('wn_lantern', { x, y: LAN_H, z });
    fx.emit(12, x + q * 0.46, LAN_H, z, { color: ['#ffe27a', '#ffc43c', '#fff3c4'], speed: 1.4, size: 0.07, life: 1, g: 0.6, sphere: true });
    sched.play('lanterns', 2.6, (k, t) => { lampBoost = ease(k, 0.1, 0.45) * (0.85 + 0.15 * Math.sin(t * 14)); }, () => { lampBoost = 0; });
  }

  function stokeFire() {
    if (sched.has('fire')) return;
    audio.play('wn_fire', flames.position);
    fx.emit(34, FIRE.x, 0.8, FIRE.z, { color: EMBER, speed: 1, up: 4.6, size: 0.08, life: 1.6, g: 0.6, drag: 0.7, jitter: 0.5 });
    sched.play('fire', 2.8, (k) => { fireBoost = ease(k, 0.12, 0.4); }, () => { fireBoost = 0; });
  }

  function chop() {
    if (sched.has('chop')) return;
    let hit = false;
    audio.play('wn_chop', V3(CHOP.x, 0.8, CHOP.z));
    sched.play('chop', 3.2, (k) => {
      const lift = smoothstep(0, 0.16, k) * (1 - smoothstep(0.85, 1, k)), swing = smoothstep(0.2, 0.27, k), rest = smoothstep(0.42, 0.85, k);
      axe.position.y = lerp(0.05, AXE.y, lift); axe.rotation.x = lerp(AXE.rx, lerp(lerp(-1.1, 1.12, swing), AXE.rx, rest), lift);
      if (!hit && k > 0.265) { hit = true; fx.emit(14, CHOP.x, 1.0, CHOP.z, { color: ['#e0b57e', '#c08a50', '#f0d0a0'], speed: 2, up: 2.6, size: 0.07, life: 0.8, g: 7 }); }
      const back = smoothstep(0.78, 0.8, k);
      placeHalves(back ? 0 : smoothstep(0.265, 0.42, k), k < 0.74 ? 1 : back ? pop((k - 0.8) / 0.2) : 1 - smoothstep(0.74, 0.78, k));
    }, () => { axe.position.y = 0.05; axe.rotation.x = AXE.rx; placeHalves(); });
  }

  function avalanche(i) { // a yodel, its echo, and a little snow slide
    if (sched.has('peak')) return;
    const p = peaks[i], d = Math.hypot(p.x, p.z), ux = -p.x / d, uz = -p.z / d;
    audio.play('wn_yodel', null);
    let n = 0;
    sched.play('peak', 3.6, (k) => {
      while (n < 26 && k > n / 34) { const f = n / 26, y = p.h * (0.86 - f * 0.5), r = p.R * (0.16 + f * 0.62); n++; fx.emit(4, p.x + ux * r, y, p.z + uz * r, { color: WHITE, speed: 3 + f * 5, up: 3, size: 1.3 + f * 1.1, life: 1.5, g: 9, drag: 0.4, jitter: 5 + f * 9 }); }
    });
  }

  function stirAurora() {
    if (sched.has('aurora')) return;
    audio.play('wn_aurora', null);
    sched.play('aurora', 5, (k) => { auroraBoost = 1.1 * ease(k, 0.25, 0.5); }, () => { auroraBoost = 0; });
  }

  // ---------------------------------------------------------- taps: invisible proxies, cheap to test and easy to hit
  const items = [], proxies = [];
  function target(name, act, parent, geom, { small = false, x = 0, y = 0, z = 0, ry = 0 } = {}) {
    const m = new THREE.Mesh(geom, proxyMat);
    m.visible = false; // the raycaster still sees it
    m.position.set(x, y, z); m.rotation.y = ry;
    parent.add(m);
    m.userData.item = { name, act, small, obj: m };
    items.push(m.userData.item); proxies.push(m);
  }
  const B = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  target('snowman', waveSnowman, snowman, B(2.0, 4.3, 1.8), { small: true, y: 2.1 });
  target('snowball', throwSnowball, group, B(1.8, 1.6, 1.7), { small: true, x: PILE.x, y: 0.8, z: PILE.z });
  target('cabin', openCabin, chalet, B(CH.W + 0.4, EAVE, CH.D + 0.6), { y: EAVE / 2 });
  target('cabin', openCabin, chalet, new THREE.CylinderGeometry(0.2, (CH.W / 2 + CH.over) * Math.SQRT2, CH.rise + 1.3, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 0.82), { y: EAVE + CH.rise / 2 });
  target('cabin', openCabin, chalet, B(1.3, 3, 1.3), { x: 2.35, y: RIDGE, z: -1 });
  target('icicle', dropIcicle, chalet, B(0.7, 1.4, CH.D + 2), { small: true, x: eaveX, y: eaveY - 0.6 });
  target('wn_logs', chop, group, B(1.4, 1.9, 1.7), { small: true, x: CHOP.x, y: 0.9, z: CHOP.z - 0.2 });
  target('wn_logs', chop, chalet, B(1.0, 1.7, 3.4), { x: CH.W / 2 + 0.5, y: 0.8, z: -1.2 });
  target('fence', creakFence, fence, B((FENCE.n - 1) * FENCE.gap + 0.4, 1.8, 0.5), { small: true, x: (FENCE.n - 1) * FENCE.gap / 2, y: 0.8 });
  trees.forEach((m, i) => target('tree' + i, () => shakeTree(i), group, new THREE.ConeGeometry(TREES[i][2] * 0.34, TREES[i][2], 7), { x: TREES[i][0], y: TREES[i][2] / 2 + m.position.y, z: TREES[i][1] }));
  rocks.forEach((r, i) => target('rock' + i, () => rattleRock(i), group, new THREE.IcosahedronGeometry(r.s * 1.1, 1), { small: true, x: r.x, y: r.y, z: r.z }));
  target('wn_skater', spinSkater, skater, B(1.4, 2.0, 1.0), { small: true, y: 1.0 });
  target('wn_sledge', cheerSledge, sledge, B(1.1, 2.0, 1.7), { small: true, y: 0.8 });
  target('wn_sledge', cheerSledge, walker, B(1.0, 2.1, 1.0), { small: true, y: 1 });
  target('wn_fox', pounce, fox, B(0.8, 1.5, 2.0), { small: true, y: 0.7 });
  target('wn_rabbit', hopHare, hare, B(0.8, 1.2, 1.1), { small: true, y: 0.55 });
  target('wn_owl', hoot, owl, B(0.95, 1.4, 0.8), { small: true, y: 0.6 });
  target('wn_deer', startleDeer, stag, B(0.9, 2.7, 2.2), { small: true, y: 1.35, z: 0.2 });
  target('wn_deer', startleDeer, doe, B(0.9, 2.5, 2.2), { small: true, y: 1.25, z: 0.2 });
  target('wn_falls', ringFalls, group, B(3.6, 5.2, 2.6), { x: FALL.x, y: 2.5, z: FALL.z + 1.2 });
  target('wn_bridge', playBridge, group, B(BRIDGE.len + 0.3, 1.9, 1.8), { small: true, x: BRIDGE.x, y: 0.9, z: BRIDGE.z });
  LANTERNS.forEach(([x, z, q], i) => { target('wn_lantern', () => flareLanterns(i), group, B(0.7, 1.0, 0.6), { small: true, x: x + q * 0.4, y: LAN_H, z }); target('wn_lantern', () => flareLanterns(i), group, B(0.3, 2.5, 0.3), { x, y: 1.25, z }); });
  target('wn_fire', stokeFire, group, B(1.8, 1.4, 1.8), { small: true, x: FIRE.x, y: 0.6, z: FIRE.z });
  { // the gondola line, one box between each pair of pylons
    LIFT.tops.slice(1).forEach((p, i) => { const a = LIFT.tops[i], g = B(5.6, 5, a.distanceTo(p)); g.lookAt(p.clone().sub(a)); target('wn_lift', ringLift, group, g, { x: (a.x + p.x) / 2, y: (a.y + p.y) / 2 - 1.2, z: (a.z + p.z) / 2 }); });
  }
  peaks.forEach((p, i) => target('wn_peak', () => avalanche(i), group, new THREE.ConeGeometry(p.R * 0.9, p.h, 8), { x: p.x, y: p.h / 2, z: p.z }));
  const lakeProxy = (() => { const s = new THREE.Shape(lakeShape.map(([x, z]) => new THREE.Vector2(x, -z))); return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2); })();
  target('lake', tapLake, group, lakeProxy, { y: LAKE.y + 0.05 });

  const ray = new THREE.Raycaster();
  let auroraUp = false;
  function tap(px, py) {
    const w = window.innerWidth, h = window.innerHeight;
    camera.updateMatrixWorld(); group.updateMatrixWorld();
    ray.setFromCamera({ x: (px / w) * 2 - 1, y: 1 - (py / h) * 2 }, camera);
    const hit = ray.intersectObjects(proxies, false)[0], land = ray.intersectObject(ground, false)[0];
    let item = hit && hit.object.userData.item;
    if (land && hit && land.distance < hit.distance) item = null;
    if (!item || !item.small) { // forgive a near miss on anything small, more so on open snow than on a big building
      let best = !item || item.name === 'lake' ? 44 : 20;
      const wall = Math.min(hit ? hit.distance : 1e9, land ? land.distance : 1e9);
      for (const it of items) {
        if (!it.small || (it.obj.parent === walker && !walker.visible)) continue;
        it.obj.getWorldPosition(wp);
        if (wall < wp.distanceTo(camera.position) - 2.5) continue; // hidden behind something
        wp.project(camera);
        if (wp.z >= 1) continue;
        const d = Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py);
        if (d < best) { best = d; item = it; }
      }
    }
    if ((!item || item.name === 'wn_peak') && !land && sunDisc.visible) {
      sunDisc.getWorldPosition(wp).project(camera);
      if (wp.z < 1 && Math.hypot((wp.x + 1) / 2 * w - px, (1 - wp.y) / 2 * h - py) < (item ? 30 : 60)) { ctx.touched(); cycleTime(); return 'sun'; }
    }
    if (item) { ctx.touched(); item.act(hit && hit.point); return item.name; }
    if (land && land.distance < 170) {
      ctx.touched(); puff(land.point.x, land.point.y + 0.1, land.point.z, 16, 1.1); audio.play('crunch', land.point, 0.6, 1 + Math.random() * 0.2);
      return 'snow';
    }
    if (!land && auroraUp) { ctx.touched(); stirAurora(); return 'wn_aurora'; }
    return '';
  }

  // ---------------------------------------------------------- sounds
  const N = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const glass = (s, at, n, vol, dur) => [[1, 1], [2.76, 0.4], [5.4, 0.16]].forEach(([m, v]) => N(n) * m < 13000 && s.tone({ at, dur: dur / Math.sqrt(m), f: N(n) * m, vol: vol * v, attack: 0.002 }));
  const SOUNDS = {
    wn_wind: [12, 0.13, 0, (s) => {
      s.noise({ dur: 12, type: 'lowpass', f: [[0, 260], [3, 520], [7, 300], [12, 260]], q: 0.7, vol: 1, env: [[0, 0.7], [3, 1], [7, 0.6], [12, 0.7]] });
      s.noise({ dur: 12, type: 'bandpass', f: [[0, 600], [4, 1150], [8, 700], [12, 600]], q: 0.9, vol: 0.28, env: [[0, 0.4], [4, 0.8], [12, 0.4]] });
    }],
    wn_music: [25, 0.1, 0, (s) => { // slow glassy notes in the night; quiet at both ends of the loop
      [[62, 0], [69, 1.2], [74, 2.4], [78, 3.6], [76, 5.2], [69, 6.6], [59, 8], [66, 9.2], [74, 10.4], [73, 11.8], [55, 13.4], [62, 14.6], [71, 15.8], [74, 17], [57, 18.6], [64, 19.8], [73, 21]].forEach(([n, at]) => { glass(s, 1 + at, n, 0.5, 2.6); s.tone({ at: 1 + at, dur: 2.4, type: 'triangle', f: N(n - 12), vol: 0.14, attack: 0.3 }); });
    }],
    crunch: [0.35, 0.55, 0.14, (s) => { s.noise({ dur: 0.18, type: 'highpass', f: 2600, q: 1.2, vol: 0.9 }); s.noise({ dur: 0.14, type: 'lowpass', f: 700, vol: 0.6 }); }],
    thump: [0.4, 0.6, 0.1, (s) => { s.tone({ dur: 0.22, f: [[0, 150], [0.18, 60]], vol: 0.9 }); s.noise({ dur: 0.25, type: 'lowpass', f: 1400, vol: 0.6 }); }],
    brr: [1.1, 0.5, 0.05, (s) => { s.tone({ dur: 1.0, type: 'triangle', f: [[0, 240], [0.5, 270], [1.0, 200]], vol: 0.55, vib: [13, 18] }); s.tone({ at: 0.1, dur: 0.7, f: 330, vol: 0.2, vib: [12, 12] }); s.noise({ at: 0, dur: 0.9, f: 2400, q: 2, vol: 0.12, flutter: [13, 0.8] }); }],
    iceCrack: [0.8, 0.6, 0.12, (s) => { s.tone({ dur: 0.3, f: [[0, 2400], [0.25, 420]], vol: 0.5, attack: 0.001 }); s.tone({ at: 0.07, dur: 0.5, f: [[0, 1700], [0.4, 260]], vol: 0.35, attack: 0.001 }); s.noise({ dur: 0.12, type: 'highpass', f: 3200, q: 1.5, vol: 0.7 }); s.tone({ at: 0.03, dur: 0.4, f: [[0, 160], [0.35, 70]], vol: 0.5 }); }],
    creak: [0.7, 0.4, 0.1, (s) => { s.tone({ dur: 0.6, type: 'sawtooth', f: [[0, 120], [0.3, 150], [0.6, 95]], low: 500, vol: 0.4, vib: [7, 8] }); }],
    wn_throw: [0.4, 0.45, 0.08, (s) => { s.noise({ dur: 0.35, f: [[0, 500], [0.2, 1800], [0.34, 900]], q: 1.2, vol: 0.9, env: [[0.12, 1], [0.35, 0]] }); }],
    wn_shed: [1.3, 0.55, 0.06, (s) => { s.noise({ dur: 0.25, type: 'highpass', f: 2400, vol: 0.4 }); s.noise({ at: 0.2, dur: 1.0, type: 'lowpass', f: [[0, 1800], [0.9, 400]], vol: 0.8, env: [[0.15, 1], [0.6, 0.5], [1, 0]] }); s.tone({ at: 0.65, dur: 0.3, f: [[0, 120], [0.25, 55]], vol: 0.6 }); }],
    wn_cuckoo: [4, 0.55, 0, (s) => { s.tone({ dur: 0.3, type: 'sawtooth', f: [[0, 210], [0.28, 300]], low: 900, vol: 0.2, vib: [12, 14] }); for (let i = 0; i < 3; i++) { const at = 0.55 + i * 0.95; [[0, 659], [0.32, 523]].forEach(([d, f]) => { s.tone({ at: at + d, dur: 0.3, f, vol: 0.7, env: [[0.04, 1], [0.2, 0.8], [0.29, 0]] }); s.tone({ at: at + d, dur: 0.25, type: 'triangle', f: f * 2, vol: 0.12, attack: 0.03 }); s.noise({ at: at + d, dur: 0.12, f: f * 2, q: 3, vol: 0.12 }); }); } }],
    wn_robin: [1.6, 0.35, 0.05, (s) => { [[0, 3400, 4600], [0.12, 4600, 3800], [0.24, 3900, 5200], [0.42, 5000, 3300], [0.6, 3500, 4400], [0.7, 4400, 5400], [0.86, 5200, 3600]].forEach(([at, a, b]) => s.tone({ at: 0.15 + at, dur: 0.11, f: [[0, a], [0.09, b]], vol: 0.6 })); }],
    wn_skate: [3, 0.45, 0.03, (s) => { for (let i = 0; i < 5; i++) s.noise({ at: i * 0.18, dur: 0.24, f: [[0, 1800], [0.2, 4200]], q: 1.6, vol: 0.5, env: [[0.08, 1], [0.24, 0]] }); [74, 78, 81, 86, 90, 86, 93].forEach((n, i) => glass(s, 0.75 + i * 0.13, n, 0.35, 0.8)); s.noise({ at: 1.95, dur: 0.5, f: [[0, 3800], [0.45, 1200]], q: 1.4, vol: 0.7 }); }],
    wn_whee: [1.7, 0.5, 0.05, (s) => { s.tone({ dur: 1.2, type: 'triangle', f: [[0, 520], [0.25, 980], [0.8, 1100], [1.15, 620]], vib: [7, 22], vol: 0.55, env: [[0.08, 0.9], [0.8, 1], [1.2, 0]] }); s.noise({ dur: 1.6, f: [[0, 700], [0.8, 2200], [1.6, 600]], q: 0.9, vol: 0.4, env: [[0.4, 1], [1.6, 0]] }); }],
    wn_lift: [3, 0.4, 0, (s) => { glass(s, 0, 81, 0.7, 1.2); glass(s, 0.28, 81, 0.7, 1.4); s.tone({ at: 0.5, dur: 2.4, type: 'sawtooth', f: [[0, 60], [0.6, 95], [1.9, 95], [2.4, 60]], low: 300, vol: 0.4, env: [[0.4, 1], [1.8, 0.8], [2.4, 0]] }); for (let i = 0; i < 6; i++) s.tone({ at: 0.8 + i * 0.3, dur: 0.06, f: 900, vol: 0.15 }); }],
    wn_fox: [1.0, 0.45, 0.06, (s) => { for (const at of [0, 0.2]) { s.tone({ at, dur: 0.15, type: 'sawtooth', f: [[0, 620], [0.05, 980], [0.14, 560]], low: 2200, vol: 0.5 }); s.noise({ at, dur: 0.1, f: 1700, vol: 0.3 }); } }],
    wn_hop: [3.1, 0.45, 0.04, (s) => { for (let i = 0; i < 6; i++) { const at = i * 0.533; s.tone({ at, dur: 0.2, f: [[0, 340 + i * 30], [0.16, 680 + i * 40]], vol: 0.5 }); s.noise({ at: at + 0.46, dur: 0.07, type: 'highpass', f: 2200, vol: 0.35 }); } }],
    wn_owl: [2.6, 0.6, 0.03, (s) => { [[0, 0.28], [0.42, 0.2], [0.68, 0.2], [1.1, 0.9]].forEach(([at, d]) => { s.tone({ at, dur: d + 0.1, f: [[0, 330], [d * 0.4, 372], [d, 326]], vol: 0.8, vib: [6, 5], env: [[0.06, 1], [d * 0.7, 0.8], [d + 0.08, 0]] }); s.noise({ at, dur: d, f: 520, q: 3, vol: 0.15 }); }); }],
    wn_deer: [1.4, 0.45, 0.05, (s) => { s.noise({ dur: 0.35, f: 1100, q: 0.8, vol: 0.7, env: [[0.03, 1], [0.35, 0]] }); s.tone({ at: 0.03, dur: 0.3, type: 'sawtooth', f: [[0, 260], [0.28, 170]], low: 800, vol: 0.35 }); for (const at of [0.55, 0.7, 1.0, 1.14]) { s.tone({ at, dur: 0.1, f: [[0, 150], [0.08, 75]], vol: 0.6 }); s.noise({ at, dur: 0.08, type: 'highpass', f: 2400, vol: 0.3 }); } }],
    wn_falls: [3.2, 0.45, 0, (s) => { [93, 90, 88, 86, 83, 81, 78, 76, 74, 71, 69].forEach((n, i) => glass(s, i * 0.15, n, 0.42, 1.1)); s.noise({ dur: 2.6, type: 'highpass', f: 5200, vol: 0.12, env: [[0.3, 1], [2.6, 0]] }); }],
    wn_bridge: [2.3, 0.55, 0, (s) => { [60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84, 86, 88].forEach((n, i) => { s.tone({ at: 0.05 + i * 0.11, dur: 0.35, f: N(n), vol: 0.7, attack: 0.001 }); s.tone({ at: 0.05 + i * 0.11, dur: 0.08, f: N(n) * 3.9, vol: 0.25, attack: 0.001 }); s.noise({ at: 0.05 + i * 0.11, dur: 0.03, f: 1500, vol: 0.3 }); }); }],
    wn_lantern: [1.6, 0.45, 0.03, (s) => { s.noise({ dur: 0.4, f: [[0, 400], [0.3, 1400]], q: 0.8, vol: 0.3, env: [[0.15, 1], [0.4, 0]] }); [74, 81, 86].forEach((n, i) => glass(s, 0.08 + i * 0.12, n, 0.5, 1.1)); }],
    wn_fire: [2.6, 0.55, 0.05, (s) => { s.noise({ dur: 1.4, type: 'lowpass', f: [[0, 300], [0.35, 1100], [1.3, 260]], vol: 0.9, env: [[0.2, 1], [1.4, 0]] }); for (let i = 0; i < 18; i++) s.noise({ at: 0.15 + Math.random() * 2.3, dur: 0.03, f: 1200 + Math.random() * 2600, q: 2, vol: 0.7, attack: 0.001 }); }],
    wn_chop: [1.6, 0.6, 0.03, (s) => { s.noise({ at: 0.55, dur: 0.24, f: [[0, 500], [0.2, 1700]], q: 1, vol: 0.4 }); s.tone({ at: 0.85, dur: 0.16, f: [[0, 420], [0.12, 180]], vol: 1, attack: 0.001 }); s.noise({ at: 0.85, dur: 0.09, f: 1900, vol: 0.9, attack: 0.001 }); s.tone({ at: 1.2, dur: 0.1, f: 520, vol: 0.4, attack: 0.001 }); s.tone({ at: 1.29, dur: 0.1, f: 430, vol: 0.4, attack: 0.001 }); }],
    wn_yodel: [4.4, 0.5, 0, (s) => { // two calls, each answered more faintly by the mountains, over a low rumble
      const call = (at, v) => [[0, 392, 0.3], [0.3, 659, 0.26], [0.56, 523, 0.24], [0.8, 784, 0.6]].forEach(([d, f, l]) => { s.tone({ at: at + d, dur: l + 0.05, type: 'triangle', f, vol: v, vib: [6, 7], env: [[0.03, 1], [l * 0.8, 0.85], [l + 0.04, 0]] }); s.tone({ at: at + d, dur: l, f: f * 2, vol: v * 0.25, attack: 0.03 }); });
      call(0, 0.6); call(1.35, 0.26); call(2.7, 0.1);
      s.noise({ at: 0.4, dur: 3.6, type: 'lowpass', f: 190, vol: 0.9, env: [[1, 0.8], [2.4, 0.6], [3.6, 0]] });
    }],
    wn_aurora: [5, 0.4, 0, (s) => { [62, 69, 74, 78, 81, 86].forEach((n, i) => { s.tone({ at: i * 0.3, dur: 3, f: N(n), vol: 0.3, vib: [4, 3], env: [[1.1, 1], [3, 0]] }); s.tone({ at: i * 0.3, dur: 2.6, f: N(n) * 2.003, vol: 0.12, env: [[1.3, 1], [2.6, 0]] }); }); }],
  };

  // ---------------------------------------------------------- lifecycle
  const L = { lamp: 0, ice: C('#ffffff'), window: C('#ffffff') };
  placeCars(0); placeSkater(0); placeSledge(0);
  let frame = 0;
  return {
    group, presets: PRESETS,
    camera: { pos: [2.6, 9.4, 27], target: [0.4, 4.3, 0], minDistance: 13, maxDistance: 36, maxPolarAngle: Math.PI / 2 - 0.05 },
    fog: { near: 75, far: 410, color: 'horizon' },
    sounds: SOUNDS, loopNames: ['wn_wind', 'wn_music'],
    joins: ['snowman', 'cabin', 'lake', 'snowball', 'fence', 'icicle', 'sun', 'snow', 'tree0', 'tree1', 'tree2', 'tree3', 'tree4', 'rock0', 'rock1', 'rock2', 'rock3',
      'wn_skater', 'wn_sledge', 'wn_lift', 'wn_fox', 'wn_rabbit', 'wn_owl', 'wn_deer', 'wn_falls', 'wn_bridge', 'wn_lantern', 'wn_logs', 'wn_fire', 'wn_peak', 'wn_aurora'],

    onLighting(cur) {
      const { gain, woodGain, iceGain, lamp, auroraI } = cur.nums, c = cur.colors;
      L.lamp = lamp;
      propMat.color.copy(c.warm).multiplyScalar(gain);
      woodMat.color.copy(c.wood).multiplyScalar(woodGain);
      iceMat.color.copy(c.ice).multiplyScalar(iceGain);
      fallMat.color.copy(iceMat.color).multiplyScalar(1 + lamp * 0.4 + fallBoost);
      farMat.color.copy(c.peak);
      winMat.color.copy(c.window).multiplyScalar(1 + windowBoost + lampBoost * 0.3);
      lampPools.visible = haloPts.visible = lamp > 0.02 || lampBoost > 0.02 || fireBoost > 0.02;
      lampPools.material.opacity = Math.min(1, lamp * (1 + lampBoost * 0.35) + Math.max(lampBoost, fireBoost) * 0.12);
      haloMat.opacity = Math.min(1, lamp * 0.62 + lampBoost * 0.4);
      haloMat.size = 2.3 + lampBoost * 1.6;
      auroraUp = aurora.visible = auroraI > 0.02;
      aurora.material.opacity = auroraI;
    },
    onTime(name) { audio.setBeds(name === 'night' ? ['wn_wind', 'wn_music'] : ['wn_wind']); },
    busy: () => sched.busy(),
    tap,

    update(dt, t) {
      sched.update(dt);
      placeSkater(dt);
      slide.t = (slide.t + dt * (1 + slide.boost * 2.2)) % SL_ALL; placeSledge(t);
      lift.s = (lift.s + dt * (2.2 + lift.boost * 9)) % (LIFT.len * 2); placeCars(t);
      // small signs of life
      stagHead.rotation.x = graze * (0.5 + 0.5 * Math.sin(t * 0.45)) * 1.05;
      if (!sched.has('fox')) foxTail.rotation.y = Math.sin(t * 1.8) * 0.28;
      if (!sched.has('owl')) owlHead.rotation.y = Math.sin(t * 0.5) * 0.5 * smoothstep(0.2, 0.8, Math.abs(Math.sin(t * 0.23)));
      if (!sched.has('hare')) hare.rotation.x = Math.max(0, Math.sin(t * 0.9)) * 0.1;
      const f = 1 + fireBoost * 0.9;
      flames.scale.set(f * (1 + Math.sin(t * 13) * 0.07), f * (1 + Math.sin(t * 9) * 0.14 + Math.sin(t * 23) * 0.07), f * (1 + Math.cos(t * 11) * 0.07)); flames.rotation.y = Math.sin(t * 2.3) * 0.5;

      if ((smokeIn -= dt) <= 0) { smokeIn = 0.38; smoke(); }
      if ((emberIn -= dt) <= 0) { emberIn = 0.5; fx.emit(1, FIRE.x, 1, FIRE.z, { color: EMBER, speed: 0.3, up: 1.7, size: 0.05, life: 1.5, g: -0.2, drag: 0.4, jitter: 0.4 }); }
      if ((glintIn -= dt) <= 0) { glintIn = 0.3; const a = Math.random() * TAU, r = 4 + Math.random() * 13; fx.emit(1, Math.cos(a) * r, 0.25, Math.sin(a) * r, { color: '#ffffff', speed: 0, size: 0.06, life: 0.6, g: 0 }); } // frost catching the light

      for (let i = 0; i < FLAKES; i++) {
        const k = i * 3;
        flakes[k] += Math.sin(t * 0.7 + i) * 0.35 * dt; flakes[k + 1] -= (0.75 + (i % 7) * 0.1) * dt;
        if (flakes[k + 1] < 0) flakes[k + 1] += 17;
      }
      flakeGeo.attributes.position.needsUpdate = true;
      fx.step(dt);
      if (aurora.visible && frame++ % 2 === 0) waveAurora(t);
    },

    // for tests
    debug: { items, sched, snowman, head, hat, arms, brr, pile, ball, fence, robin, trees, rocks, icicles, cuckoo, cuckooDoor, fox, foxTail, hare, owl, owlHead, owlBody, stag, doe, axe, planks, halves, skate, slide, lift, fish, boosts: () => [windowBoost, lampBoost, fireBoost, fallBoost, auroraBoost, graze] },

    dispose() {
      sched.active.clear();
      fx.dispose();
      group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
      disposeObject(group);
      for (const m of [groundMat, propMat, woodMat, iceMat, fallMat, farMat, winMat, flameMat, proxyMat, haloMat]) m.dispose();
      dot.dispose();
    },
  };
}
