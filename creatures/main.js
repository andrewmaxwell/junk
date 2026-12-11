import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {drawBrain, neuronAt} from './brainView.js';
import {drawChart} from './chart.js';
import * as trained from './champions.js';
import {check, decode, describe, encode} from './genome.js';
import {
  Creature,
  DT,
  TARGET_SPEED,
  TERRAIN,
  TRIALS,
  Target,
  createWorld,
  makeTerrain,
  physicsFingerprint,
  standingStill,
} from './sim.js';

const $ = (selector) => document.querySelector(selector);
const isPhone = matchMedia('(pointer: coarse)').matches;
const ISLANDS = Math.max(
  2,
  Math.min(isPhone ? 4 : 8, (navigator.hardwareConcurrency || 4) - 2),
);
const RATE_WINDOW = 10; // seconds, for the speed readout
const RACE_SECONDS = 30; // twice as long as the tries they're scored on
const START_RING = 3; // m from the ball, as in their tries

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
// What a creature that never moves would score, about 6.6 m: the bar to beat.
const STILL = standingStill();

// ---------- Evolution, in workers ----------

let islands = [];
let evaluationLog = [];
let loggingSince = performance.now();
let startedAt = performance.now();
const elapsed = () => (performance.now() - startedAt) / 1000;

// Progress is kept in this browser: each island's latest parents (all its
// next generation is bred from), its generation, chart and ancestors. Saved
// every so often and when the page is hidden, so a reload carries on. It's
// kept in IndexedDB: at about 30 KB a genome, 8 islands passed 2.9 MB by
// generation 50, and localStorage (5 MB, shared by every page on the site)
// would soon have refused it.
const OLD_SAVE_KEY = 'creatures-progress'; // in localStorage, before
try {
  localStorage.removeItem(OLD_SAVE_KEY);
} catch {
  // storage blocked
}
const db = new Promise((resolve, reject) => {
  const request = indexedDB.open('creatures', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('saves');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const store = async (mode, use) => {
  const tx = (await db).transaction('saves', mode);
  const result = use(tx.objectStore('saves'));
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  return result.result;
};
let saveProblem = ''; // shown on the page while saving fails

// Saved progress from other physics is dropped: its creatures were bred for
// a world that no longer exists.
const physics = physicsFingerprint(RAPIER, terrain);
const loadProgress = async () => {
  try {
    const saved = await store('readonly', (s) => s.get('progress'));
    return saved?.physics === physics && saved.islands?.length
      ? saved
      : undefined;
  } catch (error) {
    saveProblem = `Progress can't be saved in this browser (${error?.message ?? error}).`;
    return undefined;
  }
};
const saveProgress = async () => {
  if (!islands.some((s) => s.parents)) return;
  const progress = {
    physics,
    elapsed: elapsed(),
    islands: islands.map(
      ({
        generation,
        history,
        parents,
        smooth,
        record,
        recordAt,
        species,
        ancestors,
      }) => ({
        generation,
        history,
        parents,
        smooth,
        record,
        recordAt,
        species,
        ancestors,
      }),
    ),
  };
  try {
    await store('readwrite', (s) => s.put(progress, 'progress'));
    saveProblem = '';
  } catch (error) {
    saveProblem = `Couldn't save progress (${error?.message ?? error}); a reload would start over.`;
  }
};
setInterval(saveProgress, 15000);
addEventListener('pagehide', saveProgress);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveProgress();
});

// An island whose smoothed score hasn't improved in STALE generations dies
// out, unless it's the best island, and something new takes its place: half
// the time a fresh random species, otherwise colonists from a better island,
// each with a new or reshaped part, which then go their own way. Without
// this, an island was stuck for good with the body it started from.
const STALE = 150; // generations
const BETTER = 0.05; // m closer, to count as an improvement
const SMOOTHING = 0.05; // of each generation's best, for the smoothed score
let news = {text: '', t: -Infinity};

const launch = (island, {parents, generation = 0, colonists = false} = {}) => {
  island.worker?.terminate();
  island.worker = new Worker('./worker.js', {type: 'module'});
  island.worker.onmessage = ({data}) => onGeneration(island, data);
  island.worker.onerror = (e) =>
    showError(
      `${island.name} stopped: ${e.message ?? 'worker failed to load'}`,
    );
  island.worker.postMessage({
    type: 'start',
    island: island.key,
    seed: (Math.random() * 2 ** 31) | 0,
    parents,
    generation,
    colonists,
  });
};

const startEvolution = (saved) => {
  for (const island of islands) island.worker.terminate();
  evaluationLog = [];
  loggingSince = performance.now();
  startedAt = performance.now() - (saved?.elapsed ?? 0) * 1000;
  news = {text: '', t: -Infinity};
  islands = Array.from({length: ISLANDS}, (_, i) => {
    const island = {
      key: i,
      name: `Island ${i + 1}`,
      color: new THREE.Color().setHSL(i / ISLANDS, 0.7, 0.55),
      generation: 0,
      champion: undefined, // {genome, fitness, generation}
      parents: undefined, // [{genome, fitness}], for saving
      history: [], // {t, score} for the chart, score null for a new species
      smooth: undefined, // smoothed best score
      record: -Infinity, // best smoothed score this species has reached
      recordAt: 0, // generation it got there
      species: 1, // how many species have lived here
      ancestors: [], // [{genome, fitness, generation}], see keepAncestor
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
        const {generation, parents, history, smooth, record, recordAt} = before;
        Object.assign(island, {
          generation,
          parents,
          history: history ?? [],
          smooth: smooth ?? undefined,
          record: record ?? -Infinity,
          recordAt: recordAt ?? generation,
          species: before.species ?? 1,
          ancestors: (before.ancestors ?? []).filter((a) => {
            try {
              check(a.genome);
              return true;
            } catch {
              return false;
            }
          }),
        });
      } catch {
        island.champion = undefined;
      }
    }
    launch(island, {parents: island.parents, generation: island.generation});
    return island;
  });
  startRace();
};

