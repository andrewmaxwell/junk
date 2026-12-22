import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {makeCamera} from './camera.js';
import {
  MYR_PER_TIME,
  encounter,
  layout,
  makeGalaxy,
  random,
  seed,
  balance,
} from './galaxies.js';
import {presets} from './presets.js';
import {makeRenderer} from './render.js';
import {driftSince} from './diagnostics.js';
import {makeSim} from './sim.js';

let failed = false;
const fail = (msg) => {
  if (failed) throw new Error(msg);
  failed = true;
  const p = document.createElement('p');
  p.className = 'fail';
  p.textContent = msg;
  document.body.append(p);
  throw new Error(msg);
};

const timeLabel = document.querySelector('#time');
// Keep frames flowing while Chrome delivers asynchronous WebGPU callbacks.
let starting = true;
function showStartup(ms) {
  if (failed || !starting) return;
  timeLabel.textContent =
    'Starting WebGPU' + '.'.repeat(1 + (Math.floor(ms / 400) % 3));
  requestAnimationFrame(showStartup);
}
requestAnimationFrame(showStartup);
const adapter = await navigator.gpu?.requestAdapter();
if (!adapter) {
  fail(
    'This needs WebGPU, which this browser doesn’t have turned on. Try a recent Chrome, Edge or Safari.',
  );
}
const device = await adapter.requestDevice({
  requiredLimits: {
    maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
    maxBufferSize: adapter.limits.maxBufferSize,
    // room for more lines of the grid per Fourier transform workgroup
    maxComputeWorkgroupStorageSize:
      adapter.limits.maxComputeWorkgroupStorageSize,
  },
});
starting = false;
device.lost.then((info) => fail(`The GPU stopped: ${info.message}`));
// a shader or buffer mistake would otherwise just leave the screen black
device.addEventListener('uncapturederror', (e) =>
  fail(`Something went wrong on the GPU: ${e.error.message}`),
);

const canvas = document.querySelector('canvas');
const context = canvas.getContext('webgpu');
// Only use linear floating-point output when the canvas confirms extended range.
let format = navigator.gpu.getPreferredCanvasFormat();
if (matchMedia('(dynamic-range: high)').matches && context.getConfiguration) {
  context.configure({
    device,
    format: 'rgba16float',
    toneMapping: {mode: 'extended'},
  });
  if (context.getConfiguration()?.toneMapping?.mode === 'extended')
    format = 'rgba16float';
}
if (format !== 'rgba16float') context.configure({device, format});

let sim;
const makeGrid = () => {
  sim?.destroy();
  sim = makeSim(device, {grid: params.grid});
};
const renderer = makeRenderer(device, context, format);
const cam = makeCamera(canvas);
const captionLabel = document.querySelector('#caption');
const hint = document.querySelector('#hint');

// how far the galaxies start apart (48 kpc), and the longest time step
// (0.44 Myr). Each frame takes steps of equal length that cover the time
// it owes, so motion stays smooth in slow motion. checkPhysics.mjs measured
// the same results at 0.08 and 0.16; 0.32 moved the Antennae's merger from
// 860 to 1175 Myr. The cap also sets the top speed on a slow GPU: one step a
// frame at 60 fps is 26 Myr/s.
const START_DIST = 16;
const DT = 0.08;
// steps a frame may take at most: the budget adapts to the GPU (see loop)
const MAX_STEPS = 32;

// phones get fewer stars
const phone = matchMedia('(pointer: coarse)').matches;

const encounterKeys = [
  'massB',
  'typeB',
  'pericenter',
  'incA',
  'omegaA',
  'incB',
  'omegaB',
];

const canUseFineGrid =
  device.limits.maxStorageBufferBindingSize >= 256 ** 3 * 16;
