// A simple genetic algorithm: keep the best few unchanged, and fill the rest
// of the population with mutated children of the top quarter. Now and then a
// child's body plan changes too: it gains, loses, copies or reshapes a part.
// Children whose bodies can't be built are bred again.

import {changeShape, mutateNumbers, randomGenome, rewire} from './genome.js';
import {
  Creature,
  DT,
  EPISODE_STEPS,
  bodyProblem,
  createWorld,
  score,
} from './sim.js';

export const POPULATION = 48;
const ELITES = 4;
export const PARENTS = 12;
const STRUCTURE_RATE = 0.15; // chance a child's body plan changes
const TRIES = 20; // to breed a child whose body can be built

// An island starts from one random body: everyone shares it, with their own
// random brains. Different islands start from different bodies.
export const randomPopulation = (RAPIER, random) => {
  const canBuild = (genome) => !bodyProblem(RAPIER, genome);
  let founder;
  do founder = randomGenome(random, canBuild);
  while (!canBuild(founder));
  return Array.from({length: POPULATION}, (_, i) =>
    i ? rewire(founder, random) : founder,
  );
};

// A mutated copy of a parent whose body can be built, or the parent's own
// body with a mutated brain if that keeps failing.
const breed = (RAPIER, parent, random) => {
  for (let tries = 0; tries < TRIES; tries++) {
    const child = mutateNumbers(structuredClone(parent), random);
    if (random() < STRUCTURE_RATE) changeShape(child, random);
    if (!bodyProblem(RAPIER, child)) return child;
  }
  return structuredClone(parent);
};

// scored: [{genome, fitness}], any order
export const nextGeneration = (RAPIER, scored, random) => {
  const ranked = [...scored].sort((a, b) => b.fitness - a.fitness);
  const next = ranked.slice(0, ELITES).map((s) => s.genome);
  while (next.length < POPULATION) {
    const parents = Math.min(PARENTS, ranked.length);
    const parent = ranked[Math.floor(random() * parents)].genome;
    next.push(breed(RAPIER, parent, random));
  }
  return next;
};

// Early stopping, sized from recorded runs (see CLAUDE.md): every new child
// walks CHECK_SECONDS, and only the KEEP best so far walk the rest of the
// episode. The others are dropped, since they were all but sure to miss the
// parents anyway. Everyone who can become a parent has a full, exact score.
export const CHECK_SECONDS = 5;
export const KEEP = 20;

// Scores a generation. Elites carry over unchanged, and a score repeats
// exactly, so `known` (genome -> fitness from the last generation) spares
// running them again. Returns every genome with its fitness (-Infinity if
// it was stopped early or broke the physics) and how many creature-seconds
// were simulated.
export const scorePopulation = (RAPIER, terrain, population, known) => {
  let simulated = 0;
  const run = (trial, steps) => {
    for (let i = 0; i < steps && !trial.creature.broken; i++) {
      trial.creature.act();
      trial.world.step();
      simulated += DT;
    }
  };
  const scored = population.map((genome) =>
    known?.has(genome) ? {genome, fitness: known.get(genome)} : {genome},
  );
  const trials = scored.filter((s) => s.fitness === undefined);
  const check = Math.round(CHECK_SECONDS / DT);
  for (const trial of trials) {
    trial.world = createWorld(RAPIER, terrain);
    trial.creature = new Creature(RAPIER, trial.world, trial.genome, terrain);
    run(trial, check);
    trial.soFar = score(trial.creature);
  }
  trials.sort((a, b) => b.soFar - a.soFar);
  trials.forEach((trial, k) => {
    if (k < KEEP) run(trial, EPISODE_STEPS - check);
    trial.fitness = k < KEEP ? score(trial.creature) : -Infinity;
    trial.world.free();
  });
  return {
    scored: scored.map(({genome, fitness}) => ({genome, fitness})),
    simulated,
  };
};
