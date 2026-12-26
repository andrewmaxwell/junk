import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {breed, fitness, lifeScore} from './breed.js';
import {findCreature, innerForces, obeyThirdLaw} from './creature.js';
import {
  clearForces,
  describeForces,
  drawForces,
  resizeForces,
} from './forces.js';
import {makeInput, tools} from './input.js';
import {
  decode,
  encode,
  makeRandom,
  mix,
  mutate,
  numPatches,
  patchAt,
  patchDistance,
  randomLaw,
  side,
  snap,
} from './laws.js';
import {makeMatrix} from './matrix.js';
import {palette} from './palette.js';
import {presets} from './presets.js';
import {makeRenderer} from './render.js';
import {makeSim} from './sim.js';

const $ = (selector) => document.querySelector(selector);

const fail = (text) => {
  const p = document.createElement('p');
  p.className = 'fail';
  p.textContent = text;
  document.body.append(p);
  throw new Error(text);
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
device.lost.then((info) =>
  fail(`The GPU stopped, so reload to start again. ${info.message}`),
);
// a shader or buffer mistake would otherwise just leave the screen black
device.addEventListener('uncapturederror', (e) =>
  fail(`Something went wrong on the GPU: ${e.error.message}`),
);

const canvas = $('#world');
const context = canvas.getContext('webgpu');
// brighter than white where the screen can do it
let format = navigator.gpu.getPreferredCanvasFormat();
if (matchMedia('(dynamic-range: high)').matches && context.getConfiguration) {
  context.configure({
    device,
    format: 'rgba16float',
    toneMapping: {mode: 'extended'},
  });
  if (context.getConfiguration()?.toneMapping?.mode === 'extended') {
    format = 'rgba16float';
  }
}
if (format !== 'rgba16float') context.configure({device, format});

const sim = makeSim(device);
const renderer = makeRenderer(device, context, format);

// How far particles feel each other, in world units. Everything that moves
// scales with it, so it only sets the units; `density` is what matters.
const radius = 12;

const swimming = {
  numParticles: matchMedia('(pointer: coarse)').matches ? 100000 : 200000,
  numColors: 6,
  // particles per radius x radius square of world
  density: 12,
  friction: 0.9,
  force: 0.002,
  repulsion: 5,
  // every pair pushes apart inside this fraction of radius
  core: 0.3,
  // shortest reach a pair of colors can get, as a fraction of radius
  minReach: 0.5,
  // 1 is 60 steps a second
  speed: 1,
  dotSize: 2.4,
  brightness: 1,
  trails: 0.8,
  streaks: 3,
  glow: 0.5,
  breeding: true,
  tool: 'stir',
  brushSize: 60,
  strength: 0.5,
  paintColor: 0,
};
// Worlds of cells follow a different rule (see steer in sim.js), and need room
// and loose particles to grow into. Any denser, and cells start by themselves.
const growing = {
  ...swimming,
  numParticles: 30000,
  numColors: 5,
  density: 1.9,
  minReach: 0.7,
  speed: 4,
  dotSize: 4,
};
// what the pointer does, rather than part of the world, so not in the URL
const unshared = ['tool', 'brushSize', 'strength', 'paintColor'];
// what links from before these settings changed meant when they left them out
const oldDefaults = {numParticles: 200000, numColors: 8};
// if this is a world of cells
let turning = false;
let defaults = swimming;
const params = {...defaults};

let width, height, world;
let colors = palette(params.numColors);
// the law each patch has or is on its way to
let laws = [];
// if every patch has its own law, rather than one filling the world
let quilt = true;
let thirdLaw = false;
// the same, but changing smoothly from 0 to 1
let thirdLawNow = 0;
// where the particles start from
let seed = 1;

const input = makeInput(canvas, params, {
  onTap: (x, y) => tap(x, y),
  onPan: () => letGo(),
});

const resize = () => {
  width = innerWidth;
  height = innerHeight;
  // phones have more pixels than soft dots can use
  const ratio = Math.min(2, devicePixelRatio);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  renderer.resize(canvas.width, canvas.height);
  resizeForces(width, height, ratio);
  input.setSize(width, height);
};

// how far in the camera goes to look at a creature: 280 world units across
// the screen's shorter side
const closeZoom = () => Math.min(width, height) / 280;
// 30 radii across, enough for a small colony
const dishZoom = () => Math.min(width, height) / (30 * radius);
const isClose = () =>
  (world / side) * input.cam.zoom > 0.75 * Math.min(width, height);

// ---------- laws ----------

// patches whose laws are changing: patch -> {from, to, wait, t}, in seconds
const morphs = new Map();
// the step each patch last got a new law
let born = new Array(numPatches).fill(0);
let clock = 0;

// the law each patch is following right now, before the third law
const current = [];
const follow = (patch, law) => {
  current[patch] = law;
  sim.setLaw(
    patch,
    thirdLawNow
      ? mix(law, obeyThirdLaw(law, params.numColors), thirdLawNow)
      : law,
  );
};

const setLaws = (next) => {
  morphs.clear();
  laws = next;
  thirdLawNow = +thirdLaw;
  laws.forEach((law, i) => follow(i, law));
  born = born.map(() => clock);
  matrix.draw();
};

/** Changes a patch's law smoothly, after waiting this many seconds. */
const morph = (patch, law, wait = 0) => {
  const old = morphs.get(patch);
  const from = old ? mix(old.from, old.to, old.t) : laws[patch];
  morphs.set(patch, {from, to: law, wait, t: 0});
  laws[patch] = law;
  born[patch] = clock;
};

const stepMorphs = (seconds) => {
  for (const [patch, m] of morphs) {
    m.wait -= seconds;
    if (m.wait > 0) continue;
    m.t = Math.min(1, m.t + seconds / 1.2);
    follow(patch, mix(m.from, m.to, m.t));
    if (m.t === 1) morphs.delete(patch);
  }
  if (thirdLawNow !== +thirdLaw) {
    thirdLawNow += Math.max(
      -seconds,
      Math.min(seconds, thirdLaw - thirdLawNow),
    );
    current.forEach((law, i) => follow(i, law));
  }
};

const middlePatch = () => patchAt(input.cam.x, input.cam.y, world);

// Nearly all laws make something that swims, but few make cells that divide,
// and those are close to the one that treats every color alike.
const sameForAll = () => ({
  a: new Array(params.numColors ** 2).fill(0),
  r: new Array(params.numColors ** 2).fill(1),
});
const strangeLaw = () => {
  const law = randomLaw(params.numColors, params.minReach, Math.random);
  return turning ? snap(mix(sameForAll(), law, 0.5)) : law;
};
const changedLaw = (law, amount) =>
  mutate(law, turning ? amount / 2 : amount, params.minReach, Math.random);

const spread = (patch) => {
  const parent = laws[patch];
  for (let i = 0; i < numPatches; i++) {
    if (i === patch) continue;
    const away = patchDistance(i, patch);
    // neighbors are close relatives, and patches further off are wilder
    morph(i, changedLaw(parent, 0.3 + 0.35 * away), away * 0.35);
  }
  quilt = true;
  restUntil = clock + 1500;
};

const fill = (patch) => {
  const law = laws[patch];
  for (let i = 0; i < numPatches; i++) {
    if (i !== patch) morph(i, law, patchDistance(i, patch) * 0.35);
  }
  quilt = false;
};

// ---------- starting a world ----------

const scatter = () => {
  const {numParticles, numColors, density} = params;
  // a square that holds numParticles at this density
  world = Math.round(radius * Math.sqrt(numParticles / density));
  sim.setGrid(world, world, radius);
  input.setWorld(world);
  letGo();
  const random = makeRandom(seed);
  const data = new Float32Array(numParticles * 4);
  const colorData = new Uint32Array(numParticles);
  // Cells start wherever particles are close together, so to leave that to
  // whoever taps, these are spread evenly, each somewhere in its own square.
  const across = Math.ceil(Math.sqrt(numParticles));
  const place = (i) =>
    turning
      ? [i % across, (i / across) | 0].map(
          (v) => ((v + 0.8 * random()) / across) * world,
        )
      : [random() * world, random() * world];
  for (let i = 0; i < numParticles; i++) {
    const angle = random() * 2 * Math.PI;
    const speed = (random() * radius) / 32;
    [data[i * 4], data[i * 4 + 1]] = place(i);
    data[i * 4 + 2] = speed * Math.cos(angle);
    data[i * 4 + 3] = speed * Math.sin(angle);
    // the low 4 bits are the color, the rest how crowded it is, starting at 1
    const color = turning ? Math.floor(random() * numColors) : i % numColors;
    colorData[i] = color | (1024 << 4);
  }
  sim.setParticles(data, colorData);
  clock = 0;
  born.fill(0);
  restUntil = 0;
  lastBred = 0;
};

/**
 * Starts a cell by squeezing the loose particles around a point together.
 * What they do after that is up to them.
 */
const plant = (x, y) => {
  const encoder = device.createCommandEncoder();
  sim.step(encoder, 1, {
    ...params,
    turning,
    radius,
    width: world,
    height: world,
    tool: 5,
    pointer: [x, y],
    pointerVel: [0, 0],
    brushRadius: 2.6 * radius,
    strength: 0.6,
  });
  device.queue.submit([encoder.finish()]);
};

const middleOf = (patch) => [
  (((patch % side) + 0.5) * world) / side,
  ((Math.floor(patch / side) + 0.5) * world) / side,
];
// Where a dish starts. It's the middle of a patch, not of the world, where four
// patches meet, so that the colony has one law if it's made into a quilt.
const firstPatch = 10;
/** One cell in every patch of a quilt, or just one. */
const plantAll = () => {
  if (quilt) laws.forEach((_, i) => plant(...middleOf(i)));
  else plant(...middleOf(firstPatch));
};

const newSeed = () => (seed = Math.floor(Math.random() * 2 ** 31));

// ---------- the main loop ----------

let lastCam = {x: 0, y: 0, zoom: 1};
// extra steps to run as fast as the GPU can: {left, resolve}
let warp = null;
// the most steps a frame can take, adjusted to keep frames near 60 fps
let maxSteps = 8;
let lastFrame = performance.now();
// part of a step that's gone by
let ahead = 0;
// whoever is waiting to hear how alive the world is, and if an answer is on
// its way
let curious = [];
let measuring = false;
// the creature being looked at (see lookAt)
let subject = null;
let reading = false;
let dimness = 0;

const loop = () => {
  const now = performance.now();
  const seconds = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  maxSteps = Math.max(
    warp ? 2 : 1,
    Math.min(64, maxSteps * (seconds < 0.021 ? 1.08 : 0.85)),
  );

  let steps, elapsed;
  if (warp) {
    steps = Math.min(Math.round(maxSteps), warp.left);
    elapsed = steps;
    ahead = 0;
  } else {
    elapsed = Math.min(seconds * 60 * params.speed, maxSteps);
    ahead += elapsed;
    steps = Math.floor(ahead);
    ahead -= steps;
  }
  clock += steps;
  stepMorphs(seconds);

  const encoder = device.createCommandEncoder();
  const {cam} = input;
  const pointer = input.frame(seconds, elapsed, steps);
  const measure = curious.length > 0 && !measuring && steps > 0;
  const focus = subject && !reading ? [subject.x, subject.y] : null;
  sim.step(encoder, steps, {
    ...params,
    ...pointer,
    // moving is all these do in a world of cells, and nothing builds up speed
    strength:
      params.strength * (turning && [2, 3].includes(pointer.tool) ? 12 : 1),
    turning,
    radius,
    width: world,
    height: world,
    focus,
    focusRadius: 5 * radius,
    measure,
  });

  dimness +=
    ((subject?.forces ? 0.8 : 0) - dimness) * (1 - Math.exp(-5 * seconds));
  renderer.draw(encoder, sim, {
    size: [width, height],
    center: [cam.x, cam.y],
    lastCenter: [lastCam.x, lastCam.y],
    zoom: cam.zoom,
    lastZoom: lastCam.zoom,
    world,
    dotSize: params.dotSize,
    brightness: params.brightness,
    // the same trail however fast time goes, and however many frames it takes
    fade: warp ? 0 : params.trails ** elapsed,
    streaks: warp || turning ? 0 : Math.max(params.streaks, elapsed),
    // particles in a world of cells turn around every step, so they're drawn
    // in the middle of it, or they'd all look like they were shaking
    ahead: turning ? -0.5 : ahead,
    // from far away, the glow would be bigger than the creatures
    glow: params.glow * Math.min(1, Math.max(0.35, cam.zoom / closeZoom())),
    pixelRatio: canvas.width / width,
    bodySize: 0.7 * radius,
    bodyLight: turning ? 0.03 : 0,
    spot: [
      width / 2,
      height / 2,
      Math.max(2, (subject?.forces?.size ?? 1) * 2.2) * radius * cam.zoom,
      dimness,
    ],
    colors,
  });
  lastCam = {...cam};
  device.queue.submit([encoder.finish()]);

  if (focus) {
    [subject.readX, subject.readY] = focus;
    readSubject(focus);
  }
  if (measure) {
    const asked = curious;
    curious = [];
    measuring = true;
    sim.readStats(radius).then((stats) => {
      measuring = false;
      for (const resolve of asked) resolve(stats);
    });
  }
  if (subject) drawSubject();
  if (warp) {
    warp.left -= steps;
    if (warp.left <= 0) {
      const {resolve} = warp;
      warp = null;
      resolve();
    }
  } else maybeBreed();
  showPatch();
  requestAnimationFrame(loop);
};

/** Runs this many steps as fast as the GPU can. */
const fastForward = (steps) =>
  new Promise((resolve) => (warp = {left: steps, resolve}));

/** How alive each patch is after the next step (see sim.readStats). */
const measureLife = () => new Promise((resolve) => curious.push(resolve));

// ---------- breeding ----------

// steps between changes, and how long a law gets before it can be replaced
const breedEvery = 150;
const childhood = 900;
let lastBred = 0;
// left alone for a while after someone picks a patch
let restUntil = 0;

const onScreen = () => {
  const seen = new Set();
  const {cam} = input;
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      const at = [
        cam.x + ((i / 8 - 0.5) * width) / cam.zoom,
        cam.y + ((j / 8 - 0.5) * height) / cam.zoom,
      ];
      seen.add(patchAt(...at, world));
    }
  }
  return seen;
};

