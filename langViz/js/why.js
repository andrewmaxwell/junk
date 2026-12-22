// "What led to this word?": how far each part of the network pushed the word's
// score, in the order the parts run, filling in as playback reaches them. A push
// is bookkeeping, so selecting a part turns it off, which is the real test.
import {showToken} from './tokenizer.js';

const escape = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function makeWhy({root, vocab, chance, toggle}) {
  let snap, off, end;
  let scale, shown; // one bar scale per word, so turning parts off compares
  const partOf = (key) => {
    const [, kind, block, head] = /^([am])(\d+)(?:h(\d+))?$/.exec(key);
    return `Block ${block} ${kind === 'm' ? 'MLP' : head == null ? 'attention' : 'head ' + head}`;
  };
  // What turning parts off did to this word, on this exact text.
  function verdict() {
    if (!off.size) return '';
    const {intact, tokenId} = snap;
    const top = snap.topOutputs[0];
    const names = [...off]
      .sort()
      .map((key) => `<button data-key="${key}">${partOf(key)} ×</button>`)
      .join('');
    const result = intact
      ? `<p>“${escape(snap.token)}” went from ${chance(intact.probs[tokenId])} to <b>${chance(intact.now[tokenId])}</b>. ` +
        (top.id === tokenId
          ? 'It is still the top guess.'
          : `The top guess is now “${escape(showToken(vocab[top.id]))}” (${chance(top.prob)}).`) +
        '</p>'
      : '';
    return `<div class="whyOff"><small>Turned off</small>${names}<button data-key="">Turn all back on</button>${result}</div>`;
  }
  function render() {
    const {parts, maxAbs} = snap.attribution;
    const word = snap.windowIds.join() + '>' + snap.tokenId;
    scale = word === shown ? Math.max(scale, maxAbs) : maxAbs;
    shown = word;
    const rows = parts.map(({kind, block, value}, i) => {
      const key = kind === 'emb' ? null : (kind === 'attn' ? 'a' : 'm') + block;
      const name = key
        ? partOf(key)
        : `“${escape(snap.windowTokens.at(-1))}” itself`;
      const size = (50 * Math.abs(value)) / scale;
      const muted = key && off.has(key);
      const inside = `<span class="whyName ${kind}">${name}</span>
        <span class="whyTrack"><i class="${value < 0 ? 'against' : ''}" style="width:${size}%"></i></span>
        <span class="whyValue">${muted ? 'off' : (value < 0 ? '−' : '+') + Math.abs(value).toFixed(1)}</span>`;
      return key
        ? `<button class="whyRow" data-i="${i}" data-key="${key}" aria-pressed="${!!muted}" title="${muted ? 'Turn it back on' : 'Turn it off'}">${inside}</button>`
        : `<div class="whyRow" data-i="${i}">${inside}</div>`;
    });
    root.innerHTML = `<h2></h2>
      <p>Each part of the network adds to the word’s score or takes away from it. The highest scores get the best odds.</p>
      <div class="whyRows">${rows.join('')}</div>
      ${verdict() || '<p class="whyNote">A big push isn’t proof that a part was needed. Select one to turn it off and find out.</p>'}`;
  }
  root.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    const {key} = button.dataset;
    toggle(key || null);
    if (key) root.querySelector(`.whyRow[data-key="${key}"]`)?.focus();
  });
  return {
    load(s, disabled, last) {
      snap = s;
      off = disabled;
      end = last;
      if (!root.hidden) render();
    },
    open: render,
    // Parts that have not run yet stay blank, and so does the word.
    seek(t) {
      if (root.hidden || !root.firstChild) return;
      const title =
        t < end
          ? 'What is leading to the next word?'
          : `What led to “${snap.token}”?`;
      const h2 = root.querySelector('h2');
      if (h2.textContent !== title) h2.textContent = title;
      root.classList.toggle('early', t < end);
      for (const row of root.querySelectorAll('[data-i]'))
        row.style.setProperty(
          '--ran',
          Math.min(1, Math.max(0, t - row.dataset.i + 1)),
        );
    },
  };
}
