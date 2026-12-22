// Keep token identity and vertical ordering fixed across every checkpoint.
// The unused height is the combined mass of all remaining vocabulary items.
export function ribbons(points, sampled) {
  const ids = new Set(points.map((p) => p.top[0].id));
  for (const t of points.at(-1).top) ids.add(t.id);
  ids.add(sampled);
  for (const p of points) for (const item of p.top) ids.add(item.id);
  const totals = points.map(() => 0);
  return [...ids].map((id) => {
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

export function riverPath(bands) {
  return riverLine(bands, 0) + riverLine(bands, 1, true) + 'Z';
}

// Logit-lens differences, in percentage points. These describe the two
// readouts bracketing each operation, not a knockout experiment.
export function changes(points, id) {
  return points
    .slice(1)
    .map(({probs}, i) => 100 * (probs[id] - points[i].probs[id]));
}
