import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGES,
  METALS,
  MAX_AGE,
  lifetime,
  metalByte,
  populationTable,
} from './populations.js';
import {KIND, seed, makeGalaxy, makeParticles, layout} from './galaxies.js';

const table = populationTable();
function sample(age, row = 10) {
  const i =
    4 *
    (row * AGES + Math.round((Math.log(age) / Math.log(MAX_AGE)) * (AGES - 1)));
  return table.slice(i, i + 4);
}

test('population grid covers finite positive optical flux and finite ionizing output', () => {
  assert.equal(table.length, AGES * METALS * 4);
  assert.ok(
    table.every((v, i) => Number.isFinite(v) && (i % 4 === 3 ? v >= 0 : v > 0)),
  );
  assert.equal(sample(5000)[1], 1);
  assert.equal(sample(1)[3], 1);
  assert.deepEqual([-2, 0, 1].map(metalByte), [0, 204, 255]);
});

test('massive stars die first and ionizing light fades before visible light', () => {
  assert.ok(lifetime(1, 0) > 8000 && lifetime(1, 0) < 12000);
  assert.ok(lifetime(30, 0) < 10);
  for (let row = 0; row < METALS; row++) {
    const first = sample(1, row),
      aged = sample(10000, row),
      ten = sample(10, row);
    assert.ok(first[2] > first[0] && aged[0] > aged[2]);
    assert.ok(first[1] > ten[1] && ten[1] > aged[1]);
    assert.ok(ten[3] / first[3] < ten[1] / first[1]);
  }
});
test('metal-rich populations have a lower blue/red ratio at fixed age', () => {
  for (const age of [1, 100, 5000]) {
    const poor = sample(age, 0),
      rich = sample(age, METALS - 1);
    assert.ok(poor[2] / poor[0] > rich[2] / rich[0]);
  }
});
test('seeded populations store initial ages and inherit their parent cloud metallicity', () => {
  seed(31);
  const g = makeGalaxy({}),
    L = layout(g, 10000);
  const {colors, vel} = makeParticles(g, 10000);
  let waiting = 0;
  colors.forEach((packed, i) => {
    if (packed >>> 24 === KIND.old) {
      const age = ((packed >>> 8) & 255) * 50;
      assert.ok(
        i < L.bulge ? age >= 9000 && age <= 11000 : age >= 300 && age <= 10000,
      );
    }
    if (packed >>> 24 === KIND.unbornYoung) {
      waiting++;
      const parent = colors[vel[4 * i + 3]];
      assert.equal(parent >>> 24, KIND.cloud);
      assert.equal((packed >>> 16) & 255, (parent >>> 16) & 255);
    }
  });
  assert.ok(waiting > 0);
});
