import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {Turmite, parseRule, CHUNK, FORMATIONS, MAX_STATES} from './turmite.js';
import {meshChunk} from './mesher.js';
import {findHighway} from './highway.js';
import {Sound} from './sound.js';

// rule, or rule*ants
const PRESETS = {
  'Cage (LRRL ×48)': 'LRRL*48',
  'Star (UND ×48)': 'UND*48',
  'Flower (LNBLN ×24)': 'LNBLN*24',
  'Jacks (LLBRB ×48)': 'LLBRB*48',
  'Mandala (UDNN ×8)': 'UDNN*8',
  'Coral (LRULL)': 'LRULL',
  'Chaos, then a highway (LRUD)': 'LRUD',
  'Necklace (ULLB)': 'ULLB',
  'Long way round (RLRUUUL)': 'RLRUUUL',
  'Triangles (RRLDDDULRRLLLL)': 'RRLDDDULRRLLLL',
  "Langton's ant, flat (RL)": 'RL',
};
const DEFAULT = 'LRRL*48';
const SOUND_SPEED = 44100; // one step per audio sample, as on a CD
const SPEEDS = {
  '10 steps/s': 10,
  '100 steps/s': 100,
  '1k steps/s': 1e3,
  '10k steps/s': 1e4,
  '44.1k steps/s': SOUND_SPEED,
  '100k steps/s': 1e5,
  '1M steps/s': 1e6,
};
const ANTS = {
  1: 1,
  '2 · mirror': 2,
  '4 · two mirrors': 4,
  '8 · three mirrors': 8,
  '24 · rotations': 24,
  '48 · full cube': 48,
};

const phone = matchMedia('(pointer: coarse)').matches;
const MAX_QUADS = phone ? 1e6 : 3e6; // what the GPU has to draw, twice a frame (once for shadows)
const MAX_CHUNKS = phone ? 600 : 2000; // 160 KB each
const EDGE = 32000; // chunk keys run out at ±32768
const MAX_TICKS = 4.2e9; // ages are 32-bit
const MAX_TAPS = 100; // that a link can hold

const $ = (id) => document.getElementById(id);
// Shows a message, for good or for a number of seconds.
let hush;
const say = (text, seconds) => {
  clearTimeout(hush);
  $('message').textContent = text;
  if (seconds) hush = setTimeout(() => say(''), seconds * 1000);
};
const fmt = (n) =>
  Math.abs(n) >= 1e6
    ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`
    : n.toLocaleString('en-US').replace('-', '−');

// One colour per state (state 0 is empty), evenly spaced in OKLCH hue.
const setPalette = (states, colors) => {
  for (let s = 1; s < states; s++) {
    const t = states > 2 ? (s - 1) / (states - 2) : 0;
    const h = ((25 + 260 * t) * Math.PI) / 180;
    const L = 0.84 - 0.2 * t; // later states a little darker, so they read apart in grey too
    const a = 0.12 * Math.cos(h);
    const b = 0.12 * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const q = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    colors[s].setRGB(
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * q,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * q,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * q,
      THREE.LinearSRGBColorSpace,
    );
  }
};

// ---- three.js setup

const canvas = $('c');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({canvas});
} catch (e) {
  say(`This needs WebGL, which isn't available here (${e.message}).`);
  throw e;
}
const pixelRatio = Math.min(devicePixelRatio, phone ? 1.5 : 2);
renderer.setPixelRatio(pixelRatio);
renderer.shadowMap.enabled = true;

const BACKGROUND = new THREE.Color('#14161c');
const scene = new THREE.Scene();
scene.background = BACKGROUND;
scene.fog = new THREE.Fog(BACKGROUND, 10, 100);

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
camera.position.set(14, 10, 18);
scene.add(new THREE.HemisphereLight('#e6ecff', '#57525e', 0.95));
// The sun stays up and to the left of the viewer, like a turntable under a studio light.
const sun = new THREE.DirectionalLight('#fff4e6', 2.3);
const SHADOW_SIZE = phone ? 1024 : 2048;
sun.castShadow = true;
sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
sun.shadow.bias = -0.0002;
sun.shadow.intensity = 0.85;
scene.add(sun, sun.target);

