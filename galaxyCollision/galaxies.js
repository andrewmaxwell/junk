/*
Each galaxy is a dark matter halo and a bulge, both Plummer spheres, and for
a spiral a disk, all made of particles that pull on each other (sim.js works
out their gravity on a grid). Nothing about how galaxies slow down, merge or
lose their halos is put in by hand: dynamical friction, tidal stripping,
tails, bars and spiral arms all come out of gravity.

Units: G = 1, length = 3 kpc, mass = 2e11 suns. Then the unit of time is
about 5.5 million years and of speed about 550 km/s.
*/

import {metalByte} from './populations.js';

export const MYR_PER_TIME = 5.48;

/*
Mass fractions and Plummer radii (in units of the galaxy's size). A spiral's
disk is a fifth of its mass, as the Milky Way's (5×10¹⁰ suns of 2×10¹¹ within
the halo's cut) is: at 2.2 scale lengths it gives about a third of the pull,
so the disk's own gravity can swing small ripples into spiral arms. With a
tenth (and a bulge of 0.15) it gave a sixth, and disks stayed smooth ovals.
*/
export const TYPES = {
  // light bulge, massive extended halo: a flat rotation curve
  spiral: {bulge: [0.1, 0.25], halo: [0.7, 2.5], disk: 0.2},
  // a heavier, wider spheroid and no disk
  elliptical: {bulge: [0.35, 0.5], halo: [0.65, 2.5], disk: 0},
};
// halos are cut off at this many Plummer radii (where 94% of the mass is
// inside), so they fit in the gravity grid
const HALO_CUT = 5;

// seeded, so that a shared link makes exactly the same galaxies (mulberry32)
let state = 1;
export const seed = (n) => {
  state = n >>> 0;
};
export const random = () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const add = (a, b, s = 1) => a.map((v, i) => v + b[i] * s);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a) => {
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
};

// Galaxies grow with mass, so velocities stay similar
const sizeOf = (mass) => mass ** 0.4;

export const makeGalaxy = ({
  mass = 1,
  type = 'spiral',
  normal = [0, 0, 1],
  pos = [0, 0, 0],
  vel = [0, 0, 0],
}) => {
  const t = TYPES[type];
  const size = sizeOf(mass);
  return {
    mass,
    type,
    size,
    bulgeM: t.bulge[0] * mass,
    bulgeA: t.bulge[1] * size,
    haloM: t.halo[0] * mass,
    haloA: t.halo[1] * size,
    diskM: t.disk * mass,
    // the disk spins around this
    normal: normalize(normal),
    pos: [...pos],
    vel: [...vel],
  };
};

// mass inside radius r of a Plummer sphere of mass m and radius a
const plummerMass = (m, a, r) => (m * r ** 3) / (r * r + a * a) ** 1.5;
const haloCut = (g) => HALO_CUT * g.haloA;

/*
The gravity grid (sim.js) smooths gravity like Plummer softening of 0.84
cells: on the 128³ grid checkPhysics.mjs measures a point mass's pull at
0.774 of M/r² at 1 unit and 0.936 at 2, and both give 0.42. Particles start
with the speeds that balance that softened pull, which `g.softening` holds
(this one unless set); balanced against the true pull instead, bulges
(smaller than a grid cell) were too hot and boiled off into a haze.
*/
export const SOFTENING = 0.42;

// the galaxy's mass inside radius r, counting the disk as if it were round,
// as far as its softened pull goes (pull = this / r²); `cut` false carries
// the halo on past where its particles stop
export const enclosedMass = (g, r, cut = true) => {
  const e2 = (g.softening ?? SOFTENING) ** 2;
  const soft = (a) => Math.sqrt(a * a + e2);
  const haloAll = g.haloM / plummerMass(1, g.haloA, haloCut(g));
  return (
    plummerMass(haloAll, soft(g.haloA), cut ? Math.min(r, haloCut(g)) : r) +
    plummerMass(g.bulgeM, soft(g.bulgeA), r) +
    (g.diskM * (1 - (1 + r / g.size) * Math.exp(-r / g.size)) * r ** 3) /
      (r * r + e2) ** 1.5
  );
};

export const circularSpeed = (g, r) => Math.sqrt(enclosedMass(g, r) / r);

