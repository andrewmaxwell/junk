// Checks the physics setup against things that have to be true. Run with
// `node creatures/test.js`. Uses the npm copy of the same Rapier build the
// page loads from the CDN.
import RAPIER from '@dimforge/rapier3d-simd-compat';
import {
  Creature,
  DT,
  EPISODE_STEPS,
  TERRAIN,
  bodyProblem,
  createWorld,
  evaluate,
  groundHeight,
  makeTerrain,
  score,
} from './sim.js';
import {add, buildPlan, qMul, reach, rotate, sub, unrotate} from './body.js';
import {
  allParts,
  check,
  decode,
  describe,
  encode,
  partCount,
  randomGenome,
} from './genome.js';
import {
  KEEP,
  PARENTS,
  nextGeneration,
  randomPopulation,
  scorePopulation,
} from './evolve.js';
import {makeRandom} from './random.js';
import {CREEPER} from './creeper.js';

await RAPIER.init();

let failures = 0;
const check_ = (ok, message) => {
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
  check_(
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
  check_(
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
  check_(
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
  check_(
    near < mid && mid < far,
    `bumps grow with distance (${(near * 100).toFixed(0)}, ${(mid * 100).toFixed(0)}, ${(far * 100).toFixed(0)}cm at 3, 10, 20m)`,
  );
}

const canBuild = (genome) => !bodyProblem(RAPIER, genome);
const silence = (genome) => {
  const quiet = structuredClone(genome);
  for (const {part} of allParts(quiet)) {
    for (const w of part.wiring) {
      w.angle.fill(0);
      w.touch.fill(0);
      w.out.fill(0);
    }
  }
  return quiet;
};

// Random bodies build, with wiring for exactly every part they grow.
{
  const random = makeRandom(1);
  let unbuildable = 0;
  let miswired = 0;
  const sizes = [];
  for (let k = 0; k < 200; k++) {
    const genome = randomGenome(random, canBuild);
    if (!canBuild(genome)) unbuildable++;
    const {parts} = buildPlan(genome);
    if (parts.length !== partCount(genome) || parts.some((p) => !p.wiring)) {
      miswired++;
    }
    sizes.push(parts.length);
  }
  sizes.sort((a, b) => a - b);
  check_(
    !unbuildable && !miswired,
    `random bodies build and are wired part for part (${unbuildable} unbuildable, ${miswired} miswired; ${sizes[0]}-${sizes.at(-1)} parts, median ${sizes[100]})`,
  );
}

// A mirrored limb is the mirror image of its twin across the body.
{
  const genome = randomGenome(makeRandom(2), () => true);
  genome.root.children = [];
  const limb = structuredClone(genome.root);
  Object.assign(limb, {
    at: [0.3, -0.5, 0.8],
    turn: [0.4, -0.7, 0.2],
    mirror: true,
    repeat: 2,
    children: [],
    wiring: [],
  });
  genome.root.children.push(limb);
  const {parts} = buildPlan(JSON.parse(JSON.stringify(genome), (k, v) => v));
  const [, a1, a2, b1, b2] = parts;
  const mirrored = (p, q) =>
    Math.abs(p.center.x - q.center.x) < 1e-9 &&
    Math.abs(p.center.y - q.center.y) < 1e-9 &&
    Math.abs(p.center.z + q.center.z) < 1e-9 &&
    Math.abs(p.joint.axis.x + q.joint.axis.x) < 1e-9 &&
    Math.abs(p.joint.axis.z - q.joint.axis.z) < 1e-9;
  check_(
    parts.length === 5 && mirrored(a1, b1) && mirrored(a2, b2),
    `mirrored limbs are mirror images, hinges included`,
  );
}

// Every part is attached: where it hangs from (its top, which is its hinge
// if it has one) lies on or in its parent. Repeated copies once grew a whole
// copy-length beyond the last one's end, so a quarter of all parts floated up
// to 60cm from their parents, held by invisible joints.
{
  const random = makeRandom(9);
  // How far point p (in the shape's own frame) is outside the shape.
  const outside = (s, p) => {
    if (s.kind === 'box')
      return Math.max(
        Math.abs(p.x) - s.hx,
        Math.abs(p.y) - s.hy,
        Math.abs(p.z) - s.hz,
      );
    if (s.kind === 'ball') return Math.hypot(p.x, p.y, p.z) - s.radius;
    if (s.kind === 'capsule') {
      const y = Math.max(-s.half, Math.min(s.half, p.y));
      return Math.hypot(p.x, p.y - y, p.z) - s.radius;
    }
    return Math.max(Math.abs(p.y) - s.half, Math.hypot(p.x, p.z) - s.radius);
  };
  let parts = 0;
  let worst = 0;
  for (let k = 0; k < 200; k++) {
    const plan = buildPlan(randomGenome(random, canBuild)).parts;
    for (const part of plan.filter((p) => p.parent >= 0)) {
      const parent = plan[part.parent];
      const hang = add(
        part.center,
        rotate(part.rotation, {
          x: 0,
          y: reach(part.shape, {x: 0, y: 1, z: 0}),
          z: 0,
        }),
      );
      const gap = outside(
        parent.shape,
        unrotate(parent.rotation, sub(hang, parent.center)),
      );
      worst = Math.max(worst, gap);
      parts++;
    }
  }
  check_(
    worst < 1e-6,
    `every part is attached to its parent (worst gap ${(worst * 100).toFixed(1)}cm over ${parts} parts)`,
  );
}

// The physics can't be milked much. A creature with a silent brain only has
// damped springs for muscles, so once it has settled its energy (motion plus
// height) shouldn't rise. Rapier's contacts do add a little: a lone box
// landing on the bumps gains about 0.3 J/kg (as if lifted 3cm), and the worst
// 5% of random bodies gain about that much too, whatever the solver settings.
// Bodies the guard stops don't count: they score nothing.
{
  const random = makeRandom(3);
  // Spin energy from each body's principal inertia. (effectiveAngularInertia
  // returns a view into Rapier's memory that the next getter overwrites.)
  const energy = (c) => {
    let e = 0;
    for (const b of c.bodies) {
      const v = b.linvel();
      const m = b.mass();
      const frame = qMul(b.rotation(), b.principalInertiaLocalFrame());
      const w = unrotate(frame, b.angvel());
      const I = b.principalInertia();
      e += 0.5 * m * (v.x * v.x + v.y * v.y + v.z * v.z);
      e += m * 9.81 * b.worldCom().y;
      e += 0.5 * (I.x * w.x * w.x + I.y * w.y * w.y + I.z * w.z * w.z);
    }
    return e / c.mass;
  };
  const gains = [];
  let stopped = 0;
  for (let k = 0; k < 120; k++) {
    const genome = silence(randomGenome(random, canBuild));
    const world = createWorld(RAPIER, terrain);
    const c = new Creature(RAPIER, world, genome, terrain);
    for (let i = 0; i < 60; i++) {
      c.act();
      world.step();
    }
    const start = energy(c);
    let peak = start;
    for (let i = 60; i < EPISODE_STEPS && !c.broken; i++) {
      c.act();
      world.step();
      if (i % 10 === 0) peak = Math.max(peak, energy(c));
    }
    if (c.broken) stopped++;
    else gains.push(peak - start);
    world.free();
  }
  gains.sort((a, b) => b - a);
  const p5 = gains[Math.floor(gains.length * 0.05)];
  check_(
    p5 < 0.1 && gains[0] < 1 && stopped < 15,
    `silent bodies don't gain energy beyond contact noise (worst ${gains[0].toFixed(2)} J/kg, 95th percentile ${p5.toFixed(3)}; guard stopped ${stopped} of 120)`,
  );
}

// A silent body comes to rest. Muscles holding two parts squeezed together
// used to let a body crawl along the ground with no power, which the energy
// test can't see: it just keeps moving at the same slow speed.
{
  const drift = (genome) => {
    const world = createWorld(RAPIER, terrain);
    const c = new Creature(RAPIER, world, silence(genome), terrain);
    let from;
    for (let i = 0; i < EPISODE_STEPS && !c.broken; i++) {
      c.act();
      world.step();
      if (i === 299) from = c.center();
    }
    const to = c.center();
    world.free();
    return c.broken ? 0 : Math.hypot(to.x - from.x, to.z - from.z);
  };
  const creeper = drift(await decode(CREEPER));
  const random = makeRandom(13);
  let worst = 0;
  for (let k = 0; k < 60; k++) {
    worst = Math.max(worst, drift(randomGenome(random, canBuild)));
  }
  check_(
    creeper < 0.4 && worst < 0.75,
    `silent bodies come to rest (from 5 to 15 s the creeper drifts ${creeper.toFixed(2)} m, 60 random bodies at most ${worst.toFixed(2)} m)`,
  );
}

// The guard stops a creature whose joint comes apart or that moves faster
// than any body could, and it then scores nothing. (Rapier pulls a body
// moved away from its joint back within a step, so a real gap only comes
// from the solver failing; here the guard is shown a spoiled state.)
{
  const random = makeRandom(4);
  let genome;
  do genome = randomGenome(random, canBuild);
  while (!buildPlan(genome).parts.some((p) => p.joint));
  const trial = (spoil) => {
    const world = createWorld(RAPIER, terrain);
    const c = new Creature(RAPIER, world, silence(genome), terrain);
    for (let i = 0; i < 30; i++) {
      c.act();
      world.step();
    }
    spoil(c);
    c.readPoses();
    c.guard();
    const result = [c.broken, score(c)];
    world.free();
    return result;
  };
  const child = (c) => c.bodies[c.joints[0].child];
  const [apart, apartScore] = trial((c) => {
    const p = child(c).translation();
    child(c).setTranslation({...p, y: p.y + 0.2}, false);
  });
  const [fast, fastScore] = trial((c) =>
    child(c).setLinvel({x: 30, y: 0, z: 0}, false),
  );
  const [bent] = trial((c) => {
    const j = c.joints[0];
    const half = (j.max + 0.6) / 2;
    const s = Math.sin(half);
    child(c).setRotation(
      {w: Math.cos(half), x: j.axis.x * s, y: j.axis.y * s, z: j.axis.z * s},
      false,
    );
  });
  // Velocity it never moves with: spin set just before the guard looks.
  const [phantom] = trial((c) =>
    child(c).setAngvel({x: 0, y: 100, z: 0}, false),
  );
  // Moved whole, joints intact, to the strip's side, where the hills fade.
  const [away] = trial((c) => {
    for (const b of c.bodies) {
      const p = b.translation();
      b.setTranslation({...p, z: p.z + TERRAIN.z1 - 1}, false);
    }
  });
  // Lifted whole by 1 m: about 10 J/kg that no muscle supplied.
  const [lifted] = trial((c) => {
    for (const b of c.bodies) {
      const p = b.translation();
      b.setTranslation({...p, y: p.y + 1}, false);
    }
  });
  const [calm] = trial(() => {});
  check_(
    apart === 'a joint came apart' &&
      fast === 'moved impossibly fast' &&
      bent &&
      apartScore === -Infinity &&
      fastScore === -Infinity &&
      phantom === 'the physics engine was fighting itself' &&
      away === 'it left the course' &&
      lifted === 'it gained energy from nowhere' &&
      !calm,
    `the physics guard stops broken bodies (${apart}; ${fast}; ${bent}; ${phantom}; ${away}; ${lifted}; a calm one: ${calm ?? 'not stopped'})`,
  );
}

// Scores repeat exactly on the static ground, and evaluate agrees with
// stepping a creature by hand.
{
  const genome = randomGenome(makeRandom(5), canBuild);
  const a = evaluate(RAPIER, terrain, genome).fitness;
  const b = evaluate(RAPIER, terrain, genome).fitness;
  check_(
    a === b && Number.isFinite(a),
    `scores repeat exactly on the static ground (${a.toFixed(4)}m twice)`,
  );
}

// Evolution keeps every genome whole and buildable as body plans change, and
// body plans really do change.
{
  const random = makeRandom(6);
  let population = randomPopulation(RAPIER, random);
  const plans = new Set();
  let bad = 0;
  for (let generation = 0; generation < 30; generation++) {
    const scored = population.map((genome) => ({genome, fitness: random()}));
    population = nextGeneration(RAPIER, scored, random);
    for (const genome of population) {
      plans.add(describe(genome));
      try {
        check(genome);
        if (!canBuild(genome)) bad++;
      } catch {
        bad++;
      }
    }
  }
  check_(
    !bad && plans.size > 10,
    `mutated genomes stay whole and buildable (${bad} bad, ${plans.size} body plans seen in 30 generations)`,
  );
}

// The live race replays each champion exactly: every runner gets a world of
// its own, stepped in turn with the others. Its final score must be the one
// evaluate gave it, to the last bit. (Sharing one world between runners in
// different lanes put a 15.2 champion at 0.1m: other lanes have other bumps.)
// Shared links carry genomes bit for bit, so a shared creature replays too.
{
  const random = makeRandom(7);
  const genomes = randomPopulation(RAPIER, random).slice(0, 6);
  const shared = await Promise.all(
    genomes.map(async (g) => decode(await encode(g))),
  );
  const runners = shared.map((genome) => {
    const world = createWorld(RAPIER, terrain);
    const creature = new Creature(RAPIER, world, genome, terrain);
    creature.sense();
    return {world, creature};
  });
  for (let i = 0; i < EPISODE_STEPS; i++) {
    for (const r of runners) {
      if (r.creature.broken) continue;
      r.creature.act();
      r.world.step();
    }
  }
  const off = runners.filter(
    (r, k) =>
      score(r.creature) !== evaluate(RAPIER, terrain, genomes[k]).fitness,
  ).length;
  for (const r of runners) r.world.free();
  check_(!off, `race replays match their scores exactly (${off} of 6 off)`);

  let lossy = 0;
  for (const genome of genomes) {
    if (
      JSON.stringify(await decode(await encode(genome))) !==
      JSON.stringify(genome)
    ) {
      lossy++;
    }
  }
  let rejected = 0;
  const good = await encode(genomes[0]);
  for (const bad of ['', 'abc', good.slice(0, -8), good.slice(8)]) {
    try {
      await decode(bad);
    } catch {
      rejected++;
    }
  }
  check_(
    !lossy && rejected === 4,
    `share links keep genomes exactly and reject garbage (${lossy} lossy, ${rejected} of 4 rejected; ${good.length} characters)`,
  );
}

// Early stopping: creatures that run the whole episode get exactly the
// score evaluate gives (they're run in two stretches), elites keep their
// known scores without running, and the parents are all fully scored.
{
  const random = makeRandom(8);
  const first = scorePopulation(
    RAPIER,
    terrain,
    randomPopulation(RAPIER, random),
  );
  const known = new Map(first.scored.map((s) => [s.genome, s.fitness]));
  const next = nextGeneration(RAPIER, first.scored, random);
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
  check_(
    !off && reused === 4 && parentsFull && full.length <= KEEP + reused,
    `early stopping keeps exact scores (${off} off, ${reused} elites reused, ${scored.length - full.length} stopped or broken, ${simulated.toFixed(0)} creature-seconds instead of ${scored.length * EPISODE_STEPS * DT})`,
  );
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
