import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {drawBrain, neuronAt} from './brainView.js';
import {drawChart} from './chart.js';
import {check, decode, describe, encode, randomGenome} from './genome.js';
import {makeRandom} from './random.js';
import {
  Creature,
  DT,
  EPISODE_SECONDS,
  GUARD_LIMITS,
  TERRAIN,
  bodyProblem,
  createWorld,
  evaluate,
  makeTerrain,
} from './sim.js';

const $ = (selector) => document.querySelector(selector);
const isPhone = matchMedia('(pointer: coarse)').matches;
const ISLANDS = Math.max(
  2,
  Math.min(isPhone ? 4 : 8, (navigator.hardwareConcurrency || 4) - 2),
);
const RATE_WINDOW = 10; // seconds, for the speed readout
// Runners are drawn this far apart, a whole number of the ground's sideways
// periods, so each is drawn on exactly the ground it walks on.
const LANE = TERRAIN.period;

const showError = (message) => {
  $('#error').textContent = message;
  $('#error').hidden = false;
};
$('#error').addEventListener('click', () => ($('#error').hidden = true));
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

const terrain = makeTerrain();

// ---------- Evolution, in workers ----------

let islands = [];
let evaluationLog = [];
let loggingSince = performance.now();
let startedAt = performance.now();
const elapsed = () => (performance.now() - startedAt) / 1000;

// Progress is kept in this browser: each island's latest parents (all its
// next generation is bred from), its generation and its chart. Saved every
// so often and when the page is hidden, so a reload carries on.
const SAVE_KEY = 'creatures-progress';
// The exact score of one fixed random creature, plus the physics guard's
// limits. Any change to the physics, bodies or brains changes it, and saved
// progress from other physics is dropped: its creatures were bred for a world
// that no longer exists.
const physics = `${
  evaluate(
    RAPIER,
    terrain,
    randomGenome(makeRandom(1), (g) => !bodyProblem(RAPIER, g)),
  ).fitness
} ${GUARD_LIMITS}`;
const loadProgress = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
    return saved?.physics === physics && saved.islands?.length
      ? saved
      : undefined;
  } catch {
    return undefined;
  }
};
const saveProgress = () => {
  if (!islands.some((s) => s.parents)) return;
  try {
    localStorage.setItem(
      SAVE_KEY,
      JSON.stringify({
        physics,
        elapsed: elapsed(),
        islands: islands.map(({generation, history, parents}) => ({
          generation,
          history,
          parents,
        })),
      }),
    );
  } catch {
    // Storage full or blocked (a private window, say): carry on unsaved.
  }
};
setInterval(saveProgress, 15000);
addEventListener('pagehide', saveProgress);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveProgress();
});

const startEvolution = (saved) => {
  for (const island of islands) island.worker.terminate();
  evaluationLog = [];
  loggingSince = performance.now();
  startedAt = performance.now() - (saved?.elapsed ?? 0) * 1000;
  islands = Array.from({length: ISLANDS}, (_, i) => {
    const island = {
      key: i,
      name: `Island ${i + 1}`,
      color: new THREE.Color().setHSL(i / ISLANDS, 0.7, 0.55),
      generation: 0,
      champion: undefined, // {genome, fitness, generation}
      parents: undefined, // [{genome, fitness}], for saving
      history: [], // {t, score} for the chart
      worker: new Worker('./worker.js', {type: 'module'}),
    };
    // Pick up where a saved island left off, champion and all, so the race
    // has its runners at once.
    const before = saved?.islands[i];
    if (before?.parents?.length) {
      try {
        const [best] = before.parents;
        check(best.genome);
        island.champion = {
          genome: best.genome,
          fitness: best.fitness ?? -Infinity, // JSON keeps -Infinity as null
          generation: before.generation,
        };
        Object.assign(island, {
          generation: before.generation,
          parents: before.parents,
          history: before.history ?? [],
        });
      } catch {
        island.champion = undefined;
      }
    }
    island.worker.onmessage = ({data}) => onGeneration(island, data);
    island.worker.onerror = (e) =>
      showError(
        `Island ${i + 1} stopped: ${e.message ?? 'worker failed to load'}`,
      );
    island.worker.postMessage({
      type: 'start',
      island: i,
      seed: (Math.random() * 2 ** 31) | 0,
      parents: island.parents,
      generation: island.generation,
    });
    return island;
  });
  startRace();
};

