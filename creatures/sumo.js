// Sumo: six stables of creatures, each bred in its own worker by fighting the
// others, while their current champions meet in the ring. Every third match is
// "then and now", a champion against the creature its stable started from.

import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {veterans} from './champions.js';
import {decode, describe} from './genome.js';
import {RULES, distances, startMatch, stepMatch} from './match.js';
import {makeRandom} from './random.js';
import {DT, makeTerrain, physicsFingerprint} from './sim.js';
import {makeFounders} from './sumoEvolve.js';

const $ = (selector) => document.querySelector(selector);
const [clock, big, small] = ['#clock', '#banner .big', '#banner .small'].map($);
const sides = [...document.querySelectorAll('.side')];

const settings = {
  speed: 1,
  radius: RULES.radius,
  next: () => nextMatch(),
  startOver: () => startOver(),
};
const INTRO = 1.5; // seconds they face off before the match
const OUTRO = 4; // seconds from the decision to the next match
const SLOW = 0.3; // speed of the first moments after a ring-out
const SLOW_SECONDS = 2;

const showError = (message) => {
  $('#error').textContent = message;
  $('#error').hidden = false;
};
addEventListener('error', (e) => showError(`Something broke: ${e.message}`));
addEventListener('unhandledrejection', (e) =>
  showError(`Something broke: ${e.reason?.message ?? e.reason}`),
);

await RAPIER.init();

// ---------- Stables ----------

const LOOKS = [
  ['Tadpole', '#338ced'],
  ['Snowman', '#e76624'],
  ['Scaffold', '#00a888'],
  ['Newt', '#d28e05'],
  ['Boulder', '#e24d8b'],
  ['Thistle', '#8b6fe0'],
];
const SMOOTHING = 0.1; // of each generation's exam, for the chart
const CHART_POINTS = 400; // after which every other one is dropped

const founders = makeFounders(
  RAPIER,
  await Promise.all(veterans.map((v) => decode(v.genome))),
  makeRandom(1),
);
const newStable = (key) => ({
  key,
  name: LOOKS[key][0],
  color: LOOKS[key][1],
  generation: 0,
  genome: founders[key], // its current champion
  parents: undefined, // what its next generation is bred from
  ancestors: [], // {genome, generation}, further and further apart
  strength: undefined, // smoothed share of wins against the founders
  history: [], // {generation, strength}
  wins: 0,
  losses: 0,
});
let stables = founders.map((_, key) => newStable(key));

