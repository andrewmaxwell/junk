import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {makeCamera} from './camera.js';
import {
  MAX_GALAXIES,
  MYR_PER_TIME,
  encounter,
  galaxyParams,
  initCores,
  makeGalaxy,
  makeStars,
  stepCores,
} from './galaxies.js';
import {presets} from './presets.js';
import {makeRenderer} from './render.js';
import {MAX_STEPS, makeSim} from './sim.js';

const fail = (msg) => {
  document.body.insertAdjacentHTML(
    'beforeend',
    `<p style="position:fixed;top:40%;width:100%;padding:0 16px;box-sizing:border-box;text-align:center;color:white;font:18px sans-serif">${msg}</p>`,
  );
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

const canvas = document.querySelector('canvas');
const context = canvas.getContext('webgpu');
const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({device, format});

const sim = makeSim(device);
const renderer = makeRenderer(device, context, format);
const cam = makeCamera(canvas);
const timeLabel = document.querySelector('#time');

// how far the galaxies start apart, and the time step
const START_DIST = 16;
const DT = 0.04;

const params = {
  preset: 'The Antennae',
  stars: 1000000,
  speed: 6,
  paused: false,
  // how strongly dynamical friction pulls galaxies together. Chandrasekhar's
  // formula treats each galaxy as a point, which overstates the drag between
  // two big overlapping halos; at 0.15, equal galaxies fly apart after their
  // first pass and fall back together to merge a billion or two years later
  friction: 0.15,
  massB: 1,
  typeB: 'spiral',
  pericenter: 1.5,
  incA: 60,
  nodeA: -30,
  incB: 60,
  nodeB: 150,
  brightness: 1,
  exposure: 1,
  bloom: 0.4,
  dotSize: 1,
  spin: 0,
};

let galaxies = [];
let time = 0;

const between = (lo, hi) => lo + Math.random() * (hi - lo);

const makeGroup = (n) => {
  const gals = Array.from({length: n}, () => {
    const dir = [between(-1, 1), between(-1, 1), between(-0.6, 0.6)];
    const r = between(6, 14);
    const l = Math.hypot(...dir);
    return makeGalaxy({
      mass: between(0.2, 1),
      type: Math.random() < 0.25 ? 'elliptical' : 'spiral',
      inc: between(0, 180),
      node: between(0, 360),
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

const restart = () => {
  const preset = presets[params.preset];
  if (preset?.group) {
    galaxies = makeGroup(preset.group);
  } else {
    const a = makeGalaxy({mass: 1, inc: params.incA, node: params.nodeA});
    const b = makeGalaxy({
      mass: params.massB,
      type: params.typeB,
      inc: params.incB,
      node: params.nodeB,
    });
    encounter(a, b, params.pericenter, START_DIST);
    galaxies = [a, b];
  }
  galaxies = galaxies.slice(0, MAX_GALAXIES);
  initCores(galaxies, params.friction);

  // stars in proportion to mass, since each star is equally bright
  const count = params.stars;
  const pos = new Float32Array(count * 4);
  const vel = new Float32Array(count * 4);
  const colors = new Uint32Array(count);
  const M = galaxies.reduce((s, g) => s + g.mass, 0);
  let start = 0;
  galaxies.forEach((g, i) => {
    const n =
      i === galaxies.length - 1
        ? count - start
        : Math.round((count * g.mass) / M);
    makeStars(g, n, pos, vel, colors, start);
    start += n;
  });
  sim.setStars(pos, vel, colors);
  time = 0;
};

const applyPreset = () => {
  const {view, group, ...rest} = presets[params.preset];
  if (!group) Object.assign(params, rest);
  Object.assign(cam, view);
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
  restart();
};

const randomEncounter = () => {
  Object.assign(params, {
    preset: 'Custom',
    massB: Math.round(between(0.2, 1) * 100) / 100,
    typeB: Math.random() < 0.3 ? 'elliptical' : 'spiral',
    pericenter: Math.round(between(0.5, 6) * 10) / 10,
    incA: Math.round(between(0, 180)),
    nodeA: Math.round(between(-180, 180)),
    incB: Math.round(between(0, 180)),
    nodeB: Math.round(between(-180, 180)),
  });
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
  restart();
};

// ---------- controls ----------

const gui = new GUI({title: 'Galaxy Collision'});
gui
  .add(params, 'preset', [...Object.keys(presets), 'Custom'])
  .name('encounter')
  .onChange((p) => p !== 'Custom' && applyPreset());
gui.add({restart}, 'restart');
gui.add({random: randomEncounter}, 'random').name('random encounter');
gui.add(params, 'paused').listen();
gui.add(params, 'speed', 1, MAX_STEPS, 1).name('steps per frame');

// editing an encounter makes it a custom one
const custom = () => {
  params.preset = 'Custom';
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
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
orbit.add(params, 'pericenter', 0, 8, 0.1).onFinishChange(custom);
orbit.add(params, 'incA', 0, 180, 1).name('tilt of A').onFinishChange(custom);
orbit
  .add(params, 'nodeA', -180, 180, 1)
  .name('turn of A')
  .onFinishChange(custom);
orbit.add(params, 'incB', 0, 180, 1).name('tilt of B').onFinishChange(custom);
orbit
  .add(params, 'nodeB', -180, 180, 1)
  .name('turn of B')
  .onFinishChange(custom);
orbit
  .add(params, 'friction', 0, 0.5, 0.01)
  .name('dynamical friction')
  .onFinishChange(restart);
orbit
  .add(params, 'stars', {
    '250k': 250000,
    '500k': 500000,
    '1M': 1000000,
    '2M': 2000000,
    '4M': 4000000,
  })
  .onChange(restart);
orbit.close();

const look = gui.addFolder('Look');
look.add(params, 'brightness', 0.1, 5);
look.add(params, 'exposure', 0.1, 5);
look.add(params, 'bloom', 0, 2);
look.add(params, 'dotSize', 0.5, 3).name('star size');
look
  .add(params, 'spin', -0.3, 0.3, 0.01)
  .name('camera spin')
  .onChange((v) => {
    cam.spin = v;
  });
look.close();

addEventListener('keydown', (e) => {
  if (e.key === ' ' && e.target === document.body) {
    params.paused = !params.paused;
    e.preventDefault();
  }
});

// ---------- loop ----------

const resize = () => {
  canvas.width = Math.round(innerWidth * devicePixelRatio);
  canvas.height = Math.round(innerHeight * devicePixelRatio);
  renderer.resize(canvas.width, canvas.height);
};
addEventListener('resize', resize);
resize();

let last = performance.now();
const loop = () => {
  const now = performance.now();
  cam.update(Math.min(0.1, (now - last) / 1000));
  last = now;
  const encoder = device.createCommandEncoder();
  if (!params.paused) {
    const steps = params.speed;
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
  const {width, height} = canvas;
  const r = params.dotSize * devicePixelRatio;
  renderer.draw(encoder, sim, {
    viewProj: cam.viewProj(width / height),
    pixelX: (2 * r) / width,
    pixelY: (2 * r) / height,
    // the same total light whatever the number of stars
    brightness: (params.brightness * 0.007 * 1e6) / sim.count / r / r,
    refDist: 40,
    exposure: params.exposure,
    bloom: params.bloom,
  });
  device.queue.submit([encoder.finish()]);
  timeLabel.textContent = `${Math.round(time * MYR_PER_TIME).toLocaleString()} million years`;
  requestAnimationFrame(loop);
};

// for poking at it from the console
window.galaxyCollision = {params, cam, restart, gui};

applyPreset();
requestAnimationFrame(loop);
