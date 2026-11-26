import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {drawBrain, neuronAt} from './brainView.js';
import {drawChart} from './chart.js';
import {
  Creature,
  DT,
  EPISODE_SECONDS,
  TERRAIN,
  UPRIGHT_BONUS,
  createWorld,
  makeTerrain,
} from './sim.js';

const $ = (selector) => document.querySelector(selector);
const isPhone = matchMedia('(pointer: coarse)').matches;
const ISLANDS = Math.max(
  2,
  Math.min(isPhone ? 4 : 8, (navigator.hardwareConcurrency || 4) - 2),
);
// The ground gets one level bumpier once the median island's champions have
// averaged this score when retested on new ground, over the last few
// generations. A generation's best score alone is partly luck: with 48 tries
// on one patch of ground, someone gets a good run.
const LEVEL_UP_SCORE = 5;
const LEVEL_UP_WINDOW = 5; // generations
const MIGRATION_INTERVAL = 30; // generations
const RATE_WINDOW = 10; // seconds, for the speed readout

const showError = (message) => {
  $('#error').textContent = message;
  $('#error').hidden = false;
};
addEventListener('error', (e) => showError(`Something broke: ${e.message}`));
addEventListener('unhandledrejection', (e) =>
  showError(`Something broke: ${e.reason?.message ?? e.reason}`),
);

try {
  await RAPIER.init();
} catch (error) {
  showError(
    `Couldn't load the physics engine (${error.message}). Check your connection and reload.`,
  );
  throw error;
}

// ---------- Evolution, in workers ----------

let islands = [];
let level = 0;
let levelUps = [];
let evaluationLog = [];
let startedAt = performance.now();
const elapsed = () => (performance.now() - startedAt) / 1000;

const startEvolution = () => {
  for (const island of islands) island.worker.terminate();
  level = 0;
  levelUps = [];
  evaluationLog = [];
  startedAt = performance.now();
  islands = Array.from({length: ISLANDS}, (_, i) => {
    const island = {
      index: i,
      color: new THREE.Color().setHSL(i / ISLANDS, 0.7, 0.55),
      generation: 0,
      champion: undefined, // {genome, fitness, generation} on the current ground
      recent: [], // champion scores on the current ground
      history: [], // {t, score} for the chart
      worker: new Worker('./worker.js', {type: 'module'}),
    };
    island.worker.onmessage = ({data}) => onGeneration(island, data);
    island.worker.onerror = (e) =>
      showError(
        `Island ${i + 1} stopped: ${e.message ?? 'worker failed to load'}`,
      );
    island.worker.postMessage({
      type: 'start',
      island: i,
      level,
      seed: (Math.random() * 2 ** 31) | 0,
    });
    return island;
  });
  startRace();
};

const onGeneration = (island, data) => {
  const t = elapsed();
  island.generation = data.generation;
  evaluationLog.push({t, simulated: data.simulated});
  if (data.level !== level) return;

  island.champion = {...data.best, generation: data.generation};
  island.history.push({t, score: data.best.fitness});
  if (island.history.length > 1500) {
    island.history = island.history.filter((_, k) => k % 2 === 0);
  }
  if (data.retest !== undefined) {
    island.recent = [...island.recent, data.retest].slice(-LEVEL_UP_WINDOW);
  }

  if (data.generation % MIGRATION_INTERVAL === 0) {
    islands[(island.index + 1) % ISLANDS].worker.postMessage({
      type: 'migrant',
      genome: data.best.genome,
    });
  }

  const averages = islands
    .map((s) =>
      s.recent.length < LEVEL_UP_WINDOW
        ? 0
        : s.recent.reduce((a, b) => a + b) / s.recent.length,
    )
    .sort((a, b) => a - b);
  if (averages[ISLANDS >> 1] >= LEVEL_UP_SCORE) {
    level++;
    levelUps.push({t, level});
    for (const s of islands) {
      s.recent = [];
      s.worker.postMessage({type: 'level', level});
    }
  }
};

// Simulated creature-seconds per real second, across all islands.
const speedup = () => {
  const now = elapsed();
  evaluationLog = evaluationLog.filter((e) => e.t > now - RATE_WINDOW);
  const simulated = evaluationLog.reduce((sum, e) => sum + e.simulated, 0);
  return simulated / Math.max(1, Math.min(RATE_WINDOW, now));
};

// ---------- Scene ----------

const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setPixelRatio(Math.min(devicePixelRatio, isPhone ? 2 : 3));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
$('#scene').append(renderer.domElement);

const scene = new THREE.Scene();
const HORIZON = new THREE.Color('#d6e7f2');
scene.fog = new THREE.Fog(HORIZON, 12, 40);