/*
Speeds for a round component (a Plummer sphere of radius a: bulge or halo)
from its exact distribution function, by Eddington's formula, in the
galaxy's whole softened pull taken as round:
f(E) ∝ d/dE ∫₀^E (dρ/dΨ) dΨ / √(E − Ψ), with Ψ = −Φ and E = Ψ − v²/2.
Returns a function giving a random speed at radius r.

Drawing each speed from a Gaussian with the Jeans equation's spread instead
(the usual shortcut) put too many slow particles in the middle: a lone
halo's inner tenth of its mass shrank 14% in 60 Myr, and the disk's stars,
all pulled in together, swung in and out in step and made rings.

The halo's particles stop at its cut, but its speeds are worked out as if
it went on: cutting off the outside only shifts the potential inside by a
constant, so orbits inside are the same; those that would reach past the
cut just leave.
*/
const eddington = (g, a) => {
  const K = 400;
  const r0 = 1e-3 * a;
  const r1 = 1e3 * a;
  const rs = Array.from({length: K}, (_, k) => r0 * (r1 / r0) ** (k / (K - 1)));
  const pull = rs.map((r) => enclosedMass(g, r, false) / (r * r));
  // Ψ at each radius, falling outward; past r1 all the mass is a point
  const psi = new Float64Array(K);
  psi[K - 1] = pull[K - 1] * r1;
  for (let k = K - 2; k >= 0; k--) {
    psi[k] = psi[k + 1] + 0.5 * (pull[k] + pull[k + 1]) * (rs[k + 1] - rs[k]);
  }
  // dρ/dΨ = (dρ/dr) / (dΨ/dr), for a Plummer density (its scale cancels)
  const slope = rs.map((r, k) => {
    const q = 1 + (r * r) / (a * a);
    return (5 * r * q ** -3.5) / (a * a * pull[k]);
  });
  // linear interpolation of a table over Ψ (which falls with k)
  const at = (table, P) => {
    if (P >= psi[0]) return table[0];
    if (P <= psi[K - 1]) return 0;
    let lo = 0;
    let hi = K - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (psi[mid] > P) lo = mid;
      else hi = mid;
    }
    const t = (psi[lo] - P) / (psi[lo] - psi[hi]);
    return table[lo] + (table[hi] - table[lo]) * t;
  };
  // the integral, with Ψ = E − u² to take out the singularity
  const U = 256;
  const integral = Array.from(psi, (E) => {
    const top = Math.sqrt(E);
    let sum = 0;
    for (let j = 0; j < U; j++) {
      const u = ((j + 0.5) / U) * top;
      sum += 2 * at(slope, E - u * u);
    }
    return (sum * top) / U;
  });
  const f = Array.from(psi, (_, k) => {
    const lo = Math.min(k + 1, K - 1);
    const hi = Math.max(k - 1, 0);
    return Math.max(0, (integral[hi] - integral[lo]) / (psi[hi] - psi[lo]));
  });
  // at every other radius, the cumulative distribution of q = v / v_escape:
  // p(q) ∝ q² f(Ψ (1 − q²))
  const Q = 128;
  const cdfs = [];
  for (let k = 0; k < K; k += 2) {
    const cdf = new Float64Array(Q + 1);
    for (let j = 1; j <= Q; j++) {
      const q = (j - 0.5) / Q;
      cdf[j] = cdf[j - 1] + q * q * at(f, psi[k] * (1 - q * q));
    }
    cdfs.push(cdf.map((c) => c / cdf[Q]));
  }
  const scale = (K - 1) / Math.log(r1 / r0);
  return (r) => {
    const x = Math.max(0, Math.min(K - 1, Math.log(r / r0) * scale));
    const cdf = cdfs[Math.round(x / 2)];
    const u = random();
    let j = 1;
    while (cdf[j] < u) j++;
    const q = (j - 1 + (u - cdf[j - 1]) / (cdf[j] - cdf[j - 1] || 1)) / Q;
    const k = Math.floor(x);
    const P = psi[k] + (psi[Math.min(K - 1, k + 1)] - psi[k]) * (x - k);
    return q * Math.sqrt(2 * P);
  };
};

