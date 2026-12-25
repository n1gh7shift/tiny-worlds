// Host shell: renderer, camera, sky/sun/stars, the lighting engine, clock, banner plane,
// audio, the menu and the scene switcher. It knows nothing about any particular scene; each
// scene (scenes/*.js) plugs in through the small contract documented in scenes/SCENE_API.md.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createAudio } from './audio.js';
import { emulateInstancing } from './instancing.js';
import { timeOfDay, timeText, dateText } from './daytime.js';
import { createPlane } from './plane.js';
import { press as sendPress, sendVolume } from './joins.js';
import { initCrestron } from './crestron.js';
import { SCENES, DEFAULT_SCENE } from './scenes/index.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const C = (hex) => new THREE.Color(hex);
const lerp = (a, b, t) => a + (b - a) * t;

// Panels have no devtools: put any error on screen.
function showError(msg) {
  const el = $('error');
  el.textContent = msg;
  el.style.display = 'block';
}
window.addEventListener('error', (e) => showError('Error: ' + e.message));

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
// Wait for n frames, but never longer than limit ms: a hidden page gets no frames at all.
const nextFrames = (n, limit) => new Promise((done) => {
  const timer = setTimeout(done, limit);
  const step = () => { if (n-- > 0) requestAnimationFrame(step); else { clearTimeout(timer); done(); } };
  step();
});

// ---------------------------------------------------------------- lighting presets
// A preset is plain data on the scene. Any string value is a colour that cross-fades; any
// number cross-fades too; el/az/discEl place the sun. Scenes read their own extra keys
// (water colour, window glow, …) back out of `cur` in their onLighting().
const DIR_KEYS = new Set(['el', 'az', 'discEl']);
function resolvePreset(p) {
  const o = { colors: {}, nums: {} };
  for (const k in p) {
    if (DIR_KEYS.has(k)) continue;
    const v = p[k];
    if (typeof v === 'string') o.colors[k] = C(v);
    else o.nums[k] = v;
  }
  const el = THREE.MathUtils.degToRad(p.el ?? 45), az = THREE.MathUtils.degToRad(p.az ?? 0);
  const discEl = THREE.MathUtils.degToRad(p.discEl === undefined ? (p.el ?? 45) : p.discEl);
  o.dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  o.discDir = new THREE.Vector3(Math.cos(discEl) * Math.cos(az), Math.sin(discEl), Math.cos(discEl) * Math.sin(az));
  return o;
}

