import test from 'node:test';
import assert from 'node:assert/strict';
import {attentionRows} from '../js/blockFlow.js';
import {makeNeuronReader} from '../js/neurons.js';
import {makeWith, tokenizer, loaded} from './node-model.mjs';

test('attention keeps repeated positions distinct and preserves the full mass', () => {
  const rows = attentionRows(
    [0.05, 0.2, 0.01, 0.4, 0.3, 0.04],
    ['a', 'a', 'b', 'a', 'a', 'c'],
  );
  assert.deepEqual(
    rows.map((r) => r.i),
    [3, 4, 1, 0, -1],
  );
  assert.equal(rows[4].label, 'Other 2');
  assert.ok(Math.abs(rows[4].p - 0.05) < 1e-8);
  assert.ok(Math.abs(rows.reduce((s, x) => s + x.p, 0) - 1) < 1e-8);
  assert.equal(attentionRows([1], ['only'])[0].p, 1);
});

test('what the neurons push toward adds up to the MLP contribution to each word', () => {
  const model = makeWith(null);
  const {tensors, config} = loaded;
  const {d_model: D} = config;
  const reader = makeNeuronReader({config, tensors, labels: null});
  const gain = tensors.get('ln_f.w'),
    embedding = tensors.get('tok_emb');
  const {activations} = model.forward(tokenizer.encode('And it came to'));
  for (let b = 0; b < config.n_layers; b++) {
    const total = new Map();
    for (const {n, value} of reader.ranked({activations}, b))
      for (const {id, push} of reader.scores(b, n))
        total.set(id, (total.get(id) || 0) + push * value);
    const bias = tensors.get(`block.${b}.mlp.down.b`);
    const mean = bias.reduce((s, x) => s + x, 0) / D;
    const [one, two] = [...total.keys()].slice(5, 7);
    // only differences between words matter, so compare a pair
    const direct = (id) => {
      let sum = total.get(id);
      for (let k = 0; k < D; k++)
        sum += (bias[k] - mean) * gain[k] * embedding[id * D + k];
      return sum * activations.lnfInv;
    };
    const exact = (id) =>
      model
        .attribute(activations, id)
        .parts.find((p) => p.kind === 'mlp' && p.block === b).value;
    assert.ok(
      Math.abs(direct(one) - direct(two) - (exact(one) - exact(two))) < 1e-3,
    );
  }
});

test('a head reading is described by where most of it goes', () => {
  const words = ['And', 'it', 'came', 'to'];
  assert.equal(
    describeReading([0.1, 0.7, 0.1, 0.1], words),
    'Mostly “it”, 2 words back (70%)',
  );
  assert.equal(
    describeReading([0, 0, 0.8, 0.2], words),
    'Mostly the word before, “came” (80%)',
  );
  assert.equal(
    describeReading([0, 0, 0.1, 0.9], words),
    'Mostly “to” itself (90%)',
  );
  assert.equal(
    describeReading([0.25, 0.25, 0.26, 0.24], words),
    'Spread out, most on “came” (26%)',
  );
});

import {describeReading, traceHead} from '../js/headTrace.js';
test('attention walkthrough reconstructs softmax and each output for every head', () => {
  const model = makeWith(null);
  const {d_model: D, head_dim: N, n_heads: H} = loaded.config;
  for (const input of [
    'I',
    'And it came to',
    'Thus saith the LORD, the LORD',
  ]) {
    const ids = tokenizer.encode(input),
      lastPos = ids.length - 1;
    const snap = {
      ...model.forward(ids),
      lastPos,
      windowTokens: ids.map((i) => tokenizer.idToToken(i)),
    };
    snap.activations.layers.forEach((layer, b) => {
      for (let h = 0; h < H; h++)
        for (let d = 0; d < N; d++) {
          const {rows, max, denominator, total} = traceHead(
            snap,
            b,
            h,
            loaded.config,
            d,
          );
          for (const r of rows)
            assert.ok(
              Math.abs(Math.exp(r.score - max) / denominator - r.weight) < 1e-6,
            );
          assert.ok(
            Math.abs(total - layer.attnOut[lastPos * D + h * N + d]) < 1e-5,
          );
        }
    });
  }
});
