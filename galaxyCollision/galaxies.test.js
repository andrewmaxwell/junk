// node --test galaxyCollision/galaxies.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BIRTH,
  KIND,
  encounter,
  initCores,
  makeGalaxy,
  makeStars,
  orient,
  seed,
  stepCores,
} from './galaxies.js';
import {presets} from './presets.js';

// as in main.js
const DT = 0.08;
const START_DIST = 16;
const FRICTION = 0.15;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const close = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9);
// stars not born yet keep an offset from their cloud instead of a position
const unborn = (color) =>
  color >>> 24 === KIND.unbornYoung || color >>> 24 === KIND.unbornNebula;

test('inc 0 spins with the orbit and 180 against it', () => {
  assert.ok(close(orient(0, 37, [1, 0, 0]), [0, 0, 1]));
  assert.ok(close(orient(180, 37, [1, 0, 0]), [0, 0, -1]));
});

test('the companion rises through the disk at the ascending node, omega before pericenter', () => {
  for (const [inc, omega] of [
    [60, 30],
    [45, -120],
    [120, 75],
  ]) {
    for (const toCompanion of [
      [1, 0, 0],
      [-1, 0, 0],
    ]) {
      const spin = orient(inc, omega, toCompanion);
      // where the companion is, theta degrees along its counterclockwise path
      // from pericenter
      const at = (theta) => {
        const t = (theta * Math.PI) / 180;
        const ahead = [-toCompanion[1], toCompanion[0], 0];
        return toCompanion.map(
          (x, k) => x * Math.cos(t) + ahead[k] * Math.sin(t),
        );
      };
      assert.ok(Math.abs(dot(spin, at(-omega))) < 1e-9, 'on the node');
      assert.ok(dot(spin, at(-omega - 5)) < 0, 'below before it');
      assert.ok(dot(spin, at(-omega + 5)) > 0, 'above after it');
    }
  }
});

// the stars' leapfrog, as in sim.js, in one galaxy's or several's gravity
const pull = (gals, p) => {
  const a = [0, 0, 0];
  for (const g of gals) {
    const d = g.pos.map((x, k) => x - p[k]);
    const r2 = dot(d, d);
    const f =
      g.bulgeM / (r2 + g.bulgeA ** 2) ** 1.5 +
      g.haloM / (r2 + g.haloA ** 2) ** 1.5;
    for (let k = 0; k < 3; k++) a[k] += d[k] * f;
  }
  return a;
};

test('an isolated disk keeps its stars’ energies at this time step', () => {
  seed(1);
  const g = makeGalaxy({mass: 1});
  const n = 1000;
  const pos = new Float32Array(n * 4);
  const vel = new Float32Array(n * 4);
  const colors = new Uint32Array(n);
  makeStars(g, n, pos, vel, colors, 0);
  const energy = (p, v) =>
    -g.bulgeM / Math.sqrt(dot(p, p) + g.bulgeA ** 2) -
    g.haloM / Math.sqrt(dot(p, p) + g.haloA ** 2) +
    dot(v, v) / 2;
  const errors = [];
  for (let i = 0; i < n; i++) {
    if (unborn(colors[i])) continue;
    let p = [...pos.slice(i * 4, i * 4 + 3)];
    let v = [...vel.slice(i * 4, i * 4 + 3)];
    const e0 = energy(p, v);
    let worst = 0;
    let a = pull([g], p);
    // 500 time units: 2.7 billion years
    for (let s = 0; s < 500 / DT; s++) {
      v = v.map((x, k) => x + (a[k] * DT) / 2);
      p = p.map((x, k) => x + v[k] * DT);
      a = pull([g], p);
      v = v.map((x, k) => x + (a[k] * DT) / 2);
      if (s % 10 === 0)
        worst = Math.max(worst, Math.abs(energy(p, v) / e0 - 1));
    }
    errors.push(worst);
  }
  errors.sort((a, b) => a - b);
  const m = errors.length;
  assert.ok(m > 0.5 * n, `${m} of ${n} stars shining`);
  assert.ok(errors[m >> 1] < 1e-5, `median ${errors[m >> 1]}`);
  assert.ok(errors[m - 1] < 1e-3, `worst ${errors[m - 1]}`);
});

const run = (preset, until, each) => {
  seed(1);
  const a = makeGalaxy({mass: 1});
  const b = makeGalaxy({mass: preset.massB, type: preset.typeB});
  encounter(a, b, preset.pericenter, START_DIST, preset);
  const gals = [a, b];
  initCores(gals, FRICTION);
  for (let t = 0; t < until; t += DT) {
    stepCores(gals, 1, DT, FRICTION);
    each?.(gals, t);
  }
  return gals;
};