// Progress is kept in this browser. Creatures bred under other physics or
// rules are dropped, since a gait only works in the simulation it grew up in.
const physics = `${physicsFingerprint(RAPIER, makeTerrain())} ${JSON.stringify(RULES)}`;
const db = new Promise((resolve, reject) => {
  const request = indexedDB.open('creatures-sumo', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('saves');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const store = async (mode, use) => {
  const tx = (await db).transaction('saves', mode);
  const request = use(tx.objectStore('saves'));
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  return request.result;
};
const save = async () => {
  if (!stables.some((s) => s.parents)) return;
  // Everything but the worker, which can't be stored.
  const list = stables.map((s) => ({...s, worker: undefined}));
  try {
    await store('readwrite', (s) => s.put({physics, stables: list}, 'sumo'));
  } catch (error) {
    showError(`Progress can't be saved: ${error?.message ?? error}`);
  }
};
setInterval(save, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) save();
});

const onGeneration = (stable, {generation, genome, parents, exam}) => {
  Object.assign(stable, {generation, genome, parents});
  stable.strength ??= exam;
  stable.strength += (exam - stable.strength) * SMOOTHING;
  stable.history.push({generation, strength: stable.strength});
  if (stable.history.length > CHART_POINTS) {
    stable.history = stable.history.filter((_, k) => k % 2 === 0);
  }
  // Keep generations 10, 20, 40, 80 and so on.
  const last = stable.ancestors.at(-1)?.generation ?? 5;
  if (generation >= last * 2) stable.ancestors.push({generation, genome});
  for (const {worker} of stables) {
    worker.postMessage({stable: stable.key, genome});
  }
  showStable(stable);
};

const launch = () => {
  const champions = stables.map((s) => s.genome);
  const past = stables.flatMap((s) => s.ancestors.map((a) => a.genome));
  for (const stable of stables) {
    stable.worker = new Worker('./sumoWorker.js', {type: 'module'});
    stable.worker.onmessage = ({data}) => onGeneration(stable, data);
    stable.worker.onerror = (e) =>
      showError(`${stable.name} stopped: ${e.message ?? 'failed to load'}`);
    stable.worker.postMessage({
      stable: stable.key,
      seed: (Math.random() * 2 ** 31) | 0,
      founders,
      champions,
      past,
      parents: stable.parents,
      generation: stable.parents ? stable.generation + 1 : 0,
    });
  }
};

const startOver = async () => {
  if (!confirm('Send all six stables back to generation 0?')) return;
  for (const {worker} of stables) worker.terminate();
  stables = founders.map((_, key) => newStable(key));
  await store('readwrite', (s) => s.delete('sumo'));
  stables.forEach(showStable);
  launch();
  bouts = 0;
  nextMatch();
};

// One row each: its name, a small chart of its wins against the founders from
// 0 to 100% with a line at half, where they all start, and the latest number.
const rows = LOOKS.map(([name, color]) => {
  const row = $('#row').content.firstElementChild.cloneNode(true);
  row.style.setProperty('--color', color);
  row.querySelector('.who').textContent = name;
  $('#stables tbody').append(row);
  return row;
});
const showStable = ({key, generation, strength, history, genome}) => {
  const row = rows[key];
  row.title = `Generation ${generation}: ${describe(genome)}`;
  row.querySelector('.gen').textContent = generation;
  row.querySelector('.share').textContent =
    strength === undefined ? '–' : `${Math.round(strength * 100)}%`;
  const span = Math.max(10, history.at(-1)?.generation ?? 0);
  row
    .querySelector('polyline')
    .setAttribute(
      'points',
      history
        .map((p) => `${(p.generation / span) * 100},${29 - p.strength * 28}`)
        .join(' '),
    );
};

// ---------- Scene ----------

const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#14110f');
scene.fog = new THREE.Fog('#14110f');
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 60);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.enablePan = false;
controls.maxPolarAngle = 1.45;
controls.minDistance = 2;
controls.maxDistance = 14;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.5;
controls.target.set(0, 0.2, 0);

const resize = () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  // Far enough back that the whole ring fits a narrow screen too.
  camera.position.setLength(4.7 * Math.max(1, 1.25 / camera.aspect));
};
camera.position.set(0, 2.9, 5);
resize();
addEventListener('resize', resize);

scene.add(new THREE.HemisphereLight('#cfd8ff', '#3a2a1c', 0.7));
const lamp = new THREE.SpotLight('#ffe9c4', 160, 0, 0.5, 0.6);
lamp.position.set(1.5, 7, 1);
lamp.castShadow = true;
lamp.shadow.mapSize.set(2048, 2048);
lamp.shadow.normalBias = 0.02;
scene.add(lamp, lamp.target);

// A flat patch of ground, lying down.
const flat = (geometry, color, y) => {
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({color, roughness: 1}),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.receiveShadow = true;
  return mesh;
};
scene.add(flat(new THREE.CircleGeometry(30, 48), '#4a372a', -0.01));
// The clay, and the straw edge that closes in on it. Both a unit wide.
const clay = flat(new THREE.CircleGeometry(1, 96), '#c79a63', 0);
const edge = flat(new THREE.RingGeometry(0.99, 1.05, 96), '#f3dfae', 0.004);
scene.add(clay, edge);

