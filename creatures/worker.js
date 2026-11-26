// One island: evolves its own population as fast as it can, reports each
// generation's champion, and takes in migrants from other islands.

import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {createWorld, evaluate, makeRandom, makeTerrain} from './sim.js';
import {nextGeneration, randomPopulation} from './evolve.js';

let island;
let level = 0;
let generation = 0;
let population;
let random;
const migrants = [];

// Listen before RAPIER finishes loading so no message is missed.
const ready = new Promise((resolve) => {
  onmessage = ({data}) => {
    if (data.type === 'start') {
      island = data.island;
      level = data.level;
      random = makeRandom(data.seed);
      population = randomPopulation(random);
      resolve();
    } else if (data.type === 'level') {
      level = data.level;
    } else if (data.type === 'migrant') {
      migrants.push(data.genome);
    }
  };
});

await RAPIER.init();
await ready;

for (;;) {
  // Every creature in a generation walks the same ground, but the ground
  // changes each generation so nobody memorizes one set of bumps.
  const genLevel = level;
  const terrain = makeTerrain(genLevel, island * 1e6 + generation);
  const world = createWorld(RAPIER, terrain);
  const started = performance.now();
  const scored = population.map((genome) => ({
    genome,
    ...evaluate(RAPIER, world, terrain, genome),
  }));
  world.free();

  const ranked = [...scored].sort((a, b) => b.fitness - a.fitness);
  postMessage({
    type: 'generation',
    island,
    generation,
    level: genLevel,
    best: ranked[0],
    // Last generation's champion always comes first in the population, so
    // this is how it did on ground it hasn't seen.
    retest: generation > 0 ? scored[0].fitness : undefined,
    simulated: scored.reduce((sum, s) => sum + s.seconds, 0),
    seconds: (performance.now() - started) / 1000,
  });

  population = nextGeneration(scored, random);
  // Migrants replace the newest, untested children at the end.
  while (migrants.length)
    population[population.length - migrants.length] = migrants.pop();
  generation++;

  // Let messages in before the next generation.
  await new Promise((resolve) => setTimeout(resolve));
}
