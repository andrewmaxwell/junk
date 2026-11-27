// A simple genetic algorithm: keep the best few unchanged, and fill the rest
// of the population with mutated children of the top quarter. Now and then a
// child's body plan changes too: it gains or loses legs, leg segments, or a
// tail.

import {
  clone,
  randomGenome,
  rewire,
  sameShape,
  structuralMutations,
} from './genome.js';
import {gaussian} from './random.js';
import {Creature, DT, EPISODE_STEPS, createWorld, score} from './sim.js';

export const POPULATION = 48;
const ELITES = 4;
export const PARENTS = 12;
const MUTATION_RATE = 0.1; // chance each gene changes
const MUTATION_SIZE = 0.3;
const STRUCTURE_RATE = 0.08; // chance a child's body plan changes

// An island starts from one random body plan: everyone shares it, with
// slightly different proportions and their own random brains. Different
// islands start from different plans, so they look different from the start.
export const randomPopulation = (random) => {
  const founder = randomGenome(random);
  return Array.from({length: POPULATION}, (_, i) =>
    i ? rewire(founder, random) : founder,
  );
};

// Change every number in the genome a little, here and there.
const mutate = (value, random) => {
  if (value instanceof Float32Array) {
    for (let i = 0; i < value.length; i++) {
      if (random() < MUTATION_RATE)
        value[i] += gaussian(random) * MUTATION_SIZE;
    }
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => {
      if (typeof v === 'number') {
        if (random() < MUTATION_RATE)
          value[i] += gaussian(random) * MUTATION_SIZE;
      } else mutate(v, random);
    });
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      const v = value[key];
      if (typeof v === 'number') {
        if (random() < MUTATION_RATE)
          value[key] = v + gaussian(random) * MUTATION_SIZE;
      } else mutate(v, random);
    }
  }
  return value;
};

const changeShape = (genome, random) => {
  const ops = Object.values(structuralMutations);
  // Try mutations in a random order until one applies.
  for (const op of ops.sort(() => random() - 0.5)) {
    if (op(genome, random)) return;
  }
};

// Two parents with the same body plan: take each leg pair, the tail, and each
// piece of the brain whole from one parent or the other, so neurons stay
// intact.
const crossover = (a, b, random) => {
  const child = clone(a);
  const from = () => (random() < 0.5 ? a : b);
  child.torso = clone(from().torso);
  child.clock = from().clock;
  child.pairs = a.pairs.map((_, i) => clone(from().pairs[i]));
  if (a.tail) child.tail = clone(from().tail);
  child.body = new Float32Array(from().body);
  child.memory = new Float32Array(from().memory);
  return child;
};

// scored: [{genome, fitness}], any order
export const nextGeneration = (scored, random) => {
  const ranked = [...scored].sort((a, b) => b.fitness - a.fitness);
  const pick = () => ranked[Math.floor(random() * PARENTS)].genome;
  const next = ranked.slice(0, ELITES).map((s) => s.genome);
  while (next.length < POPULATION) {
    const a = pick();
    const b = pick();
    const child =
      random() < 0.5 && sameShape(a, b) ? crossover(a, b, random) : clone(a);
    mutate(child, random);
    if (random() < STRUCTURE_RATE) changeShape(child, random);
    next.push(child);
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
// it was stopped early) and how many creature-seconds were simulated.
export const scorePopulation = (RAPIER, terrain, population, known) => {
  let simulated = 0;
  const run = (trial, steps) => {
    for (let i = 0; i < steps; i++) {
      trial.creature.act();
      trial.world.step();
    }
    simulated += steps * DT;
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
    if (k < KEEP) {
      run(trial, EPISODE_STEPS - check);
      trial.fitness = score(trial.creature);
    } else {
      trial.fitness = -Infinity;
    }
    trial.world.free();
  });
  return {
    scored: scored.map(({genome, fitness}) => ({genome, fitness})),
    simulated,
  };
};
