// The attention close-up. It opens on the text as each head reads it; the
// numbers behind one head are a click further in.
import {needsSpaceBefore} from './tokenizer.js';

// Where a head mostly looks, in words. `weights` is the last token's row.
export function describeReading(weights, tokens) {
  const last = weights.length - 1;
  const i = weights.indexOf(Math.max(...weights));
  const back = last - i;
  const word = `“${tokens[i]}”`;
  const share = Math.round(100 * weights[i]) + '%';
  if (weights[i] < 0.3) return `Spread out, most on ${word} (${share})`;
  if (!back) return `Mostly ${word} itself (${share})`;
  if (back === 1) return `Mostly the word before, ${word} (${share})`;
  return `Mostly ${word}, ${back} words back (${share})`;
}

// Follow the final query through one head. Use the actual forward-pass
// probabilities, even when an intervention later replaces the mixed vector.
export function traceHead(s, b, h, config, d) {
  const {d_model: D, head_dim: N} = config,
    layer = s.activations.layers[b];
  const vector = (key, i) =>
    layer[key].subarray(i * D + h * N, i * D + (h + 1) * N);
  const query = vector('q', s.lastPos);
  const rows = s.windowTokens.map((token, i) => {
    const q = vector('q', i),
      k = vector('k', i),
      v = vector('v', i);
    const dot = query.reduce((sum, x, j) => sum + x * k[j], 0);
    const weight = s.attention[b][h][s.lastPos][i];
    return {
      token,
      i,
      q,
      k,
      v,
      dot,
      score: dot / Math.sqrt(N),
      weight,
      part: weight * v[d],
    };
  });
  const max = Math.max(...rows.map((r) => r.score));
  const denominator = rows.reduce((sum, r) => sum + Math.exp(r.score - max), 0);
  return {
    rows,
    query,
    max,
    denominator,
    total: rows.reduce((sum, r) => sum + r.part, 0),
  };
}

const fmt = (x) =>
  Math.abs(x) > 0 && Math.abs(x) < 0.0005 ? x.toExponential(1) : x.toFixed(3);
