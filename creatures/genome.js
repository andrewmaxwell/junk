// A creature's genes: its body plan, and the brain wiring that goes with it.
//
// The body is a box torso with 1 to 4 mirrored pairs of legs and maybe a
// tail. Each leg has 1 to 3 segments joined by hinges that swing forward and
// back. Every number gene is roughly -1..1 and is turned into a size or
// position when the body is built (see bodyPlan in sim.js).
//
// Each leg carries its own wiring: how its joint angles and its foot feed the
// hidden neurons, and how the hidden neurons drive its joints. So when a
// mutation duplicates a pair of legs, the new legs start out moving like the
// old ones, much as duplicated genes do in real animals.

import {gaussian} from './random.js';

export const HIDDEN = 16;
// tilt (3), speed (3), spin (3), clock (2), constant (1)
export const BODY_SENSES = 12;
export const MAX_PAIRS = 4;
export const MAX_SEGMENTS = 3;
export const MAX_TAIL = 3;

// About how many inputs a hidden neuron has, for scaling first weights.
const TYPICAL_INPUTS = 30;

const weights = (random, length, scale) =>
  Float32Array.from({length}, () => gaussian(random) * scale);

const jointWiring = (random) => ({
  in: weights(random, HIDDEN, 1 / Math.sqrt(TYPICAL_INPUTS)),
  // Small at first, so new creatures stand and twitch rather than collapse.
  out: weights(random, HIDDEN + 1, 0.3 / Math.sqrt(HIDDEN + 1)),
});

const segment = (random) => ({
  length: random() * 2 - 1,
  thickness: random() * 2 - 1,
  // Which way the joint above this segment bends, for knees and ankles.
  bend: random() < 0.7 ? -1 : 1,
});

const legPair = (random, at, segmentCount) => {
  const segments = Array.from({length: segmentCount}, () => segment(random));
  const side = () => ({
    joints: segments.map(() => jointWiring(random)),
    foot: weights(random, HIDDEN, 1 / Math.sqrt(TYPICAL_INPUTS)),
  });
  return {at, segments, left: side(), right: side()};
};

const tail = (random, segmentCount) => {
  const segments = Array.from({length: segmentCount}, () => segment(random));
  return {segments, joints: segments.map(() => jointWiring(random))};
};

const pick = (random, weightsByCount) => {
  let r = random() * weightsByCount.reduce((a, b) => a + b);
  for (let i = 0; i < weightsByCount.length; i++) {
    r -= weightsByCount[i];
    if (r < 0) return i + 1;
  }
  return weightsByCount.length;
};

// A random body plan with a random brain.
export const randomGenome = (random) => {
  const pairs = pick(random, [0.15, 0.35, 0.3, 0.2]);
  return {
    torso: {
      length: random() * 2 - 1,
      width: random() * 2 - 1,
      height: random() * 2 - 1,
    },
    clock: random() * 2 - 1,
    pairs: Array.from({length: pairs}, (_, i) =>
      legPair(
        random,
        pairs === 1 ? 0 : 0.9 - (1.8 * i) / (pairs - 1),
        pick(random, [0.3, 0.45, 0.25]),
      ),
    ),
    tail: random() < 0.4 ? tail(random, pick(random, [0.5, 0.3, 0.2])) : null,
    body: weights(random, HIDDEN * BODY_SENSES, 1 / Math.sqrt(TYPICAL_INPUTS)),
    memory: weights(random, HIDDEN * HIDDEN, 0.1 / Math.sqrt(HIDDEN)),
  };
};

export const clone = (genome) => structuredClone(genome);

// The same body with a fresh random brain, and slightly different
// proportions. Islands start from one body plan this way.
export const rewire = (genome, random) => {
  const fresh = randomGenome(random);
  const child = clone(genome);
  const nudge = (v) => v + gaussian(random) * 0.1;
  child.torso.length = nudge(child.torso.length);
  child.torso.width = nudge(child.torso.width);
  child.torso.height = nudge(child.torso.height);
  child.clock = fresh.clock;
  child.body = fresh.body;
  child.memory = fresh.memory;
  const rewireLeg = (leg) => {
    for (const j of leg.joints) Object.assign(j, jointWiring(random));
    leg.foot = weights(random, HIDDEN, 1 / Math.sqrt(TYPICAL_INPUTS));
  };
  for (const pair of child.pairs) {
    for (const s of pair.segments) {
      s.length = nudge(s.length);
      s.thickness = nudge(s.thickness);
    }
    rewireLeg(pair.left);
    rewireLeg(pair.right);
  }
  if (child.tail) {
    for (const j of child.tail.joints) Object.assign(j, jointWiring(random));
  }
  return child;
};

