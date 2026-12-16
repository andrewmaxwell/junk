// Runs the model off the page's thread. The page starts several of these and hands each one message at a time:
// 'run' does one search job, 'current' scores today's layout, 'rescore' scores the saved layouts under new settings
// (keeping the locks, symmetry and front spacing they were searched with).
import * as HT from './model.js';

onmessage = async ({data: {job, R, RES, run}}) => {
  if (job === 'run') return postMessage(await HT.runSearchJob(R, run));
  if (job === 'current') return postMessage(HT.summarize(R, HT.current(R)));
  const searched = {
      ...R,
      locks: RES.locks,
      symmetricFront: !!RES.symmetricFront,
      equilateralFronts: !!RES.equilateralFronts,
    },
    out = {
      generated: RES.generated,
      locks: RES.locks,
      symmetricFront: !!RES.symmetricFront,
      equilateralFronts: !!RES.equilateralFronts,
      current: HT.summarize(R, HT.current(R)),
      scenarios: {},
      layouts: {},
    };
  for (const d of R.displays) {
    const layouts = {};
    for (const [o, saved] of Object.entries(RES.layouts[d.id]))
      layouts[o] = HT.rescore(searched, d, saved);
    const orient = Object.keys(layouts).sort((a, b) =>
      HT.compareLayouts(layouts[a], layouts[b]),
    )[0];
    out.layouts[d.id] = layouts;
    out.scenarios[d.id] = {orient, ...layouts[orient]};
  }
  postMessage(out);
};
