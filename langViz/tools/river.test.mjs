import test from 'node:test';
import assert from 'node:assert/strict';
import {lens, makeWith, tokenizer} from './node-model.mjs';
import {ribbons, riverPath, changes, edges, placeWord} from '../js/river.js';

const model = makeWith(null);
const ids = tokenizer.encode('And it came to');
const {activations, logits} = model.forward(ids);
const points = activations.checkpoints;

test('readouts include the embedding and each attention and MLP write', () => {
  assert.equal(points.length, 9);
  for (const p of points) {
    assert.ok(Math.abs(p.probs.reduce((s, n) => s + n, 0) - 1) < 1e-6);
    assert.equal(p.probs.indexOf(Math.max(...p.probs)), p.top[0].id);
  }
  const peak = Math.max(...logits);
  const sum = logits.reduce((s, x) => s + Math.exp(x - peak), 0);
  logits.forEach((x, i) =>
    assert.ok(
      Math.abs(points.at(-1).probs[i] - Math.exp(x - peak) / sum) < 1e-6,
    ),
  );
});

test('ribbons preserve measured thickness and include forced low-ranked tokens', () => {
  const result = ribbons(points, 0);
  assert.ok(result.some((r) => r.id === 0));
  const bottom = points.map(() => 0);
  for (const {id, bands} of result) {
    assert.doesNotMatch(riverPath(bands), /NaN|Infinity/);
    bands.forEach(([a, b], i) => {
      assert.equal(a, bottom[i]);
      assert.ok(Math.abs(b - a - points[i].probs[id]) < 1e-7);
      assert.ok(b <= 1.000001);
      bottom[i] = b;
    });
  }
});

// Read raw, an early vector just spells the token it came from.
test('the tuned lens belongs to these weights and reads a next word, not an echo', () => {
  assert.ok(lens);
  for (const text of ['And it came to', 'Thus saith the', 'And Jesus']) {
    const ids = tokenizer.encode(text);
    const {checkpoints} = model.forward(ids).activations;
    const kl = checkpoints.map(({probs}) =>
      checkpoints
        .at(-1)
        .probs.reduce(
          (sum, p, i) => sum + (p ? p * Math.log2(p / probs[i]) : 0),
          0,
        ),
    );
    assert.ok(kl[0] < 12 && kl[4] < 2, `${text}: ${kl}`);
    for (const {probs} of checkpoints) assert.ok(probs[ids.at(-1)] < 0.2);
  }
});

test('river shifts track a fixed token across every operation in percentage points', () => {
  const id = points.at(-1).top[0].id;
  const ds = changes(points, id);
  assert.equal(ds.length, points.length - 1);
  assert.ok(
    Math.abs(
      ds.reduce((a, b) => a + b, 0) -
        100 * (points.at(-1).probs[id] - points[0].probs[id]),
    ) < 1e-7,
  );
});

test('a word lands inside its ribbon, as big as fits', () => {
  // narrow at first, half the river from the middle on
  const e = edges([
    [0.4, 0.42],
    [0.4, 0.42],
    [0.2, 0.7],
    [0.2, 0.7],
  ]);
  assert.deepEqual(e[0], [0.4, 0.42]);
  assert.deepEqual(e.at(-1), [0.2, 0.7]);
  const extent = (size) => [size * 4, size];
  const spot = placeWord(e, 600, 100, [60, 40, 20, 10], extent);
  assert.equal(spot.size, 40);
  const [long, wide] = extent(spot.size);
  for (let i = 0; i < e.length; i++) {
    if (Math.abs((i / (e.length - 1)) * 600 - spot.along) > long / 2) continue;
    assert.ok(e[i][0] * 100 <= spot.across - wide / 2);
    assert.ok(e[i][1] * 100 >= spot.across + wide / 2);
  }
  assert.equal(placeWord(e, 600, 100, [60], extent), null);
});
