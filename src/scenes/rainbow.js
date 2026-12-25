// The Sky Carnival Grand Prix: ten toy racers on a glowing rainbow track that floats in space and
// crosses over itself. Everyone here is our own invention (see CAST). They overtake, drift, burst
// glass prisms for power-ups and cross the line to a photo finish. Tap a racer for a jump, a
// spin, a cheer and their name; tap a prism to give the nearest kart its surprise; tap the arch
// for a 3-2-1 race.
//
// Kept cheap for the panel's GPU: the whole track is one unlit draw whose shimmer is only a
// scrolling texture offset, and the wheels, arms, kart shadows, prisms, chime stars and crowd are
// one instanced draw each. Nothing casts a shadow, because nothing here has ground to land one on.
import * as THREE from 'three';
import {
  C, lerp, smoothstep, clamp01, makeRand, prep, paint, jitter, mesh,
  flatMat, flatMat2, mergeGeometries, blob, box, tube, cone,
  makeParticles, makeScheduler, disposeObject, TAU, TINY,
} from '../kit.js';

// Extra keys: bottom (sky below), nebA/nebB (nebula tints), nebI (how strong), nebUp (how much of
// it reaches the upper sky, where the white clock sits), track (track tint), under (kart
// underglow: 0 = dark contact shadow, 1 = neon).
const PRESETS = {
  day: {
    top: '#2f56c8', horizon: '#4a68d6', el: 52, az: 60, discEl: 9, sun: '#fff3e0', sunI: 2.3, disc: '#fff8d8', discShow: 1,
    hemiSky: '#ffffff', hemiGround: '#c9b6ee', hemiI: 1.5, stars: 1, glow: 0.12,
    bottom: '#ffb3da', nebA: '#ffe3c4', nebB: '#8fd0ff', nebI: 0.6, nebUp: 0.1, track: '#f6f6f6', under: 0,
  },
  sunset: {
    top: '#25104f', horizon: '#b63a8c', el: 30, az: -40, discEl: 5, sun: '#ffb48a', sunI: 2.2, disc: '#ffd9a0', discShow: 1,
    hemiSky: '#ffd0ea', hemiGround: '#a878e0', hemiI: 2.1, stars: 1, glow: 0.3,
    bottom: '#3a1670', nebA: '#ff6fb0', nebB: '#6a35d8', nebI: 0.7, nebUp: 0.35, track: '#ffeef8', under: 0.55,
  },
  night: {
    top: '#010106', horizon: '#070718', el: 48, az: 30, discEl: 8, sun: '#d6dcff', sunI: 0.9, disc: '#e6ecff', discShow: 1,
    hemiSky: '#dedcff', hemiGround: '#a08cdc', hemiI: 1.8, stars: 1, glow: 0.05,
    bottom: '#010104', nebA: '#1b0f3c', nebB: '#04202e', nebI: 0.6, nebUp: 1, track: '#ffffff', under: 1,
  },
};

const BANDS = ['#ff3348', '#ff8a1f', '#ffe135', '#3fdc55', '#27c8f5', '#4a63ff', '#b44cff'];
const CONFETTI = [...BANDS, '#ffffff'];

// ------------------------------------------------------------------ model-making helpers
// Everything faces +z with y up. dot = a cheap 20-triangle ball, rod = a cylinder lying along z.
const dot = (color, sx, sy, sz, x, y, z) => prep(new THREE.IcosahedronGeometry(1, 0), C(color)).scale(sx, sy, sz).translate(x, y, z);
const cyl = (color, top, bottom, h, seg = 8) => prep(new THREE.CylinderGeometry(top, bottom, h, seg), C(color));
const rod = (color, front, back, len, x, y, z, seg = 8) => cyl(color, front, back, len, seg).rotateX(Math.PI / 2).translate(x, y, z);
const hoop = (color, R, r, seg = 10) => prep(new THREE.TorusGeometry(R, r, 4, seg), C(color));
const both = (fn) => [fn(-1), fn(1)].flat();
// Big friendly eyes: white, with a dark pupil in front.
const eyes = (y, z, gap = 0.2, r = 0.13) => both((d) => [dot('#ffffff', r, r * 1.2, r * 0.7, d * gap, y, z), dot('#16161e', r * 0.55, r * 0.72, r * 0.5, d * gap * 0.92, y, z + r * 0.62)]);
const smile = (color, y, z, w = 0.16) => [box(color, w, 0.045, 0.05, 0, y - 0.03, z), ...both((d) => box(color, 0.08, 0.045, 0.05, d * (w / 2 + 0.02), y, z).rotateZ(0))];

