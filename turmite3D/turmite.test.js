// node --test turmite3D/turmite.test.js  (checks the fast turmite against a slow, independent one)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Turmite, parseRule} from './turmite.js';
import {findHighway} from './highway.js';

// Reference: string-keyed Map, orientation turned by Rodrigues rotations about the local axes.
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// rotate v about unit axis a by sign * 90°
const rot = (v, a, sign) => {
  const c = cross(a, v);
  const d = dot(a, v);
  return v.map((_, i) => sign * c[i] + a[i] * d);
};
// Ants as [heading, up, hand, position], built by closing the first ant under generators rather than by
// listing matrices as turmite.js does.
const formation = (count) => {
  const flipped = (axis) => (vec) => vec.map((v, i) => (i === axis ? -v : v));
  const flip =
    (axis) =>
    ([h, u, hand, p]) =>
      [h, u, p].map(flipped(axis)).toSpliced(2, 0, -hand);
  const turn =
    (axis) =>
    ([h, u, hand, p]) => [
      rot(h, axis, 1),
      rot(u, axis, 1),
      hand,
      rot(p, axis, 1),
    ];
  const generators = {
    1: [],
    2: [flip(0)],
    4: [flip(0), flip(1)],
    8: [flip(0), flip(1), flip(2)],
    24: [turn([1, 0, 0]), turn([0, 1, 0])],
    48: [turn([1, 0, 0]), turn([0, 1, 0]), flip(0)],
  }[count];
  const seen = new Map();
  const todo = [[[1, 0, 0], [0, 1, 0], 1, count > 1 ? [3, 1, 2] : [0, 0, 0]]];
  while (todo.length) {
    const ant = todo
      .pop()
      .map((v) => (Array.isArray(v) ? v.map((c) => c + 0) : v));
    const key = JSON.stringify(ant);
    if (seen.has(key)) continue;
    seen.set(key, ant);
    for (const g of generators) todo.push(g(ant));
  }
  return [...seen.values()];
};

const reference = (rule, steps, count = 1) => {
  const grid = new Map();
  const age = new Map();
  const ants = formation(count).map(([h, u, hand, p]) => ({p, h, u, hand}));
  for (let i = 1; i <= steps; i++) {
    const read = ants.map((ant) => grid.get(ant.p.join()) || 0);
    ants.forEach((ant, j) => {
      const k = ant.p.join();
      let {h, u} = ant;
      const r = cross(h, u).map((v) => v * ant.hand); // the ant's own right
      const yaw = ant.hand; // a mirror image turns the other way about its up
      switch (rule[read[j]]) {
        case 'L':
          h = rot(h, u, yaw);
          break;
        case 'R':
          h = rot(h, u, -yaw);
          break;
        case 'U':
          [h, u] = [rot(h, r, ant.hand), rot(u, r, ant.hand)];
          break;
        case 'D':
          [h, u] = [rot(h, r, -ant.hand), rot(u, r, -ant.hand)];
          break;
        case 'B':
          h = h.map((v) => -v);
          break;
      }
      grid.set(k, ((grid.get(k) || 0) + 1) % rule.length);
      age.set(k, i);
      Object.assign(ant, {h, u, p: ant.p.map((v, c) => v + h[c])});
    });
  }
  return {grid, age, ants};
};

const antKey = (p, h, u) => [...p, ...h, ...u].map((v) => v + 0).join();
const ageAt = (t, x, y, z) => {
  const chunk = t.chunkAt(x >> 5, y >> 5, z >> 5);
  return chunk ? chunk.age[((y & 31) << 10) | ((z & 31) << 5) | (x & 31)] : 0;
};