// A new species for an island: fresh random creatures, or colonists from a
// better island.
const replace = (island) => {
  const better = islands.filter(
    (s) => s !== island && s.parents && s.smooth > island.smooth,
  );
  const source =
    better.length && Math.random() < 0.5
      ? better[Math.floor(Math.random() * better.length)]
      : undefined;
  const age = island.generation;
  Object.assign(island, {
    generation: 0,
    champion: undefined,
    parents: undefined,
    smooth: undefined,
    record: -Infinity,
    recordAt: 0,
    species: island.species + 1,
    ancestors: [],
  });
  if (lineage === island.key) lineage = undefined;
  island.history.push({t: elapsed(), score: null});
  launch(island, {
    parents: source && structuredClone(source.parents),
    colonists: Boolean(source),
  });
  news = {
    t: elapsed(),
    text:
      `${island.name}'s species died out after ${age} generations` +
      (source
        ? `; colonists from ${source.name} moved in.`
        : '; a new random species took its place.'),
  };
};

// Each island keeps its champion from generations 0, 10, 25, 50, 100, 200,
// 400 and so on, doubling, so its current champion can race its own
// ancestors and you can see what it learned. A new species starts over.
const nextMilestone = (generation) => {
  if (generation === undefined) return 0;
  if (generation < 10) return 10;
  if (generation < 25) return 25;
  let m = 50;
  while (m <= generation) m *= 2;
  return m;
};
const keepAncestor = (island, best, generation) => {
  const last = island.ancestors.at(-1)?.generation;
  if (generation >= nextMilestone(last) && Number.isFinite(best.fitness)) {
    island.ancestors.push({
      genome: best.genome,
      fitness: best.fitness,
      generation,
    });
  }
};

