// Keep token identity and vertical ordering fixed across every checkpoint, with
// the likeliest words at the end on top. The unused height is the combined mass
// of all remaining vocabulary items.
export function ribbons(points, sampled) {
  const ids = new Set([sampled]);
  for (const p of points) for (const item of p.top) ids.add(item.id);
  const {probs: final} = points.at(-1);
  const totals = points.map(() => 0);
  const ordered = [...ids].sort((a, b) => final[b] - final[a]);
  return ordered.map((id) => {
    const bands = points.map(({probs}, i) => {
      const y = totals[i];
      totals[i] += probs[id];
      return [y, totals[i]];
    });
    return {id, bands};
  });
}

// Cubic segments have horizontal tangents at the measured checkpoints.
// Interpolation is purely visual. Readouts always use a measured distribution.
export function riverLine(bands, fraction, reverse = false) {
  const step = 800 / (bands.length - 1);

  const coords = bands.map((pair, i) => [
    i * step,
    (pair[0] + fraction * (pair[1] - pair[0])) * 160,
  ]);
  if (reverse) coords.reverse();
  return coords
    .map(([x, y], i) => {
      if (!i) return (reverse ? 'L' : 'M') + x + ',' + y;
      const [prev, py] = coords[i - 1];
      const mid = (prev + x) / 2;
      return 'C' + mid + ',' + py + ' ' + mid + ',' + y + ' ' + x + ',' + y;
    })
    .join(' ');
}

// A ribbon's edges `n` times per step, following the curves above.
export const SAMPLES = 12;
const ease = Array.from({length: SAMPLES}, (_, j) => {
  let lo = 0,
    hi = 1; // solve the curve for how far along x = j / SAMPLES is
  for (let k = 0; k < 30; k++) {
    const u = (lo + hi) / 2;
    if (1.5 * u * (1 - u) + u ** 3 < j / SAMPLES) lo = u;
    else hi = u;
  }
  return lo * lo * (3 - 2 * lo);
});
export function edges(bands) {
  const out = [];
  for (let i = 0; i < bands.length - 1; i++)
    for (const e of ease)
      out.push(bands[i].map((y, k) => y + e * (bands[i + 1][k] - y)));
  out.push(bands.at(-1));
  return out;
}

// Where a word fits inside a ribbon: the biggest of `sizes` that does, at the
// first spot nearly as roomy as the best one. The river is `length` along the
// flow and `breadth` across it. `extent(size)` gives the word's own
// [length, breadth]. Null if none fits.
export function placeWord(edges, length, breadth, sizes, extent) {
  const n = edges.length - 1;
  for (const size of sizes) {
    const [long, wide] = extent(size);
    const half = Math.ceil((long / 2 / length) * n);
    const spots = [];
    for (let i = half; i <= n - half; i++) {
      let from = 0,
        to = 1;
      for (let j = i - half; j <= i + half; j++) {
        from = Math.max(from, edges[j][0]);
        to = Math.min(to, edges[j][1]);
      }
      const room = (to - from) * breadth;
      if (room >= wide)
        spots.push({
          room,
          size,
          along: (i / n) * length,
          across: ((from + to) / 2) * breadth,
        });
    }
    const most = Math.max(...spots.map((s) => s.room));
    const spot = spots.find((s) => s.room >= 0.8 * most);
    if (spot) return spot;
  }
  return null;
}

export function riverPath(bands) {
  return riverLine(bands, 0) + riverLine(bands, 1, true) + 'Z';
}

// Tuned-lens differences, in percentage points. These describe the two
// readouts bracketing each operation, not a knockout experiment.
export function changes(points, id) {
  return points
    .slice(1)
    .map(({probs}, i) => 100 * (probs[id] - points[i].probs[id]));
}