const requestedGrid = Number(new URLSearchParams(location.search).get('grid'));
const params = {
  preset: 'antennae',
  seed: 1,
  stars: phone ? 500000 : 1000000,
  // cells along each side of the gravity grid: finer is sharper but slower,
  // and takes about 0.9 GB of GPU memory (?grid= in the address overrides)
  grid:
    canUseFineGrid &&
    (requestedGrid === 256 || (!phone && requestedGrid !== 128))
      ? 256
      : 128,
  // millions of years of galaxy time per second of ours
  speed: 40,
  paused: false,
  ...Object.fromEntries(encounterKeys.map((k) => [k, presets.antennae[k]])),
  // on top of auto exposure
  brightness: 1,
  synthesis: true,
  photographic: true,
  saturation: 1.6,
  // slow down close passes, speed through the long quiet stretches
  pacing: true,
  bloom: 0.4,
  starlight: 1,
  // gas dims and reddens the light behind it
  dust: true,
  // dust per gas mass, in units of the Milky Way's
  dustAmount: 3,
  structured: true,
  thermal: false,
  diagnostics: false,
};

makeGrid();

let galaxies = [];
// how many stars are drawn, which sets each one's share of the light
let shown = 1;
let time = 0;
// galaxy time owed to the simulation, in its own units
let owed = 0;

const between = (lo, hi) => lo + random() * (hi - lo);

const makeGroup = (n) => {
  const gals = Array.from({length: n}, () => {
    const dir = [between(-1, 1), between(-1, 1), between(-0.6, 0.6)];
    const r = between(6, 14);
    const l = Math.hypot(...dir);
    const tilt = [between(-1, 1), between(-1, 1), between(-1, 1)];
    return makeGalaxy({
      mass: between(0.2, 1),
      type: random() < 0.25 ? 'elliptical' : 'spiral',
      normal: tilt,
      pos: dir.map((x) => (x / l) * r),
      // a little sideways drift, so they don't all fall straight in
      vel: [between(-1, 1), between(-1, 1), between(-1, 1)].map(
        (x) => x * 0.12,
      ),
    });
  });
  // move to the center of mass frame, so the camera can stay on the origin
  const M = gals.reduce((s, g) => s + g.mass, 0);
  for (const key of ['pos', 'vel']) {
    const c = [0, 1, 2].map(
      (k) => gals.reduce((s, g) => s + g[key][k] * g.mass, 0) / M,
    );
    for (const g of gals) g[key] = g[key].map((x, k) => x - c[k]);
  }
  return gals;
};

// ---------- the link: what's in it makes exactly the same galaxies ----------

const writeHash = () => {
  const q = new URLSearchParams();
  if (params.preset === 'custom') {
    for (const k of encounterKeys) q.set(k, params[k]);
  }
  if (params.preset === 'custom' || presets[params.preset]?.group) {
    q.set('seed', params.seed);
  }
  const rest = q.toString();
  history.replaceState(null, '', `#${params.preset}${rest ? `&${rest}` : ''}`);
};

const readHash = () => {
  const [name, ...rest] = location.hash.slice(1).split('&');
  if (!presets[name] && name !== 'custom') return false;
  const q = new URLSearchParams(rest.join('&'));
  params.preset = name;
  params.seed = 1;
  if (presets[name] && !presets[name].group) {
    for (const k of encounterKeys) params[k] = presets[name][k];
  }
  for (const k of [...encounterKeys, 'seed']) {
    if (!q.has(k)) continue;
    const v = q.get(k);
    params[k] = k === 'typeB' ? v : Number(v);
  }
  if (params.typeB !== 'elliptical') params.typeB = 'spiral';
  return true;
};

// ---------- starting over ----------

// one worker per galaxy, made as needed and reused
const workers = [];
let jobs = 0;
const particlesFor = (galaxy, stars, s, w, start) =>
  new Promise((resolve) => {
    workers[w] ??= new Worker(new URL('./starsWorker.js', import.meta.url), {
      type: 'module',
    });
    const id = ++jobs;
    const done = ({data}) => {
      if (data.id !== id) return;
      workers[w].removeEventListener('message', done);
      resolve(data);
    };
    workers[w].addEventListener('message', done);
    workers[w].postMessage({id, galaxy, stars, seed: s, start});
  });

// the scene being made; one that's been overtaken by a newer click is dropped
let making = 0;
// true while a new scene's pull is being measured
let settling = false;