test('the Antennae pass, fly apart, fall back and merge', () => {
  const seps = [];
  run(presets.antennae, 1000, ([a, b]) =>
    seps.push(Math.hypot(...a.pos.map((x, k) => x - b.pos[k]))),
  );
  const first = seps.findIndex((d, i) => i > 0 && d > seps[i - 1]);
  const apart = Math.max(...seps.slice(first));
  const merged = seps.findIndex((d, i) => i > first && d < 0.3);
  assert.ok(apart > 8, `swing out to ${apart}`);
  assert.ok(merged > 0, 'they merge within 5.5 billion years');
});

/*
Toomre & Toomre's central result: a disk spinning with the orbit throws out
long tails, one spinning against it hardly changes. Counts each galaxy's
stars flung past 3 times their starting radius, 100 time units (550 Myr)
after the start.
*/
test('a prograde disk throws out far more stars than a retrograde one', () => {
  const p = presets.retrograde;
  seed(1);
  const a = makeGalaxy({mass: 1});
  const b = makeGalaxy({mass: p.massB, type: p.typeB});
  encounter(a, b, p.pericenter, START_DIST, p);
  const gals = [a, b];
  initCores(gals, FRICTION);
  const n = 600;
  const stars = gals.map((g) => {
    const pos = new Float32Array(n * 4);
    const vel = new Float32Array(n * 4);
    const colors = new Uint32Array(n);
    makeStars(g, n, pos, vel, colors, 0);
    return Array.from({length: n}, (_, i) => ({
      p: [...pos.slice(i * 4, i * 4 + 3)],
      v: [...vel.slice(i * 4, i * 4 + 3)],
      r0: Math.hypot(...[0, 1, 2].map((k) => pos[i * 4 + k] - g.pos[k])),
    })).filter((_, i) => !unborn(colors[i]));
  });
  for (let t = 0; t < 100; t += DT) {
    const before = gals.map((g) => ({...g, pos: [...g.pos]}));
    stepCores(gals, 1, DT, FRICTION);
    for (const list of stars) {
      for (const s of list) {
        let acc = pull(before, s.p);
        s.v = s.v.map((x, k) => x + (acc[k] * DT) / 2);
        s.p = s.p.map((x, k) => x + s.v[k] * DT);
        acc = pull(gals, s.p);
        s.v = s.v.map((x, k) => x + (acc[k] * DT) / 2);
      }
    }
  }
  const flung = stars.map(
    (list, i) =>
      list.filter(
        (s) =>
          Math.hypot(...s.p.map((x, k) => x - gals[i].pos[k])) > 3 * s.r0 + 2,
      ).length,
  );
  assert.ok(
    flung[0] > 4 * flung[1] + 10,
    `prograde ${flung[0]}, retrograde ${flung[1]}`,
  );
});

test('the same seed makes the same stars', () => {
  const make = () => {
    seed(42);
    const pos = new Float32Array(400);
    makeStars(
      makeGalaxy({mass: 1}),
      100,
      pos,
      new Float32Array(400),
      new Uint32Array(100),
      0,
    );
    return pos;
  };
  assert.deepEqual(make(), make());
});

/*
Young clusters form over time from gas clouds. A star that isn't born yet
keeps its birth time, its cloud, and its offset and velocity from it; once
added to the cloud's, it should be on a nearly circular orbit like the cloud.
*/
test('stars waiting to be born will start out near their cloud, moving with it', () => {
  seed(3);
  const g = makeGalaxy({mass: 1});
  const n = 20000;
  const pos = new Float32Array(n * 4);
  const vel = new Float32Array(n * 4);
  const colors = new Uint32Array(n);
  const clouds = makeStars(g, n, pos, vel, colors, 0);
  let waiting = 0;
  let young = 0;
  for (let i = 0; i < n; i++) {
    const kind = colors[i] >>> 24;
    if (kind !== KIND.old) young++;
    if (!unborn(colors[i])) continue;
    waiting++;
    const birth = pos[i * 4 + 3];
    assert.ok(birth > 0 && birth <= BIRTH.last, `born at ${birth}`);
    const c = vel[i * 4 + 3];
    assert.ok(Number.isInteger(c) && c < clouds.pos.length / 4);
    const offset = Math.hypot(pos[i * 4], pos[i * 4 + 1], pos[i * 4 + 2]);
    const cloudSpeed = Math.hypot(...clouds.vel.slice(c * 4, c * 4 + 3));
    const extra = Math.hypot(vel[i * 4], vel[i * 4 + 1], vel[i * 4 + 2]);
    assert.ok(offset < 0.5, `${offset} from its cloud`);
    assert.ok(extra < 0.15 * cloudSpeed, `${extra} against ${cloudSpeed}`);
  }
  // with births spread over 4.3 billion years, about one cluster in seven
  // is already shining at the start
  const shining = 1 - waiting / young;
  assert.ok(shining > 0.08 && shining < 0.25, `${shining} shining`);
});