// ------------------------------------------------------------------ the cast
// name: two lines for the speech bubble; short: the position board; base: cruising speed;
// tint: underglow, board chip and wheel trim; arm: sleeve or paw colour.
// act: how the driver moves: look = how far round they glance, nod/sway/bob = amount, rate = speed.
// Karts must stay within x +-0.8, z -1.45..1.5 and y 2.6: the spacing rules below rely on it.
const CAST = [
  { // a fox in a bobble hat, in a folded paper dart
    name: ['Marmalade'], short: 'MARMALADE', tint: '#2f86f0', arm: '#f07a2a', base: 7.7, voice: 1.25, act: { look: 0.7, nod: 0.03, sway: 0.05, bob: 0.02, rate: 5 },
    driver: () => [
      blob('#f07a2a', 0.36, 0.42, 0.3, 0, 0.98, -0.2), dot('#fff3e4', 0.24, 0.3, 0.16, 0, 0.98, 0.02),
      blob('#f07a2a', 0.53, 0.46, 0.46, 0, 1.6, -0.1), blob('#fff3e4', 0.34, 0.2, 0.32, 0, 1.45, 0.16), dot('#22222a', 0.09, 0.075, 0.08, 0, 1.52, 0.5),
      ...both((d) => [cone('#f07a2a', 0.19, 0.46, 4, 0, 0, 0).rotateZ(-d * 0.5).translate(d * 0.44, 1.98, -0.12), cone('#3a2430', 0.1, 0.24, 4, 0, 0, 0).rotateZ(-d * 0.5).translate(d * 0.46, 2.02, -0.02)]),
      blob('#14b8a6', 0.46, 0.34, 0.42, 0, 1.92, -0.14), hoop('#fff3e4', 0.42, 0.08).rotateX(Math.PI / 2).translate(0, 1.86, -0.12), dot('#fff3e4', 0.15, 0.15, 0.15, 0, 2.3, -0.16),
      ...eyes(1.68, 0.32), box('#7a3410', 0.2, 0.05, 0.06, 0.21, 1.86, 0.34).rotateZ(0.02),
      blob('#f07a2a', 0.2, 0.4, 0.22, 0, 1.25, -0.82), dot('#fff3e4', 0.17, 0.24, 0.19, 0, 1.62, -0.88)],
    kart: () => [
      cone('#2f86f0', 0.62, 1.7, 4, 0, 0, 0).rotateY(Math.PI / 4).rotateX(Math.PI / 2).scale(1, 0.5, 1).translate(0, 0.52, 0.62),
      box('#ffffff', 0.06, 0.06, 1.35, 0, 0.72, 0.5).rotateX(0.0), box('#2f86f0', 0.98, 0.34, 0.95, 0, 0.5, -0.72),
      ...both((d) => [box('#7db8ff', 0.06, 0.62, 0.7, 0, 0, 0).rotateZ(-d * 0.35).translate(d * 0.56, 0.92, -1.05), box('#ffffff', 0.05, 0.12, 0.7, 0, 0, 0).rotateZ(-d * 0.35).translate(d * 0.68, 1.22, -1.05)]),
      rod('#d9dcea', 0.16, 0.2, 0.35, 0, 0.55, -1.27)],
  },
  { // a toaster robot, two slices ready to pop, in a boxy delivery truck
    name: ['Boltwick'], short: 'BOLTWICK', tint: '#e8283c', arm: '#9aa6b6', base: 7.9, voice: 0.72, act: { look: 0.8, nod: 0, sway: 0, bob: 0.015, rate: 14, steps: 3 },
    driver: () => [
      box('#8a94a4', 0.62, 0.52, 0.42, 0, 0.98, -0.2), dot('#ffcc1c', 0.1, 0.1, 0.06, 0, 1.02, 0.03),
      box('#dfe6ee', 0.98, 0.66, 0.72, 0, 1.62, -0.1), box('#aab4c2', 1.04, 0.12, 0.78, 0, 1.36, -0.1),
      box('#13283c', 0.72, 0.42, 0.05, 0, 1.66, 0.27), ...both((d) => box('#58f0ff', 0.13, 0.17, 0.04, d * 0.2, 1.75, 0.31)), box('#ffe135', 0.16, 0.05, 0.04, 0, 1.52, 0.31), ...both((d) => box('#ffe135', 0.07, 0.05, 0.04, d * 0.11, 1.56, 0.31)),
      ...[-0.24, 0.06].flatMap((z, i) => [box('#a9642c', 0.6, 0.42, 0.13, 0, 2.05 + i * 0.05, z), box('#f3c98a', 0.46, 0.32, 0.15, 0, 2.05 + i * 0.05, z)]),
      box('#ff4a5a', 0.12, 0.1, 0.16, 0.55, 1.72, -0.1)],
    kart: () => [
      box('#e8283c', 1.0, 0.56, 0.72, 0, 0.62, 0.78), box('#ffffff', 1.02, 0.1, 0.74, 0, 0.72, 0.78), box('#d9dcea', 0.62, 0.34, 0.08, 0, 0.6, 1.17), box('#2a2c3e', 0.5, 0.05, 0.1, 0, 0.66, 1.18), box('#2a2c3e', 0.5, 0.05, 0.1, 0, 0.54, 1.18),
      ...both((d) => rod('#ffe58a', 0.13, 0.13, 0.1, d * 0.42, 0.78, 1.17, 7)), box('#d9dcea', 1.3, 0.16, 0.16, 0, 0.36, 1.32),
      box('#e8283c', 1.0, 0.7, 0.16, 0, 0.8, -0.58), box('#b01c2e', 1.06, 0.3, 0.62, 0, 0.55, -0.98),
      ...both((d) => [cyl('#d9dcea', 0.09, 0.09, 0.95, 6).translate(d * 0.4, 1.05, -1.1), cyl('#2a2c3e', 0.13, 0.1, 0.14, 6).translate(d * 0.4, 1.55, -1.1)])],
  },
  { // a frog in a water-lily hat, taking a bubble bath
    name: ['Lilypad', 'Lou'], short: 'LOU', tint: '#ffcc1c', arm: '#62cf45', base: 7.5, voice: 0.85, act: { look: 0.5, nod: 0, sway: 0.03, bob: 0.07, rate: 7 },
    driver: () => [
      blob('#4fb336', 0.38, 0.4, 0.32, 0, 0.98, -0.2), dot('#d5f2a0', 0.28, 0.3, 0.16, 0, 0.98, 0.04),
      blob('#62cf45', 0.64, 0.38, 0.48, 0, 1.5, -0.08), dot('#d5f2a0', 0.5, 0.15, 0.36, 0, 1.32, 0.08), box('#2f7a1f', 0.62, 0.04, 0.06, 0, 1.43, 0.37), ...both((d) => [dot('#ff9ec4', 0.1, 0.07, 0.05, d * 0.42, 1.48, 0.28), box('#2f7a1f', 0.05, 0.1, 0.06, d * 0.33, 1.46, 0.34)]),
      ...both((d) => [blob('#62cf45', 0.21, 0.22, 0.2, d * 0.34, 1.86, 0), dot('#ffffff', 0.16, 0.17, 0.1, d * 0.34, 1.88, 0.14), dot('#16161e', 0.075, 0.1, 0.06, d * 0.32, 1.88, 0.22)]),
      ...[0, 1, 2, 3, 4, 5].map((i) => cone(i % 2 ? '#ff8fc4' : '#ffc2de', 0.13, 0.34, 4, 0, 0.15, 0).rotateX(0.85).rotateY(i / 6 * TAU).translate(0, 1.85, -0.14)), dot('#ffd84a', 0.1, 0.1, 0.1, 0, 1.96, -0.14)],
    kart: () => [
      cyl('#fff6e0', 0.78, 0.48, 0.62, 10).scale(1, 1, 1.62).translate(0, 0.68, 0), hoop('#ffcc1c', 0.76, 0.07, 14).rotateX(Math.PI / 2).scale(0.96, 1, 1.62).translate(0, 1.0, 0),
      ...[[-0.5, 0.75], [0.45, 0.85], [0, 1.0], [-0.55, -0.6], [0.56, -0.5], [0.2, -0.9]].map(([x, z], i) => dot(i % 2 ? '#ffffff' : '#d8f4ff', 0.2, 0.17, 0.2, x, 1.02, z)),
      dot('#ffd21f', 0.17, 0.13, 0.22, 0.05, 1.18, 0.78), dot('#ffd21f', 0.12, 0.12, 0.12, 0.05, 1.36, 0.88), cone('#ff7a1f', 0.06, 0.12, 4, 0, 0, 0).rotateX(Math.PI / 2).translate(0.05, 1.35, 1.02),
      cyl('#c4ccd8', 0.06, 0.06, 0.6, 6).translate(0, 1.2, -1.28), box('#c4ccd8', 0.1, 0.1, 0.4, 0, 1.48, -1.12), ...both((d) => dot(d > 0 ? '#ff5a5a' : '#4aa8ff', 0.1, 0.07, 0.1, d * 0.24, 1.16, -1.27))],
  },
  { // a small explorer in a fish-bowl helmet, straddling a rocket
    name: ['Commander', 'Pip'], short: 'PIP', tint: '#8a4dff', arm: '#f4f6fa', base: 8.0, voice: 1.1, act: { look: 0.6, nod: 0.05, sway: 0.02, bob: 0.03, rate: 2.4 },
    driver: () => [
      blob('#f4f6fa', 0.4, 0.42, 0.34, 0, 0.98, -0.18), box('#c4cad6', 0.66, 0.66, 0.26, 0, 1.08, -0.52), box('#ff8a1f', 0.26, 0.14, 0.06, 0, 1.04, 0.14), dot('#58f0ff', 0.05, 0.05, 0.04, 0.05, 1.04, 0.19),
      blob('#f4f6fa', 0.58, 0.55, 0.5, 0, 1.64, -0.16), blob('#a8683c', 0.4, 0.37, 0.3, 0, 1.62, 0.16), hoop('#ff8a1f', 0.43, 0.07, 12).translate(0, 1.62, 0.22),
      ...eyes(1.7, 0.42, 0.16, 0.1), box('#ffffff', 0.2, 0.07, 0.05, 0, 1.46, 0.43), dot('#3a2018', 0.3, 0.1, 0.14, 0, 1.92, 0.28),
      cyl('#c4cad6', 0.025, 0.025, 0.44, 4).translate(-0.4, 2.24, -0.2), box('#ff4fa8', 0.3, 0.18, 0.03, -0.24, 2.38, -0.2)],
    kart: () => [
      rod('#8a4dff', 0.46, 0.46, 1.7, 0, 0.58, -0.15, 9), rod('#ffffff', 0.47, 0.47, 0.2, 0, 0.58, 0.45, 9), cone('#ff8a1f', 0.46, 0.75, 9, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 0.58, 1.08), dot('#ffffff', 0.1, 0.1, 0.1, 0, 0.58, 1.42),
      ...both((d) => [rod('#ffe58a', 0.1, 0.1, 0.04, 0, 0, 0, 6).rotateY(Math.PI / 2).translate(d * 0.46, 0.66, 0.1), box('#ff8a1f', 0.07, 0.5, 0.62, 0, 0, 0).rotateX(0.35).rotateZ(-d * 0.7).translate(d * 0.5, 0.92, -0.98)]),
      box('#ff8a1f', 0.07, 0.55, 0.6, 0, 1.15, -1.02), rod('#4a4e66', 0.24, 0.36, 0.32, 0, 0.58, -1.18, 9)],
  },
  { // a penguin dressed for the opera, in a vintage roadster
    name: ['Sir', 'Flipsworth'], short: 'FLIPSWORTH', tint: '#ff4fa8', arm: '#262b48', base: 7.6, voice: 0.95, act: { look: 0.45, nod: 0.02, sway: 0.11, bob: 0.01, rate: 3.4 },
    driver: () => [
      blob('#262b48', 0.42, 0.44, 0.34, 0, 0.98, -0.2), blob('#ffffff', 0.3, 0.34, 0.2, 0, 0.98, 0),
      blob('#262b48', 0.5, 0.48, 0.44, 0, 1.55, -0.1), ...both((d) => dot('#ffffff', 0.22, 0.27, 0.16, d * 0.17, 1.55, 0.22)), dot('#ffffff', 0.3, 0.16, 0.18, 0, 1.36, 0.2),
      ...both((d) => dot('#16161e', 0.07, 0.1, 0.06, d * 0.17, 1.6, 0.38)), hoop('#ffd84a', 0.15, 0.03, 9).translate(0.17, 1.6, 0.4), box('#ffd84a', 0.02, 0.3, 0.02, 0.32, 1.42, 0.38),
      cone('#ffb02e', 0.14, 0.34, 5, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 1.45, 0.5), ...both((d) => cone('#ff4b6b', 0.14, 0.24, 4, 0, 0, 0).rotateZ(d * Math.PI / 2).translate(d * 0.13, 1.18, 0.22)), dot('#ffffff', 0.06, 0.06, 0.06, 0, 1.18, 0.27),
      cyl('#3a2a5c', 0.5, 0.5, 0.07, 10).translate(0, 1.96, -0.12), cyl('#3a2a5c', 0.36, 0.31, 0.5, 10).translate(0, 2.23, -0.12), cyl('#ff7ab8', 0.34, 0.33, 0.12, 10).translate(0, 2.05, -0.12)],
    kart: () => [
      blob('#ff4fa8', 0.42, 0.36, 0.86, 0, 0.62, 0.6), box('#ffe9b8', 0.05, 0.05, 1.0, 0, 0.98, 0.55), rod('#f2d27a', 0.3, 0.3, 0.12, 0, 0.62, 1.36, 8), rod('#6d5a3a', 0.23, 0.23, 0.14, 0, 0.62, 1.37, 8),
      ...both((d) => [rod('#f2d27a', 0.15, 0.1, 0.2, d * 0.42, 0.84, 1.15, 8), rod('#fff6c8', 0.12, 0.12, 0.06, d * 0.42, 0.84, 1.25, 8), blob('#c9307c', 0.17, 0.22, 0.46, d * 0.62, 0.68, 0.82), blob('#c9307c', 0.17, 0.22, 0.46, d * 0.62, 0.68, -0.8), box('#ffe9b8', 0.18, 0.06, 0.8, d * 0.62, 0.42, 0)]),
      box('#ff4fa8', 0.94, 0.5, 0.5, 0, 0.72, -0.72), box('#8a5230', 0.76, 0.42, 0.32, 0, 0.78, -1.15), ...both((d) => box('#ffe9b8', 0.08, 0.44, 0.34, d * 0.22, 0.78, -1.15))],
  },
  { // a bunny with one floppy ear, in a hollowed-out carrot
    name: ['Clover'], short: 'CLOVER', tint: '#16c98f', arm: '#fbeaf2', base: 7.8, voice: 1.45, act: { look: 0.6, nod: 0, sway: 0.03, bob: 0.06, rate: 9 },
    driver: () => [
      blob('#16b886', 0.37, 0.4, 0.32, 0, 0.98, -0.2), box('#0f8f68', 0.12, 0.5, 0.06, -0.18, 1.02, 0.1), box('#0f8f68', 0.12, 0.5, 0.06, 0.18, 1.02, 0.1),
      blob('#fbeaf2', 0.5, 0.44, 0.46, 0, 1.52, -0.1), blob('#fbeaf2', 0.13, 0.42, 0.1, -0.22, 2.14, -0.14), box('#ff9ec4', 0.11, 0.5, 0.04, -0.22, 2.14, -0.04),
      blob('#fbeaf2', 0.13, 0.26, 0.1, 0.24, 1.98, -0.14), blob('#fbeaf2', 0.13, 0.25, 0.1, 0, 0, 0).rotateZ(0.75).translate(0.46, 2.0, -0.12), box('#ff9ec4', 0.1, 0.32, 0.04, 0, 0, 0).rotateZ(0.75).translate(0.45, 2.0, -0.01),
      ...[0, 1, 2, 3, 4].map((i) => dot('#ffffff', 0.08, 0.08, 0.04, 0.22 + Math.cos(i / 5 * TAU) * 0.1, 1.86 + Math.sin(i / 5 * TAU) * 0.1, 0.22)), dot('#ffd84a', 0.06, 0.06, 0.05, 0.22, 1.86, 0.27),
      dot('#ff7fae', 0.09, 0.065, 0.07, 0, 1.52, 0.36), box('#ffffff', 0.13, 0.13, 0.05, 0, 1.36, 0.33), ...both((d) => dot('#ffb8d2', 0.1, 0.07, 0.05, d * 0.32, 1.44, 0.24)), ...eyes(1.63, 0.29)],
    kart: () => [
      cone('#ff8a2a', 0.58, 2.35, 9, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 0.6, 0.3), ...[[0.05, 0.5], [0.55, 0.38], [0.98, 0.27]].map(([z, r]) => hoop('#d9640f', r - 0.03, 0.05, 9).translate(0, 0.6, z)),
      dot('#ff8a2a', 0.57, 0.5, 0.3, 0, 0.6, -0.88), ...both((d) => box('#16b886', 0.24, 0.09, 0.7, d * 0.62, 0.82, 0.82)), ...both((d) => box('#16b886', 0.24, 0.09, 0.7, d * 0.62, 0.82, -0.8)),
      ...[-0.5, 0, 0.5].map((a) => cone('#2fc24a', 0.13, 0.85, 5, 0, 0.42, 0).rotateX(-0.45).rotateZ(-a).translate(a * 0.3, 0.85, -1.05)), ...[-0.25, 0.25].map((a) => cone('#58de62', 0.1, 0.65, 5, 0, 0.32, 0).rotateX(-0.2).rotateZ(-a).translate(a * 0.4, 0.88, -1.02))],
  },
  { // a gingerbread pirate with an icing eyepatch, in a biscuit tin
    name: ['Captain', 'Crumb'], short: 'CRUMB', tint: '#19b5ad', arm: '#b9713a', base: 7.75, voice: 0.62, act: { look: 0.6, nod: 0, sway: 0.09, bob: 0.02, rate: 2.8 },
    driver: () => [
      blob('#b9713a', 0.42, 0.44, 0.24, 0, 0.98, -0.18), box('#ff8fc4', 0.86, 0.13, 0.08, 0, 0, 0).rotateZ(-0.7).translate(0, 1.0, 0.04), box('#ffd84a', 0.2, 0.18, 0.06, 0, 0, 0).rotateZ(-0.7).translate(0.02, 0.98, 0.1),
      rod('#b9713a', 0.54, 0.54, 0.3, 0, 1.58, -0.08, 12), rod('#9c5a2a', 0.5, 0.56, 0.1, 0, 1.58, -0.2, 12), hoop('#ffffff', 0.46, 0.035, 14).translate(0, 1.58, 0.08),
      dot('#ffffff', 0.13, 0.15, 0.07, -0.2, 1.64, 0.1), dot('#16161e', 0.07, 0.09, 0.06, -0.18, 1.64, 0.16),
      dot('#ff8fc4', 0.17, 0.17, 0.07, 0.2, 1.63, 0.11), box('#ff8fc4', 0.98, 0.05, 0.04, 0, 0, 0).rotateZ(-0.3).translate(0, 1.7, 0.08),
      ...[-0.24, -0.09, 0.09, 0.24].map((x) => dot('#ffffff', 0.055, 0.055, 0.05, x, 1.34 + Math.abs(x) * 0.28, 0.1)), dot('#ff4b6b', 0.07, 0.06, 0.07, 0, 1.52, 0.11),
      prep(new THREE.CylinderGeometry(0.42, 0.7, 0.3, 3), C('#5a2f1c')).scale(1.05, 1, 0.8).translate(0, 2.08, -0.1), hoop('#fff3dc', 0.62, 0.05, 3).rotateX(Math.PI / 2).rotateY(-Math.PI / 6 + Math.PI).scale(1, 1, 0.8).translate(0, 1.98, -0.1), blob('#5a2f1c', 0.32, 0.26, 0.28, 0, 2.22, -0.12), dot('#ffd84a', 0.09, 0.09, 0.05, 0, 2.16, 0.18)],
    kart: () => [
      cyl('#19b5ad', 0.76, 0.76, 0.42, 12).scale(1, 1, 1.68).translate(0, 0.66, 0.02), hoop('#f2d27a', 0.74, 0.07, 14).rotateX(Math.PI / 2).scale(1, 1, 1.68).translate(0, 0.9, 0.02), hoop('#f2d27a', 0.74, 0.04, 14).rotateX(Math.PI / 2).scale(1, 1, 1.68).translate(0, 0.54, 0.02),
      ...[[0, 0.98, 0.95, '#e0a458'], [-0.12, 1.08, 0.78, '#f3c98a'], [0.18, 1.12, 0.84, '#c98238']].map(([x, y, z, c], i) => cyl(c, 0.27, 0.27, 0.1, 9).rotateX(0.35 - i * 0.2).translate(x, y, z)), dot('#ff4b6b', 0.09, 0.06, 0.09, 0, 1.18, 0.8),
      cyl('#fff3dc', 0.04, 0.04, 1.7, 5).translate(0.4, 1.7, -1.02), box('#19b5ad', 0.05, 0.42, 0.56, 0.4, 2.26, -1.16), rod('#e0a458', 0.13, 0.13, 0.08, 0, 0, 0, 8).rotateY(Math.PI / 2).translate(0.4, 2.27, -1.16)],
  },
  { // an owl inventor behind enormous brass goggles, in a copper boiler
    name: ['Professor', 'Fizzwing'], short: 'FIZZWING', tint: '#e08a4a', arm: '#8b6b52', base: 7.85, voice: 0.8, act: { look: 1.9, nod: 0.04, sway: 0.03, bob: 0.01, rate: 4.4 },
    driver: () => [
      blob('#8b6b52', 0.4, 0.44, 0.32, 0, 0.98, -0.2), dot('#f0dcc0', 0.27, 0.32, 0.16, 0, 0.98, 0.03), dot('#8b6b52', 0.08, 0.05, 0.05, -0.09, 1.02, 0.18), dot('#8b6b52', 0.08, 0.05, 0.05, 0.1, 0.92, 0.18),
      blob('#8b6b52', 0.6, 0.46, 0.46, 0, 1.6, -0.12), dot('#f0dcc0', 0.42, 0.26, 0.2, 0, 1.46, 0.18), ...both((d) => cone('#6d5240', 0.15, 0.48, 4, 0, 0, 0).rotateZ(-d * 0.55).translate(d * 0.46, 2.06, -0.12)),
      ...both((d) => [rod('#e0a83a', 0.29, 0.24, 0.22, d * 0.27, 1.66, 0.3, 10), rod('#c8fbff', 0.21, 0.21, 0.06, d * 0.27, 1.66, 0.41, 10), dot('#16161e', 0.1, 0.12, 0.05, d * 0.24, 1.66, 0.45)]),
      hoop('#4a3226', 0.56, 0.05, 10).rotateX(Math.PI / 2).scale(1, 1, 0.82).translate(0, 1.7, -0.12), cone('#ffb02e', 0.1, 0.24, 4, 0, 0, 0).rotateX(Math.PI * 0.8).translate(0, 1.42, 0.42)],
    kart: () => [
      rod('#c4703a', 0.5, 0.5, 1.15, 0, 0.62, 0.72, 10), rod('#e0a83a', 0.53, 0.53, 0.1, 0, 0.62, 0.42, 10), rod('#e0a83a', 0.53, 0.53, 0.1, 0, 0.62, 1.05, 10), dot('#a8562a', 0.46, 0.46, 0.18, 0, 0.62, 1.28), rod('#fff6e0', 0.18, 0.18, 0.08, 0, 0.66, 1.42, 8), box('#e8283c', 0.03, 0.15, 0.05, 0.03, 0.7, 1.45),
      cyl('#e0a83a', 0.17, 0.09, 0.42, 8).translate(-0.24, 1.2, 0.95), box('#c4703a', 1.0, 0.56, 0.5, 0, 0.7, -0.82), ...both((d) => [hoop('#e0a83a', 0.24, 0.06, 8).rotateY(Math.PI / 2).translate(d * 0.58, 0.8, -0.1), cyl('#a8562a', 0.05, 0.05, 0.95, 5).translate(d * 0.36, 1.35, -1.12), dot('#8ff6ff', 0.16, 0.16, 0.16, d * 0.36, 1.92, -1.12)])],
  },
  { // a sleepy standing-stone troll with ferns for hair, on a hollow log
    name: ['Mossbert'], short: 'MOSSBERT', tint: '#8fbf4a', arm: '#8d939c', base: 7.65, voice: 0.5, act: { look: 0.35, nod: 0.13, sway: 0.05, bob: 0.02, rate: 1.1 },
    driver: () => [
      dot('#7f858e', 0.46, 0.44, 0.36, 0, 0.98, -0.18), dot('#7ea83c', 0.3, 0.14, 0.26, 0.26, 1.26, -0.16),
      cyl('#8d939c', 0.42, 0.56, 1.0, 6).scale(1, 1, 0.8).rotateZ(0.05).translate(0, 1.66, -0.14), dot('#a2a8b0', 0.44, 0.22, 0.3, 0, 1.34, 0.1),
      blob('#b0a298', 0.17, 0.15, 0.2, 0, 1.56, 0.36), box('#4a4e57', 0.34, 0.05, 0.06, 0.02, 1.32, 0.38),
      ...both((d) => [dot('#ffffff', 0.14, 0.13, 0.08, d * 0.23, 1.78, 0.27), dot('#16161e', 0.07, 0.07, 0.05, d * 0.22, 1.73, 0.34), box('#6f757e', 0.32, 0.12, 0.14, 0, 0, 0).rotateZ(-d * 0.12).translate(d * 0.23, 1.87, 0.27)]),
      dot('#7ea83c', 0.38, 0.12, 0.3, 0, 2.15, -0.14), ...[-2, -1, 0, 1, 2].flatMap((i) => [cone(i % 2 ? '#4f9a3a' : '#74c24a', 0.13, 0.44, 4, 0, 0.2, 0).rotateX(-0.25).rotateZ(-i * 0.52).translate(i * 0.12, 2.12, -0.12)])],
    kart: () => [
      rod('#8a5a34', 0.52, 0.56, 2.35, 0, 0.62, 0.05, 9), rod('#e8c48a', 0.43, 0.43, 0.06, 0, 0.62, 1.24, 9), rod('#b98850', 0.28, 0.28, 0.07, 0, 0.62, 1.26, 9), rod('#e8c48a', 0.14, 0.14, 0.08, 0, 0.62, 1.28, 7), rod('#5e3a1f', 0.4, 0.4, 0.06, 0, 0.62, -1.14, 9),
      dot('#7ea83c', 0.36, 0.1, 0.3, 0.16, 1.1, 0.8), dot('#94c24f', 0.28, 0.1, 0.36, -0.2, 1.12, -0.88), cyl('#8a5a34', 0.09, 0.13, 0.5, 6).rotateZ(0.6).translate(-0.52, 1.2, 0.62), dot('#74c24a', 0.16, 0.06, 0.12, -0.68, 1.46, 0.62),
      ...both((d) => cone('#4f9a3a', 0.12, 0.5, 4, 0, 0.25, 0).rotateX(-0.6).rotateZ(-d * 0.4).translate(d * 0.2, 1.08, -1.0))],
  },
  { // a round bee in a flying cap, piloting the best teapot
    name: ['Zuzu'], short: 'ZUZU', tint: '#bfe9ff', arm: '#3a2a22', base: 7.95, voice: 1.7, act: { look: 0.8, nod: 0.03, sway: 0.04, bob: 0.06, rate: 11 },
    driver: () => [
      blob('#ffc531', 0.44, 0.44, 0.38, 0, 1.04, -0.2), ...[0.88, 1.18].map((y) => hoop('#3a2a22', 0.38, 0.07, 9).rotateX(Math.PI / 2).scale(1, 1.2, 0.88).translate(0, y, -0.2)), hoop('#ff6fa8', 0.27, 0.09, 8).rotateX(Math.PI / 2).translate(0, 1.32, -0.14),
      blob('#ffc531', 0.5, 0.45, 0.45, 0, 1.68, -0.1), blob('#8a5230', 0.51, 0.34, 0.44, 0, 1.98, -0.25), ...both((d) => [dot('#8a5230', 0.09, 0.22, 0.14, d * 0.48, 1.66, -0.2), rod('#d9dcea', 0.15, 0.15, 0.08, 0, 0, 0, 8).rotateX(-0.75).translate(d * 0.17, 2.2, 0.08), rod('#7fe0ff', 0.1, 0.1, 0.1, 0, 0, 0, 8).rotateX(-0.75).translate(d * 0.17, 2.21, 0.09)]),
      ...eyes(1.72, 0.32, 0.19, 0.12), ...both((d) => dot('#ff8f6a', 0.1, 0.07, 0.05, d * 0.33, 1.52, 0.24)), box('#7a3410', 0.2, 0.05, 0.05, 0, 1.47, 0.31), ...both((d) => box('#7a3410', 0.05, 0.08, 0.05, d * 0.11, 1.5, 0.31)),
      ...both((d) => [cyl('#3a2a22', 0.025, 0.025, 0.34, 4).rotateZ(-d * 0.4).translate(d * 0.24, 2.3, -0.1), dot('#ff6fa8', 0.09, 0.09, 0.09, d * 0.31, 2.46, -0.1)]),
      ...both((d) => blob('#e4f8ff', 0.2, 0.46, 0.05, 0, 0, 0).rotateZ(-d * 0.75).rotateY(d * 0.35).translate(d * 0.4, 1.5, -0.62))],
    kart: () => [
      blob('#fff3e0', 0.77, 0.58, 0.98, 0, 0.72, 0), hoop('#ff6fa8', 0.56, 0.07, 14).rotateX(Math.PI / 2).scale(1, 1, 1.25).translate(0, 1.08, -0.02),
      ...both((d) => [dot('#6fb8ff', 0.05, 0.13, 0.13, d * 0.74, 0.78, 0.2), dot('#ff6fa8', 0.05, 0.1, 0.1, d * 0.72, 0.82, -0.22)]), dot('#ffd84a', 0.12, 0.12, 0.06, 0, 0.76, 0.96),
      cyl('#fff3e0', 0.1, 0.2, 0.72, 7).rotateX(0.8).translate(0, 0.92, 1.12), hoop('#ff6fa8', 0.1, 0.04, 7).rotateX(Math.PI / 2 + 0.8).translate(0, 1.17, 1.37),
      hoop('#ff6fa8', 0.3, 0.08, 10).rotateY(Math.PI / 2).translate(0, 0.85, -1.06), box('#ff6fa8', 0.7, 0.1, 0.9, 0, 0.3, 0)],
  },
];

