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
    shown;
  const get = (selector) => root.querySelector(selector);
  function render() {
    // Open on the last token, whose query this is. Then leave the scroll alone.
    const key = snap.windowTokens.length + ':' + block;
    const scroll = key === shown ? get('.htRows').scrollTop : 1e6;
    shown = key;
    head = heads[block];
    trace = traceHead(snap, block, head, config, d);
    const {rows, query, total} = trace;
    const max = Math.max(...rows.map((r) => Math.abs(r.part)), 1e-8);
    const vector = (r, key) =>
      `<button data-kind="${key}" aria-label="${key} at position ${r.i}, dimension ${d}">${fmt(r[key][d])}<span>${Array.from(r[key], (x, j) => `<i style="background:${x < 0 ? '#ff9988' : '#75e9db'};opacity:${j === d ? 1 : Math.min(0.85, 0.12 + Math.abs(x) * 0.28)}" class="${j === d ? 'chosen' : ''}"></i>`).join('')}</span></button>`;
    const muted = off.has('a' + block) || off.has('a' + block + 'h' + head);
    root.innerHTML = `<div class="htTop"><button data-back>← Block ${block}</button><strong>Attention</strong>
    ${Array.from({length: config.n_heads}, (_, h) => `<button data-h="${h}" aria-pressed="${head === h}">H${h}</button>`).join('')}
    <label>Dimension <select aria-label="Head dimension">${Array.from(query, (_, i) => `<option ${i === d ? 'selected' : ''}>${i}</option>`).join('')}</select></label>
    <button data-play>▶ Replay head</button></div>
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
    phase = previous = -1;
    dirty = false;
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
    load(s, disabled) {
      snap = s;
      off = disabled;
      dirty = true;
    },
    sync(view, b, t, opacity) {
      root.hidden = !opacity || !snap;
      if (root.hidden) return;
      if (block !== b || heads[b] !== head || dirty) {
        block = b;
        render();
      }
      root.style.transform = `translate(${view.tx + (1200 * b + 300) * view.scale}px,${view.ty - 540 * view.scale}px) scale(${view.scale}) translate(-50%,-50%)`;
      root.style.opacity = opacity;
      const u = Math.min(1, Math.max(0, t - 2 * b));
      if (u === previous) return;
      previous = u;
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
