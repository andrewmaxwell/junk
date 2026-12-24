Language Model Visualizer - Watch the inner workings of a tiny GPT doing inference

# langViz

A tiny GPT (4 blocks, 96 numbers per token, 4 heads, 8,097-token vocabulary, 1.2M
parameters) trained on the King James Bible, running entirely in your browser in
plain JavaScript. It writes one word at a time while you watch.

## What you see

- **The text.** The words feed the network from above. Curves drop from the ones
  each attention head is reading, thicker for more attention, and the chosen
  word flies up to join them. Red marks words the model didn't expect. Click any
  word to see what it expected instead, and pick an alternative to rewrite the
  text from there. Faded words have left the model's 64-token window.
- **The network.** One token's vector runs along the middle. Attention (cyan)
  adds what it read from earlier words, and each MLP (violet) adds what its
  neurons make of it. Click a block, then a part, for close-ups: the text as each
  head reads it, and all 384 neurons with what each fires on. **Show math** gives
  the arithmetic.
- **The river.** Which next words the model is leaning toward after every step. A
  ribbon's width is that word's probability. Hover over one to see how each step
  changed it.
- **Is it copying?** cuts the text into the longest pieces that appear word for
  word in the Bible the model read. Click a piece to see where it appears, what
  came next there, and the odds the model gave those words.
- **Why this word?** shows how far each part pushed the word's score. Click a
  part to turn it off and see whether the model needed it.

A first visit opens with a six-step tour. Space plays and pauses, period makes
the next word, and the arrow keys step through the current one. Prompts and
knockouts are kept in the URL (`?p=…&off=m0,a1h2`).

On a portrait screen the network runs down the page (`js/stacked.js`), without
the block view or the numbers.

## How the river is measured

The model only produces a prediction at the end. Applying its output layer to an
unfinished vector (the “logit lens”) mostly gives back the word just read,
because the same matrix is used to read words in and score them. So each of the
8 earlier points gets its own small correction, trained to match the model's
final answer: a [tuned lens](https://arxiv.org/abs/2303.08112). The model itself
is untouched, and the last point is its real output.

On held-out text, the distance from the final answer in bits (KL divergence), and
how often the top word is already the final one:

| after | output layer alone | tuned | top word agrees |
|---|---:|---:|---:|
| input | 37.7 | 1.77 | 43% |
| block 0 attention | 31.3 | 1.42 | 48% |
| block 0 MLP | 8.5 | 0.83 | 56% |
| block 1 attention | 5.8 | 0.53 | 62% |
| block 1 MLP | 2.3 | 0.32 | 69% |
| block 2 attention | 1.5 | 0.22 | 74% |
| block 2 MLP | 0.46 | 0.09 | 83% |
| block 3 attention | 0.18 | 0.06 | 86% |

These are estimates of what could be read off at that point. They don't show that
the model “thinks” in words along the way. The corrections were trained on the
intact network, so they are rougher while a part is turned off.

## What a match means

`corpus.bin.gz` holds the part of the Bible the model trained on, all but the last
5%, and is only downloaded when the panel opens. A match shows the words are in
the book, not that the model took them from there: short phrases turn up by
chance. A long run is much stronger evidence. Pieces are cut greedily from the
left and only at whole words.

About 55% of the 4-word runs this model writes are in the Bible word for word.
Across 20 sampling settings, how often its 3-word runs were well formed and how
often its 4-word runs were copied rose and fell together (r = 0.975). At this
size, “more grammatical” mostly means “more copied”.

## Why this word, and turning parts off

The final vector is a plain sum of what each part added, so with the final
normalization held fixed, a word's score splits exactly into one share per part
(they add back up to within 1e-6). That says what pushed, not what was needed.
Turning a part off tests that.

A part that is off still runs, but adds its **average output** over 38,400 places
in the text instead of its real one. Adding zeros would hand later blocks a value
they never saw in training. On 2,520 held-out predictions (intact: 6.04 bits per
token, top word right 25.8% of the time):

| turned off | extra bits | with zeros instead | top word right |
|---|---:|---:|---:|
| block 0 MLP | **+1.87** | +1.86 | 10.0% |
| block 0 attention | +0.23 | +0.26 | 22.3% |
| blocks 1-3 MLP | +0.14 to +0.16 | +0.18 to +0.23 | 24% |
| blocks 1-3 attention | +0.06 to +0.10 | +0.11 to +0.16 | 24-25% |
| one head | up to +0.02 (block 0 head 0: +0.07) | up to +0.06 | 25% |

Without block 0's MLP it stutters: “that I will will will put my my my Israel”.
Single heads overlap enough that turning one off rarely shows.

## Text in, text out

The 8,000 or so commonest words are whole tokens (99.3% of the text). Rarer ones
are spelled out letter by letter, so any English word works, and it can invent
names.

The next word is drawn at random at temperature 1, from words at least 8% as
likely as the top one (`MIN_P`), after lowering the score of recently used whole
words by 0.6. Compared with the older top-40 at temperature 0.8, that cut repeated
4-word runs from 2.9% to 1.3% without copying more. Lower temperatures are worse:
the text falls into genealogies, the most memorized part, and spells out names.
The percentages on screen are the model's own, before the penalty and cutoff.

## Run it

From the repo root, `npm run dev`, then http://localhost:3000/langViz/. In this
directory:

```bash
npm test          # sampling, model, river, copying and attribution checks
npm run train     # retrain and export weights.bin and model_config.json
npm run parity -- "Thus saith the LORD"   # the same math in numpy
```

After a retrain, everything made from the old weights has to be made again:

```bash
npm run means     # average outputs, for turning parts off
npm run lens      # the river's corrections (about a minute)
npm run corpus    # the training text
npm run labels    # what each neuron fires on
```

The page rejects a stale file from the first three, but stale neuron labels load
and are confidently wrong. Reread the tour too, since its wording was written for
these weights.

`__parityCheck("Thus saith the LORD")` in the browser console prints the same ten
scores as `npm run parity`, to about 5 decimals. `node langViz/tools/shot.mjs`
(from the repo root) takes headless screenshots.

## Training

The last 5% of the text is held out as one block, and training stops when loss on
it stops improving. The result is 4.23 nats per token (perplexity 68.6), against
5.30 (199.3) for a table of which word follows which.

| dropout | learning rate decay | perplexity |
|---:|---:|---:|
| 0.0 | 30k steps | 89.7 |
| 0.0 | 16k | 91.1 |
| 0.1 | 16k | 81.3 |
| 0.2 | 16k | 89.9 |
| **0.1** | **40k** | **68.6** |

Tried since, none of which made the writing better:

| change | perplexity | well-formed 3-word runs | copied 4-word runs |
|---|---:|---:|---:|
| as shipped | 68.6 | 86.0% | 55.1% |
| weight decay on the embedding | 67.9 | 85.3% | 55.0% |
| 6 blocks instead of 4 | 67.2 | 84.9% | 55.3% |
| 25% of batches from other old prose | 67.4 | 85.0% | 55.0% |
| 50% | 72.1 | 85.2% | 54.7% |

- Weight decay shrank common and rare words' rows equally (0.89 times), so on a
  model that reads and scores with one matrix it acts like a temperature change.
- Other prose is spelled out far more under a Bible vocabulary, so much of it
  teaches spelling. More text in the *same* style is still untested.
- Don't compare perplexity between vocabulary sizes. Use nats per written word,
  measured on the held-out part (4.91 at this size, 4.95 with 3,598 tokens).

Settings are environment variables at the top of `train.py`. `OUT_DIR` and
`OUT_TAG` keep an experiment from overwriting the shipped weights.
