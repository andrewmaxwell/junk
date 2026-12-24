// Breeding wrestlers. Each stable keeps its own population, bred exactly as
// the chasers are (evolve.js), but judged by fighting. Everyone in a
// generation meets the same opponents: some are the other stables' current
// champions, the rest old champions, so that nobody can win by countering
// only the latest fashion and forgetting how to beat the last one.

import {nextGeneration, POPULATION, PARENTS} from './evolve.js';
import {RULES, startMatch, stepMatch} from './match.js';
import {bodyProblem} from './sim.js';
import {buildPlan} from './body.js';
import {changeShape, mutateNumbers, toWrestler} from './genome.js';
import {makeRandom} from './random.js';

// The weight class, in kg. Without one, stables shrank to mites of 1-3 kg that
// were hard to get hold of and waited for the other to step out.
const LIGHTEST = 10;
const HEAVIEST = 50;
const problem = (RAPIER, genome) => {
  const mass = buildPlan(genome).parts?.reduce((sum, p) => sum + p.mass, 0);
  if (mass < LIGHTEST || mass > HEAVIEST) return 'outside the weight class';
  return bodyProblem(RAPIER, genome);
};

const BOUTS = 6; // per creature and generation
const CURRENT = 3; // of those, how many are against current champions
const FIRST = 2; // bouts everyone gets
const KEEP = 14; // how many of the population go on to the rest

// Fights one match to the end. Returns its result and how long it took.
export const fight = (RAPIER, genomes, turn, rules = RULES) => {
  const match = startMatch(RAPIER, genomes, turn, rules);
  while (!match.result) stepMatch(match);
  match.world.free();
  return {...match.result, time: match.time};
};

// What a match was worth to creature `k`: 1 to 2 points for a win, the sooner
// the better.
export const points = ({winner, time}, k, rules = RULES) =>
  winner === k ? 2 - time / rules.seconds : 0;

const pick = (random, list) => list[Math.floor(random() * list.length)];

// This generation's opponents and which way across the ring each bout is.
// `current` and `past` are lists of genomes.
export const drawBouts = (random, current, past) => {
  const rest = [...current];
  const bouts = Array.from({length: BOUTS}, (_, k) => {
    const genome =
      k < CURRENT && rest.length
        ? rest.splice(Math.floor(random() * rest.length), 1)[0]
        : pick(random, past);
    return {genome, turn: random() * Math.PI * 2};
  });
  // Mixed up, so the first bouts aren't always the current champions.
  for (let i = bouts.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [bouts[i], bouts[j]] = [bouts[j], bouts[i]];
  }
  return bouts;
};

// Everyone fights the first bouts, and the best so far fight the rest.
// Returns every genome with its fitness, the average points per bout.
export const scoreStable = (RAPIER, population, bouts) => {
  const run = (entry, list) => {
    for (const {genome, turn} of list) {
      const result = fight(RAPIER, [entry.genome, genome], turn);
      entry.total += points(result, 0);
    }
  };
  const entries = population.map((genome) => ({genome, total: 0}));
  for (const entry of entries) run(entry, bouts.slice(0, FIRST));
  // Sorting keeps the order of equals, and last generation's best come first.
  const ranked = [...entries].sort((a, b) => b.total - a.total);
  for (const entry of ranked.slice(0, KEEP)) run(entry, bouts.slice(FIRST));
  return entries.map((entry) => ({
    genome: entry.genome,
    fitness:
      ranked.indexOf(entry) < KEEP ? entry.total / bouts.length : -Infinity,
  }));
};

// A new stable: its founder, and copies with a few numbers changed.
export const foundStable = (RAPIER, founder, random) =>
  Array.from({length: POPULATION}, (_, i) => {
    if (!i) return founder;
    const child = mutateNumbers(structuredClone(founder), random);
    return problem(RAPIER, child) ? structuredClone(founder) : child;
  });

// The same creature with `changes` changes to its body plan.
export const reshaped = (RAPIER, genome, changes, random) => {
  let result = genome;
  for (let done = 0, tries = 0; done < changes && tries < 200; tries++) {
    const next = changeShape(structuredClone(result), random);
    if (problem(RAPIER, next)) continue;
    result = next;
    done++;
  }
  return result;
};

// Where every stable starts: the veterans of the chase, who can already move
// and steer, then the same three again with bodies changed at random.
export const STABLES = 6;
export const makeFounders = (RAPIER, veterans, random) =>
  Array.from({length: STABLES}, (_, k) =>
    reshaped(
      RAPIER,
      toWrestler(veterans[k % veterans.length]),
      Math.floor(k / veterans.length) * 2,
      random,
    ),
  );

const MEMORY = 120; // past champions a stable trains against

// Runs a stable for good, calling `post` with each generation's champion.
// `parents` and `past` carry on from saved progress. Returns a function that
// tells it about a champion, its own included.
export const runStable = (
  RAPIER,
  {stable, seed, founders, champions, past = [], parents, generation = 0},
  post,
) => {
  const random = makeRandom(seed);
  const rivals = [...(champions ?? founders)];
  const memory = [...founders, ...past];
  let population = parents
    ? nextGeneration(RAPIER, parents, random, problem)
    : foundStable(RAPIER, founders[stable], random);

  const loop = async () => {
    for (; ; generation++) {
      const others = rivals.filter((_, k) => k !== stable);
      const bouts = drawBouts(random, others, memory);
      const scored = scoreStable(RAPIER, population, bouts);
      const ranked = [...scored].sort((a, b) => b.fitness - a.fitness);
      const [best] = ranked;
      // An exam that breeding never sees: once against every founder.
      const wins = founders.filter(
        (founder) =>
          fight(RAPIER, [best.genome, founder], random() * Math.PI * 2)
            .winner === 0,
      ).length;
      post({
        stable,
        generation,
        genome: best.genome,
        parents: ranked.slice(0, PARENTS),
        exam: wins / founders.length,
      });
      population = nextGeneration(RAPIER, scored, random, problem);
      // Let news of the other stables in.
      await new Promise((resolve) => setTimeout(resolve));
    }
  };
  loop();

  return ({stable: from, genome}) => {
    rivals[from] = genome;
    // Once full, a new champion takes a random old one's place.
    if (memory.length < MEMORY) memory.push(genome);
    else memory[Math.floor(random() * MEMORY)] = genome;
  };
};
