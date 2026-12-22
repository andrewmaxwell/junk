import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWith, tokenizer} from './node-model.mjs';
import {ribbons, riverPath, changes} from '../js/river.js';

const model = makeWith(null);
const ids = tokenizer.encode('And it came to');
const {activations, logits} = model.forward(ids);
const points = activations.checkpoints;

test('readouts include the embedding and each attention and MLP write', () => {
  assert.equal(points.length, 9);
  for (const [i, p] of points.entries()) {
    assert.ok(Math.abs(p.probs.reduce((s, n) => s + n, 0) - 1) < 1e-6);
    assert.equal(p.probs.indexOf(Math.max(...p.probs)), p.top[0].id);
    if (i % 2 === 0) assert.deepEqual(p.top, activations.lens[i / 2]);
  }
  assert.deepEqual(
    activations.lens.map((top) => tokenizer.idToToken(top[0].id)),
    ['to', 'to', 'meet', 'pass', 'pass'],
  );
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

test('zeroing attention preserves the preceding readout at its checkpoint', () => {
  const {checkpoints} = model.forward(ids, new Set(['a2'])).activations;
  assert.deepEqual(checkpoints[4].probs, checkpoints[5].probs);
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
  assert.ok(ds[5] > 57 && ds[5] < 58);
});
