// langViz — the visualization IS the app. Full-page canvas that auto-generates
// from a fixed prompt and shows each token flowing left->right through the model
// until the output tokens light up, with prompt, transport and stage controls.

import {loadLens, loadModel} from './weights.js';
import {makeTokenizer, showToken} from './tokenizer.js';
import {makeModel, topOf} from './model.js';
import {makeGenerator} from './generate.js';
import {makeRenderer} from './renderer.js';

import {makeGuide} from './guide.js';
import {makeTour} from './tour.js';
import {makeWhy} from './why.js';
import {makeCopying} from './copying.js';

const DEFAULT_PROMPT = 'And it came to';
// Offered while the prompt box has focus: a text, and why it is worth a look.
const EXAMPLES = [
  [DEFAULT_PROMPT, 'nearly certain of the next word'],
  ['And Jesus', 'many words could follow'],
  ['Thus saith the dog', 'one word surprises it'],
  ['the king of Babylon, Nebuchadnezzar the king of', 'reuses what you said'],
  ['And God said, Let there be', 'a famous verse it did not memorize'],
  ['The programmer said unto the', 'spells out a word it never learned'],
];
const TOUR_SEEN = 'langViz.tourSeen';
// Sampling. MIN_P replaces top-k: it keeps every token within MIN_P x the top
// token's probability, so the candidate set narrows when the model is sure and
// widens when it isn't. REP_PENALTY subtracts a flat logit from whole words
// used in the last REP_WINDOW tokens (character-fallback pieces are exempt).
// Set MIN_P to 0 to fall back to TOP_K. Retuned after each retrain.
const TEMPERATURE = 1.0;
const MIN_P = 0.08;
const REP_PENALTY = 0.6;
const REP_WINDOW = 48;
const TOP_K = 40; // only used when MIN_P is 0
const STEP_MS = 850; // playback time per operation
const INPUT_MS = 1400; // pause on the input before the first one
const LOOP_AFTER = 96; // restart from the prompt after this many tokens

// The strip caption states the sampling actually in force. It used to be hard
// coded in index.html and went stale the moment these constants changed.
function describeSampling(config) {
  const cut = MIN_P > 0 ? `min-p ${MIN_P}` : `top ${TOP_K}`;
  const pen = REP_PENALTY > 0 ? ` \u00b7 rep ${REP_PENALTY}` : '';
  return (
    `${config.block_size}-token context \u00b7 KJV-trained \u00b7 ` +
    `sampling T=${TEMPERATURE} / ${cut}${pen}`
  );
}