const restart = async ({view} = {}) => {
  const ticket = ++making;
  const preset = presets[params.preset];
  seed(params.seed);
  let gals;
  if (preset?.group) {
    gals = makeGroup(preset.group);
  } else {
    const a = makeGalaxy({mass: 1});
    const b = makeGalaxy({mass: params.massB, type: params.typeB});
    encounter(a, b, params.pericenter, START_DIST, params);
    gals = [a, b];
  }
  writeHash();
  gui.controllersRecursive().forEach((c) => c.updateDisplay());

  // stars in proportion to mass, since each star is equally bright
  const count = params.stars;
  const M = gals.reduce((sum, g) => sum + g.mass, 0);
  const counts = gals.map((g) => Math.round((count * g.mass) / M));
  counts[counts.length - 1] += count - counts.reduce((x, y) => x + y, 0);
  // where each galaxy's particles start among all of them
  const layouts = gals.map((g, i) => layout(g, counts[i]));
  const starts = layouts.map((_, i) =>
    layouts.slice(0, i).reduce((sum, l) => sum + l.total, 0),
  );
  for (const g of gals) g.softening = sim.softening;
  const made = await Promise.all(
    gals.map((g, i) =>
      particlesFor(g, counts[i], params.seed * 31 + i, i, starts[i]),
    ),
  );
  if (ticket !== making) return;

  const total = layouts.reduce((sum, l) => sum + l.total, 0);
  const pos = new Float32Array(total * 4);
  const vel = new Float32Array(total * 4);
  const colors = new Uint32Array(total);
  const mass = new Float32Array(total);
  const associations = new Uint32Array(
    made.reduce((n, m) => n + m.associations.length, 0),
  );
  let groupOffset = 0;
  made.forEach((m, i) => {
    associations.set(m.associations, groupOffset);
    groupOffset += m.associations.length;
    pos.set(m.pos, starts[i] * 4);
    vel.set(m.vel, starts[i] * 4);
    colors.set(m.colors, starts[i]);
    mass.set(m.mass, starts[i]);
  });
  // each star's share of the light, before its first frame
  shown = count;
  revealedAt = 0;
  // each galaxy's bulge comes first in its particles
  sim.setParticles(
    pos,
    vel,
    colors,
    mass,
    layouts.map((l, i) => [starts[i], l.bulge]),
    associations,
  );
  // Bulge and disk tracers are contiguous, including future stars.
  sim.starRanges = counts.map((count, i) => [starts[i], count]);
  galaxies = gals;
  // disks' speeds matched to the grid's real pull, with time held still
  settling = true;
  const now = await sim.pullNow();
  if (ticket !== making) return;
  balance(gals, layouts, starts, pos, now.vel, now.acc, colors);
  sim.setVelocities(now.vel);
  const run = sim.pos;
  reference = null;
  readout.textContent = '';
  sim.diagnostics().then((snapshot) => {
    if (run === sim.pos) reference = snapshot;
  });
  settling = false;
  renderer.resetExposure();
  time = 0;
  // start at this scene's pace, not eased from the last one's
  paceNow = paceFor();
  paceGoal = Math.log(paceNow);
  owed = 0;
  if (view) Object.assign(cam, view);
  // a fixed view that takes in the main action, set once: how far the stars
  // reach depends mostly on how close the galaxies pass
  cam.fit(preset?.reach ?? (preset?.group ? 10 : 6 + 2 * params.pericenter));
  captionLabel.textContent =
    preset?.caption ??
    'Your own encounter. Tilts are Toomre & Toomre’s: i = 0° spins with the orbit, 180° against it; ω turns the tilt around.';
};

const choose = (name) => {
  params.preset = name;
  const p = presets[name];
  if (p.group) params.seed = Math.floor(Math.random() * 1e6);
  else {
    params.seed = 1;
    for (const k of encounterKeys) params[k] = p[k];
  }
  restart({view: p.view});
};

const randomEncounter = () => {
  // rounded, so the link reads 0.3 rather than 0.30000000000000004
  const r = (lo, hi, step) =>
    Number(
      (Math.round((lo + Math.random() * (hi - lo)) / step) * step).toFixed(2),
    );
  Object.assign(params, {
    preset: 'custom',
    seed: Math.floor(Math.random() * 1e6),
    massB: r(0.2, 1, 0.05),
    typeB: Math.random() < 0.3 ? 'elliptical' : 'spiral',
    pericenter: r(0.5, 6, 0.1),
    incA: r(0, 180, 1),
    omegaA: r(-180, 180, 1),
    incB: r(0, 180, 1),
    omegaB: r(-180, 180, 1),
  });
  restart();
};

