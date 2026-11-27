// One island: evolves its own population as fast as it can and reports each
// generation's champion. Islands never trade creatures, so each keeps its own
// body plans.
//
// Each report also carries the generation's parents, encoded, which is all
// the next generation is bred from, so the page can save them and an island
// can carry on after a reload.

import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {makeTerrain} from './sim.js';
import {makeRandom} from './random.js';
import {
  PARENTS,
  nextGeneration,
  randomPopulation,
  scorePopulation,
} from './evolve.js';
import {decode, encode} from './genome.js';

let island;
let generation = 0;
let population;
let random;
let known; // last generation's scores, so elites aren't run again

// Listen before RAPIER finishes loading so no message is missed.
const ready = new Promise((resolve) => {
  onmessage = ({data}) => {
    if (data.type === 'start') {
      island = data.island;
      random = makeRandom(data.seed);
      population = randomPopulation(random);
      // Carry on from saved parents, if they still decode. Their scores
      // don't need to be current: elites are scored again next generation.
      if (data.parents?.length) {
        try {
          const parents = data.parents.map((p) => ({
            genome: decode(p.genome),
            fitness: p.fitness,
          }));
          population = nextGeneration(parents, random);
          generation = data.generation + 1;
        } catch {
          // An old save from a different format: start fresh.
        }
      }
      resolve();
    }
  };
});

await RAPIER.init();
await ready;

// Everyone walks the same ground.
const terrain = makeTerrain();

for (;;) {
  const started = performance.now();
  const {scored, simulated} = scorePopulation(
    RAPIER,
    terrain,
    population,
    known,
  );
  known = new Map(scored.map((s) => [s.genome, s.fitness]));

  const ranked = [...scored].sort((a, b) => b.fitness - a.fitness);
  postMessage({
    type: 'generation',
    island,
    generation,
    best: ranked[0],
    parents: ranked
      .slice(0, PARENTS)
      .map((s) => ({genome: encode(s.genome), fitness: s.fitness})),
    simulated,
    seconds: (performance.now() - started) / 1000,
  });

  population = nextGeneration(scored, random);
  generation++;

  // Let messages in before the next generation.
  await new Promise((resolve) => setTimeout(resolve));
}
