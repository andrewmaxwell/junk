// Evolves one island headless in Node, for trying out changes to evolution.
//
//   node creatures/train.js <seed> <generations>
//
// Prints a line of JSON every 10 generations: seconds so far, the champion's
// fitness this generation, its fitness on 10 paths it never saw (the mean
// distance it kept from the target, in m), its body and its encoded genome.
import RAPIER from '@dimforge/rapier3d-simd-compat';
import {evaluate, makeTerrain} from './sim.js';
import {describe, encode} from './genome.js';
import {
  nextGeneration,
  pathSeeds,
  randomPopulation,
  scorePopulation,
} from './evolve.js';
import {makeRandom} from './random.js';

await RAPIER.init();
const seed = Number(process.argv[2] ?? 1);
const generations = Number(process.argv[3] ?? 100);
const terrain = makeTerrain();
const started = performance.now();
const random = makeRandom(seed);
const unseen = Array.from({length: 10}, (_, k) => 1e6 + k);
let population = randomPopulation(RAPIER, random);

for (let generation = 0; generation < generations; generation++) {
  const {scored} = scorePopulation(
    RAPIER,
    terrain,
    population,
    pathSeeds(random),
  );
  if (generation % 10 === 9 || generation === generations - 1) {
    const best = scored.reduce((a, b) => (b.fitness > a.fitness ? b : a));
    console.log(
      JSON.stringify({
        seed,
        generation,
        seconds: Math.round((performance.now() - started) / 1000),
        fitness: +best.fitness.toFixed(3),
        unseen: +evaluate(RAPIER, terrain, best.genome, unseen).fitness.toFixed(
          3,
        ),
        body: describe(best.genome),
        genome: await encode(best.genome),
      }),
    );
  }
  population = nextGeneration(RAPIER, scored, random);
}