const maybeBreed = async () => {
  if (!quilt || !params.breeding || thirdLaw || turning || searching) return;
  if (clock < restUntil || clock < lastBred + breedEvery || input.busy) return;
  lastBred = clock;
  const id = searchId;
  const stats = await measureLife();
  if (id !== searchId || !quilt) return;
  // what's being looked at up close stays as it is
  const seen = isClose() ? onScreen() : new Set();
  const eligible = [...laws.keys()].filter(
    (i) => clock - born[i] > childhood && !seen.has(i),
  );
  if (!eligible.length) return;
  const {patch, law} = breed(
    laws,
    stats.map(lifeScore),
    eligible,
    params.minReach,
    Math.random,
  );
  morph(patch, law);
  matrix.draw();
  syncUrl();
};

// ---------- looking at a creature ----------

const letGo = () => {
  if (!subject) return;
  subject = null;
  clearForces();
  input.follow(null);
  say('');
};

/** Finds the creature at this point, follows it, and shows its forces. */
const lookAt = (x, y) => {
  letGo();
  subject = {x, y, vx: 0, vy: 0, misses: 0, told: 0};
};

// past an edge of the world is the other side of it
const around = (v) => ((v % world) + world) % world;

const averaged = (old, next, t) =>
  Array.isArray(next)
    ? next.map((v, i) => averaged(old[i], v, t))
    : old + (next - old) * t;

