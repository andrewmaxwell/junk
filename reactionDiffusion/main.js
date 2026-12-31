import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {MAP} from './chemistry.js';
import {presets, palettes} from './presets.js';
import {createBody} from './body.js';

// What a spot picked on the map grows with, which is how the map's picture was made.
const PLAIN_GROWTH = {growth: 0.01, crowding: 8};
// Simulation steps per second at speed 1, while it's growing and once it's done. That's as many as
// the GPU has time for: see drawBody.
const GROWING_RATE = 700;
const GROWN_RATE = 250;

const newSeed = () => 1 + Math.floor(Math.random() * 99999);
const params = {
  preset: 'maze',
  feed: presets.maze.feed,
  kill: presets.maze.kill,
  growth: presets.maze.growth,
  crowding: presets.maze.crowding,
  palette: 'Reef',
  speed: 1,
  seed: newSeed(),
  tool: 'turn',
};
const applyPreset = (key) => {
  const {feed, kill, growth, crowding} = presets[key];
  Object.assign(params, {preset: key, feed, kill, growth, crowding});
};

// URL state, like #coral&seed=123 or #F=0.031&k=0.06&growth=0.01&crowding=8&seed=5. Parts it
// doesn't know, like the ones from when there was a flat view, are ignored.
const readHash = () => {
  const parts = location.hash.slice(1).split('&').filter(Boolean);
  if (!parts.length) return;
  // F and k that aren't a preset's grow like a spot picked on the map, unless the link says how.
  if (parts.some((p) => /^[Fk]=/.test(p))) Object.assign(params, PLAIN_GROWTH);
  const ranges = {
    F: ['feed', 0, 0.1],
    k: ['kill', 0.03, 0.075],
    growth: ['growth', 0, 0.05],
    crowding: ['crowding', 0, 20],
    seed: ['seed', 1, 99999],
  };
  for (const part of parts) {
    const [key, value] = part.split('=');
    if (Object.hasOwn(presets, key)) applyPreset(key);
    else if (key === 'palette' && Object.hasOwn(palettes, value))
      params.palette = value;
    else if (Object.hasOwn(ranges, key) && value && isFinite(value)) {
      const [name, min, max] = ranges[key];
      params[name] = Math.min(max, Math.max(min, +value));
    }
  }
  params.seed = Math.round(params.seed);
  params.preset = nearestPreset(params.feed, params.kill) ?? '';
};
let hashTimer;
const writeHash = () => {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    const {feed, kill} = params;
    const p = presets[params.preset];
    const named = p && p.feed === feed && p.kill === kill;
    const parts = named
      ? [params.preset]
      : [`F=${+feed.toFixed(4)}`, `k=${+kill.toFixed(4)}`];
    for (const key of ['growth', 'crowding'])
      if (!named || params[key] !== p[key])
        parts.push(`${key}=${+params[key].toFixed(4)}`);
    if (params.palette !== 'Reef') parts.push(`palette=${params.palette}`);
    parts.push(`seed=${params.seed}`);
    history.replaceState(null, '', '#' + parts.join('&'));
  }, 300);
};

// The preset closest to F and k, if any is close.
const nearestPreset = (feed, kill) => {
  let best;
  let bestD = 0.03;
  for (const [key, p] of Object.entries(presets)) {
    const d = Math.hypot(
      (p.feed - feed) / (MAP.fMax - MAP.fMin),
      (p.kill - kill) / (MAP.kMax - MAP.kMin),
    );
    if (d < bestD) [best, bestD] = [key, d];
  }
  return best;
};
readHash();
// a different link opened in this tab, since replaceState doesn't set this off
addEventListener('hashchange', () => location.reload());

const $ = (id) => document.getElementById(id);
const canvas = $('body');
const hint = $('hint');
const card = $('card');
const mapCanvas = $('map');
const coarse = matchMedia('(pointer: coarse)').matches;

let hintTimer;
const showHint = (text, ms = 6000) => {
  hint.textContent = text;
  hint.classList.remove('gone');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(hideHint, ms);
};
const hideHint = () => hint.classList.add('gone');
const fail = (message) => {
  $('why').textContent = message;
  $('error').hidden = false;
  for (const e of [canvas, hint, card, gui.domElement]) e.remove();
};