function makeStars() {
  let s = 7;
  const rand = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const pos = [];
  for (let i = 0; i < 600; i++) {
    const y = 0.05 + rand() * 0.95, a = rand() * Math.PI * 2, r = Math.sqrt(1 - y * y);
    pos.push(Math.cos(a) * r * 450, y * 450, Math.sin(a) * r * 450);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color: '#ffffff', size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  return new THREE.Points(g, mat);
}

function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: C('#2f7fd1') }, uHorizon: { value: C('#bfe2f2') },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: C('#ffffff') }, uGlow: { value: 0.3 },
    },
    vertexShader: `varying vec3 vDir;
      void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uGlow;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = mix(uHorizon, uTop, pow(max(d.y, 0.0), 0.55));
        float s = max(dot(d, uSunDir), 0.0);
        col += uSunColor * uGlow * (pow(s, 6.0) * 0.35 + pow(s, 60.0) * 0.6);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(500, 32, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), mat);
}

// ---------------------------------------------------------------- app
function init() {
  const canvas = $('scene');
  emulateInstancing(canvas); // only does anything on a chip that can't draw instances itself
  let renderer;
  if (params.has('webgl1')) {
    const context = canvas.getContext('webgl', { antialias: true });
    if (!context) throw new Error('WebGL 1 is not available');
    renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true });
  } else {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  }
  const maxRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  let ratio = Math.min(maxRatio, 1), ceiling = maxRatio;
  renderer.setPixelRatio(ratio);
  function adaptResolution(rate) {
    let next = ratio;
    if (rate < 27) { ceiling = ratio * 0.95; next = Math.max(ratio * 0.85, 0.6); }
    else if (rate > 50) next = Math.min(ratio * 1.12, ceiling);
    if (Math.abs(next - ratio) < 0.02) return;
    ratio = next;
    renderer.setPixelRatio(ratio);
  }
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const glVersion = renderer.capabilities.isWebGL2 ? 'WebGL 2' : 'WebGL 1';

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#bfe2f2', 70, 480);

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 1200);
  let HOME_POS = new THREE.Vector3(20, 8.5, 20);
  let HOME_TARGET = new THREE.Vector3(0, 2.4, 0);
  camera.position.copy(HOME_POS);

  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(HOME_TARGET);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = 10;
  controls.maxDistance = 70;
  controls.maxPolarAngle = Math.PI / 2 - 0.06;
  controls.rotateSpeed = 0.7;
  controls.autoRotateSpeed = 0.6;
  controls.update();

  const sky = makeSky();
  scene.add(sky);
  const stars = makeStars();
  scene.add(stars);
  const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(12, 16, 8), new THREE.MeshBasicMaterial({ color: '#fff6d0', fog: false }));
  scene.add(sunDisc);

  const hemi = new THREE.HemisphereLight('#d6ecff', '#e3c995', 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1dc', 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 120 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const audio = createAudio(camera);

  // ---------------------------------------------------------- idle / interaction state
  let autoSpin = true, lastTouch = -1e9, tween = null;
  const hint = $('hint');
  function touched() { lastTouch = performance.now(); hint.classList.add('hidden'); }
  controls.addEventListener('start', () => { controls.autoRotate = false; lastTouch = performance.now(); tween = null; hint.classList.add('hidden'); });
  controls.addEventListener('end', () => { lastTouch = performance.now(); });

  // ---------------------------------------------------------- the lighting engine
  let scheduled = timeOfDay(new Date());
  let currentTime = scheduled;
  let cur = null, target = null; // set when a scene loads
  function applyLighting() {
    sky.material.uniforms.uTop.value.copy(cur.colors.top);
    sky.material.uniforms.uHorizon.value.copy(cur.colors.horizon);
    sky.material.uniforms.uSunDir.value.copy(cur.discDir);
    sky.material.uniforms.uSunColor.value.copy(cur.colors.sun);
    sky.material.uniforms.uGlow.value = cur.nums.glow ?? 0.3;
    scene.fog.color.copy(cur.colors[active.fog?.color || 'horizon'] || cur.colors.horizon);
    sun.color.copy(cur.colors.sun);
    sun.intensity = cur.nums.sunI ?? 2.6;
    sun.position.copy(cur.dir).multiplyScalar(50);
    sunDisc.position.copy(cur.discDir).multiplyScalar(440);
    sunDisc.material.color.copy(cur.colors.disc || cur.colors.sun);
    sunDisc.visible = (cur.nums.discShow ?? 1) > 0.01;
    hemi.color.copy(cur.colors.hemiSky);
    hemi.groundColor.copy(cur.colors.hemiGround);
    hemi.intensity = cur.nums.hemiI ?? 1;
    stars.material.opacity = cur.nums.stars ?? 0;
    stars.visible = (cur.nums.stars ?? 0) > 0.01;
    if (active.onLighting) active.onLighting(cur, currentTime);
  }
  function stepLighting(dt) {
    const k = 1 - Math.exp(-dt * 2.2);
    for (const key in cur.colors) cur.colors[key].lerp(target.colors[key], k);
    for (const key in cur.nums) cur.nums[key] = lerp(cur.nums[key], target.nums[key], k);
    cur.dir.lerp(target.dir, k).normalize();
    cur.discDir.lerp(target.discDir, k).normalize();
    applyLighting();
  }

  const timeButtons = document.querySelectorAll('[data-time]');
  function setTime(name) {
    currentTime = name;
    target = resolvePreset(active.presets[name]);
    timeButtons.forEach((b) => b.classList.toggle('on', b.dataset.time === name));
    if (active.onTime) active.onTime(name);
  }
  timeButtons.forEach((b) => b.addEventListener('click', () => { sendPress('btn:' + b.dataset.time); setTime(b.dataset.time); }));

  // ---------------------------------------------------------- the scene manager
  let active = null;
  const ctx = {
    THREE, scene, camera, controls, renderer, audio, params, sendPress, sunDisc,
    preset: () => currentTime,
    touched,
    cycleTime: () => {
      const order = ['day', 'sunset', 'night'];
      audio.play('chime', null);
      setTime(order[(order.indexOf(currentTime) + 1) % 3]);
    },
  };
  const sceneButtons = document.querySelectorAll('[data-scene]');
  const clock = new THREE.Clock();
  let frames = 0, fpsTime = 0, fps = 0, tick = 0, measured = 0;
  // Forget the time a load took: no jump in the scene's clock, and no false "slow panel" reading.
  function resetClock() { clock.oldTime = performance.now(); frames = fpsTime = measured = 0; }
  function loadScene(key) {
    const def = SCENES[key] || SCENES[DEFAULT_SCENE];
    if (active) {
      scene.remove(active.group);
      try { active.dispose(); } catch (e) { console.error('dispose: ' + e.message); }
    }
    active = def.create(ctx);
    active.key = key;
    scene.add(active.group);

    // camera + controls for the new scene
    const cam = active.camera || {};
    HOME_POS = new THREE.Vector3(...(cam.pos || [20, 8.5, 20]));
    HOME_TARGET = new THREE.Vector3(...(cam.target || [0, 2.4, 0]));
    controls.minDistance = cam.minDistance ?? 10;
    controls.maxDistance = cam.maxDistance ?? 70;
    controls.maxPolarAngle = cam.maxPolarAngle ?? (Math.PI / 2 - 0.06);
    camera.position.copy(HOME_POS);
    controls.target.copy(HOME_TARGET);
    controls.update();

    // fog, lighting, sounds, beds
    if (active.fog) { scene.fog.near = active.fog.near; scene.fog.far = active.fog.far; }
    cur = resolvePreset(active.presets[currentTime]);
    target = resolvePreset(active.presets[currentTime]);
    applyLighting();
    if (active.sounds) audio.registerSounds(active.sounds, active.loopNames || []);
    if (active.onTime) active.onTime(currentTime);

    timeButtons.forEach((b) => b.classList.toggle('on', b.dataset.time === currentTime));
    sceneButtons.forEach((b) => b.classList.toggle('on', b.dataset.scene === key));
    renderer.compile(scene, camera);
    renderer.shadowMap.needsUpdate = true;
    lastTouch = -1e9;
    tween = null;
    resetClock();
    try { localStorage.setItem('scene-3d', key); } catch (e) { /* storage off */ }
  }
  function loadOr(key, fallback) {
    try { loadScene(key); } catch (e) {
      showError(`${key} could not load: ${e && e.message ? e.message : e}`);
      loadScene(fallback);
    }
  }

  // ---------------------------------------------------------- loading screen
  // loading: the screen is up (from the page load on) and touches are ignored. frozen: nothing moves or renders.
  let loading = true, frozen = false;
  // A blurred still of the scene. WebGL only lets us copy a frame in the task that drew it, and the
  // panel is too slow for a CSS blur, so: shrink it in steps, then grow it back, smoothing each time.
  function snapshot() {
    const shot = $('loadShot'), h = Math.max(Math.round(20 * canvas.height / canvas.width), 1);
    const copy = (from, to, k) => { to.width = 20 * k; to.height = h * k; to.getContext('2d').drawImage(from, 0, 0, to.width, to.height); return to; };
    let pic = canvas;
    renderer.render(scene, camera);
    for (const k of [8, 4, 2, 4]) pic = copy(pic, document.createElement('canvas'), k);
    copy(pic, shot, 8);
    const g = shot.getContext('2d');
    g.fillStyle = 'rgba(6,18,30,.42)'; // so the spinner reads over snow
    g.fillRect(0, 0, shot.width, shot.height);
  }
  async function endLoading(since) {
    frozen = false;
    resetClock();
    await nextFrames(3, 1500); // the first frames stutter while shaders and textures go up
    await pause(500 - (performance.now() - since));
    $('load').classList.add('fade');
    await pause(320);
    document.body.classList.remove('loading');
    $('load').classList.remove('fade');
    loading = false;
    resetClock();
  }
  // What the scene buttons use: freeze, blur, spin, build, reveal. Resolves true if the scene changed.
  async function switchTo(key) {
    if (loading || key === active.key) return false;
    const from = active.key, since = performance.now(), button = [...sceneButtons].find((b) => b.dataset.scene === key);
    loading = frozen = true;
    press = swipe = null;
    openMenu(false);
    try {
      $('loadName').textContent = button ? button.textContent : key;
      document.body.classList.add('loading');
      snapshot();
      await nextFrames(2, 400); // the build blocks the page: have the spinner on screen first
      loadOr(key, from);
    } catch (e) { showError('Error: ' + (e && e.message ? e.message : e)); }
    await endLoading(since);
    return active.key === key;
  }
  sceneButtons.forEach((b) => b.addEventListener('click', () => {
    if (loading || b.dataset.scene === active.key) return;
    sendPress('scene:' + b.dataset.scene);
    switchTo(b.dataset.scene);
  }));
  // Lifting a finger still gets through, or a camera drag from before the load would never end.
  for (const type of ['pointerdown', 'pointermove', 'click']) window.addEventListener(type, (e) => { if (loading) e.stopImmediatePropagation(); }, true);

  // pick the first scene: URL ?scene=, else last used, else default
  let startScene = params.get('scene');
  if (!startScene || !SCENES[startScene]) { try { startScene = localStorage.getItem('scene-3d'); } catch (e) { /* */ } }
  if (!startScene || !SCENES[startScene]) startScene = DEFAULT_SCENE;
  loadOr(startScene, DEFAULT_SCENE);

  // ---------------------------------------------------------- pointer routing to the active scene
  // Capture phase, so a scene that grabs its hero object can stop a camera drag starting.
  window.addEventListener('pointerdown', (e) => { if (active.pointerDown && active.pointerDown(e)) e.stopPropagation(); }, true);
  window.addEventListener('pointermove', (e) => { if (active.pointerMove) active.pointerMove(e); }, true);
  window.addEventListener('pointerup', (e) => { if (!loading && active.pointerUp) active.pointerUp(e); }, true);
  window.addEventListener('pointercancel', (e) => { if (!loading && active.pointerCancel) active.pointerCancel(e); }, true);

  // A clean tap on the canvas (short, no drag) goes to the scene's tap().
  let press = null;
  canvas.addEventListener('pointerdown', (e) => { press = e.isPrimary ? { x: e.clientX, y: e.clientY, at: performance.now() } : null; });
  canvas.addEventListener('pointerup', (e) => {
    if (press && e.isPrimary && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 14 && performance.now() - press.at < 500) {
      sendPress(active.tap(e.clientX, e.clientY));
    }
    press = null;
  });

  // ---------------------------------------------------------- clock + banner plane
  function tickClock() {
    const d = new Date(), due = timeOfDay(d);
    $('time').textContent = timeText(d);
    $('date').textContent = dateText(d);
    if (due !== scheduled) { scheduled = due; setTime(due); }
    const m = Math.floor(d.getTime() / 60000), hud = $('hud').style;
    hud.setProperty('--sx', (8 * Math.sin((m * 2 * Math.PI) / 9)).toFixed(1) + 'px');
    hud.setProperty('--sy', (8 * Math.sin((m * 2 * Math.PI) / 7)).toFixed(1) + 'px');
  }
  tickClock();
  setInterval(tickClock, 1000);
  const plane = createPlane({
    canvas: $('plane'), hit: $('planeHit'),
    text: () => { const d = new Date(); return [timeText(d), dateText(d)]; },
    look: () => currentTime,
    onFly: () => audio.play('plane', null),
    onCatch: () => { sendPress('plane'); audio.play('loop', null); },
  });
  if (PLANE_CHECK) { $('stats').classList.add('open'); setInterval(() => { if (plane.state().x > 450 && plane.state().x < 850 && !plane.state().loops) plane.loop(); }, 200); }

  // ---------------------------------------------------------- HUD buttons
  $('btnInfo').addEventListener('click', () => { sendPress('btn:info'); $('stats').classList.toggle('open'); });

  // Bottom menu: swipe up from the bottom edge (or tap the arrow). Swipe down, touch elsewhere or 8 s closes it.
  const menu = $('menu');
  let menuTimer = 0, swipe = null;
  function openMenu(open) {
    if (open && !menu.classList.contains('open')) sendPress('menu:open');
    menu.classList.toggle('open', open);
    clearTimeout(menuTimer);
    if (open) menuTimer = setTimeout(openMenu, 8000, false);
  }
  window.addEventListener('pointerdown', (e) => {
    if (!menu.contains(e.target)) { openMenu(false); return; }
    if (menu.classList.contains('open')) openMenu(true);
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, handle: $('handle').contains(e.target) };
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const up = swipe.y - e.clientY;
    if (Math.abs(up) < 30 || Math.abs(up) < Math.abs(e.clientX - swipe.x)) return;
    swipe = null;
    openMenu(up > 0);
  }, true);
  window.addEventListener('pointerup', (e) => {
    if (swipe && e.pointerId === swipe.id && swipe.handle && Math.abs(e.clientX - window.innerWidth / 2) < 100
      && Math.hypot(e.clientX - swipe.x, e.clientY - swipe.y) < 14) openMenu(!menu.classList.contains('open'));
    swipe = null;
  }, true);
  window.addEventListener('pointercancel', () => { swipe = null; }, true);

  const btnSpin = $('btnSpin');
  btnSpin.addEventListener('click', () => {
    sendPress('btn:spin');
    autoSpin = !autoSpin;
    btnSpin.classList.toggle('on', autoSpin);
    if (!autoSpin) controls.autoRotate = false;
    lastTouch = -1e9;
  });
  const btnShadow = $('btnShadow');
  btnShadow.addEventListener('click', () => {
    sendPress('btn:shadows');
    sun.castShadow = !sun.castShadow;
    btnShadow.classList.toggle('on', sun.castShadow);
  });

  // Sound drawer
  const drawer = $('sound'), slider = $('volume'), btnMute = $('btnMute');
  let volume = 10, muted = false, closing = 0;
  try { ({ volume, muted } = { volume, muted, ...JSON.parse(localStorage.getItem('beach-volume')) }); } catch (e) { /* storage not available */ }
  function openDrawer(open) {
    drawer.classList.toggle('open', open);
    $('btnSound').setAttribute('aria-expanded', open);
    clearTimeout(closing);
    if (open) closing = setTimeout(openDrawer, 6000, false);
  }
  function setSound(vv, m) {
    volume = vv; muted = m;
    const off = muted || volume === 0;
    slider.value = volume;
    slider.style.setProperty('--v', volume + '%');
    $('volumeText').textContent = volume + '%';
    btnMute.textContent = muted ? 'Unmute' : 'Mute';
    btnMute.classList.toggle('on', muted);
    drawer.classList.toggle('muted', off);
    drawer.classList.toggle('low', volume < 40);
    audio.setVolume(off ? 0 : volume / 100);
    try { localStorage.setItem('beach-volume', JSON.stringify({ volume, muted })); } catch (e) { /* storage not available */ }
  }
  setSound(volume, muted);
  $('btnSound').addEventListener('click', () => { sendPress('btn:sound'); openDrawer(!drawer.classList.contains('open')); });
  slider.addEventListener('input', () => { setSound(+slider.value, false); openDrawer(true); });
  slider.addEventListener('change', () => { sendVolume(volume); audio.play('plip', null); });
  btnMute.addEventListener('click', () => { sendPress('btn:mute'); setSound(volume || 10, !(muted || volume === 0)); openDrawer(true); });
  window.addEventListener('pointerdown', (e) => { if (!drawer.contains(e.target)) openDrawer(false); }, true);
  $('btnReset').addEventListener('click', () => {
    sendPress('btn:reset');
    if (active.reset) active.reset();
    tween = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone() };
  });

  let link = '';
  initCrestron((s) => { link = s; });

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  // ---------------------------------------------------------- loop
  const stats = $('stats');
  window.__scene = { get active() { return active; }, get loading() { return loading; }, loadScene, switchTo, SCENES, controls, audio, plane, getFps: () => fps, camera, info: renderer.info, setTime, glVersion, gpu, home: () => HOME_POS };

  // Hook for the beach tests: the host's parts plus whatever the active scene exposes as `debug`.
  Object.defineProperty(window, '__beach', { get: () => ({ ...active.debug, plane, audio, controls, camera, home: HOME_POS, info: renderer.info, setTime, getFps: () => fps, glVersion, gpu, THREE_Vector3: THREE.Vector3 }) });

  function frame() {
    requestAnimationFrame(frame);
    if (frozen) return;
    const rawDt = clock.getDelta();
    const dt = Math.min(rawDt, 0.1);
    const t = clock.elapsedTime;

    if (autoSpin && !controls.autoRotate && !tween && performance.now() - lastTouch > 5000) controls.autoRotate = true;
    if (tween) {
      tween.t = Math.min(tween.t + dt / 1.2, 1);
      const e = tween.t * tween.t * (3 - 2 * tween.t);
      camera.position.lerpVectors(tween.fromPos, HOME_POS, e);
      controls.target.lerpVectors(tween.fromTarget, HOME_TARGET, e);
      if (tween.t >= 1) { tween = null; lastTouch = performance.now(); }
    }
    controls.update();

    stepLighting(dt);
    const busy = active.busy ? active.busy() : false;
    active.update(dt, t);
    audio.update(dt);
    plane.update(dt);
    if (busy) lastTouch = Math.max(lastTouch, performance.now() - 3000);

    if (measured) { adaptResolution(measured); measured = 0; }
    if (tick++ % (busy ? 2 : 4) === 0) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);

    if (loading) return; // not a fair time to measure
    frames++;
    fpsTime += rawDt;
    if (fpsTime >= 1) {
      fps = Math.round(frames / fpsTime);
      frames = 0;
      if (t > 3) measured = fps;
      fpsTime = 0;
      stats.textContent = `${fps} fps · ${canvas.width}×${canvas.height} · ${glVersion}${gl.instancingEmulated ? ' (copies drawn singly)' : ''} · ${active.key} · ${audio.state()}${link ? ' · ' + link : ''} · ${gpu}`;
    }
  }
  endLoading(0);
  frame();
}

nextFrames(2, 400).then(init).catch((e) => { // let the spinner show first
  document.body.classList.remove('loading');
  showError('3D could not start: ' + (e && e.message ? e.message : e));
});
