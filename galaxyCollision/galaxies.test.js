// node --test galaxyCollision/galaxies.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
// The gravity itself runs on the GPU: node galaxyCollision/checkPhysics.mjs
import {
  BIRTH,
  GAS,
  KIND,
  SOFTENING,
  circularSpeed,
  layout,
  makeGalaxy,
  makeParticles,
  orient,
  seed,
} from './galaxies.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const close = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9);
// stars not born yet keep an offset from their cloud instead of a position
const unborn = (color) => color >>> 24 === KIND.unbornYoung;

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

const spiral = (stars = 4000, s = 1) => {
  seed(s);
  const g = makeGalaxy({mass: 1});
  return {g, L: layout(g, stars), ...makeParticles(g, stars)};
};

test('a galaxy’s particles add up to its mass, laid out bulge, disk, dark, clouds', () => {
  for (const type of ['spiral', 'elliptical']) {
    seed(2);
    const g = makeGalaxy({mass: 0.7, type});
    const L = layout(g, 3000);
    const {mass, colors} = makeParticles(g, 3000);
    const total = mass.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(total - 0.7) < 1e-4, `${type} weighs ${total}`);
    const kinds = Array.from(colors, (c) => c >>> 24);
    assert.ok(kinds.slice(0, L.bulge).every((k) => k === KIND.old));
    const dark = kinds.slice(L.bulge + L.disk, L.bulge + L.disk + L.dark);
    assert.ok(dark.every((k) => k === KIND.dark));
    const clouds = kinds.slice(L.total - L.clouds);
    assert.ok(clouds.every((k) => k === KIND.cloud || k === KIND.spent));
    if (type === 'spiral') {
      // a fifth of the disk is gas
      const gas = mass
        .slice(L.total - L.clouds)
        .reduce((a, m, j) => a + (clouds[j] === KIND.cloud ? m : 0), 0);
      assert.ok(Math.abs(gas - GAS * g.diskM) < 1e-6, `${gas} of gas`);
    }
    if (type === 'elliptical') assert.equal(L.disk + L.clouds, 0);
  }
});

/*
A galaxy in equilibrium has twice its kinetic energy equal to minus its
potential energy (the virial theorem). Direct sum over every massive
particle, with the softening the grid has, but independent of the grid.
*/
test('a galaxy starts close to equilibrium (virial ratio near 1)', () => {
  const {pos, vel, mass} = spiral(3000);
  const idx = [...mass.keys()].filter((i) => mass[i] > 0);
  let K = 0;
  let W = 0;
  for (const i of idx) {
    const v = vel.slice(i * 4, i * 4 + 3);
    K += 0.5 * mass[i] * dot(v, v);
  }
  for (let a = 0; a < idx.length; a++) {
    const i = idx[a];
    for (let b = a + 1; b < idx.length; b++) {
      const j = idx[b];
      const dx = pos[i * 4] - pos[j * 4];
      const dy = pos[i * 4 + 1] - pos[j * 4 + 1];
      const dz = pos[i * 4 + 2] - pos[j * 4 + 2];
      W -=
        (mass[i] * mass[j]) /
        Math.sqrt(dx * dx + dy * dy + dz * dz + SOFTENING ** 2);
    }
  }
  const ratio = (2 * K) / -W;
  assert.ok(Math.abs(ratio - 1) < 0.15, `2K/|W| = ${ratio}`);
});

test('the disk turns at about the circular speed, a little slower for its random motions', () => {
  const {g, L, pos, vel, colors} = spiral(20000);
  const lag = [];
  for (let i = L.bulge; i < L.bulge + L.disk; i++) {
    if (colors[i] >>> 24 !== KIND.old) continue;
    const [x, y] = [pos[i * 4], pos[i * 4 + 1]];
    const R = Math.hypot(x, y);
    if (R < 1 || R > 3) continue;
    const vphi = (x * vel[i * 4 + 1] - y * vel[i * 4]) / R;
    lag.push(vphi / circularSpeed(g, R));
  }
  lag.sort((a, b) => a - b);
  const mid = lag[lag.length >> 1];
  assert.ok(mid > 0.85 && mid < 1.01, `median ${mid} of circular`);
});

test('the same seed makes the same particles', () => {
  assert.deepEqual(spiral(500, 42).pos, spiral(500, 42).pos);
});

