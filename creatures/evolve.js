// A simple genetic algorithm: keep the best few unchanged, and fill the rest
// of the population with mutated children of the top quarter. Now and then a
// child's body plan changes too: it gains, loses, copies or reshapes a part.
// Children whose bodies can't be built are bred again.

import {changeShape, mutateNumbers, randomGenome, rewire} from './genome.js';
import {
  DT,
  EPISODE_STEPS,
  TRIALS,
  bodyProblem,
  pathAngles,
  runTrial,
  score,
  startTrial,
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
// body with a mutated brain if that keeps failing. `problem` says what's wrong
// with a body, if anything.
const breed = (RAPIER, parent, random, problem) => {
  for (let tries = 0; tries < TRIES; tries++) {
    const child = mutateNumbers(structuredClone(parent), random);
    if (random() < STRUCTURE_RATE) changeShape(child, random);
    if (!problem(RAPIER, child)) return child;
  }
  return structuredClone(parent);
};

// scored: [{genome, fitness}], any order
export const nextGeneration = (
  RAPIER,
  scored,
  random,
  problem = bodyProblem,
) => {
  const ranked = [...scored].sort((a, b) => b.fitness - a.fitness);
  const next = ranked.slice(0, ELITES).map((s) => s.genome);
  while (next.length < POPULATION) {
    const parents = Math.min(PARENTS, ranked.length);
    const parent = ranked[Math.floor(random() * parents)].genome;
    next.push(breed(RAPIER, parent, random, problem));
  }
  return next;
};

// Early stopping: every creature tries each path for CHECK_SECONDS, and only
// the KEEP closest so far finish them. The others were all but sure to miss
// the parents anyway. (Judging on the first path alone picked almost at
// random: 5 s in, nobody has gotten anywhere on one path.)
export const CHECK_SECONDS = 5;
export const KEEP = 20;

// Scores a generation on `seeds`, one target path each, fresh every
// generation so that nobody can just learn the paths. Elites are scored
// again too: a champion has to keep earning its place. Returns every genome
// with its fitness (-Infinity if it was stopped early or broke the physics)
// and how many creature-seconds were simulated.
export const scorePopulation = (RAPIER, terrain, population, seeds) => {
  let simulated = 0;
  const run = (trial, steps) => {
    const before = trial.steps;
    runTrial(trial, steps);
    simulated += (trial.steps - before) * DT;
  };
  const angles = pathAngles(seeds);
  const check = Math.round(CHECK_SECONDS / DT);
  const entries = population.map((genome) => {
    const tries = seeds.map((seed, k) =>
      startTrial(RAPIER, terrain, genome, seed, angles[k]),
    );
    for (const trial of tries) run(trial, check);
    const soFar = tries.reduce((sum, trial) => sum + score(trial.creature), 0);
    return {genome, tries, soFar};
  });
  const order = [...entries].sort((a, b) => b.soFar - a.soFar);
  order.forEach((entry, k) => {
    const {tries} = entry;
    if (k >= KEEP) {
      entry.fitness = -Infinity;
      for (const trial of tries) trial.world.free();
      return;
    }
    let total = 0;
    for (const trial of tries) {
      if (Number.isFinite(total)) {
        run(trial, EPISODE_STEPS - trial.steps);
        total += score(trial.creature);
      }
      trial.world.free();
    }
    entry.fitness = total / seeds.length;
  });
  return {
    scored: entries.map(({genome, fitness}) => ({genome, fitness})),
    simulated,
  };
};

// A generation's target paths.
export const pathSeeds = (random) =>
  Array.from({length: TRIALS}, () => Math.floor(random() * 2 ** 31));