/*
Disk orbits matched to the grid's real pull. The disk's speeds above
balance a modeled pull that counts the disk as a round ball of its mass and
the grid's smoothing as Plummer softening. But a flat disk pulls harder in
its own plane: on the 256³ grid, 3–4% harder from 0.6 to 4 units. Started 2%
too slow, a lone disk's stars all fell in a little, together, and swung back
out in step, in rings. So once the particles are on the GPU, the pull on
each is measured (sim.pullNow) and averaged around each disk by radius, and
each disk particle's speed around the middle is scaled by
√(measured pull / modeled pull) at its radius. Scaling bulge and halo
speeds the same way made no difference. `acc` and `vel` are all the
particles' (vec4s), `colors` their packed kinds; changes `vel` in place.
*/
export const balance = (gals, layouts, starts, pos, vel, acc, colors) => {
  gals.forEach((g, gi) => {
    const L = layouts[gi];
    if (!g.diskM || !L.disk) return;
    const n = g.normal;
    // the disk's stars that have been born, and its clouds
    const disk = [];
    const first = starts[gi] + L.bulge;
    for (let i = first; i < first + L.disk; i++) {
      const kind = colors[i] >>> 24;
      if (kind !== KIND.unbornYoung) disk.push(i);
    }
    const firstCloud = first + L.disk + L.dark;
    for (let i = firstCloud; i < firstCloud + L.clouds; i++) disk.push(i);
    // a particle's radius in the disk's plane, height, and directions out
    // from the middle and around it
    const frame = (i) => {
      const d = [0, 1, 2].map((k) => pos[i * 4 + k] - g.pos[k]);
      const z = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
      const p = d.map((v, k) => v - z * n[k]);
      const R = Math.hypot(...p);
      const out = p.map((v) => v / R);
      return {R, z, out, around: cross(n, out)};
    };
    // the measured pull toward the middle near the plane, by radius
    const BINS = 48;
    const width = (8 * g.size) / BINS;
    const sum = new Float64Array(BINS);
    const count = new Float64Array(BINS);
    const radius = new Float64Array(BINS);
    for (const i of disk) {
      const {R, z, out} = frame(i);
      const b = Math.floor(R / width);
      if (b >= BINS || Math.abs(z) > 0.2 * g.size) continue;
      for (let d = 0; d < 3; d++) sum[b] -= acc[i * 4 + d] * out[d];
      radius[b] += R;
      count[b]++;
    }
    const scale = Array.from(sum, (v, b) => {
      if (count[b] < 100) return NaN;
      const R = radius[b] / count[b];
      return Math.sqrt(Math.max(0, v / count[b]) * R) / circularSpeed(g, R);
    });
    // bins without enough particles take their nearest good one's
    let near = scale.find((v) => !Number.isNaN(v)) ?? 1;
    for (let b = 0; b < BINS; b++) {
      if (Number.isNaN(scale[b])) scale[b] = near;
      else near = scale[b];
    }
    for (const i of disk) {
      const {R, around} = frame(i);
      const x = Math.min(BINS - 1, Math.max(0, R / width - 0.5));
      const b = Math.floor(x);
      const k =
        scale[b] + (scale[Math.min(BINS - 1, b + 1)] - scale[b]) * (x - b);
      let vt = 0;
      for (let d = 0; d < 3; d++) vt += (vel[i * 4 + d] - g.vel[d]) * around[d];
      for (let d = 0; d < 3; d++) vel[i * 4 + d] += (k - 1) * vt * around[d];
    }
  });
};

/*
A disk's spin axis from Toomre & Toomre's (1972) angles, for an orbit that
turns counterclockwise around +z. `toCompanion` points from this galaxy to
the companion at pericenter. inc is the angle between the disk's spin and the
orbit's: 0 spins with the orbit (prograde), 180 against it (retrograde).
omega is the argument of pericenter: the angle, in the orbit plane and in the
direction the companion moves, from the ascending node (where the companion
rises through the disk plane, toward the side the disk's spin points to) to
pericenter.
*/
export const orient = (inc, omega, toCompanion) => {
  const z = [0, 0, 1];
  const w = (-omega * Math.PI) / 180;
  const ahead = cross(z, toCompanion);
  // the ascending node, omega before pericenter
  const node = add(
    toCompanion.map((x) => x * Math.cos(w)),
    ahead.map((x) => x * Math.sin(w)),
  );
  // tip the spin from +z about the node, toward the companion's motion there,
  // so that the companion rises through the disk at the node
  const i = (inc * Math.PI) / 180;
  return add(
    z.map((x) => x * Math.cos(i)),
    cross(z, node).map((x) => x * Math.sin(i)),
  );
};