let body;
const openBody = async () => {
  // Phones get a smaller grid, so a smaller creature. So does a GPU without room for a big one.
  const small = coarse || Math.min(screen.width, screen.height) < 600;
  const onLost = (message) => {
    console.error(message);
    body = null;
    fail('The GPU stopped. Reload the page to grow another one.');
  };
  for (const size of small ? [160] : [288, 192])
    try {
      body = await createBody(canvas, {size, onLost});
      if (body) break;
    } catch (e) {
      console.warn(e);
    }
  if (!body) {
    fail(
      'Growing this needs WebGPU, which this browser doesn’t have. Up-to-date versions of Chrome, Edge and Safari do.',
    );
    return;
  }
  sizeBody();
  body.restart(params.seed);
};

// Size of the picture: as sharp as the screen, within reason, and less if the GPU can't keep up.
let sharpness = 1;
const sizeBody = () => {
  const dpr = Math.min(devicePixelRatio, 2);
  const most = coarse ? 1.2e6 : 2.6e6;
  const scale =
    Math.min(dpr, Math.sqrt(most / (innerWidth * innerHeight))) * sharpness;
  canvas.width = Math.max(1, Math.round(innerWidth * scale));
  canvas.height = Math.max(1, Math.round(innerHeight * scale));
};
addEventListener('resize', () => {
  if (body) sizeBody();
  drawCard();
});

// What the body on screen is growing with. It stays put while a new spot is being picked.
let growing = {...params};

// ---- Choosing what grows ----

// The old body fades out and a new one grows.
let fade = 0;
let regrow = false;
const plant = () => {
  params.seed = newSeed();
  if (warnedDead) hideHint();
  warnedDead = false;
  regrow = true;
  writeHash();
};
const choosePreset = (key) => {
  if (!presets[key]) return;
  applyPreset(key);
  plant();
  drawCard();
};
// Picks a spot on the map. done is false while it's still being dragged around.
const pickFK = ({feed, kill}, done) => {
  params.feed = Math.round(feed * 1e4) / 1e4;
  params.kill = Math.round(kill * 1e4) / 1e4;
  params.preset = nearestPreset(feed, kill) ?? '';
  Object.assign(params, PLAIN_GROWTH);
  if (done) plant();
  drawCard();
  writeHash();
};
// ---- The card: which pattern this is, and the map of F and k ----

const mapImage = new Image();
mapImage.src = 'bodies.webp';
mapImage.onload = () => drawCard();

// F and k at a spot on the map, given as a fraction of the way across and up
const {fMin, fMax, kMin, kMax} = MAP;
const mapAt = (fx, fy) => ({
  feed: fMin + fy * (fMax - fMin),
  kill: kMin + fx * (kMax - kMin),
});
const drawCard = () => {
  if (!card.isConnected) return; // the page gave up
  const {feed, kill} = params;
  const preset = presets[nearestPreset(feed, kill)];
  $('name').textContent = preset?.name ?? 'In between';
  $('desc').textContent =
    preset?.desc ?? 'Not a named pattern. Drag around the map to find others.';
  $('fVal').textContent = `F ${feed.toFixed(4)}`;
  $('kVal').textContent = `k ${kill.toFixed(4)}`;

  const dpr = Math.min(devicePixelRatio, 2);
  const c = mapCanvas.getContext('2d');
  const w = (mapCanvas.width = Math.round(mapCanvas.clientWidth * dpr));
  const h = (mapCanvas.height = Math.round(mapCanvas.clientHeight * dpr));
  const x = (k) => ((k - kMin) / (kMax - kMin)) * w;
  const y = (f) => (1 - (f - fMin) / (fMax - fMin)) * h;
  c.fillStyle = '#0b1a26';
  c.fillRect(0, 0, w, h);
  if (mapImage.complete && mapImage.naturalWidth)
    c.drawImage(mapImage, 0, 0, w, h);
  const dot = (kill, feed, radius, color) => {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x(kill), y(feed), radius * dpr, 0, 2 * Math.PI);
    c.fill();
  };
  for (const p of Object.values(presets)) {
    dot(p.kill, p.feed, 3.8, 'rgba(0,0,0,.85)');
    dot(p.kill, p.feed, 2.2, '#fff');
  }
  for (const [color, width] of [
    ['rgba(0,0,0,.6)', 4],
    ['#ffcf5a', 2],
  ]) {
    c.strokeStyle = color;
    c.lineWidth = width * dpr;
    c.beginPath();
    c.arc(x(kill), y(feed), 7 * dpr, 0, 2 * Math.PI);
    c.stroke();
  }
};