const onGeneration = (island, data) => {
  const t = elapsed();
  island.generation = data.generation;
  island.parents = data.parents;
  evaluationLog.push({t, simulated: data.simulated});

  island.champion = {...data.best, generation: data.generation};
  if (Number.isFinite(data.best.fitness)) {
    island.history.push({t, score: data.best.fitness});
  }
  if (island.history.length > 1500) {
    island.history = island.history.filter((_, k) => k % 2 === 0);
  }
};

// Simulated creature-seconds per real second, across all islands.
const speedup = () => {
  const now = elapsed();
  evaluationLog = evaluationLog.filter((e) => e.t > now - RATE_WINDOW);
  const simulated = evaluationLog.reduce((sum, e) => sum + e.simulated, 0);
  const span = (performance.now() - loggingSince) / 1000;
  return simulated / Math.max(1, Math.min(RATE_WINDOW, span));
};

// ---------- The guest lane ----------

// A creature shared by link races in a lane of its own. Its score is measured
// here, so the replay matches it in this browser.
const guestColor = new THREE.Color('#59636e');
const makeGuest = (genome, name, note) => ({
  key: 'guest',
  name,
  note,
  color: guestColor,
  champion: {genome, fitness: evaluate(RAPIER, terrain, genome).fitness},
});

let shared;
const readLink = async () => {
  shared = undefined;
  const code = new URLSearchParams(location.hash.slice(1)).get('c');
  if (!code) return;
  try {
    shared = makeGuest(await decode(code), 'Shared creature', 'from a link');
  } catch (error) {
    showError(`That link doesn't hold a creature (${error.message}).`);
  }
};
await readLink();
addEventListener('hashchange', async () => {
  await readLink();
  if (shared) selected = 'guest';
  startRace();
});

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

const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 300);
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

scene.add(new THREE.HemisphereLight('#e8f4ff', '#5d7a45', 1.2));
const sun = new THREE.DirectionalLight('#fff3dd', 2.8);
sun.castShadow = true;
sun.shadow.mapSize.set(isPhone ? 1024 : 2048, isPhone ? 1024 : 2048);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);

// A checkerboard of one-meter squares, so you can see how far they get.
const checker = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#b4d196';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#a5c787';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillRect(64, 64, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
})();
const groundMaterial = new THREE.MeshStandardMaterial({
  map: checker,
  vertexColors: true,
  roughness: 0.95,
});

// The course the runners are drawn on: the scoring strip's ground, which
// repeats sideways, continued across every lane. Each runner is replayed in
// a world of its own and drawn some whole number of periods over, so the
// ground under it here is exactly the ground under it there. The outer edges
// fade to flat the same way the strip's do.
const HOLLOW = new THREE.Color('#7e9e62');
const CREST = new THREE.Color('#fbf3d0');
const courseMesh = (zLow, zHigh) => {
  const {x0, x1, cell} = TERRAIN;
  const nx = Math.round((x1 - x0) / cell);
  const nz = Math.round((zHigh - zLow) / cell);
  const positions = new Float32Array((nx + 1) * (nz + 1) * 3);
  const uvs = new Float32Array((nx + 1) * (nz + 1) * 2);
  // Hollows darker and greener, crests paler, so bumps read at a glance even
  // where the light is flat.
  const colors = new Float32Array((nx + 1) * (nz + 1) * 3);
  const color = new THREE.Color();
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      const k = i * (nz + 1) + j;
      const x = x0 + i * cell;
      const z = zLow + j * cell;
      const edge = Math.min(1, Math.max(0, Math.min(z - zLow, zHigh - z)));
      const h = terrain.at(x, z) * edge;
      positions.set([x, h, z], k * 3);
      uvs.set([x / 2, z / 2], k * 2);
      color.lerpColors(HOLLOW, CREST, THREE.MathUtils.clamp(0.5 + h * 2, 0, 1));
      colors.set([color.r, color.g, color.b], k * 3);
    }
  }
  const indices = new Uint32Array(nx * nz * 6);
  let n = 0;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const a = i * (nz + 1) + j;
      const b = a + nz + 1;
      // Split each cell along the same diagonal as the physics.
      indices.set([a, a + 1, b, b, a + 1, b + 1], n);
      n += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, groundMaterial);
  mesh.receiveShadow = true;
  return mesh;
};