const readSubject = async ([x, y]) => {
  reading = true;
  const mine = subject;
  const caught = await sim.readCaught(radius);
  reading = false;
  if (subject !== mine) return;
  const creature = findCreature(caught);
  if (creature.length < 20) {
    if (!mine.forces || ++mine.misses > 30) {
      letGo();
      say(mine.forces ? 'It fell apart.' : 'Nothing there. Tap a creature.', 4);
    }
    return;
  }
  mine.misses = 0;
  const {numColors} = params;
  const law = laws[patchAt(x, y, world)];
  const forces = innerForces(
    creature,
    thirdLaw ? obeyThirdLaw(law, numColors) : law,
    numColors,
    params,
  );
  const old = mine.forces;
  if (old) {
    // forces jitter from step to step, so average them over a few readings
    for (const key of ['between', 'leftover', 'size', 'count']) {
      forces[key] = averaged(old[key], forces[key], 0.12);
    }
    for (const c of forces.colors) {
      const before = old.colors.find((o) => o.color === c.color);
      if (before) c.push = averaged(before.push, c.push, 0.12);
    }
  }
  mine.forces = forces;
  // the camera has moved it along since this was measured
  const [px, py] = old ? [mine.x - mine.readX, mine.y - mine.readY] : [0, 0];
  mine.x = around(x + forces.x * radius + px);
  mine.y = around(y + forces.y * radius + py);
  mine.vx = forces.vx;
  mine.vy = forces.vy;
  if (!old) {
    mine.zoom = Math.max(input.cam.zoom, closeZoom() * 1.3);
    input.follow(mine);
  }
  if (performance.now() - mine.told > 1000) {
    mine.told = performance.now();
    say(describeForces(forces, law, numColors, colors, thirdLaw));
  }
};

