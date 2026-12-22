Language Model Visualizer - Watch the inner workings of a tiny GPT doing inference

# langViz

A tiny GPT (4 layers, d_model 96, 4 heads, ~8.1k-token vocab, ~1.2M params)
trained on the KJV bible, running **inference entirely in the browser** in vanilla
JS. Start at **And it came to**. The text at the top feeds the network: while an
attention layer runs, curves drop from the words it reads into its four heads, as
thick as the attention each word gets. The chosen token then flies up to join the
text. Continuous playback starts automatically. Turn it off to pause after each selection. Edit the prompt and press Enter to try another context.

## The tour

A first visit opens with six short steps in place of the footer: guess the next
word, reveal the context one word at a time, turn attention off, compare what the
model learned with what the text tells it, draw several words from the same odds,
and surprise it. **Skip tour** or Esc leaves, **Tour** brings it back, and a link
with a prompt in it skips the greeting. The percentages come from the run on
screen, but the wording around them was written for these weights, so replay it
after a retrain. “352 times” is a count of the training text.

Focusing the prompt box lists a few texts worth trying (`EXAMPLES` in
`js/main.js`).

## Follow a token

- Pause or replay the same sampled token. Drag the slider or use the left
  and right arrows to revisit individual operations. The river and the output
  stay hidden until playback reaches them. **Next token** adds the
  current selection to the input and generates once more. If you paused, it
  skips the animation and shows the finished step. **Continuous**
  repeats this cycle, restarting from the prompt after 96 generated tokens.
- Ribbon thickness is the probability obtained by applying the final layer
  normalization and output projection to the last position at nine checkpoints.
  Earlier readings are probes. “Echo” marks one that just gives back the last
  token: the same matrix embeds tokens and scores them, so a barely changed
  vector scores its own token highest. Only the last distribution is the model output.
  Curves interpolate between measurements. Gray pools the remaining vocabulary.
- Hover over an attention branch to see what it reads at any time.
- Hover over a ribbon to hold playback and follow that token at every checkpoint.
  Green and coral branches show increases and decreases in percentage points.
  These compare adjacent previews. To test a causal effect, mute a component.
  Click the
  river to seek. Click a block to frame it, then click an operation for
  details. Drag to pan, scroll or pinch to zoom, and use **Fit** to return.
- **Show math** opens the current calculation alongside the network.
  **Why this word?** shows how far each part pushed the word's score, and
  selecting a part turns it off. Both pause playback, and the network moves over
  to make room.
- Replay and scrubbing use a single cached forward pass. Sampling uses a
  repetition penalty and min-p cutoff, so the selected token need not lead.

The tokenizer is word-level with a **character fallback**: the ~8k most common
words/punctuation are whole tokens (99.3% of the corpus), and any rarer word is
spelled out as a first character plus `##`-continuation pieces. So every word is representable and there
is effectively no `<UNK>` — the model can even invent plausible proper nouns
letter by letter.

## Reading a block

The cyan paths represent attention heads. Each violet path groups 32 of
the MLP’s 384 activations. Brightness and line thickness show relative
root-mean-square activity within each branch. Each plus sign is an addition
to the running representation.

Click a block and try **H0** through **H3**. The ribbons show how the last
position weights input values. Long inputs group all but the four largest
weights into one row. Switching heads changes the view only. **Mute H0**,
**Mute attention** and **Mute MLP** recompute the same prediction with that
component replaced. Muting one head rarely changes much (table below).
The comparison shows the final probability of the same token.

The right side lists the neurons firing hardest: what each usually fires on,
and the next words it nudges toward. The three boxes below give the best guess
before attention, after it and after the MLP, over strips of the 96 numbers on a
common scale. Steps that have not run yet stay blank. Click a box to seek.

**Attention ↗** opens the same text as each head reads it: the brighter a word,
the more of it is mixed in. **Show the numbers** gives the arithmetic. There,
**Replay head** slows down one operation: scrub through projection, comparison,
softmax and the weighted sum. The last query compares with all keys across all 24
dimensions. Changing the selected dimension changes the displayed values and
contributions while the weights stay fixed. Hover or tap a number to inspect it.

**MLP ↗** shows all 384 neurons as lights, with the hardest-firing listed below.
Pick any light to see that neuron. “Usually fires on” comes from
`neuron_labels.json`. “Nudges the next word toward” is the neuron's output
weights read through the unembedding, relative to the average of the 500 most
common words (rare ones would crowd out what the model really says). It is the
direct effect only, and a test checks that it sums to the MLP's attribution.