// Colour comes from what the mesher put on each vertex: state, age and openness.
const AGE_RAMP = [
  '#34388f',
  '#7a3fa6',
  '#c9488c',
  '#f0765a',
  '#f8b84a',
  '#fff0b5',
]; // old to new
const QUANTILES = 32;
const uniforms = {
  // ages that split the visible faces into QUANTILES equal parts, oldest to newest
  uAges: {value: new Float32Array(QUANTILES + 1)},
  uByAge: {value: 1},
  uStates: {value: 2},
  uPalette: {value: Array.from({length: MAX_STATES}, () => new THREE.Color())},
  uRamp: {value: AGE_RAMP.map((c) => new THREE.Color(c))},
};
const material = new THREE.MeshLambertMaterial();
material.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
      attribute vec3 voxel; // state, tick last visited, openness
      uniform float uByAge, uStates, uAges[${QUANTILES + 1}];
      uniform vec3 uPalette[${MAX_STATES}];
      uniform vec3 uRamp[${AGE_RAMP.length}];
      varying vec3 vTint;`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      // Colour by where this age ranks among all the visible ones, so every colour gets an equal
      // share of the surface however unevenly the ants came by.
      int q = 0;
      for (int step = ${QUANTILES / 2}; step > 0; step /= 2)
        if (voxel.y >= uAges[q + step]) q += step;
      float within = (voxel.y - uAges[q]) / max(1.0, uAges[q + 1] - uAges[q]);
      float t = (float(q) + clamp(within, 0.0, 1.0)) * ${(AGE_RAMP.length - 1) / QUANTILES};
      int k = int(min(t, ${AGE_RAMP.length - 2}.0));
      vec3 byAge = mix(uRamp[k], uRamp[k + 1], t - float(k));
      // later states a little darker, so the pattern of states still shows
      byAge *= mix(1.0, 0.7, (voxel.x - 1.0) / max(1.0, uStates - 2.0));
      vTint = mix(uPalette[int(voxel.x + 0.5)], byAge, uByAge) * voxel.z;`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTint;')
    .replace('#include <color_fragment>', 'diffuseColor.rgb *= vTint;');
};

// The ants are drawn after the sculpture and through it, so you can always see where they are,
// and brighter than white, so the bloom pass makes them glow.
const antGeometry = new THREE.ConeGeometry(0.4, 1, 12).rotateX(Math.PI / 2); // points along +z
const antMaterial = new THREE.MeshBasicMaterial({
  color: new THREE.Color('#fff3c4').multiplyScalar(2.5),
  depthTest: false,
  fog: false,
});
let antMeshes = [];

// Voxels someone has changed, outlined, and also drawn through the sculpture.
const tapGeometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
const tapMaterial = new THREE.LineBasicMaterial({
  color: new THREE.Color('#5fdcff').multiplyScalar(2),
  depthTest: false,
  fog: false,
});
const tapMeshes = [];

const composer = new EffectComposer(
  renderer,
  new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: phone ? 2 : 4,
  }),
);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.12, 0.2, 1.5));
composer.addPass(new OutputPass());

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.enablePan = false;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.8;

const resize = () => {
  renderer.setSize(innerWidth, innerHeight, false);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();

// ---- the simulation and its meshes

const params = {
  rule: DEFAULT,
  preset: DEFAULT,
  ants: 1,
  colorByAge: 1,
  speed: 1e4,
  time: 0,
  camera: 'auto',
};
let turmite, running;
let budget = 0;
let direction = 1; // of time: 1 or -1
let quads = 0;
let goals = []; // steps to get to and voxels to change on the way, from a link or the time slider
let taps = []; // {step, x, y, z}: every voxel someone has changed, and when
let blocked = 0; // the direction of time that ran into a limit
let holdUntil = 0; // rests a moment on step 0
let highway = null;
let sound = null;

const meshes = new Map(); // chunk key -> Mesh
const queue = new Set(); // keys of chunks to mesh again

const remesh = (key) => {
  const chunk = turmite.chunks.get(key);
  const m = chunk && meshChunk(turmite, chunk);
  let mesh = meshes.get(key);
  if (mesh) {
    quads -= mesh.userData.quads;
    mesh.geometry.dispose();
  }
  if (!m?.quads) {
    if (chunk) turmite.drop(chunk);
    if (mesh) scene.remove(mesh);
    meshes.delete(key);
    return;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3, true));
  geometry.setAttribute('voxel', new THREE.BufferAttribute(m.voxel, 3));
  geometry.setIndex(new THREE.BufferAttribute(m.index, 1));
  geometry.computeBoundingSphere();
  if (mesh) mesh.geometry = geometry;
  else {
    mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.position.set(chunk.cx, chunk.cy, chunk.cz).multiplyScalar(CHUNK);
    meshes.set(key, mesh);
    scene.add(mesh);
  }
  Object.assign(mesh.userData, {quads: m.quads, min: m.min, max: m.max});
  quads += m.quads;
};

// Why it has to stop, if it does.
const limit = () => {
  if (
    turmite.ants.some(
      ({x, y, z}) => Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > EDGE,
    )
  )
    return 'an ant reached the edge of the world';
  if (quads > MAX_QUADS)
    return `it hit this device's ${fmt(MAX_QUADS)}-face drawing budget`;
  if (turmite.chunks.size > MAX_CHUNKS) return 'it hit the memory budget';
  if (turmite.ticks > MAX_TICKS)
    return 'it ran out of numbers to date cells by';
};

