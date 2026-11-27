// Checks the physics setup against things that have to be true. Run with
// `node creatures/test.js`. Uses the npm copy of the same Rapier build the
// page loads from the CDN.
import RAPIER from '@dimforge/rapier3d-simd-compat';
import {
  Creature,
  DT,
  EPISODE_STEPS,
  TERRAIN,
  createWorld,
  evaluate,
  groundHeight,
  makeTerrain,
  score,
} from './sim.js';
import {decode, describe, encode, quadruped, randomGenome} from './genome.js';
import {
  KEEP,
  PARENTS,
  nextGeneration,
  randomPopulation,
  scorePopulation,
} from './evolve.js';
import {makeRandom} from './random.js';

await RAPIER.init();

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failures++;
};

// The senses read ground height from the terrain grid; the physics uses a
// Rapier heightfield built from the same grid. They must agree, or creatures
// feel bumps that aren't there. (Getting Rapier's row/column order wrong once
// made them disagree by 75cm.)
const terrain = makeTerrain();
{
  const world = createWorld(RAPIER, terrain);
  world.step();
  let worst = 0;
  for (let k = 0; k < 1000; k++) {
    const x =
      TERRAIN.x0 + 0.1 + Math.random() * (TERRAIN.x1 - TERRAIN.x0 - 0.2);
    const z =
      TERRAIN.z0 + 0.1 + Math.random() * (TERRAIN.z1 - TERRAIN.z0 - 0.2);
    const hit = world.castRay(
      new RAPIER.Ray({x, y: 5, z}, {x: 0, y: -1, z: 0}),
      20,
      true,
    );
    const error = hit
      ? Math.abs(5 - hit.timeOfImpact - groundHeight(terrain, x, z))
      : Infinity;
    worst = Math.max(worst, error);
  }
  check(
    worst < 0.001,
    `physics ground matches sensed ground (worst ${(worst * 100).toFixed(2)}cm)`,
  );

  // Off the strip there's flat physics ground too. Creatures that wandered
  // off the edge used to fall forever.
  let missing = 0;
  for (const [x, z] of [
    [20, TERRAIN.z1 + 3],
    [20, TERRAIN.z0 - 3],
    [TERRAIN.x1 + 3, 0],
    [TERRAIN.x0 - 3, 0],
    [200, 200],
  ]) {
    const hit = world.castRay(
      new RAPIER.Ray({x, y: 5, z}, {x: 0, y: -1, z: 0}),
      20,
      true,
    );
    if (!hit || Math.abs(5 - hit.timeOfImpact) > 1e-4) missing++;
  }
  check(
    !missing,
    `flat ground surrounds the strip on every side (${missing} gaps)`,
  );
  world.free();
}

// The start and the strip's edges stay flat, so creatures start level and the
// strip meets the flat ground drawn around it. Farther out it gets bumpier.
{
  let worst = 0;
  for (let x = TERRAIN.x0; x <= TERRAIN.x1; x += 0.5) {
    worst = Math.max(
      worst,
      Math.abs(groundHeight(terrain, x, TERRAIN.z0)),
      Math.abs(groundHeight(terrain, x, TERRAIN.z1)),
    );
  }
  for (let z = TERRAIN.z0; z <= TERRAIN.z1; z += 0.5) {
    worst = Math.max(
      worst,
      Math.abs(groundHeight(terrain, 1, z)),
      Math.abs(groundHeight(terrain, TERRAIN.x1, z)),
    );
  }
  check(
    worst < 1e-6,
    `start, sides and far end are flat (worst ${worst.toExponential(1)}m)`,
  );
  const tallest = (x0) => {
    let m = 0;
    for (let x = x0; x < x0 + 5; x += 0.1)
      for (let z = -3; z <= 3; z += 0.1)
        m = Math.max(m, Math.abs(groundHeight(terrain, x, z)));
    return m;
  };
  const near = tallest(3);
  const mid = tallest(10);
  const far = tallest(20);
  check(
    near < mid && mid < far,
    `bumps grow with distance (${(near * 100).toFixed(0)}, ${(mid * 100).toFixed(0)}, ${(far * 100).toFixed(0)}cm at 3, 10, 20m)`,
  );
}