let draggingMap = false;
const dragMap = (e, done) => {
  const r = mapCanvas.getBoundingClientRect();
  const across = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const up = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height));
  pickFK(mapAt(across, up), done);
};
mapCanvas.addEventListener('pointerdown', (e) => {
  mapCanvas.setPointerCapture(e.pointerId);
  draggingMap = true;
  dragMap(e, false);
});
mapCanvas.addEventListener('pointermove', (e) => {
  if (draggingMap) dragMap(e, false);
});
mapCanvas.addEventListener('pointerup', (e) => {
  if (draggingMap) dragMap(e, true);
  draggingMap = false;
});
mapCanvas.addEventListener('pointercancel', () => {
  if (draggingMap) plant();
  draggingMap = false;
});

// ---- Touching the body: drag to turn, tap to add B, right-drag to carve, pinch to zoom ----

const camera = {yaw: 0.5, pitch: 0.3, zoom: 1, spin: 0.12, tilt: 0};
const IDLE_SPIN = 0.12; // radians a second
let radius = 0; // how far out the body reaches, smoothed, in cells
let shift = 0; // moves the body up to clear the card on narrow screens
const LENS = 2.6;
const brushes = []; // dabs waiting for the next frame

const view = () => {
  const [cy, sy] = [Math.cos(camera.yaw), Math.sin(camera.yaw)];
  const [cp, sp] = [Math.cos(camera.pitch), Math.sin(camera.pitch)];
  const forward = [-sy * cp, -sp, -cy * cp];
  // The camera backs off as the body grows, but not as fast, so you can see it getting bigger.
  const away = 1.12 * LENS * Math.sqrt(radius * (body.n / 2 - 7));
  return {
    eye: forward.map((d) => body.n / 2 - d * away),
    forward,
    right: [cy, 0, -sy],
    up: [-sy * sp, cp, -cy * sp],
    zoom: LENS * camera.zoom,
  };
};
// Where on the picture a pointer is: 1 is half the window's shorter side, y up
const toPicture = (x, y) => {
  const unit = Math.min(innerWidth, innerHeight) / 2;
  return [(x - innerWidth / 2) / unit, (innerHeight / 2 - y) / unit + shift];
};
const nearBody = (e) =>
  Math.hypot(...toPicture(e.clientX, e.clientY)) <
  Math.sqrt(radius / (body.n / 2 - 7)) * camera.zoom;
const dab = (x, y, carve) => {
  if (brushes.length < 12) brushes.push({at: toPicture(x, y), carve});
};
const zoomBy = (by) =>
  (camera.zoom = Math.min(6, Math.max(0.5, camera.zoom * by)));

