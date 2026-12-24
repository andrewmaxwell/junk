// A creature's genes: a tree of body parts, and the brain wiring that goes
// with them.
//
// Each part is a box, capsule, ball or cylinder of its own size. It grows out
// of some spot on its parent's surface, turned a little, and swings on a
// hinge about an axis of its own (or is fused solid to its parent). A part can
// repeat, each copy growing from the tip of the last, which makes spines,
// tails and tentacles, and it can be mirrored, which copies it and everything
// below it to the other side of its parent. Any part can have children.
//
// Number genes are roughly -1..1; body.js turns them into sizes and angles.
// Every copy of a part (from repeats and mirrors, here and in its ancestors)
// carries its own brain wiring, so mirrored legs can learn to move out of
// step. When a part is copied, its copies start out wired like it, much as
// duplicated genes do in real animals.

import {gaussian} from './random.js';

export const HIDDEN = 16;
// tilt (3), speed (3), spin (3), target direction (3) and distance (1),
// clock (2), constant (1)
export const BODY_SENSES = 16;
// Wrestlers (genomes with a `ring`) also sense which way the middle of the
// sumo ring is and how far, as one vector (3).
export const RING_SENSES = 3;
export const SHAPES = ['box', 'capsule', 'ball', 'cylinder'];
export const MAX_PARTS = 20; // counting every copy
export const MAX_REPEAT = 5;
const MAX_CHILDREN = 4;

// Brain weights are kept as 32-bit floats, written as plain numbers, so a
// genome survives JSON exactly.
const f32 = Math.fround;
const TYPICAL_INPUTS = 30; // about how many inputs a hidden neuron has
const weights = (random, length, scale) =>
  Array.from({length}, () => f32(gaussian(random) * scale));

// One copy of a part's wiring: how its joint angle and its touch feed the
// hidden neurons, and how the hidden neurons drive its joint.
const copyWiring = (random) => ({
  angle: weights(random, HIDDEN, 1 / Math.sqrt(TYPICAL_INPUTS)),
  touch: weights(random, HIDDEN, 1 / Math.sqrt(TYPICAL_INPUTS)),
  // Small at first, so new creatures twitch rather than thrash.
  out: weights(random, HIDDEN + 1, 0.3 / Math.sqrt(HIDDEN + 1)),
});

// Wiring for a part that grows on an evolved creature: it senses nothing and
// holds its joint at rest, so the brain carries on as before until evolution
// finds a use for it. Random wiring scrambled the whole brain, so new parts
// almost never survived.
const silentWiring = () => ({
  angle: Array(HIDDEN).fill(0),
  touch: Array(HIDDEN).fill(0),
  out: Array(HIDDEN + 1).fill(0),
});

const gene = (random) => random() * 2 - 1;
const genes = (random, n) => Array.from({length: n}, () => gene(random));

const randomPart = (random) => ({
  shape: SHAPES[Math.floor(random() * SHAPES.length)],
  size: genes(random, 3), // length, width, depth
  at: genes(random, 3), // where on the parent: a direction from its center
  turn: genes(random, 3), // how it's turned from pointing straight out
  axis: genes(random, 3), // hinge axis, in its own frame
  rest: gene(random), // the angle its muscle holds when relaxed
  range: gene(random), // how far it can swing either way
  taper: gene(random), // how each repeated copy grows or shrinks
  repeat: random() < 0.25 ? 2 + Math.floor(random() * 3) : 1,
  mirror: random() < 0.5,
  rigid: random() < 0.1,
  children: [],
  wiring: [], // one per copy, filled in by fitWiring
});

// Every part with its parent, root first.
export const allParts = (genome) => {
  const list = [];
  const walk = (part, parent) => {
    list.push({part, parent});
    for (const child of part.children) walk(child, part);
  };
  walk(genome.root, null);
  return list;
};

// How many copies of each part the body has. A part grows from the last of
// its parent's repeats, once per copy of that (so once per mirror image up
// the tree), and then makes its own repeats and mirror image. Repeats and
// mirrors mean nothing on the root.
export const copies = (genome) => {
  const tips = new Map(); // how many places its children grow from
  const counts = new Map();
  for (const {part, parent} of allParts(genome)) {
    const branches = parent ? tips.get(parent) * (part.mirror ? 2 : 1) : 1;
    tips.set(part, branches);
    counts.set(part, parent ? branches * part.repeat : 1);
  }
  return counts;
};

// Give every copy of every part its wiring: new copies are wired like the
// last existing copy (or freshly, if there's none), extra wiring is dropped.
// `fresh` wires a part that has none yet.
export const fitWiring = (genome, random, fresh = copyWiring) => {
  for (const [part, count] of copies(genome)) {
    while (part.wiring.length < count) {
      part.wiring.push(
        part.wiring.length
          ? structuredClone(part.wiring.at(-1))
          : fresh(random),
      );
    }
    part.wiring.length = count;
  }
  return genome;
};

