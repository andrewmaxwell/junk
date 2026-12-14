/*
Each galaxy is a bulge and a dark matter halo, both Plummer spheres: smooth
balls of mass whose pull is M r / (r² + a²)^1.5. Their centers ("cores") pull
on each other and are slowed by dynamical friction: a body moving through a
halo drags a wake of halo behind it that pulls it back, so galaxies that pass
close enough lose orbital energy and eventually merge.

The stars are tracers. They feel every galaxy's pull but pull on nothing, so
millions can be moved at once. This is the restricted approach of Toomre &
Toomre (1972), which first showed that tidal tails and bridges come from
gravity alone.

Units: G = 1, length = 3 kpc, mass = 2e11 suns. Then the unit of time is
about 5.5 million years and of speed about 550 km/s.
*/

export const MYR_PER_TIME = 5.48;
export const MAX_GALAXIES = 8;

const TYPES = {
  // light bulge, massive extended halo: a flat rotation curve
  spiral: {bulge: [0.15, 0.25], halo: [0.85, 2.5], disk: 0.85},
  // a heavier, wider spheroid and no disk
  elliptical: {bulge: [0.35, 0.5], halo: [0.65, 2.5], disk: 0},
};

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

const plummer = (m, a, r2) => m / (r2 + a * a) ** 1.5;

const add = (a, b, s = 1) => a.map((v, i) => v + b[i] * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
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
    disk: t.disk,
    bulgeM: t.bulge[0] * mass,
    bulgeA: t.bulge[1] * size,
    haloM: t.halo[0] * mass,
    haloA: t.halo[1] * size,
    // the disk spins around this
    normal: normalize(normal),
    pos: [...pos],
    vel: [...vel],
    acc: [0, 0, 0],
  };
};

// pull of a galaxy's own mass at distance r from its center, per unit r
const pullPerR = (g, r2) =>
  plummer(g.bulgeM, g.bulgeA, r2) + plummer(g.haloM, g.haloA, r2);

const circularSpeed = (g, r) => Math.sqrt(r * r * pullPerR(g, r * r));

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

// ---------- core motion ----------

// Abramowitz & Stegun 7.1.26, good to 1e-7
const erf = (x) => {
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t *
      Math.exp(-x * x);
  return y;
};

/*
Chandrasekhar's dynamical friction on a body of mass m moving at speed u
through a halo of local density rho whose stars move with dispersion sigma,
divided by u³ (it multiplies the velocity vector), without the Coulomb
logarithm: the `strength` setting stands in for it.
*/
const friction = (m, rho, sigma2, u) => {
  const s = Math.sqrt(2 * sigma2);
  const X = u / s;
  // for slow bodies erf(X) - 2X e^-X² / √π ≈ 4X³ / (3√π), so f/u³ stays finite
  const f =
    X < 1e-3
      ? 4 / (3 * Math.sqrt(Math.PI) * s ** 3)
      : (erf(X) - (2 * X * Math.exp(-X * X)) / Math.sqrt(Math.PI)) / u ** 3;
  return 4 * Math.PI * m * rho * f;
};

// a Plummer halo's density and (isotropic) velocity dispersion squared
const haloDensity = (g, r2) =>
  ((3 * g.haloM) / (4 * Math.PI * g.haloA ** 3)) *
  (1 + r2 / g.haloA ** 2) ** -2.5;
const haloSigma2 = (g, r2) => g.haloM / (6 * Math.sqrt(r2 + g.haloA ** 2));