const onGeneration = (island, data) => {
  const t = elapsed();
  island.generation = data.generation;
  island.parents = data.parents;
  evaluationLog.push({t, simulated: data.simulated});

  island.champion = {...data.best, generation: data.generation};
  keepAncestor(island, data.best, data.generation);
  const best = data.best.fitness;
  if (Number.isFinite(best)) {
    island.smooth =
      island.smooth === undefined
        ? best
        : island.smooth + (best - island.smooth) * SMOOTHING;
    island.history.push({t, score: island.smooth});
    if (island.smooth > island.record + BETTER) {
      island.record = island.smooth;
      island.recordAt = data.generation;
    }
  }
  if (island.history.length > 1500) {
    island.history = island.history.filter(
      (p, k) => k % 2 === 0 || p.score === null,
    );
  }
  const leader = Math.max(...islands.map((s) => s.smooth ?? -Infinity));
  if (
    data.generation - island.recordAt > STALE &&
    island.smooth < leader &&
    islands.length > 1
  ) {
    replace(island);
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

// A creature shared by link joins the chase too.
const guestColor = new THREE.Color('#59636e');
const makeGuest = (genome, name, note) => ({
  key: 'guest',
  name,
  note,
  color: guestColor,
  champion: {genome},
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
  if (shared) {
    selected = 'guest';
    lineage = undefined;
  }
  startRace();
});

// ---------- Veterans ----------

// Champions evolved for hours headless (champions.js), racing from the first
// second, so there's something that really chases while the islands start
// from scratch, and a bar for the islands to reach. Left out if they were
// trained under physics other than this page's: their gaits would fail.
const veteranColors = ['#f4efe2', '#d9cdb4', '#b8a98c'];
const veterans =
  trained.physics === physics
    ? await Promise.all(
        trained.veterans.map(async (v, k) => ({
          key: `veteran${k}`,
          name: `Veteran ${k + 1}`,
          veteran: true,
          note: `evolved for ${v.generations.toLocaleString()} generations (${v.hours} h on one core)`,
          color: new THREE.Color(veteranColors[k % veteranColors.length]),
          champion: {
            genome: await decode(v.genome),
            fitness: v.fitness,
            generation: v.generations - 1,
          },
        })),
      )
    : [];
// Their average distance from the ball on paths none of them trained on.
const veteranBar = veterans.length
  ? -veterans.reduce((sum, v) => sum + v.champion.fitness, 0) / veterans.length
  : undefined;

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
let viewShift = '0,0'; // pixels the view is moved, see updateView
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

// The field the runners are drawn on, exactly the ground they walk on.
const HOLLOW = new THREE.Color('#7e9e62');
const CREST = new THREE.Color('#fbf3d0');
const fieldMesh = () => {
  const {x0, z0, cell} = TERRAIN;
  const {nx, nz, heights} = terrain;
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
      const z = z0 + j * cell;
      const h = heights[k];
      positions.set([x, h, z], k * 3);
      uvs.set([x / 2, z / 2], k * 2);
      color.lerpColors(HOLLOW, CREST, THREE.MathUtils.clamp(0.5 + h * 3, 0, 1));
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
scene.add(fieldMesh());

// Flat ground all around the field.
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(600, 600),
  new THREE.MeshStandardMaterial({
    map: checker.clone(),
    color: '#c9dcb4',
    roughness: 0.95,
    // Drawn first and leaving no depth behind, so the field always covers
    // it. Where the field's bumps fade into the flat, the two surfaces were
    // millimeters apart and flickered as they fought over pixels.
    depthWrite: false,
  }),
);
ground.material.map.repeat.set(300, 300);
ground.rotation.x = -Math.PI / 2;
ground.renderOrder = -1;
ground.receiveShadow = true;
scene.add(ground);

// The ball they chase: a glowing orb with a soft halo, floating a little
// above the ground, and a shadow-like spot under it so you can tell where it
// is over the bumps.
const BALL_HEIGHT = 0.45;
const ball = new THREE.Group();
ball.add(
  new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 24, 16),
    new THREE.MeshStandardMaterial({
      color: '#ffb02e',
      emissive: '#ff8a00',
      emissiveIntensity: 0.9,
    }),
  ),
);
const halo = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,200,90,0.9)');
  g.addColorStop(0.4, 'rgba(255,170,60,0.35)');
  g.addColorStop(1, 'rgba(255,160,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
})();
const glow = new THREE.Sprite(
  new THREE.SpriteMaterial({
    map: halo,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }),
);
glow.scale.setScalar(1.1);
ball.add(glow);
// Bigger than the ball, so it's easy to grab.
const ballHandle = new THREE.Mesh(
  new THREE.SphereGeometry(0.6, 12, 8),
  new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
  }),
);
ball.add(ballHandle);
const spot = new THREE.Mesh(
  new THREE.CircleGeometry(0.35, 24),
  new THREE.MeshBasicMaterial({
    color: '#ffb347',
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  }),
);
spot.rotation.x = -Math.PI / 2;
scene.add(ball, spot);
const placeBall = ({x, z}) => {
  const y = terrain.at(x, z);
  ball.position.set(x, y + BALL_HEIGHT, z);
  spot.position.set(x, y + 0.02, z);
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

// ---------- The live chase ----------

// Each island's current champion, and the guest, chase the same ball across
// the field in real time, starting in a ring around it as far away as in
// their tries. Each runner has a world of its own, so they never bump into
// each other. The ball wanders a path none of them has seen before, and you
// can drag it to lead them around.
let race;
let selected; // key of the runner being inspected: an island's index or 'guest'
let guest;
// An island whose champion is racing its own ancestors instead of the other
// islands, or undefined for the usual chase.
let lineage;

// The island's champion and its kept ancestors, oldest palest.
const lineageEntrants = (island) => {
  const {champion} = island;
  const older = island.ancestors.filter(
    (a) => a.generation < champion.generation,
  );
  const pale = new THREE.Color('#e4e8ea');
  return [
    ...older.map((a, k) => ({
      key: `${island.key}@${a.generation}`,
      name: `${island.name}, generation ${a.generation}`,
      ancestor: true,
      color: island.color.clone().lerp(pale, 0.8 * (1 - k / older.length)),
      champion: a,
    })),
    island,
  ];
};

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
  const lineageIsland = islands.find((s) => s.key === lineage && s.champion);
  if (!lineageIsland) lineage = undefined;
  const entrants = lineageIsland
    ? lineageEntrants(lineageIsland)
    : [
        ...islands.filter((s) => s.champion),
        ...veterans,
        ...(guest ? [guest] : []),
      ];
  const target = new Target((Math.random() * 2 ** 31) | 0);
  target.x = target.z = 0;
  placeBall(target);
  const group = new THREE.Group();
  const turn = Math.random() * Math.PI * 2;
  const runners = entrants.map((entrant, k) => {
    const angle = turn + (k / entrants.length) * Math.PI * 2;
    const at = {
      x: Math.cos(angle) * START_RING,
      z: Math.sin(angle) * START_RING,
    };
    const world = createWorld(RAPIER, terrain);
    const creature = new Creature(
      RAPIER,
      world,
      entrant.champion.genome,
      terrain,
      {at, target, facing: angle + Math.PI},
    );
    // As in its tries, it comes to rest before the chase, and then its
    // center of mass goes to its place on the ring (the middle of the field
    // is flat), so falling toward the ball doesn't start it closer.
    creature.settle();
    const c = creature.center();
    for (const b of creature.bodies) {
      const p = b.translation();
      b.setTranslation(
        {x: p.x - c.x + at.x, y: p.y, z: p.z - c.z + at.z},
        true,
      );
    }
    creature.sense(); // so the brain view has something to show at once
    const runner = {
      entrant,
      world,
      creature,
      champion: entrant.champion,
      shoved: false,
    };
    Object.assign(runner, creatureMeshes(creature, entrant.color));
    for (const mesh of runner.meshes) mesh.userData.runner = runner;
    group.add(...runner.groups);
    return runner;
  });
  scene.add(group);
  race = {runners, group, target, time: 0, lineage};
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
  if (drag?.ball) {
    race.target.x = drag.target.x;
    race.target.z = drag.target.z;
  } else {
    race.target.step();
  }
  race.time += DT;
  // Early on, restart while more islands finish their first generation.
  const champions = islands.filter((s) => s.champion).length;
  const racing = race.runners.filter(
    (r) => r.entrant !== guest && !r.entrant.veteran,
  ).length;
  const newcomers =
    race.lineage === undefined &&
    (race.time < 3 || !racing) &&
    champions > racing;
  if (race.time > RACE_SECONDS || newcomers) startRace();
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
    // The ball first: it slides along the ground under the pointer.
    if (raycaster.intersectObject(ballHandle).length) {
      controls.enabled = false;
      drag = {
        ball: true,
        target: new THREE.Vector3(race.target.x, 0, race.target.z),
        plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -BALL_HEIGHT),
        x: e.clientX,
        y: e.clientY,
        pointerId: e.pointerId,
        moved: false,
      };
      renderer.domElement.setPointerCapture(e.pointerId);
      return;
    }
    const hit = raycaster.intersectObjects(
      race.runners.flatMap((r) => r.meshes),
    )[0];
    if (!hit) return;
    controls.enabled = false;
    const {runner, body} = hit.object.userData;
    const rigid = runner.creature.bodies[body];
    const q = new THREE.Quaternion().copy(rigid.rotation());
    // The grabbed point on the body, in the body's own frame.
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
  if (drag.ball) {
    // Keep it on the field, where the creatures can follow.
    const r = Math.hypot(drag.target.x, drag.target.z);
    const most = TERRAIN.x1 - 6;
    if (r > most) drag.target.multiplyScalar(most / r);
  }
});