export const partCount = (genome) =>
  [...copies(genome).values()].reduce((a, b) => a + b, 0);

// A random body: a root and a handful of parts hung off random places on
// it and on each other, one at a time, keeping only parts that leave a body
// `canBuild` accepts.
export const randomGenome = (random, canBuild) => {
  let genome = {
    root: {...randomPart(random), repeat: 1, mirror: false},
    clock: gene(random),
    body: weights(random, HIDDEN * BODY_SENSES, 1 / Math.sqrt(TYPICAL_INPUTS)),
    memory: weights(random, HIDDEN * HIDDEN, 0.1 / Math.sqrt(HIDDEN)),
  };
  fitWiring(genome, random);
  const target = 1 + Math.floor(random() * 8);
  for (let k = 0; k < target * 4 && allParts(genome).length <= target; k++) {
    const grown = structuredClone(genome);
    if (!structuralMutations.addPart(grown, random)) continue;
    fitWiring(grown, random);
    if (canBuild(grown)) genome = grown;
  }
  return genome;
};

// A chaser's genome turned into a wrestler's: it can sense the ring, but
// ignores it until evolution finds a use for it.
export const toWrestler = (genome) => ({
  ...genome,
  ring: Array(HIDDEN * RING_SENSES).fill(0),
});

// The same body with a fresh random brain. Islands start from one body this
// way.
export const rewire = (genome, random) => {
  const child = structuredClone(genome);
  for (const {part} of allParts(child)) part.wiring = [];
  child.clock = gene(random);
  child.body = weights(
    random,
    HIDDEN * BODY_SENSES,
    1 / Math.sqrt(TYPICAL_INPUTS),
  );
  child.memory = weights(random, HIDDEN * HIDDEN, 0.1 / Math.sqrt(HIDDEN));
  return fitWiring(child, random);
};

// ---------- Mutation ----------

// Each child changes a handful of numbers: usually a few, sometimes a few
// dozen (spread evenly on a log scale from 1 to MAX_CHANGES). Changing a
// tenth of every number, as this once did, changed 70-100 at a time, and the
// typical child of a champion lost most of its distance: 1 in 240 beat its
// parent.
const MAX_CHANGES = 40;
const MUTATION_SIZE = 0.3;

// Change numbers here and there: body genes and brain weights alike.
export const mutateNumbers = (genome, random) => {
  // Every list of numbers, and whether it holds 32-bit brain weights.
  const lists = [];
  for (const {part} of allParts(genome)) {
    lists.push([part.size], [part.at], [part.turn], [part.axis]);
    lists.push([[part.rest, part.range, part.taper], false, part]);
    for (const w of part.wiring) {
      lists.push([w.angle, true], [w.touch, true], [w.out, true]);
    }
  }
  const clock = [genome.clock];
  lists.push([clock], [genome.body, true], [genome.memory, true]);
  if (genome.ring) lists.push([genome.ring, true]);
  const total = lists.reduce((sum, [list]) => sum + list.length, 0);
  const changes = Math.floor(Math.exp(random() * Math.log(MAX_CHANGES + 1)));
  for (let c = 0; c < changes; c++) {
    let n = Math.floor(random() * total);
    const entry = lists.find(([list]) => (n -= list.length) < 0);
    const [list, weight] = entry;
    const i = n + list.length;
    const v = list[i] + gaussian(random) * MUTATION_SIZE;
    list[i] = weight ? f32(v) : v;
  }
  for (const [list, , part] of lists) {
    if (part) [part.rest, part.range, part.taper] = list;
  }
  [genome.clock] = clock;
  return genome;
};

const pick = (random, list) => list[Math.floor(random() * list.length)];
const limbs = (genome) => allParts(genome).filter((p) => p.parent);