const geometryFor = (shape) => {
  switch (shape.kind) {
    case 'box':
      return new THREE.BoxGeometry(shape.hx * 2, shape.hy * 2, shape.hz * 2);
    case 'capsule':
      return new THREE.CapsuleGeometry(shape.radius, shape.half * 2, 8, 20);
    case 'cylinder':
      return new THREE.CylinderGeometry(
        shape.radius,
        shape.radius,
        shape.half * 2,
        28,
      );
    default:
      return new THREE.SphereGeometry(shape.radius, 32, 20);
  }
};

// One group per rigid body, holding a mesh for each of its parts.
const draw = (creature, color) => {
  const material = new THREE.MeshStandardMaterial({color, roughness: 0.5});
  const groups = creature.bodies.map(() => new THREE.Group());
  for (const {part, body, offset} of creature.sensors) {
    const mesh = new THREE.Mesh(geometryFor(part.shape), material);
    mesh.position.copy(offset);
    mesh.quaternion.copy(part.rotation);
    mesh.castShadow = mesh.receiveShadow = true;
    groups[body].add(mesh);
  }
  return groups;
};

// The spot under a creature's center of mass, which is what has to stay in
// the ring. Drawn over everything, since the creature usually covers it.
const marker = (color) => {
  const mesh = flat(new THREE.RingGeometry(0.05, 0.08, 32), color, 0);
  mesh.material = new THREE.MeshBasicMaterial({color, depthTest: false});
  mesh.renderOrder = 1;
  return mesh;
};

// ---------- Matches ----------

let match;
let pair; // the two wrestlers: {stable, genome, generation, color}
let stage; // everything drawn for this match
let bouts = 0;
let intro; // seconds of facing off left
let since; // seconds since it was decided
let owed; // simulated seconds not yet stepped

const pose = (creature) =>
  creature.bodies.map((b) => ({
    p: new THREE.Vector3().copy(b.translation()),
    q: new THREE.Quaternion().copy(b.rotation()),
  }));
const snapshot = () => ({
  poses: match.creatures.map(pose),
  centers: match.creatures.map((c) => new THREE.Vector3().copy(c.center())),
});
let before;
let after;

const showBoard = () =>
  sides.forEach((side, k) => {
    const {stable, color, generation} = pair[k];
    const facts = [
      `Gen ${generation}`,
      `${Math.round(match.creatures[k].mass)} kg`,
    ];
    if (!thenAndNow()) facts.push(`${stable.wins}–${stable.losses}`);
    side.style.setProperty('--color', color);
    side.querySelector('.name').textContent = stable.name;
    side.querySelector('.facts').textContent = facts.join(' · ');
  });

const say = (headline, detail = '', color = '') => {
  big.textContent = headline;
  big.style.color = color;
  small.textContent = detail;
};

const thenAndNow = () => pair[0].stable === pair[1].stable;
const enter = (
  stable,
  {genome, generation} = stable,
  color = stable.color,
) => ({
  stable,
  genome,
  generation,
  color,
});
// Champions go round in pairs, everyone meeting everyone; every third match
// is a champion against its stable's founder, once there's been time to change.
const PAIRS = LOOKS.flatMap((_, a) => LOOKS.slice(0, a).map((_, b) => [b, a]));
const draftPair = () => {
  bouts++;
  if (bouts % 3 === 0) {
    const oldest = [...stables].sort((a, b) => b.generation - a.generation);
    const stable = oldest[(bouts / 3 - 1) % oldest.length];
    if (stable.generation >= 5) {
      const founder = {genome: founders[stable.key], generation: 0};
      return [enter(stable), enter(stable, founder, '#a39a8f')];
    }
  }
  // 7 and 15 share no factor, so this visits every pair, well mixed.
  return PAIRS[(bouts * 7) % PAIRS.length].map((k) => enter(stables[k]));
};