Zoom in past either close-up to see the connections underneath.

On a narrow portrait screen the network runs down the page instead
(`js/stacked.js`). It doesn't zoom: tapping a part opens its close-up over it,
and the block view and the numbers are left out.

## Ask it questions

Two interactions turn it from a thing you watch into a thing you experiment on:

- **Knock parts out.** Use a mute button in a block, or select a row of
  **Why this word?**, and that component stops responding to the text. It still computes, so you
  still see its activations, but what it writes to the residual stream is
  replaced by its **average output over real KJV text** (mean-ablation; a
  knocked-out head has its slice replaced by its average before `W_O`). The
  current step is recomputed at once on the same window with the same produced
  token, even while paused, and generation carries on with the broken model. The
  block panel and **Why this word?** show what that did to the word's chance on
  that exact window, and what the model would now say instead. Attribution says *what wrote toward the token*; this
  is the experiment that says whether the model needed it. Knockouts are kept in
  the URL (`?off=m0,a1h2`), as is a custom prompt (`?p=…`).

  **Why the mean, not zero.** Zeroing a part hands the later layers a value they
  never saw in training, so a big effect might be the model reacting to garbage
  rather than missing what the part knew. Mean-ablation removes only the
  information. The means live in `ablation_means.json` (11KB, from
  `node tools/means.mjs`: 600 seeded random 64-token windows of the corpus,
  38,400 positions). It carries a fingerprint of the weights; a stale or
  missing file makes the page fall back to zero-ablation with a console warning.

  **What you find.** Measured on 40 windows from the held-out tail (2,520
  next-word predictions), as the extra bits per token the knocked-out model
  needs to predict the real text (intact: 6.04 bits, top-1 right 25.8% of the
  time):

  | knock out | mean-ablation | zero-ablation | top-1 right (mean) |
  |---|---:|---:|---:|
  | block 0 MLP | **+1.87** | +1.86 | 10.0% |
  | block 0 attn | +0.23 | +0.26 | 22.3% |
  | blocks 1-3 MLP | +0.14 to +0.16 | +0.18 to +0.23 | 23.7-24.3% |
  | blocks 1-3 attn | +0.06 to +0.10 | +0.11 to +0.16 | 24.1-24.8% |
  | one head | +0.02 or less (b0 head 0: +0.07) | +0.06 or less | ~25% |

  **Block 0's MLP is the one that matters**, and that survives the switch to
  mean-ablation unchanged, so it is not an artifact of zeros. Without it the
  model stutters: `Thus saith the LORD; that I will will will put my my my
  Israel`. Zero-ablation overstated everything else by roughly
  20-100%: the later blocks refine the guess more gently than zeros suggested.
  Single heads barely matter (differences under ~0.01 bits, including the small
  negative ones, are noise at this sample size): the four heads overlap enough
  that expect head knockouts to look like they do nothing. That is the result,
  not a bug.
- **Inspect any word.** Ticks divide a word the model has to spell out in
  pieces, and hovering a piece says so. Every word in the strip is tinted by how much it
  **surprised** the model (`-log2 p`, red from 5 bits, full at 17). Hover or
  tap one to see the probability the model gave it, its rank, and the eight
  words it expected instead; click to pin the popover (this pauses generation),
  then pick an alternative to **rewrite the text from that word on**. Words you
  chose get a dotted underline. Type `Thus saith the dog` and `dog` comes out at
  about 1 in 8 million (23 bits) while the model expected `LORD` 64%.

  Generated words are scored with the distribution they were sampled from;
  prompt words are scored by one extra pass that keeps the logits at every
  position (`model.predictions`). A knockout re-scores the whole window, so the
  tint shows how the broken model reads the same text. Scores are always
  relative to the model's 64-token window, which is why a word whose context has
  scrolled out reads "scrolled out of the model's window".

## The visualization

The network is laid out left-to-right around a horizontal **residual-stream
spine**. For each of the 4 blocks an **attention** branch arcs above the spine
(LN → Q/K/V → attn out → merge) and an **MLP** branch arcs below (LN → ↑proj →
GELU → ↓proj → merge), ending in a final LayerNorm and a top-25 output column.
Nodes are the activation values for the currently-predicting (last) token; each
generated token sends a left-to-right wave that lights up nodes and edges.

