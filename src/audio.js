// All sound effects. Nothing is loaded from disk: each sound is synthesised once, off the main
// thread, into a small buffer, so playing one costs the panel next to nothing.
import { Vector3 } from 'three';

const RATE = 32000;
const IDLE = 120; // seconds without a touch before going quiet, so an unattended panel is not left hissing
const note = (n) => 440 * Math.pow(2, (n - 69) / 12); // MIDI note -> Hz

let hiss; // shared white noise
function synth(ctx) {
  if (!hiss) {
    hiss = ctx.createBuffer(1, RATE * 5, RATE);
    const d = hiss.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  // env: [[seconds, level], ...] straight lines; otherwise a quick attack and a natural decay
  function shaped(at, dur, vol, attack, env) {
    const g = ctx.createGain(), p = g.gain;
    p.setValueAtTime(0, 0);
    if (env) {
      p.setValueAtTime(0, at);
      for (const [t, v] of env) p.linearRampToValueAtTime(v * vol, at + t);
    } else {
      p.setValueAtTime(0, at);
      p.linearRampToValueAtTime(vol, at + attack);
      p.exponentialRampToValueAtTime(vol * 0.001, at + dur);
      p.linearRampToValueAtTime(0, at + dur + 0.005);
    }
    g.connect(ctx.destination);
    return g;
  }
  function glide(p, at, dur, f) { // f: Hz, or [[seconds, Hz], ...]
    if (!Array.isArray(f)) { p.setValueAtTime(f, at); return; }
    p.setValueAtTime(f[0][1], at);
    for (const [t, v] of f) if (t > 0) p.exponentialRampToValueAtTime(v, at + t);
  }
  function wobble(p, at, dur, [rate, depth]) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = rate; g.gain.value = depth;
    o.connect(g).connect(p);
    o.start(at); o.stop(at + dur);
  }
  return {
    tone({ at = 0, dur = 0.3, type = 'sine', f = 440, vol = 1, attack = 0.005, env, vib, low }) {
      const o = ctx.createOscillator();
      o.type = type;
      glide(o.frequency, at, dur, f);
      if (vib) wobble(o.frequency, at, dur, vib);
      let out = o;
      if (low) { const q = ctx.createBiquadFilter(); q.type = 'lowpass'; q.frequency.value = low; out = o.connect(q); }
      out.connect(shaped(at, dur, vol, attack, env));
      o.start(at); o.stop(at + dur + 0.01);
    },
    noise({ at = 0, dur = 0.3, type = 'bandpass', f = 1000, q = 1, vol = 1, attack = 0.005, env, flutter }) {
      const s = ctx.createBufferSource(), b = ctx.createBiquadFilter();
      s.buffer = hiss; s.loop = true;
      b.type = type; b.Q.value = q;
      glide(b.frequency, at, dur, f);
      const g = shaped(at, dur, vol, attack, env);
      const f2 = ctx.createGain(); // its own stage, so the flutter fades out with the sound
      if (flutter) wobble(f2.gain, at, dur, flutter);
      s.connect(b).connect(f2).connect(g);
      s.start(at, Math.random() * 4); s.stop(at + dur + 0.01);
    },
  };
}
const some = (n, fn) => { for (let i = 0; i < n; i++) fn(i, Math.random()); };
const pluck = (s, at, n, vol = 0.5, dur = 0.5) => {
  s.tone({ at, dur, type: 'triangle', f: note(n), vol });
  s.tone({ at, dur: dur * 0.5, f: note(n + 12), vol: vol * 0.35 });
};
const bell = (s, at, f, vol, dur) => [[1, 1], [2.0, 0.5], [2.76, 0.45], [5.4, 0.2]].forEach(([m, v]) => s.tone({ at, dur: dur / Math.sqrt(m), f: f * m, vol: vol * v, attack: 0.002 }));
const bubbles = (s, from, to, n, lo = 250, hi = 700) => some(n, (i, r) => {
  const f = lo + Math.random() * (hi - lo);
  s.tone({ at: from + r * (to - from), dur: 0.09, f: [[0, f], [0.08, f * 1.9]], vol: 0.35 });
});