// Runs up to this many steps in about this many milliseconds, forward or back. Returns how many
// are left. Always stops on step 0 on its way through.
const advance = (steps, way, ms) => {
  const t0 = performance.now();
  while (steps > 0 && performance.now() - t0 < ms) {
    const from = turmite.steps;
    let n = Math.min(steps, Math.ceil(20000 / turmite.ants.length));
    if (from * way < 0) n = Math.min(n, Math.abs(from));
    if (way > 0) turmite.run(n);
    else turmite.back(n);
    steps -= n;
    if (turmite.steps === 0 && running) {
      arriveAtZero(way);
      return 0;
    }
    const why = limit();
    if (!why) blocked = 0;
    else if (!blocked || blocked === way) {
      // turning back is always allowed: that's how it gets small again
      blocked = way;
      goals = [];
      setRunning(false);
      say(
        `Paused at step ${fmt(turmite.steps)}: ${why}. ${
          taps.length && way < 0
            ? `The way back to nothing is lost, with ${fmt(turmite.filled)} voxels still standing.`
            : highway
              ? 'The highway itself would go on forever.'
              : ''
        }`,
      );
      return 0;
    }
  }
  return steps;
};

// Every step can be undone, so running back to step 0 empties the world again, unless someone has
// changed a voxel on the way.
const arriveAtZero = (way) => {
  holdUntil = performance.now() + 3000;
  const left = turmite.filled;
  if (left)
    say(
      `Step 0, but ${left === 1 ? '1 voxel is' : `${fmt(left)} voxels are`} still here. ${taps.length === 1 ? 'One changed voxel' : `${taps.length} changed voxels`}, and the way back to nothing is gone.`,
      12,
    );
  else if (way < 0)
    say(
      'Step 0: every step undone, down to an empty world. Next: what came before it.',
      8,
    );
  else say('Step 0: an empty world again. From here it builds.', 8);
};

const presetOf = (rule, ants) => (ants > 1 ? `${rule}*${ants}` : rule);

// Starts a rule from an empty world. The old meshes stay up until the new ones replace them.
const start = (rule, ants) => {
  params.rule = rule;
  params.ants = ants;
  params.preset = presetOf(rule, ants);
  turmite = new Turmite(rule, ants);
  for (const key of meshes.keys()) queue.add(key);
  budget = blocked = holdUntil = 0;
  goals = [];
  taps = [];
  highway = null;
  direction = 1;
  tilt = true;
  timeSlider?.min(0).max(1);
  setPalette(rule.length, uniforms.uPalette.value);
  uniforms.uStates.value = rule.length;
  scene.remove(...antMeshes, ...tapMeshes);
  tapMeshes.length = 0;
  antMeshes = turmite.ants.map(() => new THREE.Mesh(antGeometry, antMaterial));
  for (const mesh of antMeshes) mesh.renderOrder = 1;
  scene.add(...antMeshes);
  gui?.controllersRecursive().forEach((c) => c.updateDisplay());
  showRule();
  say('');
  history.replaceState(null, '', link());
};

// Changes a voxel by one state, as an ant passing through would.
const tapVoxel = (x, y, z) => {
  const was = turmite.get(x, y, z);
  const now = turmite.tap(x, y, z);
  taps.push({step: turmite.steps, x, y, z});
  highway = null;
  const mesh = new THREE.LineSegments(tapGeometry, tapMaterial);
  mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
  mesh.renderOrder = 2;
  mesh.userData.at = performance.now();
  tapMeshes.push(mesh);
  scene.add(mesh);
  return [was, now];
};

const link = (withTime) => {
  const parts = [`rule=${params.rule}`];
  if (params.ants > 1) parts.push(`ants=${params.ants}`);
  if (withTime) {
    if (taps.length)
      parts.push(
        `taps=${taps.map(({step, x, y, z}) => [step, x, y, z].join('.')).join('_')}`,
      );
    if (taps.length || turmite.steps) parts.push(`steps=${turmite.steps}`);
    if (!params.colorByAge) parts.push('color=state');
  }
  return `#${parts.join('&')}`;
};

// ---- camera framing: keep the whole sculpture in view as it grows, unless the user takes over

const center = new THREE.Vector3();
const offset = new THREE.Vector3();
const point = new THREE.Vector3();
const shift = new THREE.Vector2(); // from the middle of the window to the middle of the free part
let free = {width: 1, height: 1}; // how much of the window the controls leave free, 0 to 1
let zoom = 1;
let touching = false;
let startedAt = 1; // the distance to the camera when a drag or pinch began
let startedTilt = 0;
let resumeRotate;
let tilt = true; // choose how far to look down, until someone drags
const spherical = new THREE.Spherical();

