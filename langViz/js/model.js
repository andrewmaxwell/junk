// Full GPT forward pass in vanilla JS. Mirrors the Python/numpy reference math:
// pre-norm transformer, tied embeddings, tanh-approx GELU, LayerNorm eps 1e-5.
//
// Weight layout (per model_config.json): every linear weight W is stored [in, out]
// row-major so that  y = x @ W + b ; tok_emb / pos_emb are [rows, d_model].

const LN_EPS = 1e-5;
const GELU_C = Math.sqrt(2 / Math.PI); // 0.7978845608028654

function gelu(x) {
  // tanh approximation
  return 0.5 * x * (1 + Math.tanh(GELU_C * (x + 0.044715 * x * x * x)));
}

// X: [T, din] row-major. W: [din, dout] row-major. b: [dout] or null. -> [T, dout]
function matmul(X, T, din, W, dout, b) {
  const out = new Float32Array(T * dout);
  for (let t = 0; t < T; t++) {
    const xo = t * din;
    const oo = t * dout;
    for (let j = 0; j < dout; j++) {
      let s = b ? b[j] : 0;
      for (let i = 0; i < din; i++) s += X[xo + i] * W[i * dout + j];
      out[oo + j] = s;
    }
  }
  return out;
}

// LayerNorm over the last dim (d) for each of T rows.
function layerNorm(X, T, d, w, b) {
  const out = new Float32Array(T * d);
  for (let t = 0; t < T; t++) {
    const o = t * d;
    let mean = 0;
    for (let i = 0; i < d; i++) mean += X[o + i];
    mean /= d;
    let varr = 0;
    for (let i = 0; i < d; i++) {
      const dx = X[o + i] - mean;
      varr += dx * dx;
    }
    varr /= d;
    const inv = 1 / Math.sqrt(varr + LN_EPS);
    for (let i = 0; i < d; i++)
      out[o + i] = (X[o + i] - mean) * inv * w[i] + b[i];
  }
  return out;
}