// name: [seconds, loudness, pitch variation, recipe]
const SOUNDS = {
  // ball and coconuts
  kick: [0.35, 0.7, 0.05, (s) => { s.tone({ dur: 0.3, f: [[0, 190], [0.05, 330], [0.28, 150]], vol: 0.9 }); s.noise({ dur: 0.05, f: 1400, vol: 0.5 }); }],
  bounce: [0.3, 0.6, 0.08, (s) => { s.tone({ dur: 0.24, f: [[0, 260], [0.04, 340], [0.22, 180]], vol: 0.8 }); s.noise({ dur: 0.07, type: 'lowpass', f: 900, vol: 0.4 }); }],
  thud: [0.35, 0.7, 0.1, (s) => { s.tone({ dur: 0.2, f: [[0, 170], [0.15, 60]], vol: 1 }); s.noise({ dur: 0.18, f: 1700, vol: 0.4 }); }],
  knock: [0.2, 0.7, 0.12, (s) => { s.tone({ dur: 0.12, f: [[0, 620], [0.1, 480]], vol: 0.8, attack: 0.001 }); s.tone({ dur: 0.06, f: 1330, vol: 0.4, attack: 0.001 }); }],
  // water
  splash: [0.9, 0.65, 0.1, (s) => {
    s.noise({ dur: 0.75, f: [[0, 2600], [0.7, 700]], q: 0.6, vol: 1 });
    s.noise({ dur: 0.25, type: 'lowpass', f: 420, vol: 0.9 });
    bubbles(s, 0.12, 0.6, 7, 400, 1100);
  }],
  plip: [0.25, 0.6, 0.12, (s) => { s.tone({ dur: 0.16, f: [[0, 480], [0.12, 1500]], vol: 0.9 }); s.tone({ at: 0.08, dur: 0.1, f: [[0, 800], [0.08, 1900]], vol: 0.4 }); }],
  // sand
  sand: [0.4, 0.5, 0.15, (s) => some(9, (i, r) => s.noise({ at: r * 0.22, dur: 0.05 + Math.random() * 0.08, f: 2200 + Math.random() * 2600, q: 1.5, vol: 0.5 }))],
  build1: [1.0, 0.65, 0, (s) => { s.noise({ dur: 0.7, f: [[0, 700], [0.6, 3200]], q: 1.2, vol: 0.5, attack: 0.1, flutter: [26, 0.4] }); [60, 64, 67].forEach((n, i) => pluck(s, 0.12 + i * 0.12, n, 0.7, 0.5)); }],
  build2: [1.3, 0.75, 0, (s) => { s.noise({ dur: 0.8, f: [[0, 700], [0.7, 4200]], q: 1.2, vol: 0.5, attack: 0.1, flutter: [30, 0.4] }); [60, 64, 67, 72, 76].forEach((n, i) => pluck(s, 0.1 + i * 0.1, n, 0.65, i === 4 ? 0.8 : 0.4)); }],
  // Timed to wave.js: rises offshore, breaks from about 1.5 s, reaches the castle at 2, drains away from 3.2
  wave: [6.4, 1, 0, (s) => {
    s.noise({ dur: 6.2, type: 'lowpass', f: [[0, 160], [1.6, 420], [2.2, 1100], [3.2, 600], [6, 200]], vol: 1, env: [[0, 0], [1.4, 0.45], [2.1, 1], [3, 0.55], [4.4, 0.2], [6.1, 0]] });
    s.noise({ dur: 6.2, f: [[0, 700], [1.5, 1400], [2.1, 2600], [3.2, 3400], [6, 5200]], q: 0.5, vol: 0.75, env: [[0, 0], [1.2, 0.08], [2.05, 0.9], [2.9, 0.5], [3.6, 0.32], [5, 0.22], [6.1, 0]] });
    s.tone({ at: 1.95, dur: 0.9, f: [[0, 85], [0.8, 34]], vol: 0.9, attack: 0.03 });
    bubbles(s, 3.2, 5.6, 26, 350, 1100);
  }],
  crumble: [1.5, 0.75, 0.05, (s) => some(20, (i, r) => {
    const at = r * r * 1.1, f = 70 + Math.random() * 110;
    s.tone({ at, dur: 0.16, f: [[0, f * 1.7], [0.13, f]], vol: 0.55 });
    s.noise({ at, dur: 0.12, f: 900 + Math.random() * 1400, vol: 0.4 });
  })],
  rebuild: [2.4, 0.6, 0, (s) => {
    s.noise({ dur: 1.35, f: [[0, 500], [1.2, 3800]], q: 1.5, vol: 0.6, attack: 0.3, flutter: [22, 0.4] });
    [48, 52, 55, 60, 64, 67].forEach((n, i) => pluck(s, 0.15 + i * 0.16, n, 0.4, 0.3));
    bell(s, 1.35, note(84), 0.5, 0.9);
  }],
  // trees
  rustle: [1.2, 0.6, 0.1, (s) => some(13, (i) => s.noise({ at: i * 0.07 + Math.random() * 0.03, dur: 0.16, f: 3200 + Math.random() * 3000, q: 0.8, vol: 0.75 * (1 - i / 15), attack: 0.03 }))],
  drop: [0.7, 0.35, 0.05, (s) => s.tone({ dur: 0.65, f: [[0, 1300], [0.6, 480]], env: [[0.05, 1], [0.5, 0.7], [0.64, 0]] })],
  // sailor: two strikes of the ship's bell and a toot
  boat: [2.8, 0.7, 0, (s) => {
    bell(s, 0, 990, 0.55, 1.3); bell(s, 0.28, 990, 0.55, 1.6);
    [196, 247, 294].forEach((f) => s.tone({ at: 0.95, dur: 1.3, type: 'sawtooth', f, low: 900, vol: 0.4, env: [[0.06, 1], [0.22, 1], [0.28, 0], [0.4, 0], [0.46, 1], [1.05, 0.9], [1.25, 0]] }));
  }],
  // magic carpet: a little tune in an eastern-sounding scale over the wind
  carpet: [10.8, 0.6, 0, (s) => {
    s.noise({ dur: 10.4, f: [[0, 300], [1.6, 1100], [5, 700], [7.5, 1200], [10.3, 300]], q: 1.4, vol: 0.55, env: [[0, 0], [1.3, 1], [3, 0.5], [5, 0.75], [7.5, 0.5], [9.3, 0.4], [10.3, 0]] });
    const tune = [62, 63, 66, 67, 69, null, 70, 69, 67, 66, 69, 67, 66, 63, 62, null, 74, 72, 70, 69, 70, null, 69, 67, 66, 67, 66, 63, 62, null, 62];
    tune.forEach((n, i) => { if (n) { pluck(s, 0.7 + i * 0.27, n + 12, 0.5, 0.55); if (i % 4 === 0) s.tone({ at: 0.7 + i * 0.27, dur: 0.6, type: 'triangle', f: note(50), vol: 0.4 }); } });
    some(16, (i, r) => s.tone({ at: 1 + r * 8, dur: 0.35, f: 3000 + Math.random() * 2600, vol: 0.09 }));
  }],
  // rocks
  turtle: [6.2, 0.6, 0.03, (s) => {
    s.noise({ dur: 0.6, f: 500, q: 2, vol: 0.6, attack: 0.1, flutter: [18, 0.5] });
    s.tone({ at: 0.75, dur: 1.2, type: 'sawtooth', f: [[0, 150], [0.45, 235], [1.15, 105]], low: 600, vib: [6, 5], env: [[0.2, 0.8], [0.7, 0.7], [1.18, 0]] }); // yawn
    some(8, (i) => s.noise({ at: 2.2 + i * 0.45, dur: 0.16, f: i % 2 ? 620 : 800, q: 2, vol: 0.6, attack: 0.03 }));
    s.tone({ at: 4.4, dur: 0.35, type: 'sawtooth', f: [[0, 190], [0.3, 260]], low: 700, vol: 0.5 });
  }],
  whistle: [0.8, 0.45, 0, (s) => s.tone({ dur: 0.75, f: [[0, 2100], [0.7, 600]], env: [[0.1, 0.6], [0.6, 1], [0.74, 0]] })],
  geyser: [5.2, 0.8, 0, (s) => {
    s.tone({ dur: 1.1, f: [[0, 42], [1, 75]], vib: [13, 9], env: [[0.8, 0.9], [1.08, 0]] });
    bubbles(s, 0.1, 1, 12, 140, 380);
    s.noise({ at: 0.85, dur: 4, f: [[0, 700], [0.3, 2400], [3, 1900], [3.9, 500]], q: 0.5, env: [[0.12, 1], [0.7, 0.65], [2.9, 0.6], [3.9, 0]], flutter: [9, 0.12] });
    s.noise({ at: 0.85, dur: 3.6, type: 'lowpass', f: 300, vol: 0.8, env: [[0.08, 1], [2.8, 0.5], [3.5, 0]] });
  }],
  fuse: [2.0, 0.5, 0, (s) => {
    s.noise({ dur: 0.75, type: 'highpass', f: 4200, vol: 0.4, env: [[0.05, 1], [0.7, 1], [0.74, 0]], flutter: [31, 0.5] });
    s.tone({ at: 0.7, dur: 1.2, f: [[0, 650], [1.15, 2900]], vib: [17, 60], env: [[0.1, 0.6], [1, 0.5], [1.18, 0]] });
    s.noise({ at: 0.7, dur: 1.2, f: 3000, q: 0.7, vol: 0.5, env: [[0.05, 1], [1.18, 0]] });
  }],
  bang: [1.7, 0.95, 0.12, (s) => {
    s.tone({ dur: 0.5, f: [[0, 150], [0.45, 38]], vol: 1, attack: 0.002 });
    s.noise({ dur: 0.7, type: 'lowpass', f: [[0, 3000], [0.6, 250]], vol: 1, attack: 0.002 });
    some(34, (i, r) => s.noise({ at: 0.3 + r * 1.2, dur: 0.03, type: 'highpass', f: 3500, vol: 0.4 * (1.1 - r), attack: 0.001 }));
  }],
  // octopus: a wobbly circus oom-pah
  juggle: [7, 0.55, 0, (s) => {
    const T = 0.2, bass = [48, 43, 48, 43, 53, 48, 43, 48];
    bass.forEach((n, i) => {
      s.tone({ at: 0.4 + i * 4 * T, dur: 0.3, type: 'triangle', f: note(n), vol: 0.9 });
      [0, 4, 7].forEach((k) => s.tone({ at: 0.4 + (i * 4 + 2) * T, dur: 0.14, type: 'square', f: note((n === 43 ? 55 : n === 53 ? 65 : 60) + k), low: 1500, vol: 0.12 }));
    });
    [76, 75, 76, 79, 77, 76, 74, null, 72, 74, 76, 72, 71, 69, 67, null, 69, 72, 77, 81, 79, 76, 72, null, 74, 77, 74, 71, 72, null, 84].forEach((n, i) => {
      if (n) s.tone({ at: 0.4 + i * T, dur: 0.22, type: 'square', f: note(n), low: 2600, vib: [7, 9], vol: 0.28 });
    });
    bubbles(s, 0, 6.6, 18);
  }],
  crab: [8.6, 0.6, 0.03, (s) => {
    s.noise({ dur: 0.7, f: 380, q: 1.5, vol: 0.8, attack: 0.15, flutter: [15, 0.5] }); // rock lifting
    some(62, (i) => { // scuttling feet, with pauses
      const at = 1.1 + i * 0.1;
      if (i % 16 > 11) return;
      s.noise({ at, dur: 0.035, f: i % 2 ? 2700 : 3500, q: 3, vol: 0.5, attack: 0.001 });
    });
    [2.35, 2.5, 3.95, 4.1, 4.2, 5.55, 5.7, 7].forEach((at) => { // claws
      s.tone({ at, dur: 0.05, f: 2100, vol: 0.6, attack: 0.001 }); s.noise({ at, dur: 0.04, f: 1900, q: 4, vol: 0.8, attack: 0.001 });
    });
    s.noise({ at: 7.9, dur: 0.4, f: 380, q: 1.5, vol: 0.7, attack: 0.1 });
    s.tone({ at: 8.25, dur: 0.25, f: [[0, 120], [0.2, 55]], vol: 0.9 });
  }],
  dolphin: [1.5, 0.45, 0.06, (s) => {
    some(12, (i) => s.noise({ at: i * 0.028, dur: 0.012, f: 3200, q: 3, vol: 0.8, attack: 0.001 }));
    [[0.4, 1500, 2700, 1900], [0.66, 1700, 3100, 2100], [0.92, 1500, 3400, 1500]].forEach(([at, a, b, c]) => {
      s.tone({ at, dur: 0.22, type: 'triangle', f: [[0, a], [0.1, b], [0.21, c]], vib: [38, 130], env: [[0.03, 0.8], [0.15, 0.7], [0.22, 0]] });
    });
  }],
  // the banner plane: a far-off putter that swells and fades, and the dive and pull-up of the loop
  plane: [15, 0.3, 0, (s) => {
    const env = [[4, 0.7], [8, 1], [12, 0.6], [14.8, 0]];
    s.tone({ dur: 14.9, type: 'sawtooth', f: [[0, 88], [8, 84], [14.8, 74]], low: 420, vib: [7, 2], vol: 0.6, env });
    s.noise({ dur: 14.9, f: 240, q: 1.2, vol: 0.7, env, flutter: [21, 0.6] });
  }],
  loop: [4.2, 0.55, 0, (s) => {
    const f = [[0, 95], [1, 210], [2, 120], [3, 190], [4, 90]];
    s.tone({ dur: 4.1, type: 'sawtooth', f, low: 1100, vib: [9, 4], vol: 0.6, env: [[0.3, 0.9], [3, 0.8], [4.1, 0]] });
    s.noise({ dur: 4, f: [[0, 400], [1, 1500], [2, 700], [3, 1400], [3.9, 400]], q: 1, vol: 0.6, env: [[0.8, 1], [2, 0.5], [3, 0.9], [3.9, 0]] });
    [72, 76, 79, 84, 88].forEach((n, i) => pluck(s, 2.6 + i * 0.09, n, 0.35, 0.5));
  }],
  // sky and umbrella
  umbrella: [2.6, 0.6, 0.04, (s) => {
    s.noise({ dur: 0.5, f: [[0, 1700], [0.45, 500]], q: 1, vol: 0.7, attack: 0.15 });
    s.noise({ at: 1.17, dur: 0.16, type: 'lowpass', f: 1500, vol: 1, attack: 0.002 }); s.tone({ at: 1.17, dur: 0.18, f: [[0, 220], [0.15, 90]], vol: 0.9 });
    some(6, (i) => s.noise({ at: 0.7 + i * 0.27, dur: 0.22, f: 900, q: 1.5, vol: 0.4 - i * 0.04, attack: 0.08 }));
  }],
  rain: [4.4, 0.6, 0.03, (s) => {
    s.noise({ dur: 2.6, type: 'lowpass', f: 130, vol: 1, env: [[0.15, 0.9], [0.5, 0.4], [0.8, 0.8], [2.5, 0]] }); // far-off thunder
    s.noise({ at: 0.2, dur: 4.1, type: 'highpass', f: 2600, vol: 0.3, env: [[0.6, 1], [3, 0.8], [4.1, 0]] });
    some(70, (i, r) => s.tone({ at: 0.4 + r * 3.4, dur: 0.03, f: 1400 + Math.random() * 2600, vol: 0.16, attack: 0.001 }));
  }],
  chime: [1.8, 0.45, 0, (s) => [72, 76, 79, 84].forEach((n, i) => bell(s, i * 0.11, note(n), 0.4, 1.2))],
  gull: [1.9, 0.22, 0.12, (s) => [0, 0.42, 0.78, 1.1, 1.38].forEach((at, i) => {
    const h = 1 - i * 0.05, d = i ? 0.24 : 0.34;
    s.tone({ at, dur: d, type: 'sawtooth', f: [[0, 850 * h], [d * 0.3, 1500 * h], [d, 950 * h]], low: 3200, env: [[0.03, 0.8], [d * 0.6, 0.7], [d, 0]] });
  })],
  // backgrounds (looped: last second is blended into the first)
  sea: [13, 0.17, 0, (s) => {
    s.noise({ dur: 13, type: 'lowpass', f: 420, vol: 0.5, env: [[0, 1], [13, 1]] });
    [[0.5, 5.2], [6, 5.8]].forEach(([at, d]) => s.noise({ at, dur: d, f: [[0, 600], [d * 0.45, 1500], [d, 2600]], q: 0.5, vol: 0.55, env: [[d * 0.4, 1], [d * 0.6, 0.6], [d, 0]] }));
  }],
  crickets: [7, 0.1, 0, (s) => { for (let at = 0.15; at < 5.9; at += 0.72) some(4, (i) => { s.tone({ at: at + i * 0.045, dur: 0.035, f: 4300, vol: 0.8 }); if (at % 1.4 > 0.5) s.tone({ at: at + 0.33 + i * 0.05, dur: 0.035, f: 3750, vol: 0.4 }); }); }],
};
// Beach beds. New scenes add their own looping beds through registerSounds(..., [names]).
const BASE_LOOPS = ['sea', 'crickets'];

