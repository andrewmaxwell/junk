import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {makeCamera} from './camera.js';
import {
  MAX_GALAXIES,
  MYR_PER_TIME,
  encounter,
  galaxyParams,
  initCores,
  makeGalaxy,
  random,
  seed,
  stepCores,
} from './galaxies.js';
import {presets} from './presets.js';
import {makeRenderer} from './render.js';
import {MAX_STEPS, makeSim} from './sim.js';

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
  },
});
device.lost.then((info) => fail(`The GPU stopped: ${info.message}`));
// a shader or buffer mistake would otherwise just leave the screen black
device.addEventListener('uncapturederror', (e) =>
  fail(`Something went wrong on the GPU: ${e.error.message}`),
);

const canvas = document.querySelector('canvas');
const context = canvas.getContext('webgpu');
const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({device, format});

const sim = makeSim(device);
const renderer = makeRenderer(device, context, format);
const cam = makeCamera(canvas);
const timeLabel = document.querySelector('#time');
const captionLabel = document.querySelector('#caption');
const hint = document.querySelector('#hint');

// how far the galaxies start apart (48 kpc), and the time step. Leapfrog at
// 0.08 keeps an isolated disk's star energies within 1e-3 over 2.7 billion
// years (median 5e-6); see galaxies.test.js.
const START_DIST = 16;
const DT = 0.08;

// phones get fewer stars: drawing is what costs, not moving them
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

const params = {
  preset: 'antennae',
  seed: 1,
  stars: phone ? 500000 : 2000000,
  // millions of years of galaxy time per second of ours
  speed: 80,
  paused: false,
  // how strongly dynamical friction pulls galaxies together. Chandrasekhar's
  // formula treats each galaxy as a point, which overstates the drag between
  // two big overlapping halos; at 0.15, equal galaxies fly apart after their
  // first pass and fall back together to merge a billion or two years later
  friction: 0.15,
  ...Object.fromEntries(encounterKeys.map((k) => [k, presets.antennae[k]])),
  // on top of auto exposure
  brightness: 1,
  // slow down close passes, speed through the long quiet stretches
  pacing: true,
  bloom: 0.4,
};

let galaxies = [];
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
  if (params.friction !== 0.15) q.set('friction', params.friction);
  const rest = q.toString();
  history.replaceState(null, '', `#${params.preset}${rest ? `&${rest}` : ''}`);
};

const readHash = () => {
  const [name, ...rest] = location.hash.slice(1).split('&');
  if (!presets[name] && name !== 'custom') return false;
  const q = new URLSearchParams(rest.join('&'));
  params.preset = name;
  if (presets[name] && !presets[name].group) {
    for (const k of encounterKeys) params[k] = presets[name][k];
  }
  for (const k of [...encounterKeys, 'seed', 'friction']) {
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
const starsFor = (galaxy, count, s, w) =>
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
    workers[w].postMessage({id, galaxy, count, seed: s});
  });

// the scene being made; one that's been overtaken by a newer click is dropped
let making = 0;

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
  gals = gals.slice(0, MAX_GALAXIES);
  initCores(gals, params.friction);
  writeHash();
  gui.controllersRecursive().forEach((c) => c.updateDisplay());

  // stars in proportion to mass, since each star is equally bright
  const count = params.stars;
  const M = gals.reduce((sum, g) => sum + g.mass, 0);
  const counts = gals.map((g) => Math.round((count * g.mass) / M));
  counts[counts.length - 1] += count - counts.reduce((x, y) => x + y, 0);
  const made = await Promise.all(
    gals.map((g, i) => starsFor(g, counts[i], params.seed * 31 + i, i)),
  );
  if (ticket !== making) return;

  const pos = new Float32Array(count * 4);
  const vel = new Float32Array(count * 4);
  const colors = new Uint32Array(count);
  const ranges = [];
  let start = 0;
  made.forEach((m, i) => {
    pos.set(m.pos, start * 4);
    vel.set(m.vel, start * 4);
    colors.set(m.colors, start);
    ranges.push([start, counts[i]]);
    start += counts[i];
  });
  sim.setStars(pos, vel, colors, ranges);
  galaxies = gals;
  time = 0;
  owed = 0;
  if (view) Object.assign(cam, view);
  cam.auto = true;
  captionLabel.textContent =
    preset?.caption ??
    'Your own encounter. Tilts are Toomre & Toomre’s: i = 0° spins with the orbit, 180° against it; ω turns the tilt around.';
};