const drawSubject = () => {
  const {x, y, forces} = subject;
  if (!forces) return;
  const {cam, shortest} = input;
  drawForces(
    forces,
    colors,
    width / 2 + shortest(x - cam.x) * cam.zoom,
    height / 2 + shortest(y - cam.y) * cam.zoom,
    radius * cam.zoom,
  );
};

// ---------- taps and messages ----------

const note = $('#note');
let noteTimer;
/** Shows a message (as HTML) for this many seconds, or until the next one. */
const say = (html, seconds) => {
  clearTimeout(noteTimer);
  if (html) note.innerHTML = html;
  note.classList.toggle('shown', !!html);
  if (seconds) noteTimer = setTimeout(() => say(''), seconds * 1000);
};

const tap = (x, y) => {
  if (searching) return;
  if (turning) {
    plant(x, y);
    return;
  }
  if (!quilt || isClose()) {
    lookAt(x, y);
    return;
  }
  syncUrl(true); // so the back button undoes this
  spread(patchAt(x, y, world));
  pushUrl();
  matrix.draw();
  showMode();
  say('Its laws are spreading, with small changes. Tap another to steer.', 7);
};

// outlines the patch that a click would spread
const outline = $('#patch');
const showPatch = () => {
  const {hover, cam} = input;
  const show = hover && quilt && !turning && !searching && !isClose();
  outline.style.opacity = show ? 1 : 0;
  canvas.style.cursor = show || params.tool === 'stir' ? 'pointer' : '';
  if (!show) return;
  const size = world / side;
  const [left, top] = hover.at.map((v) => (v % size) * cam.zoom);
  outline.style.width = outline.style.height = `${size * cam.zoom}px`;
  outline.style.transform = `translate(${hover.x - left}px, ${hover.y - top}px)`;
};