// ---------- controls ----------

const gui = new GUI({title: 'Galaxy Collision'});
// on a phone the open panel covers the galaxies, so it folds away once
// you've picked something to watch
const narrow = () => innerWidth < 600;
const watch = (fn) => (value) => {
  fn(value);
  if (narrow()) gui.close();
};
const names = Object.fromEntries(
  Object.entries(presets).map(([k, p]) => [p.name, k]),
);
gui
  .add(params, 'preset', {...names, Custom: 'custom'})
  .name('encounter')
  .onChange(watch((p) => (p === 'custom' ? restart() : choose(p))));
gui.add({restart}, 'restart');
gui.add({random: watch(randomEncounter)}, 'random').name('random encounter');
gui.add(params, 'paused').listen();
gui.add(params, 'speed', 10, 400, 10).name('speed (Myr / s)');
gui.add(params, 'pacing').name('slow-mo close passes');

// editing an encounter makes it a custom one
const custom = () => {
  params.preset = 'custom';
  restart();
};
const orbit = gui.addFolder('Encounter');
orbit
  .add(params, 'massB', 0.1, 1.5, 0.05)
  .name('mass of B')
  .onFinishChange(custom);
orbit
  .add(params, 'typeB', ['spiral', 'elliptical'])
  .name('B is')
  .onChange(custom);
orbit
  .add(params, 'pericenter', 0, 8, 0.1)
  .name('pericenter (×3 kpc)')
  .onFinishChange(custom);
orbit.add(params, 'incA', 0, 180, 1).name('A tilt i°').onFinishChange(custom);
orbit
  .add(params, 'omegaA', -180, 180, 1)
  .name('A turn ω°')
  .onFinishChange(custom);
orbit.add(params, 'incB', 0, 180, 1).name('B tilt i°').onFinishChange(custom);
orbit
  .add(params, 'omegaB', -180, 180, 1)
  .name('B turn ω°')
  .onFinishChange(custom);
orbit.close();

const style = gui.addFolder('Look');
style
  .add(params, 'stars', {
    '250k': 250000,
    '500k': 500000,
    '1M': 1000000,
    '2M': 2000000,
    '4M': 4000000,
  })
  .onChange(restart);
if (canUseFineGrid)
  style
    .add(params, 'grid', {'128³ (faster)': 128, '256³ (sharper)': 256})
    .name('gravity grid')
    .onChange(() => {
      makeGrid();
      restart();
    });
style.add(params, 'synthesis').name('stellar populations');
style
  .add(params, 'photographic', {Photographic: true, Natural: false})
  .name('image style')
  .onChange((enabled) => saturation.enable(enabled));
style.add(params, 'brightness', 0.1, 5);
const saturation = style.add(params, 'saturation', 0, 2, 0.05);
style.add(params, 'starlight', 0, 1, 0.01).name('diffuse starlight');
style.add(params, 'bloom', 0, 2);
style.add(params, 'dust');
style
  .add(params, 'dustAmount', 0.25, 4, 0.25)
  .name('dust amount (× Milky Way)');
style.add(params, 'structured').name('gas structure');
style.add(params, 'thermal').name('gas heat (G)').listen();
style.add(params, 'diagnostics').name('physics readout');
style.add(cam, 'spin', -0.3, 0.3, 0.01).name('camera spin');
style.close();
if (narrow()) gui.close();

addEventListener('keydown', (e) => {
  if (
    e.repeat ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.target.matches('input, textarea, select')
  )
    return;
  if (e.key.toLowerCase() === 'g') params.thermal = !params.thermal;
  if (e.key.toLowerCase() === 'h') {
    const info = document.querySelector('#info');
    info.hidden = !info.hidden;
    gui.show(!info.hidden);
    if (info.hidden) document.activeElement.blur();
  }
  if (e.key === ' ' && e.target === document.body) {
    params.paused = !params.paused;
    e.preventDefault();
  }
});
addEventListener('hashchange', () => {
  if (readHash()) restart({view: presets[params.preset]?.view});
});

