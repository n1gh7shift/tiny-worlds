// Beach ball physics. Plain numbers only (no three.js), so it can be tested in Node.
export const BALL_R = 0.5;
const G = 9.8, STEP = 1 / 120, BOUNCE = 0.55, SAND_DRAG = 4.5, LIMIT = 20;
const SLOPE = 0.4; // soften the island's dome, or every kick ends up in the sea
const GRIP = 0.75; // sideways speed kept on each landing

// Upright obstacle: { x, z, y0, y1, r, bend?(k) -> [dx, dz] } where k = 0..1 up its height.
export function createBall({ heightAt, waveH, obstacles, x, z, radius = BALL_R, onHit }) { // onHit(what, speed): 'sand' | 'thing' | 'water'
  const home = { x, z };
  const b = { x, y: 0, z, vx: 0, vy: 0, vz: 0, moving: false, floating: false };
  let acc = 0;

  function reset() {
    Object.assign(b, { x: home.x, z: home.z, y: heightAt(home.x, home.z) + radius, vx: 0, vy: 0, vz: 0, moving: false, floating: false });
  }
  function kick(vx, vy, vz) {
    b.vx = vx; b.vy = vy; b.vz = vz;
    b.moving = true;
  }
  // Remove the velocity going into a surface, giving some of it back as bounce.
  function bounce(nx, ny, nz, e, what) {
    const vn = b.vx * nx + b.vy * ny + b.vz * nz;
    if (vn >= 0) return;
    if (onHit && what && vn < -0.8) onHit(what, -vn);
    const j = (1 + (vn < -0.8 ? e : 0)) * vn;
    b.vx -= j * nx; b.vy -= j * ny; b.vz -= j * nz;
  }

  function step(t) {
    const h = STEP;
    b.vy -= G * h;

    // Water: float on the waves, with a gentle drift back to the beach.
    const ground = heightAt(b.x, b.z);
    const surface = waveH(b.x, b.z, t);
    const sunk = Math.min(Math.max((surface - (b.y - radius)) / (2 * radius), 0), 1);
    const dry = !b.floating;
    b.floating = sunk > 0.05 && ground < surface;
    if (onHit && dry && b.floating && b.vy < -1) onHit('water', -b.vy);
    if (b.floating) {
      b.vy += sunk * G * 4 * h;
      const k = Math.exp(-(1 + sunk * 5) * h), kh = Math.exp(-0.9 * h);
      b.vy *= k; b.vx *= kh; b.vz *= kh;
      const r = Math.hypot(b.x, b.z) || 1;
      b.vx -= (b.x / r) * 0.9 * h;
      b.vz -= (b.z / r) * 0.9 * h;
    }

    b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;

    // Sand
    const g = heightAt(b.x, b.z), e = 0.2;
    if (b.y - radius < g) {
      b.y = g + radius;
      let nx = (heightAt(b.x - e, b.z) - heightAt(b.x + e, b.z)) * SLOPE;
      let nz = (heightAt(b.x, b.z - e) - heightAt(b.x, b.z + e)) * SLOPE;
      const l = Math.hypot(nx, 2 * e, nz);
      if (b.vy < -1.5) { b.vx *= GRIP; b.vz *= GRIP; }
      bounce(nx / l, (2 * e) / l, nz / l, BOUNCE, 'sand');
      const s = Math.hypot(b.vx, b.vz);
      const f = s > 0 ? Math.max(s - SAND_DRAG * h, 0) / s : 0;
      b.vx *= f; b.vz *= f;
    }

    // Trees, rocks, castle, umbrella pole
    for (const o of obstacles) {
      const k = Math.min(Math.max((b.y - o.y0) / (o.y1 - o.y0), 0), 1);
      const [ox, oz] = o.bend ? o.bend(k) : [0, 0];
      const dx = b.x - o.x - ox, dz = b.z - o.z - oz, dy = b.y - (o.y0 + k * (o.y1 - o.y0));
      const flat = Math.hypot(dx, dz);
      const out = Math.max(flat - o.r, 0); // distance from a flat-topped cylinder
      const d = Math.hypot(out, dy);
      if (d >= radius) continue;
      let nx, ny, nz;
      if (dy > 0) { // on or over the top edge
        const m = d || 1;
        nx = flat ? (dx / flat) * (out / m) : 0; nz = flat ? (dz / flat) * (out / m) : 0; ny = d ? dy / m : 1;
        // nudge towards the edge so it never balances up there
        if (flat > 0) { b.vx += (dx / flat) * 2 * h; b.vz += (dz / flat) * 2 * h; } else b.vx += 0.1;
      } else {
        nx = flat ? dx / flat : 1; nz = flat ? dz / flat : 0; ny = 0;
      }
      const push = dy > 0 ? radius - d : radius + o.r - flat;
      b.x += nx * push; b.y += ny * push; b.z += nz * push;
      bounce(nx, ny, nz, 0.7, 'thing');
    }

    // Soft edge out at sea, so it cannot be lost
    const r = Math.hypot(b.x, b.z);
    if (r > LIMIT) {
      const nx = -b.x / r, nz = -b.z / r;
      b.x = -nx * LIMIT; b.z = -nz * LIMIT;
      bounce(nx, 0, nz, 0.4);
    }
  }

  function update(dt, t) {
    if (!b.moving) return;
    acc = Math.min(acc + dt, 0.15);
    while (acc >= STEP) { step(t); acc -= STEP; }
    if (!b.floating && Math.hypot(b.vx, b.vy, b.vz) < 0.12 && b.y - radius - heightAt(b.x, b.z) < 0.01) {
      b.vx = b.vy = b.vz = 0;
      b.moving = false;
    }
  }

  reset();
  return { state: b, kick, update, reset };
}