// Flat ground all around the course.
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(600, 600),
  new THREE.MeshStandardMaterial({
    map: checker.clone(),
    color: '#c9dcb4',
    roughness: 0.95,
    // Drawn first and leaving no depth behind, so the course always covers
    // it. Where the course's bumps fade into the flat, the two surfaces
    // were millimeters apart and flickered as they fought over pixels.
    depthWrite: false,
  }),
);
ground.material.map.repeat.set(300, 300);
ground.rotation.x = -Math.PI / 2;
ground.renderOrder = -1;
ground.receiveShadow = true;
scene.add(ground);

const label = (text) => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.font = 'bold 40px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.fillText(text, 64, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({map: texture, depthWrite: false}),
  );
  sprite.scale.set(1.2, 0.6, 1);
  return sprite;
};

// A line across the course every 5 meters, draped over the bumps.
const lineMaterial = new THREE.MeshBasicMaterial({
  color: 'white',
  transparent: true,
  opacity: 0.6,
});
const distanceLine = (x, zLow, zHigh) => {
  const width = zHigh - zLow;
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(x ? 0.04 : 0.06, width, 1, Math.ceil(width / 0.1)),
    lineMaterial,
  );
  const position = line.geometry.attributes.position;
  line.rotation.x = -Math.PI / 2;
  for (let k = 0; k < position.count; k++) {
    const z = (zLow + zHigh) / 2 - position.getY(k);
    const edge = Math.min(1, Math.max(0, Math.min(z - zLow, zHigh - z)));
    position.setZ(k, terrain.at(x + position.getX(k), z) * edge + 0.012);
  }
  line.position.set(x, 0, 0);
  return line;
};

// Lane centers sit on whole periods, nearest lane first. Rebuilt only when
// the number of lanes changes.
let course;
const laneZ = (k, count) => (Math.floor((count - 1) / 2) - k) * LANE;
const buildCourse = (count) => {
  if (course?.count === count) return;
  if (course) {
    scene.remove(course.group);
    course.group.traverse((o) => o.geometry?.dispose());
  }
  // Each runner's own strip reaches this far to either side of it.
  const reach = TERRAIN.z1;
  const zHigh = laneZ(0, count) + reach;
  const zLow = laneZ(count - 1, count) - reach;
  const group = new THREE.Group();
  group.add(courseMesh(zLow, zHigh));
  const near = laneZ(0, count) + LANE / 2;
  const far = laneZ(count - 1, count) - LANE / 2;
  for (let x = 0; x < TERRAIN.x1 - 1; x += 5) {
    group.add(distanceLine(x, far - 1, near + 1));
  }
  // Distance signs beyond the far lane, where they don't hide anyone.
  for (let x = 5; x < TERRAIN.x1 - 1; x += 5) {
    const sign = label(`${x} m`);
    sign.position.set(x, 0.5 + terrain.at(x, far - 1.5), far - 1.5);
    group.add(sign);
  }
  scene.add(group);
  course = {count, group, near, far};
};

// One group per rigid body, holding a mesh for each of its parts, posed
// like the shapes in the physics. Parts are shaded a little lighter or
// darker by how far down the tree they are, so the body plan reads.
const geometryFor = (shape) => {
  switch (shape.kind) {
    case 'box':
      return new THREE.BoxGeometry(shape.hx * 2, shape.hy * 2, shape.hz * 2);
    case 'capsule':
      return new THREE.CapsuleGeometry(shape.radius, shape.half * 2, 6, 14);
    case 'cylinder':
      return new THREE.CylinderGeometry(
        shape.radius,
        shape.radius,
        shape.half * 2,
        18,
      );
    default:
      return new THREE.SphereGeometry(shape.radius, 20, 14);
  }
};
const creatureMeshes = (creature, color) => {
  const groups = creature.bodies.map(() => new THREE.Group());
  const meshes = creature.sensors.map(({part, body, offset}) => {
    const depth =
      part.name === 'body' ? 0 : part.name.replace(/[^0-9]/g, '').length;
    const mesh = new THREE.Mesh(
      geometryFor(part.shape),
      new THREE.MeshStandardMaterial({
        color: color.clone().offsetHSL(0, 0, 0.06 - 0.05 * (depth % 3)),
        roughness: 0.55,
      }),
    );
    mesh.position.copy(offset);
    mesh.quaternion.copy(part.rotation);
    mesh.castShadow = true;
    mesh.userData.body = body;
    groups[body].add(mesh);
    return mesh;
  });
  return {groups, meshes};
};

