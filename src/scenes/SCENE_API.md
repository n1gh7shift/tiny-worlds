# How to build a scene

A scene is one file, `src/scenes/<key>.js`, exporting **`create(ctx)`**. The host
(`src/main.js`) owns the renderer, camera, orbit controls, sky, sun/moon disc, stars, the
cross-fading lighting engine, the clock, the banner plane, audio, the bottom menu and the
scene switcher. Your scene just builds its world and reacts. Study `beach.js` — it is the
reference implementation and uses every hook.

The whole thing runs on a **weak touch-panel GPU** (one is a Mali-450). Keep it low-poly,
flat-shaded and cheap. Target 30 fps+ at 1280×800. No external assets — everything is built
from three.js geometry in code, like the beach.

## `create(ctx)` must return an object with:

```js
return {
  group,                 // THREE.Group — everything you build goes in here (host add/removes it)
  presets: { day, sunset, night },   // lighting data, see below (all three required)
  camera: { pos:[x,y,z], target:[x,y,z], minDistance, maxDistance, maxPolarAngle },
  fog:   { near, far, color },        // color = name of a preset colour key, usually 'horizon'
  sounds,                // optional: extra sound recipes to register (see Audio)
  loopNames,             // optional: which of your sounds are looping ambient beds
  joins,                 // array of join-name strings you pulse (for the processor log)

  update(dt, t),         // every frame. dt = seconds (clamped), t = elapsed seconds
  tap(px, py),           // a clean tap at screen px,py -> return a join name string, or ''
  onLighting(cur, name), // optional: apply your scene-specific lighting (water colour, glow…)
  onTime(name),          // optional: react to day/sunset/night change (e.g. set audio beds)
  busy(),                // optional: true while something animates (host holds the camera still)
  reset(),               // optional: the "Reset view" button calls this (reset your hero toy)
  pointerDown(e)/pointerMove(e)/pointerUp(e)/pointerCancel(e),  // optional: drag a hero object
  dispose(),             // free everything (call disposeObject(group) from kit, stop timers)
};
```

`pointerDown(e)` runs in capture phase; **return `true`** to stop a camera drag from starting
(use it only when the finger is on your draggable hero object). The clean-tap `tap()` is
separate and handles everployday taps — most scenes only need `tap()`.

## `ctx` (given to you)

```
ctx.THREE        three.js
ctx.scene        the real THREE.Scene (you normally only touch ctx-provided things / your group)
ctx.camera       THREE.PerspectiveCamera (shared)
ctx.controls     OrbitControls (shared)
ctx.renderer     WebGLRenderer; ctx.renderer.domElement is the canvas
ctx.audio        the audio engine (see Audio)
ctx.sendPress(name)   pulse a Crestron join by name (you usually return names from tap() instead)
ctx.params       URLSearchParams of the page URL
ctx.sunDisc      the shared sun/moon sphere mesh (beach makes it tappable to cycle time)
ctx.preset()     -> 'day' | 'sunset' | 'night' (the current look)
ctx.touched()    call when the user interacts, so auto-spin pauses and the hint hides
ctx.cycleTime()  advance day -> sunset -> night (handy for a "tap the sun" interaction)
```

Import three.js and the shared toolkit directly:

```js
import * as THREE from 'three';
import { C, lerp, smoothstep, hash, vnoise, makeRand, prep, paint, jitter, mesh,
         flatMat, flatMat2, cloudMat, mergeGeometries, blob, box, tube, cone, model,
         hidden, bubble, makeParticles, makeScheduler, disposeObject, faceCamera,
         pop, hold, clamp01, TAU, TINY } from '../kit.js';
```

## Lighting presets

A preset is **plain data**. Every string value is a colour that cross-fades between times;
every number cross-fades too. `el`/`az`/`discEl` are sun angles in degrees. The host reads
these standard keys; you may add **any extra keys** and read them back in `onLighting(cur)`.

Standard keys (define all in each of day/sunset/night):
```
top, horizon      sky gradient colours
el, az            sun elevation & azimuth (degrees); discEl optional (disc lower than light)
sun               directional light + sun glow colour
sunI              directional light intensity (number)
disc              sun/moon disc colour;   discShow  number 0/1 to hide the disc (default 1)
hemiSky, hemiGround, hemiI    hemisphere light colours + intensity
stars             0..1 star opacity (use 1 for all three presets in a space scene)
glow              sky sun-glow strength (number)
```
Example extra key: the beach adds `water: '#169fb5'` and in `onLighting(cur)` does
`water.material.color.copy(cur.colors.water)`. `cur.colors.<key>` are THREE.Color (already
interpolated); `cur.nums.<key>` are numbers.

## Audio

`ctx.audio.play(name, pos, vol=1, rate=1)` — `pos` is `{x,y,z}` for 3-D panning/distance, or
`null` for everywhere. These base sounds always exist: `chime, plip, plane, loop`. For your
own effects, provide a `sounds` map and register nothing yourself — the host calls
`audio.registerSounds(sounds, loopNames)` for you. A recipe is
`name: [seconds, loudness0to1, pitchVariation, (s) => { …synth… }]`. Copy the **synth style**
from `audio.js` (`s.tone({…})`, `s.noise({…})`). For ambient background, name a looping bed in
`loopNames` and turn it on in `onTime`: `ctx.audio.setBeds(['wind'])` (or `[]` for silence).
If synth is more than you want, you can skip `sounds` and just reuse `chime`/`plip` for taps.

## Build your world like the beach

- Flat-shaded, vertex-coloured low-poly. Use `prep(geometry, C('#hex'))` for a single-colour
  mesh, or `paint(geometry, (centroid,i)=>C(...))` to colour per triangle. `jitter(col, amt,
  rand)` adds natural variation — pass a `makeRand(seed)` so the scene looks the same each boot.
- `mesh(geom, flatMat, castShadow, receiveShadow)`. Ground should `receiveShadow`; props cast.
- Quick solids: `blob`, `box`, `tube`, `cone`, `model(...geoms)` (merges to one mesh).
- `makeParticles(group)` → `{ emit, step, dispose }`; call `step(dt)` in update.
- `makeScheduler()` → `{ play(key, secs, fn(k,t), done), update(dt), busy() }` for scripted
  animations; call `update(dt)` in your update and expose `busy: sched.busy`.
- A terrain height function + a ground mesh built from a subdivided plane works well (see
  `heightAt`/`makeIsland`). Give the camera something ~2.4 high to look at.

## Interactivity (the point of the scene)

Make **lots of things respond to a tap**, like the beach (palms, boat, castle, rocks, clouds,
sun, sand, sea each do something). Aim for **6–10 tappable props** with a little animation,
sound and/or particles each, plus one "hero" moment. In `tap(px, py)` raycast against your
props (see the pattern in `surprises.js`): find what was hit (or the nearest within ~44px),
run its animation, and return a short join name (e.g. `'rocket'`, `'tree3'`). Return `''`
if nothing was hit.

## Test your scene in isolation

```
node test/scene.mjs <key>          # builds just your scene + the real host, screenshots
```
Screenshots land in `preview-shots/<key>/` (day, sunset, night, tapped). It prints any page
error and the fps. **Look at every screenshot** and iterate until it is polished in all three
times of day and nothing errors. You can also pass times: `node test/scene.mjs <key> night`.

Do **not** edit any shared file (`main.js`, `kit.js`, `audio.js`, `scenes/index.js`,
`index.html`, `plane.js`, etc.) — only create your own `src/scenes/<key>.js`. The integration
step wires you into the registry and menu.
