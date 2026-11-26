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
for (const level of [0, 8]) {
  const terrain = makeTerrain(level, 42);
  const world = createWorld(RAPIER, terrain);
  world.step();
  let worst = 0;
  for (let k = 0; k < 500; k++) {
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
    worst < 0.01,
    `level ${level}: physics ground matches sensed ground (worst ${(worst * 100).toFixed(2)}cm)`,
  );
  world.free();
}

// The start and the strip's edges stay flat, so creatures start level and the
// strip meets the flat ground drawn around it.
{
  const terrain = makeTerrain(10, 3);
  let worst = 0;
  for (let x = TERRAIN.x0; x <= TERRAIN.x1; x += 0.5) {
    worst = Math.max(
      worst,
      Math.abs(groundHeight(terrain, x, TERRAIN.z0)),
      Math.abs(groundHeight(terrain, x, TERRAIN.z1)),
    );
  }
  for (let z = TERRAIN.z0; z <= TERRAIN.z1; z += 0.5) {
    worst = Math.max(worst, Math.abs(groundHeight(terrain, 0.5, z)));
  }
  check(
    worst < 1e-6,
    `edges and start are flat at level 10 (worst ${worst.toExponential(1)}m)`,
  );
}

// A brain that outputs nothing holds the resting pose. With motors too weak,
// creatures slowly fold up and fall over, and evolution can only learn lunges.
{
  const terrain = makeTerrain(0, 1);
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
    !creature.fallen && creature.up > 0.99,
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

// A creature that tips over stops scoring where it fell.
{
  const terrain = makeTerrain(0, 1);
  const world = createWorld(RAPIER, terrain);
  const creature = new Creature(
    RAPIER,
    world,
    new Float32Array(GENOME_LENGTH),
    terrain,
  );
  creature.torso.setAngvel({x: 0, y: 0, z: -40}, true);
  let steps = 0;
  for (; steps < 300 && !creature.fallen; steps++) {
    creature.act();
    world.step();
  }
  const frozen = creature.distance();
  for (let i = 0; i < 60; i++) world.step();
  check(
    creature.fallen && creature.distance() === frozen,
    `a toppled creature's distance is frozen (fell after ${(steps * DT).toFixed(2)}s)`,
  );
  const {fitness, seconds} = evaluate(
    RAPIER,
    world,
    terrain,
    new Float32Array(GENOME_LENGTH),
  );
  check(
    Math.abs(seconds - EPISODE_STEPS * DT) < 1e-9 && fitness > 0,
    `evaluate reports a full episode for a stander (score ${fitness.toFixed(2)})`,
  );
  world.free();
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
