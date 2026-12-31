import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {MAP, BODY_MAP} from './chemistry.js';
import {presets, palettes} from './presets.js';
import {createFlat} from './flat.js';
import {createBody, BATCH} from './body.js';

// What a spot picked on the map grows with, which is how the map's picture was made.
const PLAIN_GROWTH = {growth: 0.01, crowding: 8};
// Simulation steps per second at speed 1.
const FLAT_RATE = 1200;
const BODY_RATE = 300;

const newSeed = () => 1 + Math.floor(Math.random() * 99999);
const params = {
  view: 'body',
  preset: 'maze',
  feed: presets.maze.feed,
  kill: presets.maze.kill,
  growth: presets.maze.growth,
  crowding: presets.maze.crowding,
  palette: 'Reef',
  speed: 1,
  seed: newSeed(),
  bodyTool: 'turn',
  flatTool: 'paint',
  drift: 0.5,
  stir: 0.4,
  map: false,
};
const applyPreset = (key) => {
  const {feed, kill, growth, crowding} = presets[key];
  Object.assign(params, {preset: key, feed, kill, growth, crowding});
};

// URL state, like #coral&seed=123, #F=0.031&k=0.06&growth=0.01&crowding=8&seed=5 or #flat&map
const readHash = () => {
  const parts = location.hash.slice(1).split('&').filter(Boolean);
  if (!parts.length) return;
  // Links from before there were bodies have no seed, and should open what they showed then.
  if (!parts.some((p) => p.startsWith('seed='))) {
    params.view = 'flat';
    params.palette = 'Lagoon';
  }
  // F and k that aren't a preset's grow like a spot picked on the map, unless the link says how.
  if (parts.some((p) => /^[Fk]=/.test(p))) Object.assign(params, PLAIN_GROWTH);
  const ranges = {
    F: ['feed', 0, 0.1],
    k: ['kill', 0.03, 0.075],
    growth: ['growth', 0, 0.05],
    crowding: ['crowding', 0, 20],
    drift: ['drift', 0, 1],
    stir: ['stir', 0, 1],
    seed: ['seed', 1, 99999],
  };
  for (const part of parts) {
    const [key, value] = part.split('=');
    if (Object.hasOwn(presets, key)) applyPreset(key);
    else if (key === 'flat') params.view = 'flat';
    else if (key === 'map') params.map = true;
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
    // where F and k are headed, if they're still gliding toward a preset
    const {feed, kill} = target ?? params;
    const p = presets[params.preset];
    const named = p && p.feed === feed && p.kill === kill;
    const parts = named
      ? [params.preset]
      : [`F=${+feed.toFixed(4)}`, `k=${+kill.toFixed(4)}`];
    if (params.view === 'flat') {
      parts.push('flat');
      if (params.map) parts.push('map');
      if (params.drift !== 0.5) parts.push(`drift=${params.drift}`);
      if (params.stir !== 0.4) parts.push(`stir=${params.stir}`);
    } else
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
const flatCanvas = $('flat');
const bodyCanvas = $('body');
const hint = $('hint');
const card = $('card');
const mapCanvas = $('map');
const viewButton = $('view');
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
  $('error').textContent = message;
  $('error').hidden = false;
  for (const e of [flatCanvas, bodyCanvas, hint, card, gui.domElement])
    e.remove();
};

// ---- The two views. Each is made the first time it's shown. ----

let flat;
let body;
let bodyBroken = false; // no WebGPU here, or it stopped working
const isBody = () => params.view === 'body';

const openFlat = () => {
  if (flat) return;
  flat = createFlat(flatCanvas, params);
  if (flat.resize()) flat.seed(false, params.seed);
};
const openBody = async () => {
  if (body) return;
  body = await createBody(bodyCanvas, {
    // Phones get a smaller grid, so a smaller creature.
    size: coarse || Math.min(screen.width, screen.height) < 600 ? 128 : 192,
    onLost: (message) => {
      console.error(message);
      body = null;
      leaveBody('The GPU stopped running the 3D view, so here’s the flat one.');
    },
  });
  if (!body) throw new Error('No WebGPU');
  sizeBody();
  body.restart(params.seed);
};
const leaveBody = (why) => {
  bodyBroken = true;
  viewButton.hidden = true;
  setView('flat').then(() => showHint(why, 9000));
};
const setView = async (view) => {
  params.view = view;
  target = null;
  try {
    if (view === 'body') await openBody();
    else openFlat();
  } catch (e) {
    console.warn(e);
    if (view === 'body')
      leaveBody(
        'This browser can’t grow 3D bodies (that needs WebGPU), so here’s the flat view.',
      );
    else fail(e.message);
    return;
  }
  bodyCanvas.hidden = view !== 'body';
  flatCanvas.hidden = view !== 'flat';
  showControls();
  drawCard();
  writeHash();
};

// Render size for the body: as sharp as the screen, within reason, and less if the GPU can't
// keep up.
let sharpness = 1;
const sizeBody = () => {
  const dpr = Math.min(devicePixelRatio, 2);
  const most = coarse ? 1.2e6 : 3.6e6;
  const scale =
    Math.min(dpr, Math.sqrt(most / (innerWidth * innerHeight))) * sharpness;
  bodyCanvas.width = Math.max(1, Math.round(innerWidth * scale));
  bodyCanvas.height = Math.max(1, Math.round(innerHeight * scale));
};
addEventListener('resize', () => {
  if (body) sizeBody();
  flat?.resize();
  drawCard();
});

// What the body on screen is growing with. It stays put while a new spot is being picked.
let growing = {...params};

// ---- Choosing what grows ----

// In the flat view F and k glide to a new pattern over a second or so. A body fades out and a
// new one grows.
let target = null;
let fade = 0;
let regrow = false;
const plant = () => {
  params.seed = newSeed();
  if (warnedDead) hideHint();
  warnedDead = false;
  if (body) regrow = true;
  writeHash();
};
const restart = () => {
  plant();
  flat?.seed(false, params.seed);
};
const choosePreset = (key) => {
  if (!presets[key]) return;
  const from = {feed: params.feed, kill: params.kill};
  applyPreset(key);
  if (!isBody()) {
    target = {feed: params.feed, kill: params.kill};
    Object.assign(params, from);
    if (params.map) setMap(false);
  }
  plant();
  if (!isBody()) flat.seed(true, params.seed);
  drawCard();
};
// Picks a spot on the map. done is false while it's still being dragged around.
const pickFK = ({feed, kill}, done) => {
  target = null;
  params.feed = Math.round(feed * 1e4) / 1e4;
  params.kill = Math.round(kill * 1e4) / 1e4;
  params.preset = nearestPreset(feed, kill) ?? '';
  Object.assign(params, PLAIN_GROWTH);
  if (done) plant();
  drawCard();
  writeHash();
};
const setMap = (on) => {
  params.map = on;
  hover = null;
  flat.seed(!on, params.seed);
  drawCard();
  writeHash();
};

// ---- The card: which pattern this is, and the map of F and k ----

const mapImages = Object.fromEntries(
  Object.entries({flat: 'map.webp', body: 'bodies.webp'}).map(([view, src]) => {
    const image = new Image();
    image.src = src;
    image.onload = () => drawCard();
    return [view, image];
  }),
);
const viewWords = {body: 'See it flat', flat: 'Grow it in 3D'};
let hover = null; // a spot under the pointer on the big flat map, which the card shows instead

// F and k at a spot on the map, given as a fraction of the way across and up
const mapRange = () => (isBody() ? BODY_MAP : MAP);
const mapAt = (fx, fy) => {
  const {fMin, fMax, kMin, kMax} = mapRange();
  return {feed: fMin + fy * (fMax - fMin), kill: kMin + fx * (kMax - kMin)};
};
const drawCard = () => {
  if (!card.isConnected) return; // the page gave up
  const bigMap = !isBody() && params.map;
  const {feed, kill} = hover ?? params;
  // while gliding to a preset, name the preset it's headed for
  const aim = hover ?? target ?? params;
  const key = nearestPreset(aim.feed, aim.kill);
  const [name, desc] = hover
    ? [
        presets[key]?.name ?? 'Map',
        'Tap to use this spot’s F and k everywhere.',
      ]
    : bigMap
      ? [
          'Every F and k at once',
          'F rises upward, k to the right. Tap a spot to use it everywhere.',
        ]
      : [
          presets[key]?.name ?? 'In between',
          presets[key]?.[params.view] ??
            'Not a named pattern. Drag around the map to find others.',
        ];
  $('name').textContent = name;
  $('desc').textContent = desc;
  viewButton.textContent = viewWords[params.view];
  // With drift, sample F and k across the screen, to plot and to give their range.
  const samples =
    !isBody() && flat && !hover && !params.map && params.drift > 0
      ? flat.samples()
      : [];
  const range = (key, value, digits) => {
    if (!samples.length) return value.toFixed(4);
    const values = samples.map((s) => s[key]);
    return `${Math.min(...values).toFixed(digits)}–${Math.max(...values).toFixed(digits)}`;
  };
  $('fVal').textContent = `F ${range('feed', feed, 3)}`;
  $('kVal').textContent = `k ${range('kill', kill, 3)}`;

  const dpr = Math.min(devicePixelRatio, 2);
  const c = mapCanvas.getContext('2d');
  const w = (mapCanvas.width = Math.round(mapCanvas.clientWidth * dpr));
  const h = (mapCanvas.height = Math.round(mapCanvas.clientHeight * dpr));
  const {fMin, fMax, kMin, kMax} = mapRange();
  const x = (k) => ((k - kMin) / (kMax - kMin)) * w;
  const y = (f) => (1 - (f - fMin) / (fMax - fMin)) * h;
  c.fillStyle = '#0b1a26';
  c.fillRect(0, 0, w, h);
  const image = mapImages[params.view];
  if (image.complete && image.naturalWidth) c.drawImage(image, 0, 0, w, h);
  const dot = (kill, feed, radius, color) => {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x(kill), y(feed), radius * dpr, 0, 2 * Math.PI);
    c.fill();
  };
  // the saddle-node line, k = √F/2 - F, as on the big map
  if (!isBody()) {
    c.setLineDash([3 * dpr, 3 * dpr]);
    c.strokeStyle = 'rgba(255,255,255,.6)';
    c.lineWidth = dpr;
    c.beginPath();
    for (let f = fMin; f <= fMax; f += 0.0005)
      c.lineTo(x(Math.sqrt(f) / 2 - f), y(f));
    c.stroke();
    c.setLineDash([]);
  }
  for (const p of Object.values(presets)) {
    dot(p.kill, p.feed, 3.8, 'rgba(0,0,0,.85)');
    dot(p.kill, p.feed, 2.2, '#fff');
  }
  for (const s of samples) dot(s.kill, s.feed, 1.3, 'rgba(255,207,90,.8)');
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
  if (!isBody() && params.map) setMap(false);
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
viewButton.addEventListener('click', () => setView(isBody() ? 'flat' : 'body'));

// ---- Touching the flat view ----

const spot = (e) => [e.clientX / innerWidth, 1 - e.clientY / innerHeight];
const pointers = new Map();
const flatPaint = (e, p) => {
  const now = spot(e);
  flat.paint(p.last, now, 12, p.erase);
  p.last = now;
};
for (const c of [flatCanvas, bodyCanvas])
  c.addEventListener('contextmenu', (e) => e.preventDefault());
flatCanvas.addEventListener('pointerdown', (e) => {
  flatCanvas.setPointerCapture(e.pointerId);
  const erase = params.flatTool === 'erase' || e.button === 2 || e.shiftKey;
  const p = {last: spot(e), x: e.clientX, y: e.clientY, erase};
  p.painting = !params.map;
  pointers.set(e.pointerId, p);
  if (p.painting) flatPaint(e, p);
  hideHint();
});
flatCanvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (params.map && !p?.painting) {
    hover = mapAt(...spot(e));
    drawCard();
  }
  if (!p) return;
  p.painting ||= Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10;
  if (p.painting) flatPaint(e, p);
});
// On the big map, a tap picks that spot's F and k.
flatCanvas.addEventListener('pointerup', (e) => {
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (!p || p.painting || !params.map) return;
  params.map = false;
  hover = null;
  pickFK(mapAt(...spot(e)), true);
});
flatCanvas.addEventListener('pointerleave', () => {
  if (!hover) return;
  hover = null;
  drawCard();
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
bodyCanvas.addEventListener('pointerdown', (e) => {
  if (!body) return;
  bodyCanvas.setPointerCapture(e.pointerId);
  const {clientX: x, clientY: y} = e;
  const carving = e.button === 2 || e.shiftKey || params.bodyTool === 'carve';
  const brushing = carving || params.bodyTool === 'paint';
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
bodyCanvas.addEventListener('pointermove', (e) => {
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
bodyCanvas.addEventListener('pointerup', lift);
bodyCanvas.addEventListener('pointercancel', lift);
bodyCanvas.addEventListener(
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
const only = {body: [], flat: []}; // controls that belong to one view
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
only.body.push(
  gui.add(params, 'growth', 0, 0.04, 0.001).name('Growth').listen(),
  gui.add(params, 'crowding', 0, 16, 0.5).name('Crowding').listen(),
);
// Gray-Scott by itself, without the drifting F and k and the stirring added on top
const plain = {
  get on() {
    return !params.drift && !params.stir;
  },
  set on(on) {
    Object.assign(params, on ? {drift: 0, stir: 0} : {drift: 0.5, stir: 0.4});
  },
};
only.flat.push(
  gui.add(plain, 'on').name('No drift or stirring').listen(),
  gui
    .add(params, 'map')
    .name('Map of every F, k')
    .listen()
    .onChange((on) => setMap(on)),
);
gui.add(params, 'speed', 0, 4, 0.1).name('Speed').listen();
gui
  .add(params, 'palette', Object.keys(palettes))
  .name('Colors')
  .listen()
  .onChange(writeHash);
only.body.push(
  gui
    .add(params, 'bodyTool', {Turn: 'turn', 'Paint B': 'paint', Carve: 'carve'})
    .name('Drag to'),
);
only.flat.push(
  gui
    .add(params, 'flatTool', {'Paint B': 'paint', Erase: 'erase'})
    .name('Drag to'),
);
const again = gui.add({restart}, 'restart');
gui.onChange(() => {
  drawCard();
  writeHash();
});
const showControls = () => {
  for (const view of ['body', 'flat'])
    for (const c of only[view]) c.show(view === params.view);
  again.name(isBody() ? 'Grow another' : 'Restart');
};
showControls();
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
    } else if (e.key === 'm' && !isBody()) setMap(!params.map);
    else return;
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
  if ((!isBody() && params.map) || !params.speed) return;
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
const goalColors = () => ({
  flat: palettes[params.palette].flat.map(hexToRgb),
  body: palettes[params.palette].body.map(hexToRgb),
});
const colors = goalColors();

let deadChecks = 0;
let warnedDead = false;
let nextCheck = 0;
const checkFlat = (now) => {
  // Twice a second, check whether B is gone everywhere, which would otherwise just be a blank
  // screen. If it stays gone, scatter fresh seeds, which also shows that nothing survives here.
  if (now < nextCheck) return;
  nextCheck = now + 500;
  if (params.drift > 0 && !target) drawCard();
  if (flat.most() > 0.002) {
    deadChecks = 0;
    return;
  }
  deadChecks++;
  if (deadChecks === 1)
    showHint('B died out at this F and k. Trying new seeds…');
  if (deadChecks >= 3 && !draggingMap) {
    flat.seed(true, newSeed());
    deadChecks = 0;
  }
};

let owed = 0;
let load = 1; // less than 1 when the GPU can't keep up, to run fewer steps
let pace = 16; // smoothed ms per frame
let lastSizing = 0;
const drawFlat = (dt, now) => {
  if (target) {
    const a = Math.min(1, dt / 250);
    params.feed += (target.feed - params.feed) * a;
    params.kill += (target.kill - params.kill) * a;
    if (
      Math.abs(target.feed - params.feed) < 1e-5 &&
      Math.abs(target.kill - params.kill) < 1e-5
    ) {
      Object.assign(params, target);
      target = null;
    }
    drawCard();
  }
  owed += (params.speed * load * FLAT_RATE * dt) / 1000;
  const steps = Math.floor(owed);
  owed -= steps;
  flat.frame(steps, colors.flat);
  if (params.speed) checkFlat(now);
};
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
  owed += (params.speed * load * BODY_RATE * dt) / 1000;
  const batches = Math.min(8, Math.floor(owed / BATCH));
  owed = Math.min(BATCH, owed - batches * BATCH);
  body.frame({
    batches,
    chemistry: growing,
    view: v,
    palette: colors.body,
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

  // Still falling behind when it's hardly growing: draw fewer pixels.
  if (
    pace > 24 &&
    load * params.speed < 0.5 &&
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
  pace += (dt - pace) * 0.05;
  load = Math.min(1, Math.max(0.1, load * (pace > 22 ? 0.98 : 1.01)));
  const goal = goalColors();
  for (const view of ['flat', 'body'])
    colors[view].forEach((color, i) =>
      color.forEach(
        (_, j) =>
          (color[j] += (goal[view][i][j] - color[j]) * Math.min(1, dt / 150)),
      ),
    );
  if (isBody() ? !body : !flat) return;
  tour(now);
  if (isBody()) drawBody(dt, now);
  else drawFlat(dt, now);
};

const opening = {
  body: coarse
    ? 'Drag to turn · tap to add B'
    : 'Drag to turn · click to add B · right-drag to carve',
  flat: coarse ? 'Drag to paint' : 'Drag to paint · right-drag to erase',
};
await setView(params.view);
if (!bodyBroken)
  showHint(
    !isBody() && params.map
      ? 'Tap a spot to use its F and k'
      : opening[params.view],
  );
requestAnimationFrame(loop);
