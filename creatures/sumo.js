// Prototype: the three veterans of the chase, sumo wrestling. Nothing evolves
// here. They were only ever bred to chase a ball, and each one senses its
// opponent where the ball would be, so they charge each other.

import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {veterans} from './champions.js';
import {decode} from './genome.js';
import {RULES, distances, startMatch, stepMatch} from './match.js';
import {DT, makeTerrain} from './sim.js';

const $ = (selector) => document.querySelector(selector);
const [clock, big, small] = ['#clock', '#banner .big', '#banner .small'].map($);
const sides = [...document.querySelectorAll('.side')];

const settings = {
  speed: 1,
  radius: RULES.radius,
  seconds: RULES.seconds,
  next: () => nextMatch(),
};
const INTRO = 1.5; // seconds they face off before the match
const OUTRO = 4; // seconds from the decision to the next match
const SLOW = 0.3; // speed of the first moments after a ring-out
const SLOW_SECONDS = 2;

await RAPIER.init();
const terrain = makeTerrain();
const looks = [
  {name: 'Tadpole', color: '#5ec8e5'},
  {name: 'Snowman', color: '#f4a63a'},
  {name: 'Scaffold', color: '#e2607f'},
];
const wrestlers = await Promise.all(
  veterans.map(async ({genome}, k) => ({
    ...looks[k],
    genome: await decode(genome),
    wins: 0,
    losses: 0,
  })),
);
const PAIRS = [
  [0, 1],
  [1, 2],
  [2, 0],
];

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
// The ring and its straw edge, a unit wide and scaled to the rules' radius.
const ring = new THREE.Group();
ring.add(
  flat(new THREE.CircleGeometry(1, 96), '#c79a63', 0),
  flat(new THREE.RingGeometry(0.99, 1.05, 96), '#f3dfae', 0.004),
);
scene.add(ring);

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
let pair; // the two wrestlers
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
    const {name, color, wins, losses} = pair[k];
    side.style.setProperty('--color', color);
    side.querySelector('.name').textContent = name;
    side.querySelector('.facts').textContent =
      `${wins}–${losses} · ${Math.round(match.creatures[k].mass)} kg`;
  });

const say = (headline, detail = '', color = '') => {
  big.textContent = headline;
  big.style.color = color;
  small.textContent = detail;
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
  pair = PAIRS[bouts++ % PAIRS.length].map((k) => wrestlers[k]);
  const {radius, seconds} = settings;
  const start = (radius * RULES.start) / RULES.radius;
  match = startMatch(
    RAPIER,
    terrain,
    pair.map((w) => w.genome),
    Math.random() * Math.PI * 2,
    {radius, seconds, start},
  );
  ring.scale.set(radius, 1, radius);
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
  say(`${pair[0].name} vs ${pair[1].name}`);
};

const finish = ({winner, how}) => {
  if (winner === undefined) {
    say('No contest', how.replace('no contest: ', ''));
    return;
  }
  pair[winner].wins++;
  pair[1 - winner].losses++;
  showBoard();
  say(`${pair[winner].name} wins`, how, pair[winner].color);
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
  const slow = match.result?.how === 'ring out' && since < SLOW_SECONDS;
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
gui.add(settings, 'seconds', 10, 60, 5).name('Time limit (next match)');
gui.add(settings, 'next').name('Next match');
if (innerWidth < 700) gui.close();

nextMatch();
let last = performance.now();
renderer.setAnimationLoop((now) => {
  advance(Math.min(0.05, Math.max(0, now - last) / 1000));
  last = now;
  render();
});
