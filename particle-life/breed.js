// How a quilt breeds itself: the dullest patch is replaced by a changed copy
// of a lively one, over and over.

import {distance, mutate, randomLaw} from './laws.js';

/**
 * How much a patch looks like it has creatures: how fast particles move (as a
 * fraction of the radius per step), times how much of that motion is whole
 * cells of particles moving together rather than jiggling in place, times how
 * clumped they are. Calibrated by eye on about 130 random worlds: the dullest
 * froth scores under 0.005, and worlds full of swimmers over 0.015.
 */
export const lifeScore = ({speed, together, clumping}) =>
  speed * together * Math.min(clumping, 6);

/**
 * Life scores, shared between patches with similar laws. Without this, one
 * good law's descendants take over and every patch ends up looking the same.
 */
export const fitness = (laws, scores) =>
  laws.map(
    (law, i) =>
      scores[i] /
      laws.reduce(
        (crowd, other) => crowd + Math.max(0, 1 - distance(law, other) / 0.3),
        0,
      ),
  );

/**
 * Picks the dullest patch of `eligible` and a law for it: usually a changed
 * copy of one of the four fittest, sometimes a stranger.
 */
export const breed = (laws, scores, eligible, minReach, random) => {
  const fit = fitness(laws, scores);
  const patch = eligible.reduce((worst, i) =>
    fit[i] < fit[worst] ? i : worst,
  );
  const parents = [...laws.keys()]
    .filter((i) => i !== patch)
    .sort((i, j) => fit[j] - fit[i])
    .slice(0, 4);
  const numColors = Math.sqrt(laws[0].a.length);
  const law =
    random() < 0.15
      ? randomLaw(numColors, minReach, random)
      : mutate(laws[parents[Math.floor(random() * 4)]], 0.6, minReach, random);
  return {patch, law};
};
