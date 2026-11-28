// Evolves one island headless in Node and prints its champion, for the
// veterans bundled in veterans.js and for trying out changes to evolution.
//
//   node creatures/train.js <seed> <generations>
//
// Prints a line of JSON every 10 generations: seconds so far, the champion's
// score, body, how far it strayed sideways, and its encoded genome.
import RAPIER from '@dimforge/rapier3d-simd-compat';
import {Creature, EPISODE_STEPS, createWorld, makeTerrain} from './sim.js';
import {describe, encode} from './genome.js';
import {nextGeneration, randomPopulation, scorePopulation} from './evolve.js';
import {makeRandom} from './random.js';

await RAPIER.init();
const seed = Number(process.argv[2] ?? 1);
const generations = Number(process.argv[3] ?? 100);
const terrain = makeTerrain();
const started = performance.now();
const random = makeRandom(seed);
let population = randomPopulation(RAPIER, random);
let known;

// How far any part of the creature gets from the middle of its lane.
const stray = (genome) => {
  const world = createWorld(RAPIER, terrain);
  const creature = new Creature(RAPIER, world, genome, terrain);
  let worst = 0;
  for (let i = 0; i < EPISODE_STEPS; i++) {
    creature.act();
    world.step();
    for (const body of creature.bodies) {
      worst = Math.max(worst, Math.abs(body.translation().z));
    }
  }
  world.free();
  return worst;
};

for (let generation = 0; generation < generations; generation++) {
  const {scored} = scorePopulation(RAPIER, terrain, population, known);
  known = new Map(scored.map((s) => [s.genome, s.fitness]));
  if (generation % 10 === 9 || generation === generations - 1) {
    const best = scored.reduce((a, b) => (b.fitness > a.fitness ? b : a));
    console.log(
      JSON.stringify({
        seed,
        generation,
        seconds: Math.round((performance.now() - started) / 1000),
        fitness: +best.fitness.toFixed(3),
        body: describe(best.genome),
        stray: +stray(best.genome).toFixed(2),
        genome: await encode(best.genome),
      }),
    );
  }
  population = nextGeneration(RAPIER, scored, random);
}