/*
Two galaxies falling together from far apart on a parabolic orbit (just
barely unbound, as most real encounters are), which would pass `peri` apart
if they were points. Returns both in the center of mass frame, orbiting
counterclockwise around +z, with each disk turned by its (inc, omega).
*/
export const encounter = (a, b, peri, startDist, angles) => {
  const M = a.mass + b.mass;
  const L = Math.sqrt(2 * M * peri);
  const vt = L / startDist;
  const vr = -Math.sqrt(Math.max(0, (2 * M) / startDist - vt * vt));
  // on a parabola r = 2 peri / (1 + cos f), with f the angle from
  // pericenter; start before it, so that pericenter lands along +x
  const ang = -Math.acos(Math.max(-1, (2 * peri) / startDist - 1));
  const dir = [Math.cos(ang), Math.sin(ang), 0];
  const perp = [-dir[1], dir[0], 0];
  const r = dir.map((v) => v * startDist);
  const v = add(
    dir.map((x) => x * vr),
    perp.map((x) => x * vt),
  );
  a.pos = r.map((x) => (-x * b.mass) / M);
  a.vel = v.map((x) => (-x * b.mass) / M);
  b.pos = r.map((x) => (x * a.mass) / M);
  b.vel = v.map((x) => (x * a.mass) / M);
  // at pericenter the companion is along +x from a, -x from b
  if (angles) {
    a.normal = orient(angles.incA, angles.omegaA, [1, 0, 0]);
    b.normal = orient(angles.incB, angles.omegaB, [-1, 0, 0]);
  }
};

// ---------- particles ----------

/*
Young stars are born in clusters, all at once, and age from then on: hot blue
stars burn out within about 100 million years, so a cluster fades and yellows
as the disk's differential rotation shears it into a feather. The pink glow
of the hydrogen they light, drawn by render.js around the spent cloud, lasts
only while the hottest stars live, so each cloud keeps its cluster's total
brightness (packed like a young star's, ×4096 → ×256 here to fit 24 bits).

Each cluster forms from a gas cloud: an invisible particle that carries a
share of the disk's gas and collides with the gas around it (sim.js). How
soon a cloud turns into stars depends on how dense the gas around it is, so
the rate is set by what happens to the gas: it runs down as gas is used up
and bursts where gas is squeezed together. The clusters that formed before
the start are made here, already sheared by the disk's rotation; their mass
is counted in the old stars. A cloud that turns into stars during the run
stays on, unseen, carrying its cluster's mass.
*/
export const BIRTH = {
  // the oldest clusters already shining at the start
  first: -300 / MYR_PER_TIME,
  // the share of clouds that had formed their clusters by then
  done: 0.15,
};

/*
Stars form in cold molecular gas, and hydrogen only turns molecular where
enough of it is piled up to shield itself: in nearby spirals, atomic gas tops
out at about 9 suns per square parsec, and denser gas is molecular (Bigiel et
al. 2008). Here half is molecular at that column (in this simulation's units),
and the ratio goes about as the pressure in the gas's midplane (Blitz &
Rosolowsky 2006), so as the column squared. Without this, clusters lit up
alone far outside the disks.
*/
export const MOLECULAR_COLUMN = (9 * 3000 ** 2) / 2e11;
const molecular = (column) => {
  const x = (column / MOLECULAR_COLUMN) ** 2;
  return x / (1 + x);
};

// gas reaches a little farther out than a disk's stars: its scale length,
// in the stars'
const GAS_LENGTH = 1.2;

/*
The spiral arms a disk starts with: two, trailing, at this pitch (radians).
With a strength of 0.45, stars and gas are 1.8 times as dense as average along
the arms and 0.7 times between them, as in strong real ones. Real disks have
always been stirred by something; a perfectly even one takes longer than the
galaxies take to meet to grow any arms, so encounters opened on two smooth
ovals. This only moves stars and gas along their orbits at the start. Gravity
does the rest: the arms grow, wind up and fade within about 400 Myr.
*/
const ARMS = {strength: 0.45, pitch: 0.35};

// the share of a disk's mass that is gas
export const GAS = 0.2;

