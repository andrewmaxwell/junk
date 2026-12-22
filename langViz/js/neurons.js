// The MLP close-up: which of a block's neurons are firing on the last token,
// what each one usually fires on, and which words it nudges the prediction
// toward. The wiring underneath is still there for anyone who zooms in further.
import {showToken} from './tokenizer.js';

const COMMON = 500; // words considered when saying what a neuron pushes toward
const ROWS = 5;
const COLUMNS = 48; // of lights
const FIRING = 0.5; // activation that counts as responding

const escape = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// What the neurons mean, read from the weights and the labels file.
export function makeNeuronReader({config, tensors, labels}) {
  const {d_model: D, d_ff: F, vocab} = config;
  // The vocabulary is in order of frequency. Rare words would crowd out the
  // ones the model actually says.
  const ids = [];
  for (let id = 1; id < vocab.length && ids.length < COMMON; id++)
    if (/^([A-Za-z]{2,}|I|O|a)$/.test(vocab[id])) ids.push(id);
  // Each word's score is its embedding dotted with the normalized vector.
  // Subtract the average word: raising every score alike changes nothing.
  const embedding = tensors.get('tok_emb'),
    gain = tensors.get('ln_f.w');
  const average = new Float32Array(D);
  for (const id of ids)
    for (let k = 0; k < D; k++)
      average[k] += (gain[k] * embedding[id * D + k]) / ids.length;
  // How much a neuron raises each common word against the average one, per unit
  // of activation, before the final normalization scales them all alike.
  function scores(block, n) {
    const write = tensors
      .get(`block.${block}.mlp.down.w`)
      .subarray(n * D, (n + 1) * D);
    const mean = write.reduce((sum, x) => sum + x, 0) / D;
    return ids.map((id) => {
      let sum = 0;
      for (let k = 0; k < D; k++)
        sum +=
          (write[k] - mean) * (gain[k] * embedding[id * D + k] - average[k]);
      return {id, push: sum};
    });
  }
  return {
    scores,
    // Every neuron of a block on the last token, hardest firing first.
    ranked(snap, block) {
      const post = snap.activations.layers[block].mlp_post.slice(-F);
      return Array.from(post, (value, n) => ({value, n})).sort(
        (a, b) => b.value - a.value,
      );
    },
    // One neuron in words. `token` is what it is firing on now, as shown.
    describe(block, n, token) {
      const label = labels?.layers[block]?.[n];
      return {
        fires: (label?.t || []).map((t) => ({
          word: showToken(t),
          same: showToken(t) === token,
        })),
        context: (label?.ctx || '').replace(/^[^A-Za-z]+/, ''),
        toward: scores(block, n)
          .sort((a, b) => b.push - a.push)
          .slice(0, 4)
          .map(({id}) => vocab[id]),
      };
    },
  };
}

export const firesOn = ({fires}) =>
  fires.length
    ? fires
        .map(({word, same}) => (same ? `<b>${escape(word)}</b>` : escape(word)))
        .join(', ')
    : 'nothing in particular';

export function makeNeuronView({root, reader, back}) {
  let snap,
    off,
    block = -1,
    dirty = true,
    order,
    max, // the hardest firing
    picked = null; // a light being pointed at
  const get = (selector) => root.querySelector(selector);
  const query = () => snap.windowTokens.at(-1);

  function row({n, value}) {
    const d = reader.describe(block, n, query());
    return `<div class="nvRow" data-n="${n}">
      <span class="nvFiring" title="${value.toFixed(2)}"><i style="width:${(100 * Math.max(0, value)) / max}%"></i></span>
      <span class="nvOn">${firesOn(d)}${d.context ? `<em>…${escape(d.context)}</em>` : ''}</span>
      <span class="nvTo">${d.toward.map(escape).join(', ')}</span></div>`;
  }
  function render() {
    order = reader.ranked(snap, block);
    picked = null;
    const firing = order.filter(({value}) => value > FIRING).length;
    max = Math.max(order[0].value, 1e-6);
    const level = new Float32Array(order.length);
    for (const {n, value} of order) level[n] = Math.max(0, value) / max;
    const top = new Set(order.slice(0, ROWS).map(({n}) => n));
    const muted = off.has('m' + block);
    root.innerHTML = `<div class="closeTop"><button data-back>← Block ${block}</button><strong>MLP</strong>
      <span>${order.length} neurons, each watching for its own patterns</span></div>
    <p>“${escape(query())}” makes ${firing} of them respond. Each light is one neuron, and brighter means firing harder. Point at one to see what it does.</p>
    <div class="nvLights" style="--columns:${COLUMNS}" aria-hidden="true">${Array.from(
      level,
      (x, n) =>
        `<i data-n="${n}" class="${top.has(n) ? 'top' : ''}" style="--x:${x.toFixed(3)}"></i>`,
    ).join('')}</div>
    <div class="nvRow nvHead"><span>Firing</span><span>Usually fires on</span><span>Nudges the next word toward</span></div>
    <div class="nvRows">${order.slice(0, ROWS).map(row).join('')}</div>
    <p class="nvNote">${
      muted
        ? 'This MLP is muted. Its neurons still fire, but only their average output gets through.'
        : 'The lists can look like a jumble, because a small model gives each neuron several jobs.'
    }</p>`;
    dirty = false;
  }
  // Pointing at a light puts that neuron in the last row.
  function pick(n) {
    if (picked === n) return;
    picked = n;
    const rows = get('.nvRows');
    const shown = order.slice(0, ROWS);
    const at = shown.findIndex((o) => o.n === n);
    if (n != null && at < 0) shown[ROWS - 1] = order.find((o) => o.n === n);
    rows.innerHTML = shown.map(row).join('');
    root.querySelectorAll('.nvLights .on').forEach((el) => {
      el.classList.remove('on');
    });
    if (n == null) return;
    get(`.nvLights [data-n="${n}"]`).classList.add('on');
    get(`.nvRows [data-n="${n}"]`).classList.add('on');
  }
  for (const event of ['pointerover', 'click'])
    root.addEventListener(event, (e) => {
      const light = e.target.closest('.nvLights i');
      if (light) pick(+light.dataset.n);
      else if (event === 'click' && e.target.closest('[data-back]'))
        back(block);
    });
  root.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse' && picked != null) pick(null);
  });

  return {
    load(s, disabled) {
      snap = s;
      off = disabled;
      dirty = true;
    },
    // `transform` places it over the network. `opacity` 0 hides it.
    sync(transform, b, t, opacity) {
      root.hidden = !opacity || !snap;
      if (root.hidden) return;
      if (block !== b || dirty) {
        block = b;
        render();
      }
      root.style.transform = transform;
      root.style.opacity = opacity;
      // the neurons light up while this MLP runs
      root.style.setProperty(
        '--lit',
        Math.min(1, Math.max(0, t - (2 * b + 1))),
      );
    },
  };
}