// A brain that outputs nothing holds the resting pose. With motors too weak,
// creatures slowly fold up and fall over.
{
  const world = createWorld(RAPIER, terrain);
  const creature = new Creature(RAPIER, world, quadruped(), terrain);
  for (let i = 0; i < EPISODE_STEPS; i++) {
    creature.act();
    world.step();
  }
  check(
    !creature.down && creature.up > 0.99,
    `a neutral brain stands for the whole episode (up ${creature.up.toFixed(3)})`,
  );
  // Sensed joint angles agree with the motors' targets, sign included. The
  // motors are springs, so they sag a little under the body's weight; a sign
  // error would be off by 0.8 rad at the knees.
  const worst = Math.max(
    ...creature.joints.map((j) => Math.abs(creature.jointAngle(j) - j.rest)),
  );
  check(
    worst < 0.3,
    `sensed joint angles match motor targets (worst ${worst.toFixed(3)} rad)`,
  );
  world.free();
}

// A creature knocked over keeps thinking and keeps scoring: nothing ends early.
{
  const world = createWorld(RAPIER, terrain);
  const creature = new Creature(RAPIER, world, quadruped(), terrain);
  creature.torso.setAngvel({x: 0, y: 0, z: -40}, true);
  let wentDown = false;
  for (let i = 0; i < EPISODE_STEPS; i++) {
    creature.act();
    world.step();
    wentDown ||= creature.down;
  }
  check(
    wentDown && creature.steps === EPISODE_STEPS,
    `a knocked-over creature keeps going for the whole episode`,
  );
  const a = evaluate(RAPIER, terrain, quadruped());
  const b = evaluate(RAPIER, terrain, quadruped());
  check(
    Math.abs(a.seconds - EPISODE_STEPS * DT) < 1e-9 &&
      a.fitness === b.fitness &&
      a.fitness > 4,
    `scores repeat exactly on the static ground (${a.fitness.toFixed(4)}m twice)`,
  );
  world.free();
}

// Random body plans, from bipeds to eight legs with tails, hold together:
// nothing flies off or blows up, and joints stay near their limits. (A light
// body between two joints once made creatures blow apart.)
{
  const random = makeRandom(1);
  const problems = [];
  for (let k = 0; k < 80; k++) {
    const genome = randomGenome(random);
    const world = createWorld(RAPIER, terrain);
    const creature = new Creature(RAPIER, world, genome, terrain);
    for (let i = 0; i < 240 && problems.length < 3; i++) {
      creature.act();
      world.step();
      if (i % 20) continue;
      const t = creature.torso.translation();
      for (const body of creature.bodies) {
        const p = body.translation();
        const v = body.linvel();
        const speed = Math.hypot(v.x, v.y, v.z);
        const far = Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z);
        if (!(speed < 30) || far > 3 || p.y < -1) {
          problems.push(
            `${describe(genome)}: speed ${speed.toFixed(1)}, ${far.toFixed(1)}m from torso`,
          );
          break;
        }
      }
      creature.readPoses();
      for (const j of creature.joints) {
        const a = creature.jointAngle(j);
        if (a < j.min - 0.8 || a > j.max + 0.8) {
          problems.push(`${describe(genome)}: ${j.name} at ${a.toFixed(2)}`);
        }
      }
    }
    world.free();
  }
  check(
    !problems.length,
    `80 random body plans hold together${problems.length ? ': ' + problems.join('; ') : ''}`,
  );
}

