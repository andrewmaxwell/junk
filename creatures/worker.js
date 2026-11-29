// One island: evolves its own population as fast as it can and reports each
// generation's champion. Islands never trade creatures, so each keeps its own
// body plans.
//
// Each report also carries the generation's parents, which is all the next
// generation is bred from, so the page can save them and an island can carry
// on after a reload.

import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {bodyProblem, makeTerrain} from './sim.js';
import {makeRandom} from './random.js';
import {
  PARENTS,
  nextGeneration,
  pathSeeds,
  randomPopulation,
  scorePopulation,
} from './evolve.js';
import {changeShape, check} from './genome.js';

// Listen before RAPIER finishes loading so no message is missed.
const start = new Promise((resolve) => {
  onmessage = ({data}) => {
    if (data.type === 'start') resolve(data);
  };
});

await RAPIER.init();
const {island, seed, parents, colonists, ...saved} = await start;
const random = makeRandom(seed);

// Carry on from saved parents that are still whole, buildable genomes, or
// else start afresh. Saved scores needn't be current: elites are scored
// again next generation.
const usable = (parents ?? []).filter(({genome}) => {
  try {
    check(genome);
    return !bodyProblem(RAPIER, genome);
  } catch {
    return false;
  }
});
// Colonists from another island each get a new body part or a reshaped one,
// so the new island starts out its own species.
if (colonists) {
  for (const entry of usable) {
    for (let tries = 0; tries < 20; tries++) {
      const genome = changeShape(structuredClone(entry.genome), random);
      if (!bodyProblem(RAPIER, genome)) {
        entry.genome = genome;
        break;
      }
    }
  }
}
let generation = usable.length ? saved.generation + 1 : 0;
let population = usable.length
  ? nextGeneration(
      RAPIER,
      usable.map(({genome, fitness}) => ({
        genome,
        fitness: fitness ?? -Infinity, // JSON keeps -Infinity as null
      })),
      random,
    )
  : randomPopulation(RAPIER, random);

// Everyone walks the same ground.
const terrain = makeTerrain();

for (;;) {
  const started = performance.now();
  const {scored, simulated} = scorePopulation(
    RAPIER,
    terrain,
    population,
    pathSeeds(random),
  );

  const ranked = [...scored].sort((a, b) => b.fitness - a.fitness);
  postMessage({
    type: 'generation',
    island,
    generation,
    best: ranked[0],
    parents: ranked.slice(0, PARENTS),
    simulated,
    seconds: (performance.now() - started) / 1000,
  });

  population = nextGeneration(RAPIER, scored, random);
  generation++;

  // Let messages in before the next generation.
  await new Promise((resolve) => setTimeout(resolve));
}
