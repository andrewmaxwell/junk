/*
Finds the creature around a point and adds up the forces inside it, to show
why it swims. The forces here have to match the ones in sim.js.
*/

/**
 * The force on a particle from another one `dist` away (as a fraction of the
 * radius), toward it if positive. a, r: the attraction and reach it feels.
 */
export const pairForce = (dist, a, r, {core, repulsion}) => {
  if (dist < core) return repulsion * (1 - core / Math.max(dist, core / 4));
  if (dist >= r) return 0;
  return a * (1 - Math.abs((2 * (dist - core)) / (r - core) - 1));
};

/**
 * items: {x, y, vx, vy, color, crowd}, with x and y in radii from the point.
 * Starts from the most crowded particle near the point, and takes in everything
 * linked to it: particles at least a third as crowded are linked to whatever is
 * within 0.4 radii. So the thinner halo that creatures brush past each other
 * with doesn't join them into one.
 */
export const findCreature = (items) => {
  const near = (max) => items.filter((p) => Math.hypot(p.x, p.y) < max);
  let first = null;
  for (const reach of [0.8, 1.6]) {
    for (const p of near(reach)) {
      if (p.crowd > (first?.crowd ?? 1.5)) first = p;
    }
    if (first) break;
  }
  if (!first) return [];
  const crowded = Math.max(1.5, first.crowd / 3);
  // cells half a radius wide, so everything in reach is in the 9 around
  const cells = new Map();
  const cellOf = (v) => Math.floor(v * 2);
  for (const p of items) {
    const key = `${cellOf(p.x)},${cellOf(p.y)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(p);
  }
  const found = new Set([first]);
  const queue = [first];
  while (queue.length) {
    const p = queue.pop();
    if (p.crowd < crowded) continue;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const key = `${cellOf(p.x) + dx},${cellOf(p.y) + dy}`;
        for (const q of cells.get(key) ?? []) {
          if (!found.has(q) && Math.hypot(q.x - p.x, q.y - p.y) < 0.4) {
            found.add(q);
            queue.push(q);
          }
        }
      }
    }
  }
  return [...found];
};

/**
 * What the creature's particles do to each other. Returns its middle, its
 * average velocity, its size, each color's middle and the total push on it
 * from the rest of the creature, and `leftover`, all of those added up, which
 * is zero if every action has an equal and opposite reaction. `between` is the
 * push on each color from each other color.
 */
export const innerForces = (creature, law, numColors, physics) => {
  const count = creature.length;
  const mean = (list, key) =>
    list.reduce((s, p) => s + p[key], 0) / list.length;
  const between = Array.from({length: numColors ** 2}, () => [0, 0]);
  for (const p of creature) {
    for (const q of creature) {
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist >= 1 || dist === 0) continue;
      const k = p.color * numColors + q.color;
      const f = pairForce(dist, law.a[k], law.r[k], physics) / dist;
      between[k][0] += f * dx;
      between[k][1] += f * dy;
    }
  }
  const x = mean(creature, 'x');
  const y = mean(creature, 'y');
  const colors = [];
  for (let c = 0; c < numColors; c++) {
    const mine = creature.filter((p) => p.color === c);
    if (mine.length < 3) continue;
    const row = between.slice(c * numColors, (c + 1) * numColors);
    colors.push({
      color: c,
      count: mine.length,
      x: mean(mine, 'x'),
      y: mean(mine, 'y'),
      push: [0, 1].map((k) => row.reduce((s, f) => s + f[k], 0)),
    });
  }
  return {
    count,
    x,
    y,
    vx: mean(creature, 'vx'),
    vy: mean(creature, 'vy'),
    size: Math.sqrt(
      creature.reduce((s, p) => s + (p.x - x) ** 2 + (p.y - y) ** 2, 0) / count,
    ),
    colors,
    between,
    leftover: [0, 1].map((k) => between.reduce((s, f) => s + f[k], 0)),
  };
};

/**
 * The two different colors whose pushes on each other are the furthest from
 * canceling out, as [the one that pulls harder toward the other, the other].
 */
export const mostLopsided = ({between}, law, numColors) => {
  let best = null;
  let most = 0;
  for (let c = 0; c < numColors; c++) {
    for (let d = c + 1; d < numColors; d++) {
      const there = c * numColors + d;
      const back = d * numColors + c;
      const lopsided = Math.hypot(
        between[there][0] + between[back][0],
        between[there][1] + between[back][1],
      );
      if (lopsided > most) {
        most = lopsided;
        best = law.a[there] > law.a[back] ? [c, d] : [d, c];
      }
    }
  }
  return best;
};

/** The law with every action given an equal and opposite reaction. */
export const obeyThirdLaw = ({a, r}, numColors) => {
  const even = (list) =>
    list.map(
      (v, k) =>
        (v + list[(k % numColors) * numColors + Math.floor(k / numColors)]) / 2,
    );
  return {a: even(a), r: even(r)};
};