// ---------- The live race ----------

// Each island's current champion, and the guest, walks in its own lane in
// real time. Each runner has a world of its own, built just like the one it
// was scored in, so the race is an exact replay: unless someone shoves it, a
// runner ends the race with exactly the score it was picked for.
let race;
let selected; // key of the runner being inspected: an island's index or 'guest'
let guest;

const startRace = () => {
  if (race) {
    for (const r of race.runners) r.world.free();
    scene.remove(race.group);
    race.group.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
  }
  // A new race drops whatever was being dragged.
  drag = undefined;
  grabLine.visible = false;
  controls.enabled = true;
  guest = shared;
  const entrants = [
    ...islands.filter((s) => s.champion),
    ...(guest ? [guest] : []),
  ];
  buildCourse(Math.max(1, entrants.length));
  const group = new THREE.Group();
  const runners = entrants.map((entrant, k) => {
    const world = createWorld(RAPIER, terrain);
    const creature = new Creature(
      RAPIER,
      world,
      entrant.champion.genome,
      terrain,
    );
    creature.sense(); // so the brain view has something to show at once
    const runner = {
      entrant,
      world,
      creature,
      champion: entrant.champion,
      offset: new THREE.Vector3(0, 0, laneZ(k, entrants.length)),
      shoved: false,
    };
    Object.assign(runner, creatureMeshes(creature, entrant.color));
    for (const mesh of runner.meshes) mesh.userData.runner = runner;
    group.add(...runner.groups);
    return runner;
  });
  scene.add(group);
  race = {runners, group, time: 0};
  if (!runners.some((r) => r.entrant.key === selected)) selected = undefined;
  buildRows();
  select(selected, true);
  updatePanels();
};

const stepRace = () => {
  for (const r of race.runners) {
    if (drag?.moved && drag.runner === r) pull(drag);
    r.creature.act();
    r.world.step();
  }
  race.time += DT;
  // Early on, restart while more islands finish their first generation.
  const champions = islands.filter((s) => s.champion).length;
  const racing = race.runners.filter((r) => r.entrant !== guest).length;
  const newcomers = (race.time < 3 || !racing) && champions > racing;
  if (race.time > EPISODE_SECONDS || newcomers) startRace();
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
    if (!race || drag) return;
    rayAt(e);
    const hit = raycaster.intersectObjects(
      race.runners.flatMap((r) => r.meshes),
    )[0];
    if (!hit) return;
    controls.enabled = false;
    const {runner, body} = hit.object.userData;
    const rigid = runner.creature.bodies[body];
    const q = new THREE.Quaternion().copy(rigid.rotation());
    // The grabbed point on the body, in the body's own frame. Runners are
    // drawn moved over to their lanes, so take that back out first.
    const local = hit.point
      .clone()
      .sub(runner.offset)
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
      pointerId: e.pointerId,
      moved: false,
    };
    renderer.domElement.setPointerCapture(e.pointerId);
  },
  {capture: true},
);

renderer.domElement.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.moved = true;
  rayAt(e);
  raycaster.ray.intersectPlane(drag.plane, drag.target);
});

const endDrag = (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (!drag.moved) select(drag.runner.entrant.key);
  else drag.runner.shoved = true;
  drag = undefined;
  grabLine.visible = false;
  controls.enabled = true;
};
renderer.domElement.addEventListener('pointerup', endDrag);
renderer.domElement.addEventListener('pointercancel', endDrag);

// A spring from the grabbed point to the pointer.
const pull = ({body, local, target, runner}) => {
  const q = new THREE.Quaternion().copy(body.rotation());
  const point = local
    .clone()
    .applyQuaternion(q)
    .add(new THREE.Vector3().copy(body.translation()));
  const v = body.linvel();
  const force = target
    .clone()
    .sub(runner.offset)
    .sub(point)
    .multiplyScalar(400)
    .sub(new THREE.Vector3(v.x, v.y, v.z).multiplyScalar(25));
  force.clampLength(0, 500);
  body.applyImpulseAtPoint(force.multiplyScalar(DT), point, true);
  grabLine.geometry.setFromPoints([point.add(runner.offset), target]);
  grabLine.visible = true;
};