// A sky dome that fades from blue overhead to the fog color at the horizon,
// so distant ground melts into it. It moves with the camera.
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(150, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: {value: new THREE.Color('#7fb4dc')},
      horizon: {value: HORIZON},
    },
    vertexShader: `varying float height;
      void main() {
        height = normalize(position).y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `uniform vec3 top, horizon;
      varying float height;
      void main() {
        gl_FragColor = vec4(mix(horizon, top, pow(clamp(height, 0.0, 1.0), 0.6)), 1.0);
        #include <colorspace_fragment>
      }`,
  }),
);
scene.add(sky);

const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
let viewShift = 0; // pixels the view is moved down, see updateView
const frameCamera = () => {
  const aspect = innerWidth / innerHeight;
  camera.aspect = aspect;
  // Portrait screens get a wider view so the lanes still fit.
  camera.fov = aspect < 0.8 ? 62 : 45;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  viewShift = undefined; // re-center for the new size
};
frameCamera();
addEventListener('resize', frameCamera);
const portrait = innerWidth < innerHeight;
camera.position.set(
  portrait ? -2 : -1,
  portrait ? 3.2 : 2.2,
  portrait ? 8 : 6.5,
);

scene.add(new THREE.HemisphereLight('#e8f4ff', '#5d7a45', 1.4));
const sun = new THREE.DirectionalLight('#fff6e6', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(isPhone ? 1024 : 2048, isPhone ? 1024 : 2048);
Object.assign(sun.shadow.camera, {
  left: -6,
  right: 6,
  top: 6,
  bottom: -6,
  far: 30,
});
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

// A checkerboard of one-meter squares, so you can see how far they get.
const checker = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#a7c98a';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#93b977';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillRect(64, 64, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
})();

const terrainMesh = (terrain) => {
  const {x0, z0, cell} = TERRAIN;
  const {nx, nz, heights} = terrain;
  const positions = new Float32Array((nx + 1) * (nz + 1) * 3);
  const uvs = new Float32Array((nx + 1) * (nz + 1) * 2);
  // Crests lighter and hollows darker, so the bumps read at a glance.
  const colors = new Float32Array((nx + 1) * (nz + 1) * 3);
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      const k = i * (nz + 1) + j;
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      positions.set([x, heights[k], z], k * 3);
      uvs.set([x / 2, z / 2], k * 2);
      const shade = Math.min(1.2, Math.max(0.6, 1 + heights[k] * 3));
      colors.set([shade, shade, shade], k * 3);
    }
  }
  const indices = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const a = i * (nz + 1) + j;
      const b = a + nz + 1;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      map: checker,
      vertexColors: true,
      roughness: 0.95,
    }),
  );
  mesh.receiveShadow = true;
  return mesh;
};

// Flat ground all around the strip the creatures walk on, so the world
// doesn't end at the strip's edges.
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(400, 400),
  new THREE.MeshStandardMaterial({map: checker.clone(), roughness: 0.95}),
);
ground.material.map.repeat.set(200, 200);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.005;
ground.receiveShadow = true;
scene.add(ground);

const startLine = new THREE.Mesh(
  new THREE.BoxGeometry(0.04, 0.01, TERRAIN.z1 - TERRAIN.z0),
  new THREE.MeshBasicMaterial({color: 'white'}),
);
scene.add(startLine);

const creatureMeshes = (creature, color) => {
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.55,
    transparent: true,
  });
  const {torso, thighRadius, shinRadius} = creature.plan;
  const geometries = [
    new THREE.BoxGeometry(torso.hx * 2, torso.hy * 2, torso.hz * 2),
    ...creature.legs.flatMap((leg) => [
      new THREE.CapsuleGeometry(thighRadius, leg.thighLength, 6, 12),
      new THREE.CapsuleGeometry(shinRadius, leg.shinLength, 6, 12),
    ]),
  ];
  return geometries.map((geometry, body) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.userData.body = body;
    return mesh;
  });
};

// ---------- The live race ----------

// Each island's current champion walks in its own lane, in real time.
let race;
let raceSeed = 1;
let selected; // index of the island whose runner is being inspected

const startRace = () => {
  if (race) {
    race.world.free();
    scene.remove(race.group);
    race.group.traverse((o) => o.geometry?.dispose());
  }
  drag = undefined;
  const terrain = makeTerrain(level, raceSeed++);
  const world = createWorld(RAPIER, terrain);
  const group = new THREE.Group();
  group.add(terrainMesh(terrain));
  const entrants = islands.filter((s) => s.champion);
  const laneWidth = Math.min(0.9, 7 / Math.max(1, entrants.length));
  const runners = entrants.map((island, k) => {
    const z = (k - (entrants.length - 1) / 2) * laneWidth;
    const creature = new Creature(
      RAPIER,
      world,
      island.champion.genome,
      terrain,
      z,
    );
    creature.sense(); // so the brain view has something to show at once
    const runner = {island, creature, champion: island.champion, shoved: false};
    runner.meshes = creatureMeshes(creature, island.color);
    for (const mesh of runner.meshes) mesh.userData.runner = runner;
    group.add(...runner.meshes);
    return runner;
  });
  scene.add(group);
  race = {world, terrain, runners, group, time: 0, level};
  buildRows();
  updatePanels();
};

const stepRace = () => {
  if (drag?.moved) pull(drag);
  for (const r of race.runners) r.creature.act();
  race.world.step();
  race.time += DT;
  const allDown = race.runners.every((r) => r.creature.fallen);
  // Early on, restart while more islands finish their first generation.
  const newcomers =
    (race.time < 3 || !race.runners.length) &&
    islands.filter((s) => s.champion).length > race.runners.length;
  if (race.time > EPISODE_SECONDS || (allDown && race.time > 2) || newcomers) {
    startRace();
  }
};

// ---------- Grabbing and inspecting ----------

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let drag;
const grabLine = new THREE.Line(
  new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(),
  ]),
  new THREE.LineBasicMaterial({color: '#20303c'}),
);
grabLine.visible = false;
scene.add(grabLine);

const rayAt = (e) => {
  pointer.set(
    (e.clientX / innerWidth) * 2 - 1,
    -(e.clientY / innerHeight) * 2 + 1,
  );
  raycaster.setFromCamera(pointer, camera);
};

// Grabbing a creature takes over from the camera controls, so listen first.
renderer.domElement.addEventListener(
  'pointerdown',
  (e) => {
    if (!race) return;
    rayAt(e);
    const hit = raycaster.intersectObjects(
      race.runners.flatMap((r) => r.meshes),
    )[0];
    if (!hit) return;
    controls.enabled = false;
    const {runner, body} = hit.object.userData;
    const rigid = runner.creature.bodies[body];
    const q = new THREE.Quaternion().copy(rigid.rotation());
    const local = hit.point
      .clone()
      .sub(new THREE.Vector3().copy(rigid.translation()))
      .applyQuaternion(q.invert());
    drag = {
      runner,
      body: rigid,
      local,
      target: hit.point.clone(),
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(
        camera.getWorldDirection(new THREE.Vector3()),
        hit.point,
      ),
      x: e.clientX,
      y: e.clientY,
      moved: false,
    };
    renderer.domElement.setPointerCapture(e.pointerId);
  },
  {capture: true},
);

renderer.domElement.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.moved = true;
  rayAt(e);
  raycaster.ray.intersectPlane(drag.plane, drag.target);
});

const endDrag = () => {
  if (!drag) return;
  if (!drag.moved) select(drag.runner.island.index);
  else drag.runner.shoved = true;
  drag = undefined;
  grabLine.visible = false;
  controls.enabled = true;
};
renderer.domElement.addEventListener('pointerup', endDrag);
renderer.domElement.addEventListener('pointercancel', endDrag);

// A spring from the grabbed point to the pointer.
const pull = ({body, local, target}) => {
  const q = new THREE.Quaternion().copy(body.rotation());
  const point = local
    .clone()
    .applyQuaternion(q)
    .add(new THREE.Vector3().copy(body.translation()));
  const v = body.linvel();
  const force = target
    .clone()
    .sub(point)
    .multiplyScalar(400)
    .sub(new THREE.Vector3(v.x, v.y, v.z).multiplyScalar(25));
  force.clampLength(0, 500);
  body.applyImpulseAtPoint(force.multiplyScalar(DT), point, true);
  grabLine.geometry.setFromPoints([point, target]);
  grabLine.visible = true;
};

const select = (index) => {
  selected = selected === index ? undefined : index;
  $('#brain').hidden = selected === undefined;
  for (const r of race?.runners ?? []) {
    r.meshes[0].material.emissive.set(
      r.island.index === selected ? '#333' : '#000',
    );
  }
};
$('#brain .close').addEventListener('click', () => select(selected));

const brainCanvas = $('#brain canvas');
const showNeuron = (e) => {
  const rect = brainCanvas.getBoundingClientRect();
  const n = neuronAt(e.clientX - rect.left, e.clientY - rect.top);
  $('#neuron').textContent = n ? `${n.name}: ${n.value.toFixed(2)}` : '';
};
brainCanvas.addEventListener('pointermove', showNeuron);
brainCanvas.addEventListener('pointerdown', showNeuron);

// ---------- Camera ----------

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0.5, 0.4, 0);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 1;
controls.maxDistance = 25;

const focus = new THREE.Vector3(0.5, 0.4, 0);
const updateView = () => {
  let leader;
  for (const r of race.runners) {
    r.meshes[0].material.opacity = r.creature.fallen ? 0.35 : 1;
    r.creature.bodies.forEach((body, k) => {
      r.meshes[k].position.copy(body.translation());
      r.meshes[k].quaternion.copy(body.rotation());
    });
    if (!r.creature.fallen && (!leader || r.creature.x > leader.creature.x))
      leader = r;
  }
  const followed =
    race.runners.find((r) => r.island.index === selected) ?? leader;
  if (followed) {
    const p = followed.creature.torso.translation();
    focus.lerp(
      new THREE.Vector3(p.x, p.y * 0.6, followed === leader ? 0 : p.z),
      0.04,
    );
  }
  // Center the view in the gap between the panels, which matters on phones.
  const top = $('#hud').getBoundingClientRect().bottom;
  const bottom = $('#brain').hidden
    ? innerHeight
    : $('#brain').getBoundingClientRect().top;
  const shift =
    innerWidth < 600 ? Math.round(innerHeight / 2 - (top + bottom) / 2) : 0;
  if (shift !== viewShift) {
    viewShift = shift;
    if (shift)
      camera.setViewOffset(
        innerWidth,
        innerHeight,
        0,
        shift,
        innerWidth,
        innerHeight,
      );
    else camera.clearViewOffset();
  }
  const delta = focus.clone().sub(controls.target);
  controls.target.add(delta);
  camera.position.add(delta);
  controls.update();
  sky.position.copy(camera.position);
  sun.target.position.copy(focus);
  sun.position.copy(focus).add(new THREE.Vector3(3, 8, 4));
};

// ---------- Panels ----------

$('#restart').addEventListener('click', () => {
  select(undefined);
  startEvolution();
});

const rowsEl = $('#rows');
const buildRows = () => {
  rowsEl.replaceChildren(
    ...race.runners.map((r) => {
      const row = document.createElement('button');
      row.className = 'row';
      row.innerHTML = `<span class="dot"></span><span class="now"></span><span class="dim best"></span>`;
      row.querySelector('.dot').style.background = r.island.color.getStyle();
      row.addEventListener('click', () => select(r.island.index));
      r.row = row;
      return row;
    }),
  );
};

const updatePanels = () => {
  const t = elapsed();
  const generation = Math.round(
    islands.reduce((sum, s) => sum + s.generation, 0) / islands.length,
  );
  $('#stats').textContent =
    `Generation ${generation}  ·  bumpiness ${level}` +
    (evaluationLog.length ? `  ·  ${Math.round(speedup())}× real time` : '');
  for (const r of race.runners) {
    const {creature, champion} = r;
    const status = r.shoved ? ' shoved' : creature.fallen ? ' fell' : '';
    r.row.querySelector('.now').textContent =
      `${creature.distance().toFixed(1)} m${status}`;
    r.row.querySelector('.best').textContent =
      `gen ${champion.generation} scored ${champion.fitness.toFixed(1)}`;
    r.row.classList.toggle('selected', r.island.index === selected);
  }
  const waiting = islands.filter((s) => !s.champion).length;
  $('#waiting').textContent = waiting
    ? `Islands are trying out their first ${islands.length * 48} random brains…`
    : '';
  drawChart($('#chart'), islands, levelUps, t);

  const runner = race.runners.find((r) => r.island.index === selected);
  if (runner) {
    const {plan} = runner.creature;
    $('#brain .title').textContent =
      `Island ${runner.island.index + 1}'s champion, generation ${runner.champion.generation}`;
    $('#brain .facts').textContent =
      `walked ${runner.creature.distance().toFixed(1)} m · clock ${plan.clockHz.toFixed(1)} Hz · ` +
      `legs ${(plan.thigh[0] + plan.shin[0]).toFixed(2)} m front, ${(plan.thigh[1] + plan.shin[1]).toFixed(2)} m back`;
    $('#brain .dot').style.background = runner.island.color.getStyle();
  }
};
setInterval(updatePanels, 250);
$('#score-note').textContent =
  `score = meters walked in ${EPISODE_SECONDS} s + ${UPRIGHT_BONUS} per second upright`;

// ---------- Main loop ----------

startEvolution();
let last = performance.now();
let pending = 0;
renderer.setAnimationLoop((now) => {
  pending = Math.min(pending + (now - last) / 1000, 0.1);
  last = now;
  while (pending >= DT) {
    stepRace();
    pending -= DT;
  }
  updateView();
  renderer.render(scene, camera);
  const runner = race.runners.find((r) => r.island.index === selected);
  if (runner) drawBrain(brainCanvas, runner.creature);
});