// ---------- finding life ----------

let searchId = 0;
let searching = false;
// how long a new world runs before it's judged or shown, in steps
const warmup = 300;

/**
 * How promising each patch is, soon after starting. A world of cells is judged
 * by how much more clumped it is with a cell in it than it was without, so
 * laws that clump by themselves don't count.
 */
const judge = async () => {
  if (!turning) {
    await fastForward(warmup);
    return (await measureLife()).map(lifeScore);
  }
  await fastForward(800);
  const before = await measureLife();
  plantAll();
  await fastForward(2500);
  const after = await measureLife();
  return after.map((s, i) => Math.max(0, s.clumping - before[i].clumping));
};

/** found: {law, score}. Best first, with look-alikes sharing their score. */
const ranked = (found) => {
  const fit = fitness(
    found.map(({law}) => law),
    found.map(({score}) => score),
  );
  return [...found.keys()].sort((i, j) => fit[j] - fit[i]).map((i) => found[i]);
};

const liveliest = (stats) =>
  stats.reduce((best, s) => (lifeScore(s) > lifeScore(best) ? s : best));

/**
 * Most random laws give a froth or a frozen crystal. This tries 48 laws, 16 at
 * a time in the patches of a quilt, and keeps the liveliest, as long as they
 * aren't too alike. The first 16 are random. After that, half are, and half are
 * changed copies of the best so far.
 */
const findLife = async () => {
  const id = ++searchId;
  searching = true;
  // nothing is alive with it on, so there'd be nothing to find
  thirdLaw = false;
  showMode();
  choice.preset = '';
  updateGui();
  const found = [];
  for (let round = 0; round < 3; round++) {
    say(`Trying new laws… ${found.length + numPatches}`);
    newSeed();
    scatter();
    const best = ranked(found);
    setLaws(
      Array.from({length: numPatches}, (_, i) =>
        round && i % 2 ? changedLaw(best[(i >> 1) % 4].law, 0.6) : strangeLaw(),
      ),
    );
    if (!round) input.resetView(0.8);
    const scores = await judge();
    if (id !== searchId) return;
    scores.forEach((score, i) => found.push({law: laws[i], score}));
  }
  const best = ranked(found);
  scatter();
  setLaws(Array.from({length: numPatches}, (_, i) => best[quilt ? i : 0].law));
  if (turning) plantAll();
  await fastForward(warmup);
  if (id !== searchId) return;
  searching = false;
  showMode();
  syncUrl();
  if (turning) {
    say(
      quilt
        ? 'Of 48 laws, these 16 grew the most. Each patch starts with one cell.'
        : 'Of 48 laws, this one grew the most.',
      7,
    );
    if (!quilt) input.glideTo(...middleOf(firstPatch), dishZoom(), 2);
  } else if (quilt) {
    say('Of 48 laws, these are the 16 liveliest. Tap one to spread it.', 7);
  } else {
    const stats = await measureLife();
    if (id !== searchId) return;
    say('');
    input.glideTo(...liveliest(stats).liveliest, closeZoom(), 2);
  }
};

