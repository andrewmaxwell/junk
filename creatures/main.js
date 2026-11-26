import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.21.0/dist/rapier.mjs';
import {
  Creature,
  DT,
  EPISODE_SECONDS,
  GENOME_LENGTH,
  TERRAIN,
  createWorld,
  makeTerrain,
} from './sim.js';
import {clear, load, save} from './storage.js';

const ISLANDS = Math.max(
  2,
  Math.min(8, (navigator.hardwareConcurrency || 4) - 2),
);
// The ground gets one level bumpier once the median island's champion
// scores this much in an episode on the current ground.
const LEVEL_UP_FITNESS = 6;
const MIGRATION_INTERVAL = 30; // generations
const SAVE_INTERVAL = 15_000; // ms

await RAPIER.init();

// ---------- Evolution, in workers ----------

const saved = await load();
const resume = saved?.genomeLength === GENOME_LENGTH ? saved : undefined;
let level = resume?.level ?? 0;
let evaluations = 0;
const startedAt = performance.now();

const islands = Array.from({length: ISLANDS}, (_, i) => {
  const island = {
    color: new THREE.Color().setHSL(i / ISLANDS, 0.75, 0.55),
    generation: 0,
    champion: undefined, // {genome, fitness} at the current level
    levelBest: undefined,
    population: undefined,
    worker: new Worker('./worker.js', {type: 'module'}),
  };
  island.worker.onmessage = ({data}) => onGeneration(i, data);
  island.worker.postMessage({
    type: 'start',
    island: i,
    level,
    seed: (Math.random() * 2 ** 31) | 0,
    saved: resume?.islands[i % resume.islands.length],
  });
  return island;
});

const onGeneration = (i, data) => {
  const island = islands[i];
  island.generation = data.generation;
  island.population = data.population;
  evaluations += data.evaluations;
  if (data.level !== level) return;
  island.champion = data.best;
  island.levelBest = data.best.fitness;

  if (data.generation % MIGRATION_INTERVAL === 0) {
    islands[(i + 1) % ISLANDS].worker.postMessage({
      type: 'migrant',
      genome: data.best.genome,
    });
  }

  const bests = islands.map((s) => s.levelBest ?? 0).sort((a, b) => a - b);
  if (bests[ISLANDS >> 1] >= LEVEL_UP_FITNESS) {
    level++;
    for (const s of islands) {
      s.levelBest = undefined;
      s.worker.postMessage({type: 'level', level});
    }
  }
};

let saving = setInterval(() => {
  if (islands.some((s) => !s.population)) return;
  save({
    genomeLength: GENOME_LENGTH,
    level,
    islands: islands.map((s) => ({
      generation: s.generation,
      population: s.population,
    })),
  });
}, SAVE_INTERVAL);

addEventListener('keydown', async (e) => {
  if (e.key !== 'r' && e.key !== 'R') return;
  clearInterval(saving);
  saving = undefined;
  await clear();
  location.reload();
});

// ---------- Scene ----------

const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const sky = new THREE.Color('#cfe3f0');
scene.background = sky;
scene.fog = new THREE.Fog(sky, 12, 40);

const camera = new THREE.PerspectiveCamera(
  45,
  innerWidth / innerHeight,
  0.05,
  200,
);
camera.position.set(-1, 2.2, 6.5);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0.5, 0.4, 0);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;

scene.add(new THREE.HemisphereLight('#e8f4ff', '#5d7a45', 1.4));
const sun = new THREE.DirectionalLight('#fff6e6', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, {
  left: -6,
  right: 6,
  top: 6,
  bottom: -6,
  far: 30,
});
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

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
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      const k = i * (nz + 1) + j;
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      positions.set([x, heights[k], z], k * 3);
      uvs.set([x / 2, z / 2], k * 2);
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
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({map: checker, roughness: 0.95}),
  );
  mesh.receiveShadow = true;
  return mesh;
};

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
  return geometries.map((geometry) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    return mesh;
  });
};

// ---------- The live race ----------

// Each island's current champion walks in its own lane, in real time.
let race;
let raceSeed = 1;

const startRace = () => {
  if (race) {
    race.world.free();
    scene.remove(race.group);
    race.group.traverse((o) => o.geometry?.dispose());
  }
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
    const meshes = creatureMeshes(creature, island.color);
    group.add(...meshes);
    return {island, creature, meshes};
  });
  scene.add(group);
  race = {world, terrain, runners, group, time: 0, level};
};

const stepRace = () => {
  for (const r of race.runners) r.creature.act();
  race.world.step();
  race.time += DT;
  const done =
    race.time > EPISODE_SECONDS ||
    (race.runners.every((r) => r.creature.fallen) && race.time > 2);
  if (done || (!race.runners.length && islands.some((s) => s.champion))) {
    startRace();
  }
};

const focus = new THREE.Vector3(0.5, 0.4, 0);
const updateView = () => {
  let leader;
  for (const r of race.runners) {
    if (r.creature.fallen) {
      r.meshes[0].material.opacity = 0.35;
      continue;
    }
    if (!leader || r.creature.x > leader.creature.x) leader = r;
  }
  for (const r of race.runners) {
    r.creature.bodies.forEach((body, k) => {
      r.meshes[k].position.copy(body.translation());
      r.meshes[k].quaternion.copy(body.rotation());
    });
  }
  if (leader) {
    const p = leader.creature.torso.translation();
    focus.lerp(new THREE.Vector3(p.x, p.y * 0.6, 0), 0.04);
  }
  const delta = focus.clone().sub(controls.target);
  controls.target.add(delta);
  camera.position.add(delta);
  controls.update();
  sun.target.position.copy(focus);
  sun.position.copy(focus).add(new THREE.Vector3(3, 8, 4));
};

// ---------- Heads-up display ----------

const hud = document.querySelector('#hud');
const updateHud = () => {
  const seconds = (performance.now() - startedAt) / 1000;
  const lines = [
    `<b>Creatures</b>  <span class="dim">evolving on ${ISLANDS} islands</span>`,
    `Bumpiness level ${level}   ·   ${Math.round(evaluations / seconds)} tries/sec`,
    '',
  ];
  for (const r of race?.runners ?? []) {
    const {island, creature} = r;
    const color = island.color.getStyle();
    const now = creature.distance().toFixed(1).padStart(5);
    const best = island.champion.fitness.toFixed(1);
    const fell = creature.fallen ? ' fell' : '';
    lines.push(
      `<span class="dot" style="background:${color}"></span>` +
        `${now} m${fell.padEnd(5)}  <span class="dim">gen ${island.generation}, score ${best}</span>`,
    );
  }
  const waiting = islands.filter((s) => !s.champion).length;
  if (waiting)
    lines.push(
      `<span class="dim">${waiting} islands still on their first generation</span>`,
    );
  lines.push(
    '',
    `<span class="dim">drag to look around · R restarts evolution</span>`,
  );
  hud.innerHTML = lines.join('\n');
};
setInterval(updateHud, 250);

// ---------- Main loop ----------

startRace();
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
});
