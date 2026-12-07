// Runs the model off the page's thread. 'rescore' scores the saved layouts under new settings;
// 'search' runs the full layout search for every display. Rescoring keeps the locks the layouts were searched with.
import * as HT from './model.js';

onmessage = async ({data: {job, R, RES}}) => {
  const out = {
    generated: RES.generated,
    locks: job === 'search' ? R.locks : RES.locks,
    current: HT.summarize(R, HT.current(R)),
    scenarios: {},
    layouts: {},
  };
  for (const [i, d] of R.displays.entries()) {
    let orient, layouts;
    if (job === 'search') {
      ({orient, layouts} = await HT.searchDisplay(R, d, (f) =>
        postMessage({progress: (i + f) / R.displays.length}),
      ));
    } else {
      layouts = {};
      for (const [o, saved] of Object.entries(RES.layouts[d.id]))
        layouts[o] = HT.rescore({...R, locks: RES.locks}, d, saved);
      orient = Object.keys(layouts).sort((a, b) =>
        HT.compareLayouts(layouts[a], layouts[b]),
      )[0];
    }
    out.layouts[d.id] = layouts;
    out.scenarios[d.id] = {orient, ...layouts[orient]};
  }
  postMessage(out);
};