async function init() {
  const loaded = await loadModel('.');
  const note = document.getElementById('samplingNote');
  // the sampling details are for the curious: a hover, not a line of text
  if (note) note.title = describeSampling(loaded.config);
  const tokenizer = makeTokenizer(loaded.config.vocab);
  // Mean component outputs for knockouts (tools/means.mjs). Shape-checked like
  // the neuron labels below: a file from another training run would ablate
  // with the wrong vectors and nothing would look wrong. Missing or mismatched
  // falls back to zero-ablation, and says so.
  const means = await fetch('./ablation_means.json')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((m) => {
      const {n_layers: nl, d_model: d} = loaded.config;
      // the first few ln_f weights, as tools/means.mjs records them
      const fp = Array.from(
        loaded.tensors.get('ln_f.w').slice(0, 6),
        (x) => +x.toFixed(4),
      ).join(',');
      if (m && m.n_layers === nl && m.d_model === d && m.fingerprint === fp)
        return m;
      console.warn(
        'ablation_means.json missing or for another model — knockouts fall ' +
          'back to zero-ablation (re-run tools/means.mjs).',
      );
      return null;
    });
  const lens = await loadLens(loaded);
  const model = makeModel({...loaded, means, lens});
  const gen = makeGenerator(model, tokenizer);
  // optional: per-neuron max-activating labels (neuron_labels.py). Tolerate absence.
  //
  // The file is keyed only by layer/unit index, so one left over from a
  // different architecture still loads and the inspector then reports confident
  // nonsense — and a file with too FEW layers is worse than none, because the
  // tooltip's missing-entry path reads "this unit rarely fires" rather than
  // admitting it has no data. Check the shape and drop it if it disagrees.
  const neuronLabels = await fetch('./neuron_labels.json')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((n) => {
      if (!n) return null;
      const {n_layers: nl, d_ff: ff} = loaded.config;
      if (n.n_layers === nl && n.d_ff === ff) return n;
      console.warn(
        `neuron_labels.json is for ${n.n_layers}x${n.d_ff}, model is ${nl}x${ff}` +
          ' — ignoring it (re-run neuron_labels.py). Hover inspector disabled.',
      );
      return null;
    });
  const renderer = makeRenderer(
    document.getElementById('viz'),
    loaded,
    neuronLabels,
  );

  document.getElementById('prompt').disabled = false;
  document.getElementById('context').append(document.getElementById('io'));
  renderer.start();

  // URL state: ?p=<prompt>&off=<knockouts>, so a link reproduces the setup
  // (not the exact text — sampling is random).
  const params = new URLSearchParams(location.search);
  const {n_layers: NL, n_heads: NH} = loaded.config;
  const validKey = (k) => {
    const m = /^([am])(\d+)(?:h(\d+))?$/.exec(k);
    return !!m && +m[2] < NL && (m[3] == null || (m[1] === 'a' && +m[3] < NH));
  };
  const off = new Set((params.get('off') || '').split(',').filter(validKey));
  renderer.setKnockouts(off);
  function saveUrl() {
    if (tour.active) return;
    const q = new URLSearchParams();
    if (prompt !== DEFAULT_PROMPT) q.set('p', prompt);
    if (off.size) q.set('off', [...off].sort().join(','));
    const qs = q.toString();
    history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
  }
  const sampling = () => ({
    temperature: TEMPERATURE,
    topk: TOP_K,
    minp: MIN_P,
    repPenalty: REP_PENALTY,
    repWindow: REP_WINDOW,
    off,
  });

  let prompt = (params.get('p') || '').trim() || DEFAULT_PROMPT;
  let editing = false; // the prompt box has focus
  let userPaused = false; // the user asked it to stop
  let inspecting = false; // a word's popover is pinned open
  const isPaused = () => editing || userPaused || inspecting;
  let hasStep = false; // the strip ends in a produced token (vs. bare prompt)
  gen.reset(prompt, off);

  // The text so far, ending in the token just produced. The renderer draws
  // attention curves from its words.
  const strip = document.getElementById('strip');
  const esc = (s) =>
    s.replace(
      /[&<>"]/g,
      (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c],
    );
  const glyph = (tok) =>
    tok.startsWith('##') ? tok.slice(2) : tok === '<UNK>' ? '◌' : tok;

  // Every word is tinted by how SURPRISED the model was to see it there (bits
  // = -log2 p, from gen.records), and carries its absolute index so clicking it
  // can open the inspector.
  const bits = (rec) => -Math.log2(Math.max(rec.p, 1e-12));
  const SURPRISE_LO = 5,
    SURPRISE_HI = 17; // bits: tint starts / saturates
  function surpriseAttr(a) {
    const rec = gen.records[a];
    if (!rec) return '';
    const t = Math.min(
      Math.max((bits(rec) - SURPRISE_LO) / (SURPRISE_HI - SURPRISE_LO), 0),
      1,
    );
    return t > 0 ? ` style="--s:${t.toFixed(2)}"` : '';
  }
  // All of the text is shown, so its lines never reflow as the window slides.
  // Words the model can no longer see are dimmed. `data-w` is a word's place in
  // the window, `data-a` its place in the text.
  function renderStrip() {
    const end = hasStep ? gen.length - 1 : gen.length; // what the model read
    const start = Math.max(0, end - model.config.block_size);
    const tokens = gen.ids.map((id) => tokenizer.idToToken(id));
    let patchEnd = -1;
    strip.innerHTML = tokens
      .map((tok, a) => {
        const rec = gen.records[a];
        const cls = [
          a === end ? 'n' : a < gen.promptLength ? 'p' : 'g',
          rec?.chosen && 'chosen',
          tok.startsWith('##') && 'piece',
          a < start && 'past',
          hasStep && a === end - 1 && 'query',
        ];
        const seen = a >= start && a < end ? ` data-w="${a - start}"` : '';
        const tint = a === end ? '' : surpriseAttr(a);
        const space = tokenizer.needsSpaceBefore(tokens[a - 1] ?? null, tok);
        // while “Is it copying?” is open, the pieces it found
        const patch = copying.patch(a);
        const open = patch
          ? `<span class="patch${patch.cls}" style="${patch.style}">`
          : '';
        if (patch) patchEnd = patch.end;
        const close = a + 1 === patchEnd ? '</span>' : '';
        return `${space ? ' ' : ''}${open}<span class="${cls.filter(Boolean).join(' ')}"${seen} data-a="${a}"${tint}>${esc(glyph(tok))}</span>${close}`;
      })
      .join('');
    // large and centered until it needs the room
    strip.classList.remove('long');
    strip.classList.toggle(
      'long',
      tokens.length > 16 || strip.scrollHeight > strip.clientHeight,
    );
    strip.classList.toggle('over', strip.scrollHeight > strip.clientHeight + 2);
    syncInspector();
    showEnd();
  }
  // keep the newest words in view, whichever way the strip overflows
  const showEnd = () => strip.scrollTo(strip.scrollWidth, strip.scrollHeight);

  // ---- “Is it copying?” ----
  // The model's opinion of what follows `ids`, as it is now (knockouts too).
  const probsAfter = (ids) =>
    model
      .forward(ids.slice(-model.config.block_size), off)
      .activations.checkpoints.at(-1).probs;
  let asked = {}; // the last text asked about, since every row asks about it
  const after = (ids) => {
    const key = ids.join() + '|' + [...off].join();
    if (asked.key !== key) asked = {key, probs: probsAfter(ids)};
    return asked.probs;
  };
  const copying = makeCopying({
    root: document.getElementById('copying'),
    loaded,
    tokenizer,
    chance: (p) => fmtP(p),
    // not the word still being predicted
    text: () => (hasStep && elapsed < end ? gen.ids.slice(0, -1) : gen.ids),
    typed: () => gen.promptLength,
    guesses: (ids) => topOf(after(ids), 1, 3).map((o) => o.id),
    // a word it has to spell is as likely as all of its pieces in a row
    odds: (ids, word) =>
      word.reduce(
        (p, id, i) =>
          p * (i ? probsAfter([...ids, ...word.slice(0, i)]) : after(ids))[id],
        1,
      ),
    redraw: () => renderStrip(),
  });

  // ---- word inspector: what did the model expect here? ----
  // Hover (or tap) a word for the probability the model gave it and what it
  // expected instead. Click pins it, pauses generation, and makes the
  // alternatives buttons: picking one rewrites the text from that word on.
  const tip = Object.assign(document.createElement('div'), {id: 'tokTip'});
  document.body.appendChild(tip);
  let tipAbs = -1; // absolute index shown, -1 = hidden
  // tiny probabilities read better as odds: "1 in 12k" rather than 0.008%
  const fmtP = (p) => {
    if (p > 0.995) return `${Math.min(99.99, p * 100).toFixed(2)}%`;
    if (p >= 0.095) return `${(p * 100).toFixed(0)}%`;
    if (p >= 0.001) return `${(p * 100).toFixed(1)}%`;
    const n = 1 / p,
      big = n >= 1e6,
      v = big ? n / 1e6 : n / 1e3;
    return `1 in ${v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString('en')}${big ? 'M' : 'k'}`;
  };
  // The whole word that token `a` helps spell, or null if it is a token itself.
  function spelledWord(a) {
    const isPiece = (i) =>
      i < gen.length && tokenizer.idToToken(gen.ids[i]).startsWith('##');
    let start = a;
    while (start > 0 && isPiece(start)) start--;
    let end = a + 1;
    while (isPiece(end)) end++;
    return end - start > 1
      ? gen.ids
          .slice(start, end)
          .map((id) => glyph(tokenizer.idToToken(id)))
          .join('')
      : null;
  }
  function showInspector(a, pinned) {
    const span = strip.querySelector(`[data-a="${a}"]`);
    if (!span) {
      hideInspector();
      return;
    }
    tipAbs = a;
    inspecting = pinned;
    tip.classList.toggle('pinned', pinned);
    const word = esc(glyph(tokenizer.idToToken(gen.ids[a])));
    const whole = spelledWord(a);
    const split = whole
      ? `<div class="tt-dim">one piece of “${esc(whole)}”, a word too rare to have its own token</div>`
      : '';
    const rec = gen.records[a];
    let html;
    if (!rec) {
      html = `<div class="tt-h"><b>${word}</b></div><div class="tt-dim">${
        a === 0
          ? 'the first token — nothing came before it to predict it from'
          : 'scrolled out of the model’s window'
      }</div>${split}`;
    } else {
      const b = bits(rec);
      const verdict =
        b < 2
          ? 'unsurprising'
          : b < SURPRISE_LO
            ? 'plausible'
            : b < 10
              ? 'surprising'
              : 'very surprising';
      html =
        `<div class="tt-h"><b>${word}</b> · ${fmtP(rec.p)} · rank ${rec.rank} · ${b.toFixed(1)} bits</div>` +
        `<div class="tt-dim"><span class="${b < SURPRISE_LO ? '' : 'sur'}">${verdict}</span> to the model${rec.chosen ? ' · you chose it' : ''}${off.size ? ' · with knockouts' : ''}</div>${split}` +
        `<div class="tt-sub">it expected</div><div class="tt-alts">`;
      for (const o of rec.top) {
        const same = o.id === gen.ids[a];
        html += `<button type="button" data-id="${o.id}"${same ? ' class="same"' : ''}>${esc(glyph(tokenizer.idToToken(o.id)))} <span>${fmtP(o.prob)}</span></button>`;
      }
      html += `</div><div class="tt-dim">${pinned ? 'pick one to rewrite the text from here' : 'click to pin · then pick one to rewrite from here'}</div>`;
    }
    tip.innerHTML = html;
    tip.style.display = 'block';
    const r = span.getBoundingClientRect();
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(6, r.left + r.width / 2 - tw / 2), window.innerWidth - tw - 6)}px`;
    tip.style.top = `${r.bottom + 8}px`;
    for (const el of strip.querySelectorAll('.inspected'))
      el.classList.remove('inspected');
    span.classList.add('inspected');
  }
  function hideInspector() {
    tipAbs = -1;
    inspecting = false;
    tip.style.display = 'none';
    for (const el of strip.querySelectorAll('.inspected'))
      el.classList.remove('inspected');
  }
  // after the strip re-renders: keep a pinned popover current, drop a hover one
  function syncInspector() {
    if (tipAbs < 0) return;
    if (inspecting && tipAbs < gen.length) showInspector(tipAbs, true);
    else hideInspector();
  }
  strip.addEventListener('pointerover', (e) => {
    const span = e.target.closest('[data-a]');
    if (span && e.pointerType === 'mouse' && !inspecting && !copying.ready)
      showInspector(+span.dataset.a, false);
  });
  strip.addEventListener('pointerout', (e) => {
    if (
      !inspecting &&
      e.target.closest('[data-a]') &&
      !e.relatedTarget?.closest?.('[data-a]')
    )
      hideInspector();
  });
  strip.addEventListener('click', (e) => {
    const span = e.target.closest('[data-a]');
    if (!span) return;
    const a = +span.dataset.a;
    if (copying.ready) copying.choose(a);
    else if (inspecting && tipAbs === a) hideInspector();
    else showInspector(a, true);
  });
  tip.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-id]');
    if (!btn || !inspecting) return;
    rewrite(tipAbs, +btn.dataset.id);
  });
  document.addEventListener('pointerdown', (e) => {
    if (inspecting && !e.target.closest('#tokTip, #strip [data-a]'))
      hideInspector();
  });
  // capture, so Esc closes the popover without also flying back to the overview
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && tipAbs >= 0) {
        hideInspector();
        e.stopImmediatePropagation();
      }
    },
    true,
  );

  // Replace the word at absolute index `a` with `id` and carry on from there.
  function rewrite(a, id) {
    hideInspector();
    gen.truncate(a);
    const snap = gen.step({...sampling(), force: id});
    hasStep = true;
    present(snap, true);
  }

  // ---- knockouts ----
  // Clicking a branch, a head or a row of “Why this word?”
  // toggles it (null = restore everything). The current step is recomputed on
  // the same window with the same produced token, so the effect shows at once
  // even while paused; the whole window is re-scored so the surprise tint shows
  // how the knocked-out model reads the text.
  renderer.onToggle = toggleKnockout;
  function toggleKnockout(key) {
    if (key == null) off.clear();
    else if (off.has(key)) off.delete(key);
    else off.add(key);
    renderer.setKnockouts(off);
    // the network first; re-scoring the whole strip (~60ms) can land a frame later
    const snap = gen.restep({...sampling(), rescore: false});
    if (snap) present(snap, true);
    saveUrl();
    clearTimeout(rescoreTimer);
    rescoreTimer = setTimeout(() => {
      gen.rescore(off);
      renderStrip();
    }, 30);
  }
  let rescoreTimer = 0;
  renderStrip();

  // ---- prompt box ----
  // Start generating from whatever you type. Editing pauses the loop, so the
  // strip you are reading stops being overwritten mid-thought; committing
  // resets and resumes. The English character fallback does not cover every
  // Unicode character; unsupported tokens are called out in the counter.
  const promptEl = document.getElementById('prompt');
  const promptHintEl = document.getElementById('promptHint');

  function restart(text) {
    prompt = text;
    gen.reset(prompt, off);
    hasStep = false;
    renderer.reset();
    renderStrip();
    saveUrl();
  }

  function showTokenCount() {
    if (!promptHintEl || !promptEl) return;
    const encoded = tokenizer.encode(promptEl.value.trim());
    const n = encoded.length;
    const unknown = encoded.filter((id) => id === 0).length;
    const detail = `${n > model.config.block_size ? ` · last ${model.config.block_size} used` : ''}${unknown ? ` · ${unknown} unsupported` : ''}`;
    const dirty = promptEl.value.trim() !== prompt;
    promptHintEl.textContent = editing
      ? `${n} token${n === 1 ? '' : 's'}${detail} · ${dirty ? '↵ to run' : 'esc to return'}`
      : `${n} token${n === 1 ? '' : 's'}${detail}`;
    promptHintEl.classList.toggle('armed', editing && dirty);
  }

  // ---- transport ----
  const $ = (id) => document.getElementById(id);
  let elapsed = 0,
    end = 2 * NL + 1,
    prevTime = 0,
    hold = 0;
  $('scrub').max = end;
  const pause = () => setPaused(true);

  const guide = makeGuide({
    loaded,
    tokenizer,
    off,
    pause,
    seek,
    heads: renderer.heads,
    refreshHeads: renderer.refreshHeads,
    onToggle: (open) => {
      if (open) showPanel(null);
      renderer.refit(true);
    },
  });
  const why = makeWhy({
    root: $('why'),
    vocab: loaded.config.vocab,
    chance: fmtP,
    toggle: (key) => toggleKnockout(key),
  });
  // At most one panel is open at the side: null, 'why', 'copying' or the guide.
  const panels = {
    why: {button: $('whyOpen'), view: why},
    copying: {button: $('copyOpen'), view: copying},
  };
  const panelOpen = () =>
    Object.keys(panels).find((name) => !$(name).hidden) ?? null;
  function showPanel(name) {
    if (name === panelOpen()) return;
    hideInspector();
    for (const [key, {button}] of Object.entries(panels)) {
      $(key).hidden = key !== name;
      button.setAttribute('aria-expanded', key === name);
    }
    if (name) {
      if (!$('guide').hidden) $('learn').click();
      pause();
      seek(end); // the questions are about finished words
      panels[name].view.open();
    }
    renderStrip(); // the patchwork comes and goes with its panel
    renderer.refit(true);
  }
  let headEnd = null;
  renderer.onPlayHead = (start) => {
    seek(start, start + 1);
    headEnd = start + 1;
    setPaused(false);
  };
  renderer.onSeek = (t, stage) => {
    pause();
    seek(t, stage);
    guide.update(lastStage);
  };
  $('home').onclick = () => renderer.resetView(true);
  $('plus').onclick = () => renderer.zoom(1.6);
  $('minus').onclick = () => renderer.zoom(1 / 1.6);
  for (const [name, {button}] of Object.entries(panels))
    button.onclick = () => showPanel(panelOpen() === name ? null : name);
  let snapshot,
    lastStage = -1;
  function updatePlayback(t, stage = headEnd) {
    renderer.seek(t, end - 1);
    why.seek(t);
    $('scrub').value = t;
    if (document.body.classList.contains('pending') !== t < end) {
      document.body.classList.toggle('pending', t < end);
      if (copying.ready) {
        copying.update();
        renderStrip();
      }
    }
    if (t === end) tour.arrived();
    if (t === end) showEnd();
    // the operation being computed: t runs from i - 1 to i while it happens
    const i = stage ?? Math.ceil(t);
    if (i === lastStage) return;
    lastStage = i;
    const b = Math.floor((i - 1) / 2);
    const name =
      i === 0
        ? 'Input'
        : i === end
          ? 'Sampling'
          : 'Block ' + b + ' · ' + (i % 2 ? 'Attention' : 'MLP');
    $('depth').textContent = name;
    $('scrub').setAttribute('aria-valuetext', name);
    const points = snapshot.activations.checkpoints;
    const leader = points[Math.min(i, end - 1)].top[0];
    const word = showToken(tokenizer.idToToken(leader.id));
    const query = snapshot.windowTokens.at(-1);
    let message;
    if (!i) {
      const n = snapshot.windowTokens.length;
      message =
        `The model sees ${n} token${n === 1 ? '' : 's'}: words, or pieces of rare ones. ` +
        `Each becomes 96 numbers. We follow the last, “${query}”.` +
        (gen.generatedCount === 1 ? ' Open a block to look inside.' : '');
    } else if (i === end)
      message =
        (snapshot.candidates == null
          ? 'Kept the same to compare'
          : !snapshot.lottery
            ? 'Its top guess'
            : snapshot.candidates === 1
              ? 'Only one likely token'
              : `Drawn at random from ${snapshot.candidates} likely tokens`) +
        ` · “${snapshot.token}” joins the text, and it all runs again.`;
    else {
      const before = points[i - 1].top[0];
      const fmt = (p) => (p < 0.0001 ? '<0.01%' : (p * 100).toFixed(2) + '%');
      message =
        (i % 2
          ? readingMessage(b)
          : `Works on “${query}” alone, with 384 neurons.`) +
        ' ' +
        (i === end - 1 ? 'Final guess' : 'Guess so far') +
        ': “' +
        showToken(tokenizer.idToToken(before.id)) +
        '” ' +
        fmt(before.prob) +
        ' → ' +
        (before.id === leader.id ? '' : '“' + word + '” ') +
        fmt(leader.prob);
    }
    $('explain').textContent = message;
    guide.update(i);
  }

  // Which word block b's attention draws on most, averaged over its live heads.
  function readingMessage(b) {
    const live = snapshot.attention[b].filter(
      (_, h) => !off.has(`a${b}`) && !off.has(`a${b}h${h}`),
    );
    if (!live.length) return 'Muted, so it ignores the text.';
    const weights = snapshot.windowTokens.map(
      (_, i) =>
        live.reduce((sum, head) => sum + head[snapshot.lastPos][i], 0) /
        live.length,
    );
    const i = weights.indexOf(Math.max(...weights));
    return `Reads the text above, mostly “${snapshot.windowTokens[i]}”${i === snapshot.lastPos ? ' itself' : ''} (${(100 * weights[i]).toFixed(0)}%).`;
  }

  function syncTransport() {
    const label = !userPaused ? 'Pause' : elapsed >= end ? 'Replay' : 'Play';

    $('replay').hidden = userPaused && elapsed >= end;
    $('play').textContent = (userPaused ? '▶  ' : 'Ⅱ  ') + label;

    showTokenCount();
  }
  let ranOut = false; // stopped at the end of a step, not by the user
  function setPaused(v) {
    userPaused = v;
    ranOut = false;
    prevTime = performance.now();
    syncTransport();
  }
  function seek(t, stage) {
    headEnd = null;
    elapsed = Math.max(0, Math.min(t, end));
    hold = 0;
    updatePlayback(elapsed, stage);
    syncTransport();
  }
  function present(snap, finished = false) {
    finished ||= matchMedia('(prefers-reduced-motion: reduce)').matches;
    hasStep = true;
    renderer.pushStep(snap);
    snapshot = snap;
    guide.load(snap);
    why.load(snap, off, end);
    lastStage = -1;
    seek(finished ? end : 0);
    copying.update();
    renderStrip();
    setPaused(!$('guide').hidden || !!panelOpen() || finished);
  }
  function replay() {
    seek(0);
    setPaused(false);
  }
  function toggle() {
    if (userPaused && elapsed >= end) replay();
    else setPaused(!userPaused);
  }
  $('play').onclick = toggle;
  $('replay').onclick = replay;
  $('next').onclick = () => advanceOne();
  $('scrub').oninput = (e) => {
    pause();
    seek(+e.target.value);
  };
  $('loop').onchange = (e) => {
    if (e.target.checked && elapsed >= end) advanceOne(true);
  };
  // a narrower box wraps the text differently
  new ResizeObserver(() => renderStrip()).observe(strip);
  window.addEventListener('keydown', (e) => {
    if (
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.target.matches('input:not(#scrub),select')
    )
      return;
    if (tour.active && e.key === '.') return;
    if (tour.active && e.key === 'Escape') return tour.close();
    if (e.key === 'Escape' || e.key === '0') {
      if (!$('guide').hidden) $('learn').click();
      else if (panelOpen()) showPanel(null);
      else renderer.resetView(true);
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      pause();
      seek(
        e.key === 'ArrowLeft'
          ? Math.ceil(elapsed) - 1
          : Math.floor(elapsed) + 1,
      );
      e.preventDefault();
      return;
    }
    if (e.key === ' ' && !e.target.closest('button')) toggle();
    else if (e.key === '.') advanceOne();
    else return;
    e.preventDefault();
  });

  if (promptEl) {
    promptEl.value = prompt;
    showTokenCount();
    promptEl.addEventListener('focus', () => {
      editing = true;
      showTokenCount();
    });
    promptEl.addEventListener('input', showTokenCount);
    promptEl.addEventListener('keydown', (e) => {
      e.stopPropagation(); // the stage rail listens for arrow keys on window
      if (e.key === 'Enter') {
        runPrompt(promptEl.value);
        promptEl.blur();
      } else if (e.key === 'Escape') {
        promptEl.value = prompt; // discard the edit
        editing = false;
        promptEl.blur();
        showTokenCount();
      }
    });
    const examples = $('examples');
    for (const [text, why] of EXAMPLES) {
      const b = document.createElement('button');
      b.append(
        text,
        Object.assign(document.createElement('span'), {textContent: why}),
      );
      b.onclick = () => {
        runPrompt(text);
        document.activeElement.blur();
      };
      examples.append(b);
    }
    // keep the box focused, and so the list open, until the click lands
    examples.addEventListener('pointerdown', (e) => e.preventDefault());
    examples.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') e.target.blur();
    });
    promptEl.addEventListener('blur', () => {
      promptEl.value = prompt; // an uncommitted edit is not what is running
      editing = false;
      showTokenCount();
    });
  }

  function runPrompt(value) {
    const text = value.trim() || DEFAULT_PROMPT;
    if (promptEl) promptEl.value = text;
    editing = false;
    restart(text);
    advanceOne(true);
  }

  // If the user paused, show the next step already finished instead of playing it.
  function advanceOne(play = !userPaused || ranOut) {
    hideInspector();
    if (gen.generatedCount >= LOOP_AFTER) restart(prompt);
    present(gen.step(sampling()), !play);
  }
  function tick(now) {
    const dt =
      Math.max(0, Math.min(100, now - prevTime)) * parseFloat($('rate').value);
    prevTime = now;
    if (!isPaused() && !renderer.inspectingRiver) {
      if (elapsed === 0 && headEnd == null && hold < INPUT_MS) hold += dt;
      else if (elapsed < end) {
        hold = 0;
        elapsed = Math.min(
          headEnd ?? end,
          elapsed + dt / (headEnd == null ? STEP_MS : 8000),
        );
        if (elapsed === headEnd) {
          headEnd = null;
          pause();
        }
        updatePlayback(elapsed);
      }
      if (elapsed >= end) {
        if (tour.repeats) {
          if ((hold += dt) >= 1200) replay();
        } else if (tour.active || !$('loop').checked) {
          pause();
          ranOut = true;
        } else if ((hold += dt) >= 1200) advanceOne();
      }
    }
    requestAnimationFrame(tick);
  }

  // ---- tour ----
  // Put the app in a state for a step of the tour: a text, with parts knocked
  // out, stopped before the prediction ('start') or after it ('end'), playing
  // it, or playing only the draw. It takes the top word unless `random`.
  function runForTour(text, {at = 'end', off: keys = [], random = false} = {}) {
    hideInspector();
    renderer.resetView(true); // in case they zoomed in to look around
    off.clear();
    for (const key of keys) off.add(key);
    renderer.setKnockouts(off);
    restart(text);
    if (promptEl) promptEl.value = text;
    const top = {temperature: 0, repPenalty: 0};
    const snap = gen.step({...sampling(), ...(random ? {} : top)});
    present(snap, at === 'end');
    if (at === 'start') {
      seek(0);
      pause();
    } else if (at === 'draw' && !userPaused) seek(end - 1);
    return snap;
  }
  const tour = makeTour({
    run: runForTour,
    chance: (p) => fmtP(p).replace(/k$/, ' thousand').replace(/M$/, ' million'),
    idOf: (word) => tokenizer.stoi.get(word),
    leave(finished) {
      try {
        localStorage.setItem(TOUR_SEEN, '1');
      } catch {
        // storage is blocked, so the tour will open again next time
      }
      if (finished && promptEl) {
        saveUrl();
        promptEl.focus();
        promptEl.select();
      } else {
        off.clear();
        renderer.setKnockouts(off);
        runPrompt(DEFAULT_PROMPT);
      }
    },
  });
  $('tourOpen').onclick = () => {
    if (!$('guide').hidden) $('learn').click();
    showPanel(null);
    tour.open();
  };
  // Greet a first visit with it, unless the link asks for something specific.
  let greet = !location.search;
  try {
    greet &&= !localStorage.getItem(TOUR_SEEN);
  } catch {
    // storage is blocked: greet every time
  }
  if (greet) tour.open();
  else advanceOne();
  requestAnimationFrame(tick);

  // dev handles: renderer for screenshot framing, parity vs parity.py
  window.__viz = renderer;
  window.__setPrompt = (t) => runPrompt(String(t));
  window.__parityCheck = function (text = 'Thus saith the LORD') {
    const ids = tokenizer.encode(text);
    const {logits} = model.forward(ids);
    const order = Array.from(logits.keys())
      .sort((a, b) => logits[b] - logits[a])
      .slice(0, 10);
    const top = order.map((i) => ({
      index: i,
      token: tokenizer.idToToken(i),
      logit: +logits[i].toFixed(5),
    }));
    console.table(top);
    return {ids, top};
  };
  // Attribution is claimed to be EXACT, so make that checkable: the parts plus
  // the ln_f bias must reproduce the token's logit to float precision.
  window.__attribCheck = function (
    text = 'Thus saith the LORD',
    tokenId = null,
  ) {
    const ids = tokenizer.encode(text);
    const {logits, activations} = model.forward(ids);
    const target =
      tokenId == null ? logits.indexOf(Math.max(...logits)) : tokenId;
    const a = model.attribute(activations, target);
    const err = Math.abs(a.verify - logits[target]);
    console.table(
      a.parts
        .map((p) => ({part: p.label, logits: +p.value.toFixed(4)}))
        .concat([
          {part: 'ln_f bias', logits: +a.bias.toFixed(4)},
          {part: '= TOTAL', logits: +a.verify.toFixed(4)},
          {part: 'actual logit', logits: +logits[target].toFixed(4)},
        ]),
    );
    console.log(
      `token ${target} ${JSON.stringify(tokenizer.idToToken(target))} · reconstruction error ${err.toExponential(2)}`,
    );
    return {tokenId: target, error: err, parts: a.parts};
  };
}

init().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;color:#c66;font:14px system-ui">${e.message} — serve over http (python3 -m http.server), not file://</div>`,
  );
});