// Changes to the body plan. Each returns false if it can't apply. They can
// produce bodies that can't be built (too many parts, parts overlapping);
// evolve.js checks and tries again.
export const structuralMutations = {
  addPart(genome, random) {
    const {part} = pick(random, allParts(genome));
    if (part.children.length >= MAX_CHILDREN) return false;
    part.children.push(randomPart(random));
    return true;
  },
  removePart(genome, random) {
    const list = limbs(genome);
    if (!list.length) return false;
    const {part, parent} = pick(random, list);
    parent.children.splice(parent.children.indexOf(part), 1);
    return true;
  },
  // Copy a limb, everything below it and its wiring, to another spot.
  copyPart(genome, random) {
    const list = limbs(genome);
    if (!list.length) return false;
    const {part} = pick(random, list);
    const {part: host} = pick(random, allParts(genome));
    if (host.children.length >= MAX_CHILDREN) return false;
    const copy = structuredClone(part);
    copy.at = genes(random, 3);
    host.children.push(copy);
    return true;
  },
  reshape(genome, random) {
    const {part} = pick(random, allParts(genome));
    part.shape = pick(
      random,
      SHAPES.filter((s) => s !== part.shape),
    );
    return true;
  },
  repeatMore(genome, random) {
    const list = limbs(genome).filter((p) => p.part.repeat < MAX_REPEAT);
    if (!list.length) return false;
    pick(random, list).part.repeat++;
    return true;
  },
  repeatLess(genome, random) {
    const list = limbs(genome).filter((p) => p.part.repeat > 1);
    if (!list.length) return false;
    pick(random, list).part.repeat--;
    return true;
  },
  toggleMirror(genome, random) {
    const list = limbs(genome);
    if (!list.length) return false;
    const {part} = pick(random, list);
    part.mirror = !part.mirror;
    return true;
  },
  toggleRigid(genome, random) {
    const list = limbs(genome);
    if (!list.length) return false;
    const {part} = pick(random, list);
    part.rigid = !part.rigid;
    return true;
  },
};

// Apply one structural change that applies, picked at random.
export const changeShape = (genome, random) => {
  const ops = Object.values(structuralMutations);
  for (let tries = 0; tries < 10; tries++) {
    if (pick(random, ops)(genome, random)) break;
  }
  return fitWiring(genome, random, silentWiring);
};

// ---------- Labels ----------

// The body plan in a few words, like "9 parts, 6 joints".
export const describe = (genome) => {
  let parts = 0;
  let joints = 0;
  for (const [part, count] of copies(genome)) {
    parts += count;
    if (part !== genome.root && !part.rigid) joints += count;
  }
  return `${parts} part${parts === 1 ? '' : 's'}, ${joints} joint${joints === 1 ? '' : 's'}`;
};

// ---------- Sharing ----------

// A genome as a short URL-safe string: its JSON, deflated. JSON keeps every
// number exactly, which matters: a gait is chaotic enough that a creature
// with weights a millionth off can fall where the original walked.
const toBase64Url = (bytes) => {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromBase64Url = (text) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
    c.charCodeAt(0),
  );
const pipe = async (bytes, stream) =>
  new Uint8Array(
    await new Response(
      new Blob([bytes]).stream().pipeThrough(stream),
    ).arrayBuffer(),
  );

export const encode = async (genome) =>
  toBase64Url(
    await pipe(
      new TextEncoder().encode(JSON.stringify(genome)),
      new CompressionStream('deflate-raw'),
    ),
  );

// The inverse of encode. Throws on anything that isn't a whole genome.
export const decode = async (text) => {
  const bytes = await pipe(
    fromBase64Url(text),
    new DecompressionStream('deflate-raw'),
  );
  const genome = JSON.parse(new TextDecoder().decode(bytes));
  check(genome);
  return genome;
};

// Throws unless a genome has every gene, in range, with wiring for every
// copy. For genomes from links and saves, which could be anything.
export const check = (genome) => {
  const numbers = (list, length) => {
    if (
      !Array.isArray(list) ||
      list.length !== length ||
      !list.every(Number.isFinite)
    ) {
      throw new Error('bad genes');
    }
  };
  if (!genome?.root) throw new Error('no body');
  numbers(genome.body, HIDDEN * BODY_SENSES);
  numbers(genome.memory, HIDDEN * HIDDEN);
  if (genome.ring) numbers(genome.ring, HIDDEN * RING_SENSES);
  numbers([genome.clock], 1);
  for (const {part} of allParts(genome)) {
    if (!SHAPES.includes(part.shape)) throw new Error('bad shape');
    for (const key of ['size', 'at', 'turn', 'axis']) numbers(part[key], 3);
    numbers([part.rest, part.range, part.taper], 3);
    if (
      !(Number.isInteger(part.repeat) && part.repeat >= 1) ||
      part.repeat > MAX_REPEAT ||
      typeof part.mirror !== 'boolean' ||
      typeof part.rigid !== 'boolean' ||
      !Array.isArray(part.children) ||
      part.children.length > MAX_CHILDREN
    ) {
      throw new Error('bad body plan');
    }
  }
  if (partCount(genome) > MAX_PARTS) throw new Error('too many parts');
  for (const [part, count] of copies(genome)) {
    if (part.wiring?.length !== count) throw new Error('bad wiring');
    for (const w of part.wiring) {
      numbers(w.angle, HIDDEN);
      numbers(w.touch, HIDDEN);
      numbers(w.out, HIDDEN + 1);
    }
  }
};
