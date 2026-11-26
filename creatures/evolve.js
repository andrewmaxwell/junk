// A simple genetic algorithm: keep the best few unchanged, and fill the rest
// of the population with mutated children of the top quarter.

import {gaussian, randomGenome} from './sim.js';

export const POPULATION = 48;
const ELITES = 4;
const PARENTS = 12;
const MUTATION_RATE = 0.1; // chance each gene changes
const MUTATION_SIZE = 0.3;

export const randomPopulation = (random) =>
  Array.from({length: POPULATION}, () => randomGenome(random));

const crossover = (a, b, random) => {
  // Take a run of genes from each parent, so neurons tend to stay whole.
  const child = new Float32Array(a);
  const start = Math.floor(random() * a.length);
  const end = start + Math.floor(random() * (a.length - start));
  child.set(b.subarray(start, end), start);
  return child;
};

const mutate = (genome, random) => {
  for (let i = 0; i < genome.length; i++) {
    if (random() < MUTATION_RATE) genome[i] += gaussian(random) * MUTATION_SIZE;
  }
  return genome;
};

// scored: [{genome, fitness}], any order
export const nextGeneration = (scored, random) => {
  const ranked = [...scored].sort((a, b) => b.fitness - a.fitness);
  const pick = () => ranked[Math.floor(random() * PARENTS)].genome;
  const next = ranked.slice(0, ELITES).map((s) => s.genome);
  while (next.length < POPULATION) {
    const child =
      random() < 0.5
        ? crossover(pick(), pick(), random)
        : new Float32Array(pick());
    next.push(mutate(child, random));
  }
  return next;
};
