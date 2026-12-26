// node test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {breed, fitness} from './breed.js';
import {
  findCreature,
  innerForces,
  mostLopsided,
  obeyThirdLaw,
  pairForce,
} from './creature.js';
import {
  decode,
  distance,
  encode,
  makeRandom,
  mutate,
  numPatches,
  patchAt,
  patchDistance,
  randomLaw,
} from './laws.js';
import {presets} from './presets.js';

const random = makeRandom(1);
const physics = {core: 0.3, repulsion: 5};
const quilt = (n) =>
  Array.from({length: numPatches}, () => randomLaw(n, 0.5, random));

test('a link brings back exactly the same quilt', () => {
  for (const n of [1, 4, 6, 8]) {
    const laws = quilt(n);
    assert.deepEqual(decode(encode(laws), n), laws);
  }
  assert.equal(decode('AAAA', 8), null);
  assert.equal(decode(encode(quilt(4)).replace(/^./, '!'), 4), null);
});

test('mutants stay in range and close to their parent', () => {
  const law = randomLaw(8, 0.5, random);
  const child = mutate(law, 0.6, 0.5, random);
  assert.ok(child.a.every((v) => v >= -1 && v <= 1));
  assert.ok(child.r.every((v) => v >= 0.49 && v <= 1));
  assert.ok(distance(law, child) > 0 && distance(law, child) < 0.2);
});

test('patches wrap around the world', () => {
  assert.equal(patchAt(0, 0, 100), 0);
  assert.equal(patchAt(99.9, 30, 100), 7);
  // a followed creature can be a little past an edge
  assert.equal(patchAt(-0.2, 100, 100), 3);
  assert.equal(patchDistance(0, 3), 1);
  assert.equal(patchDistance(0, 15), Math.SQRT2);
});

test('breeding replaces a dull patch, and look-alikes share their score', () => {
  const laws = quilt(4);
  const scores = laws.map((_, i) => 1 + i);
  assert.equal(breed(laws, scores, [3, 5, 7], 0.5, random).patch, 3);
  const twins = [laws[0], laws[0], laws[1]];
  const [a, b, c] = fitness(twins, [1, 1, 1]);
  assert.equal(a, b);
  assert.ok(c > a);
});

test('forces push apart inside the core and fade out at the reach', () => {
  assert.ok(pairForce(0.1, 1, 1, physics) < 0);
  assert.ok(Math.abs(pairForce(0.65, 0.8, 1, physics) - 0.8) < 1e-9);
  assert.equal(pairForce(0.9, 0.8, 0.8, physics), 0);
});

const blob = (n, x, y) =>
  Array.from({length: n}, () => ({
    x: x + random() - 0.5,
    y: y + random() - 0.5,
    vx: 0,
    vy: 0,
    color: Math.floor(random() * 4),
    crowd: 3,
  }));

test('with the third law, nothing inside a creature is left over', () => {
  const creature = blob(200, 0, 0);
  const law = randomLaw(4, 0.5, random);
  const size = ([x, y]) => Math.hypot(x, y);
  const broken = innerForces(creature, law, 4, physics);
  const obeyed = innerForces(creature, obeyThirdLaw(law, 4), 4, physics);
  assert.ok(size(broken.leftover) > 1);
  assert.ok(size(obeyed.leftover) < 1e-9);
  assert.ok(obeyed.colors.some(({push}) => size(push) > 1));
  const [c, d] = mostLopsided(broken, law, 4);
  assert.ok(law.a[c * 4 + d] >= law.a[d * 4 + c]);
});

test('a creature is one clump, without its neighbors or loose particles', () => {
  const near = blob(100, 0.2, 0);
  const far = blob(100, 3, 0);
  const dust = [{x: 0, y: 2, vx: 0, vy: 0, color: 0, crowd: 0.2}];
  const found = findCreature([...far, ...dust, ...near]);
  assert.equal(found.length, 100);
  assert.ok(found.every((p) => near.includes(p)));
  assert.deepEqual(findCreature(dust), []);
});

test('every preset holds whole laws', () => {
  for (const [name, hash] of Object.entries(presets)) {
    const p = new URLSearchParams(hash);
    const n = Number(p.get('numColors') ?? 8);
    if (p.has('quilt')) assert.ok(decode(p.get('quilt'), n), name);
    else {
      const a = p.get('a').split(',').map(Number);
      assert.equal(a.length, n * n, name);
      assert.ok(
        a.every((v) => v >= -1 && v <= 1),
        name,
      );
    }
  }
});
