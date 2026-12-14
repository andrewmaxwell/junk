/*
Checks the gravity the page really computes, on the GPU, in headless Chrome:
  node galaxyCollision/checkPhysics.mjs
Takes about a minute. Prints each measurement and fails if one is off.
*/
import express from 'express';
import {chromium} from 'playwright';

const server = express().use(express.static('.')).listen(0);
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-webgpu'],
});
const page = await browser.newPage({viewport: {width: 800, height: 600}});
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto(
  `http://localhost:${server.address().port}/galaxyCollision/?dt=${process.env.DT ?? 0.16}&grid=${process.env.GRID ?? ''}#antennae`,
);
await page.waitForFunction(() => window.galaxyCollision?.sim.pos);

// helpers inside the page: lay out galaxies' particles as main.js does, and
// step the simulation with the app's own loop paused
await page.evaluate(async () => {
  const G = await import('./galaxies.js');
  const app = window.galaxyCollision;
  app.params.paused = true;
  const DT = Number(new URLSearchParams(location.search).get('dt'));
  let t = 0;
  window.check = {
    G,
    steps: 0,
    dt: DT,
    async load(gals, stars) {
      for (const g of gals) g.softening = app.sim.softening;
      const M = gals.reduce((s, g) => s + g.mass, 0);
      const counts = gals.map((g) => Math.round((stars * g.mass) / M));
      const layouts = gals.map((g, i) => G.layout(g, counts[i]));
      const starts = layouts.map((_, i) =>
        layouts.slice(0, i).reduce((s, l) => s + l.total, 0),
      );
      const total = layouts.reduce((s, l) => s + l.total, 0);
      const pos = new Float32Array(total * 4);
      const vel = new Float32Array(total * 4);
      const colors = new Uint32Array(total);
      const mass = new Float32Array(total);
      gals.forEach((g, i) => {
        G.seed(31 + i);
        const m = G.makeParticles(g, counts[i], starts[i]);
        pos.set(m.pos, starts[i] * 4);
        vel.set(m.vel, starts[i] * 4);
        colors.set(m.colors, starts[i]);
        mass.set(m.mass, starts[i]);
      });
      app.sim.setParticles(
        pos,
        vel,
        colors,
        mass,
        layouts.map((l, i) => [starts[i], l.bulge]),
      );
      const now = await app.sim.pullNow();
      G.balance(gals, layouts, starts, pos, now.vel, now.acc, colors);
      app.sim.setVelocities(now.vel);
      t = 0;
      return {layouts, starts, colors};
    },
    // runs on by about `myr` million years
    async advance(myr) {
      const steps = Math.round(myr / (DT * G.MYR_PER_TIME));
      window.check.steps += steps;
      for (let s = 0; s < steps; s += 16) {
        const encoder = app.device.createCommandEncoder();
        const n = Math.min(16, steps - s);
        app.sim.step(encoder, {steps: n, dt: DT, time: t});
        app.device.queue.submit([encoder.finish()]);
        t += n * DT;
        await app.device.queue.onSubmittedWorkDone();
      }
      return t * G.MYR_PER_TIME;
    },
    // the galaxies' middles; the app may be reading them at the same moment
    async cores() {
      for (;;) {
        const c = await app.sim.cores();
        if (c) return c;
        await new Promise((r) => setTimeout(r, 20));
      }
    },
  };
});

// ONLY=2 runs just the second check
const only = process.env.ONLY?.split(',').map(Number);
const want = (n) => !only || only.includes(n);
console.log(
  `     time step ${await page.evaluate(() => window.check.dt)}, grid ${await page.evaluate(() => window.galaxyCollision.sim.grid)}³`,
);
let failed = false;
const expect = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

// 1. A point mass pulls as M / r² (the grid smooths it within a cell or two,
// and the box's periodic copies add a little)
if (want(1)) {
  const r = await page.evaluate(async () => {
    const {sim} = window.galaxyCollision;
    const radii = [1, 2, 4, 8, 16];
    const n = 1 + radii.length;
    const pos = new Float32Array(n * 4);
    radii.forEach((r, i) =>
      pos.set([r * 0.6, r * 0.48, r * 0.64, 1], (i + 1) * 4),
    );
    pos.set([0.1, 0.1, 0.1, 1], 0);
    const mass = new Float32Array(n);
    mass[0] = 1;
    sim.setParticles(
      pos,
      new Float32Array(n * 4),
      new Uint32Array(n).fill(0xff000000),
      mass,
      [[0, 1]],
    );
    const acc = await sim.read('acc');
    return radii.map((r, i) => {
      const a = Math.hypot(...acc.slice((i + 1) * 4, (i + 1) * 4 + 3));
      const p = pos.slice((i + 1) * 4, (i + 1) * 4 + 3).map((x) => x - 0.1);
      return {r, ratio: +(a * (p[0] ** 2 + p[1] ** 2 + p[2] ** 2)).toFixed(3)};
    });
  });
  for (const {r: d, ratio} of r) {
    if (d >= 2)
      expect(
        Math.abs(ratio - 1) < 0.08,
        `pull at ${d} units is ${ratio} × M/r²`,
      );
    else
      console.log(
        `     pull at ${d} unit is ${ratio} × M/r² (smoothed by the grid)`,
      );
  }
}