// Tapping a runner opens its brain; tapping it again closes it. `keep`
// re-applies the current choice after a new race starts.
const select = (key, keep) => {
  selected = keep || selected !== key ? key : undefined;
  $('#brain').hidden = selected === undefined;
  // The others fade, since runners stray into each other's lanes.
  for (const r of race?.runners ?? []) {
    const faded = selected !== undefined && r.entrant.key !== selected;
    for (const mesh of r.meshes) {
      Object.assign(mesh.material, {
        transparent: faded,
        opacity: faded ? 0.3 : 1,
        depthWrite: !faded,
      });
      mesh.castShadow = !faded;
    }
  }
  $('#share-status').textContent = '';
  updatePanels();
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

// A link that brings the selected creature back, bit for bit, in its own
// lane. The genome rides in the hash, so it never reaches a server.
$('#share').addEventListener('click', async () => {
  const runner = race.runners.find((r) => r.entrant.key === selected);
  if (!runner) return;
  const url = new URL(location.href);
  url.hash = `c=${await encode(runner.champion.genome)}`;
  const status = $('#share-status');
  try {
    if (isPhone && navigator.share) {
      await navigator.share({title: 'A creature that learned to walk', url});
      return;
    }
    await navigator.clipboard.writeText(url.href);
    status.textContent = 'Link copied.';
  } catch (error) {
    if (error.name === 'AbortError') return; // closed the share sheet
    history.replaceState(null, '', url);
    status.textContent = "Couldn't copy, so the link is in the address bar.";
  }
});

// ---------- Camera ----------

// Like a race on TV: the camera keeps the leading pack in view from the side,
// pulling back as they spread out, or stays close on the one you picked. You
// can still orbit and zoom; your zoom is kept as a factor on top.
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 0.8;
controls.maxDistance = 80;
controls.target.set(1, 0.3, 0);
camera.position.set(-2, 5, 10);
let zoom = 1; // the viewer's own zoom, relative to the automatic framing
let framedDistance;
const focus = new THREE.Vector3(1, 0.3, 0);
const tmp = new THREE.Vector3();

const updateView = () => {
  for (const r of race.runners) {
    r.creature.bodies.forEach((body, k) => {
      r.groups[k].position.copy(body.translation()).add(r.offset);
      r.groups[k].quaternion.copy(body.rotation());
    });
  }
  // What to frame: the chosen runner, or the islands' pack from its leader
  // back to 8m behind it (stragglers further back drop out of shot), across
  // all lanes. The guest is left out, since it may soon walk out of sight.
  const pack = race.runners.filter((r) => r.entrant !== guest);
  const xs = (pack.length ? pack : race.runners).map(
    (r) => r.creature.center().x,
  );
  const front = Math.max(...xs);
  const followed = race.runners.find((r) => r.entrant.key === selected);
  let x0, x1, z0, z1, y;
  if (followed) {
    const p = tmp.copy(followed.creature.center());
    p.add(followed.offset);
    [x0, x1, z0, z1, y] = [
      p.x - 1.5,
      p.x + 1.5,
      p.z - 1.5,
      p.z + 1.5,
      p.y * 0.5,
    ];
  } else {
    const near = xs.filter((x) => x > front - 8);
    x0 = Math.min(...near, 0) - 0.5;
    x1 = Math.max(...near, 1) + 0.5;
    if (x0 < x1 - 8.5) x0 = x1 - 8.5;
    z0 = course.far;
    z1 = course.near;
    y = 0.3;
  }
  focus.lerp(tmp.set((x0 + x1) / 2, y, (z0 + z1) / 2), 0.05);
  // Far enough back that the stretch of course fits across the screen and
  // the lanes fit from nearest to farthest.
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const elevation = Math.asin(
    THREE.MathUtils.clamp(
      (camera.position.y - controls.target.y) /
        camera.position.distanceTo(controls.target),
      0.1,
      1,
    ),
  );
  const fitX = (x1 - x0) / 2 / (tanV * camera.aspect);
  const fitZ = (((z1 - z0) / 2) * Math.sin(elevation)) / tanV + (z1 - z0) / 2;
  const wanted = Math.max(followed ? 4 : 5, fitX, fitZ) * 1.05;
  framedDistance =
    framedDistance === undefined
      ? wanted
      : framedDistance + (wanted - framedDistance) * 0.03;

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

  // Move with the focus, keeping the viewer's angle, then set the distance.
  const offset = camera.position.clone().sub(controls.target);
  const current = offset.length();
  if (updateView.last) zoom *= current / updateView.last;
  zoom = THREE.MathUtils.clamp(zoom, 0.15, 4);
  const distance = THREE.MathUtils.clamp(framedDistance * zoom, 0.8, 80);
  controls.target.copy(focus);
  camera.position.copy(focus).add(offset.setLength(distance));
  controls.update();
  updateView.last = camera.position.distanceTo(controls.target);

  sky.position.copy(camera.position);
  scene.fog.near = distance * 1.2;
  scene.fog.far = distance * 4 + 20;
  // The sun comes in low from the side, so its shadows show the bumps, and
  // its shadow box covers what's in view.
  const reach = Math.min(30, distance * 0.9 + 2);
  Object.assign(sun.shadow.camera, {
    left: -reach,
    right: reach,
    top: reach,
    bottom: -reach,
    near: 0.5,
    far: reach * 4 + 20,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.target.position.copy(focus);
  sun.position.copy(focus).add(tmp.set(-6, 9, 7).setLength(reach * 2 + 8));
};

// ---------- Panels ----------

$('#restart').addEventListener('click', () => {
  selected = undefined;
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // nothing saved to clear
  }
  startEvolution();
});

const rowsEl = $('#rows');
const buildRows = () => {
  rowsEl.replaceChildren(
    ...race.runners.map((r) => {
      const row = document.createElement('button');
      row.className = 'row';
      row.innerHTML = `<span class="dot"></span><span class="now"></span><span class="dim best"></span>`;
      row.querySelector('.dot').style.background = r.entrant.color.getStyle();
      row.addEventListener('click', () => select(r.entrant.key));
      r.row = row;
      return row;
    }),
  );
};

const updatePanels = () => {
  if (!race) return;
  const t = elapsed();
  const generation = Math.round(
    islands.reduce((sum, s) => sum + s.generation, 0) / islands.length,
  );
  $('#stats').textContent =
    `Generation ${generation}` +
    (evaluationLog.length ? `  ·  ${Math.round(speedup())}× real time` : '');
  for (const r of race.runners) {
    const {champion, entrant} = r;
    const {broken} = r.creature;
    const now = r.creature.distance().toFixed(1);
    // Only a shared creature can have scored nothing, and it says why. A
    // shove adds energy, which can set off the physics guard.
    r.row.querySelector('.now').textContent = !Number.isFinite(champion.fitness)
      ? `${now} m, scores nothing${broken && !r.shoved ? `: ${broken}` : ''}`
      : `${now} / ${champion.fitness.toFixed(1)} m` +
        (r.shoved ? ' shoved' : broken ? ' broke' : '');
    r.row.querySelector('.best').textContent =
      `${entrant === guest ? `${entrant.name}: ` : ''}${describe(champion.genome)}`;
    r.row.classList.toggle('selected', entrant.key === selected);
  }
  const waiting = islands.filter((s) => !s.champion).length;
  $('#waiting').textContent = waiting
    ? `Islands are trying out their first ${islands.length * 48} random creatures…`
    : '';
  drawChart($('#chart'), islands, t);

  const runner = race.runners.find((r) => r.entrant.key === selected);
  if (runner) {
    const {entrant, champion, creature} = runner;
    const {clockHz, mass} = creature;
    $('#brain .title').textContent =
      entrant === guest
        ? `${entrant.name}, ${entrant.note}`
        : `${entrant.name}'s champion, generation ${champion.generation}`;
    $('#brain .facts').textContent =
      `${describe(champion.genome)} · ${mass.toFixed(1)} kg · ` +
      `clock ${clockHz.toFixed(1)} Hz · moved ${creature.distance().toFixed(1)} m`;
    $('#brain .dot').style.background = entrant.color.getStyle();
  }
};
setInterval(updatePanels, 250);
$('#score-note').textContent =
  `Score = how far its center of mass moves forward in ${EPISODE_SECONDS} s, however it gets there. ` +
  `Each race replays its runners exactly, on the very ground they were scored on, ` +
  `so “3.1 / 9.4 m” is 3.1 m so far of the 9.4 m it will finish with, unless someone shoves it. ` +
  `A creature that does something no real body could, like a joint coming apart, scores nothing.`;
$('#about').open = innerWidth >= 600;

// ---------- Main loop ----------

if (shared) selected = 'guest';
startEvolution(loadProgress());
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
  const runner = race.runners.find((r) => r.entrant.key === selected);
  if (runner) drawBrain(brainCanvas, runner.creature);
});