const layout = () => {
  const panel = gui.domElement.getBoundingClientRect();
  const hud = $('hud').getBoundingClientRect();
  const beside = innerWidth - panel.width > 500; // room for the sculpture next to the panel
  const right = beside && panel.width && !gui._closed ? panel.left : innerWidth;
  const top = beside ? 0 : panel.bottom;
  // a wide window has room beside the text at the bottom too, so it can overlap a little
  const short = innerHeight < 500 && innerWidth > innerHeight; // a phone on its side
  const left = short ? hud.right : 0;
  const bottom =
    short || !hud.height // nothing there, or hidden for a clean picture
      ? innerHeight
      : Math.max(top + 120, innerWidth > 900 ? innerHeight - 115 : hud.top);
  free = {
    width: (right - left) / innerWidth,
    height: (bottom - top) / innerHeight,
  };
  return point.set(
    (left + right) / 2 - innerWidth / 2,
    (top + bottom) / 2 - innerHeight / 2,
    0,
  );
};

// A changed voxel can send ants running far off. Leaves them and their trails out, to keep watching
// the sculpture they left. Going out from the middle, a sculpture's faces add up faster than the
// distance and a trail's no faster, so faces per distance peaks at the sculpture's edge.
const withoutRunaways = (boxes) => {
  const away = ([p]) => Math.hypot(...p.map((v) => v + CHUNK / 2)) + CHUNK / 2;
  let faces = 0;
  let densest = 0;
  let edge = 0;
  for (const [distance, more] of boxes
    .map((b) => [away(b), b[3]])
    .sort((a, b) => a[0] - b[0])) {
    faces += more;
    if (faces / distance < densest) continue;
    densest = faces / distance;
    edge = distance;
  }
  return boxes.filter((b) => away(b) <= edge * 1.25 + CHUNK / 2);
};

// The distance that fits the whole sculpture at any point of a turn around it, so the camera
// doesn't pump in and out as it orbits. A box turning about the centre sweeps a ring, and both
// edges of a ring in perspective have a closed form.
const wholeFraming = () => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const add = (p, lo, hi) => {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i] + lo[i]);
      max[i] = Math.max(max[i], p[i] + hi[i] + 1);
    }
  };
  let boxes = [];
  for (const {
    position,
    userData: {min, max, quads},
  } of meshes.values())
    boxes.push([position.toArray(), min, max, quads]);
  for (const {x, y, z} of turmite.ants)
    boxes.push([[x, y, z], [0, 0, 0], [0, 0, 0], 0]);
  if (taps.length && turmite.ants.length > 1) boxes = withoutRunaways(boxes);
  for (const b of boxes) add(...b);
  center.fromArray(min.map((v, i) => (v + max[i]) / 2));

  const pitch = Math.asin(
    THREE.MathUtils.clamp(
      offset.subVectors(camera.position, controls.target).normalize().y,
      -1,
      1,
    ),
  );
  const sin = Math.sin(pitch);
  const cos = Math.cos(pitch);
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / 1.06; // with a margin
  const tanV = tan * free.height;
  const tanH = tan * camera.aspect * free.width;
  let distance = 14;
  let radius = 4;
  for (const [p, lo, hi] of boxes) {
    const dx = Math.max(center.x - p[0] - lo[0], p[0] + hi[0] + 1 - center.x);
    const dz = Math.max(center.z - p[2] - lo[2], p[2] + hi[2] + 1 - center.z);
    const r = Math.hypot(dx, dz);
    for (const y of [p[1] + lo[1] - center.y, p[1] + hi[1] + 1 - center.y]) {
      radius = Math.max(radius, Math.hypot(r, y));
      distance = Math.max(
        distance,
        y * sin + r * Math.hypot(1 / tanH, cos),
        y * sin + (y * cos) / tanV + r * Math.abs(cos - sin / tanV),
        y * sin - (y * cos) / tanV + r * Math.abs(cos + sin / tanV),
      );
    }
  }
  const flat =
    max[1] - min[1] < 0.2 * Math.max(max[0] - min[0], max[2] - min[2]);
  return {radius, distance, flat};
};

// Riding along with an ant, as close as the width of its highway allows.
const rideFraming = () => {
  const {x, y, z} = highway?.ant ?? turmite.ants[0];
  const radius = Math.max(16, (highway?.width ?? 0) * 2);
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const fit = Math.min(free.height, camera.aspect * free.width);
  return {
    radius,
    distance: radius / tan / fit,
    at: [x + 0.5, y + 0.5, z + 0.5],
  };
};

const framing = () => {
  const whole = wholeFraming();
  if (params.camera === 'whole') return whole;
  const ride = rideFraming();
  // on a highway the sculpture ends up as a speck on the end of a thread, so stay with the ant
  const riding =
    params.camera === 'ant' ||
    (highway?.ants === turmite.ants.length &&
      whole.distance > ride.distance * 1.5);
  if (!riding) return whole;
  center.fromArray(ride.at);
  return {...ride, riding};
};

