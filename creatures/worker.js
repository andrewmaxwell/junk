// One island: evolves its own population as fast as it can and reports each
// generation's champion. Islands never trade creatures, so each keeps its own
// body plans.

import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {evaluate, makeTerrain} from './sim.js';
import {makeRandom} from './random.js';
import {nextGeneration, randomPopulation} from './evolve.js';

let island;
let generation = 0;
let population;
let random;

// Listen before RAPIER finishes loading so no message is missed.
const ready = new Promise((resolve) => {
  onmessage = ({data}) => {
    if (data.type === 'start') {
      island = data.island;
      random = makeRandom(data.seed);
      population = randomPopulation(random);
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
  const scored = population.map((genome) => ({
    genome,
    ...evaluate(RAPIER, terrain, genome),
  }));

  const ranked = [...scored].sort((a, b) => b.fitness - a.fitness);
  postMessage({
    type: 'generation',
    island,
    generation,
    best: ranked[0],
    simulated: scored.reduce((sum, s) => sum + s.seconds, 0),
    seconds: (performance.now() - started) / 1000,
  });

  population = nextGeneration(scored, random);
  generation++;

  // Let messages in before the next generation.
  await new Promise((resolve) => setTimeout(resolve));
}