const accelerations = (gals, strength) => {
  for (const g of gals) g.acc = [0, 0, 0];
  for (let i = 0; i < gals.length; i++) {
    const a = gals[i];
    for (let j = i + 1; j < gals.length; j++) {
      const b = gals[j];
      const d = add(b.pos, a.pos, -1);
      const r2 = dot(d, d);
      // the pull between two Plummer spheres, component by component
      let f = 0;
      for (const [ma, aa] of [
        [a.bulgeM, a.bulgeA],
        [a.haloM, a.haloA],
      ]) {
        for (const [mb, ab] of [
          [b.bulgeM, b.bulgeA],
          [b.haloM, b.haloA],
        ]) {
          f += (ma * mb) / (r2 + aa * aa + ab * ab) ** 1.5;
        }
      }
      // each drags a wake through the other's halo; equal and opposite
      // forces, so momentum is kept and the center of mass stays put
      const v = add(a.vel, b.vel, -1);
      const u = Math.hypot(...v);
      const drag =
        strength *
        (a.mass * friction(a.mass, haloDensity(b, r2), haloSigma2(b, r2), u) +
          b.mass * friction(b.mass, haloDensity(a, r2), haloSigma2(a, r2), u));
      const force = add(
        d.map((x) => x * f),
        v,
        -drag,
      );
      a.acc = add(a.acc, force, 1 / a.mass);
      b.acc = add(b.acc, force, -1 / b.mass);
    }
  }
};

/*
Moves the cores `steps` steps with leapfrog, and returns where they were at
each step boundary (steps + 1 snapshots) for the stars to follow.
*/
export const stepCores = (gals, steps, dt, strength) => {
  const path = new Float32Array((steps + 1) * MAX_GALAXIES * 4);
  const record = (s) =>
    gals.forEach((g, i) => path.set(g.pos, (s * MAX_GALAXIES + i) * 4));
  record(0);
  for (let s = 1; s <= steps; s++) {
    for (const g of gals) {
      g.vel = add(g.vel, g.acc, dt / 2);
      g.pos = add(g.pos, g.vel, dt);
    }
    accelerations(gals, strength);
    for (const g of gals) g.vel = add(g.vel, g.acc, dt / 2);
    record(s);
  }
  return path;
};

export const initCores = (gals, strength) => accelerations(gals, strength);

// bulge mass, bulge a², halo mass, halo a², for the stars' shader
export const galaxyParams = (gals) => {
  const out = new Float32Array(MAX_GALAXIES * 4);
  gals.forEach((g, i) =>
    out.set([g.bulgeM, g.bulgeA ** 2, g.haloM, g.haloA ** 2], i * 4),
  );
  return out;
};

// ---------- stars ----------

/*
Young stars are born in clusters, all at once, and age from then on: hot blue
stars burn out within about 100 million years, so a cluster fades and yellows
as the disk's differential rotation shears it into a feather. The pink glow
of the hydrogen they light lasts only while the hottest stars live.

The disk keeps making clusters at a rate that slowly runs down as its gas is
used up (falling by e every 2 billion years). Each cluster forms where a gas
cloud has got to: the clouds are invisible tracers on cold circular orbits,
moved with the stars (sim.js), and a cluster's stars appear around its cloud
at its birth time. Without real gas (no pressure, no collisions), the clouds
go wherever gravity takes them, tails included, and an encounter doesn't
change the rate.
*/
export const BIRTH = {
  // the oldest clusters already shining at the start, and the last to form
  first: -300 / MYR_PER_TIME,
  last: 4000 / MYR_PER_TIME,
  decay: 2000 / MYR_PER_TIME,
};

// the share of disk stars that are young or yet to be born: most of them
// are waiting at any moment, so it's more than the share shining
const YOUNG = 0.5;

// what each star is, in the top byte of its color
export const KIND = {
  old: 255,
  young: 1,
  nebula: 2,
  // waiting to be born: young or nebula once born
  unbornYoung: 3,
  unbornNebula: 4,
};

// one gas cloud, and so one cluster, for every 20 stars of a galaxy
export const clusterCount = (count) => Math.max(1, Math.floor(count / 20));

const COLORS = {
  // old stars: a warm white, yellower in the middle
  bulge: [1.0, 0.68, 0.36],
  disk: [1.0, 0.86, 0.68],
};

const gauss = () =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

// most stars dim, a few bright: makes the disk sparkle
const brightness = () => 0.5 - 0.5 * Math.log(1 - random());

const pack = ([r, g, b]) =>
  (Math.round(r * 255) |
    (Math.round(g * 255) << 8) |
    (Math.round(b * 255) << 16) |
    (255 << 24)) >>>
  0;