**The spine is one token's journey.** A key idea the layout makes literal: the
residual stream you follow is the _last_ token of the window, on its way to
becoming the next-token prediction. Every operation — LN, ↑proj, GELU, ↓proj —
acts on that one token alone. The **only** place the other tokens influence it is
attention, and the viz shows this directly: the other window tokens run as faint
parallel **ghost lanes** just below the spine, never touching it, except at each
block's attention where warm "value-pull" curves fan up from the lanes into the
attention output (brighter = more attended).

Above each block sits an **attention panel**: one heat strip per head showing
where the currently-predicting token's query attends back over the window
(brighter = more weight, the outlined cell is the token's own position). Zoom in
and each row is labeled by head, with the most-attended token spelled out.

Three overlays make the "what is it actually doing" legible at a glance:

- **Logit lens** — the model's running **guess for the next token**, read
  through the final layer norm and unembedding at every depth. This is what the
  river draws. Intermediate lens probabilities are probes, not calibrated
  confidence, and a guess that already matches the final one is retrospective
  agreement: later blocks can still change the scores substantially. (It also
  had a panel of its own, which only repeated the river and was removed.)
- **Direct logit attribution** — the lens says *what* the model is guessing;
  this says *what made it guess that*. The residual stream is a plain sum of
  what each part wrote to it:

  `x = embedding + Σ_b (attn_write_b + mlp_write_b)`

  and the logit for a token is `LN_f(x) · e_v`. LayerNorm isn't linear, but
  holding its scale at the value the real forward pass produced makes it
  **affine**, and an affine map distributes over that sum. So each of the 9
  components gets an exact number of logits — not a heuristic "importance
  score", an actual decomposition that **sums back to the logit** (checkable:
  `__attribCheck()` in the console, or `node tools/shot.mjs attrib "…"`, prints
  the reconstruction error — it's ~1e-6, i.e. float32 rounding). It shows up in
  two places:
  - each branch's **blob is tinted** by how much it moved the produced token, so
    from the overview you can see which blocks directly contributed to the sampled token’s logit glowing warm;
  - **Why this word?** (`js/why.js`) lists the parts in the order they run, and
    fills in as playback reaches them. It is where knockouts are offered:
    attribution says what pushed, not whether the model needed it, and selecting
    a row tests that. The bars keep one scale per word, so they can be compared
    before and after turning something off.

  Attribution is computed for the token the model *actually produced* — the
  sampled one, which under min-p sampling is often not the lens's top-1. That's
  the more useful question ("why did it say that?"), and the panel names the
  token so the two readouts don't look like they disagree. Typical result for
  this model: the **MLPs dominate**. `"Thus saith the LORD"` → `"of"` (the
  argmax, which is what `__attribCheck` targets) decomposes as MLPs +2.26,
  +2.78, +2.90, +1.55 = **+9.50** against attention's +0.64, +0.26, +0.78,
  +1.11 = +2.79, with the raw embedding pushing *against* the answer at −0.68.
  Reconstruction error 2.45e-7.

### Rendering

The canvas draws the network and river in a shared coordinate system.
Each attention or MLP update spans four column slots. The nine river
measurements line up with the input and the eight residual additions.
The same playback position drives the traveling light and the river marker.
Zooming exposes per-operation changes, then the detailed DOM labels,
attention weights, neuron activations and explanatory text in every block.
The interpolation between checkpoints illustrates execution order, not timing.

- **Neuron inspector (hover):** hover any of the 384-wide ↑proj/GELU units and a
  tooltip shows what that neuron **fires most on** — its top max-activating tokens
  over the whole corpus, plus an example context — with the matching unit ringed
  in both the ↑proj and GELU columns. This is the honest answer to "do the nodes
  mean anything": some are clean (a unit that fires on `saith`, or on names after
  "son of"), many are polysemantic. Labels come from `neuron_labels.py` (offline);
  if `neuron_labels.json` is absent the feature simply turns off.
- **Encoding** (see the on-canvas legend, bottom-left): edge color = weight sign
  (blue +, red −), opacity ∝ |weight|, brightening along the live data path; node
  color is a diverging blue→dark→orange scale by activation value; each attention
  head has its own hue.
- **Text strip** (top): the model's actual input **window** — what it can
  currently see — with the just-produced token
  appended in gold (it matches the lit token in the output column). As
  generation runs past the window size the prompt scrolls out of view, which is
  itself honest: the model can no longer see it. The spine's left end is marked
  `input ▸`, the right end `output`. A continuation word-piece shows glued to its
  predecessor; `◌` is `<UNK>`. While a
  prediction runs, the next word holds its place invisibly so the text does not
  shift when it lands. The red tint is explained by the word's own popover.