for (const [rule, count] of [
  ['RL', 1],
  ['LRUD', 1],
  ['RUDNLB', 1],
  ['UUDLR', 1],
  ['LLRRUD', 1],
  ['LRULL', 2],
  ['LNURD', 4],
  ['RUDNLB', 8],
  ['LRUD', 24],
  ['UUDLR', 48],
]) {
  test(`${rule} with ${count} ant(s) matches the reference cell for cell`, () => {
    const steps = count > 8 ? 4000 : 30000;
    const ref = reference(rule, steps, count);
    const t = new Turmite(rule, count);
    t.run(steps / 2);
    t.run(steps / 2);
    assert.equal(t.ants.length, count);
    assert.deepEqual(
      t.ants
        .map((a) =>
          antKey([a.x, a.y, a.z], [a.hx, a.hy, a.hz], [a.ux, a.uy, a.uz]),
        )
        .sort(),
      ref.ants.map((a) => antKey(a.p, a.h, a.u)).sort(),
    );
    let filled = 0;
    for (const [k, s] of ref.grid) {
      const c = k.split(',').map(Number);
      assert.equal(t.get(...c), s, k);
      assert.equal(ageAt(t, ...c), ref.age.get(k), `age at ${k}`);
      if (!s) continue;
      filled++;
    }
    assert.equal(t.filled, filled);
  });
}

test('48 ants keep the full symmetry of the cube', () => {
  const t = new Turmite('LRULL', 48);
  t.run(3000);
  assert.ok(t.filled > 1000);
  for (const chunk of t.chunks.values())
    chunk.data.forEach((s, i) => {
      if (!s) return;
      const [x, y, z] = [
        chunk.cx * 32 + (i & 31),
        chunk.cy * 32 + (i >> 10),
        chunk.cz * 32 + ((i >> 5) & 31),
      ];
      // a quarter turn about each axis and a mirror generate every symmetry
      assert.equal(t.get(x, -z, y), s);
      assert.equal(t.get(z, y, -x), s);
      assert.equal(t.get(-x, y, z), s);
    });
});

test('RL is 2D Langton’s ant: flat, and on its highway after ~10k steps', () => {
  const t = new Turmite('RL');
  t.run(11000);
  for (const chunk of t.chunks.values())
    chunk.data.forEach((s, i) => {
      if (s) assert.equal(chunk.cy * 32 + (i >> 10), 0);
    });
  // the highway repeats every 104 steps, moving the ant 2 cells along each axis
  const ant = t.ants[0];
  const a = [ant.x, ant.z];
  t.run(104);
  assert.deepEqual([Math.abs(ant.x - a[0]), Math.abs(ant.z - a[1])], [2, 2]);
});

// Everything that defines a world, as comparable text: filled cells and ants.
const world = (t) => {
  const cells = [];
  for (const {key, data} of t.chunks.values())
    data.forEach((s, i) => s && cells.push(`${key}:${i}:${s}`));
  const ants = t.ants.map((a) =>
    antKey([a.x, a.y, a.z], [a.hx, a.hy, a.hz], [a.ux, a.uy, a.uz]),
  );
  return [...cells.sort(), ...ants].join(' ');
};

for (const [rule, count] of [
  ['LRUD', 1],
  ['RUDNLB', 1],
  ['LNURD', 4],
  ['LNBLN', 24],
  ['UND', 48],
])
  test(`${rule} with ${count} ant(s) runs backward exactly, and through step 0`, () => {
    const t = new Turmite(rule, count);
    const start = world(t);
    t.run(9000);
    t.back(4000);
    const fresh = new Turmite(rule, count);
    fresh.run(5000);
    assert.equal(world(t), world(fresh));
    t.back(5000);
    assert.equal(world(t), start);
    assert.equal(t.filled, 0);
    t.back(3000);
    assert.equal(t.steps, -3000);
    assert.ok(t.filled > 0);
    t.run(3000);
    assert.equal(world(t), start);
  });

test('changing one cell keeps it from ever un-building to nothing', () => {
  const t = new Turmite('LRULL');
  t.run(50000);
  let cell;
  const chunk = t.chunkAt(0, 0, 0);
  chunk.data.forEach((s, i) => {
    if (s) cell ??= [i & 31, i >> 10, (i >> 5) & 31];
  });
  const before = t.get(...cell);
  assert.equal(t.tap(...cell), (before + 1) % 5);
  const touched = world(t);
  t.back(50000);
  assert.ok(t.filled > 0);
  t.run(50000);
  assert.equal(world(t), touched); // still reversible: it's just another history
});

