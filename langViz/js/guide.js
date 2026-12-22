// The guide only reads the cached forward pass. Changing a view never samples.
const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toFixed(3);
const percent = (n) =>
  n < 0.0001
    ? '<0.01%'
    : n > 0.9999 && n < 1
      ? '>99.99%'
      : (100 * n).toFixed(2) + '%';
const escape = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

const colors = [
  '#82dedd',
  '#ffca77',
  '#b29afa',
  '#fa9585',
  '#86dda2',
  '#89b6ff',
];
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const maxIndex = (a) =>
  a.reduce((k, x, i) => (Math.abs(x) > Math.abs(a[k]) ? i : k), 0);
function heat(values, d) {
  const max = Math.max(1e-9, ...values.map(Math.abs));
  return (
    '<span class="heat">' +
    Array.from(
      values,
      (x, i) =>
        `<i class="${i === d ? 'selectedDim' : ''}" title="Dimension ${i} · ${fmt(x)}" style="background:${x >= 0 ? '#82dedd' : '#fa9585'};opacity:${0.12 + (0.88 * Math.abs(x)) / max}"></i>`,
    ).join('') +
    '</span>'
  );
}
function row(label, v, d) {
  return `<div class="numbers"><span>${label}</span>${heat(v, d)}<b>${fmt(v[d])}</b></div>`;
}
function choices(key, items, selected) {
  return `<div class="choices">${items.map((label, i) => `<button data-${key}="${i}" aria-pressed="${selected === i}">${label}</button>`).join('')}</div>`;
}
function bar(label, prob, left, right) {
  return `<div class="barRow"><strong>${label}</strong><span>${left}</span><span class="track"><i style="width:${100 * prob}%"></i></span><b>${percent(prob)}</b><span>${right}</span></div>`;
}
export function makeGuide({
  loaded,
  tokenizer,
  off,
  pause,
  seek,
  heads,
  refreshHeads,
}) {
  const {d_model: D, head_dim: HD, n_layers: L, d_ff: F} = loaded.config;
  const weight = (name) => loaded.tensors.get(name);
  const word = (id) => escape(tokenizer.idToToken(id));
  let s,
    page = 0,
    pos,
    block = 0,
    dim = 0,
    candidate = 0,
    trial = null;
  const guide = $('guide'),
    lesson = $('lesson');
  const chapterTime = () =>
    [0, 2 * block + 1, 2 * block + 2, 2 * L, 2 * L + 1][page];
  function update(i) {
    block = Math.max(0, Math.min(L - 1, Math.floor((i - 1) / 2)));
    page = i === 0 ? 0 : i > 2 * L ? 4 : i % 2 ? 1 : 2;
    if (!guide.hidden) render();
  }
  $('learn').onclick = () => {
    guide.hidden = !guide.hidden;
    $('learn').setAttribute('aria-expanded', !guide.hidden);
    $('learn').textContent = guide.hidden ? 'Show math' : 'Close math ×';
    if (!guide.hidden) {
      document.body.classList.remove('analysis');
      $('analysisPanel').setAttribute('aria-expanded', false);
      pause();
      render();
    }
  };
  guide.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const data = b.dataset;
    if ('page' in data) {
      const next = +data.page;
      seek(next === 3 ? 2 * L : 2 * L + 1);
      page = next;
      return render();
    }
    if ('pos' in data) pos = +data.pos;
    else if ('head' in data) {
      heads[block] = +data.head;
      refreshHeads();
    } else if ('block' in data) {
      block = +data.block;
      seek(chapterTime());
    } else if ('candidate' in data) candidate = +data.candidate;
    else if ('roll' in data) trial = Math.random();
    else if ('original' in data) trial = null;
    else return;
    render();
  });
  function render() {
    const t = s.lastPos,
      a = s.activations,
      l = a.layers[block],
      last = escape(s.windowTokens[t]);
    const vec = (v, p = t) => v.subarray(p * D, (p + 1) * D);
    const blocks = choices(
      'block',
      a.layers.map((_, i) => 'Block ' + i),
      block,
    );
    const byDepth = (i) => percent(a.checkpoints[i].probs[s.tokenId]);
    const change = (i) =>
      `Reading the vector before and after this addition gives “${escape(s.token)}” ${byDepth(i - 1)} → ${byDepth(i)}. These are previews using the model’s output layer.`;
    let title, intro, visual, note;
    if (page === 0) {
      const id = s.windowIds[pos],
        v = vec(weight('tok_emb'), id),
        p = vec(weight('pos_emb'), pos),
        sum = vec(a.embeddings, pos);
      title = 'How does text become numbers?';
      intro =
        'The tokenizer splits the input into pieces. Each ID picks a row of 96 numbers learned during training. The model adds a second row for its position, so the same word can start differently in two places.';
      visual =
        choices(
          'pos',
          s.windowTokens.map(
            (x, i) => escape(x) + ' <small>#' + s.windowIds[i] + '</small>',
          ),
          pos,
        ) +
        `<div class="calc"><small>96 dimensions · teal positive / coral negative</small>
       ${row('“' + escape(s.windowTokens[pos]) + '”', v, dim)}${row('+ Position ' + pos, p, dim)}${row('= Input', sum, dim)}
       <label>Dimension ${dim} <input aria-label="Embedding dimension" id="dimension" type="range" min="0" max="${D - 1}" value="${dim}"></label></div>`;
      note =
        'Each stripe is one number. Move the slider to check the addition. Every position gets a vector. We’ll follow the last one, “' +
        last +
        '”, because it produces the next prediction.';
    } else if (page === 1) {
      const head = heads[block];
      const at = (v, i) => vec(v, i).subarray(head * HD, (head + 1) * HD);
      const q = at(l.q, t),
        weights = s.attention[block][head][t],
        d = maxIndex(at(l.attnOut, t));
      const rows = weights
        .map((w, i) => ({
          w,
          i,
          score: dot(q, at(l.k, i)) / Math.sqrt(HD),
          value: at(l.v, i)[d],
        }))
        .sort((a, b) => b.w - a.w);
      const mixed = rows.reduce((sum, r) => sum + r.w * r.value, 0);
      title = 'Which tokens does “' + last + '” draw from?';
      intro =
        'Each block runs four attention heads in parallel. Each uses learned weights to turn a token’s normalized vector into a query, key and value. The last token’s query is compared with every key, including its own. A better match gives that token’s value more weight in the mixture.';
      visual =
        blocks +
        choices(
          'head',
          s.attention[block].map((_, i) => 'Head ' + i),
          head,
        ) +
        `<div class="calc"><small>Dimension ${d}</small><div class="barRow headings"><span>Token</span><span>Score</span><span>Weight</span><span>Share</span><span>Value × share</span></div><div class="rows">${rows.map((r) => bar(escape(s.windowTokens[r.i]), r.w, fmt(r.score), fmt(r.w * r.value))).join('')}</div>
       <div class="math">Weighted sum = ${fmt(mixed)} <span>· ${HD} numbers per head × 4 heads → 96 numbers</span></div></div>`;
      note =
        'Multiply matching query and key entries, sum, then divide by √' +
        HD +
        '. Softmax turns the scores into weights totaling 100%. Multiply each value by its weight and add down the last column. A learned matrix mixes the four heads and adds the result to the running vector. ' +
        change(2 * block + 1);
    } else if (page === 2) {
      const before = vec(l.residual_mid),
        write = vec(l.mlp_write),
        after = vec(l.residual);
      const d = maxIndex(write),
        start = t * F,
        post = l.mlp_post.subarray(start, start + F),
        W = weight('block.' + block + '.mlp.down.w');
      const terms = post.map((x, n) => x * W[n * D + d]),
        n = maxIndex(terms);
      const bias = weight('block.' + block + '.mlp.down.b')[d];
      const rest = terms.reduce((sum, x, i) => (i === n ? sum : sum + x), 0);
      const sum = off.has('m' + block)
        ? 'This MLP is disabled. Its usual update is replaced.'
        : `Neuron ${n} (${fmt(terms[n])}) + other neurons (${fmt(rest)}) + bias (${fmt(bias)}) ≈ ${fmt(write[d])}`;
      title = 'What does the MLP add?';
      intro =
        'Attention moved information between positions. Now the same small network works on each position separately. It normalizes the 96 numbers and feeds them to 384 neurons. Each takes a weighted sum plus a bias. A curve called GELU suppresses most negative signals.';
      visual =
        blocks +
        `<div class="calc"><small>Neuron ${n} · largest individual contribution to dimension ${d}</small>
       <div class="math">${fmt(l.mlp_pre[start + n])} → GELU → ${fmt(post[n])} × ${fmt(W[n * D + d])} = ${fmt(terms[n])}</div>
       <div class="sum">${sum}</div>
       ${row('Before', before, d)}${row('+ MLP', write, d)}${row('= After', after, d)}</div>`;
      note =
        'The output weight determines how much this neuron adds or subtracts. Summing all 384 contributions plus a bias gives the MLP update. The model adds it to the existing vector, then repeats attention and MLP across four blocks. ' +
        change(2 * block + 2);
    } else if (page === 3) {
      const entries = s.topOutputs.slice(0, 4),
        v = vec(a.final),
        id = entries[candidate].id,
        w = vec(weight('tok_emb'), id),
        terms = v.map((x, i) => x * w[i]),
        d = maxIndex(terms);
      title = 'How do 96 numbers become probabilities?';
      intro =
        'The model normalizes the final vector for “' +
        last +
        '” and compares it with every token’s original embedding. It multiplies matching entries and adds all 96 products to get a score called a logit. Select a candidate to see its calculation.';
      visual =
        choices(
          'candidate',
          entries.map((x) => word(x.id) + ' · ' + percent(x.prob)),
          candidate,
        ) +
        `<div class="calc"><small>Largest product · dimension ${d}</small>${row('Final vector', v, d)}${row('× ' + word(id), w, d)}${row('= Products', terms, d)}
       <div class="math">Sum of 96 products = ${fmt(s.logits[id])} → ${percent(entries[candidate].prob)}</div></div>`;
      note =
        'Softmax raises e to each score and divides by the sum across all ' +
        s.logits.length.toLocaleString() +
        ' tokens. The river applies this same calculation early to preview each block. Only this last distribution goes to the sampler.';
    } else {
      title = 'How does the model pick one token?';
      intro =
        'The app lowers the scores of recently used whole words, keeps tokens with at least 8% of the leader’s adjusted probability, then rescales their chances to total 100%.';
      if (s.lottery) {
        const {entries, draw} = s.lottery,
          r = trial ?? draw;
        let total = 0,
          chosen = entries.at(-1).id;
        const bars = entries
          .map(({id, prob}, i) => {
            if (total <= r && r < total + prob) chosen = id;
            total += prob;
            return `<i title="${word(id).replaceAll('"', '&quot;')} · ${percent(prob)}" style="width:${100 * prob}%;background:${colors[i % colors.length]}"></i>`;
          })
          .join('');
        if (trial === null) chosen = s.tokenId;
        const list = entries.slice(0, 4);
        if (!list.some((x) => x.id === chosen))
          list.push(entries.find((x) => x.id === chosen));
        visual = `<div class="calc"><small>${entries.length} eligible · model probability → chance of selection</small>
         <div class="odds">${list.map((x) => `<span style="color:${colors[entries.indexOf(x) % colors.length]}">${word(x.id)} &nbsp; ${percent(a.checkpoints.at(-1).probs[x.id])} → ${percent(x.prob)}</span>`).join('')}</div>
         <div class="lottery">${bars}<b style="left:${100 * r}%"></b></div>
         <div class="math">${trial === null ? 'Original draw' : 'Practice draw'} &nbsp; ${r.toFixed(5)} → “${word(chosen)}”</div></div>
         <button data-roll>Draw again</button> <button data-original>Original draw</button>`;
        note =
          (entries.length === 1
            ? 'Only one token survived. Try “Thus saith the LORD” for a real choice. '
            : 'A random number between 0 and 1 lands in one colored interval. Wider intervals win more often. ') +
          'Practice draws leave your text unchanged. Next token appends “' +
          escape(s.token) +
          '” to the input and runs the same process again.';
      } else {
        visual =
          '<div class="calc">Fixed token · ' + escape(s.token) + '</div>';
        note =
          'This token was manually chosen or held fixed during a knockout. There was no random draw for this comparison.';
      }
    }
    lesson.innerHTML =
      `<h2>${title}</h2><p>${intro}</p>${visual}<p>${note}</p>` +
      (off.size
        ? '<small>Knockouts active · disabled components compute normally but their outputs are replaced before use.</small>'
        : '');
    if (page === 4 || page === 3 || (page === 2 && block === L - 1)) {
      lesson.insertAdjacentHTML(
        'afterbegin',
        page === 3
          ? '<button data-page="4">Sampling →</button>'
          : '<button data-page="3">How scores become probabilities</button>',
      );
    }
    const slider = $('dimension');
    if (slider)
      slider.oninput = () => {
        dim = +slider.value;
        lesson.querySelectorAll('.heat').forEach((el) => {
          el.querySelector('.selectedDim')?.classList.remove('selectedDim');
          el.children[dim].classList.add('selectedDim');
        });
        const vectors = [
          vec(weight('tok_emb'), s.windowIds[pos]),
          vec(weight('pos_emb'), pos),
          vec(a.embeddings, pos),
        ];
        lesson
          .querySelectorAll('.numbers b')
          .forEach((b, i) => (b.textContent = fmt(vectors[i][dim])));
        slider.previousSibling.textContent = 'Dimension ' + dim + ' ';
      };
  }
  return {
    update,
    load(step) {
      s = step;
      pos = s.lastPos;
      trial = null;
      candidate = 0;
    },
  };
}