controls.addEventListener('start', () => {
  touching = true;
  startedAt = camera.position.distanceTo(controls.target);
  startedTilt = controls.getPolarAngle();
  controls.autoRotate = false;
  clearTimeout(resumeRotate);
});
controls.addEventListener('end', () => {
  touching = false;
  if (Math.abs(controls.getPolarAngle() - startedTilt) > 0.01) tilt = false;
  // by how much they zoomed, not where the camera is, which may still be on its way somewhere
  const now = camera.position.distanceTo(controls.target);
  zoom = THREE.MathUtils.clamp((zoom * now) / startedAt, 0.1, 5);
  resumeRotate = setTimeout(() => (controls.autoRotate = true), 4000);
});

const updateCamera = (dt, steps) => {
  const {radius, distance, flat, riding} = framing();
  const k = 1 - Math.exp(-dt * 2.5);
  if (riding && highway) {
    // keep pace with the highway, rather than with every twitch of the ant
    offset.fromArray(highway.drift).multiplyScalar(steps / highway.period);
    controls.target.add(offset);
    camera.position.add(offset);
  }
  if (!touching) {
    controls.target.lerp(center, k);
    offset.subVectors(camera.position, controls.target);
    const d = offset.length();
    // at most about 2.5 times further away each second, so nothing makes the view jump
    const pull = Math.log((distance * zoom) / d) * k;
    offset.setLength(d * Math.exp(Math.min(pull, dt * 0.9)));
    if (tilt) {
      // look down on flat ones, and across at the rest
      spherical.setFromVector3(offset);
      spherical.phi += ((flat ? 0.7 : 1.1) - spherical.phi) * k * 0.5;
      offset.setFromSpherical(spherical);
    }
    camera.position.copy(controls.target).add(offset);
  }
  controls.update();
  const d = camera.position.distanceTo(controls.target);
  shift.lerp(layout(), k);
  camera.setViewOffset(
    innerWidth,
    innerHeight,
    -shift.x,
    -shift.y,
    innerWidth,
    innerHeight,
  );
  camera.near = Math.max(0.05, (d - radius) * 0.5, d * 0.002);
  camera.far = d + radius * 3;
  camera.updateProjectionMatrix();
  scene.fog.near = d;
  scene.fog.far = d + radius * 2.5;

  // light and shadow for the part of the sculpture in view
  const view = Math.min(radius, d);
  point.set(-0.55, 0.7, 0.45).normalize().applyQuaternion(camera.quaternion);
  sun.target.position.copy(controls.target);
  sun.position.copy(controls.target).addScaledVector(point, view * 3);
  const shadow = sun.shadow.camera;
  shadow.left = shadow.bottom = -view;
  shadow.right = shadow.top = view;
  shadow.near = view;
  shadow.far = view * 5;
  shadow.updateProjectionMatrix();
  sun.shadow.normalBias = ((2 * view) / SHADOW_SIZE) * 1.5;

  const heading = point;
  turmite.ants.forEach(({x, y, z, hx, hy, hz}, i) => {
    const mesh = antMeshes[i];
    mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
    mesh.lookAt(heading.set(hx, hy, hz).add(mesh.position));
    mesh.scale.setScalar(Math.max(1, d / (antMeshes.length > 1 ? 120 : 60)));
  });
  for (const mesh of tapMeshes) {
    // drops onto the voxel from a wide outline, so the eye finds it
    const t = Math.min(1, (performance.now() - mesh.userData.at) / 700);
    mesh.scale.setScalar(Math.max(1.05, d / 90) * (1 + 7 * (1 - t) ** 3));
  }
};

// Spreads the colours evenly over what's in view: sorts a sample of the ages of the faces there and
// hands the shader the ones that split it into equal parts. Kept as time before now, so that the
// colours stay put along a highway while the camera rides it.
const target = new Float32Array(QUANTILES + 1);
const current = new Float32Array(QUANTILES + 1);
const sampleAges = () => {
  const reach = camera.position.distanceTo(controls.target) * 0.8 + CHUNK;
  const near = [...meshes.values()].filter(
    ({position}) =>
      point
        .copy(position)
        .addScalar(CHUNK / 2)
        .distanceTo(controls.target) < reach,
  );
  const count = near.reduce((n, {userData}) => n + userData.quads, 0);
  const every = Math.max(1, Math.floor(count / 4000));
  const sample = [];
  let skip = 0;
  for (const {geometry, userData} of near) {
    const {array} = geometry.attributes.voxel;
    for (; skip < userData.quads; skip += every)
      sample.push(array[skip * 12 + 1]);
    skip -= userData.quads;
  }
  if (!sample.length) return;
  sample.sort((a, b) => a - b);
  for (let i = 0; i <= QUANTILES; i++)
    target[i] =
      turmite.ticks - sample[Math.round((i / QUANTILES) * (sample.length - 1))];
};
const updateAges = (dt) => {
  const k = 1 - Math.exp(-dt * 6);
  for (let i = 0; i <= QUANTILES; i++) {
    current[i] += (target[i] - current[i]) * k;
    uniforms.uAges.value[i] = turmite.ticks - current[i];
  }
};