// a young star's color is worked out from its age as it's drawn; its own
// brightness goes in the low 16 bits instead
const packYoung = (kind, lum) =>
  ((kind << 24) | Math.min(65535, Math.round(lum * 4096))) >>> 0;

// a birth time between BIRTH.first and BIRTH.last, at a rate falling by e
// every BIRTH.decay
const birthTime = () => {
  const {first, last, decay} = BIRTH;
  const a = Math.exp(-first / decay);
  const b = Math.exp(-last / decay);
  return -decay * Math.log(a - random() * (a - b));
};

/*
Fills pos (xyz, brightness) and vel (xyz, 0) starting at star `start` with
`count` stars of galaxy g, each on an orbit that stays put in the galaxy's own
gravity: circular orbits, plus a little random motion in the disk.

Young stars keep their birth time in pos.w instead. Those not born yet keep
their offset from their cloud in pos.xyz, their velocity relative to it in
vel.xyz, and their cloud's index (counting from `firstCloud`) in vel.w.

Returns the gas clouds, clusterCount(count) of them, as {pos, vel}.
*/
export const makeStars = (
  g,
  count,
  pos,
  vel,
  colors,
  start,
  firstCloud = 0,
) => {
  const n = g.normal;
  const e1 = normalize(cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const e2 = cross(n, e1);
  const s = g.size;
  const [gx, gy, gz] = g.pos;
  const [vx0, vy0, vz0] = g.vel;
  // disk coordinates to the galaxy's place in the world
  const world = (x, y, z, k) => x * e1[k] + y * e2[k] + z * n[k];
  const omega = (R) => circularSpeed(g, R) / R;

  const clouds = Array.from({length: clusterCount(count)}, () => {
    const R = -1.2 * s * Math.log((1 - random()) * (1 - random()));
    const phi = random() * 2 * Math.PI;
    const z = 0.03 * s * Math.atanh(2 * random() - 1 || 0);
    return {
      R,
      x: R * Math.cos(phi),
      y: R * Math.sin(phi),
      z,
      birth: birthTime(),
    };
  });
  const cloudPos = new Float32Array(clouds.length * 4);
  const cloudVel = new Float32Array(clouds.length * 4);
  clouds.forEach(({R, x, y, z}, c) => {
    const vc = circularSpeed(g, Math.sqrt(R * R + z * z));
    const sigma = 0.02 * vc;
    const ux = (-y / R) * vc + sigma * gauss();
    const uy = (x / R) * vc + sigma * gauss();
    const uz = 0.6 * sigma * gauss();
    for (let k = 0; k < 3; k++) {
      cloudPos[c * 4 + k] = world(x, y, z, k) + g.pos[k];
      cloudVel[c * 4 + k] = world(ux, uy, uz, k) + g.vel[k];
    }
  });

  // packed colors, worked out once
  const bulgeColor = pack(COLORS.bulge);
  const diskColors = Array.from({length: 33}, (_, j) =>
    pack(COLORS.bulge.map((c, k) => c + ((COLORS.disk[k] - c) * j) / 32)),
  );

  // written with plain numbers rather than little arrays, which halved the
  // time (a million stars: 580 ms to 270 ms in Node)
  for (let k = 0; k < count; k++) {
    const i = (start + k) * 4;
    let px, py, pz, vx, vy, vz, color, lum;
    const kind = random();
    if (kind >= g.disk) {
      // spheroid: Plummer distributed, each on a circular orbit in a random plane
      const a = g.type === 'elliptical' ? 0.5 * s : g.bulgeA;
      let r;
      do r = a / Math.sqrt((1 - random()) ** (-2 / 3) - 1);
      while (r > 12 * a);
      // a random direction, and a random direction across it to orbit along
      let dx = gauss();
      let dy = gauss();
      let dz = gauss();
      let l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      dx /= l;
      dy /= l;
      dz /= l;
      const ox = gauss();
      const oy = gauss();
      const oz = gauss();
      let tx = oy * dz - oz * dy;
      let ty = oz * dx - ox * dz;
      let tz = ox * dy - oy * dx;
      l = Math.sqrt(tx * tx + ty * ty + tz * tz);
      const speed = circularSpeed(g, r) / l;
      tx *= speed;
      ty *= speed;
      tz *= speed;
      px = dx * r;
      py = dy * r;
      pz = dz * r;
      vx = tx;
      vy = ty;
      vz = tz;
      color = bulgeColor;
      lum = brightness();
    } else if (kind < g.disk * YOUNG) {
      // a young star, in one of the clusters
      const ci = Math.floor(random() * clouds.length);
      const c = clouds[ci];
      const nebula = random() < 0.2;
      let x = c.x + 0.06 * s * gauss();
      let y = c.y + 0.06 * s * gauss();
      const z = c.z + 0.03 * s * Math.atanh(2 * random() - 1 || 0);
      const R = Math.sqrt(x * x + y * y);
      const vc = circularSpeed(g, Math.sqrt(R * R + z * z));
      const sigma = 0.02 * vc;
      const birth = c.birth;
      if (birth > 0) {
        // not born yet: where it will be around its cloud, and how it moves
        // relative to it
        const dx = x - c.x;
        const dy = y - c.y;
        const ux = sigma * gauss();
        const uy = sigma * gauss();
        const uz = 0.6 * sigma * gauss();
        for (let d = 0; d < 3; d++) {
          pos[i + d] = world(dx, dy, z - c.z, d);
          vel[i + d] = world(ux, uy, uz, d);
        }
        pos[i + 3] = birth;
        vel[i + 3] = firstCloud + ci;
        colors[start + k] = packYoung(
          nebula ? KIND.unbornNebula : KIND.unbornYoung,
          brightness(),
        );
        continue;
      }
      // already shining: sheared by the disk's rotation since its birth
      const phi = Math.atan2(y, x) + (omega(R) - omega(c.R)) * -birth;
      x = R * Math.cos(phi);
      y = R * Math.sin(phi);
      const ux = (-y / R) * vc + sigma * gauss();
      const uy = (x / R) * vc + sigma * gauss();
      const uz = 0.6 * sigma * gauss();
      px = world(x, y, z, 0);
      py = world(x, y, z, 1);
      pz = world(x, y, z, 2);
      vx = world(ux, uy, uz, 0);
      vy = world(ux, uy, uz, 1);
      vz = world(ux, uy, uz, 2);
      color = packYoung(nebula ? KIND.nebula : KIND.young, brightness());
      lum = birth;
    } else {
      // exponential disk with scale length s, cut off at 6 scale lengths
      let R;
      do R = -s * Math.log((1 - random()) * (1 - random()));
      while (R > 6 * s);
      const phi = random() * 2 * Math.PI;
      const x = R * Math.cos(phi);
      const y = R * Math.sin(phi);
      // thickness: sech² profile
      const z = 0.08 * s * Math.atanh(2 * random() - 1 || 0);
      const vc = circularSpeed(g, Math.sqrt(R * R + z * z));
      const sigma = 0.07 * vc;
      const ux = (-y / R) * vc + sigma * gauss();
      const uy = (x / R) * vc + sigma * gauss();
      const uz = 0.6 * sigma * gauss();
      px = world(x, y, z, 0);
      py = world(x, y, z, 1);
      pz = world(x, y, z, 2);
      vx = world(ux, uy, uz, 0);
      vy = world(ux, uy, uz, 1);
      vz = world(ux, uy, uz, 2);
      // the middle of the disk is older and yellower
      color = diskColors[Math.round(32 * Math.min(1, R / (3 * s)))];
      lum = brightness();
    }
    pos[i] = px + gx;
    pos[i + 1] = py + gy;
    pos[i + 2] = pz + gz;
    pos[i + 3] = lum;
    vel[i] = vx + vx0;
    vel[i + 1] = vy + vy0;
    vel[i + 2] = vz + vz0;
    vel[i + 3] = 0;
    colors[start + k] = color;
  }
  return {pos: cloudPos, vel: cloudVel};
};