### Motion

Three things carry the sense that a computation is happening rather than a
diagram being redrawn:

- **The wave is a comet, not a blob.** The per-step sweep modulates edge glow by
  distance from a moving front. A symmetric Gaussian lights the path *ahead* of
  the front exactly as much as behind it, which reads as a blob sliding across.
  The kernel is asymmetric instead — `exp(-2.4d²)` ahead, `exp(-0.52d)` behind —
  so one column ahead of the front is at 9% brightness and three columns behind
  is still at 21%, and the eye reads energy flowing left to right. The front also
  keeps travelling for 45% of a wave duration past the right edge, so the tail
  decays off-screen rather than the network snapping dark between steps.
- **Value-pull particles.** Dots ride the ghost→attention curves. The curve says
  "these tokens are connected here"; the particles say information is *moving*
  along it, which is the one moment in the forward pass where one token's
  content reaches another. Brightness and size scale with how much this token
  actually attends to that lane, so only the strong lanes visibly carry flow.
- **Output bloom.** Additive radial gradients under the output column
  (`globalCompositeOperation = 'lighter'`, no offscreen blur pass or
  `ctx.filter`), swelling as the wave arrives — so the answer lights up when the
  computation actually reaches it, and the eye lands on the one thing that is
  the point.

**Edges come in two layers**, because one layer cannot do both jobs. The
*structure* layer is precomputed once into per-sign, per-|weight|-bucket
`Path2D`s (~16 stroke calls per matrix) and drawn dim: its alpha can only be
modulated per matrix, since per-edge alpha across every weight would be hundreds
of thousands of stroke calls a frame — so on its own it reads as texture that
pulses, not as information. The *signal* layer on top is true per-edge: for each
matrix, the few most-activated destination units and the few sources
contributing most to each, ranked by **activation x weight** rather than
|weight| (a large weight fed by a dead unit moves nothing, and this product is
what actually lands in the destination). That set is recomputed once per
generated token, so the per-frame cost is a few hundred short lines — the change
also roughly doubled the frame rate, since the dim wash now draws half as many
buckets. The legend calls the two layers out.

## Run it

ES modules require HTTP (they will **not** load over `file://`). From this
directory:

```bash
python3 -m http.server 8000
# then open http://localhost:8000/
```

Generation starts on load and loops on its own.

- **Type in the prompt box** and press `↵` to generate from your own text.
  Focusing the box pauses generation, so the strip you are reading stops being
  overwritten mid-thought; `↵` commits and resumes, `Esc` discards and resumes.
  The counter shows how many tokens your text encodes — a quick way to see the
  tokenizer at work, since a rare word costs one token per letter. The counter also identifies unsupported characters and prompts longer than
  the 64-token context. The fallback covers English letters, not arbitrary Unicode.
- **Mute** a head, attention or an MLP inside a block. Click again to
  restore it. Click a token in the text to see alternatives or rewrite it.
- **Space** toggles playback. **Period** advances to a new token.
  **Left / right** pause and step through the current prediction.
  **Esc** closes an inspector or resets the camera.

  Being stopped for editing and being stopped on purpose are tracked
  separately, so blurring the prompt box never resumes a generation you paused
  deliberately.

Temperature (1.0), min-p (0.08), the repetition penalty (0.6) and pacing are
constants at the top of
`js/main.js`. `window.__setPrompt(text)` does the same thing from the console.

There are also npm scripts, run from this directory:

```bash
npm run serve                     # static server on :8765
npm run train                     # retrain + re-export weights.bin / model_config.json
npm run parity -- "Thus saith the LORD"   # python reference logits
npm run labels                    # rebuild neuron_labels.json (REQUIRED after any retrain)
npm run means                     # rebuild ablation_means.json (REQUIRED after any retrain)
npm test                          # node --test tools/
```

From the repo root:

```bash
node langViz/tools/shot.mjs /tmp/x.png 6000               # headless screenshot
node langViz/tools/shot.mjs /tmp/x.png 6000 stage:2      # ... framing a named stage
node langViz/tools/shot.mjs parity "Thus saith the LORD"  # browser-side logits
node langViz/tools/shot.mjs attrib "Thus saith the LORD"  # attribution + reconstruction error
```

Sweeps write beside the shipped artifacts unless redirected:

