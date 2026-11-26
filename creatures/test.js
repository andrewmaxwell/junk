// Checks the physics setup against things that have to be true. Run with
// `node creatures/test.js`. Uses the npm copy of the same Rapier build the
// page loads from the CDN.
import RAPIER from '@dimforge/rapier3d-simd-compat';
import {
  Creature,
  DT,
  EPISODE_STEPS,
  GENOME_LENGTH,
  TERRAIN,
  createWorld,
  evaluate,
  groundHeight,
  makeTerrain,
} from './sim.js';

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
  const creature = new Creature(
    RAPIER,
    world,
    new Float32Array(GENOME_LENGTH),
    terrain,
  );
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
    worst < 0.2,
    `sensed joint angles match motor targets (worst ${worst.toFixed(3)} rad)`,
  );
  world.free();
}

// A creature knocked over keeps thinking and keeps scoring: nothing ends early.
{
  const world = createWorld(RAPIER, terrain);
  const creature = new Creature(
    RAPIER,
    world,
    new Float32Array(GENOME_LENGTH),
    terrain,
  );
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
  const a = evaluate(RAPIER, terrain, new Float32Array(GENOME_LENGTH));
  const b = evaluate(RAPIER, terrain, new Float32Array(GENOME_LENGTH));
  check(
    Math.abs(a.seconds - EPISODE_STEPS * DT) < 1e-9 &&
      a.fitness === b.fitness &&
      a.fitness > 4,
    `scores repeat exactly on the static ground (${a.fitness.toFixed(4)}m twice)`,
  );
  world.free();
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