// 2. An isolated spiral keeps its shape for a billion years
if (want(2)) {
  const r = await page.evaluate(async () => {
    const {G, load, advance} = window.check;
    const {layouts, colors} = await load([G.makeGalaxy({mass: 1})], 1000000);
    const {bulge, disk} = layouts[0];
    const shape = async () => {
      const pos = await window.galaxyCollision.sim.read();
      const zs = [];
      const rs = [];
      // stars in rings 0.25 units wide, from 0.5 to 4 units out
      const rings = new Array(14).fill(0);
      for (let i = bulge; i < bulge + disk; i++) {
        // old stars only: young ones keep a birth time in w
        if (colors[i] >>> 24 !== 255) continue;
        zs.push(Math.abs(pos[i * 4 + 2]));
        const r = Math.hypot(pos[i * 4], pos[i * 4 + 1]);
        rs.push(r);
        const b = Math.floor(r / 0.25) - 2;
        if (b >= 0 && b < 14) rings[b]++;
      }
      const mid = (l) => l.sort((a, b) => a - b)[l.length >> 1];
      return {z: mid(zs), r: mid(rs), rings};
    };
    const before = await shape();
    window.check.steps = 0;
    const t0 = performance.now();
    const history = [];
    for (let k = 0; k < 6; k++) {
      const myr = await advance(1000 / 6);
      history.push([Math.round(myr), +(await shape()).z.toFixed(3)]);
    }
    const ms = (performance.now() - t0) / window.check.steps;
    return {before, after: await shape(), ms, history};
  });
  // how far the disk's density has bunched into rings: rms change by ring
  const ripple = Math.sqrt(
    r.after.rings.reduce((s, n, b) => s + (n / r.before.rings[b] - 1) ** 2, 0) /
      r.after.rings.length,
  );
  const dz = r.after.z / r.before.z - 1;
  const dr = r.after.r / r.before.r - 1;
  console.log(`     ${r.ms.toFixed(1)} ms a step with 1M stars`);
  console.log(
    `     median |z| from ${r.before.z.toFixed(3)}: ${JSON.stringify(r.history)}`,
  );
  expect(
    dz < 0.3,
    `disk thickness changes ${(100 * dz).toFixed(0)}% over 1 Gyr`,
  );
  expect(
    Math.abs(dr) < 0.1,
    `disk half-light radius changes ${(100 * dr).toFixed(0)}%`,
  );
  expect(
    ripple < 0.1,
    `no rings: density from 0.5 to 4 units changes ${(100 * ripple).toFixed(0)}% rms`,
  );
}

// 3. The Antennae pass, fly apart, fall back and merge
if (want(3)) {
  const seps = await page.evaluate(async () => {
    const {G, load, advance} = window.check;
    const {presets} = await import('./presets.js');
    const p = presets.antennae;
    const a = G.makeGalaxy({mass: 1});
    const b = G.makeGalaxy({mass: p.massB});
    G.encounter(a, b, p.pericenter, 16, p);
    await load([a, b], 1000000);
    const out = [];
    for (let k = 0; k < 120; k++) {
      const myr = await advance(17.5);
      const c = await window.check.cores();
      out.push([
        Math.round(myr),
        Math.hypot(...c[0].map((x, j) => x - c[1][j])),
      ]);
    }
    return out;
  });
  const first = seps.findIndex(([, d], i) => i > 0 && d > seps[i - 1][1]) - 1;
  const apart = Math.max(...seps.slice(first).map(([, d]) => d));
  // merged: close from then on
  const merged = seps.find(
    (_, i) => i > first && seps.slice(i).every(([, e]) => e < 0.5),
  );
  console.log(
    `     first pass ${seps[first][1].toFixed(1)} units apart at ${seps[first][0]} Myr, then out to ${apart.toFixed(1)}`,
  );
  expect(apart > 6, 'they swing apart after the first pass');
  expect(merged, `they merge${merged ? ` by ${merged[0]} Myr` : ''}`);
}