const endDrag = (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (drag.ball) {
    // carries on wandering from where it was left
  } else if (!drag.moved) select(drag.runner.entrant.key);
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

// Tapping a runner opens its brain; tapping it again closes it. `keep`
// re-applies the current choice after a new race starts.
const select = (key, keep) => {
  selected = keep || selected !== key ? key : undefined;
  $('#brain').hidden = selected === undefined;
  // The others fade, since runners crowd around the ball.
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

// Race the selected island's champion against its own ancestors, or go back
// to the usual chase.
$('#ancestors').addEventListener('click', () => {
  lineage = selected;
  selected = undefined;
  startRace();
});
$('#all-islands').addEventListener('click', () => {
  lineage = undefined;
  startRace();
});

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

// Like a chase on TV: the camera keeps the ball and the pack around it in
// view, pulling back as they spread out, or stays close on the one you
// picked. You can still orbit and zoom; your zoom is kept as a factor on top.
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 0.8;
controls.maxDistance = 80;
controls.target.set(0, 0.3, 0);
camera.position.set(-4, 7, 9);
let zoom = 1; // the viewer's own zoom, relative to the automatic framing
let framedDistance;
const focus = new THREE.Vector3(0, 0.3, 0);
const tmp = new THREE.Vector3();
const PACK = 8; // m from the ball; runners farther behind drop out of shot

const updateView = () => {
  for (const r of race.runners) {
    r.creature.bodies.forEach((body, k) => {
      r.groups[k].position.copy(body.translation());
      r.groups[k].quaternion.copy(body.rotation());
    });
  }
  const {target} = race;
  placeBall(target);
  // What to frame: the chosen runner, or the ball and everyone near it.
  const followed = race.runners.find((r) => r.entrant.key === selected);
  // Early on everyone falls far behind, so the closest always stays in shot.
  const centers = race.runners
    .map((r) => r.creature.center())
    .map((c) => ({...c, away: Math.hypot(c.x - target.x, c.z - target.z)}))
    .sort((a, b) => a.away - b.away);
  const points = followed
    ? [followed.creature.center()]
    : [
        {x: target.x, y: 0.3, z: target.z},
        ...centers.filter((c, k) => k === 0 || c.away < PACK),
      ];
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    z0 = Math.min(z0, p.z);
    z1 = Math.max(z1, p.z);
  }
  const y = followed ? points[0].y * 0.5 : 0.3;
  focus.lerp(tmp.set((x0 + x1) / 2, y, (z0 + z1) / 2), 0.05);
  // The part of the screen the panels leave open: below the panel on
  // phones, beside it on wider screens, and clear of the brain panel.
  const hud = $('#hud').getBoundingClientRect();
  const brain = $('#brain').hidden
    ? undefined
    : $('#brain').getBoundingClientRect();
  const narrow = innerWidth < 600;
  const open = {
    left: narrow ? 0 : hud.right,
    right: narrow || !brain ? innerWidth : brain.left,
    top: narrow ? hud.bottom : 0,
    bottom: narrow && brain ? brain.top : innerHeight,
  };
  const openW = Math.max(open.right - open.left, innerWidth * 0.3);
  const openH = Math.max(open.bottom - open.top, innerHeight * 0.3);
  // Center the view in that gap.
  const shift = [
    Math.round(innerWidth / 2 - (open.left + open.right) / 2),
    Math.round(innerHeight / 2 - (open.top + open.bottom) / 2),
  ].join();
  if (shift !== viewShift) {
    viewShift = shift;
    const [sx, sy] = shift.split(',').map(Number);
    if (sx || sy)
      camera.setViewOffset(
        innerWidth,
        innerHeight,
        sx,
        sy,
        innerWidth,
        innerHeight,
      );
    else camera.clearViewOffset();
  }
  // Far enough back that a circle around them all fits in the gap, whichever
  // way the viewer has turned the camera.
  const radius = Math.hypot(x1 - x0, z1 - z0) / 2 + 1;
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const half = Math.min(
    Math.atan((tanV * openH) / innerHeight),
    Math.atan((tanV * camera.aspect * openW) / innerWidth),
  );
  const wanted = Math.max(followed ? 4 : 6, radius / Math.sin(half));
  framedDistance =
    framedDistance === undefined
      ? wanted
      : framedDistance + (wanted - framedDistance) * 0.03;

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
  lineage = undefined;
  store('readwrite', (s) => s.delete('progress')).catch(() => {});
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
  const lineageIsland = islands.find((s) => s.key === race.lineage);
  $('#lineage-bar').hidden = !lineageIsland;
  if (lineageIsland) {
    $('#lineage-bar .text').textContent =
      `${lineageIsland.name}'s champion racing its ancestors`;
  }
  for (const r of race.runners) {
    const {champion, entrant} = r;
    const {broken} = r.creature;
    // A shove adds energy, which can set off the physics guard.
    const status = r.shoved ? ', shoved' : broken ? ', broke' : '';
    const generation = lineageIsland ? `gen ${champion.generation} · ` : '';
    r.row.querySelector('.now').textContent =
      `${generation}${r.creature.away().toFixed(1)} m${status}`;
    r.row.querySelector('.best').textContent =
      entrant === guest
        ? `${entrant.name}: ${describe(champion.genome)}`
        : entrant.veteran
          ? `veteran · ${describe(champion.genome)} · avg ${(-champion.fitness).toFixed(1)} m`
          : `${describe(champion.genome)} · avg ${(-champion.fitness).toFixed(1)} m`;
    r.row.classList.toggle('selected', entrant.key === selected);
  }
  const waiting = islands.filter((s) => !s.champion).length;
  $('#waiting').textContent =
    saveProblem ||
    (t - news.t < 60
      ? news.text
      : waiting === islands.length
        ? `Islands are trying out their first ${islands.length * 48} random creatures…`
        : '');
  drawChart($('#chart'), islands, t, STILL, veteranBar);

  const runner = race.runners.find((r) => r.entrant.key === selected);
  if (runner) {
    const {entrant, champion, creature} = runner;
    const {clockHz, mass} = creature;
    $('#brain .title').textContent =
      entrant === guest || entrant.veteran
        ? `${entrant.name}, ${entrant.note}`
        : entrant.ancestor
          ? entrant.name
          : `${entrant.name}'s champion, from generation ${champion.generation}`;
    $('#ancestors').hidden =
      race.lineage !== undefined ||
      !entrant.ancestors?.some((a) => a.generation < champion.generation);
    $('#brain .facts').textContent =
      `${describe(champion.genome)} · ${mass.toFixed(1)} kg · ` +
      `clock ${clockHz.toFixed(1)} Hz · ${creature.away().toFixed(1)} m from the ball`;
    $('#brain .dot').style.background = entrant.color.getStyle();
  }
};
setInterval(updatePanels, 250);
$('#score-note').textContent =
  `A row shows how far its runner is from the ball now, then its body and the average it kept in training: ` +
  `${TRIALS} tries of 15 s on new paths, the ball walking at ${TARGET_SPEED} m/s. ` +
  `On the chart, closer is higher; above the dashed line they beat a creature that never moves (${STILL.toFixed(1)} m), ` +
  `and a break is a species dying out. Breaking the physics scores nothing.`;
$('#about').open = innerWidth >= 600;

// ---------- Main loop ----------

if (shared) selected = 'guest';
startEvolution(await loadProgress());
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
