// Finds highways: an ant repeating the same moves forever while drifting in a straight line.
//
// Repetition alone proves nothing, since ants in the middle of chaos often repeat themselves for a
// while. So once an ant's reads repeat, this also checks that every cell it needs next is either
// one the repeating stretch has already prepared or one that is empty, all the way out along the
// drift. For a single ant that proves the pattern never ends. (With several, two highways that
// are clear now could still cross later.)
import {turn, unturn} from './turmite.js';

const REPEATS = 3;
const fail = new Int32Array(1 << 18);

// The shortest period of the newest reads: {period, length}, where the last `length` reads repeat
// with that period. It's Knuth–Morris–Pratt's failure function, run from the newest read backward.
const repeating = (turmite, log) => {
  const {logged, logSize} = turmite;
  const wrap = logSize - 1;
  const have = Math.min(logged, logSize);
  const at = (i) => log[(logged - 1 - i) & wrap];
  for (let size = 2048; ; size *= 8) {
    const n = Math.min(size, have);
    fail[0] = 0;
    for (let i = 1, k = 0; i < n; i++) {
      const v = at(i);
      while (k && v !== at(k)) k = fail[k - 1];
      if (v === at(k)) k++;
      fail[i] = k;
    }
    for (let i = n - 1; i > 60; i--) {
      const period = i + 1 - fail[i];
      if (i + 1 < REPEATS * period) continue;
      let length = i + 1;
      while (length < have && at(length) === at(length - period)) length++;
      return {period, length};
    }
    if (size >= have) return null;
  }
};

const key = (x, y, z) =>
  ((x + 65536) * 131072 + (y + 65536)) * 131072 + (z + 65536);

const pose = ({hx, hy, hz, ux, uy, uz}) => [hx, hy, hz, ux, uy, uz].join();

// Retraces where the ant has just been, newest first: calls visit(k, x, y, z, read) for the cell it
// visited k steps ago. Returns the ant as it was then.
const retrace = (turmite, ant, steps, visit) => {
  const {logged, logSize, codes, direction} = turmite;
  const {x, y, z, hx, hy, hz, ux, uy, uz, hand, log} = ant;
  const p = {x, y, z, hx, hy, hz, ux, uy, uz, hand};
  for (let k = 0; k < steps; k++) {
    const s = log[(logged - 1 - k) & (logSize - 1)];
    if (direction > 0) {
      p.x -= p.hx;
      p.y -= p.hy;
      p.z -= p.hz;
      visit?.(k, p.x, p.y, p.z, s);
      unturn(p, codes[s]);
    } else {
      visit?.(k, p.x, p.y, p.z, s);
      turn(p, codes[s]);
      p.x += p.hx;
      p.y += p.hy;
      p.z += p.hz;
    }
  }
  return p;
};

// The repeat as a move through space: the reads can repeat with the ant facing another way, so
// it takes up to four of them to get back to the same pose.
const movement = (turmite, ant) => {
  const found = repeating(turmite, ant.log);
  if (!found) return null;
  for (let turns = 1; turns <= 4; turns++) {
    const period = found.period * turns;
    if (period > found.length) return null;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const was = retrace(turmite, ant, period, (k, ...p) => {
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], p[i]);
        max[i] = Math.max(max[i], p[i]);
      }
    });
    if (pose(was) !== pose(ant)) continue;
    const drift = [ant.x - was.x, ant.y - was.y, ant.z - was.z];
    if (!drift.some(Boolean)) return null;
    // how many periods go by before the ant has moved clear of where it was
    const clear = Math.min(
      ...drift.map((d, i) =>
        d ? Math.floor((max[i] - min[i]) / Math.abs(d)) : Infinity,
      ),
    );
    const steps = (clear + 1) * period;
    if (steps > found.length) return null;
    return {
      ant,
      period,
      drift,
      steps,
      length: found.length,
      repeat: found.period,
      width: Math.max(...max.map((v, i) => v - min[i] + 1)),
    };
  }
  return null;
};

// Are this cell's copies further along the drift all still empty?
const clearAhead = (turmite, x, y, z, [dx, dy, dz]) => {
  const {lo, hi} = turmite;
  const outside = (v, d, i) =>
    (d >= 0 && v >= (hi[i] + 1) * 32) || (d <= 0 && v < lo[i] * 32);
  for (;;) {
    x += dx;
    y += dy;
    z += dz;
    if (outside(x, dx, 0) || outside(y, dy, 1) || outside(z, dz, 2))
      return true;
    if (turmite.get(x, y, z)) return false;
  }
};

// null, or the highway the ants are on: `period` in steps, `drift` in cells per period, `length` in
// steps so far, `repeat` (how often the reads repeat, which can be a fraction of the period), its
// `width` in cells and how many `ants` are on one. That describes the first of them. `symmetric`
// says the ants are still mirror images of each other, so the first can speak for all of them.
export const findHighway = (turmite, symmetric) => {
  const {ants, direction, states} = turmite;
  const first = movement(turmite, ants[0]);
  if (!first && symmetric) return null;
  const moving = [first, ...ants.slice(1).map((a) => movement(turmite, a))];
  const steps = Math.max(0, ...moving.map((m) => m?.steps ?? 0));
  if (!steps) return null;

  // Every ant's recent cells, so that an ant can use what another has just prepared.
  const paths = ants.map((ant) => {
    const path = {
      cells: new Float64Array(steps),
      at: new Int32Array(steps * 4),
    };
    const known = Math.min(steps, turmite.logged, turmite.logSize);
    retrace(turmite, ant, known, (k, ...visit) => {
      path.cells[k] = key(visit[0], visit[1], visit[2]);
      path.at.set(visit, k * 4);
    });
    return path;
  });
  // What an ant reads in an empty cell. Going back, it reads what's there once it and any others in
  // the same cell have each set it back by one.
  const empty = (k, cell) =>
    direction > 0
      ? 0
      : states - (paths.filter((p) => p.cells[k] === cell).length % states);
  const ok = moving.map(Boolean);
  const visited = new Set();
  for (let k = steps - 1; k >= 0; k--) {
    moving.forEach((m, a) => {
      if (!ok[a] || k >= m.period || visited.has(paths[a].cells[k])) return;
      const [x, y, z, s] = paths[a].at.subarray(k * 4, k * 4 + 4);
      ok[a] =
        s === empty(k, paths[a].cells[k]) % states &&
        clearAhead(turmite, x, y, z, m.drift);
    });
    for (const {cells} of paths) visited.add(cells[k]);
  }
  const on = moving.filter((m, a) => ok[a]);
  if (!on.length) return null;
  return {...on[0], ants: on.length};
};