export function makeModel({config, tensors, means = null}) {
  const {
    d_model: D,
    n_layers: L,
    n_heads: H,
    head_dim: HD,
    d_ff: FF,
    vocab_size: V,
  } = config;
  const scale = 1 / Math.sqrt(HD);
  const g = (name) => tensors.get(name);

  // a component's mean output (or a slice of it), null without means
  const meanOf = (kind, l, from = 0, len = D) => {
    const row = means && means[kind] && means[kind][l];
    return row ? row.slice(from, from + len) : null;
  };
  // the same D-vector at each of T positions (zeros when `row` is null)
  function constantWrite(row, T) {
    const out = new Float32Array(T * D);
    if (row) for (let t = 0; t < T; t++) out.set(row, t * D);
    return out;
  }

  // Forward pass over a sequence of token ids (length T, must be <= block_size).
  // Returns last-position logits plus all intermediates + attention weights.
  //
  // `off` is a set of knocked-out components: `a2` (block 2's attention branch),
  // `m2` (its MLP), `a2h1` (one head). This is MEAN-ablation: a knocked-out
  // branch writes its average output over real KJV text (`means`, from
  // tools/means.mjs) at every position, whatever the input says; a knocked-out
  // head's slice of the concatenated head outputs is replaced by its average
  // before W_O. The branch still computes, so the viz has activations to show.
  // Mean rather than zero: zeros are an input the later layers never saw in
  // training, so a big effect could be the model reacting to garbage rather
  // than missing what the part knew. Without `means` it falls back to zeros.
  function forward(ids, off = null) {
    const isOff = (k) => !!off && off.has(k);
    const T = ids.length;
    const tokEmb = g('tok_emb');
    const posEmb = g('pos_emb');

    // token + positional embedding
    let x = new Float32Array(T * D);
    for (let t = 0; t < T; t++) {
      const tk = ids[t];
      for (let k = 0; k < D; k++)
        x[t * D + k] = tokEmb[tk * D + k] + posEmb[t * D + k];
    }

    const activations = {embeddings: x.slice(), layers: []};
    const attention = []; // [layer][head][q][k]

    for (let l = 0; l < L; l++) {
      const p = `block.${l}`;
      const ln1 = layerNorm(x, T, D, g(`${p}.ln1.w`), g(`${p}.ln1.b`));
      const q = matmul(ln1, T, D, g(`${p}.attn.W_Q`), D, g(`${p}.attn.b_Q`));
      const k = matmul(ln1, T, D, g(`${p}.attn.W_K`), D, g(`${p}.attn.b_K`));
      const v = matmul(ln1, T, D, g(`${p}.attn.W_V`), D, g(`${p}.attn.b_V`));

      const attnOut = new Float32Array(T * D);
      const layerAtt = [];
      for (let h = 0; h < H; h++) {
        const base = h * HD;
        const headAtt = [];
        for (let qi = 0; qi < T; qi++) {
          // causal: only attend to keys 0..qi
          const scores = new Float32Array(qi + 1);
          let max = -Infinity;
          for (let kj = 0; kj <= qi; kj++) {
            let s = 0;
            for (let dd = 0; dd < HD; dd++)
              s += q[qi * D + base + dd] * k[kj * D + base + dd];
            s *= scale;
            scores[kj] = s;
            if (s > max) max = s;
          }
          let sum = 0;
          for (let kj = 0; kj <= qi; kj++) {
            const e = Math.exp(scores[kj] - max);
            scores[kj] = e;
            sum += e;
          }
          const row = new Array(T).fill(0);
          for (let kj = 0; kj <= qi; kj++) {
            const pjk = scores[kj] / sum;
            row[kj] = pjk;
            for (let dd = 0; dd < HD; dd++) {
              attnOut[qi * D + base + dd] += pjk * v[kj * D + base + dd];
            }
          }
          headAtt.push(row);
        }
        layerAtt.push(headAtt);
      }
      attention.push(layerAtt);
      for (let h = 0; h < H; h++) {
        if (!isOff(`a${l}h${h}`)) continue;
        const m = meanOf('heads', l, h * HD, HD);
        for (let t = 0; t < T; t++) {
          if (m) attnOut.set(m, t * D + h * HD);
          else attnOut.fill(0, t * D + h * HD, t * D + (h + 1) * HD);
        }
      }

      // output projection + residual
      const proj = isOff(`a${l}`)
        ? constantWrite(meanOf('attn', l), T)
        : matmul(attnOut, T, D, g(`${p}.attn.W_O`), D, g(`${p}.attn.b_O`));
      for (let i = 0; i < T * D; i++) x[i] += proj[i];
      const residual_mid = x.slice(); // residual after the attention add (for the viz)

      // MLP
      const ln2 = layerNorm(x, T, D, g(`${p}.ln2.w`), g(`${p}.ln2.b`));
      const up = matmul(ln2, T, D, g(`${p}.mlp.up.w`), FF, g(`${p}.mlp.up.b`));
      const mlp_pre = up.slice(); // pre-GELU up-projection (for the viz)
      for (let i = 0; i < up.length; i++) up[i] = gelu(up[i]);
      const down = isOff(`m${l}`)
        ? constantWrite(meanOf('mlp', l), T)
        : matmul(up, T, FF, g(`${p}.mlp.down.w`), D, g(`${p}.mlp.down.b`));
      for (let i = 0; i < T * D; i++) x[i] += down[i];

      activations.layers.push({
        ln1,
        q,
        k,
        v,
        attnOut,
        residual_mid,
        ln2,
        mlp_pre,
        mlp_post: up,
        residual: x.slice(),
        // what this block actually WROTE to the stream — the two additive terms
        // direct logit attribution decomposes the final logit into.
        attn_write: proj,
        mlp_write: down,
      });
    }

    const xf = layerNorm(x, T, D, g('ln_f.w'), g('ln_f.b'));
    activations.final = xf;

    // tied LM head: logits = xf[last] @ tok_emb^T
    const last = T - 1;
    activations.lastPos = last;

    // Freeze the final LayerNorm's scale at the value this forward pass produced.
    // LayerNorm is not linear, but with `inv` held fixed it is AFFINE — which is
    // what makes the attribution below exact rather than an approximation.
    {
      const o = last * D;
      let mean = 0;
      for (let i = 0; i < D; i++) mean += x[o + i];
      mean /= D;
      let varr = 0;
      for (let i = 0; i < D; i++) {
        const dx = x[o + i] - mean;
        varr += dx * dx;
      }
      varr /= D;
      activations.lnfInv = 1 / Math.sqrt(varr + LN_EPS);
    }
    const logits = new Float32Array(V);
    for (let vi = 0; vi < V; vi++) {
      let s = 0;
      for (let kk = 0; kk < D; kk++)
        s += xf[last * D + kk] * tokEmb[vi * D + kk];
      logits[vi] = s;
    }

    // ---- logit lens: the model's running guess at each depth ----
    // The standard interpretability trick: apply the FINAL LayerNorm + the tied
    // unembedding to the last position's residual at each stage (raw embedding,
    // then after each block). The top guess starts vague and sharpens with depth,
    // making "more layers = iterative refinement of the prediction" visible.
    // Cheap: a handful of extra V×D dot products per generated token.
    const lnfW = g('ln_f.w'),
      lnfB = g('ln_f.b');
    function readout(vecFull, lastPos, k) {
      const o = lastPos * D;
      let mean = 0;
      for (let i = 0; i < D; i++) mean += vecFull[o + i];
      mean /= D;
      let varr = 0;
      for (let i = 0; i < D; i++) {
        const dx = vecFull[o + i] - mean;
        varr += dx * dx;
      }
      varr /= D;
      const inv = 1 / Math.sqrt(varr + LN_EPS);
      const nrm = new Float32Array(D);
      for (let i = 0; i < D; i++)
        nrm[i] = (vecFull[o + i] - mean) * inv * lnfW[i] + lnfB[i];
      const lg = new Float32Array(V);
      let max = -Infinity;
      for (let vi = 0; vi < V; vi++) {
        let s = 0;
        const e = vi * D;
        for (let kk = 0; kk < D; kk++) s += nrm[kk] * tokEmb[e + kk];
        lg[vi] = s;
        if (s > max) max = s;
      }
      let sum = 0;
      for (let vi = 0; vi < V; vi++) {
        const ex = Math.exp(lg[vi] - max);
        lg[vi] = ex;
        sum += ex;
      }
      const probs = lg.map((v) => v / sum);
      const top = [];
      for (let n = 0; n < k; n++) {
        let bi = -1,
          bv = -1;
        for (let vi = 0; vi < V; vi++)
          if (lg[vi] > bv) {
            bv = lg[vi];
            bi = vi;
          }
        if (bi < 0) break;
        top.push({id: bi, prob: bv / sum});
        lg[bi] = -1; // exclude so the next pass finds the runner-up
      }
      return {top, probs};
    }
    // Keep every probability so a ribbon is accurate even outside the top 3.
    const checkpoints = [readout(activations.embeddings, last, 3)];
    for (const layer of activations.layers) {
      checkpoints.push(readout(layer.residual_mid, last, 3));
      checkpoints.push(readout(layer.residual, last, 3));
    }
    activations.checkpoints = checkpoints;
    activations.lens = checkpoints
      .filter((_, i) => i % 2 === 0)
      .map((c) => c.top);

    return {logits, attention, activations};
  }

  // ---- direct logit attribution: WHICH part of the model chose this token ----
  //
  // The residual stream is a plain sum of what each part wrote to it:
  //
  //   x = embedding + Σ_b (attn_write_b + mlp_write_b)
  //
  // and the logit for token v is LN_f(x) · e_v. LayerNorm is not linear, but
  // holding its scale `inv` at the value the real forward pass produced makes it
  // affine, and an affine map distributes over that sum. So define the folded
  // unembedding direction  d_k = inv · ln_f.w_k · e_vk , and every component c
  // contributes exactly  Σ_k (c_k − mean(c)) · d_k  logits, with the ln_f bias as
  // a single shared constant. The parts SUM TO THE LOGIT — no approximation, no
  // free-floating "importance score". (`verify` re-derives the total so the
  // decomposition can be checked against `logits[tokenId]` directly.)
  //
  // Read it as: positive = this part pushed the model toward saying that token,
  // negative = pushed it away.
  function attribute(activations, tokenId) {
    const tokEmb = g('tok_emb');
    const lnfW = g('ln_f.w'),
      lnfB = g('ln_f.b');
    const last = activations.lastPos,
      inv = activations.lnfInv;
    const e = tokenId * D;

    const dir = new Float32Array(D);
    let bias = 0;
    for (let k = 0; k < D; k++) {
      dir[k] = inv * lnfW[k] * tokEmb[e + k];
      bias += lnfB[k] * tokEmb[e + k];
    }

    // one component's contribution, read at the last position
    const contrib = (vec) => {
      const o = last * D;
      let mean = 0;
      for (let k = 0; k < D; k++) mean += vec[o + k];
      mean /= D;
      let s = 0;
      for (let k = 0; k < D; k++) s += (vec[o + k] - mean) * dir[k];
      return s;
    };

    const parts = [
      {
        label: 'embedding',
        kind: 'emb',
        block: -1,
        value: contrib(activations.embeddings),
      },
    ];
    for (let l = 0; l < L; l++) {
      const lay = activations.layers[l];
      parts.push({
        label: `block ${l} · attn`,
        kind: 'attn',
        block: l,
        value: contrib(lay.attn_write),
      });
      parts.push({
        label: `block ${l} · MLP`,
        kind: 'mlp',
        block: l,
        value: contrib(lay.mlp_write),
      });
    }

    let maxAbs = 1e-9,
      verify = bias;
    for (const p of parts) {
      verify += p.value;
      const a = Math.abs(p.value);
      if (a > maxAbs) maxAbs = a;
    }
    return {tokenId, parts, bias, maxAbs, verify};
  }

  // What the model predicted at EVERY position of `ids`: for t = 0..T-2, its
  // top-k guesses for token t+1 and the probability it gave the token that is
  // really there. One forward pass plus a V×D unembedding per position (~40ms
  // for a full window), so it runs once per prompt, not per frame.
  function predictions(ids, off = null, k = 8) {
    const tokEmb = g('tok_emb');
    const {activations} = forward(ids, off);
    const xf = activations.final;
    const N = ids.length - 1;
    // vocab-outer so each embedding row is read once for all positions
    const lg = new Float32Array(Math.max(N, 0) * V);
    for (let vi = 0; vi < V; vi++) {
      const e = vi * D;
      for (let t = 0; t < N; t++) {
        let s = 0;
        const o = t * D;
        for (let kk = 0; kk < D; kk++) s += xf[o + kk] * tokEmb[e + kk];
        lg[t * V + vi] = s;
      }
    }
    const out = [];
    for (let t = 0; t < N; t++) {
      const row = lg.subarray(t * V, (t + 1) * V);
      let max = -Infinity;
      for (let vi = 0; vi < V; vi++) if (row[vi] > max) max = row[vi];
      let sum = 0;
      for (let vi = 0; vi < V; vi++) {
        const ex = Math.exp(row[vi] - max);
        row[vi] = ex;
        sum += ex;
      }
      const actual = ids[t + 1];
      let rank = 1;
      for (let vi = 0; vi < V; vi++) if (row[vi] > row[actual]) rank++;
      out.push({top: topOf(row, sum, k), p: row[actual] / sum, rank});
    }
    return out;
  }

  return {forward, attribute, predictions, config};
}

// Top-k of an unnormalised probability array, as [{id, prob}] (descending).
export function topOf(weights, sum, k) {
  const top = [];
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    if (top.length === k && w <= top[k - 1].w) continue;
    let j = Math.min(top.length, k - 1);
    while (j > 0 && top[j - 1].w < w) j--;
    top.splice(j, 0, {id: i, w});
    if (top.length > k) top.pop();
  }
  return top.map((o) => ({id: o.id, prob: o.w / sum}));
}
