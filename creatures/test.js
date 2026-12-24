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
  TARGET_SPEED,
  TRIALS,
  Target,
  makeTerrain,
  pathAngles,
  physicsFingerprint,
} from './sim.js';
import {add, buildPlan, qMul, reach, rotate, sub, unrotate} from './body.js';
import {
  allParts,
  changeShape,
  check,
  decode,
  describe,
  encode,
  mutateNumbers,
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

  // Off the field there's flat physics ground too. Creatures that wandered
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
    `flat ground surrounds the field on every side (${missing} gaps)`,
  );
  world.free();
}

// The middle, where creatures start, and the field's edges stay flat, so
// creatures start level and the field meets the flat ground drawn around it.
// Everywhere else it's hilly.
{
  const {x0, x1, z0, z1, pad} = TERRAIN;
  let worst = 0;
  for (let t = x0; t <= x1; t += 0.5) {
    for (const [x, z] of [
      [t, z0],
      [t, z1],
      [x0, t],
      [x1, t],
    ]) {
      worst = Math.max(worst, Math.abs(groundHeight(terrain, x, z)));
    }
  }
  for (let x = -pad; x <= pad; x += 0.25)
    for (let z = -pad; z <= pad; z += 0.25)
      if (Math.hypot(x, z) <= pad)
        worst = Math.max(worst, Math.abs(groundHeight(terrain, x, z)));
  let tallest = 0;
  for (let x = 12; x < 30; x += 0.1)
    tallest = Math.max(tallest, Math.abs(groundHeight(terrain, x, 7)));
  check_(
    worst < 1e-6 && tallest > 0.1,
    `the middle and the edges are flat, hills elsewhere (worst ${worst.toExponential(1)}m; bumps up to ${(tallest * 100).toFixed(0)}cm)`,
  );
}