export function createAudio(camera) {
  const Ctx = window.AudioContext;
  const buffers = {}, beds = {}, lastAt = {}, played = {};
  const ALL = { ...SOUNDS };          // every sound known to the engine, base + scene-registered
  const loops = new Set(BASE_LOOPS);   // which of them are rendered as seamless loops
  const silent = {
    play() {}, setVolume() {}, setTime() {}, setBeds() {}, update() {},
    registerSounds: () => Promise.resolve(), isReady: () => false,
    state: () => 'no sound support', buffers, played,
  };
  if (!Ctx || !window.OfflineAudioContext) return silent;

  const ctx = new Ctx(), master = ctx.createGain(), squash = ctx.createDynamicsCompressor();
  master.connect(squash).connect(ctx.destination); // the compressor stops pile-ups from distorting
  let on = true, muting = 0, voices = 0, touched = -1e9, ready = false;
  const v = new Vector3();

  const awake = () => on && !document.hidden && performance.now() - touched < IDLE * 1000;
  // Browsers keep sound off until the first touch; "suspended" also saves the panel the work when quiet.
  function wake() {
    if (awake()) { if (ctx.state !== 'running') ctx.resume().catch(() => {}); } else if (ctx.state === 'running') ctx.suspend().catch(() => {});
  }
  const poke = () => { touched = performance.now(); wake(); };
  for (const e of ['pointerdown', 'pointerup', 'touchend', 'click']) window.addEventListener(e, poke, true);
  document.addEventListener('visibilitychange', wake);

  async function render(name) {
    const [secs, , , recipe] = ALL[name];
    const off = new OfflineAudioContext(1, Math.ceil(secs * RATE), RATE);
    recipe(synth(off));
    const buf = await off.startRendering(), d = buf.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
    for (let i = 0; i < d.length; i++) d[i] *= 0.9 / (peak || 1);
    if (!loops.has(name)) return buf;
    const n = d.length - RATE, loop = off.createBuffer(1, n, RATE), o = loop.getChannelData(0);
    o.set(d.subarray(0, n));
    for (let i = 0; i < RATE; i++) { const k = i / RATE; o[i] = d[i] * Math.sqrt(k) + d[n + i] * Math.sqrt(1 - k); }
    return loop;
  }

  let queue = Promise.resolve();
  function renderAll(names) { // render sequentially in the background, so start-up stays smooth
    queue = queue.then(async () => { for (const name of names) if (!buffers[name]) buffers[name] = await render(name); });
    return queue;
  }
  // Scenes call this at start-up with their own recipes. loopNames: those to treat as beds.
  function registerSounds(extra = {}, loopNames = []) {
    Object.assign(ALL, extra);
    for (const n of loopNames) loops.add(n);
    return renderAll(Object.keys(extra));
  }

  (async () => { await renderAll(Object.keys(SOUNDS)); ready = true; })().catch((e) => console.error('sound: ' + e.message));

  // Crossfade the running beds to exactly `names` (each must be a registered loop).
  function setBeds(names) {
    const want = new Set(names);
    for (const name in beds) if (!want.has(name)) { // fade out and stop beds we no longer want
      const g = beds[name]; delete beds[name];
      g.gain.cancelScheduledValues(ctx.currentTime);
      g.gain.setTargetAtTime(0, ctx.currentTime, 0.8);
      setTimeout(() => { try { g.src.stop(); } catch (e) { /* already stopped */ } g.disconnect(); }, 2500);
    }
    for (const name of names) {
      if (!loops.has(name) || !buffers[name]) continue; // not loaded yet
      if (beds[name]) { beds[name].gain.setTargetAtTime(ALL[name][1], ctx.currentTime, 0.8); continue; }
      const s = ctx.createBufferSource(), g = ctx.createGain();
      s.buffer = buffers[name]; s.loop = true;
      g.gain.value = 0;
      g.gain.setTargetAtTime(ALL[name][1], ctx.currentTime, 0.8);
      s.connect(g).connect(master);
      s.start();
      g.src = s;
      beds[name] = g;
    }
    wantedBeds = names.slice();
  }
  let wantedBeds = [];
  // Re-apply wanted beds once their buffers finish rendering (they may be requested before ready).
  renderAll([]).then(() => {}); // no-op to keep queue alive

  // pos: where in the scene it happens (sets left/right and distance); null = everywhere
  function play(name, pos, vol = 1, rate = 1) {
    const now = performance.now();
    if (now - (lastAt[name] || -1e9) < 45) return;
    lastAt[name] = now;
    played[name] = (played[name] || 0) + 1;
    if (!buffers[name] || ctx.state !== 'running' || voices > 20) return;
    const [, loud, vary] = ALL[name];
    const s = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
    s.buffer = buffers[name];
    s.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * vary);
    g.gain.value = loud * vol;
    if (pos) {
      v.set(pos.x, pos.y || 0, pos.z);
      g.gain.value *= Math.min(Math.max(26 / v.distanceTo(camera.position), 0.5), 1.15);
      v.applyMatrix4(camera.matrixWorldInverse);
      p.pan.value = 0.75 * (v.x / (v.length() || 1));
    }
    s.connect(g).connect(p).connect(master);
    voices++;
    s.onended = () => { voices--; p.disconnect(); };
    s.start();
  }

  return {
    play, buffers, played, master, ctx, registerSounds, setBeds,
    isReady: () => ready,
    setVolume(level) { // 0..1; squared, so the slider feels even to the ear
      on = level > 0;
      master.gain.cancelScheduledValues(0);
      master.gain.setTargetAtTime(level * level * 2, ctx.currentTime, 0.03); // 70% = the level the sounds were balanced at
      clearTimeout(muting);
      if (on) wake(); else muting = setTimeout(wake, 250); // let it fade before stopping
    },
    update(dt) {
      if (ctx.state !== 'running') return;
      if (!awake()) wake();
      // Beds requested before their buffers were ready get started as soon as they arrive.
      if (wantedBeds.length && wantedBeds.some((n) => buffers[n] && !beds[n])) setBeds(wantedBeds);
    },
    state: () => (!on ? 'sound off' : ctx.state !== 'running' ? 'sound waiting for a touch' : ready ? 'sound on' : 'sound loading'),
  };
}