// Periods from table 2 of Hamann, "Definition and Behavior of Langton's Ant in Three Dimensions"
// (Complex Systems 14, 2003), and RLRUUUL from figure 2. RLUR and RUDU take over a million steps.
const HAMANN = {
  ...{RRLU: 32, RRUD: 22, RLRU: 188, RLUR: 46, RLUL: 32, RLUU: 102},
  ...{RLUD: 28, RURL: 30, RULL: 22, RULR: 22, RULU: 22, RUUL: 26},
  ...{RULD: 22, RUUD: 22, RUDR: 14, RUDU: 114, RUDD: 40, RLRUUUL: 25436},
};
test('highways have the periods published for them', () => {
  for (const [rule, period] of Object.entries(HAMANN)) {
    const t = new Turmite(rule);
    let found;
    while (!found && t.steps < 3e7) {
      t.run(1e5);
      found = findHighway(t, true);
    }
    assert.equal(found?.period, period, rule);
    const {x, y, z} = found.ant;
    t.run(period * 3);
    assert.deepEqual(
      [found.ant.x - x, found.ant.y - y, found.ant.z - z],
      found.drift.map((d) => d * 3),
    );
  }
});

test('a highway is only reported once it really goes on forever', () => {
  for (const rule of [
    'RL',
    'LRUD',
    'LRULL',
    'ULLB',
    'LLRR',
    'RRLDDDULRRLLLL',
  ]) {
    const t = new Turmite(rule);
    for (let i = 0; i < 300; i++) {
      t.run(1500);
      const found = findHighway(t, true);
      if (!found) continue;
      for (let k = 0; k < 10; k++) {
        t.run(50000);
        assert.equal(findHighway(t, true)?.period, found.period, rule);
      }
      assert.ok(rule !== 'LLRR' && rule !== 'RRLDDDULRRLLLL', rule);
      break;
    }
  }
});

test('Langton’s ant is on a highway in both directions of time', () => {
  const t = new Turmite('RL');
  t.run(12000);
  const found = findHighway(t, true);
  assert.equal(found.period, 104);
  const began = t.steps - found.length;
  assert.ok(began > 9900 && began < 10100, `began at ${began}`);
  t.back(12000 + 20000);
  assert.equal(findHighway(t, true).period, 104);
});

test('parseRule', () => {
  assert.equal(parseRule(' lr-ud '), 'LRUD');
  assert.equal(parseRule('L'), null);
  assert.equal(parseRule('xyz'), null);
});

test('mesher: one quad per exposed face, wound to face outwards, lit when open', async () => {
  const {meshChunk} = await import('./mesher.js');
  const t = new Turmite('LRULL');
  t.run(200000);
  let quads = 0;
  let expected = 0;
  for (const chunk of t.chunks.values()) {
    const m = meshChunk(t, chunk);
    quads += m.quads;
    const o = [chunk.cx, chunk.cy, chunk.cz].map((c) => c * 32);
    for (let i = 0; i < m.index.length; i += 3) {
      const p = [0, 1, 2].map((k) => [
        ...m.position.subarray(m.index[i + k] * 3, m.index[i + k] * 3 + 3),
      ]);
      const n = [...m.normal.subarray(m.index[i] * 3, m.index[i] * 3 + 3)];
      const e1 = p[1].map((v, j) => v - p[0][j]);
      const e2 = p[2].map((v, j) => v - p[0][j]);
      const c = [
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ];
      assert.ok(c[0] * n[0] + c[1] * n[1] + c[2] * n[2] > 0, 'winding');
    }
    for (let y = 0; y < 32; y++)
      for (let z = 0; z < 32; z++)
        for (let x = 0; x < 32; x++) {
          const [X, Y, Z] = [x + o[0], y + o[1], z + o[2]];
          if (!t.get(X, Y, Z)) continue;
          for (const [a, b, c] of [
            [1, 0, 0],
            [-1, 0, 0],
            [0, 1, 0],
            [0, -1, 0],
            [0, 0, 1],
            [0, 0, -1],
          ])
            if (!t.get(X + a, Y + b, Z + c)) expected++;
        }
  }
  assert.equal(quads, expected);

  const lone = new Turmite('LR');
  const chunk = lone.chunkAt(0, 0, 0, true);
  chunk.data[0] = 1;
  chunk.age[0] = 7;
  const m = meshChunk(lone, chunk);
  assert.equal(m.quads, 6);
  // state 1, last visited at step 7, every corner fully open
  assert.ok(m.voxel.every((v, i) => v === [1, 7, 1][i % 3]));
});