const choose = (name) => {
  params.preset = name;
  const p = presets[name];
  if (p.group) params.seed = Math.floor(Math.random() * 1e6);
  else for (const k of encounterKeys) params[k] = p[k];
  restart({view: p.view});
};

const randomEncounter = () => {
  const r = (lo, hi, step) =>
    Math.round((lo + Math.random() * (hi - lo)) / step) * step;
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
const names = Object.fromEntries(
  Object.entries(presets).map(([k, p]) => [p.name, k]),
);
gui
  .add(params, 'preset', {...names, Custom: 'custom'})
  .name('encounter')
  .onChange((p) => (p === 'custom' ? restart() : choose(p)));
gui.add({restart}, 'restart');
gui.add({random: randomEncounter}, 'random').name('random encounter');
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
orbit
  .add(params, 'friction', 0, 0.5, 0.01)
  .name('dynamical friction')
  .onFinishChange(restart);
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
style.add(params, 'brightness', 0.1, 5);
style.add(params, 'bloom', 0, 2);
style.add(cam, 'spin', -0.3, 0.3, 0.01).name('camera spin');
style.close();
if (innerWidth < 600) gui.close();

addEventListener('keydown', (e) => {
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

// how far out the stars reach: 95% of a sample of them lie within it, and
// so does every galaxy that isn't flying off on its own
// whether the galaxies' cores are all within half their sizes of each other
const mergedAll = () =>
  galaxies.every((a) =>
    galaxies.every(
      (b) =>
        Math.hypot(...a.pos.map((x, k) => x - b.pos[k])) <
        0.5 * (a.size + b.size) + 1e-9,
    ),
  );

const frame = async () => {
  const sample = await sim.sample();
  if (!sample) return;
  const r = [];
  for (let i = 0; i < sample.length; i += 4) {
    r.push(Math.hypot(sample[i], sample[i + 1], sample[i + 2]));
  }
  r.sort((a, b) => a - b);
  // once everything has merged, frame the remnant's body rather than the
  // thin haze of stars thrown far out
  const share = mergedAll() ? 0.8 : 0.95;
  const stars = r[Math.floor(r.length * share)] ?? 10;
  let reach = stars;
  for (const g of galaxies) {
    const d = Math.hypot(...g.pos) + 2 * g.size;
    if (d < 3 * stars) reach = Math.max(reach, d);
  }
  cam.frame(reach);
};
setInterval(() => cam.auto && frame(), 500);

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

let last = performance.now();
const loop = () => {
  const now = performance.now();
  const seconds = Math.min(0.1, (now - last) / 1000);
  last = now;
  cam.update(seconds);
  const encoder = device.createCommandEncoder();
  // nothing to move until the first stars arrive from the workers
  if (!params.paused && sim.pos) {
    owed += ((params.speed * pace(seconds)) / MYR_PER_TIME) * seconds;
    const steps = Math.min(MAX_STEPS, Math.floor(owed / DT));
    owed = Math.min(owed - steps * DT, DT);
    if (steps) {
      const path = stepCores(galaxies, steps, DT, params.friction);
      sim.step(encoder, {
        steps,
        dt: DT,
        numGalaxies: galaxies.length,
        galaxies: galaxyParams(galaxies),
        path,
      });
      time += steps * DT;
    }
  }
  renderer.draw(encoder, sim, {
    viewProj: cam.viewProj(canvas.width / canvas.height),
    // each star's light, so the total is the same whatever the number of
    // stars, and the same per patch of screen whatever its pixel density
    brightness: (15000 * devicePixelRatio ** 2) / sim.count,
    exposure: params.brightness,
    // the tone curve turns from linear to logarithmic at this fraction of white
    soft: 0.01,
    refDist: 40,
    bloom: params.bloom,
  });
  device.queue.submit([encoder.finish()]);
  renderer.submitted();
  const mode =
    params.paused || !params.pacing
      ? ''
      : paceNow < 0.6
        ? ' · slow motion'
        : paceNow > 1.7
          ? ' · fast forward'
          : '';
  timeLabel.textContent = `${Math.round(time * MYR_PER_TIME).toLocaleString()} million years${mode}`;
  requestAnimationFrame(loop);
};

// for poking at it from the console
window.galaxyCollision = {params, cam, restart, choose, gui};

if (!readHash()) params.preset = 'antennae';
restart({view: presets[params.preset]?.view});
requestAnimationFrame(loop);