const fingers = new Map();
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (!body) return;
  canvas.setPointerCapture(e.pointerId);
  const {clientX: x, clientY: y} = e;
  const carving = e.button === 2 || e.shiftKey || params.tool === 'carve';
  const brushing = carving || params.tool === 'paint';
  const does = brushing && nearBody(e) ? (carving ? 'carve' : 'paint') : 'turn';
  fingers.set(e.pointerId, {
    x,
    y,
    startX: x,
    startY: y,
    does,
    time: e.timeStamp,
  });
  if (fingers.size > 1) for (const f of fingers.values()) f.does = 'pinch';
  else if (does !== 'turn') dab(x, y, does === 'carve');
  camera.spin = camera.tilt = 0;
  hideHint();
});
canvas.addEventListener('pointermove', (e) => {
  const f = fingers.get(e.pointerId);
  if (!f || !body) return;
  const {clientX: x, clientY: y} = e;
  const [dx, dy] = [x - f.x, y - f.y];
  if (f.does === 'turn' || f.does === 'pinch') {
    // with two fingers down, each turns it half as much, so moving both together feels the same
    const turn =
      4 / Math.min(innerWidth, innerHeight) / fingers.size / camera.zoom;
    const dt = Math.max(8, e.timeStamp - f.time) / 1000;
    camera.yaw -= dx * turn;
    camera.pitch = Math.max(-1.5, Math.min(1.5, camera.pitch + dy * turn));
    if (f.does === 'turn') {
      camera.spin = (-dx * turn) / dt;
      camera.tilt = (dy * turn) / dt;
    }
  } else {
    const parts = Math.min(6, Math.ceil(Math.hypot(dx, dy) / 12));
    for (let i = 1; i <= parts; i++)
      dab(f.x + (dx * i) / parts, f.y + (dy * i) / parts, f.does === 'carve');
  }
  if (f.does === 'pinch' && fingers.size === 2) {
    const other = [...fingers.values()].find((g) => g !== f);
    const before = Math.hypot(f.x - other.x, f.y - other.y);
    if (before > 10) zoomBy(Math.hypot(x - other.x, y - other.y) / before);
  }
  Object.assign(f, {x, y, time: e.timeStamp});
});
const lift = (e) => {
  const f = fingers.get(e.pointerId);
  fingers.delete(e.pointerId);
  if (!f || f.does !== 'turn' || !body) return;
  const moved = Math.hypot(e.clientX - f.startX, e.clientY - f.startY);
  if (e.type === 'pointerup' && moved < 6) dab(e.clientX, e.clientY, false);
  // held still before letting go
  if (e.timeStamp - f.time > 80) camera.spin = camera.tilt = 0;
};
canvas.addEventListener('pointerup', lift);
canvas.addEventListener('pointercancel', lift);
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const pixels = e.deltaY * (e.deltaMode ? 30 : 1);
    zoomBy(
      Math.exp(
        -Math.max(-120, Math.min(120, pixels)) * (e.ctrlKey ? 0.01 : 0.002),
      ),
    );
  },
  {passive: false},
);

// ---- Settings ----

const gui = new GUI({title: 'Reaction Diffusion'});
gui
  .add(params, 'preset', {
    ...Object.fromEntries(
      Object.entries(presets).map(([key, p]) => [p.name, key]),
    ),
    'In between': '',
  })
  .name('Pattern')
  .listen()
  .onChange(choosePreset);
gui.add(params, 'growth', 0, 0.04, 0.001).name('Growth').listen();
gui.add(params, 'crowding', 0, 16, 0.5).name('Crowding').listen();
gui.add(params, 'speed', 0, 4, 0.1).name('Speed').listen();
gui
  .add(params, 'palette', Object.keys(palettes))
  .name('Colors')
  .listen()
  .onChange(writeHash);
gui
  .add(params, 'tool', {Turn: 'turn', 'Paint B': 'paint', Carve: 'carve'})
  .name('Drag to');
gui.add({plant}, 'plant').name('Grow another');
gui.onChange(() => {
  drawCard();
  writeHash();
});
if (innerWidth < 600) gui.close();

// A clicked button shouldn't keep the keyboard, or space would press it again.
addEventListener('click', (e) => {
  if (e.detail) e.target.closest?.('button')?.blur();
});
let speedBefore = 1;
// Listening in the capture phase, since lil-gui stops keys from bubbling up past its buttons.
addEventListener(
  'keydown',
  (e) => {
    if (e.target.closest?.('input, select, textarea, button')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ') {
      if (params.speed) [speedBefore, params.speed] = [params.speed, 0];
      else params.speed = speedBefore;
    } else return;
    e.preventDefault();
  },
  true,
);

// ---- The tour: with no input for a while, show the patterns one after another ----

const TOUR_IDLE_MS = 30000;
const TOUR_IDLE_AFTER_INPUT_MS = 90000;
const TOUR_STEP_MS = 30000;
let lastInput = performance.now();
let idle = TOUR_IDLE_MS;
let touring = false;
let tourNext = 0;
for (const type of ['pointerdown', 'keydown', 'wheel'])
  addEventListener(
    type,
    () => {
      lastInput = performance.now();
      idle = TOUR_IDLE_AFTER_INPUT_MS;
      if (touring) hideHint();
      touring = false;
    },
    {capture: true, passive: true},
  );