const escape = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const steps = ['Project', 'Compare', 'Softmax', 'Mix'];
export function makeHeadTrace({
  root,
  config,
  tensors,
  heads,
  seek,
  back,
  play,
  invalidate,
}) {
  const {head_dim: N, d_model: D} = config;
  let snap,
    off,
    block = -1,
    head = -1,
    d = 0,
    trace,
    phase = -1,
    previous = -1,
    dirty = true,
    math = false, // showing the numbers instead of the words
    shown;
  const get = (selector) => root.querySelector(selector);
  function render() {
    head = heads[block];
    phase = previous = -1;
    dirty = false;
    root.classList.toggle('words', !math);
    if (math) renderMath();
    else renderWords();
  }
  function renderWords() {
    const raw = snap.windowIds.map((id) => config.vocab[id]);
    const query = escape(snap.windowTokens.at(-1));
    const rows = snap.attention[block].map((reads, h) => {
      const weights = reads[snap.lastPos];
      const max = Math.max(...weights);
      const muted = off.has('a' + block) || off.has('a' + block + 'h' + h);
      const text = raw.map(
        (token, i) =>
          `${needsSpaceBefore(raw[i - 1], token) ? ' ' : ''}<span class="${i === snap.lastPos ? 'last' : ''}" style="--w:${weights[i].toFixed(3)};--r:${(weights[i] / max).toFixed(3)}" title="${(100 * weights[i]).toFixed(1)}%">${escape(token.replace(/^##/, ''))}</span>`,
      );
      return `<div class="htHead ${muted ? 'muted' : ''}"><div><strong>Head ${h}</strong><span>${muted ? 'Muted, so this is ignored' : escape(describeReading(weights, snap.windowTokens))}</span></div><p>${text.join('')}</p></div>`;
    });
    const size = raw.length <= 14 ? 28 : raw.length <= 36 ? 19 : 15;
    root.innerHTML = `<div class="closeTop"><button data-back>← Back</button><strong>Block ${block} attention</strong>
      <span>${config.n_heads} heads read the same text in their own way</span><button data-math>Show the numbers</button></div>
    <p>“${query}” needs context, so each head looks back and picks out words. The brighter a word, the more of it gets mixed into “${query}”.</p>
    <div class="htHeads" style="--size:${size}px">${rows.join('')}</div>`;
  }
  function renderMath() {
    // Open on the last token, whose query this is. Then leave the scroll alone.
    const key = snap.windowTokens.length + ':' + block;
    const scroll = key === shown ? get('.htRows').scrollTop : 1e6;
    shown = key;
    trace = traceHead(snap, block, head, config, d);
    const {rows, query, total} = trace;
    const max = Math.max(...rows.map((r) => Math.abs(r.part)), 1e-8);
    const vector = (r, key) =>
      `<button data-kind="${key}" aria-label="${key} at position ${r.i}, dimension ${d}">${fmt(r[key][d])}<span>${Array.from(r[key], (x, j) => `<i style="background:${x < 0 ? '#ff9988' : '#75e9db'};opacity:${j === d ? 1 : Math.min(0.85, 0.12 + Math.abs(x) * 0.28)}" class="${j === d ? 'chosen' : ''}"></i>`).join('')}</span></button>`;
    const muted = off.has('a' + block) || off.has('a' + block + 'h' + head);
    root.innerHTML = `<div class="htTop"><button data-back>← Back</button><strong>Block ${block} attention</strong>
    ${Array.from({length: config.n_heads}, (_, h) => `<button data-h="${h}" aria-pressed="${head === h}">H${h}</button>`).join('')}
    <label>Dimension <select aria-label="Head dimension">${Array.from(query, (_, i) => `<option ${i === d ? 'selected' : ''}>${i}</option>`).join('')}</select></label>
    <button data-play>▶ Replay head</button><button data-math>Show the words</button></div>
    <div class="htSteps">${steps.map((step, i) => `<button data-step="${i}">${i + 1} · ${step}</button>`).join('')}</div>
    <input type="range" aria-label="Scrub attention" min="0" max="1" step=".001">
    <div class="htText"></div>
    <div class="htGrid htLabels"><span>Position</span><span>Query</span><span>Key</span><span>Value</span><span>Q · K / √${N}</span><span>Weight</span><span>Weight × value</span></div>
    <div class="htRows">${rows
      .map(
        (
          r,
        ) => `<div class="htGrid ${r.i === snap.lastPos ? 'last' : ''}" data-row="${r.i}">
    <span>${r.i} · ${escape(r.token)}</span>${vector(r, 'q')}${vector(r, 'k')}${vector(r, 'v')}
    <button data-kind="score">${fmt(r.score)}</button>
    <button data-kind="weight"><i style="width:${100 * r.weight}%"></i>${fmt(100 * r.weight)}%</button>
    <button data-kind="part"><i style="width:${(48 * Math.abs(r.part)) / max}%;${r.part < 0 ? 'right:50%;background:#ff9988' : 'left:50%'}"></i>${fmt(r.part)}</button></div>`,
      )
      .join('')}</div>
    <div class="htSum"><span class="htRunning"></span>${muted ? 'Muted · mixture before replacement' : 'Sum of all ' + rows.length + ' contributions'} → <button data-kind="sum">Output [${d}] = ${fmt(total)}</button></div>
    <div class="htFormula" aria-live="polite"></div>`;
    get('.htRows').scrollTop = scroll;
    const panel = get('.htRows');
    const last = panel.lastElementChild;
    const qCell = last.querySelector('[data-kind=q]');
    const kCell = last.querySelector('[data-kind=k]');
    const start = qCell.offsetLeft + qCell.offsetWidth - 13,
      end = kCell.offsetLeft + 13;
    const lines = rows.map((r, i) => {
      const y =
        panel.children[i].offsetTop + panel.children[i].offsetHeight / 2;
      const from = last.offsetTop + last.offsetHeight / 2;
      return `<path pathLength="1" d="M${start} ${from} C${end} ${from} ${start} ${y} ${end} ${y}"/>`;
    });
    panel.insertAdjacentHTML(
      'beforeend',
      `<svg aria-hidden="true" width="100%" height="${last.offsetTop + last.offsetHeight}">${lines.join('')}</svg>`,
    );
  }
  function explain(btn) {
    const {query, max, denominator, rows, total} = trace;
    const r = rows[+btn.closest('[data-row]')?.dataset.row];
    const kind = btn.dataset.kind;
    let text;
    if (kind === 'sum')
      text =
        'Σ (weight × value [' +
        d +
        ']) = ' +
        fmt(total) +
        ' · This is one of ' +
        N +
        ' outputs from head ' +
        head +
        '.';
    else if (kind === 'score')
      text =
        'Last query × key ' +
        r.i +
        ' · Sum all ' +
        N +
        ' products, including ' +
        fmt(query[d]) +
        ' × ' +
        fmt(r.k[d]) +
        '. Score = ' +
        fmt(r.dot) +
        ' / √' +
        N +
        ' = ' +
        fmt(r.score);
    else if (kind === 'weight')
      text =
        'Subtract the largest score for stability. exp(' +
        fmt(r.score) +
        ' − ' +
        fmt(max) +
        ') / ' +
        fmt(denominator) +
        ' = ' +
        fmt(100 * r.weight) +
        '% · denominator sums all exponentials.';
    else if (kind === 'part')
      text =
        'Position ' +
        r.i +
        ' · ' +
        fmt(100 * r.weight) +
        '% × ' +
        fmt(r.v[d]) +
        ' = ' +
        fmt(r.part) +
        ' added to output [' +
        d +
        '].';
    else {
      const key = 'block.' + block + '.attn.',
        suffix = '_' + kind.toUpperCase();
      const w = tensors.get(key + 'W' + suffix),
        col = head * N + d;
      const bias = tensors.get(key + 'b' + suffix)[col];
      const x = snap.activations.layers[block].ln1.subarray(
        r.i * D,
        (r.i + 1) * D,
      );
      let j = 0;
      for (let i = 1; i < D; i++)
        if (Math.abs(x[i] * w[i * D + col]) > Math.abs(x[j] * w[j * D + col]))
          j = i;
      text =
        kind.toUpperCase() +
        '[' +
        d +
        '] = ' +
        D +
        ' normalized inputs × learned weights, summed with bias ' +
        fmt(bias) +
        ' → ' +
        fmt(r[kind][d]) +
        '. Largest term is x[' +
        j +
        '] · ' +
        fmt(x[j]) +
        ' × ' +
        fmt(w[j * D + col]) +
        '.';
    }
    get('.htFormula').textContent = text;
  }
  for (const event of ['pointerover', 'focusin', 'click'])
    root.addEventListener(event, (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const data = btn.dataset;
      if (data.kind) return explain(btn);
      if (event !== 'click') return;
      const start = 2 * block;
      if ('back' in data) back(block);
      if ('math' in data) {
        math = !math;
        shown = null;
        render();
        get('[data-math]').focus({preventScroll: true});
      }
      if ('play' in data) play(start);
      // Stop one scrub tick before the next caption so the diagram is complete.
      if ('step' in data)
        seek(
          start + (+data.step === 3 ? 1 : (+data.step + 1) / 4 - 0.001),
          start + 1,
        );
      if ('h' in data) {
        heads[block] = +data.h;
        invalidate();
        seek(start + 1);
        render();
        get('[data-h="' + head + '"]').focus({preventScroll: true});
      }
    });
  root.addEventListener('input', (e) => {
    if (e.target.matches('input'))
      seek(2 * block + Number(e.target.value), 2 * block + 1);
    if (e.target.matches('select')) {
      d = +e.target.value;
      render();
      get('select').focus({preventScroll: true});
    }
  });
  return {
    showWords() {
      math = false;
      dirty = true;
    },
    load(s, disabled) {
      snap = s;
      off = disabled;
      dirty = true;
    },
    // `transform` places it over the network. `opacity` 0 hides it.
    sync(transform, b, t, opacity) {
      root.hidden = !opacity || !snap;
      if (root.hidden) return;
      if (block !== b || heads[b] !== head || dirty) {
        block = b;
        render();
      }
      root.style.transform = transform;
      root.style.opacity = opacity;
      const u = Math.min(1, Math.max(0, t - 2 * b));
      if (u === previous) return;
      previous = u;
      // the words light up while this attention runs
      root.style.setProperty('--lit', u);
      if (!math) return;
      get('input').value = u;
      const next = Math.min(3, Math.floor(u * 4));
      for (let i = 0; i < 4; i++)
        root.style.setProperty('--p' + i, Math.max(0, Math.min(1, u * 4 - i)));
      const rows = trace.rows;
      const done = Math.floor(Math.max(0, 4 * u - 3) * rows.length);
      const running = get('.htRunning');
      if (next === 3 && u < 1) {
        running.textContent =
          'First ' +
          done +
          ' of ' +
          rows.length +
          ' → ' +
          fmt(rows.slice(0, done).reduce((sum, r) => sum + r.part, 0));
      } else running.textContent = '';
      root.querySelectorAll('[data-row]').forEach((el, i) => {
        el.classList.toggle('adding', next === 3 && i === done);
        el.style.setProperty(
          '--share',
          Math.min(1, Math.max(0, (4 * u - 3) * rows.length - i)),
        );
      });
      if (next === phase) return;
      phase = next;
      root.dataset.phase = phase;
      root
        .querySelectorAll('[data-step]')
        .forEach((el, i) => el.setAttribute('aria-pressed', i === phase));
      get('.htText').textContent = [
        'Three learned matrices turn each token into a query (what to look for), a key (what to match) and a value (what to share). Each strip has ' +
          N +
          ' numbers.',
        'Only the last query (“' +
          snap.windowTokens.at(-1) +
          '”) is needed here. Multiply it by each key, sum the products and divide by √' +
          N +
          '.',
        'Exponentiate each score and divide by the sum. The weights add up to 100%. Larger scores get more of the mixture.',
        'Multiply each value by its weight and sum down the column. The model repeats this for all ' +
          N +
          ' dimensions, then combines the heads.',
      ][phase];
      get('.htFormula').textContent =
        'Hover or tap a number to see the calculation.';
    },
  };
}