export function create(ctx) {
  const { camera, audio, sunDisc, cycleTime } = ctx;
  const group = new THREE.Group();
  const rand = makeRand(77);
  const jit = (color, amt = 0.06) => jitter(color, amt, rand);
  const sched = makeScheduler();  // things a tap started: the host holds the camera still for these
  const own = makeScheduler();    // things the race does by itself: the camera keeps gliding
  const parts = makeParticles(group, 340);
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const mod = (a, n) => ((a % n) + n) % n;
  const mat4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), one = V(1, 1, 1);

  // ---------------------------------------------------------------- the track's centre line
  // Sampled once into arrays: position p, tangent t, side s (points left), up u. The frame is
  // built from world-up at every sample and then banked, so it can never twist or jump at the seam.
  const HALF = 3.1, N = 256;
  // Each end is a round loop, so every lane has a sane turning circle; the heights make the ride.
  const loopEnd = (heights, side) => heights.map((y, i) => {
    const a = [-128, -80, -27, 27, 80, 128][i] * Math.PI / 180;
    return V(side * (9.2 + Math.cos(a) * 8.4), y, Math.sin(a) * 8.4);
  });
  // A few rounds of neighbour averaging take the pinches out, so no lane has a sudden hairpin.
  let spine = new THREE.CatmullRomCurve3([
    V(0, 9.5, 0), ...loopEnd([6.3, 3.4, 1, 1.4, 1.6, 0.5], 1), V(0, -0.7, 0), ...loopEnd([0.3, 2, 3.6, 4.4, 5.4, 7.1], -1),
  ], true, 'centripetal').getSpacedPoints(60).slice(0, 60);
  for (let n = 0; n < 6; n++) spine = spine.map((p, i) => p.clone().multiplyScalar(0.5).addScaledVector(spine[(i + 1) % 60], 0.25).addScaledVector(spine[(i + 59) % 60], 0.25));
  const curve = new THREE.CatmullRomCurve3(spine, true, 'centripetal');
  curve.arcLengthDivisions = 800;
  const LEN = curve.getLength();
  const track = { p: [], t: [], s: [], u: [], k: [] };
  {
    const UP = V(0, 1, 0), raw = [];
    for (let i = 0; i < N; i++) { track.p.push(curve.getPointAt(i / N)); track.t.push(curve.getTangentAt(i / N).normalize()); }
    for (let i = 0; i < N; i++) {
      const s0 = V().crossVectors(UP, track.t[i]).normalize();
      raw.push(V().subVectors(track.t[(i + 1) % N], track.t[(i + N - 1) % N]).dot(s0) / (2 * LEN / N));
    }
    for (let i = 0; i < N; i++) {
      let k = 0;
      for (let j = -9; j <= 9; j++) k += raw[mod(i + j, N)] / 19;
      const bank = Math.max(-0.42, Math.min(0.42, k * 3.4));
      const s0 = V().crossVectors(UP, track.t[i]).normalize(), u0 = V().crossVectors(track.t[i], s0);
      track.k.push(k);
      track.u.push(u0.clone().multiplyScalar(Math.cos(bank)).addScaledVector(s0, Math.sin(bank)));
      track.s.push(V().crossVectors(track.u[i], track.t[i]).normalize());
    }
  }
  const KEYS = ['p', 't', 's', 'u'];
  const frame = () => ({ p: V(), t: V(), s: V(), u: V(), k: 0 });
  function trackAt(dist, o) {
    const f = mod(dist, LEN) / LEN * N, i = Math.floor(f) % N, j = (i + 1) % N, a = f - Math.floor(f);
    for (const key of KEYS) o[key].lerpVectors(track[key][i], track[key][j], a);
    o.k = lerp(track.k[i], track.k[j], a);
    return o;
  }
  const at = (o, off, h, v) => v.copy(o.p).addScaledVector(o.s, off).addScaledVector(o.u, h);
  // where along the lap is the point nearest to v (used for taps and to place things)
  function nearestDist(v) {
    let best = 1e9, bi = 0;
    for (let i = 0; i < N; i++) { const d = v.distanceToSquared(track.p[i]); if (d < best) { best = d; bi = i; } }
    return bi / N * LEN;
  }

  // ---------------------------------------------------------------- track mesh (one draw call)
  // The texture holds the seven bands plus an eighth pale column for the rails. It stores linear
  // values itself, because sRGB textures lose their mipmaps on WebGL 1.
  function makeTrackTexture() {
    const W = 128, H = 64, data = new Uint8Array(W * H * 4), cols = [...BANDS, '#f4f2ff'].map(C);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const b = Math.floor(x / 16), rail = b === 7, c = cols[b];
      const wave = 0.5 + 0.5 * Math.sin((y / H + (rail ? 0 : x / 112 * 0.5)) * TAU);
      let k = rail ? (y % 32 < 16 ? 1 : 0.42) : 0.7 + 0.3 * wave, w = rail ? 0 : wave * wave * wave * 0.22;
      if (!rail && x % 16 === 0 && b > 0) w = Math.max(w, 0.35);              // thin light seam between bands
      const i = (y * W + x) * 4;
      data[i] = 255 * lerp(c.r * k, 1, w); data[i + 1] = 255 * lerp(c.g * k, 1, w); data[i + 2] = 255 * lerp(c.b * k, 1, w); data[i + 3] = 255;
    }
    const t = new THREE.DataTexture(data, W, H);
    t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.needsUpdate = true;
    return t;
  }
  const SEG = 180, REPEAT = 12;
  const trackMat = new THREE.MeshBasicMaterial({ map: makeTrackTexture(), vertexColors: true, side: THREE.DoubleSide, fog: false });
  // cross-section strips: [offset, height, u] -> [offset, height, u], brightness
  const E = 0.32, RAIL = 0.94;
  const STRIPS = [
    // the road itself is split four ways: on a twisting bank one wide strip would fold visibly
    ...[0, 1, 2, 3].map((i) => [i, i + 1].map((j) => [HALF * (1 - j / 2), 0, 0.004 + 0.867 * j / 4]).concat(1)),
    [[-HALF, 0, RAIL], [-HALF - E, 0.5, RAIL], 1],
    [[-HALF - E, 0.5, RAIL], [-HALF - E, -0.35, RAIL], 0.8],
    [[-HALF - E, -0.35, 0.871], [HALF + E, -0.35, 0.004], 0.4],
    [[HALF + E, -0.35, RAIL], [HALF + E, 0.5, RAIL], 0.8],
    [[HALF + E, 0.5, RAIL], [HALF, 0, RAIL], 1],
  ];
  const trackGeo = new THREE.BufferGeometry();
  const baseGlow = [], ringOf = [];
  {
    const pos = [], uv = [], col = [], idx = [], o = frame(), v = V();
    for (const [a, b, glow] of STRIPS) {
      const base = pos.length / 3;
      for (let i = 0; i <= SEG; i++) {
        trackAt(i / SEG * LEN, o);
        for (const e of [a, b]) { at(o, e[0], e[1], v); pos.push(v.x, v.y, v.z); uv.push(e[2], i / SEG * REPEAT); col.push(glow, glow, glow); baseGlow.push(glow); ringOf.push(i); }
        if (i < SEG) { const q = base + i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      }
    }
    trackGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    trackGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    trackGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    trackGeo.setIndex(idx);
  }
  const trackMesh = new THREE.Mesh(trackGeo, trackMat);
  group.add(trackMesh);

  // A ring of light running both ways round the track from where it was touched.
  const pulses = [], ring = new Float32Array(SEG + 1);
  function stepPulses(dt) {
    if (!pulses.length) return;
    for (let i = pulses.length - 1; i >= 0; i--) if ((pulses[i].t += dt / 2.4) >= 1) pulses.splice(i, 1);
    const c = trackGeo.attributes.color;
    ring.fill(0);
    for (const p of pulses) for (let i = 0; i <= SEG; i++) {
      const d = Math.abs(mod(i / SEG * LEN - p.s + LEN / 2, LEN) - LEN / 2) - p.t * LEN / 2;
      ring[i] += Math.exp(-d * d / 5) * (1.6 - p.t);
    }
    for (let i = 0; i < c.count; i++) {
      const dim = pulses.length ? 0.72 : 1, g = baseGlow[i] * (dim + ring[ringOf[i]] * 1.5);
      c.setXYZ(i, g, g, g);
    }
    c.needsUpdate = true;
  }

  // Flat shapes painted on the road follow its curve: build them from (distance, offset) corners.
  function roadQuads(list) { // [[s0,o0],[s1,o1],[s2,o2],[s3,o3],color]
    const pos = [], col = [], o = frame(), v = V();
    for (const q of list) for (const i of [0, 1, 2, 0, 2, 3]) { at(trackAt(q[i][0], o), q[i][1], 0.05, v); pos.push(v.x, v.y, v.z); col.push(q[4].r, q[4].g, q[4].b); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  }
  const paintMat = () => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false });

  // ---------------------------------------------------------------- start arch, position board, chequered line
  const START = nearestDist(V(9.2, 1.6, 8.4));
  const startF = trackAt(START, frame());
  const PADS = [V(16, 0.5, -0.4), V(-9.5, 2, -8), V(-15.5, 4.4, 4)].map(nearestDist);
  { // everything painted on the road that never changes: the line and the dark part of the pads
    const q = [], w = HALF * 2 / 8;
    for (let r = 0; r < 3; r++) for (let i = 0; i < 8; i++) {
      const s = START + (r - 1.5) * 0.55, o = -HALF + i * w;
      q.push([[s, o], [s + 0.55, o], [s + 0.55, o + w], [s, o + w], C((i + r) % 2 ? '#ffffff' : '#14142a')]);
    }
    for (const s of PADS) for (let a = 0; a < 7; a++) { const b = s - 1.75 + a * 0.5; q.push([[b, -1.5], [b + 0.5, -1.5], [b + 0.5, 1.5], [b, 1.5], C('#241c55')]); }
    group.add(new THREE.Mesh(roadQuads(q), paintMat()));
  }
  const BEAM = 7.3; // high enough for a kart riding a cloud
  const arch = new THREE.Group();
  arch.position.copy(startF.p);
  arch.rotation.y = Math.atan2(startF.t.x, startF.t.z);
  group.add(arch);
  const lampGeo = mergeGeometries([-1.7, 0, 1.7].map((x) => prep(new THREE.IcosahedronGeometry(0.46, 1), C('#333344')).translate(x, BEAM - 0.85, 0)));
  {
    const X = HALF + 0.8, bits = [];
    for (const sx of [-1, 1]) {
      for (let i = 1; i < 9; i++) bits.push(box(i % 2 ? '#ffffff' : BANDS[(i - 1) % 7], 0.55, 1.05, 0.55, sx * X, -1.1 + i * 1.05, 0));
      bits.push(cone('#ffd84a', 0.55, 1, 4, sx * X, 8.35, 0), dot('#ff4fa8', 0.2, 0.2, 0.2, sx * X, 8.95, 0));
    }
    const wide = X * 2 - 0.55, beam = new THREE.BoxGeometry(wide, 1.1, 0.5, 12, 2, 1).translate(0, BEAM, 0);
    bits.push(paint(prep(beam), (c) => ((Math.floor(c.x / (wide / 12) + 50) + Math.floor((c.y - BEAM + 0.55) / 0.55)) % 2 ? C('#ffffff') : C('#1a1a36'))));
    bits.push(tube('#ffd84a', 0.12, 0.16, 0.7, 0, BEAM + 0.85, 0));
    arch.add(mesh(mergeGeometries(bits), flatMat, false), new THREE.Mesh(lampGeo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  }
  function setLamps(a, b, c) {
    const attr = lampGeo.attributes.color, per = attr.count / 3;
    [a, b, c].forEach((hex, l) => { const col = C(hex); for (let i = 0; i < per; i++) attr.setXYZ(l * per + i, col.r, col.g, col.b); });
    attr.needsUpdate = true;
  }
  const OFF = '#3a3a55';
  const green = () => setLamps('#3fdc55', '#3fdc55', '#3fdc55');
  green();

  // Canvas pictures that are only redrawn when their words change: speech bubbles, the big sign
  // over the arch, and the position board (which turns to face whoever is looking).
  function canvasMap() {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 128;
    const map = new THREE.CanvasTexture(cv);
    map.colorSpace = THREE.SRGBColorSpace;
    map.generateMipmaps = false; map.minFilter = THREE.LinearFilter;
    return { g: cv.getContext('2d'), map };
  }
  const round = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  function makeTag() {
    const { g, map } = canvasMap();
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, fog: false, depthWrite: false, depthTest: false }));
    s.renderOrder = 3; s.visible = false;
    group.add(s);
    return {
      s, kart: null, t: 0, life: 0,
      say(lines, fg, bg, edge) {
        g.clearRect(0, 0, 256, 128);
        round(g, 5, 5, 246, 98, 34); g.fillStyle = bg; g.fill(); g.lineWidth = 7; g.strokeStyle = edge; g.stroke();
        g.fillStyle = edge; g.beginPath(); g.moveTo(106, 102); g.lineTo(128, 127); g.lineTo(150, 102); g.fill();
        g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
        let px = lines.length > 1 ? 42 : 52;
        const fit = () => { g.font = `bold ${px}px sans-serif`; return Math.max(...lines.map((l) => g.measureText(l).width)); };
        while (fit() > 216 && px > 18) px -= 2;
        lines.forEach((l, i) => g.fillText(l, 128, 56 + (i - (lines.length - 1) / 2) * 43));
        map.needsUpdate = true;
      },
    };
  }
  const tags = [makeTag(), makeTag(), makeTag()], sign = makeTag();
  sign.s.position.copy(startF.p); sign.s.position.y += 13;
  const boardArt = canvasMap();
  const board = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 2.8), new THREE.MeshBasicMaterial({ map: boardArt.map, transparent: true, fog: false }));
  board.position.copy(startF.p); board.position.y += BEAM + 2.45;
  group.add(board);

  // ---------------------------------------------------------------- boost pads
  const pads = PADS.map((s, i) => {
    const arrows = [];
    for (let a = 0; a < 3; a++) for (const d of [-1, 1]) {
      const b = s - 1.35 + a * 0.95;
      arrows.push([[b, d * 1.25], [b + 0.5, d * 1.25], [b + 1.15, 0], [b + 0.65, 0], C('#ffffff')]);
    }
    const g = roadQuads(arrows), p = g.attributes.position, f = trackAt(s, frame());
    for (let k = 0; k < p.count; k++) p.setXYZ(k, p.getX(k) + f.u.x * 0.08, p.getY(k) + f.u.y * 0.08, p.getZ(k) + f.u.z * 0.08);
    const chev = new THREE.Mesh(g, paintMat());
    group.add(chev);
    return { i, s, chev, pos: f.p.clone(), up: f.u.clone(), charged: 0, flash: 0 };
  });

  // ---------------------------------------------------------------- karts and drivers
  // Two draws each: the kart, and the driver, who leans and looks about on the seat. Wheels and
  // arms are one instanced draw for the whole field.
  const NK = CAST.length, LANE = 1.92, SIZE = 0.94, SEAT = V(0, 0.75, -0.15);
  const HIST = 64;
  const karts = CAST.map((d, i) => {
    const obj = new THREE.Group();
    const dark = '#2a2c3e';
    obj.add(mesh(mergeGeometries([box(dark, 0.98, 0.16, 2.0, 0, 0.32, 0), hoop('#4a4e66', 0.2, 0.045, 8).rotateX(0.5).translate(0, 1.06, 0.36), ...d.kart()]), flatMat, false));
    const driver = mesh(mergeGeometries(d.driver()).translate(-SEAT.x, -SEAT.y, -SEAT.z), flatMat, false);
    driver.position.copy(SEAT);
    obj.add(driver);
    obj.scale.setScalar(SIZE);
    group.add(obj);
    const off = ((i % 3) - 1) * LANE;
    return {
      i, d, obj, driver, act: d.act, tint: C(d.tint), base: d.base, s: START + 4 + i * 6.4, v: d.base, off, lane: off,
      phase: rand() * TAU, boost: 0, kick: 0, h: 0, spin: 0, pitch: 0, steer: 0, roll: 0, wheel: 0, think: rand(), rank: i, room: 4.4,
      trail: 0, from: 0, hs: new Float64Array(HIST), ho: new Float32Array(HIST), hh: new Float32Array(HIST), hn: 0,
      drift: 0, slide: 0, slideIn: 1 + rand() * 4, look: 0, lookTo: 0, lookIn: rand() * 3, cheer: 0, arm: 0, lean: 0,
      item: 0, use: 0, shield: 0, cannon: 0, shots: 0, wob: 0, over: false, fly: 0, flyT: 0,
    };
  });

  // the caps are two-tone so you can see them turn, and tinted to match the kart
  const wheelGeo = prep(new THREE.CylinderGeometry(0.34, 0.34, 0.26, 10).rotateZ(Math.PI / 2));
  paint(wheelGeo, (c) => (Math.abs(c.x) > 0.12 ? (Math.floor((Math.atan2(c.z, c.y) + Math.PI) / TAU * 5) % 2 ? C('#ffffff') : C('#8c90a8')) : C('#1d1e2a')));
  const wheels = new THREE.InstancedMesh(wheelGeo, flatMat, NK * 4);
  const WHEEL_AT = [V(-0.62, 0.34, 0.82), V(0.62, 0.34, 0.82), V(-0.64, 0.34, -0.8), V(0.64, 0.34, -0.8)];
  // an arm hangs from the shoulder along +y, with the hand at the far end
  const arms = new THREE.InstancedMesh(mergeGeometries([cyl('#e4e4ee', 0.085, 0.11, 0.42, 5).translate(0, 0.2, 0), dot('#ffffff', 0.13, 0.13, 0.13, 0, 0.47, 0)]), flatMat, NK * 2);
  // soft disc on the road under each kart: a shadow by day, neon underglow at night
  const discs = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false, fog: false }), NK);
  for (const m of [wheels, arms, discs]) { m.frustumCulled = false; group.add(m); }
  karts.forEach((k, i) => {
    discs.setColorAt(i, C('#000000'));
    for (let w = 0; w < 4; w++) wheels.setColorAt(i * 4 + w, k.tint.clone().lerp(C('#ffffff'), 0.45));
    for (let a = 0; a < 2; a++) arms.setColorAt(i * 2 + a, C(k.d.arm));
  });

  // a gold cup bobs over whoever is winning
  const cup = mesh(mergeGeometries([
    cyl('#ffd84a', 0.42, 0.2, 0.52, 9).translate(0, 0.62, 0), cyl('#ffe98a', 0.46, 0.44, 0.1, 9).translate(0, 0.9, 0), cyl('#e0a83a', 0.07, 0.07, 0.25, 6).translate(0, 0.26, 0),
    cyl('#7a3df0', 0.26, 0.3, 0.18, 8).translate(0, 0.08, 0), ...both((d) => hoop('#e0a83a', 0.17, 0.045, 8).translate(d * 0.44, 0.66, 0)),
  ]), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false, emissive: C('#8a5a10'), emissiveIntensity: 0.6 }), false);
  group.add(cup);

  // ---------------------------------------------------------------- power-ups
  // Glass prisms float over the lanes. Bursting one splits it into rainbow light and gives the
  // kart one of four surprises: 1 bubble shield, 2 confetti cannon, 3 jelly puddle, 4 lift cloud.
  // Racers use theirs a moment later; while they wait it hovers behind the seat as a tiny prism.
  const SHIELD = 1, CANNON = 2, JELLY = 3, CLOUD = 4;
  const prismGeo = prep(new THREE.CylinderGeometry(0.62, 0.62, 1.25, 3, 7));
  paint(prismGeo, (c) => { const b = Math.max(0, Math.min(6, Math.floor((c.y + 0.625) / 1.25 * 7))); return Math.abs(c.y) > 0.62 ? C('#ffffff') : C(BANDS[b]).lerp(C('#ffffff'), Math.abs(Math.atan2(c.x, c.z)) < 1 ? 0.55 : c.x > 0 ? 0.3 : 0.12); });
  const prisms = [0.1, 0.27, 0.46, 0.66, 0.85].map((f, i) => {
    const s = START + f * LEN, off = [0, LANE, -LANE, LANE, -LANE][i], q = trackAt(s, frame());
    return { i, s, off, pos: at(q, off, 1.55, V()), up: q.u.clone(), gone: 0, size: 1, spin: i };
  });
  const prismMesh = new THREE.InstancedMesh(prismGeo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), prisms.length + NK);
  prismMesh.frustumCulled = false;
  group.add(prismMesh);

  // pools for the effects; an empty pool is hidden and costs nothing
  const pool = (geo, mat, n) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.visible = false; m.count = 0; group.add(m); return m; };
  const glass = (opacity) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, transparent: true, opacity, depthWrite: false, fog: false, emissive: C('#ffffff'), emissiveIntensity: 0.18 });
  const shields = pool(paint(prep(new THREE.IcosahedronGeometry(1, 2)), (c) => C(BANDS[Math.floor((c.y * 0.5 + 0.5) * 9 + c.x * 1.5 + 14) % 7]).lerp(C('#ffffff'), 0.22)), glass(0.4), NK);
  const cannons = pool(mergeGeometries([
    cyl('#ff4fa8', 0.42, 0.2, 0.3, 9).translate(0, 0.55, 0), cyl('#ffe135', 0.2, 0.17, 0.12, 9).translate(0, 0.34, 0), cyl('#27c8f5', 0.17, 0.12, 0.28, 9).translate(0, 0.14, 0), hoop('#ffffff', 0.42, 0.06, 10).rotateX(Math.PI / 2).translate(0, 0.7, 0), cyl('#fff6c8', 0.36, 0.36, 0.02, 9).translate(0, 0.69, 0),
  ]), flatMat, 4);
  const jellies = pool(mergeGeometries([
    paint(prep(new THREE.IcosahedronGeometry(1, 1)).scale(0.95, 0.3, 1.1), (c) => jit(C(c.y > 0.12 ? '#c8ff6a' : '#7fe04a'), 0.08)),
    ...[[0.75, 0.6, 0.3], [-0.8, 0.45, 0.25], [0.6, -0.85, 0.22], [-0.65, -0.75, 0.3]].map(([x, z, r]) => dot('#98ec55', r, 0.12, r, x, 0.02, z)),
    dot('#ff6fa8', 0.13, 0.13, 0.13, 0.2, 0.26, 0.2), dot('#ff8a1f', 0.13, 0.13, 0.13, -0.3, 0.24, -0.25), dot('#ffffff', 0.16, 0.05, 0.1, -0.25, 0.27, 0.35),
  ]), glass(0.86), 4);
  const clouds = pool(mergeGeometries([[0, 0, 1.0, 0.62], [0, -0.1, 0, 0.8], [0, 0, -0.95, 0.66], [0.5, 0.05, 0.5, 0.5], [-0.5, 0.05, 0.45, 0.5], [0.52, 0, -0.5, 0.52], [-0.52, 0, -0.45, 0.52]]
    .map(([x, y, z, r], i) => blob(i % 2 ? '#ffffff' : '#ffe6f4', r, r * 0.62, r, x, y, z))), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false, emissive: C('#ffffff'), emissiveIntensity: 0.25 }), 1);
  const puddles = [0, 1, 2, 3].map(() => ({ s: 0, off: 0, life: 0, jig: 0 }));
  let puddleAt = 0, flyer = null;

  // ---------------------------------------------------------------- rainbow trails (one mesh, a slot per kart)
  const ROWS = 15, STEP = 0.55, SLOT = 7 * ROWS * 6;
  const trailGeo = new THREE.BufferGeometry();
  {
    const col = [], idx = [];
    for (let k = 0; k < NK; k++) for (let b = 0; b < 7; b++) {
      const c = C(BANDS[b]), base = col.length / 3;
      for (let r = 0; r < ROWS; r++) {
        col.push(c.r, c.g, c.b, c.r, c.g, c.b);
        if (r < ROWS - 1) { const q = base + r * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      }
    }
    trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(col.length), 3));
    trailGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    trailGeo.setIndex(idx);
  }
  const trails = new THREE.Mesh(trailGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
  trails.frustumCulled = false;
  trails.visible = false;
  group.add(trails);
  const tf = frame();
  function remember(k) { // where this kart has been, a sample every quarter unit, in a ring buffer
    const last = (k.hn + HIST - 1) % HIST;
    if (k.hn && k.s - k.hs[last] < 0.25) return;
    const n = k.hn % HIST;
    k.hs[n] = k.s; k.ho[n] = k.off; k.hh[n] = k.h; k.hn++;
    if (k.hn >= HIST * 2) k.hn -= HIST;
  }
  function stepTrails() {
    let live = false;
    for (const k of karts) if (k.trail > 0) live = true;
    trails.visible = live;
    if (!live) return;
    const a = trailGeo.attributes.position.array;
    for (const k of karts) {
      const start = k.i * SLOT;
      if (k.trail <= 0) { a.fill(0, start, start + SLOT); continue; }
      const oldest = Math.max(0, k.hn - HIST);
      let hi = k.hn - 1;
      for (let r = 0; r < ROWS; r++) {
        const want = Math.max(k.s - 1.1 - r * STEP, k.from, k.hs[oldest % HIST]);
        while (hi > oldest && k.hs[hi % HIST] > want) hi--;
        const e = hi % HIST, last = hi + 1 >= k.hn, s1 = last ? k.s : k.hs[(hi + 1) % HIST];
        const f = s1 > k.hs[e] ? clamp01((want - k.hs[e]) / (s1 - k.hs[e])) : 0;
        const off = lerp(k.ho[e], last ? k.off : k.ho[(hi + 1) % HIST], f), h = lerp(k.hh[e], last ? k.h : k.hh[(hi + 1) % HIST], f);
        const rad = 0.72 * Math.pow(1 - r / (ROWS - 1), 0.6) * Math.min(k.trail * 2, 1);
        trackAt(want, tf);
        for (let b = 0; b < 7; b++) for (let q = 0; q < 2; q++) {
          const phi = Math.PI * (b + q) / 7, x = off + Math.cos(phi) * rad, y = h + 0.12 + Math.sin(phi) * rad * 1.35;
          const o = start + (b * ROWS * 2 + r * 2 + q) * 3;
          a[o] = tf.p.x + tf.s.x * x + tf.u.x * y; a[o + 1] = tf.p.y + tf.s.y * x + tf.u.y * y; a[o + 2] = tf.p.z + tf.s.z * x + tf.u.z * y;
        }
      }
    }
    trailGeo.attributes.position.needsUpdate = true;
  }

  // ---------------------------------------------------------------- racing
  // Two rules make contact impossible: a kart may only advance to within its room of anyone it
  // overlaps sideways, and may only slide sideways if that would not put it next to someone that close.
  // Only the one kart riding the lift cloud (k.over) is exempt, because it is above everybody.
  // Distances run along the centre line, but the inside lane of a bend is a quarter shorter, so the
  // room a kart needs (k.room, set in placeKart) grows there.
  const GAP = 3.7, WIDE = 1.75;
  const FLY = 2.95, HEADS = 2.45; // how high the cloud lifts; the height that clears everyone's head
  const ahead = (a, b) => mod(b.s - a.s + LEN / 2, LEN) - LEN / 2; // signed distance from a to b
  let pace = 1, gather = false, middle = 0; // the 3-2-1 slows the leaders and lets the rest close up
  function laneClear(k, lane) {
    for (const o of karts) {
      if (o === k || o.over !== k.over || (Math.abs(o.off - lane) >= WIDE && Math.abs(o.lane - lane) >= WIDE)) continue;
      const d = ahead(k, o);
      if (d < 5.9 && d > -5.3 - Math.max(0, o.v - k.v) * 0.7) return false;
    }
    return true;
  }
  // which side has company: -1, 1, or 0 for nobody within `reach` along the road
  function company(k, reach) {
    for (const o of karts) if (o !== k && o.over === k.over && Math.abs(ahead(k, o)) < reach + Math.abs(o.v - k.v) * 0.5) return o.off > k.off ? 1 : -1;
    return 0;
  }
  function race(k, dt, t) {
    const boosting = k.boost > 0;
    k.boost = Math.max(0, k.boost - dt);
    k.kick = Math.max(0, k.kick - dt);
    // everyone has good and bad spells, and the field is gently pulled together, so the lead changes hands
    const pull = Math.max(-0.28, Math.min(0.4, (middle - k.s) / 70));
    let want = k.base * (1 + 0.24 * Math.sin(t * (0.3 + k.i * 0.037) + k.phase) + pull);
    if (k.shield > 0) want *= 1.1;
    if (k.wob > 0) want *= 0.65;
    if (k.kick > 0) want = 11.5;
    if (k.over) want = 14;
    if (boosting) want = 17;
    want *= gather ? pace * (1 + Math.max(-0.6, Math.min(2.4, (middle + 8 - k.s) / 14))) : pace;
    k.v += (want - k.v) * (1 - Math.exp(-dt * (boosting ? 5 : 2)));

    // someone slower in front of us? move over, trying the neighbouring lanes
    k.think -= dt;
    if (k.think <= 0 && Math.abs(k.off - k.lane) < 0.1) {
      k.think = 0.25;
      let slow = false;
      for (const o of karts) if (o !== k && o.over === k.over && Math.abs(o.off - k.lane) < WIDE) { const d = ahead(k, o); if (d > 0 && d < 5.2 + k.v * 0.35 && o.v < want + 0.2) slow = true; }
      for (const p of puddles) if (p.life > 0 && !k.over && k.shield <= 0 && Math.abs(p.off - k.lane) < 1 && k.i % 3) { const d = mod(p.s - k.s, LEN); if (d > 1 && d < 7) slow = true; } // most spot the jelly
      if (slow) {
        const first = Math.random() < 0.5 ? LANE : -LANE;
        if (Math.abs(k.lane + first) < LANE + 0.1 && laneClear(k, k.lane + first)) k.lane += first;
        else if (Math.abs(k.lane - first) < LANE + 0.1 && laneClear(k, k.lane - first)) k.lane -= first;
      }
    }
    // sideways
    const move = Math.sign(k.lane - k.off) * Math.min(Math.abs(k.lane - k.off), (boosting ? 6 : 3) * dt), next = k.off + move;
    let blocked = false;
    for (const o of karts) if (o !== k && o.over === k.over && Math.abs(ahead(k, o)) < Math.max(k.room, o.room) && Math.abs(next - o.off) < WIDE && Math.abs(next - o.off) < Math.abs(k.off - o.off)) blocked = true;
    if (!blocked) k.off = next;
    else k.lane = Math.max(-1, Math.min(1, Math.round(k.off / LANE))) * LANE;
    // forwards
    let step = k.v * dt;
    for (const o of karts) {
      if (o === k || o.over !== k.over || Math.abs(o.off - k.off) >= WIDE) continue;
      const d = ahead(k, o), room = Math.max(k.room, o.room);
      if (d > 0 && d - step < room) { step = Math.max(0, d - room); k.v = Math.min(k.v, Math.max(o.v, 0.5)); }
    }
    const before = k.s;
    k.s += step;
    k.wheel += step / 0.34;
    if (!k.over) for (const p of pads) if (Math.floor((before - p.s) / LEN) !== Math.floor((k.s - p.s) / LEN) && Math.abs(k.off) < 2) {
      if (p.charged > 0) { p.charged = 0; boostKart(k.i); } else { k.kick = 0.9; p.flash = Math.max(p.flash, 0.5); }
    }
    const steer = blocked ? 0 : move / Math.max(dt, 1e-3);
    k.steer += (steer - k.steer) * (1 - Math.exp(-dt * 8));
  }

  // The order, best first; kept sorted in place. The board is redrawn only when its words change.
  const order = karts.slice();
  let orderIn = 0, boardIn = 0, boardKey = '', nextLine = 0;
  function stepOrder(dt) {
    if ((orderIn -= dt) <= 0) {
      orderIn = 0.2;
      middle = 0;
      for (const k of karts) middle += k.s / NK;
      for (let i = 1; i < NK; i++) for (let j = i; j > 0 && order[j].s > order[j - 1].s; j--) { const o = order[j]; order[j] = order[j - 1]; order[j - 1] = o; }
      for (let i = 0; i < NK; i++) order[i].rank = i;
    }
    if ((boardIn -= dt) <= 0) { boardIn = 0.8; drawBoard(); }
  }
  function drawBoard() {
    const key = order[0].i + '-' + order[1].i + '-' + order[2].i;
    if (key === boardKey) return;
    boardKey = key;
    const { g, map } = boardArt;
    g.clearRect(0, 0, 256, 128);
    round(g, 3, 3, 250, 122, 18); g.fillStyle = '#1b1444'; g.fill(); g.lineWidth = 6; g.strokeStyle = '#ffd84a'; g.stroke();
    g.textBaseline = 'middle';
    for (let i = 0; i < 3; i++) {
      const y = 27 + i * 37;
      g.fillStyle = order[i].d.tint; g.beginPath(); g.arc(31, y, 15, 0, TAU); g.fill();
      g.fillStyle = '#1b1444'; g.font = 'bold 24px sans-serif'; g.textAlign = 'center'; g.fillText(String(i + 1), 31, y + 2);
      g.fillStyle = i ? '#ffffff' : '#ffe98a'; g.textAlign = 'left'; g.font = 'bold 29px sans-serif'; g.fillText(order[i].d.short, 54, y + 2, 188);
    }
    map.needsUpdate = true;
  }

  // ---------------------------------------------------------------- placing a kart, its wheels, its driver
  const kf = frame(), up = V(), wp = V(), eul = new THREE.Euler(), wm = new THREE.Matrix4(), wq = new THREE.Quaternion();
  const SPARKS = { color: CONFETTI, speed: 1.3, up: 1.8, size: 0.13, life: 0.4, g: 4 };
  function placeKart(k, dt, t) {
    trackAt(k.s, kf);
    k.room = GAP / Math.max(0.6, 1 - Math.max(0, kf.k * k.off));
    at(kf, k.off, k.h + 0.02, k.obj.position);
    mat4.makeBasis(kf.s, kf.u, kf.t);
    k.obj.quaternion.setFromRotationMatrix(mat4);
    // Drifting: now and then, on a bend, with nobody alongside, the tail hangs out and throws sparks.
    if ((k.slideIn -= dt) <= 0) { if (k.slide) { k.slide = 0; k.slideIn = 2 + Math.random() * 4; } else { k.slide = 1; k.slideIn = 1.3 + Math.random() * 1.2; } }
    const bend = Math.abs(kf.k) > 0.07 && k.h < 0.05 && pace > 0.8 && Math.abs(k.steer) < 1 && !company(k, 6.2);
    k.drift += ((k.slide && bend ? 1 : 0) - k.drift) * (1 - Math.exp(-dt * 8));
    if (k.drift > 0.5 && Math.random() < dt * 26) {
      const side = kf.k > 0 ? -0.66 : 0.66;
      wp.set(side, 0.12, -0.95).applyMatrix4(k.obj.matrix);
      parts.emit(1, wp.x, wp.y, wp.z, SPARKS);
    }
    // lean the body into the corner, nose towards where we are steering
    k.wob = Math.max(0, k.wob - dt);
    const w = Math.min(k.wob, 1), jig = Math.sin(t * 19 + k.i) * w;
    k.roll += (Math.max(-0.16, Math.min(0.16, -kf.k * 1.1 - k.steer * 0.03)) - k.roll) * (1 - Math.exp(-dt * 6));
    const yaw = Math.max(-0.17, Math.min(0.17, k.steer * 0.06)) + kf.k * 0.5 + Math.sign(kf.k) * k.drift * 0.26;
    k.obj.quaternion.multiply(quat.setFromEuler(eul.set(k.pitch, yaw + k.spin, k.roll + jig * 0.1)));
    k.obj.scale.set(SIZE * (1 + jig * 0.05), SIZE * (1 - jig * 0.13), SIZE);
    stepDriver(k, dt, t);
    k.obj.updateMatrix();
    for (let i = 0; i < 4; i++) {
      eul.set(k.wheel, i < 2 ? k.steer * 0.09 + kf.k * 1.6 - Math.sign(kf.k) * k.drift * 0.6 : 0, 0, 'YXZ');
      wm.compose(WHEEL_AT[i], wq.setFromEuler(eul), one).premultiply(k.obj.matrix);
      wheels.setMatrixAt(k.i * 4 + i, wm);
    }
    eul.order = 'XYZ';
    k.driver.updateMatrix();
    for (let i = 0; i < 2; i++) { // reaching for the steering wheel, or up in the air and waving
      const d = i ? 1 : -1, wave = Math.sin(t * 13 + i * 2.2 + k.i) * 0.35 * k.arm;
      eul.set(lerp(1.5, 0.12, k.arm), 0, d * lerp(0.42, -0.5, k.arm) + wave);
      wm.compose(wp.set(d * 0.4, 0.42, 0.02), wq.setFromEuler(eul), one).premultiply(k.driver.matrix).premultiply(k.obj.matrix);
      arms.setMatrixAt(k.i * 2 + i, wm);
    }
    const sc = 1 - k.h * 0.15;
    mat4.makeBasis(kf.s, kf.u, kf.t).scale(up.set(1.05 * sc, 1, 1.75 * sc)).setPosition(at(kf, k.off, 0.09, wp));
    discs.setMatrixAt(k.i, mat4);
  }
  // Each driver has their own way of sitting: see act in CAST.
  function stepDriver(k, dt, t) {
    const a = k.act, D = k.driver;
    k.cheer = Math.max(0, k.cheer - dt);
    k.arm += ((k.cheer > 0 ? 1 : 0) - k.arm) * (1 - Math.exp(-dt * 10));
    if ((k.lookIn -= dt) <= 0) { // glance at a neighbour, or somewhere of our own
      k.lookIn = 0.8 + Math.random() * 2.4;
      const side = company(k, 3.5);
      k.lookTo = side ? side * a.look : Math.random() < 0.45 ? 0 : (Math.random() * 2 - 1) * a.look;
      if (a.steps) k.lookTo = Math.round(k.lookTo * a.steps) / a.steps;
    }
    k.look += (k.lookTo * (1 - k.arm) - k.look) * (1 - Math.exp(-dt * (a.steps ? 22 : 6)));
    const beat = Math.sin(t * a.rate + k.phase), hop = Math.abs(Math.sin(t * 9 + k.phase)) * k.arm;
    k.lean += (Math.max(-0.3, Math.min(0.3, -kf.k * 1.4 - k.steer * 0.07 - Math.sign(kf.k) * k.drift * 0.12)) - k.lean) * (1 - Math.exp(-dt * 5));
    D.rotation.set((a.nod * (1 + beat)) * (1 - k.arm) - k.arm * 0.06, k.look, k.lean + a.sway * beat);
    D.position.y = SEAT.y + a.bob * Math.abs(beat) + hop * 0.12;
    D.scale.set(1 - hop * 0.04, 1 + hop * 0.07, 1);
  }

  const flyerNear = (k) => flyer && flyer !== k && Math.abs(ahead(k, flyer)) < 15;
  const TWINKLE = { color: CONFETTI, speed: 1.6, up: 2, size: 0.15, life: 0.8, g: 3, jitter: 0.8 };
  function boostKart(i, quiet) {
    const k = karts[i];
    k.boost = 2.4;
    k.cheer = 2;
    if (!quiet) audio.play('rr_boost', k.obj.position, 0.9, 1 + (i - 4.5) * 0.03);
    if (!sched.has('kart' + i)) k.from = k.s - 1.1;
    // A spinning kart is wider than its lane, so it only turns while above everyone's heads, and not
    // at all if someone else nearby is in the air. Nobody leaps up under the kart on the cloud.
    let twirl = !quiet && !k.fly && !flyerNear(k);
    for (const o of karts) if (o !== k && o.h > 0 && Math.abs(ahead(k, o)) < 12) twirl = false;
    const top = k.fly || flyerNear(k) ? 0 : twirl ? 3.05 : quiet ? 0.8 : 1.3;
    sched.play('kart' + i, 3, (kk, t) => {
      const j = clamp01(t / 1.15);
      if (!k.fly) k.h = Math.sin(j * Math.PI) * top;
      k.spin = twirl ? smoothstep(0.31, 0.69, j) * TAU * (i % 2 ? 1 : -1) : 0;
      k.pitch = 0.26 * (smoothstep(0.12, 0.29, j) - smoothstep(0, 0.12, j) + smoothstep(0.71, 0.86, j) - smoothstep(0.86, 1, j));
      k.trail = t < 2.3 ? Math.min(t * 4, 1) : Math.max(1 - (t - 2.3) / 0.7, 0);
      if (Math.random() < (quiet ? 0.12 : 0.45)) parts.emit(1, k.obj.position.x, k.obj.position.y + 0.4, k.obj.position.z, TWINKLE);
    }, () => { if (!k.fly) k.h = 0; k.spin = k.pitch = k.trail = 0; });
  }
  function tapKart(i) {
    const k = karts[i];
    boostKart(i);
    audio.play('rr_hey', k.obj.position, 0.9, k.d.voice);
    speak(k, k.d.name);
  }
  function speak(k, lines) {
    let tag = tags[0];
    for (const q of tags) { if (q.kart === k) { tag = q; break; } if (q.life - q.t < tag.life - tag.t) tag = q; }
    tag.say(lines, '#241a4a', '#ffffff', k.d.tint);
    tag.kart = k; tag.t = 0; tag.life = 2.8;
  }
  function stepTags(dt) {
    for (const q of tags) {
      if (!q.kart) continue;
      q.t += dt;
      q.s.visible = q.t < q.life;
      if (!q.s.visible) { q.kart = null; continue; }
      const p = q.kart.obj.position, far = camera.position.distanceTo(p), z = 0.155 * far * Math.min(1, q.t * 6) * Math.min(1, (q.life - q.t) * 5) + TINY;
      q.s.scale.set(z, z / 2, 1); // the same size on the glass at any zoom
      q.s.position.set(p.x, p.y + 2.7 + far * 0.04, p.z);
    }
  }

  // ---------------------------------------------------------------- using a power-up
  const LIGHT = { color: BANDS, speed: 5, size: 0.2, life: 0.7, g: 1.5, drag: 1.5, sphere: true };
  const PUFF = { color: ['#ffffff', '#ffe6f4', '#d8ecff'], speed: 1.8, up: 0.8, size: 0.32, life: 0.8, g: -0.5, drag: 1.5, jitter: 1.4 };
  const FIZZ = { color: ['#ffffff', '#c8f4ff', '#ffc8ec'], speed: 3, size: 0.13, life: 0.6, g: 1, drag: 1.5, jitter: 1, sphere: true };
  const PAPER = { color: CONFETTI, speed: 1.4, up: 2.6, size: 0.17, life: 1.5, g: 3.2, drag: 0.7, jitter: 0.7 };
  const DRIP = { color: ['#98ec55', '#c8ff6a', '#ff6fa8'], speed: 1.6, up: 3.4, size: 0.15, life: 0.7, g: 8, jitter: 0.7 };
  function burst(p, loud) {
    p.gone = 3.5; p.size = 0;
    parts.emit(loud ? 30 : 12, p.pos.x, p.pos.y, p.pos.z, LIGHT);
    audio.play('rr_prism', p.pos, loud ? 0.95 : 0.3, loud ? 1 : 1.12);
  }
  function useItem(k, type, loud) {
    if (type === CLOUD) for (const o of karts) if (flyer || (o.h > 0.05 && Math.abs(ahead(k, o)) < 15)) type = SHIELD; // never rise beside someone mid-spin
    if (type === CANNON && k.cannon > 0) type = JELLY;
    const p = k.obj.position, vol = loud ? 0.95 : 0.35;
    k.item = 0;
    k.cheer = Math.max(k.cheer, 1.2);
    if (type === SHIELD) { k.shield = 6; k.wob = 0; audio.play('rr_bubble', p, vol); }
    if (type === CANNON) { k.cannon = 2.1; k.shots = 4; }
    if (type === JELLY) {
      const q = puddles[puddleAt++ % puddles.length];
      q.s = k.s - 2.6; q.off = k.off; q.life = 8; q.jig = 1;
      audio.play('rr_jelly', p, vol);
    }
    if (type === CLOUD) { flyer = k; k.fly = 1; k.flyT = 0; parts.emit(10, p.x, p.y, p.z, PUFF); audio.play('rr_cloud', p, vol); }
    return type;
  }
  // what suits the moment: racers with traffic in front float over it, racers being chased leave jelly
  function choose(k) {
    let front = false, back = false;
    for (const o of karts) if (o !== k) { const d = ahead(k, o); if (d > 0 && d < 12) front = true; if (d < -2.5 && d > -14) back = true; }
    const r = Math.random();
    if (front && !flyer && r < 0.4) return CLOUD;
    if (back && r < 0.58) return JELLY;
    return back && r < 0.88 ? CANNON : SHIELD;
  }
  function stepPower(k, dt, t) {
    for (const p of prisms) if (p.size > 0.6 && !k.over && Math.abs(p.off - k.off) < 1.1) {
      const d = mod(p.s - k.s + LEN / 2, LEN) - LEN / 2;
      if (d < 1 && d > -0.8) { burst(p, false); k.item = 1; k.use = 1.1 + Math.random() * 1.8; }
    }
    if (k.item && (k.use -= dt) <= 0) { if (pace < 0.9) k.use = 0.5; else useItem(k, choose(k), false); }
    // bubble shield
    if (k.shield > 0 && (k.shield -= dt) <= 0) { k.shield = 0; const p = k.obj.position; parts.emit(14, p.x, p.y + 1, p.z, FIZZ); }
    // confetti cannon: four pops out of the back, and whoever is behind throws up their hands
    if (k.cannon > 0) {
      k.cannon -= dt;
      if (k.shots && k.cannon < k.shots * 0.42) {
        k.shots--;
        k.kick = Math.max(k.kick, 0.35);
        wp.set(0, 1.9, -1.7).applyMatrix4(k.obj.matrix);
        parts.emit(13, wp.x, wp.y, wp.z, PAPER);
        audio.play('rr_popper', wp, 0.5, 0.9 + k.shots * 0.08);
        for (const o of karts) if (o !== k) { const d = ahead(k, o); if (d < -2 && d > -10) o.cheer = Math.max(o.cheer, 1.1); }
      }
    }
    // jelly: wobble, unless you are in a bubble or above it all
    for (const q of puddles) if (q.life > 0 && !k.over && k.wob <= 0 && Math.abs(q.off - k.off) < 1.15) {
      const d = mod(q.s - k.s + LEN / 2, LEN) - LEN / 2;
      if (d < 0.9 && d > -0.9) {
        q.jig = 1;
        if (k.shield <= 0) { k.wob = 1.7; const p = k.obj.position; parts.emit(7, p.x, p.y + 0.2, p.z, DRIP); audio.play('rr_jelly', p, 0.4, 1.2); }
      }
    }
    // lift cloud: rise in our own space, sail over the traffic, and only come down into a gap
    if (k.fly) {
      k.flyT += dt;
      if (k.fly === 1) {
        k.h = Math.min(FLY, k.h + dt * 3.6);
        if (k.h >= FLY) { let busy = false; for (const o of karts) if (o !== k && o.h > 0.3 && Math.abs(ahead(k, o)) < 15) busy = true; if (!busy) { k.over = true; k.fly = 2; k.flyT = 0; } }
      } else if (k.fly === 2) {
        k.h = FLY + Math.sin(k.flyT * 3) * 0.06;
        if (k.flyT > 2.4 && Math.abs(k.off - k.lane) < 0.05) {
          let room = true;
          for (const o of karts) if (o !== k && Math.abs(ahead(k, o)) < Math.max(k.room, o.room) + 0.6 && (Math.abs(o.off - k.off) < LANE + 0.1 || Math.abs(o.lane - k.off) < LANE + 0.1)) room = false;
          if (room) { k.over = false; k.fly = 3; k.v = Math.min(k.v, 10); }
        }
      } else if ((k.h -= dt * 4.2) <= 0) {
        k.h = 0; k.fly = 0; flyer = null;
        const p = k.obj.position; parts.emit(8, p.x, p.y, p.z, PUFF);
      }
    }
  }
  const e3 = (a, b, c) => quat.setFromEuler(eul.set(a, b, c));
  const show = (m, n) => { m.count = n; m.visible = n > 0; if (n) m.instanceMatrix.needsUpdate = true; };
  function placePower(dt, t) {
    let n = 0;
    for (const p of prisms) {
      p.spin += dt * 1.6;
      if (p.gone > 0) p.gone -= dt; else p.size = Math.min(1, p.size + dt * 2.5);
      const s = Math.max(p.size * (1 + Math.sin(t * 3 + p.i) * 0.05), TINY);
      wp.copy(p.pos).addScaledVector(p.up, Math.sin(t * 1.7 + p.i * 2) * 0.12);
      prismMesh.setMatrixAt(n++, mat4.compose(wp, e3(0.35, p.spin, 0.2), up.setScalar(s)));
    }
    let a = 0, b = 0;
    for (const k of karts) {
      if (k.item) { wp.set(0.55, 2.5, -0.9).applyMatrix4(k.obj.matrix); prismMesh.setMatrixAt(n++, mat4.compose(wp, e3(0.3, t * 4, 0.2), up.setScalar(0.42))); }
      if (k.shield > 0) {
        const g = Math.min(1, (6 - k.shield) * 5) * (1 + Math.sin(t * 5 + k.i) * 0.025);
        wm.compose(wp.set(0, 1.18, 0), e3(0, 0, 0), up.set(1.12 * g, 1.62 * g, 1.8 * g)).premultiply(k.obj.matrix);
        shields.setMatrixAt(a++, wm);
      }
      if (k.cannon > 0 && b < 4) {
        const g = Math.min(1, (2.1 - k.cannon) * 6, k.cannon * 5) + TINY, kick = Math.max(0, Math.sin(k.cannon * TAU / 0.42)) * 0.18;
        wm.compose(wp.set(0, 1.35, -0.85), e3(-0.95, 0, 0), up.set(g * (1 + kick), g * (1.25 - kick), g * (1 + kick))).premultiply(k.obj.matrix);
        cannons.setMatrixAt(b++, wm);
      }
    }
    show(prismMesh, n); show(shields, a); show(cannons, b);
    let c = 0;
    for (const q of puddles) if (q.life > 0) {
      q.life -= dt; q.jig = Math.max(0, q.jig - dt);
      const g = Math.min(1, (8 - q.life) * 5, Math.max(q.life, 0) * 2) + TINY, j = Math.sin(t * 24) * q.jig * 0.22 + Math.sin(t * 4 + q.off) * 0.04;
      trackAt(q.s, tf);
      mat4.makeBasis(tf.s, tf.u, tf.t).scale(up.set(g * (1 + j), g * (1 - j), g * (1 + j))).setPosition(at(tf, q.off, 0.06, wp));
      jellies.setMatrixAt(c++, mat4);
    }
    show(jellies, c);
    if (flyer) clouds.setMatrixAt(0, wm.compose(wp.set(0, 0.0, 0), e3(0, 0, 0), up.setScalar(Math.max(TINY, clamp01(flyer.h / 1.2)))).premultiply(flyer.obj.matrix));
    show(clouds, flyer && flyer.h > 0.1 ? 1 : 0);
  }

  // ---------------------------------------------------------------- floating islands: grandstand, fireworks, carnival
  function island(r, h, top) {
    const g = new THREE.CylinderGeometry(r, r * 0.18, h, 9, 3).translate(0, -h / 2, 0), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), a = Math.atan2(p.getZ(i), p.getX(i));
      if (y < -0.1 && y > -h + 0.1) { const f = 1 + 0.16 * Math.sin(a * 3 + y * 2); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); }
    }
    return paint(prep(g), (c) => jit(C(c.y > -0.05 ? top : c.y > -h * 0.35 ? '#a98be0' : '#7f63c0'), 0.1));
  }
  const stand = new THREE.Group();
  stand.position.set(0.5, 1.2, -16.4);
  {
    const bits = [island(4.6, 4.4, '#8fe6b4')];
    for (let r = 0; r < 3; r++) bits.push(box(['#ff7eb6', '#ffd95e', '#6fd3ff'][r], 6.4, 0.65 * (r + 1), 1.05, 0, 0.325 * (r + 1), 0.8 - r * 1.05));
    for (const x of [-3.1, 3.1]) bits.push(tube('#ffffff', 0.08, 0.08, 4.6, x, 2.3, -1.9), box('#ff4b6b', 1.1, 0.6, 0.06, x + 0.6, 4.25, -1.9));
    for (let i = 0; i < 8; i++) bits.push(box(i % 2 ? '#ffffff' : '#ff7eb6', 0.85, 0.16, 1.6, -2.975 + i * 0.85, 3.75, -1.7));
    stand.add(mesh(mergeGeometries(bits), flatMat, false));
  }
  group.add(stand);
  const launcher = new THREE.Group();
  launcher.position.set(-1, 0.2, 15.6);
  launcher.add(mesh(mergeGeometries([
    island(2.5, 3, '#ffc7e2'),
    ...[0, 1, 2, 3, 4].map((i) => { const a = i / 5 * TAU; return tube(BANDS[i], 0.27, 0.27, 1.2, 0, 0.6, 0).rotateX(0.22).rotateY(a).translate(Math.sin(a) * 0.85, 0, Math.cos(a) * 0.85); }),
    cone('#ffffff', 0.32, 1.7, 6, 0, 0.85, 0),
  ]), flatMat, false));
  group.add(launcher);

  // Two carnival islands (a striped tent, a helter-skelter) and pennants along the outer rail, all
  // one merged mesh that never moves.
  const isles = [{ pos: V(-17.5, -2.6, 14.5), r: 3.4 }, { pos: V(18.5, -3.4, -15), r: 3.4 }];
  {
    const bits = [], put = (isle, ...g) => g.forEach((q) => bits.push(q.translate(isle.pos.x, isle.pos.y, isle.pos.z)));
    const stripes = (g, n, a, b) => paint(prep(g), (c) => C(Math.floor((Math.atan2(c.x, c.z) / TAU + 0.5) * n) % 2 ? a : b));
    const bunch = (x, y, z, seed) => [0, 1, 2, 3, 4].flatMap((i) => { const a = i * 2.4 + seed, bx = x + Math.cos(a) * 0.42, by = y + 0.35 * (i % 3), bz = z + Math.sin(a) * 0.42; return [dot(BANDS[(i * 2 + seed) % 7], 0.34, 0.42, 0.34, bx, by, bz), box('#ffffff', 0.03, 1.4, 0.03, (bx + x) / 2, y - 0.95, (bz + z) / 2)]; });
    const [A, B] = isles;
    put(A, island(A.r, 3.6, '#a5e887'), stripes(new THREE.CylinderGeometry(1.45, 1.45, 1.3, 12).translate(0, 0.65, 0), 12, '#ffffff', '#ff4f7e').translate(-0.9, 0, -0.9),
      stripes(new THREE.ConeGeometry(1.8, 1.5, 12).translate(0, 2.05, 0), 12, '#ffffff', '#ff4f7e').translate(-0.9, 0, -0.9), box('#ffd84a', 0.5, 0.3, 0.05, -0.65, 3.05, -0.9), box('#ffffff', 0.05, 0.7, 0.05, -0.9, 2.95, -0.9), ...bunch(1.5, 2.5, -1.5, 1));
    const tower = paint(prep(new THREE.CylinderGeometry(0.75, 1.15, 3.6, 10, 6).translate(0, 1.8, 0)), (c) => C(Math.floor(c.y * 1.3 + (Math.atan2(c.x, c.z) / TAU + 0.5) * 2) % 2 ? '#ffffff' : '#4a9dff'));
    const slide = [];
    for (let i = 0; i < 16; i++) { const a = i / 16 * TAU * 1.75; slide.push(box(i % 2 ? '#ffd84a' : '#ff9a3d', 0.62, 0.12, 0.85, 1.42 - i * 0.022, 0.25 + i * 0.19, 0).rotateY(a)); }
    put(B, island(B.r, 3.6, '#ffd6a0'), ...[tower, cone('#ff4fa8', 1.15, 1.2, 10, 0, 4.2, 0), ...slide].map((g) => g.translate(-0.7, 0, 0.5)), ...bunch(1.9, 2.4, -1.2, 4));
    // a pennant every few paces, wherever nothing passes overhead
    const o = frame(), a = V(), m = new THREE.Matrix4();
    for (let i = 0; i < 30; i++) {
      const s = (i + 0.5) / 30 * LEN;
      trackAt(s, o);
      let under = Math.abs(ahead({ s }, { s: START })) < 2.2;
      for (const p of track.p) if (p.y - o.p.y > 2 && Math.hypot(p.x - o.p.x, p.z - o.p.z) < 6) under = true;
      if (under) continue;
      const side = o.k > 0.02 ? -1 : o.k < -0.02 ? 1 : i % 2 ? 1 : -1;
      at(o, side * (HALF + 0.32), 0.4, a);
      m.makeBasis(o.s, o.u, o.t).setPosition(a);
      const flag = prep(new THREE.ConeGeometry(0.34, 0.95, 3), C(BANDS[i % 7])).scale(1, 1, 0.16).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).translate(0, 1.35, -0.5);
      for (const g of [box('#ffffff', 0.07, 1.75, 0.07, 0, 0.87, 0), dot('#ffd84a', 0.1, 0.1, 0.1, 0, 1.8, 0), flag]) bits.push(g.applyMatrix4(m));
    }
    group.add(mesh(mergeGeometries(bits), flatMat2, false));
  }

  // The crowd: round, long-eared puffs, in the stand and on both islands, one draw for all of them.
  const fanGeo = mergeGeometries([
    dot('#ffffff', 0.3, 0.33, 0.27, 0, 0.32, 0), ...both((d) => cone('#e8dcf4', 0.09, 0.42, 3, 0, 0.2, 0).rotateZ(-d * 0.35).translate(d * 0.13, 0.56, 0)),
    ...both((d) => box('#16161e', 0.06, 0.1, 0.03, d * 0.1, 0.4, 0.25)), box('#ff8fae', 0.09, 0.05, 0.03, 0, 0.29, 0.27),
  ]);
  const fans = [];
  for (let i = 0; i < 21; i++) { const r = Math.floor(i / 7); fans.push({ isle: 0, x: 0.5 - 2.6 + (i % 7) * 0.87, y: 1.2 + 0.65 * (r + 1), z: -16.4 + 0.85 - r * 1.05, turn: 0 }); }
  for (const [n, isle] of isles.entries()) for (let i = 0; i < 7; i++) {
    const a = Math.atan2(-isle.pos.x, -isle.pos.z) + (i - 3) * 0.36, r = 2.75 - (i % 2) * 0.55;
    fans.push({ isle: n + 1, x: isle.pos.x + Math.sin(a) * r, y: isle.pos.y, z: isle.pos.z + Math.cos(a) * r, turn: a });
  }
  const crowd = new THREE.InstancedMesh(fanGeo, flatMat, fans.length);
  crowd.frustumCulled = false;
  fans.forEach((f, i) => { f.ph = rand() * TAU; crowd.setColorAt(i, C(BANDS[Math.floor(rand() * 7)]).lerp(C('#ffffff'), 0.35)); });
  group.add(crowd);
  const hype = [0, 0, 0]; // how excited the stand and each island are; they perk up on their own as the leaders pass
  let crowdLive = 1;
  function stepCrowd(dt, t) {
    let live = 0;
    for (let n = 0; n < 3; n++) { hype[n] = Math.max(0, hype[n] - dt * 0.45); live += hype[n]; }
    if (!live && !crowdLive) return;
    crowdLive = live;
    for (let i = 0; i < fans.length; i++) {
      const f = fans[i], e = Math.min(hype[f.isle], 1), b = Math.abs(Math.sin(t * 9 + f.ph));
      crowd.setMatrixAt(i, mat4.compose(wp.set(f.x, f.y + b * 0.75 * e, f.z), e3(0, f.turn, Math.sin(t * 7 + f.ph) * 0.25 * e), up.set(1.15, 1.15 * (1 + (b - 0.5) * 0.2 * e), 1.15)));
    }
    crowd.instanceMatrix.needsUpdate = true;
  }

  // Striped balloons with baskets, drifting round the outside.
  const balloonGeo = mergeGeometries([
    paint(prep(new THREE.SphereGeometry(1.7, 12, 8).scale(1, 1.1, 1)), (c) => C(Math.floor((Math.atan2(c.x, c.z) / TAU + 0.5) * 12) % 2 ? '#ffffff' : '#8f86a8')),
    cyl('#ffffff', 0.95, 0.42, 0.7, 8).translate(0, -1.85, 0), box('#a9713c', 0.62, 0.5, 0.62, 0, -3.1, 0), ...both((d) => box('#fff3dc', 0.04, 0.8, 0.04, d * 0.28, -2.5, 0)),
  ]);
  const BALLOONS = [[-27, 1.5, 10, 0], [-19, 2.5, -20, 3], [26, 0.5, -10, 5]];
  const balloons = new THREE.InstancedMesh(balloonGeo, flatMat, BALLOONS.length);
  balloons.frustumCulled = false;
  BALLOONS.forEach((b, i) => balloons.setColorAt(i, C(BANDS[b[3]]).lerp(C('#ffffff'), 0.28)));
  group.add(balloons);
  function placeBalloons(t) {
    const e = Math.max(hype[1], hype[2]);
    for (let i = 0; i < BALLOONS.length; i++) {
      const b = BALLOONS[i];
      balloons.setMatrixAt(i, mat4.compose(wp.set(b[0] + Math.sin(t * 0.21 + i * 2) * 1.2, b[1] + Math.sin(t * 0.5 + i * 2.1) * 0.8 + Math.sin(t * 6 + i) * 0.3 * Math.min(e, 1), b[2]), e3(Math.sin(t * 0.7 + i) * 0.05, t * 0.12 + i, 0), one));
    }
    balloons.instanceMatrix.needsUpdate = true;
  }

  // The light loop: a hoop the road runs through. The bulbs are one mesh that simply turns.
  const loopS = nearestDist(V(-17, 4, 0)), loop = new THREE.Group();
  {
    const f = trackAt(loopS, frame());
    loop.position.copy(at(f, 0, 2.1, V()));
    loop.quaternion.setFromRotationMatrix(mat4.makeBasis(f.s, f.u, f.t));
    group.add(loop);
  }
  const LOOP_R = 5.15, BULBS = 28;
  loop.add(mesh(mergeGeometries([paint(prep(new THREE.TorusGeometry(LOOP_R, 0.34, 6, 28)), (c) => C(Math.floor((Math.atan2(c.y, c.x) / TAU + 0.5) * 28) % 4 < 2 ? '#6a4be0' : '#8f6bff')),
    ...[0, 1, 2, 3, 4, 5].map((i) => prep(new THREE.OctahedronGeometry(0.42, 0), C('#ffd84a')).translate(0, LOOP_R + 0.62, 0).rotateZ(i / 6 * TAU))]), flatMat, false));
  const bulbs = new THREE.Mesh(mergeGeometries(Array.from({ length: BULBS }, (_, i) => dot(i % 4 ? BANDS[Math.floor(i / 4)] : '#ffffff', 0.3, 0.3, 0.56, LOOP_R, 0, 0).rotateZ(i / BULBS * TAU))), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
  loop.add(bulbs);
  let loopV = 0.35;

  // ---------------------------------------------------------------- planets
  const planetMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false, emissive: C('#3a2a66'), emissiveIntensity: 0.35, side: THREE.DoubleSide });
  function makePlanet(r, cols, ring) {
    const g = prep(new THREE.IcosahedronGeometry(r, 3));
    paint(g, (c) => jit(C(cols[Math.floor((c.y / r * 0.5 + 0.5) * 6.99 + Math.sin(c.x / r * 3) * 0.35 + 7) % cols.length]), 0.05));
    const bits = [g];
    if (ring) for (let k = 0; k < 3; k++) bits.push(paint(prep(new THREE.RingGeometry(r * (1.4 + k * 0.24), r * (1.6 + k * 0.24), 30).rotateX(-Math.PI / 2)), () => jit(C(ring[k]), 0.06)));
    return mesh(mergeGeometries(bits), planetMat, false);
  }
  const planets = [
    { r: 9, pos: [-60, -9, -24], tilt: [0.28, 0.38], cols: ['#ff9d6e', '#ffc58a', '#ff7f8f', '#ffd9a8'], ring: ['#ffe9b8', '#ff9ec8', '#b59cff'] },
    { r: 7, pos: [-8, -6, -60], tilt: [0.2, -0.3], cols: ['#58d6c9', '#3aa6e8', '#8af0d0', '#4a7df0'], ring: null },
    { r: 6.5, pos: [48, 1, 42], tilt: [-0.35, 0.3], cols: ['#c58cff', '#8f6bff', '#ff9ee8', '#a37dff'], ring: ['#8ff0ff', '#ffffff', '#ffa8dc'] },
  ].map((d, i) => {
    const obj = makePlanet(d.r, d.cols, d.ring);
    obj.position.set(...d.pos);
    obj.rotation.set(d.tilt[0], 0, d.tilt[1]);
    group.add(obj);
    return { ...d, i, obj, spin: 0.05 };
  });

  // ---------------------------------------------------------------- chime stars, crystals, comet
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = i / 10 * TAU + Math.PI / 2, r = i % 2 ? 0.46 : 1; starShape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  const starGeo = prep(new THREE.ExtrudeGeometry(starShape, { depth: 0.4, bevelEnabled: false, steps: 1 }).translate(0, 0, -0.2));
  paint(starGeo, (c) => C(Math.abs(c.z) > 0.15 ? '#ffffff' : '#b9a4d8'));
  const CHIMES = [[9.5, 5.5, 0, 0], [-9.5, 7.8, 0, 2], [0, 10.6, -7, 1], [2, 5.6, 13.2, 4], [-19, 8, -9, 3], [19, 6.4, -11, 6]];
  const stars = new THREE.InstancedMesh(starGeo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), CHIMES.length);
  stars.frustumCulled = false;
  const chimes = CHIMES.map(([x, y, z, c], i) => { stars.setColorAt(i, C(BANDS[c]).lerp(C('#ffffff'), 0.15)); return { i, home: V(x, y, z), pos: V(x, y, z), spin: rand() * TAU, size: 1.05, hop: 0, extra: 0, color: BANDS[c] }; });
  group.add(stars);

  {
    const bits = [];
    for (let i = 0; i < 16; i++) {
      const a = rand() * TAU, r = 21 + rand() * 13, s = 0.5 + rand() * 0.9, col = C(BANDS[i % 7]).lerp(C('#ffffff'), 0.35);
      const g = prep(new THREE.OctahedronGeometry(1, 0));
      paint(g, () => jit(col, 0.22));
      bits.push(g.scale(s * 0.55, s * 1.3, s * 0.55).rotateZ((rand() - 0.5) * 1.4).rotateY(rand() * TAU).translate(Math.cos(a) * r, -9 + rand() * 13, Math.sin(a) * r));
    }
    group.add(new THREE.Mesh(mergeGeometries(bits), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  }

  const comet = new THREE.Group();
  const cometTail = paint(prep(new THREE.ConeGeometry(1.15, 11, 7, 4, true).rotateX(-Math.PI / 2).translate(0, 0, -5.4)), (c) => C('#e8fbff').lerp(C('#7a5cff'), clamp01(-c.z / 9)));
  comet.add(new THREE.Mesh(mergeGeometries([prep(new THREE.IcosahedronGeometry(1.35, 1), C('#ffffff')), cometTail]), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  group.add(comet);
  let cometA = 3.7, cometV = 0.16;
  const cometLook = V();
  function placeComet() {
    const p = (a, v) => v.set(Math.cos(a) * 50, 3 + Math.sin(a * 2) * 5, Math.sin(a) * 50);
    comet.position.copy(p(cometA, cometLook));
    comet.lookAt(p(cometA + 0.05, cometLook));
  }

  // ---------------------------------------------------------------- sky
  // The host's sky stops just below the horizon, and this scene looks down into open space, so it
  // brings a full sphere (inside the host sky, outside its stars and sun) with the nebula baked in
  // as vertex colours. They are only rewritten while the time of day is cross-fading.
  const skyGeo = new THREE.SphereGeometry(488, 40, 24);
  const skyMesh = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
  skyMesh.renderOrder = -1;
  const skyDirs = [], nebs = [];
  {
    const p = skyGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const d = V().fromBufferAttribute(p, i).normalize();
      skyDirs.push(d);
      const wob = Math.sin(d.x * 4.1 + d.y * 2.3) + Math.sin(d.z * 3.7 - d.y * 4.4 + 1);
      nebs.push([smoothstep(0.1, 1.5, Math.sin(d.x * 5 + wob) + Math.cos(d.z * 4.3 + d.y * 3 + wob * 0.7)), smoothstep(0.1, 1.5, Math.sin(d.z * 5.2 - wob + 2) + Math.cos(d.x * 3.9 - d.y * 4 + 1))]);
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3), 3));
  }
  group.add(skyMesh);
  let skyKey = '';
  const col = new THREE.Color();
  function paintSky(cur) {
    const c = cur.colors, key = [c.top, c.horizon, c.bottom, c.nebA, c.sun].map((x) => x.getHexString()).join() + cur.discDir.x.toFixed(2) + cur.discDir.y.toFixed(2);
    if (key === skyKey) return;
    skyKey = key;
    const a = skyGeo.attributes.color;
    for (let i = 0; i < skyDirs.length; i++) {
      const d = skyDirs[i];
      col.copy(c.horizon).lerp(d.y > 0 ? c.top : c.bottom, d.y > 0 ? Math.pow(d.y, 0.55) : smoothstep(0.08, 0.72, -d.y));
      const neb = cur.nums.nebI * lerp(cur.nums.nebUp, 1, smoothstep(0.12, 0.42, -d.y));
      col.lerp(c.nebA, nebs[i][0] * neb).lerp(c.nebB, nebs[i][1] * neb);
      const s = Math.max(d.dot(cur.discDir), 0), g = cur.nums.glow * (Math.pow(s, 6) * 0.35 + Math.pow(s, 60) * 0.6);
      a.setXYZ(i, col.r + c.sun.r * g, col.g + c.sun.g * g, col.b + c.sun.b * g);
    }
    a.needsUpdate = true;
  }
  // stars below the horizon (the host only has them above), and a few big coloured ones all round
  function pointCloud(n, size, yLo, yHi, tint) {
    const pos = [], cl = [];
    for (let i = 0; i < n; i++) {
      const y = lerp(yLo, yHi, rand()), a = rand() * TAU, r = Math.sqrt(1 - y * y), c = tint ? C(BANDS[i % 7]).lerp(C('#ffffff'), 0.55) : C('#ffffff');
      pos.push(Math.cos(a) * r * 455, y * 455, Math.sin(a) * r * 455); cl.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true, fog: false }));
    group.add(pts);
  }
  pointCloud(520, 1.6, -0.95, 0.05, false);
  pointCloud(110, 3, -0.8, 0.9, true);

  // ---------------------------------------------------------------- the race itself
  const PARTY = { color: CONFETTI, speed: 5, up: 5, size: 0.24, life: 1.6, g: 5, drag: 0.6, jitter: 3 };
  const FLASH = { color: '#ffffff', speed: 0.01, size: 0.9, life: 0.16, g: 0 };
  const lineAfter = (laps) => START + (Math.floor((order[0].s - START) / LEN) + laps) * LEN;
  function startRace() {
    if (sched.has('arch')) return;
    let last = -1;
    sched.play('arch', 5, (k, t) => {
      const n = Math.min(Math.floor(t / 0.8), 3);
      pace = n < 3 ? lerp(pace, 0.32, 0.08) : 1;
      gather = n < 3;
      if (n !== last) {
        last = n;
        sign.say([['3', '2', '1', 'GO!'][n]], '#1a1a36', '#ffffff', n < 3 ? '#ff3348' : '#3fdc55');
        sign.s.visible = true;
        if (n < 3) { setLamps(...[0, 1, 2].map((i) => (i <= n ? '#ff3348' : OFF))); audio.play('rr_beep', arch.position, 0.9); }
        else {
          setLamps('#4dff6a', '#4dff6a', '#4dff6a');
          audio.play('rr_go', arch.position, 1); audio.play('rr_boost', null, 0.8);
          pulses.push({ s: START, t: 0 });
          karts.forEach((q) => boostKart(q.i, true));
          nextLine = lineAfter(2);
          hype[0] = 1.6;
          parts.emit(40, arch.position.x, arch.position.y + BEAM + 0.8, arch.position.z, PARTY);
        }
      }
      const age = t - n * 0.8;
      signSize(Math.min(age * 7, 1) * (n === 3 ? 1 - smoothstep(1.2, 1.6, age) : 1));
    }, () => { sign.s.visible = false; green(); });
  }
  const signSize = (s) => { const z = Math.max(0.2 * camera.position.distanceTo(sign.s.position) * s, TINY); sign.s.scale.set(z, z / 2, 1); };
  // Every few laps the leader takes the flag: cameras flash, confetti falls, and if it was close
  // the last few metres run in slow motion.
  let slow = 0;
  function finish() {
    const win = order[0], close = win.s - order[1].s < 4.5;
    win.cheer = 3.2; order[1].cheer = order[2].cheer = 1.6;
    hype[0] = 1.8;
    nextLine = lineAfter(4);
    audio.play('rr_finish', arch.position, 0.6);
    speak(win, [win.d.name[win.d.name.length - 1], 'wins!']);
    parts.emit(34, arch.position.x, arch.position.y + BEAM + 0.8, arch.position.z, PARTY);
    if (sched.has('arch')) return;
    if (close) sign.say(['Photo', 'finish!'], '#1a1a36', '#fff3b0', '#ff4fa8');
    let shots = 0;
    own.play('finish', 2.8, (k, t) => {
      if (sched.has('arch')) return;
      if (shots < 9 && t > shots * 0.13) {
        const a = shots * 2.4;
        if (shots++ < 9) parts.emit(1, stand.position.x + Math.cos(a) * 2.6, stand.position.y + 2 + (shots % 3) * 0.6, stand.position.z + 1, FLASH);
        parts.emit(1, arch.position.x + Math.cos(a) * 3, arch.position.y + 5 + Math.sin(a), arch.position.z + Math.sin(a) * 2, FLASH);
      }
      const on = Math.floor(t * 7) % 3;
      if (t < 2.4 && on !== lampOn) { lampOn = on; setLamps(on === 0 ? '#ffe135' : OFF, on === 1 ? '#ff4fa8' : OFF, on === 2 ? '#58f0ff' : OFF); }
      sign.s.visible = close;
      if (close) signSize(Math.min(t * 6, 1) * (1 - smoothstep(2.4, 2.8, t)));
    }, () => { if (!sched.has('arch')) { sign.s.visible = false; green(); } });
  }
  let lampOn = -1;
  function stepRace(dt) {
    if (!nextLine) nextLine = lineAfter(3);
    const lead = order[0], left = nextLine - lead.s;
    const close = left > 0 && left < 2.6 && lead.s - order[1].s < 4.5 && !gather;
    slow += ((close ? 1 : 0) - slow) * (1 - Math.exp(-dt * 7));
    if (left <= 0 && !gather) finish();
  }

  // ---------------------------------------------------------------- tap reactions
  function tapPad(p) {
    p.charged = 6; p.flash = 1.6;
    audio.play('rr_pad', p.pos, 0.9, 1 + p.i * 0.12);
    parts.emit(26, p.pos.x + p.up.x * 0.4, p.pos.y + p.up.y * 0.4, p.pos.z + p.up.z * 0.4, { color: ['#58f0ff', '#ffffff', '#ffe135'], speed: 2.5, up: 6, size: 0.18, life: 1, g: 6, jitter: 1.8 });
    sched.play('pad' + p.i, 1.5, () => {});
  }
  // Tapped prisms go round the four surprises in turn, so a few taps show them all.
  let turn = 0;
  function tapPrism(p) {
    let near = karts[0], best = 1e9;
    for (const k of karts) { const d = k.obj.position.distanceToSquared(p.pos); if (d < best && !k.fly) { best = d; near = k; } }
    burst(p, true);
    const type = useItem(near, [CLOUD, SHIELD, CANNON, JELLY][turn++ % 4], true);
    speak(near, [['', 'Bubble!', 'Confetti!', 'Jelly!', 'Up we go!'][type]]);
    if (!sched.has('prism')) sched.play('prism', 2, () => {});
  }
  function tapPlanet(p) {
    audio.play('rr_planet', p.obj.position, 1, 1 + p.i * 0.18);
    const [cx, cy, cz] = p.pos;
    parts.emit(26, cx, cy, cz, { color: p.ring || p.cols, speed: p.r * 1.7, size: 0.8, life: 1.8, g: 0, drag: 0.3, jitter: p.r * 1.6, sphere: true });
    sched.play('planet' + p.i, 2.6, (k) => {
      const w = Math.sin(k * Math.PI);
      p.spin = 0.05 + w * 5;
      p.obj.rotation.x = p.tilt[0] + Math.sin(k * 14) * 0.3 * (1 - k);
      p.obj.scale.setScalar(1 + Math.sin(k * Math.PI * 5) * 0.14 * (1 - k));
    }, () => { p.spin = 0.05; p.obj.scale.setScalar(1); });
  }
  const SCALE = [1, 1.125, 1.25, 1.5, 1.6667, 2]; // each star is a note of a pentatonic scale
  function tapStar(b) {
    audio.play('rr_star', b.pos, 0.9, SCALE[b.i]);
    parts.emit(24, b.pos.x, b.pos.y, b.pos.z, { color: [b.color, '#ffffff'], speed: 5, size: 0.2, life: 0.9, g: 2, drag: 1.2, sphere: true });
    sched.play('star' + b.i, 1.6, (k) => { b.extra = smoothstep(0, 1, k) * TAU * 3; b.hop = Math.sin(k * Math.PI) * 1.6; b.size = 1.05 * (1 + Math.sin(k * Math.PI) * 0.7); }, () => { b.extra = b.hop = 0; b.size = 1.05; });
  }
  function tapComet() {
    audio.play('rr_comet', comet.position, 1);
    sched.play('comet', 2.6, (k) => {
      cometV = 0.16 + Math.sin(k * Math.PI) * 0.75;
      comet.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.6);
      parts.emit(2, comet.position.x, comet.position.y, comet.position.z, { color: CONFETTI, speed: 3, size: 0.5, life: 1.4, g: 0, jitter: 2, sphere: true });
    }, () => { cometV = 0.16; comet.scale.setScalar(1); });
  }
  function cheer() {
    audio.play('rr_cheer', stand.position, 1);
    sched.play('stand', 3.4, (k) => {
      hype[0] = Math.max(hype[0], 1 - smoothstep(0.7, 1, k));
      if (Math.random() < 0.4 * hype[0]) parts.emit(2, stand.position.x + (Math.random() - 0.5) * 6, stand.position.y + 2.6, stand.position.z, { color: CONFETTI, speed: 1.5, up: 7, size: 0.17, life: 1.5, g: 6, drag: 0.4 });
    });
  }
  function tapIsles(from) {
    audio.play('rr_critters', from, 1);
    hype[1] = hype[2] = 1.8;
    sched.play('isles', 3, (k) => {
      if (Math.random() < 0.35 * (1 - k)) for (const i of isles) parts.emit(1, i.pos.x, i.pos.y + 2.5, i.pos.z, { color: CONFETTI, speed: 1.6, up: 6, size: 0.18, life: 1.5, g: 5, drag: 0.4, jitter: 2.5 });
    });
  }
  function tapLoop() {
    audio.play('rr_loop', loop.position, 1);
    sched.play('loop', 2.8, (k) => {
      loopV = 0.35 + Math.sin(k * Math.PI) * 6.5;
      const a = k * 40;
      wp.set(Math.cos(a) * LOOP_R, Math.sin(a) * LOOP_R, 0).applyQuaternion(loop.quaternion).add(loop.position);
      parts.emit(1, wp.x, wp.y, wp.z, LIGHT);
    }, () => { loopV = 0.35; });
    for (const k of karts) if (Math.abs(ahead(k, { s: loopS })) < 7 && !k.fly) k.kick = 1.2;
  }
  function fireworks() {
    if (sched.has('fire')) return;
    const shells = [0, 1, 2, 3, 4].map((i) => ({ at: i * 0.55, x: -1 + (i - 2) * 3.4, y: 11 + (i * 7 % 5), z: 14.6 - (i % 3) * 3, color: BANDS[(i * 3) % 7], state: 0 }));
    const from = launcher.position;
    sched.play('fire', 4.2, (k, t) => {
      for (const s of shells) {
        const f = (t - s.at) / 0.8;
        if (f < 0 || s.state === 2) continue;
        if (!s.state) { s.state = 1; audio.play('rr_fizz', from, 0.7, 1 + Math.random() * 0.2); }
        const e = 1 - (1 - f) * (1 - f);
        if (f < 1) parts.emit(1, lerp(from.x, s.x, e), lerp(from.y + 1.4, s.y, e), lerp(from.z, s.z, e), { color: ['#fff3b0', s.color], speed: 0.3, size: 0.2, life: 0.5, g: 2 });
        else {
          s.state = 2;
          audio.play('rr_bang', s, 0.9);
          parts.emit(34, s.x, s.y, s.z, { color: [s.color, s.color, '#ffffff'], speed: 6.5, size: 0.27, life: 1.3, g: 2.5, drag: 1.1, sphere: true });
        }
      }
    });
  }
  function pulseTrack(point) {
    if (pulses.length > 2) pulses.shift();
    const s = nearestDist(point);
    pulses.push({ s, t: 0 });
    audio.play('rr_pulse', point, 0.8, 0.9 + s / LEN * 0.4);
    parts.emit(12, point.x, point.y + 0.2, point.z, { color: CONFETTI, speed: 2.4, up: 3.5, size: 0.15, life: 0.8, g: 6 });
    if (!sched.has('pulse')) sched.play('pulse', 2.4, () => {});
  }

  // ---------------------------------------------------------------- picking
  // Small and moving things are matched on screen distance, so they forgive a fingertip; solid
  // scenery is raycast. A direct hit on a pad beats a kart that is merely nearby.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), sp = V();
  const solids = [arch, stand, launcher, loop, trackMesh];
  function away(pos, px, py, lift = 0) { // pixels between the tap and a world point
    sp.copy(pos); sp.y += lift;
    sp.project(camera);
    if (sp.z > 1) return 1e9;
    return Math.hypot((sp.x + 1) / 2 * window.innerWidth - px, (1 - sp.y) / 2 * window.innerHeight - py);
  }
  function tap(px, py) {
    ray.setFromCamera(ndc.set((px / window.innerWidth) * 2 - 1, 1 - (py / window.innerHeight) * 2), camera);
    const hit = ray.intersectObjects(solids, true)[0];
    let on = hit && hit.object;
    while (on && !solids.includes(on)) on = on.parent;
    let pad = null;
    if (on === trackMesh) for (const p of pads) if (hit.point.distanceTo(p.pos) < 2) pad = p;

    const pxPer = (pos) => window.innerHeight / (2 * Math.tan(camera.fov * Math.PI / 360) * camera.position.distanceTo(pos)); // pixels per unit there
    if (ray.intersectObject(board).length) { startRace(); return 'rr_arch'; } // it hangs in front of everything
    let best = 1, act = null, name = '';
    const offer = (score, n, fn) => { if (score < best) { best = score; name = n; act = fn; } };
    for (const k of karts) offer(away(k.obj.position, px, py, 1.1) / (pad || (on && on !== trackMesh) ? 32 : Math.max(46, pxPer(k.obj.position) * 1.35)), 'kart' + k.i, () => tapKart(k.i));
    for (const p of prisms) if (p.size > 0.5) offer(away(p.pos, px, py) / Math.max(pad ? 26 : 42, pxPer(p.pos) * 1.1), 'rr_prism', () => tapPrism(p));
    for (const b of chimes) offer(away(b.pos, px, py) / Math.max(on ? 32 : 46, pxPer(b.pos) * 1.1), 'rr_star' + b.i, () => tapStar(b));
    if (act) { act(); return name; }
    if (pad) { tapPad(pad); return 'rr_pad' + pad.i; }
    if (away(board.position, px, py) < Math.max(40, pxPer(board.position) * 2.2)) { startRace(); return 'rr_arch'; }
    if (on === arch) { startRace(); return 'rr_arch'; }
    if (on === stand) { cheer(); return 'rr_stand'; }
    if (on === launcher) { fireworks(); return 'rr_fire'; }
    if (on === loop) { tapLoop(); return 'rr_loop'; }
    if (on === trackMesh) { pulseTrack(hit.point); return 'rr_track'; }

    for (const i of isles) offer(away(i.pos, px, py, 1) / Math.max(56, pxPer(i.pos) * 4), 'rr_critters', () => tapIsles(i.pos));
    for (const b of BALLOONS) offer(away(sp.set(b[0], b[1], b[2]).clone(), px, py) / Math.max(48, pxPer(isles[0].pos) * 2.4), 'rr_critters', () => tapIsles({ x: b[0], y: b[1], z: b[2] }));
    offer(away(comet.position, px, py) / 50, 'rr_comet', tapComet);
    for (const p of planets) offer(away(p.obj.position, px, py) / Math.max(44, pxPer(p.obj.position) * p.r * 1.15), 'rr_planet' + p.i, () => tapPlanet(p));
    if (sunDisc.visible) offer(away(sunDisc.position, px, py) / 46, 'sun', cycleTime);
    offer(away(arch.position, px, py, BEAM) / 60, 'rr_arch', startRace);
    offer(away(stand.position, px, py, 1.5) / 60, 'rr_stand', cheer);
    offer(away(launcher.position, px, py, 0.6) / 50, 'rr_fire', fireworks);
    if (act) act();
    return act ? name : '';
  }

  // ---------------------------------------------------------------- per frame
  let sparkIn = 0, sparkAt = 0;
  const EXHAUST = { color: ['#ffe58a', '#ff9a3d', '#ffffff'], speed: 0.6, up: 0.7, size: 0.13, life: 0.45, g: 1 };
  function update(real, t) {
    sched.update(real);
    own.update(real);
    if (!sched.has('arch')) { pace = 1; gather = false; }
    stepRace(real);
    const dt = real * (1 - slow * 0.68); // the photo finish: only the racers slow down
    trackMat.map.offset.y = mod(trackMat.map.offset.y - real * 0.35, 1);
    stepPulses(real);

    for (const k of karts) { race(k, dt, t); stepPower(k, dt, t); }
    stepOrder(real);
    for (const k of karts) { placeKart(k, dt, t); remember(k); }
    wheels.instanceMatrix.needsUpdate = arms.instanceMatrix.needsUpdate = discs.instanceMatrix.needsUpdate = true;
    placePower(dt, t);
    stepTrails();
    stepTags(real);
    { // the cup glides to whoever has just taken the lead
      const p = order[0].obj.position;
      up.set(p.x, p.y + 3.05 + Math.sin(t * 3) * 0.12, p.z);
      if (cup.position.distanceToSquared(up) > 900) cup.position.copy(up);
      cup.position.lerp(up, 1 - Math.exp(-real * 9));
      cup.rotation.y = t * 1.8;
    }
    if ((sparkIn -= dt) <= 0) { // exhaust: one spark at a time, each kart in turn
      sparkIn = 0.035;
      const k = karts[sparkAt++ % NK];
      wp.set(sparkAt % 4 < 2 ? 0.24 : -0.24, 0.6, -1.5).applyMatrix4(k.obj.matrix);
      parts.emit(1, wp.x, wp.y, wp.z, EXHAUST);
    }

    for (const p of pads) {
      p.charged = Math.max(0, p.charged - dt); p.flash = Math.max(0, p.flash - dt);
      const lit = p.charged > 0 || p.flash > 0;
      const g = lit ? 0.7 + 0.3 * Math.sin(t * 24) : 0.75 + 0.25 * Math.sin(t * 5 + p.i * 2);
      p.chev.material.color.setRGB(g * (lit ? 1 : 0.2), g, g * (lit ? 0.35 : 1));
    }
    for (const b of chimes) {
      b.spin += real * 0.9;
      b.pos.copy(b.home); b.pos.y += Math.sin(t * 1.1 + b.i * 1.7) * 0.35 + b.hop;
      stars.setMatrixAt(b.i, mat4.compose(b.pos, e3(0, b.spin + b.extra, 0), up.setScalar(b.size)));
    }
    stars.instanceMatrix.needsUpdate = true;
    for (const p of planets) p.obj.rotation.y += real * p.spin;
    bulbs.rotation.z -= real * loopV;
    board.rotation.y = Math.atan2(camera.position.x - board.position.x, camera.position.z - board.position.z);
    stepCrowd(real, t);
    placeBalloons(t);
    cometA += real * cometV;
    placeComet();
    parts.step(real);
  }

  function reset() {
    pace = 1;
    for (const k of karts) k.boost = k.kick = k.shield = k.cannon = k.wob = k.item = 0;
    for (const p of pads) p.charged = p.flash = 0;
    for (const q of puddles) q.life = Math.min(q.life, 0.4);
  }

  // ---------------------------------------------------------------- sounds
  const n2f = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const pluck = (s, t0, n, vol, dur, type = 'triangle') => { s.tone({ at: t0, dur, type, f: n2f(n), low: 2400, vol }); };
  // A merry-go-round waltz of our own: sixteen bars of three, a third of a second to the beat, so
  // sixteen seconds. The engine blends second 16-17 into second 0-1, so the notes of the very
  // first beats are written at the end instead, where the blend starts at full level.
  function bed(s) {
    const BEAT = 1 / 3, note = (q, n, vol, dur, type) => pluck(s, q * BEAT < 0.45 ? q * BEAT + 16 : q * BEAT, n, vol, dur, type);
    const D = [50, 62, 66, 69], G = [43, 62, 67, 71], A = [45, 61, 64, 69], Bm = [47, 62, 66, 71], Em = [40, 64, 67, 71], Fm = [42, 61, 66, 69];
    [D, D, G, D, Bm, A, G, A, D, Fm, G, D, Em, A, D, A].forEach(([b, ...c], bar) => {
      note(bar * 3, b, 0.62, 0.4);
      for (const q of [1, 2]) for (const n of c) note(bar * 3 + q, n, 0.15, 0.16);
      s.noise({ at: (bar * 3 + 2) * BEAT, dur: 0.05, type: 'highpass', f: 6000, vol: 0.1, attack: 0.001 });
    });
    [[2, 78, 0.5], [2.5, 76, 0.5], [3, 74, 2], [5, 76, 1], [6, 79, 1.5], [7.5, 78, 0.5], [8, 76, 1], [9, 78, 2.5], [12, 74, 1], [13, 78, 1], [14, 83, 1], [15, 81, 2], [17, 76, 1], [18, 74, 1], [19, 76, 1], [20, 79, 1], [21, 76, 2.5],
      [24, 81, 1], [25, 86, 1], [26, 81, 1], [27, 78, 1.5], [28.5, 76, 0.5], [29, 73, 1], [30, 74, 1], [31, 79, 1], [32, 83, 1], [33, 81, 2], [35, 78, 1], [36, 79, 1], [37, 76, 1], [38, 71, 1], [39, 73, 1], [40, 76, 1], [41, 81, 1], [42, 78, 1.5], [43.5, 76, 0.5], [44, 74, 1], [45, 76, 1], [46, 73, 1], [47, 69, 1], [48, 74, 1.4]]
      .forEach(([q, n, d]) => { s.tone({ at: q * BEAT, dur: d * BEAT * 1.1, type: 'square', f: n2f(n), low: 1500, vib: [6, 5], vol: 0.13, attack: 0.02 }); s.tone({ at: q * BEAT, dur: d * BEAT, f: n2f(n + 12), vol: 0.06, attack: 0.02 }); });
  }

  return {
    group, presets: PRESETS,
    camera: { pos: [23, 17.6, 27], target: [0, 2.2, 0], minDistance: 12, maxDistance: 46, maxPolarAngle: 1.95 },
    fog: { near: 90, far: 480, color: 'horizon' },
    sounds: {
      rr_bed: [17, 0.1, 0, bed],
      rr_boost: [1.4, 0.6, 0.03, (s) => {
        s.noise({ dur: 1.2, f: [[0, 500], [0.35, 3800], [1.1, 900]], q: 0.8, vol: 0.6, env: [[0.12, 1], [0.5, 0.6], [1.2, 0]] });
        s.tone({ dur: 0.9, type: 'sawtooth', f: [[0, 130], [0.4, 420], [0.85, 300]], low: 1300, vol: 0.4, env: [[0.08, 0.9], [0.5, 0.6], [0.9, 0]] });
        [72, 76, 79, 83, 86, 91].forEach((n, i) => pluck(s, 0.05 + i * 0.07, n, 0.4, 0.4));
      }],
      // a two-syllable "ya-hey", played faster or slower for each driver
      rr_hey: [0.7, 0.45, 0.03, (s) => { s.tone({ dur: 0.2, type: 'sawtooth', f: [[0, 300], [0.18, 430]], low: 1500, vib: [9, 8], vol: 0.6, env: [[0.03, 1], [0.15, 0.7], [0.2, 0]] }); s.tone({ at: 0.22, dur: 0.42, type: 'sawtooth', f: [[0, 520], [0.12, 640], [0.4, 460]], low: 2100, vib: [9, 14], vol: 0.7, env: [[0.04, 1], [0.25, 0.7], [0.42, 0]] }); }],
      // glass, then seven colours fanning out
      rr_prism: [1.3, 0.5, 0.02, (s) => { s.noise({ dur: 0.09, type: 'highpass', f: 5200, vol: 0.5, attack: 0.001 }); [93, 90, 95, 88, 97, 92, 100].forEach((n, i) => { s.tone({ at: 0.02 + i * 0.035, dur: 0.9 - i * 0.05, f: n2f(n), vol: 0.32, attack: 0.002 }); s.tone({ at: 0.02 + i * 0.035, dur: 0.3, f: n2f(n) * 2.76, vol: 0.1, attack: 0.002 }); }); }],
      rr_bubble: [1.1, 0.5, 0.03, (s) => { s.tone({ dur: 0.7, f: [[0, 170], [0.55, 620]], vib: [14, 26], vol: 0.8, env: [[0.1, 1], [0.5, 0.7], [0.7, 0]] }); [0.45, 0.58, 0.68, 0.8].forEach((a, i) => s.tone({ at: a, dur: 0.12, f: [[0, 500 + i * 190], [0.1, 1000 + i * 260]], vol: 0.35 })); }],
      rr_popper: [0.7, 0.6, 0.06, (s) => { s.noise({ dur: 0.12, type: 'lowpass', f: 1800, vol: 1, attack: 0.001 }); s.tone({ dur: 0.14, f: [[0, 340], [0.12, 110]], vol: 0.8, attack: 0.001 }); s.noise({ at: 0.08, dur: 0.5, type: 'highpass', f: 4200, vol: 0.25, flutter: [34, 0.5] }); s.tone({ at: 0.06, dur: 0.4, type: 'sawtooth', f: [[0, 390], [0.38, 640]], low: 1200, vib: [26, 40], vol: 0.2 }); }],
      rr_jelly: [0.95, 0.55, 0.05, (s) => { s.tone({ dur: 0.9, f: [[0, 260], [0.12, 130], [0.24, 230], [0.38, 140], [0.54, 200], [0.85, 150]], vib: [17, 30], vol: 0.9, env: [[0.02, 1], [0.5, 0.55], [0.9, 0]] }); s.noise({ dur: 0.2, f: 500, q: 2, vol: 0.5 }); }],
      rr_cloud: [1.6, 0.5, 0.03, (s) => { s.noise({ dur: 1.5, f: [[0, 350], [0.7, 1500], [1.4, 700]], q: 0.6, vol: 0.8, env: [[0.25, 1], [0.9, 0.5], [1.5, 0]] }); [62, 69, 74, 78, 81].forEach((n, i) => s.tone({ at: 0.1 + i * 0.13, dur: 0.8, f: n2f(n), vib: [5, 4], vol: 0.24, attack: 0.08 })); }],
      rr_finish: [2.6, 0.55, 0, (s) => {
        [0, 0.11, 0.26, 0.4].forEach((a) => { s.noise({ at: a, dur: 0.03, type: 'highpass', f: 3000, vol: 0.5, attack: 0.001 }); s.noise({ at: a + 0.05, dur: 0.03, f: 1500, vol: 0.4, attack: 0.001 }); }); // shutters
        [[0.45, [62, 66, 69], 0.3], [0.8, [67, 71, 74], 0.3], [1.15, [64, 69, 73], 0.28], [1.5, [69, 74, 78, 86], 1]].forEach(([a, c, d]) => c.forEach((n) => s.tone({ at: a, dur: d, type: 'sawtooth', f: n2f(n), low: 2200, vib: [6, 4], vol: 0.2, env: [[0.03, 1], [d * 0.6, 0.7], [d, 0]] })));
      }],
      rr_critters: [2.2, 0.5, 0.03, (s) => { for (let i = 0; i < 16; i++) { const f = 520 + (i * 173) % 620, a = (i * 0.37) % 1.7; s.tone({ at: a, dur: 0.24, type: 'triangle', f: [[0, f], [0.1, f * 1.6], [0.22, f * 1.25]], vib: [21, 40], vol: 0.35, env: [[0.04, 1], [0.24, 0]] }); } }],
      rr_loop: [2.6, 0.45, 0, (s) => { for (let i = 0; i < 26; i++) { const a = 1.25 - Math.cos(i / 25 * Math.PI) * 1.2; pluck(s, a, [62, 67, 69, 74, 76][i % 5] + 12 * (Math.floor(i / 5) % 2), 0.35, 0.22, 'square'); } s.noise({ dur: 2.4, f: [[0, 400], [1.2, 2200], [2.3, 400]], q: 1.5, vol: 0.3, env: [[1.2, 1], [2.4, 0]] }); }],
      rr_beep: [0.35, 0.5, 0, (s) => { s.tone({ dur: 0.3, type: 'square', f: 440, low: 1800, vol: 0.5 }); s.tone({ dur: 0.25, f: 880, vol: 0.3 }); }],
      rr_go: [1.2, 0.6, 0, (s) => [69, 76, 81, 85].forEach((n) => s.tone({ dur: 1.1, type: 'square', f: n2f(n), low: 2600, vol: 0.28, env: [[0.01, 1], [0.6, 0.7], [1.1, 0]] }))],
      rr_pad: [0.7, 0.5, 0, (s) => { s.tone({ dur: 0.5, type: 'triangle', f: [[0, 260], [0.45, 1250]], vol: 0.7 }); [0, 0.1, 0.2].forEach((a, i) => s.tone({ at: a, dur: 0.25, f: 700 * (1 + i * 0.34), vol: 0.35 })); }],
      rr_star: [1.5, 0.45, 0, (s) => [[1, 1], [2, 0.4], [2.76, 0.35], [5.4, 0.15]].forEach(([m, v]) => s.tone({ dur: 1.4 / Math.sqrt(m), f: 784 * m, vol: v * 0.6, attack: 0.002 }))],
      rr_planet: [1.9, 0.6, 0.02, (s) => { s.tone({ dur: 1.8, f: [[0, 110], [0.5, 230], [1.7, 90]], vib: [7, 22], vol: 0.8, env: [[0.06, 1], [1, 0.7], [1.8, 0]] }); s.tone({ dur: 1.6, type: 'triangle', f: [[0, 330], [0.5, 690], [1.5, 270]], vib: [7, 50], vol: 0.25, env: [[0.06, 1], [1.6, 0]] }); }],
      rr_comet: [2.2, 0.5, 0.03, (s) => { s.noise({ dur: 2.1, f: [[0, 5200], [2, 700]], q: 1.4, vol: 0.5, env: [[0.3, 1], [2.1, 0]] }); for (let i = 0; i < 12; i++) s.tone({ at: i * 0.13, dur: 0.3, f: n2f(100 - i * 2 - (i % 3)), vol: 0.25 }); }],
      rr_cheer: [3.4, 0.6, 0.03, (s) => {
        s.noise({ dur: 3.3, f: [[0, 700], [0.5, 1300], [3.2, 850]], q: 0.7, vol: 0.9, env: [[0.35, 1], [2, 0.7], [3.3, 0]], flutter: [11, 0.25] });
        for (let i = 0; i < 9; i++) { const f = 280 + (i * 97) % 330, a = (i * 0.29) % 1.7; s.tone({ at: a, dur: 0.8, type: 'sawtooth', f: [[0, f], [0.3, f * 1.5], [0.75, f * 1.2]], low: 1300, vol: 0.12, vib: [6, 8], env: [[0.12, 1], [0.5, 0.8], [0.8, 0]] }); }
        [0.5, 1.6].forEach((a) => s.tone({ at: a, dur: 0.5, f: [[0, 1700], [0.15, 2600], [0.45, 1900]], vol: 0.18 }));
      }],
      rr_fizz: [0.85, 0.35, 0.08, (s) => { s.tone({ dur: 0.8, f: [[0, 600], [0.78, 2500]], vib: [16, 60], vol: 0.6, env: [[0.08, 0.8], [0.8, 0]] }); s.noise({ dur: 0.8, f: 3400, vol: 0.4, env: [[0.05, 1], [0.8, 0]] }); }],
      rr_bang: [1.4, 0.75, 0.12, (s) => { s.tone({ dur: 0.45, f: [[0, 160], [0.4, 42]], attack: 0.002 }); s.noise({ dur: 0.6, type: 'lowpass', f: [[0, 3200], [0.5, 300]], vol: 0.9, attack: 0.002 }); for (let i = 0; i < 18; i++) s.noise({ at: 0.25 + i * 0.055, dur: 0.03, type: 'highpass', f: 4200, vol: 0.3 * (1 - i / 20), attack: 0.001 }); }],
      rr_pulse: [1.3, 0.45, 0, (s) => [60, 62, 64, 67, 69, 72, 76].forEach((n, i) => pluck(s, i * 0.08, n + 7, 0.5, 0.5))],
    },
    loopNames: ['rr_bed'],
    joins: [...karts.map((k) => 'kart' + k.i), 'rr_arch', ...pads.map((p) => 'rr_pad' + p.i), ...planets.map((p) => 'rr_planet' + p.i), ...chimes.map((b) => 'rr_star' + b.i), 'rr_comet', 'rr_stand', 'rr_fire', 'rr_track', 'rr_prism', 'rr_critters', 'rr_loop', 'sun'],

    onLighting(cur) {
      paintSky(cur);
      trackMat.color.copy(cur.colors.track);
      karts.forEach((k, i) => discs.setColorAt(i, col.copy(k.tint).multiplyScalar(cur.nums.under * 1.3)));
      discs.instanceColor.needsUpdate = true;
      discs.material.opacity = 0.4 + 0.45 * cur.nums.under;
    },
    onTime() { audio.setBeds(['rr_bed']); },
    busy: () => sched.busy(),
    reset, tap, update,
    debug: { karts, pads, planets, chimes, comet, arch, stand, launcher, loop, isles, prisms, puddles, order, board, track, LEN, START, trackAt, ahead, useItem, tapPrism, startRace, finish, parts, get flyer() { return flyer; }, set nextLine(v) { nextLine = v; } },

    dispose() {
      parts.dispose();
      for (const m of [wheels, arms, discs, stars, crowd, balloons, prismMesh, shields, cannons, jellies, clouds]) m.dispose();
      disposeObject(group);
    },
  };
}