```bash
OUT_DIR=/tmp/sweep OUT_TAG=6layer N_LAYERS=6 python3 -u train.py
EXTRA_CORPUS="moby-dick.txt,alice-in-wonderland.txt" EXTRA_WEIGHT=0.25 python3 -u train.py
```

Each run ends with a one-line `RESULT {...}` JSON record (tag, hyperparams,
best val, nats/word) for collecting a table across runs.

## Files

```
index.html        markup + styles: canvas + #world DOM layer + #io text strip
js/weights.js     fetch weights.bin, decode float16 -> Float32Array per tensor
js/tokenizer.js   word/punct tokenizer + char fallback (matches train.py exactly)
js/model.js       full forward pass: matmul, LayerNorm, GELU, causal MHA, tied head, logit lens, attribution
js/generate.js    autoregressive loop, sliding 64-token window, temperature/top-k
js/renderer.js    the visualization: canvas net + DOM world-layer (labels, output, attn), pan/zoom
js/overview.js    overview: branches, attention curves from the text, prediction river
js/stacked.js     the overview for narrow screens, running top to bottom
js/blockFlow.js   one block at middle distance: heads, neurons, best guess so far
js/headTrace.js   attention close-up: the text as each head reads it, then the numbers
js/neurons.js     MLP close-up: which neurons fire, on what, pushing toward what
js/why.js         "Why this word?": attribution and turning parts off
js/guide.js       optional calculation inspector
js/tour.js        first-visit tour: the steps and their card
js/main.js        generation loop + builds the text strip + window.__viz / __parityCheck
tools/shot.mjs    self-contained headless screenshot / parity / perf harness
tools/*.test.mjs  node --test: sampling (mock model) + knockout/prediction invariants (real weights)
parity.py         Python/numpy reference forward pass (see below)
train.py          trains the model and exports the weights (npm run train)
neuron_labels.py  offline pass: label each MLP neuron by its top activators
neuron_labels.json  per-neuron triggers/contexts for the close-up and hover inspector (generated)
ablation_means.json mean component outputs over the corpus, for knockouts (tools/means.mjs)
tools/node-model.mjs loads the shipped model in Node for the tests and tools/means.mjs
weights.bin       float16 params, model_config.json = hyperparams + vocab + manifest
```

## Training

`npm run train` (or `python3 train.py`). Requires `torch` + `numpy`.
Environment overrides: `MAX_STEPS`, `N_WORDS`, `N_LAYERS`, `DROPOUT`,
`LR_DECAY_STEPS`, `DECAY_EMB`, `EXTRA_CORPUS`, `EXTRA_WEIGHT`, and
`OUT_TAG`/`OUT_DIR` (which redirect the exported artifacts so a sweep cannot
clobber the `weights.bin` the page loads).

> **`LR_DECAY_STEPS` used to default to 16000, which did not reproduce this
> model.** The sweep below picked decay over 40000 (val ppl 68.6), but a default
> `python3 train.py` ran 16000 and landed on ppl 81.3 — the third row, not the
> last one. The default is now 40000 and a fresh run reproduces the shipped
> `weights.bin` to a mean absolute difference of 1e-6.

The corpus is ~890k surface tokens of KJV → ~933k ids after the character
fallback. The last **5%** is held out as one *contiguous* block (not random
windows, so no validation context can appear inside a training window), and
training early-stops on validation loss with the best weights restored.

Every eval prints the model against an **add-0.1 bigram fitted on the training
split** — the bar that matters. A 4-layer transformer with 64 tokens of context
that can't decisively beat "what usually follows the previous token" is not
using its context, and no amount of sampling tuning will make its output
coherent. Current run:

```
bigram baseline on val : 5.2950 nats (ppl 199.3)
best val               : 4.2281 nats (ppl  68.6) at step 26750
                         -> +1.067 nats, 66% lower perplexity
```

`DROPOUT` (default 0.1) and `LR_DECAY_STEPS` (default 40000, separate from the
`MAX_STEPS` cap) are the two knobs that got it there. Both came out of a sweep,
and only one of them for the reason expected:

| dropout | LR decay | val ppl | nats/word |
|--------:|---------:|--------:|----------:|
|     0.0 |      30k |    89.7 |    4.9499 |
|     0.0 |      16k |    91.1 |    4.9674 |
|     0.1 |      16k |    81.3 |    4.8413 |
|     0.2 |      16k |    89.9 |    4.9522 |
| **0.1** | **40k**  | **68.6**| **4.6544**|