const updateStats = () => {
  const {steps, filled, ants} = turmite;
  $('stats').textContent =
    `${ants.length > 1 ? `${ants.length} ants · ` : ''}step ${fmt(steps)} · ${fmt(filled)} voxel${filled === 1 ? '' : 's'}`;
};

const lookForHighway = () => {
  const found = findHighway(turmite, !taps.length);
  if (found) {
    const {period, drift, length} = found;
    // when it began, unless that's from before the change of direction or further back than the log
    const all = length >= Math.min(turmite.logged, turmite.logSize);
    found.since =
      highway?.period === period
        ? highway.since
        : all
          ? null
          : turmite.steps - turmite.direction * length;
    const moves = drift.flatMap((d, i) =>
      d ? [`${Math.abs(d)} along ${'xyz'[i]}`] : [],
    );
    moves[0] = moves[0].replace(
      ' ',
      moves[0].startsWith('1 ') ? ' cell ' : ' cells ',
    );
    const cells = new Intl.ListFormat('en').format(moves);
    const who =
      found.ants < turmite.ants.length
        ? `${found.ants} of ${turmite.ants.length} ants on a highway`
        : 'Highway';
    $('highway').textContent =
      `${who}${found.since === null ? '' : ` since step ${fmt(found.since)}`}: repeats every ${period === 1 ? 'step' : `${fmt(period)} steps`}, moving ${cells}${sound ? ` · ${fmt(Math.round(params.speed / found.repeat))} Hz` : ''}`;
  } else $('highway').textContent = '';
  highway = found;
};

let last = performance.now();
let frames = 0;
const frame = (now) => {
  requestAnimationFrame(frame); // first, so that an error in one frame doesn't end the show
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frames++;
  const before = turmite.ticks;
  if (goals.length) {
    const goal = goals[0];
    if (goal.tap) {
      tapVoxel(...goal.tap);
      goals.shift();
    } else if (goal.say) {
      say(goal.say);
      goals.shift();
    } else {
      const way = Math.sign(goal.step - turmite.steps);
      if (advance(Math.abs(goal.step - turmite.steps), way, 12) === 0)
        if (goal.step === turmite.steps)
          // there, or only as far as step 0
          goals.shift();
    }
  } else if (running && now > holdUntil) {
    budget += params.speed * dt;
    const n = Math.floor(budget);
    budget -= n;
    if (advance(n, direction, 6) > 0) budget = 0; // can't keep up: run as fast as we can
    sound?.play(turmite, turmite.ticks - before, !taps.length);
  }
  if (params.time !== turmite.steps && !goals.length) {
    const {steps} = turmite;
    if (steps < timeSlider._min) timeSlider.min(steps);
    if (steps > timeSlider._max) timeSlider.max(steps);
    params.time = steps;
    timeSlider.updateDisplay();
  }

  for (const chunk of turmite.takeDirty()) queue.add(chunk.key);
  const t0 = performance.now();
  for (const key of queue) {
    if (performance.now() - t0 > 5) break; // the rest next frame
    queue.delete(key);
    remesh(key);
  }
  if (frames % 10 === 0) sampleAges();
  updateAges(dt);
  // often enough to catch one forming; once it's there, only to notice if it ends
  if (frames % (highway ? 60 : 15) === 0 && !goals.length) lookForHighway();
  updateCamera(dt, turmite.ticks - before);
  updateStats();
  showReading();
  composer.render();
};

// ---- the rule, as letters to tap

const LETTERS = 'LRUDNB';
const MEANING = {
  L: 'turn left',
  R: 'turn right',
  U: 'pitch up',
  D: 'pitch down',
  N: 'straight on',
  B: 'turn back',
};
const chip = (text, label, action, className = '') => {
  const button = document.createElement('button');
  button.textContent = text;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.className = className;
  button.addEventListener('click', action);
  return button;
};
let chips = [];
const showRule = () => {
  const {rule} = turmite;
  chips = [...rule].map((letter, state) => {
    const next = LETTERS[(LETTERS.indexOf(letter) + 1) % LETTERS.length];
    const button = chip(
      letter,
      `State ${state}${state ? '' : ' (empty)'}: ${MEANING[letter]}. Tap for ${next}, ${MEANING[next]}`,
      () => {
        const at = state;
        setRule(rule.slice(0, at) + next + rule.slice(at + 1));
        chips[at].focus();
        say(
          `${next}: ${MEANING[next]} in state ${at}${at ? '' : ', an empty cell'}.`,
          8,
        );
      },
    );
    if (state) {
      button.style.background = uniforms.uPalette.value[state].getStyle();
      button.style.color = '#14161c';
    }
    return button;
  });
  const edits = [];
  if (rule.length > 2)
    edits.push(
      chip(
        '−',
        'Remove the last state',
        () => setRule(rule.slice(0, -1)),
        'edit',
      ),
    );
  if (rule.length < MAX_STATES)
    edits.push(chip('+', 'Add a state', () => setRule(`${rule}L`), 'edit'));
  $('rule').replaceChildren(...chips, ...edits);
};
// When it's slow enough to follow, mark the state the ant is about to read.
const showReading = () => {
  const slow = !running || params.speed <= 100;
  const {x, y, z} = turmite.ants[0];
  const state = slow ? turmite.get(x, y, z) : -1;
  chips.forEach((c, i) => c.classList.toggle('now', i === state));
};