// Evolution keeps every genome buildable as body plans change.
{
  const random = makeRandom(2);
  let population = randomPopulation(random);
  const shapes = new Set();
  for (let generation = 0; generation < 40; generation++) {
    const scored = population.map((genome) => ({genome, fitness: random()}));
    population = nextGeneration(scored, random);
    for (const genome of population) shapes.add(describe(genome));
  }
  let broken = 0;
  for (const genome of population) {
    const world = createWorld(RAPIER, terrain);
    try {
      const creature = new Creature(RAPIER, world, genome, terrain);
      creature.act();
      if (creature.inputs.some((v) => !Number.isFinite(v))) broken++;
    } catch {
      broken++;
    }
    world.free();
  }
  check(
    !broken && shapes.size > 1,
    `mutated body plans all build (${shapes.size} shapes seen in 40 generations)`,
  );
}

// The live race replays each champion exactly: every runner gets a world of
// its own, stepped in turn with the others. Its final score must be the one
// evaluate gave it, to the last bit. (Sharing one world between runners in
// different lanes put a 15.2 champion at 0.1m: other lanes have other bumps.)
// Shared links carry genomes bit for bit, so a shared creature replays too.
{
  const random = makeRandom(4);
  let population = randomPopulation(random);
  for (let generation = 0; generation < 3; generation++) {
    population = nextGeneration(
      population.map((genome) => ({
        genome,
        ...evaluate(RAPIER, terrain, genome),
      })),
      random,
    );
  }
  const genomes = population.slice(0, 6).map((g) => decode(encode(g)));
  const runners = genomes.map((genome) => {
    const world = createWorld(RAPIER, terrain);
    const creature = new Creature(RAPIER, world, genome, terrain);
    creature.sense();
    return {world, creature};
  });
  for (let i = 0; i < EPISODE_STEPS; i++) {
    for (const r of runners) {
      r.creature.act();
      r.world.step();
    }
  }
  const off = runners.filter(
    (r, k) =>
      score(r.creature) !== evaluate(RAPIER, terrain, population[k]).fitness,
  ).length;
  for (const r of runners) r.world.free();
  check(!off, `race replays match their scores exactly (${off} of 6 off)`);

  let lossy = 0;
  const unwrap = (k, v) => (v instanceof Float32Array ? [...v] : v);
  for (const genome of population) {
    const back = decode(encode(genome));
    if (JSON.stringify(back, unwrap) !== JSON.stringify(genome, unwrap))
      lossy++;
  }
  let rejected = 0;
  const good = encode(population[0]);
  for (const bad of ['', 'abc', good.slice(0, -8), 'Ag' + good.slice(2)]) {
    try {
      decode(bad);
    } catch {
      rejected++;
    }
  }
  check(
    !lossy && rejected === 4,
    `share links keep genomes bit for bit and reject garbage (${lossy} lossy, ${rejected} of 4 rejected)`,
  );
}

// Early stopping: creatures that walk the whole episode get exactly the
// score evaluate gives (they're run in two stretches), elites keep their
// known scores without running, and the parents are all fully scored.
{
  const random = makeRandom(5);
  const first = scorePopulation(RAPIER, terrain, randomPopulation(random));
  const known = new Map(first.scored.map((s) => [s.genome, s.fitness]));
  const next = nextGeneration(first.scored, random);
  const {scored, simulated} = scorePopulation(RAPIER, terrain, next, known);
  const full = scored.filter((s) => s.fitness > -Infinity);
  const off = full.filter(
    (s) =>
      !known.has(s.genome) &&
      s.fitness !== evaluate(RAPIER, terrain, s.genome).fitness,
  ).length;
  const reused = scored.filter((s) => known.has(s.genome)).length;
  const parentsFull = [...scored]
    .sort((a, b) => b.fitness - a.fitness)
    .slice(0, PARENTS)
    .every((s) => s.fitness > -Infinity);
  check(
    !off && reused === 4 && parentsFull && full.length === KEEP + reused,
    `early stopping keeps exact scores (${off} off, ${reused} elites reused, ${scored.length - full.length} stopped, ${simulated.toFixed(0)} creature-seconds instead of ${scored.length * 15})`,
  );
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
