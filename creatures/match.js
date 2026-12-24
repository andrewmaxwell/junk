// A sumo match: two creatures in one physics world, each sensing the other
// where it would sense the ball in the chase. The first whose center of mass
// leaves the ring loses. After a while the ring starts to shrink, down to
// nothing, so somebody always does and nobody can win by hiding. No drawing
// here, so matches can also run headless.

import {Creature, DT, MAX_FREE_ENERGY, createWorld} from './sim.js';

// The radius was picked by running the 3 pairs of veterans 40 times each, 30 s
// in a ring that didn't shrink: at 1.6 m 98 of 120 matches ended in a ring-out,
// against 72, 67 and 55 at 2, 2.5 and 3 m.
export const RULES = {
  radius: 1.6, // m
  start: 0.96, // m from the middle, where each one starts
  hold: 6, // seconds before the ring starts to shrink
  seconds: 20, // when there's nothing left of it
};

// The ring's radius that many seconds into a match.
export const ringRadius = ({radius, hold, seconds}, time) =>
  radius * Math.min(1, Math.max(0, (seconds - time) / (seconds - hold)));

const track = (target, {x, z}) => Object.assign(target, {x, z});

// `turn` is which way across the ring they line up, in radians. Matches are
// exactly repeatable, so it's all that makes two between the same pair differ.
export const startMatch = (RAPIER, genomes, turn, rules = RULES) => {
  const world = createWorld(RAPIER);
  const marks = [0, Math.PI].map((side) => ({
    x: Math.cos(turn + side) * rules.start,
    z: Math.sin(turn + side) * rules.start,
  }));
  // targets[k] is where creature k's opponent is.
  const targets = [{...marks[1]}, {...marks[0]}];
  const creatures = genomes.map(
    (genome, k) =>
      new Creature(RAPIER, world, genome, undefined, {
        at: marks[k],
        target: targets[k],
        facing: turn + k * Math.PI + Math.PI,
        ringRadius: rules.radius,
        wrestling: true,
      }),
  );
  // Both come to rest, then stand with their centers of mass on their marks,
  // so toppling over doesn't start one closer.
  for (const creature of creatures) creature.settle();
  creatures.forEach((creature, k) => {
    const c = creature.center();
    for (const b of creature.bodies) {
      const p = b.translation();
      b.setTranslation(
        {x: p.x - c.x + marks[k].x, y: p.y, z: p.z - c.z + marks[k].z},
        true,
      );
    }
  });
  return {
    world,
    creatures,
    targets,
    rules,
    radius: rules.radius, // the ring's, now
    time: 0,
    result: undefined,
  };
};

// How far each one's center of mass is from the middle of the ring, in m.
export const distances = ({creatures}) =>
  creatures.map((creature) => {
    const {x, z} = creature.center();
    return Math.hypot(x, z);
  });

// One physics step. Once it's decided, match.result is {winner, how}, with
// winner undefined if the physics broke. It can be stepped on past the end,
// to watch the loser tumble out.
export const stepMatch = (match) => {
  const {world, creatures, targets, rules} = match;
  track(targets[0], creatures[1].center());
  track(targets[1], creatures[0].center());
  if (!match.result) match.radius = ringRadius(rules, match.time);
  for (const creature of creatures) {
    creature.ringRadius = Math.max(0.1, match.radius);
    creature.act();
  }
  world.step();
  match.time += DT;
  if (match.result) return;

  const broken = creatures.find((creature) => creature.broken);
  if (broken) {
    match.result = {how: `no contest: ${broken.broken}`};
    return;
  }
  // A shove hands energy from one to the other, but together they can't gain
  // more than their muscles put in.
  const gained = creatures[0].gained + creatures[1].gained;
  if (gained > MAX_FREE_ENERGY * Math.min(...creatures.map((c) => c.mass))) {
    match.result = {how: 'no contest: energy came from nowhere'};
    return;
  }
  const [a, b] = distances(match);
  if (Math.max(a, b) > match.radius) {
    match.result = {winner: a < b ? 0 : 1, how: 'ring out'};
  }
};