/**
 * Starts the world in a hash or a preset, out of sight until it's come alive.
 * Then the camera goes to the view in the hash. If there isn't one, it opens
 * on something lively, and if the world is a quilt, backs away to show it.
 */
const startWorld = async (hash) => {
  const id = ++searchId;
  searching = false;
  canvas.style.opacity = 0;
  letGo();
  say('');
  const view = loadHash(hash);
  if (!view) {
    canvas.style.opacity = 1;
    findLife();
    return;
  }
  scatter();
  setLaws(laws);
  if (turning) plantAll();
  showMode();
  if (view.length === 3) {
    input.jumpTo(
      view[0] * world,
      view[1] * world,
      Math.min(width, height) / view[2],
    );
  }
  await fastForward(warmup);
  const stats = await measureLife();
  if (id !== searchId) return;
  if (view.length !== 3) introduce(id, liveliest(stats).liveliest);
  canvas.style.opacity = 1;
};

let touched = false;
const introduce = async (id, place) => {
  touched = false;
  const wait = (s) => new Promise((resolve) => setTimeout(resolve, s * 1000));
  const over = () => id !== searchId || touched || subject;
  if (turning) {
    if (quilt) input.jumpTo(world / 2, world / 2, 0);
    else input.jumpTo(...middleOf(firstPatch), dishZoom());
    await wait(1);
    if (over()) return;
    if (quilt) {
      say('16 laws, with one cell in each. Which will fill its patch?', 9);
      return;
    }
    say(
      'One cell in a dish of loose particles. It takes some in, then splits.',
      7,
    );
    await wait(7.5);
    if (over()) return;
    say(
      'No rule says to eat or split. Each particle just turns, by how many of each color are near it. Tap to start another cell.',
      11,
    );
    return;
  }
  input.jumpTo(...place, closeZoom());
  await wait(1);
  if (over()) return;
  say(
    'Nobody designed these. Each color just chases some colors and runs from others.',
    6,
  );
  await wait(6.5);
  if (over()) return;
  if (!quilt) {
    say('Tap a creature to see what moves it. Drag to stir.', 8);
    return;
  }
  input.resetView(4.5);
  await wait(3);
  if (over()) return;
  say('Each patch follows its own laws. Tap one you like to spread it.', 10);
};
for (const type of ['pointerdown', 'wheel']) {
  canvas.addEventListener(type, () => (touched = true), {passive: true});
}

// ---------- URL hash ----------
// Holds the settings that differ from the defaults, the laws, where the
// particles started, and the view, so the address is always a link back to
// this world. `turning` says it's a world of cells. A quilt is packed into `quilt` (see laws.js). One law filling the
// world is spelled out in `a` and `r`, as in links from before there were quilts.

const makeHash = () => {
  const entries = Object.entries(params).filter(
    ([key, value]) =>
      !unshared.includes(key) &&
      (value !== defaults[key] || key in oldDefaults),
  );
  const {cam} = input;
  const round = (v, digits) => +v.toFixed(digits);
  entries.push(
    ['seed', seed],
    [
      'view',
      [
        round(cam.x / world, 4),
        round(cam.y / world, 4),
        round(Math.min(width, height) / cam.zoom, 1),
      ],
    ],
  );
  if (turning) entries.push(['turning', 1]);
  if (thirdLaw) entries.push(['thirdLaw', 1]);
  if (quilt) entries.push(['quilt', encode(laws)]);
  else {
    entries.push(
      ['a', laws[0].a.map((v) => round(v, 3))],
      ['r', laws[0].r.map((v) => round(v, 3))],
    );
  }
  return '#' + entries.map(([key, value]) => `${key}=${value}`).join('&');
};

let hashTimer;
const syncUrl = (now) => {
  clearTimeout(hashTimer);
  // nothing to link to until a world has started
  const write = () =>
    laws.length && !searching && history.replaceState(null, '', makeHash());
  if (now === true) write();
  else hashTimer = setTimeout(write, 400);
};
const pushUrl = () => {
  clearTimeout(hashTimer);
  history.pushState(null, '', makeHash());
};

/**
 * Loads the settings and laws in a hash. Returns its view ([] if it has none),
 * or null if it has no laws.
 */