// ---- touching the sculpture

// The first filled cell along a ray from the camera through this point of the window.
const pick = (clientX, clientY) => {
  const from = camera.position.toArray();
  const way = point
    .set((clientX / innerWidth) * 2 - 1, 1 - (clientY / innerHeight) * 2, 0.5)
    .unproject(camera)
    .sub(camera.position)
    .normalize()
    .toArray();
  const cell = from.map(Math.floor);
  const next = way.map((w, i) =>
    w ? (cell[i] + (w > 0 ? 1 : 0) - from[i]) / w : Infinity,
  );
  for (let t = 0; t < camera.far; ) {
    const i = next.indexOf(Math.min(...next));
    t = next[i];
    next[i] += Math.abs(1 / way[i]);
    cell[i] += Math.sign(way[i]);
    if (turmite.get(...cell)) return cell;
  }
  return null;
};

let press = null;
canvas.addEventListener('pointerdown', (e) => {
  press = e.isPrimary ? {x: e.clientX, y: e.clientY, at: e.timeStamp} : null;
});
canvas.addEventListener('pointerup', (e) => {
  if (!press || goals.length || !e.isPrimary) return;
  const {x, y, at} = press;
  press = null;
  if (Math.hypot(e.clientX - x, e.clientY - y) > 8 || e.timeStamp - at > 500)
    return;
  // thin parts are hard to hit, so look a little around the point too
  const reach = e.pointerType === 'mouse' ? 5 : 14;
  let cell = pick(x, y);
  for (let i = 0; i < 16 && !cell; i++) {
    const r = reach * (i < 8 ? 0.5 : 1);
    cell = pick(
      x + r * Math.cos((i * Math.PI) / 4),
      y + r * Math.sin((i * Math.PI) / 4),
    );
  }
  if (!cell) return;
  if (taps.length >= MAX_TAPS)
    return say(
      `That's ${MAX_TAPS} changed voxels, as many as a link can hold.`,
    );
  const [was, now] = tapVoxel(...cell);
  say(
    `${now ? `Changed one voxel from state ${was} to ${now}` : 'Removed one voxel'}. ${
      turmite.steps > 0 && direction > 0
        ? 'Now press ◀ and see if they can still find their way back to nothing.'
        : 'From here on, this is a different history.'
    }`,
    15,
  );
});

// ---- controls

const randomRule = () => {
  for (;;) {
    const n = 3 + Math.floor(Math.random() * 4);
    let rule = '';
    for (let i = 0; i < n; i++) rule += LETTERS[Math.floor(Math.random() * 6)];
    if (!/[UD]/.test(rule) || !/[LR]/.test(rule)) continue;
    const t = new Turmite(rule);
    t.run(30000);
    // skip rules that fall into a tiny loop or are already off on a highway
    if (t.filled > 1000 && !findHighway(t, true)) return rule;
  }
};

const setRunning = (on, way = direction) => {
  if (way !== direction) {
    direction = way;
    highway = null;
    holdUntil = 0;
  }
  running = on;
  $('back').setAttribute('aria-pressed', on && way < 0);
  $('pause').setAttribute('aria-pressed', !on);
  $('forward').setAttribute('aria-pressed', on && way > 0);
};
const play = (way) => {
  goals = [];
  say('');
  setRunning(true, way);
};

const setRule = (text, ants = params.ants) => {
  const rule = parseRule(text);
  if (!rule) {
    say(
      `“${text}” isn't a rule: use 2–${MAX_STATES} of the letters L R U D N B.`,
    );
    params.rule = turmite.rule;
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
    return;
  }
  start(rule, ants);
  setRunning(true, 1);
};

const setSpeed = (v) => {
  params.speed = v;
  if (sound) sound.rate = v;
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
};
let quietSpeed;
const toggleSound = async () => {
  const button = $('sound');
  if (sound) {
    sound.close();
    sound = null;
    if (params.speed === SOUND_SPEED) setSpeed(quietSpeed);
    say('');
  } else {
    button.disabled = true;
    try {
      sound = await Sound.open();
      quietSpeed = params.speed;
      setSpeed(SOUND_SPEED);
      say(
        'Each step is one sample of sound, 44,100 a second. Chaos hisses; a highway hums.',
        12,
      );
    } catch (e) {
      say(`No sound here (${e.message}).`);
    }
    button.disabled = false;
  }
  button.setAttribute('aria-pressed', !!sound);
};