const nextMatch = () => {
  if (match) {
    match.world.free();
    scene.remove(stage);
    stage.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
  }
  pair = draftPair();
  const {radius} = settings;
  const start = (radius * RULES.start) / RULES.radius;
  match = startMatch(
    RAPIER,
    pair.map((w) => w.genome),
    Math.random() * Math.PI * 2,
    {...RULES, radius, start},
  );
  clay.scale.setScalar(radius * 1.05);
  stage = new THREE.Group();
  stage.userData = {
    groups: match.creatures.map((c, k) => draw(c, pair[k].color)),
    markers: pair.map((w) => marker(w.color)),
  };
  stage.add(...stage.userData.groups.flat(), ...stage.userData.markers);
  scene.add(stage);
  before = after = snapshot();
  intro = INTRO;
  since = 0;
  owed = 0;
  showBoard();
  if (thenAndNow()) {
    say(
      `${pair[0].stable.name}, then and now`,
      `generation ${pair[0].generation} against the one it started from`,
    );
  } else say(`${pair[0].stable.name} vs ${pair[1].stable.name}`);
};

const finish = ({winner, how}) => {
  if (winner === undefined) {
    say('No contest', how.replace('no contest: ', ''));
    return;
  }
  const {stable, generation, color} = pair[winner];
  if (thenAndNow()) {
    say(`Generation ${generation} wins`, how, color);
    return;
  }
  stable.wins++;
  pair[1 - winner].stable.losses++;
  showBoard();
  say(`${stable.name} wins`, how, color);
};

const advance = (seconds) => {
  if (intro > 0) {
    intro -= seconds;
    if (intro <= 0) say('');
    return;
  }
  if (match.result) {
    since += seconds;
    if (since > OUTRO) {
      nextMatch();
      return;
    }
  }
  const slow = match.result && since < SLOW_SECONDS;
  owed += seconds * settings.speed * (slow ? SLOW : 1);
  while (owed >= DT) {
    owed -= DT;
    before = after;
    const undecided = !match.result;
    stepMatch(match);
    after = snapshot();
    if (undecided && match.result) {
      finish(match.result);
      break; // the rest of this frame's time belongs to slow motion
    }
  }
  owed = Math.min(owed, DT);
};

const focus = new THREE.Vector3();
const render = () => {
  // Between two physics steps, so slow motion stays smooth.
  const t = owed / DT;
  const {groups, markers} = stage.userData;
  groups.forEach((bodies, k) => {
    bodies.forEach((group, i) => {
      const a = before.poses[k][i];
      const b = after.poses[k][i];
      group.position.lerpVectors(a.p, b.p, t);
      group.quaternion.slerpQuaternions(a.q, b.q, t);
    });
    markers[k].position
      .lerpVectors(before.centers[k], after.centers[k], t)
      .setY(0.01);
  });
  edge.scale.setScalar(Math.max(0.01, match.radius));
  // Drift a little toward the action, but keep the ring in view.
  focus
    .addVectors(after.centers[0], after.centers[1])
    .multiplyScalar(0.2)
    .setY(0.2);
  controls.target.lerp(focus, 0.03);
  controls.update();
  // The dark starts just past the ring, however far back the camera is.
  scene.fog.near = controls.getDistance() + 2;
  scene.fog.far = scene.fog.near + 9;

  clock.textContent = Math.ceil(Math.max(0, match.rules.seconds - match.time));
  const [a, b] = distances(match);
  sides[0].style.opacity = a <= b ? 1 : 0.6;
  sides[1].style.opacity = b <= a ? 1 : 0.6;
  renderer.render(scene, camera);
};

const gui = new GUI({title: 'Match'});
gui.add(settings, 'speed', 0.1, 4).name('Speed');
gui.add(settings, 'radius', 1.2, 3, 0.1).name('Ring radius (next match)');
gui.add(settings, 'next').name('Next match');
gui.add(settings, 'startOver').name('Start evolution over');
if (innerWidth < 700) gui.close();

try {
  const saved = await store('readonly', (s) => s.get('sumo'));
  if (saved?.physics === physics) stables = saved.stables;
} catch (error) {
  showError(`Progress can't be saved: ${error?.message ?? error}`);
}
stables.forEach(showStable);
launch();

nextMatch();
let last = performance.now();
renderer.setAnimationLoop((now) => {
  advance(Math.min(0.05, Math.max(0, now - last) / 1000));
  last = now;
  render();
});