/*
Young clusters form over time from gas clouds. A star that isn't born yet
keeps its cloud, and its offset and velocity from it; once
added to the cloud's, it should be on a nearly circular orbit like the cloud.
*/
test('stars waiting to be born will start out near their cloud, moving with it', () => {
  const {L, pos, vel, colors} = spiral(20000, 3);
  let waiting = 0;
  let young = 0;
  for (let i = L.bulge; i < L.bulge + L.disk; i++) {
    if (colors[i] >>> 24 !== KIND.old) young++;
    if (!unborn(colors[i])) continue;
    waiting++;
    const c = vel[i * 4 + 3];
    assert.ok(Number.isInteger(c) && colors[c] >>> 24 === KIND.cloud);
    const offset = Math.hypot(pos[i * 4], pos[i * 4 + 1], pos[i * 4 + 2]);
    const cloudSpeed = Math.hypot(...vel.slice(c * 4, c * 4 + 3));
    const extra = Math.hypot(vel[i * 4], vel[i * 4 + 1], vel[i * 4 + 2]);
    assert.ok(offset < 0.5, `${offset} from its cloud`);
    assert.ok(extra < 0.15 * cloudSpeed, `${extra} against ${cloudSpeed}`);
  }
  // the clusters made before the start are shining, born up to 300 Myr ago
  const shining = 1 - waiting / young;
  assert.ok(Math.abs(shining - BIRTH.done) < 0.03, `${shining} shining`);
  for (let i = L.bulge; i < L.bulge + L.disk; i++) {
    const kind = colors[i] >>> 24;
    if (kind !== KIND.young) continue;
    const birth = pos[i * 4 + 3];
    assert.ok(birth <= 0 && birth >= BIRTH.first, `born at ${birth}`);
  }
});

test('stellar associations partition each cloud’s light and track global star indices', () => {
  seed(71);
  const start = 97000;
  const {associations, colors, vel} = makeParticles(
    makeGalaxy({}),
    12000,
    start,
  );
  const peaks = new Set();
  const clouds = new Map();
  let light = 0,
    total = 0;
  for (let i = 0; i < colors.length; i++) {
    const kind = colors[i] >>> 24;
    if (kind === KIND.young || kind === KIND.unbornYoung)
      total += colors[i] & 65535;
  }
  for (let j = 0; j < associations.length; j += 2) {
    const i = associations[j] - start;
    assert.ok(!peaks.has(i));
    peaks.add(i);
    assert.ok(unborn(colors[i]) || colors[i] >>> 24 === KIND.young);
    light += associations[j + 1];
    if (!unborn(colors[i])) continue;
    const parent = vel[i * 4 + 3] - start;
    assert.equal(colors[parent] >>> 24, KIND.cloud);
    const info = clouds.get(parent) ?? {count: 0, weight: 0};
    info.count++;
    info.weight += associations[j + 1];
    clouds.set(parent, info);
  }
  assert.ok(Math.abs(light - total) < peaks.size);
  for (const [cloud, {count, weight}] of clouds) {
    assert.ok(count >= 1 && count <= 3);
    assert.ok(Math.abs(weight / 16 - (colors[cloud] & 65535)) < 1);
  }
  assert.ok(
    [...clouds.values()].filter((c) => c.count > 1).length > clouds.size * 0.8,
  );
});

test('disks start with two trailing arms, and clusters shine where gas is dense', () => {
  const {L, pos, vel, colors} = spiral(200000, 5);
  // how strongly particles 1.5 to 2.5 units out bunch into two arms, which
  // way those point, and which way they turn
  const arms = (lo, hi) => {
    let c = 0;
    let s = 0;
    let n = 0;
    let turning = 0;
    for (let i = L.bulge; i < L.bulge + L.disk; i++) {
      if (colors[i] >>> 24 !== KIND.old) continue;
      const [x, y] = [pos[i * 4], pos[i * 4 + 1]];
      const R = Math.hypot(x, y);
      if (R < lo || R > hi) continue;
      const phi = Math.atan2(y, x);
      c += Math.cos(2 * phi);
      s += Math.sin(2 * phi);
      turning += x * vel[i * 4 + 1] - y * vel[i * 4];
      n++;
    }
    return {
      strength: (2 * Math.hypot(c, s)) / n,
      angle: Math.atan2(s, c) / 2,
      turning: Math.sign(turning),
    };
  };
  const inner = arms(1.9, 2);
  const outer = arms(2.1, 2.2);
  assert.ok(inner.strength > 0.3, `arms of strength ${inner.strength}`);
  // farther out, the arm has fallen behind the way the disk turns
  let behind = outer.angle - inner.angle;
  behind -= Math.PI * Math.round(behind / Math.PI);
  assert.ok(behind * inner.turning < 0, `arm turns ${behind} rad`);

  const radii = {[KIND.cloud]: [], [KIND.spent]: []};
  for (let i = L.total - L.clouds; i < L.total; i++) {
    radii[colors[i] >>> 24].push(Math.hypot(pos[i * 4], pos[i * 4 + 1]));
  }
  const share = (l) => l.filter((R) => R > 5).length / l.length;
  const [gas, lit] = [share(radii[KIND.cloud]), share(radii[KIND.spent])];
  assert.ok(gas > 0.05 && lit < 0.01, `${gas} of gas, ${lit} of clusters`);
});