const actions = {
  random: () => setRule(randomRule()),
  restart: () => setRule(turmite.rule),
  step: (way) => {
    setRunning(false, way);
    if (!goals.length) advance(1, way, 8);
  },
  share: async () => {
    const url = location.origin + location.pathname + link(true);
    history.replaceState(null, '', url);
    try {
      await navigator.clipboard.writeText(url);
      say(`Link copied. It opens paused at step ${fmt(turmite.steps)}.`);
    } catch {
      say('Couldn’t copy; the link is in the address bar.');
    }
  },
};

const gui = new GUI({title: '3D Turmite'});
gui
  .add(params, 'rule')
  .name('Rule')
  .onFinishChange((v) => v !== turmite.rule && setRule(v));
gui
  .add(params, 'preset', PRESETS)
  .name('Preset')
  .onChange((v) => setRule(v.split('*')[0], +v.split('*')[1] || 1));
gui.add(actions, 'random').name('🎲 Random rule');
gui
  .add(params, 'ants', ANTS)
  .name('Ants')
  .onChange((v) => setRule(turmite.rule, v));
gui
  .add(params, 'colorByAge', {Age: 1, State: 0})
  .name('Color by')
  .onChange((v) => (uniforms.uByAge.value = v));
gui.add(params, 'speed', SPEEDS).name('Speed').onChange(setSpeed);
gui
  .add(params, 'camera', {
    Automatic: 'auto',
    'Whole thing': 'whole',
    'Ride an ant': 'ant',
  })
  .name('Camera');
gui.add(actions, 'restart').name('↺ Start over');
gui.add(actions, 'share').name('🔗 Copy link');

const timeSlider = new GUI({container: $('timeline'), title: 'Time'})
  .add(params, 'time', 0, 1, 1)
  .onChange((v) => {
    goals = [{step: v}];
    setRunning(false);
    say('');
  });

$('back').addEventListener('click', () => play(-1));
$('forward').addEventListener('click', () => play(1));
$('pause').addEventListener('click', () => setRunning(false));
$('sound').addEventListener('click', toggleSound);
if (phone) gui.close();

addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, select') || e.metaKey || e.ctrlKey || e.altKey)
    return;
  if (e.code === 'Space') {
    e.preventDefault(); // which also keeps it from pressing whichever button has the focus
    if (running) setRunning(false);
    else play(direction);
  } else if (e.key === 'ArrowLeft') play(-1);
  else if (e.key === 'ArrowRight') play(1);
  else if (e.key === '.') actions.step(1);
  else if (e.key === ',') actions.step(-1);
});
addEventListener('keyup', (e) => {
  if (e.code === 'Space' && !e.target.closest?.('input, select'))
    e.preventDefault();
});

// ---- start: from the link if there is one

const openLink = () => {
  const shared = location.hash;
  const hash = new URLSearchParams(shared.slice(1));
  const rule = parseRule(hash.get('rule') || '');
  const ants = Object.hasOwn(FORMATIONS, hash.get('ants'))
    ? +hash.get('ants')
    : 1;
  const whole = (text) => Math.trunc(+text) || 0;
  const steps = whole(hash.get('steps'));
  if (!rule) {
    const [r, a] = DEFAULT.split('*');
    start(r, +a || 1);
    setRunning(true, 1);
    say(
      phone
        ? 'Drag to look around. Tap a voxel to change it. ◀ runs time backward.'
        : 'Drag to look around, click a voxel to change it, and press ◀ to run time backward.',
      20,
    );
    return;
  }
  start(rule, ants);
  params.colorByAge = hash.get('color') === 'state' ? 0 : 1;
  uniforms.uByAge.value = params.colorByAge;
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
  const changes = (hash.get('taps') || '')
    .split('_')
    .filter((tap) => /^-?\d+(\.-?\d+){3}$/.test(tap))
    .map((tap) => tap.split('.').map(whole))
    .filter((tap) => tap.slice(1).every((v) => Math.abs(v) < EDGE))
    .slice(0, MAX_TAPS);
  setRunning(!steps && !changes.length, 1);
  if (steps || changes.length) {
    history.replaceState(null, '', shared); // so that it survives a refresh
    goals = changes.flatMap(([step, ...tap]) => [{step}, {tap}]);
    goals.push({step: steps});
    goals.push({say: `Opened at step ${fmt(steps)}. Press ▶ or ◀ to go on.`});
    say(`Replaying to step ${fmt(steps)}…`);
  }
};
openLink();
addEventListener('hashchange', openLink);
requestAnimationFrame(frame);
