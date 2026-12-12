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

const COLORS = {
  // old stars: a warm white, yellower in the middle
  bulge: [1.0, 0.68, 0.36],
  disk: [1.0, 0.86, 0.68],
  // young clusters: hot blue stars and the pink glow of hydrogen they light
  young: [0.4, 0.58, 1.0],
  nebula: [1.0, 0.25, 0.5],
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

/*
Fills pos (xyz, brightness) and vel (xyz, 0) starting at star `start` with
`count` stars of galaxy g, each on an orbit that stays put in the galaxy's own
gravity: circular orbits, plus a little random motion in the disk.
*/
export const makeStars = (g, count, pos, vel, colors, start) => {
  const n = g.normal;
  const e1 = normalize(cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const e2 = cross(n, e1);
  const s = g.size;
  // young stars are born together in clusters, which the disk's differential
  // rotation then shears out into spiral feathers
  const clusters = Array.from({length: Math.max(1, count / 60)}, () => {
    const R = -1.2 * s * Math.log((1 - random()) * (1 - random()));
    const phi = random() * 2 * Math.PI;
    return [R * Math.cos(phi), R * Math.sin(phi)];
  });

  // packed colors, worked out once
  const bulgeColor = pack(COLORS.bulge);
  const youngColor = pack(COLORS.young);
  const nebulaColor = pack(COLORS.nebula);
  const diskColors = Array.from({length: 33}, (_, j) =>
    pack(COLORS.bulge.map((c, k) => c + ((COLORS.disk[k] - c) * j) / 32)),
  );
  const [gx, gy, gz] = g.pos;
  const [vx0, vy0, vz0] = g.vel;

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
    } else {
      const young = kind < g.disk * 0.3;
      let x, y, R;
      if (young) {
        const c = clusters[Math.floor(random() * clusters.length)];
        x = c[0] + 0.06 * s * gauss();
        y = c[1] + 0.06 * s * gauss();
        R = Math.sqrt(x * x + y * y);
      } else {
        // exponential disk with scale length s, cut off at 6 scale lengths
        do R = -s * Math.log((1 - random()) * (1 - random()));
        while (R > 6 * s);
        const phi = random() * 2 * Math.PI;
        x = R * Math.cos(phi);
        y = R * Math.sin(phi);
      }
      // thickness: sech² profile
      const h = (young ? 0.03 : 0.08) * s;
      const z = h * Math.atanh(2 * random() - 1 || 0);
      const vc = circularSpeed(g, Math.sqrt(R * R + z * z));
      const sigma = (young ? 0.02 : 0.07) * vc;
      // in disk coordinates: x along e1, y along e2, z along the normal
      const ux = (-y / R) * vc + sigma * gauss();
      const uy = (x / R) * vc + sigma * gauss();
      const uz = 0.6 * sigma * gauss();
      px = x * e1[0] + y * e2[0] + z * n[0];
      py = x * e1[1] + y * e2[1] + z * n[1];
      pz = x * e1[2] + y * e2[2] + z * n[2];
      vx = ux * e1[0] + uy * e2[0] + uz * n[0];
      vy = ux * e1[1] + uy * e2[1] + uz * n[1];
      vz = ux * e1[2] + uy * e2[2] + uz * n[2];
      if (young) {
        const nebula = random() < 0.2;
        color = nebula ? nebulaColor : youngColor;
        lum = (nebula ? 2 : 2.5) * brightness();
      } else {
        // the middle of the disk is older and yellower
        color = diskColors[Math.round(32 * Math.min(1, R / (3 * s)))];
        lum = brightness();
      }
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
};
