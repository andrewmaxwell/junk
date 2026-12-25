/*
A law says how each color reacts to each other color: `a` holds attractions
(-1 to 1) and `r` reaches (fractions of the radius), both at
[my color * numColors + their color].

Laws in a quilt are kept on a grid of 64 values, one base64 character each, so
that a link holds all 16 of them and brings back exactly the same ones.
*/

// patches along each side of the quilt
export const side = 4;
export const numPatches = side * side;

/** Seedable random numbers from 0 to 1 (mulberry32). */
export const makeRandom = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const chars =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const attractionStep = (v) => Math.round((clamp(v, -1, 1) + 1) * 31.5);
const reachStep = (v) => Math.round(clamp(v, 0, 1) * 63);

/** The closest law that a link can hold. */
export const snap = ({a, r}) => ({
  a: a.map((v) => attractionStep(v) / 31.5 - 1),
  r: r.map((v) => reachStep(v) / 63),
});

export const encode = (laws) =>
  laws
    .map(
      ({a, r}) =>
        a.map((v) => chars[attractionStep(v)]).join('') +
        r.map((v) => chars[reachStep(v)]).join(''),
    )
    .join('');

/** Returns null if the text isn't a whole quilt. */
export const decode = (text, numColors) => {
  const n = numColors * numColors;
  if (text.length !== n * 2 * numPatches) return null;
  const steps = [...text].map((c) => chars.indexOf(c));
  if (steps.includes(-1)) return null;
  return Array.from({length: numPatches}, (_, i) => ({
    a: steps.slice(i * 2 * n, (i * 2 + 1) * n).map((v) => v / 31.5 - 1),
    r: steps.slice((i * 2 + 1) * n, (i * 2 + 2) * n).map((v) => v / 63),
  }));
};

export const randomLaw = (numColors, minReach, random) => {
  const list = (min) =>
    Array.from(
      {length: numColors * numColors},
      () => min + random() * (1 - min),
    );
  return snap({a: list(-1), r: list(minReach)});
};

/** Nudges about a third of the numbers, by up to `amount`. */
export const mutate = ({a, r}, amount, minReach, random) => {
  const nudge = (scale) => (v) =>
    random() < 0.3 ? v + scale * amount * (random() * 2 - 1) : v;
  return snap({
    a: a.map(nudge(1)),
    r: r.map(nudge(0.5)).map((v) => Math.max(minReach, v)),
  });
};

export const mix = (from, to, t) => ({
  a: from.a.map((v, i) => v + (to.a[i] - v) * t),
  r: from.r.map((v, i) => v + (to.r[i] - v) * t),
});

/**
 * How far apart two laws' attractions are, on average. Two random laws are
 * about 0.67 apart.
 */
export const distance = (p, q) =>
  p.a.reduce((sum, v, i) => sum + Math.abs(v - q.a[i]), 0) / p.a.length;

/** Which patch holds this point of a world this size, which wraps around. */
export const patchAt = (x, y, world) => {
  const along = (v) => ((Math.floor((v / world) * side) % side) + side) % side;
  return along(y) * side + along(x);
};

/** How many patches apart two patches are, the short way around the world. */
export const patchDistance = (p, q) => {
  const wrap = (d) => Math.min(Math.abs(d), side - Math.abs(d));
  return Math.hypot(
    wrap((p % side) - (q % side)),
    wrap(Math.floor(p / side) - Math.floor(q / side)),
  );
};
