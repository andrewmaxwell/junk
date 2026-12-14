/*
Each galaxy is a dark matter halo and a bulge, both Plummer spheres, and for
a spiral a disk, all made of particles that pull on each other (sim.js works
out their gravity on a grid). Nothing about how galaxies slow down, merge or
lose their halos is put in by hand: dynamical friction, tidal stripping,
tails, bars and spiral arms all come out of gravity.

Units: G = 1, length = 3 kpc, mass = 2e11 suns. Then the unit of time is
about 5.5 million years and of speed about 550 km/s.
*/

export const MYR_PER_TIME = 5.48;

// mass fractions and Plummer radii (in units of the galaxy's size)
const TYPES = {
  // light bulge, massive extended halo: a flat rotation curve
  spiral: {bulge: [0.15, 0.25], halo: [0.75, 2.5], disk: 0.1},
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
const plummerDensity = (m, a, r) =>
  ((3 * m) / (4 * Math.PI * a ** 3)) * (1 + (r * r) / (a * a)) ** -2.5;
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
// as far as its softened pull goes (pull = this / r²)
export const enclosedMass = (g, r) => {
  const e2 = (g.softening ?? SOFTENING) ** 2;
  const soft = (a) => Math.sqrt(a * a + e2);
  const haloAll = g.haloM / plummerMass(1, g.haloA, haloCut(g));
  return (
    plummerMass(haloAll, soft(g.haloA), Math.min(r, haloCut(g))) +
    plummerMass(g.bulgeM, soft(g.bulgeA), r) +
    (g.diskM * (1 - (1 + r / g.size) * Math.exp(-r / g.size)) * r ** 3) /
      (r * r + e2) ** 1.5
  );
};

export const circularSpeed = (g, r) => Math.sqrt(enclosedMass(g, r) / r);

/*
A round component's velocity dispersion squared at each radius, from the
Jeans equation for isotropic orbits in the galaxy's whole mass:
σ²(r) = 1/ρ ∫_r^∞ ρ M(r') / r'² dr'. Worked out once on a log grid.
*/
const jeans = (g, m, a, rmax) => {
  const K = 300;
  const r0 = 1e-3 * a;
  const at = (k) => r0 * (rmax / r0) ** (k / (K - 1));
  const table = new Float64Array(K);
  const f = (r) => (plummerDensity(m, a, r) * enclosedMass(g, r)) / (r * r);
  let integral = 0;
  for (let k = K - 1; k > 0; k--) {
    integral += 0.5 * (f(at(k)) + f(at(k - 1))) * (at(k) - at(k - 1));
    table[k - 1] = integral / plummerDensity(m, a, at(k - 1));
  }
  const scale = (K - 1) / Math.log(rmax / r0);
  return (r) =>
    table[Math.min(K - 1, Math.max(0, Math.round(Math.log(r / r0) * scale)))];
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
of the hydrogen they light lasts only while the hottest stars live.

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

// the share of a disk's mass that is gas
export const GAS = 0.2;

// the share of disk stars that are young or yet to be born: most of them
// are waiting at any moment, so it's more than the share shining
const YOUNG = 0.5;

// what each particle is, in the top byte of its color
export const KIND = {
  old: 255,
  young: 1,
  nebula: 2,
  // waiting to be born: young or nebula once born
  unbornYoung: 3,
  unbornNebula: 4,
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
  const disk = g.diskM ? Math.round(stars * 0.85) : 0;
  const bulge = stars - disk;
  const dark = Math.max(1, stars);
  const clouds = disk ? Math.max(1, Math.floor(stars / 20)) : 0;
  return {bulge, disk, dark, clouds, total: bulge + disk + dark + clouds};
};

const COLORS = {
  // old stars: a warm white, yellower in the middle
  bulge: [1.0, 0.68, 0.36],
  disk: [1.0, 0.86, 0.68],
};

const gauss = () =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

// most stars dim, a few bright: makes the disk sparkle
const brightness = () => 0.5 - 0.5 * Math.log(1 - random());

const pack = ([r, g, b], kind = KIND.old) =>
  (Math.round(r * 255) |
    (Math.round(g * 255) << 8) |
    (Math.round(b * 255) << 16) |
    (kind << 24)) >>>
  0;

// a young star's color is worked out from its age as it's drawn; its own
// brightness goes in the low 16 bits instead
const packYoung = (kind, lum) =>
  ((kind << 24) | Math.min(65535, Math.round(lum * 4096))) >>> 0;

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

  // round components: random directions, isotropic Gaussian velocities
  const sphere = (count, m, a, rmax, color, visible) => {
    const sigma2 = jeans(g, m, a, rmax);
    for (let k = 0; k < count; k++) {
      const r = plummerRadius(a, rmax);
      const [dx, dy, dz] = direction();
      const sd = Math.sqrt(sigma2(r));
      put(
        dx * r,
        dy * r,
        dz * r,
        sd * gauss(),
        sd * gauss(),
        sd * gauss(),
        visible ? brightness() : 0,
        color,
        m / count,
      );
    }
  };
  sphere(L.bulge, g.bulgeM, g.bulgeA, 12 * g.bulgeA, pack(COLORS.bulge), true);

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
    // epicycle frequency for a flat rotation curve
    const kappa = (Math.SQRT2 * vc) / R;
    const sR = Math.min(0.4 * vc, (1.5 * 3.36 * surface(R)) / kappa);
    const sz = Math.sqrt(Math.PI * surface(R) * z0);
    const vphi = Math.sqrt(
      Math.max(0, vc * vc - sR * sR * (0.5 + (2 * R) / s)),
    );
    return {vphi, sR, sz};
  };
  const diskStar = (x, y, z, cold) => {
    const R = Math.hypot(x, y);
    const {vphi, sR, sz} = diskOrbit(R, z, cold);
    const uR = sR * gauss();
    const up = vphi + (sR / Math.SQRT2) * gauss();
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

  const clouds = Array.from({length: L.clouds}, () => {
    const R = -1.2 * s * Math.log((1 - random()) * (1 - random()));
    const phi = random() * 2 * Math.PI;
    const z = 0.03 * s * Math.atanh(2 * random() - 1 || 0);
    return {
      R,
      x: R * Math.cos(phi),
      y: R * Math.sin(phi),
      z,
      // when it formed its cluster, if before the start
      birth: random() < BIRTH.done ? BIRTH.first * random() : null,
    };
  });
  const firstCloud = start + L.bulge + L.disk + L.dark;

  const diskColors = Array.from({length: 33}, (_, j) =>
    pack(COLORS.bulge.map((c, k) => c + ((COLORS.disk[k] - c) * j) / 32)),
  );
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
      // the middle of the disk is older and yellower
      const color = diskColors[Math.round(32 * Math.min(1, R / (3 * s)))];
      put(...p, brightness(), color, diskStarMass);
      continue;
    }
    // a young star, in one of the clusters
    const ci = Math.floor(random() * clouds.length);
    const c = clouds[ci];
    const nebula = random() < 0.2;
    const x = c.x + 0.06 * s * gauss();
    const y = c.y + 0.06 * s * gauss();
    const z = c.z + 0.03 * s * Math.atanh(2 * random() - 1 || 0);
    const lum = brightness();
    if (c.birth === null) {
      // not born yet: where it will be around its cloud, and how it moves
      // relative to it
      const vc = circularSpeed(g, Math.hypot(c.R, c.z));
      const sigma = 0.02 * vc;
      const [ux, uy, uz] = [gauss(), gauss(), 0.6 * gauss()].map(
        (u) => u * sigma,
      );
      const dx = x - c.x;
      const dy = y - c.y;
      const dz = z - c.z;
      const j = i * 4;
      for (let d = 0; d < 3; d++) {
        pos[j + d] = world(dx, dy, dz, d);
        vel[j + d] = world(ux, uy, uz, d);
      }
      vel[j + 3] = firstCloud + ci;
      colors[i] = packYoung(nebula ? KIND.unbornNebula : KIND.unbornYoung, lum);
      mass[i] = 0;
      i++;
      continue;
    }
    // already shining: sheared by the disk's rotation since its birth
    const R = Math.hypot(x, y);
    const phi = Math.atan2(y, x) + (omega(R) - omega(c.R)) * -c.birth;
    const p = diskStar(R * Math.cos(phi), R * Math.sin(phi), z, true);
    put(...p, c.birth, packYoung(nebula ? KIND.nebula : KIND.young, lum), 0);
  }

  sphere(
    L.dark,
    g.haloM,
    g.haloA,
    haloCut(g),
    pack([0, 0, 0], KIND.dark),
    false,
  );

  for (const c of clouds) {
    const gas = c.birth === null;
    put(
      ...diskStar(c.x, c.y, c.z, true),
      gas ? 0 : c.birth,
      pack([0, 0, 0], gas ? KIND.cloud : KIND.spent),
      gas ? cloudMass : 0,
    );
  }
  return {pos, vel, colors, mass};
};