const loadHash = (text) => {
  const hash = new URLSearchParams(text);
  turning = hash.get('turning') === '1';
  defaults = turning ? growing : swimming;
  // what this used to be called
  if (hash.has('stepsPerFrame')) hash.set('speed', hash.get('stepsPerFrame'));
  // links from before there were quilts leave out what were defaults then
  const old = hash.has('a') && !hash.has('seed') ? oldDefaults : {};
  const numbers = (key) =>
    hash.has(key) ? hash.get(key).split(',').map(Number) : [];
  for (const c of gui.controllersRecursive()) {
    const key = c.property;
    if (!(key in defaults) || unshared.includes(key)) continue;
    const value = Number(hash.get(key));
    const usable = hash.has(key) && hash.get(key) !== '';
    if (key === 'breeding') params[key] = hash.get(key) !== 'false';
    else if (usable && Number.isFinite(value)) {
      params[key] = Math.max(c._min, Math.min(c._max, value));
    } else params[key] = old[key] ?? defaults[key];
  }
  params.numColors = Math.round(params.numColors);
  setColors();
  thirdLaw = hash.get('thirdLaw') === '1';
  seed = Number(hash.get('seed')) | 0;
  if (!hash.has('seed')) newSeed();

  const {numColors} = params;
  const size = numColors ** 2;
  const a = numbers('a');
  const r = numbers('r');
  const good = (list, min) =>
    list.length === size && list.every((v) => v >= min && v <= 1);
  const patches = decode(hash.get('quilt') ?? '', numColors);
  quilt = !!patches;
  if (patches) laws = patches;
  else if (good(a, -1)) {
    // links from before reaches existed had every pair reach all the way
    const law = {a, r: good(r, 0) ? r : new Array(size).fill(1)};
    laws = new Array(numPatches).fill(law);
  } else {
    quilt = true;
    return null;
  }
  const view = numbers('view');
  updateGui();
  return view.length === 3 && view.every(Number.isFinite) && view[2] > 0
    ? view
    : [];
};

// ---------- controls ----------

const setColors = () => {
  colors = palette(params.numColors);
  params.paintColor = Math.min(params.paintColor, params.numColors - 1);
};

const kinds = {swimmers: $('#swimmers'), cells: $('#cells')};
const emptyButton = $('#empty');
const lawSwitch = $('#third-law');
const quiltButton = $('#quilt');
const showMode = () => {
  kinds.swimmers.setAttribute('aria-pressed', !turning);
  kinds.cells.setAttribute('aria-pressed', turning);
  lawSwitch.hidden = turning;
  emptyButton.hidden = !turning;
  for (const control of swimmersOnly) control.show(!turning);
  for (const b of [lawSwitch, emptyButton, quiltButton]) b.disabled = searching;
  lawSwitch.setAttribute('aria-checked', thirdLaw);
  quiltButton.textContent = quilt ? 'Fill with one' : 'Make a quilt';
  quiltButton.title = quilt
    ? 'Give every patch the laws in the middle of the screen'
    : 'Surround these laws with 15 variations';
};

$('#new-laws').addEventListener('click', () => {
  touched = true;
  findLife();
});
// the world of each kind that was last on screen
const left = {};
const switchTo = (cells) => {
  if (cells === turning) return;
  syncUrl(true);
  left[turning] = location.hash.slice(1);
  choice.preset = '';
  startWorld(left[cells] || presets[cells ? 'dish' : 'garden']);
  pushUrl();
};
kinds.swimmers.addEventListener('click', () => switchTo(false));
kinds.cells.addEventListener('click', () => switchTo(true));
emptyButton.addEventListener('click', () => {
  touched = true;
  newSeed();
  scatter();
  say('Nothing here is alive yet. Tap to start a cell.', 7);
});
lawSwitch.addEventListener('click', () => {
  touched = true;
  thirdLaw = !thirdLaw;
  showMode();
  syncUrl();
  if (subject) subject.told = 0;
  else {
    say(
      thirdLaw
        ? 'Now every push gets an equal push back. With nothing left over to swim with, watch them run down.'
        : 'Now red can chase blue while blue runs away. The push left over is what swims.',
      9,
    );
  }
});
quiltButton.addEventListener('click', () => {
  touched = true;
  syncUrl(true);
  const patch = middlePatch();
  if (quilt) fill(patch);
  else {
    laws = laws.map(snap);
    spread(patch);
    if (turning) {
      laws.forEach((_, i) => i !== patch && plant(...middleOf(i)));
    }
  }
  letGo();
  pushUrl();
  showMode();
  matrix.draw();
  if (quilt) input.resetView(2.5);
  const messages = turning
    ? [
        '15 variations on these laws, with a cell in each.',
        'One law everywhere.',
      ]
    : [
        '15 variations on these laws. Tap one you like to spread it.',
        'One law everywhere. Tap a creature to see what moves it.',
      ];
  say(messages[+!quilt], 7);
});