// 4. Toomre & Toomre's result: a disk spinning with the orbit throws out
// long tails, one spinning against it hardly changes. Counts each disk's
// stars more than 3 times as far from its middle as they started (and 2
// units more), 550 Myr in.
if (want(4)) {
  const flung = await page.evaluate(async () => {
    const {G, load, advance} = window.check;
    const {presets} = await import('./presets.js');
    const p = presets.retrograde;
    const a = G.makeGalaxy({mass: 1});
    const b = G.makeGalaxy({mass: p.massB});
    G.encounter(a, b, p.pericenter, 16, p);
    const {layouts, starts, colors} = await load([a, b], 1000000);
    const {sim} = window.galaxyCollision;
    const r0 = await sim.read();
    const c0 = await window.check.cores();
    await advance(548);
    const r1 = await sim.read();
    const c1 = await window.check.cores();
    return layouts.map((l, g) => {
      let out = 0;
      let all = 0;
      for (let i = starts[g] + l.bulge; i < starts[g] + l.bulge + l.disk; i++) {
        if (colors[i] >>> 24 !== 255) continue;
        const d0 = Math.hypot(
          ...[0, 1, 2].map((k) => r0[i * 4 + k] - c0[g][k]),
        );
        const d1 = Math.hypot(
          ...[0, 1, 2].map((k) => r1[i * 4 + k] - c1[g][k]),
        );
        all++;
        if (d1 > 3 * d0 + 2) out++;
      }
      return out / all;
    });
  });
  const [pro, retro] = flung.map((f) => (100 * f).toFixed(0));
  expect(
    flung[0] > 3 * flung[1],
    `prograde disk loses ${pro}% of its stars to tails, retrograde ${retro}%`,
  );
}

/*
5. Gas: a quiet disk turns its gas into stars slowly, and an encounter sets
off a burst. Counts the clouds still gas every 50 Myr: in a disk on its own,
and in the Antennae. Also how much of the gas left sits near a middle (within
1 unit, 3 kpc), where colliding gas falls.
*/
if (want(5)) {
  const runs = await page.evaluate(async () => {
    const {G, load, advance} = window.check;
    const {sim} = window.galaxyCollision;
    const {presets} = await import('./presets.js');
    const measure = async (gals, myr) => {
      const {layouts, starts} = await load(gals, 500000);
      const out = [];
      for (let t = 0; t <= myr; t += 50) {
        if (t) await advance(50);
        const colors = await sim.read('colors');
        const pos = await sim.read('pos');
        const cores = await window.check.cores();
        let gas = 0;
        let clouds = 0;
        let central = 0;
        layouts.forEach((l, g) => {
          const first = starts[g] + l.total - l.clouds;
          for (let i = first; i < first + l.clouds; i++) {
            const kind = colors[i] >>> 24;
            if (kind === G.KIND.spent && pos[i * 4 + 3] <= 0) continue;
            clouds++;
            if (kind !== G.KIND.cloud) continue;
            gas++;
            const near = cores.some(
              (c) => Math.hypot(...c.map((x, k) => pos[i * 4 + k] - x)) < 1,
            );
            if (near) central++;
          }
        });
        out.push([t, gas / clouds, central / Math.max(1, gas)]);
      }
      return out;
    };
    const quiet = G.makeGalaxy({mass: 1});
    const p = presets.antennae;
    const a = G.makeGalaxy({mass: 1});
    const b = G.makeGalaxy({mass: p.massB});
    G.encounter(a, b, p.pericenter, 16, p);
    return {
      quiet: await measure([quiet], 1000),
      antennae: await measure([a, b], 1000),
    };
  });
  const show = (run) =>
    run
      .map(
        ([t, g, c]) => `${t}:${(100 * g).toFixed(0)}/${(100 * c).toFixed(0)}`,
      )
      .join(' ');
  console.log(`     gas left % / near a middle %, by Myr`);
  console.log(`     quiet    ${show(runs.quiet)}`);
  console.log(`     antennae ${show(runs.antennae)}`);
  // the most gas used in any 50 Myr, against the quiet disk's average
  const rate = (run) => run.slice(1).map(([, g], k) => run[k][1] - g);
  const quietRate = 1 - runs.quiet.at(-1)[1];
  const burst = Math.max(...rate(runs.antennae)) / (quietRate / 20);
  const left = runs.quiet.at(-1)[1];
  expect(
    // nearby spirals use up their gas by e every 2 billion years or so
    // (Bigiel et al. 2008): 61% left after 1
    left > 0.5 && left < 0.72,
    `a quiet disk keeps ${(100 * left).toFixed(0)}% of its gas for 1 Gyr`,
  );
  // mergers in simulations at this resolution typically burst 2 to 5 times
  // (Di Matteo et al. 2008)
  expect(
    burst > 2,
    `the Antennae form stars ${burst.toFixed(1)}× as fast at their peak`,
  );
}

await browser.close();
server.close();
process.exit(failed ? 1 : 0);