// the hint has done its job once someone has tried it
cam.onTouch = () => {
  hint.style.opacity = 0;
};

// ---------- loop ----------

const resize = () => {
  canvas.width = Math.round(innerWidth * devicePixelRatio);
  canvas.height = Math.round(innerHeight * devicePixelRatio);
  renderer.resize(canvas.width, canvas.height);
};
addEventListener('resize', resize);
resize();

/*
Pacing: how fast galaxy time runs depends on how close the nearest two
galaxies that haven't merged yet are, measured in their sizes. Close passes,
where tails are flung out, run at 0.3 times the set speed; long swings apart
up to 3 times; a settled remnant at 1. The pace eases in two stages, so
motion on screen speeds up and slows down smoothly.
*/
const SLOW = 0.3;
const FAST = 3;
const paceFor = () => {
  if (!params.pacing) return 1;
  let nearest = Infinity;
  for (let i = 0; i < galaxies.length; i++) {
    for (let j = i + 1; j < galaxies.length; j++) {
      const a = galaxies[i];
      const b = galaxies[j];
      const d = Math.hypot(...a.pos.map((x, k) => x - b.pos[k]));
      const size = a.size + b.size;
      // merged
      if (d < 0.5 * size) continue;
      nearest = Math.min(nearest, d / size);
    }
  }
  if (nearest === Infinity) return 1;
  // from SLOW at 1.5 sizes apart to FAST at 10, evenly in logs
  const t = Math.log(nearest / 1.5) / Math.log(10 / 1.5);
  return SLOW * (FAST / SLOW) ** Math.min(1, Math.max(0, t));
};
let paceGoal = 0;
let paceNow = 1;
const pace = (seconds) => {
  // slows down within a second, but speeds back up over about six, so the
  // tails and arms a pass raises get time to unfurl before fast forward
  const want = Math.log(paceFor());
  const k = 1 - Math.exp(-seconds / (want < paceGoal ? 0.8 : 6));
  paceGoal += (want - paceGoal) * k;
  const k2 = 1 - Math.exp(-seconds / 0.8);
  paceNow = Math.exp(Math.log(paceNow) + (paceGoal - Math.log(paceNow)) * k2);
  return paceNow;
};

// where the galaxies' middles are, for pacing, read back a few times a second
let coresAt = 0;
const trackCores = (now) => {
  if (params.paused || now - coresAt < 100 || !sim.pos) return;
  coresAt = now;
  const list = galaxies;
  sim.cores().then((cores) => {
    if (cores && list === galaxies) cores.forEach((p, i) => (list[i].pos = p));
  });
};

/*
The step budget: each step solves gravity for every particle, which costs
a few milliseconds, so a frame takes only as many steps as keep it near 60
frames a second. A frame over 20 ms drops the budget by a step, and that
many steps isn't tried again for 10 s; frames under 17.5 ms, when the budget
was what held time back, let it creep up. Time the budget can't cover is
dropped, so a slow GPU runs the galaxies slower instead of falling ever
further behind.
*/
let budget = 1;
let lastSteps = 0;
let tooMany = Infinity;
let tooManyAt = 0;
let held = 0;
const plan = (now, interval, wanted) => {
  if (interval > 20 && lastSteps > 1) {
    budget = lastSteps - 1;
    tooMany = lastSteps;
    tooManyAt = now;
  } else if (wanted > budget && interval < 17.5) {
    if (now - tooManyAt > 10000) tooMany = Infinity;
    budget = Math.min(budget + 0.05, tooMany - 0.01, MAX_STEPS);
  }
  const steps = Math.min(Math.floor(budget), wanted);
  // how long the GPU has been holding time back, in seconds
  held = wanted > steps ? held + interval / 1000 : 0;
  lastSteps = steps;
  return steps;
};