// the share of a spiral's stars in its disk
const DISK_STARS = 0.85;

// the share of disk stars that are young or yet to be born: most of them
// are waiting at any moment, so it's more than the share shining
const YOUNG = 0.5;

// the mass each kind of old star stands for, per star of its galaxy, for
// render.js to weigh their light: a spiral's bulge stars, an elliptical's,
// and old disk stars
export const TRACER_MASS = {
  bulge: TYPES.spiral.bulge[0] / (1 - DISK_STARS),
  elliptical: TYPES.elliptical.bulge[0],
  disk: (TYPES.spiral.disk * (1 - GAS)) / (DISK_STARS * (1 - YOUNG)),
};

// what each particle is, in the top byte of its color
export const KIND = {
  old: 255,
  young: 1,
  // waiting to be born: young once born
  unbornYoung: 3,
  // dark matter, gas clouds and spent clouds (a cluster's mass) aren't drawn
  dark: 5,
  cloud: 6,
  spent: 7,
};

/*
How a galaxy with `stars` visible stars is laid out, in this order: bulge
stars (a block, so sim.js can find the galaxy's middle from a few of them),
disk stars, dark matter (as many particles as stars: with a quarter as
many, each 12 times a disk star's mass, their graininess heated the disk 70%
thicker in a billion years), then one gas cloud for every 20 stars.
*/
export const layout = (g, stars) => {
  const disk = g.diskM ? Math.round(stars * DISK_STARS) : 0;
  const bulge = stars - disk;
  const dark = Math.max(1, stars);
  const clouds = disk ? Math.max(1, Math.floor(stars / 20)) : 0;
  return {bulge, disk, dark, clouds, total: bulge + disk + dark + clouds};
};

/*
Old populations store a legacy palette index, initial age in 50 Myr
increments and log metallicity. Zero marks a spiral bulge, 34 a spheroid.
Scatter uses a separate hash so changing stellar ages never changes orbits.
`age` is in Gyr, give or take 1, or [youngest, oldest] for stars formed
steadily between those ages; either way the older are a little poorer in
metals.
*/
function oldPopulation(index, palette, age, dex) {
  const scatter = (Math.imul(index, 0x9e3779b1) >>> 0) / 2 ** 32 - 0.5;
  const gyr = Array.isArray(age)
    ? age[0] + (scatter + 0.5) * (age[1] - age[0])
    : age + 2 * scatter;
  return (
    ((KIND.old << 24) |
      (metalByte(dex - 0.16 * scatter) << 16) |
      (Math.min(255, Math.max(1, Math.round(20 * gyr))) << 8) |
      palette) >>>
    0
  );
}

const gauss = () =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

// most stars dim, a few bright: makes the disk sparkle
const brightness = () => 0.5 - 0.5 * Math.log(1 - random());

// The cloud and its stars share the same metallicity even after birth.
const packYoung = (kind, lum, metal) =>
  ((kind << 24) | (metal << 16) | Math.min(65535, Math.round(lum * 4096))) >>>
  0;

// a point of a Plummer sphere, out to rmax
const plummerRadius = (a, rmax) => {
  let r;
  do r = a / Math.sqrt((1 - random()) ** (-2 / 3) - 1);
  while (r > rmax);
  return r;
};

const direction = () => normalize([gauss(), gauss(), gauss()]);