Dropout was a config field the model never implemented; adding it is worth ~9%
perplexity at 0.1 and nothing at 0.2. **Annealing the LR sooner did not help on
its own** (row 2 is slightly worse than row 1) — the plausible story that the
old runs "never reached the low-LR phase" is not what was holding them back.
What mattered was dropout *plus* enough steps to use it: at `LR_DECAY_STEPS=16k`
the 0.1 run was still improving when it hit the 30k cap.

`MAX_STEPS` now defaults to 50000 rather than 30000. On the KJV-only config this
changes nothing — early stopping fires on patience around step 28750, well under
either cap — but with `EXTRA_CORPUS` set the run is still improving at step
36000, so the old cap would have truncated it.

**Comparing runs with different `N_WORDS` is a trap.** Loss is per *token*, and a
bigger vocab means fewer, more informative tokens — so per-token perplexity rises
even when the model improves. Only nats per *surface word* can be compared, and
the conversion factor has to be measured on the **val slice**, not the corpus:
the held-out tail is far more name-dense than average (1.31 vs 1.19 ids/word at
vocab 3598), and using the corpus mean flips the sign of a close comparison.
Scoring both checkpoints on identical held-out text, word for word:

| vocab | nats / surface word | non-words generated |
|------:|--------------------:|--------------------:|
|  3598 |              4.9524 |                1.1% |
|  8097 |          **4.9056** |            **0.0%** |

> An earlier version of this file used `N_WORDS = 3500` and trained with no
> validation split at all, and
> early-stopped on a 100-step average of *training* loss that required a 0.01
> improvement to reset its patience counter. Late in training the gain per 100
> steps is far below 0.01, so it fired on noise shortly after `MIN_STEPS` and the
> run ended around step ~3.5k. Validation loss was still improving at step 12k.

### What doesn't work (measured, so you don't retry it)

Four follow-up experiments, all against `A_base` as the control — the fixed
defaults above, which reproduce the shipped weights. Generation columns are at
matched decoding (`min-p 0.08` + `rep 0.6`), 5 prompts x 6 seeds x 96 tokens.

| run | change | val ppl | nats/word | wellformed3 | copied4 |
|---|---|---:|---:|---:|---:|
| `A_base` | control | 68.6 | 4.6544 | 86.0% | 55.1% |
| `B_embdecay` | `DECAY_EMB=1` | 67.9 | 4.6436 | 85.3% | 55.0% |
| `C_6layer` | `N_LAYERS=6`, +18% params | 67.2 | 4.6314 | 84.9% | 55.3% |
| `E_data25` | +660k words of prose, 25% of batches | 67.4 | 4.6358 | 85.0% | 55.0% |
| `F_data50` | same, 50% of batches | 72.1 | 4.7101 | 85.2% | 54.7% |

Not one improves generation. The best of them moves perplexity 2% (inside
single-seed noise; every run here used `SEED=1337`) and the worst is 5% behind
the control. For scale, the dropout + LR-decay sweep above moved ppl
89.7 -> 68.6.

**Weight decay on the tied embedding (`DECAY_EMB`).** The premise was that 53%
of the 8097 vocab rows are tokens seen fewer than 10 times, they hold 34% of the
model's parameters, and — because embeddings are tied — each is a live output
direction competing in every softmax. Decay was supposed to shrink the starved
rows relative to the trained ones. It doesn't. Measured row norms by token
frequency, B vs A:

| token freq | rows | \|e\| A | \|e\| B | B/A |
|---|---:|---:|---:|---:|
| <10x (rare) | 4331 | 9.722 | 8.672 | 0.892 |
| 10-99x | 2969 | 9.567 | 8.528 | 0.891 |
| 100-999x | 670 | 9.564 | 8.524 | 0.891 |
| 1000x+ | 127 | 9.613 | 8.578 | 0.892 |

Identical shrinkage in every band. AdamW's decoupled decay applies uniformly
each step whether or not a row got a gradient, so on a tied model it is
**approximately a global logit temperature change, not a regulariser that
discriminates undertrained rows**. The flag is kept (default off) only because
this table is easier to trust than to re-derive.

The premise was wrong anyway: those rare rows supply **0.1% of generated
tokens** (3 of 2880). They are not injecting noise — they are simply *inert*.
A third of the model does nothing for the output you actually see, which is an
allocation problem, not a grammar one.

