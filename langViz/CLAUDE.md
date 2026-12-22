# langViz notes

- Timing in the desktop app's built-in browser pane is meaningless while the pane is hidden (it runs as a background page: a knockout toggle measured 400ms there vs 37ms headless). Measure performance with Playwright.
- Knockout keys are shared by `model.forward(ids, off)`, the block panels' mute buttons and the URL: `a{b}` attention branch, `m{b}` MLP, `a{b}h{h}` one head. Mean-ablation from `ablation_means.json`; the branch still computes so the viz has activations. Re-run `npm run means` after any retrain (the page checks a fingerprint of `ln_f.w` and falls back to zero-ablation). Zero-ablation overstated every branch but block 0's MLP by 20-100% (README table), so don't switch back.
- `tools/node-model.mjs` loads the real model in Node; measuring knockouts over held-out text is slow (~4s per knockout per 40 windows), so keep sweeps small.
- `gen.restep()` recomputes the current step under a new knockout set by popping the last token and re-producing it with `force`, so toggling never resamples. `gen.records[i]` is what the model predicted at position i (null for the first token).
- On toggle, the network updates first and the whole-window re-score (`gen.rescore`, one extra forward + per-position unembedding) runs in a later task.
- The JS was never Prettier-formatted before the formatting-only commit; keep formatting changes in their own commits so feature diffs stay readable.
- Playback time `t` runs from i-1 to i while operation i is computed, so the current operation is `Math.ceil(t)` everywhere (caption, block title, block panels). Nothing on the overview may show a result before `t` reaches it, except while a ribbon is hovered.
- `present(snap, finished)` with `finished` lands at the end of the step, paused. Next token does that when the user paused.
- The tour (`js/tour.js`) runs steps through `runForTour`, which takes the top word instead of sampling. Any URL query keeps it from opening, which `tools/shot.mjs` relies on; `recordPreviews.js` clicks Skip.
- Clicks on the canvas only seek or zoom. They never knock anything out.
- Keep it from becoming a firehose: each piece of information appears once. The logit lens lives only in the river and attribution only in “Why this word?” plus branch tint (duplicates were removed on purpose). Explanation goes where the question comes up, not in new always-on text.
- Two overviews share the river, lane levels and colors: `overview.js` (world coordinates, zooms) and `stacked.js` (portrait up to 820px wide, screen pixels, no zoom, close-ups are sheets). The renderer sets `body.stacked` and the `--areaTop`/`--areaBottom` insets the sheets use. Check both after changing what the overview shows.
- `fitRect` leaves room for whichever `#journey > aside` is open. Call `renderer.refit(true)` after opening or closing one.
- `tools/shot.mjs` has to be run from the repo root.