/*
All of galaxy g's particles, laid out as in `layout`, for a galaxy whose
first particle is number `start` of all of them:
- pos: xyz, and brightness (old stars), birth time (young stars) or 0
- vel: xyz, and for a star not born yet the number of its cloud
- colors: packed color, kind in the top byte (young stars: brightness below)
- mass: each particle's mass (0 for young stars: their cloud has it)
A star not born yet keeps its offset from its cloud in pos.xyz and its
velocity relative to the cloud in vel.xyz.
*/
export const makeParticles = (g, stars, start = 0) => {
  const L = layout(g, stars);
  const pos = new Float32Array(L.total * 4);
  const vel = new Float32Array(L.total * 4);
  const colors = new Uint32Array(L.total);
  const mass = new Float32Array(L.total);
  const n = g.normal;
  const e1 = normalize(cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const e2 = cross(n, e1);
  const s = g.size;
  // disk coordinates to the galaxy's place in the world
  const world = (x, y, z, k) => x * e1[k] + y * e2[k] + z * n[k];
  let i = 0;
  const put = (px, py, pz, vx, vy, vz, w, color, m, vw = 0) => {
    const j = i * 4;
    pos[j] = px + g.pos[0];
    pos[j + 1] = py + g.pos[1];
    pos[j + 2] = pz + g.pos[2];
    pos[j + 3] = w;
    vel[j] = vx + g.vel[0];
    vel[j + 1] = vy + g.vel[1];
    vel[j + 2] = vz + g.vel[2];
    vel[j + 3] = vw;
    colors[i] = color;
    mass[i] = m;
    i++;
  };

  // round components: random directions, speeds from the exact distribution
  const sphere = (count, m, a, rmax, color, visible) => {
    const speed = eddington(g, a);
    for (let k = 0; k < count; k++) {
      const r = plummerRadius(a, rmax);
      const [dx, dy, dz] = direction();
      const v = speed(r);
      const [ux, uy, uz] = direction();
      put(
        dx * r,
        dy * r,
        dz * r,
        v * ux,
        v * uy,
        v * uz,
        visible ? brightness() : 0,
        visible
          ? oldPopulation(start + i, color, 10, 0.15 - (0.18 * r) / a)
          : color,
        m / count,
      );
    }
  };
  sphere(L.bulge, g.bulgeM, g.bulgeA, 12 * g.bulgeA, L.disk ? 0 : 34, true);

  /*
  The disk: exponential, scale length s, sech² thickness. Old stars have the
  random motions that keep a massive disk from clumping (Toomre's Q = 1.5),
  orbit a little slower than circular to make up for it (asymmetric drift),
  and are as thick as their vertical motions hold up. Young stars and clouds
  are colder and thinner.
  */
  const z0 = 0.1 * s;
  const surface = (R) => (g.diskM / (2 * Math.PI * s * s)) * Math.exp(-R / s);
  const diskOrbit = (R, z, cold) => {
    const vc = circularSpeed(g, Math.max(1e-3, Math.hypot(R, z)));
    if (cold) return {vphi: vc, sR: 0.02 * vc, sz: 0.012 * vc};
    // the epicycle frequency from the rotation curve itself, κ² = R dΩ²/dR
    // + 4Ω²: inside a scale length the curve still rises and κ nears 2Ω,
    // where a flat curve's √2 Ω made the inner disk 40% hotter than Q = 1.5
    const omega2 = (r) => enclosedMass(g, Math.max(1e-3, r)) / r ** 3;
    const h = 0.01 * s;
    const Rk = Math.max(R, 2 * h);
    const kappa2 =
      (Rk * (omega2(Rk + h) - omega2(Rk - h))) / (2 * h) + 4 * omega2(Rk);
    const kappa = Math.sqrt(Math.max(kappa2, 1e-12));
    const sR = Math.min(0.4 * vc, (1.5 * 3.36 * surface(R)) / kappa);
    const sz = Math.sqrt(Math.PI * surface(R) * z0);
    // σφ / σR from the epicycle, and asymmetric drift with Σ σR² falling as
    // e^(-2R/s)
    const ratio = Math.min(1, kappa2 / (4 * omega2(Rk)));
    const vphi = Math.sqrt(
      Math.max(0, vc * vc - sR * sR * (1 - ratio + (2 * R) / s)),
    );
    return {vphi, sR, sP: sR * Math.sqrt(ratio), sz};
  };
  // Bunches an even disk into arms: where something at this radius and angle
  // moves to around the disk, and how dense that makes it there. No arms at
  // the very middle, and turned differently in every galaxy.
  const armPhase = random() * 2 * Math.PI;
  const intoArms = (R, phi) => {
    const wave = 2 * (phi + Math.log(R / s) / Math.tan(ARMS.pitch)) + armPhase;
    const strength = ARMS.strength * Math.min(1, R / (0.8 * s));
    return {
      turned: phi + 0.5 * strength * Math.sin(wave),
      density: 1 / (1 + strength * Math.cos(wave)),
    };
  };
  const diskStar = (x0, y0, z, cold) => {
    const R = Math.hypot(x0, y0);
    const {turned} = intoArms(R, Math.atan2(y0, x0));
    const x = R * Math.cos(turned);
    const y = R * Math.sin(turned);
    const {vphi, sR, sP = sR / Math.SQRT2, sz} = diskOrbit(R, z, cold);
    const uR = sR * gauss();
    const up = vphi + sP * gauss();
    const uz = sz * gauss();
    const ux = (uR * x - up * y) / R;
    const uy = (uR * y + up * x) / R;
    return [
      world(x, y, z, 0),
      world(x, y, z, 1),
      world(x, y, z, 2),
      world(ux, uy, uz, 0),
      world(ux, uy, uz, 1),
      world(ux, uy, uz, 2),
    ];
  };
  const omega = (R) => circularSpeed(g, R) / R;

  // how readily gas forms stars at each place, as sim.js has it: per
  // free-fall time (so as the root of the density), where it's molecular
  const gasLength = GAS_LENGTH * s;
  const starForming = ({R, phi}) => {
    const column =
      ((GAS * g.diskM) / (2 * Math.PI * gasLength ** 2)) *
      Math.exp(-R / gasLength) *
      intoArms(R, phi).density;
    return Math.sqrt(column) * molecular(column);
  };
  const spots = Array.from({length: L.clouds}, () => ({
    R: -gasLength * Math.log((1 - random()) * (1 - random())),
    phi: random() * 2 * Math.PI,
  }));
  const meanForming =
    spots.reduce((sum, spot) => sum + starForming(spot), 0) / L.clouds;
  const clouds = spots.map((spot) => {
    const {R, phi} = spot;
    const z = 0.03 * s * Math.atanh(2 * random() - 1 || 0);
    return {
      R,
      x: R * Math.cos(phi),
      y: R * Math.sin(phi),
      z,
      // when it formed its cluster, if before the start
      birth:
        random() < (BIRTH.done * starForming(spot)) / meanForming
          ? BIRTH.first * random()
          : null,
      metal: metalByte(0.16 - (0.14 * R) / s),
      glow: 0,
    };
  });
  const firstCloud = start + L.bulge + L.disk + L.dark;

  // Up to three associations per complex. Keep the original random draw
  // order so adding internal structure doesn't reshuffle massive particles.
  const groups = new Array(3 * L.clouds);
  const oldStars = Math.round(L.disk * (1 - YOUNG));
  const gasClouds = clouds.filter((c) => c.birth === null).length;
  const gasMass = gasClouds ? GAS : 0;
  const diskStarMass = (g.diskM * (1 - gasMass)) / Math.max(1, oldStars);
  const cloudMass = (g.diskM * gasMass) / Math.max(1, gasClouds);
  let oldMade = 0;
  for (let k = 0; k < L.disk; k++) {
    // old stars first in each run, but mixed through the disk
    const old =
      oldMade < oldStars &&
      (random() < 1 - YOUNG || L.disk - k <= oldStars - oldMade);
    if (old) {
      oldMade++;
      let R;
      do R = -s * Math.log((1 - random()) * (1 - random()));
      while (R > 6 * s);
      const phi = random() * 2 * Math.PI;
      const z = z0 * Math.atanh(2 * random() - 1 || 0);
      const p = diskStar(R * Math.cos(phi), R * Math.sin(phi), z, false);
      /*
      Formed steadily, from when the disk started there (it grew inside
      out: 10 Gyr ago in the middle, 7 at three scale lengths) until 300
      Myr ago, where the clusters take over. A disk's light between its
      clusters then has the white of A stars a few hundred Myr old in it;
      made as one burst 2.3–8 Gyr ago, it was orange (red:green:blue 1.25 :
      1 : 0.74 against 1.19 : 1 : 0.83), so disks looked beige with blue dots
      though young light is half their total, as in real spirals.
      */
      const r = R / s;
      const color = oldPopulation(
        start + i,
        1 + Math.round(32 * Math.min(1, r / 3)),
        [0.3, 6 + 4 * Math.exp(-r / 2)],
        0.05 - 0.14 * r,
      );
      put(...p, brightness(), color, diskStarMass);
      continue;
    }
    // a young star, in one of the clusters
    const pick = random() * clouds.length;
    const ci = Math.floor(pick);
    const c = clouds[ci];
    const branch = pick - ci;
    const slot = 3 * ci + (branch < 0.52 ? 0 : branch < 0.83 ? 1 : 2);
    const dx = gauss(),
      dy = gauss(),
      dz = Math.atanh(2 * random() - 1 || 0);
    // A group's first member sets its location within the molecular cloud.
    // Later members scatter over tens of pc around that site.
    const group = (groups[slot] ??= {
      x: c.x + 0.044 * s * dx,
      y: c.y + 0.044 * s * dy,
      z: c.z + 0.021 * s * dz,
      peak: 0,
      light: 0,
    });
    const spread = group.light ? 0.011 * s : 0;
    const x = group.x + spread * dx;
    const y = group.y + spread * dy;
    const z = group.z + 0.55 * spread * dz;
    const lum = brightness();
    // the cloud's glow, once its stars light it, goes as their light
    c.glow += lum;
    group.light += lum;
    if (lum > group.peak) {
      group.peak = lum;
      group.star = start + i;
    }
    if (c.birth === null) {
      // not born yet: where it will be around its cloud, and how it moves
      // relative to it
      const vc = circularSpeed(g, Math.hypot(c.R, c.z));
      const sigma = 0.02 * vc;
      // Shared drift plus internal dispersion. The tracers disperse
      // under the ordinary integrator once the parent forms stars.
      const kick = [gauss(), gauss(), 0.6 * gauss()];
      const drift = (group.drift ??= kick);
      const [ux, uy, uz] = kick.map(
        (u, d) => sigma * (0.8 * drift[d] + 0.45 * u),
      );
      const j = i * 4;
      for (let d = 0; d < 3; d++) {
        pos[j + d] = world(x - c.x, y - c.y, z - c.z, d);
        vel[j + d] = world(ux, uy, uz, d);
      }
      vel[j + 3] = firstCloud + ci;
      colors[i] = packYoung(KIND.unbornYoung, lum, c.metal);
      mass[i] = 0;
      i++;
      continue;
    }
    // already shining: sheared by the disk's rotation since its birth
    const R = Math.hypot(x, y);
    const phi = Math.atan2(y, x) + (omega(R) - omega(c.R)) * -c.birth;
    const p = diskStar(R * Math.cos(phi), R * Math.sin(phi), z, true);
    put(...p, c.birth, packYoung(KIND.young, lum, c.metal), 0);
  }

  sphere(L.dark, g.haloM, g.haloA, haloCut(g), (KIND.dark << 24) >>> 0, false);

  for (const c of clouds) {
    const gas = c.birth === null;
    put(
      ...diskStar(c.x, c.y, c.z, true),
      gas ? 0 : c.birth,
      // the light of its cluster's stars in the low bits, for render.js's
      // glow of the hydrogen they light
      (((gas ? KIND.cloud : KIND.spent) << 24) |
        (c.metal << 16) |
        Math.min(0xffff, Math.round(c.glow * 256))) >>>
        0,
      gas ? cloudMass : 0,
    );
  }

  // Random speeds don't quite cancel: a million halo particles left the
  // galaxy drifting 0.08 units per Gyr. So its momentum is made exactly
  // g.vel's, and its middle of mass exactly g.pos. (Stars not born yet are
  // placed relative to their clouds, so they're left alone.)
  const drift = [0, 0, 0, 0, 0, 0];
  let total = 0;
  for (let k = 0; k < L.total; k++) {
    if (!mass[k]) continue;
    for (let d = 0; d < 3; d++) {
      drift[d] += mass[k] * (pos[k * 4 + d] - g.pos[d]);
      drift[d + 3] += mass[k] * (vel[k * 4 + d] - g.vel[d]);
    }
    total += mass[k];
  }
  for (let k = 0; k < L.total; k++) {
    const kind = colors[k] >>> 24;
    if (kind === KIND.unbornYoung) continue;
    for (let d = 0; d < 3; d++) {
      pos[k * 4 + d] -= drift[d] / total;
      vel[k * 4 + d] -= drift[d + 3] / total;
    }
  }
  // Each pair tracks a live stellar position and the group's total
  // ionizing-light weight. Unoccupied branches produce no glow.
  const associations = new Uint32Array(2 * groups.filter(Boolean).length);
  let at = 0;
  for (const group of groups) {
    if (!group) continue;
    associations[at++] = group.star;
    associations[at++] = Math.round(group.light * 4096);
  }
  return {pos, vel, colors, mass, associations};
};
