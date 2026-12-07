// Run with: node precompute.js  -> writes results.json (today's layout + best layout per display option and per room orientation)
import fs from 'node:fs';
import * as HT from './model.js';
const R = JSON.parse(fs.readFileSync(new URL('room.json', import.meta.url)));
const ORIENTS = R.locks && R.locks.couch ? ['A'] : ['A', 'B', 'C', 'D', 'BC'];
function lean(r) {
  const L = r.L,
    refl = HT.reflections(R, L);
  return {
    p: r.p,
    total: r.total,
    cat: r.cat,
    hard: r.hard,
    issues: r.issues.map((i) => i.msg),
    notes: L.notes,
    layout: {
      F: L.F,
      panels: L.panelsR || [],
      screen: L.screen,
      console: L.console,
      rug: L.rug || null,
      spk: L.spk,
      aim: L.aim,
      toe: L.toe,
      seats: L.seats,
      mlp: L.mlp,
      couch: {
        rects: L.couch.rects,
        backY: L.couch.backY,
        front: L.couch.front,
        yaw: L.couch.yaw,
        back: L.couch.back || null,
      },
      ottoman: L.ottoman,
      tables: L.tables,
      subs: L.subs,
      proj: L.proj || null,
      stands: L.obstacles.filter((o) => o.kind === 'stand'),
    },
    view: r.V,
    angles: r.A,
    offAx: r.offAx,
    seatScores: r.seatScores,
    best: r.best,
    heat: HT.heatmap(R, L, 5, R.fovTarget, 6),
    walk: {
      width: r.wk.width,
      path: r.wk.path,
      bottleneck: HT.bottleneckMarker(R, L, r.wk),
      open: r.wk.open,
      detour: r.wk.detour,
      cross: r.wk.cross,
    },
    refl: refl
      .filter((q) => q.si === r.best)
      .map((q) => ({
        spk: q.spk,
        wall: q.wall,
        x: q.x,
        y: q.y,
        z: q.z,
        surface: q.surface,
        bad: q.bad,
      })),
    reflBad: refl.filter((q) => q.bad).length,
    reflN: refl.length,
    panels: r.panels,
    bass: r.bass && {seatStd: r.bass.seatStd, flat: r.bass.flat},
  };
}
(async () => {
  const out = {
    generated: new Date().toISOString(),
    current: lean(HT.current(R)),
    scenarios: {},
    layouts: {},
  };
  for (const d of R.displays) {
    const t = Date.now(),
      per = {};
    for (const o of ORIENTS) {
      let best = null;
      for (const seed of ORIENTS.length === 1 ? [7, 11, 31, 47, 59] : [7, 11]) {
        const r = await HT.optimize(R, d, {seed, orient: o});
        if (!best || HT.compareLayouts(r, best) < 0) best = r;
      }
      per[o] = best;
      console.log(
        d.id,
        o,
        best.total.toFixed(1),
        best.hard ? 'HARD ' + best.issues.map((i) => i.msg).join(' | ') : '',
      );
    }
    const top = ORIENTS.slice().sort((a, b) =>
      HT.compareLayouts(per[a], per[b]),
    )[0];
    const r3 = await HT.optimize(R, d, {seed: 23, orient: top});
    if (HT.compareLayouts(r3, per[top]) < 0) per[top] = r3;
    out.layouts[d.id] = {};
    for (const o of ORIENTS) out.layouts[d.id][o] = lean(per[o]);
    out.scenarios[d.id] = Object.assign({orient: top}, out.layouts[d.id][top]);
    console.log(
      d.id,
      'best',
      top,
      per[top].total.toFixed(1),
      Date.now() - t,
      'ms',
    );
  }
  const output = new URL('results.json', import.meta.url).pathname;
  const temporary = output + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(
      temporary,
      JSON.stringify(out, (k, v) =>
        typeof v === 'number' ? Math.round(v * 100) / 100 : v,
      ),
    );
    fs.renameSync(temporary, output);
  } finally {
    fs.rmSync(temporary, {force: true});
  }
})();
