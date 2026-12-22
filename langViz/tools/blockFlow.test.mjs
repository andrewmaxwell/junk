import test from 'node:test';
import assert from 'node:assert/strict';
import {attentionRows, mlpTrace} from '../js/blockFlow.js';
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

test('signed neuron contributions and bias reconstruct the largest actual MLP write in every block', () => {
  const model = makeWith(null);
  for (const input of ['And it came to', 'Thus saith the LORD', 'I']) {
    const {activations} = model.forward(tokenizer.encode(input));
    activations.layers.forEach((layer, i) => {
      const get = (part) =>
        loaded.tensors.get('block.' + i + '.mlp.down.' + part);
      const {d, terms, unit, total, bias} = mlpTrace(layer, get('w'), get('b'));
      const write = layer.mlp_write.slice(-loaded.config.d_model);
      assert.equal(terms.length, loaded.config.d_ff);
      assert.equal(Math.abs(write[d]), Math.max(...write.map(Math.abs)));
      assert.ok(Math.abs(total - write[d]) < 1e-5);
      assert.equal(Math.abs(terms[unit]), Math.max(...terms.map(Math.abs)));
      assert.ok(
        Math.abs(terms.reduce((s, v) => s + v, bias) - write[d]) < 1e-5,
      );
    });
  }
});

import {traceHead} from '../js/headTrace.js';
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