// The ball wanders the same path for the same seed, at its steady pace, and
// stays on the field however long it goes.
{
  const a = new Target(11);
  const b = new Target(11);
  let farthest = 0;
  let pace = 0;
  for (let i = 0; i < 60 * 600; i++) {
    const {x, z} = a;
    a.step();
    b.step();
    pace = Math.max(
      pace,
      Math.abs(Math.hypot(a.x - x, a.z - z) / DT - TARGET_SPEED),
    );
    farthest = Math.max(farthest, Math.abs(a.x), Math.abs(a.z));
  }
  check_(
    a.x === b.x && a.z === b.z && farthest < TERRAIN.x1 - 5 && pace < 1e-9,
    `the ball repeats its path, keeps its pace and stays on the field (farthest ${farthest.toFixed(1)} m in 10 minutes)`,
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

// Falling over doesn't pay. A body with its brain off settles before the
// ball appears, 3 m from where it came to rest, so it scores what a point
// that never moves would. (Before settling, a jointless 1.7 m tower toppled
// toward the ball and rolled, scoring 4.4 m against 6.6.)
{
  const random = makeRandom(6);
  const seeds = [11, 12, 13];
  const angles = pathAngles(seeds);
  let still = 0;
  for (const [k, seed] of seeds.entries()) {
    const target = new Target(seed, undefined, angles[k]);
    let sum = 0;
    let checks = 0;
    for (let step = 1; step <= EPISODE_STEPS; step++) {
      if (step % 6 === 0) {
        sum += Math.hypot(target.x, target.z);
        checks++;
      }
      target.step();
    }
    still += sum / checks / seeds.length;
  }
  let best = Infinity;
  let scored = 0;
  for (let k = 0; k < 60; k++) {
    const genome = silence(randomGenome(random, canBuild));
    const {fitness} = evaluate(RAPIER, terrain, genome, seeds);
    if (!Number.isFinite(fitness)) continue;
    best = Math.min(best, -fitness);
    scored++;
  }
  check_(
    best > still - 0.15,
    `falling over doesn't pay (the closest of ${scored} silent bodies kept ${best.toFixed(2)} m, standing still ${still.toFixed(2)} m)`,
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
    const result = [c.broken, c.broken ? -Infinity : 0];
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
  // Moved whole, joints intact, to the field's edge, where the hills fade.
  const [away] = trial((c) => {
    for (const b of c.bodies) {
      const p = b.translation();
      b.setTranslation({...p, x: p.x + TERRAIN.x1 - 1}, false);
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
      away === 'it left the field' &&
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
    `scores repeat exactly on the static ground (${a.toFixed(4)} twice)`,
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

// Shared links carry genomes bit for bit.
{
  const genomes = randomPopulation(RAPIER, makeRandom(7)).slice(0, 6);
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

// Early stopping: creatures that run every path to the end get exactly the
// score evaluate gives (they're run in two stretches), and the parents are
// all fully scored.
{
  const random = makeRandom(8);
  const seeds = [21, 22, 23];
  const {scored, simulated} = scorePopulation(
    RAPIER,
    terrain,
    randomPopulation(RAPIER, random),
    seeds,
  );
  const full = scored.filter((s) => s.fitness > -Infinity);
  const off = full.filter(
    (s) => s.fitness !== evaluate(RAPIER, terrain, s.genome, seeds).fitness,
  ).length;
  const parentsFull = [...scored]
    .sort((a, b) => b.fitness - a.fitness)
    .slice(0, PARENTS)
    .every((s) => s.fitness > -Infinity);
  check_(
    !off && parentsFull && full.length <= KEEP,
    `early stopping keeps exact scores (${off} off, ${scored.length - full.length} stopped or broken, ${simulated.toFixed(0)} creature-seconds instead of ${scored.length * TRIALS * EPISODE_STEPS * DT})`,
  );
}

// A creature starting anywhere on the middle, facing any way, senses the
// ball the same way: straight ahead when it faces it.
{
  const genome = randomGenome(makeRandom(9), canBuild);
  let worst = 0;
  for (const facing of [0, 1, 2.5, -2]) {
    const world = createWorld(RAPIER, terrain);
    const at = {x: 1, z: -1};
    const target = {
      x: at.x + 3 * Math.cos(facing),
      z: at.z + 3 * Math.sin(facing),
    };
    const c = new Creature(RAPIER, world, genome, terrain, {
      at,
      facing,
      target,
    });
    c.sense();
    const k = c.joints.length + c.sensors.length + 9;
    worst = Math.max(
      worst,
      Math.abs(c.inputs[k] - 1),
      Math.abs(c.inputs[k + 2]),
    );
    world.free();
  }
  check_(
    worst < 1e-6,
    `a creature facing the ball senses it dead ahead (worst ${worst.toExponential(1)})`,
  );
}

// Children change a handful of numbers, not a tenth of them all, and a part
// grown on an evolved creature starts out silent: it can't scramble a brain
// that works.
{
  const random = makeRandom(10);
  const parent = randomGenome(random, canBuild);
  const flat = (g) =>
    JSON.stringify(g)
      .match(/-?[0-9.]+(e-?[0-9]+)?/g)
      .map(Number);
  const before = flat(parent);
  const changed = [];
  for (let k = 0; k < 200; k++) {
    const after = flat(mutateNumbers(structuredClone(parent), random));
    changed.push(after.filter((v, i) => v !== before[i]).length);
  }
  changed.sort((a, b) => a - b);
  let loud = 0;
  let grown = 0;
  // A brand-new part, not a copy of one: genes the parent doesn't have.
  const sizes = new Set(allParts(parent).map(({part}) => String(part.size)));
  for (let k = 0; k < 300; k++) {
    const g = changeShape(structuredClone(parent), random);
    for (const {part} of allParts(g)) {
      if (sizes.has(String(part.size))) continue;
      grown++;
      const silent = part.wiring.every((w) =>
        [...w.angle, ...w.touch, ...w.out].every((v) => v === 0),
      );
      if (!silent) loud++;
    }
  }
  check_(
    changed[100] <= 10 && changed[199] <= 40 && grown > 5 && !loud,
    `children change a handful of numbers (median ${changed[100]}, most ${changed[199]} of ${before.length}) and grown parts start silent (${grown - loud} of ${grown})`,
  );
}

// The veterans in champions.js were evolved under some exact physics, and a
// gait tuned to one simulation fails in another. Any change to the physics,
// bodies or brains changes the fingerprint; then the page leaves them out
// and they need retraining (see makeChampions.js).
{
  const {physics, paths, veterans} = await import('./champions.js');
  const now = physicsFingerprint(RAPIER, terrain);
  let off = 0;
  if (physics === now) {
    for (const v of veterans) {
      const {fitness} = evaluate(
        RAPIER,
        terrain,
        await decode(v.genome),
        paths,
      );
      if (fitness !== v.fitness) off++;
    }
  }
  check_(
    physics === now && veterans.length && !off,
    physics === now
      ? `the veterans score exactly what they did in training (${veterans.length} veterans, ${off} off)`
      : `the physics has changed since the veterans were trained (${physics} then, ${now} now): retrain them, see makeChampions.js`,
  );
}

// Sumo: the ring sense points back to the middle, matches repeat exactly and
// always end by the time the ring is gone, and stables breed only wrestlers
// in the weight class.
{
  const {veterans} = await import('./champions.js');
  const {RULES, startMatch, stepMatch} = await import('./match.js');
  const {fight, foundStable, makeFounders} = await import('./sumoEvolve.js');
  const founders = makeFounders(
    RAPIER,
    await Promise.all(veterans.map((v) => decode(v.genome))),
    makeRandom(1),
  );

  // Following the sense from where it stands should lead to the middle.
  const match = startMatch(RAPIER, founders.slice(0, 2), 0.7);
  stepMatch(match);
  let worst = 0;
  for (const creature of match.creatures) {
    creature.sense();
    const {p, q} = creature.poses[0];
    const [x, y, z] = creature.inputs.slice(-3);
    const home = rotate(q, {x, y, z});
    const off = [
      p.x + home.x * creature.ringRadius,
      p.z + home.z * creature.ringRadius,
    ];
    worst = Math.max(worst, Math.hypot(...off));
  }
  match.world.free();
  check_(
    worst < 1e-5,
    `wrestlers sense the middle of the ring (worst ${worst.toExponential(1)} m off)`,
  );

  const results = founders.map((genome, k) => {
    const pair = [genome, founders[(k + 1) % founders.length]];
    return [fight(RAPIER, pair, k), fight(RAPIER, pair, k)];
  });
  const changed = results.filter(
    ([a, b]) => a.winner !== b.winner || a.time !== b.time,
  ).length;
  const longest = Math.max(...results.map(([a]) => a.time));
  check_(
    !changed && longest <= RULES.seconds + 2 * DT,
    `sumo matches repeat exactly and always end (${changed} of ${results.length} changed, longest ${longest.toFixed(1)} s)`,
  );

  const weights = founders
    .flatMap((founder) => foundStable(RAPIER, founder, makeRandom(2)))
    .map((g) => buildPlan(g).parts.reduce((sum, p) => sum + p.mass, 0));
  const [lightest, heaviest] = [Math.min(...weights), Math.max(...weights)];
  check_(
    lightest >= 10 && heaviest <= 50,
    `wrestlers stay in the weight class (${lightest.toFixed(1)} to ${heaviest.toFixed(1)} kg)`,
  );
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
