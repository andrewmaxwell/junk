// A sumo match: two creatures in one physics world, each sensing the other
// where it would sense the ball in the chase. The first whose center of mass
// leaves the ring loses. When time runs out, whoever is closer to the middle
// wins. No drawing here, so matches can also run headless.

import {Creature, DT, createWorld} from './sim.js';

// Picked by running the 3 pairs of veterans 40 times each: at a 1.6 m radius
// 98 of 120 matches ended in a ring-out, typically after 10-15 s, against 72,
// 67 and 55 at 2, 2.5 and 3 m. The field is flat for 4 m around the middle.
export const RULES = {
  radius: 1.6, // m
  start: 0.96, // m from the middle, where each one starts
  seconds: 30,
};

const track = (target, {x, z}) => Object.assign(target, {x, z});

// `turn` is which way across the ring they line up, in radians. Matches are
// exactly repeatable, so it's all that makes two between the same pair differ.
export const startMatch = (RAPIER, terrain, genomes, turn, rules = RULES) => {
  const world = createWorld(RAPIER, terrain);
  const marks = [0, Math.PI].map((side) => ({
    x: Math.cos(turn + side) * rules.start,
    z: Math.sin(turn + side) * rules.start,
  }));
  // targets[k] is where creature k's opponent is.
  const targets = [{...marks[1]}, {...marks[0]}];
  const creatures = genomes.map(
    (genome, k) =>
      new Creature(RAPIER, world, genome, terrain, {
        at: marks[k],
        target: targets[k],
        facing: turn + k * Math.PI + Math.PI,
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
  return {world, creatures, targets, rules, time: 0, result: undefined};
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
  for (const creature of creatures) creature.act();
  world.step();
  match.time += DT;
  if (match.result) return;

  const broken = creatures.find((creature) => creature.broken);
  if (broken) {
    match.result = {how: `no contest: ${broken.broken}`};
    return;
  }
  const [a, b] = distances(match);
  const closer = a < b ? 0 : 1;
  if (Math.max(a, b) > rules.radius) {
    match.result = {winner: closer, how: 'ring out'};
  } else if (match.time >= rules.seconds) {
    match.result = {winner: closer, how: 'closer to the middle'};
  }
};