**Depth (`N_LAYERS=6`).** +18% params, +50% training time, 2% better
perplexity, slightly *worse* generation. The renderer handles it correctly with
no changes (six blocks, the stage rail and attribution panel
both extend automatically) — so if you want six blocks for the *visual*, the
cost is 2.46MB -> 2.91MB of `weights.bin` and nothing else. Just don't expect
better text.

**More data (`EXTRA_CORPUS`).** The most promising hypothesis on paper: at
~890k words the default run sees the KJV ~116 times and copies 55% of its
4-grams verbatim. But sampling other prose for 25% of batches still leaves the
KJV seen ~87 times, and `copied4` did not move. Reducing memorisation needs
**fewer KJV epochs**, not a side dish — and the extra prose is 16-19% OOV under
a KJV vocabulary, so it inflates to ~2.0 ids/word against the KJV's 1.05 and
over half of what it adds is character-fallback spelling rather than grammar.

The dose-response settles it: **68.6 → 67.4 → 72.1** val ppl at 0% / 25% / 50%.
A quarter is noise, a half is a real loss — the validation slice is KJV, so past
some point dilution just costs register fit. Generation barely moves at either
(85.0% and 85.2% well-formed against the control's 86.0%). The one genuine
effect is on **repetition**, which falls monotonically with more data
(2.9% → 1.0% → 0.5% `rep4`) — but the repetition penalty already buys that for
free, without a retrain.

The `EXTRA_CORPUS` path is kept because it is correctly built (vocabulary from
the KJV alone, validation slice and bigram baseline untouched, so val loss stays
comparable across runs) and because a *larger corpus in the same register* is
still the one untested lever with a real mechanism behind it. Mixed-register
prose is not that lever.

The one thing that did survive: **the 6-layer model's logit lens has a longer,
more legible climb**, and `neuron_labels.json` is now rejected with a console
warning when its `n_layers`/`d_ff` disagree with the model — previously a labels
file with too few layers made the hover inspector report the extra blocks as
"this unit rarely fires" rather than admitting it had no data.

### Sampling

`TEMPERATURE = 1.0`, `MIN_P = 0.08`, `REP_PENALTY = 0.6` in `js/main.js`
(`MIN_P = 0` falls back to `TOP_K`). The sampling note (hover the arcs caption under the strip) is generated from these
constants rather than written out in `index.html`, so it cannot go stale.

**Min-p** keeps every token within `MIN_P` x the top token's probability. Unlike
top-k the cut is data-dependent — one candidate where the model is certain,
hundreds where it isn't — which is both better output and a more honest thing to
show. `step()` returns that count as `candidates`.

The **repetition penalty** subtracts a flat logit from whole words used in the
last `REP_WINDOW` tokens. It deliberately **exempts character-fallback pieces**:
spelling `Melchizedek` has to reuse letters, and penalising them would push the
model off rare names one letter at a time. It still costs something — the
fallback rate rises from 3.6% to 4.7% of tokens, because a penalised whole word
is sometimes replaced by a spelled-out rare one.

Worth knowing before you try to "fix" the output by turning the temperature
down: **it makes things worse in a non-obvious way.** Low temperature falls into
the genealogy attractor (`the son of X the son of Y`), the most memorized text
in the corpus and the most dense in rare proper nouns — and every rare name has
to be spelled out letter by letter. Measured on the older model, spelled-out
letters went from 3.6% of generated tokens at `T=0.8` to **32%** at `T=0.6`.

#### Why these numbers, and the ceiling behind them

Decoding was tuned against two measured quantities, 5 prompts x 8 seeds x 96
tokens per config, scored on the corpus itself:

- `wellformed3` — share of generated surface 3-grams that occur **verbatim in
  the KJV**. A 3-gram that appears in the corpus is by construction well-formed
  in this register, so this is a usable proxy for "grammatical".
- `copied4` — share of generated 4-grams copied verbatim. How much of that
  well-formedness is **recall rather than composition**.

The second number is what makes the first interpretable, and across a 20-point
grid of `MIN_P` x `REP_PENALTY` the two are correlated at **r = 0.975**: every
+1pt of verbatim copying buys +0.51pt of "grammaticality".

**That is the real finding. For a model this size, "more grammatical" and "more
plagiarised" are the same axis.** Decoding slides you along the line; it cannot
move the line. Tightening min-p to 0.15 reaches 91.8% well-formed — by reciting
67.3% of its 4-grams straight from the corpus. The shipped setting is picked to
raise grammar *without* raising copying, which is the only honest kind of win
available:

| decoding | wellformed3 | copied4 | rep4 | letters |
|---|---:|---:|---:|---:|
| `topk40 T0.8` (old default) | 84.6% | 55.2% | 2.9% | 3.6% |
| **`min-p 0.08` + `rep 0.6`** | **85.7%** | **54.7%** | **1.3%** | 4.7% |
| `min-p 0.15`, no penalty | 91.8% | 67.3% | 7.4% | 3.5% |

So: grammar up ~1pt, copying flat, and self-repetition **cut to under half**.
The repetition drop is the part you actually see on screen.

## Parity check (JS vs Python)

`weights.bin` is the shared source of truth. `parity.py` reloads those exact
float16 weights and runs the **same math** the browser runs (pre-norm
transformer, tied embeddings, **tanh-approx GELU**, LayerNorm eps `1e-5`), so the
two next-token distributions must agree within float16 tolerance.

**Python side:**

```bash
python3 parity.py "Thus saith the LORD"
```

**Browser side** (page served over HTTP, open the dev console):

```js
__parityCheck("Thus saith the LORD");
```

Both print the input token ids and the top-10 `(index, token, logit)`. They match
to ~5 decimal places, e.g. for `"Thus saith the LORD"` (ids `[235, 96, 2, 24]`):

```
   4  'of'           15.58495
  11  ';'            15.00569
   1  ','            14.82339
  34  'God'          12.61220
  14  'unto'         12.53661
   ...
```

> `weights.bin`, `neuron_labels.json` and `ablation_means.json` are **generated
> artifacts tied to a particular training run**. Re-run `npm run means` after
> every retrain (the page rejects a stale file by fingerprint and falls back to
> zero-ablation), and re-run `neuron_labels.py`: the
> JSON is keyed only by layer/unit index, so a stale one still loads and the
> hover inspector then reports confident, wrong features. (After the last
> retrain, 1,536 of 1,536 neurons had different top activators.) The parity
> numbers above are run-specific too.

> Note: `train.py` trains with PyTorch's exact (erf) GELU; both the browser and
> `parity.py` use the tanh approximation at inference. The difference is far below
> float16 tolerance and does not affect output quality — `parity.py` is the
> apples-to-apples reference for the JS forward pass.

## Interpretation and behavior notes

- Attention arcs originate at the underlined **last input token**, whose query
  produced the displayed attention. The highlighted token is its sampled output
  and has not yet passed through the model in this snapshot. Self-attention is
  shown in the heat strips; the text arcs omit self-links — and are scaled
  against the strongest *drawn* target, since a final-layer head often puts most
  of its mass on the self-link. A head whose attention is mostly self-directed is
  faded as a whole, so a big arc still means a big share of what went elsewhere.
  Each arc ends in a dot on its target: once the strip wraps, an arc reaches a
  token on an earlier line from below, and the dot is what ties it to a word.
- The output column shows the model distribution at temperature 1; generation
  samples at temperature 1.0 with min-p 0.08 and a 0.6 repetition penalty, so
  the sampled token can rank below the displayed rows. If it ranks below 25,
  it replaces the last displayed row and is labeled with its actual rank.
- Attribution is an additive decomposition of a logit with the observed final
  normalization scale fixed. It is not the causal effect of removing a component,
  and positive logit terms do not alone establish increased probability.
- The loop counts generated tokens independently of prompt length. Long prompts
  use their last 64 tokens, including on the initial display.
- Enter commits a prompt and resumes generation; Escape discards edits and
  preserves an intentional pause. Space on a focused button activates that button.

- The strip **wraps** rather than shrinking to one line, so a full 64-token
  window stays readable and the sampled token is never pushed off the end; arcs
  re-measure against the wrapped positions.
- The prompt box and transport are disabled until the model has loaded, so an
  edit typed during startup can't be overwritten by initialization.

Regression checks: `node --test tools/generate.test.mjs` — covers the sliding
window and rank-25 display, plus min-p's data-dependent cut, that the repetition
penalty never alters the *displayed* temperature-1 distribution, and that it
exempts character-fallback pieces. `node --test tools/model.test.mjs` runs the real
weights: an empty knockout set is the intact model; with every branch off the
output equals the embedding-only lens; a knocked-out branch gets exactly 0
attribution while the parts still sum to the logit; all heads off leaves only
`b_O`; per-position predictions match a forward pass on each prefix; `restep`
keeps the token and window; rewriting truncates and forces the pick.