const readout = document.querySelector('#diagnostics');
const heatKey = document.querySelector('#heatKey');
let reference;
let nextSample = 0;
let sampling = false;
const percent = (f) => (100 * f).toFixed(3) + '%';
const measure = (now) => {
  heatKey.hidden = !params.thermal;
  readout.hidden = !params.diagnostics;
  if (
    readout.hidden ||
    !reference ||
    sampling ||
    now < nextSample ||
    !sim.pos ||
    settling
  )
    return;
  const run = sim.pos;
  nextSample = now + 500;
  sampling = true;
  sim
    .diagnostics()
    .then((snapshot) => {
      if (run !== sim.pos || !reference) return;
      const d = driftSince(reference, snapshot);
      const gas = snapshot.gasMass;
      readout.textContent = [
        'Δp ' + percent(d.momentum) + '   ΔL ' + percent(d.angularMomentum),
        'ΔE ' + percent(d.energy) + '   outside grid ' + percent(d.outside),
        ...(reference.gasMass
          ? [
              'Gas remaining ' +
                ((100 * gas) / reference.gasMass).toFixed(1) +
                '%   hot ' +
                (gas ? (100 * snapshot.hotMass) / gas : 0).toFixed(1) +
                '%',
            ]
          : []),
      ].join('\n');
    })
    .finally(() => (sampling = false));
};

let last = performance.now();
// when the current scene started to fade in
let revealedAt = 0;
const loop = () => {
  const now = performance.now();
  const interval = now - last;
  const seconds = Math.min(0.1, interval / 1000);
  last = now;
  // Meter the settled scene at its fitted camera position before advancing.
  if (!revealedAt && sim.pos && !settling && renderer.exposed(params.thermal))
    revealedAt = now;
  const playing = revealedAt && !params.paused && sim.pos && !settling;
  cam.update(playing ? seconds : 0);
  const encoder = device.createCommandEncoder();
  if (playing) {
    trackCores(now);
    owed += ((params.speed * pace(seconds)) / MYR_PER_TIME) * seconds;
    const steps = plan(now, interval, Math.ceil(owed / DT - 1e-6));
    if (steps) {
      const dt = Math.min(DT, owed / steps);
      sim.step(encoder, {steps, dt, time});
      time += steps * dt;
      owed -= steps * dt;
    }
    owed = Math.min(owed, DT);
  }
  const reveal = revealedAt ? Math.min(1, (now - revealedAt) / 700) ** 2 : 0;
  renderer.draw(encoder, sim, {
    viewProj: cam.viewProj(canvas.width / canvas.height),
    // each star's light, so the total is the same whatever the number of
    // stars, and the same per patch of screen whatever its pixel density
    brightness: (15000 * devicePixelRatio ** 2) / shown,
    exposure: params.brightness,
    reveal,
    synthesis: params.synthesis,
    photographic: params.photographic && !params.thermal,
    saturation: params.thermal ? 1 : params.saturation,
    // the tone curve turns from linear to logarithmic at this fraction of
    // white: lower lifts faint light. At 0.006 tails were as bright as disks.
    soft: params.photographic && !params.thermal ? 0.05 : 0.01,
    refDist: 40,
    time,
    bloom: params.bloom,
    starlight: params.thermal ? 0 : params.starlight,
    structured: params.structured,
    dust: params.dust && !params.thermal,
    dustAmount: params.dustAmount,
    thermal: params.thermal,
  });
  device.queue.submit([encoder.finish()]);
  renderer.submitted();
  measure(now);
  const mode = params.paused
    ? ''
    : held > 1
      ? ' · as fast as this GPU can'
      : !params.pacing
        ? ''
        : paceNow < 0.6
          ? ' · slow motion'
          : paceNow > 1.7
            ? ' · fast forward'
            : '';
  timeLabel.textContent = revealedAt
    ? `${Math.round(time * MYR_PER_TIME).toLocaleString()} million years${mode}`
    : `Making ${(params.stars / 1e6).toLocaleString()} million stars…`;
  requestAnimationFrame(loop);
};

// for poking at it from the console
window.galaxyCollision = {
  params,
  cam,
  restart,
  choose,
  gui,
  get sim() {
    return sim;
  },
  device,
  ready: () => !!revealedAt,
  time: () => time,
  budget: () => budget,
};

if (!readHash()) params.preset = 'antennae';
restart({view: presets[params.preset]?.view});
requestAnimationFrame(loop);
