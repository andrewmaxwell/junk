// Middle distance on the same 8-slot block as the network. All geometry
// below is local to one 1200-unit block. No extra inference is needed.
const fmt = (n) => n.toFixed(2);
const signed = (n) => (n >= 0 ? '+' : '') + fmt(n);
const percent = (p) =>
  p < 0.0001 ? '<0.01%' : p > 0.9999 ? '>99.99%' : fmt(100 * p) + '%';
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
const strongest = (xs) =>
  xs.reduce((best, x, i) => (Math.abs(x) > Math.abs(xs[best]) ? i : best), 0);

// Group the tail by position, never by token ID: identical words may receive
// very different weights. Preserve the total mass rather than renormalizing.
export function attentionRows(weights, tokens) {
  const rows = weights
    .map((p, i) => ({p, i, label: tokens[i]}))
    .sort((a, b) => b.p - a.p);
  if (rows.length <= 5) return rows;
  return [
    ...rows.slice(0, 4),
    {
      p: rows.slice(4).reduce((s, r) => s + r.p, 0),
      i: -1,
      label: 'Other ' + (rows.length - 4),
    },
  ];
}

export function mlpTrace(layer, weights, bias) {
  const D = bias.length,
    F = weights.length / D;
  const write = layer.mlp_write.slice(-D),
    d = strongest(write);
  const post = layer.mlp_post.slice(-F);
  const terms = Array.from(post, (v, n) => v * weights[n * D + d]);
  const total = terms.reduce((x, v) => x + v, bias[d]);
  return {terms, d, total, unit: strongest(terms), bias: bias[d]};
}

function attentionDiagram(s, b, h, disabled) {
  const rows = attentionRows(s.attention[b][h][s.lastPos], s.windowTokens);
  let offset = 0;
  const streams = rows
    .map(({p, i, label}, rank) => {
      const y = 16 + ((rank + 0.5) * 220) / rows.length;
      const end = 46 + 160 * (offset + p / 2);
      offset += p;
      const size = (160 * p) / 2,
        start = p * 18;
      const path = `M210 ${y - start} C325 ${y - start} 325 ${end - size} 447 ${end - size} V${end + size} C325 ${end + size} 325 ${y + start} 210 ${y + start}Z`;
      const color = i < 0 ? '#68758e' : i === s.lastPos ? '#ffce84' : '#76dedb';
      const line = `M210 ${y} C325 ${y} 325 ${end} 447 ${end}`;
      return `<g><title>${i < 0 ? 'Remaining positions' : 'Position ' + i} · ${esc(label)} · ${percent(p)}</title>
    <text x="0" y="${y}" fill="${color}">${esc(label.length > 9 ? label.slice(0, 8) + '…' : label)}</text>
    <text x="196" y="${y}" text-anchor="end" fill="#e1e7f0">${percent(p)}</text>
    <path fill="${color}" fill-opacity=".54" d="${path}"/>
    ${p > 0.01 ? `<path d="${line}" class="current" stroke="${color}" stroke-width="${1 + p * 3}"/>` : ''}
    <rect x="447" y="${end - size}" width="10" height="${2 * size}" fill="${color}"/></g>`;
    })
    .join('');
  return `<svg viewBox="0 0 510 250" role="img" aria-label="Attention weights for head ${h}">${streams}
 <text transform="translate(487 126) rotate(-90)" text-anchor="middle" fill="#aabbd2">${disabled ? 'Replaced' : 'Weighted mix'}</text></svg>`;
}

function neuronDiagram(trace) {
  const {terms, unit} = trace,
    max = Math.abs(terms[unit]) || 1;
  const width = 508 / terms.length;
  const bars = terms
    .map((v, i) => {
      const h = (Math.abs(v) / max) * 98;
      return `<rect x="${1 + i * width}" y="${v > 0 ? 125 - h : 125}" width="${width}" height="${h}" fill="${v > 0 ? '#7de1d3' : '#ff9383'}"><title>Neuron ${i} · ${v.toFixed(4)}</title></rect>`;
    })
    .join('');
  return `<svg viewBox="0 0 510 250" role="img" aria-label="Signed contributions from all ${terms.length} neurons">
 <path d="M0 125 H510" stroke="#71849d" stroke-width="1"/>
 ${bars}
 <text x="${unit < terms.length / 2 ? 505 : 2}" text-anchor="${unit < terms.length / 2 ? 'end' : 'start'}" y="25" fill="#7de1d3">+ adds</text>
 <text x="${unit < terms.length / 2 ? 505 : 2}" text-anchor="${unit < terms.length / 2 ? 'end' : 'start'}" y="226" fill="#ff9383">− subtracts</text></svg>`;
}