const after = (list, item) => list[(list.indexOf(item) + 1) % list.length];
const tour = (now) => {
  if (!params.speed) return;
  if (!touring && now - lastInput > idle) {
    touring = true;
    tourNext = now;
    showHint('Touring the patterns · touch to take over', 4000);
  }
  if (!touring || now < tourNext) return;
  tourNext = now + TOUR_STEP_MS;
  params.palette = after(Object.keys(palettes), params.palette);
  choosePreset(after(Object.keys(presets), params.preset));
};

// ---- Every frame ----

// Palette colors fade from one set to the next.
const hexToRgb = (hex) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const goalColors = () => palettes[params.palette].map(hexToRgb);
const colors = goalColors();

let warnedDead = false;
let owed = 0;
let load = 0.3; // the share of the steps we'd like that the GPU has time for
let lastSizing = 0;
const drawBody = (dt, now) => {
  // One body fades out, then the next fades in.
  fade += ((regrow ? -1 : 1) * dt) / (regrow ? 250 : 600);
  if (regrow && fade <= 0) {
    body.restart(params.seed);
    regrow = false;
    radius = 0;
    owed = 0;
  }
  fade = Math.min(1, Math.max(0, fade));

  radius ||= body.stats.radius;
  radius += (body.stats.radius - radius) * Math.min(1, dt / 400);
  if (!fingers.size) {
    const slow = Math.min(1, dt / 700);
    camera.yaw += (camera.spin * dt) / 1000;
    camera.pitch = Math.max(
      -1.5,
      Math.min(1.5, camera.pitch + (camera.tilt * dt) / 1000),
    );
    const rest = params.speed ? IDLE_SPIN : 0;
    camera.spin += (rest * (camera.spin < 0 ? -1 : 1) - camera.spin) * slow;
    camera.tilt -= camera.tilt * slow;
  }
  const covered = innerWidth < 700 ? card.offsetHeight : 0;
  shift = -covered / Math.min(innerWidth, innerHeight);

  if (!draggingMap && !regrow) growing = {...params};
  const v = view();
  for (const {at, carve} of brushes.splice(0))
    body.brush(at, v, Math.max(4, (0.1 * radius) / camera.zoom), carve);
  // Leave the GPU some slack in every frame, by running fewer steps when it's busy.
  const {ms} = body.stats;
  load = Math.min(
    1,
    Math.max(0.03, load * (ms > 14.5 ? 0.95 : ms < 13 ? 1.03 : 1)),
  );
  const grown = body.stats.radius > 0.97 * (body.n / 2 - 7);
  owed +=
    (params.speed * load * (grown ? GROWN_RATE : GROWING_RATE) * dt) / 1000;
  const steps = Math.min(32, Math.floor(owed));
  owed = Math.min(1, owed - steps);
  body.frame({
    steps,
    chemistry: growing,
    view: v,
    palette: colors,
    fade: fade * fade * (3 - 2 * fade),
    shift,
  });
  if (body.stats.b < 0.02 && body.stats.clock > 400 && !warnedDead && !regrow) {
    warnedDead = true;
    showHint(
      'B died out here, so nothing grows. Tap the ball to add more, or pick another spot.',
      8000,
    );
  }
  if (body.stats.b > 0.1) warnedDead = false;

  // Still too slow when it's hardly growing: draw fewer pixels.
  if (
    ms > 16 &&
    load * params.speed < 0.06 &&
    sharpness > 0.5 &&
    now - lastSizing > 1500
  ) {
    sharpness *= 0.8;
    lastSizing = now;
    sizeBody();
  }
};

let lastTime = performance.now();
const loop = (now) => {
  requestAnimationFrame(loop);
  const dt = Math.min(now - lastTime, 50);
  lastTime = now;
  const goal = goalColors();
  colors.forEach((color, i) =>
    color.forEach(
      (_, j) => (color[j] += (goal[i][j] - color[j]) * Math.min(1, dt / 150)),
    ),
  );
  if (!body) return;
  tour(now);
  drawBody(dt, now);
};

drawCard();
writeHash();
await openBody();
if (body) {
  showHint(
    coarse
      ? 'Drag to turn · tap to add B'
      : 'Drag to turn · click to add B · right-drag to carve',
  );
  requestAnimationFrame(loop);
}