// The body plan as a short label, like "6 legs, tail".
export const describe = (genome) => {
  const legs = genome.pairs.length * 2;
  const segments = genome.pairs.map((p) => p.segments.length);
  const jointed =
    Math.min(...segments) === Math.max(...segments)
      ? ` ${segments[0]}-part`
      : '';
  return `${legs}${jointed} legs${genome.tail ? ', tail' : ''}`;
};

// A plain four-legged body with a brain that does nothing, for tests.
export const quadruped = () => {
  const zeros = (n) => new Float32Array(n);
  const leg = () => ({
    joints: [0, 1].map(() => ({in: zeros(HIDDEN), out: zeros(HIDDEN + 1)})),
    foot: zeros(HIDDEN),
  });
  const pair = (at) => ({
    at,
    segments: [0, 1].map(() => ({length: 0, thickness: 0, bend: -1})),
    left: leg(),
    right: leg(),
  });
  return {
    torso: {length: 0, width: 0, height: 0},
    clock: 0,
    pairs: [pair(0.9), pair(-0.9)],
    tail: null,
    body: zeros(HIDDEN * BODY_SENSES),
    memory: zeros(HIDDEN * HIDDEN),
  };
};

// Structural changes, used by evolve.js. Each returns false if it can't apply.
export const structuralMutations = {
  // Copy a pair of legs, wiring and all, to a nearby spot on the torso.
  duplicatePair(genome, random) {
    if (genome.pairs.length >= MAX_PAIRS) return false;
    const source = genome.pairs[Math.floor(random() * genome.pairs.length)];
    const copy = clone(source);
    copy.at = Math.max(-1, Math.min(1, source.at + gaussian(random) * 0.5));
    genome.pairs.push(copy);
    genome.pairs.sort((a, b) => b.at - a.at);
    return true;
  },
  removePair(genome, random) {
    if (genome.pairs.length <= 1) return false;
    genome.pairs.splice(Math.floor(random() * genome.pairs.length), 1);
    return true;
  },
  // Add a segment to the end of a pair's legs, copying the last one.
  growSegment(genome, random) {
    const pair = genome.pairs[Math.floor(random() * genome.pairs.length)];
    if (pair.segments.length >= MAX_SEGMENTS) return false;
    pair.segments.push(clone(pair.segments.at(-1)));
    for (const side of [pair.left, pair.right]) {
      side.joints.push(clone(side.joints.at(-1)));
    }
    return true;
  },
  shrinkSegment(genome, random) {
    const pair = genome.pairs[Math.floor(random() * genome.pairs.length)];
    if (pair.segments.length <= 1) return false;
    pair.segments.pop();
    for (const side of [pair.left, pair.right]) side.joints.pop();
    return true;
  },
  growTail(genome, random) {
    if (!genome.tail) {
      genome.tail = tail(random, 1);
      return true;
    }
    if (genome.tail.segments.length >= MAX_TAIL) return false;
    genome.tail.segments.push(clone(genome.tail.segments.at(-1)));
    genome.tail.joints.push(clone(genome.tail.joints.at(-1)));
    return true;
  },
  shrinkTail(genome) {
    if (!genome.tail) return false;
    genome.tail.segments.pop();
    genome.tail.joints.pop();
    if (!genome.tail.segments.length) genome.tail = null;
    return true;
  },
};

// Whether two genomes have the same body plan, so they can be crossed.
export const sameShape = (a, b) =>
  a.pairs.length === b.pairs.length &&
  a.pairs.every((p, i) => p.segments.length === b.pairs[i].segments.length) &&
  (a.tail?.segments.length ?? 0) === (b.tail?.segments.length ?? 0);

// ---------- Sharing ----------

// A genome as a short URL-safe string, bit for bit, so a shared creature moves
// exactly as it did for whoever shared it. Rounding the weights would not do:
// a gait is chaotic, and a creature with weights a millionth off can fall over
// where the original walked. Body genes are stored as 64-bit numbers (that's
// what mutation makes them) and brain weights as 32-bit, as they're kept.
const FORMAT = 1;