export function makeBlockFlow({
  config,
  tensors,
  root,
  seek,
  detail,
  toggle,
  heads,
}) {
  const panels = Array.from({length: config.n_layers}, (_, b) => {
    const panel = document.createElement('section');
    panel.className = 'blockFlow';
    panel.setAttribute('aria-label', 'Block ' + b);
    panel.style.left = 1200 * b + 'px';
    root.append(panel);
    panel.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const data = btn.dataset;
      if ('head' in data) {
        heads[b] = +data.head;
        seek(2 * b + 1);
        refresh(b);
      } else if ('seek' in data) seek(+data.seek);
      else if ('toggle' in data)
        toggle(data.toggle, 2 * b + (data.toggle[0] === 'm' ? 2 : 1));
      else if ('detail' in data) {
        const i = +data.detail;
        seek(i);
        detail(i + 1);
      }
    });
    return panel;
  });
  let snap,
    off,
    dirty = true,
    lastTime = -1;
  function refresh(b) {
    const s = snap,
      panel = panels[b],
      h = heads[b],
      key = 'a' + b + 'h' + h;
    const disabled = off.has(key) || off.has('a' + b);
    const trace = mlpTrace(
      s.activations.layers[b],
      tensors.get('block.' + b + '.mlp.down.w'),
      tensors.get('block.' + b + '.mlp.down.b'),
    );
    const {unit, d, terms, total} = trace;
    const query = esc(s.windowTokens.at(-1)),
      target = esc(s.token);
    const buttons = s.attention[b]
      .map(
        (_, n) =>
          `<button data-head="${n}" aria-label="Head ${n}" aria-pressed="${n === h}" class="${off.has('a' + b + 'h' + n) ? 'muted' : ''}">H${n}</button>`,
      )
      .join('');
    const layer = s.activations.layers[b];
    const vectors = [
      b ? s.activations.layers[b - 1].residual : s.activations.embeddings,
      layer.residual_mid,
      layer.residual,
    ].map((v) => v.slice(-config.d_model));
    const max = Math.max(
      ...vectors.flatMap((v) => Array.from(v, Math.abs)),
      1e-9,
    );
    const stages = ['Before', 'After attention', 'After MLP']
      .map((label, j) => {
        const i = b * 2 + j,
          point = s.activations.checkpoints[i],
          p = point.probs[s.tokenId];
        const heat = Array.from(
          vectors[j],
          (x, n) =>
            `<rect x="${n * 3}" fill="${x > 0 ? '#82e8d6' : '#ff9988'}" fill-opacity="${0.12 + 0.88 * Math.sqrt(Math.abs(x) / max)}" width="2.5" height="24"/>`,
        ).join('');
        return `<button data-seek="${i}"><span>${label}</span><b>${percent(p)}</b><i style="--mass:${p * 100}%"></i><svg viewBox="0 0 288 24" aria-label="96 vector entries">${heat}</svg></button>`;
      })
      .join('');
    const focused = panel.contains(document.activeElement)
      ? [...panel.querySelectorAll('button')].indexOf(document.activeElement)
      : -1;
    panel.innerHTML = `<div class="blockHeading"><strong>Block ${b}</strong><span>Updating “${query}” · position ${s.lastPos}</span></div>
   <div class="operations">
    <div class="mix">
     <button class="drill" data-detail="${2 * b + 1}">Attention ↗</button><button class="ablate" data-toggle="a${b}">${off.has('a' + b) ? 'Restore attention' : 'Mute attention'}</button>
     <div class="flowOptions">${buttons}${off.has('a' + b) ? '' : `<button class="ablate" data-toggle="${key}">${disabled ? 'Restore' : 'Mute'} H${h}</button>`}</div>
     ${attentionDiagram(s, b, h, disabled)}
     <p>${disabled ? 'This mix is replaced before it reaches the stream.' : 'Head ' + h + ' mixes token values in these proportions. Select a head to compare weights.'}</p>
    </div>
    <div class="transform">
     <button class="drill" data-detail="${2 * b + 2}">MLP ↗</button>
     <div class="flowOptions"><span>Dimension ${d} · largest update</span><button class="ablate" data-toggle="m${b}">${off.has('m' + b) ? 'Restore MLP' : 'Mute MLP'}</button></div>
     ${neuronDiagram(trace)}
     <p>${off.has('m' + b) ? 'The MLP still runs, but its update is replaced.' : 'Neuron ' + unit + ' contributes ' + signed(terms[unit]) + '. All ' + terms.length + ' neurons plus bias write ' + signed(total) + ' to this dimension.'}</p>
    </div>
   </div>
   <div class="probeTitle">Preview at each step · probability of “${target}”</div>
   <div class="probes">${stages}</div>
   <div class="flowLegend">96 numbers at each step · <span>positive</span> / <em>negative</em> · select a step to inspect</div>`;
    if (focused >= 0)
      panel.querySelectorAll('button')[focused]?.focus({preventScroll: true});
    if (off.size && s.intact) {
      panel.querySelector('.probeTitle').textContent =
        'Final chance of “' +
        s.token +
        '” · intact ' +
        percent(s.intact.probs[s.tokenId]) +
        ' → modified ' +
        percent(s.intact.now[s.tokenId]);
    }
    lastTime = -1;
  }
  function sync(view, opacity, t, width) {
    if (root.hidden !== (opacity === 0)) root.hidden = opacity === 0;
    if (!opacity) return;
    if (dirty) {
      panels.forEach((_, b) => refresh(b));
      dirty = false;
    }
    root.style.transform = `translate(${view.tx}px,${view.ty}px) scale(${view.scale})`;
    root.style.opacity = opacity;
    if (root.inert !== opacity < 0.5) root.inert = opacity < 0.5;
    const center = (width / 2 - view.tx) / view.scale;
    panels.forEach((panel, b) => {
      const distance = Math.abs(center / 1200 - b - 0.5);
      panel.style.opacity = Math.max(0.24, Math.min(1, 1.55 - 1.4 * distance));
    });
    if (lastTime === t) return;
    root.style.setProperty('--travel', -t * 190 + 'px');
    if (Math.ceil(t) !== Math.ceil(lastTime)) {
      for (const panel of panels)
        for (const btn of panel.querySelectorAll('[data-seek]'))
          btn.classList.toggle('lit', +btn.dataset.seek === Math.ceil(t));
    }
    lastTime = t;
  }
  return {
    sync,
    load(s, disabled) {
      snap = s;
      off = disabled;
      dirty = true;
    },
    invalidate() {
      dirty = true;
    },
  };
}