const gui = new GUI({title: 'More'});
const choice = {preset: ''};
const updateGui = () =>
  gui.controllersRecursive().forEach((c) => c.updateDisplay());

const matrix = makeMatrix({
  params,
  getLaw: () => laws[middlePatch()],
  getColors: () => colors,
  describe: (a, r) =>
    turning
      ? `turns ${(17 * (1 + a)).toFixed(1)}° for each one within ${r.toFixed(2)}`
      : `attraction ${a.toFixed(2)}, reach ${r.toFixed(2)}`,
  onChange: (law) => {
    if (quilt) law = snap(law);
    for (let i = 0; i < numPatches; i++) {
      if (!quilt || i === middlePatch()) {
        laws[i] = law;
        morphs.delete(i);
        born[i] = clock;
        follow(i, law);
      }
    }
    syncUrl();
  },
  onPick: (color) => {
    params.paintColor = color;
    params.tool = 'paint';
    updateGui();
  },
});

gui
  .add(choice, 'preset', ['', ...Object.keys(presets)])
  .onChange((name) => name && startWorld(presets[name]));
gui.add(params, 'speed', 0, 8, 0.05).onChange(syncUrl);
const breeding = gui
  .add(params, 'breeding')
  .name('breeds by itself')
  .onChange(syncUrl);
const mouse = gui.addFolder('tool').close();
mouse.add(params, 'tool', tools).onChange(() => input.showRing());
mouse.add(params, 'brushSize', 5, 300, 1).onChange(() => input.showRing());
mouse.add(params, 'strength', 0.05, 2, 0.05);
gui
  .addFolder('laws in the middle of the screen')
  .close()
  .$children.append(matrix.canvas);
const worldFolder = gui.addFolder('world').close();
const restart = () => {
  scatter();
  if (turning) plantAll();
  syncUrl();
};
worldFolder
  .add({scatter: () => (newSeed(), restart())}, 'scatter')
  .name('scatter particles');
worldFolder
  .add(params, 'numParticles', 10000, 2000000, 10000)
  .name('particles')
  .onFinishChange(restart);
worldFolder
  .add(params, 'numColors', 1, 16, 1)
  .name('colors')
  .onFinishChange(() => {
    setColors();
    findLife();
  });
worldFolder.add(params, 'density', 1, 40, 0.1).onFinishChange(restart);
const friction = worldFolder
  .add(params, 'friction', 0.5, 0.99, 0.01)
  .onChange(syncUrl);
// tuned together, and easy to make boil
const physics = worldFolder.addFolder('physics').close();
physics.add(params, 'force', 0.0001, 0.005, 0.0001).onChange(syncUrl);
physics.add(params, 'repulsion', 0, 20, 0.1).onChange(syncUrl);
physics.add(params, 'core', 0.05, 0.9, 0.01).onChange(syncUrl);
physics.add(params, 'minReach', 0.1, 1, 0.01).onFinishChange(findLife);
const look = gui.addFolder('look').close();
look.add(params, 'dotSize', 0.5, 8, 0.1).onChange(syncUrl);
look.add(params, 'brightness', 0.1, 5, 0.1).onChange(syncUrl);
look.add(params, 'glow', 0, 2, 0.05).onChange(syncUrl);
look.add(params, 'trails', 0, 0.98, 0.01).onChange(syncUrl);
const streaks = look.add(params, 'streaks', 0, 20, 0.5).onChange(syncUrl);
const swimmersOnly = [breeding, friction, physics, streaks];
gui.close();

// keep the link's view and the grid's law up to date once the camera settles
let lastView = '';
setInterval(() => {
  if (!laws.length || searching || canvas.style.opacity === '0') return;
  const {x, y, zoom} = input.cam;
  const view = `${x.toFixed(1)},${y.toFixed(1)},${zoom.toFixed(3)}`;
  if (view === lastView) return;
  lastView = view;
  matrix.draw();
  syncUrl();
}, 1000);

window.addEventListener('hashchange', () => {
  choice.preset = '';
  startWorld(location.hash.slice(1));
});
window.addEventListener('resize', resize);

resize();
if (location.hash.length > 1) startWorld(location.hash.slice(1));
else {
  // a first visit opens on one of the hand-picked quilts
  const names = Object.keys(presets).filter(
    (n) => presets[n].includes('quilt=') && !presets[n].includes('turning'),
  );
  choice.preset = names[Math.floor(Math.random() * names.length)] ?? '';
  startWorld(presets[choice.preset] ?? '');
}
loop();