export const encode = (genome) => {
  const shape = [
    FORMAT,
    genome.pairs.length,
    ...genome.pairs.map((p) => p.segments.length),
    genome.tail?.segments.length ?? 0,
  ];
  const segmentGenes = (s) => [s.length, s.thickness, s.bend];
  const doubles = [
    genome.torso.length,
    genome.torso.width,
    genome.torso.height,
    genome.clock,
    ...genome.pairs.flatMap((p) => [p.at, ...p.segments.flatMap(segmentGenes)]),
    ...(genome.tail?.segments.flatMap(segmentGenes) ?? []),
  ];
  const joint = (j) => [...j.in, ...j.out];
  const side = (s) => [...s.joints.flatMap(joint), ...s.foot];
  const floats = [
    ...genome.body,
    ...genome.memory,
    ...genome.pairs.flatMap((p) => [...side(p.left), ...side(p.right)]),
    ...(genome.tail?.joints.flatMap(joint) ?? []),
  ];
  // The shape bytes come first, padded so the numbers after them line up.
  const head = Math.ceil(shape.length / 8) * 8;
  const bytes = new Uint8Array(head + doubles.length * 8 + floats.length * 4);
  bytes.set(shape);
  new Float64Array(bytes.buffer, head, doubles.length).set(doubles);
  new Float32Array(bytes.buffer, head + doubles.length * 8).set(floats);
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// The inverse of encode. Throws on anything that isn't a genome.
export const decode = (text) => {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const [format, pairCount] = bytes;
  if (format !== FORMAT) throw new Error('not a creature this page knows');
  if (!(pairCount >= 1 && pairCount <= MAX_PAIRS)) throw new Error('bad legs');
  const segmentCounts = [...bytes.subarray(2, 2 + pairCount)];
  const tailCount = bytes[2 + pairCount];
  if (
    segmentCounts.some((n) => !(n >= 1 && n <= MAX_SEGMENTS)) ||
    tailCount > MAX_TAIL
  ) {
    throw new Error('bad body plan');
  }
  const head = Math.ceil((3 + pairCount) / 8) * 8;
  const segmentTotal = segmentCounts.reduce((a, b) => a + b, 0) + tailCount;
  const doubleCount = 4 + pairCount + segmentTotal * 3;
  // One joint per segment. Leg joints come in left and right copies; tail
  // joints don't.
  const legJoints = segmentTotal - tailCount;
  const expected =
    HIDDEN * BODY_SENSES +
    HIDDEN * HIDDEN +
    (2 * legJoints + tailCount) * (2 * HIDDEN + 1) +
    pairCount * 2 * HIDDEN;
  if (bytes.length !== head + doubleCount * 8 + expected * 4) {
    throw new Error('wrong length');
  }
  const doubles = new Float64Array(bytes.buffer, head, doubleCount);
  const floats = new Float32Array(bytes.buffer, head + doubleCount * 8);
  if (![...doubles, ...floats].every(Number.isFinite)) {
    throw new Error('bad numbers');
  }
  let d = 0;
  let f = 0;
  const take = (n) => floats.slice(f, (f += n));
  const segment = () => ({
    length: doubles[d++],
    thickness: doubles[d++],
    bend: doubles[d++],
  });
  const torso = {
    length: doubles[d++],
    width: doubles[d++],
    height: doubles[d++],
  };
  const clock = doubles[d++];
  const pairs = segmentCounts.map((n) => ({
    at: doubles[d++],
    segments: Array.from({length: n}, segment),
  }));
  const tailSegments = Array.from({length: tailCount}, segment);
  const body = take(HIDDEN * BODY_SENSES);
  const memory = take(HIDDEN * HIDDEN);
  const joint = () => ({in: take(HIDDEN), out: take(HIDDEN + 1)});
  const side = (n) => ({
    joints: Array.from({length: n}, joint),
    foot: take(HIDDEN),
  });
  for (const pair of pairs) {
    pair.left = side(pair.segments.length);
    pair.right = side(pair.segments.length);
  }
  return {
    torso,
    clock,
    pairs,
    tail: tailCount
      ? {segments: tailSegments, joints: tailSegments.map(joint)}
      : null,
    body,
    memory,
  };
};
